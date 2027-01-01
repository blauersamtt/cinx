// CINX server: a small private media server for the NAS (formerly "Heimkino").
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
const os = require('os');

const VERSION = '0.8.0';
const env = (k, d = '') => (process.env[k] ?? (k === 'CINX_TOKEN' ? process.env.HEIMKINO_TOKEN : undefined) ?? d).trim();
const trimSlash = (u) => (u || '').trim().replace(/\/+$/, '');
// The last 500 log lines are also kept for the protocol view on /admin.
const LOG = [];
const log = (...a) => {
  const line = `${new Date().toISOString()} ${a.join(' ')}`;
  console.log(line);
  LOG.push(line);
  if (LOG.length > 500) LOG.shift();
};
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
  token: 'CINX_TOKEN', radarrUrl: 'RADARR_URL', radarrKey: 'RADARR_KEY', sonarrUrl: 'SONARR_URL',
  sonarrKey: 'SONARR_KEY', sabUrl: 'SAB_URL', sabKey: 'SAB_KEY', tmdbKey: 'TMDB_KEY', pathMap: 'PATH_MAP', hwaccel: 'HWACCEL', maxHeight: 'MAX_HEIGHT',
  absUrl: 'ABS_URL', absKey: 'ABS_KEY', rmabUrl: 'RMAB_URL', rmabKey: 'RMAB_KEY', prowlarrUrl: 'PROWLARR_URL', prowlarrKey: 'PROWLARR_KEY',
};
const LOCKED = new Set();
const S = loadSettings();

function loadSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { /* first start */ }
  const defaults = { token: '', radarrUrl: '', radarrKey: '', sonarrUrl: '', sonarrKey: '', sabUrl: '', sabKey: '', tmdbKey: '',
    absUrl: '', absKey: '', rmabUrl: '', rmabKey: '', prowlarrUrl: '', prowlarrKey: '',
    pathMap: [], autoMap: [], hwaccel: 'auto', maxHeight: 1080, adminHash: '', secret: '', users: [], devices: [],
    speakers: [], speakerBase: '', requestDefaults: {} };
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
  // The first profile is the owner: full rights, cannot be deleted.
  if (!s.users.length) s.users.push({ id: crypto.randomBytes(6).toString('hex'), name: 'Ich', color: '#e5a00d', pinHash: '', owner: true, maxAge: 0, canRequest: true, created: Date.now() });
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
  tmdb: () => !!S.tmdbKey,
  abs: () => !!(S.absUrl && S.absKey),
  rmab: () => !!(S.rmabUrl && S.rmabKey),
  prowlarr: () => !!(S.prowlarrUrl && S.prowlarrKey),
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
// Cookie requests that change something must send "X-CINX: 1" (blocks cross-site forms; the old "X-Heimkino: 1" still works).

const COOKIE = 'hk_session';
const sign = (v) => crypto.createHmac('sha256', S.secret).update(v).digest('hex');

function makeCookie(role, days = 90) {
  const exp = Date.now() + days * 86400_000;
  const v = `${role}.${exp}`;
  return `${COOKIE}=${v}.${sign(v)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${days * 86400}`;
}
const clearCookie = `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

const cookieVal = (req, name) => {
  const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return raw ? decodeURIComponent(raw.slice(name.length + 1)) : '';
};

/** Cookie subject: 'admin', 'user' (browser paired before 0.4) or 'd-<device id>'. */
function cookieRole(req) {
  const raw = cookieVal(req, COOKIE);
  if (!raw) return null;
  const [role, exp, sig] = raw.split('.');
  if (!role || !exp || !sig || Number(exp) < Date.now()) return null;
  if (!safeEqual(sig, sign(`${role}.${exp}`))) return null;
  return role;
}

// ---------------------------------------------------------------- devices and profiles
// Every paired app or browser is a device with its own key; the admin can rename or remove it.
// A device either belongs to one profile, or is shared (e.g. the TV) and asks "Wer schaut?".

const newId = () => crypto.randomBytes(6).toString('hex');
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const ipOf = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
const ADMIN_DEVICE = { id: 'admin', name: 'Admin-Browser', kind: 'browser', userId: null, builtin: true };
const LEGACY_APP = { id: 'legacy-app', name: 'Apps mit altem gemeinsamem Token', kind: 'app', userId: null, builtin: true, legacy: true };
const LEGACY_WEB = { id: 'legacy-web', name: 'Browser von vor Version 0.4', kind: 'browser', userId: null, builtin: true, legacy: true };
const owner = () => S.users.find((u) => u.owner) || S.users[0];
const userById = (id) => S.users.find((u) => u.id === id) || null;
const publicUser = (u) => u && ({ id: u.id, name: u.name, color: u.color, pin: !!u.pinHash, owner: !!u.owner,
  kids: u.maxAge > 0, maxAge: u.maxAge || 0, canRequest: !!(u.owner || u.canRequest) });

let devicesDirty = false;
setInterval(() => { if (devicesDirty) { devicesDirty = false; try { saveSettings(); } catch { /* next time */ } } }, 300_000).unref();

/** Returns { role: 'app'|'admin'|'user', device } or null. */
function who(req) {
  const h = req.headers.authorization || '';
  let r = null;
  if (h.startsWith('Bearer ')) {
    const t = h.slice(7).trim();
    if (safeEqual(t, S.token)) r = { role: 'app', device: LEGACY_APP };
    else {
      const hash = tokenHash(t);
      const d = S.devices.find((x) => x.hash && safeEqual(x.hash, hash));
      if (d) r = { role: 'app', device: d };
    }
  } else {
    const c = cookieRole(req);
    if (c && !['GET', 'HEAD'].includes(req.method) && req.headers['x-cinx'] !== '1' && req.headers['x-heimkino'] !== '1') return null;
    if (c === 'admin') r = { role: 'admin', device: ADMIN_DEVICE };
    else if (c === 'user' && !S.legacyWebOff) r = { role: 'user', device: LEGACY_WEB };
    else if (c && c.startsWith('d-')) {
      const d = S.devices.find((x) => x.id === c.slice(2) && x.kind === 'browser');
      if (d) r = { role: 'user', device: d };
    }
  }
  if (r) {
    const d = r.device;
    if (!d.lastSeen || Date.now() - d.lastSeen > 60_000) devicesDirty = devicesDirty || !d.builtin;
    d.lastSeen = Date.now();
    d.ip = ipOf(req);
  }
  return r;
}

/** The profile a request acts for, or null when a shared device still has to pick one. */
function profileOf(req, device) {
  if (device.userId) return userById(device.userId);
  const raw = String(req.headers['x-profile'] || cookieVal(req, 'hk_profile') || '');
  const [id, sig] = raw.split('.');
  if (id && sig && safeEqual(sig, sign(`p.${id}`))) { const u = userById(id); if (u) return u; }
  if (S.users.length === 1 || device.legacy || device.id === 'admin') return owner();
  return null;
}

// TVs that can receive "Auf TV abspielen": seen while they wait for a hand-over.
const CAST = new Map(); // device id -> { device, waiting: [fn], queue: [cmd], seen }
function castReceiver(device) {
  let r = CAST.get(device.id);
  if (!r) { r = { device, waiting: [], queue: [], seen: 0 }; CAST.set(device.id, r); }
  r.device = device; r.seen = Date.now();
  return r;
}
const castOnline = (r) => r.waiting.length > 0 || Date.now() - r.seen < 40_000;

// Age ratings: German FSK numbers or US ratings (Radarr/Sonarr use the country set there).
const US_AGE = { G: 0, 'TV-Y': 0, 'TV-G': 0, 'TV-Y7': 6, 'TV-Y7-FV': 6, PG: 6, 'TV-PG': 6, 'PG-13': 12, 'TV-14': 12, R: 16, 'TV-MA': 16, 'NC-17': 18 };
function ageOf(cert) {
  const c = String(cert || '').toUpperCase().replace(/^FSK\s*/, '').trim();
  if (/^\d+$/.test(c)) return Number(c);
  return US_AGE[c] ?? 99; // unknown or unrated: hidden from kids profiles
}
const allowedFor = (user, cert) => !user || !(user.maxAge > 0) || ageOf(cert) <= user.maxAge;

const ageCache = new Map();
async function itemCert(kind, id) {
  const key = `${kind}:${id}`;
  const hit = ageCache.get(key);
  if (hit && hit.until > Date.now()) return hit.cert;
  let cert = '';
  if (kind === 'movie') cert = (await arrJson('radarr', `/api/v3/movie/${id}`)).certification;
  else {
    const e = await arrJson('sonarr', `/api/v3/episode/${id}`);
    cert = (await arrJson('sonarr', `/api/v3/series/${e.seriesId}`)).certification;
  }
  ageCache.set(key, { cert: cert || '', until: Date.now() + 600_000 });
  return cert || '';
}
async function checkAllowed(user, kind, id) {
  if (user && user.maxAge > 0 && !allowedFor(user, await itemCert(kind, id))) throw new HttpError(403, 'Für dieses Profil nicht freigegeben');
}

// ---------------------------------------------------------------- watch progress (per profile, on the server)

const PROGRESS_FILE = path.join(BOOT.configDir, 'progress.json');
let PROGRESS = {};
try { PROGRESS = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')); } catch { /* none yet */ }
let progressTimer = null;
function saveProgressSoon() {
  if (progressTimer) return;
  progressTimer = setTimeout(() => {
    progressTimer = null;
    const tmp = `${PROGRESS_FILE}.tmp`;
    fsp.writeFile(tmp, JSON.stringify(PROGRESS)).then(() => fsp.rename(tmp, PROGRESS_FILE)).catch((e) => log(`Fortschritt speichern: ${e.message}`));
  }, 5000);
}
const KEY_RE = /^(movie|episode):\d+$|^audiobook:[A-Za-z0-9_-]{1,80}$/;
function setProgress(userId, key, v) {
  if (!KEY_RE.test(key)) throw new HttpError(400, 'Ungültiger Schlüssel');
  const all = (PROGRESS[userId] ||= {});
  const pos = Math.max(0, Number(v.pos) || 0); const dur = Math.max(0, Number(v.dur) || 0);
  // Audiobooks only count as finished in the last 30 seconds (8% of a 12-hour book would be an hour).
  const done = key.startsWith('audiobook:') ? dur - 30 : dur * 0.92;
  let watched = v.watched === undefined ? (dur > 0 && pos >= done) : !!v.watched;
  if (v.watched === undefined && all[key]?.watched && pos < 60) watched = true; // keep "gesehen" while just peeking in
  all[key] = { pos: watched ? 0 : pos, dur: dur || all[key]?.dur || 0, watched, at: Number(v.at) || Date.now(),
    title: String(v.title || all[key]?.title || '').slice(0, 200), series: String(v.series || all[key]?.series || '').slice(0, 200),
    seriesId: Number(v.seriesId || all[key]?.seriesId) || undefined };
  saveProgressSoon();
  return all[key];
}


// ---------------------------------------------------------------- small JSON stores: watchlist (per profile), request log

function jsonStore(name, empty) {
  const file = path.join(BOOT.configDir, name);
  let data = empty;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  let timer = null;
  return {
    get data() { return data; },
    set data(v) { data = v; },
    save() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        const tmp = `${file}.tmp`;
        fsp.writeFile(tmp, JSON.stringify(data)).then(() => fsp.rename(tmp, file)).catch((e) => log(`${name} speichern: ${e.message}`));
      }, 2000);
    },
  };
}
const WATCHLIST = jsonStore('watchlist.json', {});
const REQUESTS = jsonStore('requests.json', []);
const WL_KEY = /^(movie|series):(tmdb|tvdb):\d+$/;
const cleanItem = (b) => ({
  kind: b.kind === 'series' ? 'series' : 'movie', title: String(b.title || '').slice(0, 200), year: Number(b.year) || null,
  tmdbId: Number(b.tmdbId) || null, tvdbId: Number(b.tvdbId) || null,
  poster: /^(https:\/\/image\.tmdb\.org\/|\/(radarr|sonarr)\/MediaCover\/|\/image\?u=)/.test(String(b.poster || '')) ? String(b.poster).slice(0, 500) : null,
});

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
function newPairing(userId = null) {
  pairing = { code: String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), until: Date.now() + 600_000, tries: 0, userId };
  return pairing;
}
function usePairing(code) {
  if (!pairing || pairing.until < Date.now()) { pairing = null; throw new HttpError(400, 'Kein gültiger Kopplungscode. Unter /admin einen neuen erzeugen.'); }
  if (!safeEqual(String(code || '').replace(/\D/g, ''), pairing.code)) {
    if (++pairing.tries >= 5) pairing = null;
    throw new HttpError(401, 'Kopplungscode falsch');
  }
  const used = pairing;
  pairing = null;
  return used;
}

function browserName(req) {
  const ua = String(req.headers['user-agent'] || '');
  const b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} auf ${o}` : b;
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
    id: `i${i}`, index: i, codec: s.codec_name, language: s.tags?.language || '', languageName: langName(s.tags?.language),
    title: s.tags?.title || '', forced: s.disposition?.forced === 1, text: TEXT_SUBS.has(s.codec_name),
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


// ---------------------------------------------------------------- subtitles
// Text subtitles (embedded or as a file next to the video, e.g. "Film.de.srt") are converted to WebVTT,
// which every player understands. Picture subtitles (PGS/VobSub) only work when the device plays the file directly.

const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);
const SUB_EXT = new Set(['.srt', '.vtt', '.ass', '.ssa']);

async function externalSubs(file) {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  let names = [];
  try { names = await fsp.readdir(dir); } catch { return []; }
  return names.filter((n) => n.startsWith(`${base}.`) && SUB_EXT.has(path.extname(n).toLowerCase())).sort().map((n, i) => {
    const tags = n.slice(base.length + 1, -path.extname(n).length).toLowerCase().split('.');
    const lang = tags.map(langCode).find(Boolean) || '';
    return { id: `x${i}`, file: path.join(dir, n), codec: path.extname(n).slice(1).toLowerCase(), language: lang,
      languageName: lang ? LANGS[lang][2] : 'Unbekannt', title: tags.includes('sdh') || tags.includes('hi') ? 'Hörgeschädigte' : 'Datei',
      forced: tags.includes('forced'), text: true, external: true };
  });
}

async function probeFull(kind, id, lang = '') {
  const file = await mediaFile(kind, id);
  const info = summary(await probe(file), lang);
  info.subtitles.push(...(await externalSubs(file)).map(({ file: _f, ...x }) => x));
  return info;
}

const subJobs = new Map();
async function subtitleVtt(kind, id, subId) {
  const file = await mediaFile(kind, id);
  const st = await fsp.stat(file);
  const out = path.join(BOOT.workDir, 'subs', `${crypto.createHash('sha1').update(`${file}|${st.mtimeMs}|${subId}`).digest('hex')}.vtt`);
  if (fs.existsSync(out)) return out;
  if (subJobs.has(out)) return subJobs.get(out);
  const job = (async () => {
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const tmp = `${out}.tmp.vtt`;
    let args;
    if (subId.startsWith('i')) {
      const sub = summary(await probe(file)).subtitles.find((x) => x.id === subId);
      if (!sub) throw new HttpError(404, 'Untertitel nicht gefunden');
      if (!sub.text) throw new HttpError(415, 'Bild-Untertitel können nicht umgewandelt werden');
      args = ['-y', '-i', file, '-map', `0:s:${sub.index}`, '-c:s', 'webvtt', '-f', 'webvtt', tmp];
    } else {
      const sub = (await externalSubs(file)).find((x) => x.id === subId);
      if (!sub) throw new HttpError(404, 'Untertitel nicht gefunden');
      // Old .srt files are often Windows-1252 instead of UTF-8.
      const raw = await fsp.readFile(sub.file);
      let utf8 = true;
      try { new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { utf8 = false; }
      args = ['-y', ...(utf8 ? [] : ['-sub_charenc', 'CP1252']), '-i', sub.file, '-c:s', 'webvtt', '-f', 'webvtt', tmp];
    }
    log(`Untertitel ${subId} für ${path.basename(file)} wird vorbereitet`);
    const err = await runFfmpeg(args, 15 * 60_000);
    if (err) throw new HttpError(500, `Untertitel fehlgeschlagen: ${err}`);
    await fsp.rename(tmp, out);
    return out;
  })();
  subJobs.set(out, job);
  try { return await job; } finally { subJobs.delete(out); }
}

/** Moves every cue by -offset seconds (the browser's converted stream starts at 0 = offset). */
function shiftVtt(text, offset) {
  if (!offset) return text;
  const fmt = (t) => {
    const ms = Math.max(0, Math.round(t * 1000));
    const h = Math.floor(ms / 3600000); const m = Math.floor(ms / 60000) % 60; const s2 = Math.floor(ms / 1000) % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s2).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  };
  const sec = (x) => { const p = x.split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
  return text.replace(/((?:\d+:)?\d{2}:\d{2}\.\d{3}) --> ((?:\d+:)?\d{2}:\d{2}\.\d{3})/g,
    (_, a, b) => `${fmt(sec(a) - offset)} --> ${fmt(sec(b) - offset)}`);
}

// ---------------------------------------------------------------- cast, crew and ratings
// Movies: Radarr (TMDB data). Series and episodes: TVmaze (free, no key). Results are cached for days.

const metaCache = new Map();
function cached(key, ttl, fn) {
  const hit = metaCache.get(key);
  if (hit && hit.until > Date.now()) return hit.p;
  const p = fn();
  metaCache.set(key, { p, until: Date.now() + ttl });
  p.catch(() => metaCache.set(key, { p, until: Date.now() + 300_000 })); // retry failures after 5 minutes
  return p;
}

/** Like cached(), but an answer with gaps (a source was busy) is asked for again after a minute. */
function cachedFull(key, ttl, fn, hasGaps) {
  const p = cached(key, ttl, fn);
  p.then((x) => { const hit = metaCache.get(key); if (hit?.p === p && hasGaps(x)) hit.until = Math.min(hit.until, Date.now() + 60_000); }, () => {});
  return p;
}

async function tvmaze(apiPath, hops = 0) {
  const r = await request(`https://api.tvmaze.com${apiPath}`, { headers: { 'User-Agent': `CINX/${VERSION}`, Accept: 'application/json' } });
  if ([301, 302].includes(r.status) && r.headers.location && hops < 2) {
    return tvmaze(new URL(r.headers.location, 'https://api.tvmaze.com').pathname + new URL(r.headers.location, 'https://api.tvmaze.com').search, hops + 1);
  }
  if (r.status === 404) return null;
  if (r.status === 429) throw new HttpError(503, 'TVmaze: zu viele Anfragen, gleich nochmal');
  if (r.status >= 300) throw new HttpError(502, `TVmaze antwortet mit ${r.status}`);
  return JSON.parse(r.body.toString('utf8'));
}

const person = (c, guest = false) => ({
  name: c.person?.name || '', role: c.character?.name || '', photo: c.person?.image?.medium || '', voice: !!c.voice, guest, id: tvmazeId(c.person),
});
/** Crew as people that can be opened: [{name, role, photo, id}], each person once per role. */
const crewOf = (list, role, limit = 4) => [...new Map(list.map((c) => [c.person?.id, c.person])).values()].filter((p) => p?.name).slice(0, limit)
  .map((p) => ({ name: p.name, role, photo: p.image?.medium || '', id: tvmazeId(p) }));

/** Someone who directed and wrote appears once: "Regie, Drehbuch". */
function mergeCrew(list) {
  const by = new Map();
  for (const c of list) {
    const hit = by.get(c.id || c.name);
    if (!hit) by.set(c.id || c.name, { ...c }); else if (!hit.role.split(', ').includes(c.role)) hit.role += `, ${c.role}`;
  }
  return [...by.values()];
}

function seriesMeta(seriesId) {
  return cached(`series:${seriesId}`, 7 * 86400_000, async () => {
    const s = await arrJson('sonarr', `/api/v3/series/${seriesId}`);
    let show = s.tvdbId ? await tvmaze(`/lookup/shows?thetvdb=${s.tvdbId}`) : null;
    if (!show && s.imdbId) show = await tvmaze(`/lookup/shows?imdb=${s.imdbId}`);
    if (!show) return { source: '', cast: [], directors: [], writers: [], creators: [], crew: [] };
    const [cast, crew] = await Promise.all([tvmaze(`/shows/${show.id}/cast`), tvmaze(`/shows/${show.id}/crew`)]);
    return {
      source: 'TVmaze', tvmazeId: show.id, rating: show.rating?.average || null,
      network: show.network?.name || show.webChannel?.name || '', status: show.status || '',
      creators: (crew || []).filter((c) => c.type === 'Creator').map((c) => c.person.name),
      directors: [], writers: [],
      crew: crewOf((crew || []).filter((c) => c.type === 'Creator'), 'Idee'),
      cast: (cast || []).slice(0, 30).map((c) => person(c)),
    };
  });
}

function episodeMeta(episodeId) {
  return cached(`episode:${episodeId}`, 3 * 86400_000, async () => {
    const e = await arrJson('sonarr', `/api/v3/episode/${episodeId}`);
    const show = await seriesMeta(e.seriesId);
    const empty = { source: show.source, rating: null, directors: [], writers: [], creators: show.creators || [], crew: show.crew || [], cast: show.cast || [] };
    if (!show.tvmazeId) return empty;
    const byNum = await tvmaze(`/shows/${show.tvmazeId}/episodebynumber?season=${e.seasonNumber}&number=${e.episodeNumber}`);
    if (!byNum) return empty;
    const full = await tvmaze(`/episodes/${byNum.id}?embed[]=guestcast&embed[]=guestcrew`);
    const crew = full?._embedded?.guestcrew || [];
    const names = (re) => [...new Set(crew.filter((c) => re.test(c.guestCrewType || '')).map((c) => c.person.name))];
    const guests = (full?._embedded?.guestcast || []).map((c) => person(c, true));
    const seen = new Set();
    return {
      ...empty, rating: full?.rating?.average || null,
      directors: names(/director/i), writers: names(/writer|teleplay|story/i),
      crew: mergeCrew([...crewOf(crew.filter((c) => /director/i.test(c.guestCrewType || '')), 'Regie'), ...crewOf(crew.filter((c) => /writer|teleplay|story/i.test(c.guestCrewType || '')), 'Drehbuch'), ...(show.crew || [])]),
      image: full?.image?.original || full?.image?.medium || '',
      cast: [...show.cast, ...guests].filter((c) => { const k = `${c.name}|${c.role}`; if (seen.has(k)) return false; seen.add(k); return true; }),
    };
  });
}

function movieMeta(movieId) {
  return cached(`movie:${movieId}`, 3 * 86400_000, async () => {
    let credits = [];
    try { credits = await arrJson('radarr', `/api/v3/credit?movieId=${movieId}`); } catch { /* older Radarr */ }
    const head = (c) => (c.images || []).find((i) => i.coverType === 'headshot')?.remoteUrl || '';
    const pid = (c) => (c.personTmdbId ? `tmdb:${c.personTmdbId}` : '');
    const crew = (jobs) => [...new Set(credits.filter((c) => c.type === 'crew' && jobs.includes(c.job)).map((c) => c.personName))].slice(0, 4);
    const WRITING = ['Screenplay', 'Writer', 'Story', 'Novel', 'Author'];
    const people = (names, role, jobs) => names.map((n) => credits.find((c) => c.type === 'crew' && c.personName === n && jobs.includes(c.job)))
      .map((c) => ({ name: c.personName, role, photo: head(c), id: pid(c) }));
    const directors = crew(['Director']); const writers = crew(WRITING);
    return {
      source: 'TMDB', rating: null, creators: [],
      directors, writers, crew: mergeCrew([...people(directors, 'Regie', ['Director']), ...people(writers, 'Drehbuch', WRITING)]),
      cast: credits.filter((c) => c.type === 'cast').sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).slice(0, 30)
        .map((c) => ({ name: c.personName, role: c.character || '', photo: head(c), voice: false, guest: false, id: pid(c) })),
    };
  });
}

