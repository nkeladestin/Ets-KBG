'use strict';
/*
 * Stockage cloud MongoDB Atlas pour Ets KBG.
 *
 * Principe (fonctionne même quand Internet coupe) :
 *  - Le fichier local reste la copie de travail : la boutique continue de
 *    vendre sans connexion.
 *  - Chaque modification est envoyée vers Atlas quelques secondes après
 *    (et toutes les 60 s si une tentative a échoué). Seuls les documents
 *    modifiés sont envoyés (empreinte SHA-1 de chaque document).
 *  - Chaque table devient une collection MongoDB ; _id = numéro de l'élément.
 *    La collection « etat » contient les paramètres et la numérotation.
 *  - « Restaurer depuis le cloud » reconstruit toutes les données locales
 *    à partir d'Atlas (nouveau PC, panne, vol…).
 *  - Protection : si la base Atlas appartient déjà à une autre installation,
 *    rien n'est écrasé ; il faut choisir « Restaurer depuis le cloud » ou un
 *    autre nom de base.
 *
 * La chaîne de connexion (avec le mot de passe Atlas) reste sur ce PC, dans
 * cloud-config.json ; elle n'est jamais renvoyée à l'interface en clair.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TABLES, validate, upgrade } = require('../db/store');
const { UserError, nowLocal } = require('../services/common');

const STATE_DOC = 'etat';
const STATE_COLLECTION = 'etat';
const DEBOUNCE_MS = 4000;
const RETRY_MS = 60000;
const BATCH = 500;

const sha1 = (obj) => crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 20);

/** Masque le mot de passe d'une chaîne de connexion. */
function maskUri(uri) {
  if (!uri) return '';
  return String(uri).replace(/^(mongodb(?:\+srv)?:\/\/)([^:@/]+):([^@/]*)@/, (m, p, u) => `${p}${u}:••••••@`);
}

/** Décompose une chaîne mongodb+srv:// (pour pré-remplir la saisie simple). */
function parseUri(uri) {
  const m = String(uri || '').match(/^mongodb(\+srv)?:\/\/([^:@/]+):([^@/]*)@([^/?]+)\/?([^?]*)(\?(.*))?$/);
  if (!m) return null;
  const params = new URLSearchParams(m[7] || '');
  return {
    srv: !!m[1], user: decodeURIComponent(m[2]), password: decodeURIComponent(m[3]), host: m[4],
    app_name: params.get('appName') || '',
  };
}

/** Construit la chaîne de connexion à partir des champs simples. */
function buildUri({ host, user, password, appName }) {
  const params = new URLSearchParams({ retryWrites: 'true', w: 'majority' });
  if (appName) params.set('appName', appName);
  return `mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}/?${params.toString()}`;
}

function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

/** Message compréhensible à partir d'une erreur du pilote MongoDB. */
function friendly(err) {
  const m = String((err && err.message) || err || '');
  if (/bad auth|authentication failed|auth.*fail/i.test(m)) return 'Identifiant ou mot de passe Atlas incorrect (vérifiez l’utilisateur de base de données dans Atlas › Database Access).';
  if (/querySrv|ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(m)) return 'Adresse du cluster introuvable : vérifiez la connexion Internet et la chaîne de connexion.';
  if (/whitelist|IP.*access|not allowed to access|Server selection timed out|ETIMEDOUT|ECONNREFUSED|timed out/i.test(m)) {
    return 'Le cluster Atlas ne répond pas : pas d’Internet, ou l’adresse IP de ce PC n’est pas autorisée (Atlas › Network Access).';
  }
  if (/Invalid scheme|Invalid connection string|URI/i.test(m)) return 'Chaîne de connexion invalide : elle doit commencer par mongodb+srv:// (Atlas › Connect › Drivers).';
  if (/not authorized|unauthorized/i.test(m)) return 'Cet utilisateur Atlas n’a pas le droit d’écrire dans la base (rôle « Read and write to any database » conseillé).';
  return m.slice(0, 300) || 'Erreur inconnue.';
}

/**
 * state : { db (Store), paths, reopen(fn) }
 * connect(uri) -> Promise<{ client, db(name) }> (injectable pour les tests)
 */
