/* يخلي التطبيقات تفتح بدون إنترنت */
const V = 'hesabati-v54';
const FILES = ['./', 'index.html', 'manifest.json', 'lib/sync.js', 'lib/zip.js', 'lib/lock.js',
  'sarafa/', 'sarafa/index.html', 'sarafa/core.js', 'sarafa/template.json', 'sarafa/manifest.json',
  'honey/', 'honey/index.html', 'honey/template.json', 'honey/manifest.json',
  'expenses/', 'expenses/index.html', 'expenses/manifest.json',
  'mashari/', 'mashari/index.html', 'mashari/manifest.json', 'icons/mashari-192.png', 'icons/mashari-512.png',
  'icons/home-192.png', 'icons/sarafa-192.png', 'icons/honey-192.png', 'icons/expenses-192.png',
  'icons/home-512.png', 'icons/sarafa-512.png', 'icons/honey-512.png', 'icons/expenses-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
// يكمّل أي ملف ناقص من النسخة المحفوظة (لو انمسح شي منها) — تطلبه الصفحة لما يكون فيه إنترنت
async function repair() {
  const c = await caches.open(V);
  for (const f of FILES) {
    const url = new URL(f, self.location).href;
    if (await c.match(url, { ignoreSearch: true, ignoreVary: true })) continue;
    try { const res = await fetch(url, { cache: 'reload' }); if (res && res.ok && !res.redirected) await c.put(url, res); } catch (e) {}
  }
}
self.addEventListener('message', e => { if (e.data === 'repair') e.waitUntil(repair()); });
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
    // لو مو موجودة في النسخة الحالية، ندوّر في أي نسخة محفوظة قديمة
    if (!hit) hit = await caches.match(r, opt);
    if (!hit && nav) hit = await caches.match(new URL('index.html', u).href, opt);
    // الصفحات: لو فيه إنترنت نجيب النسخة الجديدة (خلال 3 ثواني)، وإلا نفتح المحفوظة
    if (nav && hit) {
      const fresh = await Promise.race([fetch(r).then(res => res && res.ok && !res.redirected ? res : null).catch(() => null), new Promise(ok => setTimeout(() => ok(null), 3000))]);
      if (fresh) { c.put(r, fresh.clone()); return fresh; }
    }
    const net = fetch(r).then(res => { if (res && (res.ok || res.type === 'opaque') && !res.redirected) c.put(r, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net; if (res) return res;
    if (nav) {
      const home = await caches.match(new URL('./', self.location).href, opt) || await caches.match(new URL('index.html', self.location).href, opt);
      if (home) return home;
      return new Response('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:Tahoma,sans-serif;text-align:center;padding:60px 20px;color:#0b4433"><h2>ما فيه إنترنت</h2><p>التطبيق ما انحفظ على هذا الجهاز بعد.<br>افتحه مرة وحدة وفيه إنترنت وانتظر ثواني، وبعدها يشتغل بدون إنترنت.</p><button onclick="location.reload()" style="font-size:18px;padding:10px 28px;border-radius:999px;border:0;background:#0b4433;color:#fff">إعادة المحاولة</button></body></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    return new Response('', { status: 503 });
  }));
});
