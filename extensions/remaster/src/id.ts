export const idKey = (id: string) => id.toLowerCase();
export function checkId(id: string) {
  if (!id || id.length > 120 || id !== id.trim() || id === '.' || id.includes('..') || id.toLowerCase().includes('.bak-') || /[\u0000-\u001f\u007f/\\:*?"'`{}<>|]/u.test(id)) throw Error('无效 --id：须为安全的作品资源 ID');
}
