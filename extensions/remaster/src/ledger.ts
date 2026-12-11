import { isRecord } from './types.ts';
import type { Entry, Failure, Language, Rows } from './types.ts';

type FieldMap = Record<string,unknown>;
type Gate = Exclude<Failure, 'json_unrecoverable' | 'call_error'>;
export type Evaluation = { failure: Failure | null; details: string[]; score: number; data?: Rows };
class Invalid extends Error {
  gate: Gate;
  constructor(gate: Gate, detail: string) { super(detail); this.gate = gate; }
}
function requireField(ok: unknown, path: string, gate: Gate = 'partial_schema'): asserts ok {
  if (!ok) throw new Invalid(gate,path);
}
function record(v: unknown, path: string): FieldMap {
  requireField(isRecord(v),path); return v;
}
function nonempty(v: unknown): v is string { return typeof v === 'string' && !!v.trim(); }
function strings(obj: FieldMap, keys: string[], path: string) {
  for (const k of keys) requireField(nonempty(obj[k]),`${path}.${k}`);
}
function stringLists(obj: FieldMap, keys: string[], path: string) {
  for (const k of keys) {
    if (obj[k] === undefined) obj[k] = [];
    const list = obj[k]; requireField(Array.isArray(list) && list.every(nonempty),`${path}.${k}`);
  }
}
function entry(value: unknown, index: number): Entry {
  const p = `chapter_ledger[${index}]`, r = record(value,p);
  strings(r,['chapter_id','title','zhanggang'],p);
  if (r.understanding_only === undefined) r.understanding_only = true;
  requireField(r.understanding_only === true,`${p}.understanding_only`);
  stringLists(r,['function_sequence'],p);
  const scenes = r.scenes;
  requireField(Array.isArray(scenes) && scenes.length,`${p}.scenes`);
  let total = 0;
  for (const [i,item] of scenes.entries()) {
    const path = `${p}.scenes[${i}]`, s = record(item,path);
    strings(s,['story_event','polarity','function_tag','pov'],path);
    requireField(nonempty(s.seq) || (typeof s.seq === 'number' && Number.isInteger(s.seq) && s.seq > 0),`${path}.seq`);
    requireField(s.turning_point === 'none' || s.turning_point === 'action' || s.turning_point === 'revelation',`${path}.turning_point`);
    strings(record(s.value_shift,`${path}.value_shift`), ['from','to'],`${path}.value_shift`);
    stringLists(s,['on_stage'],path);
    const share = s.word_share;
    requireField(typeof share === 'number' && share >= 0 && share <= 100,`${path}.word_share`,'word_share');
    total += share;
  }
  requireField(total >= 80 && total <= 120,`${p}: word_share sum ${total}`,'word_share');
  const curve = r.emotion_curve;
  requireField(isRecord(curve),`${p}.emotion_curve`,'emotion_curve');
  for (const k of ['heroine','reader']) {
    const track = curve[k];
    requireField(Array.isArray(track) && track.length === scenes.length && track.every(n => Number.isInteger(n) && n >= -9 && n <= 9),`${p}.emotion_curve.${k}`,'emotion_curve');
  }
  const five = record(r.five_commandments,`${p}.five_commandments`);
  strings(five,['ii','pc','crisis','climax','resolution'],`${p}.five_commandments`);
  requireField(typeof five.watery === 'boolean',`${p}.five_commandments.watery`);
  stringLists(record(r.expectation_ledger,`${p}.expectation_ledger`),['planted','paid','instant','midterm','book'],`${p}.expectation_ledger`);
  if (total !== 100) {
    // Assign the floating-point remainder to the last positive scene. A
    // selected file must not drift just because a resume validates it again.
    const last = scenes.findLastIndex(s => s.word_share > 0);
    let assigned = 0;
    for (const [i,s] of scenes.entries()) {
      const remaining = 100 - assigned;
      s.word_share = i === last ? remaining : Math.min(remaining,s.word_share / total * 100);
      assigned += s.word_share;
    }
  }
  return r as Entry;
}
const skipLanguage = new Set(`chapter_id block_id chapter_range turning_point polarity seq pov on_stage western_beat heat_band band density_pct word_share src_pct deviation_is_feature understanding_only watery total_chapters genre_plugin run_profile source language downstream_constraint tier steal_channel shot_structure knowledge_state reader_state secret_id rtb_beat from_chapter to_chapter category thread_type linked_secret_ids`.split(' '));
export function languageHits(data: unknown, root = '$'): string[] {
  const hits: string[] = [];
  function scan(v: unknown, path: string, field: string) {
    if (hits.length >= 20) return;
    if (typeof v === 'string') {
      if (skipLanguage.has(field) || /(^|_)(id|ids)$/.test(field)) return;
      const latin = v.match(/[A-Za-z][A-Za-z'-]{2,}/g), chinese = v.match(/[一-鿿]/g);
      if ((latin?.length ?? 0) >= 4 && (chinese?.length ?? 0) < 4) hits.push(`${path}: ${v.slice(0,100)}`);
    } else if (Array.isArray(v)) {
      v.forEach((item,i) => scan(item,`${path}[${i}]`,field));
    } else if (isRecord(v) && path !== '$.meta' && !path.startsWith('$.meta.')) {
      for (const [k,item] of Object.entries(v)) scan(item,`${path}.${k}`,k);
    }
  }
  scan(data,root,'');
  return hits;
}
export function ledgerQualityScore(entries: Entry[]): number {
  if (!entries.length) return 0;
  let scenes = 0, spans = 0, debts = 0;
  for (const e of entries) {
    scenes += e.scenes.length;
    const reader = e.emotion_curve.reader;
    spans += reader.reduce((a,b) => Math.max(a,b)) - reader.reduce((a,b) => Math.min(a,b));
    for (const k of ['planted','paid','instant','midterm','book'] as const) debts += e.expectation_ledger[k].length;
  }
  const n = entries.length;
  return Number((50 + Math.min(20,scenes/n*4) + Math.min(15,spans/n*1.5) + Math.min(15,debts/n*1.5)).toFixed(1));
}
function checkedIds(rows: {chapter_id:string}[], allowed: Set<string>, label: string) {
  const seen = new Set<string>();
  for (const {chapter_id:id} of rows) {
    requireField(allowed.has(id) && !seen.has(id),`${label}: 重复或块外章号 ${id}`,'out_of_range');
    seen.add(id);
  }
  return seen;
}
function selfcheck(value: unknown, index: number): Rows['qa_selfcheck'][number] {
  const path = `qa_selfcheck[${index}]`, q = record(value,path);
  strings(q,['chapter_id'],path); stringLists(q,['questions'],path);
  return q as Rows['qa_selfcheck'][number];
}

// Index both arrays before checking any individual field: even a broken or
// unrequested row can invalidate the whole reply by duplicating a chapter ID.
function indexRows(rows: unknown[], allowed: Set<string>, label: string) {
  const result = new Map<string,{value: FieldMap; index: number}>();
  for (const [index,value] of rows.entries()) {
    if (!isRecord(value) || !nonempty(value.chapter_id)) continue;
    const id = value.chapter_id;
    requireField(allowed.has(id) && !result.has(id),`${label}[${index}]: 重复或块外章号 ${id}`,'out_of_range');
    result.set(id,{value,index});
  }
  return result;
}

export type CandidateEvaluation = Evaluation & { reasons?: ReadonlyMap<string,string> };
// Out-of-range is judged against the whole plan; validity and the report only
// against the chapters this call was asked for.
export function salvageChapters(value: unknown, planned: string[], language: Language, requested: string[] = planned): CandidateEvaluation {
  try {
    const v = record(value,'block'), qa = v.qa_selfcheck === undefined ? [] : v.qa_selfcheck;
    requireField(Array.isArray(v.chapter_ledger) && v.chapter_ledger.length,'chapter_ledger');
    requireField(Array.isArray(qa),'qa_selfcheck');
    const allowed = new Set(planned);
    const entries = indexRows(v.chapter_ledger,allowed,'chapter_ledger');
    const checks = indexRows(qa,allowed,'qa_selfcheck');
    const data: Rows = {chapter_ledger:[],qa_selfcheck:[]};
    const reasons = new Map<string,string>();
    let firstInvalid: Gate | undefined;
    for (const id of requested) {
      try {
        const e = entries.get(id), q = checks.get(id);
        const ledger = e && entry(e.value,e.index), questions = q && selfcheck(q.value,q.index);
        if (language === 'zh') {
          const hit = (e && languageHits(e.value,`chapter_ledger[${e.index}]`)[0])
            ?? (q && languageHits(q.value,`qa_selfcheck[${q.index}]`)[0]);
          if (hit) throw new Invalid('language',hit);
        }
        requireField(ledger && questions,'缺少账本行或自检行','coverage');
        data.chapter_ledger.push(ledger); data.qa_selfcheck.push(questions);
      } catch (e) {
        if (!(e instanceof Invalid)) throw e;
        if (e.gate !== 'coverage') firstInvalid ??= e.gate;
        reasons.set(id,`${e.gate} ${e.message}`);
      }
    }
    return {data,reasons,score:ledgerQualityScore(data.chapter_ledger),failure:firstInvalid ?? (reasons.size ? 'coverage' : null),
      details:[...reasons].map(([id,reason])=>`${id} ${reason}`)};
  } catch (e) {
    if (!(e instanceof Invalid)) throw e;
    return {failure:e.gate,details:[e.message],score:0};
  }
}

// Strict validation is intentionally separate: persisted and merged blocks
// cannot silently discard malformed rows or rely on salvage to pass coverage.
export function evaluate(value: unknown, planned: string[], language: Language): Evaluation {
  try {
    const v = record(value,'block');
    for (const k of ['block_id','chapter_range']) if (v[k] !== undefined) strings(v,[k],'block');
    requireField(Array.isArray(v.chapter_ledger) && v.chapter_ledger.length,'chapter_ledger');
    const chapter_ledger = v.chapter_ledger.map(entry);
    const qa = v.qa_selfcheck === undefined ? [] : v.qa_selfcheck;
    requireField(Array.isArray(qa),'qa_selfcheck');
    const qa_selfcheck = qa.map(selfcheck);
    const allowed = new Set(planned);
    const led = checkedIds(chapter_ledger,allowed,'chapter_ledger'), questions = checkedIds(qa_selfcheck,allowed,'qa_selfcheck');
    if (language === 'zh') {
      const details = languageHits(v);
      if (details.length) return {failure:'language',details,score:0};
    }
    requireField(led.size === questions.size && [...led].every(id => questions.has(id)),'账本与自检章号未成对','coverage');
    const missing = planned.filter(id => !led.has(id));
    return {data:{chapter_ledger,qa_selfcheck},score:ledgerQualityScore(chapter_ledger),failure:missing.length ? 'coverage' : null,details:missing.length ? [`缺章: ${missing.join(', ')}`] : []};
  } catch (err) {
    if (!(err instanceof Invalid)) throw err;
    return {failure:err.gate,details:[err.message],score:0};
  }
}
