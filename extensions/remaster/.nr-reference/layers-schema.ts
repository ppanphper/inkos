// Read-only excerpts: character and story layer schema (src/source-ir-v2.ts)

export const CharacterTierSchema = z.enum(["lead", "core_support", "antagonist"]);

/** STEAL indirect-characterization channel (design D9): S=对白 T=内心 E=他人反应
 * A=行动 L=外观. */
export const StealChannelSchema = z.enum(["S", "T", "E", "A", "L"]);

/** Where the reaction shot sits relative to what it characterizes (design D9). */
export const ShotStructureSchema = z.enum([
  "reaction_before",
  "reaction_after",
  "concurrent",
  "replaces_description",
  "multi_observer_contrast",
]);

/** Knowledge state after a reveal beat (design D9). The old InfoGap enum
 * (knows/partial/unknown) is subsumed here plus "misreads" — an audience that
 * has been actively led to the WRONG conclusion (差点破案又被否掉). */
export const KnowledgeStateSchema = z.enum(["misreads", "unknown", "partial", "knows"]);

export const CharacterArcTurnSchema = z
  .object({
    chapter_id: z.string().min(1),
    shift: z.string().min(1),
  })
  .passthrough();

export const CharacterArcSchema = z
  .object({
    start: z.string().min(1),
    end: z.string().min(1),
    turns: z.array(CharacterArcTurnSchema).default([]),
  })
  .passthrough();

/** Sanderson's three sliders (design D9): sympathy/competence/proactivity each
 * 1–5, plus a free-text note on which slider MOVES over the arc. */
export const SliderProfileSchema = z
  .object({
    sympathy: z.number().int().min(1).max(5),
    competence: z.number().int().min(1).max(5),
    proactivity: z.number().int().min(1).max(5),
    moving_slider: z.string().min(2),
  })
  .passthrough();

export const CharacterSchema = z
  .object({
    name: z.string().min(1),
    aliases: z.array(z.string().min(1)).default([]),
    tier: CharacterTierSchema,
    function_archetype: z.string().min(2), // 功能原型（一句话说清 ta 在故事里干什么）
    obligatory_scenes: z.array(z.string().min(1)).default([]), // ta 触发/承担的题材必备场景
    desire: z.string().min(1),
    fear: z.string().min(1),
    bottom_line: z.string().min(1),
    // Weiland's Lie the character believes + its Ghost/Wound (design D9): the
    // transferable arc core, not a concrete backstory event.
    misbelief_lie: z.string().min(2),
    wound_ghost: z.string().min(2),
    slider_profile: SliderProfileSchema,
    voice_signature: z.string().min(2), // 说话口吻的可辨识特征
    arc: CharacterArcSchema,
    relationship_role: z.string().min(1),
    evidence_chapters: z.array(z.string().min(1)).min(1),
  })
  .passthrough();

export const PovPortraitEvidenceSchema = z
  .object({
    chapter_id: z.string().min(1),
    quote: z.string().min(4), // 逐字原文引证；gate 再验它是否真在该章
    note: z.string().min(1).optional(),
  })
  .passthrough();

export const PovViewerSchema = z
  .object({
    viewer: z.string().min(1), // 谁在看
    facet: z.string().min(1), // 看到主角的哪一面
    // info_gap moved out to reveal_schedule (design D9): the viewer table is now
    // purely about HOW the portrait is drawn, not who-knows-what.
    steal_channel: StealChannelSchema, // 走哪条间接塑造通道
    shot_structure: ShotStructureSchema, // 反应镜头的结构位
    portrait_function: z.string().min(1), // 这双眼睛承担的塑造功能
    evidence: z.array(PovPortraitEvidenceSchema).min(1),
  })
  .passthrough();

export const PovPortraitLedgerEntrySchema = z
  .object({
    subject: z.string().min(1), // 被塑造的人物（须在 characters[] 里）
    viewers: z.array(PovViewerSchema).min(2), // ≥2 双眼睛才叫多视角
  })
  .passthrough();

