// 讓網站在沒有網路時也能打開（資料本身由 Firestore 的離線快取提供）
const CACHE = 'travel-v51';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'store.js', 'firebase-config.js', 'vendor/firebase.js',
  'manifest.webmanifest', 'icon.svg', 'icons.js', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'airports.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// 自己網站的檔案：先上網拿最新版，失敗再用快取
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    // no-cache：每次都跟伺服器確認有沒有新版，更新後重開就看得到
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))),
  );
});
