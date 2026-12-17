/*
 * Client de l'API Ets KBG, avec fonctionnement HORS LIGNE.
 *
 *  - Les lectures réussies (produits, clients, paramètres, listes…) sont gardées
 *    sur l'appareil : sans réseau, l'application affiche la dernière version connue.
 *  - Les VENTES et les DÉPENSES faites sans réseau sont gardées dans une file
 *    d'attente sur l'appareil, puis envoyées automatiquement au serveur dès que la
 *    connexion revient. Chaque opération porte un identifiant unique : même envoyée
 *    deux fois (coupure au mauvais moment), elle n'est enregistrée qu'une fois.
 *  - Les autres modifications (produits, achats, réglages…) demandent une connexion.
 */
(function () {
  'use strict';

  const KEY = 'kbg:';
  const OUTBOX = KEY + 'outbox';
  const REJECTED = KEY + 'rejected';
  const SESSION = KEY + 'session';
  const OFFLINE_WRITES = new Set(['sales:create', 'expenses:create']);
  const READ_RE = /:(list|get|info|status|summary|topProducts|stockValuation|categories|units|movements)$/;
  const MAX_CACHE_ITEM = 400 * 1024;

  // ------------------------------------------------------------------ stockage local
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) {
        // Plein : on libère d'abord les vieilles lectures (jamais la file d'attente)
        try {
          Object.keys(localStorage).filter((x) => x.startsWith(KEY + 'c:')).forEach((x) => localStorage.removeItem(x));
          localStorage.setItem(k, JSON.stringify(v)); return true;
        } catch (__) { return false; }
      }
    },
    del(k) { try { localStorage.removeItem(k); } catch (_) { /* rien */ } },
  };
  const cacheKey = (channel, payload) => KEY + 'c:' + channel + ':' + JSON.stringify(payload === undefined ? null : payload);
  const pad = (n) => String(n).padStart(2, '0');
  const nowLocal = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));

  // ------------------------------------------------------------------ état réseau
  const listeners = new Set();
  const net = { online: true, flushing: false, needsLogin: false, lastSentCount: 0 };
  function emit() { for (const fn of listeners) { try { fn(status()); } catch (_) { /* rien */ } } }
  function setOnline(v) { if (net.online !== v) { net.online = v; emit(); if (v) setTimeout(flush, 300); } }
  function status() {
    return { online: net.online, pending: store.get(OUTBOX, []).length, rejected: store.get(REJECTED, []).length, flushing: net.flushing, needsLogin: net.needsLogin };
  }

  class OfflineError extends Error {}

  async function rawFetch(url, body, timeoutMs) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      return await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KBG': '1' }, credentials: 'same-origin',
        body: JSON.stringify(body || {}), signal: ctl ? ctl.signal : undefined,
      });
    } catch (_) {
      throw new OfflineError('hors ligne');
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Requête au serveur. Lève OfflineError si le serveur est injoignable (réseau, réveil, bascule). */
  async function request(url, body, { timeoutMs = 30000 } = {}) {
    const res = await rawFetch(url, body, timeoutMs);
    let data = {};
    try { data = await res.json(); } catch (_) { /* réponse vide */ }
    if (res.status === 409 && data.redirect) { window.location.href = data.redirect; throw new Error(data.error || 'Redirection…'); }
    if (res.status === 502 || res.status === 504 || (res.status === 503 && (data.starting || data.bascule || !data.error))) {
      const e = new OfflineError(data.error || 'serveur indisponible'); e.serverMessage = data.error; throw e;
    }
    setOnline(true);
    if (res.status === 401 && data.login) { if (window.App && App.showLogin) App.showLogin('Votre session a expiré : reconnectez-vous.'); }
    if (res.status === 403 && data.must_change) { if (window.App && App.showPasswordChange) App.showPasswordChange(true); }
    if (!res.ok) { const e = new Error(data.error || `Erreur ${res.status}`); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  // ------------------------------------------------------------------ opérations faites hors ligne
  function cachedProducts() {
    const out = new Map();
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(KEY + 'c:products:list:')) continue;
      for (const p of store.get(k, [])) out.set(p.id, p);
    }
    return out;
  }
  /** Le stock affiché sur l'appareil suit les ventes faites hors ligne. */
  function adjustCachedStock(items) {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(KEY + 'c:products:list:')) continue;
      const list = store.get(k, []);
      for (const it of items) { const p = list.find((x) => x.id === it.product_id); if (p) p.stock_qty -= it.qty; }
      store.set(k, list);
    }
  }
  function localSale(op) {
    const U = window.Units;
    const products = cachedProducts();
    const items = (op.payload.items || []).map((l, i) => {
      const p = products.get(Number(l.product_id)) || { name: 'Produit', unit: '', sale_price: 0 };
      const qty = U.parseQty(String(l.qty)) || 0;
      const price = l.unit_price !== undefined && l.unit_price !== null && String(l.unit_price).trim() !== '' ? U.parseMoney(String(l.unit_price)) : p.sale_price;
      return { id: i + 1, product_id: Number(l.product_id), product_name: p.name, unit: p.unit, qty, unit_price: price, catalog_price: p.sale_price, line_total: U.lineTotal(price, qty) };
    });
    const total = items.reduce((a, it) => a + it.line_total, 0);
    let paid = total;
    if (op.payload.payment_method === 'especes' && op.payload.amount_paid && String(op.payload.amount_paid).trim()) {
      const p = U.parseMoney(String(op.payload.amount_paid));
      if (p !== null && p >= total) paid = p;
    }
    let customer = null;
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(KEY + 'c:customers:list:') || !op.payload.customer_id) continue;
      customer = store.get(k, []).find((c) => c.id === Number(op.payload.customer_id)) || customer;
    }
    return {
      id: null, number: 'HL-' + op.id.slice(0, 6).toUpperCase(), created_at: op.payload.offline_at, status: 'validee', offline_pending: true,
      payment_method: op.payload.payment_method, payment_note: op.payload.payment_note || '', total, amount_paid: paid, change_due: paid - total,
      customer_id: op.payload.customer_id || null, customer_name: customer ? customer.name : null, customer_phone: customer ? customer.phone : null,
      items, printed: [], user_name: (window.App && App.user && App.user.full_name) || null,
    };
  }
  function enqueue(channel, payload) {
    const op = { id: payload.client_op_id, channel, payload: { ...payload, offline: true, offline_at: payload.offline_at || nowLocal() }, at: nowLocal(), tries: 0 };
    const box = store.get(OUTBOX, []);
    box.push(op);
    if (!store.set(OUTBOX, box)) throw new Error('Mémoire de l’appareil pleine : impossible de garder cette opération hors ligne.');
    let result;
    if (channel === 'sales:create') {
      result = localSale(op);
      adjustCachedStock(result.items.map((it) => ({ product_id: it.product_id, qty: it.qty })));
    } else {
      result = { ...op.payload, id: null, offline_pending: true, amount: window.Units.parseMoney(String(op.payload.amount || '')) };
    }
    setOnline(false);
    emit();
    return result;
  }

  // ------------------------------------------------------------------ envoi de la file d'attente
  async function flush() {
    if (net.flushing) return status();
    let box = store.get(OUTBOX, []);
    if (!box.length) return status();
    net.flushing = true; emit();
    let sent = 0;
    try {
      while (box.length) {
        const op = box[0];
        try {
          await request('/api/call/' + op.channel, { payload: op.payload }, { timeoutMs: 60000 });
          sent++;
          net.needsLogin = false;
        } catch (e) {
          if (e instanceof OfflineError) { setOnline(false); break; }
          if (e.status === 401 || (e.status === 403 && e.data && e.data.must_change)) { net.needsLogin = true; break; }
          // Refus définitif (produit supprimé, données invalides…) : mis de côté, visible par l'utilisateur
          const rej = store.get(REJECTED, []);
          rej.push({ ...op, error: e.message, rejected_at: nowLocal() });
          store.set(REJECTED, rej);
        }
        box = store.get(OUTBOX, []);
        box.shift();
        store.set(OUTBOX, box);
      }
    } finally {
      net.flushing = false;
      net.lastSentCount = sent;
      emit();
    }
    if (sent && window.App) {
      App.toast(`${sent} opération(s) faite(s) hors ligne envoyée(s) au serveur.`, 'success', 6000);
      if (App.refreshCurrent) App.refreshCurrent();
    }
    return status();
  }
  setInterval(() => { if (store.get(OUTBOX, []).length) flush(); }, 20000);
  window.addEventListener('online', () => setTimeout(flush, 500));

  // ------------------------------------------------------------------ API publique
  window.api = {
    async call(channel, payload) {
      if (OFFLINE_WRITES.has(channel)) {
        const p = { ...(payload || {}) };
        if (!p.client_op_id) p.client_op_id = uuid(); // même identifiant si on doit renvoyer
        try {
          const r = await request('/api/call/' + channel, { payload: p }, { timeoutMs: 20000 });
          return r.data;
        } catch (e) {
          if (e instanceof OfflineError) return enqueue(channel, p);
          throw e;
        }
      }
      try {
        const r = await request('/api/call/' + channel, { payload: payload === undefined ? null : payload });
        if (READ_RE.test(channel)) {
          const s = JSON.stringify(r.data);
          if (s.length < MAX_CACHE_ITEM) store.set(cacheKey(channel, payload), r.data);
        }
        return r.data;
      } catch (e) {
        if (!(e instanceof OfflineError)) throw e;
        setOnline(false);
        if (READ_RE.test(channel)) {
          const cached = store.get(cacheKey(channel, payload), undefined);
          if (cached !== undefined) return cached;
          throw new Error('Hors ligne : ces informations n’ont pas encore été chargées sur cet appareil.');
        }
        throw new Error(e.serverMessage && /Bascule/.test(e.serverMessage) ? e.serverMessage
          : 'Hors ligne : cette opération demande une connexion. Les ventes et les dépenses, elles, peuvent être faites hors ligne.');
      }
    },
    async login(username, password) {
      try {
        const r = await request('/api/login', { username, password });
        net.needsLogin = false; emit();
        setTimeout(flush, 300);
        return r;
      } catch (e) {
        if (e instanceof OfflineError) throw new Error(e.serverMessage || 'Pas de connexion au serveur : la connexion demande Internet (ensuite, vous pourrez vendre hors ligne).');
        throw e;
      }
    },
    async logout() {
      store.del(SESSION);
      try { return await request('/api/logout', {}, { timeoutMs: 8000 }); } catch (_) { return { ok: true }; }
    },
    async session() {
      try {
        const res = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' });
        if (res.status >= 500) throw new OfflineError('serveur indisponible');
        if (res.status === 409) { const d = await res.json(); if (d.redirect) window.location.href = d.redirect; }
        const s = await res.json();
        setOnline(true);
        if (s.user) store.set(SESSION, { user: s.user, permissions: s.permissions, mode: s.mode }); else store.del(SESSION);
        if (s.user && store.get(OUTBOX, []).length) setTimeout(flush, 500);
        return s;
      } catch (_) {
        setOnline(false);
        const s = store.get(SESSION, null);
        if (s && s.user) return { ...s, offline: true };
        throw new Error('Le serveur Ets KBG ne répond pas et cet appareil n’a jamais été connecté : une connexion Internet est nécessaire la première fois.');
      }
    },
  };

  window.KBGOffline = {
    status, flush, onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, setOnline,
    rejected: () => store.get(REJECTED, []),
    clearRejected: (id) => store.set(REJECTED, store.get(REJECTED, []).filter((x) => id && x.id !== id)),
    pending: () => store.get(OUTBOX, []),
  };
})();
