/* Écran : Produits */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;
  let filter = 'actifs';
  let search = '';

  const MOVEMENT_LABELS = {
    initial: 'Stock initial', vente: 'Vente', annulation_vente: 'Annulation de vente', achat: 'Achat', ajustement: 'Ajustement (inventaire)',
  };
  const FRACTION_UNITS = ['kg', 'g', 'litre'];

  App.views.products = {
    title: 'Produits',
    async render(container, params = {}) {
      if (params.filter) filter = params.filter;
      const canEdit = App.can('produits.gerer');
      if (canEdit) App.setPageActions(`
        <button class="btn" id="p-export">Exporter l’état du stock (CSV)</button>
        <button class="btn primary" id="p-new">Nouveau produit</button>`);
      if (canEdit) $('#p-new').addEventListener('click', () => openForm(null, load));
      if (canEdit) $('#p-export').addEventListener('click', async () => {
        App.exportCsv('stock');
      });

      container.innerHTML = `
        <div class="row" style="margin-bottom:12px">
          <input type="search" id="p-search" class="search" placeholder="Rechercher par nom ou catégorie" value="${esc(search)}">
          <select id="p-filter" aria-label="Filtre">
            <option value="actifs">Produits actifs</option>
            <option value="alerte">Stock faible ou rupture</option>
            <option value="rupture">En rupture uniquement</option>
            <option value="archives">Produits archivés</option>
          </select>
          <span class="spacer"></span><span class="small muted" id="p-count"></span>
        </div>
        <div id="p-value"></div>
        <div id="p-list"></div>`;
      $('#p-filter', container).value = filter;
      let timer;
      $('#p-search', container).addEventListener('input', (e) => { search = e.target.value; clearTimeout(timer); timer = setTimeout(load, 200); });
      $('#p-filter', container).addEventListener('change', (e) => { filter = e.target.value; load(); });

      async function load() {
        const list = await App.api('products:list', { filter, search });
        const target = $('#p-list', container);
        $('#p-count', container).textContent = `${list.length} produit(s)`;
        const val = (price, q) => Units.lineTotal(price || 0, Math.max(q || 0, 0));
        const tCost = list.reduce((a, p) => a + (p.archived ? 0 : val(p.purchase_price, p.stock_qty)), 0);
        const tSale = list.reduce((a, p) => a + (p.archived ? 0 : val(p.sale_price, p.stock_qty)), 0);
        $('#p-value', container).innerHTML = list.length && filter !== 'archives' ? `
          <div class="grid grid-3" style="margin-bottom:12px">
            <div class="card stat"><div class="label">Valeur du stock au prix d’achat</div><div class="value">${App.money(tCost)}</div>
              <div class="hint">${search || filter !== 'actifs' ? 'Produits affichés' : 'Tous les produits actifs'}</div></div>
            <div class="card stat"><div class="label">Valeur du stock au prix de vente</div><div class="value">${App.money(tSale)}</div>
              <div class="hint">Si tout le stock est vendu</div></div>
            <div class="card stat ${tSale - tCost < 0 ? 'negative' : 'positive'}"><div class="label">Marge potentielle</div><div class="value">${App.money(tSale - tCost)}</div>
              <div class="hint">Prix de vente − prix d’achat</div></div>
          </div>` : '';
        if (!list.length) {
          const nothingAtAll = !search && filter === 'actifs' && canEdit;
          target.innerHTML = `<div class="card">${nothingAtAll
            ? App.emptyState('Aucun produit pour le moment', 'Ajoutez vos produits avec leur prix et leur stock pour commencer à vendre.', '<button class="btn primary" id="p-empty-new">Ajouter un produit</button>')
            : App.emptyState('Aucun produit ne correspond', 'Modifiez la recherche ou le filtre.')}</div>`;
          const b = $('#p-empty-new', target);
          if (b) b.addEventListener('click', () => openForm(null, load));
          return;
        }
        target.innerHTML = `
          <div class="table-wrap"><table>
            <thead><tr><th>Produit</th><th>Catégorie</th><th>Unité</th><th class="num">Coût moyen</th><th class="num">Prix de vente</th>
              <th class="num">Stock</th><th class="num">Seuil</th><th class="num">Valeur (achat)</th><th class="num">Valeur (vente)</th><th>État</th><th></th></tr></thead>
            <tbody>${list.map((p) => `
              <tr data-id="${p.id}">
                <td class="name-col"><strong>${esc(p.name)}</strong></td>
                <td>${esc(p.category || '—')}</td>
                <td>${esc(p.unit)}${p.allow_fraction ? ' <span class="small muted">(fractionnable)</span>' : ''}</td>
                <td class="num">${App.money(p.purchase_price)}</td>
                <td class="num">${App.money(p.sale_price)}</td>
                <td class="num"><strong>${App.qty(p.stock_qty)}</strong></td>
                <td class="num">${App.qty(p.alert_qty)}</td>
                <td class="num">${App.money(val(p.purchase_price, p.stock_qty))}</td>
                <td class="num">${App.money(val(p.sale_price, p.stock_qty))}</td>
                <td>${p.archived ? '<span class="badge grey">Archivé</span>' : App.stockBadge(p)}</td>
                <td class="actions-col"><div class="actions">
                  ${!canEdit ? '' : p.archived
                    ? '<button class="btn small restore">Restaurer</button>'
                    : `<button class="btn small edit">Modifier</button>
                       <button class="btn small adjust">Ajuster</button>
                       <button class="btn small history">Mouvements</button>
                       <button class="btn small danger archive">Archiver</button>`}
                </div></td>
              </tr>`).join('')}</tbody>
          </table></div>`;
      }

      const byRow = async (btn) => App.api('products:get', { id: Number(btn.closest('tr').dataset.id) });
      App.on(container, 'click', 'button.edit', async (e, b) => openForm(await byRow(b), load));
      App.on(container, 'click', 'button.adjust', async (e, b) => openAdjust(await byRow(b), load));
      App.on(container, 'click', 'button.history', async (e, b) => openHistory(await byRow(b)));
      App.on(container, 'click', 'button.archive', async (e, b) => {
        const p = await byRow(b);
        const ok = await App.confirm({
          title: 'Archiver le produit',
          message: `<p>« ${esc(p.name)} » ne sera plus proposé à la vente ni dans les achats. Son historique est conservé et vous pourrez le restaurer à tout moment (filtre « Produits archivés »).</p>`,
          confirmText: 'Archiver', danger: true,
        });
        if (!ok) return;
        await App.api('products:archive', { id: p.id });
        App.toast('Produit archivé.', 'success');
        load();
      });
      App.on(container, 'click', 'button.restore', async (e, b) => {
        try {
          await App.api('products:restore', { id: Number(b.closest('tr').dataset.id) });
          App.toast('Produit restauré.', 'success');
          load();
        } catch (_) { /* message affiché */ }
      });

      await load();
      if (params.create && canEdit) openForm(null, load);
    },
  };

  async function openForm(product, onSaved) {
    const [categories, units] = await Promise.all([App.api('products:categories'), App.api('products:units')]);
    const isNew = !product;
    const p = product || { name: '', category: '', unit: 'kg', purchase_price: 0, sale_price: null, alert_qty: 0, allow_fraction: 1 };
    const form = App.html(`
      <form class="form-grid" novalidate>
        <label class="field full"><span class="req">Nom du produit</span><input name="name" maxlength="100" value="${esc(p.name)}" required autofocus></label>
        <label class="field"><span>Catégorie</span><input name="category" maxlength="50" list="cat-list" value="${esc(p.category)}" placeholder="Ex. Céréales">
          <datalist id="cat-list">${categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <label class="field"><span class="req">Unité de vente</span><input name="unit" maxlength="20" list="unit-list" value="${esc(p.unit)}">
          <datalist id="unit-list">${units.map((u) => `<option value="${esc(u)}">`).join('')}</datalist></label>
        <label class="field"><span>Prix d’achat par unité (${esc(App.settings.currency)})</span>
          <input name="purchase_price" inputmode="decimal" value="${p.purchase_price ? Units.moneyToInput(p.purchase_price) : ''}" placeholder="0">
          <span class="help">${isNew ? 'Coût d’achat actuel. Il sera ensuite recalculé (coût moyen) à chaque achat.' : 'Coût moyen pondéré, mis à jour automatiquement à chaque achat.'}</span></label>
        <label class="field"><span class="req">Prix de vente par unité (${esc(App.settings.currency)})</span>
          <input name="sale_price" inputmode="decimal" value="${p.sale_price !== null ? Units.moneyToInput(p.sale_price) : ''}"></label>
        ${isNew ? `<label class="field"><span>Stock initial</span><input name="stock_qty" inputmode="decimal" placeholder="0">
          <span class="help">Quantité déjà en boutique aujourd’hui.</span></label>` : `
          <div class="field"><span class="small muted">Stock actuel</span><div><strong>${App.qty(p.stock_qty)} ${esc(p.unit)}</strong>
          <div class="help">Pour corriger le stock, utilisez « Ajuster le stock » (le motif est conservé).</div></div></div>`}
        <label class="field"><span>Seuil d’alerte</span><input name="alert_qty" inputmode="decimal" value="${p.alert_qty ? Units.qtyToInput(p.alert_qty) : ''}" placeholder="0">
          <span class="help">Le produit est signalé quand le stock descend à ce niveau ou en dessous.</span></label>
        <label class="check full"><input type="checkbox" name="allow_fraction" ${p.allow_fraction ? 'checked' : ''}>
          Vente en quantité fractionnée autorisée (ex. 0,5 kg, 1,25 litre)</label>
        <div class="full notice hidden" id="margin-warn"></div>
      </form>`);
    const m = App.modal({
      title: isNew ? 'Nouveau produit' : `Modifier « ${p.name} »`,
      body: form,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn primary" id="pf-save">${isNew ? 'Ajouter le produit' : 'Enregistrer'}</button>`,
    });
    const unitInput = form.elements.unit;
    unitInput.addEventListener('change', () => {
      if (isNew) form.elements.allow_fraction.checked = FRACTION_UNITS.includes(unitInput.value.trim().toLowerCase());
    });
    const warn = $('#margin-warn', form);
    const checkMargin = () => {
      const pp = Units.parseMoney(form.elements.purchase_price.value || '0');
      const sp = Units.parseMoney(form.elements.sale_price.value);
      const show = pp !== null && sp !== null && sp < pp;
      warn.classList.toggle('hidden', !show);
      warn.classList.toggle('warn', show);
      warn.textContent = show ? 'Attention : le prix de vente est inférieur au prix d’achat (vente à perte).' : '';
    };
    form.elements.purchase_price.addEventListener('input', checkMargin);
    form.elements.sale_price.addEventListener('input', checkMargin);
    form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
    const btn = $('#pf-save', m.el);
    btn.addEventListener('click', save);
    async function save() {
      const data = App.formData(form);
      const saved = await App.submit(form, btn, () => (isNew
        ? App.api('products:create', data, { silent: true })
        : App.api('products:update', { ...data, id: p.id }, { silent: true })));
      if (!saved) return;
      m.close();
      App.toast(isNew ? `Produit « ${saved.name} » ajouté.` : 'Produit enregistré.', 'success');
      onSaved();
    }
  }

  function openAdjust(p, onSaved) {
    const form = App.html(`
      <form novalidate>
        <p>Stock enregistré : <strong>${App.qty(p.stock_qty)} ${esc(p.unit)}</strong></p>
        <div class="form-grid">
          <label class="field"><span class="req">Quantité réellement comptée</span><input name="new_qty" inputmode="decimal" autofocus></label>
          <div class="field"><span class="small muted">Écart</span><div id="adj-diff">—</div></div>
          <label class="field full"><span class="req">Motif</span><input name="note" maxlength="200" placeholder="Ex. inventaire, produit abîmé, perte, erreur de saisie"></label>
        </div>
        <p class="help">L’ajustement est enregistré dans l’historique du produit avec son motif.</p>
      </form>`);
    const m = App.modal({
      title: `Ajuster le stock — ${p.name}`, body: form, size: 'narrow',
      footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="adj-save">Enregistrer l’ajustement</button>',
    });
    form.elements.new_qty.addEventListener('input', () => {
      const q = Units.parseQty(form.elements.new_qty.value);
      $('#adj-diff', form).textContent = q === null ? '—' : `${q - p.stock_qty > 0 ? '+' : ''}${App.qty(q - p.stock_qty)} ${p.unit}`;
    });
    form.addEventListener('submit', (e) => e.preventDefault());
    const btn = $('#adj-save', m.el);
    btn.addEventListener('click', async () => {
      const saved = await App.submit(form, btn, () => App.api('products:adjustStock', { id: p.id, ...App.formData(form) }, { silent: true }));
      if (!saved) return;
      m.close();
      App.toast(`Stock de « ${saved.name} » : ${App.qty(saved.stock_qty)} ${saved.unit}.`, 'success');
      onSaved();
    });
  }

  async function openHistory(p) {
    const moves = await App.api('products:movements', { id: p.id });
    App.modal({
      title: `Mouvements de stock — ${p.name}`,
      size: 'wide',
      body: moves.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Type</th><th class="num">Variation</th><th class="num">Stock après</th><th>Détail</th></tr></thead>
          <tbody>${moves.map((mv) => `<tr><td>${App.date(mv.created_at)}</td><td>${MOVEMENT_LABELS[mv.type] || mv.type}</td>
            <td class="num" style="color:${mv.qty_change < 0 ? 'var(--danger)' : 'var(--primary)'}">${mv.qty_change > 0 ? '+' : ''}${App.qty(mv.qty_change)}</td>
            <td class="num">${App.qty(mv.stock_after)}</td><td>${esc(mv.note)}</td></tr>`).join('')}</tbody>
        </table></div>` : App.emptyState('Aucun mouvement', 'Ce produit n’a encore eu aucun mouvement de stock.'),
      footer: '<button class="btn" data-close>Fermer</button>',
    });
  }
})();
