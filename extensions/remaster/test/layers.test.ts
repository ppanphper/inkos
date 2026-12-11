import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCharacters, evaluateStory } from '../src/layer-validation.ts';
import { fillLayer, GENRE_STORY_FALLBACK } from '../src/layer-prompt.ts';
import { forbiddenNames, renderSourceIr } from '../src/source-ir.ts';
import { characters, story } from './layer-fixtures.ts';
import { ids, row } from './fixtures.ts';

const rows=ids(1000).map(id=>({...row(id),understanding_only:true as const,function_sequence:[]}));
test('book prompts substitute only the original placeholders',()=>{
  assert.equal(fillLayer('{A}/{A}',{A:'{ORIGINAL}'}),'{ORIGINAL}/{ORIGINAL}');
  assert.throws(()=>fillLayer('{A}/{MISSING}',{A:'ok'}),/MISSING/);
});
test('reveal, stage and segment repairs preserve evidence; C1000 and editorial warnings are legal',()=>{
  const chars=characters('C1000');chars.reveal_schedule[0].rows[1].chapter_ref='C001';
  const evidence=chars.pov_portrait_ledger[0].viewers[0].evidence[0];Reflect.deleteProperty(evidence,'quote');
  const a=evaluateCharacters(chars,rows,'zh');assert.equal(a.failure,null);assert.ok(a.data);assert.ok(a.warnings.length);
  assert.equal(a.data.pov_portrait_ledger[0].viewers[0].evidence[0].quote,'');
  assert.deepEqual(a.data.reveal_schedule[0].rows.map(r=>[r.chapter_ref,r.batch_order,r.position_pct]),[['C001',1,.1],['C1000',2,100]]);
  const s=story('C1000');s.story_segments[1].from_chapter='C001';s.story_threads[0].stages.push({...s.story_threads[0].stages[0],from_chapter:'C001'});
  const check=()=>evaluateStory(s,rows,'zh',GENRE_STORY_FALLBACK,a.data!);
  const b=check();assert.equal(b.failure,null);assert.ok(b.data);assert.ok(b.warnings.length);assert.equal(b.data.story_threads[0].stages[0].from_chapter,'C001');assert.equal(b.data.story_segments[0].from_chapter,'C001');
  s.story_threads[0].linked_secret_ids=['fake'];assert.equal(check().failure,'partial_schema');s.story_threads[0].linked_secret_ids=[];
  s.story_segments[0].to_chapter='C'+ '9'.repeat(50);assert.equal(check().failure,'partial_schema');
});

test('enums, minima, referential integrity and language apply to nested layer fields',()=>{
  for(const mutate of [(c:any)=>c.characters.pop(),(c:any)=>c.characters[0].slider_profile.sympathy=1.1,(c:any)=>c.characters[0].tier='hero',(c:any)=>c.characters[1].tier='core_support',(c:any)=>c.pov_portrait_ledger[0].subject='陌生人',(c:any)=>c.character_recipe_cards[0].evidence_chapters=['C9999'],(c:any)=>c.pov_portrait_ledger[0].viewers[0].evidence=[null],(c:any)=>c.reveal_schedule[0].rows=[null],(c:any)=>c.reveal_schedule[0].rows[0].reader_state='maybe']){
    const c=characters();mutate(c);assert.equal(evaluateCharacters(c,rows,'zh').failure,'partial_schema');
  }
  const c=characters();c.characters[0].desire='The evening brings unwelcome news';assert.equal(evaluateCharacters(c,rows,'zh').failure,'language');
  const a=evaluateCharacters(c,rows,'en').data!;assert.ok(a);
  for(const mutate of [(s:any)=>s.logline='短',(s:any)=>s.story_threads[0].stages=[null],(s:any)=>s.setting_bible.pop(),(s:any)=>s.story_segments[0].from_chapter='C002']){
    const s=story();mutate(s);assert.equal(evaluateStory(s,rows,'zh',GENRE_STORY_FALLBACK,a).failure,'partial_schema');
  }
  const s=story();s.logline='The evening brings unwelcome news';assert.equal(evaluateStory(s,rows,'zh',GENRE_STORY_FALLBACK,a).failure,'language');assert.equal(evaluateStory(s,rows,'en',GENRE_STORY_FALLBACK,a).failure,null);
});
test('source IR uses literal chapter headings and escaped cells; name list is deduplicated by category',()=>{
  const a=evaluateCharacters(characters(),rows,'zh').data!;const raw=story();raw.setting_bible[0].description+='\n暗|室';raw.setting_bible[1].category='风俗';raw.setting_bible[2].item='老王';
  const b=evaluateStory(raw,rows,'zh',GENRE_STORY_FALLBACK,a).data!;const names=forbiddenNames(a,b);
  assert.deepEqual(names,['老王爷','老王','白芷','侍卫','密室','钥匙','庭院']);
  const md=renderSourceIr({id:'a',language:'zh',bases:['m','m'],ledger:rows.slice(0,1),headings:['第0章 原题'],characters:a,story:b,names,generatedAt:'2026-01-01T00:00:00.000Z'});
  assert.deepEqual([...md.matchAll(/^## (.+)$/gm)].map(m=>m[1]),['一句话卖点','全书梗概','故事线','分段脉络','设定集','人物','揭秘时间表','人设配方卡','专名禁用表','逐章账本']);assert.match(md,/### C001 第0章 原题/);assert.match(md,/<br>暗\\\|室/);
});

test('sections whose source fields are missing render （无） in place',()=>{
  const md=renderSourceIr({id:'a',language:'en',bases:[],ledger:[],headings:[],characters:{},story:{},names:[],generatedAt:'2026-01-01T00:00:00.000Z'});
  const sections=md.split(/^## .+\n/gm).slice(1);assert.equal(sections.length,10);assert.ok(sections.every(s=>s.trim()==='（无）'));
});
