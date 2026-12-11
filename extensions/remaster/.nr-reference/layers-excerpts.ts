// Read-only excerpts from novel-remaster for porting book-level layers. Do not import.
// ---- loadGenreStoryConfig (source-compile.ts:820-880) ----

interface GenreStoryConfig {
  mandatory_threads: string[];
  thread_vocab: string[];
  setting_categories: string[];
  settings_band: [number, number];
  /** Ascending heat-band vocabulary (题材 drawer; TOP entry = the intimate-scene
   * band, consumed by story-shape sourceIntimateInventory). Band names are a
   * per-genre decision that lives in the genre-story plugin JSON — the genre-neutral
   * fallback is intentionally EMPTY (no canonical heat scale → honest skip). */
  heat_band_order: string[];
}

const GENRE_STORY_FALLBACK: GenreStoryConfig = {
  mandatory_threads: ["主线"],
  thread_vocab: ["主线", "感情线", "冲突线", "成长线", "其他"],
  setting_categories: ["时代与世界背景", "势力与组织", "规则与制度", "关键地点与道具", "社会与舆论", "其他"],
  settings_band: [15, 40],
  heat_band_order: [],
};

/** Path to the genre-story plugin config (genre-story-<slug>.json). */
function genreStoryConfigPath(promptsDir: string, genre: string): string {
  return join(promptsDir, `genre-story-${genre}.json`);
}

/** Loads the genre-story plugin, falling back to genre-neutral defaults when the
 * file is absent or unreadable. */
function loadGenreStoryConfig(promptsDir: string, genre: string): GenreStoryConfig {
  const path = genreStoryConfigPath(promptsDir, genre);
  if (!genre || !existsSync(path)) return GENRE_STORY_FALLBACK;
  try {
    const raw = readJson<JsonObject>(path);
    const band = asArray(raw["settings_band"]).map((n) => Number(n)).filter((n) => Number.isFinite(n));
    return {
      mandatory_threads: asArray(raw["mandatory_threads"]).map(String),
      thread_vocab: asArray(raw["thread_vocab"]).map(String),
      setting_categories: asArray(raw["setting_categories"]).map(String),
      settings_band: band.length >= 2 ? [band[0], band[1]] : GENRE_STORY_FALLBACK.settings_band,
      heat_band_order: asArray(raw["heat_band_order"]).map(String),
    };
  } catch {
    return GENRE_STORY_FALLBACK;
  }
}

/** Driver-stamped book_ir_v2.meta (the model never emits meta — design D1/D2). */
function bookIrV2MetaFor(bookDir: string, book: JsonObject): BookIrV2Meta {
  const p = paths(bookDir);
  const index = readJsonIfExists<JsonObject>(p.indexPath) ?? {};
  const meta = (index["book_meta"] ?? {}) as JsonObject;
  const totalChapters = Number(meta["total_chapters"]) || asArray(index["chapters"]).length || 1;
  return {
    source: String(book["title"] ?? meta["title"] ?? basename(bookDir)),
    language: normalizeSourceLanguage(book["language"] ?? meta["language"] ?? (Number(meta["total_words"] ?? 0) > 0 ? "en" : "zh")),
    total_chapters: Math.max(1, totalChapters),
    genre_plugin: String(book["genre"] ?? "cn-sweet-romance"),
    run_profile: RUN_PROFILE,
  };
}


// ---- assembleSystemV2 (source-compile.ts:2741-2775) ----
function assembleSystemV2(bookDir: string, blockDir: string, model?: string, gatewayRaw?: JsonObject): { system: string; overlayName?: string } {
  const p = paths(bookDir);
  const book = readJson<JsonObject>(join(blockDir, "book.json"));
  const bookContext = read(join(blockDir, "book-context.md"));
  const genrePlugin = read(genrePluginPath(p.promptsDir, String(book["genre"] ?? "")));
  const goldExample = read(join(p.promptsDir, "gold-example.md"));
  const gatewayModel = model ? gatewayModelForProfile(gatewayRaw, model) : undefined;
  const overlayName = gatewayModel?.overlay ?? model;
  const modelPath = overlayName ? join(p.promptsDir, `model-overlay-${overlayName}.md`) : "";
  const modelBlock = model && overlayName && existsSync(modelPath) ? read(modelPath) : "";
  const system = fillV2(read(join(p.promptsDir, "system-v2.md")), {
    GENRE_BLOCK: genrePlugin,
    MODEL_BLOCK: modelBlock,
    GOLD_EXAMPLE_BLOCK: goldExample,
    BOOK_CONTEXT_BLOCK: bookContext,
  });
  return { system, overlayName };
}

