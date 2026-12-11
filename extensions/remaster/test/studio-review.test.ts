import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { link, mkdir, open, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { compile } from '../src/compile.ts';
import { extensionApi } from '../src/studio-api.ts';
import { StudioJobs } from '../src/studio-jobs.ts';
import { book, opts, project, requested } from './fixtures.ts';
import { layerReply } from './layer-fixtures.ts';

function harness(root:string){
  const jobs=new StudioJobs(root),api=extensionApi(root,jobs);
  const call=(path:string,init?:RequestInit)=>api(new Request('http://localhost/ext/remaster/api/'+path,init));
  const upload=(id:string,text:string,force=false)=>{const data=new FormData();data.set('id',id);data.set('models','local/test');data.set('file',new Blob([text]),'test.txt');if(force)data.set('force','true');return call('compile',{method:'POST',body:data});};
  async function finished(id:string){const end=Date.now()+15000;while(jobs.active('compile',id)){if(Date.now()>end)assert.fail('任务未结束');await sleep(20);}return (await call('sources/'+id)).json();}
  return {jobs,call,upload,finished};
}
test('a failed replacement reports failed with old work: parser rollback vs work registration failure',()=>project(async root=>{
  await compile(opts(root));const ink=join(root,'.inkos'),inputs=join(ink,'remaster-inputs');await mkdir(inputs);await writeFile(join(inputs,'a.txt'),book(1));
  const server=createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);const prompt=JSON.parse(Buffer.concat(chunks).toString()).messages[1].content;
    res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(layerReply(prompt)??requested(prompt))},finish_reason:'stop'}]}));});
  server.listen(0,'127.0.0.1');await once(server,'listening');const h=harness(root);
  try{
    const addr=server.address();assert.ok(addr&&typeof addr!=='string');await writeFile(join(root,'inkos.json'),JSON.stringify({llm:{services:[{service:'custom',name:'local',baseUrl:`http://127.0.0.1:${addr.port}/v1`,stream:false}]}}));
    for(const text of ['not chapters',book(3)]){
      if(text===book(3)){const revisions=join(root,'works/a/revisions');await rename(revisions,revisions+'.saved');await writeFile(revisions,'cannot commit');}
      assert.equal((await h.upload('A',text,true)).status,202);const d=await h.finished('a');
      assert.equal(d.id,'a');assert.equal(d.status,'failed');assert.equal(d.stage,'done');assert.equal(d.has_input,true);assert.equal(d.has_work,true);
      assert.doesNotMatch(d.log,/ExperimentalWarning/);assert.match(d.log,text==='not chapters'?/切章异常/:/ENOTDIR/);
      assert.equal(await readFile(join(inputs,'a.txt'),'utf8'),text==='not chapters'?book(1):text);
    }
  }finally{await h.jobs.shutdown();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
}));
test('isolated corrupt JSON: unaffected source remains visible; damaged block has diagnostics and no coverage',()=>project(async root=>{
  const ink=join(root,'.inkos'),dir=join(ink,'remaster/Broken'),block=join(dir,'blocks/B001');await mkdir(block,{recursive:true});
  for(const p of [join(dir,'source.json'),join(block,'selected.json'),join(block,'m.r2.report.json')])await writeFile(p,'{');
  const good=join(ink,'remaster/Good');await mkdir(good);await writeFile(join(good,'source.json'),'{"chapter_count":3}');
  const h=harness(root),list=await h.call('sources');assert.equal(list.status,200);assert.deepEqual((await list.json()).sources.map((s:{id:string;chapter_count:number|null})=>[s.id,s.chapter_count]),[['Broken',null],['Good',3]]);
  const d=await (await h.call('sources/broken')).json();assert.equal(d.has_input,false);assert.equal(d.covered,0);assert.equal(d.blocks[0].selected,false);assert.match(JSON.stringify(d),/损坏/);
  await project(async other=>{await symlink(other,join(good,'blocks'));assert.equal((await h.call('sources')).status,500);});
}));
test('on-disk locks and persisted source IDs are case insensitive without an in-memory job',()=>project(async root=>{
  const ink=join(root,'.inkos'),locks=join(ink,'remaster-locks'),h=harness(root);await mkdir(join(locks,'outline'),{recursive:true});
  for(const path of ['Source.lock','outline/MyBook.lock'])await writeFile(join(locks,path),JSON.stringify({pid:process.pid}));
  assert.equal((await h.upload('sOURCE','wrong')).status,409);assert.equal((await (await h.call('sources/SOURCE')).json()).status,'running');
  assert.equal((await (await h.call('outline/mybook')).json()).running,true);
  const folder=join(ink,'remaster-inputs');await mkdir(folder);await writeFile(join(folder,'Early.txt'),'old');assert.equal((await h.upload('EARLY','new')).status,409);
  const res=await h.upload('early','old');assert.equal(res.status,202);assert.equal((await res.json()).id,'Early');assert.equal((await h.finished('Early')).id,'Early');assert.deepEqual(await readdir(folder),['Early.txt']);
}));
test('task log entries do not follow symlinks or truncate other hard links',()=>project(async root=>{
  const h=harness(root),dir=join(root,'.inkos/remaster-logs/compile'),target=join(root,'book.txt');await mkdir(dir,{recursive:true});const original=await readFile(target,'utf8');
  const run=join(root,'.inkos/remaster/Demo');await mkdir(run,{recursive:true});await symlink(target,join(dir,'Demo.log'));
  assert.ok(!(await h.upload('Demo','not chapters')).ok);assert.ok(!(await h.call('sources/Demo')).ok);assert.equal(await readFile(target,'utf8'),original);
  await link(target,join(dir,'Other.log'));assert.ok(!(await h.upload('Other','not chapters')).ok);assert.equal(await readFile(target,'utf8'),original);
  const existing=join(dir,'Normal.log');await writeFile(existing,'old log');const old=await open(existing,'r');
  try{assert.equal((await h.upload('Normal','not chapters')).status,202);assert.equal((await h.finished('Normal')).status,'failed');
    assert.notEqual((await old.stat()).ino,(await stat(existing)).ino);assert.equal(await old.readFile('utf8'),'old log');
  }finally{await old.close();}
}));
test('signal footer wins over completed files',()=>project(async root=>{
  const h=harness(root);await compile(opts(root));const dir=join(root,'.inkos/remaster-logs/compile');await mkdir(dir,{recursive:true});for(const token of ['SIGKILL','-2']){await writeFile(join(dir,'a.log'),`# exit ${token}\n`);const d=await h.finished('a');assert.equal(d.stage,'done');assert.equal(d.status,'failed');assert.equal(d.has_input,false);}
}));
