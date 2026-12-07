'use strict';
// Heimkino in the browser. Everything comes from this server; watch progress stays in this browser.

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);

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
const bg = (url) => (url ? { backgroundImage: `url("${String(url).replace(/"/g, '%22')}")` } : {});

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'X-Heimkino': '1', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { showLogin(); throw new Error('Nicht angemeldet'); }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = (data && data.error) || (Array.isArray(data) && data[0]?.errorMessage) || (data && data.message) || `Fehler ${r.status}`;
    throw new Error(msg);
  }
  return data;
}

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
  show('app', false); show('modal', false); show('player', false); show('login');
}

$('pairForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/pair', { method: 'POST', body: { code: $('code').value.replace(/\D/g, ''), web: true } });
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
    video: [res, vc, mi.videoDynamicRangeType].filter(Boolean).join(' · '),
    audio: [langs(mi.audioLanguages), [mi.audioCodec, ch].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
    subs: langs(mi.subtitles),
    size: f.size ? `${(f.size / 1e9).toFixed(1)} GB` : '',
  };
}
const hasImg = (o, type) => (o.images || []).some((i) => i.coverType === type);

function movieItem(m) {
  return {
    kind: 'movie', id: m.id, key: `m${m.id}`, title: m.title, year: m.year, overview: m.overview || '',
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
    kind: 'series', id: s.id, key: `s${s.id}`, title: s.title, year: s.year, overview: s.overview || '',
    genres: (s.genres || []).map((g) => GENRES[g] || g), rating: rating(s.ratings), cert: age(s.certification), runtime: s.runtime,
    poster: `/sonarr/MediaCover/${s.id}/poster-500.jpg`,
    backdrop: hasImg(s, 'fanart') ? `/sonarr/MediaCover/${s.id}/fanart.jpg` : null,
    logo: hasImg(s, 'clearlogo') ? `/sonarr/MediaCover/${s.id}/clearlogo.png` : null,
    added: s.previousAiring || s.added || '', playable: (s.statistics?.episodeFileCount || 0) > 0,
    scores: scores(s.ratings),
    seasons: (s.seasons || []).filter((x) => (x.statistics?.episodeFileCount || 0) > 0).map((x) => x.seasonNumber)
      .sort((a, b) => (a || 1e9) - (b || 1e9)),
  };
}
function episodeItem(e, series) {
  return {
    kind: 'episode', id: e.id, key: `e${e.id}`, title: e.title || `Folge ${e.episodeNumber}`, overview: e.overview || '',
    season: e.seasonNumber, episode: e.episodeNumber, seriesId: e.seriesId, seriesTitle: series?.title || '',
    playable: !!e.hasFile, thumb: e.hasFile ? `/thumb/episode/${e.id}?w=480` : series?.backdrop, runtime: e.runtime || series?.runtime,
  };
}

async function loadLibrary(force = false) {
  if (state.loaded && !force) return;
  state.info = await api('/api/info');
  const [movies, series] = await Promise.all([
    state.info.radarr ? api('/radarr/api/v3/movie').catch(() => []) : [],
    state.info.sonarr ? api('/sonarr/api/v3/series').catch(() => []) : [],
  ]);
  state.movies = movies.filter((m) => m.hasFile).map(movieItem);
  state.series = series.filter((s) => (s.statistics?.episodeFileCount || 0) > 0).map(seriesItem);
  state.loaded = true;
}

const episodeCache = new Map();
async function episodes(seriesId) {
  if (!episodeCache.has(seriesId)) {
    const s = state.series.find((x) => x.id === seriesId);
    const list = (await api(`/sonarr/api/v3/episode?seriesId=${seriesId}`)).map((e) => episodeItem(e, s))
      .sort((a, b) => ((a.season || 1e9) - (b.season || 1e9)) || (a.episode - b.episode));
    episodeCache.set(seriesId, list);
  }
  return episodeCache.get(seriesId);
}

// ---------------------------------------------------------------- watch progress (this browser only)

