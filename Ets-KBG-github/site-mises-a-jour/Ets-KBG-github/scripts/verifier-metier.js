'use strict';
/*
 * Vérification automatique des règles métier (sans interface).
 *
 *   npm test      (ou : node scripts/verifier-metier.js)
 *
 * Crée des données temporaires, joue des scénarios et vérifie les résultats.
 */
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/db/store');
const { createServices } = require('../src/services');
const backup = require('../src/services/backup');
const Units = require('../src/shared/units');
const { todayLocal } = require('../src/services/common');

const results = [];
function test(name, fn) {
  try { fn(); results.push([true, name]); } catch (err) { results.push([false, name, err]); }
}
const throwsUser = (fn, re) => assert.throws(fn, (e) => e.userFacing === true && (!re || re.test(e.message)));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ets-kbg-test-'));
const dbFile = path.join(dir, 'donnees.json');
let db = new Store(dbFile);
let s = createServices(db);
console.log(`Données de test : ${dbFile}`);

// ---------- Unités ----------
test('Conversion des montants sans erreur d’arrondi', () => {
  assert.equal(Units.parseMoney('2 500'), 250000);
  assert.equal(Units.parseMoney('0,1'), 10);
  assert.equal(Units.parseMoney('12.75'), 1275);
  assert.equal(Units.parseMoney('1,234'), null);
  assert.equal(Units.parseMoney('abc'), null);
  assert.equal(Units.parseQty('0,5'), 500);
  assert.equal(Units.parseQty('1,2345'), null);
  assert.equal(Units.lineTotal(Units.parseMoney('0,1'), 3000) + Units.lineTotal(Units.parseMoney('0,2'), 1000), 50);
  assert.equal(Units.lineTotal(280000, 500), 140000);   // 0,5 kg à 2 800 = 1 400
  assert.equal(Units.lineTotal(333, 500), 167);          // arrondi au centième le plus proche
  assert.equal(Units.formatQty(1250), '1,25');
  assert.equal(Units.formatMoney(250000, 'FC', 0), '2 500 FC');
});

// ---------- Produits ----------
let riz; let sac; let huile;
test('Création de produits avec stock initial', () => {
  riz = s.products.create({ name: 'Riz', category: 'Céréales', unit: 'kg', purchase_price: '2000', sale_price: '2800', stock_qty: '10', alert_qty: '3', allow_fraction: true });
  sac = s.products.create({ name: 'Farine sac', unit: 'sac', purchase_price: '38000', sale_price: '45000', stock_qty: '2', alert_qty: '1', allow_fraction: false });
  huile = s.products.create({ name: 'Huile', unit: 'litre', sale_price: '3800', allow_fraction: true });
  assert.equal(riz.stock_qty, 10000);
  assert.equal(s.products.movements(riz.id).length, 1);
});
test('Validation : nom obligatoire, prix invalide, doublon', () => {
  throwsUser(() => s.products.create({ name: '', unit: 'kg', sale_price: '1' }), /obligatoire/);
  throwsUser(() => s.products.create({ name: 'X', unit: 'kg', sale_price: '-5' }), /négatif/);
  throwsUser(() => s.products.create({ name: 'riz', unit: 'kg', sale_price: '1' }), /existe déjà/);
  throwsUser(() => s.products.create({ name: 'Y', unit: 'sac', sale_price: '1', stock_qty: '1,5', allow_fraction: false }), /entier/);
});

