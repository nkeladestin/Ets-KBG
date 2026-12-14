fetch('latest.json', { cache: 'no-store' }).then((r) => r.json()).then((m) => {
  document.getElementById('dl').href = m.file;
  document.getElementById('v').textContent = `Version ${m.version} du ${m.date}`;
});
