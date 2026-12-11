// Read-only excerpts: layer gates (src/source-ir-v2-gates.ts)
    }
  }

  return makeResult(failures);
}

// ---------------------------------------------------------------------------
// Gate 7 — character layer (design D8 + D9, R-char). The layer is OPTIONAL:
// absent → skip (ok). When present, this gate承接 the coverage + anti-fabrication
// contracts: lead floor, chapter-ref existence, subject membership, viewer floor,
// the逐字 quote check (a pov-portrait quote must be a verbatim substring of its
// chapter's RAW text after whitespace normalization — the编造 line), and the D9
// reveal-schedule ordering laws (≥1 engine secret; per secret batch_order
// strictly increasing + chapter_ref non-decreasing; every chapter_ref/planted_ref
// resolvable; planted_ref anchoring so a "reveal" can point back to a real埋点).
// ---------------------------------------------------------------------------

export interface CharacterLayerGateOptions {
  /** Raw source text per chapter_id — the substring anchor for quote verification.
   * A quoted chapter with no raw supplied is WARN (cannot verify), not FAIL. */
  chapterRawText?: Record<string, string>;
}

/** Strips ALL whitespace so a quote broken across newlines/spaces in the source
 * still matches the ledger's single-line引证 (and vice-versa). */
function stripAllWhitespace(text: string): string {
  return text.replace(/\s+/g, "");
}

