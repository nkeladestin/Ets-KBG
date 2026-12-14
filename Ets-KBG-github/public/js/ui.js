/* Outils d'interface partagés par tous les écrans. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  App.views = App.views || {};
  App.settings = { currency: 'FC', money_decimals: 0, allow_negative_stock: false, shop_name: '' };

  // ---------- Appels au processus principal ----------
  App.api = async function (channel, payload, { silent = false } = {}) {
    try {
      return await window.api.call(channel, payload);
    } catch (err) {
      if (!silent) App.toast(err.message, 'error');
      throw err;
    }
  };

  // ---------- Échappement et formats ----------
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  App.esc = (v) => (v === null || v === undefined ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]));
  App.money = (minor) => Units.formatMoney(minor, App.settings.currency, App.settings.money_decimals);
  App.qty = (milli) => Units.formatQty(milli);
  App.date = (s) => {
    if (!s) return '';
    const [d, t] = String(s).split(' ');
    const [y, m, day] = d.split('-');
    return `${day}/${m}/${y}` + (t ? ' ' + t.slice(0, 5) : '');
  };
  const pad = (n) => String(n).padStart(2, '0');
  App.today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  App.addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
  App.PAYMENT = { especes: 'Espèces', mobile_money: 'Mobile money', autre: 'Autre' };
  App.stockBadge = (p) => {
    if (p.stock_qty <= 0) return '<span class="badge out">Rupture</span>';
    if (p.stock_qty <= p.alert_qty) return '<span class="badge low">Stock faible</span>';
    return '<span class="badge ok">OK</span>';
  };

  // ---------- Construction DOM ----------
  App.$ = (sel, root = document) => root.querySelector(sel);
  App.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  App.html = (str) => { const t = document.createElement('template'); t.innerHTML = str.trim(); return t.content.firstElementChild; };
  App.on = (root, event, selector, handler) => {
    root.addEventListener(event, (e) => {
      const target = e.target.closest(selector);
      if (target && root.contains(target)) handler(e, target);
    });
  };

  /** Récupère les valeurs d'un formulaire (cases à cocher -> booléen). */
  App.formData = (form) => {
    const out = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
      else out[el.name] = el.value;
    }
    return out;
  };

  App.setPageActions = (html) => { App.$('#page-actions').innerHTML = html || ''; };

  // ---------- Messages ----------
  App.toast = (message, type = 'info', ms) => {
    const box = App.$('#toasts');
    // Ne pas répéter un message déjà affiché ; garder au plus 4 messages
    if (App.$$('.toast', box).some((t) => t.textContent === String(message))) return;
    while (box.children.length >= 4) box.firstElementChild.remove();
    const el = App.html(`<div class="toast ${type}" role="status">${App.esc(message)}</div>`);
    box.appendChild(el);
    setTimeout(() => el.remove(), ms || (type === 'error' ? 7000 : 3500));
  };

  // ---------- Fenêtres modales ----------
  App.modal = ({ title, body, footer = '', size = '', onClose } = {}) => {
    const root = App.$('#modal-root');
    const previousFocus = document.activeElement;
    const el = App.html(`
      <div class="modal-backdrop">
        <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${App.esc(title)}">
          <header><h2>${App.esc(title)}</h2><button class="close-x" data-close aria-label="Fermer">×</button></header>
          <div class="body"></div>
          ${footer ? `<footer>${footer}</footer>` : ''}
        </div>
      </div>`);
    const bodyEl = App.$('.body', el);
    if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
    root.appendChild(el);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      el.remove();
      document.removeEventListener('keydown', onKey, true);
      if (onClose) onClose();
      if (previousFocus && previousFocus.focus) previousFocus.focus();
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && root.lastElementChild === el) { e.stopPropagation(); close(); }
    };
    document.addEventListener('keydown', onKey, true);
    App.on(el, 'click', '[data-close]', close);
    setTimeout(() => {
      const first = App.$('[autofocus], input:not([type=hidden]):not([disabled]), select, textarea, footer .btn.primary', el);
      if (first) first.focus();
    }, 30);
    return { el, body: bodyEl, close };
  };

  /**
   * Demande une confirmation. Avec `input`, demande aussi un texte (ex. motif).
   * Résout avec true / le texte saisi, ou false si l'utilisateur annule.
   */
  App.confirm = ({ title = 'Confirmation', message = '', confirmText = 'Confirmer', danger = false, input = null } = {}) =>
    new Promise((resolve) => {
      let done = false;
      const m = App.modal({
        title,
        size: 'narrow',
        body: `<div>${message}</div>${input ? `
          <label class="field mt"><span class="${input.required ? 'req' : ''}">${App.esc(input.label)}</span>
            <input type="text" id="confirm-input" maxlength="200" autofocus placeholder="${App.esc(input.placeholder || '')}"></label>
          <div class="form-error hidden" id="confirm-error"></div>` : ''}`,
        footer: `<button class="btn" data-close>Annuler</button>
                 <button class="btn ${danger ? 'danger solid' : 'primary'}" id="confirm-ok">${App.esc(confirmText)}</button>`,
        onClose: () => { if (!done) resolve(false); },
      });
      const ok = () => {
        let value = true;
        if (input) {
          value = App.$('#confirm-input', m.el).value.trim();
          if (input.required && value.length < (input.minLength || 1)) {
            const err = App.$('#confirm-error', m.el);
            err.textContent = input.error || 'Ce champ est obligatoire.';
            err.classList.remove('hidden');
            return;
          }
        }
        done = true;
        m.close();
        resolve(value);
      };
      App.$('#confirm-ok', m.el).addEventListener('click', ok);
      if (input) App.$('#confirm-input', m.el).addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    });

  /** Affiche une erreur dans un formulaire (et en message). */
  App.formError = (form, message) => {
    let box = App.$('.form-error', form);
    if (!box) { box = App.html('<div class="form-error"></div>'); form.prepend(box); }
    box.textContent = message;
    box.classList.remove('hidden');
    box.scrollIntoView({ block: 'nearest' });
  };

  /** Soumission de formulaire avec gestion du bouton et des erreurs. */
  App.submit = async (form, button, fn) => {
    if (button) button.disabled = true;
    try {
      return await fn();
    } catch (err) {
      App.formError(form, err.message);
      return undefined;
    } finally {
      if (button) button.disabled = false;
    }
  };

  // ---------- Sélecteur de période ----------
  App.PERIODS = {
    today: 'Aujourd’hui',
    yesterday: 'Hier',
    last7: '7 derniers jours',
    month: 'Ce mois-ci',
    lastmonth: 'Mois dernier',
    year: 'Cette année',
    custom: 'Personnalisée',
  };
  App.periodRange = (key, custom = {}) => {
    const t = App.today();
    const [y, m] = t.split('-').map(Number);
    switch (key) {
      case 'today': return { from: t, to: t };
      case 'yesterday': { const d = App.addDays(t, -1); return { from: d, to: d }; }
      case 'last7': return { from: App.addDays(t, -6), to: t };
      case 'month': return { from: `${y}-${pad(m)}-01`, to: t };
      case 'lastmonth': {
        const first = new Date(y, m - 2, 1); const last = new Date(y, m - 1, 0);
        return { from: `${first.getFullYear()}-${pad(first.getMonth() + 1)}-01`, to: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}` };
      }
      case 'year': return { from: `${y}-01-01`, to: t };
      default: return { from: custom.from || t, to: custom.to || t };
    }
  };
  /** Crée un sélecteur de période ; onChange({from, to}) est appelé à chaque changement. */
  App.periodPicker = (initialKey, onChange) => {
    const el = App.html(`
      <div class="period">
        <select aria-label="Période">${Object.entries(App.PERIODS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <span class="custom hidden">du <input type="date" class="from"> au <input type="date" class="to"></span>
      </div>`);
    const sel = App.$('select', el); const custom = App.$('.custom', el);
    const from = App.$('.from', el); const to = App.$('.to', el);
    sel.value = initialKey;
    const current = () => App.periodRange(sel.value, { from: from.value, to: to.value });
    // L'erreur éventuelle (période invalide…) est déjà affichée par App.api
    const notify = onChange;
    onChange = (range) => {
      if (range.from > range.to) { App.toast('La date de début doit être avant la date de fin.', 'warning'); return; }
      Promise.resolve().then(() => notify(range)).catch(() => {});
    };
    const sync = () => {
      const r = current();
      from.value = r.from; to.value = r.to;
      custom.classList.toggle('hidden', sel.value !== 'custom');
    };
    sync();
    sel.addEventListener('change', () => { sync(); onChange(current()); });
    from.addEventListener('change', () => { if (from.value && to.value) onChange(current()); });
    to.addEventListener('change', () => { if (from.value && to.value) onChange(current()); });
    el.getRange = current;
    return el;
  };

  // ---------- Reçu (même mise en page que le ticket imprimé) ----------
  App.receiptHtml = (sale) => `<div class="receipt-preview" style="--w:${App.settings.paper_width_mm || 80}mm">${ReceiptView.html(sale, App.settings)}</div>`;

  /**
   * Imprime le ticket avec l'impression du navigateur. Dans la fenêtre
   * « Ets KBG » ouverte par le lanceur, l'impression part directement sur
   * l'imprimante par défaut de Windows (ticket 80 ou 58 mm).
   * Pour un PDF : choisir « Enregistrer au format PDF » comme imprimante.
   */
  App.printSale = (sale) => new Promise((resolve) => {
    const area = App.$('#print-area');
    const width = App.settings.paper_width_mm || 80;
    area.innerHTML = `<div style="--w:${width}mm">${ReceiptView.html(sale, App.settings)}</div>`;
    const tk = area.querySelector('.tk');
    tk.style.setProperty('--w', width + 'mm');
    document.body.classList.add('printing');
    // Hauteur du papier = hauteur réelle du ticket (rouleau continu)
    const heightMm = Math.ceil(tk.getBoundingClientRect().height * 25.4 / 96) + 4;
    let pageStyle = document.getElementById('page-size');
    if (!pageStyle) { pageStyle = document.createElement('style'); pageStyle.id = 'page-size'; document.head.appendChild(pageStyle); }
    pageStyle.textContent = `@page { size: ${width}mm ${Math.max(heightMm, 60)}mm; margin: 0; }`;
    const done = () => {
      document.body.classList.remove('printing');
      area.innerHTML = '';
      window.removeEventListener('afterprint', done);
      resolve(true);
    };
    window.addEventListener('afterprint', done);
    setTimeout(() => {
      window.print();
      App.api('receipt:printed', { id: sale.id }, { silent: true }).catch(() => {});
      setTimeout(done, 1500); // certains navigateurs n'envoient pas « afterprint »
    }, 60);
  });

  App.showReceipt = (sale) => {
    const m = App.modal({
      title: `Reçu ${sale.number}`,
      size: 'narrow',
      body: App.receiptHtml(sale),
      footer: `<button class="btn" data-close>Fermer</button>
               <button class="btn primary" id="receipt-print">Imprimer / PDF</button>`,
    });
    App.$('#receipt-print', m.el).addEventListener('click', () => App.printSale(sale));
    return m;
  };

  /** Télécharge un fichier produit par le serveur (CSV…). */
  App.download = (filename, content, type = 'text/csv;charset=utf-8') => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    App.toast('Fichier téléchargé : ' + filename + ' (dossier Téléchargements)', 'success');
  };
  App.exportCsv = async (kind, range) => {
    try {
      const out = await App.api(kind === 'stock' ? 'stock:export' : 'reports:export', { kind, ...(range || {}) });
      App.download(out.filename, out.content);
    } catch (_) { /* message déjà affiché */ }
  };

  // ---------- Utilisateur connecté et autorisations ----------
  App.user = null;
  App.permissions = [];
  App.can = (perm) => App.permissions.includes(perm);

  App.emptyState = (title, text, buttonsHtml = '') =>
    `<div class="empty"><h3>${App.esc(title)}</h3><div>${text}</div>${buttonsHtml ? `<div class="row">${buttonsHtml}</div>` : ''}</div>`;

  App.loadSettings = async () => {
    App.settings = await App.api('settings:get');
    App.$('#shop-name').textContent = App.settings.shop_name;
    App.$('#demo-flag').hidden = !(await App.api('demo:status', null, { silent: true }).catch(() => ({ loaded: false }))).loaded;
    document.title = App.settings.shop_name || 'Ets KBG';
    return App.settings;
  };
})();
