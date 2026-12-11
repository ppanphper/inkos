# outline 与 check-names 规格（工单 3 的定死契约）

## 命令

- `remaster outline --project <dir> --book <bookId> --source <sourceId> --volume <N> --models <a,b> [--chapters a-b] [--batch 10] [--force]`
- `remaster check-names --project <dir> --book <bookId> --source <sourceId> [--json]`

`--book`、`--source` 用与 compile 相同的 ID 校验；`--volume` 为正整数；`--chapters` 接受 `a`、`a-b`、`a–b`，必须落在本卷章节范围内；`--batch` 为 1–20 的整数。outline 成功时打印 `volume_map.md` 的绝对路径。

## 输入

| 来源 | 路径 | 缺失时 |
|---|---|---|
| 源书账本 | `<项目>/.inkos/remaster/<source>/ledger.json` | 报错：先跑 compile |
| 专名禁用表 | 同目录 `forbidden-names.json` | 报错：先跑 compile |
| 改编方案 | `<项目>/works/<source>/source/adaptation-plan.md` | 报错：先在 Studio 对话里完成改编方案 |
| 书配置 | `<项目>/works/<book>/source/book.json` | 报错：书不存在（在调用模型前检查） |
| 故事框架 | `<项目>/works/<book>/source/story/outline/story_frame.md` | 报错：书不存在或未建基础设定 |
| 卷纲 | `<项目>/works/<book>/source/story/outline/volume_map.md` | 同上 |
| 角色卡 | `<项目>/works/<book>/source/story/roles/**/*.md` | 可为空 |
| 未收伏笔 | `<项目>/works/<book>/source/story/pending_hooks.md` | 可为空 |

### 卷表

从 `adaptation-plan.md` 中 `## Volume table` 标题下的第一张 Markdown 表读取，列名逐字为 `Volume | Title | Chapters | Words per chapter | Source chapters`。章节范围写作 `1–40` 或 `1-40`，源章范围写作 `C001–C060` 或 `C001-C060`。校验：卷号从 1 连续；各卷章节范围首尾相接、从 1 开始；源章范围在 `ledger.json` 内且首尾相接。表缺失、本卷缺失或校验不过即报错，指出哪一行哪一列，并提示在 Studio 对话里按 Skill 的卷表格式修正。

### 本卷卷纲区段

`volume_map.md` 中标题为 `## Volume N` 或 `## 第N卷`（其后可带 ` · 标题`，与 core 的 `renderFoundationVolumes` 一致）的二级标题开始、到下一个 `## ` 为止为本卷节；找不到或出现多个即报错。节内以 `### Chapters a–b`、`### Chapter a`、`### 第a–b章` 或 `### 第a章`（`–` 与 `-` 都接受，标题后可带 ` · 说明`）开头的块为卷纲区段；由本命令生成的单章卡（见「写入」）不算区段。两个区段的章号范围重叠时，在调用模型前报错，指出冲突章号与两个标题，不写文件。

## 章与源章对应

本卷新章共 T 章、源章共 S 章，本卷第 i 章（0 起）对应源章下标 `[floor(i×S/T), max(floor(i×S/T), floor((i+1)×S/T) − 1)]`，换算成源章号写作 `C017–C018`，只有一章时写 `C017`。

## 分批与提示

