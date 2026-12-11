export type Volume = {volume:number;title:string;first:number;last:number;words:number;sourceFirst:number;sourceLast:number};
const columns=['Volume','Title','Chapters','Words per chapter','Source chapters'];
const cells=(line:string)=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(c=>c.trim().replace(/\\\|/g,'|'));
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
const integer=(s:string)=>/^\d+$/.test(s)&&positive(Number(s));
const cid=(n:number)=>'C'+String(n).padStart(3,'0');
export function parseVolume(plan:string,number:number,ledger:ReadonlySet<string>):Volume {
  // Fenced examples and literal pipes in plan prose are not volume tables.
  // Blank rather than remove code lines so diagnostics retain file line numbers.
  let fence='';
  const lines=plan.split(/\r?\n/).map(line=>{
    const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(fence){if(marker?.[1].startsWith(fence)&&!marker[2].trim())fence='';return '';}
    if(marker){fence=marker[1];return '';}
    return line;
  });
  function invalid(i:number,col:string,why:string):never {throw Error(`卷表第 ${i+1} 行 ${col} 列：${why}；请在 Studio 对话里按 Skill 的卷表格式修正`);}
  const heading=lines.findIndex(l=>l.trimEnd()==='## Volume table');
  if(heading===-1)invalid(0,columns[0],'缺少 ## Volume table');
  let i=heading+1;
  while(i<lines.length&&!/^#{1,2}\s/.test(lines[i])){
    if(lines[i].includes('|')&&(cells(lines[i])[0]===columns[0]||cells(lines[i+1]??'').every(s=>/^:?-+:?$/.test(s))))break;
    i++;
  }
  const header=cells(lines[i]??'');
  columns.forEach((col,j)=>{if(header[j]!==col)invalid(i,col,'列名不符或表缺失');});
  if(header.length!==5)invalid(i,columns[4],'表头多余列');
  const sep=cells(lines[++i]??'');
  if(sep.length!==5||!sep.every(s=>/^:?-+:?$/.test(s)))invalid(i,columns[Math.max(0,sep.findIndex(s=>!/^:?-+:?$/.test(s)))]??columns[4],'分隔行无效');
  let previous:Volume|undefined,target:Volume|undefined;
  for(i++;i<lines.length&&lines[i].includes('|');i++) {
    const [v,title,chapters,words,source,...extra]=cells(lines[i]);
    if(!integer(v)||+v!==(previous?.volume??0)+1)invalid(i,columns[0],'卷号须从 1 连续');
    if(!title)invalid(i,columns[1],'标题为空');
    const range=/^(\d+)[–-](\d+)$/.exec(chapters);
    if(!range||!integer(range[1])||!integer(range[2])||+range[1]!==1+(previous?.last??0)||+range[2]<+range[1])invalid(i,columns[2],'章节范围无效或不连续');
    if(!integer(words))invalid(i,columns[3],'须为正整数');
    const src=/^(C\d{3,})[–-](C\d{3,})$/.exec(source);
    if(!src||extra.length)invalid(i,columns[4],'源章范围格式不符');
    const first=Number(src[1].slice(1)),last=Number(src[2].slice(1));
    if(!positive(first)||!positive(last)||last<first||(previous&&first!==previous.sourceLast+1)||cid(first)!==src[1]||cid(last)!==src[2])invalid(i,columns[4],'源章范围无效或不连续');
    for(let n=first;n<=last;n++)if(!ledger.has(cid(n)))invalid(i,columns[4],`${cid(n)} 不在账本内`);
    previous={volume:+v,title,first:+range[1],last:+range[2],words:+words,sourceFirst:first,sourceLast:last};
    if(+v===number)target=previous;
  }
  return target??invalid(i,columns[0],`没有第 ${number} 卷`);
}
export function sourceRange(v:Volume,n:number) {
  const i=n-v.first,s=v.sourceLast-v.sourceFirst+1,t=v.last-v.first+1;
  const a=v.sourceFirst+Math.floor(i*s/t),b=Math.max(a,v.sourceFirst+Math.floor((i+1)*s/t)-1);
  return {first:a,last:b,label:a===b?cid(a):`${cid(a)}–${cid(b)}`};
}
export function planBatches(v:Volume,chapters:string|undefined,size:number) {
  if(!positive(size)||size>20)throw Error('--batch 必须为 1–20 的整数');
  const m=chapters===undefined?null:/^(\d+)(?:[–-](\d+))?$/.exec(chapters);
  if(!m&&chapters!==undefined)throw Error('--chapters 应为 a 或 a-b');
  const a=m?+m[1]:v.first,b=m?+(m[2]??m[1]):v.last;
  if(a<v.first||b>v.last||a>b)throw Error(`--chapters 超出卷范围 ${v.first}–${v.last} 或起止颠倒`);
  const batches:number[][]=[];
  for(let n=a;n<=b;n+=size)batches.push(Array.from({length:Math.min(size,b-n+1)},(_,i)=>n+i));
  return batches;
}
