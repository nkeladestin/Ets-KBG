/* Écran : Tableau de bord */
(function () {
  'use strict';
  const App = window.App;
  let periodKey = 'month';

  App.views.dashboard = {
    title: 'Tableau de bord',

    async render(container) {
      const picker = App.periodPicker(periodKey, () => { periodKey = picker.$sel.value; load(); });
      picker.$sel = App.$('select', picker);
      App.$('#page-actions').appendChild(picker);
      if (App.can('ventes.saisir')) {
        App.$('#page-actions').insertAdjacentHTML('beforeend', '<button class="btn primary" id="dash-new-sale">Nouvelle vente</button>');
        App.$('#dash-new-sale').addEventListener('click', () => App.navigate('sales'));
      }

      async function load() {
        const range = picker.getRange();
        const d = await App.api('dashboard:get', range);
        if (d.is_empty) {
          container.innerHTML = `
            <div class="card">${App.emptyState(
              'Bienvenue ! Aucune donnée n’est encore enregistrée.',
              'Commencez par ajouter vos produits (avec leur stock), puis enregistrez vos ventes. '
              + 'Vous pouvez aussi charger des données de démonstration pour découvrir l’application : '
              + 'elles sont marquées « [DÉMO] » et se suppriment en un clic dans les Paramètres.',
              `${App.can('produits.gerer') ? '<button class="btn primary" id="empty-add-product">Ajouter mon premier produit</button>' : ''}
               ${App.can('sauvegardes.gerer') ? '<button class="btn" id="empty-demo">Charger des données de démonstration</button>' : ''}`,
            )}</div>`;
          if (App.$('#empty-add-product')) App.$('#empty-add-product').addEventListener('click', () => App.navigate('products', { create: true }));
          if (App.$('#empty-demo')) App.$('#empty-demo').addEventListener('click', async () => {
            const ok = await App.confirm({
              title: 'Données de démonstration',
              message: 'Ajouter des produits, achats, ventes et dépenses fictifs, marqués « [DÉMO] » ? Vous pourrez les supprimer ensuite depuis Paramètres.',
              confirmText: 'Charger la démonstration',
            });
            if (!ok) return;
            await App.api('demo:load');
            App.toast('Données de démonstration chargées.', 'success');
            await App.loadSettings();
            load();
          });
          return;
        }
        const p = d.period;
        const cloudNote = App.can('cloud.gerer') && App.cloudStatus && !App.cloudStatus.configured
          ? `<div class="notice warn" style="margin-bottom:16px">Le stockage cloud n’est pas encore connecté : les données ne sont que sur cet ordinateur.
             <button class="btn small" id="dash-cloud" style="margin-left:8px">Connecter le cloud MongoDB Atlas</button></div>` : '';
        const cls = (v) => (v < 0 ? 'negative' : v > 0 ? 'positive' : '');
        container.innerHTML = cloudNote + `
          <div class="grid grid-4">
            <div class="card stat"><div class="label">Chiffre d’affaires aujourd’hui</div><div class="value">${App.money(d.today.revenue)}</div>
              <div class="hint">${d.today.sales_count} vente(s) aujourd’hui</div></div>
            <div class="card stat"><div class="label">Chiffre d’affaires (période)</div><div class="value">${App.money(p.revenue)}</div>
              <div class="hint">${p.sales_count} vente(s) · panier moyen ${App.money(p.average_basket)}</div></div>
            <div class="card stat"><div class="label">Dépenses (période)</div><div class="value">${App.money(p.expenses_total)}</div>
              <div class="hint">${p.expenses_count} dépense(s)</div></div>
            <div class="card stat ${cls(p.net_profit)}"><div class="label">Bénéfice estimé (période)</div><div class="value">${App.money(p.net_profit)}</div>
              <div class="hint">Marge estimée ${App.money(p.gross_margin)} − dépenses</div></div>
          </div>
          <div class="grid grid-3 mt">
            <div class="card stat"><div class="label">Valeur du stock au prix d’achat</div><div class="value">${App.money(d.stock_value.value_cost)}</div>
              <div class="hint">Ce que le stock actuel vous a coûté${d.stock_value.no_cost_count ? ` · ${d.stock_value.no_cost_count} produit(s) sans prix d’achat` : ''}</div></div>
            <div class="card stat"><div class="label">Valeur du stock au prix de vente</div><div class="value">${App.money(d.stock_value.value_sale)}</div>
              <div class="hint">Ce qu’il rapporterait s’il était tout vendu</div></div>
            <div class="card stat ${cls(d.stock_value.margin)}"><div class="label">Marge potentielle sur le stock</div><div class="value">${App.money(d.stock_value.margin)}</div>
              <div class="hint">${App.can('rapports.voir') ? '<a href="#" id="dash-valo">Voir le détail</a>' : 'Prix de vente − prix d’achat'}</div></div>
          </div>
          <div class="grid grid-2 mt">
            <div class="card">
              <div class="row"><h2>Produits en stock faible ou en rupture</h2><span class="spacer"></span>
                ${d.low_stock_count ? `<span class="badge out">${d.out_of_stock_count} en rupture</span> <span class="badge low">${d.low_stock_count - d.out_of_stock_count} faible(s)</span>` : ''}</div>
              ${d.low_stock.length ? `
                <div class="table-wrap"><table>
                  <thead><tr><th>Produit</th><th class="num">Stock</th><th class="num">Seuil</th><th>État</th></tr></thead>
                  <tbody>${d.low_stock.map((x) => `
                    <tr><td>${App.esc(x.name)}</td><td class="num">${App.qty(x.stock_qty)} ${App.esc(x.unit)}</td>
                    <td class="num">${App.qty(x.alert_qty)}</td><td>${App.stockBadge(x)}</td></tr>`).join('')}
                  </tbody></table></div>
                <div class="row mt"><button class="btn small" id="dash-low">Voir dans Produits</button>
                  <button class="btn small" id="dash-purchase">Enregistrer un achat</button></div>`
                : '<p class="muted">Aucun produit sous son seuil d’alerte.</p>'}
            </div>
            <div class="card">
              <h2>Résumé de la période</h2>
              <table>
                <tr><td>Chiffre d’affaires (ventes validées)</td><td class="num">${App.money(p.revenue)}</td></tr>
                <tr><td>− Coût des marchandises vendues</td><td class="num">${App.money(p.cogs)}</td></tr>
                <tr><td><strong>= Marge brute estimée</strong></td><td class="num"><strong>${App.money(p.gross_margin)}</strong></td></tr>
                <tr><td>− Dépenses</td><td class="num">${App.money(p.expenses_total)}</td></tr>
                <tr><td><strong>= Bénéfice estimé</strong></td><td class="num"><strong>${App.money(p.net_profit)}</strong></td></tr>
                <tr><td class="muted">Achats de marchandises (non déduits)</td><td class="num muted">${App.money(p.purchases_total)}</td></tr>
                <tr><td class="muted">Ventes annulées</td><td class="num muted">${p.cancelled_count} · ${App.money(p.cancelled_amount)}</td></tr>
              </table>
              <p class="help">Le détail des règles de calcul est expliqué dans l’écran Rapports.</p>
            </div>
          </div>`;
        const dv = App.$('#dash-valo');
        if (dv) dv.addEventListener('click', (e) => { e.preventDefault(); App.navigate('reports', { section: 'valorisation' }); });
        const dc = App.$('#dash-cloud');
        if (dc) dc.addEventListener('click', () => App.navigate('settings', { section: 'cloud' }));
        const low = App.$('#dash-low');
        if (low) low.addEventListener('click', () => App.navigate('products', { filter: 'alerte' }));
        const pur = App.$('#dash-purchase');
        if (pur) pur.addEventListener('click', () => App.navigate('purchases'));
      }
      await load();
    },
  };
})();
