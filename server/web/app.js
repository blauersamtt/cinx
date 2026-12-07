'use strict';
// CINX in the browser. Everything comes from this server: library, pictures, streams and the watch
// progress of the chosen profile.

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => (typeof id === 'string' ? $(id) : id).classList.toggle('hidden', !on);

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const put = (parent, ...xs) => parent.append(...xs.flat().filter((x) => x != null && x !== false));
const bg = (url) => (url ? { backgroundImage: `url("${String(url).replace(/"/g, '%22')}")` } : {});
const remote = (url) => (url ? `/image?u=${encodeURIComponent(url)}` : null);

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'X-Heimkino': '1', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { showLogin(); throw new Error('Nicht angemeldet'); }
  if (r.status === 428) { whoIsWatching(); throw new Error('Profil wählen'); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = (data && data.error) || (Array.isArray(data) && data[0]?.errorMessage) || (data && data.message) || `Fehler ${r.status}`;
    throw new Error(msg);
  }
  return data;
}
const QUIET = new Set(['Nicht angemeldet', 'Profil wählen']);

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  show('toast');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => show('toast', false), 3500);
}

// ---------------------------------------------------------------- login

async function start() {
  const s = await fetch('/api/session', { credentials: 'same-origin' }).then((r) => r.json());
  if (s.setupNeeded) { location.href = '/admin'; return; }
  if (!s.role) return showLogin();
  state.role = s.role;
  await boot();
}

function showLogin() {
  show('app', false); show('modal', false); show('player', false); show('who', false); show('login');
}

function deviceName() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return `${b}${os ? ` auf ${os}` : ''}`;
}

$('pairForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/pair', { method: 'POST', body: { code: $('code').value.replace(/\D/g, ''), web: true, name: deviceName() } });
    location.reload();
  } catch (err) { $('loginMsg').textContent = err.message; }
});
$('pwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/login', { method: 'POST', body: { password: $('pw').value } });
    location.reload();
  } catch (err) { $('loginMsg').textContent = err.message; }
});

// ---------------------------------------------------------------- profiles ("Wer schaut?")

const initial = (name) => (String(name || '?').trim()[0] || '?').toUpperCase();
const avatar = (u, cls = 'avatar') => el('div', { class: cls, style: { background: u?.color || '#8E8E9C' } }, initial(u?.name));

async function whoIsWatching() {
  if (whoIsWatching.open) return;
  whoIsWatching.open = true;
  const root = $('who');
  root.textContent = '';
  if (P) closePlayer(false);
  closeModal();
  document.querySelector('.menu')?.remove();
  show('app', false);
  show('who');
  let data;
  try { data = await api('/api/profiles'); } catch (err) { whoIsWatching.open = false; if (!QUIET.has(err.message)) root.append(el('p', { class: 'bad' }, err.message)); return; }
  const list = el('div', { class: 'list' });
  const pinBox = el('div', { class: 'pin hidden' });
  root.append(logoSvg('who'), el('h1', {}, 'Wer schaut?'), list, pinBox);
  const choose = async (u, pin) => {
    try {
      await api('/api/profile', { method: 'POST', body: { id: u.id, pin } });
      whoIsWatching.open = false;
      show('who', false);
      resetProfileData();
      await boot();
    } catch (err) {
      const st = pinBox.querySelector('.status');
      if (st) { st.textContent = err.message; pinBox.querySelector('input').select(); } else toast(err.message);
    }
  };
  data.profiles.forEach((u) => {
    list.append(el('button', { class: `prof${data.current?.id === u.id ? ' cur' : ''}`, onclick: () => {
      if (!u.pin) { choose(u); return; }
      pinBox.textContent = '';
      const input = el('input', { type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off', 'aria-label': `PIN für ${u.name}` });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') choose(u, input.value); });
      pinBox.append(el('div', { class: 'muted' }, `PIN für ${u.name}, dann Enter`), input, el('div', { class: 'status bad' }));
      show(pinBox, true);
      input.focus();
    } }, avatar(u), el('span', { class: 'name' }, u.name, u.pin ? el('span', { class: 'lockico', title: 'mit PIN' }, ' 🔒') : null),
    u.kids ? el('span', { class: 'kid' }, `Kinder · bis ${u.maxAge}`) : null));
  });
  list.querySelector('button')?.focus();
}

function resetProfileData() {
  state.loaded = false;
  state.movies = []; state.series = [];
  episodeCache.clear();
  progress.data = {};
}

function logoSvg(idSuffix) {
  const g = `lg-${idSuffix}`;
  const t = document.createElement('template');
  t.innerHTML = `<svg class="wordmark" viewBox="0 0 480 160" role="img" aria-label="CINX"><defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF3D2E"/><stop offset="1" stop-color="#FFB238"/></linearGradient></defs><g fill="none" stroke="#F4F4F6" stroke-width="26" stroke-linecap="square"><path d="M118 40H64Q40 40 40 64V96Q40 120 64 120H118"/><path d="M168 40V120"/></g><path d="M205 133V27H231L285 95V27H311V133H285L231 65V133Z" fill="#F4F4F6"/><g fill="none" stroke="url(#${g})" stroke-width="30" stroke-linecap="round"><path d="M362 40 442 120"/><path d="M442 40 362 120"/></g><path d="M393 66 424 80 393 94Z" fill="#0B0B10" stroke="#0B0B10" stroke-width="5" stroke-linejoin="round"/></svg>`;
  return t.content.firstChild;
}

function topbarUser() {
  const u = state.info?.user;
  const b = $('me');
  b.textContent = '';
  if (u) { b.append(avatar(u, 'mini')); b.title = u.name; }
  const req = !!u?.canRequest;
  show('navReq', req && (state.info.radarr || state.info.sonarr));
  show('navDl', req && state.info.sab);
}

function profileMenu() {
  const old = document.querySelector('.menu');
  if (old) { old.remove(); return; }
  const u = state.info?.user;
  const menu = el('div', { class: 'menu', role: 'menu' },
    el('div', { class: 'menuhead' }, avatar(u, 'mini'), el('div', {}, el('b', {}, u?.name || ''), el('div', { class: 'muted small' }, state.info?.device?.name || ''))),
    state.info?.shared && state.info.profiles > 1 ? el('button', { onclick: () => { menu.remove(); whoIsWatching(); } }, '⇄ Profil wechseln') : null,
    state.role === 'admin' ? el('a', { href: '/admin' }, '⚙ Server verwalten') : null,
    el('button', { onclick: async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); } }, '⏻ Abmelden'));
  $('topbar').append(menu);
  setTimeout(() => document.addEventListener('click', function off(e) {
    if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', off); }
  }), 0);
  menu.querySelector('button, a')?.focus();
}

// ---------------------------------------------------------------- data

const state = { role: null, info: null, movies: [], series: [], loaded: false };

