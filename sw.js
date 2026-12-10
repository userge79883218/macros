// Service worker: guarda la app para que abra sin conexión.
// Sube VERSION en cada publicación para que el móvil descargue los cambios.
const VERSION = 'v1.17.0';
const CACHE = `macros-${VERSION}`;
const SHELL = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './js/app.js', './js/fb.js', './js/store.js', './js/calc.js', './js/off.js', './js/scanner.js', './js/ui.js', './js/units.js', './js/rules.js', './js/activity.js', './js/ai.js', './js/suggest.js', './js/foods.js', './js/trends.js', './js/views/shopping.js', './js/weight.js', './js/views/weightview.js', './js/views/protein.js', './js/views/receipt.js', './js/optimize.js', './js/catalog.js', './js/views/discover.js', './js/views/suggestmeal.js', './js/theme.js', './js/views/appearance.js', './recetario.json', './js/views/day.js', './js/views/entrytools.js',
  './js/views/today.js', './js/views/add.js', './js/views/meals.js', './js/views/pickers.js',
  './js/views/profile.js', './js/views/login.js', './js/views/home.js',
  './vendor/firebase.js', './vendor/firebase-ai.js', './vendor/chunk-IAI7VPSP.js', './vendor/zxing.min.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('macros-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Solo se cachea lo propio; Firebase y Open Food Facts van siempre por red.
// El código de la app va primero por red (así las versiones nuevas se ven al momento)
// y, sin conexión o si la red tarda, sale de la copia guardada.
// Las librerías (vendor) e iconos no cambian entre versiones: primero de la copia.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const save = (res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  };
  const cached = () => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html'));
  if (/\/(vendor|icons)\//.test(url.pathname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then(save)));
    return;
  }
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) cached().then((r) => { if (r && !done) { done = true; resolve(r); } }); }, 3000);
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      save(res);
      if (!done) { done = true; clearTimeout(timer); resolve(res); }
    }).catch(() => cached().then((r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } }));
  }));
});
