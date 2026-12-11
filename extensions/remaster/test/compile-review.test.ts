import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { recoverJson } from '../src/recovery.ts';
import { compile } from '../src/compile.ts';
import { registerWork } from '../src/inkos.ts';
import { book, caller, ids, json, opts, payload, project, requested, run, snapshot } from './fixtures.ts';
import { layerReply } from './layer-fixtures.ts';

for(const thought of ['draft {"not":"the answer"} end','{"tiny":1}'])test(`ignore a standalone thought after prose: ${thought}`,()=>{
  assert.deepEqual(recoverJson(`Explanation before output\n  <think>${thought}</think>\n{"result":"literal <think>x</think>"}`),{result:'literal <think>x</think>'});
});
for(const defect of ['empty contribution','repeated ref','reversed ids'])test(`resume rejects ${defect} even when coverage is complete`,()=>project(async root=>{
  await compile(opts(root));const path=run(root,'blocks/B001/selected.json'),s=await json(path),ref=s.meta.base;
  if(defect==='empty contribution')s.meta.contributors.push({ref:'s/extra',chapters:[]});
  else if(defect==='repeated ref')s.meta.contributors=[{ref,chapters:['C001']},{ref,chapters:['C002']}];
  else s.meta.contributors[0].chapters.reverse();await writeFile(path,JSON.stringify(s));
  await compile(opts(root,[caller('s/new')]));assert.deepEqual((await json(path)).meta.contributors,[{ref:'s/new',chapters:ids(2)}]);
},book(2)));
test('source synchronization failure retains old language, revisions and working artifacts',()=>project(async root=>{
  await registerWork(root,'a','zh','旧版');const work=join(root,'works/a'),manifest=join(work,'work.json');
  const before=await readFile(manifest,'utf8'),source=await snapshot(join(work,'source'));
  await rename(join(work,'revisions'),join(work,'old-revisions'));await writeFile(join(work,'revisions'),'not a directory');
  await assert.rejects(registerWork(root,'a','en','new draft'));assert.equal(await readFile(manifest,'utf8'),before);assert.deepEqual(await snapshot(join(work,'source')),source);
}));
test('truncated block keeps its valid pair and requests only the missing chapter',()=>project(async root=>{
  const short=caller('s/short',async()=>({text:JSON.stringify(payload(['C001'])).slice(0,-1)}));let prompt='';
  const next=caller('s/next',async msgs=>{prompt=msgs[1].content;return {text:JSON.stringify(payload(['C002']))};});
  await compile(opts(root,[short,next]));const dir=run(root,'blocks/B001'),report=await json(join(dir,'s__short.report.json'));
  assert.equal(report.failure,'truncated');assert.deepEqual(report.valid_chapters,['C001']);assert.match(prompt,/本次只需输出以下章节：C002/);
  assert.deepEqual((await json(join(dir,'selected.json'))).meta.contributors,[{ref:'s/short',chapters:['C001']},{ref:'s/next',chapters:['C002']}]);
  assert.equal(JSON.parse((await readFile(run(root,'runs.jsonl'),'utf8')).split('\n')[0]).failure,'truncated');
},book(2)));
test('both book layers reject truncated replies whose repaired schemas would pass',()=>project(async root=>{
  const calls:string[]=[];await compile(opts(root,[{ref:'s/short',async call(m){const layer=layerReply(m[1].content);return {text:layer?JSON.stringify(layer).slice(0,-1):JSON.stringify(requested(m[1].content))};}},{ref:'s/good',async call(m){const layer=layerReply(m[1].content)!;calls.push(Object.keys(layer)[0]);return {text:JSON.stringify(layer)};}}]));
  for(const layer of ['characters','story'])assert.equal((await json(run(root,`layers/${layer}/s__short.report.json`))).failure,'truncated');assert.deepEqual(calls,['character_layer','story_layer']);
}));
test('only invented delimiters count as truncation, not stripping fences or repairing inner quotes',async()=>{
  const {recoverJsonResult}=await import('../src/recovery.ts');
  assert.deepEqual(recoverJsonResult('{"a":["x'),{value:{a:['x']},truncated:true});
  assert.deepEqual(recoverJsonResult('```json\n{"a":"说"好"了"}\n```'),{value:{a:'说”好”了'},truncated:false});
  assert.deepEqual(recoverJsonResult('no JSON'),{value:undefined,truncated:false});
});
test('line-leading thought detection leaves JSON string data alone, including a Unicode separator',()=>{
  const value={s:'inside\u2028  <think>literal</think>'};assert.deepEqual(recoverJson(JSON.stringify(value)),value);
});
test('a bracketed preamble is not mistaken for the JSON root',()=>{
  assert.deepEqual(recoverJson('[回复]\n{"answer":1}'),{answer:1});
});
