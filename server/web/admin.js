'use strict';
// CINX server administration. Talks only to this server.

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'X-Heimkino': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Fehler ${r.status}`);
  return data;
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

// ---------------------------------------------------------------- formatting

const GB = 1e9;
const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round((b || 0) / 1e6)} MB`);
const fmtDur = (s) => {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return h ? `${h} Std. ${m} Min.` : `${m} Min.`;
};
const fmtClock = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
function ago(t) {
  if (!t) return 'nie';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  if (s < 86400 * 30) return `vor ${Math.round(s / 86400)} Tagen`;
  return new Date(t).toLocaleDateString('de-DE');
}
const when = (t) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const initials = (n) => (n || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const avatar = (u, cls = '') => el('div', { class: `avatar ${cls}`, style: { background: u.color || '#22222C' } }, initials(u.name));
const poster = (e) => (e.kind === 'movie' ? `/radarr/MediaCover/${e.id}/poster-500.jpg` : `/thumb/episode/${e.id}?w=320`);
const isDirect = (mode) => /direkt/i.test(mode || '');

// ---------------------------------------------------------------- start, login

function placeLogos() {
  // Each copy needs its own gradient id: a hidden copy would otherwise blank the "X" in the visible ones.
  document.querySelectorAll('.logo-slot').forEach((slot, i) => {
    slot.innerHTML = $('logoTpl').innerHTML.replaceAll('lgA', `lgA${i}`);
  });
}

async function start() {
  placeLogos();
  const s = await api('/api/session');
  $('version').textContent = s.version;
  if (s.setupNeeded) return show('setup');
  if (s.role !== 'admin') return show('login');
  await loadMain();
}

$('setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('pw1').value !== $('pw2').value) { $('setupMsg').textContent = 'Die Passwörter sind nicht gleich.'; return; }
  try {
    await api('/api/setup', { method: 'POST', body: { password: $('pw1').value } });
    show('setup', false);
    await loadMain();
  } catch (err) { $('setupMsg').textContent = err.message; }
});

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/login', { method: 'POST', body: { password: $('pw').value } });
    show('login', false);
    await loadMain();
  } catch (err) { $('loginMsg').textContent = err.message; }
});

