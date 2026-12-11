import { createHash } from 'node:crypto';
import { splitSourceChapters } from './inkos.ts';
import type { Block, Chapter, Language } from './types.ts';

function counts(text: string) {
  let chars = 0, han = 0;
  for (const cp of text) {
    if (/\s/u.test(cp)) continue;
    chars++; if (/\p{Script=Han}/u.test(cp)) han++;
  }
  return {chars, han};
}
export function resolveLanguage(text: string, lang: Language | 'auto'): Language {
  if (lang === 'zh' || lang === 'en') return lang;
  if (lang !== 'auto') throw Error('--lang 应为 zh、en 或 auto');
  const {han, chars} = counts(text);
  return chars && han * 10 >= chars * 3 ? 'zh' : 'en';
}
export async function prepareSource(bytes: Uint8Array, lang: Language | 'auto' = 'auto') {
  let text: string;
  try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
  catch { text = new TextDecoder('gb18030').decode(bytes); }
  text = text.replace(/^\uFEFF/, '');
  const chapters: Chapter[] = [];
  for (const {title,heading,content} of await splitSourceChapters(text)) {
    const count = counts(content);
    if (count.chars) chapters.push({id:`C${String(chapters.length+1).padStart(3,'0')}`,title,heading,content,...count});
  }
  const total = chapters.reduce((sum,c) => sum+c.chars, 0);
  if (!chapters.length || total > 20000 * chapters.length || (chapters.length < 3 && counts(text).chars > 50000)) {
    throw Error(`切章异常：${chapters.length} 章，正文 ${total} 字；请检查原文章标题`);
  }
  return {chapters, language:resolveLanguage(text,lang), input_sha256:createHash('sha256').update(bytes).digest('hex')};
}
export function planBlocks(chapters: Chapter[], limit: number): Block[] {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw Error('--block-tokens 必须是正整数');
  // Integer hundredths make the exact token boundary independent of rounding.
  const cost = (c: Chapter) => c.han*130 + (c.chars-c.han)*35;
  const budget = (limit - 10000) * 100;
  const groups: Chapter[][] = [];
  let group: Chapter[] = [], used = 0;
  for (const c of chapters) {
    const extra = cost(c);
    if (group.length && (group.length === 22 || used + extra > budget)) {
      groups.push(group); group = []; used = 0;
    }
    group.push(c); used += extra;
  }
  if (group.length) groups.push(group);
  // Greedy groups are maximal, so a remaining short tail cannot be merged.
  // Try only equal chapter counts (difference <= 1), without moving earlier blocks.
  const tail = groups.at(-1), prev = groups.at(-2);
  if (prev && tail && tail.length < 8) {
    const pair = [...prev,...tail];
    const fits = (cs: Chapter[]) => cs.length <= 22 && cs.reduce((n,c) => n + cost(c),0) <= budget;
    for (const cut of new Set([Math.ceil(pair.length/2),Math.floor(pair.length/2)])) {
      const left = pair.slice(0,cut), right = pair.slice(cut);
      if (fits(left) && fits(right)) {
        groups.splice(-2,2,left,right);
        break;
      }
    }
  }
  return groups.map((chapters,i) => ({id:`B${String(i+1).padStart(3,'0')}`, range:`${chapters[0].id}-${chapters.at(-1)!.id}`,chapters}));
}
