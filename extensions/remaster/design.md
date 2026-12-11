# InkOS Remaster 扩展设计

把 novel-remaster 的前半段（整本拆书、欧美题材推荐、改编、逐章细纲）做成 InkOS 扩展。正文写作不在范围内，作者在细纲定稿后另行用 Gemini 写。

## 目标与边界

- 只在 `master-ext` 分支新增 `extensions/remaster/`，不修改仓库里任何已有文件，上游合并零文本冲突。
- 不加入 pnpm 工作区（工作区只匹配 `packages/*`），不改根 `package.json` 与 `pnpm-lock.yaml`。
- 零第三方依赖：只用 Node 内置模块和 `packages/core/dist/index.js` 的公开导出。Node ≥ 22.18（直接运行 `.ts`，只用可擦除的 TypeScript 语法）。
- 所有对 InkOS core 的引用集中在 `src/inkos.ts` 一个文件；其余模块通过接口注入；纯逻辑单测不依赖 core 构建，CLI、作品注册与安装的集成测试使用已构建的 core。
- 目标市场：欧美英文（Royal Road、KDP）。源书主要是中文 `.txt`；EPUB 不在 v1 范围，先转成 txt。

## 流程

源书 txt → ① `remaster compile`（CLI 或扩展版 Studio 面板，整本拆书，可多模型）→ 「源书拆解」作品（Studio 作品页可查看、编辑、保留版本）→ ② Studio 对话 + `inkos-remaster` Skill：题材与设定推荐、改编方案，聊透后建 InkOS 英文书 → 真相文件里的故事框架、卷纲、角色档案 → ③ `remaster outline`（CLI 或面板，逐章细纲写入卷纲）→ 作者在真相文件页审改

## 组件

| 组件 | 位置 | 接入 InkOS 的方式 |
|---|---|---|
| CLI | `bin/remaster.ts`、`src/` | core 公开导出：`loadProjectConfig`、`createLLMClient`、`chatCompletion`、`getServiceApiKey`、`splitChapters`、`createWorkManifest`、`saveWorkManifest`、`syncWorkSourceArtifacts`、`createWriteTruthFileTool` |
| 作品类型 `remaster-source` | `profiles/remaster-source.json`，由 `remaster install` 复制到 `<项目>/.inkos/profiles/` | 项目级 Profile（`createBuiltInWorkProfileRegistry` 读取 `.inkos/profiles/*.json`），capabilityIds 只含 `workspace` |
| Skill `inkos-remaster` | `skills/inkos-remaster/`，由 `remaster install` 复制到 `<项目>/skills/` | 外部 Skill 目录（项目 `skills/`），对话里用 `read`、`replace_work_artifact`、`create_work`、`create_book`、`write_truth_file`、`revise_foundation` |
| 提示词 | `prompts/`，从 novel-remaster 移植并精简 | 由 CLI 读取，`{KEY}` 单花括号占位 |

`install` 一律复制文件，不建符号链接（Profile 加载器拒绝符号链接）。

## 模型引用与多模型

- 模型写成 `<服务名>/<模型 ID>`，服务名取 `inkos.json` 中 `llm.services[].name`（如 `newapi/gpt-6.2-sol`、`agy/gemini-4-neon-high`）。密钥用 `getServiceApiKey(projectRoot, "custom:<name>")`，不新增密钥存储。
- `--models a,b,c`：默认模式按顺序回退，第一个通过校验的结果即采用；`--ensemble` 时全部并行，取通过校验且质量分最高的为底稿，再用其他通过的候选补齐底稿缺失的章节（按章号，不做实体去重，同 novel-remaster 的 merge-unique）。
- 每次调用的原始输出、校验结果、耗时、用量写入运行目录，不进作品文件。

## 拆书（compile）

