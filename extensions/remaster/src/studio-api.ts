import { join } from 'node:path';
import { idKey } from './id.ts';
import { isRecord } from './types.ts';
import { exists, lockOwner, readJson } from './storage.ts';
import { outlineRunFiles } from './outline-run-files.ts';
import { compileFields, errorResponse, HttpError, id, jsonFields, models, multipart } from './studio-http.ts';
import { StudioJobs } from './studio-jobs.ts';
import { logExit, logTail, sourceReader } from './studio-state.ts';

import { sourceId } from './studio-paths.ts';
import { prepareInput } from './studio-input.ts';

type Input=Awaited<ReturnType<typeof multipart>>;
async function nameCheck(jobs:StudioJobs,book:string,source:string){
  const {code,stdout,stderr}=await jobs.captureNameCheck(book,source);
  if(code!==0){
    // JSON parse errors can quote arbitrary file contents. Only expose the known
    // CLI diagnostics and filesystem error code/path, never raw input snippets.
    const last=stderr.trimEnd().split('\n').at(-1)??'';
    const safe=last.startsWith('缺少 forbidden-names.json')||last.startsWith('禁用表不是字符串数组')?last:
      /^(?:ENOENT|ENOTDIR|EACCES|EPERM):/.test(last)?last.replaceAll(jobs.root,'.').replace(/'\/(?:[^']*)'/g,"'（项目外路径）'"):'无法读取专名或书稿文件';
    throw new HttpError(500,'专名检查失败：'+safe);
  }
  return JSON.parse(stdout);
}
export function extensionApi(root:string,jobs:StudioJobs){
  const {checked}=outlineRunFiles(root),sources=sourceReader(root,jobs);
  async function compile(input:Input){
    const id=await jobs.launch('compile',input.id,stored=>prepareInput(root,{...input,id:stored}));
    return Response.json({id},{status:202});
  }
  return async function api(req:Request){
    try{
      const url=new URL(req.url),parts=url.pathname.slice('/ext/remaster/api/'.length).split('/');
      const [route,rawId,action]=parts;const target=()=>{try{return id(decodeURIComponent(rawId));}catch{throw new HttpError(400,'无效的作品 ID');}};
      const get=req.method==='GET',post=req.method==='POST';
      if(route==='models'&&get&&parts.length===1){
        const cfg=await readJson(await checked(join(root,'inkos.json')));
        const services=isRecord(cfg)&&isRecord(cfg.llm)&&Array.isArray(cfg.llm.services)?cfg.llm.services:[];
        return Response.json({services:services.filter(s=>isRecord(s)&&s.service==='custom'&&typeof s.name==='string'&&s.name.trim()).map(s=>({name:s.name,models:Array.isArray(s.models)?s.models.filter((m:unknown)=>typeof m==='string'):[]}))});
      }
      if(route==='sources'&&get&&parts.length<=2){
        if(parts.length===1){const all=await sources.ids();return Response.json({sources:await Promise.all(all.map(s=>sources.read(s,false)))});}
        const name=target(),found=(await sources.ids()).find(s=>idKey(s)===idKey(name));if(!found)throw new HttpError(404,'未找到源书');
        return Response.json(await sources.read(found,true));
      }
      if(route==='compile'&&post&&parts.length===1){jobs.accepting();return await compile(await multipart(req));}
      if(route==='sources'&&post&&parts.length===3){
        const name=target();
        if(action==='stop'){jobs.stop(name);return Response.json({id:name},{status:202});}
        if(action==='resume'){jobs.accepting();return await compile({id:name,force:false,file:undefined,...compileFields(await jsonFields(req))});}
      }
      if(route==='outline'&&post&&parts.length===1){
        const f=await jsonFields(req),book=id(f.book),source=await sourceId(root,id(f.source)),refs=models(f.models);
        if(typeof f.volume!=='number'||!Number.isSafeInteger(f.volume)||f.volume<1)throw new HttpError(400,'卷号须为正整数');
        if(f.batch!==undefined&&(typeof f.batch!=='number'||!Number.isInteger(f.batch)||f.batch<1||f.batch>20))throw new HttpError(400,'每批须为 1 至 20 章');
        if(f.chapters!==undefined&&(typeof f.chapters!=='string'||!/^\d+(?:-\d+)?$/.test(f.chapters)))throw new HttpError(400,'章节范围应为章号或起章-止章');
        const args=['--book='+book,'--source='+source,'--volume='+f.volume,'--models='+refs.join(',')];
        if(f.chapters)args.push('--chapters='+f.chapters);if(f.batch)args.push('--batch='+f.batch);
        await jobs.launch('outline',book,async()=>({args}));return Response.json({book},{status:202});
      }
      if(route==='outline'&&get&&parts.length===2){
        const name=target(),lock=await jobs.lockPath('outline',name),running=jobs.active('outline',name)||await exists(lock)&&(await lockOwner(lock)).alive===true;
        const log=await logTail(await jobs.logPath('outline',name,'read'));return Response.json({running,exit:running?null:logExit(log),log});
      }
      if(route==='check-names'&&get&&parts.length===1){jobs.accepting();return Response.json(await nameCheck(jobs,id(url.searchParams.get('book')),await sourceId(root,id(url.searchParams.get('source')))));}
      throw new HttpError(404,'接口不存在');
    }catch(e){return errorResponse(e);}
  };
}
