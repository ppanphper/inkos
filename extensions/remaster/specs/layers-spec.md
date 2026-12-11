# 书级层与 source-ir.md 规格（工单 2 的定死契约）

## 书级层

| 层 | 输入 | 输出 | maxTokens |
|---|---|---|---|
| 人物层 | `ledger.json`；POV 统计（照快照 computeCastStats）、章纲速览（ledgerDigestText）、`gold-example-characters.md` | 运行目录 `characters.json` | 24000 |
| 故事层 | `ledger.json`、`characters.json`；规模、故事线、秘密、设定条数、全书章纲、人物摘要（照快照 runStory） | 运行目录 `story.json` | 16000 |

- system 消息与账本相同（`system-v2.md` 组装方式照快照 assembleSystemV2，题材块与工单 1 一致）；user 消息 = 任务模板 + `user-tail.md`。
- 调用沿用 `--models` 顺序回退；每次调用写 `layers/<characters|story>/<slug>.raw.txt|.json|.report.json` 并追加 `runs.jsonl`（`block` 字段填 `characters` 或 `story`）。
- 校验照快照 characterLayerGate、storyLayerGate 的硬门（schema 必填、枚举、整数区间、章号存在于账本）；快照里只发 warn 的项目记进 report，不判失败。章号正则一律 `^C\d{3,}$`。人物层的 `quote` 允许空串（取证轮不做）。
- `CLASSIFICATION_BLOCK` 固定为「（暂无三分类，可跳过）」。
- 续跑：`characters.json` / `story.json` 存在且通过校验即跳过；人物层重跑时故事层一并重跑。

## source-ir.md

源书语言写正文内容，标题固定如下，顺序不变，字段缺失时该节写「（无）」：

```
# 源书拆解：<source_id>
> 章数 N · 语言 zh · 账本底稿模型 <去重后的 base 列表> · 生成于 <ISO 时间>

## 一句话卖点
## 全书梗概
## 故事线          每条：### <thread_name>（<thread_type>） + 定位 + 各阶段「C001–C010：复述」
## 分段脉络        每段：### <segment_title>（C001–C012） + 复述 + 「转折：…」
## 设定集          按 category 分组的表格：条目 | 说明 | 证据章
## 人物            每人：### <name>（<tier>） + 别称、功能原型、想要/恐惧/底线、谎言、旧伤、滑杆、口吻、弧光、关系角色
## 揭秘时间表      每个秘密一张表：批次 | 观众 | 知情态 | 触发 | 章 | 读者态 | 爽点
## 人设配方卡      表格：名称 | 触发 | 作用 | 证据章
## 专名禁用表      源书专名逐行列出（见下）
## 逐章账本        每章：### C001 <原标题> + 章纲 + 场景表（序号 | 事件 | 价值变化 | 转折 | 功能）+ 「埋：…」「收：…」
```

## 专名禁用表

确定性生成，不调模型：人物层全部 `name` 与 `aliases`，加上设定集里 `category` 为势力、地点、道具类（类别名包含「势力」「组织」「地点」「道具」）的 `item`；去重，按长度降序。同一列表写入运行目录 `forbidden-names.json`（字符串数组），供后续 `check-names` 与细纲使用。

## 作品产物占位文本

- `recommendation.md`：`# 题材与设定推荐\n\n（在 Studio 中打开本作品，与 inkos-remaster 对话后填写。）\n`
- `adaptation-plan.md`：`# 改编方案\n\n（在 Studio 中打开本作品，与 inkos-remaster 对话后填写。）\n`
