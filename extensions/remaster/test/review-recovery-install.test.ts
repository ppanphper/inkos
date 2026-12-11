import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { install } from '../src/install.ts';
import { recoverJsonResult } from '../src/recovery.ts';
import { compile } from '../src/compile.ts';
import { opts, project, json } from './fixtures.ts';

test('adjacent closed thoughts are discarded, not interpreted as model output',()=>{
  const r=recoverJsonResult('<think>first</think>  <THINK>{"draft":true}</THINK><think>third</think>\n{"answer":"<think>literal</think>"}');
  assert.deepEqual(r,{value:{answer:'<think>literal</think>'},truncated:false});
});
test('a separate numeric citation before an object is not the root; preserve real array roots',()=>{
  assert.deepEqual(recoverJsonResult('[1]\n{"answer":true}'),{value:{answer:true},truncated:false});
  assert.deepEqual(recoverJsonResult('[{"inside":1}] afterword'),{value:[{inside:1}],truncated:false});
});
test('a shared read-only skill scanner outside the project does not prevent install',()=>project(async outer=>{
  const root=join(outer,'project'),shared=join(outer,'shared');await mkdir(shared);await mkdir(join(root,'.agents'),{recursive:true});await symlink(shared,join(root,'.agents/skills'));
  await install(root);assert.deepEqual(await readdir(shared),[]);assert.ok((await readFile(join(root,'skills/inkos-remaster/SKILL.md'),'utf8')).length);
}));
test('an external scanner alias into the backup tree is rejected before either write',()=>project(async outer=>{
  const root=join(outer,'project'),extra=join(outer,'scan'),backup=join(root,'.inkos/remaster-install-backups');await mkdir(backup,{recursive:true});await symlink(backup,extra);
  const old=process.env.INKOS_SKILL_DIRS;process.env.INKOS_SKILL_DIRS=extra;
  try{await assert.rejects(install(root),/重叠/);assert.deepEqual(await readdir(root),['.inkos']);assert.deepEqual(await readdir(backup),[]);}
  finally{if(old===undefined)delete process.env.INKOS_SKILL_DIRS;else process.env.INKOS_SKILL_DIRS=old;}
}));
test('a rejected final language save reports committed artifacts; compile resume fixes language',()=>project(async root=>{
  const options=opts(root);const md=await compile(options),manifest=join(root,'works/a/work.json');
  const before=await readFile(md,'utf8');await writeFile(join(root,'book.txt'),'第1章 新标题\n另一部书的正文。');
  // Make recovery fail in the real manifest-only transaction, after the
  // artifact transaction has committed. The hook does not replace either save.
  const staged=join(root,'fault-journal'),fault=join(root,'.inkos-file-txn-review-fault');
  await mkdir(staged);await writeFile(join(staged,'journal.json'),'{');
  let injected=false;
  await assert.rejects(compile({...options,lang:'en',force:true},{beforeLanguageSave:async()=>{
    assert.notEqual(await readFile(md,'utf8'),before);assert.equal((await json(manifest)).language,'zh');
    await rename(staged,fault);injected=true;
  }}),/产物已提交，语言待更新，重新运行 compile 即可/);
  assert.equal(injected,true);assert.notEqual(await readFile(md,'utf8'),before);assert.equal((await json(manifest)).language,'zh');
  await rm(fault,{recursive:true});await compile({...options,lang:'en'});assert.equal((await json(manifest)).language,'en');
}));
