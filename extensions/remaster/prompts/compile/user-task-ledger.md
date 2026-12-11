# 任务 · 账本 pass

本块 `{BLOCK_ID}`，覆盖 {FIRST_CID}..{LAST_CID}，共 {CHAPTER_COUNT} 章。逐章记账，每章一条 `chapter_ledger` ＋ 一条 `qa_selfcheck`，章号连续、不重不漏。

前序块状态（用于本块 `paid` 的连贯与情绪基线，只作参考，不复述、不回填）：

{PRIOR_STATE_BLOCK}

返回**一个 JSON 对象** = 一个 `ChapterLedgerBlock`。`meta` 由系统补，你只写下面字段：

```json
{
  "block_id": "{BLOCK_ID}", "chapter_range": "{FIRST_CID}-{LAST_CID}",
  "chapter_ledger": [{
    "chapter_id": "C…", "title": "…",
    "zhanggang": "120–200字详细剧情，理解层", "understanding_only": true,
    "scenes": [{
      "seq": "S1", "story_event": "过去式动作句，一句话说清这场发生了什么",
      "word_share": 0, "value_shift": { "from": "起点价值极", "to": "终点价值极" },
      "polarity": "如 -/+、+/-、-/++、-/--", "turning_point": "none | action | revelation",
      "function_tag": "这场承担的功能", "on_stage": ["在场人物"], "pov": "视角人物"
    }],
    "emotion_curve": { "heroine": [每场一个 −9~+9 整数], "reader": [每场一个 −9~+9 整数] },
    "five_commandments": { "ii": "激励事件", "pc": "复杂化", "crisis": "危机二选一难题", "climax": "高潮", "resolution": "余波", "watery": false },
    "expectation_ledger": { "planted": ["本章埋的伏笔"], "paid": ["本章回收的伏笔"], "instant": ["即时·本章内兑现"], "midterm": ["中期·几章内"], "book": ["全书层"] },
    "function_sequence": ["功能符号串，供下游重组"]
  }],
  "qa_selfcheck": [{ "chapter_id": "C…", "questions": ["3–5 条能验证本章覆盖的原文问答题"] }]
}
```

`emotion_curve` 两轨各与 `scenes` 等长；`word_share` 为占本章字数的百分比。金样例是深度与粒度的唯一标尺。
