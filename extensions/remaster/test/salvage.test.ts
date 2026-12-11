import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { compile } from '../src/compile.ts';
import type { Message } from '../src/types.ts';
import { book, caller, ids, json, opts, payload, project, run, snapshot } from './fixtures.ts';

const all = ids(5);
function version(name: string, chapters = all) {
  const v = payload(chapters);
  v.chapter_ledger.forEach(r=>{r.title=name;});
  v.qa_selfcheck.forEach(q=>{q.questions[0]=name+q.chapter_id;});
  return v;
}
const answer = (v: unknown) => ({text:JSON.stringify(v)});
const suffix = (chapters:string[]) => `\n\n本次只需输出以下章节：${chapters.join('、')}。其他章节已完成，不要输出。`;
const file = (root:string,name:string) => run(root,'blocks','B001',name);
const logs = async (root:string) => (await readFile(run(root,'runs.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line)).filter(r=>r.block.startsWith('B'));

function assertPairs(s: ReturnType<typeof payload>, names:string[]) {
  assert.deepEqual(s.chapter_ledger.map(r=>[r.chapter_id,r.title]),all.map((id,i)=>[id,names[i]]));
  assert.deepEqual(s.qa_selfcheck.map(r=>[r.chapter_id,r.questions[0]]),all.map((id,i)=>[id,names[i]+id]));
}

test('fallback salvages four pairs; only the user suffix and token budget change for C003',async()=>project(async root=>{
  const calls:{messages:Message[];maxTokens:number}[]=[];
  const a=caller('s/A',async(msgs,o)=>{
    calls.push({messages:structuredClone(msgs),maxTokens:o.maxTokens});
    const v=version('A'), bad=v.chapter_ledger[2];
    bad.scenes=Array.from({length:5},(_,i)=>({...bad.scenes[0],seq:i+1,word_share:20}));
    bad.emotion_curve={reader:[1,2,3,4,5],heroine:[0,1,2,3,4]};
    Reflect.deleteProperty(bad.scenes[4],'function_tag');
    v.qa_selfcheck.reverse();return answer(v);
  });
  const b=caller('s/B',async(msgs,o)=>{
    calls.push({messages:structuredClone(msgs),maxTokens:o.maxTokens});
    return answer(version('B',['C001','C003'])); // extra in-range row must never replace A's pair
  });
  await compile(opts(root,[a,b]));
  assert.deepEqual(calls.map(c=>c.maxTokens),[14000,12400]);
  assert.deepEqual(calls[1].messages,[calls[0].messages[0],{role:'user',content:calls[0].messages[1].content+suffix(['C003'])}]);
  const s=await json(file(root,'selected.json'));
  assertPairs(s,['A','A','B','A','A']);assert.equal(s.meta.base,'s/A');
  assert.deepEqual(s.meta.contributors,[{ref:'s/A',chapters:['C001','C002','C004','C005']},{ref:'s/B',chapters:['C003']}]);
  const report=await json(file(root,'s__A.report.json'));
  assert.equal(report.ok,false);assert.equal(report.failure,'partial_schema');assert.equal(report.score,55.5);
  assert.deepEqual(report.valid_chapters,s.meta.contributors[0].chapters); assert.deepEqual(report.requested,all);
  assert.ok(report.details.includes('C003 partial_schema chapter_ledger[2].scenes[4].function_tag'));
  const rb=await json(file(root,'s__B.report.json'));assert.deepEqual(rb.requested,['C003']);assert.equal(rb.ok,true);assert.equal(rb.failure,null);assert.deepEqual(rb.details,[]);
  assert.deepEqual((await logs(root)).map(r=>[r.ref,r.round,r.requested]),[['s/A',1,undefined],['s/B',1,['C003']]]);
},book(5)));

test('one model repairs its bad row in round two; both attempts and one sorted contributor survive',async()=>project(async root=>{
  let n=0;const a=caller('s/solo',async(msgs,o)=>{
    if(++n===1){const v=version('R1');Reflect.deleteProperty(v.chapter_ledger[2].five_commandments,'resolution');return answer(v);}
    assert.ok(msgs[1].content.endsWith(suffix(['C003'])));assert.equal(o.maxTokens,12400);return answer(version('R2',['C003']));
  });
  await compile(opts(root,[a]));assert.equal(n,2);const s=await json(file(root,'selected.json'));
  assertPairs(s,['R1','R1','R2','R1','R1']);assert.deepEqual(s.meta.contributors,[{ref:'s/solo',chapters:all}]);
  for (const stem of ['s__solo','s__solo.r2']) for(const ext of ['.raw.txt','.json','.report.json']) assert.ok(existsSync(file(root,stem+ext)));
  const r2=await json(file(root,'s__solo.r2.report.json'));assert.deepEqual(r2.valid_chapters,['C003']);assert.equal(r2.ok,true);
  assert.deepEqual((await logs(root)).map(r=>[r.round,r.requested]),[[1,undefined],[2,['C003']]]);
},book(5)));

for(const defect of ['duplicate ledger','duplicate QA','outside QA','bad array'] as const) {
  test(`block-wide ${defect} vetoes every row; next model gets the original prompt`,async()=>project(async root=>{
    let original:Message[]=[];const a=caller('s/A',async msgs=>{
      original=structuredClone(msgs);const v=version('A');v.chapter_ledger[0].scenes=[];
      if(defect==='duplicate ledger')v.chapter_ledger.push(v.chapter_ledger[0]);
      if(defect==='duplicate QA')v.qa_selfcheck.push(v.qa_selfcheck[2]);
      if(defect==='outside QA')v.qa_selfcheck[1].chapter_id='C099';
      return answer(defect==='bad array'?{...v,qa_selfcheck:null}:v);
    });
    const b=caller('s/B',async(msgs,o)=>{assert.deepEqual(msgs,original);assert.equal(o.maxTokens,14000);return answer(version('B'));});
    await compile(opts(root,[a,b]));const r=await json(file(root,'s__A.report.json'));
    assert.equal(r.failure,defect==='bad array'?'partial_schema':'out_of_range');assert.deepEqual(r.valid_chapters,[]);assert.equal(r.score,0);
    const s=await json(file(root,'selected.json'));assert.equal(s.meta.base,'s/B');assert.deepEqual(s.meta.contributors,[{ref:'s/B',chapters:all}]);
    assert.equal((await logs(root)).length,2);
  },book(5)));
}

for (const same of [false,true]) test(`ensemble: ${same?'shared defect needs one targeted repair':'complementary defects need no extra call'}`,async()=>project(async root=>{
  const counts={A:0,B:0};
  const models=(['A','B'] as const).map(name=>caller('s/'+name,async(msgs,o)=>{
    if(++counts[name]>1) {
      assert.equal(name,'A');assert.ok(msgs[1].content.endsWith(suffix(['C003'])));assert.equal(o.maxTokens,12400);
      return answer(version('repair',['C003']));
    }
    const v=version(name);const bad=v.chapter_ledger[name==='A'||same?2:4];
    if(name==='A') Reflect.deleteProperty(bad.scenes[0],'function_tag');
    else {Reflect.deleteProperty(bad.five_commandments,'resolution');for(const r of v.chapter_ledger)r.expectation_ledger.book.push('新伏笔');}
    return answer(v);
  }));
  await compile({...opts(root,models),ensemble:true});const s=await json(file(root,'selected.json'));
  assert.deepEqual(counts,{A:same?2:1,B:1});assert.equal(s.meta.base,'s/B');
  assertPairs(s,same?['B','B','repair','B','B']:['B','B','B','B','A']);
  assert.deepEqual(s.meta.contributors,[{ref:'s/B',chapters:all.filter(id=>id!==(same?'C003':'C005'))},{ref:'s/A',chapters:[same?'C003':'C005']}]);
},book(5)));

test('two-round ceiling: each unfilled chapter has its own diagnostic, no selected or ledger',async()=>project(async root=>{
  const calls:string[]=[];
  const models=['A','B'].map(name=>caller('s/'+name,async(msgs,o)=>{
    calls.push(name);if(calls.length>1){assert.ok(msgs[1].content.endsWith(suffix(['C002','C004'])));assert.equal(o.maxTokens,12800);}
    const v=version(name);v.chapter_ledger[1].emotion_curve.reader=[12];v.qa_selfcheck[3].questions=['this field has English prose'];return answer(v);
  }));
  await assert.rejects(compile(opts(root,models)),e=>/C002[^\n]*emotion_curve/.test(String(e))&&/C004[^\n]*language/.test(String(e)));
  assert.deepEqual(calls,['A','B','A','B']);
  assert.deepEqual((await logs(root)).map(r=>r.round),[1,1,2,2]);
  assert.equal(existsSync(file(root,'selected.json')),false);assert.equal(existsSync(run(root,'ledger.json')),false);
  for(const stem of ['s__A','s__B','s__A.r2','s__B.r2'])assert.equal((await json(file(root,stem+'.report.json'))).ok,false);
  const down=caller('s/down',async()=>{throw Error('offline');}); // every call fails: one shared line
  await assert.rejects(compile(opts(root,[down])),e=>/\nC001、C002、C003、C004、C005: /.test(String(e))&&String(e).split('\n').length===2);
},book(5)));

test('per-row language and coverage; ignore anonymous rows and top-level prose',async()=>project(async root=>{
  const a=caller('s/A',async()=>{
    const v=version('A');v.chapter_ledger[1].title='this field has English prose';
    v.qa_selfcheck[2].questions=['four long English words'];v.qa_selfcheck.splice(3,1);
    return answer({...v,extra:'some long English text here',chapter_ledger:[null,{},...v.chapter_ledger],qa_selfcheck:[{chapter_id:' '},...v.qa_selfcheck]});
  });
  const b=caller('s/B',async(msgs,o)=>{assert.ok(msgs[1].content.endsWith(suffix(ids(3,2))));assert.equal(o.maxTokens,13200);return answer(version('B',ids(3,2)));});
  await compile(opts(root,[a,b]));const r=await json(file(root,'s__A.report.json'));
  assert.deepEqual(r.valid_chapters,['C001','C005']);assert.equal(r.failure,'language');
  assert.ok(r.details.some((s:string)=>s.startsWith('C003 language ')));assert.ok(r.details.some((s:string)=>s.startsWith('C004 coverage ')));
  assertPairs(await json(file(root,'selected.json')),['A','B','B','B','A']);
},book(5)));

test('directed reply is vetoed for duplicate unrequested IDs; a later targeted call fills the gap',async()=>project(async root=>{
  const a=caller('s/A',async()=>{const v=version('A');v.chapter_ledger[2].scenes=[];return answer(v);});
  const b=caller('s/B',async()=>answer(version('B',['C003','C001','C001'])));
  const c=caller('s/C',async(msgs)=>{assert.ok(msgs[1].content.endsWith(suffix(['C003'])));return answer(version('C',['C003']));});
  await compile(opts(root,[a,b,c]));const rb=await json(file(root,'s__B.report.json'));assert.equal(rb.failure,'out_of_range');assert.deepEqual(rb.valid_chapters,[]);
  assertPairs(await json(file(root,'selected.json')),['A','A','C','A','A']);
},book(5)));

test('resume rejects one corrupt selected pair and clears even obsolete model and r2 artifacts before calling',async()=>project(async root=>{
  await compile(opts(root,[caller('old/m')]));const path=file(root,'selected.json');const s=await json(path);
  s.qa_selfcheck[2].questions=[null];await writeFile(path,JSON.stringify(s));
  for(const ext of ['.json','.raw.txt','.report.json']) await writeFile(file(root,'old__m.r2'+ext),'stale');
  let n=0;const fresh=caller('s/new',async()=>{
    n++;for(const stem of ['old__m','old__m.r2'])for(const ext of ['.json','.raw.txt','.report.json'])assert.equal(existsSync(file(root,stem+ext)),false);
    assert.equal(existsSync(path),false);return answer(version('new'));
  });
  await compile(opts(root,[fresh]));assert.equal(n,1);assertPairs(await json(path),Array(5).fill('new'));
  await compile(opts(root,[fresh]));assert.equal(n,1);assert.deepEqual((await logs(root)).map(r=>r.ref),['old/m','s/new']);
},book(5)));

test('resume re-runs a selected block whose contributors do not account for every chapter',async()=>project(async root=>{
  await compile(opts(root,[caller('old/m')]));const path=file(root,'selected.json');const s=await json(path);
  s.meta.contributors=[];await writeFile(path,JSON.stringify(s));
  let n=0;const fresh=caller('s/new',async()=>{n++;return answer(version('new'));});
  await compile(opts(root,[fresh]));assert.equal(n,1);
  assert.deepEqual((await json(path)).meta.contributors,[{ref:'s/new',chapters:all}]);
},book(5)));

test('a model reference too long for the round-two report name is rejected before any call',async()=>project(async root=>{
  let n=0;const long=caller('s/'+'m'.repeat(240),async()=>{n++;return answer(version('x'));});
  await assert.rejects(compile(opts(root,[long])),e=>String(e).includes('过长'));assert.equal(n,0);
},book(5)));

test('round-two slug and report suffix collisions are caught before --force',async()=>project(async root=>{
  await compile(opts(root));const before=await snapshot(run(root));let n=0;
  for(const other of ['S/M.R2','s/m.r2.report']){
    const models=['s/m',other].map(ref=>caller(ref,async()=>{n++;return answer(null);}));
    await assert.rejects(compile({...opts(root,models),force:true}),e=>String(e).includes('s/m')&&String(e).includes(other));
  }
  assert.equal(n,0);assert.deepEqual(await snapshot(run(root)),before);
}));

test('empty ensemble round one: round two starts with all IDs, then narrows serially and supplies the base',async()=>project(async root=>{
  const called:{name:string;prompt:string;maxTokens:number}[]=[];
  const models=['A','B'].map(name=>{
    let n=0;
    return caller('s/'+name,async(msgs,o)=>{
      called.push({name,prompt:msgs[1].content,maxTokens:o.maxTokens});
      if (++n===1) return {text:'not JSON'};
      return answer(version(name,name==='A'?ids(3):ids(2,4)));
    });
  });
  await compile({...opts(root,models),ensemble:true});
  assert.equal(called.length,4);
  const first=called[0].prompt;assert.equal(called[1].prompt,first);
  assert.deepEqual(called.slice(2),[
    {name:'A',prompt:first+suffix(all),maxTokens:14000},
    {name:'B',prompt:first+suffix(ids(2,4)),maxTokens:12800},
  ]);
  const s=await json(file(root,'selected.json'));assertPairs(s,['A','A','A','B','B']);assert.equal(s.meta.base,'s/A');
  assert.deepEqual(s.meta.contributors,[{ref:'s/A',chapters:ids(3)},{ref:'s/B',chapters:ids(2,4)}]);
  assert.deepEqual((await logs(root)).slice(2).map(r=>[r.round,r.requested]),[[2,all],[2,ids(2,4)]]);
},book(5)));