// ---------------------------------------------------------------- discover (like Seerr, via TMDB)
// Optional: with a free TMDB key the "Entdecken" page shows trending and popular titles. Search works without it
// (Radarr/Sonarr look titles up themselves).

async function tmdbGet(apiPath, params = {}, key = S.tmdbKey) {
  if (!key) throw new HttpError(503, 'Kein TMDB-Schlüssel eingetragen');
  const u = new URL(`https://api.themoviedb.org/3${apiPath}`);
  const bearer = key.length > 60; // v4 read access token instead of a v3 key
  if (!bearer) u.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries({ language: 'de-DE', ...params })) u.searchParams.set(k, v);
  const r = await request(u.toString(), { headers: { Accept: 'application/json', 'User-Agent': `CINX/${VERSION}`, ...(bearer ? { Authorization: `Bearer ${key}` } : {}) }, timeout: 12000 });
  if (r.status === 401) throw new HttpError(502, 'TMDB: Schlüssel ungültig');
  if (r.status === 429) throw new HttpError(503, 'TMDB: zu viele Anfragen, gleich nochmal');
  if (r.status >= 300) throw new HttpError(502, `TMDB antwortet mit ${r.status}`);
  return JSON.parse(r.body.toString('utf8'));
}

async function testTmdb(key) {
  if (!key) return { ok: false, message: 'Schlüssel fehlt' };
  try { await tmdbGet('/configuration', {}, String(key).trim()); return { ok: true, message: 'TMDB verbunden' }; } catch (e) { return { ok: false, message: e.message }; }
}

function tmdbGenres(lang) {
  return cached(`tmdb:genres:${lang}`, 7 * 86400_000, async () => {
    const [m, t] = await Promise.all([tmdbGet('/genre/movie/list', { language: langTag(lang) }), tmdbGet('/genre/tv/list', { language: langTag(lang) })]);
    return { movie: m.genres || [], tv: t.genres || [] };
  });
}
function similarList(kind, id, lang) {
  return cached(`similar:${kind}:${id}:${lang}`, 86400_000, async () => {
    const j = await tmdbGet(`/${kind}/${id}/recommendations`, { language: langTag(lang) });
    return { results: (j.results || []).filter((x) => !x.adult).map((x) => tmdbItem(x, kind)).filter(Boolean) };
  });
}
function genreList(kind, genre, page, lang) {
  return cached(`genre:${kind}:${genre}:${page}:${lang}`, 3600_000, async () => {
    const j = await tmdbGet(`/discover/${kind}`, { language: langTag(lang), with_genres: String(genre), sort_by: 'popularity.desc', 'vote_count.gte': '50', page: String(page) });
    return { page: j.page, pages: j.total_pages, results: (j.results || []).filter((x) => !x.adult).map((x) => tmdbItem(x, kind)).filter(Boolean) };
  });
}
const DISCOVER = {
  trending: ['/trending/all/week'], 'movie-popular': ['/movie/popular', 'movie'], 'movie-now': ['/movie/now_playing', 'movie', { region: 'CH' }],
  'movie-upcoming': ['/movie/upcoming', 'movie', { region: 'CH' }], 'movie-top': ['/movie/top_rated', 'movie'],
  'tv-popular': ['/tv/popular', 'tv'], 'tv-airing': ['/tv/on_the_air', 'tv'], 'tv-top': ['/tv/top_rated', 'tv'],
};
const IMG = (p, size) => (p ? `https://image.tmdb.org/t/p/${size}${p}` : null);
function tmdbItem(x, kind) {
  const k = kind || x.media_type;
  if (k !== 'movie' && k !== 'tv') return null;
  const date = x.release_date || x.first_air_date || '';
  return { kind: k === 'tv' ? 'series' : 'movie', tmdbId: x.id, title: x.title || x.name || '', year: Number(date.slice(0, 4)) || null, date,
    overview: x.overview || '', poster: IMG(x.poster_path, 'w342'), backdrop: IMG(x.backdrop_path, 'w1280'), rating: x.vote_average || 0, votes: x.vote_count || 0 };
}
function discoverList(name, page, lang) {
  const d = DISCOVER[name];
  if (!d) throw new HttpError(404, 'Unbekannte Liste');
  return cached(`discover:${name}:${page}:${lang}`, 3600_000, async () => {
    const j = await tmdbGet(d[0], { language: langTag(lang), page: String(page), ...(d[2] || {}) });
    return { page: j.page, pages: j.total_pages, results: (j.results || []).filter((x) => !x.adult).map((x) => tmdbItem(x, d[1])).filter(Boolean) };
  });
}
function tvdbOf(tmdbId) {
  return cached(`tvdb:${tmdbId}`, 7 * 86400_000, async () => (await tmdbGet(`/tv/${tmdbId}/external_ids`)).tvdb_id || null);
}

// ---------------------------------------------------------------- discover without a TMDB key
// No account needed: films from Radarr's own metadata service (IMDb lists, similar films, German
// translations), series from TVmaze's schedule. Used only while no TMDB key is set.

const RADARR_META = 'https://api.radarr.video/v1';
async function radarrMeta(apiPath, opts = {}) {
  const r = await request(RADARR_META + apiPath, { timeout: 20000, ...opts, headers: { Accept: 'application/json', 'User-Agent': `CINX/${VERSION}`, ...(opts.headers || {}) } });
  if (r.status >= 300) throw new HttpError(502, `Radarr-Metadaten antworten mit ${r.status}`);
  return JSON.parse(r.body.toString('utf8'));
}
const tmdbSize = (u, size) => (u ? u.replace('/t/p/original/', `/t/p/${size}/`) : null);
/** Translation of a film: the country's main variant first (fr-FR before fr-CA). English is the service's own text. */
function translation(m, lang) {
  const list = m.Translations || [];
  return list.find((t) => t.Language === langTag(lang)) || list.find((t) => langCode(t.Language) === lang) || (lang === 'en' ? { Title: m.Title, Overview: m.Overview } : null);
}
function metaItem(m, lang) {
  const tr = translation(m, lang);
  const img = (type) => (m.Images || []).find((i) => i.CoverType === type)?.Url;
  const r = m.MovieRatings || m.Ratings || {};
  return {
    kind: 'movie', tmdbId: m.TmdbId, title: tr?.Title || m.Title || '', year: m.Year || null, date: m.InCinema || m.DigitalRelease || '',
    overview: tr?.Overview || m.Overview || '', poster: tmdbSize(img('Poster'), 'w342'), backdrop: tmdbSize(img('Fanart'), 'w1280'),
    rating: r.Tmdb?.Value || r.Imdb?.Value || 0, votes: r.Tmdb?.Count || 0, popularity: m.Popularity || 0, imdb: r.Imdb?.Value || 0,
  };
}
const FREE_MOVIE_LISTS = {
  trending: ['/list/stevenlu', (a, b) => b.popularity - a.popularity],
  'movie-popular': ['/list/imdb/popular', (a, b) => b.popularity - a.popularity],
  'movie-top': ['/list/imdb/top250', (a, b) => b.imdb - a.imdb],
};
function freeMovieList(name, lang) {
  const [apiPath, order] = FREE_MOVIE_LISTS[name];
  return cached(`free:${name}:${lang}`, 6 * 3600_000, async () => {
    const list = await radarrMeta(apiPath);
    return { page: 1, pages: 1, results: (Array.isArray(list) ? list : []).filter((x) => x.TmdbId).map((x) => metaItem(x, lang)).sort(order).slice(0, 60) };
  });
}
function freeSimilar(tmdbId, lang) {
  return cached(`free:similar:${tmdbId}:${lang}`, 86400_000, async () => {
    const m = await radarrMeta(`/movie/${Number(tmdbId)}`);
    const ids = (m.Recommendations || []).map((x) => x.TmdbId).filter(Boolean).slice(0, 20);
    if (!ids.length) return { results: [] };
    const body = Buffer.from(JSON.stringify(ids));
    const list = await radarrMeta('/movie/bulk', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } });
    return { results: (Array.isArray(list) ? list : []).filter((x) => x.TmdbId).map((x) => metaItem(x, lang)) };
  });
}
// Series with new episodes in the next days (streaming, US, UK), one entry per show, most followed first.
const TV_TYPES = new Set(['Scripted', 'Animation', 'Documentary', 'Reality']);
const tvmazeItem = (s) => ({ kind: 'series', tvdbId: s.externals.thetvdb, tmdbId: null, title: s.name, year: Number((s.premiered || '').slice(0, 4)) || null,
  date: s.premiered || '', overview: String(s.summary || '').replace(/<[^>]*>/g, '').trim(), poster: s.image?.medium || s.image?.original || null, backdrop: null,
  rating: s.rating?.average || 0, votes: 0 });
function freeAiring() {
  return cached('free:tv-airing', 6 * 3600_000, async () => {
    const days = [0, 1, 2, 3].map((d) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10));
    const shows = new Map();
    for (const d of days) {
      for (const p of [`/schedule/web?date=${d}`, `/schedule?country=US&date=${d}`, `/schedule?country=GB&date=${d}`]) {
        const eps = await tvmaze(p).catch(() => null); // one after the other: TVmaze allows about 20 calls in 10 seconds
        for (const e of eps || []) { const s = e._embedded?.show || e.show; if (s && !shows.has(s.id)) shows.set(s.id, s); }
      }
    }
    const results = [...shows.values()]
      .filter((s) => s.externals?.thetvdb && s.image && TV_TYPES.has(s.type))
      .sort((a, b) => (b.weight || 0) - (a.weight || 0)).slice(0, 60)
      .map(tvmazeItem);
    return { page: 1, pages: 1, results };
  });
}
// Radarr's own "Discover": films that fit the library, from the user's Radarr.
async function radarrRecommendations() {
  const list = await arrJson('radarr', '/api/v3/importlist/movie?includeRecommendations=true&includeTrending=false&includePopular=false');
  return { results: (Array.isArray(list) ? list : []).filter((m) => m.tmdbId && !m.isExisting && !m.isExcluded).slice(0, 40).map((m) => {
    const img = (type) => m.remotePoster && type === 'poster' ? m.remotePoster : (m.images || []).find((i) => i.coverType === type)?.remoteUrl;
    return { kind: 'movie', tmdbId: m.tmdbId, title: m.title, year: m.year || null, date: m.inCinemas || '', overview: m.overview || '',
      poster: tmdbSize(img('poster'), 'w342'), backdrop: tmdbSize(img('fanart'), 'w1280'), rating: m.ratings?.tmdb?.value || m.ratings?.imdb?.value || 0, votes: 0 };
  }) };
}

// ---------------------------------------------------------------- trailers (YouTube)
// First a trailer in the viewer's language (TMDB, else YouTube search), then an English one (TMDB, Radarr's trailer id,
// YouTube search). Real trailers before teasers. Cached for a day.

function pickTrailer(lists) {
  const all = lists.flatMap((l) => (l?.results || []).filter((v) => v.site === 'YouTube' && v.key));
  const score = (v) => (v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 1 : 2) * 10 + (v.official ? 0 : 1);
  const best = all.sort((a, b) => score(a) - score(b))[0];
  return best ? { key: best.key, name: best.name, lang: best.iso_639_1 || '' } : null;
}

const tmdbVideo = async (apiPath, lang) => pickTrailer([await tmdbGet(apiPath, { language: langTag(lang) }).catch(() => null)]);

// Without a TMDB key (or when TMDB has nothing): search YouTube for "<Titel> <Jahr> Trailer" and pick the best hit.
// No account and no key; YouTube's own result page first, a public Invidious instance as fallback.
/** How trailers are called per language: what to search for, and how a hit shows its language. Others: English only. */
const TRAILER_WORDS = {
  de: ['Trailer Deutsch', /\b(deutsch|german|ger)\b/], fr: ['bande annonce VF', /\b(vf|vostfr|francais|francaise|french|bande annonce)\b/],
  es: ['tráiler español', /\b(espanol|castellano|latino|spanish)\b/], it: ['trailer italiano', /\b(italiano|ita|italian)\b/],
  pt: ['trailer português', /\b(portugues|dublado|legendado)\b/], nl: ['trailer Nederlands', /\b(nederlands|nederlandse|dutch)\b/],
  pl: ['zwiastun PL', /\b(zwiastun|polski|pl)\b/], tr: ['fragman Türkçe', /\b(fragman|fragmani|turkce)\b/],
};
const YT_ID = /^[\w-]{11}$/;
const YT_BAD = /reaction|react|review|kritik|fan.?made|concept|parod|breakdown|explained|erklärt|recap|zusammenfassung|ending|analyse|analysis|interview|behind the scenes|making of|but in |honest trailer|pitch meeting|everything wrong|soundtrack|\bost\b|\bclip\b|szene|scene|tv spot|\bai\b|\bki\b/i;
const fold = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function ytResults(q, lang) {
  // YouTube now and then answers with a page without results: ask twice.
  for (let attempt = 0; attempt < 2; attempt++) try {
    const u = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=${lang}&gl=CH`;
    const r = await request(u, { timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
      'Accept-Language': lang === 'en' ? 'en' : `${lang},en;q=0.6`, Cookie: 'SOCS=CAI; CONSENT=YES+1' } });
    // Read the video entries straight from the page text: sturdier than parsing all of ytInitialData.
    const html = r.status === 200 ? r.body.toString('utf8') : '';
    const list = [];
    const mark = '"videoRenderer":{"videoId":"';
    for (let i = html.indexOf(mark); i >= 0 && list.length < 25; i = html.indexOf(mark, i + mark.length)) {
      const chunk = html.slice(i, i + 8000);
      const id = chunk.slice(mark.length, mark.length + 11);
      const title = /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(chunk)?.[1];
      const len = /"lengthText":\{[\s\S]{0,600}?"simpleText":"([\d:]+)"/.exec(chunk)?.[1] || '';
      if (!title || list.some((v) => v.id === id)) continue;
      let text = title;
      try { text = JSON.parse('"' + title + '"'); } catch { /* keep raw */ }
      list.push({ id, title: text, secs: len.split(':').reduce((x, y) => x * 60 + (Number(y) || 0), 0), channel: '' });
    }
    if (list.length) return list;
  } catch { /* fall through */ }
  for (const host of ['inv.nadeko.net', 'yewtu.be', 'invidious.nerdvpn.de']) {
    try {
      const r = await request(`https://${host}/api/v1/search?q=${encodeURIComponent(q)}&type=video&hl=${lang}`, { timeout: 8000, headers: { Accept: 'application/json', 'User-Agent': `CINX/${VERSION}` } });
      if (r.status !== 200) continue;
      const j = JSON.parse(r.body.toString('utf8'));
      if (Array.isArray(j) && j.length) return j.filter((x) => x.videoId).slice(0, 25).map((x) => ({ id: x.videoId, title: x.title || '', secs: x.lengthSeconds || 0, channel: x.author || '' }));
    } catch { /* next */ }
  }
  return [];
}

