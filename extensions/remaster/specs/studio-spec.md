# 扩展版 Studio 规格（工单 4 的定死契约）

## 启动

`node extensions/remaster/bin/studio.ts [--project <dir>] [--port <n>] [--host <h>]`：project 缺省取 `INKOS_PROJECT_ROOT`，再缺省取当前目录；port 缺省取 `INKOS_STUDIO_PORT`，再缺省 4567；host 缺省 `127.0.0.1`。

步骤照 `packages/studio/src/api/server.ts` 的 `startStudioServer`：`recoverAtomicFileSets(root, true)` → `loadProjectConfig(root, {consumer:"studio", requireApiKey:false})` → `createStudioServer(config, root, {hostname})` → 扩展路由 → `/assets/*` → 前端回退 → `serve({fetch: app.fetch, port, hostname})`。

- 对 Studio 的引用只在 `src/studio-host.ts`：动态导入 `packages/studio/dist/api/server.js` 取 `createStudioServer`；`@hono/node-server` 用 `createRequire(<packages/studio/package.json 的路径>)` 解析后动态导入。core 函数仍经 `src/inkos.ts`。Studio dist 缺失时报「先执行 pnpm --filter @actalk/inkos-studio build」。
- `/assets/*` 与前端回退的行为同 Studio（回退对 `/api/v1/` 开头的路径返回 404），另加：路径安全解码后的真实路径必须仍在 staticDir 内，否则 404；`/ext/` 开头的路径不走回退；内容类型补上 `woff2`、`woff`、`ttf`。
- 回退返回的 `index.html` 在 `</head>` 前注入 `<script type="module" src="/ext/remaster/ui/entry.js"></script>`，其余内容不变。
- 启动时（在 `createStudioServer` 之前）只补装缺失的那一项（Profile 或 Skill），已存在的一项不备份、不替换（作者可能改过，更新请手动运行 install）。
- 启动日志一行：`InkOS Studio（含拆书仿写）running on http://<host>:<port>`。进程收到 SIGINT/SIGTERM 时，先停止接受新的发起请求，再向运行中的子进程发 SIGTERM，最多等 5 秒，然后关闭服务退出。

## 路由

全部挂在 `/ext/remaster/` 下，在 Studio 的主机与来源校验中间件之后注册（该中间件由 `createStudioServer` 以 `app.use("/*")` 挂上，对扩展路由同样生效：回环绑定时拒绝非本机 Host，任何绑定都拒绝跨源 Origin）。表中 `api/` 指 `/ext/remaster/api/`。

