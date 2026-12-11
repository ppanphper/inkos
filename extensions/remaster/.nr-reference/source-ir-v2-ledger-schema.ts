// Read-only excerpts from novel-remaster src/source-ir-v2.ts (zod schema, reference only)

export const SourceLanguageSchema = z.enum(["zh", "en"]);

// ---------------------------------------------------------------------------
// R3 账本层 — chapter_ledger[]
// ---------------------------------------------------------------------------

export const ValueShiftSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
  })
  .passthrough();

export const SceneSchema = z
  .object({
    // seq accepts a positive int OR a non-empty label ("S1") — models emit both;
    // curve alignment keys on scenes[].length, not on the seq value.
    seq: z.union([z.number().int().min(1), z.string().min(1)]),
    story_event: z.string().min(1),
    /** Percentage of chapter word budget this scene occupies (0–100). */
    word_share: z.number().min(0).max(100),
    value_shift: ValueShiftSchema,
    /** e.g. "+/-", "-/+", "+/++" — free-form极性 label; not gate-keyed. */
    polarity: z.string().min(1),
    turning_point: TurningPointSchema,
    function_tag: z.string().min(1),
    on_stage: z.array(z.string().min(1)).default([]),
    pov: z.string().min(1),
  })
  .passthrough();

/** −9..+9 integer emotion score. Field-level bound; the schema+coverage gate
 * re-checks this on RAW data so a 双轨越界 (e.g. 12) is caught even pre-parse. */
const EmotionScoreSchema = z.number().int().min(-9).max(9);

export const EmotionCurveSchema = z
  .object({
    heroine: z.array(EmotionScoreSchema),
    reader: z.array(EmotionScoreSchema),
  })
  .passthrough();

export const FiveCommandmentsSchema = z
  .object({
    ii: z.string().min(1), // 激励事件 inciting incident
    pc: z.string().min(1), // 复杂化 progressive complications
    crisis: z.string().min(1),
    climax: z.string().min(1),
    resolution: z.string().min(1),
    watery: z.boolean(), // 水章标记 — cross-checked by the watery-consistency gate
  })
  .passthrough();

export const ExpectationLedgerSchema = z
  .object({
    planted: z.array(z.string().min(1)).default([]), // 本章埋下的伏笔（forward-leak gate scans these）
    paid: z.array(z.string().min(1)).default([]), // 本章回收的伏笔
    instant: z.array(z.string().min(1)).default([]), // 即时层（本章内兑现）
    midterm: z.array(z.string().min(1)).default([]), // 中期层（几章内兑现）
    book: z.array(z.string().min(1)).default([]), // 全书层（大结局才兑现）
  })
  .passthrough();

export const ChapterLedgerEntrySchema = z
  .object({
    chapter_id: z.string().min(1),
    title: z.string().min(1),
    zhanggang: z.string().superRefine((val, ctx) => {
      const n = zhanggangLength(val);
      if (n < ZHANGGANG_HARD_MIN || n > ZHANGGANG_HARD_MAX) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `zhanggang length ${n} outside hard ${ZHANGGANG_HARD_MIN}-${ZHANGGANG_HARD_MAX}字 bounds (target band ${ZHANGGANG_MIN}-${ZHANGGANG_MAX} is gate-warn)`,
        });
      }
    }),
    /** Understanding-layer marker (R1-①): the章纲 is for comprehension, not a
     * direct writing input. Optional so short driver blocks don't have to stamp
     * it, defaulted true. */
    understanding_only: z.literal(true).default(true),
    scenes: z.array(SceneSchema).min(1),
    emotion_curve: EmotionCurveSchema,
    five_commandments: FiveCommandmentsSchema,
    expectation_ledger: ExpectationLedgerSchema,
    function_sequence: z.array(z.string().min(1)).default([]),
  })
  .passthrough()
  .superRefine((entry, ctx) => {
    const scenes = entry.scenes ?? [];
    const heroine = entry.emotion_curve?.heroine ?? [];
    const reader = entry.emotion_curve?.reader ?? [];
    if (heroine.length !== scenes.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["emotion_curve", "heroine"],
        message: `heroine emotion_curve length ${heroine.length} != scenes length ${scenes.length}`,
      });
    }
    if (reader.length !== scenes.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["emotion_curve", "reader"],
        message: `reader emotion_curve length ${reader.length} != scenes length ${scenes.length}`,
      });
    }
    // word_share should sum ≈100 per chapter; only flag egregious deviation so
    // rounding / minor drift (80–120) is tolerated (design deliverable #1).
    const sum = scenes.reduce((acc, scene) => acc + (typeof scene.word_share === "number" ? scene.word_share : 0), 0);
    if (scenes.length && (sum < 80 || sum > 120)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scenes"],
        message: `scene word_share sum ${sum} outside 80-120 tolerance band`,
      });
    }
  });