- 输入：txt → `splitChapters`；章号 `C001` 起连续编号。0 章、平均每章超过 2 万字、或全书超过 5 万字却不足 3 章时报错退出，不写文件。
- 分块：贪心切块，每块 8–22 章，按估算输入 token（中文字数 × 1.3 + 1 万）不超过 `--block-tokens`（默认 90000）断块。
- 块间串行：每块的提示带上前序已选定块的滚动状态（最后 8 章章纲前 60 字 + 已埋未收伏笔最多 12 条）。块内多模型并行。
- 每块输出 `ChapterLedgerBlock` JSON（字段见 novel-remaster `src/source-ir-v2.ts:124`，本扩展手写校验，不引入 zod）。
- 校验门：JSON 可解析（含修复）、必填字段、章号覆盖连续不重不漏、`emotion_curve` 两轨与 `scenes` 等长且为 −9..9 整数、`word_share` 之和 80–120、语言门（中文书的自然语言字段不能是成段英文）。
- 书级层：人物层、故事层各一次调用（移植 `user-task-characters.md`、`user-task-story.md`）。手法层（craft）与汇编（assemble）不在 v1。
- 可续跑：已选定的块、已完成的书级层直接跳过；`--force` 才重跑。

## 产物与存放

- 运行目录 `<项目>/.inkos/remaster/<sourceId>/`：`chapters/`、`blocks/<B>/<model>.raw.txt|.json|.report.json`、`blocks/<B>/selected.json`、`ledger.json`、`characters.json`、`story.json`、`runs.jsonl`。
- 「源书拆解」作品 `works/<sourceId>/source/`：`source-ir.md`（人读版：梗概、故事线、人物、逐章章纲表）、`recommendation.md`、`adaptation-plan.md`（后两个是占位，供对话里用 `replace_work_artifact` 填写）。

## 细纲（outline）

- `remaster outline --book <bookId> --source <sourceId> --volume N [--chapters a-b] [--batch 10]`：按批生成逐章卡片，写进目标书 `story/outline/volume_map.md` 对应卷下，标题格式 `### Chapter N · <title>`，与 InkOS `renderFoundationVolumes` 一致，作曲器可按章节选段。写入时取 core 的书锁（`StateManager.acquireBookLock`，与 Studio 写真相文件同一把锁），锁内读取、合并、原子写回。
- 校验：章号连续、每张卡含规定小节、不出现源书人名与地名。

## 防抄检查

`remaster check-names --book <bookId> --source <sourceId>`：从人物层与故事层取源书专名，在目标书真相文件和细纲里逐一查找，报告命中位置。纯字符串比对，不调模型。

## 扩展版 Studio（拆书仿写入口）

不改 Studio 源码，由扩展另起一个启动入口：`node extensions/remaster/bin/studio.ts --project <dir> [--port 4567]`，替代 `inkos studio`。

- 服务端：照 `startStudioServer` 的步骤组装（`recoverAtomicFileSets` → `loadProjectConfig` → `createStudioServer`，后两者与 `serve` 来自 `packages/studio/dist`），在 Studio 的静态资源与前端回退路由之前挂上扩展路由。Studio 的主机与来源校验中间件对扩展路由同样生效。
- 扩展路由在 `/ext/remaster/` 下，不占用 `/api/v1/`：`api/*` 调用 compile、outline、check-names 与运行目录读取，`ui/*` 是扩展自己的页面（原生 ES 模块与 CSS，无构建步骤，配色用 Studio 样式表里的 CSS 变量）。
- 入口：返回 Studio 的 `index.html` 时注入一个脚本，在侧栏「开始创作」里加「拆书仿写」，指向 `/ext/remaster/ui/`；找不到侧栏插入点时改为页面右下角的浮动按钮，入口不丢。
- 面板：选源书 txt 与模型（读取 Studio 已配置的服务）发起拆书并查看进度；打开源书作品与对话（跳 Studio 的 `#/work/<id>`、`#/work-chat/<id>/remaster-source`）；选书与卷号生成细纲，跳到该书页面后在「真相文件」里查看（Studio 没有直达真相文件的路由）。
- 上游耦合：依赖 `createStudioServer` 的签名、`dist` 目录结构和侧栏 DOM。上游改动不会造成合并冲突，但可能让入口失效，此时扩展启动报错或退到浮动按钮，不影响 Studio 本身。

## 不做

写作、审稿、修订、留存经济学、五环设定围栏、KDP 发布、调度守护进程、修改 Studio 源码。