const GENRES = {
  Adventure: 'Abenteuer', Comedy: 'Komödie', Crime: 'Krimi', Documentary: 'Dokumentation', Family: 'Familie',
  History: 'Historie', Music: 'Musik', Romance: 'Romantik', 'Science Fiction': 'Science-Fiction', War: 'Krieg',
  Kids: 'Kinder', Talk: 'Talkshow', 'Action & Adventure': 'Action & Abenteuer', 'Mini-Series': 'Miniserie',
  Biography: 'Biografie', Suspense: 'Spannung', Children: 'Kinder', Travel: 'Reisen', Nature: 'Natur',
};
const age = (c) => (c && /^\d+$/.test(c) ? `${c}+` : c || '');
const rating = (r) => r?.imdb?.value || r?.tmdb?.value || r?.value || 0;
// Bewertungen wie bei Plex/Netflix: IMDb, Rotten Tomatoes, TMDB, Metacritic (Sonarr liefert nur einen Wert).
function scores(r) {
  if (!r) return [];
  const out = [];
  if (r.imdb?.value) out.push({ src: 'imdb', label: 'IMDb', text: r.imdb.value.toFixed(1) });
  if (r.rottenTomatoes?.value) out.push({ src: 'rt', label: 'RT', text: `${Math.round(r.rottenTomatoes.value)} %` });
  if (r.tmdb?.value) out.push({ src: 'tmdb', label: 'TMDB', text: `${Math.round(r.tmdb.value * 10)} %` });
  if (r.metacritic?.value) out.push({ src: 'mc', label: 'MC', text: String(Math.round(r.metacritic.value)) });
  if (!out.length && r.value) out.push({ src: 'star', label: '★', text: r.value.toFixed(1) });
  return out;
}
const LANG_DE = { English: 'Englisch', German: 'Deutsch', French: 'Französisch', Spanish: 'Spanisch', Italian: 'Italienisch', Japanese: 'Japanisch', Korean: 'Koreanisch', Russian: 'Russisch', Portuguese: 'Portugiesisch', Dutch: 'Niederländisch', Swedish: 'Schwedisch', Danish: 'Dänisch', Norwegian: 'Norwegisch', Finnish: 'Finnisch', Polish: 'Polnisch', Turkish: 'Türkisch', Chinese: 'Chinesisch', Hindi: 'Hindi', Czech: 'Tschechisch', Hungarian: 'Ungarisch', Greek: 'Griechisch', Arabic: 'Arabisch', Hebrew: 'Hebräisch', Thai: 'Thailändisch' };
const langs = (v) => [...new Set(String(v || '').split(/[/,]/).map((x) => x.trim()).filter(Boolean).map((x) => LANG_DE[x] || x))].join(', ');
function tech(f) {
  const mi = f?.mediaInfo;
  if (!mi) return null;
  const w = Number(String(mi.resolution || '').split('x')[0]) || 0;
  const res = w >= 3200 ? '4K' : w >= 1800 ? '1080p' : w >= 1200 ? '720p' : w ? 'SD' : '';
  const vc = { x265: 'HEVC', h265: 'HEVC', hevc: 'HEVC', x264: 'H.264', h264: 'H.264', av1: 'AV1' }[String(mi.videoCodec || '').toLowerCase()] || mi.videoCodec || '';
  const ch = mi.audioChannels ? ({ 1: 'Mono', 2: 'Stereo', 5.1: '5.1', 6.1: '6.1', 7.1: '7.1' }[mi.audioChannels] || String(mi.audioChannels)) : '';
  return {
    res, hdr: mi.videoDynamicRangeType || '',
    video: [res, vc, mi.videoDynamicRangeType].filter(Boolean).join(' · '),
    audio: [langs(mi.audioLanguages), [mi.audioCodec, ch].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
    subs: langs(mi.subtitles),
    size: f.size ? `${(f.size / 1e9).toFixed(1)} GB` : '',
  };
}
const hasImg = (o, type) => (o.images || []).some((i) => i.coverType === type);

function movieItem(m) {
  return {
    kind: 'movie', id: m.id, key: `movie:${m.id}`, title: m.title, year: m.year, overview: m.overview || '', raw: m,
    genres: (m.genres || []).map((g) => GENRES[g] || g), rating: rating(m.ratings), cert: age(m.certification), runtime: m.runtime,
    poster: `/radarr/MediaCover/${m.id}/poster-500.jpg`,
    backdrop: hasImg(m, 'fanart') ? `/radarr/MediaCover/${m.id}/fanart.jpg` : null,
    logo: hasImg(m, 'clearlogo') ? `/radarr/MediaCover/${m.id}/clearlogo.png` : null,
    added: m.movieFile?.dateAdded || m.added || '', playable: !!m.hasFile,
    scores: scores(m.ratings), tech: tech(m.movieFile),
  };
}
function seriesItem(s) {
  return {
    kind: 'series', id: s.id, key: `series:${s.id}`, title: s.title, year: s.year, overview: s.overview || '', raw: s,
    genres: (s.genres || []).map((g) => GENRES[g] || g), rating: rating(s.ratings), cert: age(s.certification), runtime: s.runtime,
    poster: `/sonarr/MediaCover/${s.id}/poster-500.jpg`,
    backdrop: hasImg(s, 'fanart') ? `/sonarr/MediaCover/${s.id}/fanart.jpg` : null,
    logo: hasImg(s, 'clearlogo') ? `/sonarr/MediaCover/${s.id}/clearlogo.png` : null,
    added: s.previousAiring || s.added || '', playable: (s.statistics?.episodeFileCount || 0) > 0,
    scores: scores(s.ratings),
  };
}
function episodeItem(e, series) {
  return {
    kind: 'episode', id: e.id, key: `episode:${e.id}`, title: e.title || `Folge ${e.episodeNumber}`, overview: e.overview || '', raw: e,
    season: e.seasonNumber, episode: e.episodeNumber, seriesId: e.seriesId, seriesTitle: series?.title || '',
    playable: !!e.hasFile, thumb: e.hasFile ? `/thumb/episode/${e.id}?w=640` : series?.backdrop, runtime: e.runtime || series?.runtime,
    airDate: e.airDateUtc || e.airDate || '', cert: series?.cert || '', tech: tech(e.episodeFile),
  };
}

async function loadLibrary(force = false) {
  if (state.loaded && !force) return;
  state.info = await api('/api/info');
  const [movies, series] = await Promise.all([
    state.info.radarr ? api('/radarr/api/v3/movie').catch(() => []) : [],
    state.info.sonarr ? api('/sonarr/api/v3/series').catch(() => []) : [],
    progress.load(),
    watch.load(),
  ]);
  state.movies = movies.filter((m) => m.hasFile).map(movieItem);
  state.series = series.filter((s) => (s.statistics?.episodeFileCount || 0) > 0).map(seriesItem);
  state.loaded = true;
  topbarUser();
}

const episodeCache = new Map();
function episodes(seriesId) {
  if (!episodeCache.has(seriesId)) {
    const s = state.series.find((x) => x.id === seriesId);
    const p = api(`/sonarr/api/v3/episode?seriesId=${seriesId}&includeEpisodeFile=true`).then((list) => list.map((e) => episodeItem(e, s))
      .sort((a, b) => ((a.season || 1e9) - (b.season || 1e9)) || (a.episode - b.episode)));
    episodeCache.set(seriesId, p);
    p.catch(() => episodeCache.delete(seriesId));
  }
  return episodeCache.get(seriesId);
}

// ---------------------------------------------------------------- watch progress (per profile, on the server)

const progress = {
  data: {},
  async load() {
    this.data = (await api('/api/progress').catch(() => null)) || {};
    await this.migrate();
  },
  // Older versions kept progress in this browser only: move it to the server once.
  async migrate() {
    const raw = localStorage.getItem('hk.progress');
    if (!raw) return;
    let old = {};
    try { old = JSON.parse(raw) || {}; } catch { /* broken, drop it */ }
    const items = {};
    for (const [k, v] of Object.entries(old)) {
      const m = /^([me])(\d+)$/.exec(k);
      if (!m || !v) continue;
      items[`${m[1] === 'm' ? 'movie' : 'episode'}:${m[2]}`] = { pos: v.pos || 0, dur: v.dur || 0, watched: !!v.watched, at: v.t || Date.now(),
        title: v.title || '', series: v.seriesTitle || '', seriesId: v.seriesId || 0 };
    }
    if (Object.keys(items).length) {
      try { this.data = await api('/api/progress', { method: 'POST', body: { items } }); } catch { return; }
    }
    localStorage.removeItem('hk.progress');
  },
  get(key) { return this.data[key]; },
  set(item, pos, dur, watched) {
    const prev = this.data[item.key];
    const w = watched ?? (dur > 0 && pos >= dur * 0.92);
    this.data[item.key] = { ...(prev || {}), pos: w ? 0 : pos, dur: dur || prev?.dur || 0, watched: w, at: Date.now(),
      title: item.title, series: item.seriesTitle || '', seriesId: item.seriesId || undefined };
    const body = { key: item.key, pos, dur, title: item.title, series: item.seriesTitle || '', seriesId: item.seriesId || 0 };
    if (watched !== undefined) body.watched = watched;
    return api('/api/progress', { method: 'POST', body }).then((v) => { this.data[item.key] = v; }).catch(() => {});
  },
  toggleWatched(item) {
    const p = this.get(item.key);
    return this.set(item, 0, p?.dur || (item.runtime || 0) * 60, !p?.watched);
  },
};

// ---------------------------------------------------------------- tiles & rows

const href = (item) => (item.kind === 'movie' ? `#/film/${item.id}` : item.kind === 'series' ? `#/serie/${item.id}` : `#/folge/${item.id}`);

function progressBar(key) {
  const p = progress.get(key);
  if (!p || p.watched || !p.dur || p.pos <= 0) return null;
  return el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, (p.pos / p.dur) * 100)}%` } }));
}

function tile(item, { wide = false, sub = null, onclick } = {}) {
  const p = progress.get(item.key);
  const img = wide ? (item.thumb || item.backdrop || item.poster) : item.poster;
  const box = el('div', { class: 'img', style: bg(img) });
  if (!img) box.append(el('div', { class: 'fallback' }, item.title));
  const bar = progressBar(item.key);
  if (bar) box.append(bar);
  if (p && p.watched && item.kind !== 'series') box.append(el('div', { class: 'check' }, '✓'));
  return el('button', { class: `tile${wide ? ' wide' : ''}`, onclick: onclick || (() => { location.hash = href(item); }), title: item.title },
    box, el('div', { class: 't' }, item.title), sub ? el('div', { class: 's' }, sub) : null);
}

function row(title, items, opts = {}) {
  if (!items.length) return null;
  return el('section', { class: 'rowsec' }, el('h3', {}, title), el('div', { class: 'scroller' }, items.map((i) => tile(i, opts.map ? opts.map(i) : opts))));
}

const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const byAdded = (a, b) => String(b.added).localeCompare(String(a.added));
const fmtMin = (m) => (m ? (m >= 60 ? `${Math.floor(m / 60)} Std.${m % 60 ? ` ${m % 60} Min.` : ''}` : `${m} Min.`) : '');
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
const fmtDate = (d) => { const t = new Date(d); return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric' }); };
const SxE = (e) => `S${e.season}:F${e.episode}`;

function scoreRow(list) {
  return el('div', { class: 'scores' }, (list || []).map((x) => el('span', { class: `score ${x.src}` }, el('b', {}, x.label), x.text)));
}

function meta(item) {
  return el('div', { class: 'meta' },
    item.year ? el('span', {}, String(item.year)) : null,
    item.cert ? el('span', { class: 'age' }, item.cert) : null,
    item.runtime ? el('span', {}, fmtMin(item.runtime)) : null,
    item.rating ? el('span', {}, `★ ${item.rating.toFixed(1)}`) : null,
    item.genres?.length ? el('span', {}, item.genres.slice(0, 3).join(' · ')) : null);
}

// ---------------------------------------------------------------- views

const view = () => $('view');

async function renderHome() {
  await loadLibrary();
  const root = view();
  root.textContent = '';
  const v = { append: (...xs) => xs.forEach((x) => x && root.append(x)) };
  const all = [...state.movies, ...state.series];
  if (!all.length) {
    v.append(el('div', { class: 'page' }, el('div', { class: 'empty' },
      state.info.radarr || state.info.sonarr ? 'Hier ist noch nichts. Sobald Filme oder Serien da sind, erscheinen sie hier.' : 'Radarr und Sonarr sind noch nicht eingerichtet. ',
      state.role === 'admin' ? el('a', { href: '/admin' }, 'Zur Einrichtung') : null)));
    return;
  }
  const heroPool = [...all].filter((x) => x.backdrop).sort(byAdded).slice(0, 8);
  const hero = shuffle(heroPool.length ? heroPool : all)[0];
  v.append(heroBlock(hero));

  const contRow = el('div');
  const nextRow = el('div');
  root.append(contRow, nextRow);
  continueWatching().then((list) => { if (list.length) contRow.replaceWith(row('Weiterschauen', list, { map: (i) => ({ wide: true, sub: i.kind === 'episode' ? `${i.seriesTitle} · ${SxE(i)}` : remaining(i), onclick: () => play(i) }) })); });
  nextEpisodes().then((list) => { if (list.length) nextRow.replaceWith(row('Nächste Folgen', list, { map: (e) => ({ wide: true, sub: `${e.seriesTitle} · ${SxE(e)}`, onclick: () => play(e) }) })); });

  if (watch.list.length) {
    const wlRow = el('div');
    root.append(wlRow);
    libraryIndex().then((idx) => { const r2 = discoverRow('Deine Merkliste', watch.list, idx); if (r2) wlRow.replaceWith(r2); }).catch(() => {});
  }
  v.append(row('Neu bei Filmen', [...state.movies].sort(byAdded).slice(0, 20)));
  v.append(row('Neue Folgen', [...state.series].sort(byAdded).slice(0, 20)));
  v.append(row('Top bewertete Filme', state.movies.filter((m) => m.rating >= 7).sort((a, b) => b.rating - a.rating).slice(0, 20)));
  v.append(row('Top bewertete Serien', state.series.filter((m) => m.rating >= 7).sort((a, b) => b.rating - a.rating).slice(0, 20)));
  const counts = {};
  all.forEach((x) => x.genres.forEach((g) => { counts[g] = (counts[g] || 0) + 1; }));
  Object.entries(counts).filter(([, n]) => n >= 4).sort((a, b) => b[1] - a[1]).slice(0, 4)
    .forEach(([g]) => v.append(row(g, shuffle(all.filter((x) => x.genres.includes(g))).slice(0, 20))));
  v.append(row('Zufällig für dich', shuffle(all).slice(0, 20)));
}

const sortedProgress = () => Object.entries(progress.data).map(([key, v]) => ({ key, ...v })).sort((a, b) => (b.at || 0) - (a.at || 0));
function remaining(item) {
  const p = progress.get(item.key);
  if (!p || p.watched || !p.dur || p.pos < 60) return null;
  return `noch ${fmtMin(Math.max(1, Math.round((p.dur - p.pos) / 60)))}`;
}

async function findEpisode(seriesId, key) {
  if (!state.series.some((s) => s.id === seriesId)) return null;
  const eps = await episodes(seriesId).catch(() => []);
  return eps.find((e) => e.key === key) || null;
}

async function continueWatching() {
  const open = sortedProgress().filter((p) => !p.watched && p.dur && p.pos >= 60).slice(0, 20);
  const items = await Promise.all(open.map(async (p) => {
    const [kind, id] = p.key.split(':');
    if (kind === 'movie') return state.movies.find((m) => m.id === Number(id)) || null;
    return p.seriesId ? findEpisode(p.seriesId, p.key) : null;
  }));
  return items.filter(Boolean).slice(0, 15);
}

async function nextEpisodes() {
  const latest = new Map();
  for (const p of sortedProgress()) if (p.key.startsWith('episode:') && p.watched && p.seriesId && !latest.has(p.seriesId)) latest.set(p.seriesId, p);
  const found = await Promise.all([...latest].slice(0, 10).map(async ([sid, p]) => {
    if (!state.series.some((s) => s.id === sid)) return null;
    const eps = await episodes(sid).catch(() => []);
    const idx = eps.findIndex((e) => e.key === p.key);
    return eps.slice(idx + 1).find((e) => e.playable && e.season > 0 && !progress.get(e.key)?.watched) || null;
  }));
  return found.filter(Boolean);
}

async function playSeries(item) {
  const next = pickNext(await episodes(item.id));
  if (next) play(next); else toast('Keine abspielbare Folge');
}

function heroBlock(item) {
  const p = progress.get(item.key);
  return el('section', { class: 'hero', style: bg(item.backdrop) },
    el('div', { class: 'info' },
      item.logo ? el('img', { class: 'logoimg', src: item.logo, alt: item.title, onerror: (e) => e.target.replaceWith(el('h1', {}, item.title)) }) : el('h1', {}, item.title),
      meta(item),
      el('p', {}, item.overview),
      el('div', { class: 'actions' },
        el('button', { class: 'btn primary', onclick: () => (item.kind === 'series' ? playSeries(item) : play(item)) },
          `▶ ${p && !p.watched && p.pos > 60 ? 'Fortsetzen' : 'Abspielen'}`),
        el('a', { class: 'btn', href: href(item) }, 'ⓘ Mehr Infos'))));
}

async function renderGrid(kind) {
  await loadLibrary();
  const list = kind === 'movie' ? state.movies : state.series;
  const v = view();
  v.textContent = '';
  const genres = [...new Set(list.flatMap((x) => x.genres))].sort();
  let active = '';
  let sort = 'title';
  const grid = el('div', { class: 'grid', style: { paddingTop: '10px' } });
  const pills = el('div', { class: 'pills' });
  const sortSel = el('select', { class: 'sortsel', 'aria-label': 'Sortieren', onchange: (e) => { sort = e.target.value; draw(); } },
    el('option', { value: 'title' }, 'A–Z'), el('option', { value: 'added' }, 'Zuletzt hinzugefügt'),
    el('option', { value: 'year' }, 'Erscheinungsjahr'), el('option', { value: 'rating' }, 'Bewertung'));
  const sorters = { title: (a, b) => a.title.localeCompare(b.title, 'de'), added: byAdded, year: (a, b) => (b.year || 0) - (a.year || 0), rating: (a, b) => b.rating - a.rating };
  const draw = () => {
    pills.textContent = '';
    ['', ...genres].forEach((g) => pills.append(el('button', { class: `pill${g === active ? ' on' : ''}`, onclick: () => { active = g; draw(); } }, g || 'Alle')));
    grid.textContent = '';
    list.filter((x) => !active || x.genres.includes(active)).sort(sorters[sort])
      .forEach((x) => grid.append(tile(x, { sub: x.year ? String(x.year) : null })));
  };
  draw();
  v.append(el('div', { class: 'page' }, el('div', { class: 'pagehead' }, el('h2', {}, kind === 'movie' ? 'Filme' : 'Serien'),
    el('span', { class: 'muted' }, `${list.length} Titel`), sortSel), pills), grid);
}

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
async function renderSearch(q) {
  await loadLibrary();
  const v = view();
  v.textContent = '';
  const f = fold(q);
  const hits = [...state.movies, ...state.series].filter((x) => fold(`${x.title} ${x.year}`).includes(f));
  const grid = el('div', { class: 'grid', style: { paddingTop: '10px' } }, hits.map((x) => tile(x, { sub: x.year ? String(x.year) : null })));
  v.append(el('div', { class: 'page' }, el('h2', {}, `Suche: ${q}`),
    hits.length ? null : el('div', { class: 'empty' }, 'Nicht in der Bibliothek. ',
      state.info.user?.canRequest ? el('a', { href: `#/entdecken?q=${encodeURIComponent(q)}` }, 'Auf „Entdecken“ suchen und anfragen') : null)), grid);
  // Like Seerr: what is not here yet can be requested right from the search.
  if (state.info.user?.canRequest && (state.info.radarr || state.info.sonarr) && q.trim().length >= 2) {
    const slot = el('div');
    v.append(slot);
    Promise.all([lookup(q), libraryIndex()]).then(([{ movies, series }, idx]) => {
      const missing = [...movies, ...series].filter((r) => libStatus(idx, r.kind, r).state !== 'da').slice(0, 30);
      if (missing.length && slot.isConnected) slot.replaceWith(discoverRow('Nicht in deiner Bibliothek – anfragen', missing, idx));
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------- detail pages (Plex style)

function closeModal() { show('modal', false); $('modal').textContent = ''; document.body.style.overflow = ''; }
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });

const probeCache = new Map();
function probeInfo(item) {
  if (!probeCache.has(item.key)) {
    const p = api(`/probe/${item.kind}/${item.id}?lang=${encodeURIComponent((navigator.language || 'de').slice(0, 2))}`);
    probeCache.set(item.key, p);
    p.catch(() => probeCache.delete(item.key));
  }
  return probeCache.get(item.key);
}
const chLabel = (n) => (n > 2 ? ({ 6: '5.1', 8: '7.1', 3: '2.1' }[n] || `${n} Kanäle`) : n === 2 ? 'Stereo' : n === 1 ? 'Mono' : '');
const CODEC = { aac: 'AAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital+', dts: 'DTS', truehd: 'Dolby TrueHD', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis' };
const audioLabel = (a) => [a.languageName || (a.language && a.language !== 'und' ? a.language : 'Unbekannt'), a.title && !/^(stereo|surround)$/i.test(a.title) ? a.title : '',
  `${CODEC[a.codec] || (a.codec || '').toUpperCase()} ${chLabel(a.channels)}`.trim()].filter(Boolean).join(' · ');
const subLabel = (s) => [s.languageName || (s.language && s.language !== 'und' ? s.language : 'Unbekannt'), s.forced ? 'erzwungen' : '', s.title && s.title !== 'Datei' ? s.title : '',
  s.external ? 'Datei' : ''].filter(Boolean).join(' · ') + (s.text ? '' : ' (Bild, im Browser nicht möglich)');

// Ton und Untertitel wie bei Plex unter der Beschreibung; die Wahl gilt für "Abspielen".
function trackPickers(item, choice) {
  const audio = el('select', { 'aria-label': 'Tonspur', disabled: true }, el('option', {}, 'Lädt …'));
  const subs = el('select', { 'aria-label': 'Untertitel', disabled: true }, el('option', {}, 'Lädt …'));
  const video = el('span', {}, item.tech?.video || '');
  probeInfo(item).then((info) => {
    audio.textContent = ''; subs.textContent = '';
    if (info.video) {
      const h = info.video.height || 0;
      const codec = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', mpeg4: 'MPEG-4' }[info.video.codec] || (info.video.codec || '').toUpperCase();
      video.textContent = [h >= 2000 ? '4K' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h ? `${h}p` : '', codec, item.tech?.hdr].filter(Boolean).join(' · ');
    }
    choice.audio ??= info.preferredAudio || 0;
    info.audio.forEach((a, i) => audio.append(el('option', { value: i, selected: i === choice.audio }, audioLabel(a))));
    if (!info.audio.length) audio.append(el('option', {}, 'Kein Ton'));
    audio.disabled = info.audio.length < 2;
    subs.append(el('option', { value: '' }, info.subtitles.length ? 'Aus' : 'Keine'));
    info.subtitles.forEach((s) => subs.append(el('option', { value: s.id, disabled: !s.text, selected: s.id === choice.sub }, subLabel(s))));
    subs.disabled = !info.subtitles.length;
  }).catch(() => {
    audio.textContent = ''; subs.textContent = '';
    audio.append(el('option', {}, item.tech?.audio || '–')); subs.append(el('option', {}, item.tech?.subs || '–'));
  });
  audio.addEventListener('change', () => { choice.audio = Number(audio.value); });
  subs.addEventListener('change', () => { choice.sub = subs.value || null; });
  return { video, audio, subs };
}

function facts(rows) {
  const box = el('div', { class: 'facts' });
  rows.forEach(([k, v]) => { if (v && (typeof v !== 'string' || v.trim())) box.append(el('div', {}, el('span', { class: 'k' }, k), el('span', { class: 'v' }, v))); });
  return box;
}

function overviewBlock(text) {
  if (!text) return null;
  const p = el('p', {}, text);
  const box = el('div', { class: 'overview clamp' }, p);
  const more = el('button', { class: 'linkbtn hidden', onclick: () => { box.classList.toggle('clamp'); more.textContent = box.classList.contains('clamp') ? 'Mehr' : 'Weniger'; } }, 'Mehr');
  box.append(more);
  requestAnimationFrame(() => { if (p.scrollHeight > p.clientHeight + 4) more.classList.remove('hidden'); });
  return box;
}

function castSection(m) {
  const people = [
    ...(m.directors || []).map((n) => ({ name: n, role: 'Regie' })),
    ...(m.creators || []).map((n) => ({ name: n, role: 'Idee' })),
    ...(m.writers || []).map((n) => ({ name: n, role: 'Drehbuch' })),
    ...(m.cast || []).map((c) => ({ ...c, role: c.voice ? `${c.role} (Stimme)` : c.role })),
  ];
  if (!people.length) return null;
  return el('section', { class: 'dsec' }, el('h3', {}, 'Besetzung & Crew'),
    el('div', { class: 'cast' }, people.slice(0, 40).map((c) => el('div', { class: 'person' },
      el('div', { class: 'photo', style: bg(remote(c.photo)) }, c.photo ? null : initial(c.name)),
      el('b', {}, c.name), el('span', { class: 'muted' }, c.role || ''), c.guest ? el('span', { class: 'guest' }, 'Gast') : null))),
    m.source ? el('div', { class: 'muted small', style: { marginTop: '6px' } }, `Daten: ${m.source}`) : null);
}

function detailShell(item, { poster, wide = false, backdrop }) {
  const posterBox = el('div', { class: 'dposter', style: bg(poster) });
  const bar = progressBar(item.key);
  if (bar) posterBox.append(bar);
  if (item.playable && item.kind !== 'series') posterBox.append(el('button', { class: 'bigplay', 'aria-label': 'Abspielen', onclick: () => play(item) }, '▶'));
  const info = el('div', { class: 'dinfo' });
  const root = el('div', { class: 'detail' },
    el('div', { class: 'backdrop', style: bg(backdrop) }),
    el('div', { class: `dhead${wide ? ' wide' : ''}` }, posterBox, info));
  return { root, info };
}

function playButtons(item, choice) {
  const p = progress.get(item.key);
  const resume = p && !p.watched && p.pos > 60;
  const wrap = el('div', { class: 'actions' });
  wrap.append(el('button', { class: 'btn primary', onclick: () => play(item, { ...choice }) }, resume ? `▶ Fortsetzen ab ${fmtTime(p.pos)}` : '▶ Abspielen'));
  if (resume) wrap.append(el('button', { class: 'btn', onclick: () => play(item, { ...choice, from: 0 }) }, '↺ Von vorne'));
  wrap.append(el('button', { class: `btn${p?.watched ? ' on' : ''}`, onclick: async () => { await progress.toggleWatched(item); route(); } },
    p?.watched ? '✓ Gesehen' : '○ Als gesehen markieren'));
  return wrap;
}

function similarTo(item, pool) {
  return pool.filter((x) => x.id !== item.id)
    .map((x) => ({ x, n: x.genres.filter((g) => item.genres.includes(g)).length }))
    .filter((o) => o.n > 0).sort((a, b) => b.n - a.n || b.x.rating - a.x.rating).slice(0, 18).map((o) => o.x);
}
function tileSection(title, items, opts) {
  if (!items.length) return null;
  return el('section', { class: 'dsec' }, el('h3', {}, title), el('div', { class: 'scroller flush' }, items.map((x) => tile(x, opts ? opts(x) : { sub: x.year ? String(x.year) : null }))));
}

async function renderMovie(id) {
  await loadLibrary();
  const item = state.movies.find((m) => m.id === id);
  if (!item) throw new Error('Diesen Film gibt es hier nicht (oder er ist für dieses Profil nicht freigegeben).');
  const m = item.raw;
  const choice = { audio: null, sub: null };
  const { root, info } = detailShell(item, { poster: item.poster, backdrop: item.backdrop });
  const picks = trackPickers(item, choice);
  const metaBox = facts([['Genre', item.genres.join(', ')], ['Studio', m.studio]]);
  const actions = playButtons(item, choice);
  actions.append(watchButton(libAsRequest(item)) || '');
  if (m.youTubeTrailerId) actions.append(el('a', { class: 'btn', href: `https://www.youtube.com/watch?v=${encodeURIComponent(m.youTubeTrailerId)}`, target: '_blank', rel: 'noopener' }, '▷ Trailer'));
  put(info,
    el('h1', {}, item.title),
    m.originalTitle && m.originalTitle !== m.title ? el('div', { class: 'dsub' }, m.originalTitle) : null,
    el('div', { class: 'meta big' },
      item.year ? el('span', {}, String(item.year)) : null,
      item.cert ? el('span', { class: 'age' }, item.cert) : null,
      item.runtime ? el('span', {}, fmtMin(item.runtime)) : null,
      remaining(item) ? el('span', { class: 'left' }, remaining(item)) : null,
      item.tech?.res ? el('span', { class: 'chip' }, item.tech.res) : null,
      item.tech?.hdr ? el('span', { class: 'chip' }, item.tech.hdr) : null),
    scoreRow(item.scores),
    actions,
    overviewBlock(item.overview),
    metaBox,
    facts([['Video', picks.video], ['Ton', picks.audio], ['Untertitel', picks.subs], ['Datei', item.tech?.size]]));
  const v = view();
  v.textContent = '';
  v.append(root);
  const castSlot = el('div');
  root.append(castSlot);
  const sim = tileSection('Mehr wie dieses', similarTo(item, state.movies));
  if (sim) root.append(sim);

  const md = await api(`/meta/movie/${id}`).catch(() => null);
  if (!md || !root.isConnected) return;
  const released = m.digitalRelease || m.physicalRelease || m.inCinemas;
  metaBox.replaceWith(facts([['Regie', md.directors?.join(', ')], ['Drehbuch', md.writers?.join(', ')], ['Genre', item.genres.join(', ')],
    ['Studio', m.studio], ['Erschienen', released ? fmtDate(released) : '']]));
  const cs = castSection(md);
  if (cs) castSlot.replaceWith(cs);
}

async function renderSeries(id) {
  await loadLibrary();
  const item = state.series.find((s) => s.id === id);
  if (!item) throw new Error('Diese Serie gibt es hier nicht (oder sie ist für dieses Profil nicht freigegeben).');
  const s = item.raw;
  const { root, info } = detailShell(item, { poster: item.poster, backdrop: item.backdrop });
  const eps = await episodes(id);
  const next = pickNext(eps);
  const np = next && progress.get(next.key);
  const actions = el('div', { class: 'actions' });
  if (next) {
    actions.append(el('button', { class: 'btn primary', onclick: () => play(next) },
      `▶ ${np && np.pos > 60 && !np.watched ? 'Fortsetzen' : 'Abspielen'} ${SxE(next)}`));
  }
  const avail = eps.filter((e) => e.playable && e.season > 0);
  const allWatched = avail.length > 0 && avail.every((e) => progress.get(e.key)?.watched);
  actions.append(el('button', { class: `btn${allWatched ? ' on' : ''}`, onclick: async () => {
    await Promise.all(avail.map((e) => progress.set(e, 0, (e.runtime || 0) * 60, !allWatched)));
    route();
  } }, allWatched ? '✓ Alles gesehen' : '○ Alles als gesehen markieren'));
  const wb = watchButton(libAsRequest(item));
  if (wb) actions.append(wb);
  const metaBox = facts([['Genre', item.genres.join(', ')], ['Sender', s.network]]);
  const seasonsCount = new Set(avail.map((e) => e.season)).size;
  const lastYear = s.ended && s.lastAired ? new Date(s.lastAired).getFullYear() : null;
  put(info,
    el('h1', {}, item.title),
    el('div', { class: 'meta big' },
      item.year ? el('span', {}, lastYear && lastYear !== item.year ? `${item.year}–${lastYear}` : String(item.year)) : null,
      item.cert ? el('span', { class: 'age' }, item.cert) : null,
      el('span', {}, `${seasonsCount} ${seasonsCount === 1 ? 'Staffel' : 'Staffeln'}`),
      el('span', {}, `${avail.length} ${avail.length === 1 ? 'Folge' : 'Folgen'}`),
      s.ended ? el('span', { class: 'chip' }, 'Abgeschlossen') : s.status === 'continuing' ? el('span', { class: 'chip' }, 'Läuft noch') : null),
    scoreRow(item.scores),
    actions,
    overviewBlock(item.overview),
    metaBox);
  const v = view();
  v.textContent = '';
  v.append(root);

  const seasons = [...new Set(eps.map((e) => e.season))].sort((a, b) => (a || 1e9) - (b || 1e9));
  let season = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('s')) || next?.season || seasons[0];
  if (!seasons.includes(season)) season = seasons[0];
  const list = el('div', { class: 'eplist' });
  const tabs = el('div', { class: 'pills' });
  const draw = () => {
    tabs.textContent = '';
    seasons.forEach((sn) => {
      const have = eps.filter((e) => e.season === sn && e.playable).length;
      tabs.append(el('button', { class: `pill${sn === season ? ' on' : ''}${have ? '' : ' dim'}`, onclick: () => { season = sn; history.replaceState(null, '', `#/serie/${id}?s=${sn}`); draw(); } },
        sn === 0 ? 'Specials' : `Staffel ${sn}`));
    });
    list.textContent = '';
    eps.filter((e) => e.season === season).forEach((e) => list.append(episodeRow(e)));
  };
  draw();
  root.append(el('section', { class: 'dsec' }, el('h3', {}, 'Folgen'), tabs, list));
  const castSlot = el('div');
  root.append(castSlot);
  const sim = tileSection('Mehr wie dieses', similarTo(item, state.series));
  if (sim) root.append(sim);

  const md = await api(`/meta/series/${id}`).catch(() => null);
  if (!md || !root.isConnected) return;
  if (md.rating) info.querySelector('.scores').append(el('span', { class: 'score tvmaze' }, el('b', {}, 'TVmaze'), md.rating.toFixed(1)));
  metaBox.replaceWith(facts([['Idee', md.creators?.join(', ')], ['Sender', md.network || s.network], ['Genre', item.genres.join(', ')],
    ['Erstausstrahlung', s.firstAired ? fmtDate(s.firstAired) : '']]));
  const cs = castSection(md);
  if (cs) castSlot.replaceWith(cs);
}

function episodeRow(e) {
  const ep = progress.get(e.key);
  const thumb = el('div', { class: 'thumb', style: bg(e.playable ? e.thumb : null) });
  const bar = progressBar(e.key);
  if (bar) thumb.append(bar);
  if (ep?.watched) thumb.append(el('div', { class: 'check' }, '✓'));
  if (e.playable) thumb.append(el('span', { class: 'playico', 'aria-hidden': 'true' }, '▶'));
  const when = e.airDate ? fmtDate(e.airDate) : '';
  const a = el('a', { class: `ep${e.playable ? '' : ' missing'}`, href: href(e) },
    thumb,
    el('div', { class: 'eptext' },
      el('b', {}, `${e.episode}. ${e.title}`),
      el('div', { class: 'muted small' }, [when, e.runtime ? fmtMin(e.runtime) : '', e.playable ? remaining(e) : 'noch nicht heruntergeladen'].filter(Boolean).join(' · ')),
      el('p', {}, e.overview)));
  thumb.addEventListener('click', (ev) => { if (e.playable) { ev.preventDefault(); play(e); } });
  return a;
}

async function renderEpisode(id) {
  await loadLibrary();
  const raw = await api(`/sonarr/api/v3/episode/${id}`);
  const series = state.series.find((s) => s.id === raw.seriesId);
  if (!series) throw new Error('Diese Serie gibt es hier nicht (oder sie ist für dieses Profil nicht freigegeben).');
  const eps = await episodes(series.id);
  const item = eps.find((e) => e.id === id) || episodeItem(raw, series);
  const choice = { audio: null, sub: null };
  const { root, info } = detailShell(item, { poster: item.playable ? item.thumb : series.backdrop, wide: true, backdrop: series.backdrop });
  const picks = item.playable ? trackPickers(item, choice) : null;
  const metaBox = facts([]);
  put(info,
    el('a', { class: 'dseries', href: `${href(series)}?s=${item.season}` }, series.title),
    el('h1', {}, item.title),
    el('div', { class: 'dsub' }, item.season === 0 ? `Special ${item.episode}` : `Staffel ${item.season} · Folge ${item.episode}`),
    el('div', { class: 'meta big' },
      item.airDate ? el('span', {}, fmtDate(item.airDate)) : null,
      item.cert ? el('span', { class: 'age' }, item.cert) : null,
      item.runtime ? el('span', {}, fmtMin(item.runtime)) : null,
      remaining(item) ? el('span', { class: 'left' }, remaining(item)) : null,
      item.tech?.res ? el('span', { class: 'chip' }, item.tech.res) : null),
    scoreRow([]),
    item.playable ? playButtons(item, choice) : el('div', { class: 'status muted' }, 'Diese Folge ist noch nicht heruntergeladen.'),
    overviewBlock(item.overview),
    metaBox,
    picks ? facts([['Video', picks.video], ['Ton', picks.audio], ['Untertitel', picks.subs], ['Datei', item.tech?.size]]) : null);
  const v = view();
  v.textContent = '';
  v.append(root);

  const idx = eps.findIndex((e) => e.id === id);
  const prev = idx > 0 ? eps[idx - 1] : null;
  const nxt = idx >= 0 ? eps[idx + 1] : null;
  root.append(el('div', { class: 'dsec epnav' },
    prev ? el('a', { class: 'btn', href: href(prev) }, `← ${SxE(prev)} · ${prev.title}`) : el('span'),
    nxt ? el('a', { class: 'btn', href: href(nxt) }, `${SxE(nxt)} · ${nxt.title} →`) : el('span')));
  const castSlot = el('div');
  root.append(castSlot);
  const same = tileSection(item.season === 0 ? 'Weitere Specials' : `Weitere Folgen aus Staffel ${item.season}`,
    eps.filter((e) => e.season === item.season && e.id !== id), (e) => ({ wide: true, sub: `Folge ${e.episode}${e.playable ? '' : ' · fehlt'}` }));
  if (same) root.append(same);

  const md = await api(`/meta/episode/${id}`).catch(() => null);
  if (!md || !root.isConnected) return;
  const sc = info.querySelector('.scores');
  if (md.rating) sc.append(el('span', { class: 'score tvmaze' }, el('b', {}, 'TVmaze'), md.rating.toFixed(1)));
  series.scores.forEach((x) => sc.append(el('span', { class: `score ${x.src} dim`, title: 'Bewertung der ganzen Serie' }, el('b', {}, x.label), x.text)));
  if (!item.playable && md.image) root.querySelector('.dposter').style.backgroundImage = `url("${remote(md.image)}")`;
  metaBox.replaceWith(facts([['Regie', md.directors?.join(', ')], ['Autor', md.writers?.join(', ')]]));
  const cs = castSection(md);
  if (cs) castSlot.replaceWith(cs);
}

function pickNext(eps) {
  const regular = eps.filter((e) => e.playable && e.season > 0);
  let last = -1;
  let lastAt = -1;
  regular.forEach((e, i) => { const p = progress.get(e.key); if (p && (p.watched || p.pos > 60) && (p.at || 0) >= lastAt) { last = i; lastAt = p.at || 0; } });
  if (last >= 0) {
    const cur = regular[last];
    if (!progress.get(cur.key)?.watched) return cur;
    return regular.slice(last + 1).find((e) => !progress.get(e.key)?.watched) || regular[0];
  }
  return regular[0] || eps.find((e) => e.playable);
}

// ---------------------------------------------------------------- player
// Direct play when the browser can play the file; otherwise the server sends a live-converted MP4
// stream from position t (seeking = new request). Text subtitles come as WebVTT, shifted to that start.

let P = null;

function canPlayDirect(info) {
  const v = info.video?.codec; const a = info.audio[0]?.codec;
  const mp4 = /mp4|mov/.test(info.container);
  const webm = /webm/.test(info.container);
  if (mp4 && v === 'h264' && (!a || ['aac', 'mp3'].includes(a))) return true;
  if (webm && ['vp8', 'vp9', 'av1'].includes(v) && (!a || ['opus', 'vorbis'].includes(a))) return true;
  return false;
}

async function play(item, opts = {}) {
  closeModal();
  if (P) closePlayer(false);
  const kindPath = item.kind === 'movie' ? 'movie' : 'episode';
  const root = $('player');
  root.textContent = '';
  show('player');
  const video = el('video', { autoplay: true, playsinline: true });
  const spinner = el('div', { class: 'spinner' }, el('div', { class: 'spin' }));
  const title = el('div', { class: 'title' }, el('b', {}, item.kind === 'episode' ? item.seriesTitle : item.title),
    item.kind === 'episode' ? el('span', { class: 'muted' }, `  ${SxE(item)} · ${item.title}`) : null);
  const seek = el('input', { class: 'seek', type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Position' });
  const time = el('span', { class: 'time' }, '0:00');
  const playBtn = el('button', { class: 'iconbtn', 'aria-label': 'Pause' }, '❚❚');
  const audioSel = el('select', { class: 'hidden', 'aria-label': 'Tonspur' });
  const subSel = el('select', { class: 'hidden', 'aria-label': 'Untertitel' });
  const modeLabel = el('span', { class: 'mode' });
  const ui = el('div', { class: 'ui' },
    el('div', { class: 'top' },
      el('button', { class: 'iconbtn', onclick: () => closePlayer(), 'aria-label': 'Zurück' }, '←'),
      title, modeLabel),
    el('div', { class: 'bottom' }, seek,
      el('div', { class: 'ctrl' },
        playBtn,
        el('button', { class: 'iconbtn', onclick: () => P.seekTo(P.pos() - 10), 'aria-label': '10 Sekunden zurück' }, '↺'),
        el('button', { class: 'iconbtn', onclick: () => P.seekTo(P.pos() + 10), 'aria-label': '10 Sekunden vor' }, '↻'),
        time, audioSel, subSel,
        el('button', { class: 'iconbtn', onclick: () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.()), 'aria-label': 'Vollbild' }, '⛶'))));
  root.append(video, spinner, ui);

  const me = { item, video, base: 0, direct: false, duration: 0, audio: 0, sub: opts.sub || null, lastSave: 0, ended: false };
  P = me;
  me.pos = () => (me.direct ? video.currentTime : me.base + video.currentTime);
  me.setSubs = () => {
    video.querySelectorAll('track').forEach((t) => t.remove());
    if (!me.sub) return;
    const tr = el('track', { kind: 'subtitles', default: true, label: 'Untertitel', src: `/subs/${kindPath}/${item.id}/${me.sub}.vtt?offset=${me.direct ? 0 : me.base}` });
    video.append(tr);
    tr.track.mode = 'showing';
  };
  me.load = (t) => {
    spinner.classList.remove('hidden');
    if (me.direct) { video.currentTime = t; return; }
    me.base = Math.max(0, Math.floor(t));
    video.src = `/webstream/${kindPath}/${item.id}?t=${me.base}&audio=${me.audio}`;
    me.setSubs();
    video.play().catch(() => {});
  };
  me.seekTo = (t) => me.load(Math.min(Math.max(0, t), Math.max(0, me.duration - 2)));
  me.save = (force) => {
    if (!me.duration || (!force && Date.now() - me.lastSave < 10000)) return;
    me.lastSave = Date.now();
    progress.set(item, me.pos(), me.duration);
  };

  let info;
  try { info = await probeInfo(item); } catch (err) { if (P === me && !QUIET.has(err.message)) playerError(err.message); return; }
  if (P !== me) return;
  me.duration = info.duration;
  me.audio = opts.audio ?? info.preferredAudio ?? 0;
  if (info.audio.length > 1) {
    info.audio.forEach((a, i) => audioSel.append(el('option', { value: i }, audioLabel(a))));
    audioSel.value = String(me.audio);
    audioSel.classList.remove('hidden');
    audioSel.addEventListener('change', () => { const t = me.pos(); me.audio = Number(audioSel.value); me.direct = false; modeLabel.textContent = 'Umwandlung'; me.load(t); });
  }
  const textSubs = info.subtitles.filter((s) => s.text);
  if (textSubs.length) {
    subSel.append(el('option', { value: '' }, 'Untertitel aus'));
    textSubs.forEach((s) => subSel.append(el('option', { value: s.id }, subLabel(s))));
    subSel.value = me.sub || '';
    subSel.classList.remove('hidden');
    subSel.addEventListener('change', () => { me.sub = subSel.value || null; me.setSubs(); });
  }
  const saved = progress.get(item.key);
  const from = opts.from ?? (saved && !saved.watched && saved.pos > 60 ? saved.pos - 3 : 0);

  // Direkt nur, wenn die gewählte Tonspur die erste ist (der Browser spielt immer Spur 1).
  me.direct = me.audio === 0 && canPlayDirect(info);
  modeLabel.textContent = me.direct ? 'Direkt' : 'Umwandlung';
  if (me.direct) {
    video.src = `/stream/${kindPath}/${item.id}`;
    me.setSubs();
    video.addEventListener('loadedmetadata', () => { if (from) video.currentTime = from; }, { once: true });
  } else me.load(from);

  video.addEventListener('error', () => {
    if (P !== me) return;
    if (me.direct) { me.direct = false; modeLabel.textContent = 'Umwandlung'; me.load(from); return; }
    playerError('Die Wiedergabe hat nicht geklappt. Versuch es nochmal oder wähl eine andere Tonspur.');
  });
  video.addEventListener('waiting', () => spinner.classList.remove('hidden'));
  video.addEventListener('playing', () => { spinner.classList.add('hidden'); playBtn.textContent = '❚❚'; });
  video.addEventListener('pause', () => { playBtn.textContent = '▶'; if (P === me) me.save(true); });
  video.addEventListener('timeupdate', () => {
    if (P !== me) return;
    const pos = me.pos();
    if (!seek.dragging) seek.value = me.duration ? Math.round((pos / me.duration) * 1000) : 0;
    time.textContent = `${fmtTime(pos)} / ${fmtTime(me.duration)}`;
    me.save(false);
    if (!me.direct && me.duration && pos >= me.duration - 0.5) video.dispatchEvent(new Event('ended'));
  });
  video.addEventListener('ended', () => { if (P === me && !me.ended) { me.ended = true; finished(); } });

  playBtn.addEventListener('click', () => (video.paused ? video.play() : video.pause()));
  seek.addEventListener('input', () => { seek.dragging = true; time.textContent = `${fmtTime((seek.value / 1000) * me.duration)} / ${fmtTime(me.duration)}`; });
  seek.addEventListener('change', () => { seek.dragging = false; me.seekTo((seek.value / 1000) * me.duration); });

  let hideTimer;
  const wake = () => { ui.classList.remove('hide'); clearTimeout(hideTimer); hideTimer = setTimeout(() => !video.paused && ui.classList.add('hide'), 3000); };
  root.addEventListener('mousemove', wake);
  root.addEventListener('click', (e) => { if (e.target === video || e.target === ui) { video.paused ? video.play() : video.pause(); } wake(); });
  me.wake = wake;
  wake();
}

async function finished() {
  const { item, duration, sub } = P;
  await progress.set(item, duration, duration, true);
  if (item.kind === 'episode') {
    const eps = await episodes(item.seriesId).catch(() => []);
    const idx = eps.findIndex((e) => e.key === item.key);
    const next = eps.slice(idx + 1).find((e) => e.playable);
    if (next) { toast(`Weiter mit ${SxE(next)} · ${next.title}`); play(next, { from: 0, sub }); return; }
  }
  closePlayer();
}

function playerError(msg) {
  const root = $('player');
  root.querySelector('.spinner')?.remove();
  root.append(el('div', { class: 'err' }, el('div', {}, el('p', {}, msg), el('button', { class: 'btn', onclick: () => closePlayer() }, 'Zurück'))));
}

function closePlayer(reroute = true) {
  if (!P) return;
  P.save(true);
  P.video.removeAttribute('src');
  P.video.load();
  P = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  show('player', false);
  $('player').textContent = '';
  if (reroute) route();
}

document.addEventListener('keydown', (e) => {
  if (P) {
    if (e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape' && !document.fullscreenElement) { closePlayer(); return; }
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); P.video.paused ? P.video.play() : P.video.pause(); }
    else if (e.key === 'ArrowLeft') P.seekTo(P.pos() - 10);
    else if (e.key === 'ArrowRight') P.seekTo(P.pos() + 10);
    else if (e.key === 'f') ($('player').requestFullscreen?.());
    else return;
    P.wake();
  } else if (e.key === 'Escape' && !$('modal').classList.contains('hidden')) closeModal();
  else if (e.key === 'Escape') document.querySelector('.menu')?.remove();
});
window.addEventListener('beforeunload', () => P?.save(true));

// ---------------------------------------------------------------- Entdecken & Anfragen (like Seerr, via Radarr / Sonarr, trends via TMDB)

const DISCOVER_ROWS = [
  ['trending', 'Im Trend diese Woche'], ['movie-popular', 'Beliebte Filme'], ['tv-popular', 'Beliebte Serien'],
  ['movie-now', 'Jetzt im Kino'], ['movie-upcoming', 'Demnächst im Kino'], ['tv-airing', 'Serien mit neuen Folgen'],
  ['movie-top', 'Die besten Filme aller Zeiten'], ['tv-top', 'Die besten Serien aller Zeiten'],
];

// What Radarr and Sonarr already know, to mark tiles as "da" or "angefragt".
let libIndex = null;
function libraryIndex(force = false) {
  if (!libIndex || force || Date.now() - libIndex.at > 60000) {
    const p = Promise.all([
      state.info.radarr ? api('/radarr/api/v3/movie').catch(() => []) : [],
      state.info.sonarr ? api('/sonarr/api/v3/series').catch(() => []) : [],
    ]).then(([movies, series]) => ({
      movies, series,
      movie: new Map(movies.map((m) => [m.tmdbId, m])),
      seriesTmdb: new Map(series.filter((s) => s.tmdbId).map((s) => [s.tmdbId, s])),
      seriesTvdb: new Map(series.map((s) => [s.tvdbId, s])),
    }));
    libIndex = { at: Date.now(), p };
    p.catch(() => { libIndex = null; });
  }
  return libIndex.p;
}
const seriesDone = (s) => (s.statistics?.episodeFileCount || 0) > 0;
function libStatus(idx, kind, ids) {
  const hit = kind === 'movie' ? idx.movie.get(ids.tmdbId) : (idx.seriesTmdb.get(ids.tmdbId) || idx.seriesTvdb.get(ids.tvdbId));
  if (!hit) return { hit: null, state: '' };
  const have = kind === 'movie' ? !!hit.hasFile : seriesDone(hit);
  return { hit, state: have ? 'da' : 'angefragt' };
}

function discoverTile(r, idx) {
  const st = libStatus(idx, r.kind, r);
  const t = tile({ key: '', title: r.title, poster: r.poster }, { sub: r.year ? String(r.year) : null, onclick: () => openRequest(r) });
  const box = t.querySelector('.img');
  box.append(el('span', { class: `kindtag ${r.kind}` }, r.kind === 'movie' ? 'FILM' : 'SERIE'));
  if (st.state) box.append(el('div', { class: `check${st.state === 'da' ? '' : ' wait'}`, title: st.state === 'da' ? 'In deiner Bibliothek' : 'Angefragt' }, st.state === 'da' ? '✓' : '…'));
  else if (watch.has(r)) box.append(el('div', { class: 'check wl', title: 'Auf deiner Merkliste' }, '★'));
  return t;
}
function discoverRow(title, list, idx, more) {
  if (!list.length) return null;
  return el('section', { class: 'rowsec' }, el('h3', {}, title, more ? el('a', { class: 'more', href: more }, 'Alle →') : null),
    el('div', { class: 'scroller' }, list.map((r) => discoverTile(r, idx))));
}

// ---- Merkliste (per profile, on the server)
const wlKey = (r) => (r.kind === 'movie' ? `movie:tmdb:${r.tmdbId}` : r.tmdbId ? `series:tmdb:${r.tmdbId}` : `series:tvdb:${r.tvdbId}`);
const watch = {
  list: [], keys: new Set(),
  async load() {
    this.list = (await api('/api/watchlist').catch(() => null)) || [];
    this.keys = new Set(this.list.map((x) => x.key));
  },
  has(r) { return (r.tmdbId || r.tvdbId) ? this.keys.has(wlKey(r)) || (r.kind === 'series' && r.tvdbId && this.keys.has(`series:tvdb:${r.tvdbId}`)) : false; },
  async toggle(r) {
    const key = wlKey(r);
    const remove = this.has(r);
    await api('/api/watchlist', { method: 'POST', body: { key, remove, kind: r.kind, title: r.title, year: r.year, tmdbId: r.tmdbId, tvdbId: r.tvdbId, poster: r.poster } });
    await this.load();
    toast(remove ? 'Von der Merkliste entfernt' : 'Auf die Merkliste gesetzt');
    return !remove;
  },
};
function watchButton(r) {
  if (!r.tmdbId && !r.tvdbId) return null;
  const b = el('button', { class: `btn${watch.has(r) ? ' on' : ''}` }, watch.has(r) ? '★ Auf der Merkliste' : '☆ Merkliste');
  b.addEventListener('click', async () => {
    const on = await watch.toggle(r).catch((err) => { toast(err.message); return watch.has(r); });
    b.className = `btn${on ? ' on' : ''}`; b.textContent = on ? '★ Auf der Merkliste' : '☆ Merkliste';
  });
  return b;
}
const libAsRequest = (x) => ({ ...requestItem(x.kind, x.raw), poster: x.poster, backdrop: x.backdrop });

// ---- "Letzte Anfragen": who asked for what, and is it there yet?
function requestCard(x, idx) {
  const st = libStatus(idx, x.kind, x);
  const label = st.state === 'da' ? 'Verfügbar' : st.state === 'angefragt' ? 'Angefragt' : 'Entfernt';
  return el('button', { class: 'reqcard', onclick: () => openRequest({ ...x, overview: '' }) },
    el('div', { class: 'rbg', style: bg(x.poster) }),
    el('div', { class: 'rtext' },
      x.year ? el('div', { class: 'muted small' }, String(x.year)) : null,
      el('b', {}, x.title),
      el('div', { class: 'rwho' }, avatar(x.user, 'mini'), el('span', {}, x.user?.name || ''), el('span', { class: 'muted small' }, `· ${agoText(x.at)}`)),
      el('div', {}, el('span', { class: 'muted small' }, 'Status '), el('span', { class: `stchip ${st.state || 'gone'}` }, label))),
    el('div', { class: 'rposter', style: bg(x.poster) }));
}
function agoText(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  return d === 1 ? 'gestern' : `vor ${d} Tagen`;
}

async function renderGenre(kind, id, name) {
  const v = view();
  v.textContent = '';
  const idx = await libraryIndex();
  const grid = el('div', { class: 'grid', style: { paddingTop: '10px' } });
  const moreBtn = el('button', { class: 'btn' }, 'Mehr laden');
  let page = 0; let pages = 1;
  const more = async () => {
    moreBtn.disabled = true;
    try {
      const d = await api(`/discover/genre/${kind}/${id}?page=${++page}`);
      pages = d.pages;
      d.results.forEach((r) => grid.append(discoverTile(r, idx)));
    } catch (err) { toast(err.message); }
    moreBtn.disabled = false;
    show(moreBtn, page < Math.min(pages, 20));
  };
  moreBtn.addEventListener('click', more);
  v.append(el('div', { class: 'page' }, el('div', { class: 'pagehead' }, el('a', { class: 'btn small', href: '#/entdecken' }, '← Entdecken'),
    el('h2', {}, `${name || 'Genre'} · ${kind === 'movie' ? 'Filme' : 'Serien'}`))), grid, el('div', { style: { textAlign: 'center', padding: '10px 0 30px' } }, moreBtn));
  await more();
}

async function lookup(q) {
  const [movies, series] = await Promise.all([
    state.info.radarr ? api(`/radarr/api/v3/movie/lookup?term=${encodeURIComponent(q)}`).catch(() => []) : [],
    state.info.sonarr ? api(`/sonarr/api/v3/series/lookup?term=${encodeURIComponent(q)}`).catch(() => []) : [],
  ]);
  return { movies: movies.slice(0, 30).map((o) => requestItem('movie', o)), series: series.slice(0, 30).map((o) => requestItem('series', o)) };
}

async function renderRequests(params) {
  await loadLibrary();
  const v = view();
  v.textContent = '';
  const q = params.get('q') || '';
  const g = /^(movie|tv):(\d+)$/.exec(params.get('g') || '');
  if (g && state.info.tmdb) { await renderGenre(g[1], g[2], params.get('n')); return; }
  if (!state.info.radarr && !state.info.sonarr) {
    v.append(el('div', { class: 'page' }, el('h2', {}, 'Entdecken'), el('div', { class: 'empty' }, 'Radarr und Sonarr sind noch nicht eingerichtet.')));
    return;
  }
  const input = el('input', { type: 'search', value: q, placeholder: 'Film oder Serie suchen, z.B. „Dune“ oder „The Bear“ …', 'aria-label': 'Film oder Serie suchen' });
  let t;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { const x = input.value.trim(); history.replaceState(null, '', x ? `#/entdecken?q=${encodeURIComponent(x)}` : '#/entdecken'); drawResults(x); }, 450); });
  const results = el('div');
  v.append(el('div', { class: 'discover' },
    el('div', { class: 'dhero' }, el('h2', {}, 'Entdecken'),
      el('p', { class: 'muted' }, 'Such nach allem, was es gibt. Was dir fehlt, fragst du mit einem Klick an – Radarr und Sonarr laden es dann herunter.'),
      el('div', { class: 'bigsearch' }, el('span', { 'aria-hidden': 'true' }, '⌕'), input)),
    results));
  if (q) { input.focus(); input.setSelectionRange(q.length, q.length); }

  let token = 0;
  async function drawResults(query) {
    const my = ++token;
    results.textContent = '';
    results.append(el('div', { class: 'empty' }, 'Lädt …'));
    const idx = await libraryIndex();
    if (my !== token) return;
    if (query) {
      const { movies, series } = await lookup(query);
      if (my !== token) return;
      results.textContent = '';
      const tiles = (list) => list.map((r) => { const s = libStatus(idx, r.kind, r.raw); return discoverTile({ ...r, tmdbId: r.raw.tmdbId, tvdbId: r.raw.tvdbId, state: s.state }, idx); });
      if (movies.length) results.append(el('section', { class: 'rowsec' }, el('h3', {}, 'Filme'), el('div', { class: 'scroller' }, tiles(movies))));
      if (series.length) results.append(el('section', { class: 'rowsec' }, el('h3', {}, 'Serien'), el('div', { class: 'scroller' }, tiles(series))));
      if (!movies.length && !series.length) results.append(el('div', { class: 'empty' }, `Nichts gefunden für „${query}“. Versuch den Originaltitel.`));
      return;
    }
    results.textContent = '';
    const add = (node) => { if (node) results.append(node); return node; };
    const slot = () => add(el('div'));
    // 1. recently added to the library
    const recent = [...state.movies, ...state.series].sort(byAdded).slice(0, 20);
    if (recent.length) add(el('section', { class: 'rowsec' }, el('h3', {}, 'Kürzlich hinzugefügt'),
      el('div', { class: 'scroller' }, recent.map((x) => { const t2 = tile(x, { sub: x.year ? String(x.year) : null }); t2.querySelector('.img').append(el('span', { class: `kindtag ${x.kind}` }, x.kind === 'movie' ? 'FILM' : 'SERIE')); return t2; }))));
    // 2. latest requests (everyone)
    const reqSlot = slot();
    api('/api/requests').then((list) => {
      if (my !== token || !list.length) { reqSlot.remove(); return; }
      reqSlot.replaceWith(el('section', { class: 'rowsec' }, el('h3', {}, 'Letzte Anfragen'), el('div', { class: 'scroller' }, list.slice(0, 20).map((x) => requestCard(x, idx)))));
    }).catch(() => reqSlot.remove());
    // 3. my watchlist
    await watch.load();
    if (my !== token) return;
    add(discoverRow('Deine Merkliste', watch.list, idx));
    // 4. still missing
    const wantedM = idx.movies.filter((m) => !m.hasFile).reverse().map((o) => requestItem('movie', o));
    const wantedS = idx.series.filter((s) => !seriesDone(s)).reverse().map((o) => requestItem('series', o));
    const wantedSlot = slot();
    if (!state.info.tmdb) {
      const w = discoverRow('Angefragt, noch nicht da', [...wantedM, ...wantedS].slice(0, 40), idx);
      if (w) wantedSlot.replaceWith(w); else wantedSlot.remove();
      add(el('div', { class: 'card hint' },
        el('b', {}, 'Vorschläge, Trends und Genres anzeigen'),
        el('p', { class: 'muted' }, 'Mit einem kostenlosen TMDB-Schlüssel zeigt diese Seite wie bei Seerr Vorschläge passend zu dem, was du schaust, dazu Trends, Neues, Kommendes und alle Genres. Suchen und Anfragen gehen auch ohne.'),
        state.role === 'admin' ? el('a', { class: 'btn small', href: '/admin#services' }, 'In der Verwaltung eintragen') : el('span', { class: 'muted small' }, 'Die Person, die den Server betreibt, kann ihn in der Verwaltung unter „Dienste“ eintragen.')));
      return;
    }
    // 5. suggestions based on what this profile watched last
    const seen = sortedProgress().filter((p) => p.pos > 300 || p.watched);
    const lastMovie = seen.map((p) => p.key.startsWith('movie:') && state.movies.find((m) => m.key === p.key)).find(Boolean);
    const lastSeries = seen.map((p) => p.seriesId && state.series.find((x) => x.id === p.seriesId)).find(Boolean);
    const sugg = [[lastMovie, 'movie'], [lastSeries, 'tv']].filter(([x]) => x?.raw?.tmdbId);
    const suggSlots = sugg.map(() => slot());
    // 6. trends and lists
    const slots = DISCOVER_ROWS.map(() => slot());
    wantedSlot.remove();
    const w = discoverRow('Angefragt, noch nicht da', [...wantedM, ...wantedS].slice(0, 40), idx);
    if (w) add(w);
    const genreBox = slot();
    sugg.forEach(([x, k], i) => {
      api(`/discover/similar/${k}/${x.raw.tmdbId}`).then((d) => {
        if (my !== token) return;
        const row2 = discoverRow(`Weil du „${x.title}“ geschaut hast`, d.results, idx);
        if (row2) suggSlots[i].replaceWith(row2); else suggSlots[i].remove();
      }).catch(() => suggSlots[i].remove());
    });
    DISCOVER_ROWS.forEach(([name, title], i) => {
      api(`/discover/${name}`).then((d) => {
        if (my !== token) return;
        const row2 = discoverRow(title, d.results.filter((r) => (r.kind === 'movie' ? state.info.radarr : state.info.sonarr)), idx);
        if (row2) slots[i].replaceWith(row2); else slots[i].remove();
      }).catch((err) => { if (i === 0 && my === token) slots[i].replaceWith(el('div', { class: 'empty bad' }, err.message)); else slots[i].remove(); });
    });
    api('/discover/genres').then((g) => {
      if (my !== token) return;
      const chips = (kind, list) => list.map((x) => el('a', { class: 'pill', href: `#/entdecken?g=${kind}:${x.id}&n=${encodeURIComponent(x.name)}` }, x.name));
      genreBox.replaceWith(el('section', { class: 'rowsec genres' },
        state.info.radarr ? el('div', {}, el('h3', {}, 'Film-Genres'), el('div', { class: 'pills' }, chips('movie', g.movie))) : null,
        state.info.sonarr ? el('div', {}, el('h3', {}, 'Serien-Genres'), el('div', { class: 'pills' }, chips('tv', g.tv))) : null));
    }).catch(() => genreBox.remove());
  }
  drawResults(q);
}

