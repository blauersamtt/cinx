'use strict';
// CINX Hörbücher: the Audiobookshelf library (rows, grid, search, detail pages), requests through
// ReadMeABook (or Prowlarr as a fallback) and a Spotify-style player: a mini bar on every page and a
// full-screen "Läuft gerade" view with the cover's colours and a live Web Audio visualizer.
// Everything goes through the CINX server (/abs, /rmab, /prowlarr); progress is stored per profile
// in CINX under "audiobook:<id>".

(() => {
  const C = window.CINX;
  if (!C) return;
  const { $, el, api, toast, show } = C;
  const ico = (name) => window.icon(name);

  // ---------------------------------------------------------------- helpers

  const pad = (n) => String(n).padStart(2, '0');
  const fmtClock = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
    return h ? `${h}:${pad(m)}:${pad(x)}` : `${m}:${pad(x)}`;
  };
  const fmtDur = (s) => {
    const m = Math.round((s || 0) / 60);
    if (m < 1) return s > 0 ? '< 1 Min.' : '';
    const h = Math.floor(m / 60);
    return h ? `${h} Std.${m % 60 ? ` ${m % 60} Min.` : ''}` : `${m} Min.`;
  };
  const fmtRate = (r) => `${String(Math.round(r * 100) / 100).replace('.', ',')}×`;
  const fmtSize = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b ? `${Math.round(b / 1e3)} kB` : '');
  const ago = (t) => {
    const d = (Date.now() - new Date(t).getTime()) / 1000;
    if (!Number.isFinite(d)) return '';
    if (d < 90) return 'gerade eben';
    if (d < 3600) return `vor ${Math.round(d / 60)} Min.`;
    if (d < 86400) return `vor ${Math.round(d / 3600)} Std.`;
    const n = Math.round(d / 86400);
    return n === 1 ? 'gestern' : `vor ${n} Tagen`;
  };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const keyOf = (id) => `audiobook:${id}`;
  const prog = (id) => C.progress.data[keyOf(id)];
  const withW = (url, w) => (url ? `${url}${url.includes('?') ? '&' : '?'}w=${w}` : null);
  const bgStyle = (url) => (url ? { backgroundImage: `url("${String(url).replace(/"/g, '%22')}")` } : {});
  const enc = encodeURIComponent;
  const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

  const STATUS = {
    pending: 'Wartet', searching: 'Wird gesucht', downloading: 'Lädt herunter', processing: 'Wird verarbeitet',
    awaiting_search: 'Suche geplant', awaiting_import: 'Wartet auf Import', awaiting_approval: 'Wartet auf Freigabe',
    awaiting_release: 'Noch nicht erschienen', available: 'Verfügbar', downloaded: 'Heruntergeladen', failed: 'Fehlgeschlagen',
    cancelled: 'Abgebrochen', denied: 'Abgelehnt', warn: 'Problem',
  };
  const statusTone = (s) => (['available', 'downloaded'].includes(s) ? 'good' : ['failed', 'denied', 'warn'].includes(s) ? 'bad' : ['cancelled'].includes(s) ? 'dim' : 'busy');

  // ---------------------------------------------------------------- state

  const AB = { info: null, libs: null, lib: null, userId: null, restored: false };
  const books = new Map(); // id -> Promise<detail>
  function getBook(id) {
    if (!books.has(id)) {
      const p = api(`/abs/item/${enc(id)}`);
      books.set(id, p);
      p.catch(() => books.delete(id));
    }
    return books.get(id);
  }

  async function ready() {
    if (C.loadLibrary) await C.loadLibrary();
    else if (!C.state.info) { C.state.info = await api('/api/info'); await C.progress.load(); onInfo(C.state.info); }
    if (!AB.info) onInfo(C.state.info);
    if (!AB.info?.audiobooks) throw new Error('Hörbücher sind noch nicht eingerichtet: Audiobookshelf in der Verwaltung unter Dienste eintragen.');
  }
  async function library() {
    if (!AB.libs) AB.libs = await api('/abs/libraries');
    const saved = localStorage.getItem('ab.lib');
    AB.lib = AB.libs.find((l) => l.id === saved) || AB.libs[0] || null;
    if (!AB.lib) throw new Error('In Audiobookshelf gibt es noch keine Hörbuch-Bibliothek.');
    return AB.lib;
  }
  const libQ = () => `library=${enc(AB.lib.id)}`;

  function onInfo(info) {
    if (!info) return;
    AB.info = info;
    show('navAudio', !!info.audiobooks);
    const uid = info.user?.id || null;
    if (AB.userId && uid !== AB.userId) { player.stop(false); books.clear(); AB.libs = null; AB.restored = false; }
    AB.userId = uid;
    if (info.audiobooks && !AB.restored) { AB.restored = true; player.restore(); }
  }
  C.onInfo.push(onInfo);

  async function saveProgress(b, pos, watched) {
    const body = { key: keyOf(b.id), pos: Math.round(pos * 10) / 10, dur: b.duration, title: b.title, series: b.author };
    if (watched !== undefined) body.watched = watched;
    const v = await api('/api/progress', { method: 'POST', body });
    C.progress.data[keyOf(b.id)] = v;
    return v;
  }

  // ---------------------------------------------------------------- building blocks

  function bookTile(b, { sub, onclick } = {}) {
    const p = prog(b.id);
    const box = el('div', { class: 'img', style: bgStyle(withW(b.cover, 400)) });
    if (!b.cover) box.append(el('div', { class: 'fallback ab-fallback' }, ico('headphones'), el('span', {}, b.title)));
    if (p && !p.watched && p.dur && p.pos > 0) box.append(el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, (p.pos / p.dur) * 100)}%` } })));
    if (p?.watched) box.append(el('div', { class: 'ab-done', title: 'Gehört' }, ico('check')));
    if (player.book?.id === b.id) box.append(el('div', { class: `ab-eq${player.playing ? ' on' : ''}`, title: 'Läuft gerade' }, el('i'), el('i'), el('i')));
    return el('button', { class: 'tile ab-tile', title: b.title, onclick: onclick || (() => { location.hash = `#/hoerbuch/${b.id}`; }) },
      box, el('div', { class: 't' }, b.title), el('div', { class: 's' }, sub ?? b.author));
  }

  function seriesCard(s) {
    const covers = (s.covers.length ? s.covers : [null]).slice(0, 3);
    return el('button', { class: 'ab-card ab-series', title: s.name, onclick: () => { location.hash = `#/hoerbuecher?serie=${enc(s.id)}&name=${enc(s.name)}`; } },
      el('div', { class: `ab-stack n${covers.length}` }, covers.map((c, i) => el('div', { class: `ab-stack-c c${i}`, style: bgStyle(withW(c, 300)) }, c ? null : ico('layers')))),
      el('div', { class: 't' }, s.name),
      el('div', { class: 's' }, [plural(s.count, 'Buch', 'Bücher'), s.duration ? fmtDur(s.duration) : ''].filter(Boolean).join(' · ')));
  }

  function authorCard(a) {
    const initials = a.name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    return el('button', { class: 'ab-card ab-author', title: a.name, onclick: () => { location.hash = `#/hoerbuecher?autor=${enc(a.id)}&name=${enc(a.name)}`; } },
      el('div', { class: 'ab-avatar', style: bgStyle(a.image) }, a.image ? null : initials),
      el('div', { class: 't' }, a.name), el('div', { class: 's' }, a.count ? plural(a.count, 'Buch', 'Bücher') : ''));
  }

  function abRow(title, iconName, nodes, extra) {
    if (!nodes.length) return null;
    return el('section', { class: 'rowsec ab-row' }, el('h3', {}, ico(iconName), title, extra || null), el('div', { class: 'scroller' }, nodes));
  }
  const rowFail = (holder, what) => (err) => {
    if (C.QUIET.has(err.message)) return;
    holder.replaceWith(el('div', { class: 'ab-rowerr muted small' }, `${what}: ${err.message}`));
  };

  function headerBar(tab) {
    const tabs = el('div', { class: 'ab-tabs', role: 'tablist' },
      el('a', { class: `ab-tab${tab === 'bibliothek' ? ' on' : ''}`, href: '#/hoerbuecher', role: 'tab' }, ico('headphones'), 'Bibliothek'),
      AB.info.audiobookRequests ? el('a', { class: `ab-tab${tab === 'anfragen' ? ' on' : ''}`, href: '#/hoerbuecher?tab=anfragen', role: 'tab' }, ico('inbox'), 'Anfragen') : null);
    const libSel = AB.libs.length > 1 ? el('select', { class: 'sortsel ab-libsel', 'aria-label': 'Bibliothek', onchange: (e) => { localStorage.setItem('ab.lib', e.target.value); rerender(); } },
      AB.libs.map((l) => el('option', { value: l.id, selected: l.id === AB.lib.id }, l.name))) : null;
    return el('div', { class: 'pagehead ab-head' }, el('h2', {}, ico('headphones'), 'Hörbücher'), tabs, libSel);
  }

  // ---------------------------------------------------------------- #/hoerbuecher

  async function renderHome(arg, params) {
    await ready();
    await library();
    const v = C.view();
    v.textContent = '';
    const page = el('div', { class: 'page ab-page' });
    v.append(page);
    if (params.get('serie')) return renderFiltered(page, 'series', params.get('serie'), params.get('name') || 'Serie');
    if (params.get('autor')) return renderFiltered(page, 'authors', params.get('autor'), params.get('name') || 'Autor');
    const tab = params.get('tab') === 'anfragen' && AB.info.audiobookRequests ? 'anfragen' : 'bibliothek';
    page.append(headerBar(tab));
    if (tab === 'anfragen') return renderRequests(page);
    return renderLibrary(page);
  }

  function renderLibrary(page) {
    const input = el('input', { type: 'search', class: 'ab-search', placeholder: 'Titel, Autor, Sprecher oder Serie …', 'aria-label': 'Hörbücher durchsuchen', autocomplete: 'off' });
    const results = el('div', { class: 'ab-results hidden' });
    const rows = el('div', { class: 'ab-rows' });
    page.append(el('label', { class: 'ab-searchbar' }, ico('search'), input), results, rows);

    let timer; let seq = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value.trim(); const my = ++seq;
        if (!q) { show(results, false); show(rows, true); return; }
        let r;
        try { r = await api(`/abs/search?${libQ()}&q=${enc(q)}`); } catch (err) { r = { error: err.message }; }
        if (my !== seq) return;
        results.textContent = '';
        if (r.error) results.append(el('div', { class: 'empty bad' }, r.error));
        else if (!r.books.length && !r.series.length && !r.authors.length) results.append(el('div', { class: 'empty' }, `Nichts gefunden für „${q}“.`));
        else {
          if (r.books.length) results.append(el('h3', { class: 'ab-sub' }, ico('book'), 'Hörbücher'), el('div', { class: 'grid ab-grid' }, r.books.map((b) => bookTile(b))));
          if (r.series.length) results.append(el('h3', { class: 'ab-sub' }, ico('layers'), 'Serien'), el('div', { class: 'ab-cards' }, r.series.map(seriesCard)));
          if (r.authors.length) results.append(el('h3', { class: 'ab-sub' }, ico('users'), 'Autoren'), el('div', { class: 'ab-cards' }, r.authors.map(authorCard)));
        }
        show(results, true); show(rows, false);
      }, 250);
    });

    const cont = el('div'); const recent = el('div'); const ser = el('div'); const aut = el('div');
    const all = el('section', { class: 'ab-all' });
    rows.append(cont, recent, ser, aut, all);
    continueRow().then((n) => n && cont.replaceWith(n)).catch(() => {});
    api(`/abs/items?${libQ()}&sort=added&desc=1&limit=20`).then((j) => {
      const r = abRow('Kürzlich hinzugefügt', 'sparkles', j.results.map((b) => bookTile(b)));
      if (r) recent.replaceWith(r);
    }).catch(rowFail(recent, 'Kürzlich hinzugefügt'));
    api(`/abs/series?${libQ()}`).then((list) => {
      const r = abRow('Serien', 'layers', list.map(seriesCard), el('span', { class: 'ab-count' }, String(list.length)));
      if (r) ser.replaceWith(r);
    }).catch(rowFail(ser, 'Serien'));
    api(`/abs/authors?${libQ()}`).then((list) => {
      const r = abRow('Autoren', 'users', list.map(authorCard), el('span', { class: 'ab-count' }, String(list.length)));
      if (r) aut.replaceWith(r);
    }).catch(rowFail(aut, 'Autoren'));
    allGrid(all);
  }

  async function continueRow() {
    const open = Object.entries(C.progress.data)
      .filter(([k, p]) => k.startsWith('audiobook:') && p && !p.watched && p.pos > 0)
      .sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 12);
    const list = (await Promise.all(open.map(([k]) => getBook(k.slice(10)).catch(() => null)))).filter(Boolean);
    return abRow('Weiterhören', 'clock', list.map((b) => {
      const p = prog(b.id);
      return bookTile(b, { sub: p?.dur ? `noch ${fmtDur(p.dur - p.pos)}` : b.author, onclick: () => player.open(b) });
    }));
  }

  function allGrid(sec) {
    const SORTS = [['title', 'A–Z', 0], ['author', 'Autor', 0], ['added', 'Zuletzt hinzugefügt', 1], ['year', 'Erscheinungsjahr', 1], ['duration', 'Länge', 0]];
    let sort = SORTS.some((s) => s[0] === localStorage.getItem('ab.sort')) ? localStorage.getItem('ab.sort') : 'title';
    let pageNo = 0; let loading = false;
    const grid = el('div', { class: 'grid ab-grid' });
    const count = el('span', { class: 'muted' });
    const more = el('button', { class: 'btn ab-more hidden', onclick: () => load(false) }, ico('plus'), 'Mehr laden');
    const sel = el('select', { class: 'sortsel', 'aria-label': 'Sortieren', onchange: (e) => { sort = e.target.value; localStorage.setItem('ab.sort', sort); load(true); } },
      SORTS.map(([v, t]) => el('option', { value: v, selected: v === sort }, t)));
    sec.append(el('div', { class: 'ab-allhead' }, el('h3', {}, ico('book'), 'Alle Hörbücher'), count, sel), grid, more);
    async function load(reset) {
      if (loading) return;
      loading = true;
      if (reset) { pageNo = 0; grid.textContent = ''; }
      try {
        const desc = SORTS.find((s) => s[0] === sort)[2];
        const j = await api(`/abs/items?${libQ()}&sort=${sort}&desc=${desc}&limit=60&page=${pageNo}`);
        count.textContent = plural(j.total, 'Titel', 'Titel');
        j.results.forEach((b) => grid.append(bookTile(b)));
        if (!j.total) grid.append(el('div', { class: 'empty' }, 'In dieser Bibliothek sind noch keine Hörbücher.'));
        pageNo++;
        show(more, pageNo * 60 < j.total);
      } catch (err) {
        if (!C.QUIET.has(err.message)) grid.append(el('div', { class: 'empty bad' }, err.message));
      } finally { loading = false; }
    }
    load(true);
  }

  // A series (sorted by its number) or an author.
  async function renderFiltered(page, kind, id, name) {
    const head = el('div', { class: 'pagehead ab-head' },
      el('a', { class: 'btn small glass', href: '#/hoerbuecher' }, ico('chevronLeft'), 'Hörbücher'),
      el('h2', {}, ico(kind === 'series' ? 'layers' : 'user'), name));
    const grid = el('div', { class: 'grid ab-grid' });
    page.append(head, grid);
    const j = await api(`/abs/items?${libQ()}&filter=${enc(`${kind}.${id}`)}&sort=${kind === 'series' ? 'title' : 'year'}&desc=${kind === 'series' ? 0 : 1}&limit=200`);
    let list = j.results;
    const num = (b) => { const m = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*#\\s*([\\d.]+)`).exec(b.series); return m ? Number(m[1]) : Number(b.sequence) || 9999; };
    if (kind === 'series') list = [...list].sort((a, b) => num(a) - num(b));
    head.append(el('span', { class: 'muted' }, plural(list.length, 'Buch', 'Bücher')));
    if (kind === 'series' && list.length) {
      const next = list.find((b) => !prog(b.id)?.watched) || list[0];
      const p = prog(next.id);
      head.append(el('button', { class: 'btn primary ab-headbtn', onclick: () => player.open(next) }, ico('play'),
        p && !p.watched && p.pos > 0 ? `Weiterhören: Band ${num(next) === 9999 ? '' : num(next)}`.trim() : num(next) !== 9999 ? `Ab Band ${num(next)} hören` : 'Abspielen'));
    }
    if (!list.length) grid.append(el('div', { class: 'empty' }, 'Hier ist nichts (oder es ist für dieses Profil nicht freigegeben).'));
    list.forEach((b) => grid.append(bookTile(b, { sub: kind === 'series' ? (num(b) !== 9999 ? `Band ${num(b)}` : b.author) : (b.year ? String(b.year) : b.series || '') })));
  }

  // ---------------------------------------------------------------- #/hoerbuch/<id>

  async function renderBook(id) {
    await ready();
    await library();
    const b = await getBook(id);
    const v = C.view();
    v.textContent = '';
    const p = prog(b.id);
    const resume = p && !p.watched && p.pos > 30;

    const poster = el('div', { class: 'dposter ab-poster', style: bgStyle(withW(b.cover, 700)) },
      b.cover ? null : el('div', { class: 'ab-fallback big' }, ico('headphones')),
      el('button', { class: 'bigplay', 'aria-label': resume ? 'Fortsetzen' : 'Abspielen', onclick: () => player.open(b, { full: true }) }, ico('play')));
    if (resume && p.dur) poster.append(el('div', { class: 'bar' }, el('i', { style: { width: `${Math.min(100, (p.pos / p.dur) * 100)}%` } })));

    const authors = b.authors.length
      ? b.authors.flatMap((a, i) => [i ? ', ' : '', el('a', { href: `#/hoerbuecher?autor=${enc(a.id)}&name=${enc(a.name)}` }, a.name)])
      : [b.author || 'Unbekannt'];
    const seriesChips = b.seriesList.length
      ? b.seriesList.map((s) => el('a', { class: 'ab-chip', href: `#/hoerbuecher?serie=${enc(s.id)}&name=${enc(s.name)}` }, ico('layers'), s.sequence ? `${s.name} #${s.sequence}` : s.name))
      : b.series ? [el('span', { class: 'ab-chip' }, ico('layers'), b.series)] : [];

    const actions = el('div', { class: 'actions' },
      el('button', { class: 'btn primary', onclick: () => player.open(b, { from: resume ? p.pos : 0, full: true }) }, ico('play'),
        resume ? `Fortsetzen ab ${fmtClock(p.pos)}` : p?.watched ? 'Nochmal hören' : 'Abspielen'),
      resume ? el('button', { class: 'btn', onclick: () => player.open(b, { from: 0, full: true }) }, ico('restart'), 'Von vorne') : null,
      el('button', { class: `btn${p?.watched ? ' on' : ''}`, onclick: async () => {
        try { await saveProgress(b, 0, !p?.watched); toast(p?.watched ? 'Als ungehört markiert' : 'Als gehört markiert'); rerender(); } catch (err) { toast(err.message); }
      } }, ico('check'), p?.watched ? 'Gehört' : 'Als gehört markieren'));

    const desc = el('div', { class: 'ab-desc' }, b.description || 'Keine Beschreibung.');
    const moreBtn = el('button', { class: 'ab-morebtn hidden', onclick: () => { const open = desc.classList.toggle('open'); moreBtn.textContent = open ? 'Weniger' : 'Mehr'; } }, 'Mehr');

    const info = el('div', { class: 'dinfo' },
      el('h1', {}, b.title),
      b.subtitle ? el('div', { class: 'dsub' }, b.subtitle) : null,
      el('div', { class: 'ab-by' }, ico('user'), el('span', {}, 'von ', ...authors)),
      b.narrator ? el('div', { class: 'ab-by' }, ico('mic'), el('span', {}, `gelesen von ${b.narrator}`)) : null,
      el('div', { class: 'meta big' },
        b.year ? el('span', {}, String(b.year)) : null,
        b.duration ? el('span', {}, fmtDur(b.duration)) : null,
        b.numChapters ? el('span', {}, plural(b.numChapters, 'Kapitel', 'Kapitel')) : null,
        resume ? el('span', { class: 'left' }, `noch ${fmtDur(p.dur - p.pos)}`) : null,
        b.genres.length ? el('span', {}, b.genres.slice(0, 3).join(' · ')) : null),
      seriesChips.length ? el('div', { class: 'ab-chips' }, seriesChips) : null,
      actions,
      el('div', { class: 'ab-descwrap' }, desc, moreBtn));

    const root = el('div', { class: 'detail ab-detail' },
      el('div', { class: 'backdrop ab-blur' }, el('div', { class: 'ab-blur-img', style: bgStyle(withW(b.cover, 400)) })),
      el('div', { class: 'dhead ab-dhead' }, poster, info));
    v.append(root);
    requestAnimationFrame(() => show(moreBtn, desc.scrollHeight > desc.clientHeight + 4));

    // Chapters: click plays from there; the current one follows the player.
    const chapRows = b.chapters.map((c, i) => el('button', { class: 'ab-chap', onclick: () => player.open(b, { from: c.start + 0.01, full: false }) },
      el('span', { class: 'ab-chap-n' }, String(i + 1)),
      el('span', { class: 'ab-chap-t' }, c.title || `Kapitel ${i + 1}`),
      el('span', { class: 'ab-chap-s' }, fmtClock(c.start)),
      el('span', { class: 'ab-chap-d' }, fmtDur(Math.max(0, (c.end || b.duration) - c.start)))));
    const markChapters = () => {
      const pp = prog(b.id);
      const here = player.book?.id === b.id ? player.time : pp && !pp.watched ? pp.pos : -1;
      const cur = here >= 0 ? chapterIndex(b, here) : -1;
      chapRows.forEach((r, i) => {
        r.classList.toggle('done', !!pp?.watched || (here >= 0 && i < cur));
        r.classList.toggle('now', i === cur && player.book?.id === b.id);
        r.classList.toggle('mark', i === cur);
      });
    };
    markChapters();
    root.append(el('section', { class: 'dsec ab-chapters' }, el('h3', {}, ico('list'), 'Kapitel', el('span', { class: 'ab-count' }, String(b.chapters.length))), el('div', { class: 'ab-chaplist' }, chapRows)));
    let last = -2;
    const off = player.on(() => {
      if (!root.isConnected) { off(); return; }
      const now = player.book?.id === b.id ? chapterIndex(b, player.time) : -1;
      if (now !== last) { last = now; markChapters(); }
    });

    // More from the series and the author.
    const s0 = b.seriesList[0];
    if (s0) {
      api(`/abs/items?${libQ()}&filter=${enc(`series.${s0.id}`)}&limit=50`).then((j) => {
        const others = j.results.filter((x) => x.id !== b.id);
        if (others.length) root.append(el('section', { class: 'dsec' }, el('h3', {}, ico('layers'), `Mehr aus „${s0.name}“`), el('div', { class: 'scroller flush' }, others.map((x) => bookTile(x, { sub: x.series })))));
      }).catch(() => {});
    }
    const a0 = b.authors[0];
    if (a0) {
      api(`/abs/items?${libQ()}&filter=${enc(`authors.${a0.id}`)}&limit=50`).then((j) => {
        const others = j.results.filter((x) => x.id !== b.id && !(s0 && x.series.includes(s0.name))); // the series has its own row
        if (others.length) root.append(el('section', { class: 'dsec' }, el('h3', {}, ico('user'), `Mehr von ${a0.name}`), el('div', { class: 'scroller flush' }, others.map((x) => bookTile(x, { sub: x.year ? String(x.year) : x.author })))));
      }).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- Anfragen (ReadMeABook, or Prowlarr as fallback)

  async function renderRequests(page) {
    const mode = AB.info.audiobookRequests;
    const input = el('input', { type: 'search', class: 'ab-search', autocomplete: 'off', 'aria-label': 'Suchen',
      placeholder: mode === 'rmab' ? 'Welches Hörbuch fehlt dir? Titel oder Autor …' : 'Release suchen: Titel oder Autor …' });
    const results = el('div', { class: 'ab-reqresults' });
    const list = el('div', { class: 'ab-reqlist' });
    const refresh = el('button', { class: 'btn small glass', onclick: () => loadList() }, ico('refresh'), 'Aktualisieren');
    page.append(
      el('p', { class: 'muted ab-hint' }, mode === 'rmab'
        ? 'Anfragen gehen an ReadMeABook: Es sucht das Hörbuch über Prowlarr, lädt es herunter und legt es in Audiobookshelf ab. Danach taucht es hier in der Bibliothek auf.'
        : 'ReadMeABook ist nicht eingerichtet, darum wird direkt über Prowlarr gesucht (Kategorie Hörbücher). „Herunterladen“ schickt den Release an den Download-Client in Prowlarr.'),
      el('form', { class: 'ab-searchbar', onsubmit: (e) => { e.preventDefault(); search(); } }, ico('search'), input, el('button', { class: 'btn small primary' }, 'Suchen')),
      results,
      el('section', { class: 'ab-reqsec' }, el('div', { class: 'ab-allhead' }, el('h3', {}, ico('inbox'), mode === 'rmab' ? 'Anfragen' : 'Zuletzt heruntergeladen'), refresh), list));

    let seq = 0; let timer;
    input.addEventListener('input', () => { clearTimeout(timer); if (input.value.trim().length >= 3) timer = setTimeout(search, 700); });
    async function search() {
      clearTimeout(timer);
      const q = input.value.trim(); const my = ++seq;
      if (!q) { results.textContent = ''; return; }
      results.textContent = '';
      results.append(el('div', { class: 'ab-loading' }, el('span', { class: 'ab-spin' }), mode === 'rmab' ? 'Suche bei Audible …' : 'Frage die Indexer ab …'));
      try {
        if (mode === 'rmab') {
          const j = await api(`/rmab/search?q=${enc(q)}`);
          if (my !== seq) return;
          results.textContent = '';
          if (!j.results.length) results.append(el('div', { class: 'empty' }, `Nichts gefunden für „${q}“.`));
          j.results.forEach((r) => results.append(rmabCard(r)));
        } else {
          const list2 = await api(`/prowlarr/search?q=${enc(q)}`);
          if (my !== seq) return;
          results.textContent = '';
          if (!list2.length) results.append(el('div', { class: 'empty' }, `Keine Releases gefunden für „${q}“.`));
          list2.forEach((r) => results.append(releaseCard(r)));
        }
      } catch (err) {
        if (my !== seq) return;
        results.textContent = '';
        results.append(el('div', { class: 'empty bad' }, err.message));
      }
    }

    function rmabCard(r) {
      let act;
      if (r.available) act = el('span', { class: 'ab-status good' }, ico('check'), 'In der Bibliothek');
      else if (r.requested) act = el('span', { class: `ab-status ${statusTone(r.status)}` }, ico('clock'), STATUS[r.status] || 'Angefragt');
      else {
        act = el('button', { class: 'btn small primary', onclick: async () => {
          act.disabled = true;
          try {
            await api('/rmab/requests', { method: 'POST', body: { asin: r.asin, title: r.title, author: r.author, narrator: r.narrator, description: r.description, coverArtUrl: r.coverArtUrl } });
            act.replaceWith(el('span', { class: 'ab-status busy' }, ico('clock'), 'Angefragt'));
            toast(`Angefragt: ${r.title}`);
            loadList();
          } catch (err) { act.disabled = false; toast(err.message); }
        } }, ico('plus'), 'Anfragen');
      }
      return el('div', { class: 'ab-req' },
        el('div', { class: 'ab-req-cover', style: bgStyle(r.cover) }, r.cover ? null : ico('book')),
        el('div', { class: 'ab-req-body' },
          el('b', {}, r.title),
          el('div', { class: 'muted small' }, [r.author, r.narrator ? `gelesen von ${r.narrator}` : ''].filter(Boolean).join(' · ')),
          el('div', { class: 'muted small' }, [r.minutes ? fmtDur(r.minutes * 60) : '', r.released ? r.released.slice(0, 4) : '',
            r.series ? `${r.series}${r.seriesPart ? ` #${r.seriesPart}` : ''}` : '', r.rating ? `★ ${String(r.rating.toFixed(1)).replace('.', ',')}` : ''].filter(Boolean).join(' · '))),
        el('div', { class: 'ab-req-act' }, act));
    }

    function releaseCard(r) {
      let armed = false; let t;
      const btn = el('button', { class: 'btn small primary', onclick: async () => {
        if (!armed) { armed = true; btn.lastChild.textContent = 'Wirklich laden?'; t = setTimeout(() => { armed = false; btn.lastChild.textContent = 'Herunterladen'; }, 4000); return; }
        clearTimeout(t); btn.disabled = true;
        try {
          await api('/prowlarr/grab', { method: 'POST', body: { guid: r.guid, indexerId: r.indexerId, title: r.title } });
          btn.replaceWith(el('span', { class: 'ab-status good' }, ico('check'), 'Gesendet'));
          toast('An den Download-Client geschickt');
          loadList();
        } catch (err) { btn.disabled = false; armed = false; btn.lastChild.textContent = 'Herunterladen'; toast(err.message); }
      } }, ico('download'), el('span', {}, 'Herunterladen'));
      const peers = r.protocol === 'torrent' ? `${r.seeders ?? '?'} Seeder` : r.grabs != null ? `${r.grabs}× geladen` : '';
      return el('div', { class: 'ab-req ab-release' },
        el('div', { class: 'ab-req-cover small' }, ico(r.protocol === 'torrent' ? 'layers' : 'download')),
        el('div', { class: 'ab-req-body' },
          el('b', { class: 'ab-reltitle' }, r.title),
          el('div', { class: 'muted small' }, [r.indexer, r.protocol === 'torrent' ? 'Torrent' : r.protocol === 'usenet' ? 'Usenet' : r.protocol, fmtSize(r.size), peers, r.date ? ago(r.date) : ''].filter(Boolean).join(' · '))),
        el('div', { class: 'ab-req-act' }, btn));
    }

    async function loadList() {
      try {
        if (mode === 'rmab') {
          const j = await api('/rmab/requests');
          list.textContent = '';
          if (!j.requests.length) list.append(el('div', { class: 'empty' }, 'Noch keine Anfragen.'));
          j.requests.forEach((r) => {
            const busy = ['downloading', 'processing'].includes(r.status);
            list.append(el('div', { class: 'ab-req' },
              el('div', { class: 'ab-req-cover', style: bgStyle(r.cover) }, r.cover ? null : ico('book')),
              el('div', { class: 'ab-req-body' },
                el('b', {}, r.title || 'Unbekannt'),
                el('div', { class: 'muted small' }, [r.author, r.by ? `angefragt von ${r.by}` : '', r.created ? ago(r.created) : ''].filter(Boolean).join(' · ')),
                busy && r.progress > 0 ? el('div', { class: 'ab-reqbar' }, el('i', { style: { width: `${Math.min(100, r.progress)}%` } })) : null,
                r.error ? el('div', { class: 'small ab-err' }, r.error) : null),
              el('div', { class: 'ab-req-act' }, el('span', { class: `ab-status ${statusTone(r.status)}` },
                ico(statusTone(r.status) === 'good' ? 'check' : statusTone(r.status) === 'bad' ? 'x' : busy ? 'download' : 'clock'),
                `${STATUS[r.status] || r.status}${busy && r.progress > 0 && r.progress < 100 ? ` ${Math.round(r.progress)} %` : ''}`))));
          });
        } else {
          const rows = await api('/prowlarr/requests');
          list.textContent = '';
          if (!rows.length) list.append(el('div', { class: 'empty' }, 'Noch nichts heruntergeladen.'));
          rows.forEach((r) => list.append(el('div', { class: 'ab-req' },
            el('div', { class: 'ab-req-cover small' }, ico('download')),
            el('div', { class: 'ab-req-body' }, el('b', { class: 'ab-reltitle' }, r.title), el('div', { class: 'muted small' }, `von ${r.by} · ${ago(r.at)}`)))));
        }
      } catch (err) {
        if (C.QUIET.has(err.message)) return;
        list.textContent = '';
        list.append(el('div', { class: 'empty bad' }, err.message));
      }
    }
    loadList();
    input.focus();
  }

  // ---------------------------------------------------------------- player

  function chapterIndex(b, t) {
    const cs = b.chapters || [];
    let i = 0;
    for (let k = 0; k < cs.length; k++) if (cs[k].start <= t + 0.25) i = k;
    return i;
  }

  const player = {
    book: null, ti: 0, srcBook: null, pendingSeek: null, idlePos: 0, playing: false, buffering: false,
    rate: Math.min(2, Math.max(0.8, Number(localStorage.getItem('ab.rate')) || 1)),
    vol: Math.min(100, Math.max(0, Number(localStorage.getItem('ab.volume') ?? 100))),
    sleep: null, audio: null, ctx: null, analyser: null, graphFailed: false, lastSave: 0, lastChapter: -1, lastPosState: 0,
    listeners: new Set(),
    // Playing on a network speaker (Sonos, DLNA): this page is only the remote control, the server follows the speaker.
    remote: null, remoteTimer: null,

    on(f) { this.listeners.add(f); return () => this.listeners.delete(f); },
    emit() { for (const f of [...this.listeners]) { try { f(); } catch (err) { console.error(err); } } },

    ensureAudio() {
      if (this.audio) return this.audio;
      const a = new Audio();
      a.preload = 'auto';
      a.setAttribute('x-webkit-airplay', 'allow');
      this.audio = a;
      this.applyVol();
      a.addEventListener('play', () => { this.playing = true; this.emit(); });
      a.addEventListener('pause', () => { this.playing = false; this.save(); this.emit(); });
      a.addEventListener('waiting', () => { this.buffering = true; this.emit(); });
      a.addEventListener('playing', () => { this.buffering = false; this.emit(); });
      a.addEventListener('canplay', () => { this.buffering = false; this.emit(); });
      a.addEventListener('timeupdate', () => this.tick());
      a.addEventListener('ended', () => this.trackEnded());
      a.addEventListener('loadedmetadata', () => {
        a.playbackRate = this.rate;
        if (this.pendingSeek != null) { const s = this.pendingSeek; this.pendingSeek = null; try { a.currentTime = s; } catch { /* ignore */ } }
      });
      a.addEventListener('error', () => {
        if (!this.book || !a.getAttribute('src')) return;
        this.playing = false; this.buffering = false;
        toast('Das Hörbuch konnte nicht geladen werden.');
        this.emit();
      });
      return a;
    },
    // Web Audio graph for the visualizer. Same origin (CINX pipes the files), so the analyser gets real data.
    setupGraph() {
      if (this.ctx || this.graphFailed) return;
      // iPhone/iPad: a Web Audio graph would stop the sound in the background and keep it off AirPlay.
      if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) { this.graphFailed = true; return; }
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC();
        const src = this.ctx.createMediaElementSource(this.audio);
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 512;
        this.analyser.smoothingTimeConstant = 0.78;
        src.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);
      } catch (err) { this.graphFailed = true; this.analyser = null; console.warn('Visualizer ohne Web Audio:', err); }
    },

    get loaded() { return !!this.book && this.srcBook === this.book.id; },
    get time() {
      if (!this.book) return 0;
      if (this.remote) return Math.min(this.book.duration, this.remote.pos + (this.remote.state === 'playing' ? (Date.now() - this.remote.at) / 1000 : 0));
      if (!this.loaded) return this.idlePos || 0;
      const t = this.book.tracks[this.ti];
      return (t ? t.start : 0) + (this.pendingSeek ?? this.audio.currentTime ?? 0);
    },
    trackAt(t) { const ts = this.book.tracks; let i = ts.length - 1; while (i > 0 && ts[i].start > t + 0.01) i--; return Math.max(0, i); },
    chapterIdx(t = this.time) { return this.book ? chapterIndex(this.book, t) : 0; },
    chapter(i = this.chapterIdx()) {
      const b = this.book; const c = b.chapters[i];
      return c ? { ...c, end: c.end || (b.chapters[i + 1]?.start ?? b.duration) } : { start: 0, end: b.duration, title: b.title };
    },

    load(t, autoplay) {
      if (this.remote) { this.rcmd('seek', { pos: t, play: !!autoplay }, { pos: t, state: autoplay ? 'loading' : 'paused' }); return; }
      const b = this.book; const a = this.ensureAudio();
      if (!b.tracks.length) { toast('Dieses Hörbuch hat keine Audiodateien.'); return; }
      t = Math.max(0, Math.min(t, Math.max(0, b.duration - 0.5)));
      const i = this.trackAt(t); const local = t - b.tracks[i].start;
      if (!this.loaded || i !== this.ti) {
        this.ti = i; this.srcBook = b.id; this.pendingSeek = local;
        a.src = `/abs/audio/${enc(b.id)}/${enc(b.tracks[i].ino)}`;
        a.load();
      } else if (a.readyState < 1) this.pendingSeek = local;
      else a.currentTime = local;
      if (autoplay) this.play();
      this.positionState(true);
      this.emit();
    },

    async open(bk, { from, full = false } = {}) {
      let b = bk;
      try { if (!b.tracks) b = await getBook(b.id); } catch (err) { toast(err.message); return; }
      const same = this.book?.id === b.id;
      if (this.book && !same) this.save();
      if (!same) { this.book = b; this.lastChapter = -1; this.idlePos = 0; this.srcBook = null; }
      const p = prog(b.id);
      let start = from ?? (same ? this.time : p && !p.watched ? p.pos : 0);
      if (start >= b.duration - 1) start = 0;
      localStorage.setItem('ab.last', b.id);
      ui.ensure();
      this.media();
      if (this.remote && !same) { this.toSpeaker({ id: this.remote.id, name: this.remote.name }, start); if (full) ui.openNow(); return; }
      this.load(start, true);
      if (full) ui.openNow();
    },
    async restore() {
      try {
        const r = await api('/api/speakers/mine');
        if (r.bookId && !this.book) {
          const b = await getBook(r.bookId);
          this.book = b; this.srcBook = null; this.idlePos = r.pos || 0;
          this.applyRemote(r);
          ui.ensure(); this.media(); this.emit();
          return;
        }
      } catch { /* no speakers */ }
      const id = localStorage.getItem('ab.last');
      if (!id || this.book) return;
      const p = prog(id);
      if (!p || p.watched) return;
      try {
        const b = await getBook(id);
        if (this.book) return;
        this.book = b; this.idlePos = p.pos || 0; this.srcBook = null;
        ui.ensure(); this.media(); this.emit();
      } catch { localStorage.removeItem('ab.last'); }
    },

    play() {
      if (!this.book) return;
      if (this.remote) { this.rcmd('play', {}, { state: 'loading' }); return; }
      const a = this.ensureAudio();
      if (!this.loaded) { this.load(this.idlePos || 0, true); return; }
      this.setupGraph();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      clearInterval(this.fadeTimer); this.applyVol();
      a.playbackRate = this.rate;
      const pr = a.play();
      if (pr) pr.catch((err) => { if (err.name === 'NotAllowedError') toast('Zum Abspielen bitte nochmal tippen'); });
    },
    pause() {
      if (this.remote) { this.rcmd('pause', {}, { pos: this.time, state: 'paused' }); return; }
      if (this.audio && !this.audio.paused) this.audio.pause();
    },
    toggle() {
      if (!this.book) return;
      if (this.remote) { if (this.remote.state === 'playing' || this.remote.state === 'loading') this.pause(); else this.play(); return; }
      if (this.audio && !this.audio.paused) this.pause();
      else if (this.loaded && this.time >= this.book.duration - 1) this.load(0, true);
      else this.play();
    },
    seek(t) { if (this.book) this.load(t, this.playing || this.buffering); },
    skip(d) { this.seek(this.time + d); },
    prevChapter() {
      const i = this.chapterIdx(); const c = this.chapter(i);
      this.seek(this.time - c.start > 3 || i === 0 ? c.start : this.chapter(i - 1).start);
    },
    nextChapter() {
      const i = this.chapterIdx();
      if (i + 1 < this.book.chapters.length) this.seek(this.chapter(i + 1).start + 0.01);
    },
    trackEnded() {
      const b = this.book;
      if (!b) return;
      if (this.ti + 1 < b.tracks.length) { this.load(b.tracks[this.ti + 1].start, true); return; }
      this.playing = false;
      saveProgress(b, 0, true).catch(() => {});
      toast(`„${b.title}“ fertig gehört`);
      this.emit();
    },
    setRate(r) {
      if (this.remote && r !== 1) { toast('Lautsprecher spielen nur in normalem Tempo.'); return; }
      this.rate = r;
      localStorage.setItem('ab.rate', String(r));
      if (this.audio) this.audio.playbackRate = r;
      this.positionState(true);
      this.emit();
    },
    setSleep(v) {
      clearInterval(this.fadeTimer);
      this.applyVol();
      if (v == null) { this.sleep = null; toast('Schlaf-Timer aus'); }
      else if (v === 'chapter') { this.sleep = { mode: 'chapter', chapter: this.chapterIdx() }; toast('Stoppt am Ende des Kapitels'); }
      else { this.sleep = { mode: 'time', until: Date.now() + v * 60000 }; toast(`Schlaf-Timer: ${v} Min.`); }
      this.emit();
    },
    sleepLeft() { return this.sleep?.mode === 'time' ? Math.max(0, (this.sleep.until - Date.now()) / 1000) : null; },
    fadeOut() {
      if (this.remote) { this.pause(); toast('Gute Nacht. Der Schlaf-Timer hat pausiert.'); return; }
      const a = this.audio; let v = 1;
      clearInterval(this.fadeTimer);
      this.fadeTimer = setInterval(() => {
        v -= 0.05;
        if (v <= 0) { clearInterval(this.fadeTimer); this.pause(); this.applyVol(); toast('Gute Nacht. Der Schlaf-Timer hat pausiert.'); return; }
        this.applyVol(Math.max(0, v));
      }, 200);
    },
    tick() {
      if (!this.book) return;
      const ci = this.chapterIdx();
      if (this.sleep && this.playing) {
        if (this.sleep.mode === 'time' && Date.now() >= this.sleep.until) { this.sleep = null; this.fadeOut(); }
        else if (this.sleep.mode === 'chapter' && ci !== this.sleep.chapter) { this.sleep = null; this.pause(); this.seek(this.chapter(ci).start); toast('Kapitel zu Ende. Gute Nacht.'); }
      }
      if (ci !== this.lastChapter) { this.lastChapter = ci; this.media(); }
      if (this.playing && Date.now() - this.lastSave > 15000) this.save();
      this.positionState(false);
      this.emit();
    },
    save(keepalive = false) {
      const b = this.book;
      if (!b || !this.loaded || this.remote) return; // on a speaker the server saves
      const pos = this.time;
      if (pos < 1) return;
      this.lastSave = Date.now();
      const key = keyOf(b.id);
      const prev = C.progress.data[key];
      C.progress.data[key] = { ...(prev || {}), pos, dur: b.duration, watched: pos >= b.duration - 30, at: Date.now(), title: b.title, series: b.author };
      const body = { key, pos: Math.round(pos * 10) / 10, dur: b.duration, title: b.title, series: b.author };
      if (keepalive) {
        try { fetch('/api/progress', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'X-CINX': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { /* page is going away */ }
        return;
      }
      api('/api/progress', { method: 'POST', body }).then((v) => { C.progress.data[key] = v; }).catch(() => {});
    },
    stop(saveIt = true) {
      if (this.remote) { api('/api/speakers/cmd', { method: 'POST', body: { speaker: this.remote.id, action: 'stop' } }).catch(() => {}); this.endRemote(); }
      if (saveIt) this.save();
      if (this.audio) { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); }
      this.book = null; this.srcBook = null; this.playing = false; this.sleep = null;
      localStorage.removeItem('ab.last');
      if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; try { navigator.mediaSession.playbackState = 'none'; } catch { /* old */ } }
      ui.closeNow();
      this.emit();
    },

    // ---- network speakers
    applyRemote(v) {
      if (!v || !v.speaker) return this.endRemote(true);
      this.remote = { id: v.speaker.id, name: v.speaker.name, pos: v.pos, state: v.state, volume: v.volume, at: Date.now() };
      this.playing = v.state === 'playing' || v.state === 'loading';
      this.buffering = v.state === 'loading';
      if (!this.remoteTimer) {
        this.remoteTimer = setInterval(() => {
          if (!this.remote) return;
          this.tick();
          if (Date.now() - (this.remote.polled || 0) >= 2000 && !this.remote.busy) {
            this.remote.polled = Date.now();
            api(`/api/speakers/status?speaker=${encodeURIComponent(this.remote.id)}`).then((r) => { if (this.remote && !this.remote.busy) this.applyRemote(r); }).catch(() => {});
          }
        }, 1000);
      }
      this.emit();
    },
    endRemote(byServer = false) {
      const r = this.remote;
      if (!r) return;
      clearInterval(this.remoteTimer); this.remoteTimer = null;
      this.idlePos = r.pos; this.remote = null; this.srcBook = null; this.playing = false; this.buffering = false;
      if (byServer) toast(`${r.name}: Wiedergabe beendet`);
      this.emit();
    },
    async rcmd(action, body = {}, optimistic = {}) {
      const r = this.remote;
      if (!r) return;
      Object.assign(r, optimistic, { at: Date.now(), busy: true });
      this.playing = r.state === 'playing' || r.state === 'loading'; this.buffering = r.state === 'loading';
      this.emit();
      try { const v = await api('/api/speakers/cmd', { method: 'POST', body: { speaker: r.id, action, ...body } }); if (this.remote === r) { r.busy = false; this.applyRemote(v); } }
      catch (err) { r.busy = false; toast(err.message); }
    },
    async toSpeaker(sp, from = this.time) {
      const b = this.book;
      if (!b) return;
      if (this.audio && !this.audio.paused) this.audio.pause();
      this.save();
      clearInterval(this.fadeTimer);
      if (this.rate !== 1) this.setRate(1);
      this.remote = { id: sp.id, name: sp.name, pos: from, state: 'loading', at: Date.now(), busy: true };
      this.playing = true; this.buffering = true; this.emit();
      try {
        const v = await api('/api/speakers/play', { method: 'POST', body: { speaker: sp.id, bookId: b.id, pos: from } });
        this.remote.busy = false;
        this.applyRemote(v);
        toast(`Spielt auf ${sp.name}`);
      } catch (err) { toast(err.message); this.remote.busy = false; this.endRemote(); this.load(from, false); }
    },
    toDevice() {
      const r = this.remote;
      if (!r) return;
      const t = this.time;
      api('/api/speakers/cmd', { method: 'POST', body: { speaker: r.id, action: 'stop' } }).catch(() => {});
      this.endRemote();
      this.load(t, true);
    },
    // Volume 0–100: on a network speaker its own volume, here the one of this page (times the sleep fade f).
    setVolume(v) {
      v = Math.min(100, Math.max(0, Math.round(v)));
      if (this.remote) { this.rcmd('volume', { volume: v }, { volume: v }); return; }
      this.vol = v;
      localStorage.setItem('ab.volume', String(v));
      this.applyVol();
      this.emit();
    },
    applyVol(f = 1) { if (this.audio) this.audio.volume = (this.vol / 100) * f; },
    get volume() { return this.remote ? (this.remote.volume ?? 30) : this.vol; },
    // iPhone/iPad ignore a page's volume: there only the hardware buttons work.
    get canVolume() { return !!this.remote || !/iPad|iPhone|iPod/.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },

    // Lock screen / headphone buttons.
    media() {
      if (!('mediaSession' in navigator) || !this.book) return;
      const b = this.book; const c = this.chapter();
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: c.title || b.title, artist: b.author, album: b.title,
          artwork: b.cover ? [{ src: new URL(withW(b.cover, 512), location.href).href, sizes: '512x512', type: 'image/jpeg' }] : [],
        });
      } catch { /* unsupported */ }
      if (this.msReady) return;
      this.msReady = true;
      const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported action */ } };
      set('play', () => this.play());
      set('pause', () => this.pause());
      set('stop', () => this.stop());
      set('seekbackward', (d) => this.skip(-(d.seekOffset || 30)));
      set('seekforward', (d) => this.skip(d.seekOffset || 30));
      set('previoustrack', () => this.prevChapter());
      set('nexttrack', () => this.nextChapter());
      set('seekto', (d) => this.seek(d.seekTime));
    },
    positionState(force) {
      if (!('mediaSession' in navigator) || !this.book) return;
      try { navigator.mediaSession.playbackState = this.playing ? 'playing' : 'paused'; } catch { /* old */ }
      if (!force && Date.now() - this.lastPosState < 5000) return;
      this.lastPosState = Date.now();
      try { navigator.mediaSession.setPositionState({ duration: this.book.duration, playbackRate: this.rate, position: Math.min(this.time, this.book.duration) }); } catch { /* old */ }
    },
  };

  // ---------------------------------------------------------------- cover colours

  const DEFAULT_COLORS = ['rgb(255, 61, 46)', 'rgb(255, 178, 56)', 'rgb(255, 106, 43)'];
  const palettes = new Map();
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min; const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  }
  function coverColors(b) {
    if (!b?.cover) return Promise.resolve(DEFAULT_COLORS);
    if (palettes.has(b.id)) return palettes.get(b.id);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = 48; c.height = 48;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0, 48, 48);
          const d = g.getImageData(0, 0, 48, 48).data;
          const buckets = new Map();
          for (let i = 0; i < d.length; i += 4) {
            const [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
            if (l < 0.07 || l > 0.96) continue;
            const k = s < 0.18 ? 'grau' : Math.round(h * 12) % 12;
            const w = (0.12 + s * (1 - Math.abs(l - 0.5) * 1.5)) * (k === 'grau' ? 0.3 : 1);
            const e = buckets.get(k) || { w: 0, r: 0, g: 0, b: 0 };
            e.w += w; e.r += d[i] * w; e.g += d[i + 1] * w; e.b += d[i + 2] * w;
            buckets.set(k, e);
          }
          const top = [...buckets.values()].sort((x, y) => y.w - x.w).slice(0, 3).map((e) => [e.r / e.w, e.g / e.w, e.b / e.w]);
          if (!top.length) { resolve(DEFAULT_COLORS); return; }
          while (top.length < 3) top.push(top[top.length - 1].map((v) => v * 0.7));
          resolve(top.map(([r, g2, bl]) => `rgb(${Math.round(r)}, ${Math.round(g2)}, ${Math.round(bl)})`));
        } catch { resolve(DEFAULT_COLORS); }
      };
      img.onerror = () => resolve(DEFAULT_COLORS);
      img.src = withW(b.cover, 160);
    });
    palettes.set(b.id, p);
    return p;
  }

  // ---------------------------------------------------------------- mini bar and "Läuft gerade"

  const ui = {
    built: false, nowOpen: false, colors: DEFAULT_COLORS, colorBook: null, raf: 0, levels: [], buf: null,

    ensure() {
      if (this.built) return;
      this.built = true;
      this.buildMini();
      this.buildNow();
      player.on(() => this.update());
    },

    buildMini() {
      const m = {};
      m.cover = el('button', { class: 'ab-mini-cover', 'aria-label': 'Läuft gerade öffnen', onclick: () => this.openNow() });
      m.title = el('div', { class: 'ab-mini-title' });
      m.chap = el('div', { class: 'ab-mini-chap' });
      m.play = el('button', { class: 'ab-mini-play', 'aria-label': 'Abspielen', onclick: () => player.toggle() });
      m.fill = el('i');
      m.time = el('div', { class: 'ab-mini-time' });
      const bar = el('div', { class: 'ab-mini-prog', title: 'Im Kapitel springen', onclick: (e) => {
        const r = bar.getBoundingClientRect(); const c = player.chapter();
        player.seek(c.start + ((e.clientX - r.left) / r.width) * (c.end - c.start));
      } }, m.fill);
      this.mini = m;
      this.miniEl = el('div', { id: 'abMini', class: 'ab-mini hidden', role: 'region', 'aria-label': 'Hörbuch-Player' },
        bar, m.cover,
        el('button', { class: 'ab-mini-text', onclick: () => this.openNow(), 'aria-label': 'Läuft gerade öffnen' }, m.title, m.chap),
        el('div', { class: 'ab-mini-ctrl' },
          el('button', { class: 'ab-mini-btn ab-skip', 'aria-label': '30 Sekunden zurück', title: '30 Sekunden zurück', onclick: () => player.skip(-30) }, ico('back15'), el('span', {}, '30')),
          m.play,
          el('button', { class: 'ab-mini-btn ab-skip', 'aria-label': '30 Sekunden vor', title: '30 Sekunden vor', onclick: () => player.skip(30) }, ico('fwd15'), el('span', {}, '30'))),
        m.time,
        el('button', { class: 'ab-mini-btn ab-xs-hide', 'aria-label': 'Vollbild', title: 'Läuft gerade', onclick: () => this.openNow() }, ico('chevronDown')),
        el('button', { class: 'ab-mini-btn', 'aria-label': 'Wiedergabe beenden', title: 'Wiedergabe beenden', onclick: () => player.stop() }, ico('x')));
      document.body.append(this.miniEl);
    },

    buildNow() {
      const n = {};
      n.canvas = el('canvas', { class: 'ab-viz', 'aria-hidden': 'true' });
      n.cover = el('div', { class: 'ab-now-cover' });
      n.headTitle = el('b');
      n.chapTitle = el('h2', { class: 'ab-now-chap' });
      n.bookLine = el('div', { class: 'ab-now-book' });
      n.seek = el('input', { type: 'range', class: 'ab-seek', min: 0, max: 1000, value: 0, step: 1, 'aria-label': 'Position im Kapitel' });
      n.tl = el('span'); n.tr = el('span');
      n.total = el('div', { class: 'ab-now-total' });
      n.play = el('button', { class: 'ab-now-play', 'aria-label': 'Abspielen', onclick: () => player.toggle() });
      n.rateBtn = el('button', { class: 'ab-pill', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); this.menu('rate'); } }, ico('gauge'), el('span'));
      n.sleepBtn = el('button', { class: 'ab-pill', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); this.menu('sleep'); } }, ico('sleep'), el('span'));
      n.chapBtn = el('button', { class: 'ab-pill', onclick: () => this.togglePanel() }, ico('list'), el('span', {}, 'Kapitel'));
      n.volBtn = el('button', { class: 'ab-pill', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); this.menu('volume'); } }, ico('volume'), el('span'));
      // Stop: ends the playback here or on the speaker and closes the player.
      n.stopBtn = el('button', { class: 'ab-pill', title: 'Wiedergabe beenden', onclick: () => { this.closeNow(); player.stop(); } }, ico('stop'), el('span', {}, 'Beenden'));
      // Continue on a CINX TV: it plays on its own, this page stops.
      n.castBtn = el('button', { class: 'ab-pill', onclick: (e) => {
        e.stopPropagation();
        const b = player.book; if (!b) return;
        C.castMenu(e.currentTarget, () => ({ kind: 'audiobook', key: `audiobook:${b.id}`, title: b.title, pos: player.time }), () => player.stop());
      } }, ico('tv'), el('span', {}, 'Auf TV'));
      n.spkBtn = el('button', { class: 'ab-pill', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); this.menu('speaker'); } }, ico('volume'), el('span', {}, 'Lautsprecher'));
      n.pop = el('div', { class: 'ab-pop hidden', role: 'menu' });
      n.list = el('div', { class: 'ab-panel-list' });
      n.panel = el('aside', { class: 'ab-panel', 'aria-label': 'Kapitel' },
        el('div', { class: 'ab-panel-head' }, el('b', {}, 'Kapitel'), el('button', { class: 'ab-now-icon', 'aria-label': 'Kapitel schliessen', onclick: () => this.togglePanel(false) }, ico('x'))), n.list);

      let dragging = false;
      n.seek.addEventListener('input', () => {
        dragging = true;
        const c = player.chapter(); const len = c.end - c.start; const t = (n.seek.value / 1000) * len;
        n.tl.textContent = fmtClock(t); n.tr.textContent = `-${fmtClock(len - t)}`;
        n.seek.style.setProperty('--p', `${n.seek.value / 10}%`);
      });
      n.seek.addEventListener('change', () => {
        const c = player.chapter();
        dragging = false;
        player.seek(c.start + (n.seek.value / 1000) * (c.end - c.start));
      });
      n.isDragging = () => dragging;

      this.now = n;
      this.nowEl = el('div', { id: 'abNow', class: 'ab-now hidden', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Läuft gerade' },
        el('div', { class: 'ab-now-bg' }, el('i', { class: 'b1' }), el('i', { class: 'b2' }), el('i', { class: 'b3' })),
        el('div', { class: 'ab-now-inner' },
          el('div', { class: 'ab-now-head' },
            el('button', { class: 'ab-now-icon', 'aria-label': 'Verkleinern', title: 'Verkleinern', onclick: () => this.closeNow() }, ico('chevronDown')),
            el('div', { class: 'ab-now-headt' }, el('small', {}, 'Läuft gerade'), n.headTitle),
            el('button', { class: 'ab-now-icon', 'aria-label': 'Zum Hörbuch', title: 'Zum Hörbuch', onclick: () => { const id = player.book?.id; this.closeNow(); if (id) location.hash = `#/hoerbuch/${id}`; } }, ico('info'))),
          el('div', { class: 'ab-now-stage' }, n.canvas, n.cover),
          el('div', { class: 'ab-now-meta' }, n.chapTitle, n.bookLine),
          el('div', { class: 'ab-now-seek' }, n.seek, el('div', { class: 'ab-now-times' }, n.tl, n.tr)),
          el('div', { class: 'ab-now-ctrl' },
            el('button', { class: 'ab-now-icon', 'aria-label': 'Vorheriges Kapitel', title: 'Vorheriges Kapitel', onclick: () => player.prevChapter() }, ico('skipBack')),
            el('button', { class: 'ab-now-icon ab-skip', 'aria-label': '30 Sekunden zurück', title: '30 Sekunden zurück', onclick: () => player.skip(-30) }, ico('back15'), el('span', {}, '30')),
            n.play,
            el('button', { class: 'ab-now-icon ab-skip', 'aria-label': '30 Sekunden vor', title: '30 Sekunden vor', onclick: () => player.skip(30) }, ico('fwd15'), el('span', {}, '30')),
            el('button', { class: 'ab-now-icon', 'aria-label': 'Nächstes Kapitel', title: 'Nächstes Kapitel', onclick: () => player.nextChapter() }, ico('skipForward'))),
          el('div', { class: 'ab-now-extra' }, n.rateBtn, n.sleepBtn, n.chapBtn, n.volBtn, n.spkBtn, n.castBtn, n.stopBtn, n.pop),
          n.total),
        n.panel);
      document.body.append(this.nowEl);
      document.addEventListener('click', (e) => { if (!n.pop.contains(e.target)) show(n.pop, false); });
      window.addEventListener('resize', () => { this.sized = false; });
    },

    menu(kind) {
      const n = this.now; const pop = n.pop;
      if (!pop.classList.contains('hidden') && pop.dataset.kind === kind) { show(pop, false); return; }
      pop.dataset.kind = kind;
      pop.textContent = '';
      const opt = (label, on, fn) => el('button', { class: `ab-pop-opt${on ? ' on' : ''}`, role: 'menuitemradio', 'aria-checked': on ? 'true' : 'false', onclick: () => { fn(); show(pop, false); } }, on ? ico('check') : el('i', { class: 'ab-pop-gap' }), label);
      if (kind === 'speaker') this.speakerMenu(pop, opt);
      else if (kind === 'volume') {
        pop.append(el('div', { class: 'ab-pop-h' }, player.remote ? `Lautstärke · ${player.remote.name}` : 'Lautstärke'));
        if (!player.canVolume) pop.append(el('div', { class: 'ab-pop-note' }, 'Auf iPhone und iPad regelst du die Lautstärke mit den Tasten am Gerät.'));
        else {
          const val = el('b', { class: 'ab-vol-val' }, String(player.volume));
          const vol = el('input', { type: 'range', min: 0, max: 100, step: player.remote ? 2 : 1, value: player.volume, class: 'ab-vol', 'aria-label': 'Lautstärke' });
          vol.addEventListener('click', (e) => e.stopPropagation());
          vol.addEventListener('input', () => { val.textContent = vol.value; if (!player.remote) player.setVolume(Number(vol.value)); });
          vol.addEventListener('change', () => player.setVolume(Number(vol.value)));
          const step = (d) => (e) => { e.stopPropagation(); const v = Math.min(100, Math.max(0, Number(vol.value) + d)); vol.value = String(v); val.textContent = String(v); player.setVolume(v); };
          pop.append(el('div', { class: 'ab-pop-vol' },
            el('button', { class: 'ab-vol-step', 'aria-label': 'Leiser', onclick: step(-5) }, ico('volumeOff')), vol,
            el('button', { class: 'ab-vol-step', 'aria-label': 'Lauter', onclick: step(5) }, ico('volume')), val));
        }
      } else if (kind === 'rate') {
        pop.append(el('div', { class: 'ab-pop-h' }, 'Geschwindigkeit'));
        [0.8, 0.9, 1, 1.1, 1.2, 1.25, 1.5, 1.75, 2].forEach((r) => pop.append(opt(fmtRate(r), Math.abs(player.rate - r) < 0.001, () => player.setRate(r))));
      } else {
        const s = player.sleep;
        pop.append(el('div', { class: 'ab-pop-h' }, 'Schlaf-Timer'));
        pop.append(opt('Aus', !s, () => player.setSleep(null)));
        [15, 30, 45, 60].forEach((m) => pop.append(opt(`${m} Minuten`, false, () => player.setSleep(m))));
        pop.append(opt('Ende des Kapitels', s?.mode === 'chapter', () => player.setSleep('chapter')));
      }
      pop.classList.toggle('right', kind === 'sleep' || kind === 'speaker' || kind === 'volume');
      show(pop, true);
    },

    async speakerMenu(pop, opt, refresh = false) {
      const fill = (list, scanning) => {
        pop.textContent = '';
        pop.append(el('div', { class: 'ab-pop-h' }, 'Abspielen auf'));
        pop.append(opt('Diesem Gerät', !player.remote, () => player.toDevice()));
        const a = player.audio;
        if (window.WebKitPlaybackTargetAvailabilityEvent && a?.webkitShowPlaybackTargetPicker) {
          pop.append(el('button', { class: 'ab-pop-opt', onclick: () => { show(pop, false); if (player.remote) player.toDevice(); a.webkitShowPlaybackTargetPicker(); } }, ico('airplay'), 'AirPlay …'));
        }
        if (list) for (const sp of list) {
          const on = player.remote?.id === sp.id;
          const busy = sp.playing && !on ? ` · spielt „${sp.playing.title}“` : '';
          pop.append(opt(`${sp.name}${busy}`, on, () => { if (!on) player.toSpeaker(sp); }));
        } else pop.append(el('div', { class: 'ab-pop-note' }, 'Suche Lautsprecher …'));
        if (list && !list.length) pop.append(el('div', { class: 'ab-pop-note' }, 'Keine Netzwerk-Lautsprecher gefunden. Bluetooth verbindest du am Gerät selbst.'));
        if (player.canVolume) {
          const vol = el('input', { type: 'range', min: 0, max: 100, value: player.volume, class: 'ab-vol', 'aria-label': 'Lautstärke' });
          vol.addEventListener('click', (e) => e.stopPropagation());
          vol.addEventListener(player.remote ? 'change' : 'input', () => player.setVolume(Number(vol.value)));
          pop.append(el('div', { class: 'ab-pop-vol' }, ico('volume'), vol));
        }
        if (list && !scanning) pop.append(el('button', { class: 'ab-pop-opt ab-pop-small', onclick: (e) => { e.stopPropagation(); this.speakerMenu(pop, opt, true); } }, el('i', { class: 'ab-pop-gap' }), 'Neu suchen'));
      };
      fill(null);
      try { const r = await api(`/api/speakers${refresh ? '?refresh=1' : ''}`); if (pop.dataset.kind === 'speaker') fill(r.speakers, r.scanning); }
      catch (err) { if (pop.dataset.kind === 'speaker') { fill([]); toast(err.message); } }
    },

    togglePanel(force) {
      const open = force ?? !this.nowEl.classList.contains('panel');
      this.nowEl.classList.toggle('panel', open);
      if (open) { this.fillPanel(); this.now.list.querySelector('.now')?.scrollIntoView({ block: 'center' }); }
    },
    fillPanel() {
      const b = player.book; const list = this.now.list;
      if (!b) return;
      if (list.dataset.book !== b.id) {
        list.dataset.book = b.id;
        list.textContent = '';
        b.chapters.forEach((c, i) => list.append(el('button', { class: 'ab-pchap', onclick: () => player.seek(c.start + 0.01) },
          el('span', { class: 'ab-chap-n' }, String(i + 1)), el('span', { class: 'ab-chap-t' }, c.title || `Kapitel ${i + 1}`),
          el('span', { class: 'ab-chap-s' }, fmtDur(Math.max(0, (c.end || b.duration) - c.start))))));
      }
      const ci = player.chapterIdx();
      [...list.children].forEach((r, i) => { r.classList.toggle('now', i === ci); r.classList.toggle('done', i < ci); });
    },

    openNow() {
      if (!player.book) return;
      this.ensure();
      this.nowOpen = true;
      show(this.nowEl, true);
      document.body.classList.add('ab-now-open');
      requestAnimationFrame(() => this.nowEl.classList.add('in'));
      this.sized = false;
      this.update();
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(() => this.draw());
    },
    closeNow() {
      if (!this.nowEl || !this.nowOpen) return;
      this.nowOpen = false;
      this.nowEl.classList.remove('in', 'panel');
      show(this.now.pop, false);
      document.body.classList.remove('ab-now-open');
      cancelAnimationFrame(this.raf);
      setTimeout(() => { if (!this.nowOpen) show(this.nowEl, false); }, 260);
    },

    setPlayIcon(btn, playing, buffering) {
      const state = buffering ? 'wait' : playing ? 'pause' : 'play';
      if (btn.dataset.state === state) return;
      btn.dataset.state = state;
      btn.textContent = '';
      btn.append(state === 'wait' ? el('span', { class: 'ab-spin' }) : ico(state === 'pause' ? 'pause' : 'play'));
      btn.setAttribute('aria-label', playing ? 'Pause' : 'Abspielen');
    },

    update() {
      const b = player.book;
      document.body.classList.toggle('ab-has-mini', !!b);
      if (this.miniEl) show(this.miniEl, !!b);
      if (!b) return;
      const t = player.time; const ci = player.chapterIdx(t); const c = player.chapter(ci);
      const len = Math.max(1, c.end - c.start); const inC = Math.min(len, Math.max(0, t - c.start));
      const chapName = c.title || `Kapitel ${ci + 1}`;
      // mini bar
      const m = this.mini;
      if (m.cover.dataset.book !== b.id) {
        m.cover.dataset.book = b.id;
        Object.assign(m.cover.style, bgStyle(withW(b.cover, 160)));
        m.cover.textContent = '';
        if (!b.cover) m.cover.append(ico('headphones'));
        m.title.textContent = b.title;
      }
      m.chap.textContent = (b.chapters.length > 1 ? chapName : b.author) + (player.remote ? ` · auf ${player.remote.name}` : '');
      m.fill.style.width = `${(inC / len) * 100}%`;
      m.time.textContent = `${fmtClock(inC)} / ${fmtClock(len)}`;
      this.setPlayIcon(m.play, player.playing, player.buffering && player.playing);
      this.miniEl.classList.toggle('playing', player.playing);
      if (!this.nowOpen) return;
      // full view
      const n = this.now;
      if (this.colorBook !== b.id) {
        this.colorBook = b.id;
        Object.assign(n.cover.style, bgStyle(withW(b.cover, 900)));
        n.cover.textContent = '';
        if (!b.cover) n.cover.append(ico('headphones'));
        n.headTitle.textContent = b.title;
        coverColors(b).then((cols) => {
          if (player.book?.id !== b.id) return;
          this.colors = cols;
          cols.forEach((col, i) => this.nowEl.style.setProperty(`--c${i + 1}`, col));
        });
      }
      n.chapTitle.textContent = chapName;
      n.bookLine.textContent = [b.title, b.author].filter(Boolean).join(' · ');
      if (!n.isDragging()) {
        n.seek.value = String(Math.round((inC / len) * 1000));
        n.seek.style.setProperty('--p', `${(inC / len) * 100}%`);
        n.tl.textContent = fmtClock(inC);
        n.tr.textContent = `-${fmtClock(len - inC)}`;
      }
      const left = Math.max(0, b.duration - t) / player.rate;
      n.total.textContent = `${b.chapters.length > 1 ? `Kapitel ${ci + 1} von ${b.chapters.length} · ` : ''}${fmtClock(t)} von ${fmtClock(b.duration)} · noch ${fmtDur(left) || '0 Min.'}`;
      this.setPlayIcon(n.play, player.playing, player.buffering && player.playing);
      n.rateBtn.lastChild.textContent = fmtRate(player.rate);
      n.spkBtn.lastChild.textContent = player.remote ? player.remote.name : 'Lautsprecher';
      n.volBtn.lastChild.textContent = player.canVolume ? `${player.volume} %` : 'Lautstärke';
      n.volBtn.firstChild.replaceWith(ico(player.canVolume && !player.volume ? 'volumeOff' : 'volume'));
      n.spkBtn.classList.toggle('on', !!player.remote);
      const sl = player.sleepLeft();
      n.sleepBtn.lastChild.textContent = player.sleep ? (sl != null ? fmtClock(sl) : 'Kapitelende') : 'Schlaf-Timer';
      n.sleepBtn.classList.toggle('on', !!player.sleep);
      n.rateBtn.classList.toggle('on', player.rate !== 1);
      this.nowEl.classList.toggle('playing', player.playing);
      if (this.nowEl.classList.contains('panel')) this.fillPanel();
    },

    // Radial visualizer: bars around the cover, mirrored left/right, coloured like the cover.
    draw() {
      if (!this.nowOpen) return;
      this.raf = requestAnimationFrame(() => this.draw());
      const cv = this.now.canvas;
      const w = cv.clientWidth; const h = cv.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!this.sized || cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); this.sized = true; }
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const N = 40; // bars per side
      const an = player.analyser;
      let live = false;
      if (an && player.playing) {
        if (!this.buf || this.buf.length !== an.frequencyBinCount) this.buf = new Uint8Array(an.frequencyBinCount);
        an.getByteFrequencyData(this.buf);
        live = true;
      }
      const tNow = performance.now() / 1000;
      let bass = 0;
      for (let i = 0; i < N; i++) {
        let v;
        if (live) {
          // Log-ish mapping: more bars for low and mid frequencies (voice lives there).
          const a = 1 + Math.floor(Math.pow(i / N, 1.7) * 110); const z = Math.max(a + 1, 1 + Math.floor(Math.pow((i + 1) / N, 1.7) * 110));
          let mx = 0;
          for (let k = a; k < z; k++) mx = Math.max(mx, this.buf[k] || 0);
          v = Math.pow(mx / 255, 1.5) * (0.75 + (i / N) * 0.6);
        } else {
          v = player.playing ? 0.05 : 0.03 + 0.025 * (1 + Math.sin(tNow * 1.6 + i * 0.45));
        }
        const prev = this.levels[i] || 0;
        this.levels[i] = v > prev ? prev + (v - prev) * 0.55 : prev + (v - prev) * 0.12;
        if (i < 4) bass += this.levels[i] / 4;
      }
      const coverEl = this.now.cover;
      const size = coverEl.offsetWidth || 300;
      const R = size * 0.5 * 1.16;
      const maxLen = Math.min(size * 0.32, (Math.min(w, h) / 2) - R - 4);
      const cx = w / 2; const cy = h / 2;
      const [c1, c2] = this.colors;
      // soft aura
      const aura = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, R + maxLen * 1.2);
      aura.addColorStop(0, c1.replace('rgb(', 'rgba(').replace(')', `, ${0.18 + bass * 0.5})`));
      aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      g.fillStyle = aura;
      g.beginPath(); g.arc(cx, cy, R + maxLen * 1.2, 0, Math.PI * 2); g.fill();
      g.lineCap = 'round';
      const bw = Math.max(2, (Math.PI * R) / N * 0.42);
      g.lineWidth = bw;
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < N; i++) {
          const ang = -Math.PI / 2 + side * (Math.PI * (i + 0.5)) / N;
          const len = 3 + this.levels[i] * maxLen;
          const x0 = cx + Math.cos(ang) * R; const y0 = cy + Math.sin(ang) * R;
          const x1 = cx + Math.cos(ang) * (R + len); const y1 = cy + Math.sin(ang) * (R + len);
          const grad = g.createLinearGradient(x0, y0, x1, y1);
          grad.addColorStop(0, c1);
          grad.addColorStop(1, c2);
          g.strokeStyle = grad;
          g.globalAlpha = 0.55 + Math.min(0.45, this.levels[i]);
          g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        }
      }
      g.globalAlpha = 1;
      coverEl.style.transform = `scale(${1 + Math.min(0.045, bass * 0.06)})`;
      coverEl.style.boxShadow = `0 24px 70px -12px ${c1.replace('rgb(', 'rgba(').replace(')', `, ${0.45 + Math.min(0.4, bass)})`)}, 0 8px 30px rgba(0, 0, 0, .45)`;
    },
  };

  // ---------------------------------------------------------------- global hooks

  // Space = play/pause (not while typing, not while a video plays: that player has its own keys).
  let ateSpace = false;
  document.addEventListener('keydown', (e) => {
    ateSpace = false;
    if (!player.book || e.ctrlKey || e.metaKey || e.altKey) return;
    const vp = $('player');
    if (vp && !vp.classList.contains('hidden')) return;
    const tg = e.target;
    const typing = tg && (tg.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) && tg.type !== 'range'));
    if (typing) return;
    if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); ateSpace = true; player.toggle(); return; }
    if (!ui.nowOpen) return;
    if (e.key === 'Escape') { e.stopPropagation(); ui.closeNow(); } else if (e.key === 'ArrowLeft') player.skip(-15);
    else if (e.key === 'ArrowRight') player.skip(15);
  }, true);
  document.addEventListener('keyup', (e) => { if (ateSpace && (e.key === ' ' || e.code === 'Space')) { e.preventDefault(); ateSpace = false; } }, true);

  // A video starts: pause the book.
  const vp = $('player');
  if (vp) {
    new MutationObserver(() => {
      if (!vp.classList.contains('hidden') && player.playing) { player.pause(); toast('Hörbuch pausiert'); }
    }).observe(vp, { attributes: true, attributeFilter: ['class'] });
  }
  // Leaving the page or switching apps: keep the position.
  window.addEventListener('pagehide', () => player.save(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) player.save(true); });
  // Navigating closes the full view.
  window.addEventListener('hashchange', () => ui.closeNow());

  C.section('hoerbuecher', renderHome);
  C.section('hoerbuch', (id) => renderBook(decodeURIComponent(id || '')));
  C.audiobooks = { player, open: (id) => player.open({ id }) };
})();
