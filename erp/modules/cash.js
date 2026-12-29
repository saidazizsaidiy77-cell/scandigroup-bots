// ============================================================================
//  KASSA
//
//  Har operatsiya — QAYERDAN → QAYERGA (izoh: sql/cash.sql). Shu yerda
//  faqat kim nima qila olishi va qaysi qoida buzilmasligi yoziladi.
//
//  ★ IKKI XIL ODAM, IKKI XIL EKRAN
//
//  `cash.entry`  — SAVDO MENEJERI. U mijozdan pul oladi, xolos: bitta
//                  yo'l (`mijoz → o'zi`), o'z qo'lidagi pul va o'z
//                  kirimlari. Kassa qoldig'i ham, boshqa xodimning
//                  qo'lidagi puli ham unga ko'rinmaydi.
//  `cash.manage` — KASSIR va BUXGALTER. Hammasi: qabul qilish, chiqim,
//                  kassalar aro ko'chirish, bekor qilish.
//  `cash.view`   — faqat o'qish (rahbariyat).
//  `cash.bank`   — BUXGALTER (zavod qarori, 2026-12): faqat BANK HISOB
//                  RAQAMI. Bankka kirim, bankdan chiqim, bank
//                  yozuvini tuzatish va bekor qilish. Asosiy kassa,
//                  xodimlar qo'lidagi pul, kassalar aro ko'chirish va
//                  moliyaviy hisobotlar unga YOPIQ.
//
//  Tekshiruv SERVERDA: tugmani yashirish himoya emas.
// ============================================================================
const express = require('express');
const { db, wrap, audit, kalit, isAdmin } = require('../db');
const bad = (m) => Object.assign(new Error(m), { status: 400 });
//  Tsex doirasi — ishlab chiqarishniki bilan BITTA joyda (`scopeOf`,
//  modules/units.js). Ombor qoldig'i ham o'shani o'qiydi: doira ikki
//  joyda yozilsa bir kun bir-biridan ajralib ketardi.
const { scopeOf } = require('./units');
const { need, ownOf } = require('../auth');
const { hisobla } = require('../ish-haqi-usd');
const notify = require('../notify');

const router = express.Router();
const READ  = ['cash.view', 'cash.manage'];
const MANAGE = ['cash.manage'];
//  Menejer ham kiradi: uning ekrani ichkarida toraytiriladi.
const ANY = ['cash.view', 'cash.entry', 'cash.manage', 'cash.bank'];

const can = (req, ...p) => p.some((x) => (req.user?.permissions || []).includes(x));
//  ★ FAQAT BANK (`cash.bank`, kassirlik huquqi bo'lmasa). Bank ichida
//  u kassir kabi ishlaydi (`isBoss`), lekin har qadamda tomon
//  tekshiriladi: yozuvning bir tomoni BANK, ikkinchisi — mijoz,
//  ta'minotchi yoki harajat. Kassa va xodim tomoni bo'lmaydi: u pul
//  kassirning hisobiga tegardi. Chegara SERVERDA.
const bankchi = (req) => can(req, 'cash.bank') && !can(req, 'cash.manage');
const isBoss = (req) => can(req, 'cash.manage') || bankchi(req);
const bankId = async (q = db) => ((await q.query(
  `SELECT id FROM cash_accounts WHERE code = 'BANK'`)).rows[0] || {}).id || null;