| 方法与路径 | 行为 |
|---|---|
| GET `/ext/remaster`、`/ext/remaster/`、`/ext/remaster/ui` | 302 到 `/ext/remaster/ui/` |
| GET `/ext/remaster/ui/*` | 扩展目录 `ui/` 下的静态文件，`ui/` 返回 `index.html`，其中的 `<!--STUDIO_CSS-->` 替换为 Studio `index.html` 里 `rel="stylesheet"` 的 `<link>` 标签（不带图标等其他标签） |
| GET `api/models` | `{ "services": [{ "name", "models": [模型 ID] }] }`：每次请求时读 `inkos.json`，取 `service` 为 `custom` 且有名字的服务及其 `models` 列表（缺失为 `[]`） |
| GET `api/sources` | `{ "sources": [状态] }`，来源为以下各项的并集：`.inkos/remaster/` 下的运行目录（跳过名字含 `.bak-` 的目录）、本进程的 compile 占位与子进程、compile 锁、compile 日志。元数据（语言、章数）暂缺时为 null，首次运行早退也能在列表和详情里看到失败原因 |
| GET `api/sources/:id` | 状态，加 `blocks: [{ block_id, chapter_range, selected, reports: [{ ref, round, ok, failure, details }] }]` 与 `log`（日志末尾 200 行）。`selected` 为布尔；`round` 由报告文件名推断（`.r2.report.json` 为 2，否则为 1）；`chapter_range` 取 `selected.json`，没有时由报告的 `requested` 首尾推出。上述来源都不存在时 404 |
| POST `api/compile` | multipart：`file`（可选，txt，≤ 64 MB）、`id`、`models`（逗号分隔）、`ensemble`、`lang`、`genre`、`force`（布尔字段值为 `"true"` 才算真）。锁文件存在时 409，且不写任何文件。有 `file` 时写入 `.inkos/remaster-inputs/<id>.txt`；没有时用该路径已有的文件，不存在则 400。然后起 `compile` 子进程，返回 202 `{ "id" }` |
| POST `api/sources/:id/resume` | JSON `{ models: string[], ensemble?, lang?, genre? }`：等同不带文件的 `api/compile`，面板的「继续」用当前表单里选的模型 |
| POST `api/sources/:id/stop` | 只对本进程起的、仍在运行的该子进程发 SIGTERM，返回 202；否则 409 |
| POST `api/outline` | JSON `{ book, source, volume, chapters?, batch?, models: string[] }` → 起 `outline` 子进程；同一本书已有运行中的细纲子进程或细纲锁时 409 |
| GET `api/outline/:book` | `{ "running", "exit", "log" }`：`running` 看本进程子进程或 `.inkos/remaster-locks/outline/<book>.lock` 中的 pid 是否存活；`exit` 取日志最后一行，为数字退出码、`"stopped"`、信号名字符串，运行中或未运行过为 null |
| GET `api/check-names?book=&source=` | 运行 `check-names --book --source --json` 子进程（短任务例外：标准输出与标准错误分别用管道捕获，不写日志、不进运行表），等待结束，返回其标准输出的 JSON；非零退出返回 500 与脱敏后的标准错误末尾 |

- `id`、`book`、`source` 一律先用与 `compile` 相同的 ID 校验函数检查，不合格返回 400；`models` 用 `checkModels` 检查；`lang` 只能是 `auto`、`zh`、`en`；`genre` 空串视为未选。
- JSON 路由的 `models` 必须是非空字符串数组，类型不对返回 400；multipart 的 `models` 为逗号分隔字符串。
- multipart 中名字为空且大小为 0 的文件字段视为未上传，不得覆盖已有输入文件。上传按实际接收的字节数限制 64 MB（不依赖 Content-Length），超限返回 413；超限或中途断开时不落盘、不起子进程，并释放占位。
- 上传新文件且未选 `force` 时，先比对其 SHA-256 与已有 `source.json` 的 `input_sha256`，不同即 409（提示勾选重新拆书），原输入文件保持不变。
- `remaster-inputs/`、`remaster-logs/` 及其中文件的真实路径必须在项目内，越界（如指向项目外的链接）即拒绝，不读、不写、不截断。
- 同一键的发起请求在写任何文件前先占位（内存运行表或占位标记），并发的第二个请求 409。
- `resume` 只使用 `.inkos/remaster-inputs/<id>.txt`，不读取 `source.json` 里记录的项目外路径。
- 扩展路由自己捕获错误，一律返回 `{ "error": { "code", "message" } }`，`message` 为中文，不含密钥；项目路径写作 `.`，项目外的绝对路径去掉。

## 子进程

- `spawn(process.execPath, [bin/remaster.ts 的绝对路径, 命令, ...参数], {cwd: 项目目录, stdio: ["ignore", 日志, 日志]})`，参数逐个以数组传递，不经过 shell。
- 日志 `.inkos/remaster-logs/compile/<源书 id>.log` 与 `.inkos/remaster-logs/outline/<书 id>.log`（按任务类型分目录，运行表的键同样带类型，如 `compile:<id>`、`outline:<book>`，两类互不混淆）：每次启动截断重写，首行 `# <ISO 时间> <命令与参数，项目路径写作 .>`；子进程退出时追加一行 `# exit <退出码或信号名>`；若退出前用户通过 stop 接口请求过停止，写 `# exit stopped`。
- 运行表只存在内存：`Map<键, { child, startedAt }>`；扩展版 Studio 重启后，以锁文件判断是否仍在运行。

## 源书状态

`{ id, language, chapter_count, covered, stage, status, has_work, has_input }`

