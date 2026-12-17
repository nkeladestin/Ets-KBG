'use strict';
/*
 * Ets KBG – gestion de la boutique de vivres
 * Serveur Node.js (modèle DNK HOLDINGS) : l'application s'ouvre dans le
 * navigateur, sur ce PC (http://localhost:3860) ou sur un téléphone /
 * une tablette connecté(e) au même Wi-Fi.
 *
 * Données : Documents\Ets KBG (fichier local, copie de travail)
 *           + copie dans le cloud MongoDB Atlas si elle est activée.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { exec, execSync } = require('child_process');
const { createState } = require('./src/state');
const { buildHandlers } = require('./src/api');
const { withActor } = require('./src/services/common');
const { createCloud } = require('./src/cloud/cloud');
const { createTunnel } = require('./src/mobile/tunnel');
const { createRelay } = require('./src/mobile/relay');
const { createUpdater } = require('./src/update/updater');
const backup = require('./src/services/backup');
const { UserError } = require('./src/services/common');

const APP_VERSION = '3.0.3';

// ------------------------------------------------------------------ fichier .env (facultatif)
// MONGODB_URI=mongodb+srv://...   MONGODB_DB=ets_kbg   PORT=3860
(function loadDotEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
})();
const PORT = Number(process.env.PORT) || 3860;
// « cloud » = serveur en ligne (Render) : source unique des données, stockées dans Atlas.
// « pc »    = ancien fonctionnement sur l'ordinateur de la boutique (jusqu'à la bascule).
const MODE = process.env.KBG_MODE === 'cloud' ? 'cloud' : 'pc';
const PUBLIC_URL = (process.env.RENDER_EXTERNAL_URL || process.env.KBG_PUBLIC_URL || 'https://ets-kbg.onrender.com').replace(/\/+$/, '');
const SITE_DIR = process.env.KBG_SITE_DIR ? path.resolve(process.env.KBG_SITE_DIR) : null;
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const SHARED = path.join(ROOT, 'src', 'shared');

// ------------------------------------------------------------------ dossier des données
function documentsDir() {
  if (process.platform === 'win32') {
    try {
      // Dossier « Documents » réel (il peut être déplacé dans OneDrive)
      const outp = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders" /v Personal',
        { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const m = outp.match(/Personal\s+REG_\w+\s+(.+)/);
      if (m) {
        const p = m[1].trim().replace(/%([^%]+)%/g, (_, k) => process.env[k] || process.env[k.toUpperCase()] || '');
        if (p && fs.existsSync(p)) return p;
      }
    } catch (_) { /* on prend le dossier par défaut */ }
  }
  return path.join(os.homedir(), 'Documents');
}
const DATA = process.env.KBG_DATA || (MODE === 'cloud' ? path.join(os.tmpdir(), 'ets-kbg') : path.join(documentsDir(), 'Ets KBG'));
fs.mkdirSync(DATA, { recursive: true });

// ------------------------------------------------------------------ journal
const LOG = path.join(DATA, 'serveur.log');
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, LOG + '.1');
    fs.appendFileSync(LOG, line);
  } catch (_) { /* rien */ }
  if (!process.env.KBG_QUIET) process.stdout.write(line);
}

// ------------------------------------------------------------------ données + cloud
const state = createState(DATA);
const cloud = createCloud(state, { log, debounceMs: MODE === 'cloud' ? 200 : undefined });
state.afterOpen = (s) => { s.db.onSave = () => cloud.onLocalChange(); };
try {
  state.open();
} catch (err) {
  log('ERREUR à l’ouverture des données : ' + err.message);
  console.error(`\nImpossible d'ouvrir les données (${state.paths.dbFile}) :\n${err.message}\n`);
  process.exit(1);
}
if (state.db.recoveredFromBackup) log('ATTENTION : fichier de données abîmé, reprise depuis la copie de secours (.bak).');

