import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fillLayer } from './layer-prompt.ts';
import { markdownFiles } from './names.ts';
import type { MapView } from './outline-map.ts';
import { sourceRange } from './outline-plan.ts';
import type { Volume } from './outline-plan.ts';
import { hasCode } from './storage.ts';
import type { Entry, Message } from './types.ts';

const none='（无）';
export async function requiredText(path:string,reason:string) {
  try{return await readFile(path,'utf8');}catch(e){if(hasCode(e,'ENOENT'))throw Error(`${reason}：${path}`);throw e;}
}
export async function promptInputs(story:string){
  const roles=join(story,'roles');
  const cards=await Promise.all((await markdownFiles(roles,true)).map(async path=>`#### ${path}\n${[...await readFile(join(roles,path),'utf8')].slice(0,1500).join('')}`));
  const hooks=await readFile(join(story,'pending_hooks.md'),'utf8').catch(e=>{if(hasCode(e,'ENOENT'))return '';throw e;});
  const template=(file:string)=>readFile(new URL(`../prompts/outline/${file}.md`,import.meta.url),'utf8');
  return {roles:cards.join('\n\n')||none,hooks:hooks.trim()?hooks:none,frame:await requiredText(join(story,'outline/story_frame.md'),'书不存在或未建基础设定'),system:await template('system'),user:await template('user-task')};
}
export function outlineMessages(input:Awaited<ReturnType<typeof promptInputs>>,v:Volume,batch:number[],view:MapView,ledger:Map<string,Entry>,names:string[]):Message[]{
  const first=batch[0],last=batch.at(-1)!;
  const source=batch.map(n=>{
    const r=sourceRange(v,n), lines=[`第 ${n} 章 ← ${r.label}`];
    for(let i=r.first;i<=r.last;i++){
      const id='C'+String(i).padStart(3,'0'),row=ledger.get(id)!;
      lines.push(`${id}: ${row.zhanggang}`,...row.scenes.map(s=>`${s.story_event} | ${s.value_shift.from} → ${s.value_shift.to} | ${s.turning_point} | ${s.function_tag}`),
        `emotion_curve.reader: ${row.emotion_curve.reader.join(', ')}`,`planted: ${row.expectation_ledger.planted.join('; ')}`,`paid: ${row.expectation_ledger.paid.join('; ')}`);
    }
    return lines.join('\n');
  });
  const previous=[...view.cards.values()].filter(c=>c.chapter<first).sort((a,b)=>a.chapter-b.chapter).slice(-3);
  return [{role:'system',content:input.system},{role:'user',content:fillLayer(input.user,{
    VOLUME:String(v.volume),VOLUME_TITLE:v.title,FIRST:String(first),LAST:String(last),COUNT:String(batch.length),WORDS:String(v.words),STORY_FRAME:input.frame,
    VOLUME_SECTIONS:view.sections.filter(s=>s.first<=last&&s.last>=first).map(s=>s.text).join('\n')||none,ROLES:input.roles,PENDING_HOOKS:input.hooks,
    SOURCE_LEDGER:source.join('\n\n'),PREVIOUS_CARDS:previous.map(c=>c.raw).join('\n\n')||none,FORBIDDEN_NAMES:names.join('\n')||none})}];
}
