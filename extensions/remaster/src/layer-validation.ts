import { languageHits } from './ledger.ts';
import { parseCharacters, parseStory } from './layer-schema.ts';
import type { CharacterLayer } from './layer-schema.ts';
import { scale } from './layer-prompt.ts';
import type { GenreStory } from './layer-prompt.ts';
import { isRecord } from './types.ts';
import type { Entry, Language } from './types.ts';

type Ledger = Pick<Entry,'chapter_id'|'expectation_ledger'>[];
export type Evaluation<T> = {data?:T;failure:'partial_schema'|'language'|null;details:string[];warnings:string[]};
function evaluate<T>(language:Language,parse:(warnings:string[])=>T):Evaluation<T> {
  const warnings:string[]=[];
  try {
    const data=parse(warnings), hits=language==='zh' ? languageHits(data) : [];
    if (hits.length) return {failure:'language',details:hits,warnings};
    return {data,failure:null,details:[],warnings};
  } catch (error) {return {failure:'partial_schema',details:[error instanceof Error ? error.message : '层结构无效'],warnings};}
}
const num=(id:string)=>Number(id.slice(1));
function universe(ledger:Ledger) {
  const ids=new Set(ledger.map(r=>r.chapter_id));
  return (id:string)=>{if (!ids.has(id)) throw Error(`账本中不存在章号 ${id}`);};
}
function stampReveals(value:unknown,total:number) {
  // Work on a copy: candidate JSON remains a faithful diagnostic. Only the
  // two driver-owned fields are overwritten; malformed rows must fail schema.
  const layer=structuredClone(value);
  if (isRecord(layer) && Array.isArray(layer.reveal_schedule)) {
    for (const s of layer.reveal_schedule) if (isRecord(s) && Array.isArray(s.rows)) {
      if (!s.rows.every(r=>isRecord(r) && typeof r.chapter_ref==='string' && /^C\d{3,}$/.test(r.chapter_ref))) continue;
      s.rows.sort((a,b)=>num(a.chapter_ref)-num(b.chapter_ref));
      s.rows.forEach((r,i)=>{r.batch_order=i+1;r.position_pct=Math.round(num(r.chapter_ref)/total*1000)/10;});
    }
  }
  return layer;
}
export function evaluateCharacters(value:unknown,ledger:Ledger,lang:Language,cached=false) {
  return evaluate(lang,warn=>{
    const c=parseCharacters(cached ? value : stampReveals(value,ledger.length),'character_layer'), ref=universe(ledger);
    if (c.characters.filter(ch=>ch.tier==='lead').length<2) throw Error('characters 需要至少两位 lead');
    const tiers=new Map<string,string>();
    for(const ch of c.characters){
      for(const name of [ch.name,...ch.aliases]) tiers.set(name,ch.tier);
      ch.evidence_chapters.forEach(ref);ch.arc.turns.forEach(t=>ref(t.chapter_id));
    }
    for(const p of c.pov_portrait_ledger){
      if (!tiers.has(p.subject)) throw Error(`pov_portrait subject 不在人物表中: ${p.subject}`);
      if (tiers.get(p.subject)==='lead' && p.viewers.length<4) warn.push(`${p.subject}: lead 的观察者不足 4 位`);
      for(const v of p.viewers) for(const e of v.evidence) {ref(e.chapter_id);if(e.quote) warn.push(`${e.chapter_id}: quote 未与原文核对`);}
    }
    const planted=new Set(ledger.filter(r=>r.expectation_ledger.planted.length).map(r=>r.chapter_id));
    for(const s of c.reveal_schedule) for(const [i,r] of s.rows.entries()){
      ref(r.chapter_ref);
      const prev=s.rows[i-1];
      if(prev && (prev.batch_order>=r.batch_order || num(prev.chapter_ref)>num(r.chapter_ref))) throw Error(`${s.secret_id}: 揭秘批次或章号倒序`);
      for(const id of r.planted_ref){ref(id);if(!planted.has(id)) warn.push(`${s.secret_id}: ${id} 未埋伏笔`);}
      if(r.batch_order>1 && !r.planted_ref.length) warn.push(`${s.secret_id}: 第 ${r.batch_order} 批缺 planted_ref`);
    }
    c.character_recipe_cards.forEach(card=>card.evidence_chapters.forEach(ref));
    return c;
  });
}
export function evaluateStory(value:unknown,ledger:Ledger,lang:Language,config:GenreStory,chars:CharacterLayer) {
  return evaluate(lang,warn=>{
    const s=parseStory(value,'story_layer'), ref=universe(ledger);
    const spans=[...s.story_segments,...s.story_threads.flatMap(t=>t.stages)];
    // Do not interpret *any* model-supplied chapter number as a range bound
    // until every ref has been resolved against the real ledger.
    for(const x of spans){ref(x.from_chapter);ref(x.to_chapter);}
    for(const e of s.setting_bible) e.evidence_chapters.forEach(ref);
    for(const x of spans) if(num(x.from_chapter)>num(x.to_chapter)) throw Error(`章节区间倒置: ${x.from_chapter}–${x.to_chapter}`);
    const order=(a:{from_chapter:string},b:{from_chapter:string})=>num(a.from_chapter)-num(b.from_chapter);
    s.story_segments.sort(order);
    const secrets=new Set(chars.reveal_schedule.map(x=>x.secret_id));
    for(const t of s.story_threads){
      t.stages.sort(order);
      for(const id of t.linked_secret_ids) if(!secrets.has(id)) throw Error(`linked_secret_ids 中的 ${id} 不在 reveal_schedule`);
    }
    const types=new Set(s.story_threads.map(t=>t.thread_type.trim()));
    for(const type of config.mandatory_threads) if(!types.has(type.trim())) warn.push(`缺少必备故事线: ${type}`);
    if(s.story_threads.length<3) warn.push('故事线不足 3 条');
    for(const e of s.setting_bible) if(!config.setting_categories.includes(e.category.trim())) warn.push(`${e.item}: 未列出的设定类别 ${e.category}`);
    if(s.book_synopsis.length<600) warn.push(`梗概偏短: ${s.book_synopsis.length} < 600`);
    const {spanWarn}=scale(ledger.length), changes=new Map<number,number>();
    const add=(at:number,delta:number)=>changes.set(at,(changes.get(at)??0)+delta);
    for(const x of s.story_segments){
      const lo=num(x.from_chapter), hi=num(x.to_chapter);
      if(hi-lo+1>spanWarn) warn.push(`${x.segment_title}: 超过 ${spanWarn} 章`);
      add(lo,1);add(hi+1,-1);
    }
    let count=0;const gaps:string[]=[],overlaps:string[]=[];
    for(const {chapter_id} of ledger){count+=changes.get(num(chapter_id))??0;if(count===0) gaps.push(chapter_id);else if(count>1) overlaps.push(chapter_id);}
    if(gaps.length) warn.push(`分段未覆盖: ${gaps.join(',')}`);if(overlaps.length) warn.push(`分段重叠: ${overlaps.join(',')}`);
    return s;
  });
}
