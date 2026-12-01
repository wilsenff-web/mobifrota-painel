const CACHE = 'mobifrota-interface-v1';
const ARQUIVOS = ['./', './index.html', './config.js', './auth.js', './manifest.webmanifest',
    './icons/mobi-192.png', './icons/mobi-512.png', './icons/mobi-mask.png', './icons/mobi-apple.png'];

self.addEventListener('install', evento => {
    evento.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ARQUIVOS)));
});

self.addEventListener('activate', evento => {
    evento.waitUntil(caches.keys().then(chaves => Promise.all(chaves
        .filter(chave => chave.startsWith('mobifrota-interface-') && chave !== CACHE)
        .map(chave => caches.delete(chave)))));
});

self.addEventListener('fetch', evento => {
    const pedido = evento.request;
    const url = new URL(pedido.url);
    if (pedido.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
    if (!ARQUIVOS.some(arquivo => new URL(arquivo, self.registration.scope).href === url.href)) return;
    evento.respondWith(fetch(pedido).catch(() => caches.match(pedido)));
});