/** First phase1 block dir that carries a book.json (source of genre/context). */
function firstPhase1BlockDir(bookDir: string): string {
  const p = paths(bookDir);
  if (!existsSync(p.phase1Dir)) throw new Error(`no phase1 dir: ${p.phase1Dir}`);
  const dirs = readdirSync(p.phase1Dir).filter((d) => existsSync(join(p.phase1Dir, d, "book.json"))).sort();
  if (!dirs.length) throw new Error(`no phase1 block with book.json under ${p.phase1Dir}`);
  return join(p.phase1Dir, dirs[0]);
}

// --- select-chapters (deterministic high-energy ranking) ---------------------
interface CraftPlanEntry { chapter_id: string; score: number; reasons: string[] }

/** Ranks chapters for the手法 pass: |reader emotion| peak + revelation turning
 * points + emotional function-tag hits (design D5). Deterministic. */
function rankCraftChapters(ledger: JsonObject[]): CraftPlanEntry[] {
  const tagSet = new Set(EMOTIONAL_FUNCTION_TAGS);

// ---- castStats-digest-characters-story (source-compile.ts:3052-3410) ----
function computeCastStats(ledger: JsonObject[]): JsonObject {
  const povCount = new Map<string, number>();
  const onStageCount = new Map<string, number>();
  const chaptersOf = new Map<string, string[]>();
  const scenes: { chapter_id: string; pov: string; story_event: string }[] = [];
  for (const entry of ledger) {
    const cid = normalizeCid(entry["chapter_id"]);
    for (const raw of asArray(entry["scenes"])) {
      const scene = raw as JsonObject;
      const pov = String(scene["pov"] ?? "").trim();
      const onStage = asArray(scene["on_stage"]).map((x) => String(x).trim()).filter(Boolean);
      scenes.push({ chapter_id: cid, pov, story_event: String(scene["story_event"] ?? "") });
      const present = new Set<string>();
      if (pov) { povCount.set(pov, (povCount.get(pov) ?? 0) + 1); present.add(pov); }
      for (const name of onStage) { onStageCount.set(name, (onStageCount.get(name) ?? 0) + 1); present.add(name); }
      for (const name of present) {
        const arr = chaptersOf.get(name) ?? [];
        if (cid && !arr.includes(cid)) arr.push(cid);
        chaptersOf.set(name, arr);
      }
    }
  }
  const names = new Set<string>([...povCount.keys(), ...onStageCount.keys()]);
  const cast = [...names]
    .map((name) => ({
      name,
      pov_scenes: povCount.get(name) ?? 0,
      on_stage_scenes: onStageCount.get(name) ?? 0,
      chapters: chaptersOf.get(name) ?? [],
    }))
    .sort((a, b) => b.on_stage_scenes - a.on_stage_scenes || a.name.localeCompare(b.name));
  const topPov = [...povCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([name]) => name);
  const topPovSet = new Set(topPov);
  const observer_scenes = scenes
    .filter((s) => s.pov && !topPovSet.has(s.pov))
    .map((s) => ({ chapter_id: s.chapter_id, pov: s.pov, story_event: s.story_event }));
  return { cast, top_pov: topPov, observer_scenes };
}

/** Per-chapter章纲 digest for {LEDGER_DIGEST_BLOCK} (one line per chapter). */
function ledgerDigestText(ledger: JsonObject[]): string {
  return ledger
    .map((e) => `${normalizeCid(e["chapter_id"])}: ${String(e["zhanggang"] ?? "").replace(/\s+/g, " ").trim()}`)
    .join("\n");
}

async function runCharacters(args: string[]): Promise<void> {
  const bookDir = findBookDir(flag(args, "--book-dir"));
  const p = paths(bookDir);
  const defaultIr = join(bookDir, "output", "book-ir-v2.json");
  const fallbackIr = join(bookDir, "output", "merged-ledger.json");
  const irPath = flag(args, "--ir") ?? (existsSync(defaultIr) ? defaultIr : fallbackIr);
  const irData = readJson<JsonObject>(irPath);
  const ledger = asArray(irData["chapter_ledger"]).map((e) => e as JsonObject);
  if (!ledger.length) throw new Error(`no chapter_ledger in ${irPath}`);
  const stats = computeCastStats(ledger);
  if (hasFlag(args, "--stats-only")) {
    console.log(JSON.stringify(stats, null, 2));
    return;
  }

  const model = flag(args, "--model") ?? "gpt";
  const config = gatewayConfigForExecution(args, bookDir);
  const gatewayRaw = config && existsSync(config) ? loadV4GatewayConfigObject(config) : undefined;
  const modelConfig = findV4GatewayModel(gatewayRaw, model, SOURCE_LEGACY_MODELS);
  const apiModel = modelConfig?.model ?? MODEL_MAP[model] ?? model;
  const blockDir = firstPhase1BlockDir(bookDir);
  const book = readJson<JsonObject>(join(blockDir, "book.json"));
  const language = bookIrV2MetaFor(bookDir, book).language;
  const { system } = assembleSystemV2(bookDir, blockDir, model, gatewayRaw);
  const outDir = join(bookDir, "output");
  mkdirSync(outDir, { recursive: true });
  const userTail = read(join(p.promptsDir, "user-tail.md"));
  const maxTokens = Number(flag(args, "--max-tokens", "16000"));
  const dispatchTail = {
    config, model: apiModel, modelAlias: model, maxTokens,
    timeout: Number(flag(args, "--timeout", String(DEFAULT_REQUEST_TIMEOUT_SECONDS))),
    firstTokenTimeout: Number(flag(args, "--first-token-timeout", String(DEFAULT_FIRST_TOKEN_TIMEOUT_SECONDS))),
    thinkingOnlyTimeout: Number(flag(args, "--thinking-only-timeout", String(DEFAULT_THINKING_ONLY_TIMEOUT_SECONDS))),
    thinking: (flag(args, "--thinking", "auto") ?? "auto") as "auto" | "on" | "off",
    temperature: 0.3, stream: hasFlag(args, "--stream"), noStream: hasFlag(args, "--no-stream"),
  };

  // Stage 1 — aggregate pass: full character_layer骨架 (quotes left empty).
  // --reuse-aggregate resumes from an existing stage-1 output without re-paying
  // that call (the quote passes are the retry-prone part).
  const sysPath = join(outDir, ".characters.system.md");
  writeText(sysPath, system);
  const aggRawOut = join(outDir, ".characters.raw.json");
  if (hasFlag(args, "--reuse-aggregate") && existsSync(aggRawOut)) {
    console.log(`[characters] reuse aggregate: ${aggRawOut}`);
  } else {
    const aggHead = fillV2(read(join(p.promptsDir, "user-task-characters.md")), {
      POV_STATS_BLOCK: JSON.stringify(stats, null, 2),
      LEDGER_DIGEST_BLOCK: ledgerDigestText(ledger),
      CHARACTER_GOLD_BLOCK: read(join(p.promptsDir, "gold-example-characters.md")),
    });
    const aggUserPath = join(outDir, ".characters.user.md");
    writeText(aggUserPath, `${aggHead}\n\n---\n\n${userTail}`);
    await dispatchLlm({ system: sysPath, user: aggUserPath, output: aggRawOut, ...dispatchTail });
  }
  const layerRaw = readJson<JsonObject>(aggRawOut);
  const layer = (layerRaw["character_layer"] ?? layerRaw) as JsonObject;

  // Stage 2 — per-subject取证 pass: fill每条 evidence.quote逐字 from chapter raws.
  // EVERY portrait subject gets a pass (first live run: the model rightly built
  // portraits for core supports too — owner scope is 主角+核心配角, so a
  // leads-only pass left support quotes empty and schema-dead).
  const charByName = new Map<string, JsonObject>();
  for (const raw of asArray(layer["characters"])) {
    const character = raw as JsonObject;
    charByName.set(String(character["name"]), character);
    for (const alias of asArray(character["aliases"])) charByName.set(String(alias), character);
  }
  const portraits = asArray(layer["pov_portrait_ledger"]).map((e) => e as JsonObject);
  for (let i = 0; i < portraits.length; i += 1) {
    const portrait = portraits[i];
    const subject = String(portrait["subject"]);
    const chapterIds: string[] = [];
    for (const v of asArray(portrait["viewers"])) {
      for (const ev of asArray((v as JsonObject)["evidence"])) {
        const cid = normalizeCid((ev as JsonObject)["chapter_id"]);
        if (cid && !chapterIds.includes(cid)) chapterIds.push(cid);
      }
    }
    const rawsBlock = chapterIds.slice(0, 8).map((cid) => {
      try { return `## ${cid}\n${loadOneChapterRaw(p, cid)}`; } catch { return `## ${cid}\n（原文缺失）`; }
    }).join("\n\n");
    const quoteHead = fillV2(read(join(p.promptsDir, "user-task-character-quotes.md")), {
      PORTRAIT_BLOCK: JSON.stringify(portrait, null, 2),
      CHAPTER_RAWS_BLOCK: rawsBlock,
    });
    const usrPath = join(outDir, `.characters.quotes.${i}.user.md`);
    const rawOut = join(outDir, `.characters.quotes.${i}.raw.json`);
    writeText(usrPath, `${quoteHead}\n\n---\n\n${userTail}`);
    await dispatchLlm({ system: sysPath, user: usrPath, output: rawOut, ...dispatchTail });
    const updated = readJson<JsonObject>(rawOut);
    const newViewers = asArray(updated["viewers"]);
    if (newViewers.length) portrait["viewers"] = newViewers;
    console.log(`[characters] ${subject}: filled ${newViewers.length} viewer(s) from ${chapterIds.length} evidence chapter(s)`);
  }

  // Deterministic cleanup — the quote prompt's own rule ("no verbatim anchor →
  // delete the entry") applied belt-and-braces in code, each drop logged: an
  // evidence row still carrying an empty/short quote dies, a viewer with no
  // evidence left dies, a portrait under the 2-viewer floor dies whole.
  const keptPortraits: JsonObject[] = [];
  for (const portrait of portraits) {
    const subject = String(portrait["subject"]);
    const viewers = asArray(portrait["viewers"]).map((v) => v as JsonObject).filter((viewer) => {
      const evidence = asArray(viewer["evidence"]).map((e) => e as JsonObject).filter((ev) => String(ev["quote"] ?? "").trim().length >= 4);
      const droppedEv = asArray(viewer["evidence"]).length - evidence.length;
      if (droppedEv > 0) console.log(`[characters] ${subject}/${String(viewer["viewer"])}: dropped ${droppedEv} unquoted evidence row(s)`);
      viewer["evidence"] = evidence;
      if (!evidence.length) console.log(`[characters] ${subject}: dropped viewer ${String(viewer["viewer"])} (no verbatim evidence left)`);
      return evidence.length > 0;
    });
    portrait["viewers"] = viewers;
    if (viewers.length >= 2) keptPortraits.push(portrait);
    else console.log(`[characters] dropped portrait ${subject} (${viewers.length} viewer(s) left, floor is 2)`);
  }
  layer["pov_portrait_ledger"] = keptPortraits;

  // Deterministic reveal-row ordering repair (D9: the schedule is a timeline;
  // chapters are ground truth — thematic ordering from the model gets re-sorted).
  for (const note of normalizeRevealScheduleOrder(layer)) console.log(`[characters] reveal ${note}`);

  // Deterministic position_pct stamp on every reveal row (design D9: 章位%由驱动
  //确定性计算，模型不出数字). pct = 章号 / 总章数 (meta preferred, else ledger length),
  // one decimal — whatever the model wrote is overwritten.
  const irMeta = (irData["meta"] ?? {}) as JsonObject;
  const totalChapters = Number(irMeta["total_chapters"]) || ledger.length || 1;
  for (const secretRaw of asArray(layer["reveal_schedule"])) {
    for (const rowRaw of asArray((secretRaw as JsonObject)["rows"])) {
      const row = rowRaw as JsonObject;
      const num = chapterNum(normalizeCid(row["chapter_ref"]));
      if (num !== undefined) row["position_pct"] = Math.round((num / totalChapters) * 1000) / 10;
    }
  }

  // Validate the standalone layer (sub-schema + character-layer gate).
  const raws = chapterRawTextFor(bookDir, irData);
  const schema = CharacterLayerSchema.safeParse(layer);
  if (!schema.success) for (const issue of schema.error.issues.slice(0, 25)) console.log(`  [schema] ${issue.path.join(".")}: ${issue.message}`);
  const clGate = characterLayerGate({ chapter_ledger: ledger, character_layer: layer }, { chapterRawText: raws });
  for (const f of clGate.failures.slice(0, 25)) console.log(`  [character_layer] ${f.severity} ${f.detail}`);
  const layerOut = join(outDir, "character-layer.json");
  writeJson(layerOut, layer);
  const hardFails = clGate.failures.filter((f) => f.severity === "fail").length;
  const secrets = asArray(layer["reveal_schedule"]);
  const revealRows = secrets.reduce((n, s) => n + asArray((s as JsonObject)["rows"]).length, 0);
  console.log(`[characters] wrote ${layerOut} (characters=${asArray(layer["characters"]).length} portraits=${asArray(layer["pov_portrait_ledger"]).length} secrets=${secrets.length} reveal_rows=${revealRows} schema_ok=${schema.success} hard_gate_fails=${hardFails})`);

  if (hasFlag(args, "--attach")) {
    const irForAttach = readJson<JsonObject>(irPath);
    irForAttach["character_layer"] = layer;
    const fullSchema = validateBookIrV2(irForAttach);
    if (!fullSchema.ok) for (const issue of fullSchema.issues.slice(0, 25)) console.log(`  [schema] ${issue.path}: ${issue.message}`);
    const gate = runAllGates(irForAttach, ledgerGateOptions(undefined, language, chapterRawTextFor(bookDir, irForAttach)));
    const attachHardFails = gate.failures.filter((f) => f.severity === "fail");
    for (const f of attachHardFails.slice(0, 25)) console.log(`  [${f.gate}] ${f.detail}`);
    writeJson(irPath, irForAttach);
    console.log(`[characters] attached to ${irPath} schema_ok=${fullSchema.ok} hard_gate_fails=${attachHardFails.length}`);
    if (!fullSchema.ok || attachHardFails.length) process.exitCode = 1;
  } else if (!schema.success || hardFails) {
    process.exitCode = 1;
  }
}

// --- story (故事层：全书梗概 + 分段脉络 + 设定集 · R-story, design D10) --------
//
// Owner审读全书仪表盘时找不到"原著剧情"——账本里剧情原料齐全但被打碎埋在 QC 表
// 里。此命令用 ONE model call 把它抬成一等产物（说书人 persona，只复述剧情/设定，
// 不做手法分析），plumbing 与 `characters` 同构（单次调用，无逐-subject 取证）。

async function runStory(args: string[]): Promise<void> {
  const bookDir = findBookDir(flag(args, "--book-dir"));
  const p = paths(bookDir);
  const defaultIr = join(bookDir, "output", "book-ir-v2.json");
  const fallbackIr = join(bookDir, "output", "merged-ledger.json");
  const irPath = flag(args, "--ir") ?? (existsSync(defaultIr) ? defaultIr : fallbackIr);
  const irData = readJson<JsonObject>(irPath);
  const ledger = asArray(irData["chapter_ledger"]).map((e) => e as JsonObject);
  if (!ledger.length) throw new Error(`no chapter_ledger in ${irPath}`);

  const model = flag(args, "--model") ?? "gpt";
  const config = gatewayConfigForExecution(args, bookDir);
  const gatewayRaw = config && existsSync(config) ? loadV4GatewayConfigObject(config) : undefined;
  const modelConfig = findV4GatewayModel(gatewayRaw, model, SOURCE_LEGACY_MODELS);
  const apiModel = modelConfig?.model ?? MODEL_MAP[model] ?? model;
  const blockDir = firstPhase1BlockDir(bookDir);
  const book = readJson<JsonObject>(join(blockDir, "book.json"));
  const genre = String(book["genre"] ?? "");
  const language = bookIrV2MetaFor(bookDir, book).language;

  // 四抽屉 (design D10 v2): book-size → machine formula (段数/单段警告线);题材 →
  // genre-story plugin (必备线/类别/条数带/线型词汇). Both are computed HERE and
  // injected — never hardcoded in the (book-agnostic) prompt template.
  const storyConfig = loadGenreStoryConfig(p.promptsDir, genre);
  const N = ledger.length;
  const targetSegments = Math.min(18, Math.max(6, Math.round(N / 10)));
  const segmentSpanWarn = Math.ceil((2 * N) / targetSegments);
  const [settingsLo, settingsHi] = storyConfig.settings_band;

  // Context blocks — the model复述 straight off the per-chapter章纲, with the
  // classification (设定集 reference) + character digest (名字 for复述) folded in
  // when available. Missing artifacts degrade to a short note, never a crash.
  const ledgerFullBlock = ledger
    .map((e) => `${normalizeCid(e["chapter_id"])}《${String(e["title"] ?? "")}》：${String(e["zhanggang"] ?? "").replace(/\s+/g, " ").trim()}`)
    .join("\n");
  const rc = (irData["reskin_classification"] ?? {}) as JsonObject;
  const classGroups: string[] = [];
  const keep = asArray(rc["keep_recipes"]).map(String);
  const rebuild = asArray(rc["rebuild_structures"]).map(String);
  const mustChange = asArray(rc["must_change_expressions"]).map(String);
  if (keep.length) classGroups.push(`保留（配方）：${keep.join("、")}`);
  if (rebuild.length) classGroups.push(`重构（结构）：${rebuild.join("、")}`);
  if (mustChange.length) classGroups.push(`必改（表达）：${mustChange.join("、")}`);
  const classificationBlock = classGroups.length ? classGroups.join("\n") : "（暂无三分类，可跳过）";
  // Character layer — from the attached layer, else the standalone artifact. Its
  // digest names the复述; its reveal_schedule feeds the 揭秘线 secret_id anchors.
  let charLayer = (irData["character_layer"] ?? null) as JsonObject | null;
  if (!charLayer) {
    const clPath = join(bookDir, "output", "character-layer.json");
    if (existsSync(clPath)) charLayer = readJson<JsonObject>(clPath);
  }
  const characters = charLayer ? asArray(charLayer["characters"]) : [];
  const charDigestBlock = characters.length
    ? characters.map((c) => { const ch = c as JsonObject; return `${String(ch["name"])}（${String(ch["tier"])}）：${String(ch["function_archetype"] ?? "")}`; }).join("\n")
    : "（暂无人物层，可跳过）";
  const secretList = charLayer ? asArray(charLayer["reveal_schedule"]) : [];
  const secretsBlock = secretList.length
    ? secretList.map((s) => { const sec = s as JsonObject; return `${String(sec["secret_id"])}：${String(sec["secret_desc"] ?? "")}`; }).join("\n")
    : "（本书暂无揭秘时间表，可不挂 secret_id）";
  const scaleBlock = `全书共 ${N} 章；分段建议 ${targetSegments} 段左右；单段尽量不超过 ${segmentSpanWarn} 章。`;
  // mandatory_threads[0] is the SPINE label by contract: the vocab often holds
  // both a spine word and more-specific line words (主线 vs 事业线) — without this
  // rule the model reasonably picks the specific label and the spine mandate
  // goes unmet (live calibration, story v2 run 1).
  const spineLabel = storyConfig.mandatory_threads[0] ?? "";
  const threadsBlock = `必备故事线（每个词都必须有对应的一条线）：${storyConfig.mandatory_threads.join("、")}\n可用线型词汇（thread_type 只从这里选）：${storyConfig.thread_vocab.join("、")}${spineLabel ? `\n全书主干那条线的 thread_type 必须标"${spineLabel}"——哪怕它同时属于别的线型，具体内容用线名体现。` : ""}`;
  const settingsBandBlock = `参考 ${settingsLo}-${settingsHi} 条，讲全为止（够用即可，别硬凑也别漏）。`;
  const settingCategoryOptions = storyConfig.setting_categories.join(" | ");

  const { system } = assembleSystemV2(bookDir, blockDir, model, gatewayRaw);
  const outDir = join(bookDir, "output");
  mkdirSync(outDir, { recursive: true });
  const userTail = read(join(p.promptsDir, "user-tail.md"));

  const sysPath = join(outDir, ".story.system.md");
  const usrPath = join(outDir, ".story.user.md");
  const rawOut = join(outDir, ".story.raw.json");
  writeText(sysPath, system);
  const head = fillV2(read(join(p.promptsDir, "user-task-story.md")), {
    LEDGER_FULL_BLOCK: ledgerFullBlock,
    CLASSIFICATION_BLOCK: classificationBlock,
    CHARACTER_DIGEST_BLOCK: charDigestBlock,
    SCALE_BLOCK: scaleBlock,
    THREADS_BLOCK: threadsBlock,
    SECRETS_BLOCK: secretsBlock,
    SETTINGS_BAND_BLOCK: settingsBandBlock,
    SETTING_CATEGORY_OPTIONS: settingCategoryOptions,
  });
  writeText(usrPath, `${head}\n\n---\n\n${userTail}`);
  await dispatchLlm({
    system: sysPath, user: usrPath, output: rawOut, config, model: apiModel, modelAlias: model,
    maxTokens: Number(flag(args, "--max-tokens", "16000")),
    timeout: Number(flag(args, "--timeout", String(DEFAULT_REQUEST_TIMEOUT_SECONDS))),
    firstTokenTimeout: Number(flag(args, "--first-token-timeout", String(DEFAULT_FIRST_TOKEN_TIMEOUT_SECONDS))),
    thinkingOnlyTimeout: Number(flag(args, "--thinking-only-timeout", String(DEFAULT_THINKING_ONLY_TIMEOUT_SECONDS))),
    thinking: (flag(args, "--thinking", "auto") ?? "auto") as "auto" | "on" | "off",
    temperature: 0.3, stream: hasFlag(args, "--stream"), noStream: hasFlag(args, "--no-stream"),
  });
  const layerRaw = readJson<JsonObject>(rawOut);
  const layer = (layerRaw["story_layer"] ?? layerRaw) as JsonObject;

  // Deterministic ordering repair (D10: segments AND thread stages ARE plot
  // timelines; chapters are ground truth — thematic ordering gets re-sorted).
  for (const note of normalizeStorySegmentOrder(layer)) console.log(`[story] ${note}`);
  for (const note of normalizeStoryThreadStages(layer)) console.log(`[story] ${note}`);

  const storyGateOpts = {
    requiredThreadTypes: storyConfig.mandatory_threads,
    settingCategories: storyConfig.setting_categories,
    segmentSpanWarn,
  };
  const schema = StoryLayerSchema.safeParse(layer);
  if (!schema.success) for (const issue of schema.error.issues.slice(0, 25)) console.log(`  [schema] ${issue.path.join(".")}: ${issue.message}`);
  const slGate = storyLayerGate({ chapter_ledger: ledger, story_layer: layer, ...(charLayer ? { character_layer: charLayer } : {}) }, storyGateOpts);
  for (const f of slGate.failures.slice(0, 25)) console.log(`  [story_layer] ${f.severity} ${f.detail}`);
  const layerOut = join(outDir, "story-layer.json");
  writeJson(layerOut, layer);
  const hardFails = slGate.failures.filter((f) => f.severity === "fail").length;
  const warns = slGate.failures.filter((f) => f.severity === "warn").length;
  const segs = asArray(layer["story_segments"]).length;
  const threadCount = asArray(layer["story_threads"]).length;
  const settings = asArray(layer["setting_bible"]).length;
  const synopsisChars = String(layer["book_synopsis"] ?? "").length;
  const loglineChars = String(layer["logline"] ?? "").length;
  console.log(`[story] wrote ${layerOut} (logline_chars=${loglineChars} threads=${threadCount} segments=${segs} settings=${settings} synopsis_chars=${synopsisChars} schema_ok=${schema.success} hard_gate_fails=${hardFails} warns=${warns})`);

  if (hasFlag(args, "--attach")) {
    const irForAttach = readJson<JsonObject>(irPath);
    irForAttach["story_layer"] = layer;
    const fullSchema = validateBookIrV2(irForAttach);
    if (!fullSchema.ok) for (const issue of fullSchema.issues.slice(0, 25)) console.log(`  [schema] ${issue.path}: ${issue.message}`);
    const gate = runAllGates(irForAttach, ledgerGateOptions(undefined, language, chapterRawTextFor(bookDir, irForAttach)));
    const attachHardFails = gate.failures.filter((f) => f.severity === "fail");
    for (const f of attachHardFails.slice(0, 25)) console.log(`  [${f.gate}] ${f.detail}`);
    writeJson(irPath, irForAttach);
    console.log(`[story] attached to ${irPath} schema_ok=${fullSchema.ok} hard_gate_fails=${attachHardFails.length}`);
    if (!fullSchema.ok || attachHardFails.length) process.exitCode = 1;
  } else if (!schema.success || hardFails) {
    process.exitCode = 1;
  }
}

