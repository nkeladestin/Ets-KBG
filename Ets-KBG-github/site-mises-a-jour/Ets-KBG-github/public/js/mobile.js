/* Accès depuis un téléphone : lien Wi-Fi et lien Internet, avec QR code. */
(function () {
  'use strict';
  const App = window.App;
  const { esc, $ } = App;

  const STATUS = {
    arret: ['grey', 'Arrêté'], telechargement: ['low', 'Téléchargement de l’outil (une seule fois)…'],
    demarrage: ['low', 'Démarrage…'], actif: ['ok', 'Actif'], erreur: ['out', 'Erreur'],
  };

  async function qrFor(url) {
    try { return (await App.api('mobile:qr', { url }, { silent: true })).svg; } catch (_) { return ''; }
  }

  function linkBlock(title, url, help) {
    return `<div class="mobile-link">
      <div class="mobile-qr" data-url="${esc(url)}"></div>
      <div>
        <div class="small muted">${title}</div>
        <div class="mobile-url"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></div>
        <div class="row" style="margin-top:6px">
          <button class="btn small m-copy" data-url="${esc(url)}">Copier le lien</button>
          <a class="btn small" href="https://wa.me/?text=${encodeURIComponent('Ets KBG : ' + url)}" target="_blank" rel="noopener">Envoyer par WhatsApp</a>
        </div>
        <div class="help">${help}</div>
      </div></div>`;
  }

  /** Affiche les liens dans root. manage = boutons Activer/Arrêter (administrateur, gérant). */
  App.renderMobileLinks = async (root, { manage = false } = {}) => {
    const info = await App.api('mobile:info');
    const net = info.internet;
    const [cls, label] = STATUS[net.status] || STATUS.arret;
    const perm = info.permanent;
    root.innerHTML = `
 ${perm && perm.cloud ? `<h3>Lien d’Ets KBG — pour tous les appareils, partout, à toute heure</h3>
        ${linkBlock('Adresse en ligne', perm.permanent_url, 'Ouvrez ce lien sur le téléphone puis « Ajouter à l’écran d’accueil » : Ets KBG s’ouvre alors comme une application, et continue de fonctionner sans réseau (les ventes partent au retour de la connexion). Chaque personne se connecte avec son identifiant.')}` : ''}
      ${perm && !perm.cloud ? `<h3>Lien permanent — pour tous les téléphones, même dans une autre ville</h3>
        ${linkBlock('Lien permanent (ne change jamais)', perm.permanent_url,
          perm.linked ? '<span class="badge ok">Relié à cet ordinateur</span> Ce lien mène toujours à la boutique : envoyez-le une seule fois, il reste valable même après un redémarrage.'
          : !perm.ready ? 'Le lien permanent demande que la connexion cloud (Paramètres › Cloud) soit configurée.'
          : !net.url ? 'Le lien permanent sera relié dès que le lien Internet ci-dessous sera actif.'
          : `Liaison en cours…${perm.error ? ` <span style="color:var(--danger)">(${esc(perm.error)})</span>` : ''} Le site Render peut mettre jusqu’à une minute à se réveiller.`)}` : ''}
      ${perm && perm.cloud ? '' : `<h3>Partout (4G, autre Wi-Fi…) — lien Internet</h3>
      ${net.url ? linkBlock('Lien Internet du moment (HTTPS)', net.url, 'Ce lien change à chaque redémarrage : utilisez plutôt le lien permanent ci-dessus.')
        : `<p class="small">État : <span class="badge ${cls}">${esc(label)}</span>${net.error ? ` <span class="small" style="color:var(--danger)">${esc(net.error)}</span>` : ''}</p>
           <p class="small muted">${net.available ? 'Le lien Internet n’est pas actif.' : 'Disponible uniquement sur l’ordinateur Windows de la boutique.'}</p>`}
      ${manage && net.available ? `<div class="row mt">
          ${net.url || net.status === 'demarrage' || net.status === 'telechargement'
            ? '<button class="btn danger" id="m-stop">Arrêter le lien Internet</button>'
            : '<button class="btn primary" id="m-start">Activer le lien Internet</button>'}
          <label class="check"><input type="checkbox" id="m-auto" ${net.auto ? 'checked' : ''}> Activer automatiquement au démarrage</label>
        </div>` : ''}
      <h3>Dans la boutique (même Wi-Fi que l’ordinateur)</h3>
      ${info.lan.length ? info.lan.map((u) => linkBlock('Lien Wi-Fi', u, 'Le téléphone doit être connecté au même Wi-Fi que l’ordinateur.')).join('') : '<p class="muted small">Aucun réseau détecté sur l’ordinateur.</p>'}
      <p class="help mt">L’ordinateur de la boutique doit rester allumé avec Ets KBG lancé. Chaque personne se connecte avec son identifiant.
        Sur le téléphone : menu du navigateur › « Ajouter à l’écran d’accueil » pour avoir l’icône Ets KBG.</p>`}`;
    if (perm && !perm.cloud && perm.ready && net.url && !perm.linked) {
      App.api('mobile:relay', null, { silent: true }).then((r) => { if (r && r.linked) App.renderMobileLinks(root, { manage }); }).catch(() => {});
    }
    for (const el of App.$$('.mobile-qr', root)) el.innerHTML = await qrFor(el.dataset.url);
    App.on(root, 'click', '.m-copy', async (e, b) => {
      try { await navigator.clipboard.writeText(b.dataset.url); App.toast('Lien copié.', 'success'); } catch (_) { window.prompt('Copiez le lien :', b.dataset.url); }
    });
    const reload = () => App.renderMobileLinks(root, { manage });
    const startBtn = $('#m-start', root);
    if (startBtn) startBtn.addEventListener('click', async () => {
      startBtn.disabled = true; startBtn.textContent = 'Activation… (jusqu’à 1 minute)';
      try {
        const r = await App.api('mobile:start');
        App.toast(r.url ? 'Lien Internet actif.' : 'Le lien Internet n’a pas pu démarrer : ' + (r.error || ''), r.url ? 'success' : 'error', 8000);
      } catch (_) { /* affiché */ }
      reload();
    });
    const stopBtn = $('#m-stop', root);
    if (stopBtn) stopBtn.addEventListener('click', async () => { await App.api('mobile:stop'); App.toast('Lien Internet arrêté.'); reload(); });
    const auto = $('#m-auto', root);
    if (auto) auto.addEventListener('change', async () => { await App.api('mobile:auto', { auto: auto.checked }); App.toast(auto.checked ? 'Le lien démarrera avec l’application.' : 'Démarrage automatique désactivé.'); });
  };
})();
