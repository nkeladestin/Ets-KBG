'use strict';
/*
 * Mises à jour automatiques d'Ets KBG.
 *
 * Le site de mises à jour (hébergé sur Render) publie :
 *   <adresse>/latest.json  →  { "version": "2.6.0", "file": "Ets-KBG-Setup-2.6.0.exe",
 *                               "sha256": "…", "size": 23000000, "notes": "…", "date": "…" }
 *   <adresse>/<file>       →  l'installateur
 *
 * L'application vérifie au démarrage puis toutes les 30 minutes. Si une version
 * plus récente existe, l'installateur est téléchargé en arrière-plan et son
 * empreinte SHA-256 est contrôlée, puis il est installé AUTOMATIQUEMENT dès que
 * personne n'a utilisé Ets KBG depuis 2 minutes (pour ne pas couper une vente),
 * et au plus tard 30 minutes après. Les téléphones rechargent la page tout seuls.
 * L'installateur ferme Ets KBG, met à jour les fichiers (les données ne sont
 * pas touchées) et relance l'application.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { UserError, nowLocal } = require('../services/common');

const DEFAULT_URL = 'https://ets-kbg.onrender.com';
const CHECK_EVERY = 30 * 60e3;
const IDLE_BEFORE_INSTALL = 2 * 60e3;   // aucune activité depuis 2 min
const MAX_WAIT_INSTALL = 30 * 60e3;     // installation forcée au bout de 30 min

/** Compare deux versions « 2.10.1 » ; renvoie >0 si a est plus récente. */
function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

function get(url, { json = false, dest = null, timeout = 90000, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': 'EtsKBG-updater', 'Cache-Control': 'no-cache' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), { json, dest, timeout, redirects: redirects - 1 }));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`le site de mises à jour a répondu ${res.statusCode}`)); }
      if (dest) {
        const tmp = dest + '.part';
        const out = fs.createWriteStream(tmp);
        const hash = crypto.createHash('sha256');
        res.on('data', (c) => hash.update(c));
        res.pipe(out);
        out.on('finish', () => out.close(() => resolve({ tmp, sha256: hash.digest('hex'), size: fs.statSync(tmp).size })));
        out.on('error', reject);
        return undefined;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (!json) return resolve(body);
        try { return resolve(JSON.parse(body)); } catch (_) { return reject(new Error('réponse du site de mises à jour illisible')); }
      });
      return undefined;
    });
    // Render (offre gratuite) peut mettre jusqu'à une minute à se réveiller
    req.setTimeout(timeout, () => req.destroy(new Error('le site de mises à jour ne répond pas')));
    req.on('error', reject);
  });
}

