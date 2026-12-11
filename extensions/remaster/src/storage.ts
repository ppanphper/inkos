import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isRecord } from './types.ts';

export function hasCode(error: unknown, code: string) { return isRecord(error) && error.code === code; }
export async function exists(path: string) {
  try { await lstat(path); return true; }
  catch (e) { if (hasCode(e,'ENOENT')) return false; throw e; }
}
export async function readJson(path: string): Promise<unknown> { return JSON.parse(await readFile(path,'utf8')); }
export async function atomicWrite(path: string, text: string | Uint8Array, beforeRename?: () => Promise<void>) {
  const tmp = join(dirname(path),`.pending-${randomUUID()}`);
  try { await writeFile(tmp,text,{flag:'wx',mode:0o600}); if(beforeRename) await beforeRename(); await rename(tmp,path); }
  finally { await rm(tmp,{force:true}); }
}
export const writeJson = (path: string, value: unknown, beforeRename?: () => Promise<void>) => atomicWrite(path,JSON.stringify(value,null,2)+'\n',beforeRename);

export async function lockOwner(path: string) {
  let pid: number | undefined;
  try {
    const text = await readFile(path,'utf8');
    let recorded: unknown;
    try { const lock: unknown = JSON.parse(text); recorded = isRecord(lock) ? lock.pid : undefined; }
    catch { // Only trust a complete, delimited PID, never a truncated number.
      const match = /^\s*\{\s*"pid"\s*:\s*(\d+)\s*[,}]/.exec(text);
      if (match) recorded = Number(match[1]);
    }
    if (typeof recorded === 'number' && Number.isSafeInteger(recorded) && recorded > 0) pid = recorded;
  } catch { /* An unreadable/unfinished lock is still an exclusive lock. */ }
  let alive: boolean | null = null;
  if (pid !== undefined) {
    try { process.kill(pid,0); alive = true; }
    catch (e) { if (hasCode(e,'ESRCH')) alive = false; else if (hasCode(e,'EPERM')) alive = true; }
  }
  return {pid,alive};
}
export async function lockConflict(path: string): Promise<never> {
  const {pid,alive} = await lockOwner(path);
  const running = alive === null ? '未知' : alive ? '是' : '否';
  throw Error(`写者锁已存在: ${path}；pid=${pid ?? '未知'}，仍在运行=${running}。确认没有进程在跑后手动删除该锁文件`);
}
export async function withLock<T>(path: string, work: () => Promise<T>, onConflict = lockConflict) {
  await mkdir(dirname(path),{recursive:true});
  const handle = await open(path,'wx',0o600).catch(e => { if (hasCode(e,'EEXIST')) return onConflict(path); throw e; });
  try {
    await handle.writeFile(JSON.stringify({pid:process.pid,started_at:new Date().toISOString()}));
    return await work();
  } finally {
    try {
      // Never remove a replacement if someone manually removed a live lock.
      const own = await handle.stat({bigint:true}), current = await lstat(path,{bigint:true});
      if (own.ino === current.ino && own.dev === current.dev) await unlink(path);
    } catch (e) { if (!hasCode(e,'ENOENT')) throw e; }
    finally { await handle.close(); }
  }
}
export async function backupRun(dir: string) {
  if (!await exists(dir)) return;
  let stamp = Date.now();
  while (await exists(`${dir}.bak-${stamp}`)) stamp++;
  await rename(dir,`${dir}.bak-${stamp}`);
}
