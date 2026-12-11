import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { core } from '../src/inkos.ts';
import { cid, ids, project, row, run } from './fixtures.ts';
import type { ModelCaller } from '../src/types.ts';

export const table = '## Volume table\n\n| Volume | Title | Chapters | Words per chapter | Source chapters |\n|---|---|---|---|---|\n| 1 | Trial | 1–4 | 2500 | C001-C004 |\n';
export const map = 'Author preface  \r\n## Volume 1 · Trial\r\nintro\r\n### Chapters 1–2 · Ice\r\nKeep  these bytes.\r\n### Chapter 3 · Bridge\r\nStandalone author section.\r\n## 第2卷\r\nOther volume';
export const story = (root:string)=>join(root,'works/b/source/story');
export const mapFile = (root:string)=>join(story(root),'outline/volume_map.md');
export const planFile = (root:string)=>join(root,'works/a/source/adaptation-plan.md');
export const batchDir = (root:string,batch:string)=>run(root,'outline/b/v1',batch);
export function card(chapter:number,title='Ice') {
  return { chapter,title,pov:'Rose',beat:'Chapters 1–2 · Ice',source:cid(chapter),words:2500,opening_role:chapter<=3?'The promise':'',synopsis:'Rose finds the note.',scenes:['Open the door'],emotional_beat:'Hope -> fear',reader_reward:'A clue',open_debt:'Missing key',new_problem:'Lost map',hook:{type:'decision',text:'Turn back?'},entry_pickup:'Note',progress_cap:'Only the door',do_not_reveal:['key','room','city'],cast_onstage:['Rose'],must_land_lines:[],anchors:['door','rain'],end_freeze_frame:'Door shuts',plants:[],payoffs:[] };
}
export const reply=(first:number,last:number,title='Ice')=>({text:JSON.stringify({chapters:Array.from({length:last-first+1},(_,i)=>card(last-i,title))})});
export const model=(call:ModelCaller['call'],ref='svc/good'):ModelCaller=>({ref,call});
export const opt=(root:string,models:ModelCaller[])=>({projectRoot:root,book:'b',source:'a',volume:1,batch:2,models});
export async function outlineProject(task:(root:string)=>Promise<void>) {
  await project(async root=>{
    for(const path of [run(root),join(root,'works/a/source'),join(story(root),'outline'),join(story(root),'roles/sub')]) await mkdir(path,{recursive:true});
    const stamp=new Date().toISOString();
    const config=(await core()).BookConfigSchema.parse({id:'b',title:'Trial',genre:'fantasy',platform:'royal-road',language:'en',status:'outlining',createdAt:stamp,updatedAt:stamp,targetChapters:4,chapterWordCount:2500});
    const files:Record<string,string>={
      [run(root,'source.json')]:JSON.stringify({created_at:stamp,input_sha256:'sha'}),[run(root,'ledger.json')]:JSON.stringify({chapter_ledger:ids(4).map(row)}),[run(root,'forbidden-names.json')]:JSON.stringify(['OldName','张三','','  ']),[planFile(root)]:table,[mapFile(root)]:map,
      [join(story(root),'../book.json')]:JSON.stringify(config),[join(story(root),'outline/story_frame.md')]:'Frame {FIRST}',[join(story(root),'roles/sub/hero.md')]:'🐈'.repeat(1501),[join(story(root),'roles/z.md')]:'Role Z'};
    await Promise.all(Object.entries(files).map(([p,v])=>writeFile(p,v))); await task(root);
  });
}