$('logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); location.reload(); });

// ---------------------------------------------------------------- navigation

let settings = null;
let users = [];
let timer = null;
const PAGES = {
  overview: { load: loadOverview, every: 5000 },
  playing: { load: loadPlaying, every: 4000 },
  log: { load: loadLog, every: 3000 },
  users: { load: loadUsers },
  devices: { load: loadDevices, every: 15000 },
  security: { load: async () => {} },
  services: { load: async () => {} },
  library: { load: async () => { if (settings.radarrUrl || settings.sonarrUrl) checkPaths(); } },
  transcode: { load: async () => {} },
};

async function route() {
  const name = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
  for (const sec of document.querySelectorAll('.page')) sec.classList.toggle('hidden', sec.dataset.page !== name);
  for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('on', a.dataset.page === name);
  show('savebar', !!document.querySelector(`.page[data-page="${name}"]`).hasAttribute('data-save'));
  $('saveMsg').textContent = '';
  clearInterval(timer);
  const page = PAGES[name];
  const run = () => page.load().catch((err) => console.warn(err));
  await run();
  if (page.every) timer = setInterval(() => { if (!document.hidden) run(); }, page.every);
}
window.addEventListener('hashchange', route);

async function loadMain() {
  settings = await api('/admin/api/settings');
  users = await api('/admin/api/users');
  show('main');
  $('version').textContent = settings.version;
  $('serverAddr').textContent = location.origin;
  // Fill every settings form now: "Speichern" sends all of them, wherever you are.
  renderServices(); renderLibrarySettings(); renderTranscode();
  await route();
  // keep the "playing" badge in the sidebar current
  const badge = async () => {
    const list = await api('/admin/api/playing').catch(() => []);
    $('navPlaying').textContent = list.length;
    show('navPlaying', list.length > 0);
  };
  badge();
  setInterval(() => { if (!document.hidden) badge(); }, 10000);
}

// ---------------------------------------------------------------- overview

function tile(label, value, sub = '', tone = '') {
  return el('div', { class: `stat-tile ${tone}` }, el('span', { class: 'stat-label' }, label), el('b', {}, value), sub ? el('span', { class: 'muted' }, sub) : null);
}

function bar(frac, tone = '') {
  return el('div', { class: `bar ${tone}` }, el('i', { style: { width: `${Math.min(100, Math.max(0, frac * 100)).toFixed(1)}%` } }));
}

function playingList(box, list, { compact = false } = {}) {
  box.textContent = '';
  if (!list.length) { box.append(el('p', { class: 'muted' }, 'Gerade schaut niemand etwas.')); return; }
  for (const e of list) {
    const frac = e.duration ? (e.pos || 0) / e.duration : 0;
    box.append(el('div', { class: 'play-item' },
      el('div', { class: `play-thumb ${e.kind}`, style: { backgroundImage: `url("${poster(e)}")` } }),
      el('div', { class: 'play-info' },
        el('b', {}, e.title || 'Wird geladen …'), e.sub ? el('div', { class: 'muted' }, e.sub) : null,
        el('div', { class: 'play-meta' },
          el('span', {}, `${e.user || '?'} · ${e.device}`),
          el('span', { class: `badge ${isDirect(e.mode) ? 'ok' : 'warm'}` }, e.mode || '')),
        bar(frac),
        el('div', { class: 'muted small' }, e.duration ? `${fmtClock(e.pos)} / ${fmtClock(e.duration)}` : `seit ${ago(e.started).replace('vor ', '')}`)),
      compact || !e.canStop ? null : el('button', {
        class: 'btn small danger', onclick: async () => {
          if (!confirm(`Wiedergabe von „${e.title}“ auf ${e.device} beenden?`)) return;
          await api(`/admin/api/playing/${encodeURIComponent(e.key)}`, { method: 'DELETE' });
          PAGES[location.hash.slice(1)]?.load();
        },
      }, 'Beenden')));
  }
}

async function loadOverview() {
  const [st, list, hist] = await Promise.all([api('/admin/api/status'), api('/admin/api/playing'), api('/admin/api/history')]);
  const load = st.cpu.cores ? st.cpu.load[0] / st.cpu.cores : 0;
  const memUsed = st.mem.total - st.mem.free;
  $('tiles').replaceChildren(
    tile('Läuft gerade', String(list.length), list.length ? `${list.filter((e) => !isDirect(e.mode)).length} umgewandelt` : 'nichts', list.length ? 'accent' : ''),
    tile('CPU-Last', `${Math.round(load * 100)} %`, `${st.cpu.cores} Kerne`, load > 0.85 ? 'warn' : ''),
    tile('Arbeitsspeicher', `${Math.round((memUsed / st.mem.total) * 100)} %`, `${fmtBytes(memUsed)} von ${fmtBytes(st.mem.total)}`),
    tile('Profile & Geräte', `${st.users} · ${st.devices}`, 'Profile · Geräte'),
    tile('Läuft seit', ago(st.started).replace('vor ', ''), `Version ${st.version}`));
  playingList($('ovPlaying'), list, { compact: true });

  const lib = st.library;
  const box = $('ovLibrary');
  box.textContent = '';
  const libRow = (label, value, sub) => el('div', { class: 'kv' }, el('span', { class: 'muted' }, label), el('b', {}, value), sub ? el('span', { class: 'muted small' }, sub) : null);
  if (lib.movies) box.append(libRow('Filme', String(lib.movies.available), `von ${lib.movies.total} · ${fmtBytes(lib.movies.size)}`));
  if (lib.series) box.append(libRow('Serien', String(lib.series.total), `${lib.series.episodes} Folgen · ${fmtBytes(lib.series.size)}`));
  if (lib.moviesError || lib.seriesError) box.append(el('p', { class: 'bad small' }, lib.moviesError || lib.seriesError));
  for (const d of lib.disks || []) {
    const used = d.total - d.free;
    box.append(el('div', { class: 'disk' }, el('div', { class: 'kv' }, el('span', { class: 'mono small' }, d.path),
      el('span', { class: 'muted small' }, `${fmtBytes(d.free)} frei von ${fmtBytes(d.total)}`)), bar(d.total ? used / d.total : 0, used / d.total > 0.9 ? 'warn' : '')));
  }
  if (!box.childElementCount) box.append(el('p', { class: 'muted' }, 'Richte zuerst Radarr und Sonarr unter „Dienste“ ein.'));

  const hb = $('ovHistory');
  hb.textContent = '';
  if (!hist.length) hb.append(el('p', { class: 'muted' }, 'Noch nichts gesehen.'));
  for (const h of hist.slice(0, 6)) {
    hb.append(el('div', { class: 'hist-row' }, el('div', { class: 'hist-dot' }),
      el('div', {}, el('b', {}, h.title || '?'), h.sub ? el('span', { class: 'muted' }, ` · ${h.sub}`) : null,
        el('div', { class: 'muted small' }, `${h.user || '?'} auf ${h.device} · ${ago(h.ended)}`))));
  }

  const sv = $('ovServer');
  sv.textContent = '';
  const dot = (ok) => el('span', { class: `dot ${ok ? 'ok' : 'off'}` });
  sv.append(
    el('div', { class: 'kv' }, el('span', { class: 'muted' }, 'Umwandlung'), el('span', {}, st.hw.detail)),
    el('div', { class: 'kv' }, el('span', { class: 'muted' }, 'Höchste Qualität'), el('span', {}, st.maxHeight >= 2160 ? '4K' : `${st.maxHeight}p`)),
    el('div', { class: 'kv' }, el('span', { class: 'muted' }, 'Prozessor'), el('span', { class: 'small' }, st.cpu.model)),
    st.work ? el('div', { class: 'kv' }, el('span', { class: 'muted' }, 'Zwischenspeicher'), el('span', {}, `${fmtBytes(st.work.total - st.work.free)} belegt, ${fmtBytes(st.work.free)} frei`)) : null,
    el('div', { class: 'kv' }, el('span', { class: 'muted' }, 'Dienste'),
      el('span', {}, dot(st.services.radarr), ' Radarr  ', dot(st.services.sonarr), ' Sonarr  ', dot(st.services.sab), ' SABnzbd')));
}

// ---------------------------------------------------------------- playing + history

async function loadPlaying() {
  const [list, hist] = await Promise.all([api('/admin/api/playing'), api('/admin/api/history')]);
  playingList($('plPlaying'), list);
  const tb = $('histTable').querySelector('tbody');
  tb.textContent = '';
  if (!hist.length) tb.append(el('tr', {}, el('td', { colspan: 6, class: 'muted' }, 'Noch kein Verlauf.')));
  for (const h of hist.slice(0, 150)) {
    tb.append(el('tr', {},
      el('td', { class: 'nowrap' }, when(h.ended)),
      el('td', {}, h.user || '?'),
      el('td', {}, h.device),
      el('td', {}, el('b', {}, h.title || '?'), h.sub ? el('div', { class: 'muted small' }, h.sub) : null),
      el('td', {}, el('span', { class: `badge ${isDirect(h.mode) ? 'ok' : 'warm'}` }, h.mode || '')),
      el('td', { class: 'nowrap' }, fmtDur((h.ended - h.started) / 1000))));
  }
}

// ---------------------------------------------------------------- log

let logLines = [];
async function loadLog() {
  logLines = await api('/admin/api/log');
  renderLog();
}
function renderLog() {
  const q = $('logFilter').value.trim().toLowerCase();
  const errs = $('logErrors').checked;
  const out = $('logOut');
  const atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
  out.textContent = '';
  for (const line of logLines) {
    if (q && !line.toLowerCase().includes(q)) continue;
    const bad = /fehl|error|code \d|nicht/i.test(line);
    if (errs && !bad) continue;
    const time = new Date(line.slice(0, 24));
    out.append(el('div', { class: bad ? 'bad' : '' }, el('span', { class: 'muted' }, isNaN(time) ? '' : `${time.toLocaleString('de-DE')}  `), line.slice(25)));
  }
  if (atBottom) out.scrollTop = out.scrollHeight;
}
$('logFilter').addEventListener('input', renderLog);
$('logErrors').addEventListener('change', renderLog);
$('logCopy').addEventListener('click', () => navigator.clipboard?.writeText(logLines.join('\n')));

// ---------------------------------------------------------------- profiles

const COLORS = ['#e5a00d', '#ff6a2b', '#ff3d2e', '#e94f87', '#8b5cf6', '#3b82f6', '#14b8a6', '#22c55e', '#94a3b8'];

async function loadUsers() {
  users = await api('/admin/api/users');
  const grid = $('profileGrid');
  grid.textContent = '';
  for (const u of users) {
    const tags = [
      u.owner ? el('span', { class: 'badge warm' }, 'Hauptprofil') : null,
      u.kids ? el('span', { class: 'badge' }, `Kinder · bis ${u.maxAge}`) : null,
      u.pin ? el('span', { class: 'badge' }, 'PIN') : null,
      u.canRequest ? el('span', { class: 'badge ok' }, 'Anfragen') : null,
    ];
    grid.append(el('button', { class: 'profile-card', onclick: () => editUser(u) },
      avatar(u, 'big'), el('b', {}, u.name), el('div', { class: 'tags' }, tags),
      el('div', { class: 'muted small' }, `${u.watched} gesehen · ${u.devices} eigene Geräte`),
      el('div', { class: 'muted small' }, u.lastActivity ? `Zuletzt: ${u.lastActivity.title} (${ago(u.lastActivity.at)})` : 'Noch nichts geschaut')));
  }
  grid.append(el('button', { class: 'profile-card add', onclick: () => editUser(null) }, el('div', { class: 'avatar big plus' }, '+'), el('b', {}, 'Profil hinzufügen')));
}

let editing = null;
let editColor = COLORS[0];
function editUser(u) {
  editing = u;
  $('userDlgTitle').textContent = u ? 'Profil bearbeiten' : 'Neues Profil';
  $('uName').value = u?.name || '';
  $('uPin').value = '';
  $('uPin').placeholder = u?.pin ? 'unverändert' : 'keine PIN';
  $('uPinOff').checked = false;
  show('uPinOffRow', !!u?.pin);
  $('uAge').value = String(u?.maxAge || 0);
  $('uRequest').checked = u ? u.canRequest : false;
  show('uRights', !u?.owner);
  show('uDelete', !!u && !u.owner);
  $('userMsg').textContent = '';
  editColor = u?.color || COLORS[users.length % COLORS.length];
  renderSwatches();
  $('userDlg').showModal();
  $('uName').focus();
}
function renderSwatches() {
  $('uColors').replaceChildren(...COLORS.map((c) => el('button', {
    type: 'button', class: `swatch${c === editColor ? ' on' : ''}`, style: { background: c }, 'aria-label': c,
    onclick: () => { editColor = c; renderSwatches(); },
  })));
  $('userPreview').style.background = editColor;
  $('userPreview').textContent = initials($('uName').value || editing?.name || '?');
}
$('uName').addEventListener('input', renderSwatches);
$('userForm').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault();
  const body = { name: $('uName').value, color: editColor };
  if ($('uPinOff').checked) body.pin = '';
  else if ($('uPin').value) body.pin = $('uPin').value;
  if (!editing?.owner) { body.maxAge = Number($('uAge').value); body.canRequest = $('uRequest').checked; }
  try {
    users = await api(editing ? `/admin/api/users/${editing.id}` : '/admin/api/users', { method: 'POST', body });
    $('userDlg').close();
    loadUsers();
  } catch (err) { $('userMsg').textContent = err.message; }
});
$('uDelete').addEventListener('click', async () => {
  if (!editing || !confirm(`Profil „${editing.name}“ löschen? Sein Fortschritt geht verloren, seine eigenen Geräte werden abgemeldet.`)) return;
  try { users = await api(`/admin/api/users/${editing.id}`, { method: 'DELETE' }); $('userDlg').close(); loadUsers(); } catch (err) { $('userMsg').textContent = err.message; }
});

