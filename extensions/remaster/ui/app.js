// 拆书仿写 panel. Native ES module; all dynamic text goes through textContent.
const API = '/ext/remaster/api/';
const STATUS = {running: '运行中', locked: '锁未释放', done: '已完成', failed: '失败', stopped: '已停止'};
const STAGE = {ledger: '逐章账本', layers: '人物与故事', work: '注册作品', done: '完成'};

async function call(path, init) {
  const res = await fetch(path.startsWith('/') ? path : API + path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message ?? `请求失败（HTTP ${res.status}）`);
  return body;
}
const postJson = (path, data) => call(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data ?? {})});

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children.filter(c => c != null));
  return node;
}
function showError(box, error, selector = '.error') {
  const p = box.querySelector(selector);
  p.textContent = error ? (error.message ?? String(error)) : '';
  p.hidden = !error;
}
const modelList = form => form.elements.models.value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
const logText = log => Array.isArray(log) ? log.join('\n') : (log ?? '');

// ---- models ----
async function loadModels() {
  const {services} = await call('models');
  const refs = services.flatMap(s => s.models.map(m => `${s.name}/${m}`));
  for (const form of document.querySelectorAll('form')) {
    const select = form.querySelector('.model-add');
    if (!select) continue;
    for (const ref of refs) select.append(el('option', {value: ref, text: ref}));
    select.addEventListener('change', () => {
      const list = modelList(form);
      if (select.value && !list.includes(select.value)) form.elements.models.value = [...list, select.value].join(', ');
      select.value = '';
    });
    if (!form.elements.models.value && refs[0]) form.elements.models.value = refs[0];
  }
}

// ---- sources ----
const compileForm = document.getElementById('compile-form');
const sourcesBox = document.getElementById('sources').closest('.card');
const sourcesBody = document.querySelector('#sources tbody');
const openDetails = new Set();
let sources = [];
let outlineSourceInit = false; // the first fill may preselect; later fills never switch silently

function progress(s) {
  if (!s.chapter_count) return el('span', {class: 'sub', text: STAGE[s.stage] ?? ''});
  const stage = s.stage === 'done' && s.status === 'done' ? null : el('span', {class: 'sub', text: ` · ${STAGE[s.stage] ?? ''}`});
  return el('span', {}, `${s.covered ?? 0}/${s.chapter_count}`, stage);
}
function actions(s) {
  const busy = s.status === 'running';
  const ops = [
    el('button', {type: 'button', class: 'link', text: openDetails.has(s.id) ? '收起' : '详情', onclick: () => toggleDetail(s.id)}),
  ];
  if (busy) ops.push(el('button', {type: 'button', class: 'link', text: '停止', onclick: () => act(() => postJson(`sources/${encodeURIComponent(s.id)}/stop`))}));
  // A failed or stopped row may still hold older usable results (see stage), so
  // offer 继续 whenever the panel has the saved input to resume from.
  else if (s.has_input && s.status !== 'locked' && (s.status === 'failed' || s.status === 'stopped' || s.stage !== 'done')) ops.push(el('button', {type: 'button', class: 'link', text: '继续', onclick: () => resume(s.id)}));
  if (s.has_work) {
    ops.push(el('a', {href: `/#/work/${encodeURIComponent(s.id)}`, text: '打开作品'}));
    ops.push(el('a', {href: `/#/work-chat/${encodeURIComponent(s.id)}/remaster-source`, text: '对话'}));
  }
  return ops;
}
function statusCell(s) {
  const cell = el('td', {}, el('span', {class: `badge ${s.status}`, text: STATUS[s.status] ?? s.status}));
  if (s.status === 'locked') cell.append(el('div', {class: 'sub', text: `上次运行异常退出。确认没有进程在运行后，删除 .inkos/remaster-locks/${s.id}.lock`}));
  return cell;
}
function renderSources() {
  sourcesBody.replaceChildren();
  for (const s of sources) {
    sourcesBody.append(el('tr', {},
      el('td', {text: s.id}),
      el('td', {text: s.chapter_count ?? '—'}),
      el('td', {}, progress(s)),
      statusCell(s),
      el('td', {class: 'ops'}, ...actions(s))));
    if (openDetails.has(s.id)) {
      const cell = el('td', {colspan: '5', 'data-detail': s.id}, el('span', {class: 'sub', text: '加载中…'}));
      sourcesBody.append(el('tr', {class: 'detail'}, cell));
      loadDetail(s.id, cell);
    }
  }
  sourcesBox.querySelector('.empty').hidden = sources.length > 0;
  fillOutlineSources();
}
async function loadDetail(id, cell) {
  try {
    const d = await call(`sources/${encodeURIComponent(id)}`);
    const rows = (d.blocks ?? []).map(b => el('tr', {},
      el('td', {text: b.block_id}),
      el('td', {text: b.chapter_range ?? ''}),
      el('td', {text: b.selected ? '已选定' : '未完成'}),
      el('td', {}, ...(b.reports ?? []).map(r => el('div', {class: r.ok ? '' : 'sub',
        text: `${r.ref}（第 ${r.round} 轮）${r.ok ? '通过' : `${r.failure}${r.details?.length ? '：' + r.details.slice(0, 3).join('；') : ''}`}`})))));
    const parts = (d.warnings ?? []).map(w => el('p', {class: 'error', text: w}));
    if (rows.length) parts.push(el('table', {}, el('thead', {}, el('tr', {}, ...['块', '章节', '结果', '各模型'].map(t => el('th', {text: t})))), el('tbody', {}, ...rows)));
    parts.push(el('pre', {class: 'log', text: logText(d.log) || '（暂无日志）'}));
    cell.replaceChildren(...parts);
  } catch (error) {
    cell.replaceChildren(el('p', {class: 'error', text: error.message}));
  }
}
function toggleDetail(id) {
  if (openDetails.has(id)) openDetails.delete(id); else openDetails.add(id);
  renderSources();
}
async function refreshSources() {
  try {
    sources = (await call('sources')).sources ?? [];
    showError(sourcesBox, null, '.list-error');
    renderSources();
  } catch (error) { showError(sourcesBox, error, '.list-error'); }
  schedule();
}
// Operation errors live in their own line so the refresh that follows does not erase them.
async function act(fn) {
  try { await fn(); showError(sourcesBox, null, '.op-error'); }
  catch (error) { showError(sourcesBox, error, '.op-error'); }
  await refreshSources();
}
function resume(id) {
  const models = modelList(compileForm);
  if (!models.length) { showError(compileForm, new Error('先在上面的表单里填好模型')); return; }
  act(() => postJson(`sources/${encodeURIComponent(id)}/resume`, {
    models, ensemble: compileForm.elements.ensemble.checked,
    lang: compileForm.elements.lang.value, genre: compileForm.elements.genre.value || undefined,
  }));
}
compileForm.addEventListener('submit', async event => {
  event.preventDefault();
  const data = new FormData(compileForm);
  data.set('models', modelList(compileForm).join(','));
  const button = compileForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await call('compile', {method: 'POST', body: data});
    showError(compileForm, null);
    compileForm.elements.file.value = '';
    compileForm.elements.force.checked = false;
  } catch (error) { showError(compileForm, error); }
  finally { button.disabled = false; }
  await refreshSources();
});

