// ============================================================================
//  BOSHQARUV MODULI — xodimlar va rollar
//  Huquq: admin.users
// ============================================================================
const express = require('express');
const { db, wrap, audit } = require('../db');
const { need } = require('../auth');
const pin = require('../pin');

const router = express.Router();

//  PIN qayerga yoziladi: maxfiy kalit bor bo'lsa IZGA, yo'q bo'lsa
//  eskicha ochiq ustunga (izoh: `erp/pin.js`). Ikkalasi bir vaqtda
//  to'lmaydi — aks holda ko'chirish qaysi biri haqiqiy ekanini
//  bilmasdi. Qaytadi: [pin, pin_hash].
const pinCols = (kod) => (kod && pin.ready) ? [null, pin.hash(kod)] : [kod, null];

//  ★ TSEX BO'LIMDAN CHIQADI, ikkalasi alohida so'ralmaydi. Bo'lim
//  tanlangan bo'lsa tsexi ham o'sha bo'limniki: ikki katak alohida
//  to'ldirilsa bir kun ular qarama-qarshi bo'lib qolardi — odam
//  «Korpus tsexi» da turib, bo'limi stulnikida bo'lardi va ishbay
//  oylik qaysi biriga yozilishi noaniq qolardi (izoh: sql/production.sql).
async function shtat(client, body) {
  const secId = body.section_id ? Number(body.section_id) : null;
  let shopId  = body.shop_id    ? Number(body.shop_id)    : null;
  //  ★ TSEX BO'LIMSIZ HAM QO'YILADI. Tsex boshlig'ining bo'limi
  //  YO'Q — u butun tsexga mas'ul; ilgari tsexni faqat bo'lim orqali
  //  tanlash mumkin edi va boshliqning tsexi bo'sh qolib ketardi.
  if (shopId) {
    const r = await client.query(`SELECT 1 FROM shops WHERE id = $1`, [shopId]);
    if (!r.rows.length) { const e = new Error('Bunday tsex yo\'q'); e.status = 400; throw e; }
  }
  //  Bo'lim tanlangan bo'lsa tsex O'SHANIKI: ikkalasi alohida
  //  to'ldirilsa bir kun qarama-qarshi bo'lib qolardi — odam «Korpus
  //  tsexi» da turib, bo'limi stulnikida bo'lardi.
  if (secId) {
    const r = await client.query(`SELECT shop_id FROM sections WHERE id = $1`, [secId]);
    if (!r.rows.length) { const e = new Error('Bunday bo\'lim yo\'q'); e.status = 400; throw e; }
    shopId = r.rows[0].shop_id;
  }
  const t = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
  return { shop_id: shopId, section_id: secId,
           staff_group: t(body.staff_group), dept: t(body.dept),
           position: t(body.position), hired_at: t(body.hired_at) };
}