// ---------------------------------------------------------------- devices

function fillUserSelect(sel, value, { shared = 'Alle Profile – fragt „Wer schaut?“' } = {}) {
  sel.replaceChildren(el('option', { value: '' }, shared), ...users.map((u) => el('option', { value: u.id }, u.name)));
  sel.value = value || '';
}

async function loadDevices() {
  users = await api('/admin/api/users');
  if (!$('pairUser').dataset.filled) { fillUserSelect($('pairUser'), ''); $('pairUser').dataset.filled = '1'; }
  const list = await api('/admin/api/devices');
  const tb = $('devTable').querySelector('tbody');
  tb.textContent = '';
  if (!list.length) tb.append(el('tr', {}, el('td', { colspan: 5, class: 'muted' }, 'Noch keine Geräte verbunden.')));
  for (const d of list) {
    const icon = d.kind === 'browser' ? '🖥' : /tv/i.test(d.name) ? '📺' : '📱';
    const nameCell = d.builtin
      ? el('td', {}, el('span', { class: 'dev-icon' }, icon), el('b', {}, d.name))
      : el('td', {}, el('span', { class: 'dev-icon' }, icon), el('input', {
        class: 'inline', value: d.name, 'aria-label': 'Gerätename',
        onchange: async (e) => { await api(`/admin/api/devices/${d.id}`, { method: 'POST', body: { name: e.target.value } }); },
      }));
    let profileCell;
    if (d.builtin) profileCell = el('td', { class: 'muted' }, 'Hauptprofil');
    else {
      const sel = el('select', { class: 'inline', 'aria-label': 'Profil',
        onchange: async (e) => { await api(`/admin/api/devices/${d.id}`, { method: 'POST', body: { userId: e.target.value || null } }); } });
      fillUserSelect(sel, d.userId, { shared: 'Geteilt (Wer schaut?)' });
      profileCell = el('td', {}, sel);
    }
    tb.append(el('tr', {}, nameCell, profileCell,
      el('td', { class: 'nowrap' }, ago(d.lastSeen)),
      el('td', { class: 'mono small' }, d.ip || ''),
      el('td', {}, el('button', {
        class: 'btn small danger', onclick: async () => {
          const msg = d.builtin ? `„${d.name}“ sperren? Diese Geräte müssen danach neu gekoppelt werden.` : `„${d.name}“ entfernen? Das Gerät muss danach neu gekoppelt werden.`;
          if (!confirm(msg)) return;
          await api(`/admin/api/devices/${d.id}`, { method: 'DELETE' });
          loadDevices();
        },
      }, d.builtin ? 'Sperren' : 'Entfernen'))));
  }
}

