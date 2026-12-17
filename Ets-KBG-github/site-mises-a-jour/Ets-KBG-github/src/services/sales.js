'use strict';
const Units = require('../shared/units');
const { v, audit, UserError, nowLocal, periodBounds, matches, copy, clientOpId, offlineWhen, getActor } = require('./common');
const { applyMovement } = require('./stock');

const PAYMENT_METHODS = { especes: 'Espèces', mobile_money: 'Mobile money', autre: 'Autre' };
const saleNumber = (saleId) => 'V-' + String(saleId).padStart(6, '0');

module.exports = function salesService(store, { settings }) {
  function decorate(sale) {
    const out = copy(sale);
    const c = sale.customer_id ? store.find('customers', sale.customer_id) : null;
    out.customer_name = c ? c.name : null;
    out.customer_phone = c ? c.phone : null;
    out.number = saleNumber(sale.id);
    return out;
  }

  function getRef(saleId) {
    const sale = store.find('sales', v.id(saleId, 'Vente'));
    if (!sale) throw new UserError('Vente introuvable.');
    return sale;
  }
  const get = (saleId) => decorate(getRef(saleId));

  /**
   * Enregistre une vente. Le coût est toujours lu dans les données. Le prix de
   * vente aussi, SAUF si le caissier a saisi un autre prix pour cette ligne
   * (prix négocié à la baisse, ou prix du jour plus élevé) : ce prix ne vaut
   * que pour cette vente, le prix du produit n'est jamais modifié. Le prix du
   * catalogue est gardé sur la ligne et l'écart est tracé dans l'historique.
   * Tout ou rien : si une ligne échoue, rien n'est enregistré.
   */
  function create(input = {}, { at = null, demo = false } = {}) {
    const lines = Array.isArray(input.items) ? input.items : [];
    if (!lines.length) throw new UserError('Le panier est vide : ajoutez au moins un produit.');
    if (lines.length > 500) throw new UserError('Trop de lignes dans le panier.');
    const method = String(input.payment_method || '');
    if (!PAYMENT_METHODS[method]) throw new UserError('Choisissez un mode de paiement.');
    const paymentNote = v.text(input.payment_note, 'Précision sur le paiement', { max: 100 });
    const customerId = v.id(input.customer_id, 'Client', { required: false });
    // Vente faite hors ligne sur un appareil, envoyée plus tard : elle a déjà eu lieu,
    // on l'enregistre même si le stock est devenu insuffisant entre-temps (signalé).
    const opId = clientOpId(input.client_op_id);
    const offline = !!input.offline && !!opId;
    const allowNegative = settings.get().allow_negative_stock || offline;

    if (opId) {
      const dup = store.table('sales').find((x) => x.client_op_id === opId);
      if (dup) return decorate(dup); // déjà reçue (renvoi après coupure) : pas de doublon
    }

    return store.tx(() => {
      if (customerId && !store.find('customers', customerId)) throw new UserError('Client introuvable.');
      const merged = new Map();
      for (const line of lines) {
        const pid = v.id(line.product_id, 'Produit');
        const product = store.find('products', pid);
        if (!product) throw new UserError('Un produit du panier est introuvable.');
        if (product.archived) throw new UserError(`Le produit « ${product.name} » est archivé et ne peut plus être vendu.`);
        const q = v.qty(line.qty, `Quantité de ${product.name}`, { fraction: !!product.allow_fraction });
        let price = product.sale_price;
        if (line.unit_price !== undefined && line.unit_price !== null && String(line.unit_price).trim() !== '') {
          price = v.money(line.unit_price, `Prix de ${product.name}`);
          if (price <= 0) throw new UserError(`Le prix de « ${product.name} » doit être supérieur à 0.`);
        }
        const key = `${pid}|${price}`;
        const prev = merged.get(key);
        merged.set(key, { product, price, qty: (prev ? prev.qty : 0) + q });
      }
      // Contrôle du stock sur la quantité totale par produit (toutes lignes confondues)
      const perProduct = new Map();
      for (const m of merged.values()) perProduct.set(m.product.id, (perProduct.get(m.product.id) || 0) + m.qty);
      let total = 0;
      const items = [];
      for (const { product, price, qty } of merged.values()) {
        const totalQty = perProduct.get(product.id);
        if (!allowNegative && totalQty > product.stock_qty) {
          throw new UserError(
            `Stock insuffisant pour « ${product.name} » : ${Units.formatQty(product.stock_qty)} ${product.unit} disponible(s), `
            + `${Units.formatQty(totalQty)} demandé(s).`,
          );
        }
        const lineTotal = Units.lineTotal(price, qty);
        total += lineTotal;
        items.push({ product, price, qty, lineTotal });
      }
      if (total > Units.MAX_MONEY) throw new UserError('Montant total trop élevé.');

      let amountPaid = total;
      if (method === 'especes' && input.amount_paid !== undefined && input.amount_paid !== null && String(input.amount_paid).trim() !== '') {
        amountPaid = v.money(input.amount_paid, 'Montant reçu');
        if (amountPaid < total) throw new UserError('Le montant reçu est inférieur au total à payer.');
      }
      const when = at || (offline && offlineWhen(input.offline_at)) || nowLocal();
      const saleId = store.nextId('sales');
      const sale = {
        id: saleId, created_at: when, client_op_id: opId || undefined, offline: offline ? 1 : undefined,
        received_at: offline ? nowLocal() : undefined, customer_id: customerId, payment_method: method, payment_note: paymentNote,
        total, amount_paid: amountPaid, change_due: amountPaid - total, status: 'validee',
        cancelled_at: null, cancel_reason: null, is_demo: demo ? 1 : 0, printed: [],
        user_id: getActor() ? getActor().id : null, user_name: getActor() ? (getActor().full_name || getActor().username) : null,
        items: items.map((it, i) => ({
          id: i + 1, product_id: it.product.id, product_name: it.product.name, unit: it.product.unit, qty: it.qty,
          unit_price: it.price, catalog_price: it.product.sale_price, unit_cost: it.product.purchase_price, line_total: it.lineTotal,
          // écart total par rapport au prix catalogue (négatif = rabais, positif = hausse)
          price_diff: it.lineTotal - Units.lineTotal(it.product.sale_price, it.qty),
        })),
      };
      store.table('sales').push(sale);
      for (const it of items) {
        applyMovement(store, {
          productId: it.product.id, type: 'vente', qtyChange: -it.qty, refType: 'sale', refId: saleId, note: saleNumber(saleId), at: when,
        });
      }
      audit(store, 'vente_enregistree', 'sale', saleId, { numero: saleNumber(saleId), total, ...(offline ? { hors_ligne: true, faite_le: when } : {}) });
      if (offline) {
        const neg = items.filter((it) => store.find('products', it.product.id).stock_qty < 0);
        if (neg.length) audit(store, 'stock_negatif_apres_vente_hors_ligne', 'sale', saleId, { produits: neg.map((it) => it.product.name) });
      }
      const changed = sale.items.filter((it) => it.unit_price !== it.catalog_price);
      if (changed.length) {
        audit(store, 'prix_modifie_vente', 'sale', saleId, {
          numero: saleNumber(saleId),
          lignes: changed.map((it) => ({ produit: it.product_name, prix_catalogue: it.catalog_price, prix_vente: it.unit_price, ecart: it.price_diff })),
        });
      }
      return decorate(sale);
    });
  }

  /** Annule une vente : elle reste visible (statut « annulée ») et le stock est rétabli. */
  function cancel(saleId, input = {}) {
    const reason = v.text(input.reason, "Motif d'annulation", { required: true, max: 200 });
    if (reason.length < 3) throw new UserError("Indiquez un motif d'annulation un peu plus précis.");
    return store.tx(() => {
      const sale = getRef(saleId);
      if (sale.status === 'annulee') throw new UserError('Cette vente est déjà annulée.');
      const when = nowLocal();
      sale.status = 'annulee';
      sale.cancelled_at = when;
      sale.cancel_reason = reason;
      for (const it of sale.items) {
        applyMovement(store, {
          productId: it.product_id, type: 'annulation_vente', qtyChange: it.qty, refType: 'sale', refId: sale.id,
          note: `Annulation ${saleNumber(sale.id)}`, at: when,
        });
      }
      audit(store, 'vente_annulee', 'sale', sale.id, { numero: saleNumber(sale.id), total: sale.total, motif: reason });
      return decorate(sale);
    });
  }

  /** Note chaque impression du reçu (comme DNK FAST FOOD). */
  function logPrint(saleId) {
    store.tx(() => {
      const sale = getRef(saleId);
      sale.printed = sale.printed || [];
      sale.printed.push(nowLocal());
    });
  }

  function list({ from, to, status = '', search = '', user_id = null } = {}) {
    const b = periodBounds({ from, to });
    const term = String(search || '').trim().replace(/^v-0*/i, '');
    return store.table('sales')
      .filter((s) => s.created_at >= b.start && s.created_at < b.end)
      .filter((s) => (status === 'validee' || status === 'annulee' ? s.status === status : true))
      .filter((s) => (user_id ? s.user_id === Number(user_id) : true))
      .map((s) => decorate(s))
      .filter((s) => !String(search || '').trim()
        || String(s.id) === term
        || matches(search, s.customer_name, ...s.items.map((i) => i.product_name)))
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id - a.id))
      .slice(0, 2000)
      .map((s) => { s.item_count = s.items.length; delete s.items; return s; });
  }

  return { PAYMENT_METHODS, get, create, cancel, list, saleNumber, logPrint };
};