const TASHQI = ['customer', 'supplier', 'expense'];
//  ★ BANK KARTALARI (izoh: sql/cash.sql). Bankchi bank ichida ishlaydi:
//  BANK ↔ tashqi tomon, yoki BANK ↔ uning kartasi.
const bankDoira = async (q = db) => {
  const { rows } = await q.query(
    `SELECT a.id, a.parent_id FROM cash_accounts a
       LEFT JOIN cash_accounts p ON p.id = a.parent_id
      WHERE a.code = 'BANK' OR p.code = 'BANK'`);
  const bank = rows.find((r) => !r.parent_id);
  return { bid: bank ? bank.id : null,
           kartalar: rows.filter((r) => r.parent_id).map((r) => r.id) };
};
const BANK_ICHI = `(code = 'BANK' OR parent_id = (SELECT id FROM cash_accounts WHERE code = 'BANK'))`;
const bankYozuvi = (o, d) => {
  const bid = d && d.bid;
  if (!bid) return false;
  const fa = o.from_kind === 'account' ? Number(o.from_id) : null;
  const ta = o.to_kind === 'account' ? Number(o.to_id) : null;
  return (fa === bid && (TASHQI.includes(o.to_kind) || d.kartalar.includes(ta)))
      || (ta === bid && (TASHQI.includes(o.from_kind) || d.kartalar.includes(fa)));
};
//  Karta HAMMA uchun bitta yo'lda: kirim — faqat ota hisobdan;
//  qaytarish — ota hisobga YOKI asosiy kassaga (kartadan naqd yechib
//  kassaga topshiriladi). Kartadan harajat yozilmaydi (zavod qarori).
async function kartaXato(q, o) {
  const ids = [o.from_kind === 'account' ? Number(o.from_id) : null,
               o.to_kind === 'account' ? Number(o.to_id) : null].filter(Boolean);
  if (!ids.length) return null;
  const { rows } = await q.query(
    `SELECT id, parent_id FROM cash_accounts WHERE id = ANY($1::int[])`, [ids]);
  const mainId = ((await q.query(
    `SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).rows[0] || {}).id;
  for (const r of rows) {
    if (!r.parent_id) continue;
    const chiqyapti = Number(r.id) === Number(o.from_id) && o.from_kind === 'account';
    const boshqa = chiqyapti
      ? { k: o.to_kind, id: Number(o.to_id) } : { k: o.from_kind, id: Number(o.from_id) };
    const ota = boshqa.k === 'account' && boshqa.id === r.parent_id;
    const kassa = chiqyapti && boshqa.k === 'account' && mainId && boshqa.id === mainId;
    if (!ota && !kassa)
      return 'Kartaga pul faqat bank hisob raqamidan o\'tadi; qaytishi — bankka yoki asosiy kassaga';
  }
  return null;
}
const BANK_XATO = 'Siz faqat bank hisob raqamidagi kirim va chiqimni yuritasiz';

//  ★ MIJOZDAN OLINGAN PULNI MENEJER O'ZI TUZATADI — KASSIRGA
//  TOPSHIRGUNCHA (zavod qarori, 2026-11). Yozuv `mijoz → o'zi`, uni
//  o'zi yozgan, va undan KEYIN kassaga topshirish (kutib turgani ham,
//  qabul qilingani ham) yozilmagan: pul hali uning qo'lida va hech kim
//  sanab olmagan. Topshirilgach yozuv kassirning hisobiga kirdi —
//  tuzatish eskicha: kassir bekor qiladi, qaytadan yoziladi.
//  Shart BITTA joyda: lentadagi ✎ ham, server ham shundan o'qiydi.
const OZ_OCHIQ = (o) => `(${o}.status = 'ok'
    AND ${o}.from_kind = 'customer' AND ${o}.to_kind = 'worker'
    AND ${o}.created_by = ${o}.to_id
    AND NOT EXISTS (SELECT 1 FROM cash_ops t
                     WHERE t.from_kind = 'worker' AND t.from_id = ${o}.to_id
                       AND t.to_kind = 'account'
                       AND t.status IN ('ok', 'pending')
                       AND t.created_at > ${o}.created_at))`;

//  Savdo yo'nalishi chegarasi — savdo moduli bilan bir xil: B2B
//  menejeri eksport mijozidan to'lov yozib qo'ya olmaydi.
//  ★ INKASSATORDA IKKALA CHEGARA HAM OCHILADI (izoh: sql/cash.sql):
//  pulni u hamma mijozdan yig'adi va kimga borishi mijozning
//  menejeriga ham, kanaliga ham bog'liq emas. Belgi XODIMDA
//  (`workers.cash_all_customers`) va FAQAT shu modulga tegadi —
//  savdo bo'limi eskicha qolaveradi.
const inkassator = (req) => req.user?.cash_all === true;
const channelsOf = (req) => {
  if (inkassator(req)) return null;
  const c = req.user?.scope_channels || [];
  return c.length ? c : null;
};
const mijozOwn = (req) => (inkassator(req) ? null : ownOf(req));

//  Hujjat raqami: P26-0001 — «pul». Konver `K`, zakaz `Z`, pul `P`.
//  Raqam bitta joyda beriladi, tranzaksiya qulfi bilan: ikki kassir
//  bir vaqtda yozsa ham raqam takrorlanmaydi.
async function nextDocNo(client) {
  const prefix = `P${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM cash_ops WHERE doc_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

// ──────────────────────────────────────────────────────── SPRAVOCHNIKLAR
//
//  Bitta so'rovda: kassalar, harajat moddalari va tomon bo'la oladigan
//  ro'yxatlar. Menejerga faqat mijozlar keladi — qolganini u tanlay
//  olmaydi va ro'yxatni yuklash ham ortiqcha.
router.get('/refs', need(...ANY), wrap(async (req, res) => {
  const boss = isBoss(req);
  const faqatBank = bankchi(req);
  const chans = channelsOf(req);
  const [accounts, groups, items, customers, suppliers, staff, workers, payable,
         meniki, kurs] = await Promise.all([
    boss ? db.query(`SELECT id, code, name, kind, parent_id FROM cash_accounts
                      WHERE is_active AND (NOT $1 OR ${BANK_ICHI})
                      ORDER BY sort, name`, [faqatBank]) : { rows: [] },
    db.query(`SELECT code, name FROM expense_groups ORDER BY sort, name`),
    //  ★ OYLIK DOIRASI MODDADAN KELADI (izoh: sql/cash.sql). `scope_name`
    //  — ekranda nima deb yozilishi: tsexning nomi yoki guruhning o'zi.
    //  Sahifa ikki ustunni birlashtirib o'tirmasin — nom bitta joyda
    //  hisoblanadi, aks holda ikki ekranda ikki xil yozilardi.
    db.query(`SELECT ei.id, ei.group_code, ei.name,
                     ei.needs_supplier, ei.needs_worker,
                     ei.shop_id, ei.staff_group,
                     COALESCE(sh.name, ei.staff_group) AS scope_name
                FROM expense_items ei
                LEFT JOIN shops sh ON sh.id = ei.shop_id
               WHERE ei.active ORDER BY ei.sort, ei.name`),
    //  O'z mijozi chegarasi savdo bilan BIR XIL (izoh: erp/auth.js):
    //  menejer boshqa menejerning mijozidan to'lov yozib qo'ymasin.
    //  INKASSATORDA esa ikkala chegara ham ochiladi — pulni u hamma
    //  mijozdan yig'adi (`mijozOwn`, `channelsOf`, yuqorida).
    db.query(`SELECT id, name, region FROM customers
               WHERE active AND ($1::text[] IS NULL OR channel = ANY($1))
                 AND ($2::int IS NULL OR $2 IN (manager_id, manager2_id))
               ORDER BY name`, [chans, mijozOwn(req)]),
    //  Ta'minotchi ro'yxati HAMMAGA: podotchyot olgan xodim ham
    //  ta'minotchiga to'lov qiladi (ombor mudiri bozorda naqd
    //  to'laydi) va uchinchi bosqichda uni tanlashi kerak. Ilgari
    //  ro'yxat faqat kassirga kelardi va xodimda bo'sh chiqardi.
    //  ★ QARZI HAM KELADI (zavod qarori, 2026-10): pul berayotgan
    //  odamning birinchi savoli «unga qancha qarzmiz» — buyurtmada
    //  mijoz tanlanganda balansi chiqqani bilan bir xil sabab. Raqam
    //  `v_supplier_debt.balance` dan, ta'minot hisoboti bilan BITTA
    //  manba: musbat — biz qarzdormiz, manfiy — avans.
    db.query(`SELECT s.id, s.name, COALESCE(d.balance, 0) AS balance
                FROM suppliers s
                LEFT JOIN v_supplier_debt d ON d.id = s.id
               WHERE s.active ORDER BY s.name`),
    //  ★ OYLIK KIMGA BERILDI. Ta'minotchilar ro'yxati bilan bir xil
    //  sabab: bu SPRAVOCHNIK, unda na qoldiq bor, na qarz — shuning
    //  uchun HAMMAGA keladi. Tsex boshlig'i faqat oylik guruhiga
    //  sarflaydi, ya'ni uchinchi bosqich aynan unga kerak.
    //
    //  Ro'yxatda BUTUN SHTAT turadi, dasturga kiradiganlar emas:
    //  zavodda oltmish kishi ishlaydi va oylik hammasiga beriladi
    //  (izoh: sql/production.sql). Lavozimi va bo'limi yonida
    //  yoziladi — oltmish ism orasida bir xil familiya uchraydi va
    //  faqat ismi ko'rinsa qaysi biri ekani noaniq qolardi.
    //  `shop_id` va `staff_group` ham keladi: oylik moddasi doirasi
    //  shular bilan solishtiriladi (izoh: sql/cash.sql).
    db.query(`SELECT w.id, w.name, w.position, w.shop_id, w.staff_group,
                     COALESCE(sc.name, w.dept) AS dept, sh.name AS shop
                FROM workers w
                LEFT JOIN sections sc ON sc.id = w.section_id
                LEFT JOIN shops    sh ON sh.id = w.shop_id
               WHERE w.active ORDER BY w.name`),
    //  Xodim ro'yxati — QO'LIDA KORXONA PULI BORLARI. Kassir uchun
    //  bu «kimdan pul olsam bo'ladi» degan savolning to'la javobi:
    //  qolgan xodimlar bu ro'yxatda turishi kerak emas, ular pul
    //  topshirmaydi. Qoldig'i ham birga keladi — kassir sanab olayotgan
    //  pulini ekrandagi raqam bilan solishtiradi.
    boss && !faqatBank ? db.query(`SELECT c.id, c.name, c.uzs, c.usd, c.total_usd
                       FROM v_worker_cash c
                       JOIN workers w ON w.id = c.id
                      WHERE w.active AND (c.uzs <> 0 OR c.usd <> 0)
                      ORDER BY c.name`)
         : { rows: [] },
    //  Qo'liga pul BERILADIGAN xodimlar — belgisi bor bo'lganlari
    //  (izoh: sql/cash.sql). Yuqoridagi ro'yxat bilan ikki xil savol:
    //  u «kimdan pul olsam bo'ladi», bu «kimga berish mumkin».
    boss && !faqatBank ? db.query(`SELECT id, name FROM workers
                      WHERE active AND can_hold_cash ORDER BY name`)
         : { rows: [] },
    //  ★ OXIRGI KURS. Zavod qoidasi o'zgarmaydi — kursni har
    //  operatsiyada odam yozadi — lekin uni har safar noldan terib
    //  o'tirish shart emas: oxirgi ishlatilgani katakda tayyor turadi
    //  va kerak bo'lsa ustidan yoziladi. Kurs kunda bir marta
    //  o'zgaradi, operatsiya esa kuniga o'nlab bo'ladi.
    //  O'zim haqimda: podotchyot olamanmi va qaysi guruhga sarflayman
    db.query(`SELECT w.can_hold_cash,
                     --  ★ INKASSATOR SARFLAMAYDI — belgisiz ham.
                     --  Uning qo'lidagi pul mijozdan yig'ilgan va
                     --  uning bitta yo'li bor (izoh: sql/cash.sql).
                     --  Ikkita katakcha qo'yib, ikkinchisini unutish
                     --  uchun bitta kun yetardi.
                     (w.can_spend_cash AND NOT w.cash_all_customers)
                       AS can_spend_cash,
                     g.group_code,
                     COALESCE(c.uzs, 0) <> 0 OR COALESCE(c.usd, 0) <> 0 AS puli
                FROM workers w
                LEFT JOIN worker_expense_groups g ON g.worker_id = w.id
                LEFT JOIN v_worker_cash c ON c.id = w.id
               WHERE w.id = $1`, [req.user.id]),
    db.query(`SELECT rate FROM cash_ops
               WHERE rate IS NOT NULL AND status = 'ok'
               ORDER BY op_date DESC, id DESC LIMIT 1`),
  ]);
  //  ★ BOSHQA DAROMAD MODDALARI — faqat kassirga (izoh: POST /ops)
  const income = boss ? (await db.query(
    `SELECT id, name FROM income_items WHERE active ORDER BY sort, name`)).rows : [];
  res.json({
    accounts: accounts.rows, groups: groups.rows, items: items.rows, income,
    customers: customers.rows, suppliers: suppliers.rows, workers: workers.rows,
    //  Butun shtat — oylik kimga berilayotganini yozish uchun
    //  (`needs_worker`). Qo'lida puli borlar ro'yxati bu EMAS: u
    //  «kimdan pul olsam bo'ladi» degan boshqa savolning javobi.
    staff: staff.rows,
    payable: payable.rows,
    //  O'ZIM: qo'limga pul beriladimi va qaysi guruhlarga sarflay
    //  olaman. Bo'sh ro'yxat — hamma guruh.
    //  `hold` — kassadan pul BERILADIMI; `puli` — qo'lida ALLAQACHON
    //  turibdimi. Sarf tugmasi ikkalasining birortasiga qaraydi:
    //  belgisi yo'q, lekin puli bor odam ham hisob berishi kerak.
    my: { hold: !!(meniki.rows[0] || {}).can_hold_cash,
          puli: !!(meniki.rows[0] || {}).puli,
          //  Qo'lidagi pulni harajatga yozadimi. Inkassatorda YO'Q:
          //  uning qo'lidagi pul mijozdan yig'ilgani va uning bitta
          //  yo'li bor — kassaga topshiriladi (izoh: sql/cash.sql).
          sarflaydi: (meniki.rows[0] || {}).can_spend_cash !== false,
          groups: meniki.rows.map((r) => r.group_code).filter(Boolean),
          //  ★ TSEX DOIRASI MODDA RO'YXATIDA HAM (izoh: POST /ops).
          shop_ids: scopeOf(req) || [] },
    rate: kurs.rows[0] ? Number(kurs.rows[0].rate) : null,
    me: { id: req.user.id, name: req.user.name }, boss, bank_only: faqatBank,
  });
}));

// ────────────────────────────────────────────────────── KASSALAR RO'YXATI
//
//  Bo'limga kirilganda avval SHU ro'yxat chiqadi, kassa tanlangach uning
//  ichi ochiladi — omborlar bilan bir xil: zavodda ikkita pul joyi bor va
//  ular bir-biriga o'xshamaydi, qoldig'i ham alohida sanaladi.
//
//  Menejerda kassa yo'q: uning «joyi» — o'z qo'lidagi pul. Shuning uchun
//  unga bitta qator qaytadi va ro'yxat sahifasi to'g'ridan-to'g'ri
//  o'shanga o'tkazadi (bitta ombor qolganda ham shunday bo'ladi).
router.get('/list', need(...ANY), wrap(async (req, res) => {
  const boss = isBoss(req);
  const faqatBank = bankchi(req);
  const rows = boss ? (await db.query(
    `SELECT b.*, a.parent_id FROM v_cash_balance b
       JOIN cash_accounts a ON a.id = b.id
      WHERE b.is_active AND (NOT $1 OR b.code = 'BANK'
            OR a.parent_id = (SELECT id FROM cash_accounts WHERE code = 'BANK'))
      ORDER BY b.sort, b.name`, [faqatBank])).rows : [];
  const me = (await db.query(
    `SELECT * FROM v_worker_cash WHERE id = $1`, [req.user.id])).rows[0]
    || { id: req.user.id, name: req.user.name, uzs: 0, usd: 0, total_usd: 0 };
  //  Xodimlarning qo'lidagi pul — kassaning yonidagi UCHINCHI joy:
  //  korxonaning puli, lekin kassada emas. Kassirga ro'yxat kerak,
  //  chunki boshlang'ich qoldiq aynan shu yerdan yoziladi.
  //
  //  Ro'yxatda qo'lida puli borlar VA belgisi bor xodimlar: birinchisi
  //  «kimdan pul olsam bo'ladi», ikkinchisi «kimga qoldiq yozishim
  //  kerak» degan savolning javobi. Zavodning yigirmata xodimini
  //  chiqarish ikkalasiga ham javob bermasdi.
  //
  //  ★ «HAMMA XODIMLAR» (`?all=1`, zavod qarori 2026-11; P26-1304).
  //  Qoldig'i nol menejer ro'yxatdan tushardi va uning lentasidagi
  //  hujjatni (mijozi adashgan to'lov) tuzatadigan joyga yo'l qolmasdi.
  //  Endi kassada HARAKATI bo'lgan har faol xodim ham chiqadi.
  const hammasi = req.query.all === '1';
  const workers = boss && !faqatBank ? (await db.query(
    `SELECT c.*, (w.can_spend_cash AND NOT w.cash_all_customers) AS can_spend_cash
       FROM v_worker_cash c
       JOIN workers w ON w.id = c.id
      WHERE w.active AND (w.can_hold_cash OR c.uzs <> 0 OR c.usd <> 0
            OR ($1 AND EXISTS (SELECT 1 FROM cash_ops o
                 WHERE (o.from_kind = 'worker' AND o.from_id = w.id)
                    OR (o.to_kind = 'worker' AND o.to_id = w.id))))
      ORDER BY c.total_usd DESC, c.name`, [hammasi])).rows : [];
  res.json({
    boss, bank_only: faqatBank,
    workers: workers.map((w) => ({ ...w, href: `/kassa.html?a=w${w.id}` })),
    rows: rows.map((a) => ({ ...a, href: `/kassa.html?a=${encodeURIComponent(a.code)}` })),
    me: { ...me, href: '/kassa.html?a=me' },
  });
}));

// ──────────────────────────────────────────────────────────── QOLDIQLAR
//
//  Kassalar va xodimlar qo'lidagi pul. Menejerga faqat O'ZINIKI:
//  kassada qancha pul turgani uning ishi emas.
router.get('/balance', need(...ANY), wrap(async (req, res) => {
  const boss = isBoss(req);
  const faqatBank = bankchi(req);
  const accounts = boss ? (await db.query(
    `SELECT b.*, a.parent_id FROM v_cash_balance b
       JOIN cash_accounts a ON a.id = b.id
      WHERE b.is_active AND (NOT $1 OR b.code = 'BANK'
            OR a.parent_id = (SELECT id FROM cash_accounts WHERE code = 'BANK'))
      ORDER BY b.sort, b.name`, [faqatBank])).rows : [];
  const workers = (await db.query(
    `SELECT * FROM v_worker_cash
      WHERE (total_usd <> 0 OR uzs <> 0 OR usd <> 0)
        AND ($1::boolean OR id = $2)
      ORDER BY total_usd DESC, name`, [boss && !faqatBank, req.user.id])).rows;
  res.json({ accounts, workers, boss });
}));

// ─────────────────────────────────────────────────── OPERATSIYALAR LENTASI
//  Lenta bitta JOY haqida: kassa (`?a=MAIN`), xodimning o'z qo'li
//  (`?a=me`) yoki kassir ochgan xodimning qo'li (`?a=w12`). `dir` esa
//  o'sha joyga nisbatan yo'nalish — kirim unga kelgani, chiqim undan
//  ketgani. Shuning uchun bitta operatsiya ikki joyda ikki xil
//  ko'rinadi va bu to'g'ri: menejerdan kassaga o'tgan pul menejerda
//  chiqim, kassada kirim.
router.get('/ops', need(...ANY), wrap(async (req, res) => {
  const boss = isBoss(req);
  const kod = String(req.query.a || '').trim();
  let sideKind = null, sideId = null;
  const xodim = /^w[0-9]+$/.test(kod) ? Number(kod.slice(1)) : null;
  if (kod === 'me') { sideKind = 'worker'; sideId = req.user.id; }
  //  Boshqa xodimning qo'lidagi pul — kassirniki: u qancha pul
  //  kutayotganini bilishi kerak. Menejerga esa faqat o'ziniki.
  else if (xodim) {
    if (!boss || bankchi(req)) return res.status(403).json({ error: 'Ruxsat yo\'q' });
    sideKind = 'worker'; sideId = xodim;
  }
  else if (kod) {
    if (!boss) return res.status(403).json({ error: 'Ruxsat yo\'q' });
    const a = (await db.query(
      `SELECT id FROM cash_accounts WHERE code = $1
          AND (NOT $2 OR ${BANK_ICHI})`, [kod, bankchi(req)])).rows[0];
    if (!a && bankchi(req)) return res.status(403).json({ error: BANK_XATO });
    if (!a) return res.status(404).json({ error: 'Kassa topilmadi' });
    sideKind = 'account'; sideId = a.id;
  } else if (!boss) { sideKind = 'worker'; sideId = req.user.id; }
  else if (bankchi(req)) { sideKind = 'account'; sideId = await bankId(); }

  const dir = ['in', 'out'].includes(req.query.dir) ? req.query.dir : null;
  const { rows } = await db.query(
    `SELECT * FROM v_cash_ops
      WHERE ($1::text IS NULL
             OR (($6::text IS NULL OR $6 = 'out')
                 AND from_kind = $1 AND from_id = $2)
             OR (($6::text IS NULL OR $6 = 'in')
                 AND to_kind = $1 AND to_id = $2))
        AND ($3::date IS NULL OR op_date >= $3)
        AND ($4::date IS NULL OR op_date <= $4)
        AND ($5::text IS NULL OR doc_no ILIKE '%' || $5 || '%'
             OR from_name ILIKE '%' || $5 || '%' OR to_name ILIKE '%' || $5 || '%')
        --  ★ VALYUTA VA TO'LOV TURI FILTRI (zavod qarori, 2026-12).
        --  Valyuta — chiqqan YOKI tushgan valyuta (almashishda ikkalasi).
        --  Turi — SHU joyga nisbatan ikkinchi tomon; harajat esa
        --  guruhi bo'yicha (ta'minotchiga to'lovning moddasi ham).
        AND ($7::text IS NULL OR currency = $7 OR to_currency = $7)
        AND ($8::text IS NULL OR $8 = CASE WHEN from_kind = $1 AND from_id = $2
                                           THEN to_kind ELSE from_kind END
             OR ($1::text IS NULL AND $8 IN (from_kind, to_kind)))
        AND ($9::text IS NULL OR expense_item_id IN
              (SELECT id FROM expense_items WHERE group_code = $9))
      ORDER BY op_date DESC, id DESC
      LIMIT 500`,
    [sideKind, sideId, req.query.from || null, req.query.to || null,
     req.query.q || null, dir,
     ['UZS', 'USD'].includes(req.query.cur) ? req.query.cur : null,
     ['customer', 'supplier', 'expense', 'worker', 'account', 'income'].includes(req.query.tur)
       ? req.query.tur : null,
     String(req.query.guruh || '').trim() || null]);
  //  ★ YO'NALISHNI SERVER AYTADI. Lenta bitta JOY haqida va o'sha joy
  //  kim ekanini shu yerda hal qilinadi — sahifa esa har qatorda
  //  «kirimmi yoki chiqimmi» degan savolga SHU tomondan javob beradi.
  //  Ilgari javobda faqat qatorlar kelardi va sahifa yo'nalishni o'zi
  //  taxmin qilardi (`to_kind === 'account'`): xodimning qo'lidagi pul
  //  sahifasida (`?a=w12`) kassadan olingan avans CHIQIM bo'lib
  //  ko'rinardi — minus bilan, «Kim» ustunida esa o'sha xodimning O'Z
  //  ismi yozilib turardi. Qoida ikki joyda bo'lsa yana ajralib
  //  ketardi, shuning uchun u BITTA joyda.
  //  Menejerning O'Z yozuvlaridan qaysi biri hali tuzatiladi
  //  (`OZ_OCHIQ`). Kassirga kerak emas — unda ✎ va × bor.
  if (!boss && rows.length) {
    const ochiq = new Set((await db.query(
      `SELECT o.id FROM cash_ops o
        WHERE o.id = ANY($1) AND o.to_id = $2 AND ${OZ_OCHIQ('o')}`,
      [rows.map((r) => r.id), req.user.id])).rows.map((r) => r.id));
    rows.forEach((r) => { r.tahrir = ochiq.has(r.id); });
  }
  const davr = sideKind
    ? await davrHisobi(sideKind, sideId, req.query.from, req.query.to) : null;
  res.json({ rows, boss, davr,
             side: sideKind ? { kind: sideKind, id: sideId } : null });
}));

// ──────────────────────────────────────────── ORALIQNING OXIRIDAGI QOLDIQ
//
//  ★ ORALIQ TANLANGANDA O'SHA KUNNING QOLDIG'I CHIQADI (zavod qarori,
//  2026-10). Tepadagi kartochkalar BUGUNGI qoldiqni ko'rsatadi va bu
//  to'g'ri — kassirning kunlik savoli shu. Lekin oraliq tanlangach
//  savol boshqa bo'ladi: «sentabr oxirida qancha edi». Javob ekranda
//  yo'q edi va buxgalter lentadagi qatorlarni ko'z bilan qo'shib
//  chiqishi kerak bo'lardi — ustiga lenta 500 qator bilan cheklangan,
//  ya'ni javob jimgina kam chiqardi.
//
//  Shakl qarzdorlik hisoboti bilan AYNAN bir xil (ОСВ) va bitta ko'z
//  bilan o'qiladi:
//
//      boshiga + kirim − chiqim = oxiriga
//
//  **Boshlang'ich qoldiq «DAVR BOSHIGA» ning ichida** va aylanmaga
//  qo'shilmaydi — qarzdorlik hisobotidagi bilan bir xil qoida va bir
//  xil sabab: u «davr boshidagi saldo» degani va uning sanasi
//  oraliqning ichiga tushgani bu javobni o'zgartirmaydi. Aks holda
//  «oy ichida qancha pul kirdi» degan savolga javob yo'qolardi.
//
//  **Qidiruv va tab hisobga OLINMAYDI**: qoldiq — joyda turgan PULNING
//  javobi, lentadagi qatorlarning emas. Hujjat raqami bo'yicha
//  qisqartirilgan «oxiriga» yolg'on raqam bo'lardi (ombor
//  qoldig'idagi kirim/chiqim filtri bilan bir xil qoida). Sahifa buni
//  o'zi yozib turadi.
async function davrHisobi(kind, id, from, to) {
  const ichida = `(($3::date IS NULL OR f.op_date >= $3)
                   AND ($4::date IS NULL OR f.op_date <= $4))`;
  //  Tomonning boshlang'ich qoldig'i ikki jadvaldan kelishi mumkin —
  //  kassa yoki xodimning qo'li. Ikkita so'rov yozilmadi: shart
  //  bittada turadi va ikkisi bir kun ajralib ketmaydi.
  const { rows } = await db.query(
    `WITH op AS (
       SELECT a.opening_uzs, a.opening_usd, a.opening_rate
         FROM cash_accounts a WHERE $1 = 'account' AND a.id = $2
       UNION ALL
       SELECT w.opening_uzs, w.opening_usd, w.opening_rate
         FROM workers w WHERE $1 = 'worker' AND w.id = $2
     )
     SELECT
       --  Boshlang'ich qoldiq: har doim «davr boshiga» ning ichida.
       (o.opening_uzs)::numeric(18,2) AS op_uzs,
       (o.opening_usd)::numeric(16,2) AS op_usd,
       (o.opening_usd + CASE WHEN o.opening_rate > 0
          THEN ROUND(o.opening_uzs / o.opening_rate, 2) ELSE 0 END)::numeric(16,2)
         AS op_total,
       --  Oraliqdan OLDINGI harakat. Oraliq boshi berilmagan bo'lsa
       --  «oldin» degan narsa yo'q: shart NULL bo'lib qoladi va
       --  FILTER qatorni umuman olmaydi.
       COALESCE(SUM(f.amount) FILTER (
         WHERE f.currency = 'UZS' AND f.op_date < $3), 0)::numeric(18,2) AS old_uzs,
       COALESCE(SUM(f.amount) FILTER (
         WHERE f.currency = 'USD' AND f.op_date < $3), 0)::numeric(16,2) AS old_usd,
       COALESCE(SUM(f.amount_usd) FILTER (
         WHERE f.op_date < $3), 0)::numeric(16,2) AS old_total,
       --  Davr ichida: kirim musbat, chiqim manfiy tomonda turadi —
       --  oqim ko'rinishi har operatsiyani ikki qator qilib ochadi.
       COALESCE(SUM(f.amount) FILTER (
         WHERE f.currency = 'UZS' AND f.amount > 0 AND ${ichida}), 0)::numeric(18,2)
         AS in_uzs,
       COALESCE(SUM(f.amount) FILTER (
         WHERE f.currency = 'USD' AND f.amount > 0 AND ${ichida}), 0)::numeric(16,2)
         AS in_usd,
       COALESCE(SUM(f.amount_usd) FILTER (
         WHERE f.amount > 0 AND ${ichida}), 0)::numeric(16,2) AS in_total,
       COALESCE(SUM(-f.amount) FILTER (
         WHERE f.currency = 'UZS' AND f.amount < 0 AND ${ichida}), 0)::numeric(18,2)
         AS out_uzs,
       COALESCE(SUM(-f.amount) FILTER (
         WHERE f.currency = 'USD' AND f.amount < 0 AND ${ichida}), 0)::numeric(16,2)
         AS out_usd,
       COALESCE(SUM(-f.amount_usd) FILTER (
         WHERE f.amount < 0 AND ${ichida}), 0)::numeric(16,2) AS out_total
       FROM op o
       LEFT JOIN v_cash_flow f ON f.side_kind = $1 AND f.side_id = $2
      GROUP BY o.opening_uzs, o.opening_usd, o.opening_rate`,
    [kind, id, from || null, to || null]);
  const r = rows[0];
  if (!r) return null;
  const n = (v) => Number(v) || 0;
  const bosh = {
    uzs: n(r.op_uzs) + n(r.old_uzs),
    usd: n(r.op_usd) + n(r.old_usd),
    total_usd: n(r.op_total) + n(r.old_total),
  };
  const kirim  = { uzs: n(r.in_uzs),  usd: n(r.in_usd),  total_usd: n(r.in_total) };
  const chiqim = { uzs: n(r.out_uzs), usd: n(r.out_usd), total_usd: n(r.out_total) };
  //  Oxiriga SERVERDA hisoblanadi, sahifada emas: shart ikki joyda
  //  yozilsa bir kun bir-biridan ajralib ketardi va ekrandagi
  //  «boshiga + kirim − chiqim» yig'indisi «oxiriga» dan farq qilib
  //  qolardi (menyudagi navbat belgisi bilan bir xil qoida).
  const oxir = {
    uzs: bosh.uzs + kirim.uzs - chiqim.uzs,
    usd: bosh.usd + kirim.usd - chiqim.usd,
    total_usd: Number((bosh.total_usd + kirim.total_usd - chiqim.total_usd).toFixed(2)),
  };
  return { from: from || '', to: to || '', bosh, kirim, chiqim, oxir };
}

// ═══════════════════════════════════════════════════ OPERATSIYA YOZISH
//
//  ★ MENEJER FAQAT BITTA YO'LNI YOZA OLADI: mijoz → O'ZI. Boshqa hamma
//  narsa (chiqim, qabul qilish, kassalar aro) kassirniki. Bu chegara
//  serverda: klient boshqa tomon yuborsa ham qabul qilinmaydi.
const SIDES = {
  account:  'cash_accounts', worker: 'workers',
  customer: 'customers',     supplier: 'suppliers',
  //  ★ BOSHQA DAROMAD — faqat «qayerdan» bo'ladi (izoh: sql/cash.sql)
  income:   'income_items',
};

async function assertSide(client, kind, id, req) {
  if (kind === 'expense') return;
  const tbl = SIDES[kind];
  if (!tbl) throw new Error('Noto\'g\'ri tomon: ' + kind);
  const { rowCount } = await client.query(
    `SELECT 1 FROM ${tbl} WHERE id = $1`, [id]);
  if (!rowCount) throw new Error('Tomon topilmadi');
  //  Mijoz menejerning yo'nalishida bo'lishi kerak — savdo chegarasi
  //  bu yerda ham ishlaydi.
  if (kind === 'customer') {
    const chans = channelsOf(req);
    if (chans) {
      const ok = await client.query(
        `SELECT 1 FROM customers WHERE id = $1 AND channel = ANY($2)`, [id, chans]);
      if (!ok.rowCount) throw new Error('Bu mijoz sizning yo\'nalishingizda emas');
    }
    //  Tekshiruv SERVERDA: ro'yxatni chetlab, id ni qo'lda yuborsa ham
    //  boshqa menejerning mijoziga to'lov yozilmaydi.
    const own = mijozOwn(req);
    if (own) {
      const ok = await client.query(
        `SELECT 1 FROM customers WHERE id = $1 AND $2 IN (manager_id, manager2_id)`,
        [id, own]);
      if (!ok.rowCount) throw new Error('Bu mijoz boshqa menejerniki');
    }
  }
}

//  ★ XODIMGA SHU OY UCHUN QANCHA BERILGAN (zavod qarori, 2026-11).
//  Kassir Bahromga noyabr avansini berayotib, u shu oy uchun allaqachon
//  nima olganini ko'rishi kerak: aks holda ikki kassir bir odamga
//  ikki marta avans berib yuborardi. Shart ish haqi sahifasidagi
//  «to'landi» bilan AYNAN bir xil (`staff_id`, `ok`, foyda-zarar oyi,
//  bo'lmasa to'lov kuni) — ikki joyda ikki xil raqam chiqmasin.
//  Hisoblangani ham (`payroll_accruals` + ishbay) yoziladi: «qoldi»
//  degan savolning javobi shu.
//
//  Doira: kassir, buxgalter va ish haqi huquqi bor odam — hamma
//  xodimni; qolgan (`cash.entry`, tsex boshlig'i) — faqat o'z
//  tsexining xodimini (ish haqi sahifasidagi `payroll.shop` bilan bir
//  xil chegara). Server CHEGARA, ekran emas.
router.get('/staff-paid', need(...ANY), wrap(async (req, res) => {
  const wid = Number(req.query.worker_id) || 0;
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month || ''))
    ? req.query.month + '-01' : null;
  if (!wid || !m) return res.status(400).json({ error: 'Xodim va oy kerak' });
  if (!can(req, 'cash.manage', 'cash.view', 'payroll.view', 'payroll.manage')) {
    const sh = req.user.scope_shop_ids || [];
    const ok = sh.length && (await db.query(
      `SELECT 1 FROM workers w LEFT JOIN sections sc ON sc.id = w.section_id
        WHERE w.id = $1 AND COALESCE(w.shop_id, sc.shop_id) = ANY($2)`, [wid, sh])).rowCount;
    if (!ok) return res.status(403).json({ error: 'Bu xodim sizning tsexingizda emas' });
  }
  const [paid, acc, bal] = await Promise.all([
    db.query(`SELECT o.id, o.doc_no, o.op_date, o.currency, o.amount, i.name AS item
                FROM cash_ops o
                LEFT JOIN expense_items i ON i.id = o.expense_item_id
               WHERE o.status = 'ok' AND o.staff_id = $1
                 AND COALESCE(o.pl_month, date_trunc('month', o.op_date)::date) = $2
               ORDER BY o.op_date, o.id`, [wid, m]),
    db.query(`SELECT currency, SUM(amount)::numeric(18,2) AS amount FROM (
                SELECT currency, amount FROM payroll_accruals
                 WHERE worker_id = $1 AND month = $2
                UNION ALL
                SELECT 'USD', amount FROM piece_work
                 WHERE worker_id = $1 AND date_trunc('month', work_date)::date = $2) x
               GROUP BY currency`, [wid, m]),
    //  ★ UMUMIY HISOB — ish haqi sahifasidagi «oxiriga» bilan AYNAN bir
    //  xil va o'sha funksiyadan (erp/ish-haqi-usd.js): so'mdagi to'lov
    //  so'mdagi qarzni yopadi, qolgani to'lov kursida dollardan.
    //  Musbat — korxona xodimga qarzdor, manfiy — xodim korxonaga.
    db.query(`SELECT $1::int AS worker_id, 'open' AS kind, 'UZS' AS currency,
                     pay_open_uzs AS amount, NULL::numeric AS amount_usd,
                     '0000-01-01' AS month, 0 AS id FROM workers WHERE id = $1
              UNION ALL
              SELECT $1, 'open', 'USD', pay_open_usd, NULL, '0000-01-01', 0 FROM workers WHERE id = $1
              UNION ALL
              SELECT worker_id, 'acc', currency, amount, NULL, month::text, id FROM payroll_accruals
               WHERE worker_id = $1 AND month <= $2
              UNION ALL
              SELECT worker_id, 'acc', 'USD', amount, amount,
                     date_trunc('month', work_date)::date::text, id FROM piece_work
               WHERE worker_id = $1 AND date_trunc('month', work_date)::date <= $2
              UNION ALL
              SELECT staff_id, 'pay', currency, amount, amount_usd,
                     COALESCE(pl_month, date_trunc('month', op_date)::date)::text, id FROM cash_ops
               WHERE status = 'ok' AND staff_id = $1
                 AND COALESCE(pl_month, date_trunc('month', op_date)::date) <= $2`, [wid, m]),
  ]);
  const jam = (rows) => {
    const o = { UZS: 0, USD: 0 };
    for (const r of rows) o[r.currency] = Math.round((o[r.currency] + Number(r.amount)) * 100) / 100;
    return o;
  };
  res.json({ month: m.slice(0, 7), paid: jam(paid.rows), accrued: jam(acc.rows),
             balance: (() => {
               const h = hisobla(bal.rows, null).get(wid);
               return h ? { UZS: h.close_uzs, USD: h.close_usd } : { UZS: 0, USD: 0 };
             })(), ops: paid.rows });
}));

router.post('/ops', need('cash.entry', 'cash.manage', 'cash.bank'), wrap(async (req, res) => {
  const b = req.body || {};
  const boss = isBoss(req);
  //  ★ KASSIRSIZ XODIMNING IKKITA YO'LI BOR, boshqa hech nima:
  //
  //    1. savdo menejeri mijozdan pul oladi   mijoz → O'ZI
  //    2. podotchyot olgan xodim sarfini yozadi  O'ZI → harajat
  //
  //  Ikkalasida ham bir tomon MAJBURAN o'zi: boshqa xodimning qo'liga
  //  ham, kassaga ham yozib qo'yib bo'lmaydi. Klient boshqasini
  //  yuborsa e'tiborga olinmaydi — tekshiruv shu yerda.
  //  Sarf ikki xil bo'ladi va ikkalasi ham pulni xodimning qo'lidan
  //  chiqaradi: to'g'ridan-to'g'ri harajat va TA'MINOTCHIGA to'lov —
  //  ombor mudiri bozorda naqd to'laydi va o'sha odamning qarzi
  //  kamayishi kerak. Modda ikkalasida ham yoziladi, ya'ni harajat
  //  foyda-zarardan yo'qolmaydi.
  const sarf = !boss && (b.to_kind === 'expense' || b.to_kind === 'supplier');
  //  ★ UCHINCHI YO'L: QO'LIDAGI PULNI KASSAGA TOPSHIRISH.
  //
  //  Ilgari bu yozuvni faqat KASSIR yozardi va xodim pulni berib,
  //  uning ekrani ochilishini kutib turardi: topshirganini hech
  //  qayerda ko'rsatolmasdi. Endi «topshirdim» ni o'zi bosadi, lekin
  //  pul SHU ZAHOTI kassaga tushmaydi — operatsiya `pending` bo'lib
  //  turadi va kassir KO'RIB, SANAB olgandan keyin qabul qiladi
  //  (izoh: sql/cash.sql).
  //
  //  Qaysi kassaga ekanini SERVER hal qiladi — asosiy kassa: naqd pul
  //  o'sha yerga tushadi va xodimga kassalar ro'yxati ochilmaydi.
  const topshir = !boss && b.to_kind === 'account';
  const asosiy = topshir ? (await db.query(
    `SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).rows[0] : null;
  const from_kind = boss ? b.from_kind : ((sarf || topshir) ? 'worker' : 'customer');
  const to_kind   = boss ? b.to_kind
                         : (sarf ? b.to_kind : (topshir ? 'account' : 'worker'));
  const from_id   = boss ? (Number(b.from_id) || null)
                         : ((sarf || topshir) ? req.user.id
                                              : (Number(b.from_id) || null));
  const to_id     = boss ? (b.to_id == null ? null : Number(b.to_id))
                         : (sarf ? (b.to_kind === 'supplier'
                                    ? Number(b.to_id) || null : null)
                         : (topshir ? (asosiy ? asosiy.id : null)
                                    : req.user.id));
  //  Ikkinchi bosqichni kutayotgan yozuv: qoldiqqa qo'shilmaydi.
  const status = topshir ? 'pending' : 'ok';

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    if (!SIDES[from_kind]) throw new Error('«Qayerdan» tanlanmagan');
    if (to_kind !== 'expense' && !SIDES[to_kind]) throw new Error('«Qayerga» tanlanmagan');
    if (!from_id) throw new Error('«Qayerdan» tanlanmagan');
    if (to_kind !== 'expense' && !to_id) throw new Error('«Qayerga» tanlanmagan');
    if (from_kind === to_kind && from_id === to_id)
      throw new Error('Bir joyning o\'ziga ko\'chirib bo\'lmaydi');
    //  ★ QO'LDAN QO'LGA PUL O'TMAYDI (zavod qarori). Pul kassa orqali
    //  yuradi: xodim avval kassirga topshiradi, kassir ikkinchisiga
    //  beradi — shunda har ikkala harakatning hujjati bo'ladi va
    //  qoldiq kimning qo'lida turganini aniq aytadi.
    //
    //  Tekshiruv SERVERDA: «Harajat yozish» oynasida bu yo'l umuman
    //  ko'rsatilmaydi, lekin tugmani yashirish himoya emas.
    if (from_kind === 'worker' && to_kind === 'worker')
      throw new Error('Qo\'ldan qo\'lga pul o\'tmaydi — avval kassaga topshiriladi');
    if (bankchi(req) && !bankYozuvi({ from_kind, from_id, to_kind, to_id },
                                    await bankDoira(client)))
      throw new Error(BANK_XATO);
    const kx = await kartaXato(client, { from_kind, from_id, to_kind, to_id });
    if (kx) throw new Error(kx);

    const currency = b.currency === 'USD' ? 'USD' : 'UZS';
    const amount = Number(b.amount);
    if (!(amount > 0)) throw new Error('Summa kiritilmagan');
    //  Kurs har operatsiyada: pulni kiritayotgan odam o'sha to'lovning
    //  kursini yozadi va u operatsiya bilan birga qotib qoladi.
    let rate = currency === 'USD' ? null : Number(b.rate);

    //  ★ KASSALAR ARO VALYUTA ALMASHISH (zavod qarori, 2026-10). Bankdan
    //  so'm chiqadi, kassaga dollar kiradi: qabul qilingan valyuta va
    //  summa alohida keladi va KURS ikkalasidan O'ZI chiqadi — kassir
    //  ikki raqamni yozadi, uchinchisini emas («kursda tiyin bor,
    //  summada yo'q» bilan bir xil sabab). Faqat kassa → kassa.
    let to_currency = null, to_amount = null;
    const tc = b.to_currency === 'USD' ? 'USD' : b.to_currency === 'UZS' ? 'UZS' : null;
    if (tc && tc !== currency) {
      if (from_kind !== 'account' || to_kind !== 'account')
        throw new Error('Valyuta faqat kassalar aro ko\'chirishda almashadi');
      to_amount = Number(b.to_amount);
      if (!(to_amount > 0)) throw new Error('Qabul qilingan summa kiritilmagan');
      to_currency = tc;
      rate = currency === 'UZS'
        ? Math.round(amount / to_amount * 10000) / 10000
        : Math.round(to_amount / amount * 10000) / 10000;
    }
    if (currency === 'UZS' && !(rate > 0)) throw new Error('Kurs kiritilmagan');

    //  ★ HARAJAT QAYSI OYNING FOYDA-ZARARIDA. To'lov bugun ketadi,
    //  harajat esa boshqa oyniki bo'lishi mumkin — shuning uchun
    //  so'raladi va bo'sh qoldirilmaydi.
    let pl_month = null, item_id = null;
    //  ★ TA'MINOTCHIGA TO'LOVDA HAM MODDA. Pul ta'minotchining qarzidan
    //  ayriladi (tomon — `supplier`), lekin foyda-zararda o'z moddasida
    //  turishi kerak. Shuning uchun ikkalasi birga yoziladi.
    if (to_kind === 'supplier' && b.expense_item_id) {
      item_id = Number(b.expense_item_id) || null;
      const m = String(b.pl_month || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('Foyda-zarar oyi tanlanmagan');
      pl_month = m + '-01';
    }
    if (to_kind === 'expense') {
      item_id = Number(b.expense_item_id) || null;
      if (!item_id) throw new Error('Harajat moddasi tanlanmagan');
      const m = String(b.pl_month || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m))
        throw new Error('Foyda-zarar oyi tanlanmagan');
      pl_month = m + '-01';
    }

    //  ★ BOSHQA DAROMAD (izoh: sql/cash.sql, `income_items`). Faqat
    //  KASSIR yozadi va pul faqat KASSAGA tushadi: moddadan xodimning
    //  qo'liga yoki mijozga pul «kelmaydi». Oy so'raladi — svet puli
    //  yil oxirida to'lansa ham, qaysi oyning foydasiga ekanini kassir
    //  hal qiladi. Mijozdan kelgan pul emas, ya'ni savdo KPI si va
    //  menejerning tushumi uni sanamaydi (`from_kind = 'customer'`).
    if (to_kind === 'income') throw new Error('Daromad moddasiga pul chiqmaydi');
    if (from_kind === 'income') {
      if (!boss) throw new Error('Boshqa daromadni faqat kassir yozadi');
      if (to_kind !== 'account') throw new Error('Boshqa daromad faqat kassaga tushadi');
      const ii = (await client.query(
        `SELECT 1 FROM income_items WHERE id = $1 AND active`, [from_id])).rows[0];
      if (!ii) throw new Error('Daromad moddasi topilmadi');
      const m = String(b.pl_month || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('Foyda-zarar oyi tanlanmagan');
      pl_month = m + '-01';
      item_id = null;
    }

    //  ★ OYLIK KIMNIKI EKANI SO'RALADI (zavod qarori, 2026-09).
    //  Belgi MODDADA (`needs_worker`, izoh: sql/cash.sql), ya'ni
    //  qoida bazada turadi va kodga ism yozilmaydi (4-qoida).
    //
    //  Xodim TOMON BO'LMAYDI: pul korxonadan chiqib ketadi, ya'ni
    //  tomoni — harajat moddasi. `to_kind = 'worker'` yozilsa oylik
    //  «qo'lidagi pul» bo'lib qolar va odam maoshini olgani uchun
    //  korxonaga qarzdor bo'lib turardi.
    let staff_id = null;
    if (item_id) {
      const it = (await client.query(
        `SELECT needs_worker FROM expense_items WHERE id = $1`, [item_id])).rows[0];
      if (it && it.needs_worker) {
        staff_id = Number(b.staff_id) || null;
        if (!staff_id) throw new Error('Xodim tanlanmagan');
        //  Ro'yxatni chetlab, id ni qo'lda yuborish ham qabul
        //  qilinmaydi: o'chirilgan xodimga oylik yozib bo'lmaydi.
        const w = (await client.query(
          `SELECT 1 FROM workers WHERE id = $1 AND active`, [staff_id])).rows[0];
        if (!w) throw new Error('Bunday xodim yo\'q');
      }
    }

    //  ★ XODIM O'Z QO'LIDAGI PULDAN SARFLAYDI. Ikkita shart:
    //  qo'liga pul beriladigan xodim bo'lsin va modda unga ruxsat
    //  etilgan guruhdan bo'lsin (izoh: sql/cash.sql). Cheklov
    //  belgilanmagan bo'lsa — hamma guruh.
    if (sarf) {
      //  Ta'minotchiga to'lovda ham modda majburiy: xodim qaysi
      //  harajat guruhiga sarflay olishi shundan tekshiriladi va
      //  moddasiz to'lov foyda-zarardan yo'qolib ketardi.
      if (!item_id) throw new Error('Harajat moddasi tanlanmagan');
      //  ★ QO'LIDA PUL BOR ODAM UNI HAR DOIM HISOBDAN CHIQARA OLADI.
      //
      //  Belgi («Qo'liga pul beriladi») KELAJAK haqida: kassadan bu
      //  odamga pul berish mumkinmi. Qo'lida ALLAQACHON turgan pulga
      //  esa u tegishli emas — pul boshlang'ich qoldiqdan, mijozdan
      //  yoki belgi keyin olib tashlanganidan kelib qolgan bo'lishi
      //  mumkin.
      //
      //  Ilgari faqat belgi qaralardi va o'sha pul TIQILIB qolardi:
      //  xodim sarfini yoza olmasdi, kassir esa uni faqat
      //  «Boshlang'ich qoldiq» bilan TUZATIB qo'yishi mumkin edi —
      //  ya'ni haqiqiy harajat foyda-zarardan yashirinib ketardi.
      const w = (await client.query(
        `SELECT w.can_hold_cash,
                COALESCE(c.uzs, 0) <> 0 OR COALESCE(c.usd, 0) <> 0 AS puli
           FROM workers w
           LEFT JOIN v_worker_cash c ON c.id = w.id
          WHERE w.id = $1 AND w.active`, [req.user.id])).rows[0];
      if (!w || !(w.can_hold_cash || w.puli))
        throw new Error('Qo\'lingizda korxona puli yo\'q — harajat yozib bo\'lmaydi');
      //  ★ TSEXI BOR XODIMGA O'Z TSEXINING MODDASI (zavod qarori,
      //  2026-09). Guruh cheklovi «Erbo'l faqat oylik yozadi» deb
      //  aytadi, lekin QAYSI oylik ekanini aytmasdi: lak tsexining
      //  boshlig'i ro'yxatda korpus, stul va qadoqlash oyliklarini
      //  ham ko'rardi va adashib boshqa tsexning qatoriga yozib
      //  qo'yishi mumkin edi — foyda-zararda esa uni ajratib
      //  bo'lmasdi.
      //
      //  Qoida GURUH ichida ishlaydi: o'sha guruhda xodimning
      //  tsexiga bog'langan modda BO'LSA, undan faqat o'shanisi
      //  qoladi. Bog'langani yo'q bo'lsa guruh butunligicha
      //  turaveradi — «Ta'minot» va «Kommunal» moddalari tsexga
      //  bog'lanmagan va ombor mudiri ularni eskicha yozaveradi.
      //
      //  Doirasi yo'q xodimda (ombor mudiri, ta'minotchi) hech narsa
      //  qisqarmaydi. Kassir boshqa xodimning sahifasidan yozganda
      //  ham — bu blok faqat XODIMNING O'ZI yozganida ishlaydi.
      const doira = scopeOf(req);
      const ok = (await client.query(
        `SELECT 1 FROM expense_items i
          WHERE i.id = $1
            AND (NOT EXISTS (SELECT 1 FROM worker_expense_groups g
                              WHERE g.worker_id = $2)
                 OR EXISTS (SELECT 1 FROM worker_expense_groups g
                             WHERE g.worker_id = $2 AND g.group_code = i.group_code))
            AND ($3::int[] IS NULL
                 OR i.shop_id = ANY($3)
                 OR NOT EXISTS (SELECT 1 FROM expense_items x
                                 WHERE x.active AND x.group_code = i.group_code
                                   AND x.shop_id = ANY($3)))`,
        [item_id, req.user.id, doira])).rowCount;
      if (!ok) throw new Error('Bu harajat moddasi sizga ochilmagan');
    }

    //  ★ INKASSATORNING QO'LIDAGI PUL SARFLANMAYDI (zavod qarori,
    //  2026-09; `workers.can_spend_cash`). Podotchyot olgan xodimning
    //  qo'lidagi pul harajatga aylanadi — ombor mudiri bozorga boradi
    //  va sarfini o'zi yozadi. Inkassator esa mijozdan pul YIG'ADI va
    //  uning bitta yo'li bor: kassaga topshiriladi. Sarflash u yerda
    //  harajat emas, pulning yo'qolishi bo'lardi.
    //
    //  Tekshiruv SHU YERDA, `sarf` blokida emas: pul o'sha qo'ldan
    //  kassir yozganda ham chiqadi (`/kassa.html?a=w12`), ya'ni ikki
    //  yo'l ham bitta qoidadan o'tishi kerak.
    if (from_kind === 'worker' && (to_kind === 'expense' || to_kind === 'supplier')) {
      const s = (await client.query(
        `SELECT name, (can_spend_cash AND NOT cash_all_customers) AS can_spend_cash
           FROM workers WHERE id = $1`, [from_id])).rows[0];
      if (s && s.can_spend_cash === false)
        throw new Error(from_id === req.user.id
          ? 'Qo\'lingizdagi pul faqat kassaga topshiriladi — harajat yozilmaydi'
          : `${s.name}: qo'lidagi pul faqat kassaga topshiriladi`);
    }

    await assertSide(client, from_kind, from_id, req);
    if (to_kind !== 'expense') await assertSide(client, to_kind, to_id, req);

    //  ★ PUL HAMMA XODIMGA BERILMAYDI. Kassadan xodimning qo'liga pul
    //  faqat belgisi qo'yilganlarga chiqadi (izoh: sql/cash.sql).
    //  Tekshiruv SERVERDA: tugmani yashirish himoya emas.
    //
    //  Faqat KASSADAN chiqqani tekshiriladi — menejer mijozdan olgan
    //  pul ham «xodimga» tushadi, lekin u berilgan pul emas, o'zi
    //  yig'ib olgani: unga belgi shart emas.
    if (to_kind === 'worker' && from_kind === 'account') {
      const ok = await client.query(
        `SELECT 1 FROM workers WHERE id = $1 AND active AND can_hold_cash`, [to_id]);
      if (!ok.rowCount)
        throw new Error('Bu xodimga pul berilmaydi — Xodimlar sahifasidan belgilang');
    }

    //  ★ QOLDIQDAN KO'P PUL CHIQARIB BO'LMAYDI (zavod qarori,
    //  2026-09; kalit `minus_cash`, izoh: sql/core.sql).
    //
    //  Kassa va xodimning qo'li — PUL TURADIGAN joy: undan turganidan
    //  ko'pini chiqarish mumkin emas, chunki javonda o'sha pul yo'q.
    //  Minusga tushgan kassa qoldig'i xato bo'lganini aytadi, lekin
    //  aytish kech bo'ladi: pul allaqachon yozilgan va uni kim,
    //  qayerdan olganini keyin topish kerak bo'lardi.
    //
    //  ★ MIJOZ VA TA'MINOTCHI QARZIGA TEGILMAYDI — ular joy emas,
    //  QARZ hisobi va minus u yerda NORMAL holat: oldindan to'lov
    //  aynan shunday ko'rinadi (izoh: CLAUDE.md, «boshlang'ich qarz
    //  ISHORALI»). Harajat moddasining ham qoldig'i yo'q.
    //
    //  ★ VALYUTA ALOHIDA sanaladi: kassada dollar ham, so'm ham
    //  yuradi va ular ikki xil pul — biri ikkinchisining
    //  aylantirilgani emas (izoh: sql/cash.sql). Dollari bor kassadan
    //  so'm chiqarib bo'lmaydi.
    //
    //  ★ TOPSHIRISHGA QO'YILGAN PUL HAM BAND. `pending` yozuv hech
    //  qaysi qoldiqda turmaydi (`v_cash_flow` faqat `ok` ni o'qiydi)
    //  — ya'ni faqat qoldiqqa qaralsa xodim bitta pulni ikki marta
    //  topshira olardi: birinchisi kassirni kutib turganda,
    //  ikkinchisi yozilaverardi.
    if ((from_kind === 'account' || from_kind === 'worker')
        && await kalit('minus_cash', client)) {
      const manba = from_kind === 'account' ? 'v_cash_balance' : 'v_worker_cash';
      const bor = (await client.query(
        `SELECT name, COALESCE(CASE WHEN $2 = 'UZS' THEN uzs ELSE usd END, 0) AS qoldiq
           FROM ${manba} WHERE id = $1`, [from_id, currency])).rows[0];
      const band = Number((await client.query(
        `SELECT COALESCE(SUM(amount), 0) AS n FROM cash_ops
          WHERE status = 'pending' AND from_kind = $1 AND from_id = $2
            AND currency = $3`, [from_kind, from_id, currency])).rows[0].n);
      const ochiq = Number(bor?.qoldiq || 0) - band;
      if (Number(amount) > ochiq) {
        const belgi = currency === 'UZS' ? 'so\'m' : '$';
        throw new Error(
          `${bor?.name || 'Qoldiq'}: ${notify.pul(ochiq)} ${belgi} bor, `
          + `${notify.pul(amount)} ${belgi} chiqarilmoqda`
          + (band ? `\n${notify.pul(band)} ${belgi} topshirishga qo'yilgan` : ''));
      }
    }

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('cash_doc_no'))`);
    const doc_no = await nextDocNo(client);
    const { rows } = await client.query(
      `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind, to_id,
                             currency, amount, rate, pl_month, expense_item_id,
                             order_id, note, created_by, status, staff_id,
                             to_currency, to_amount)
       VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3, $4, $5, $6,
               $7, $8, $9, $10::date, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING id, doc_no, amount_usd, status`,
      [doc_no, b.op_date || null, from_kind, from_id, to_kind, to_id,
       currency, amount, rate, pl_month, item_id,
       b.order_id || null, (b.note || '').trim() || null, req.user.id, status,
       staff_id, to_currency, to_amount]);

    //  ★ TOPSHIRILGAN PUL KASSIRGA AYTILADI (zavod qarori, 2026-09).
    //  `pending` yozuv hech qaysi qoldiqda turmaydi: pul xodimning
    //  qo'lida, kassada esa hali yo'q. Kassir kassa sahifasini ochib
    //  ko'rmasa, pul kechgacha o'sha qo'lda qolib ketardi.
    if (status === 'pending')
      await notify.queue({
        permission_code: 'cash.manage', module: 'cash', kind: 'cash_pending',
        title: 'Pul topshirildi — qabul qilinmagan',
        body: `${doc_no} · ${amount} ${currency}`
              + `\n\nKim topshirdi: ${req.user.name}`,
      }, client);

    await audit(req, { module: 'cash', action: 'create', entity: 'cash_op',
                       entity_id: rows[0].id,
                       payload: { doc_no, from_kind, from_id, to_kind, to_id,
                                  currency, amount, rate,
                                  to_currency, to_amount } }, client);
    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

// ────────────────────────────────────────────────────────── BEKOR QILISH
//
//  Operatsiya O'CHMAYDI — bekor qilinadi va tarixda qoladi. Qoldiqdan
//  chiqib ketadi, lekin «kim, qachon, nechani yozgan edi» ko'rinib
//  turadi: pulda o'chirilgan qator eng yomon narsa.
router.patch('/ops/:id', need(...ANY), wrap(async (req, res) => {
  //  Kassir HAR QANDAY yozuvni bekor qiladi. Kassirsiz xodim esa faqat
  //  O'ZI yozgan va HALI QABUL QILINMAGAN topshirishni: uni hech kim
  //  sanab olmagan, ya'ni bekor qilish hech kimning hisobiga tegmaydi.
  //  Qabul qilingandan keyin esa bu kassirning ishi — konver so'rovi
  //  bilan bir xil idiom.
  if (!isBoss(req)) {
    //  Kassirsiz xodimga FAQAT o'zining kutib turgan topshirishi:
    //  qolgan hamma narsa unga yopiq va javob ham shunday bo'lishi
    //  kerak — «topilmadi» degan javob «huquqim yo'q» degani emas.
    const o = (await db.query(
      `SELECT o.status, o.created_by,
              (o.to_id = $2 AND ${OZ_OCHIQ('o')}) AS ochiq
         FROM cash_ops o WHERE o.id = $1`,
      [req.params.id, req.user.id])).rows[0];
    //  O'zining kutib turgan topshirishi YOKI kassirga hali
    //  topshirilmagan mijoz puli (`OZ_OCHIQ`) — ikkalasini ham hech
    //  kim sanab olmagan.
    if (!o || o.created_by !== req.user.id
        || !(o.status === 'pending' || o.ochiq))
      return res.status(403).json({ error: 'Ruxsat yo\'q' });
  }
  if (bankchi(req)) {
    const o = (await db.query(`SELECT * FROM cash_ops WHERE id = $1`,
                              [req.params.id])).rows[0];
    if (!o || !bankYozuvi(o, await bankDoira())) return res.status(403).json({ error: BANK_XATO });
  }
  const { rows } = await db.query(
    `UPDATE cash_ops SET status = 'cancelled'
      WHERE id = $1 AND status IN ('ok', 'pending') RETURNING doc_no`,
    [req.params.id]);
  if (!rows[0]) return res.status(400).json({ error: 'Operatsiya topilmadi yoki allaqachon bekor' });
  await audit(req, { module: 'cash', action: 'cancel', entity: 'cash_op',
                     entity_id: Number(req.params.id),
                     payload: { doc_no: rows[0].doc_no } });
  res.json({ ok: true });
}));

// ──────────────────────── MIJOZ PULINI MENEJER O'ZI TUZATADI
//
//  Shart — `OZ_OCHIQ` (yuqorida). Tuzatiladigani: mijoz, summa,
//  valyuta, kurs, sana, izoh. Tomonning ikkinchisi baribir O'ZI. Mijoz
//  doirasi yozishdagi bilan bitta (`assertSide`). Audit `fix`
//  (`edi`/`boldi`) — «kim yozilgan pulga tegdi» degan savol uchun.
router.patch('/ops/:id/own', need(...ANY), wrap(async (req, res) => {
  const b = req.body || {};
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const o = (await client.query(
      `SELECT o.*, (o.to_id = $2 AND o.created_by = $2 AND ${OZ_OCHIQ('o')}) AS ochiq
         FROM cash_ops o WHERE o.id = $1 FOR UPDATE`,
      [req.params.id, req.user.id])).rows[0];
    if (!o) throw new Error('Operatsiya topilmadi');
    if (!o.ochiq)
      throw new Error(o.status === 'ok' && o.from_kind === 'customer'
          && o.to_id === req.user.id
        ? 'Pul kassirga topshirilgan — tuzatishni kassir qiladi'
        : 'Ruxsat yo\'q');

    const from_id = Number(b.from_id) || o.from_id;
    await assertSide(client, 'customer', from_id, req);
    const currency = b.currency === 'USD' ? 'USD' : 'UZS';
    const amount = Number(b.amount);
    if (!(amount > 0)) throw new Error('Summa kiritilmagan');
    const rate = currency === 'USD' ? null : Number(b.rate);
    if (currency === 'UZS' && !(rate > 0)) throw new Error('Kurs kiritilmagan');
    const sana = String(b.op_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sana)) throw new Error('Sana kiritilmagan');

    const { rows } = await client.query(
      `UPDATE cash_ops SET from_id = $2, amount = $3, currency = $4, rate = $5,
              op_date = $6, note = $7
        WHERE id = $1 RETURNING doc_no, amount_usd`,
      [o.id, from_id, amount, currency, rate, sana, (b.note || '').trim() || null]);

    //  Summa kamaysa qo'lidagi pul minusga tushmasin (kutib turgan
    //  topshirish ham band) — yaratishdagi `minus_cash` bilan bir xil.
    if (await kalit('minus_cash', client)) {
      const q = (await client.query(
        `SELECT COALESCE(c.uzs, 0) - COALESCE((SELECT SUM(amount) FROM cash_ops
                  WHERE status = 'pending' AND from_kind = 'worker'
                    AND from_id = $1 AND currency = 'UZS'), 0) AS uzs,
                COALESCE(c.usd, 0) - COALESCE((SELECT SUM(amount) FROM cash_ops
                  WHERE status = 'pending' AND from_kind = 'worker'
                    AND from_id = $1 AND currency = 'USD'), 0) AS usd
           FROM (SELECT $1::int AS id) x
           LEFT JOIN v_worker_cash c ON c.id = x.id`, [req.user.id])).rows[0];
      if (Number(q.uzs) < -0.005 || Number(q.usd) < -0.005)
        throw new Error('Qo\'lingizdagi pul minusga tushadi — bu pul allaqachon sarflangan');
    }

    await audit(req, { module: 'cash', action: 'fix', entity: 'cash_op',
                       entity_id: o.id,
                       payload: { doc_no: rows[0].doc_no,
                                  edi: { from_id: o.from_id, amount: o.amount,
                                         currency: o.currency, rate: o.rate,
                                         op_date: o.op_date, note: o.note },
                                  boldi: { from_id, amount, currency, rate,
                                           op_date: sana, note: b.note || null } } },
                client);
    await client.query('COMMIT');
    res.json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

// ─────────────────────────────────── YOZILGANINI TUZATISH
//
//  ★ CHEGARA PULNING O'ZIDAN CHIQADI, QULAYLIKDAN EMAS (zavod qarori,
//  2026-10). Operatsiya yozilgach unda ikki xil narsa turadi va ular
//  bir xil emas:
//
//    PUL        qancha, qaysi valyutada, qaysi kursda va KIMDAN KIMGA
//    QAYERGA    qaysi kun, qaysi harajat moddasi, qaysi foyda-zarar
//               oyi, kimning oyligi va izoh
//
//  Birinchisi — haqiqatda bo'lib o'tgan harakat: pul o'shancha va
//  o'sha odamga ketgan. Uni ekrandan qayta yozish TARIXNI jimgina
//  almashtirardi — mijozning yoki ta'minotchining qarzi o'zgarib
//  turar, kassa qoldig'i esa sababini aytmasdi. Xato bo'lsa yo'l
//  eskicha: operatsiya BEKOR qilinadi va qaytadan yoziladi, ikkala
//  hujjat ham tarixda qoladi.
//
//  Ikkinchisi — SARALASH xatosi: pul to'g'ri ketgan, lekin
//  foyda-zararda boshqa qatorga tushgan. Uni bekor qilib qayta
//  yozish hujjat raqamini bekorga yoqardi va kassa lentasida bitta
//  to'lov ikkita qator bo'lib turardi. Shuning uchun u JOYIDA
//  tuzatiladi.
//
//  Huquqi `cash.manage` — kassir va BUXGALTER: moddani to'g'rilash
//  aynan ularning ishi. Pulning o'ziga baribir tegilmaydi, shuning
//  uchun alohida huquq yozilmadi (`sales.fix` dan farqi shunda: u
//  yerda summa O'ZGARADI va mijozning qarziga tegadi).
//
//  Audit jurnalida yozuv `fix` deb turadi, `update` emas — «kim
//  yozilgan hujjatga tegdi» degan savol alohida javob talab qiladi
//  (chiqib ketgan buyurtmani tuzatish bilan bir xil idiom).
router.patch('/ops/:id/fix', need(...MANAGE, 'cash.bank'), wrap(async (req, res) => {
  const b = req.body || {};
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const o = (await client.query(
      `SELECT * FROM cash_ops WHERE id = $1 FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!o) throw new Error('Operatsiya topilmadi');
    if (bankchi(req) && !bankYozuvi(o, await bankDoira(client))) throw new Error(BANK_XATO);
    //  Bekor qilingani hisobdan chiqqan — uni tuzatish hech narsani
    //  o'zgartirmasdi; kutib turgani esa hali qabul qilinmagan va
    //  uning yo'li boshqa: rad etiladi, xodim qaytadan yozadi.
    if (o.status !== 'ok')
      throw new Error(o.status === 'pending'
        ? 'Kutib turgan topshirish tuzatilmaydi — rad eting, xodim qaytadan yozadi'
        : 'Bekor qilingan operatsiya tuzatilmaydi');

    const sana = String(b.op_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sana)) throw new Error('Sana kiritilmagan');

    //  ★ MODDA FAQAT MODDASI BO'LISHI MUMKIN BO'LGAN OPERATSIYADA.
    //  Kassalar aro ko'chirishga yoki xodimga berilgan podotchyotga
    //  modda yozib qo'yish foyda-zararga BO'LMAGAN harajatni
    //  qo'shardi: pul korxonadan chiqmagan, shunchaki joyini
    //  o'zgartirgan (izoh: «Xodim tomon bo'lmaydi», sql/cash.sql).
    const moddali = o.to_kind === 'expense' || o.to_kind === 'supplier';
    let item_id = null, pl_month = null, staff_id = null;
    if (moddali) {
      item_id = Number(b.expense_item_id) || null;
      //  Ta'minotchiga to'lovda modda IXTIYORIY (kassir yozganda ham
      //  shunday), harajatda esa majburiy — uning tomoni moddaning
      //  O'ZI va moddasiz qator qayerga tushishi noma'lum qolardi.
      if (!item_id && o.to_kind === 'expense')
        throw new Error('Harajat moddasi tanlanmagan');
      if (item_id) {
        const m = String(b.pl_month || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('Foyda-zarar oyi tanlanmagan');
        pl_month = m + '-01';
        //  Xodim moddaning belgisidan so'raladi (`needs_worker`), ya'ni
        //  qoida bazada turadi — yaratishdagi bilan bitta shart.
        const it = (await client.query(
          `SELECT needs_worker FROM expense_items WHERE id = $1`, [item_id])).rows[0];
        if (!it) throw new Error('Bunday harajat moddasi yo\'q');
        if (it.needs_worker) {
          staff_id = Number(b.staff_id) || null;
          if (!staff_id) throw new Error('Xodim tanlanmagan');
          const w = (await client.query(
            `SELECT 1 FROM workers WHERE id = $1 AND active`, [staff_id])).rows[0];
          if (!w) throw new Error('Bunday xodim yo\'q');
        }
        //  Modda almashsa va yangisi xodim so'ramasa, eskisining ismi
        //  katakda turib qolmasin: `staff_id` yuqorida null bo'lib
        //  qoladi va shu holda yoziladi.
      }
    }

    //  ★ SUMMA — FAQAT `cash.fix` DA (administrator). Pulning O'ZI
    //  haqiqatda bo'lib o'tgan harakat va uni ekrandan qayta yozish
    //  mijozning yoki ta'minotchining qarzini hamda kassa qoldig'ini
    //  jimgina o'zgartirardi — shuning uchun oddiy kassirda yo'l
    //  eskicha qoladi: bekor qilinadi va qaytadan yoziladi.
    //  Huquqi yo'q odam summa yuborsa ham e'tiborga olinmaydi:
    //  katakni yashirish himoya emas.
    const pul = can(req, 'cash.fix');
    let amount = o.amount, currency = o.currency, rate = o.rate;
    //  Valyuta almashish hujjati (ikki valyuta) bu yerda tuzatilmaydi:
    //  ikkala summa bir-biriga bog'liq va bittasini o'zgartirish kursni
    //  jimgina o'zgartirardi. Bekor qilinadi va qaytadan yoziladi.
    if (pul && b.amount !== undefined && o.to_currency
        && (Number(b.amount) !== Number(o.amount)
            || (b.currency === 'USD' ? 'USD' : 'UZS') !== o.currency))
      throw new Error('Valyuta almashish hujjati — bekor qilib, qaytadan yozing');
    if (pul && b.amount !== undefined && !o.to_currency) {
      //  Tekshiruv yaratishdagi bilan AYNAN bir xil: ikki joyda
      //  boshqacha yozilsa tuzatilgan qator yangisidan boshqa
      //  qoidaga bo'ysunardi.
      currency = b.currency === 'USD' ? 'USD' : 'UZS';
      amount = Number(b.amount);
      if (!(amount > 0)) throw new Error('Summa kiritilmagan');
      rate = currency === 'USD' ? null : Number(b.rate);
      if (currency === 'UZS' && !(rate > 0)) throw new Error('Kurs kiritilmagan');
    }

    //  ★ MIJOZ ALMASHADI — FAQAT `cash.fix` DA (zavod qarori, 2026-11;
    //  P26-1304). Pul to'g'ri kelgan, mijoz esa adashib tanlangan:
    //  bekor qilib qayta yozish hujjat raqamini yoqardi va menejerning
    //  qo'lidagi pul bir zum minusga tushardi. Faqat MIJOZ → MIJOZ:
    //  kassa, xodim va ta'minotchi tomoni baribir o'zgarmaydi.
    let from_id = o.from_id, to_id = o.to_id;
    const mijozTomon = o.from_kind === 'customer' ? 'from'
                     : o.to_kind === 'customer' ? 'to' : null;
    const yangiMijoz = Number(b.customer_id) || null;
    if (pul && mijozTomon && yangiMijoz
        && yangiMijoz !== Number(mijozTomon === 'from' ? o.from_id : o.to_id)) {
      const c = (await client.query(
        `SELECT 1 FROM customers WHERE id = $1 AND active`, [yangiMijoz])).rows[0];
      if (!c) throw new Error('Bunday mijoz yo\'q');
      if (mijozTomon === 'from') from_id = yangiMijoz; else to_id = yangiMijoz;
    }

    //  `amount_usd` GENERATED — qarz, qoldiq va hisobotlar uni
    //  bazaning O'ZIDAN oladi, ya'ni qayta hisoblanadigan narsa yo'q.
    const { rows } = await client.query(
      `UPDATE cash_ops
          SET op_date = $2, note = $3,
              expense_item_id = $4, pl_month = $5::date, staff_id = $6,
              amount = $7, currency = $8, rate = $9,
              from_id = $10, to_id = $11
        WHERE id = $1 RETURNING doc_no`,
      [o.id, sana, (b.note || '').trim() || null, item_id, pl_month, staff_id,
       amount, currency, rate, from_id, to_id]);

    await audit(req, { module: 'cash', action: 'fix', entity: 'cash_op',
                       entity_id: o.id,
                       payload: { doc_no: rows[0].doc_no,
                                  edi: { op_date: o.op_date, note: o.note,
                                         expense_item_id: o.expense_item_id,
                                         pl_month: o.pl_month,
                                         staff_id: o.staff_id,
                                         amount: o.amount, currency: o.currency,
                                         rate: o.rate,
                                         from_id: o.from_id, to_id: o.to_id },
                                  boldi: { op_date: sana, note: b.note || null,
                                           expense_item_id: item_id,
                                           pl_month, staff_id,
                                           amount, currency, rate,
                                           from_id, to_id } } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

// ──────────────────────────────────────────── TOPSHIRILGAN PULNI QABUL
//
//  ★ KASSIR PULNI KO'RADI, SANAB OLADI, KEYIN QABUL QILADI (zavod
//  qarori, 2026-09). Shu bosishgacha pul xodimning qo'lida turadi va
//  kassa qoldig'iga qo'shilmaydi — ikkala raqam ham to'g'ri.
//
//  Sanagani ekrandagi summadan boshqa chiqsa QABUL QILINMAYDI: hujjat
//  rad etiladi (`PATCH /ops/:id`) va xodim to'g'ri summa bilan qaytadan
//  yozadi. Raqamni kassirning o'zi tuzatishi ikkinchi haqiqat yaratardi:
//  xodim 500 topshirdim deb, kassa 450 qabul qildim deb turardi va
//  farqning hujjati hech qayerda bo'lmasdi.
router.post('/ops/:id/accept', need(...MANAGE), wrap(async (req, res) => {
  const { rows } = await db.query(
    `UPDATE cash_ops SET status = 'ok'
      WHERE id = $1 AND status = 'pending'
      RETURNING doc_no, amount_usd`, [req.params.id]);
  if (!rows[0])
    return res.status(400).json({ error: 'Topshirish topilmadi yoki allaqachon qabul qilingan' });
  await audit(req, { module: 'cash', action: 'accept', entity: 'cash_op',
                     entity_id: Number(req.params.id),
                     payload: { doc_no: rows[0].doc_no } });
  res.json(rows[0]);
}));

//  Qabul qilinmagan topshirishlar — kassirning navbati. Menejerga
//  O'ZINIKI: u ham topshirgani turganini ko'rib tursin.
router.get('/pending', need(...ANY), wrap(async (req, res) => {
  //  Topshirishni qabul qilish — kassirniki; bankchiga faqat o'ziniki.
  const boss = can(req, 'cash.manage');
  const { rows } = await db.query(
    `SELECT * FROM v_cash_ops
      WHERE status = 'pending'
        AND ($1::boolean OR (from_kind = 'worker' AND from_id = $2))
      ORDER BY op_date, id`, [boss, req.user.id]);
  res.json({ rows, boss });
}));

// ──────────────────────────────────────────────── BOSHLANG'ICH QOLDIQ
//
//  Tizim ishga tushgan kundagi pul. Bir martalik raqam: undan keyingi
//  hamma narsa operatsiyalardan chiqadi. Shusiz kassa birinchi
//  kundanoq minusda turardi — chiqim bor, kirimning boshi yo'q.
router.patch('/accounts/:id', need(...MANAGE), wrap(async (req, res) => {
  const b = req.body || {};
  const uzsOp = Number(b.opening_uzs) || 0;
  const rate = Number(b.opening_rate) || null;
  if (uzsOp && !(rate > 0))
    return res.status(400).json({ error: 'So\'m qoldig\'i uchun kurs kerak' });
  const { rows } = await db.query(
    `UPDATE cash_accounts
        SET opening_uzs = $2, opening_usd = $3, opening_rate = $4,
            opening_on  = $5::date
      WHERE id = $1 RETURNING code, name`,
    [req.params.id, uzsOp, Number(b.opening_usd) || 0, rate, b.opening_on || null]);
  if (!rows[0]) return res.status(404).json({ error: 'Kassa topilmadi' });
  await audit(req, { module: 'cash', action: 'opening', entity: 'cash_account',
                     entity_id: Number(req.params.id),
                     payload: { code: rows[0].code, ...b } });
  res.json({ ok: true });
}));

//  ★ KARTA NOMI. Kartalar «Karta 1», «Karta 2» bo'lib ochildi — haqiqiy
//  nomini (kimniki, oxirgi raqamlari) kassir yoki buxgalter yozadi.
//  Faqat KARTANING nomi: asosiy kassa va bank hisobi nomiga tegilmaydi.
router.patch('/accounts/:id/name', need(...MANAGE, 'cash.bank'), wrap(async (req, res) => {
  const name = String((req.body || {}).name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Nom kiritilmagan' });
  const { rows } = await db.query(
    `UPDATE cash_accounts SET name = $2
      WHERE id = $1 AND parent_id IS NOT NULL RETURNING code`,
    [req.params.id, name]);
  if (!rows[0]) return res.status(404).json({ error: 'Karta topilmadi' });
  await audit(req, { module: 'cash', action: 'rename', entity: 'cash_account',
                     entity_id: Number(req.params.id), payload: { code: rows[0].code, name } });
  res.json({ ok: true });
}));

//  ★ XODIM QO'LIDAGI BOSHLANG'ICH QOLDIQ.
//
//  Kassaniki bilan bitta yo'l, bitta qoida: bir martalik raqam,
//  operatsiya emas. Kassirniki — `cash.manage`: qo'lda qancha pul
//  borligini sanab olgan odam yozadi, xodimning o'zi emas.
router.patch('/workers/:id/opening', need(...MANAGE), wrap(async (req, res) => {
  const b = req.body || {};
  const uzsOp = Number(b.opening_uzs) || 0;
  const rate = Number(b.opening_rate) || null;
  if (uzsOp && !(rate > 0))
    return res.status(400).json({ error: 'So\'m qoldig\'i uchun kurs kerak' });
  const { rows } = await db.query(
    `UPDATE workers
        SET opening_uzs = $2, opening_usd = $3, opening_rate = $4,
            opening_on  = $5::date
      WHERE id = $1 AND active RETURNING name`,
    [req.params.id, uzsOp, Number(b.opening_usd) || 0, rate, b.opening_on || null]);
  if (!rows[0]) return res.status(404).json({ error: 'Xodim topilmadi' });
  await audit(req, { module: 'cash', action: 'opening', entity: 'worker',
                     entity_id: Number(req.params.id),
                     payload: { name: rows[0].name, ...b } });
  res.json({ ok: true });
}));

// ─────────────────────────────────────── HARAJAT: FOYDA-ZARAR KESIMIDA
router.get('/expenses', need(...READ), wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM v_expenses
      WHERE ($1::date IS NULL OR pl_month >= $1)
        AND ($2::date IS NULL OR pl_month <= $2)
      ORDER BY pl_month DESC, group_sort, group_name, item_name`,
    [req.query.from || null, req.query.to || null]);
  res.json({ rows });
}));

// ═══════════════════════════════════════════════ FOYDA-ZARAR HISOBOTI
//
//  Oy bo'yicha tushum va harajat. Oraliq OY bilan beriladi (2026-01),
//  kun bilan emas: hisobot oylik va yarim oyning foydasi degan narsa
//  zavodda yo'q.
//
//  Qatorlar tayyor ko'rinishda emas, XOM holda qaytadi — sahifa ularni
//  oylar bo'yicha yoyadi. Server pivot qilsa har yangi ustun uchun
//  so'rov qayta yozilardi.
const oyQ = (v, def) => {
  const t = String(v || '').slice(0, 7);
  return /^\d{4}-\d{2}$/.test(t) ? t + '-01' : def;
};

// ═══════════════════════════════════════════════ MOLIYA PANELI
//
//  ★ UCHTA SAVOL, UCHTA JAVOB — BITTA EKRANDA. Zavodda pul haqida
//  uch xil savol beriladi va ular bir xil raqamni bermaydi:
//
//    «qancha ishladik»   — foyda-zarar  (v_pl_month)
//    «pul qayerda»       — pul oqimi    (v_cash_month)
//    «qo'limizda nima»   — qoldiq       (v_cash_balance, v_worker_cash)
//
//  Ilgari ular UCH sahifada edi va direktor ularni yonma-yon qo'yib
//  solishtira olmasdi — «foyda bor, pul yo'q» degan holat aynan
//  shunda ko'rinadi.
//
//  Batafsil jadvallar O'Z sahifasida qoladi: panel savolga javob
//  beradi, hisobot esa javobni TEKSHIRISH uchun.
router.get('/dashboard', need(...READ), wrap(async (req, res) => {
  const bugun = new Date();
  const from = oyQ(req.query.from,
    `${bugun.getFullYear() - (bugun.getMonth() < 11 ? 1 : 0)}-` +
    `${String((bugun.getMonth() + 2) % 12 || 12).padStart(2, '0')}-01`);
  const to = oyQ(req.query.to,
    `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, '0')}-01`);

  const [oylar, harajat, kassa, qol, mijoz, taminot] = await Promise.all([
    //  Oy bo'yicha: tushum, harajat va farqi. Bo'sh oy ham qator
    //  bo'ladi — bo'sh ustun javob, yo'q ustun esa savol.
    db.query(
      `WITH oy AS (
         SELECT generate_series($1::date, $2::date, INTERVAL '1 month')::date AS m)
       --  ★ TUSHUM — kassaga MIJOZDAN kelgan pul, to'lov kuni
       --  bo'yicha (zavod qarori, 2026-10). Savdo bilan yonma-yon:
       --  «foyda bor, pul yo'q» degan farq shu ikki ustunda ko'rinadi.
       --  Shart savdo KPI sidagi pul tushumi bilan BITTA
       --  (zavodTushumi, modules/sales.js).
       , pul AS (
         SELECT date_trunc('month', op_date)::date AS m,
                SUM(amount_usd)::numeric AS s
           FROM cash_ops
          WHERE from_kind = 'customer' AND status = 'ok'
            AND to_kind <> 'expense'
            AND op_date >= $1::date
            AND op_date < ($2::date + INTERVAL '1 month')
          GROUP BY 1)
       SELECT to_char(oy.m, 'YYYY-MM') AS mon,
              COALESCE((SELECT s FROM pul WHERE pul.m = oy.m), 0)::numeric
                AS pul,
              COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'income'), 0)::numeric
                AS tushum,
              COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'expense'), 0)::numeric
                AS harajat,
              --  ★ BOSHQA DAROMAD (svet, ijara) foydaga qo'shiladi, savdoga
              --  emas (izoh: sql/cash.sql, income_items). KPI unga tegmaydi.
              (COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'income'), 0)
               + COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'other_income'), 0)
               - COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind IN ('expense', 'cogs')), 0)
              )::numeric AS foyda,
              --  Divident foydadan KEYIN (izoh: sql/cash.sql, is_dividend)
              COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'dividend'), 0)::numeric
                AS divident,
              --  Investitsiya ham foydadan keyin (izoh: sql/cash.sql, is_invest)
              COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'invest'), 0)::numeric
                AS investitsiya,
              --  Tannarx — chiqib ketgan mahsulotning materiali
              COALESCE(SUM(p.amount_usd) FILTER (WHERE p.kind = 'cogs'), 0)::numeric
                AS tannarx
         FROM oy LEFT JOIN v_pl_month p ON p.pl_month = oy.m
        GROUP BY oy.m ORDER BY oy.m`, [from, to]),

    //  Harajat GURUH bo'yicha: «pul qayerga ketdi» degan savolga
    //  modda emas, guruh javob beradi — o'ttizta modda ro'yxatda
    //  o'qilmasdi.
    db.query(
      `SELECT COALESCE(group_name, 'Boshqa') AS name,
              SUM(amount_usd)::numeric AS amount
         FROM v_pl_month
        WHERE pl_month BETWEEN $1::date AND $2::date AND kind = 'expense'
        GROUP BY 1 HAVING SUM(amount_usd) <> 0
        ORDER BY amount DESC LIMIT 8`, [from, to]),

    //  Qoldiq — BUGUNGI holat, oraliqqa bog'liq emas (savdo
    //  panelidagi «zavodda turgani» bilan bir xil qoida).
    db.query(`SELECT name, main_ccy, uzs, usd, total_usd
                FROM v_cash_balance WHERE is_active ORDER BY sort, name`),
    db.query(`SELECT COALESCE(SUM(total_usd), 0)::numeric AS usd
                FROM v_worker_cash`),
    db.query(`SELECT COALESCE(SUM(GREATEST(balance, 0)), 0)::numeric AS usd
                FROM v_customer_sales`),
    db.query(`SELECT COALESCE(SUM(GREATEST(balance, 0)), 0)::numeric AS usd
                FROM v_supplier_debt`),
  ]);

  res.json({
    from: from.slice(0, 7), to: to.slice(0, 7),
    oylar: oylar.rows, harajat: harajat.rows,
    kassa: kassa.rows,
    qolda: qol.rows[0].usd,
    mijoz_qarzi: mijoz.rows[0].usd,
    taminot_qarzi: taminot.rows[0].usd,
  });
}));

//  ★ MAHSULOT BO'YICHA FOYDA (zavod qarori, 2026-11; foyda-zarardagi
//  «Mahsulotlar bo'yicha» kartochkasi). Turkum qatori «qaysi turkumdan
//  qancha» deydi, direktorning keyingi savoli esa «qaysi MAHSULOTDAN» —
//  foydasi past mahsulotni ro'yxatdan chiqarish uchun. Manba v_pl_month
//  bilan AYNAN bir xil: savdo chiqqan konverdan (qaytgani qaytgan oyda
//  ayiriladi), tannarx v_cogs_lines dan; test yig'indini turkum
//  qatorlariga solishtiradi.
router.get('/pl/products', need(...READ), wrap(async (req, res) => {
  const bugun = new Date();
  const from = oyQ(req.query.from, `${bugun.getFullYear()}-01-01`);
  const to   = oyQ(req.query.to,   `${bugun.getFullYear()}-12-01`);
  const { rows } = await db.query(
    `WITH s AS (
       SELECT product_id, SUM(qty) AS qty, SUM(amount) AS savdo FROM (
         SELECT u.product_id, u.qty::numeric AS qty, u.total_amount AS amount,
                date_trunc('month', u.ship_on)::date AS m
           FROM production_units u
          WHERE u.status = 'shipped' AND u.ship_on IS NOT NULL
         UNION ALL
         SELECT u.product_id, -i.qty::numeric, -(i.qty * COALESCE(i.price, 0)),
                date_trunc('month', r.ret_on)::date
           FROM cust_return_items i
           JOIN cust_returns r ON r.id = i.return_id AND r.status = 'accepted'
           JOIN production_units u ON u.id = i.unit_id) x
        WHERE m >= $1 AND m <= $2
        GROUP BY 1),
     --  ★ NARXI TO'PLAM ICHIDAGI MAHSULOT (sofa-pufik; zavod qarori,
     --  2026-12). Uning puli SP narxida, ya'ni savdosi SP qatorida —
     --  tannarxi ham o'sha yerga: aks holda pufik «zarar», SP esa
     --  foydasi oshib ko'rinardi. Qaysi SP — o'sha buyurtmada chiqqan,
     --  narxi to'plamda bo'lmagan eng qimmat qator. Buyurtmasiz chiqqan
     --  pufik o'z qatorida qoladi: bu xato va u ko'rinib tursin.
     l AS (
       SELECT COALESCE(sp.product_id, v.product_id) AS product_id,
              v.amount, v.qty, v.manba, v.conveyor_no
         FROM v_cogs_lines v
         LEFT JOIN LATERAL (
           SELECT u2.product_id
             FROM products p
             JOIN product_groups g ON g.id = p.group_id AND g.narx_toplamda
             JOIN production_units u ON u.conveyor_no = v.conveyor_no
                                    AND u.product_id = p.id AND u.order_no IS NOT NULL
             JOIN production_units u2 ON u2.order_no = u.order_no
                                     AND u2.status = 'shipped'
             JOIN products p2 ON p2.id = u2.product_id
             JOIN product_groups g2 ON g2.id = p2.group_id AND NOT g2.narx_toplamda
            WHERE p.id = v.product_id
            ORDER BY u2.total_amount DESC NULLS LAST, u2.id
            LIMIT 1) sp ON true
        WHERE v.pl_month >= $1 AND v.pl_month <= $2),
     c AS (
       SELECT product_id,
              SUM(amount) FILTER (WHERE amount IS NOT NULL) AS tannarx,
              SUM(qty) FILTER (WHERE manba = 'yoq') AS yoq,
              --  Qaysi konverlar tannarxsiz: sarfini topib yozish uchun
              --  raqam kerak, son yetmaydi.
              ARRAY_AGG(DISTINCT conveyor_no ORDER BY conveyor_no)
                FILTER (WHERE manba = 'yoq') AS yoq_konver,
              --  Hammasi — tannarxi borini ham tekshirish uchun
              ARRAY_AGG(DISTINCT conveyor_no ORDER BY conveyor_no)
                FILTER (WHERE conveyor_no IS NOT NULL) AS konverlar
         FROM l
        GROUP BY 1)
     SELECT p.id AS product_id, p.name, p.size_label, g.name AS group_name, g.uom,
            COALESCE(sc.name, 'Turkumsiz') AS turkum, COALESCE(sc.sort, 99) AS turkum_sort,
            COALESCE(s.qty, 0)::numeric AS qty,
            COALESCE(s.savdo, 0)::numeric(16,2) AS savdo,
            COALESCE(c.tannarx, 0)::numeric(16,2) AS tannarx,
            COALESCE(c.yoq, 0)::numeric AS yoq,
            COALESCE(c.yoq_konver, '{}') AS yoq_konver,
            COALESCE(c.konverlar, '{}') AS konverlar
       FROM s FULL JOIN c USING (product_id)
       JOIN products p            ON p.id = COALESCE(s.product_id, c.product_id)
       JOIN product_groups g      ON g.id = p.group_id
       LEFT JOIN sales_categories sc ON sc.code = g.sales_category
      --  tannarxi SP ga o'tgan pufik — savdosi ham, tannarxi ham yo'q
      WHERE NOT (g.narx_toplamda AND c.product_id IS NULL AND COALESCE(s.savdo, 0) = 0)
      ORDER BY COALESCE(s.savdo, 0) - COALESCE(c.tannarx, 0) DESC`,
    [from, to]);
  res.json({ from: from.slice(0, 7), to: to.slice(0, 7), rows });
}));

router.get('/pl', need(...READ), wrap(async (req, res) => {
  const bugun = new Date();
  //  Sukut bo'yicha — joriy yil: direktor hisobotni «shu yil qanday»
  //  deb ochadi, oraliqni har safar terib o'tirmaydi.
  const from = oyQ(req.query.from, `${bugun.getFullYear()}-01-01`);
  const to   = oyQ(req.query.to,   `${bugun.getFullYear()}-12-01`);
  const { rows } = await db.query(
    `SELECT * FROM v_pl_month
      WHERE pl_month >= $1 AND pl_month <= $2
      ORDER BY kind DESC, group_sort, group_name, item_sort, item_name`,
    [from, to]);
  //  ★ TANNARX QAYERDAN — oy bo'yicha manba (izoh: sql/materials.sql,
  //  `v_cogs_lines`): qancha qismi normativdan va nechta dona umuman
  //  tannarxsiz. Raqamning o'zi yolg'on emas, tushuntirilmagani bo'lardi.
  //  Faqat `cost.std` da (direktor, administrator) — normativ tannarx.
  const { rows: manba } = !req.user.permissions.includes('cost.std') ? { rows: [] }
    : await db.query(
    `SELECT to_char(pl_month, 'YYYY-MM') AS mon, manba,
            COALESCE(SUM(amount), 0)::numeric(16,2) AS amount,
            COALESCE(SUM(qty), 0)::numeric AS qty
       FROM v_cogs_lines
      WHERE pl_month >= $1 AND pl_month <= $2
      GROUP BY 1, 2 ORDER BY 1, 2`, [from, to]);
  const { rows: yop } = await db.query(
    `SELECT to_char(c.month, 'YYYY-MM') AS oy, c.closed_at, w.name AS kim
       FROM closed_months c LEFT JOIN workers w ON w.id = c.closed_by
      ORDER BY c.month DESC`);
  res.json({ from: from.slice(0, 7), to: to.slice(0, 7), rows, manba,
             yopiq: yop[0] || null, yopiladi: isAdmin(req) });
}));

// ═══════════════════════════════════════════════ OY YOPILDI
//
//  ★ BITTA TUGMA (zavod qarori, 2026-12; izoh: sql/oy-yopish.sql).
//  Yopilganda hisobot SURATGA olinadi va o'sha oygacha hamma sana
//  QULFLANADI. Faqat administrator. Faqat TUGAGAN oy: ochiq oyning
//  yarmini qulflash bugungi ishni to'xtatardi.
router.post('/oy/yop', need(...READ), wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Oyni faqat administrator yopadi' });
  const oy = oyQ(req.body.oy, null);
  if (!oy) return res.status(400).json({ error: 'Oy kerak' });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    //  Surat olinayotganda hech kim yozmasin — surat va qulf bitta payt.
    await client.query(`LOCK TABLE closed_months, cash_ops, material_moves, production_units,
                                   piece_work, orders IN SHARE ROW EXCLUSIVE MODE`);
    const h = (await client.query(
      `SELECT $1::date >= date_trunc('month', CURRENT_DATE)::date AS tugamagan,
              ($1::date + INTERVAL '1 month' - INTERVAL '1 day')::date AS oxiri,
              (SELECT MAX(month) FROM closed_months) AS oldingi`, [oy])).rows[0];
    if (h.tugamagan) throw bad('Bu oy hali tugamagan');
    if (h.oldingi && h.oldingi >= oy) throw bad('Bu oy allaqachon yopilgan');
    //  Qabul qilinmagan pul: yopilgandan keyin uni qabul ham, rad ham
    //  qilib bo'lmaydi — avval hal qilinadi.
    const { rows: kut } = await client.query(
      `SELECT doc_no FROM cash_ops WHERE status = 'pending' AND op_date <= $1
        ORDER BY op_date, id`, [h.oxiri]);
    if (kut.length)
      throw bad(`Qabul qilinmagan pul bor: ${kut.slice(0, 5).map((x) => x.doc_no).join(', ')}`
        + `${kut.length > 5 ? ` va yana ${kut.length - 5} ta` : ''}. Avval kassada qabul yoki rad qiling.`);

    const bosh = h.oldingi || '1900-01-01';
    await client.query(
      `INSERT INTO pl_yopiq SELECT pl_month, kind, group_code, group_name, group_sort, item_id,
                                   item_name, amount_usd, ops, item_sort
         FROM v_pl_live WHERE pl_month > $1 AND pl_month <= $2`, [bosh, oy]);
    await client.query(
      `INSERT INTO cogs_yopiq SELECT pl_month, product_id, conveyor_no, qty, amount, manba, sarf_narx
         FROM v_cogs_live WHERE pl_month > $1 AND pl_month <= $2`, [bosh, oy]);
    //  Kapital: oldingi yopilgan oydan (birinchisida — shu yil boshidan)
    const kb = (await client.query(
      `SELECT CASE WHEN $1::date IS NULL THEN date_trunc('year', $2::date)::date
                   ELSE ($1::date + INTERVAL '1 month')::date END AS d`, [h.oldingi, oy])).rows[0].d;
    const kapital = { rows: (await client.query(WC_SQL, [kb, h.oxiri])).rows,
                      turkum: (await client.query(WIP_CAT_SQL, [kb, h.oxiri])).rows };
    await client.query(
      `INSERT INTO closed_months (month, closed_by, kapital) VALUES ($1, $2, $3)`,
      [oy, req.user.id, JSON.stringify(kapital)]);
    await audit(req, { module: 'cash', action: 'month-close', entity: 'closed_months',
                       entity_id: oy.slice(0, 7), payload: { oldingi: h.oldingi } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, oy: oy.slice(0, 7) });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}));

//  Qayta ochish — faqat OXIRGI yopilgani va SABABI bilan: surat
//  o'chadi, raqamlar yana jonli hisoblanadi.
router.post('/oy/och', need(...READ), wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Oyni faqat administrator ochadi' });
  const sabab = String(req.body.sabab || '').trim();
  if (!sabab) return res.status(400).json({ error: 'Sababini yozing' });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`LOCK TABLE closed_months IN SHARE ROW EXCLUSIVE MODE`);
    const { rows } = await client.query(
      `SELECT month FROM closed_months ORDER BY month DESC LIMIT 2`);
    if (!rows[0] || rows[0].month !== oyQ(req.body.oy, null))
      throw bad('Faqat oxirgi yopilgan oy ochiladi');
    await client.query(`DELETE FROM closed_months WHERE month = $1`, [rows[0].month]);
    const bosh = rows[1]?.month || '1900-01-01';
    await client.query(`DELETE FROM pl_yopiq WHERE pl_month > $1`, [bosh]);
    await client.query(`DELETE FROM cogs_yopiq WHERE pl_month > $1`, [bosh]);
    await audit(req, { module: 'cash', action: 'month-reopen', entity: 'closed_months',
                       entity_id: rows[0].month.slice(0, 7), payload: { sabab } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}));

// ═══════════════════════════════ HISOBOT KATAGI — QACHON VA KIMGA
//
//  ★ RAQAM BOSILSA HUJJATLARI (zavod qarori, 2026-12). Pul oqimi va
//  foyda-zarardagi katak — yig'indi; oylik bo'yicha savol esa har doim
//  «shu pul QACHON va KIMGA berildi». Javob shu katakning O'Z
//  qatorlari: shart hisobotning view'i bilan AYNAN bir xil, ya'ni
//  ro'yxatning jami katakdagi raqamga teng (test solishtiradi).
//
//    basis=flow  — to'lov oyi (`v_cash_month`): yo'nalish, tomon, modda
//    basis=pl    — foyda-zarar oyi (`v_expenses`): modda
//  `item_id=none` — moddasiz qatorlar (pul oqimida bo'ladi).
router.get('/report-ops', need(...READ), wrap(async (req, res) => {
  const q = req.query;
  const pl = q.basis === 'pl';
  const oy = oyQ(q.month, null);
  const from = oy || oyQ(q.from, null), to = oy || oyQ(q.to, null);
  if (!from || !to) return res.status(400).json({ error: 'Oraliq kerak' });
  const item = q.item_id === 'none' ? 'none' : (Number(q.item_id) || null);
  if (pl && (!item || item === 'none'))
    return res.status(400).json({ error: 'Modda kerak' });
  const dir = ['in', 'out'].includes(q.dir) ? q.dir : null;
  const side = ['customer', 'supplier', 'expense', 'income'].includes(q.side) ? q.side : null;
  const tashqi = `(o.from_kind IN ('account', 'worker'))`;
  const { rows } = await db.query(
    `SELECT o.id, o.doc_no, o.op_date, o.pl_month, o.currency, o.amount, o.rate,
            o.amount_usd, o.note, o.from_name, o.to_name, o.staff_name,
            o.expense_item, o.created_by_name
       FROM v_cash_ops o
      WHERE o.status = 'ok'
        AND (CASE WHEN $1 THEN o.pl_month
                  ELSE date_trunc('month', o.op_date)::date END) BETWEEN $2 AND $3
        AND ($1 OR NOT (o.from_kind IN ('account', 'worker')
                        AND o.to_kind IN ('account', 'worker')))
        AND ($4::text IS NULL OR ($4 = 'none' AND o.expense_item_id IS NULL)
             OR o.expense_item_id::text = $4)
        AND ($5::text IS NULL OR ($5 = 'out') = ${tashqi})
        AND ($6::text IS NULL OR $6 = CASE WHEN ${tashqi} THEN o.to_kind
                                           ELSE o.from_kind END)
      ORDER BY o.op_date, o.id
      LIMIT 3000`,
    [pl, from, to, item == null ? null : String(item), dir, side]);
  //  ★ Tsex oyligidan ayirilgan ishbay (izoh: sql/materials.sql,
  //  `v_ishbay_maosh`) — kassa hujjati emas, lekin katak raqamining
  //  bir qismi: ro'yxat jami katakka teng bo'lsin.
  if (pl && item !== 'none') {
    const ib = await db.query(
      `SELECT pl_month, summa FROM v_ishbay_maosh
        WHERE item_id = $1 AND pl_month BETWEEN $2 AND $3 ORDER BY 1`, [item, from, to]);
    ib.rows.forEach((x) => rows.push({ id: null, doc_no: '', op_date: x.pl_month,
      pl_month: x.pl_month, currency: 'USD', amount: -Number(x.summa),
      amount_usd: -Number(x.summa), note: 'Ishbay — tannarxga o\'tdi (ish bajarilgan oy)',
      from_name: '', to_name: '', staff_name: null, expense_item: '', created_by_name: '' }));
  }
  const jami = rows.reduce((a, r) => a + Number(r.amount_usd || 0), 0);
  res.json({ rows, jami: Number(jami.toFixed(2)), cheklangan: rows.length === 3000 });
}));

// ═══════════════════════════════════════════════ PUL OQIMI HISOBOTI
//
//  Kirim, chiqim va ularning farqi — oy bo'yicha. Yonida BUGUNGI
//  qoldiq: kassalarda va xodimlarning qo'lida turgan pul. Oqim
//  o'sha qoldiqni hosil qiladi, shuning uchun ikkalasi bitta ekranda.
router.get('/flow', need(...READ), wrap(async (req, res) => {
  const bugun = new Date();
  const from = oyQ(req.query.from, `${bugun.getFullYear()}-01-01`);
  const to   = oyQ(req.query.to,   `${bugun.getFullYear()}-12-01`);
  const [rows, kassa, qol] = await Promise.all([
    db.query(
      `SELECT * FROM v_cash_month
        WHERE mon >= $1 AND mon <= $2
        ORDER BY mon, dir, group_sort NULLS FIRST, group_name, item_name`,
      [from, to]),
    db.query(`SELECT COALESCE(SUM(total_usd), 0)::numeric(16,2) AS usd
                FROM v_cash_balance`),
    db.query(`SELECT COALESCE(SUM(total_usd), 0)::numeric(16,2) AS usd
                FROM v_worker_cash`),
  ]);
  res.json({ from: from.slice(0, 7), to: to.slice(0, 7), rows: rows.rows,
             now: { accounts: kassa.rows[0].usd, workers: qol.rows[0].usd } });
}));

// ═══════════════════════ SOF AYLANMA KAPITAL (чистый оборотный капитал)
//
//  «Korxonada bugun nima bor va nimadan qarzmiz» — bitta ekranda,
//  oy bo'yicha emas, SANA HOLATIGA. Foyda-zarar «qancha ishladik»
//  degan savolga javob beradi, bu esa «qo'limizda nima qoldi»:
//  ikkalasi har xil narsa va bir-birini almashtirmaydi.
//
//  Ustun — OYNING 15-SANASI VA OXIRGI KUNI (zavod qarori). Oyiga
//  ikkita nuqta: oy o'rtasida va oy yopilganda. Kelajakdagi sana
//  ustun bo'lmaydi — u bugungi holatni boshqa kun deb yozib qo'yardi.
//
//  AKTIV — korxonaning puli va mol-mulki: tayyor mahsulot, kassa,
//  xodim qo'lidagi pul, mijozlarning qarzi va ta'minotchiga berilgan
//  avans. PASSIV — majburiyat: ta'minotchiga qarzimiz va mijozdan
//  olingan avans. Farqi — SOF AYLANMA KAPITAL.
const WC_SQL = `
WITH oy AS (
  SELECT generate_series(date_trunc('month', $1::date),
                         date_trunc('month', $2::date),
                         interval '1 month')::date AS m
), kunlar AS (
  SELECT (m + 14)::date AS on_date FROM oy
  UNION
  SELECT (m + interval '1 month' - interval '1 day')::date FROM oy
), d AS (
  SELECT on_date FROM kunlar WHERE on_date BETWEEN $1 AND $2
)
SELECT d.on_date, fg.som AS fg, wip.som AS wip, fg.narxsiz AS fg_narxsiz,
       wip.narxsiz AS wip_narxsiz, xom.som AS xom, kas.som AS kassa, xod.som AS qolda,
       mij.qarz AS mijoz_qarz, mij.avans AS mijoz_avans,
       tam.qarz AS tamin_qarz, tam.avans AS tamin_avans
  FROM d
  --  TAYYOR MAHSULOT: o'sha kunda omborda TURGANI. Chiqib ketgan
  --  sanasi keyin bo'lsa o'sha kuni hali javonda edi.
  --  ★ NARX: konverning o'zi, bo'lmasa katalogdagi OPTOM narx
  --  (zavod qarori, 2026-10) — konverga narx odatda chiqarishda
  --  yoziladi va omborda turgan mahsulot nol bo'lib qolardi. Ikkalasi
  --  ham yo'q konverlar SONI (narxsiz) sahifada yoziladi.
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(u.qty * COALESCE(u.unit_price, p.price_opt, 0)), 0)::numeric(16,2) AS som,
           COUNT(*) FILTER (WHERE COALESCE(u.unit_price, p.price_opt) IS NULL)::int AS narxsiz
      FROM production_units u
      LEFT JOIN products p ON p.id = u.product_id
     WHERE u.status <> 'cancelled' AND u.fg_on IS NOT NULL
       AND u.fg_on <= d.on_date
       AND (u.ship_on IS NULL OR u.ship_on > d.on_date)) fg
  --  ISHLAB CHIQARISHDA TURGANI — tugallanmagan ishlab chiqarish.
  --  Balansda u ham AYLANMA AKTIV: zaxira xom ashyodan tayyor
  --  mahsulotgacha uchta holatda turadi va o'rtadagisi ham korxonaniki.
  --  O'sha kunda: boshlangan, lekin hali omborga tushmagan.
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(u.qty * COALESCE(u.unit_price, p.price_opt, 0)), 0)::numeric(16,2) AS som,
           COUNT(*) FILTER (WHERE COALESCE(u.unit_price, p.price_opt) IS NULL)::int AS narxsiz
      FROM production_units u
      LEFT JOIN products p ON p.id = u.product_id
     WHERE u.status <> 'cancelled' AND u.started_on <= d.on_date
       AND (u.fg_on IS NULL OR u.fg_on > d.on_date)) wip
  --  ★ XOM ASHYO: o'sha kunda omborlarda (zavod va tsex omborlari)
  --  turgan partiyalar o'z haqiqiy kirim narxida — v_material_stock
  --  bilan bir xil, faqat sanaga qisilgan (sql/materials.sql, «FAKT
  --  NARX»). Minus qoldiq minus bo'lib qoladi — u xato belgisi.
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(f.qty * f.fakt), 0)::numeric(16,2) AS som
      FROM v_material_flow f
     WHERE f.kind = 'warehouse' AND f.moved_on <= d.on_date) xom
  --  KASSA VA BANK: boshlang'ich qoldiq (sanasi kelgan bo'lsa) va
  --  o'sha kungacha bo'lgan harakat.
  CROSS JOIN LATERAL (
    SELECT (COALESCE((SELECT SUM(a.opening_usd + CASE WHEN a.opening_rate > 0
                        THEN ROUND(a.opening_uzs / a.opening_rate, 2) ELSE 0 END)
                        FROM cash_accounts a
                       WHERE a.is_active
                         AND (a.opening_on IS NULL OR a.opening_on <= d.on_date)), 0)
          + COALESCE((SELECT SUM(f.amount_usd) FROM v_cash_flow f
                       WHERE f.side_kind = 'account' AND f.op_date <= d.on_date), 0)
           )::numeric(16,2) AS som) kas
  --  XODIM QO'LIDAGI PUL ham AKTIV: u korxonaning puli, shunchaki
  --  javonda emas, odamning cho'ntagida.
  CROSS JOIN LATERAL (
    SELECT (COALESCE((SELECT SUM(w.opening_usd + CASE WHEN w.opening_rate > 0
                        THEN ROUND(w.opening_uzs / w.opening_rate, 2) ELSE 0 END)
                        FROM workers w
                       WHERE w.active
                         AND (w.opening_on IS NULL OR w.opening_on <= d.on_date)), 0)
          + COALESCE((SELECT SUM(f.amount_usd) FROM v_cash_flow f
                       WHERE f.side_kind = 'worker' AND f.op_date <= d.on_date), 0)
           )::numeric(16,2) AS som) xod
  --  MIJOZLAR: saldo HAR MIJOZ bo'yicha alohida sanaladi va keyin
  --  tomonga ajratiladi. Ishoralar qisqartirilmaydi — biri 1000
  --  qarzdor, boshqasi 1000 avans bo'lsa ikkalasi ham ko'rinishi
  --  kerak: biri aktiv, ikkinchisi passiv.
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(GREATEST(x.s, 0)), 0)::numeric(16,2)  AS qarz,
           COALESCE(SUM(GREATEST(-x.s, 0)), 0)::numeric(16,2) AS avans
      FROM (SELECT SUM(l.debit - l.credit) AS s FROM v_customer_ledger l
             WHERE l.on_date <= d.on_date GROUP BY l.customer_id) x) mij
  --  TA'MINOTCHILAR: tomoni teskari — kredit − debet (izoh:
  --  modules/purchasing.js).
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(GREATEST(x.s, 0)), 0)::numeric(16,2)  AS qarz,
           COALESCE(SUM(GREATEST(-x.s, 0)), 0)::numeric(16,2) AS avans
      FROM (SELECT SUM(l.credit - l.debit) AS s FROM v_supplier_ledger l
             WHERE l.on_date <= d.on_date GROUP BY l.supplier_id) x) tam
 ORDER BY d.on_date`;

//  ★ ISHLAB CHIQARISHNING TURKUM KESIMI (zavod qarori, 2026-10).
//  Qator bosilsa ostida mehmonxona to'plami, yotoqxona (sp) to'plami,
//  stol va stul alohida chiqadi — savdo, KPI va foyda-zarar bilan bir
//  xil kesim (`sales_categories`, guruhdan o'qiladi). Shart yuqoridagi
//  `wip` bilan AYNAN bir xil, ya'ni turkumlar yig'indisi qatorning
//  o'ziga teng.
const WIP_CAT_SQL = `
WITH oy AS (
  SELECT generate_series(date_trunc('month', $1::date),
                         date_trunc('month', $2::date),
                         interval '1 month')::date AS m
), kunlar AS (
  SELECT (m + 14)::date AS on_date FROM oy
  UNION
  SELECT (m + interval '1 month' - interval '1 day')::date FROM oy
), d AS (
  SELECT on_date FROM kunlar WHERE on_date BETWEEN $1 AND $2
)
SELECT d.on_date,
       COALESCE(sc.name, 'Turkumsiz') AS turkum,
       MIN(COALESCE(sc.sort, 999)) AS tartib,
       SUM(u.qty * COALESCE(u.unit_price, p.price_opt, 0))::numeric(16,2) AS som
  FROM d
  JOIN production_units u
    ON u.status <> 'cancelled' AND u.started_on <= d.on_date
   AND (u.fg_on IS NULL OR u.fg_on > d.on_date)
  LEFT JOIN products p          ON p.id = u.product_id
  LEFT JOIN product_groups g    ON g.id = p.group_id
  LEFT JOIN sales_categories sc ON sc.code = g.sales_category
 GROUP BY d.on_date, COALESCE(sc.name, 'Turkumsiz')