let pairTimer = null;
$('pairBtn').addEventListener('click', async () => {
  const r = await api('/admin/api/pair', { method: 'POST', body: { userId: $('pairUser').value || null } });
  $('pairCode').textContent = `${r.code.slice(0, 3)} ${r.code.slice(3)}`;
  show('pairBox');
  clearInterval(pairTimer);
  const tick = () => {
    const left = Math.max(0, Math.round((r.until - Date.now()) / 1000));
    $('pairLeft').textContent = left ? `Gültig noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Abgelaufen';
    if (!left) clearInterval(pairTimer);
  };
  tick();
  pairTimer = setInterval(tick, 1000);
});

// ---------------------------------------------------------------- security

$('showToken').addEventListener('click', async () => { $('tokenOut').textContent = (await api('/admin/api/token')).token; });
$('pwBtn').addEventListener('click', async () => {
  try {
    await api('/admin/api/password', { method: 'POST', body: { password: $('newPw').value } });
    $('pwMsg').className = 'status good'; $('pwMsg').textContent = 'Passwort geändert';
    $('newPw').value = '';
  } catch (err) { $('pwMsg').className = 'status bad'; $('pwMsg').textContent = err.message; }
});

// ---------------------------------------------------------------- settings: services, library, transcoding

const SERVICES = [
  { kind: 'radarr', name: 'Radarr', what: 'Filme', port: 7878, hint: 'Radarr → Settings → General → API Key' },
  { kind: 'sonarr', name: 'Sonarr', what: 'Serien', port: 8989, hint: 'Sonarr → Settings → General → API Key' },
  { kind: 'sab', name: 'SABnzbd', what: 'Downloads', port: 8080, hint: 'SABnzbd → Config → General → API Key' },
];

function renderServices() {
  const box = $('services');
  box.textContent = '';
  for (const svc of SERVICES) {
    const urlLocked = settings.locked.includes(`${svc.kind}Url`);
    const keyLocked = settings.locked.includes(`${svc.kind}Key`);
    const url = el('input', { id: `${svc.kind}Url`, placeholder: `http://192.168.1.10:${svc.port}`, value: settings[`${svc.kind}Url`] || '', disabled: urlLocked });
    const key = el('input', {
      id: `${svc.kind}Key`, type: 'password', autocomplete: 'off', disabled: keyLocked,
      placeholder: settings[`${svc.kind}Key`] ? '•••••••• gespeichert' : 'API-Key',
    });
    const status = el('div', { class: 'status' });
    const test = el('button', {
      class: 'btn small', type: 'button',
      onclick: async () => {
        status.className = 'status muted'; status.textContent = 'Teste …';
        try {
          const r = await api('/admin/api/test', { method: 'POST', body: { kind: svc.kind, url: url.value, key: key.value } });
          status.className = `status ${r.ok ? 'good' : 'bad'}`;
          status.textContent = r.message;
        } catch (err) { status.className = 'status bad'; status.textContent = err.message; }
      },
    }, 'Testen');
    box.append(el('div', { class: 'svc' },
      el('div', {}, el('span', { class: `dot ${settings[`${svc.kind}Url`] && settings[`${svc.kind}Key`] ? 'ok' : 'off'}` }), el('b', {}, ` ${svc.name} `), el('span', { class: 'muted' }, `· ${svc.what}`)),
      el('div', { class: 'row' },
        el('div', { class: 'grow' }, el('label', { for: url.id }, 'Adresse'), url),
        el('div', { class: 'grow' }, el('label', { for: key.id }, svc.hint), key),
        test),
      (urlLocked || keyLocked) ? el('div', { class: 'lock' }, 'Teilweise per Umgebungsvariable festgelegt') : null,
      status));
  }
  // TMDB (optional): trends and popular titles on "Entdecken", like Seerr.
  const tLocked = settings.locked.includes('tmdbKey');
  const tkey = el('input', { id: 'tmdbKey', type: 'password', autocomplete: 'off', disabled: tLocked, placeholder: settings.tmdbKey ? '•••••••• gespeichert' : 'API-Key (v3) oder Lese-Token (v4)' });
  const tstatus = el('div', { class: 'status' });
  box.append(el('div', { class: 'svc' },
    el('div', {}, el('span', { class: `dot ${settings.tmdbKey ? 'ok' : 'off'}` }), el('b', {}, ' TMDB '), el('span', { class: 'muted' }, '· Entdecken (optional)')),
    el('p', { class: 'muted small', style: { margin: '6px 0 0' } }, 'Damit zeigt „Entdecken“ Trends, beliebte und neue Filme und Serien wie bei Seerr. Den Schlüssel gibt es kostenlos auf themoviedb.org → Einstellungen → API. Suchen geht auch ohne.'),
    el('div', { class: 'row' },
      el('div', { class: 'grow' }, el('label', { for: 'tmdbKey' }, 'TMDB-Schlüssel'), tkey),
      el('button', { class: 'btn small', type: 'button', onclick: async () => {
        tstatus.className = 'status muted'; tstatus.textContent = 'Teste …';
        try { const r = await api('/admin/api/test', { method: 'POST', body: { kind: 'tmdb', key: tkey.value } }); tstatus.className = `status ${r.ok ? 'good' : 'bad'}`; tstatus.textContent = r.message; } catch (err) { tstatus.className = 'status bad'; tstatus.textContent = err.message; }
      } }, 'Testen'),
      settings.tmdbKey && !tLocked ? el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        settings = await api('/admin/api/settings', { method: 'POST', body: { tmdbClear: true } }); renderServices();
      } }, 'Entfernen') : null),
    tLocked ? el('div', { class: 'lock' }, 'Per Umgebungsvariable TMDB_KEY festgelegt') : null,
    tstatus));
}

