import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rename, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compile } from '../src/compile.ts';
import { extensionApi } from '../src/studio-api.ts';
import { StudioJobs } from '../src/studio-jobs.ts';
import { opts, project } from './fixtures.ts';

const apiUrl='http://localhost/ext/remaster/api/';

test('a final-sigma disk lock is the same ID as the job key, before any input write',()=>project(async root=>{
  const jobs=new StudioJobs(root),api=extensionApi(root,jobs);
  const locks=join(root,'.inkos/remaster-locks'),inputs=join(root,'.inkos/remaster-inputs');
  await mkdir(locks,{recursive:true});await mkdir(inputs);await writeFile(join(inputs,'ος.txt'),'保留旧输入');
  const lock=join(locks,'ΟΣ.lock');await writeFile(lock,JSON.stringify({pid:process.pid}));
  const form=new FormData();form.set('id','ος');form.set('models','s/m');form.set('force','true');form.set('file',new Blob(['新输入']),'source.txt');
  try{
    const res=await api(new Request(apiUrl+'compile',{method:'POST',body:form}));
    assert.equal(res.status,409);
    assert.deepEqual(await readdir(inputs),['ος.txt']);assert.equal(await readFile(join(inputs,'ος.txt'),'utf8'),'保留旧输入');
    assert.equal(await jobs.lockPath('compile','ος'),lock); // even if the filesystem itself aliases both spellings
    assert.deepEqual(jobs.compileIds(),[]);
  }finally{await jobs.shutdown();}
}));

test('outline logs use exact ID spelling; a case variant never reads or overwrites the other log',()=>project(async root=>{
  const jobs=new StudioJobs(root),api=extensionApi(root,jobs),dir=join(root,'.inkos/remaster-logs/outline');
  const read=(id:string)=>api(new Request(apiUrl+'outline/'+id)).then(async r=>{assert.equal(r.status,200);return r.json();});
  const launch=(id:string)=>api(new Request(apiUrl+'outline',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({book:id,source:'a',volume:1,models:['s/m']})}));
  const old='first book\n# exit 0';await mkdir(dir,{recursive:true});await writeFile(join(dir,'Demo.log'),old);
  // This is a capability of the test volume, not a choice made by the server.
  const aliases=await stat(join(dir,'demo.log')).then(()=>true,(e:NodeJS.ErrnoException)=>{if(e.code==='ENOENT')return false;throw e;});
  try{
    assert.deepEqual(await read('Demo'),{running:false,exit:0,log:old});
    assert.deepEqual(await read('demo'),{running:false,exit:null,log:''});
    const second=await launch('demo');assert.equal(second.status,aliases?409:202);
  }finally{await jobs.shutdown();}
  assert.equal(await readFile(join(dir,'Demo.log'),'utf8'),old);
  const lower=await read('demo');
  if(aliases){assert.deepEqual(await readdir(dir),['Demo.log']);assert.deepEqual(lower,{running:false,exit:null,log:''});}
  else{assert.deepEqual((await readdir(dir)).sort(),['Demo.log','demo.log']);assert.match(lower.log,/--book=demo(?: |\n)/);assert.notEqual(lower.exit,null);}
}));

test('an IR published by CLI resume supersedes a strictly older panel failure, only at the done stage',()=>project(async root=>{
  const ir=await compile(opts(root)),jobs=new StudioJobs(root),api=extensionApi(root,jobs);
  const dir=join(root,'.inkos/remaster-logs/compile'),log=join(dir,'a.log'),footer='# exit 1\n';
  await mkdir(dir,{recursive:true});await writeFile(log,footer);
  const detail=async()=>(await api(new Request(apiUrl+'sources/a'))).json();
  const list=async()=>(await (await api(new Request(apiUrl+'sources'))).json()).sources;
  const t=1_600_000_000;await utimes(ir,t,t);await utimes(log,t,t);
  assert.equal((await detail()).status,'failed'); // equality is not evidence of a later success
  await rename(ir,ir+'.old');assert.equal((await detail()).stage,'work');
  await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../bin/remaster.ts',import.meta.url)),'compile','--project',root,'--input',join(root,'book.txt'),'--id','a','--models','svc/m'],{cwd:root});
  assert.ok((await stat(ir)).mtimeMs>(await stat(log)).mtimeMs);
  const recovered=await detail();assert.equal(recovered.stage,'done');assert.equal(recovered.status,'done');assert.equal(recovered.log,'# exit 1');assert.equal((await list())[0].status,'done');
  const ledger=join(root,'.inkos/remaster/a/ledger.json');await rename(ledger,ledger+'.old');
  const incomplete=await detail();assert.equal(incomplete.stage,'ledger');assert.equal(incomplete.status,'failed');
}));
