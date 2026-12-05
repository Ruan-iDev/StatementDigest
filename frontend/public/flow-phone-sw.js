/* Home-screen install for the hosted phone site. Network only: do not cache the API. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  /* Leave the request to the browser so the sign-in cookie is stored and sent. */
});
