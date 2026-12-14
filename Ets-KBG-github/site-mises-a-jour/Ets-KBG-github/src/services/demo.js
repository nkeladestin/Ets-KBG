'use strict';
/*
 * Données de démonstration : chargées uniquement à la demande, marquées
 * is_demo = 1 et préfixées « [DÉMO] » pour être reconnaissables, puis
 * supprimables en un clic depuis les Paramètres.
 */
const { audit, nowLocal, todayLocal, addDays, UserError } = require('./common');

const PREFIX = '[DÉMO] ';

module.exports = function demoService(store, s) {
  function status() {
    const d = store.data;
    const n = ['products', 'sales', 'purchases', 'expenses', 'customers', 'suppliers']
      .reduce((acc, t) => acc + d[t].filter((r) => r.is_demo).length, 0);
    return { loaded: n > 0, rows: n };
  }

  function load() {
    if (status().loaded) throw new UserError('Les données de démonstration sont déjà chargées.');
    const today = todayLocal();
    const at = (daysAgo, hour) => `${addDays(today, -daysAgo)} ${String(hour).padStart(2, '0')}:15:00`;
    const opt = { demo: true };

    store.tx(() => {
      const sup = s.suppliers.create({ name: PREFIX + 'Grossiste du marché central', phone: '+243 810 000 001' }, opt);
      const sup2 = s.suppliers.create({ name: PREFIX + 'Minoterie Kasaï', phone: '+243 820 000 002' }, opt);
      const cust = s.customers.create({ name: PREFIX + 'Maman Josée', phone: '+243 990 000 003', note: 'Cliente fidèle' }, opt);

      const defs = [
        ['Riz parfumé', 'Céréales', 'kg', '2200', '2800', '0', '10', true],
        ['Farine de maïs (sac 25 kg)', 'Farines', 'sac', '38000', '45000', '0', '3', false],
        ['Huile de palme', 'Huiles', 'litre', '3000', '3800', '0', '5', true],
        ['Sucre', 'Épicerie', 'kg', '2500', '3200', '0', '5', true],
        ['Haricots', 'Légumineuses', 'kg', '2700', '3500', '0', '8', true],
        ['Sel (sachet 1 kg)', 'Épicerie', 'sachet', '700', '1000', '0', '10', false],
        ['Sardines en boîte', 'Conserves', 'boîte', '1500', '2000', '0', '12', false],
        ['Savon de ménage', 'Hygiène', 'pièce', '800', '1200', '0', '10', false],
      ];
      const prods = defs.map(([name, category, unit, pp, sp, stock, alert, frac]) => s.products.create({
        name: PREFIX + name, category, unit, purchase_price: pp, sale_price: sp, stock_qty: stock, alert_qty: alert, allow_fraction: frac,
      }, { demo: true, at: at(9, 8) }));
      const [riz, farine, huile, sucre, haricots, sel, sardines, savon] = prods;

      s.purchases.create({
        supplier_id: sup.id, date: addDays(today, -8), reference: 'FAC-DEMO-01',
        items: [
          { product_id: riz.id, qty: '50', unit_cost: '2200' },
          { product_id: huile.id, qty: '20', unit_cost: '3000' },
          { product_id: sucre.id, qty: '25', unit_cost: '2500' },
          { product_id: haricots.id, qty: '30', unit_cost: '2700' },
          { product_id: sel.id, qty: '40', unit_cost: '700' },
          { product_id: sardines.id, qty: '48', unit_cost: '1500' },
          { product_id: savon.id, qty: '6', unit_cost: '800' },
        ],
      }, { demo: true, at: at(8, 9) });
      s.purchases.create({
        supplier_id: sup2.id, date: addDays(today, -7), reference: 'FAC-DEMO-02',
        items: [{ product_id: farine.id, qty: '8', unit_cost: '38000' }],
      }, { demo: true, at: at(7, 10) });

      const sales = [
        [6, 9, [[riz.id, '5'], [huile.id, '2']], 'especes', '25000', cust.id],
        [5, 11, [[farine.id, '1'], [sel.id, '2']], 'mobile_money', null, null],
        [4, 15, [[sucre.id, '2,5'], [sardines.id, '3']], 'especes', '15000', null],
        [3, 10, [[haricots.id, '3'], [riz.id, '2,5']], 'especes', '20000', cust.id],
        [2, 17, [[savon.id, '4'], [huile.id, '1,5']], 'autre', null, null],
        [1, 12, [[riz.id, '10'], [farine.id, '2'], [sel.id, '3']], 'mobile_money', null, cust.id],
        [0, 9, [[sardines.id, '6'], [sucre.id, '1']], 'especes', '20000', null],
      ];
      const created = sales.map(([d, h, items, method, paid, customer]) => s.sales.create({
        items: items.map(([pid, q]) => ({ product_id: pid, qty: q })),
        payment_method: method, amount_paid: paid, customer_id: customer,
      }, { demo: true, at: at(d, h) }));
      // Une vente annulée pour montrer la trace d'annulation
      s.sales.cancel(created[2].id, { reason: 'Exemple : erreur de saisie (démonstration)' });

      const exps = [
        [7, '150000', 'Loyer', 'Loyer du mois (démonstration)'],
        [5, '12000', 'Transport', 'Taxi-bus marchandises (démonstration)'],
        [2, '25000', 'Électricité', 'Facture SNEL (démonstration)'],
        [0, '5000', 'Emballages', 'Sachets (démonstration)'],
      ];
      for (const [d, amount, category, description] of exps) {
        s.expenses.create({ date: addDays(today, -d), amount, category, description }, opt);
      }
      // Marquer aussi l'achat/vente/mouvements (déjà is_demo) et le journal
      audit(store, 'demo_chargee', 'demo', null, { produits: prods.length });
    });
    return status();
  }

  function remove() {
    const result = store.tx(() => {
      const d = store.data;
      const realSaleUses = new Set();
      for (const sale of d.sales) if (!sale.is_demo) for (const it of sale.items) realSaleUses.add(it.product_id);
      for (const p of d.purchases) if (!p.is_demo) for (const it of p.items) realSaleUses.add(it.product_id);
      // Produits de démo utilisés par de VRAIES opérations : on les garde (archivés)
      const kept = new Set(d.products.filter((p) => p.is_demo && realSaleUses.has(p.id)).map((p) => p.id));

      const demoSales = new Set(d.sales.filter((x) => x.is_demo).map((x) => x.id));
      const demoPurchases = new Set(d.purchases.filter((x) => x.is_demo).map((x) => x.id));
      d.sales = d.sales.filter((x) => !x.is_demo);
      d.purchases = d.purchases.filter((x) => !x.is_demo);
      d.expenses = d.expenses.filter((x) => !x.is_demo);
      const removedProducts = new Set(d.products.filter((p) => p.is_demo && !kept.has(p.id)).map((p) => p.id));
      d.stock_movements = d.stock_movements.filter((m) => !(m.ref_type === 'sale' && demoSales.has(m.ref_id))
        && !(m.ref_type === 'purchase' && demoPurchases.has(m.ref_id))
        && !removedProducts.has(m.product_id));
      d.products = d.products.filter((p) => !removedProducts.has(p.id));
      for (const p of d.products) if (kept.has(p.id)) { p.is_demo = 0; p.archived = 1; p.updated_at = nowLocal(); }

      const demoCustomers = new Set(d.customers.filter((c) => c.is_demo).map((c) => c.id));
      for (const sale of d.sales) if (demoCustomers.has(sale.customer_id)) sale.customer_id = null;
      d.customers = d.customers.filter((c) => !c.is_demo);
      const demoSuppliers = new Set(d.suppliers.filter((c) => c.is_demo).map((c) => c.id));
      for (const p of d.purchases) if (demoSuppliers.has(p.supplier_id)) p.supplier_id = null;
      d.suppliers = d.suppliers.filter((c) => !c.is_demo);
      audit(store, 'demo_supprimee', 'demo', null, { produits_supprimes: removedProducts.size, produits_conserves: kept.size });
      return { deleted_products: removedProducts.size, kept_products: kept.size };
    });
    return { ...result, ...status() };
  }

  return { status, load, remove };
};
