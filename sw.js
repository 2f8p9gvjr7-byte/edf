/* Service worker : appli hors ligne + mise à jour automatique.
   À chaque nouvelle version, change VERSION (et APP_VERSION dans app.js). */
const VERSION = "2.8";
const CACHE = "conso-elec-" + VERSION;
const CACHE_CDN = "conso-elec-cdn";
const FICHIERS = ["./", "index.html", "styles.css", "jauge-auto.js", "app.js", "manifest.webmanifest",
  "icon-192.png", "icon-512.png", "apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      // Ne supprimer que les anciens caches de cette appli, pas ceux des autres applis du même domaine
      .then((cles) => Promise.all(cles.filter((k) => k.startsWith("conso-elec-") && k !== CACHE && k !== CACHE_CDN).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    // Réseau d'abord (pour recevoir les mises à jour), cache si hors ligne
    e.respondWith(
      fetch(req).then((rep) => {
        if (rep.ok) { const copie = rep.clone(); caches.open(CACHE).then((c) => c.put(req, copie)); }
        return rep;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
    );
  } else if (/cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com/.test(url.host)) {
    // Bibliothèques de scan : cache d'abord
    e.respondWith(
      caches.match(req).then((r) => r || fetch(req).then((rep) => {
        if (rep.ok) { const copie = rep.clone(); caches.open(CACHE_CDN).then((c) => c.put(req, copie)); }
        return rep;
      }))
    );
  }
});