// ---------- Ventes ----------
let vente;
test('Vente avec quantité fractionnée, monnaie rendue, stock déduit', () => {
  vente = s.sales.create({ items: [{ product_id: riz.id, qty: '2,5' }, { product_id: sac.id, qty: '1' }], payment_method: 'especes', amount_paid: '60000' });
  assert.equal(vente.total, 700000 + 4500000);           // 7 000 + 45 000 = 52 000 FC
  assert.equal(vente.change_due, 6000000 - 5200000);      // 8 000 FC rendus
  assert.equal(s.products.get(riz.id).stock_qty, 7500);
  assert.equal(s.products.get(sac.id).stock_qty, 1000);
  assert.equal(vente.items[0].unit_cost, 200000);
});
test('Stock insuffisant : vente refusée et rien n’est enregistré', () => {
  const before = s.sales.list({ from: todayLocal(), to: todayLocal() }).length;
  throwsUser(() => s.sales.create({ items: [{ product_id: riz.id, qty: '1' }, { product_id: sac.id, qty: '5' }], payment_method: 'mobile_money' }), /Stock insuffisant/);
  assert.equal(s.sales.list({ from: todayLocal(), to: todayLocal() }).length, before);
  assert.equal(s.products.get(riz.id).stock_qty, 7500); // transaction annulée
  const onDisk = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  assert.equal(onDisk.products.find((p) => p.id === riz.id).stock_qty, 7500); // rien d'écrit sur le disque
});
test('Produit à l’unité : quantité fractionnée refusée', () => {
  throwsUser(() => s.sales.create({ items: [{ product_id: sac.id, qty: '0,5' }], payment_method: 'especes' }), /entier/);
});
test('Espèces : montant reçu insuffisant refusé', () => {
  throwsUser(() => s.sales.create({ items: [{ product_id: riz.id, qty: '1' }], payment_method: 'especes', amount_paid: '100' }), /inférieur/);
});
test('Stock négatif autorisé seulement si le paramètre est activé', () => {
  const cur = s.settings.get();
  s.settings.update({ ...cur, allow_negative_stock: true });
  const v2 = s.sales.create({ items: [{ product_id: huile.id, qty: '1,5' }], payment_method: 'autre' });
  assert.equal(s.products.get(huile.id).stock_qty, -1500);
  s.sales.cancel(v2.id, { reason: 'Test stock négatif' });
  assert.equal(s.products.get(huile.id).stock_qty, 0);
  s.settings.update({ ...cur, allow_negative_stock: false });
});
test('Annulation : trace conservée et stock rétabli', () => {
  throwsUser(() => s.sales.cancel(vente.id, { reason: '' }), /obligatoire/);
  const c = s.sales.cancel(vente.id, { reason: 'Erreur de caisse' });
  assert.equal(c.status, 'annulee');
  assert.equal(c.cancel_reason, 'Erreur de caisse');
  assert.equal(s.products.get(riz.id).stock_qty, 10000);
  assert.equal(s.products.get(sac.id).stock_qty, 2000);
  throwsUser(() => s.sales.cancel(vente.id, { reason: 'Encore' }), /déjà annulée/);
});

// ---------- Achats ----------
test('Achat : stock augmenté et coût moyen pondéré', () => {
  const sup = s.suppliers.create({ name: 'Grossiste', phone: '+243 810 000 000' });
  const a = s.purchases.create({ supplier_id: sup.id, date: todayLocal(), items: [{ product_id: riz.id, qty: '10', unit_cost: '2400' }] });
  assert.equal(a.total, 2400000);
  const p = s.products.get(riz.id);
  assert.equal(p.stock_qty, 20000);
  assert.equal(p.purchase_price, 220000); // (10×2000 + 10×2400) / 20 = 2 200
  throwsUser(() => s.purchases.create({ items: [] }), /au moins un produit/);
});

// ---------- Ajustement, archivage ----------
test('Ajustement de stock avec motif', () => {
  throwsUser(() => s.products.adjustStock(riz.id, { new_qty: '19', note: '' }), /obligatoire/);
  const p = s.products.adjustStock(riz.id, { new_qty: '19,5', note: 'Inventaire' });
  assert.equal(p.stock_qty, 19500);
  assert.equal(s.products.movements(riz.id)[0].qty_change, -500);
});
test('Produit archivé : non vendable', () => {
  s.products.archive(huile.id);
  throwsUser(() => s.sales.create({ items: [{ product_id: huile.id, qty: '1' }], payment_method: 'especes' }), /archivé/);
  s.products.restore(huile.id);
});