function createCloud(state, { connect = defaultConnect, log = () => {}, debounceMs = DEBOUNCE_MS } = {}) {
  // Vérifications automatiques uniquement : base simulée partagée entre processus
  if (connect === defaultConnect && process.env.NODE_ENV === 'test' && process.env.KBG_FAKE_MONGO_MODULE && process.env.KBG_FAKE_MONGO_FILE) {
    connect = require(process.env.KBG_FAKE_MONGO_MODULE).createFileMongo(process.env.KBG_FAKE_MONGO_FILE);
  }
  const configFile = path.join(state.paths.dataDir, 'cloud-config.json');
  const syncFile = path.join(state.paths.dataDir, 'cloud-synchro.json');
  let config = readJsonSafe(configFile, { enabled: false, uri: '', dbName: 'ets_kbg' });
  let sync = readJsonSafe(syncFile, { hashes: {}, lastSyncAt: null, cloudInstallId: null });
  const status = { running: false, lastError: null, lastErrorAt: null, lastAttemptAt: null };
  let client = null;
  let clientUri = null;
  let timer = null;

  const saveConfig = () => writeJsonAtomic(configFile, config);
  const saveSync = () => writeJsonAtomic(syncFile, sync);

  async function getDb(uri = config.uri, dbName = config.dbName) {
    if (client && clientUri === uri) return client.db(dbName);
    if (client) { try { await client.close(); } catch (_) { /* rien */ } client = null; }
    client = await connect(uri);
    clientUri = uri;
    return client.db(dbName);
  }

  // ---------- Documents à envoyer ----------
  function snapshot() {
    const d = state.db.data;
    const tables = {};
    for (const t of TABLES) tables[t] = d[t] || [];
    const etat = {
      _id: STATE_DOC, app: 'ets-kbg', install_id: d.meta.install_id, meta: d.meta, seq: d.seq, settings: d.settings,
      shop_name: d.settings.shop_name,
    };
    return { tables, etat };
  }

  function computeChanges() {
    const { tables, etat } = snapshot();
    const changes = {};
    let pending = 0;
    for (const t of TABLES) {
      const old = sync.hashes[t] || {};
      const now = {};
      const upserts = [];
      for (const doc of tables[t]) {
        const h = sha1(doc);
        now[doc.id] = h;
        if (old[doc.id] !== h) upserts.push(doc);
      }
      const deletes = Object.keys(old).filter((k) => !(k in now)).map(Number);
      changes[t] = { upserts, deletes, hashes: now };
      pending += upserts.length + deletes.length;
    }
    const etatHash = sha1({ ...etat, meta: { ...etat.meta } });
    const etatChanged = (sync.hashes[STATE_COLLECTION] || {})[STATE_DOC] !== etatHash;
    if (etatChanged) pending++;
    return { changes, etat, etatHash, etatChanged, pending };
  }

  /** Vérifie que la base Atlas est bien la nôtre (ou vide) avant d'y écrire. */
  async function checkOwnership(db) {
    const remote = await db.collection(STATE_COLLECTION).findOne({ _id: STATE_DOC });
    const mine = state.db.data.meta.install_id;
    if (!remote) return;
    if (remote.app !== 'ets-kbg') throw new UserError('Cette base MongoDB contient les données d’une autre application. Choisissez un autre nom de base.');
    if (remote.install_id !== mine) {
      throw new UserError(
        `Cette base cloud contient déjà les données d’une autre installation (« ${remote.shop_name || 'Ets KBG'} »). `
        + 'Pour récupérer ces données sur ce PC : « Restaurer depuis le cloud ». Sinon, choisissez un autre nom de base.',
      );
    }
  }

  async function syncNow({ force = false, takeover = false } = {}) {
    if (!config.enabled || !config.uri) return { skipped: true, reason: 'désactivé' };
    if (status.running) return { skipped: true, reason: 'en cours' };
    status.running = true;
    status.lastAttemptAt = nowLocal();
    try {
      const db = await getDb();
      if (!takeover) await checkOwnership(db);
      const { changes, etat, etatHash, etatChanged, pending } = computeChanges();
      let sent = 0;
      for (const t of TABLES) {
        const c = changes[t];
        if (force) c.upserts = (state.db.data[t] || []).slice();
        const coll = db.collection(t);
        for (let i = 0; i < c.upserts.length; i += BATCH) {
          const ops = c.upserts.slice(i, i + BATCH).map((doc) => ({
            replaceOne: { filter: { _id: doc.id }, replacement: { ...doc, _id: doc.id }, upsert: true },
          }));
          await coll.bulkWrite(ops, { ordered: false });
          sent += ops.length;
        }
        if (c.deletes.length) { await coll.deleteMany({ _id: { $in: c.deletes } }); sent += c.deletes.length; }
        sync.hashes[t] = c.hashes;
        saveSync(); // progression gardée même si la suite échoue
      }
      if (etatChanged || force || takeover) {
        await db.collection(STATE_COLLECTION).replaceOne(
          { _id: STATE_DOC }, { ...etat, updated_at: nowLocal() }, { upsert: true },
        );
        sync.hashes[STATE_COLLECTION] = { [STATE_DOC]: etatHash };
        sent++;
      }
      sync.lastSyncAt = nowLocal();
      sync.cloudInstallId = state.db.data.meta.install_id;
      saveSync();
      status.lastError = null;
      status.lastErrorAt = null;
      if (sent) log(`Cloud : ${sent} élément(s) envoyé(s) (${pending} en attente avant envoi).`);
      return { sent };
    } catch (err) {
      status.lastError = err.userFacing ? err.message : friendly(err);
      status.lastErrorAt = nowLocal();
      log('Cloud : échec de synchronisation — ' + status.lastError);
      schedule(RETRY_MS);
      return { error: status.lastError };
    } finally {
      status.running = false;
    }
  }

  function schedule(delay = debounceMs) {
    if (!config.enabled) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; syncNow(); }, delay);
    if (timer.unref) timer.unref();
  }

  function getStatus() {
    let pending = null;
    try { pending = config.enabled ? computeChanges().pending : null; } catch (_) { pending = null; }
    return {
      enabled: !!config.enabled,
      configured: !!config.uri,
      uri_masked: maskUri(config.uri),
      host: (parseUri(config.uri) || {}).host || '',
      user: (parseUri(config.uri) || {}).user || '',
      cluster_name: (parseUri(config.uri) || {}).app_name || '',
      db_name: config.dbName,
      last_sync_at: sync.lastSyncAt,
      last_error: status.lastError,
      last_error_at: status.lastErrorAt,
      running: status.running,
      pending,
      driver_ok: driverAvailable(),
    };
  }

  function validateUri(uri) {
    const u = String(uri || '').trim();
    if (!/^mongodb(\+srv)?:\/\/[^\s]+$/.test(u)) {
      throw new UserError('Chaîne de connexion invalide : copiez-la depuis Atlas › Connect › Drivers (elle commence par mongodb+srv://).');
    }
    if (/<password>|<db_password>/i.test(u)) throw new UserError('Remplacez <db_password> par le mot de passe de l’utilisateur Atlas dans la chaîne de connexion.');
    return u;
  }
  function validateDbName(name) {
    const n = String(name || '').trim() || 'ets_kbg';
    if (!/^[A-Za-z0-9_-]{1,38}$/.test(n)) throw new UserError('Nom de base : lettres sans accent, chiffres, tiret ou souligné (38 caractères maximum).');
    return n;
  }

  /**
   * Saisie simple : adresse du cluster, utilisateur, mot de passe.
   * Mot de passe laissé vide = on garde celui déjà enregistré (même cluster, même utilisateur).
   */
  function uriFromSimple(input) {
    let host = String(input.host || '').trim().replace(/^mongodb(\+srv)?:\/\//, '').replace(/^.*@/, '').replace(/[/?].*$/, '').toLowerCase();
    if (!host) throw new UserError('Saisissez l’adresse du cluster (ex. cluster0.ab1cd.mongodb.net).');
    if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(host)) throw new UserError('Adresse du cluster invalide (ex. cluster0.ab1cd.mongodb.net).');
    const user = String(input.user || '').trim();
    if (!user) throw new UserError('Saisissez l’utilisateur de la base (Atlas › Database Access).');
    let password = String(input.password || '');
    if (!password) {
      const old = parseUri(config.uri);
      if (old && old.host === host && old.user === user) password = old.password;
      else throw new UserError('Saisissez le mot de passe de l’utilisateur Atlas.');
    }
    const appName = String(input.cluster_name || '').trim().replace(/[^\w .-]/g, '').slice(0, 60);
    return buildUri({ host, user, password, appName });
  }

  /** Teste une connexion (avec la chaîne fournie, ou celle enregistrée si vide). */
  async function test(input = {}) {
    const uri = input.mode === 'simple' ? validateUri(uriFromSimple(input)) : input.uri ? validateUri(input.uri) : config.uri;
    if (!uri) throw new UserError('Saisissez la chaîne de connexion Atlas.');
    const dbName = validateDbName(input.db_name || config.dbName);
    let c = null;
    try {
      c = await connect(uri);
      const db = c.db(dbName);
      await db.command({ ping: 1 });
      const remote = await db.collection(STATE_COLLECTION).findOne({ _id: STATE_DOC });
      return {
        ok: true,
        empty: !remote,
        same_installation: !!remote && remote.install_id === state.db.data.meta.install_id,
        remote_shop: remote ? remote.shop_name : null,
        remote_updated_at: remote ? remote.updated_at : null,
      };
    } catch (err) {
      throw new UserError(err.userFacing ? err.message : friendly(err));
    } finally {
      if (c) { try { await c.close(); } catch (_) { /* rien */ } }
    }
  }

  /** Enregistre la configuration (le mot de passe n'est jamais renvoyé). */
  async function configure(input = {}, { verify = true } = {}) {
    const next = { ...config };
    if (input.mode === 'simple') next.uri = validateUri(uriFromSimple(input));
    else if (input.uri && String(input.uri).trim()) next.uri = validateUri(input.uri);
    next.dbName = validateDbName(input.db_name || next.dbName);
    next.enabled = !!input.enabled;
    if (next.enabled && !next.uri) throw new UserError('Saisissez la chaîne de connexion Atlas avant d’activer le cloud.');
    const targetChanged = next.uri !== config.uri || next.dbName !== config.dbName;
    if (next.enabled && targetChanged && verify) {
      // On vérifie la connexion et la propriété de la base AVANT d'enregistrer
      const t = await test({ uri: next.uri, db_name: next.dbName });
      if (!t.empty && !t.same_installation) {
        throw new UserError(
          `La base « ${next.dbName} » contient déjà les données de « ${t.remote_shop || 'une autre installation'} ». `
          + 'Enregistrez d’abord avec le cloud désactivé puis utilisez « Restaurer depuis le cloud », ou choisissez un autre nom de base.',
        );
      }
    }
    config = next;
    if (targetChanged) {
      sync = { hashes: {}, lastSyncAt: null, cloudInstallId: null }; // tout renvoyer vers la nouvelle base
      saveSync();
      if (client) { try { await client.close(); } catch (_) { /* rien */ } client = null; }
    }
    saveConfig();
    if (config.enabled) schedule(500);
    return getStatus();
  }

  /** Résumé de ce qui est dans le cloud (pour confirmation avant restauration). */
  async function remoteSummary() {
    if (!config.uri) throw new UserError('Configurez d’abord la connexion Atlas.');
    try {
      const db = await getDb();
      const etat = await db.collection(STATE_COLLECTION).findOne({ _id: STATE_DOC });
      if (!etat) throw new UserError('La base cloud est vide : rien à restaurer.');
      const counts = {};
      for (const t of ['products', 'sales', 'purchases', 'expenses', 'customers']) counts[t] = await db.collection(t).countDocuments();
      return { shop_name: etat.shop_name, updated_at: etat.updated_at, db_name: config.dbName, ...counts };
    } catch (err) {
      throw new UserError(err.userFacing ? err.message : friendly(err));
    }
  }

  /**
   * Remplace les données locales par celles du cloud.
   * backupFn(label) fait une copie de sécurité locale avant.
   */
  async function restoreFromCloud(backupFn) {
    if (!config.uri) throw new UserError('Configurez d’abord la connexion Atlas.');
    if (status.running) throw new UserError('Une synchronisation est en cours, réessayez dans quelques secondes.');
    status.running = true;
    try {
      let data;
      try {
        const db = await getDb();
        const etat = await db.collection(STATE_COLLECTION).findOne({ _id: STATE_DOC });
        if (!etat) throw new UserError('La base cloud est vide : rien à restaurer.');
        data = { meta: etat.meta, seq: etat.seq || {}, settings: etat.settings || {} };
        for (const t of TABLES) {
          const docs = await db.collection(t).find({}).sort({ _id: 1 }).toArray();
          data[t] = docs.map((doc) => { const { _id, ...rest } = doc; return { ...rest, id: rest.id !== undefined ? rest.id : _id }; });
        }
      } catch (err) {
        throw new UserError(err.userFacing ? err.message : friendly(err));
      }
      validate(data);
      upgrade(data);
      const safety = backupFn('avant-restauration-cloud');
      state.reopen(() => {
        const tmp = state.paths.dbFile + '.cloud-tmp';
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, state.paths.dbFile);
      });
      // Les données locales sont maintenant identiques au cloud : rien à renvoyer
      sync = { hashes: {}, lastSyncAt: nowLocal(), cloudInstallId: data.meta.install_id };
      const { changes, etatHash } = computeChanges();
      for (const t of TABLES) sync.hashes[t] = changes[t].hashes;
      sync.hashes[STATE_COLLECTION] = { [STATE_DOC]: etatHash };
      saveSync();
      status.lastError = null;
      return { safety_backup: safety, products: data.products.length, sales: data.sales.length };
    } finally {
      status.running = false;
    }
  }

  /** Attend que tout soit envoyé (mode serveur : on répond après l'écriture dans Atlas). */
  async function flush(maxWaitMs = 15000) {
    const until = Date.now() + maxWaitMs;
    for (;;) {
      const r = await syncNow();
      if (r && r.skipped && r.reason === 'en cours') {
        if (Date.now() > until) return { pending: true };
        await new Promise((res) => setTimeout(res, 80));
        continue;
      }
      if (r && r.error) return r;
      let pending = 0;
      try { pending = computeChanges().pending; } catch (_) { pending = 0; }
      if (!pending || Date.now() > until) return { ok: true, pending };
    }
  }

  /** État « etat » tel qu'il est dans Atlas (ou null). */
  async function readRemoteEtat() {
    const db = await getDb();
    return db.collection(STATE_COLLECTION).findOne({ _id: STATE_DOC });
  }

  /** Charge en mémoire tout le contenu d'Atlas (mode serveur ; pas de copie de sécurité). */
  async function pullAll() { return restoreFromCloud(() => null); }

  /**
   * Le serveur en ligne devient le seul à écrire dans Atlas : nouvel identifiant
   * d'installation (les anciens PC sont alors bloqués par le contrôle de propriété).
   */
  async function takeover(owner = 'render') {
    state.db.tx(() => {
      state.db.data.meta.install_id = crypto.randomUUID();
      state.db.data.meta.cloud_owner = owner;
      state.db.data.meta.cloud_owner_since = nowLocal();
    });
    const r = await syncNow({ takeover: true });
    if (r && r.error) throw new UserError('Prise en main impossible : ' + r.error);
    log('Cloud : le serveur en ligne est maintenant le seul à écrire dans la base.');
    return { ok: true };
  }

  /**
   * PC : dernier envoi complet, puis signale au serveur en ligne qu'il peut prendre la main.
   * Ne fait rien si le PC n'est plus propriétaire de la base.
   */
  async function handOver() {
    const r = await flush(60000);
    if (r.error) throw new UserError(r.error);
    if (r.pending) throw new UserError('envoi des dernières données incomplet');
    const db = await getDb();
    await checkOwnership(db);
    await db.collection(STATE_COLLECTION).updateOne(
      { _id: STATE_DOC, install_id: state.db.data.meta.install_id },
      { $set: { handover_ready: { at: nowLocal(), install_id: state.db.data.meta.install_id } } },
    );
    config.enabled = false;           // le PC n'écrit plus jamais dans Atlas
    config.handed_over_at = nowLocal();
    saveConfig();
    log('Cloud : dernières données envoyées, la main passe au serveur en ligne.');
    return { ok: true };
  }

  async function close() {
    if (timer) clearTimeout(timer);
    if (client) { try { await client.close(); } catch (_) { /* rien */ } }
  }

  /** À appeler après chaque enregistrement local. */
  function onLocalChange() { schedule(); }

  /** Graine secrète du lien permanent (dérivée de la connexion cloud ; jamais envoyée). */
  function relaySeed() {
    const p = parseUri(config.uri);
    if (!p || !p.password) return null;
    return crypto.createHash('sha256').update(`ets-kbg-relais-v1|${p.user}|${p.password}|${p.host}`).digest();
  }

  return { getStatus, configure, test, syncNow, schedule, remoteSummary, restoreFromCloud, onLocalChange, close, maskUri, relaySeed, flush, readRemoteEtat, pullAll, takeover, handOver, isHandedOver: () => !!config.handed_over_at, markHandedOver: () => { config.enabled = false; config.handed_over_at = nowLocal(); saveConfig(); }, pendingCount: () => { try { return computeChanges().pending; } catch (_) { return 0; } } };
}

