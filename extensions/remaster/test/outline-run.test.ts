import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { outline } from '../src/outline.ts';
import { compile } from '../src/compile.ts';
import { book, json, opts, run, snapshot } from './fixtures.ts';
import { batchDir,card,map,mapFile,model,opt,outlineProject,planFile,reply,story,table } from './outline-fixtures.ts';
const text=(p:string)=>readFile(p,'utf8');

test('serial batch fallback, prompt context, artifacts, zero-call completed batches and recovery',async()=>outlineProject(async root=>{
  const prompts:string[]=[];let secondFails=true;
  const bad=model(async(m)=>({text:JSON.stringify({chapters:[{...card(1),anchors:['before oldNAME','x']},card(2)]})}),'svc/bad');
  const good=model(async(m,o)=>{const prompt=m[1].content;prompts.push(prompt);
    assert.equal(m[0].content,await readFile(new URL('../prompts/outline/system.md',import.meta.url),'utf8'));assert.equal(o.maxTokens,6400);assert.equal(o.temperature,.7);
    if(prompt.includes('第 1 到第 2'))return {text:'```json\n'+reply(1,2).text+'\n```'};
    if(secondFails)throw Error('upstream-secret');return reply(3,4);
  });
  await symlink(join(story(root),'roles/z.md'),join(story(root),'roles/link.md'));
  const options=opt(root,[bad,good]),path=mapFile(root),dir=batchDir(root,'1-2');
  await assert.rejects(outline(options),/3-4/);assert.equal(prompts.length,2);
  const prompt=prompts[0];for(const word of ['Frame {FIRST}','#### sub/hero.md','🐈'.repeat(1500),'Keep  these bytes.','第 1 章 ← C001','冒雨出发C001','出门 | 阴 → 晴 | action | 反转','伏笔C002','OldName'])assert.ok(prompt.includes(word),word);
  for(const word of ['Standalone author section','🐈'.repeat(1501),'#### link.md','冒雨出发C003'])assert.ok(!prompt.includes(word),word);
  assert.ok(prompt.indexOf('#### sub/hero.md')<prompt.indexOf('#### z.md'));assert.ok(prompts[1].includes('### Chapter 2 · Ice'));
  const report=await json(join(dir,'svc__bad.report.json'));assert.equal(report.failure,'forbidden_name');assert.match(report.details.join(' '),/anchors.*OldName/);assert.ok(!('requested' in report||'valid_chapters' in report));
  assert.equal((await json(join(dir,'selected.json'))).written,true);assert.deepEqual((await json(join(dir,'selected.json'))).replaces,{});
  assert.ok(!(await text(join(batchDir(root,'3-4'),'svc__good.report.json'))).includes('upstream-secret'));
  const edited=(await text(path)).replace('### Chapter 1 · Ice','### Chapter 1 · Author');await writeFile(path,edited);await writeFile(join(batchDir(root,'3-4'),'obsolete.raw.txt'),'old');secondFails=false;
  await outline(options);assert.equal(prompts.length,3);assert.ok((await text(path)).includes('### Chapter 1 · Author'));assert.ok(!existsSync(join(batchDir(root,'3-4'),'obsolete.raw.txt')));
  const log=(await text(run(root,'outline/runs.jsonl'))).trim().split('\n').map(l=>JSON.parse(l));assert.equal(log.length,6);assert.deepEqual(log.map(l=>l.batch),['1-2','1-2','3-4','3-4','3-4','3-4']);
  await outline(options);assert.equal(prompts.length,3);
}));
test('bad volume table, overlap, slug collisions and external symlinks fail before calls and writes',async()=>outlineProject(async root=>{
  let calls=0;const options=opt(root,[model(async()=>{calls++;return reply(1,2);})]);
  for(const broken of [table.replace('| 1 |','| 3 |'),table.replace('C004','C020')]){await writeFile(planFile(root),broken);const before=await snapshot(root);await assert.rejects(outline(options),/Studio/);assert.deepEqual(await snapshot(root),before);}
  await writeFile(planFile(root),table);await writeFile(mapFile(root),map.replace('Chapter 3 · Bridge','Chapter 2 · Bridge'));const before=await snapshot(root);await assert.rejects(outline(options),e=>e instanceof Error&&['2','Ice','Bridge'].every(x=>e.message.includes(x)));assert.deepEqual(await snapshot(root),before);
  await writeFile(mapFile(root),map);await assert.rejects(outline({...options,models:[model(async()=>reply(1,2),'svc/x'),model(async()=>reply(1,2),'Svc/X')]}),/slug/);
  await outlineProject(async other=>{const file=mapFile(root),dir=join(story(root),'outline');await rm(file);await symlink(mapFile(other),file);await assert.rejects(outline(options),/项目/);await rm(dir,{recursive:true});await symlink(join(story(other),'outline'),dir);await assert.rejects(outline(options),/项目/);assert.equal(await text(mapFile(other)),map);});assert.equal(calls,0);
}));
for(const [name,changed] of [['overlap',map.replace('Chapter 3','Chapter 2')],['changed owner',map.replace('Ice','Snow')]])test(`locked write rejects ${name} during inference`,async()=>outlineProject(async root=>{
  await assert.rejects(outline(opt(root,[model(async()=>{await writeFile(mapFile(root),changed);return reply(1,2);})])),/区段/);
  assert.equal(await text(mapFile(root)),changed);assert.equal((await json(join(batchDir(root,'1-2'),'selected.json'))).written,false);
}));
test('crash after write: mark without touching map; conflict on author edits stops whole batch',async()=>outlineProject(async root=>{
  let calls=0;const options={...opt(root,[model(async()=>{calls++;return reply(1,2);})]),chapters:'1-2'};await outline(options);
  const path=mapFile(root),selected=join(batchDir(root,'1-2'),'selected.json'),pending={...await json(selected),written:false};await writeFile(selected,JSON.stringify(pending));const before=(await stat(path,{bigint:true})).ino;
  await outline(options);assert.equal((await stat(path,{bigint:true})).ino,before);assert.equal((await json(selected)).written,true);
  await writeFile(selected,JSON.stringify(pending));const edited=(await text(path)).replace('Rose','Edited');await writeFile(path,edited);await assert.rejects(outline(options),/冲突.*--force.*selected\.json/);assert.equal(await text(path),edited);assert.equal(calls,1);
}));
test('same-input compile --force between batches invalidates the live run and prevents stale pending replay',async()=>outlineProject(async root=>{
  await writeFile(join(root,'book.txt'),book(4));await compile({...opts(root),force:true});const initial=await json(run(root,'source.json'));
  let calls=0;const options=opt(root,[model(async()=>{if(++calls===1)return reply(1,2);await compile({...opts(root),force:true});return reply(3,4);})]);
  await assert.rejects(outline(options),/重新编译/);const current=await json(run(root,'source.json'));assert.equal(current.input_sha256,initial.input_sha256);assert.notEqual(current.created_at,initial.created_at);assert.ok(!existsSync(run(root,'outline')));assert.doesNotMatch(await text(mapFile(root)),/remaster:chapter 3/);
  const dir=batchDir(root,'3-4');await mkdir(dir,{recursive:true});await writeFile(join(dir,'selected.json'),JSON.stringify({ref:'old/model',chapters:[card(3,'Stale'),card(4,'Stale')],written:false,replaces:{},source_created_at:initial.created_at}));let fresh=0;
  await outline({...options,models:[model(async()=>{fresh++;return reply(3,4,'Fresh');})]});assert.equal(fresh,1);assert.doesNotMatch(await text(mapFile(root)),/Stale/);
}));
test('missing source.json while compile rebuilds is a generation change, not a fresh run',async()=>outlineProject(async root=>{
  const options=opt(root,[model(async()=>{await rename(run(root),run(root)+'.backup');await mkdir(run(root));return reply(1,2);})]);await assert.rejects(outline(options),/正在重新编译/);assert.equal(await text(mapFile(root)),map);assert.deepEqual(await snapshot(run(root)),{});
}));
test('refuse an outside link introduced during a rejected candidate before calling fallback',async()=>outlineProject(async root=>outlineProject(async outside=>{
  let calls=0;const options=opt(root,[model(async()=>{calls++;await rename(mapFile(root),mapFile(root)+'.old');await symlink(mapFile(outside),mapFile(root));return {text:'not json'};},'svc/invalid'),model(async()=>{calls++;return reply(1,2);})]);
  await assert.rejects(outline(options),/项目/);assert.equal(calls,1);assert.equal(await text(mapFile(outside)),map);
})));
test('abort during inference never starts fallback, writes a card or retains the outline lock',async()=>outlineProject(async root=>{
  const ac=new AbortController();let calls=0;const options=opt(root,[model(async(_m,o)=>{calls++;assert.equal(o.signal,ac.signal);ac.abort(Error('cancelled'));return reply(1,2);},'svc/first'),model(async()=>{calls++;return reply(1,2);})]);
  await assert.rejects(outline({...options,signal:ac.signal}),/cancelled/);assert.equal(calls,1);assert.equal(await text(mapFile(root)),map);assert.equal(existsSync(join(root,'.inkos/remaster-locks/outline/b.lock')),false);assert.equal(existsSync(join(batchDir(root,'1-2'),'selected.json')),false);
}));