function renderLibrarySettings() {
  $('mediaDirs').textContent = settings.mediaDirs.join(', ');
  $('pathMap').value = settings.pathMap.map(([a, b]) => `${a} = ${b}`).join('\n');
  $('pathMap').disabled = settings.locked.includes('pathMap');
  show('pathMapLock', settings.locked.includes('pathMap'));
  renderAutoMap();
}

function renderTranscode() {
  $('hwaccel').value = settings.hwaccel;
  $('hwaccel').disabled = settings.locked.includes('hwaccel');
  $('maxHeight').value = String(settings.maxHeight);
  $('maxHeight').disabled = settings.locked.includes('maxHeight');
  $('hwDetail').textContent = settings.hw.detail;
}

function renderAutoMap() {
  const box = $('autoMap');
  box.textContent = '';
  if (!settings.autoMap.length) return;
  box.append('Automatisch erkannt: ');
  box.append(el('span', { class: 'mono' }, settings.autoMap.map(([a, b]) => `${a} → ${b}`).join(', ')), ' ');
  box.append(el('button', {
    class: 'btn small', type: 'button',
    onclick: async () => { settings = await api('/admin/api/settings', { method: 'POST', body: { resetAutoMap: true } }); renderAutoMap(); },
  }, 'Vergessen'));
}

