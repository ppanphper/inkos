import { layerReply } from './layer-fixtures.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { compile } from '../src/compile.ts';
import { recoverJson } from '../src/recovery.ts';
import { planBlocks, prepareSource } from '../src/source.ts';
import { caller, json, opts, project, requested, run, snapshot } from './fixtures.ts';

const cli = fileURLToPath(new URL('../bin/remaster.ts',import.meta.url));
const exec = promisify(execFile);

test('custom endpoints: optional key uses local, required key fails before HTTP, upstream report is redacted', async()=>project(async root=>{
  const credential = 'fixture-only-token-7289', envSecret = 'fixture-openai-global-3824';
  const headers: {url:string; values:string; auth?:string}[] = [];
  let echoedSystem = '', echoedTask = '';
  const server = createServer(async(req,res)=>{
    headers.push({url:req.url!,values:JSON.stringify(req.headers),auth:req.headers.authorization});
    const chunks=[]; for await(const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    res.setHeader('Content-Type','application/json');
    const layer = layerReply(body.messages[1].content);
    if (layer) {res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(layer)},finish_reason:'stop'}]})); return;}
    if (req.url?.startsWith('/required/')) { res.writeHead(401); res.end('{}'); return; }
    if (req.url?.startsWith('/echo/')) {
      res.statusCode = 422;
      if (body.model==='messages') {
        echoedSystem = body.messages[0].content.split('\n')[0];
        echoedTask = body.messages[1].content.split('\n')[0];
        // A validation service may echo the whole request with no 'body:' label.
        res.end(JSON.stringify({error:{message:`echo-validation: ${JSON.stringify({messages:body.messages})} ${credential}`}}));
        return;
      }
      const message=body.model==='dump' ? `格式无效 ${credential}\nRequest headers: X-Trace: header-marker\nRequest body: body-marker` : `额度不足 ${credential} ${'🌙'.repeat(320)}不应记录尾部`;
      res.end(JSON.stringify({error:{message}}));
    } else {
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(requested(body.messages[1].content))},finish_reason:'stop'}]}));
    }
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  try {
    const addr=server.address(); assert.ok(addr && typeof addr !== 'string');
    const url=`http://127.0.0.1:${addr.port}`;
    const service=(name:string,apiFormat='chat')=>({service:'custom',name,baseUrl:`${url}/${name}/v1`,apiFormat,stream:false});
    await mkdir(join(root,'.inkos'));
    await writeFile(join(root,'inkos.json'),JSON.stringify({llm:{services:[service('required','anthropic'),service('echo'),service('optional')]}}));
    await writeFile(join(root,'.inkos/secrets.json'),JSON.stringify({services:{'custom:echo':{apiKey:credential}}}));
    await exec(process.execPath,[cli,'compile','--project',root,'--input',join(root,'book.txt'),'--id','a','--models','required/m,echo/m,echo/dump,echo/messages,optional/m'],{
      cwd:root,timeout:20000,env:{...process.env,OPENAI_API_KEY:envSecret,CUSTOM_OPTIONAL_API_KEY:'',CUSTOM_REQUIRED_API_KEY:''},
    });
    assert.deepEqual(headers.map(h=>[h.url,h.auth]),[['/echo/v1/chat/completions','Bearer '+credential],['/echo/v1/chat/completions','Bearer '+credential],['/echo/v1/chat/completions','Bearer '+credential],['/optional/v1/chat/completions','Bearer local'],['/echo/v1/chat/completions','Bearer '+credential],['/echo/v1/chat/completions','Bearer '+credential]]);
    assert.ok(headers.every(h=>!h.values.includes(envSecret)));
    const block=run(root,'blocks/B001');
    const required=await json(join(block,'required__m.report.json'));
    assert.equal(required.failure,'call_error'); assert.match(required.details.join(' '),/密钥/);
    const runs=(await readFile(run(root,'runs.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line)).filter(r=>r.block.startsWith('B'));
    const expected=['LLMProviderRequestError (HTTP 422): 模型服务调用失败'];
    for (const model of ['m','dump','messages']) {
      const report=await json(join(block,`echo__${model}.report.json`));
      assert.equal(report.failure,'call_error'); assert.deepEqual(report.details,expected);
      const line=runs.find(r=>r.ref===`echo/${model}`);
      assert.equal(line.failure,'call_error'); assert.deepEqual(line.details,expected);
      assert.equal(existsSync(join(block,`echo__${model}.raw.txt`)),false);
      assert.equal(existsSync(join(block,`echo__${model}.json`)),false);
    }
    assert.ok(echoedSystem.length>4 && echoedTask.length>4);
    const artifacts=Object.values(await snapshot(run(root))).join('\n');
    assert.doesNotMatch(artifacts,/额度不足|格式无效|🌙|不应记录尾部|header-marker|body-marker|echo-validation/);
    for (const forbidden of [echoedSystem,echoedTask,credential,envSecret]) assert.ok(!artifacts.includes(forbidden));
    assert.equal((await json(join(block,'selected.json'))).meta.base,'optional/m');
  } finally { server.closeAllConnections(); await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve())); }
}));

