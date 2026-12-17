/*
 * Mise en page du ticket de caisse (modèle DNK FAST FOOD).
 * Utilisé pour l'aperçu à l'écran ET pour l'impression / le PDF,
 * afin que le ticket imprimé soit identique à l'aperçu.
 */
(function (root) {
  'use strict';
  const esc = (s) => String(s === null || s === undefined ? '' : s)
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PAY = { especes: 'Espèces', mobile_money: 'Mobile money', autre: 'Autre' };

  function date(s) {
    if (!s) return '';
    const [d, t] = String(s).split(' ');
    const [y, m, day] = d.split('-');
    return `${day}/${m}/${y}` + (t ? ' ' + t.slice(0, 5) : '');
  }

  function html(sale, st) {
    const U = root.Units;
    const money = (v) => U.formatMoney(v, '', st.money_decimals).trim();
    const cur = esc(st.currency);
    const ids = [st.shop_tax_id && 'N° Impôt : ' + st.shop_tax_id, st.shop_rccm && 'RCCM : ' + st.shop_rccm].filter(Boolean).join(' | ');
    let h = '<div class="tk">';
    if (st.shop_category) h += `<div class="c cat">${esc(st.shop_category.toUpperCase())}</div>`;
    h += `<div class="c nom">${esc(st.shop_name)}</div>`;
    if (st.shop_address) h += `<div class="c small">${esc(st.shop_address)}</div>`;
    if (ids) h += `<div class="c small">${esc(ids)}</div>`;
    if (st.shop_phone) h += `<div class="c small">Tél : ${esc(st.shop_phone)}</div>`;
    if (sale.status === 'annulee') {
      h += `<div class="annul"><div class="t">VENTE ANNULÉE</div><div class="s">le ${esc(date(sale.cancelled_at))}`
        + (sale.cancel_reason ? `<br>Motif : ${esc(sale.cancel_reason)}` : '') + '</div></div>';
    }
    h += `<div class="meta">Reçu N° : <b>${esc(sale.number)}</b><br>`
      + (sale.customer_name ? `Client : <b>${esc(String(sale.customer_name).toUpperCase())}</b><br>` : '')
      + (sale.user_name ? `Servi par : ${esc(sale.user_name)}<br>` : '')
      + `Date : ${esc(date(sale.created_at))}</div>`;
    h += `<hr class="solid"><div class="row hdr"><span class="des">Désignation</span><span class="pu">P.U</span><span class="tot">Total</span></div><hr class="solid">`;
    sale.items.forEach((it, i) => {
      if (i) h += '<hr class="dash">';
      h += `<div class="item">${esc(it.product_name)}</div>
        <div class="row"><span class="des">${esc(U.formatQty(it.qty) + ' ' + it.unit)}</span>
        <span class="pu">${money(it.unit_price)}</span><span class="tot">${money(it.line_total)}</span></div>`;
    });
    h += '<hr class="solid">';
    const usd = U.toUsdCents(sale.total, st.usd_rate);
    h += `<div class="total"><span class="lbl">NET À PAYER :</span><span class="amt">${money(sale.total)} ${cur}`
      + (usd !== null ? `<br>≈ ${U.formatUsd(usd)}` : '') + '</span></div>';
    h += '<hr class="dash">';
    h += `<div class="line"><span>Paiement</span><span>${esc(PAY[sale.payment_method] || '')}${sale.payment_note ? ' — ' + esc(sale.payment_note) : ''}</span></div>`;
    if (sale.payment_method === 'especes') {
      h += `<div class="line"><span>Reçu</span><span>${money(sale.amount_paid)} ${cur}</span></div>`;
    }
    if (sale.offline_pending) h += '<div class="c small">Vente faite hors ligne — n° définitif attribué à l’envoi</div>';
    if (usd !== null) h += `<div class="line small"><span>Taux</span><span>1 USD = ${money(st.usd_rate)} ${cur}</span></div>`;
    if (st.receipt_footer) h += `<div class="c pied">${esc(st.receipt_footer)}</div>`;
    h += '</div>';
    return h;
  }

  root.ReceiptView = { html, esc, date };
})(typeof self !== 'undefined' ? self : this);
