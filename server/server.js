// Heimkino server: a small private media server for the NAS.
// - reads the same media folders Radarr/Sonarr already manage (read-only)
// - streams files unchanged (direct play) or transcodes live with ffmpeg (HLS for the app, fMP4 for browsers)
// - proxies Radarr, Sonarr and SABnzbd so their API keys never leave the NAS
// - serves a browser version of the app and a setup page (/admin)
// No accounts, no cloud, no telemetry. Zero npm dependencies.
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const VERSION = '0.3.3';
const env = (k, d = '') => (process.env[k] ?? d).trim();
const trimSlash = (u) => (u || '').trim().replace(/\/+$/, '');
const log = (...a) => console.log(new Date().toISOString(), ...a);
const parseMap = (s) => (s || '').split(/[;\n]/).map((p) => p.split('=').map((x) => x.trim()))
  .filter((p) => p.length === 2 && p[0] && p[1]);

const BOOT = {
  port: Number(env('PORT', '8787')),
  configDir: env('CONFIG_DIR', '/config'),
  mediaDirs: env('MEDIA_DIRS', '/media').split(/[;,]/).map((s) => s.trim()).filter(Boolean),
  workDir: env('WORK_DIR', '/tmp/heimkino'),
  webDir: env('WEB_DIR', path.join(__dirname, 'web')),
  vaapiDevice: env('VAAPI_DEVICE', '/dev/dri/renderD128'),
  ffmpeg: env('FFMPEG', 'ffmpeg'),
  ffprobe: env('FFPROBE', 'ffprobe'),
};
BOOT.cacheDir = env('CACHE_DIR', path.join(BOOT.configDir, 'cache'));
const SETTINGS_FILE = path.join(BOOT.configDir, 'settings.json');
const SEG = 6; // seconds per HLS segment

// ---------------------------------------------------------------- settings
// Everything is set up in the browser (/admin) and stored in /config/settings.json.
// Environment variables still work; a variable that is set always wins and is shown as locked.

const ENV_KEYS = {
  token: 'HEIMKINO_TOKEN', radarrUrl: 'RADARR_URL', radarrKey: 'RADARR_KEY', sonarrUrl: 'SONARR_URL',
  sonarrKey: 'SONARR_KEY', sabUrl: 'SAB_URL', sabKey: 'SAB_KEY', pathMap: 'PATH_MAP', hwaccel: 'HWACCEL', maxHeight: 'MAX_HEIGHT',
};
const LOCKED = new Set();
const S = loadSettings();

function loadSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { /* first start */ }
  const defaults = { token: '', radarrUrl: '', radarrKey: '', sonarrUrl: '', sonarrKey: '', sabUrl: '', sabKey: '',
    pathMap: [], autoMap: [], hwaccel: 'auto', maxHeight: 1080, adminHash: '', secret: '' };
  s = { ...defaults, ...s };
  for (const [k, name] of Object.entries(ENV_KEYS)) {
    const v = env(name);
    if (!v) continue;
    LOCKED.add(k);
    if (k === 'pathMap') s[k] = parseMap(v);
    else if (k === 'maxHeight') s[k] = Number(v) || 1080;
    else if (k.endsWith('Url')) s[k] = trimSlash(v);
    else if (k === 'hwaccel') s[k] = v.toLowerCase();
    else s[k] = v;
  }
  if (!s.token || s.token.length < 16) s.token = crypto.randomBytes(24).toString('hex');
  if (!s.secret) s.secret = crypto.randomBytes(32).toString('hex');
  const reset = path.join(BOOT.configDir, 'reset-password');
  if (fs.existsSync(reset)) {
    s.adminHash = '';
    try { fs.rmSync(reset); } catch { /* ignore */ }
    log('Admin-Passwort zurückgesetzt. Neues Passwort unter /admin festlegen.');
  }
  return s;
}

function saveSettings() {
  fs.mkdirSync(BOOT.configDir, { recursive: true });
  const tmp = `${SETTINGS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(S, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SETTINGS_FILE);
}

const has = {
  radarr: () => !!(S.radarrUrl && S.radarrKey),
  sonarr: () => !!(S.sonarrUrl && S.sonarrKey),
  sab: () => !!(S.sabUrl && S.sabKey),
};

// ---------------------------------------------------------------- helpers

class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(data);
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Anfrage zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new HttpError(400, 'Ungültiges JSON')); }
    });
    req.on('error', reject);
  });
}

function request(url, { method = 'GET', headers = {}, body, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const r = mod.request(url, { method, headers, timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung')));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------------------------------------------------------------- auth
// App: "Authorization: Bearer <token>". Browser: signed cookie (role admin or user).
// Cookie requests that change something must send "X-Heimkino: 1" (blocks cross-site forms).

const COOKIE = 'hk_session';
const sign = (v) => crypto.createHmac('sha256', S.secret).update(v).digest('hex');

function makeCookie(role, days = 90) {
  const exp = Date.now() + days * 86400_000;
  const v = `${role}.${exp}`;
  return `${COOKIE}=${v}.${sign(v)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${days * 86400}`;
}
const clearCookie = `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

function cookieRole(req) {
  const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  const [role, exp, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!role || !exp || !sig || Number(exp) < Date.now()) return null;
  if (!safeEqual(sig, sign(`${role}.${exp}`))) return null;
  return role === 'admin' || role === 'user' ? role : null;
}

function bearerOk(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') && safeEqual(h.slice(7).trim(), S.token);
}

/** Returns 'app', 'admin', 'user' or null. */
function who(req) {
  if (bearerOk(req)) return 'app';
  const role = cookieRole(req);
  if (role && !['GET', 'HEAD'].includes(req.method) && req.headers['x-heimkino'] !== '1') return null;
  return role;
}

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await new Promise((r, j) => crypto.scrypt(pw, salt, 32, (e, k) => (e ? j(e) : r(k))));
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
async function checkPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const key = await new Promise((r, j) => crypto.scrypt(String(pw), Buffer.from(salt, 'hex'), 32, (e, k) => (e ? j(e) : r(k))));
  return safeEqual(key.toString('hex'), hash);
}

// Simple brute-force brake for login and pairing: 10 attempts per 5 minutes per address.
const attempts = new Map();
function brake(req) {
  const ip = req.socket.remoteAddress || '?';
  const now = Date.now();
  const a = attempts.get(ip) || { n: 0, reset: now + 300_000 };
  if (now > a.reset) { a.n = 0; a.reset = now + 300_000; }
  a.n++;
  attempts.set(ip, a);
  if (a.n > 10) throw new HttpError(429, 'Zu viele Versuche. Bitte in ein paar Minuten nochmal.');
}

// Pairing: the setup page shows a 6-digit code (10 minutes, single use, 5 tries).
let pairing = null;
function newPairing() {
  pairing = { code: String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), until: Date.now() + 600_000, tries: 0 };
  return pairing;
}
function usePairing(code) {
  if (!pairing || pairing.until < Date.now()) { pairing = null; throw new HttpError(400, 'Kein gültiger Kopplungscode. Unter /admin einen neuen erzeugen.'); }
  if (!safeEqual(String(code || '').replace(/\D/g, ''), pairing.code)) {
    if (++pairing.tries >= 5) pairing = null;
    throw new HttpError(401, 'Kopplungscode falsch');
  }
  pairing = null;
}

