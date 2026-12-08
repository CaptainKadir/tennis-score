// Cache-first service worker. Bump CACHE on every release.
const CACHE = 'tennis-v11';
const ASSETS = [
  'audio.js',
  'calls.js',
  'display.js',
  'engine.js',
  'history.js',
  'icon-192.png',
  'icon-512.png',
  'index.html',
  'main.js',
  'manifest.webmanifest',
  'names.js',
  'prefs.js',
  'storage.js',
  'style.css',
  'clips/advantage.m4a',
  'clips/artengo.m4a',
  'clips/decathlon.m4a',
  'clips/deuce.m4a',
  'clips/fifteen.m4a',
  'clips/forty.m4a',
  'clips/game-set-match.m4a',
  'clips/love.m4a',
  'clips/n0.m4a',
  'clips/n1.m4a',
  'clips/n10.m4a',
  'clips/n11.m4a',
  'clips/n12.m4a',
  'clips/n13.m4a',
  'clips/n14.m4a',
  'clips/n15.m4a',
  'clips/n16.m4a',
  'clips/n17.m4a',
  'clips/n18.m4a',
  'clips/n19.m4a',
  'clips/n2.m4a',
  'clips/n20.m4a',
  'clips/n3.m4a',
  'clips/n4.m4a',
  'clips/n5.m4a',
  'clips/n6.m4a',
  'clips/n7.m4a',
  'clips/n8.m4a',
  'clips/n9.m4a',
  'clips/player-one.m4a',
  'clips/player-two.m4a',
  'clips/ready.m4a',
  'clips/score-is.m4a',
  'clips/set.m4a',
  'clips/thirty.m4a',
  'clips/undo.m4a',
  'clips/wilson.m4a',
  'clips/wins.m4a',
  'clips/yonex.m4a',
];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
async function rangeResponse(range, res) {
  const buf = await res.arrayBuffer();
  const size = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] !== '' ? Number(m[1]) : null;
  let end = m && m[2] !== '' ? Number(m[2]) : null;
  if (start === null && end !== null) { start = Math.max(size - end, 0); end = size - 1; }   // suffix range
  if (start === null) start = 0;
  if (end === null || end >= size) end = size - 1;
  const body = buf.slice(start, end + 1);
  return new Response(body, { status: 206, headers: {
    'Content-Type': res.headers.get('Content-Type') || 'audio/mp4',
    'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(body.byteLength) } });
}

async function handle(req) {
  let hit = await caches.match(req, { ignoreSearch: true });
  if (!hit && req.mode === 'navigate') hit = await caches.match('index.html');   // bare directory URL
  if (!hit) return fetch(req);
  const range = req.headers.get('range');
  return range && hit.status === 200 ? rangeResponse(range, hit) : hit;   // iOS media elements need 206 partials
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(handle(e.request));
});
