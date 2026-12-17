/* Écran : Dépenses */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;
  let periodKey = 'month';

  App.views.expenses = {
    title: 'Dépenses',
    async render(container) {
      App.setPageActions('<button class="btn primary" id="ex-new">Nouvelle dépense</button>');
      container.innerHTML = `
        <div class="row" style="margin-bottom:12px"><span id="ex-period"></span>
          <select id="ex-cat"><option value="">Toutes les catégories</option></select>
          <span class="spacer"></span><button class="btn" id="ex-export">Exporter (CSV)</button></div>
        <div id="ex-list"></div>`;
      const picker = App.periodPicker(periodKey, () => { periodKey = $('select', picker).value; load(); });
      $('#ex-period', container).appendChild(picker);
      const catSel = $('#ex-cat', container);
      const categories = await App.api('expenses:categories');
      catSel.insertAdjacentHTML('beforeend', categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join(''));
      catSel.addEventListener('change', load);
      $('#ex-new').addEventListener('click', () => openForm(null, categories, load));
      $('#ex-export', container).addEventListener('click', async () => {
        App.exportCsv('depenses', picker.getRange());
      });

      async function load() {
        const list = await App.api('expenses:list', { ...picker.getRange(), category: catSel.value });
        const target = $('#ex-list', container);
        if (!list.length) {
          target.innerHTML = `<div class="card">${App.emptyState('Aucune dépense sur cette période',
            'Enregistrez ici le loyer, le transport, l’électricité, les salaires… Elles sont déduites de la marge pour calculer le bénéfice estimé.',
            '<button class="btn primary" id="ex-empty-new">Ajouter une dépense</button>')}</div>`;
          $('#ex-empty-new', target).addEventListener('click', () => openForm(null, categories, load));
          return;
        }
        const byCat = {};
        for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + e.amount;
        target.innerHTML = `
          <div class="grid" style="grid-template-columns: 2fr 1fr">
            <div class="table-wrap"><table>
              <thead><tr><th>Date</th><th>Catégorie</th><th>Description</th><th class="num">Montant</th><th></th></tr></thead>
              <tbody>${list.map((e) => `<tr data-id="${e.id}"><td>${App.date(e.date)}</td><td>${esc(e.category)}${e.is_demo ? ' <span class="badge demo">DÉMO</span>' : ''}</td>
                <td>${esc(e.description || '—')}</td><td class="num">${App.money(e.amount)}</td>
                <td><div class="actions"><button class="btn small edit">Modifier</button><button class="btn small danger del">Supprimer</button></div></td></tr>`).join('')}</tbody>
              <tfoot><tr><td colspan="3">${list.length} dépense(s)</td><td class="num">${App.money(list.reduce((a, e) => a + e.amount, 0))}</td><td></td></tr></tfoot>
            </table></div>
            <div class="card"><h2>Par catégorie</h2><table>${Object.entries(byCat).sort((a, b) => b[1] - a[1])
              .map(([c, t]) => `<tr><td>${esc(c)}</td><td class="num">${App.money(t)}</td></tr>`).join('')}</table></div>
          </div>`;
        App.$$('button.edit', target).forEach((b) => b.addEventListener('click', () => {
          const exp = list.find((x) => x.id === Number(b.closest('tr').dataset.id));
          openForm(exp, categories, load);
        }));
        App.$$('button.del', target).forEach((b) => b.addEventListener('click', async () => {
          const exp = list.find((x) => x.id === Number(b.closest('tr').dataset.id));
          const ok = await App.confirm({
            title: 'Supprimer la dépense',
            message: `Supprimer la dépense « ${esc(exp.category)} » de <strong>${App.money(exp.amount)}</strong> du ${App.date(exp.date)} ? La suppression est notée dans l’historique des opérations.`,
            confirmText: 'Supprimer', danger: true,
          });
          if (!ok) return;
          await App.api('expenses:delete', { id: exp.id });
          App.toast('Dépense supprimée.', 'success');
          load();
        }));
      }
      await load();
    },
  };

  function openForm(exp, categories, onSaved) {
    const e = exp || { date: App.today(), amount: null, category: '', description: '' };
    const form = App.html(`<form class="form-grid" novalidate>
      <label class="field"><span class="req">Date</span><input type="date" name="date" value="${esc(e.date)}" max="${App.today()}"></label>
      <label class="field"><span class="req">Montant (${esc(App.settings.currency)})</span><input name="amount" inputmode="decimal" value="${e.amount ? Units.moneyToInput(e.amount) : ''}" autofocus></label>
      <label class="field full"><span class="req">Catégorie</span><input name="category" list="exp-cats" maxlength="50" value="${esc(e.category)}" placeholder="Choisir ou saisir une catégorie">
        <datalist id="exp-cats">${categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="field full"><span>Description</span><textarea name="description" maxlength="300">${esc(e.description)}</textarea></label></form>`);
    const m = App.modal({
      title: exp ? 'Modifier la dépense' : 'Nouvelle dépense', body: form,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="exf-save">Enregistrer</button>',
    });
    form.addEventListener('submit', (ev) => ev.preventDefault());
    const btn = $('#exf-save', m.el);
    btn.addEventListener('click', async () => {
      const data = App.formData(form);
      const saved = await App.submit(form, btn, () => (exp
        ? App.api('expenses:update', { ...data, id: exp.id }, { silent: true })
        : App.api('expenses:create', data, { silent: true })));
      if (!saved) return;
      m.close();
      if (saved.offline_pending) App.toast('Dépense enregistrée HORS LIGNE : elle sera envoyée automatiquement au retour de la connexion.', 'warning', 7000);
      else App.toast('Dépense enregistrée.', 'success');
      onSaved();
    });
  }
})();