HAVING SUM(u.qty) > 0
 ORDER BY d.on_date, 3, 2`;

router.get('/working-capital', need(...READ), wrap(async (req, res) => {
  //  Oraliq berilmasa: shu yilning boshidan bugungacha.
  const bugun = new Date();
  const iso = (x) => x.toISOString().slice(0, 10);
  const ok = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);
  const to = ok(req.query.to) || iso(bugun);
  const from = ok(req.query.from)
    || iso(new Date(Date.UTC(bugun.getUTCFullYear(), 0, 1)));
  const [a, b] = from <= to ? [from, to] : [to, from];

  const [asos, turkum] = await Promise.all([
    db.query(WC_SQL, [a, b]),
    db.query(WIP_CAT_SQL, [a, b]),
  ]);
  //  ★ YOPILGAN OY — SURATDAN (izoh: sql/oy-yopish.sql)
  const { rows: surat } = await db.query(`SELECT kapital FROM closed_months`);
  const sRows = new Map(surat.flatMap((x) => x.kapital?.rows || []).map((r) => [r.on_date, r]));
  const sTur = surat.flatMap((x) => x.kapital?.turkum || []);
  const rows = asos.rows.map((r) => sRows.get(r.on_date) || r);
  const tur = [...sTur.filter((r) => r.on_date >= a && r.on_date <= b),
               ...turkum.rows.filter((r) => !sRows.has(r.on_date))];
  const jadval = rows.map((r) => {
    const aktiv = ['fg', 'wip', 'xom', 'kassa', 'qolda', 'mijoz_qarz', 'tamin_avans']
      .reduce((n, k) => n + Number(r[k] || 0), 0);
    const passiv = ['tamin_qarz', 'mijoz_avans']
      .reduce((n, k) => n + Number(r[k] || 0), 0);
    return { ...r, aktiv: +aktiv.toFixed(2), passiv: +passiv.toFixed(2),
             sof: +(aktiv - passiv).toFixed(2) };
  });
  res.json({ from: a, to: b, rows: jadval, wip_turkum: tur });
}));

/* ============================================================================
 *  ★ RAHBARIYATGA KUNLIK KASSA XULOSASI (zavod qarori, 2026-09)
 *
 *  Direktorning ertalabki savoli: «kassada qancha pul bor va kecha
 *  nima bo'ldi». Sahifa bor edi, lekin uni ochib ko'rish kerak edi.
 *
 *  ★ BU PUL OQIMI HISOBOTI EMAS va shuning uchun nomi ham boshqa.
 *  `v_cash_month` ichki harakatni hisobga olmaydi — menejerdan kassaga
 *  topshirilgan pul korxonaga KIRIM emas. Bu yerdagi savol esa aynan
 *  KASSANING o'zi haqida: javonga kecha qancha pul kirdi va qancha
 *  chiqdi. Shuning uchun matn ham «Kassaga kirdi / Kassadan chiqdi»
 *  deb yoziladi — «tushum» deb emas, aks holda ikki hisobot bir xil
 *  so'z bilan ikki xil raqam aytardi.
 *
 *  Yo'nalish TOMONDAN o'qiladi (`v_cash_flow.side_kind = 'account'`):
 *  har operatsiya ikki qator bo'lib ochiladi va kassa tomonidagi
 *  ishora kirimmi yoki chiqim ekanini aytadi — sahifadagi lenta ham
 *  AYNAN shu ifodadan o'qiydi (izoh: sql/cash.sql).
 *
 *  Kecha bo'yicha: xulosa ertalab keladi va bugun hali kun
 *  boshlanmagan.
 * ========================================================================== */
async function kassaXabari(client) {
  const c = client || db;
  const [oqim, kassa, qolda, chiqim] = await Promise.all([
    c.query(
      `SELECT COALESCE(SUM(f.amount_usd) FILTER (WHERE f.amount_usd > 0), 0)
                AS kirim,
              COALESCE(-SUM(f.amount_usd) FILTER (WHERE f.amount_usd < 0), 0)
                AS chiqim
         FROM v_cash_flow f
        WHERE f.side_kind = 'account' AND f.op_date = CURRENT_DATE - 1`),
    c.query(`SELECT name, total_usd FROM v_cash_balance
              WHERE is_active ORDER BY sort, name`),
    c.query(`SELECT COALESCE(SUM(total_usd), 0)::numeric AS usd
               FROM v_worker_cash`),
    //  ★ CHIQIM TURKUM BO'YICHA (zavod qarori, 2026-12): ta'sischi
    //  «kecha pul nimaga ketdi» degan savolga xabarning o'zidan javob
    //  oladi. AYNAN yuqoridagi `chiqim` ning yoyilmasi — o'sha view,
    //  o'sha shart — shuning uchun qatorlar yig'indisi unga teng.
    //  Harajat bo'lmagan chiqim (xodim qo'liga, kassalar aro) ham
    //  o'z nomi bilan turadi, aks holda jami chiqmasdi.
    c.query(
      `SELECT CASE f.other_kind
                WHEN 'worker'   THEN 'Xodim qo''liga pul (podotchyot)'
                WHEN 'account'  THEN 'Kassalar aro va valyuta almashish'
                WHEN 'customer' THEN 'Mijozga qaytarildi'
                ELSE COALESCE(g.name, 'Moddasi yozilmagan') END AS turkum,
              CASE WHEN f.other_kind IN ('expense', 'supplier')
                   THEN i.name END AS modda,
              -SUM(f.amount_usd) AS summa
         FROM v_cash_flow f
         LEFT JOIN expense_items i ON i.id = f.expense_item_id
         LEFT JOIN expense_groups g ON g.code = COALESCE(i.group_code,
                CASE WHEN f.other_kind = 'supplier' THEN 'TAMIN' END)
        WHERE f.side_kind = 'account' AND f.op_date = CURRENT_DATE - 1
          AND f.amount_usd < 0
        GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2`),
  ]);
  const turkumlar = new Map();
  for (const r of chiqim.rows) {
    const t = turkumlar.get(r.turkum)
      || turkumlar.set(r.turkum, { summa: 0, ichi: [] }).get(r.turkum);
    t.summa += Number(r.summa);
    if (r.modda) t.ichi.push(`   • ${r.modda} — ${notify.pul(r.summa)} $`);
  }
  const x = oqim.rows[0];
  const jami = kassa.rows.reduce((n, r) => n + Number(r.total_usd || 0), 0);
  const matn = [
    `Kecha kassaga kirdi: ${notify.pul(x.kirim)} $`,
    `Kecha kassadan chiqdi: ${notify.pul(x.chiqim)} $`,
    ...(turkumlar.size ? ['', 'Chiqim turkumlari:'] : []),
    ...[...turkumlar].sort((a, b) => b[1].summa - a[1].summa)
      .flatMap(([nom, t]) => [`${nom} — ${notify.pul(t.summa)} $`, ...t.ichi]),
    '',
    'Qoldiq:',
    ...kassa.rows.map((r) => `${r.name} — ${notify.pul(r.total_usd)} $`),
    `Jami: ${notify.pul(jami)} $`,
    '',
    //  Xodimning qo'lidagi pul ham KORXONANING puli, shunchaki
    //  javonda emas (izoh: CLAUDE.md, sof aylanma kapital) — jami
    //  qoldiqqa QO'SHILMAYDI, alohida qator bo'lib turadi: kassada
    //  nima borligi va kimningdir qo'lida nima turgani ikki xil
    //  savol.
    `Xodimlar qo'lida: ${notify.pul(qolda.rows[0].usd)} $`,
  ];
  return { title: `Kassa · ${notify.kun(new Date())}`, body: matn.join('\n') };
}

module.exports = router;
module.exports.kassaXabari = kassaXabari;
module.exports.nextDocNo = nextDocNo;
