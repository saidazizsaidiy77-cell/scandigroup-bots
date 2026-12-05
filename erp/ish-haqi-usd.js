// ============================================================================
//  ISH HAQI — DOLLARDA (zavod qarori, 2026-12)
//
//  Oylik dollarda hisoblanadi, bank esa so'mda to'laydi. Ilgari so'm
//  va dollar alohida yuritilardi («kurs aralashmaydi») va so'mdagi
//  to'lov dollar qarzini hech qachon yopmasdi: xodim bir vaqtda
//  «korxona qarzdor 500 $» va «xodim qarzdor 6 000 000 so'm» bo'lib
//  turardi.
//
//  Endi qoida bitta, xodim bo'yicha vaqt tartibida:
//    • so'mdagi to'lov avval so'mdagi QARZNI (so'mda hisoblangan oylik
//      yoki so'mdagi boshlang'ich qoldiq) yopadi — u bo'lmasa yoki
//      tugasa, qolgani TO'LOV KURSIDA (`cash_ops.amount_usd`, kassir
//      yozgan kurs) dollar hisobidan ayriladi;
//    • dollardagi to'lov — dollar hisobidan.
//  Bitta joyda: ish haqi sahifasi ham, kassadagi «umumiy hisob» ham
//  shu funksiyadan o'qiydi — ikki ekranda ikki xil raqam chiqmasin.
// ============================================================================

//  Hodisalar: { worker_id, month (YYYY-MM-DD), kind: 'open'|'acc'|'pay',
//  currency, amount, amount_usd }. `bosh` dan oldingisi «boshiga» ga,
//  qolgani davrga tushadi. Qaytaradi: Map(worker_id → hisob).
function hisobla(hodisalar, bosh) {
  const by = new Map();
  for (const h of hodisalar) {
    const k = Number(h.worker_id);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(h);
  }
  const TARTIB = { open: 0, acc: 1, pay: 2 };
  const out = new Map();
  for (const [wid, L] of by) {
    //  Bir oy ichida avval hisoblangan, keyin to'langan: to'lov o'sha
    //  oyning so'mdagi oyligini yopa olsin.
    L.sort((a, b) => String(a.month).localeCompare(String(b.month))
      || TARTIB[a.kind] - TARTIB[b.kind] || (a.id || 0) - (b.id || 0));
    const r = { open_uzs: 0, open_usd: 0, acc_uzs: 0, acc_usd: 0,
                paid_uzs: 0, paid_usd: 0, paid_som: 0 };
    let somQarz = 0;   // so'mdagi qarzimiz (musbat — korxona qarzdor)
    for (const h of L) {
      const oldin = h.kind === 'open' || (bosh && String(h.month) < bosh);
      const a = Number(h.amount) || 0;
      if (h.kind === 'open' || h.kind === 'acc') {
        if (h.currency === 'UZS') somQarz += a;
        const k = (oldin ? 'open_' : 'acc_') + (h.currency === 'UZS' ? 'uzs' : 'usd');
        r[k] += a;
        continue;
      }
      //  To'lov.
      let somga = 0, dollarga = 0;
      if (h.currency === 'USD') dollarga = a;
      else {
        somga = Math.min(a, Math.max(somQarz, 0));
        const au = Number(h.amount_usd) || 0;
        dollarga = a > 0 ? au * (a - somga) / a : 0;
      }
      somQarz -= somga;
      if (oldin) { r.open_uzs -= somga; r.open_usd -= dollarga; }
      else {
        r.paid_uzs += somga; r.paid_usd += dollarga;
        if (h.currency === 'UZS') r.paid_som += a;
      }
    }
    for (const k of Object.keys(r)) r[k] = Math.round(r[k] * 100) / 100;
    r.close_uzs = Math.round((r.open_uzs + r.acc_uzs - r.paid_uzs) * 100) / 100;
    r.close_usd = Math.round((r.open_usd + r.acc_usd - r.paid_usd) * 100) / 100;
    out.set(wid, r);
  }
  return out;
}

module.exports = { hisobla };
