import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { book, project } from './fixtures.ts';
import { outlineProject } from './outline-fixtures.ts';

async function waitFor(ready:()=>Promise<boolean>){
  const end=Date.now()+15000;
  while(!await ready()){if(Date.now()>=end)assert.fail('等待子进程超时');await sleep(40);}
}
test('CLI signal shuts down a real outline; stopping a similarly named compile cannot stop that outline',()=>outlineProject(async root=>{
  let calls=0;
  const model=createServer(async(req)=>{for await(const _chunk of req){/* drain fake model request */}calls++;});
  model.listen(0,'127.0.0.1');await once(model,'listening');
  try{
    const addr=model.address();assert.ok(addr&&typeof addr!=='string');
    const service={service:'custom',name:'local',baseUrl:`http://127.0.0.1:${addr.port}/v1`,apiFormat:'chat',stream:false};
    await writeFile(join(root,'inkos.json'),JSON.stringify({name:'signal-test',version:'0.1.0',llm:{services:[service]}}));
    await writeFile(join(root,'.inkos/secrets.json'),JSON.stringify({services:{'custom:local':{apiKey:'local-test'}}}));
    const proc=spawn(process.execPath,[fileURLToPath(new URL('../bin/studio.ts',import.meta.url))],{cwd:root,env:{...process.env,INKOS_PROJECT_ROOT:root,INKOS_STUDIO_PORT:'0'},stdio:['ignore','pipe','pipe']});
    let output='';proc.stdout.on('data',s=>output+=s);proc.stderr.on('data',s=>output+=s);const exit=once(proc,'close');
    try{
      await waitFor(async()=>{assert.equal(proc.exitCode,null,output);return /running on http:\/\/127\.0\.0\.1:\d+/.test(output);});
      const base=/running on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)![1]+'/ext/remaster/api/';
      const args={book:'b',source:'a',volume:1,batch:2,models:['local/m']};
      const post=(p:string,obj:unknown)=>fetch(base+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(obj)});
      assert.equal((await post('outline',args)).status,202);
      const f=new FormData();f.set('id','outline-b');f.set('models','local/m');f.set('file',new Blob([book(1)]),'one.txt');
      assert.equal((await fetch(base+'compile',{method:'POST',body:f})).status,202);
      await waitFor(async()=>calls===2);
      const lock=join(root,'.inkos/remaster-locks'),outlineLock=join(lock,'outline/b.lock');assert.ok(existsSync(outlineLock)&&existsSync(join(lock,'outline-b.lock')));
      assert.equal((await post('outline',{...args,book:'B'})).status,409);
      assert.equal((await post('sources/outline-b/stop',{})).status,202);
      await waitFor(async()=>(await (await fetch(base+'sources/outline-b')).json()).status==='stopped');
      const summary=await (await fetch(base+'outline/b')).json();assert.equal(summary.running,true);assert.equal(summary.exit,null);assert.ok(existsSync(outlineLock));
      const names=await fetch(base+'check-names?book=b&source=a');assert.equal(names.status,200);assert.ok(Array.isArray((await names.json()).hits));
      proc.kill('SIGTERM');assert.deepEqual(await exit,[0,null]);
      assert.equal(existsSync(join(lock,'outline-b.lock')),false);assert.equal(existsSync(outlineLock),false);
      for(const file of ['compile/outline-b','outline/b'])assert.match(await readFile(join(root,`.inkos/remaster-logs/${file}.log`),'utf8'),/# exit stopped\n$/);
    }finally{if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGTERM');await exit;}
  }finally{model.closeAllConnections();await new Promise<void>(r=>model.close(()=>r()));}
}));


test('a relocated extension without Studio dist fails before listening, with the build command',()=>project(async root=>{
  const extension=join(root,'extensions/remaster');await mkdir(join(extension,'bin'),{recursive:true});
  await cp(new URL('../src',import.meta.url),join(extension,'src'),{recursive:true});
  const bin=join(extension,'bin/studio.ts');await cp(new URL('../bin/studio.ts',import.meta.url),bin);
  await assert.rejects(promisify(execFile)(process.execPath,[bin,'--port','0'],{cwd:root,timeout:6000}),error=>{
    const e=error as Error&{code:number;stdout:string;stderr:string};assert.equal(e.code,1);assert.doesNotMatch(e.stdout,/running on/);assert.match(e.stderr,/先执行 pnpm --filter @actalk\/inkos-studio build/);return true;
  });
  assert.equal(existsSync(join(root,'.inkos')),false);
}));
