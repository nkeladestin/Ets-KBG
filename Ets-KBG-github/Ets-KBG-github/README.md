# Ets KBG — version 2 (serveur Node.js + MongoDB Atlas)

Gestion de la boutique de vivres **Ets KBG** : produits, stock, ventes, achats, fournisseurs, clients, dépenses, rapports, reçus, sauvegardes — avec **copie automatique des données dans MongoDB Atlas**.

Architecture reprise de **DNK HOLDINGS (gestion de fonds)** : serveur Node.js, application ouverte dans le navigateur (PC et téléphones sur le même Wi-Fi), connexion par utilisateur avec rôles, lanceur `Ets KBG.exe` compilé par le compilateur C# de Windows, icône près de l'horloge. Mode d'emploi : **LISEZMOI.txt**.

## Architecture

```
Navigateur (PC, téléphone)  ──HTTP + cookie de session──►  server.js (port 3860)
                                                              │  contrôle des autorisations
                                                              ▼
                                         src/api.js  (actions + autorisation requise)
                                                              │
                                     src/services/*  (règles métier, validation)
                                                              │
                              src/db/store.js  (fichier JSON local, transactions)
                                                              │ après chaque enregistrement
                                                              ▼
                              src/cloud/cloud.js  ──pilote officiel mongodb──►  MongoDB Atlas
```

- **Local d'abord** : le fichier `Documents\Ets KBG\donnees-ets-kbg.json` reste la copie de travail ; la boutique vend même sans Internet.
- **Cloud** : chaque table devient une collection (`products`, `sales`, `purchases`, `expenses`, `customers`, `suppliers`, `stock_movements`, `audit_log`, `users`) ; `_id` = numéro de l'élément ; la collection `etat` contient paramètres, numérotation et identifiant d'installation.
  - Envoi 4 s après chaque modification, nouvel essai toutes les 60 s en cas d'échec, contrôle toutes les 5 min.
  - Seuls les documents modifiés partent (empreinte SHA-1 par document) ; les suppressions sont propagées.
  - **Jamais d'écrasement** d'une base Atlas appartenant à une autre installation (identifiant d'installation vérifié).
  - **Restauration depuis le cloud** pour un nouveau PC, avec copie de sécurité locale avant.
  - La chaîne de connexion reste dans `cloud-config.json` sur le PC et n'est jamais renvoyée à l'interface.
- **Sécurité** : mots de passe scrypt + sel, `admin/admin` à changer à la première connexion, blocage après 5 essais, cookie `HttpOnly` + `SameSite=Strict`, en-tête anti-CSRF obligatoire, autorisations vérifiées côté serveur pour chaque action, CSP stricte, journal des connexions et opérations.
- **Montants** en entiers (centièmes) et quantités en millièmes : aucune erreur d'arrondi.

## Accès mobile par lien

- **Wi-Fi** : `http://<IP du PC>:3860`, avec QR code (bouton « Téléphone »).
- **Internet** : tunnel rapide Cloudflare (`cloudflared.exe`, téléchargé une fois depuis le dépôt officiel `github.com/cloudflare/cloudflared` dans `Documents\Ets KBG\outils`). Adresse `https://….trycloudflare.com`, chiffrée en HTTPS, qui change à chaque démarrage ; démarrage automatique possible. Cookie `Secure` et limitation des essais de connexion par adresse réelle (`CF-Connecting-IP`).
- Application installable sur l'écran d'accueil (manifeste web, icônes 192/512).
- Pour une adresse fixe, il faut un tunnel Cloudflare nommé (compte Cloudflare + nom de domaine) : non inclus.

## Mises à jour automatiques (Render)

1. **Une fois** : mettez ce dépôt sur GitHub (privé), puis sur render.com › New › **Blueprint** › choisissez le dépôt › Apply. Render crée le site statique `ets-kbg` (gratuit) à partir de `render.yaml` et du dossier `site-mises-a-jour/`.
2. **À chaque nouvelle version** : fabriquez l'installateur **public** (sans `connexion-cloud.json`), puis
   `node scripts/publier-version.js Ets-KBG-Setup-X.Y.Z.exe "Nouveautés…"` et envoyez sur GitHub. Render republie le site en une à deux minutes.
3. **Sur les PC** : Ets KBG vérifie `https://ets-kbg.onrender.com/latest.json` au démarrage puis toutes les 6 h, télécharge l'installateur, contrôle son empreinte SHA-256, affiche « Nouvelle version prête » à l'administrateur et l'installe en un clic ou automatiquement au démarrage suivant (`/S`, relance automatique). Les données ne sont jamais touchées.

**Ne publiez jamais l'installateur privé** (celui qui contient `connexion-cloud.json`) : le site Render est public.

## Rôles

| Rôle | Droits |
|---|---|
| Administrateur | Tout (utilisateurs, cloud, sauvegardes, paramètres) |
| Gérant | Tout sauf utilisateurs et configuration du cloud |
| Caissier | Ventes (sans annulation), réimpression, clients, consultation des produits |

## Commandes

```bash
node server.js --open     # lancer (ou Ets KBG.exe / « Lancer Ets KBG (secours).bat »)
npm test                  # 18 vérifications métier + 12 vérifications cloud
npm install               # seulement pour réinstaller le module mongodb (déjà inclus)
```

Variables : `PORT` (défaut 3860), `KBG_DATA` (dossier des données, défaut Documents\Ets KBG).

## Fichiers

```
server.js                    serveur HTTP, sessions, routes
src/api.js                   actions disponibles + autorisation requise
src/cloud/cloud.js           synchronisation MongoDB Atlas
src/db/store.js              stockage local transactionnel
src/services/                produits, ventes, achats, clients, dépenses, rapports, utilisateurs, sauvegardes, démo
src/shared/units.js          montants et quantités en entiers
public/                      interface (HTML/CSS/JS), reçu ticket 80/58 mm
app/launcher.cs, app/kbg.ico lanceur Windows (compilé par INSTALLER)
node_modules/                pilote officiel mongodb 6 (inclus)
scripts/verifier-*.js        vérifications automatiques
```

## Limites connues

- Un seul ordinateur « serveur » à la fois écrit dans une même base Atlas (les téléphones passent par lui). Deux boutiques = deux noms de base.
- La synchronisation est un envoi vers le cloud (sauvegarde vivante) ; les modifications faites directement dans Atlas ne redescendent que par « Restaurer depuis le cloud ».
- Les tests cloud automatiques utilisent une base MongoDB simulée ; le premier test réel se fait avec « Tester la connexion ».
- Impression directe uniquement dans la fenêtre Ets KBG (Edge) et sur l'imprimante par défaut ; sur téléphone, la fenêtre d'impression du navigateur s'ouvre.
- Pas de vente à crédit, de remise, de lots / péremption ; un achat validé ne se modifie pas.
