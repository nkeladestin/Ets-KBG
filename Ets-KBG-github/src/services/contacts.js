'use strict';
/* Clients et fournisseurs : même structure, même logique. */
const { v, audit, UserError, nowLocal, matches, byName, copy } = require('./common');

function contactsService(store, { table, entity, label }) {
  function getRef(contactId) {
    const c = store.find(table, v.id(contactId, label));
    if (!c) throw new UserError(`${label} introuvable.`);
    return c;
  }
  const get = (contactId) => copy(getRef(contactId));

  function list({ search = '', archived = false } = {}) {
    const want = archived ? 1 : 0;
    return copy(store.table(table).filter((c) => (c.archived ? 1 : 0) === want && matches(search, c.name, c.phone))
      .sort(byName).slice(0, 2000));
  }

  function readFields(input) {
    const phone = v.text(input.phone, 'Téléphone', { max: 40 });
    if (phone && !/^[0-9+()\s.-]{4,40}$/.test(phone)) throw new UserError('Le numéro de téléphone contient des caractères non autorisés.');
    return {
      name: v.text(input.name, 'Nom', { required: true, max: 100 }),
      phone,
      address: v.text(input.address, 'Adresse', { max: 200 }),
      note: v.text(input.note, 'Remarque', { max: 300 }),
    };
  }

  function create(input = {}, { demo = false } = {}) {
    const f = readFields(input);
    return store.tx(() => {
      const when = nowLocal();
      const c = { id: store.nextId(table), ...f, archived: 0, is_demo: demo ? 1 : 0, created_at: when, updated_at: when };
      store.table(table).push(c);
      audit(store, `${entity}_cree`, entity, c.id, { nom: f.name });
      return copy(c);
    });
  }

  function update(contactId, input = {}) {
    const f = readFields(input);
    return store.tx(() => {
      const c = getRef(contactId);
      Object.assign(c, f, { updated_at: nowLocal() });
      audit(store, `${entity}_modifie`, entity, c.id, { nom: f.name });
      return copy(c);
    });
  }

  function setArchived(contactId, archived) {
    return store.tx(() => {
      const c = getRef(contactId);
      c.archived = archived ? 1 : 0;
      c.updated_at = nowLocal();
      audit(store, archived ? `${entity}_archive` : `${entity}_restaure`, entity, c.id, { nom: c.name });
      return copy(c);
    });
  }

  return {
    get, list, create, update,
    archive: (cid) => setArchived(cid, true),
    restore: (cid) => setArchived(cid, false),
  };
}

module.exports = {
  customersService(store) {
    const base = contactsService(store, { table: 'customers', entity: 'client', label: 'Client' });
    return {
      ...base,
      /** Fiche client avec le résumé de ses achats (ventes validées). */
      details(customerId) {
        const c = base.get(customerId);
        const sales = store.table('sales').filter((s) => s.customer_id === c.id);
        const valid = sales.filter((s) => s.status === 'validee');
        c.stats = {
          sales_count: valid.length,
          total_spent: valid.reduce((a, s) => a + s.total, 0),
          last_sale: valid.reduce((m, s) => (s.created_at > (m || '') ? s.created_at : m), null),
        };
        c.recent_sales = sales.slice().sort((a, b) => b.id - a.id).slice(0, 20).map((s) => ({
          id: s.id, created_at: s.created_at, total: s.total, status: s.status, payment_method: s.payment_method,
          number: 'V-' + String(s.id).padStart(6, '0'),
        }));
        return c;
      },
    };
  },
  suppliersService(store) {
    const base = contactsService(store, { table: 'suppliers', entity: 'fournisseur', label: 'Fournisseur' });
    return {
      ...base,
      details(supplierId) {
        const s = base.get(supplierId);
        const ps = store.table('purchases').filter((p) => p.supplier_id === s.id);
        s.stats = {
          purchases_count: ps.length,
          total_bought: ps.reduce((a, p) => a + p.total, 0),
          last_purchase: ps.reduce((m, p) => (p.date > (m || '') ? p.date : m), null),
        };
        return s;
      },
    };
  },
};
