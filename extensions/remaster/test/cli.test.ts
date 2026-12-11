import { layerReply } from './layer-fixtures.ts';
import { core } from '../src/inkos.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { book, ids, json, project, requested, run, snapshot } from './fixtures.ts';
const cli=fileURLToPath(new URL('../bin/remaster.ts',import.meta.url));
const exec=promisify(execFile);
test('CLI requires models and id, rejects unknown flags and invalid language',async()=>project(async root=>{
  const base=[cli,'compile','--project',root,'--input',join(root,'book.txt')];
  for(const [extra,pattern] of [[['--models','s/m'],/--id/],[['--id','x'],/--models/],[['--oops'],/oops/],[['--id','a','--models','s/m','--lang','xx'],/lang/]] as const){
    await assert.rejects(exec(process.execPath,[...base,...extra]),(e:any)=>e.code===1&&pattern.test(e.stderr));
  }
  assert.equal(existsSync(run(root)),false);
}));
test('CLI + real core: 30 chapters, service-specific auth/headers, live writer lock and zero-call resume',async()=>project(async root=>{
  const key='test-secret-9a215', builtinKey='test-builtin-9b127';
  const args=[cli,'compile','--project',root,'--input',join(root,'book.txt'),'--id','a','--models','kkaiapi/bad,local/team/ledger','--genre','cn-sweet-romance'];
  const execute=(...more:string[])=>exec(process.execPath,[...args,...more],{cwd:root,timeout:25000,env:{...process.env,INKOS_LLM_HEADERS:'{"X-Injected":"env-poison"}'}});
  let checkedLock=false;const requests:{path:string,headers:Record<string,unknown>,body:any}[]=[];
  let serverError:unknown; const server=createServer(async(req,res)=>{
    try{
      const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks).toString());
      requests.push({path:req.url!,headers:req.headers,body});res.setHeader('Content-Type','application/json');
      if(!checkedLock){
        checkedLock=true;const path=join(root,'.inkos/remaster-locks/a.lock'),lock=await readFile(path,'utf8');
        const {pid,started_at}=JSON.parse(lock);assert.ok(pid>0&&Date.parse(started_at));
        await assert.rejects(execute('--force'),(e:any)=>e.code===1&&e.stderr.includes(path)&&e.stderr.includes(String(pid))&&e.stderr.includes('确认没有进程在跑后手动删除该锁文件'));
        assert.equal(await readFile(path,'utf8'),lock);assert.deepEqual(await readdir(join(root,'.inkos/remaster')),['a']);
      }
      if(body.model==='bad') {res.statusCode=401;res.end(JSON.stringify({error:{message:builtinKey}}));return;}
      const layer=layerReply(body.messages[1].content);
      if(layer){res.end(JSON.stringify({choices:[{message:{role:"assistant",content:JSON.stringify(layer)},finish_reason:"stop"}]}));return;}
      const data=requested(body.messages.find((m:any)=>m.role==='user').content);
      data.chapter_ledger.reverse();data.chapter_ledger[0].zhanggang+=' '+key;
      data.chapter_ledger[0].title+=' 服务回显'+key; // even a provider echo must stay out of artifacts
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(data).replace('服务回显'+key,'服务回显\\u0074'+key.slice(1))},finish_reason:'stop'}],usage:{prompt_tokens:32,completion_tokens:50,total_tokens:82}}));
    }catch(e){serverError=e;res.statusCode=400;res.end('{}');}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const address=server.address();assert.ok(address&&typeof address!=='string');const url=`http://127.0.0.1:${address.port}`;
    const config=JSON.stringify({llm:{headers:{'X-Top':'top-poison'},services:[{service:'custom',name:'local',baseUrl:url+'/good/v1',apiFormat:'chat',stream:false},{service:'kkaiapi',baseUrl:url+'/bad/v1',apiFormat:'chat',stream:false}]}});
    const secrets=JSON.stringify({services:{'custom:local':{apiKey:key},kkaiapi:{apiKey:builtinKey}}});await mkdir(join(root,'.inkos'));await writeFile(join(root,'inkos.json'),config);await writeFile(join(root,'.inkos/secrets.json'),secrets);
    try{assert.equal((await execute()).stdout.trim(),join(root,'works/a/source/source-ir.md'));}catch(e){throw serverError??e;}
    assert.equal(serverError,undefined);assert.equal(requests.length,4);
    assert.deepEqual(requests.map(r=>r.body.model),Array(4).fill('team/ledger'));
    for(const {body,path,headers} of requests){const bad=body.model==='bad';assert.equal(path,(bad?'/bad':'/good')+'/v1/chat/completions');assert.equal(headers.authorization,'Bearer '+(bad?builtinKey:key));assert.doesNotMatch(JSON.stringify(headers),/env-poison|top-poison/);assert.equal(body.stream,false);}
    for (const id of ['B001','B002']) {
      const rejected=await json(run(root,'blocks',id,'kkaiapi__bad.report.json'));
      assert.equal(rejected.ok,false);assert.equal(rejected.failure,'call_error');
      assert.match(rejected.details.join(' '),/请在 InkOS 模型配置里把该服务添加为自定义服务/);
      assert.equal(existsSync(run(root,'blocks',id,'kkaiapi__bad.raw.txt')),false);
    }
    const good=requests.filter(r=>r.body.model==='team/ledger');
    assert.match(good[0].body.messages[0].content,/题材插件 · 中文现代甜宠/);assert.match(good[1].body.messages[1].content,/冒雨出发C022/);
    const ledger=await json(run(root,'ledger.json')),source=await json(run(root,'source.json'));
    assert.deepEqual(ledger.chapter_ledger.map((r:any)=>r.chapter_id),ids(30));assert.deepEqual(ledger.qa_selfcheck.map((r:any)=>r.chapter_id),ids(30));assert.equal(ledger.source_id,'a');assert.equal(ledger.language,'zh');assert.equal(ledger.chapter_count,30);
    assert.deepEqual(ledger.blocks,[{block_id:'B001',chapter_range:'C001-C022',base:'local/team/ledger'},{block_id:'B002',chapter_range:'C023-C030',base:'local/team/ledger'}]);
    assert.equal(source.input_sha256,createHash('sha256').update(book(30)).digest('hex'));assert.equal(source.input_sha256,ledger.input_sha256);assert.equal(source.input_path,join(root,'book.txt'));assert.ok(Date.parse(source.created_at));assert.equal(source.chapter_count,30);
    assert.equal((await readFile(run(root,'chapters/C030.txt'),'utf8')).trim(),'第30章 标题C030\n藏在井里的秘密C030');
    const artifacts=JSON.stringify(await snapshot(run(root)));assert.ok(!artifacts.includes(key)&&!artifacts.includes(builtinKey));
    const {loadWorkManifest}=await core();
    const manifest=await loadWorkManifest(root,'a');
    assert.equal(manifest.profileId,'remaster-source');assert.equal(manifest.title,'源书拆解：a');assert.equal(manifest.language,'zh');
    assert.deepEqual(manifest.artifacts.map(a=>{const r=a.revisions.find(r=>r.id===a.currentRevisionId);assert.equal(r?.status,'current');return r?.path;}).sort(),['source/adaptation-plan.md','source/recommendation.md','source/source-ir.md']);
    const ir=join(root,'works/a/source/source-ir.md'),irTime=(await stat(ir)).mtimeMs;
    const md=await readFile(ir,'utf8');assert.match(md,/^### C030 第30章 标题C030$/m);assert.ok(!md.includes(key)&&!md.includes(builtinKey));
    const history=await readFile(run(root,'runs.jsonl'),'utf8');
    const logs=history.trim().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(logs.filter(r=>!r.block.startsWith('B')).map(r=>[r.block,r.ref,r.ok]),['characters','story'].flatMap(b=>[[b,'kkaiapi/bad',false],[b,'local/team/ledger',true]]));
    await execute('--lang','zh');assert.equal(requests.length,4);assert.equal(await readFile(join(root,'inkos.json'),'utf8'),config);assert.equal(await readFile(join(root,'.inkos/secrets.json'),'utf8'),secrets);assert.equal(existsSync(join(root,'works')),true);assert.deepEqual((await loadWorkManifest(root,'a')).artifacts,manifest.artifacts);
    assert.equal(await readFile(run(root,'runs.jsonl'),'utf8'),history);assert.equal((await stat(ir)).mtimeMs,irTime);assert.equal(await readFile(ir,'utf8'),md);
  }finally{server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
},book(30)));
