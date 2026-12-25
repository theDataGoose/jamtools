// This is a classic script so it can also run when opened from Finder.
// Browsers block module imports from file://, before the tool can handle it.
(() => {
  const script = document.currentScript;
  const entry = script.dataset.module;

  function showHelp(title, message, label, url) {
    const main = document.createElement('main');
    main.className = 'startup-help';
    const heading = document.createElement('h1');
    heading.textContent = title;
    const detail = document.createElement('p');
    detail.textContent = message;
    const link = document.createElement('a');
    link.href = url;
    link.textContent = label;
    main.append(heading, detail, link);
    document.body.replaceChildren(main);
  }

  if (location.protocol !== 'file:') {
    if (entry) import(new URL(entry, document.baseURI).href).catch(error => {
      console.error(error);
      showHelp('Couldn’t load Jam Tools', 'Check your connection and reload the page.', 'Reload', location.href);
    });
    return;
  }

  const root = new URL('../', script.src);
  const target = new URL('http://localhost:8420/');
  target.pathname = location.pathname.slice(root.pathname.length);
  target.search = location.search;
  target.hash = location.hash;
  const title = document.querySelector('h1').textContent;
  showHelp('Start Jam Tools',
    'On your Mac, double-click “Start Jam Tools.command” in the mandolin-tools folder. Keep the Terminal window open while you practice.',
    'Open ' + title, target.href);

  // Only forward the page and its saved tune or set-list parameters if
  // this port is actually serving Jam Tools.
  fetch(new URL('/.well-known/jam-tools', target), { cache: 'no-store' })
    .then(response => response.ok && response.text())
    .then(name => {
      if (name === 'Jam Tools') location.replace(target.href);
    })
    .catch(() => { /* The launcher instructions stay visible. */ });
})();
