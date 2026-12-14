'use strict';
const { v, audit, UserError, nowLocal, todayLocal, periodBounds, copy, clientOpId } = require('./common');

const DEFAULT_CATEGORIES = ['Loyer', 'Électricité', 'Eau', 'Transport', 'Salaires', 'Taxes', 'Emballages', 'Entretien', 'Communication', 'Divers'];

module.exports = function expensesService(store) {
  function getRef(expenseId) {
    const e = store.find('expenses', v.id(expenseId, 'Dépense'));
    if (!e || e.deleted_at) throw new UserError('Dépense introuvable.');
    return e;
  }
  const get = (expenseId) => copy(getRef(expenseId));

  function readFields(input) {
    const date = v.date(input.date, 'Date');
    if (date > todayLocal()) throw new UserError('La date de la dépense ne peut pas être dans le futur.');
    return {
      date,
      amount: v.money(input.amount, 'Montant', { allowZero: false }),
      category: v.text(input.category, 'Catégorie', { required: true, max: 50 }),
      description: v.text(input.description, 'Description', { max: 300 }),
    };
  }

  function create(input = {}, { demo = false } = {}) {
    const f = readFields(input);
    const opId = clientOpId(input.client_op_id);
    if (opId) {
      const dup = store.table('expenses').find((x) => x.client_op_id === opId);
      if (dup) return copy(dup); // déjà reçue : pas de doublon
    }
    return store.tx(() => {
      const when = nowLocal();
      const e = { id: store.nextId('expenses'), ...f, client_op_id: opId || undefined, offline: input.offline && opId ? 1 : undefined, deleted_at: null, is_demo: demo ? 1 : 0, created_at: when, updated_at: when };
      store.table('expenses').push(e);
      audit(store, 'depense_ajoutee', 'expense', e.id, f);
      return copy(e);
    });
  }

  function update(expenseId, input = {}) {
    const f = readFields(input);
    return store.tx(() => {
      const e = getRef(expenseId);
      const before = { date: e.date, amount: e.amount, category: e.category };
      Object.assign(e, f, { updated_at: nowLocal() });
      audit(store, 'depense_modifiee', 'expense', e.id, { avant: before, apres: f });
      return copy(e);
    });
  }

  /** Suppression « douce » : la dépense est masquée mais reste dans les données et le journal. */
  function remove(expenseId) {
    return store.tx(() => {
      const e = getRef(expenseId);
      e.deleted_at = nowLocal();
      audit(store, 'depense_supprimee', 'expense', e.id, { date: e.date, amount: e.amount, category: e.category });
      return { id: e.id };
    });
  }

  function list({ from, to, category = '' } = {}) {
    const b = periodBounds({ from, to });
    return copy(store.table('expenses')
      .filter((e) => !e.deleted_at && e.date >= b.from && e.date <= b.to && (!category || e.category === category))
      .sort((a, c) => (a.date < c.date ? 1 : a.date > c.date ? -1 : c.id - a.id)));
  }

  function categories() {
    const used = store.table('expenses').filter((e) => !e.deleted_at).map((e) => e.category);
    return [...new Set([...DEFAULT_CATEGORIES, ...used])].sort((a, b) => a.localeCompare(b, 'fr'));
  }

  return { get, create, update, remove, list, categories };
};