- 本次范围（`--chapters` 或整卷）按 `--batch` 切批，批间串行。
- 提示：system = `prompts/outline/system.md` 全文；user = `prompts/outline/user-task.md` 单轮替换（模板里每个 `{大写_下划线}` 键都必须有值，否则报错；插入的值来自用户文件，不再检查其中的花括号）：
  - `VOLUME`、`VOLUME_TITLE`、`FIRST`、`LAST`、`COUNT`、`WORDS`：来自卷表与本批。
  - `STORY_FRAME`：故事框架全文。
  - `VOLUME_SECTIONS`：与本批章号范围相交的卷纲区段全文（标题加正文），按原顺序；没有相交区段时为「（无）」。
  - `ROLES`：角色卡（递归、跳过符号链接）按相对 `roles/` 的路径排序，每张以 `#### <相对路径>` 开头，正文按码点截前 1500 字；没有角色卡时为「（无）」。
  - `PENDING_HOOKS`：未收伏笔全文，空则「（无）」。
  - `SOURCE_LEDGER`：本批每章一段：`第 12 章 ← C017–C018`，下列对应源章的账本行：章纲、每个场景的 `story_event | value_shift.from → to | turning_point | function_tag`、`emotion_curve.reader`、`expectation_ledger` 的 planted 与 paid。
  - `PREVIOUS_CARDS`：本卷中本批首章之前最近 3 张已生成卡的渲染文本（含本次运行前面批次刚写入的卡），没有则「（无）」。
  - `FORBIDDEN_NAMES`：禁用表逐行列出，空则「（无）」。
- 调用：`--models` 顺序回退，`maxTokens = 4000 + 1200 × 本批章数`，温度 0.7；JSON 修复沿用 compile 的 `recoverJson`。

## 校验

以下任一不通过即该候选整批作废，换下一个模型；所有模型都不通过则本批失败、已完成批保留、非零退出。report 的 `failure` 取值：`call_error`、`json_unrecoverable`、`partial_schema`、`coverage`、`out_of_range`、`forbidden_name`、`language`。

- `chapters` 为数组，章号集合恰好等于本批计划（整数、不重不漏，顺序不限，通过后按章号排序）。
- 必填非空字符串：`title`、`pov`、`beat`、`source`、`synopsis`、`emotional_beat`、`reader_reward`、`open_debt`、`new_problem`、`entry_pickup`、`progress_cap`、`end_freeze_frame`；`hook.text` 非空，`hook.type` 在规定词表内。
- 数组：`scenes` 1–2 项，`do_not_reveal` 3–5 项，`anchors` 2–4 项，`must_land_lines` 0–2 项，`cast_onstage` 至少 1 项，`plants`、`payoffs` 可为空；数组元素都是非空字符串。
- `words` 为正整数；`source` 与本章计算出的对应一致（不一致时用计算值覆盖，记一条 warning，不判失败）；`beat` 有所属区段时应为该区段标题原文，无所属区段时为 `Unsectioned`（不一致时同样以计算值覆盖并记 warning）。
- 第 1–3 章的 `opening_role` 非空。
- 禁用专名：卡片所有字符串字段中不得出现禁用表中的词（拉丁字母不区分大小写，其他字符原样子串匹配），命中即报出字段与词。
- 语言：`synopsis` 中汉字数不得超过 4 个。

## 运行目录

`<项目>/.inkos/remaster/<source>/outline/<book>/v<N>/<a>-<b>/<slug>.raw.txt|.json|.report.json` 与通过校验的 `selected.json`（`{ "ref", "chapters": [卡片] }`），以及 `<项目>/.inkos/remaster/<source>/outline/runs.jsonl`（每次调用一行：`ts, book, volume, batch, ref, seconds, ok, failure`）。report 形状同 compile 的块报告（无 `valid_chapters`、`requested`）。需要调用模型的批，调用前先删除该批目录的旧文件。

## 写入

单章卡渲染格式（`·` 为 U+00B7，空字段整行省略，列表用 `; ` 连接）：

```
### Chapter 12 · <title>

POV: <pov> · Source: <source> · Beat: <beat> · ~<words> words
Opening role: <opening_role>

**Synopsis.** <synopsis>

**Scenes.** 1. <scene 1> 2. <scene 2>

**Emotion.** <emotional_beat>

**Reader contract.** Reward: <reader_reward> · Open debt: <open_debt> · New problem: <new_problem> · Hook (<hook.type>): <hook.text>

**Fences.** Entry: <entry_pickup> · Progress cap: <progress_cap> · Do not reveal: <do_not_reveal> · Cast: <cast_onstage> · Must-land lines: <must_land_lines> · Anchors: <anchors> · End frame: <end_freeze_frame>

**Plants / payoffs.** Plants: <plants> · Payoffs: <payoffs>
```

