// Read-only excerpts from novel-remaster for porting. Do not import; delete before release.
// ---- planBlocks (source-compile.ts:477-752) ----
function estimateSourceInputTokens(language: string, rawChars: number, rawWords: number): number {
  return language === "en" && rawWords > 0
    ? Math.trunc(rawWords * 1.35 + 12_000)
    : Math.trunc(rawChars * 1.3 + 10_000);
}

function expectedSourceOutputTokens(chapterCount: number): number {
  return 12_000 + chapterCount * 300;
}

function sourceTokenLoadBand(estimatedInputTokens: number, chapterCount: number): PlannedBlock["token_load_band"] {
  const perChapter = estimatedInputTokens / Math.max(chapterCount, 1);
  if (estimatedInputTokens >= 110_000 || perChapter >= 7_000) return "very_dense";
  if (estimatedInputTokens >= 80_000 || perChapter >= 5_200) return "dense";
  if (estimatedInputTokens >= 45_000 || perChapter >= 3_800) return "standard";
  return "light";
}

function sourceExtractionBudget(chapterCount: number, estimatedInputTokens: number): SourceExtractionBudget {
  const band = sourceTokenLoadBand(estimatedInputTokens, chapterCount);
  let bucket = chapterCount <= 12 ? 0 : chapterCount <= 16 ? 1 : 2;
  if (band === "dense") bucket = Math.max(bucket, 1);
  if (band === "very_dense") bucket = Math.max(bucket, 2);

  const budgets: SourceExtractionBudget[] = [
    {
      scale_label: "small-or-light block",
      info_debts: "20-28",
      characters: ">=16",
      relationships: ">=10",
      world_rules: ">=8",
      high_voltage_scenes: ">=6 (下限非上限;外部动作高潮+情感/内向型高潮都抓全)",
      mechanism_evidence: ">=8",
      do_not_copy: ">=12",
    },
    {
      scale_label: "medium or token-dense block",
      info_debts: "26-34",
      characters: ">=18",
      relationships: ">=12",
      world_rules: ">=10",
      high_voltage_scenes: ">=7 (下限非上限;外部动作高潮+情感/内向型高潮都抓全)",
      mechanism_evidence: ">=8",
      do_not_copy: ">=12",
    },
    {
      scale_label: "large or very token-dense block",
      info_debts: "34-46",
      characters: ">=22",
      relationships: ">=16",
      world_rules: ">=12",
      high_voltage_scenes: ">=8 (下限非上限;外部动作高潮+情感/内向型高潮都抓全)",
      mechanism_evidence: ">=10",
      do_not_copy: ">=14",
    },
  ];
  return budgets[bucket];
}

function sourceBlockLoadStats(language: string, rawChars: number, rawWords: number, chapterCount: number): SourceBlockLoadStats {
  const estimatedInput = estimateSourceInputTokens(language, rawChars, rawWords);
  return {
    rawChars,
    rawWords,
    estimatedInputTokensRough: estimatedInput,
    estimatedInputTokensPerChapterRough: Math.round(estimatedInput / Math.max(chapterCount, 1)),
    expectedOutputTokensRough: expectedSourceOutputTokens(chapterCount),
    tokenLoadBand: sourceTokenLoadBand(estimatedInput, chapterCount),
    extractionBudget: sourceExtractionBudget(chapterCount, estimatedInput),
  };
}

function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)))];
}

