// Service worker: makes the remote installable, keeps the app shell available
// when the PC is asleep (so the phone can show "waking…" and call the wake
// relay), and receives Web Share Target posts (Drop to TV, §5.18). The share
// POST carries no auth token, so it is parked in a cache and the page uploads
// it with its own token.

const SHARE_CACHE = 'tvos-share';
const SHELL_CACHE = 'tvos-shell-v1';
const SHELL_PATHS = /^\/($|index\.html$|assets\/|icons\/|manifest\.webmanifest$)/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(parkShare(req));
    return;
  }
  // App shell: network first (always fresh when the PC is up), cache as fallback.
  if (req.method === 'GET' && url.origin === self.location.origin && (req.mode === 'navigate' || SHELL_PATHS.test(url.pathname))) {
    event.respondWith(networkFirst(req));
  }
  // Everything else (API, media) goes straight to the network.
});

async function networkFirst(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req.mode === 'navigate' ? '/' : req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req.mode === 'navigate' ? '/' : req);
    if (hit) return hit;
    throw new Error('offline');
  }
}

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