router.get('/workers', need('admin.users'), wrap(async (_req, res) => {
  const { rows } = await db.query(
    //  ★ PIN QAYTARILMAYDI. Bazada uning izi turadi va izdan raqamni
    //  tiklab bo'lmaydi (izoh: `erp/pin.js`) — shuning uchun ro'yxatda
    //  faqat «qo'yilganmi yoki yo'q» ko'rinadi. Unutilgan PIN topilmaydi,
    //  YANGISI qo'yiladi.
    `SELECT w.id, w.name, w.phone, w.tg_id, w.active, w.can_hold_cash,
            w.sales_head_id, w.sees_cash, w.can_add_supplier, w.kpi_bonus_tushum,
            w.task_watch, w.ai_access, w.ai_limit, w.sees_cost, w.mat_approver, w.payroll_accrue,
            w.can_mat_request,
            w.can_release, w.can_release_own, w.can_request_unit, w.can_add_customer,
            w.supply_reports, w.daily_digest,
            w.mat_scope,
            --  Inkassator: pulni hamma mijozdan u yig'adi
            --  (izoh: sql/cash.sql).
            w.cash_all_customers,
            --  Qo'lidagi pulni harajatga yozadimi (izoh: sql/cash.sql).
            w.can_spend_cash,
            --  Ombor bo'limi shu xodimga ochiladimi (izoh: sql/warehouse.sql).
            w.sees_warehouse,
            --  ★ SHTAT JOYI: guruh, tsex, bo'lim va lavozim
            --  (izoh: sql/production.sql). Ishbay oylik shundan
            --  hisoblanadi, shuning uchun dasturga KIRMAYDIGAN xodim
            --  ham shu ro'yxatda turadi.
            w.staff_group, w.shop_id, w.section_id, w.dept, w.position,
            wsh.name AS shop, wsc.name AS section,
            (w.pin IS NOT NULL OR w.pin_hash IS NOT NULL) AS has_pin,
            --  Qo'lidagi pulni qaysi harajat guruhlariga sarflay oladi.
            --  BO'SH = hammasi (izoh: sql/cash.sql).
            COALESCE((SELECT array_agg(g.group_code ORDER BY g.group_code)
                        FROM worker_expense_groups g
                       WHERE g.worker_id = w.id), '{}') AS cash_groups,
            --  ★ QAYSI TELEGRAM XABARI KELMAYDI (izoh: sql/core.sql).
            --  Ro'yxat «o'chirilganlar» niki: qator yo'q = HAMMASI
            --  keladi, ya'ni ertaga yangi xabar turi qo'shilsa u o'zi
            --  keladi va unutilgan xodim xabarsiz qolmaydi.
            --  Qo'shimcha tsexlar (izoh: sql/production.sql)
            COALESCE((SELECT array_agg(e.shop_id ORDER BY e.shop_id)
                        FROM worker_extra_shops e
                       WHERE e.worker_id = w.id), '{}') AS extra_shops,
            COALESCE((SELECT array_agg(o.kind ORDER BY o.kind)
                        FROM worker_notify_off o
                       WHERE o.worker_id = w.id), '{}') AS notify_off,
            COALESCE(json_agg(json_build_object(
              'code', wr.role_code, 'name', r.name, 'surface', r.surface,
              'scope_shop_id', wr.scope_shop_id, 'scope_shop', sh.name,
              'scope_channel', wr.scope_channel, 'scope_channel_name', ch.name,
              --  ★ Qaysi narx bilan ishlaydi: ulgurji yoki chakana
              --  (izoh: sql/sales.sql). Ismi kodga yozilmaydi.
              'price_kind', wr.price_kind,
              -- Vitrina sotuvchisi qaysi nuqtada ishlaydi (sql/warehouse.sql)
              'scope_warehouse_id', wr.scope_warehouse_id, 'scope_warehouse', wh.name
            ) ORDER BY r.sort) FILTER (WHERE wr.role_code IS NOT NULL), '[]') AS roles
       FROM workers w
       LEFT JOIN shops    wsh ON wsh.id = w.shop_id
       LEFT JOIN sections wsc ON wsc.id = w.section_id
       LEFT JOIN worker_roles wr ON wr.worker_id = w.id
       LEFT JOIN roles r         ON r.code = wr.role_code
       LEFT JOIN shops sh        ON sh.id = wr.scope_shop_id
       LEFT JOIN customer_channels ch ON ch.code = wr.scope_channel
       LEFT JOIN warehouses wh   ON wh.id = wr.scope_warehouse_id
      GROUP BY w.id, wsh.name, wsc.name ORDER BY w.active DESC, w.name`);
  res.json(rows);
}));

router.get('/roles', need('admin.users'), wrap(async (_req, res) => {
  const [roles, shops, channels, houses, eg, secs, sgroups] = await Promise.all([
    db.query(`SELECT r.code, r.name, r.surface,
                     COUNT(rp.permission_code) AS permission_count
                FROM roles r LEFT JOIN role_permissions rp ON rp.role_code = r.code
               GROUP BY r.code, r.name, r.surface, r.sort ORDER BY r.sort`),
    db.query(`SELECT id, name FROM shops ORDER BY sort`),
    // Savdo yo'nalishlari: xodimga biriktiriladi (izoh: sql/units.sql)
    db.query(`SELECT code, name FROM customer_channels ORDER BY sort, name`),
    // Vitrinalar: savdo xodimiga nuqtasi biriktiriladi. T/M ombor
    // ro'yxatda yo'q — u hammaga ochiq va tanlanadigan narsa emas.
    db.query(`SELECT id, name FROM warehouses
               WHERE kind = 'fg' AND is_active AND code <> 'TM'
               ORDER BY sort, name`),
    // Harajat guruhlari: qo'liga pul beriladigan xodim nimaga
    // sarflay olishi shu ro'yxatdan belgilanadi.
    db.query(`SELECT code, name FROM expense_groups ORDER BY sort, name`),
    //  Bo'limlar: xodimning SHTAT joyi (izoh: sql/production.sql).
    //  Rol doirasi bilan adashtirmaslik kerak — u tsex bo'yicha
    //  qo'yiladi va bo'limga tushmaydi.
    db.query(`SELECT sc.id, sc.name, sc.shop_id, sh.name AS shop
                FROM sections sc JOIN shops sh ON sh.id = sc.shop_id
               WHERE sc.active ORDER BY sh.sort, sc.sort`),
    //  ★ GURUH RO'YXATI IKKI MANBADAN. Shtatda ishlatilgani ham,
    //  OYLIK MODDASI kutayotgani ham (`expense_items.staff_group`):
    //  yangi modda qo'shilganda uning guruhi hali hech kimda yo'q va
    //  ro'yxatda ham turmasdi — odam uni qo'lda terardi, «ITR» va
    //  «itr » ikkita guruh bo'lib qolardi va modda ikkalasining
    //  birini ham topmasdi. Endi u modda qo'shilgan zahoti tanlanadi.
    db.query(`SELECT DISTINCT g FROM (
                SELECT staff_group AS g FROM workers
                 WHERE staff_group IS NOT NULL AND btrim(staff_group) <> ''
                UNION
                SELECT staff_group FROM expense_items
                 WHERE active AND staff_group IS NOT NULL
                   AND btrim(staff_group) <> '') t
               ORDER BY g`),
  ]);
  res.json({ roles: roles.rows, shops: shops.rows, channels: channels.rows,
             warehouses: houses.rows, expense_groups: eg.rows,
             sections: secs.rows,
             staff_groups: sgroups.rows.map(r => r.g),
             //  ★ XABAR TURLARI RO'YXATI KODDAN KELADI
             //  (`erp/notify.js`, TURLAR): sahifada ikkinchi nusxa
             //  yozilsa ertaga qo'shilgan xabar turi kartochkada
             //  ko'rinmay qolardi — menyudagi `PAGES` bilan bir xil
             //  qoida va bir xil sabab.
             notify_kinds: require('../notify').TURLAR });
}));

