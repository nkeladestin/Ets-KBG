'use strict';
const Units = require('../shared/units');
const { v, audit, UserError, nowLocal, todayLocal, periodBounds, copy } = require('./common');
const { applyMovement } = require('./stock');

/**
 * Coût moyen pondéré (CMP) après une entrée de stock :
 *   (stock_avant × coût_avant + quantité_achetée × coût_achat) / (stock_avant + quantité_achetée)
 * Si le stock avant achat est nul ou négatif, le nouveau coût est le coût d'achat.
 * Calcul exact en BigInt, arrondi au centième le plus proche.
 */
function weightedAverageCost(stockBefore, costBefore, qtyIn, costIn) {
  if (stockBefore <= 0) return costIn;
  const num = BigInt(stockBefore) * BigInt(costBefore) + BigInt(qtyIn) * BigInt(costIn);
  const den = BigInt(stockBefore + qtyIn);
  return Number((num * 2n + den) / (den * 2n));
}

const purchaseNumber = (pid) => 'A-' + String(pid).padStart(6, '0');

module.exports = function purchasesService(store) {
  function decorate(p) {
    const out = copy(p);
    const s = p.supplier_id ? store.find('suppliers', p.supplier_id) : null;
    out.supplier_name = s ? s.name : null;
    out.number = purchaseNumber(p.id);
    return out;
  }

  function get(purchaseId) {
    const p = store.find('purchases', v.id(purchaseId, 'Achat'));
    if (!p) throw new UserError('Achat introuvable.');
    return decorate(p);
  }

  /** Valide un achat : stock et coût moyen mis à jour dans la même transaction. */
  function create(input = {}, { demo = false, at = null } = {}) {
    const lines = Array.isArray(input.items) ? input.items : [];
    if (!lines.length) throw new UserError('Ajoutez au moins un produit à l’achat.');
    if (lines.length > 500) throw new UserError('Trop de lignes dans cet achat.');
    const supplierId = v.id(input.supplier_id, 'Fournisseur', { required: false });
    const date = input.date ? v.date(input.date, "Date de l'achat") : todayLocal();
    if (date > todayLocal()) throw new UserError("La date de l'achat ne peut pas être dans le futur.");
    const reference = v.text(input.reference, 'Référence / n° de facture', { max: 60 });
    const note = v.text(input.note, 'Remarque', { max: 300 });

    return store.tx(() => {
      if (supplierId && !store.find('suppliers', supplierId)) throw new UserError('Fournisseur introuvable.');
      const items = [];
      let total = 0;
      for (const line of lines) {
        const product = store.find('products', v.id(line.product_id, 'Produit'));
        if (!product) throw new UserError('Un produit de l’achat est introuvable.');
        if (product.archived) throw new UserError(`Le produit « ${product.name} » est archivé. Restaurez-le avant de l’acheter.`);
        const qty = v.qty(line.qty, `Quantité de ${product.name}`, { fraction: !!product.allow_fraction });
        const unitCost = v.money(line.unit_cost, `Coût unitaire de ${product.name}`);
        const lineTotal = Units.lineTotal(unitCost, qty);
        total += lineTotal;
        items.push({ product, qty, unitCost, lineTotal });
      }
      const when = at || nowLocal();
      const purchaseId = store.nextId('purchases');
      const purchase = {
        id: purchaseId, date, created_at: when, supplier_id: supplierId, reference, note, total, is_demo: demo ? 1 : 0,
        items: items.map((it, i) => ({
          id: i + 1, product_id: it.product.id, product_name: it.product.name, unit: it.product.unit,
          qty: it.qty, unit_cost: it.unitCost, line_total: it.lineTotal,
        })),
      };
      store.table('purchases').push(purchase);
      for (const it of items) {
        it.product.purchase_price = weightedAverageCost(it.product.stock_qty, it.product.purchase_price, it.qty, it.unitCost);
        applyMovement(store, {
          productId: it.product.id, type: 'achat', qtyChange: it.qty, refType: 'purchase', refId: purchaseId,
          note: purchaseNumber(purchaseId), at: when,
        });
      }
      audit(store, 'achat_valide', 'purchase', purchaseId, { numero: purchaseNumber(purchaseId), total });
      return decorate(purchase);
    });
  }

  function list({ from, to, supplier_id: supplierId } = {}) {
    const b = periodBounds({ from, to });
    const sid = supplierId ? v.id(supplierId, 'Fournisseur') : null;
    return store.table('purchases')
      .filter((p) => p.date >= b.from && p.date <= b.to && (!sid || p.supplier_id === sid))
      .sort((a, b2) => (a.date < b2.date ? 1 : a.date > b2.date ? -1 : b2.id - a.id))
      .slice(0, 2000)
      .map((p) => { const d = decorate(p); d.item_count = d.items.length; delete d.items; return d; });
  }

  return { get, create, list, weightedAverageCost };
};
