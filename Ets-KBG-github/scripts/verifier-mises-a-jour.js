'use strict';
/* Vérification du système de mises à jour avec un faux site local.  node scripts/verifier-mises-a-jour.js */
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createUpdater, compareVersions } = require('../src/update/updater');

const results = [];
async function test(name, fn) { try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name, e]); } }

(async () => {
  const exe = crypto.randomBytes(300000);
  let manifest = {};
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/latest.json')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(manifest)); }
    if (req.url === '/Ets-KBG-Setup-9.0.0.exe') { res.writeHead(200); return res.end(exe); }
    res.writeHead(404); return res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.KBG_UPDATE_URL = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbg-maj-'));
  const sha = crypto.createHash('sha256').update(exe).digest('hex');

  await test('Comparaison des versions', () => {
    assert.ok(compareVersions('2.10.0', '2.9.9') > 0);
    assert.ok(compareVersions('2.5.0', '2.5.0') === 0);
    assert.ok(compareVersions('2.4.9', '2.5') < 0);
  });
  await test('Version publiée plus ancienne : rien à faire', async () => {
    manifest = { version: '2.0.0', file: 'Ets-KBG-Setup-2.0.0.exe', sha256: sha };
    const u = createUpdater({ dataDir: dir, currentVersion: '2.5.0' });
    assert.equal((await u.check()).status, 'a_jour');
  });
  await test('Empreinte incorrecte : téléchargement refusé', async () => {
    manifest = { version: '9.0.0', file: 'Ets-KBG-Setup-9.0.0.exe', sha256: 'a'.repeat(64) };
    const u = createUpdater({ dataDir: dir, currentVersion: '2.5.0' });
    const r = await u.check();
    assert.equal(r.status, 'erreur');
    assert.match(r.error, /corrompu/);
    assert.equal(fs.existsSync(path.join(dir, 'mises-a-jour', 'Ets-KBG-Setup-9.0.0.exe')), false);
  });
  await test('Nouvelle version : téléchargée, vérifiée, prête', async () => {
    manifest = { version: '9.0.0', file: 'Ets-KBG-Setup-9.0.0.exe', sha256: sha, notes: 'Nouveautés de test' };
    const u = createUpdater({ dataDir: dir, currentVersion: '2.5.0' });
    const r = await u.check();
    assert.equal(r.status, 'prete', r.error);
    assert.equal(r.ready_version, '9.0.0');
    assert.equal(fs.readFileSync(path.join(dir, 'mises-a-jour', 'Ets-KBG-Setup-9.0.0.exe')).length, exe.length);
  });
  await test('Installation : installateur lancé en silencieux puis fermeture', async () => {
    let spawned = null; let exited = false;
    const u = createUpdater({
      dataDir: dir, currentVersion: '2.5.0', platform: 'win32',
      spawnFn: (cmd, args) => { spawned = [cmd, ...args]; return { unref() {} }; }, onExit: () => { exited = true; },
    });
    assert.equal(u.install().installing, '9.0.0');
    assert.equal(spawned[0], 'cmd.exe');
    assert.ok(spawned.includes('/S'));
    await new Promise((r) => setTimeout(r, 1700));
    assert.ok(exited);
  });
  await test('Installation automatique au démarrage si activée', () => {
    let spawned = false;
    const u = createUpdater({ dataDir: dir, currentVersion: '2.5.0', platform: 'win32', spawnFn: () => { spawned = true; return { unref() {} }; }, onExit: () => {} });
    assert.equal(u.installPendingAtStartup(), true);
    assert.ok(spawned);
  });
  await test('Après mise à jour (version installée = 9.0.0) : plus rien en attente', async () => {
    const u = createUpdater({ dataDir: dir, currentVersion: '9.0.0', platform: 'win32', spawnFn: () => { throw new Error('ne doit pas installer'); } });
    assert.equal(u.installPendingAtStartup(), false);
    assert.equal((await u.check()).status, 'a_jour');
  });
  await test('Adresse du site : https obligatoire', () => {
    const u = createUpdater({ dataDir: dir, currentVersion: '2.5.0' });
    assert.throws(() => u.configure({ url: 'http://exemple.com' }), /invalide/);
    assert.equal(u.configure({ url: 'https://ets-kbg.onrender.com/', auto_install: true }).url, 'https://ets-kbg.onrender.com');
  });

  srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
  let failed = 0;
  for (const [ok, name, err] of results) { console.log(`${ok ? '✔' : '✘'} ${name}`); if (!ok) { failed++; console.log('   ', err && err.stack); } }
  console.log(`\n${results.length - failed}/${results.length} vérifications mises à jour réussies.`);
  process.exit(failed ? 1 : 0);
})();
