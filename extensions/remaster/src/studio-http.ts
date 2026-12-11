import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { checkId } from './id.ts';
import { checkModels } from './selection.ts';
import { isRecord } from './types.ts';

export class HttpError extends Error {
  readonly status:number;
  constructor(status:number,message:string) {super(message);this.status=status;}
}
export function id(value:unknown):string {
  try { if(typeof value==='string'){checkId(value);return value;} }catch { /* same public diagnostic */ }
  throw new HttpError(400,'无效的作品 ID');
}
export function models(value:unknown):string[] {
  if(!Array.isArray(value)||!value.every(s=>typeof s==='string'&&s.trim()&&!/[,\p{Cc}]/u.test(s)))throw new HttpError(400,'模型必须是非空字符串数组');
  const refs=value.map(s=>s.trim());
  // checkModels only inspects `ref`; the service never constructs an LLM client.
  const validate:(models:{ref:string}[])=>void=checkModels as (models:{ref:string}[])=>void;
  try {validate(refs.map(ref=>({ref})));}catch{throw new HttpError(400,'模型引用无效、重复或过长，须为「服务/模型」');}
  return refs;
}
export async function jsonFields(req:Request) {
  const obj:unknown=await req.json().catch(()=>null);
  if(!isRecord(obj))throw new HttpError(400,'需要 JSON 对象');return obj;
}
export function compileFields(fields:Record<string,unknown>) {
  const lang=fields.lang??'auto',genre=fields.genre===''?undefined:fields.genre??undefined;
  if(lang!=='auto'&&lang!=='zh'&&lang!=='en')throw new HttpError(400,'语言须为 auto、zh 或 en');
  if(genre!==undefined&&genre!=='cn-sweet-romance')throw new HttpError(400,'未知题材插件');
  return {models:models(fields.models),lang,genre,ensemble:fields.ensemble===true};
}
const limit=64*1024*1024;
export async function multipart(req:Request) {
  const type=req.headers.get('content-type')??'';
  if(!/^multipart\/form-data\s*;/i.test(type)||!req.body)throw new HttpError(400,'需要 multipart 表单');
  if(Number(req.headers.get('content-length'))>limit)throw new HttpError(413,'上传不能超过 64 MB');
  let size=0;
  const limited=req.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk,controller){
      size+=chunk.byteLength;
      if(size>limit)throw new HttpError(413,'上传不能超过 64 MB');
      controller.enqueue(chunk);
    },
  }));
  const form=await new Response(limited,{headers:{'content-type':type}}).formData().catch(error=>{
    if(error instanceof HttpError)throw error;
    throw new HttpError(400,'上传未完成或无法解析表单');
  });
  const part=form.get('file');let file:File|undefined;
  if(part!==null&&part!==''){
    if(typeof part==='string')throw new HttpError(400,'源书必须是 txt 文件');
    if(part.name||part.size){if(!/\.txt$/i.test(part.name))throw new HttpError(400,'源书必须是 txt 文件');file=part;}
  }
  return {id:id(form.get('id')),file,force:form.get('force')==='true',...compileFields({models:String(form.get('models')??'').split(','),ensemble:form.get('ensemble')==='true',lang:form.get('lang'),genre:form.get('genre')})};
}
// Check path segments before URL normalization (including encoded separators).
export function safeSegments(raw:string) {
  try{return raw.split('/').every(segment=>{const s=decodeURIComponent(segment);return s!=='.'&&s!=='..'&&!/[\/\\\0]/.test(s);});}catch{return false;}
}
export async function staticFile(base:string,raw:string) {
  if(!safeSegments(raw)||raw.startsWith('/'))return null;
  try {
    const root=await realpath(base),path=await realpath(resolve(root,decodeURIComponent(raw))),rel=relative(root,path);
    return !isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)&&(await stat(path)).isFile()?path:null;
  }catch{return null;}
}
export function errorResponse(error:unknown) {
  const known=error instanceof HttpError, status=known?error.status:500;
  const code:Record<number,string>={400:'INVALID_REQUEST',404:'NOT_FOUND',409:'CONFLICT',413:'UPLOAD_TOO_LARGE',503:'SHUTTING_DOWN'};
  return Response.json({error:{code:code[status]??'REMASTER_ERROR',message:known?error.message:'操作失败，请检查项目内的文件与目录权限'}},{status});
}
