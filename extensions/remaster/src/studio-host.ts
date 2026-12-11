import { isIP } from 'node:net';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Server } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recoverAtomicFileSets, loadProjectConfig } from './inkos.ts';
import { exists, withLock } from './storage.ts';
import { outlineRunFiles } from './outline-run-files.ts';
import { extensionApi } from './studio-api.ts';
import { errorResponse, HttpError, safeSegments, staticFile } from './studio-http.ts';
import { StudioJobs } from './studio-jobs.ts';

const extension=fileURLToPath(new URL('../',import.meta.url));
const studio=new URL('../../../packages/studio/',import.meta.url);
const dist=fileURLToPath(new URL('dist/',studio));
const build='先执行 pnpm --filter @actalk/inkos-studio build';
const mime:Record<string,string>={'.js':'application/javascript','.css':'text/css','.html':'text/html; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.json':'application/json','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf'};
async function installMissing(root:string){
  const {checked}=outlineRunFiles(root),items=['profiles/remaster-source.json','skills/inkos-remaster'];
  const target=(item:string)=>join(root,item.startsWith('profiles/')?'.inkos':'',item);
  if((await Promise.all(items.map(async item=>exists(await checked(target(item)))))).every(Boolean))return;
  await withLock(join(root,'.remaster-install.lock'),async()=>{
    for(const item of items){const dest=await checked(target(item));if(await exists(dest))continue;
      const parent=dirname(dest);await mkdir(parent,{recursive:true});
      const stage=await mkdtemp(join(parent,'.remaster-install-'));
      try{
        await cp(join(extension,item),join(stage,'item'),{recursive:true});
        await rename(join(stage,'item'),dest);
      }finally{await rm(stage,{recursive:true,force:true});}
    }
  });
}
async function asset(path:string|null,transform?:(s:string)=>string){
  if(path)try{
    const data=await readFile(path);return new Response(transform?transform(data.toString('utf8')):new Uint8Array(data),{headers:{'content-type':mime[extname(path)]??'application/octet-stream'}});
  }catch{/* file removed after resolution */}
  return errorResponse(new HttpError(404,'未找到文件'));
}
/** Node listens on the requested interface; Studio classifies a loopback
 * listener by one of a few exact spellings, not by address range. */
export function normalizeStudioBind(input='127.0.0.1') {
  let hostname=input.trim().toLowerCase()||'127.0.0.1';
  if(/^\[.*\]$/.test(hostname)&&isIP(hostname.slice(1,-1))===6)hostname=hostname.slice(1,-1);
  const mappedLoopback=(address:string)=>/^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(address);
  if(isIP(hostname)===6){
    const [address,zone]=hostname.split('%'),canonical=new URL(`http://[${address}]`).hostname.slice(1,-1);
    hostname=zone&&canonical!=='::1'&&!mappedLoopback(canonical)?`${canonical}%${zone}`:canonical;
  }
  if(/^[0-9.xa-f]+$/i.test(hostname)){
    // The URL parser, like Node's resolver, also accepts short numeric IPv4.
    try{const ip=new URL('http://'+hostname).hostname;if(isIP(ip)===4)hostname=ip;}catch{/* not an address */}
  }
  if(hostname==='localhost.')hostname='localhost';
  const ipv4=isIP(hostname)===4&&hostname.startsWith('127.');
  return {hostname,policy:ipv4?'127.0.0.1':mappedLoopback(hostname)?'::1':hostname};
}
export async function startRemasterStudio(opts:{root:string;port?:number;hostname?:string;uiDir?:string}){
  const entry=await staticFile(dist,'index.html');
  if(!entry||!await staticFile(dist,'api/server.js'))throw Error(build);
  const original=await readFile(entry,'utf8'),index=original.replace('</head>','<script type="module" src="/ext/remaster/ui/entry.js"></script></head>');
  const css=(original.match(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)??[]).filter(tag=>/\srel\s*=\s*(["'])stylesheet\1/i.test(tag)).join('\n');
  const {createStudioServer}=await import('../../../packages/studio/dist/api/server.js');
  const require=createRequire(new URL('package.json',studio));
  const {serve}=await import(pathToFileURL(require.resolve('@hono/node-server')).href) as typeof import('../../../packages/studio/node_modules/@hono/node-server/dist/index.js');
  const root=await realpath(opts.root),{hostname,policy}=normalizeStudioBind(opts.hostname),uiDir=opts.uiDir??join(extension,'ui');
  await recoverAtomicFileSets(root,true);
  const config=await loadProjectConfig(root,{consumer:'studio',requireApiKey:false});
  await installMissing(root);
  const aliasOrigin=hostname!==policy?`http://${hostname.includes(':')?'['+hostname+']':hostname}`:undefined;
  const app=createStudioServer(config,root,{hostname:policy,allowedOrigins:aliasOrigin?[aliasOrigin]:undefined}),jobs=new StudioJobs(root),api=extensionApi(root,jobs);
  // Internal dispatch for an invalid raw path. Host/origin checks still run
  // before the error response, even if URL normalization changed the route.
  app.get('/ext/remaster/_invalid-path',c=>{
    const api=(c.env as {incoming:{url?:string}}).incoming.url?.startsWith('/ext/remaster/api/');
    return errorResponse(api?new HttpError(400,'接口路径或作品 ID 无效'):new HttpError(404,'未找到文件'));
  });
  for(const route of ['/ext/remaster','/ext/remaster/','/ext/remaster/ui'])app.get(route,c=>c.redirect('/ext/remaster/ui/',302));
  app.all('/ext/remaster/api/*',c=>api(c.req.raw));
  app.get('/ext/remaster/ui/*',async c=>{
    const name=new URL(c.req.url).pathname.slice('/ext/remaster/ui/'.length)||'index.html';
    const path=await staticFile(uiDir,name);
    return asset(path,path===await staticFile(uiDir,'index.html')?s=>s.replace('<!--STUDIO_CSS-->',()=>css):undefined);
  });
  app.get('/assets/*',async c=>asset(await staticFile(dist,new URL(c.req.url).pathname.slice(1))));
  app.get('*',c=>c.req.path.startsWith('/api/v1/')||c.req.path.startsWith('/ext/')?c.notFound():c.html(index));
  const server=serve({port:opts.port??4567,hostname,overrideGlobalObjects:false,fetch:(req,env)=>{
    // Studio derives allowed Host names from allowedOrigins. Allow the bound
    // IP as Host only; the extra entry must never grant cross-origin access.
    if(aliasOrigin&&req.headers.get('Origin')===aliasOrigin&&new URL(req.url).origin!==aliasOrigin)
      return errorResponse(new HttpError(403,'不允许跨源访问 Studio'));
    // WHATWG URL removes literal and encoded dot segments. The adapter still
    // supplies the original request target; don't let a traversal hit the SPA.
    const raw=env.incoming.url?.split('?',1)[0]??'';
    if(!raw.startsWith('/api/v1/')&&!safeSegments(raw)){
      const invalid=new Request(new URL('/ext/remaster/_invalid-path',req.url),{headers:req.headers});
      return app.fetch(invalid,env);
    }
    return app.fetch(req,env);
  }}) as Server;
  await once(server,'listening');const address=server.address();if(!address||typeof address==='string')throw Error('无法获取监听端口');
  console.log(`InkOS Studio（含拆书仿写）running on http://${hostname.includes(':')?'['+hostname+']':hostname}:${address.port}`);
  let closing:Promise<void>|undefined;
  return {port:address.port,close:()=>closing??=(async()=>{
    await jobs.shutdown();await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});
  })()};
}
