# 任务 · 人物层（全书级）

多视角塑造是信息差引擎的载体——每个观察者只握一部分真相，所以每个人眼里的主角都不一样。这一层拆四样东西：①档案卡按**功能**拆人（不按性格拆）：ta 在故事里干什么、信了什么谎、伤在哪、三根滑杆（同情/能力/主动，**一律 1-5 整数，5=拉满**）各多高、哪根在动；②塑造账管"用谁的眼睛画哪张侧脸"；③**揭秘时间表**管"哪批观众在什么时候知道了什么"——投放顺序本身就是配方，批次、触发、爽点一个都不能少；④人设配方卡沉淀可迁移的技巧。范围＝主角＋核心配角，以功能定位为准，不设人数上限，跑龙套不入档；时间表只给**引擎级秘密**建（驱动全书信息差的那种），小秘密不建。

视角统计（谁在哪些场当 POV、谁被谁观察，已确定性预计算）：

{POV_STATS_BLOCK}

全书章纲速览：

{LEDGER_DIGEST_BLOCK}

## 金样例（照这个深度拆）

{CHARACTER_GOLD_BLOCK}

返回**一个 JSON 对象** = 一个 `character_layer`。此阶段塑造账的 `quote` 一律留空字符串 `""`（下一步单独取证）；`position_pct` 由系统计算，不用填：

```json
{
  "characters": [{
    "name": "真名", "aliases": ["别称"], "tier": "lead | core_support | antagonist",
    "function_archetype": "功能原型：ta 在故事里干什么（不是形容长相）",
    "obligatory_scenes": ["ta 负责触发/承担的题材必备场景"],
    "desire": "想要", "fear": "恐惧", "bottom_line": "底线",
    "misbelief_lie": "ta 信的谎言（可迁移的公式，不是具体往事）",
    "wound_ghost": "谎言的来处：心结/旧伤",
    "slider_profile": { "sympathy": 4, "competence": 5, "proactivity": 3,
      "moving_slider": "哪根杆在全书里移动、往哪移" },
    "voice_signature": "说话口吻的可辨识特征",
    "arc": { "start": "开篇状态", "end": "收束状态",
      "turns": [{ "chapter_id": "C…", "shift": "这一章 ta 变了什么" }] },
    "relationship_role": "在关系网里的角色", "evidence_chapters": ["C…"]
  }],
  "pov_portrait_ledger": [{
    "subject": "被塑造的主角（须在 characters 里）",
    "viewers": [{
      "viewer": "谁在看", "facet": "看到主角的哪一面",
      "steal_channel": "S | T | E | A | L（对白/内心/他人反应/行动/外观）",
      "shot_structure": "reaction_before | reaction_after | concurrent | replaces_description | multi_observer_contrast",
      "portrait_function": "这双眼睛承担的塑造功能",
      "evidence": [{ "chapter_id": "C…", "quote": "" }]
    }]
  }],
  "reveal_schedule": [{
    "secret_id": "英文短id", "secret_desc": "秘密是什么（含马甲分面）",
    "rows": [{
      "batch_order": 1, "audience_batch": "这批观众是谁",
      "knowledge_state": "misreads | unknown | partial | knows（该拍之后的新状态）",
      "trigger_beat": "被什么事件触发", "chapter_ref": "C…", "rtb_beat": "可选：对应节拍名",
      "reader_state": "misreads | unknown | partial | knows（读者此刻的知情态，同一套四档）", "payoff_type": "配的爽点类型",
      "planted_ref": ["伏笔埋在哪几章（第 1 批可空）"]
    }]
  }],
  "reveal_invariants": ["这本书的排序铁律，一句一条"],
  "character_recipe_cards": [{
    "name": "配方名（如 对比引擎/视角分工）", "trigger": "触发器",
    "effect": "起什么作用", "evidence_chapters": ["C…"]
  }]
}
```

滑杆取值一律 1-5 整数（5=拉满，别用十分制）；每个 `subject` 至少两双眼睛；`chapter_id`/`chapter_ref` 只用账本里真实存在的章号；揭秘的每一拍要能指回埋伏笔的章（`planted_ref`），指不回的说明它不是揭秘而是补设定——别记进时间表。
