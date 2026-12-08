'use strict';
// CINX icons: one stroke style (24 grid, 2px, round caps), coloured by currentColor.
// icon('film') -> <svg class="ico">…</svg>. Used by the web app, the admin page and modules.

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 7.5h4M3 12h18M3 16.5h4M17 7.5h4M17 16.5h4"/>',
  tv: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="m17 2-5 5-5-5"/>',
  compass: '<circle cx="12" cy="12" r="10"/><path d="m16.2 7.8-2.1 6.3-6.3 2.1 2.1-6.3z"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  video: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/>',
  rewind: '<path d="M11 19 2 12l9-7z"/><path d="M22 19l-9-7 9-7z"/>',
  forward: '<path d="M13 19l9-7-9-7z"/><path d="M2 19l9-7-9-7z"/>',
  back15: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  fwd15: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  restart: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  bookmark: '<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  trending: '<path d="m3 17 6-6 4 4 8-8"/><path d="M14 7h7v7"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  airplay: '<path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1"/><path d="m12 15 5 6H7z"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  volumeOff: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
  subtitles: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-9"/>',
  cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  memory: '<rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 7v10M10 7v10M14 7v10M18 7v10M6 21v-4M18 21v-4"/>',
  wifi: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0"/><path d="M12 20h.01"/>',
  hdd: '<rect x="2" y="13" width="20" height="8" rx="2"/><path d="M5 13 7.5 4h9L19 13"/><path d="M6 17h.01M10 17h.01"/>',
  sort: '<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  layers: '<path d="m12 2 10 6-10 6L2 8z"/><path d="m2 14 10 6 10-6"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  gauge: '<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0z"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  sleep: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/><path d="M15 3h4l-4 4h4"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  skipBack: '<path d="M19 20 9 12l10-8z" fill="currentColor"/><path d="M5 19V5"/>',
  skipForward: '<path d="m5 4 10 8-10 8z" fill="currentColor"/><path d="M19 5v14"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/>',
  audioLines: '<path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3"/>',
};

function icon(name, size) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', `ico ico-${name}`);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  if (size) { s.setAttribute('width', size); s.setAttribute('height', size); }
  s.innerHTML = ICONS[name] || ICONS.info;
  return s;
}
window.icon = icon;

// ---------------------------------------------------------------- small UI helpers (web app + admin)

/**
 * Horizontal rows: arrow buttons left/right (page-wise), drag with the mouse, and the arrows
 * only show where there is more to see. No visible scrollbar.
 */
