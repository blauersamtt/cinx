'use strict';
// Setup page for the Heimkino server. Talks only to this server.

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
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}

const SERVICES = [
  { kind: 'radarr', name: 'Radarr', what: 'Filme', port: 7878, hint: 'Radarr → Settings → General → API Key' },
  { kind: 'sonarr', name: 'Sonarr', what: 'Serien', port: 8989, hint: 'Sonarr → Settings → General → API Key' },
  { kind: 'sab', name: 'SABnzbd', what: 'Downloads', port: 8080, hint: 'SABnzbd → Config → General → API Key' },
];

let settings = null;

async function start() {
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

async function loadMain() {
  settings = await api('/admin/api/settings');
  show('main');
  $('version').textContent = settings.version;
  $('serverAddr').textContent = location.origin;
  $('mediaDirs').textContent = settings.mediaDirs.join(', ');
  renderServices();
  $('pathMap').value = settings.pathMap.map(([a, b]) => `${a} = ${b}`).join('\n');
  $('pathMap').disabled = settings.locked.includes('pathMap');
  show('pathMapLock', settings.locked.includes('pathMap'));
  renderAutoMap();
  $('hwaccel').value = settings.hwaccel;
  $('hwaccel').disabled = settings.locked.includes('hwaccel');
  $('maxHeight').value = String(settings.maxHeight);
  $('maxHeight').disabled = settings.locked.includes('maxHeight');
  $('hwDetail').textContent = settings.hw.detail;
  if (settings.radarrUrl || settings.sonarrUrl) checkPaths();
}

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
    box.append(el('div', { style: 'margin-top:14px' },
      el('b', {}, `${svc.name} `), el('span', { class: 'muted' }, `· ${svc.what}`),
      el('div', { class: 'row' },
        el('div', { class: 'grow' }, el('label', { for: url.id }, 'Adresse'), url),
        el('div', { class: 'grow' }, el('label', { for: key.id }, svc.hint), key),
        test),
      (urlLocked || keyLocked) ? el('div', { class: 'lock' }, 'Teilweise per Umgebungsvariable festgelegt') : null,
      status));
  }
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

$('hwRetest').addEventListener('click', async () => {
  $('hwDetail').textContent = 'Prüfe …';
  const hw = await api('/admin/api/hw', { method: 'POST' });
  $('hwDetail').textContent = hw.detail;
});

$('save').addEventListener('click', async () => {
  const body = {
    pathMap: $('pathMap').value.split('\n').map((l) => l.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]),
    hwaccel: $('hwaccel').value,
    maxHeight: Number($('maxHeight').value),
  };
  for (const svc of SERVICES) {
    body[`${svc.kind}Url`] = $(`${svc.kind}Url`).value;
    const k = $(`${svc.kind}Key`).value;
    if (k) body[`${svc.kind}Key`] = k;
  }
  const msg = $('saveMsg');
  msg.className = 'status muted'; msg.textContent = 'Speichere …';
  try {
    settings = await api('/admin/api/settings', { method: 'POST', body });
    renderServices();
    $('hwDetail').textContent = settings.hw.detail;
    msg.className = 'status good'; msg.textContent = 'Gespeichert';
    checkPaths();
  } catch (err) { msg.className = 'status bad'; msg.textContent = err.message; }
});

let pairTimer = null;
$('pairBtn').addEventListener('click', async () => {
  const r = await api('/admin/api/pair', { method: 'POST' });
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

$('showToken').addEventListener('click', async () => { $('tokenOut').textContent = (await api('/admin/api/token')).token; });
$('renewToken').addEventListener('click', async () => {
  if (!confirm('Token erneuern? Alle Apps und Browser müssen danach neu gekoppelt werden.')) return;
  try { $('tokenOut').textContent = (await api('/admin/api/token/renew', { method: 'POST' })).token; } catch (err) { alert(err.message); }
});

$('pwBtn').addEventListener('click', async () => {
  try {
    await api('/admin/api/password', { method: 'POST', body: { password: $('newPw').value } });
    $('pwMsg').className = 'status good'; $('pwMsg').textContent = 'Passwort geändert';
    $('newPw').value = '';
  } catch (err) { $('pwMsg').className = 'status bad'; $('pwMsg').textContent = err.message; }
});

start().catch((err) => { document.body.textContent = `Fehler: ${err.message}`; });
