/* DoDo 離線支援（分層快取版）。
 * - 網頁（HTML）：先上網拿最新版本；上不到網（或 4 秒無回應）才用上次儲存的版本 → 有網絡時資料永遠最新。
 * - 安裝時只預先快取首頁核心外殼（index.html 入口 JS/CSS、圖示、manifest），避免首次造訪或每日更新時
 *   一口氣下載 60+ 份全站資料塊而拖慢長者 3G/4G 網絡及放大頻寬。
 * - 次要畫面與地區／活動資料塊（/assets/ 含內容雜湊）於首次點開時自動寫入快取，供後續離線使用；
 *   跨日更新如遇到舊分包失效，由前端 lazyWithRetry 自動無縫載入最新網頁。
 * - 緊急停用：把整個檔案換成 scripts/sw-kill.js 的內容再發布。
 */
// 發布時由 scripts/stamp_sw.mjs 換成這次版本的編號，令瀏覽器安裝新版並清除舊檔案
const CACHE = 'dodo-81f4441125';
// CacheStorage is shared by every app on this origin (including other Pages repos).
// Keep legacy unscoped caches: their ownership cannot be established safely.
const CACHE_PREFIX = `dodo:${self.registration.scope}:`;
const CACHE_NAME = CACHE_PREFIX + CACHE;

function collectShellFiles(manifest) {
  const files = new Set([
    './',
    './manifest.webmanifest',
    './icons/icon-192.png',
    './icons/apple-touch-icon.png',
    './icons/favicon-64.png',
  ]);
  const visited = new Set();
  const addEntry = (key) => {
    if (!key || visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) return;
    if (chunk.file) files.add('./' + chunk.file);
    for (const f of chunk.css ?? []) files.add('./' + f);
    for (const f of chunk.assets ?? []) {
      // Skip large optional webfont during install; browser fetches & runtime-caches it when rendered.
      if (!f.endsWith('.woff2')) files.add('./' + f);
    }
    for (const imp of chunk.imports ?? []) addEntry(imp);
  };
  addEntry('index.html');
  return [...files];
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const res = await fetch('./asset-manifest.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('Cannot download the offline manifest');
      const manifest = await res.json();
      if (!manifest['index.html']?.isEntry || !manifest['index.html'].file) {
        throw new Error('Missing offline app entry');
      }
      const files = collectShellFiles(manifest);
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(
        files.map((file) => new Request(new URL(file, self.registration.scope), { cache: 'reload' })),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
      }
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
  if (path === 'version.json') return;

  if (req.mode === 'navigate') {
    if (path !== '' && path !== 'index.html') return;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const res = await Promise.race([
            fetch(req, { cache: 'no-cache' }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
          ]);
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