function requestItem(kind, o) {
  const app = kind === 'movie' ? 'radarr' : 'sonarr';
  const poster = o.remotePoster || (o.images || []).find((i) => i.coverType === 'poster')?.remoteUrl;
  const fan = (o.images || []).find((i) => i.coverType === 'fanart')?.remoteUrl;
  const available = kind === 'movie' ? !!o.hasFile : seriesDone(o);
  return {
    kind, raw: o, title: o.title, year: o.year, overview: o.overview || '', added: (o.id || 0) > 0, available, tmdbId: o.tmdbId, tvdbId: o.tvdbId,
    poster: o.id > 0 ? `/${app}/MediaCover/${o.id}/poster-500.jpg` : remote(poster),
    backdrop: o.id > 0 && fan ? `/${app}/MediaCover/${o.id}/fanart.jpg` : remote(fan),
    rating: rating(o.ratings), genres: (o.genres || []).map((g) => GENRES[g] || g), runtime: o.runtime, network: o.network || o.studio || '',
  };
}

// A title from TMDB lists has no Radarr/Sonarr data yet: look it up there first.
async function resolveRequest(r) {
  if (r.raw) return r;
  if (r.kind === 'movie') {
    const list = await api(`/radarr/api/v3/movie/lookup?term=${encodeURIComponent(`tmdb:${r.tmdbId}`)}`);
    if (!list[0]) throw new Error('Radarr kennt diesen Film nicht.');
    return { ...r, ...requestItem('movie', list[0]), poster: r.poster || requestItem('movie', list[0]).poster, backdrop: r.backdrop };
  }
  const tvdbId = r.tvdbId || (await api(`/discover/tv/${r.tmdbId}/tvdb`)).tvdbId;
  if (!tvdbId) throw new Error('Für diese Serie gibt es keinen TVDB-Eintrag, Sonarr kann sie nicht laden.');
  const list = await api(`/sonarr/api/v3/series/lookup?term=${encodeURIComponent(`tvdb:${tvdbId}`)}`);
  if (!list[0]) throw new Error('Sonarr kennt diese Serie nicht.');
  return { ...r, ...requestItem('series', list[0]), poster: r.poster, backdrop: r.backdrop };
}