function enhanceScroller(sc) {
  if (sc.dataset.enh) return;
  sc.dataset.enh = '1';
  const wrap = document.createElement('div');
  wrap.className = 'scrollwrap';
  sc.parentNode.insertBefore(wrap, sc);
  wrap.append(sc);
  const mk = (dir) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `scrollbtn ${dir}`;
    b.setAttribute('aria-label', dir === 'left' ? 'Zurück' : 'Weiter');
    b.append(icon(dir === 'left' ? 'chevronLeft' : 'chevron'));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      sc.scrollBy({ left: (dir === 'left' ? -1 : 1) * Math.max(200, sc.clientWidth * 0.85), behavior: 'smooth' });
    });
    wrap.append(b);
    return b;
  };
  const l = mk('left'); const r = mk('right');
  const upd = () => {
    l.classList.toggle('off', sc.scrollLeft <= 4);
    r.classList.toggle('off', sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 4);
  };
  sc.addEventListener('scroll', upd, { passive: true });
  new ResizeObserver(upd).observe(sc);
  setTimeout(upd, 50);
  // Drag to scroll with the mouse (touch scrolls natively). A real drag swallows the click.
  let down = null; let moved = false;
  sc.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    down = { x: e.clientX, left: sc.scrollLeft }; moved = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    if (Math.abs(dx) > 6) { moved = true; sc.classList.add('dragging'); }
    if (moved) sc.scrollLeft = down.left - dx;
  });
  window.addEventListener('pointerup', () => { down = null; setTimeout(() => sc.classList.remove('dragging'), 0); });
  sc.addEventListener('click', (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
  sc.addEventListener('dragstart', (e) => e.preventDefault());
}

/**
 * Native <select> stays (value + change event), but is shown as a button with a menu in the
 * CINX look. Works for selects that get their options later and for disabled ones.
 */
function enhanceSelect(sel) {
  if (sel.dataset.enh || sel.multiple || sel.closest('.nofancy')) return;
  sel.dataset.enh = '1';
  const box = document.createElement('div');
  box.className = 'fsel';
  sel.parentNode.insertBefore(box, sel);
  box.append(sel);
  sel.classList.add('fsel-native');
  sel.tabIndex = -1;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fsel-btn';
  if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));
  const text = document.createElement('span');
  // data-icon="volume" etc. puts a small symbol in front (the player's sound and subtitle menus).
  if (sel.dataset.icon) { const lead = icon(sel.dataset.icon); lead.classList.add('lead'); btn.append(lead); }
  btn.append(text, icon('chevron'));
  box.append(btn);
  const sync = () => {
    const o = sel.options[sel.selectedIndex];
    text.textContent = o ? o.textContent : '';
    btn.disabled = sel.disabled;
    // A select hidden with .hidden hides its whole dropdown (it may be dressed up before it gets options).
    box.classList.toggle('hidden', sel.classList.contains('hidden'));
  };
  sync();
  sel.addEventListener('change', sync);
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'class'] });
  const close = () => { box.querySelector('.fsel-menu')?.remove(); box.classList.remove('open'); document.removeEventListener('click', outside, true); };
  const outside = (e) => { if (!box.contains(e.target)) close(); };
  btn.addEventListener('click', () => {
    if (box.classList.contains('open')) return close();
    const menu = document.createElement('div');
    menu.className = 'fsel-menu';
    menu.setAttribute('role', 'listbox');
    [...sel.options].forEach((o, i) => {
      const it = document.createElement('button');
      it.type = 'button';
      it.className = `fsel-opt${i === sel.selectedIndex ? ' on' : ''}`;
      it.disabled = o.disabled;
      it.setAttribute('role', 'option');
      const t = document.createElement('span'); t.textContent = o.textContent;
      it.append(t, icon('check'));
      it.addEventListener('click', () => {
        sel.selectedIndex = i;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        close(); btn.focus();
      });
      menu.append(it);
    });
    box.append(menu);
    box.classList.add('open');
    // Open upwards when there is no room below.
    const r = btn.getBoundingClientRect();
    if (window.innerHeight - r.bottom < Math.min(320, menu.scrollHeight + 16) && r.top > window.innerHeight - r.bottom) menu.classList.add('up');
    (menu.querySelector('.on') || menu.firstChild)?.focus();
    document.addEventListener('click', outside, true);
  });
  box.addEventListener('keydown', (e) => {
    const menu = box.querySelector('.fsel-menu');
    if (!menu) return;
    const items = [...menu.querySelectorAll('.fsel-opt:not(:disabled)')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(); btn.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[Math.max(0, i - 1)]?.focus(); }
  });
}

/** Watches the page and dresses up every new row and dropdown. */
function enhanceAll(root = document.body) {
  root.querySelectorAll('.scroller, .cast, .eplist.h').forEach(enhanceScroller);
  root.querySelectorAll('select').forEach(enhanceSelect);
}
new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) enhanceAll(n.parentNode || n);
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', () => enhanceAll());

// ---------------------------------------------------------------- theme (Hell / Dunkel / System)
const THEME_KEY = 'cinx.theme';
function applyTheme(choice = localStorage.getItem(THEME_KEY) || 'system') {
  const dark = choice === 'dark' || (choice === 'system' && !matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#17181C' : '#F4F4F6');
}
function setTheme(choice) { localStorage.setItem(THEME_KEY, choice); applyTheme(choice); }
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme());
applyTheme();
window.setTheme = setTheme;
