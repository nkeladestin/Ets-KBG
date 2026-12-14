/* Client de l'API du serveur Ets KBG (remplace la passerelle Electron). */
(function () {
  'use strict';
  async function request(url, body) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-KBG': '1' },
        credentials: 'same-origin',
        body: JSON.stringify(body || {}),
      });
    } catch (_) {
      throw new Error('Le serveur Ets KBG ne répond pas. Vérifiez qu’il est lancé sur l’ordinateur de la boutique (et le Wi-Fi pour un téléphone).');
    }
    let data = {};
    try { data = await res.json(); } catch (_) { /* réponse vide */ }
    if (res.status === 401 && data.login) { if (window.App && App.showLogin) App.showLogin('Votre session a expiré : reconnectez-vous.'); }
    if (res.status === 403 && data.must_change) { if (window.App && App.showPasswordChange) App.showPasswordChange(true); }
    if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
    return data;
  }

  window.api = {
    async call(channel, payload) {
      const r = await request('/api/call/' + channel, { payload: payload === undefined ? null : payload });
      return r.data;
    },
    login: (username, password) => request('/api/login', { username, password }),
    logout: () => request('/api/logout', {}),
    async session() {
      const res = await fetch('/api/session', { credentials: 'same-origin' });
      return res.json();
    },
  };
})();
