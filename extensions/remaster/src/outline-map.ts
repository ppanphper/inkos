import { createHash } from 'node:crypto';
import { renderCard } from './outline-card.ts';
import type { Card } from './outline-card.ts';

type Span={start:number;end:number};
type Generated=Span & {chapter:number;raw:string;body:string};
type Section=Span & {first:number;last:number;title:string;text:string};
export type MapView={sections:Section[];cards:Map<number,Generated>;owner:(n:number)=>Section|undefined;inPlace:(card:Generated)=>boolean;end:number};
export const fingerprint=(c:Generated)=>'sha256:'+createHash('sha256').update(c.body).digest('hex');

// Keep offsets into the original, including CRLF and trailing spaces. A card's
// closing line ending belongs to the author, not to the replacement span.
function tokens(md:string) {
  type Line={start:number;end:number;text:string;card?:Generated};
  const lines:Line[]=[];
  for(const m of md.matchAll(/[^\n]*(?:\n|$)/g)) {
    if(!m[0])break;
    lines.push({start:m.index,end:m.index+m[0].length,text:m[0].replace(/\r?\n$/,'')});
  }
  const out:Line[]=[];let fence='';
  for(let i=0;i<lines.length;i++) {
    const line=lines[i];
    if(fence){if(line.text.trimEnd().trimStart().startsWith(fence)&&/^ {0,3}(`+|~+)\s*$/.test(line.text))fence='';continue;}
    const delim=/^ {0,3}(`{3,}|~{3,})/.exec(line.text);
    if(delim){fence=delim[1];continue;}
    const begin=/^<!-- remaster:chapter ([1-9]\d*) -->$/.exec(line.text);
    if(begin){
      let j=i+1;
      while(j<lines.length&&!/^<!-- \/?remaster:chapter \d+ -->$/.test(lines[j].text))j++;
      const close=lines[j];
      if(close?.text===`<!-- /remaster:chapter ${begin[1]} -->`){
        const end=close.start+close.text.length;
        out.push({...line,card:{chapter:+begin[1],start:line.start,end,body:md.slice(line.end,close.start),raw:md.slice(line.start,end)}});i=j;continue;
      }
    }
    if(/^#{2,3} /.test(line.text))out.push(line);
  }
  return out;
}
export function parseMap(md:string,volume:number):MapView {
  const items=tokens(md), heading=new RegExp(`^## (?:Volume ${volume}|第${volume}卷)(?: · .+)?$`);
  const volumes=items.filter(l=>!l.card&&heading.test(l.text.trimEnd()));
  if(volumes.length!==1)throw Error(`卷纲第 ${volume} 卷应有一个二级标题，找到 ${volumes.length} 个`);
  const begin=volumes[0].end,end=items.find(l=>l.start>=begin&&!l.card&&l.text.startsWith('## '))?.start??md.length;
  const sections:Section[]=[],cards=new Map<number,Generated>();let section:Section|undefined,lastHeading=begin;
  for(const l of items){
    if(l.start<begin||l.start>=end)continue;
    if(l.card){if(cards.has(l.card.chapter))throw Error(`卷纲生成卡重号：${l.card.chapter}`);cards.set(l.card.chapter,l.card);continue;}
    lastHeading=l.start;
    if(section)section.end=l.start;
    section=undefined;
    const title=l.text.slice(4).trimEnd();
    const m=/^(?:Chapters (\d+)[–-](\d+)|Chapter (\d+)|第(\d+)(?:[–-](\d+))?章)(?: · .+)?$/.exec(title);
    if(!m)continue;
    const first=+(m[1]??m[3]??m[4]),last=+(m[2]??m[5]??first);
    if(first<1||last<first||!Number.isSafeInteger(last))throw Error(`卷纲区段范围无效：${title}`);
    const clash=sections.find(s=>s.first<=last&&first<=s.last);
    if(clash)throw Error(`卷纲区段重叠，第 ${Math.max(first,clash.first)} 章同时属于「${clash.title}」与「${title}」`);
    section={title,first,last,start:l.start,end,text:''};sections.push(section);
  }
  // Prompt bodies exclude generated material. Notes outside markers remain.
  for(const s of sections){
    let offset=s.start;
    for(const c of cards.values())if(s.start<c.start&&c.start<s.end){s.text+=md.slice(offset,c.start);offset=c.end;}
    s.text+=md.slice(offset,s.end);
  }
  const owner=(n:number)=>sections.find(s=>s.first<=n&&n<=s.last);
  const inside=(c:Generated,s:Section)=>c.start>=s.start && c.end<=s.end;
  // Unsectioned shares the final section's end offset. Its group belongs
  // after the last heading and after all correctly placed section cards.
  let tailStart=lastHeading;
  for(const c of cards.values()){
    const s=owner(c.chapter);if(s&&inside(c,s))tailStart=Math.max(tailStart,c.end);
  }
  const inPlace=(c:Generated)=>{const s=owner(c.chapter);return s?inside(c,s):c.start>=tailStart;};
  return {cards,sections,end,owner,inPlace};
}
export function mergeCards(md:string,volume:number,batch:Card[],view=parseMap(md,volume)):string {
  const edits:{start:number;end:number;text:string}[]=[];
  const inserts=new Map<number,string[]>();
  const existing=[...view.cards.values()].filter(view.inPlace);
  // The last section and Unsectioned can share the same insertion offset.
  // Keep the unsectioned group last even when its chapters have lower IDs.
  const ordered=[...batch].sort((a,b)=>Number(!view.owner(a.chapter))-Number(!view.owner(b.chapter))||a.chapter-b.chapter);
  for(const card of ordered){
    const rendered=renderCard(card), old=view.cards.get(card.chapter);
    if(old&&view.inPlace(old)){if(old.raw!==rendered)edits.push({start:old.start,end:old.end,text:rendered});continue;}
    if(old)edits.push({start:old.start,end:old.end,text:''}); // leave its trailing newline/author notes behind
    const section=view.owner(card.chapter);
    const next=existing.find(c=>c.chapter>card.chapter&&view.owner(c.chapter)===section);
    const tail=section&&existing.find(c=>c.start>=section.start&&c.start<section.end&&!view.owner(c.chapter));
    const at=next?.start??tail?.start??section?.end??view.end;
    if(!inserts.has(at))inserts.set(at,[]);
    inserts.get(at)!.push(rendered);
  }
  for(const [at,rows] of inserts)edits.push({start:at,end:at,text:(at&&md[at-1]!=='\n'?'\n':'')+rows.join('\n')+'\n'});
  edits.sort((a,b)=>a.start-b.start||a.end-b.end);
  let start=0,result='';for(const e of edits){result+=md.slice(start,e.start)+e.text;start=e.end;}
  return result+md.slice(start);
}
