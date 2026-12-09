// ============================================================================
//  DAVALCHA — XOM ASHYO BIZNIKI, ISH ISHLAB CHIQARUVCHINIKI
//
//  ★ ZAVOD QARORI (2026-11; izoh: sql/materials.sql, «DAVALCHA»).
//  Neksus Iso va Neksus TH01 tashqi ishlab chiqaruvchiga beriladi, u
//  kazirok qilib qaytaradi va biz unga faqat donabay ISH HAQI
//  to'laymiz.
//
//    berish     Xom ashyo → «Ishlab chiqaruvchida» (DAVAL) — omborlar
//               aro ko'chirish, FAQAT administrator (modules/materials.js)
//    qabul      DV26-0001: me'yor bo'yicha DAVAL dan xom ashyo
//               ayiriladi, kazirok omborga kiradi (tannarxi = xom ashyo
//               + ish haqi), ta'minotchi qarziga FAQAT ish haqi
//    qaytarish  ortgani DAVAL → Xom ashyo, yana ko'chirish
//
//  Me'yor va narx BAZADA (`toll_products`, `toll_norms`) — kodda
//  kazirok nomi ham, raqam ham yo'q.
// ============================================================================
const express = require('express');
const { db, wrap, audit, eskiSana } = require('../db');
const { need } = require('../auth');

const router = express.Router();

const VIEW   = ['materials.view', 'materials.manage', 'purchasing.view',
                'production.manage'];
const MANAGE = ['materials.manage', 'production.manage'];

const trim = (v) => { const s = String(v ?? '').trim(); return s || null; };
const SANA = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);
const r3 = (x) => Math.round(Number(x) * 1000) / 1000;
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const son = (x) => String(r3(x)).replace('.', ',');

async function davalOmbor(client) {
  return (await client.query(
    `SELECT id, name FROM warehouses WHERE is_toll AND is_active
      ORDER BY sort, id LIMIT 1`)).rows[0] || null;
}

//  Me'yorlar, ombor qoldig'i va ro'yxatlar — sahifa bitta so'rovda oladi.
router.get('/', need(...VIEW), wrap(async (req, res) => {
  const daval = await davalOmbor(db);
  const [prods, sups, whs, mats, stock] = await Promise.all([
    db.query(
      `SELECT p.material_id, m.name, m.uom, p.rate, p.active,
              COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
                'material_id', n.material_id, 'material', nm.name,
                'uom', nm.uom, 'qty', n.qty) ORDER BY nm.name)
                FILTER (WHERE n.material_id IS NOT NULL), '[]') AS norms
         FROM toll_products p
         JOIN materials m ON m.id = p.material_id
         LEFT JOIN toll_norms n ON n.product_id = p.material_id
         LEFT JOIN materials nm ON nm.id = n.material_id
        GROUP BY p.material_id, m.name, m.uom, p.rate, p.active
        ORDER BY p.active DESC, m.name`),
    db.query(`SELECT id, name FROM suppliers WHERE active ORDER BY name`),
    db.query(`SELECT id, name, shop_id FROM warehouses
               WHERE kind = 'material' AND is_active AND NOT is_toll
               ORDER BY sort, name`),
    db.query(`SELECT id, name, uom FROM materials WHERE active ORDER BY name`),
    daval ? db.query(
      `SELECT material_id, material, uom, qty, price, amount
         FROM v_material_stock WHERE warehouse_id = $1 ORDER BY material`,
      [daval.id]) : { rows: [] },
  ]);
  res.json({ daval, products: prods.rows, suppliers: sups.rows,
             warehouses: whs.rows, materials: mats.rows, stock: stock.rows });
}));

