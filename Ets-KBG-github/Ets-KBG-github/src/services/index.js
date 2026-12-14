'use strict';
/* Assemble tous les services métier autour du stockage local. */
const settingsService = require('./settings');
const productsService = require('./products');
const salesService = require('./sales');
const purchasesService = require('./purchases');
const { customersService, suppliersService } = require('./contacts');
const expensesService = require('./expenses');
const reportsService = require('./reports');
const demoService = require('./demo');
const usersService = require('./users');

function createServices(store) {
  const s = {};
  s.settings = settingsService(store);
  s.products = productsService(store);
  s.sales = salesService(store, { settings: s.settings });
  s.purchases = purchasesService(store);
  s.customers = customersService(store);
  s.suppliers = suppliersService(store);
  s.expenses = expensesService(store);
  s.reports = reportsService(store, { settings: s.settings, products: s.products });
  s.demo = demoService(store, s);
  s.users = usersService(store);
  s.audit = {
    list({ limit = 200 } = {}) {
      const n = Math.min(Math.max(Number(limit) || 200, 1), 2000);
      return store.table('audit_log').slice(-n).reverse();
    },
  };
  return s;
}

module.exports = { createServices };