const progress = {
  all() { try { return JSON.parse(localStorage.getItem('hk.progress') || '{}'); } catch { return {}; } },
  get(key) { return this.all()[key]; },
  set(item, pos, dur) {
    const all = this.all();
    const watched = dur > 0 && pos >= dur * 0.93;
    all[item.key] = {
      key: item.key, pos: watched ? 0 : pos, dur, watched, t: Date.now(), title: item.title,
      seriesId: item.seriesId || 0, seriesTitle: item.seriesTitle || '', season: item.season || 0, episode: item.episode || 0,
      thumb: item.thumb || item.backdrop || null,
    };
    const keys = Object.keys(all).sort((a, b) => all[b].t - all[a].t).slice(0, 2000);
    localStorage.setItem('hk.progress', JSON.stringify(Object.fromEntries(keys.map((k) => [k, all[k]]))));
  },
  toggleWatched(item) {
    const p = this.get(item.key);
    const all = this.all();
    all[item.key] = { ...(p || { key: item.key, title: item.title }), pos: 0, watched: !(p && p.watched), t: Date.now() };
    localStorage.setItem('hk.progress', JSON.stringify(all));
  },
};

// ---------------------------------------------------------------- tiles & rows

function tile(item, { wide = false, sub = null, onclick } = {}) {
  const p = progress.get(item.key);
  const img = wide ? (item.thumb || item.backdrop || item.poster) : item.poster;
  const box = el('div', { class: 'img', style: bg(img) });
  if (!img) box.append(el('div', { class: 'fallback' }, item.title));
  if (p && !p.watched && p.dur) box.append(el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, (p.pos / p.dur) * 100)}%` } })));
  if (p && p.watched && item.kind === 'movie') box.append(el('div', { class: 'check', style: { background: 'var(--good)' } }, '✓'));
  return el('button', { class: `tile${wide ? ' wide' : ''}`, onclick: onclick || (() => openDetail(item)), title: item.title },
    box, el('div', { class: 't' }, item.title), sub ? el('div', { class: 's' }, sub) : null);
}

function row(title, items, opts = {}) {
  if (!items.length) return null;
  return el('section', { class: 'rowsec' }, el('h3', {}, title), el('div', { class: 'scroller' }, items.map((i) => tile(i, opts.map ? opts.map(i) : opts))));
}

const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const byAdded = (a, b) => String(b.added).localeCompare(String(a.added));
const fmtMin = (m) => (m ? (m >= 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${m} Min.`) : '');
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};

function scoreRow(item) {
  if (!item.scores?.length) return null;
  return el('div', { class: 'scores' }, item.scores.map((x) => el('span', { class: `score ${x.src}` }, el('b', {}, x.label), x.text)));
}

function meta(item, detail = false) {
  return el('div', { class: 'meta' },
    item.year ? el('span', {}, String(item.year)) : null,
    item.cert ? el('span', { class: 'age' }, item.cert) : null,
    item.runtime ? el('span', {}, fmtMin(item.runtime)) : null,
    item.rating && !detail ? el('span', {}, `★ ${item.rating.toFixed(1)}`) : null,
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
      state.info.radarr || state.info.sonarr ? 'Noch nichts in der Bibliothek.' : 'Radarr und Sonarr sind noch nicht eingerichtet. ',
      state.role === 'admin' ? el('a', { href: '/admin' }, 'Zur Einrichtung') : null)));
    return;
  }
  const heroPool = [...all].filter((x) => x.backdrop).sort(byAdded).slice(0, 8);
  const hero = shuffle(heroPool.length ? heroPool : all)[0];
  v.append(heroBlock(hero));

  // Continue watching + next episodes
  const prog = Object.values(progress.all()).sort((a, b) => b.t - a.t);
  const cont = [];
  for (const p of prog) {
    if (p.watched || !p.dur || p.pos < 60) continue;
    if (p.key.startsWith('m')) { const m = state.movies.find((x) => x.key === p.key); if (m) cont.push(m); }
    else if (p.key.startsWith('e')) {
      cont.push({ kind: 'episode', key: p.key, id: Number(p.key.slice(1)), title: p.seriesTitle || p.title, seriesId: p.seriesId,
        seriesTitle: p.seriesTitle, season: p.season, episode: p.episode, thumb: p.thumb || `/thumb/episode/${p.key.slice(1)}?w=480`, playable: true, epTitle: p.title });
    }
    if (cont.length >= 15) break;
  }
  v.append(row('Weiterschauen', cont, { map: (i) => ({ wide: true, sub: i.kind === 'episode' ? `S${i.season}:F${i.episode} ${i.epTitle || ''}` : null, onclick: () => play(i) }) }));

  const nextRow = el('div');
  root.append(nextRow);
  nextEpisodes(prog).then((list) => { if (list.length) nextRow.replaceWith(row('Nächste Folgen', list, { map: (e) => ({ wide: true, sub: `S${e.season}:F${e.episode} ${e.title}`, onclick: () => play(e) }) })); });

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