// ---------------------------------------------------------------- hardware detection

const HW = { mode: 'none', detail: 'Wird geprüft …', vendor: '' };

function runFfmpeg(args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(BOOT.ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], { timeout }, (err, _out, errText) => {
      resolve(err ? (String(errText).trim().split('\n').pop() || err.message) : null);
    });
  });
}

function gpuVendor() {
  try {
    const dev = path.basename(BOOT.vaapiDevice);
    const v = fs.readFileSync(`/sys/class/drm/${dev}/device/vendor`, 'utf8').trim();
    return { '0x8086': 'Intel', '0x1002': 'AMD', '0x10de': 'Nvidia' }[v] || v;
  } catch { return ''; }
}

async function detectHw() {
  const want = S.hwaccel || 'auto';
  if (want === 'none') { Object.assign(HW, { mode: 'none', detail: 'Ausgeschaltet: Umwandlung per CPU' }); return; }
  if (!fs.existsSync(BOOT.vaapiDevice)) {
    Object.assign(HW, { mode: 'none', detail: `Keine Grafik im Container (${BOOT.vaapiDevice} fehlt): Umwandlung per CPU` });
    return;
  }
  HW.vendor = gpuVendor();
  const tests = {
    vaapi: ['-init_hw_device', `vaapi=va:${BOOT.vaapiDevice}`, '-filter_hw_device', 'va',
      '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=0.5', '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-f', 'null', '-'],
    qsv: ['-init_hw_device', `vaapi=va:${BOOT.vaapiDevice}`, '-init_hw_device', 'qsv=qs@va', '-filter_hw_device', 'qs',
      '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=0.5', '-vf', 'format=nv12,hwupload=extra_hw_frames=16', '-c:v', 'h264_qsv', '-f', 'null', '-'],
  };
  const order = want === 'auto' ? ['vaapi', 'qsv'] : [want];
  let last = '';
  for (const m of order) {
    if (!tests[m]) continue;
    const err = await runFfmpeg(tests[m]);
    if (!err) {
      Object.assign(HW, { mode: m, detail: `${HW.vendor ? `${HW.vendor}-Grafik` : 'Grafik'} über ${m.toUpperCase()}` });
      return;
    }
    last = err;
  }
  Object.assign(HW, { mode: 'none', detail: `Grafik gefunden, Test fehlgeschlagen (${last}): Umwandlung per CPU` });
}

// ---------------------------------------------------------------- Radarr / Sonarr

async function arrJson(kind, apiPath) {
  const base = kind === 'radarr' ? S.radarrUrl : S.sonarrUrl;
  const key = kind === 'radarr' ? S.radarrKey : S.sonarrKey;
  if (!base || !key) throw new HttpError(503, `${kind} ist nicht eingerichtet`);
  const r = await request(base + apiPath, { headers: { 'X-Api-Key': key, Accept: 'application/json' } });
  if (r.status === 404) throw new HttpError(404, 'Nicht gefunden');
  if (r.status >= 300) throw new HttpError(502, `${kind} antwortet mit ${r.status}`);
  return JSON.parse(r.body.toString('utf8'));
}

