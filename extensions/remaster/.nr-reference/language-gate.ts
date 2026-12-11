// Read-only excerpt: language gate from src/source-ir-v2-gates.ts:269-362
export interface LanguageGateOptions {
  language?: "zh" | "en";
  /** Cap on reported hits (defensive; still a single hard fail). */
  maxHits?: number;
}

/** Field names whose value is an ID / enum / label / language-agnostic marker,
 * or is legitimately English even in a zh book (western beat names, heat bands,
 * character names in pov/on_stage). These are skipped by the language scan —
 * the same carve-outs as V1's countLatinHeavyStringsForZh skip list. */
const LANGUAGE_SKIP_FIELDS = new Set([
  "chapter_id", "block_id", "chapter_range", "turning_point", "polarity", "seq",
  "pov", "on_stage", "western_beat", "heat_band", "band", "density_pct",
  "word_share", "src_pct", "deviation_is_feature", "understanding_only",
  "watery", "total_chapters", "genre_plugin", "run_profile", "source",
  "language", "downstream_constraint",
  // character_layer enums/labels (R-char + D9): tier / steal_channel /
  // shot_structure / knowledge_state / reader_state are language-agnostic
  // markers; secret_id is a slug; rtb_beat is a western beat name (English even
  // in a zh book). The layer's real natural-language fields (function_archetype,
  // desire, fear, bottom_line, misbelief_lie, wound_ghost, moving_slider,
  // voice_signature, obligatory_scenes, secret_desc, audience_batch,
  // trigger_beat, payoff_type, reveal_invariants, facet, portrait_function,
  // recipe name/trigger/effect, quotes) are NOT skipped — the recursive scan
  // walks them like any other prose field.
  "tier", "steal_channel", "shot_structure", "knowledge_state", "reader_state",
  "secret_id", "rtb_beat",
  // story_layer (R-story): from_chapter/to_chapter hold chapter ids (language-
  // agnostic), and `category` is a controlled Chinese enum (would false-trip an
  // en book). D10 v2: `thread_type` is controlled Chinese thread vocab (same
  // rationale as category), and `linked_secret_ids` are English reveal-schedule
  // slugs (also matched by the /(id|ids)$/ skip below, listed here for clarity).
  // The layer's real prose (logline, book_synopsis, segment_title, summary, turn,
  // thread_name, positioning, stage_summary, setting item/description) is NOT
  // skipped — the recursive scan walks it.
  "from_chapter", "to_chapter", "category", "thread_type", "linked_secret_ids",
]);

function isSkippedLanguagePath(field: string): boolean {
  if (LANGUAGE_SKIP_FIELDS.has(field)) return true;
  return /(^|_)(id|ids)$/.test(field);
}

interface LanguageHit {
  path: string;
  sample: string;
}

function scanLanguage(value: unknown, path: string, field: string, language: "zh" | "en", hits: LanguageHit[], cap: number): void {
  if (hits.length >= cap) return;
  if (typeof value === "string") {
    if (isSkippedLanguagePath(field)) return;
    if (language === "en") {
      if (hasCjk(value)) hits.push({ path, sample: value.slice(0, 80) });
    } else {
      const latinWords = value.match(/[A-Za-z][A-Za-z'-]{2,}/g) ?? [];
      const cjkCount = (value.match(/[一-鿿]/g) ?? []).length;
      if (latinWords.length >= 4 && cjkCount < 4) hits.push({ path, sample: value.slice(0, 100) });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((child, idx) => scanLanguage(child, `${path}[${idx}]`, field, language, hits, cap));
    return;
  }
  if (value && typeof value === "object") {
    // meta subtree is machine metadata (paths, slugs) — skip wholesale.
    if (path === "$.meta" || path.startsWith("$.meta.")) return;
    for (const [key, child] of Object.entries(value as Rec)) {
      scanLanguage(child, `${path}.${key}`, key, language, hits, cap);
    }
  }
}

export function languageGate(data: unknown, options: LanguageGateOptions = {}): GateResult {
  const gate = "language";
  const language = options.language ?? (asRecord(asRecord(data)["meta"])["language"] as "zh" | "en" | undefined);
  if (language !== "zh" && language !== "en") {
    return makeResult([{ gate, detail: "source language unknown (no meta.language / option); language scan skipped", severity: "warn" }]);
  }
  const cap = options.maxHits ?? 20;
  const hits: LanguageHit[] = [];
  scanLanguage(data, "$", "$", language, hits, cap);
  if (hits.length === 0) return makeResult([]);
  return makeResult(
    hits.map((hit) => ({
      gate,
      detail: language === "en"
        ? `English-source field contains CJK text at ${hit.path}: ${hit.sample}`
        : `Chinese-source field is latin-heavy at ${hit.path}: ${hit.sample}`,
      severity: "fail" as const,
    })),
  );
}
