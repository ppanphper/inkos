import { link, lstat, mkdir, readFile, readdir, readlink, realpath, rename, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exists, hasCode, withLock } from './storage.ts';

const bundled = fileURLToPath(new URL('../',import.meta.url));
const locations = [
  ['profiles/remaster-source.json','.inkos/profiles/remaster-source.json'],
  ['skills/inkos-remaster','skills/inkos-remaster'],
];
function inside(parent:string,path:string) {
  const rel = relative(parent,path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep);
}
// Resolve every existing ancestor; a dangling parent link isn't a directory
// we can safely create. Return the physical path even for a missing child.
async function directory(root:string,path:string):Promise<string> {
  if (path === root) return root;
  const parent = await directory(root,dirname(path));
  const child = join(parent,basename(path));
  if (!await exists(child)) return child;
  const actual = await realpath(child);
  if (!inside(root,actual) || !(await stat(actual)).isDirectory()) throw Error(`安装目录无效或越出项目: ${path}`);
  return actual;
}
// A scanner is read-only: resolve even an external alias back into the
// project. Missing descendants inherit the physical path of their parent.
async function scannerDirectory(path:string):Promise<string> {
  if(await exists(path)) {
    const actual=await realpath(path);
    if(!(await stat(actual)).isDirectory())throw Error(`Skill 加载目录无效: ${path}`);
    return actual;
  }
  return join(await scannerDirectory(dirname(path)),basename(path));
}
type Tree = {kind:'file';bytes:Buffer} | {kind:'dir';children:Map<string,Tree>};
async function readBundle(path:string):Promise<Tree|null> {
  const info = await lstat(path);
  if (info.isFile()) return {kind:'file',bytes:await readFile(path)};
  if (!info.isDirectory()) return null;
  const children = new Map<string,Tree>();
  for (const name of await readdir(path)) {
    const entry = await readBundle(join(path,name));
    if (entry) children.set(name,entry); // no links or special files
  }
  return {kind:'dir',children};
}
async function identical(node:Tree,path:string):Promise<boolean> {
  const info = await lstat(path);
  if (node.kind === 'file') return info.isFile() && info.size === node.bytes.length && node.bytes.equals(await readFile(path));
  if (!info.isDirectory()) return false;
  const names = await readdir(path);
  if (names.length !== node.children.size) return false;
  for (const name of names) {
    const entry = node.children.get(name);
    if (!entry || !await identical(entry,join(path,name))) return false;
  }
  return true;
}
async function copy(node:Tree,dest:string) {
  if (node.kind === 'file') { await writeFile(dest,node.bytes,{flag:'wx'}); return; }
  await mkdir(dest);
  for (const [name,entry] of node.children) await copy(entry,join(dest,name));
}
export async function moveToBackup(dest:string,backup:string,stamp=Date.now()) {
  await mkdir(backup,{recursive:true});
  const info = await lstat(dest);
  for(;;stamp++) {
    const target = join(backup,`${basename(dest)}.bak-${stamp}`);
    // Claim the final name atomically (including dangling symlinks). rename
    // alone can overwrite a backup made between an exists check and rename.
    try {
      if(info.isDirectory())await mkdir(target);
      else if(info.isSymbolicLink())await symlink(await readlink(dest),target);
      else await link(dest,target);
    } catch(e){if(hasCode(e,'EEXIST'))continue;throw e;}
    if(info.isDirectory()){
      try {await rename(dest,target);} catch(e){await rmdir(target);throw e;}
    } else await unlink(dest);
    return;
  }
}
export async function install(project:string) {
  const root = await realpath(project);
  if (!(await stat(root)).isDirectory()) throw Error(`项目不是目录: ${project}`);
  // Protect the inspected originals until both copies are published. A
  // concurrent installer must never move a half-copied tree to its backup.
  return withLock(join(root,'.remaster-install.lock'),()=>installLocked(root));
}
async function installLocked(root:string) {
  const backup = await directory(root,join(root,'.inkos/remaster-install-backups'));
  const overlaps=(a:string,b:string)=>inside(a,b)||inside(b,a);
  const extra=(process.env.INKOS_SKILL_DIRS??'').split(delimiter).map(s=>s.trim()).filter(s=>isAbsolute(s)).map(s=>resolve(s));
  const primary=join(root,'skills'),loaders:{path:string;primary:boolean}[]=[];
  for(const path of [primary,join(root,'.agents/skills'),...extra]){
    const loader=await scannerDirectory(path);
    loaders.push({path:loader,primary:path===primary});
    if(overlaps(loader,backup))throw Error(`备份目录与 Skill 加载目录重叠: ${loader}`);
  }
  const destinations:string[]=[];
  const plans:{dest:string;node:Tree;present:boolean}[] = [];
  for (const [src,target] of locations) {
    const source = join(bundled,src), physicalSource = await realpath(source);
    const parent = await directory(root,dirname(join(root,target)));
    const dest = join(parent,basename(target));
    for(const loader of loaders){
      if(loader.primary && target==='skills/inkos-remaster')continue;
      if(overlaps(dest,loader.path))throw Error(`安装目标与 Skill 加载目录重叠: ${target} / ${loader.path}`);
    }
    let resolved = dest;
    const present = await exists(dest);
    if (present) {
      try { resolved = await realpath(dest); }
      catch (e) {
        // A dangling/cyclic *leaf* link can safely be renamed without
        // traversing it, and cannot resolve to the source.
        if (!['ENOENT','ENOTDIR','ELOOP'].some(code=>hasCode(e,code))) throw e;
      }
    }
    if(destinations.some(d=>overlaps(d,dest)||overlaps(d,resolved)))throw Error(`安装目标路径重叠: ${target}`);
    destinations.push(dest,resolved);
    if (resolved === physicalSource || inside(physicalSource,dest) || inside(dest,physicalSource)) {
      throw Error(`安装源与目标路径重叠: ${target}`);
    }
    if (inside(parent,backup) || inside(backup,dest) || inside(physicalSource,backup)) {
      throw Error(`备份目录与安装源或加载目录重叠: ${backup}`);
    }
    const node = await readBundle(source);
    if (!node) throw Error(`缺少安装源: ${src}`);
    if (!present || !await identical(node,dest)) plans.push({dest,node,present});
  }
  // Only after preflighting BOTH targets and the backup root may we mutate.
  for (const {dest,node,present} of plans) {
    await mkdir(dirname(dest),{recursive:true});
    if (present) await moveToBackup(dest,backup);
    await copy(node,dest);
  }
}