function dailyBackup() {
  try { backup.autoBackup(state.db, state.services.settings, state.paths.backupDir); } catch (e) { log('Sauvegarde automatique : ' + e.message); }
}
dailyBackup();
setInterval(dailyBackup, 3600e3).unref();
// Même cluster Atlas que la gestion de fonds : chaîne fournie par MONGODB_URI (.env),
// base séparée MONGODB_DB (par défaut « ets_kbg ») pour ne jamais mélanger les données.
// Connexion fournie par l'installateur (connexion-cloud.json dans le dossier de l'application)
(function cloudFromInstaller() {
  const f = path.join(ROOT, 'connexion-cloud.json');
  if (MODE === 'cloud' || process.env.MONGODB_URI || !fs.existsSync(f)) return;
  try {
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (c.uri) { process.env.MONGODB_URI = c.uri; if (c.db_name) process.env.MONGODB_DB = c.db_name; }
  } catch (e) { log('connexion-cloud.json illisible : ' + e.message); }
})();
if (MODE === 'pc' && process.env.MONGODB_URI && !cloud.getStatus().configured && !cloud.isHandedOver()) {
  cloud.configure({ uri: process.env.MONGODB_URI, db_name: process.env.MONGODB_DB || 'ets_kbg', enabled: process.env.KBG_CLOUD !== '0' })
    .then(() => log(`Cloud configuré depuis .env (base « ${process.env.MONGODB_DB || 'ets_kbg'} »).`))
    .catch((e) => {
      if (/contient déjà|autre application|invalide|Remplacez/.test(e.message)) return log('Cloud (.env) refusé : ' + e.message);
      // Pas d'Internet au démarrage : on enregistre quand même, l'envoi sera retenté
      // (la propriété de la base est revérifiée avant chaque envoi).
      log('Cloud (.env) : ' + e.message + ' — nouvel essai automatique plus tard.');
      return cloud.configure({ uri: process.env.MONGODB_URI, db_name: process.env.MONGODB_DB || 'ets_kbg', enabled: process.env.KBG_CLOUD !== '0' }, { verify: false });
    });
}
if (MODE === 'pc') {
  cloud.schedule(3000);
  setInterval(() => cloud.schedule(0), 5 * 60e3).unref(); // filet de sécurité
}

// ------------------------------------------------------------------ serveur en ligne (Render)
// Démarrage : tout est chargé depuis Atlas. Tant que le PC de la boutique n'a pas
// envoyé ses dernières données (« passation »), le serveur reste en lecture seule
// pour ne rien perdre ; ensuite il devient le seul à écrire dans Atlas.
const cloudServer = { state: MODE === 'cloud' ? 'demarrage' : 'pc', error: null, since: null, lastEtatAt: null };
async function cloudBoot() {
  if (!process.env.MONGODB_URI) {
    cloudServer.state = 'erreur';
    cloudServer.error = 'Variable MONGODB_URI absente : ajoutez la chaîne de connexion Atlas dans Render › Environment.';
    return log(cloudServer.error);
  }
  const dbName = process.env.MONGODB_DB || 'ets_kbg';
  try {
    if (!cloud.getStatus().configured) await cloud.configure({ uri: process.env.MONGODB_URI, db_name: dbName, enabled: false }, { verify: false });
    const etat = await cloud.readRemoteEtat();
    if (!etat) {
      // Base vide : nouvelle boutique, le serveur en ligne prend la main tout de suite
      await cloud.configure({ db_name: dbName, enabled: true }, { verify: false });
      await cloud.takeover('render');
      cloudServer.state = 'actif';
    } else if (etat.meta && etat.meta.cloud_owner === 'render') {
      await cloud.pullAll();
      await cloud.configure({ db_name: dbName, enabled: true }, { verify: false });
      cloudServer.state = 'actif';
    } else {
      await cloud.pullAll();
      cloudServer.lastEtatAt = etat.updated_at || null;
      cloudServer.state = 'attente';
      log('Serveur en ligne : en attente des dernières données du PC de la boutique (lecture seule).');
      const poll = setInterval(() => pollHandover(dbName).then((done) => { if (done) clearInterval(poll); }).catch((e) => log('Passation : ' + e.message)), Number(process.env.KBG_HANDOVER_POLL_MS) || 20000);
      poll.unref();
    }
    cloudServer.error = null;
    cloudServer.since = new Date().toISOString();
    log(`Serveur en ligne : ${cloudServer.state}.`);
  } catch (e) {
    cloudServer.state = 'erreur';
    cloudServer.error = e.message;
    log('Serveur en ligne : ' + e.message + ' — nouvel essai dans 30 s.');
    setTimeout(() => { cloudServer.state = 'demarrage'; cloudBoot(); }, 30000).unref();
  }
}
async function pollHandover(dbName, force = false) {
  if (cloudServer.state !== 'attente') return true;
  const etat = await cloud.readRemoteEtat();
  const ready = etat && etat.handover_ready && etat.handover_ready.install_id === etat.install_id;
  const ownedByServer = etat && etat.meta && etat.meta.cloud_owner === 'render';
  if (ready || ownedByServer || force) {
    await cloud.pullAll();
    await cloud.configure({ db_name: dbName, enabled: true }, { verify: false });
    if (!ownedByServer) await cloud.takeover('render');
    cloudServer.state = 'actif';
    cloudServer.since = new Date().toISOString();
    log(force ? 'Serveur en ligne : prise en main forcée par l’administrateur.' : 'Serveur en ligne : passation reçue du PC, le serveur est maintenant actif.');
    return true;
  }
  if (etat && etat.updated_at !== cloudServer.lastEtatAt) {
    await cloud.pullAll(); // le PC vend encore : on garde une vue à jour
    cloudServer.lastEtatAt = etat.updated_at;
  }
  return false;
}

