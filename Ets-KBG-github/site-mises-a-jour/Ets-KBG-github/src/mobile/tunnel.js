'use strict';
/*
 * Lien Internet pour ouvrir Ets KBG sur un téléphone, même hors du Wi-Fi
 * de la boutique (4G, autre ville…).
 *
 * Utilise un « tunnel rapide » Cloudflare (gratuit, sans compte) :
 * cloudflared.exe est téléchargé une seule fois depuis le dépôt officiel
 * de Cloudflare, puis donne une adresse https://xxxx.trycloudflare.com
 * qui mène à ce PC. L'adresse change à chaque redémarrage du lien.
 * Tout passe en HTTPS et l'accès reste protégé par identifiant + mot de passe.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');
const { nowLocal } = require('../services/common');

const DOWNLOAD_URL = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

function download(url, dest, redirects = 6) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'EtsKBG' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`téléchargement impossible (code ${res.statusCode})`)); }
      const tmp = dest + '.part';
      const out = fs.createWriteStream(tmp);
      res.pipe(out);
      out.on('finish', () => out.close(() => {
        const size = fs.statSync(tmp).size;
        if (size < 5 * 1024 * 1024) { fs.unlinkSync(tmp); return reject(new Error('fichier téléchargé incomplet')); }
        fs.renameSync(tmp, dest);
        resolve(dest);
      }));
      out.on('error', reject);
    });
    req.setTimeout(120000, () => req.destroy(new Error('délai dépassé')));
    req.on('error', reject);
  });
}

function createTunnel({ dataDir, port, log = () => {}, binary = null, spawnFn = spawn, downloadFn = download }) {
  const toolsDir = path.join(dataDir, 'outils');
  const configFile = path.join(dataDir, 'mobile-config.json');
  // Activé par défaut : le lien permanent (Render) a besoin du lien Internet.
  let config = { auto: true };
  try { config = { ...config, ...JSON.parse(fs.readFileSync(configFile, 'utf8')) }; } catch (_) { /* défaut */ }
  const st = { status: 'arret', url: null, error: null, since: null };
  let child = null;
  let stopping = false;
  let restartTimer = null;

  function exePath() {
    if (binary) return binary;
    if (process.platform !== 'win32') return 'cloudflared'; // Linux / macOS : installé à part
    return path.join(toolsDir, 'cloudflared.exe');
  }

  async function ensureBinary() {
    const exe = exePath();
    if (process.platform !== 'win32' || binary || fs.existsSync(exe)) return exe;
    fs.mkdirSync(toolsDir, { recursive: true });
    st.status = 'telechargement';
    log('Lien Internet : téléchargement de cloudflared (une seule fois)…');
    await downloadFn(DOWNLOAD_URL, exe);
    return exe;
  }

  async function start() {
    if (child) return info();
    stopping = false;
    st.error = null;
    try {
      const exe = await ensureBinary();
      st.status = 'demarrage';
      st.url = null;
      await new Promise((resolve, reject) => {
        const p = spawnFn(exe, ['tunnel', '--url', `http://localhost:${port}`, '--no-autoupdate'], { windowsHide: true });
        child = p;
        const timer = setTimeout(() => reject(new Error('le lien n’a pas répondu en 45 secondes (connexion Internet ?)')), 45000);
        const onData = (buf) => {
          const m = String(buf).match(URL_RE);
          if (m && !st.url) {
            clearTimeout(timer);
            st.url = m[0];
            st.status = 'actif';
            st.since = nowLocal();
            log('Lien Internet actif : ' + st.url);
            resolve();
          }
        };
        p.stdout.on('data', onData);
        p.stderr.on('data', onData);
        p.on('error', (err) => { clearTimeout(timer); child = null; reject(err); });
        p.on('exit', (code) => {
          clearTimeout(timer);
          child = null;
          const wasActive = st.status === 'actif';
          st.url = null;
          if (stopping) { st.status = 'arret'; return; }
          st.status = 'erreur';
          st.error = `le lien s’est arrêté (code ${code})`;
          reject(new Error(st.error));
          if (wasActive && config.auto) {
            // Coupure (Internet, veille…) : on relance automatiquement
            restartTimer = setTimeout(() => start().catch(() => {}), 30000);
            if (restartTimer.unref) restartTimer.unref();
          }
        });
      });
    } catch (err) {
      st.status = 'erreur';
      st.error = err.code === 'ENOENT' ? 'cloudflared est introuvable sur cet ordinateur' : err.message;
      if (child) { try { child.kill(); } catch (_) { /* rien */ } child = null; }
      log('Lien Internet : ' + st.error);
    }
    return info();
  }

  function stop() {
    stopping = true;
    if (restartTimer) clearTimeout(restartTimer);
    if (child) { try { child.kill(); } catch (_) { /* rien */ } }
    child = null;
    st.status = 'arret';
    st.url = null;
    return info();
  }

  function setAuto(auto) {
    config.auto = !!auto;
    fs.writeFileSync(configFile, JSON.stringify(config));
    return info();
  }

  function info() {
    return { status: st.status, url: st.url, error: st.error, since: st.since, auto: !!config.auto, available: process.platform === 'win32' || !!binary };
  }

  return { start, stop, setAuto, info, autoStart: () => (config.auto ? start() : Promise.resolve(info())) };
}

module.exports = { createTunnel, URL_RE };
