'use strict';
/*
 * Rapports et tableau de bord.
 *
 * Règles de calcul (affichées aussi dans l'écran Rapports) :
 *  - Chiffre d'affaires (CA) = somme des totaux des ventes VALIDÉES de la période.
 *    Les ventes annulées sont exclues (et comptées à part).
 *  - Coût des marchandises vendues (CMV) = pour chaque ligne vendue,
 *    quantité × coût d'achat moyen du produit AU MOMENT DE LA VENTE.
 *  - Marge brute estimée = CA − CMV.
 *  - Dépenses = somme des dépenses (non supprimées) datées dans la période.
 *  - Bénéfice estimé = Marge brute estimée − Dépenses.
 *  - Les ACHATS ne sont pas soustraits du bénéfice : ils deviennent du stock.
 *    Leur coût n'entre dans le résultat qu'au moment où la marchandise est vendue (via le CMV).
 *  - Prix modifiés à la caisse : le chiffre d'affaires utilise le prix réellement
 *    encaissé. « Rabais accordés » = Σ (prix catalogue − prix vendu) × qté quand
 *    le prix a baissé ; « Hausses appliquées » = l'inverse quand il a monté.
 *  - Valorisation du stock (à l'instant présent, produits actifs) :
 *    valeur au prix d'achat = Σ stock × coût d'achat moyen ;
 *    valeur au prix de vente = Σ stock × prix de vente ;
 *    marge potentielle = valeur au prix de vente − valeur au prix d'achat.
 *    Un stock négatif compte pour 0.
 */
const Units = require('../shared/units');
const { periodBounds, todayLocal, UserError } = require('./common');

