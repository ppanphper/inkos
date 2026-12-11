import { parseArgs } from 'node:util';
import { startRemasterStudio } from '../src/studio-host.ts';

async function main(){
  const {values}=parseArgs({options:{project:{type:'string'},port:{type:'string'},host:{type:'string'}}});
  const port=values.port??process.env.INKOS_STUDIO_PORT??'4567';
  if(!/^\d+$/.test(port)||Number(port)>65535)throw Error('端口须为 0 至 65535 的整数');
  const studio=await startRemasterStudio({root:values.project??process.env.INKOS_PROJECT_ROOT??process.cwd(),hostname:values.host,port:Number(port)});
  const stop=()=>{void studio.close().then(()=>process.exit(0),()=>process.exit(1));};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
main().catch(e=>{console.error(e instanceof Error?e.message:'启动失败');process.exitCode=1;});
