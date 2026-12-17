'use strict';
/*
 * Publie une nouvelle version sur le site de mises à jour (Render).
 *   node scripts/publier-version.js chemin\Ets-KBG-Setup-2.6.0.exe "Nouveautés : …"
 * Puis envoyez le dépôt sur GitHub : Render met le site à jour tout seul,
 * et chaque Ets KBG installé se met à jour tout seul dans les 30 minutes.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const [file, notes = ''] = process.argv.slice(2);
if (!file || !fs.existsSync(file)) { console.error('Usage : node scripts/publier-version.js <installateur .exe> "notes"'); process.exit(1); }
const name = path.basename(file);
const m = name.match(/^Ets-KBG-Setup-(\d+\.\d+\.\d+)\.exe$/);
if (!m) { console.error('Le fichier doit s’appeler Ets-KBG-Setup-X.Y.Z.exe'); process.exit(1); }
const site = path.join(__dirname, '..', 'site-mises-a-jour');
fs.mkdirSync(site, { recursive: true });
for (const old of fs.readdirSync(site)) if (/^Ets-KBG-Setup-.*\.exe$/.test(old) && old !== name) fs.unlinkSync(path.join(site, old));
const data = fs.readFileSync(file);
if (path.resolve(file) !== path.resolve(path.join(site, name))) fs.writeFileSync(path.join(site, name), data);
const manifest = {
  version: m[1], file: name, sha256: crypto.createHash('sha256').update(data).digest('hex'),
  size: data.length, date: new Date().toISOString().slice(0, 10), notes,
};
fs.writeFileSync(path.join(site, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
// Serveur du site Render (mises à jour + lien permanent /boutique)
fs.copyFileSync(path.join(__dirname, '..', 'render', 'render-server.js'), path.join(site, 'render-server.js'));
console.log(`Version ${manifest.version} prête à publier (${(data.length / 1048576).toFixed(1)} Mo).`);
console.log('Envoyez maintenant le dépôt sur GitHub (PUBLIER-SUR-GITHUB.bat) : Render publiera la mise à jour.');