async function nextEpisodes(prog) {
  const latest = new Map();
  for (const p of prog) if (p.key.startsWith('e') && p.watched && p.seriesId && !latest.has(p.seriesId)) latest.set(p.seriesId, p);
  const out = [];
  for (const [sid, p] of [...latest].slice(0, 10)) {
    if (!state.series.some((s) => s.id === sid)) continue;
    const eps = await episodes(sid).catch(() => []);
    const idx = eps.findIndex((e) => e.key === p.key);
    const next = eps.slice(idx + 1).find((e) => e.playable && e.season > 0 && !progress.get(e.key)?.watched);
    if (next) out.push(next);
  }
  return out;
}

function heroBlock(item) {
  const p = progress.get(item.key);
  return el('section', { class: 'hero', style: bg(item.backdrop) },
    el('div', { class: 'info' },
      item.logo ? el('img', { class: 'logoimg', src: item.logo, alt: item.title, onerror: (e) => e.target.replaceWith(el('h1', {}, item.title)) }) : el('h1', {}, item.title),
      meta(item),
      el('p', {}, item.overview),
      el('div', { class: 'actions' },
        el('button', { class: 'btn primary', onclick: () => (item.kind === 'series' ? openDetail(item, true) : play(item)) },
          `▶ ${p && !p.watched && p.pos > 60 ? 'Fortsetzen' : 'Abspielen'}`),
        el('button', { class: 'btn', onclick: () => openDetail(item) }, 'ⓘ Mehr Infos'))));
}

async function renderGrid(kind) {
  await loadLibrary();
  const list = kind === 'movie' ? state.movies : state.series;
  const v = view();
  v.textContent = '';
  const genres = [...new Set(list.flatMap((x) => x.genres))].sort();
  let active = '';
  const grid = el('div', { class: 'grid', style: { paddingTop: '10px' } });
  const pills = el('div', { class: 'pills' });
  const draw = () => {
    pills.textContent = '';
    ['', ...genres].forEach((g) => pills.append(el('button', { class: `pill${g === active ? ' on' : ''}`, onclick: () => { active = g; draw(); } }, g || 'Alle')));
    grid.textContent = '';
    list.filter((x) => !active || x.genres.includes(active)).sort((a, b) => a.title.localeCompare(b.title, 'de'))
      .forEach((x) => grid.append(tile(x, { sub: x.year ? String(x.year) : null })));
  };
  draw();
  v.append(el('div', { class: 'page' }, el('h2', {}, kind === 'movie' ? 'Filme' : 'Serien'), pills), grid);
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
    hits.length ? null : el('div', { class: 'empty' }, 'Nichts in der Bibliothek. ', el('a', { href: `#/anfragen?q=${encodeURIComponent(q)}` }, 'Anfragen?'))), grid);
}

// ---------------------------------------------------------------- detail

function closeModal() { show('modal', false); $('modal').textContent = ''; document.body.style.overflow = ''; }
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });

