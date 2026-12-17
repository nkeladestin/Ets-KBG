/*
 * Représentation fiable des montants et des quantités.
 *
 * - Les MONTANTS sont stockés en entiers, en centièmes de l'unité monétaire
 *   (ex. 2 500 FC  -> 250000 ; 12,50 $ -> 1250). Aucun nombre à virgule
 *   flottante n'est utilisé pour les calculs d'argent.
 * - Les QUANTITÉS sont stockées en entiers, en millièmes de l'unité du produit
 *   (ex. 0,5 kg -> 500 ; 3 sacs -> 3000). On peut donc vendre jusqu'au gramme
 *   pour un produit au kilo.
 *
 * Ce fichier est utilisé à la fois par le processus principal (require) et
 * par l'interface (balise <script>, objet global window.Units).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Units = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MONEY_SCALE = 100;   // 2 décimales
  const QTY_SCALE = 1000;    // 3 décimales
  const MONEY_DECIMALS = 2;
  const QTY_DECIMALS = 3;
  // Limites raisonnables pour rester loin de Number.MAX_SAFE_INTEGER
  const MAX_MONEY = 1e12 * MONEY_SCALE;   // 1 000 milliards
  const MAX_QTY = 1e7 * QTY_SCALE;        // 10 millions d'unités

  /**
   * Convertit un texte saisi ("2 500", "0,5", "12.75") en entier mis à
   * l'échelle, sans passer par un calcul flottant.
   * Retourne null si la saisie est invalide ou a trop de décimales.
   */
  function parseScaled(input, decimals) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) return null;
      input = String(input);
    }
    if (typeof input !== 'string') return null;
    let s = input.trim().replace(/[\s  '’]/g, '');
    if (s === '') return null;
    // Séparateurs : « 12,5 », « 12.5 », « 1 500,50 », « 1.500,50 », « 1,500.50 », « 1.500.000 »
    const commas = (s.match(/,/g) || []).length;
    const dots = (s.match(/\./g) || []).length;
    if (commas && dots) {
      const dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
      const thou = dec === ',' ? '.' : ',';
      if (s.split(dec).length > 2) return null;
      s = s.split(thou).join('').replace(dec, '.');
    } else if (commas > 1) {
      s = s.replace(/,/g, '');
    } else if (commas === 1) {
      s = s.replace(',', '.');
    } else if (dots > 1) {
      s = s.replace(/\./g, '');
    }
    if (/^-?\d+\.$/.test(s)) s = s.slice(0, -1); // « 12, » = 12
    // Notation scientifique éventuelle (ex. 1e-7) : refusée
    if (!/^-?\d+(\.\d+)?$/.test(s) && !/^-?\.\d+$/.test(s)) return null;
    let negative = false;
    if (s[0] === '-') { negative = true; s = s.slice(1); }
    let [intPart, fracPart = ''] = s.split('.');
    if (intPart === '') intPart = '0';
    fracPart = fracPart.replace(/0+$/, '');
    if (fracPart.length > decimals) return null;
    fracPart = fracPart.padEnd(decimals, '0');
    const value = Number(intPart) * Math.pow(10, decimals) + (decimals ? Number(fracPart) : 0);
    if (!Number.isSafeInteger(value)) return null;
    return negative ? -value : value;
  }

  const parseMoney = (input) => parseScaled(input, MONEY_DECIMALS);
  const parseQty = (input) => parseScaled(input, QTY_DECIMALS);

  /** Division entière arrondie à l'unité la plus proche (0,5 vers le haut). */
  function divRound(numerator, denominator) {
    const sign = (numerator < 0) !== (denominator < 0) ? -1 : 1;
    const n = Math.abs(numerator);
    const d = Math.abs(denominator);
    return sign * Math.floor((n + Math.floor(d / 2)) / d);
  }

  /** Montant d'une ligne = prix unitaire (centièmes) × quantité (millièmes). */
  function lineTotal(unitPriceMinor, qtyMilli) {
    const product = unitPriceMinor * qtyMilli;
    if (Number.isSafeInteger(product)) return divRound(product, QTY_SCALE);
    // Très grands nombres : calcul exact avec BigInt
    const p = BigInt(unitPriceMinor) * BigInt(qtyMilli);
    const half = BigInt(QTY_SCALE / 2);
    const q = (p >= 0n ? p + half : p - half) / BigInt(QTY_SCALE);
    return Number(q);
  }

  function groupThousands(intString) {
    return intString.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  /**
   * Affiche un montant. displayDecimals = 0 (ex. francs congolais) ou 2.
   * L'arrondi n'est appliqué qu'à l'affichage, jamais au stockage.
   */
  function formatMoney(minor, currency, displayDecimals) {
    if (minor === null || minor === undefined || Number.isNaN(minor)) return '';
    const dec = displayDecimals === 0 ? 0 : 2;
    const negative = minor < 0;
    let abs = Math.abs(minor);
    let text;
    if (dec === 0 && abs % MONEY_SCALE === 0) {
      text = groupThousands(String(abs / MONEY_SCALE));
    } else {
      // Montant avec centimes : on les montre toujours, même en affichage « sans décimales »
      const intPart = Math.floor(abs / MONEY_SCALE);
      const frac = String(abs % MONEY_SCALE).padStart(2, '0');
      text = groupThousands(String(intPart)) + ',' + frac;
    }
    if (negative && text.replace(/[0, ]/g, '') !== '') text = '-' + text;
    return currency ? text + ' ' + currency : text;
  }

  /** Valeur à mettre dans un champ de saisie (sans séparateur de milliers). */
  function moneyToInput(minor) {
    if (minor === null || minor === undefined) return '';
    const negative = minor < 0;
    const abs = Math.abs(minor);
    const intPart = Math.floor(abs / MONEY_SCALE);
    const frac = abs % MONEY_SCALE;
    let s = String(intPart);
    if (frac) s += ',' + String(frac).padStart(2, '0').replace(/0+$/, '');
    return (negative ? '-' : '') + s;
  }

  /** Affiche une quantité : 500 -> "0,5" ; 3000 -> "3" ; 1250 -> "1,25". */
  function formatQty(milli) {
    if (milli === null || milli === undefined || Number.isNaN(milli)) return '';
    const negative = milli < 0;
    const abs = Math.abs(milli);
    const intPart = Math.floor(abs / QTY_SCALE);
    const frac = String(abs % QTY_SCALE).padStart(3, '0').replace(/0+$/, '');
    let s = groupThousands(String(intPart));
    if (frac) s += ',' + frac;
    return (negative ? '-' : '') + s;
  }

  function qtyToInput(milli) {
    return formatQty(milli).replace(/ /g, '');
  }

  /** Montant sans symbole et sans séparateur, pour les fichiers CSV. */
  function moneyToCsv(minor, displayDecimals) {
    if (minor === null || minor === undefined) return '';
    if (displayDecimals === 0 && minor % MONEY_SCALE === 0) return String(minor / MONEY_SCALE);
    const negative = minor < 0;
    const abs = Math.abs(minor);
    return (negative ? '-' : '') + Math.floor(abs / MONEY_SCALE) + ',' + String(abs % MONEY_SCALE).padStart(2, '0');
  }

  /**
   * Équivalent en dollars (centimes de USD) d'un montant, pour un taux donné
   * (rateMinor = prix d'1 USD en centièmes de la monnaie locale).
   */
  function toUsdCents(minor, rateMinor) {
    if (!rateMinor || rateMinor <= 0) return null;
    const n = minor * 100;
    if (Number.isSafeInteger(n)) return divRound(n, rateMinor);
    const big = BigInt(minor) * 100n;
    const r = BigInt(rateMinor);
    return Number((big * 2n + r) / (r * 2n));
  }

  function formatUsd(cents) {
    if (cents === null || cents === undefined) return '';
    return formatMoney(cents, 'USD', 2);
  }

  return {
    toUsdCents, formatUsd,
    MONEY_SCALE, QTY_SCALE, MAX_MONEY, MAX_QTY,
    parseMoney, parseQty, lineTotal, divRound,
    formatMoney, formatQty, moneyToInput, qtyToInput, moneyToCsv,
  };
});