function driverAvailable() {
  try { require('mongodb'); return true; } catch (_) { return false; }
}

async function defaultConnect(uri) {
  let MongoClient;
  try {
    ({ MongoClient } = require('mongodb'));
  } catch (_) {
    throw new UserError('Le module MongoDB est absent du dossier « node_modules » de l’application.');
  }
  const open = async (u) => {
    const c = new MongoClient(u, {
      appName: 'EtsKBG',
      serverSelectionTimeoutMS: 12000,
      connectTimeoutMS: 12000,
      retryWrites: true,
      maxPoolSize: 4,
    });
    await c.connect();
    return c;
  };
  if (srvCache.has(uri)) {
    try { return await open(srvCache.get(uri)); } catch (_) { srvCache.delete(uri); }
  }
  try {
    return await open(uri);
  } catch (err) {
    // Certaines box / fournisseurs Internet ne répondent pas aux requêtes DNS « SRV »
    // utilisées par les adresses mongodb+srv:// (erreur querySrv). On résout alors
    // l'adresse autrement (DNS publics, puis DNS sur HTTPS) et on se connecte
    // directement aux serveurs du cluster.
    if (!/^mongodb\+srv:\/\//i.test(uri) || !/querySrv|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ESERVFAIL|ETIMEOUT/i.test(String(err && err.message))) throw err;
    let direct;
    try { direct = await srvToDirect(uri); } catch (_) { throw err; }
    const c = await open(direct);
    srvCache.set(uri, direct);
    return c;
  }
}

const srvCache = new Map();

/** Convertit mongodb+srv://… en mongodb://hôte1,hôte2,…/?tls=true&replicaSet=… */
async function srvToDirect(uri) {
  const m = /^mongodb\+srv:\/\/(?:([^@/]*)@)?([^/?]+)(\/[^?]*)?(?:\?(.*))?$/i.exec(uri);
  if (!m) throw new Error('adresse SRV illisible');
  const [, cred, host, dbPath, query] = m;
  const { srv, txt } = await resolveSrvTxt(host);
  if (!srv.length) throw new Error('aucun serveur SRV');
  const params = new URLSearchParams(txt || '');
  for (const [k, v] of new URLSearchParams(query || '')) params.set(k, v);
  if (!params.has('tls') && !params.has('ssl')) params.set('tls', 'true');
  const hosts = srv.map((r) => `${r.name}:${r.port}`).join(',');
  return `mongodb://${cred ? cred + '@' : ''}${hosts}${dbPath || '/'}?${params.toString()}`;
}

async function resolveSrvTxt(host) {
  const dns = require('dns');
  const name = `_mongodb._tcp.${host}`;
  // 1) DNS publics (Google, Cloudflare)
  try {
    const r = new dns.promises.Resolver({ timeout: 4000, tries: 2 });
    r.setServers(['8.8.8.8', '1.1.1.1', '8.8.4.4']);
    const srv = (await r.resolveSrv(name)).map((x) => ({ name: x.name, port: x.port }));
    let txt = '';
    try { txt = (await r.resolveTxt(host)).map((p) => p.join('')).join('&'); } catch (_) {}
    if (srv.length) return { srv, txt };
  } catch (_) {}
  // 2) DNS sur HTTPS (passe par le port 443, comme une page web)
  for (const base of ['https://dns.google/resolve', 'https://cloudflare-dns.com/dns-query']) {
    try {
      const srvJ = await getJsonHttps(`${base}?name=${encodeURIComponent(name)}&type=SRV`);
      const srv = (srvJ.Answer || []).filter((a) => a.type === 33).map((a) => {
        const p = String(a.data).trim().split(/\s+/);
        return { name: p[3].replace(/\.$/, ''), port: Number(p[2]) };
      });
      if (!srv.length) continue;
      let txt = '';
      try {
        const txtJ = await getJsonHttps(`${base}?name=${encodeURIComponent(host)}&type=TXT`);
        txt = (txtJ.Answer || []).filter((a) => a.type === 16).map((a) => String(a.data).replace(/"/g, '')).join('&');
      } catch (_) {}
      return { srv, txt };
    } catch (_) {}
  }
  throw new Error('résolution SRV impossible');
}

function getJsonHttps(url) {
  return new Promise((resolve, reject) => {
    const req = require('https').get(url, { headers: { accept: 'application/dns-json' }, timeout: 6000 }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('délai dépassé')));
    req.on('error', reject);
  });
}

module.exports = { createCloud, maskUri, friendly, parseUri, buildUri, srvToDirect };
