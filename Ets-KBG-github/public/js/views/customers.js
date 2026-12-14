/* Écran : Clients */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;

  App.views.customers = {
    title: 'Clients',
    async render(container) {
      container.innerHTML = `<div class="row" style="margin-bottom:12px">
          <input type="search" class="search" id="cu-search" placeholder="Rechercher par nom ou téléphone">
          <label class="check"><input type="checkbox" id="cu-archived"> Afficher les archivés</label>
          <span class="spacer"></span><button class="btn primary" id="cu-new">Nouveau client</button></div>
        <p class="help">Associer un client à une vente est facultatif. La fiche client montre ses achats.</p>
        <div id="cu-list"></div>`;
      await App.renderContactList(container, 'customers', $('#cu-list', container), $('#cu-search', container),
        $('#cu-archived', container), $('#cu-new', container), { onDetails: showDetails });
    },
  };

  async function showDetails(customerId) {
    const c = await App.api('customers:get', { id: customerId });
    const m = App.modal({
      title: `Client : ${c.name}`, size: 'wide',
      body: `
        <div class="grid grid-3">
          <div class="card stat"><div class="label">Ventes validées</div><div class="value">${c.stats.sales_count}</div></div>
          <div class="card stat"><div class="label">Total acheté</div><div class="value">${App.money(c.stats.total_spent)}</div></div>
          <div class="card stat"><div class="label">Dernier achat</div><div class="value" style="font-size:18px">${c.stats.last_sale ? App.date(c.stats.last_sale) : '—'}</div></div>
        </div>
        <p class="mt">${c.phone ? `<strong>Téléphone :</strong> ${esc(c.phone)}<br>` : ''}${c.address ? `<strong>Adresse :</strong> ${esc(c.address)}<br>` : ''}${c.note ? `<strong>Remarque :</strong> ${esc(c.note)}` : ''}</p>
        <h3>20 dernières ventes</h3>
        ${c.recent_sales.length ? `<div class="table-wrap"><table><thead><tr><th>N°</th><th>Date</th><th>Paiement</th><th class="num">Total</th><th>Statut</th><th></th></tr></thead>
          <tbody>${c.recent_sales.map((s) => `<tr class="${s.status === 'annulee' ? 'cancelled' : ''}" data-id="${s.id}"><td class="keep">${esc(s.number)}</td><td>${App.date(s.created_at)}</td>
            <td>${App.PAYMENT[s.payment_method]}</td><td class="num">${App.money(s.total)}</td>
            <td class="keep">${s.status === 'annulee' ? '<span class="badge out">Annulée</span>' : '<span class="badge ok">Validée</span>'}</td>
            <td class="keep"><button class="btn small open-sale">Voir</button></td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted">Aucune vente associée à ce client.</p>'}`,
      footer: '<button class="btn" data-close>Fermer</button>',
    });
    App.on(m.el, 'click', '.open-sale', async (e, b) => {
      const sale = await App.api('sales:get', { id: Number(b.closest('tr').dataset.id) });
      App.showSaleDetails(sale, () => { m.close(); showDetails(customerId); });
    });
  }
})();
