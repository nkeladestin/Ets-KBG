'use strict';
/*
 * Actions accessibles par l'interface : POST /api/call/<action>.
 * Chaque action indique l'autorisation nécessaire (null = tout utilisateur
 * connecté). Le contrôle est fait ICI, côté serveur, pas seulement en
 * masquant des boutons.
 */
const fs = require('fs');
const path = require('path');
const backup = require('./services/backup');
const { UserError } = require('./services/common');

function safeBackupName(name) {
  const n = path.basename(String(name || ''));
  if (!/^[\w.-]+\.json$/.test(n)) throw new UserError('Nom de sauvegarde invalide.');
  return n;
}

function buildHandlers(state, ctx) {
  const S = () => state.services;
  const period = (p) => ({ from: p && p.from, to: p && p.to });
  const P = (p) => p || {};
  const id = (p) => p && p.id;

  const backupNow = (label) => {
    const name = `${label}-${backup.stamp()}.json`;
    backup.writeBackup(state.db, path.join(state.paths.backupDir, name));
    return name;
  };

  return {
    'app:info': [null, (p, user) => ({
      mode: ctx.mode || 'pc', cloud_state: ctx.cloudServer ? ctx.cloudServer.state : null,
      version: ctx.version,
      data_dir: state.paths.dataDir,
      db_path: state.paths.dbFile,
      backup_dir: state.paths.backupDir,
      lan_urls: ctx.lanUrls(),
      user: S().users.out(user),
      permissions: S().users.permissions(user),
    })],
    'me:password': [null, (p, user) => { S().users.changeOwnPassword(user, P(p).current, P(p).next); return { ok: true }; }],

    'settings:get': [null, () => S().settings.get()],
    'settings:update': ['parametres.gerer', (p) => S().settings.update(P(p))],

    'dashboard:get': ['dashboard.voir', (p) => S().reports.dashboard(period(p))],

    'products:list': [null, (p) => S().products.list(P(p))],
    'products:get': [null, (p) => S().products.get(id(p))],
    'products:create': ['produits.gerer', (p) => S().products.create(P(p))],
    'products:update': ['produits.gerer', (p) => S().products.update(id(p), P(p))],
    'products:archive': ['produits.gerer', (p) => S().products.archive(id(p))],
    'products:restore': ['produits.gerer', (p) => S().products.restore(id(p))],
    'products:adjustStock': ['produits.gerer', (p) => S().products.adjustStock(id(p), P(p))],
    'products:categories': [null, () => S().products.categories()],
    'products:units': [null, () => S().products.UNITS],
    'products:movements': ['produits.gerer', (p) => S().products.movements(id(p))],

    'sales:create': ['ventes.saisir', (p) => S().sales.create({
      items: P(p).items, payment_method: P(p).payment_method, payment_note: P(p).payment_note,
      amount_paid: P(p).amount_paid, customer_id: P(p).customer_id,
      client_op_id: P(p).client_op_id, offline: P(p).offline, offline_at: P(p).offline_at,
    })],
    // Un caissier (sans accès aux rapports) ne voit que ses propres ventes
    'sales:list': ['ventes.saisir', (p, user) => S().sales.list({ ...P(p), user_id: S().users.can(user, 'rapports.voir') ? P(p).user_id : user.id })],
    'sales:get': ['ventes.saisir', (p) => S().sales.get(id(p))],
    'sales:cancel': ['ventes.annuler', (p) => S().sales.cancel(id(p), { reason: P(p).reason })],
    'receipt:printed': ['ventes.saisir', (p) => { S().sales.logPrint(id(p)); return { ok: true }; }],

    'purchases:create': ['achats.gerer', (p) => S().purchases.create({
      items: P(p).items, supplier_id: P(p).supplier_id, date: P(p).date, reference: P(p).reference, note: P(p).note,
    })],
    'purchases:list': ['achats.gerer', (p) => S().purchases.list(P(p))],
    'purchases:get': ['achats.gerer', (p) => S().purchases.get(id(p))],

    'suppliers:list': ['achats.gerer', (p) => S().suppliers.list(P(p))],
    'suppliers:get': ['achats.gerer', (p) => S().suppliers.details(id(p))],
    'suppliers:create': ['achats.gerer', (p) => S().suppliers.create(P(p))],
    'suppliers:update': ['achats.gerer', (p) => S().suppliers.update(id(p), P(p))],
    'suppliers:archive': ['achats.gerer', (p) => S().suppliers.archive(id(p))],
    'suppliers:restore': ['achats.gerer', (p) => S().suppliers.restore(id(p))],

    'customers:list': ['ventes.saisir', (p) => S().customers.list(P(p))],
    'customers:get': ['ventes.saisir', (p) => S().customers.details(id(p))],
    'customers:create': ['clients.gerer', (p) => S().customers.create(P(p))],
    'customers:update': ['clients.gerer', (p) => S().customers.update(id(p), P(p))],
    'customers:archive': ['clients.gerer', (p) => S().customers.archive(id(p))],
    'customers:restore': ['clients.gerer', (p) => S().customers.restore(id(p))],

    'expenses:list': ['depenses.gerer', (p) => S().expenses.list(P(p))],
    'expenses:create': ['depenses.gerer', (p) => S().expenses.create(P(p))],
    'expenses:update': ['depenses.gerer', (p) => S().expenses.update(id(p), P(p))],
    'expenses:delete': ['depenses.gerer', (p) => S().expenses.remove(id(p))],
    'expenses:categories': ['depenses.gerer', () => S().expenses.categories()],

    'reports:summary': ['rapports.voir', (p) => S().reports.summary(period(p))],
    'reports:stockValuation': ['rapports.voir', () => S().reports.stockValuation()],
    'reports:topProducts': ['rapports.voir', (p) => S().reports.topProducts(period(p), P(p).limit)],
    'reports:export': ['rapports.voir', (p) => S().reports.exportCsv(String(P(p).kind), period(p), S())],
    'stock:export': ['produits.gerer', () => S().reports.exportCsv('stock', period({}), S())],

    'audit:list': ['audit.voir', (p) => S().audit.list(P(p))],

    'demo:status': [null, () => S().demo.status()],
    'demo:load': ['sauvegardes.gerer', () => S().demo.load()],
    'demo:remove': ['sauvegardes.gerer', () => S().demo.remove()],

    'users:list': ['utilisateurs.gerer', () => ({ users: S().users.list(), roles: S().users.ROLES, perms: S().users.PERMS })],
    'users:create': ['utilisateurs.gerer', (p, user) => S().users.create(P(p), user)],
    'users:update': ['utilisateurs.gerer', (p, user) => S().users.update(id(p), P(p), user)],
    'users:resetPassword': ['utilisateurs.gerer', (p, user) => S().users.resetPassword(id(p), P(p).password, user)],

    'backup:info': ['sauvegardes.gerer', () => ({
      db_path: state.paths.dbFile,
      data_dir: state.paths.dataDir,
      backup_dir: state.paths.backupDir,
      backups: backup.listBackups(state.paths.backupDir).map(({ name, size, modified }) => ({ name, size, modified })),
      last_auto_backup: S().settings.get().last_auto_backup,
    })],
    'backup:create': ['sauvegardes.gerer', () => {
      const name = backupNow('manuelle');
      return { name, size: fs.statSync(path.join(state.paths.backupDir, name)).size };
    }],
    'backup:upload': ['sauvegardes.gerer', (p) => {
      const content = String(P(p).content || '');
      if (!content || content.length > 200 * 1024 * 1024) throw new UserError('Fichier vide ou trop volumineux.');
      const name = `importee-${backup.stamp()}.json`;
      const file = path.join(state.paths.backupDir, name);
      fs.writeFileSync(file, content);
      try {
        return { name, ...backup.inspect(file) };
      } catch (err) {
        fs.unlinkSync(file);
        throw err;
      }
    }],
    'backup:inspect': ['sauvegardes.gerer', (p) => ({ name: safeBackupName(P(p).name), ...backup.inspect(path.join(state.paths.backupDir, safeBackupName(P(p).name))) })],
    'backup:restore': ['sauvegardes.gerer', (p) => {
      const file = path.join(state.paths.backupDir, safeBackupName(P(p).name));
      const info = backup.inspect(file);
      const safety = backupNow('avant-restauration');
      try {
        state.reopen(() => backup.replaceDatabaseFile(file, state.paths.dbFile));
      } catch (err) {
        if (state.db) state.close();
        backup.replaceDatabaseFile(path.join(state.paths.backupDir, safety), state.paths.dbFile);
        state.open();
        throw new UserError(`La restauration a échoué, les données précédentes ont été remises en place. (${err.message})`);
      }
      return { restored: info, safety_backup: safety };
    }],
    'backup:openFolder': ['sauvegardes.gerer', () => ctx.openFolder(state.paths.backupDir)],

    'mobile:info': [null, () => ({ lan: ctx.lanUrls(), internet: ctx.tunnel.info(), permanent: ctx.relay ? ctx.relay.info() : null })],
    'mobile:relay': ['parametres.gerer', () => (ctx.relay ? ctx.relay.tick(true) : null)],
    'mobile:qr': [null, async (p) => {
      const url = String(P(p).url || '');
      const known = [...ctx.lanUrls(), ctx.tunnel.info().url, ctx.relay ? ctx.relay.info().permanent_url : null].filter(Boolean);
      if (!known.includes(url)) throw new UserError('Adresse inconnue.');
      return { svg: await require('qrcode').toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
    }],
    'mobile:start': ['parametres.gerer', async () => { const r = await ctx.tunnel.start(); if (ctx.relay) ctx.relay.tick(true).catch(() => {}); return r; }],
    'mobile:stop': ['parametres.gerer', () => ctx.tunnel.stop()],
    'mobile:auto': ['parametres.gerer', (p) => ctx.tunnel.setAuto(!!P(p).auto)],

    'update:status': [null, () => ctx.updater.info()],
    'update:check': ['parametres.gerer', () => ctx.updater.check()],
    'update:install': ['parametres.gerer', () => ctx.updater.install()],
    'update:configure': ['parametres.gerer', (p) => ctx.updater.configure(P(p))],

    'cloud:takeover': ['parametres.gerer', () => {
      if (!ctx.cloudServer || ctx.mode !== 'cloud') throw new UserError('Disponible seulement sur le serveur en ligne.');
      if (ctx.cloudServer.state !== 'attente') return { ok: true, state: ctx.cloudServer.state };
      return ctx.takeover();
    }],
    'cloud:status': [null, () => ctx.cloud.getStatus()],
    'cloud:configure': ['cloud.gerer', (p) => ctx.cloud.configure(P(p))],
    'cloud:test': ['cloud.gerer', (p) => ctx.cloud.test(P(p))],
    'cloud:syncNow': ['cloud.gerer', async () => {
      const r = await ctx.cloud.syncNow({ force: false });
      if (r.error) throw new UserError(r.error);
      if (r.skipped) throw new UserError(r.reason === 'désactivé' ? 'Le stockage cloud est désactivé.' : 'Une synchronisation est déjà en cours.');
      return { ...r, status: ctx.cloud.getStatus() };
    }],
    'cloud:remoteSummary': ['cloud.gerer', () => ctx.cloud.remoteSummary()],
    'cloud:restore': ['cloud.gerer', () => ctx.cloud.restoreFromCloud(backupNow)],
  };
}

module.exports = { buildHandlers, safeBackupName };
