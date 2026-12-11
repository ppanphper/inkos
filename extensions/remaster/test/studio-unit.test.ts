import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { project } from './fixtures.ts';
import { deriveState, logTail, sourceReader } from '../src/studio-state.ts';
import { multipart, staticFile } from '../src/studio-http.ts';
import { StudioJobs } from '../src/studio-jobs.ts';

test('stage follows the current run, while a stop preserves completed artifacts',()=>{
  const facts={ledger:true,characters:true,story:true,ir:true,active:false,lock:false,live:false,exit:0};
  assert.deepEqual(deriveState(facts),{stage:'done',status:'done'});
  assert.deepEqual(deriveState({...facts,exit:'stopped'}),{stage:'done',status:'stopped'});
  assert.deepEqual(deriveState({...facts,ledger:false,exit:1}),{stage:'ledger',status:'failed'});
  assert.deepEqual(deriveState({...facts,characters:false,lock:true}),{stage:'layers',status:'locked'});
  assert.deepEqual(deriveState({...facts,ir:false,lock:true,live:true}),{stage:'work',status:'running'});
});
test('tail returns the last 200 complete UTF-8 lines, including an unterminated last line',()=>project(async root=>{
  const lines=Array.from({length:260},(_,i)=>`${i}: ${'拆'.repeat(111)}`);
  for(const end of ['', '\n']){
    await writeFile(join(root,'log'),lines.join('\n')+end);
    assert.equal(await logTail(join(root,'log')),lines.slice(-200).join('\n'));
  }
}));
test('multipart interprets only literal true and treats an empty file control as absent',async()=>{
  const form=new FormData(); form.set('id','a');form.set('models','svc/a, svc/b');form.set('ensemble','on');form.set('force','true');form.set('file',new Blob([]),'');
  const data=await multipart(new Request('http://localhost',{method:'POST',body:form}));
  assert.deepEqual(data.models,['svc/a','svc/b']);assert.equal(data.file,undefined);assert.equal(data.ensemble,false);assert.equal(data.force,true);
});
test('static files must resolve inside their own root',()=>project(async root=>{
  const ui=join(root,'ui');await mkdir(ui);await writeFile(join(ui,'entry.js'),'ok');await symlink(join(root,'book.txt'),join(ui,'linked'));
  assert.equal(await staticFile(ui,'entry.js'),join(ui,'entry.js'));
  for(const path of ['../book.txt','..%2fbook.txt','%2e%2e/book.txt','%','linked'])assert.equal(await staticFile(ui,path),null);
}));
test('same-ID reservation covers asynchronous exit finalization, not only the live pid',()=>project(async root=>{
  const jobs=new StudioJobs(root);let release!:()=>void,entered!:()=>void;
  const wait=new Promise<void>(r=>release=r),finalizing=new Promise<void>(r=>entered=r);
  try{
    await jobs.launch('compile','Demo',async()=>({args:[],finish:async()=>{entered();await wait;}}));
    await finalizing;
    await assert.rejects(jobs.launch('compile','demo',async()=>({args:[]})),{status:409});
  }finally{release();await jobs.shutdown();}
  assert.match(await logTail(join(root,'.inkos/remaster-logs/compile/Demo.log')),/# exit 1$/);
}));


test('disk-only state: incomplete r2 reports supply a range, backups and outline locks are not sources',()=>project(async root=>{
  const ink=join(root,'.inkos'),dir=join(ink,'remaster','partial','blocks','B001');
  await mkdir(dir,{recursive:true});await mkdir(join(ink,'remaster','partial.bak-123'));
  await mkdir(join(ink,'remaster-locks/outline'),{recursive:true});await writeFile(join(ink,'remaster-locks/outline/book.lock'),JSON.stringify({pid:process.pid}));
  await writeFile(join(ink,'remaster-locks/partial.lock'),'{}');
  const report={ref:'service/model',ok:false,failure:'coverage',details:['缺章'],requested:['C010','C011','C012']};
  await writeFile(join(dir,'attempt.r2.report.json'),JSON.stringify(report));
  const reader=sourceReader(root,new StudioJobs(root));assert.deepEqual(await reader.ids(),['partial']);
  const d=await reader.read('partial',true);assert.equal(d.status,'locked');assert.equal(d.language,null);assert.equal(d.chapter_count,null);assert.equal(d.covered,0);
  assert.deepEqual(d.blocks,[{block_id:'B001',selected:false,chapter_range:'C010-C012',reports:[{ref:'service/model',ok:false,round:2,failure:'coverage',details:['缺章']}]}]);
}));