// ---------------------------------------------------------------------------
// R3 手法层 — craft_chapters[] (high-energy chapters only)
// ---------------------------------------------------------------------------

export const CraftCardSchema = z
  .object({
    name: z.string().min(1),
    quote: z.string().min(1),
    effect: z.string().min(1),
    reusable_pattern: z.string().min(1),
  })
  .passthrough();

export const SensorySchema = z
  .object({
    beauty: z.array(z.string().min(1)).default([]),
    body: z.array(z.string().min(1)).default([]),
    tension: z.array(z.string().min(1)).default([]),
    density_pct: z.number().min(0).max(100),
    placement: z.string().min(1), // 投放位置（集中/均匀）
    heat_band: z.string().min(1), // 冷热档位 label
  })
  .passthrough();

export const FormulaCardSchema = z
  .object({
    name: z.string().min(1),
    components: z.array(z.string().min(1)).default([]),
    parameters: z.string().min(1),
    reuse_note: z.string().min(1),
  })
  .passthrough();

export const QaSelfcheckEntrySchema = z
  .object({
    chapter_id: z.string().min(1),
    // ≥3 non-empty is a COVERAGE-gate concern (runtime), not schema — keep the
    // schema lenient so the gate owns the floor and can report it per-chapter.
    questions: z.array(z.string().min(1)).default([]),
  })
  .passthrough();

// ---------------------------------------------------------------------------
// D8+D9 人物层 — character_layer (R-char, additive & OPTIONAL). A whole-book
//累积 product, not per-chapter: 人物档案卡（含谎言/心结/三滑杆/口吻/必备场景）+
// 多视角塑造账（间接塑造通道 STEAL + 反应镜头结构）+ 揭秘时间表（信息差引擎，D9 把
// info_gap 从塑造账移到这里）+ 排序铁律 + 人设配方卡. The pov-portrait quotes carry
//逐字原文 evidence — the gate (not this schema) enforces the anti-fabrication
// substring check; here the only structural floor on a quote is a ≥4字 non-empty
// string so a degenerate "" can't slip in. The reveal_schedule ordering laws
// (batch_order strictly increasing, chapter_ref non-decreasing, planted_ref
// anchoring) are gate-enforced, not schema-enforced.
// ---------------------------------------------------------------------------

 * of qa_selfcheck + block identity. Block-level validation is therefore its own
 * entry point so the driver can gate a candidate before merge.
 */
export const ChapterLedgerBlockSchema = z
  .object({
    block_id: z.string().min(1).optional(),
    chapter_range: z.string().min(1).optional(),
    meta: BookIrV2MetaSchema.partial().optional(),
    chapter_ledger: z.array(ChapterLedgerEntrySchema).min(1),
    craft_chapters: z.array(CraftChapterSchema).optional(),
    qa_selfcheck: z.array(QaSelfcheckEntrySchema).optional(),
  })
  .passthrough();
export type ChapterLedgerBlock = z.infer<typeof ChapterLedgerBlockSchema>;