async function openRequest(r) {
  const idx = await libraryIndex();
  const st = libStatus(idx, r.kind, r);
  if (st.state === 'da') {
    const inLib = (r.kind === 'movie' ? state.movies : state.series).find((x) => x.id === st.hit.id);
    if (inLib) { location.hash = href(inLib); return; }
  }
  requestSheet(r, st);
}

function requestSheet(r, st = { state: '' }) {
  const m = $('modal');
  m.textContent = '';
  document.body.style.overflow = 'hidden';
  const status = el('div', { class: 'status' });
  const known = st.state || (r.added ? (r.available ? 'da' : 'angefragt') : '');
  const btn = el('button', { class: 'btn primary', disabled: !!known },
    known === 'da' ? '✓ In deiner Bibliothek' : known === 'angefragt' ? '… Bereits angefragt' : '+ Anfragen');
  const metaLine = el('div', { class: 'meta big' },
    r.year ? el('span', {}, String(r.year)) : null,
    el('span', { class: 'chip' }, r.kind === 'movie' ? 'Film' : 'Serie'),
    r.runtime ? el('span', {}, fmtMin(r.runtime)) : null,
    r.rating ? el('span', {}, `★ ${Number(r.rating).toFixed(1)}`) : null,
    r.genres?.length ? el('span', {}, r.genres.slice(0, 3).join(' · ')) : null);
  btn.addEventListener('click', async () => {
    btn.disabled = true; btn.textContent = 'Wird angefragt …';
    try {
      const full = await resolveRequest(r);
      const idx = await libraryIndex();
      if (libStatus(idx, full.kind, full).state) { btn.textContent = '… Bereits angefragt'; return; }
      await addRequest(full);
      api('/api/requests', { method: 'POST', body: { kind: full.kind, title: full.title, year: full.year, tmdbId: full.tmdbId, tvdbId: full.tvdbId, poster: r.poster || full.poster } }).catch(() => {});
      libraryIndex(true);
      btn.textContent = '✓ Angefragt';
      status.className = 'status good';
      status.textContent = state.info.sab ? 'Läuft. Sobald der Download startet, siehst du ihn unter Downloads.' : 'Läuft. Sobald es da ist, erscheint es in deiner Bibliothek.';
    } catch (err) { btn.disabled = false; btn.textContent = '+ Anfragen'; status.className = 'status bad'; status.textContent = err.message; }
  });
  m.append(el('div', { class: 'sheet reqsheet' },
    el('button', { class: 'close', onclick: closeModal, 'aria-label': 'Schließen' }, '✕'),
    el('div', { class: 'cover', style: bg(r.backdrop) }),
    el('div', { class: 'body reqbody' },
      el('div', { class: 'reqposter', style: bg(r.poster) }),
      el('div', { style: { flex: '1', minWidth: '0' } },
        el('h2', {}, r.title), metaLine,
        el('p', { class: 'reqtext' }, r.overview || 'Keine Beschreibung vorhanden.'),
        el('div', { class: 'actions' }, btn, known === 'da' ? null : watchButton(r)), status))));
  show('modal');
  btn.focus();
  // Lists from TMDB, the watchlist and the request log carry little text: fill it in from Radarr/Sonarr.
  if (!r.raw && !r.overview) {
    resolveRequest(r).then((full) => {
      if (!m.contains(btn)) return;
      m.querySelector('.reqtext').textContent = full.overview || 'Keine Beschreibung vorhanden.';
      if (!r.poster && full.poster) m.querySelector('.reqposter').style.backgroundImage = `url("${full.poster}")`;
    }).catch(() => {});
  }
}

