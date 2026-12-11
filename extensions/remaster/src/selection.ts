import { appendFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ReportableCallError } from './call-error.ts';
import { evaluate, salvageChapters } from './ledger.ts';
import type { CandidateEvaluation } from './ledger.ts';
import { recoverJsonResult } from './recovery.ts';
import { atomicWrite, writeJson } from './storage.ts';
import type { Block, Language, Message, ModelCaller, Rows, Selected } from './types.ts';

export const slug = (ref: string) => ref.replace(/[^A-Za-z0-9._-]/g,'__');
type Round = 1 | 2;
const stem = (ref: string, round: Round) => slug(ref) + (round === 1 ? '' : '.r2');
const suffixes = ['.raw.txt','.json','.report.json'];
export function checkModels(models: ModelCaller[]) {
  if (!models.length) throw Error('--models 必填');
  const files = new Map<string,string>();
  for (const {ref} of models) {
    if (!/^[^/]+\/.+$/u.test(ref)) throw Error(`模型引用应为 <服务>/<模型>: ${ref}`);
    if (Buffer.byteLength(stem(ref,2)+'.report.json') > 255) throw Error(`模型引用过长，产物文件名超过 255 字节，请缩短服务名或模型名: ${ref}`);
    for (const round of [1,2] as const) for (const suffix of suffixes) {
      const file = stem(ref,round).toLowerCase()+suffix, other = files.get(file);
      if (other !== undefined) throw Error(`模型 slug 冲突: ${other} 与 ${ref}`);
      files.set(file,ref);
    }
  }
}

type Job = { block: Block; dir: string; log: string; language: Language; messages: Message[]; signal?: AbortSignal };
type Candidate = CandidateEvaluation & {ref: string; round: Round; requested: string[]};
async function attempt(job: Job, model: ModelCaller, planned: string[], requested: string[], round: Round): Promise<Candidate> {
  const {dir,block,language,signal} = job;
  signal?.throwIfAborted();
  const base = join(dir,stem(model.ref,round));
  const targeted = round === 2 || requested.length !== planned.length;
  const messages = targeted ? job.messages.map(m => m.role === 'user'
    ? {...m,content:m.content+`\n\n本次只需输出以下章节：${requested.join('、')}。其他章节已完成，不要输出。`} : m) : job.messages;
  let reply: Awaited<ReturnType<ModelCaller['call']>> | undefined;
  let failureDetail: string | undefined;
  const start = performance.now();
  try { reply = await model.call(messages,{temperature:0.7,maxTokens:12000+400*requested.length,signal}); }
  catch (error) {
    const safe = error instanceof ReportableCallError ? error : new ReportableCallError(error);
    failureDetail = safe.summary();
  }
  const seconds = (performance.now()-start)/1000;
  let result: CandidateEvaluation;
  if (!reply) result = {failure:'call_error',details:[failureDetail ?? '模型未返回响应'],score:0};
  else {
    await atomicWrite(base+'.raw.txt',reply.text);
    const {value,truncated} = recoverJsonResult(reply.text);
    if (value === undefined) result = {failure:'json_unrecoverable',details:['无法修复 JSON'],score:0};
    else {
      result = salvageChapters(value,planned,language,requested);
      if(truncated||reply.truncated)result={...result,failure:'truncated',details:['回复 JSON 被截断',...result.details]};
      await writeJson(base+'.json',value);
    }
  }
  const common = {ref:model.ref,seconds,ok:result.failure === null,failure:result.failure};
  const valid_chapters = result.data?.chapter_ledger.map(r=>r.chapter_id) ?? [];
  await writeJson(base+'.report.json',{...common,requested,valid_chapters,details:result.details,score:result.score,usage:reply?.usage});
  const failureInfo = result.failure === 'call_error' ? {details:result.details} : {};
  const logEntry = {ts:new Date().toISOString(),block:block.id,round,requested:targeted ? requested : undefined,...common,...failureInfo};
  await appendFile(job.log,JSON.stringify(logEntry)+'\n',{mode:0o600});
  signal?.throwIfAborted();
  return {...result,ref:model.ref,round,requested};
}
export function ordered(rows: Rows, ids: string[]): Rows {
  const byId = <T extends {chapter_id:string}>(entries:T[]) => {
    const map = new Map(entries.map(e => [e.chapter_id,e]));
    return ids.map(id => map.get(id)!);
  };
  return {chapter_ledger:byId(rows.chapter_ledger),qa_selfcheck:byId(rows.qa_selfcheck)};
}

