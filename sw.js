/* DoDo 離線支援（最簡版）。
 * - 網頁（HTML）：先上網拿最新版本；上不到網（或 4 秒無回應）才用上次儲存的版本 → 有網絡時資料永遠最新。
 * - /assets/ 內的檔案名稱含雜湊（內容改變＝名稱改變），可以放心長期儲存。
 * - 只處理本網站的檔案；政府網站、WhatsApp、地圖一律不經 service worker。
 * 緊急停用：把整個檔案換成 scripts/sw-kill.js 的內容再發布。
 */
// 發布時由 scripts/stamp_sw.mjs 換成這次版本的編號，令瀏覽器安裝新版並清除舊檔案
const CACHE = 'dodo-bd39f031a9';
// CacheStorage is shared by every app on this origin (including other Pages repos).
// Keep legacy unscoped caches: their ownership cannot be established safely.
const CACHE_PREFIX = `dodo:${self.registration.scope}:`;
const CACHE_NAME = CACHE_PREFIX + CACHE;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const files = new Set(['./', './manifest.webmanifest', './icons/icon-192.png', './icons/apple-touch-icon.png', './icons/favicon-64.png']);
      const res = await fetch('./asset-manifest.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('Cannot download the offline manifest');
      const manifest = await res.json();
      if (!manifest['index.html']?.isEntry || !manifest['index.html'].file) throw new Error('Missing offline app entry');
      for (const chunk of Object.values(manifest)) {
        files.add('./' + chunk.file);
        (chunk.css ?? []).forEach((f) => files.add('./' + f));
        (chunk.assets ?? []).forEach((f) => files.add('./' + f));
      }
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll([...files].map(file => new Request(new URL(file, self.registration.scope), { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;
  const path = url.pathname.slice(scopePath.length);

  if (req.mode === 'navigate') {
    if (path !== '' && path !== 'index.html') return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const res = await Promise.race([
            fetch(req, { cache: 'no-cache' }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000)),
          ]);
          // A newer online page can reference assets that this installed version does not have.
          return res;
        } catch {
          return (await cache.match('./')) ?? Response.error();
        }
      })(),
    );
    return;
  }

  if (path.startsWith('assets/') || path.startsWith('icons/') || path === 'manifest.webmanifest') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(cache.put(req, copy));
        }
        return res;
      })(),
    );
  }
});
