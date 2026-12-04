// ============================================================================
//  TA'MINOT — ta'minotchilar spravochnigi
//
//  Savdodagi mijozlar bilan bir xil mantiq: nomi takrorlanmas, o'chirilmaydi
//  balki faolsizlantiriladi, ro'yxatni birdan import qilish mumkin.
//
//  Huquq: ko'rish — purchasing.view, o'zgartirish — purchasing.manage
// ============================================================================
const express = require('express');
const { db, wrap, audit } = require('../db');
const { need } = require('../auth');

const router = express.Router();

router.get('/suppliers', need('purchasing.view', 'purchasing.manage'), wrap(async (_req, res) => {
  const [suppliers, categories, managers] = await Promise.all([
    //  Qarzi yonida keladi: «kimga qancha qarzmiz» ta'minotchi
    //  ro'yxatidagi birinchi savol. Balans alohida view da, chunki u
    //  `cash_ops` ni o'qiydi (izoh: sql/cash.sql).
    db.query(`SELECT v.*, d.paid, d.balance
                FROM v_suppliers v
                LEFT JOIN v_supplier_debt d ON d.id = v.id
               WHERE v.active ORDER BY v.name`),
    db.query(`SELECT * FROM supplier_categories ORDER BY sort`),
    // Mas'ul sifatida biriktirish mumkin bo'lgan xodimlar: ta'minot roli
    // borlar birinchi turadi
    db.query(
      `SELECT w.id, w.name,
              EXISTS (SELECT 1 FROM v_worker_permissions vp
                       WHERE vp.worker_id = w.id AND vp.module = 'purchasing') AS is_supply
         FROM workers w WHERE w.active ORDER BY is_supply DESC, w.name`),
  ]);
  res.json({ suppliers: suppliers.rows, categories: categories.rows,
             managers: managers.rows });
}));

