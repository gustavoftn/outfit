// Service worker do Outfit: deixa o app abrir sem internet.
// - Página: rede primeiro, cópia guardada quando estiver offline.
// - /assets/* (arquivos com hash do Vite): cache primeiro, nunca mudam.
// - Ícones, manifest e fontes: usa a cópia e atualiza em segundo plano.
// - Login e banco (Neon) nunca passam pelo cache: os dados offline ficam no IndexedDB do app.
const VERSION = 'outfit-v1';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png'];
const BIG = /\.(wasm|onnx)$/; // modelo de IA e runtime: grandes demais, o navegador já guarda no cache HTTP

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await Promise.all(SHELL.map(u => c.add(u).catch(() => { })));
    // guarda o JS e o CSS que a página inicial usa
    try {
      const html = await (await fetch('/', { cache: 'no-cache' })).text();
      const files = [...new Set(html.match(/\/assets\/[^"'\s)]+/g) || [])].filter(u => !BIG.test(u));
      await Promise.all(files.map(u => c.add(u).catch(() => { })));
    } catch { }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

const put = async (req, res) => { if (res.ok || res.type === 'opaque') (await caches.open(VERSION)).put(req, res.clone()).catch(() => { }); return res };

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  const fonts = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!same && !fonts) return; // Neon, CDN do modelo etc.: direto na rede

  if (req.mode === 'navigate') {
    // a página sempre tenta a versão nova; sem rede, abre a última guardada
    e.respondWith(fetch(req).then(r => put('/', r)).catch(async () => (await caches.match('/')) || Response.error()));
    return;
  }
  if (same && url.pathname.startsWith('/assets/')) {
    if (BIG.test(url.pathname)) return;
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => put(req, r))));
    return;
  }
  // ícones, manifest, fontes: devolve o que tiver e atualiza
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => put(req, r)).catch(() => hit || Response.error());
    return hit || net;
  }));
});