// ---------- Clients, dépenses, rapports ----------
test('Vente associée à un client (facultatif)', () => {
  const c = s.customers.create({ name: 'Maman Josée', phone: '0990000000' });
  s.sales.create({ items: [{ product_id: riz.id, qty: '1' }], payment_method: 'mobile_money', customer_id: c.id });
  const d = s.customers.details(c.id);
  assert.equal(d.stats.sales_count, 1);
  assert.equal(d.stats.total_spent, 280000);
});
test('Dépenses : validation et filtre par période', () => {
  throwsUser(() => s.expenses.create({ date: todayLocal(), amount: '0', category: 'Loyer' }), /supérieur à zéro/);
  s.expenses.create({ date: todayLocal(), amount: '1000', category: 'Transport', description: 'Taxi' });
  const e = s.expenses.create({ date: todayLocal(), amount: '500', category: 'Divers' });
  s.expenses.remove(e.id);
  assert.equal(s.expenses.list({ from: todayLocal(), to: todayLocal() }).length, 1);
});
test('Rapport : CA, marge estimée et bénéfice', () => {
  const r = s.reports.summary({ from: todayLocal(), to: todayLocal() });
  assert.equal(r.sales_count, 1);           // les ventes annulées sont exclues
  assert.equal(r.revenue, 280000);
  assert.equal(r.cogs, 220000);             // coût moyen au moment de la vente
  assert.equal(r.gross_margin, 60000);
  assert.equal(r.expenses_total, 100000);
  assert.equal(r.net_profit, -40000);
  assert.equal(r.cancelled_count, 2);
  const top = s.reports.topProducts({ from: todayLocal(), to: todayLocal() });
  assert.equal(top[0].name, 'Riz');
  for (const kind of ['resume', 'ventes', 'lignes_ventes', 'achats', 'depenses', 'top_produits', 'stock', 'valorisation']) {
    const out = s.reports.exportCsv(kind, { from: todayLocal(), to: todayLocal() }, s);
    assert.ok(out.content.startsWith('﻿'));
    assert.ok(out.filename.endsWith('.csv'));
  }
  throwsUser(() => s.reports.summary({ from: '2026-12-31', to: '2026-01-01' }), /avant/);
});

test('Prix modifié à la caisse : rabais et hausse pour cette vente seulement', () => {
  const prixProduit = s.products.get(riz.id).sale_price;          // 2 800 FC le kg
  const stockAvant = s.products.get(riz.id).stock_qty;
  // Baisse : 2 kg vendus à 2 500 FC au lieu de 2 800 ; client donne 10 000 FC
  const baisse = s.sales.create({ items: [{ product_id: riz.id, qty: '2', unit_price: '2500' }], payment_method: 'especes', amount_paid: '10000' });
  assert.equal(baisse.total, 500000);
  assert.equal(baisse.change_due, 500000);                      // 5 000 FC rendus (et non 4 400)
  assert.equal(baisse.items[0].unit_price, 250000);
  assert.equal(baisse.items[0].catalog_price, prixProduit);
  assert.equal(baisse.items[0].price_diff, -60000);             // rabais 600 FC
  // Hausse : 1 kg vendu 3 000 FC ; le client donne 3 000 : rien à rendre
  const hausse = s.sales.create({ items: [{ product_id: riz.id, qty: '1', unit_price: '3000' }], payment_method: 'especes', amount_paid: '3000' });
  assert.equal(hausse.total, 300000);
  assert.equal(hausse.change_due, 0);
  assert.equal(hausse.items[0].price_diff, 20000);
  // Le prix du produit dans la base n'a pas bougé, le stock oui
  assert.equal(s.products.get(riz.id).sale_price, prixProduit);
  assert.equal(s.products.get(riz.id).stock_qty, stockAvant - 3000);
  // Sans prix saisi : prix du produit
  const normal = s.sales.create({ items: [{ product_id: riz.id, qty: '1' }], payment_method: 'mobile_money' });
  assert.equal(normal.total, prixProduit);
  assert.equal(normal.items[0].price_diff, 0);
  // Prix nul ou invalide refusé
  throwsUser(() => s.sales.create({ items: [{ product_id: riz.id, qty: '1', unit_price: '0' }], payment_method: 'mobile_money' }), /supérieur à 0/);
  throwsUser(() => s.sales.create({ items: [{ product_id: riz.id, qty: '1', unit_price: 'abc' }], payment_method: 'mobile_money' }), /Prix/);
  // Trace dans l'historique + rapport
  const traces = s.audit.list({}).filter((a) => a.action === 'prix_modifie_vente');
  assert.equal(traces.length, 2);
  const r = s.reports.summary({ from: todayLocal(), to: todayLocal() });
  assert.equal(r.price_discounts, 60000);
  assert.equal(r.price_markups, 20000);
  assert.equal(r.price_changed_lines, 2);
  for (const v of [baisse, hausse, normal]) s.sales.cancel(v.id, { reason: 'test prix modifié' });
  assert.equal(s.products.get(riz.id).stock_qty, stockAvant);
});

