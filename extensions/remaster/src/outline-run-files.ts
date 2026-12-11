import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { atomicWrite, hasCode, writeJson } from './storage.ts';

/** Resolve from the physical project root, checking each ancestor even when
 * the final batch/selection does not yet exist. A dangling link is not a
 * missing directory we may create. Do not cache across model or lock waits. */
export function outlineRunFiles(root:string) {
  function within(path:string) {
    const rel=relative(root,path);
    if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))throw Error(`运行路径越出项目：${path}`);
    return rel;
  }
  async function checked(path:string) {
    let current=root;
    for(const part of within(path).split(sep)) {
      current=join(current,part);
      const entry=await lstat(current).catch(e=>{if(hasCode(e,'ENOENT'))return null;throw e;});
      if(entry?.isSymbolicLink()) {
        current=await realpath(current).catch(e=>{throw Error(`无法确认链接仍在项目内：${current}`,{cause:e});});
        within(current);
      }
    }
    return current;
  }
  async function destination(path:string,guard?:()=>Promise<void>) {
    // For atomic replacement/unlink, verify the leaf but operate on the
    // directory entry, never delete or replace the target of an in-project link.
    const entry=async()=>{const parent=await checked(dirname(path));await checked(path);return join(parent,basename(path));};
    const dest=await entry();
    const beforeRename=async()=>{if(await entry()!==dest)throw Error(`运行目录已变更：${path}`);await guard?.();};
    return {dest,beforeRename};
  }
  return {checked,
    async reset(dir:string){
      await mkdir(await checked(dir),{recursive:true});
      const files=(await readdir(await checked(dir),{withFileTypes:true})).filter(e=>!e.isDirectory()).map(e=>join(dir,e.name));
      for(const p of files)await checked(p); // refuse before deleting the first old file
      for(const p of files)await unlink((await destination(p)).dest);
    },
    async text(path:string,text:string){const {dest,beforeRename}=await destination(path);await atomicWrite(dest,text,beforeRename);},
    async json(path:string,value:unknown,guard?:()=>Promise<void>){const {dest,beforeRename}=await destination(path,guard);await writeJson(dest,value,beforeRename);},
    async append(path:string,value:unknown){
      const flags=constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW;
      const file=await open(await checked(path),flags,0o600);
      try{await file.writeFile(JSON.stringify(value)+'\n');}finally{await file.close();}
    },
  };
}