function createUpdater({ dataDir, currentVersion, log = () => {}, onExit = () => process.exit(0), fetchFn = get, spawnFn = spawn, platform = process.platform, lastActivity = () => 0, now = () => Date.now() }) {
  const dir = path.join(dataDir, 'mises-a-jour');
  const configFile = path.join(dataDir, 'mises-a-jour.json');
  let config = { url: process.env.KBG_UPDATE_URL || DEFAULT_URL, auto_install: true, enabled: true };
  try { config = { ...config, ...JSON.parse(fs.readFileSync(configFile, 'utf8')) }; } catch (_) { /* défaut */ }
  // Depuis la 2.7.0, l'installation automatique est toujours active (demande de la boutique).
  if (!config.schema || config.schema < 2) { config.auto_install = true; config.enabled = true; config.schema = 2; }
  const st = {
    status: 'a_jour', latest: null, notes: '', checked_at: null, error: null, ready_file: null, running: false,
  };
  let timer = null;
  let pendingSince = null;
  let installTimer = null;
  let installing = false;

  const saveConfig = () => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(configFile, JSON.stringify(config, null, 1)); };
  const base = () => String(config.url || '').replace(/\/+$/, '');

  function readyInstaller() {
    // Installateur déjà téléchargé et vérifié pour une version plus récente ?
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'pret.json'), 'utf8'));
      const file = path.join(dir, meta.file);
      if (compareVersions(meta.version, currentVersion) > 0 && fs.existsSync(file)) return { ...meta, path: file };
    } catch (_) { /* aucun */ }
    return null;
  }

  async function check({ download = true } = {}) {
    if (!config.enabled || !base()) return info();
    if (st.running) return info();
    st.running = true;
    st.error = null;
    try {
      const m = await fetchFn(`${base()}/latest.json?t=${Date.now()}`, { json: true });
      if (!m || !m.version || !m.file || !/^[a-f0-9]{64}$/i.test(String(m.sha256 || ''))) throw new Error('fichier latest.json incomplet');
      if (!/^[\w.-]+\.exe$/i.test(m.file)) throw new Error('nom d’installateur invalide');
      st.latest = m.version;
      st.notes = String(m.notes || '').slice(0, 2000);
      st.checked_at = nowLocal();
      if (compareVersions(m.version, currentVersion) <= 0) {
        st.status = 'a_jour';
        return info();
      }
      const ready = readyInstaller();
      if (ready && ready.version === m.version) { st.status = 'prete'; st.ready_file = ready.path; return info(); }
      st.status = 'disponible';
      if (download) {
        st.status = 'telechargement';
        fs.mkdirSync(dir, { recursive: true });
        const dest = path.join(dir, m.file);
        const r = await fetchFn(`${base()}/${encodeURIComponent(m.file)}`, { dest, timeout: 600000 });
        if (r.sha256.toLowerCase() !== String(m.sha256).toLowerCase()) {
          fs.unlinkSync(r.tmp);
          throw new Error('installateur téléchargé corrompu (empreinte SHA-256 différente) : mise à jour refusée');
        }
        fs.renameSync(r.tmp, dest);
        fs.writeFileSync(path.join(dir, 'pret.json'), JSON.stringify({ version: m.version, file: m.file, sha256: m.sha256, notes: st.notes }));
        st.status = 'prete';
        st.ready_file = dest;
        log(`Mise à jour ${m.version} téléchargée et vérifiée.`);
      }
      if (st.status === 'prete') scheduleAutoInstall();
    } catch (err) {
      st.status = 'erreur';
      const m = String(err.message || err);
      st.error = /ENOTFOUND|EAI_AGAIN|répondu 404/.test(m)
        ? 'Site de mises à jour introuvable : il n’est pas encore en ligne sur Render, ou l’adresse est différente (Réglages).'
        : /ECONNREFUSED|ETIMEDOUT|ne répond pas|ECONNRESET/.test(m) ? 'Pas de connexion au site de mises à jour (Internet ?). Nouvel essai plus tard.' : m;
      log('Mises à jour : ' + err.message);
    } finally {
      st.running = false;
    }
    return info();
  }

  /** Installation automatique dès que la caisse est inactive (ou au bout de 30 min). */
  function scheduleAutoInstall() {
    if (!config.auto_install || platform !== 'win32' || installTimer || installing) return;
    pendingSince = pendingSince || now();
    installTimer = setInterval(tryAutoInstall, 15000);
    if (installTimer.unref) installTimer.unref();
  }

  /** Installe si la caisse est libre depuis 2 min, ou si l'attente dépasse 30 min. Renvoie true si lancé. */
  function tryAutoInstall() {
    if (!config.auto_install || platform !== 'win32' || installing) return false;
    if (!readyInstaller()) { if (installTimer) clearInterval(installTimer); installTimer = null; return false; }
    pendingSince = pendingSince || now();
    const idle = now() - (lastActivity() || 0) >= IDLE_BEFORE_INSTALL;
    const tooLong = now() - pendingSince >= MAX_WAIT_INSTALL;
    if (!idle && !tooLong) return false;
    if (installTimer) clearInterval(installTimer);
    installTimer = null;
    try { install(); return true; } catch (e) { log('Mises à jour : ' + e.message); return false; }
  }

  /** Lance l'installateur en mode silencieux ; il ferme puis relance Ets KBG. */
  function install() {
    if (installing) return { installing: true };
    const ready = readyInstaller();
    if (!ready) throw new UserError('Aucune mise à jour prête à installer.');
    if (platform !== 'win32') throw new UserError('L’installation automatique fonctionne sur l’ordinateur Windows de la boutique.');
    // Lancé via « cmd /c start » : l'installateur ne fait pas partie des processus
    // d'Ets KBG, qu'il doit fermer avant de remplacer les fichiers.
    const child = spawnFn('cmd.exe', ['/c', 'start', '""', ready.path, '/S'], { detached: true, stdio: 'ignore', windowsHide: true });
    if (child && child.unref) child.unref();
    installing = true;
    log(`Installation de la version ${ready.version}…`);
    setTimeout(onExit, 1500);
    return { installing: ready.version };
  }

  /** Au démarrage : installe la mise à jour prête si l'option est active. */
  function installPendingAtStartup() {
    const ready = readyInstaller();
    if (ready && config.auto_install && platform === 'win32') {
      log(`Installation automatique de la version ${ready.version} au démarrage.`);
      install();
      return true;
    }
    return false;
  }

  function configure(input = {}) {
    const url = String(input.url || '').trim().replace(/\/+$/, '');
    if (url && !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(url)) throw new UserError('Adresse du site de mises à jour invalide (ex. https://ets-kbg.onrender.com).');
    config = { url: url || DEFAULT_URL, auto_install: input.auto_install !== false, enabled: input.enabled !== false, schema: 2 };
    saveConfig();
    return info();
  }

  function info() {
    const ready = readyInstaller();
    return {
      current: currentVersion, latest: st.latest, notes: ready ? ready.notes || st.notes : st.notes,
      status: ready ? 'prete' : st.status, ready_version: ready ? ready.version : null,
      checked_at: st.checked_at, error: st.error, url: config.url, auto_install: !!config.auto_install, enabled: !!config.enabled,
      installing, auto_install_in: ready && config.auto_install && platform === 'win32' ? 'des que la caisse est libre' : null,
    };
  }

  function start() {
    const t = setTimeout(() => check().catch(() => {}), 15000);
    if (t.unref) t.unref();
    timer = setInterval(() => check().catch(() => {}), CHECK_EVERY);
    if (readyInstaller()) scheduleAutoInstall();
    if (timer.unref) timer.unref();
  }

  return { check, install, installPendingAtStartup, tryAutoInstall, configure, info, start, compareVersions };
}

module.exports = { createUpdater, compareVersions, DEFAULT_URL };