test('Valorisation du stock : prix d\'achat, prix de vente, marge potentielle', () => {
  const v = s.reports.stockValuation();
  const actifs = s.products.list({ filter: 'actifs' });
  let ec = 0, es = 0;
  for (const p of actifs) {
    const q = Math.max(p.stock_qty, 0);
    ec += Units.lineTotal(p.purchase_price || 0, q);
    es += Units.lineTotal(p.sale_price || 0, q);
  }
  assert.ok(ec > 0 && es > 0);
  assert.equal(v.value_cost, ec);
  assert.equal(v.value_sale, es);
  assert.equal(v.margin, es - ec);
  assert.equal(v.products_count, actifs.length);
  assert.equal(v.by_category.reduce((a, c) => a + c.value_cost, 0), ec);
  assert.equal(v.by_category.reduce((a, c) => a + c.value_sale, 0), es);
  // Un produit en stock sans prix d'achat est signalé et compte pour 0 au coût
  const sansPrix = s.products.create({ name: 'Sel test', unit: 'sachet', sale_price: '500', stock_qty: '4' });
  const v2 = s.reports.stockValuation();
  assert.equal(v2.value_cost, ec);
  assert.equal(v2.value_sale, es + 200000);
  assert.ok(v2.no_cost_count >= 1);
  assert.equal(s.reports.dashboard({ from: todayLocal(), to: todayLocal() }).stock_value.value_sale, v2.value_sale);
  assert.ok(sansPrix.id);
});

// ---------- Démonstration ----------
test('Données de démonstration : chargement puis suppression complète', () => {
  const before = s.reports.summary({ from: todayLocal(), to: todayLocal() });
  s.demo.load();
  assert.ok(s.demo.status().loaded);
  throwsUser(() => s.demo.load(), /déjà/);
  s.demo.remove();
  assert.equal(s.demo.status().loaded, false);
  const after = s.reports.summary({ from: todayLocal(), to: todayLocal() });
  assert.equal(after.revenue, before.revenue);
  assert.equal(s.products.list({ search: 'DÉMO', filter: 'tous' }).length, 0);
});

// ---------- Sauvegarde / restauration ----------
test('Sauvegarde puis restauration', () => {
  const file = path.join(dir, 'sauvegardes', 'test.json');
  backup.writeBackup(db, file);
  const info = backup.inspect(file);
  const nbProduits = db.table('products').length;
  assert.equal(info.products, nbProduits);
  // modification après la sauvegarde
  s.products.create({ name: 'Produit ajouté après sauvegarde', unit: 'pièce', sale_price: '100' });
  db.close();
  backup.replaceDatabaseFile(file, dbFile);
  db = new Store(dbFile);
  s = createServices(db);
  assert.equal(s.products.list({ filter: 'tous' }).length, nbProduits);
  // fichier étranger refusé
  const junk = path.join(dir, 'pas-une-base.json');
  fs.writeFileSync(junk, 'bonjour');
  throwsUser(() => backup.inspect(junk));
  const auto = backup.autoBackup(db, s.settings, path.join(dir, 'sauvegardes'));
  assert.ok(auto && fs.existsSync(auto.path));
  assert.equal(backup.autoBackup(db, s.settings, path.join(dir, 'sauvegardes')), null);
});

test('Fichier abîmé : reprise automatique depuis la copie de secours', () => {
  db.close();
  fs.writeFileSync(dbFile, '{ fichier coupé');
  const again = new Store(dbFile);
  assert.ok(again.recoveredFromBackup);
  assert.ok(again.table('products').length >= 1);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.abime-')));
});

fs.rmSync(dir, { recursive: true, force: true });

let failed = 0;
for (const [ok, name, err] of results) {
  console.log(`${ok ? '✔' : '✘'} ${name}`);
  if (!ok) { failed++; console.log('   ', err && (err.stack || err.message)); }
}
console.log(`\n${results.length - failed}/${results.length} vérifications réussies.`);
process.exit(failed ? 1 : 0);
