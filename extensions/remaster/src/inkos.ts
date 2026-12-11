import { setTimeout as delay } from "node:timers/promises";
import { exists, readJson } from './storage.ts';
import { isRecord } from './types.ts';
import type { Language } from './types.ts';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelCaller } from './types.ts';
import { recoverJsonResult } from './recovery.ts';
import { ReportableCallError } from './call-error.ts';

export async function core() {
  try { return await import('../../../packages/core/dist/index.js'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND') {
      throw new ReportableCallError(error,'core');
    }
    throw error;
  }
}
export async function splitSourceChapters(text: string) {
  const { splitChapters } = await core();
  const chapters = splitChapters(text).filter(c => c.content.length);
  // Core returns subtitles (and synthesizes one for a bare ordinal). Pair its
  // nonempty bodies with the original line immediately preceding each body,
  // using the same heading recognizer, including core's consecutive aliases.
  const headings: string[] = [];
  let pending: string | undefined;
  for (const line of text.split('\n')) {
    if (splitChapters(line).length) pending = line.replace(/\r$/, '');
    else if (pending !== undefined && line.trim()) {
      headings.push(pending);
      pending = undefined;
    }
  }
  if (headings.length !== chapters.length) throw Error('原始章标题与切章结果不一致');
  return chapters.map((c,i) => ({...c, heading:headings[i]}));
}

// Keep literal diagnostics unless they expose a credential. JSON escapes or
// thought stripping can also turn a harmless-looking wire string into the
// actual key when persisted as cleaned JSON. Check that representation too.
function redactReply(raw: string, key: string | null) {
  if (!key) return {text:raw};
  const text = raw.replaceAll(key, () => '[REDACTED]');
  if (text.includes('\\') || /<think\b/i.test(text)) {
    const {value,truncated}=recoverJsonResult(text);
    const canonical = JSON.stringify(value);
    const needle = JSON.stringify(key).slice(1,-1);
    if (canonical?.includes(needle)) return {text:canonical.replaceAll(needle, () => '[REDACTED]'),truncated};
  }
  return {text};
}

export async function createModelCaller(projectRoot: string, ref: string): Promise<ModelCaller> {
  try {
    const slash = ref.indexOf('/');
    if (slash <= 0 || slash === ref.length - 1) throw new ReportableCallError(undefined,'ref');
    const name = ref.slice(0,slash), model = ref.slice(slash+1);
    const { getServiceApiKey, isApiKeyOptionalForEndpoint, createLLMClient, chatCompletion } = await core();
    type Config = Parameters<typeof createLLMClient>[0];
    const raw = await readFile(join(projectRoot,'inkos.json'),'utf8');
    let config: {llm?: Pick<Config,'services'>};
    try { config = JSON.parse(raw); }
    catch (error) { throw new ReportableCallError(error,'config'); }
    const entry = config.llm?.services?.find(s => s.service === 'custom' && s.name === name);
    // shortcut: 内置服务的传输由 core 预设决定，暂不支持；需要时改走 core 的服务解析
    if (!entry) throw new ReportableCallError(undefined,'service');
    const {baseUrl, apiFormat = 'chat', stream = true} = entry;
    if (!baseUrl) throw new ReportableCallError(undefined,'url');
    const provider = apiFormat === 'anthropic' ? 'anthropic' : 'openai';
    let key: string | null;
    try { key = (await getServiceApiKey(projectRoot,`custom:${name}`))?.trim() || null; }
    catch (error) { throw new ReportableCallError(error,'secrets'); }
    if (!key && !isApiKeyOptionalForEndpoint({provider,baseUrl})) throw new ReportableCallError(undefined,'key');
    const client = createLLMClient({service:'custom',model,provider,baseUrl,apiFormat,stream,
      apiKey:key ?? 'local',thinkingBudget:0,headers:{},configSource:'studio'});
    return {ref, async call(messages,opts) {
      try {
        const result = await chatCompletion(client,model,messages,opts);
        const safe = redactReply(result.content,key);
        const usage = Object.fromEntries(Object.entries(result.usage).filter(([,v]) => Number.isFinite(v)));
        return {...safe,usage};
      } catch (error) { throw new ReportableCallError(error); }
    }};
  } catch (error) {
    if (error instanceof ReportableCallError) throw error;
    throw new ReportableCallError(error,'setup');
  }
}

