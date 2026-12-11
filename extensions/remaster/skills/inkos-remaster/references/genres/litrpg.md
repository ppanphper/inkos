# 题材 overlay:LITRPG / SYSTEM APOCALYPSE(Royal Road / KU 连载)

LitRPG 是**成长-FORWARD**的题材:读者追的是「可见的变强」——等级、职业、技能、属性面板、战利品、地下城/楼层推进。源书里的系统流、无限流、网游文、异界升级流是最直接的同源,转换成本 LOW-MEDIUM;都市背景系统流要换到异界/末日/游戏世界舞台。

**长度:** 遵从上游计算出的章节 band。连载读者要的是稳定更新的长系列,单卷压到西方书架长度,不要照搬源书几百万字的体量。

---

## Per-volume beat shape(成长主轴 + 生存/探索主线交织)
- **0–10% Integration / Awakening** —— 系统降临或进入游戏世界,第一个面板和第一个选择(职业/天赋)在第一章内出现;主角的独特优势(build、天赋、知识差)立住。
- **10–30% Tutorial / First Dungeon** —— 用一个有规则的封闭场景(新手区、试炼、第一层)教规则、给第一批战利品、立第一个强敌。
- **30–50% Build Pays Off** —— 主角的 build 第一次在硬仗里兑现;第一次突破/升阶落在这里。
- **~50% Midpoint Tier Shock** —— 世界规则揭开更大一层(更高阶的存在、系统的真实目的、阵营战);主角从「强」跌回「弱」。
- **50–80% Cost and Climb** —— 资源、伤势、同伴、声誉的代价持续存在;每次变强都要付账。
- **80–95% Boss / Trial Climax** —— 用本卷积累的技能和物品打赢,不靠临场白给的新能力。
- **95–100% Next-Tier Hook** —— 结算面板 + 拉向下一阶段的钩子(新地图、新阶、新敌人)。

---

## 读者契约
1. **成长必须可见且可核对。** 每个升级、突破、新技能都在页面上发生,数值前后一致(机器账本守门)。
2. **力量有代价。** 突破消耗资源、承担风险;越级战胜必须有解释(build、准备、地形、牺牲)。
3. **主角要有人味和幽默。** 西方读者反感纯工具人碾压;主角的吐槽、好奇、对系统的态度是留存资产。
4. **面板只在成就时刻出现。** 升级、突破、开箱、结算时给面板;不要每个场景都刷一遍属性。
5. **规则一旦立下就不能为剧情让路。** 系统规则是读者的游戏说明书。

---

## 处置语义(LITRPG 专用)
- **KEEP** —— 等级/技能/战利品/副本推进、越级战(有解释)、知识差优势。
- **CONVERT** —— 中国都市梗、宗门辈分礼节、面子文化打脸 → 改成规则利用、build 碾压、公会/阵营冲突;后宫 → 单一或无感情线、同伴羁绊。
- **CUT** —— 重复的打脸循环、无代价的金手指、属性数字刷屏、配角无限膨胀。

---

## Beat 槽位词汇
Integration · First Panel · Class Choice · Tutorial Trial · First Loot · First Boss · Build Pays Off · Breakthrough · Midpoint Tier Shock · Cost and Climb · Party Bond · Boss Climax · Settlement Panel · Next-Tier Hook。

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
