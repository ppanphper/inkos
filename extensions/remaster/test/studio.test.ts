import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startRemasterStudio } from '../src/studio-host.ts';
import { book, project, requested } from './fixtures.ts';
import { layerReply } from './layer-fixtures.ts';

const sha=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
async function until<T>(read:()=>Promise<T>,ready:(value:T)=>boolean){
  const end=Date.now()+22000;
  for(;;){const value=await read();if(ready(value))return value;if(Date.now()>end)assert.fail('等待超时：'+JSON.stringify(value));await sleep(40);}
}
function upload(id:string,file?:string,force=false){
  const f=new FormData();f.set('id',id);f.set('models','local/test');if(file!==undefined)f.set('file',new Blob([file]),'book.txt');if(force)f.set('force','true');return f;
}
test('real Studio and CLI: static boundaries, compile, exclusive ownership, rollback and resume',()=>project(async root=>{
  let hold=false,bad=false,calls=0;
  const llm=createServer(async(req,res)=>{
    const chunks=[];for await(const c of req)chunks.push(c);
    calls++;if(hold)return;
    const prompt=JSON.parse(Buffer.concat(chunks).toString()).messages[1].content;
    const content=bad?'{}':JSON.stringify(layerReply(prompt)??requested(prompt));
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:'stop'}]}));
  });
  llm.listen(0,'127.0.0.1');await once(llm,'listening');
  try{
    const addr=llm.address();assert.ok(addr&&typeof addr!=='string');
    const ink=join(root,'.inkos'),inputs=join(ink,'remaster-inputs');
    await mkdir(join(ink,'profiles'),{recursive:true});const profile=join(ink,'profiles/remaster-source.json');
    const custom=JSON.stringify({...JSON.parse(await readFile(new URL('../profiles/remaster-source.json',import.meta.url),'utf8')),description:'作者版'});await writeFile(profile,custom);
    const config={name:'studio-test',version:'0.1.0',llm:{services:[{service:'custom',name:'local',baseUrl:`http://127.0.0.1:${addr.port}/v1`,apiFormat:'chat',stream:false,models:['test']}]}};
    await writeFile(join(root,'inkos.json'),JSON.stringify(config));await writeFile(join(ink,'secrets.json'),JSON.stringify({services:{'custom:local':{apiKey:'test-secret'}}}));
    const ui=join(root,'test-ui');await cp(new URL('../ui',import.meta.url),ui,{recursive:true});await symlink(join(root,'book.txt'),join(ui,'outside'));
    const host=await startRemasterStudio({root,port:0,uiDir:ui});
    const base=`http://127.0.0.1:${host.port}`,api=(p:string,init?:RequestInit)=>fetch(base+'/ext/remaster/api/'+p,init);
    const post=(p:string,obj:unknown)=>api(p,{method:'POST',body:JSON.stringify(obj),headers:{'content-type':'application/json'}});
    const compile=(id:string,file?:string,force=false)=>api('compile',{method:'POST',body:upload(id,file,force)});
    const detail=(id:string)=>api('sources/'+id).then(r=>r.json());
    const finished=(id:string)=>until(()=>detail(id),d=>d.status&&d.status!=='running');
    try{
      assert.equal(await readFile(profile,'utf8'),custom);assert.ok(existsSync(join(root,'skills/inkos-remaster/SKILL.md')));
      assert.match(await (await fetch(base)).text(),/<script type="module" src="\/ext\/remaster\/ui\/entry.js"><\/script>/);
      assert.deepEqual(await (await fetch(base+'/api/v1/books')).json(),{books:[],incompleteWorkIds:[]});
      for(const path of ['/ext/remaster','/ext/remaster/','/ext/remaster/ui']){const r=await fetch(base+path,{redirect:'manual'});assert.equal(r.status,302);assert.equal(r.headers.get('location'),'/ext/remaster/ui/');}
      const panel=await (await fetch(base+'/ext/remaster/ui/')).text();assert.match(panel,/<link[^>]+rel="stylesheet"[^>]+href="\/assets\/[^">]+\.css"/);assert.doesNotMatch(panel,/<!--STUDIO_CSS-->/);
      for(const path of ['..%2fpackage.json','outside'])assert.equal((await fetch(base+'/ext/remaster/ui/'+path)).status,404);
      const rawGet=(path:string,headers:Record<string,string>={})=>new Promise<number|undefined>((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:host.port,path,headers},res=>{res.resume();resolve(res.statusCode);});req.once('error',reject);req.end();});
      for(const path of ['../../package.json','%2e%2e/%2e%2e/package.json'])assert.equal(await rawGet('/ext/remaster/ui/'+path),404);
      assert.equal(await rawGet('/ext/remaster/api/sources',{Host:'not-local.example'}),403);assert.equal((await api('models',{headers:{Origin:'http://other.example'}})).status,403);
      assert.deepEqual(await (await api('models')).json(),{services:[{name:'local',models:['test']}]});
      config.llm.services[0].models.push('extra');await writeFile(join(root,'inkos.json'),JSON.stringify(config));assert.deepEqual((await (await api('models')).json()).services[0].models,['test','extra']);
      const list=async()=>(await (await api('sources')).json()).sources;
      const A=book(3);const results=await Promise.all([compile('demo',A),compile('demo',A)]);assert.deepEqual(results.map(r=>r.status).sort(),[202,409]);
      await until(list,l=>l.some((s:{status:string})=>s.status==='done'));
      const d=await detail('demo');assert.equal(d.has_work,true);assert.equal(d.covered,3);assert.equal(d.blocks[0].selected,true);assert.equal(d.blocks[0].reports[0].round,1);assert.ok(Array.isArray(d.blocks[0].reports[0].details));assert.match(d.log,/# exit 0$/);
      assert.equal((await compile('demo','other')).status,409);assert.equal(await readFile(join(inputs,'demo.txt'),'utf8'),A);
      await writeFile(join(inputs,'demo.prev.txt'),'独立作品');
      assert.equal((await compile('demo','no headings',true)).status,202);const failed=await finished('demo');assert.match(failed.log,/切章异常/);assert.match(failed.log,/# exit 1$/);
      assert.equal(sha(await readFile(join(inputs,'demo.txt'))),sha(A));assert.equal(await readFile(join(inputs,'demo.prev.txt'),'utf8'),'独立作品');
      assert.equal((await post('sources/demo/resume',{models:['local/test']})).status,202);assert.match((await finished('demo')).log,/# exit 0$/);
      let r=await post('sources/demo/resume',{models:['local/test']});assert.equal(r.status,202);assert.equal((await post('sources/demo/stop',{})).status,202);const stopped=await finished('demo');assert.equal(stopped.stage,'done');assert.equal(stopped.status,'stopped');assert.equal(stopped.has_work,true);
      const B=book(4);bad=true;assert.equal((await compile('demo',B,true)).status,202);const retry=await finished('demo');assert.equal(retry.status,'failed');assert.equal(retry.stage,'ledger');assert.equal(retry.has_work,true);assert.equal(sha(await readFile(join(inputs,'demo.txt'))),sha(B));bad=false;
      const empty=upload('demo');empty.set('file',new Blob([]),'');assert.equal((await api('compile',{method:'POST',body:empty})).status,202);assert.equal((await finished('demo')).status,'done');assert.equal(await readFile(join(inputs,'demo.txt'),'utf8'),B);
      assert.equal((await compile('early','no headings')).status,202);assert.match((await finished('early')).log,/切章异常/);assert.ok((await list()).some((s:{id:string})=>s.id==='early'));assert.equal((await compile('early',A)).status,409);assert.equal(await readFile(join(inputs,'early.txt'),'utf8'),'no headings');
      const lock=join(ink,'remaster-locks/other.lock');await writeFile(lock,JSON.stringify({pid:process.pid}));assert.equal((await detail('other')).status,'running');assert.equal((await post('sources/other/stop',{})).status,409);assert.equal((await compile('other',A)).status,409);assert.equal(existsSync(join(inputs,'other.txt')),false);
      hold=true;const before=calls;assert.equal((await compile('outline-demo',A)).status,202);await until(async()=>calls,n=>n>before);assert.equal((await compile('OUTLINE-Demo',A)).status,409);
      r=await post('outline',{book:'demo',source:'demo',volume:1,models:['local/test']});assert.equal(r.status,202);assert.equal((await post('sources/outline-demo/stop',{})).status,202);assert.match((await finished('outline-demo')).log,/# exit stopped$/);assert.equal(existsSync(join(ink,'remaster-locks/outline-demo.lock')),false);
      const outline=await until(async()=>(await api('outline/demo')).json(),o=>!o.running);assert.equal(outline.exit,1);assert.match(outline.log,/outline/);assert.doesNotMatch(outline.log,/# exit stopped/);
      assert.equal((await api('check-names?book=demo&source=demo')).status,500);assert.equal((await post('sources/demo/resume',{models:'local/test'})).status,400);
      assert.equal((await api('sources/bad%2Fname')).status,400);assert.equal((await api('sources/missing')).status,404);assert.equal((await api('sources/draft.bak-notes')).status,400);
      await rm(join(ink,'remaster-logs'),{recursive:true});await project(async other=>{
        await mkdir(join(other,'compile'));const target=join(other,'compile/hazard.log');await writeFile(target,'untouched');await symlink(other,join(ink,'remaster-logs'));
        assert.ok(!(await compile('hazard',A)).ok);assert.equal(await readFile(target,'utf8'),'untouched');assert.equal(existsSync(join(inputs,'hazard.txt')),false);
      });
    }finally{await host.close();}
  }finally{llm.closeAllConnections();await new Promise<void>(r=>llm.close(()=>r()));}
}));
