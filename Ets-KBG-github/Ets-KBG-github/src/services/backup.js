'use strict';
/*
 * Sauvegarde et restauration des données.
 * - Une sauvegarde est une copie complète du fichier de données (.json).
 * - Avant toute restauration, une copie de sécurité des données actuelles
 *   est faite automatiquement dans le dossier « sauvegardes ».
 * - Une sauvegarde automatique est faite au premier lancement de chaque
 *   journée (les 14 plus récentes sont conservées).
 */
const fs = require('fs');
const path = require('path');
const { validate, readJson } = require('../db/store');
const { UserError, nowLocal, todayLocal } = require('./common');

const AUTO_KEEP = 14;

function stamp() {
  return nowLocal().replace(/[-: ]/g, '').replace(/^(\d{8})(\d{4})\d{2}$/, '$1-$2');
}

function writeBackup(store, destFile) {
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  store.writeCopy(destFile);
  return { path: destFile, size: fs.statSync(destFile).size };
}

/** Vérifie qu'un fichier est bien une sauvegarde valide de l'application. */
function inspect(file) {
  if (!file || !fs.existsSync(file)) throw new UserError('Fichier introuvable.');
  let data;
  try {
    data = readJson(file);
  } catch (_) {
    throw new UserError("Ce fichier n'est pas une sauvegarde lisible de l’application Ets KBG.");
  }
  try {
    validate(data);
  } catch (err) {
    throw new UserError(err.message);
  }
  const lastSale = data.sales.reduce((m, s) => (s.created_at > (m || '') ? s.created_at : m), null);
  const st = fs.statSync(file);
  return {
    path: file,
    size: st.size,
    modified: nowLocal(st.mtime),
    shop_name: (data.settings && data.settings.shop_name) || '',
    products: data.products.length,
    sales: data.sales.length,
    purchases: data.purchases.length,
    expenses: data.expenses.filter((e) => !e.deleted_at).length,
    last_sale: lastSale,
  };
}

function listBackups(backupDir) {
  if (!fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
    .map((f) => {
      const st = fs.statSync(path.join(backupDir, f));
      return { name: f, path: path.join(backupDir, f), size: st.size, modified: nowLocal(st.mtime) };
    })
    .sort((a, b) => (a.modified < b.modified ? 1 : -1));
}

/** Sauvegarde automatique quotidienne. Retourne le fichier créé ou null. */
function autoBackup(store, settings, backupDir) {
  const today = todayLocal();
  if (settings.get().last_auto_backup === today) return null;
  const file = path.join(backupDir, `auto-${today}.json`);
  if (fs.existsSync(file)) { settings.setValue('last_auto_backup', today); return null; }
  const res = writeBackup(store, file);
  settings.setValue('last_auto_backup', today);
  const autos = listBackups(backupDir).filter((b) => b.name.startsWith('auto-'));
  for (const old of autos.slice(AUTO_KEEP)) {
    try { fs.unlinkSync(old.path); } catch (_) { /* ignorer */ }
  }
  return res;
}

/** Remplace le fichier de données par la sauvegarde choisie. */
function replaceDatabaseFile(sourceFile, dataFile) {
  const tmp = dataFile + '.restore-tmp';
  fs.copyFileSync(sourceFile, tmp);
  fs.renameSync(tmp, dataFile);
}

module.exports = { writeBackup, inspect, listBackups, autoBackup, replaceDatabaseFile, stamp };
