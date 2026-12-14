'use strict';
const { v, audit, UserError } = require('./common');
const Units = require('../shared/units');

module.exports = function settingsService(store) {
  const raw = () => store.data.settings;

  function get() {
    const s = raw();
    return {
      shop_name: s.shop_name,
      shop_category: s.shop_category,
      shop_address: s.shop_address,
      shop_phone: s.shop_phone,
      shop_tax_id: s.shop_tax_id,
      shop_rccm: s.shop_rccm,
      currency: s.currency,
      money_decimals: Number(s.money_decimals) === 2 ? 2 : 0,
      usd_rate: Number(s.usd_rate) || 0,          // centièmes de la monnaie pour 1 USD
      allow_negative_stock: s.allow_negative_stock === '1',
      receipt_footer: s.receipt_footer,
      paper_width_mm: Number(s.paper_width_mm) === 58 ? 58 : 80,
      auto_print: s.auto_print === '1',
      last_auto_backup: s.last_auto_backup,
    };
  }

  function setValue(key, value) {
    store.tx(() => { store.data.settings[key] = String(value); });
  }

  function update(input = {}) {
    const rateText = input.usd_rate === undefined || input.usd_rate === null ? '' : String(input.usd_rate).trim();
    let usdRate = 0;
    if (rateText && rateText !== '0') {
      usdRate = Units.parseMoney(rateText);
      if (usdRate === null || usdRate <= 0) throw new UserError('Taux USD invalide (ex. 2800).');
    }
    const next = {
      shop_name: v.text(input.shop_name, "Nom de l'établissement", { required: true, max: 80 }),
      shop_category: v.text(input.shop_category, 'Activité', { max: 60 }),
      shop_address: v.text(input.shop_address, 'Adresse', { max: 200 }),
      shop_phone: v.text(input.shop_phone, 'Téléphone(s)', { max: 80 }),
      shop_tax_id: v.text(input.shop_tax_id, 'N° impôt', { max: 40 }),
      shop_rccm: v.text(input.shop_rccm, 'RCCM', { max: 60 }),
      currency: v.text(input.currency, 'Monnaie', { required: true, max: 8 }),
      money_decimals: String(input.money_decimals) === '2' ? '2' : '0',
      usd_rate: String(usdRate),
      allow_negative_stock: v.bool(input.allow_negative_stock) ? '1' : '0',
      receipt_footer: v.text(input.receipt_footer, 'Message en bas du reçu', { max: 200 }),
      paper_width_mm: String(input.paper_width_mm) === '58' ? '58' : '80',
      auto_print: v.bool(input.auto_print) ? '1' : '0',
    };
    store.tx(() => {
      const before = raw();
      const changed = Object.keys(next).filter((k) => String(before[k]) !== next[k]);
      Object.assign(store.data.settings, next);
      if (changed.length) audit(store, 'parametres_modifies', 'settings', null, { champs: changed });
    });
    return get();
  }

  return { get, update, setValue };
};
