import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { idKey } from './id.ts';
import { outlineRunFiles } from './outline-run-files.ts';
import { hasCode } from './storage.ts';
import { HttpError } from './studio-http.ts';

// Preserve the spelling of disk entries even on case-insensitive filesystems.
// stat(requestedPath) alone tells us neither the spelling nor an alias on Linux.
export async function diskEntry(root:string,path:string,suffix:string) {
  const parent=await outlineRunFiles(root).checked(dirname(path));
  const names=await readdir(parent).catch(e=>{if(hasCode(e,'ENOENT'))return [];throw e;});
  // Fold the ID alone. In Unicode the lowercasing of a final sigma changes
  // if more cased letters (such as those in ".lock") follow it.
  const stem=(name:string)=>name.slice(0,name.length-suffix.length);
  const key=idKey(stem(basename(path)));
  const matches=names.filter(name=>name.toLowerCase().endsWith(suffix)&&idKey(stem(name))===key);
  if(matches.length>1)throw new HttpError(409,'存在多个仅大小写不同的目录项，请先核对项目文件');
  return matches.length?join(parent,matches[0]):undefined;
}
export async function taskLogDir(root:string,kind:'compile'|'outline'){
  const {checked}=outlineRunFiles(root);
  const path=join(await checked(join(root,'.inkos')),'remaster-logs',kind);
  if(await checked(path)!==path)throw Error('日志目录不能重定向');return path;
}
export async function sourceId(root:string,id:string){
  for(const [dir,suffix] of [['remaster',''],['remaster-inputs','.txt'],['remaster-logs/compile','.log']]){
    const parent=dir==='remaster-logs/compile'?await taskLogDir(root,'compile'):join(root,'.inkos',dir);
    const path=await diskEntry(root,join(parent,id+suffix),suffix);
    if(path){
      await outlineRunFiles(root).checked(path);
      const name=basename(path);return name.slice(0,name.length-suffix.length);
    }
  }
  return id;
}
