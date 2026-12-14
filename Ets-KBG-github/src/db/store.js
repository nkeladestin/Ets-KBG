'use strict';
/*
 * Stockage local d'Ets KBG : un fichier JSON, sur le modèle de DNK FAST FOOD.
 *
 * - Pas de module natif : l'application fonctionne avec n'importe quelle
 *   version d'Electron, sans compilation ni connexion Internet.
 * - Écriture atomique : on écrit un fichier temporaire puis on le renomme,
 *   et l'ancienne version est gardée en « .bak ».
 * - Transactions : store.tx(fn) applique tout ou rien. En cas d'erreur,
 *   les données reviennent exactement à l'état d'avant et rien n'est écrit.
 * - Si le fichier principal est abîmé, il est mis de côté (jamais écrasé)
 *   et l'application repart de la copie « .bak ».
 */
const fs = require('fs');
const path = require('path');

const APP_ID = 'ets-kbg';
const SCHEMA_VERSION = 1;
const crypto = require('crypto');

// Tables indispensables (présentes depuis la première version)
const CORE_TABLES = ['products', 'customers', 'suppliers', 'sales', 'purchases', 'expenses', 'stock_movements', 'audit_log'];
// Toutes les tables (les nouvelles sont ajoutées automatiquement aux anciens fichiers)
const TABLES = [...CORE_TABLES, 'users'];

const DEFAULT_SETTINGS = {
  shop_name: 'Ets KBG',
  shop_category: 'ALIMENTATION',
  shop_address: '',
  shop_phone: '',
  shop_tax_id: '',
  shop_rccm: '',
  currency: 'FC',
  money_decimals: '0',
  usd_rate: '0',
  allow_negative_stock: '0',
  receipt_footer: 'Merci pour votre achat !',
  paper_width_mm: '80',
  auto_print: '0',
  last_auto_backup: '',
};

function emptyData() {
  const data = { meta: { app_id: APP_ID, schema_version: SCHEMA_VERSION }, seq: {}, settings: {} };
  for (const t of TABLES) { data[t] = []; data.seq[t] = 0; }
  return data;
}

/** Vérifie la structure d'un contenu lu sur disque ; lève une erreur lisible sinon. */
function validate(data) {
  if (!data || typeof data !== 'object' || !data.meta) throw new Error("Ce fichier n'est pas une sauvegarde de l’application Ets KBG.");
  if (data.meta.app_id !== APP_ID) throw new Error("Ce fichier n'est pas une sauvegarde de l’application Ets KBG.");
  if (Number(data.meta.schema_version) > SCHEMA_VERSION) {
    throw new Error('Ces données proviennent d’une version plus récente de l’application. Mettez l’application à jour.');
  }
  for (const t of CORE_TABLES) if (!Array.isArray(data[t])) throw new Error(`Données incomplètes (table « ${t} » absente).`);
  return data;
}

/** Complète un contenu ancien ou partiel (migrations futures ici). */
function upgrade(data) {
  data.seq = data.seq || {};
  for (const t of TABLES) {
    if (!Array.isArray(data[t])) data[t] = [];
    const maxId = data[t].reduce((m, r) => Math.max(m, r.id || 0), 0);
    data.seq[t] = Math.max(Number(data.seq[t]) || 0, maxId);
  }
  data.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
  data.meta.schema_version = SCHEMA_VERSION;
  if (!data.meta.install_id) data.meta.install_id = crypto.randomUUID();
  return data;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

class Store {
  constructor(file) {
    this.file = file;
    this.depth = 0;
    this.kind = 'JSON';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let data = null;
    if (fs.existsSync(file)) {
      try {
        data = validate(readJson(file));
      } catch (err) {
        if (/version plus récente|n'est pas une sauvegarde/.test(err.message)) throw err;
        // Fichier abîmé : on le garde de côté et on repart de la copie de secours
        fs.copyFileSync(file, `${file}.abime-${Date.now()}`);
        data = fs.existsSync(file + '.bak') ? validate(readJson(file + '.bak')) : null;
        this.recoveredFromBackup = true;
      }
    }
    this.data = upgrade(data || emptyData());
    this.save();
  }

  /** Écriture atomique avec copie de secours. */
  save() {
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, JSON.stringify(this.data));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak');
    fs.renameSync(tmp, this.file);
    if (this.onSave) { try { this.onSave(); } catch (_) { /* ne bloque jamais l'enregistrement */ } }
  }

  /** Tout ou rien : en cas d'erreur, retour à l'état précédent, rien n'est écrit. */
  tx(fn) {
    if (this.depth > 0) {
      this.depth++;
      try { return fn(); } finally { this.depth--; }
    }
    const snapshot = JSON.stringify(this.data);
    this.depth = 1;
    try {
      const result = fn();
      this.save();
      return result;
    } catch (err) {
      this.data = JSON.parse(snapshot);
      throw err;
    } finally {
      this.depth = 0;
    }
  }

  nextId(table) {
    this.data.seq[table] = (this.data.seq[table] || 0) + 1;
    return this.data.seq[table];
  }

  table(name) { return this.data[name]; }
  find(name, id) { return this.data[name].find((r) => r.id === id) || null; }

  /** Copie cohérente des données dans un autre fichier (sauvegarde). */
  writeCopy(dest) {
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, dest);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch (_) { /* rien */ }
      throw err;
    }
  }

  close() { /* toutes les écritures sont déjà faites */ }
}

module.exports = { Store, APP_ID, SCHEMA_VERSION, DEFAULT_SETTINGS, TABLES, CORE_TABLES, validate, upgrade, readJson };
