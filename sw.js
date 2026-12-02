/* يخلي التطبيقات تفتح بدون إنترنت */
const V = 'hesabati-v11';
const FILES = ['./', 'index.html', 'manifest.json', 'lib/sync.js', 'lib/zip.js',
  'sarafa/', 'sarafa/index.html', 'sarafa/core.js', 'sarafa/template.json', 'sarafa/manifest.json',
  'honey/', 'honey/index.html', 'honey/template.json', 'honey/manifest.json',
  'expenses/', 'expenses/index.html', 'expenses/manifest.json',
  'icons/home-192.png', 'icons/sarafa-192.png', 'icons/honey-192.png', 'icons/expenses-192.png',
  'icons/home-512.png', 'icons/sarafa-512.png', 'icons/honey-512.png', 'icons/expenses-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (u.hostname.endsWith('google.com') || u.hostname.endsWith('googleusercontent.com')) return; // المزامنة: دائماً من الشبكة
  const font = u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  if (u.origin !== location.origin && !font) return;
  const nav = r.mode === 'navigate';
  // رابط مجلد بدون / في آخره (مثل .../sarafa) → نحوّله لـ .../sarafa/ عشان يفتح من النسخة المحفوظة
  if (nav && u.origin === location.origin && !u.pathname.endsWith('/') && !/\.[a-z0-9]+$/i.test(u.pathname)) {
    e.respondWith(Response.redirect(u.origin + u.pathname + '/' + u.search + u.hash, 302)); return;
  }
  // من النسخة المحفوظة فوراً، وتحديثها من الإنترنت في الخلفية
  e.respondWith(caches.open(V).then(async c => {
    const opt = { ignoreSearch: true, ignoreVary: true };
    let hit = await c.match(r, opt);
    if (!hit && nav) hit = await c.match(new URL('index.html', u).href, opt);
    // الصفحات: لو فيه إنترنت نجيب النسخة الجديدة (خلال 3 ثواني)، وإلا نفتح المحفوظة
    if (nav && hit) {
      const fresh = await Promise.race([fetch(r).then(res => res && res.ok && !res.redirected ? res : null).catch(() => null), new Promise(ok => setTimeout(() => ok(null), 3000))]);
      if (fresh) { c.put(r, fresh.clone()); return fresh; }
    }
    const net = fetch(r).then(res => { if (res && (res.ok || res.type === 'opaque') && !res.redirected) c.put(r, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net; if (res) return res;
    if (nav) { const home = await c.match('./', opt) || await c.match('index.html', opt); if (home) return home; }
    return new Response('', { status: 503 });
  }));
});
