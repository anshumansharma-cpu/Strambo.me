// Keeps Strambo working without wifi. Raise VERSION when the list of files changes.
const VERSION = 'strambo-35'
const KEEP = [VERSION, 'strambo-photos', 'strambo-fonts', 'strambo-stories', 'strambo-data-15']
const PAGE = ['./', 'app/app.js', 'app/airports.js', 'app/ask.js', 'app/start.js', 'app/settings.js', 'app/closeup.js', 'app/basemap.js', 'app/tripmap.js', 'app/plane.js', 'app/map.js', 'app/wikipedia.js', 'app/photos.js', 'app/summary.js', 'app/article.js', 'app/reader.js', 'app/preview.js', 'app/pdf.js', 'app/facts.js', 'app/geo.js', 'app/flights.js', 'app/likes.js', 'app/wish.js', 'app/wiki.js', 'app/sources.js', 'app/score.js', 'app/worker.js', 'vendor/geo-map.js', 'manifest.webmanifest', 'icon.png']
const DATA = ['data/countries.json', 'data/doodles.svg', 'data/airports.json', 'data/airlines.json', 'data/featured.json'] // the places join on your first search

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.all([
    caches.open(VERSION).then((cache) => cache.addAll(PAGE.map((file) => new Request(file, { cache: 'reload' })))),
    caches.open('strambo-data-15').then((cache) => cache.addAll(DATA)),
  ]).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => !KEEP.includes(name)).map((name) => caches.delete(name))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin === location.origin) {
    event.respondWith(url.pathname.includes('/data/') ? cacheFirst(request, 'strambo-data-15') : networkFirst(event))
  } else if (/^fonts\.g(oogleapis|static)\.com$/.test(url.hostname)) {
    event.respondWith(cacheFirst(request, 'strambo-fonts'))
  } else if (url.hostname.endsWith('.wikimedia.org')) {
    event.respondWith(caches.match(request.url).then((hit) => hit ?? fetch(request)))
  }
})

async function cacheFirst(request, name) {
  const cache = await caches.open(name)
  const hit = await cache.match(request.url)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) keep(cache, request.url, response)
  return response
}

function keep(cache, url, response) {
  cache.put(url, response.clone()).catch(() => {})
}

// The newest page when there is a connection, the kept one when there is none or it is too slow
async function networkFirst(event) {
  const { request } = event
  const cache = await caches.open(VERSION)
  const key = request.mode === 'navigate' ? new URL('./', self.registration.scope).href : request.url
  // Ask the server every time, or the browser could mix files of two versions of the site
  const fresh = fetch(request.url, { cache: 'no-cache' }).then((response) => {
    if (response.ok && !response.redirected) keep(cache, key, response)
    return response
  })
  event.waitUntil(fresh.catch(() => {}))
  const kept = await cache.match(key)
  if (!kept) return fresh
  const slow = new Promise((resolve) => setTimeout(resolve, 3000, kept))
  return Promise.race([fresh.then((response) => (response.ok ? response : kept)).catch(() => kept), slow])
}