export function characterLayerGate(data: unknown, options: CharacterLayerGateOptions = {}): GateResult {
  const gate = "character_layer";
  const root = asRecord(data);
  const layer = root["character_layer"];
  if (layer === undefined || layer === null) return makeResult([]); // optional — absent = skip
  const layerRec = asRecord(layer);
  const failures: GateFailure[] = [];

  // Ledger chapter-id universe. Existence checks fire only when a ledger is
  // present (a standalone layer-gate call has nothing to check refs against).
  const ledgerIds = new Set<string>();
  for (const entry of ledgerEntries(data)) {
    const id = chapterIdOf(entry);
    if (id) ledgerIds.add(id);
  }
  const hasLedger = ledgerIds.size > 0;
  const refIsUnknown = (id: string): boolean => hasLedger && id.length > 0 && !ledgerIds.has(id);

  // chapter_id → whether its expectation_ledger.planted carries ≥1 entry (the
  // fake-reveal guard: a揭秘 whose planted_ref points at a chapter that planted
  // nothing is a "结尾补设定" masquerading as a payoff).
  const plantedByChapter = new Map<string, number>();
  for (const entry of ledgerEntries(data)) {
    const id = chapterIdOf(entry);
    if (id) plantedByChapter.set(id, asArr(asRecord(entry["expectation_ledger"])["planted"]).length);
  }

  // characters: name/alias → tier index, lead count, chapter-ref existence.
  const nameToTier = new Map<string, string>();
  let leadCount = 0;
  for (const ch of asArr(layerRec["characters"]).map(asRecord)) {
    const name = str(ch["name"]);
    const tier = str(ch["tier"]);
    if (name) nameToTier.set(name, tier);
    for (const alias of asArr(ch["aliases"]).map(str)) if (alias) nameToTier.set(alias, tier);
    if (tier === "lead") leadCount += 1;
    for (const id of asArr(ch["evidence_chapters"]).map(str)) {
      if (refIsUnknown(id)) failures.push({ gate, chapter_id: id, detail: `character "${name}" evidence_chapters references unknown chapter ${id}`, severity: "fail" });
    }
    for (const turn of asArr(asRecord(ch["arc"])["turns"]).map(asRecord)) {
      const id = str(turn["chapter_id"]);
      if (refIsUnknown(id)) failures.push({ gate, chapter_id: id, detail: `character "${name}" arc turn references unknown chapter ${id}`, severity: "fail" });
    }
  }
  if (leadCount < 2) failures.push({ gate, detail: `character_layer has ${leadCount} lead character(s); floor is 2`, severity: "fail" });

  // pov_portrait_ledger: subject membership, viewer floor, quote verification.
  for (const portrait of asArr(layerRec["pov_portrait_ledger"]).map(asRecord)) {
    const subject = str(portrait["subject"]);
    const subjectTier = nameToTier.get(subject);
    if (subjectTier === undefined) {
      failures.push({ gate, detail: `pov_portrait subject "${subject}" is not in characters[]`, severity: "fail" });
    }
    const viewers = asArr(portrait["viewers"]).map(asRecord);
    if (viewers.length < 2) {
      failures.push({ gate, detail: `pov_portrait subject "${subject}" has ${viewers.length} viewer(s); floor is 2`, severity: "fail" });
    } else if (subjectTier === "lead" && viewers.length < 4) {
      failures.push({ gate, detail: `lead subject "${subject}" has only ${viewers.length} viewers (<4); a lead deserves more angles`, severity: "warn" });
    }
    for (const viewer of viewers) {
      for (const ev of asArr(viewer["evidence"]).map(asRecord)) {
        const id = str(ev["chapter_id"]);
        if (refIsUnknown(id)) {
          failures.push({ gate, chapter_id: id, detail: `pov_portrait "${subject}" evidence references unknown chapter ${id}`, severity: "fail" });
          continue;
        }
        const quote = str(ev["quote"]);
        if (!quote) continue;
        const raw = options.chapterRawText?.[id];
        if (raw === undefined) {
          failures.push({ gate, chapter_id: id, detail: `cannot verify pov_portrait "${subject}" quote in ${id} (no raw text supplied): ${quote.slice(0, 40)}`, severity: "warn" });
          continue;
        }
        if (stripAllWhitespace(raw).indexOf(stripAllWhitespace(quote)) < 0) {
          failures.push({ gate, chapter_id: id, detail: `pov_portrait "${subject}" quote not found verbatim in ${id}: ${quote.slice(0, 40)}`, severity: "fail" });
        }
      }
    }
  }

  // reveal_schedule (D9): ≥1 engine secret, then per-secret ordering laws.
  const schedule = asArr(layerRec["reveal_schedule"]);
  if (schedule.length === 0) {
    failures.push({ gate, detail: "character_layer present but reveal_schedule is missing/empty (揭秘顺序=配方，至少建一个引擎级秘密)", severity: "fail" });
  }
  for (const secretRaw of schedule) {
    const secret = asRecord(secretRaw);
    const secretId = str(secret["secret_id"]) || "(unnamed secret)";
    const rows = asArr(secret["rows"]).map(asRecord);
    let prevBatch: number | undefined;
    let prevChapNum: number | undefined;
    rows.forEach((row, i) => {
      // batch_order strictly increasing across ordered rows.
      const batch = typeof row["batch_order"] === "number" ? (row["batch_order"] as number) : undefined;
      if (batch !== undefined && prevBatch !== undefined && batch <= prevBatch) {
        failures.push({ gate, detail: `reveal "${secretId}" batch_order not strictly increasing at row ${i} (${prevBatch} → ${batch})`, severity: "fail" });
      }
      if (batch !== undefined) prevBatch = batch;

      // chapter_ref existence + non-decreasing chapter position across rows.
      const chapterRef = str(row["chapter_ref"]);
      if (refIsUnknown(chapterRef)) {
        failures.push({ gate, chapter_id: chapterRef, detail: `reveal "${secretId}" chapter_ref references unknown chapter ${chapterRef}`, severity: "fail" });
      }
      const chapNum = chapterNum(chapterRef);
      if (chapNum !== undefined && prevChapNum !== undefined && chapNum < prevChapNum) {
        failures.push({ gate, chapter_id: chapterRef, detail: `reveal "${secretId}" chapter position decreases at row ${i} (C${prevChapNum} → C${chapNum}); reveals must not travel backward`, severity: "fail" });
      }
      if (chapNum !== undefined) prevChapNum = chapNum;

      // planted_ref existence + anchoring.
      const planted = asArr(row["planted_ref"]).map(str).filter((s) => s.length > 0);
      for (const ref of planted) {
        if (refIsUnknown(ref)) {
          failures.push({ gate, chapter_id: ref, detail: `reveal "${secretId}" planted_ref references unknown chapter ${ref}`, severity: "fail" });
        } else if (hasLedger && plantedByChapter.get(ref) === 0) {
          failures.push({ gate, chapter_id: ref, detail: `reveal "${secretId}" planted_ref points at ${ref} whose expectation_ledger.planted is empty (假揭秘：指回的章没埋伏笔)`, severity: "warn" });
        }
      }
      if (batch !== undefined && batch > 1 && planted.length === 0) {
        failures.push({ gate, detail: `reveal "${secretId}" batch_order ${batch} (>1) has empty planted_ref (揭秘应能指回埋点)`, severity: "warn" });
      }
    });
  }

  return makeResult(failures);
}

