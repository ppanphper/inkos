import { checkId } from './id.ts';
import { bookLayers, invalidateLayers } from './book-layers.ts';
import { checkWorkOwner, registerWork } from './inkos.ts';
import { forbiddenNames, renderSourceIr } from './source-ir.ts';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { evaluate } from './ledger.ts';
import { loadPrompt } from './prompt.ts';
import { checkModels, ordered, selectBlock } from './selection.ts';
import { planBlocks, prepareSource } from './source.ts';
import { atomicWrite, backupRun, exists, lockConflict, readJson, withLock, writeJson } from './storage.ts';
import { isRecord } from './types.ts';
import type { Block, Entry, Language, Meta, ModelCaller, Selected } from './types.ts';

export type CompileOptions = {
  projectRoot: string; input: string; id: string; models: ModelCaller[];
  ensemble?: boolean; blockTokens?: number; lang?: Language | 'auto'; genre?: string; force?: boolean; signal?: AbortSignal;
};
function validMeta(v: unknown, block: Block): v is Meta {
  return isRecord(v) && v.block_id === block.id && (v.mode === 'fallback' || v.mode === 'ensemble')
    && typeof v.base === 'string' && !!v.base && typeof v.selected_at === 'string' && Number.isFinite(Date.parse(v.selected_at))
    && Array.isArray(v.contributors) && v.contributors.every(c => isRecord(c) && typeof c.ref === 'string' && Array.isArray(c.chapters) && c.chapters.every(id => typeof id === 'string'))
    && coversPlan(v.contributors as Meta['contributors'], v.base, block);
}
// Every planned chapter has exactly one recorded source and the base is one of
// them; older selections without full attribution are re-run, not migrated.
function coversPlan(contributors: Meta['contributors'], base: string, block: Block) {
  const recorded = contributors.flatMap(c => c.chapters), plan = block.chapters.map(c => c.id);
  return new Set(contributors.map(c=>c.ref)).size===contributors.length
    && contributors.every(({chapters})=>chapters.length>0 && chapters.every((id,i)=>i===0||plan.indexOf(id)>plan.indexOf(chapters[i-1])))
    && recorded.length === plan.length && plan.every(id => recorded.includes(id)) && contributors.some(c => c.ref === base);
}
const forceError = (why: string) => Error(`${why}；请用 --force 备份并重新编译`);
async function checkIdentity(dir: string, sha: string, language: Language): Promise<'new' | 'incomplete' | 'existing'> {
  if (!await exists(dir)) return 'new';
  const file = join(dir,'source.json');
  if (!await exists(file)) {
    // An interrupted mkdir / chapter export is not a committed source. Once
    // even an empty run log or selected artifact exists, never infer identity.
    const files = await readdir(dir,{recursive:true,withFileTypes:true});
    if (files.some(f => ['selected.json','ledger.json','runs.jsonl','characters.json','story.json','forbidden-names.json'].includes(f.name))) {
      throw forceError('已有编译产物但缺少 source.json');
    }
    return 'incomplete';
  }
  const s = await readJson(file);
  if (!isRecord(s) || s.input_sha256 !== sha) throw forceError('输入 SHA-256 与已有运行不符');
  if (s.language !== language) throw forceError('源书语言与已有运行不符');
  return 'existing';
}
async function resumable(dir: string, blocks: Block[], lang: Language) {
  const selected = new Map<string,Selected>();
  if (!await exists(dir)) return selected;
  const plans = new Map(blocks.map(b => [b.id,b]));
  for (const item of await readdir(dir,{withFileTypes:true})) {
    if (!item.isDirectory()) continue;
    const file = join(dir,item.name,'selected.json');
    if (!await exists(file)) continue;
    const plan = plans.get(item.name);
    if (!plan) throw forceError(`已选块 ${item.name} 不在本次计划内`);
    let s: unknown;
    try { s = await readJson(file); } catch (e) { if (e instanceof SyntaxError) continue; throw e; }
    if (!isRecord(s)) continue;
    const ids = plan.chapters.map(c => c.id), allowed = new Set(ids);
    if ((s.block_id !== undefined && s.block_id !== plan.id) || (s.chapter_range !== undefined && s.chapter_range !== plan.range)) throw forceError(`${plan.id} 章号范围不同`);
    for (const list of [s.chapter_ledger,s.qa_selfcheck]) {
      if (!Array.isArray(list)) continue;
      const actual = new Set(list.map(e => isRecord(e) ? e.chapter_id : undefined));
      if (list.length !== ids.length || actual.size !== ids.length || [...actual].some(id => typeof id !== 'string' || !allowed.has(id))) throw forceError(`${plan.id} 章号与计划不一致`);
    }
    const checked = evaluate(s,ids,lang);
    if (!checked.failure && checked.data && s.block_id === plan.id && s.chapter_range === plan.range && validMeta(s.meta,plan)) {
      selected.set(plan.id,{block_id:plan.id,chapter_range:plan.range,...ordered(checked.data,ids),meta:s.meta});
    }
  }
  return selected;
}
export async function compile(opts: CompileOptions, hooks: {beforeLanguageSave?:()=>Promise<void>} = {}) {
  checkId(opts.id); checkModels(opts.models); opts.signal?.throwIfAborted();
  const root = resolve(opts.projectRoot,'.inkos'), dir = join(root,'remaster',opts.id);
  const lock = join(root,'remaster-locks',opts.id+'.lock');
  if (await exists(lock)) return lockConflict(lock);
  const project=resolve(opts.projectRoot);
  const input = resolve(opts.input);
  const source = await prepareSource(await readFile(input),opts.lang);
  const {chapters,language,input_sha256} = source;
  const blocks = planBlocks(chapters,opts.blockTokens ?? 90000);
  const messages = await loadPrompt(opts.genre);
  // Refuse a different book/language before even creating a transient lock.
  // Re-check after exclusive acquisition to close the check/acquire race.
  if (!opts.force) await checkIdentity(dir,input_sha256,language);
  return withLock(lock,async () => {
    opts.signal?.throwIfAborted();
    await checkWorkOwner(project,opts.id);
    if (opts.force) await backupRun(dir);
    const state = await checkIdentity(dir,input_sha256,language);
    const blocksDir = join(dir,'blocks'), selected = await resumable(blocksDir,blocks,language);
    const chapterDir = join(dir,'chapters'), sourcePath = join(dir,'source.json');
    if (state === 'incomplete') await rm(chapterDir,{recursive:true,force:true});
    await mkdir(chapterDir,{recursive:true});
    for (const c of chapters) {
      const path = join(chapterDir,c.id+'.txt');
      const text = `${c.heading}\n${c.content}\n`;
      if (!await exists(path) || await readFile(path,'utf8') !== text) await atomicWrite(path,text);
    }
    // Commit source identity only after the complete chapter export. A crash
    // before this rename leaves an uncommitted export safe to replace in full.
    opts.signal?.throwIfAborted();
    if (state !== 'existing') await writeJson(sourcePath,{id:opts.id,input_path:input,input_sha256,language,chapter_count:chapters.length,created_at:new Date().toISOString()});
    const ledgerPath = join(dir,'ledger.json');
    if (selected.size < blocks.length) {
      await invalidateLayers(dir,'ledger');
      await rm(ledgerPath,{force:true});
    }
    const prior: Entry[] = [], finished: Selected[] = [];
    for (const block of blocks) {
      opts.signal?.throwIfAborted();
      let current = selected.get(block.id);
      if (!current) {
        const path = join(blocksDir,block.id,'selected.json');
        await mkdir(dirname(path),{recursive:true}); await rm(path,{force:true});
        current = await selectBlock({block,dir:dirname(path),log:join(dir,'runs.jsonl'),language,messages:messages(block,prior,language),signal:opts.signal},opts.models,opts.ensemble ?? false);
        opts.signal?.throwIfAborted();
        await writeJson(path,current);
      }
      for (const row of current.chapter_ledger) prior.push(row);
      finished.push(current);
    }
    const ledger = {source_id:opts.id,language,input_sha256,chapter_count:chapters.length,
      blocks:finished.map(s => ({block_id:s.block_id,chapter_range:s.chapter_range,base:s.meta.base})),
      chapter_ledger:prior,qa_selfcheck:finished.flatMap(s => s.qa_selfcheck)};
    opts.signal?.throwIfAborted();
    const text = JSON.stringify(ledger,null,2)+'\n';
    if (!await exists(ledgerPath) || await readFile(ledgerPath,'utf8') !== text) {
      await invalidateLayers(dir,'ledger');
      await atomicWrite(ledgerPath,text);
    }
    const layers=await bookLayers({...opts,dir,ledger:prior,language});
    opts.signal?.throwIfAborted();
    const names=forbiddenNames(layers.characters,layers.story);
    await writeJson(join(dir,'forbidden-names.json'),names);
    const headings:string[]=[];
    for(const c of chapters) headings.push((await readFile(join(chapterDir,c.id+'.txt'),'utf8')).split('\n',1)[0]);
    const md=renderSourceIr({...layers,id:opts.id,language,bases:ledger.blocks.map(b=>b.base),ledger:prior,headings,names,generatedAt:new Date().toISOString()});
    opts.signal?.throwIfAborted();
    return registerWork(project,opts.id,language,md,hooks.beforeLanguageSave);
  });
}
