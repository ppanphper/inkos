# 题材 overlay:WESTERN CULTIVATION / PROGRESSION FANTASY(Royal Road / KU 连载)

西方修仙文(cultivation / progression fantasy)是**修炼-FORWARD**的题材:读者追的是境界阶梯、功法、资源、宗门与生死试炼。这个读者盘最早就是中文修仙英译养出来的,源书的修仙/仙侠/玄幻/凡人流直接同源,转换成本 LOW;真正的成本在于压缩注水和改掉英语读者反感的网文习惯。

**长度:** 遵从上游计算出的章节 band。单卷压到西方书架长度(几百万字切成系列),不要照搬源书章数。

---

## Per-volume beat shape(境界主轴 + 宗门/生存主线交织)
- **0–10% Awakening / Low Start** —— 主角的起点困境(废脉、出身低微、被逐)和金手指在前 3 章内出现;第一个修炼目标立住。
- **10–30% Foundation Arc** —— 入门、第一部功法、第一批资源;用一个封闭场景(宗门考核、秘境、坊市)教修炼规则。
- **30–50% First Breakthrough** —— 第一次破境,有代价、有风险、有旁观者的反应。
- **~50% Midpoint Revelation** —— 更大的世界层(上宗、古老势力、境界天花板)揭开;主角的位置被重新定义。
- **50–80% Trials and Debts** —— 资源争夺、宗门冲突、人情债;每次进阶都付账。
- **80–95% Tournament / Tribulation Climax** —— 用积累的功法、法宝和准备打赢。
- **95–100% Ascension Hook** —— 新境界 + 拉向下一阶段的钩子。

---

## 读者契约(英语读者的四大抱怨就是四个必改项)
1. **压缩注水** —— 修炼过程不逐日流水账;只写有决策、有代价、有变化的修炼。
2. **砍掉重复打脸循环** —— 「少主嚣张 → 主角隐忍 → 当众打脸」最多作为卷级里程碑,不能每章复制。
3. **主角要有底线和羁绊** —— 不滥杀、有伙伴/师徒/家人,道德选择要有分量。
4. **女性角色不能工具化** —— 有自己的目标、修为和戏份,不做奖品。
另外:诗词典故、儒释道术语做减法,只保留英语圈已消化的词(qi、meridians、core、dao、sect、elder、realm),每个新词第一次出现时在场景里自然解释。

---

## 处置语义(CULTIVATION 专用)
- **KEEP** —— 境界阶梯、功法/资源经济、秘境与试炼、师徒与宗门、越阶战(有解释)。
- **CONVERT** —— 面子文化 → 声誉与地位的具体后果;辈分礼节 → 精简为可读的等级关系;天材地宝堆砌 → 少而关键、有来历的资源。
- **CUT** —— 注水修炼章、重复打脸、无代价奇遇、后宫、配角膨胀。

---

## Beat 槽位词汇
Low Start · Golden Finger · Sect Entry · First Technique · Resource Hunt · Foundation Trial · First Breakthrough · Midpoint Revelation · Sect Conflict · Secret Realm · Tournament · Tribulation · Ascension Hook。

---

## 进度账本登记(PROGRESSION REGISTRY,机器消费,必须输出)
本题材靠「等级/境界/属性/资源/物品」的可见增长供能,这些数值由机器账本逐章计算、校验,写手和审稿员都不自己算。transform 计划里**必须**单独给出一个 fenced block,信息串写成 `progression-registry`,内容是 JSON 草稿(只写标签,不写 id,id 由机器生成):

```progression-registry
{
  "owners": [{ "label": "<主角英文名>", "aliases": ["<短名>"] }, { "label": "<关键配角英文名>", "aliases": ["<短名>"] }, { "label": "World" }],
  "tracks": [
    { "label": "Level", "owner": "<短名>", "kind": "level", "initial": 1 },
    { "label": "<境界轨名>", "owner": "<短名>", "kind": "ladder", "initial": "<起始阶>", "steps": ["<阶1>", "<阶2>", "..."] }
  ],
  "resources": [{ "label": "<货币/经验/自由属性点>", "owner": "<短名>", "initial": 0, "cap": 999999 }],
  "attributes": [{ "label": "<属性名>", "owner": "<短名>", "initial": 10, "min": 1 }],
  "counters": [{ "label": "<击杀数/剩余次数>", "owner": "<短名>", "monotonic": "non-decreasing" }, { "label": "Day", "owner": "World", "initial": 1, "monotonic": "non-decreasing" }],
  "skills": [{ "label": "<起始技能>", "owner": "<短名>", "level": 1 }],
  "items": [{ "label": "<起始物品>", "owner": "<短名>", "quantity": 1 }],
  "panels": [{ "owner": "<短名>", "header": "Status", "fields": ["Level", "<境界轨名>", "<属性名>", "<资源名>"], "showSkills": true }],
  "facts": [{ "label": "<关键秘密或身份的短标签>", "statement": "<一句话写清真相>", "knownBy": ["<从开篇就知道的人的短名>"] }],
  "statuses": [
    { "label": "Location", "owner": "<短名>", "initial": "<开篇所在地>" },
    { "label": "Alive", "owner": "<可能死亡的角色短名>", "values": ["alive", "dead"], "initial": "alive", "terminal": ["dead"] }
  ]
}
```

规则:
- 只登记**会在正文里被读者追踪**的数值;装饰性设定不进账本。第一卷主角一个面板,属性 4–6 项为宜,宁少勿滥。
- ladder 的 steps 必须是**有序的英文阶名**(从低到高),整书要用到的阶都列出;跨大境界的代价写进 world rules,不写进账本。
- 配角只在会与主角发生物品或资源转移、或者需要追踪其知情与状态时，才作为 owner 登记。
- 所有标签用英文正文里会出现的写法(写手会原样抄进面板)。
- `facts` 登记会驱动情节的信息差:秘密、伪装身份、隐藏规则、关键线索。`knownBy` 只写开篇就知道的人;读者开篇就知道的写 `reader`。第一卷 5–15 条为宜,后续新信息由章卡的 `fact.learn` 补登。
- `statuses` 只登记跨章会变、读者会注意的状态:主要人物的位置(自由文本)、可能死亡的角色的生死(`terminal` 写 dead)、会持续多章的伤势。
- 故事内时间用 owner `World` 上的 `Day` 计数器(只增不减);不需要追踪天数的书可以删掉 World 和 Day。
- 战力比较:主要对手、同门、宿敌也登记一条**与主角同 id、同 steps** 的境界/等级轨,机器才能比较双方战力;想限制越级幅度时在顶层写 `"maxUnderdogGap": <阶数>`。