export const CharacterRecipeCardSchema = z
  .object({
    name: z.string().min(1),
    trigger: z.string().min(1), // 触发器
    effect: z.string().min(1),
    evidence_chapters: z.array(z.string().min(1)).min(1),
  })
  .passthrough();

// --- Reveal schedule (design D9): the揭秘顺序 promoted to a first-class structure.
// One entry per engine-level secret; rows are ordered audience batches. The gate
// (not this schema) enforces batch_order strictly-increasing + chapter_ref
// non-decreasing + planted_ref anchoring; position_pct is driver-stamped.

export const RevealRowSchema = z
  .object({
    batch_order: z.number().int().min(1),
    audience_batch: z.string().min(1), // 这批观众是谁
    knowledge_state: KnowledgeStateSchema, // 该拍之后的新状态
    trigger_beat: z.string().min(2), // 被什么事件触发
    chapter_ref: z.string().min(1),
    rtb_beat: z.string().min(1).optional(), // 可选：对应节拍名
    position_pct: z.number().min(0).max(100).optional(), // 驱动确定性盖章，模型不填
    reader_state: KnowledgeStateSchema, // 读者此刻的知情态
    payoff_type: z.string().min(2), // 配的爽点类型
    planted_ref: z.array(z.string().min(1)).default([]), // 伏笔埋在哪几章（第 1 批可空）
  })
  .passthrough();

export const RevealScheduleEntrySchema = z
  .object({
    secret_id: z.string().min(1),
    secret_desc: z.string().min(2), // 秘密是什么（含马甲分面）
    rows: z.array(RevealRowSchema).min(2),
  })
  .passthrough();

export const CharacterLayerSchema = z
  .object({
    characters: z.array(CharacterSchema).min(3),
    pov_portrait_ledger: z.array(PovPortraitLedgerEntrySchema).min(1),
    reveal_schedule: z.array(RevealScheduleEntrySchema).min(1),
    reveal_invariants: z.array(z.string().min(1)).min(1), // 书级排序律句集
    character_recipe_cards: z.array(CharacterRecipeCardSchema).min(3),
  })
  .passthrough();

/** D9 deterministic repair: a reveal schedule IS a timeline and chapters are
 * its ground truth — models occasionally order rows thematically (first live
 * run: true_affection C76 before C62). Sort each secret's rows by chapter
 * number (stable on ties/unparseable refs) and renumber batch_order 1..n.
 * Returns one note per secret whose rows actually moved. */
export function normalizeRevealScheduleOrder(layer: Record<string, unknown>): string[] {
  const notes: string[] = [];
  const schedule = Array.isArray(layer["reveal_schedule"]) ? (layer["reveal_schedule"] as Record<string, unknown>[]) : [];
  for (const secret of schedule) {
    const rows = Array.isArray(secret["rows"]) ? (secret["rows"] as Record<string, unknown>[]) : [];
    if (!rows.length) continue;
    const chapterNumOf = (row: Record<string, unknown>): number | undefined => {
      const match = /(\d+)/.exec(String(row["chapter_ref"] ?? ""));
      return match ? Number(match[1]) : undefined;
    };
    const tagged = rows.map((row, idx) => ({ row, idx }));
    tagged.sort((a, b) => (chapterNumOf(a.row) ?? a.idx) - (chapterNumOf(b.row) ?? b.idx) || a.idx - b.idx);
    const moved = tagged.some((entry, idx) => entry.idx !== idx);
    tagged.forEach((entry, idx) => {
      entry.row["batch_order"] = idx + 1;
    });
    secret["rows"] = tagged.map((entry) => entry.row);
    if (moved) notes.push(`${String(secret["secret_id"] ?? "(unnamed)")}: rows re-sorted into chapter order, batch_order renumbered`);
  }
  return notes;
}

