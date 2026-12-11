# 人物层金样例（恃宠 · 揭秘时间表，深度与粒度以此为准）

引擎级秘密只有一个量级的才建表（本例：隐婚身份）。`knowledge_state` 记该拍**之后**的新状态；
`position_pct` 由系统计算，你不用填。注意读法：批次由内向外、赌注递升，对"全网"故意分面给
（已婚→有男友→线索被否→官宣），中段靠"差点破案又否掉"慢滴吊住读者——这套投放顺序本身就是配方。

```json
{
  "reveal_schedule": [{
    "secret_id": "hidden_marriage",
    "secret_desc": "女主秦梵=谢砚礼的隐婚妻子；男主真实身份叠三重马甲（谢总/佛子/小土狗男友）",
    "rows": [
      { "batch_order": 1, "audience_batch": "读者+夫妻+贴身内圈（秘书/经纪人）", "knowledge_state": "knows", "trigger_beat": "开场设定：婚内日常直接呈现", "chapter_ref": "C001", "reader_state": "knows", "payoff_type": "全知信息差底座", "planted_ref": [] },
      { "batch_order": 2, "audience_batch": "血亲家族（秦家）", "knowledge_state": "partial", "trigger_beat": "当众扑怀喊老公，谢太太身份撑腰", "chapter_ref": "C009", "reader_state": "knows", "payoff_type": "大佬护妻·家族打脸", "planted_ref": ["C001"] },
      { "batch_order": 3, "audience_batch": "精英朋友圈", "knowledge_state": "partial", "trigger_beat": "猫面具宴当众喊老公＋『我太太』介绍", "chapter_ref": "C012", "reader_state": "knows", "payoff_type": "小圈层坐实·占有欲", "planted_ref": ["C009"] },
      { "batch_order": 4, "audience_batch": "全网（只知已婚，不知是谁）", "knowledge_state": "partial", "trigger_beat": "拍卖会拨婚戒公开『我太太喜欢』", "chapter_ref": "C016", "reader_state": "knows", "payoff_type": "全网震惊狂扒谢太太", "planted_ref": ["C012"] },
      { "batch_order": 5, "audience_batch": "发小裴枫（误会引擎）", "knowledge_state": "knows", "trigger_beat": "误会『勾引』顶点甩出结婚证", "chapter_ref": "C022", "reader_state": "knows", "payoff_type": "兄弟社死·误会喜剧", "planted_ref": ["C001"] },
      { "batch_order": 6, "audience_batch": "网友（佛珠归属）", "knowledge_state": "partial", "trigger_beat": "微博官宣佛珠专属谢太太，打脸白月光传闻", "chapter_ref": "C026", "reader_state": "knows", "payoff_type": "打脸蓄力·表白现场", "planted_ref": ["C016"] },
      { "batch_order": 7, "audience_batch": "全网（恋情层）", "knowledge_state": "partial", "trigger_beat": "粉色布加迪＋『是男人，我男人』认领恋情（仍不说婚）", "chapter_ref": "C040", "rtb_beat": "Deepening", "reader_state": "knows", "payoff_type": "转移包养舆论·恋爱认领", "planted_ref": ["C016"] },
      { "batch_order": 8, "audience_batch": "节目组（被迫保密的知情人）", "knowledge_state": "knows", "trigger_beat": "撞见温秘书从别墅出来", "chapter_ref": "C064", "reader_state": "knows", "payoff_type": "知情者投喂·差点掉马", "planted_ref": ["C040"] },
      { "batch_order": 9, "audience_batch": "网友（线索累积又被否）", "knowledge_state": "misreads", "trigger_beat": "银蓝发/谢字耳环/砚台耳环逼近真相——被『照着整容』否掉", "chapter_ref": "C081", "reader_state": "knows", "payoff_type": "慢滴张力·差点破案", "planted_ref": ["C026", "C040"] },
      { "batch_order": 10, "audience_batch": "全网（坐实官宣）", "knowledge_state": "knows", "trigger_beat": "员工串联珠宝线索破案引爆→双向官宣『我的，绝不分手』", "chapter_ref": "C088", "rtb_beat": "Grand Gesture", "reader_state": "knows", "payoff_type": "顶点兑现·全网回扒旧糖", "planted_ref": ["C081", "C087"] }
    ]
  }],
  "reveal_invariants": [
    "读者全程领先：读者 ≥ 旁观圈 ≥ 当事人（本书读者第一章即全知）",
    "每次掉马咬合一个当下困境或打脸对象，惊喜但不意外",
    "对最大观众（全网）分面部分揭示：已婚→有男友→线索被否→官宣，中段靠差点破案的慢滴维持",
    "揭秘批次由内向外（贴身内圈→血亲→圈层→大众），赌注随批次递升"
  ]
}
```

塑造账 viewer 形制示例（一条即可看懂粒度；channel＝走哪条间接塑造通道，structure＝反应镜头的结构位）：

```json
{ "viewer": "温秘书", "facet": "冷面大佬的闷骚宠妻实锤", "steal_channel": "E",
  "shot_structure": "reaction_after", "portrait_function": "贴身见证人：用憋笑把『佛子』人设拆给读者看",
  "evidence": [{ "chapter_id": "C020", "quote": "" }] }
```