async function openDetail(item, autoplay = false) {
  const m = $('modal');
  m.textContent = '';
  document.body.style.overflow = 'hidden';
  const body = el('div', { class: 'body' });
  const p = progress.get(item.key);
  const actions = el('div', { class: 'actions' });
  const sheet = el('div', { class: 'sheet' },
    el('button', { class: 'close', onclick: closeModal, 'aria-label': 'Schließen' }, '✕'),
    el('div', { class: 'cover', style: bg(item.backdrop || item.poster) },
      el('div', { class: 'info' }, el('h1', { style: { fontSize: '34px', marginBottom: '8px' } }, item.title), meta(item, true), scoreRow(item), actions)),
    body);
  m.append(sheet);
  show('modal');
  body.append(el('p', {}, item.overview));

  if (item.kind === 'movie') {
    const resume = p && !p.watched && p.pos > 60;
    actions.append(el('button', { class: 'btn primary', onclick: () => play(item) }, `▶ ${resume ? `Fortsetzen (${fmtTime(p.pos)})` : 'Abspielen'}`));
    if (resume) actions.append(el('button', { class: 'btn', onclick: () => play(item, 0) }, '↺ Von vorne'));
    actions.append(el('button', { class: 'btn', onclick: () => { progress.toggleWatched(item); openDetail(item); } }, p?.watched ? '✓ Gesehen' : 'Als gesehen markieren'));
    actions.querySelector('button').focus();
    movieExtras(item, body);
    return;
  }

  const eps = await episodes(item.id);
  const playable = eps.filter((e) => e.playable);
  const next = pickNext(eps);
  if (next) {
    const np = progress.get(next.key);
    actions.append(el('button', { class: 'btn primary', onclick: () => play(next) },
      `▶ ${np && np.pos > 60 && !np.watched ? 'Fortsetzen' : 'Abspielen'} S${next.season}:F${next.episode}`));
    actions.querySelector('button').focus();
    if (autoplay) { play(next); return; }
  }
  const seasons = [...new Set(eps.map((e) => e.season))].sort((a, b) => (a || 1e9) - (b || 1e9));
  let season = next?.season ?? seasons[0];
  const list = el('div');
  const sel = el('select', { class: 'season', onchange: (e) => { season = Number(e.target.value); draw(); } },
    seasons.map((s) => el('option', { value: s, selected: s === season }, s === 0 ? 'Specials' : `Staffel ${s}`)));
  const draw = () => {
    list.textContent = '';
    eps.filter((e) => e.season === season).forEach((e) => {
      const ep = progress.get(e.key);
      const thumb = el('div', { class: 'thumb', style: bg(e.thumb) });
      if (ep && !ep.watched && ep.dur) thumb.append(el('div', { class: 'bar' }, el('i', { style: { width: `${(ep.pos / ep.dur) * 100}%` } })));
      if (ep?.watched) thumb.append(el('div', { class: 'check', style: { background: 'var(--good)' } }, '✓'));
      list.append(el('button', { class: `ep${e.playable ? '' : ' missing'}`, disabled: !e.playable, onclick: () => e.playable && play(e) },
        el('div', { class: 'num' }, String(e.episode)), thumb,
        el('div', {}, el('b', {}, e.title), e.runtime ? el('span', { class: 'muted' }, ` · ${e.runtime} Min.`) : null,
          el('p', {}, e.playable ? e.overview : 'Noch nicht heruntergeladen'))));
    });
  };
  draw();
  body.append(el('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', margin: '18px 0 6px' } },
    el('h3', { style: { flex: '1' } }, 'Folgen'), sel, el('span', { class: 'muted' }, `${playable.length} verfügbar`)), list);
}

// Regie, Drehbuch, Technik und Besetzung (Radarr liefert die Daten von TMDB mit).
async function movieExtras(item, body) {
  const info = el('div', { class: 'facts' });
  const cast = el('div');
  body.append(info, cast);
  const row = (k, v) => (v ? info.append(el('div', {}, el('span', { class: 'muted' }, k), el('span', {}, v))) : null);
  let credits = [];
  try { credits = await api(`/radarr/api/v3/credit?movieId=${item.id}`); } catch { /* keine Besetzung */ }
  const crew = (jobs) => [...new Set(credits.filter((c) => c.type === 'crew' && jobs.includes(c.job)).map((c) => c.personName))].slice(0, 4).join(', ');
  row('Regie', crew(['Director']));
  row('Drehbuch', crew(['Screenplay', 'Writer', 'Story', 'Novel']));
  const t = item.tech;
  if (t) { row('Video', t.video); row('Ton', t.audio); row('Untertitel', t.subs); row('Datei', t.size); }
  const actors = credits.filter((c) => c.type === 'cast').sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).slice(0, 20);
  if (!actors.length) return;
  cast.append(el('h3', { style: { margin: '18px 0 10px' } }, 'Besetzung'),
    el('div', { class: 'cast' }, actors.map((a) => {
      const img = (a.images || []).find((i) => i.coverType === 'headshot');
      const url = img?.remoteUrl || img?.url;
      return el('div', { class: 'person' },
        el('div', { class: 'photo', style: url ? bg(`/image?u=${encodeURIComponent(url)}`) : {} }, url ? null : (a.personName || '?')[0]),
        el('b', {}, a.personName), el('span', { class: 'muted' }, a.character || ''));
    })));
}

