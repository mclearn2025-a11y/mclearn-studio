// McLearn Media Studio: offline support (Mclearn code book).
// Network first, so every update shows as soon as you're online. When there's no internet,
// the saved copy of the studio opens instead. AI, storage and project routes are never cached.
const CACHE = "mclearn-studio-v3";
const SHELL = ["./", "./help.html", "./terms.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png"];
const SKIP = /^\/(generate|voice|upload|jobs|project|projects|health|presets|brand|media|auth|me|admin|transcribe|assist|translate)(\/|$)/;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {}))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mclearn-studio-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || SKIP.test(url.pathname) || req.headers.has("range")) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(req).then((res) => {
      if (res.ok && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
      return res;
    });
    net.catch(() => {});
    const slow = new Promise((r) => setTimeout(r, 4000)).then(() => cache.match(req, { ignoreSearch: true }));
    try {
      return (await Promise.race([net, slow])) || await net; // slow connection: use the saved copy, still refresh it
    } catch {
      return (await cache.match(req, { ignoreSearch: true }))
        || (req.mode === "navigate" ? await cache.match("./") : null)
        || Response.error();
    }
  })());
});