// This probe never creates a work, a lock or a backup. Repeat it under
// Studio's own book lock: inference may have taken hours since preflight.
export async function checkWorkOwner(project:string,id:string) {
  if(await exists(join(project,'books',id,'book.json'))) throw Error(`作品 ID ${id} 已被长篇书占用`);
  const path=join(project,'works',id,'work.json');
  if(!await exists(path)) return false;
  const manifest=await readJson(path);
  if(!isRecord(manifest) || manifest.profileId!=='remaster-source' || manifest.id!==id) throw Error(`作品 ID ${id} 不是本源书拆解作品`);
  return true;
}
const artifacts=['source/source-ir.md','source/recommendation.md','source/adaptation-plan.md'];
const generationTime=/^(# [^\n]+\n\n> [^\n]+ · 生成于 )\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z(?=\n)/;
export async function registerWork(project:string,id:string,language:Language,markdown:string,beforeLanguageSave?:()=>Promise<void>) {
  const {StateManager,createWorkManifest,saveWorkManifest,syncWorkSourceArtifacts}=await core();
  const release=await new StateManager(project).acquireBookLock(id);
  try {
    if(!await checkWorkOwner(project,id)) await saveWorkManifest(project,createWorkManifest({id,title:`源书拆解：${id}`,profileId:'remaster-source',language}));
    const work=join('works',id);await mkdir(join(project,work,'source'),{recursive:true});
    const writes:{relativePath:string;content:string}[]=[];
    for(const [i,artifact] of artifacts.entries()){
      const relativePath=join(work,artifact),path=join(project,relativePath);
      if(await exists(path)) {
        if(i!==0) continue;
        const old=await readFile(path,'utf8');
        if(old.replace(generationTime,'$1')===markdown.replace(generationTime,'$1')) continue;
      }
      writes.push({relativePath,content:i===0 ? markdown : `# ${i===1?'题材与设定推荐':'改编方案'}\n\n（在 Studio 中打开本作品，与 inkos-remaster 对话后填写。）\n`});
    }
    const synced=await syncWorkSourceArtifacts({projectRoot:project,workId:id,accept:true,acceptPaths:artifacts,writes});
    if(synced.language!==language) {
      await beforeLanguageSave?.();
      try {await saveWorkManifest(project,{...synced,language});}
      catch(cause){throw Error('产物已提交，语言待更新，重新运行 compile 即可',{cause});}
    }
    return join(project,work,artifacts[0]);
  } finally {await release();}
}

// Only acquisition is retried: never replay a task that may have committed.
export async function withCoreBookLock<T>(projectRoot:string,bookId:string,task:()=>Promise<T>,signal?:AbortSignal):Promise<T> {
  const {StateManager,BookWriteLockError}=await core();
  const state=new StateManager(projectRoot);
  let release:()=>Promise<void>;
  for(let retries=0;;retries++) {
    signal?.throwIfAborted();
    try {release=await state.acquireBookLock(bookId);break;}
    catch(e){if(!(e instanceof BookWriteLockError)||retries>=5)throw e;await delay(2000,undefined,{signal});}
  }
  try {signal?.throwIfAborted();return await task();} finally {await release();}
}

export async function recoverAtomicFileSets(root:string, recover:boolean) {
  return (await core()).recoverAtomicFileSets(root,recover);
}
export async function loadProjectConfig(root:string, options:{consumer:'studio';requireApiKey:false}) {
  return (await core()).loadProjectConfig(root,options);
}
