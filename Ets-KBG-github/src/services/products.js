'use strict';
const { v, audit, UserError, nowLocal, matches, byName, copy, fold } = require('./common');
const { applyMovement } = require('./stock');

const UNITS = ['kg', 'g', 'litre', 'sac', 'pièce', 'paquet', 'sachet', 'carton', 'boîte', 'bouteille', 'bidon', 'régime', 'tas'];

module.exports = function productsService(store) {
  const all = () => store.table('products');

  function getRef(productId) {
    const p = store.find('products', v.id(productId, 'Produit'));
    if (!p) throw new UserError('Produit introuvable.');
    return p;
  }
  const get = (productId) => copy(getRef(productId));

  /**
   * filter : 'actifs' (défaut), 'alerte' (stock ≤ seuil, rupture comprise),
   *          'rupture' (stock ≤ 0), 'archives', 'tous'
   */
  function list({ search = '', filter = 'actifs', category = '' } = {}) {
    return copy(all().filter((p) => {
      if (filter === 'archives' && !p.archived) return false;
      if (filter !== 'archives' && filter !== 'tous' && p.archived) return false;
      if (filter === 'alerte' && !(p.stock_qty <= p.alert_qty)) return false;
      if (filter === 'rupture' && !(p.stock_qty <= 0)) return false;
      if (category && p.category !== category) return false;
      return matches(search, p.name, p.category);
    }).sort(byName).slice(0, 2000));
  }

  function lowStock() {
    return copy(all().filter((p) => !p.archived && p.stock_qty <= p.alert_qty)
      .sort((a, b) => ((b.stock_qty <= 0) - (a.stock_qty <= 0)) || byName(a, b)));
  }

  function categories() {
    return [...new Set(all().map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  }

  function readFields(input) {
    return {
      name: v.text(input.name, 'Nom', { required: true, max: 100 }),
      category: v.text(input.category, 'Catégorie', { max: 50 }),
      unit: v.text(input.unit, 'Unité', { required: true, max: 20 }),
      purchase_price: v.money(input.purchase_price, "Prix d'achat", { required: false }),
      sale_price: v.money(input.sale_price, 'Prix de vente'),
      alert_qty: v.qty(input.alert_qty, "Seuil d'alerte", { required: false, allowZero: true }),
      allow_fraction: v.bool(input.allow_fraction),
    };
  }

  function assertUniqueName(name, exceptId = null) {
    const dup = all().find((p) => !p.archived && p.id !== exceptId && fold(p.name).trim() === fold(name).trim());
    if (dup) throw new UserError(`Un produit actif nommé « ${name} » existe déjà.`);
  }

  function create(input = {}, { demo = false, at = null } = {}) {
    const f = readFields(input);
    const initialStock = v.qty(input.stock_qty, 'Stock initial', { required: false, allowZero: true, fraction: !!f.allow_fraction });
    return store.tx(() => {
      assertUniqueName(f.name);
      const when = at || nowLocal();
      const p = {
        id: store.nextId('products'), ...f, stock_qty: 0, archived: 0, is_demo: demo ? 1 : 0, created_at: when, updated_at: when,
      };
      all().push(p);
      if (initialStock !== 0) applyMovement(store, { productId: p.id, type: 'initial', qtyChange: initialStock, note: 'Stock initial', at: when });
      audit(store, 'produit_cree', 'product', p.id, { nom: f.name });
      return copy(p);
    });
  }

  function update(productId, input = {}) {
    const f = readFields(input);
    return store.tx(() => {
      const p = getRef(productId);
      if (!f.allow_fraction && p.stock_qty % 1000 !== 0) {
        throw new UserError('Le stock actuel contient une fraction : impossible de passer ce produit en vente à l’unité seulement.');
      }
      if (!p.archived) assertUniqueName(f.name, p.id);
      const changes = {};
      for (const k of Object.keys(f)) if (p[k] !== f[k]) changes[k] = { avant: p[k], apres: f[k] };
      Object.assign(p, f, { updated_at: nowLocal() });
      if (Object.keys(changes).length) audit(store, 'produit_modifie', 'product', p.id, changes);
      return copy(p);
    });
  }

  /** Corrige le stock après un inventaire : on indique la quantité réellement comptée. */
  function adjustStock(productId, input = {}) {
    const current = getRef(productId);
    const counted = v.qty(input.new_qty, 'Quantité comptée', { allowZero: true, fraction: !!current.allow_fraction });
    const note = v.text(input.note, 'Motif', { required: true, max: 200 });
    const diff = counted - current.stock_qty;
    if (diff === 0) throw new UserError('La quantité comptée est identique au stock actuel : aucun ajustement nécessaire.');
    return store.tx(() => {
      const p = getRef(productId);
      const before = p.stock_qty;
      applyMovement(store, { productId: p.id, type: 'ajustement', qtyChange: diff, note });
      audit(store, 'stock_ajuste', 'product', p.id, { avant: before, apres: counted, motif: note });
      return copy(p);
    });
  }

  function setArchived(productId, archived) {
    return store.tx(() => {
      const p = getRef(productId);
      if (!archived) assertUniqueName(p.name, p.id);
      p.archived = archived ? 1 : 0;
      p.updated_at = nowLocal();
      audit(store, archived ? 'produit_archive' : 'produit_restaure', 'product', p.id, { nom: p.name });
      return copy(p);
    });
  }

  function movements(productId) {
    const p = getRef(productId);
    return copy(store.table('stock_movements').filter((m) => m.product_id === p.id).sort((a, b) => b.id - a.id).slice(0, 500));
  }

  return {
    UNITS, get, getRef, list, lowStock, categories, create, update, adjustStock, movements,
    archive: (pid) => setArchived(pid, true),
    restore: (pid) => setArchived(pid, false),
  };
};
