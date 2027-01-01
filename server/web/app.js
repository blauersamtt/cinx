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
// An icon followed by text, for buttons: el('button', {}, lbl('play', 'Abspielen')).
const lbl = (name, text) => [icon(name), text == null ? null : el('span', {}, text)];
const put = (parent, ...xs) => parent.append(...xs.flat().filter((x) => x != null && x !== false));
const bg = (url) => (url ? { backgroundImage: `url("${String(url).replace(/"/g, '%22')}")` } : {});
const remote = (url) => (url ? `/image?u=${encodeURIComponent(url)}` : null);
// Pictures from TMDB/TVmaze lists come as full https addresses; the page may only load its own, so they go through /image.
const pic = (url) => (url && url.startsWith('https://') ? remote(url) : url);

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'X-CINX': '1', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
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
  if (u) { b.append(avatar(u, 'mini'), el('span', { class: 'mename' }, u.name)); b.title = u.name; }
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
    el('div', { class: 'label' }, 'Darstellung'),
    el('div', { class: 'seg' }, [['light', 'sun', 'Hell'], ['dark', 'moon', 'Dunkel'], ['system', 'monitor', 'System']].map(([k, ic, t]) =>
      el('button', { class: (localStorage.getItem('cinx.theme') || 'system') === k ? 'on' : '', onclick: (e) => {
        e.stopPropagation(); setTheme(k);
        menu.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b === e.currentTarget));
      } }, icon(ic), t))),
    el('button', { onclick: (e) => {
      e.stopPropagation();
      localStorage.setItem(TRAILER_AUTO_KEY, trailerAuto() ? 'off' : 'on');
      if (!trailerAuto()) stopTrailers();
      e.currentTarget.replaceChildren(...lbl('video', `Trailer automatisch: ${trailerAuto() ? 'an' : 'aus'}`));
    } }, ...lbl('video', `Trailer automatisch: ${trailerAuto() ? 'an' : 'aus'}`)),
    state.info?.shared && state.info.profiles > 1 ? el('button', { onclick: () => { menu.remove(); whoIsWatching(); } }, ...lbl('users', 'Profil wechseln')) : null,
    state.info?.user?.canRequest && (state.info.radarr || state.info.sonarr) ? el('button', { onclick: () => { menu.remove(); refreshLibrary(); } }, ...lbl('refresh', refresh.running ? 'Wird erneuert …' : 'Mediathek erneuern')) : null,
    state.role === 'admin' ? el('a', { href: '/admin' }, ...lbl('settings', 'Server verwalten')) : null,
    el('button', { onclick: async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); } }, ...lbl('logout', 'Abmelden')));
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
  const [movies, series, imports] = await Promise.all([
    state.info.radarr ? api('/radarr/api/v3/movie').catch(() => []) : [],
    state.info.sonarr ? api('/sonarr/api/v3/series').catch(() => []) : [],
    // When did each series last get a new episode file? (Sonarr's import history, newest first.)
    state.info.sonarr ? api('/sonarr/api/v3/history?page=1&pageSize=500&sortKey=date&sortDirection=descending&eventType=3').catch(() => null) : null,
    progress.load(),
    watch.load(),
  ]);
  const lastImport = {};
  (imports?.records || []).forEach((r) => { if (r.seriesId && !lastImport[r.seriesId]) lastImport[r.seriesId] = r.date; });
  state.movies = movies.filter((m) => m.hasFile).map(movieItem);
  state.series = series.filter((s) => (s.statistics?.episodeFileCount || 0) > 0).map(seriesItem);
  // "Neu": the newest downloaded episode counts, not the air date (that also moves for episodes that are missing).
  state.series.forEach((x) => { x.added = lastImport[x.id] || x.raw?.added || x.added; });
  state.loaded = true;
  topbarUser();
  CINX.onInfo.forEach((f) => { try { f(state.info); } catch (err) { console.error(err); } });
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

/** How many episodes of a series this profile has watched (from the progress list). */
function seenEpisodes(seriesId) {
  let n = 0;
  for (const [k, v] of Object.entries(progress.data || {})) if (v.watched && k.startsWith('episode:') && Number(v.seriesId) === Number(seriesId)) n++;
  return n;
}
function tile(item, { wide = false, sub = null, onclick, kindtag = false } = {}) {
  const p = progress.get(item.key);
  const img = wide ? (item.thumb || item.backdrop || item.poster) : item.poster;
  const box = el('div', { class: 'img', style: bg(img) });
  if (!img) box.append(el('div', { class: 'fallback' }, item.title));
  const bar = progressBar(item.key);
  if (bar) box.append(bar);
  if (p && p.watched && item.kind !== 'series') box.append(el('div', { class: 'check', title: 'Gesehen' }, icon('check')));
  // Series: a check when every episode was watched, "3/10" while on the way.
  if (item.kind === 'series' && item.raw) {
    const total = item.raw.statistics?.episodeFileCount || 0;
    const seen = seenEpisodes(item.id);
    if (total > 0 && seen >= total) box.append(el('div', { class: 'check', title: 'Alle Folgen gesehen' }, icon('check')));
    else if (seen > 0) box.append(el('div', { class: 'seencount', title: `${seen} von ${total} Folgen gesehen` }, total ? `${seen}/${total}` : String(seen)));
  }
  if (kindtag) box.append(el('span', { class: `kindtag ${item.kind}` }, item.kind === 'movie' ? 'FILM' : 'SERIE'));
  return el('button', { class: `tile${wide ? ' wide' : ''}`, onclick: onclick || (() => { location.hash = href(item); }), title: item.title },
    box, el('div', { class: 't' }, item.title), sub ? el('div', { class: 's' }, sub) : null);
}

// Row headings are plain text: icons in front of every heading made the pages look busy.
function rowTitle(title) {
  return [title];
}
function row(title, items, opts = {}) {
  if (!items.length) return null;
  return el('section', { class: 'rowsec' }, el('h3', {}, ...rowTitle(title)), el('div', { class: 'scroller' }, items.map((i) => tile(i, opts.map ? opts.map(i) : opts))));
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
    item.rating ? el('span', { class: 'rate' }, icon('star'), item.rating.toFixed(1)) : null,
    item.genres?.length ? el('span', {}, item.genres.slice(0, 3).join(' · ')) : null);
}

// ---------------------------------------------------------------- "Mediathek erneuern"
// The server lets Radarr/Sonarr look through their folders again; this shows how far it is and what it found.

const refresh = { running: false };
function refreshButton() {
  if (!state.info?.user?.canRequest || (!state.info.radarr && !state.info.sonarr)) return null;
  const b = el('button', { class: 'btn small refreshbtn', title: 'Ordner neu einlesen und neue Filme und Serien finden', onclick: () => refreshLibrary() });
  paintRefresh(b);
  return b;
}
function paintRefresh(b) {
  b.disabled = refresh.running;
  b.classList.toggle('busy', refresh.running);
  b.replaceChildren(...lbl('refresh', refresh.running ? 'Wird erneuert …' : 'Mediathek erneuern'));
}
const paintAllRefresh = () => document.querySelectorAll('.refreshbtn').forEach(paintRefresh);

async function refreshLibrary() {
  if (refresh.running) return;
  refresh.running = true;
  paintAllRefresh();
  try {
    let s = await api('/api/library/refresh', { method: 'POST' });
    toast('Mediathek wird erneuert. Du kannst weiter stöbern.');
    while (s.running) {
      await new Promise((ok) => setTimeout(ok, 2000));
      s = await api('/api/library/refresh');
    }
    if (s.error) throw new Error(s.error);
    refresh.running = false;
    await reloadLibrary();
    const n = [s.added?.movies ? `${s.added.movies} ${s.added.movies === 1 ? 'neuer Film' : 'neue Filme'}` : '',
      s.added?.episodes ? `${s.added.episodes} ${s.added.episodes === 1 ? 'neue Folge' : 'neue Folgen'}` : ''].filter(Boolean).join(' und ');
    if (s.folders.length && !P) foldersSheet(s, n);
    else toast(n ? `${n} gefunden` : 'Alles aktuell, nichts Neues gefunden');
  } catch (err) { if (!QUIET.has(err.message)) toast(err.message); }
  refresh.running = false;
  paintAllRefresh();
}
/** Fresh lists everywhere; the page is redrawn only where the library itself is shown. */
async function reloadLibrary() {
  episodeCache.clear(); libIndex = null;
  await loadLibrary(true);
  if (/^#?\/?(filme|serien)?$/.test(location.hash) && !P && $('modal').classList.contains('hidden')) await route();
}

/** Folders on the disk that Radarr/Sonarr do not know yet: tick and take over. */
function foldersSheet(s, found) {
  const m = $('modal');
  m.textContent = '';
  document.body.style.overflow = 'hidden';
  const status = el('div', { class: 'status' });
  const picks = new Map();
  const rows = s.folders.map((f) => {
    const box = el('input', { type: 'checkbox', checked: f.sure, disabled: !f.title });
    picks.set(f.key, box);
    return el('label', { class: `foldrow${f.title ? '' : ' off'}` }, box,
      el('span', { class: 'foldpic', style: bg(remote(f.poster)) }, f.poster ? null : icon(f.kind === 'movie' ? 'film' : 'tv')),
      el('span', { class: 'foldtext' }, el('b', {}, f.title ? `${f.title}${f.year ? ` (${f.year})` : ''}` : 'Nicht erkannt'),
        el('span', { class: 'muted small' }, `${f.kind === 'movie' ? 'Film' : 'Serie'} · Ordner „${f.name}“`),
        f.title && !f.sure ? el('span', { class: 'small foldwarn' }, 'Bitte prüfen, der Name passt nicht genau.') : null));
  });
  const btn = el('button', { class: 'btn primary' });
  const paint = () => { const n = [...picks.values()].filter((x) => x.checked).length; btn.disabled = !n; btn.replaceChildren(...lbl('plus', n === 1 ? '1 Titel übernehmen' : `${n} Titel übernehmen`)); };
  picks.forEach((x) => x.addEventListener('change', paint));
  paint();
  btn.addEventListener('click', async () => {
    btn.disabled = true; btn.textContent = 'Wird übernommen …';
    try {
      const r = await api('/api/library/adopt', { method: 'POST', body: { keys: [...picks].filter(([, x]) => x.checked).map(([k]) => k) } });
      if (r.failed.length) { status.className = 'status bad'; status.textContent = r.failed.map((x) => `${x.title}: ${x.error}`).join(' · '); }
      if (r.done) {
        toast(`${r.done} Titel übernommen, gleich in der Mediathek zu sehen.`);
        if (!r.failed.length) closeModal();
        // Radarr/Sonarr read the files of a new title in the background.
        setTimeout(() => reloadLibrary().catch(() => {}), 8000);
      }
    } catch (err) { status.className = 'status bad'; status.textContent = err.message; }
    paint();
  });
  m.append(el('div', { class: 'sheet foldsheet' },
    el('button', { class: 'close', onclick: closeModal, 'aria-label': 'Schliessen' }, icon('x')),
    el('div', { class: 'body' },
      el('h2', {}, 'Neue Ordner gefunden'),
      el('p', { class: 'muted' }, `${found ? `${found} sofort übernommen. ` : ''}Diese Ordner liegen auf deinem Server, fehlen aber noch in der Mediathek. Welche möchtest du aufnehmen?`),
      el('div', { class: 'foldlist' }, rows), status,
      el('div', { class: 'actions' }, btn, el('button', { class: 'btn', onclick: closeModal }, 'Später')))));
  show('modal');
  btn.focus();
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
      state.role === 'admin' ? el('a', { href: '/admin' }, 'Zur Einrichtung') : null), el('div', { style: { textAlign: 'center' } }, refreshButton())));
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
    .forEach(([g]) => v.append(row(g, shuffle(all.filter((x) => x.genres.includes(g))).slice(0, 20), { kindtag: true })));
  v.append(row('Zufällig für dich', shuffle(all).slice(0, 20), { kindtag: true }));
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