// Telegram ID — RAQAM, @nom emas (bazada bigint). Bot ichida /myid
// yozilganda aynan shu raqam chiqadi. Xodim @nomini yozsa baza
// "invalid input syntax for type bigint" deb javob berardi — bu xabar
// hech kimga hech narsa tushuntirmaydi, shuning uchun tekshiruv shu yerda.
//
// Maydon ixtiyoriy: u faqat Telegram ilovasi orqali kirish uchun kerak,
// saytga PIN bilan kiriladi.
function tgId(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (!/^\d{1,19}$/.test(s)) {
    const e = new Error(
      "Telegram ID raqam bo'lishi kerak (masalan 123456789), @nom emas. " +
      "Bilmasangiz bo'sh qoldiring — saytga PIN bilan kiriladi.");
    e.status = 400;
    throw e;
  }
  return s;
}

//  Qaysi harajat guruhlariga sarflay oladi. Yuborilmasa TEGILMAYDI:
//  kartochka boshqa maydon uchun saqlansa cheklov o'chib qolmasin.
//  Bo'sh ro'yxat esa ataylab: «hamma guruh» degani (izoh: sql/cash.sql).
//  ★ TELEGRAM XABARLARI — KARTOCHKA TO'LIQ RO'YXAT YUBORADI, AYIRMANI
//  SERVER CHIQARADI (izoh: sql/core.sql). «Qo'sh» va «olib tashla»
//  degan ikkita yo'l yozilsa ekrandagi belgi bilan bazadagi ro'yxat
//  bir kun ajralib ketardi — material ta'minotchilari kartochkasi
//  bilan bir xil idiom.
//
//  Ekranda YOQILGANLAR belgilanadi (odam «qaysi xabar keladi» deb
//  o'ylaydi), bazada esa O'CHIRILGANLAR yotadi: qator yo'q = hammasi.
//  Aylantirish SHU YERDA, bitta joyda.
//
//  Notanish kod JIMGINA tashlanadi: ro'yxat kodda turadi va ertaga
//  bir turi olib tashlansa eski kartochka uni yuborishi mumkin.
async function saveNotify(client, workerId, yoqilgan) {
  if (!Array.isArray(yoqilgan)) return;
  const bor = new Set(yoqilgan.map(String));
  await client.query(`DELETE FROM worker_notify_off WHERE worker_id = $1`,
                     [workerId]);
  for (const kod of require('../notify').KODLAR) {
    if (bor.has(kod)) continue;
    await client.query(
      `INSERT INTO worker_notify_off (worker_id, kind) VALUES ($1,$2)
       ON CONFLICT DO NOTHING`, [workerId, kod]);
  }
}

//  Qo'shimcha tsexlar: to'liq ro'yxat keladi, bo'sh — «yo'q» degani.
//  Maydon yuborilmasa tegilmaydi.
async function saveExtraShops(client, workerId, ids) {
  if (!Array.isArray(ids)) return;
  await client.query(`DELETE FROM worker_extra_shops WHERE worker_id = $1`, [workerId]);
  for (const sid of ids.map(Number).filter(Boolean))
    await client.query(
      `INSERT INTO worker_extra_shops (worker_id, shop_id)
       SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM shops WHERE id = $2)
       ON CONFLICT DO NOTHING`, [workerId, sid]);
}