function chapterNumber(id: string): number {
  const match = /^C?(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

function applySourceCompileProfileOverride(
  base: SourceModelBlockProfile,
  override: V4GatewaySourceCompileProfile | undefined,
  modelName: string,
): SourceModelBlockProfile {
  const profile = {
    ...base,
    model: modelName,
    ...(override?.contextTokens !== undefined ? { contextTokens: override.contextTokens } : {}),
    ...(override?.targetInputTokens !== undefined ? { targetInputTokens: override.targetInputTokens } : {}),
    ...(override?.hardInputTokens !== undefined ? { hardInputTokens: override.hardInputTokens } : {}),
    ...(override?.minChapters !== undefined ? { minChapters: override.minChapters } : {}),
    ...(override?.maxChapters !== undefined ? { maxChapters: override.maxChapters } : {}),
  };
  if (profile.targetInputTokens > profile.hardInputTokens) {
    throw new Error(`Invalid source_compile profile for ${modelName}: target_input_tokens must be <= hard_input_tokens.`);
  }
  if (profile.hardInputTokens > profile.contextTokens) {
    throw new Error(`Invalid source_compile profile for ${modelName}: hard_input_tokens must be <= context_tokens.`);
  }
  if (profile.minChapters > profile.maxChapters) {
    throw new Error(`Invalid source_compile profile for ${modelName}: min_chapters must be <= max_chapters.`);
  }
  return profile;
}

function sourceModelProfile(model: string, gatewayModel?: V4GatewayModelConfig): SourceModelBlockProfile {
  const profileKey = String(gatewayModel?.overlay ?? model).toLowerCase();
  const realModel = gatewayModel?.model ?? MODEL_MAP[profileKey] ?? model;
  const legacyKey = Object.entries(MODEL_MAP).find(([, mapped]) => mapped === realModel)?.[0];
  const key = SOURCE_MODEL_BLOCK_PROFILES[profileKey] ? profileKey : legacyKey ?? profileKey;
  const profile = SOURCE_MODEL_BLOCK_PROFILES[key] ?? SOURCE_MODEL_BLOCK_PROFILES.default;
  return applySourceCompileProfileOverride(profile, gatewayModel?.sourceCompile, realModel);
}

function gatewayRawForProfiles(args: string[], bookDir: string): JsonObject | undefined {
  const configPath = gatewayConfigForExecution(args, bookDir);
  return configPath && existsSync(configPath) ? loadV4GatewayConfigObject(configPath) : undefined;
}

function gatewayModelForProfile(raw: JsonObject | undefined, model: string): V4GatewayModelConfig | undefined {
  return raw ? findV4GatewayModel(raw, model, SOURCE_LEGACY_MODELS) : undefined;
}

function sourceModelProfileForArgs(model: string, raw: JsonObject | undefined): SourceModelBlockProfile {
  return sourceModelProfile(model, gatewayModelForProfile(raw, model));
}

function complexityMultiplier(mode: string, chapters: JsonObject[]): { multiplier: number; reasons: string[] } {
  if (mode === "simple") return { multiplier: 1.12, reasons: ["simple mode"] };
  if (mode === "normal") return { multiplier: 1, reasons: ["normal mode"] };
  if (mode === "dense") return { multiplier: 0.65, reasons: ["dense mode"] };
  if (mode === "conservative") return { multiplier: 0.75, reasons: ["conservative mode"] };
  const chars = chapters.map((chapter) => Number(chapter["char_count"] ?? 0)).filter((value) => value > 0);
  const dialogue = chapters.map((chapter) => Number(chapter["dialogue_ratio"] ?? 0)).filter((value) => value > 0);
  const avgChars = chars.reduce((sum, value) => sum + value, 0) / Math.max(chars.length, 1);
  const p90Chars = percentile(chars, 0.9);
  const maxChars = Math.max(0, ...chars);
  const avgDialogue = dialogue.reduce((sum, value) => sum + value, 0) / Math.max(dialogue.length, 1);
  let multiplier = 1;
  const reasons: string[] = [];
  if (p90Chars > avgChars * 1.3) {
    multiplier -= 0.1;
    reasons.push(`wide chapter-size variance p90=${Math.round(p90Chars)} avg=${Math.round(avgChars)}`);
  }
  if (maxChars > avgChars * 2) {
    multiplier -= 0.08;
    reasons.push(`very long outlier chapter max=${Math.round(maxChars)} avg=${Math.round(avgChars)}`);
  }
  if (avgDialogue > 0 && avgDialogue < 0.3) {
    multiplier -= 0.08;
    reasons.push(`low dialogue ratio avg=${avgDialogue.toFixed(3)} suggests denser exposition/evidence`);
  }
  if (chapters.length > 160) {
    multiplier -= 0.08;
    reasons.push(`long book ${chapters.length} chapters increases rolling-state complexity`);
  }
  multiplier = Math.max(0.62, Math.min(1, multiplier));
  if (!reasons.length) reasons.push("auto mode found no dense-book penalties");
  return { multiplier, reasons };
}

function planBlocksReport(args: string[]): JsonObject {
  const bookDir = findBookDir(flag(args, "--book-dir"));
  const p = paths(bookDir);
  const index = readJson<JsonObject>(p.indexPath);
  const meta = (index["book_meta"] ?? {}) as JsonObject;
  const allChapters = asArray(index["chapters"]).filter((chapter) => chapterNumber(String(chapter["chapter_id"] ?? "")) > 0);
  if (!allChapters.length) throw new Error(`no chapters found in ${p.indexPath}`);
  const first = Number(flag(args, "--first", "1"));
  const last = Number(flag(args, "--last", String(allChapters.length)));
  const chapters = allChapters.filter((chapter) => {
    const num = chapterNumber(String(chapter["chapter_id"]));
    return num >= first && num <= last;
  });
  if (!chapters.length) throw new Error(`no chapters in requested range ${first}-${last}`);

  const models = collectModels(args);
  const gatewayRaw = gatewayRawForProfiles(args, bookDir);
  const profiles = models.map((model) => sourceModelProfileForArgs(model, gatewayRaw));
  const minTarget = Math.min(...profiles.map((profile) => profile.targetInputTokens));
  const minHard = Math.min(...profiles.map((profile) => profile.hardInputTokens));
  const profileMinChapters = Math.min(...profiles.map((profile) => profile.minChapters));
  const profileMaxChapters = Math.min(...profiles.map((profile) => profile.maxChapters));
  const complexity = flag(args, "--complexity", "auto") ?? "auto";
  const { multiplier, reasons } = complexityMultiplier(complexity, allChapters);
  const targetInput = Number(flag(args, "--target-input-tokens", String(Math.round(minTarget * multiplier))));
  const hardInput = Number(flag(args, "--hard-input-tokens", String(Math.max(targetInput, Math.round(minHard * Math.max(multiplier, 0.85))))));
  const minChapters = Number(flag(args, "--min-chapters", String(profileMinChapters)));
  const maxChapters = Number(flag(args, "--max-chapters", String(profileMaxChapters)));
  const maxExpectedOutput = expectedSourceOutputTokens(maxChapters);
  const startBlock = Number(flag(args, "--start-block", "1"));
  const language = String(meta["language"] ?? (Number(meta["total_words"] ?? 0) > 0 ? "en" : "zh"));

  const blocks: PlannedBlock[] = [];
  let idx = 0;
  while (idx < chapters.length) {
    const startIdx = idx;
    let endIdx = idx;
    let rawChars = 0;
    let rawWords = 0;
    while (endIdx < chapters.length) {
      const next = chapters[endIdx];
      const nextChars = rawChars + Number(next["char_count"] ?? 0);
      const nextWords = rawWords + Number(next["word_count"] ?? 0);
      const nextCount = endIdx - startIdx + 1;
      const nextEst = estimateSourceInputTokens(language, nextChars, nextWords);
      if (nextCount > maxChapters) break;
      if (nextCount > minChapters && nextEst > targetInput) break;
      rawChars = nextChars;
      rawWords = nextWords;
      endIdx += 1;
    }
    if (endIdx === startIdx) {
      const only = chapters[endIdx];
      rawChars = Number(only["char_count"] ?? 0);
      rawWords = Number(only["word_count"] ?? 0);
      endIdx += 1;
    }
    const slice = chapters.slice(startIdx, endIdx);
    const firstNum = chapterNumber(String(slice[0]["chapter_id"]));
    const lastNum = chapterNumber(String(slice.at(-1)?.["chapter_id"] ?? ""));
    const load = sourceBlockLoadStats(language, rawChars, rawWords, slice.length);
    blocks.push({
      block_id: `B${String(startBlock + blocks.length).padStart(3, "0")}`,
      first: firstNum,
      last: lastNum,
      chapter_range: `C${String(firstNum).padStart(3, "0")}-C${String(lastNum).padStart(3, "0")}`,
      chapter_count: slice.length,
      raw_chars: rawChars,
      raw_words: rawWords,
      estimated_input_tokens_rough: load.estimatedInputTokensRough,
      estimated_input_tokens_per_chapter_rough: load.estimatedInputTokensPerChapterRough,
      expected_output_tokens_rough: load.expectedOutputTokensRough,
      token_load_band: load.tokenLoadBand,
      extraction_budget: load.extractionBudget,
      budget_status: load.estimatedInputTokensRough > hardInput ? "over_hard" : load.estimatedInputTokensRough > targetInput ? "over_target" : "target",
    });
    idx = endIdx;
  }

  const report: JsonObject = {
    status: blocks.some((block) => block.budget_status === "over_hard") ? "FIX_NEEDED" : "PASS",
    book_dir: bookDir,
    chapter_range: `C${String(first).padStart(3, "0")}-C${String(last).padStart(3, "0")}`,
    models,
    model_profiles: profiles,
    complexity,
    complexity_multiplier: Number(multiplier.toFixed(2)),
    complexity_reasons: reasons,
    budget: {
      target_input_tokens: targetInput,
      hard_input_tokens: hardInput,
      expected_output_tokens_at_max_chapters: maxExpectedOutput,
      target_total_tokens_at_max_chapters: targetInput + maxExpectedOutput,
      hard_total_tokens_at_max_chapters: hardInput + maxExpectedOutput,
      min_chapters: minChapters,
      max_chapters: maxChapters,
      limiting_models: profiles
        .filter((profile) => profile.targetInputTokens === minTarget || profile.hardInputTokens === minHard)
        .map((profile) => ({
          model: profile.model,
          context_tokens: profile.contextTokens,
          target_input_tokens: profile.targetInputTokens,
          hard_input_tokens: profile.hardInputTokens,
          chapter_bounds: `${profile.minChapters}-${profile.maxChapters}`,
        })),
      note: "Context window is not the direct block size. Source-compile keeps room for prompts, rolling state, JSON output, retries, and long-JSON stability; the planner reports input budget separately from expected output reserve.",
    },
    blocks,
  };
  return report;
}

// ---- renderPriorStateV2 (source-compile.ts:884-909) ----
function renderPriorStateV2(bookDir: string, first: number): string {
  if (first <= 1) return "（这是第一块，无前序状态。故事从头开始，不要假设任何已发生事件。）";
  const p = paths(bookDir);
  if (!existsSync(p.blocksDir)) return "（尚无已选定的前序块可参考。）";
  const rows: { num: number; id: string; zhanggang: string; open: string[] }[] = [];
  for (const file of readdirSync(p.blocksDir)) {
    if (!/-selected\.cleaned\.json$/.test(file)) continue;
    const data = readJsonIfExists<JsonObject>(join(p.blocksDir, file));
    for (const entry of asArray(data?.["chapter_ledger"])) {
      const id = String((entry as JsonObject)["chapter_id"] ?? "");
      const num = chapterNum(id);
      if (num === undefined || num >= first) continue;
      const exp = ((entry as JsonObject)["expectation_ledger"] ?? {}) as JsonObject;
      const paid = new Set(asArray(exp["paid"]).map(String));
      const open = asArray(exp["planted"]).map(String).filter((x) => !paid.has(x));
      rows.push({ num, id, zhanggang: String((entry as JsonObject)["zhanggang"] ?? "").slice(0, 60), open });
    }
  }
  if (!rows.length) return "（尚无已选定的前序块章节可参考。）";
  rows.sort((a, b) => a.num - b.num);
  const tail = rows.slice(-PRIOR_STATE_MAX_CHAPTERS);
  const openAll = [...new Set(rows.flatMap((r) => r.open))].slice(0, 12);
  const lines = tail.map((r) => `- ${r.id}：${r.zhanggang}${r.zhanggang.length >= 60 ? "…" : ""}`);
  const openLine = openAll.length ? `\n未收伏笔（供 paid 连贯参考，勿回填）：${openAll.join("；")}` : "";
  return `前序 ${tail.length} 章速览：\n${lines.join("\n")}${openLine}`;
}

// ---- jsonRecovery (source-compile.ts:1015-1131) ----
function repairLikelyUnescapedInnerQuotes(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let changed = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!inString) {
      out += ch;
      if (ch === "\"") inString = true;
      continue;
    }
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === "\"") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      const next = text[j];
      if (next === ":" || next === "," || next === "}" || next === "]") {
        out += ch;
        inString = false;
      } else {
        out += "”";
        changed = true;
      }
      continue;
    }
    out += ch;
  }
  return changed ? out : text;
}