/** A wide picture behind a header: the whole picture on the right, fading into a blurred copy that fills the rest. */
function artwork(url) {
  return url ? [el('div', { class: 'artfill', style: bg(url) }), el('div', { class: 'art', style: bg(url) })] : [];
}
function heroBlock(item) {
  const p = progress.get(item.key);
  return el('section', { class: 'hero' }, artwork(item.backdrop),
    el('div', { class: 'info' },
      item.logo ? el('img', { class: 'logoimg', src: item.logo, alt: item.title, onerror: (e) => e.target.replaceWith(el('h1', {}, item.title)) }) : el('h1', {}, item.title),
      meta(item),
      localText(el('p', {}, item.overview), item),
      el('div', { class: 'actions' },
        el('button', { class: 'btn primary', onclick: () => (item.kind === 'series' ? playSeries(item) : play(item)) },
          lbl('play', p && !p.watched && p.pos > 60 ? 'Fortsetzen' : 'Abspielen')),
        el('a', { class: 'btn glass', href: href(item) }, lbl('info', 'Mehr Infos')))));
}

/** Seen state of a title for the filter: unseen, started or seen (series count their episodes). */
function seenState(item) {
  if (item.kind === 'series') {
    const total = item.raw?.statistics?.episodeFileCount || 0;
    const n = seenEpisodes(item.id);
    if (total > 0 && n >= total) return 'seen';
    const started = Object.values(progress.data || {}).some((v) => Number(v.seriesId) === Number(item.id) && !v.watched && v.pos > 60);
    return n > 0 || started ? 'started' : 'unseen';
  }
  const p = progress.get(item.key);
  return p?.watched ? 'seen' : p && p.pos > 60 ? 'started' : 'unseen';
}

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monthOf = (iso) => { const d = new Date(String(iso || '').slice(0, 10)); return Number.isNaN(d.getTime()) ? 'Früher' : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
const sortTitle = (t) => String(t || '').trim().replace(/^(der|die|das|the|a|an|ein|eine)\s+/i, '');

/** All movies or series: sorting with headings (month added, year, letter), filters for seen state and genre. */
async function renderGrid(kind) {
  await loadLibrary();
  const list = kind === 'movie' ? state.movies : state.series;
  const v = view();
  v.textContent = '';
  const genreCount = {};
  list.forEach((x) => x.genres.forEach((g) => { genreCount[g] = (genreCount[g] || 0) + 1; }));
  const genres = Object.keys(genreCount).sort((a, b) => genreCount[b] - genreCount[a] || a.localeCompare(b, 'de'));
  const saved = JSON.parse(sessionStorage.getItem(`hk.lib.${kind}`) || '{}');
  let sort = saved.sort || 'added';
  let seen = saved.seen || 'all';
  let genre = saved.genre || '';
  const SORTS = [['added', 'Neu hinzugefügt', 'calendar'], ['year', 'Erscheinungsjahr', 'clock'], ['title', 'A–Z', 'list'], ['rating', 'Bewertung', 'star']];
  const SEEN = [['all', 'Alle'], ['unseen', 'Ungesehen'], ['started', 'Angefangen'], ['seen', 'Gesehen']];
  const tabs = el('div', { class: 'segtabs', role: 'tablist', 'aria-label': 'Gesehen' });
  const sortSel = el('select', { 'aria-label': 'Sortieren', 'data-icon': 'sort', onchange: (e) => { sort = e.target.value; draw(); } },
    SORTS.map(([k, label]) => el('option', { value: k, selected: sort === k }, label)));
  const genreSel = el('select', { 'aria-label': 'Genre', 'data-icon': 'filter', onchange: (e) => { genre = e.target.value; draw(); } },
    el('option', { value: '' }, 'Alle Genres'), genres.map((g) => el('option', { value: g, selected: genre === g }, g)));
  const count = el('span', { class: 'libcount' });
  const body = el('div', { class: 'libgroups' });
  const groupsOf = (items) => {
    const by = (keyFn) => { const m = new Map(); items.forEach((x) => { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return [...m]; };
    if (sort === 'added') return by((x) => monthOf(x.added));
    if (sort === 'year') return by((x) => (x.year ? String(x.year) : 'Ohne Jahr'));
    if (sort === 'title') return by((x) => { const c = sortTitle(x.title).charAt(0).toUpperCase(); return /\p{L}/u.test(c) ? c : '#'; });
    return [[null, items]];
  };
  const sorters = {
    added: byAdded,
    year: (a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'de'),
    title: (a, b) => sortTitle(a.title).localeCompare(sortTitle(b.title), 'de'),
    rating: (a, b) => (b.rating || 0) - (a.rating || 0),
  };
  const draw = () => {
    sessionStorage.setItem(`hk.lib.${kind}`, JSON.stringify({ sort, seen, genre }));
    tabs.replaceChildren(...SEEN.map(([k, label]) => el('button', { class: `segtab${seen === k ? ' on' : ''}`, role: 'tab', 'aria-selected': String(seen === k),
      onclick: () => { seen = k; draw(); } }, label)));
    const shown = list.filter((x) => (!genre || x.genres.includes(genre)) && (seen === 'all' || seenState(x) === seen)).sort(sorters[sort]);
    count.textContent = shown.length === list.length ? String(list.length) : `${shown.length} von ${list.length}`;
    body.replaceChildren(...(shown.length ? groupsOf(shown).map(([head, items]) => el('section', { class: 'libgroup' },
      head ? el('h3', { class: 'grouphead' }, el('span', {}, head), el('span', { class: 'n' }, String(items.length))) : null,
      el('div', { class: 'grid' }, ...items.map((x) => tile(x, { sub: x.year ? String(x.year) : null })))))
      : [el('p', { class: 'muted', style: { padding: '24px 0' } }, 'Nichts gefunden. Probier einen anderen Filter.')]));
  };
  draw();
  v.append(el('div', { class: 'page lib' }, el('div', { class: 'libhead' }, el('h1', {}, kind === 'movie' ? 'Filme' : 'Serien'), count, refreshButton()),
    el('div', { class: 'libbar' }, tabs, el('div', { class: 'libbar-r' }, genreSel, sortSel)), body));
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

// Descriptions in the language of this browser. Radarr/Sonarr often only have English ones; the server knows the rest
// (it reads the browser's language from the request). Until the answer is there, or if there is none, the original stays.
const textCache = new Map();
function fetchText(path) {
  if (!textCache.has(path)) textCache.set(path, api(`/text/${path}`).catch(() => { textCache.delete(path); return null; }));
  return textCache.get(path);
}
function localText(p, item) {
  fetchText(`${item.kind}/${item.id}`).then((t) => { if (t?.overview) { p.textContent = t.overview; p.lang = t.lang; if (t.source === 'Wikipedia') p.title = 'Text: Wikipedia, CC BY-SA'; } });
  return p;
}
function overviewBlock(text, path) {
  if (!text && !path) return null;
  const p = el('p', {}, text);
  const box = el('div', { class: 'overview clamp' }, p);
  const more = el('button', { class: 'linkbtn hidden', onclick: () => { box.classList.toggle('clamp'); more.textContent = box.classList.contains('clamp') ? 'Mehr' : 'Weniger'; } }, 'Mehr');
  box.append(more);
  const measure = () => requestAnimationFrame(() => more.classList.toggle('hidden', box.classList.contains('clamp') && p.scrollHeight <= p.clientHeight + 4));
  measure();
  if (path) {
    fetchText(path).then((t) => {
      if (!t?.overview) return;
      p.textContent = t.overview;
      p.lang = t.lang;
      if (t.source === 'Wikipedia') box.append(el('div', { class: 'muted small' }, 'Text: Wikipedia, CC BY-SA'));
      measure();
    });
  }
  return box;
}

function castSection(m) {
  const people = [
    ...(m.crew || []),
    ...(m.cast || []).map((c) => ({ ...c, role: c.voice ? `${c.role} (Stimme)` : c.role })),
  ];
  if (!people.length) return null;
  return el('section', { class: 'dsec' }, el('h3', {}, ...rowTitle('Besetzung & Crew')),
    el('div', { class: 'cast' }, people.slice(0, 50).map((c) => el(c.id ? 'a' : 'div', { class: 'person', ...(c.id ? { href: personHref(c.id) } : {}) },
      el('div', { class: 'photo', style: bg(remote(c.photo)) }, c.photo ? null : initial(c.name)),
      el('b', {}, c.name), el('span', { class: 'muted' }, c.role || ''), c.guest ? el('span', { class: 'guest' }, 'Gast') : null))),
    m.source ? el('div', { class: 'muted small', style: { marginTop: '6px' } }, `Daten: ${m.source}`) : null);
}

const personHref = (id) => `#/person/${id.replace(':', '/')}`;
/** Profile of an actor or a director: life, what the library has with them, and what could be requested. */
async function renderPerson(src, id) {
  await loadLibrary();
  const h = location.hash;
  const v = view();
  v.textContent = '';
  v.append(el('div', { class: 'page' }, el('div', { class: 'empty' }, 'Lädt …')));
  const [p, idx] = await Promise.all([api(`/person/${src}/${id}`), state.info.user?.canRequest ? libraryIndex().catch(() => null) : null]);
  if (location.hash !== h) return;
  const birth = p.birthday?.length === 10 ? new Date(p.birthday) : null;
  const end = p.deathday?.length === 10 ? new Date(p.deathday) : p.deathday ? null : new Date();
  const years = birth && end ? end.getFullYear() - birth.getFullYear() - (end.getMonth() * 100 + end.getDate() < birth.getMonth() * 100 + birth.getDate() ? 1 : 0) : 0;
  const day = (d) => (d?.length === 10 ? fmtDate(d) : d || '');
  const bio = overviewBlock(p.bio);
  if (bio && p.source?.includes('Wikipedia')) bio.append(el('div', { class: 'muted small' }, 'Text: Wikipedia, CC BY-SA'));
  const lib = p.library.map((x) => ({ x, item: (x.kind === 'movie' ? state.movies : state.series).find((i) => i.id === x.id) })).filter((o) => o.item);
  const roles = new Map(lib.map((o) => [o.item.key, o.x.role]));
  const row = (title, tiles) => (tiles.length ? el('section', { class: 'dsec' }, el('h3', {}, title), el('div', { class: 'scroller flush' }, tiles)) : null);
  const withRole = (r) => { const t = discoverTile(r, idx); const sub = t.querySelector('.s'); if (sub && r.role) sub.textContent = [r.year, r.role].filter(Boolean).join(' · '); return t; };
  v.textContent = '';
  put(v, el('div', { class: 'detail persondetail' },
    el('div', { class: 'dhead' },
      el('div', { class: 'dposter', style: bg(remote(p.photo)) }, p.photo ? null : el('span', { class: 'initial' }, initial(p.name))),
      el('div', { class: 'dinfo' }, el('h1', {}, p.name), bio || el('p', { class: 'muted' }, 'Zu dieser Person gibt es noch keine Beschreibung.'),
        facts([['Geboren', [day(p.birthday), years && !p.deathday ? `${years} Jahre` : ''].filter(Boolean).join(' · ')], ['Geburtsort', p.place],
          ['Gestorben', p.deathday ? [day(p.deathday), years ? `${years} Jahre` : ''].filter(Boolean).join(' · ') : ''], ['Daten', p.source]]))),
    row('In deiner Mediathek', lib.map((o) => tile(o.item, { sub: roles.get(o.item.key) || String(o.item.year || '') }))),
    idx ? row('Vorschläge zum Anfragen', p.more.map(withRole)) : null,
    lib.length || (idx && p.more.length) ? null : el('div', { class: 'dsec muted' }, 'Keine weiteren Titel gefunden.')));
}

function detailShell(item, { poster, wide = false, backdrop }) {
  const posterBox = el('div', { class: 'dposter', style: bg(poster) });
  const bar = progressBar(item.key);
  if (bar) posterBox.append(bar);
  if (item.playable && item.kind !== 'series') posterBox.append(el('button', { class: 'bigplay', 'aria-label': 'Abspielen', onclick: () => play(item) }, icon('play')));
  const info = el('div', { class: 'dinfo' });
  const root = el('div', { class: 'detail' },
    el('div', { class: 'backdrop' }, artwork(backdrop)),
    el('div', { class: `dhead${wide ? ' wide' : ''}` }, posterBox, info));
  return { root, info };
}

function playButtons(item, choice) {
  const p = progress.get(item.key);
  const resume = p && !p.watched && p.pos > 60;
  const wrap = el('div', { class: 'actions' });
  wrap.append(el('button', { class: 'btn primary', onclick: () => play(item, { ...choice }) }, resume ? lbl('play', `Fortsetzen ab ${fmtTime(p.pos)}`) : lbl('play', 'Abspielen')));
  if (resume) wrap.append(el('button', { class: 'btn', onclick: () => play(item, { ...choice, from: 0 }) }, lbl('restart', 'Von vorne')));
  wrap.append(el('button', { class: `btn${p?.watched ? ' on' : ''}`, onclick: async () => { await progress.toggleWatched(item); route(); } },
    p?.watched ? lbl('check', 'Gesehen') : lbl('eye', 'Als gesehen markieren')));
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

// ---- Trailers: YouTube (no-cookie) behind the detail header, plus a "Trailer" button with a big player ----
const TRAILER_AUTO_KEY = 'cinx.trailerAuto';
const trailerAuto = () => localStorage.getItem(TRAILER_AUTO_KEY) !== 'off';
const trailerCache = new Map();
function fetchTrailer(kind, id, season) {
  const k = `${kind}/${id}/${season || 0}`;
  if (!trailerCache.has(k)) {
    const p = api(`/trailer/${kind}/${id}${season ? `?season=${season}` : ''}`).then((r) => r.trailer).catch(() => null);
    trailerCache.set(k, p);
  }
  return trailerCache.get(k);
}
function ytSrc(key, bgMode) {
  const q = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', iv_load_policy: '3', modestbranding: '1', enablejsapi: '1', origin: location.origin });
  if (bgMode) { q.set('mute', '1'); q.set('controls', '0'); q.set('loop', '1'); q.set('playlist', key); q.set('disablekb', '1'); }
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?${q}`;
}
const ytFrame = (key, bgMode) => el('iframe', { src: ytSrc(key, bgMode), title: 'Trailer', allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
  allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin', frameborder: '0' });
const ytCmd = (frame, func) => frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), '*');
function stopTrailers() { document.querySelectorAll('.trailerbg').forEach((t) => t.remove()); }

function openTrailer(t) {
  stopTrailers();
  const m = $('modal');
  m.textContent = '';
  m.append(el('div', { class: 'sheet trailersheet' },
    el('button', { class: 'close', onclick: closeModal, 'aria-label': 'Schließen' }, icon('x')),
    el('div', { class: 'trailerbox' }, ytFrame(t.key, false)),
    el('div', { class: 'trailercap' }, icon('video'), el('span', {}, t.name || 'Trailer'), t.lang ? el('span', { class: 'chip' }, t.lang.toUpperCase()) : null)));
  document.body.style.overflow = 'hidden';
  show('modal');
}

// Puts the trailer behind the header (muted, after a short pause) and a Trailer button into `actions`.
function trailerHero(root, actions, kind, id, season) {
  const token = Symbol('trailer');
  root._trailer = token;
  stopTrailers();
  actions.querySelector('.trailerbtn')?.remove();
  root.querySelector('.trailerctl')?.remove();
  fetchTrailer(kind, id, season).then((t) => {
    if (!t || root._trailer !== token || !root.isConnected) return;
    actions.append(el('button', { class: 'btn trailerbtn', onclick: () => openTrailer(t) }, lbl('video', season ? `Trailer Staffel ${season}` : 'Trailer')));
    if (!trailerAuto() || matchMedia('(prefers-reduced-motion: reduce)').matches || innerWidth < 700) return;
    setTimeout(() => {
      if (root._trailer !== token || !root.isConnected || !$('player').classList.contains('hidden')) return;
      const backdrop = root.querySelector('.backdrop');
      if (!backdrop) return;
      const frame = ytFrame(t.key, true);
      const wrap = el('div', { class: 'trailerbg' }, frame);
      frame.addEventListener('load', () => setTimeout(() => wrap.classList.add('on'), 1200));
      backdrop.append(wrap);
      let muted = true;
      const muteBtn = el('button', { class: 'iconbtn round', 'aria-label': 'Ton an', onclick: () => {
        muted = !muted;
        ytCmd(frame, muted ? 'mute' : 'unMute');
        muteBtn.replaceChildren(icon(muted ? 'volumeOff' : 'volume'));
        muteBtn.setAttribute('aria-label', muted ? 'Ton an' : 'Ton aus');
      } }, icon('volumeOff'));
      const stopBtn = el('button', { class: 'iconbtn round', 'aria-label': 'Trailer stoppen', onclick: () => { wrap.remove(); ctl.remove(); } }, icon('x'));
      const ctl = el('div', { class: 'trailerctl' }, muteBtn, stopBtn);
      root.append(ctl);
      const obs = new MutationObserver(() => { if (!wrap.isConnected) { ctl.remove(); obs.disconnect(); } });
      obs.observe(backdrop, { childList: true });
    }, 2500);
  });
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
    overviewBlock(item.overview, `movie/${id}`),
    metaBox,
    facts([['Video', picks.video], ['Ton', picks.audio], ['Untertitel', picks.subs], ['Datei', item.tech?.size]]));
  const v = view();
  v.textContent = '';
  v.append(root);
  trailerHero(root, actions, 'movie', id);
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
      lbl('play', `${np && np.pos > 60 && !np.watched ? 'Fortsetzen' : 'Abspielen'} ${SxE(next)}`)));
  }
  const avail = eps.filter((e) => e.playable && e.season > 0);
  const allWatched = avail.length > 0 && avail.every((e) => progress.get(e.key)?.watched);
  actions.append(el('button', { class: `btn${allWatched ? ' on' : ''}`, onclick: async () => {
    await Promise.all(avail.map((e) => progress.set(e, 0, (e.runtime || 0) * 60, !allWatched)));
    route();
  } }, allWatched ? lbl('check', 'Alles gesehen') : lbl('eye', 'Alles als gesehen markieren')));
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
    overviewBlock(item.overview, `series/${id}`),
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
    const rows = eps.filter((e) => e.season === season).map((e) => [e, episodeRow(e)]);
    rows.forEach(([, r]) => list.append(r));
    fetchText(`season/${id}/${season}`).then((t) => rows.forEach(([e, r]) => {
      const x = t?.episodes?.[e.episode];
      if (x?.title) r.querySelector('b').textContent = `${e.episode}. ${x.title}`;
      if (x?.overview) r.querySelector('.eptext p').textContent = x.overview;
    }));
    trailerHero(root, actions, 'series', id, season > 0 ? season : 0);
  };
  draw();
  root.append(el('section', { class: 'dsec' }, el('h3', {}, ...rowTitle('Folgen')), tabs, list));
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
  if (ep?.watched) thumb.append(el('div', { class: 'check' }, icon('check')));
  if (e.playable) thumb.append(el('span', { class: 'playico', 'aria-hidden': 'true' }, icon('play')));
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
    overviewBlock(item.overview, `episode/${id}`),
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

// iPhone/iPad: Safari plays HLS itself (with real seeking and AirPlay), but not the piped MP4 stream.
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const hlsId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function toggleFullscreen(root, video) {
  if (document.fullscreenElement) return document.exitFullscreen();
  if (root.requestFullscreen) return root.requestFullscreen().catch(() => video.webkitEnterFullscreen?.());
  video.webkitEnterFullscreen?.(); // iPhone: only the video itself can go full screen
}

async function play(item, opts = {}) {
  closeModal();
  stopTrailers();
  if (P) closePlayer(false);
  const kindPath = item.kind === 'movie' ? 'movie' : 'episode';
  const root = $('player');
  root.textContent = '';
  show('player');
  const video = el('video', { autoplay: true, playsinline: true, 'x-webkit-airplay': 'allow' });
  const spinner = el('div', { class: 'spinner' }, el('div', { class: 'spin' }));
  const title = el('div', { class: 'title' }, el('b', {}, item.kind === 'episode' ? item.seriesTitle : item.title),
    item.kind === 'episode' ? el('span', { class: 'muted' }, `  ${SxE(item)} · ${item.title}`) : null);
  const seek = el('input', { class: 'seek', type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Position' });
  const time = el('span', { class: 'time' }, '0:00');
  const playBtn = el('button', { class: 'iconbtn', 'aria-label': 'Pause' }, icon('pause'));
  const audioSel = el('select', { class: 'hidden', 'aria-label': 'Tonspur', 'data-icon': 'volume' });
  const subSel = el('select', { class: 'hidden', 'aria-label': 'Untertitel', 'data-icon': 'subtitles' });
  const modeLabel = el('span', { class: 'mode' });
  // Volume (remembered). iPhone/iPad only allow the hardware buttons, so there it is just mute.
  const muteBtn = el('button', { class: 'iconbtn', 'aria-label': 'Ton aus', title: 'Ton aus/an (M)' }, icon('volume'));
  const volSlider = el('input', { class: 'vol', type: 'range', min: 0, max: 100, step: 5, 'aria-label': 'Lautstärke', title: 'Lautstärke (↑/↓)' });
  const volBox = el('div', { class: 'volbox' }, muteBtn, IOS ? null : volSlider);
  const ui = el('div', { class: 'ui' },
    el('div', { class: 'top' },
      el('button', { class: 'iconbtn', onclick: () => closePlayer(), 'aria-label': 'Zurück' }, '←'),
      title, modeLabel,
      el('button', { class: 'iconbtn', 'aria-label': 'Auf TV abspielen', title: 'Auf TV abspielen', onclick: (e) => {
        e.stopPropagation();
        castMenu(e.currentTarget, () => ({
          kind: item.kind === 'movie' ? 'movie' : 'episode', key: item.key || `${item.kind === 'movie' ? 'movie' : 'episode'}:${item.id}`,
          title: item.kind === 'episode' ? `${item.seriesTitle} · ${SxE(item)} ${item.title}` : item.title,
          pos: P ? P.pos() : 0, audio: P ? P.audio : null, subId: P?.sub || null,
          ...(() => { try { return { audioLang: info?.audio?.[P.audio]?.language || '', subLang: info?.subtitles?.find((x) => x.id === P.sub)?.language || '' }; } catch { return {}; } })(),
        }), () => closePlayer());
      } }, icon('tv'))),
    el('div', { class: 'bottom' }, seek,
      el('div', { class: 'ctrl' },
        playBtn,
        el('button', { class: 'iconbtn', onclick: () => closePlayer(), 'aria-label': 'Beenden', title: 'Beenden' }, icon('stop')),
        el('button', { class: 'iconbtn', onclick: () => P.seekTo(P.pos() - 10), 'aria-label': '10 Sekunden zurück' }, icon('back15')),
        el('button', { class: 'iconbtn', onclick: () => P.seekTo(P.pos() + 10), 'aria-label': '10 Sekunden vor' }, icon('fwd15')),
        time, volBox, audioSel, subSel,
        el('button', { class: 'iconbtn', onclick: () => toggleFullscreen(root, video), 'aria-label': 'Vollbild' }, icon('monitor')))));
  root.append(video, spinner, ui);

  const me = { item, video, base: 0, direct: false, hls: null, duration: 0, audio: 0, sub: opts.sub || null, lastSave: 0, ended: false };
  P = me;
  me.pos = () => (me.direct || me.hls ? video.currentTime : me.base + video.currentTime);
  me.dropHls = () => { if (me.hls) fetch(`/hls/${me.hls.id}`, { method: 'DELETE', headers: { 'X-CINX': '1' } }).catch(() => {}); me.hls = null; };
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
    if (IOS) {
      // One HLS session per sound track; within it Safari seeks on its own.
      if (me.hls && me.hls.audio === me.audio) { video.currentTime = t; return; }
      me.dropHls();
      me.hls = { id: hlsId(), audio: me.audio };
      video.src = `/hls/${kindPath}/${item.id}/${me.hls.id}/main.m3u8?audio=${me.audio}`;
      me.setSubs();
      video.addEventListener('loadedmetadata', () => { if (t) video.currentTime = t; }, { once: true });
      video.play().catch(() => {});
      return;
    }
    // A passed-through picture starts at the keyframe before t: ask where, so clock and subtitles match it.
    const want = Math.max(0, Math.floor(t));
    const n = (me.loads = (me.loads || 0) + 1);
    api(`/webstream/${kindPath}/${item.id}/start?t=${want}`).then((r) => r.t, () => want).then((start) => {
      if (P !== me || n !== me.loads) return;
      me.base = Number.isFinite(start) ? start : want;
      video.src = `/webstream/${kindPath}/${item.id}?t=${me.base}&audio=${me.audio}`;
      me.setSubs();
      video.play().catch(() => {});
    });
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
  video.addEventListener('playing', () => { spinner.classList.add('hidden'); playBtn.replaceChildren(icon('pause')); });
  video.addEventListener('seeked', () => { if (video.paused) spinner.classList.add('hidden'); });
  video.addEventListener('pause', () => { playBtn.replaceChildren(icon('play')); if (P === me) me.save(true); });
  video.addEventListener('timeupdate', () => {
    if (P !== me) return;
    const pos = me.pos();
    if (!seek.dragging) seek.value = me.duration ? Math.round((pos / me.duration) * 1000) : 0;
    time.textContent = `${fmtTime(pos)} / ${fmtTime(me.duration)}`;
    me.save(false);
    if (!me.direct && !me.hls && me.duration && pos >= me.duration - 0.5) video.dispatchEvent(new Event('ended'));
  });
  video.addEventListener('ended', () => { if (P === me && !me.ended) { me.ended = true; finished(); } });

  me.showVol = () => {
    const v = video.muted ? 0 : Math.round(video.volume * 100);
    volSlider.value = String(v);
    volSlider.style.setProperty('--v', `${v}%`);
    muteBtn.replaceChildren(icon(v ? 'volume' : 'volumeOff'));
    muteBtn.setAttribute('aria-label', v ? 'Ton aus' : 'Ton an');
  };
  me.setVolume = (v) => {
    v = Math.min(100, Math.max(0, Math.round(v)));
    video.volume = v / 100;
    video.muted = v === 0;
    if (v) localStorage.setItem('cinx.volume', String(v));
    me.showVol();
  };
  me.toggleMute = () => {
    if (video.muted || video.volume === 0) me.setVolume(Number(localStorage.getItem('cinx.volume')) || 100);
    else { video.muted = true; me.showVol(); }
  };
  // Every film starts with sound: muting only holds for this film, and a remembered volume is at least 20 %.
  localStorage.removeItem('cinx.muted');
  video.volume = Math.min(1, Math.max(20, Number(localStorage.getItem('cinx.volume')) || 100) / 100);
  video.muted = false;
  me.showVol();
  video.addEventListener('volumechange', () => { if (P === me) me.showVol(); });
  muteBtn.addEventListener('click', () => me.toggleMute());
  volSlider.addEventListener('input', () => me.setVolume(Number(volSlider.value)));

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

// ---------------------------------------------------------------- "Auf TV abspielen"
// The title goes to a CINX TV that is open right now; the TV plays it on its own and this page stops,
// so the browser is free again. payload() returns {kind, key, title, pos, audio?, audioLang?, subId?, subLang?}.
async function castMenu(anchor, payload, onSent) {
  document.querySelector('.castpop')?.remove();
  const pop = el('div', { class: 'castpop', role: 'menu' }, el('div', { class: 'castpop-head' }, icon('tv'), el('b', {}, 'Auf TV abspielen')));
  const list = el('div', { class: 'castpop-list' }, el('div', { class: 'muted' }, 'Suche Fernseher …'));
  pop.append(list);
  const r = anchor.getBoundingClientRect();
  pop.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  if (r.top > innerHeight / 2) pop.style.bottom = `${innerHeight - r.top + 8}px`; else pop.style.top = `${r.bottom + 8}px`;
  document.body.append(pop);
  const close = () => { pop.remove(); document.removeEventListener('click', outside, true); };
  const outside = (e) => { if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('click', outside, true), 0);
  let targets = [];
  try { targets = await api('/api/cast/targets'); } catch (err) { list.replaceChildren(el('div', { class: 'muted' }, err.message)); return; }
  if (!targets.length) {
    list.replaceChildren(el('div', { class: 'muted' }, 'Kein CINX-Fernseher gefunden. Öffne CINX auf dem TV, dann erscheint er hier.'));
    return;
  }
  list.replaceChildren(...targets.map((t) => el('button', { class: 'castpop-item', onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const res = await api('/api/cast/send', { method: 'POST', body: { target: t.id, ...payload() } });
      close();
      toast(`Läuft jetzt auf ${res.target || t.name}`);
      onSent();
    } catch (err) { b.disabled = false; toast(err.message); }
  } }, icon('tv'), el('span', {}, t.name))));
  list.querySelector('button')?.focus();
}

function closePlayer(reroute = true) {
  if (!P) return;
  P.save(true);
  P.dropHls?.();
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
    else if (e.key === 'ArrowUp' && P.setVolume) { e.preventDefault(); P.setVolume((P.video.muted ? 0 : P.video.volume * 100) + 10); }
    else if (e.key === 'ArrowDown' && P.setVolume) { e.preventDefault(); P.setVolume((P.video.muted ? 0 : P.video.volume * 100) - 10); }
    else if (e.key === 'm' && P.toggleMute) P.toggleMute();
    else if (e.key === 'f') ($('player').requestFullscreen?.());
    else return;
    P.wake();
  } else if (e.key === 'Escape' && !$('modal').classList.contains('hidden')) closeModal();
  else if (e.key === 'Escape') document.querySelector('.menu')?.remove();
});
window.addEventListener('beforeunload', () => P?.save(true));

// ---------------------------------------------------------------- Entdecken & Anfragen (like Seerr, via Radarr / Sonarr, trends via TMDB)

// Without a TMDB key (free sources on the server).
const FREE_DISCOVER_ROWS = [
  ['trending', 'Gerade angesagt'], ['movie-popular', 'Beliebte Filme (IMDb)'], ['tv-airing', 'Serien mit neuen Folgen'], ['movie-top', 'IMDb Top 250'],
];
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
  const t = tile({ key: '', title: r.title, poster: pic(r.poster) }, { sub: r.year ? String(r.year) : null, onclick: () => openRequest(r) });
  const box = t.querySelector('.img');
  box.append(el('span', { class: `kindtag ${r.kind}` }, r.kind === 'movie' ? 'FILM' : 'SERIE'));
  if (st.state) box.append(el('div', { class: `check${st.state === 'da' ? '' : ' wait'}`, title: st.state === 'da' ? 'In deiner Bibliothek' : 'Angefragt' }, icon(st.state === 'da' ? 'check' : 'clock')));
  else if (watch.has(r)) box.append(el('div', { class: 'check wl', title: 'Auf deiner Merkliste' }, icon('bookmark')));
  return t;
}
function discoverRow(title, list, idx, more) {
  if (!list.length) return null;
  return el('section', { class: 'rowsec' }, el('h3', {}, ...rowTitle(title), more ? el('a', { class: 'more', href: more }, 'Alle', icon('chevron')) : null),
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
  const b = el('button', { class: `btn${watch.has(r) ? ' on' : ''}` }, watch.has(r) ? lbl('bookmark', 'Auf der Merkliste') : lbl('bookmark', 'Merkliste'));
  b.addEventListener('click', async () => {
    const on = await watch.toggle(r).catch((err) => { toast(err.message); return watch.has(r); });
    b.className = `btn${on ? ' on' : ''}`; b.replaceChildren(...lbl('bookmark', on ? 'Auf der Merkliste' : 'Merkliste'));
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
      if (movies.length) results.append(el('section', { class: 'rowsec' }, el('h3', {}, ...rowTitle('Filme')), el('div', { class: 'scroller' }, tiles(movies))));
      if (series.length) results.append(el('section', { class: 'rowsec' }, el('h3', {}, ...rowTitle('Serien')), el('div', { class: 'scroller' }, tiles(series))));
      if (!movies.length && !series.length) results.append(el('div', { class: 'empty' }, `Nichts gefunden für „${query}“. Versuch den Originaltitel.`));
      return;
    }
    results.textContent = '';
    const add = (node) => { if (node) results.append(node); return node; };
    const slot = () => add(el('div'));
    // 1. recently added to the library
    const recent = [...state.movies, ...state.series].sort(byAdded).slice(0, 20);
    if (recent.length) add(el('section', { class: 'rowsec' }, el('h3', {}, ...rowTitle('Kürzlich hinzugefügt')),
      el('div', { class: 'scroller' }, recent.map((x) => { const t2 = tile(x, { sub: x.year ? String(x.year) : null }); t2.querySelector('.img').append(el('span', { class: `kindtag ${x.kind}` }, x.kind === 'movie' ? 'FILM' : 'SERIE')); return t2; }))));
    // 2. latest requests (everyone)
    const reqSlot = slot();
    api('/api/requests').then((list) => {
      if (my !== token || !list.length) { reqSlot.remove(); return; }
      reqSlot.replaceWith(el('section', { class: 'rowsec' }, el('h3', {}, ...rowTitle('Letzte Anfragen')), el('div', { class: 'scroller' }, list.slice(0, 20).map((x) => requestCard(x, idx)))));
    }).catch(() => reqSlot.remove());
    // 3. my watchlist
    await watch.load();
    if (my !== token) return;
    add(discoverRow('Deine Merkliste', watch.list, idx));
    // 4. still missing
    const wantedM = idx.movies.filter((m) => !m.hasFile).reverse().map((o) => requestItem('movie', o));
    const wantedS = idx.series.filter((s) => !seriesDone(s)).reverse().map((o) => requestItem('series', o));
    const wantedSlot = slot();
    // Without a TMDB key the server fills fewer lists from free sources (Radarr's metadata, TVmaze).
    const free = !state.info.tmdb;
    // 5. suggestions based on what this profile watched last
    const seen = sortedProgress().filter((p) => p.pos > 300 || p.watched);
    const lastMovie = seen.map((p) => p.key.startsWith('movie:') && state.movies.find((m) => m.key === p.key)).find(Boolean);
    const lastSeries = free ? null : seen.map((p) => p.seriesId && state.series.find((x) => x.id === p.seriesId)).find(Boolean);
    const sugg = [[lastMovie, 'movie'], [lastSeries, 'tv']].filter(([x]) => x?.raw?.tmdbId);
    const suggSlots = sugg.map(() => slot());
    const recoSlot = free && state.info.radarr ? slot() : null;
    // 6. trends and lists
    const rows = free ? FREE_DISCOVER_ROWS : DISCOVER_ROWS;
    const slots = rows.map(() => slot());
    wantedSlot.remove();
    const w = discoverRow('Angefragt, noch nicht da', [...wantedM, ...wantedS].slice(0, 40), idx);
    if (w) add(w);
    const genreBox = free ? null : slot();
    sugg.forEach(([x, k], i) => {
      api(`/discover/similar/${k}/${x.raw.tmdbId}`).then((d) => {
        if (my !== token) return;
        const row2 = discoverRow(`Weil du „${x.title}“ geschaut hast`, d.results, idx);
        if (row2) suggSlots[i].replaceWith(row2); else suggSlots[i].remove();
      }).catch(() => suggSlots[i].remove());
    });
    if (recoSlot) {
      api('/discover/radarr-empfehlungen').then((d) => {
        if (my !== token) return;
        const row2 = discoverRow('Passt zu deinen Filmen', d.results, idx);
        if (row2) recoSlot.replaceWith(row2); else recoSlot.remove();
      }).catch(() => recoSlot.remove());
    }
    rows.forEach(([name, title], i) => {
      api(`/discover/${name}`).then((d) => {
        if (my !== token) return;
        const row2 = discoverRow(title, d.results.filter((r) => (r.kind === 'movie' ? state.info.radarr : state.info.sonarr)), idx);
        if (row2) slots[i].replaceWith(row2); else slots[i].remove();
      }).catch((err) => { if (i === 0 && my === token) slots[i].replaceWith(el('div', { class: 'empty bad' }, err.message)); else slots[i].remove(); });
    });
    if (free) {
      add(el('div', { class: 'card hint' },
        el('b', {}, 'Noch mehr Vorschläge mit TMDB'),
        el('p', { class: 'muted' }, 'Diese Listen kommen ohne Anmeldung von IMDb (über Radarr) und TVmaze. Mit einem kostenlosen TMDB-Schlüssel kommen Trends für Serien, Neues und Kommendes, alle Genres und Vorschläge zu Serien dazu.'),
        state.role === 'admin' ? el('a', { class: 'btn small', href: '/admin#services' }, 'In der Verwaltung eintragen') : null));
      return;
    }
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

// Titles from Entdecken, search, Merkliste and the request log get a full page like library titles.
const titleCache = new Map();
const titleHref = (r) => (r.kind === 'movie' ? (r.tmdbId ? `#/titel/movie/${r.tmdbId}` : '')
  : r.tmdbId ? `#/titel/tv/${r.tmdbId}` : r.tvdbId ? `#/titel/tvdb/${r.tvdbId}` : '');

async function openRequest(r) {
  const idx = await libraryIndex();
  const st = libStatus(idx, r.kind, r);
  if (st.state === 'da') {
    const inLib = (r.kind === 'movie' ? state.movies : state.series).find((x) => x.id === st.hit.id);
    if (inLib) { location.hash = href(inLib); return; }
  }
  const h = titleHref(r);
  if (!h) { requestSheet(r, st); return; }
  titleCache.set(h, r);
  location.hash = h;
}

function requestButton(r, known, status) {
  const btn = el('button', { class: 'btn primary', disabled: !!known },
    known === 'da' ? lbl('check', 'In deiner Bibliothek') : known === 'angefragt' ? lbl('clock', 'Bereits angefragt') : lbl('plus', 'Anfragen'));
  btn.addEventListener('click', () => askRequest(r, () => {
    btn.disabled = true;
    btn.replaceChildren(...lbl('check', 'Angefragt'));
    status.className = 'status good';
    status.textContent = state.info.sab ? 'Läuft. Sobald der Download startet, siehst du ihn unter Downloads.' : 'Läuft. Sobald es da ist, erscheint es in deiner Bibliothek.';
  }));
  return btn;
}

/**
 * Asks how to request a title: quality profile, folder and (series) which seasons. `onDone` runs after Radarr/Sonarr
 * accepted it. Opens over the page as its own dialog.
 */
async function askRequest(r, onDone) {
  const app = r.kind === 'movie' ? 'Radarr' : 'Sonarr';
  const dlg = el('dialog', { class: 'dlg reqdlg', 'aria-label': `${r.title} anfragen` });
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  const body = el('div', { class: 'reqdlg-body' }, el('div', { class: 'empty small' }, 'Lädt …'));
  dlg.append(el('div', { class: 'reqdlg-head', style: bg(pic(r.backdrop)) },
    el('div', {}, el('span', { class: 'muted small' }, r.kind === 'movie' ? 'Film anfragen' : 'Serie anfragen'), el('h2', {}, `${r.title}${r.year ? ` (${r.year})` : ''}`)),
    el('button', { class: 'close', onclick: close, 'aria-label': 'Schliessen' }, icon('x'))), body);
  document.body.append(dlg);
  dlg.showModal();

  let full; let o;
  try { [full, o] = await Promise.all([resolveRequest(r), api(`/api/request-options/${r.kind}`)]); } catch (err) {
    body.replaceChildren(el('p', { class: 'bad' }, err.message), el('div', { class: 'actions' }, el('button', { class: 'btn', onclick: close }, 'Schliessen')));
    return;
  }
  const status = el('div', { class: 'status' });
  const quality = el('select', { id: 'rqQuality', 'aria-label': 'Qualitätsprofil' }, o.profiles.map((p) => el('option', { value: p.id, selected: p.id === o.default.profile }, `${p.name}${p.id === o.default.profile ? ' (Standard)' : ''}`)));
  const folder = el('select', { id: 'rqFolder', 'aria-label': 'Ordner' }, o.roots.map((x) => el('option', { value: x.path, selected: x.path === o.default.root }, `${x.path}${x.free ? ` · ${fmtBytes(x.free)} frei` : ''}`)));
  const std = el('input', { type: 'checkbox' });

  // Series: all seasons, or just some.
  const seasons = r.kind === 'series' ? (full.raw.seasons || []).filter((x) => x.seasonNumber > 0).sort((a, b) => a.seasonNumber - b.seasonNumber) : [];
  const chosen = new Set(seasons.map((x) => x.seasonNumber));
  const chips = el('div', { class: 'pills seasonpick', role: 'group', 'aria-label': 'Staffeln' });
  const go = el('button', { class: 'btn primary' }, lbl('plus', 'Anfragen'));
  const drawSeasons = () => {
    const all = chosen.size === seasons.length;
    chips.replaceChildren(
      el('button', { type: 'button', class: `pill${all ? ' on' : ''}`, 'aria-pressed': String(all), onclick: () => { if (all) chosen.clear(); else seasons.forEach((x) => chosen.add(x.seasonNumber)); drawSeasons(); } }, 'Alle'),
      ...seasons.map(({ seasonNumber: n }) => el('button', { type: 'button', class: `pill${!all && chosen.has(n) ? ' on' : ''}`, 'aria-pressed': String(chosen.has(n)), 'aria-label': `Staffel ${n}`,
        // From "Alle", the first tap picks just that season.
        onclick: () => { if (all && seasons.length > 1) { chosen.clear(); chosen.add(n); } else if (chosen.has(n)) chosen.delete(n); else chosen.add(n); drawSeasons(); } }, String(n))));
    go.disabled = seasons.length > 0 && !chosen.size;
  };
  if (seasons.length) drawSeasons();

  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Wird angefragt …';
    try {
      const idx = await libraryIndex(true);
      if (libStatus(idx, full.kind, full).state) throw new Error(`${full.title} ist schon angefragt.`);
      const profile = Number(quality.value); const root = folder.value;
      await addRequest(full, { profile, root, seasons: seasons.length && chosen.size < seasons.length ? chosen : null });
      if (std.checked) await api(`/api/request-options/${r.kind}`, { method: 'POST', body: { profile, root } }).catch((err) => toast(err.message));
      api('/api/requests', { method: 'POST', body: { kind: full.kind, title: full.title, year: full.year, tmdbId: full.tmdbId, tvdbId: full.tvdbId, poster: r.poster || full.poster } }).catch(() => {});
      libraryIndex(true);
      close();
      onDone();
    } catch (err) { go.disabled = false; go.replaceChildren(...lbl('plus', 'Anfragen')); status.className = 'status bad'; status.textContent = err.message; }
  });

  body.replaceChildren(
    el('label', { for: 'rqQuality' }, 'Qualitätsprofil'), quality,
    ...(o.roots.length > 1 ? [el('label', { for: 'rqFolder' }, 'Ordner'), folder] : []),
    ...(seasons.length > 1 ? [el('div', { class: 'reqlabel' }, 'Staffeln'), chips] : []),
    ...(o.canSetDefault ? [el('label', { class: 'stdcheck' }, std, 'Diese Auswahl als Standard für alle merken')] : []),
    el('p', { class: 'muted small' }, `${app} sucht sofort danach.`),
    status,
    el('div', { class: 'actions' }, go, el('button', { class: 'btn', onclick: close }, 'Abbrechen')));
  go.focus();
}

const textPath = (r) => (r.tmdbId ? `tmdb-${r.kind === 'movie' ? 'movie' : 'tv'}/${r.tmdbId}` : `tvdb/${r.tvdbId}`);
async function renderTitle(kind, id) {
  await loadLibrary();
  const h = `#/titel/${kind}/${id}`;
  const seed = titleCache.get(h) || (kind === 'movie' ? { kind: 'movie', tmdbId: id } : kind === 'tv' ? { kind: 'series', tmdbId: id } : { kind: 'series', tvdbId: id });
  const v = view();
  if (!seed.title) { v.textContent = ''; v.append(el('div', { class: 'page' }, el('div', { class: 'empty' }, 'Lädt …'))); }
  const [r, idx] = await Promise.all([resolveRequest(seed), libraryIndex()]);
  if (location.hash.split('?')[0] !== h) return;
  const st = libStatus(idx, r.kind, r);
  if (st.state === 'da') {
    const inLib = (r.kind === 'movie' ? state.movies : state.series).find((x) => x.id === st.hit.id);
    if (inLib) { location.replace(href(inLib)); return; }
  }
  const o = r.raw || {};
  const poster = pic(seed.poster || r.poster);
  const backdrop = pic(seed.backdrop || r.backdrop);
  const { root, info } = detailShell({ key: '' }, { poster, backdrop });
  const known = st.state || (r.added ? (r.available ? 'da' : 'angefragt') : '');
  const status = el('div', { class: 'status' });
  const actions = el('div', { class: 'actions' }, requestButton(r, known, status), known === 'da' ? null : watchButton(r));
  const seasons = (o.seasons || []).filter((x) => x.seasonNumber > 0).length;
  const released = o.digitalRelease || o.physicalRelease || o.inCinemas || o.firstAired;
  put(info,
    el('div', { class: 'dkicker' }, el('span', { class: `kindtag static ${r.kind}` }, r.kind === 'movie' ? 'FILM' : 'SERIE'),
      known === 'angefragt' ? el('span', { class: 'chip' }, 'Angefragt, noch nicht da') : el('span', { class: 'muted small' }, 'Nicht in deiner Bibliothek')),
    el('h1', {}, r.title),
    o.originalTitle && o.originalTitle !== o.title ? el('div', { class: 'dsub' }, o.originalTitle) : null,
    el('div', { class: 'meta big' },
      r.year ? el('span', {}, String(r.year)) : null,
      o.certification ? el('span', { class: 'age' }, age(o.certification)) : null,
      r.runtime ? el('span', {}, fmtMin(r.runtime)) : null,
      seasons ? el('span', {}, seasons === 1 ? '1 Staffel' : `${seasons} Staffeln`) : null),
    scoreRow(scores(o.ratings)),
    actions, status,
    overviewBlock(r.overview || seed.overview || 'Keine Beschreibung vorhanden.', textPath(r)),
    facts([['Genre', r.genres?.join(', ')], [r.kind === 'movie' ? 'Studio' : 'Sender', r.network],
      ['Erscheint', released && new Date(released) > new Date() ? fmtDate(released) : ''],
      ['Erschienen', released && new Date(released) <= new Date() ? fmtDate(released) : ''],
      ['Status', { ended: 'Beendet', continuing: 'Läuft noch', upcoming: 'Angekündigt', released: '', announced: 'Angekündigt', inCinemas: 'Im Kino' }[o.status] || '']]));
  v.textContent = '';
  v.append(root);
  // Trailer in the browser's language, else an English one (the server asks TMDB, Radarr's trailer id and YouTube).
  const tKind = r.kind === 'movie' ? 'movie' : 'tv';
  const tId = r.tmdbId || `tvdb${r.tvdbId || 0}`;
  const tKey = `tmdb-${tKind}/${tId}/0`;
  if (!trailerCache.has(tKey)) {
    const q = new URLSearchParams({ kind: r.kind, q: o.title || r.title || '', year: r.year || '', tmdb: r.tmdbId || '', yt: o.youTubeTrailerId || '' });
    trailerCache.set(tKey, api(`/trailer/search?${q}`).then((x) => x.trailer).catch(() => null));
  }
  trailerHero(root, actions, `tmdb-${tKind}`, tId);
  if (r.tmdbId && (state.info.tmdb || r.kind === 'movie')) {
    const slot = el('div');
    root.append(slot);
    api(`/discover/similar/${tKind}/${r.tmdbId}`).then((d) => {
      if (!slot.isConnected) return;
      const list = d.results.filter((x) => (x.kind === 'movie' ? state.info.radarr : state.info.sonarr)).slice(0, 18);
      const sec = list.length ? el('section', { class: 'dsec' }, el('h3', {}, 'Mehr wie dieses'), el('div', { class: 'scroller flush' }, list.map((x) => discoverTile(x, idx)))) : null;
      if (sec) slot.replaceWith(sec); else slot.remove();
    }).catch(() => slot.remove());
  }
}

function requestSheet(r, st = { state: '' }) {
  const m = $('modal');
  m.textContent = '';
  document.body.style.overflow = 'hidden';
  const status = el('div', { class: 'status' });
  const known = st.state || (r.added ? (r.available ? 'da' : 'angefragt') : '');
  const btn = requestButton(r, known, status);
  const metaLine = el('div', { class: 'meta big' },
    r.year ? el('span', {}, String(r.year)) : null,
    el('span', { class: 'chip' }, r.kind === 'movie' ? 'Film' : 'Serie'),
    r.runtime ? el('span', {}, fmtMin(r.runtime)) : null,
    r.rating ? el('span', { class: 'rate' }, icon('star'), Number(r.rating).toFixed(1)) : null,
    r.genres?.length ? el('span', {}, r.genres.slice(0, 3).join(' · ')) : null);
  m.append(el('div', { class: 'sheet reqsheet' },
    el('button', { class: 'close', onclick: closeModal, 'aria-label': 'Schließen' }, icon('x')),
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
  if (r.raw) {
    fetchText(textPath(r)).then((t) => { if (t?.overview && m.contains(btn)) m.querySelector('.reqtext').textContent = t.overview; });
  } else if (!r.overview) {
    Promise.all([resolveRequest(r), fetchText(textPath(r))]).then(([full, t]) => {
      if (!m.contains(btn)) return;
      m.querySelector('.reqtext').textContent = t?.overview || full.overview || 'Keine Beschreibung vorhanden.';
      if (!r.poster && full.poster) m.querySelector('.reqposter').style.backgroundImage = `url("${full.poster}")`;
    }).catch(() => {});
  }
}

async function addRequest(r, { profile, root, seasons = null }) {
  const app = r.kind === 'movie' ? 'radarr' : 'sonarr';
  const body = { ...r.raw, qualityProfileId: profile, rootFolderPath: root, monitored: true };
  if (r.kind === 'movie') Object.assign(body, { minimumAvailability: 'released', addOptions: { searchForMovie: true } });
  else if (seasons) {
    // Without "monitor" Sonarr follows the seasons in the list.
    Object.assign(body, { seasonFolder: true, seasons: (r.raw.seasons || []).map((x) => ({ ...x, monitored: seasons.has(x.seasonNumber) })), addOptions: { searchForMissingEpisodes: true } });
  } else Object.assign(body, { seasonFolder: true, addOptions: { monitor: 'all', searchForMissingEpisodes: true } });
  await api(`/${app}/api/v3/${r.kind === 'movie' ? 'movie' : 'series'}`, { method: 'POST', body });
}

// ---------------------------------------------------------------- downloads (SABnzbd)

let dlTimer = null;
// ---------------------------------------------------------------- downloads
// SABnzbd knows the bytes, Radarr/Sonarr know what the download IS. Joined by the download id,
// every entry shows poster, title and episode instead of a release name.

/** "The.Odyssey.2026.German.DL.EAC3.1080p.BluRay.x265-WARDOGS" -> { title: "The Odyssey", year: 2026, tags: ["1080p", "BluRay", "x265"] } */
function parseRelease(name) {
  const clean = String(name || '').replace(/\.(nzb|mkv|mp4)$/i, '').replace(/^FILLED-/i, '').replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();
  const cut = clean.search(/\b(19\d{2}|20\d{2})\b|\bS\d{1,2}(E\d{1,3})?\b|\b(German|English|DL|AC3|DTS|720p|1080p|2160p|WEB|BluRay|COMPLETE)\b/i);
  const title = (cut > 0 ? clean.slice(0, cut) : clean).replace(/[-\s]+$/, '').trim();
  const year = Number((/\b(19\d{2}|20\d{2})\b/.exec(clean) || [])[1]) || null;
  const se = /\bS(\d{1,2})(?:E(\d{1,3}))?\b/i.exec(clean);
  const tags = ['2160p', '1080p', '720p', 'BluRay', 'Remux', 'WEB', 'HDR', 'DV', 'x265', 'HEVC', 'x264', 'Atmos', 'DTS', 'EAC3', 'AC3', 'German', 'DL']
    .filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(clean)).slice(0, 5);
  return { title: title || clean, year, season: se ? Number(se[1]) : null, episode: se && se[2] ? Number(se[2]) : null, tags, raw: clean };
}

const FAIL_DE = [
  [/unpack|unable to find .*\.rar|crc/i, 'Entpacken fehlgeschlagen – das Archiv ist unvollständig.'],
  [/repair|par2|not enough repair blocks/i, 'Reparatur nicht möglich – zu viele Teile fehlen.'],
  [/password|encrypted/i, 'Das Archiv ist mit einem Passwort geschützt.'],
  [/duplicate/i, 'Doppelter Download, übersprungen.'],
  [/disk|space/i, 'Kein Speicherplatz frei.'],
  [/cannot be completed|not-complete/i, 'Beim Anbieter nicht mehr vollständig vorhanden.'],
  [/aborted|abort/i, 'Abgebrochen.'],
  [/out of retention|articles? (were|are) missing|missing articles/i, 'Beim Anbieter nicht mehr vollständig vorhanden.'],
];
const failText = (m) => (FAIL_DE.find(([re]) => re.test(m || '')) || [null, m || 'Fehlgeschlagen'])[1];
const STATE_DE = {
  Downloading: ['Lädt', 'download'], Fetching: ['Lädt', 'download'], Grabbing: ['Wird geholt', 'download'], Queued: ['Wartet', 'clock'], Paused: ['Pausiert', 'pause'],
  Propagating: ['Wartet', 'clock'], Checking: ['Prüft', 'refresh'], Verifying: ['Prüft', 'refresh'], Repairing: ['Repariert', 'refresh'],
  Extracting: ['Entpackt', 'layers'], Moving: ['Verschiebt', 'layers'], Running: ['Nachbearbeitung', 'refresh'],
};
const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.round((b || 0) / 1e3)} KB`);
function dayLabel(ts) {
  const d = new Date(ts); const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return diff <= 0 ? 'Heute' : diff === 1 ? 'Gestern' : diff < 7 ? d.toLocaleDateString('de-CH', { weekday: 'long' }) : d.toLocaleDateString('de-CH', { day: 'numeric', month: 'long' });
}

async function renderDownloads() {
  await loadLibrary();
  const v = view();
  v.textContent = '';
  const page = el('div', { class: 'page downloads' });
  v.append(page);
  const head = el('div', { class: 'libhead' }, el('h1', {}, 'Downloads'));
  page.append(head);
  if (!state.info.sab) { page.append(el('div', { class: 'empty' }, icon('download'), 'SABnzbd ist nicht eingerichtet.')); return; }
  const sab = (q) => api(`/sab/api?output=json&${q}`);
  let filter = 'alle';
  let limit = 40;
  const now = el('section', { class: 'dlnow' });
  const tabs = el('div', { class: 'segtabs', role: 'tablist', 'aria-label': 'Downloads filtern' });
  const box = el('div', { class: 'dlhist' });
  page.append(now, el('div', { class: 'libbar dlbar' }, tabs), box);

  // What each download id belongs to (Radarr/Sonarr queue + recent grabs). Refreshed every 30 s.
  const media = new Map();
  let mediaAt = 0;
  // Titles in the library have their poster on the server; only unknown ones need the address on the web.
  const poster = (x, svc) => (x?.id ? `/${svc}/MediaCover/${x.id}/poster-500.jpg` : remote((x?.images || []).find((i) => i.coverType === 'poster')?.remoteUrl));
  const remember = (r, kind) => {
    if (!r.downloadId) return;
    const m = r.movie; const sr = r.series; const ep = r.episode;
    const old = media.get(String(r.downloadId).toLowerCase());
    media.set(String(r.downloadId).toLowerCase(), {
      kind, title: m?.title || sr?.title, year: m?.year || sr?.year, poster: m ? poster(m, 'radarr') : poster(sr, 'sonarr'),
      sub: ep ? `S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(2, '0')}${ep.title ? ` · ${ep.title}` : ''}` : null,
      href: m?.id ? `#/film/${m.id}` : sr?.id ? `#/serie/${sr.id}` : null,
      // Queue records (not history) can be removed through Radarr/Sonarr.
      ...(r.trackedDownloadStatus !== undefined && r.id ? { queueIds: [...(old?.queueIds || []), r.id], svc: kind === 'series' ? 'sonarr' : 'radarr' } : {}),
    });
  };
  // Older downloads are no longer in the lists of Radarr/Sonarr: find them in the library by name.
  const key = (t) => fold(String(t || '').replace(/ß/g, 'ss')).replace(/[^a-z0-9]+/g, '');
  const byName = new Map();
  [...state.movies, ...state.series].forEach((x) => [x.title, x.raw?.originalTitle, x.raw?.cleanTitle, ...(x.raw?.alternateTitles || []).map((a) => a.title)]
    .forEach((t) => { const k = key(t); if (k) byName.set(`${x.kind}:${k}`, [...(byName.get(`${x.kind}:${k}`) || []), x]); }));
  const fromLibrary = (kind, rel) => {
    const hits = byName.get(`${kind}:${key(rel.title)}`) || [];
    const x = kind === 'movie' && rel.year ? hits.find((h) => Math.abs((h.year || 0) - rel.year) <= 1) : hits[0];
    return x ? { kind, title: x.title, year: x.year, poster: x.poster, href: href(x) } : null;
  };

  /** Cancels a download: through Radarr/Sonarr when they know it (so they do not grab it again at once), else in SABnzbd. */
  const cancel = async (nzo) => {
    const m = media.get(String(nzo).toLowerCase());
    if (m?.queueIds?.length) {
      for (const id of new Set(m.queueIds)) {
        await api(`/${m.svc}/api/v3/queue/${id}?removeFromClient=true&blocklist=false&skipRedownload=true`, { method: 'DELETE' });
      }
    } else {
      await sab(`mode=queue&name=delete&value=${encodeURIComponent(nzo)}&del_files=1`);
    }
    mediaAt = 0;
  };
  /** Two-step button: the first click asks, the second within 4 s cancels. */
  const cancelBtn = (nzo) => {
    const b = el('button', { class: 'iconbtn round danger-soft', 'aria-label': 'Abbrechen', title: 'Download abbrechen' }, icon('x'));
    let armed = null;
    b.onclick = async (e) => {
      e.stopPropagation();
      if (!armed) {
        b.classList.add('armed'); b.replaceChildren(icon('x'), el('span', {}, 'Abbrechen?'));
        armed = setTimeout(() => { armed = null; b.classList.remove('armed'); b.replaceChildren(icon('x')); }, 4000);
        return;
      }
      clearTimeout(armed); armed = null;
      b.disabled = true; b.classList.remove('armed');
      try { await cancel(nzo); toast('Download abgebrochen'); } catch (err) { toast(err.message); }
      draw(true);
    };
    return b;
  };
  const act = (name, label, run, done) => el('button', { class: 'iconbtn round', 'aria-label': label, title: label, onclick: async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await run(); if (r?.status === false) throw new Error(r.error || 'Das hat nicht geklappt.'); if (done) toast(done); } catch (err) { toast(err.message); }
    draw(true);
  } }, icon(name));

  const loadMedia = async () => {
    if (Date.now() - mediaAt < 30_000) return;
    mediaAt = Date.now();
    const q = 'page=1&pageSize=200&sortKey=date&sortDirection=descending';
    const [rq, sq, rh, sh] = await Promise.all([
      state.info.radarr ? api('/radarr/api/v3/queue?pageSize=200&includeMovie=true').catch(() => null) : null,
      state.info.sonarr ? api('/sonarr/api/v3/queue?pageSize=200&includeSeries=true&includeEpisode=true').catch(() => null) : null,
      state.info.radarr ? api(`/radarr/api/v3/history?${q}&eventType=1&includeMovie=true`).catch(() => null) : null,
      state.info.sonarr ? api(`/sonarr/api/v3/history?${q}&eventType=1&includeSeries=true&includeEpisode=true`).catch(() => null) : null,
    ]);
    // Library items fill in what history leaves out (Radarr history may come without the movie).
    const byMovie = new Map(state.movies.map((x) => [x.id, x])); const bySeries = new Map(state.series.map((x) => [x.id, x]));
    const fill = (r) => {
      if (!r.movie && byMovie.get(r.movieId)) { const x = byMovie.get(r.movieId); r.movie = { id: x.id, title: x.title, year: x.year }; }
      if (!r.series && bySeries.get(r.seriesId)) { const x = bySeries.get(r.seriesId); r.series = { id: x.id, title: x.title, year: x.year }; }
      return r;
    };
    media.clear();
    [rh, sh, rq, sq].forEach((h, i) => (h?.records || []).forEach((r) => remember(fill(r), i % 2 ? 'series' : 'movie')));
  };

  const describe = (id, name) => {
    const rel = parseRelease(name);
    let m = media.get(String(id).toLowerCase());
    const kind = m?.kind || (rel.season ? 'series' : /audiobook|hörbuch|hoerbuch/i.test(name) ? 'audio' : 'movie');
    if (!m?.title && kind !== 'audio') m = { ...m, ...fromLibrary(kind, rel) };
    return { kind, rel, title: m?.title || rel.title, year: kind === 'movie' ? m?.year || rel.year : null, href: m?.href, poster: m?.poster,
      sub: m?.sub || (rel.season ? `Staffel ${rel.season}${rel.episode ? ` · Folge ${rel.episode}` : ' · komplett'}` : null) };
  };
  const picture = (d) => {
    const ico = icon(d.kind === 'series' ? 'tv' : d.kind === 'audio' ? 'headphones' : 'film');
    return el(d.href ? 'a' : 'div', { class: 'dlposter', href: d.href || false, tabindex: d.href ? '-1' : false }, ico,
      d.poster ? el('img', { src: d.poster, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }) : null);
  };
  const heading = (d) => el('div', { class: 'dltitle' }, d.href ? el('a', { href: d.href }, d.title) : el('b', {}, d.title), d.year ? el('span', { class: 'muted' }, String(d.year)) : null);
  const kindName = { movie: 'Film', series: 'Serie', audio: 'Hörbuch' };
  const details = (d) => [kindName[d.kind], ...d.rel.tags].join(' · ');
  const want = (kind, isFail) => filter === 'alle' || (filter === 'filme' && kind === 'movie') || (filter === 'serien' && kind === 'series') || (filter === 'fehler' && isFail);

  let busy = false;
  let lastHist = '';
  const draw = async (force = false) => {
    if (!page.isConnected) { clearInterval(dlTimer); return; }
    // Do not pull a button away while somebody is about to press it.
    if (!force && (busy || page.querySelector('.armed'))) return;
    busy = true;
    try {
      const [{ queue }, { history }] = await Promise.all([sab('mode=queue'), sab(`mode=history&limit=${limit}`), loadMedia()]);
      if (!force && page.querySelector('.armed')) return;
      page.querySelector('.dlerror')?.remove();
      const paused = queue.paused;
      const speed = Number(queue.kbpersec || 0) / 1024;
      const post = history.slots.filter((h) => !['Completed', 'Failed'].includes(h.status));
      const done = history.slots.filter((h) => ['Completed', 'Failed'].includes(h.status)).map((h) => ({ h, fail: h.status === 'Failed', d: describe(h.nzo_id, h.name) }));
      const failed = done.filter((x) => x.fail).length;
      const running = queue.slots.length + post.length;

      // ---- now: one bar with everything about the running downloads, then a card for each
      const facts2 = queue.slots.length ? [`${fmtBytes(Number(queue.mbleft || 0) * 1048576)} offen`, !paused && queue.timeleft && queue.timeleft !== '0:00:00' ? `noch ${queue.timeleft}` : ''] : [];
      now.replaceChildren(
        el('div', { class: `dlstate${paused ? ' paused' : running ? ' on' : ''}` },
          el('span', { class: 'dlstate-ico' }, icon(paused ? 'pause' : running ? 'download' : 'check')),
          el('div', { class: 'dlstate-text' },
            el('b', {}, paused ? 'Pausiert' : queue.slots.length ? `${speed.toFixed(1)} MB/s` : running ? 'Wird fertiggestellt' : 'Alles erledigt'),
            el('span', { class: 'muted' }, running ? [`${running} ${running === 1 ? 'Download' : 'Downloads'}`, ...facts2].filter(Boolean).join(' · ') : paused ? 'Neue Downloads warten, bis du fortsetzt.' : 'Neue Anfragen erscheinen hier von selbst.')),
          running || paused ? el('button', { class: `btn small${paused ? ' primary' : ''}`, onclick: async () => { await sab(`mode=${paused ? 'resume' : 'pause'}`).catch((err) => toast(err.message)); draw(true); } },
            paused ? lbl('play', 'Alle fortsetzen') : lbl('pause', 'Alle pausieren')) : null),
        running ? el('div', { class: 'dllist' },
          queue.slots.map((s) => {
            const d = describe(s.nzo_id, s.filename);
            const [stTxt] = STATE_DE[s.status] || [s.status];
            const p = s.status === 'Paused';
            const pct = Number(s.percentage) || 0;
            return el('article', { class: 'dlcard', title: d.rel.raw }, picture(d),
              el('div', { class: 'dlmain' }, heading(d), d.sub ? el('div', { class: 'dlsub' }, d.sub) : null, el('div', { class: 'dlmeta' }, details(d))),
              el('div', { class: 'dlbtns' },
                act(p ? 'play' : 'pause', p ? 'Fortsetzen' : 'Pausieren', () => sab(`mode=queue&name=${p ? 'resume' : 'pause'}&value=${encodeURIComponent(s.nzo_id)}`)), cancelBtn(s.nzo_id)),
              el('div', { class: `dlprog${p || paused ? ' dim' : ''}` },
                el('div', { class: 'prog', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': d.title }, el('i', { style: { width: `${pct}%` } })),
                el('div', { class: 'dlprog-text' }, el('span', {}, `${stTxt} · ${pct} %`), el('span', {}, `${fmtBytes((s.mb - s.mbleft) * 1048576)} von ${fmtBytes(s.mb * 1048576)}`),
                  !p && !paused && s.timeleft && s.timeleft !== '0:00:00' ? el('span', {}, `noch ${s.timeleft}`) : null)));
          }),
          post.map((h) => {
            const d = describe(h.nzo_id, h.name);
            const [stTxt] = STATE_DE[h.status] || [h.status];
            return el('article', { class: 'dlcard', title: d.rel.raw }, picture(d),
              el('div', { class: 'dlmain' }, heading(d), d.sub ? el('div', { class: 'dlsub' }, d.sub) : null, el('div', { class: 'dlmeta' }, details(d))), el('span'),
              el('div', { class: 'dlprog' }, el('div', { class: 'prog indet' }, el('i')), el('div', { class: 'dlprog-text' }, el('span', {}, `${stTxt} …`))));
          })) : null);

      // ---- finished: one list, a heading for each day. Redrawn only when something changed.
      const sig = JSON.stringify([filter, limit, history.noofslots, done.map(({ h, d }) => [h.nzo_id, h.status, d.title, d.sub, d.poster])]);
      if (sig === lastHist) return;
      lastHist = sig;
      tabs.replaceChildren(...[['alle', 'Alle'], ['filme', 'Filme'], ['serien', 'Serien'], ['fehler', failed ? `Fehler (${failed})` : 'Fehler']]
        .map(([k, t]) => el('button', { class: `segtab${filter === k ? ' on' : ''}`, role: 'tab', 'aria-selected': String(filter === k), onclick: () => { filter = k; draw(true); } }, t)));
      const days = new Map();
      done.filter((x) => want(x.d.kind, x.fail)).forEach(({ h, fail, d }) => {
        const at = (h.completed || 0) * 1000;
        const day = dayLabel(at);
        if (!days.has(day)) days.set(day, []);
        days.get(day).push(el('article', { class: `dlrow${fail ? ' failed' : ''}`, title: d.rel.raw }, picture(d),
          el('div', { class: 'dlmain' }, heading(d), d.sub ? el('div', { class: 'dlsub' }, d.sub) : null,
            fail ? el('div', { class: 'dlfail' }, failText(h.fail_message)) : null,
            el('div', { class: 'dlmeta' }, details(d))),
          el('div', { class: 'dlsize' }, fail ? '' : fmtBytes(Number(h.bytes) || 0)),
          el('div', { class: 'dltime' }, new Date(at).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })),
          fail ? el('div', { class: 'dlbtns' },
            act('refresh', 'Nochmals versuchen', () => sab(`mode=retry&value=${encodeURIComponent(h.nzo_id)}`), 'Wird nochmals versucht'),
            act('trash', 'Aus der Liste entfernen', () => sab(`mode=history&name=delete&value=${encodeURIComponent(h.nzo_id)}`), 'Aus der Liste entfernt'))
            : el('span', { class: 'dlok', role: 'img', 'aria-label': 'Fertig', title: 'Fertig' }, icon('check'))));
      });
      const more = Number(history.noofslots || 0) > limit && filter !== 'fehler';
      box.replaceChildren(...(days.size ? [...days].map(([day, rows]) => el('section', {}, el('h3', { class: 'grouphead' }, el('span', {}, day), el('span', { class: 'n' }, String(rows.length))), el('div', { class: 'dlrows' }, rows)))
        : [el('div', { class: 'empty' }, filter === 'fehler' ? 'Keine Fehler.' : 'Noch nichts fertig.')]),
      ...(more ? [el('div', { class: 'dlmore' }, el('button', { class: 'btn', onclick: () => { limit += 60; draw(true); } }, 'Ältere anzeigen'))] : []));
    } catch (err) {
      if (!page.querySelector('.dlerror')) head.after(el('div', { class: 'dlerror bad' }, err.message));
    } finally { busy = false; }
  };
  await draw(true);
  clearInterval(dlTimer);
  dlTimer = setInterval(() => draw(), 3000);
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

