'use strict';
/* Outils communs aux services : validation, dates, journal des opérations. */

const Units = require('../shared/units');

/** Erreur destinée à être affichée telle quelle à l'utilisateur. */
class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
    this.userFacing = true;
  }
}

const pad = (n) => String(n).padStart(2, '0');

/** Horodatage local "AAAA-MM-JJ HH:MM:SS" (heure de l'ordinateur). */
function nowLocal(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
function todayLocal(date = new Date()) { return nowLocal(date).slice(0, 10); }

function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return todayLocal(new Date(y, m - 1, d + days));
}

/** Période [from, to] incluse -> bornes d'horodatage [début, fin[ */
function periodBounds(period) {
  const p = period || {};
  const from = p.from || todayLocal();
  const to = p.to || from;
  if (!isValidDate(from) || !isValidDate(to)) throw new UserError('La période choisie n’est pas valide.');
  if (from > to) throw new UserError('La date de début doit être avant la date de fin.');
  return { from, to, start: `${from} 00:00:00`, end: `${addDays(to, 1)} 00:00:00` };
}

// ---------- Validation ----------
function text(value, label, { required = false, max = 200 } = {}) {
  const s = value === null || value === undefined ? '' : String(value).trim();
  if (required && !s) throw new UserError(`Le champ « ${label} » est obligatoire.`);
  if (s.length > max) throw new UserError(`Le champ « ${label} » ne doit pas dépasser ${max} caractères.`);
  return s;
}

function money(value, label, { required = true, allowZero = true } = {}) {
  if (value === null || value === undefined || String(value).trim() === '') {
    if (!required) return 0;
    throw new UserError(`Le champ « ${label} » est obligatoire.`);
  }
  const v = Units.parseMoney(value);
  if (v === null) throw new UserError(`« ${label} » : montant invalide (2 décimales au maximum, ex. 2500 ou 12,50).`);
  if (v < 0) throw new UserError(`« ${label} » ne peut pas être négatif.`);
  if (!allowZero && v === 0) throw new UserError(`« ${label} » doit être supérieur à zéro.`);
  if (v > Units.MAX_MONEY) throw new UserError(`« ${label} » est trop grand.`);
  return v;
}

function qty(value, label, { required = true, allowZero = false, allowNegative = false, fraction = true } = {}) {
  if (value === null || value === undefined || String(value).trim() === '') {
    if (!required) return 0;
    throw new UserError(`Le champ « ${label} » est obligatoire.`);
  }
  const v = Units.parseQty(value);
  if (v === null) throw new UserError(`« ${label} » : quantité invalide (3 décimales au maximum, ex. 2 ou 0,5).`);
  if (!allowNegative && v < 0) throw new UserError(`« ${label} » ne peut pas être négatif.`);
  if (!allowZero && v === 0) throw new UserError(`« ${label} » doit être supérieur à zéro.`);
  if (Math.abs(v) > Units.MAX_QTY) throw new UserError(`« ${label} » est trop grand.`);
  if (!fraction && v % Units.QTY_SCALE !== 0) {
    throw new UserError(`« ${label} » doit être un nombre entier pour ce produit (vente à l’unité).`);
  }
  return v;
}

function id(value, label = 'identifiant', { required = true } = {}) {
  if (value === null || value === undefined || value === '') {
    if (!required) return null;
    throw new UserError(`${label} manquant.`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new UserError(`${label} invalide.`);
  return n;
}

function bool(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on' ? 1 : 0;
}

function date(value, label) {
  const s = value ? String(value).trim() : '';
  if (!isValidDate(s)) throw new UserError(`« ${label} » : date invalide.`);
  return s;
}

// ---------- Journal ----------
/** Utilisateur qui fait l'opération en cours (fixé par le serveur autour de chaque action). */
let currentActor = null;
function withActor(user, fn) {
  const prev = currentActor;
  currentActor = user ? { id: user.id, username: user.username, full_name: user.full_name } : null;
  try { return fn(); } finally { currentActor = prev; }
}
const getActor = () => currentActor;

function audit(store, action, entity, entityId, details) {
  if (currentActor && details && typeof details === 'object' && !details.par) details = { ...details, par: currentActor.username };
  store.table('audit_log').push({
    id: store.nextId('audit_log'),
    created_at: nowLocal(),
    action,
    entity,
    entity_id: entityId === undefined ? null : entityId,
    details: typeof details === 'string' ? details : JSON.stringify(details || {}),
  });
}

/** Recherche sans tenir compte des majuscules ni des accents. */
function fold(s) {
  return String(s === null || s === undefined ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function matches(search, ...fields) {
  const term = fold(search).trim();
  if (!term) return true;
  return fields.some((f) => fold(f).includes(term));
}
const byName = (a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
const copy = (o) => (o ? JSON.parse(JSON.stringify(o)) : o);

/** Identifiant d'opération fourni par l'appareil (anti-doublon) : lettres, chiffres, tirets. */
function clientOpId(v) {
  const s = String(v || '').trim();
  return /^[A-Za-z0-9-]{8,64}$/.test(s) ? s : null;
}

/**
 * Date/heure d'une opération faite hors ligne (format local AAAA-MM-JJ HH:MM:SS).
 * Acceptée si elle date de moins de 45 jours et n'est pas dans le futur ; sinon maintenant.
 */
function offlineWhen(v) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s)) return null;
  const norm = s.replace('T', ' ') + (s.length === 16 ? ':00' : '');
  const now = nowLocal();
  const t = Date.parse(norm.replace(' ', 'T'));
  const n = Date.parse(now.replace(' ', 'T'));
  if (!Number.isFinite(t) || t > n + 5 * 60e3 || t < n - 45 * 86400e3) return null;
  return norm;
}

module.exports = { withActor, getActor,
  clientOpId, offlineWhen,
  UserError, nowLocal, todayLocal, isValidDate, addDays, periodBounds,
  v: { text, money, qty, id, bool, date },
  audit, fold, matches, byName, copy,
};