- `covered`：各块 `selected.json` 的章数之和。
- `status` 先看最近一次运行的结果，再看产物：`running`（本进程的子进程仍在运行，或锁文件存在且其中 pid 存活）→ `locked`（锁文件存在但 pid 已不在）→ 日志最后一行为 `# exit stopped` 时 `stopped`，为数字非零退出或信号时 `failed` → `done`（`stage` 为 `done`）→ `stopped`（其余情况）。没有日志（如用 CLI 跑的），或 `works/<id>/source/source-ir.md` 的修改时间晚于日志（面板失败后用 CLI 续跑成功）时，直接按产物判断。`stage` 与 `has_work` 始终如实反映已有产物，所以「失败」的行仍可能有可用的旧结果。
- `has_work`：`works/<id>/work.json` 存在。
- `has_input`：`.inkos/remaster-inputs/<id>.txt` 存在（面板据此决定是否提供「继续」）。
- 列表中某个源书的文件损坏（JSON 语法错误）只影响该源书：其状态照常返回，损坏的块视为未完成，并在详情中说明；路径越界等错误不吞掉。
- `stage`：`ledger`（运行目录无 `ledger.json`）→ `layers`（`ledger.json` 已有，`characters.json` 或 `story.json` 未完成）→ `work`（两层已有，`works/<id>/source/source-ir.md` 不存在）→ `done`，面板在进度旁显示。`--force` 重跑时运行目录被备份，`stage` 回到 `ledger`。

## 入口脚本 `ui/entry.js`

- 定位侧栏「开始创作」网格：带 `grid` 与 `grid-cols-2` class、直接子元素中至少有 8 个 `button` 的元素。找到后在末尾追加 `<a href="/ext/remaster/ui/" data-remaster-entry>`，class 复制网格中一个非激活按钮的 class，内含 16px 内联 SVG 图标与文字「拆书仿写」。
- 用 MutationObserver 监视 `document.body`：入口被 React 重渲染移除时重新插入，已存在时不重复插入。
- 页面加载 3 秒后仍找不到网格：在右下角显示固定定位的「拆书仿写」按钮（同样链接到面板）；之后找到网格时移除浮动按钮。
- 只追加自己的元素，不修改、不移除 Studio 的任何节点。

## 面板 `ui/index.html`、`ui/app.js`、`ui/app.css`

原生 ES 模块，无构建步骤、无依赖。动态文本一律用 `textContent` 写入，不拼接 HTML。

- 主题：读 localStorage `inkos:studio:theme`（`light`/`dark`），没有时 6–18 点为浅色，其余为深色，据此切换 `<html>` 的 `dark` class。颜色、圆角、字体只用 Studio 样式表的 CSS 变量：`--background`、`--foreground`、`--card`、`--border`、`--primary`、`--muted`、`--muted-foreground`、`--destructive`、`--radius`、`--font-sans`。
- 顶部：标题「拆书仿写」，右侧「返回 Studio」链接到 `/`。
- 拆书区：表单（源书 txt、作品 ID、模型多选与手填、多模型并行、语言 自动/中文/英文、开始拆书；「更多选项」折叠区内放题材插件 无/cn-sweet-romance 与「重新拆书（覆盖旧结果）」）。源书列表列：ID、章数、进度（covered/chapter_count）、状态、操作（详情、继续、停止、打开作品 `/#/work/<id>`、对话 `/#/work-chat/<id>/remaster-source`；后两项只在 `has_work` 时出现）。详情展开各块的选中情况与失败原因、日志末尾。有 `running` 的源书时每 3 秒刷新列表。
- 细纲区：书（`GET /api/v1/books`）、源书（状态 `done` 的）、卷号、章节范围（可空）、每批章数（默认 10）、模型；「生成细纲」；运行状态与日志末尾；「在书中查看」链接 `/#/book/<bookId>`，旁注「在真相文件中查看卷纲」；「专名检查」显示命中列表，没有命中时显示「未发现源书专名」。
- 接口出错时，在对应区块原样显示 `error.message`。
