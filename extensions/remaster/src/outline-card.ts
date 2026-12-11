import type { MapView } from './outline-map.ts';
import { sourceRange } from './outline-plan.ts';
import type { Volume } from './outline-plan.ts';
import { isRecord } from './types.ts';

const strings=['title','pov','beat','source','synopsis','emotional_beat','reader_reward','open_debt','new_problem','entry_pickup','progress_cap','end_freeze_frame'] as const;
const limits={scenes:[1,2],do_not_reveal:[3,5],anchors:[2,4],must_land_lines:[0,2],cast_onstage:[1,Infinity],plants:[0,Infinity],payoffs:[0,Infinity]} as const;
const hooks=new Set('revelation threat decision reversal mystery_question deadline arrival_departure relationship_shift plan_formed consequence_lands'.split(' '));
export type Card=Record<typeof strings[number],string>&Record<keyof typeof limits,string[]>&{chapter:number;words:number;opening_role:string;hook:{type:string;text:string}};
type Failure='partial_schema'|'coverage'|'out_of_range'|'language'|'forbidden_name';
type Verdict={chapters?:Card[];failure:Failure|null;details:string[];warnings:string[]};
const nonempty=(s:unknown):s is string=>typeof s==='string'&&s.trim()!=='';
const flat=(v:string)=>v.replace(/[\r\n\u2028\u2029]+/g,' ');
export function validateCards(value:unknown,planned:number[],v:Volume,view:MapView,match:(s:string)=>string[],pending=false):Verdict {
  const warnings:string[]=[],chapters:Card[]=[],seen=new Set<number>();
  const reject=(failure:Failure,...details:string[]):Verdict=>({failure,details,warnings});
  if(!isRecord(value)||!Array.isArray(value.chapters))return reject('partial_schema','缺少 chapters 数组');
  for(const item of value.chapters){
    if(!isRecord(item)||typeof item.chapter!=='number'||!Number.isSafeInteger(item.chapter))return reject('partial_schema','chapter 不是整数');
    const n=item.chapter;
    if(!planned.includes(n))return reject('out_of_range',`计划外章号 ${n}`);
    if(seen.has(n))return reject('coverage',`重复章号 ${n}`);seen.add(n);
    const schema=(field:string)=>reject('partial_schema',`第 ${n} 章：${field}`);
    for(const field of strings)if(!nonempty(item[field]))return schema(field);
    if(!isRecord(item.hook)||typeof item.hook.type!=='string'||!hooks.has(item.hook.type)||!nonempty(item.hook.text))return schema('hook');
    if(typeof item.words!=='number'||!Number.isSafeInteger(item.words)||item.words<=0)return schema('words');
    if(n<=3?!nonempty(item.opening_role):item.opening_role!==undefined&&typeof item.opening_role!=='string')return schema('opening_role');
    for(const [field,[min,max]] of Object.entries(limits)){
      const arr=item[field];if(!Array.isArray(arr)||arr.length<min||arr.length>max||!arr.every(nonempty))return schema(field);
    }
    const hits:string[]=[];
    function scan(obj:unknown,path:string){
      if(typeof obj==='string'){
        const rendered=flat(obj),words=new Set(match(obj));
        if(rendered!==obj)for(const word of match(rendered))words.add(word);
        for(const word of words)hits.push(`${path}: ${word}`);
      }
      else if(Array.isArray(obj))obj.forEach((o,i)=>scan(o,`${path}[${i}]`));
      else if(isRecord(obj))for(const [k,o] of Object.entries(obj))scan(o,`${path}.${k}`);
    }
    scan(item,`第 ${n} 章`);
    const c={...item,opening_role:item.opening_role??''} as Card;
    for(const [field,expected] of [['beat',pending?c.beat:view.owner(n)?.title??'Unsectioned'],['source',sourceRange(v,n).label]] as const){
      if(c[field]===expected)continue;
      warnings.push(`第 ${n} 章：${field} 已校正为 ${expected}`);c[field]=expected;scan(expected,`第 ${n} 章.${field}`);
    }
    if(hits.length)return reject('forbidden_name',...hits);
    if((c.synopsis.match(/\p{Script=Han}/gu)?.length??0)>4)return reject('language',`第 ${n} 章 synopsis 汉字超过 4 个`);
    chapters.push(c);
  }
  if(seen.size!==planned.length)return reject('coverage',`缺章 ${planned.filter(n=>!seen.has(n)).join(', ')}`);
  return {chapters:chapters.sort((a,b)=>a.chapter-b.chapter),failure:null,warnings,details:[]};
}
export function renderCard(c:Card):string {
  const part=(label:string,v:string|string[])=>{const text=Array.isArray(v)?v.map(flat).join('; '):flat(v);return text.trim()?`${label}: ${text}`:'';};
  const line=(parts:string[])=>parts.filter(Boolean).join(' · ');
  const paragraphs=[`### Chapter ${c.chapter} · ${flat(c.title)}`,
    line([part('POV',c.pov),part('Source',c.source),part('Beat',c.beat),`~${c.words} words`])+(c.opening_role?.trim()?`\nOpening role: ${flat(c.opening_role)}`:''),
    `**Synopsis.** ${flat(c.synopsis)}`,`**Scenes.** ${c.scenes.map((s,i)=>`${i+1}. ${flat(s)}`).join(' ')}`,`**Emotion.** ${flat(c.emotional_beat)}`,
    '**Reader contract.** '+line([part('Reward',c.reader_reward),part('Open debt',c.open_debt),part('New problem',c.new_problem),part(`Hook (${c.hook.type})`,c.hook.text)]),
    '**Fences.** '+line([part('Entry',c.entry_pickup),part('Progress cap',c.progress_cap),part('Do not reveal',c.do_not_reveal),part('Cast',c.cast_onstage),part('Must-land lines',c.must_land_lines),part('Anchors',c.anchors),part('End frame',c.end_freeze_frame)])];
  const payoff=line([part('Plants',c.plants),part('Payoffs',c.payoffs)]);if(payoff)paragraphs.push('**Plants / payoffs.** '+payoff);
  return `<!-- remaster:chapter ${c.chapter} -->\n${paragraphs.join('\n\n')}\n<!-- /remaster:chapter ${c.chapter} -->`;
}
