import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compile } from '../src/compile.ts';
import { book, caller, ids, json, opts, payload, project, requested, run, snapshot } from './fixtures.ts';

const block = (root:string, id='B001') => run(root,'blocks',id);
const files = (root:string) => snapshot(join(root,'.inkos'));
const failing = caller('svc/m',async()=>{throw Error('private-auth-material')});
test('invalid input and unsafe ids never create a run', async()=>project(async root=>{
  for (const id of ['',' x','x ','.','..','v..1','x/y','a\\b','a|x','a{b','a\0','x'.repeat(121),'draft.bak-notes']) {
    await assert.rejects(compile({...opts(root),id}));
  }
  for (const text of ['no headings','第1章 空\n\n第2章 空','第1章 长\n'+'字'.repeat(20001),'Chapter 1\n'+'x'.repeat(25001)+'\nChapter 2\n'+'x'.repeat(25000)]) {
    await writeFile(join(root,'book.txt'),text); await assert.rejects(compile(opts(root)));
  }
  assert.equal(existsSync(run(root)),false);
}));
test('case-folded slug collisions identify both refs before calling or backing up',async()=>project(async root=>{
  await compile(opts(root)); const before=await files(root); let n=0;
  const models=['A/x/y','a/x__Y'].map(ref=>caller(ref,async()=>{n++; throw Error();}));
  await assert.rejects(compile({...opts(root,models),force:true}),e=>String(e).includes('A/x/y')&&String(e).includes('a/x__Y'));
  assert.equal(n,0);assert.deepEqual(await files(root),before);
}));
test('fallback records every attempt until first pass; failed retries clear stale raw/json, preserve runs',async()=>project(async root=>{
  let round=0;
  const m=caller('svc/m',async()=>{if (++round===3) throw Error('private-auth-material');return {text:round===1?'{}':'not JSON'};});
  const dir=block(root);
  const failures=[['partial_schema','json_unrecoverable'],['call_error','json_unrecoverable'],['json_unrecoverable','json_unrecoverable']];
  for (const [i,pair] of failures.entries()) {
    await assert.rejects(compile(opts(root,[m]))); assert.equal(round,2*(i+1));
    for (const [j,failure] of pair.entries()) {
      const base=join(dir,j===0?'svc__m':'svc__m.r2'), r=await json(base+'.report.json');
      assert.equal(r.failure,failure);assert.equal(r.ok,false);assert.equal(r.ref,'svc/m');assert.ok(r.details.length);assert.ok(r.seconds>=0);
      assert.equal(existsSync(base+'.raw.txt'),failure!=='call_error');assert.equal(existsSync(base+'.json'),failure==='partial_schema');
    }
    assert.equal(existsSync(join(dir,'selected.json')),false);assert.equal(existsSync(run(root,'ledger.json')),false);
  }
  const bad=caller('svc/bad',async()=>{throw Error('private-auth-material')});
  await compile(opts(root,[bad,caller('svc/good',async (msgs,o)=>{
    assert.equal(o.temperature,.7);assert.equal(o.maxTokens,12400);assert.match(msgs[1].content,/（无）/);
    assert.match(msgs[1].content,/藏在井里的秘密C001/);assert.match(msgs[0].content,/金样例 · C002/);assert.doesNotMatch(msgs[0].content,/题材插件 · 中文现代甜宠/);
    return {text:JSON.stringify(payload(ids(1))),usage:{tokens:31}};
  }),caller('svc/unused')]));
  const log=(await readFile(run(root,'runs.jsonl'),'utf8')).trim().split('\n').map(s=>JSON.parse(s)).filter(r=>r.block.startsWith('B'));
  assert.deepEqual(log.map(x=>x.failure),[...failures.flat(),'call_error',null]);
  assert.deepEqual(log.map(x=>x.round),[1,2,1,2,1,2,1,1]);
  assert.ok(log.every(x=>x.block==='B001'&&Date.parse(x.ts)&&typeof x.ok==='boolean'));
  assert.deepEqual((await json(join(dir,'svc__good.report.json'))).usage,{tokens:31});
  assert.equal(existsSync(join(dir,'svc__unused.report.json')),false);const sel=await json(join(dir,'selected.json'));
  assert.equal(sel.meta.mode,'fallback');assert.equal(sel.meta.base,'svc/good');assert.doesNotMatch(JSON.stringify(await files(root)),/private-auth-material/);
}));
test('ensemble runs concurrently, ranks by score then ref order, merges only eligible chapter/QA pairs',async()=>project(async root=>{
  const refs=['low','rich','outside','tie','orphan']; const started:string[]=[];
  let release!:()=>void; const allStarted = new Promise<void>(resolve=>{release=resolve;});
  const models=refs.map(name=>caller('s/'+name,async()=>{
    started.push(name);if(started.length===refs.length)release();
    // Rendezvous on actual calls rather than filesystem timing. A serial caller
    // cannot release this barrier and node:test will fail the pending test.
    await allStarted;assert.equal(started.length,refs.length);
    const chapters=name==='rich'?['C003','C001']:name==='outside'?['C004','C002']:['C002','C001','C003'];
    const v=payload(chapters);v.chapter_range='C001-C003';v.qa_selfcheck.reverse();
    for(const r of v.chapter_ledger){r.title=name;r.expectation_ledger.book=Array(name==='rich'?4:name==='outside'||name==='orphan'?9:0).fill('新债');}
    v.qa_selfcheck.forEach(q=>q.questions[0]=name+q.chapter_id);if(name==='orphan')v.qa_selfcheck.pop();
    return {text:JSON.stringify(v)};
  }));
  await compile({...opts(root,models),ensemble:true});const dir=block(root), s=await json(join(dir,'selected.json'));
  assert.equal(s.meta.mode,'ensemble');assert.equal(s.meta.base,'s/low');assert.deepEqual(s.meta.contributors,[{ref:'s/low',chapters:ids(3)}]);
  assert.deepEqual(s.chapter_ledger.map((r:any)=>[r.chapter_id,r.title]),[['C001','low'],['C002','low'],['C003','low']]);
  assert.deepEqual(s.qa_selfcheck.map((q:any)=>q.questions[0]),['lowC001','lowC002','lowC003']);
  assert.equal((await json(join(dir,'s__outside.report.json'))).failure,'out_of_range');
  assert.equal((await json(join(dir,'s__rich.report.json'))).failure,'coverage');
},book(3)));
test('ensemble rejects union with a gap, duplicate cannot supply missing pair',async()=>project(async root=>{
  const models=[['C001'],['C002','C002']].map((rows,i)=>caller('s/'+i,async()=>({text:JSON.stringify({...payload(rows),chapter_range:'C001-C002'})})));
  await assert.rejects(compile({...opts(root,models),ensemble:true}));assert.equal(existsSync(join(block(root),'selected.json')),false);
},book(2)));
test('resume after B002 failure skips B001 and reconstructs prior state; force isolates old selected',async()=>project(async root=>{
  const prompts:string[]=[];
  const rejectB2=caller('svc/m',async msgs=>{const v=requested(msgs[1].content);if(v.block_id==='B002')throw Error();return {text:JSON.stringify(v)};});
  await assert.rejects(compile(opts(root,[rejectB2])));const first=await readFile(join(block(root),'selected.json'),'utf8');
  await compile({...opts(root,[caller('svc/m',async msgs=>{prompts.push(msgs[1].content);return {text:JSON.stringify(requested(prompts.at(-1)!))};})]),lang:'zh'});
  assert.equal(prompts.length,1);assert.match(prompts[0],/冒雨出发C012/);assert.equal(await readFile(join(block(root),'selected.json'),'utf8'),first);
  assert.equal((await json(run(root,'ledger.json'))).chapter_count,23);
  const err=caller('svc/m',async msgs=>{const v=requested(msgs[1].content);if(v.block_id==='B002')throw Error();v.chapter_ledger.at(-1)!.zhanggang='新的第廿二章';return {text:JSON.stringify(v)};});
  await assert.rejects(compile({...opts(root,[err]),force:true}));assert.equal(existsSync(run(root,'ledger.json')),false);
  const bak=(await readdir(join(root,'.inkos/remaster'))).filter(n=>n.startsWith('a.bak-'));assert.equal(bak.length,1);
  assert.equal(await readFile(join(root,'.inkos/remaster',bak[0],'blocks/B001/selected.json'),'utf8'),first);
  assert.equal(existsSync(join(block(root,'B002'),'selected.json')),false);
  const next:string[]=[];await compile(opts(root,[caller('svc/m',async msgs=>{next.push(msgs[1].content);return {text:JSON.stringify(requested(next.at(-1)!))};})]));
  assert.equal(next.length,1);assert.match(next[0],/新的第廿二章/);assert.equal((await json(run(root,'ledger.json'))).chapter_ledger[11].zhanggang,'新的第廿二章');
},book(23)));
test('identity, resolved language and plan preflight leave prior artifacts untouched',async()=>project(async root=>{
  await compile(opts(root));let calls=0;const options=opts(root,[caller('svc/m',async()=>{calls++;throw Error();})]);
  await compile({...options,lang:'zh'});const before=await files(root);
  for(const overrides of [{lang:'en' as const},{blockTokens:10010}]){
    await assert.rejects(compile({...options,...overrides}),/--force/);assert.deepEqual(await files(root),before);
  }
  await writeFile(join(root,'book.txt'),book(1));await assert.rejects(compile(options),/--force/);assert.deepEqual(await files(root),before);assert.equal(calls,0);
},book(3)));
test('corrupt selected fails revalidation; valid one with wrong plan requires --force',async()=>project(async root=>{
  await compile(opts(root));const file=join(block(root),'selected.json'),s=await json(file);s.chapter_ledger[0].emotion_curve.reader=[99];await writeFile(file,JSON.stringify(s));
  await assert.rejects(compile(opts(root,[failing])));assert.equal(existsSync(file),false);assert.equal(existsSync(run(root,'ledger.json')),false);
  await compile(opts(root));const wrong=await json(file); wrong.qa_selfcheck[0].chapter_id='C009';await writeFile(file,JSON.stringify(wrong));
  await assert.rejects(compile(opts(root)),/--force/);assert.equal((await json(file)).qa_selfcheck[0].chapter_id,'C009');
}));
test('aborted calls do not start fallback or leave lock/selected',async()=>project(async root=>{
  const ac=new AbortController();let n=0;const m=caller('s/a',async(_msgs,o)=>{assert.equal(o.signal,ac.signal);ac.abort(Error('cancel'));throw Error();});
  await assert.rejects(compile({...opts(root,[m,caller('s/b',async()=>{n++;throw Error();})]),signal:ac.signal}),/cancel/);
  assert.equal(n,0);assert.equal(existsSync(join(block(root),'selected.json')),false);assert.equal(existsSync(join(root,'.inkos/remaster-locks/a.lock')),false);
}));
test('live, dead, partial locks are not touched; a.lock has a separate writer namespace',async()=>project(async root=>{
  const dir=join(root,'.inkos/remaster-locks'),lock=join(dir,'a.lock');await mkdir(dir,{recursive:true});
  for(const content of ['{"pid":',JSON.stringify({pid:2147483647}),JSON.stringify({pid:process.pid})]){
    await writeFile(lock,content);await assert.rejects(compile({...opts(root),force:true}),e=>{
      const s=String(e);return s.includes(lock)&&s.includes('确认没有进程在跑后手动删除该锁文件')&&s.includes(content===JSON.stringify({pid:2147483647})?'2147483647':content.endsWith('}')?String(process.pid):'未知');});
    assert.equal(await readFile(lock,'utf8'),content);assert.equal(existsSync(run(root)),false);
  }
  await compile({...opts(root),id:'a.lock',force:true});assert.equal((await json(lock)).pid,process.pid);
}));
test('truncated lock with a complete PID reports its liveness but is never reclaimed',async()=>project(async root=>{
  const dir=join(root,'.inkos/remaster-locks'), path=join(dir,'a.lock');
  const content=`{"pid":${process.pid},"started_at":"`;await mkdir(dir,{recursive:true});await writeFile(path,content);
  await assert.rejects(compile({...opts(root),force:true}),e=>String(e).includes(`pid=${process.pid}`)&&String(e).includes('仍在运行=是'));
  assert.equal(await readFile(path,'utf8'),content);assert.equal(existsSync(run(root)),false);
}));
