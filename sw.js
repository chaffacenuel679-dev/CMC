// Service worker de l'application Résultats CMC.
// - Les pages viennent toujours d'internet en priorité : l'application est donc toujours à jour.
// - Sans connexion, une page « Pas de connexion internet » s'affiche au lieu d'une erreur.
// - Les données (Firebase) ne sont jamais mises en cache ici.
const VERSION = "cmc-v8";
const FICHIERS = ["./hors-ligne.html", "./icones/icone-192.png", "./manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((cles) => Promise.all(cles.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    // « no-cache » : toujours redemander au serveur (jamais une vieille copie du navigateur)
    e.respondWith(fetch(req, { cache: "no-cache" }).catch(() => caches.match("./hors-ligne.html")));
    return;
  }
  // Autres fichiers (manifeste, icônes…) : internet d'abord, pour qu'un changement de nom ou d'icône
  // arrive sur les téléphones ; la copie gardée ne sert que sans connexion.
  e.respondWith(fetch(req).then((r) => {
    if (r.ok && FICHIERS.some((f) => new URL(f, self.location).href === req.url)) {
      const copie = r.clone();
      caches.open(VERSION).then((c) => c.put(req, copie));
    }
    return r;
  }).catch(() => caches.match(req).then((copie) => copie || Response.error())));
});

// ---- Notifications de l'école (reçues même quand l'application est fermée) ----
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch (err) { /* message illisible : texte par défaut */ }
  e.waitUntil(self.registration.showNotification(d.titre || "Résultats CMC", {
    body: d.texte || "Nouvelle information de l'école.", icon: "./icones/icone-192.png", badge: "./icones/badge-96.png",
    lang: "fr", tag: d.id || "cmc", renotify: true, vibrate: [120, 60, 120]
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((fenetres) => {
    const f = fenetres.find((w) => new URL(w.url).origin === self.location.origin);
    if (f) { f.postMessage({ type: "ouvrir-annonces" }); return f.focus(); }
    return self.clients.openWindow("./#annonces");
  }));
});
