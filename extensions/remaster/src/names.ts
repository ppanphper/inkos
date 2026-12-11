import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkId } from './id.ts';
import { hasCode, readJson } from './storage.ts';

// Fold Latin letters only: e.g. Greek and Cyrillic source names stay literal.
const fold = (s:string) => s.replace(/\p{Script=Latin}+/gu, latin => latin.toLowerCase());
export function nameMatcher(names:string[]) {
  const needles = names.filter(n=>n.trim()).map(name=>({name,needle:fold(name)}));
  return (line:string) => {
    const haystack=fold(line);
    return needles.filter(({needle})=>haystack.includes(needle)).map(({name})=>name);
  };
}
export async function loadNames(sourceDir:string):Promise<string[]> {
  const names=await readJson(join(sourceDir,'forbidden-names.json')).catch(e=>{
    if(hasCode(e,'ENOENT')) throw Error('缺少 forbidden-names.json，请先跑 compile'); throw e;
  });
  if(!Array.isArray(names)||!names.every(n=>typeof n==='string')) throw Error('禁用表不是字符串数组，请先跑 compile');
  return names.filter(n=>n.trim());
}
// Paths are sorted relative to the root, not by directory traversal order.
export async function markdownFiles(root:string,optional=false) {
  const files:string[]=[];
  const info=await lstat(root).catch(e=>{if(optional&&hasCode(e,'ENOENT'))return null;throw e;});
  if(!info||info.isSymbolicLink()) return files;
  async function walk(dir:string) {
    for(const e of await readdir(join(root,dir),{withFileTypes:true})) {
      const path=dir?`${dir}/${e.name}`:e.name;
      if(e.isDirectory())await walk(path);
      else if(e.isFile()&&e.name.endsWith('.md'))files.push(path);
    }
  }
  await walk('');return files.sort();
}
export async function checkNames(projectRoot:string,book:string,source:string) {
  checkId(book);checkId(source);
  const story=join(projectRoot,'works',book,'source/story');
  const match=nameMatcher(await loadNames(join(projectRoot,'.inkos/remaster',source)));
  const hits:{file:string;line:number;name:string;text:string}[]=[];
  for(const file of await markdownFiles(story)) {
    const lines=(await readFile(join(story,file),'utf8')).split(/\r\n|[\r\n]/);
    lines.forEach((line,i)=>{for(const name of match(line))hits.push({file,line:i+1,name,text:[...line].slice(0,120).join('')});});
  }
  return {hits};
}
