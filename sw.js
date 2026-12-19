/* Deja la app disponible sin internet. Cada publicación guarda su copia completa: nunca se mezclan archivos de dos versiones. */
const CACHE = 'taller3d-3958734bf8'; // lo dicta app/tests/sw.test.cjs: si cambia un archivo de la app, la prueba falla y dice el valor nuevo
const FILES = ['./', 'index.html', 'app.css', 'operations-core.js', 'calculator.js', 'core.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
// cache: 'reload' salta la copia del navegador: la versión nueva se baja entera del servidor.
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // lo que va a Google no se guarda
  // Un cambio publicado se ve la segunda vez que se abre la app: la primera instala la copia nueva.
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
