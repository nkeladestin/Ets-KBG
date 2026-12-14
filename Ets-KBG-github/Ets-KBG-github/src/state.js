'use strict';
/* Données ouvertes + services (indépendant du serveur HTTP, testable seul). */
const fs = require('fs');
const path = require('path');
const { Store } = require('./db/store');
const { createServices } = require('./services');

function createState(dataDir) {
  const paths = {
    dataDir,
    dbFile: path.join(dataDir, 'donnees-ets-kbg.json'),
    backupDir: path.join(dataDir, 'sauvegardes'),
    logFile: path.join(dataDir, 'serveur.log'),
  };
  fs.mkdirSync(paths.backupDir, { recursive: true });

  const state = { paths, db: null, services: null, afterOpen: null };

  state.open = () => {
    state.db = new Store(paths.dbFile);
    state.services = createServices(state.db);
    state.services.users.ensureAdmin();
    if (state.afterOpen) state.afterOpen(state);
  };

  /** Ferme, exécute fn (ex. remplacement du fichier), puis rouvre. */
  state.reopen = (fn) => {
    state.db.close();
    let error = null;
    try { fn(); } catch (err) { error = err; }
    state.open();
    if (error) throw error;
  };

  state.close = () => { if (state.db) state.db.close(); state.db = null; };

  return state;
}

module.exports = { createState };
