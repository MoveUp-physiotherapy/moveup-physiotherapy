const CACHE_NAME = 'moveup-shell-v1'
const OFFLINE_URL = '/offline.html'
const API_PATHS = ['/rest/v1/', '/auth/v1/', '/functions/v1/', '/storage/v1/']

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME)
    await cache.addAll(['/', OFFLINE_URL, '/manifest.webmanifest'])
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith('moveup-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || API_PATHS.some(path => url.pathname.includes(path))) return

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request)
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME)
          cache.put('/', response.clone())
        }
        return response
      } catch {
        return (await caches.match(request)) || (await caches.match('/')) || (await caches.match(OFFLINE_URL))
      }
    })())
    return
  }

  if (['script', 'style', 'font', 'image'].includes(request.destination)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(request)
      if (cached) return cached
      try {
        const response = await fetch(request)
        if (response.ok) cache.put(request, response.clone())
        return response
      } catch {
        return cached || Response.error()
      }
    })())
  }
})