function recoverJson(content: string): JsonObject | undefined {
  const tryParse = (text: string): JsonObject | undefined => {
    try {
      return JSON.parse(text) as JsonObject;
    } catch {
      const repaired = repairLikelyUnescapedInnerQuotes(text);
      if (repaired === text) return undefined;
      try {
        return JSON.parse(repaired) as JsonObject;
      } catch {
        return undefined;
      }
    }
  };
  const direct = tryParse(content);
  if (direct) return direct;
  let stripped = content.trim();
  if (stripped.startsWith("```")) {
    stripped = stripped.replace(/^```\w*\n?/, "").replace(/\n?```$/, "");
    const fenced = tryParse(stripped);
    if (fenced) return fenced;
  }
  const l = content.indexOf("{");
  const r = content.lastIndexOf("}");
  if (l >= 0 && r > l) {
    const sliced = tryParse(content.slice(l, r + 1));
    if (sliced) return sliced;
  }
  if (l >= 0) {
    const balanced = balanceBrackets(content.slice(l));
    const parsed = tryParse(balanced);
    if (parsed) return parsed;
  }
  return undefined;
}

const ENV_API_KEY_REF = /^\{\$([A-Za-z_][A-Za-z0-9_]*)\}$/;

function resolveApiKeyConfig(raw: JsonObject): string | undefined {
  const literal = typeof raw["api_key"] === "string" ? raw["api_key"].trim() : "";
  if (literal) {
    const envMatch = literal.match(ENV_API_KEY_REF);
    return envMatch ? process.env[envMatch[1]] : literal;
  }
  const envName = typeof raw["api_key_env"] === "string" ? raw["api_key_env"].trim() : "";
  return envName ? process.env[envName] : undefined;
}