async function checkPaths() {
  const msg = $('pathMsg');
  msg.className = 'status muted'; msg.textContent = 'Prüfe …';
  try {
    const rows = await api('/admin/api/paths');
    const tbody = $('pathTable').querySelector('tbody');
    tbody.textContent = '';
    for (const r of rows) {
      tbody.append(el('tr', {},
        el('td', {}, r.app),
        el('td', { class: 'mono' }, r.root),
        el('td', { class: r.ok ? 'mono good' : 'bad' },
          r.ok ? `✓ ${r.local}` : (r.sample ? '✗ nicht gefunden: Medienordner einbinden oder unten zuordnen' : '– noch keine Datei zum Prüfen'))));
    }
    show('pathTable', rows.length > 0);
    const bad = rows.filter((r) => r.sample && !r.ok).length;
    msg.className = `status ${bad ? 'bad' : 'good'}`;
    msg.textContent = !rows.length ? 'Zuerst Radarr oder Sonarr einrichten und speichern.' : bad ? `${bad} Ordner nicht gefunden.` : 'Alle Ordner gefunden.';
    settings = await api('/admin/api/settings');
    renderAutoMap();
  } catch (err) { msg.className = 'status bad'; msg.textContent = err.message; }
}
$('checkPaths').addEventListener('click', checkPaths);
$('clearCache').addEventListener('click', async () => {
  await api('/admin/api/cache/clear', { method: 'POST' });
  $('cacheMsg').className = 'status good'; $('cacheMsg').textContent = 'Geleert';
});