/** Best hit for one of the titles (original, translated); with [lang] only videos that name this language. */
function ytPick(list, titles, year, season, lang) {
  const wants = titles.map((t) => fold(t).split(' ').filter((w) => w.length > 1)).filter((w) => w.length);
  const inLang = lang ? TRAILER_WORDS[lang][1] : null;
  const score = (v) => {
    const t = fold(v.title);
    if (!YT_ID.test(v.id) || YT_BAD.test(v.title)) return -1;
    if (v.secs && (v.secs < 30 || v.secs > 360)) return -1;
    const words = new Set(t.split(' '));
    if (!wants.some((want) => want.filter((w) => words.has(w)).length / want.length >= 0.6)) return -1;
    if (!/trailer|teaser|bande annonce|zwiastun|fragman/.test(t)) return -1;
    if (inLang && !inLang.test(t)) return -1;
    let n = 10 + (/teaser/.test(t) ? 0 : 4);
    if (/offiziell|official|officiel|oficial|ufficiale/.test(t)) n += 3;
    if (year && t.includes(String(year))) n += 2;
    if (season && (t.includes(`staffel ${season}`) || t.includes(`season ${season}`) || t.includes(`saison ${season}`))) n += 8;
    else if (season && /(staffel|season|saison) \d/.test(t)) n -= 6;
    return n;
  };
  const best = list.map((v) => ({ v, n: score(v) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)[0];
  return best ? { key: best.v.id, name: best.v.title, lang: lang || '', source: 'YouTube-Suche' } : null;
}

/** YouTube search in the viewer's language, or (lang 'en') the general English one. */
function ytTrailer(titles, year, season, lang) {
  const names = [...new Set(titles.filter(Boolean))];
  if (!names.length || (lang !== 'en' && !TRAILER_WORDS[lang])) return Promise.resolve(null);
  return cached(`ytsearch:${names.map(fold).join('|')}:${year || ''}:${season || ''}:${lang}`, 7 * 86400_000, async () => {
    const title = names[0];
    const what = season ? `${title} ${lang === 'de' ? 'Staffel' : 'Season'} ${season}` : `${title}${year ? ` ${year}` : ''}`;
    const list = await ytResults(`${what} ${lang === 'en' ? 'official trailer' : TRAILER_WORDS[lang][0]}`, lang);
    // No answer at all (YouTube busy): fail, so the cache tries again in a few minutes instead of a week.
    if (!list.length) throw new Error('YouTube-Suche ohne Antwort');
    return ytPick(list, names, year, season, lang === 'en' ? null : lang);
  });
}

/** [paths]: TMDB video lists, the most specific first. [titles]: the translated title first. [known]: Radarr's trailer id. */
async function findTrailer({ paths = [], titles, year, season, known, lang }) {
  const tmdb = async (l) => {
    if (S.tmdbKey) for (const p of paths) { const t = await tmdbVideo(p, l); if (t) return t; }
    return null;
  };
  let busy = false;
  const yt = (l) => ytTrailer(titles, year, season, l).catch((e) => { busy = true; log(`Trailer ${titles.filter(Boolean)[0]} (${l}): ${e.message}`); return null; });
  const own = lang === 'en' ? null : await tmdb(lang) || await yt(lang);
  const t = own || await tmdb('en') || (YT_ID.test(known || '') ? { key: known, name: 'Trailer', lang: '' } : null) || await yt('en');
  // Nothing found because YouTube was busy: an error, so nobody remembers "no trailer" for a day.
  if (!t && busy) throw new HttpError(503, 'YouTube-Suche ohne Antwort');
  return t && busy ? { ...t, busy } : t;
}

function trailerFor(kind, id, season, lang) {
  return cachedFull(`trailer:${kind}:${id}:${season || ''}:${lang}`, 86400_000, async () => {
    if (kind === 'movie') {
      const mv = await arrJson('radarr', `/api/v3/movie/${id}`);
      const t = await movieText(mv.tmdbId, lang).catch(() => null);
      return findTrailer({ paths: mv.tmdbId ? [`/movie/${mv.tmdbId}/videos`] : [], titles: [t?.title, mv.title], year: mv.year, known: mv.youTubeTrailerId, lang });
    }
    const sr = await arrJson('sonarr', `/api/v3/series/${id}`);
    const tmdbId = await tmdbTv(sr.tvdbId, sr.tmdbId).catch(() => null);
    const t = tmdbId ? await seriesText(sr.tvdbId, tmdbId, lang).catch(() => null) : null;
    const paths = tmdbId ? [...(season ? [`/tv/${tmdbId}/season/${season}/videos`] : []), `/tv/${tmdbId}/videos`] : [];
    return findTrailer({ paths, titles: [t?.title, sr.title], year: sr.year, season, lang });
  }, (t) => t?.busy);
}

// ---------------------------------------------------------------- texts in the viewer's language
// Radarr and Sonarr describe titles in their own language (Sonarr: always English). Each device gets the text in its
// language: TMDB with a key; without one films from Radarr's metadata service and series from Wikipedia.

const LANG_TAG = { de: 'de-DE', en: 'en-US', fr: 'fr-FR', it: 'it-IT', es: 'es-ES', pt: 'pt-PT', zh: 'zh-CN' };
const langTag = (lang) => LANG_TAG[lang] || lang;
/** Language of the device: ?lang= or the browser's/app's Accept-Language; German when nothing is known. */
function langOf(req, url) {
  const tags = [url.searchParams.get('lang'), ...String(req.headers['accept-language'] || '').split(',').map((x) => x.split(';')[0].trim())];
  return tags.map(langCode).find(Boolean) || 'de';
}

const cut = (text, max) => {
  const t = String(text || '').replace(/\s+\n/g, '\n').trim();
  if (t.length <= max) return t;
  const part = t.slice(0, max);
  const end = Math.max(part.lastIndexOf('. '), part.lastIndexOf('.\n'));
  return end > max * 0.4 ? part.slice(0, end + 1) : `${part.slice(0, part.lastIndexOf(' '))} …`;
};

/** One question to Wikidata. Its normal API allows only a few calls a minute, so everything is asked for at once here. */
async function wikidata(query, again = true) {
  const r = await request(`https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`,
    { headers: { Accept: 'application/sparql-results+json', 'User-Agent': `CINX/${VERSION}` }, timeout: 20000 }).catch((e) => ({ status: 599, error: e.message }));
  if (r.status >= 300 && again) { await new Promise((ok) => setTimeout(ok, 1500)); return wikidata(query, false); }
  if (r.status >= 300) log(`Wikidata: ${r.error || r.status}`);
  if (r.status >= 300) throw new HttpError(502, `Wikidata antwortet mit ${r.status}`);
  return JSON.parse(r.body.toString('utf8')).results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}
/** Short introduction of a Wikipedia article, given its address. */
async function wikiIntro(address) {
  const m = /^https:\/\/([a-z-]+)\.wikipedia\.org\/wiki\/(.+)$/.exec(address || '');
  if (!m) return null;
  const r = await request(`https://${m[1]}.wikipedia.org/api/rest_v1/page/summary/${m[2].replace(/\//g, '%2F')}`, { headers: { Accept: 'application/json', 'User-Agent': `CINX/${VERSION}` }, timeout: 12000 });
  if (r.status === 404) return null;
  if (r.status >= 300) throw new HttpError(502, `Wikipedia antwortet mit ${r.status}`);
  const text = String(JSON.parse(r.body.toString('utf8')).extract || '').trim();
  return text ? { text, lang: m[1], source: 'Wikipedia' } : null;
}

const NO_TEXT = { title: '', overview: '', lang: '', source: '' };
function movieText(tmdbId, lang) {
  if (!tmdbId) return Promise.resolve(NO_TEXT);
  return cached(`text:movie:${tmdbId}:${lang}`, 7 * 86400_000, async () => {
    if (S.tmdbKey) {
      const m = await tmdbGet(`/movie/${tmdbId}`, { language: langTag(lang) }).catch(() => null);
      if (m?.overview) return { title: m.title || '', overview: m.overview, lang, source: 'TMDB' };
    }
    const m = await radarrMeta(`/movie/${Number(tmdbId)}`);
    const t = translation(m, lang);
    return t?.Overview ? { title: t.Title || m.Title || '', overview: t.Overview, lang, source: 'TMDB' } : { ...NO_TEXT, title: t?.Title || '' };
  });
}
async function tmdbTv(tvdbId, tmdbId) {
  if (!S.tmdbKey) return null;
  if (tmdbId) return tmdbId;
  if (!tvdbId) return null;
  return cached(`tmdbtv:${tvdbId}`, 7 * 86400_000, async () => (await tmdbGet(`/find/${tvdbId}`, { external_source: 'tvdb_id' })).tv_results?.[0]?.id || null);
}
function seriesText(tvdbId, tmdbId, lang) {
  return cached(`text:series:${tvdbId || ''}:${tmdbId || ''}:${lang}`, 7 * 86400_000, async () => {
    const id = await tmdbTv(tvdbId, tmdbId).catch(() => null);
    if (id) {
      const t = await tmdbGet(`/tv/${id}`, { language: langTag(lang) }).catch(() => null);
      if (t?.overview) return { title: t.name || '', overview: t.overview, lang, source: 'TMDB' };
    }
    if (lang === 'en' || !tvdbId) return NO_TEXT; // Sonarr's own text is English already
    const hit = (await wikidata(`SELECT ?a WHERE { ?s wdt:P4835 "${Number(tvdbId)}" . ?a schema:about ?s ; schema:isPartOf <https://${lang}.wikipedia.org/> } LIMIT 1`))[0];
    const w = await wikiIntro(hit?.a);
    return w ? { title: '', overview: w.text, lang, source: w.source } : NO_TEXT;
  });
}
/** Titles and descriptions of a season (only with a TMDB key), by episode number. Dates guard against other numberings. */
function seasonTexts(seriesId, season, lang) {
  return cached(`text:season:${seriesId}:${season}:${lang}`, 86400_000, async () => {
    if (!S.tmdbKey) return {};
    const sr = await arrJson('sonarr', `/api/v3/series/${seriesId}`);
    const id = await tmdbTv(sr.tvdbId, sr.tmdbId);
    if (!id) return {};
    const [own, j] = await Promise.all([arrJson('sonarr', `/api/v3/episode?seriesId=${seriesId}&seasonNumber=${season}`), tmdbGet(`/tv/${id}/season/${season}`, { language: langTag(lang) })]);
    const dates = new Map(own.map((e) => [e.episodeNumber, e.airDate]));
    const out = {};
    for (const e of j.episodes || []) {
      const mine = dates.get(e.episode_number);
      if (mine && e.air_date && Math.abs(new Date(mine) - new Date(e.air_date)) > 3 * 86400_000) continue;
      // TMDB answers "Folge 3" / "Episode 3" where there is no translated title.
      const title = /^\S+ \d+$/.test(e.name || '') ? '' : e.name || '';
      if (e.overview || title) out[e.episode_number] = { title, overview: e.overview || '', lang, source: 'TMDB' };
    }
    return out;
  });
}

// ---------------------------------------------------------------- people: profile and what to watch with them
// ids: "tmdb:<id>" (films, from Radarr) or "tvmaze:<id>" (series). With a TMDB key everything comes from there; without
// one: life and films from Wikidata/Wikipedia, film details from Radarr's metadata service, series from TVmaze.

const CREW_ROLE = { Director: 'Regie', Writer: 'Drehbuch', Screenplay: 'Drehbuch', Story: 'Drehbuch', Novel: 'Vorlage', Author: 'Vorlage', Creator: 'Idee' };
const NOT_A_ROLE = /\b(self|himself|herself|themselves|selbst)\b/i;
const tvmazeId = (p) => (p?.id ? `tvmaze:${p.id}` : '');
/** One line per title, roles joined. */
function mergeTitles(list) {
  const by = new Map();
  for (const t of list) {
    const key = `${t.kind}:${t.tmdbId || `tvdb${t.tvdbId}`}`;
    const hit = by.get(key);
    if (!hit) by.set(key, t);
    else if (t.role && !hit.role.split(', ').includes(t.role)) hit.role = hit.role ? `${hit.role}, ${t.role}` : t.role;
  }
  return [...by.values()].sort((a, b) => b.weight - a.weight);
}

async function tmdbPerson(id, lang) {
  const p = await tmdbGet(`/person/${id}`, { language: langTag(lang), append_to_response: 'combined_credits' });
  let bio = p.biography || ''; let bioLang = lang;
  if (!bio && lang !== 'en') { bio = (await tmdbGet(`/person/${id}`, { language: 'en-US' }).catch(() => null))?.biography || ''; bioLang = 'en'; }
  const item = (x, role) => ({ ...tmdbItem(x), role, weight: x.vote_count || 0 });
  const usable = (x) => !x.adult && (x.media_type === 'movie' || x.media_type === 'tv');
  const titles = [
    ...(p.combined_credits?.cast || []).filter((x) => usable(x) && !NOT_A_ROLE.test(x.character || '') && !(x.genre_ids || []).some((g) => g === 10767 || g === 10763)).map((x) => item(x, x.character || '')),
    ...(p.combined_credits?.crew || []).filter((x) => usable(x) && CREW_ROLE[x.job]).map((x) => item(x, CREW_ROLE[x.job])),
  ];
  return { name: p.name, photo: IMG(p.profile_path, 'h632') || '', birthday: p.birthday || '', deathday: p.deathday || '', place: p.place_of_birth || '',
    bio: cut(bio, 2500), bioLang, source: 'TMDB', titles: mergeTitles(titles) };
}

/** TMDB person for a TVmaze one: same name, and the same birthday when both know it. */
async function tmdbPersonOf(tv) {
  const j = await tmdbGet('/search/person', { query: tv.name });
  for (const c of (j.results || []).filter((x) => fold(x.name) === fold(tv.name)).slice(0, 3)) {
    if (!tv.birthday) return c.id;
    const d = await tmdbGet(`/person/${c.id}`, { language: 'en-US' }).catch(() => null);
    if (!d?.birthday || d.birthday === tv.birthday) return c.id;
  }
  return null;
}

/** Library films by person, asked from the own Radarr film by film (only needed without a TMDB key). */
function libraryCredits() {
  return cached('people:library', 12 * 3600_000, async () => {
    const by = new Map();
    if (!has.radarr()) return by;
    const movies = (await arrJson('radarr', '/api/v3/movie')).filter((m) => m.hasFile);
    const next = movies.values();
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (const m of next) {
        for (const c of await arrJson('radarr', `/api/v3/credit?movieId=${m.id}`).catch(() => [])) {
          const role = c.type === 'cast' ? c.character || '' : CREW_ROLE[c.job];
          if (role === undefined || !c.personTmdbId) continue;
          const e = by.get(c.personTmdbId) || { name: c.personName, photo: '', titles: [] };
          e.photo ||= (c.images || []).find((i) => i.coverType === 'headshot')?.remoteUrl || '';
          e.titles.push({ kind: 'movie', tmdbId: m.tmdbId, title: m.title, year: m.year || null, role, weight: 0 });
          by.set(c.personTmdbId, e);
        }
      }
    }));
    return by;
  });
}

/** Life dates, articles and films of a person, found by TMDB id or (same name) for a TVmaze person. */
async function wikiPerson(tmdbId, tv, lang) {
  const quoted = (x) => JSON.stringify(String(x));
  const rows = await wikidata(`SELECT ?tmdb ?birth ?death ?place ?own ?en (GROUP_CONCAT(DISTINCT ?t; separator=",") AS ?films) WHERE {
    ${tmdbId ? `?p wdt:P4985 "${tmdbId}" . BIND("${tmdbId}" AS ?tmdb)` : `?p rdfs:label ${quoted(tv.name)}@en ; wdt:P4985 ?tmdb .`}
    OPTIONAL { ?p wdt:P569 ?birth } OPTIONAL { ?p wdt:P570 ?death }
    OPTIONAL { ?p wdt:P19 ?pl . ?pl rdfs:label ?place . FILTER(LANG(?place) = "${lang}") }
    OPTIONAL { ?own schema:about ?p ; schema:isPartOf <https://${lang}.wikipedia.org/> }
    OPTIONAL { ?en schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> }
    OPTIONAL { ?f wdt:P161|wdt:P57|wdt:P58 ?p ; wdt:P4947 ?t }
  } GROUP BY ?tmdb ?birth ?death ?place ?own ?en LIMIT 8`);
  for (const x of rows) for (const k of ['birth', 'death']) x[k] = /^\d{4}-\d{2}-\d{2}/.exec(x[k] || '')?.[0] || '';
  if (tmdbId) return rows[0] || null;
  // The same name alone is not enough: the birthday has to match, or there is only one such person and no birthday to compare.
  const same = tv.birthday ? rows.find((x) => x.birth === tv.birthday) : null;
  return same || (new Set(rows.map((x) => x.tmdb)).size === 1 && (!tv.birthday || !rows[0].birth) ? rows[0] : null);
}
async function freeFilms(ids, personId, lang) {
  if (!ids.length) return [];
  const body = Buffer.from(JSON.stringify(ids.slice(0, 200)));
  const list = await radarrMeta('/movie/bulk', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } });
  return (Array.isArray(list) ? list : []).filter((m) => m.TmdbId && !m.Softcore).flatMap((m) => {
    const roles = [...(m.Credits?.Cast || []).filter((c) => c.TmdbId === personId).map((c) => c.Character || ''),
      ...(m.Credits?.Crew || []).filter((c) => c.TmdbId === personId && CREW_ROLE[c.Job]).map((c) => CREW_ROLE[c.Job])];
    if (roles.length && roles.every((x) => NOT_A_ROLE.test(x))) return [];
    const it = metaItem(m, lang);
    return (roles.length ? roles : ['']).map((role) => ({ ...it, role, weight: it.votes }));
  });
}
async function freeSeries(id) {
  const [cast, crew] = await Promise.all([tvmaze(`/people/${id}/castcredits?embed[]=show&embed[]=character`), tvmaze(`/people/${id}/crewcredits?embed=show`)]);
  const item = (c, role) => {
    const s = c._embedded?.show;
    return s?.externals?.thetvdb && TV_TYPES.has(s.type) ? { ...tvmazeItem(s), role, weight: (s.weight || 0) * 60 } : null;
  };
  return [...(cast || []).filter((c) => !c.self).map((c) => item(c, c._embedded?.character?.name || '')),
    ...(crew || []).filter((c) => c.type === 'Creator').map((c) => item(c, 'Idee'))].filter(Boolean);
}

async function freePerson(src, id, lang) {
  let partial = false;
  const soft = (what, p, empty) => p.catch((e) => { partial = true; log(`Person ${src}:${id}, ${what}: ${e.message}`); return empty; });
  let tv = src === 'tvmaze' ? await tvmaze(`/people/${id}`) : null;
  if (src === 'tvmaze' && !tv) throw new HttpError(404, 'Person nicht gefunden');
  const wiki = await soft('Wikidata', wikiPerson(src === 'tmdb' ? id : 0, tv, lang), null);
  const tmdbId = src === 'tmdb' ? id : Number(wiki?.tmdb) || 0;
  // The own library index may take a moment on the first call: do not hold up the page for it.
  const lib = tmdbId ? await Promise.race([libraryCredits().catch(() => null), new Promise((ok) => { setTimeout(ok, 6000, null); })]) : null;
  const own = lib?.get(tmdbId);
  if (tmdbId && !lib) partial = true;
  const films = await soft('Filme', freeFilms((wiki?.films || '').split(',').map(Number).filter(Boolean), tmdbId, lang), []);
  const article = decodeURIComponent((wiki?.en || wiki?.own || '').split('/wiki/')[1] || '').replace(/_/g, ' ').replace(/ \(.*\)$/, '');
  const name = tv?.name || own?.name || article;
  if (!name) throw new HttpError(404, 'Zu dieser Person ist nichts bekannt');
  if (!tv) {
    const hits = (await soft('TVmaze', tvmaze(`/search/people?q=${encodeURIComponent(name)}`), null) || []).map((x) => x.person);
    tv = hits.find((x) => fold(x.name) === fold(name) && (!x.birthday || !wiki?.birth || x.birthday === wiki.birth)) || null;
  }
  const [bio, series] = await Promise.all([
    soft('Wikipedia', wikiIntro(wiki?.own || wiki?.en), null),
    tv ? soft('Serien', freeSeries(tv.id), []) : [],
  ]);
  // Wikidata writes "only the year is known" as 1 January.
  const day = (d) => (d || '').replace(/-01-01$/, '');
  return { name, photo: own?.photo || tv?.image?.original || tv?.image?.medium || '', birthday: tv?.birthday || day(wiki?.birth), deathday: tv?.deathday || day(wiki?.death), place: wiki?.place || '',
    bio: bio?.text || '', bioLang: bio?.lang || '', source: [bio?.source, films.length || own ? 'TMDB' : '', tv ? 'TVmaze' : ''].filter(Boolean).join(', '),
    titles: mergeTitles([...films, ...series, ...(own?.titles || [])]), partial };
}

function personOf(src, id, lang) {
  return cachedFull(`person:${src}:${id}:${lang}:${S.tmdbKey ? 'k' : ''}`, 86400_000, async () => {
    if (S.tmdbKey) {
      const tid = src === 'tmdb' ? id : await tvmaze(`/people/${id}`).then((x) => (x ? tmdbPersonOf(x) : null)).catch(() => null);
      const x = tid ? await tmdbPerson(tid, lang).catch((e) => { log(`Person ${src}:${id}: ${e.message}`); return null; }) : null;
      if (x) return x;
    }
    return freePerson(src, id, lang);
  }, (x) => x.partial);
}

/** Profile for one viewer: what the library has with this person, and (if allowed to ask) what could be requested. */
async function personView(src, id, lang, user, mayRequest) {
  const { titles, partial, ...p } = await personOf(src, id, lang);
  const [movies, series] = await Promise.all([
    has.radarr() ? arrJson('radarr', '/api/v3/movie').catch(() => []) : [],
    has.sonarr() ? arrJson('sonarr', '/api/v3/series').catch(() => []) : [],
  ]);
  const byTmdb = (list) => new Map(list.filter((x) => x.tmdbId).map((x) => [x.tmdbId, x]));
  const mv = byTmdb(movies); const st = byTmdb(series);
  const sv = new Map(series.map((x) => [x.tvdbId, x]));
  const library = []; const more = [];
  for (const { weight, popularity, imdb, votes, ...t } of titles) {
    const hit = t.kind === 'movie' ? mv.get(t.tmdbId) : st.get(t.tmdbId) || sv.get(t.tvdbId);
    const there = hit && (t.kind === 'movie' ? hit.hasFile : (hit.statistics?.episodeFileCount || 0) > 0);
    if (there) {
      if (allowedFor(user, hit.certification) && !library.some((x) => x.kind === t.kind && x.id === hit.id)) library.push({ kind: t.kind, id: hit.id, title: hit.title, year: hit.year || null, role: t.role });
    } else if (mayRequest && !(user?.maxAge > 0) && t.poster && more.length < 40 && (t.kind === 'movie' ? has.radarr() : has.sonarr())) more.push(t);
  }
  return { ...p, library, more };
}

// ---------------------------------------------------------------- audiobooks
// Audiobookshelf (library and audio), ReadMeABook (requests, "Seerr for audiobooks") and Prowlarr (fallback search).
// Browsers only talk to CINX: the tokens stay here, covers and audio files are piped through (with Range support).
// Listening progress lives in the normal progress store as "audiobook:<itemId>" (per profile).
// Kids profiles (age limit set) only see books whose genres or tags look like children's books (kidsOk);
// profiles with a limit of 12 or more also get young-adult books. Explicit books are never shown to them.

const AUDIO_SERVICES = ['abs', 'rmab', 'prowlarr'];
const AUDIO_NAMES = { abs: 'Audiobookshelf', rmab: 'ReadMeABook', prowlarr: 'Prowlarr' };
const ABS_ID = /^[A-Za-z0-9_-]{1,80}$/;
const AB_REQUESTS = jsonStore('audiobook-requests.json', []); // which CINX profile asked ReadMeABook / Prowlarr for what

// Pasted keys often carry spaces, line breaks or a "Bearer " in front.
const cleanKey = (k) => String(k || '').trim().replace(/^bearer\s+/i, '').replace(/\s+/g, '');

async function svcRequest(kind, apiPath, { method = 'GET', body, timeout = 15000, url = S[`${kind}Url`], key = S[`${kind}Key`] } = {}) {
  if (!url || !key) throw new HttpError(503, `${AUDIO_NAMES[kind]} ist nicht eingerichtet`);
  key = cleanKey(key);
  const headers = { Accept: 'application/json', 'User-Agent': `CINX/${VERSION}` };
  if (kind === 'prowlarr') headers['X-Api-Key'] = key; else headers.Authorization = `Bearer ${key}`;
  let data;
  if (body !== undefined) { data = Buffer.from(JSON.stringify(body)); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
  let target = trimSlash(url) + apiPath;
  try {
    // Follow redirects on the same host (http → https, trailing slash, reverse proxy), keeping the token.
    for (let hop = 0; ; hop++) {
      const r = await request(target, { method, headers, body: data, timeout });
      const next = [301, 302, 307, 308].includes(r.status) && r.headers.location && hop < 3 ? new URL(r.headers.location, target) : null;
      if (!next || next.hostname !== new URL(target).hostname) return r;
      target = next.toString();
    }
  } catch (e) {
    throw new HttpError(502, `${AUDIO_NAMES[kind]} nicht erreichbar: ${e.message}`);
  }
}
async function svcJson(kind, apiPath, opts) {
  const r = await svcRequest(kind, apiPath, opts);
  let j = null;
  try { j = r.body.length ? JSON.parse(r.body.toString('utf8')) : null; } catch { /* not JSON */ }
  const name = AUDIO_NAMES[kind];
  if (r.status === 401 || r.status === 403) throw new HttpError(502, `${name}: Zugriff verweigert, Schlüssel prüfen`);
  if (r.status === 404) throw new HttpError(404, `${name}: nicht gefunden`);
  if (r.status >= 300) {
    const msg = j && (j.message || (typeof j.error === 'string' ? j.error : ''));
    if (r.status === 409) throw new HttpError(409, 'Dieses Hörbuch ist schon angefragt oder bereits vorhanden');
    throw new HttpError(502, msg ? `${name}: ${msg}` : `${name} antwortet mit ${r.status}`);
  }
  return j;
}
const absJson = (apiPath, opts) => svcJson('abs', apiPath, opts);

const absCache = new Map();
function absCached(key, ttl, fn) {
  const hit = absCache.get(key);
  if (hit && hit.until > Date.now()) return hit.p;
  const p = fn();
  absCache.set(key, { p, until: Date.now() + ttl });
  p.catch(() => absCache.delete(key));
  if (absCache.size > 200) {
    const now = Date.now();
    for (const [k, v] of absCache) if (v.until <= now) absCache.delete(k);
    while (absCache.size > 200) absCache.delete(absCache.keys().next().value);
  }
  return p;
}

const stripHtml = (s) => String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\n{3,}/g, '\n\n').trim();

