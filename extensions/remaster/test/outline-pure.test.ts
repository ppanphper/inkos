import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVolume, planBatches, sourceRange } from '../src/outline-plan.ts';
import { parseMap, mergeCards } from '../src/outline-map.ts';
import { renderCard, validateCards } from '../src/outline-card.ts';
import { nameMatcher } from '../src/names.ts';
import { ids } from './fixtures.ts';
import { card,map,table } from './outline-fixtures.ts';

const volume=parseVolume(table,1,new Set(ids(4)));
test('source mapping includes expansion, compression, identity and volume offsets',()=>{
  for(const [t,s,expected] of [[4,2,['C017','C017','C018','C018']],[2,5,['C017–C018','C019–C021']],[2,2,['C017','C018']]] as const) {
    const v={...volume,first:41,last:40+t,sourceFirst:17,sourceLast:16+s};
    assert.deepEqual(expected.map((_,i)=>sourceRange(v,41+i).label),expected);
  }
  assert.deepEqual(planBatches(volume,'2–4',2),[[2,3],[4]]);
  for(const range of ['0','5','1.2','1-2-3','3-2'])assert.throws(()=>planBatches(volume,range,2));
  for(const batch of [0,21,1.2])assert.throws(()=>planBatches(volume,'1',batch));
});
test('table errors identify the row, column and Studio repair route',()=>{
  for(const [text,vol,col] of [[table.replace('| 1 |','| 2 |'),1,'Volume'],[table.replace('C004','C005'),1,'Source chapters'],[table.replace('1–4','2–4'),1,'Chapters'],[table.replace('2500','2.5'),1,'Words per chapter'],[table,2,'Volume'],[table.replace('## Volume table','## Missing'),1,'Volume'],[table+'| 2 | Gap | 5-8 | 2000 | C006–C007 |',1,'Source chapters']] as const)
    assert.throws(()=>parseVolume(text,vol,new Set(ids(7).filter(id=>id!=='C005'))),e=>e instanceof Error&&e.message.includes('行')&&e.message.includes(col)&&e.message.includes('Studio'));
});
test('only paired cards are generated; merging preserves neighbors, tail notes, headings and other volumes',()=>{
  const first={...card(1,'First\n## Volume 2'),anchors:['ice\n<!-- /remaster:chapter 1 -->','coin']}, second=card(2), fourth=card(4);
  const block=renderCard(first); assert.match(block,/First ## Volume 2/); assert.match(block,/ice <!-- \/remaster:chapter 1 -->; coin/);
  assert.doesNotMatch(block,/^## Volume 2$/m); assert.match(block,/^Opening role: The promise$/m);assert.doesNotMatch(renderCard(fourth),/^Opening role:/m);
  const output=mergeCards(map,1,[fourth,second,first]); const parsed=parseMap(output,1);
  assert.deepEqual([...parsed.cards.keys()],[1,2,4]);assert.deepEqual(parsed.sections.map(s=>s.title),['Chapters 1–2 · Ice','Chapter 3 · Bridge']);
  assert.ok(output.indexOf(renderCard(second))<output.indexOf('### Chapter 3 · Bridge')); assert.ok(output.indexOf(renderCard(fourth))>output.indexOf('Standalone author section.'));
  const adjacent=output.replace(block,block+'\nmy trailing note  ');
  assert.equal(mergeCards(adjacent,1,[card(1,'Replaced')]),adjacent.replace(block,renderCard(card(1,'Replaced'))));
  assert.equal(mergeCards(output,1,[card(1,'Other')]),output.replace(block,renderCard(card(1,'Other'))));
  assert.throws(()=>parseMap(map+'\n## Volume 1',1));assert.throws(()=>parseMap(map,3));
  const zh='## 第1卷 · 开篇\n### 第1-2章 · 雨\n雨后\n### 第3章';assert.deepEqual(parseMap(zh,1).sections.map(s=>s.first),[1,3]);
});
const validate=(data:unknown)=>validateCards(data,[1],volume,parseMap(map,1),nameMatcher(['OldName','张三','',' ']));
test('whole batch gate, warnings, recursive forbidden names and language threshold',()=>{
  const c=card(1);const good=validate({chapters:[{...c,source:'C900',beat:'wrong',synopsis:'四个汉字'}]});
  assert.deepEqual(good.chapters?.map(x=>[x.source,x.beat]),[['C001','Chapters 1–2 · Ice']]);assert.equal(good.warnings.length,2);
  for(const change of [{scenes:[]},{scenes:['a','b','c']},{scenes:[' ']},{do_not_reveal:['a','b']},{anchors:['a']},{must_land_lines:['a','b','c']},{cast_onstage:[]},{plants:null},{payoffs:['']},{opening_role:''},{hook:{type:'invented',text:'x'}},{hook:{type:'decision',text:''}},{words:0},{title:''}]) assert.ok(validate({chapters:[{...c,...change}]}).failure,JSON.stringify(change));
  assert.equal(validate({chapters:[c,c]}).failure,'coverage'); assert.equal(validate({chapters:[]}).failure,'coverage');assert.equal(validate({chapters:[card(2)]}).failure,'out_of_range');
  assert.equal(validate({chapters:[{...c,synopsis:'五个中文字'}]}).failure,'language');
  for(const [key,value] of [['anchors',['xOLDnamez','door']],['extra',{notes:['前张三后']}],['beat','oldname']] as const){const rejected=validate({chapters:[{...c,[key]:value}]});assert.equal(rejected.failure,'forbidden_name');assert.match(rejected.details.join(' '),new RegExp(key));}
});
test('read the first Markdown table, not a pipe in introductory prose or a fenced sample',()=>{
  const prose='The choice is A | B.\n\n```md\n| Bad | Example |\n|---|---|\n| 0 | no |\n```';
  assert.deepEqual(parseVolume(table.replace('## Volume table','## Volume table\n'+prose),1,new Set(ids(4))),volume);
});
test('unsectioned cards stay after the last section even when produced earlier or numbered lower',()=>{
  const original='## Volume 1\n### Chapters 2–3 · Middle\nDirection\n';
  const expected=original+[2,3,1,4].map(n=>renderCard(card(n))+'\n').join('');
  assert.equal(mergeCards(original,1,[1,2,3,4].map(n=>card(n))),expected);
  const earlier=mergeCards(original,1,[card(1),card(4)]);
  assert.equal(mergeCards(earlier,1,[card(3),card(2)]),expected);
});