// ---------------------------------------------------------------------------
// D10 故事层 — story_layer (R-story, additive & OPTIONAL). Owner审读全书仪表盘时
// 抱怨"我没看到原著剧情"——账本里剧情原料齐全 (zhanggang / story_event /
// on_stage) 但被打碎埋在 QC 表里。这一层把它抬成一等产物。V2 (2026-07-19) 按 owner
// 拍板的五层金字塔 + 故事线横截面重设计：logline 一句话卖点（L0）→ book_synopsis
// 全书梗概·必须剧透结局（L1）→ story_threads 分线各自从头讲到尾（L2，甜宠的感情线/
// 揭秘线两台发动机不再被时间轴揉没）→ story_segments 分段脉络+每段转折（L3）→ 每章
// 速览确定性派生（L4，HTML 侧）；外加 setting_bible 设定集（转换层 world-shell 直接
// 输入）。剧情复述只进拆解讨论，不进新书成品——理解层，不逐章照搬。段落/线阶段顺序由
// normalizeStorySegmentOrder / normalizeStoryThreadStages 确定性按章号修复（章号是
// ground truth，模型偶尔按主题排序），schema/门都不硬判排序。Hard bounds 只挡糊弄/
// 跑飞（anti-糊弄）；质量判断（覆盖缺口/重叠/必备线缺失/类别越界/段过长/梗概过薄）走门
// 的 warn。setting category 从 schema 硬枚举改为字符串 + 门按题材插件清单校验——校验
// 搬家不是放松（枚举坐标仍在提示词骨架里锚定，只是坐标值来自插件，换题材零改模板）。
// ---------------------------------------------------------------------------

/** A 3-digit chapter id ("C001"). Segments/settings/thread-stages anchor to real chapters. */
const CHAPTER_ID_RE = /^C\d{3}$/;

/** One stage of a story thread's arc — a chapter-bounded slice of its推进. */
export const StoryThreadStageSchema = z
  .object({
    stage_summary: z.string().min(20),
    from_chapter: z.string().regex(CHAPTER_ID_RE),
    to_chapter: z.string().regex(CHAPTER_ID_RE),
  })
  .passthrough();

/** A story thread (L2 横截面): one narrative line (主线/感情线/揭秘线/…) told from
 * head to tail in stages. `thread_type` is a FREE string here — the题材-specific
 * vocab is anchored via genre-plugin injection into the prompt and validated by
 * the gate (requiredThreadTypes / thread_vocab), NOT frozen in the schema, so a
 * new genre swaps its vocab with zero schema change. `linked_secret_ids` point a
 * 揭秘线 at reveal_schedule secret_ids instead of re-describing the batches. */
export const StoryThreadSchema = z
  .object({
    thread_name: z.string().min(1),
    thread_type: z.string().min(1),
    positioning: z.string().min(5), // 一句话定位
    stages: z.array(StoryThreadStageSchema).min(1),
    linked_secret_ids: z.array(z.string().min(1)).default([]),
  })
  .passthrough();

export const StorySegmentSchema = z
  .object({
    segment_title: z.string().min(1),
    from_chapter: z.string().regex(CHAPTER_ID_RE),
    to_chapter: z.string().regex(CHAPTER_ID_RE),
    summary: z.string().min(40), // hard floor; the ≥120字 target is a prompt anchor + gate warn
    turn: z.string().min(5), // 本段转折一句
  })
  .passthrough();

/** Setting-bible category. STRING (not a frozen enum): the allowed set is a题材
 * decision that lives in the genre-story plugin (relocated from schema to gate by
 * design D10 v2 — the enum coordinate is still anchored in the prompt skeleton,
 * only its VALUES come from the plugin so修仙 can swap "关系与婚姻设定" for
 * "力量体系" without touching this file). The gate validates category against the
 * plugin's list; the language gate skips it (controlled Chinese vocab). */
export const SettingEntrySchema = z
  .object({
    category: z.string().min(1),
    item: z.string().min(1),
    description: z.string().min(10),
    evidence_chapters: z.array(z.string().min(1)).default([]),
  })
  .passthrough();

