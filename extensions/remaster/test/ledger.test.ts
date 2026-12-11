import test from 'node:test';
import assert from 'node:assert/strict';
import { ids, payload, row } from './fixtures.ts';
import { evaluate, ledgerQualityScore } from '../src/ledger.ts';
import { recoverJson } from '../src/recovery.ts';
import { prepareSource, planBlocks, resolveLanguage } from '../src/source.ts';
import { priorState, substitute } from '../src/prompt.ts';

const utf = (s:string) => Buffer.from(s);
test('decode UTF-8 BOM / GB18030; omit empty chapters; count code points without whitespace', async () => {
  const a = await prepareSource(utf('\ufeff第1章 空\n \n第2章 正题\n 风 \t🌙 '));
  assert.deepEqual(a.chapters.map(c=>[c.id,c.title,c.content,c.chars]), [['C001','正题','风 \t🌙',2]]);
  const gb = await prepareSource(Buffer.from('b5da31d5c220cce20ad6d0cec4','hex'));
  assert.equal(gb.chapters[0].content,'中文');
  const many = await prepareSource(utf(ids(1000).map((_,i)=>`Chapter ${i+1}\nx`).join('\n')));
  assert.equal(many.chapters.at(-1)?.id,'C1000');
  assert.equal(resolveLanguage(' 中文 风 \ta123456','auto'),'zh');
  assert.equal(resolveLanguage('中文 a1234567','auto'),'en');
  assert.equal(resolveLanguage('中文','en'),'en');
});
test('greedy blocks respect exact weighted token budget and 22-chapter cap, including short tail', async () => {
  const plan = async (texts:string[], cap:number) => planBlocks((await prepareSource(utf(texts.map((s,i)=>`Chapter ${i+1}\n${s}`).join('\n')))).chapters,cap).map(b=>b.chapters.length);
  assert.deepEqual(await plan(Array(23).fill('x'),90000),[12,11]);
  assert.deepEqual(await plan(['中'.repeat(10),'中'.repeat(90),'x','x'],10013),[1,1,2]);
  assert.deepEqual(await plan(Array(10).fill('中 A B'),10016),[5,5]);
});
test('prompt substitution replaces every original occurrence only, and rejects unresolved keys', () => {
  assert.equal(substitute('{X}/{X}',{X:'$&'}),'$&/$&');
  assert.throws(()=>substitute('{X}',{X:'{OTHER}',OTHER:'wrong'}),/OTHER/);
  assert.throws(()=>substitute('{BOGUS}',{}),/BOGUS/);
});
test('rolling state uses last 8 summaries, 60 code points, global planted minus paid, last 12 unique', () => {
  assert.equal(priorState([]),'（无）');
  const rows = ids(15).map(row);
  rows[14].zhanggang = '🌙'.repeat(60)+'不要显示';
  rows[14].expectation_ledger.paid.push('伏笔C010');
  rows[5].expectation_ledger.planted.push('伏笔C005');
  const state = priorState(rows);
  assert.ok(state.includes('🌙'.repeat(60)+'…')); assert.doesNotMatch(state,/不要显示|冒雨出发C007/);
  assert.match(state,/冒雨出发C008/); assert.doesNotMatch(state,/伏笔C00[12]|伏笔C010/);
  assert.ok(state.endsWith(ids(13,3).filter(x=>x!=='C010').map(x=>`伏笔${x}`).join('；')));
});
test('JSON recovery strips thought/fence before repair, finds boundaries, balances truncation', () => {
  assert.deepEqual(recoverJson('<think>{"bad":1}</think>\n```json\n{"a":"说"好"了"}\n```'),{a:'说”好”了'});
  assert.deepEqual(recoverJson('前言 {"a":2} 结束'),{a:2});
  assert.deepEqual(recoverJson('{"a":["x'),{a:['x']});
  assert.equal(recoverJson('{"a": ?'),undefined);
});
const planned = ids(2);
const check = (mutate:(v:any)=>void, lang:'zh'|'en'='zh') => {const v=payload(planned); mutate(v); return evaluate(v,planned,lang);};
const cases: [string,string,(v:any)=>void][] = [
  ['empty ledger','partial_schema',v=>v.chapter_ledger=[]],['empty scenes','partial_schema',v=>v.chapter_ledger[0].scenes=[]],
  ['missing chapter outline','partial_schema',v=>v.chapter_ledger[1].zhanggang=''],['value shift','partial_schema',v=>v.chapter_ledger[1].scenes[0].value_shift.to=3],
  ['turning point','partial_schema',v=>v.chapter_ledger[0].scenes[0].turning_point='x'],['watery type','partial_schema',v=>v.chapter_ledger[0].five_commandments.watery=1],
  ['non-string expectation','partial_schema',v=>v.chapter_ledger[0].expectation_ledger.paid=[null]],['non-string question','partial_schema',v=>v.qa_selfcheck[1].questions=[0]],
  ['understanding_only literal','partial_schema',v=>v.chapter_ledger[0].understanding_only=false],['seq positive','partial_schema',v=>v.chapter_ledger[0].scenes[0].seq=0],
  ['reader bound','emotion_curve',v=>v.chapter_ledger[0].emotion_curve.reader=[10]],['heroine length','emotion_curve',v=>v.chapter_ledger[0].emotion_curve.heroine=[]],
  ['fractional emotion','emotion_curve',v=>v.chapter_ledger[0].emotion_curve.reader=[1.5]],['invalid track','emotion_curve',v=>v.chapter_ledger[0].emotion_curve.heroine='1'],
  ['sum < 80','word_share',v=>v.chapter_ledger[1].scenes[0].word_share=79],['NaN','word_share',v=>v.chapter_ledger[0].scenes[0].word_share=NaN],
  ['sum > 120','word_share',v=>{let r=v.chapter_ledger[0];r.scenes.push({...r.scenes[0],word_share:21});r.emotion_curve={reader:[1,2],heroine:[3,4]};}],
  ['english prose','language',v=>v.qa_selfcheck[1].questions=['this field has english prose']],['missing pair','coverage',v=>{v.qa_selfcheck.pop();v.chapter_ledger.pop();}],
  ['orphan QA','coverage',v=>v.chapter_ledger.pop()],['orphan ledger','coverage',v=>v.qa_selfcheck.shift()],
  ['duplicate ledger','out_of_range',v=>v.chapter_ledger.push(v.chapter_ledger[0])],['outside ledger','out_of_range',v=>v.chapter_ledger[0].chapter_id='C000'],
  ['duplicate QA','out_of_range',v=>v.qa_selfcheck[1]=v.qa_selfcheck[0]],['outside QA','out_of_range',v=>v.qa_selfcheck[0].chapter_id='C003']
];
for (const [label,failure,mutate] of cases) test(`gate: ${label}`,()=>assert.equal(check(mutate).failure,failure));
test('schema defaults, language carve-outs, short outline, word share normalization and exact NR score',()=>{
  const result=check(v=>{let s=v.chapter_ledger[0].scenes[0];s.seq='S1'; s.word_share=80;s.pov='this is a long name';delete s.on_stage; v.meta={x:'this is valid metadata'};});
  assert.equal(result.failure,null); const entries=result.data!.chapter_ledger;
  assert.equal(entries[0].scenes[0].word_share,100);assert.deepEqual(entries[0].scenes[0].on_stage,[]);
  assert.equal(entries[0].understanding_only,true);assert.equal(ledgerQualityScore(entries),55.5);
  assert.equal(check(v=>v.chapter_ledger[0].zhanggang='this prose is in English','en').failure,null);
});
test('multi-scene normalization sums to exactly 100 and revalidation is idempotent',()=>{
  const result=check(v=>{
    const r=v.chapter_ledger[0], weights=[11,16,12,42,0];
    r.scenes=weights.map((word_share,i)=>({...r.scenes[0],seq:i+1,word_share}));
    r.emotion_curve={reader:weights.map(()=>1),heroine:weights.map(()=>0)};
  });
  assert.equal(result.failure,null);
  const weights=result.data!.chapter_ledger[0].scenes.map(s=>s.word_share);
  assert.equal(weights.reduce((a,b)=>a+b,0),100);assert.equal(weights.at(-1),0);
  const before=JSON.stringify(result.data);
  assert.equal(evaluate(result.data,planned,'zh').failure,null);assert.equal(JSON.stringify(result.data),before);
});
test('Chinese language gate reports nested hits up to the snapshot limit',()=>{
  const result=check(v=>{v.qa_selfcheck[0].questions=Array(25).fill('reports four English words');});
  assert.equal(result.failure,'language');assert.equal(result.details.length,20);
  assert.ok(result.details[19].includes('qa_selfcheck[0].questions[19]'));
});
