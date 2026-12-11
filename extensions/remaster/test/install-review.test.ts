import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { install, moveToBackup } from '../src/install.ts';
import { project } from './fixtures.ts';
const backup=(root:string)=>join(root,'.inkos/remaster-install-backups');

test('preflight resolves the .agents/skills loader before installing either artifact',()=>project(async root=>{
  const loader=join(root,'scanner');await mkdir(loader);await mkdir(join(root,'.agents'));await symlink(loader,join(root,'.agents/skills'));
  await mkdir(join(root,'.inkos'));await symlink(loader,backup(root));await writeFile(join(loader,'sentinel'),'author');
  await assert.rejects(install(root),/重叠|冲突/);assert.deepEqual(await readdir(loader),['sentinel']);assert.deepEqual(await readdir(join(root,'.inkos')),['remaster-install-backups']);assert.equal(await readFile(join(loader,'sentinel'),'utf8'),'author');
}));
for(const nested of ['profile in skill','skill in profile'])test(`both physical destinations preflighted: ${nested}`,()=>project(async root=>{
  const skill=join(root,'skills/inkos-remaster'),profiles=join(root,'.inkos/profiles'),profile=join(profiles,'remaster-source.json');
  if(nested==='profile in skill'){await mkdir(skill,{recursive:true});await mkdir(join(root,'.inkos'));await symlink(skill,profiles);}
  else{await mkdir(profile,{recursive:true});await symlink(profile,join(root,'skills'));}
  const parent=nested==='profile in skill'?skill:profile;await writeFile(join(parent,'author'),'keep me');await assert.rejects(install(root),/重叠|冲突/);
  assert.deepEqual(await readdir(parent),['author']);assert.equal(await readFile(join(parent,'author'),'utf8'),'keep me');await assert.rejects(readdir(backup(root)),{code:'ENOENT'});
}));
test('concurrent backup commits with identical basename and stamp preserve every original file',()=>project(async root=>{
  const backupDir=backup(root);const files=await Promise.all(Array.from({length:12},async(_,i)=>{const dir=join(root,String(i));await mkdir(dir);const dest=join(dir,'owned');await writeFile(dest,String(i));return dest;}));
  await Promise.all(files.map(dest=>moveToBackup(dest,backupDir,42)));const names=await readdir(backupDir);
  assert.deepEqual((await Promise.all(names.map(n=>readFile(join(backupDir,n),'utf8')))).sort(),files.map((_,i)=>String(i)).sort());
}));
test('replacing the installed skill must not move another physical project loader',()=>project(async root=>{
  const skill=join(root,'skills/inkos-remaster'),loader=join(skill,'nested');await mkdir(loader,{recursive:true});await mkdir(join(root,'.agents'));await symlink(loader,join(root,'.agents/skills'));
  await writeFile(join(loader,'author'),'private skill');await assert.rejects(install(root),/重叠|冲突/);assert.equal(await readFile(join(loader,'author'),'utf8'),'private skill');await assert.rejects(readdir(join(root,'.inkos')),{code:'ENOENT'});
}));
test('concurrent installers never back up a partially copied bundle',()=>project(async root=>{
  await install(root);const skill=join(root,'skills/inkos-remaster/SKILL.md'),bundled=await readFile(skill);await writeFile(skill,'local edits');
  const results=await Promise.allSettled(Array.from({length:5},()=>install(root)));assert.ok(results.some(r=>r.status==='fulfilled'));
  for(const result of results)if(result.status==='rejected')assert.match(String(result.reason),/写者锁/);
  const backups=await readdir(backup(root));assert.equal(backups.length,1);assert.equal(await readFile(join(backup(root),backups[0],'SKILL.md'),'utf8'),'local edits');assert.deepEqual(await readFile(skill),bundled);
}));