/** One book as the web app sees it (no file paths, no tokens). */
function absBook(li) {
  const m = li.media || {}; const md = m.metadata || {};
  const raw = Array.isArray(md.series) ? md.series : md.series && typeof md.series === 'object' ? [md.series] : [];
  const seriesList = raw.filter((s) => s && s.id).map((s) => ({ id: s.id, name: s.name || '', sequence: s.sequence ? String(s.sequence) : '' }));
  const series = seriesList.length ? seriesList.map((s) => (s.sequence ? `${s.name} #${s.sequence}` : s.name)).join(', ') : (md.seriesName || '');
  const ts = li.updatedAt || li.mtimeMs || 0;
  return {
    id: li.id, title: md.title || '', subtitle: md.subtitle || '',
    author: md.authorName || (md.authors || []).map((a) => a.name).join(', '),
    authors: (md.authors || []).map((a) => ({ id: a.id, name: a.name })),
    narrator: md.narratorName || (md.narrators || []).join(', '),
    series, seriesList, sequence: li.sequence != null ? String(li.sequence) : seriesList[0]?.sequence || (/#\s*([\d.]+)/.exec(series)?.[1] || ''),
    duration: Number(m.duration) || 0, genres: md.genres || [], tags: m.tags || [], year: Number(md.publishedYear) || null,
    publisher: md.publisher || '', language: md.language || '', explicit: !!md.explicit, abridged: !!md.abridged,
    description: stripHtml(md.description).slice(0, 8000), addedAt: li.addedAt || 0,
    numChapters: m.numChapters || (m.chapters || []).length || 0,
    cover: m.coverPath ? `/abs/cover/${li.id}?ts=${ts}` : null,
  };
}
function absDetail(li) {
  if (li.mediaType && li.mediaType !== 'book') throw new HttpError(404, 'Kein Hörbuch');
  const b = absBook(li); const m = li.media || {};
  const files = (m.audioFiles || []).filter((f) => !f.exclude && !f.invalid && f.ino != null).sort((x, y) => (x.index || 0) - (y.index || 0));
  let at = 0;
  b.tracks = files.map((f) => { const t = { ino: String(f.ino), start: at, duration: Number(f.duration) || 0, mime: f.mimeType || 'audio/mpeg' }; at += t.duration; return t; });
  if (!b.duration) b.duration = at;
  b.chapters = (m.chapters || []).map((c) => ({ start: Number(c.start) || 0, end: Number(c.end) || 0, title: c.title || '' }));
  if (!b.chapters.length) {
    b.chapters = b.tracks.map((t, i) => ({ start: t.start, end: t.start + t.duration, title: files[i].metadata?.filename?.replace(/\.[^.]+$/, '') || `Teil ${i + 1}` }));
  }
  b.numChapters = b.chapters.length;
  return b;
}

// Whole genre/tag entries (e.g. "Children's Audiobooks", "Kinder & Jugend", "Juvenile Fiction"), split at / , ; |.
// Anchored, so "Child Abuse" or "Family Saga" do not count as children's books; dark words rule a book out.
const KIDS_RE = /^(kinder(buch|bücher|hörbuch|hörbücher|hörspiel|hörspiele)?|kinder ?& ?jugend|kids|children(['’]s)?( (audiobooks?|books?|fiction|literature|stories))?|juvenile (fiction|nonfiction|literature)|m(ä|ae)rchen|fairy ?tales?|bilderbuch|vorlesebuch|vorlesegeschichten|gute-?nacht-?geschichten?|bedtime stories|picture books?)$/i;
const TEEN_RE = /^(jugend(buch|bücher|literatur)?|kinder ?& ?jugend|teen( fiction)?|young ?adult( fiction)?|ya)$/i;
const BAD_RE = /\b(abuse|missbrauch|abduction|entführung|murder|mord|crime|krimi|thriller|horror|erotic|erotik|sex)\b/i;
function kidsOk(user, b) {
  if (!user || !(user.maxAge > 0)) return true;
  if (b.explicit) return false;
  const entries = [...(b.genres || []), ...(b.tags || [])].flatMap((g) => String(g).split(/\s*[/,;|]\s*/)).map((g) => g.trim()).filter(Boolean);
  if (entries.some((g) => BAD_RE.test(g))) return false;
  return entries.some((g) => KIDS_RE.test(g)) || (user.maxAge >= 12 && entries.some((g) => TEEN_RE.test(g)));
}
const kidsGuard = (user, b) => { if (!kidsOk(user, b)) throw new HttpError(403, 'Für dieses Profil nicht freigegeben'); return b; };

function absLibraries() {
  return absCached('libs', 300_000, async () => ((await absJson('/api/libraries')).libraries || [])
    .filter((l) => (l.mediaType || 'book') === 'book').map((l) => ({ id: l.id, name: l.name })));
}
async function absLibrary(id) {
  const libs = await absLibraries();
  if (!libs.length) throw new HttpError(404, 'In Audiobookshelf gibt es keine Hörbuch-Bibliothek');
  return libs.find((l) => l.id === id) || libs[0];
}
function absItem(id) {
  if (!ABS_ID.test(id)) throw new HttpError(400, 'Ungültige ID');
  return absCached(`item:${id}`, 60_000, async () => absDetail(await absJson(`/api/items/${id}?expanded=1`)));
}
/** Every book of a library a kids profile may see (they are filtered here, so ABS paging cannot be used). */
function absAllBooks(lib, sortQuery = 'sort=media.metadata.title&desc=0', filter = '') {
  return absCached(`all:${lib.id}:${sortQuery}:${filter}`, 60_000, async () =>
    ((await absJson(`/api/libraries/${lib.id}/items?${sortQuery}${filter ? `&filter=${filter}` : ''}&limit=0&minified=1`, { timeout: 30000 })).results || []).map(absBook));
}

const ABS_SORT = { title: 'media.metadata.title', author: 'media.metadata.authorNameLF', added: 'addedAt', year: 'media.metadata.publishedYear', duration: 'media.duration' };
function absFilter(f) {
  const m = /^(series|authors|genres|narrators|tags)\.(.{1,200})$/.exec(String(f || ''));
  return m ? `${m[1]}.${encodeURIComponent(Buffer.from(m[2]).toString('base64'))}` : '';
}
async function absItems(user, q) {
  const lib = await absLibrary(q.get('library'));
  const sortQuery = `sort=${encodeURIComponent(ABS_SORT[q.get('sort')] || ABS_SORT.title)}&desc=${q.get('desc') === '1' ? 1 : 0}`;
  const limit = Math.min(200, Math.max(1, Number(q.get('limit')) || 60));
  const page = Math.max(0, Number(q.get('page')) || 0);
  const filter = absFilter(q.get('filter'));
  if (user?.maxAge > 0) {
    const ok = (await absAllBooks(lib, sortQuery, filter)).filter((b) => kidsOk(user, b));
    return { library: lib, total: ok.length, page, limit, results: ok.slice(page * limit, (page + 1) * limit) };
  }
  const j = await absJson(`/api/libraries/${lib.id}/items?${sortQuery}${filter ? `&filter=${filter}` : ''}&limit=${limit}&page=${page}&minified=1`);
  return { library: lib, total: j.total || 0, page, limit, results: (j.results || []).map(absBook) };
}
async function absSeries(user, q) {
  const lib = await absLibrary(q.get('library'));
  const j = await absCached(`series:${lib.id}`, 120_000, () => absJson(`/api/libraries/${lib.id}/series?limit=500&page=0&sort=addedAt&desc=1`));
  return (j.results || []).map((s) => {
    const books = (s.books || []).map(absBook).filter((b) => kidsOk(user, b));
    return { id: s.id, name: s.name || '', count: books.length, covers: books.map((b) => b.cover).filter(Boolean).slice(0, 3),
      duration: books.reduce((a, b) => a + b.duration, 0), addedAt: s.addedAt || 0 };
  }).filter((s) => s.count > 0);
}
async function absAuthors(user, q) {
  const lib = await absLibrary(q.get('library'));
  const j = await absCached(`authors:${lib.id}`, 120_000, () => absJson(`/api/libraries/${lib.id}/authors`));
  let list = (j.authors || []).map((a) => ({ id: a.id, name: a.name || '', count: a.numBooks || 0, image: a.imagePath ? `/abs/author-image/${a.id}?ts=${a.updatedAt || 0}` : null }));
  if (user?.maxAge > 0) {
    const names = (await absAllBooks(lib)).filter((b) => kidsOk(user, b)).map((b) => b.author.toLowerCase()).join(' | ');
    list = list.filter((a) => names.includes(a.name.toLowerCase()));
  }
  return list.filter((a) => a.count !== 0).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
async function absSearch(user, q) {
  const lib = await absLibrary(q.get('library'));
  const query = String(q.get('q') || '').trim().slice(0, 100);
  if (!query) return { books: [], series: [], authors: [] };
  const j = await absJson(`/api/libraries/${lib.id}/search?q=${encodeURIComponent(query)}&limit=24`);
  const books = (j.book || []).map((x) => absBook(x.libraryItem || x)).filter((b) => kidsOk(user, b));
  const series = (j.series || []).map((x) => {
    const bs = (x.books || []).map(absBook).filter((b) => kidsOk(user, b));
    return { id: x.series?.id, name: x.series?.name || '', count: bs.length, covers: bs.map((b) => b.cover).filter(Boolean).slice(0, 3) };
  }).filter((s) => s.id && s.count > 0);
  let authors = (j.authors || []).map((a) => ({ id: a.id, name: a.name || '', count: a.numBooks || 0, image: a.imagePath ? `/abs/author-image/${a.id}` : null }));
  if (user?.maxAge > 0) authors = authors.filter((a) => books.some((b) => b.author.toLowerCase().includes(a.name.toLowerCase())));
  return { books, series, authors };
}
async function absShelves(user, q) {
  const lib = await absLibrary(q.get('library'));
  const shelves = await absJson(`/api/libraries/${lib.id}/personalized?limit=12`);
  return (Array.isArray(shelves) ? shelves : []).map((s) => ({
    id: s.id, label: s.label, type: s.type,
    items: s.type === 'book' ? (s.entities || []).map(absBook).filter((b) => kidsOk(user, b))
      : s.type === 'series' ? (s.entities || []).map((x) => ({ id: x.id, name: x.name, books: (x.books || []).map(absBook).filter((b) => kidsOk(user, b)) })).filter((x) => x.books.length)
        : s.type === 'authors' && !(user?.maxAge > 0) ? (s.entities || []).map((a) => ({ id: a.id, name: a.name, count: a.numBooks || 0 })) : [],
  })).filter((s) => s.items.length);
}

/** Pipes a cover or an audio file from ABS to the browser. Range requests pass through, so seeking works. */
function absPipe(req, res, apiPath, { cache = 'no-store' } = {}) {
  if (!has.abs()) throw new HttpError(503, 'Audiobookshelf ist nicht eingerichtet');
  const target = new URL(trimSlash(S.absUrl) + apiPath);
  const headers = { Authorization: `Bearer ${S.absKey}`, 'User-Agent': `CINX/${VERSION}` };
  for (const h of ['range', 'if-range', 'accept']) if (req.headers[h]) headers[h] = req.headers[h];
  const mod = target.protocol === 'https:' ? https : http;
  const up = mod.request(target, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers, timeout: 120000 }, (r) => {
    if (r.statusCode >= 400 || r.statusCode === 204) {
      r.resume();
      return send(res, r.statusCode === 404 ? 404 : r.statusCode === 416 ? 416 : 502, { error: r.statusCode === 404 ? 'Nicht gefunden' : `Audiobookshelf antwortet mit ${r.statusCode}` });
    }
    const h = { 'Cache-Control': cache };
    for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) if (r.headers[k]) h[k] = r.headers[k];
    res.writeHead(r.statusCode, h);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('Zeitüberschreitung')));
  up.on('error', (e) => { if (!res.headersSent) send(res, 502, { error: `Audiobookshelf nicht erreichbar: ${e.message}` }); else res.end(); });
  res.on('close', () => up.destroy());
  up.end();
}

/** Called after each saved audiobook position (every 15 s while playing): admin "Läuft gerade" and optional ABS sync. */
function audiobookProgress(req, user, id, saved) {
  if (!ABS_ID.test(id) || !has.abs()) return;
  absItem(id).then((b) => {
    titles.set(`audiobook:${id}`, { title: b.title, sub: b.author });
    if (!saved.watched) track(req, 'audiobook', id, 'Hörbuch · direkt', { id, title: b.title, sub: b.author, pos: saved.pos, duration: b.duration });
    // The ABS token belongs to one ABS user, so only the owner profile's progress is mirrored there.
    if (user?.owner) {
      absJson(`/api/me/progress/${id}`, { method: 'PATCH', body: { currentTime: saved.watched ? b.duration : saved.pos, duration: b.duration,
        progress: saved.watched ? 1 : b.duration ? Math.min(1, saved.pos / b.duration) : 0, isFinished: !!saved.watched } })
        .catch((e) => log(`Hörbuch-Fortschritt an Audiobookshelf: ${e.message}`));
    }
  }).catch(() => {});
}

// ReadMeABook: Audible search, requests. Covers come from Audible (amazon image hosts) or RMAB's own cache.
const RMAB_IMG = /(^|\.)(media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com)$/;
function rmabCover(u) {
  u = String(u || '');
  if (/^\/api\/cache\/(library|thumbnails)\/[A-Za-z0-9._-]+$/.test(u)) return `/rmab/image?u=${encodeURIComponent(u)}`;
  try { const x = new URL(u); if (x.protocol === 'https:' && RMAB_IMG.test(x.hostname)) return `/rmab/image?u=${encodeURIComponent(u)}`; } catch { /* none */ }
  return null;
}
async function rmabImage(u, res) {
  let target = null;
  if (/^\/api\/cache\/(library|thumbnails)\/[A-Za-z0-9._-]+$/.test(u)) { if (!S.rmabUrl) throw new HttpError(503, 'ReadMeABook ist nicht eingerichtet'); target = trimSlash(S.rmabUrl) + u; }
  else { try { const x = new URL(u); if (x.protocol === 'https:' && RMAB_IMG.test(x.hostname)) target = x.toString(); } catch { /* invalid */ } }
  if (!target) throw new HttpError(400, 'Bildquelle nicht erlaubt');
  const r = await request(target, { headers: { 'User-Agent': `CINX/${VERSION}` }, timeout: 12000 }).catch(() => null);
  if (!r || r.status !== 200 || !/^image\//.test(r.headers['content-type'] || '')) throw new HttpError(502, 'Bild nicht verfügbar');
  res.writeHead(200, { 'Content-Type': r.headers['content-type'], 'Cache-Control': 'private, max-age=604800' });
  res.end(r.body);
}
const rmabBook = (x) => ({
  asin: String(x.asin || ''), title: x.title || '', subtitle: x.subtitle || '', author: x.author || '', narrator: x.narrator || '',
  description: stripHtml(x.description).slice(0, 3000), cover: rmabCover(x.coverArtUrl),
  coverArtUrl: /^https:\/\//.test(x.coverArtUrl || '') ? x.coverArtUrl : '', minutes: Number(x.durationMinutes) || 0,
  released: x.releaseDate || '', rating: Number(x.rating) || null, series: x.series || '', seriesPart: x.seriesPart || '',
  available: !!x.isAvailable, requested: !!x.isRequested, status: x.requestStatus || null,
});
function rmabRequestView(r) {
  const mine = AB_REQUESTS.data.find((x) => x.rmabId === r.id);
  const a = r.audiobook || {};
  return { id: r.id, status: r.status || '', progress: Number(r.progress) || 0, error: r.errorMessage || '', created: r.createdAt, updated: r.updatedAt,
    title: a.title || '', author: a.author || '', cover: rmabCover(a.coverArtUrl), asin: a.audibleAsin || a.asin || '',
    by: mine ? (userById(mine.userId)?.name || 'Gelöschtes Profil') : (r.user?.plexUsername || '') };
}
function logAudioRequest(user, device, it) {
  AB_REQUESTS.data.push({ ...it, userId: user.id, device: device?.name || '', at: Date.now() });
  if (AB_REQUESTS.data.length > 500) AB_REQUESTS.data.splice(0, AB_REQUESTS.data.length - 500);
  AB_REQUESTS.save();
  log(`Hörbuch-Anfrage: ${it.title} von ${user.name} (${it.via})`);
}

// Prowlarr: search the audiobook category (3030) on all indexers and send a release to the download client.
async function prowlarrSearch(q) {
  const query = String(q || '').trim().slice(0, 120);
  if (!query) return [];
  const list = await svcJson('prowlarr', `/api/v1/search?query=${encodeURIComponent(query)}&type=search&categories=3030&limit=100`, { timeout: 90000 });
  return (Array.isArray(list) ? list : []).map((r) => ({
    guid: r.guid, indexerId: r.indexerId, indexer: r.indexer || '', title: r.title || '', size: Number(r.size) || 0,
    seeders: r.seeders ?? null, leechers: r.leechers ?? null, protocol: r.protocol || '', date: r.publishDate || '', grabs: r.grabs ?? null,
    categories: (r.categories || []).map((c) => c.name || c.id).slice(0, 3),
  })).filter((r) => r.guid && r.indexerId).sort((a, b) => (b.seeders || 0) - (a.seeders || 0) || (b.grabs || 0) - (a.grabs || 0)).slice(0, 80);
}

async function testAudioService(kind, url, key) {
  url = trimSlash(url);
  if (!url) return { ok: false, message: 'Adresse fehlt' };
  if (!/^https?:\/\//.test(url)) return { ok: false, message: 'Adresse muss mit http:// oder https:// beginnen' };
  key = cleanKey(key);
  if (!key) return { ok: false, message: 'Schlüssel fehlt' };
  const get = async (apiPath) => {
    const r = await svcRequest(kind, apiPath, { url, key, timeout: 10000 });
    const text = r.body.toString('utf8');
    let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ }
    const snippet = (j && (j.message || (typeof j.error === 'string' && j.error))) || text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return { status: r.status, j, snippet };
  };
  try {
    if (kind === 'abs') {
      const r = await get('/api/libraries');
      if (r.status === 401 || r.status === 403) return { ok: false, message: 'API-Token falsch' };
      if (r.status !== 200 || !r.j?.libraries) return { ok: false, message: `Antwort ${r.status}: ist das wirklich Audiobookshelf?` };
      const books = r.j.libraries.filter((l) => (l.mediaType || 'book') === 'book');
      const st = await request(`${url}/status`, { timeout: 5000 }).then((x) => JSON.parse(x.body.toString('utf8'))).catch(() => ({}));
      return { ok: true, message: `Audiobookshelf ${st.serverVersion || ''} verbunden · ${books.length === 1 ? '1 Hörbuch-Bibliothek' : `${books.length} Hörbuch-Bibliotheken`}${books.length ? ` (${books.map((l) => l.name).join(', ')})` : ''}`.replace('  ', ' ') };
    }
    if (kind === 'rmab') {
      // Same checks CINX uses later: who am I, and may I list requests (both are on RMAB's token allowlist).
      const me = await get('/api/auth/me');
      if (me.status === 200 && me.j?.user) {
        const u = me.j.user;
        return { ok: true, message: `ReadMeABook verbunden · Benutzer „${u.username || '?'}“ (${u.role === 'admin' ? 'Admin: sieht alle Anfragen' : 'Benutzer'})` };
      }
      const rq = await get('/api/requests?take=1&type=audiobook');
      if (rq.status === 200 && Array.isArray(rq.j?.requests)) return { ok: true, message: 'ReadMeABook verbunden' };
      if ([me.status, rq.status].some((s) => s === 401 || s === 403)) {
        return { ok: false, message: /^rmab_/.test(key)
          ? `API-Token abgelehnt (${me.status}). Ist er abgelaufen oder gelöscht, wartet das Konto noch auf Freigabe, oder zeigt die Adresse auf einen anderen Dienst?`
          : 'API-Token abgelehnt. Ein ReadMeABook-Token beginnt mit „rmab_“, erstellen unter Profil → API Tokens.' };
      }
      return { ok: false, message: `Unerwartete Antwort ${me.status}${me.snippet ? `: ${me.snippet}` : ''}. Stimmt die Adresse (ohne /api am Ende)?` };
    }
    if (kind === 'prowlarr') {
      const r = await get('/api/v1/system/status');
      if (r.status === 401) return { ok: false, message: 'API-Key falsch' };
      if (r.status !== 200 || !r.j?.version) return { ok: false, message: `Antwort ${r.status}: ist das wirklich Prowlarr?` };
      const [ix, st] = await Promise.all([get('/api/v1/indexer'), get('/api/v1/indexerstatus')]);
      const list = Array.isArray(ix.j) ? ix.j : [];
      const on = list.filter((x) => x.enable !== false);
      const failing = (Array.isArray(st.j) ? st.j : []).filter((x) => x.disabledTill && new Date(x.disabledTill) > new Date()).length;
      const audio = on.filter((x) => JSON.stringify(x.capabilities?.categories || []).includes('3030')).length;
      return { ok: on.length > 0 && failing < on.length,
        message: `Prowlarr ${r.j.version} verbunden · ${on.length} Indexer aktiv${audio ? `, ${audio} mit Hörbuch-Kategorie` : ''}${failing ? `, ${failing} gestört` : ', alle gesund'}` };
    }
    return { ok: false, message: 'Unbekannter Dienst' };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

async function audiobookRoute(req, res, p, url, user) {
  const q = url.searchParams;
  let m;
  // ---- Audiobookshelf
  if ((m = /^\/abs\/cover\/([A-Za-z0-9_-]+)$/.exec(p))) {
    const w = Math.min(1200, Math.max(60, Number(q.get('w')) || 500));
    return absPipe(req, res, `/api/items/${m[1]}/cover?width=${w}&format=jpeg`, { cache: 'private, max-age=86400' });
  }
  if ((m = /^\/abs\/author-image\/([A-Za-z0-9_-]+)$/.exec(p))) return absPipe(req, res, `/api/authors/${m[1]}/image?width=300&format=jpeg`, { cache: 'private, max-age=86400' });
  if (p.startsWith('/abs/') && !has.abs()) throw new HttpError(503, 'Audiobookshelf ist nicht eingerichtet');
  if (p === '/abs/libraries') return send(res, 200, await absLibraries());
  if (p === '/abs/items') return send(res, 200, await absItems(user, q));
  if (p === '/abs/series') return send(res, 200, await absSeries(user, q));
  if (p === '/abs/authors') return send(res, 200, await absAuthors(user, q));
  if (p === '/abs/search') return send(res, 200, await absSearch(user, q));
  if (p === '/abs/shelves') return send(res, 200, await absShelves(user, q));
  if ((m = /^\/abs\/item\/([A-Za-z0-9_-]+)$/.exec(p))) return send(res, 200, kidsGuard(user, await absItem(m[1])));
  if ((m = /^\/abs\/audio\/([A-Za-z0-9_-]+)\/(\d+)$/.exec(p))) {
    const b = kidsGuard(user, await absItem(m[1]));
    if (!b.tracks.some((t) => t.ino === m[2])) throw new HttpError(404, 'Audiodatei nicht gefunden');
    return absPipe(req, res, `/api/items/${m[1]}/file/${m[2]}`, { cache: 'private, max-age=3600' });
  }
  // ---- ReadMeABook
  if (p === '/rmab/image') return rmabImage(q.get('u') || '', res);
  if (p.startsWith('/rmab/') && !has.rmab()) throw new HttpError(503, 'ReadMeABook ist nicht eingerichtet');
  if (p === '/rmab/search') {
    const query = String(q.get('q') || '').trim().slice(0, 120);
    if (!query) return send(res, 200, { results: [], hasMore: false });
    const page = Math.min(20, Math.max(1, Number(q.get('page')) || 1));
    const j = await svcJson('rmab', `/api/audiobooks/search?q=${encodeURIComponent(query)}&page=${page}`, { timeout: 30000 });
    return send(res, 200, { results: (j?.results || []).map(rmabBook).filter((b) => b.asin), hasMore: !!j?.hasMore, page });
  }
  if (p === '/rmab/requests' && req.method === 'GET') {
    const j = await svcJson('rmab', '/api/requests?take=60&type=audiobook');
    return send(res, 200, { requests: (j?.requests || []).map(rmabRequestView), counts: j?.counts || null });
  }
  if (p === '/rmab/requests' && req.method === 'POST') {
    const b = await readJson(req);
    const asin = String(b.asin || '');
    if (!/^[A-Za-z0-9]{4,20}$/.test(asin)) throw new HttpError(400, 'Ungültige ASIN');
    const title = String(b.title || '').trim().slice(0, 300); const author = String(b.author || '').trim().slice(0, 300);
    if (!title || !author) throw new HttpError(400, 'Titel oder Autor fehlt');
    const audiobook = { asin, title, author };
    if (b.narrator) audiobook.narrator = String(b.narrator).slice(0, 300);
    if (b.description) audiobook.description = String(b.description).slice(0, 3000);
    if (/^https:\/\//.test(b.coverArtUrl || '')) audiobook.coverArtUrl = String(b.coverArtUrl).slice(0, 500);
    const j = await svcJson('rmab', '/api/requests', { method: 'POST', body: { audiobook } });
    logAudioRequest(user, req.ctx?.device, { via: 'ReadMeABook', rmabId: j?.request?.id || null, asin, title, author });
    return send(res, 200, { ok: true, request: j?.request ? rmabRequestView(j.request) : null });
  }
  // ---- Prowlarr (only used when ReadMeABook is not set up)
  if (p.startsWith('/prowlarr/') && !has.prowlarr()) throw new HttpError(503, 'Prowlarr ist nicht eingerichtet');
  if (p === '/prowlarr/search') return send(res, 200, await prowlarrSearch(q.get('q')));
  if (p === '/prowlarr/grab' && req.method === 'POST') {
    const b = await readJson(req);
    const guid = String(b.guid || ''); const indexerId = Number(b.indexerId);
    if (!guid || guid.length > 4000 || !Number.isInteger(indexerId) || indexerId <= 0) throw new HttpError(400, 'Ungültiger Eintrag');
    await svcJson('prowlarr', '/api/v1/search', { method: 'POST', body: { guid, indexerId }, timeout: 60000 });
    logAudioRequest(user, req.ctx?.device, { via: 'Prowlarr', title: String(b.title || '').slice(0, 300) || guid.slice(0, 80), author: '' });
    return send(res, 200, { ok: true });
  }
  if (p === '/prowlarr/requests' && req.method === 'GET') {
    return send(res, 200, AB_REQUESTS.data.filter((x) => x.via === 'Prowlarr').slice(-40).reverse()
      .map((x) => ({ title: x.title, at: x.at, by: userById(x.userId)?.name || 'Gelöschtes Profil' })));
  }
  return send(res, 404, { error: 'Unbekannter Pfad' });
}

// ---------------------------------------------------------------- now playing, history

const playing = new Map();
const HISTORY_FILE = path.join(BOOT.configDir, 'history.json');
let HISTORY = [];
try { HISTORY = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch { /* none yet */ }
const titles = new Map();
async function titleOf(kind, id) {
  const key = `${kind}:${id}`;
  if (titles.has(key)) return titles.get(key);
  if (kind !== 'movie' && kind !== 'episode') return {};
  let t;
  if (kind === 'movie') { const m = await arrJson('radarr', `/api/v3/movie/${id}`); t = { title: m.title, sub: m.year ? String(m.year) : '' }; }
  else {
    const e = await arrJson('sonarr', `/api/v3/episode/${id}`);
    const s = await arrJson('sonarr', `/api/v3/series/${e.seriesId}`);
    t = { title: s.title, sub: `S${e.seasonNumber}:F${e.episodeNumber} ${e.title || ''}`.trim(), seriesId: e.seriesId };
  }
  titles.set(key, t);
  return t;
}

/** Called by every playback request; keeps one entry per device and title. */
function track(req, kind, id, mode, extra = {}) {
  const dev = req.ctx?.device || { id: '?', name: 'Unbekannt' };
  const user = req.ctx?.user;
  const key = `${dev.id}:${kind}:${id}`;
  let e = playing.get(key);
  if (!e) {
    e = { key, kind, id: Number(id), device: dev.name, deviceId: dev.id, user: user?.name || '', ip: ipOf(req), started: Date.now(), title: '', sub: '' };
    playing.set(key, e);
    titleOf(kind, id).then((t) => Object.assign(e, t)).catch(() => {});
    log(`Wiedergabe: ${user?.name || '?'} auf ${dev.name} (${kind} ${id}, ${mode})`);
  }
  Object.assign(e, { mode, seen: Date.now() }, extra);
  return e;
}

function finishPlaying(e) {
  playing.delete(e.key);
  HISTORY.unshift({ kind: e.kind, id: e.id, seriesId: e.seriesId, title: e.title, sub: e.sub, user: e.user, device: e.device, mode: e.mode,
    started: e.started, ended: e.seen, pos: Math.round(e.pos || 0), duration: Math.round(e.duration || 0) });
  HISTORY = HISTORY.slice(0, 3000);
  fsp.writeFile(HISTORY_FILE, JSON.stringify(HISTORY)).catch(() => {});
}
setInterval(() => {
  for (const e of playing.values()) {
    if (e.live && !e.live()) e.live = null;
    if (e.live) { e.seen = Date.now(); e.pos = e.base + (Date.now() - e.liveSince) / 1000; continue; }
    if (Date.now() - e.seen > 60_000) finishPlaying(e);
  }
}, 10_000).unref();

const modeLabel = (useHw) => (useHw ? `Umwandlung (${HW.mode === 'qsv' ? 'Quick Sync' : HW.mode.toUpperCase()})` : 'Umwandlung (CPU)');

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

// Audio: downmix to stereo without clipping (loud 5.1 scenes otherwise distort) and fill gaps in the source's
// audio timestamps with silence instead of letting the encoder drift (both sound "robotic" or crackly).
// (No 'ocl' option: newer ffmpeg versions removed it, '-ac 2' does the downmix.)
const AUDIO_ARGS = ['-af', 'aresample=async=1:min_hard_comp=0.100:first_pts=0:rematrix_maxval=1.0',
  '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '192k'];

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
    ...AUDIO_ARGS,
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
// H.264 (8 bit) that fits the size limit is passed through unchanged: only the audio is converted.
// That is many times faster than re-encoding, so the browser never runs dry (which sounds choppy/"robotic").
function webCopies(info) {
  const v = (info?.streams || []).find((x) => x.codec_type === 'video' && !x.disposition?.attached_pic);
  return !!(v && v.codec_name === 'h264' && /^yuvj?420p$/.test(v.pix_fmt || '') && (v.height || 0) <= S.maxHeight);
}

// A copied picture can only start at a keyframe, which may lie seconds before t. Where the stream really
// starts (seconds from the start of the file), so the browser's clock and the subtitles match it.
function keyframeBefore(file, t, info) {
  if (!t) return Promise.resolve(0);
  const start = Number(info?.format?.start_time) || 0;
  return new Promise((resolve) => {
    execFile(BOOT.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0',
      '-read_intervals', `${t}%+#40`, file], { timeout: 15_000 }, (err, out) => {
      const kf = String(out || '').split(/\r?\n/).map((l) => l.split(',')).find((x) => x[1]?.startsWith('K'));
      const at = kf ? Number(kf[0]) - start : NaN;
      resolve(Number.isFinite(at) && at >= 0 && at <= t + 0.5 ? Math.round(at * 1000) / 1000 : t);
    });
  });
}

function webStream(req, res, file, t, audio, info, e) {
  const copyVideo = webCopies(info);
  const run = (useHw) => {
    const hw = copyVideo ? { input: [], video: ['-c:v', 'copy'] } : hwArgs(useHw);
    // With a copied picture the sound must start at the same keyframe (no accurate seek); otherwise the
    // first sound frame would cover the gap and browsers play all of the sound seconds too early.
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-stats_period', '5', '-progress', 'pipe:2', ...hw.input,
      // (+0.1 s: seeking exactly onto a keyframe would land on the one before, its B-frames decode earlier.)
      ...(copyVideo ? ['-noaccurate_seek', '-ss', String(t ? t + 0.1 : 0)] : ['-ss', String(t)]), '-i', file, '-map', '0:v:0', '-map', `0:a:${audio}?`, '-sn', '-dn',
      // No first_pts=0 with a copied picture: it would cut the sound's lead-in and shift it against the picture.
      ...hw.video, ...(copyVideo ? [] : ['-g', '48']), ...(copyVideo ? AUDIO_ARGS.map((x) => x.replace(':first_pts=0', '')) : AUDIO_ARGS),
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
    const proc = spawn(BOOT.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let started = false; let errText = ''; let warned = false; const since = Date.now();
    proc.stderr.on('data', (d) => {
      for (const line of String(d).split('\n')) {
        const sp = /^speed=\s*([\d.]+)x/.exec(line);
        if (sp) {
          const speed = Number(sp[1]);
          if (e) e.speed = speed;
          // Below real time the picture and sound stutter. Say so once, so it shows up in the log.
          if (speed > 0 && speed < 1 && !warned && Date.now() - since > 20_000) {
            warned = true;
            log(`Umwandlung langsamer als Echtzeit (${speed}x) bei ${path.basename(file)} – Bild und Ton können stocken`);
          }
        } else if (line && !/^[a-z_]+=/.test(line)) errText = (errText + line + '\n').slice(-1000);
      }
    });
    proc.stdout.once('data', () => {
      started = true;
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    });
    proc.stdout.on('data', (d) => res.write(d));
    proc.on('exit', (code) => {
      if (!started && useHw && code && !copyVideo) { log('Hardware-Umwandlung fehlgeschlagen, nutze CPU'); return run(false); }
      if (!started) return send(res, 500, { error: `Umwandlung fehlgeschlagen: ${errText.trim().split('\n').pop()}` });
      res.end();
    });
    res.on('close', () => proc.kill('SIGKILL'));
    log(`Web-Stream ${path.basename(file)} ab ${t}s (${copyVideo ? 'Bild direkt, nur Ton umgewandelt' : useHw ? HW.mode : 'CPU'})`);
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
  for (const h of ['host', 'authorization', 'connection', 'accept-encoding', 'cookie', 'x-cinx', 'x-heimkino', 'origin', 'referer']) delete headers[h];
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
const IMAGE_HOSTS = new Set(['image.tmdb.org', 'artworks.thetvdb.com', 'thetvdb.com', 'assets.fanart.tv', 'static.tvmaze.com']);
async function remoteImage(u, res) {
  let url;
  try { url = new URL(u); } catch { throw new HttpError(400, 'Ungültige Bildadresse'); }
  if (url.protocol !== 'https:' || !IMAGE_HOSTS.has(url.hostname)) throw new HttpError(400, 'Bildquelle nicht erlaubt');
  const r = await request(url.toString(), { headers: { 'User-Agent': `CINX/${VERSION}` } });
  if (r.status !== 200) throw new HttpError(502, 'Bild nicht verfügbar');
  res.writeHead(200, { 'Content-Type': r.headers['content-type'] || 'image/jpeg', 'Cache-Control': 'private, max-age=604800' });
  res.end(r.body);
}

// ---------------------------------------------------------------- web files

const STATIC = {
  '/': 'index.html', '/admin': 'admin.html', '/app.js': 'app.js', '/admin.js': 'admin.js', '/style.css': 'style.css',
  '/icon.svg': 'icon.svg', '/manifest.webmanifest': 'manifest.webmanifest', '/icons.js': 'icons.js', '/icon.png': 'icon.png', '/apple-touch-icon.png': 'apple-touch-icon.png',
  '/hoerbuecher.js': 'hoerbuecher.js', '/hoerbuecher.css': 'hoerbuecher.css',
};
const STATIC_TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
};

async function serveStatic(res, name) {
  const data = await fsp.readFile(path.join(BOOT.webDir, name)).catch(() => null);
  if (!data) throw new HttpError(404, 'Datei fehlt');
  res.writeHead(200, { 'Content-Type': STATIC_TYPE[path.extname(name)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  res.end(data);
}

// ---------------------------------------------------------------- admin API

const COLORS = ['#e5a00d', '#ff5a1f', '#e94f87', '#8b5cf6', '#3b82f6', '#14b8a6', '#22c55e', '#94a3b8'];
async function applyUser(u, b) {
  if (b.name !== undefined) {
    const name = String(b.name).trim().slice(0, 30);
    if (!name) throw new HttpError(400, 'Name fehlt');
    if (S.users.some((x) => x !== u && x.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, 'Diesen Namen gibt es schon');
    u.name = name;
  }
  if (!u.name) throw new HttpError(400, 'Name fehlt');
  if (b.color !== undefined && /^#[0-9a-f]{6}$/i.test(b.color)) u.color = b.color;
  if (!u.color) u.color = COLORS[S.users.length % COLORS.length];
  if (b.pin !== undefined) {
    const pin = String(b.pin || '');
    if (pin && !/^\d{4}$/.test(pin)) throw new HttpError(400, 'Die PIN hat 4 Ziffern');
    u.pinHash = pin ? await hashPassword(pin) : '';
  }
  if (!u.owner) {
    if (b.maxAge !== undefined) u.maxAge = [0, 6, 12, 16].includes(Number(b.maxAge)) ? Number(b.maxAge) : 0;
    if (b.canRequest !== undefined) u.canRequest = !!b.canRequest;
  }
}
function usersView() {
  return S.users.map((u) => {
    const prog = Object.values(PROGRESS[u.id] || {});
    const last = prog.sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    return { ...publicUser(u), created: u.created, devices: S.devices.filter((d) => d.userId === u.id).length,
      watched: prog.filter((x) => x.watched).length, lastActivity: last ? { title: last.series ? `${last.series} · ${last.title}` : last.title, at: last.at } : null };
  });
}
function devicesView() {
  const list = S.devices.map(({ hash, ...d }) => ({ ...d, user: d.userId ? userById(d.userId)?.name || '' : '' }));
  for (const b of [LEGACY_APP, LEGACY_WEB]) if (b.lastSeen) list.push({ ...b, user: '' });
  return list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
}

let libStats = null;
async function library() {
  if (libStats && libStats.until > Date.now()) return libStats.data;
  const data = { movies: null, series: null, disks: [] };
  if (has.radarr()) {
    try {
      const ms = await arrJson('radarr', '/api/v3/movie');
      data.movies = { total: ms.length, available: ms.filter((m) => m.hasFile).length, size: ms.reduce((a, m) => a + (m.sizeOnDisk || 0), 0) };
    } catch (e) { data.moviesError = e.message; }
    try { data.disks = (await arrJson('radarr', '/api/v3/diskspace')).map((d) => ({ path: d.path, free: d.freeSpace, total: d.totalSpace })); } catch { /* optional */ }
  }
  if (has.sonarr()) {
    try {
      const ss = await arrJson('sonarr', '/api/v3/series');
      data.series = { total: ss.length, episodes: ss.reduce((a, s) => a + (s.statistics?.episodeFileCount || 0), 0),
        size: ss.reduce((a, s) => a + (s.statistics?.sizeOnDisk || 0), 0) };
    } catch (e) { data.seriesError = e.message; }
    if (!data.disks.length) {
      try { data.disks = (await arrJson('sonarr', '/api/v3/diskspace')).map((d) => ({ path: d.path, free: d.freeSpace, total: d.totalSpace })); } catch { /* optional */ }
    }
  }
  libStats = { data, until: Date.now() + 300_000 };
  return data;
}

// ---------------------------------------------------------------- refresh the library ("Mediathek erneuern")
// Radarr and Sonarr own the library. A refresh lets them import finished downloads and look through their folders
// again. Folders they do not know yet ("unmapped") are looked up by name and offered for adding, never added silently.

const SCAN = { running: false, step: '', startedAt: 0, finishedAt: 0, error: '', added: null, folders: [] };
const scanView = () => ({ ...SCAN, folders: SCAN.folders.map(({ raw, ...f }) => f) });
const SCAN_SKIP = /^[.@#$]|^(lost\+found|recycle(d|r)?|trash|extras?|temp|tmp|incomplete)$/i;
const plain = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

/** "Der Kater mit Hut (2026) {tmdb-123}" -> { title, year, id } */
function parseFolder(name) {
  const id = /\b(?:tmdb|tmdbid|tvdb|tvdbid)[-=](\d+)/i.exec(name);
  const s = name.replace(/[[{][^\]}]*[\]}]/g, ' ').replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();
  const y = /^(.+?)[\s(]+((?:19|20)\d{2})\b/.exec(s);
  return { title: (y ? y[1] : s).replace(/[\s(-]+$/, ''), year: y ? Number(y[2]) : null, id: id ? Number(id[1]) : null };
}

async function arrPost(kind, apiPath, body) {
  const r = await request(S[`${kind}Url`] + apiPath, { method: 'POST', timeout: 60000, body: JSON.stringify(body),
    headers: { 'X-Api-Key': S[`${kind}Key`], Accept: 'application/json', 'Content-Type': 'application/json' } });
  const text = r.body.toString('utf8');
  if (r.status >= 300) {
    let msg = '';
    try { const j = JSON.parse(text); msg = (Array.isArray(j) ? j[0]?.errorMessage : j.message) || ''; } catch { /* no JSON */ }
    throw new HttpError(502, `${kind === 'radarr' ? 'Radarr' : 'Sonarr'}: ${msg || `Antwort ${r.status}`}`);
  }
  return JSON.parse(text || '{}');
}

/** Runs a Radarr/Sonarr command and waits until it is through. */
async function arrCommand(kind, name, limit = 20 * 60_000) {
  const until = Date.now() + limit;
  let c = await arrPost(kind, '/api/v3/command', { name });
  while (!['completed', 'failed', 'aborted', 'cancelled', 'orphaned'].includes(c.status)) {
    if (Date.now() > until) throw new HttpError(504, 'Das Einlesen dauert ungewöhnlich lange. Es läuft im Hintergrund weiter.');
    await new Promise((ok) => setTimeout(ok, 1500));
    c = await arrJson(kind, `/api/v3/command/${c.id}`);
  }
  if (c.status !== 'completed') throw new HttpError(502, `${kind === 'radarr' ? 'Radarr' : 'Sonarr'} konnte die Ordner nicht einlesen.`);
}

async function countFiles() {
  const [ms, ss] = await Promise.all([
    has.radarr() ? arrJson('radarr', '/api/v3/movie') : [],
    has.sonarr() ? arrJson('sonarr', '/api/v3/series') : [],
  ]);
  return { movies: ms.filter((m) => m.hasFile).length, episodes: ss.reduce((a, s) => a + (s.statistics?.episodeFileCount || 0), 0), ms, ss };
}

/** Folders inside the media folders that Radarr/Sonarr do not know, with the title they probably are. */
async function newFolders(kind, known) {
  const svc = kind === 'movie' ? 'radarr' : 'sonarr';
  const roots = await arrJson(svc, '/api/v3/rootfolder');
  const list = roots.flatMap((r) => r.unmappedFolders || []).filter((f) => f.path && f.name && !SCAN_SKIP.test(f.name)).slice(0, 40);
  const idOf = (x) => (kind === 'movie' ? x.tmdbId : x.tvdbId);
  const have = new Set(known.map(idOf));
  const out = [];
  for (const f of list) {
    const p = parseFolder(f.name);
    const term = p.id ? `${kind === 'movie' ? 'tmdb' : 'tvdb'}:${p.id}` : `${p.title}${p.year ? ` ${p.year}` : ''}`;
    const hits = await arrJson(svc, `/api/v3/${kind}/lookup?term=${encodeURIComponent(term)}`).catch(() => []);
    const names = (h) => [h.title, h.originalTitle, ...(h.alternateTitles || []).map((a) => a.title)].map(plain);
    const exact = hits.find((h) => (p.id ? idOf(h) === p.id : names(h).includes(plain(p.title)) && (!p.year || h.year === p.year)));
    const hit = exact || hits[0];
    if (hit && have.has(idOf(hit))) continue; // a second folder of something that is already there
    const poster = hit && (hit.remotePoster || (hit.images || []).find((i) => i.coverType === 'poster')?.remoteUrl);
    out.push({ key: crypto.createHash('sha1').update(`${kind}:${f.path}`).digest('hex').slice(0, 16), kind, name: f.name, path: f.path,
      title: hit?.title || '', year: hit?.year || null, sure: !!exact && !!(p.year || p.id), poster: poster || null, raw: hit || null });
  }
  return out;
}

async function refreshLibrary(by) {
  if (SCAN.running) return;
  if (!has.radarr() && !has.sonarr()) throw new HttpError(503, 'Radarr und Sonarr sind noch nicht eingerichtet.');
  Object.assign(SCAN, { running: true, step: 'Fertige Downloads übernehmen', startedAt: Date.now(), error: '', added: null, folders: [] });
  log(`Mediathek wird erneuert (${by})`);
  try {
    const before = await countFiles();
    const each = async (fn) => {
      const r = await Promise.allSettled([has.radarr() && fn('radarr'), has.sonarr() && fn('sonarr')].filter(Boolean));
      const bad = r.find((x) => x.status === 'rejected');
      if (bad) throw bad.reason;
    };
    // Needs a download client; without one Radarr/Sonarr may refuse, which is no reason to stop.
    await each((k) => arrCommand(k, 'RefreshMonitoredDownloads', 60_000)).catch(() => {});
    SCAN.step = 'Ordner durchsuchen';
    await each((k) => arrCommand(k, k === 'radarr' ? 'RescanMovie' : 'RescanSeries'));
    SCAN.step = 'Neue Ordner erkennen';
    dirIndex = null; fileCache.clear(); libStats = null;
    const after = await countFiles();
    SCAN.added = { movies: Math.max(0, after.movies - before.movies), episodes: Math.max(0, after.episodes - before.episodes) };
    if (has.radarr()) SCAN.folders.push(...await newFolders('movie', after.ms));
    if (has.sonarr()) SCAN.folders.push(...await newFolders('series', after.ss));
    log(`Mediathek erneuert: ${SCAN.added.movies} neue Filme, ${SCAN.added.episodes} neue Folgen, ${SCAN.folders.length} unbekannte Ordner`);
  } catch (e) {
    SCAN.error = e.message;
    log(`Mediathek erneuern: ${e.message}`);
  } finally {
    Object.assign(SCAN, { running: false, step: '', finishedAt: Date.now() });
  }
}

/** Adds folders the refresh found. Only what is in SCAN.folders, so no path comes from the client. */
async function adoptFolders(keys, by) {
  const done = []; const failed = [];
  for (const f of SCAN.folders.filter((x) => keys.includes(x.key) && x.raw)) {
    const svc = f.kind === 'movie' ? 'radarr' : 'sonarr';
    try {
      const { profile } = await requestOptions(f.kind).then((o) => o.default);
      const { id, folder, rootFolderPath, ...raw } = f.raw;
      await arrPost(svc, `/api/v3/${f.kind}`, { ...raw, path: f.path, qualityProfileId: profile, monitored: true,
        ...(f.kind === 'movie' ? { minimumAvailability: 'released', addOptions: { searchForMovie: false } }
          : { seasonFolder: true, addOptions: { monitor: 'existing', searchForMissingEpisodes: false } }) });
      done.push(f.key);
      log(`Zur Mediathek hinzugefügt: ${f.title} (${by})`);
    } catch (e) { failed.push({ key: f.key, title: f.title, error: e.message }); }
  }
  SCAN.folders = SCAN.folders.filter((x) => !done.includes(x.key));
  libStats = null; dirIndex = null;
  return { done: done.length, failed };
}

// ---------------------------------------------------------------- choices for a request: quality profile and folder

/** Default: what the owner saved, else a 1080p profile (not "720p/1080p"), else the first one. */
async function requestOptions(kind) {
  const svc = kind === 'movie' ? 'radarr' : 'sonarr';
  const [profiles, roots] = await Promise.all([arrJson(svc, '/api/v3/qualityprofile'), arrJson(svc, '/api/v3/rootfolder')]);
  const name = svc === 'radarr' ? 'Radarr' : 'Sonarr';
  if (!profiles.length) throw new HttpError(409, `In ${name} fehlt ein Qualitätsprofil.`);
  if (!roots.length) throw new HttpError(409, `In ${name} ist noch kein Medienordner (Root Folder) eingerichtet.`);
  const saved = S.requestDefaults?.[kind] || {};
  const p = profiles.find((x) => x.id === saved.profile) || profiles.find((x) => /1080/.test(x.name) && !/720/.test(x.name)) || profiles[0];
  const r = roots.find((x) => x.path === saved.root) || roots[0];
  return { profiles: profiles.map((x) => ({ id: x.id, name: x.name })), roots: roots.map((x) => ({ path: x.path, free: x.freeSpace || 0 })),
    default: { profile: p.id, root: r.path } };
}

async function statusView() {
  let work = null;
  try { const st = await fsp.statfs(BOOT.workDir); work = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } catch { /* older node */ }
  return {
    version: VERSION, started: Date.now() - process.uptime() * 1000, hw: HW, maxHeight: S.maxHeight,
    cpu: { cores: os.cpus().length, model: os.cpus()[0]?.model || '', load: os.loadavg() },
    mem: { total: os.totalmem(), free: os.freemem(), server: process.memoryUsage().rss },
    work, transcodes: [...sessions.values()].filter((s) => s.proc).length, playing: playing.size,
    users: S.users.length, devices: S.devices.length, library: await library(),
    services: { radarr: has.radarr(), sonarr: has.sonarr(), sab: has.sab() },
  };
}

function settingsView() {
  return {
    version: VERSION,
    radarrUrl: S.radarrUrl, radarrKey: !!S.radarrKey, sonarrUrl: S.sonarrUrl, sonarrKey: !!S.sonarrKey, sabUrl: S.sabUrl, sabKey: !!S.sabKey, tmdbKey: !!S.tmdbKey,
    absUrl: S.absUrl, absKey: !!S.absKey, rmabUrl: S.rmabUrl, rmabKey: !!S.rmabKey, prowlarrUrl: S.prowlarrUrl, prowlarrKey: !!S.prowlarrKey,
    pathMap: S.pathMap, autoMap: S.autoMap, mediaDirs: BOOT.mediaDirs,
    hwaccel: S.hwaccel, maxHeight: S.maxHeight, hw: HW, locked: [...LOCKED],
    speakers: S.speakers || [], speakerBase: S.speakerBase || '', speakerLan: SPK.lanHost ? `http://${SPK.lanHost}` : '',
  };
}

async function admin(req, res, p) {
  if (p === '/admin/api/settings' && req.method === 'GET') return send(res, 200, settingsView());
  if (p === '/admin/api/settings' && req.method === 'POST') {
    const b = await readJson(req);
    const set = (k, v) => { if (!LOCKED.has(k) && v !== undefined) S[k] = v; };
    for (const svc of ['radarr', 'sonarr', 'sab', ...AUDIO_SERVICES]) {
      if (b[`${svc}Url`] !== undefined) set(`${svc}Url`, trimSlash(b[`${svc}Url`]));
      if (b[`${svc}Key`]) set(`${svc}Key`, String(b[`${svc}Key`]).trim());
      if (!S[`${svc}Url`] && !LOCKED.has(`${svc}Key`)) S[`${svc}Key`] = '';
    }
    if (b.tmdbKey) set('tmdbKey', String(b.tmdbKey).trim());
    if (b.tmdbClear) set('tmdbKey', '');
    if (b.tmdbKey || b.tmdbClear) metaCache.clear();
    if (b.pathMap !== undefined) set('pathMap', Array.isArray(b.pathMap) ? b.pathMap : parseMap(String(b.pathMap)));
    const hwBefore = S.hwaccel;
    if (['auto', 'vaapi', 'qsv', 'none'].includes(b.hwaccel)) set('hwaccel', b.hwaccel);
    if ([720, 1080, 1440, 2160].includes(Number(b.maxHeight))) set('maxHeight', Number(b.maxHeight));
    if (b.resetAutoMap) S.autoMap = [];
    if (b.speakers !== undefined) {
      S.speakers = (Array.isArray(b.speakers) ? b.speakers : String(b.speakers).split(/[\s,;]+/)).map((x) => String(x).trim()).filter((x) => /^[\w.:/-]{3,200}$/.test(x)).slice(0, 50);
      SPK.scannedAt = 0;
    }
    if (b.speakerBase !== undefined) S.speakerBase = /^https?:\/\/[\w.:-]+$/.test(String(b.speakerBase).trim()) ? trimSlash(String(b.speakerBase).trim()) : '';
    absCache.clear();
    saveSettings();
    fileCache.clear();
    if (S.hwaccel !== hwBefore) await detectHw();
    return send(res, 200, settingsView());
  }
  if (p === '/admin/api/test' && req.method === 'POST') {
    const b = await readJson(req);
    if (b.kind === 'tmdb') return send(res, 200, await testTmdb(b.key || S.tmdbKey));
    if (AUDIO_SERVICES.includes(b.kind)) return send(res, 200, await testAudioService(b.kind, b.url, b.key || S[`${b.kind}Key`]));
    if (!['radarr', 'sonarr', 'sab'].includes(b.kind)) throw new HttpError(400, 'Unbekannter Dienst');
    const savedKey = S[`${b.kind}Key`];
    return send(res, 200, await testService(b.kind, b.url, b.key || savedKey));
  }
  if (p === '/admin/api/paths') return send(res, 200, await pathReport());
  if (p === '/admin/api/hw' && req.method === 'POST') { await detectHw(); return send(res, 200, HW); }
  if (p === '/admin/api/pair' && req.method === 'POST') {
    const b = await readJson(req);
    const x = newPairing(b.userId && userById(b.userId) ? b.userId : null);
    return send(res, 200, { code: x.code, until: x.until, userId: x.userId });
  }
  if (p === '/admin/api/status') return send(res, 200, await statusView());
  if (p === '/admin/api/playing' && req.method === 'GET') {
    return send(res, 200, [...playing.values()].map(({ live, stop, ...e }) => ({ ...e, live: !!live, canStop: !!stop })));
  }
  let am;
  if ((am = /^\/admin\/api\/playing\/(.+)$/.exec(p)) && req.method === 'DELETE') {
    const e = playing.get(decodeURIComponent(am[1]));
    if (e?.stop) { await e.stop(); log(`Wiedergabe beendet vom Admin: ${e.title} auf ${e.device}`); }
    if (e) finishPlaying(e);
    return send(res, 200, { ok: true });
  }
  if (p === '/admin/api/history') return send(res, 200, HISTORY);
  if (p === '/admin/api/stats') return send(res, 200, statsView());
  if (p === '/admin/api/log') return send(res, 200, LOG);
  if (p === '/admin/api/cache/clear' && req.method === 'POST') {
    metaCache.clear(); probeCache.clear(); fileCache.clear(); ageCache.clear(); titles.clear(); libStats = null;
    log('Zwischenspeicher geleert');
    return send(res, 200, { ok: true });
  }
  // ---- profiles
  if (p === '/admin/api/users' && req.method === 'GET') return send(res, 200, usersView());
  if (p === '/admin/api/users' && req.method === 'POST') {
    const b = await readJson(req);
    const u = { id: newId(), name: '', color: '', pinHash: '', owner: false, maxAge: 0, canRequest: false, created: Date.now() };
    await applyUser(u, b);
    S.users.push(u);
    saveSettings();
    log(`Profil angelegt: ${u.name}`);
    return send(res, 200, usersView());
  }
  if ((am = /^\/admin\/api\/users\/([a-f0-9]+)$/.exec(p))) {
    const u = userById(am[1]);
    if (!u) throw new HttpError(404, 'Profil nicht gefunden');
    if (req.method === 'DELETE') {
      if (u.owner) throw new HttpError(409, 'Das Hauptprofil kann nicht gelöscht werden');
      S.users = S.users.filter((x) => x !== u);
      S.devices = S.devices.filter((d) => d.userId !== u.id); // its own devices lose access
      delete PROGRESS[u.id]; saveProgressSoon();
      delete WATCHLIST.data[u.id]; WATCHLIST.save();
      saveSettings();
      log(`Profil gelöscht: ${u.name}`);
      return send(res, 200, usersView());
    }
    if (req.method === 'POST') { await applyUser(u, await readJson(req)); saveSettings(); return send(res, 200, usersView()); }
  }
  // ---- devices
  if (p === '/admin/api/devices' && req.method === 'GET') return send(res, 200, devicesView());
  if ((am = /^\/admin\/api\/devices\/([a-z0-9-]+)$/.exec(p))) {
    if (am[1] === 'legacy-app' && req.method === 'DELETE') {
      if (LOCKED.has('token')) throw new HttpError(409, 'Token ist per CINX_TOKEN festgelegt');
      S.token = crypto.randomBytes(24).toString('hex'); saveSettings();
      log('Altes gemeinsames App-Token gesperrt');
      return send(res, 200, devicesView());
    }
    if (am[1] === 'legacy-web' && req.method === 'DELETE') {
      S.legacyWebOff = true; saveSettings();
      return send(res, 200, devicesView());
    }
    const d = S.devices.find((x) => x.id === am[1]);
    if (!d) throw new HttpError(404, 'Gerät nicht gefunden');
    if (req.method === 'DELETE') {
      S.devices = S.devices.filter((x) => x !== d); saveSettings();
      log(`Gerät entfernt: ${d.name}`);
      return send(res, 200, devicesView());
    }
    if (req.method === 'POST') {
      const b = await readJson(req);
      if (b.name !== undefined) d.name = String(b.name).trim().slice(0, 60) || d.name;
      if (b.userId !== undefined) d.userId = b.userId && userById(b.userId) ? b.userId : null;
      saveSettings();
      return send(res, 200, devicesView());
    }
  }
  if (p === '/admin/api/token' && req.method === 'GET') return send(res, 200, { token: S.token });
  if (p === '/admin/api/token/renew' && req.method === 'POST') {
    if (LOCKED.has('token')) throw new HttpError(409, 'Token ist per CINX_TOKEN festgelegt');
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

  // Also the answer the apps look for when they search the home network ("Server suchen"). Only callers from
  // the home network learn the server's Tailscale address, so the app can fill in "Adresse unterwegs".
  if (p === '/health') {
    const body = { ok: true, app: 'cinx', version: VERSION };
    if (isLocalIp(ipOf(req))) body.tailscale = tailscaleIps();
    return send(res, 200, body);
  }
  if (STATIC[p] && req.method === 'GET') return serveStatic(res, STATIC[p]);
  // Speakers fetch the audiobook by signed link (they cannot log in).
  if ((m = /^\/spk\/([A-Za-z0-9_-]+)\/(\d+)\/(\d+)\.([0-9a-f]{32})\/audio\.[a-z0-9]+$/.exec(p)) && ['GET', 'HEAD'].includes(req.method)) return speakerAudio(req, res, m, url);

  // ---- public: session state, first-run setup, login, pairing
  if (p === '/api/session') {
    return send(res, 200, { version: VERSION, setupNeeded: !S.adminHash, role: who(req)?.role || null });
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
    const pr = usePairing(b.code);
    const d = { id: newId(), name: String(b.name || '').trim().slice(0, 60) || (b.web ? browserName(req) : 'Android-App'),
      kind: b.web ? 'browser' : 'app', userId: pr.userId && userById(pr.userId) ? pr.userId : null,
      created: Date.now(), lastSeen: Date.now(), ip: ipOf(req) };
    let token = null;
    if (!b.web) { token = crypto.randomBytes(24).toString('hex'); d.hash = tokenHash(token); }
    S.devices.push(d);
    saveSettings();
    log(`Gerät gekoppelt: ${d.name}${d.userId ? ` (Profil ${userById(d.userId).name})` : ''}`);
    if (b.web) return send(res, 200, { role: 'user' }, undefined, { 'Set-Cookie': makeCookie(`d-${d.id}`, 365) });
    return send(res, 200, { token });
  }

  const auth = who(req);
  if (!auth) return send(res, 401, { error: 'Nicht angemeldet oder Token falsch' });
  const role = auth.role;
  const device = auth.device;
  const user = profileOf(req, device);
  req.ctx = { device, user };

  // ---- profiles ("Wer schaut?")
  if (p === '/api/profiles' && req.method === 'GET') {
    const shared = !device.userId;
    return send(res, 200, { required: !user, current: publicUser(user), shared, device: { id: device.id, name: device.name },
      profiles: shared ? S.users.map(publicUser) : [publicUser(user)] });
  }
  if (p === '/api/profile' && req.method === 'POST') {
    const b = await readJson(req);
    if (device.userId) throw new HttpError(409, 'Dieses Gerät gehört fest zu einem Profil');
    if (!b.id) return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': 'hk_profile=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
    const u = userById(b.id);
    if (!u) throw new HttpError(404, 'Profil nicht gefunden');
    if (u.pinHash) {
      brake(req);
      if (!(await checkPassword(String(b.pin || ''), u.pinHash))) throw new HttpError(401, 'PIN falsch');
    }
    const key = `${u.id}.${sign(`p.${u.id}`)}`;
    return send(res, 200, { profile: key, user: publicUser(u) }, undefined,
      { 'Set-Cookie': `hk_profile=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${365 * 86400}` });
  }

  // ---- "Auf TV abspielen": a phone or browser hands a title to a CINX TV, which then plays it on its own.
  // The TV app keeps one long request open (/api/cast/wait); a hand-over answers it. Nothing stays connected
  // afterwards, so the sender is free again right away. Waiting works before a profile is picked.
  if (p === '/api/cast/wait' && req.method === 'GET') {
    if (role !== 'app' || device.legacy) throw new HttpError(403, 'Nur für gekoppelte Apps');
    const r = castReceiver(device);
    const next = r.queue.shift();
    if (next) return send(res, 200, next);
    return new Promise((resolve) => {
      const done = (cmd) => {
        clearTimeout(timer); r.waiting = r.waiting.filter((w) => w !== done);
        if (!res.writableEnded) send(res, 200, cmd || {});
        resolve();
      };
      const timer = setTimeout(() => done(null), 25_000);
      r.waiting.push(done);
      req.on('close', () => { if (!res.writableEnded) { clearTimeout(timer); r.waiting = r.waiting.filter((w) => w !== done); resolve(); } });
    });
  }
  if (p === '/api/speakers' || p.startsWith('/api/speakers/')) return speakerRoute(req, res, p, url, user);
  if (p === '/api/cast/targets' && req.method === 'GET') {
    return send(res, 200, [...CAST.values()].filter((r) => r.device.id !== device.id && castOnline(r))
      .map((r) => ({ id: r.device.id, name: r.device.name })));
  }
  if (p === '/api/cast/send' && req.method === 'POST') {
    if (!user) return send(res, 428, { error: 'Bitte Profil wählen', profileRequired: true });
    const b = await readJson(req);
    const r = CAST.get(String(b.target || ''));
    if (!r || !castOnline(r)) throw new HttpError(404, 'Der Fernseher ist gerade nicht erreichbar. Läuft CINX dort?');
    const kind = String(b.kind || '');
    const key = String(b.key || '');
    if (!['movie', 'episode', 'audiobook'].includes(kind) || !KEY_RE.test(key) || !key.startsWith(`${kind}:`)) throw new HttpError(400, 'Ungültiger Titel');
    if (kind !== 'audiobook') await checkAllowed(user, kind, Number(key.split(':')[1]));
    const cmd = {
      id: newId(), kind, key, title: String(b.title || '').slice(0, 200),
      pos: Math.max(0, Number(b.pos) || 0),
      audio: Number.isInteger(b.audio) ? b.audio : null, audioLang: String(b.audioLang || '').slice(0, 12),
      subId: b.subId == null ? null : String(b.subId).slice(0, 40), subLang: String(b.subLang || '').slice(0, 12),
      // The TV plays for the sender's profile, so the progress lands where it belongs.
      profile: `${user.id}.${sign(`p.${user.id}`)}`, user: publicUser(user), from: device.name, at: Date.now(),
    };
    r.queue = r.queue.filter((c) => Date.now() - c.at < 60_000).slice(-2);
    const w = r.waiting.shift();
    if (w) w(cmd); else r.queue.push(cmd);
    log(`Auf TV: ${cmd.title || key} von ${user.name} (${device.name}) an ${r.device.name}`);
    return send(res, 200, { ok: true, target: r.device.name });
  }

  // Everything that shows or plays content needs a profile (images do not).
  const needsUser = /^\/(api\/progress|api\/watchlist|api\/requests|api\/request-options|api\/library|api\/info|stream|webstream|hls|probe|subs|meta|text|person|trailer|sab|discover|abs(?!\/(cover|author-image)\/)|rmab(?!\/image$)|prowlarr)(\/|$)/.test(p)
    || (/^\/(radarr|sonarr)\//.test(p) && !/^\/(radarr|sonarr)\/(MediaCover|api\/v3\/mediacover)\//i.test(p));
  if (needsUser && !user) return send(res, 428, { error: 'Bitte Profil wählen', profileRequired: true });
  const mayRequest = !!(user && (user.owner || user.canRequest));
  if (/^\/(sab|discover|rmab(?!\/image$)|prowlarr)(\/|$)/.test(p) && !mayRequest) throw new HttpError(403, 'Für dieses Profil nicht erlaubt');
  if (/^\/(radarr|sonarr)\//.test(p) && !['GET', 'HEAD'].includes(req.method) && !mayRequest) throw new HttpError(403, 'Anfragen sind für dieses Profil nicht erlaubt');

  // ---- watch progress
  if (p === '/api/progress' && req.method === 'GET') return send(res, 200, PROGRESS[user.id] || {});
  if (p === '/api/progress' && req.method === 'POST') {
    const b = await readJson(req, 512 * 1024);
    // {key, pos, dur, watched?} or {items: {key: {...}}} (one-time upload of what a device stored locally)
    if (b.items && typeof b.items === 'object') {
      const all = (PROGRESS[user.id] ||= {});
      for (const [k, v] of Object.entries(b.items).slice(0, 5000)) {
        if (KEY_RE.test(k) && (!all[k] || (Number(v.at) || 0) > (all[k].at || 0))) setProgress(user.id, k, v);
      }
      return send(res, 200, PROGRESS[user.id]);
    }
    const saved = setProgress(user.id, String(b.key || ''), b);
    if (String(b.key).startsWith('audiobook:')) audiobookProgress(req, user, String(b.key).slice(10), saved);
    return send(res, 200, saved);
  }

  // ---- watchlist ("Merkliste") per profile
  if (p === '/api/watchlist' && req.method === 'GET') {
    return send(res, 200, Object.entries(WATCHLIST.data[user.id] || {}).map(([key, v]) => ({ key, ...v })).sort((a, b) => b.at - a.at));
  }
  if (p === '/api/watchlist' && req.method === 'POST') {
    const b = await readJson(req);
    const key = String(b.key || '');
    if (!WL_KEY.test(key)) throw new HttpError(400, 'Ungültiger Schlüssel');
    const mine = (WATCHLIST.data[user.id] ||= {});
    if (b.remove) delete mine[key];
    else mine[key] = { ...cleanItem(b), at: Date.now() };
    WATCHLIST.save();
    return send(res, 200, { ok: true });
  }
  // ---- refresh the library, and the choices for a request
  if (p === '/api/library/refresh' && req.method === 'GET') {
    if (!mayRequest) throw new HttpError(403, 'Für dieses Profil nicht erlaubt');
    return send(res, 200, scanView());
  }
  if (p === '/api/library/refresh' && req.method === 'POST') {
    if (!mayRequest) throw new HttpError(403, 'Für dieses Profil nicht erlaubt');
    if (!has.radarr() && !has.sonarr()) throw new HttpError(503, 'Radarr und Sonarr sind noch nicht eingerichtet.');
    refreshLibrary(user.name);
    return send(res, 202, scanView());
  }
  if (p === '/api/library/adopt' && req.method === 'POST') {
    if (!mayRequest) throw new HttpError(403, 'Für dieses Profil nicht erlaubt');
    const b = await readJson(req);
    return send(res, 200, await adoptFolders(Array.isArray(b.keys) ? b.keys.map(String) : [], user.name));
  }
  if ((m = /^\/api\/request-options\/(movie|series)$/.exec(p))) {
    if (!mayRequest) throw new HttpError(403, 'Anfragen sind für dieses Profil nicht erlaubt');
    if (req.method === 'POST') {
      if (role !== 'admin' && !user.owner) throw new HttpError(403, 'Den Standard legt fest, wer den Server betreibt.');
      const b = await readJson(req);
      const o = await requestOptions(m[1]);
      if (!o.profiles.some((x) => x.id === b.profile) || !o.roots.some((x) => x.path === b.root)) throw new HttpError(400, 'Ungültige Auswahl');
      S.requestDefaults = { ...S.requestDefaults, [m[1]]: { profile: b.profile, root: b.root } };
      saveSettings();
    }
    return send(res, 200, { ...await requestOptions(m[1]), canSetDefault: role === 'admin' || !!user.owner });
  }

  // ---- request log ("Letzte Anfragen"): the apps add a line after Radarr/Sonarr accepted a title
  if (p === '/api/requests' && req.method === 'GET') {
    return send(res, 200, REQUESTS.data.slice(-60).reverse().map((x) => ({ ...x, user: publicUser(userById(x.userId)) || { name: 'Gelöschtes Profil' } })));
  }
  if (p === '/api/requests' && req.method === 'POST') {
    if (!mayRequest) throw new HttpError(403, 'Anfragen sind für dieses Profil nicht erlaubt');
    const it = { ...cleanItem(await readJson(req)), userId: user.id, device: device.name, at: Date.now() };
    REQUESTS.data.push(it);
    if (REQUESTS.data.length > 500) REQUESTS.data.splice(0, REQUESTS.data.length - 500);
    REQUESTS.save();
    log(`Anfrage: ${it.title}${it.year ? ` (${it.year})` : ''} von ${user.name}`);
    return send(res, 200, { ok: true });
  }

  if (p.startsWith('/admin/api/')) {
    if (role !== 'admin') return send(res, 403, { error: 'Nur mit Admin-Passwort' });
    return admin(req, res, p);
  }

  if (p === '/api/info') {
    return send(res, 200, {
      version: VERSION, radarr: has.radarr(), sonarr: has.sonarr(), sab: has.sab() && mayRequest, tmdb: has.tmdb() && mayRequest, hwaccel: HW.mode, maxHeight: S.maxHeight,
      user: publicUser(user), device: { id: device.id, name: device.name }, shared: !device.userId, profiles: S.users.length,
      audiobooks: has.abs(), audiobookRequests: !mayRequest ? false : has.rmab() ? 'rmab' : has.prowlarr() ? 'prowlarr' : false,
    });
  }
  if (/^\/(abs|rmab|prowlarr)\//.test(p)) return audiobookRoute(req, res, p, url, user);
  if ((m = /^\/(radarr|sonarr)(\/.*)$/.exec(p))) {
    // Kids profiles: titles above the age limit are left out of every list and cannot be opened.
    if (user?.maxAge > 0 && req.method === 'GET') {
      const svc = m[1];
      const lst = /^\/api\/v3\/(movie|series)(\/\d+)?$/.exec(m[2]);
      if (lst) {
        const data = await arrJson(svc, m[2] + url.search);
        if (Array.isArray(data)) return send(res, 200, data.filter((x) => allowedFor(user, x.certification)));
        if (!allowedFor(user, data.certification)) throw new HttpError(403, 'Für dieses Profil nicht freigegeben');
        return send(res, 200, data);
      }
      if (m[2] === '/api/v3/episode' && url.searchParams.get('seriesId')) {
        const sr = await arrJson('sonarr', `/api/v3/series/${Number(url.searchParams.get('seriesId'))}`);
        if (!allowedFor(user, sr.certification)) throw new HttpError(403, 'Für dieses Profil nicht freigegeben');
      }
    }
    return arrProxy(req, res, m[1], m[2] + url.search);
  }
  if ((m = /^\/sab(\/.*)$/.exec(p))) return sabProxy(req, res, m[1] + url.search);
  if (p === '/image') return remoteImage(url.searchParams.get('u') || '', res);

  const lang = langOf(req, url);
  if (p === '/discover/genres') return send(res, 200, await tmdbGenres(lang));
  if (p === '/discover/radarr-empfehlungen') return send(res, 200, has.radarr() ? await radarrRecommendations() : { results: [] });
  if ((m = /^\/discover\/([a-z-]+)$/.exec(p))) {
    if (S.tmdbKey) return send(res, 200, await discoverList(m[1], Math.min(20, Math.max(1, Number(url.searchParams.get('page')) || 1)), lang));
    // Without a key: the lists that have a free source, the others stay empty.
    if (FREE_MOVIE_LISTS[m[1]]) return send(res, 200, await freeMovieList(m[1], lang));
    if (m[1] === 'tv-airing') return send(res, 200, await freeAiring());
    return send(res, 200, { page: 1, pages: 1, results: [] });
  }
  if ((m = /^\/discover\/tv\/(\d+)\/tvdb$/.exec(p))) return send(res, 200, { tvdbId: await tvdbOf(m[1]) });
  if ((m = /^\/discover\/similar\/(movie|tv)\/(\d+)$/.exec(p))) {
    if (S.tmdbKey) return send(res, 200, await similarList(m[1], m[2], lang));
    return send(res, 200, m[1] === 'movie' ? await freeSimilar(m[2], lang) : { results: [] });
  }
  if ((m = /^\/discover\/genre\/(movie|tv)\/(\d+)$/.exec(p))) return send(res, 200, await genreList(m[1], m[2], Math.min(20, Math.max(1, Number(url.searchParams.get('page')) || 1)), lang));
  if ((m = /^\/trailer\/(movie|series)\/(\d+)$/.exec(p))) {
    const season = m[1] === 'series' ? Math.min(99, Math.max(0, parseInt(url.searchParams.get('season'), 10) || 0)) : 0;
    const who = req.ctx?.user;
    if (who && who.maxAge > 0) {
      // Kids profiles: no trailer for titles above their age limit.
      const x = await arrJson(m[1] === 'movie' ? 'radarr' : 'sonarr', `/api/v3/${m[1]}/${m[2]}`).catch(() => null);
      if (!x || !allowedFor(who, x.certification)) return send(res, 200, { trailer: null });
    }
    return send(res, 200, { trailer: await trailerFor(m[1], m[2], season, lang).catch(() => null) });
  }
  if (p === '/trailer/search') {
    // Titles not in the library yet (Entdecken): ?kind=&q=&year=&tmdb=&yt=<Radarr's trailer id>.
    // Kids profiles get none: the age rating is not known here.
    if (user.maxAge > 0) return send(res, 200, { trailer: null });
    const q = String(url.searchParams.get('q') || '').slice(0, 120).trim();
    const year = Number(url.searchParams.get('year')) || 0;
    const tmdbId = Number(url.searchParams.get('tmdb')) || 0;
    const movie = url.searchParams.get('kind') === 'movie';
    const known = String(url.searchParams.get('yt') || '');
    const t = tmdbId ? await (movie ? movieText(tmdbId, lang) : seriesText(0, tmdbId, lang)).catch(() => null) : null;
    return send(res, 200, { trailer: await findTrailer({ paths: tmdbId ? [`/${movie ? 'movie' : 'tv'}/${tmdbId}/videos`] : [], titles: [t?.title, q], year, known, lang }).catch(() => null) });
  }
  if ((m = /^\/trailer\/tmdb\/(movie|tv)\/(\d+)$/.exec(p))) {
    // Apps before 0.10 ask here first and then /trailer/search.
    if (!S.tmdbKey || user.maxAge > 0) return send(res, 200, { trailer: null });
    const at = `/${m[1]}/${m[2]}/videos`;
    return send(res, 200, { trailer: await tmdbVideo(at, lang) || (lang === 'en' ? null : await tmdbVideo(at, 'en')) });
  }
  // Description in the viewer's language; empty when there is none (the client keeps what it has).
  if ((m = /^\/text\/(movie|series|episode)\/(\d+)$/.exec(p))) {
    let out = NO_TEXT;
    if (m[1] === 'series') {
      const sr = await arrJson('sonarr', `/api/v3/series/${m[2]}`);
      if (!allowedFor(user, sr.certification)) throw new HttpError(403, 'Für dieses Profil nicht freigegeben');
      out = await seriesText(sr.tvdbId, sr.tmdbId, lang).catch(() => NO_TEXT);
    } else {
      await checkAllowed(user, m[1], m[2]);
      if (m[1] === 'movie') out = await movieText((await arrJson('radarr', `/api/v3/movie/${m[2]}`)).tmdbId, lang).catch(() => NO_TEXT);
      else {
        const e = await arrJson('sonarr', `/api/v3/episode/${m[2]}`);
        out = (await seasonTexts(e.seriesId, e.seasonNumber, lang).catch(() => ({})))[e.episodeNumber] || NO_TEXT;
      }
    }
    return send(res, 200, out);
  }
  if ((m = /^\/text\/season\/(\d+)\/(\d+)$/.exec(p))) {
    const sr = await arrJson('sonarr', `/api/v3/series/${m[1]}`);
    if (!allowedFor(user, sr.certification)) throw new HttpError(403, 'Für dieses Profil nicht freigegeben');
    return send(res, 200, { episodes: await seasonTexts(m[1], Number(m[2]), lang).catch(() => ({})) });
  }
  if ((m = /^\/text\/(tmdb-movie|tmdb-tv|tvdb)\/(\d+)$/.exec(p))) {
    if (!mayRequest) throw new HttpError(403, 'Für dieses Profil nicht erlaubt');
    const id = Number(m[2]);
    return send(res, 200, await (m[1] === 'tmdb-movie' ? movieText(id, lang) : m[1] === 'tmdb-tv' ? seriesText(0, id, lang) : seriesText(id, 0, lang)).catch(() => NO_TEXT));
  }
  if ((m = /^\/person\/(tmdb|tvmaze)\/(\d+)$/.exec(p))) return send(res, 200, await personView(m[1], Number(m[2]), lang, user, mayRequest));
  if ((m = /^\/meta\/(movie|series|episode)\/(\d+)$/.exec(p))) {
    const kind = m[1] === 'series' ? 'series' : m[1];
    if (kind === 'series') {
      const sr = await arrJson('sonarr', `/api/v3/series/${m[2]}`);
      if (!allowedFor(user, sr.certification)) throw new HttpError(403, 'Für dieses Profil nicht freigegeben');
    } else await checkAllowed(user, kind, m[2]);
    const fn = { movie: movieMeta, series: seriesMeta, episode: episodeMeta }[kind];
    try { return send(res, 200, await fn(m[2])); } catch (e) {
      log(`Infos ${kind} ${m[2]}: ${e.message}`);
      return send(res, 200, { source: '', rating: null, cast: [], directors: [], writers: [], creators: [], error: e.message });
    }
  }
  if ((m = /^\/probe\/(movie|episode)\/(\d+)$/.exec(p))) {
    await checkAllowed(user, m[1], m[2]);
    return send(res, 200, await probeFull(m[1], m[2], url.searchParams.get('lang') || ''));
  }
  if ((m = /^\/subs\/(movie|episode)\/(\d+)\/([ix]\d+)\.vtt$/.exec(p))) {
    await checkAllowed(user, m[1], m[2]);
    const out = await subtitleVtt(m[1], m[2], m[3]);
    const text = shiftVtt(await fsp.readFile(out, 'utf8'), Math.max(0, Number(url.searchParams.get('offset')) || 0));
    return send(res, 200, text, 'text/vtt; charset=utf-8');
  }
  if ((m = /^\/stream\/(movie|episode)\/(\d+)$/.exec(p))) {
    await checkAllowed(user, m[1], m[2]);
    const file = await mediaFile(m[1], m[2]);
    const r = /^bytes=(\d+)-/.exec(req.headers.range || '');
    const e = track(req, m[1], m[2], 'Direkt');
    if (r) {
      // Position from the byte offset: good enough for the overview.
      Promise.all([fsp.stat(file), probe(file)]).then(([st, info]) => {
        const dur = Number(info.format?.duration || 0);
        e.duration = dur;
        if (Number(r[1]) > 2_000_000) e.pos = (Number(r[1]) / st.size) * dur;
      }).catch(() => {});
    }
    return serveFile(req, res, file);
  }
  if ((m = /^\/webstream\/(movie|episode)\/(\d+)\/start$/.exec(p))) {
    // Where a web stream from t really begins (see keyframeBefore); the player asks first and then loads from there.
    await checkAllowed(user, m[1], m[2]);
    const t = Math.max(0, Number(url.searchParams.get('t')) || 0);
    const file = await mediaFile(m[1], m[2]);
    const info = await probe(file).catch(() => null);
    return send(res, 200, { t: webCopies(info) ? await keyframeBefore(file, t, info) : t });
  }
  if ((m = /^\/webstream\/(movie|episode)\/(\d+)$/.exec(p))) {
    await checkAllowed(user, m[1], m[2]);
    const t = Math.max(0, Number(url.searchParams.get('t')) || 0);
    const file = await mediaFile(m[1], m[2]);
    const e = track(req, m[1], m[2], modeLabel(HW.mode !== 'none'), { base: t, liveSince: Date.now(), pos: t });
    let open = true;
    res.on('close', () => { open = false; });
    e.live = () => open;
    e.stop = () => res.destroy();
    const info = await probe(file).catch(() => null);
    if (info) e.duration = Number(info.format?.duration || 0);
    return webStream(req, res, file, t, await audioChoice(url, m[1], m[2]), info, e);
  }
  if ((m = /^\/thumb\/(movie|episode)\/(\d+)$/.exec(p))) {
    return thumbnail(m[1], m[2], url.searchParams.get('w'), res);
  }
  if ((m = /^\/hls\/(movie|episode)\/(\d+)\/([a-zA-Z0-9-]+)\/(main\.m3u8|(\d+)\.ts)$/.exec(p))) {
    // Segment URLs carry ?audio= from the playlist, so the track stays the same even if the session restarts.
    const running = sessions.get(m[3]);
    const audio = m[4] !== 'main.m3u8' && running && !url.searchParams.has('audio') ? running.audio : await audioChoice(url, m[1], m[2]);
    await checkAllowed(user, m[1], m[2]);
    const s = await getSession(m[3], m[1], m[2], audio);
    const sid = m[3];
    const e = track(req, m[1], m[2], modeLabel(s.useHw), { duration: s.info.duration, audio: s.audio });
    e.stop = () => stopSession(sid);
    if (m[4] === 'main.m3u8') return send(res, 200, playlist(s), 'application/vnd.apple.mpegurl');
    e.pos = Number(m[5]) * SEG;
    return segment(s, Number(m[5]), res);
  }
  if ((m = /^\/hls\/([a-zA-Z0-9-]+)$/.exec(p)) && req.method === 'DELETE') {
    await stopSession(m[1]);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Unbekannter Pfad' });
}

// ---------------------------------------------------------------- speakers: Sonos and DLNA/UPnP network speakers
// The server tells the speaker which file to fetch (a signed link, no login needed), then follows along: it reads the
// position every few seconds, saves the progress for the profile and moves on to the next file of the book.
// Found by SSDP (multicast and, for Docker bridge networks, unicast to every address of the home network), by asking
// every address on Sonos port 1400, and by addresses entered under Verwaltung → Lautsprecher.

const dgram = require('dgram');
const SPK = { devices: new Map(), speakers: new Map(), scanning: null, scannedAt: 0, lanHost: '', sessions: new Map() };
const SPK_SCAN_TTL = 5 * 60_000;
const xmlEsc = (s) => String(s ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const xmlUnesc = (s) => String(s ?? '').replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e]));
const xmlTag = (xml, tag) => { const r = new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}[^>]*>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${tag}>`).exec(xml); return r ? xmlUnesc(r[1].trim()) : ''; };
const hms = (s) => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const unhms = (t) => { const p = String(t || '').split(':').map(Number); return p.length === 3 && p.every((x) => !isNaN(x)) ? p[0] * 3600 + p[1] * 60 + p[2] : 0; };

function rawHttp(u, { method = 'GET', headers = {}, body = null, timeout = 4000 } = {}) {
  return new Promise((resolve, reject) => {
    const t = new URL(u);
    const req = (t.protocol === 'https:' ? https : http).request(t, { method, headers: { ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) }, timeout }, (r) => {
      const chunks = []; let n = 0;
      r.on('data', (c) => { n += c.length; if (n < 2_000_000) chunks.push(c); });
      r.on('end', () => resolve({ status: r.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
    req.on('error', reject);
    req.end(body || undefined);
  });
}

async function soap(dev, svc, action, args = {}) {
  const s = dev[svc];
  if (!s) throw new HttpError(501, `${dev.name} kann das nicht`);
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${s.type}">${
    Object.entries({ InstanceID: 0, ...args }).map(([k, v]) => `<${k}>${xmlEsc(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  let r;
  try { r = await rawHttp(s.url, { method: 'POST', body, timeout: 6000, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${s.type}#${action}"` } }); } catch (e) { throw new HttpError(502, `${dev.name} antwortet nicht (${e.message})`); }
  if (r.status >= 400) throw new HttpError(502, `${dev.name}: ${action} abgelehnt${xmlTag(r.text, 'errorCode') ? ` (Fehler ${xmlTag(r.text, 'errorCode')})` : ''}`);
  return r.text;
}

/** Reads a UPnP device description; returns null for anything that cannot play (no AVTransport). */
async function describeSpeaker(location) {
  const r = await rawHttp(location, { timeout: 3000 });
  if (r.status !== 200) return null;
  const x = r.text;
  const services = {};
  for (const blk of x.match(/<service>[\s\S]*?<\/service>/g) || []) {
    const type = xmlTag(blk, 'serviceType'); const ctl = xmlTag(blk, 'controlURL');
    const key = /:AVTransport:/.test(type) ? 'avt' : /:RenderingControl:/.test(type) && !/GroupRenderingControl/.test(type) ? 'rc'
      : /:GroupRenderingControl:/.test(type) ? 'grc' : /:ZoneGroupTopology:/.test(type) ? 'zgt' : null;
    if (key && ctl && !services[key]) services[key] = { type, url: new URL(ctl, location).href };
  }
  if (!services.avt) return null;
  const udn = xmlTag(x, 'UDN').replace(/^uuid:/, '');
  const sonos = /sonos/i.test(xmlTag(x, 'manufacturer'));
  return {
    id: crypto.createHash('sha1').update(udn || location).digest('hex').slice(0, 12), udn, location, sonos,
    host: new URL(location).hostname,
    name: xmlTag(x, 'roomName') || xmlTag(x, 'friendlyName').replace(/^[\d.]+ - /, '') || new URL(location).hostname,
    model: [xmlTag(x, 'manufacturer'), xmlTag(x, 'modelName')].filter(Boolean).join(' '),
    ...services,
  };
}

/** SSDP search: multicast, plus unicast to the given addresses (that also gets out of a Docker bridge network). */
function ssdpSearch(hosts, wait = 2500) {
  return new Promise((resolve) => {
    const found = new Set();
    let sock;
    try { sock = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch { resolve(found); return; }
    const msg = (st) => Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
    sock.on('message', (b) => { const loc = /^location:\s*(\S+)/im.exec(String(b))?.[1]; if (loc && /^https?:\/\//.test(loc)) found.add(loc); });
    sock.on('error', () => {});
    sock.bind(() => {
      const send = (host) => { for (const st of ['urn:schemas-upnp-org:device:MediaRenderer:1', 'urn:schemas-upnp-org:service:AVTransport:1']) sock.send(msg(st), 1900, host, () => {}); };
      try { send('239.255.255.250'); } catch { /* no multicast */ }
      hosts.forEach((h, i) => setTimeout(() => { try { send(h); } catch { /* ignore */ } }, Math.floor(i / 40) * 20));
    });
    setTimeout(() => { try { sock.close(); } catch { /* closed */ } resolve(found); }, wait);
  });
}

/** Addresses of the home network: the /24 of the address the apps use for this server, and of the machine itself. */
function lanHosts() {
  const nets = new Set();
  const add = (ip) => { if (/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip) && !/^172\.17\./.test(ip)) nets.add(ip.split('.').slice(0, 3).join('.')); };
  if (SPK.lanHost) add(SPK.lanHost.split(':')[0]);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) add(a.address);
  const out = [];
  for (const n of [...nets].slice(0, 4)) for (let i = 1; i < 255; i++) out.push(`${n}.${i}`);
  return out;
}

async function scanSpeakers(force = false) {
  if (SPK.scanning) return SPK.scanning;
  if (!force && Date.now() - SPK.scannedAt < SPK_SCAN_TTL && SPK.speakers.size) return;
  SPK.scanning = (async () => {
    const manual = (S.speakers || []).map((s) => String(s).trim()).filter(Boolean);
    const hosts = [...new Set([...lanHosts(), ...manual.filter((m) => !/^https?:/.test(m))])];
    const locations = new Set(manual.filter((m) => /^https?:/.test(m)));
    // Sonos answers on port 1400 even where SSDP gets lost.
    const sonosProbe = (async () => {
      const queue = [...hosts];
      await Promise.all(Array.from({ length: 48 }, async () => {
        for (let h; (h = queue.shift());) {
          const loc = `http://${h}:1400/xml/device_description.xml`;
          try { const r = await rawHttp(loc, { timeout: 700 }); if (r.status === 200 && /sonos/i.test(r.text)) locations.add(loc); } catch { /* nothing there */ }
        }
      }));
    })();
    for (const l of await ssdpSearch(hosts)) locations.add(l);
    await sonosProbe;
    const devices = new Map();
    await Promise.all([...locations].map(async (l) => { try { const d = await describeSpeaker(l); if (d) devices.set(d.id, d); } catch { /* gone */ } }));
    SPK.devices = devices;
    SPK.speakers = await sonosGroups(devices);
    SPK.scannedAt = Date.now();
    log(`Lautsprecher gesucht: ${SPK.speakers.size} gefunden${SPK.speakers.size ? ` (${[...SPK.speakers.values()].map((s) => s.name).join(', ')})` : ''}`);
  })().finally(() => { SPK.scanning = null; });
  return SPK.scanning;
}

/** One entry per Sonos group (played on its coordinator), hidden satellites (Sub, surrounds) left out. Others as they are. */
async function sonosGroups(devices) {
  const out = new Map();
  const sonos = [...devices.values()].filter((d) => d.sonos);
  for (const d of devices.values()) if (!d.sonos) out.set(d.id, { ...d, members: 1 });
  if (!sonos.length) return out;
  const byUdn = new Map(sonos.map((d) => [d.udn, d]));
  let state = '';
  for (const d of sonos) { try { state = xmlTag(await soap(d, 'zgt', 'GetZoneGroupState'), 'ZoneGroupState'); if (state) break; } catch { /* next */ } }
  const groups = state.match(/<ZoneGroup [\s\S]*?<\/ZoneGroup>/g) || [];
  if (!groups.length) { for (const d of sonos) out.set(d.id, { ...d, members: 1 }); return out; }
  for (const g of groups) {
    const coord = /Coordinator="([^"]+)"/.exec(g)?.[1];
    const members = [...g.matchAll(/<ZoneGroupMember ([^>]*?)\/?>/g)].map((m) => m[1])
      .filter((a) => !/Invisible="1"/.test(a)).map((a) => ({ udn: /UUID="([^"]+)"/.exec(a)?.[1], name: xmlUnesc(/ZoneName="([^"]*)"/.exec(a)?.[1] || '') }));
    const c = byUdn.get(coord);
    if (!c || !members.length) continue;
    const names = [...new Set(members.map((m) => m.name).filter(Boolean))];
    out.set(c.id, { ...c, name: names.length > 1 ? `${names[0]} + ${names.length - 1}` : names[0] || c.name, members: names.length });
  }
  return out;
}

function speakerById(id) {
  const s = SPK.speakers.get(String(id || ''));
  if (!s) throw new HttpError(404, 'Lautsprecher nicht gefunden. Bitte nochmal suchen.');
  return s;
}

/** The address speakers use to fetch audio from this server. */
function speakerBase(req) {
  if (S.speakerBase) return trimSlash(S.speakerBase);
  const host = String(req.headers.host || '');
  if (/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+(:\d+)?$/.test(host) && !/^172\.17\./.test(host)) SPK.lanHost = host;
  if (SPK.lanHost) return `http://${SPK.lanHost}`;
  throw new HttpError(409, 'Die Lautsprecher kennen die Adresse des Servers nicht. Öffne CINX einmal über die Heimnetz-Adresse (z.B. http://192.168.1.10:8787) oder trag sie unter Verwaltung → Lautsprecher ein.');
}

const SPK_EXT = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/x-m4b': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };
function speakerTrackUrl(base, book, ti) {
  const t = book.tracks[ti];
  const exp = Date.now() + 48 * 3600_000;
  const v = `spk:${book.id}:${t.ino}:${exp}`;
  const ext = SPK_EXT[String(t.mime).toLowerCase()];
  // Formats a speaker might not know are converted to MP3 on the fly.
  return { url: `${base}/spk/${book.id}/${t.ino}/${exp}.${sign(v).slice(0, 32)}/${ext ? `audio.${ext}` : 'audio.mp3?mp3=1'}`, mime: ext ? t.mime : 'audio/mpeg' };
}

/** Public: the audio file for a speaker, by signed link. */
async function speakerAudio(req, res, m, url) {
  const [, id, ino, exp, sig] = m;
  if (Number(exp) < Date.now() || !crypto.timingSafeEqual(Buffer.from(sign(`spk:${id}:${ino}:${exp}`).slice(0, 32)), Buffer.from(sig.padEnd(32).slice(0, 32)))) throw new HttpError(403, 'Link abgelaufen');
  const b = await absItem(id);
  if (!b.tracks.some((t) => t.ino === ino)) throw new HttpError(404, 'Audiodatei nicht gefunden');
  if (!url.searchParams.has('mp3')) return absPipe(req, res, `/api/items/${id}/file/${ino}`, { cache: 'private, max-age=3600' });
  res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
  if (req.method === 'HEAD') return res.end();
  const proc = spawn(BOOT.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-headers', `Authorization: Bearer ${S.absKey}\r\n`,
    '-i', `${trimSlash(S.absUrl)}/api/items/${id}/file/${ino}`, '-vn', '-c:a', 'libmp3lame', '-b:a', '160k', '-f', 'mp3', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
  proc.stdout.pipe(res);
  res.on('close', () => proc.kill('SIGKILL'));
}

function didl(book, track, base) {
  const art = book.cover ? `${base}${book.cover}` : '';
  return `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">`
    + `<item id="cinx-${xmlEsc(book.id)}" parentID="0" restricted="1"><dc:title>${xmlEsc(book.title)}</dc:title><dc:creator>${xmlEsc(book.author)}</dc:creator>`
    + `<upnp:artist>${xmlEsc(book.author)}</upnp:artist><upnp:album>${xmlEsc(book.title)}</upnp:album>${art ? `<upnp:albumArtURI>${xmlEsc(art)}</upnp:albumArtURI>` : ''}`
    + `<upnp:class>object.item.audioItem.audioBook</upnp:class><res protocolInfo="http-get:*:${xmlEsc(track.mime)}:*" duration="${hms(book.tracks[track.ti].duration)}.000">${xmlEsc(track.url)}</res></item></DIDL-Lite>`;
}

const spkState = (s) => ({ PLAYING: 'playing', PAUSED_PLAYBACK: 'paused', TRANSITIONING: 'loading', STOPPED: 'stopped' }[s] || 'stopped');

/** Puts track ti on the speaker and starts it at offset seconds (Play first: many speakers only seek while playing). */
async function speakerLoad(sess, ti, offset, autoplay = true) {
  const dev = speakerById(sess.speakerId); const b = sess.book;
  const tr = { ...speakerTrackUrl(sess.base, b, ti), ti };
  sess.ti = ti; sess.url = tr.url; sess.pos = offset; sess.state = 'loading'; sess.nearEnd = false; sess.busy = true;
  try {
    try { await soap(dev, 'avt', 'Stop'); } catch { /* was idle */ }
    await soap(dev, 'avt', 'SetAVTransportURI', { CurrentURI: tr.url, CurrentURIMetaData: didl(b, tr, sess.base) });
    await soap(dev, 'avt', 'Play', { Speed: 1 });
    if (offset > 1) {
      for (let i = 0; i < 20; i++) {
        const st = xmlTag(await soap(dev, 'avt', 'GetTransportInfo'), 'CurrentTransportState');
        if (st === 'PLAYING' || st === 'PAUSED_PLAYBACK') break;
        await new Promise((r) => setTimeout(r, 400));
      }
      await soap(dev, 'avt', 'Seek', { Unit: 'REL_TIME', Target: hms(offset) }).catch((e) => log(`Lautsprecher ${dev.name}: Springen ging nicht (${e.message})`));
    }
    if (!autoplay) await soap(dev, 'avt', 'Pause').catch(() => {});
    sess.state = autoplay ? 'playing' : 'paused';
  } finally { sess.busy = false; }
}

function speakerSave(sess, force = false) {
  if (!sess.book || (!force && Date.now() - sess.savedAt < 15000)) return;
  const pos = sess.book.tracks[sess.ti].start + sess.pos;
  if (pos < 1) return;
  sess.savedAt = Date.now();
  setProgress(sess.userId, `audiobook:${sess.book.id}`, { pos, dur: sess.book.duration, title: sess.book.title, series: sess.book.author });
}

function speakerEnd(sess, why) {
  clearInterval(sess.timer);
  speakerSave(sess, true);
  if (SPK.sessions.get(sess.speakerId) === sess) SPK.sessions.delete(sess.speakerId);
  if (why) log(`Lautsprecher ${sess.name}: ${why}`);
}

/** Follows the speaker: position, next file at the end, stop when someone plays something else on it. */
async function speakerPoll(sess) {
  if (sess.busy || sess.polling) return;
  sess.polling = true;
  try {
    const dev = speakerById(sess.speakerId);
    const [ti, pi] = await Promise.all([soap(dev, 'avt', 'GetTransportInfo'), soap(dev, 'avt', 'GetPositionInfo')]);
    sess.fails = 0;
    if (sess.busy) return;
    const st = xmlTag(ti, 'CurrentTransportState'); const uri = xmlTag(pi, 'TrackURI');
    if (uri && !uri.includes(`/spk/${sess.book.id}/`) && st !== 'TRANSITIONING') return speakerEnd(sess, 'spielt jetzt etwas anderes');
    const rel = unhms(xmlTag(pi, 'RelTime')); const dur = sess.book.tracks[sess.ti].duration;
    if (st === 'PLAYING' || st === 'PAUSED_PLAYBACK') { sess.pos = Math.min(rel, dur); sess.nearEnd = dur - rel < 8; }
    sess.state = spkState(st);
    if ((st === 'STOPPED' || st === 'NO_MEDIA_PRESENT') && (sess.nearEnd || (dur && rel >= dur - 2))) {
      if (sess.ti + 1 < sess.book.tracks.length) { await speakerLoad(sess, sess.ti + 1, 0); return; }
      sess.pos = 0;
      setProgress(sess.userId, `audiobook:${sess.book.id}`, { pos: sess.book.duration, dur: sess.book.duration, watched: true, title: sess.book.title, series: sess.book.author });
      return speakerEnd(sess, `„${sess.book.title}“ fertig gehört`);
    }
    if (st === 'STOPPED' && Date.now() - sess.lastCmd > 30 * 60_000) return speakerEnd(sess, 'lange gestoppt, Sitzung beendet');
    speakerSave(sess, st !== 'PLAYING' && sess.wasPlaying);
    sess.wasPlaying = st === 'PLAYING';
  } catch (e) {
    if (++sess.fails >= 15) speakerEnd(sess, `nicht mehr erreichbar (${e.message})`);
  } finally { sess.polling = false; }
}

function speakerView(s) {
  const sess = SPK.sessions.get(s.id);
  return { id: s.id, name: s.name, model: s.model, sonos: s.sonos, members: s.members,
    playing: sess ? { bookId: sess.book.id, title: sess.book.title, user: sess.userId, state: sess.state } : null };
}

function sessionView(sess) {
  const b = sess.book;
  return { speaker: { id: sess.speakerId, name: sess.name }, bookId: b.id, title: b.title, author: b.author, cover: b.cover,
    pos: b.tracks[sess.ti].start + sess.pos, duration: b.duration, state: sess.state, volume: sess.volume ?? null };
}

async function speakerVolume(dev, v) {
  const group = dev.sonos && dev.members > 1 && dev.grc;
  if (v == null) {
    const x = group ? await soap(dev, 'grc', 'GetGroupVolume') : await soap(dev, 'rc', 'GetVolume', { Channel: 'Master' });
    return Number(xmlTag(x, 'CurrentVolume')) || 0;
  }
  v = Math.round(Math.max(0, Math.min(100, Number(v) || 0)));
  if (group) await soap(dev, 'grc', 'SetGroupVolume', { DesiredVolume: v });
  else await soap(dev, 'rc', 'SetVolume', { Channel: 'Master', DesiredVolume: v });
  return v;
}

async function speakerRoute(req, res, p, url, user) {
  if (p === '/api/speakers' && req.method === 'GET') {
    speakerBase(req);
    const refresh = url.searchParams.has('refresh');
    if (refresh || !SPK.scannedAt) await scanSpeakers(refresh); else scanSpeakers();
    return send(res, 200, { speakers: [...SPK.speakers.values()].map(speakerView).sort((a, b) => a.name.localeCompare(b.name, 'de')), scanning: !!SPK.scanning });
  }
  if (!user) return send(res, 428, { error: 'Bitte Profil wählen', profileRequired: true });
  if (p === '/api/speakers/mine' && req.method === 'GET') {
    const sess = [...SPK.sessions.values()].find((x) => x.userId === user.id);
    return send(res, 200, sess ? sessionView(sess) : {});
  }
  if (p === '/api/speakers/play' && req.method === 'POST') {
    const b0 = await readJson(req);
    const dev = speakerById(b0.speaker);
    const book = kidsGuard(user, await absItem(String(b0.bookId || '')));
    if (!book.tracks.length) throw new HttpError(404, 'Dieses Hörbuch hat keine Audiodateien');
    const old = SPK.sessions.get(dev.id);
    if (old) speakerEnd(old);
    const t = Math.max(0, Math.min(Number(b0.pos) || 0, book.duration - 1));
    let ti = book.tracks.length - 1; while (ti > 0 && book.tracks[ti].start > t + 0.01) ti--;
    const sess = { speakerId: dev.id, name: dev.name, userId: user.id, book, base: speakerBase(req), ti, pos: 0, state: 'loading',
      savedAt: 0, lastCmd: Date.now(), fails: 0, volume: null };
    SPK.sessions.set(dev.id, sess);
    try { await speakerLoad(sess, ti, t - book.tracks[ti].start, b0.play !== false); } catch (e) { speakerEnd(sess); throw e; }
    sess.volume = await speakerVolume(dev).catch(() => null);
    sess.timer = setInterval(() => speakerPoll(sess), 2000);
    log(`Lautsprecher ${dev.name}: „${book.title}“ für ${user.name}`);
    return send(res, 200, sessionView(sess));
  }
  if (p === '/api/speakers/cmd' && req.method === 'POST') {
    const b0 = await readJson(req);
    const sess = SPK.sessions.get(String(b0.speaker || ''));
    if (!sess) return send(res, 200, {});
    const dev = speakerById(sess.speakerId);
    sess.lastCmd = Date.now();
    const a = String(b0.action || '');
    if (a === 'play') { await soap(dev, 'avt', 'Play', { Speed: 1 }); sess.state = 'playing'; }
    else if (a === 'pause') { await soap(dev, 'avt', 'Pause').catch(() => soap(dev, 'avt', 'Stop')); sess.state = 'paused'; speakerSave(sess, true); }
    else if (a === 'seek') {
      const b = sess.book; const t = Math.max(0, Math.min(Number(b0.pos) || 0, b.duration - 1));
      let ti = b.tracks.length - 1; while (ti > 0 && b.tracks[ti].start > t + 0.01) ti--;
      const playNow = b0.play ?? sess.state !== 'paused';
      if (ti === sess.ti && sess.state !== 'stopped') {
        await soap(dev, 'avt', 'Seek', { Unit: 'REL_TIME', Target: hms(t - b.tracks[ti].start) });
        sess.pos = t - b.tracks[ti].start;
        if (playNow && sess.state === 'paused') { await soap(dev, 'avt', 'Play', { Speed: 1 }); sess.state = 'playing'; }
      } else await speakerLoad(sess, ti, t - b.tracks[ti].start, playNow);
      speakerSave(sess, true);
    } else if (a === 'volume') sess.volume = await speakerVolume(dev, b0.volume);
    else if (a === 'stop') { speakerEnd(sess); await soap(dev, 'avt', 'Stop').catch(() => {}); return send(res, 200, {}); }
    else throw new HttpError(400, 'Unbekannter Befehl');
    return send(res, 200, sessionView(sess));
  }
  if (p === '/api/speakers/status' && req.method === 'GET') {
    const sess = SPK.sessions.get(String(url.searchParams.get('speaker') || ''));
    return send(res, 200, sess ? sessionView(sess) : {});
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

// ---------------------------------------------------------------- dashboard stats
// Every 10 s: CPU, RAM (system and CINX itself) and bytes sent, split into local network and outside.
// Kept for one hour in memory; the dashboard draws its charts from this.
/** This machine's Tailscale addresses (100.64.0.0/10), when Tailscale runs in the container (e.g. Unraid "Use Tailscale"). */
const tailscaleIps = () => Object.values(os.networkInterfaces()).flat()
  .filter((a) => a && a.family === 'IPv4' && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)).map((a) => a.address);
const isLocalIp = (ip) => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
const liveSockets = new Map();
const sentBytes = { local: 0, remote: 0 };
const countSocket = (sock) => {
  const st = liveSockets.get(sock);
  if (!st) return;
  const now = sock.bytesWritten || 0;
  sentBytes[st.local ? 'local' : 'remote'] += now - st.last;
  st.last = now;
};
server.on('connection', (sock) => {
  liveSockets.set(sock, { last: 0, local: isLocalIp(String(sock.remoteAddress || '').replace(/^::ffff:/, '')) });
  sock.on('close', () => { countSocket(sock); liveSockets.delete(sock); });
});
const STATS = [];
const STATS_EVERY = 10;
let cpuPrev = os.cpus().map((c) => c.times);
let procCpuPrev = process.cpuUsage();
let sentPrev = { local: 0, remote: 0 };
setInterval(() => {
  for (const sock of liveSockets.keys()) countSocket(sock);
  const now = os.cpus().map((c) => c.times);
  let busy = 0, total = 0;
  now.forEach((t, i) => {
    const p = cpuPrev[i] || t;
    const d = (k) => t[k] - p[k];
    const all = d('user') + d('nice') + d('sys') + d('idle') + d('irq');
    total += all; busy += all - d('idle');
  });
  cpuPrev = now;
  const pc = process.cpuUsage(procCpuPrev);
  procCpuPrev = process.cpuUsage();
  // ffmpeg runs as child processes, so "CINX" CPU here is the Node part only; transcodes show up in the system line.
  const cores = os.cpus().length || 1;
  STATS.push({
    t: Date.now(),
    cpu: total ? Math.round((busy / total) * 1000) / 10 : 0,
    cpuApp: Math.round(((pc.user + pc.system) / 1000 / (STATS_EVERY * 1000) / cores) * 1000) / 10,
    mem: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 1000) / 10,
    memApp: process.memoryUsage().rss,
    local: Math.round((sentBytes.local - sentPrev.local) / STATS_EVERY),
    remote: Math.round((sentBytes.remote - sentPrev.remote) / STATS_EVERY),
    playing: playing.size,
  });
  sentPrev = { ...sentBytes };
  if (STATS.length > 360) STATS.shift();
}, STATS_EVERY * 1000).unref();

function statsView() {
  const day = 86400000;
  const startOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const today = startOf(Date.now());
  const days = (n) => Array.from({ length: n }, (_, i) => today - (n - 1 - i) * day);
  // Plays per day (30 days), split into movies and episodes.
  const plays = days(30).map((d) => ({ day: d, movie: 0, episode: 0, audiobook: 0 }));
  // Who watched per day (7 days).
  const usersByDay = days(7).map((d) => ({ day: d, users: new Set() }));
  const popular = { movie: new Map(), series: new Map() };
  const watchTime = new Map();
  for (const h of HISTORY) {
    const d = startOf(h.ended || h.started);
    const p = plays.find((x) => x.day === d);
    if (p && p[h.kind] != null) p[h.kind]++;
    const u = usersByDay.find((x) => x.day === d);
    if (u && h.user) u.users.add(h.user);
    if (Date.now() - (h.ended || 0) < 30 * day && (h.kind === 'movie' || h.kind === 'episode')) {
      const isMovie = h.kind === 'movie';
      const k = isMovie ? `m${h.id}` : `s${(h.seriesId || titles.get(`episode:${h.id}`)?.seriesId) || h.title}`;
      const map = isMovie ? popular.movie : popular.series;
      const cur = map.get(k) || { title: h.title, id: isMovie ? h.id : (h.seriesId || titles.get(`episode:${h.id}`)?.seriesId) || null, kind: isMovie ? 'movie' : 'series', plays: 0, users: new Set() };
      cur.plays++;
      if (h.user) cur.users.add(h.user);
      map.set(k, cur);
      if (h.user) watchTime.set(h.user, (watchTime.get(h.user) || 0) + Math.max(0, ((h.ended || 0) - (h.started || 0)) / 1000));
    }
  }
  const top = (m) => [...m.values()].sort((a, b) => b.plays - a.plays).slice(0, 6).map((x) => ({ ...x, users: x.users.size }));
  return {
    every: STATS_EVERY,
    samples: STATS,
    cores: os.cpus().length,
    memTotal: os.totalmem(),
    plays,
    activeUsers: usersByDay.map((x) => ({ day: x.day, count: x.users.size, users: [...x.users] })),
    popular: { movies: top(popular.movie), series: top(popular.series) },
    watchTime: [...watchTime.entries()].map(([user, secs]) => ({ user, secs: Math.round(secs) })).sort((a, b) => b.secs - a.secs),
  };
}

server.listen(BOOT.port, async () => {
  // Empty the work dir but keep the dir itself: in Docker it is often a tmpfs mount point that cannot be removed.
  fs.mkdirSync(BOOT.workDir, { recursive: true });
  for (const name of fs.readdirSync(BOOT.workDir)) {
    try { fs.rmSync(path.join(BOOT.workDir, name), { recursive: true, force: true }); } catch (e) { log(`Aufräumen: ${e.message}`); }
  }
  log(`CINX-Server ${VERSION} auf Port ${BOOT.port}`);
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