function pickNext(eps) {
  const regular = eps.filter((e) => e.playable && e.season > 0);
  let lastWatched = -1;
  regular.forEach((e, i) => { const p = progress.get(e.key); if (p && (p.watched || p.pos > 60)) lastWatched = i; });
  if (lastWatched >= 0) {
    const cur = regular[lastWatched];
    if (!progress.get(cur.key)?.watched) return cur;
    return regular[lastWatched + 1] || regular[0];
  }
  return regular[0] || eps.find((e) => e.playable);
}

// ---------------------------------------------------------------- player
// Direct play when the browser can play the file; otherwise the server sends a live-converted MP4
// stream from position t (seeking = new request).

let P = null;

function canPlayDirect(info) {
  const v = info.video?.codec; const a = info.audio[0]?.codec;
  const mp4 = /mp4|mov/.test(info.container);
  const webm = /webm/.test(info.container);
  if (mp4 && v === 'h264' && (!a || ['aac', 'mp3'].includes(a))) return true;
  if (webm && ['vp8', 'vp9', 'av1'].includes(v) && (!a || ['opus', 'vorbis'].includes(a))) return true;
  return false;
}

async function play(item, startAt = null) {
  closeModal();
  if (P) closePlayer();
  const kindPath = item.kind === 'movie' ? 'movie' : 'episode';
  const root = $('player');
  root.textContent = '';
  show('player');
  const video = el('video', { autoplay: true, playsinline: true });
  const spinner = el('div', { class: 'spinner' }, el('div', { class: 'spin' }));
  const title = item.kind === 'episode' ? `${item.seriesTitle} · S${item.season}:F${item.episode} ${item.epTitle || item.title}` : item.title;
  const seek = el('input', { class: 'seek', type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Position' });
  const time = el('span', { class: 'time' }, '0:00');
  const playBtn = el('button', { class: 'iconbtn', 'aria-label': 'Pause' }, '❚❚');
  const audioSel = el('select', { class: 'hidden', 'aria-label': 'Tonspur' });
  const modeLabel = el('span', { class: 'muted', style: { fontSize: '12px' } });
  const ui = el('div', { class: 'ui' },
    el('div', { class: 'top' },
      el('button', { class: 'iconbtn', onclick: closePlayer, 'aria-label': 'Zurück' }, '←'),
      el('div', { class: 'title' }, title), modeLabel),
    el('div', { class: 'bottom' }, seek,
      el('div', { class: 'ctrl' },
        playBtn,
        el('button', { class: 'iconbtn', onclick: () => P.seekTo(P.pos() - 10), 'aria-label': '10 Sekunden zurück' }, '↺'),
        el('button', { class: 'iconbtn', onclick: () => P.seekTo(P.pos() + 10), 'aria-label': '10 Sekunden vor' }, '↻'),
        time, audioSel,
        el('button', { class: 'iconbtn', onclick: () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.()), 'aria-label': 'Vollbild' }, '⛶'))));
  root.append(video, spinner, ui);

  P = { item, video, base: 0, direct: false, duration: 0, audio: 0, lastSave: 0, ended: false };
  P.pos = () => (P.direct ? video.currentTime : P.base + video.currentTime);
  P.load = (t) => {
    spinner.classList.remove('hidden');
    if (P.direct) { video.currentTime = t; return; }
    P.base = Math.max(0, Math.floor(t));
    video.src = `/webstream/${kindPath}/${item.id}?t=${P.base}&audio=${P.audio}`;
    video.play().catch(() => {});
  };
  P.seekTo = (t) => P.load(Math.min(Math.max(0, t), Math.max(0, P.duration - 2)));
  P.save = (force) => {
    if (!P.duration || (!force && Date.now() - P.lastSave < 10000)) return;
    P.lastSave = Date.now();
    progress.set(item, P.pos(), P.duration);
  };

  let info;
  try { info = await api(`/probe/${kindPath}/${item.id}?lang=${encodeURIComponent((navigator.language || 'de').slice(0, 2))}`); } catch (err) { return playerError(err.message); }
  P.duration = info.duration;
  P.audio = info.preferredAudio || 0;
  if (info.audio.length > 1) {
    info.audio.forEach((a, i) => audioSel.append(el('option', { value: i }, [a.languageName || a.language, a.title || a.codec, a.channels > 2 ? `${a.channels}.0`.replace('6.0', '5.1').replace('8.0', '7.1') : ''].filter(Boolean).join(' · '))));
    audioSel.value = String(P.audio);
    audioSel.classList.remove('hidden');
    audioSel.addEventListener('change', () => { const t = P.pos(); P.audio = Number(audioSel.value); P.direct = false; modeLabel.textContent = 'vom Server umgewandelt'; P.load(t); });
  }
  const saved = progress.get(item.key);
  const from = startAt ?? (saved && !saved.watched && saved.pos > 60 ? saved.pos - 3 : 0);

  // Direkt nur, wenn die bevorzugte Sprache die erste Tonspur ist (der Browser spielt immer Spur 1).
  P.direct = P.audio === 0 && canPlayDirect(info);
  modeLabel.textContent = P.direct ? 'Direkt' : 'vom Server umgewandelt';
  if (P.direct) {
    video.src = `/stream/${kindPath}/${item.id}`;
    video.addEventListener('loadedmetadata', () => { if (from) video.currentTime = from; }, { once: true });
  } else P.load(from);

  video.addEventListener('error', () => {
    if (P?.direct) { P.direct = false; modeLabel.textContent = 'vom Server umgewandelt'; P.load(from); return; }
    playerError('Wiedergabe fehlgeschlagen.');
  });
  video.addEventListener('waiting', () => spinner.classList.remove('hidden'));
  video.addEventListener('playing', () => { spinner.classList.add('hidden'); playBtn.textContent = '❚❚'; });
  video.addEventListener('pause', () => { playBtn.textContent = '▶'; P.save(true); });
  video.addEventListener('timeupdate', () => {
    if (!P) return;
    const pos = P.pos();
    if (!seek.dragging) seek.value = P.duration ? Math.round((pos / P.duration) * 1000) : 0;
    time.textContent = `${fmtTime(pos)} / ${fmtTime(P.duration)}`;
    P.save(false);
    if (!P.direct && P.duration && pos >= P.duration - 0.5) video.dispatchEvent(new Event('ended'));
  });
  video.addEventListener('ended', () => { if (P && !P.ended) { P.ended = true; finished(); } });

  playBtn.addEventListener('click', () => (video.paused ? video.play() : video.pause()));
  seek.addEventListener('input', () => { seek.dragging = true; time.textContent = `${fmtTime((seek.value / 1000) * P.duration)} / ${fmtTime(P.duration)}`; });
  seek.addEventListener('change', () => { seek.dragging = false; P.seekTo((seek.value / 1000) * P.duration); });

  let hideTimer;
  const wake = () => { ui.classList.remove('hide'); clearTimeout(hideTimer); hideTimer = setTimeout(() => !video.paused && ui.classList.add('hide'), 3000); };
  root.addEventListener('mousemove', wake);
  root.addEventListener('click', (e) => { if (e.target === video || e.target === ui) { video.paused ? video.play() : video.pause(); } wake(); });
  P.wake = wake;
  wake();
}

async function finished() {
  const item = P.item;
  progress.set(item, P.duration, P.duration);
  if (item.kind === 'episode') {
    const eps = await episodes(item.seriesId).catch(() => []);
    const idx = eps.findIndex((e) => e.key === item.key);
    const next = eps.slice(idx + 1).find((e) => e.playable);
    if (next) { toast(`Nächste Folge: S${next.season}:F${next.episode} ${next.title}`); play(next, 0); return; }
  }
  closePlayer();
}

function playerError(msg) {
  const root = $('player');
  root.querySelector('.spinner')?.remove();
  root.append(el('div', { class: 'err' }, el('div', {}, el('p', {}, msg), el('button', { class: 'btn', onclick: closePlayer }, 'Zurück'))));
}

function closePlayer() {
  if (!P) return;
  P.save(true);
  P.video.removeAttribute('src');
  P.video.load();
  P = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  show('player', false);
  $('player').textContent = '';
  route();
}

document.addEventListener('keydown', (e) => {
  if (P) {
    if (e.key === 'Escape' && !document.fullscreenElement) { closePlayer(); return; }
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); P.video.paused ? P.video.play() : P.video.pause(); }
    else if (e.key === 'ArrowLeft') P.seekTo(P.pos() - 10);
    else if (e.key === 'ArrowRight') P.seekTo(P.pos() + 10);
    else if (e.key === 'f') ($('player').requestFullscreen?.());
    else return;
    P.wake();
  } else if (e.key === 'Escape' && !$('modal').classList.contains('hidden')) closeModal();
});
window.addEventListener('beforeunload', () => P?.save(true));

