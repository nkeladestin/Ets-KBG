/* Écran : Paramètres (boutique, cloud MongoDB Atlas, utilisateurs, sauvegardes, historique) */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;

  const ACTION_LABELS = {
    produit_cree: 'Produit créé', produit_modifie: 'Produit modifié', produit_archive: 'Produit archivé', produit_restaure: 'Produit restauré',
    stock_ajuste: 'Stock ajusté', vente_enregistree: 'Vente enregistrée', vente_annulee: 'Vente annulée', achat_valide: 'Achat validé',
    client_cree: 'Client créé', client_modifie: 'Client modifié', client_archive: 'Client archivé', client_restaure: 'Client restauré',
    fournisseur_cree: 'Fournisseur créé', fournisseur_modifie: 'Fournisseur modifié', fournisseur_archive: 'Fournisseur archivé', fournisseur_restaure: 'Fournisseur restauré',
    depense_ajoutee: 'Dépense ajoutée', depense_modifiee: 'Dépense modifiée', depense_supprimee: 'Dépense supprimée',
    parametres_modifies: 'Paramètres modifiés', demo_chargee: 'Démonstration chargée', demo_supprimee: 'Démonstration supprimée',
    connexion: 'Connexion', connexion_echouee: 'Échec de connexion', utilisateur_cree: 'Utilisateur créé', utilisateur_modifie: 'Utilisateur modifié',
    mot_de_passe_reinitialise: 'Mot de passe réinitialisé', mot_de_passe_change: 'Mot de passe changé',
  };
  const SECTIONS = [
    ['boutique', 'Boutique et reçu', 'parametres.gerer'],
    ['cloud', 'Stockage cloud', 'cloud.gerer'],
    ['mobile', 'Accès mobile', 'parametres.gerer'],
    ['maj', 'Mises à jour', 'parametres.gerer'],
    ['utilisateurs', 'Utilisateurs', 'utilisateurs.gerer'],
    ['sauvegardes', 'Sauvegardes', 'sauvegardes.gerer'],
    ['historique', 'Historique', 'audit.voir'],
  ];
  let section = null;

  const size = (b) => (b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(b / 1024)) + ' Ko');

  App.views.settings = {
    title: 'Paramètres',
    async render(container, params = {}) {
      const visible = SECTIONS.filter(([, , perm]) => App.can(perm));
      if (params.section) section = params.section;
      if (!visible.some(([k]) => k === section)) section = visible[0][0];
      container.innerHTML = `<div class="tabs">${visible.map(([k, l]) => `<button data-tab="${k}" class="${k === section ? 'active' : ''}">${l}</button>`).join('')}</div>
        <div id="st-body"></div>`;
      App.on(container, 'click', '.tabs button', (e, b) => App.navigate('settings', { section: b.dataset.tab }));
      const body = $('#st-body', container);
      const renderers = { boutique, cloud, mobile, maj, utilisateurs, sauvegardes, historique };
      await renderers[section](body);
    },
  };

  // =================================================================== Boutique
  async function boutique(root) {
    const s = await App.api('settings:get');
    root.innerHTML = `
      <form class="card" id="st-form" novalidate style="max-width:900px">
        <h2>Établissement (en-tête du reçu)</h2>
        <div class="form-grid">
          <label class="field"><span class="req">Nom de l’établissement</span><input name="shop_name" maxlength="80" value="${esc(s.shop_name)}"></label>
          <label class="field"><span>Activité</span><input name="shop_category" maxlength="60" value="${esc(s.shop_category)}" placeholder="ALIMENTATION"></label>
          <label class="field full"><span>Adresse</span><input name="shop_address" maxlength="200" value="${esc(s.shop_address)}"></label>
          <label class="field"><span>N° impôt</span><input name="shop_tax_id" maxlength="40" value="${esc(s.shop_tax_id)}"></label>
          <label class="field"><span>RCCM</span><input name="shop_rccm" maxlength="60" value="${esc(s.shop_rccm)}"></label>
          <label class="field full"><span>Téléphone(s)</span><input name="shop_phone" maxlength="80" value="${esc(s.shop_phone)}"></label>
          <label class="field full"><span>Message en bas du reçu</span><input name="receipt_footer" maxlength="200" value="${esc(s.receipt_footer)}"></label>
        </div>
        <h3>Monnaie</h3>
        <div class="form-grid">
          <label class="field"><span class="req">Monnaie (symbole affiché)</span><input name="currency" maxlength="8" value="${esc(s.currency)}" placeholder="FC"></label>
          <label class="field"><span>Affichage des montants</span>
            <select name="money_decimals"><option value="0">Sans décimales (ex. 2 500 FC)</option><option value="2">Avec 2 décimales (ex. 12,50 $)</option></select></label>
          <label class="field"><span>Taux : 1 USD = … ${esc(s.currency)}</span><input name="usd_rate" inputmode="decimal" value="${s.usd_rate ? Units.moneyToInput(s.usd_rate) : ''}" placeholder="ex. 2800 (vide = ne pas afficher)">
            <span class="help">Affiche l’équivalent en dollars sur le reçu et à la caisse.</span></label>
        </div>
        <h3>Reçu</h3>
        <div class="form-grid">
          <label class="field"><span>Largeur du papier</span>
            <select name="paper_width_mm"><option value="80">80 mm</option><option value="58">58 mm</option></select></label>
          <label class="check full"><input type="checkbox" name="auto_print" ${s.auto_print ? 'checked' : ''}> Imprimer automatiquement le reçu après chaque vente</label>
          <p class="help full">Dans la fenêtre « Ets KBG » ouverte par le raccourci du Bureau, le reçu part directement sur l’<strong>imprimante par défaut de Windows</strong> : choisissez l’imprimante ticket comme imprimante par défaut. Sur un téléphone, la fenêtre d’impression du navigateur s’ouvre (« Enregistrer en PDF » possible).</p>
        </div>
        <h3>Ventes</h3>
        <label class="check"><input type="checkbox" name="allow_negative_stock" ${s.allow_negative_stock ? 'checked' : ''}>
          Autoriser la vente même si le stock enregistré est insuffisant (stock négatif)</label>
        <p class="help">Désactivé par défaut : une vente est refusée si le stock est insuffisant.</p>
        <p class="help">Changer la monnaie ne convertit pas les montants déjà enregistrés : choisissez-la au début.</p>
        <div class="row mt"><span class="spacer"></span><button class="btn primary" id="st-save" type="button">Enregistrer les paramètres</button></div>
      </form>`;
    const form = $('#st-form', root);
    form.elements.money_decimals.value = String(s.money_decimals);
    form.elements.paper_width_mm.value = String(s.paper_width_mm);
    const btn = $('#st-save', root);
    btn.addEventListener('click', async () => {
      const saved = await App.submit(form, btn, () => App.api('settings:update', App.formData(form), { silent: true }));
      if (!saved) return;
      const err = $('.form-error', form); if (err) err.classList.add('hidden');
      await App.loadSettings();
      App.toast('Paramètres enregistrés.', 'success');
    });
  }

  // =================================================================== Cloud
  async function cloud(root) {
    const info = await App.api('app:info');
    if (info.mode === 'cloud') return cloudServer(root, info);
    const st = await App.api('cloud:status');
    const stateLine = !st.configured ? '<span class="badge grey">Non configuré</span>'
      : !st.enabled ? '<span class="badge grey">Désactivé</span>'
        : st.last_error ? '<span class="badge out">Hors connexion</span>'
          : st.pending ? `<span class="badge low">${st.pending} élément(s) en attente</span>` : '<span class="badge ok">À jour</span>';
    root.innerHTML = `
      <div class="grid grid-2">
        <form class="card" id="cl-form" novalidate>
          <h2>Stockage cloud MongoDB Atlas</h2>
          <p class="small">Toutes les données (produits, ventes, achats, dépenses, clients, utilisateurs…) sont copiées automatiquement dans votre base MongoDB Atlas, quelques secondes après chaque opération. La boutique continue de fonctionner <strong>sans Internet</strong> : les envois en attente partent dès que la connexion revient.</p>
          ${!st.driver_ok ? '<div class="notice danger">Le module MongoDB est absent du dossier node_modules de l’application.</div>' : ''}
          <div class="pay-methods" id="cl-mode" style="margin:6px 0 12px">
            <label data-mode="simple" class="active">Saisie simple</label>
            <label data-mode="uri">Chaîne de connexion complète</label>
          </div>
          <input type="hidden" name="mode" value="simple">
          <div class="form-grid" id="cl-simple">
            <label class="field"><span>Nom du cluster (pour vous repérer)</span><input name="cluster_name" maxlength="60" value="${esc(st.cluster_name || '')}" placeholder="ex. Nkela Destin"></label>
            <label class="field"><span class="req">Adresse du cluster</span><input name="host" autocomplete="off" spellcheck="false" value="${esc(st.host || '')}" placeholder="cluster0.ab1cd.mongodb.net">
              <span class="help">Atlas › Connect › Drivers : la partie après « @ » et avant « / ».</span></label>
            <label class="field"><span class="req">Utilisateur de la base</span><input name="user" autocomplete="off" spellcheck="false" value="${esc(st.user || '')}">
              <span class="help">Atlas › Database Access.</span></label>
            <label class="field"><span class="${st.configured ? '' : 'req'}">Mot de passe</span><input name="password" type="password" autocomplete="new-password" placeholder="${st.configured ? '•••••• (laisser vide pour garder)' : ''}"></label>
          </div>
          <div class="form-grid hidden" id="cl-uri">
            <label class="field full"><span class="req">Chaîne de connexion Atlas</span>
              <input name="uri" autocomplete="off" spellcheck="false" placeholder="${st.configured ? esc(st.uri_masked) + '  (laisser vide pour garder)' : 'mongodb+srv://utilisateur:<db_password>@cluster0.xxxxx.mongodb.net/'}">
              <span class="help">Atlas › votre cluster › <strong>Connect</strong> › <strong>Drivers</strong> : copiez la chaîne et remplacez &lt;db_password&gt; par le mot de passe de l’utilisateur.</span></label>
          </div>
          <div class="form-grid">
            <label class="field"><span>Nom de la base</span><input name="db_name" maxlength="38" value="${esc(st.db_name || 'ets_kbg')}">
              <span class="help">Gardez « ets_kbg » pour séparer ces données des autres applications du même cluster.</span></label>
            <label class="check" style="align-self:center"><input type="checkbox" name="enabled" ${st.enabled || !st.configured ? 'checked' : ''}> Activer la synchronisation</label>
          </div>
          <p class="help">Le mot de passe reste sur cet ordinateur et n’est jamais réaffiché.</p>
          <div class="row mt">
            <button class="btn" type="button" id="cl-test">Tester la connexion</button>
            <span class="spacer"></span>
            <button class="btn primary" type="button" id="cl-save">Enregistrer</button>
          </div>
        </form>
        <div>
          <div class="card">
            <h2>État</h2>
            <p>${stateLine}</p>
            <table>
              <tr><td>Base</td><td>${esc(st.db_name || '—')}</td></tr>
              <tr><td>Connexion</td><td class="small">${esc(st.uri_masked || '—')}</td></tr>
              <tr><td>Dernier envoi réussi</td><td>${st.last_sync_at ? App.date(st.last_sync_at) : '—'}</td></tr>
              ${st.last_error ? `<tr><td>Dernière erreur</td><td class="small" style="color:var(--danger)">${esc(st.last_error)}<br>${App.date(st.last_error_at)}</td></tr>` : ''}
            </table>
            <div class="row mt">
              <button class="btn" id="cl-sync" ${st.enabled ? '' : 'disabled'}>Synchroniser maintenant</button>
            </div>
          </div>
          <div class="card">
            <h2>Récupérer les données depuis le cloud</h2>
            <p class="small">Nouvel ordinateur, panne, vol : configurez la même chaîne de connexion et le même nom de base (synchronisation <strong>désactivée</strong>), enregistrez, puis restaurez. Les données de ce PC sont d’abord sauvegardées.</p>
            <button class="btn danger" id="cl-restore" ${st.configured ? '' : 'disabled'}>Restaurer depuis le cloud…</button>
          </div>
          <div class="card">
            <h2>Préparer Atlas (une seule fois)</h2>
            <ol class="small" style="padding-left:18px;margin:0">
              <li>Sur cloud.mongodb.com, créez un cluster (le niveau gratuit M0 suffit pour démarrer).</li>
              <li><strong>Database Access</strong> : créez un utilisateur avec un mot de passe long (rôle « Read and write to any database »).</li>
              <li><strong>Network Access</strong> : ajoutez l’adresse IP de la boutique, ou 0.0.0.0/0 si l’adresse change souvent (le mot de passe protège alors l’accès).</li>
              <li><strong>Connect › Drivers</strong> : copiez la chaîne de connexion ici.</li>
            </ol>
          </div>
        </div>
      </div>`;
    const form = $('#cl-form', root);
    App.on($('#cl-mode', root), 'click', 'label', (e, l) => {
      const mode = l.dataset.mode;
      form.elements.mode.value = mode;
      App.$$('#cl-mode label', root).forEach((x) => x.classList.toggle('active', x === l));
      $('#cl-simple', root).classList.toggle('hidden', mode !== 'simple');
      $('#cl-uri', root).classList.toggle('hidden', mode !== 'uri');
    });
    const testBtn = $('#cl-test', root);
    testBtn.addEventListener('click', async () => {
      const d = App.formData(form);
      testBtn.disabled = true; testBtn.textContent = 'Test en cours…';
      try {
        const r = await App.api('cloud:test', d, { silent: true });
        const msg = r.empty ? 'Connexion réussie : la base est vide, prête à recevoir les données.'
          : r.same_installation ? 'Connexion réussie : la base contient déjà les données de cette boutique.'
            : `Connexion réussie, mais la base contient les données de « ${r.remote_shop || 'une autre installation'} » (mise à jour ${App.date(r.remote_updated_at)}).`;
        App.toast(msg, r.empty || r.same_installation ? 'success' : 'warning', 9000);
      } catch (err) {
        App.formError(form, err.message);
      } finally {
        testBtn.disabled = false; testBtn.textContent = 'Tester la connexion';
      }
    });
    const saveBtn = $('#cl-save', root);
    saveBtn.addEventListener('click', async () => {
      saveBtn.textContent = 'Vérification…';
      const r = await App.submit(form, saveBtn, () => App.api('cloud:configure', App.formData(form), { silent: true }));
      saveBtn.textContent = 'Enregistrer';
      if (!r) return;
      App.toast(r.enabled ? 'Stockage cloud activé : envoi des données en cours.' : 'Configuration enregistrée (synchronisation désactivée).', 'success');
      setTimeout(() => { App.refreshCloudFlag(); App.navigate('settings', { section: 'cloud' }); }, 1500);
    });
    $('#cl-sync', root).addEventListener('click', async (e) => {
      e.target.disabled = true; e.target.textContent = 'Envoi…';
      try {
        const r = await App.api('cloud:syncNow');
        App.toast(r.sent ? `${r.sent} élément(s) envoyé(s) vers Atlas.` : 'Tout est déjà à jour dans le cloud.', 'success');
      } catch (_) { /* message affiché */ }
      App.refreshCloudFlag();
      App.navigate('settings', { section: 'cloud' });
    });
    $('#cl-restore', root).addEventListener('click', async () => {
      let sum;
      try { sum = await App.api('cloud:remoteSummary'); } catch (_) { return; }
      const ok = await App.confirm({
        title: 'Restaurer depuis le cloud ?',
        danger: true,
        confirmText: 'Remplacer les données de ce PC',
        message: `<p>Base « ${esc(sum.db_name)} » : <strong>${esc(sum.shop_name || '')}</strong>, mise à jour le ${App.date(sum.updated_at)}<br>
          ${sum.products} produit(s), ${sum.sales} vente(s), ${sum.purchases} achat(s), ${sum.expenses} dépense(s), ${sum.customers} client(s).</p>
          <p class="notice danger">Les données de cet ordinateur seront <strong>remplacées</strong> par celles du cloud (y compris les utilisateurs et mots de passe).</p>
          <p class="small">Une copie des données actuelles est d’abord enregistrée dans le dossier des sauvegardes.</p>`,
      });
      if (!ok) return;
      try {
        const r = await App.api('cloud:restore');
        App.toast(`Données récupérées depuis le cloud (${r.products} produits, ${r.sales} ventes). Copie de sécurité : ${r.safety_backup}`, 'success', 9000);
        setTimeout(() => window.location.reload(), 1500);
      } catch (_) { /* message affiché */ }
    });
  }

  // =================================================================== Accès mobile
  async function mobile(root) {
    root.innerHTML = '<div class="card" style="max-width:900px"><h2>Ouvrir Ets KBG sur un téléphone ou une tablette</h2><div id="m-body"></div></div>';
    await App.renderMobileLinks($('#m-body', root), { manage: true });
  }

  // =================================================================== Mises à jour
  /** Serveur en ligne (Render) : état de la base et de la bascule depuis le PC. */
  async function cloudServer(root, info) {
    const st = await App.api('cloud:status');
    const etat = {
      actif: ['ok', 'Actif — le serveur en ligne enregistre tout dans MongoDB Atlas'],
      attente: ['low', 'Bascule en cours — en attente des dernières ventes du PC de la boutique (lecture seule)'],
    }[info.cloud_state] || ['grey', info.cloud_state];
    root.innerHTML = `
      <div class="card">
        <h2>Ets KBG en ligne</h2>
        <p>État : <span class="badge ${etat[0]}">${esc(etat[1])}</span></p>
        <p class="small">Base : <strong>${esc(st.db_name)}</strong> sur <strong>${esc(st.host)}</strong>${st.last_sync_at ? ` · dernier enregistrement ${App.date(st.last_sync_at)}` : ''}${st.last_error ? ` · <span style="color:var(--danger)">${esc(st.last_error)}</span>` : ''}</p>
        <p class="help">Chaque opération est confirmée seulement après son enregistrement dans MongoDB Atlas. Les appareils sans réseau gardent leurs ventes et dépenses et les envoient automatiquement au retour de la connexion.</p>
        ${info.cloud_state === 'attente' ? `
          <div class="notice warn mt">Le PC de la boutique doit envoyer ses dernières ventes : ouvrez Ets KBG sur ce PC (connecté à Internet), il se met à jour puis passe la main tout seul en quelques minutes.
          <br>Si ce PC n’est plus utilisé ou ne peut pas démarrer, vous pouvez terminer la bascule maintenant : les ventes faites sur ce PC et pas encore envoyées resteraient alors seulement sur ce PC.</div>
          <div class="row mt"><button class="btn danger" id="cs-force">Terminer la bascule maintenant</button></div>` : ''}
      </div>`;
    const f = $('#cs-force', root);
    if (f) f.addEventListener('click', async () => {
      if (!(await App.confirm({ title: 'Terminer la bascule', message: '<p>Le serveur en ligne devient le seul à enregistrer les données, sans attendre le PC de la boutique.</p><p class="notice warn">Les ventes faites sur le PC et pas encore envoyées ne seront pas reprises automatiquement.</p>', confirmText: 'Terminer la bascule', danger: true }))) return;
      try { await App.api('cloud:takeover'); App.toast('Le serveur en ligne est maintenant actif.', 'success'); } catch (_) { /* affiché */ }
      cloudServer(root, await App.api('app:info'));
    });
  }

  async function maj(root) {
    const info = await App.api('app:info');
    if (info.mode === 'cloud') {
      root.innerHTML = `<div class="card"><h2>Mises à jour</h2><p>Ets KBG est hébergé en ligne : chaque nouvelle version publiée sur GitHub et déployée sur Render est utilisée tout de suite par tous les appareils (ils se rechargent automatiquement).</p>
        <p class="help">Version en ligne : ${esc(info.version)}.</p></div>`;
      return;
    }
    const u = await App.api('update:status');
    const label = {
      a_jour: ['ok', 'À jour'], disponible: ['low', 'Nouvelle version disponible'], telechargement: ['low', 'Téléchargement…'],
      prete: ['ok', `Version ${u.ready_version} prête à installer`], erreur: ['out', 'Erreur'],
    }[u.status] || ['grey', u.status];
    root.innerHTML = `
      <div class="grid grid-2">
        <div class="card">
          <h2>Mises à jour automatiques</h2>
          <table>
            <tr><td>Version installée</td><td><strong>${esc(u.current)}</strong></td></tr>
            <tr><td>Dernière version publiée</td><td>${esc(u.latest || '—')}</td></tr>
            <tr><td>État</td><td><span class="badge ${label[0]}">${esc(label[1])}</span></td></tr>
            <tr><td>Dernière vérification</td><td>${u.checked_at ? App.date(u.checked_at) : '—'}</td></tr>
            ${u.error ? `<tr><td>Erreur</td><td class="small" style="color:var(--danger)">${esc(u.error)}</td></tr>` : ''}
          </table>
          ${u.notes ? `<h3>Nouveautés</h3><p class="small" style="white-space:pre-line">${esc(u.notes)}</p>` : ''}
          <div class="row mt">
            <button class="btn" id="upd-check">Vérifier maintenant</button>
            ${u.status === 'prete' ? `<button class="btn primary" id="upd-install">Installer la version ${esc(u.ready_version)}</button>` : ''}
          </div>
          <p class="help">Ets KBG vérifie toutes les 30 minutes. Une nouvelle version est téléchargée en arrière-plan, son empreinte est contrôlée, puis elle s’installe toute seule dès que la caisse est libre (2 minutes sans opération). Les téléphones se rechargent automatiquement. Vos données ne sont jamais touchées.</p>
        </div>
        <form class="card" id="upd-form" novalidate>
          <h2>Réglages</h2>
          <label class="field"><span>Adresse du site de mises à jour (Render)</span>
            <input name="url" value="${esc(u.url)}" placeholder="https://ets-kbg.onrender.com" spellcheck="false"></label>
          <label class="check mt"><input type="checkbox" name="auto_install" ${u.auto_install ? 'checked' : ''}> Installer automatiquement les mises à jour (recommandé)</label>
          <label class="check"><input type="checkbox" name="enabled" ${u.enabled ? 'checked' : ''}> Rechercher les mises à jour</label>
          <div class="row mt"><span class="spacer"></span><button class="btn primary" type="button" id="upd-save">Enregistrer</button></div>
        </form>
      </div>`;
    const reload = () => App.navigate('settings', { section: 'maj' });
    $('#upd-check', root).addEventListener('click', async (e) => {
      e.target.disabled = true; e.target.textContent = 'Vérification… (jusqu’à 1 minute)';
      try {
        const r = await App.api('update:check');
        App.toast(r.status === 'a_jour' ? 'Ets KBG est à jour.' : r.status === 'prete' ? `Version ${r.ready_version} prête à installer.` : r.error || 'Vérification terminée.', r.status === 'erreur' ? 'error' : 'success', 7000);
      } catch (_) { /* affiché */ }
      App.refreshUpdateBanner();
      reload();
    });
    const inst = $('#upd-install', root);
    if (inst) inst.addEventListener('click', () => App.installUpdate(u.ready_version));
    const form = $('#upd-form', root);
    const btn = $('#upd-save', root);
    btn.addEventListener('click', async () => {
      const r = await App.submit(form, btn, () => App.api('update:configure', App.formData(form), { silent: true }));
      if (r) { App.toast('Réglages enregistrés.', 'success'); reload(); }
    });
  }

  // =================================================================== Utilisateurs
  async function utilisateurs(root) {
    const { users, roles } = await App.api('users:list');
    root.innerHTML = `
      <div class="row" style="margin-bottom:12px"><p class="help" style="margin:0">Chaque personne a son identifiant : le journal indique qui a fait quoi. Les caissiers ne voient que les ventes et les clients.</p>
        <span class="spacer"></span><button class="btn primary" id="u-new">Nouvel utilisateur</button></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Nom</th><th>Identifiant</th><th>Rôle</th><th>État</th><th>Dernière connexion</th><th></th></tr></thead>
        <tbody>${users.map((u) => `<tr data-id="${u.id}"><td><strong>${esc(u.full_name)}</strong></td><td>${esc(u.username)}</td><td>${esc(u.role_name)}</td>
          <td>${u.active ? '<span class="badge ok">Actif</span>' : '<span class="badge grey">Désactivé</span>'}${u.must_change ? ' <span class="badge low">Mot de passe à changer</span>' : ''}</td>
          <td>${u.last_login ? App.date(u.last_login) : '—'}</td>
          <td><div class="actions"><button class="btn small u-edit">Modifier</button><button class="btn small u-pwd">Mot de passe…</button></div></td></tr>`).join('')}</tbody>
      </table></div>
      <div class="card mt"><h2>Rôles</h2><table>
        <tr><td><strong>${esc(roles.admin.name)}</strong></td><td class="small">Tout, y compris utilisateurs et stockage cloud.</td></tr>
        <tr><td><strong>${esc(roles.gerant.name)}</strong></td><td class="small">Tout sauf utilisateurs et configuration du cloud.</td></tr>
        <tr><td><strong>${esc(roles.caissier.name)}</strong></td><td class="small">Ventes (sans annulation), réimpression des reçus, clients, consultation des produits.</td></tr>
      </table></div>`;
    const roleOptions = Object.entries(roles).map(([k, r]) => `<option value="${k}">${esc(r.name)}</option>`).join('');
    const reload = () => App.navigate('settings', { section: 'utilisateurs' });
    const openForm = (u) => {
      const form = App.html(`<form class="form-grid" novalidate>
        <label class="field full"><span class="req">Nom complet</span><input name="full_name" maxlength="80" value="${esc(u ? u.full_name : '')}" autofocus></label>
        <label class="field"><span class="req">Identifiant</span><input name="username" maxlength="40" autocapitalize="none" value="${esc(u ? u.username : '')}" placeholder="ex. caisse1"></label>
        <label class="field"><span class="req">Rôle</span><select name="role">${roleOptions}</select></label>
        ${u ? `<label class="check full"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Compte actif</label>`
          : '<label class="field full"><span class="req">Mot de passe provisoire</span><input name="password" type="text" autocomplete="off"><span class="help">La personne devra le changer à sa première connexion (6 caractères minimum).</span></label>'}
      </form>`);
      form.elements.role.value = u ? u.role : 'caissier';
      const m = App.modal({
        title: u ? `Modifier ${u.username}` : 'Nouvel utilisateur', body: form,
        footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="uf-save">Enregistrer</button>',
      });
      const btn = $('#uf-save', m.el);
      btn.addEventListener('click', async () => {
        const d = App.formData(form);
        const r = await App.submit(form, btn, () => (u ? App.api('users:update', { ...d, id: u.id }, { silent: true }) : App.api('users:create', d, { silent: true })));
        if (!r) return;
        m.close(); App.toast('Utilisateur enregistré.', 'success'); reload();
      });
    };
    $('#u-new', root).addEventListener('click', () => openForm(null));
    App.on(root, 'click', '.u-edit', (e, b) => openForm(users.find((x) => x.id === Number(b.closest('tr').dataset.id))));
    App.on(root, 'click', '.u-pwd', async (e, b) => {
      const u = users.find((x) => x.id === Number(b.closest('tr').dataset.id));
      const pwd = await App.confirm({
        title: `Nouveau mot de passe pour ${u.username}`,
        message: 'La personne devra le changer à sa prochaine connexion.',
        confirmText: 'Enregistrer',
        input: { label: 'Mot de passe provisoire', required: true, minLength: 6, error: '6 caractères au minimum.' },
      });
      if (!pwd) return;
      try { await App.api('users:resetPassword', { id: u.id, password: pwd }); App.toast('Mot de passe provisoire enregistré.', 'success'); reload(); } catch (_) { /* affiché */ }
    });
  }

  // =================================================================== Sauvegardes
  async function sauvegardes(root) {
    const [info, demo] = await Promise.all([App.api('backup:info'), App.api('demo:status')]);
    root.innerHTML = `
      <div class="grid grid-2">
        <div class="card">
          <h2>Données et sauvegardes</h2>
          <p class="small">Les données de travail sont sur l’ordinateur de la boutique, dans le fichier :</p>
          <p><code class="path">${esc(info.db_path)}</code></p>
          <p class="small">Sauvegarde automatique chaque jour (14 gardées) et copie dans le cloud si elle est activée.</p>
          <div class="row mt">
            <button class="btn primary" id="bk-create">Créer une sauvegarde</button>
            <label class="btn" for="bk-file">Restaurer depuis un fichier…</label>
            <input type="file" id="bk-file" accept=".json,application/json" hidden>
            <button class="btn" id="bk-folder">Ouvrir le dossier</button>
          </div>
          <h3>Sauvegardes enregistrées</h3>
          ${info.backups.length ? `<div class="table-wrap" style="max-height:420px"><table><thead><tr><th>Fichier</th><th>Date</th><th class="num">Taille</th><th></th></tr></thead>
            <tbody>${info.backups.slice(0, 40).map((b) => `<tr data-name="${esc(b.name)}"><td class="small">${esc(b.name)}</td><td>${App.date(b.modified)}</td><td class="num">${size(b.size)}</td>
              <td><div class="actions"><a class="btn small" href="/api/sauvegardes/${encodeURIComponent(b.name)}" download>Télécharger</a><button class="btn small danger bk-restore">Restaurer</button></div></td></tr>`).join('')}</tbody></table></div>`
            : '<p class="muted small">Aucune sauvegarde pour le moment.</p>'}
          <p class="help">« Télécharger » enregistre la sauvegarde sur l’appareil utilisé (clé USB, téléphone…).</p>
        </div>
        <div class="card">
          <h2>Données de démonstration</h2>
          ${demo.loaded
            ? `<p>Des données de démonstration sont présentes (éléments marqués <span class="badge demo">DÉMO</span> / « [DÉMO] »).</p>
               <button class="btn danger" id="demo-remove">Supprimer les données de démonstration</button>`
            : `<p class="small">Ajoute des produits, achats, ventes et dépenses fictifs pour découvrir l’application. Ils sont marqués « [DÉMO] » et supprimables en un clic.</p>
               <button class="btn" id="demo-load">Charger les données de démonstration</button>`}
        </div>
      </div>`;
    const reload = () => App.navigate('settings', { section: 'sauvegardes' });

    $('#bk-create', root).addEventListener('click', async () => {
      try { const r = await App.api('backup:create'); App.toast(`Sauvegarde créée : ${r.name}`, 'success'); reload(); } catch (_) { /* affiché */ }
    });
    $('#bk-folder', root).addEventListener('click', () => App.api('backup:openFolder').then(() => App.toast('Dossier ouvert sur l’ordinateur de la boutique.')).catch(() => {}));

    async function confirmRestore(info2) {
      const ok = await App.confirm({
        title: 'Restaurer cette sauvegarde ?',
        danger: true,
        confirmText: 'Remplacer les données actuelles',
        message: `<p><strong>${esc(info2.name)}</strong></p>
          <p>${esc(info2.shop_name || '—')} · ${info2.products} produit(s), ${info2.sales} vente(s), ${info2.purchases} achat(s), ${info2.expenses} dépense(s).<br>
          Dernière vente : ${info2.last_sale ? App.date(info2.last_sale) : '—'}</p>
          <p class="notice danger">Toutes les données actuelles seront <strong>remplacées</strong>. Les opérations faites depuis cette sauvegarde seront perdues (dans le cloud aussi, s’il est activé).</p>
          <p class="small">Une copie des données actuelles est d’abord enregistrée (« avant-restauration-… »).</p>`,
      });
      if (!ok) return;
      try {
        const r = await App.api('backup:restore', { name: info2.name });
        App.toast('Sauvegarde restaurée. Copie de sécurité : ' + r.safety_backup, 'success', 8000);
        setTimeout(() => window.location.reload(), 1200);
      } catch (_) { /* affiché */ }
    }
    App.on(root, 'click', '.bk-restore', async (e, b) => {
      try { confirmRestore(await App.api('backup:inspect', { name: b.closest('tr').dataset.name })); } catch (_) { /* affiché */ }
    });
    $('#bk-file', root).addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const content = await file.text();
        confirmRestore(await App.api('backup:upload', { filename: file.name, content }));
      } catch (_) { /* affiché */ }
    });

    const demoLoad = $('#demo-load', root);
    if (demoLoad) demoLoad.addEventListener('click', async () => {
      demoLoad.disabled = true;
      try { await App.api('demo:load'); App.toast('Données de démonstration chargées.', 'success'); await App.loadSettings(); reload(); } catch (_) { demoLoad.disabled = false; }
    });
    const demoRemove = $('#demo-remove', root);
    if (demoRemove) demoRemove.addEventListener('click', async () => {
      const ok = await App.confirm({
        title: 'Supprimer la démonstration',
        message: 'Supprimer tous les produits, ventes, achats, dépenses, clients et fournisseurs marqués « DÉMO » ? Vos propres données ne sont pas touchées.',
        confirmText: 'Supprimer', danger: true,
      });
      if (!ok) return;
      const r = await App.api('demo:remove');
      App.toast(r.kept_products
        ? `Démonstration supprimée. ${r.kept_products} produit(s) de démonstration utilisé(s) dans vos vraies ventes ont été archivés.`
        : 'Données de démonstration supprimées.', 'success', 7000);
      await App.loadSettings();
      reload();
    });
  }

  // =================================================================== Historique
  async function historique(root) {
    const rows = await App.api('audit:list', { limit: 300 });
    root.innerHTML = rows.length ? `<div class="table-wrap" style="max-height:calc(100vh - 220px)"><table>
      <thead><tr><th>Date</th><th>Opération</th><th>Détails</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="nowrap">${App.date(r.created_at)}</td><td>${esc(ACTION_LABELS[r.action] || r.action)}</td>
        <td class="small muted">${esc(describe(r.details))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Aucune opération enregistrée.</p>';
  }

  function describe(details) {
    let d;
    try { d = JSON.parse(details); } catch (_) { return details; }
    if (!d || typeof d !== 'object') return '';
    const parts = [];
    if (d.numero) parts.push(d.numero);
    if (d.nom) parts.push(d.nom);
    if (d.identifiant) parts.push('identifiant : ' + d.identifiant);
    if (d.role) parts.push('rôle : ' + d.role);
    if (d.par) parts.push('par ' + d.par);
    if (d.total !== undefined) parts.push('total ' + App.money(d.total));
    if (d.motif) parts.push('motif : ' + d.motif);
    if (d.amount !== undefined) parts.push(App.money(d.amount));
    if (d.category) parts.push(d.category);
    if (d.avant !== undefined && typeof d.avant === 'number') parts.push(`stock ${App.qty(d.avant)} → ${App.qty(d.apres)}`);
    if (d.champs) parts.push('champs : ' + d.champs.join(', '));
    if (!parts.length) {
      const keys = Object.keys(d);
      if (keys.length) parts.push('modifié : ' + keys.join(', '));
    }
    return parts.join(' · ');
  }
})();
