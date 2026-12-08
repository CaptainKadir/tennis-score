import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const sw = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');

test('service worker precaches every app file and clip', () => {
  const files = ['index.html', 'style.css', 'main.js', 'engine.js', 'calls.js', 'storage.js', 'display.js', 'audio.js',
    'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
  for (const f of files) assert.ok(sw.includes(`'${f}'`), `sw missing ${f}`);
  for (const c of readdirSync(new URL('../app/clips/', import.meta.url))) assert.ok(sw.includes(`'clips/${c}'`), `sw missing clips/${c}`);
});
test('index.html links manifest and registers the service worker', () => {
  const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../app/main.js', import.meta.url), 'utf8');
  assert.ok(html.includes('manifest.webmanifest'));
  assert.ok(main.includes("serviceWorker.register('sw.js')"));
});
