# compile 规格（工单 1 的定死契约）

## 运行目录 `<项目>/.inkos/remaster/<id>/`

| 文件 | 内容 |
|---|---|
| `source.json` | `{ "id", "input_path", "input_sha256", "language": "zh"\|"en", "chapter_count", "created_at" }` |
| `chapters/C001.txt` | 切章后的正文，首行为原章标题 |
| `blocks/B001/<slug>.raw.txt` | 模型原始回复；调用失败时不写 |
| `blocks/B001/<slug>.json` | 修复并清洗后的 JSON；解析失败时不写 |
| `blocks/B001/<slug>.report.json` | `{ "ref", "ok", "failure": 分类或 null, "details": [..], "score", "seconds", "valid_chapters", "requested", "usage"?: 模型返回的用量 }`（见「按章挽救」） |
| `blocks/B001/selected.json` | 本块选定结果，见下 |
| `ledger.json` | 全书合并结果，见下 |
| `runs.jsonl` | 每次调用一行：`{ "ts", "block", "ref", "round", "seconds", "ok", "failure", "requested"? }` |

slug：`ref` 中 `[^A-Za-z0-9._-]` 换成 `__`。第一次模型调用前检查 slug 不重复（按小写比较，兼容不区分大小写的文件系统），重复即报出两个 ref 并退出。每次调用前先删除该块该 slug 的旧 raw/json，避免旧产物被误认为本次结果；`runs.jsonl` 保留全部历史。

`--id` 不得包含 `.bak-`（运行目录备份用这个后缀）。写者锁放在独立目录：`<项目>/.inkos/remaster-locks/<id>.lock`，与运行目录和备份目录分离，内容 `{ "pid", "started_at" }`，`O_EXCL` 创建。锁已存在（无论内容是否完整、pid 是否存活）一律拒绝运行：报出锁路径、记录的 pid 与该 pid 是否仍在运行，提示「确认没有进程在跑后手动删除该锁文件」，不自动接管、不移动锁或运行目录。退出（含异常）时只删除自己创建的锁。包括 `--force` 在内的任何写操作都必须先取得锁。（shortcut：不做陈旧锁自动接管，单人使用足够；多人共享项目时再升级。）

## `selected.json`

块 JSON（`block_id`、`chapter_range`、`chapter_ledger`、`qa_selfcheck`）加
`"meta": { "block_id", "mode": "fallback"|"ensemble", "base": ref, "contributors": [{ "ref", "chapters": ["C…"] }], "selected_at" }`。

## `ledger.json`

```json
{
  "source_id": "baizhi", "language": "zh", "input_sha256": "…", "chapter_count": 30,
  "blocks": [{ "block_id": "B001", "chapter_range": "C001-C012", "base": "newapi/gpt-6.2-sol" }],
  "chapter_ledger": [ /* 按章号升序，全书无重无漏 */ ],
  "qa_selfcheck": [ /* 与 chapter_ledger 一一对应，同序 */ ]
}
```

## 语言

`--lang zh|en|auto`，默认 `auto`：全书去空白字符中汉字占比 ≥ 30% 判为 `zh`，否则 `en`。解析后的语言写入 `source.json`；续跑时解析结果与 `source.json.language` 不同即在写入前报错提示 `--force`。语言门只在 `zh` 时启用。

## 分块

- 8 章是目标下限，22 章是硬上限；token 上限 `--block-tokens`。
- 单章已超 token 上限时独占一块。
- 尾块不足 8 章时，只在合并后不超过 22 章且不超 token 上限时并入前块，否则保留为短块。

## 失败分类

`call_error`（连接、鉴权、超时等，无响应：写 report 与 runs 行，不写 raw/json）、`truncated`（回复的 JSON 必须补齐未闭合的括号或引号才能解析，即回复被中途截断；账本块照常按章挽救，保留其中合格的章节，书级层与 outline 视为整个候选失败并回退）、`json_unrecoverable`、`partial_schema`、`emotion_curve`、`word_share`、`language`、`coverage`（缺章）、`out_of_range`（重复章号或块外章号）。普通 `call_error` 继续回退；用户取消（AbortSignal）立即停止，不再发起调用。

## 按章挽救

一个候选里个别章节不合格，不再整块作废：合格章节保留，不合格章节视同缺失，由后续调用只补这些章。