module.exports = function reportsService(store, { settings, products }) {
  const inPeriod = (b) => (s) => s.created_at >= b.start && s.created_at < b.end;
  const validSales = (b) => store.table('sales').filter((s) => s.status === 'validee' && inPeriod(b)(s));
  const expensesIn = (b) => store.table('expenses').filter((e) => !e.deleted_at && e.date >= b.from && e.date <= b.to);
  const chrono = (a, c) => (a.created_at < c.created_at ? -1 : a.created_at > c.created_at ? 1 : a.id - c.id);
  const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
  const cost = (it) => Units.lineTotal(it.unit_cost, it.qty);

  function summary(period) {
    const b = periodBounds(period);
    const sales = validSales(b);
    const cancelled = store.table('sales').filter((s) => s.status === 'annulee' && inPeriod(b)(s));
    const revenue = sum(sales, (s) => s.total);
    // CMV calculé ligne par ligne en entiers (même arrondi que les totaux de ligne)
    const cogs = sum(sales, (s) => sum(s.items, cost));
    const exps = expensesIn(b);
    const purchases = store.table('purchases').filter((p) => p.date >= b.from && p.date <= b.to);
    const payMap = new Map();
    for (const s of sales) {
      const m = payMap.get(s.payment_method) || { payment_method: s.payment_method, count: 0, total: 0 };
      m.count++; m.total += s.total; payMap.set(s.payment_method, m);
    }
    const userMap = new Map();
    for (const s of sales) {
      const k = s.user_id || 0;
      const m = userMap.get(k) || { user_id: s.user_id || null, user_name: s.user_name || 'Non renseigné (ventes antérieures)', count: 0, total: 0 };
      m.count++; m.total += s.total; userMap.set(k, m);
    }
    const catMap = new Map();
    for (const e of exps) {
      const m = catMap.get(e.category) || { category: e.category, count: 0, total: 0 };
      m.count++; m.total += e.amount; catMap.set(e.category, m);
    }
    const expensesTotal = sum(exps, (e) => e.amount);
    const grossMargin = revenue - cogs;
    // Prix modifiés à la caisse (le prix des produits, lui, ne change pas)
    let discounts = 0; let markups = 0; let changedLines = 0;
    for (const s of sales) for (const it of s.items) {
      const d = it.price_diff || 0;
      if (d < 0) discounts -= d; else if (d > 0) markups += d;
      if (it.catalog_price !== undefined && it.unit_price !== it.catalog_price) changedLines++;
    }
    return {
      period: { from: b.from, to: b.to },
      sales_count: sales.length,
      revenue,
      average_basket: sales.length ? Units.divRound(revenue, sales.length) : 0,
      cancelled_count: cancelled.length,
      cancelled_amount: sum(cancelled, (s) => s.total),
      cogs,
      gross_margin: grossMargin,
      expenses_total: expensesTotal,
      expenses_count: exps.length,
      net_profit: grossMargin - expensesTotal,
      purchases_total: sum(purchases, (p) => p.total),
      purchases_count: purchases.length,
      price_discounts: discounts,
      price_markups: markups,
      price_changed_lines: changedLines,
      by_payment: [...payMap.values()].sort((a, c) => c.total - a.total),
      by_user: [...userMap.values()].sort((a, c) => c.total - a.total),
      expenses_by_category: [...catMap.values()].sort((a, c) => c.total - a.total),
    };
  }

  function topProducts(period, limit = 20) {
    const b = periodBounds(period);
    const n = Math.min(Math.max(Number(limit) || 20, 1), 500);
    const map = new Map();
    for (const s of validSales(b)) {
      for (const it of s.items) {
        const p = store.find('products', it.product_id);
        const r = map.get(it.product_id) || {
          product_id: it.product_id, name: p ? p.name : it.product_name, unit: p ? p.unit : it.unit,
          qty: 0, revenue: 0, cogs: 0, sales: new Set(),
        };
        r.qty += it.qty; r.revenue += it.line_total; r.cogs += cost(it); r.sales.add(s.id);
        map.set(it.product_id, r);
      }
    }
    return [...map.values()]
      .map((r) => ({ product_id: r.product_id, name: r.name, unit: r.unit, qty: r.qty, revenue: r.revenue,
        sales_count: r.sales.size, cogs: r.cogs, margin: r.revenue - r.cogs }))
      .sort((a, c) => c.revenue - a.revenue || c.qty - a.qty)
      .slice(0, n);
  }

  // ---------- Valorisation du stock ----------
  function stockValuation() {
    const rows = products.list({ filter: 'actifs' }).map((p) => {
      const qty = Math.max(p.stock_qty || 0, 0);
      const cost = Units.lineTotal(p.purchase_price || 0, qty);
      const sale = Units.lineTotal(p.sale_price || 0, qty);
      return {
        product_id: p.id, name: p.name, category: p.category || 'Sans catégorie', unit: p.unit,
        stock_qty: p.stock_qty || 0, purchase_price: p.purchase_price || 0, sale_price: p.sale_price || 0,
        value_cost: cost, value_sale: sale, margin: sale - cost,
        no_cost: !(p.purchase_price > 0) && qty > 0, negative: (p.stock_qty || 0) < 0,
      };
    });
    const catMap = new Map();
    for (const r of rows) {
      const c = catMap.get(r.category) || { category: r.category, products: 0, value_cost: 0, value_sale: 0, margin: 0 };
      c.products++; c.value_cost += r.value_cost; c.value_sale += r.value_sale; c.margin += r.margin;
      catMap.set(r.category, c);
    }
    const value_cost = sum(rows, (r) => r.value_cost);
    const value_sale = sum(rows, (r) => r.value_sale);
    return {
      date: todayLocal(),
      products_count: rows.length,
      in_stock_count: rows.filter((r) => r.stock_qty > 0).length,
      value_cost, value_sale, margin: value_sale - value_cost,
      // taux de marque potentiel en dixièmes de % (ex. 253 = 25,3 %)
      margin_rate_permille: value_sale > 0 ? Units.divRound((value_sale - value_cost) * 1000, value_sale) : 0,
      no_cost_count: rows.filter((r) => r.no_cost).length,
      negative_count: rows.filter((r) => r.negative).length,
      by_category: [...catMap.values()].sort((a, c) => c.value_cost - a.value_cost),
      products: rows.sort((a, c) => c.value_cost - a.value_cost || c.value_sale - a.value_sale),
    };
  }

  function dashboard(period) {
    const today = todayLocal();
    const todaySummary = summary({ from: today, to: today });
    const low = products.lowStock();
    const counts = {
      products: store.table('products').filter((p) => !p.archived).length,
      sales: store.table('sales').length,
      purchases: store.table('purchases').length,
      expenses: store.table('expenses').filter((e) => !e.deleted_at).length,
    };
    return {
      today: { date: today, revenue: todaySummary.revenue, sales_count: todaySummary.sales_count },
      period: summary(period),
      low_stock: low.slice(0, 50),
      low_stock_count: low.length,
      out_of_stock_count: low.filter((p) => p.stock_qty <= 0).length,
      stock_value: (() => { const v = stockValuation(); return { value_cost: v.value_cost, value_sale: v.value_sale, margin: v.margin, no_cost_count: v.no_cost_count }; })(),
      is_empty: counts.products === 0 && counts.sales === 0 && counts.purchases === 0 && counts.expenses === 0,
      counts,
    };
  }

  // ---------- Export CSV ----------
  // Séparateur « ; » et virgule décimale : s'ouvre directement dans Excel en français.
  function csv(headers, rows) {
    const esc = (val) => {
      const s = val === null || val === undefined ? '' : String(val);
      return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return '﻿' + [headers, ...rows].map((r) => r.map(esc).join(';')).join('\r\n') + '\r\n';
  }

  function exportCsv(kind, period, deps) {
    const s = settings.get();
    const m = (minor) => Units.moneyToCsv(minor, s.money_decimals);
    const q = (milli) => Units.qtyToInput(milli);
    const b = periodBounds(period);
    const suffix = `${b.from}_au_${b.to}`;
    const pm = { especes: 'Espèces', mobile_money: 'Mobile money', autre: 'Autre' };

    switch (kind) {
      case 'resume': {
        const r = summary(period);
        const rows = [
          ['Période', `${b.from} au ${b.to}`],
          ['Nombre de ventes validées', r.sales_count],
          [`Chiffre d'affaires (${s.currency})`, m(r.revenue)],
          [`Panier moyen (${s.currency})`, m(r.average_basket)],
          [`Coût des marchandises vendues (${s.currency})`, m(r.cogs)],
          [`Marge brute estimée (${s.currency})`, m(r.gross_margin)],
          [`Dépenses (${s.currency})`, m(r.expenses_total)],
          [`Bénéfice estimé (${s.currency})`, m(r.net_profit)],
          [`Achats de marchandises (${s.currency}) — non déduits du bénéfice`, m(r.purchases_total)],
          ['Ventes annulées (nombre)', r.cancelled_count],
          [`Ventes annulées (${s.currency})`, m(r.cancelled_amount)],
          ...r.by_payment.map((p) => [`Encaissé en ${pm[p.payment_method] || p.payment_method} (${s.currency})`, m(p.total)]),
        ];
        return { filename: `resume_${suffix}.csv`, content: csv(['Indicateur', 'Valeur'], rows) };
      }
      case 'ventes': {
        const cust = (id) => { const c = id ? store.find('customers', id) : null; return c ? c.name : ''; };
        const rows = store.table('sales').filter(inPeriod(b)).sort(chrono).map((r) => ({ ...r, customer_name: cust(r.customer_id) })).map((r) => [
          'V-' + String(r.id).padStart(6, '0'), r.created_at, r.status === 'validee' ? 'Validée' : 'Annulée',
          r.customer_name || '', pm[r.payment_method], m(r.total), m(r.amount_paid),
          r.cancel_reason || '',
        ]);
        return {
          filename: `ventes_${suffix}.csv`,
          content: csv(['Numéro', 'Date', 'Statut', 'Client', 'Paiement', `Total (${s.currency})`, `Reçu (${s.currency})`, "Motif d'annulation"], rows),
        };
      }
      case 'lignes_ventes': {
        const flat = [];
        for (const sale of store.table('sales').filter(inPeriod(b)).sort(chrono)) {
          for (const it of sale.items) flat.push({ ...it, sale_id: sale.id, created_at: sale.created_at, status: sale.status });
        }
        const rows = flat.map((r) => [
          'V-' + String(r.sale_id).padStart(6, '0'), r.created_at, r.status === 'validee' ? 'Validée' : 'Annulée',
          r.product_name, q(r.qty), r.unit, m(r.unit_price), m(r.line_total), m(r.unit_cost),
          m(r.catalog_price !== undefined ? r.catalog_price : r.unit_price), m(r.price_diff || 0),
        ]);
        return {
          filename: `lignes_ventes_${suffix}.csv`,
          content: csv(['Vente', 'Date', 'Statut', 'Produit', 'Quantité', 'Unité', `Prix unitaire (${s.currency})`, `Montant (${s.currency})`, `Coût unitaire (${s.currency})`,
            `Prix catalogue (${s.currency})`, `Écart de prix (${s.currency})`], rows),
        };
      }
      case 'achats': {
        const flat = [];
        for (const p of store.table('purchases').filter((x) => x.date >= b.from && x.date <= b.to)) {
          const sup = p.supplier_id ? store.find('suppliers', p.supplier_id) : null;
          for (const it of p.items) flat.push({ ...it, id: p.id, date: p.date, reference: p.reference, supplier_name: sup ? sup.name : '' });
        }
        flat.sort((a, c) => (a.date < c.date ? -1 : a.date > c.date ? 1 : a.id - c.id));
        const rows = flat.map((r) => [
          'A-' + String(r.id).padStart(6, '0'), r.date, r.supplier_name || '', r.reference, r.product_name,
          q(r.qty), r.unit, m(r.unit_cost), m(r.line_total),
        ]);
        return {
          filename: `achats_${suffix}.csv`,
          content: csv(['Achat', 'Date', 'Fournisseur', 'Référence', 'Produit', 'Quantité', 'Unité', `Coût unitaire (${s.currency})`, `Montant (${s.currency})`], rows),
        };
      }
      case 'depenses': {
        const rows = deps.expenses.list(period).map((e) => [e.date, e.category, e.description, m(e.amount)]);
        return { filename: `depenses_${suffix}.csv`, content: csv(['Date', 'Catégorie', 'Description', `Montant (${s.currency})`], rows) };
      }
      case 'top_produits': {
        const rows = topProducts(period, 500).map((r, i) => [i + 1, r.name, q(r.qty), r.unit, r.sales_count, m(r.revenue), m(r.cogs), m(r.margin)]);
        return {
          filename: `produits_plus_vendus_${suffix}.csv`,
          content: csv(['Rang', 'Produit', 'Quantité vendue', 'Unité', 'Nombre de ventes', `CA (${s.currency})`, `Coût (${s.currency})`, `Marge estimée (${s.currency})`], rows),
        };
      }
      case 'stock': {
        const rows = products.list({ filter: 'actifs' }).map((p) => [
          p.name, p.category, p.unit, q(p.stock_qty), q(p.alert_qty), m(p.purchase_price), m(p.sale_price),
          m(Units.lineTotal(p.purchase_price || 0, Math.max(p.stock_qty, 0))),
          m(Units.lineTotal(p.sale_price || 0, Math.max(p.stock_qty, 0))),
          p.stock_qty <= 0 ? 'Rupture' : p.stock_qty <= p.alert_qty ? 'Stock faible' : 'OK',
        ]);
        return {
          filename: `etat_du_stock_${todayLocal()}.csv`,
          content: csv(['Produit', 'Catégorie', 'Unité', 'Stock', "Seuil d'alerte", `Coût moyen (${s.currency})`, `Prix de vente (${s.currency})`, `Valeur du stock au coût (${s.currency})`, `Valeur du stock au prix de vente (${s.currency})`, 'État'], rows),
        };
      }
      case 'valorisation': {
        const v = stockValuation();
        const rows = v.products.map((r) => [
          r.name, r.category, r.unit, q(r.stock_qty), m(r.purchase_price), m(r.sale_price),
          m(r.value_cost), m(r.value_sale), m(r.margin), r.no_cost ? "Prix d'achat manquant" : r.negative ? 'Stock négatif (compté 0)' : '',
        ]);
        rows.push([]);
        rows.push(['TOTAL', '', '', '', '', '', m(v.value_cost), m(v.value_sale), m(v.margin), '']);
        return {
          filename: `valorisation_du_stock_${v.date}.csv`,
          content: csv(['Produit', 'Catégorie', 'Unité', 'Stock', `Coût d'achat moyen (${s.currency})`, `Prix de vente (${s.currency})`,
            `Valeur au prix d'achat (${s.currency})`, `Valeur au prix de vente (${s.currency})`, `Marge potentielle (${s.currency})`, 'Remarque'], rows),
        };
      }
      default:
        throw new UserError('Type de rapport inconnu.');
    }
  }

  return { summary, topProducts, dashboard, stockValuation, exportCsv };
};
