'use strict';
/*
 * Site Render d'Ets KBG (aucune dépendance) :
 *  - fichiers des mises à jour (latest.json, installateur, page de téléchargement) ;
 *  - LIEN PERMANENT pour les téléphones : /boutique redirige vers le lien Internet
 *    actuel du PC de la boutique (qui change à chaque démarrage).
 * Le PC envoie son adresse à POST /api/lien, signée en Ed25519. Seules les clés
 * PUBLIQUES ci-dessous sont acceptées : aucun secret n'est stocké ici.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 10000;
const TRUSTED_KEYS = ['HmucE/xlm81EQT2+oe6dgLXXXMub8DIxBamkpjUEpYM=', ...String(process.env.KBG_TRUSTED_KEYS || '').split(',').filter(Boolean)];
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const URL_RE = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;
const FRESH_MS = 15 * 60e3;   // le PC renvoie son lien toutes les 4 min
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.exe': 'application/octet-stream', '.png': 'image/png', '.ico': 'image/x-icon', '.css': 'text/css; charset=utf-8' };

let current = { url: null, at: 0, ts: 0 };

function verify({ url, ts, sig, key }) {
  if (typeof url !== 'string' || !URL_RE.test(url)) return 'adresse refusée';
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 10 * 60e3) return 'horloge du PC décalée';
  if (ts <= current.ts) return 'message déjà reçu';
  if (!TRUSTED_KEYS.includes(key)) return 'clé inconnue';
  try {
    const pub = crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(key, 'base64')]), format: 'der', type: 'spki' });
    if (!crypto.verify(null, Buffer.from(url + '|' + ts), pub, Buffer.from(String(sig), 'base64'))) return 'signature invalide';
  } catch (_) { return 'signature invalide'; }
  return null;
}

const page = (title, body, refresh) => '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + (refresh ? '<meta http-equiv="refresh" content="' + refresh + '">' : '')
  + '<title>' + title + '</title><style>body{margin:0;font-family:system-ui,Segoe UI,sans-serif;background:#13281f;color:#13281f;display:grid;place-items:center;min-height:100vh}'
  + '.c{background:#fff;border-radius:14px;padding:28px 24px;max-width:420px;margin:16px;text-align:center}h1{margin:0 0 8px}p{color:#555;line-height:1.5}</style></head>'
  + '<body><div class="c"><h1>Ets KBG</h1>' + body + '</div></body></html>';

function send(res, code, body, type, extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'POST' && p === '/api/lien') {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
    req.on('end', () => {
      let msg = null;
      try { msg = JSON.parse(raw); } catch (_) { /* invalide */ }
      const err = msg ? verify(msg) : 'message invalide';
      if (err) return send(res, 403, JSON.stringify({ ok: false, error: err }), TYPES['.json']);
      if (msg.url !== current.url) console.log('Lien de la boutique :', msg.url);
      current = { url: msg.url, at: Date.now(), ts: msg.ts };
      return send(res, 200, JSON.stringify({ ok: true }), TYPES['.json']);
    });
    return;
  }

  if (['/boutique', '/caisse', '/app', '/mobile'].includes(p)) {
    if (current.url && Date.now() - current.at < FRESH_MS) {
      return send(res, 302, '', 'text/plain', { Location: current.url + '/' });
    }
    return send(res, 503, page('Ets KBG – boutique hors ligne',
      '<p><strong>La boutique n’est pas joignable pour le moment.</strong></p>'
      + '<p>L’ordinateur de la boutique est peut-être éteint, sans Internet, ou Ets KBG vient de redémarrer.</p>'
      + '<p>Cette page réessaie toute seule toutes les 20 secondes.</p>', 20), 'text/html; charset=utf-8');
  }

  if (p === '/api/lien' && req.method === 'GET') {
    return send(res, 200, JSON.stringify({ en_ligne: !!(current.url && Date.now() - current.at < FRESH_MS) }), TYPES['.json']);
  }

  // Fichiers statiques du dossier (jamais en dehors)
  const rel = p === '/' ? 'index.html' : decodeURIComponent(p.slice(1));
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || path.basename(file) === 'render-server.js') return send(res, 404, 'Introuvable', 'text/plain');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Introuvable', 'text/plain');
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(PORT, '0.0.0.0', () => console.log('Site Ets KBG prêt sur le port', PORT));
