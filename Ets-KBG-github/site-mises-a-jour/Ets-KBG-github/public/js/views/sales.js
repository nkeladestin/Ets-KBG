/* Écran : Ventes (vente rapide + historique) */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $, $$ } = App;

  // Le panier est conservé si l'on change d'écran puis revient.
  const cart = { items: [], customer_id: '', payment_method: 'especes', amount_paid: '', payment_note: '' };
  let tab = 'new';
  let historyPeriod = 'today';

  App.views.sales = {
    title: 'Ventes',
    async render(container, params = {}) {
      if (params.tab) tab = params.tab;
      container.innerHTML = `
        <div class="tabs" role="tablist">
          <button data-tab="new" class="${tab === 'new' ? 'active' : ''}">Nouvelle vente</button>
          <button data-tab="history" class="${tab === 'history' ? 'active' : ''}">Historique des ventes</button>
        </div>
        <div id="sales-tab"></div>`;
      App.on(container, 'click', '.tabs button', (e, b) => { tab = b.dataset.tab; App.navigate('sales'); });
      const target = $('#sales-tab', container);
      if (tab === 'new') await renderPos(target); else await renderHistory(target);
    },
  };

  // =====================================================================
  // Vente rapide
  // =====================================================================
  async function renderPos(root) {
    const [products, customers] = await Promise.all([
      App.api('products:list', { filter: 'actifs' }),
      App.api('customers:list', {}),
    ]);
    // Mettre à jour prix/stock des articles déjà dans le panier
    cart.items = cart.items
      .map((it) => ({ ...it, product: products.find((p) => p.id === it.product.id) }))
      .filter((it) => it.product);

    if (!products.length) {
      root.innerHTML = `<div class="card">${App.emptyState('Aucun produit à vendre',
        'Ajoutez d’abord vos produits et leur stock dans l’écran Produits.',
        '<button class="btn primary" id="pos-go-products">Ajouter un produit</button>')}</div>`;
      $('#pos-go-products', root).addEventListener('click', () => App.navigate('products', { create: true }));
      return;
    }

    root.innerHTML = `
      <div class="pos">
        <div class="card">
          <div class="pos-search"><input type="search" id="pos-search" placeholder="Rechercher un produit (nom ou catégorie) puis Entrée…" autocomplete="off"></div>
          <div class="help">Cliquez sur un produit pour l’ajouter au panier. Entrée ajoute le premier résultat.</div>
          <div class="product-results" id="pos-results"></div>
        </div>
        <div class="card cart">
          <h2>Panier</h2>
          <div id="cart-lines"></div>
          <div class="total-box"><span>Total à payer</span><span class="amount" id="cart-total">0</span></div>
          <div class="usd-hint" id="cart-usd"></div>
          <div class="form-grid">
            <label class="field full"><span>Client (facultatif)</span>
              <select id="cart-customer"><option value="">— Aucun client —</option>
                ${customers.map((c) => `<option value="${c.id}">${esc(c.name)}${c.phone ? ' · ' + esc(c.phone) : ''}</option>`).join('')}
              </select></label>
            <div class="full">
              <div class="small muted" style="margin-bottom:4px">Mode de paiement</div>
              <div class="pay-methods" id="pay-methods">
                ${Object.entries(App.PAYMENT).map(([k, l]) => `<label data-method="${k}"><input type="radio" name="pm" value="${k}">${l}</label>`).join('')}
              </div>
            </div>
            <label class="field full" id="paid-field"><span>Montant reçu (espèces, facultatif)</span>
              <input type="text" inputmode="decimal" id="cart-paid" placeholder="Laisser vide = montant exact">
              <span class="small paid-warn" id="cart-paid-warn" style="color:var(--danger)"></span></label>
            <label class="field full hidden" id="note-field"><span>Référence / précision (facultatif)</span>
              <input type="text" id="cart-note" maxlength="100" placeholder="Ex. n° de transaction mobile money"></label>
          </div>
          <div class="form-error hidden" id="cart-error"></div>
          <div class="row mt">
            <button class="btn danger" id="cart-clear">Vider le panier</button>
            <span class="spacer"></span>
            <button class="btn primary big" id="cart-validate">Valider la vente</button>
          </div>
        </div>
      </div>`;

    const search = $('#pos-search', root);
    const results = $('#pos-results', root);
    let visible = [];

    function renderResults() {
      const term = search.value.trim().toLowerCase();
      visible = products.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.category || '').toLowerCase().includes(term)).slice(0, 120);
      results.innerHTML = visible.length ? visible.map((p) => `
        <button class="product-tile ${p.stock_qty <= 0 ? 'out' : ''}" data-id="${p.id}">
          <div class="name">${esc(p.name)}</div>
          <div class="price">${App.money(p.sale_price)} / ${esc(p.unit)}</div>
          <div class="stock">Stock : ${App.qty(p.stock_qty)} ${esc(p.unit)} ${p.stock_qty <= 0 ? '· <strong>rupture</strong>' : p.stock_qty <= p.alert_qty ? '· faible' : ''}</div>
        </button>`).join('') : '<div class="muted">Aucun produit ne correspond à la recherche.</div>';
    }

    function addProduct(product) {
      const existing = cart.items.find((it) => it.product.id === product.id);
      if (existing) {
        const q = Units.parseQty(existing.qty) || 0;
        existing.qty = Units.qtyToInput(q + Units.QTY_SCALE);
      } else {
        cart.items.push({ product, qty: '1', price: '' }); // price vide = prix du produit
      }
      renderCart();
      const row = $(`tr[data-id="${product.id}"] .qty-input`, root);
      if (row) { row.focus(); row.select(); }
    }

    // Prix appliqué à la ligne : celui saisi par le caissier, sinon le prix du produit.
    function priceOf(it) {
      if (it.price === undefined || String(it.price).trim() === '') return it.product.sale_price;
      const p = Units.parseMoney(it.price);
      return p === null ? null : p;
    }
    function lineAmount(it) {
      const q = Units.parseQty(it.qty); const p = priceOf(it);
      return q !== null && q > 0 && p !== null && p > 0 ? Units.lineTotal(p, q) : null;
    }
    function priceNote(it) {
      const p = priceOf(it);
      if (p === null || p <= 0 || p === it.product.sale_price) return '';
      const d = p - it.product.sale_price;
      return `Prix produit ${App.money(it.product.sale_price)} · ${d < 0 ? 'rabais −' : 'hausse +'}${App.money(Math.abs(d))}`;
    }
    function computeTotal() {
      let total = 0; let valid = true;
      for (const it of cart.items) {
        const a = lineAmount(it);
        if (a === null) { valid = false; continue; }
        total += a;
      }
      return { total, valid };
    }

    function lineProblem(it) {
      const q = Units.parseQty(it.qty);
      if (q === null || q <= 0) return 'Quantité invalide';
      const p = priceOf(it);
      if (p === null || p <= 0) return 'Prix invalide';
      if (!it.product.allow_fraction && q % Units.QTY_SCALE !== 0) return 'Vente à l’unité : nombre entier';
      if (!App.settings.allow_negative_stock && q > it.product.stock_qty) return `Stock disponible : ${App.qty(it.product.stock_qty)}`;
      return '';
    }

    function renderCart() {
      $('#cart-error', root).classList.add('hidden');
      const lines = $('#cart-lines', root);
      if (!cart.items.length) {
        lines.innerHTML = '<div class="empty small">Le panier est vide.<br>Recherchez un produit à gauche pour l’ajouter.</div>';
      } else {
        lines.innerHTML = `
          <table><thead><tr><th>Produit</th><th class="num">Qté</th><th class="num">Prix</th><th class="num">Montant</th><th></th></tr></thead>
          <tbody>${cart.items.map((it) => {
            const problem = lineProblem(it);
            const a = lineAmount(it);
            const shown = it.price !== undefined && String(it.price).trim() !== '' ? it.price : Units.moneyToInput(it.product.sale_price);
            return `<tr data-id="${it.product.id}">
              <td>${esc(it.product.name)}<div class="small muted price-note">${priceNote(it) || `${App.money(it.product.sale_price)} / ${esc(it.product.unit)}`}</div>
                <div class="small problem" style="color:var(--danger)">${esc(problem)}</div></td>
              <td class="num"><input class="qty-input" type="text" inputmode="decimal" value="${esc(it.qty)}" aria-invalid="${problem ? 'true' : 'false'}" aria-label="Quantité de ${esc(it.product.name)}"></td>
              <td class="num"><input class="price-input ${priceNote(it) ? 'changed' : ''}" type="text" inputmode="decimal" value="${esc(shown)}" title="Prix pour cette vente seulement" aria-label="Prix de ${esc(it.product.name)} pour cette vente"></td>
              <td class="num line-total">${a !== null ? App.money(a) : '—'}</td>
              <td><button class="btn small danger remove" title="Retirer l’article" aria-label="Retirer ${esc(it.product.name)}">×</button></td>
            </tr>`;
          }).join('')}</tbody></table>
          <div class="help">Le prix d’une ligne peut être modifié (rabais ou prix du jour plus élevé) : il ne vaut que pour cette vente, le prix du produit ne change pas.</div>`;
      }
      updateTotals();
    }

    function updateTotals() {
      const { total } = computeTotal();
      $('#cart-total', root).textContent = App.money(total);
      const usd = Units.toUsdCents(total, App.settings.usd_rate);
      $('#cart-usd', root).textContent = usd !== null && total ? '≈ ' + Units.formatUsd(usd) : '';
      const isCash = cart.payment_method === 'especes';
      $('#paid-field', root).classList.toggle('hidden', !isCash);
      $('#note-field', root).classList.toggle('hidden', isCash);
      $$('#pay-methods label', root).forEach((l) => l.classList.toggle('active', l.dataset.method === cart.payment_method));
      // Seul un montant reçu insuffisant ou invalide est signalé (pas de « monnaie à rendre »).
      const warn = $('#cart-paid-warn', root);
      const paidInput = $('#cart-paid', root);
      warn.textContent = ''; paidInput.removeAttribute('aria-invalid');
      if (!cart.amount_paid.trim()) return;
      const paid = Units.parseMoney(cart.amount_paid);
      if (paid === null || paid < 0) { warn.textContent = 'Montant invalide'; paidInput.setAttribute('aria-invalid', 'true'); return; }
      if (paid < total) { warn.textContent = `Il manque ${App.money(total - paid)}`; paidInput.setAttribute('aria-invalid', 'true'); }
    }

    // ----- Événements -----
    search.addEventListener('input', renderResults);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && visible.length) { e.preventDefault(); addProduct(visible[0]); search.select(); }
    });
    App.on(results, 'click', '.product-tile', (e, tile) => {
      const p = products.find((x) => x.id === Number(tile.dataset.id));
      if (p) addProduct(p);
    });
    const linesEl = $('#cart-lines', root);
    linesEl.addEventListener('input', (e) => {
      const isQty = e.target.classList.contains('qty-input');
      const isPrice = e.target.classList.contains('price-input');
      if (!isQty && !isPrice) return;
      const tr = e.target.closest('tr');
      const it = cart.items.find((x) => x.product.id === Number(tr.dataset.id));
      if (isQty) it.qty = e.target.value; else it.price = e.target.value;
      const a = lineAmount(it);
      tr.querySelector('.line-total').textContent = a !== null ? App.money(a) : '—';
      const note = priceNote(it);
      tr.querySelector('.price-note').textContent = note || `${App.money(it.product.sale_price)} / ${it.product.unit}`;
      tr.querySelector('.price-input').classList.toggle('changed', !!note);
      const problem = lineProblem(it);
      e.target.setAttribute('aria-invalid', problem ? 'true' : 'false');
      tr.querySelector('.problem').textContent = problem;
      updateTotals();
    });
    linesEl.addEventListener('focusin', (e) => { if (e.target.classList.contains('price-input')) e.target.select(); });
    linesEl.addEventListener('keydown', (e) => {
      if ((e.target.classList.contains('qty-input') || e.target.classList.contains('price-input')) && e.key === 'Enter') { e.preventDefault(); renderCart(); search.focus(); }
    });
    App.on(linesEl, 'click', '.remove', (e, btn) => {
      const id = Number(btn.closest('tr').dataset.id);
      cart.items = cart.items.filter((x) => x.product.id !== id);
      renderCart();
    });
    App.on($('#pay-methods', root), 'click', 'label', (e, l) => { cart.payment_method = l.dataset.method; updateTotals(); });
    $('#cart-customer', root).value = cart.customer_id;
    $('#cart-customer', root).addEventListener('change', (e) => { cart.customer_id = e.target.value; });
    $('#cart-paid', root).value = cart.amount_paid;
    $('#cart-paid', root).addEventListener('input', (e) => { cart.amount_paid = e.target.value; updateTotals(); });
    $('#cart-note', root).value = cart.payment_note;
    $('#cart-note', root).addEventListener('input', (e) => { cart.payment_note = e.target.value; });

    $('#cart-clear', root).addEventListener('click', async () => {
      if (!cart.items.length) return;
      if (!(await App.confirm({ title: 'Vider le panier', message: 'Retirer tous les articles du panier ?', confirmText: 'Vider', danger: true }))) return;
      resetCart();
      renderCart();
    });

    const validateBtn = $('#cart-validate', root);
    validateBtn.addEventListener('click', async () => {
      const errBox = $('#cart-error', root);
      errBox.classList.add('hidden');
      const showError = (msg) => { errBox.textContent = msg; errBox.classList.remove('hidden'); };
      if (!cart.items.length) return showError('Le panier est vide.');
      const problem = cart.items.map((it) => [it, lineProblem(it)]).find(([, p]) => p);
      if (problem) return showError(`${problem[0].product.name} : ${problem[1]}`);
      validateBtn.disabled = true;
      try {
        const sale = await App.api('sales:create', {
          // le prix n'est envoyé que s'il diffère de celui du produit
          items: cart.items.map((it) => {
            const p = priceOf(it);
            return p !== it.product.sale_price ? { product_id: it.product.id, qty: it.qty, unit_price: it.price } : { product_id: it.product.id, qty: it.qty };
          }),
          payment_method: cart.payment_method,
          amount_paid: cart.payment_method === 'especes' ? cart.amount_paid : null,
          payment_note: cart.payment_method === 'especes' ? '' : cart.payment_note,
          customer_id: cart.customer_id || null,
        }, { silent: true });
        resetCart();
        App.toast(sale.offline_pending
          ? `Vente enregistrée HORS LIGNE (${App.money(sale.total)}) : elle sera envoyée automatiquement au retour de la connexion.`
          : `Vente ${sale.number} enregistrée : ${App.money(sale.total)}`, sale.offline_pending ? 'warning' : 'success', sale.offline_pending ? 7000 : undefined);
        await renderPos(root);
        App.showReceipt(sale);
        if (App.settings.auto_print) App.printSale(sale);
      } catch (err) {
        showError(err.message);
      } finally {
        validateBtn.disabled = false;
      }
    });

    renderResults();
    renderCart();
    search.focus();
  }

  function resetCart() {
    cart.items = []; cart.customer_id = ''; cart.payment_method = 'especes'; cart.amount_paid = ''; cart.payment_note = '';
  }

  // =====================================================================
  // Historique
  // =====================================================================
  async function renderHistory(root) {
    root.innerHTML = `
      <div class="row" style="margin-bottom:12px">
        <span id="h-period"></span>
        <select id="h-status" aria-label="Statut"><option value="">Toutes les ventes</option><option value="validee">Validées</option><option value="annulee">Annulées</option></select>
        <input type="search" id="h-search" class="search" placeholder="N° de vente, client ou produit">
      </div>
      <div id="h-list"></div>`;
    const picker = App.periodPicker(historyPeriod, () => { historyPeriod = $('select', picker).value; load(); });
    $('#h-period', root).appendChild(picker);
    let timer;
    $('#h-search', root).addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    $('#h-status', root).addEventListener('change', load);

    async function load() {
      const list = await App.api('sales:list', { ...picker.getRange(), status: $('#h-status', root).value, search: $('#h-search', root).value });
      const target = $('#h-list', root);
      if (!list.length) {
        target.innerHTML = `<div class="card">${App.emptyState('Aucune vente sur cette période', 'Changez la période ou les filtres, ou enregistrez une vente dans l’onglet « Nouvelle vente ».')}</div>`;
        return;
      }
      const valid = list.filter((s) => s.status === 'validee');
      target.innerHTML = `
        <div class="table-wrap"><table>
          <thead><tr><th>N°</th><th>Date</th><th>Client</th><th>Vendeur</th><th class="num">Articles</th><th>Paiement</th><th class="num">Total</th><th>Statut</th><th></th></tr></thead>
          <tbody>${list.map((s) => `
            <tr class="${s.status === 'annulee' ? 'cancelled' : ''}" data-id="${s.id}">
              <td class="keep">${esc(s.number)}</td><td>${App.date(s.created_at)}</td><td>${esc(s.customer_name || '—')}</td><td>${esc(s.user_name || '—')}</td>
              <td class="num">${s.item_count}</td><td>${App.PAYMENT[s.payment_method]}</td><td class="num">${App.money(s.total)}</td>
              <td class="keep">${s.status === 'annulee' ? '<span class="badge out">Annulée</span>' : '<span class="badge ok">Validée</span>'}${s.is_demo ? ' <span class="badge demo">DÉMO</span>' : ''}</td>
              <td class="keep"><div class="actions">
                <button class="btn small view">Détails / reçu</button>
                ${s.status === 'validee' && App.can('ventes.annuler') ? '<button class="btn small danger cancel">Annuler</button>' : ''}
              </div></td>
            </tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="6">${valid.length} vente(s) validée(s)</td><td class="num">${App.money(valid.reduce((a, s) => a + s.total, 0))}</td><td colspan="2"></td></tr></tfoot>
        </table></div>`;
    }
    App.on(root, 'click', 'button.view', async (e, b) => {
      const sale = await App.api('sales:get', { id: Number(b.closest('tr').dataset.id) });
      showSaleDetails(sale, load);
    });
    App.on(root, 'click', 'button.cancel', async (e, b) => {
      const sale = await App.api('sales:get', { id: Number(b.closest('tr').dataset.id) });
      if (await cancelSale(sale)) load();
    });
    await load();
  }

  async function cancelSale(sale) {
    const reason = await App.confirm({
      title: `Annuler la vente ${sale.number}`,
      message: `<p>La vente de <strong>${App.money(sale.total)}</strong> du ${App.date(sale.created_at)} sera marquée « annulée ». `
        + 'Elle restera visible dans l’historique et les quantités vendues seront remises en stock.</p>'
        + '<p class="notice warn">Pensez à rendre l’argent au client si nécessaire. Cette action ne peut pas être défaite.</p>',
      confirmText: 'Annuler la vente',
      danger: true,
      input: { label: "Motif de l'annulation", required: true, minLength: 3, placeholder: 'Ex. erreur de saisie, client a rendu la marchandise', error: 'Indiquez un motif (au moins 3 caractères).' },
    });
    if (!reason) return false;
    try {
      const updated = await App.api('sales:cancel', { id: sale.id, reason });
      App.toast(`Vente ${updated.number} annulée. Stock rétabli.`, 'success');
      return true;
    } catch (_) { return false; }
  }

  function showSaleDetails(sale, onChange) {
    const m = App.modal({
      title: `Vente ${sale.number}`,
      size: 'wide',
      body: `
        <div class="grid grid-2">
          <div>
            <p><strong>Date :</strong> ${App.date(sale.created_at)}<br>
               <strong>Client :</strong> ${esc(sale.customer_name || '—')}<br>
               ${sale.user_name ? `<strong>Vendeur :</strong> ${esc(sale.user_name)}<br>` : ''}
               <strong>Paiement :</strong> ${App.PAYMENT[sale.payment_method]}${sale.payment_note ? ' — ' + esc(sale.payment_note) : ''}<br>
               <strong>Statut :</strong> ${sale.status === 'annulee' ? `<span class="badge out">Annulée le ${App.date(sale.cancelled_at)}</span><br><strong>Motif :</strong> ${esc(sale.cancel_reason)}` : '<span class="badge ok">Validée</span>'}</p>
            <div class="table-wrap"><table>
              <thead><tr><th>Produit</th><th class="num">Qté</th><th class="num">Prix</th><th class="num">Montant</th></tr></thead>
              <tbody>${sale.items.map((it) => `<tr><td>${esc(it.product_name)}</td><td class="num">${App.qty(it.qty)} ${esc(it.unit)}</td>
                <td class="num">${App.money(it.unit_price)}${it.catalog_price !== undefined && it.catalog_price !== it.unit_price
                  ? `<div class="small muted">prix produit ${App.money(it.catalog_price)} (${it.unit_price < it.catalog_price ? 'rabais' : 'hausse'})</div>` : ''}</td>
                <td class="num">${App.money(it.line_total)}</td></tr>`).join('')}</tbody>
              <tfoot><tr><td colspan="3">Total</td><td class="num">${App.money(sale.total)}</td></tr></tfoot>
            </table></div>
          </div>
          <div>${App.receiptHtml(sale)}</div>
        </div>`,
      footer: `${sale.status === 'validee' && App.can('ventes.annuler') ? '<button class="btn danger" id="d-cancel">Annuler la vente</button><span class="spacer"></span>' : ''}
               <button class="btn" data-close>Fermer</button><button class="btn primary" id="d-receipt">Imprimer le reçu</button>`,
    });
    $('#d-receipt', m.el).addEventListener('click', () => { m.close(); App.showReceipt(sale); });
    const c = $('#d-cancel', m.el);
    if (c) c.addEventListener('click', async () => { if (await cancelSale(sale)) { m.close(); onChange(); } });
  }

  App.showSaleDetails = showSaleDetails;
})();