// ------------------------------------------------------------------ PC de la boutique : bascule vers le serveur en ligne
const pcClient = { active: MODE === 'pc' && cloud.isHandedOver(), checking: false, lastError: null };
function getJson(target, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const req = require(target.startsWith('http:') ? 'http' : 'https').get(target, { headers: { 'User-Agent': 'EtsKBG' } }, (res) => {
      let t = '';
      res.on('data', (c) => { t += c; });
      res.on('end', () => { try { resolve(JSON.parse(t)); } catch (_) { reject(new Error('réponse invalide (code ' + res.statusCode + ')')); } });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('délai dépassé')));
    req.on('error', reject);
  });
}
async function tryHandOver() {
  if (MODE !== 'pc' || pcClient.active || pcClient.checking) return;
  const st = cloud.getStatus();
  if (!st.configured || !st.enabled) return;
  pcClient.checking = true;
  try {
    const remote = await getJson(`${updater.info().url}/api/version`);
    if (!remote || remote.mode !== 'cloud' || !['attente', 'actif'].includes(remote.cloud_state)) return;
    try {
      await cloud.handOver();
    } catch (e) {
      // Le serveur en ligne a déjà pris la main (forcée) : on bascule quand même, le fichier local reste sur le PC
      if (!/autre installation/.test(e.message)) throw e;
      log('Bascule : le serveur en ligne avait déjà pris la main ; les données locales restent dans ' + DATA);
      await cloud.configure({ enabled: false }, { verify: false });
      cloud.markHandedOver();
    }
    pcClient.active = true;
    tunnel.stop();
    log('Bascule terminée : Ets KBG s’ouvre maintenant depuis ' + updater.info().url);
  } catch (e) {
    pcClient.lastError = e.message;
  } finally { pcClient.checking = false; }
}