async function addRequest(r) {
  const app = r.kind === 'movie' ? 'radarr' : 'sonarr';
  const [profiles, roots] = await Promise.all([api(`/${app}/api/v3/qualityprofile`), api(`/${app}/api/v3/rootfolder`)]);
  if (!profiles[0]) throw new Error(`In ${r.kind === 'movie' ? 'Radarr' : 'Sonarr'} fehlt ein Qualitätsprofil.`);
  if (!roots[0]) throw new Error(`In ${r.kind === 'movie' ? 'Radarr' : 'Sonarr'} ist noch kein Medienordner (Root Folder) eingerichtet.`);
  const body = { ...r.raw, qualityProfileId: profiles[0].id, rootFolderPath: roots[0].path, monitored: true };
  if (r.kind === 'movie') Object.assign(body, { minimumAvailability: 'released', addOptions: { searchForMovie: true } });
  else Object.assign(body, { seasonFolder: true, addOptions: { monitor: 'all', searchForMissingEpisodes: true } });
  await api(`/${app}/api/v3/${r.kind === 'movie' ? 'movie' : 'series'}`, { method: 'POST', body });
}

// ---------------------------------------------------------------- downloads (SABnzbd)

let dlTimer = null;
async function renderDownloads() {
  await loadLibrary();
  const v = view();
  v.textContent = '';
  const page = el('div', { class: 'page' }, el('h2', {}, 'Downloads'));
  v.append(page);
  if (!state.info.sab) { page.append(el('div', { class: 'empty' }, 'SABnzbd ist nicht eingerichtet.')); return; }
  const box = el('div');
  page.append(box);
  const sab = (q) => api(`/sab/api?output=json&${q}`);
  const draw = async () => {
    if (!box.isConnected) { clearInterval(dlTimer); return; }
    try {
      const [{ queue }, { history }] = await Promise.all([sab('mode=queue'), sab('mode=history&limit=15')]);
      box.textContent = '';
      const paused = queue.paused;
      box.append(el('div', { class: 'stat' },
        el('div', {}, el('b', {}, `${(Number(queue.kbpersec || 0) / 1024).toFixed(1)} MB/s`), el('span', { class: 'muted' }, 'Tempo')),
        el('div', {}, el('b', {}, queue.timeleft || '–'), el('span', { class: 'muted' }, 'Restzeit')),
        el('div', {}, el('b', {}, `${Math.round(Number(queue.mbleft || 0) / 1024 * 10) / 10} GB`), el('span', { class: 'muted' }, 'Offen')),
        el('button', { class: 'btn', onclick: async () => { await sab(`mode=${paused ? 'resume' : 'pause'}`); draw(); } }, paused ? '▶ Alle fortsetzen' : '❚❚ Alle pausieren')));
      box.append(el('h3', {}, 'Warteschlange'));
      if (!queue.slots.length) box.append(el('div', { class: 'empty' }, 'Nichts in der Warteschlange.'));
      queue.slots.forEach((s) => {
        const p = s.status === 'Paused';
        box.append(el('div', { class: 'dl' },
          el('div', {}, el('b', {}, s.filename.replace(/[._]/g, ' ')), el('div', { class: 'muted', style: { fontSize: '13px' } }, `${s.percentage}% · ${s.status} · ${s.timeleft} · ${Math.round(s.mb - s.mbleft)} / ${Math.round(s.mb)} MB`)),
          el('button', { class: 'btn small', onclick: async () => { await sab(`mode=queue&name=${p ? 'resume' : 'pause'}&value=${encodeURIComponent(s.nzo_id)}`); draw(); } }, p ? '▶' : '❚❚'),
          el('div', { class: 'prog' }, el('i', { style: { width: `${s.percentage}%` } }))));
      });
      box.append(el('h3', { style: { marginTop: '26px' } }, 'Verlauf'));
      history.slots.forEach((h) => box.append(el('div', { class: 'dl' },
        el('div', {}, el('b', {}, h.name.replace(/[._]/g, ' ')), el('div', { class: h.status === 'Failed' ? 'bad' : 'muted', style: { fontSize: '13px' } },
          h.status === 'Failed' ? `Fehlgeschlagen: ${h.fail_message}` : `${h.status} · ${h.size}`)), el('span'))));
    } catch (err) { box.textContent = ''; box.append(el('div', { class: 'empty bad' }, err.message)); }
  };
  await draw();
  clearInterval(dlTimer);
  dlTimer = setInterval(draw, 3000);
}