// ---------------------------------------------------------------------------
// Gate 8 — story layer (design D10 + v2, R-story). Like the character-layer gate
// the story layer is OPTIONAL: absent → skip (ok). When present, this gate承接 the
// coverage + anchoring contracts for the readable story/setting view. HARD FAIL:
// every chapter id in segment/thread-stage from/to + evidence_chapters must exist
// in the ledger; a segment's or stage's to_chapter must not precede its
// from_chapter; a thread's linked_secret_id must resolve to a real
// character_layer.reveal_schedule secret (when a reveal schedule is present —
// absent = unverifiable WARN). WARN (editorial, since ordering is repaired
// deterministically before gating): coverage gaps / overlaps; a required题材 thread
// type with no matching thread; a setting category outside the plugin list; fewer
// than 3 threads (2 is schema-legal but thin); a segment spanning too many
// chapters; an anti-thin book_synopsis floor. Language of the prose fields is
// enforced by the shared languageGate walking the layer.
// ---------------------------------------------------------------------------

export interface StoryLayerGateOptions {
  /** Explicit chapter-id range the segments are expected to cover (continuity).
   * When omitted, the ledger in `data` supplies the range — mirroring how
   * characterLayerGate derives its chapter universe from the ledger. */
  expectedChapterIds?: string[];
  /** 题材 mandatory thread types (from the genre-story plugin). A required type
   * with no matching thread_type is a WARN. */
  requiredThreadTypes?: string[];
  /** Allowed setting-bible categories (from the genre-story plugin). An entry
   * outside the list is a WARN (the category enum relocated schema→gate, D10 v2). */
  settingCategories?: string[];
  /** Chapter-count above which a single segment WARNs (driver passes 2×target
   * segment length; default 20 when absent). */
  segmentSpanWarn?: number;
  /** book_synopsis length below which it WARNs as thin (default 600 chars). */
  synopsisWarnFloor?: number;
}

function padCid(num: number): string {
  return `C${String(num).padStart(3, "0")}`;
}

