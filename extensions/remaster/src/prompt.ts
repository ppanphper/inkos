import { readFile } from 'node:fs/promises';
import type { Block, Entry, Language, Message } from './types.ts';

type PriorRow = Pick<Entry, 'chapter_id' | 'zhanggang' | 'expectation_ledger'>;
export function priorState(rows: PriorRow[]): string {
  if (!rows.length) return '（无）';
  const tail = rows.slice(-8);
  const summaries = tail.map(r => {
    const chars = Array.from(r.zhanggang);
    return `- ${r.chapter_id}：${chars.slice(0,60).join('')}${chars.length >= 60 ? '…' : ''}`;
  });
  const planted = new Set(rows.flatMap(r => r.expectation_ledger.planted));
  for (const r of rows) for (const hook of r.expectation_ledger.paid) planted.delete(hook);
  const open = [...planted].slice(-12);
  return `前序 ${tail.length} 章速览：\n${summaries.join('\n')}` + (open.length ? `\n未收伏笔（供 paid 连贯参考，勿回填）：${open.join('；')}` : '');
}
export function substitute(template: string, values: Record<string,string>): string {
  const result = template.replace(/\{([A-Z_]+)\}/g,(whole,key:string) => Object.hasOwn(values,key) ? values[key] : whole);
  const residual = /\{[A-Z_]+\}/.exec(result);
  if (residual) throw Error(`未替换模板变量: ${residual[0]}`);
  return result;
}
const read = (file: string) => readFile(new URL(`../prompts/compile/${file}.md`,import.meta.url),'utf8');
export async function loadSystem(genre?:string) {
  if (genre !== undefined && genre !== 'cn-sweet-romance') throw Error(`未知 --genre: ${genre}`);
  const [system,gold,plugin] = await Promise.all([read('system-v2'),read('gold-example'),genre ? read(`genre-plugin-${genre}`) : '']);
  return substitute(system,{GENRE_BLOCK:plugin,MODEL_BLOCK:'',BOOK_CONTEXT_BLOCK:'',GOLD_EXAMPLE_BLOCK:gold});
}
export async function loadPrompt(genre?: string) {
  const [instruction,task,tail] = await Promise.all([loadSystem(genre),read('user-task-ledger'),read('user-tail')]);
  return (block: Block, prior: PriorRow[], language: Language): Message[] => {
    const values = {BLOCK_ID:block.id,FIRST_CID:block.chapters[0].id,LAST_CID:block.chapters.at(-1)!.id,CHAPTER_COUNT:String(block.chapters.length),PRIOR_STATE_BLOCK:priorState(prior)};
    const source = block.chapters.map(c => `${c.id} ${c.heading}\n${c.content}`).join('\n\n');
    return [{role:'system',content:instruction},{role:'user',content:[substitute(task,values),`源书语言：${language}`,source,substitute(tail,values)].join('\n\n')}];
  };
}