- 位置：每张卡放在本卷节内、它所属卷纲区段（章号落在区段范围内）的正文之后，同一区段的卡按章号升序；不属于任何区段的章放在本卷节末尾。卷纲区段与其他内容逐字保留。
- 卡的首尾各有一行标记：`<!-- remaster:chapter 12 -->` 与 `<!-- /remaster:chapter 12 -->`；只把成对标记之间的内容视为已生成卡，重写时只替换两标记之间（含标记）的内容，作者写在标记外的文字逐字保留。未带标记的 `### Chapter N` 仍是作者或架构师写的区段。
- 渲染前把字段值内的换行折叠为空格，模型输出不能伪造标题或标记行。
- 每批通过校验后先写 `selected.json`（`{ ref, chapters, written: false, source_created_at, replaces }`：`source_created_at` 为源书 `source.json` 的 `created_at`；`replaces` 为本批将被替换的已有生成卡指纹 `{ "<章号>": "sha256:…" }`，按两标记之间的原文计算，没有旧卡时为 `{}`），再写回：取得 core 的书锁（`new StateManager(project).acquireBookLock(book)`，Studio 写真相文件用的同一把锁），锁内读取 `volume_map.md`，按最新卷纲重新核对本批每章的所属区段（重叠，或卡的 `beat` 与最新所属区段标题不符，即停止本批写回并指出变更），只替换或插入本批章号的卡、原子写回，释放锁后把 `selected.json` 改为 `written: true`。书锁被占用时每 2 秒重试，最多 5 次，仍失败则本批失败。core 引用仍只在 `src/inkos.ts`。
- 写回前检查 `volume_map.md` 及其所在目录的真实路径仍在项目目录内，否则拒绝（调用模型前同样检查一次）。
- 源书换代：开始时记下源书 `source.json` 的 `input_sha256` 与 `created_at`；保存 `selected.json` 前与每批写回前核对未变，变了即停止并说明源书已重新编译。续跑时 `source_created_at` 与当前源书不符的选稿视为无效，不写回。核对代次时源书 `source.json` 暂缺（compile `--force` 正在重建）同样视为换代：停止本批，不改卷纲，提示源书正在重新编译。
- 续跑：先处理待写回的批（`selected.json` 存在、`written: false`、通过校验、章号与本批一致且源书代次相同），在书锁内比对卷纲：每章的现有卡与选稿渲染结果逐字相同（上次已写回但未记账）→ 只补记 `written: true`；否则每章的现有卡要么不存在且 `replaces` 中无该章，要么其指纹等于 `replaces` 中记录的值（旧卡未被改动）→ 写回；任一章不满足（作者在此期间改过）→ 整批不写回，报冲突，提示用 `--force` 重新生成或删除该 `selected.json`。都不调模型；再看本批全部章号都已有生成卡时跳过。`written: true` 的选稿不再写回，作者之后审改的卡不会被覆盖。`--force` 时本次范围内的批全部重新调用模型并覆盖。
- 取消（SIGINT/SIGTERM）：停止后续调用、重试与写回，释放自己持有的锁；已落盘的 `selected.json` 保留供续跑。
- 模型引用的 slug 冲突沿用 compile 的 `checkModels`，在删除旧产物或调用模型前报错。
- 写者锁：`<项目>/.inkos/remaster-locks/outline/<book>.lock`（独立子目录，与源书的 compile 锁不会同名），规则同 compile。

## check-names

- 禁用表取 `forbidden-names.json`；扫描 `<项目>/works/<book>/source/story/` 下全部 `.md` 文件（递归，跳过符号链接）。
- 匹配规则同「校验」中的禁用专名。
- 人读输出：每个命中一行 `<相对 story/ 的路径>:<行号>: <词> · <该行按码点截前 120 字>`，没有命中时输出「未发现源书专名」。
- `--json`：`{ "hits": [{ "file", "line", "name", "text" }] }`，`text` 同样按码点截前 120 字。
- 扫描成功即退出码 0，有无命中都一样；输入缺失才非零。
