import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { outlineRunFiles } from './outline-run-files.ts';
import { atomicWrite, exists } from './storage.ts';
import { HttpError } from './studio-http.ts';
import type { multipart } from './studio-http.ts';
import { diskEntry } from './studio-paths.ts';
import { record } from './studio-state.ts';

const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');

/** Called under the job reservation. The exit hook belongs to that same
 * reservation: a later uploader must never race a previous input rollback. */
export async function prepareInput(root:string,input:Awaited<ReturnType<typeof multipart>>) {
  const {id,models,file,lang,genre,force,ensemble}=input;
  const {checked}=outlineRunFiles(root),ink=join(root,'.inkos');
  const requested=join(ink,'remaster-inputs',id+'.txt'),path=await diskEntry(root,requested,'.txt')??requested;
  const identity=async()=>(await record(await checked(join(ink,'remaster',id,'source.json'))))?.input_sha256;
  // Check the destination of a link, but replace its directory entry, not the
  // linked file (which may belong to another source in the same project).
  const entry=async(p:string)=>{await checked(p);return join(await checked(dirname(p)),basename(p));};
  const publish=async(p:string,bytes:Uint8Array)=>{
    const dest=await entry(p);
    await atomicWrite(dest,bytes,async()=>{if(await entry(p)!==dest)throw new HttpError(409,'输入目录已变更');});
  };
  const target=await checked(path),present=await exists(target);
  let finish:((success:boolean)=>Promise<void>)|undefined;
  if(file){
    const bytes=new Uint8Array(await file.arrayBuffer()),next=hash(bytes),known=await identity();
    const old=present?await readFile(target):undefined,prev=old&&hash(old);
    if(!force&&(known??prev)!==undefined&&(known??prev)!==next)throw new HttpError(409,'上传的正文不同，请勾选重新拆书');
    const inputs=await checked(dirname(path));await mkdir(inputs,{recursive:true});
    if(force&&old&&prev!==next){
      const dir=join(inputs,'backups'),backup=join(dir,id+'.prev.txt');
      const backupEntry=async()=>{
        if(await checked(dir)!==dir)throw new HttpError(409,'输入备份目录不能重定向');
        return entry(backup);
      };
      await backupEntry();await mkdir(dir,{recursive:true});await publish(backup,old);
      finish=async success=>{
        // Parsing may fail before compile publishes a new generation. Once the
        // manifest belongs to B, keeping B is essential for a fileless resume.
        if(!success&&(await identity())===prev)await rename(await backupEntry(),await entry(path));
        else await unlink(await backupEntry());
      };
    }
    try{await publish(path,bytes);}catch(e){await finish?.(false);throw e;}
  }else if(!present)throw new HttpError(400,'没有已保存的源书，请先上传 txt');
  const args=['--id='+id,'--input='+relative(root,path),'--models='+models.join(','),'--lang='+lang];
  if(genre)args.push('--genre='+genre);
  if(ensemble)args.push('--ensemble');
  if(force)args.push('--force');
  return {args,finish};
}