function resolveConfiguredModel(raw: JsonObject | undefined, fallback: string | undefined, modelAlias?: string): string | undefined {
  if (!raw) return fallback;
  const configured = modelAlias ? findV4GatewayModel(raw, modelAlias, SOURCE_LEGACY_MODELS)?.model : undefined;
  if (configured) return configured;
  return fallback ?? (typeof raw["model"] === "string" && raw["model"].trim() ? raw["model"].trim() : undefined);
}

function balanceBrackets(text: string): string {
  let inString = false;
  let escape = false;
  const stack: string[] = [];
  for (const ch of text) {
    if (escape) {
      escape = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") escape = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if ((ch === "}" && stack.at(-1) === "{") || (ch === "]" && stack.at(-1) === "[")) stack.pop();
  }
  let suffix = inString ? "\"" : "";
  while (stack.length) suffix += stack.pop() === "{" ? "}" : "]";
  return text + suffix;
}

// ---- ledgerQualityScore (source-compile.ts:1353-1375) ----
function ledgerQualityScore(data: JsonObject): number {
  const entries = asArray(data["chapter_ledger"]);
  if (!entries.length) return 0;
  let totalScenes = 0;
  let curveSpanSum = 0;
  let expEntrySum = 0;
  for (const entry of entries) {
    const e = entry as JsonObject;
    totalScenes += asArray(e["scenes"]).length;
    const reader = asArray((e["emotion_curve"] ?? {})["reader"]).filter((v): v is number => typeof v === "number");
    curveSpanSum += reader.length ? Math.max(...reader) - Math.min(...reader) : 0;
    const exp = (e["expectation_ledger"] ?? {}) as JsonObject;
    expEntrySum += ["planted", "paid", "instant", "midterm", "book"].reduce((n, k) => n + asArray(exp[k]).length, 0);
  }
  const n = entries.length;
  const scenesPerCh = totalScenes / n; // ~4-6 in the gold example
  const curveVar = curveSpanSum / n; // reader emotional range per chapter
  const expPerCh = expEntrySum / n; // hook inventory per chapter
  const score = 50 + Math.min(20, scenesPerCh * 4) + Math.min(15, curveVar * 1.5) + Math.min(15, expPerCh * 1.5);
  return Math.max(0, Math.min(100, Number(score.toFixed(1))));
}

/** Full v2 evaluation of one ledger block = schema parse + six gates. The SELECT

// ---- candidateFailureAndSort (source-compile.ts:1595-1630) ----
function classifyCandidateFailure(args: {
  data: JsonObject;
  evalr: LedgerCandidateEval;
  minScore: number;
}): CandidateFailureClass {
  if (args.evalr.passes) return "none";
  if (!args.evalr.schemaOk && asArray(args.data["chapter_ledger"]).length === 0) return "partial_schema";
  if (!args.evalr.languageOk) return "language_gate_failed";
  if (args.evalr.forwardLeakCount > 0) return "forward_leak";
  if (args.evalr.hardFailTotal > 0) return "audit_evidence_failed";
  if (!args.evalr.schemaOk) return "validation_failed";
  return "validator_near_miss";
}

function sortCandidate(a: CandidateReport, b: CandidateReport): number {
  const key = (item: CandidateReport): number[] => [
    item.passes ? 1 : 0,
    item.validation.ok ? 1 : 0,
    item.audit.forward_leak_count === 0 ? 1 : 0,
    item.score.dimensions.output_language.score,
    item.audit.fail_total === 0 ? 1 : 0,
    -item.audit.fail_total,
    item.score.total,
    -item.audit.suspect_total,
    -item.validation.warnings.length,
  ];
  const ak = key(a);
  const bk = key(b);
  for (let i = 0; i < ak.length; i += 1) if (ak[i] !== bk[i]) return bk[i] - ak[i];
  return a.label.localeCompare(b.label);
}

async function selectCandidates(candidates: string[], bookDir: string, bookPath: string | undefined, density: "error" | "warn" | "off", minScore: number, promote: boolean, allowNoPass: boolean, mergeUnique: boolean): Promise<{ selected?: CandidateReport; reportPath: string; candidates: CandidateReport[] }> {
  if (!candidates.length) throw new Error("select requires at least one candidate path");
  const firstReadable = candidates.find((candidate) => existsSync(resolve(candidate)));
  const inferredBlockId = candidates.map(inferBlockIdFromCandidatePath).find(Boolean)

// ---- mergeUniqueLedger (source-compile.ts:1686-1707) ----
function mergeUniqueLedger(base: CandidateReport, contributors: CandidateReport[]): { value: JsonObject; summary: JsonObject } {
  const value = readJson<JsonObject>(base.path);
  const ledger = asArray(value["chapter_ledger"]).map((e) => e as JsonObject);
  const present = new Set(ledger.map((e) => chapterNum(String(e["chapter_id"])) ?? -1));
  let added = 0;
  const addedIds: string[] = [];
  for (const contributor of contributors) {
    const cdata = readJsonIfExists<JsonObject>(contributor.path);
    for (const entry of asArray(cdata?.["chapter_ledger"])) {
      const e = entry as JsonObject;
      const num = chapterNum(String(e["chapter_id"]));
      if (num === undefined || present.has(num)) continue;
      ledger.push(e);
      present.add(num);
      added += 1;
      addedIds.push(String(e["chapter_id"]));
    }
  }
  ledger.sort((a, b) => (chapterNum(String(a["chapter_id"])) ?? 0) - (chapterNum(String(b["chapter_id"])) ?? 0));
  value["chapter_ledger"] = ledger;
  return { value, summary: { mode: "ledger-union", contributors: contributors.length, added, added_chapters: addedIds } };
}

// ---- mergeBlocks (source-compile.ts:1851-1903) ----
function mergeBlocks(blockPaths: string[], bookDir: string, output?: string): string {
  const blocks = blockPaths.map((path) => readJson<JsonObject>(path));
  const warnings: string[] = [];
  const byNum = new Map<number, JsonObject>();
  const dups: string[] = [];
  for (const block of blocks) {
    for (const entry of asArray(block["chapter_ledger"])) {
      const e = entry as JsonObject;
      const id = String(e["chapter_id"] ?? "");
      const num = chapterNum(id);
      if (num === undefined) { warnings.push(`ledger entry has unparseable chapter_id: ${id || "(empty)"}`); continue; }
      if (byNum.has(num)) { dups.push(id); continue; }
      byNum.set(num, e);
    }
  }
  const nums = [...byNum.keys()].sort((a, b) => a - b);
  const chapterLedger = nums.map((n) => byNum.get(n)!);
  const first = nums[0];
  const last = nums.at(-1);
  const gaps: string[] = [];
  if (first !== undefined && last !== undefined) {
    for (let n = first; n <= last; n += 1) if (!byNum.has(n)) gaps.push(`C${String(n).padStart(3, "0")}`);
  }
  const craftChapters = dedupeBy(blocks.flatMap((b) => asArray(b["craft_chapters"]).map((e) => e as JsonObject)), (c) => String(c["chapter_id"] ?? ""), "craft_chapters", warnings);
  const qaSelfcheck = dedupeBy(blocks.flatMap((b) => asArray(b["qa_selfcheck"]).map((e) => e as JsonObject)), (q) => String(q["chapter_id"] ?? ""), "qa_selfcheck", warnings);
  if (dups.length) warnings.push(`dropped ${dups.length} duplicate chapter entrie(s): ${dups.slice(0, 10).join(", ")}`);
  if (gaps.length) warnings.push(`chapter coverage gaps: ${gaps.slice(0, 10).join(", ")}${gaps.length > 10 ? "…" : ""}`);
  const merged: JsonObject = {
    meta: bookIrV2MetaFor(bookDir, readMergeBook(bookDir, blocks)),
    source_blocks: blockPaths.map((path, idx) => ({ path, block_id: blocks[idx]["block_id"], chapter_range: blocks[idx]["chapter_range"] })),
    chapter_count: chapterLedger.length,
    chapter_range_overall: first !== undefined && last !== undefined ? `C${String(first).padStart(3, "0")}-C${String(last).padStart(3, "0")}` : null,
    coverage_gaps: gaps,
    dropped_duplicates: dups,
    chapter_ledger: chapterLedger,
    craft_chapters: craftChapters,
    qa_selfcheck: qaSelfcheck,
    merge_warnings: warnings,
  };
  const out = output ?? join(bookDir, "output", "merged-ledger.json");
  writeJson(out, merged);
  console.log("\n" + "=".repeat(60));
  console.log("拆书 V2 · 合并账本 (merged ledger)");
  console.log("=".repeat(60));
  console.log(`  chapters       : ${String(chapterLedger.length).padStart(4)}  (range ${merged["chapter_range_overall"]})`);
  console.log(`  craft_chapters : ${String(craftChapters.length).padStart(4)}`);
  console.log(`  qa_selfcheck   : ${String(qaSelfcheck.length).padStart(4)}`);
  if (gaps.length) console.log(`  coverage gaps  : ${gaps.slice(0, 5).join(", ")}${gaps.length > 5 ? "…" : ""}`);
  if (dups.length) console.log(`  dropped dups   : ${dups.slice(0, 5).join(", ")}${dups.length > 5 ? "…" : ""}`);
  if (warnings.length) console.log(`  merge warnings : ${warnings.length}`);
  console.log(`Wrote: ${out}`);
  return out;
}

