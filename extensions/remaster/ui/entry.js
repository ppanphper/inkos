// Adds the 「拆书仿写」 entry to Studio's sidebar without touching Studio's own nodes.
// Studio is a React app: the grid can re-render at any time, so the entry is
// re-inserted by a MutationObserver. If the grid cannot be found (Studio
// redesigned its sidebar), a floating button keeps the entry reachable.
const HREF = '/ext/remaster/ui/';
const LABEL = '拆书仿写';
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/><path d="m9 9.5 2 2 4-4"/></svg>';

function findGrid() {
  for (const el of document.querySelectorAll('.grid.grid-cols-2')) {
    const buttons = [...el.children].filter(c => c.tagName === 'BUTTON');
    if (buttons.length >= 8) return {grid: el, buttons};
  }
  return null;
}

function makeLink(className) {
  const a = document.createElement('a');
  a.href = HREF;
  a.dataset.remasterEntry = '';
  a.className = className;
  const icon = document.createElement('span');
  icon.className = 'shrink-0';
  icon.innerHTML = ICON; // static markup above, no user data
  const text = document.createElement('span');
  text.className = 'truncate';
  text.textContent = LABEL;
  a.append(icon, text);
  return a;
}

let floating = null;
function showFloating() {
  if (floating || document.querySelector('[data-remaster-entry]')) return;
  floating = document.createElement('a');
  floating.href = HREF;
  floating.dataset.remasterFloating = '';
  floating.textContent = LABEL;
  Object.assign(floating.style, {
    position: 'fixed', right: '20px', bottom: '20px', zIndex: '50',
    padding: '10px 16px', borderRadius: '999px', fontSize: '15px', fontWeight: '600',
    background: 'var(--primary)', color: 'var(--primary-foreground, var(--background))',
    boxShadow: '0 4px 16px rgb(0 0 0 / 0.18)', textDecoration: 'none',
  });
  document.body.append(floating);
}

function ensureEntry() {
  if (document.querySelector('[data-remaster-entry]')) return true;
  const found = findGrid();
  if (!found) return false;
  // Copy an inactive button's classes so the entry matches Studio's style.
  const sample = found.buttons.find(b => !b.className.includes('bg-secondary ')) ?? found.buttons[0];
  found.grid.append(makeLink(sample.className));
  floating?.remove();
  floating = null;
  return true;
}

new MutationObserver(() => { ensureEntry(); }).observe(document.body, {childList: true, subtree: true});
ensureEntry();
setTimeout(() => { if (!ensureEntry()) showFloating(); }, 3000);
