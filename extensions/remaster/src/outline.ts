import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ReportableCallError } from './call-error.ts';
import { checkId } from './id.ts';
import { withCoreBookLock } from './inkos.ts';
import { loadNames, nameMatcher } from './names.ts';
import { renderCard, validateCards } from './outline-card.ts';
import type { Card } from './outline-card.ts';
import { fingerprint, mergeCards, parseMap } from './outline-map.ts';
import type { MapView } from './outline-map.ts';
import { parseVolume, planBatches } from './outline-plan.ts';
import { outlineMessages, promptInputs, requiredText } from './outline-prompt.ts';
import { outlineRunFiles } from './outline-run-files.ts';
import { recoverJsonResult } from './recovery.ts';
import { checkModels, slug } from './selection.ts';
import { atomicWrite, exists, hasCode, lockConflict, readJson, withLock } from './storage.ts';
import { isRecord } from './types.ts';
import type { Entry, Message, ModelCaller } from './types.ts';

type Options={projectRoot:string;book:string;source:string;volume:number;models:ModelCaller[];chapters?:string;batch?:number;force?:boolean;signal?:AbortSignal};
type Selection={ref:string;chapters:Card[];written:boolean;source_created_at:string;replaces:Record<string,string>};
type Gate=(value:unknown)=>ReturnType<typeof validateCards>;
async function readIdentity(path:string,started:boolean){
  const id=await readJson(path).catch(e=>{
    if(hasCode(e,'ENOENT'))throw Error(started?'源书正在重新编译（source.json 暂缺），已停止本批':'缺少 source.json，请先跑 compile');throw e;
  });
  if(!isRecord(id)||typeof id.input_sha256!=='string'||!id.input_sha256||typeof id.created_at!=='string'||!id.created_at)throw Error('源书 source.json 无效，请先跑 compile');
  return {sha:id.input_sha256,created:id.created_at};
}
async function safeMap(project:string,path:string){
  // Check the parent independently: an outside directory may contain a link
  // pointing back inside. Never replace through an unverified parent.
  let target='';for(const p of [dirname(path),path]){
    target=await realpath(p).catch(e=>{if(hasCode(e,'ENOENT'))throw Error(`书不存在或未建基础设定：${p}`);throw e;});
    const r=relative(project,target);if(r==='..'||r.startsWith('..'+sep)||isAbsolute(r))throw Error(`卷纲真实路径不在项目内：${p}`);
  }
  return target;
}
async function pending(path:string,created:string,gate:Gate):Promise<Selection|undefined>{
  const saved=await readJson(path).catch(e=>{if(hasCode(e,'ENOENT')||e instanceof SyntaxError)return undefined;throw e;});
  if(!isRecord(saved)||saved.written!==false||saved.source_created_at!==created||typeof saved.ref!=='string'||!saved.ref||!isRecord(saved.replaces))return;
  const checked=gate(saved);if(!checked.chapters)return;
  if(checked.warnings.length)throw Error(`选稿的源章对应或卷纲区段已变更：${checked.warnings.join('；')}；请检查 ${path}`);
  const replaces:Record<string,string>={};
  for(const [n,hash] of Object.entries(saved.replaces)){
    if(!checked.chapters.some(c=>String(c.chapter)===n)||typeof hash!=='string'||!/^sha256:[\da-f]{64}$/.test(hash))throw Error(`选稿指纹无效：${path}`);
    replaces[n]=hash;
  }
  return {ref:saved.ref,source_created_at:created,written:false,chapters:checked.chapters,replaces};
}
async function select(files:ReturnType<typeof outlineRunFiles>,opts:Options,dir:string,log:string,batch:string,count:number,messages:Message[],gate:Gate,assertGeneration:()=>Promise<void>,beforeCall:()=>Promise<string>) {
  await assertGeneration();opts.signal?.throwIfAborted();
  await files.reset(dir);
  for(const model of opts.models){
    await beforeCall();await assertGeneration();opts.signal?.throwIfAborted();
    const base=join(dir,slug(model.ref)),start=performance.now();
    let reply:Awaited<ReturnType<ModelCaller['call']>>|undefined,details:string[]=[],warnings:string[]=[],chapters:Card[]|undefined;
    let failure:string|null='call_error';
    try{reply=await model.call(messages,{temperature:.7,maxTokens:4000+1200*count,signal:opts.signal});}
    catch(e){details=[(e instanceof ReportableCallError?e:new ReportableCallError(e)).summary()];}
    const seconds=(performance.now()-start)/1000;
    await assertGeneration();
    if(reply){
      await files.text(base+'.raw.txt',reply.text);
      const {value,truncated}=recoverJsonResult(reply.text);
      if(value===undefined){failure='json_unrecoverable';details=['无法修复 JSON'];}
      else{await files.json(base+'.json',value);
        if(truncated||reply.truncated){failure='truncated';details=['回复 JSON 被截断'];}
        else ({chapters,failure,details,warnings}=gate(value));}
    }
    const common={ref:model.ref,seconds,ok:failure===null,failure};
    await files.json(base+'.report.json',{...common,details,warnings,score:chapters?.length??0,usage:reply?.usage});
    await files.append(log,{ts:new Date().toISOString(),book:opts.book,volume:opts.volume,batch,...common});
    opts.signal?.throwIfAborted();
    if(chapters)return {ref:model.ref,chapters};
  }
  throw Error(`第 ${batch} 章所有模型均未通过；见 ${dir}/*.report.json`);
}

