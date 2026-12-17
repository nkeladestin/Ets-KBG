'use strict';
/*
 * Utilisateurs, rôles et autorisations (modèle DNK HOLDINGS).
 * Mots de passe hachés avec scrypt + sel ; « admin / admin » au premier
 * démarrage, changement obligatoire à la première connexion.
 */
const crypto = require('crypto');
const { v, audit, UserError, nowLocal, copy } = require('./common');

const PERMS = {
  'dashboard.voir': 'Voir le tableau de bord',
  'ventes.saisir': 'Enregistrer des ventes et réimprimer les reçus',
  'ventes.annuler': 'Annuler une vente',
  'produits.gerer': 'Créer / modifier les produits et ajuster le stock',
  'achats.gerer': 'Enregistrer les achats et gérer les fournisseurs',
  'clients.gerer': 'Créer / modifier les clients',
  'depenses.gerer': 'Enregistrer les dépenses',
  'rapports.voir': 'Consulter et exporter les rapports',
  'parametres.gerer': 'Modifier les paramètres de la boutique',
  'sauvegardes.gerer': 'Sauvegarder / restaurer, données de démonstration',
  'cloud.gerer': 'Configurer le stockage cloud MongoDB Atlas',
  'utilisateurs.gerer': 'Gérer les utilisateurs',
  'audit.voir': "Consulter l'historique des opérations",
};

const ROLES = {
  admin: { name: 'Administrateur', permissions: Object.keys(PERMS) },
  gerant: {
    name: 'Gérant',
    permissions: ['dashboard.voir', 'ventes.saisir', 'ventes.annuler', 'produits.gerer', 'achats.gerer', 'clients.gerer',
      'depenses.gerer', 'rapports.voir', 'parametres.gerer', 'sauvegardes.gerer', 'audit.voir'],
  },
  caissier: { name: 'Caissier / caissière', permissions: ['ventes.saisir', 'clients.gerer'] },
  magasinier: { name: 'Magasinier', permissions: ['produits.gerer', 'achats.gerer'] },
};

function hashPass(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(password), salt, 64).toString('hex') };
}
function checkPass(password, user) {
  if (!user || !user.salt || !user.hash) return false;
  const h = crypto.scryptSync(String(password), user.salt, 64);
  const ref = Buffer.from(user.hash, 'hex');
  return h.length === ref.length && crypto.timingSafeEqual(h, ref);
}

const out = (u) => ({
  id: u.id, username: u.username, full_name: u.full_name, role: u.role, role_name: (ROLES[u.role] || {}).name || u.role,
  active: !!u.active, must_change: !!u.must_change, last_login: u.last_login || null, created_at: u.created_at,
});

module.exports = function usersService(store) {
  const all = () => store.table('users');

  /** Crée « admin / admin » s'il n'existe encore aucun utilisateur. */
  function ensureAdmin() {
    if (all().length) return false;
    store.tx(() => {
      const when = nowLocal();
      all().push({
        id: store.nextId('users'), username: 'admin', full_name: 'Administrateur', role: 'admin', active: 1, must_change: 1,
        ...hashPass('admin'), created_at: when, updated_at: when,
      });
    });
    return true;
  }

  const findByName = (username) => all().find((u) => u.username.toLowerCase() === String(username || '').trim().toLowerCase());
  const byId = (userId) => all().find((u) => u.id === Number(userId)) || null;
  const can = (user, perm) => !!user && !!ROLES[user.role] && ROLES[user.role].permissions.includes(perm);
  const permissions = (user) => (ROLES[user.role] ? ROLES[user.role].permissions.slice() : []);

  function authenticate(username, password) {
    const u = findByName(username);
    if (!u || !u.active || !checkPass(password, u)) {
      store.tx(() => audit(store, 'connexion_echouee', 'user', u ? u.id : null, { identifiant: String(username || '').slice(0, 40) }));
      return null;
    }
    store.tx(() => {
      u.last_login = nowLocal();
      audit(store, 'connexion', 'user', u.id, { nom: u.username });
    });
    return u;
  }

  function readFields(input, isNew) {
    const username = v.text(input.username, 'Identifiant', { required: true, max: 40 }).toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
      throw new UserError('Identifiant : 3 à 40 caractères, lettres sans accent, chiffres, point, tiret ou souligné.');
    }
    const role = String(input.role || '');
    if (!ROLES[role]) throw new UserError('Choisissez un rôle.');
    const f = { username, full_name: v.text(input.full_name, 'Nom complet', { required: true, max: 80 }), role, active: v.bool(input.active) };
    if (isNew) f.active = 1;
    return f;
  }

  function checkPasswordRules(p) {
    if (String(p || '').length < 6) throw new UserError('Le mot de passe doit contenir au moins 6 caractères.');
  }

  function list() { return all().map(out); }

  function create(input = {}, actor) {
    const f = readFields(input, true);
    checkPasswordRules(input.password);
    return store.tx(() => {
      if (findByName(f.username)) throw new UserError(`L'identifiant « ${f.username} » est déjà utilisé.`);
      const when = nowLocal();
      const u = { id: store.nextId('users'), ...f, must_change: 1, ...hashPass(input.password), created_at: when, updated_at: when };
      all().push(u);
      audit(store, 'utilisateur_cree', 'user', u.id, { nom: u.username, role: u.role, par: actor && actor.username });
      return out(u);
    });
  }

  function update(userId, input = {}, actor) {
    const f = readFields(input, false);
    return store.tx(() => {
      const u = byId(userId);
      if (!u) throw new UserError('Utilisateur introuvable.');
      const other = findByName(f.username);
      if (other && other.id !== u.id) throw new UserError(`L'identifiant « ${f.username} » est déjà utilisé.`);
      const activeAdmins = all().filter((x) => x.active && x.role === 'admin' && x.id !== u.id).length;
      if (u.role === 'admin' && (f.role !== 'admin' || !f.active) && activeAdmins === 0) {
        throw new UserError('Il doit rester au moins un administrateur actif.');
      }
      if (actor && actor.id === u.id && !f.active) throw new UserError('Vous ne pouvez pas désactiver votre propre compte.');
      Object.assign(u, f, { updated_at: nowLocal() });
      audit(store, 'utilisateur_modifie', 'user', u.id, { nom: u.username, role: u.role, actif: !!u.active, par: actor && actor.username });
      return out(u);
    });
  }

  /** Mot de passe provisoire donné par l'administrateur (à changer à la connexion). */
  function resetPassword(userId, password, actor) {
    checkPasswordRules(password);
    return store.tx(() => {
      const u = byId(userId);
      if (!u) throw new UserError('Utilisateur introuvable.');
      Object.assign(u, hashPass(password), { must_change: 1, updated_at: nowLocal() });
      audit(store, 'mot_de_passe_reinitialise', 'user', u.id, { nom: u.username, par: actor && actor.username });
      return out(u);
    });
  }

  function changeOwnPassword(user, current, next) {
    if (!checkPass(current, user)) throw new UserError('Mot de passe actuel incorrect.');
    checkPasswordRules(next);
    if (String(next) === String(current)) throw new UserError('Choisissez un mot de passe différent de l’actuel.');
    store.tx(() => {
      const u = byId(user.id);
      Object.assign(u, hashPass(next), { must_change: 0, updated_at: nowLocal() });
      audit(store, 'mot_de_passe_change', 'user', u.id, { nom: u.username });
    });
  }

  return { PERMS, ROLES, ensureAdmin, authenticate, byId, can, permissions, list, create, update, resetPassword, changeOwnPassword, out, copy };
};

module.exports.PERMS = PERMS;
module.exports.ROLES = ROLES;
