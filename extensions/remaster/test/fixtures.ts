import { layerReply } from './layer-fixtures.ts';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelCaller } from '../src/types.ts';

export const cid = (n: number) => `C${String(n).padStart(3, '0')}`;
export const ids = (n: number, start = 1) => Array.from({length: n}, (_, i) => cid(start+i));
export const book = (n: number) => ids(n).map((id,i) => `第${i+1}章 标题${id}\n藏在井里的秘密${id}`).join('\n');
export function row(id: string) {
  return { chapter_id: id, title: '出门', zhanggang: `冒雨出发${id}`, scenes: [{ seq: 1, story_event: '出门', word_share: 100, value_shift: {from:'阴',to:'晴'}, polarity:'-/+', turning_point:'action', function_tag:'反转', on_stage:['老王'], pov:'老王' }], emotion_curve: { heroine:[0], reader:[1] }, five_commandments:{ ii:'下雨',pc:'没伞',crisis:'去留',climax:'冒雨',resolution:'雨停',watery:false }, expectation_ledger:{ planted:[`伏笔${id}`], paid:[] as string[], instant:[] as string[], midterm:[] as string[], book:[] as string[] } };
}
export function payload(chapters: string[], block = 'B001') {
  return { block_id:block, chapter_range:`${chapters[0]}-${chapters.at(-1)}`, chapter_ledger: chapters.map(row), qa_selfcheck:chapters.map(id => ({ chapter_id:id, questions:[`问题${id}`, '谁出门？', '雨停了吗？'] })) };
}
export function requested(prompt: string) {
  const m = /本块 `(B\d+)`，覆盖 C(\d+)\.\.C(\d+)，共 (\d+) 章/.exec(prompt);
  if (!m || +m[3] - +m[2] + 1 !== +m[4]) throw Error('bad prompt range');
  return payload(ids(+m[4], +m[2]), m[1]);
}
export function caller(ref: string, fn: ModelCaller['call'] = async messages => ({text:JSON.stringify(requested(messages[1].content))})): ModelCaller { return {ref, async call(messages,options) {
  const layer=layerReply(messages[1].content);
  return layer ? {text:JSON.stringify(layer)} : fn(messages,options);
}}; }
export async function project(fn:(root:string)=>Promise<void>, text = book(1)) {
  const parent = new URL('../.test-tmp/',import.meta.url);
  await mkdir(parent,{recursive:true});
  const root = await mkdtemp(fileURLToPath(new URL('project-',parent)));
  try { await writeFile(join(root,'book.txt'),text); await fn(root); }
  finally { await rm(root,{recursive:true,force:true}); }
}
export const opts = (root:string, models = [caller('svc/m')]) => ({projectRoot:root,input:join(root,'book.txt'),id:'a',models});
export const run = (root:string, ...path:string[]) => join(root,'.inkos/remaster/a',...path);
export const json = async (path:string) => JSON.parse(await readFile(path,'utf8'));
export async function snapshot(root:string) {
  const result: Record<string,string> = {};
  async function walk(dir:string) {
    for (const e of await readdir(dir,{withFileTypes:true})) {
      const file = join(dir,e.name);
      if (e.isDirectory()) await walk(file); else result[file.slice(root.length)] = await readFile(file,'utf8');
    }
  }
  await walk(root); return result;
}