// ---------------------------------------------------------------- requests (Radarr / Sonarr directly, no Seerr)

async function renderRequests(params) {
  await loadLibrary();
  const v = view();
  v.textContent = '';
  let kind = params.get('k') || (state.info.radarr ? 'movie' : 'series');
  const q = params.get('q') || '';
  const input = el('input', { type: 'search', value: q, placeholder: kind === 'movie' ? 'Film suchen …' : 'Serie suchen …', style: { maxWidth: '480px' } });
  const results = el('div', { class: 'grid', style: { padding: '10px 0' } });
  const head = el('h3', { style: { margin: '18px 0 0' } });
  const pills = el('div', { class: 'pills', style: { marginTop: '12px' } });
  const go = (k, query) => { location.hash = `#/anfragen?k=${k}${query ? `&q=${encodeURIComponent(query)}` : ''}`; };
  if (state.info.radarr) pills.append(el('button', { class: `pill${kind === 'movie' ? ' on' : ''}`, onclick: () => go('movie', input.value) }, 'Filme'));
  if (state.info.sonarr) pills.append(el('button', { class: `pill${kind === 'series' ? ' on' : ''}`, onclick: () => go('series', input.value) }, 'Serien'));
  let t;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => go(kind, input.value.trim()), 500); });
  v.append(el('div', { class: 'page' }, el('h2', {}, 'Anfragen'), input, pills, head, results));
  if (!state.info.radarr && !state.info.sonarr) { results.append(el('div', { class: 'empty' }, 'Radarr/Sonarr sind nicht eingerichtet.')); return; }
  if (q) { input.focus(); input.setSelectionRange(q.length, q.length); }
  const app = kind === 'movie' ? 'radarr' : 'sonarr';
  const res = kind === 'movie' ? 'movie' : 'series';
  head.textContent = q ? 'Ergebnisse' : 'Angefragt, noch nicht da';
  results.append(el('div', { class: 'empty' }, 'Lädt …'));
  try {
    const list = q ? await api(`/${app}/api/v3/${res}/lookup?term=${encodeURIComponent(q)}`) : await api(`/${app}/api/v3/${res}`);
    const items = list.map((o) => requestItem(kind, o)).filter((x) => q || !x.available).slice(0, q ? 40 : 60);
    if (!q) items.reverse();
    results.textContent = '';
    if (!items.length) results.append(el('div', { class: 'empty' }, q ? 'Nichts gefunden.' : 'Alles da. Such oben nach etwas Neuem.'));
    items.forEach((r) => {
      const t2 = tile({ key: '', title: r.title, poster: r.poster }, { sub: r.year ? String(r.year) : null, onclick: () => requestSheet(r) });
      if (r.available || r.added) t2.querySelector('.img').append(el('div', { class: 'check', style: { background: r.available ? 'var(--good)' : 'var(--accent)' } }, r.available ? '✓' : '…'));
      results.append(t2);
    });
  } catch (err) { results.textContent = ''; results.append(el('div', { class: 'empty bad' }, err.message)); }
}

