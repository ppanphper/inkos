import { isRecord } from './types.ts';

// Parse just the book-layer contracts. Keep extra fields, as in the snapshot's
// passthrough objects. Paths in errors refer to the model's actual JSON.
type Parser<T> = (value: unknown, path: string) => T;
function invalid(path: string, reason: string): never { throw Error(`${path}: ${reason}`); }
function object<F extends Record<string,Parser<unknown>>>(fields: F): Parser<{[K in keyof F]: ReturnType<F[K]>}> {
  return (v,p) => {
    if (!isRecord(v)) invalid(p,'需要对象');
    const out = {...v};
    for (const [key,parse] of Object.entries(fields)) {
      const value = parse(v[key],`${p}.${key}`);
      if (value !== undefined) out[key] = value;
    }
    return out as {[K in keyof F]: ReturnType<F[K]>};
  };
}
function list<T>(parse: Parser<T>, min = 0): Parser<T[]> {
  return (v,p) => {
    if (v === undefined && min === 0) return [];
    if (!Array.isArray(v) || v.length < min) invalid(p,`需要数组，至少 ${min} 项`);
    return v.map((x,i)=>parse(x,`${p}[${i}]`));
  };
}
const text = (min=1): Parser<string> => (v,p) => typeof v==='string' && v.length>=min ? v : invalid(p,`字符串至少 ${min} 字符`);
const optional = <T>(parse: Parser<T>): Parser<T|undefined> => (v,p) => v===undefined ? undefined : parse(v,p);
const enumeration = (...choices:string[]): Parser<string> => (v,p) => typeof v==='string' && choices.includes(v) ? v : invalid(p,choices.join('|'));
const number = (lo:number,hi:number,integer=false): Parser<number> => (v,p) => typeof v==='number' && v>=lo && v<=hi && (!integer||Number.isInteger(v)) ? v : invalid(p,`需要 ${lo}..${hi} 内的${integer?'整':''}数`);
const slider = number(1,5,true);
const state = enumeration('misreads','unknown','partial','knows');
const quote: Parser<string> = (v,p) => v === undefined || v === '' ? '' : text(4)(v,p);
const chapter: Parser<string> = (v,p) => typeof v === 'string' && /^C\d{3,}$/.test(v) ? v : invalid(p,'无效章号');
const character = object({
  name: text(), aliases: list(text()), tier: enumeration('lead','core_support','antagonist'),
  function_archetype: text(2), obligatory_scenes: list(text()),
  desire: text(), fear: text(), bottom_line: text(), misbelief_lie: text(2), wound_ghost: text(2),
  slider_profile: object({sympathy:slider,competence:slider,proactivity:slider,moving_slider:text(2)}),
  voice_signature: text(2), arc: object({start:text(),end:text(),turns:list(object({chapter_id:chapter,shift:text()}))}),
  relationship_role: text(), evidence_chapters: list(chapter,1),
});
const viewer = object({
  viewer: text(), facet: text(), steal_channel: enumeration('S','T','E','A','L'),
  shot_structure: enumeration('reaction_before','reaction_after','concurrent','replaces_description','multi_observer_contrast'),
  portrait_function: text(), evidence: list(object({chapter_id:chapter,quote,note:optional(text())}),1),
});
const reveal = object({
  batch_order: number(1,Infinity,true), audience_batch: text(), knowledge_state: state,
  trigger_beat: text(2), chapter_ref: chapter, rtb_beat: optional(text()), position_pct: optional(number(0,100)),
  reader_state: state, payoff_type: text(2), planted_ref: list(chapter),
});
export const parseCharacters = object({
  characters: list(character,3),
  pov_portrait_ledger: list(object({subject:text(),viewers:list(viewer,2)}),1),
  reveal_schedule: list(object({secret_id:text(),secret_desc:text(2),rows:list(reveal,2)}),1),
  reveal_invariants: list(text(),1),
  character_recipe_cards: list(object({name:text(),trigger:text(),effect:text(),evidence_chapters:list(chapter,1)}),3),
});
const span = {from_chapter:chapter,to_chapter:chapter};
export const parseStory = object({
  logline: text(5), book_synopsis: text(150),
  story_threads: list(object({
    thread_name:text(),thread_type:text(),positioning:text(5),
    stages:list(object({...span,stage_summary:text(20)}),1),linked_secret_ids:list(text()),
  }),2),
  story_segments: list(object({segment_title:text(),...span,summary:text(40),turn:text(5)}),3),
  setting_bible: list(object({category:text(),item:text(),description:text(10),evidence_chapters:list(chapter)}),5),
});
export type CharacterLayer = ReturnType<typeof parseCharacters>;
export type StoryLayer = ReturnType<typeof parseStory>;