export function storyLayerGate(data: unknown, options: StoryLayerGateOptions = {}): GateResult {
  const gate = "story_layer";
  const root = asRecord(data);
  const layer = root["story_layer"];
  if (layer === undefined || layer === null) return makeResult([]); // optional — absent = skip
  const layerRec = asRecord(layer);
  const failures: GateFailure[] = [];

  // Ledger chapter-id universe (ground truth for reference existence + coverage).
  const ledgerIds = new Set<string>();
  for (const entry of ledgerEntries(data)) {
    const id = chapterIdOf(entry);
    if (id) ledgerIds.add(id);
  }
  const hasLedger = ledgerIds.size > 0;
  const refIsUnknown = (id: string): boolean => hasLedger && id.length > 0 && !ledgerIds.has(id);

  const segments = asArr(layerRec["story_segments"]).map(asRecord);
  const segmentSpanWarn = options.segmentSpanWarn ?? 20;

  // Per-segment chapter-ref existence + from/to ordering + span warn.
  for (const seg of segments) {
    const title = str(seg["segment_title"]) || "(untitled)";
    const from = str(seg["from_chapter"]);
    const to = str(seg["to_chapter"]);
    if (refIsUnknown(from)) failures.push({ gate, chapter_id: from, detail: `story_segment "${title}" from_chapter references unknown chapter ${from}`, severity: "fail" });
    if (refIsUnknown(to)) failures.push({ gate, chapter_id: to, detail: `story_segment "${title}" to_chapter references unknown chapter ${to}`, severity: "fail" });
    const fromNum = chapterNum(from);
    const toNum = chapterNum(to);
    if (fromNum !== undefined && toNum !== undefined && toNum < fromNum) {
      failures.push({ gate, detail: `story_segment "${title}" to_chapter ${to} precedes from_chapter ${from}`, severity: "fail" });
    } else if (fromNum !== undefined && toNum !== undefined && toNum - fromNum + 1 > segmentSpanWarn) {
      failures.push({ gate, detail: `story_segment "${title}" spans ${toNum - fromNum + 1} chapters (${from}-${to}); over the ${segmentSpanWarn}-chapter warn line — split it finer`, severity: "warn" });
    }
  }

  // story_threads (D10 v2): stage chapter-ref existence + ordering; linked_secret_id
  // resolution; required-type coverage; thin-thread-count warn.
  const threads = asArr(layerRec["story_threads"]).map(asRecord);
  // reveal_schedule secret_id universe (for linked_secret_ids resolution).
  const revealSecretIds = new Set<string>();
  for (const secret of asArr(asRecord(root["character_layer"])["reveal_schedule"]).map(asRecord)) {
    const sid = str(secret["secret_id"]);
    if (sid) revealSecretIds.add(sid);
  }
  const hasRevealSchedule = revealSecretIds.size > 0;
  for (const thread of threads) {
    const name = str(thread["thread_name"]) || "(unnamed)";
    for (const stage of asArr(thread["stages"]).map(asRecord)) {
      const from = str(stage["from_chapter"]);
      const to = str(stage["to_chapter"]);
      if (refIsUnknown(from)) failures.push({ gate, chapter_id: from, detail: `story_thread "${name}" stage from_chapter references unknown chapter ${from}`, severity: "fail" });
      if (refIsUnknown(to)) failures.push({ gate, chapter_id: to, detail: `story_thread "${name}" stage to_chapter references unknown chapter ${to}`, severity: "fail" });
      const fromNum = chapterNum(from);
      const toNum = chapterNum(to);
      if (fromNum !== undefined && toNum !== undefined && toNum < fromNum) {
        failures.push({ gate, detail: `story_thread "${name}" stage to_chapter ${to} precedes from_chapter ${from}`, severity: "fail" });
      }
    }
    for (const sid of asArr(thread["linked_secret_ids"]).map(str)) {
      if (!sid) continue;
      if (hasRevealSchedule) {
        if (!revealSecretIds.has(sid)) failures.push({ gate, detail: `story_thread "${name}" linked_secret_id "${sid}" is not in character_layer.reveal_schedule`, severity: "fail" });
      } else {
        failures.push({ gate, detail: `story_thread "${name}" linked_secret_id "${sid}" cannot be verified (no character_layer.reveal_schedule present)`, severity: "warn" });
      }
    }
  }
  if (options.requiredThreadTypes?.length) {
    const presentTypes = new Set(threads.map((t) => str(t["thread_type"]).trim()).filter(Boolean));
    for (const required of options.requiredThreadTypes) {
      if (!presentTypes.has(required.trim())) {
        failures.push({ gate, detail: `required story thread type "${required}" has no matching thread (present: ${[...presentTypes].join("/") || "none"})`, severity: "warn" });
      }
    }
  }
  if (threads.length > 0 && threads.length < 3) {
    failures.push({ gate, detail: `story_threads has ${threads.length} thread(s); industry anchor is 3-6 (2 is schema-legal but thin)`, severity: "warn" });
  }

  // setting_bible evidence chapter existence + category-in-plugin-list.
  const allowedCategories = options.settingCategories?.length ? new Set(options.settingCategories.map((c) => c.trim())) : undefined;
  for (const entry of asArr(layerRec["setting_bible"]).map(asRecord)) {
    const item = str(entry["item"]) || "(unnamed)";
    for (const id of asArr(entry["evidence_chapters"]).map(str)) {
      if (refIsUnknown(id)) failures.push({ gate, chapter_id: id, detail: `setting_bible item "${item}" references unknown chapter ${id}`, severity: "fail" });
    }
    if (allowedCategories) {
      const cat = str(entry["category"]).trim();
      if (cat && !allowedCategories.has(cat)) {
        failures.push({ gate, detail: `setting_bible item "${item}" category "${cat}" is not in the genre plugin's category list`, severity: "warn" });
      }
    }
  }

  // Anti-thin synopsis floor.
  const synopsisFloor = options.synopsisWarnFloor ?? 600;
  const synopsis = str(layerRec["book_synopsis"]);
  if (synopsis && synopsis.length < synopsisFloor) {
    failures.push({ gate, detail: `book_synopsis is ${synopsis.length} chars; below the ${synopsisFloor}-char anti-thin floor (target 700-1100, 必须讲穿结局)`, severity: "warn" });
  }

  // Coverage: gaps + overlaps over the expected chapter range (WARN, not fail).
  const expectedNums = options.expectedChapterIds
    ? options.expectedChapterIds.map((id) => chapterNum(str(id))).filter((n): n is number => n !== undefined)
    : hasLedger
      ? [...ledgerIds].map((id) => chapterNum(id)).filter((n): n is number => n !== undefined)
      : undefined;
  const spans = segments
    .map((seg) => ({ from: chapterNum(str(seg["from_chapter"])), to: chapterNum(str(seg["to_chapter"])) }))
    .filter((s): s is { from: number; to: number } => s.from !== undefined && s.to !== undefined && s.to >= s.from);
  if (spans.length) {
    const lo = expectedNums?.length ? Math.min(...expectedNums) : Math.min(...spans.map((s) => s.from));
    const hi = expectedNums?.length ? Math.max(...expectedNums) : Math.max(...spans.map((s) => s.to));
    const coverCount = new Map<number, number>();
    for (const s of spans) for (let n = s.from; n <= s.to; n += 1) coverCount.set(n, (coverCount.get(n) ?? 0) + 1);
    const gaps: number[] = [];
    const overlaps: number[] = [];
    for (let n = lo; n <= hi; n += 1) {
      const c = coverCount.get(n) ?? 0;
      if (c === 0) gaps.push(n);
      else if (c > 1) overlaps.push(n);
    }
    if (gaps.length) failures.push({ gate, detail: `story_segments leave coverage gaps at ${gaps.map(padCid).join(",")} over range ${padCid(lo)}-${padCid(hi)}`, severity: "warn" });
    if (overlaps.length) failures.push({ gate, detail: `story_segments overlap at ${overlaps.map(padCid).join(",")}`, severity: "warn" });
  }

  return makeResult(failures);
}

// ---------------------------------------------------------------------------
// Aggregate runner
// ---------------------------------------------------------------------------

export interface AllGatesOptions {
  schemaCoverage?: SchemaCoverageOptions;
  language?: LanguageGateOptions;
  forwardLeak?: ForwardLeakOptions;
  emotionalClimax?: EmotionalClimaxOptions;
  watery?: WateryGateOptions;
  qaCoverage?: QaCoverageOptions;
  characterLayer?: CharacterLayerGateOptions;
  storyLayer?: StoryLayerGateOptions;
}

/** Runs all V2 gates over a block/book and combines their failures. The
 * character-layer and story-layer gates are no-ops when their (optional) layers
 * are absent. */