async function saveCashGroups(client, workerId, codes) {
  if (!Array.isArray(codes)) return;
  await client.query(`DELETE FROM worker_expense_groups WHERE worker_id = $1`,
                     [workerId]);
  for (const c of codes) {
    await client.query(
      `INSERT INTO worker_expense_groups (worker_id, group_code)
       SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM expense_groups WHERE code = $2)
       ON CONFLICT DO NOTHING`, [workerId, c]);
  }
}

router.post('/workers', need('admin.users'), wrap(async (req, res) => {
  const { name, phone, tg_id, can_hold_cash, cash_all_customers,
          can_spend_cash, sees_warehouse, can_release,
          can_request_unit, can_add_customer, supply_reports, daily_digest,
          mat_scope, sales_head_id, sees_cash, can_add_supplier,
          roles = [] } = req.body;
  if (!name || !String(name).trim())
    return res.status(400).json({ error: 'Ism majburiy' });
  const kod = req.body.pin ? String(req.body.pin) : null;
  if (kod && !/^\d{4,6}$/.test(kod))
    return res.status(400).json({ error: 'PIN 4-6 raqamdan iborat bo\'lishi kerak' });
  const tg = tgId(tg_id);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const st = await shtat(client, req.body);
    const w = (await client.query(
      `INSERT INTO workers (name, phone, pin, pin_hash, tg_id, can_hold_cash,
                            cash_all_customers, can_spend_cash, sees_warehouse,
                            can_release, can_request_unit, can_add_customer,
                            supply_reports, daily_digest, mat_scope,
                            staff_group, shop_id, section_id, dept, position, hired_at,
                            sales_head_id, sees_cash, can_add_supplier)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
               $22,$23,$24)
       RETURNING id`,
      [name.trim(), phone || null, ...pinCols(kod), tg,
       can_hold_cash === true, cash_all_customers === true,
       //  Standarti — YOZADI: qo'lida pul turgan odam uni hisobdan
       //  chiqara olsin (izoh: sql/cash.sql).
       can_spend_cash !== false,
       //  Standarti — KO'RADI: hech kimning ekrani o'zidan-o'zi
       //  o'zgarmaydi (izoh: sql/warehouse.sql).
       sees_warehouse !== false,
       //  Standarti — BERMAYDI: «bitta odam ruxsat beradi» degan qoida
       //  yangi xodimda ham o'zi buzilmasin (izoh: sql/sales.sql).
       can_release === true,
       //  Standarti — YOZADI: belgi olib tashlansa so'rov yozadigan
       //  odam qolmay, ish birinchi kundanoq to'xtardi (izoh:
       //  sql/units.sql).
       can_request_unit !== false,
       //  Standarti — QO'SHMAYDI: mijoz bazasi savdoning o'qi va uni
       //  kim to'ldirishini zavod o'zi hal qiladi (izoh: sql/units.sql).
       can_add_customer === true,
       //  Standarti — OLMAYDI: xabar qilinadigan ish emas, kuzatuv va
       //  uni kim o'qishini zavod o'zi hal qiladi (izoh:
       //  sql/materials.sql).
       supply_reports === true,
       //  Standarti — OLMAYDI: xulosada butun zavodning puli turadi
       //  (izoh: sql/materials.sql).
       daily_digest === true,
       //  Ombor doirasi: standarti NULL — tsexi bo'yicha, ya'ni
       //  hech kimning ekrani o'zidan-o'zi o'zgarmaydi (izoh:
       //  sql/materials.sql).
       ['all', 'factory'].includes(mat_scope) ? mat_scope : null,
       st.staff_group, st.shop_id, st.section_id, st.dept, st.position,
       st.hired_at,
       //  ★ KIMNING QO'L OSTIDA (izoh: sql/sales-kpi.sql): savdo
       //  bo'lim boshlig'ining KPI si qo'l ostidagilarning
       //  yig'indisidan chiqadi. Standarti — BO'SH: hech kim
       //  o'zidan-o'zi kimningdir qo'l ostiga tushmasin.
       Number(sales_head_id) || null,
       //  Standarti — KO'RADI va QO'SHADI: hech kimning ekrani
       //  o'zidan-o'zi o'zgarmaydi (izoh: sql/cash.sql,
       //  sql/purchasing.sql).
       sees_cash !== false,
       can_add_supplier !== false])).rows[0];
    for (const r of roles) {
      await client.query(
        `INSERT INTO worker_roles (worker_id, role_code, scope_shop_id, scope_channel,
                                   scope_warehouse_id, scope_own, price_kind)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [w.id, r.code, r.scope_shop_id || null, r.scope_channel || null,
         r.scope_warehouse_id || null, r.scope_own === true,
         r.price_kind === 'retail' ? 'retail' : null]);
    }
    await saveCashGroups(client, w.id, req.body.cash_groups);
    await saveExtraShops(client, w.id, req.body.extra_shops);
    await saveNotify(client, w.id, req.body.notify_on);
    await audit(req, { module: 'admin', action: 'create', entity: 'worker',
                       entity_id: w.id, payload: { name, roles } }, client);
    await client.query('COMMIT');
    res.json({ id: w.id });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') return res.status(409).json({ error: 'Bu PIN yoki Telegram ID band' });
    throw e;
  } finally {
    client.release();
  }
}));

router.patch('/workers/:id', need('admin.users'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { name, phone, tg_id, active, can_hold_cash, cash_all_customers,
          can_spend_cash, sees_warehouse, can_release,
          can_request_unit, can_add_customer, supply_reports, daily_digest,
          mat_scope, sales_head_id, sees_cash, can_add_supplier,
          kpi_bonus_tushum, task_watch, can_release_own, ai_access, ai_limit, sees_cost,
          mat_approver, payroll_accrue, can_mat_request, roles } = req.body;
  const kod = req.body.pin ? String(req.body.pin) : null;
  if (kod && !/^\d{4,6}$/.test(kod))
    return res.status(400).json({ error: 'PIN 4-6 raqamdan iborat bo\'lishi kerak' });
  if (ai_limit !== undefined && ai_limit !== null && ai_limit !== ''
      && !(Number.isInteger(Number(ai_limit)) && Number(ai_limit) >= 1 && Number(ai_limit) <= 500))
    return res.status(400).json({ error: 'AI chegarasi 1 dan 500 gacha butun son bo\'lishi kerak' });
  const tg = tgId(tg_id);

  //  ★ HALQA BO'LMAYDI. Bazadagi CHECK o'zini o'ziga biriktirishni
  //  tutadi, lekin IKKI odamlik halqani (A→B, B→A) tutmaydi: unda
  //  ikkalasining savdosi bir-biriga qo'shilib, ikkalasining ham
  //  raqami ikki barobar chiqardi. Bir qavat yetarli degan qoida
  //  (izoh: sql/sales-kpi.sql) aynan shuni talab qiladi.
  const bosh = Number(sales_head_id) || 0;
  if (bosh && bosh === id)
    return res.status(400).json({ error: "Xodim o'ziga biriktirilmaydi" });
  if (bosh) {
    const b = (await db.query(
      `SELECT sales_head_id FROM workers WHERE id = $1`, [bosh])).rows[0];
    if (b && b.sales_head_id === id)
      return res.status(400).json({
        error: "Bu xodim allaqachon shu odamning qo'l ostida — halqa bo'lib qoladi" });
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const st = await shtat(client, req.body);
    await client.query(
      `UPDATE workers SET
         name   = COALESCE($2, name),
         phone  = COALESCE($3, phone),
         --  PIN yuborilgan bo'lsa IKKALA ustun ham qayta yoziladi:
         --  yangisi izga tushadi, ochiq ustun bo'shaydi.
         pin      = CASE WHEN $8::boolean THEN $4 ELSE pin END,
         pin_hash = CASE WHEN $8::boolean THEN $9 ELSE pin_hash END,
         tg_id  = COALESCE($5, tg_id),
         active = COALESCE($6, active),
         --  Qo'liga pul beriladigan xodim (izoh: sql/cash.sql). Belgi
         --  yuborilmasa tegilmaydi: kartochka boshqa maydon uchun
         --  saqlansa belgi o'chib qolmasin.
         can_hold_cash = COALESCE($7, can_hold_cash),
         --  Inkassator belgisi ham shunday: yuborilmasa tegilmaydi.
         cash_all_customers = COALESCE($10, cash_all_customers),
         can_spend_cash = COALESCE($11, can_spend_cash),
         sees_warehouse = COALESCE($12, sees_warehouse),
         --  ★ SHTAT MAYDONLARI: yuborilgani YOZILADI, yuborilmagani
         --  tegilmaydi. Bo'sh yuborilgani «tegma» emas, «yo'q»
         --  degani — shuning uchun maydon KELGANMI degan belgi
         --  alohida uzatiladi (kartochka boshqa maydon uchun
         --  saqlansa bo'lim o'chib qolmasin).
         staff_group = CASE WHEN $13::boolean THEN $14::text ELSE staff_group END,
         shop_id     = CASE WHEN $13::boolean THEN $15::int  ELSE shop_id     END,
         section_id  = CASE WHEN $13::boolean THEN $16::int  ELSE section_id  END,
         dept        = CASE WHEN $13::boolean THEN $17::text ELSE dept        END,
         position    = CASE WHEN $13::boolean THEN $18::text ELSE position    END,
         hired_at    = CASE WHEN $13::boolean THEN $19::date ELSE hired_at    END,
         --  Mijozga chiqarishga ruxsat beradigan odam (izoh:
         --  sql/sales.sql) — yuborilmasa tegilmaydi.
         can_release = COALESCE($20, can_release),
         --  Konver so'rovini yozadigan odam (izoh: sql/units.sql) —
         --  yuborilmasa tegilmaydi.
         can_request_unit = COALESCE($21, can_request_unit),
         --  Mijoz qo'shadigan odam (izoh: sql/units.sql) —
         --  yuborilmasa tegilmaydi.
         can_add_customer = COALESCE($24, can_add_customer),
         --  Ta'minot xabarlarini oladigan odam (izoh:
         --  sql/materials.sql) — yuborilmasa tegilmaydi.
         supply_reports = COALESCE($22, supply_reports),
         --  Kunlik rahbariyat xulosasi (izoh: sql/materials.sql) —
         --  yuborilmasa tegilmaydi.
         daily_digest = COALESCE($25, daily_digest),
         --  Ombor doirasi (izoh: sql/materials.sql). Bo'sh matn —
         --  «tsexi bo'yicha», ya'ni tozalash; yuborilmasa tegilmaydi.
         mat_scope = CASE WHEN $23::text IS NULL THEN mat_scope
                          WHEN $23 = '' THEN NULL ELSE $23 END,
         --  ★ KIMNING QO'L OSTIDA (izoh: sql/sales-kpi.sql).
         --  Yuborilmasa tegilmaydi; BO'SH yuborilgani «tegma» emas,
         --  «yo'q» degani — menejer boshliqdan chiqarilishi kerak
         --  bo'lsa boshqa yo'l qolmasdi.
         sales_head_id = CASE WHEN $26::int IS NULL THEN sales_head_id
                              WHEN $26 = 0 THEN NULL ELSE $26 END,
         --  «Bank va kassa» bo'limini ko'radimi (izoh: sql/cash.sql)
         --  va ta'minotchi qo'shadimi (izoh: sql/purchasing.sql) —
         --  yuborilmasa tegilmaydi.
         sees_cash = COALESCE($27, sees_cash),
         can_add_supplier = COALESCE($28, can_add_supplier),
         --  KPI bonusi bazasi (izoh: sql/sales-kpi.sql) — yuborilmasa
         --  tegilmaydi.
         kpi_bonus_tushum = COALESCE($29, kpi_bonus_tushum),
         --  Vazifa muddati kelganda xabar oladimi (izoh: sql/tasks.sql)
         --  — yuborilmasa tegilmaydi.
         task_watch = COALESCE($30, task_watch),
         --  Faqat o'z buyurtmasini chiqarishga beradi (izoh:
         --  sql/sales.sql) — yuborilmasa tegilmaydi.
         can_release_own = COALESCE($31, can_release_own),
         --  Tahlilchi AI ga kirishi (izoh: sql/ai.sql).
         ai_access = COALESCE($32, ai_access),
         --  Tannarx (o'z tsexi) — izoh: sql/units.sql.
         sees_cost = COALESCE($33, sees_cost),
         --  Xom ashyo tasdig'i — izoh: sql/units.sql.
         mat_approver = COALESCE($34, mat_approver),
         --  Ish haqi — o'z tsexiga hisoblash (izoh: sql/units.sql).
         payroll_accrue = COALESCE($35, payroll_accrue),
         --  Talabnoma yozish — izoh: sql/units.sql.
         can_mat_request = COALESCE($36, can_mat_request),
         --  Tahlilchiga kuniga nechta savol (izoh: sql/ai.sql).
         ai_limit = COALESCE($37, ai_limit)
       WHERE id = $1`,
      [id, name || null, phone || null, pinCols(kod)[0],
       tg, typeof active === 'boolean' ? active : null,
       typeof can_hold_cash === 'boolean' ? can_hold_cash : null,
       kod !== null, pinCols(kod)[1],
       typeof cash_all_customers === 'boolean' ? cash_all_customers : null,
       typeof can_spend_cash === 'boolean' ? can_spend_cash : null,
       typeof sees_warehouse === 'boolean' ? sees_warehouse : null,
       'staff_group' in req.body || 'section_id' in req.body ||
         'position' in req.body || 'dept' in req.body || 'shop_id' in req.body,
       st.staff_group, st.shop_id, st.section_id, st.dept, st.position,
       st.hired_at,
       typeof can_release === 'boolean' ? can_release : null,
       typeof can_request_unit === 'boolean' ? can_request_unit : null,
       typeof supply_reports === 'boolean' ? supply_reports : null,
       mat_scope === undefined ? null
         : (['all', 'factory'].includes(mat_scope) ? mat_scope : ''),
       typeof can_add_customer === 'boolean' ? can_add_customer : null,
       typeof daily_digest === 'boolean' ? daily_digest : null,
       //  Bo'sh matn ham, nol ham «yo'q» degani; maydon umuman
       //  yuborilmasa NULL bo'ladi va tegilmaydi.
       sales_head_id === undefined ? null : (Number(sales_head_id) || 0),
       typeof sees_cash === 'boolean' ? sees_cash : null,
       typeof can_add_supplier === 'boolean' ? can_add_supplier : null,
       typeof kpi_bonus_tushum === 'boolean' ? kpi_bonus_tushum : null,
       typeof task_watch === 'boolean' ? task_watch : null,
       typeof can_release_own === 'boolean' ? can_release_own : null,
       typeof ai_access === 'boolean' ? ai_access : null,
       typeof sees_cost === 'boolean' ? sees_cost : null,
       typeof mat_approver === 'boolean' ? mat_approver : null,
       typeof payroll_accrue === 'boolean' ? payroll_accrue : null,
       typeof can_mat_request === 'boolean' ? can_mat_request : null,
       ai_limit === undefined || ai_limit === null || ai_limit === '' ? null : Number(ai_limit)]);
    if (Array.isArray(roles)) {
      await client.query(`DELETE FROM worker_roles WHERE worker_id = $1`, [id]);
      for (const r of roles) {
        await client.query(
          `INSERT INTO worker_roles (worker_id, role_code, scope_shop_id, scope_channel,
                                   scope_warehouse_id, scope_own, price_kind)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, r.code, r.scope_shop_id || null, r.scope_channel || null,
           r.scope_warehouse_id || null, r.scope_own === true,
           r.price_kind === 'retail' ? 'retail' : null]);
      }
    }
    await saveCashGroups(client, id, req.body.cash_groups);
    await saveExtraShops(client, id, req.body.extra_shops);
    await saveNotify(client, id, req.body.notify_on);
    // Rol yoki holat o'zgarsa sessiyalar bekor qilinadi — huquq darhol kuchga kiradi
    if (Array.isArray(roles) || Array.isArray(req.body.extra_shops) || active === false)
      await client.query(`DELETE FROM sessions WHERE worker_id = $1`, [id]);
    await audit(req, { module: 'admin', action: 'update', entity: 'worker',
                       entity_id: id, payload: req.body }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') return res.status(409).json({ error: 'Bu PIN yoki Telegram ID band' });
    throw e;
  } finally {
    client.release();
  }
}));

