const CACHE = "kms3-yicuo-v7";
const IMAGE_CACHE = "kms3-yicuo-images-v1";
const ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./questions.js",
  "./app.js",
  "./manifest.webmanifest",
  "./icon.svg"
];

function imageUrl(req) {
  return req.url.startsWith(new URL("img/", self.registration.scope).href);
}
function imageKey(req) {
  const url = new URL(req.url);
  url.search = "";
  url.hash = "";
  return url.href;
}

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(ASSETS.map(async url => {
        const res = await fetch(new Request(url, { cache: "reload" }));
        if (!res.ok) throw new Error("Precache failed: " + url);
        await cache.put(url, res);
      })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    const old = keys.filter(k => k !== CACHE && k !== IMAGE_CACHE && k.startsWith("kms3-yicuo"));
    let imgCache;
    for (const name of old) {
      try {
        const cache = await caches.open(name);
        const reqs = await cache.keys();
        for (const req of reqs) {
          if (!imageUrl(req)) continue;
          if (!imgCache) imgCache = await caches.open(IMAGE_CACHE);
          const key = imageKey(req);
          if (await imgCache.match(key)) continue;
          const res = await cache.match(req);
          if (res && res.ok && (res.headers.get("content-type") || "").startsWith("image/")) {
            await imgCache.put(key, res);
          }
        }
      } catch (err) { /* 旧缓存损坏时忽略，不影响新版本启用 */ }
    }
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function handleImage(req) {
  const cache = await caches.open(IMAGE_CACHE);
  const key = imageKey(req);
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(key, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    return Response.error();
  }
}

async function handleAsset(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    if (req.mode === "navigate") {
      const fallback = await cache.match("./index.html");
      if (fallback) return fallback;
    }
    return Response.error();
  }
}

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  if (imageUrl(e.request)) {
    e.respondWith(handleImage(e.request));
    return;
  }
  e.respondWith(handleAsset(e.request));
});
