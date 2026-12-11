function repairLikelyUnescapedInnerQuotes(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  let changed = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!inString) {
      out += ch;
      if (ch === "\"") inString = true;
      continue;
    }
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === "\"") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      const next = text[j];
      if (next === ":" || next === "," || next === "}" || next === "]") {
        out += ch;
        inString = false;
      } else {
        out += "”";
        changed = true;
      }
      continue;
    }
    out += ch;
  }
  return changed ? out : text;
}

function firstBalancedObject(text: string) {
  let inString = false;
  let escape = false;
  const stack: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") escape = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if ((ch === "}" && stack.at(-1) === "{") || (ch === "]" && stack.at(-1) === "[")) {
      stack.pop();
      if (stack.length === 0) return {text:text.slice(0,i+1), truncated:false};
    }
  }
  let suffix = inString ? "\"" : "";
  while (stack.length) suffix += stack.pop() === "{" ? "}" : "]";
  return {text:text+suffix, truncated:suffix.length>0};
}

// Only line-leading opening tags delimit external reasoning. An inline quote
// in the preamble must not consume the closing tag inside the actual answer.
export function recoverJsonResult(reply: string): {value:unknown;truncated:boolean} {
  const text = reply.replace(/(^|[\r\n])[^\S\r\n]*(?:<think\b[^>]*>[\s\S]*?<\/think>[^\S\r\n]*)+/gi,'$1').trim()
    .replace(/^```\w*\s*/, '').replace(/\s*```$/, '');
  function parse(s: string): unknown {
    try { return JSON.parse(s); } catch { /* attempt inner-quote repair */ }
    const repaired = repairLikelyUnescapedInnerQuotes(s);
    if (repaired !== s) { try { return JSON.parse(repaired); } catch { /* try other boundaries */ } }
    return undefined;
  }
  const complete=(value:unknown)=>({value,truncated:false});
  const direct = parse(text);
  if (direct !== undefined) return complete(direct);
  function recoverRoot(l:number) {
    if (l < 0) return complete(undefined);
    const tail=text.slice(l), r=text.lastIndexOf(tail[0]==='['?']':'}');
    if (r > l) {
      const sliced = parse(text.slice(l,r+1));
      if (sliced !== undefined) return complete(sliced);
    }
    const first=firstBalancedObject(tail), value=parse(first.text);
    if(value!==undefined&&!first.truncated)return complete(value);
    // Inner quotes can expose a literal brace to the scanner. Prefer a complete
    // repaired root over one that required inventing closing delimiters.
    const repaired=repairLikelyUnescapedInnerQuotes(tail);
    if(repaired!==tail){
      const other=firstBalancedObject(repaired), alternative=parse(other.text);
      if(alternative!==undefined&&(value===undefined||!other.truncated))return {value:alternative,truncated:other.truncated};
    }
    return {value,truncated:value!==undefined&&first.truncated};
  }
  if(text.startsWith('[')){
    // A complete standalone citation (e.g. [1]) can precede the object.
    // Look beyond its closing bracket, never inside a real array of objects.
    const prefix=firstBalancedObject(text);
    if(!prefix.truncated&&Array.isArray(parse(prefix.text))){
      const start=text.indexOf('{',prefix.text.length);
      if(start>=0){const object=recoverRoot(start);if(object.value!==undefined)return object;}
    }
    const array=recoverRoot(0);
    if(array.value!==undefined)return array;
  }
  return recoverRoot(text.indexOf('{'));
}
export function recoverJson(reply:string):unknown {return recoverJsonResult(reply).value;}
