import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { outline } from '../src/outline.ts';
import { renderCard } from '../src/outline-card.ts';
import { mergeCards } from '../src/outline-map.ts';
import { batchDir, card, map, mapFile, model, opt, outlineProject, reply } from './outline-fixtures.ts';
import { json, project, run, snapshot } from './fixtures.ts';
const read=(p:string)=>readFile(p,'utf8');

for(const target of ['outline','outline/b','outline/b/v1','outline/b/v1/1-2','outline/b/v1/1-2/selected.json','outline/runs.jsonl']) {
  test(`refuse external run path at ${target} without changing either project`,()=>outlineProject(root=>project(async other=>{
    const link=run(root,target),destination=target.endsWith('.json')||target.endsWith('.jsonl')?join(other,'book.txt'):other;
    await mkdir(dirname(link),{recursive:true});await symlink(destination,link);
    const before=await snapshot(other);let calls=0;
    await assert.rejects(outline({...opt(root,[model(async()=>{calls++;return reply(1,2);})]),chapters:'1-2'}),/项目/);
    assert.deepEqual(await snapshot(other),before);assert.equal(await read(mapFile(root)),map);assert.equal(calls,0);
  })));
}
test('re-check run directory after model returns, before writing diagnostics or selection',()=>outlineProject(root=>project(async other=>{
  const before=await snapshot(other),dir=batchDir(root,'1-2');
  await assert.rejects(outline({...opt(root,[model(async()=>{await rename(dir,dir+'.original');await symlink(other,dir);return reply(1,2);})]),chapters:'1-2'}),/项目/);
  assert.deepEqual(await snapshot(other),before);assert.equal(await read(mapFile(root)),map);
})));
const first='### Chapters 1–2 · Ice',second='### Chapters 3–4 · Rain';
function misfiled(n:number){return `## Volume 1\n${first}\nA\n${second}\nB\n${renderCard(card(n))}\nAuthor tail  \r\n`;}
test('an out-of-section old card cannot anchor an insertion for that section',()=>{
  assert.equal(mergeCards(misfiled(2),1,[card(1)]),misfiled(2).replace(second,renderCard(card(1))+'\n'+second));
});
test('force relocates even a byte-identical misplaced old card without moving the author tail',()=>outlineProject(async root=>{
  const original=misfiled(2);await writeFile(mapFile(root),original);
  await outline({...opt(root,[model(async()=>reply(2,2))]),chapters:'2',force:true});
  assert.equal(await read(mapFile(root)),original.replace(renderCard(card(2)),'').replace(second,renderCard(card(2))+'\n'+second));
}));
test('a forbidden name formed by rendering an array field causes whole-candidate fallback',()=>outlineProject(async root=>{
  await writeFile(run(root,'forbidden-names.json'),JSON.stringify(['Old Name']));const c={...card(1),plants:['Rain','old\r\nName']};
  await outline({...opt(root,[model(async()=>({text:JSON.stringify({chapters:[c]})}),'s/bad'),model(async()=>reply(1,1,'Good'))]),chapters:'1'});
  const r=await json(join(batchDir(root,'1-1'),'s__bad.report.json'));assert.equal(r.failure,'forbidden_name');assert.match(r.details.join(' '),/plants\[1\].*Old Name/);assert.match(await read(mapFile(root)),/Chapter 1 · Good/);
}));
test('compile lock blocks just the outline commit; after release the pending selection needs no new call',()=>outlineProject(async root=>{
  const lock=join(root,'.inkos/remaster-locks/a.lock');let calls=0;
  const options={...opt(root,[model(async()=>{calls++;await writeFile(lock,'live compile',{flag:'wx'});return reply(1,1);})]),chapters:'1'};
  await assert.rejects(outline(options),/源书正在.*编译/);assert.equal(await read(lock),'live compile');assert.equal(await read(mapFile(root)),map);
  const selected=join(batchDir(root,'1-1'),'selected.json');assert.equal((await json(selected)).written,false);
  await rm(lock);await outline(options);assert.equal((await json(selected)).written,true);assert.equal(calls,1);await assert.rejects(read(lock),{code:'ENOENT'});
}));
test('outline falls back for a truncated JSON candidate even if its repaired card passes schema',()=>outlineProject(async root=>{
  const dir=batchDir(root,'1-1');await outline({...opt(root,[model(async()=>({text:reply(1,1,'Bad').text.slice(0,-1)}),'s/short'),model(async()=>reply(1,1,'Fresh'))]),chapters:'1'});
  assert.equal((await json(join(dir,'s__short.report.json'))).failure,'truncated');assert.equal((await json(join(dir,'selected.json'))).ref,'svc/good');
}));
test('a successful map commit takes the real compile lock, but inference runs without it',()=>outlineProject(async root=>{
  const lock=join(root,'.inkos/remaster-locks/a.lock');let finished=false;
  const observe=async()=>{
    while(!finished){
      const raw=await read(lock).catch(e=>{if(e.code==='ENOENT')return '';throw e;});
      if(raw&&JSON.parse(raw).pid===process.pid)return true;
    }
    return false;
  };
  const witnessed=observe();
  try{await outline({...opt(root,[model(async()=>{await assert.rejects(read(lock),{code:'ENOENT'});return reply(1,1);})]),chapters:'1'});}
  finally{finished=true;}
  assert.equal(await witnessed,true);await assert.rejects(read(lock),{code:'ENOENT'});
}));
