import { outline } from '../src/outline.ts';
import { checkNames } from '../src/names.ts';
import { install } from '../src/install.ts';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { compile } from '../src/compile.ts';
import { createModelCaller } from '../src/inkos.ts';
import type { ModelCaller } from '../src/types.ts';

function lazyModels(projectRoot:string,refs:string):ModelCaller[] {
  // Lazy initialization: a missing key/config affects only that fallback, and
  // a fully resumed run need not load any credentials at all.
  return refs.split(',').map(token => {
    const ref = token.trim(); let caller: ModelCaller | undefined;
    return {ref,async call(messages,options) {
      caller ??= await createModelCaller(projectRoot,ref);
      return caller.call(messages,options);
    }};
  });
}

async function main() {
  const [command,...args] = process.argv.slice(2);
  if (command === 'install') {
    const {values} = parseArgs({args,options:{project:{type:'string'}}});
    if (!values.project) throw Error('--project 必填');
    await install(resolve(values.project));
    return;
  }
  const common={project:{type:'string'},book:{type:'string'},source:{type:'string'}} as const;
  if(command==='check-names') {
    const {values:v}=parseArgs({args,options:{...common,json:{type:'boolean'}}});
    if(!v.project||!v.book||!v.source)throw Error('--project、--book、--source 必填');
    const result=await checkNames(resolve(v.project),v.book,v.source);
    if(v.json)console.log(JSON.stringify(result));
    else if(!result.hits.length)console.log('未发现源书专名');
    else for(const h of result.hits)console.log(`${h.file}:${h.line}: ${h.name} · ${h.text}`);
    return;
  }
  if(command==='outline') {
    const {values:v}=parseArgs({args,options:{...common,volume:{type:'string'},models:{type:'string'},chapters:{type:'string'},batch:{type:'string',default:'10'},force:{type:'boolean'}}});
    if(!v.project||!v.book||!v.source||!v.models)throw Error('--project、--book、--source、--models 必填');
    if(!/^\d+$/.test(v.volume??''))throw Error('--volume 须为正整数');
    if(!/^\d+$/.test(v.batch))throw Error('--batch 须为 1–20 的整数');
    const projectRoot=resolve(v.project),ac=new AbortController(),cancel=()=>ac.abort(Error('细纲已取消'));
    process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
    try {console.log(await outline({projectRoot,book:v.book,source:v.source,volume:Number(v.volume),chapters:v.chapters,batch:Number(v.batch),force:v.force,models:lazyModels(projectRoot,v.models),signal:ac.signal}));}
    finally {process.off('SIGINT',cancel);process.off('SIGTERM',cancel);}
    return;
  }
  if (command !== 'compile') throw Error('用法：remaster.ts install | compile | outline | check-names');
  const {values:v} = parseArgs({args,options:{project:{type:'string'},input:{type:'string'},id:{type:'string'},models:{type:'string'},ensemble:{type:'boolean'},lang:{type:'string',default:'auto'},genre:{type:'string'},'block-tokens':{type:'string',default:'90000'},force:{type:'boolean'}}});
  if (!v.id) throw Error('--id 必填');
  if (!v.models) throw Error('--models 必填');
  if (!v.input || !v.project) throw Error('--project 和 --input 必填');
  if (v.lang !== 'zh' && v.lang !== 'en' && v.lang !== 'auto') throw Error('--lang 应为 auto、zh 或 en');
  const projectRoot = resolve(v.project);
  const models=lazyModels(projectRoot,v.models);
  const ac = new AbortController(), cancel = () => ac.abort(Error('编译已取消'));
  process.on('SIGINT',cancel); process.on('SIGTERM',cancel);
  try {
    const path = await compile({projectRoot,input:v.input,id:v.id,models,ensemble:v.ensemble,lang:v.lang,genre:v.genre,blockTokens:Number(v['block-tokens']),force:v.force,signal:ac.signal});
    console.log(path);
  } finally { process.off('SIGINT',cancel); process.off('SIGTERM',cancel); }
}
main().catch(e => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; });
