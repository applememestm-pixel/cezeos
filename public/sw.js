const cacheName = 'cezeos-shell-v34';
const shell = ['/', '/home.css', '/home.js', '/assets/after-rain.png', '/socials', '/appearance.html', '/style.css', '/assets/medeo/medeo.css', '/assets/medeo/fonts/medeo-sans/MedeoSansVariable.woff2', '/assets/medeo/fonts/medeo-sans/MedeoSansVariable-Italic.woff2', '/assets/medeo/fonts/medeo-mono/MedeoMonoVariable.woff2', '/assets/medeo/fonts/medeo-mono/MedeoMonoVariable-Italic.woff2', '/assets/medeo/fonts/medeo-serif/MedeoSerif-Regular.woff2', '/social.css', '/theme.js', '/ace.js', '/ace-background.js', '/ace-font.js', '/ace-font-metadata.js', '/ace-layout.js', '/ace-type.js', '/ace-preview.js', '/ace-wallpapers.js', '/ace-manifest.js', '/ace-icon.js', '/ace-package.js', '/ace-page.js', '/ace-palette.js', '/ace-presets.js', '/ace-sync.js', '/app.js', '/ui.js', '/cards.js', '/composer.js', '/viewer.js', '/icons.js', '/controls.js', '/assets/aquamarine.png', '/assets/icon.svg', '/assets/icon-192.png', '/assets/icon-512.png', '/manifest.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('cezeos-shell-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/') || url.pathname==='/healthz')) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const saved = await caches.match(event.request);
    if (saved) return saved;
    if (event.request.mode === 'navigate') {
      const social = ['/socials', '/socials/', '/index.html'].includes(url.pathname);
      return await caches.match(social ? '/socials' : url.pathname) ?? Response.error();
    }
    return Response.error();
  }));
});