function requestItem(kind, o) {
  const app = kind === 'movie' ? 'radarr' : 'sonarr';
  const remote = o.remotePoster || (o.images || []).find((i) => i.coverType === 'poster')?.remoteUrl;
  const available = kind === 'movie' ? !!o.hasFile : (o.statistics?.percentOfEpisodes || 0) >= 100;
  return {
    kind, raw: o, title: o.title, year: o.year, overview: o.overview || '', added: (o.id || 0) > 0, available,
    poster: o.id > 0 ? `/${app}/MediaCover/${o.id}/poster-500.jpg` : remote ? `/image?u=${encodeURIComponent(remote)}` : null,
  };
}

function requestSheet(r) {
  const m = $('modal');
  m.textContent = '';
  document.body.style.overflow = 'hidden';
  const status = el('div', { class: 'status' });
  const btn = el('button', { class: 'btn accent', disabled: r.added || r.available }, r.available ? 'In deiner Bibliothek' : r.added ? 'Bereits angefragt' : '+ Anfragen');
  btn.addEventListener('click', async () => {
    btn.disabled = true; btn.textContent = 'Wird angefragt …';
    try {
      await addRequest(r);
      btn.textContent = '✓ Angefragt';
      status.className = 'status good'; status.textContent = 'Läuft. Der Download erscheint gleich unter Downloads.';
    } catch (err) { btn.disabled = false; btn.textContent = '+ Anfragen'; status.className = 'status bad'; status.textContent = err.message; }
  });
  m.append(el('div', { class: 'sheet', style: { maxWidth: '640px' } },
    el('button', { class: 'close', onclick: closeModal, 'aria-label': 'Schließen' }, '✕'),
    el('div', { class: 'body', style: { paddingTop: '28px', display: 'flex', gap: '20px' } },
      el('div', { class: 'tile', style: { width: '150px', cursor: 'default' } }, el('div', { class: 'img', style: bg(r.poster) })),
      el('div', { style: { flex: '1' } },
        el('h2', {}, r.title), el('div', { class: 'muted' }, `${r.year || ''} · ${r.kind === 'movie' ? 'Film' : 'Serie'}`),
        el('p', { style: { maxHeight: '12em', overflow: 'auto' } }, r.overview), btn, status))));
  show('modal');
  btn.focus();
}