// Check the WHOLE batch before constructing any splice. A pending selection
// is a compare-and-swap, not permission to overwrite the current Truth File.
function reconcile(text:string,view:MapView,volume:number,s:Selection,path:string){
  const changes:Card[]=[];
  for(const card of s.chapters){
    const n=card.chapter,beat=view.owner(n)?.title??'Unsectioned';
    if(beat!==card.beat)throw Error(`第 ${n} 章卷纲区段变更：「${card.beat}」→「${beat}」`);
    const old=view.cards.get(n);
    if(old?.raw===renderCard(card)&&(view.inPlace(old)||fingerprint(old)!==s.replaces[n]))continue;
    if((old?fingerprint(old):undefined)!==s.replaces[n])throw Error(`第 ${n} 章生成卡冲突，未写回本批；请用 --force 重新生成或删除 ${path}`);
    changes.push(card);
  }
  return changes.length?mergeCards(text,volume,changes,view):text;
}
export async function outline(opts:Options):Promise<string>{
  checkId(opts.book);checkId(opts.source);checkModels(opts.models);opts.signal?.throwIfAborted();
  if(!Number.isSafeInteger(opts.volume)||opts.volume<=0)throw Error('--volume 须为正整数');
  const root=resolve(opts.projectRoot),project=await realpath(root),sourceDir=join(project,'.inkos/remaster',opts.source);
  const out=join(sourceDir,'outline'),story=join(root,'works',opts.book,'source/story'),map=join(story,'outline/volume_map.md');
  const files=outlineRunFiles(project),locks=join(project,'.inkos/remaster-locks');
  const lock=await files.checked(join(locks,'outline',`${opts.book}.lock`));
  const identity=(started:boolean)=>files.checked(join(sourceDir,'source.json')).then(path=>readIdentity(path,started));
  await files.checked(lock);
  if(await exists(lock))return lockConflict(lock);
  const initial=await identity(false);
  const assertGeneration=async()=>{
    const now=await identity(true);
    if(initial.sha!==now.sha||initial.created!==now.created)throw Error('源书已重新编译，已停止本批；请按新代次续跑');
  };
  const beforeCommit=async()=>{await assertGeneration();opts.signal?.throwIfAborted();};
  await requiredText(join(story,'../book.json'),'书不存在');
  const readMap=async()=>readFile(await safeMap(project,map),'utf8');
  parseMap(await readMap(),opts.volume);
  const data:unknown=JSON.parse(await requiredText(await files.checked(join(sourceDir,'ledger.json')),'缺少账本，请先跑 compile'));
  if(!isRecord(data)||!Array.isArray(data.chapter_ledger))throw Error('源书账本无效，请先跑 compile');
  const ledger=new Map<string,Entry>(data.chapter_ledger.map(row=>[row.chapter_id,row]));
  const v=parseVolume(await requiredText(join(root,'works',opts.source,'source/adaptation-plan.md'),'请先在 Studio 对话里完成改编方案'),opts.volume,new Set(ledger.keys()));
  await files.checked(join(sourceDir,'forbidden-names.json'));
  const batches=planBatches(v,opts.chapters,opts.batch??10),names=await loadNames(sourceDir),match=nameMatcher(names),input=await promptInputs(story);
  return withLock(lock,async()=>{
    for(const numbers of batches){
      await assertGeneration();opts.signal?.throwIfAborted();
      const view=parseMap(await readMap(),opts.volume),batch=`${numbers[0]}-${numbers.at(-1)}`,dir=join(out,opts.book,`v${opts.volume}`,batch),path=join(dir,'selected.json');
      const log=join(out,'runs.jsonl');await files.checked(log);
      const selectedPath=await files.checked(path);
      const gate:Gate=value=>validateCards(value,numbers,v,view,match);
      let selection=opts.force?undefined:await pending(selectedPath,initial.created,value=>validateCards(value,numbers,v,view,match,true));
      if(!selection){
        if(!opts.force&&numbers.every(n=>view.cards.has(n)))continue;
        const messages=outlineMessages(input,v,numbers,view,ledger,names);
        const candidate=await select(files,opts,dir,log,batch,numbers.length,messages,gate,assertGeneration,()=>safeMap(project,map));
        const replaces:Record<string,string>={};
        for(const n of numbers){const old=view.cards.get(n);if(old)replaces[n]=fingerprint(old);}
        selection={...candidate,source_created_at:initial.created,written:false,replaces};
        await beforeCommit();await files.json(path,selection,beforeCommit);
      }
      const selected=selection;
      const guardSelection=async()=>{await files.checked(path);await beforeCommit();};
      const commit=async()=>{
        await guardSelection();
        const target=await safeMap(project,map),text=await readFile(target,'utf8');
        const result=reconcile(text,parseMap(text,opts.volume),opts.volume,selected,path);
        if(result!==text){
          const guard=async()=>{
            if(await safeMap(project,map)!==target)throw Error('卷纲路径已变更，未写回');
            await guardSelection();
          };
          await guard();await atomicWrite(target,result,guard);
        }
      };
      await withCoreBookLock(root,opts.book,async()=>{
        // Acquire only after Studio's book lock: never block compile during
        // inference or book-lock retries. O_EXCL closes the generation check /
        // map rename window. No retries against an active source compiler.
        const sourceLock=join(await files.checked(locks),opts.source+'.lock');
        if(sourceLock===lock)return commit(); // same exclusive name already held
        await withLock(sourceLock,commit,()=>{throw Error(`源书正在编译，已停止本批：${sourceLock}`);});
      },opts.signal);
      await beforeCommit();await files.json(path,{...selected,written:true},beforeCommit);
    }
    return map;
  });
}