// ---- outline ----
const outlineForm = document.getElementById('outline-form');
const outlineRun = document.getElementById('outline-run');
const namesBox = document.getElementById('names');
const bookLink = document.getElementById('book-link');
const bookHint = document.getElementById('book-hint');
let outlineRunning = false;
let outlineSeq = 0;

function fillOutlineSources() {
  const select = outlineForm.elements.source, current = select.value;
  const ready = sources.filter(s => s.status === 'done');
  // If the chosen source is no longer ready, ask again instead of silently switching.
  select.replaceChildren(el('option', {value: '', text: ready.length ? '请选择' : '没有已完成的源书'}),
    ...ready.map(s => el('option', {value: s.id, text: s.id})));
  if (ready.some(s => s.id === current)) select.value = current;
  else select.value = outlineSourceInit ? '' : ready[0]?.id ?? '';
  if (ready.length) outlineSourceInit = true;
}
async function loadBooks() {
  const {books} = await call('/api/v1/books');
  outlineForm.elements.book.replaceChildren(...(books ?? []).map(b => el('option', {value: b.id, text: b.title ? `${b.title}（${b.id}）` : b.id})));
  updateBookLink();
}
function updateBookLink() {
  const book = outlineForm.elements.book.value;
  bookLink.hidden = bookHint.hidden = !book;
  if (book) bookLink.href = `/#/book/${encodeURIComponent(book)}`;
}
outlineForm.elements.book.addEventListener('change', () => { updateBookLink(); refreshOutline(); });

async function refreshOutline() {
  const book = outlineForm.elements.book.value;
  if (!book) return;
  const seq = ++outlineSeq;
  const stale = () => seq !== outlineSeq || book !== outlineForm.elements.book.value; // a newer request or another book won
  try {
    const r = await call(`outline/${encodeURIComponent(book)}`);
    if (stale()) return;
    outlineRunning = !!r.running;
    const log = logText(r.log);
    outlineRun.hidden = !r.running && r.exit == null && !log;
    outlineRun.querySelector('.status').textContent =
      r.running ? '正在生成细纲…' : r.exit === 0 ? '细纲已写入卷纲。' : r.exit === 'stopped' ? '已停止。' : r.exit == null ? '' : `生成失败（${r.exit}），见下方日志。`;
    outlineRun.querySelector('.log').textContent = log;
    outlineForm.querySelector('button[type="submit"]').disabled = outlineRunning;
  } catch (error) { if (stale()) return; showError(outlineForm, error); }
  schedule();
}
outlineForm.addEventListener('submit', async event => {
  event.preventDefault();
  const f = outlineForm.elements;
  const body = {book: f.book.value, source: f.source.value, volume: Number(f.volume.value), models: modelList(outlineForm)};
  if (f.chapters.value.trim()) body.chapters = f.chapters.value.trim();
  if (f.batch.value) body.batch = Number(f.batch.value);
  try { await postJson('outline', body); showError(outlineForm, null); }
  catch (error) { showError(outlineForm, error); }
  await refreshOutline();
});
document.getElementById('check-names').addEventListener('click', async () => {
  const f = outlineForm.elements;
  const list = namesBox.querySelector('ul');
  try {
    const {hits} = await call(`check-names?book=${encodeURIComponent(f.book.value)}&source=${encodeURIComponent(f.source.value)}`);
    list.replaceChildren(...(hits.length
      ? hits.map(h => el('li', {text: `${h.file}:${h.line}  ${h.name} · ${h.text}`}))
      : [el('li', {text: '未发现源书专名'})]));
    namesBox.hidden = false;
    showError(outlineForm, null);
  } catch (error) { showError(outlineForm, error); }
});

// ---- polling: only while something runs ----
let timer = null;
function schedule() {
  clearTimeout(timer);
  if (sources.some(s => s.status === 'running') || outlineRunning) {
    timer = setTimeout(() => { refreshSources(); refreshOutline(); }, 3000);
  }
}

loadModels().catch(error => showError(compileForm, error));
refreshSources();
loadBooks().then(refreshOutline).catch(error => showError(outlineForm, error));
