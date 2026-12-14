'use strict';
/*
 * Lien permanent pour les téléphones : https://ets-kbg.onrender.com/boutique
 *
 * Le lien Internet du PC (tunnel Cloudflare) change à chaque démarrage. Ce module
 * envoie régulièrement l'adresse actuelle au site Render, qui redirige alors le
 * lien permanent vers elle. Le message est SIGNÉ (Ed25519) avec une clé dérivée
 * de la connexion cloud de la boutique : seul ce PC peut changer la destination,
 * et aucun secret n'est stocké sur Render (il ne connaît que la clé publique).
 */
const crypto = require('crypto');
const https = require('https');
const http = require('http');

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SEND_EVERY = 4 * 60e3;   // garde aussi le site Render éveillé
const CHECK_EVERY = 30e3;

function keysFromSeed(seed) {
  const privateKey = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const publicKey = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  return { privateKey, publicKey };
}

function signedMessage(seed, url, ts = Date.now()) {
  const { privateKey, publicKey } = keysFromSeed(seed);
  const sig = crypto.sign(null, Buffer.from(`${url}|${ts}`), privateKey).toString('base64');
  return { url, ts, sig, key: publicKey };
}

function postJson(target, body, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const data = Buffer.from(JSON.stringify(body));
    const req = (u.protocol === 'http:' ? http : https).request(u, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'User-Agent': 'EtsKBG' },
    }, (res) => {
      let txt = '';
      res.on('data', (c) => { txt += c; });
      res.on('end', () => (res.statusCode >= 200 && res.statusCode < 300 ? resolve(txt) : reject(new Error(`code ${res.statusCode} ${txt.slice(0, 120)}`))));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('délai dépassé (site Render en veille ?)')));
    req.on('error', reject);
    req.end(data);
  });
}

function createRelay({ getSeed, getTunnelUrl, getBaseUrl, log = () => {}, post = postJson, now = () => Date.now() }) {
  const st = { lastUrl: null, lastSentAt: 0, lastOkAt: null, error: null, sending: false };
  let timer = null;

  async function tick(force = false) {
    if (st.sending) return info();
    const url = getTunnelUrl();
    const seed = getSeed();
    if (!url || !seed) return info();
    if (!force && url === st.lastUrl && now() - st.lastSentAt < SEND_EVERY) return info();
    st.sending = true;
    try {
      await post(`${getBaseUrl()}/api/lien`, signedMessage(seed, url, now()));
      if (url !== st.lastUrl) log('Lien permanent mis à jour vers ' + url);
      st.lastUrl = url; st.lastSentAt = now(); st.lastOkAt = new Date(now()).toISOString(); st.error = null;
    } catch (e) {
      st.error = e.message; st.lastSentAt = now() - SEND_EVERY + 60e3; // nouvel essai dans 1 min
    } finally { st.sending = false; }
    return info();
  }

  function info() {
    return {
      permanent_url: `${getBaseUrl()}/boutique`,
      ready: !!getSeed(),
      tunnel_url: getTunnelUrl(),
      linked: !!(st.lastUrl && st.lastUrl === getTunnelUrl() && !st.error),
      last_ok_at: st.lastOkAt,
      error: st.error,
      public_key: getSeed() ? keysFromSeed(getSeed()).publicKey : null,
    };
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => tick().catch(() => {}), CHECK_EVERY);
    if (timer.unref) timer.unref();
  }

  return { start, tick, info };
}

module.exports = { createRelay, signedMessage, keysFromSeed };
