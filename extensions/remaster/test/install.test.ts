import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { core } from '../src/inkos.ts';
import { project } from './fixtures.ts';
const ext=fileURLToPath(new URL('../',import.meta.url));
const install=(dir:string)=>promisify(execFile)(process.execPath,[join(ext,'bin/remaster.ts'),'install','--project',dir]);
const skill='skills/inkos-remaster',profile='.inkos/profiles/remaster-source.json';
test('install is byte exact and idempotent; changed skill and linked profile move outside loader roots',async()=>project(async root=>{
  await install(root);const dest=join(root,skill),pf=join(root,profile),backup=join(root,'.inkos/remaster-install-backups');
  async function verify(){
    assert.deepEqual(await readFile(pf),await readFile(join(ext,'profiles/remaster-source.json')));
    const source=join(ext,skill), entries=(await readdir(source,{recursive:true})).sort();
    assert.deepEqual((await readdir(dest,{recursive:true})).sort(),entries);
    for(const path of entries) if((await lstat(join(source,path))).isFile()) {
      assert.ok((await lstat(join(dest,path))).isFile());
      assert.deepEqual(await readFile(join(dest,path)),await readFile(join(source,path)));
    }
  }
  await verify();const time=(await lstat(pf)).mtimeMs;await install(root);assert.equal((await lstat(pf)).mtimeMs,time);assert.ok(!existsSync(backup));
  await writeFile(join(dest,'SKILL.md'),'这是我的改动');await rm(pf);await symlink(join(root,'book.txt'),pf);await install(root);await verify();
  const names=await readdir(backup);assert.equal(names.length,2);assert.equal(await readFile(join(backup,names.find(n=>n.startsWith('inkos-remaster.bak-'))!,'SKILL.md'),'utf8'),'这是我的改动');assert.equal(await readlink(join(backup,names.find(n=>n.startsWith('remaster-source.json.bak-'))!)),join(root,'book.txt'));
  const {createBuiltInWorkProfileRegistry,loadConfiguredAgentSkills}=await core();assert.equal(createBuiltInWorkProfileRegistry(root).require('remaster-source').id,'remaster-source');
  const matches=(await loadConfiguredAgentSkills({projectRoot:root,homeDir:root,env:{}})).skills.filter(s=>s.id==='inkos-remaster');assert.equal(matches.length,1);assert.equal(matches[0].source,'project');assert.equal(matches[0].baseDir,dest);
}));
test('install preflights both destinations, backups and source aliases before modifying either target',async()=>project(async outer=>{
  const root=join(outer,'project');await assert.rejects(install(root));assert.ok(!existsSync(root));await mkdir(root);
  await symlink(outer,join(root,'skills'));await assert.rejects(install(root));assert.deepEqual(await readdir(root),['skills']);await rm(join(root,'skills'));
  await mkdir(join(root,'skills'));await symlink(join(ext,skill),join(root,skill));await assert.rejects(install(root));assert.ok(!existsSync(join(root,'.inkos')));
  await rm(join(root,skill));await mkdir(join(root,'.inkos/profiles'),{recursive:true});await writeFile(join(root,profile),'old');await symlink(outer,join(root,'.inkos/remaster-install-backups'));await assert.rejects(install(root));assert.equal(await readFile(join(root,profile),'utf8'),'old');assert.ok(!existsSync(join(root,skill)));
}));

test('a backup name already occupied at the same timestamp is never overwritten',async()=>project(async root=>{
  const {moveToBackup}=await import('../src/install.ts');
  const path=join(root,'owned'),backup=join(root,'backup');await mkdir(backup);
  const existing=join(backup,'owned.bak-123');await writeFile(existing,'old');await writeFile(path,'new');
  await moveToBackup(path,backup,123);assert.equal(await readFile(existing,'utf8'),'old');assert.equal(await readFile(join(backup,'owned.bak-124'),'utf8'),'new');
}));

test('backup directory cannot alias the project skill scanner; a leaf symlink loop is backed up as a link',async()=>project(async root=>{
  await install(root);await writeFile(join(root,skill,'SKILL.md'),'author edit');
  const backup=join(root,'.inkos/remaster-install-backups');await symlink(join(root,'skills'),backup);
  await assert.rejects(install(root));assert.deepEqual(await readdir(join(root,'skills')),['inkos-remaster']);
  assert.equal(await readFile(join(root,skill,'SKILL.md'),'utf8'),'author edit');
  await rm(backup);await rm(join(root,profile));await symlink(join(root,profile),join(root,profile));await install(root);
  const link=(await readdir(backup)).find(n=>n.startsWith('remaster-source.json.bak-'));assert.ok(link);
  assert.equal(await readlink(join(backup,link)),join(root,profile));assert.ok((await lstat(join(root,profile))).isFile());
}));
