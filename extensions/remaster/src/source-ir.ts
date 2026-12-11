import type { CharacterLayer, StoryLayer } from './layer-schema.ts';
import type { Entry, Language } from './types.ts';

export function forbiddenNames(c:CharacterLayer,s:StoryLayer) {
  const names = c.characters.flatMap(ch=>[ch.name,...ch.aliases]);
  for (const e of s.setting_bible) if (/势力|组织|地点|道具/.test(e.category)) names.push(e.item);
  return [...new Set(names)].sort((a,b)=>Array.from(b).length-Array.from(a).length);
}
const none = '（无）';
const list = (values:string[]) => values.join('、') || none;
function table(header:string[],rows:(string|number)[][]) {
  if (!rows.length) return none;
  const escape = (v:string|number) => String(v).replaceAll('\\','\\\\').replaceAll('|','\\|').replace(/\r\n?|\n/g,'<br>');
  const row = (cells:(string|number)[]) => '| '+cells.map(escape).join(' | ')+' |';
  return [row(header),row(header.map(()=>'---')),...rows.map(row)].join('\n');
}
function characterCard(ch:CharacterLayer['characters'][number]) {
  const p = ch.slider_profile;
  const arc = [ch.arc.start,...ch.arc.turns.map(t=>`${t.chapter_id} ${t.shift}`),ch.arc.end].join(' → ');
  const fields = [
    `别称：${list(ch.aliases)}`, `功能原型：${ch.function_archetype}`, `想要：${ch.desire}`, `恐惧：${ch.fear}`,
    `底线：${ch.bottom_line}`, `谎言：${ch.misbelief_lie}`, `旧伤：${ch.wound_ghost}`,
    `滑杆：同情 ${p.sympathy} / 能力 ${p.competence} / 主动 ${p.proactivity}；${p.moving_slider}`,
    `口吻：${ch.voice_signature}`, `弧光：${arc}`, `关系角色：${ch.relationship_role}`,
  ];
  return [`### ${ch.name}（${ch.tier}）`,fields.map(line=>'- '+line).join('\n')];
}
type SourceIr = {
  id:string; language:Language; bases:string[]; ledger:Entry[]; headings:string[]; names:string[];
  characters:Partial<CharacterLayer>; story:Partial<StoryLayer>; generatedAt:string;
};
export function renderSourceIr(input:SourceIr) {
  const {id,language,bases,ledger,headings,characters:c,story:s,names,generatedAt} = input;
  const parts = [
    `# 源书拆解：${id}`,
    `> 章数 ${ledger.length} · 语言 ${language} · 账本底稿模型 ${list([...new Set(bases)])} · 生成于 ${generatedAt}`,
  ];
  function section(title:string,body:string[]) { parts.push(`## ${title}`,body.filter(Boolean).join('\n\n') || none); }
  section('一句话卖点',[s.logline ?? none]);
  section('全书梗概',[s.book_synopsis ?? none]);
  section('故事线',(s.story_threads ?? []).flatMap(t=>[
    `### ${t.thread_name}（${t.thread_type}）`,t.positioning,...t.stages.map(st=>`${st.from_chapter}–${st.to_chapter}：${st.stage_summary}`),
  ]));
  section('分段脉络',(s.story_segments ?? []).flatMap(st=>[
    `### ${st.segment_title}（${st.from_chapter}–${st.to_chapter}）`,st.summary,`转折：${st.turn}`,
  ]));
  const settings = new Map<string,string[][]>();
  for (const e of s.setting_bible ?? []) {
    if (!settings.has(e.category)) settings.set(e.category,[]);
    settings.get(e.category)!.push([e.item,e.description,list(e.evidence_chapters)]);
  }
  section('设定集',[...settings].flatMap(([k,rows])=>[`### ${k}`,table(['条目','说明','证据章'],rows)]));
  section('人物',(c.characters ?? []).flatMap(characterCard));
  section('揭秘时间表',(c.reveal_schedule ?? []).flatMap(sec=>[
    `### ${sec.secret_id}：${sec.secret_desc}`,
    table(['批次','观众','知情态','触发','章','读者态','爽点'],sec.rows.map(r=>[
      r.batch_order,r.audience_batch,r.knowledge_state,r.trigger_beat,r.chapter_ref,r.reader_state,r.payoff_type,
    ])),
  ]));
  section('人设配方卡',[table(['名称','触发','作用','证据章'],(c.character_recipe_cards ?? []).map(card=>[
    card.name,card.trigger,card.effect,list(card.evidence_chapters),
  ]))]);
  section('专名禁用表',[names.map(n=>'- '+n).join('\n')]);
  section('逐章账本',ledger.flatMap((r,i)=>[
    `### ${r.chapter_id} ${headings[i]}`,r.zhanggang,
    table(['序号','事件','价值变化','转折','功能'],r.scenes.map(x=>[
      x.seq,x.story_event,`${x.value_shift.from} → ${x.value_shift.to}`,x.turning_point,x.function_tag,
    ])),
    `埋：${list(r.expectation_ledger.planted)}`,`收：${list(r.expectation_ledger.paid)}`,
  ]));
  return parts.join('\n\n')+'\n';
}