router.get('/audit', need('admin.audit'), wrap(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT a.ts, w.name AS worker, a.module, a.action, a.entity, a.entity_id, a.payload
       FROM audit_log a LEFT JOIN workers w ON w.id = a.worker_id
      ORDER BY a.ts DESC LIMIT 100`);
  res.json(rows);
}));

/* ============================================================================
 *  ★ ZAVOD KALITLARI (izoh: sql/core.sql)
 *
 *  Qaror KODDA emas, BAZADA turadi va uni zavod istagan payt yoqadi
 *  (4-qoida). Hozir ikkitasi: kassa va ombor qoldig'i minusga
 *  tushmasin.
 *
 *  ★ O'QISH KENG, YOZISH TOR. Kalitni har sahifa o'qiydi — kassa
 *  sahifasi tugmani chizishdan oldin «yoqilganmi» deb biladi va
 *  odamga sababini ekranda aytadi. Yozish esa `admin.users` da:
 *  qoida pulga va ombor qoldig'iga tegadi.
 *
 *  Ro'yxat KODDA (`KALITLAR`): bu jadval, zavod ma'lumoti emas —
 *  ertaga uchinchi kalit qo'shilsa shu yerga bitta qator yoziladi va
 *  ekranda o'zi paydo bo'ladi. Notanish kalit qabul qilinmaydi: aks
 *  holda kartochka xato yozsa jadvalda hech kim o'qimaydigan qator
 *  yotib qolardi.
 * ========================================================================== */
const KALITLAR = [
  { kod: 'minus_cash', nom: 'Kassa qoldig\'i minusga tushmasin',
    izoh: 'Kassadan va xodimning qo\'lidan turganidan ko\'p pul '
        + 'chiqarib bo\'lmaydi. Mijoz va ta\'minotchi qarziga tegilmaydi — '
        + 'u yerda minus oldindan to\'lov degani.' },
  { kod: 'minus_material', nom: 'Ombor qoldig\'i minusga tushmasin',
    izoh: 'Omborda turganidan ko\'p material sarflab bo\'lmaydi. '
        + 'Yoqishdan OLDIN minusga tushgan qatorlarni kirim yoki '
        + 'boshlang\'ich qoldiq bilan tuzating — aks holda o\'sha '
        + 'materiallardan sarf yozib bo\'lmaydi.' },
];

//  O'qish — qoida TEGADIGAN sahifalarning huquqlari: kassa va xom
//  ashyo. Sahifa kalitni tugmani chizishdan oldin biladi va odamga
//  sababini ekranda aytadi («tugmani topolmagan odam uni qidirib
//  yurmasin» bilan bir xil qoida).
const KALIT_OQISH = ['cash.view', 'cash.manage', 'cash.entry', 'cash.bank',
                     'materials.view', 'materials.manage', 'materials.request',
                     'admin.users'];

router.get('/settings', need(...KALIT_OQISH), wrap(async (_req, res) => {
  const { rows } = await db.query(`SELECT key, val FROM app_settings`);
  const bor = new Map(rows.map((r) => [r.key, String(r.val || '').trim() !== '']));
  res.json({ rows: KALITLAR.map((k) => ({ ...k, on: bor.get(k.kod) === true })) });
}));

router.patch('/settings/:key', need('admin.users'), wrap(async (req, res) => {
  const k = KALITLAR.find((x) => x.kod === req.params.key);
  if (!k) return res.status(404).json({ error: 'Bunday kalit yo\'q' });
  const on = req.body.on === true;
  await db.query(
    `INSERT INTO app_settings (key, val, updated_at, updated_by)
     VALUES ($1,$2, NOW(), $3)
     ON CONFLICT (key) DO UPDATE
        SET val = $2, updated_at = NOW(), updated_by = $3`,
    [k.kod, on ? '1' : '', req.user.id]);
  //  Kim yoqqani audit jurnalida qoladi: qoida pulga va ombor
  //  qoldig'iga tegadi va «buni kim o'chirib qo'ydi» degan savol
  //  albatta paydo bo'ladi.
  await audit(req, { module: 'admin', action: 'setting', entity: 'app_settings',
                     payload: { key: k.kod, on } });
  res.json({ ok: true, on });
}));

// ═══════════════════════════════ XABAR TASHXISI
//
//  ★ «NEGA XABAR BORMAYAPTI» DEGAN SAVOLGA EKRANDA JAVOB (zavod
//  qarori, 2026-10). Zanjir uzun — token → `tg_id` → botga «Start» →
//  navbat — va uzilgan joyini bilish uchun yagona yo'l bazaga qo'lda
//  kirish bo'lardi: `notifications.error` ustuni hech qaysi sahifada
//  ko'rinmasdi.
//
//  Javob XODIMLAR sahifasida, chunki savol aynan o'sha yerda
//  beriladi: Telegram ID ham, xabar belgilari ham shu kartochkada
//  qo'yiladi.
//
//  To'rtta savol, to'rtta raqam — va har biri zanjirning bitta
//  bo'g'ini:
//
//    token      server sozlamasida `ERP_TG_TOKEN` bormi
//    navbatda   yuborilmay turgan xabar (token yo'q bo'lsa o'sib boradi)
//    xato       oxirgi rad javoblari — AYNAN nima deyilgani bilan
//    idsiz      belgisi bor, lekin Telegram ID yozilmagan xodimlar
//
//  Ism BAZADAN keladi (4-qoida): kodga na ism, na raqam yozilmaydi.
router.get('/notify-health', need('admin.users'), wrap(async (_req, res) => {
  const [q, x, idsiz] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE sent_at IS NULL`),
    //  Faqat xatosi borlari va faqat oxirgi beshtasi: ro'yxat emas,
    //  TASHXIS — birinchi qator odatda qolganini ham tushuntiradi.
    db.query(
      `SELECT id, title, error, created_at, sent_at
         FROM notifications WHERE error IS NOT NULL
        ORDER BY id DESC LIMIT 5`),
    //  Belgisi bor, ID si yo'q xodim — xabar unga hech qachon
    //  bormaydi va buni hech narsa aytmasdi.
    db.query(
      `SELECT name FROM workers
        WHERE active AND tg_id IS NULL
          AND (daily_digest OR supply_reports)
        ORDER BY name`),
  ]);
  //  ★ SERVERNING SOATI HAM JAVOB (zavod qarori, 2026-10). Kunlik
  //  ishlar SERVER vaqti bo'yicha yuriydi (Railway'da UTC, izoh:
  //  `erp/server.js`) — 08:00 ga qo'yilgan xulosa Toshkentda 13:00 da
  //  ketadi. «Bugun xabar bormadi» degan savol ertalab beriladi va
  //  javobi ko'pincha shu: vaqti hali kelmagan. Serverning soati esa
  //  ekranda HECH QAYERDA ko'rinmasdi.
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  res.json({
    token: String(process.env.ERP_TG_TOKEN || '').trim() !== '',
    navbatda: q.rows[0].n,
    xato: x.rows,
    idsiz: idsiz.rows.map((r) => r.name),
    vaqt: `${p2(d.getHours())}:${p2(d.getMinutes())}`,
  });
}));

module.exports = router;