- 块级失败（整个候选作废，不提供任何章节）：`call_error`、`json_unrecoverable`、顶层结构不对（不是对象、`chapter_ledger` 不是非空数组、`qa_selfcheck` 存在但不是数组）、`out_of_range`（重复章号或块外章号）。
- 章级失败（只作废该章）：某章的账本行或自检行未通过字段、`emotion_curve`、`word_share`、语言门校验，或缺少配对的另一行。语言门按行扫描（账本行与自检行各自扫描，顶层其他字段不扫）。缺少可用 `chapter_id` 的行直接忽略。一章合格 = 账本行与自检行都在且都通过。
- 候选报告只看本次请求的章节（整块请求即全部计划章节）：`ok` 为请求的章节全部合格；`failure` 为块级失败分类，否则为第一个不合格章节的分类，只缺章时为 `coverage`；`details` 逐章写「C003 partial_schema chapter_ledger[2].scenes[4].function_tag」；新增 `valid_chapters`（合格章号）与 `requested`（本次请求的章号）。`score` 只按合格行计算。
- 调用轮次：每块最多两轮，每个模型每轮最多调用一次，块内调用次数不超过 2 × 模型数。
  - 第一轮：默认模式按 `--models` 顺序调用，已有合格章节后，后续模型只请求仍缺的章节，缺章补齐即停；`--ensemble` 全部并行请求整块，再按下文选底稿与补章。
  - 第二轮（第一轮后仍有缺章才进行）：按 `--models` 顺序逐个串行，只请求仍缺的章节，补齐即停。
- 定向请求：消息与整块请求相同，在 user 消息末尾另起一段追加「本次只需输出以下章节：C003、C005。其他章节已完成，不要输出。」（只追加，不改模板）；`maxTokens = 12000 + 400×请求章数`。回复按整块计划校验块级失败，再只取所请求章节中合格的行。
- 产物：第一轮调用写 `<slug>.raw.txt|.json|.report.json`，第二轮写 `<slug>.r2.raw.txt|.r2.json|.r2.report.json`；slug 冲突检查同时覆盖 `.r2` 后缀。块需要重新调用时（无可续跑的 `selected.json`），先删除该块目录下全部旧 raw/json/report；`runs.jsonl` 每行新增 `"round": 1|2`，定向请求另加 `"requested": [章号]`。
- 两轮后仍有缺章：本块失败，不写 `selected.json`，错误信息列出缺章与各自的失败原因，非零退出，已完成块保留。
- `selected.json` 的 `meta.base` 为第一个提供章节的 ref（并行模式为底稿）；`contributors` 列出所有提供章节的 ref（含 base），每个 ref 一项，`chapters` 为它提供的章号升序（同一 ref 两轮的章节合并）。
- 续跑校验 `selected.json` 仍是整块严格校验：任一章不合格或缺章都不跳过。

## 并行选优（`--ensemble`）

- 底稿资格：没有块级失败且至少一章合格。
- 排序：合格章数降序，再按合格行的 `ledgerQualityScore` 降序，再按 `--models` 顺序；首位作底稿，其余按此顺序补章。不移植快照里的 `sortCandidate`。
- 补章：从其他有资格的候选按章号成对取合格的 `chapter_ledger` 与 `qa_selfcheck` 行；仍缺的章进入第二轮定向请求。
- 合并稿两个数组按计划章号排序，再过整块严格校验。

## 续跑、换书与 `--force`

- `source.json` 存在且 `input_sha256` 与本次输入不同：报错提示 `--force`，在写任何文件之前。
- `--force`：先把整个运行目录改名为 `<id>.bak-<时间戳>`，再全新开始；旧的 `selected.json`、`ledger.json` 不会混入。
- 非 `--force` 续跑：`selected.json` 存在、通过校验、章号与本次计划一致才跳过，并照常进入滚动状态；章号不一致报错提示 `--force`。

## 请求头与密钥

`createLLMClient` 显式传 `headers: {}`，不继承 `llm` 顶层或 `INKOS_LLM_HEADERS` 环境变量的请求头（按服务配置请求头留待 core 支持）。密钥只在内存，不写入任何产物。

## 其他定死的细节

- 模板替换：对原模板做一轮替换，每个键的所有出现位置都替换，不递归替换插入的值。
- 章纲长度不作硬校验，只要求非空；120–200 字只是提示词目标。快照 schema 中的章纲长度门不移植。
- 滚动状态的未收伏笔：前序全部已选定块的 planted 并集，减去前序全部已选定块的 paid 并集（跨章、跨块），取最后 12 条。
