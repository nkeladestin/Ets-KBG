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
const { createCloud } = require('./src/cloud/cloud');
const { createTunnel } = require('./src/mobile/tunnel');
const { createUpdater } = require('./src/update/updater');
const backup = require('./src/services/backup');
const { UserError } = require('./src/services/common');

const APP_VERSION = '2.8.1';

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
const DATA = process.env.KBG_DATA || path.join(documentsDir(), 'Ets KBG');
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
const cloud = createCloud(state, { log });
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
  if (process.env.MONGODB_URI || !fs.existsSync(f)) return;
  try {
    const c = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (c.uri) { process.env.MONGODB_URI = c.uri; if (c.db_name) process.env.MONGODB_DB = c.db_name; }
  } catch (e) { log('connexion-cloud.json illisible : ' + e.message); }
})();
if (process.env.MONGODB_URI && !cloud.getStatus().configured) {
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
cloud.schedule(3000);
setInterval(() => cloud.schedule(0), 5 * 60e3).unref(); // filet de sécurité

function lanUrls() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${PORT}`);
}
function openFolder(dir) {
  if (process.platform === 'win32') exec(`explorer "${dir}"`);
  return { ok: true };
}

const tunnel = createTunnel({ dataDir: DATA, port: PORT, log, binary: process.env.KBG_CLOUDFLARED || null });
let lastActivity = 0; // dernière action d'un utilisateur (vente, saisie…) : la mise à jour attend un moment calme
const updater = createUpdater({
  dataDir: DATA, currentVersion: APP_VERSION, log, lastActivity: () => lastActivity,
  onExit: () => { cloud.syncNow().catch(() => {}).finally(() => process.exit(0)); },
});
const handlers = buildHandlers(state, { cloud, tunnel, updater, lanUrls, openFolder, version: APP_VERSION });

// ------------------------------------------------------------------ sessions
const sessions = new Map();
const failures = new Map();
const SESSION_IDLE = 10 * 3600e3;
const MUST_CHANGE_ALLOWED = new Set(['me:password', 'app:info', 'settings:get']);

/** Adresse du client ; derrière le lien Internet (cloudflared local), celle transmise par Cloudflare. */
function clientIp(req) {
  const a = req.socket.remoteAddress || '';
  if ((a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1') && req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip']);
  return a;
}
const viaHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-connecting-ip'];

function getCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
function currentUser(req) {
  const t = getCookie(req, 'kbg_sid');
  if (!t) return null;
  const s = sessions.get(t);
  if (!s || s.exp < Date.now()) { sessions.delete(t); return null; }
  s.exp = Date.now() + SESSION_IDLE;
  const u = state.services.users.byId(s.userId);
  return u && u.active ? u : null;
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
  let f = path.normalize(path.join(PUB, urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath)));
  if (!f.startsWith(PUB + path.sep) && f !== PUB) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
  return serveFile(res, f);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (!p.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, p);
  }

  // Protection CSRF : les requêtes qui modifient doivent venir de notre page (en-tête personnalisé)
  if (req.method === 'POST' && req.headers['x-kbg'] !== '1') return send(res, 403, { error: 'Requête refusée.' });

  if (req.method === 'GET' && p === '/api/version') return send(res, 200, { app: 'Ets KBG', version: APP_VERSION });

  if (req.method === 'GET' && p === '/api/session') {
    const u = currentUser(req);
    return send(res, 200, u ? { user: state.services.users.out(u), permissions: state.services.users.permissions(u) } : { user: null });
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
    const t = crypto.randomBytes(32).toString('hex');
    sessions.set(t, { userId: u.id, exp: Date.now() + SESSION_IDLE });
    return send(res, 200, { ok: true, user: state.services.users.out(u) }, { 'Set-Cookie': `kbg_sid=${t}; HttpOnly; SameSite=Strict; Path=/${viaHttps(req) ? '; Secure' : ''}` });
  }

  const user = currentUser(req);
  if (!user) return send(res, 401, { error: 'Session expirée : reconnectez-vous.', login: true });

  if (req.method === 'POST' && p === '/api/logout') {
    sessions.delete(getCookie(req, 'kbg_sid'));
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
    // Les interrogations automatiques (état du cloud, des mises à jour…) ne comptent pas comme activité
    if (!/:(status|info|get)$/.test(call[1])) lastActivity = Date.now();
    const body = await readBody(req);
    const data = await fn(body && body.payload !== undefined ? body.payload : null, user);
    return send(res, 200, { ok: true, data: data === undefined ? null : data });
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
  log(`Ets KBG ${APP_VERSION} en marche : http://localhost:${PORT}  — données : ${DATA}`);
  const lan = lanUrls();
  if (lan.length) log('Depuis un téléphone (même Wi-Fi) : ' + lan.join('  '));
  if (process.argv.includes('--open')) openBrowser();
  tunnel.autoStart().catch(() => {});
  // Mise à jour prête et installation automatique activée : on l'installe (l'application redémarre seule)
  setTimeout(() => { try { if (!updater.installPendingAtStartup()) updater.start(); } catch (e) { log('Mises à jour : ' + e.message); updater.start(); } }, 4000);
});

async function shutdown() {
  tunnel.stop();
  try { await cloud.syncNow(); } catch (_) { /* rien */ }
  await cloud.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (err) => log('ERREUR non gérée : ' + (err && err.stack ? err.stack : err)));
process.on('unhandledRejection', (err) => log('ERREUR non gérée (promesse) : ' + (err && err.stack ? err.stack : err)));

module.exports = { server, state, cloud, tunnel };