async function testService(kind, url, key) {
  url = trimSlash(url);
  if (!url) return { ok: false, message: 'Adresse fehlt' };
  if (!/^https?:\/\//.test(url)) return { ok: false, message: 'Adresse muss mit http:// oder https:// beginnen' };
  try {
    if (kind === 'sab') {
      const r = await request(`${url}/api?mode=queue&output=json&limit=1&apikey=${encodeURIComponent(key)}`, { timeout: 8000 });
      const j = JSON.parse(r.body.toString('utf8') || '{}');
      if (j.error) return { ok: false, message: `SABnzbd: ${j.error}` };
      if (!j.queue) return { ok: false, message: `Unerwartete Antwort (${r.status})` };
      const v = await request(`${url}/api?mode=version&output=json`, { timeout: 8000 }).then((x) => JSON.parse(x.body.toString('utf8')).version).catch(() => '');
      return { ok: true, message: `SABnzbd ${v || ''} verbunden`.replace('  ', ' ') };
    }
    const r = await request(`${url}/api/v3/system/status`, { headers: { 'X-Api-Key': key, Accept: 'application/json' }, timeout: 8000 });
    if (r.status === 401) return { ok: false, message: 'API-Key falsch' };
    if (r.status !== 200) return { ok: false, message: `Antwort ${r.status}: ist das wirklich ${kind === 'radarr' ? 'Radarr' : 'Sonarr'}?` };
    const j = JSON.parse(r.body.toString('utf8'));
    return { ok: true, message: `${j.appName || kind} ${j.version || ''} verbunden` };
  } catch (e) {
    return { ok: false, message: `Nicht erreichbar: ${e.message}` };
  }
}

// ---------------------------------------------------------------- media paths
// Radarr/Sonarr report paths as they see them (e.g. /movies/Film/film.mkv). This container mounts
// the media somewhere else (e.g. /media/data/movies). The server finds the matching folder by itself:
// it indexes folder names under MEDIA_DIRS and checks which one really contains the file.

const SKIP_DIRS = new Set(['appdata', 'system', 'domains', 'isos', 'proc', 'sys', 'dev', 'lost+found', '@eaDir', '#recycle', '$RECYCLE.BIN']);
let dirIndex = null; // { at, byName: Map<name, string[]> }

async function buildDirIndex() {
  const byName = new Map();
  let count = 0;
  const queue = BOOT.mediaDirs.map((d) => [d, 0]);
  while (queue.length && count < 30000) {
    const [dir, depth] = queue.shift();
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const full = path.posix.join(dir, e.name);
      if (!byName.has(e.name)) byName.set(e.name, []);
      byName.get(e.name).push(full);
      count++;
      if (depth < 4) queue.push([full, depth + 1]);
    }
  }
  dirIndex = { at: Date.now(), byName };
  return dirIndex;
}

const readable = (f) => fsp.access(f, fs.constants.R_OK).then(() => true, () => false);

function applyMap(norm, pairs) {
  for (const [from, to] of pairs) {
    const f = from.replace(/\\/g, '/').replace(/\/+$/, '');
    if (norm === f || norm.startsWith(`${f}/`)) return path.posix.join(to, norm.slice(f.length));
  }
  return null;
}

async function discover(norm, fresh) {
  if (fresh || !dirIndex || Date.now() - dirIndex.at > 600_000) await buildDirIndex();
  const parts = norm.split('/').filter(Boolean);
  for (let i = 0; i < parts.length - 1; i++) {
    for (const dir of dirIndex.byName.get(parts[i]) || []) {
      const cand = path.posix.join(dir, ...parts.slice(i + 1));
      if (await readable(cand)) {
        const from = `/${parts.slice(0, i + 1).join('/')}`;
        if (!S.autoMap.some(([f]) => f === from)) {
          S.autoMap.push([from, dir]);
          try { saveSettings(); } catch { /* read-only config: keep in memory */ }
          log(`Medienordner erkannt: ${from} -> ${dir}`);
        }
        return cand;
      }
    }
  }
  return null;
}

async function resolvePath(remote) {
  const norm = remote.replace(/\\/g, '/');
  for (const c of [applyMap(norm, S.pathMap), applyMap(norm, S.autoMap), norm]) {
    if (c && await readable(c)) return c;
  }
  return (await discover(norm, false)) || (await discover(norm, true));
}

// Media file lookup: Radarr movie id or Sonarr episode id -> local file path. Cached briefly.
const fileCache = new Map();
async function mediaFile(kind, id) {
  if (!/^\d+$/.test(id)) throw new HttpError(400, 'Ungültige ID');
  const key = `${kind}:${id}`;
  const hit = fileCache.get(key);
  if (hit && hit.until > Date.now()) return hit.file;
  let remote;
  if (kind === 'movie') {
    const m = await arrJson('radarr', `/api/v3/movie/${id}`);
    remote = m.movieFile?.path || (m.path && m.movieFile?.relativePath ? `${m.path}/${m.movieFile.relativePath}` : null);
  } else if (kind === 'episode') {
    const e = await arrJson('sonarr', `/api/v3/episode/${id}`);
    if (!e.episodeFileId) throw new HttpError(404, 'Folge ist noch nicht heruntergeladen');
    const f = await arrJson('sonarr', `/api/v3/episodefile/${e.episodeFileId}`);
    remote = f.path;
  } else throw new HttpError(400, 'Unbekannter Typ');
  if (!remote) throw new HttpError(404, 'Keine Datei vorhanden');
  const file = await resolvePath(remote);
  if (!file) throw new HttpError(404, `Datei nicht gefunden: ${remote}. Ist der Medienordner im Container eingebunden? (/admin → Medienordner)`);
  fileCache.set(key, { file, until: Date.now() + 60_000 });
  return file;
}