export async function selectBlock(job: Job, models: ModelCaller[], ensemble: boolean): Promise<Selected> {
  job.signal?.throwIfAborted();
  // New attempt set under the writer lock. Remove artifacts even for refs no
  // longer configured; do not disturb completed sibling blocks or run history.
  for (const file of await readdir(job.dir,{withFileTypes:true})) {
    if (!file.isDirectory() && suffixes.some(s=>file.name.toLowerCase().endsWith(s))) await rm(join(job.dir,file.name));
  }
  const ids = job.block.chapters.map(c=>c.id);
  const pairs = new Map<string,{ref:string; entry:Rows['chapter_ledger'][number]; qa:Rows['qa_selfcheck'][number]}>();
  const reasons = new Map(ids.map(id=>[id,new Set<string>()]));
  const missing = () => ids.filter(id=>!pairs.has(id));
  let base: string | undefined;

  function accept(c: Candidate) {
    // salvageChapters aligns valid pairs in plan order. Only requested pairs
    // may enter the draft; an unsolicited row cannot replace an earlier win.
    const wanted = new Set(c.requested);
    if (c.data) {
      for (const [i,entry] of c.data.chapter_ledger.entries()) {
        const id = entry.chapter_id;
        if (!wanted.has(id) || pairs.has(id)) continue;
        pairs.set(id,{ref:c.ref,entry,qa:c.data.qa_selfcheck[i]});
        base ??= c.ref;
      }
    }
    for (const id of c.requested) {
      if (pairs.has(id)) continue;
      const why = c.reasons?.get(id) ?? `${c.failure}: ${c.details.join('; ')}`;
      reasons.get(id)!.add(`${c.ref} r${c.round}: ${why}`);
    }
  }
  for (const round of [1,2] as const) {
    if (!missing().length) break;
    if (round === 1 && ensemble) {
      // Settle every writer before propagating a disk error or cancellation.
      const settled = await Promise.allSettled(models.map(m=>attempt(job,m,ids,ids,round)));
      const candidates = settled.map(r=>{ if (r.status==='rejected') throw r.reason; return r.value; });
      const count = (c: Candidate) => c.data?.chapter_ledger.length ?? 0;
      candidates.sort((a,b)=>count(b)-count(a) || b.score-a.score); // stable --models order on ties
      candidates.forEach(accept);
    } else {
      for (const model of models) {
        const requested = missing();
        if (!requested.length) break;
        accept(await attempt(job,model,ids,requested,round));
      }
    }
  }
  const fail = (detail:string) => Error(`${job.block.id}: ${detail}；见 ${job.dir}/*.report.json`);
  const gaps = missing();
  if (gaps.length || !base) {
    // Chapters with identical reasons (e.g. every call failed) share one line.
    const grouped = new Map<string,string[]>();
    for (const id of gaps) { const why = [...reasons.get(id)!].join('; '); grouped.set(why,[...grouped.get(why) ?? [],id]); }
    throw fail('缺章：\n'+[...grouped].map(([why,list])=>`${list.join('、')}: ${why}`).join('\n'));
  }

  const rows: Rows = {chapter_ledger:[],qa_selfcheck:[]};
  // Preserve contributor precedence, but list each ref's chapters in book order.
  const byRef = new Map<string,string[]>();
  for (const {ref} of pairs.values()) if (!byRef.has(ref)) byRef.set(ref,[]);
  for (const id of ids) {
    const pair = pairs.get(id)!;
    rows.chapter_ledger.push(pair.entry); rows.qa_selfcheck.push(pair.qa); byRef.get(pair.ref)!.push(id);
  }
  const validated = evaluate(rows,ids,job.language);
  if (validated.failure) throw fail(`${validated.failure}: ${validated.details.join('; ')}`);
  const contributors = [...byRef].map(([ref,chapters])=>({ref,chapters}));
  return {block_id:job.block.id,chapter_range:job.block.range,...rows,meta:{block_id:job.block.id,mode:ensemble?'ensemble':'fallback',base,contributors,selected_at:new Date().toISOString()}};
}