test('source file and prompt retain original headings, including 第0章 without a subtitle',async()=>project(async root=>{
  let prompt=''; const m=caller('svc/m',async messages=>{
    prompt=messages[1].content; return {text:JSON.stringify(requested(prompt))};
  });
  await compile(opts(root,[m]));
  for (const [id,heading,content] of [['C001','第0章','零号正文'],['C002','  ## Chapter IV.  Arrival  ','后续正文']]) {
    assert.equal(await readFile(run(root,'chapters',id+'.txt'),'utf8'),`${heading}\n${content}\n`);
    assert.ok(prompt.includes(`${id} ${heading}\n${content}`));
  }
},'序言\r\n第0章\r\n零号正文\r\n第1章 空章\r\n\r\n  ## Chapter IV.  Arrival  \r\n后续正文'));

test('remove external thought spans without altering literal tags or escaped quotes in JSON strings',()=>{
  const value={'<think>键</think>':['前缀\\"}<think>原样</think>{','<think>'], nested:{s:'</think>'}};
  const json=JSON.stringify(value);
  assert.deepEqual(recoverJson(`<think>{"discard":true}</think>\n\`\`\`json\n${json}\n\`\`\`\n<ThInK>尾注 {}</ThInK>`),value);
  assert.deepEqual(recoverJson(json),value);
});

test('a quoted <think> in leading prose does not pair with a closing tag inside the ledger',()=>{
  const value={zhanggang:'她<think>藏好</think>药瓶'};
  assert.deepEqual(recoverJson('以下 JSON（保留原文的 "<think>" 标签）：'+JSON.stringify(value)),value);
});

test('recover the ledger before a trailing thought with braces even when its outline has unescaped quotes',()=>{
  const dirty='{"chapter_ledger":[{"zhanggang":"她喊"先打开{木匣"再走，原话是<think>秘密</think>。"}]}';
  const reply=`<think>草稿 {"version":0}</think>\n${dirty}\n<think>校验 {"valid":true}</think>`;
  assert.deepEqual(recoverJson(reply),{chapter_ledger:[{zhanggang:'她喊”先打开{木匣”再走，原话是<think>秘密</think>。'}]});
});

test('untrusted error names and messages are not a persistence channel',async()=>project(async root=>{
  const m=caller('svc/m',async()=>{throw {name:'private-token-in-name',statusCode:418,message:'private-message'};});
  await assert.rejects(compile(opts(root,[m])));
  const report=await json(run(root,'blocks/B001/svc__m.report.json'));
  assert.deepEqual(report.details,['Error (HTTP 418): 模型服务调用失败']);
  const log=(await readFile(run(root,'runs.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line)).filter(r=>r.block.startsWith('B'));
  assert.deepEqual(log.map(r=>r.round),[1,2]);
  for (const r of log) {assert.equal(r.failure,'call_error');assert.deepEqual(r.details,report.details);}
  assert.deepEqual((await json(run(root,'blocks/B001/svc__m.r2.report.json'))).details,report.details);
  assert.doesNotMatch(JSON.stringify(await snapshot(run(root))),/private-token-in-name|private-message/);
}));

test('resume interrupted initialization without --force; never reuse stale chapter text',async()=>project(async root=>{
  await mkdir(run(root,'chapters'),{recursive:true}); await mkdir(run(root,'blocks/B001'),{recursive:true});
  await writeFile(run(root,'chapters/C001.txt'),'旧标题\n残留片段');
  await writeFile(run(root,'chapters/C002.txt'),'另一部书的第二章');
  await compile(opts(root));
  assert.equal((await json(run(root,'source.json'))).chapter_count,1);
  assert.deepEqual(await readdir(run(root,'chapters')),['C001.txt']);
  assert.equal(await readFile(run(root,'chapters/C001.txt'),'utf8'),'第0章\n新正文\n');
  assert.equal((await json(run(root,'ledger.json'))).chapter_ledger[0].chapter_id,'C001');
  assert.deepEqual(await readdir(dirname(run(root))),['a']);
},'第0章\n新正文'));

for (const artifact of ['blocks/B007/selected.json','ledger.json','runs.jsonl','characters.json','story.json','forbidden-names.json']) {
  test(`source.json missing alongside ${artifact} still requires --force`,async()=>project(async root=>{
    const file=run(root,artifact); await mkdir(dirname(file),{recursive:true}); await writeFile(file,'');
    await mkdir(run(root,'chapters'),{recursive:true});
    await writeFile(run(root,'chapters/C002.txt'),'必须保留');
    const before=await snapshot(run(root)); let calls=0;
    await assert.rejects(compile(opts(root,[caller('svc/m',async()=>{calls++; throw Error();})])),/--force/);
    assert.equal(calls,0); assert.deepEqual(await snapshot(run(root)),before);
    assert.equal(existsSync(run(root,'source.json')),false);
  }));
}

test('rebalance only the final pair, keeping both token budgets and the hard chapter cap',async()=>{
  const plan=async(texts:string[],limit:number)=>{
    const {chapters}=await prepareSource(Buffer.from(texts.map((s,i)=>`第${i}章\n${s}`).join('\n')));
    const blocks=planBlocks(chapters,limit);
    assert.deepEqual(blocks.flatMap(b=>b.chapters.map(c=>c.id)),chapters.map(c=>c.id));
    return blocks.map(b=>b.chapters.length);
  };
  assert.deepEqual(await plan(Array(20).fill('文'.repeat(3100)),90000),[10,10]); // greedy: 19+1
  assert.deepEqual(await plan(Array(45).fill('文'),90000),[22,12,11]);
  assert.deepEqual(await plan(['一','二','三','四','长'.repeat(10)],10013),[4,1]);
});