function lanUrls() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${PORT}`);
}
function openFolder(dir) {
  if (process.platform === 'win32') exec(`explorer "${dir}"`);
  return { ok: true };
}

const tunnel = MODE === 'cloud'
  ? { info: () => ({ status: 'arret', url: null, error: null, since: null, auto: false, available: false }), start: async () => { throw new UserError('Inutile : Ets KBG est déjà en ligne.'); }, stop: () => ({}), setAuto: () => ({}), autoStart: async () => ({}) }
  : createTunnel({ dataDir: DATA, port: PORT, log, binary: process.env.KBG_CLOUDFLARED || null });
let lastActivity = 0; // dernière action d'un utilisateur (vente, saisie…) : la mise à jour attend un moment calme
const updater = createUpdater({
  dataDir: DATA, currentVersion: APP_VERSION, log, lastActivity: () => lastActivity,
  onExit: () => { cloud.syncNow().catch(() => {}).finally(() => process.exit(0)); },
});
const relay = MODE === 'cloud'
  ? { info: () => ({ permanent_url: PUBLIC_URL, ready: true, linked: true, cloud: true }), tick: async () => relay.info(), start: () => {} }
  : createRelay({ getSeed: () => cloud.relaySeed(), getTunnelUrl: () => tunnel.info().url, getBaseUrl: () => updater.info().url, log });
const handlers = buildHandlers(state, {
  cloud, tunnel, updater, relay, version: APP_VERSION, mode: MODE,
  lanUrls: MODE === 'cloud' ? () => [] : lanUrls,
  openFolder: MODE === 'cloud' ? () => { throw new UserError('Non disponible sur le serveur en ligne : utilisez « Télécharger ».'); } : openFolder,
  cloudServer, takeover: () => pollHandover(process.env.MONGODB_DB || 'ets_kbg', true).then(() => ({ ok: true, state: cloudServer.state })),
});

// ------------------------------------------------------------------ sessions
// Jeton signé (HMAC) dans un cookie : rien n'est perdu quand le serveur redémarre,
// ce qui permet aux appareils hors ligne de renvoyer leurs opérations plus tard.
// Changer de mot de passe invalide les anciens jetons.
const failures = new Map();
const SESSION_TTL = 30 * 86400e3;
const SESSION_SECRET = (() => {
  if (MODE === 'cloud' && process.env.MONGODB_URI) return crypto.createHash('sha256').update('ets-kbg-session|' + process.env.MONGODB_URI).digest();
  const f = path.join(DATA, 'session-secret.key');
  try { const k = fs.readFileSync(f); if (k.length === 32) return k; } catch (_) { /* nouveau */ }
  const k = crypto.randomBytes(32);
  try { fs.writeFileSync(f, k); } catch (_) { /* en mémoire seulement */ }
  return k;
})();
const b64u = (b) => Buffer.from(b).toString('base64url');
function makeToken(u) {
  const body = b64u(JSON.stringify({ u: u.id, e: Date.now() + SESSION_TTL, v: String(u.hash || '').slice(0, 16) }));
  return body + '.' + b64u(crypto.createHmac('sha256', SESSION_SECRET).update(body).digest());
}
function readToken(t) {
  const [body, sig] = String(t || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try { const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); return o.e > Date.now() ? o : null; } catch (_) { return null; }
}
function sessionCookie(req, u) {
  return `kbg_sid=${makeToken(u)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}${viaHttps(req) ? '; Secure' : ''}`;
}
const MUST_CHANGE_ALLOWED = new Set(['me:password', 'app:info', 'settings:get']);

/** Adresse du client ; derrière le lien Internet (cloudflared local), celle transmise par Cloudflare. */
function clientIp(req) {
  const a = req.socket.remoteAddress || '';
  if (MODE === 'cloud' && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  if ((a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') && req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip']);
  return a;
}
const viaHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-connecting-ip'];

function getCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
function currentUser(req) {
  const tok = readToken(getCookie(req, 'kbg_sid'));
  if (!tok) return null;
  const u = state.services.users.byId(tok.u);
  if (!u || !u.active || String(u.hash || '').slice(0, 16) !== tok.v) return null;
  return u;
}

// ------------------------------------------------------------------ HTTP
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};
function send(res, code, obj, headers) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...(headers || {}) });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = 120 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new UserError('Données trop volumineuses.'), { status: 413 })); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (_) { reject(new UserError('Requête invalide.')); }
    });
    req.on('error', reject);
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
function serveFile(res, file) {
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  fs.createReadStream(file).pipe(res);
}
function serveStatic(req, res, urlPath) {
  if (urlPath === '/shared/units.js') return serveFile(res, path.join(SHARED, 'units.js'));
  if (urlPath === '/sw.js') {
    const js = fs.readFileSync(path.join(PUB, 'sw.js'), 'utf8').replace('__VERSION__', APP_VERSION);
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/', ...SECURITY_HEADERS });
    return res.end(js);
  }
  let f = path.normalize(path.join(PUB, urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath)));
  if (!f.startsWith(PUB + path.sep) && f !== PUB) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
  return serveFile(res, f);
}

const READ_ONLY_RE = /:(list|get|info|status|summary|topProducts|stockValuation|export|categories|units|movements|remoteSummary|qr|test|inspect)$/;

/** Fichiers des mises à jour (installateur, latest.json) servis par le serveur en ligne. */
function serveSite(req, res, p) {
  if (!SITE_DIR) return false;
  let rel = null;
  if (p === '/latest.json' || /^\/Ets-KBG-Setup-[\d.]+\.exe$/.test(p) || p === '/page.js') rel = p.slice(1);
  else if (p === '/telecharger' || p === '/telecharger/') rel = 'index.html';
  if (!rel) return false;
  const f = path.join(SITE_DIR, rel);
  if (!fs.existsSync(f)) return false;
  const type = rel.endsWith('.json') ? 'application/json; charset=utf-8' : rel.endsWith('.exe') ? 'application/octet-stream'
    : rel.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8';
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(f).pipe(res);
  return true;
}

/** PC après la bascule : relaie une requête /api/… vers le serveur en ligne. */
function proxyToCloud(req, res, url) {
  const base = new URL(updater.info().url);
  const mod = require(base.protocol === 'http:' ? 'http' : 'https');
  const headers = {};
  for (const h of ['content-type', 'cookie', 'accept', 'x-kbg']) if (req.headers[h]) headers[h] = req.headers[h];
  if (req.headers['content-length']) headers['content-length'] = req.headers['content-length'];
  headers['user-agent'] = 'EtsKBG-PC/' + APP_VERSION;
  let done = false;
  const offline = () => {
    if (done) return;
    done = true;
    // 502 sans message : l'interface passe en mode « hors ligne » (file d'attente)
    if (!res.headersSent) send(res, 502, { offline: true });
    else res.destroy();
  };
  const up = mod.request({
    protocol: base.protocol, hostname: base.hostname, port: base.port || undefined,
    method: req.method, path: url.pathname + url.search, headers, timeout: Number(process.env.KBG_PROXY_TIMEOUT_MS) || 25000,
  }, (r) => {
    if (done) return r.resume();
    done = true;
    const out = { 'Cache-Control': 'no-store' };
    if (r.headers['content-type']) out['Content-Type'] = r.headers['content-type'];
    if (r.headers['set-cookie']) {
      // Cookie du serveur en ligne → cookie de ce PC (http://localhost)
      out['Set-Cookie'] = [].concat(r.headers['set-cookie']).map((c) => c.replace(/;\s*Secure/ig, '').replace(/;\s*Domain=[^;]*/ig, ''));
    }
    res.writeHead(r.statusCode || 502, out);
    r.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('délai dépassé')));
  up.on('error', offline);
  req.pipe(up);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // PC de la boutique après la bascule : l'application s'ouvre depuis ce PC (même sans
  // Internet) et les données passent par le serveur en ligne. Sans Internet, les ventes
  // restent sur le PC (file d'attente) et partent dès que la connexion revient.
  if (pcClient.active) {
    if (p === '/api/version') return send(res, 200, { app: 'Ets KBG', version: APP_VERSION, mode: 'pc-client' });
    if (p.startsWith('/api/')) return proxyToCloud(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, p);
  }

  if (!p.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (MODE === 'cloud' && ['/boutique', '/caisse', '/app', '/mobile'].includes(p.replace(/\/+$/, ''))) {
      res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (MODE === 'cloud' && serveSite(req, res, p)) return undefined;
    return serveStatic(req, res, p);
  }

  // Protection CSRF : les requêtes qui modifient doivent venir de notre page (en-tête personnalisé)
  if (req.method === 'POST' && req.headers['x-kbg'] !== '1') return send(res, 403, { error: 'Requête refusée.' });

  if (req.method === 'GET' && p === '/api/version') return send(res, 200, { app: 'Ets KBG', version: APP_VERSION, mode: MODE, cloud_state: cloudServer.state });

  // Serveur en ligne qui démarre (chargement depuis Atlas) : les appareils réessaient seuls
  if (MODE === 'cloud' && (cloudServer.state === 'demarrage' || cloudServer.state === 'erreur')) {
    return send(res, 503, { error: cloudServer.state === 'erreur' ? 'Serveur en ligne indisponible : ' + cloudServer.error : 'Le serveur démarre, réessayez dans quelques secondes.', starting: true });
  }

  if (req.method === 'GET' && p === '/api/session') {
    const u = currentUser(req);
    // Session prolongée à chaque ouverture de l'application
    return send(res, 200, u ? { user: state.services.users.out(u), permissions: state.services.users.permissions(u), mode: MODE, cloud_state: cloudServer.state }
      : { user: null, mode: MODE, cloud_state: cloudServer.state }, u ? { 'Set-Cookie': sessionCookie(req, u) } : undefined);
  }

  if (req.method === 'POST' && p === '/api/login') {
    const body = await readBody(req, 64 * 1024);
    const key = clientIp(req) + '|' + String(body.username || '').toLowerCase();
    const f = failures.get(key) || { n: 0, until: 0 };
    if (f.until > Date.now()) return send(res, 429, { error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    const u = state.services.users.authenticate(body.username, body.password || '');
    if (!u) {
      f.n++;
      if (f.n >= 5) { f.until = Date.now() + 5 * 60e3; f.n = 0; }
      failures.set(key, f);
      return send(res, 401, { error: 'Identifiant ou mot de passe incorrect.' });
    }
    failures.delete(key);
    return send(res, 200, { ok: true, user: state.services.users.out(u) }, { 'Set-Cookie': sessionCookie(req, u) });
  }

  const user = currentUser(req);
  if (!user) return send(res, 401, { error: 'Session expirée : reconnectez-vous.', login: true });

  if (req.method === 'POST' && p === '/api/logout') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'kbg_sid=; Max-Age=0; Path=/' });
  }

  // Téléchargement d'une sauvegarde (vers une clé USB, etc.)
  const dl = p.match(/^\/api\/sauvegardes\/([\w.-]+\.json)$/);
  if (req.method === 'GET' && dl) {
    if (!state.services.users.can(user, 'sauvegardes.gerer')) return send(res, 403, { error: 'Accès refusé.' });
    const file = path.join(state.paths.backupDir, dl[1]);
    if (!fs.existsSync(file)) return send(res, 404, { error: 'Sauvegarde introuvable.' });
    res.writeHead(200, {
      'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="ets-kbg-${dl[1]}"`, 'Cache-Control': 'no-store', ...SECURITY_HEADERS,
    });
    return fs.createReadStream(file).pipe(res);
  }

  const call = p.match(/^\/api\/call\/([a-zA-Z]+:[a-zA-Z]+)$/);
  if (req.method === 'POST' && call) {
    const entry = Object.prototype.hasOwnProperty.call(handlers, call[1]) ? handlers[call[1]] : null;
    if (!entry) return send(res, 404, { error: 'Action inconnue.' });
    const [perm, fn] = entry;
    if (user.must_change && !MUST_CHANGE_ALLOWED.has(call[1])) return send(res, 403, { error: 'Changez d’abord votre mot de passe.', must_change: true });
    if (perm && !state.services.users.can(user, perm)) return send(res, 403, { error: 'Vous n’avez pas l’autorisation de faire cette opération.' });
    const writes = !READ_ONLY_RE.test(call[1]) && call[1] !== 'cloud:takeover';
    if (MODE === 'cloud' && cloudServer.state === 'attente' && writes) {
      return send(res, 503, { error: 'Bascule en cours : le PC de la boutique n’a pas encore envoyé ses dernières ventes. Les données sont visibles mais pas encore modifiables. (Administrateur : Paramètres › Stockage cloud pour terminer la bascule.)', bascule: true });
    }
    // Les interrogations automatiques (état du cloud, des mises à jour…) ne comptent pas comme activité
    if (!/:(status|info|get)$/.test(call[1])) lastActivity = Date.now();
    const body = await readBody(req);
    const data = await withActor(user, () => fn(body && body.payload !== undefined ? body.payload : null, user));
    // En ligne : on ne confirme qu'une fois l'opération écrite dans Atlas (rien ne se perd si Render redémarre)
    if (MODE === 'cloud' && writes && cloudServer.state === 'actif') await cloud.flush(8000);
    // Nouveau mot de passe : les anciennes sessions tombent, celle-ci est renouvelée
    const renewed = call[1] === 'me:password' ? state.services.users.byId(user.id) : null;
    return send(res, 200, { ok: true, data: data === undefined ? null : data }, renewed ? { 'Set-Cookie': sessionCookie(req, renewed) } : undefined);
  }

  return send(res, 404, { error: 'Introuvable.' });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (err && err.userFacing) return send(res, err.status || 400, { error: err.message });
    log(`ERREUR ${req.method} ${req.url} : ${err && err.stack ? err.stack : err}`);
    return send(res, 500, { error: 'Une erreur inattendue est survenue : ' + (err && err.message ? err.message : err) });
  });
});