async function badge() {
  if (!state.info?.sab) return;
  try {
    const { queue } = await api('/sab/api?output=json&mode=queue&limit=1');
    const n = Number(queue.noofslots_total ?? queue.slots.length);
    $('dlBadge').textContent = n; show('dlBadge', n > 0);
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- routing

const NAV_OF = { film: 'filme', serie: 'serien', folge: 'serien', anfragen: 'entdecken' };
async function route() {
  if (P || whoIsWatching.open) return;
  closeModal();
  document.querySelector('.menu')?.remove();
  clearInterval(dlTimer);
  const [p, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(qs || '');
  const [section, arg] = p.split('/');
  const nav = NAV_OF[section] ?? section;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.r === nav));
  window.scrollTo(0, 0);
  const id = Number(arg) || 0;
  try {
    if (section === 'filme') await renderGrid('movie');
    else if (section === 'serien') await renderGrid('series');
    else if (section === 'film' && id) await renderMovie(id);
    else if (section === 'serie' && id) await renderSeries(id);
    else if (section === 'folge' && id) await renderEpisode(id);
    else if (section === 'entdecken' || section === 'anfragen') await renderRequests(params);
    else if (section === 'downloads') await renderDownloads();
    else if (section === 'suche') await renderSearch(params.get('q') || '');
    else await renderHome();
  } catch (err) {
    if (!QUIET.has(err.message)) { view().textContent = ''; view().append(el('div', { class: 'page' }, el('div', { class: 'empty bad' }, err.message))); }
  }
}

let booted = false;
async function boot() {
  show('login', false);
  const prof = await api('/api/profiles').catch((err) => { if (!QUIET.has(err.message)) throw err; return null; });
  if (!prof) return;
  if (prof.required) { whoIsWatching(); return; }
  show('app');
  if (!booted) {
    booted = true;
    window.addEventListener('hashchange', route);
    window.addEventListener('scroll', () => $('topbar').classList.toggle('solid', window.scrollY > 40));
    $('me').addEventListener('click', (e) => { e.stopPropagation(); profileMenu(); });
    let st;
    $('search').addEventListener('input', (e) => {
      clearTimeout(st);
      st = setTimeout(() => { const q = e.target.value.trim(); location.hash = q ? `#/suche?q=${encodeURIComponent(q)}` : '#/'; }, 300);
    });
    setInterval(badge, 15000);
  }
  await route();
  badge();
}

start().catch((err) => { document.body.textContent = `Fehler: ${err.message}`; });
