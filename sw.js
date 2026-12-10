// Caches the app shell so it opens with no signal; schedule data always comes live from the page.
const C = 'mattrack-v2';
const SHELL = ['./', 'index.html', 'manifest.json', 'icon-180.png', 'icon-512.png'];
const WAIT = 2500; // ms on a weak signal before the saved copy is shown
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL.map(u => new Request(u, {cache:'no-cache'}))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // never cache bjjcompsystem responses
  // 'no-cache' revalidates with the server, so an update is not held back by GitHub's 10 min max-age.
  const net = fetch(e.request.url, {cache:'no-cache'}).then(async r => {
    if (r.ok) await (await caches.open(C)).put(e.request, r.clone());
    return r;
  });
  const saved = () => caches.match(e.request, {ignoreSearch: e.request.mode === 'navigate'});
  const slow = new Promise(done => setTimeout(done, WAIT)).then(saved);
  e.respondWith(Promise.race([net, slow.then(r => r || net)]).catch(async () => (await saved()) || Response.error()));
  e.waitUntil(net.catch(() => {}));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window'}).then(cs => cs[0] ? cs[0].focus() : self.clients.openWindow('./')));
});
