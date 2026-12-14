'use strict';
/*
 * Vérification de la synchronisation cloud, avec une base MongoDB simulée
 * en mémoire (mêmes appels que le pilote officiel).
 *   node scripts/verifier-cloud.js
 * Le test réel avec votre cluster se fait dans Paramètres › Stockage cloud.
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createState } = require('../src/state');
const { createCloud } = require('../src/cloud/cloud');
const { todayLocal } = require('../src/services/common');

// ---------- MongoDB simulé ----------
function fakeServer() {
  const dbs = new Map();
  let down = false;
  let calls = 0;
  const coll = (dbName, name) => {
    if (!dbs.has(dbName)) dbs.set(dbName, new Map());
    const d = dbs.get(dbName);
    if (!d.has(name)) d.set(name, new Map());
    const docs = d.get(name);
    const guard = () => { calls++; if (down) throw new Error('Server selection timed out after 12000 ms'); };
    const clone = (x) => JSON.parse(JSON.stringify(x));
    return {
      async bulkWrite(ops) { guard(); for (const o of ops) docs.set(o.replaceOne.filter._id, clone(o.replaceOne.replacement)); return {}; },
      async deleteMany(f) { guard(); for (const k of f._id.$in) docs.delete(k); return {}; },
      async findOne(f) { guard(); return docs.has(f._id) ? clone(docs.get(f._id)) : null; },
      async replaceOne(f, doc) { guard(); docs.set(f._id, clone(doc)); return {}; },
      async countDocuments() { guard(); return docs.size; },
      find() { return { sort() { return this; }, async toArray() { guard(); return [...docs.values()].map(clone).sort((a, b) => a._id - b._id); } }; },
      _docs: docs,
    };
  };
  return {
    connect: async (uri) => {
      if (down) throw new Error('querySrv ENOTFOUND _mongodb._tcp.cluster0.xxxx.mongodb.net');
      if (/:mauvais@/.test(uri)) throw new Error('bad auth : authentication failed');
      return { db: (name) => ({ collection: (c) => coll(name, c), async command() { if (down) throw new Error('timed out'); return { ok: 1 }; } }), async close() {} };
    },
    coll,
    setDown: (v) => { down = v; },
    calls: () => calls,
  };
}

const results = [];
async function test(name, fn) {
  try { await fn(); results.push([true, name]); } catch (err) { results.push([false, name, err]); }
}
const URI = 'mongodb+srv://kbg:secret@cluster0.exemple.test/?retryWrites=true'; // adresse fictive

(async () => {
  const srv = fakeServer();
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'kbg-cloud-A-'));
  const A = createState(dirA);
  const cloudA = createCloud(A, { connect: srv.connect });
  A.afterOpen = (s) => { s.db.onSave = () => {}; };
  A.open();
  const S = () => A.services;

  await test('Chaîne de connexion invalide refusée', async () => {
    await assert.rejects(cloudA.configure({ uri: 'http://exemple', enabled: true }), /mongodb\+srv/);
    await assert.rejects(cloudA.configure({ uri: 'mongodb+srv://kbg:<db_password>@c.mongodb.net', enabled: true }), /db_password/);
  });
  await test('Mot de passe Atlas faux : message clair', async () => {
    await assert.rejects(cloudA.test({ uri: URI.replace(':secret@', ':mauvais@') }), /mot de passe Atlas incorrect/);
  });
  await test('Configuration : mot de passe jamais renvoyé', async () => {
    const st = await cloudA.configure({ uri: URI, db_name: 'ets_kbg', enabled: true });
    assert.equal(st.uri_masked.includes('secret'), false);
    assert.ok(st.uri_masked.includes('••••••'));
  });

  let riz;
  await test('Première synchronisation : tout est envoyé', async () => {
    riz = S().products.create({ name: 'Riz', unit: 'kg', sale_price: '2800', purchase_price: '2000', stock_qty: '50', allow_fraction: true });
    S().sales.create({ items: [{ product_id: riz.id, qty: '2,5' }], payment_method: 'especes' });
    const r = await cloudA.syncNow();
    assert.ok(r.sent > 0, JSON.stringify(r));
    const docs = srv.coll('ets_kbg', 'products')._docs;
    assert.equal(docs.get(riz.id).stock_qty, 47500);
    assert.equal(srv.coll('ets_kbg', 'sales')._docs.size, 1);
    assert.equal((await srv.coll('ets_kbg', 'etat').findOne({ _id: 'etat' })).shop_name, 'Ets KBG');
    assert.equal(cloudA.getStatus().pending, 0);
  });
  await test('Synchronisation suivante : seules les modifications partent', async () => {
    S().sales.create({ items: [{ product_id: riz.id, qty: '1' }], payment_method: 'mobile_money' });
    const st = cloudA.getStatus();
    assert.ok(st.pending >= 3); // vente + produit + mouvement + journal
    const r = await cloudA.syncNow();
    assert.ok(r.sent >= 3 && r.sent <= 6, 'envoyés : ' + r.sent);
    assert.equal(srv.coll('ets_kbg', 'products')._docs.get(riz.id).stock_qty, 46500);
  });
  await test('Sans Internet : la vente marche, l’envoi est retenté plus tard', async () => {
    srv.setDown(true);
    S().sales.create({ items: [{ product_id: riz.id, qty: '1' }], payment_method: 'especes' });
    const r = await cloudA.syncNow();
    assert.ok(r.error && /Internet|répond pas|introuvable/i.test(r.error), r.error);
    assert.ok(cloudA.getStatus().pending > 0);
    assert.ok(cloudA.getStatus().last_error);
    srv.setDown(false);
    await cloudA.syncNow();
    assert.equal(cloudA.getStatus().pending, 0);
    assert.equal(cloudA.getStatus().last_error, null);
    assert.equal(srv.coll('ets_kbg', 'sales')._docs.size, 3);
  });
  await test('Suppressions propagées (démonstration chargée puis supprimée)', async () => {
    S().demo.load();
    await cloudA.syncNow();
    const n = srv.coll('ets_kbg', 'products')._docs.size;
    assert.ok(n > 1);
    S().demo.remove();
    await cloudA.syncNow();
    assert.equal(srv.coll('ets_kbg', 'products')._docs.size, 1);
    assert.equal(srv.coll('ets_kbg', 'sales')._docs.size, 3);
  });

  // ---------- Deuxième PC ----------
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'kbg-cloud-B-'));
  const B = createState(dirB);
  const cloudB = createCloud(B, { connect: srv.connect });
  B.open();
  B.services.products.create({ name: 'Produit local B', unit: 'pièce', sale_price: '100' });

  await test('Autre installation : la base cloud n’est jamais écrasée', async () => {
    await assert.rejects(cloudB.configure({ uri: URI, db_name: 'ets_kbg', enabled: true }), /contient déjà les données/);
    await cloudB.configure({ uri: URI, db_name: 'ets_kbg', enabled: false });
    assert.equal(srv.coll('ets_kbg', 'products')._docs.size, 1);
  });
  await test('Restaurer depuis le cloud sur un nouveau PC', async () => {
    const sum = await cloudB.remoteSummary();
    assert.equal(sum.sales, 3);
    const r = await cloudB.restoreFromCloud((label) => {
      const name = `${label}-test.json`;
      B.db.writeCopy(path.join(B.paths.backupDir, name));
      return name;
    });
    assert.equal(r.sales, 3);
    assert.equal(B.services.products.list({ filter: 'tous' }).length, 1);
    assert.equal(B.services.products.get(riz.id).stock_qty, 45500);
    assert.equal(B.services.reports.summary({ from: todayLocal(), to: todayLocal() }).sales_count, 3);
    assert.ok(fs.existsSync(path.join(B.paths.backupDir, 'avant-restauration-cloud-test.json')));
    assert.equal(B.db.data.meta.install_id, A.db.data.meta.install_id);
    await cloudB.configure({ uri: URI, db_name: 'ets_kbg', enabled: true });
    assert.equal(cloudB.getStatus().pending, 0); // rien à renvoyer juste après la restauration
    assert.ok(B.services.users.authenticate('admin', 'admin'));
  });
  await test('Après restauration : synchronisation normale depuis le nouveau PC', async () => {
    B.services.sales.create({ items: [{ product_id: riz.id, qty: '0,5' }], payment_method: 'especes' });
    const r = await cloudB.syncNow();
    assert.ok(r.sent >= 1);
    assert.equal(srv.coll('ets_kbg', 'sales')._docs.size, 4);
  });
  await test('Nouveau nom de base : tout est renvoyé dans la nouvelle base', async () => {
    await cloudA.configure({ uri: URI, db_name: 'kbg_copie', enabled: true });
    await cloudA.syncNow();
    assert.equal(srv.coll('kbg_copie', 'products')._docs.size, 1);
    assert.equal(srv.coll('kbg_copie', 'sales')._docs.size, 3);
  });
  await test('Saisie simple : cluster + utilisateur + mot de passe', async () => {
    const st = await cloudA.configure({ mode: 'simple', cluster_name: 'Nkela Destin', host: 'cluster0.exemple.test', user: 'kbg', password: 'p@ss:w/rd', db_name: 'kbg_copie', enabled: true });
    assert.equal(st.host, 'cluster0.exemple.test');
    assert.equal(st.user, 'kbg');
    assert.equal(st.cluster_name, 'Nkela Destin');
    assert.equal(JSON.stringify(st).includes('p@ss'), false);
    const cfg = JSON.parse(fs.readFileSync(path.join(dirA, 'cloud-config.json'), 'utf8'));
    assert.ok(cfg.uri.includes('kbg:p%40ss%3Aw%2Frd@cluster0.exemple.test'));
    // mot de passe laissé vide : celui enregistré est conservé
    await cloudA.configure({ mode: 'simple', host: 'cluster0.exemple.test', user: 'kbg', password: '', db_name: 'kbg_copie', enabled: true });
    assert.ok(JSON.parse(fs.readFileSync(path.join(dirA, 'cloud-config.json'), 'utf8')).uri.includes('p%40ss'));
    await assert.rejects(cloudA.configure({ mode: 'simple', host: 'autre.exemple.test', user: 'kbg', password: '', enabled: true }), /mot de passe/);
    await assert.rejects(cloudA.configure({ mode: 'simple', host: 'pas une adresse', user: 'kbg', password: 'x', enabled: true }), /Adresse du cluster/);
    await cloudA.configure({ uri: URI, db_name: 'kbg_copie', enabled: true });
  });
  await test('Le fichier de configuration local garde la chaîne complète', async () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(dirA, 'cloud-config.json'), 'utf8'));
    assert.equal(cfg.uri, URI);
  });

  await cloudA.close(); await cloudB.close();
  fs.rmSync(dirA, { recursive: true, force: true });
  fs.rmSync(dirB, { recursive: true, force: true });
  let failed = 0;
  for (const [ok, name, err] of results) {
    console.log(`${ok ? '✔' : '✘'} ${name}`);
    if (!ok) { failed++; console.log('   ', err && (err.stack || err.message)); }
  }
  console.log(`\n${results.length - failed}/${results.length} vérifications cloud réussies.`);
  process.exit(failed ? 1 : 0);
})();