/** For the setup page: one sample file per Radarr/Sonarr root folder, and where it was found. */
async function pathReport() {
  const out = [];
  const add = async (app, root, sample) => {
    const local = sample ? await resolvePath(sample).catch(() => null) : null;
    let localRoot = null;
    if (local) {
      const rel = sample.replace(/\\/g, '/').slice(root.replace(/\\/g, '/').replace(/\/+$/, '').length);
      localRoot = local.endsWith(rel) ? local.slice(0, local.length - rel.length) : path.dirname(local);
    }
    out.push({ app, root, sample: !!sample, ok: !!local, local: localRoot });
  };
  if (has.radarr()) {
    const [roots, movies] = await Promise.all([arrJson('radarr', '/api/v3/rootfolder'), arrJson('radarr', '/api/v3/movie')]);
    for (const r of roots) {
      const m = movies.find((x) => x.movieFile?.path && x.movieFile.path.startsWith(r.path));
      await add('Radarr', r.path, m?.movieFile.path);
    }
  }
  if (has.sonarr()) {
    const [roots, series] = await Promise.all([arrJson('sonarr', '/api/v3/rootfolder'), arrJson('sonarr', '/api/v3/series')]);
    for (const r of roots) {
      const s = series.find((x) => x.path?.startsWith(r.path) && (x.statistics?.episodeFileCount || 0) > 0);
      let sample = null;
      if (s) sample = (await arrJson('sonarr', `/api/v3/episodefile?seriesId=${s.id}`))[0]?.path || null;
      await add('Sonarr', r.path, sample);
    }
  }
  return out;
}

// ---------------------------------------------------------------- probe

const probeCache = new Map();
function probe(file) {
  const hit = probeCache.get(file);
  if (hit) return hit;
  const p = new Promise((resolve, reject) => {
    execFile(BOOT.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { maxBuffer: 16 * 1024 * 1024, timeout: 60_000 }, (err, out) => {
        if (err) return reject(new HttpError(500, 'ffprobe fehlgeschlagen'));
        try { resolve(JSON.parse(out)); } catch (e) { reject(e); }
      });
  });
  probeCache.set(file, p);
  p.catch(() => probeCache.delete(file));
  return p;
}

// ---------------------------------------------------------------- languages

// ISO 639-1 -> the 639-2 codes (B and T) that appear in file tags, plus a German name.
const LANGS = {
  de: ['deu', 'ger', 'Deutsch'], en: ['eng', 'eng', 'Englisch'], fr: ['fra', 'fre', 'Französisch'], it: ['ita', 'ita', 'Italienisch'],
  es: ['spa', 'spa', 'Spanisch'], pt: ['por', 'por', 'Portugiesisch'], nl: ['nld', 'dut', 'Niederländisch'], ja: ['jpn', 'jpn', 'Japanisch'],
  ko: ['kor', 'kor', 'Koreanisch'], zh: ['zho', 'chi', 'Chinesisch'], ru: ['rus', 'rus', 'Russisch'], pl: ['pol', 'pol', 'Polnisch'],
  tr: ['tur', 'tur', 'Türkisch'], sv: ['swe', 'swe', 'Schwedisch'], da: ['dan', 'dan', 'Dänisch'], no: ['nor', 'nor', 'Norwegisch'],
  fi: ['fin', 'fin', 'Finnisch'], cs: ['ces', 'cze', 'Tschechisch'], hu: ['hun', 'hun', 'Ungarisch'], el: ['ell', 'gre', 'Griechisch'],
  hi: ['hin', 'hin', 'Hindi'], ar: ['ara', 'ara', 'Arabisch'], he: ['heb', 'heb', 'Hebräisch'], uk: ['ukr', 'ukr', 'Ukrainisch'],
};
/** "ger", "deu", "de", "de-CH" -> "de" (or '' when unknown). */
function langCode(tag) {
  const t = String(tag || '').toLowerCase().split(/[-_]/)[0];
  if (!t || t === 'und') return '';
  if (LANGS[t]) return t;
  for (const [k, [a, b]] of Object.entries(LANGS)) if (t === a || t === b) return k;
  return '';
}
const langName = (tag) => { const c = langCode(tag); return c ? LANGS[c][2] : (tag && tag !== 'und' ? tag : ''); };

/** Audio track for a device language: same language first, then the track flagged default, then the first. */
function preferredAudio(audio, lang) {
  const want = langCode(lang);
  const pick = (want && audio.find((a) => langCode(a.language) === want && !/commentary|kommentar/i.test(a.title)))
    || audio.find((a) => a.default) || audio[0];
  return pick ? pick.index : 0;
}

function summary(info, lang = '') {
  const v = info.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = info.streams.filter((s) => s.codec_type === 'audio').map((s, i) => ({
    index: i, codec: s.codec_name, channels: s.channels, language: s.tags?.language || '', languageName: langName(s.tags?.language),
    title: s.tags?.title || '', default: s.disposition?.default === 1,
  }));
  const subs = info.streams.filter((s) => s.codec_type === 'subtitle').map((s, i) => ({
    index: i, codec: s.codec_name, language: s.tags?.language || '', languageName: langName(s.tags?.language),
    title: s.tags?.title || '', forced: s.disposition?.forced === 1,
  }));
  return {
    duration: Number(info.format?.duration || 0),
    container: info.format?.format_name || '',
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, pixFmt: v.pix_fmt } : null,
    audio, subtitles: subs, preferredAudio: preferredAudio(audio, lang),
  };
}

/** ?audio=N wins; otherwise the track matching ?lang= (the device language). */
async function audioChoice(url, kind, id) {
  if (url.searchParams.has('audio')) return Math.max(0, Number(url.searchParams.get('audio')) | 0);
  return summary(await probe(await mediaFile(kind, id)), url.searchParams.get('lang') || '').preferredAudio;
}

// ---------------------------------------------------------------- direct play

const MIME = { '.mkv': 'video/x-matroska', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.mov': 'video/quicktime' };

async function serveFile(req, res, file, type, cache = 'no-store') {
  const st = await fsp.stat(file);
  const ct = type || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0; let end = st.size - 1; let status = 200;
  if (range) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), end); }
    else if (range[2]) start = Math.max(0, st.size - Number(range[2]));
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end();
    }
    status = 206;
  }
  const headers = { 'Content-Type': ct, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': cache };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(file, { start, end, highWaterMark: 1 << 20 });
  stream.pipe(res);
  res.on('close', () => stream.destroy());
}

