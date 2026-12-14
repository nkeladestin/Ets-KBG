/* Écran : Achats (entrées de stock) et fournisseurs */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;
  let tab = 'new';
  let historyPeriod = 'month';
  const draft = { supplier_id: '', date: '', reference: '', note: '', lines: [] };

  App.views.purchases = {
    title: 'Achats et fournisseurs',
    async render(container, params = {}) {
      if (params.tab) tab = params.tab;
      container.innerHTML = `
        <div class="tabs">
          <button data-tab="new" class="${tab === 'new' ? 'active' : ''}">Nouvel achat</button>
          <button data-tab="history" class="${tab === 'history' ? 'active' : ''}">Historique des achats</button>
          <button data-tab="suppliers" class="${tab === 'suppliers' ? 'active' : ''}">Fournisseurs</button>
        </div>
        <div id="pu-tab"></div>`;
      App.on(container, 'click', '.tabs button', (e, b) => { tab = b.dataset.tab; App.navigate('purchases'); });
      const target = $('#pu-tab', container);
      if (tab === 'new') await renderNew(target);
      else if (tab === 'history') await renderHistory(target);
      else await renderSuppliers(target);
    },
  };

  // ---------------- Nouvel achat ----------------
  async function renderNew(root) {
    const [products, suppliers] = await Promise.all([
      App.api('products:list', { filter: 'actifs' }),
      App.api('suppliers:list', {}),
    ]);
    if (!products.length) {
      root.innerHTML = `<div class="card">${App.emptyState('Aucun produit', 'Créez d’abord vos produits dans l’écran Produits.', '<button class="btn primary" id="pu-go">Ajouter un produit</button>')}</div>`;
      $('#pu-go', root).addEventListener('click', () => App.navigate('products', { create: true }));
      return;
    }
    if (!draft.date) draft.date = App.today();
    if (!draft.lines.length) draft.lines.push({ product_id: '', qty: '', unit_cost: '' });
    const productOptions = products.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.unit)})</option>`).join('');

    root.innerHTML = `
      <div class="card">
        <div class="form-grid" style="grid-template-columns: 2fr 1fr 1fr">
          <label class="field"><span>Fournisseur (facultatif)</span>
            <div class="row"><select id="pu-supplier" style="flex:1"><option value="">— Sans fournisseur —</option>
              ${suppliers.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
              <button class="btn small" id="pu-new-supplier" type="button">+ Nouveau</button></div></label>
          <label class="field"><span class="req">Date de l’achat</span><input type="date" id="pu-date" max="${App.today()}"></label>
          <label class="field"><span>Référence / n° de facture</span><input id="pu-ref" maxlength="60"></label>
        </div>
        <h3>Produits reçus</h3>
        <div class="table-wrap"><table>
          <thead><tr><th style="width:40%">Produit</th><th class="num">Quantité</th><th class="num">Coût unitaire (${esc(App.settings.currency)})</th><th class="num">Montant</th><th></th></tr></thead>
          <tbody id="pu-lines"></tbody>
          <tfoot><tr><td colspan="3">Total de l’achat</td><td class="num" id="pu-total">—</td><td></td></tr></tfoot>
        </table></div>
        <div class="row mt"><button class="btn" id="pu-add-line" type="button">+ Ajouter une ligne</button></div>
        <label class="field mt"><span>Remarque</span><input id="pu-note" maxlength="300"></label>
        <div class="form-error hidden" id="pu-error"></div>
        <div class="row mt"><span class="help">À la validation, le stock des produits augmente et leur coût d’achat moyen est recalculé.</span>
          <span class="spacer"></span><button class="btn" id="pu-reset" type="button">Effacer</button>
          <button class="btn primary big" id="pu-validate" type="button">Valider l’achat</button></div>
      </div>`;

    const tbody = $('#pu-lines', root);
    const productById = (id) => products.find((p) => p.id === Number(id));

    function renderLines() {
      tbody.innerHTML = draft.lines.map((l, i) => {
        const p = productById(l.product_id);
        const q = Units.parseQty(l.qty); const c = Units.parseMoney(l.unit_cost);
        return `<tr data-i="${i}">
          <td><select class="l-product" style="width:100%"><option value="">— Choisir —</option>${productOptions}</select>
            ${p ? `<div class="small muted">Stock actuel : ${App.qty(p.stock_qty)} ${esc(p.unit)} · coût moyen ${App.money(p.purchase_price)}</div>` : ''}</td>
          <td class="num"><input class="l-qty" inputmode="decimal" style="width:110px;text-align:right" value="${esc(l.qty)}"></td>
          <td class="num"><input class="l-cost" inputmode="decimal" style="width:140px;text-align:right" value="${esc(l.unit_cost)}"></td>
          <td class="num l-total">${q && c !== null && q > 0 ? App.money(Units.lineTotal(c, q)) : '—'}</td>
          <td><button class="btn small danger l-remove" type="button" aria-label="Retirer la ligne">×</button></td></tr>`;
      }).join('');
      draft.lines.forEach((l, i) => { $(`tr[data-i="${i}"] .l-product`, tbody).value = l.product_id; });
      updateTotal();
    }
    function updateTotal() {
      let total = 0;
      for (const l of draft.lines) {
        const q = Units.parseQty(l.qty); const c = Units.parseMoney(l.unit_cost);
        if (q && c !== null && q > 0 && c >= 0) total += Units.lineTotal(c, q);
      }
      $('#pu-total', root).textContent = App.money(total);
    }

    tbody.addEventListener('change', (e) => {
      if (!e.target.classList.contains('l-product')) return;
      const i = Number(e.target.closest('tr').dataset.i);
      draft.lines[i].product_id = e.target.value;
      const p = productById(e.target.value);
      if (p && !draft.lines[i].unit_cost) draft.lines[i].unit_cost = p.purchase_price ? Units.moneyToInput(p.purchase_price) : '';
      renderLines();
      const qty = $(`tr[data-i="${i}"] .l-qty`, tbody); if (qty) qty.focus();
    });
    tbody.addEventListener('input', (e) => {
      const tr = e.target.closest('tr'); if (!tr) return;
      const l = draft.lines[Number(tr.dataset.i)];
      if (e.target.classList.contains('l-qty')) l.qty = e.target.value;
      if (e.target.classList.contains('l-cost')) l.unit_cost = e.target.value;
      const q = Units.parseQty(l.qty); const c = Units.parseMoney(l.unit_cost);
      $('.l-total', tr).textContent = q && c !== null && q > 0 ? App.money(Units.lineTotal(c, q)) : '—';
      updateTotal();
    });
    App.on(tbody, 'click', '.l-remove', (e, b) => {
      draft.lines.splice(Number(b.closest('tr').dataset.i), 1);
      if (!draft.lines.length) draft.lines.push({ product_id: '', qty: '', unit_cost: '' });
      renderLines();
    });
    $('#pu-add-line', root).addEventListener('click', () => { draft.lines.push({ product_id: '', qty: '', unit_cost: '' }); renderLines(); });

    const bind = (sel, key) => { const el = $(sel, root); el.value = draft[key]; el.addEventListener('input', () => { draft[key] = el.value; }); el.addEventListener('change', () => { draft[key] = el.value; }); };
    bind('#pu-supplier', 'supplier_id'); bind('#pu-date', 'date'); bind('#pu-ref', 'reference'); bind('#pu-note', 'note');

    $('#pu-new-supplier', root).addEventListener('click', () => openContactForm('suppliers', null, (s) => {
      draft.supplier_id = String(s.id);
      renderNew(root);
    }));
    $('#pu-reset', root).addEventListener('click', async () => {
      if (!(await App.confirm({ title: 'Effacer l’achat en cours', message: 'Effacer toutes les lignes saisies ?', confirmText: 'Effacer', danger: true }))) return;
      resetDraft(); renderNew(root);
    });

    const btn = $('#pu-validate', root);
    btn.addEventListener('click', async () => {
      const err = $('#pu-error', root); err.classList.add('hidden');
      const show = (msg) => { err.textContent = msg; err.classList.remove('hidden'); };
      const lines = draft.lines.filter((l) => l.product_id || l.qty || l.unit_cost);
      if (!lines.length) return show('Ajoutez au moins un produit.');
      const missing = lines.find((l) => !l.product_id);
      if (missing) return show('Choisissez le produit de chaque ligne (ou supprimez les lignes vides).');
      const total = $('#pu-total', root).textContent;
      const ok = await App.confirm({
        title: 'Valider l’achat',
        message: `<p>${lines.length} ligne(s), total <strong>${total}</strong>.</p><p>Le stock sera augmenté immédiatement. Un achat validé ne peut pas être modifié : en cas d’erreur, utilisez « Ajuster le stock » dans Produits.</p>`,
        confirmText: 'Valider l’achat',
      });
      if (!ok) return;
      btn.disabled = true;
      try {
        const p = await App.api('purchases:create', {
          supplier_id: draft.supplier_id || null, date: draft.date, reference: draft.reference, note: draft.note,
          items: lines.map((l) => ({ product_id: Number(l.product_id), qty: l.qty, unit_cost: l.unit_cost })),
        }, { silent: true });
        App.toast(`Achat ${p.number} validé (${App.money(p.total)}). Stock mis à jour.`, 'success');
        resetDraft();
        renderNew(root);
      } catch (e) { show(e.message); } finally { btn.disabled = false; }
    });

    renderLines();
  }

  function resetDraft() { draft.supplier_id = ''; draft.date = ''; draft.reference = ''; draft.note = ''; draft.lines = []; }

  // ---------------- Historique ----------------
  async function renderHistory(root) {
    const suppliers = await App.api('suppliers:list', {});
    root.innerHTML = `
      <div class="row" style="margin-bottom:12px"><span id="ph-period"></span>
        <select id="ph-supplier"><option value="">Tous les fournisseurs</option>${suppliers.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
      </div><div id="ph-list"></div>`;
    const picker = App.periodPicker(historyPeriod, () => { historyPeriod = $('select', picker).value; load(); });
    $('#ph-period', root).appendChild(picker);
    $('#ph-supplier', root).addEventListener('change', load);
    async function load() {
      const list = await App.api('purchases:list', { ...picker.getRange(), supplier_id: $('#ph-supplier', root).value || null });
      const target = $('#ph-list', root);
      if (!list.length) { target.innerHTML = `<div class="card">${App.emptyState('Aucun achat sur cette période', 'Enregistrez une entrée de stock dans l’onglet « Nouvel achat ».')}</div>`; return; }
      target.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>N°</th><th>Date</th><th>Fournisseur</th><th>Référence</th><th class="num">Lignes</th><th class="num">Total</th><th></th></tr></thead>
        <tbody>${list.map((p) => `<tr data-id="${p.id}"><td>${esc(p.number)}${p.is_demo ? ' <span class="badge demo">DÉMO</span>' : ''}</td><td>${App.date(p.date)}</td>
          <td>${esc(p.supplier_name || '—')}</td><td>${esc(p.reference || '—')}</td><td class="num">${p.item_count}</td>
          <td class="num">${App.money(p.total)}</td><td><div class="actions"><button class="btn small view">Détails</button></div></td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="5">${list.length} achat(s)</td><td class="num">${App.money(list.reduce((a, p) => a + p.total, 0))}</td><td></td></tr></tfoot>
      </table></div>`;
    }
    App.on(root, 'click', 'button.view', async (e, b) => {
      const p = await App.api('purchases:get', { id: Number(b.closest('tr').dataset.id) });
      App.modal({
        title: `Achat ${p.number}`, size: 'wide',
        body: `<p><strong>Date :</strong> ${App.date(p.date)} · <strong>Fournisseur :</strong> ${esc(p.supplier_name || '—')} · <strong>Référence :</strong> ${esc(p.reference || '—')}<br>
          <span class="muted small">Saisi le ${App.date(p.created_at)}</span>${p.note ? `<br><strong>Remarque :</strong> ${esc(p.note)}` : ''}</p>
          <div class="table-wrap"><table><thead><tr><th>Produit</th><th class="num">Quantité</th><th class="num">Coût unitaire</th><th class="num">Montant</th></tr></thead>
          <tbody>${p.items.map((it) => `<tr><td>${esc(it.product_name)}</td><td class="num">${App.qty(it.qty)} ${esc(it.unit)}</td><td class="num">${App.money(it.unit_cost)}</td><td class="num">${App.money(it.line_total)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="3">Total</td><td class="num">${App.money(p.total)}</td></tr></tfoot></table></div>`,
        footer: '<button class="btn" data-close>Fermer</button>',
      });
    });
    await load();
  }

  // ---------------- Fournisseurs ----------------
  async function renderSuppliers(root) {
    root.innerHTML = `<div class="row" style="margin-bottom:12px">
        <input type="search" class="search" id="sp-search" placeholder="Rechercher un fournisseur">
        <label class="check"><input type="checkbox" id="sp-archived"> Afficher les archivés</label>
        <span class="spacer"></span><button class="btn primary" id="sp-new">Nouveau fournisseur</button></div><div id="sp-list"></div>`;
    App.renderContactList(root, 'suppliers', $('#sp-list', root), $('#sp-search', root), $('#sp-archived', root), $('#sp-new', root));
  }

  // ---------------- Composants partagés clients / fournisseurs ----------------
  const LABELS = {
    customers: { one: 'client', title: 'Client', empty: 'Aucun client enregistré', hint: 'Enregistrer un client est facultatif : une vente peut se faire sans client.' },
    suppliers: { one: 'fournisseur', title: 'Fournisseur', empty: 'Aucun fournisseur enregistré', hint: 'Ajoutez vos fournisseurs pour les associer à vos achats.' },
  };

  function openContactForm(kind, contact, onSaved) {
    const L = LABELS[kind];
    const c = contact || { name: '', phone: '', address: '', note: '' };
    const form = App.html(`<form class="form-grid" novalidate>
      <label class="field full"><span class="req">Nom</span><input name="name" maxlength="100" value="${esc(c.name)}" autofocus></label>
      <label class="field"><span>Téléphone</span><input name="phone" maxlength="40" value="${esc(c.phone)}" placeholder="+243 …"></label>
      <label class="field"><span>Adresse</span><input name="address" maxlength="200" value="${esc(c.address)}"></label>
      <label class="field full"><span>Remarque</span><textarea name="note" maxlength="300">${esc(c.note)}</textarea></label></form>`);
    const m = App.modal({
      title: contact ? `Modifier ${L.one} « ${c.name} »` : `Nouveau ${L.one}`, body: form,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn primary" id="cf-save">Enregistrer</button>`,
    });
    form.addEventListener('submit', (e) => e.preventDefault());
    const btn = $('#cf-save', m.el);
    btn.addEventListener('click', async () => {
      const data = App.formData(form);
      const saved = await App.submit(form, btn, () => (contact
        ? App.api(`${kind}:update`, { ...data, id: c.id }, { silent: true })
        : App.api(`${kind}:create`, data, { silent: true })));
      if (!saved) return;
      m.close();
      App.toast(`${L.title} enregistré.`, 'success');
      onSaved(saved);
    });
  }

  /** Liste réutilisée par les écrans Clients et Fournisseurs. */
  App.renderContactList = (root, kind, target, searchEl, archivedEl, newBtn, { onDetails } = {}) => {
    const L = LABELS[kind];
    async function load() {
      const list = await App.api(`${kind}:list`, { search: searchEl.value, archived: archivedEl.checked });
      if (!list.length) {
        target.innerHTML = `<div class="card">${searchEl.value || archivedEl.checked ? App.emptyState('Aucun résultat', 'Modifiez la recherche.') : App.emptyState(L.empty, L.hint)}</div>`;
        return;
      }
      target.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Nom</th><th>Téléphone</th><th>Adresse</th><th>Remarque</th><th></th></tr></thead>
        <tbody>${list.map((c) => `<tr data-id="${c.id}"><td><strong>${esc(c.name)}</strong>${c.is_demo ? ' <span class="badge demo">DÉMO</span>' : ''}</td>
          <td>${esc(c.phone || '—')}</td><td>${esc(c.address || '—')}</td><td class="small">${esc(c.note || '')}</td>
          <td><div class="actions">${c.archived
            ? '<button class="btn small c-restore">Restaurer</button>'
            : `${onDetails ? '<button class="btn small c-details">Fiche</button>' : ''}<button class="btn small c-edit">Modifier</button><button class="btn small danger c-archive">Archiver</button>`}</div></td></tr>`).join('')}</tbody>
      </table></div>`;
    }
    let timer;
    searchEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 200); });
    archivedEl.addEventListener('change', load);
    newBtn.addEventListener('click', () => openContactForm(kind, null, load));
    const idOf = (b) => Number(b.closest('tr').dataset.id);
    App.on(target, 'click', '.c-edit', async (e, b) => openContactForm(kind, await App.api(`${kind}:get`, { id: idOf(b) }), load));
    App.on(target, 'click', '.c-details', async (e, b) => onDetails(idOf(b)));
    App.on(target, 'click', '.c-archive', async (e, b) => {
      if (!(await App.confirm({ title: `Archiver ce ${L.one}`, message: `Il ne sera plus proposé dans les listes. Son historique est conservé.`, confirmText: 'Archiver', danger: true }))) return;
      await App.api(`${kind}:archive`, { id: idOf(b) }); App.toast(`${L.title} archivé.`, 'success'); load();
    });
    App.on(target, 'click', '.c-restore', async (e, b) => { await App.api(`${kind}:restore`, { id: idOf(b) }); App.toast(`${L.title} restauré.`, 'success'); load(); });
    return load();
  };
  App.openContactForm = openContactForm;
})();
