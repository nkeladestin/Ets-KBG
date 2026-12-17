/* Écran : Rapports */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;
  let periodKey = 'month';

  const EXPORTS = [
    ['resume', 'Résumé'], ['ventes', 'Ventes'], ['lignes_ventes', 'Détail des ventes (lignes)'],
    ['top_produits', 'Produits les plus vendus'], ['valorisation', 'Valorisation du stock'], ['achats', 'Achats'], ['depenses', 'Dépenses'],
  ];

  App.views.reports = {
    title: 'Rapports',
    async render(container, params = {}) {
      const picker = App.periodPicker(periodKey, () => { periodKey = $('select', picker).value; load(); });
      App.$('#page-actions').appendChild(picker);

      async function load() {
        const range = picker.getRange();
        const [r, top, purchases, v] = await Promise.all([
          App.api('reports:summary', range),
          App.api('reports:topProducts', { ...range, limit: 20 }),
          App.api('purchases:list', range),
          App.api('reports:stockValuation'),
        ]);
        const pct = (pm) => (pm / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %';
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
              ${r.price_changed_lines ? `<p class="small muted">Prix modifiés à la caisse : ${r.price_changed_lines} ligne(s) —
                rabais accordés <strong>${App.money(r.price_discounts)}</strong>, hausses appliquées <strong>${App.money(r.price_markups)}</strong>
                (déjà compris dans le CA ; le prix des produits n’a pas changé).</p>` : ''}
            </div>
            <div class="card"><h2>Dépenses par catégorie</h2>
              ${r.expenses_by_category.length ? `<table><tbody>${r.expenses_by_category.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.count}</td><td class="num">${App.money(c.total)}</td></tr>`).join('')}</tbody></table>`
                : '<p class="muted">Aucune dépense.</p>'}
            </div>
          </div>

          <div class="card mt"><h2>Ventes par vendeur</h2>
            ${(r.by_user || []).length ? `<table><thead><tr><th>Vendeur</th><th class="num">Ventes</th><th class="num">Montant</th></tr></thead>
              <tbody>${r.by_user.map((u) => `<tr><td>${esc(u.user_name)}</td><td class="num">${u.count}</td><td class="num">${App.money(u.total)}</td></tr>`).join('')}</tbody></table>`
              : '<p class="muted">Aucune vente.</p>'}
          </div>

          <div class="card mt"><h2>Produits les plus vendus</h2>
            ${top.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>Produit</th><th class="num">Quantité vendue</th><th class="num">Ventes</th><th class="num">CA</th><th class="num">Coût</th><th class="num">Marge estimée</th></tr></thead>
              <tbody>${top.map((t, i) => `<tr><td>${i + 1}</td><td>${esc(t.name)}</td><td class="num">${App.qty(t.qty)} ${esc(t.unit)}</td><td class="num">${t.sales_count}</td>
                <td class="num">${App.money(t.revenue)}</td><td class="num">${App.money(t.cogs)}</td><td class="num">${App.money(t.margin)}</td></tr>`).join('')}</tbody></table></div>`
              : '<p class="muted">Aucune vente sur cette période.</p>'}
          </div>

          <div class="card mt" id="valorisation"><div class="row"><h2>Valorisation du stock</h2><span class="spacer"></span>
              <span class="small muted">Au ${App.date(v.date)} · stock actuel (ne dépend pas de la période)</span></div>
            <div class="grid grid-3">
              <div class="card stat"><div class="label">Au prix d’achat</div><div class="value">${App.money(v.value_cost)}</div><div class="hint">Stock × coût d’achat moyen</div></div>
              <div class="card stat"><div class="label">Au prix de vente</div><div class="value">${App.money(v.value_sale)}</div><div class="hint">Stock × prix de vente</div></div>
              <div class="card stat ${cls(v.margin)}"><div class="label">Marge potentielle</div><div class="value">${App.money(v.margin)}</div><div class="hint">${pct(v.margin_rate_permille)} du prix de vente</div></div>
            </div>
            <p class="small muted">${v.in_stock_count} produit(s) en stock sur ${v.products_count} actif(s).
              ${v.no_cost_count ? `<strong>${v.no_cost_count} produit(s) en stock sans prix d’achat</strong> (comptés à 0 dans la valeur d’achat).` : ''}
              ${v.negative_count ? `${v.negative_count} produit(s) en stock négatif (comptés à 0).` : ''}</p>
            ${v.by_category.length ? `<h3>Par catégorie</h3><div class="table-wrap"><table><thead><tr><th>Catégorie</th><th class="num">Produits</th><th class="num">Valeur (achat)</th><th class="num">Valeur (vente)</th><th class="num">Marge potentielle</th></tr></thead>
              <tbody>${v.by_category.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${c.products}</td><td class="num">${App.money(c.value_cost)}</td><td class="num">${App.money(c.value_sale)}</td><td class="num">${App.money(c.margin)}</td></tr>`).join('')}
              <tr><td><strong>Total</strong></td><td class="num"><strong>${v.products_count}</strong></td><td class="num"><strong>${App.money(v.value_cost)}</strong></td><td class="num"><strong>${App.money(v.value_sale)}</strong></td><td class="num"><strong>${App.money(v.margin)}</strong></td></tr></tbody></table></div>` : ''}
            ${v.products.some((x) => x.stock_qty > 0) ? `<h3>Par produit (les plus grosses valeurs)</h3><div class="table-wrap"><table><thead><tr><th>Produit</th><th class="num">Stock</th><th class="num">Coût moyen</th><th class="num">Prix de vente</th><th class="num">Valeur (achat)</th><th class="num">Valeur (vente)</th><th class="num">Marge potentielle</th></tr></thead>
              <tbody>${v.products.filter((x) => x.stock_qty > 0).slice(0, 30).map((x) => `<tr><td>${esc(x.name)}${x.no_cost ? ' <span class="badge low">sans prix d’achat</span>' : ''}</td><td class="num">${App.qty(x.stock_qty)} ${esc(x.unit)}</td><td class="num">${App.money(x.purchase_price)}</td><td class="num">${App.money(x.sale_price)}</td><td class="num">${App.money(x.value_cost)}</td><td class="num">${App.money(x.value_sale)}</td><td class="num">${App.money(x.margin)}</td></tr>`).join('')}</tbody></table></div>
              <p class="help">Liste complète : bouton « Valorisation du stock » dans l’export CSV ci-dessous.</p>` : ''}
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
              <dt>Prix modifiés à la caisse</dt><dd>Le caissier peut vendre un article à un autre prix que celui du produit (prix négocié à la baisse ou prix du jour plus élevé). Le chiffre d’affaires utilise le prix réellement encaissé ; le prix enregistré du produit ne change pas. Chaque modification est notée dans l’historique.</dd>
              <dt>Valorisation du stock</dt><dd>Calculée sur le stock <em>actuel</em> des produits actifs. Valeur au prix d’achat = stock × coût d’achat moyen (pondéré) ; valeur au prix de vente = stock × prix de vente affiché ; marge potentielle = différence entre les deux. Un stock négatif compte pour 0 et un produit sans prix d’achat a une valeur d’achat de 0.</dd>
              <dt>Achats</dt><dd>Argent sorti pour acheter de la marchandise. Il n’est pas retiré du bénéfice au moment de l’achat car la marchandise reste en stock ; son coût est compté au moment de la vente.</dd>
              <dt>Montants</dt><dd>Tous les montants sont enregistrés en nombres entiers (centièmes de ${esc(App.settings.currency)}) et les quantités en millièmes : il n’y a pas d’erreurs d’arrondi cumulées. Le montant de chaque ligne est arrondi au centième le plus proche.</dd>
            </dl>
          </div>`;
        App.$$('button.export', container).forEach((b) => b.addEventListener('click', async () => {
          App.exportCsv(b.dataset.kind, picker.getRange());
        }));
      }
      await load();
      if (params.section === 'valorisation') { const el = App.$('#valorisation', container); if (el) el.scrollIntoView({ behavior: 'smooth' }); }
    },
  };
})();
