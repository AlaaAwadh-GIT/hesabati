/* lock.js — قفل التطبيق برقم سري + البصمة / Face ID
   كل تطبيق له رقمه الخاص (حسب data-app في الصفحة)، والرقم يتزامن بين أجهزتك عن طريق Google.
   البصمة تتفعّل على كل جهاز لحاله.
   يشتغل سواء فتحت التطبيق مباشرة أو من داخل «حساباتي».
   يقفل من جديد إذا سكّرت التطبيق، أو تركته بالخلفية أكثر من 5 دقائق. */
(function () {
  'use strict';
  const APP = document.documentElement.dataset.app;
  const NAMES = { sarafa: 'العلاء للصرافة والتحويلات', honey: 'نظام حسابات العسل' };
  const NAME = NAMES[APP] || document.title;
  const KEY = 'hesabati-lock-' + APP;          // الإعدادات المحفوظة على الجهاز (مشفّرة)
  const SESS = 'hesabati-open-' + APP;          // مفتوح في هذه الجلسة
  const IDLE = 5 * 60 * 1000;                   // مدة القفل التلقائي
  const root = document.documentElement;

  /* إخفاء المحتوى فوراً قبل ما يظهر أي شي */
  const st = document.createElement('style');
  st.textContent = `html.hs-locked body>*:not(#hs-lock){visibility:hidden!important}
html.hs-locked body{overflow:hidden!important}
#hs-lock{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:24px;direction:rtl;
 font:16px/1.6 "IBM Plex Sans Arabic",Tahoma,sans-serif;background:linear-gradient(160deg,#0f5a43,#0b4433);color:#fff}
#hs-lock[data-app=honey]{background:linear-gradient(160deg,#c98a12,#7a4f05)}
#hs-lock .bx{width:100%;max-width:360px;text-align:center}
#hs-lock .ic{font-size:44px;line-height:1}
#hs-lock h2,#hs-lock p{text-align:center;color:#fff}
#hs-lock h2{margin:10px 0 2px;font-size:22px}
#hs-lock p{margin:0 0 16px;opacity:.85;font-size:15px}
#hs-lock input{display:block;width:100%;font:700 26px/1 Tahoma,sans-serif;letter-spacing:10px;text-align:center;direction:ltr;padding:14px;border-radius:14px;
 border:2px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;margin:0 0 10px;outline:none}
#hs-lock input:focus{border-color:#d4a73c}
#hs-lock input.bad{border-color:#ff7b72;animation:hsShake .35s}
#hs-lock input.url{font:14px/1.4 Tahoma,sans-serif;letter-spacing:0}
@keyframes hsShake{25%{transform:translateX(8px)}50%{transform:translateX(-8px)}75%{transform:translateX(4px)}}
#hs-lock button{font:700 17px/1 "IBM Plex Sans Arabic",Tahoma,sans-serif;width:100%;min-height:50px;border:0;border-radius:14px;cursor:pointer;margin-top:6px;background:#d4a73c;color:#1b1404}
#hs-lock button.sec{background:rgba(255,255,255,.16);color:#fff}
#hs-lock button.lnk{background:none;color:#fff;opacity:.8;font-weight:400;font-size:14px;min-height:40px;text-decoration:underline}
#hs-lock button:disabled{opacity:.5}
#hs-lock .msg{min-height:24px;font-size:14px;color:#ffd7a8;margin:4px 0}
#hs-lock .row{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
#hs-lock .row button.lnk{width:auto;padding:0 8px}`;
  document.head.appendChild(st);

  /* ---------- أدوات ---------- */
  const enc = new TextEncoder();
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  // على الجهاز: البصمة فقط (البصمة ما تنتقل بين الأجهزة)
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch (e) { return {}; } };
  const save = c => localStorage.setItem(KEY, JSON.stringify(c));
  // الرقم السري (مشفّر) ينحفظ مع بيانات التطبيق ويتزامن مع Google بين الجوال واللابتوب
  const H = () => window.Hesabati;
  const pinDoc = () => H().db.doc('_lock/pin');
  async function getCfg() {
    if (H()) { await H().ready; const s = await pinDoc().get(); if (s.exists && s.data() && s.data().hash) return s.data(); }
    const l = load(); return l.hash ? { salt: l.salt, hash: l.hash, legacy: 1 } : null; // رقم قديم محفوظ على الجهاز فقط
  }
  async function hashPin(pin, salt) {
    const k = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, k, 256));
  }
  async function setPin(pin) {
    const salt = rand(16), v = { salt: b64(salt), hash: await hashPin(pin, salt), at: Date.now() };
    if (H()) { await pinDoc().set(v); const l = load(); delete l.hash; delete l.salt; save(l); }
    else { const l = load(); l.salt = v.salt; l.hash = v.hash; save(l); }
  }
  async function checkPin(pin) {
    const c = await getCfg(); if (!c) return false;
    const ok = (await hashPin(pin, unb64(c.salt))) === c.hash;
    if (ok && c.legacy && H()) await setPin(pin); // ننقل الرقم القديم للمزامنة
    return ok;
  }
  // جهاز جديد: ننتظر المزامنة شوي عشان نجيب الرقم لو كان محفوظ من جهاز ثاني
  async function fetchCfg() {
    let c = await getCfg(); if (c || !H() || !H().getLink() || !navigator.onLine) return c;
    H().sync();
    for (let i = 0; i < 24 && !c; i++) { await new Promise(r => setTimeout(r, 500)); c = await getCfg(); }
    return c;
  }
  const bioOk = async () => { try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; } };
  async function bioRegister() {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: rand(32), rp: { name: 'حساباتي' },
      user: { id: rand(16), name: 'hesabati-' + APP, displayName: NAME },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000 } });
    const c = load(); c.bio = b64(cred.rawId); save(c);
  }
  async function bioCheck() {
    const c = load(); if (!c.bio) return false;
    try {
      const a = await navigator.credentials.get({ publicKey: { challenge: rand(32), allowCredentials: [{ type: 'public-key', id: unb64(c.bio) }], userVerification: 'required', timeout: 60000 } });
      return !!a;
    } catch (e) { return false; }
  }
  const pinValid = p => /^\d{4,8}$/.test(p);

  /* ---------- حالة القفل ---------- */
  const isOpen = () => { const t = +sessionStorage.getItem(SESS) || 0; return t && Date.now() - t < IDLE; };
  const touch = () => sessionStorage.setItem(SESS, String(Date.now()));
  let box = null, fails = 0, waitUntil = 0;

  function unlock() {
    touch(); root.classList.remove('hs-locked');
    if (box) { box.remove(); box = null; }
  }
  function lock() {
    sessionStorage.removeItem(SESS); root.classList.add('hs-locked');
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show, { once: true });
  }

  /* ---------- الشاشات ---------- */
  function frame(html) {
    if (!box) { box = document.createElement('div'); box.id = 'hs-lock'; box.dataset.app = APP; document.body.appendChild(box); }
    box.innerHTML = `<div class="bx"><div class="ic">🔒</div><h2>${NAME}</h2>${html}</div>`;
    const i = box.querySelector('input'); if (i) setTimeout(() => i.focus(), 50);
    return s => box.querySelector(s);
  }
  const pinInput = ph => `<input type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="${ph}">`;
  function bad(inp, q, text) { inp.classList.remove('bad'); void inp.offsetWidth; inp.classList.add('bad'); inp.value = ''; q('.msg').textContent = text; inp.focus(); }
  function onEnter(inp, fn) { inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fn(); } }); }

  async function show() {
    frame('<p>لحظة...</p>');
    const c = await fetchCfg();
    if (!root.classList.contains('hs-locked')) return;
    if (c) screenUnlock(true); else screenCreate();
  }

  // أول مرة: اختيار الرقم السري
  function screenCreate(after) {
    const q = frame(`<p>${after ? 'اكتب الرقم السري الجديد' : 'اختر رقماً سرياً لهذا التطبيق (من 4 إلى 8 أرقام)'}</p>${pinInput('••••')}<div class="msg"></div><button>متابعة</button>`);
    const inp = q('input');
    const go = () => {
      const p = inp.value.trim();
      if (!pinValid(p)) return bad(inp, q, 'الرقم لازم يكون من 4 إلى 8 أرقام');
      screenConfirm(p, after);
    };
    q('button').onclick = go; onEnter(inp, go);
  }
  function screenConfirm(first, after) {
    const q = frame(`<p>اكتب الرقم مرة ثانية للتأكيد</p>${pinInput('••••')}<div class="msg"></div><button>حفظ</button><button class="lnk">رجوع</button>`);
    const inp = q('input');
    const go = async () => {
      if (inp.value.trim() !== first) return bad(inp, q, 'الرقمين غير متطابقين');
      q('button').disabled = true; await setPin(first);
      if (!load().bio && await bioOk()) screenOfferBio(); else unlock();
    };
    q('button').onclick = go; onEnter(inp, go);
    q('.lnk').onclick = () => screenCreate(after);
  }
  function screenOfferBio() {
    const q = frame(`<p>تبي تفتح التطبيق بالبصمة أو الوجه؟<br>والرقم السري يبقى احتياط.</p><div class="msg"></div><button>نعم، فعّل البصمة</button><button class="sec">لا، الرقم يكفي</button>`);
    q('button').onclick = async () => {
      try { await bioRegister(); unlock(); }
      catch (e) { q('.msg').textContent = 'ما تفعّلت البصمة. تقدر تحاول مرة ثانية أو تكمل بالرقم.'; }
    };
    q('.sec').onclick = unlock;
  }

  // شاشة الفتح
  function screenUnlock(auto) {
    const c = load();
    const q = frame(`<p>اكتب الرقم السري</p>${pinInput('••••')}<div class="msg"></div><button>فتح</button>
      ${c.bio ? '<button class="sec" data-b>👆 فتح بالبصمة</button>' : ''}
      <div class="row"><button class="lnk" data-m>الإعدادات</button><button class="lnk" data-f>نسيت الرقم؟</button></div>`);
    const inp = q('input');
    const go = async () => {
      if (Date.now() < waitUntil) return bad(inp, q, `محاولات كثيرة، انتظر ${Math.ceil((waitUntil - Date.now()) / 1000)} ثانية`);
      if (await checkPin(inp.value.trim())) { fails = 0; return unlock(); }
      fails++; if (fails >= 5) { waitUntil = Date.now() + 30000; fails = 0; }
      bad(inp, q, 'الرقم غير صحيح');
    };
    q('button').onclick = go; onEnter(inp, go);
    const bio = async () => { if (await bioCheck()) unlock(); };
    if (c.bio) { q('[data-b]').onclick = bio; if (auto) bio(); }
    q('[data-f]').onclick = screenForgot;
    q('[data-m]').onclick = () => screenVerify(screenSettings);
  }

  // تأكيد الرقم الحالي قبل أي تغيير
  function screenVerify(next) {
    const q = frame(`<p>اكتب الرقم السري الحالي</p>${pinInput('••••')}<div class="msg"></div><button>متابعة</button><button class="lnk">رجوع</button>`);
    const inp = q('input');
    const go = async () => { if (await checkPin(inp.value.trim())) next(); else bad(inp, q, 'الرقم غير صحيح'); };
    q('button').onclick = go; onEnter(inp, go);
    q('.lnk').onclick = () => screenUnlock(false);
  }
  async function screenSettings() {
    const c = load(), can = await bioOk();
    const q = frame(`<p>الإعدادات</p><div class="msg"></div>
      <button data-p>تغيير الرقم السري</button>
      ${c.bio ? '<button class="sec" data-off>إيقاف البصمة على هذا الجهاز</button>' : can ? '<button class="sec" data-on>تفعيل البصمة على هذا الجهاز</button>' : ''}
      <button class="sec" data-go>فتح التطبيق</button>`);
    q('[data-p]').onclick = () => screenCreate(true);
    if (q('[data-off]')) q('[data-off]').onclick = () => { const x = load(); delete x.bio; save(x); screenSettings(); };
    if (q('[data-on]')) q('[data-on]').onclick = async () => { try { await bioRegister(); screenSettings(); } catch (e) { q('.msg').textContent = 'ما تفعّلت البصمة.'; } };
    q('[data-go]').onclick = unlock;
  }

  // نسيت الرقم: يتحقق برابط المزامنة (رابط Google Apps Script) اللي ما يعرفه غيرك
  function screenForgot() {
    let link = null; try { link = (JSON.parse(localStorage.getItem('hesabati-link') || 'null') || {}).u || null; } catch (e) {}
    if (!link) {
      const q = frame(`<p>هذا الجهاز غير مربوط بحسابك في Google، فما فيه طريقة للتحقق منك.<br>تواصل مع من ركّب لك التطبيق.</p><button class="lnk">رجوع</button>`);
      q('.lnk').onclick = () => screenUnlock(false); return;
    }
    const q = frame(`<p>للتحقق إنك صاحب الحساب، الصق رابط المزامنة (رابط Google Apps Script الذي ينتهي بـ ‎/exec)</p>
      <input class="url" type="url" autocomplete="off" placeholder="https://script.google.com/.../exec"><div class="msg"></div><button>تحقق</button><button class="lnk">رجوع</button>`);
    const inp = q('input');
    const go = () => {
      if (inp.value.trim() === link.trim()) { const x = load(); delete x.hash; delete x.salt; delete x.bio; save(x); screenCreate(true); }
      else bad(inp, q, 'الرابط غير مطابق');
    };
    q('button').onclick = go; onEnter(inp, go);
    q('.lnk').onclick = () => screenUnlock(false);
  }

  /* ---------- التشغيل ---------- */
  if (!isOpen()) lock(); else touch();
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); if (!root.classList.contains('hs-locked')) touch(); }
    else if (!root.classList.contains('hs-locked') && hiddenAt && Date.now() - hiddenAt >= IDLE) lock();
  });
  window.addEventListener('pageshow', e => { if (e.persisted && !isOpen()) lock(); });
  // أي استخدام يمدّد الجلسة
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { if (!root.classList.contains('hs-locked')) touch(); }, { passive: true, capture: true }));
  window.HesabatiLock = { lock };
})();
