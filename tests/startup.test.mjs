import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const start = readFileSync(new URL('../js/start.js', import.meta.url), 'utf8');
const path = 'tools/tune-importer/index.html?tuneId=42&settingId=17&listId=abc&entryId=9';

// Emulate a browser opening a Finder link without a server or module loader.
async function openFile(fetch) {
  const root = 'file:///home/Practice%20Tools/';
  const location = new URL(root + path);
  let redirected, help;
  location.replace = url => { redirected = url; };
  const document = {
    currentScript: { src: root + 'js/start.js', dataset: { module: 'importer.js' } },
    querySelector: () => ({ textContent: 'Tune Importer' }),
    createElement: () => ({ append(...children) { this.children = children; } }),
    body: { replaceChildren(main) { help = main; } },
  };
  runInNewContext(start, { URL, location, document, fetch });
  await new Promise(resolve => setImmediate(resolve));
  return { redirected, help };
}

test('opening the importer file preserves the tune, setting and set-list position', async () => {
  let checked;
  const { redirected } = await openFile(async url => {
    checked = url.href;
    return { ok: true, text: async () => 'Jam Tools' };
  });
  assert.equal(checked, 'http://localhost:8420/.well-known/jam-tools');
  assert.equal(redirected, 'http://localhost:8420/' + path);
});

test('a stopped server or another app on the port leaves launcher instructions', async () => {
  for (const fetch of [
    async () => { throw new Error('Connection refused'); },
    async () => ({ ok: true, text: async () => 'Another app' }),
  ]) {
    const { redirected, help } = await openFile(fetch);
    assert.equal(redirected, undefined);
    assert.match(help.children[1].textContent, /Start Jam Tools\.command/);
    assert.equal(help.children[2].href, 'http://localhost:8420/' + path);
  }
});
