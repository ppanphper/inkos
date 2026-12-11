import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { startRemasterStudio } from '../src/studio-host.ts';
import { project } from './fixtures.ts';

test('chunked oversize and interrupted uploads leave neither input nor process; the same ID can retry',()=>project(async root=>{
  await writeFile(join(root,'inkos.json'),JSON.stringify({name:'uploads',version:'0.1.0'}));
  const skill=join(root,'skills/inkos-remaster');await mkdir(skill,{recursive:true});await writeFile(join(skill,'SKILL.md'),'作者自定义');
  const host=await startRemasterStudio({root,port:0});
  const url=`http://127.0.0.1:${host.port}/ext/remaster/api/compile`,headers={'content-type':'multipart/form-data; boundary=chunk','transfer-encoding':'chunked'};
  const prefix='--chunk\r\nContent-Disposition: form-data; name="id"\r\n\r\nstream\r\n--chunk\r\nContent-Disposition: form-data; name="models"\r\n\r\nlocal/m\r\n--chunk\r\nContent-Disposition: form-data; name="file"; filename="b.txt"\r\n\r\n';
  try{
    assert.equal(await readFile(join(skill,'SKILL.md'),'utf8'),'作者自定义');assert.ok(existsSync(join(root,'.inkos/profiles/remaster-source.json')));
    const req=request(url,{method:'POST',headers});const status=new Promise<number|undefined>((resolve,reject)=>{req.on('response',res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);});
    req.write(prefix);const chunk=Buffer.alloc(1024*1024,97);
    for(let i=0;i<64;i++)if(!req.write(chunk))await once(req,'drain');req.end('\r\n--chunk--\r\n');
    assert.equal(await status,413);
    const partial=request(url,{method:'POST',headers});partial.on('error',()=>{});
    await new Promise<void>(r=>partial.write(prefix+'partial',()=>r()));const closed=new Promise<void>(r=>partial.once('close',r));partial.destroy();await closed;
    assert.equal(existsSync(join(root,'.inkos/remaster-inputs/stream.txt')),false);assert.equal(existsSync(join(root,'.inkos/remaster-logs/compile/stream.log')),false);
    const form=new FormData();form.set('id','stream');form.set('models','local/m');form.set('file',new Blob(['no chapters']),'b.txt');
    assert.equal((await fetch(url,{method:'POST',body:form})).status,202);
  }finally{await host.close();}
}));
