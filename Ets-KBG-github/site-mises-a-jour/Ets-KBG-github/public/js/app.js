/* Démarrage : connexion, navigation selon les autorisations, état du cloud. */
(function () {
  'use strict';
  const App = window.App;
  const { $, $$, esc } = App;

  // Écran -> autorisation nécessaire pour le voir
  const VIEW_PERMS = {
    dashboard: 'dashboard.voir',
    sales: 'ventes.saisir',
    products: null,
    purchases: 'achats.gerer',
    customers: 'ventes.saisir',
    expenses: 'depenses.gerer',
    reports: 'rapports.voir',
    settings: ['parametres.gerer', 'sauvegardes.gerer', 'cloud.gerer', 'utilisateurs.gerer'],
  };
  const allowed = (view) => {
    const p = VIEW_PERMS[view];
    if (!p) return true;
    return Array.isArray(p) ? p.some(App.can) : App.can(p);
  };

  App.current = null;

  App.navigate = async (name, params = {}) => {
    const view = App.views[name];
    if (!view || !allowed(name)) return;
    App.currentName = name;
    if (App.current && App.current.leave) App.current.leave();
    App.current = view;
    $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $('#page-title').textContent = view.title;
    App.setPageActions('');
    // Nouveau conteneur à chaque écran : les écouteurs de l'écran précédent disparaissent avec l'ancien.
    const old = $('#view');
    const container = old.cloneNode(false);
    old.replaceWith(container);
    container.innerHTML = '<div class="muted">Chargement…</div>';
    try {
      await view.render(container, params);
    } catch (err) {
      container.innerHTML = `<div class="notice danger">Impossible d’afficher cet écran : ${esc(err.message)}</div>`;
    }
  };

  App.on($('#nav'), 'click', 'button[data-view]', (e, btn) => App.navigate(btn.dataset.view));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F2' && App.user && allowed('sales')) { e.preventDefault(); App.navigate('sales'); }
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => e.preventDefault());

  // ---------------------------------------------------------------- connexion
  App.showLogin = (message) => {
    App.user = null;
    $('#app').hidden = true;
    $('#modal-root').innerHTML = '';
    $('#login-screen').hidden = false;
    const err = $('#login-error');
    if (message) { err.textContent = message; err.classList.remove('hidden'); } else err.classList.add('hidden');
    const f = $('#login-form');
    f.elements.password.value = '';
    setTimeout(() => (f.elements.username.value ? f.elements.password : f.elements.username).focus(), 30);
  };

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const err = $('#login-error');
    err.classList.add('hidden');
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await window.api.login(f.elements.username.value, f.elements.password.value);
      await start();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  App.showPasswordChange = (forced) => {
    if ($('#pwd-form')) return;
    const form = App.html(`<form id="pwd-form" class="form-grid" novalidate>
      ${forced ? '<div class="full notice warn">Pour la sécurité de la boutique, choisissez votre propre mot de passe avant de continuer.</div>' : ''}
      <label class="field full"><span class="req">Mot de passe actuel</span><input type="password" name="current" autocomplete="current-password" autofocus></label>
      <label class="field"><span class="req">Nouveau mot de passe</span><input type="password" name="next" autocomplete="new-password"></label>
      <label class="field"><span class="req">Confirmer</span><input type="password" name="confirm" autocomplete="new-password"></label>
      <p class="help full">6 caractères au minimum.</p></form>`);
    const m = App.modal({
      title: forced ? 'Choisissez votre mot de passe' : 'Changer mon mot de passe',
      size: 'narrow', body: form,
      footer: `${forced ? '<button class="btn" id="pwd-logout">Se déconnecter</button>' : '<button class="btn" data-close>Annuler</button>'}
               <button class="btn primary" id="pwd-save">Enregistrer</button>`,
      onClose: () => { if (forced && App.user && App.user.must_change) App.showLogin(); },
    });
    const btn = $('#pwd-save', m.el);
    const save = async () => {
      const d = App.formData(form);
      if (d.next !== d.confirm) return App.formError(form, 'Les deux nouveaux mots de passe ne sont pas identiques.');
      const ok = await App.submit(form, btn, () => App.api('me:password', { current: d.current, next: d.next }, { silent: true }));
      if (!ok) return;
      App.user.must_change = false;
      m.close();
      App.toast('Mot de passe enregistré.', 'success');
      if (forced) start();
    };
    btn.addEventListener('click', save);
    form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
    const lo = $('#pwd-logout', m.el);
    if (lo) lo.addEventListener('click', () => logout());
  };

  async function logout() {
    try { await window.api.logout(); } catch (_) { /* rien */ }
    App.showLogin();
  }
  $('#btn-logout').addEventListener('click', logout);

  $('#btn-account').addEventListener('click', async () => {
    const info = await App.api('app:info');
    const m = App.modal({
      title: 'Mon compte',
      size: 'narrow',
      body: `<p><strong>${esc(info.user.full_name)}</strong> (${esc(info.user.username)}) — ${esc(info.user.role_name)}</p>
        <p class="help">Version ${esc(info.version)}. Pour ouvrir Ets KBG sur un téléphone : bouton « Téléphone » en bas à gauche.</p>`,
      footer: '<button class="btn" data-close>Fermer</button><button class="btn primary" id="acc-pwd">Changer mon mot de passe</button>',
    });
    $('#acc-pwd', m.el).addEventListener('click', () => { m.close(); App.showPasswordChange(false); });
  });

  $('#btn-mobile').addEventListener('click', async () => {
    const box = document.createElement('div');
    box.innerHTML = '<div class="muted">Chargement…</div>';
    App.modal({ title: 'Ouvrir Ets KBG sur un téléphone', size: 'wide', body: box, footer: '<button class="btn" data-close>Fermer</button>' });
    try { await App.renderMobileLinks(box, { manage: App.can('parametres.gerer') }); } catch (err) { box.innerHTML = `<div class="notice danger">${esc(err.message)}</div>`; }
  });

  // ---------------------------------------------------------------- cloud
  let cloudTimer = null;
  async function refreshCloudFlag() {
    const flag = $('#cloud-flag');
    try {
      const st = await App.api('cloud:status', null, { silent: true });
      App.cloudStatus = st;
      if (!st.enabled) { flag.hidden = true; return; }
      flag.hidden = false;
      flag.className = 'cloud-flag ' + (st.last_error ? 'err' : st.pending ? 'wait' : 'ok');
      flag.textContent = st.last_error
        ? `Cloud : hors connexion${st.pending ? ` (${st.pending} en attente)` : ''}`
        : st.pending ? `Cloud : ${st.pending} en attente…` : `Cloud : à jour${st.last_sync_at ? ' (' + App.date(st.last_sync_at).slice(-5) + ')' : ''}`;
      flag.title = st.last_error || 'Copie des données dans MongoDB Atlas';
    } catch (_) { flag.hidden = true; }
  }
  App.refreshCloudFlag = refreshCloudFlag;
  $('#cloud-flag').addEventListener('click', () => { if (App.can('cloud.gerer')) App.navigate('settings', { section: 'cloud' }); });

  // ---------------------------------------------------------------- mises à jour
  App.installUpdate = async (version) => {
    const ok = await App.confirm({
      title: `Installer la version ${version} ?`,
      message: '<p>Ets KBG va se fermer quelques secondes, se mettre à jour puis se rouvrir. Vos données ne sont pas touchées.</p><p class="small">Les téléphones connectés devront simplement recharger la page.</p>',
      confirmText: 'Installer maintenant',
    });
    if (!ok) return;
    try {
      await App.api('update:install');
      document.body.innerHTML = '<div class="login-screen"><div class="login-card"><div class="brand-mark big">KBG</div><h1>Mise à jour en cours…</h1><p class="muted small">Ets KBG va se rouvrir automatiquement dans une minute environ.</p></div></div>';
    } catch (_) { /* affiché */ }
  };
  async function refreshUpdateBanner() {
    const banner = $('#update-banner');
    if (!App.can('parametres.gerer')) { banner.hidden = true; return; }
    try {
      const u = await App.api('update:status', null, { silent: true });
      if (u.status !== 'prete') { banner.hidden = true; return; }
      banner.hidden = false;
      banner.innerHTML = `<span><strong>Nouvelle version ${esc(u.ready_version)}</strong> prête à installer${u.notes ? ' — ' + esc(u.notes.split('\n')[0]) : ''}.</span>
        <button class="btn small primary" id="upd-now">Installer maintenant</button>
        <span class="small muted">${u.auto_install ? 'Sinon, elle s’installera toute seule dès que la caisse est libre (2 minutes sans opération).' : ''}</span>`;
      $('#upd-now').addEventListener('click', () => App.installUpdate(u.ready_version));
    } catch (_) { banner.hidden = true; }
  }
  App.refreshUpdateBanner = refreshUpdateBanner;
  let updateTimer = null;

  // Surveillance de la version du serveur : après une mise à jour (sur le PC de la boutique),
  // chaque écran ouvert — PC ou téléphone — se recharge tout seul sur la nouvelle version.
  let loadedVersion = null;
  let offlineSince = null;
  async function watchVersion() {
    try {
      const r = await fetch('/api/version?t=' + Date.now(), { cache: 'no-store' });
      if (r.status >= 500) throw new Error('indisponible');
      const info = await r.json();
      if (info.redirect) { window.location.href = info.redirect; return; }
      const v = info.version;
      if (!loadedVersion) loadedVersion = v;
      const bar = $('#update-banner');
      offlineSince = null;
      if (window.KBGOffline) KBGOffline.setOnline(true);
      if (v && v !== loadedVersion && !(window.KBGOffline && KBGOffline.status().pending)) {
        bar.hidden = false;
        bar.innerHTML = `<span><strong>Ets KBG a été mis à jour (version ${esc(v)}).</strong> Rechargement…</span>`;
        setTimeout(() => window.location.reload(), 1500);
      }
    } catch (_) {
      offlineSince = offlineSince || Date.now();
      if (Date.now() - offlineSince > 8000 && window.KBGOffline) KBGOffline.setOnline(false);
    }
  }

  // ---------------------------------------------------------------- hors ligne : barre d'état
  App.refreshCurrent = () => { if (App.user && App.currentName && !$('#modal-root').children.length) App.navigate(App.currentName); };
  function renderNetBar(st) {
    const bar = $('#net-bar');
    if (!bar) return;
    let html = '';
    let cls = '';
    if (!st.online) {
      cls = 'offline';
      html = `<strong>Hors ligne</strong> — vous pouvez continuer à vendre et noter des dépenses : elles restent sur cet appareil${st.pending ? ` (<strong>${st.pending}</strong> en attente)` : ''} et partiront dès que la connexion revient.`;
    } else if (st.needsLogin && st.pending) {
      cls = 'warn';
      html = `<strong>${st.pending} opération(s) en attente</strong> : reconnectez-vous pour les envoyer.`;
    } else if (st.pending) {
      cls = 'sync';
      html = `Envoi de <strong>${st.pending}</strong> opération(s) faite(s) hors ligne…`;
    }
    if (st.rejected) {
      html += `${html ? ' · ' : ''}<strong>${st.rejected} opération(s) refusée(s) par le serveur</strong> <button class="btn small" id="net-rejected">Voir</button>`;
      cls = cls || 'warn';
    }
    const cf = $('#cloud-flag');
    if (cf && !st.online) cf.hidden = true;
    bar.className = 'net-bar ' + cls;
    bar.innerHTML = html;
    bar.hidden = !html;
    const b = $('#net-rejected');
    if (b) b.addEventListener('click', showRejected);
  }
  function showRejected() {
    const list = KBGOffline.rejected();
    const m = App.modal({
      title: 'Opérations hors ligne refusées',
      size: 'wide',
      body: `<p class="help">Ces opérations faites hors ligne n’ont pas pu être enregistrées par le serveur (par exemple un produit supprimé entre-temps). Refaites-les si besoin, puis effacez-les de la liste.</p>
        <div class="table-wrap"><table><thead><tr><th>Faite le</th><th>Opération</th><th>Motif du refus</th><th></th></tr></thead><tbody>
        ${list.map((r) => `<tr><td>${esc(r.payload.offline_at || r.at)}</td><td>${r.channel === 'sales:create' ? 'Vente' : 'Dépense'}</td><td>${esc(r.error)}</td>
          <td><button class="btn small danger rej-del" data-id="${esc(r.id)}">Effacer</button></td></tr>`).join('')}</tbody></table></div>`,
      footer: '<button class="btn" data-close>Fermer</button>',
    });
    App.on(m.el, 'click', '.rej-del', (e, b) => { KBGOffline.clearRejected(b.dataset.id); b.closest('tr').remove(); renderNetBar(KBGOffline.status()); });
  }
  if (window.KBGOffline) { KBGOffline.onChange(renderNetBar); renderNetBar(KBGOffline.status()); }

  // Application installable et utilisable sans réseau (fichiers gardés sur l'appareil)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  watchVersion();
  setInterval(watchVersion, 20000);

  // ---------------------------------------------------------------- démarrage
  async function start() {
    let session;
    try {
      session = await window.api.session();
    } catch (err) {
      return App.showLogin(err.message || 'Le serveur Ets KBG ne répond pas.');
    }
    if (!session.user) return App.showLogin();
    App.user = session.user;
    App.permissions = session.permissions || [];
    $('#login-screen').hidden = true;
    $('#app').hidden = false;
    $('#user-name').textContent = App.user.full_name;
    $('#user-role').textContent = App.user.role_name;
    if (App.user.must_change) { App.showPasswordChange(true); return; }
    $$('#nav button').forEach((b) => { b.hidden = !allowed(b.dataset.view); });
    try {
      await App.loadSettings();
    } catch (err) {
      $('#view').innerHTML = `<div class="notice danger">Erreur au démarrage : ${esc(err.message)}</div>`;
      return;
    }
    await refreshCloudFlag();
    refreshUpdateBanner();
    if (updateTimer) clearInterval(updateTimer);
    updateTimer = setInterval(refreshUpdateBanner, 60e3);
    if (cloudTimer) clearInterval(cloudTimer);
    cloudTimer = setInterval(refreshCloudFlag, 20000);
    App.navigate(allowed('dashboard') ? 'dashboard' : allowed('sales') ? 'sales' : 'products');
  }

  $('#app').hidden = true;
  start();
})();