//  ★ ME'YOR VA NARX — SAHIFADAN. Kazirok spravochnikda bo'lmasa NOMI
//  bilan yaratiladi (dona): mudir uni ikki sahifada qidirib o'tirmasin.
//  Me'yor to'liq ro'yxat bilan keladi — bo'sh yuborilgani «yo'q».
//  ★ ME'YOR VA ISH HAQI — FAQAT ADMINISTRATOR (zavod qarori, 2026-11):
//  ular qarzni va tannarxni belgilaydi (`sales.fix`).
router.put('/product', need('sales.fix'), wrap(async (req, res) => {
  const rate = Number(req.body.rate);
  if (!Number.isFinite(rate) || rate < 0)
    return res.status(400).json({ error: "Ish haqi noto'g'ri" });
  const norms = (Array.isArray(req.body.norms) ? req.body.norms : [])
    .map((n) => ({ material_id: Number(n.material_id), qty: Number(n.qty) }))
    .filter((n) => n.material_id && n.qty > 0);
  if (!norms.length) return res.status(400).json({ error: "Me'yor yozilmagan" });
  if (new Set(norms.map((n) => n.material_id)).size !== norms.length)
    return res.status(400).json({ error: 'Bitta xom ashyo ikki marta yozilgan' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    let id = Number(req.body.material_id) || null;
    if (!id) {
      const nom = trim(req.body.name);
      if (!nom) throw new Error('Kazirok nomini yozing yoki tanlang');
      const bor = (await client.query(
        `SELECT id FROM materials WHERE lower(name) = lower($1)`, [nom])).rows[0];
      id = bor ? bor.id : (await client.query(
        `INSERT INTO materials (name, uom, created_by) VALUES ($1, 'dona', $2)
         RETURNING id`, [nom, req.user.id])).rows[0].id;
    }
    if (norms.some((n) => n.material_id === id))
      throw new Error("Kazirok o'zining me'yorida turolmaydi");
    await client.query(
      `INSERT INTO toll_products (material_id, rate, active, updated_by, updated_at)
       VALUES ($1, $2, TRUE, $3, NOW())
       ON CONFLICT (material_id) DO UPDATE
         SET rate = EXCLUDED.rate, active = TRUE,
             updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [id, rate, req.user.id]);
    await client.query(`DELETE FROM toll_norms WHERE product_id = $1`, [id]);
    for (const n of norms)
      await client.query(
        `INSERT INTO toll_norms (product_id, material_id, qty) VALUES ($1, $2, $3)`,
        [id, n.material_id, n.qty]);
    await audit(req, { module: 'materials', action: 'toll-norm',
                       entity: 'toll_products', entity_id: id,
                       payload: { rate, norms } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, material_id: id });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Olib tashlash — faqat ro'yxatdan (`active = false`): eski hujjatlar
//  qatori o'z narxi bilan qotgan va tegilmaydi.
router.delete('/product/:id', need('sales.fix'), wrap(async (req, res) => {
  await db.query(`UPDATE toll_products SET active = FALSE WHERE material_id = $1`,
                 [req.params.id]);
  res.json({ ok: true });
}));

router.get('/receipts', need(...VIEW), wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM v_toll_receipts
      WHERE ($1::date IS NULL OR doc_on >= $1)
        AND ($2::date IS NULL OR doc_on <= $2)
      ORDER BY doc_on DESC, id DESC LIMIT 300`,
    [SANA(req.query.from), SANA(req.query.to)]);
  res.json({ rows });
}));

async function nextNo(client) {
  //  `DV` — davalcha. «D» yolg'iz o'zi bo'sh bo'lsa ham ikki harf:
  //  matras `MT`, sanoq `SN` bilan bir xil idiom.
  const prefix = `DV${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM toll_receipts WHERE doc_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

//  O'rtacha kirim narxi — `chiqishNarxi` bilan bir xil manba.
async function narx(client, whId, materialId) {
  const r = (await client.query(
    `SELECT price FROM v_material_stock WHERE warehouse_id = $1 AND material_id = $2`,
    [whId, materialId])).rows[0];
  return r && r.price != null ? Number(r.price) : null;
}

//  ★ QABUL — BITTA HUJJAT, UCH ISH. Ishlab chiqaruvchida xom ashyo
//  YETMASA hujjat saqlanmaydi (kalitdan qat'i nazar): me'yordan ko'p
//  ishlatilgan bo'lsa farq ochiq aytiladi, jimgina minus bo'lmaydi.
router.post('/receipts', need(...MANAGE), wrap(async (req, res) => {
  const items = (Array.isArray(req.body.items) ? req.body.items : [])
    .map((i) => ({ material_id: Number(i.material_id), qty: r3(i.qty) }))
    .filter((i) => i.material_id && i.qty > 0);
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const daval = await davalOmbor(client);
    if (!daval) throw new Error('«Ishlab chiqaruvchida» ombori topilmadi');
    const sup = (await client.query(
      `SELECT id, name FROM suppliers WHERE id = $1 AND active`,
      [req.body.supplier_id])).rows[0];
    if (!sup) throw new Error("Ishlab chiqaruvchi (ta'minotchi) tanlanmagan");
    const wh = (await client.query(
      `SELECT id, name FROM warehouses
        WHERE id = $1 AND kind = 'material' AND is_active AND NOT is_toll`,
      [req.body.warehouse_id])).rows[0];
    if (!wh) throw new Error('Qaysi omborga kirishi tanlanmagan');
    const sana = SANA(req.body.doc_on);
    eskiSana(req, sana);

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('toll_receipt_no'))`);
    const doc_no = await nextNo(client);
    const r = (await client.query(
      `INSERT INTO toll_receipts (doc_no, supplier_id, from_warehouse_id, warehouse_id,
                                  doc_on, note, created_by)
       VALUES ($1,$2,$3,$4,COALESCE($5::date, CURRENT_DATE),$6,$7) RETURNING id`,
      [doc_no, sup.id, daval.id, wh.id, sana, trim(req.body.note), req.user.id])).rows[0];

    //  Avval hammasining xom ashyo ehtiyoji — yetmaganlar BIRDAN aytiladi.
    const kerak = new Map();
    const qatorlar = [];
    for (const it of items) {
      const p = (await client.query(
        `SELECT p.material_id, p.rate, m.name FROM toll_products p
           JOIN materials m ON m.id = p.material_id
          WHERE p.material_id = $1 AND p.active`, [it.material_id])).rows[0];
      if (!p) throw new Error("Bu mahsulotga me'yor yozilmagan");
      const norms = (await client.query(
        `SELECT n.material_id, n.qty, m.name, m.uom FROM toll_norms n
           JOIN materials m ON m.id = n.material_id WHERE n.product_id = $1`,
        [p.material_id])).rows;
      if (!norms.length) throw new Error(`«${p.name}» — me'yor yozilmagan`);
      qatorlar.push({ ...it, p, norms });
      for (const n of norms) {
        const k = kerak.get(n.material_id) || { name: n.name, uom: n.uom, qty: 0 };
        k.qty = r3(k.qty + Number(n.qty) * it.qty);
        kerak.set(n.material_id, k);
      }
    }
    const yetmadi = [];
    for (const [mid, k] of kerak) {
      const bor = Number((await client.query(
        `SELECT qty FROM v_material_stock WHERE warehouse_id = $1 AND material_id = $2`,
        [daval.id, mid])).rows[0]?.qty || 0);
      if (k.qty > bor + 0.0005)
        yetmadi.push(`«${k.name}» — kerak ${son(k.qty)} ${k.uom || ''}, `
                     + `ishlab chiqaruvchida ${son(bor)}`);
    }
    if (yetmadi.length)
      throw new Error("Ishlab chiqaruvchida xom ashyo yetmaydi: " + yetmadi.join('; ')
                      + ". Avval xom ashyoni ko'chiring");

    for (const q of qatorlar) {
      let raw = 0;
      for (const n of q.norms) {
        const qty = r3(Number(n.qty) * q.qty);
        const pr = await narx(client, daval.id, n.material_id);
        raw += pr == null ? 0 : qty * pr;
        await client.query(
          `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id,
                                       moved_on, note, doc_kind, doc_id, worker_id, ccy, price)
           VALUES ($1,$2,'warehouse',$3,'toll',NULL,COALESCE($4::date, CURRENT_DATE),$5,
                   'toll',$6,$7, CASE WHEN $8::numeric IS NULL THEN NULL ELSE 'USD' END, $8)`,
          [n.material_id, qty, daval.id, sana, `${doc_no} · ${q.p.name}`, r.id,
           req.user.id, pr]);
      }
      const rate = Number(q.p.rate);
      //  Tannarx = xom ashyo + ish haqi, donaga.
      const birlik = Math.round((raw + rate * q.qty) / q.qty * 10000) / 10000;
      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id,
                                     moved_on, note, doc_kind, doc_id, worker_id, ccy, price)
         VALUES ($1,$2,'toll',$3,'warehouse',$4,COALESCE($5::date, CURRENT_DATE),$6,
                 'toll',$7,$8,'USD',$9)`,
        [q.material_id, q.qty, sup.id, wh.id, sana, doc_no, r.id, req.user.id, birlik]);
      await client.query(
        `INSERT INTO toll_receipt_lines (receipt_id, material_id, qty, rate, raw_usd)
         VALUES ($1,$2,$3,$4,$5)`, [r.id, q.material_id, q.qty, rate, r2(raw)]);
    }

    const doc = (await client.query(
      `SELECT amount, raw_amount FROM v_toll_receipts WHERE id = $1`, [r.id])).rows[0];
    await audit(req, { module: 'materials', action: 'toll-receipt',
                       entity: 'toll_receipts', entity_id: r.id,
                       payload: { doc_no, supplier: sup.name, warehouse: wh.name,
                                  ish_haqi: doc.amount, xom_ashyo: doc.raw_amount } }, client);
    await client.query('COMMIT');
    res.json({ id: r.id, doc_no, amount: Number(doc.amount),
               raw_amount: Number(doc.raw_amount) });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  O'CHIRILMAYDI, bekor qilinadi: xom ashyo ishlab chiqaruvchiga
//  qaytadi, kazirok ombordan chiqadi, ish haqi qarzdan. Kazirokdan
//  allaqachon talabnoma bilan berilgan bo'lsa bekor qilinmaydi —
//  omborda turganidan ko'p chiqarib bo'lmaydi (kalitdan qat'i nazar).
router.post('/receipts/:id/cancel', need(...MANAGE), wrap(async (req, res) => {
  const note = trim(req.body.note);
  if (!note) return res.status(400).json({ error: 'Sababini yozing' });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query(
      `SELECT id, doc_no, doc_on FROM toll_receipts WHERE id = $1 AND status = 'ok' FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!r) throw new Error('Hujjat topilmadi');
    eskiSana(req, r.doc_on, "O'tgan kungi hujjatni bekor qilishni");
    const chiq = (await client.query(
      `SELECT m.material_id, m.qty, m.to_id, mt.name FROM material_moves m
         JOIN materials mt ON mt.id = m.material_id
        WHERE m.doc_kind = 'toll' AND m.doc_id = $1 AND m.status = 'ok'
          AND m.to_kind = 'warehouse'`, [r.id])).rows;
    for (const q of chiq) {
      const bor = Number((await client.query(
        `SELECT qty FROM v_material_stock WHERE warehouse_id = $1 AND material_id = $2`,
        [q.to_id, q.material_id])).rows[0]?.qty || 0);
      if (Number(q.qty) > bor + 0.0005)
        throw new Error(`«${q.name}» — omborda ${son(bor)} qolgan, hujjatda ${son(q.qty)}: `
          + "bir qismi allaqachon berilgan. Avval o'shani qaytaring");
    }
    await client.query(
      `UPDATE material_moves SET status = 'cancelled'
        WHERE doc_kind = 'toll' AND doc_id = $1`, [r.id]);
    await client.query(
      `UPDATE toll_receipts SET status = 'cancelled', cancelled_by = $2,
              cancelled_at = NOW(), cancel_note = $3 WHERE id = $1`,
      [r.id, req.user.id, note]);
    await audit(req, { module: 'materials', action: 'toll-cancel',
                       entity: 'toll_receipts', entity_id: r.id,
                       payload: { doc_no: r.doc_no, note } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

module.exports = router;
