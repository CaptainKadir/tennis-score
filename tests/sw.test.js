import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

const code = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');

test('service worker precaches every app file and clip', () => {
  const files = readdirSync(new URL('../app/', import.meta.url)).filter(f => /\.(html|css|js|webmanifest|png)$/.test(f) && f !== 'sw.js');
  for (const f of files) assert.ok(code.includes(`'${f}'`), `sw missing ${f}`);
  for (const v of readdirSync(new URL('../app/clips/', import.meta.url))) for (const c of readdirSync(new URL(`../app/clips/${v}/`, import.meta.url)))
    assert.ok(code.includes(`'clips/${v}/${c}'`), `sw missing clips/${v}/${c}`);
});
test('index.html links manifest and registers the service worker', () => {
  const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../app/main.js', import.meta.url), 'utf8');
  assert.ok(html.includes('manifest.webmanifest'));
  assert.ok(main.includes("serviceWorker.register('sw.js')"));
});

function load() {
  const handlers = {};
  const store = new Map([
    ['/app/index.html', new Response('<html>', { headers: { 'Content-Type': 'text/html' } })],
    ['/app/clips/love.m4a', new Response(new Uint8Array(100), { headers: { 'Content-Type': 'audio/mp4' } })],
  ]);
  const caches = {
    match: async (req) => { const p = typeof req === 'string' ? '/app/' + req : new URL(req.url).pathname; const r = store.get(p); return r ? r.clone() : undefined; },
    open: async () => ({ addAll: async () => {} }), keys: async () => [], delete: async () => true,
  };
  const self = { addEventListener: (n, f) => { handlers[n] = f; }, skipWaiting() {}, clients: { claim() {} } };
  vm.runInNewContext(code, { self, caches, fetch: async () => new Response('net'), Response, URL });
  const run = async (req) => { let p; await handlers.fetch({ request: req, respondWith: x => { p = x; } }); return p; };
  return run;
}
const req = (url, o = {}) => ({ method: 'GET', url, mode: 'cors', headers: { get: k => (o.range && k.toLowerCase() === 'range' ? o.range : null) }, ...o });

test('range requests for cached clips get a proper 206 partial response', async () => {
  const run = load();
  const res = await run(req('https://x.test/app/clips/love.m4a', { range: 'bytes=0-9' }));
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('Content-Range'), 'bytes 0-9/100');
  assert.equal((await res.arrayBuffer()).byteLength, 10);
});
test('open-ended and suffix ranges work', async () => {
  const run = load();
  const a = await run(req('https://x.test/app/clips/love.m4a', { range: 'bytes=90-' }));
  assert.equal(a.headers.get('Content-Range'), 'bytes 90-99/100');
  const b = await run(req('https://x.test/app/clips/love.m4a', { range: 'bytes=-10' }));
  assert.equal(b.headers.get('Content-Range'), 'bytes 90-99/100');
});
test('opening the bare directory URL offline serves cached index.html', async () => {
  const run = load();
  const res = await run(req('https://x.test/app/', { mode: 'navigate' }));
  assert.equal(await res.text(), '<html>');
});
