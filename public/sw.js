const CACHE_NAME = "ai-score-v228";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/school-field.svg",
  "./assets/cap-red.svg",
  "./assets/cap-blue.svg",
  "./assets/flight.svg",
  "./assets/batter-red.svg",
  "./assets/batter-blue.svg",
  "./assets/runner-red.svg",
  "./assets/runner-blue.svg",
  "./assets/score_matrix.png",
  "./assets/single.svg",
  "./assets/two-base.svg",
  "./assets/three-base.svg",
  "./assets/home-run.svg",
  "./assets/dream-score-180.png?v=228",
  "./assets/dream-score-192.png?v=228",
  "./assets/dream-score-512.png?v=228"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL.map(path => new Request(path, { cache: "reload" })));
      // First installation must work offline without reloading the open game.
      const html = await (await cache.match("./index.html")).text();
      const bundles = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+\.(?:css|js))"/g)];
      await cache.addAll(bundles.map(match => match[1]));
      await self.skipWaiting();
    })
  );

});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith("ai-score-") && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      )
    )
  );
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  const networkFirstExtensions = [".html", ".css", ".js", ".webmanifest", ".png", ".svg", ".jpg", ".jpeg", ".webp", ".gif", ".ico"];
  const shouldUseNetworkFirst =
    event.request.mode === "navigate" ||
    networkFirstExtensions.some((extension) => requestUrl.pathname.endsWith(extension));

  if (shouldUseNetworkFirst) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (!networkResponse.ok) return networkResponse;
          const responseCopy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseCopy));
          return networkResponse;
        })
        .catch(() => caches.match(event.request).then((cachedResponse) => cachedResponse || (event.request.mode === "navigate" ? caches.match("./index.html") : Response.error())))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;

      return fetch(event.request)
        .then((networkResponse) => {
          if (!networkResponse.ok) return networkResponse;
          const responseCopy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseCopy));
          return networkResponse;
        })
        .catch(() => {
          if (event.request.mode === "navigate") {
            return caches.match("./index.html");
          }
          return Response.error();
        });
    })
  );
});
