// Service worker: makes the remote installable and receives Web Share Target
// posts (Drop to TV, §5.18). The share POST carries no auth token, so it is
// parked in a cache and the page uploads it with its own token.

const SHARE_CACHE = 'tvos-share';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(parkShare(event.request));
  }
  // Everything else goes straight to the network: the remote is useless offline anyway.
});

async function parkShare(request) {
  const form = await request.formData();
  const cache = await caches.open(SHARE_CACHE);
  const meta = { title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '', files: [] };
  let i = 0;
  for (const file of form.getAll('media')) {
    if (!(file instanceof File)) continue;
    const key = `/share/file-${Date.now()}-${i++}`;
    await cache.put(key, new Response(file, { headers: { 'Content-Type': file.type, 'X-Name': encodeURIComponent(file.name) } }));
    meta.files.push(key);
  }
  await cache.put('/share/meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
  return Response.redirect('/#/drop', 303);
}