// Bitta ta'minotchi yoki ro'yxatni birdan qabul qiladi (import uchun)
router.post('/suppliers', need('purchasing.manage'), wrap(async (req, res) => {
  //  ★ TA'MINOTCHINI HAR XODIM QO'SHMAYDI (izoh: sql/purchasing.sql).
  //  Ro'yxat ta'minotning O'QI: kirim hujjati, qarzdorlik va
  //  solishtirma dalolatnoma shu qatorga bog'lanadi — bitta
  //  ta'minotchi ikki-uch nom bilan kirsa qarzi ham shuncha qismga
  //  bo'linib qolardi. Belgi XODIMDA, rolda emas: zavodda bir nechta
  //  ta'minotchi bor va ro'yxatni ulardan BIRI yuritadi.
  //  Tekshiruv SERVERDA: tugmani yashirish himoya emas.
  if (!req.user.can_add_supplier) {
    const e = new Error("Ta'minotchi qo'shish huquqi yo'q \u2014 Xodimlar "
      + "sahifasida \u00abTa'minotchi qo'shadi\u00bb katagini belgilang");
    e.status = 403; throw e;
  }
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const saved = [];
    for (const it of items) {
      const name = String(it.name || '').trim();
      if (!name) throw new Error("Ta'minotchi nomi majburiy");
      // Takror kiritilsa yangi qator yaratmaydi — bo'sh maydonlarni to'ldiradi
      const { rows } = await client.query(
        `INSERT INTO suppliers (name, phone, country, region, category, manager_id,
                                inn, note, opening_debt, opening_debt_on)
         VALUES ($1,$2, COALESCE($3, 'O''zbekiston'), $4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (lower(name)) DO UPDATE SET
           phone      = COALESCE(EXCLUDED.phone,      suppliers.phone),
           country    = COALESCE(EXCLUDED.country,    suppliers.country),
           region     = COALESCE(EXCLUDED.region,     suppliers.region),
           category   = COALESCE(EXCLUDED.category,   suppliers.category),
           manager_id = COALESCE(EXCLUDED.manager_id, suppliers.manager_id),
           inn        = COALESCE(EXCLUDED.inn,        suppliers.inn),
           note       = COALESCE(EXCLUDED.note,       suppliers.note),
           --  Qarz bir marta: kiritilgani qayta yuklashda o'chmaydi
           --  (mijozlar bilan bir xil qoida). Kartochkadan esa
           --  tuzatiladi ham, tozalanadi ham.
           opening_debt    = COALESCE(suppliers.opening_debt, EXCLUDED.opening_debt),
           opening_debt_on = COALESCE(suppliers.opening_debt_on,
                                      EXCLUDED.opening_debt_on)
         RETURNING id, name`,
        [name, it.phone || null, it.country || null, it.region || null,
         it.category || null, it.manager_id || null, it.inn || null, it.note || null,
         it.opening_debt == null || it.opening_debt === '' ? null : Number(it.opening_debt),
         it.opening_debt_on || null]);
      saved.push(rows[0]);
    }
    // Tranzaksiya ichidamiz — audit o'sha ulanishda yozilsin, aks holda
    // hovuzdan yangi ulanish so'raladi (izoh: db.js).
    await audit(req, { module: 'purchasing', action: 'create', entity: 'supplier',
                       entity_id: saved.length, payload: { count: saved.length } }, client);
    await client.query('COMMIT');
    res.json(Array.isArray(req.body.items) ? { saved } : saved[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

router.patch('/suppliers/:id', need('purchasing.manage'), wrap(async (req, res) => {
  const b = req.body || {};
  const { name, phone, country, region, category, manager_id, inn, note, active } = b;
  //  Qarz TOZALANISHI ham kerak: xato yozilgan raqam qolib ketmasin.
  //  COALESCE bilan bo'sh qiymat «tegma» degani bo'lardi, shuning uchun
  //  maydon yuborilgani ALOHIDA tekshiriladi.
  const qarzBor = 'opening_debt' in b;
  const qarz = b.opening_debt === '' || b.opening_debt == null
    ? null : Number(b.opening_debt);
  if (qarzBor && qarz !== null && !Number.isFinite(qarz))
    return res.status(400).json({ error: 'Qarz raqam emas' });
  const sanaBor = 'opening_debt_on' in b;
  const { rows } = await db.query(
    `UPDATE suppliers SET
       name       = COALESCE($2, name),
       phone      = COALESCE($3, phone),
       country    = COALESCE($4, country),
       region     = COALESCE($5, region),
       category   = COALESCE($6, category),
       manager_id = COALESCE($7, manager_id),
       inn        = COALESCE($8, inn),
       note       = COALESCE($9, note),
       active     = COALESCE($10, active),
       opening_debt    = CASE WHEN $11::boolean THEN $12::numeric ELSE opening_debt END,
       opening_debt_on = CASE WHEN $13::boolean THEN $14::date   ELSE opening_debt_on END
     WHERE id = $1 RETURNING id`,
    [req.params.id, name || null, phone || null, country || null, region || null,
     category || null, manager_id || null, inn || null, note || null,
     typeof active === 'boolean' ? active : null,
     qarzBor, qarz, sanaBor, b.opening_debt_on || null]);
  if (!rows[0]) return res.status(404).json({ error: "Ta'minotchi topilmadi" });
  await audit(req, { module: 'purchasing', action: 'update', entity: 'supplier',
                     entity_id: req.params.id, payload: req.body });
  res.json({ ok: true });
}));

// ════════════════════════ QARZDORLIK — AYLANMA-SALDO QAYDNOMASI
//
//  Ta'minotchining bugungi qarzi bitta raqam, zavodga esa ORALIQ
//  kerak: «1-sentabrda qancha edi, oy ichida qancha qo'shildi,
//  30-sentabrda qancha bo'ldi». Mijozlarniki bilan bir xil shakl —
//  saldo boshiga, davr aylanmasi va saldo oxiriga, har biri IKKI
//  ustun bo'lib (izoh: modules/sales.js).
//
//  ★ TOMONI MIJOZNIKIGA TESKARI. Ta'minotchi — passiv hisob:
//  HAQDOR biz qarzdor ekanimizni, QARZDOR esa to'lovni (yoki
//  oldindan to'lovni) anglatadi. Saldo = kredit − debet.
//
//  ★ BOSHLANG'ICH QOLDIQ — ALOHIDA USTUN, AYLANMA EMAS (zavod qarori,
//  2026-10). Ilgari u HAQDOR aylanmasiga qo'shilib ketardi va
//  kartochkada «kelgan mol va boshlang'ich qarz» deb turardi: oy
//  ichida qancha mol kelgani degan savolga javob yo'q edi — 20 833
//  degan raqamning qancha qismi haqiqiy yetkazib berish ekanini
//  faqat qatorni ochib, lentani ko'zdan kechirib bilish mumkin edi.
//
//  Sababi: boshlang'ich qarz lentada SANALI qator bo'lib turadi
//  (`opening_debt_on`) va o'sha sana tanlangan oraliqqa tushsa u
//  aylanmaga qo'shilardi.
//
//  «Davr boshiga» ga ko'chirish YO'L EMAS edi: zavod tizimni
//  15-sentabrda ishga tushirgan bo'lsa, 1-sentabrdan boshlangan
//  oraliqda u qarz 1-sentabrda ham bor edi degan YOLG'ON da'vo
//  bo'lardi. Shuning uchun uchinchi ustun: u na saldo, na aylanma —
//  tizim ishga tushgan kundagi raqam, va ekranda shunday deb
//  ataladi.
//
//      boshiga + boshlang'ich qoldiq + haqdor − qarzdor = oxiriga
//
//  Ajratuvchi belgi — lentadagi `kind = 'opening'`, ya'ni shart
//  BITTA joyda (`v_supplier_ledger`) va sana bo'yicha taxmin
//  qilinmaydi.
const DEBT_SQL = `
  SELECT s.id, s.name, s.phone, s.region, s.category,
         sc.name AS category_name, w.name AS manager_name,
         --  ★ BOSHLANG'ICH QOLDIQ — «DAVR BOSHIGA» NING ICHIDA
         --  (zavod qarori, 2026-10). U bir muddat ALOHIDA ustun bo'lib
         --  turdi: lentada sanali qator bo'lgani uchun tizim ishga
         --  tushgan kun tanlangan oraliqqa tushsa AYLANMAGA qo'shilib
         --  ketardi va «oy ichida qancha mol keldi» degan savolga
         --  javob yo'q edi.
         --
         --  Lekin bu BIR MARTALIK hol edi — faqat tizim ishga tushgan
         --  oyda. Undan keyingi har oraliqda boshlang'ich qoldiq
         --  o'tmishda qoladi, ya'ni ustun HAR DOIM nol bo'lib
         --  turaveradi: jadvalda ikkita bo'sh ustun va yuqorida nol
         --  turgan kartochka. Shuning uchun u «Davr boshiga» ga
         --  ko'chdi va aylanmadan TASHQARIDA qoldi — mijozning ham,
         --  ta'minotchining ham hisobotida bir vaqtda (ular ataylab
         --  bir xil shaklda va bitta ko'z bilan o'qiladi).
         --
         --  Shart SANA bo'yicha emas, kind ustuni bo'yicha: boshlang'ich
         --  qarz «davr boshidagi saldo» degani va uning sanasi
         --  oraliqning ichiga tushgani bu javobni o'zgartirmaydi.
         COALESCE(SUM(l.credit - l.debit) FILTER (
                  WHERE l.on_date < $1
                     OR (l.kind = 'opening' AND l.on_date <= $2)), 0) AS opening,
         COALESCE(SUM(l.debit)  FILTER (
                  WHERE l.kind <> 'opening' AND l.on_date BETWEEN $1 AND $2), 0) AS debit,
         COALESCE(SUM(l.credit) FILTER (
                  WHERE l.kind <> 'opening' AND l.on_date BETWEEN $1 AND $2), 0) AS credit,
         COALESCE(SUM(l.credit - l.debit) FILTER (WHERE l.on_date <= $2), 0) AS closing
    FROM suppliers s
    LEFT JOIN supplier_categories sc ON sc.code = s.category
    LEFT JOIN workers w              ON w.id = s.manager_id
    LEFT JOIN v_supplier_ledger l    ON l.supplier_id = s.id
   WHERE s.active
     AND ($3::text IS NULL OR s.name ILIKE '%' || $3 || '%'
          OR s.region ILIKE '%' || $3 || '%' OR s.phone ILIKE '%' || $3 || '%')
   GROUP BY s.id, s.name, s.phone, s.region, s.category, sc.name, w.name
  HAVING COALESCE(SUM(l.credit - l.debit) FILTER (
           WHERE l.on_date < $1
              OR (l.kind = 'opening' AND l.on_date <= $2)), 0) <> 0
      OR COALESCE(SUM(l.debit)  FILTER (WHERE l.on_date BETWEEN $1 AND $2), 0) <> 0
      OR COALESCE(SUM(l.credit) FILTER (WHERE l.on_date BETWEEN $1 AND $2), 0) <> 0
      OR COALESCE(SUM(l.credit - l.debit) FILTER (WHERE l.on_date <= $2), 0) <> 0
   ORDER BY closing DESC, s.name`;

//  Oraliq berilmasa: shu oyning boshidan bugungacha. Sana noto'g'ri
//  yozilsa ham hisobot ochilishi kerak (izoh: modules/sales.js).
function period(q) {
  const bugun = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const ok = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);
  const to = ok(q.to) || iso(bugun);
  const from = ok(q.from)
    || iso(new Date(Date.UTC(bugun.getUTCFullYear(), bugun.getUTCMonth(), 1)));
  return from <= to ? { from, to } : { from: to, to: from };
}

//  Ishorali saldoni ikki tomonga ajratadi. Musbat — BIZ qarzdormiz,
//  ya'ni HAQDOR tomonda: ta'minotchi passiv hisob. Yig'indi ham tomon
//  bo'yicha qo'shiladi, ishoralar QISQARTIRILMAYDI — biriga 1000
//  qarzmiz, boshqasi 1000 avans bo'lsa «0» ikkalasini ham yashirardi.
const yon = (v) => {
  const n = Number(v) || 0;
  return { credit: n > 0 ? n : 0, debit: n < 0 ? -n : 0 };
};

const SEE = ['purchasing.view', 'purchasing.manage'];

router.get('/debts', need(...SEE), wrap(async (req, res) => {
  const { from, to } = period(req.query);
  const { rows } = await db.query(DEBT_SQL, [from, to, req.query.q || null]);
  for (const r of rows) {
    const o = yon(r.opening), c = yon(r.closing);
    r.opening_debit = o.debit; r.opening_credit = o.credit;
    r.closing_debit = c.debit; r.closing_credit = c.credit;
  }
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  res.json({ from, to, rows,
             total: { opening: sum('opening'), debit: sum('debit'),
                      credit: sum('credit'), closing: sum('closing'),
                      opening_debit: sum('opening_debit'),
                      opening_credit: sum('opening_credit'),
                      closing_debit: sum('closing_debit'),
                      closing_credit: sum('closing_credit') } });
}));

//  Bitta ta'minotchining harakatlari — qator ochilganda. «Qayerdan
//  chiqdi shu raqam» degan savolga javob: qaysi hujjat, qaysi kun.
router.get('/debts/:id', need(...SEE), wrap(async (req, res) => {
  const { from, to } = period(req.query);
  const s = (await db.query(
    `SELECT id, name FROM suppliers WHERE id = $1`, [req.params.id])).rows[0];
  if (!s) return res.status(404).json({ error: "Ta'minotchi topilmadi" });

  const opening = Number((await db.query(
    `SELECT COALESCE(SUM(credit - debit), 0) AS n FROM v_supplier_ledger
      WHERE supplier_id = $1 AND on_date < $2`, [s.id, from])).rows[0].n);
  const { rows } = await db.query(
    `SELECT on_date, kind, note, debit, credit, doc_no, op_id
       FROM v_supplier_ledger
      WHERE supplier_id = $1 AND on_date BETWEEN $2 AND $3
      ORDER BY on_date, op_id
      LIMIT 500`, [s.id, from, to]);
  const jami = rows.reduce((a, r) =>
    ({ debit: a.debit + Number(r.debit), credit: a.credit + Number(r.credit) }),
    { debit: 0, credit: 0 });
  res.json({ supplier: s, from, to, opening, rows,
             total: jami, closing: opening + jami.credit - jami.debit });
}));

// ══════════════════════════════════════════ CHIQIM ORDERI — HUJJAT
//
//  Qarzdorlik lentasida to'lov qatori bosilsa o'sha operatsiya hujjat
//  bo'lib ochiladi — mijozning KIRIM orderi bilan bir xil idiom va
//  bir xil sahifa (`public/kassa-orderi.html`), faqat yo'nalishi
//  teskari: pul korxonadan CHIQADI.
//
//  Ilgari lenta mijozning yo'liga ulangan edi (`/api/sales/payment`)
//  va u `from_kind = 'customer'` bilan qattiq bog'langan — to'lov
//  raqami bosilganda «Hujjat topilmadi» chiqardi. Ustiga ta'minot
//  xodimida savdo huquqi yo'q va sahifa unga umuman ochilmasdi.
//
//  ★ TOMON IKKALASIDA HAM QIDIRILADI: lenta `v_cash_flow` dan
//  o'qiydi va u har operatsiyani IKKI qator qilib ochadi — ya'ni
//  ta'minotchi beruvchi tomonda ham turishi mumkin (qaytarib bergan
//  pul). Bitta tomonni qattiq yozish o'sha qatorni yana topilmas
//  qilardi.
//
//  Sahifa faqat O'QIYDI: operatsiya bu yerdan o'zgarmaydi va kassa
//  qoldig'i ham berilmaydi — u ta'minot xodimining ishi emas.
router.get('/payment/:id', need(...SEE), wrap(async (req, res) => {
  const o = (await db.query(
    `SELECT o.id, o.doc_no, o.op_date, o.currency, o.amount, o.rate,
            o.amount_usd, o.note, o.status, o.from_kind, o.to_kind,
            s.name AS supplier_name, s.region, s.phone AS supplier_phone,
            --  Pul QAYERDAN chiqqan: kassadan yoki podotchyot olgan
            --  xodimning qo'lidan (ombor mudiri bozorda naqd to'laydi).
            COALESCE(fa.name, fw.name, ta.name, tw.name) AS qarshi,
            --  Foyda-zararda qaysi qatorda turgani: «bu to'lov qayerga
            --  yozilgan» degan savol solishtirishda ham beriladi.
            eg.name AS expense_group, ei.name AS expense_item,
            to_char(o.pl_month, 'YYYY-MM') AS pl_month,
            k.name AS kiritgan, k.phone AS kiritgan_phone
       FROM cash_ops o
       JOIN suppliers s ON (o.to_kind   = 'supplier' AND s.id = o.to_id)
                        OR (o.from_kind = 'supplier' AND s.id = o.from_id)
       LEFT JOIN cash_accounts fa ON o.from_kind = 'account' AND fa.id = o.from_id
       LEFT JOIN workers       fw ON o.from_kind = 'worker'  AND fw.id = o.from_id
       LEFT JOIN cash_accounts ta ON o.to_kind   = 'account' AND ta.id = o.to_id
       LEFT JOIN workers       tw ON o.to_kind   = 'worker'  AND tw.id = o.to_id
       LEFT JOIN expense_items ei ON ei.id = o.expense_item_id
       LEFT JOIN expense_groups eg ON eg.code = ei.group_code
       LEFT JOIN workers        k ON k.id = o.created_by
      WHERE o.id = $1`, [req.params.id])).rows[0];
  if (!o) return res.status(404).json({ error: 'Hujjat topilmadi' });
  res.json({ op: o });
}));

//  ─────────────────────────────────────────── RO'YXATNI YUKLAB OLISH
//
//  ★ Ta'minotchi NOMI boshqa fayllarda KALIT bo'lib ishlatiladi: xom
//  ashyo spravochnigida har materialning yonida uning ta'minotchisi
//  yoziladi va import nomi bo'yicha topadi. Nomi bir harf bilan farq
//  qilsa butun fayl to'xtaydi («Ta'minotchi topilmadi»), ya'ni odam
//  bazadagi AYNAN qanday yozilganini ko'ra olishi kerak.
//
//  Ilgari buning yo'li yo'q edi: ro'yxat faqat ekranda turardi va uni
//  ko'chirib yozish xato manbai bo'lardi.
const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

router.get('/suppliers/export', need('purchasing.view', 'purchasing.manage'),
  wrap(async (_req, res) => {
    const { rows } = await db.query(
      `SELECT s.name, s.phone, s.country, s.region,
              c.name AS category, s.inn, s.note,
              CASE WHEN s.active THEN '' ELSE 'faolsiz' END AS holat
         FROM suppliers s
         LEFT JOIN supplier_categories c ON c.code = s.category
        ORDER BY s.active DESC, s.name`);
    const head = ['Nomi', 'Telefon', 'Davlat', 'Region', 'Turi', 'STIR',
                  'Izoh', 'Holati'];
    const body = rows.map((r) => [r.name, r.phone, r.country, r.region,
      r.category, r.inn, r.note, r.holat].map(csvCell).join(';'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition',
      `attachment; filename="taminotchilar-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('\uFEFF' + [head.map(csvCell).join(';'), ...body].join('\r\n') + '\r\n');
  }));

// \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550 GRAFIK \u2014 KIRIM, TO'LOV, QARZ
//
//  \u2605 ZAVOD QARORI (2026-12): savdo grafigining ko'zgusi. Oylar bo'yicha
//  KIRIM (kelgan mol, tayyor mahsulot, davalcha ish haqi; qaytarilgani
//  ayiriladi), TO'LANGAN pul va oy oxiridagi QARZIMIZ. Hammasi qarzdorlik
//  lentasidan (`v_supplier_ledger`) \u2014 Ta'minot \u2192 Qarzdorlik bilan bir xil
//  raqam. Filtr: oy oralig'i va bir yoki bir nechta ta'minotchi.
router.get('/grafik', need(...SEE), wrap(async (req, res) => {
  const ok = (s) => (/^\d{4}-\d{2}$/.test(String(s || '')) ? s : null);
  const b = new Date();
  const to = ok(req.query.to)
    || `${b.getUTCFullYear()}-${String(b.getUTCMonth() + 1).padStart(2, '0')}`;
  let from = ok(req.query.from) || `${to.slice(0, 4)}-01`;
  if (from > to) from = to;
  const [y, m] = to.split('-').map(Number);
  const eng = new Date(Date.UTC(y, m - 36, 1)).toISOString().slice(0, 7);
  if (from < eng) from = eng;
  const ids = String(req.query.supplier_id || '').split(',').map(Number).filter(Boolean);

  const { rows } = await db.query(
    `WITH oy AS (
       SELECT generate_series($1::date, $2::date, interval '1 month')::date AS m),
     lenta AS (
       SELECT l.* FROM v_supplier_ledger l
         JOIN suppliers s ON s.id = l.supplier_id
        WHERE s.active AND ($3::int[] IS NULL OR s.id = ANY($3))),
     aylanma AS (
       SELECT date_trunc('month', on_date)::date AS m,
              SUM(credit - debit) FILTER (WHERE kind NOT IN ('opening', 'payment')) AS kirim,
              SUM(debit - credit) FILTER (WHERE kind = 'payment') AS tolov
         FROM lenta
        WHERE on_date >= $1::date AND on_date < $2::date + interval '1 month'
        GROUP BY 1),
     --  Oy oxiridagi qarzimiz: har ta'minotchining saldosi, faqat biz
     --  QARZDOR bo'lganlari (oldindan to'langani qarzni yashirmasin).
     saldo AS (
       SELECT oy.m, l.supplier_id, SUM(l.credit - l.debit) AS b
         FROM oy JOIN lenta l ON l.on_date < oy.m + interval '1 month'
        GROUP BY 1, 2),
     qarz AS (
       SELECT m, SUM(b) FILTER (WHERE b > 0) AS s FROM saldo GROUP BY 1)
     SELECT to_char(oy.m, 'YYYY-MM') AS oy,
            COALESCE(a.kirim, 0)::numeric(16,2) AS kirim,
            COALESCE(a.tolov, 0)::numeric(16,2) AS tolov,
            COALESCE(q.s, 0)::numeric(16,2)     AS qarz
       FROM oy
       LEFT JOIN aylanma a ON a.m = oy.m
       LEFT JOIN qarz q    ON q.m = oy.m
      ORDER BY oy.m`, [from + '-01', to + '-01', ids.length ? ids : null]);
  const { rows: taminotchilar } = await db.query(
    `SELECT id, name, region FROM suppliers WHERE active ORDER BY name`);
  res.json({ from, to, rows, taminotchilar });
}));

module.exports = router;
