import { readFile } from 'node:fs/promises';
import { loadSystem } from './prompt.ts';
import type { CharacterLayer } from './layer-schema.ts';
import type { Entry, Message } from './types.ts';

export const GENRE_STORY_FALLBACK = {
  mandatory_threads:['主线'], thread_vocab:['主线','感情线','冲突线','成长线','其他'],
  setting_categories:['时代与世界背景','势力与组织','规则与制度','关键地点与道具','社会与舆论','其他'],
  settings_band:[15,40], heat_band_order:[] as string[],
};
export type GenreStory = typeof GENRE_STORY_FALLBACK;
const read = (file:string) => readFile(new URL(`../prompts/compile/${file}`,import.meta.url),'utf8');
export async function genreStory(genre?:string):Promise<GenreStory> {
  if (!genre) return GENRE_STORY_FALLBACK;
  try {
    const raw = JSON.parse(await read(`genre-story-${genre}.json`));
    const array = (key:string):unknown[] => Array.isArray(raw[key]) ? raw[key] : [];
    const band = array('settings_band').map(Number).filter(Number.isFinite);
    return {mandatory_threads:array('mandatory_threads').map(String),thread_vocab:array('thread_vocab').map(String),setting_categories:array('setting_categories').map(String),settings_band:band.length>=2 ? band.slice(0,2) : GENRE_STORY_FALLBACK.settings_band,heat_band_order:array('heat_band_order').map(String)};
  } catch { return GENRE_STORY_FALLBACK; }
}
export function fillLayer(template:string,values:Record<string,string>) {
  return template.replace(/\{([A-Z_]+)\}/g,(token,key:string)=>{
    if (!Object.hasOwn(values,key)) throw Error(`未替换模板变量: ${token}`);
    return values[key];
  });
}
function castStats(ledger:Entry[]) {
  const counts = new Map<string,{name:string;pov_scenes:number;on_stage_scenes:number;chapters:Set<string>}>();
  const get = (name:string) => {
    if (!counts.has(name)) counts.set(name,{name,pov_scenes:0,on_stage_scenes:0,chapters:new Set()});
    return counts.get(name)!;
  };
  const scenes = ledger.flatMap(({chapter_id,scenes})=>scenes.map(scene=>{
    const pov=scene.pov.trim();
    if (pov) { const c=get(pov); c.pov_scenes++; c.chapters.add(chapter_id); }
    for (const name of scene.on_stage.map(s=>s.trim()).filter(Boolean)) {const c=get(name); c.on_stage_scenes++; c.chapters.add(chapter_id);}
    return {chapter_id,pov,story_event:scene.story_event};
  }));
  const cast=[...counts.values()].map(c=>({...c,chapters:[...c.chapters]})).sort((a,b)=>b.on_stage_scenes-a.on_stage_scenes || a.name.localeCompare(b.name));
  const top_pov=cast.filter(c=>c.pov_scenes).sort((a,b)=>b.pov_scenes-a.pov_scenes || a.name.localeCompare(b.name)).slice(0,2).map(c=>c.name);
  return {cast,top_pov,observer_scenes:scenes.filter(s=>s.pov && !top_pov.includes(s.pov))};
}
export function scale(n:number) {
  const target = Math.min(18,Math.max(6,Math.round(n/10)));
  return {target,spanWarn:Math.ceil(2*n/target)};
}
const outline = (r:Entry) => r.zhanggang.replace(/\s+/g,' ').trim();
export async function layerMessages(genre:string|undefined,ledger:Entry[],config:GenreStory,chars?:CharacterLayer):Promise<Message[]> {
  const [system,task,tail] = await Promise.all([loadSystem(genre),read(`user-task-${chars?'story':'characters'}.md`),read('user-tail.md')]);
  let values:Record<string,string>;
  if (!chars) values = {POV_STATS_BLOCK:JSON.stringify(castStats(ledger),null,2),LEDGER_DIGEST_BLOCK:ledger.map(r=>`${r.chapter_id}: ${outline(r)}`).join('\n'),CHARACTER_GOLD_BLOCK:await read('gold-example-characters.md')};
  else {
    const n=ledger.length, {target,spanWarn}=scale(n), [low,high]=config.settings_band, spine=config.mandatory_threads[0];
    values = {LEDGER_FULL_BLOCK:ledger.map(r=>`${r.chapter_id}《${r.title}》：${outline(r)}`).join('\n'), CLASSIFICATION_BLOCK:'（暂无三分类，可跳过）',
      CHARACTER_DIGEST_BLOCK:chars.characters.map(c=>`${c.name}（${c.tier}）：${c.function_archetype}`).join('\n'),
      SECRETS_BLOCK:chars.reveal_schedule.map(s=>`${s.secret_id}：${s.secret_desc}`).join('\n'),
      SCALE_BLOCK:`全书共 ${n} 章；分段建议 ${target} 段左右；单段尽量不超过 ${spanWarn} 章。`,
      THREADS_BLOCK:`必备故事线（每个词都必须有对应的一条线）：${config.mandatory_threads.join('、')}\n可用线型词汇（thread_type 只从这里选）：${config.thread_vocab.join('、')}${spine ? `\n全书主干那条线的 thread_type 必须标"${spine}"——哪怕它同时属于别的线型，具体内容用线名体现。` : ''}`,
      SETTINGS_BAND_BLOCK:`参考 ${low}-${high} 条，讲全为止（够用即可，别硬凑也别漏）。`, SETTING_CATEGORY_OPTIONS:config.setting_categories.join(' | ')};
  }
  return [{role:'system',content:system},{role:'user',content:fillLayer(`${task}\n\n---\n\n${tail}`,values)}];
}