async function addRequest(r) {
  const app = r.kind === 'movie' ? 'radarr' : 'sonarr';
  const [profiles, roots] = await Promise.all([api(`/${app}/api/v3/qualityprofile`), api(`/${app}/api/v3/rootfolder`)]);
  if (!profiles[0]) throw new Error('Kein Qualitätsprofil vorhanden');
  if (!roots[0]) throw new Error('Kein Root-Ordner vorhanden');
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

async function route() {
  if (P) return;
  closeModal();
  clearInterval(dlTimer);
  const [p, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(qs || '');
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.r === p));
  window.scrollTo(0, 0);
  try {
    if (p === 'filme') await renderGrid('movie');
    else if (p === 'serien') await renderGrid('series');
    else if (p === 'anfragen') await renderRequests(params);
    else if (p === 'downloads') await renderDownloads();
    else if (p === 'suche') await renderSearch(params.get('q') || '');
    else await renderHome();
  } catch (err) {
    if (err.message !== 'Nicht angemeldet') { view().textContent = ''; view().append(el('div', { class: 'page' }, el('div', { class: 'empty bad' }, err.message))); }
  }
}

async function boot() {
  show('login', false);
  show('app');
  show('adminLink', state.role === 'admin');
  window.addEventListener('hashchange', route);
  window.addEventListener('scroll', () => $('topbar').classList.toggle('solid', window.scrollY > 40));
  let st;
  $('search').addEventListener('input', (e) => {
    clearTimeout(st);
    st = setTimeout(() => { const q = e.target.value.trim(); location.hash = q ? `#/suche?q=${encodeURIComponent(q)}` : '#/'; }, 300);
  });
  await route();
  badge();
  setInterval(badge, 15000);
}

start().catch((err) => { document.body.textContent = `Fehler: ${err.message}`; });
