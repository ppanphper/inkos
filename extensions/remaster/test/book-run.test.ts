import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compile } from '../src/compile.ts';
import { core } from '../src/inkos.ts';
import { opts, json, project, requested, run } from './fixtures.ts';
import { characters, story } from './layer-fixtures.ts';
import type { ModelCaller } from '../src/types.ts';
const downstream=['forbidden-names.json','story.json','characters.json'];
test('book layers use ordered single-pass fallback even in ensemble; resume story alone',async()=>project(async root=>{
  const calls:string[]=[];let valid=false;
  const models:ModelCaller[]=['a','b'].map(name=>({ref:'s/'+name,async call(messages,o){
    const prompt=messages[1].content;if(o.temperature===.7){const p=requested(prompt);p.chapter_ledger[0].zhanggang+='{SOURCE_TEXT}';return {text:JSON.stringify(p)};}
    assert.equal(o.temperature,.3);assert.match(prompt,/\{SOURCE_TEXT\}/);
    if(o.maxTokens===24000){calls.push('c'+name);assert.match(prompt,/"pov_scenes": 1/);return {text:JSON.stringify(name==='a'?{reveal_schedule:[null]}:{character_layer:characters()})};}
    assert.equal(o.maxTokens,16000);assert.match(prompt,/（暂无三分类，可跳过）/);assert.match(prompt,/key：藏匿之处/);calls.push('s'+name);return {text:JSON.stringify(valid?story():{...story(),logline:'Someone else found this place'})};
  }}));
  await assert.rejects(compile({...opts(root,models),ensemble:true}),/story/);assert.deepEqual(calls,['ca','cb','sa','sb']);
  assert.equal((await json(run(root,'layers/characters/s__a.report.json'))).failure,'partial_schema');assert.equal((await json(run(root,'layers/story/s__b.report.json'))).failure,'language');
  assert.ok(existsSync(run(root,'characters.json')));assert.ok(existsSync(run(root,'ledger.json')));assert.ok(!existsSync(run(root,'forbidden-names.json')));
  valid=true;await compile(opts(root,models));assert.deepEqual(calls,['ca','cb','sa','sb','sa']);const report=await json(run(root,'layers/story/s__a.report.json'));assert.equal(report.ok,true);assert.ok(report.warnings.length);
  await writeFile(run(root,'characters.json'),'null');await compile(opts(root,models));assert.deepEqual(calls,['ca','cb','sa','sb','sa','ca','cb','sa']);
}));
test('invalidate from leaves inward before deleting or replacing ledger; cancellation releases lock',async()=>project(async root=>{
  await compile(opts(root));await rm(run(root,'blocks/B001/selected.json'));
  const observed:string[][]=[];const fail:ModelCaller={ref:'s/m',async call(){observed.push(['ledger.json',...downstream].filter(p=>existsSync(run(root,p))));throw Error('test failure');}};
  await assert.rejects(compile(opts(root,[fail])));assert.deepEqual(observed,[[],[]]);assert.ok(['ledger.json',...downstream].every(p=>!existsSync(run(root,p))));
  await compile(opts(root));await writeFile(run(root,'ledger.json'),'{}');const ac=new AbortController();
  const abort:ModelCaller={ref:'s/m',async call(_msgs,o){assert.equal(o.maxTokens,24000);assert.ok(existsSync(run(root,'ledger.json')));assert.ok(downstream.every(p=>!existsSync(run(root,p))));ac.abort(Error('取消'));throw ac.signal.reason;}};
  await assert.rejects(compile({...opts(root,[abort]),signal:ac.signal}),/取消/);const lock=join(root,'.inkos/remaster-locks/a.lock');assert.ok(!existsSync(lock));
  await writeFile(lock,'{}');await assert.rejects(compile(opts(root)),/手动删除/);await rm(lock);const calls:number[]=[];
  await compile(opts(root,[{ref:'s/m',async call(_msgs,o){calls.push(o.maxTokens);return {text:JSON.stringify(o.maxTokens===24000?characters():story())};}}]));assert.deepEqual(calls,[24000,16000]);
}));
for(const target of ['books/a/book.json','works/a/work.json'])test(`conflict at ${target} aborts force before backup and calls; recheck under lock`,async()=>project(async root=>{
  const file=join(root,target),metadata=JSON.stringify({profileId:'novel'});await mkdir(join(file,'..'),{recursive:true});
  const models:ModelCaller[]=[{ref:'s/m',async call(messages,o){if(o.temperature===.7)return {text:JSON.stringify(requested(messages[1].content))};if(o.maxTokens===24000)return {text:JSON.stringify(characters())};await writeFile(file,metadata);return {text:JSON.stringify(story())};}}];
  await assert.rejects(compile(opts(root,models)));assert.equal(await readFile(file,'utf8'),metadata);
  const {StateManager}=await core();await (await new StateManager(root).acquireBookLock('a'))();
  let calls=0;await assert.rejects(compile({...opts(root,[{ref:'s/m',async call(){calls++;throw Error();}}]),force:true}));assert.equal(calls,0);assert.deepEqual(await readdir(join(root,'.inkos/remaster')),['a']);assert.equal(await readFile(file,'utf8'),metadata);
}));
test('registration preserves Studio edits, title and history under force; releases lock on sync error',async()=>project(async root=>{
  const {loadWorkManifest,saveWorkManifest,syncWorkSourceArtifacts,StateManager}=await core();const md=await compile(opts(root));const m=await loadWorkManifest(root,'a');m.title='我的拆书笔记';await saveWorkManifest(root,m);
  const path='source/recommendation.md',relativePath=join('works/a',path);await syncWorkSourceArtifacts({projectRoot:root,workId:'a',accept:true,writes:[{relativePath,content:'我的方案'}]});const rec=(await loadWorkManifest(root,'a')).artifacts.find(a=>a.revisions.some(r=>r.path===path));assert.ok(rec);
  await compile({...opts(root),lang:'en',force:true});const after=await loadWorkManifest(root,'a');assert.equal(after.createdAt,m.createdAt);assert.equal(after.title,m.title);assert.equal(after.language,'en');assert.equal(await readFile(join(root,relativePath),'utf8'),'我的方案');assert.deepEqual(after.artifacts.find(a=>a.id===rec.id),rec);
  // Force core's snapshot commit (not preflight) to encounter ENOTDIR.
  const revisions=join(root,'works/a/revisions');await rename(revisions,revisions+'.saved');await writeFile(revisions,'not a directory');
  await writeFile(join(md,'../extra.md'),'new artifact');await assert.rejects(compile({...opts(root),lang:'en'}));await (await new StateManager(root).acquireBookLock('a'))();
}));

