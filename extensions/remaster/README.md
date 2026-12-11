# remaster compile：源书拆解作品

在仓库根目录使用 Node ≥ 22.18 和已构建的 `@actalk/inkos-core`（若缺 dist，先执行 `pnpm --filter @actalk/inkos-core build`）。扩展不需单独安装依赖。输入为带章标题的 UTF-8 或 GB18030 文本，例如 `第1章 初见` 或 `Chapter 1. Arrival`。

```sh
node extensions/remaster/bin/remaster.ts compile --project ./my-project \
  --input ./source.txt --id baizhi --models newapi/team/editor,agy/reader \
  --lang auto --genre cn-sweet-romance --block-tokens 90000
```

- 第一个 `/` 前必须是 `inkos.json` 中 `llm.services[]` 里 `service: "custom"` 的服务名；后面全是模型 ID。例如 `newapi/team/editor` 的服务名为 `newapi`，模型 ID 为 `team/editor`，密钥键为 `custom:newapi`。内置服务不会发出请求，会记为 `call_error` 并回退。只有 core 判定允许无密钥的端点才会使用 `local` 占位密钥；不继承 `OPENAI_API_KEY` 或顶层/环境请求头。
- 块之间串行，块内按章保留成对通过校验的账本行和自检行。默认依次调用模型：已有合格章后，下一模型只补缺章。`--ensemble` 第一轮并行请求整块，先按合格章数、再按合格章质量分选底稿，同分按 `--models` 顺序；其他候选只补底稿缺章。重复或块外章号使整份候选作废。
- 第一轮仍有缺章时，两种模式都按模型顺序定向补章，补齐即停。每块最多两轮，每个模型每轮最多一次。报告的 `requested` 是请求章号，`valid_chapters` 是该回复的合格章号；即使单份报告 `ok: false`，合格章也可参与选稿。第二轮产物带 `.r2` 后缀。最终 `selected.json` 的 `meta.contributors` 标明每章实际取自哪个模型（含底稿）。
- 尾块不足 8 章又不能合并时，只在两半都满足预算的情况下平分最后两块。`--lang` 可取 `auto`、`zh`、`en`；省略 `--genre` 不加载题材插件。
- 账本写入 `<项目>/.inkos/remaster/<id>/ledger.json`，接着按顺序生成人物层、故事层和专名禁用表。书级层每层只按模型列表串行回退一轮（不受 `--ensemble` 影响）；成功层可以续跑，失败请看 `layers/characters/` 或 `layers/story/` 的报告。失败时检查 `blocks/B…/*.report.json` 和 `runs.jsonl`。调用错误只记录错误名、可用的 HTTP 状态码和本地固定说明，不保存上游错误原文或回显的请求内容；原命令重跑会复用校验通过的块。换书、换解析语言或改动既有块的章节范围，需加 `--force`：取得锁后先将整个旧目录改名为 `<id>.bak-<时间戳>`，再从头运行。
- 如果必须补齐未闭合的 JSON 括号或引号才能解析，报告标为 `truncated`。账本仍保留已通过的逐章配对；人物层、故事层及逐章细纲则回退到下一个模型。
- 写者锁在 `<项目>/.inkos/remaster-locks/<id>.lock`。不自动接管残锁。异常终止后请核对报出的路径、PID 与存活状态，确认没有进程在跑后手动删除该锁文件。

## 装进 InkOS 项目

```sh
node extensions/remaster/bin/remaster.ts install --project ./my-project
```

项目目录须已存在。此命令复制 `remaster-source` 作品类型和 `inkos-remaster` Skill，不修改 `inkos.json` 或密钥。安装期间由项目根目录的 `.remaster-install.lock` 互斥；遇到并发安装，等另一进程结束后重跑。相同内容原样保留；修改过的组件先整体移到 `.inkos/remaster-install-backups/`，不会作为第二份 Profile 或 Skill 加载。

## 启动扩展版 Studio

在仓库根目录运行（沿用已构建的 core 与 Studio，无需构建面板）：

```sh
node extensions/remaster/bin/studio.ts --project ./my-project
```

若缺少 Studio 构建产物，先执行 `pnpm --filter @actalk/inkos-studio build`。默认监听 `127.0.0.1:4567`；可用 `--port`、`--host` 指定。省略 `--project` 时取 `INKOS_PROJECT_ROOT` 或当前目录，省略 `--port` 时可用 `INKOS_STUDIO_PORT`。启动只补装缺失的 Profile 或 Skill，不替换作者改过的版本。

从侧栏「拆书仿写」进入面板，上传 txt，填写作品 ID，选择或手填模型。展开详情可看块报告、失败原因和日志；「继续」复用保存的输入，「停止」只停止本服务发起的拆书。更换同一 ID 的正文须勾选「重新拆书」。拆完可打开作品与对话完成改编，再选择目标书和卷生成细纲、做专名检查。拆书与细纲日志分别在 `.inkos/remaster-logs/compile/` 和 `outline/`，每次启动覆盖该任务的日志。

**升级前**先停止旧版 outline 进程，并确认 `.inkos/remaster-locks/outline-<book>.lock` 已释放。新版使用 `.inkos/remaster-locks/outline/<book>.lock`，不做自动迁移。源书 ID 不可包含 `.bak-`（保留给运行目录备份）。

## 在 Studio 里打开源书作品对话

compile 成功会打印 `works/<id>/source/source-ir.md` 的绝对路径。在 Studio 打开「源书拆解：<id>」（`#/work/<id>`），即可查看源书梗概、人物和逐章账本；进入作品对话（`#/work-chat/<id>/remaster-source`），引用拆解内容，和 `inkos-remaster` 一起填写题材推荐与改编方案。两个占位文件仅在缺失时创建，即使 `--force` 也不会覆盖作者的方案。

## 生成逐章细纲

在 Studio 对话中确认改编方案、按 Skill 第 4 步填写 `## Volume table` 并建好英文书的基础设定后，运行：

```sh
node extensions/remaster/bin/remaster.ts outline --project ./my-project \
  --source baizhi --book new-book --volume 1 --models newapi/planner,agy/reader
```

默认整卷按每批 10 章串行生成，可用 `--chapters 5-12`（或 `--chapters 5`）和 `--batch 1` 至 `20` 限定范围与批量。每批依模型顺序回退；通过后立即在书锁内写回。成功时打印 `volume_map.md` 的绝对路径；在真相文件页按 `### Chapter N` 定位卡片并审改。标记外的卷纲、说明和尾注不替换。

失败后用相同范围、批量重跑：已写完的批跳过，待写回的选稿不再调用模型。报告和 `selected.json` 位于 `.inkos/remaster/<source>/outline/<book>/v<卷>/<起章>-<止章>/`。若原卡指纹已改变，整批报冲突，不会覆盖作者修改。先查看冲突，再决定保留现稿并删除待写选稿，或用 `--force` 显式重新生成本范围。写回卷纲时短暂取得源书的 compile 锁，不在模型调用或等待书锁时占用它。源书正在编译则停止本批；重新编译后旧代选稿不再写回。

## 专名检查

```sh
node extensions/remaster/bin/remaster.ts check-names --project ./my-project \
  --source baizhi --book new-book --json
```

递归扫描新书 `source/story/` 下的 Markdown，跳过符号链接，不调用模型。去掉 `--json` 可查看文件、行号、命中的词和该行前 120 个字符。扫描成功时即使命中也返回 0；自动化请检查 JSON 的 `hits` 数组，不能只看退出码。
