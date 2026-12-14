/* Écran : Rapports */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;
  let periodKey = 'month';

  const EXPORTS = [
    ['resume', 'Résumé'], ['ventes', 'Ventes'], ['lignes_ventes', 'Détail des ventes (lignes)'],
    ['top_produits', 'Produits les plus vendus'], ['achats', 'Achats'], ['depenses', 'Dépenses'],
  ];

  App.views.reports = {
    title: 'Rapports',
    async render(container) {
      const picker = App.periodPicker(periodKey, () => { periodKey = $('select', picker).value; load(); });
      App.$('#page-actions').appendChild(picker);

      async function load() {
        const range = picker.getRange();
        const [r, top, purchases] = await Promise.all([
          App.api('reports:summary', range),
          App.api('reports:topProducts', { ...range, limit: 20 }),
          App.api('purchases:list', range),
        ]);
        const cls = (v) => (v < 0 ? 'negative' : v > 0 ? 'positive' : '');
        container.innerHTML = `
          <p class="muted">Période du <strong>${App.date(r.period.from)}</strong> au <strong>${App.date(r.period.to)}</strong></p>
          <div class="grid grid-4">
            <div class="card stat"><div class="label">Chiffre d’affaires</div><div class="value">${App.money(r.revenue)}</div><div class="hint">${r.sales_count} vente(s) validée(s)</div></div>
            <div class="card stat ${cls(r.gross_margin)}"><div class="label">Marge brute estimée</div><div class="value">${App.money(r.gross_margin)}</div><div class="hint">CA − coût des marchandises vendues (${App.money(r.cogs)})</div></div>
            <div class="card stat"><div class="label">Dépenses</div><div class="value">${App.money(r.expenses_total)}</div><div class="hint">${r.expenses_count} dépense(s)</div></div>
            <div class="card stat ${cls(r.net_profit)}"><div class="label">Bénéfice estimé</div><div class="value">${App.money(r.net_profit)}</div><div class="hint">Marge brute − dépenses</div></div>
          </div>

          <div class="grid grid-2 mt">
            <div class="card"><h2>Ventes par mode de paiement</h2>
              ${r.by_payment.length ? `<table><thead><tr><th>Mode</th><th class="num">Ventes</th><th class="num">Montant</th></tr></thead>
                <tbody>${r.by_payment.map((p) => `<tr><td>${App.PAYMENT[p.payment_method]}</td><td class="num">${p.count}</td><td class="num">${App.money(p.total)}</td></tr>`).join('')}</tbody></table>`
                : '<p class="muted">Aucune vente.</p>'}
              <p class="small muted">Ventes annulées : ${r.cancelled_count} (${App.money(r.cancelled_amount)}) — non comptées dans le CA.</p>
              <p class="small muted">Panier moyen : ${App.money(r.average_basket)}</p>
            </div>
            <div class="card"><h2>Dépenses par catégorie</h2>
              ${r.expenses_by_category.length ? `<table><tbody>${r.expenses_by_category.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.count}</td><td class="num">${App.money(c.total)}</td></tr>`).join('')}</tbody></table>`
                : '<p class="muted">Aucune dépense.</p>'}
            </div>
          </div>

          <div class="card mt"><h2>Produits les plus vendus</h2>
            ${top.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>Produit</th><th class="num">Quantité vendue</th><th class="num">Ventes</th><th class="num">CA</th><th class="num">Coût</th><th class="num">Marge estimée</th></tr></thead>
              <tbody>${top.map((t, i) => `<tr><td>${i + 1}</td><td>${esc(t.name)}</td><td class="num">${App.qty(t.qty)} ${esc(t.unit)}</td><td class="num">${t.sales_count}</td>
                <td class="num">${App.money(t.revenue)}</td><td class="num">${App.money(t.cogs)}</td><td class="num">${App.money(t.margin)}</td></tr>`).join('')}</tbody></table></div>`
              : '<p class="muted">Aucune vente sur cette période.</p>'}
          </div>

          <div class="card mt"><h2>Achats de marchandises</h2>
            <p>${purchases.length} achat(s) pour un total de <strong>${App.money(r.purchases_total)}</strong>.</p>
            <p class="small muted">Les achats augmentent le stock ; ils ne sont pas déduits directement du bénéfice (voir les règles ci-dessous).</p>
          </div>

          <div class="card mt"><h2>Exporter en CSV (ouvrable dans Excel)</h2>
            <div class="row">${EXPORTS.map(([k, l]) => `<button class="btn export" data-kind="${k}">${l}</button>`).join('')}</div>
            <p class="help">Les fichiers utilisent le point-virgule comme séparateur et la virgule décimale (format français).</p>
          </div>

          <div class="card mt explain"><h2>Comment sont calculés ces totaux ?</h2>
            <dl>
              <dt>Chiffre d’affaires (CA)</dt><dd>Somme des montants des ventes <em>validées</em> dont la date est dans la période. Les ventes annulées sont exclues.</dd>
              <dt>Coût des marchandises vendues</dt><dd>Pour chaque article vendu : quantité × coût d’achat moyen du produit <em>au moment de la vente</em> (enregistré avec la vente).</dd>
              <dt>Marge brute estimée</dt><dd>CA − coût des marchandises vendues. Elle est « estimée » car elle dépend des prix d’achat saisis ; un produit sans prix d’achat compte pour un coût de 0.</dd>
              <dt>Coût d’achat moyen (coût moyen pondéré)</dt><dd>À chaque achat : (stock avant × ancien coût + quantité achetée × coût d’achat) ÷ (stock avant + quantité achetée). Si le stock était nul ou négatif, le nouveau coût est celui de l’achat.</dd>
              <dt>Dépenses</dt><dd>Somme des dépenses datées dans la période (loyer, transport, électricité…). Les dépenses supprimées ne sont pas comptées.</dd>
              <dt>Bénéfice estimé</dt><dd>Marge brute estimée − dépenses. Les pertes de stock (casse, péremption) enregistrées par ajustement ne sont pas incluses.</dd>
              <dt>Achats</dt><dd>Argent sorti pour acheter de la marchandise. Il n’est pas retiré du bénéfice au moment de l’achat car la marchandise reste en stock ; son coût est compté au moment de la vente.</dd>
              <dt>Montants</dt><dd>Tous les montants sont enregistrés en nombres entiers (centièmes de ${esc(App.settings.currency)}) et les quantités en millièmes : il n’y a pas d’erreurs d’arrondi cumulées. Le montant de chaque ligne est arrondi au centième le plus proche.</dd>
            </dl>
          </div>`;
        App.$$('button.export', container).forEach((b) => b.addEventListener('click', async () => {
          App.exportCsv(b.dataset.kind, picker.getRange());
        }));
      }
      await load();
    },
  };
})();
