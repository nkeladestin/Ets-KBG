'use strict';
/* Mouvements de stock : toute variation passe par ici pour garder l'historique. */
const { nowLocal } = require('./common');

function applyMovement(store, { productId, type, qtyChange, refType = null, refId = null, note = '', at = null }) {
  const when = at || nowLocal();
  const product = store.find('products', productId);
  product.stock_qty += qtyChange;
  product.updated_at = when;
  store.table('stock_movements').push({
    id: store.nextId('stock_movements'),
    product_id: productId,
    created_at: when,
    type,
    qty_change: qtyChange,
    stock_after: product.stock_qty,
    ref_type: refType,
    ref_id: refId,
    note,
  });
  return product.stock_qty;
}

module.exports = { applyMovement };
