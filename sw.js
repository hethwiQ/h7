const CACHE_NAME = "terminal-cache-v3";
const ASSETS = [
    "./",
    "./index.html",
    "./offline.html",
    "./seized.html",
    "./css/style.css",
    "./js/h7-atp.js",
    "./js/boot.js",
    "./js/app.js",
    "./js/base.js",
    "./js/crypto.js"
];

self.addEventListener("install", (e) => {
    self.skipWaiting();
    e.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener("fetch", (e) => {
    if (e.request.method !== "GET") return;
    const url = new URL(e.request.url);

    // Only intercept same-origin app assets (never interfere with Firebase/CDNs)
    if (url.origin !== self.location.origin) return;

    // Network-first for HTML & JS so returning users always get latest crypto/security updates
    if (e.request.mode === "navigate" || url.pathname.endsWith(".js") || url.pathname.endsWith(".html")) {
        e.respondWith(
            fetch(e.request)
                .then((res) => {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy));
                    return res;
                })
                .catch(async () => {
                    const cached = await caches.match(e.request);
                    if (cached) return cached;
                    if (e.request.mode === "navigate") return caches.match("./offline.html");
                })
        );
        return;
    }

    // Cache-first for static CSS/icons
    e.respondWith(caches.match(e.request).then((res) => res || fetch(e.request)));
});