import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { readFile, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { core } from '../src/inkos.ts';
import { json } from './fixtures.ts';
import { batchDir,map,mapFile,outlineProject,reply,story } from './outline-fixtures.ts';
const cli=fileURLToPath(new URL('../bin/remaster.ts',import.meta.url)),exec=promisify(execFile);
const execute=(args:string[])=>exec(process.execPath,[cli,...args],{timeout:30000});
const read=(path:string)=>readFile(path,'utf8');

test('check-names CLI JSON and human output, code point truncation, empty names, symlinks and missing input',async()=>outlineProject(async root=>{
  const line='🐈'.repeat(119)+'X hidden oLDnAmE',file='roles/sub/hero.md';await writeFile(join(story(root),file),'ok\r\n'+line+'\r\n张三来了');await symlink(join(story(root),file),join(story(root),'alias.md'));await symlink(join(story(root),'roles'),join(story(root),'alias'));
  const args=['check-names','--project',root,'--book','b','--source','a'];const expected=[{file,line:2,name:'OldName',text:'🐈'.repeat(119)+'X'},{file,line:3,name:'张三',text:'张三来了'}];
  assert.deepEqual(JSON.parse((await execute([...args,'--json'])).stdout),{hits:expected});assert.equal((await execute(args)).stdout,expected.map(h=>`${file}:${h.line}: ${h.name} · ${h.text}\n`).join(''));
  await writeFile(join(story(root),file),'safe');assert.equal((await execute(args)).stdout,'未发现源书专名\n');await rename(story(root),story(root)+'-old');await assert.rejects(execute(args),(e:any)=>e.code===1);
}));
test('outline CLI, real book lock retry, pending fingerprints, conflict recovery, SIGINT and credential-free resume',async()=>outlineProject(async root=>{
  const args=['outline','--project',root,'--book','b','--source','a','--volume','1','--models','local/m','--batch','2'];
  let calls=0,title='Ice';const server=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());calls++;const first=body.messages[1].content.includes('第 1 到第 2')?1:3;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:reply(first,first+1,title).text},finish_reason:'stop'}]}));});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const addr=server.address();assert.ok(addr&&typeof addr!=='string');const cfg=join(root,'inkos.json');await writeFile(cfg,JSON.stringify({llm:{services:[{name:'local',service:'custom',baseUrl:`http://127.0.0.1:${addr.port}/v1`,apiFormat:'chat',stream:false}]}}));
    const config=join(story(root),'../book.json');await rename(config,config+'.saved');await assert.rejects(execute(args),(e:any)=>e.code===1&&e.stderr.includes('书不存在'));assert.equal(calls,0);await rename(config+'.saved',config);
    const path=mapFile(root),selected=join(batchDir(root,'1-2'),'selected.json');assert.equal((await execute(args)).stdout,path+'\n');const old=await read(path);assert.equal(calls,2);
    assert.deepEqual(Array.from(old.matchAll(/^<!-- remaster:chapter (\d+) -->$/gm),m=>+m[1]),[1,2,3,4]);assert.equal(old.replace(/^<!-- remaster:chapter (\d+) -->\n[\s\S]*?^<!-- \/remaster:chapter \1 -->\n/gm,''),map);
    for(const batch of ['1-2','3-4']) assert.equal((await json(join(batchDir(root,batch),'selected.json'))).written,true);
    const state=new (await core()).StateManager(root);const release=await state.acquireBookLock('b');const limited=[...args,'--chapters','1-2'];title='Fresh';
    try{const start=performance.now();await assert.rejects(execute([...limited,'--force']),(e:any)=>e.code===1&&/lock|锁/i.test(e.stderr));assert.ok(performance.now()-start>=8000);assert.equal(await read(path),old);const pending=await json(selected);assert.equal(pending.written,false);assert.equal(pending.replaces['1'],'sha256:'+createHash('sha256').update(old.split('<!-- remaster:chapter 1 -->\n')[1].split('<!-- /remaster:chapter 1 -->')[0]).digest('hex'));}finally{await release();}
    const edited=old.replace('### Chapter 2 · Ice','### Chapter 2 · Author');await writeFile(path,edited);await assert.rejects(execute(limited),(e:any)=>e.code===1&&e.stderr.includes('冲突'));assert.equal(await read(path),edited);assert.equal(calls,3);
    await writeFile(path,old);await rename(cfg,cfg+'.saved');await execute(limited);assert.match(await read(path),/### Chapter 2 · Fresh/);assert.equal((await json(selected)).written,true);const ino=(await stat(path,{bigint:true})).ino;await execute(args);assert.equal((await stat(path,{bigint:true})).ino,ino);assert.equal(calls,3);await rename(cfg+'.saved',cfg);
    const release2=await state.acquireBookLock('b');try{const proc=spawn(process.execPath,[cli,...args,'--force']);const exit=once(proc,'exit');const before=await read(path);
      const deadline=Date.now()+5000;let saved=false;while(Date.now()<deadline){if(existsSync(selected)&&(await json(selected)).written===false){saved=true;break;}await delay(20);}assert.equal(saved,true);proc.kill('SIGINT');assert.deepEqual(await exit,[1,null]);assert.equal((await json(selected)).written,false);assert.equal(calls,4);assert.equal(await read(path),before);assert.equal(existsSync(join(root,'.inkos/remaster-locks/outline/b.lock')),false);
    }finally{await release2();}
  }finally{server.close();}
}));