// ---------------------------------------------------------------- transcoding

function hwArgs(useHw) {
  const h = `min(${S.maxHeight}\\,ih)`;
  if (useHw && HW.mode === 'vaapi') {
    return {
      input: ['-hwaccel', 'vaapi', '-hwaccel_device', BOOT.vaapiDevice, '-hwaccel_output_format', 'vaapi'],
      video: ['-vf', `scale_vaapi=w=-2:h=${h}:format=nv12`, '-c:v', 'h264_vaapi', '-b:v', '8M', '-maxrate', '10M', '-bufsize', '16M'],
    };
  }
  if (useHw && HW.mode === 'qsv') {
    return {
      input: ['-init_hw_device', `vaapi=va:${BOOT.vaapiDevice}`, '-init_hw_device', 'qsv=qs@va', '-hwaccel', 'qsv', '-hwaccel_output_format', 'qsv'],
      video: ['-vf', `scale_qsv=w=-1:h=${h}:format=nv12`, '-c:v', 'h264_qsv', '-b:v', '8M', '-maxrate', '10M', '-bufsize', '16M'],
    };
  }
  return {
    input: [],
    video: ['-vf', `scale=-2:${h},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
      '-maxrate', '10M', '-bufsize', '20M', '-profile:v', 'high'],
  };
}

// HLS for the app. The playlist declares every 6 s segment up front (VOD), so seeking works like a
// normal file. Segments are produced on demand: if the player asks for a segment far away from what
// ffmpeg is producing, ffmpeg restarts there. Keyframes are forced at every multiple of 6 s, so
// segments from different runs line up exactly.

const sessions = new Map();

function startFfmpeg(s, segIndex) {
  stopFfmpeg(s);
  const startSec = segIndex * SEG;
  const hw = hwArgs(s.useHw);
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...hw.input,
    '-ss', String(startSec), '-i', s.file,
    '-map', '0:v:0', '-map', `0:a:${s.audio}?`, '-sn', '-dn',
    ...hw.video,
    '-force_key_frames', `expr:gte(t,n_forced*${SEG})`,
    '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
    '-output_ts_offset', String(startSec), '-muxdelay', '0',
    '-f', 'hls', '-hls_time', String(SEG), '-hls_list_size', '0', '-hls_playlist_type', 'event',
    '-start_number', String(segIndex), '-hls_flags', 'temp_file',
    '-hls_segment_filename', path.join(s.dir, 'seg_%d.ts'),
    path.join(s.dir, 'run.m3u8'),
  ];
  const proc = spawn(BOOT.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let errText = '';
  proc.stderr.on('data', (d) => { errText = (errText + d.toString()).slice(-2000); });
  proc.on('exit', (code) => {
    if (s.proc !== proc) return;
    s.proc = null;
    if (code && code !== 255) {
      log(`ffmpeg ${s.key} Ende mit Code ${code}: ${errText.trim().split('\n').pop()}`);
      // Hardware transcoding failed before producing anything: fall back to software once.
      if (s.useHw && !fs.existsSync(path.join(s.dir, `seg_${segIndex}.ts`))) {
        log('Hardware-Umwandlung fehlgeschlagen, nutze CPU');
        s.useHw = false;
        startFfmpeg(s, segIndex);
      } else {
        s.failed = errText.trim().split('\n').pop() || `ffmpeg Code ${code}`;
      }
    }
  });
  s.proc = proc;
  s.runStart = segIndex;
  s.failed = null;
  log(`ffmpeg ${s.key} ab ${startSec}s (${s.useHw ? HW.mode : 'CPU'})`);
}

function stopFfmpeg(s) {
  if (s.proc) { const p = s.proc; s.proc = null; p.kill('SIGKILL'); }
}

async function stopSession(sid) {
  const s = sessions.get(sid);
  if (!s) return;
  sessions.delete(sid);
  stopFfmpeg(s);
  await fsp.rm(s.dir, { recursive: true, force: true }).catch(() => {});
}

function newestSegment(s) {
  let n = -1;
  for (let i = s.runStart; fs.existsSync(path.join(s.dir, `seg_${i}.ts`)); i++) n = i;
  return n;
}

async function getSession(sid, kind, id, audio) {
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(sid)) throw new HttpError(400, 'Ungültige Sitzung');
  let s = sessions.get(sid);
  const key = `${kind}:${id}:${audio}`;
  if (s && s.key !== key) { await stopSession(sid); s = null; }
  if (!s) {
    const file = await mediaFile(kind, id);
    const info = summary(await probe(file));
    if (!info.video) throw new HttpError(415, 'Kein Videostream gefunden');
    const dir = path.join(BOOT.workDir, sid);
    await fsp.mkdir(dir, { recursive: true });
    s = { key, file, dir, info, audio, proc: null, runStart: 0, useHw: HW.mode !== 'none', failed: null, seen: Date.now() };
    sessions.set(sid, s);
  }
  s.seen = Date.now();
  return s;
}

function playlist(s) {
  const total = s.info.duration;
  const n = Math.max(1, Math.ceil(total / SEG));
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${SEG}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD'];
  for (let i = 0; i < n; i++) {
    const d = Math.min(SEG, total - i * SEG);
    lines.push(`#EXTINF:${Math.max(d, 0.1).toFixed(3)},`, `${i}.ts?audio=${s.audio}`);
  }
  lines.push('#EXT-X-ENDLIST', '');
  return lines.join('\n');
}

async function segment(s, i, res) {
  const file = path.join(s.dir, `seg_${i}.ts`);
  if (!fs.existsSync(file)) {
    const newest = newestSegment(s);
    const producing = s.proc && i >= s.runStart && i <= Math.max(newest, s.runStart) + 4;
    if (!producing) startFfmpeg(s, i);
    const deadline = Date.now() + 90_000;
    let restarts = 0;
    while (!fs.existsSync(file)) {
      if (s.failed) throw new HttpError(500, `Umwandlung fehlgeschlagen: ${s.failed}`);
      // ffmpeg finished its run (end of file) without this segment: start again right here, once.
      if (!s.proc) {
        if (++restarts > 1) throw new HttpError(404, 'Segment liegt hinter dem Dateiende');
        startFfmpeg(s, i);
      }
      if (Date.now() > deadline) throw new HttpError(504, 'Umwandlung zu langsam');
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  s.seen = Date.now();
  // Keep disk usage bounded: drop segments well behind the playhead.
  fsp.readdir(s.dir).then((names) => names.forEach((nm) => {
    const m = /^seg_(\d+)\.ts$/.exec(nm);
    if (m && Number(m[1]) < i - 40) fsp.rm(path.join(s.dir, nm), { force: true }).catch(() => {});
  })).catch(() => {});
  const data = await fsp.readFile(file);
  send(res, 200, data, 'video/mp2t');
}

// Idle sessions (player closed without saying goodbye) are cleaned up after 2 minutes.
setInterval(() => {
  for (const [sid, s] of sessions) if (Date.now() - s.seen > 120_000) stopSession(sid);
}, 30_000).unref();

// Browsers: one fragmented MP4 stream from position t. Seeking = new request with a new t.
// Plays in every browser without extra libraries. Direct play is used when the browser can handle the file.
function webStream(req, res, file, t, audio) {
  const run = (useHw) => {
    const hw = hwArgs(useHw);
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...hw.input,
      '-ss', String(t), '-i', file, '-map', '0:v:0', '-map', `0:a:${audio}?`, '-sn', '-dn',
      ...hw.video, '-g', '48', '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
    const proc = spawn(BOOT.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let started = false; let errText = '';
    proc.stderr.on('data', (d) => { errText = (errText + d).slice(-1000); });
    proc.stdout.once('data', () => {
      started = true;
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    });
    proc.stdout.on('data', (d) => res.write(d));
    proc.on('exit', (code) => {
      if (!started && useHw && code) { log('Hardware-Umwandlung fehlgeschlagen, nutze CPU'); return run(false); }
      if (!started) return send(res, 500, { error: `Umwandlung fehlgeschlagen: ${errText.trim().split('\n').pop()}` });
      res.end();
    });
    res.on('close', () => proc.kill('SIGKILL'));
    log(`Web-Stream ${path.basename(file)} ab ${t}s (${useHw ? HW.mode : 'CPU'})`);
  };
  run(HW.mode !== 'none');
}

// ---------------------------------------------------------------- thumbnails

async function thumbnail(kind, id, width, res) {
  const w = Math.min(Math.max(Number(width) || 480, 160), 1280);
  const out = path.join(BOOT.cacheDir, 'thumbs', `${kind}-${id}-${w}.jpg`);
  if (!fs.existsSync(out)) {
    const file = await mediaFile(kind, id);
    const info = summary(await probe(file));
    const at = info.duration > 900 ? info.duration * 0.25 : info.duration / 3;
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const tmp = `${out}.${process.pid}.tmp.jpg`;
    await new Promise((resolve, reject) => {
      execFile(BOOT.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', at.toFixed(1), '-i', file,
        '-frames:v', '1', '-vf', `scale=${w}:-2`, '-q:v', '4', tmp], { timeout: 60_000 },
      (err) => (err ? reject(new HttpError(500, 'Vorschaubild fehlgeschlagen')) : resolve()));
    });
    await fsp.rename(tmp, out);
  }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=604800' });
  fs.createReadStream(out).pipe(res);
}

// ---------------------------------------------------------------- proxies

function proxy(req, res, base, rest, { query = {}, headers: extra = {} } = {}) {
  if (!base) throw new HttpError(503, 'Dienst ist nicht eingerichtet');
  const target = new URL(base + rest);
  for (const [k, v] of Object.entries(query)) target.searchParams.set(k, v);
  const headers = { ...req.headers, ...extra };
  for (const h of ['host', 'authorization', 'connection', 'accept-encoding', 'cookie', 'x-heimkino', 'origin', 'referer']) delete headers[h];
  const mod = target.protocol === 'https:' ? https : http;
  const up = mod.request(target, { method: req.method, headers, timeout: 30000 }, (r) => {
    const h = { ...r.headers };
    delete h['set-cookie'];
    res.writeHead(r.statusCode, h);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', (e) => { if (!res.headersSent) send(res, 502, { error: `Nicht erreichbar: ${e.message}` }); else res.end(); });
  req.pipe(up);
}

function arrProxy(req, res, kind, rest) {
  const base = kind === 'radarr' ? S.radarrUrl : S.sonarrUrl;
  const key = kind === 'radarr' ? S.radarrKey : S.sonarrKey;
  if (!key) throw new HttpError(503, `${kind} ist nicht eingerichtet`);
  // Artwork: /MediaCover/... needs a UI login in current Radarr/Sonarr (redirects to /login); the API route
  // serves the same files and accepts the API key.
  if (rest.startsWith('/MediaCover/')) rest = '/api/v3/mediacover/' + rest.slice('/MediaCover/'.length);
  proxy(req, res, base, rest, { headers: { 'X-Api-Key': key } });
}

function sabProxy(req, res, rest) {
  if (!S.sabKey) throw new HttpError(503, 'SABnzbd ist nicht eingerichtet');
  proxy(req, res, S.sabUrl, rest, { query: { apikey: S.sabKey } });
}

// Remote artwork (search results) is fetched by the server, so devices never talk to TMDB/TVDB.
const IMAGE_HOSTS = new Set(['image.tmdb.org', 'artworks.thetvdb.com', 'thetvdb.com', 'assets.fanart.tv']);
async function remoteImage(u, res) {
  let url;
  try { url = new URL(u); } catch { throw new HttpError(400, 'Ungültige Bildadresse'); }
  if (url.protocol !== 'https:' || !IMAGE_HOSTS.has(url.hostname)) throw new HttpError(400, 'Bildquelle nicht erlaubt');
  const r = await request(url.toString(), { headers: { 'User-Agent': 'heimkino' } });
  if (r.status !== 200) throw new HttpError(502, 'Bild nicht verfügbar');
  res.writeHead(200, { 'Content-Type': r.headers['content-type'] || 'image/jpeg', 'Cache-Control': 'private, max-age=604800' });
  res.end(r.body);
}

// ---------------------------------------------------------------- web files

const STATIC = {
  '/': 'index.html', '/admin': 'admin.html', '/app.js': 'app.js', '/admin.js': 'admin.js', '/style.css': 'style.css',
  '/icon.svg': 'icon.svg', '/manifest.webmanifest': 'manifest.webmanifest',
};
const STATIC_TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
};

async function serveStatic(res, name) {
  const data = await fsp.readFile(path.join(BOOT.webDir, name)).catch(() => null);
  if (!data) throw new HttpError(404, 'Datei fehlt');
  res.writeHead(200, { 'Content-Type': STATIC_TYPE[path.extname(name)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  res.end(data);
}

// ---------------------------------------------------------------- admin API

function settingsView() {
  return {
    version: VERSION,
    radarrUrl: S.radarrUrl, radarrKey: !!S.radarrKey, sonarrUrl: S.sonarrUrl, sonarrKey: !!S.sonarrKey, sabUrl: S.sabUrl, sabKey: !!S.sabKey,
    pathMap: S.pathMap, autoMap: S.autoMap, mediaDirs: BOOT.mediaDirs,
    hwaccel: S.hwaccel, maxHeight: S.maxHeight, hw: HW, locked: [...LOCKED],
  };
}

async function admin(req, res, p) {
  if (p === '/admin/api/settings' && req.method === 'GET') return send(res, 200, settingsView());
  if (p === '/admin/api/settings' && req.method === 'POST') {
    const b = await readJson(req);
    const set = (k, v) => { if (!LOCKED.has(k) && v !== undefined) S[k] = v; };
    for (const svc of ['radarr', 'sonarr', 'sab']) {
      if (b[`${svc}Url`] !== undefined) set(`${svc}Url`, trimSlash(b[`${svc}Url`]));
      if (b[`${svc}Key`]) set(`${svc}Key`, String(b[`${svc}Key`]).trim());
      if (!S[`${svc}Url`] && !LOCKED.has(`${svc}Key`)) S[`${svc}Key`] = '';
    }
    if (b.pathMap !== undefined) set('pathMap', Array.isArray(b.pathMap) ? b.pathMap : parseMap(String(b.pathMap)));
    const hwBefore = S.hwaccel;
    if (['auto', 'vaapi', 'qsv', 'none'].includes(b.hwaccel)) set('hwaccel', b.hwaccel);
    if ([720, 1080, 1440, 2160].includes(Number(b.maxHeight))) set('maxHeight', Number(b.maxHeight));
    if (b.resetAutoMap) S.autoMap = [];
    saveSettings();
    fileCache.clear();
    if (S.hwaccel !== hwBefore) await detectHw();
    return send(res, 200, settingsView());
  }
  if (p === '/admin/api/test' && req.method === 'POST') {
    const b = await readJson(req);
    if (!['radarr', 'sonarr', 'sab'].includes(b.kind)) throw new HttpError(400, 'Unbekannter Dienst');
    const savedKey = S[`${b.kind}Key`];
    return send(res, 200, await testService(b.kind, b.url, b.key || savedKey));
  }
  if (p === '/admin/api/paths') return send(res, 200, await pathReport());
  if (p === '/admin/api/hw' && req.method === 'POST') { await detectHw(); return send(res, 200, HW); }
  if (p === '/admin/api/pair' && req.method === 'POST') { const x = newPairing(); return send(res, 200, { code: x.code, until: x.until }); }
  if (p === '/admin/api/token' && req.method === 'GET') return send(res, 200, { token: S.token });
  if (p === '/admin/api/token/renew' && req.method === 'POST') {
    if (LOCKED.has('token')) throw new HttpError(409, 'Token ist per HEIMKINO_TOKEN festgelegt');
    S.token = crypto.randomBytes(24).toString('hex');
    S.secret = crypto.randomBytes(32).toString('hex'); // also signs out every browser
    saveSettings();
    return send(res, 200, { token: S.token }, undefined, { 'Set-Cookie': makeCookie('admin', 30) });
  }
  if (p === '/admin/api/password' && req.method === 'POST') {
    const b = await readJson(req);
    if (String(b.password || '').length < 8) throw new HttpError(400, 'Mindestens 8 Zeichen');
    S.adminHash = await hashPassword(String(b.password));
    saveSettings();
    return send(res, 200, { ok: true });
  }
  throw new HttpError(404, 'Unbekannter Pfad');
}

// ---------------------------------------------------------------- router

async function handle(req, res) {
  const url = new URL(req.url, 'http://local');
  const p = url.pathname;
  let m;

  if (p === '/health') return send(res, 200, { ok: true, version: VERSION });
  if (STATIC[p] && req.method === 'GET') return serveStatic(res, STATIC[p]);

  // ---- public: session state, first-run setup, login, pairing
  if (p === '/api/session') {
    return send(res, 200, { version: VERSION, setupNeeded: !S.adminHash, role: who(req) });
  }
  if (p === '/api/setup' && req.method === 'POST') {
    if (S.adminHash) throw new HttpError(409, 'Schon eingerichtet');
    const b = await readJson(req);
    if (String(b.password || '').length < 8) throw new HttpError(400, 'Passwort: mindestens 8 Zeichen');
    S.adminHash = await hashPassword(String(b.password));
    saveSettings();
    log('Admin-Passwort festgelegt');
    return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': makeCookie('admin', 30) });
  }
  if (p === '/api/login' && req.method === 'POST') {
    brake(req);
    const b = await readJson(req);
    if (!S.adminHash || !(await checkPassword(b.password || '', S.adminHash))) throw new HttpError(401, 'Passwort falsch');
    return send(res, 200, { role: 'admin' }, undefined, { 'Set-Cookie': makeCookie('admin', 30) });
  }
  if (p === '/api/logout' && req.method === 'POST') return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': clearCookie });
  if (p === '/api/pair' && req.method === 'POST') {
    brake(req);
    const b = await readJson(req);
    usePairing(b.code);
    log(`Gerät gekoppelt (${b.web ? 'Browser' : 'App'})`);
    if (b.web) return send(res, 200, { role: 'user' }, undefined, { 'Set-Cookie': makeCookie('user', 365) });
    return send(res, 200, { token: S.token });
  }

  const role = who(req);
  if (!role) return send(res, 401, { error: 'Nicht angemeldet oder Token falsch' });

  if (p.startsWith('/admin/api/')) {
    if (role !== 'admin') return send(res, 403, { error: 'Nur mit Admin-Passwort' });
    return admin(req, res, p);
  }

  if (p === '/api/info') {
    return send(res, 200, {
      version: VERSION, radarr: has.radarr(), sonarr: has.sonarr(), sab: has.sab(), hwaccel: HW.mode, maxHeight: S.maxHeight,
    });
  }
  if ((m = /^\/radarr(\/.*)$/.exec(p))) return arrProxy(req, res, 'radarr', m[1] + url.search);
  if ((m = /^\/sonarr(\/.*)$/.exec(p))) return arrProxy(req, res, 'sonarr', m[1] + url.search);
  if ((m = /^\/sab(\/.*)$/.exec(p))) return sabProxy(req, res, m[1] + url.search);
  if (p === '/image') return remoteImage(url.searchParams.get('u') || '', res);

  if ((m = /^\/probe\/(movie|episode)\/(\d+)$/.exec(p))) {
    return send(res, 200, summary(await probe(await mediaFile(m[1], m[2])), url.searchParams.get('lang') || ''));
  }
  if ((m = /^\/stream\/(movie|episode)\/(\d+)$/.exec(p))) {
    return serveFile(req, res, await mediaFile(m[1], m[2]));
  }
  if ((m = /^\/webstream\/(movie|episode)\/(\d+)$/.exec(p))) {
    const t = Math.max(0, Number(url.searchParams.get('t')) || 0);
    return webStream(req, res, await mediaFile(m[1], m[2]), t, await audioChoice(url, m[1], m[2]));
  }
  if ((m = /^\/thumb\/(movie|episode)\/(\d+)$/.exec(p))) {
    return thumbnail(m[1], m[2], url.searchParams.get('w'), res);
  }
  if ((m = /^\/hls\/(movie|episode)\/(\d+)\/([a-zA-Z0-9-]+)\/(main\.m3u8|(\d+)\.ts)$/.exec(p))) {
    // Segment URLs carry ?audio= from the playlist, so the track stays the same even if the session restarts.
    const running = sessions.get(m[3]);
    const audio = m[4] !== 'main.m3u8' && running && !url.searchParams.has('audio') ? running.audio : await audioChoice(url, m[1], m[2]);
    const s = await getSession(m[3], m[1], m[2], audio);
    if (m[4] === 'main.m3u8') return send(res, 200, playlist(s), 'application/vnd.apple.mpegurl');
    return segment(s, Number(m[5]), res);
  }
  if ((m = /^\/hls\/([a-zA-Z0-9-]+)$/.exec(p)) && req.method === 'DELETE') {
    await stopSession(m[1]);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Unbekannter Pfad' });
}

// ---------------------------------------------------------------- start

try { saveSettings(); } catch (e) {
  console.error(`Kann ${SETTINGS_FILE} nicht schreiben (${e.message}). Ist /config eingebunden und beschreibbar?`);
  process.exit(1);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) log('Fehler', req.method, req.url.split('?')[0], e.message);
    if (!res.headersSent) send(res, status, { error: e.message });
    else res.end();
  });
});
server.requestTimeout = 0;
server.listen(BOOT.port, async () => {
  // Empty the work dir but keep the dir itself: in Docker it is often a tmpfs mount point that cannot be removed.
  fs.mkdirSync(BOOT.workDir, { recursive: true });
  for (const name of fs.readdirSync(BOOT.workDir)) {
    try { fs.rmSync(path.join(BOOT.workDir, name), { recursive: true, force: true }); } catch (e) { log(`Aufräumen: ${e.message}`); }
  }
  log(`Heimkino-Server ${VERSION} auf Port ${BOOT.port}`);
  if (!S.adminHash) log(`Erster Start: Einrichtung im Browser unter http://<server-ip>:${BOOT.port}/admin`);
  await detectHw();
  log(`Umwandlung: ${HW.detail}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    for (const sid of [...sessions.keys()]) await stopSession(sid);
    process.exit(0);
  });
}