const NAV_OF = { film: 'filme', serie: 'serien', folge: 'serien', anfragen: 'entdecken', titel: 'entdecken', hoerbuch: 'hoerbuecher' };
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
    else if (section === 'person' && /^(tmdb|tvmaze)$/.test(arg) && Number(p.split('/')[2])) await renderPerson(arg, Number(p.split('/')[2]));
    else if (section === 'titel' && /^(movie|tv|tvdb)$/.test(arg) && Number(p.split('/')[2])) await renderTitle(arg, Number(p.split('/')[2]));
    else if (section === 'entdecken' || section === 'anfragen') await renderRequests(params);
    else if (section === 'downloads') await renderDownloads();
    else if (section === 'suche') await renderSearch(params.get('q') || '');
    else if (MODULES[section]) await MODULES[section](arg, params);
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

// ---------------------------------------------------------------- modules
// Extra sections (e.g. audiobooks in hoerbuecher.js) register a route and react to /api/info.
//   CINX.section('hoerbuecher', async (arg, params) => { … render into CINX.view() … });
//   CINX.onInfo.push((info) => { … show/hide a nav entry … });
const MODULES = {};
document.querySelectorAll('#nav a[data-ico]').forEach((a) => a.prepend(icon(a.dataset.ico)));
window.CINX = {
  $, el, put, bg, remote, api, toast, show, view, state, progress, QUIET, closeModal, icon: window.icon, loadLibrary, castMenu,
  onInfo: [],
  section(name, render) { MODULES[name] = render; },
};

start().catch((err) => { document.body.textContent = `Fehler: ${err.message}`; });