test('schema-defaulted optional fields do not force a valid cached layer to call a model',async()=>project(async root=>{
  await compile(opts(root));
  const path=run(root,'characters.json'),c=await json(path);delete c.characters[0].obligatory_scenes;await writeFile(path,JSON.stringify(c));
  const calls:number[]=[];await compile(opts(root,[{ref:'s/m',async call(_m,o){calls.push(o.maxTokens);throw Error();}}]));assert.deepEqual(calls,[]);
}));

test('SIGKILL after ledger replacement leaves only the compile lock; manual unlock resumes both layers',async()=>project(async root=>{
  await compile(opts(root));
  await writeFile(run(root,'ledger.json'),'{}'); // selected blocks remain resumable
  const cli=fileURLToPath(new URL('../bin/remaster.ts',import.meta.url));
  let entered!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve;});
  const server=createServer(async(req,_res)=>{
    const chunks=[];for await(const chunk of req) chunks.push(chunk);
    const {messages}=JSON.parse(Buffer.concat(chunks).toString());
    if(messages[1].content.startsWith('# 任务 · 人物层')) entered();
    // Hold the response until the parent kills the compiler at this boundary.
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const addr=server.address();assert.ok(addr && typeof addr!=='string');
  await writeFile(join(root,'inkos.json'),JSON.stringify({llm:{services:[{service:'custom',name:'local',baseUrl:`http://127.0.0.1:${addr.port}/v1`,apiFormat:'chat',stream:false}]}}));
  const child=spawn(process.execPath,[cli,'compile','--project',root,'--id','a','--input',join(root,'book.txt'),'--models','local/test'],{stdio:'ignore',timeout:15000,killSignal:'SIGKILL'});
  const exit=once(child,'exit');
  try {
    await Promise.race([started,exit.then(()=>{throw Error('CLI exited before the character request');})]);
    assert.equal((await json(run(root,'ledger.json'))).chapter_count,1);
    child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
    assert.ok(downstream.every(p=>!existsSync(run(root,p))));
    const lock=join(root,'.inkos/remaster-locks/a.lock');assert.equal((await json(lock)).pid,child.pid);
    await assert.rejects(compile(opts(root)),/仍在运行=否.*手动删除/);await rm(lock);
    const calls:number[]=[];await compile(opts(root,[{ref:'s/m',async call(_m,o){calls.push(o.maxTokens);return {text:JSON.stringify(o.maxTokens===24000?characters():story())};}}]));assert.deepEqual(calls,[24000,16000]);
  } finally {
    if(child.exitCode===null && child.signalCode===null) {child.kill('SIGKILL');await exit;}
    server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
}));
