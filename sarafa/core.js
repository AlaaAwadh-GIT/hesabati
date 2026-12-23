/* core.js — حسابات + تصدير Excel. يعمل في المتصفح وفي node للاختبار */
(function (G) {
  const T = { TR: 'تحويل', PC: 'تسديد عميل', PX: 'تسديد صراف', FX: 'مصارفة' };
  const isNum = v => typeof v === 'number' && isFinite(v);
  // مطابقة الأسماء: تتجاهل المسافات الزائدة (بداية/نهاية/مكررة) والرموز الخفية وحالة الأحرف
  const nk = s => String(s).replace(/[​-‏‪-‮⁦-⁩﻿ـ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const eq = (a, b) => typeof a === 'string' && typeof b === 'string' && nk(a) === nk(b);

  // عمولة الصراف تنحمّل على العميل فقط إذا كان الاختيار «نعم» — الفارغ يعتبر «لا»
  const charged = t => typeof t.charge === 'string' && nk(t.charge) === 'نعم';
  /* تسديد عميل ومعه صراف: الصراف استلم المبلغ لي، فيتقيد عليه مثل «تسديد صراف».
     t.exIn = نعم/لا يحدده المستخدم في النموذج؛ والعمليات بدون تحديد: تتقيد من تاريخ EXIN_FROM وبعده فقط (القديمة ما تتغير أرصدتها) */
  const EXIN_FROM = '2026-12-22', EXIN_X = 'على الصراف';
  const exGets = t => t.type === T.PC && typeof t.ex === 'string' && !!nk(t.ex) && (t.exIn ? nk(t.exIn) === 'نعم' : !!t.date && t.date >= EXIN_FROM);
  function mineVal(t) {
    if (isNum(t.mine)) return t.mine;
    if (t.type === T.TR && isNum(t.amt) && isNum(t.pct)) return t.amt * t.pct;
    return null;
  }
  /* عمولتي في التسديد: t.mineOn = نعم → تتقيد فوق الحساب (تسديد صراف: على الصراف · تسديد عميل: على العميل).
     بدون تحديد = لا (العمليات القديمة ما تتغير أرصدتها، والعمولة تدخل في الأرباح فقط) */
  const mineOn = t => (t.type === T.PC || t.type === T.PX) && typeof t.mineOn === 'string' && nk(t.mineOn) === 'نعم' && isNum(t.mine);
  /* مصارفة (تحويل رصيد من عملة لعملة) — عملية واحدة لها طرفان، لصراف أو لعميل:
       صراف: amt/cur = «لكم» (يزيد لي عنده)  ·  amt2/cur2 = «عليكم» (ينقص من حسابي عنده)
       عميل: amt/cur = ينزل من اللي عليه      ·  amt2/cur2 = ينقيد عليه
     rate = السعر، cost = سعر التكلفة، gain = ربح فرق السعر بعملة cur2 (للعميل فقط)، ref = رقم الإشعار */
  const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
  const isFx = t => t.type === T.FX;
  const fxGain = t => isFx(t) && isNum(t.gain) ? t.gain : null;
  // هل السعر يُضرب أو يُقسم؟ نختار الأقرب لأسعار الإعدادات (كم = 1 دولار). يرجّع null لو ناقص شي
  function fxMul(cfg, cur, cur2, rate) {
    const a = cfg.currencies.findIndex(c => eq(c, cur)), b = cfg.currencies.findIndex(c => eq(c, cur2));
    if (a < 0 || b < 0 || a === b || !(rate > 0)) return null;
    const E = Math.log((+cfg.rates[b] || 1) / (+cfg.rates[a] || 1)), L = Math.log(rate);
    return Math.abs(L - E) <= Math.abs(-L - E);
  }
  function fxConv(cfg, cur, cur2, rate, amt, back) {
    const m = fxMul(cfg, cur, cur2, rate); if (m == null || !isNum(amt)) return null;
    return r2(m !== !!back ? amt * rate : amt / rate);
  }
  const fxDesc = (t, to) => `مصارفة ${to ? 'إلى ' + (t.cur2 || '') : 'من ' + (t.cur || '')}${isNum(t.rate) ? ' بسعر ' + t.rate : ''}${t.ref ? ' (رقم ' + t.ref + ')' : ''}`;
  // نفس منطق العمود O: تاريخ صحيح (2020+) وإلا تاريخ الصف السابق
  function withEff(txs) {
    const s = [...txs].sort((a, b) => a.seq - b.seq);
    let prev = '';
    for (const t of s) {
      if (t.date && +t.date.slice(0, 4) >= 2020) prev = t.date;
      t._eff = prev;
      t._mine = mineVal(t);
    }
    return s;
  }
  /* إقفال السنة: الأرصدة الافتتاحية تصير أرصدة يوم الإقفال، والعمليات اللي قبله ما تدخل في الأرصدة (تبقى للتاريخ والأرباح).
     full(cfg) = الحساب الأصلي من البداية (الأرصدة الافتتاحية الأصلية + كل العمليات) — للكشوف وExcel، والنتيجة نفسها بالضبط */
  const full = cfg => cfg.closedThrough ? { ...cfg, openClients: cfg.origOpenClients || cfg.openClients, openEx: cfg.origOpenEx || cfg.openEx, closedThrough: '' } : cfg;
  const live = (txs, cfg) => cfg.closedThrough ? txs.filter(t => (t._eff || '') > cfg.closedThrough) : txs;
  const isClosed = (cfg, t) => !!cfg.closedThrough && (t._eff || '') <= cfg.closedThrough;
  function sum(txs, pred, f) { let s = 0; for (const t of txs) if (pred(t)) { const v = f(t); if (isNum(v)) s += v; } return s; }

  function clientBal(allTxs, cfg, i) {
    const n = cfg.clients[i]; if (!n) return null; const txs = live(allTxs, cfg);
    return cfg.currencies.map((c, k) => {
      const owed = sum(txs, t => eq(t.client, n) && t.type === T.TR && eq(t.cur, c), t => t.amt)
        + sum(txs, t => eq(t.client, n) && t.type === T.TR && eq(t.cur, c), t => t._mine)
        + sum(txs, t => eq(t.client, n) && t.type === T.PC && mineOn(t) && eq(t.cur, c), t => t.mine)
        + sum(txs, t => eq(t.client, n) && t.type === T.TR && eq(t.excCur, c) && charged(t), t => t.exc)
        + sum(txs, t => eq(t.client, n) && isFx(t) && eq(t.cur2, c), t => t.amt2);
      const paid = sum(txs, t => eq(t.client, n) && (t.type === T.PC || isFx(t)) && eq(t.cur, c), t => t.amt);
      const open = +(cfg.openClients[i] || [])[k] || 0;
      const comm = sum(allTxs, t => eq(t.client, n) && eq(t.cur, c), t => t._mine) + sum(allTxs, t => eq(t.client, n) && eq(t.cur2, c), fxGain);
      return { owed, paid, open, bal: owed - paid + open, comm };
    });
  }
  // كشف حساب عميل للإرسال: لكل عملة رصيد سابق + الحركات + الرصيد الجاري. from/to بصيغة YYYY-MM-DD (اختياري)
  function clientStatement(txs, cfg0, i, from, to) {
    const cfg = full(cfg0), n = cfg.clients[i]; if (!n) return null;
    const list = withEff(txs.filter(t => eq(t.client, n)));
    const secs = cfg.currencies.map((c, k) => {
      let open = +(cfg.openClients[i] || [])[k] || 0, bal = open; const rows = [];
      for (const t of list) {
        let deb = 0, cred = 0, desc = '', comm = 0;
        if (t.type === T.TR && eq(t.cur, c)) { if (isNum(t.amt)) deb += t.amt; if (isNum(t._mine)) comm += t._mine; desc = 'تحويل'; }
        if (t.type === T.TR && eq(t.excCur, c) && charged(t) && isNum(t.exc)) { comm += t.exc; desc = desc || 'عمولة تحويل'; }
        deb += comm;
        if (t.type === T.PC && eq(t.cur, c) && isNum(t.amt)) { cred += t.amt; desc = 'سداد'; }
        const fee = t.type === T.PC && mineOn(t) && eq(t.cur, c) ? t.mine : 0; if (fee) desc = desc || 'عمولة';
        if (isFx(t) && eq(t.cur, c) && isNum(t.amt)) { cred += t.amt; desc = fxDesc(t, true); }
        if (isFx(t) && eq(t.cur2, c) && isNum(t.amt2)) { deb += t.amt2; desc = fxDesc(t, false); }
        if (!desc || (!deb && !cred && !fee)) continue;
        const d = t._eff || '';
        if (from && d < from) { open += deb - cred + fee; bal = open; continue; }
        if (to && d && d > to) continue;
        bal += deb - cred;
        if (deb || cred) rows.push({ date: t.date || t._eff || t.dateRaw || '', desc, amt: t.type === T.TR && eq(t.cur, c) && isNum(t.amt) ? t.amt : null, comm, deb, cred, bal, note: t.note == null ? '' : String(t.note) });
        if (fee) { bal += fee; rows.push({ date: t.date || t._eff || t.dateRaw || '', desc: 'عمولة السداد', amt: null, comm: 0, deb: fee, cred: 0, bal, note: '' }); }
      }
      return { cur: c, open, rows, bal };
    }).filter(x => x.cur && (x.rows.length || Math.abs(x.bal) > 1e-9));
    return { name: n, from: from || '', to: to || '', secs };
  }
  // كشف حساب صراف للإرسال: deb = ما استلمه مني (سداد صراف)، cred = ما له عندي (تحويلات + عمولته)
  // الرصيد بنفس منطق exBal: موجب = على الصراف لي، سالب = له عندي
  function exStatement(txs, cfg0, i, from, to) {
    const cfg = full(cfg0), n = cfg.exchangers[i]; if (!n) return null;
    const list = withEff(txs.filter(t => eq(t.ex, n)));
    const secs = cfg.currencies.map((c, k) => {
      let open = +(cfg.openEx[i] || [])[k] || 0, bal = open; const rows = [];
      for (const t of list) {
        let deb = 0, cred = 0, desc = '', comm = 0, amt = null;
        if (t.type === T.TR && eq(t.cur, c) && isNum(t.amt)) { cred += t.amt; amt = t.amt; desc = 'تحويل'; }
        if (t.type === T.TR && eq(t.excCur, c) && isNum(t.exc)) { comm = t.exc; cred += t.exc; desc = desc || 'عمولة تحويل'; }
        if (t.type === T.PX && eq(t.cur, c) && isNum(t.amt)) { deb += t.amt; desc = 'دفعة'; }
        if (t.type === T.PX && mineOn(t) && eq(t.cur, c)) { comm = t.mine; deb += t.mine; amt = isNum(t.amt) ? t.amt : null; desc = desc || 'عمولة'; }
        if (exGets(t) && eq(t.cur, c) && isNum(t.amt)) { deb += t.amt; desc = 'سداد عميل'; }
        if (isFx(t) && eq(t.cur, c) && isNum(t.amt)) { deb += t.amt; desc = fxDesc(t, true); }
        if (isFx(t) && eq(t.cur2, c) && isNum(t.amt2)) { cred += t.amt2; desc = fxDesc(t, false); }
        if (!desc || (!deb && !cred)) continue;
        if ((t.type === T.TR || t.type === T.PC) && t.client) desc += ' — ' + t.client;
        const d = t._eff || '';
        if (from && d < from) { open += deb - cred; bal = open; continue; }
        if (to && d && d > to) continue;
        bal += deb - cred;
        rows.push({ date: t.date || t._eff || t.dateRaw || '', desc, amt: comm ? amt : null, comm, deb, cred, bal, note: t.note == null ? '' : String(t.note) });
      }
      return { cur: c, open, rows, bal };
    }).filter(x => x.cur && (x.rows.length || Math.abs(x.bal) > 1e-9));
    return { name: n, from: from || '', to: to || '', secs };
  }
  // يرجّع إعدادات جديدة بعد إقفال السنة y (الأرصدة الافتتاحية = أرصدة y-12-31)
  function closeYear(txs, cfg, y) {
    const date = y + '-12-31'; if (cfg.closedThrough && date <= cfg.closedThrough) throw new Error('closed');
    const B = asOf(txs, cfg, date), rnd = v => Math.round(v * 1e6) / 1e6;
    const n = JSON.parse(JSON.stringify(cfg));
    n.origOpenClients = cfg.origOpenClients || cfg.openClients; n.origOpenEx = cfg.origOpenEx || cfg.openEx;
    n.closes = (cfg.closes || []).concat([{ y, date, prevOpenClients: cfg.openClients, prevOpenEx: cfg.openEx, prevClosed: cfg.closedThrough || '', at: new Date().toISOString() }]);
    n.openClients = cfg.clients.map((_, i) => B.clients[i] ? B.clients[i].map(x => rnd(x.bal)) : (cfg.openClients[i] || [0, 0, 0, 0]));
    n.openEx = cfg.exchangers.map((_, i) => B.exch[i] ? B.exch[i].map(x => rnd(x.bal)) : (cfg.openEx[i] || [0, 0, 0, 0]));
    n.closedThrough = date;
    return n;
  }
  // إلغاء آخر إقفال
  function undoClose(cfg) {
    const cl = cfg.closes || []; if (!cl.length) return cfg;
    const last = cl[cl.length - 1], n = JSON.parse(JSON.stringify(cfg));
    n.openClients = last.prevOpenClients; n.openEx = last.prevOpenEx; n.closedThrough = last.prevClosed; n.closes = cl.slice(0, -1);
    if (!n.closes.length) { delete n.origOpenClients; delete n.origOpenEx; n.closedThrough = ''; }
    return n;
  }
  function exBal(allTxs, cfg, i) {
    const n = cfg.exchangers[i]; if (!n) return null; const txs = live(allTxs, cfg);
    return cfg.currencies.map((c, k) => {
      const owe = sum(txs, t => eq(t.ex, n) && t.type === T.TR && eq(t.cur, c), t => t.amt)
        + sum(txs, t => eq(t.ex, n) && t.type === T.TR && eq(t.excCur, c), t => t.exc)
        + sum(txs, t => eq(t.ex, n) && isFx(t) && eq(t.cur2, c), t => t.amt2);
      const paid = sum(txs, t => eq(t.ex, n) && (t.type === T.PX || isFx(t) || exGets(t)) && eq(t.cur, c), t => t.amt)
        + sum(txs, t => eq(t.ex, n) && t.type === T.PX && mineOn(t) && eq(t.cur, c), t => t.mine);
      const open = +(cfg.openEx[i] || [])[k] || 0;
      return { owe, paid, open, bal: paid - owe + open };
    });
  }
  // الأرصدة حتى تاريخ معيّن (للجرد): العمليات اللي تاريخها الفعلي <= date
  function asOf(txsRaw, cfg0, date) {
    const cfg = cfg0.closedThrough && (!date || date <= cfg0.closedThrough) ? full(cfg0) : cfg0;
    const txs = withEff(txsRaw).filter(t => !date || (t._eff || '') <= date);
    return { txs, clients: cfg.clients.map((_, i) => clientBal(txs, cfg, i)), exch: cfg.exchangers.map((_, i) => exBal(txs, cfg, i)) };
  }
  function overview(txsRaw, cfg) {
    const txs = withEff(txsRaw);
    const clients = cfg.clients.map((_, i) => clientBal(txs, cfg, i));
    const exch = cfg.exchangers.map((_, i) => exBal(txs, cfg, i));
    const cur = cfg.currencies.map((c, k) => {
      const mine = sum(txs, t => eq(t.cur, c), t => t._mine) + sum(txs, t => eq(t.cur2, c), fxGain);
      const exc = sum(txs, t => eq(t.excCur, c) && t.type === T.TR, t => t.exc);
      const cb = clients.reduce((s, r, i) => s + (r && !isPersonal(cfg, i) ? r[k].bal : 0), 0);
      const eb = exch.reduce((s, r) => s + (r ? r[k].bal : 0), 0);
      return { c, mine, exc, cb, eb, net: cb + eb };
    });
    return { txs, clients, exch, cur };
  }
  // حساب شخصي: حوالاتي أنا (حوالات شخصية) — لا تدخل في أرصدة العملاء
  const isPersonal = (cfg, i) => !!(cfg.personal && cfg.personal[i]) && !!cfg.clients[i];
  // حوالات شخصية لكل شهر: مجموع التحويلات (المبلغ + أي عمولة محمّلة) لكل عملة، ومجموعها بالدولار
  const personalNames = cfg => cfg.clients.filter((n, i) => isPersonal(cfg, i));
  const isPersonalTx = (cfg, t, names) => (names || personalNames(cfg)).some(n => eq(t.client, n));
  function personalMonthly(txs, cfg, months) {
    const r = cfg.rates.map(x => +x || 1);
    const names = personalNames(cfg);
    const mine = t => isPersonalTx(cfg, t, names) && t.type === T.TR;
    return months.map(m => {
      const inM = t => mine(t) && monthKey(t._eff) === m;
      const byCur = cfg.currencies.map(c =>
        sum(txs, t => inM(t) && eq(t.cur, c), t => t.amt)
        + sum(txs, t => inM(t) && eq(t.cur, c), t => t._mine)
        + sum(txs, t => inM(t) && eq(t.excCur, c), t => t.exc));
      return { m, byCur, usd: byCur.reduce((s, v, k) => s + v / r[k], 0), n: txs.filter(inM).length };
    });
  }
  function monthKey(iso) { return iso ? iso.slice(0, 7) : ''; }
  function monthly(txs, cfg, months) {
    const r = cfg.rates.map(x => +x || 1);
    const pn = personalNames(cfg);
    return months.map(m => {
      const inM = t => monthKey(t._eff) === m;
      let mine = 0, exc = 0;
      cfg.currencies.forEach((c, k) => {
        mine += (sum(txs, t => inM(t) && eq(t.cur, c), t => t._mine) + sum(txs, t => inM(t) && eq(t.cur2, c), fxGain)) / r[k];
        exc += sum(txs, t => inM(t) && eq(t.excCur, c) && t.type === T.TR && !charged(t) && !isPersonalTx(cfg, t, pn), t => t.exc) / r[k];
      });
      return { m, mine, exc, net: mine - exc };
    });
  }
  // كل الأشهر من أول عملية إلى الشهر الحالي (أو آخر عملية إن كانت بعده)
  function monthList(txs, cur) {
    const ms = (txs || []).map(t => monthKey(t._eff)).filter(Boolean).sort();
    let from = ms[0] || cur, to = ms.length && ms[ms.length - 1] > cur ? ms[ms.length - 1] : cur;
    if (!from || from > to) from = to;
    const a = []; let [y, m] = from.split('-').map(Number); const [ty, tm] = to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) { a.push(y + '-' + String(m).padStart(2, '0')); if (++m > 12) { m = 1; y++; } }
    return a;
  }

  /* ---------------- تصدير Excel ---------------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  async function pipe(u8, stream) { const s = new Blob([u8]).stream().pipeThrough(stream); return new Uint8Array(await new Response(s).arrayBuffer()); }
  const inflate = u8 => pipe(u8, new DecompressionStream('deflate-raw'));
  const deflate = u8 => pipe(u8, new CompressionStream('deflate-raw'));

  function readZip(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = u8.length - 22; while (dv.getUint32(e, true) !== 0x06054b50) e--;
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
    const out = [];
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const fl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + fl));
      const lfl = dv.getUint16(lo + 26, true), lxl = dv.getUint16(lo + 28, true);
      const data = u8.subarray(lo + 30 + lfl + lxl, lo + 30 + lfl + lxl + csize);
      out.push({ name, method, crc, csize, usize, data });
      p += 46 + fl + xl + cl;
    }
    return out;
  }
  function writeZip(entries) {
    const parts = [], cen = []; let off = 0;
    const enc = new TextEncoder();
    for (const e of entries) {
      const nm = enc.encode(e.name);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, e.method, true);
      h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, e.crc, true); h.setUint32(18, e.csize, true); h.setUint32(22, e.usize, true);
      h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nm, e.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, e.method, true);
      c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, e.crc, true); c.setUint32(20, e.csize, true); c.setUint32(24, e.usize, true);
      c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      cen.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + e.data.length;
    }
    const cs = cen.reduce((s, a) => s + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cs, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...cen, new Uint8Array(end.buffer)]);
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colNum = c => [...c].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0);
  function cellXml(ref, sAttr, v) {
    if (v == null || v === '') return `<c r="${ref}"${sAttr}/>`;
    if (v.f) return `<c r="${ref}"${sAttr}><f>${esc(v.f)}</f></c>`;
    if (typeof v === 'number') return `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
    return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }
  // updates: {row: {COL: value}}
  function editSheet(xml, updates) {
    const done = new Set();
    const cre = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    const fix = (rowNum, inner) => {
      const u = updates[rowNum]; const cells = [];
      inner.replace(cre, (m, col, r, attrs) => { cells.push({ col, xml: m, s: (attrs.match(/ s="\d+"/) || [''])[0] }); return m; });
      for (const col in u) {
        const ref = col + rowNum; let c = cells.find(x => x.col === col);
        if (!c) { const L = /^[P-V]$/.test(col) && cells.find(x => x.col === 'L'); c = { col, s: L ? L.s : '' }; cells.push(c); } // P-V أعمدة المصارفة: بتنسيق عمود الملاحظات
        c.xml = cellXml(ref, c.s, u[col]);
      }
      cells.sort((a, b) => colNum(a.col) - colNum(b.col));
      return cells.map(c => c.xml).join('');
    };
    xml = xml.replace(/<row r="(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, (m, r, attrs, inner) => {
      if (!updates[r]) return m; done.add(r);
      return `<row r="${r}"${attrs}>${fix(r, inner || '')}</row>`;
    });
    const missing = Object.keys(updates).filter(r => !done.has(r)).sort((a, b) => a - b);
    for (const r of missing) {
      const rowXml = `<row r="${r}">${fix(r, '')}</row>`;
      let placed = false;
      xml = xml.replace(/<row r="(\d+)"/g, (m, rr) => { if (!placed && +rr > +r) { placed = true; return rowXml + m; } return m; });
      if (!placed) xml = xml.replace('</sheetData>', rowXml + '</sheetData>');
    }
    return xml;
  }
  /* المصارفات في Excel: أعمدة إضافية P..V في الرئيسية، ومعادلات الأرصدة والأرباح تشملها (فقط إذا فيه مصارفات) */
  const FXH = { P: 'مصارفة: إلى عملة', Q: 'مصارفة: المبلغ المقابل', R: 'السعر', S: 'سعر التكلفة', T: 'رقم الإشعار', U: 'ربح فرق السعر', V: 'ملاحظة المصارفة' };
  function fxFormulas(x) {
    return x.replace(/SUMIFS\((?:[^()]|\([^()]*\))*\)/g, m => {
      const leg2 = v => m.replace(/^SUMIFS\(الرئيسية!\$[A-Z]\$5:\$[A-Z]\$/, `SUMIFS(الرئيسية!$${v}$5:$${v}$`).replace(/\$E\$5:\$E\$/g, '$P$5:$P$');
      if (/^SUMIFS\(الرئيسية!\$F\$/.test(m)) {
        if (/"تسديد (عميل|صراف)"/.test(m)) return `(${m}+${m.replace(/"تسديد (عميل|صراف)"/, `"${T.FX}"`)})`;
        if (m.includes('"تحويل"')) return `(${m}+${leg2('Q').replace('"تحويل"', `"${T.FX}"`)})`;
      }
      if (/^SUMIFS\(الرئيسية!\$H\$/.test(m) && !m.includes('"تحويل"')) return `(${m}+${leg2('U')})`;
      return m;
    });
  }
  /* عمولتي المقيّدة في التسديد: عمود W في الرئيسية، ومعادلات صفحات العملاء والصرافين تشملها (فقط إذا فيه عمليات كذا) */
  function mineFormulas(x) {
    const W = m => { const k = m.match(/الرئيسية!\$B\$5:\$B\$(\d+)/); return k ? `,الرئيسية!$W$5:$W$${k[1]},"نعم")` : null; };
    return x.replace(/SUMIFS\([^()]*\)/g, m => {
      const w = W(m); if (!w) return m;
      if (/^SUMIFS\(الرئيسية!\$H\$/.test(m) && m.includes('$C$5') && m.includes('"تحويل"')) return `(${m}+${m.replace('"تحويل"', `"${T.PC}"`).slice(0, -1)}${w})`;
      if (/^SUMIFS\(الرئيسية!\$F\$/.test(m) && m.includes('$D$5') && m.includes(`"${T.PX}"`)) return `(${m}+${m.replace(/\$F\$5:\$F\$/, '$H$5:$H$').slice(0, -1)}${w})`;
      return m;
    });
  }
  function serial(iso) { const [y, m, d] = iso.split('-').map(Number); const s = (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5; return s < 61 ? s - 1 : s; }
  const numOr = v => (v === undefined || v === null || v === '') ? null : v;
  function noteVal(v) { return v == null ? null : v; }

  // نسخ الصف الأخير من القالب (التنسيق والمعادلات) إلى الصفوف الجديدة 1005..last
  function extendMain(xml, last) {
    // مدى القوائم المنسدلة والفلتر وحجم الصفحة
    xml = xml.replace(/\b([A-Z]+[45]:[A-Z]+)1004\b/g, '$1' + last).replace(/(<dimension ref="[A-Z]+\d+:[A-Z]+)1004"/, '$1' + last + '"');
    const m = xml.match(/<row r="1004"[\s\S]*?<\/row>/); if (!m) return xml;
    const tpl = m[0], parts = [];
    for (let r = 1005; r <= last; r++) parts.push(tpl.replace('<row r="1004"', '<row r="' + r + '"').replace(/O1003\b/g, 'O' + (r - 1)).replace(/\b([A-Z]+)1004\b/g, '$1' + r));
    const rows = parts.join('');
    return xml.replace(tpl, () => tpl + rows);
  }
  async function buildXlsx(template, txs, cfg0) {
    const cfg = full(cfg0);
    const b = typeof atob === 'function' ? Uint8Array.from(atob(template.b64), c => c.charCodeAt(0)) : new Uint8Array(Buffer.from(template.b64, 'base64'));
    const entries = readZip(b);
    const L = 'ABCDEFGHIJKL';
    const bySeq = new Map(txs.map(t => [t.seq, t]));
    // بدون حد لعدد العمليات: القالب فيه 1000 صف (5..1004)، ونمدّه إذا زادت العمليات
    const LAST = Math.max(1004, ...txs.map(t => +t.seq || 0));
    const grow = x => LAST > 1004 ? x.replace(/(\$[A-Z]+\$)1004\b/g, '$1' + LAST) : x;
    const main = {}, hasFx = txs.some(isFx), hasMo = txs.some(mineOn);
    if (hasFx || hasMo) main[4] = { ...(hasFx ? FXH : {}), ...(hasMo ? { W: 'عمولتي مقيّدة على الحساب' } : {}) };
    for (let r = 5; r <= LAST; r++) {
      const t = bySeq.get(r) || {}; const u = {};
      u.A = t.date ? serial(t.date) : (t.dateRaw || null);
      const canon = (v, arr) => (typeof v === 'string' && arr.find(n => n && eq(n, v))) || v;
      u.B = numOr(t.type); u.C = numOr(canon(t.client, cfg.clients)); u.D = numOr(canon(t.ex, cfg.exchangers)); u.E = numOr(t.cur); u.F = numOr(t.amt); u.G = numOr(t.pct);
      u.H = isNum(t.mine) ? t.mine : { f: `IF(AND(B${r}="تحويل",ISNUMBER(F${r}),ISNUMBER(G${r})),F${r}*G${r},"")` };
      u.I = numOr(t.exc); u.J = numOr(t.excCur); u.K = exGets(t) ? EXIN_X : t.type === T.PC && t.exIn ? 'لا' : numOr(t.charge); u.L = noteVal(t.note);
      if (hasMo && (t.type === T.PC || t.type === T.PX) && isNum(t.mine)) u.W = mineOn(t) ? 'نعم' : 'لا';
      if (isFx(t)) {
        u.L = `${fxDesc(t, true)} = ${isNum(t.amt2) ? t.amt2.toLocaleString('en-US') : '—'}${t.note != null && t.note !== '' ? ' — ' + t.note : ''}`;
        Object.assign(u, { P: numOr(canon(t.cur2, cfg.currencies)), Q: numOr(t.amt2), R: numOr(t.rate), S: numOr(t.cost), T: numOr(t.ref), U: numOr(t.gain), V: noteVal(t.note) });
      }
      main[r] = u;
    }
    const set = {};
    for (let i = 0; i < 20; i++) (set[4 + i] = set[4 + i] || {}).B = cfg.clients[i] || null;
    for (let i = 0; i < 8; i++) (set[4 + i] = set[4 + i] || {}).C = cfg.exchangers[i] || null;
    const op = {}; const CC = 'BCDE';
    for (let i = 0; i < 20; i++) { op[6 + i] = {}; for (let k = 0; k < 4; k++) { const v = +(cfg.openClients[i] || [])[k] || 0; op[6 + i][CC[k]] = v || null; } }
    for (let i = 0; i < 8; i++) { op[29 + i] = {}; for (let k = 0; k < 4; k++) { const v = +(cfg.openEx[i] || [])[k] || 0; op[29 + i][CC[k]] = v || null; } }
    const bal = {}; for (let k = 0; k < 4; k++) bal[4 + k] = { O: +cfg.rates[k] || 1 };
    { const d = new Date(); let y = d.getFullYear(), m = d.getMonth() + 1 - 14; while (m < 1) { m += 12; y--; }
      for (let j = 0; j < 15; j++) { (bal[4 + j] = bal[4 + j] || {}).I = serial(y + '-' + String(m).padStart(2, '0') + '-01'); if (++m > 12) { m = 1; y++; } } }
    const plan = { [template.sheets.main]: main, [template.sheets.set]: set, [template.sheets.open]: op, [template.sheets.bal]: bal };
    // أسماء صفحات العملاء والصرافين = الأسماء في الإعدادات
    const used = new Set(['الرئيسية', 'الأرصدة', 'الإعدادات', 'الأرصدة الافتتاحية']), ren = {};
    const clean = s => String(s || '').replace(/[\[\]:*?\/\\']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31);
    const pick = (nm, gen) => { let n = clean(nm) || gen, k = 2; while (used.has(n)) n = (clean(nm).slice(0, 28) || gen) + ' ' + k++; used.add(n); if (n !== gen) ren[gen] = n; };
    for (let i = 0; i < 20; i++) pick(cfg.clients[i], 'عميل ' + (i + 1));
    for (let i = 0; i < 8; i++) pick(cfg.exchangers[i], 'الصراف ' + (i + 1));
    const xesc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const renameAll = x => x.replace(/'((?:عميل|الصراف) \d+)'!/g, (m, g) => ren[g] ? "'" + xesc(ren[g]) + "'!" : m);
    const out = [];
    for (const e of entries) {
      if (e.name === 'xl/workbook.xml' && Object.keys(ren).length) {
        let x = grow(new TextDecoder().decode(e.method === 8 ? await inflate(e.data) : e.data));
        x = x.replace(/(<sheet\b[^>]*\bname=")((?:عميل|الصراف) \d+)(")/g, (m, a, g, b) => ren[g] ? a + xesc(ren[g]) + b : m);
        const u8 = new TextEncoder().encode(x), d = await deflate(u8);
        out.push({ name: e.name, method: 8, crc: crc32(u8), csize: d.length, usize: u8.length, data: d });
        continue;
      }
      if (plan[e.name] || /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)) {
        let raw = e.method === 8 ? await inflate(e.data) : e.data;
        let x = grow(renameAll(new TextDecoder().decode(raw))).replace(/(الرئيسية!\$K\$5:\$K\$\d+,")&lt;&gt;لا"/g, '$1نعم"');
        if (hasFx) x = fxFormulas(x);
        // صفحات الصرافين: «سدّدت له» تشمل تسديدات العملاء المقيّدة على الصراف
        x = x.replace(/SUMIFS\(((?:(?!SUMIFS)[^()])*)"تسديد صراف"([^()]*)\)/g, (m, a, z) => { const k = (a.match(/الرئيسية!\$B(\$5:)\$B(\$\d+)/) || []); return k[1] ? `(${m}+SUMIFS(${a}"تسديد عميل"${z},الرئيسية!$K${k[1]}$K${k[2]},"${EXIN_X}"))` : m; });
        if (hasMo) x = mineFormulas(x);
        if (e.name === template.sheets.main) x = x.replace('"نعم,لا"', `"نعم,لا,${EXIN_X}"`);
        if (e.name === template.sheets.main && hasFx) x = x.replace('"تحويل,تسديد عميل,تسديد صراف"', `"تحويل,تسديد عميل,تسديد صراف,${T.FX}"`).replace('</cols>', '<col width="16" customWidth="1" min="16" max="22"/></cols>');
        if (e.name === template.sheets.main && LAST > 1004) x = extendMain(x, LAST);
        if (e.name === template.sheets.main && (hasFx || hasMo)) x = x.replace(/(<dimension ref="A1:)O/, hasMo ? '$1W' : '$1V');
        if (plan[e.name]) x = editSheet(x, plan[e.name]);
        const u8 = new TextEncoder().encode(x);
        const d = await deflate(u8);
        out.push({ name: e.name, method: 8, crc: crc32(u8), csize: d.length, usize: u8.length, data: d });
      } else out.push(e);
    }
    return writeZip(out);
  }
  /* ---------------- قراءة ملف Excel ---------------- */
  const unx = s => s.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-fA-F]+);/g, (m, e) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'amp' ? '&'
      : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
  const textOf = x => { let s = ''; x.replace(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, (m, t) => { s += t; return m; }); x.replace(/<t\s*\/>/g, ''); return unx(s); };
  function isoOf(v) { const s = v < 60 ? v + 1 : v; const d = new Date(Date.UTC(1899, 11, 30) + Math.round(s) * 864e5); return d.toISOString().slice(0, 10); }
  async function zipText(entries, name) {
    const e = entries.find(x => x.name === name || x.name === '/' + name); if (!e) return null;
    return new TextDecoder().decode(e.method === 8 ? await inflate(e.data) : e.data);
  }
  async function sheetFiles(entries) {
    const wb = await zipText(entries, 'xl/workbook.xml'), rels = await zipText(entries, 'xl/_rels/workbook.xml.rels');
    const tg = {}; (rels || '').replace(/<Relationship\b[^>]*>/g, m => { const id = (m.match(/\bId="([^"]+)"/) || [])[1], t = (m.match(/\bTarget="([^"]+)"/) || [])[1]; if (id && t) tg[id] = t.replace(/^\/?xl\//, '').replace(/^\//, ''); return m; });
    const out = []; (wb || '').replace(/<sheet\b[^>]*>/g, m => { const n = (m.match(/\bname="([^"]*)"/) || [])[1], id = (m.match(/\br:id="([^"]+)"/) || [])[1]; if (n != null && tg[id]) out.push({ name: unx(n), file: 'xl/' + tg[id] }); return m; });
    return out;
  }
  // cells: {"A5": {v, f}}
  function readCells(xml, ss) {
    const cells = {};
    xml.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (m, attrs, inner) => {
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1]; if (!ref || !inner) return m;
      const t = (attrs.match(/\bt="([^"]+)"/) || [])[1] || 'n';
      const hasF = /<f\b/.test(inner); const vv = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let v = null;
      if (t === 's') v = vv != null ? ss[+vv] : null;
      else if (t === 'inlineStr') v = textOf((inner.match(/<is>([\s\S]*?)<\/is>/) || ['', ''])[1]);
      else if (t === 'str' || t === 'e') v = vv != null ? unx(vv) : null;
      else if (t === 'b') v = vv === '1';
      else if (vv != null && vv !== '') v = Number(vv);
      cells[ref] = { v, f: hasF };
      return m;
    });
    return cells;
  }
  async function parseXlsx(template, u8, baseCfg) {
    const tpl = readZip(Uint8Array.from(atob(template.b64), c => c.charCodeAt(0)));
    const entries = readZip(u8);
    const tplNames = await sheetFiles(tpl), names = await sheetFiles(entries);
    const fileFor = key => {
      const tf = template.sheets[key], tn = (tplNames.find(s => s.file === tf) || {}).name;
      const hit = names.find(s => s.name === tn); return hit ? hit.file : tf;
    };
    const ssx = await zipText(entries, 'xl/sharedStrings.xml'); const ss = [];
    if (ssx) ssx.replace(/<si>([\s\S]*?)<\/si>/g, (m, x) => { ss.push(textOf(x)); return m; });
    const sheet = async key => { const x = await zipText(entries, fileFor(key)); if (!x) throw new Error('missing sheet ' + key); return readCells(x, ss); };
    const M = await sheet('main'), S = await sheet('set'), P = await sheet('open'), B = await sheet('bal');
    const val = (c, r) => { const x = c[r]; if (!x || x.f) return null; const v = x.v; return (v === '' || v === null || typeof v === 'boolean') ? null : v; };
    const str = v => v == null ? undefined : String(v);
    const num = v => typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(+v) ? +v : undefined);
    const txs = [];
    const lastRow = Math.max(1004, ...Object.keys(M).map(k => +k.replace(/^[A-Z]+/, '')).filter(isFinite));
    for (let r = 5; r <= lastRow; r++) {
      const o = { seq: r };
      const a = val(M, 'A' + r);
      if (typeof a === 'number') o.date = isoOf(a); else if (a != null && String(a).trim() !== '') o.dateRaw = String(a);
      const sv = (k, col) => { const v = val(M, col + r); if (v != null && v !== '') o[k] = str(v); };
      const nv = (k, col) => { const v = val(M, col + r); if (v == null || v === '') return; const n = num(v); o[k] = n !== undefined ? n : String(v); };
      sv('type', 'B'); sv('client', 'C'); sv('ex', 'D'); sv('cur', 'E'); nv('amt', 'F'); nv('pct', 'G');
      const h = M['H' + r]; if (h && !h.f && typeof h.v === 'number') o.mine = h.v;
      nv('exc', 'I'); sv('excCur', 'J'); sv('charge', 'K');
      if (o.type === T.PC && o.ex && o.charge) { o.exIn = eq(o.charge, EXIN_X) ? 'نعم' : 'لا'; }
      if (eq(o.charge, EXIN_X)) delete o.charge;
      if (o.type === T.PC || o.type === T.PX) sv('mineOn', 'W');
      const l = val(M, 'L' + r); if (l != null && l !== '') o.note = l;
      if (o.type === T.FX) {
        delete o.note; sv('cur2', 'P'); nv('amt2', 'Q'); nv('rate', 'R'); nv('cost', 'S'); sv('ref', 'T'); nv('gain', 'U');
        const nt = val(M, 'V' + r); if (nt != null && nt !== '') o.note = nt;
      }
      if (Object.keys(o).length > 1) txs.push(o);
    }
    const cfg = JSON.parse(JSON.stringify(baseCfg));
    delete cfg.closedThrough; delete cfg.origOpenClients; delete cfg.origOpenEx; delete cfg.closes;
    const nm = v => v == null ? '' : String(v);
    const pers = (baseCfg.clients || []).filter((n, i) => n && baseCfg.personal && baseCfg.personal[i]);
    for (let i = 0; i < 20; i++) cfg.clients[i] = nm(val(S, 'B' + (4 + i)));
    cfg.personal = cfg.clients.map(n => !!n && pers.some(p => eq(p, n)));
    for (let i = 0; i < 8; i++) cfg.exchangers[i] = nm(val(S, 'C' + (4 + i)));
    const CC = 'BCDE';
    for (let i = 0; i < 20; i++) cfg.openClients[i] = [0, 1, 2, 3].map(k => num(val(P, CC[k] + (6 + i))) || 0);
    for (let i = 0; i < 8; i++) cfg.openEx[i] = [0, 1, 2, 3].map(k => num(val(P, CC[k] + (29 + i))) || 0);
    for (let k = 0; k < 4; k++) { const v = num(val(B, 'O' + (4 + k))); if (v) cfg.rates[k] = v; }
    return { cfg, txs };
  }
  G.Core = { T, isNum, eq, charged, exGets, mineOn, isFx, fxGain, fxMul, fxConv, mineVal, withEff, overview, monthly, personalMonthly, isPersonal, monthList, buildXlsx, parseXlsx, clientBal, exBal, clientStatement, exStatement, asOf, closeYear, undoClose, isClosed, full };
})(typeof window !== 'undefined' ? window : globalThis);