function openBrowser() {
  const u = `http://localhost:${PORT}`;
  const cmd = process.platform === 'win32' ? `start "" "${u}"` : process.platform === 'darwin' ? `open ${u}` : `xdg-open ${u}`;
  exec(cmd);
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    // Déjà lancée : on ouvre simplement le navigateur
    console.log(`Ets KBG est déjà en marche sur le port ${PORT}.`);
    if (process.argv.includes('--open')) openBrowser();
    setTimeout(() => process.exit(0), 500);
  } else {
    log('ERREUR serveur : ' + err.message);
    process.exit(1);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  if (MODE === 'cloud') {
    log(`Ets KBG ${APP_VERSION} — serveur en ligne sur le port ${PORT} (${PUBLIC_URL})`);
    cloudBoot();
    return;
  }
  log(`Ets KBG ${APP_VERSION} en marche : http://localhost:${PORT}  — données : ${DATA}`);
  if (pcClient.active) log('Ce PC utilise le serveur en ligne : ' + updater.info().url);
  else {
    setTimeout(() => tryHandOver(), Number(process.env.KBG_HANDOVER_FIRST_MS) || 20000).unref();
    setInterval(() => tryHandOver(), Number(process.env.KBG_HANDOVER_EVERY_MS) || 2 * 60e3).unref();
  }
  const lan = lanUrls();
  if (lan.length) log('Depuis un téléphone (même Wi-Fi) : ' + lan.join('  '));
  if (process.argv.includes('--open')) openBrowser();
  if (!pcClient.active) { tunnel.autoStart().catch(() => {}); relay.start(); }
  // Mise à jour prête et installation automatique activée : on l'installe (l'application redémarre seule)
  setTimeout(() => { try { if (!updater.installPendingAtStartup()) updater.start(); } catch (e) { log('Mises à jour : ' + e.message); updater.start(); } }, 4000);
});

async function shutdown() {
  tunnel.stop();
  try { if (MODE === 'pc' ? !pcClient.active : cloudServer.state === 'actif') await cloud.flush(20000); } catch (_) { /* rien */ }
  await cloud.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (err) => log('ERREUR non gérée : ' + (err && err.stack ? err.stack : err)));
process.on('unhandledRejection', (err) => log('ERREUR non gérée (promesse) : ' + (err && err.stack ? err.stack : err)));

module.exports = { server, state, cloud, tunnel, cloudServer, pcClient };
