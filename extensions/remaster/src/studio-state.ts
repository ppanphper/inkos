import { constants } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { diskEntry } from './studio-paths.ts';
import { checkId, idKey } from './id.ts';
import { outlineRunFiles } from './outline-run-files.ts';
import { exists, hasCode, lockOwner, readJson } from './storage.ts';
import { isRecord } from './types.ts';
import type { StudioJobs } from './studio-jobs.ts';

type Exit=number|string|null;
export function deriveState(f:{ledger:boolean;characters:boolean;story:boolean;ir:boolean;active:boolean;lock:boolean;live:boolean;exit:Exit;irNewerThanLog?:boolean}) {
  const stage=!f.ledger?'ledger':!f.characters||!f.story?'layers':!f.ir?'work':'done';
  const superseded=stage==='done'&&f.irNewerThanLog;
  const status=f.active||f.live?'running':f.lock?'locked':f.exit==='stopped'?'stopped':f.exit!==null&&f.exit!==0&&!superseded?'failed':stage==='done'?'done':'stopped';
  return {stage,status};
}
// Read the exit footer and timestamp from the same opened file: a new run
// publishes a new inode and must not lend its timestamp to the old footer.
async function logSnapshot(path:string|null,count:number) {
  const missing={text:'',mtimeNs:null};
  if(path===null)return missing;
  const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW).catch(e=>{if(hasCode(e,'ENOENT'))return null;throw e;});if(!fd)return missing;
  try{
    const info=await fd.stat({bigint:true});if(!info.isFile()||info.nlink>1)throw Error('不能读取链接或非普通日志文件');
    const chunks:Buffer[]=[];let lines=0,pos=Number(info.size);
    while(pos>0&&lines<=count){const n=Math.min(pos,8192);pos-=n;
      const buf=Buffer.alloc(n);const {bytesRead}=await fd.read(buf,0,n,pos);const bytes=buf.subarray(0,bytesRead);chunks.push(bytes);
      for(const byte of bytes)if(byte===10)lines++;
    }
    const text=Buffer.concat(chunks.reverse()).toString('utf8').replace(/\r?\n$/,'').split(/\r?\n/).slice(-count).join('\n');
    return {text,mtimeNs:info.mtimeNs};
  }finally{await fd.close();}
}
export async function logTail(path:string|null,count=200) {
  return (await logSnapshot(path,count)).text;
}
export function logExit(text:string):Exit {
  const token=/^# exit (-?\d+|stopped|SIG[A-Z0-9]+)$/.exec(text.split('\n').at(-1)??'')?.[1];
  return !token?null:/^-?\d+$/.test(token)?Number(token):token;
}
export async function entries(dir:string){return readdir(dir,{withFileTypes:true}).catch(e=>{if(hasCode(e,'ENOENT'))return [];throw e;});}
export async function record(path:string){
  const v=await readJson(path).catch(e=>{if(hasCode(e,'ENOENT'))return null;throw e;});return isRecord(v)?v:null;
}
export function sourceReader(root:string,jobs:StudioJobs) {
  const ink=join(root,'.inkos'),{checked}=outlineRunFiles(root);
  async function ids(){const map=new Map<string,string>();
    const add=(s:string)=>{try{checkId(s);map.set(idKey(s),s);}catch{/* not a source */}};
    for(const [dir,suffix] of [['remaster-locks','.lock'],['remaster-logs/compile','.log'],['remaster','']] as const){
      const parent=dir==='remaster-logs/compile'?await jobs.logDir('compile'):await checked(join(ink,dir));
      for(const e of await entries(parent)){
        if(suffix?e.isFile()&&e.name.toLowerCase().endsWith(suffix):e.isDirectory())add(suffix?e.name.slice(0,-suffix.length):e.name);
      }
    }
    for(const id of jobs.compileIds())add(id);
    return [...map.values()].sort();
  }
  async function read(id:string,detail:boolean){
    const activeAtStart=jobs.active('compile',id);
    const dir=join(ink,'remaster',id),work=join(root,'works',id),has=async(p:string)=>exists(await checked(p));
    const warnings:string[]=[];
    // Only the status projection is tolerant. In particular prepareInput must
    // still refuse a broken identity before replacing the saved manuscript.
    async function inspect(path:string){
      try{return await record(await checked(path));}
      catch(e){if(!(e instanceof SyntaxError))throw e;warnings.push(`${relative(dir,path)}：JSON 损坏`);return null;}
    }
    const meta=await inspect(join(dir,'source.json')),blocks=[];let covered=0;
    for(const entry of (await entries(await checked(join(dir,'blocks')))).sort((a,b)=>a.name.localeCompare(b.name))){
      if(!entry.isDirectory())continue;
      const block=join(dir,'blocks',entry.name),selected=await inspect(join(block,'selected.json'));
      if(Array.isArray(selected?.chapter_ledger))covered+=selected.chapter_ledger.length;
      if(!detail)continue;
      const reports=[],requested=new Set<string>();
      for(const r of (await entries(await checked(block))).sort((a,b)=>a.name.localeCompare(b.name))){
        if(!r.isFile()||!r.name.endsWith('.report.json'))continue;
        const before=warnings.length,report=await inspect(join(block,r.name));
        if(!report){if(warnings.length>before)reports.push({ref:r.name,round:r.name.endsWith('.r2.report.json')?2:1,ok:false,failure:'invalid_json',details:[warnings.at(-1)!]});continue;}
        if(Array.isArray(report.requested))for(const ch of report.requested)if(typeof ch==='string')requested.add(ch);
        reports.push({ref:report.ref,round:r.name.endsWith('.r2.report.json')?2:1,ok:report.ok===true,failure:report.failure??null,details:Array.isArray(report.details)?report.details.filter(s=>typeof s==='string'):[]});
      }
      const chapters=[...requested].sort((a,b)=>Number(a.slice(1))-Number(b.slice(1)));
      blocks.push({block_id:entry.name,chapter_range:selected?.chapter_range??(chapters.length?`${chapters[0]}-${chapters.at(-1)}`:null),selected:!!selected,reports});
    }
    const lock=await jobs.lockPath('compile',id),present=await exists(lock);
    const {text:log,mtimeNs}=await logSnapshot(await jobs.logPath('compile',id,'read'),detail?200:1);
    const ir=await stat(await checked(join(work,'source/source-ir.md')),{bigint:true}).catch(e=>{if(hasCode(e,'ENOENT'))return null;throw e;});
    const state=deriveState({ledger:await has(join(dir,'ledger.json')),characters:await has(join(dir,'characters.json')),story:await has(join(dir,'story.json')),ir:ir?.isFile()===true,irNewerThanLog:ir!==null&&mtimeNs!==null&&ir.mtimeNs>mtimeNs,active:activeAtStart||jobs.active('compile',id),lock:present,live:present&&(await lockOwner(lock)).alive===true,exit:logExit(log)});
    const input=await diskEntry(root,join(ink,'remaster-inputs',id+'.txt'),'.txt');
    const has_input=input?(await stat(await checked(input)).catch(e=>{if(hasCode(e,'ENOENT'))return null;throw e;}))?.isFile()===true:false;
    return {id,language:meta?.language??null,chapter_count:meta?.chapter_count??null,covered,...state,has_work:await has(join(work,'work.json')),has_input,...(detail?{blocks,log,...(warnings.length?{warnings}:{})}:{})};
  }
  return {ids,read};
}