$('hwRetest').addEventListener('click', async () => {
  $('hwDetail').textContent = 'Prüfe …';
  const hw = await api('/admin/api/hw', { method: 'POST' });
  $('hwDetail').textContent = hw.detail;
});

$('save').addEventListener('click', async () => {
  const body = {};
  for (const svc of SERVICES) {
    body[`${svc.kind}Url`] = $(`${svc.kind}Url`).value;
    const k = $(`${svc.kind}Key`).value;
    if (k) body[`${svc.kind}Key`] = k;
  }
  if ($('tmdbKey')?.value) body.tmdbKey = $('tmdbKey').value;
  body.pathMap = $('pathMap').value.split('\n').map((l) => l.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]);
  body.hwaccel = $('hwaccel').value;
  body.maxHeight = Number($('maxHeight').value);
  const msg = $('saveMsg');
  msg.className = 'status muted'; msg.textContent = 'Speichere …';
  try {
    settings = await api('/admin/api/settings', { method: 'POST', body });
    renderServices();
    if (location.hash.slice(1) === 'library') checkPaths();
    $('hwDetail').textContent = settings.hw.detail;
    msg.className = 'status good'; msg.textContent = 'Gespeichert';
  } catch (err) { msg.className = 'status bad'; msg.textContent = err.message; }
});

start().catch((err) => { document.body.textContent = `Fehler: ${err.message}`; });