export const StoryLayerSchema = z
  .object({
    logline: z.string().min(5), // L0 一句话卖点
    book_synopsis: z.string().min(150), // L1 全书梗概（≥150 hard floor；700-1100 目标是 prompt 锚 + 门 warn）
    story_threads: z.array(StoryThreadSchema).min(2), // L2 故事线横截面
    story_segments: z.array(StorySegmentSchema).min(3), // L3 分段脉络
    setting_bible: z.array(SettingEntrySchema).min(5), // 设定集
  })
  .passthrough();

/** D10 deterministic repair (mirrors normalizeRevealScheduleOrder): story_segments
 * ARE a plot timeline and chapters are its ground truth — a model occasionally
 * orders segments thematically. Stable-sort by the numeric value of from_chapter
 * (ties / unparseable refs keep original order). Returns one note per moved
 * segment (empty array when nothing shifted). */
export function normalizeStorySegmentOrder(layer: Record<string, unknown>): string[] {
  const notes: string[] = [];
  const segments = Array.isArray(layer["story_segments"]) ? (layer["story_segments"] as Record<string, unknown>[]) : [];
  if (!segments.length) return notes;
  const fromNumOf = (seg: Record<string, unknown>): number | undefined => {
    const match = /(\d+)/.exec(String(seg["from_chapter"] ?? ""));
    return match ? Number(match[1]) : undefined;
  };
  const tagged = segments.map((seg, idx) => ({ seg, idx }));
  tagged.sort((a, b) => (fromNumOf(a.seg) ?? a.idx) - (fromNumOf(b.seg) ?? b.idx) || a.idx - b.idx);
  tagged.forEach((entry, newIdx) => {
    if (entry.idx !== newIdx) {
      notes.push(`segment "${String(entry.seg["segment_title"] ?? "(untitled)")}" moved from position ${entry.idx + 1} to ${newIdx + 1} (sorted by from_chapter)`);
    }
  });
  if (notes.length) layer["story_segments"] = tagged.map((entry) => entry.seg);
  return notes;
}

/** D10 v2 deterministic repair (mirrors normalizeStorySegmentOrder, per thread):
 * a thread's stages ARE a plot timeline within that line — a model occasionally
 * orders them thematically. Within each thread, stable-sort stages by the numeric
 * value of from_chapter (ties / unparseable refs keep original order) and mutate
 * only when something moved. Returns one note per thread whose stages shifted. */
export function normalizeStoryThreadStages(layer: Record<string, unknown>): string[] {
  const notes: string[] = [];
  const threads = Array.isArray(layer["story_threads"]) ? (layer["story_threads"] as Record<string, unknown>[]) : [];
  for (const thread of threads) {
    const stages = Array.isArray(thread["stages"]) ? (thread["stages"] as Record<string, unknown>[]) : [];
    if (stages.length < 2) continue;
    const fromNumOf = (stage: Record<string, unknown>): number | undefined => {
      const match = /(\d+)/.exec(String(stage["from_chapter"] ?? ""));
      return match ? Number(match[1]) : undefined;
    };
    const tagged = stages.map((stage, idx) => ({ stage, idx }));
    tagged.sort((a, b) => (fromNumOf(a.stage) ?? a.idx) - (fromNumOf(b.stage) ?? b.idx) || a.idx - b.idx);
    if (tagged.some((entry, idx) => entry.idx !== idx)) {
      notes.push(`thread "${String(thread["thread_name"] ?? "(unnamed)")}" stages re-sorted into chapter order`);
      thread["stages"] = tagged.map((entry) => entry.stage);
    }
  }
  return notes;
}

// ---------------------------------------------------------------------------
// meta + top-level book_ir_v2
// ---------------------------------------------------------------------------

export const BookIrV2MetaSchema = z
  .object({
    source: z.string().min(1),
    language: SourceLanguageSchema,
    total_chapters: z.number().int().min(1),
    genre_plugin: z.string().min(1),
    run_profile: z.string().min(1),
  })
  .passthrough();
export type BookIrV2Meta = z.infer<typeof BookIrV2MetaSchema>;

export const BookIrV2Schema = z
