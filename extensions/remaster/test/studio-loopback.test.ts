import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { project } from './fixtures.ts';
import { normalizeStudioBind, startRemasterStudio } from '../src/studio-host.ts';

test('Studio Host policy recognizes equivalent IPv6 and IPv4 loopback binds only',()=>{
  for(const input of ['0:0:0:0:0:0:0:1','::1','[::1]','::1%lo0'])assert.equal(normalizeStudioBind(input).policy,'::1');
  assert.equal(normalizeStudioBind('127.12.34.56').policy,'127.0.0.1');
  for(const host of ['0.0.0.0','::','192.168.1.10','127.example'])assert.equal(normalizeStudioBind(host).policy,host);
});


test('expanded IPv6 loopback runs the Studio Host middleware on extension routes',()=>project(async root=>{
  await writeFile(join(root,'inkos.json'),JSON.stringify({name:'ipv6',version:'0.1.0'}));
  const host=await startRemasterStudio({root,hostname:'0:0:0:0:0:0:0:1',port:0});
  const status=(headers:Record<string,string>)=>new Promise<number|undefined>((resolve,reject)=>{
    const r=request({hostname:'::1',port:host.port,path:'/ext/remaster/api/models',headers},res=>{res.resume();resolve(res.statusCode);});r.on('error',reject);r.end();
  });
  try{assert.equal(await status({Host:`[::1]:${host.port}`}),200);assert.equal(await status({Host:'not-local.example'}),403);}
  finally{await host.close();}
}));
