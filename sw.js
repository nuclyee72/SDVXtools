// 모델·실행 파일은 한 번 받으면 계속 쓰고, 앱과 곡 목록은 온라인일 때 새것을 받습니다.
// models/나 vendor/ 파일을 바꾸면 HEAVY의 숫자를 올려야 합니다.
const HEAVY = 'heavy-1';
const APP = 'app-1';
const JACKETS = 'jackets-1'; // js/jackets.js가 직접 관리합니다.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![HEAVY, APP, JACKETS].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // .user.js를 여기서 응답하면 Tampermonkey가 설치 링크를 알아채지 못하고 코드만 보입니다.
  if (e.request.method !== 'GET' || url.origin !== location.origin || /\.(pack|user\.js)$/.test(url.pathname)) return;
  const heavy = /\/(models|vendor)\//.test(url.pathname);
  e.respondWith((async () => {
    const cache = await caches.open(heavy ? HEAVY : APP);
    if (heavy) {
      const hit = await cache.match(e.request);
      if (hit) return hit;
    }
    try {
      const res = await fetch(e.request, heavy ? {} : { cache: 'no-cache' });
      if (res.ok) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
