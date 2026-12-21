// ============================================================================
//  ISHLAB CHIQARISH JURNALI — konveyer konverlari
//
//  Huquqlar:
//    production.view   — jurnalni ko'rish
//    production.entry  — konverni keyingi bo'limga o'tkazish
//    production.manage — konver yaratish, boshlang'ich qoldiq
//    sales.manage      — zakaz raqami, mijoz, narx, chiqish sanasi
// ============================================================================
const express = require('express');
const { db, wrap, audit, today } = require('../db');
const { need, ownOf } = require('../auth');
const notify = require('../notify');
const { resolveShift } = require('./shift');

const router = express.Router();
// Konver yaratish/tahrirlash huquqi. production.manage — marshrut va quvvat
// uchun; kunlik kiritish uchun production.units yetarli.
const UNITS    = ['production.units', 'production.manage'];
const COMMERCE = ['production.units', 'sales.manage', 'production.manage'];

// Rang va mato erkin matn. Bo'sh satr NULL bo'lib yozilsin — aks holda
// taklif ro'yxatida bo'sh qator paydo bo'ladi.
const trim = (v) => {
  const s = String(v ?? '').trim();
  return s || null;
};

// ───────────────────────────────────────────────────────────────── MIJOZLAR
router.get('/customers', need('production.view', 'sales.view'), wrap(async (req, res) => {
  const chans = channelsOf(req);
  //  ★ O'Z MIJOZI — CHEGARA (izoh: erp/auth.js, `ownOf`). Yo'nalish
  //  doirasi bitta menejerni ajratib bermaydi: bitta kanalda bir nechta
  //  menejer ishlaydi va ular bir-birining mijozini ko'rib turardi.
  const own = ownOf(req);
  const [customers, channels, managers] = await Promise.all([
    db.query(`SELECT * FROM v_customer_sales
               WHERE ($1::text[] IS NULL OR channel = ANY($1))
                 AND ($2::int IS NULL OR $2 IN (manager_id, manager2_id))
               ORDER BY name`, [chans, own]),
    db.query(`SELECT * FROM customer_channels ORDER BY sort`),
    //  ★ MENEJER RO'YXATIDA FAQAT SAVDO XODIMI (zavod qarori, 2026-09).
    //  Ilgari butun shtat chiqardi va savdo roli borlar shunchaki
    //  tepada turardi. Zavodning oltmish oltita xodimi kiritilgach bu
    //  ro'yxat ishlatib bo'lmaydigan bo'lib qoldi: menejer tanlash
    //  uchun qorovul, oshpaz va shkurkachining orasidan izlash kerak
    //  edi — ularning hech qaysisi mijozga biriktirilmaydi ham.
    //
    //  Chegara HUQUQDAN chiqadi, lavozimdan emas (4-qoida): savdo
    //  huquqi berilgan xodim ro'yxatda o'zi paydo bo'ladi.
    //
    //  ALLAQACHON BIRIKTIRILGANI ham qoladi — roli keyin olib
    //  tashlangan bo'lsa ham: aks holda eski mijoz kartochkasi
    //  ochilganda menejeri ro'yxatdan tushib, saqlashda JIMGINA
    //  o'chib ketardi. Yonida `is_sales` bo'sh bo'lib keladi va
    //  sahifa uni belgi bilan ko'rsatadi.
    db.query(
      `SELECT w.id, w.name,
              EXISTS (SELECT 1 FROM v_worker_permissions vp
                       WHERE vp.worker_id = w.id AND vp.module = 'sales') AS is_sales
         FROM workers w
        WHERE w.active
          AND (EXISTS (SELECT 1 FROM v_worker_permissions vp
                        WHERE vp.worker_id = w.id AND vp.module = 'sales')
            OR EXISTS (SELECT 1 FROM customers c
                        WHERE w.id IN (c.manager_id, c.manager2_id))
            OR EXISTS (SELECT 1 FROM orders o    WHERE o.manager_id = w.id))
        ORDER BY is_sales DESC, w.name`),
  ]);
  //  ★ ARXIVDAGI MIJOZLAR alohida ro'yxat (izoh: `arxivSababi`).
  //  `v_customer_sales` faqat faolini o'qiydi, shuning uchun jadvalning
  //  o'zidan, doira chegarasi bilan — u yerdan qaytarib yoqiladi.
  const arxiv = await db.query(
    `SELECT c.id, c.name, c.phone, c.region, ch.name AS channel_name,
            m.name AS manager_name
       FROM customers c
       LEFT JOIN customer_channels ch ON ch.code = c.channel
       LEFT JOIN workers m            ON m.id = c.manager_id
      WHERE NOT c.active
        AND ($1::text[] IS NULL OR c.channel = ANY($1))
        AND ($2::int IS NULL OR $2 IN (c.manager_id, c.manager2_id))
      ORDER BY c.name`, [chans, own]);
  res.json({ customers: customers.rows, channels: channels.rows,
             managers: managers.rows, arxiv: arxiv.rows });
}));

//  ★ MIJOZ O'CHIRILMAYDI, ARXIVGA OLINADI (zavod qarori, 2026-10).
//  Unga buyurtma, yuk xati, to'lov va konver bog'langan — qator
//  o'chirilsa qarzdorlik, dalolatnoma va foyda-zarar tarixi buzilardi.
//
//  Arxivdagi mijoz `v_customer_sales` dan tushadi (`WHERE c.active`),
//  ya'ni uning QARZI ham qarzdorlik ro'yxatidan va mijozlar saldosidan
//  jimgina yo'qolardi. Shuning uchun faqat HISOBI YOPIQ mijoz arxivga
//  olinadi: balansi nol, ochiq buyurtmasi, zavodda turgan konveri va
//  qabul qilinmagan qaytarishi yo'q. Sabab NOMI bilan qaytadi —
//  «olib bo'lmaydi» degan javob nima qilish kerakligini aytmasdi.
async function arxivSababi(q, id) {
  const { rows: [r] } = await q.query(
    `SELECT (SELECT balance FROM v_customer_sales WHERE id = $1) AS balance,
            (SELECT COUNT(*)::int FROM orders
              WHERE customer_id = $1 AND status NOT IN ('shipped', 'cancelled')) AS ochiq,
            (SELECT COUNT(*)::int FROM production_units
              WHERE customer_id = $1 AND status IN ('production', 'fg')) AS konver,
            (SELECT COUNT(*)::int FROM cust_returns
              WHERE customer_id = $1 AND status = 'new') AS qaytarish`, [id]);
  const sabab = [];
  if (Number(r.balance)) sabab.push(Number(r.balance) > 0
    ? `qarzi ${Number(r.balance).toFixed(2)} $`
    : `haqdor ${(-Number(r.balance)).toFixed(2)} $ (biz qarzdormiz)`);
  if (r.ochiq) sabab.push(`${r.ochiq} ta buyurtma ochiq`);
  if (r.konver) sabab.push(`${r.konver} ta konver zavodda unga yozilgan`);
  if (r.qaytarish) sabab.push(`${r.qaytarish} ta qaytarish qabul qilinmagan`);
  return sabab.length ? 'Arxivga olib bo\'lmaydi: ' + sabab.join(' · ') : null;
}

router.get('/customers/stats', need('production.view', 'sales.view'), wrap(async (req, res) => {
  //  Kesimlar butun zavod bo'yicha yig'iladi — doirasi bor xodimga
  //  ular berilmaydi: «qaysi kanalda qancha sotildi» degan javob
  //  boshqa menejerlarning raqamini ham ichiga olardi. Bo'sh ro'yxat
  //  sahifani buzmaydi: kartochkalar chizilmaydi, xolos.
  if (ownOf(req)) return res.json({ byChannel: [], byCountry: [],
                                    byRegion: [], byManager: [] });
  const [byChannel, byCountry, byRegion, byManager] = await Promise.all([
    //  Saralash CHIQIB KETGANI bo'yicha: kesimning birinchi savoli
    //  «kim qancha sotdi», kutilayotgani esa undan keyingi gap.
    db.query(`SELECT * FROM v_channel_sales ORDER BY shipped_amount DESC, customers DESC`),
    db.query(`SELECT * FROM v_country_sales ORDER BY shipped_amount DESC, customers DESC`),
    db.query(`SELECT * FROM v_region_sales  ORDER BY shipped_amount DESC, customers DESC`),
    db.query(`SELECT * FROM v_manager_sales ORDER BY shipped_amount DESC, customers DESC`),
  ]);
  res.json({ byChannel: byChannel.rows, byCountry: byCountry.rows,
             byRegion: byRegion.rows, byManager: byManager.rows });
}));

// Bitta mijoz yoki ro'yxatni birdan qabul qiladi (import uchun)
router.post('/customers', need(...COMMERCE), wrap(async (req, res) => {
  //  ★ MIJOZNI HAR MENEJER QO'SHMAYDI (izoh: sql/units.sql). Mijoz
  //  bazasi savdoning o'qi: bitta mijoz ikki-uch nom bilan kirsa qarzi
  //  ham shuncha qismga bo'linib qolardi. Belgi XODIMDA, rolda emas —
  //  `savdo_boshliq` va `sotuvchi` ning huquqlari AYNAN bir xil.
  //  Tekshiruv SERVERDA: tugmani yashirish himoya emas.
  if (!req.user.can_add_customer) {
    const e = new Error('Mijoz qo\'shish huquqi yo\'q \u2014 Xodimlar sahifasida '
      + '\u00abMijoz qo\'shadi\u00bb katagini belgilang');
    e.status = 403; throw e;
  }
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const saved = [];
    for (const it of items) {
      const name = String(it.name || '').trim();
      if (!name) throw new Error('Mijoz nomi majburiy');
      //  ★ DOIRASI BOR XODIM YOZGAN MIJOZ O'ZINIKI bo'ladi. Aks holda
      //  u mijozni kiritadi-yu, saqlangan zahoti ro'yxatdan yo'qolardi:
      //  egasi yo'q mijoz hech kimniki emas. Menejerni boshqa odamga
      //  ko'chirish esa doirasi yo'q xodimning ishi.
      if (ownOf(req)) it.manager_id = req.user.id;
      // Takror kiritilsa yangi qator yaratmaydi — bo'sh maydonlarni to'ldiradi
      const { rows } = await client.query(
        `INSERT INTO customers (name, phone, country, region, channel, manager_id,
                                note, opening_debt, opening_debt_on, manager2_id)
         VALUES ($1,$2, COALESCE($3, 'O''zbekiston'), $4,$5,$6,$7,$8,$9,
                 NULLIF($10::int, $6::int))
         ON CONFLICT (lower(name)) DO UPDATE SET
           phone      = COALESCE(EXCLUDED.phone,      customers.phone),
           country    = COALESCE(EXCLUDED.country,    customers.country),
           region     = COALESCE(EXCLUDED.region,     customers.region),
           channel    = COALESCE(EXCLUDED.channel,    customers.channel),
           manager_id = COALESCE(EXCLUDED.manager_id, customers.manager_id),
           manager2_id = COALESCE(EXCLUDED.manager2_id, customers.manager2_id),
           note       = COALESCE(EXCLUDED.note,       customers.note),
           -- Arxivdagi nom qayta kiritilsa mijoz QAYTADI: aks holda u
           -- «saqlandi» deb turib, ro'yxatda ko'rinmay qolardi.
           active     = true,
           -- Boshlang'ich qarz bir marta kiritiladi. Qayta yuklashda
           -- yozilgani o'chmaydi, faqat bo'sh bo'lsa to'ldiriladi.
           opening_debt    = COALESCE(customers.opening_debt, EXCLUDED.opening_debt),
           opening_debt_on = COALESCE(customers.opening_debt_on, EXCLUDED.opening_debt_on)
         RETURNING id, name, phone, country, region, channel, manager_id`,
        [name, it.phone || null, it.country || null, it.region || null,
         it.channel || null, it.manager_id || null, it.note || null,
         it.opening_debt ?? null, it.opening_debt_on || null,
         //  Ikkinchi menejerni doirasi bor xodim qo'ymaydi (PATCH bilan
         //  bir xil qoida).
         ownOf(req) ? null : (Number(it.manager2_id) || null)]);
      saved.push(rows[0]);
    }
    await client.query('COMMIT');
    res.json(Array.isArray(req.body.items) ? { saved } : saved[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

router.patch('/customers/:id', need(...COMMERCE), wrap(async (req, res) => {
  const { name, phone, country, region, channel, manager_id, note, active,
          opening_debt, opening_debt_on, manager2_id } = req.body;
  //  Arxivga olish — `arxivSababi` dan o'tadi; katakni chizmaslik
  //  himoya emas, API to'g'ridan-to'g'ri ham chaqiriladi.
  if (active === false) {
    const sabab = await arxivSababi(db, req.params.id);
    if (sabab) return res.status(400).json({ error: sabab });
  }
  const { rows } = await db.query(
    `UPDATE customers SET
       name       = COALESCE($2, name),
       phone      = COALESCE($3, phone),
       country    = COALESCE($4, country),
       region     = COALESCE($5, region),
       channel    = COALESCE($6, channel),
       manager_id = COALESCE($7, manager_id),
       note       = COALESCE($8, note),
       active     = COALESCE($9, active),
       -- Qarz NULL bilan o'chirilishi ham kerak: noto'g'ri kiritilgan
       -- raqamni tozalash imkoni bo'lsin. Shuning uchun COALESCE emas —
       -- maydon yuborilgan bo'lsa nima yuborilgan bo'lsa shu yoziladi.
       opening_debt    = CASE WHEN $10::boolean THEN $11::numeric ELSE opening_debt END,
       opening_debt_on = CASE WHEN $10::boolean THEN $12::date    ELSE opening_debt_on END,
       --  ★ IKKINCHI MENEJER (izoh: sql/units.sql). Bo'sh yuborilgani
       --  «tegma» emas, «yo'q» degani; maydon kelmasa tegilmaydi.
       --  Doirasi bor xodim uni o'zgartirmaydi — kim kimga biriktirilishi
       --  doirasi yo'q xodimning ishi (birinchi menejer bilan bir xil).
       manager2_id = CASE WHEN $14::boolean AND $13::int IS NULL
                          THEN NULLIF($15::int, manager_id) ELSE manager2_id END
     WHERE id = $1
       --  Chegara SHU YERDA ham: doirasi bor xodim boshqa menejerning
       --  mijozini id bilan yuborib tahrirlay olmaydi.
       AND ($13::int IS NULL OR $13 IN (manager_id, manager2_id))
     RETURNING id`,
    [req.params.id, name || null, phone || null, country || null, region || null,
     channel || null, manager_id || null, note || null,
     typeof active === 'boolean' ? active : null,
     opening_debt !== undefined,
     opening_debt === '' || opening_debt == null ? null : Number(opening_debt),
     opening_debt_on || null, ownOf(req),
     manager2_id !== undefined, Number(manager2_id) || null]);
  if (!rows[0]) return res.status(404).json({ error: 'Mijoz topilmadi' });
  if (typeof active === 'boolean') {
    await audit(req, { module: 'sales', action: active ? 'unarchive' : 'archive',
                       entity: 'customer', entity_id: req.params.id });
  }
  res.json({ ok: true });
}));

//  ★ ADASHIB KIRITILGAN MIJOZ O'CHIRILADI — faqat IZI YO'Q bo'lsa
//  (zavod qarori, 2026-10). Buyurtmasi, konveri, to'lovi, qaytarishi
//  va boshlang'ich qarzi yo'q mijoz hech qaysi hisobotda turmaydi —
//  uni o'chirish hech narsani buzmaydi, arxivda esa bekorga yotardi.
//  Izi bor mijoz o'chirilmaydi, arxivga olinadi. Huquqi mijoz QO'SHISH
//  bilan bir xil (`can_add_customer`): adashib kiritganini o'sha odam
//  tozalaydi. Doira chegarasi PATCH bilan bir xil.
router.delete('/customers/:id', need(...COMMERCE), wrap(async (req, res) => {
  if (!req.user.can_add_customer) {
    return res.status(403).json({ error: 'Mijozni o\'chirish huquqi yo\'q \u2014 '
      + 'Xodimlar sahifasida \u00abMijoz qo\'shadi\u00bb katagi kerak' });
  }
  const id = Number(req.params.id);
  const { rows: [c] } = await db.query(
    `SELECT id, name, opening_debt FROM customers
      WHERE id = $1 AND ($2::int IS NULL OR $2 IN (manager_id, manager2_id))`,
    [id, ownOf(req)]);
  if (!c) return res.status(404).json({ error: 'Mijoz topilmadi' });
  const { rows: [r] } = await db.query(
    `SELECT (SELECT COUNT(*)::int FROM orders           WHERE customer_id = $1) AS buyurtma,
            (SELECT COUNT(*)::int FROM production_units WHERE customer_id = $1) AS konver,
            (SELECT COUNT(*)::int FROM cust_returns     WHERE customer_id = $1) AS qaytarish,
            (SELECT COUNT(*)::int FROM cash_ops
              WHERE (from_kind = 'customer' AND from_id = $1)
                 OR (to_kind   = 'customer' AND to_id   = $1)) AS tolov`, [id]);
  const iz = [];
  if (r.buyurtma) iz.push(`${r.buyurtma} ta buyurtma`);
  if (r.konver) iz.push(`${r.konver} ta konver`);
  if (r.tolov) iz.push(`${r.tolov} ta kassa operatsiyasi`);
  if (r.qaytarish) iz.push(`${r.qaytarish} ta qaytarish`);
  if (Number(c.opening_debt)) iz.push('boshlang\'ich qarz');
  if (iz.length) {
    return res.status(400).json({ error: 'O\'chirib bo\'lmaydi \u2014 mijozda '
      + iz.join(', ') + ' bor. Arxivga oling: hisobi yopiq bo\'lsa ro\'yxatdan yo\'qoladi, '
      + 'tarixi saqlanadi.' });
  }
  await db.query(`DELETE FROM customers WHERE id = $1`, [id]);
  await audit(req, { module: 'sales', action: 'delete', entity: 'customer',
                     entity_id: id, payload: { name: c.name } });
  res.json({ ok: true });
}));

// ─────────────────────────────────────────────────────────────────── JURNAL
// Saralash klientda emas, serverda: ro'yxat 500 qator bilan cheklangan,
// shuning uchun faqat ko'rinib turgan qatorlarni saralash yolg'on natija
// beradi — "eng qimmat mahsulot" 501-qatorda qolib ketishi mumkin.
//
// Ustun nomi klientdan keladi, shuning uchun ro'yxat qat'iy: SQL ga faqat
// shu jadvaldagi qiymat tushadi.
const SORT = {
  started_on: 'started_on', conveyor_no: 'conveyor_no', order_no: 'order_no',
  product: 'product', product_type: 'product_type', color: 'color',
  fabric: 'fabric', qty: 'qty', section: 'section',
  lak_on: 'lak_on', pack_on: 'pack_on', fg_on: 'fg_on',
  customer_name: 'customer_name', unit_price: 'unit_price',
  total_amount: 'total_amount',
  //  Tashqi so'rovda hisoblanadi (`registerQuery`), view da yo'q.
  booked_qty: 'booked_qty', free_qty: 'free_qty',
};

// Jurnal va Excel bitta so'rovdan chiqadi: ekranda ko'ringan filtr va
// saralash faylda ham aynan shunday bo'lishi kerak, aks holda xodim
// ikkitasini solishtirib chalkashadi.
// Guruh ro'yxati vergul bilan keladi: `group_ids=2,3`. Bitta qiymatli eski
// `group_id` ham qabul qilinadi — havola yoki xatcho'p buzilmasin.
function groupIds(q) {
  const raw = q.group_ids || q.group_id;
  if (!raw) return null;
  const ids = String(raw).split(',').map((x) => Number(x)).filter(Number.isInteger);
  return ids.length ? ids : null;
}

// T/M ombor qoldig'ini konverlardan QAYTA HISOBLAYDI.
//
//  Oldin qoldiq qo'shib-ayirish bilan yuritilardi (+1 kirganda, −1
//  chiqqanda). Har qo'shish bir joyda unutilsa yoki ikki marta bajarilsa,
//  qoldiq konverlardan jimgina ajralib ketardi va buni hech kim sezmasdi.
//
//  Endi konverlar yagona haqiqat: qoldiq ularning yig'indisi. Konveyer
//  raqami zavodning mezoni — qoldiq ham o'sha raqamlardan chiqishi kerak.
async function refreshStock(client, productId) {
  await client.query(
    `INSERT INTO fg_stock (product_id, qty, updated_at)
     SELECT $1, COALESCE(SUM(qty), 0), NOW()
       FROM production_units WHERE product_id = $1 AND status = 'fg'
     ON CONFLICT (product_id) DO UPDATE
       SET qty = EXCLUDED.qty, updated_at = NOW()`, [productId]);
}

// Tsex doirasi. Bo'lim boshlig'ida `scope_shop_id` bor — u faqat o'z
// tsexidagi konverni ko'radi va o'tkazadi. Admin va ishlab chiqarish
// boshlig'ida doira yo'q, ya'ni ro'yxat bo'sh — ular hammasini ko'radi.
// Shu sababli tekshiruv har doim "doira bor bo'lsa" shartidan boshlanadi.
const scopeOf = (req) => {
  const s = req.user?.scope_shop_ids || [];
  return s.length ? s : null;
};

// Savdo yo'nalishi doirasi. Menejerga kanal biriktirilgan bo'lsa — u
// faqat o'sha kanaldagi mijozlarni ko'radi; biriktirilmagan bo'lsa
// hammasini (rahbariyat, administrator). Tsex doirasi bilan bir xil
// mantiq: bu filtr emas, klient o'chira olmaydigan CHEGARA.
const channelsOf = (req) => {
  const c = req.user?.scope_channels || [];
  return c.length ? c : null;
};

//  «Bo'limi yo'q» filtri: `section_id=yoq`. Ro'yxat ham, Excel ham
//  bitta yerdan o'qiydi — ikki joyda yozilsa biri ikkinchisidan
//  ajralib ketardi.
const boshlanmagan = (q) => String(q.section_id || '') === 'yoq';

function registerQuery(q, limit, scope = null) {
  // Bo'sh katak har doim oxirida tursin: saralash sababi — nimadir izlash,
  // "—" esa izlanayotgan narsa emas.
  const col = SORT[q.sort] || 'started_on';
  const way = String(q.dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  return {
    //  BUYURTMADA — konverning nechta donasi mijozga va'da qilingani
    //  (`unit_reservations`). Jurnalga shu sababdan keldi: tsex boshlig'i
    //  10 talik konverni ko'rib «hammasi bo'sh» deb o'ylardi, holbuki
    //  6 tasi allaqachon mijozniki. Bo'sh soni shundan ayiriladi.
    //
    //  View ga qo'shilmadi: `unit_reservations` savdo jadvali va u
    //  migratsiyada `register.sql` dan KEYIN yaratiladi — toza bazada
    //  view uni topa olmasdi (migrate.js dagi tartib).
    text: `SELECT r.*, COALESCE(b.qty, 0)::int AS booked_qty,
                  (r.qty - COALESCE(b.qty, 0))::int AS free_qty
             FROM v_unit_register r
             LEFT JOIN LATERAL (SELECT SUM(x.qty) AS qty
                                  FROM unit_reservations x
                                 WHERE x.unit_id = r.id) b ON true
      -- Jurnal — ISHLAB CHIQARISH jurnali. Ombor qabul qilgan konver
      -- undan chiqadi: u endi ishlab chiqarishning ishi emas. Bekor
      -- qilinganlar ham shunday. Ikkalasini ham status filtri bilan
      -- ataylab so'rab ko'rish mumkin.
      WHERE ($5::text IS NOT NULL OR status NOT IN ('cancelled', 'fg', 'shipped'))
        AND ($1::text IS NULL OR order_no ILIKE '%' || $1 || '%')
        AND ($2::text IS NULL OR conveyor_no ILIKE '%' || $2 || '%')
        AND ($3::int  IS NULL OR customer_id = $3)
        -- Tsex filtri ham JAVOBGAR bo'yicha: «Lak tsexi» tanlanganda
        -- lak bo'limlarida turgan stul chiqmaydi (u stul tsexiniki),
        -- «Stul tsexi» tanlanganda esa lak bo'limlarida turganlari ham
        -- chiqadi. Ekranda kim nimani boshqarsa, jurnalda ham shu.
        AND ($4::int  IS NULL OR owner_shop_id = $4)
        AND ($5::text IS NULL OR status = $5)
        AND ($6::date IS NULL OR started_on >= $6)
        AND ($7::date IS NULL OR started_on <= $7)
        AND ($8::text IS NULL OR product ILIKE '%' || $8 || '%'
             OR sku ILIKE '%' || $8 || '%' OR customer_name ILIKE '%' || $8 || '%')
        -- Guruh: bittasi emas, ro'yxat. Zavod ko'pincha "stuldan tashqari
        -- hammasi" deb qaraydi — bitta qiymat bunga yetmaydi.
        AND ($9::int[] IS NULL OR group_id = ANY($9))
        AND ($10::int  IS NULL OR fason_id = $10)
        -- Tsex doirasi: filtr emas, chegara. Klient uni o'chira olmaydi.
        AND ($11::int[] IS NULL OR owner_shop_id = ANY($11))
        -- "Qayerda" ustuni bo'yicha: tsex tanlangach bo'lim ham tanlanadi
        AND ($12::int   IS NULL OR section_id = $12)
        --  ★ BOSHLANMAGAN — bo'limsiz kiritilgan konver: tasdiqlandi,
        --  raqami bor, lekin hali hech bir bo'limda turmaydi. Ular
        --  jurnalda oddiy qator bo'lib yuradi va besh yuz qator
        --  orasidan ko'z bilan terib olinmasdi — tsex ekranining
        --  tepasida ro'yxati bor, lekin u FAQAT bitta tsexniki.
        --
        --  «Bo'lim» filtrining ichida turadi, chunki savol o'sha:
        --  konver QAYERDA. Tsex tanlanishini talab qilmaydi —
        --  bo'limsiz konverda javobgar tsex bo'sh bo'lishi mumkin
        --  (u marshrutning birinchi qadamidan chiqadi) va ikki filtr
        --  birga qo'yilsa ro'yxat bo'sh chiqardi.
        AND (NOT $13::boolean OR section_id IS NULL)
      ORDER BY ${col} ${way} NULLS LAST, conveyor_no DESC
      LIMIT ${limit}`,
    params: [q.order_no || null, q.conveyor_no || null, q.customer_id || null,
             q.shop_id || null, q.status || null, q.from || null, q.to || null,
             q.q || null, groupIds(q), q.fason_id || null, scope,
             //  `section_id=yoq` — bo'lim EMAS, «bo'limi yo'q» degani.
             //  Alohida parametr yozilmadi: savol bitta va filtr ham
             //  bitta bo'lsin — Excelga chiqarish ham shu yo'ldan o'tadi.
             boshlanmagan(q) ? null : (q.section_id || null),
             boshlanmagan(q)],
  };
}

router.get('/', need('production.view'), wrap(async (req, res) => {
  const { text, params } = registerQuery(req.query, 500, scopeOf(req));
  const { rows } = await db.query(text, params);
  res.json(rows);
}));

// ─────────────────────────────────────────────────────── EXCELGA YUKLAB OLISH
//
//  CSV, chunki xlsx uchun kutubxona kerak bo'lardi — bu yerda esa fayl
//  Excel'da ochilsa bas. Excel'ni to'g'ri ochishi uchun uchta shart:
//    · UTF-8 BOM — bo'lmasa o'zbekcha harflar buziladi
//    · ustun ajratgich `;` — MDH mintaqasidagi Excel shuni kutadi
//    · kasr `,` — o'sha mintaqada raqam aks holda matn bo'lib qoladi
//  Sana YYYY-MM-DD: Excel uni har qanday tilda sana deb taniydi.
const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csvNum = (v) => v == null ? '' : String(v).replace('.', ',');

// Bazadan sana `Date` bo'lib keladi, uni shundayligicha yozsa Excel'ga
// "Sun Sep 06 2026 ..." tushadi. Kun mahalliy qismlardan yig'iladi:
// toISOString() vaqt mintaqasiga qarab sanani bir kunga surib yuborishi
// mumkin, DATE ustunida esa vaqt umuman yo'q.
const pad = (n) => String(n).padStart(2, '0');
const csvDate = (v) => !v ? ''
  : v instanceof Date
    ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
    : String(v).slice(0, 10);

const STATUS_UZ = { production: 'ishlab chiqarishda', fg: 'T/M omborda',
                    shipped: "jo'natilgan", cancelled: 'bekor qilingan' };

// Zahirada sana yo'q — sabab manba ustunida yoziladi. Sananing o'rniga
// so'z qo'yib bo'lmaydi: Excel o'sha ustunni sana deb o'qiydi va bitta
// matn butun ustunni matnga aylantiradi.
const srcCell = (r, src) => src || (r.is_stock ? 'zahira' : '');

const EXPORT_COLUMNS = [
  ['Bosh sana',        (r) => csvDate(r.started_on)],
  ['Konveyer raqami',  (r) => r.conveyor_no],
  ['Zakaz raqami',     (r) => r.order_no],
  ['Maxsulot nomi',    (r) => r.product],
  ['Maxsulot guruhi',  (r) => r.product_type],
  ['Rang',             (r) => r.color || (r.is_stock ? 'zahira' : '')],
  ['Mato',             (r) => r.fabric],
  ['Soni',             (r) => r.qty],
  ['Tsex',             (r) => r.shop],
  ["Bo'lim",           (r) => r.section],
  ['Lak tsehi',        (r) => csvDate(r.lak_on)],
  ['Lak manbasi',      (r) => r.lak_src],
  ['Qadoqlash tsehi',  (r) => csvDate(r.pack_on)],
  ['Qadoqlash manbasi',(r) => srcCell(r, r.pack_src)],
  ['T/M ombor',        (r) => csvDate(r.fg_on)],
  ['T/M manbasi',      (r) => srcCell(r, r.fg_src)],
  ['Mijoz nomi',       (r) => r.customer_name],
  //  Narx va summa jurnalda yo'q — ishlab chiqarish jurnali pul emas,
  //  dona hisobi. Fayl ham ekran bilan bir xil bo'lsin.
  ['Bronda',           (r) => csvNum(r.booked_qty)],
  ["Bo'sh",            (r) => csvNum(r.free_qty)],
  ['Holat',            (r) => STATUS_UZ[r.status] || r.status],
];

router.get('/export', need('production.view'), wrap(async (req, res) => {
  // Ekrandagi ro'yxat 500 qator bilan cheklangan, fayl esa hisobot uchun —
  // unda butun jurnal bo'lishi kerak.
  const { text, params } = registerQuery(req.query, 20000, scopeOf(req));
  const { rows } = await db.query(text, params);

  const head = EXPORT_COLUMNS.map(([name]) => csvCell(name)).join(';');
  const body = rows.map((r) =>
    EXPORT_COLUMNS.map(([, get]) => csvCell(get(r))).join(';'));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="jurnal-${today()}.csv"`);
  res.send('\uFEFF' + [head, ...body].join('\r\n') + '\r\n');
}));

// ══════════════════ ISHLAB CHIQARISH REJASI — SAVDOGA NISBATAN TALAB
//
//  ★ NIMANI ISHLAB CHIQARISH KERAK (zavod qarori, 2026-10). Savol
//  har hafta beriladi va javob uch joyda yotardi: nima sotilgani
//  (chiqib ketgan konverlar), omborda nima turgani (T/M qoldig'i) va
//  yo'lda nima kelayotgani (jurnal). Uchalasini qo'lda qo'shib
//  chiqish kerak edi va natija kim hisoblaganiga qarab boshqacha
//  chiqardi.
//
//  Hisob mahsulot (nomi + turi) bo'yicha, rangsiz — reja rang bilan
//  tuziladigan bo'lsa ham konver RANGSIZ tug'iladi (izoh: CLAUDE.md,
//  «rangi yo'q konver har qanday rangga yaraydi»):
//
//    kunlik savdo   = oxirgi `days` kunda CHIQIB KETGAN dona / days
//    talab          = kunlik savdo × horizon × (1 + safety%)
//    mavjud         = T/M ombordagi BO'SH + horizon ichida tayyor
//                     bo'ladigan BO'SH konver (zahira va boshlanmagan
//                     ham — ular bizniki va buyurtma kutmoqda)
//    kerak          = talab − mavjud (manfiy bo'lsa — nol)
//
//  «Bo'sh» — bronni AYIRGANI: buyurtmaga biriktirilgan dona allaqachon
//  boshqa mijozniki va yangi talabni yopmaydi.
//
//  ★ SAVDO = CHIQIB KETGAN, buyurtma yozilgani emas: buyurtma hali
//  pul ham, mahsulot ham emas (foyda-zarar bilan bir xil o'q).
//
//  ★ VITRINA HISOBGA KIRMAYDI: u savdoga chiqmaydi (izoh: CLAUDE.md,
//  «Vitrina savdoga umuman chiqmaydi»), ya'ni talabni yopmaydi.
//
//  ★ SANA REJADAN: konver qachon omborga tushishi `v_unit_register`
//  dagi `fg_on` dan — fakt → boshliq qo'ygan reja → marshrut. Jurnal
//  va bo'limlar ekrani bilan BIR manba: ikki joyda hisoblansa reja
//  ekrandagi sanaga mos kelmay qolardi. Ufqdan keyin keladigani
//  ALOHIDA ustunda turadi va hisobga qo'shilmaydi.
//
//  Marshruti yo'q mahsulot (matras) zavodda YASALMAYDI — u ham
//  ro'yxatda turadi, lekin «sotib olinadi» belgisi bilan: talab
//  bor, faqat javob ishlab chiqarish emas, xarid.
const REJA = ['production.reports', 'production.manage'];
//  Tur filtri (Excel uchun): `types=Penal,Kamod` — ekrandagi chip
//  tanlovi bilan bir xil, fayl ekrandagi qatorlarni bersin.
const turFiltr = (query) => {
  const t = String(query.types || '').split(',').map((x) => x.trim()).filter(Boolean);
  return t.length ? (r) => t.includes(r.product_type) : () => true;
};
const sonParam = (v, def, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : def;
};

async function talabRejasi(query) {
  const days    = sonParam(query.days, 60, 7, 365);
  const horizon = sonParam(query.horizon, 20, 1, 120);
  const safety  = sonParam(query.safety, 20, 0, 200);
  const { rows } = await db.query(
    `WITH tm AS (SELECT id FROM warehouses WHERE code = 'TM'),
     band AS (SELECT unit_id, SUM(qty)::int AS q
                FROM unit_reservations GROUP BY unit_id),
     sotuv AS (
       SELECT product_id, SUM(qty)::int AS qty
         FROM production_units
        WHERE status = 'shipped'
          AND ship_on >  CURRENT_DATE - $1::int
          AND ship_on <= CURRENT_DATE
        GROUP BY product_id),
     ombor AS (
       SELECT u.product_id,
              SUM(GREATEST(u.qty - COALESCE(b.q, 0), 0))::int AS qty
         FROM production_units u
         LEFT JOIN band b ON b.unit_id = u.id
        WHERE u.status = 'fg'
          AND COALESCE(u.warehouse_id, (SELECT id FROM tm)) = (SELECT id FROM tm)
        GROUP BY u.product_id),
     yol AS (
       SELECT v.product_id,
              SUM(GREATEST(v.qty - COALESCE(b.q, 0), 0))
                FILTER (WHERE v.fg_on IS NULL
                           OR v.fg_on <= CURRENT_DATE + $2::int)::int AS ulguradi,
              SUM(GREATEST(v.qty - COALESCE(b.q, 0), 0))
                FILTER (WHERE v.fg_on > CURRENT_DATE + $2::int)::int AS keyin
         FROM v_unit_register v
         LEFT JOIN band b ON b.unit_id = v.id
        WHERE v.status = 'production'
        GROUP BY v.product_id)
     SELECT p.id AS product_id, p.name AS product, g.name AS product_type,
            g.uom, g.sort AS group_sort,
            (p.route_template_id IS NULL) AS sotib_olinadi,
            COALESCE(s.qty, 0)        AS sold,
            COALESCE(o.qty, 0)        AS fg_free,
            COALESCE(y.ulguradi, 0)   AS wip_due,
            COALESCE(y.keyin, 0)      AS wip_later
       FROM products p
       JOIN product_groups g ON g.id = p.group_id
       LEFT JOIN sotuv s ON s.product_id = p.id
       LEFT JOIN ombor o ON o.product_id = p.id
       LEFT JOIN yol   y ON y.product_id = p.id
      WHERE COALESCE(s.qty, 0) + COALESCE(o.qty, 0)
          + COALESCE(y.ulguradi, 0) + COALESCE(y.keyin, 0) > 0`,
    [days, horizon]);

  const tur = turFiltr(query);
  const out = rows.filter(tur).map((r) => {
    const kunlik = r.sold / days;
    const talab = Math.ceil(kunlik * horizon * (1 + safety / 100));
    const mavjud = r.fg_free + r.wip_due;
    return {
      ...r,
      daily: Math.round(kunlik * 100) / 100,
      demand: talab,
      available: mavjud,
      need: Math.max(0, talab - mavjud),
      //  Mavjud zaxira necha kunga yetadi — savdo bo'lmasa javob yo'q
      cover_days: kunlik > 0 ? Math.floor(mavjud / kunlik) : null,
    };
  });
  //  Eng katta yetishmovchilik tepada, keyin savdosi ko'pi
  out.sort((a, b) => b.need - a.need || b.sold - a.sold
    || a.group_sort - b.group_sort || a.product.localeCompare(b.product));
  return { days, horizon, safety, rows: out };
}

router.get('/demand-plan', need(...REJA), wrap(async (req, res) => {
  res.json(await talabRejasi(req.query));
}));

router.get('/demand-plan/export', need(...REJA), wrap(async (req, res) => {
  const d = await talabRejasi(req.query);
  const head = ['Mahsulot', 'Turi', 'Birligi', `Sotildi (${d.days} kun)`,
                'Kunlik', `Talab (${d.horizon} kun, +${d.safety}%)`,
                "T/M bo'sh", `Yo'lda (${d.horizon} kun ichida)`, 'Keyinroq',
                'Mavjud', 'Ishlab chiqarish kerak', 'Necha kunga yetadi', 'Izoh'];
  const body = d.rows.map((r) => [
    csvCell(r.product), csvCell(r.product_type), csvCell(r.uom),
    r.sold, csvNum(r.daily), r.demand, r.fg_free, r.wip_due, r.wip_later,
    r.available, r.need, r.cover_days ?? '',
    r.sotib_olinadi ? 'sotib olinadi' : ''].join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="ishlab-chiqarish-rejasi-${today()}.csv"`);
  res.send('\uFEFF' + [head.map(csvCell).join(';'), ...body].join('\r\n') + '\r\n');
}));

// ══════════════════ SEKIN AYLANADIGAN ZAXIRA ═══════════════════════════════
//
//  ★ QOTIB TURGAN PUL (zavod qarori, 2026-10). Ishlab chiqarish rejasi
//  «nimadan YETMAYDI» degan savolga javob beradi; teskarisi — «nimadan
//  ORTIQCHA» — unda ko'rinmasdi: savdosi yo'q mahsulotda «Yetadi, kun»
//  katagi bo'sh turardi (nolga bo'lib bo'lmaydi) va 72 ta bo'sh Luxury
//  stul hech qanday belgisiz ro'yxatda yotardi.
//
//  Hisobot BO'SH zaxirani oladi (bron ayirilgan — u mijozniki) va uni
//  savdo tezligi bilan solishtiradi:
//
//    savdo yo'q   davr ichida bitta ham chiqmagan, bo'sh zaxira bor
//    sekin        bo'sh zaxira chegaradan (standart 60 kun) ko'proqqa yetadi
//
//  Manbalar ishlab chiqarish rejasi bilan AYNAN bir xil (T/M bo'sh,
//  ishlab chiqarishdagi bo'sh, chiqib ketgan savdo) — ikki hisobot bitta
//  mahsulot haqida ikki xil raqam aytmasin. Vitrina kirmaydi: u
//  ko'rgazma, savdoga chiqmaydi.
//
//  YOSHI — eng eski bo'sh konver qachondan beri turibdi: omborda
//  `fg_on` dan, ishlab chiqarishda `started_on` dan.
//
//  ★ QIYMAT FAQAT NARX HUQUQI BORGA (`sales.discount`, `cash.view`,
//  `cash.manage`): katalog narxi direktorniki (izoh: «Narx faqat
//  direktorda»). Qolganga raqam umuman kelmaydi — ustunni yashirish
//  himoya emas. Qiymat ULGURJI narxda: zaxira ko'pincha ulgurji
//  ketadi va chakana raqam qotib turgan pulni oshirib ko'rsatardi.
const NARXLI = ['sales.discount', 'cash.view', 'cash.manage'];

async function sekinZaxira(query, narxli) {
  const days  = sonParam(query.days, 60, 7, 365);
  const chega = sonParam(query.cover, 60, 1, 720);
  const { rows } = await db.query(
    `WITH tm AS (SELECT id FROM warehouses WHERE code = 'TM'),
     band AS (SELECT unit_id, SUM(qty)::int AS q
                FROM unit_reservations GROUP BY unit_id),
     sotuv AS (
       SELECT product_id,
              SUM(qty) FILTER (WHERE ship_on > CURRENT_DATE - $1::int
                                 AND ship_on <= CURRENT_DATE)::int AS qty,
              MAX(ship_on) AS oxirgi
         FROM production_units
        WHERE status = 'shipped'
        GROUP BY product_id),
     bosh AS (
       SELECT u.product_id, u.status, u.fg_on, u.started_on,
              GREATEST(u.qty - COALESCE(b.q, 0), 0) AS q
         FROM production_units u
         LEFT JOIN band b ON b.unit_id = u.id
        WHERE (u.status = 'fg'
               AND COALESCE(u.warehouse_id, (SELECT id FROM tm)) = (SELECT id FROM tm))
           OR u.status = 'production'),
     zaxira AS (
       SELECT product_id,
              SUM(q) FILTER (WHERE status = 'fg')::int         AS fg_free,
              SUM(q) FILTER (WHERE status = 'production')::int AS wip_free,
              MIN(fg_on) FILTER (WHERE status = 'fg' AND q > 0)              AS fg_eng_eski,
              MIN(started_on) FILTER (WHERE status = 'production' AND q > 0) AS wip_eng_eski
         FROM bosh GROUP BY product_id)
     SELECT p.id AS product_id, p.name AS product, g.name AS product_type,
            g.uom, g.sort AS group_sort,
            (p.route_template_id IS NULL) AS sotib_olinadi,
            COALESCE(z.fg_free, 0)  AS fg_free,
            COALESCE(z.wip_free, 0) AS wip_free,
            (CURRENT_DATE - z.fg_eng_eski)  AS fg_age,
            (CURRENT_DATE - z.wip_eng_eski) AS wip_age,
            COALESCE(s.qty, 0) AS sold,
            s.oxirgi AS last_ship,
            (CURRENT_DATE - s.oxirgi) AS idle_days,
            p.price_opt
       FROM zaxira z
       JOIN products p ON p.id = z.product_id
       JOIN product_groups g ON g.id = p.group_id
       LEFT JOIN sotuv s ON s.product_id = p.id
      WHERE COALESCE(z.fg_free, 0) + COALESCE(z.wip_free, 0) > 0`,
    [days]);

  const out = [];
  const tur = turFiltr(query);
  for (const r of rows.filter(tur)) {
    const free = r.fg_free + r.wip_free;
    const kunlik = r.sold / days;
    const cover = kunlik > 0 ? Math.floor(free / kunlik) : null;
    const holat = !r.sold ? 'savdo_yoq' : cover >= chega ? 'sekin' : null;
    if (!holat && query.all !== '1') continue;
    const narx = r.price_opt == null ? null : Number(r.price_opt);
    const { price_opt, ...qator } = r;
    out.push({
      ...qator, free, holat,
      daily: Math.round(kunlik * 100) / 100,
      cover_days: cover,
      ...(narxli ? { price_opt: narx,
                     value: narx == null ? null : Math.round(free * narx * 100) / 100 } : {}),
    });
  }
  //  Savdosi yo'q tepada, keyin qotib turgan pul (yoki dona) ko'pi
  const tartib = { savdo_yoq: 0, sekin: 1 };
  out.sort((a, b) => (tartib[a.holat] ?? 2) - (tartib[b.holat] ?? 2)
    || (narxli ? (b.value || 0) - (a.value || 0) : 0)
    || b.free - a.free || a.product.localeCompare(b.product));
  return { days, cover: chega, narxli, rows: out };
}

const narxlimi = (req) => NARXLI.some((p) => req.user.permissions.includes(p));

router.get('/slow-stock', need(...REJA), wrap(async (req, res) => {
  res.json(await sekinZaxira(req.query, narxlimi(req)));
}));

router.get('/slow-stock/export', need(...REJA), wrap(async (req, res) => {
  const d = await sekinZaxira(req.query, narxlimi(req));
  const HOLAT = { savdo_yoq: "savdo yo'q", sekin: 'sekin' };
  const head = ['Holati', 'Mahsulot', 'Turi', 'Birligi', "T/M bo'sh",
                'Omborda, kun', "Ishlab chiqarishda bo'sh", 'Ishlab chiqarishda, kun',
                "Jami bo'sh", `Sotildi (${d.days} kun)`, 'Kunlik',
                'Necha kunga yetadi', 'Oxirgi savdo', 'Savdosiz, kun',
                ...(d.narxli ? ['Ulgurji narx, $', 'Qiymat, $'] : [])];
  const body = d.rows.map((r) => [
    csvCell(HOLAT[r.holat] || ''), csvCell(r.product), csvCell(r.product_type),
    csvCell(r.uom), r.fg_free, r.fg_age ?? '', r.wip_free, r.wip_age ?? '',
    r.free, r.sold, csvNum(r.daily), r.cover_days ?? '',
    r.last_ship || '',
    r.idle_days ?? '',
    ...(d.narxli ? [csvNum(r.price_opt), csvNum(r.value)] : [])].join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="sekin-zaxira-${today()}.csv"`);
  res.send('﻿' + [head.map(csvCell).join(';'), ...body].join('\r\n') + '\r\n');
}));

// ══════════════════ BOSHLANG'ICH QOLDIQ — KIRITILGANLAR ═════════════════════
//
//  ★ «NIMA KIRITILDI» DEGAN SAVOLGA JOY (zavod qarori, 2026-10). Qoldiq
//  kiritiladi, saqlanadi — va shundan keyin uni ko'radigan joy YO'Q edi:
//  tsexga kirgani harakatlar lentasida «bo'limga kirgan» sanasi bilan,
//  omborga kirgani ombor tarixida «omborga kirgan» sanasi bilan turardi,
//  ya'ni ikkalasi ham KIRITILGAN kun bo'yicha emas va bir-biridan alohida.
//  Ma'lumotning o'zi bor edi (`is_opening`, `created_at`, `created_by`).
//
//  Qator — KONVER RAQAMI, bo'lak emas: konver keyin bo'linadi va har
//  bo'lak o'z qatori bilan yangi `created_at` oladi (`clonePart`). Shuning
//  uchun kiritilgan vaqt — bo'laklarning ENG ERTASI, kim — o'sha qatorni
//  yozgan odam. Soni bekor qilinganisiz, ostida esa HOZIR qayerda turgani:
//  tsexda · omborda · chiqib ketgan · bekor.
async function qoldiqKiritilgan(query) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(query.from || '') ? query.from : null;
  const to   = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '') ? query.to : null;
  const kim  = Number(query.worker_id) || null;
  const { rows } = await db.query(
    `WITH g AS (
       SELECT u.conveyor_no,
              MIN(u.created_at) AS kiritildi,
              (ARRAY_AGG(u.created_by ORDER BY u.created_at, u.part))[1] AS by_id,
              (ARRAY_AGG(u.product_id ORDER BY u.created_at, u.part))[1] AS product_id,
              COALESCE(SUM(u.qty) FILTER (WHERE u.status <> 'cancelled'), 0)::int AS qty,
              COALESCE(SUM(u.qty) FILTER (WHERE u.status = 'production'), 0)::int AS tsexda,
              COALESCE(SUM(u.qty) FILTER (WHERE u.status = 'fg'), 0)::int AS omborda,
              COALESCE(SUM(u.qty) FILTER (WHERE u.status = 'shipped'), 0)::int AS chiqdi,
              COALESCE(SUM(u.qty) FILTER (WHERE u.status = 'cancelled'), 0)::int AS bekor
         FROM production_units u
        WHERE u.is_opening
        GROUP BY u.conveyor_no)
     SELECT g.*, p.name AS product, gr.name AS product_type, gr.uom,
            w.name AS by_name
       FROM g
       JOIN products p        ON p.id = g.product_id
       JOIN product_groups gr ON gr.id = p.group_id
       LEFT JOIN workers w    ON w.id = g.by_id
      WHERE ($1::date IS NULL OR g.kiritildi::date >= $1)
        AND ($2::date IS NULL OR g.kiritildi::date <= $2)
        AND ($3::int IS NULL OR g.by_id = $3)
      ORDER BY g.kiritildi DESC, g.conveyor_no
      LIMIT 2000`, [from, to, kim]);
  //  Filtr ro'yxati: boshlang'ich qoldiq kiritgan odamlar, butun shtat emas
  const workers = (await db.query(
    `SELECT DISTINCT w.id, w.name FROM production_units u
       JOIN workers w ON w.id = u.created_by
      WHERE u.is_opening ORDER BY w.name`)).rows;
  return { from, to, rows, workers };
}

const QOLDIQ_KORISH = ['production.manage', 'production.units'];

router.get('/opening-log', need(...QOLDIQ_KORISH), wrap(async (req, res) => {
  res.json(await qoldiqKiritilgan(req.query));
}));

router.get('/opening-log/export', need(...QOLDIQ_KORISH), wrap(async (req, res) => {
  const d = await qoldiqKiritilgan(req.query);
  const vaqt = (t) => {
    const x = new Date(t), p = (n) => String(n).padStart(2, '0');
    return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())} ${p(x.getHours())}:${p(x.getMinutes())}`;
  };
  const head = ['Kiritildi', 'Kim', 'Konver', 'Mahsulot', 'Turi', 'Birligi',
                'Soni', 'Tsexda', 'Omborda', 'Chiqib ketgan', 'Bekor'];
  const body = d.rows.map((r) => [
    vaqt(r.kiritildi), csvCell(r.by_name), csvCell(r.conveyor_no), csvCell(r.product),
    csvCell(r.product_type), csvCell(r.uom), r.qty, r.tsexda, r.omborda,
    r.chiqdi, r.bekor].join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="boshlangich-qoldiq-${today()}.csv"`);
  res.send('﻿' + [head.map(csvCell).join(';'), ...body].join('\r\n') + '\r\n');
}));

// ══════════════════ KONVER PASPORTI — RAQAM BO'YICHA QIDIRUV ═══════════════
//
//  ★ BITTA RAQAM — BUTUN TARIX (zavod qarori, 2026-09). Zavodning eng
//  ko'p beriladigan savoli: «S26-474 qayerda?». Javobi esa bitta joyda
//  emas edi — konver BO'LINADI va bo'laklari uch xil joyda turadi:
//  bir qismi tsexda, bir qismi javonda, bir qismi allaqachon mijozda.
//  Buni bilish uchun jurnalni, ombor qoldig'ini va buyurtmalar
//  ro'yxatini birin-ketin ochib chiqish kerak edi, ustiga bo'laklarni
//  ko'z bilan qo'shish.
//
//  Endi javob BITTA ekranda: 10 tadan 4 tasi T/M omborda, 3 tasi
//  Qarshi Husanga Z26-0117 yuk xati bilan chiqib ketgan, 3 tasi
//  vitrinada. Yig'indi ham shu yerda.
//
//  Sahifa HOLATNI O'ZI HISOBLAMAYDI — server `joy` va `holat`
//  ustunlarini beradi (buyurtmalar ro'yxatidagi `HOLAT` bilan bir xil
//  qoida): ikki joyda yozilgan shart bir kun ajralib ketardi va ekran
//  jurnaldagidan boshqa javob berib qolardi.
//
//  Doira bu yerda CHEGARA EMAS, jurnal bilan bir xil: sotuvchi o'z
//  buyurtmasi qayerda turganini, tsex boshlig'i esa o'zi yasagan
//  konverni ko'rishi kerak. Narx YO'Q — u savdo va kassaniki.
router.get('/track', need('production.view', 'production.entry',
                          'warehouse.view', 'sales.view', 'production.matcheck'),
  wrap(async (req, res) => {
  const no = String(req.query.no || '').trim();
  if (!no) return res.status(400).json({ error: 'Konver raqami yozilmagan' });

  const { rows } = await db.query(
    `SELECT u.id, u.conveyor_no, u.part, u.qty, u.status, u.is_stock,
            u.returned_qty,
            u.started_on, u.color, u.fabric, u.fg_on, u.ship_on,
            u.handover_on, u.order_no,
            sc.name AS section, sh.name AS shop,
            w.name  AS warehouse, w.code AS warehouse_code,
            c.name  AS customer, o.id AS order_id,
            p.name  AS product, g.name AS product_type, g.uom,
            COALESCE(b.qty, 0)::int AS booked,
            COALESCE(b.rows, '[]'::json) AS bron,
            --  Chiqib ketgan konverning buyurtmasi O'ZI chiqmagan bo'lsa
            --  yuk xati yo'q, qarz esa bor — pasport tuzatish tugmasini
            --  shundan chizadi (/unship).
            o.status AS order_status
       FROM production_units u
       JOIN products p        ON p.id = u.product_id
       JOIN product_groups g  ON g.id = p.group_id
       LEFT JOIN sections sc  ON sc.id = u.current_section_id
       LEFT JOIN shops sh     ON sh.id = sc.shop_id
       --  Ombor faqat mahsulot OMBORDA turganda o'qiladi. Ustuni
       --  bo'sh bo'lsa T/M: ustun qo'shilgunga qadar kiritilgan
       --  konverlar shu yerda deb o'qiladi (izoh: CLAUDE.md).
       LEFT JOIN warehouses w ON w.id = COALESCE(u.warehouse_id,
                                  (SELECT id FROM warehouses WHERE code = 'TM'))
                             AND u.status IN ('fg', 'shipped')
       LEFT JOIN customers c  ON c.id = u.customer_id
       --  Chiqib ketgan konverda zakaz raqami MATN bo'lib yoziladi —
       --  yuk xatini ochish uchun buyurtmaning id si kerak.
       LEFT JOIN orders o     ON o.order_no = u.order_no
       LEFT JOIN LATERAL (
         SELECT SUM(r.qty)::int AS qty,
                JSON_AGG(JSON_BUILD_OBJECT(
                  'customer', cc.name, 'qty', r.qty,
                  'order_no', oo.order_no, 'order_id', oo.id,
                  'due_on', oo.due_on) ORDER BY oo.due_on NULLS LAST) AS rows
           FROM unit_reservations r
           JOIN order_items oi ON oi.id = r.order_item_id
           JOIN orders oo      ON oo.id = oi.order_id
           JOIN customers cc   ON cc.id = oo.customer_id
          WHERE r.unit_id = u.id) b ON true
      WHERE upper(u.conveyor_no) = upper($1)
      ORDER BY CASE u.status WHEN 'production' THEN 1 WHEN 'fg' THEN 2
                             WHEN 'shipped' THEN 3 ELSE 4 END, u.id`, [no]);

  if (!rows.length) return res.json({ found: false, conveyor_no: no });

  //  ★ JOY NOMINI SERVER QO'YADI. Bitta qator to'rt xil javobning
  //  bittasi bo'ladi va qaysi biri ekani USTUNLARDAN emas, HOLATDAN
  //  chiqadi — sahifada takrorlansa bir kun ikkalasi ajralib ketardi.
  const joy = (r) => {
    if (r.status === 'cancelled') return 'Bekor qilingan';
    //  Qaytgani o'z bo'lagida turadi — bu qator faqat qolganini aytadi
    if (r.status === 'shipped')   return `Mijozda — ${r.customer || 'nomsiz'}`
      + (r.returned_qty ? ` · ${r.returned_qty} tasi qaytgan` : '');
    if (r.status === 'fg')        return r.warehouse || 'T/M ombor';
    //  Ishlab chiqarishda: bo'limi bo'lsa tsexi bilan, bo'lmasa
    //  «Boshlanmagan» — buyurtmalar ro'yxatidagi bilan bir xil so'z.
    if (!r.section) return 'Boshlanmagan';
    return `${r.section}${r.shop ? ' · ' + r.shop : ''}`;
  };

  //  ★ MIJOZDAN QAYTGANI ikki marta sanalmaydi: chiqib ketgan qator
  //  tarixda o'z sonida qoladi (izoh: sql/warehouse.sql), qaytgan dona
  //  esa yangi bo'lakda turadi. Hisobda chiqqan qatorning QOLGANI olinadi.
  const tirik = rows.filter((r) => r.status !== 'cancelled')
    .map((r) => (r.status === 'shipped'
      ? { ...r, qty: Number(r.qty) - Number(r.returned_qty || 0) } : r));
  const b = rows[0];
  res.json({
    found: true,
    conveyor_no: b.conveyor_no,
    product: b.product, product_type: b.product_type, uom: b.uom,
    color: b.color, fabric: b.fabric, started_on: b.started_on,
    //  Jami — BEKOR QILINGANISIZ: u yasalmagan va hech qayerda yo'q.
    //  Bekor qilingan qator baribir ro'yxatda turadi: «nega 12 emas,
    //  10 ta» degan savolga javob o'sha qatorda.
    total: tirik.reduce((a, r) => a + Number(r.qty || 0), 0),
    //  Uch yig'indi — sarlavhadagi bitta gap: nechtasi hali zavodda,
    //  nechtasi javonda, nechtasi mijozda.
    tsexda: tirik.filter((r) => r.status === 'production')
                 .reduce((a, r) => a + Number(r.qty || 0), 0),
    omborda: tirik.filter((r) => r.status === 'fg')
                  .reduce((a, r) => a + Number(r.qty || 0), 0),
    chiqdi: tirik.filter((r) => r.status === 'shipped')
                 .reduce((a, r) => a + Number(r.qty || 0), 0),
    rows: rows.map((r) => ({ ...r, joy: joy(r) })),
  });
}));

router.get('/orders', need('production.view'), wrap(async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM v_orders ORDER BY started_on DESC`);
  res.json(rows);
}));

// Konveyer raqami: K26-0001 — yil ikki raqam, so'ng yillik tartib raqami.
// Raqam ikki joyda beriladi (taklif va saqlash), shuning uchun format
// shu yerda bir marta yozilgan: ikkisi ajralib ketmasin.
// Tranzaksiya ichidan chaqirilsa o'sha tranzaksiyaning `client` ini uzating.
//  Raqamni zavod beradi (`K26-0041`). Lekin boshlang'ich qoldiqda raqami
//  BO'LMAGAN mahsulotlar bor: ular tizim ishga tushishidan oldin ishlangan
//  va ustalar raqamini bilmaydi.
//
//  Bunday mahsulot raqamsiz qola olmaydi — sifat shikoyati, ishbay oylik
//  va xom ashyo sarfi hammasi raqamga bog'lanadi. Tizim raqam beradi,
//  lekin BOSHQA BOSH HARF bilan: `Q26-0007`. Shunda uni ko'rgan odam
//  darrov biladi — bu raqam mahsulotning ustida yozilmagan, uni tizim
//  qo'ygan. Keyin haqiqiy raqam topilsa, jurnaldan tuzatiladi.
//  Harf va raqam uzunligi TSEXDA turadi (izoh: `sql/register.sql`):
//  stulda `S26-104`, korpusda `K26-0041`. Navbatda turgan so'rovlar ham
//  qaraladi — ikki odam bir vaqtda kiritsa bir xil raqam taklif
//  qilinmasin.
async function nextConveyorNo(client = db, letter = 'K', width = 4) {
  const prefix = `${letter}${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    //  ★ HAR HARFNING O'Z HISOBI. Shart `LIKE 'C26-%'` — ya'ni stol
    //  stuldan, stul korpusdan mustaqil sanaladi: zavod bitta raqamni
    //  ko'rib nechta stol, nechta stul va nechta korpus chiqqanini
    //  biladi. Umumiy hisob bo'lsa raqam shu ma'nosini yo'qotardi.
    //
    //  ★ BOSHLANISH raqami ham bazada (`doc_no_start`, izoh:
    //  sql/sales.sql) — zakaz raqami bilan bir xil idiom: zavod
    //  daftarida hisob boshqa joyda turgan bo'lsa, tizim undan orqada
    //  qolmaydi. Qator yo'q bo'lsa eskicha, mavjud raqamdan davom etadi.
    //  ★ MAXSUS BUYURTMA `Z` bilan — zakaz raqami ham `Z26-` va uning
    //  boshlanish qatori (757) konverga tegmasin: konver 1 dan sanaladi.
    `SELECT GREATEST(
              COALESCE(MAX(n), 0) + 1,
              COALESCE((SELECT first_no FROM doc_no_start
                         WHERE prefix = $2 AND $2 NOT LIKE 'Z%'), 1)
            ) AS n FROM (
       SELECT SUBSTRING(conveyor_no FROM '\\d+$')::int AS n
         FROM production_units WHERE conveyor_no LIKE $1
       UNION ALL
       SELECT SUBSTRING(conveyor_no FROM '\\d+$')::int
         FROM unit_requests
        WHERE conveyor_no LIKE $1 AND status = 'pending') x`,
    [`${prefix}%`, prefix]);
  return prefix + String(rows[0].n).padStart(width, '0');
}

/*  ★ «QACHON TOPSHIRILADI» — BITTA QOIDA, UCH JOYDA ISHLATILADI.
 *
 *  Ekranda har doim bitta sana so'raladi, chunki boshliqning savoli
 *  bitta: keyingi tsexga qachon beraman. Qaysi USTUNGA yozilishini
 *  server hal qiladi — oldinda lak tursa lak sanasi, qadoqlash bo'lsa
 *  qadoqlash, tsex qolmagan bo'lsa T/M ombor.
 *
 *  Uch joy: konver so'rovi (kiritayotganda), tsexdan tsexga qabul
 *  qilish, va boshliqning o'z ekranidagi sana katagi. Uchalasi bir xil
 *  javob berishi shart — aks holda bir joyda qo'yilgan kun ikkinchisida
 *  ko'rinmay qolardi.
 */
async function keyingiTsex(client, productId, stepNo, owner, curShop) {
  return (await client.query(
    `SELECT sh.id, sh.name, sh.milestone, COALESCE(sh.plan_auto, false) AS auto
       FROM v_product_route pr
       JOIN sections sc ON sc.id = pr.section_id
       JOIN shops    sh ON sh.id = sc.shop_id
      WHERE pr.product_id = $1
        AND ($2::int IS NULL OR pr.step_no > $2)
        AND COALESCE($3::int, sc.shop_id) IS DISTINCT FROM $4::int
      ORDER BY pr.step_no LIMIT 1`,
    [productId, stepNo, owner, curShop])).rows[0] || null;
}

//  Sana qaysi ustunlarga yoziladi. Keyingi tsex bo'lmasa — oldinda
//  T/M ombor turadi va sana o'shaniki.
function planUstunlar(milestone, due) {
  const set = [['next_shop_planned_on', due]];
  if (milestone === 'lak')       set.push(['lak_planned_on', due]);
  else if (milestone === 'pack') set.push(['pack_planned_on', due]);
  else                           set.push(['fg_planned_on', due]);
  return set;
}

//  Mahsulot qaysi tsexniki — raqamning harfi ham shundan chiqadi.
//  ★ Guruhniki USTUN, tsexniki zaxira (izoh: sql/register.sql): stol
//  korpus tsexida yuradi, lekin zavod uni «C» bilan yuritadi.
async function noStyleOf(client, productId) {
  const r = (await client.query(
    `SELECT COALESCE(g.no_prefix, sh.no_prefix, 'K') AS letter,
            COALESCE(g.no_width,  sh.no_width,  4)   AS width
       FROM products p
       JOIN product_groups g ON g.id = p.group_id
       LEFT JOIN LATERAL (
         SELECT sc.shop_id FROM v_product_route r
           JOIN sections sc ON sc.id = r.section_id
          WHERE r.product_id = p.id ORDER BY r.step_no LIMIT 1) birinchi ON true
       LEFT JOIN shops sh ON sh.id = COALESCE(g.owner_shop_id, birinchi.shop_id)
      WHERE p.id = $1`, [productId])).rows[0];
  return { letter: r?.letter || 'K', width: Number(r?.width) || 4 };
}

// Rang va mato uchun oldindan spravochnik tuzilmaydi — kiritilganlari
// o'zi yig'iladi va keyingi kiritishda tanlash uchun taklif qilinadi.
// Shunday qilib zavod o'z ranglarini ishlab ketaveradi, ro'yxatni oldindan
// tuzib chiqish kerak bo'lmaydi.
//  Rang va mato ro'yxati «Konver qo'shish» sahifasiga ham kerak, uning
//  egasida esa jurnal yo'q — shuning uchun so'rov huquqi ham qabul
//  qilinadi. Bu spravochnik: unda na narx bor, na mijoz.
router.get('/suggest', need('production.view', 'production.request'),
  wrap(async (_req, res) => {
  //  Ro'yxat BITTA joydan (`palitra.royxat`): olib tashlangan rang
  //  hech qaysi ekranda chiqmasin.
  const { royxat } = require('./palitra');
  const [colors, fabrics] = [await royxat(db, 'color'), await royxat(db, 'fabric')];
  // Har mahsulotning OXIRGI narxi. Qoldiq kiritayotgan xodim yuzlab
  // qatorga bir xil narxni qayta terib chiqmasin — katak o'zi to'ladi,
  // lekin faqat BO'SH bo'lsa: qo'lda yozilgan narx hech qachon
  // almashtirilmaydi, aks holda tuzatish saqlanmay qolardi.
  const prices = await db.query(
    `SELECT DISTINCT ON (product_id) product_id, unit_price
       FROM production_units
      WHERE unit_price IS NOT NULL AND unit_price > 0
      ORDER BY product_id, id DESC`);
  res.json({
    colors, fabrics,
    prices:  Object.fromEntries(prices.rows.map((r) => [r.product_id, Number(r.unit_price)])),
  });
}));

router.get('/next-no', need(...UNITS), wrap(async (_req, res) => {
  res.json({ conveyor_no: await nextConveyorNo() });
}));

/* ============================================================================
 *  ★ KONVER SO'ROVI — tsex boshlig'i yozadi, direktor tasdiqlaydi
 *
 *  Nega alohida jadval va nega ikki bosqich — izoh: `sql/units.sql`.
 *  Bu yerda faqat chegaralar:
 *
 *    · So'rovchi FAQAT o'z tsexining mahsulotiga so'rov yozadi. Qaysi
 *      tsexniki ekani mahsulotdan chiqadi: guruhga javobgar tsex
 *      biriktirilgan bo'lsa — o'sha, aks holda marshrutning birinchi
 *      qadami turgan tsex (izoh: `sql/catalog-groups.sql`).
 *    · So'rovchi o'z tsexining so'rovlarini ko'radi, tasdiqlovchi —
 *      hammasini.
 *    · Tasdiqlash konverni ODATDAGI `createOne()` bilan ochadi: raqam,
 *      harakat yozuvi va jamlanma hisobot bir xil yo'ldan o'tadi.
 * ========================================================================== */
//  ★ Savdo ham shu eshikdan kiradi: stol va stul so'rovini endi
//  FAQAT u yozadi (izoh: `requestOne`). Huquqning O'ZI hech narsa
//  ochmaydi — qaysi mahsulotga kimning qo'li borligi guruhdan
//  chiqadi va tekshiruv bitta joyda turadi.
const REQUEST = ['production.request', 'production.approve', 'sales.manage'];

//  Mahsulot qaysi tsexniki. Javobgar tsex — konverni KIM boshqarayotgani,
//  turgan joyi emas: stul lak tsexining bo'limida ishlansa ham stul
//  tsexiniki bo'lib qoladi.
async function shopOfProduct(client, productId) {
  const r = (await client.query(
    `SELECT COALESCE(g.owner_shop_id,
              (SELECT sc.shop_id FROM v_product_route r
                 JOIN sections sc ON sc.id = r.section_id
                WHERE r.product_id = p.id ORDER BY r.step_no LIMIT 1)) AS shop_id
       FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE p.id = $1`, [productId])).rows[0];
  return r ? r.shop_id : null;
}

//  ★ KEYINGI RAQAMNI TAKLIF QILISH.
//
//  Zavod raqamni o'z daftarida yuritadi, lekin ketma-ketlikni yodda
//  saqlab o'tirish shart emas: sahifa mahsulot tanlangan zahoti
//  keyingisini taklif qiladi. Bu TAKLIF — katak tahrirlanadi va
//  qog'ozdagi raqam boshqa bo'lsa o'sha yoziladi.
router.get('/requests/next-no', need(...REQUEST), wrap(async (req, res) => {
  const pid = Number(req.query.product_id) || null;
  if (!pid) return res.status(400).json({ error: 'Mahsulot tanlanmagan' });
  const { letter, width } = await noStyleOf(db, pid);
  //  Sahifa shu bitta so'rovdan hammasini oladi: taklif qilingan raqam,
  //  keyingi tsexning NOMI (katakning yorlig'i o'sha bo'ladi) va sana
  //  majburiymi. Ikkinchi so'rov yozilmadi.
  const shopId = await shopOfProduct(db, pid);
  const tsex = (await db.query(
    `SELECT COALESCE(plan_auto, false) AS auto FROM shops WHERE id = $1`,
    [shopId])).rows[0];
  const keyingi = await keyingiTsex(db, pid, null, null, shopId);

  //  ★ MUDDAT SAHIFADA HISOBLANMAYDI, shu yerdan keladi. Formula
  //  endi ikkita — korpusda bosqichlar zanjiri, stulda marshrut
  //  qadamlari — va ikkalasini sahifaga ko'chirish nusxani ikkiga
  //  ko'paytirardi. Qoida BITTA joyda: `muddat_zanjir` va `ish_kuni`.
  const boshlanish = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.started_on || ''))
    ? req.query.started_on : null;
  let plan = null;
  if (boshlanish) plan = (await db.query(
    `SELECT z.lak_on, z.pack_on,
            COALESCE(z.fg_on, ish_kuni($2::date, r.steps)) AS fg_on,
            z.fg_on IS NOT NULL AS chain, r.steps
       FROM (SELECT COUNT(*)::int AS steps FROM v_product_route
              WHERE product_id = $3) r
       LEFT JOIN LATERAL muddat_zanjir($1, $3, $2::date) z ON true`,
    [shopId, boshlanish, pid])).rows[0];

  res.json({
    custom_kinds: (await db.query(
      `SELECT code, name FROM custom_kinds WHERE active ORDER BY sort`)).rows,
    conveyor_no: await nextConveyorNo(db, letter, width),
    next_shop:   keyingi?.name || 'T/M ombor',
    plan_required: !tsex?.auto,
    plan,
  });
}));

//  ★ NAVBATDA NECHTA SO'ROV TURIBDI — MENYUDAGI BELGI UCHUN.
//
//  Tasdiqlovchi kun bo'yi so'rovlar sahifasida o'tirmaydi: u jurnalda,
//  hisobotda yoki umuman saytdan tashqarida bo'ladi. Ilgari navbatni
//  BILISH uchun o'sha sahifani ochib ko'rishdan boshqa yo'l yo'q edi va
//  ertalab yozilgan so'rov kechgacha turib qolardi.
//
//  So'rov ATAYLAB yengil: faqat bitta son qaytadi va sahifa uni har
//  daqiqada qayta o'qiydi (izoh: `public/app.js`, `sorovTick`).
//  Tasdiqlamaydigan xodimga nol qaytadi — belgi unga ko'rsatilmaydi:
//  navbat uning ishi emas va har kuni turgan raqamga ko'z o'rganib
//  qolardi.
router.get('/requests/pending', need(...REQUEST), wrap(async (req, res) => {
  if (!req.user.permissions.includes('production.approve'))
    return res.json({ n: 0 });
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM unit_requests WHERE status = 'pending'`);
  res.json({ n: rows[0].n });
}));

router.get('/requests', need(...REQUEST), wrap(async (req, res) => {
  const scope = scopeOf(req);
  //  Tasdiqlovchida doira bo'lmaydi, boshliqda esa bo'ladi. Chegara
  //  SERVERDA: klient `shop_id` yuborsa ham o'z tsexidan chiqa olmaydi.
  const mine = scope && !req.user.permissions.includes('production.approve');
  const { rows } = await db.query(
    //  ★ `plan_auto` VIEW DA EMAS, shu yerda. `v_unit_requests`
    //  `sql/units.sql` da, `shops.plan_auto` esa `sql/register.sql` da
    //  qoʻshiladi — u migratsiyada KEYIN yuradi, yaʻni toza bazada
    //  view oʻsha ustunni topa olmasdi va sayt koʻtarilmasdi.
    `SELECT q.*, COALESCE(sh.plan_auto, false) AS auto,
            --  T/M omborga tushish kuni SERVERDA: korpusda bosqichlar
            --  zanjiri, stulda marshrut qadamlari — sahifa qaysi biri
            --  ekanini bilishi shart emas.
            COALESCE(rq.finish_on, z.fg_on, ish_kuni(q.started_on, q.steps)) AS fg_on,
            rq.finish_on, rq.customer_id AS req_customer_id, rq.showroom,
            rc.name AS req_customer, COALESCE(g.is_custom, false) AS is_custom,
            rq.custom_kinds, rq.custom_qty,
            (SELECT string_agg(k.name || COALESCE(' — ' || x.n || ' ta', ''), ', ' ORDER BY k.sort)
               FROM unnest(rq.custom_kinds, rq.custom_qty) AS x(code, n)
               JOIN custom_kinds k ON k.code = x.code) AS kinds,
            --  ★ QAYSI BUYURTMA UCHUN. Savdo yozgan so'rovda mijoz
            --  allaqachon kutib turadi va tasdiqlovchining birinchi
            --  savoli shu bo'ladi: «bu kimga?» Ilgari javob faqat
            --  izohda, matn bo'lib turardi.
            --
            --  Ustun VIEWGA qo'shilmadi: order_item_id ni sales.sql
            --  qo'shadi va u migratsiyada units.sql dan KEYIN yuradi —
            --  toza bazada view o'sha ustunni topa olmasdi va sayt
            --  ko'tarilmasdi (plan_auto bilan bir xil sabab).
            zak.order_no,
            --  ★ BUYURTMA IZOHI HAM (zavod qarori, 2026-10). Savdo
            --  yozgan so'rovning o'z izohi bo'sh bo'ladi — mijozning
            --  gapini menejer BUYURTMAGA yozadi, tasdiqlovchi esa uni
            --  ko'rmasdan tasdiqlardi. Bo'limlar ekranidagi bron
            --  ro'yxati bilan bir xil ikki maydon (/:id/bron).
            zak.order_note, zak.item_note,
            --  ★ KIM KUTMOQDA (zavod qarori, 2026-10): zakaz raqamining
            --  o'zi javob bermasdi — tasdiqlovchi mijozni bilish uchun
            --  buyurtmani alohida ochishi kerak edi.
            zak.customer_name
       FROM v_unit_requests q
       JOIN unit_requests rq   ON rq.id = q.id
       LEFT JOIN customers rc  ON rc.id = rq.customer_id
       JOIN products pp        ON pp.id = q.product_id
       JOIN product_groups g   ON g.id = pp.group_id
       LEFT JOIN shops sh ON sh.id = q.shop_id
       LEFT JOIN LATERAL (
         SELECT o.order_no, cu.name AS customer_name,
                NULLIF(TRIM(o.note), '')  AS order_note,
                NULLIF(TRIM(oi.note), '') AS item_note
           FROM unit_requests uq
           JOIN order_items oi ON oi.id = uq.order_item_id
           JOIN orders o       ON o.id  = oi.order_id
           LEFT JOIN customers cu ON cu.id = o.customer_id
          WHERE uq.id = q.id) zak ON true
       LEFT JOIN LATERAL muddat_zanjir(q.shop_id, q.product_id, q.started_on) z ON true
      WHERE ($1::text IS NULL OR q.status = $1)
        AND ($2::int[] IS NULL OR q.shop_id = ANY($2))
      ORDER BY (q.status = 'pending') DESC, q.created_at DESC
      LIMIT 300`,
    [req.query.status || null, mine ? scope : null]);
  res.json({ rows, can_approve: req.user.permissions.includes('production.approve') });
}));

//  ★ SO'ROVNING MAZMUNI BITTA JOYDA TEKSHIRILADI: yozishda ham
//  (`requestOne`), tasdiqdan oldingi tahrirda ham (`PATCH /requests/:id`).
//  Ikki nusxa bo'lsa tahrir yozishdagi qoidani chetlab o'tadigan
//  eshik bo'lib qolardi. Topshirish sanasini qaytaradi.
async function sorovTekshir(client, req, it, shopId, yozish = true) {
  //  ★ STOL VA STULNI FAQAT SAVDO SO'RAYDI (zavod qarori, 2026-09).
  //
  //  Bu ikkisi mijozning so'rovi bilan ishlanadi: nechta va qaysi
  //  rangda kerakligini savdo biladi, tsex esa bilmaydi. Ilgari
  //  so'rovni kirituvchi ham, tsex boshlig'i ham yozardi va
  //  zavodda bir xil mahsulot ikki joydan buyurtma qilinardi.
  //
  //  Korpus (sp, penal, kamod) ESKICHA qoladi: uning rejasi
  //  oldindan tuziladi va uni tsex o'zi yuritadi.
  //
  //  Ro'yxat BAZADA (`product_groups.sales_can_request`), kodda
  //  emas — ertaga zavod «endi kamod ham» desa bitta katakcha
  //  belgilanadi (4-qoida). Belgi savdoga IKKINCHI yo'lni ham
  //  ochadi (buyurtma oynasidagi «So'rov yuborish»), ya'ni bitta
  //  qator ikkala eshikni ham boshqaradi.
  const guruh = (await client.query(
    `SELECT COALESCE(g.sales_can_request, false) AS savdoniki,
            COALESCE(g.needs_fabric, false)      AS matoli,
            COALESCE(g.is_custom, false)         AS maxsus,
            g.name
       FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE p.id = $1`, [it.product_id])).rows[0];
  const bor = (...p) => p.some((x) => req.user.permissions.includes(x));
  //  Tahrirda bu savol yo'q: so'rovni KIM yozishi allaqachon hal
  //  bo'lgan, tasdiqlovchida esa savdo huquqi bo'lmasligi mumkin.
  if (!yozish) { /* tahrir */ } else if (guruh?.savdoniki) {
    if (!bor('sales.manage'))
      throw new Error(`${guruh.name} so'rovini savdo bo'limi yozadi`);
  } else if (!bor('production.request', 'production.approve')) {
    throw new Error(`${guruh?.name || 'Bu mahsulot'} so'rovini `
      + `ishlab chiqarish yozadi`);
  }

  //  ★ RANG VA MATO MAJBURIY, YOKI ZAHIRA (zavod qarori, 2026-09).
  //
  //  Rangsiz konver tsexda «qaysi rangga bo'yayman» degan savol
  //  bo'lib turardi va javobini kiritgan odamdan so'rashdan boshqa
  //  yo'l yo'q edi. Lekin rang HAR DOIM ham ma'lum emas: zahiraga
  //  ishlanayotgan mahsulot buyurtma kutadi va rangi mijoz
  //  aytganda tanlanadi.
  //
  //  Shuning uchun majburiylik ZAHIRA belgisi bilan yechiladi:
  //  rangi ma'lum bo'lsa yoziladi, ma'lum bo'lmasa «zahira» deb
  //  belgilanadi. Uchinchi yo'l — rangsiz, lekin zahira ham emas —
  //  aynan o'sha javobsiz savol edi.
  //
  //  Mato faqat MATOSI BOR guruhda (`product_groups.needs_fabric`):
  //  stolda u umuman ishlatilmaydi va majburiy qilinsa stol so'rovi
  //  yozilmay qolardi.
  //
  //  Qoida SAVDO SO'RAYDIGAN guruhga tegadi (stol, stul): rangni
  //  mijozdan savdo eshitadi va u so'rov yozilayotganda ALLAQACHON
  //  ma'lum. Korpusda esa reja oldindan tuziladi va rang keyin,
  //  mijoz chiqqanda ma'lum bo'ladi — u yerda majburiy qilinsa
  //  kundalik kiritish har safar «zahira» ni belgilashga
  //  aylanardi va belgi ma'nosini yo'qotardi. Ikkalasi bitta
  //  katakchadan boshqariladi, ya'ni ertaga kamod ham savdoga
  //  o'tsa rang qoidasi unga O'ZI keladi.
  //  Maxsus buyurtmada rang so'ralmaydi: bitta konverda bir nechta
  //  mebel turadi va tarkibi izohda.
  if (guruh?.savdoniki && !guruh?.maxsus && it.is_stock !== true) {
    const yoq = [
      !trim(it.color) && 'rang',
      guruh?.matoli && !trim(it.fabric) && 'mato',
    ].filter(Boolean);
    if (yoq.length) throw new Error(
      `${yoq.join(' va ')} tanlanmagan — bilinmasa «zahira» deb belgilang`);
  }

  //  ★ RANG VA MATO FAQAT BORIDAN (zavod qarori, 2026-09).
  //
  //  Kiritayotgan xodim yangi rang yoki mato O'YLAB TOPMAYDI: bitta
  //  «Venge» va bitta «venge » (oxirida bo'shliq bilan) ombor
  //  qoldig'ini ikkiga bo'lib yuborardi va savdo ro'yxatida bir xil
  //  rang ikki marta turardi. Yangi rang — zavodning qarori, terish
  //  xatosi emas: u jurnal orqali (`production.units`) kiritiladi.
  //
  //  Solishtirish katta-kichik harfga qaramaydi: ro'yxatdan
  //  tanlangani baribir aynan mos tushadi, bu tekshiruv esa qo'lda
  //  yuborilgan so'rov uchun.
  //  Tekshiruv BITTA joyda (`palitra.tekshir`): yangi rangni faqat
  //  `production.manage` kiritadi, olib tashlangani hech kimga
  //  o'tmaydi.
  const { tekshir } = require('./palitra');
  for (const maydon of ['color', 'fabric'])
    await tekshir(client, req, maydon, it[maydon]);

  //  ★ KEYINGI TSEXGA TOPSHIRISH SANASI MAJBURIY — sanasi
  //  MARSHRUTDAN o'zi chiqmaydigan tsexda (izoh: `sql/register.sql`,
  //  `shops.plan_auto`). Korpusda yo'l uzun va u kunni boshliqdan
  //  boshqa hech kim ayta olmaydi; stulda esa formula o'zi
  //  hisoblaydi va sana so'ralmaydi.
  const tsex = (await client.query(
    `SELECT COALESCE(plan_auto, false) AS auto FROM shops WHERE id = $1`,
    [shopId])).rows[0];
  const keyingi = await keyingiTsex(client, it.product_id, null, null, shopId);
  //  ★ MAXSUS BUYURTMADA tsexdan tsexga o'tish sanasi so'ralmaydi —
  //  faqat mijoz bilan kelishilgan TOPSHIRISH kuni (`finish_on`).
  if (guruh?.maxsus) {
    if (it.is_stock === true)
      throw new Error('Maxsus buyurtma zahiraga ishlanmaydi — mijoz yoki showroom uchun');
    return null;
  }
  const due = String(it.next_on || '').trim() || null;
  if (!tsex?.auto && !due)
    throw new Error(`${keyingi?.name || 'T/M ombor'}ga topshirish sanasi kiritilmagan`);
  return due;
}

//  ★ MAXSUS BUYURTMANING UCH SAVOLI — bitta joyda: yozishda ham,
//  tahrirda ham. Boshqa guruhga hech narsa qaytarmaydi.
//  Faqat ro'yxatdagi (faol) tur qabul qilinadi — qo'lda yozilgani emas.
//  ★ HAR TURNING SONI (zavod qarori, 2026-11): `custom_items`
//  [{code, qty}] — eshik 5, ofis mebeli 2. Eski shakl (`custom_kinds`,
//  faqat kodlar) ham o'qiladi, soni bo'sh qoladi.
async function turlar(client, it, sonKerak = false) {
  const items = Array.isArray(it.custom_items)
    ? it.custom_items.map((x) => ({ code: String(x?.code || '').trim(),
                                    qty: x?.qty == null || x?.qty === '' ? null : Number(x.qty) }))
    : (Array.isArray(it.custom_kinds) ? it.custom_kinds : [])
        .map((c) => ({ code: String(c || '').trim(), qty: null }));
  const arr = items.filter((x) => x.code);
  if (!arr.length) return { kinds: [], qtys: [] };
  const { rows } = await client.query(
    `SELECT code FROM custom_kinds WHERE active AND code = ANY($1) ORDER BY sort`,
    [arr.map((x) => x.code)]);
  if (rows.length !== new Set(arr.map((x) => x.code)).size)
    throw new Error('Noma\'lum mahsulot turi');
  const qtys = rows.map((r) => arr.find((x) => x.code === r.code).qty);
  for (const q of qtys) {
    if (q == null) { if (sonKerak) throw new Error('Har turning sonini kiriting'); continue; }
    if (!Number.isInteger(q) || q <= 0) throw new Error('Turning soni butun musbat son bo\'lsin');
  }
  return { kinds: rows.map((r) => r.code),
           qtys: qtys.some((q) => q != null) ? qtys : null };
}

//  `yangi` — yangi so'rov: mahsulot faqat umumiy «Maxsus buyurtma»
//  (sku MAXSUS) va konver bitta — summa umumiy, tarkib turlarda.
async function maxsusTekshir(client, it, orderItemId = null, yangi = false) {
  const g = (await client.query(
    `SELECT COALESCE(g.is_custom, false) AS maxsus, p.sku
       FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE p.id = $1`, [it.product_id])).rows[0];
  const bosh = { finish_on: null, customer_id: null, showroom: false, kinds: null, qtys: null };
  if (!g?.maxsus) return bosh;
  const sana = /^\d{4}-\d{2}-\d{2}/.test(String(it.finish_on || ''))
    ? String(it.finish_on).slice(0, 10) : null;
  if (orderItemId) {
    const k = await turlar(client, it);
    return { ...bosh, finish_on: sana, kinds: k.kinds.length ? k.kinds : null, qtys: k.qtys };
  }
  if (yangi && g.sku !== 'MAXSUS')
    throw new Error('Maxsus buyurtma «Maxsus buyurtma» mahsuloti bilan ochiladi — turi pastda tanlanadi');
  if (yangi && Number(it.qty) !== 1)
    throw new Error('Maxsus buyurtma — bitta konver: soni turlarda yoziladi');
  if (!sana) throw new Error('Topshirish sanasi kiritilmagan — mijoz bilan kelishilgan kun');
  if (it.started_on && sana < String(it.started_on).slice(0, 10))
    throw new Error('Topshirish sanasi boshlanishdan oldin');
  const showroom = it.showroom === true;
  const cid = Number(it.customer_id) || null;
  if (!showroom && !cid) throw new Error('Kimga: mijozni yoki showroomni tanlang');
  if (cid && !(await client.query(`SELECT 1 FROM customers WHERE id = $1`, [cid])).rowCount)
    throw new Error('Mijoz topilmadi');
  const k = await turlar(client, it, yangi);
  if (!k.kinds.length)
    throw new Error('Nima ishlab chiqariladi — eshik, horeca, oshxona yoki ofis mebelini tanlang');
  return { finish_on: sana, customer_id: showroom ? null : cid, showroom,
           kinds: k.kinds, qtys: k.qtys };
}

//  ★ SO'ROV YOZILADIGAN YAGONA JOY.
//
//  Uni IKKI yo'l ishlatadi: tsex boshlig'ining «Konver qo'shish»
//  sahifasi va savdoning buyurtma ekranidagi «Ishlab chiqarishga
//  so'rov» tugmasi. Ikkiga bo'linsa raqam berish, rang tekshiruvi va
//  muddat qoidasi bir kun bir-biridan ajralib ketardi — bitta yo'lda
//  tuzatilgani ikkinchisida eskiligicha qolardi.
//
//  `scope` — tsex doirasi (savdoda yo'q), `orderItemId` esa
//  buyurtmaning qatori: tasdiqlangach konver o'sha qatorga O'ZI
//  biriktiriladi (izoh: `/requests/:id/approve`).
async function requestOne(client, req, it, scope = null, orderItemId = null) {
    if (!it.product_id) throw new Error('Mahsulot tanlanmagan');
    //  ★ BITTA RAQAM — BIR NECHTA RANG (zavod qarori, 2026-11).
    //  10 talik konverning 5 tasi bir rangda, 5 tasi boshqasida
    //  bo'ladi va raqami BITTA. `lines` — rang qatorlari: har biri
    //  o'z soni, rangi va matosi bilan ALOHIDA so'rov qatori bo'ladi,
    //  raqami esa umumiy. Tasdiqlashda hammasi birga ochiladi va
    //  bo'laklar (`part`) bo'lib turadi — konver bo'linishi bilan bir
    //  xil idiom.
    const qatorlar = Array.isArray(it.lines) && it.lines.length
      ? it.lines.map((l) => ({ qty: l.qty, color: l.color, fabric: l.fabric }))
      : [{ qty: it.qty, color: it.color, fabric: it.fabric }];
    if (qatorlar.length > 1 && orderItemId)
      throw new Error('Buyurtma qatoriga bitta rang so\'raladi');
    if (qatorlar.length > 1 && it.is_stock === true)
      throw new Error('Zahirada rang tanlanmaydi — bitta qator yetarli');
    for (const l of qatorlar)
      if ((Number(l.qty) || 0) <= 0) throw new Error('Soni kiritilmagan');
    const kalit = (l) => `${trim(l.color) || ''}|${trim(l.fabric) || ''}`.toLowerCase();
    if (new Set(qatorlar.map(kalit)).size < qatorlar.length)
      throw new Error('Bir xil rang ikki qatorda — sonini bitta qatorga yozing');
    const qty = qatorlar.reduce((a, l) => a + Number(l.qty), 0);

    //  ★ RAQAMNI TIZIM QO'YADI, XODIM EMAS (zavod qarori, 2026-09).
    //
    //  Ilgari raqam so'rovda QO'LDA yozilardi va majburiy edi: zavod
    //  uni o'z daftarida yuritardi, tizim esa faqat taklif qilardi.
    //  Ikki daftar ikki xil hisob yuritardi — kimdir taklifni
    //  qabul qilmay o'zinikini yozsa, ketma-ketlikda teshik qolardi
    //  yoki bir xil raqam ikki mahsulotda turardi. Endi hisob BITTA
    //  joyda: kelgan qiymat e'tiborga olinmaydi.
    //
    //  Harfi mahsulotdan chiqadi (`noStyleOf`): stol C, stul S,
    //  sp/penal/kamod K — qaysi tsexniki ekani guruh va marshrutdan
    //  o'qiladi, kodga yozilmaydi.
    const { letter, width } = await noStyleOf(client, it.product_id);
    const no = await nextConveyorNo(client, letter, width);

    //  Band raqam SHU YERDA tutiladi, tasdiqlashda emas: aks holda
    //  so'rov navbatda turib, direktor bosganda yiqilardi va sababi
    //  unga ko'rinmasdi. Raqamni endi tizim qo'yadi, ya'ni bu
    //  tekshiruv kundalik ishda ishlamaydi — lekin eski bazada
    //  qo'lda yozilgan raqam turgan bo'lishi mumkin va o'shanda
    //  ketma-ketlik ustiga tushib qolardi.
    //
    //  ★ XABAR KIM USHLAB TURGANINI AYTADI. «Raqam band» ning o'zi
    //  yetarli emas edi: raqamni bo'shatish ikki xil ish — navbatdagi
    //  so'rovni yozgan odam O'ZI bekor qiladi, ochilgan konverga esa
    //  jurnal kerak. Xabar qaysi biri ekanini aytmasa, xodim har
    //  safar so'rab yurishi kerak bo'lardi.
    const band = (await client.query(
      `SELECT 'unit' AS qayerda, u.conveyor_no,
              p.name AS mahsulot, NULL::text AS kim
         FROM production_units u
         JOIN products p ON p.id = u.product_id
        WHERE u.conveyor_no = $1 AND u.status <> 'cancelled'
        UNION ALL
       SELECT 'request', q.conveyor_no, p.name, w.name
         FROM unit_requests q
         JOIN products p  ON p.id = q.product_id
         LEFT JOIN workers w ON w.id = q.created_by
        WHERE q.conveyor_no = $1 AND q.status = 'pending'
        LIMIT 1`, [no])).rows[0];
    if (band) throw new Error(band.qayerda === 'request'
      ? `«${no}» raqami navbatdagi so'rovda band `
        + `(${band.mahsulot}${band.kim ? ', ' + band.kim : ''}) — `
        + `o'sha so'rov bekor qilinsa bo'shaydi`
      : `«${no}» raqami ochilgan konverda band (${band.mahsulot}) — `
        + `jurnaldan tuzatiladi`);

    const shopId = await shopOfProduct(client, it.product_id);
    if (scope && (!shopId || !scope.includes(shopId)))
      throw new Error('Bu mahsulot boshqa tsexniki');

    let due = null;
    for (const l of qatorlar)
      due = await sorovTekshir(client, req, { ...it, ...l }, shopId);

    //  Bo'lim berilsa marshrutda borligi tekshiriladi — `createOne()`
    //  dagi bilan bir xil qoida. Tasdiqlash paytida emas, SHU YERDA:
    //  xato bo'lim bilan yozilgan so'rov direktorning ro'yxatiga
    //  chiqib, o'sha yerda yiqilardi.
    if (it.section_id) {
      const ok = (await client.query(
        `SELECT 1 FROM v_product_route WHERE product_id = $1 AND section_id = $2`,
        [it.product_id, it.section_id])).rowCount;
      if (!ok) throw new Error('Tanlangan bo\'lim bu mahsulot marshrutida yo\'q');
    }

    //  ★ MAXSUS BUYURTMA (zavod qarori, 2026-11): topshirish kuni,
    //  kimga (mijoz yoki showroom) va tarkibi — uchalasi majburiy.
    //  Buyurtmadan kelganda mijoz va sana buyurtmaning O'ZIDA turadi.
    const mx = await maxsusTekshir(client, it, orderItemId, true);

    const ids = [];
    for (const l of qatorlar) ids.push((await client.query(
      `INSERT INTO unit_requests
         (product_id, qty, color, fabric, started_on, section_id, note,
          shop_id, created_by, conveyor_no, is_stock, next_on, order_item_id,
          finish_on, customer_id, showroom, custom_kinds, custom_qty)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [it.product_id, Number(l.qty), trim(l.color), trim(l.fabric),
       it.started_on || null, it.section_id || null, it.note || null,
       shopId, req.user.id, no, it.is_stock === true, due,
       orderItemId, mx.finish_on, mx.customer_id, mx.showroom, mx.kinds,
       mx.qtys])).rows[0].id);
  //  Izoh xabarga ham chiqadi: tasdiqlovchi telefonda o'qiydi va
  //  sahifani ochmasdan qaror qiladi (izoh: pastda, `notify.queue`).
  return { id: ids[0], ids, no, qty,
           ranglar: qatorlar.length > 1
             ? qatorlar.map((l) => `${l.qty} ${[trim(l.color), trim(l.fabric)]
                 .filter(Boolean).join(' · ') || 'rangsiz'}`).join(', ') : null,
           note: it.note ? String(it.note).trim() : null };
}

router.post('/requests', need(...REQUEST), wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  if (!items.length) return res.status(400).json({ error: 'Qator yo\'q' });
  const scope = scopeOf(req);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    //  Raqamni endi tizim qo'yadi, ya'ni ketma-ketlik SHU YERDA
    //  hisoblanadi — ikki odam bir vaqtda yozsa ikkalasiga ham bitta
    //  raqam chiqib qolardi. Qulf tasdiqlashdagi bilan bir xil nomda.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('conveyor_no'))`);
    const created = [];
    for (const it of items) created.push(await requestOne(client, req, it, scope));
    await audit(req, { module: 'production', action: 'request', entity: 'unit_requests',
                       entity_id: created.length, payload: { count: created.length } }, client);

    //  ★ TASDIQLOVCHIGA XABAR. Navbat ekranda belgi bo'lib ham turadi
    //  (`/requests/pending`), lekin belgi faqat sayt ochiq bo'lganda
    //  ko'rinadi — direktor esa kun bo'yi saytda o'tirmaydi va so'rov
    //  u kirib ko'rmaguncha yotib qolardi.
    //
    //  Xabar NAVBATGA qo'yiladi, Telegramga shu yerdan yuborilmaydi:
    //  API javobi Telegramning javobini kutmasligi kerak — bot javob
    //  bermasa so'rov yozish ham to'xtab qolardi (izoh: erp/notify.js).
    //  Yuboruvchi `erp/server.js` da, tokeni bo'lmasa navbat shunchaki
    //  to'lib turaveradi va hech narsa buzilmaydi.
    await notify.queue({
      permission_code: 'production.approve',
      module: 'production', kind: 'unit_request',
      title: `${created.length} ta konver tasdiq kutmoqda`,
      //  ★ IZOH XABARGA HAM CHIQADI (zavod qarori, 2026-10). Xodim
      //  «mato mijozникиdan», «shoshilinch» deb yozadi va aynan shu
      //  gap qarorga ta'sir qiladi — tasdiqlovchi esa telefonda
      //  faqat raqam va donani ko'rardi, ya'ni izohni o'qish uchun
      //  kompyuterga borishi kerak edi.
      body: created.map((c) => `${c.no} · ${c.qty} ta`
            + (c.ranglar ? ` (${c.ranglar})` : '')
            + (c.note ? `\n   ${c.note}` : '')).join('\n')
            + `\n\nKim so'radi: ${req.user.name}`,
    }, client);

    await client.query('COMMIT');
    res.json({ created: created.flatMap((c) => c.ids) });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

//  ★ TASDIQLASH KONVERNI OCHADI.
//
//  So'ralgani AYNAN o'sha holida ochiladi: soni ham, rangi ham
//  o'zgartirilmaydi. Tasdiqlovchi boshqacha xohlasa rad etadi va sababini
//  yozadi — aks holda boshliq nima so'raganini, direktor nima ochganini
//  keyin solishtirib bo'lmasdi.
router.post('/requests/:id/approve', need('production.approve'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    //  Ikki odam bir vaqtda tasdiqlasa ikkita konver ochilardi: qator
    //  qulflanadi va holati qayta o'qiladi.
    const q = (await client.query(
      `SELECT * FROM unit_requests WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!q) throw new Error('So\'rov topilmadi');
    if (q.status !== 'pending') throw new Error('Bu so\'rov allaqachon hal qilingan');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('conveyor_no'))`);
    //  ★ BITTA RAQAMNING HAMMA RANG QATORI BIRGA OCHILADI (zavod
    //  qarori, 2026-11): bitta konver — bitta qaror. Biri ochilib,
    //  ikkinchisi navbatda qolsa raqam yarmi jurnalda, yarmi so'rovda
    //  turardi.
    const guruh = [q, ...(q.conveyor_no ? (await client.query(
      `SELECT * FROM unit_requests
        WHERE conveyor_no = $1 AND id <> $2 AND status = 'pending'
        ORDER BY id FOR UPDATE`, [q.conveyor_no, id])).rows : [])];
    const jamiQty = guruh.reduce((a, g) => a + Number(g.qty), 0);
    let u0 = null;
    for (let qi = 0; qi < guruh.length; qi++) {
      const q = guruh[qi];
      const id = q.id;
      //  So'rov o'tgan oyda yozilib, oy yopilgandan keyin tasdiqlansa —
      //  konver BUGUN boshlanadi (izoh: sql/oy-qulf.sql).
      const boshi = (await client.query(`SELECT oy_yopiq($1::date) AS y`,
        [q.started_on])).rows[0].y ? null : q.started_on;
      const u = await createOne(client, req, {
        product_id: q.product_id, qty: q.qty, color: q.color, fabric: q.fabric,
        started_on: boshi, section_id: q.section_id,
        entered_section_on: boshi, note: q.note,
        //  So'ralgan raqam bilan ochiladi. Bo'sh bo'lsa (ustun
        //  qo'shilgunga qadar yozilgan so'rov) tizim o'zi beradi.
        conveyor_no: q.conveyor_no,
        //  Rang qatorining ikkinchisi — o'sha raqamning keyingi bo'lagi.
        qism: qi > 0,
        //  Zahira belgisi ham so'rovdan keladi: buyurtmasiz ishlanayotgani
        //  kiritayotgan odamga boshidan ma'lum.
        is_stock: q.is_stock,
      });

      //  ★ MAXSUS BUYURTMA: kelishilgan kun T/M omborga topshirish
      //  rejasiga, mijoz konverga, showroom belgisi ham.
      if (q.finish_on || q.customer_id || q.showroom || q.custom_kinds) {
        await client.query(
          `UPDATE production_units
              SET fg_planned_on = COALESCE($2::date, fg_planned_on),
                  customer_id   = COALESCE($3, customer_id),
                  showroom      = $4,
                  custom_kinds  = COALESCE($5, custom_kinds),
                  custom_qty    = COALESCE($6, custom_qty)
            WHERE id = $1`, [u.id, q.finish_on, q.customer_id, q.showroom === true,
                             q.custom_kinds, q.custom_qty]);
      }

      //  Kiritayotganda qo'yilgan «keyingi tsexga topshirish» sanasi
      //  konverga ko'chadi — qaysi ustunga ekanini bitta qoida hal qiladi.
      if (q.next_on) {
        const keyingi = await keyingiTsex(client, q.product_id, null, null, q.shop_id);
        const set = planUstunlar(keyingi?.milestone, q.next_on);
        await client.query(
          `UPDATE production_units SET ${
            set.map((c, i) => `${c[0]} = $${i + 2}::date`).join(', ')} WHERE id = $1`,
          [u.id, ...set.map((c) => c[1])]);
      }

      //  ★ SAVDODAN KELGAN SO'ROV BO'LSA — KONVER O'SHA QATORGA O'ZI
      //  BIRIKTIRILADI (`order_item_id`, izoh: `sql/sales.sql`).
      //
      //  Tugmani menejer buyurtma ekranidan bosgan va uning savoli bitta:
      //  mijozga shu mahsulot chiqadimi. Bron qo'lda qoldirilsa u har
      //  kuni so'rovlar ro'yxatini ochib, tasdiqlanganini kutib o'tirardi
      //  — keyin esa tasdiqlangan konverni jurnaldan qidirib topardi.
      //
      //  Soni QATOR YOPILMAGANI bilan cheklanadi: so'rov yozilgandan
      //  keyin o'sha qatorga boshqa konver biriktirilgan bo'lishi mumkin
      //  va o'shanda buyurtma keragidan ko'p mahsulotni ushlab turardi.
      //
      //  Chiqish sanasi TEKSHIRILMAYDI (`assertMuddat`): konver aynan shu
      //  buyurtma uchun so'ralgan va menejer buni bilib so'ragan — bu
      //  yerda rad etish tasdiqlashning O'ZINI yiqitardi.
      //  ★ YOPILGAN BUYURTMAGA BIRIKTIRILMAYDI (zavod qarori, 2026-10).
      //  So'rov bugun yoziladi, tasdiq esa ertaga keladi — oradagi kunda
      //  buyurtma chiqib ketgan yoki bekor qilingan bo'lishi mumkin.
      //  Shart yo'q edi va natijasi ekranda ko'rindi: buyurtma «Chiqib
      //  ketdi» bo'lib turar, ichida esa tsexda yurgan konverning TIRIK
      //  broni bo'lardi. Ikki zarari bor edi. Birinchisi — konver
      //  BAND bo'lib qolardi: u mijozga allaqachon berilgan buyurtmani
      //  kutib turar va boshqa buyurtmaga taklif qilinmasdi. Ikkinchisi
      //  — «Qaysi konver chiqdi» kartochkasi o'sha tirik bronni
      //  ko'rsatib, HAQIQATDA chiqqan konverlarni yashirardi.
      //
      //  So'rovning O'ZI tasdiqlanaveradi va konver ochiladi: tsex
      //  mahsulotni allaqachon rejaga olgan va tasdiqni rad etish
      //  ishlab chiqarishni to'xtatardi — u zahira bo'lib qoladi,
      //  savdo esa kerak bo'lsa qo'lda biriktiradi.
      if (q.order_item_id) {
        const kerak = (await client.query(
          `SELECT i.qty - COALESCE(SUM(r.qty), 0) AS qoldi
             FROM order_items i
             JOIN orders o ON o.id = i.order_id
                          AND o.status NOT IN ('shipped', 'cancelled')
             LEFT JOIN unit_reservations r ON r.order_item_id = i.id
            WHERE i.id = $1 GROUP BY i.qty`, [q.order_item_id])).rows[0];
        const n = Math.min(q.qty, Number(kerak?.qoldi) || 0);
        if (n > 0) {
          await client.query(
            `INSERT INTO unit_reservations (unit_id, order_item_id, qty, created_by)
             VALUES ($1,$2,$3,$4)
             ON CONFLICT (unit_id, order_item_id) DO UPDATE SET qty = $3`,
            [u.id, q.order_item_id, n, req.user.id]);
          await stampUnit(client, u.id);
          await client.query(
            `UPDATE orders SET status = 'reserved'
              WHERE id = (SELECT order_id FROM order_items WHERE id = $1)
                AND status = 'new'`, [q.order_item_id]);
        }
      }

      await client.query(
        `UPDATE unit_requests
            SET status = 'approved', decided_by = $2, decided_at = NOW(),
                decide_note = $3, unit_id = $4
          WHERE id = $1`, [id, req.user.id, req.body.note || null, u.id]);
      u0 = u0 || u;
    }
    //  ── ★ TASDIQLANGACH TSEX BOSHLIG'IGA XABAR ────────────────
    //
    //  Konver bo'limsiz ochiladi va tsexning «Boshlanmagan» ro'yxatida
    //  turadi — boshliq uni bir bosishda yo'lga chiqaradi. Lekin u
    //  ekranni ochmaguncha konver yotib qolardi, savdo esa buyurtmaning
    //  chiqish sanasini kuta olmasdi: sana konver BOSHLANGAN kunidan
    //  sanaladi. Shuning uchun xabar o'sha odamning O'ZIGA boradi.
    //
    //  Kimga — DOIRADAN chiqadi: stul stul tsexiga, stol va korpus
    //  korpus tsexiga (`shopOfProduct` bilan bir xil qoida). Kodga na
    //  ism, na tsex yozilmaydi (4-qoida). Menyudagi belgi ham bor
    //  (`nav.js`) — ikkalasi bir-biriga bog'liq emas: belgi sayt ochiq
    //  bo'lganda ko'rinadi, boshliqning cho'ntagida esa telefon turadi.
    if (!guruh[0].section_id) {
      const tsex = await shopOfProduct(client, guruh[0].product_id);
      if (tsex) {
        const kimga = (await client.query(
          `SELECT DISTINCT w.id FROM workers w
             JOIN v_worker_shop_scope ss ON ss.worker_id = w.id
                                 AND ss.shop_id = $1
             JOIN v_worker_permissions vp ON vp.worker_id = w.id
            WHERE w.active AND vp.permission_code = 'production.entry'`,
          [tsex])).rows;
        for (const k of kimga)
          await notify.queue({
            worker_id: k.id, module: 'production', kind: 'unit_new',
            title: 'Yangi konver — boshlanmagan',
            body: `${u0.conveyor_no} · ${jamiQty} ta`
                  + `\nBo'limlar ekranidan yo'lga chiqaring.`,
          }, client);
      }
    }

    //  ★ TA'MINOTGA HAM (zavod qarori, 2026-11): xom ashyoni oldindan
    //  tayyorlash uchun zavodga qanday ish kelganini biladi.
    await taminotXabari(client, 'prod_new', u0.id, jamiQty);

    await audit(req, { module: 'production', action: 'approve', entity: 'unit_requests',
                       entity_id: id, payload: { unit_id: u0.id,
                         qatorlar: guruh.map((g) => g.id) } }, client);
    await client.query('COMMIT');
    res.json({ conveyor_no: u0.conveyor_no, unit_id: u0.id, qatorlar: guruh.length });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505')
      return res.status(409).json({ error: 'Bu konveyer raqami allaqachon mavjud' });
    return res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

//  Rad etish va so'rovchining o'zi bekor qilishi — bitta yo'l.
//  ★ TASDIQDAN OLDIN TAHRIRLANADI (zavod qarori, 2026-10). Ilgari
//  so'rov faqat AYNAN o'sha holida ochilardi va bitta xato raqam uchun
//  uni rad etib, qaytadan yozish kerak edi — raqam ham yonib ketardi.
//  Endi kutib turgan so'rovda soni, rang, mato, sanalar, izoh va
//  zahira belgisi tuzatiladi. MAHSULOT o'zgarmaydi: konver raqamining
//  harfi undan chiqqan — boshqa mahsulot boshqa so'rov.
//
//  Kim: tasdiqlovchi yoki so'rovni yozgan odamning o'zi. Tekshiruv
//  yozishdagi bilan BITTA (`sorovTekshir`). Eski qiymat audit
//  jurnalida qoladi — «nima so'ralgan edi» degan savolning javobi.
//  Tasdiqlovchi tuzatsa so'rovchiga Telegram ketadi: u nima ochilishini
//  bilishi kerak.
router.patch('/requests/:id', need(...REQUEST), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const boss = req.user.permissions.includes('production.approve');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const q = (await client.query(
      `SELECT * FROM unit_requests WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!q || q.status !== 'pending')
      throw new Error('So\'rov topilmadi yoki allaqachon hal qilingan');
    if (!boss && q.created_by !== req.user.id)
      throw new Error('Faqat o\'zingiz yozgan so\'rovni tahrirlaysiz');
    const b = req.body || {};
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const ymd = (v) => v ? String(v).slice(0, 10) : null;
    const it = {
      product_id: q.product_id,
      qty:        has('qty') ? Number(b.qty) || 0 : Number(q.qty),
      color:      has('color') ? b.color : q.color,
      fabric:     has('fabric') ? b.fabric : q.fabric,
      started_on: has('started_on') ? (b.started_on || null) : ymd(q.started_on),
      next_on:    has('next_on') ? (b.next_on || null) : ymd(q.next_on),
      note:       has('note') ? (trim(b.note) || null) : q.note,
      is_stock:   has('is_stock') ? b.is_stock === true : q.is_stock,
      finish_on:  has('finish_on') ? (b.finish_on || null) : ymd(q.finish_on),
      customer_id: has('customer_id') ? b.customer_id : q.customer_id,
      showroom:   has('showroom') ? b.showroom === true : q.showroom,
      custom_kinds: has('custom_kinds') ? b.custom_kinds : q.custom_kinds,
      custom_items: has('custom_items') ? b.custom_items
        : has('custom_kinds') ? undefined
        : (q.custom_kinds || []).map((c, i) => ({ code: c, qty: q.custom_qty?.[i] ?? null })),
    };
    if (it.qty <= 0) throw new Error('Soni kiritilmagan');
    if (it.is_stock) { it.color = null; it.fabric = null; }
    //  Rang qatorlari bitta raqamda (izoh: requestOne): tahrir ikkita
    //  qatorni bir xil rangga keltirib qo'ymasin.
    const qoshni = (await client.query(
      `SELECT color, fabric FROM unit_requests
        WHERE conveyor_no = $1 AND id <> $2 AND status = 'pending'`,
      [q.conveyor_no, id])).rows;
    if (qoshni.length && it.is_stock)
      throw new Error('Bir necha rangli so\'rov zahira bo\'lmaydi');
    const k = (c, f) => `${trim(c) || ''}|${trim(f) || ''}`.toLowerCase();
    if (qoshni.some((r) => k(r.color, r.fabric) === k(it.color, it.fabric)))
      throw new Error('Bu rang shu raqamning boshqa qatorida bor');
    const due = await sorovTekshir(client, req, it, q.shop_id, false);
    const mx = await maxsusTekshir(client, it, q.order_item_id);
    await client.query(
      `UPDATE unit_requests
          SET qty = $2, color = $3, fabric = $4, started_on = $5,
              next_on = $6, note = $7, is_stock = $8,
              finish_on = $9, customer_id = $10, showroom = $11, custom_kinds = $12,
              custom_qty = $13
        WHERE id = $1`,
      [id, it.qty, trim(it.color), trim(it.fabric), it.started_on, due,
       it.note, it.is_stock, mx.finish_on, mx.customer_id, mx.showroom, mx.kinds, mx.qtys]);
    const edi = { qty: Number(q.qty), color: q.color, fabric: q.fabric,
                  started_on: ymd(q.started_on), next_on: ymd(q.next_on),
                  note: q.note, is_stock: q.is_stock };
    const boldi = { qty: it.qty, color: trim(it.color), fabric: trim(it.fabric),
                    started_on: it.started_on, next_on: due,
                    note: it.note, is_stock: it.is_stock };
    await audit(req, { module: 'production', action: 'request-edit',
                       entity: 'unit_requests', entity_id: id,
                       payload: { edi, boldi } }, client);
    if (q.created_by && q.created_by !== req.user.id) {
      const nom = { qty: 'soni', color: 'rang', fabric: 'mato',
                    started_on: 'boshlanish', next_on: 'topshirish',
                    note: 'izoh', is_stock: 'zahira' };
      const farq = Object.keys(nom)
        .filter((k) => String(edi[k] ?? '') !== String(boldi[k] ?? ''))
        .map((k) => `${nom[k]}: ${edi[k] ?? '—'} → ${boldi[k] ?? '—'}`);
      if (farq.length) await notify.queue({
        worker_id: q.created_by, module: 'production', kind: 'unit_request',
        title: `So'rov ${q.conveyor_no} tahrirlandi`,
        body: farq.join('\n') + `\n\nKim tahrirladi: ${req.user.name}`,
      }, client);
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

//  So'rovchi faqat O'Z so'rovini bekor qiladi, tasdiqlovchi esa rad etadi;
//  sabab ikkalasida ham yoziladi.
router.post('/requests/:id/reject', need(...REQUEST), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const boss = req.user.permissions.includes('production.approve');
  const { rows } = await db.query(
    `UPDATE unit_requests
        SET status = CASE WHEN $3::boolean THEN 'rejected' ELSE 'cancelled' END,
            decided_by = $2, decided_at = NOW(), decide_note = $4
      WHERE status = 'pending'
        --  Bitta raqamning rang qatorlari BIRGA hal qilinadi
        --  (izoh: /requests/:id/approve).
        AND (id = $1 OR conveyor_no = (SELECT conveyor_no FROM unit_requests
                                        WHERE id = $1 AND status = 'pending'))
        --  Tasdiqlovchi bo'lmagan xodim faqat o'zi yozgan so'rovni
        --  bekor qiladi: boshqa tsexning navbatini tozalab bo'lmaydi.
        AND ($3::boolean OR created_by = $2)
      RETURNING id, status`, [id, req.user.id, boss, req.body.note || null]);
  if (!rows[0]) return res.status(400).json({
    error: 'So\'rov topilmadi yoki allaqachon hal qilingan' });
  await audit(req, { module: 'production', action: rows[0].status,
                     entity: 'unit_requests', entity_id: id,
                     payload: { note: req.body.note || null,
                                qatorlar: rows.map((r) => r.id) } });
  res.json({ ok: true, status: rows[0].status });
}));

router.get('/:id/history', need('production.view'), wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT m.moved_on, m.moved_at, sc.name AS section, sh.name AS shop,
            m.qty_defect, m.defect_reason, w.name AS worker, m.note
       FROM unit_moves m
       JOIN sections sc    ON sc.id = m.section_id
       JOIN shops sh       ON sh.id = sc.shop_id
       LEFT JOIN workers w ON w.id = m.worker_id
      WHERE m.unit_id = $1 ORDER BY m.moved_at`, [req.params.id]);
  res.json(rows);
}));

// Shu konver yura oladigan bo'limlar — tahrirlash oynasidagi ro'yxat uchun.
// Hamma bo'limni ko'rsatib, keyin "marshrutda yo'q" deb rad etish yomon:
// xodim nega bo'lmasligini bilmaydi va taxmin qilib o'tiradi.
//  `?product_id=` berilsa BOSHQA mahsulotning marshruti qaytadi: jurnalda
//  mahsulot tuzatilayotganda ro'yxat yangi marshrutga almashishi kerak,
//  aks holda xodim eski bo'limni tanlab, saqlashda rad javob olardi.
router.get('/:id/route', need('production.view', 'production.entry'), wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT r.step_no, sc.id, sc.name, sc.is_exit, sh.name AS shop
       FROM production_units u
       JOIN v_product_route r
         ON r.product_id = COALESCE($2::int, u.product_id)
       JOIN sections sc ON sc.id = r.section_id
       JOIN shops sh    ON sh.id = sc.shop_id
      WHERE u.id = $1 ORDER BY r.step_no`,
    [req.params.id, req.query.product_id || null]);
  res.json(rows);
}));

// ─────────────────────────────────────────────────── BIRLIK YARATISH / QOLDIQ
// Bir nechta qatorni birdan qabul qiladi — boshlang'ich qoldiq shu bilan
// kiritiladi: har qator o'z bo'limida turgan holda yaratiladi.
// Bitta konver yaratish. Sikl tanasi alohida funksiyaga chiqarilgan:
// uni jurnal sahifasi ham, Excel'dan yuklash ham chaqiradi — ikkalasi
// bir xil qoidalar bilan yozishi shart, aks holda yuklangan qator
// qo'lda kiritilganidan boshqacha bo'lib qoladi.
async function createOne(client, req, it) {
  if (!it.product_id) throw new Error('Mahsulot tanlanmagan');
  //  ★ BOSHLANG'ICH QOLDIQ — FAQAT `production.manage`.
  //
  //  Bir martalik ish: tizim ishga tushgan kundagi holat kiritiladi va
  //  u tugagan. Kundalik konver kiritadigan xodimga bu yo'l ochiq
  //  qolsa, oddiy konver adashib `Q` raqami bilan ochilib, jamlanma
  //  hisobotga «boshlang'ich qoldiq» bo'lib tushib ketardi — va u
  //  yerdan bo'lim quvvati hisobidan chiqarib tashlanardi.
  //
  //  Tekshiruv SHU YERDA: sahifani menyudan olib qo'yish himoya emas,
  //  so'rovni qo'lda ham yuborsa bo'ladi.
  if (it.is_opening && !req.user.permissions.includes('production.manage')) {
    const e = new Error('Boshlang\'ich qoldiq \u2014 buni faqat administrator ' +
      'va ishlab chiqarish boshlig\'i kiritadi');
    e.status = 403; throw e;
  }
  //  Raqam bo'sh qoldirilsa server o'zi beradi. Boshlang'ich qoldiqda
  //  esa Q bilan — raqamni zavod emas, TIZIM qo'ygani ko'rinib tursin.
  //
  //  ★ Qolganida harf MAHSULOTDAN chiqadi (`noStyleOf`): stol C, stul
  //  S, sp/penal/kamod K. Ilgari bu yerda har doim «K» turardi va
  //  jurnaldan ochilgan stul ham `K26-...` bo'lib ketardi — so'rov
  //  orqali ochilgani esa `S26-...` bo'lardi, ya'ni bitta mahsulotning
  //  raqami qaysi yo'ldan kelganiga qarab boshqacha chiqardi.
  if (!it.conveyor_no || !String(it.conveyor_no).trim()) {
    const st = it.is_opening ? { letter: 'Q', width: 4 }
                             : await noStyleOf(client, it.product_id);
    it.conveyor_no = await nextConveyorNo(client, st.letter, st.width);
  }

  // Bo'lim berilsa, u mahsulot marshrutida borligini tekshiramiz
  if (it.section_id) {
    const ok = (await client.query(
      `SELECT 1 FROM v_product_route WHERE product_id = $1 AND section_id = $2`,
      [it.product_id, it.section_id])).rowCount;
    if (!ok) throw new Error(
      `${it.conveyor_no}: tanlangan bo'lim bu mahsulot marshrutida yo'q`);
  }

  //  Ombor kodi berilsa — borligi tekshiriladi. Tekshirilmasa noto'g'ri
  //  yozilgan kod jimgina NULL bo'lib qolardi va mahsulot boshqa
  //  omborda paydo bo'lardi.
  if (it.warehouse_code) {
    const ok = (await client.query(
      `SELECT 1 FROM warehouses WHERE code = $1 AND kind = 'fg' AND is_active`,
      [it.warehouse_code])).rowCount;
    if (!ok) throw new Error(`${it.conveyor_no}: «${it.warehouse_code}» ombori topilmadi`);
  }

  const place = it.section_id ? (await client.query(
    `SELECT s.is_exit, COALESCE(s.milestone, sh.milestone) AS milestone
       FROM sections s JOIN shops sh ON sh.id = s.shop_id
      WHERE s.id = $1`, [it.section_id])).rows[0] : null;
  const isExit = place?.is_exit || false;

  // Konver allaqachon lak yoki qadoqlash tsexida turgan bo'lsa, o'sha
  // tsexga kirish sanasi ma'lum: kiritilmagan bo'lsa bo'limga kirgan
  // sanadan olinadi. Boshlang'ich qoldiqda buni qo'lda takrorlash
  // shart bo'lmaydi.
  const enteredOn = it.entered_section_on || it.started_on || null;
  const lakOn  = it.lak_on  || (place?.milestone === 'lak'  ? enteredOn : null);
  const packOn = it.pack_on || (place?.milestone === 'pack' ? enteredOn : null);

  const u = (await client.query(
    `INSERT INTO production_units
       (conveyor_no, order_no, product_id, qty, started_on, current_section_id,
        entered_section_on, customer_id, unit_price, ship_on, next_shop_planned_on,
        status, is_opening, note, created_by,
        color, fabric, lak_planned_on, lak_on, pack_planned_on, pack_on,
        fg_planned_on, is_stock, warehouse_id, part)
     VALUES ($1,$2,$3,$4, COALESCE($5::date, CURRENT_DATE), $6,
             COALESCE($7::date, CURRENT_DATE), $8,$9,$10,$11,
             $12, $13, $14, $15,
             $16,$17,$18,$19,$20,$21,$22,$23,
             -- Ombor faqat mahsulot omborga kirgan bo'lsa yoziladi.
             -- Ko'rsatilmasa T/M ombor: boshlang'ich qoldiqning katta
             -- qismi o'sha yerda va har qatorda tanlash so'ralmaydi.
             CASE WHEN $24::text IS NULL THEN NULL
                  ELSE (SELECT id FROM warehouses WHERE code = $24) END,
             -- Rang qatorining ikkinchisi o'sha raqamning keyingi bo'lagi
             -- (izoh: requestOne). Oddiy yo'lda 1: takror raqam 23505
             -- bilan rad etilaveradi.
             CASE WHEN $25::boolean
                  THEN (SELECT COALESCE(MAX(part), 0) + 1 FROM production_units
                         WHERE conveyor_no = $1)
                  ELSE 1 END)
     RETURNING id, conveyor_no`,
    [String(it.conveyor_no).trim(), it.order_no || null, it.product_id,
     Number(it.qty) || 1, it.started_on || null, it.section_id || null,
     it.entered_section_on || null, it.customer_id || null,
     it.unit_price || null, it.ship_on || null, it.next_shop_planned_on || null,
     (isExit || it.fg_on) ? 'fg' : 'production',
     !!it.is_opening, it.note || null, req.user.id,
     trim(it.color), trim(it.fabric),
     it.lak_planned_on || null, lakOn,
     it.pack_planned_on || null, packOn,
     it.fg_planned_on || null, !!it.is_stock,
     (isExit || it.fg_on) ? (it.warehouse_code || 'TM') : null,
     it.qism === true])).rows[0];

  if (it.section_id) {
    await client.query(
      `INSERT INTO unit_moves (unit_id, section_id, moved_on, qty, worker_id, note)
       VALUES ($1,$2, COALESCE($3::date, CURRENT_DATE), $4,$5,$6)`,
      [u.id, it.section_id, it.entered_section_on || null, Number(it.qty) || 1,
       req.user.id, it.is_opening ? 'Boshlang\'ich qoldiq' : null]);

    // Jamlanma hisobotlar (WIP, zavod ko'rinishi, panel) flow_log ga tayanadi —
    // boshlang'ich qoldiq ham o'sha yerga yozilmasa, kiritilgan mahsulot
    // hisobotlarda ko'rinmay qoladi.
    const shiftId = await resolveShift(client, it.product_id, 1, req.user.id,
                                       it.entered_section_on || null);
    await client.query(
      `INSERT INTO flow_log (shift_id, section_id, product_id, qty_ok, worker_id,
                             note, is_opening)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [shiftId, it.section_id, it.product_id, Number(it.qty) || 1, req.user.id,
       u.conveyor_no + (it.is_opening ? ' · boshlang\'ich qoldiq' : ''),
       !!it.is_opening]);
  }
  // Boshlang'ich qoldiqda konver allaqachon omborda turgan bo'lishi mumkin:
  // u yerga tizim ishga tushishidan oldin kirgan, ya'ni topshirish-qabul
  // qilish bo'lmagan. `fg_on` berilsa — o'sha kun, aks holda chiqish
  // bo'limiga qo'yilgan bo'lsa — o'sha bo'limga kirgan kun.
  if (isExit || it.fg_on) {
    await client.query(
      `UPDATE production_units SET fg_on = COALESCE($2::date, $3::date, CURRENT_DATE)
        WHERE id = $1`, [u.id, it.fg_on || null, it.entered_section_on || null]);
    await refreshStock(client, it.product_id);
  }
  return u;
}

//  ★ KONVERNI TO'G'RIDAN-TO'G'RI OCHISH — FAQAT `production.manage`
//  (zavod qarori, 2026-09).
//
//  Ma'lumot kirituvchi konverni o'zi ochmaydi: SO'ROV yozadi va uni
//  direktor, ishlab chiqarish boshlig'i yoki administrator tasdiqlaydi
//  (izoh: `sql/units.sql`, `unit_requests`). Tasdiqsiz konver
//  ochilmaydi — xom ashyo sarfi, ishbay oylik va ombor qoldig'i o'sha
//  raqamga bog'lanadi.
//
//  `production.units` ning o'zi qolaveradi: u endi jurnalni TO'LDIRISH
//  huquqi — zakaz, mijoz, narx, rang va mato. Kiritilgan konverni
//  tuzatish kiritgan odamning ishi bo'lib qoladi.
router.post('/', need('production.manage'), wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  if (!items.length) return res.status(400).json({ error: 'Qator yo\'q' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Bir nechta xodim bir vaqtda kiritsa raqam to'qnashmasligi uchun:
    // raqam berish shu tranzaksiya davomida qulflanadi.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('conveyor_no'))`);

    const created = [];
    for (const it of items) {
      const u = await createOne(client, req, it);
      created.push(u);
    }
    await audit(req, { module: 'production', action: 'create', entity: 'units',
                       entity_id: created.length, payload: { count: created.length } }, client);
    await client.query('COMMIT');
    res.json({ created });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505')
      return res.status(409).json({ error: 'Bu konveyer raqami allaqachon mavjud' });
    //  Huquq yetmagani 400 emas, 403 bo'lib chiqsin: klient «xato
    //  kiritdim» bilan «ruxsat yo'q» ni ajrata olishi kerak.
    return res.status(e.status || 400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

// ═══════════════════════════════ SONINI TO'G'RILASH
//
//  ★ QOIDA BITTA JOYDA. Soni IKKI ekrandan to'g'rilanadi — jurnaldagi
//  konver kartochkasidan (`PATCH /api/units/:id`) va OMBOR
//  qoldig'idagi sanoq oynasidan (`POST /api/warehouse/fg/count`) —
//  lekin u uchta joyga tegadi: konverning o'zi, jamlanma `flow_log`
//  va T/M ombor qoldig'i (`fg_stock`). Ikki nusxada yozilsa bir kun
//  biri ikkinchisidan ajralib ketardi: bir ekranda bron tekshirilib,
//  ikkinchisida tekshirilmasdi va mijozga va'da qilingan mahsulot
//  jimgina yo'qolib qolardi.
//
//  `client` — TRANZAKSIYANING ulanishi: qoldiq ham, audit ham o'sha
//  tranzaksiyada yozilishi kerak (CLAUDE.md, 3-qoida).
//
//  `opts.unit` — chaqiruvchi konverni allaqachon `FOR UPDATE` bilan
//  qulflagan bo'lsa o'sha qator; bo'lmasa shu yerda qulflanadi.
//  `opts.no` — raqam SHU so'rovda almashayotgan bo'lsa yangisi:
//  `flow_log` qatorlari izoh bo'yicha ham topiladi va raqam yuqorida
//  allaqachon yangilangan bo'ladi.
async function sonniTogrila(client, req, id, nextQty, opts = {}) {
  const u = opts.unit || (await client.query(
    `SELECT conveyor_no, qty, product_id, status FROM production_units
      WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!u) { const e = new Error('Konver topilmadi'); e.status = 404; throw e; }
  if (nextQty === u.qty) return { changed: false, unit: u };

  //  Bron qo'yilgan donadan kam qilib bo'lmaydi: mijozga va'da
  //  qilingan mahsulot jimgina yo'qolib qolardi. Avval bron olinadi,
  //  keyin soni to'g'rilanadi.
  const bron = (await client.query(
    `SELECT COALESCE(SUM(qty), 0)::int AS n FROM unit_reservations
      WHERE unit_id = $1`, [id])).rows[0].n;
  if (nextQty < bron)
    throw new Error(`${u.conveyor_no}: ${bron} tasi buyurtmada — ` +
      `sonini ${bron} tadan kam qilib bo'lmaydi`);

  await client.query(
    `UPDATE production_units SET qty = $2 WHERE id = $1`, [id, nextQty]);

  // Konverning har harakati jamlanma yozuv qoldirgan — hammasida
  // o'sha paytdagi soni turibdi. Bog'lanish ustuni (flow_log_id)
  // qo'shilishidan oldingi harakatlarda u yo'q, ular izoh bo'yicha
  // topiladi.
  const no = opts.no || u.conveyor_no;
  await client.query(
    `UPDATE flow_log SET qty_ok = $2
      WHERE id IN (SELECT flow_log_id FROM unit_moves
                    WHERE unit_id = $1 AND flow_log_id IS NOT NULL)
         OR note = $3 OR note LIKE $3 || ' ·%'`,
    [id, nextQty, no]);

  // Soni o'zgargani qoldiqni ham o'zgartiradi — konverlardan qayta
  // hisoblanadi.
  if (u.status === 'fg') await refreshStock(client, u.product_id);
  await audit(req, { module: 'production', action: 'qty', entity: 'unit',
                     entity_id: id,
                     payload: { from: u.qty, to: nextQty,
                                note: opts.note || null,
                                //  Sanoq kuni — ombor sanog'idan keladi
                                //  (`POST /api/warehouse/fg/count`);
                                //  jurnaldagi tahrirda bo'sh qoladi.
                                on: opts.on || null } }, client);
  return { changed: true, unit: u };
}

// Zakaz raqami, mijoz, narx, chiqish sanasi — savdo qo'yadi.
// Rang va matoni ishlab chiqarish qo'yadi, lak/qadoqlash rejasini esa
// tsex boshlig'i — hammasi bitta jurnal qatorida turadi.
// Jurnaldagi konverni tahrirlash — ishlab chiqarishning ishi. Savdo
// jurnalni FAQAT O'QIYDI: o'z buyurtmasi qayerda turganini ko'radi,
// lekin unga tegmaydi. Zakaz, mijoz va narx savdo moduli orqali
// qo'yiladi (u yozilgunga qadar — kirituvchi orqali). Mijozlar
// spravochnigi esa savdoniki, u COMMERCE da qoladi.
router.patch('/:id', need(...UNITS), wrap(async (req, res) => {
  const { order_no, customer_id, unit_price, ship_on, next_shop_planned_on, note, status,
          color, fabric, lak_planned_on, pack_planned_on,
          lak_on, pack_on, fg_on, conveyor_no, qty, section_id, product_id } = req.body;

  // ★ TARIXGA TEGADIGAN MAYDONLAR
  //
  //  Bular konverning o'zini o'zgartiradi, boshqa maydonlar esa unga
  //  ma'lumot qo'shadi:
  //    · konveyer raqami — konverning nomi, hamma hisobotda shu turadi;
  //    · soni            — jamlanma hisobotlar va T/M ombor qoldig'i shundan
  //                        hisoblanadi;
  //    · turgan joyi     — konverning zavoddagi o'rni; uni tuzatish tarixdagi
  //                        oxirgi yozuvni to'g'rilash demak;
  //    · FAKT sanalar    — tizim konver o'sha tsexga o'tganda yozgan,
  //                        ya'ni haqiqatan bo'lib o'tgan voqea.
  //
  //  Shuning uchun ularni faqat administrator va ishlab chiqarish
  //  boshlig'i (production.manage) o'zgartiradi. Savdo menejeri va
  //  ma'lumot kirituvchi o'sha oynada narx, mijoz va REJA sanalarini
  //  qo'yaveradi — tarixga tegmaydi.
  //
  //  Tekshiruv shu yerda, sahifada emas: katakni yashirish himoya emas,
  //  so'rovni qo'lda ham yuborsa bo'ladi.
  const RESTRICTED = {
    conveyor_no: 'Konveyer raqami',
    qty:         'Soni',
    //  Mahsulot konverning O'ZI: marshruti, muddati, ombor qoldig'idagi
    //  qatori va jamlanma hisobotlari hammasi shundan chiqadi. Qog'oz
    //  jurnaldan ko'chirishda xato mahsulot tanlanishi oddiy hol,
    //  shuning uchun tuzatib bo'ladi — lekin faqat boshliqqa.
    product_id:  'Mahsulot',
    section_id:  'Mahsulot turgan joy',
    lak_on:      'Lak tsexiga kirgan sana',
    pack_on:     'Qadoqlash tsexiga kirgan sana',
    fg_on:       'T/M omborga kirgan sana',
  };
  const touched = Object.keys(RESTRICTED)
    .filter((k) => req.body[k] != null && String(req.body[k]).trim() !== '');
  if (touched.length && !req.user.permissions.includes('production.manage')) {
    const e = new Error(touched.map((k) => RESTRICTED[k]).join(', ') +
      " \u2014 buni faqat administrator va ishlab chiqarish boshlig'i o'zgartiradi");
    e.status = 403; throw e;
  }

  //  ★ HOLAT BU YERDAN FAQAT BEKOR QILINADI. Konver «chiqib ketgan»,
  //  «omborda» yoki «ishlab chiqarishda» bo'lishi O'Z yo'lidan chiqadi
  //  (/ship, qabul qilish, o'tkazish) — har biri hujjat, bron, qarz va
  //  jamlanma hisobni birga yozadi. Bu yerdan `shipped` yuborilsa
  //  konver yuk xatisiz mijozning qarziga tushardi: buyurtma zavodda,
  //  qarzda esa mahsulot.
  if (status != null && status !== '' && status !== 'cancelled') {
    const e = new Error("Holatni bu yerdan faqat «bekor qilingan» ga o'zgartirish mumkin");
    e.status = 400; throw e;
  }

  const nextNo  = conveyor_no != null && String(conveyor_no).trim()
    ? String(conveyor_no).trim() : null;
  const nextQty = qty != null && String(qty).trim() !== '' ? Number(qty) : null;
  if (nextQty != null && (!Number.isInteger(nextQty) || nextQty <= 0)) {
    const e = new Error('Soni butun va noldan katta bo\'lishi kerak');
    e.status = 400; throw e;
  }

  const nextSection = section_id != null && String(section_id).trim() !== ''
    ? Number(section_id) : null;
  const nextProduct = product_id != null && String(product_id).trim() !== ''
    ? Number(product_id) : null;

  // Uchalasi bitta tranzaksiyada: har biri konverning o'zidan tashqari
  // JAMLANMA yozuvga ham tegadi, va yarim o'zgargan holat hisobotni
  // jimgina buzardi.
  //   · raqam — flow_log.note da turadi (hisobot va qaytarish shuni qidiradi)
  //   · soni  — flow_log.qty_ok va T/M ombor qoldig'ida (fg_stock)
  //   · joyi  — unit_moves va flow_log dagi oxirgi yozuvning bo'limi
  if (nextNo || nextQty != null || nextSection != null || nextProduct != null) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const u = (await client.query(
        `SELECT conveyor_no, qty, product_id, status FROM production_units
          WHERE id = $1 FOR UPDATE`, [req.params.id])).rows[0];
      if (!u) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Konver topilmadi' }); }

      if (nextNo && nextNo !== u.conveyor_no) {
        await client.query(
          `UPDATE production_units SET conveyor_no = $2 WHERE id = $1`,
          [req.params.id, nextNo]);
        await client.query(
          `UPDATE flow_log SET note = $2 || substring(note FROM length($1) + 1)
            WHERE note = $1 OR note LIKE $1 || ' ·%'`, [u.conveyor_no, nextNo]);
        await audit(req, { module: 'production', action: 'rename', entity: 'unit',
                           entity_id: req.params.id,
                           payload: { from: u.conveyor_no, to: nextNo } }, client);
      }

      if (nextQty != null)
        await sonniTogrila(client, req, Number(req.params.id), nextQty,
                           { unit: u, no: nextNo });

      //  ★ MAHSULOTNI ALMASHTIRISH.
      //
      //  Uchta narsa tekshiriladi, uchalasi ham jimgina noto'g'ri
      //  ishlashning oldini oladi:
      //
      //    · chiqib ketgan konver — u mijozning yuk xatida va balansida
      //      turibdi, mahsulotini o'zgartirish hujjatni yolg'on qilardi;
      //    · bronda turgani — mijozga AYNAN shu mahsulot va'da qilingan;
      //    · turgan bo'limi yangi marshrutda bo'lishi shart — aks holda
      //      konver marshrutdan tashqarida qolib, usta ekranida
      //      «keyingi bo'lim» tugmasi yo'qolardi.
      if (nextProduct != null && nextProduct !== u.product_id) {
        if (u.status === 'shipped')
          throw new Error(`${u.conveyor_no}: chiqib ketgan konverning mahsuloti ` +
            `o'zgartirilmaydi`);
        const bron = (await client.query(
          `SELECT COALESCE(SUM(qty), 0)::int AS n FROM unit_reservations
            WHERE unit_id = $1`, [req.params.id])).rows[0].n;
        if (bron)
          throw new Error(`${u.conveyor_no}: ${bron} tasi buyurtmada — ` +
            `avval konverni qaytaring`);

        const np = (await client.query(
          `SELECT name FROM products WHERE id = $1 AND active`,
          [nextProduct])).rows[0];
        if (!np) throw new Error('Mahsulot topilmadi');

        //  Joyi ham shu so'rovda o'zgarayotgan bo'lsa YANGISI tekshiriladi:
        //  ikkalasi birga yuborilganda tekshiruv eskisini rad etardi.
        const sec = nextSection != null ? nextSection : (await client.query(
          `SELECT current_section_id AS s FROM production_units WHERE id = $1`,
          [req.params.id])).rows[0].s;
        if (sec) {
          const ok = (await client.query(
            `SELECT 1 FROM v_product_route WHERE product_id = $1 AND section_id = $2`,
            [nextProduct, sec])).rowCount;
          if (!ok) throw new Error(`${u.conveyor_no}: konver turgan bo'lim ` +
            `«${np.name}» marshrutida yo'q — avval joyini o'zgartiring`);
        }

        await client.query(
          `UPDATE production_units SET product_id = $2 WHERE id = $1`,
          [req.params.id, nextProduct]);
        //  Jamlanma hisobotlar mahsulot bo'yicha yig'iladi — konverning
        //  harakat yozuvlari ham yangi mahsulotga o'tkaziladi, aks holda
        //  zavod ko'rinishida eski mahsulot yasalayotgandek turardi.
        //  Nishon soni bilan bir xil: bog'lanish ustuni bo'lsa u,
        //  bo'lmasa izohdagi konveyer raqami.
        const rno = nextNo || u.conveyor_no;
        await client.query(
          `UPDATE flow_log SET product_id = $2
            WHERE id IN (SELECT flow_log_id FROM unit_moves
                          WHERE unit_id = $1 AND flow_log_id IS NOT NULL)
               OR note = $3 OR note LIKE $3 || ' ·%'`,
          [req.params.id, nextProduct, rno]);

        //  T/M ombor qoldig'i mahsulot kesimida yuritiladi: eskisidan
        //  chiqadi, yangisiga qo'shiladi.
        if (u.status === 'fg') {
          await refreshStock(client, u.product_id);
          await refreshStock(client, nextProduct);
        }
        await audit(req, { module: 'production', action: 'product', entity: 'unit',
                           entity_id: req.params.id,
                           payload: { from: u.product_id, to: nextProduct } }, client);
      }

      // Joyi oxirida: soni o'zgargan bo'lsa, T/M ombor hisobi yangi soni
      // bilan ketishi kerak.
      if (nextSection != null) await relocate(client, req, Number(req.params.id), nextSection);

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') { e.status = 409; e.message = `«${conveyor_no}» band`; }
      else if (!e.status) e.status = 400;
      throw e;
    } finally { client.release(); }
  }

  //  BEKOR QILISH. Konver noto'g'ri kiritilgan bo'lsa jurnaldan ham,
  //  ombordan ham chiqariladi. Ikki narsa tekshiriladi:
  //    · bronda turgan konver bekor qilinmaydi — mijozga va'da qilingan
  //      mahsulot jimgina yo'qolib qolardi (soni bilan bir xil qoida);
  //    · chiqib ketgani bekor qilinmaydi — u mijozda va balansida turibdi,
  //      qaytishi «Mijozdan qaytarish» hujjati bilan yoziladi (modules/returns.js).
  //  Qoldiq ham yangilanadi: `fg_stock` jamlanma jadval, konverni
  //  o'zgartirish uni o'zi tuzatmaydi.
  let oldUnit = null;
  if (status) {
    oldUnit = (await db.query(
      `SELECT conveyor_no, status, product_id FROM production_units WHERE id = $1`,
      [req.params.id])).rows[0];
    if (!oldUnit) return res.status(404).json({ error: 'Konver topilmadi' });
    if (status === 'cancelled') {
      if (oldUnit.status === 'shipped')
        return res.status(400).json({
          error: `${oldUnit.conveyor_no}: chiqib ketgan konver bekor qilinmaydi` });
      const bron = (await db.query(
        `SELECT COALESCE(SUM(qty), 0)::int AS n FROM unit_reservations
          WHERE unit_id = $1`, [req.params.id])).rows[0].n;
      if (bron)
        return res.status(400).json({
          error: `${oldUnit.conveyor_no}: ${bron} tasi buyurtmada — ` +
                 `avval konverni qaytaring` });
      const yozuv = await hisobiBor(db, Number(req.params.id));
      if (yozuv) return res.status(400).json({ error: yozuv });
    }
  }

  //  ★ RANG VA MATO — ro'yxat bilan BITTA tekshiruv (`palitra.tekshir`).
  //  Turgan qiymat tegilmasa so'ralmaydi; o'zgargani esa ro'yxatdan
  //  bo'lishi kerak, yangisini faqat `production.manage` kiritadi.
  if (trim(color) || trim(fabric)) {
    const { tekshir } = require('./palitra');
    const eski = (await db.query(
      `SELECT color, fabric FROM production_units WHERE id = $1`,
      [req.params.id])).rows[0] || {};
    try {
      await tekshir(db, req, 'color', color, eski.color, { yangi: true });
      await tekshir(db, req, 'fabric', fabric, eski.fabric, { yangi: true });
    } catch (e) { return res.status(400).json({ error: e.message }); }
  }

  const { rows } = await db.query(
    `UPDATE production_units SET
       order_no             = COALESCE($2, order_no),
       customer_id          = COALESCE($3, customer_id),
       unit_price           = COALESCE($4, unit_price),
       ship_on              = COALESCE($5::date, ship_on),
       next_shop_planned_on = COALESCE($6::date, next_shop_planned_on),
       note                 = COALESCE($7, note),
       status               = COALESCE($8, status),
       color                = COALESCE($9,  color),
       fabric               = COALESCE($10, fabric),
       lak_planned_on       = COALESCE($11::date, lak_planned_on),
       pack_planned_on      = COALESCE($12::date, pack_planned_on),
       lak_on               = COALESCE($13::date, lak_on),
       pack_on              = COALESCE($14::date, pack_on),
       fg_planned_on        = COALESCE($15::date, fg_planned_on),
       -- FAKT sanalarni ham tuzatish mumkin. Tizim ishga tushirilayotgan
       -- paytda konver allaqachon lak yoki qadoqlash tsexida turgan
       -- bo'ladi va haqiqiy sana o'tmishda qolgan — uni kiritib bo'lmasa
       -- jurnal birinchi kundanoq noto'g'ri bo'lib qoladi. Sahifada bu
       -- faqat production.manage huquqiga ochiq.
       fg_on                = COALESCE($17::date, fg_on),
       -- Zahira belgisi COALESCE bilan emas: uni O'CHIRISH ham kerak
       -- (buyurtma tushdi, endi zahira emas), COALESCE esa false ni
       -- "tegilmadi" deb o'qib, belgini hech qachon yechmasdi.
       is_stock             = COALESCE($16::boolean, is_stock)
     WHERE id = $1 RETURNING id`,
    [req.params.id, order_no || null, customer_id || null,
     unit_price === '' || unit_price == null ? null : Number(unit_price),
     ship_on || null, next_shop_planned_on || null, note || null, status || null,
     trim(color), trim(fabric), lak_planned_on || null, pack_planned_on || null,
     lak_on || null, pack_on || null, req.body.fg_planned_on || null,
     typeof req.body.is_stock === 'boolean' ? req.body.is_stock : null,
     fg_on || null]);
  if (!rows[0]) return res.status(404).json({ error: 'Konver topilmadi' });
  //  Ombor qoldig'i konverlardan qayta hisoblanadi: `fg` dan chiqqan ham,
  //  unga kirgan ham qoldiqni o'zgartiradi.
  if (oldUnit && status !== oldUnit.status
      && (oldUnit.status === 'fg' || status === 'fg'))
    await refreshStock(db, oldUnit.product_id);
  await audit(req, { module: 'production', action: 'update', entity: 'unit',
                     entity_id: req.params.id, payload: req.body });
  res.json({ ok: true });
}));

// ─────────────────────────────────────────── KONVERDAGI BRONLAR RO'YXATI
//
//  Jurnalda qator bosilganda ostida chiqadi: «10 ta ishlanmoqda, 6 tasi
//  bronda — kimga». Alohida ustun yo'q: kundalik ishda konverlarning
//  ko'pida bron bo'lmaydi va bo'sh ustun faqat joy egallardi.
//
//  Bo'limlar ekranida ham shu: konver yonida nechtasi buyurtmada ekani
//  turadi, qator bosilsa ostida kim va qachonga kutayotgani chiqadi.
//  Shuning uchun huquq `production.entry` ni ham oladi — tsex ustasida
//  jurnal yo'q, lekin o'z konverini kim kutayotganini bilishi kerak.
//
//  Tsex doirasi bu yerda ham CHEGARA: doirasi bor xodim boshqa tsexning
//  konverini so'rasa ham ochilmaydi.
router.get('/:id/bron', need('production.view', 'production.entry'),
  wrap(async (req, res) => {
  const scope = scopeOf(req);
  if (scope) {
    const ok = (await db.query(
      `SELECT 1 FROM v_unit_register WHERE id = $1
        AND COALESCE(owner_shop_id, (
              SELECT s2.shop_id FROM v_product_route pr
                JOIN sections s2 ON s2.id = pr.section_id
               WHERE pr.product_id = v_unit_register.product_id
               ORDER BY pr.step_no LIMIT 1)) = ANY($2)`,
      [req.params.id, scope])).rowCount;
    if (!ok) return res.status(403).json({ error: 'Bu konver sizning doirangizda emas' });
  }
  const [unit, rows] = await Promise.all([
    db.query(`SELECT id, conveyor_no, qty FROM production_units WHERE id = $1`,
             [req.params.id]),
    //  ★ BUYURTMA IZOHI HAM KELADI (zavod qarori, 2026-10). Menejer
    //  mijozning gapini («o'ng tomoni oyna», «oyog'i qora») buyurtmaga
    //  yozadi, uni bajaradigan esa TSEX — lekin buyurtma oynasi tsex
    //  boshlig'iga ochilmaydi va izoh unga hech qayerda ko'rinmasdi.
    //  Qator izohi ham: bitta buyurtmada bir nechta mahsulot bo'ladi
    //  va gap aynan shu konverga tegishli bo'lishi mumkin.
    //  View'ga ustun QO'SHILMADI (2-qoida): ikki JOIN shu so'rovda.
    db.query(
      `SELECT b.id, b.qty, b.order_id, b.order_no, b.due_on, b.customer_id,
              b.customer_name, b.region, b.manager_name, b.order_status,
              NULLIF(TRIM(o.note), '') AS order_note,
              NULLIF(TRIM(i.note), '') AS item_note
         FROM v_unit_bron b
         JOIN orders o      ON o.id = b.order_id
         JOIN order_items i ON i.id = b.order_item_id
        WHERE b.unit_id = $1
        ORDER BY b.created_at`, [req.params.id]),
  ]);
  if (!unit.rows[0]) return res.status(404).json({ error: 'Konver topilmadi' });

  //  KO'RDIM belgisi. Qatorni ochish — ro'yxatni o'qish demak, shuning
  //  uchun «yangi buyurtma» belgisi shu yerda o'chadi va alohida tugma
  //  ham, ikkinchi so'rov ham yozilmadi: boshliq bosgan joyi o'qigan
  //  joyi. Belgi xodimga bog'liq — yonidagi boshliqniki o'chmaydi.
  await db.query(
    `INSERT INTO unit_bron_seen (worker_id, unit_id) VALUES ($1,$2)
     ON CONFLICT (worker_id, unit_id) DO UPDATE SET seen_at = NOW()`,
    [req.user.id, req.params.id]);

  const reserved = rows.rows.reduce((n, r) => n + r.qty, 0);
  res.json({ unit: unit.rows[0], rows: rows.rows,
             reserved, free: unit.rows[0].qty - reserved });
}));

// ────────────────────────────────── XATO KIRITILGANNI OMBORGA O'TKAZISH
//
//  Boshlang'ich qoldiq kiritilayotganda «Tseh» ustunidan ombor o'rniga
//  tsex tanlanib ketishi mumkin — shunda omborda turgan mahsulot ishlab
//  chiqarishda paydo bo'ladi. Uni marshrut bo'ylab oxirigacha haydab
//  chiqarish ham, o'chirib qayta kiritish ham to'g'ri emas: birinchisi
//  yolg'on harakat yozadi, ikkinchisi konveyer raqamini yo'qotadi.
//
//  Shuning uchun TUZATISH: konver o'sha zahoti omborga o'tadi. Bu
//  qabul qilish EMAS — qadoqlash tsexidan kelgan mahsulot eskicha,
//  ombor mudirining «qabul qildim» tugmasi bilan o'tadi (`/stock/accept`).
//  Bu yerda faqat noto'g'ri kiritilgan qator to'g'rilanadi, shuning
//  uchun huquqi ham boshqa: `production.manage`.
//
//  Turgan bo'limi O'ZGARMAY qoladi — qabul qilishda ham shunday: konver
//  ombordan qaytarilsa (`undo`) o'z joyiga qaytishi kerak.
/* ============================================================================
 *  ★ MUDDAT REJASI — TSEX BOSHLIG'I QO'YADI
 *
 *  Stulda sana marshrutdan o'zi chiqadi, korpusda esa bo'sh qoladi:
 *  marshruti uzun, quritish va kamera navbati bor va o'sha kunni
 *  boshliqdan boshqa hech kim to'g'ri ayta olmaydi (izoh:
 *  `sql/register.sql`, `shops.plan_auto`).
 *
 *  Boshliqda jurnal yo'q va ochilishi ham kerak emas — u yerda narx,
 *  mijoz va butun zavodning konverlari turadi. Shuning uchun alohida
 *  yo'l: FAQAT reja sanalari, faqat o'z tsexining konveriga.
 *
 *  Qaysi ustunga yozilishini SERVER hal qiladi, klient emas: ekranda
 *  bitta sana turadi («qachon topshiriladi»), u esa oldinda qaysi tsex
 *  turganiga qarab lak, qadoqlash yoki ombor sanasi bo'ladi. Bu qoida
 *  bo'limlar ekranidagi orqaga sanash bilan BIR XIL manbadan chiqishi
 *  kerak, aks holda boshliq qo'ygan kun o'sha ekranda ko'rinmasdi.
 * ========================================================================== */
router.post('/:id/plan',
  need('production.plan', 'production.units', 'production.manage'),
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    const scope = scopeOf(req);
    const boss = req.user.permissions.includes('production.units')
              || req.user.permissions.includes('production.manage');

    const u = (await db.query(
      `SELECT r.id, r.conveyor_no,
              --  Konver kimniki: javobgar tsex → turgan joyining tsexi →
              --  marshrutni boshlaydigan tsex. Oxirgisi bo'limsiz
              --  kiritilgan konver uchun: uni ham boshliq rejalashtiradi.
              COALESCE(r.owner_shop_id, birinchi.shop_id) AS own_shop,
              hs.milestone
         FROM v_unit_register r
         JOIN product_groups g ON g.id = r.group_id
         LEFT JOIN LATERAL (
           SELECT sc.shop_id FROM v_product_route pr
             JOIN sections sc ON sc.id = pr.section_id
            WHERE pr.product_id = r.product_id
            ORDER BY pr.step_no LIMIT 1) birinchi ON true
         --  Oldinda turgan birinchi BOSHQA tsex — bo'limlar ekranidagi
         --  orqaga sanash ham shu ifodadan chiqadi.
         LEFT JOIN LATERAL (
           SELECT sh.milestone FROM v_product_route pr
             JOIN sections sc2 ON sc2.id = pr.section_id
             JOIN shops    sh  ON sh.id  = sc2.shop_id
            WHERE pr.product_id = r.product_id
              AND (r.step_no IS NULL OR pr.step_no > r.step_no)
              AND COALESCE(g.owner_shop_id, sc2.shop_id) IS DISTINCT FROM r.owner_shop_id
            ORDER BY pr.step_no LIMIT 1) hs ON true
        WHERE r.id = $1`, [id])).rows[0];
    if (!u) return res.status(404).json({ error: 'Konver topilmadi' });
    if (!boss && scope && !scope.includes(u.own_shop))
      return res.status(403).json({ error: 'Bu konver boshqa tsexniki' });

    //  Bo'sh yuborilgani «tegma» emas, «yo'q» degani: boshliq qo'ygan
    //  kunni olib tashlay olishi kerak, aks holda xato sana abadiy
    //  qolib ketardi.
    const kun = (v) => (v === undefined ? undefined
      : (v === null || String(v).trim() === '' ? null : String(v)));
    const due = kun(req.body.due_on);
    const fg  = kun(req.body.fg_on);
    const start = kun(req.body.start_on);

    //  ★ BOSHLANISH KUNI — faqat BOSHLANMAGAN konverga (izoh:
    //  sql/register.sql). Boshlangan konverning bosh sanasi haqiqiy
    //  kun va uni bu yerdan surib bo'lmaydi.
    if (start !== undefined) {
      //  ★ OLIB TASHLANMAYDI, FAQAT SURILADI (zavod qarori, 2026-10):
      //  menejer shu kunga ishonib mijozga chiqish sanasini aytgan
      //  bo'lishi mumkin — reja jimgina yo'qolsa va'da izsiz qolardi.
      if (start === null)
        return res.status(400).json({ error: 'Boshlanish kunini olib tashlab bo\'lmaydi — boshqa kunga surish mumkin' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start))
        return res.status(400).json({ error: 'Sana noto\'g\'ri' });
      const r = await db.query(
        `UPDATE production_units
            SET start_planned_on = $2::date,
                started_on = COALESCE($2::date, started_on)
          WHERE id = $1 AND status = 'production' AND current_section_id IS NULL
          RETURNING id`, [id, start]);
      if (!r.rowCount)
        return res.status(400).json({ error: 'Konver allaqachon boshlangan — boshlanish kuni o\'zgarmaydi' });
      await audit(req, { module: 'production', action: 'plan', entity: 'unit',
                         entity_id: id, payload: { start_on: start } });
      if (due === undefined && fg === undefined) return res.json({ ok: true });
    }

    const set = [];
    //  Oldinda tsex bo'lmasa (qadoqlashdan keyin) topshirish OMBORGA
    //  bo'ladi — qoida `planUstunlar()` da, uch joyda bir xil.
    if (due !== undefined) set.push(...planUstunlar(u.milestone, due));
    if (fg !== undefined) set.push(['fg_planned_on', fg]);
    if (!set.length) return res.status(400).json({ error: 'Sana yuborilmadi' });

    //  Bir ustun ikki marta kelsa oxirgisi qoladi: `due` ombor sanasini
    //  yozib, keyin alohida `fg` ham yuborilgan bo'lishi mumkin.
    const cols = new Map(set);
    const names = [...cols.keys()];
    await db.query(
      `UPDATE production_units SET ${
        names.map((c, i) => `${c} = $${i + 2}::date`).join(', ')} WHERE id = $1`,
      [id, ...names.map((c) => cols.get(c))]);
    await audit(req, { module: 'production', action: 'plan', entity: 'unit',
                       entity_id: id, payload: Object.fromEntries(cols) });
    res.json({ ok: true, conveyor_no: u.conveyor_no });
  }));

router.post('/:id/to-warehouse', need('production.manage'), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const u = (await client.query(
      `SELECT * FROM production_units WHERE id = $1 FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!u) throw new Error('Konver topilmadi');
    if (u.status === 'fg') throw new Error(`${u.conveyor_no}: allaqachon omborda`);
    if (u.status !== 'production')
      throw new Error(`${u.conveyor_no}: ishlab chiqarishda emas`);

    const w = (await client.query(
      `SELECT id, name FROM warehouses
        WHERE code = $1 AND kind = 'fg' AND is_active`,
      [req.body.warehouse_code || 'TM'])).rows[0];
    if (!w) throw new Error('Ombor topilmadi');

    await client.query(
      `UPDATE production_units
          SET status = 'fg', warehouse_id = $2,
              fg_on = COALESCE($3::date, fg_on, CURRENT_DATE)
        WHERE id = $1`, [u.id, w.id, req.body.fg_on || null]);
    await refreshStock(client, u.product_id);
    await audit(req, { module: 'warehouse', action: 'fg-fix', entity: 'unit',
                       entity_id: u.id,
                       payload: { conveyor_no: u.conveyor_no, to: w.name } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, conveyor_no: u.conveyor_no, warehouse: w.name });
  } catch (e) {
    await client.query('ROLLBACK');
    if (!e.status) e.status = 400;
    throw e;
  } finally { client.release(); }
}));

// ─────────────────────────────────── BIRLIK QAYERDA TURGANINI TUZATISH
//
//  Bu O'TKAZISH EMAS. O'tkazish — zavodda bo'lib o'tgan voqea, unga yangi
//  yozuv qo'shiladi. Bu esa yozuvdagi XATO: konver aslida Frezada turgan,
//  jurnalda Arra deb yozilgan. Shuning uchun yangi harakat qo'shilmaydi —
//  oxirgi harakat to'g'rilanadi, va u bilan birga jamlanma yozuv ham
//  (flow_log), aks holda hisobot konverni bir vaqtda ikki bo'limda
//  ko'rsatib turadi.
async function relocate(client, req, unitId, sectionId) {
  const u = (await client.query(
    `SELECT id, conveyor_no, product_id, qty, current_section_id, status, entered_section_on
       FROM production_units WHERE id = $1 FOR UPDATE`, [unitId])).rows[0];
  if (!u) { const e = new Error('Konver topilmadi'); e.status = 404; throw e; }
  if (Number(sectionId) === u.current_section_id) return null;

  const to = (await client.query(
    `SELECT sc.id, sc.name, sc.is_exit, sh.name AS shop
       FROM sections sc JOIN shops sh ON sh.id = sc.shop_id
      WHERE sc.id = $1`, [sectionId])).rows[0];
  if (!to) { const e = new Error("Bunday bo'lim yo'q"); e.status = 400; throw e; }

  // Marshrutdan tashqari bo'lim tanlansa keyingi qadamni hisoblab bo'lmaydi
  // va usta ekranida tugma yo'qoladi — shuning uchun oldindan rad etamiz.
  const onRoute = (await client.query(
    `SELECT 1 FROM v_product_route WHERE product_id = $1 AND section_id = $2`,
    [u.product_id, sectionId])).rowCount;
  if (!onRoute) {
    const e = new Error(`«${to.name}» bu mahsulotning marshrutida yo'q`);
    e.status = 400; throw e;
  }

  const last = (await client.query(
    `SELECT id, flow_log_id, moved_on FROM unit_moves
      WHERE unit_id = $1 ORDER BY id DESC LIMIT 1`, [unitId])).rows[0];

  if (last) {
    await client.query(`UPDATE unit_moves SET section_id = $2 WHERE id = $1`,
                       [last.id, sectionId]);
    if (last.flow_log_id)
      await client.query(`UPDATE flow_log SET section_id = $2 WHERE id = $1`,
                         [last.flow_log_id, sectionId]);
  } else {
    // Konver hali hech bir bo'limga qo'yilmagan edi — bu uning birinchi
    // joylashuvi, demak yozuv yangidan yaratiladi.
    const on = u.entered_section_on || null;
    const shiftId = await resolveShift(client, u.product_id, 1, req.user.id, on);
    const flow = (await client.query(
      `INSERT INTO flow_log (shift_id, section_id, product_id, qty_ok, worker_id, note)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [shiftId, sectionId, u.product_id, u.qty, req.user.id, u.conveyor_no])).rows[0];
    await client.query(
      `INSERT INTO unit_moves (unit_id, section_id, moved_on, worker_id, note, flow_log_id)
       VALUES ($1,$2, COALESCE($3::date, CURRENT_DATE), $4, $5, $6)`,
      [unitId, sectionId, on, req.user.id, 'Joyi tuzatildi', flow.id]);
  }

  // Joyni tuzatish holatga tegmaydi: `fg` — ombor qabulining natijasi,
  // joylashuvniki emas. Omborda turgan konverning joyini tuzatish uni
  // ombordan chiqarib yubormasligi kerak.
  await client.query(
    `UPDATE production_units SET
       current_section_id = $2,
       entered_section_on = COALESCE(entered_section_on, CURRENT_DATE)
     WHERE id = $1`, [unitId, sectionId]);

  // Lak va qadoqlash FAKT sanalari harakatlardan qaytadan hisoblanadi: joy
  // o'zgargani bilan qaysi tsexga kirgani ham o'zgargan bo'lishi mumkin.
  //
  // Hisob natija bermasa eski qiymat QOLADI. Sabab: boshlang'ich qoldiqqa
  // kiritilgan konverda haqiqiy sana qo'lda yozilgan va harakat yozuvlarida
  // yo'q — uni nolga aylantirsak, qaytarib bo'lmaydigan ma'lumot yo'qoladi.
  await client.query(
    `UPDATE production_units u SET
       lak_on  = COALESCE((SELECT MIN(m.moved_on) FROM unit_moves m
                    JOIN sections s ON s.id = m.section_id
                    JOIN shops sh   ON sh.id = s.shop_id
                   WHERE m.unit_id = u.id
                     AND COALESCE(s.milestone, sh.milestone) = 'lak'), u.lak_on),
       pack_on = COALESCE((SELECT MIN(m.moved_on) FROM unit_moves m
                    JOIN sections s ON s.id = m.section_id
                    JOIN shops sh   ON sh.id = s.shop_id
                   WHERE m.unit_id = u.id
                     AND COALESCE(s.milestone, sh.milestone) = 'pack'), u.pack_on)
     WHERE u.id = $1`, [unitId]);

  await audit(req, { module: 'production', action: 'relocate', entity: 'unit',
                     entity_id: unitId,
                     payload: { from: u.current_section_id, to: sectionId } }, client);
  return { from: u.current_section_id, to: sectionId, section: to.name, shop: to.shop };
}

// ──────────────────────────────────────────── BIRLIKNI KEYINGI BO'LIMGA O'TKAZISH
//  n dona konverni boshqa bo'limga ko'chiradi. Uch holat bor va uchalasi
//  ham bitta joyda turishi kerak: o'tkazish ham, qaytarish ham xuddi shu
//  qoidaga bo'ysunadi, aks holda ikki tomonda ikki xil mantiq paydo
//  bo'lardi va donalar yo'qolib qolardi.
//
//    1. Nishonda shu konverning bo'lagi bor  → donalar unga qo'shiladi
//    2. Butun qator ko'chadi, nishonda bo'lak yo'q → qatorning o'zi ko'chadi
//    3. Bir qismi ko'chadi, nishonda bo'lak yo'q → yangi bo'lak ochiladi
//
//  Qator bo'shab qolsa o'chiriladi, tarixi esa qo'shilgan qatorga
//  ko'chiriladi: konveyer raqamining tarixi butun qolishi kerak.
//
//  `toSection` NULL bo'lishi mumkin — qaytarishda konver boshlanmagan
//  holatiga tushadi.
//  ★ BRON DONA BILAN BIRGA YURADI (zavod qarori, 2026-09).
//
//  16 talik konverning 8 tasi buyurtmada edi; boshliq 8 tasini
//  keyingi bo'limga o'tkazdi — va buyurtma ORQADA qolib, bo'sh
//  bo'lak oldinga ketdi. Sabab: bron `unit_id` ga bog'langan va
//  konver bo'linganda u ESKI qatorda qolardi.
//
//  Mijozga va'da qilingan dona ham, sana ham shundan buziladi:
//  konverning omborga tushish kuni QATORNING qadamidan
//  hisoblanadi, ya'ni orqada qolgan bronning muddati haqiqatdan
//  uzoqlashib borardi — savdo esa buni faqat mijoz kutib
//  qolganda bilardi.
//
//  ★ VA ENG YOMONI: bo'lak keyingi bo'limda O'Z BO'LAGI bilan
//  uchrashsa eski qator O'CHADI, `unit_reservations` esa
//  `ON DELETE CASCADE` — ya'ni butun bron JIMGINA yo'qolardi.
//  Buyurtma «Boshlanmagan» bo'lib qolar, konver esa bo'sh bo'lib
//  ko'rinardi va buni hech narsa aytmasdi.
//
//  Shuning uchun bron ko'chirilayotgan DONAGA ergashadi — nechtasi
//  ko'chsa, shunchasi (`limit`). Uchrashganda qo'shiladi: bitta
//  qatorga bitta konverdan bitta bron (`UNIQUE`).
async function bronKochir(client, fromId, toId, limit) {
  if (!toId || fromId === toId) return 0;
  const bron = (await client.query(
    `SELECT id, order_item_id, qty, created_by FROM unit_reservations
      WHERE unit_id = $1 ORDER BY id`, [fromId])).rows;
  let qoldi = limit == null ? Infinity : Number(limit);
  let kochdi = 0;
  for (const b of bron) {
    if (qoldi <= 0) break;
    const k = Math.min(Number(b.qty), qoldi);
    await client.query(
      `INSERT INTO unit_reservations (unit_id, order_item_id, qty, created_by)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (unit_id, order_item_id)
       DO UPDATE SET qty = unit_reservations.qty + $3, changed_at = NOW()`,
      [toId, b.order_item_id, k, b.created_by]);
    if (k >= Number(b.qty))
      await client.query(`DELETE FROM unit_reservations WHERE id = $1`, [b.id]);
    else
      await client.query(
        `UPDATE unit_reservations SET qty = qty - $2 WHERE id = $1`, [b.id, k]);
    qoldi -= k;
    kochdi += k;
  }
  return kochdi;
}

//  ★ BRON BO'LAKDAN KO'P BO'LIB QOLMAYDI (zavod qarori, 2026-10).
//  Qisman jo'natish va qisman qabulda bron ESKI qatorda qoladi
//  (izoh: `handoverOne`, `acceptStock`) — lekin eski qatorda qolgan
//  dona brondan KAM bo'lishi mumkin: 10 talik konver, 10 tasi
//  buyurtmada, mudir 2 tasini qabul qildi va 8 tasi qoldi. Shart
//  yo'q edi va qatorda 8 dona, 10 bron turib qolardi.
//
//  Natijasi chiqarishda bilinardi: `/ship` bron 10 ni ko'rib
//  buyurtmani to'liq deb o'tkazardi, konverdan esa 8 tasi chiqardi —
//  yuk xatida 10, mijozning qarzida 8.
//
//  Shuning uchun ORTIQCHASI ajralgan bo'lak bilan ketadi: eski
//  qatorda o'z donasicha bron qoladi, qolgani yangi bo'lakka ko'chadi.
async function bronOrtigi(client, fromId, toId) {
  const r = (await client.query(
    `SELECT u.qty, COALESCE((SELECT SUM(x.qty) FROM unit_reservations x
                              WHERE x.unit_id = u.id), 0)::int AS bron
       FROM production_units u WHERE u.id = $1`, [fromId])).rows[0];
  const ortiq = r ? Number(r.bron) - Number(r.qty) : 0;
  if (ortiq > 0) await bronKochir(client, fromId, toId, ortiq);
}

//  ★ BO'SHAB QOLGAN QATOR O'CHADI — TARIXI QOLADI. Bo'laklar
//  uchrashganda qator birlashadi va bo'shab qolgani o'chiriladi. O'sha
//  qatorga ilingan hamma narsa AVVAL tirik qatorga ko'chadi.
//
//  Ilgari faqat `unit_moves` ko'chirilardi va qolgani ikki xil yo'ldan
//  yo'qolardi. Biri — JIM: `ON DELETE CASCADE` bilan bog'langan yozuv
//  o'chib ketardi, ya'ni o'sha bo'lakka sarflangan MATERIAL ham
//  tannarxdan tushib qolardi (`material_moves` da FK yo'q, ya'ni u
//  o'chmaydi ham — yo'q konverga ilinib qolardi: undan ham yomoni).
//  Ikkinchisi — BAQIRIB: `unit_requests` va `wh_return_items` da
//  `ON DELETE` yo'q, ya'ni o'chirish FK xatosi bilan yiqilardi va
//  ekranda «update or delete on table "production_units" violates
//  foreign key constraint» chiqardi — usta o'tkaza olmasdi.
//
//  Ro'yxat SHU YERDA, bitta joyda: konverga ilinadigan yangi jadval
//  qo'shilsa bitta qator yoziladi va u ikki yo'lning hech qaysisiga
//  tushmaydi.
async function birlashtir(client, eski, tirik) {
  //  Tarix va hujjatlar — to'g'ridan-to'g'ri ko'chadi.
  for (const q of [
    `UPDATE unit_moves      SET unit_id = $2 WHERE unit_id = $1`,
    `UPDATE unit_requests   SET unit_id = $2 WHERE unit_id = $1`,
    `UPDATE wh_return_items SET unit_id = $2 WHERE unit_id = $1`,
    `UPDATE warehouse_moves SET unit_id = $2 WHERE unit_id = $1`,
    //  Sarflangan xom ashyo: bog'lanish polimorf (`to_kind`), ya'ni FK
    //  yo'q — ko'chirilmasa yozuv yo'q konverda qolib ketardi va
    //  tannarx uni hech qachon topmasdi.
    `UPDATE material_moves  SET to_id = $2
      WHERE to_kind = 'unit' AND to_id = $1`,
  ]) await client.query(q, [eski, tirik]);

  //  Kalitida konver bor jadvallar: tirik qatorda o'sha yozuv allaqachon
  //  bo'lishi mumkin, shuning uchun ko'chirish emas, QO'SHISH.
  await client.query(
    `INSERT INTO unit_no_material (unit_id, section_id, worker_id, created_at)
     SELECT $2, section_id, worker_id, created_at FROM unit_no_material
      WHERE unit_id = $1
     ON CONFLICT (unit_id, section_id) DO NOTHING`, [eski, tirik]);
  await client.query(
    `INSERT INTO unit_bron_seen (worker_id, unit_id, seen_at)
     SELECT worker_id, $2, seen_at FROM unit_bron_seen WHERE unit_id = $1
     ON CONFLICT (worker_id, unit_id) DO NOTHING`, [eski, tirik]);
}

//  ★ TA'MINOTGA XABAR (zavod qarori, 2026-11; `prod_new`, `prod_start`).
//  Ta'minotchi xom ashyoni OLDINDAN olib kelishi kerak, ya'ni zavodga
//  qanday konver kelgani va qaysi biri ishga tushgani unga kerak — u
//  esa bo'limlar ekranini ochmaydi. Kimga — huquqdan
//  (`purchasing.manage`, 4-qoida), har xodim turini o'zi o'chira oladi.
async function taminotXabari(client, kind, unitId, qty, bolimId) {
  const r = (await client.query(
    `SELECT u.conveyor_no, u.order_no, u.color, u.note, p.name AS product,
            g.name AS turi, c.name AS mijoz, s.name AS bolim, sh.name AS tsex
       FROM production_units u
       JOIN products p ON p.id = u.product_id
       LEFT JOIN product_groups g ON g.id = p.group_id
       LEFT JOIN customers c ON c.id = u.customer_id
       LEFT JOIN sections s ON s.id = $2
       LEFT JOIN shops sh ON sh.id = s.shop_id
      WHERE u.id = $1`, [unitId, bolimId || null])).rows[0];
  if (!r) return;
  const qator = [`${r.conveyor_no} · ${[r.product, r.turi].filter(Boolean).join(' · ')} · ${qty} ta`];
  if (r.color) qator.push(`Rangi: ${r.color}`);
  if (r.order_no) qator.push(`Zakaz: ${r.order_no}${r.mijoz ? ' · ' + r.mijoz : ''}`);
  if (r.bolim) qator.push(`Bo'lim: ${r.bolim}${r.tsex ? ' · ' + r.tsex : ''}`);
  if (r.note) qator.push(`Izoh: ${r.note}`);
  await notify.queue({
    permission_code: 'purchasing.manage', module: 'production', kind,
    title: kind === 'prod_new' ? 'Ishlab chiqarishga yangi konver'
                               : 'Konver ishga tushdi',
    body: qator.join('\n'),
  }, client);
}

async function placePieces(client, req, u, toSection, n, movedOn) {
  //  ★ BOSH SANA — ISHGA TUSHGAN KUN (zavod qarori, 2026-10). Konver
  //  «boshlanmagan» bo'lib ochiladi va bosh sana ochilgan kun bo'lib
  //  qolardi: tsex uni bir hafta keyin boshlasa ham muddatlar o'sha
  //  kundan sanalardi va lak, qadoqlash, T/M ombor sanalari haqiqatdan
  //  oldinda turardi. Endi birinchi bo'limga kirgan kun — bosh sana,
  //  va marshrut sanalari shundan hisoblanadi (izoh: sql/register.sql).
  const boshlanmoqda = !!toSection && u.status === 'production' && !u.current_section_id;
  const sibling = toSection ? (await client.query(
    `SELECT id FROM production_units
      WHERE conveyor_no = $1 AND id <> $2 AND status = 'production'
        AND current_section_id = $3
        --  ★ RANGI BOSHQA BO'LAK QO'SHILMAYDI (zavod qarori, 2026-11).
        --  Bitta raqamda ikki rang bo'ladi (5 tasi oq, 5 tasi venge) va
        --  qo'shilsa bittasining rangi jimgina yo'qolardi.
        AND color IS NOT DISTINCT FROM $4
        AND fabric IS NOT DISTINCT FROM $5
      ORDER BY id LIMIT 1 FOR UPDATE`,
    [u.conveyor_no, u.id, toSection, u.color ?? null, u.fabric ?? null])).rows[0] : null;
  const whole = n >= u.qty;
  if (boshlanmoqda) await taminotXabari(client, 'prod_start', u.id, Math.min(n, u.qty), toSection);

  if (sibling) {
    await client.query(
      `UPDATE production_units SET qty = qty + $2,
              entered_section_on = COALESCE($3::date, entered_section_on)
        WHERE id = $1`, [sibling.id, n, movedOn || null]);
    //  Butun qator ko'chsa bronning HAMMASI ko'chadi: qator
    //  o'chirilishidan OLDIN — `ON DELETE CASCADE` uni yo'q qilardi.
    await bronKochir(client, u.id, sibling.id, whole ? null : n);
    if (whole) {
      await birlashtir(client, u.id, sibling.id);
      await client.query(`DELETE FROM production_units WHERE id = $1`, [u.id]);
    } else {
      await client.query(`UPDATE production_units SET qty = qty - $2 WHERE id = $1`,
                         [u.id, n]);
    }
    return sibling.id;
  }

  if (whole) {
    await client.query(
      `UPDATE production_units
          SET current_section_id = $2::int,
              entered_section_on = $3::date,
              started_on = CASE WHEN $4 THEN COALESCE($3::date, CURRENT_DATE)
                                ELSE started_on END,
              --  Reja bajarildi — endi haqiqiy kun bor.
              start_planned_on = CASE WHEN $4 THEN NULL ELSE start_planned_on END
        WHERE id = $1`, [u.id, toSection, movedOn || null, boshlanmoqda]);
    return u.id;
  }

  //  Bo'lak YANGI qator bo'ldi: bron ko'chgan dona bilan birga
  //  ketadi. `clonePart` ning O'ZIDA qilinmaydi — jo'natish,
  //  ombordagi qisman qabul va vitrinaga ko'chirish ham o'sha
  //  funksiyadan o'tadi va u yerda bron ESKI qatorda qolishi kerak
  //  (izoh: `handoverOne`).
  const yangi = await clonePart(client, req, u, n, { toSection, movedOn });
  //  Boshlangani YANGI bo'lak; qolgani hali boshlanmagan va o'z
  //  sanasini kutadi.
  if (boshlanmoqda)
    await client.query(
      `UPDATE production_units SET started_on = COALESCE($2::date, CURRENT_DATE)
        WHERE id = $1`, [yangi, movedOn || null]);
  await bronKochir(client, u.id, yangi, n);
  return yangi;
}

//  Konverdan n dona ajratib, yangi qator qiladi. Tarix (unit_moves) ESKI
//  qatorda qoladi: konveyer raqami bitta, tarix ham shu raqamniki.
//
//  `keepPlace` — bo'lak joyidan qimirlamaydi. Savdo shundan foydalanadi:
//  10 talik konverdan 4 tasi buyurtmaga biriktiriladi, qolgan 6 tasi
//  o'sha omborda bo'sh turaveradi (modules/sales.js). Usiz `toSection`
//  bo'sh bo'lgani "boshlanmagan holatga qaytar" degani — harakatni
//  bekor qilish shunga tayanadi va ikkisi bir xil bo'lib qolmasligi kerak.
async function clonePart(client, req, u, n, { toSection = null, movedOn = null,
                                              keepPlace = false } = {}) {
  const row = (await client.query(
    `INSERT INTO production_units
       (conveyor_no, part, order_no, product_id, qty, started_on,
        current_section_id, entered_section_on, customer_id, unit_price,
        status, is_opening, note, created_by, color, fabric,
        lak_planned_on, lak_on, pack_planned_on, pack_on, fg_planned_on, fg_on,
        next_shop_planned_on, is_stock,
        fg_receipt_id, buy_price, warehouse_id, fg_by)
     SELECT conveyor_no,
            (SELECT MAX(part) + 1 FROM production_units WHERE conveyor_no = u.conveyor_no),
            order_no, product_id, $2, started_on,
            CASE WHEN $6 THEN current_section_id ELSE $3::int END,
            CASE WHEN $6 THEN entered_section_on ELSE $4::date END,
            customer_id, unit_price,
            status, is_opening, note, $5, color, fabric,
            lak_planned_on, lak_on, pack_planned_on, pack_on, fg_planned_on,
            -- Omborga kirgan kun ham ko'chadi: bo'laklar bir kunda kirgan,
            -- va usiz bo'lak ombor qoldig'ida sanasiz turib qolardi.
            fg_on,
            -- Topshirish belgisi KO'CHIRILMAYDI: yangi bo'lak boshqa
            -- bo'limda va uni qaytadan jo'natish kerak bo'ladi.
            next_shop_planned_on, is_stock,
            -- ★ KIRIM HUJJATI IZI HAM KO'CHADI (zavod qarori, 2026-10).
            -- Matras hujjati qatorlarini KONVERLARDAN o'qiydi
            -- (v_fg_receipts, v_supplier_debt) va iz ko'chmasa har
            -- chiqarishda ajralgan bo'lak hujjatdan TUSHIB qolardi:
            -- ta'minotchining qarzi ham, dalolatnoma ham kamayib borardi.
            -- Ombor va kim qabul qilgani ham — bo'lak o'sha javonda.
            fg_receipt_id, buy_price, warehouse_id, fg_by
       FROM production_units u WHERE id = $1
     RETURNING id`,
    [u.id, n, toSection, movedOn || null, req.user.id, keepPlace])).rows[0].id;
  await client.query(`UPDATE production_units SET qty = qty - $2 WHERE id = $1`, [u.id, n]);
  return row;
}

//  ★ XOM ASHYOSIZ BO'LIMDAN O'TKAZILMAYDI (zavod qarori, 2026-09;
//  izoh: sql/materials.sql). Konver ketgandan keyin o'sha bo'limda nima
//  sarflangani BOSHQA hech qachon yozilmaydi: usta keyingi ishga o'tadi
//  va kecha nima ishlatilgani esida qolmaydi. Tannarx esa aynan shu
//  yozuvlardan yig'iladi.
//
//  Tekshiruv KELGAN bo'lim uchun emas, KETAYOTGAN bo'lim uchun: material
//  konver TURGAN joyda sarflanadi. Shuning uchun boshlanmagan konverda
//  (bo'limi yo'q) savol ham yo'q.
//
//  ★ QAYSI BO'LIMDA — BIR MARTA AYTILADI (`sections.needs_material`).
//  Hamma bo'limga qo'yilsa usta yig'ish bo'limida har konverda
//  «biriktirilmaydi» tugmasini bosib yurardi: u yerda material umuman
//  sarflanmaydi va javob har safar bir xil.
//
//  Savol BITTA joyda — o'tkazish ham, o'tkazishdan oldingi tekshiruv ham
//  shundan o'tadi: ikki nusxada bo'lsa ekranda so'ralgan konverlar
//  ro'yxati server to'xtatganidan boshqacha bo'lib qolardi.
async function xomYoqmi(client, unitId) {
  const { rows } = await client.query(
    `SELECT u.id, u.conveyor_no, s.id AS section_id, s.name AS section
       FROM production_units u
       JOIN sections s ON s.id = u.current_section_id
      WHERE u.id = $1
        AND COALESCE(s.needs_material, false)
        AND NOT EXISTS (SELECT 1 FROM material_moves mm
                         WHERE mm.to_kind = 'unit' AND mm.to_id = u.id
                           AND mm.section_id = s.id AND mm.status = 'ok')
        AND NOT EXISTS (SELECT 1 FROM unit_no_material nm
                         WHERE nm.unit_id = u.id AND nm.section_id = s.id)`,
    [unitId]);
  return rows[0] || null;
}

//  ★ QOPLASH SARFISIZ T/M OMBORGA YO'Q (zavod qarori, 2026-10;
//  `section_material_groups`). SP suyanchig'iga mato stul tsexining
//  Qoplash bo'limida qoplanadi va konver u yerga marshrut bilan
//  bormaydi — ya'ni bo'limdan o'tishdagi savol (`xomYoqmi`) uni hech
//  qachon so'ramaydi. Sarf yozilmasa matoning puli tannarxdan jimgina
//  tushib qolardi. Shuning uchun chegara oxirida: omborga JO'NATISHDA
//  ham, QABUL qilishda ham.
//
//  Sarf RAQAM bo'yicha qaraladi (tannarx qoidasi): konver bo'linadi va
//  mato qaysi bo'lakka yozilgani tasodif. Qaytaradi: yetishmayotgan
//  bo'lim nomi, yoki null.
//  ★ XOM ASHYO TASDIG'I (zavod qarori, 2026-11; izoh: sql/units.sql).
//  Shart BITTA joyda: ombor qabuli, qabul ro'yxati, menyudagi navbat va
//  tasdiqlovchining ro'yxati shundan o'qiydi. Belgili xodim yo'q bo'lsa
//  qoida uxlaydi — deploy kuni ombor to'xtab qolmasin.
const MAT_YOQIQ = `EXISTS (SELECT 1 FROM workers WHERE active AND mat_approver)`;
const MAT_KUTADI = (u = 'u') => `(${u}.mat_ok_at IS NULL AND ${MAT_YOQIQ})`;

async function qoplamaYoqmi(client, unitId) {
  const { rows } = await client.query(
    `SELECT u.conveyor_no, s.name AS section, sh.name AS shop
       FROM production_units u
       JOIN products p ON p.id = u.product_id
       JOIN section_material_groups smg ON smg.group_id = p.group_id
       JOIN sections s ON s.id = smg.section_id
       LEFT JOIN shops sh ON sh.id = s.shop_id
      WHERE u.id = $1
        AND NOT EXISTS (
          SELECT 1 FROM material_moves mm
            JOIN production_units u2 ON u2.id = mm.to_id
           WHERE mm.to_kind = 'unit' AND mm.status = 'ok'
             AND mm.section_id = s.id
             AND lower(u2.conveyor_no) = lower(u.conveyor_no))
      LIMIT 1`, [unitId]);
  const r = rows[0];
  if (r) throw new Error(
    `${r.conveyor_no}: «${r.section}» bo'limida xom ashyo biriktirilmagan`
    + `${r.shop ? ` (${r.shop})` : ''} — avval ▣ bilan mato yozilsin`);
}

//  ★ SAVOL BIR YO'LA BERILADI (zavod qarori, 2026-09). Ilgari xato
//  BIRINCHI konverda to'xtardi va ekranda o'shaning raqami turardi:
//  boshliq «bu bo'limda biriktirilmaydi» ni bosardi, belgi bittasiga
//  tushardi va o'tkazish yana to'xtardi — endi ikkinchisida. Yigirmata
//  tanlangan konverda bu yigirma bosish va har safar AYNAN bir xil
//  ko'rinadigan oyna bo'lardi: usta tugma umuman ishlamayapti deb
//  o'qirdi.
//
//  Shuning uchun xabarda HAMMASI keladi (`units`) va ekrandagi bitta
//  bosish hammasiga belgi qo'yadi.
function xomXato(royxat) {
  const e = new Error(royxat.length === 1
    ? `${royxat[0].conveyor_no}: «${royxat[0].section}» bo'limida ` +
      'xom ashyo biriktirilmagan'
    : `${royxat.length} ta konverda xom ashyo biriktirilmagan: ` +
      royxat.map((x) => x.conveyor_no).join(', '));
  //  Sahifa shu belgiga qarab «Bu bo'limda biriktirilmaydi» tugmasini
  //  chizadi — xabar matnini o'qib chiqish emas (matn ertaga o'zgarsa
  //  tugma yo'qolib qolardi).
  e.code = 'xom-ashyo-yoq';
  e.unit_id = royxat[0].id;
  e.section_id = royxat[0].section_id;
  e.units = royxat;
  return e;
}

//  ★ ISHBAY OYLIK — BO'LIMDAN KETAYOTGANDA (zavod qarori, 2026-11;
//  izoh: sql/cash.sql). Narxi bor bo'limdan (`sections.piece_rate`)
//  konver OLDINGA o'tganda o'sha bo'limning xodimiga dona × narx
//  yoziladi. Orqaga qaytarish ishbay emas — ish takrorlanadi, lekin
//  pul ikkinchi marta yozilmasin.
//
//  ★ BITTA RAQAM — BIR MARTA. Konver bo'linadi va bo'laklar oldinga-
//  orqaga yuradi: shu bo'limda shu RAQAM uchun allaqachon yozilgan dona
//  ayiriladi va raqamning umumiy donasidan oshmaydi. Aks holda qaytib
//  kelgan bo'lak qayta o'tganda ish ikki marta to'lanardi.
//
//  Savol BITTA joyda: o'tkazishdan oldingi to'plangan savol ham,
//  o'tkazishning o'zi ham shundan o'tadi (xom ashyo bilan bir xil sabab).
async function ishbayKerak(client, unitId, targetId, qty) {
  const u = (await client.query(
    `SELECT u.id, u.conveyor_no, u.product_id, u.qty, u.current_section_id,
            s.name AS section,
            --  Model narxi bo'limnikidan USTUN (product_piece_rates)
            COALESCE(pr.rate, s.piece_rate) AS piece_rate
       FROM production_units u
       JOIN sections s ON s.id = u.current_section_id
       LEFT JOIN product_piece_rates pr
              ON pr.product_id = u.product_id AND pr.section_id = s.id
      WHERE u.id = $1 AND u.status = 'production'
        AND COALESCE(pr.rate, s.piece_rate) > 0`,
    [unitId])).rows[0];
  if (!u) return null;
  const route = (await client.query(
    `SELECT section_id, step_no FROM v_product_route WHERE product_id = $1
      ORDER BY step_no`, [u.product_id])).rows;
  const cur = route.findIndex((r) => r.section_id === u.current_section_id);
  if (cur < 0) return null;
  const to = targetId ? route.findIndex((r) => r.section_id === Number(targetId)) : cur + 1;
  if (!(to > cur) || to >= route.length) return null;
  const n = qty == null || qty === '' ? u.qty : Number(qty);
  const { rows: [h] } = await client.query(
    `SELECT (SELECT COALESCE(SUM(qty), 0) FROM production_units
              WHERE conveyor_no = $1 AND status <> 'cancelled') AS jami,
            (SELECT COALESCE(SUM(qty), 0) FROM piece_work
              WHERE conveyor_no = $1 AND section_id = $2
                AND kind = 'bolim') AS yozilgan`,
    [u.conveyor_no, u.current_section_id]);
  const dona = Math.min(n, Number(h.jami) - Number(h.yozilgan));
  if (!(dona > 0)) return null;
  return { id: u.id, conveyor_no: u.conveyor_no, product_id: u.product_id,
           section_id: u.current_section_id, section: u.section,
           rate: Number(u.piece_rate), qty: dona };
}

//  Bo'limning xodimlari — shtatdagi joyi o'sha bo'lim (`workers.section_id`).
//  Ro'yxat kodga yozilmaydi (4-qoida): xodim Xodimlar sahifasida bo'limga
//  biriktiriladi va shu zahoti shu yerda chiqadi.
async function bolimXodimlari(client, sectionId) {
  return (await client.query(
    `SELECT id, name FROM workers WHERE active AND section_id = $1 ORDER BY name`,
    [sectionId])).rows;
}

//  Belgi bilan qaytadi — sahifa unga qarab «kim bajardi» oynasini
//  ochadi (xom ashyo savoli bilan bir xil idiom).
async function ishbayXato(client, royxat) {
  const bolim = new Map();
  for (const x of royxat) {
    if (!bolim.has(x.section_id))
      bolim.set(x.section_id, { section_id: x.section_id, section: x.section,
                                rate: x.rate, units: [],
                                staff: await bolimXodimlari(client, x.section_id) });
    bolim.get(x.section_id).units.push({ id: x.id, conveyor_no: x.conveyor_no, qty: x.qty });
  }
  const e = new Error(`Ishbay: «${[...bolim.values()].map((b) => b.section).join('», «')}» ` +
    "bo'limida ishni kim bajarganini tanlang");
  e.code = 'ishbay';
  e.sections = [...bolim.values()];
  return e;
}

//  ★ KONVER BO'LAKLARI
//
//  Bitta o'tkazishda konverning HAMMASI emas, bir qismi ketishi mumkin:
//  10 ta stulning 3 tasi Zborkaga o'tadi, 7 tasi Shkurkada qoladi. Shunda
//  konver ikkita qator bo'ladi — bir xil raqam, har biri o'z bo'limida.
//
//  Bo'laklar uchrashsa QO'SHILADI: keyin qolgan 7 tasi ham Zborkaga
//  o'tsa, u yerda bitta 10 lik qator qoladi va bo'sh qolgan qator
//  o'chiriladi (tarixi qo'shilgan qatorga ko'chiriladi). Shu sababdan
//  ustalar donama-dona o'tkazsa ham qatorlar ko'payib ketmaydi.
async function moveOne(client, req, { unit_id, section_id, moved_on, qty, qty_defect,
                                      defect_reason, note, plan_on, ishchi }) {
  const u = (await client.query(
    `SELECT * FROM production_units WHERE id = $1 FOR UPDATE`, [unit_id])).rows[0];
  if (!u) throw new Error('Konver topilmadi');
  if (u.status === 'cancelled') throw new Error(`${u.conveyor_no}: bekor qilingan`);

  const route = (await client.query(
    `SELECT section_id, step_no FROM v_product_route WHERE product_id = $1 ORDER BY step_no`,
    [u.product_id])).rows;
  if (!route.length) throw new Error(`${u.conveyor_no}: marshrut biriktirilmagan`);

  // Bo'lim ko'rsatilmasa — marshrutdagi keyingisi
  let target = section_id;
  if (!target) {
    const cur = route.findIndex((r) => r.section_id === u.current_section_id);
    const next = route[cur + 1];
    if (!next) throw new Error(`${u.conveyor_no}: marshrut tugagan`);
    target = next.section_id;
  } else if (!route.some((r) => r.section_id === Number(target))) {
    throw new Error(`${u.conveyor_no}: bo'lim marshrutda yo'q`);
  }

  const sec = (await client.query(
    `SELECT s.is_exit, s.shop_id, sh.name AS shop,
            COALESCE(s.milestone, sh.milestone) AS milestone,
            --  Marshrutdagi o'rni: undan keyin qaysi tsex turganini
            --  topish uchun kerak (izoh: keyingiTsex).
            (SELECT step_no FROM v_product_route
              WHERE product_id = $2 AND section_id = s.id) AS step_no
       FROM sections s JOIN shops sh ON sh.id = s.shop_id
      WHERE s.id = $1`, [target, u.product_id])).rows[0];

  // ★ JAVOBGAR TSEX
  //   Bo'lim konver QAYERDA ekanini aytadi, javobgar tsex esa KIM uni
  //   boshqarayotganini. Stulning lak ishi lak tsexining kabinasida
  //   bajariladi, lekin uni stul tsexi boshlig'i yuritadi — shuning uchun
  //   quyidagi hamma qoida bo'limning tsexiga emas, JAVOBGARGA tayanadi.
  //   Guruhga javobgar biriktirilmagan bo'lsa (penal, kamod, sp, stol)
  //   javobgar — turgan joyining tsexi, ya'ni eskicha.
  const owner = (await client.query(
    `SELECT g.owner_shop_id FROM products p
       JOIN product_groups g ON g.id = p.group_id
      WHERE p.id = $1`, [u.product_id])).rows[0]?.owner_shop_id || null;
  const shopOf = (sectionShopId) => owner || sectionShopId;
  const toShop = shopOf(sec.shop_id);

  // ★ QABUL QILISH QOIDASI
  //   Konverni X tsexining bo'limiga o'tkazish uchun X tsexi doirasida
  //   bo'lish kerak. Bundan ikki narsa o'z-o'zidan kelib chiqadi:
  //     · tsex ichidagi harakatni o'sha tsex boshlig'i qiladi;
  //     · tsexdan tsexga o'tkazishni QABUL QILUVCHI tomon bosadi.
  //   Ya'ni "topshirdim" degan alohida tugma va alohida holat kerak emas —
  //   konver oldingi tsexning oxirgi bo'limida turibdi degani "topshirishga
  //   tayyor" degani, va uni faqat keyingi tsex o'ziga ola oladi. Kim qabul
  //   qilgani va qachon — unit_moves da allaqachon yoziladi.
  const scope = scopeOf(req);
  if (scope && !scope.includes(toShop)) {
    const kim = owner
      ? (await client.query(`SELECT name FROM shops WHERE id = $1`, [owner])).rows[0].name
      : sec.shop;
    throw new Error(
      `${u.conveyor_no}: «${kim}» sizning doirangizda emas — ` +
      `konverni o'sha tsex boshlig'i boshqaradi`);
  }

  // Keyingi tsexga topshirish rejasi faqat konver HAQIQATAN boshqa tsexga
  // o'tganda tozalanadi. Tsex ichidagi harakat (arra → freza) rejaga
  // tegmasligi kerak: aks holda boshliq qo'ygan muddat birinchi
  // o'tkazishdayoq yo'qoladi.
  const from = u.current_section_id ? (await client.query(
    `SELECT shop_id FROM sections WHERE id = $1`, [u.current_section_id])).rows[0] : null;
  // Javobgar o'zgardimi — bo'lim tsexi emas. Stul lak bo'limiga o'tganda
  // javobgar o'zgarmaydi: topshirish ham, reja sanasini tozalash ham
  // kerak emas, chunki konver boshqa odamning qo'liga o'tmadi.
  const shopChanged = !from || shopOf(from.shop_id) !== toShop;

  // Tsexdan tsexga o'tish — ikki bosqich. Jo'natuvchi «jo'natdim» demaguncha
  // qabul qilib bo'lmaydi: aks holda ikkinchi bosqichning ma'nosi qolmaydi
  // va «men topshirmagandim» degan bahs qaytadan paydo bo'ladi.
  if (shopChanged && from && !(u.handover_on && u.handover_shop_id === shopOf(from.shop_id)))
    throw new Error(`${u.conveyor_no}: hali jo'natilmagan — oldingi tsex «jo'natdim» deyishi kerak`);

  //  ★ XOM ASHYOSIZ BO'LIMDAN O'TKAZILMAYDI (zavod qarori, 2026-09;
  //  izoh: sql/materials.sql). Konver ketgandan keyin o'sha bo'limda
  //  nima sarflangani BOSHQA hech qachon yozilmaydi: usta keyingi
  //  ishga o'tadi va kecha nima ishlatilgani esida qolmaydi. Tannarx
  //  esa aynan shu yozuvlardan yig'iladi.
  //
  //  Tekshiruv KELGAN bo'lim uchun emas, KETAYOTGAN bo'lim uchun:
  //  material konver TURGAN joyda sarflanadi. Shuning uchun
  //  boshlanmagan konverda (bo'limi yo'q) savol ham yo'q.
  //
  //  Har bo'limda material sarflanmaydi — yig'ish ba'zan qo'l mehnati.
  //  Shuning uchun yo'l ochiq: usta «bu bo'limda biriktirilmaydi» deb
  //  belgilaydi va konver o'tadi. Belgi YOZUV bo'lib qoladi
  //  (`unit_no_material`): kim va qachon aytgani ko'rinib turadi.
  //
  //  ★ QAYSI BO'LIMDA — BIR MARTA AYTILADI (`sections.needs_material`,
  //  izoh: sql/materials.sql). Hamma bo'limga qo'yilsa usta yig'ish
  //  bo'limida har konverda «biriktirilmaydi» tugmasini bosib
  //  yurardi: u yerda material umuman sarflanmaydi va javob har safar
  //  bir xil.
  const yoq = await xomYoqmi(client, u.id);
  if (yoq) throw xomXato([yoq]);

  const defect = Number(qty_defect) || 0;
  if (defect > 0 && !defect_reason) throw new Error('Brak uchun sabab kodi majburiy');

  // Nechta dona ketadi. Ko'rsatilmasa — hammasi (eskicha xulq).
  const n = qty == null || qty === '' ? u.qty : Number(qty);
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`${u.conveyor_no}: soni butun va noldan katta bo'lishi kerak`);
  if (n > u.qty)
    throw new Error(`${u.conveyor_no}: bu yerda ${u.qty} ta bor, ${n} tasini o'tkazib bo'lmaydi`);
  if (defect > n) throw new Error(`${u.conveyor_no}: brak soni o'tkazilayotgan sondan ko'p`);

  //  ★ ISHBAY — joyidan qimirlamasidan OLDIN: bo'limi o'zgargach
  //  qaysi bo'limning ishi ekani yo'qoladi.
  const ish = await ishbayKerak(client, u.id, target, n);
  let ishKim = null;
  if (ish) {
    ishKim = Number((ishchi || {})[ish.section_id]) || null;
    if (!ishKim) throw await ishbayXato(client, [ish]);
    const ok = (await client.query(
      `SELECT 1 FROM workers WHERE id = $1 AND active AND section_id = $2`,
      [ishKim, ish.section_id])).rowCount;
    if (!ok) throw new Error(`${u.conveyor_no}: tanlangan xodim «${ish.section}» ` +
                             "bo'limida emas");
  }

  const row = await placePieces(client, req, u, target, n,
                                moved_on || new Date().toISOString().slice(0, 10));

  // Keyingi tsexga topshirish rejasi faqat konver HAQIQATAN boshqa tsexga
  // o'tganda tozalanadi. Holat va T/M ombor sanasiga esa tegilmaydi:
  // chiqish bo'limiga kirish mahsulotni omborga tushirmaydi, uni ombor
  // mudiri qabul qiladi (POST /stock/accept).
  //
  //  ★ QABUL QILGAN TSEX O'ZIDAN KEYINGISIGA MUDDAT QO'YADI.
  //
  //  Konver boshqa tsexdan kelgan bo'lsa, uni olgan boshliq o'sha
  //  zahoti «men buni qachon topshiraman» degan savolga javob beradi:
  //  lak tsexi qadoqlashga, qadoqlash esa T/M omborga. Aks holda sana
  //  faqat birinchi tsexda qo'yilardi va zanjirning o'rtasi
  //  ko'rinmasdi.
  //
  //  Sanasi o'zi chiqadigan tsexda so'ralmaydi.
  //
  //  ★ BELGI KONVERNING EGASINIKI, QABUL QILGAN TSEXNIKI EMAS. Konver
  //  qaysi tsexniki ekani marshrutni BOSHLAYDIGAN qadamdan chiqadi
  //  (`shopOfProduct`, izoh: CLAUDE.md) — turgan joyidan emas: stul lak
  //  bo'limiga o'tganda ham stul tsexiniki bo'lib qoladi va qoidasi
  //  o'zgarmasligi kerak. Ilgari qabul qilgan tsexning belgisi
  //  o'qilardi va lak tsexi `plan_auto` bo'lmagani uchun STULDA ham
  //  sana so'ralardi — holbuki stulda u marshrutdan o'zi chiqadi.
  if (shopChanged) {
    const keyingi = await keyingiTsex(client, u.product_id, sec.step_no, owner, toShop);
    const tsex = (await client.query(
      `SELECT COALESCE(plan_auto, false) AS auto FROM shops WHERE id = $1`,
      [await shopOfProduct(client, u.product_id)])).rows[0];
    const due = String(plan_on || '').trim() || null;
    if (!tsex?.auto && from && !due)
      throw new Error(`${u.conveyor_no}: ${keyingi?.name || 'T/M ombor'}ga ` +
        `topshirish sanasi kiritilmagan`);

    const set = planUstunlar(keyingi?.milestone, due);
    //  Reja tozalanadi va yangisi yoziladi: eski tsexning sanasi
    //  yangisiniki bo'lib qolmasin.
    await client.query(
      `UPDATE production_units SET ${
        set.map((c, i) => `${c[0]} = $${i + 2}::date`).join(', ')} WHERE id = $1`,
      [row, ...set.map((c) => c[1])]);
  }

  const move = (await client.query(
    `INSERT INTO unit_moves (unit_id, section_id, from_section_id, moved_on,
                             qty, qty_defect, defect_reason, worker_id, note)
     VALUES ($1,$2,$3, COALESCE($4::date, CURRENT_DATE), $5,$6,$7,$8,$9) RETURNING id`,
    [row, target, u.current_section_id || null, moved_on || null,
     n, defect, defect_reason || null, req.user.id, note || null])).rows[0];

  if (ish)
    await client.query(
      `INSERT INTO piece_work (move_id, conveyor_no, product_id, section_id,
                               worker_id, qty, rate, work_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7, COALESCE($8::date, CURRENT_DATE), $9)`,
      [move.id, u.conveyor_no, u.product_id, ish.section_id, ishKim,
       ish.qty, ish.rate, moved_on || null, req.user.id]);

  // Lak va Qadoqlash tsexiga kirish sanasi jurnalda alohida ustun. Reja
  // sanasini tsex boshlig'i qo'yadi, faktni esa konver o'sha tsexga
  // o'tganda tizim o'zi yozadi — qo'lda ikkinchi marta kiritilmaydi.
  // Stul oqimi bo'yoqlashdan keyin qaytadi, shuning uchun BIRINCHI kirish
  // sanasi saqlanadi: ustun bo'sh bo'lgandagina yoziladi.
  if (sec.milestone) {
    const col = sec.milestone === 'lak' ? 'lak_on' : 'pack_on';
    await client.query(
      `UPDATE production_units SET ${col} = COALESCE($2::date, CURRENT_DATE)
        WHERE id = $1 AND ${col} IS NULL`, [row, moved_on || null]);
  }

  // Umumiy hisobotlar (WIP, panel, Pareto) o'zgarishsiz ishlashi uchun
  // har o'tkazish jamlanma flow_log ga ham yoziladi.
  const shiftId = await resolveShift(client, u.product_id, 1, req.user.id, moved_on || null);
  const flow = (await client.query(
    `INSERT INTO flow_log (shift_id, section_id, product_id, qty_ok, qty_defect, worker_id, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [shiftId, target, u.product_id, n, defect, req.user.id, u.conveyor_no])).rows[0];
  if (defect > 0) {
    await client.query(
      `INSERT INTO defects (flow_log_id, work_date, section_id, product_id, reason_code, qty)
       VALUES ($1, COALESCE($2::date, CURRENT_DATE), $3,$4,$5,$6)`,
      [flow.id, moved_on || null, target, u.product_id, defect_reason, defect]);
  }
  // Qaytarishda aynan shu jamlanma yozuvni topish uchun bog'lab qo'yamiz
  await client.query(`UPDATE unit_moves SET flow_log_id = $2 WHERE id = $1`,
                     [move.id, flow.id]);
  return { unit_id: row, conveyor_no: u.conveyor_no, qty: n,
           section_id: target, is_exit: sec.is_exit };
}

// ────────────────────────────────────────── OXIRGI O'TKAZISHNI QAYTARISH
//
//  "O'tkazish" bexosdan bosilishi oddiy hol — ayniqsa konver shu bilan T/M
//  omboriga tushib ketsa. Bekor qilish bunga yaramaydi: u konverni
//  jurnaldan butunlay chiqaradi. Shuning uchun bitta qadam orqaga
//  qaytariladi.
//
//  FAQAT OXIRGI harakat qaytariladi. O'rtadagisini olib tashlash tarixni
//  yolg'on qiladi: konver o'tmagan bo'limdan o'tgan bo'lib ko'rinadi.
//
//  Qaytariladigan narsalar — o'tkazish nimani yozgan bo'lsa, o'shalar:
//    · harakat yozuvi (unit_moves)
//    · jamlanma yozuv (flow_log) va undagi brak (defects · CASCADE)
//    · konverning joyi, holati va T/M omborga kirish sanasi
//    · lak va qadoqlash tsexiga kirish sanasi — qolgan harakatlardan
//      qaytadan hisoblanadi, chunki birinchi kirish sanasi saqlanadi
//    · T/M ombor qoldig'i (fg_stock)
async function undoLastMove(client, req, unit_id) {
  const u = (await client.query(
    `SELECT * FROM production_units WHERE id = $1 FOR UPDATE`, [unit_id])).rows[0];
  if (!u) throw new Error('Konver topilmadi');
  if (u.status === 'shipped')
    throw new Error(`${u.conveyor_no}: mijozga jo'natilgan, avval jo'natmani bekor qiling`);
  // T/M omborga qabul qilingan konver ishlab chiqarishnikи emas — uni
  // avval ombor qaytarishi kerak, aks holda qoldiq bilan jurnal ajralib
  // ketadi: ombor mahsulot bor deb turadi, jurnal esa uni orqaga suradi.
  if (u.status === 'fg')
    throw new Error(`${u.conveyor_no}: T/M omborda — avval ombor qabulini qaytaring`);
  //  Jo'natilgan konver ham shunday: belgi QAYERDAN jo'natilganini
  //  aytadi (`handover_shop_id`) va konverni orqaga surish uni
  //  jo'natilmagan bo'limdan jo'natilgan qilib qo'yardi — qabul
  //  qiluvchi ro'yxatda kelmagan konverni ko'rardi.
  if (u.handover_at)
    throw new Error(`${u.conveyor_no}: jo'natilgan — avval jo'natishni qaytarib oling`);

  const last = (await client.query(
    `SELECT m.*, s.is_exit FROM unit_moves m
       JOIN sections s ON s.id = m.section_id
      WHERE m.unit_id = $1 ORDER BY m.id DESC LIMIT 1`, [unit_id])).rows[0];
  if (!last) throw new Error(`${u.conveyor_no}: qaytariladigan o'tkazish yo'q`);

  // Qaytarish — o'tkazishning teskarisi, demak qoida ham o'sha: konver
  // hozir turgan tsex doirangizda bo'lsagina orqaga ola olasiz.
  const scope = scopeOf(req);
  if (scope) {
    const at = (await client.query(
      `SELECT sh.id, sh.name FROM sections s JOIN shops sh ON sh.id = s.shop_id
        WHERE s.id = $1`, [last.section_id])).rows[0];
    if (at && !scope.includes(at.id))
      throw new Error(`${u.conveyor_no}: konver «${at.name}» tsexida — qaytarishni o'sha tsex qiladi`);
  }

  // Jamlanma yozuv. Bog'lanish ustuni qo'shilishidan oldingi harakatlarda
  // NULL — ular uchun bo'lim, mahsulot, sana va konveyer raqami bo'yicha
  // eng oxirgi mos yozuv olinadi.
  const flowId = last.flow_log_id || (await client.query(
    `SELECT f.id FROM flow_log f JOIN shifts sh ON sh.id = f.shift_id
      WHERE f.section_id = $1 AND f.product_id = $2
        AND sh.work_date = $3 AND f.note = $4
      ORDER BY f.id DESC LIMIT 1`,
    [last.section_id, u.product_id, last.moved_on, u.conveyor_no])).rows[0]?.id;
  if (flowId) await client.query(`DELETE FROM flow_log WHERE id = $1`, [flowId]);

  await client.query(`DELETE FROM unit_moves WHERE id = $1`, [last.id]);

  // Donalar KELGAN joyiga qaytadi. Bir qismi ko'chgan bo'lsa faqat o'sha
  // qism qaytadi, qolgani joyida turadi — o'tkazishning aynan teskarisi.
  // Qaytgan joyda bo'lak turgan bo'lsa donalar unga qo'shiladi.
  const back = Math.min(last.qty || u.qty, u.qty);
  const row = await placePieces(client, req, u, last.from_section_id || null,
                                back, last.moved_on);

  //  ★ XOM ASHYO JOYIDAN QIMIRLAMAYDI, va bu to'g'ri: material
  //  HAQIQATDA sarflangan — qog'ozdagi yozuvni orqaga surish kesilgan
  //  taxtani qaytarmaydi. Yozuv konverga ilingan (`material_moves`,
  //  `to_kind = 'unit'`), harakatga emas; bo'laklar uchrashsa esa u
  //  tirik qatorga KO'CHADI (`birlashtir`). Ya'ni konveyer raqami
  //  bo'yicha yig'indi o'zgarmaydi — tannarx aynan shundan hisoblanadi.
  //
  //  Bitta joyi e'tibor talab qiladi: qaytgan dona YANGI qator bo'lsa
  //  (qaytadigan joyda bo'lak turmagan bo'lsa) o'sha qatorda
  //  «bu bo'limda material yozilgan» degan iz QOLMAYDI — va konver
  //  oldinga qayta o'tkazilganda `xomYoqmi` uni YANA so'rardi. Boshliq
  //  ikkinchi marta yozsa bitta sarf ikki marta hisoblanardi.
  //  Shuning uchun javobning IZI ko'chiriladi: sarfning o'zi emas
  //  (u bo'linmaydi), «so'ralgan va javob berilgan» belgisi.
  if (row !== u.id) await client.query(
    `INSERT INTO unit_no_material (unit_id, section_id, worker_id, created_at)
     SELECT $2, $3, $4, NOW()
      WHERE EXISTS (SELECT 1 FROM material_moves mm
                     WHERE mm.to_kind = 'unit' AND mm.to_id = $1
                       AND mm.section_id = $3 AND mm.status = 'ok')
         OR EXISTS (SELECT 1 FROM unit_no_material nm
                     WHERE nm.unit_id = $1 AND nm.section_id = $3)
     ON CONFLICT (unit_id, section_id) DO NOTHING`,
    [u.id, row, last.from_section_id || null, req.user?.id || null]);

  // Lak va qadoqlash sanalari qolgan harakatlardan qaytadan olinadi
  await client.query(
    `UPDATE production_units u SET
       lak_on  = (SELECT MIN(m.moved_on) FROM unit_moves m
                    JOIN sections s ON s.id = m.section_id
                    JOIN shops sh   ON sh.id = s.shop_id
                   WHERE m.unit_id = u.id
                     AND COALESCE(s.milestone, sh.milestone) = 'lak'),
       pack_on = (SELECT MIN(m.moved_on) FROM unit_moves m
                    JOIN sections s ON s.id = m.section_id
                    JOIN shops sh   ON sh.id = s.shop_id
                   WHERE m.unit_id = u.id
                     AND COALESCE(s.milestone, sh.milestone) = 'pack')
     WHERE u.id = $1`, [row]);

  // T/M ombor qoldig'iga tegilmaydi: chiqish bo'limiga o'tish uni
  // oshirmagan edi, demak qaytarish ham kamaytirmaydi.

  return { unit_id: row, conveyor_no: u.conveyor_no, qty: back,
           from_section_id: last.section_id, to_section_id: last.from_section_id || null };
}

// Oxirgi o'tkazishni qaytarish. Bir nechta konverni birdan ham qabul qiladi.
//
//  ★ HUQUQI `production.undo` — FAQAT ADMINISTRATORDA (zavod qarori,
//  2026-10). Ilgari `production.entry` edi, ya'ni har tsex ustasi
//  chaqira olardi: harakat yozuvi ham, jamlanma hisobot ham o'chadi
//  va TARIX jimgina qayta yoziladi. Tekshiruv SERVERDA — ekranda
//  tugmani chizmaslik himoya emas.
router.post('/undo', need('production.undo'), wrap(async (req, res) => {
  const ids = Array.isArray(req.body.items) ? req.body.items : [req.body.unit_id];
  if (!ids.length) throw new Error('Konver tanlanmagan');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const undone = [];
    for (const id of ids) undone.push(await undoLastMove(client, req, id));
    // Ombor qoldig'i tegadigan amal — audit jurnaliga tushadi
    await audit(req, { module: 'production', action: 'undo', entity: 'unit_move',
                       entity_id: undone.length,
                       payload: { units: undone.map((x) => x.conveyor_no) } }, client);
    await client.query('COMMIT');
    res.json({ undone });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally {
    client.release();
  }
}));

// ═══════════════════════════════════════════ KEYINGI TSEXGA JO'NATISH
//
//  Birinchi bosqich: ish tugadi, mahsulot keyingi tsexga topshirishga
//  tayyor. Mahsulot joyidan qimirlamaydi — u hali jo'natuvchi tsexda
//  turibdi va uning javobgarligida; faqat belgi qo'yiladi.
//
//  Ikkinchi bosqichni (qabul qilish) keyingi tsex bajaradi — o'tkazish
//  tugmasi bilan, va u faqat shu belgi turgan konverka ishlaydi.
//  Har element: { unit_id, qty? } — soni ko'rsatilmasa konver
//  butunligicha jo'natiladi (`/move` va `/stock/accept` bilan bir xil
//  idiom).
async function handoverOne(client, req, it, undo) {
  const unitId = typeof it === 'object' && it ? it.unit_id : it;
  // Jo'natuvchi — javobgar tsex, konver turgan bo'limning tsexi emas
  // (izoh: sql/catalog-groups.sql, owner_shop_id).
  const u = (await client.query(
    `SELECT u.id, u.conveyor_no, u.status, u.qty,
            --  ★ XABARDA MAHSULOT HAM YOZILADI (zavod qarori,
            --  2026-09): qabul qiluvchi boshliq «K26-0041 · 10 ta» ni
            --  o'qib nima kelayotganini bilmasdi — zavodda bitta nom
            --  ikki guruhda uchraydi, shuning uchun TURI ham
            --  («Barocco» sp mi, penal mi). Ikkala jadval ham
            --  allaqachon qo'shilgan, ikkinchi so'rov yozilmadi.
            pr.name AS product, g.name AS product_type,
            COALESCE(g.owner_shop_id, sc.shop_id) AS shop_id,
            COALESCE(osh.name, sh.name)           AS shop,
            sc.name AS section, COALESCE(sc.is_exit, false) AS is_exit,
            --  Marshrutdagi KEYINGI qadam: uning javobgar tsexi
            --  (guruhniki, bo'lmasa bo'limning tsexi). Ekrandagi
            --  «jo'natish» tugmasi ham aynan shu hisobdan chiqadi
            --  (/board) — ikkalasi bitta qoidadan o'qishi shart.
            nx.shop_id AS next_shop_id, nx.name AS next_section,
            nx.shop_name AS next_shop_name
       FROM production_units u
       JOIN products pr       ON pr.id = u.product_id
       JOIN product_groups g  ON g.id  = pr.group_id
       LEFT JOIN sections sc  ON sc.id = u.current_section_id
       LEFT JOIN shops sh     ON sh.id = sc.shop_id
       LEFT JOIN shops osh    ON osh.id = g.owner_shop_id
       LEFT JOIN LATERAL (
         SELECT pr2.step_no FROM v_product_route pr2
          WHERE pr2.product_id = u.product_id
            AND pr2.section_id = u.current_section_id LIMIT 1) cur ON true
       LEFT JOIN LATERAL (
         SELECT COALESCE(g.owner_shop_id, s2.shop_id) AS shop_id, s2.name,
                --  Xabarda QAYERGA topshirilishi yoziladi va u TSEX
                --  nomi bo'lishi kerak, bo'limniki emas: boshliq
                --  «Lak tsexiga» deb o'qiydi, «Rover karkas» deb
                --  emas. Nom BAZADAN keladi (4-qoida).
                COALESCE(osh2.name, s2sh.name) AS shop_name
           FROM v_product_route pr3
           JOIN sections s2 ON s2.id = pr3.section_id
           LEFT JOIN shops s2sh ON s2sh.id = s2.shop_id
           LEFT JOIN shops osh2 ON osh2.id = g.owner_shop_id
          WHERE pr3.product_id = u.product_id
            AND cur.step_no IS NOT NULL AND pr3.step_no > cur.step_no
          ORDER BY pr3.step_no LIMIT 1) nx ON true
      WHERE u.id = $1 FOR UPDATE OF u`, [unitId])).rows[0];
  if (!u) throw new Error('Konver topilmadi');
  if (u.status === 'cancelled') throw new Error(`${u.conveyor_no}: bekor qilingan`);
  if (!u.shop_id) throw new Error(`${u.conveyor_no}: hech bir bo'limda turmagan`);

  const scope = scopeOf(req);
  if (scope && !scope.includes(u.shop_id))
    throw new Error(`${u.conveyor_no}: «${u.shop}» sizning doirangizda emas`);

  //  ── ★ BOSQICHDAN SAKRAB BO'LMAYDI (zavod qarori, 2026-09) ───────
  //
  //  Topshirish — MARSHRUTNING chegarasida bo'ladigan ish: konver yo
  //  keyingi TSEXGA o'tadi, yo chiqish bo'limidan T/M omborga. Ilgari
  //  server faqat DOIRANI qarardi va o'rtadagi bo'limda turgan konverni
  //  ham «jo'natilgan» deb belgilash mumkin edi — doirasi keng xodim
  //  (yoki doirasi umuman qo'yilmagan) o'zidan oldingi bosqichning
  //  ustidan sakrab, mahsulotni to'g'ridan-to'g'ri omborga yozib
  //  yuborardi. Ombor mudiri esa ro'yxatda kelmagan mahsulotni ko'rardi
  //  va oradagi tsex o'z ishini qilmaganini hech narsa aytmasdi.
  //
  //  Endi ikkita shart, va ikkalasi ham EKRANDAGI tugma bilan bir xil
  //  hisobdan chiqadi (/board, leaves):
  //
  //    · oldinda BOSHQA tsexning qadami bor  → o'sha tsexga topshiriladi;
  //    · oldinda qadam qolmagan              → chiqish bo'limidan omborga.
  //
  //  Qolgan hamma holat — sakrash: konver hali o'z tsexining ichida
  //  yuribdi va uni avval keyingi BO'LIMGA o'tkazish kerak.
  if (!undo) {
    if (u.next_shop_id && u.next_shop_id === u.shop_id)
      throw new Error(
        `${u.conveyor_no}: hali «${u.shop}» ichida — avval `
        + `«${u.next_section}» bo'limiga o'tkazing`);
    if (!u.next_shop_id && !u.is_exit)
      throw new Error(
        `${u.conveyor_no}: «${u.section || 'bo\'limsiz'}» chiqish bo'limi emas — `
        + `T/M omborga faqat qadoqlashdan topshiriladi`);
    if (!u.next_shop_id) await qoplamaYoqmi(client, u.id);
  }

  if (undo) {
    await client.query(
      `UPDATE production_units
          SET handover_on = NULL, handover_at = NULL,
              handover_by = NULL, handover_shop_id = NULL,
              mat_ok_at = NULL, mat_ok_by = NULL
        WHERE id = $1`, [unitId]);
    return { unit_id: unitId, conveyor_no: u.conveyor_no, sent: false };
  }

  //  ── ★ NECHTASI JO'NATILAYOTGANI SO'RALADI (zavod qarori, 2026-09)
  //
  //  Tsex o'n talik konverning to'rttasini tayyorlab, qolganini ertaga
  //  beradi — qadoqlash T/M omborga topshirganda ham shunday. Ilgari
  //  jo'natish HAMMASINI belgilardi: qabul qiluvchi ro'yxatda o'n ta
  //  ko'rib, qo'lida to'rttasini sanardi va farqni hech narsa
  //  tushuntirmasdi.
  //
  //  Konver bo'linadi: jo'natilgani YANGI bo'lak bo'ladi (raqami o'sha),
  //  qolgani esa eski qatorda, o'z bo'limida va belgisiz turaveradi.
  //  Bron ESKI qatorda qoladi — ombordagi qisman qabul bilan bir xil
  //  sabab: aks holda jo'natilgan bo'lakda bo'shdan ko'p band dona
  //  bo'lib qolardi.
  const n = it && typeof it === 'object' && it.qty != null && it.qty !== ''
    ? Number(it.qty) : u.qty;
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`${u.conveyor_no}: soni noto'g'ri`);
  if (n > u.qty)
    throw new Error(`${u.conveyor_no}: bu yerda ${u.qty} ta, ${n} ta jo'natilmoqda`);
  const id = n < u.qty ? await clonePart(client, req, u, n, { keepPlace: true })
                       : unitId;
  if (id !== unitId) await bronOrtigi(client, unitId, id);

  await client.query(
    `UPDATE production_units
        SET handover_on = CURRENT_DATE, handover_at = NOW(),
            handover_by = $2, handover_shop_id = $3,
            --  Har jo'natish o'z tasdig'ini oladi (izoh: MAT_KUTADI)
            mat_ok_at = NULL, mat_ok_by = NULL
      WHERE id = $1`, [id, req.user.id, u.shop_id]);
  //  Qayta jo'natildi — eski rad sababi endi javob emas
  await client.query(
    `UPDATE production_units SET mat_rej_note = NULL, mat_rej_at = NULL, mat_rej_by = NULL
      WHERE id = ANY($1::int[]) AND mat_rej_note IS NOT NULL`, [[unitId, id]]);
  //  Qayerga ketayotgani xabar uchun qaytariladi (izoh: `/handover`):
  //  keyingi TSEXGA yoki chiqish bo'limidan T/M OMBORGA.
  return { unit_id: id, conveyor_no: u.conveyor_no, sent: true, qty: n,
           product: u.product, product_type: u.product_type,
           next_shop_id: u.next_shop_id || null,
           next_shop: u.next_shop_name || null, from_shop: u.shop };
}

//  Har element: { unit_id, qty? } yoki oddiy id — soni ko'rsatilmasa
//  konver butunligicha jo'natiladi (izoh: `handoverOne`).
router.post('/handover', need('production.entry'), wrap(async (req, res) => {
  const ids = Array.isArray(req.body.items) ? req.body.items : [req.body.unit_id];
  if (!ids.length) throw new Error('Konver tanlanmagan');
  const undo = !!req.body.undo;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const done = [];
    for (const id of ids) done.push(await handoverOne(client, req, id, undo));

    //  ★ JO'NATILGANI QABUL QILUVCHIGA AYTILADI (zavod qarori,
    //  2026-09). Menyudagi raqam bor edi, lekin u sayt ochiq
    //  bo'lgandagina ko'rinadi: ertalab jo'natilgan konver tsex
    //  boshlig'i ekranni ochmaguncha kechgacha qabul qilinmay
    //  turardi.
    //
    //  Xabar HAR KONVERGA emas, qabul qiluvchiga BITTA: boshliq o'n
    //  talik konverni birato'la jo'natadi va o'n xabar bitta ishni
    //  o'n marta aytgan bo'lardi — savol esa bitta: «qabul qil».
    if (!undo) {
      const tsexga = new Map();
      const omborga = [];
      //  ★ QATORDA MAHSULOT HAM TURADI (zavod qarori, 2026-09).
      //  Ilgari faqat raqam va soni yozilardi — qabul qiluvchi
      //  boshliq nima kelayotganini bilish uchun saytni ochishi kerak
      //  edi. TURI ham yoziladi: zavodda bitta nom ikki guruhda
      //  uchraydi («Barocco» sp ham, penal ham) va faqat nomi
      //  ko'rinsa qaysi biri ekani noaniq qolardi — ombor qoldig'i va
      //  vitrinadan qaytarish hujjati bilan bir xil qoida.
      const qatorYoz = (d) => `${d.conveyor_no} · ${d.product}`
        + (d.product_type ? ` (${d.product_type})` : '')
        + ` · ${d.qty} ta`;
      for (const d of done) {
        if (!d.sent) continue;
        const qator = qatorYoz(d);
        if (d.next_shop_id) {
          if (!tsexga.has(d.next_shop_id)) tsexga.set(d.next_shop_id, []);
          tsexga.get(d.next_shop_id).push(qator);
        } else omborga.push(qator);
      }
      for (const [shopId, qatorlar] of tsexga)
        await notify.queueShop({
          shop_id: shopId, perms: ['production.entry', 'production.view'],
          module: 'production', kind: 'unit_inbox',
          title: `${qatorlar.length} ta konver qabul qilishingizni kutmoqda`,
          body: qatorlar.join('\n')
                + `\n\nKim jo'natdi: ${req.user.name}`,
        }, client);
      //  ★ Tasdiq yoqiq bo'lsa avval TASDIQLOVCHIGA: mudirga xabar
      //  «ma'qul» bosilganda ketadi (`/mat-check/approve`).
      const tasdiq = omborga.length && (await client.query(
        `SELECT id FROM workers WHERE active AND mat_approver`)).rows;
      if (tasdiq && tasdiq.length) {
        for (const t of tasdiq)
          await notify.queue({
            worker_id: t.id, module: 'production', kind: 'mat_check',
            title: `${omborga.length} ta konver xom ashyo tasdig'ini kutmoqda`,
            body: omborga.join('\n') + `\n\nKim jo'natdi: ${req.user.name}`,
          }, client);
      } else if (omborga.length)
        await notify.queueWarehouse({
          perms: ['warehouse.move', 'warehouse.manage', 'production.manage'],
          module: 'warehouse', kind: 'fg_inbox',
          title: `${omborga.length} ta konver T/M omborga qabul qilishni kutmoqda`,
          body: omborga.join('\n')
                + `\n\nKim jo'natdi: ${req.user.name}`,
        }, client);
    }

    await audit(req, { module: 'production', action: undo ? 'handover-undo' : 'handover',
                       entity: 'unit', entity_id: done.length,
                       payload: { units: done.map((x) => x.conveyor_no) } }, client);
    await client.query('COMMIT');
    res.json({ done });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═════════════════════════════════ T/M OMBOR: QABUL QILISH VA QAYTARISH
//
//  Mahsulot chiqish bo'limiga (qadoqlash) yetgani — u omborda degani EMAS.
//  Qadoqlash tsexi «T/M omborga jo'natdim» deydi, ombor mudiri esa
//  «qabul qildim». Faqat shundan keyin konver:
//    · T/M ombor qoldig'iga tushadi (fg_stock)
//    · holati `fg` bo'ladi
//    · ishlab chiqarish jurnalidan chiqadi
//
//  Sabab tsexlar orasidagi bilan bir xil: topshirishda ikki tomon bo'lsa,
//  «berdim / olmadim» degan bahs o'rniga ikkita sana turadi.
//  Har element: { unit_id, qty? } — soni ko'rsatilmasa konver
//  butunligicha qabul qilinadi (`/move` bilan bir xil idiom).
async function acceptStock(client, req, it, undo) {
  const unitId = typeof it === 'object' && it ? it.unit_id : it;
  const u = (await client.query(
    `SELECT u.*, sc.is_exit
       FROM production_units u
       LEFT JOIN sections sc ON sc.id = u.current_section_id
      WHERE u.id = $1 FOR UPDATE OF u`, [unitId])).rows[0];
  if (!u) throw new Error('Konver topilmadi');

  if (undo) {
    if (u.status !== 'fg')
      throw new Error(`${u.conveyor_no}: T/M omborda emas`);
    await client.query(
      `UPDATE production_units SET status = 'production', fg_on = NULL,
              warehouse_id = NULL, fg_by = NULL WHERE id = $1`, [unitId]);
    //  Qabul qaytarildi — tsex boshlig'ining shu qabuldagi haqi ham
    await client.query(
      `DELETE FROM piece_work WHERE unit_id = $1 AND kind = 'boshliq'`, [unitId]);
    await refreshStock(client, u.product_id);
    return { unit_id: unitId, conveyor_no: u.conveyor_no, accepted: false };
  }

  if (u.status === 'fg') throw new Error(`${u.conveyor_no}: allaqachon qabul qilingan`);
  if (u.status === 'cancelled') throw new Error(`${u.conveyor_no}: bekor qilingan`);
  if (!u.is_exit)
    throw new Error(`${u.conveyor_no}: hali chiqish bo'limiga yetmagan`);
  if (!u.handover_on)
    throw new Error(`${u.conveyor_no}: hali jo'natilmagan — qadoqlash tsexi «jo'natdim» deyishi kerak`);
  await qoplamaYoqmi(client, u.id);
  if ((await client.query(
    `SELECT ${MAT_KUTADI()} AS k FROM production_units u WHERE u.id = $1`, [unitId])).rows[0].k)
    throw new Error(`${u.conveyor_no}: xom ashyo tasdig'ini kutmoqda — hali «ma'qul» deyilmagan`);

  //  ★ BIR QISMI HAM QABUL QILINADI (zavod qarori, 2026-09).
  //
  //  Qadoqlash «10 ta jo'natdim» deydi, mudir esa javonga 2 tasini
  //  qo'yadi: qolgani hali kelmagan yoki sanoqda chiqmagan. Ilgari
  //  tugma faqat HAMMASINI olardi va mudir ikki yomon yo'ldan birini
  //  tanlardi — yo o'nta ham qabul qilib, qoldiqqa kelmagan mahsulotni
  //  yozib qo'yardi, yo umuman bosmay, kelganini ham hisobsiz qoldirardi.
  //
  //  Konver BO'LINADI: qabul qilingani YANGI bo'lak bo'ladi (`clonePart`,
  //  raqami o'sha), qolgani esa eski qatorda, «jo'natilgan» belgisi
  //  bilan turaveradi va ro'yxatdan tushmaydi.
  //
  //  Bron ESKI qatorda qoladi — mijozga va'da qilingan dona bilan birga.
  //  Teskarisi qilinsa qabul qilingan 2 talik qatorda 4 ta bron turib
  //  qolardi, ya'ni konverda bo'shdan ko'p band dona bo'lardi va savdo
  //  hisobi buzilardi. Hammasi yetib kelganda o'sha eski qator broni
  //  bilan birga omborga tushadi.
  const n = it && it.qty != null && it.qty !== '' ? Number(it.qty) : u.qty;
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`${u.conveyor_no}: soni noto'g'ri`);
  if (n > u.qty)
    throw new Error(`${u.conveyor_no}: jo'natilgani ${u.qty} ta, ${n} ta qabul qilinmoqda`);
  const id = n < u.qty ? await clonePart(client, req, u, n, { keepPlace: true })
                       : unitId;
  if (id !== unitId) await bronOrtigi(client, unitId, id);

  //  Ishlab chiqarishdan kelgan mahsulot HAR DOIM T/M omborga tushadi:
  //  vitrinaga u shu yerdan ko'chiriladi (`warehouse/fg/transfer`). Tsex
  //  vitrinaga to'g'ridan-to'g'ri topshirmaydi — aks holda ombor mudiri
  //  ko'rmagan mahsulot hisobga tushib qolardi.
  await client.query(
    `UPDATE production_units
        SET status = 'fg', fg_on = COALESCE(fg_on, CURRENT_DATE),
            --  KIM qabul qilgani yoziladi: ombor tarixida «dona
            --  yetishmayapti» degan savolning birinchi javobi shu.
            fg_by = $2,
            warehouse_id = COALESCE(warehouse_id,
                                    (SELECT id FROM warehouses WHERE code = 'TM'))
      WHERE id = $1`, [id, req.user.id]);
  //  ★ TSEX BOSHLIG'I — T/M OMBORGA KIRGAN HAR DONADAN (izoh:
  //  sql/cash.sql, `shops.head_*`). Tsex — chiqish bo'limining tsexi.
  await client.query(
    `INSERT INTO piece_work (kind, unit_id, conveyor_no, product_id, section_id,
                             worker_id, qty, rate, work_date, created_by)
     SELECT 'boshliq', $1, $2, $3, s.id, sh.head_worker_id, $4, sh.head_piece_rate,
            (SELECT fg_on FROM production_units WHERE id = $1), $5
       FROM sections s JOIN shops sh ON sh.id = s.shop_id
      WHERE s.id = $6 AND sh.head_worker_id IS NOT NULL AND sh.head_piece_rate > 0`,
    [id, u.conveyor_no, u.product_id, n, req.user.id, u.current_section_id]);
  await refreshStock(client, u.product_id);
  return { unit_id: id, conveyor_no: u.conveyor_no, accepted: true, qty: n };
}

// Omborga jo'natilgan, lekin hali qabul qilinmagan konverlar
router.get('/stock/inbox', need('warehouse.view', 'production.view'), wrap(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT r.id, r.conveyor_no, r.order_no, r.product, r.product_type, r.qty,
            r.color, r.fabric, r.customer_name, r.shop, r.section,
            u.handover_on, w.name AS sent_by,
            (CURRENT_DATE - u.handover_on)::int AS days_waiting,
            --  ★ NECHTASI BUYURTMADA. Qabul qiluvchining ishi navbat
            --  tuzish: ichida mijoz kutayotgan mahsulot bor konver
            --  avval qabul qilinsa, o'sha kuniyoq chiqarib yuboriladi.
            --  Jurnalda ham shu raqam turadi (registerQuery) — ikkalasi
            --  bitta jadvaldan hisoblanadi, ya'ni bir-biriga zid
            --  javob bermaydi.
            COALESCE(b.qty, 0)::int AS booked_qty,
            b.kim,
            --  Xom ashyo tasdig'ini kutayotgani ro'yxatda turadi, lekin
            --  qabul qilinmaydi (izoh: MAT_KUTADI)
            ${MAT_KUTADI()} AS mat_wait
       FROM v_unit_register r
       JOIN production_units u ON u.id = r.id
       JOIN sections sc        ON sc.id = u.current_section_id AND sc.is_exit
       LEFT JOIN workers w     ON w.id = u.handover_by
       LEFT JOIN LATERAL (
         SELECT SUM(v.qty)::int AS qty,
                --  Bitta mijoz bo'lsa ismi yoziladi, ko'p bo'lsa soni:
                --  qatorga uchta ism sig'maydi va baribir o'qilmasdi.
                CASE WHEN COUNT(DISTINCT v.customer_id) = 1
                     THEN MIN(v.customer_name) END AS kim
           FROM v_unit_bron v WHERE v.unit_id = r.id) b ON true
      WHERE r.status = 'production' AND u.handover_on IS NOT NULL
      --  Buyurtmada turgani TEPADA: navbat shu bilan tuziladi.
      ORDER BY COALESCE(b.qty, 0) DESC, u.handover_on, r.conveyor_no`);
  res.json(rows);
}));

// ─────────────────────────────────── T/M OMBOR QOLDIG'I — BIRLIK BO'YICHA
//
//  «12 dona Milano» degan qoldiq savolga javob bermaydi: mijoz shikoyat
//  qilganda qaysi konver ekani kerak bo'ladi. Shuning uchun ro'yxat
//  konverlardan iborat, yig'indi esa ularning ostida turadi.
const STOCK_SORT = {
  conveyor_no: 'conveyor_no', product: 'product', product_type: 'product_type',
  qty: 'qty', fg_on: 'fg_on', customer_name: 'customer_name',
  days_in_stock: 'days_in_stock', total_amount: 'total_amount',
};

//  Xodimga ko'rinadigan ombor. Vitrina sotuvchisiga nuqtasi
//  biriktirilgan bo'lsa u faqat o'shani va T/M omborni ko'radi
//  (izoh: modules/warehouse.js, `whScope`). Mos kelmasa so'rov NULL
//  qaytaradi va ro'yxat bo'sh chiqadi — xato emas, shunchaki yo'q.
const WH_PICK = `(SELECT w.id FROM warehouses w
                   WHERE w.code = COALESCE($6, 'TM')
                     AND (w.perm IS NULL OR w.perm = ANY($8::text[]))
                     AND ($9::int[] IS NULL OR w.id = ANY($9) OR w.code = 'TM'))`;

//  Tsex doirasi bor xodimga faqat T/M ombor ochiladi: bo'sh massiv
//  qaytadi va `WH_PICK` dagi shart `w.code = 'TM'` shoxiga tushadi.
//  Qoida `modules/warehouse.js` dagi `whScope` bilan bir xil — u
//  yerda sababi bilan yozilgan.
const whIds = (req) => {
  const ids = req.user?.scope_warehouse_ids || [];
  if (!ids.length && (req.user?.scope_shop_ids || []).length) return [];
  return ids.length ? ids : null;
};

function stockQuery(q, limit, req) {
  const col = STOCK_SORT[q.sort] || 'fg_on';
  const way = String(q.dir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  return {
    text: `SELECT * FROM v_fg_units
      WHERE warehouse_id = ${WH_PICK}
        AND ($1::int[] IS NULL OR group_id = ANY($1))
        AND ($2::int  IS NULL OR customer_id = $2)
        AND ($3::date IS NULL OR fg_on >= $3)
        AND ($4::date IS NULL OR fg_on <= $4)
        AND ($5::text IS NULL OR conveyor_no ILIKE '%' || $5 || '%'
             OR product ILIKE '%' || $5 || '%' OR sku ILIKE '%' || $5 || '%'
             OR order_no ILIKE '%' || $5 || '%')
        -- Ombor ekranidagi tur filtri. Excel ekranda ko'rinayotgani
        -- bilan bir xil bo'lishi kerak: mudir filtrlab yuklab olsa,
        -- faylda boshqa narsa chiqmasin.
        AND ($7::text IS NULL OR product_type = ANY(string_to_array($7, ',')))
      ORDER BY ${col} ${way} NULLS LAST, conveyor_no
      LIMIT ${limit}`,
    params: [groupIds(q), q.customer_id || null, q.from || null, q.to || null,
             q.q || null, q.w || null, q.product_type || null,
             req.user.permissions, whIds(req)],
  };
}

router.get('/stock', need('warehouse.view', 'production.view'), wrap(async (req, res) => {
  const { text, params } = stockQuery(req.query, 1000, req);
  const [rows, groups] = await Promise.all([
    db.query(text, params),
    // Guruh bo'yicha yig'indi — ro'yxat uzun bo'lsa ham umumiy manzara
    db.query(
      `SELECT product_type, COUNT(*)::int AS units, SUM(qty)::int AS qty
         FROM v_fg_units
        WHERE warehouse_id = (SELECT w.id FROM warehouses w
                               WHERE w.code = COALESCE($1, 'TM')
                                 AND (w.perm IS NULL OR w.perm = ANY($2::text[]))
                                 AND ($3::int[] IS NULL OR w.id = ANY($3)
                                      OR w.code = 'TM'))
        GROUP BY product_type ORDER BY product_type`,
      [req.query.w || null, req.user.permissions, whIds(req)]),
  ]);
  res.json({ rows: rows.rows, groups: groups.rows });
}));

router.get('/stock/export', need('warehouse.view', 'production.view'), wrap(async (req, res) => {
  const { text, params } = stockQuery(req.query, 20000, req);
  const { rows } = await db.query(text, params);
  const cols = [
    ['Konveyer raqami', (r) => r.conveyor_no],
    ['Zakaz raqami',    (r) => r.order_no],
    ['Maxsulot',        (r) => r.product],
    ['Guruhi',          (r) => r.product_type],
    ['Rang',            (r) => r.color],
    ['Mato',            (r) => r.fabric],
    ['Soni',            (r) => r.qty],
    ['Birligi',         (r) => r.uom],
    ['Omborga kirgan',  (r) => csvDate(r.fg_on)],
    ['Omborda, kun',    (r) => r.days_in_stock],
    ['Mijoz',           (r) => r.customer_name],
    ['Summa, $',        (r) => csvNum(r.total_amount)],
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="tm-ombor-${today()}.csv"`);
  res.send('\uFEFF' + [
    cols.map(([n]) => csvCell(n)).join(';'),
    ...rows.map((r) => cols.map(([, get]) => csvCell(get(r))).join(';')),
  ].join('\r\n') + '\r\n');
}));

// Kirim va chiqim: sana oralig'i bo'yicha. Chiqim savdo moduli
// ulanmaguncha bo'sh keladi — ko'rinish tayyor turadi.
// Kirim/chiqim — omborni yurituvchi va rahbariyatniki. Savdo qoldiqni
// ko'radi, uning tarixini emas: sahifada tab yashirilgani yetarli emas,
// tekshiruv shu yerda.
router.get('/stock/moves', need('warehouse.move', 'warehouse.manage',
                                'production.manage', 'production.reports'),
  wrap(async (req, res) => {
  const from = req.query.from || today();
  const to   = req.query.to || from;
  //  Qidiruv MIJOZ nomi bo'yicha — «shu mijozga nima chiqqan» degan
  //  savol tarixda eng ko'p beriladi. Konver va mahsulot nomi ham shu
  //  katakdan qidiriladi: ombor mudiri qaysi ustunda izlayotganini
  //  o'ylab o'tirmasin.
  //
  //  Yig'indi kartochkalari bu filtrni HISOBGA OLADI (kirim/chiqim
  //  filtridan farqli): «Qarshi Husan» yozilganda «shu mijozga qancha
  //  chiqqan» degan javob kerak, butun ombor aylanmasi emas.
  const WHERE = `on_date BETWEEN $1::date AND $2::date
        AND ($6::text IS NULL
             OR customer_name ILIKE '%' || $6 || '%'
             OR conveyor_no   ILIKE '%' || $6 || '%'
             OR product       ILIKE '%' || $6 || '%'
             OR order_no      ILIKE '%' || $6 || '%')
        AND warehouse_id = (SELECT w.id FROM warehouses w
                             WHERE w.code = COALESCE($3, 'TM')
                               AND (w.perm IS NULL OR w.perm = ANY($4::text[]))
                               AND ($5::int[] IS NULL OR w.id = ANY($5)
                                    OR w.code = 'TM'))`;
  const args = [from, to, req.query.w || null, req.user.permissions, whIds(req),
                (req.query.q || '').trim() || null];
  const kind = req.query.kind === 'kirim' || req.query.kind === 'chiqim'
    ? req.query.kind : null;

  //  Yig'indi filtrdan QAT'I NAZAR hisoblanadi: «faqat kirim» tanlangan
  //  kunda chiqim nol bo'lib ko'rinsa, mudir o'sha kuni hech narsa
  //  chiqmagan deb o'qirdi. Jadval filtrlanadi, kartochkalar esa
  //  oraliqning o'zi haqida gapiradi.
  const [rows, jami] = await Promise.all([
    db.query(
      `SELECT * FROM v_fg_moves
        WHERE ${WHERE} AND ($7::text IS NULL OR kind = $7)
        ORDER BY on_date DESC, kind, conveyor_no
        LIMIT 2000`, [...args, kind]),
    db.query(
      `SELECT kind, COALESCE(SUM(qty), 0)::int AS qty
         FROM v_fg_moves WHERE ${WHERE} GROUP BY kind`, args),
  ]);
  const yig = (k) => Number(jami.rows.find((r) => r.kind === k)?.qty || 0);
  res.json({
    from, to, kind, q: args[5] || '', rows: rows.rows,
    kirim: yig('kirim'), chiqim: yig('chiqim'),
  });
}));

//  Har element: { unit_id, qty? } yoki oddiy id — soni ko'rsatilmasa
//  konver butunligicha qabul qilinadi (izoh: `acceptStock`).
router.post('/stock/accept', need('warehouse.move', 'production.manage'), wrap(async (req, res) => {
  const ids = Array.isArray(req.body.items) ? req.body.items : [req.body.unit_id];
  if (!ids.length) throw new Error('Konver tanlanmagan');
  const undo = !!req.body.undo;
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const done = [];
    for (const id of ids) done.push(await acceptStock(client, req, id, undo));

    //  ★ OXIRGI KONVER KELGANDA MENEJERGA AYTILADI (zavod qarori,
    //  2026-09). Buyurtmaning hamma broni T/M omborga tushdi, ya'ni u
    //  chiqarishga tayyor — menejer endi mijoz bilan kunni kelishadi.
    //  Ilgari buni bilish uchun u buyurtmalar ro'yxatini ochib
    //  ko'rardi va tayyor mahsulot javonda kunlab turardi.
    //
    //  Shart SAVDONIKI va u yerda yoziladi (`tayyorXabar`, HOLAT):
    //  menyudagi navbat belgisi ham, «Tayyor» tabi ham AYNAN o'sha
    //  ifodadan o'qiydi — bu yerda ikkinchi marta yozilsa bir kun
    //  ajralib ketardi.
    //
    //  `require` FUNKSIYA ICHIDA: savdo moduli units.js ni o'zi
    //  chaqiradi (`clonePart`, `requestOne`) va tepada yozilsa
    //  aylanma bog'lanish paydo bo'lib, yuklanish tartibiga qarab
    //  eksportlarning biri `undefined` bo'lib qolardi.
    if (!undo) {
      const zakaz = (await client.query(
        `SELECT DISTINCT oi.order_id FROM unit_reservations ur
           JOIN order_items oi ON oi.id = ur.order_item_id
          WHERE ur.unit_id = ANY($1::int[])`,
        [done.map((d) => d.unit_id)])).rows.map((r) => r.order_id);
      await require('./sales').tayyorXabar(client, zakaz);
    }

    await audit(req, { module: 'warehouse', action: undo ? 'fg-undo' : 'fg-accept',
                       entity: 'unit', entity_id: done.length,
                       payload: { units: done.map((x) => x.conveyor_no) } }, client);
    await client.query('COMMIT');
    res.json({ done });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

//  ── ★ OMBOR MUDIRI JO'NATISHNI QAYTARADI ─────────────────────
//
//  Zavod qarori (2026-09). Qadoqlash «jo'natdim» deb bosadi, lekin
//  mahsulot omborga kelmaydi: adashib bosilgan, yoki boshqa konver
//  jo'natilgan, yoki tsex uni qaytarib olgan. Ilgari qator ombor
//  ro'yxatida osilib qolardi — mudir uni qabul qila olmasdi (mahsulot
//  yo'q) va olib ham tashlay olmasdi. Menyudagi navbat raqami esa
//  hech qachon nolga tushmasdi va ko'z unga o'rganib qolardi.
//
//  Yo'l bitta va u JO'NATISHNI BEKOR QILADI (`handoverOne` undo bilan)
//  — tsex boshlig'ining «jo'natishni qaytarib olish» tugmasi bilan
//  AYNAN bir xil yozuv. Mahsulot joyidan qimirlamaydi: u qadoqlashda
//  turgan edi va o'sha yerda qoladi, faqat «jo'natilgan» belgisi
//  o'chadi va konver tsex ekraniga qaytadi.
//
//  Qabul QILINGAN konverni bu yo'l bilan qaytarib bo'lmaydi: u
//  allaqachon qoldiqda va uning qaytishi boshqa ish (ombor
//  qoldig'idagi «qaytarish»).
router.post('/stock/return', need('warehouse.move', 'production.manage'),
  wrap(async (req, res) => {
  const ids = Array.isArray(req.body.items) ? req.body.items : [req.body.unit_id];
  if (!ids.length) throw new Error('Konver tanlanmagan');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const done = [];
    for (const id of ids) {
      const u = (await client.query(
        `SELECT conveyor_no, status, handover_on FROM production_units
          WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!u) throw new Error('Konver topilmadi');
      if (u.status === 'fg')
        throw new Error(`${u.conveyor_no}: allaqachon qabul qilingan`);
      if (!u.handover_on)
        throw new Error(`${u.conveyor_no}: jo'natilmagan`);
      done.push(await handoverOne(client, req, id, true));
    }
    await audit(req, { module: 'warehouse', action: 'fg-return', entity: 'unit',
                       entity_id: done.length,
                       payload: { units: done.map((x) => x.conveyor_no) } }, client);
    await client.query('COMMIT');
    res.json({ done });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════ XOM ASHYO TASDIG'I (T/M OMBORDAN OLDIN)
//
//  ★ (zavod qarori, 2026-11; izoh: sql/units.sql). Tsex «T/M omborga
//  jo'natdim» degach belgili xodim konverga yozilgan xom ashyoni ko'radi:
//  «ma'qul» — ombor mudiri qabul qila oladi; «rad» — jo'natish bekor
//  bo'ladi, konver tsex ekraniga qaytadi va sabab o'sha yerda turadi.
//  Har JO'NATISH alohida tasdiqlanadi (qisman jo'natilgan bo'lak ham),
//  ekranda esa RAQAMNING butun sarfi — tannarx qoidasi bilan bir xil.
const MAT_HUQUQ = 'production.matcheck';

//  `?all=1` — ZAVODDAGI HAMMASI (zavod qarori, 2026-11): tasdiqlovchi
//  faqat jo'natilganini emas, tsexda yurgan istalgan konverning sarfini
//  ham ko'radi — raqam bo'yicha bitta qator, faqat o'qish.
//  ★ JO'NATILGAN BO'LAK — FAQAT O'Z SARFI (zavod qarori, 2026-12).
//  10 talik konverdan 3 tasi jo'natilsa, tasdiqlovchi O'SHA 3 TAGA
//  ketgan xom ashyoni ko'radi, qolgan 7 tanikini emas:
//    · bo'lakning o'ziga yozilgani — to'liq; yozilgan paytda bo'lakda
//      ko'proq dona bo'lgan bo'lsa (keyin undan ajratilgan) — shu
//      donalarning ulushi: son × bo'lak / o'sha paytdagi dona
//      (`unit_qty`, izoh: sql/materials.sql);
//    · BOSHQA bo'lakka (U) bu bo'lak ajralishidan OLDIN yozilgani —
//      faqat U dan KEYIN CHIQIB KETGAN donalar ulushi. Yozilganda U da
//      `unit_qty` dona edi, hozir `U.qty`: farqi ajralib ketgan. Ular
//      o'sha yozuvdan keyin ochilgan bo'laklarga tarqalgan, shu bo'lak
//      ham ulardan biri:
//        son / unit_qty × ketgan × bo'lak / keyin ochilganlar donasi.
//      1 talik bo'lakning O'Z kartoni shunda boshqasiga o'tmaydi
//      (ketgan = 0). Qaysi bo'lak qaysisidan ajralgani saqlanmaydi —
//      bir paytda bir nechta bo'lakdan ajralsa, bu o'rtacha; odatiy
//      holatda (butun konverdan bo'linish) aniq. `unit_qty` siz eski
//      yozuvda — konverning dona ulushi.
//    · boshqa bo'lakka u ajralgandan KEYIN yozilgani — bu bo'lakka
//      tegishli emas.
//  `$1` — bo'lak id lari ro'yxati (int[]).
const BOLAK_SARF = `
  SELECT b.id AS bolak_id, mv.id, mv.material_id, mv.qty, mv.unit_qty, mv.moved_on,
         mv.worker_id, mv.from_id, mv.from_kind, u.part, (mv.to_id = b.id) AS ozi,
         CASE WHEN mv.to_id = b.id
              THEN mv.qty * b.qty / GREATEST(COALESCE(mv.unit_qty, u.qty), b.qty, 1)
              WHEN mv.unit_qty IS NULL
              THEN mv.qty * b.qty / GREATEST(k.dona, 1)
              ELSE mv.qty / GREATEST(mv.unit_qty, 1)
                   * GREATEST(mv.unit_qty - u.qty, 0)
                   * b.qty / GREATEST((
                       SELECT SUM(p.qty) FROM production_units p
                        WHERE lower(p.conveyor_no) = lower(b.conveyor_no)
                          AND p.id <> u.id AND p.status <> 'cancelled'
                          AND p.created_at > mv.created_at), b.qty, 1)
         END AS ulush
    FROM production_units b
    JOIN LATERAL (
      SELECT SUM(p.qty) FILTER (WHERE p.status <> 'cancelled') AS dona
        FROM production_units p WHERE lower(p.conveyor_no) = lower(b.conveyor_no)) k ON true
    JOIN production_units u ON lower(u.conveyor_no) = lower(b.conveyor_no)
    JOIN material_moves mv  ON mv.to_kind = 'unit' AND mv.to_id = u.id AND mv.status = 'ok'
   WHERE b.id = ANY($1::int[])
     AND (mv.to_id = b.id OR mv.created_at < b.created_at)`;

//  ★ SARFI YOKI ISH HAQI BOR KONVER BEKOR QILINMAYDI (zavod qarori,
//  2026-12). Bekor qilish faqat holatni o'zgartiradi: material omborga
//  qaytmaydi, ishbay esa xodimning hisobida qolaveradi — yo'q konver
//  uchun. Avval o'sha yozuvlar o'z yo'li bilan qaytariladi, keyin konver.
//
//  Bo'lak ajralishidan OLDIN yozilgani ham sanaladi (`BOLAK_SARF`; ish
//  haqida ham shu qoida): u bu bo'lakning donalariga ham ketgan. Boshqa
//  bo'lakning o'ziniki esa sanalmaydi. Konverga umumiy yozilgan ish haqi
//  (`unit_id` ham, `move_id` ham yo'q) hamma bo'lakka tegishli.
//  ★ RAQAM QAYTA ISHLATILADI (S26-461: 24 talik bekor, o'sha raqam bilan
//  yangi 12 talik): bekor qilinganining yozuvi yangisini to'smaydi.
//  Xato matnini qaytaradi, yozuv bo'lmasa — null.
async function hisobiBor(client, id) {
  const [mat, ish, u] = await Promise.all([
    client.query(
      `SELECT m.name, m.uom, ROUND(SUM(s.ulush), 2)::float AS qty,
              BOOL_AND(s.ozi) AS ozi
         FROM (${BOLAK_SARF}) s JOIN materials m ON m.id = s.material_id
        WHERE s.ulush > 0
          AND (s.ozi OR EXISTS (SELECT 1 FROM material_moves x
                 JOIN production_units e ON e.id = x.to_id
                WHERE x.id = s.id AND e.status <> 'cancelled'))
        GROUP BY m.id ORDER BY m.name`, [[id]]),
    client.query(
      `SELECT w.name, SUM(p.amount)::float AS summa,
              BOOL_AND(COALESCE(p.unit_id, mv.unit_id) IS NOT DISTINCT FROM b.id) AS ozi
         FROM production_units b
         JOIN piece_work p ON p.conveyor_no = b.conveyor_no
         LEFT JOIN unit_moves mv ON mv.id = p.move_id
         JOIN workers w ON w.id = p.worker_id
        WHERE b.id = $1
          AND (COALESCE(p.unit_id, mv.unit_id) = b.id
               OR COALESCE(p.unit_id, mv.unit_id) IS NULL
               OR (p.created_at < b.created_at AND EXISTS (
                     SELECT 1 FROM production_units e
                      WHERE e.id = COALESCE(p.unit_id, mv.unit_id)
                        AND e.status <> 'cancelled')))
        GROUP BY w.id ORDER BY w.name`, [id]),
    client.query(`SELECT conveyor_no FROM production_units WHERE id = $1`, [id]),
  ]);
  if (!mat.rows.length && !ish.rows.length) return null;
  const royxat = (r, f) => r.slice(0, 5).map((x) => '• ' + f(x)
      + (x.ozi ? '' : ' (bo\'linishdan oldin)')).join('\n')
    + (r.length > 5 ? `\n• yana ${r.length - 5} ta` : '');
  return [
    `${u.rows[0].conveyor_no} bekor qilinmadi — unga yozilgan hisob bor.`,
    mat.rows.length ? `\nXom ashyo (${mat.rows.length} xil):\n`
      + royxat(mat.rows, (x) => `${x.name} — ${x.qty} ${x.uom || ''}`.trim()) : '',
    ish.rows.length ? '\nIsh haqi:\n'
      + royxat(ish.rows, (x) => `${x.name} — ${x.summa.toFixed(2)} $`) : '',
    '\nAvval ' + [mat.rows.length ? 'xom ashyo sarfini bekor qiling' : '',
      ish.rows.length ? 'o\'tkazishni qaytaring (ish haqi o\'chadi)' : '']
      .filter(Boolean).join(' va ') + ', keyin konverni.',
  ].filter(Boolean).join('\n');
}

router.get('/mat-check/:id/sarf', need(MAT_HUQUQ), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { rows } = await db.query(
    `WITH ortacha AS (
       SELECT place_id, material_id,
              SUM(qty * price_usd) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL)
              / NULLIF(SUM(qty) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL), 0)
                AS price
         FROM v_material_flow WHERE kind = 'warehouse'
        GROUP BY place_id, material_id)
     SELECT s.id, s.qty, s.ulush::NUMERIC(16,4) AS ulush, s.ozi, s.part, s.unit_qty,
            s.moved_on, m.id AS material_id, m.name AS material, m.uom,
            wk.name AS worker, o.price::NUMERIC(16,4) AS price
       FROM (${BOLAK_SARF}) s
       JOIN materials m      ON m.id = s.material_id
       LEFT JOIN workers wk  ON wk.id = s.worker_id
       LEFT JOIN ortacha o   ON o.place_id = s.from_id AND o.material_id = s.material_id
                            AND s.from_kind = 'warehouse'
      WHERE s.ulush > 0
      ORDER BY s.moved_on, s.id`, [[id]]);
  const u = (await db.query(
    `SELECT id, conveyor_no, qty, part FROM production_units WHERE id = $1`, [id])).rows[0];
  if (!u) return res.status(404).json({ error: 'Konver topilmadi' });
  res.json({ unit: u, rows });
}));

router.get('/mat-check', need(MAT_HUQUQ), wrap(async (req, res) => {
  //  `?all=fg` — T/M OMBORDAGI konverlar (zavod qarori, 2026-12): omborga
  //  kirib bo'lgan konverning sarfi ham shu jadvalda ko'rinadi — o'qish.
  const fg = req.query.all === 'fg';
  const hammasi = req.query.all === '1' || fg;
  const holat = fg ? `'fg'` : `'production'`;
  const kut = hammasi
    ? `SELECT DISTINCT ON (lower(u.conveyor_no)) u.*,
              SUM(u.qty) OVER (PARTITION BY lower(u.conveyor_no))::int AS zqty,
              ${fg ? `'T/M ombor'::text` : `(SELECT string_agg(DISTINCT COALESCE(s2.name, 'boshlanmagan'), ', ')
                 FROM production_units x LEFT JOIN sections s2 ON s2.id = x.current_section_id
                WHERE lower(x.conveyor_no) = lower(u.conveyor_no)
                  AND x.status = ${holat})`} AS joy,
              --  Tsex — bo'lak TURGAN bo'limning tsexi. \`handover_shop_id\`
              --  emas: u jo'natgan tsexning izi va qabuldan keyin ham qoladi
              --  (Korpus jo'natgan konver Polirovkada «Korpus» bo'lib turardi)
              ${fg ? `ARRAY['T/M ombor']` : `(SELECT array_agg(DISTINCT COALESCE(sh2.name, 'Boshlanmagan'))
                 FROM production_units x
                 LEFT JOIN sections s2 ON s2.id = x.current_section_id
                 LEFT JOIN shops sh2   ON sh2.id = s2.shop_id
                WHERE lower(x.conveyor_no) = lower(u.conveyor_no)
                  AND x.status = ${holat})`} AS shops
         FROM production_units u
        WHERE u.status = ${holat}
        ORDER BY lower(u.conveyor_no), u.id`
    : `SELECT u.*, u.qty AS zqty, NULL::text AS joy, NULL::text[] AS shops FROM production_units u
         JOIN sections sc ON sc.id = u.current_section_id AND sc.is_exit
        WHERE u.status = 'production' AND u.handover_on IS NOT NULL
          AND u.mat_ok_at IS NULL`;
  const { rows } = await db.query(
    `WITH kut AS (${kut}),
     raqam AS (
       SELECT lower(p.conveyor_no) AS k, MIN(p.product_id) AS product_id,
              MIN(p.created_at) AS ochildi,
              SUM(p.qty) FILTER (WHERE p.status <> 'cancelled')::int AS dona
         FROM production_units p
        WHERE p.product_id IN (SELECT product_id FROM kut)
        GROUP BY 1),
     ortacha AS (
       SELECT place_id, material_id,
              SUM(qty * price_usd) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL)
              / NULLIF(SUM(qty) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL), 0)
                AS price
         FROM v_material_flow WHERE kind = 'warehouse'
        GROUP BY place_id, material_id),
     sarf AS (
       SELECT lower(u2.conveyor_no) AS k, COUNT(*)::int AS qator,
              SUM(mv.qty * o.price) AS summa,
              COUNT(*) FILTER (WHERE o.price IS NULL)::int AS narxsiz
         FROM material_moves mv
         JOIN production_units u2 ON u2.id = mv.to_id
         LEFT JOIN ortacha o ON o.place_id = mv.from_id
                            AND o.material_id = mv.material_id
                            AND mv.from_kind = 'warehouse'
        WHERE mv.to_kind = 'unit' AND mv.status = 'ok'
          AND lower(u2.conveyor_no) IN (SELECT k FROM raqam)
        GROUP BY 1),
     donaga AS (
       SELECT r.k, r.product_id, r.ochildi, s.summa / NULLIF(r.dona, 0) AS pd
         FROM raqam r JOIN sarf s ON s.k = r.k),
     --  Jo'natilgan bo'lakning O'Z sarfi (izoh: BOLAK_SARF). «Zavoddagi
     --  hammasi» va «T/M omborda» raqam bo'yicha — u yerda raqam jami.
     bolak AS (
       SELECT s.bolak_id, COUNT(*)::int AS qator, SUM(s.ulush * o.price) AS summa,
              COUNT(*) FILTER (WHERE o.price IS NULL)::int AS narxsiz
         FROM (${BOLAK_SARF.replace('$1::int[]', 'ARRAY(SELECT id FROM kut)')}) s
         LEFT JOIN ortacha o ON o.place_id = s.from_id AND o.material_id = s.material_id
                            AND s.from_kind = 'warehouse'
        WHERE ${hammasi ? 'false' : 'true'}
        GROUP BY 1)
     SELECT u.id, u.conveyor_no, u.zqty AS qty, u.product_id, u.joy,
            pr.name AS product, g.name AS product_type,
            COALESCE(array_to_string(u.shops, ', '), sh.name, csh.name) AS shop,
            u.shops, u.handover_on, u.fg_on, w.name AS sent_by,
            r.dona AS total_qty,
            ${hammasi ? `
            COALESCE(s.qator, 0) AS lines, COALESCE(s.narxsiz, 0) AS no_price,
            s.summa::NUMERIC(16,2) AS summa,
            (s.summa / NULLIF(r.dona, 0))::NUMERIC(16,2) AS per_dona,` : `
            COALESCE(bl.qator, 0) AS lines, COALESCE(bl.narxsiz, 0) AS no_price,
            bl.summa::NUMERIC(16,2) AS summa,
            (bl.summa / NULLIF(u.qty, 0))::NUMERIC(16,2) AS per_dona,`}
            prev.pd::NUMERIC(16,2) AS prev_per_dona, prev.k AS prev_no,
            pr.std_cost
       FROM kut u
       JOIN products pr       ON pr.id = u.product_id
       JOIN product_groups g  ON g.id = pr.group_id
       LEFT JOIN shops sh     ON sh.id = u.handover_shop_id
       LEFT JOIN sections cs  ON cs.id = u.current_section_id
       LEFT JOIN shops csh    ON csh.id = cs.shop_id
       LEFT JOIN workers w    ON w.id = u.handover_by
       LEFT JOIN raqam r      ON r.k = lower(u.conveyor_no)
       LEFT JOIN sarf s       ON s.k = lower(u.conveyor_no)
       LEFT JOIN bolak bl     ON bl.bolak_id = u.id
       --  Solishtirish: shu mahsulotning sarfi bor OLDINGI raqami
       LEFT JOIN LATERAL (
         SELECT d.k, d.pd FROM donaga d
          WHERE d.product_id = u.product_id AND d.k <> lower(u.conveyor_no)
            AND d.ochildi <= r.ochildi
          ORDER BY d.ochildi DESC LIMIT 1) prev ON true
      ORDER BY ${fg ? 'u.fg_on DESC NULLS LAST, u.conveyor_no' : hammasi ? 'u.conveyor_no' : 'u.handover_at, u.conveyor_no'}`);
  //  Normativ — faqat `cost.std` da (izoh: sql/materials.sql)
  if (!req.user.permissions.includes('cost.std'))
    rows.forEach((x) => { delete x.std_cost; });
  res.json(rows);
}));

async function matKonver(client, id) {
  const u = (await client.query(
    `SELECT u.id, u.conveyor_no, u.qty, u.status, u.handover_on, u.handover_shop_id,
            u.mat_ok_at, sc.is_exit, pr.name AS product, g.name AS product_type
       FROM production_units u
       JOIN products pr ON pr.id = u.product_id
       JOIN product_groups g ON g.id = pr.group_id
       LEFT JOIN sections sc ON sc.id = u.current_section_id
      WHERE u.id = $1 FOR UPDATE OF u`, [id])).rows[0];
  if (!u) throw new Error('Konver topilmadi');
  if (u.status !== 'production' || !u.handover_on || !u.is_exit)
    throw new Error(`${u.conveyor_no}: T/M omborga jo'natilgan holatda emas`);
  if (u.mat_ok_at) throw new Error(`${u.conveyor_no}: allaqachon tasdiqlangan`);
  return u;
}
const matQator = (u) => `${u.conveyor_no} · ${u.product}`
  + (u.product_type ? ` (${u.product_type})` : '') + ` · ${u.qty} ta`;

router.post('/mat-check/approve', need(MAT_HUQUQ), wrap(async (req, res) => {
  const ids = Array.isArray(req.body.items) ? req.body.items : [req.body.unit_id];
  if (!ids.filter(Boolean).length) throw new Error('Konver tanlanmagan');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const done = [];
    for (const id of ids) {
      const u = await matKonver(client, id);
      await client.query(
        `UPDATE production_units SET mat_ok_at = NOW(), mat_ok_by = $2 WHERE id = $1`,
        [u.id, req.user.id]);
      done.push(u);
    }
    //  Endi mudirning navbati — xabar shu yerda ketadi (`/handover` da emas)
    await notify.queueWarehouse({
      perms: ['warehouse.move', 'warehouse.manage', 'production.manage'],
      module: 'warehouse', kind: 'fg_inbox',
      title: `${done.length} ta konver T/M omborga qabul qilishni kutmoqda`,
      body: done.map(matQator).join('\n')
            + `\n\nXom ashyoni tasdiqladi: ${req.user.name}`,
    }, client);
    await audit(req, { module: 'production', action: 'mat-approve', entity: 'unit',
                       entity_id: done.length,
                       payload: { units: done.map((x) => x.conveyor_no) } }, client);
    await client.query('COMMIT');
    res.json({ done: done.map((x) => ({ unit_id: x.id, conveyor_no: x.conveyor_no })) });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

//  RAD — jo'natish bekor bo'ladi (`handoverOne` undo bilan AYNAN bir xil
//  yozuv, lekin tsex doirasi tekshirilmaydi: tasdiqlovchi tsexda emas).
//  Sabab MAJBURIY va tsex ekranida turadi — qayta jo'natilganda o'chadi.
router.post('/mat-check/reject', need(MAT_HUQUQ), wrap(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'Sababini yozing' });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const u = await matKonver(client, req.body.unit_id);
    await client.query(
      `UPDATE production_units
          SET handover_on = NULL, handover_at = NULL,
              handover_by = NULL, handover_shop_id = NULL,
              mat_rej_note = $2, mat_rej_at = NOW(), mat_rej_by = $3
        WHERE id = $1`, [u.id, reason, req.user.id]);
    await notify.queueShop({
      shop_id: u.handover_shop_id, perms: ['production.entry', 'production.view'],
      module: 'production', kind: 'mat_reject',
      title: `${u.conveyor_no}: xom ashyo rad etildi — T/M omborga qabul qilinmadi`,
      body: `${matQator(u)}\n\nSabab: ${reason}\nKim: ${req.user.name}`
            + `\n\nSarfni to'g'rilab, qaytadan jo'nating.`,
    }, client);
    await audit(req, { module: 'production', action: 'mat-reject', entity: 'unit',
                       entity_id: u.id, payload: { conveyor_no: u.conveyor_no, reason } },
                client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(400).json({ error: e.message });
  } finally { client.release(); }
}));

// Har element: { unit_id, qty? } — soni ko'rsatilmasa konver butunligicha
// o'tadi. Bir qismi ko'rsatilsa konver bo'linadi (izoh: placePieces).
router.post('/move', need('production.entry'), wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [req.body];
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    //  Xom ashyo savoli HAMMA konver uchun bir yo'la beriladi: birinchisida
    //  to'xtalsa ekrandagi bitta bosish ham bittasini ochardi va o'tkazish
    //  yana to'xtardi (izoh: `xomXato`). O'tkazishning O'ZIDAGI tekshiruv
    //  joyida qoladi — u himoya, bu esa savolning to'liq ro'yxati.
    const yoq = [];
    for (const it of items) {
      const r = await xomYoqmi(client, it.unit_id);
      if (r) yoq.push(r);
    }
    if (yoq.length) throw xomXato(yoq);

    //  ★ ISHBAY SAVOLI HAM BIR YO'LA — bo'lim bo'yicha: bitta bo'limdagi
    //  o'nta konverga bitta xodim tanlanadi.
    //  Doirasi yetmaydigan konver bu yerda SO'RALMAYDI: u o'tkazishning
    //  o'zida «doirangizda emas» bilan to'xtaydi, savol esa begona
    //  bo'limning xodimlar ro'yxatini ochib qo'yardi.
    const ishchi = req.body.ishchi || {};
    const scope = scopeOf(req);
    const ish = [];
    for (const it of items) {
      const r = await ishbayKerak(client, it.unit_id, it.section_id, it.qty);
      if (!r || Number(ishchi[r.section_id])) continue;
      if (scope) {
        const egasi = (await client.query(
          `SELECT COALESCE(g.owner_shop_id, s.shop_id) AS shop_id
             FROM sections s, products p JOIN product_groups g ON g.id = p.group_id
            WHERE s.id = $1 AND p.id = $2`, [r.section_id, r.product_id])).rows[0];
        if (!egasi || !scope.includes(egasi.shop_id)) continue;
      }
      ish.push(r);
    }
    if (ish.length) throw await ishbayXato(client, ish);

    const moved = [];
    for (const it of items) moved.push(await moveOne(client, req, { ...it, ishchi }));
    await client.query('COMMIT');
    res.json({ moved });
  } catch (e) {
    await client.query('ROLLBACK');
    //  Xom ashyo tekshiruvi BELGI bilan qaytadi: sahifa unga qarab
    //  «Bu bo'limda biriktirilmaydi» tugmasini chizadi.
    return res.status(400).json({ error: e.message, code: e.code,
                                  unit_id: e.unit_id, section_id: e.section_id,
                                  units: e.units, sections: e.sections });
  } finally {
    client.release();
  }
}));

//  ★ «BU BO'LIMDA BIRIKTIRILMAYDI» — usta o'zi belgilaydi. Qat'iy
//  to'siq butun tsexni to'xtatardi: yig'ish bo'limida ba'zan hech
//  narsa sarflanmaydi. Belgi YOZUV bo'lib qoladi — kim va qachon
//  aytgani ko'rinib turadi, ya'ni javobsiz o'tib ketmaydi.
//
//  Bo'lim SO'RALMAYDI: konver hozir qaysi bo'limda tursa, belgi
//  o'shanga qo'yiladi. Id ni qo'lda yuborib boshqa bo'limni
//  belgilash yo'li yo'q.
//  Belgi qo'yish BITTA joyda: bitta konver ham, to'dalab yuborilgani ham
//  shundan o'tadi — ikki nusxada bo'lsa doira tekshiruvi bir kun
//  ikkalasida bir xil bo'lmay qolardi.
async function belgiQoy(client, req, id) {
  const u = (await client.query(
    `SELECT u.id, u.conveyor_no, u.current_section_id, s.shop_id,
            g.owner_shop_id
       FROM production_units u
       LEFT JOIN sections s ON s.id = u.current_section_id
       JOIN products p ON p.id = u.product_id
       JOIN product_groups g ON g.id = p.group_id
      WHERE u.id = $1 AND u.status <> 'cancelled'`, [id])).rows[0];
  if (!u) throw Object.assign(new Error('Konver topilmadi'), { status: 404 });
  if (!u.current_section_id)
    throw Object.assign(new Error("Konver hali bo'limda emas"), { status: 400 });

  //  Doira CHEGARA: boshqa tsexning konveriga belgi qo'yilmaydi.
  //  Javobgar tsex ustun — o'tkazishdagi bilan aynan bir xil qoida.
  const scope = scopeOf(req);
  const egasi = u.owner_shop_id || u.shop_id;
  if (scope && !scope.includes(egasi))
    throw Object.assign(new Error('Bu konver sizning doirangizda emas'),
                        { status: 403 });

  await client.query(
    `INSERT INTO unit_no_material (unit_id, section_id, worker_id)
     VALUES ($1,$2,$3) ON CONFLICT (unit_id, section_id) DO NOTHING`,
    [u.id, u.current_section_id, req.user.id]);
  //  Tranzaksiya ichidan hovuzdan yangi ulanish so'ralmaydi (3-qoida).
  await audit(req, { module: 'production', action: 'no-material',
                     entity: 'production_units', entity_id: u.id,
                     payload: { conveyor_no: u.conveyor_no,
                                section_id: u.current_section_id } }, client);
  return u;
}

//  ★ BELGI TO'DALAB QO'YILADI. O'tkazish tanlangan konverlarning
//  HAMMASINI bir yo'la to'xtatadi (izoh: `xomXato`), ya'ni javob ham bir
//  yo'la berilishi kerak: aks holda usta bitta oynada yigirma marta bir
//  xil tugmani bosardi va har safar boshqa raqam chiqardi.
router.post('/no-material', need('production.entry'), wrap(async (req, res) => {
  const items = (Array.isArray(req.body.items) ? req.body.items : [])
    .map((x) => Number(x && x.unit_id != null ? x.unit_id : x))
    .filter((x) => Number.isInteger(x));
  if (!items.length) return res.status(400).json({ error: 'Konver tanlanmadi' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    for (const id of items) await belgiQoy(client, req, id);
    await client.query('COMMIT');
    res.json({ ok: true, count: items.length });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

router.post('/:id/no-material', need('production.entry'), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await belgiQoy(client, req, Number(req.params.id));
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ══════════════════════════════════ BO'LIMLAR ARO HARAKAT — TSEX EKRANI
//
//  Bo'lim boshlig'ining kunlik ekrani. Jurnal emas: jurnal 16 ustunli
//  hisobot, bu esa ish quroli — konverlar bo'limlar bo'yicha turadi va
//  bitta bosishda keyingi bo'limga o'tadi.
//
//  Uch qism bir so'rovdan chiqadi:
//    · sections — o'z tsexining bo'limlari va ularda turgan konverlar
//    · inbox    — oldingi tsexda "topshirishga tayyor" turganlar, ya'ni
//                 marshruti bo'yicha keyingi qadami MENING tsexim
//    · muddat   — keyingi tsexga topshirishga necha kun qolgani
//
//  ★ MUDDAT AYNAN JURNALDAGI SANA
//
//  Zavodda oqim: Korpus → Lak (bo'yoqlash) → Qadoqlash → T/M ombor.
//  Jurnalda har konver uchun shu uch sana turibdi: «Lak tsehi»,
//  «Qadoqlash tsehi», «T/M ombor». Usta telefonida ko'radigan muddat —
//  o'sha sananing o'zi, boshqa hisob emas: aks holda jurnalda bir sana,
//  telefonda boshqa sana chiqib, qaysi biriga ishonishni bilib bo'lmaydi.
//
//  Qaysi sana olinishi konver HOZIR qaysi tsexda turganiga qarab hal
//  bo'ladi — marshrutdagi keyingi BOSHQA tsex topiladi va o'sha tsexning
//  bosqich belgisi (shops.milestone) sanani tanlaydi:
//      korpusdagi konver    → keyingi tsex lak      → «Lak tsehi» sanasi
//      bo'yoqlashdagi konver → keyingi tsex qadoqlash → «Qadoqlash» sanasi
//      qadoqlashdagi konver  → oldinda tsex yo'q      → «T/M ombor» sanasi
//
//  Jurnalda sana qo'yilmagan bo'lsa eski hisob (marshrut va bo'lim
//  tezligidan chiqqan taxmin) zaxira bo'lib qoladi.
// ═════════════════════════════════════════ ISHLAB CHIQARISH PANELI
//
//  ★ CHIQARILGAN MAHSULOT — TSEXDAN CHIQQANDA SANALADI, bo'limdan
//  o'tganda emas (zavod qarori). Bo'lim bo'yicha sanalsa bitta
//  konver o'n to'qqiz marta «ishlab chiqarilgan» bo'lib qo'shilardi.
//  Qoida tsex ekranidagi `oy` bilan AYNAN bir xil manbadan: ikki
//  joyda yozilsa boshliqning ekrani direktornikidan farq qilardi.
//
//  Ikki yo'l bilan chiqadi va ikkalasi ham sanaladi: boshqa TSEXGA
//  o'tkazildi (`unit_moves`) yoki T/M OMBORGA topshirildi (`fg_on`,
//  u `unit_moves` ga yozilmaydi). Faqat birinchisi sanalsa oxirgi
//  tsexda raqam HAR DOIM nol bo'lib turardi.
const CHIQDI = `
  SELECT date_trunc('month', mv.moved_on)::date AS oy, f.shop_id,
         u.product_id, mv.qty::int AS qty
    FROM unit_moves mv
    JOIN sections f ON f.id = mv.from_section_id
    JOIN sections t ON t.id = mv.section_id AND t.shop_id <> f.shop_id
    JOIN production_units u ON u.id = mv.unit_id AND u.status <> 'cancelled'
   WHERE mv.moved_on BETWEEN $1::date AND $2::date
  UNION ALL
  SELECT date_trunc('month', u.fg_on)::date, s.shop_id, u.product_id, u.qty::int
    FROM production_units u
    JOIN sections s ON s.id = u.current_section_id
   WHERE u.fg_on BETWEEN $1::date AND $2::date AND u.status <> 'cancelled'`;

router.get('/dashboard', need('production.reports', 'production.manage'),
  wrap(async (req, res) => {
  const sana = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').trim())
    ? String(v).trim() : null);
  const to = sana(req.query.to) || today();
  const { rows: [oraliq] } = await db.query(
    `SELECT COALESCE($1::date, (date_trunc('month', $2::date)
              - INTERVAL '11 months')::date) AS dan, $2::date AS gacha`,
    [sana(req.query.from), to]);
  const P = [oraliq.dan, oraliq.gacha];

  const [oylar, tsexlar, mahsulot, wip, bolimlar, kech, topshirildi] = await Promise.all([
    //  Oylar bo'yicha — O'LCHOV BIRLIGI ajratilmaydi: trend SHAKLNI
    //  ko'rsatadi, aniq raqam esa pastdagi kesimlarda turadi. Dona
    //  bilan komplektni qo'shish bu yerda ham noto'g'ri bo'lardi,
    //  shuning uchun KONVER emas, DONA sanaladi va sahifa buni
    //  yozib turadi.
    db.query(
      `WITH c AS (${CHIQDI}),
        oy AS (SELECT generate_series(date_trunc('month', $1::date),
                                      date_trunc('month', $2::date),
                                      INTERVAL '1 month')::date AS m)
       SELECT to_char(oy.m, 'YYYY-MM') AS mon,
              COALESCE(SUM(c.qty), 0)::int AS qty
         FROM oy LEFT JOIN c ON c.oy = oy.m
        GROUP BY oy.m ORDER BY oy.m`, P),

    //  Tsex kesimi: qaysi tsex qancha chiqardi.
    db.query(
      `WITH c AS (${CHIQDI})
       SELECT sh.name, SUM(c.qty)::int AS qty
         FROM c JOIN shops sh ON sh.id = c.shop_id
        GROUP BY sh.name ORDER BY qty DESC`, P),

    //  Mahsulot kesimi — O'LCHOV BIRLIGI bilan: stul DONA, penal
    //  KOMPLEKT va ularni qo'shib bo'lmaydi.
    db.query(
      `WITH c AS (${CHIQDI})
       --  ★ NOM, TURI va O'LCHOV BIRLIGI — UCHTA ALOHIDA ustun.
       --  Ilgari uchalasi bitta satrga yopishtirilardi va zavodda
       --  bitta nom IKKI guruhda uchraydi («Barocco» ham sp, ham
       --  penal): ro'yxatda ikkita bir xil qator turar, qaysi biri
       --  qaysi ekani noaniq qolardi.
       SELECT p.name, g.name AS product_type,
              COALESCE(g.uom, 'dona') AS uom,
              SUM(c.qty)::int AS qty
         FROM c JOIN products p ON p.id = c.product_id
         LEFT JOIN product_groups g ON g.id = p.group_id
        GROUP BY p.name, g.name, g.uom ORDER BY qty DESC LIMIT 8`, P),

    //  ★ HOZIR ISHLAB CHIQARISHDA — BUGUNGI holat, oraliqqa bog'liq
    //  emas (savdo panelidagi «zavodda turgani» bilan bir xil
    //  qoida). Boshlanmagan alohida sanaladi: u yo'lda emas,
    //  navbatda turibdi va uni tsex boshlig'i bir bosishda
    //  yo'lga chiqaradi.
    db.query(
      `SELECT
         COALESCE(SUM(u.qty) FILTER (WHERE u.current_section_id IS NOT NULL), 0)::int
           AS yolda,
         COUNT(*) FILTER (WHERE u.current_section_id IS NOT NULL)::int AS yolda_konver,
         COALESCE(SUM(u.qty) FILTER (WHERE u.current_section_id IS NULL), 0)::int
           AS boshlanmagan,
         COUNT(*) FILTER (WHERE u.current_section_id IS NULL)::int
           AS boshlanmagan_konver
         FROM production_units u
        WHERE u.status = 'production'`),

    //  Bo'limlar navbati: qayerda ko'p konver turibdi. Savol
    //  «qayerda tiqilib qoldi» — shuning uchun kattadan kichikka.
    db.query(
      `SELECT s.name || ' · ' || sh.name AS name, SUM(u.qty)::int AS qty
         FROM production_units u
         JOIN sections s ON s.id = u.current_section_id
         JOIN shops sh ON sh.id = s.shop_id
        WHERE u.status = 'production'
        GROUP BY 1 ORDER BY qty DESC LIMIT 10`),

    //  ★ KECHIKKAN — reja sanasi o'tib ketgani. Sana marshrutdan
    //  hisoblanadi va QOTIB turadi, ya'ni kechikish ko'rinadi
    //  (izoh: sql/register.sql).
    db.query(
      `SELECT COUNT(*)::int AS konver, COALESCE(SUM(qty), 0)::int AS qty
         FROM v_unit_register
        WHERE status = 'production' AND fg_late`),

    //  ★ T/M OMBORGA TOPSHIRILDI — TURI BO'YICHA, OYMA-OY (zavod
    //  qarori, 2026-11). «Oktabrda nechta penal, kamod, stol, stul,
    //  sp ishlab chiqardik» degan savolga ombordagi «Kirdi» toza
    //  javob bermaydi: unga vitrinadan va mijozdan qaytgani,
    //  boshlang'ich qoldiq va matras ham tushadi. Bu yerda FAQAT
    //  tsexdan kelgani: marshruti bor mahsulot (matras emas),
    //  omborga to'g'ridan-to'g'ri kiritilgan boshlang'ich qoldiq
    //  emas (tsexdan kelgani sanaladi), mijozdan qaytgan bo'lak emas
    //  (bo'lingani ham — `clonePart` izohni ko'chiradi). Vitrinadan
    //  qaytish `warehouse_moves` da, `fg_on` ga tegmaydi.
    //  Kun — `fg_on`, mudir QABUL qilgan kun.
    db.query(
      `SELECT to_char(date_trunc('month', u.fg_on), 'YYYY-MM') AS mon,
              g.name AS product_type, COALESCE(g.uom, 'dona') AS uom,
              SUM(u.qty)::int AS qty, COUNT(DISTINCT u.conveyor_no)::int AS konver
         FROM production_units u
         JOIN products p       ON p.id = u.product_id
         JOIN product_groups g ON g.id = p.group_id
        WHERE u.fg_on BETWEEN $1::date AND $2::date
          AND u.status <> 'cancelled'
          --  Boshlang'ich qoldiq faqat OMBORGA TO'G'RIDAN-TO'G'RI
          --  kiritilgani chiqariladi: uni hech kim qabul qilmagan
          --  (fg_by bo'sh) va kuni kiritilgan kundan keyin emas.
          --  Tsexda yarim yo'lda kiritilib, keyin mudir qabul qilgani
          --  esa HAQIQIY ishlab chiqarish — u sanaladi.
          AND NOT (u.is_opening AND u.fg_by IS NULL
                   AND u.fg_on <= u.created_at::date)
          AND p.route_template_id IS NOT NULL
          AND COALESCE(u.note, '') NOT LIKE 'Mijozdan qaytdi%'
          AND NOT EXISTS (SELECT 1 FROM cust_return_items ri
                           WHERE ri.new_unit_id = u.id)
        GROUP BY 1, g.name, g.uom
        ORDER BY g.name, 1`, P),
  ]);

  res.json({
    dan: oraliq.dan, gacha: oraliq.gacha,
    oylar: oylar.rows, tsexlar: tsexlar.rows, mahsulot: mahsulot.rows,
    wip: wip.rows[0], bolimlar: bolimlar.rows, kech: kech.rows[0],
    topshirildi: topshirildi.rows,
  });
}));

router.get('/board', need('production.view', 'production.entry'), wrap(async (req, res) => {
  const scope = scopeOf(req);

  const shops = (await db.query(
    `SELECT id, name, sort, COALESCE(plan_auto, false) AS plan_auto FROM shops
      WHERE ($1::int[] IS NULL OR id = ANY($1))
      ORDER BY sort, name`, [scope])).rows;
  if (!shops.length) return res.json({ shops: [], shop: null, sections: [], inbox: [] });

  const shopId = Number(req.query.shop_id) || shops[0].id;
  if (!shops.some((s) => s.id === shopId))
    return res.status(403).json({ error: 'Bu tsex sizning doirangizda emas' });

  const rows = (await db.query(
    `SELECT r.id, r.conveyor_no, r.order_no, r.product, r.product_type, r.sku, r.qty,
            r.color, r.fabric, r.customer_name, r.shop, r.shop_id,
            --  ★ IZOH USTAGA YETIB BORSIN (zavod qarori, 2026-10).
            --  Xodim konver so'ralayotganda izoh yozadi («mato
            --  mijozникиdan», «shoshilinch», «eski chizmadan») va u
            --  tasdiqlanganda konverga ko'chadi — lekin tsex
            --  ekranida ko'rinmasdi. Ya'ni yozuv bor edi, ish
            --  qilayotgan odamga esa yetib bormasdi va u telefon
            --  qilib so'rardi.
            r.note,
            --  BUYURTMADA — konverning nechta donasi mijozga va'da
            --  qilingani. Tsex boshlig'ining savoli «bu partiyani kim
            --  kutmoqda»: ilgari javob faqat savdo ekranida edi, u esa
            --  unga ochilmaydi. Qator bosilsa ostida kim, nechta va
            --  qachonga ekani chiqadi (/:id/bron).
            COALESCE(bk.qty, 0)::int AS booked_qty,
            --  YANGI BUYURTMA — shu xodim qatorni ochib ko'rganidan
            --  KEYIN tushgan bron. «N buyurtmada» yozuvi doim turadi va
            --  ko'z unga o'rganib qoladi: boshliq 10 talik konverni
            --  har kuni ko'rib yurib, bugun unga mijoz biriktirilganini
            --  sezmay qolardi. Belgi qator ochilganda o'chadi
            --  (unit_bron_seen, /:id/bron).
            (bk.last_at IS NOT NULL
             AND bk.last_at > COALESCE(sn.seen_at, '-infinity'::timestamptz)) AS new_bron,
            -- Hali hech bir bo'limda turmagan konverning egasi yo'q:
            -- u marshrutining BIRINCHI qadamiga qarab aniqlanadi.
            -- Aks holda kiritilgan konver hech kimning ekranida
            -- ko'rinmay qolardi va uni boshlab bo'lmasdi.
            COALESCE(r.owner_shop_id, ns.shop_id) AS owner_shop_id,
            r.section, r.section_id, r.entered_section_on,
            r.is_stock, r.waiting, r.start_planned_on,
            -- Konver marshrutida YO'Q bo'limda turibdimi. Marshrut
            -- o'zgartirilganda shunday konver qolib ketishi mumkin, va
            -- unga keyingi qadamni hisoblab bo'lmaydi: "marshrut tugadi"
            -- deb ko'rsatish esa yolg'on bo'lardi.
            -- Boshlanmagan konver marshrutdan tashqarida emas: u hali
            -- yo'lga chiqmagan. Birinchi qadami topilgan bo'lsa — joyida.
            (r.step_no IS NOT NULL OR
             (r.section_id IS NULL AND n.section_id IS NOT NULL)) AS on_route,
            -- Shu tsexdan jo'natilganmi. Belgi tsex bilan birga saqlanadi,
            -- shuning uchun keyingi tsexda eski belgi «jo'natilgan» bo'lib
            -- ko'rinmaydi.
            (pu.handover_on IS NOT NULL
             AND pu.handover_shop_id = COALESCE(r.owner_shop_id, ns.shop_id)) AS sent,
            pu.handover_on,
            hw.name AS sent_by,
            --  ★ XOM ASHYO RAD ETILGAN (izoh: sql/units.sql) — sabab
            --  tsex ekranida turadi, qayta jo'natilganda o'chadi.
            pu.mat_rej_note,
            ${MAT_KUTADI('pu')} AS mat_wait,
            n.section_id AS next_section_id,
            ns.name      AS next_section,
            -- Keyingi qadamning JAVOBGAR tsexi. Ekranda shu qiymat
            -- «jo'natish» tugmasini chiqaradimi yoki oddiy «o'tkazish»
            -- ni — shuning uchun bu yerda bo'limning tsexi emas,
            -- javobgari turishi kerak: stul lak bo'limiga o'tganda ham
            -- javobgar o'zgarmaydi, demak hech kimga topshirilmaydi.
            COALESCE(g.owner_shop_id, ns.shop_id) AS next_shop_id,
            COALESCE(osh.name, nsh.name)          AS next_shop_name,
            -- Topshiriladigan tsex: marshrutda oldinda turgan birinchi
            -- BOSHQA tsex. Qadoqlashda bunday tsex yo'q — oldinda ombor.
            COALESCE(hs.name, 'T/M ombor') AS due_shop,
            d.due_on,
            (d.due_on - CURRENT_DATE)::int AS days_left,
            d.due_src
       FROM v_unit_register r
       JOIN production_units pu ON pu.id = r.id
       LEFT JOIN LATERAL (SELECT SUM(x.qty) AS qty, MAX(x.changed_at) AS last_at
                            FROM unit_reservations x
                           WHERE x.unit_id = r.id) bk ON true
       LEFT JOIN unit_bron_seen sn ON sn.unit_id = r.id AND sn.worker_id = $2
       -- Guruhga javobgar tsex: oldinda turgan bo'lim boshqa odamning
       -- qo'liga o'tishini shu hal qiladi, bo'limning tsexi emas.
       JOIN product_groups g    ON g.id = r.group_id
       LEFT JOIN workers hw     ON hw.id = pu.handover_by
       -- Marshrutdagi keyingi qadam. Bo'lim boshlig'i ro'yxatdan tanlab
       -- o'tirmasligi uchun tugmada aynan shu bo'lim nomi yoziladi.
       LEFT JOIN LATERAL (
         SELECT pr.section_id FROM v_product_route pr
          WHERE pr.product_id = r.product_id
            AND (r.step_no IS NULL OR pr.step_no > r.step_no)
          ORDER BY pr.step_no LIMIT 1) n ON true
       LEFT JOIN sections ns  ON ns.id  = n.section_id
       LEFT JOIN shops    nsh ON nsh.id = ns.shop_id
       LEFT JOIN shops    osh ON osh.id = g.owner_shop_id
       -- Oldinda turgan birinchi boshqa tsex va uning bosqich belgisi
       LEFT JOIN LATERAL (
         SELECT sh.name, sh.milestone
           FROM v_product_route pr
           JOIN sections sc2 ON sc2.id = pr.section_id
           JOIN shops    sh  ON sh.id  = sc2.shop_id
          WHERE pr.product_id = r.product_id AND pr.step_no > r.step_no
            AND COALESCE(g.owner_shop_id, sc2.shop_id)
                <> COALESCE(r.owner_shop_id, ns.shop_id)
          ORDER BY pr.step_no LIMIT 1) hs ON true
       -- Jurnaldagi sana: qaysi tsexga topshiriladi — o'shaniki
       LEFT JOIN LATERAL (
         SELECT COALESCE(j.dt, r.next_shop_on) AS due_on,
                CASE WHEN j.dt IS NOT NULL THEN 'jurnal' ELSE r.next_shop_src END AS due_src
           FROM (SELECT CASE hs.milestone
                          WHEN 'lak'  THEN r.lak_on
                          WHEN 'pack' THEN r.pack_on
                          ELSE CASE WHEN hs.name IS NULL THEN r.fg_on END
                        END AS dt) j) d ON true
      WHERE r.status = 'production'
        -- O'z tsexim, va menga JO'NATILGANLAR. Jo'natilmagani hali oldingi
        -- tsexning ishi — uni qabul qilish ro'yxatida ko'rsatish "olib
        -- qo'ying" degan taklif bo'lardi.
        AND (COALESCE(r.owner_shop_id, ns.shop_id) = $1
             OR (COALESCE(g.owner_shop_id, ns.shop_id) = $1
                 AND pu.handover_on IS NOT NULL
                 AND pu.handover_shop_id = r.owner_shop_id))
      -- Eng shoshilinchi yuqorida. Muddatsizlari oxirida: ular kutmayapti,
      -- ular haqida hali ma'lumot yo'q.
      --  ★ FAQAT KETMA-KETLIK BO'YICHA (zavod qarori, 2026-09).
      --
      --  Ilgari ro'yxat MUDDAT bo'yicha turardi: kechikkani tepaga
      --  chiqardi. Zavodda esa konver navbat bilan yuradi — kechikkani
      --  ham o'z o'rnida qoladi va uni oldinga surish ORQADAGISINI
      --  kechiktirardi: bitta konverni qutqarish uchun o'ntasi
      --  navbatdan chiqib ketardi. Ustiga ro'yxat har kuni qayta
      --  tuzilardi va usta kechagi tartibni topa olmasdi.
      --
      --  Endi tartib RAQAM bo'yicha: qog'oz daftardagi bilan bir xil.
      --  Kechikish yo'qolmaydi — u qatorning yonida qizil belgi bo'lib
      --  turadi, faqat navbatni buzmaydi.
      ORDER BY r.conveyor_no, pu.part`, [shopId, req.user.id])).rows;

  // Ekrandagi bo'limlar: o'z tsexining bo'limlari, USTIGA shu tsex
  // boshqaradigan mahsulot marshrutidagi begona bo'limlar. Stul tsexi
  // boshlig'i lak tsexidagi «Astar sepish», «Lak» bo'limlarini ham
  // ko'radi — stul o'sha yerda turadi va uni o'zi o'tkazadi.
  //
  // Tartib marshrut bo'yicha: shunda ekrandagi ustunlar mahsulot
  // yuradigan yo'l bilan bir xil o'qiladi. Marshrutda yo'q bo'lim
  // (masalan, faqat korpusga tegishlisi) oxirida, o'z tartibida.
  const sections = (await db.query(
    `SELECT s.id, s.name, s.sort, s.is_exit, o.st
       FROM sections s
       LEFT JOIN LATERAL (
         SELECT MIN(pr.step_no) AS st
           FROM v_product_route pr
           JOIN products p2      ON p2.id = pr.product_id
           JOIN product_groups g2 ON g2.id = p2.group_id
          WHERE pr.section_id = s.id AND g2.owner_shop_id = $1) o ON true
      WHERE s.active AND (s.shop_id = $1 OR o.st IS NOT NULL)
      ORDER BY o.st NULLS LAST, s.sort, s.name`, [shopId])).rows;

  //  ★ OY BOSHIDAN BERI NIMA CHIQARILGAN (zavod qarori, 2026-09).
  //
  //  Tsex boshlig'ining ikkinchi savoli — «bu oy qancha qildik». Ilgari
  //  javob faqat zavod ko'rinishida edi va u boshliqqa ochilmaydi;
  //  o'zi esa kun bo'yi AYNAN shu ekranda turadi.
  //
  //  ★ HISOB TSEXDAN CHIQQANDA YOZILADI, bo'limdan o'tganda emas
  //  (zavod qarori). Bo'lim bo'yicha sanalsa bitta konver o'n
  //  to'qqiz marta «ishlab chiqarilgan» bo'lib qo'shilardi —
  //  javob esa bitta: tsexdan nechta mahsulot CHIQDI.
  //
  //  Ikki yo'l bilan chiqadi va ikkalasi ham sanaladi:
  //
  //    1. boshqa TSEXGA o'tkazildi   — `unit_moves`, bo'limi begona
  //       tsexga tushgan qator;
  //    2. T/M OMBORGA topshirildi    — qadoqlash tsexining yagona
  //       chiqishi, va u `unit_moves` ga YOZILMAYDI (mudir qabul
  //       qilganda `fg_on` qo'yiladi, konver esa o'z bo'limida
  //       turaveradi). Faqat birinchisi sanalsa oxirgi tsexda raqam
  //       HAR DOIM nol bo'lib turardi.
  //
  //  Tsex — bo'limning tsexi, javobgar tsex emas: ish mahsulot
  //  JISMONAN turgan joyda bajariladi.
  const oy = (await db.query(
    `WITH chiqdi AS (
       SELECT u.product_id, SUM(mv.qty)::int AS qty
         FROM unit_moves mv
         JOIN sections f ON f.id = mv.from_section_id
         JOIN sections t ON t.id = mv.section_id
         JOIN production_units u ON u.id = mv.unit_id
        WHERE f.shop_id = $1 AND t.shop_id <> $1
          AND mv.moved_on >= date_trunc('month', CURRENT_DATE)::date
          AND u.status <> 'cancelled'
        GROUP BY u.product_id
       UNION ALL
       SELECT u.product_id, SUM(u.qty)::int
         FROM production_units u
         JOIN sections s ON s.id = u.current_section_id
        WHERE s.shop_id = $1
          AND u.fg_on >= date_trunc('month', CURRENT_DATE)::date
          AND u.status <> 'cancelled'
        GROUP BY u.product_id)
     SELECT p.name AS product, g.name AS product_type,
            --  O'lchov birligi GURUHDA: stul DONA, penal KOMPLEKT.
            --  Ikkalasini qo'shib bo'lmaydi, shuning uchun yig'indi
            --  ham birlik bo'yicha ajratiladi (ombor bilan bir xil).
            COALESCE(g.uom, 'dona') AS uom,
            SUM(c.qty)::int AS qty
       FROM chiqdi c
       JOIN products p        ON p.id = c.product_id
       LEFT JOIN product_groups g ON g.id = p.group_id
      GROUP BY p.name, g.name, g.uom
      ORDER BY SUM(c.qty) DESC, p.name`, [shopId])).rows;

  //  ★ BEGONA KONVER — FAQAT XOM ASHYO UCHUN (zavod qarori, 2026-10;
  //  `section_material_groups`). SP suyanchig'i Qoplash bo'limida
  //  qoplanadi, lekin konver u yerga marshrut bilan bormaydi: ro'yxatda
  //  faqat ▣ turadi, o'tkazish ham, jo'natish ham yo'q. Ishlab
  //  chiqarishdagi konver, qaysi bo'limda turgani bilan birga.
  const xom = (await db.query(
    `SELECT smg.section_id AS host_id, r.id, r.conveyor_no, r.product,
            r.product_type, r.qty, r.color, r.fabric, r.note,
            r.section, r.shop
       FROM section_material_groups smg
       JOIN sections s ON s.id = smg.section_id AND s.shop_id = $1
       JOIN v_unit_register r ON r.group_id = smg.group_id
      WHERE r.status = 'production'
      ORDER BY r.conveyor_no, r.id`, [shopId])).rows;

  const mine = rows.filter((r) => r.owner_shop_id === shopId);
  // Kiritilgan, lekin hali konveyerga chiqmagan konverlar. Ular hech bir
  // bo'limda turmaydi, shuning uchun bo'lim ustunlariga tushmaydi —
  // ekranning tepasida alohida ro'yxat bo'lib turadi.
  const fresh = mine.filter((r) => !r.section_id);
  res.json({
    shops,
    shop: shops.find((s) => s.id === shopId),
    oy,
    unstarted: fresh,
    sections: sections.map((sc) => ({
      ...sc, units: mine.filter((u) => u.section_id === sc.id),
      xom_units: xom.filter((u) => u.host_id === sc.id) })),
    // Qabul qilishni kutayotganlar: boshqa tsexda turibdi, keyingi qadami menda
    inbox: rows.filter((r) => r.owner_shop_id !== shopId && r.section_id),
  });
}));

// ═══════════════════════════════════════════════ BUGUNGI HARAKATLAR — NAZORAT
//
//  Admin xodimlar kiritgan ma'lumotni shu yerdan ko'radi. Jurnalni 500
//  qator bo'ylab ko'zdan kechirish bilan nazorat qilib bo'lmaydi — u har
//  kuni takrorlanadigan ish bo'lgani uchun arzon bo'lishi shart. Bu yerda
//  kun xronologik lenta bo'lib turadi: kim, qachon, qaysi konverni,
//  qayerdan qayerga.
function feedQuery(q, scope, limit) {
  // Ikki manba bitta lentada: bo'lim almashuvi (unit_moves) va keyingi
  // tsexga jo'natish belgisi (production_units.handover_*). Jo'natish
  // harakat emas — mahsulot joyidan qimirlamaydi — lekin nazorat uchun u
  // ham kun voqeasi: kim, qachon, qaysi konverni topshirishga qo'ydi.
  return {
    text: `SELECT * FROM (
      SELECT m.moved_on, m.moved_at, m.qty_defect, m.defect_reason, m.note,
             u.conveyor_no, u.order_no, u.qty, u.is_opening,
             p.name AS product,
             sc.name AS section, sh.id AS shop_id, sh.name AS shop,
             w.id AS worker_id, COALESCE(w.name, '—') AS worker,
             pr.name AS from_section, psh.name AS from_shop, psh.id AS from_shop_id,
             'move' AS kind
        FROM unit_moves m
        JOIN production_units u ON u.id = m.unit_id
        JOIN products p         ON p.id = u.product_id
        JOIN sections sc        ON sc.id = m.section_id
        JOIN shops sh           ON sh.id = sc.shop_id
        LEFT JOIN workers w     ON w.id = m.worker_id
        -- Oldingi harakat: "qayerdan" shundan chiqadi. Bo'lmasa — konver
        -- endi kiritilgan (boshlang'ich qoldiq yoki yangi konver).
        LEFT JOIN LATERAL (
          SELECT m2.section_id FROM unit_moves m2
           WHERE m2.unit_id = m.unit_id AND m2.id < m.id
           ORDER BY m2.id DESC LIMIT 1) pm ON true
        LEFT JOIN sections pr  ON pr.id = pm.section_id
        LEFT JOIN shops    psh ON psh.id = pr.shop_id
       WHERE m.moved_on BETWEEN $1::date AND $2::date

      UNION ALL

      SELECT u.handover_on, u.handover_at, 0, NULL, NULL,
             u.conveyor_no, u.order_no, u.qty, false,
             p.name,
             sc.name, sh.id, sh.name,
             w.id, COALESCE(w.name, '—'),
             NULL, NULL, NULL::int,
             'handover'
        FROM production_units u
        JOIN products p      ON p.id = u.product_id
        JOIN sections sc     ON sc.id = u.current_section_id
        JOIN shops sh        ON sh.id = u.handover_shop_id
        LEFT JOIN workers w  ON w.id = u.handover_by
       WHERE u.handover_on BETWEEN $1::date AND $2::date
    ) f
     WHERE ($3::int[] IS NULL OR f.shop_id = ANY($3))
       AND ($4::int   IS NULL OR f.shop_id = $4)
       AND ($5::int   IS NULL OR f.worker_id = $5)
       AND ($6::text  IS NULL OR f.conveyor_no ILIKE '%' || $6 || '%')
     ORDER BY f.moved_at DESC
     LIMIT ${limit}`,
    params: [q.from || today(), q.to || q.from || today(), scope,
             q.shop_id || null, q.worker_id || null, q.conveyor_no || null],
  };
}

router.get('/feed', need('production.view'), wrap(async (req, res) => {
  const scope = scopeOf(req);
  const { text, params } = feedQuery(req.query, scope, 500);
  const [moves, shops, workers] = await Promise.all([
    db.query(text, params),
    db.query(`SELECT id, name FROM shops
               WHERE ($1::int[] IS NULL OR id = ANY($1)) ORDER BY sort, name`, [scope]),
    // Filtr ro'yxati: oxirgi oyda haqiqatan yozuv kiritganlar. Butun xodimlar
    // ro'yxati emas — 90% i hech qachon jurnalga tegmaydi.
    db.query(
      `SELECT DISTINCT w.id, w.name
         FROM unit_moves m
         JOIN workers w   ON w.id = m.worker_id
         JOIN sections sc ON sc.id = m.section_id
        WHERE m.moved_on >= CURRENT_DATE - 30
          AND ($1::int[] IS NULL OR sc.shop_id = ANY($1))
        ORDER BY w.name`, [scope]),
  ]);
  res.json({ moves: moves.rows, shops: shops.rows, workers: workers.rows });
}));

const KIND_UZ = { move: "o'tkazish", handover: "keyingi tsexga jo'natdi" };

const FEED_COLUMNS = [
  ['Sana',            (r) => csvDate(r.moved_on)],
  ['Vaqt',            (r) => new Date(r.moved_at).toLocaleTimeString('ru-RU')],
  ['Xodim',           (r) => r.worker],
  ['Konveyer raqami', (r) => r.conveyor_no],
  ['Zakaz raqami',    (r) => r.order_no],
  ['Maxsulot',        (r) => r.product],
  ['Soni',            (r) => r.qty],
  ['Amal',            (r) => KIND_UZ[r.kind] || r.kind],
  ['Qayerdan',        (r) => r.kind === 'handover' ? ''
                       : r.from_section || (r.is_opening ? "boshlang'ich qoldiq" : 'yangi konver')],
  ['Qayerga',         (r) => r.section],
  ['Tsex',            (r) => r.shop],
  ['Tsexdan tsexga',  (r) => (r.from_shop_id && r.from_shop_id !== r.shop_id ? 'ha' : '')],
  ['Brak',            (r) => r.qty_defect || ''],
  ['Brak sababi',     (r) => r.defect_reason],
  ['Izoh',            (r) => r.note],
];

router.get('/feed/export', need('production.view'), wrap(async (req, res) => {
  const { text, params } = feedQuery(req.query, scopeOf(req), 20000);
  const { rows } = await db.query(text, params);
  const head = FEED_COLUMNS.map(([name]) => csvCell(name)).join(';');
  const body = rows.map((r) => FEED_COLUMNS.map(([, get]) => csvCell(get(r))).join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="harakatlar-${req.query.from || today()}.csv"`);
  res.send('﻿' + [head, ...body].join('\r\n') + '\r\n');
}));

/* ============================================================================
 *  ★ «TOPSHIRISHGA 1 KUN QOLDI» — TSEX BOSHLIG'IGA (zavod qarori, 2026-09)
 *
 *  Muddat jurnalda va bo'limlar ekranida turadi, lekin boshliq uni
 *  KUN OXIRIDA emas, kun boshida ko'rardi: kechikkani faqat ertasiga
 *  bilinardi va o'shanda tuzatishga kech bo'lardi. Endi kun tugashiga
 *  yaqin xabar keladi va boshliq ertangi kunni shunga qarab tuzadi.
 *
 *  ★ SANA BITTA MANBADAN: `v_unit_register` — fakt → boshliq qo'ygan
 *  reja → marshrut (izoh: sql/register.sql). Xabar o'z hisobini
 *  yozmaydi, aks holda ekrandagi kun bilan Telegramdagi kun
 *  ajralib ketardi.
 *
 *  ★ «ERTAGA» — ERTANGI ISH KUNI. Zavod yakshanba ishlamaydi va sana
 *  hech qachon yakshanbaga tushmaydi (izoh: CLAUDE.md), ya'ni shanba
 *  kuni yuborilgan xabar DUSHANBA topshiriladiganlar haqida bo'lishi
 *  kerak. Hisob `ish_kuni()` da, bitta joyda — bu yerda nusxasi yo'q.
 *
 *  ★ QAYERGA TOPSHIRILISHI MARSHRUTDAN: oldinda tsex tursa uning
 *  nomi, qolmagan bo'lsa T/M ombor. Sana ham SHU juftlikdan olinadi —
 *  keyingi tsex bor bo'lsa `next_shop_on`, yo'q bo'lsa `fg_on`. Aks
 *  holda xabar «T/M omborga» deb yozib, aslida lak tsexiga
 *  topshiriladigan konverni ko'rsatardi.
 *
 *  Kimga borishi jo'natish xabari bilan AYNAN bir xil: konverning
 *  EGASI bo'lgan tsex (`owner_shop_id`) va faqat doirasi bor xodim.
 * ========================================================================== */
async function muddatYubor(client) {
  const c = client || db;
  const { rows } = await c.query(
    `SELECT r.owner_shop_id AS shop_id, r.conveyor_no, r.product,
            r.product_type, r.qty,
            COALESCE(r.next_shop, 'T/M ombor') AS qayerga
       FROM v_unit_register r
      WHERE r.status = 'production'
        AND r.section_id IS NOT NULL
        AND r.owner_shop_id IS NOT NULL
        AND (CASE WHEN r.next_shop IS NULL THEN r.fg_on ELSE r.next_shop_on END)
            = ish_kuni(CURRENT_DATE, 1)
      --  Tartib RAQAM bo'yicha, qog'oz daftardagidek: tsex ekranidagi
      --  ro'yxat bilan bir xil (izoh: CLAUDE.md).
      ORDER BY r.owner_shop_id, r.conveyor_no`);
  if (!rows.length) return 0;

  const tsexga = new Map();
  for (const r of rows) {
    if (!tsexga.has(r.shop_id)) tsexga.set(r.shop_id, []);
    tsexga.get(r.shop_id).push(
      `${r.conveyor_no} · ${r.product}`
      + (r.product_type ? ` (${r.product_type})` : '')
      + ` · ${r.qty} ta → ${r.qayerga}`);
  }
  let n = 0;
  for (const [shopId, qatorlar] of tsexga)
    n += await notify.queueShop({
      shop_id: shopId, perms: ['production.entry', 'production.view'],
      module: 'production', kind: 'unit_due',
      title: `Ertaga topshiriladi: ${qatorlar.length} ta konver`,
      body: qatorlar.join('\n'),
    }, c);
  return n;
}

module.exports = router;
module.exports.muddatYubor = muddatYubor;
// Excel'dan yuklash shu funksiyani chaqiradi (modules/import.js) — qo'lda
// kiritilgan qator bilan yuklangan qator bir xil yo'ldan o'tsin.
module.exports.createOne = createOne;
// Boshlang'ich qoldiqni fayldan yuklashda T/M omborga tushgan konver
// uchun kerak (modules/import.js). Qoldiq ± bilan emas, har safar
// konverlardan qayta sanaladi — shu sabab bitta funksiya.
module.exports.refreshStock = refreshStock;
// Savdo buyurtmaga konverning bir qismini biriktirganda ishlatadi
// (modules/sales.js): bo'lish qoidasi bitta joyda tursin.
module.exports.clonePart = clonePart;
//  Bo'laklar uchrashganda qator birlashadi — ombor ko'chirishini bekor
//  qilish ham shu yo'ldan o'tadi (`modules/warehouse.js`): ikki nusxa
//  yozilsa biri ertaga ikkinchisidan orqada qolardi va ko'chirilgan
//  bo'lak qaytganda jurnalda ikkita qator bo'lib turardi.
module.exports.birlashtir = birlashtir;
//  Tsex doirasi ombor sahifasida ham kerak: stul kiritadigan xodimga
//  T/M omborda faqat stullar ko'rinadi (izoh: modules/warehouse.js).
//  Konverdagi zakaz raqami va mijoz bronlardan qaytadan yoziladi.
//
//  Bitta bron bo'lsa ikkalasi ham to'ladi — jurnalda tsex boshlig'i
//  «bu Alisherniki» deb ko'radi va navbatni shunga qarab tuzadi. Bir
//  nechta bo'lsa bo'sh qoladi: bittasini tanlab yozish qolganini
//  yashirardi, ro'yxatning o'zi esa qatorni ochganda chiqadi.
//
//  ★ CHIQIB KETGAN KONVERGA TEGILMAYDI (zavod qarori, 2026-10). Unda
//  mijoz va zakaz raqami bron EMAS, HUJJAT: `/ship` ularni yozadi va
//  qarz shundan hisoblanadi. Eskidan osilib qolgan bronni qaytarish
//  (`/unassign`) ilgari shu yerdan o'tib, egasini qayta yozardi:
//  qolgan bron boshqa buyurtmaniki bo'lsa konver O'SHANIKI bo'lib
//  qolardi, bron qolmasa — egasiz. C26-208 va K26-107 aynan shunday
//  yuk xatidan tushib ketdi.
async function stampUnit(client, unitId) {
  await client.query(
    `UPDATE production_units u SET
       order_no    = b.order_no,
       customer_id = b.customer_id
     FROM (SELECT CASE WHEN COUNT(DISTINCT v.order_id) = 1
                       THEN MIN(v.order_no) END AS order_no,
                  CASE WHEN COUNT(DISTINCT v.order_id) = 1
                       THEN MIN(v.customer_id) END AS customer_id
             FROM v_unit_bron v WHERE v.unit_id = $1) b
     WHERE u.id = $1 AND u.status NOT IN ('shipped', 'cancelled')`, [unitId]);
}

module.exports.scopeOf = scopeOf;
//  Xom ashyo tasdig'ini kutayotgani — menyudagi navbat ham shundan
module.exports.MAT_KUTADI = MAT_KUTADI;
//  Konver so'rovi savdodan ham yoziladi (modules/sales.js): buyurtmaga
//  mahsulot topilmasa menejer ishlab chiqarishga so'rov yuboradi.
//  Qoida bitta joyda tursin — raqam, rang va muddat tekshiruvi bilan.
module.exports.requestOne = requestOne;
//  Konverdagi mijoz va zakaz raqami bronlardan qaytadan yoziladi.
//  Savdo ham, tasdiqlash ham shu yerdan chaqiradi.
module.exports.stampUnit = stampUnit;
//  Sonini to'g'rilash OMBOR sahifasidan ham chaqiriladi (sanoq):
//  qoida bitta joyda tursin — bron tekshiruvi, jamlanma yozuv va
//  T/M ombor qoldig'i bilan.
module.exports.sonniTogrila = sonniTogrila;
