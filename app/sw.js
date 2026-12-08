// Cache-first service worker. Bump CACHE on every release.
const CACHE = 'tennis-v1';
const ASSETS = [
  'index.html',
  'style.css',
  'main.js',
  'engine.js',
  'calls.js',
  'storage.js',
  'display.js',
  'audio.js',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'clips/advantage.m4a',
  'clips/change-ends.m4a',
  'clips/deuce.m4a',
  'clips/fifteen.m4a',
  'clips/forty.m4a',
  'clips/game-set-match.m4a',
  'clips/game.m4a',
  'clips/games.m4a',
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
  'clips/set.m4a',
  'clips/sets.m4a',
  'clips/thirty.m4a',
  'clips/undo.m4a',
];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
