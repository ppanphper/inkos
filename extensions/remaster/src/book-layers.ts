import { appendFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ReportableCallError } from './call-error.ts';
import { genreStory, layerMessages } from './layer-prompt.ts';
import { evaluateCharacters, evaluateStory } from './layer-validation.ts';
import type { Evaluation } from './layer-validation.ts';
import { recoverJsonResult } from './recovery.ts';
import { slug } from './selection.ts';
import { atomicWrite, exists, readJson, writeJson } from './storage.ts';
import { isRecord } from './types.ts';
import type { Entry, Language, Message, ModelCaller } from './types.ts';

// Delete leaves first, in order (not in parallel). A crash between unlinks
// can leave an upstream without its derivative, never the reverse.
export async function invalidateLayers(dir:string,from:'ledger'|'characters'|'story') {
  await rm(join(dir,'forbidden-names.json'),{force:true});
  if(from!=='story') await rm(join(dir,'story.json'),{force:true});
  if(from==='ledger') await rm(join(dir,'characters.json'),{force:true});
}
type Job={dir:string;ledger:Entry[];language:Language;models:ModelCaller[];genre?:string;signal?:AbortSignal};
async function obtain<T>(job:Job,name:'characters'|'story',validate:(v:unknown,cached?:boolean)=>Evaluation<T>,messages:()=>Promise<Message[]>):Promise<T> {
  const path=join(job.dir,name+'.json');
  if(await exists(path)) {
    let cached:unknown;
    try {cached=await readJson(path);} catch(error){if(!(error instanceof SyntaxError)) throw error;}
    const checked=validate(cached,true);
    if(checked.data) return checked.data;
  }
  await invalidateLayers(job.dir,name);
  await rm(path,{force:true});
  const dir=join(job.dir,'layers',name);await mkdir(dir,{recursive:true});
  for(const e of await readdir(dir,{withFileTypes:true})) if(e.isFile() && /(?:\.raw\.txt|\.json)$/.test(e.name)) await rm(join(dir,e.name));
  const prompt=await messages(),key=name==='characters'?'character_layer':'story_layer';
  for(const model of job.models){
    job.signal?.throwIfAborted();
    const base=join(dir,slug(model.ref)), start=performance.now();
    let reply:Awaited<ReturnType<ModelCaller['call']>>|undefined;
    let safeError:string|undefined;
    try {reply=await model.call(prompt,{temperature:.3,maxTokens:name==='characters'?24000:16000,signal:job.signal});}
    catch(error){safeError=(error instanceof ReportableCallError ? error : new ReportableCallError(error)).summary();}
    const seconds=(performance.now()-start)/1000;
    let failure:string|null='call_error',details=[safeError??'模型未返回响应'],warnings:string[]=[],data:T|undefined;
    if(reply){
      await atomicWrite(base+'.raw.txt',reply.text);
      const {value,truncated}=recoverJsonResult(reply.text);
      if(value===undefined){failure='json_unrecoverable';details=['无法修复 JSON'];}
      else {
        await writeJson(base+'.json',value);
        if(truncated||reply.truncated){failure='truncated';details=['回复 JSON 被截断'];}
        else ({failure,details,warnings,data}=validate(isRecord(value)?value[key]??value:value));
      }
    }
    const common={ref:model.ref,seconds,ok:failure===null,failure};
    await writeJson(base+'.report.json',{...common,details,warnings,usage:reply?.usage});
    await appendFile(join(job.dir,'runs.jsonl'),JSON.stringify({ts:new Date().toISOString(),block:name,round:1,...common,...(failure==='call_error'?{details}:{})})+'\n',{mode:0o600});
    job.signal?.throwIfAborted();
    if(data){await writeJson(path,data);return data;}
  }
  throw Error(`${name}: 所有模型均未通过；见 ${dir}/*.report.json`);
}
export async function bookLayers(job:Job) {
  const {ledger,language,genre}=job, config=await genreStory(genre);
  const characters=await obtain(job,'characters',(v,cached)=>evaluateCharacters(v,ledger,language,cached),()=>layerMessages(genre,ledger,config));
  const story=await obtain(job,'story',v=>evaluateStory(v,ledger,language,config,characters),()=>layerMessages(genre,ledger,config,characters));
  return {characters,story};
}
