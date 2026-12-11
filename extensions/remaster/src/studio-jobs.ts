import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idKey } from './id.ts';
import { outlineRunFiles } from './outline-run-files.ts';
import { exists, hasCode } from './storage.ts';
import { diskEntry, sourceId, taskLogDir } from './studio-paths.ts';
import { HttpError } from './studio-http.ts';

const cli=['--disable-warning=ExperimentalWarning',fileURLToPath(new URL('../bin/remaster.ts',import.meta.url))];
type Kind='compile'|'outline';
type Plan={args:string[];finish?:(success:boolean)=>Promise<void>};
type Job={id:string;kind:Kind;startedAt:string;child?:ChildProcess;stopped:boolean;done:Promise<void>};
const key=(kind:Kind,id:string)=>`${kind}:${idKey(id)}`;
export class StudioJobs {
  readonly root:string;
  #jobs=new Map<string,Job>();
  #closing=false;
  // Short read-only checks have no task keys or logs. Keep only a shutdown
  // barrier so the CLI cannot exit while an unlogged check is still alive.
  #checks=new Set<Promise<void>>();
  #shutdown=new AbortController();
  constructor(root:string){this.root=root;}
  active(kind:Kind,id:string){return this.#jobs.has(key(kind,id));}
  compileIds(){return [...this.#jobs.values()].filter(job=>job.kind==='compile').map(job=>job.id);}
  async lockPath(kind:Kind,id:string){
    const path=join(this.root,'.inkos/remaster-locks',kind==='outline'?'outline':'',id+'.lock');
    return outlineRunFiles(this.root).checked(await diskEntry(this.root,path,'.lock')??path);
  }
  logDir(kind:Kind){return taskLogDir(this.root,kind);}
  async logPath(kind:Kind,id:string,mode?:'write'):Promise<string>;
  async logPath(kind:Kind,id:string,mode:'read'):Promise<string|null>;
  async logPath(kind:Kind,id:string,mode:'read'|'write'='write'){
    const dir=await this.logDir(kind),name=id+'.log',path=join(dir,name);
    const st=await lstat(path).catch(e=>{if(hasCode(e,'ENOENT'))return null;throw e;});
    if(!st)return mode==='read'?null:path;
    // A successful lstat need not have found the exact directory entry on a
    // case-insensitive volume. Never adopt another book's differently cased log.
    if(!(await readdir(dir)).includes(name)){
      if(mode==='read')return null;
      throw new HttpError(409,'文件系统无法区分此日志名与已有日志，请核对作品 ID 的拼写');
    }
    if(!st.isFile()||st.nlink>1)throw Error('日志入口必须是独立的普通文件');
    return path;
  }
  accepting(){if(this.#closing)throw new HttpError(503,'服务正在关闭');}
  stop(id:string){const job=this.#jobs.get(key('compile',id)),child=job?.child;
    if(!job||!child||child.exitCode!==null||child.signalCode!==null||!child.kill('SIGTERM'))throw new HttpError(409,'本进程没有可停止的拆书子进程');
    job.stopped=true;
  }
  async captureNameCheck(book:string,source:string){
    this.accepting();
    const child=spawn(process.execPath,[...cli,'check-names','--project','.','--book='+book,'--source='+source,'--json'],{
      cwd:this.root,stdio:['ignore','pipe','pipe'],signal:this.#shutdown.signal,
    });
    let stderr='',failure:Error|undefined;const stdout:Buffer[]=[];
    child.stderr.setEncoding('utf8').on('data',s=>{stderr=(stderr+s).slice(-4096);});
    child.stdout.on('data',s=>stdout.push(s));
    child.once('error',e=>{failure=e;});
    const closed=new Promise<void>(resolve=>child.once('close',()=>resolve()));
    this.#checks.add(closed);
    try{
      await closed;if(failure)throw failure;
      return {code:child.exitCode,stdout:Buffer.concat(stdout).toString('utf8'),stderr};
    }finally{this.#checks.delete(closed);}
  }
  async launch(kind:Kind,id:string,prepare:(id:string)=>Promise<Plan>){
    this.accepting();const k=key(kind,id);
    if(this.#jobs.has(k))throw new HttpError(409,'该任务已在运行');
    let release!:()=>void;
    const job:Job={id,kind,startedAt:new Date().toISOString(),stopped:false,done:new Promise(r=>release=r)};
    this.#jobs.set(k,job); // synchronous reservation, before the first filesystem operation
    let plan:Plan|undefined,fd:FileHandle|undefined;
    const finish=async(code:number|string)=>{
      try{
        try {await plan?.finish?.(code===0);}catch{code=1;await fd?.writeFile('\n恢复或清理输入失败，请检查项目文件权限。\n');}
        await fd?.writeFile(`\n# exit ${job.stopped?'stopped':code}\n`);
      }finally{try{await fd?.close();}finally{this.#jobs.delete(k);release();}}
    };
    try{
      if(await exists(await this.lockPath(kind,id)))throw new HttpError(409,'写者锁已存在，确认进程已退出后再处理');
      if(kind==='compile'){id=await sourceId(this.root,id);job.id=id;}
      const path=await this.logPath(kind,id); // reject links before touching inputs
      plan=await prepare(id);this.accepting();
      await mkdir(await this.logDir(kind),{recursive:true});
      const args=[kind,'--project','.',...plan.args];
      const tmp=join(dirname(path),`.pending-${randomUUID()}`);
      fd=await open(tmp,constants.O_CREAT|constants.O_EXCL|constants.O_APPEND|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
      try{
        await fd.writeFile(`# ${job.startedAt} ${args.join(' ')}\n`);
        if(await this.logPath(kind,id)!==path)throw Error('日志目录已变更');
        await rename(tmp,path); // replace the entry, never truncate an aliased inode
      }finally{await rm(tmp,{force:true});}
      this.accepting();
      const child=spawn(process.execPath,[...cli,...args],{cwd:this.root,stdio:['ignore',fd.fd,fd.fd]});job.child=child;
      child.once('error',()=>{/* spawn failures also emit close with a nonzero code */});
      child.once('close',(code,signal)=>{void finish(signal??code??1).catch(()=>console.error('任务退出日志写入失败'));});
      return id;
    }catch(e){await finish(1);throw e;}
  }
  async shutdown(){
    this.#closing=true;this.#shutdown.abort();
    const jobs=[...this.#jobs.values()];
    for(const job of jobs){const c=job.child;if(c&&c.exitCode===null&&c.signalCode===null&&c.kill('SIGTERM'))job.stopped=true;}
    let timer:NodeJS.Timeout|undefined;
    try{await Promise.race([Promise.all([...jobs.map(j=>j.done),...this.#checks]),new Promise<void>(r=>{timer=setTimeout(r,5000);})]);}
    finally{clearTimeout(timer);}
  }
}
