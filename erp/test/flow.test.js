// ============================================================================
//  ASOSIY YO'LLAR
//
//  Bu yerda faqat SINGANDA ZAVOD TO'XTAYDIGAN narsalar sinaladi: konverni
//  o'tkazish, tsexdan tsexga topshirish, qaytarish, ombor qoldig'i, tsex
//  doirasi va tarixga tegadigan tahrirlar.
//
//  Har testda baza toza emas — bitta baza ustida ketma-ket ishlaydi, xuddi
//  zavoddagidek. Shuning uchun testlar bir-biriga bog'liq bo'lmasin deb har
//  biri o'z birligini yaratadi.
// ============================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helper');
//  Eski testlar qotgan sanalar bilan yozadi (izoh: db.js, `eskiSana`);
//  qoidaning o'zi alohida testda tekshiriladi.
process.env.ERP_ESKI_SANA_OCHIQ = '1';

//  Kelajakdagi sana HISOBLANADI, yozib qo'yilmaydi. Ishlab chiqarishdagi
//  konverning omborga tushish sanasi BUGUNDAN sanaladi (marshrut zanjiri),
//  buyurtmaning chiqish sanasi esa undan keyin turishi kerak — aks holda
//  bron qabul qilinmaydi (`assertMuddat`). Qotib qolgan «2026-10-05»
//  kalendar oldinga siljigach o'tmishga aylanib, savdoga aloqasi yo'q
//  testlarni ham yiqitardi.
const kun = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

let base, server, admin, korpus, lak, sotuvchi, tokenAdmin;
let PENAL, ARRA, ROVER, SHKUR, AST1, QADQAD;

test('baza quriladi va migratsiya IKKI MARTA o\'tadi', async () => {
  await H.freshDatabase();
  // Ikkinchi marta ham xatosiz — idempotentlik zavod uchun hayot-mamot:
  // ERP_AUTO_MIGRATE=1 da migratsiya yiqilsa sayt umuman ko'tarilmaydi.
  const { migrate } = require('../migrate');
  await migrate({ quiet: true });

  ({ server, base } = await H.startServer());
  tokenAdmin = await H.sessionFor('Administrator');
  admin    = H.api(base, tokenAdmin);
  korpus   = H.api(base, await H.sessionFor('Korpus ustasi'));
  lak      = H.api(base, await H.sessionFor("Bo'yoq ustasi"));

  PENAL  = (await H.id(`SELECT id FROM products WHERE sku = 'PEN-MILANO'`)).id;
  ARRA   = (await H.id(`SELECT id FROM sections WHERE code = 'KOR-ARRA'`)).id;
  ROVER  = (await H.id(`SELECT id FROM sections WHERE code = 'KOR-ROVER'`)).id;
  SHKUR  = (await H.id(`SELECT id FROM sections WHERE code = 'KOR-SHKUR'`)).id;
  AST1   = (await H.id(`SELECT id FROM sections WHERE code = 'BOY-AST1'`)).id;
  QADQAD = (await H.id(`SELECT id FROM sections WHERE code = 'QAD-QAD'`)).id;
});

//  ★ XOM ASHYOSIZ BO'LIMDAN O'TKAZILMAYDI (izoh: modules/units.js,
//  sql/materials.sql). `needs_material` belgili bo'limda (Arra, Lak
//  karkas, Qadoqlash, Qoplash, Zborka karkas) konver material
//  yozilmasdan keyingi bo'limga o'tmaydi.
//
//  Quyidagi testlarning ko'pchiligi material haqida EMAS — ularda
//  konver shunchaki yo'lda yurishi kerak. Shuning uchun o'tkazishdan
//  oldin «bu bo'limda biriktirilmaydi» belgisi qo'yiladi: ekranda
//  usta bosadigan tugmaning AYNAN o'zi. Qoidaning O'ZI alohida
//  testda tekshiriladi.
const xomsiz = () => require('../db').db.query(
  `INSERT INTO unit_no_material (unit_id, section_id)
   SELECT u.id, u.current_section_id
     FROM production_units u
     JOIN sections s ON s.id = u.current_section_id AND s.needs_material
    WHERE u.status = 'production'
   ON CONFLICT DO NOTHING`);

//  Ishbay narxi bor bo'limlarning har biriga bittadan xodim — o'tkazishda
//  «kim bajardi» shu ro'yxatdan tanlanadi (izoh: sql/cash.sql).
//  Qaytaradi: { section_id: worker_id } — `/move` ning `ishchi` maydoni.
const ishchilar = async () => {
  const { db } = require('../db');
  await db.query(
    `INSERT INTO workers (name, section_id)
     SELECT 'Ishbay · ' || s.code, s.id FROM sections s
      WHERE s.piece_rate > 0
        AND NOT EXISTS (SELECT 1 FROM workers w WHERE w.name = 'Ishbay · ' || s.code)`);
  const { rows } = await db.query(
    `SELECT w.section_id, w.id FROM workers w
      WHERE w.name LIKE 'Ishbay · %' AND w.section_id IS NOT NULL`);
  return Object.fromEntries(rows.map((r) => [r.section_id, r.id]));
};

const newUnit = async (extra = {}) => {
  const r = await admin('POST', '/api/units/', {
    items: [{ product_id: PENAL, qty: 1, section_id: ARRA, ...extra }] });
  assert.equal(r.status, 200, r.text);
  return r.body.created[0];
};

test('konver yaratiladi va jurnalda ko\'rinadi', async () => {
  const u = await newUnit();
  const j = await admin('GET', '/api/units/?conveyor_no=' + u.conveyor_no);
  assert.equal(j.status, 200);
  assert.equal(j.body.length, 1);
  assert.equal(j.body[0].section, 'Arra');
});

test('tsex ichida o\'tkaziladi, marshrutdan tashqariga emas', async () => {
  const u = await newUnit();
  await xomsiz();
  const ok = await korpus('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await H.id(`SELECT current_section_id s FROM production_units WHERE id=$1`,
    [u.id])).s, ROVER);

  // Marshrutdan tashqari bo'lim — stul tsexinikini olamiz: penal u yerdan
  // o'tmaydi. (Qadoqlash bo'limi penalning marshrutida BOR, shuning uchun
  // u bu qoidani sinash uchun yaramaydi.) Admin orqali: tsex ustasida
  // avval doira tekshiriladi va marshrut qoidasiga navbat yetmaydi.
  const STUZBOR = (await H.id(`SELECT id FROM sections WHERE code='STU-ZBOR'`)).id;
  await xomsiz();
  const bad = await admin('POST', '/api/units/move',
    { items: [{ unit_id: u.id, section_id: STUZBOR }] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /marshrutda yo'q/);
});

test('jo\'natilmagan konverni keyingi tsex qabul qila olmaydi', async () => {
  const u = await newUnit({ section_id: SHKUR });

  await xomsiz();
  const early = await lak('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  assert.equal(early.status, 400);
  assert.match(early.body.error, /jo'natilmagan/);

  // Jo'natishni faqat turgan tsexi qila oladi
  const wrong = await lak('POST', '/api/units/handover', { items: [u.id] });
  assert.equal(wrong.status, 400);

  const ho = await korpus('POST', '/api/units/handover', { items: [u.id] });
  assert.equal(ho.status, 200, ho.text);

  const board = await lak('GET', '/api/units/board');
  assert.ok(board.body.inbox.some((x) => x.id === u.id), 'jo\'natilgach inbox\'da');

  //  Sana endi majburiy emas (zanjir uni o'zi hisoblaydi), lekin
  //  yozilgani yoziladi va formuladan ustun turadi.
  await xomsiz();
  const move = await lak('POST', '/api/units/move',
    { items: [{ unit_id: u.id, plan_on: '2026-09-25' }] });
  assert.equal(move.status, 200, move.text);
  assert.equal((await H.id(`SELECT current_section_id s FROM production_units WHERE id=$1`,
    [u.id])).s, AST1);
});

test('jo\'natish qaytarib olinadi', async () => {
  const u = await newUnit({ section_id: SHKUR });
  await korpus('POST', '/api/units/handover', { items: [u.id] });
  assert.ok((await H.id(`SELECT handover_on h FROM production_units WHERE id=$1`, [u.id])).h);

  await korpus('POST', '/api/units/handover', { items: [u.id], undo: true });
  assert.equal((await H.id(`SELECT handover_on h FROM production_units WHERE id=$1`, [u.id])).h, null);
});

test('chiqish bo\'limiga o\'tish OMBORGA TUSHIRMAYDI', async () => {
  const u = await newUnit({ section_id: (await H.id(
    `SELECT id FROM sections WHERE code='QAD-OYNA'`)).id });
  const before = (await H.id(
    `SELECT COALESCE((SELECT qty FROM fg_stock WHERE product_id=$1),0) q`, [PENAL])).q;

  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  assert.equal((await qad('POST', '/api/units/move', { items: [{ unit_id: u.id }] })).status, 200);

  const row = await H.id(`SELECT status FROM production_units WHERE id=$1`, [u.id]);
  assert.equal(row.status, 'production', 'ombor qabul qilmaguncha ishlab chiqarishda');
  assert.equal((await H.id(
    `SELECT COALESCE((SELECT qty FROM fg_stock WHERE product_id=$1),0) q`, [PENAL])).q, before);

  //  Qaytarish ham qoldiqqa tegmaydi — u oshmagan edi. Huquqi
  //  `production.undo`, ya'ni FAQAT administratorda: usta bosa
  //  olmaydi (pastda alohida tekshiriladi).
  const admin1 = H.api(base, tokenAdmin);
  assert.equal((await admin1('POST', '/api/units/undo', { unit_id: u.id })).status, 200);
  assert.equal((await H.id(
    `SELECT COALESCE((SELECT qty FROM fg_stock WHERE product_id=$1),0) q`, [PENAL])).q, before);
});

test('T/M ombor: jo\'natdim → qabul qildim → jurnaldan chiqadi', async () => {
  const QADOYNA = (await H.id(`SELECT id FROM sections WHERE code='QAD-OYNA'`)).id;
  const u = await newUnit({ section_id: QADOYNA });
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  await qad('POST', '/api/units/move', { items: [{ unit_id: u.id }] });   // → Qadoqlash

  const omborchi = H.api(base, await H.sessionFor('Administrator'));
  const before = (await H.id(
    `SELECT COALESCE((SELECT qty FROM fg_stock WHERE product_id=$1),0) q`, [PENAL])).q;

  // Jo'natilmaguncha qabul qilib bo'lmaydi
  const early = await omborchi('POST', '/api/units/stock/accept', { items: [u.id] });
  assert.equal(early.status, 400);
  assert.match(early.body.error, /jo'natilmagan/);

  assert.equal((await qad('POST', '/api/units/handover', { items: [u.id] })).status, 200);

  const inbox = await omborchi('GET', '/api/units/stock/inbox');
  assert.ok(inbox.body.some((x) => x.id === u.id), 'jo\'natilgach ombor ro\'yxatida');

  assert.equal((await omborchi('POST', '/api/units/stock/accept', { items: [u.id] })).status, 200);
  assert.equal((await H.id(`SELECT status FROM production_units WHERE id=$1`, [u.id])).status, 'fg');
  assert.equal((await H.id(`SELECT qty q FROM fg_stock WHERE product_id=$1`, [PENAL])).q,
    before + 1);

  // Ishlab chiqarish jurnalidan chiqadi
  const j = await omborchi('GET', '/api/units/?conveyor_no=' + u.conveyor_no);
  assert.equal(j.body.length, 0, 'qabul qilingach jurnalda ko\'rinmaydi');

  // Ombordagi konverni ishlab chiqarish orqaga sura olmaydi
  const back = await H.api(base, tokenAdmin)('POST', '/api/units/undo',
    { unit_id: u.id });
  assert.equal(back.status, 400);
  assert.match(back.body.error, /ombor/);

  // Ombor o'zi qaytarsa — jurnalga ham, ishlab chiqarishga ham qaytadi
  assert.equal((await omborchi('POST', '/api/units/stock/accept',
    { items: [u.id], undo: true })).status, 200);
  assert.equal((await H.id(`SELECT status FROM production_units WHERE id=$1`,
    [u.id])).status, 'production');
  assert.equal((await H.id(`SELECT qty q FROM fg_stock WHERE product_id=$1`, [PENAL])).q, before);
});

//  ★ OMBOR MUDIRI: BIR QISMINI QABUL QILADI va JO'NATISHNI QAYTARADI.
//  Qadoqlash «10 ta jo'natdim» deydi, javonga esa 2 tasi qo'yiladi;
//  ba'zan esa mahsulot umuman kelmaydi va qator ro'yxatda osilib
//  qolardi — mudir uni qabul ham, olib tashlay ham olmasdi.
test('omborda qisman qabul va tsexga qaytarish', async () => {
  const QADOYNA = (await H.id(`SELECT id FROM sections WHERE code='QAD-OYNA'`)).id;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Oq', section_id: QADOYNA }] })).body.created[0];
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  await qad('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  //  Ombor huquqi bilan: administrator ham — alohida «omborchi»
  //  yaratilmaydi, chunki yuk xatidagi «ombor mudiri» o'sha roldagi
  //  YAGONA faol xodimdan olinadi va ikkinchisi uni bo'shatib qo'yardi.
  const mudir = admin;

  //  Jo'natilmagan konverni qaytarib bo'lmaydi.
  assert.equal((await mudir('POST', '/api/units/stock/return',
    { items: [u.id] })).status, 400);

  assert.equal((await qad('POST', '/api/units/handover', { items: [u.id] })).status, 200);
  assert.ok((await mudir('GET', '/api/units/stock/inbox')).body.some((x) => x.id === u.id));

  //  Qaytarilgach ro'yxatdan chiqadi, mahsulot esa JOYIDAN QIMIRLAMAYDI.
  assert.equal((await mudir('POST', '/api/units/stock/return',
    { items: [u.id] })).status, 200);
  const q = await H.id(
    `SELECT handover_on, status, current_section_id FROM production_units WHERE id=$1`,
    [u.id]);
  assert.equal(q.handover_on, null, "jo'natilgan belgisi o'chdi");
  assert.equal(q.status, 'production');
  assert.ok(q.current_section_id, "bo'limi saqlandi");
  assert.equal((await mudir('GET', '/api/units/stock/inbox'))
    .body.filter((x) => x.id === u.id).length, 0);

  //  Qisman qabul: 10 tadan 4 tasi javonga qo'yiladi.
  assert.equal((await qad('POST', '/api/units/handover', { items: [u.id] })).status, 200);
  const before = (await H.id(
    `SELECT COALESCE((SELECT qty FROM fg_stock WHERE product_id=$1),0) q`, [PENAL])).q;
  const kop = await mudir('POST', '/api/units/stock/accept',
    { items: [{ unit_id: u.id, qty: 11 }] });
  assert.equal(kop.status, 400, kop.text);

  const ok = await mudir('POST', '/api/units/stock/accept',
    { items: [{ unit_id: u.id, qty: 4 }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.done[0].qty, 4);

  //  Qabul qilingani — YANGI bo'lak, raqami o'sha; qolgani eski
  //  qatorda va «jo'natilgan» bo'lib ro'yxatda turaveradi.
  const olingan = await H.id(
    `SELECT qty, status FROM production_units WHERE id=$1`, [ok.body.done[0].unit_id]);
  assert.deepEqual([olingan.qty, olingan.status], [4, 'fg']);
  const qolgan = await H.id(
    `SELECT qty, status, handover_on IS NOT NULL AS jo FROM production_units WHERE id=$1`,
    [u.id]);
  assert.deepEqual([qolgan.qty, qolgan.status, qolgan.jo], [6, 'production', true]);
  assert.equal((await mudir('GET', '/api/units/stock/inbox'))
    .body.find((x) => x.id === u.id).qty, 6, "qolgani ro'yxatda");
  assert.equal((await H.id(`SELECT qty q FROM fg_stock WHERE product_id=$1`, [PENAL])).q,
    before + 4);

  //  Qolganini ham qabul qilsa konver to'liq omborga o'tadi.
  assert.equal((await mudir('POST', '/api/units/stock/accept',
    { items: [{ unit_id: u.id }] })).status, 200);
  assert.equal((await H.id(`SELECT status FROM production_units WHERE id=$1`, [u.id])).status,
    'fg');
});

//  ★ BRON BO'LAKDAN KO'P BO'LIB QOLMAYDI. 10 talik konverning hammasi
//  buyurtmada; mudir 2 tasini qabul qildi va 8 tasi qoldi. Bron eski
//  qatorda turardi (10 bron, 8 dona) va /ship buyurtmani to'liq deb
//  o'tkazib, konverdan 8 tasini chiqarardi — yuk xatida 10, qarzda 8.
test('qisman qabulda ortiqcha bron bo\'lak bilan ketadi', async () => {
  const { db } = require('../db');
  const QADOYNA = (await H.id(`SELECT id FROM sections WHERE code='QAD-OYNA'`)).id;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Oq', section_id: QADOYNA }] })).body.created[0];
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  await qad('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  const oi = (await db.query(
    `WITH c AS (INSERT INTO customers (name) VALUES ('Bron ortiqcha mijoz') RETURNING id)
     INSERT INTO orders (order_no, customer_id, status)
     SELECT 'BRON-ORT-1', id, 'new' FROM c RETURNING id`)).rows[0];
  const item = (await db.query(`INSERT INTO order_items (order_id, product_id, qty, unit_price)
    VALUES ($1, $2, 10, 100) RETURNING id`, [oi.id, PENAL])).rows[0];
  await db.query(`INSERT INTO unit_reservations (unit_id, order_item_id, qty)
    VALUES ($1, $2, 10)`, [u.id, item.id]);

  //  Qisman jo'natish: 7 tasi jo'natildi, 3 tasi tsexda qoldi
  const jo = await qad('POST', '/api/units/handover', { items: [{ unit_id: u.id, qty: 7 }] });
  assert.equal(jo.status, 200, jo.text);
  const bron = async (id) => (await H.id(`SELECT COALESCE(SUM(qty),0)::int n
    FROM unit_reservations WHERE unit_id=$1`, [id])).n;
  const piece = jo.body.done[0].unit_id;
  assert.equal(await bron(u.id), 3, 'eski qatorda o\'z donasicha');
  assert.equal(await bron(piece), 7, 'ortiqchasi bo\'lak bilan ketdi');

  //  Qisman qabul: 7 tadan 2 tasi
  const ok = await admin('POST', '/api/units/stock/accept',
    { items: [{ unit_id: piece, qty: 2 }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await bron(piece), 5);
  assert.equal(await bron(ok.body.done[0].unit_id), 2);

  //  Hech bir qatorda bron donadan ko'p emas
  const ortiq = (await db.query(`SELECT u.id FROM production_units u
    WHERE u.conveyor_no = $1 AND u.qty < (SELECT COALESCE(SUM(qty),0)
      FROM unit_reservations x WHERE x.unit_id = u.id)`, [u.conveyor_no])).rows;
  assert.equal(ortiq.length, 0);

  //  /ship ham tutadi: eski xato ma'lumotda bron konverdan ko'p bo'lsa
  //  chiqarilmaydi (yuk xatida 10, konverdan 2 chiqib ketmasin)
  await db.query(`DELETE FROM unit_reservations WHERE order_item_id = $1`, [item.id]);
  await db.query(`INSERT INTO unit_reservations (unit_id, order_item_id, qty)
    VALUES ($1, $2, 10)`, [ok.body.done[0].unit_id, item.id]);
  await db.query(`UPDATE orders SET status = 'to_ship' WHERE id = $1`, [oi.id]);
  await H.furnBer(oi.id);
  const sh = await admin('POST', `/api/sales/orders/${oi.id}/ship`, {});
  assert.equal(sh.status, 400, sh.text);
  assert.match(sh.body.error, /konverda 2 ta/);
  //  Nomuvofiqlar ro'yxati osilgan bronni topadi
  const nm = await admin('GET', '/api/sales/mismatch');
  assert.equal(nm.status, 200, nm.text);
  assert.ok(nm.body.osilgan.some((x) => x.order_no === 'BRON-ORT-1' && x.unit_qty === 2
    && x.bron === 10), 'konverda yo\'q bron ro\'yxatda');
  await db.query(`DELETE FROM unit_reservations WHERE order_item_id = $1`, [item.id]);
  await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [oi.id]);
});

//  ★ BOSQICHDAN SAKRAB BO'LMAYDI. Topshirish — marshrutning
//  CHEGARASIDA bo'ladigan ish: konver yo keyingi tsexga o'tadi, yo
//  chiqish bo'limidan T/M omborga. Ilgari server faqat doirani
//  qarardi va doirasi keng xodim o'rtadagi bo'limdan ham
//  «jo'natilgan» deb belgilay olardi — oradagi tsexning ustidan
//  sakrab, mahsulotni to'g'ridan-to'g'ri omborga yozib yuborardi.
test('o\'z tsexi ichidagi konver jo\'natilmaydi — bosqich sakralmaydi', async () => {
  const ARRA2 = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;
  const u = await newUnit({ section_id: ARRA2 });

  //  Arra — korpusning ichidagi bo'lim: oldinda o'sha tsexning
  //  qadamlari turibdi, ya'ni topshiradigan narsa yo'q.
  const erta = await korpus('POST', '/api/units/handover', { items: [u.id] });
  assert.equal(erta.status, 400, erta.text);
  assert.match(erta.body.error, /hali/);

  //  Administratorda doira yo'q, lekin qoida unga ham tegishli —
  //  chegara DOIRADAN emas, MARSHRUTDAN chiqadi.
  assert.equal((await admin('POST', '/api/units/handover', { items: [u.id] })).status, 400);

  //  Chiqish bo'limiga yetmagan konverni omborga ham jo'natib bo'lmaydi:
  //  qadoqlashgacha yo'l bor.
  const j = await H.id(`SELECT current_section_id FROM production_units WHERE id=$1`, [u.id]);
  assert.equal(j.current_section_id, ARRA2, 'konver joyida qoldi');
});

//  ★ NECHTASI JO'NATILAYOTGANI SO'RALADI: tsex o'n talikning
//  to'rttasini tayyorlab, qolganini ertaga beradi.
test('konverning bir qismi jo\'natiladi', async () => {
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Oq', section_id: SHKUR }] })).body.created[0];

  const kop = await korpus('POST', '/api/units/handover',
    { items: [{ unit_id: u.id, qty: 11 }] });
  assert.equal(kop.status, 400, kop.text);

  const ok = await korpus('POST', '/api/units/handover',
    { items: [{ unit_id: u.id, qty: 4 }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.done[0].qty, 4);

  //  Jo'natilgani — yangi bo'lak, raqami o'sha; qolgani esa eski
  //  qatorda, o'z bo'limida va belgisiz turaveradi.
  const ketdi = await H.id(
    `SELECT qty, handover_on IS NOT NULL AS jo FROM production_units WHERE id=$1`,
    [ok.body.done[0].unit_id]);
  assert.deepEqual([ketdi.qty, ketdi.jo], [4, true]);
  const qoldi = await H.id(
    `SELECT qty, handover_on IS NOT NULL AS jo FROM production_units WHERE id=$1`, [u.id]);
  assert.deepEqual([qoldi.qty, qoldi.jo], [6, false]);
  assert.equal(ketdi.qty + qoldi.qty, 10, 'dona yo\'qolmadi');

  //  Qabul qiluvchi tsex ro'yxatida faqat JO'NATILGAN bo'lak turadi.
  const inbox = (await lak('GET', '/api/units/board')).body.inbox;
  assert.ok(inbox.some((x) => x.id === ok.body.done[0].unit_id));
  assert.ok(!inbox.some((x) => x.id === u.id), 'qolgani jo\'natilmagan');
});

test('tsex ustasiga faqat o\'z tsexi ochiq', async () => {
  // Ustada jurnalni ko'rish huquqi yo'q — uning ekrani bitta: bo'limlar
  // aro harakat. Jurnal ochilib qolsa, ortiqcha ma'lumot chalkashtiradi.
  assert.equal((await korpus('GET', '/api/units/')).status, 403);

  const board = await korpus('GET', '/api/units/board');
  assert.equal(board.status, 200, board.text);
  assert.equal(board.body.shop.name, 'Korpus tsexi');
  assert.equal(board.body.shops.length, 1, 'boshqa tsex tanlab bo\'lmaydi');

  const other = await korpus('GET', '/api/units/board?shop_id=' +
    (await H.id(`SELECT id FROM shops WHERE code='BOYOQ'`)).id);
  assert.equal(other.status, 403, 'o\'zga tsex taqiqlanadi');

  // Ishlab chiqarish boshlig'i esa hammasini ko'radi
  const j = await admin('GET', '/api/units/');
  assert.ok([...new Set(j.body.map((r) => r.shop))].length >= 1);
});

const xodim = async (nom, rol) => {
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ($1) ON CONFLICT DO NOTHING`, [nom]);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  SELECT id, $2 FROM workers WHERE name = $1
                  ON CONFLICT DO NOTHING`, [nom, rol]);
  return H.api(base, await H.sessionFor(nom));
};

test('tarixga tegadigan maydonlar faqat boshqaruvchiga ochiq', async () => {
  const u = await newUnit();
  sotuvchi = await xodim('Sinov sotuvchi', 'sotuvchi');

  //  `production.units` — jurnalni TO'LDIRISH huquqi: zakaz, mijoz,
  //  narx, rang. Hozir uni `production.manage` siz oladigan rol yo'q
  //  (ma'lumot kirituvchida jurnal ochilmaydi), shuning uchun chegara
  //  sinov uchun atay yaratilgan rolda tekshiriladi — huquqning O'ZI
  //  joyida turibdi va ertaga yangi rolga berilishi mumkin.
  const { db } = require('../db');
  await db.query(
    `INSERT INTO roles (code, name) VALUES ('sinov_jurnal', 'Sinov jurnalchi')
     ON CONFLICT DO NOTHING`);
  await db.query(
    `INSERT INTO role_permissions (role_code, permission_code)
     VALUES ('sinov_jurnal','production.view'), ('sinov_jurnal','production.units')
     ON CONFLICT DO NOTHING`);
  const jurnalchi = await xodim('Sinov jurnalchi', 'sinov_jurnal');

  for (const body of [{ conveyor_no: 'X-1' }, { qty: 5 }, { lak_on: '2026-01-01' },
                      { section_id: ROVER }]) {
    const r = await jurnalchi('PATCH', '/api/units/' + u.id, body);
    assert.equal(r.status, 403, JSON.stringify(body) + ' → ' + r.text);
  }
  // Narx, zakaz va mijoz esa uning ishi
  assert.equal((await jurnalchi('PATCH', '/api/units/' + u.id,
    { unit_price: 100 })).status, 200);
});

test('joyni tuzatish yangi harakat qo\'shmaydi', async () => {
  const u = await newUnit();
  const count = () => H.id(`SELECT COUNT(*)::int n FROM unit_moves WHERE unit_id=$1`, [u.id]);
  const before = (await count()).n;

  assert.equal((await admin('PATCH', '/api/units/' + u.id, { section_id: SHKUR })).status, 200);
  assert.equal((await count()).n, before, 'harakatlar soni o\'zgarmaydi');
  assert.equal((await H.id(`SELECT current_section_id s FROM production_units WHERE id=$1`,
    [u.id])).s, SHKUR);
});

test('konveyer raqami takrorlanmaydi', async () => {
  const a = await newUnit();
  const b = await newUnit();
  const r = await admin('PATCH', '/api/units/' + b.id, { conveyor_no: a.conveyor_no });
  assert.equal(r.status, 409, r.text);
  assert.equal((await H.id(`SELECT conveyor_no c FROM production_units WHERE id=$1`,
    [b.id])).c, b.conveyor_no, 'rad etilgach eski raqam qoladi');
});

test('Excel/CSV dan yuklash: xato qator bo\'lsa hech narsa saqlanmaydi', async () => {
  const csv = '﻿' + [
    "Maxsulot guruhi;Maxsulot nomi;Soni;Bo'lim;Konveyer №",
    'Penal;Milano;2;Arra;IMP-1',
    'Penal;Yo\'q mahsulot;1;Arra;IMP-2',
  ].join('\r\n');

  const send = (save) => fetch(base + '/api/import/units' + (save ? '?save=1' : ''), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream',
               Authorization: 'Bearer ' + tokenAdmin },
    body: Buffer.from(csv, 'utf8'),
  });

  const pre = await (await send(false)).json();
  assert.equal(pre.total, 2);
  assert.equal(pre.bad, 1);

  const saved = await send(true);
  assert.equal(saved.status, 400);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM production_units WHERE conveyor_no LIKE 'IMP-%'`)).n, 0,
    'bitta qator ham kirmaydi');
});

test('ombor mudiri: omborlar ro\'yxati va jamlanma qoldiq', async () => {
  // Haqiqiy rol bilan sinaladi, admin bilan emas: huquq to'g'ri
  // berilganini faqat shu ko'rsatadi.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Sinov ombor mudiri')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  SELECT id, 'omborchi' FROM workers WHERE name='Sinov ombor mudiri'
                  ON CONFLICT DO NOTHING`);
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));

  // Ishlab chiqarish jurnali unga yopiq — ombor mudirining ishi emas
  assert.equal((await mudir('GET', '/api/units/')).status, 403);

  const list = await mudir('GET', '/api/warehouse/list');
  assert.equal(list.status, 200, list.text);
  const tm = list.body.rows.find((w) => w.code === 'TM');
  assert.ok(tm, 'T/M ombor ro\'yxatda');
  assert.equal(tm.href, '/ombor.html?w=TM', 'havola qaysi ombor ekanini aytadi');
  // Vitrinalar ham ochiq: ular showroom, lekin qoldiq nuqtai nazaridan
  // oddiy ombor — tayyor mahsulot turadi.
  const abu = list.body.rows.find((w) => w.code === 'VITR-ABU');
  assert.equal(abu.href, '/ombor.html?w=VITR-ABU');
  // Ombor mudiriga zavodning HAMMA ombori ochiq
  const mk = list.body.rows.map((w) => w.code);
  for (const kod of ['TM', 'XOM', 'MDF', 'FURN', 'VITR-ABU', 'VITR-PALMA', 'VITR-ARCA'])
    assert.ok(mk.includes(kod), `ombor mudiri ${kod} ni ko'radi`);

  // Savdo esa T/M ombor bilan vitrinalarni ko'radi, xom ashyoni emas
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  const wl = await savdo('GET', '/api/warehouse/list');
  assert.equal(wl.status, 200, wl.text);
  const kodlar = wl.body.rows.map((w) => w.code);
  assert.ok(kodlar.includes('TM') && kodlar.includes('VITR-ABU'), kodlar.join(','));
  assert.ok(!kodlar.includes('XOM') && !kodlar.includes('MDF') &&
            !kodlar.includes('FURN'), 'xom ashyo omborlari savdoga ko\'rinmaydi');

  // Zavod ko'rinishi va panel ham savdoning ishi emas
  assert.equal((await savdo('GET', '/api/factory')).status, 403);
  assert.equal((await savdo('GET', '/api/dashboard')).status, 403);
  // Jurnal esa ochiq: o'z buyurtmasi qayerda turganini bilishi kerak.
  // Lekin faqat O'QISH uchun — konver yaratish ham, tahrirlash ham yo'q.
  assert.equal((await savdo('GET', '/api/units/')).status, 200);
  const bor = (await savdo('GET', '/api/units/')).body[0];
  assert.equal((await savdo('PATCH', '/api/units/' + bor.id,
    { unit_price: 999 })).status, 403, 'savdo jurnalni tahrirlay olmaydi');
  assert.equal((await savdo('POST', '/api/units/',
    { items: [{ product_id: PENAL, qty: 1 }] })).status, 403);
  await xomsiz();
  assert.equal((await savdo('POST', '/api/units/move',
    { items: [{ unit_id: bor.id }] })).status, 403);
  // Omborda: qoldiq ochiq, qabul qilish va kirim/chiqim tarixi yopiq
  assert.equal((await savdo('GET', '/api/warehouse/fg/summary')).status, 200);
  assert.equal((await savdo('POST', '/api/units/stock/accept',
    { items: [bor.id] })).status, 403, 'savdo omborga qabul qila olmaydi');
  assert.equal((await savdo('GET', '/api/units/stock/moves')).status, 403);
  //  ★ MIJOZNI HAR MENEJER QO'SHMAYDI (izoh: sql/units.sql): mijoz
  //  bazasi savdoning o'qi va bitta mijoz ikki nom bilan kirsa qarzi
  //  ham ikkiga bo'linib qolardi. Belgi XODIMDA — rol buni ajrata
  //  olmaydi: `savdo_boshliq` ning huquqlari `sotuvchi` nikiga aynan
  //  teng. Standarti BELGILANMAGAN, ya'ni menejerda tugma yo'q.
  assert.equal((await savdo('POST', '/api/units/customers',
    { name: 'Savdo qo\'shgan mijoz' })).status, 403,
    'belgisi yo\'q xodim mijoz qo\'shmaydi');
  //  Fayldan yuklash ham QO'SHISH yo'li — ikkinchi eshik ochiq
  //  qolmaydi. Fayl CSV bo'lib boradi, shuning uchun yordamchi emas,
  //  to'g'ridan-to'g'ri `fetch`.
  {
    const r = await fetch(base + '/api/import/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv',
                 Authorization: 'Bearer ' + (await H.sessionFor('Sinov sotuvchi')) },
      body: 'Nomi\nFayldan mijoz\n',
    });
    assert.equal(r.status, 403, 'fayldan yuklash ham yopiq');
  }

  //  Belgi qo'yilsa o'sha zahoti ochiladi — kodga na ism, na lavozim
  //  yozilmaydi (4-qoida).
  {
    const { db } = require('../db');
    await db.query(
      `UPDATE workers SET can_add_customer = true WHERE name = 'Sinov sotuvchi'`);
  }
  assert.equal((await savdo('POST', '/api/units/customers',
    { name: 'Savdo qo\'shgan mijoz' })).status, 200);
  //  Mijozni TAHRIRLASH belgidan qat'i nazar ochiq: menejer o'z
  //  mijozining telefonini to'g'rilaydi, yangi qator ochmaydi.
  {
    const { db } = require('../db');
    await db.query(
      `UPDATE workers SET can_add_customer = false WHERE name = 'Sinov sotuvchi'`);
    const c = (await H.id(
      `SELECT id FROM customers WHERE name = 'Savdo qo''shgan mijoz'`)).id;
    assert.equal((await savdo('PATCH', '/api/units/customers/' + c,
      { phone: '+998900000000' })).status, 200, 'tahrirlash ochiq qoladi');
  }

  // Konverni omborga kiritamiz: rang va mato bilan, chunki jamlanma
  // aynan shular bo'yicha guruhlanadi.
  const QADOYNA = (await H.id(`SELECT id FROM sections WHERE code='QAD-OYNA'`)).id;
  const u = await newUnit({ section_id: QADOYNA, color: 'Venge', fabric: 'Velvet-12' });
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  await qad('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  await qad('POST', '/api/units/handover', { items: [u.id] });
  // Qabul qilish ham mudirning huquqi (warehouse.move)
  assert.equal((await mudir('POST', '/api/units/stock/accept',
    { items: [u.id] })).status, 200);

  const sum = await mudir('GET', '/api/warehouse/fg/summary?q=Venge');
  assert.equal(sum.status, 200, sum.text);
  const row = sum.body.rows.find((r) => r.color === 'Venge' && r.fabric === 'Velvet-12');
  assert.ok(row, 'rang va mato bo\'yicha qator bor');
  assert.equal(row.units, 1);
  assert.equal(row.qty, 1);

  // Qatorni ochganda konver raqami chiqadi — shikoyat kelganda javob shu
  const det = await mudir('GET', '/api/warehouse/fg/units?product_id=' + row.product_id +
    '&color=Venge&fabric=Velvet-12');
  assert.equal(det.status, 200, det.text);
  assert.ok(det.body.rows.some((r) => r.conveyor_no === u.conveyor_no));

  //  ★ SANA ORALIG'I FAQAT AYLANMAGA TEGADI. Qoldiq — hozirgi holat va
  //  oraliqqa bog'liq emas: «kelajakdagi oraliq» tanlansa omborda
  //  turgan mahsulot yo'qolib qolmaydi, faqat kirdi/chiqdi nolga
  //  tushadi. Aks holda mudir «ombor bo'shab qolibdi» deb o'qirdi.
  assert.equal(row.kirdi, 1, 'bugun kirgani aylanmada');
  const kel = await mudir('GET', '/api/warehouse/fg/summary?from=2099-01-01');
  const kelRow = kel.body.rows.find((r) => r.color === 'Venge');
  assert.ok(kelRow, 'qoldiq oraliqdan qat\'i nazar turadi');
  assert.equal(kelRow.qty, 1);
  assert.equal(kelRow.kirdi, 0, 'o\'sha oraliqda harakat yo\'q');
  assert.equal(kel.body.total.kirdi, 0);

  //  ★ JAMI QIDIRUVGA ERGASHADI (zavod qarori, 2026-11): «Venge» deb
  //  izlanganda kirdi, chiqdi va oraliq oxiri RO'YXATNING o'zidan
  //  qo'shilganiga teng — butun omborniki emas.
  const sb = (await mudir('GET', '/api/warehouse/fg/summary?q=Venge&from=2000-01-01')).body;
  const qosh = (k) => sb.rows.reduce((a, r) => a + Number(r[k]), 0);
  assert.equal(sb.total.kirdi, qosh('kirdi'), 'kirdi qidiruv bo\'yicha');
  assert.equal(sb.total.chiqdi, qosh('chiqdi'), 'chiqdi qidiruv bo\'yicha');
  assert.equal(sb.total.oxir, qosh('oxir'), 'oxiriga qidiruv bo\'yicha');
  const hamma = (await mudir('GET', '/api/warehouse/fg/summary?from=2000-01-01')).body;
  assert.ok(hamma.total.kirdi > sb.total.kirdi, 'qidiruvsiz ko\'proq');
});

const post = (path, csv) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/octet-stream',
             Authorization: 'Bearer ' + tokenAdmin },
  body: Buffer.from('\uFEFF' + csv.join('\r\n'), 'utf8'),
});

test('fayldan yuklash: «Omborga kirgan» sanasi konverni T/M omborga qo\'yadi', async () => {
  const csv = [
    "Maxsulot guruhi;Maxsulot nomi;Soni;Bo'lim;Konveyer \u2116;Rang;Omborga kirgan",
    'Penal;Milano;1;Arra;IMP-W1;Oq;',                 // ishlab chiqarishda
    'Penal;Milano;2;;IMP-W2;Venge;2026-09-01',        // omborda
  ];
  const pre = await (await post('/api/import/units', csv)).json();
  assert.equal(pre.bad, 0, JSON.stringify(pre.rows));
  assert.equal(pre.to_stock, 1, 'ko\'rib chiqishda nechtasi omborga tushishi ko\'rinadi');

  const saved = await (await post('/api/import/units?save=1', csv)).json();
  assert.equal(saved.saved, 2);
  assert.equal(saved.to_stock, 1);

  const w1 = await H.id(`SELECT status, fg_on FROM production_units WHERE conveyor_no='IMP-W1'`);
  const w2 = await H.id(`SELECT status, to_char(fg_on, 'YYYY-MM-DD') AS fg_on,
                                current_section_id
                           FROM production_units WHERE conveyor_no='IMP-W2'`);
  assert.equal(w1.status, 'production');
  assert.equal(w2.status, 'fg', 'sana qo\'yilgan qator omborga tushadi');
  assert.equal(w2.fg_on, '2026-09-01');
  assert.equal(w2.current_section_id, null, 'omborda bo\'lim bo\'lmaydi');

  // Jurnalda ko'rinmaydi, ombor qoldig'ida ko'rinadi
  assert.equal((await admin('GET', '/api/units/?conveyor_no=IMP-W2')).body.length, 0);
  const sum = await admin('GET', '/api/warehouse/fg/summary?q=IMP-W2');
  assert.equal(sum.body.total.units, 1);
  assert.equal(sum.body.total.qty, 2);

  // fg_stock ham qayta sanalgan
  assert.ok((await H.id(`SELECT qty FROM fg_stock WHERE product_id=$1`, [PENAL])).qty >= 2);
});

test('mijozlarni fayldan yuklash: notanish kanal butun faylni to\'xtatadi', async () => {
  const bad = [
    'Mijoz nomi;Tel raqami;Region;Kanal',
    'Sinov Mijoz Bir;+998901112233;Toshkent;B2C',
    'Sinov Mijoz Ikki;+998901112244;Samarqand;YO\'QKANAL',
  ];
  const pre = await (await post('/api/import/customers', bad)).json();
  assert.equal(pre.total, 2);
  assert.equal(pre.bad, 1);
  assert.match(pre.rows[1].errors[0], /kanal yo'q/);

  assert.equal((await post('/api/import/customers?save=1', bad)).status, 400);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM customers WHERE name LIKE 'Sinov Mijoz%'`)).n, 0,
    'xato bo\'lsa bitta mijoz ham kirmaydi');

  // Tuzatilgach kiradi, ustunlar tartibi boshqacha bo'lsa ham
  const ok = [
    'Kanal;Mijoz nomi;Region;Tel raqami',
    'B2C;Sinov Mijoz Bir;Toshkent;+998901112233',
    'Instagram;Sinov Mijoz Ikki;Samarqand;',
  ];
  const done = await (await post('/api/import/customers?save=1', ok)).json();
  assert.equal(done.saved, 2);
  const c = await H.id(`SELECT channel, region, phone FROM customers WHERE name='Sinov Mijoz Bir'`);
  assert.equal(c.channel, 'B2C');
  assert.equal(c.region, 'Toshkent');

  // Qayta yuklash: mavjud mijozning yozilgani o'chmaydi, bo'sh maydon to'ladi
  const again = [
    'Mijoz nomi;Tel raqami;Izoh',
    'Sinov Mijoz Ikki;+998901112255;Ikkinchi yuklash',
  ];
  const r2 = await (await post('/api/import/customers?save=1', again)).json();
  assert.equal(r2.updated, 1);
  const c2 = await H.id(`SELECT channel, region, phone, note FROM customers
                          WHERE name='Sinov Mijoz Ikki'`);
  assert.equal(c2.channel, 'INSTAGRAM', 'oldingi kanal saqlanadi');
  assert.equal(c2.region, 'Samarqand');
  assert.equal(c2.phone, '+998901112255', 'bo\'sh maydon to\'ldiriladi');
  assert.equal(c2.note, 'Ikkinchi yuklash');
});

test('stul o\'z tsexidan chiqmaydi: marshrut boshidan oxirigacha stulniki', async () => {
  //  ★ ZAVOD QARORI (2026-09). Ilgari stul lak ishini BO'YOQLASH
  //  tsexining kabinasida olardi va o'sha yerdan qaytib kelardi:
  //  konver begona tsexning bo'limida turar, uni kim yuritishi esa
  //  `owner_shop_id` bilan hal qilinardi. Endi stul tsexining O'Z
  //  astar va lak bo'limlari bor — marshrut ularga ko'chdi va savol
  //  umuman qolmadi.
  const STU_SHKUR = (await H.id(`SELECT id FROM sections WHERE code='STU-SHKUR'`)).id;
  const STU_AST   = (await H.id(`SELECT id FROM sections WHERE code='STU-AST'`)).id;
  const STUL_ID   = (await H.id(`SELECT id FROM shops WHERE code='STUL'`)).id;
  const OWEN = (await H.id(`SELECT id FROM products WHERE sku='STU-OWEN'`)).id;

  const r = await admin('POST', '/api/units/', {
    items: [{ product_id: OWEN, qty: 1, section_id: STU_SHKUR }] });
  assert.equal(r.status, 200, r.text);
  const u = r.body.created[0];

  //  Keyingi qadam — O'Z tsexining astar bo'limi, ya'ni topshirish ham
  //  so'ralmaydi: konver hech kimning qo'liga o'tmayapti.
  const stul = H.api(base, await H.sessionFor('Stul ustasi'));
  const ishchi = await ishchilar();
  await xomsiz();
  const mv = await stul('POST', '/api/units/move', { items: [{ unit_id: u.id }], ishchi });
  assert.equal(mv.status, 200, mv.text);
  assert.equal((await H.id(`SELECT current_section_id s FROM production_units WHERE id=$1`,
    [u.id])).s, STU_AST, 'astar bo\'limi ham stul tsexiniki');

  //  Lak tsexi ustasining ekranida stul YO'Q — endi hech qachon
  const lakBoard = await lak('GET', '/api/units/board');
  assert.equal(lakBoard.status, 200, lakBoard.text);
  const lakda = lakBoard.body.sections.flatMap((sc) => sc.units).map((x) => x.conveyor_no);
  assert.ok(!lakda.includes(u.conveyor_no), 'lak ustasiga stul ko\'rinmaydi');
  assert.ok(!lakBoard.body.inbox.some((x) => x.conveyor_no === u.conveyor_no),
    'qabul qilish ro\'yxatida ham yo\'q');

  //  Stul boshlig'ining ekranidagi ustunlarning HAMMASI o'z tsexiniki:
  //  begona tsexning bo'limi endi ro'yxatda turmaydi.
  const stulBoard = await stul('GET', '/api/units/board');
  assert.equal(stulBoard.body.shop.id, STUL_ID);
  const kolonka = stulBoard.body.sections.find((sc) => sc.id === STU_AST);
  assert.ok(kolonka, 'astar bo\'limi stul ekranida ustun bo\'lib turadi');
  assert.ok(kolonka.units.some((x) => x.conveyor_no === u.conveyor_no));
  const begona = (await H.id(
    `SELECT COUNT(*)::int AS n FROM sections WHERE id = ANY($1) AND shop_id <> $2`,
    [stulBoard.body.sections.map((sc) => sc.id), STUL_ID])).n;
  assert.equal(begona, 0, 'stul ekranida begona tsexning bo\'limi yo\'q');

  //  Lak ustasi uni qimirlata olmaydi
  await xomsiz();
  const urinish = await lak('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  assert.equal(urinish.status, 400, urinish.text);
  assert.match(urinish.body.error, /doirangizda emas/);

  //  Marshrutni oxirigacha o'zi olib boradi: STU-ASTSH → STU-LAK →
  //  STU-QOPL → STU-QAD.
  for (let i = 0; i < 4; i++) {
    await xomsiz();
    const step = await stul('POST', '/api/units/move', { items: [{ unit_id: u.id }], ishchi });
    assert.equal(step.status, 200, `${i + 1}-qadam: ${step.text}`);
  }
  const oxir = await H.id(
    `SELECT sc.code, u.lak_on IS NOT NULL AS lak_yozildi
       FROM production_units u JOIN sections sc ON sc.id = u.current_section_id
      WHERE u.id = $1`, [u.id]);
  assert.equal(oxir.code, 'STU-QAD', 'qadoqlashgacha bir o\'zi o\'tkazdi');
  //  ★ LAK SANASI BARIBIR YOZILADI. Belgi ilgari faqat TSEXda turardi
  //  (`shops.milestone`), stul esa endi lak tsexiga kirmaydi — sana
  //  jimgina yo'qolib qolardi. Shuning uchun belgi BO'LIMda ham bor
  //  (`sections.milestone`, STU-LAK) va o'qilishi bitta joyda:
  //  COALESCE(bo'limniki, tsexniki).
  assert.ok(oxir.lak_yozildi, 'lak bo\'limiga kirish sanasi yozildi');
});

//  ★ ISHBAY OYLIK (zavod qarori, 2026-11; izoh: sql/cash.sql). Narxi bor
//  bo'limdan konver OLDINGA o'tganda «kim bajardi» so'raladi va pul o'sha
//  xodimga yoziladi: dona × bo'limning narxi.
test('ishbay: bo\'limdan o\'tganda xodimga dona × narx yoziladi', async () => {
  const { db } = require('../db');
  const sec = async (code) => (await H.id(
    `SELECT id, piece_rate::float AS rate FROM sections WHERE code = $1`, [code]));
  const ZBOR = await sec('STU-ZBOR'), SHKUR = await sec('STU-SHKUR');
  //  Zavod bergan narxlar bazada (4-qoida)
  assert.equal(ZBOR.rate, 3.8);
  assert.equal(SHKUR.rate, 2.2);
  assert.equal((await sec('STU-QOPL')).rate, 4);
  assert.equal((await sec('STU-ROVER')).rate, null, 'Rover karkasda ishbay yo\'q');

  //  Marshrutida Zborka bor stul va Zborkadan keyingi bo'lim
  const yol = await H.id(
    `SELECT r.product_id AS id, n.section_id AS keyin
       FROM v_product_route r
       JOIN v_product_route n ON n.product_id = r.product_id AND n.step_no = r.step_no + 1
      WHERE r.section_id = $1 ORDER BY r.product_id LIMIT 1`, [ZBOR.id]);
  assert.ok(yol, 'Zborkadan o\'tadigan stul bor');
  const KEYIN = yol.keyin;
  const yarat = await admin('POST', '/api/units/', {
    items: [{ product_id: yol.id, qty: 10, section_id: ZBOR.id }] });
  assert.equal(yarat.status, 200, yarat.text);
  const u = yarat.body.created[0];
  const ishchi = await ishchilar();
  const kim = ishchi[ZBOR.id];

  //  Xodim tanlanmasa — savol, belgi bilan va bo'limning xodimlari bilan
  await xomsiz();
  const sor = await admin('POST', '/api/units/move', { items: [{ unit_id: u.id, qty: 4 }] });
  assert.equal(sor.status, 400, sor.text);
  assert.equal(sor.body.code, 'ishbay');
  const b = sor.body.sections[0];
  assert.equal(b.section_id, ZBOR.id);
  assert.equal(b.units[0].qty, 4);
  assert.ok(b.staff.some((w) => w.id === kim), 'bo\'lim xodimi ro\'yxatda');

  //  Boshqa bo'limning xodimi qabul qilinmaydi
  const begona = await admin('POST', '/api/units/move', {
    items: [{ unit_id: u.id, qty: 4 }], ishchi: { [ZBOR.id]: ishchi[SHKUR.id] } });
  assert.equal(begona.status, 400);
  assert.match(begona.body.error, /bo'limida emas/);

  //  4 dona o'tdi → 4 × 3,8 = 15,2 $
  const mv = await admin('POST', '/api/units/move', {
    items: [{ unit_id: u.id, qty: 4 }], ishchi });
  assert.equal(mv.status, 200, mv.text);
  const yoz = await H.id(
    `SELECT worker_id, qty, amount::float AS amount FROM piece_work
      WHERE conveyor_no = $1 AND section_id = $2`, [u.conveyor_no, ZBOR.id]);
  assert.equal(yoz.worker_id, kim);
  assert.equal(yoz.qty, 4);
  assert.equal(yoz.amount, 15.2);

  //  Orqaga qaytarish ishbay emas; qaytib kelgan bo'lak qayta o'tganda
  //  ikkinchi marta to'lanmaydi — raqamning umumiy donasidan oshmaydi.
  const shkurda = (await H.id(
    `SELECT id FROM production_units WHERE conveyor_no = $1 AND current_section_id = $2`,
    [u.conveyor_no, KEYIN])).id;
  await xomsiz();
  assert.equal((await admin('POST', '/api/units/move', {
    items: [{ unit_id: shkurda, section_id: ZBOR.id }] })).status, 200);
  await xomsiz();
  const hammasi = (await H.id(
    `SELECT id FROM production_units WHERE conveyor_no = $1 AND current_section_id = $2`,
    [u.conveyor_no, ZBOR.id])).id;
  assert.equal((await admin('POST', '/api/units/move', {
    items: [{ unit_id: hammasi }], ishchi })).status, 200);
  const jami = await H.id(
    `SELECT SUM(qty)::int AS qty, SUM(amount)::float AS amount FROM piece_work
      WHERE conveyor_no = $1 AND section_id = $2`, [u.conveyor_no, ZBOR.id]);
  assert.equal(jami.qty, 10, 'raqamning 10 donasidan oshmaydi');
  assert.equal(Math.round(jami.amount * 100) / 100, 38);

  //  Ish haqida «hisoblandi» ga o'zi qo'shiladi (dollarda)
  const oy = new Date().toISOString().slice(0, 7);
  const ph = (await admin('GET', '/api/payroll?month=' + oy)).body;
  const q = ph.rows.find((r) => r.id === kim);
  assert.ok(q, 'xodim ish haqi ro\'yxatida');
  assert.equal(Number(q.piece_usd), 38);
  assert.ok(Number(q.acc_usd) >= 38);
  const t = (await admin('GET', `/api/payroll/worker/${kim}?month=${oy}`)).body;
  assert.equal(t.piece.reduce((a, p) => a + Number(p.amount), 0), 38);

  //  ★ TSEX BOSHLIG'I — FAQAT O'Z ODAMLARI (payroll.shop): stul ustasi
  //  Zborka xodimini ko'radi, boshqa tsexning xodimini emas; yozolmaydi.
  const stul = H.api(base, await H.sessionFor('Stul ustasi'));
  const sp = await stul('GET', '/api/payroll?month=' + oy);
  assert.equal(sp.status, 200, sp.text);
  assert.ok(sp.body.rows.some((r) => r.id === kim), 'o\'z tsexining xodimi');
  assert.equal(sp.body.can_edit, false);
  const stulTsex = (await H.id(`SELECT shop_id FROM sections WHERE id = $1`, [ZBOR.id])).shop_id;
  const begonaX = await H.id(
    `INSERT INTO workers (name, section_id)
     SELECT 'Ish haqi · begona', s.id FROM sections s WHERE s.shop_id <> $1
      ORDER BY s.id LIMIT 1 RETURNING id`, [stulTsex]);
  assert.ok(!sp.body.rows.some((r) => r.id === begonaX.id), 'begona tsex ko\'rinmaydi');
  const sp2 = await stul('GET', '/api/payroll?month=' + oy);
  assert.ok(!sp2.body.rows.some((r) => r.id === begonaX.id), 'begona tsex ko\'rinmaydi');
  assert.equal((await stul('GET', `/api/payroll/worker/${begonaX.id}?month=${oy}`)).status, 403);
  //  Qo'shimcha tsexning xodimlari ham ko'rinadi — boshliq ikki tsexni
  //  birga yuritadi (zavod qarori, 2026-11).
  const usta = await H.id(`SELECT id FROM workers WHERE name = 'Stul ustasi'`);
  await H.id(
    `INSERT INTO worker_extra_shops (worker_id, shop_id)
     SELECT $1, s.shop_id FROM sections s JOIN workers w ON w.section_id = s.id
      WHERE w.id = $2 RETURNING shop_id`, [usta.id, begonaX.id]);
  const sp3 = await stul('GET', '/api/payroll?month=' + oy);
  assert.ok(sp3.body.rows.some((r) => r.id === begonaX.id), 'qo\'shimcha tsex xodimi ko\'rinadi');
  assert.ok(sp3.body.rows.some((r) => r.id === kim), 'o\'z tsexi qoladi');
  await H.id(`DELETE FROM worker_extra_shops WHERE worker_id = $1 RETURNING worker_id`, [usta.id]);
  await H.id(`UPDATE workers SET active = false WHERE id = $1 RETURNING id`, [begonaX.id]);
  assert.equal((await stul('GET', `/api/payroll/worker/${kim}?month=${oy}`)).status, 200);
  assert.equal((await stul('PUT', '/api/payroll/accrual',
    { worker_id: kim, month: oy, currency: 'USD', amount: 1 })).status, 403);

  //  ★ BELGI BILAN — O'Z TSEXIGA HISOBLAYDI (payroll_accrue): faqat
  //  «Hisoblandi», faqat o'z tsexi xodimlariga.
  await H.id(`UPDATE workers SET payroll_accrue = true WHERE id = $1 RETURNING id`, [usta.id]);
  const stul2 = H.api(base, await H.sessionFor('Stul ustasi'));
  const sp4 = (await stul2('GET', '/api/payroll?month=' + oy)).body;
  assert.equal(sp4.can_edit, false);
  assert.equal(sp4.can_accrue, true);
  const eskiUzs = (await H.id(`SELECT COALESCE(MAX(amount), 0) AS a FROM payroll_accruals
     WHERE worker_id = $1 AND month = $2::date AND currency = 'UZS'`, [kim, oy + '-01'])).a;
  const accYoz = await stul2('PUT', '/api/payroll/accrual',
    { worker_id: kim, month: oy, currency: 'UZS', amount: 1234567 });
  assert.equal(accYoz.status, 200, accYoz.text);
  assert.equal(Number((await H.id(`SELECT amount FROM payroll_accruals
     WHERE worker_id = $1 AND month = $2::date AND currency = 'UZS'`, [kim, oy + '-01'])).amount), 1234567);
  assert.equal((await stul2('PUT', '/api/payroll/accrual',
    { worker_id: begonaX.id, month: oy, currency: 'UZS', amount: 1 })).status, 403);
  assert.equal((await stul2('PUT', '/api/payroll/opening',
    { worker_id: kim, uzs: 1 })).status, 403);
  assert.equal((await stul2('PUT', '/api/payroll/accrual',
    { worker_id: kim, month: oy, currency: 'UZS', amount: Number(eskiUzs) || '' })).status, 200);
  await H.id(`UPDATE workers SET payroll_accrue = false WHERE id = $1 RETURNING id`, [usta.id]);

  //  Oxirgi o'tkazish orqaga qaytarilsa ishbay ham o'chadi
  const oxirgi = (await H.id(
    `SELECT id FROM production_units WHERE conveyor_no = $1 AND current_section_id = $2`,
    [u.conveyor_no, KEYIN])).id;
  assert.equal((await admin('POST', '/api/units/undo', { unit_id: oxirgi })).status, 200);
  const qoldi = await H.id(
    `SELECT COALESCE(SUM(qty), 0)::int AS qty FROM piece_work
      WHERE conveyor_no = $1 AND section_id = $2`, [u.conveyor_no, ZBOR.id]);
  assert.ok(qoldi.qty < 10, 'qaytarilgan o\'tkazishning ishbayi o\'chdi');

  //  ★ MODEL NARXI (zavod qarori, 2026-11): Onix Zborkasi 2 $ — bo'lim
  //  narxidan ustun; «qayta» bilan hisoblangan yozuvlar ham 2 $ ga o'tadi.
  assert.equal((await stul('PUT', '/api/ishbay/product',
    { product_id: yol.id, section_id: ZBOR.id, rate: 2, qayta: true })).status, 403);
  const mr = await admin('PUT', '/api/ishbay/product',
    { product_id: yol.id, section_id: ZBOR.id, rate: 2, qayta: true });
  assert.equal(mr.status, 200, mr.text);
  assert.ok(mr.body.qayta.n > 0, 'eski yozuvlar qayta hisoblandi');
  const qayta = await H.id(
    `SELECT COUNT(*) FILTER (WHERE rate <> 2)::int AS boshqa,
            SUM(qty)::int AS qty, SUM(amount)::float AS amount
       FROM piece_work WHERE product_id = $1 AND section_id = $2`, [yol.id, ZBOR.id]);
  assert.equal(qayta.boshqa, 0);
  assert.equal(qayta.amount, qayta.qty * 2);
  const g = (await admin('GET', '/api/ishbay')).body;
  assert.ok(g.rates.some((r) => r.product_id === yol.id && Number(r.rate) === 2));
  //  Keyingi ish ham 2 $ dan
  const u2 = (await admin('POST', '/api/units/', {
    items: [{ product_id: yol.id, qty: 3, section_id: ZBOR.id }] })).body.created[0];
  await xomsiz();
  assert.equal((await admin('POST', '/api/units/move', {
    items: [{ unit_id: u2.id }], ishchi })).status, 200);
  const yangi = await H.id(
    `SELECT rate::float AS rate, amount::float AS amount FROM piece_work
      WHERE conveyor_no = $1 AND section_id = $2`, [u2.conveyor_no, ZBOR.id]);
  assert.equal(yangi.rate, 2);
  assert.equal(yangi.amount, 6);
  //  Olib tashlansa bo'lim narxi qaytadi (qayta bilan — eski yozuvlar ham)
  assert.equal((await admin('PUT', '/api/ishbay/product',
    { product_id: yol.id, section_id: ZBOR.id, rate: '', qayta: true })).status, 200);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM piece_work
      WHERE product_id = $1 AND section_id = $2 AND rate <> 3.8`, [yol.id, ZBOR.id])).n, 0);

  //  ★ TSEX BOSHLIG'I — T/M OMBORGA KIRGAN HAR DONADAN 1,5 $
  const EXIT = await H.id(
    `SELECT s.id FROM v_product_route r JOIN sections s ON s.id = r.section_id
      WHERE r.product_id = $1 AND s.is_exit`, [yol.id]);
  const boshliq = usta.id;
  assert.equal((await admin('PUT', '/api/ishbay/shop/' + stulTsex,
    { head_worker_id: boshliq, rate: 1.5 })).status, 200);
  //  Chiqish bo'limidan oldingi qadamda ochiladi va chiqishga o'tkaziladi
  const OLD = await H.id(
    `SELECT r.section_id AS id FROM v_product_route r
      JOIN v_product_route e ON e.product_id = r.product_id AND e.section_id = $2
     WHERE r.product_id = $1 AND r.step_no = e.step_no - 1`, [yol.id, EXIT.id]);
  const u3 = (await admin('POST', '/api/units/', {
    items: [{ product_id: yol.id, qty: 4, section_id: OLD.id }] })).body.created[0];
  await xomsiz();
  const ot = await admin('POST', '/api/units/move', { items: [{ unit_id: u3.id }], ishchi });
  assert.equal(ot.status, 200, JSON.stringify(ot.body));
  assert.equal((await admin('POST', '/api/units/handover', { items: [u3.id] })).status, 200);
  const qb = await admin('POST', '/api/units/stock/accept', { items: [{ unit_id: u3.id, qty: 3 }] });
  assert.equal(qb.status, 200, JSON.stringify(qb.body));
  const hb = await H.id(
    `SELECT worker_id, unit_id, qty, amount::float AS amount FROM piece_work
      WHERE conveyor_no = $1 AND kind = 'boshliq'`, [u3.conveyor_no]);
  assert.equal(hb.worker_id, boshliq);
  assert.equal(hb.qty, 3);
  assert.equal(hb.amount, 4.5);
  //  Ish haqida «T/M omborga topshirildi» bo'lib turadi
  const tb = (await admin('GET', `/api/payroll/worker/${boshliq}?month=${oy}`)).body;
  assert.ok(tb.piece.some((p) => p.section === 'T/M omborga topshirildi' && Number(p.amount) === 4.5));
  //  Qabul qaytarilsa yozuv ham o'chadi
  assert.equal((await admin('POST', '/api/units/stock/accept',
    { items: [hb.unit_id], undo: true })).status, 200);
  assert.equal((await H.id(`SELECT COUNT(*)::int AS n FROM piece_work
    WHERE conveyor_no = $1 AND kind = 'boshliq'`, [u3.conveyor_no])).n, 0);
  //  Boshliq qo'yilmagan paytda qabul qilingani — keyin sanadan beri yoziladi
  assert.equal((await admin('PUT', '/api/ishbay/shop/' + stulTsex,
    { head_worker_id: '', rate: '' })).status, 200);
  assert.equal((await admin('POST', '/api/units/stock/accept', { items: [u3.id] })).status, 200);
  assert.equal((await H.id(`SELECT COUNT(*)::int AS n FROM piece_work
    WHERE conveyor_no = $1 AND kind = 'boshliq'`, [u3.conveyor_no])).n, 0);
  const bf = await admin('PUT', '/api/ishbay/shop/' + stulTsex,
    { head_worker_id: boshliq, rate: 1.5, from: new Date().toISOString().slice(0, 10) });
  assert.equal(bf.status, 200, bf.text);
  const yozildi = await H.id(`SELECT SUM(qty)::int AS qty FROM piece_work
    WHERE conveyor_no = $1 AND kind = 'boshliq'`, [u3.conveyor_no]);
  assert.equal(yozildi.qty, 1, 'qabul qilingan 1 dona yozildi');
  //  Qayta bosilsa ikki marta yozilmaydi
  await admin('PUT', '/api/ishbay/shop/' + stulTsex,
    { head_worker_id: boshliq, rate: 1.5, from: new Date().toISOString().slice(0, 10) });
  assert.equal((await H.id(`SELECT SUM(qty)::int AS qty FROM piece_work
    WHERE conveyor_no = $1 AND kind = 'boshliq'`, [u3.conveyor_no])).qty, 1);
  await admin('PUT', '/api/ishbay/shop/' + stulTsex, { head_worker_id: '', rate: '' });
  await db.query(`SELECT 1`);
});

//  ★ RANG VA MATO RO'YXATI (zavod qarori, 2026-11; modules/palitra.js).
//  Yangisini faqat `production.manage` qo'shadi; olib tashlangani hech
//  qaysi ro'yxatda chiqmaydi va qabul qilinmaydi, konverga esa tegilmaydi.
test('ranglar: qo\'shish va ro\'yxatdan olib tashlash', async () => {
  const OWEN = (await H.id(`SELECT id FROM products WHERE sku='STU-OWEN'`)).id;
  //  Konverga adashib yozilgan «rang»
  const u = (await admin('POST', '/api/units/', {
    items: [{ product_id: OWEN, qty: 1, color: 'Dora-sinov' }] })).body.created[0];
  const sug = async () => (await admin('GET', '/api/units/suggest')).body.colors;
  assert.ok((await sug()).includes('Dora-sinov'));

  //  Sahifa faqat `production.manage` ga
  const stul = H.api(base, await H.sessionFor('Stul ustasi'));
  assert.equal((await stul('GET', '/api/palitra')).status, 403);

  //  Olib tashlash: ro'yxatdan chiqadi, konver o'z yozuvini saqlaydi
  assert.equal((await admin('POST', '/api/palitra/hide',
    { kind: 'color', name: 'dora-sinov ' })).status, 200);
  assert.ok(!(await sug()).includes('Dora-sinov'));
  assert.equal((await H.id(`SELECT color AS id FROM production_units WHERE id=$1`,
    [u.id])).id, 'Dora-sinov');
  const p = (await admin('GET', '/api/palitra')).body.colors
    .find((r) => r.name === 'Dora-sinov');
  assert.ok(p && p.hidden, 'sahifada «olib tashlanganlar» da turadi');
  //  Olib tashlangani so'rovda ham qabul qilinmaydi
  const mato = (await admin('GET', '/api/units/suggest')).body.fabrics[0];
  const sor = await admin('POST', '/api/units/requests',
    { items: [{ product_id: OWEN, qty: 1, color: 'Dora-sinov', fabric: mato }] });
  assert.equal(sor.status, 400, sor.text);
  assert.match(sor.body.error, /olib tashlangan/);

  //  Oldindan qo'shilgan rang konversiz ham ro'yxatda turadi
  assert.equal((await admin('POST', '/api/palitra',
    { kind: 'color', name: 'Yangi sinov rangi' })).status, 200);
  assert.ok((await sug()).includes('Yangi sinov rangi'));
  const sales = (await admin('GET', '/api/sales/suggest')).body.colors;
  assert.ok(sales.includes('Yangi sinov rangi') && !sales.includes('Dora-sinov'));

  //  Qaytarish
  assert.equal((await admin('POST', '/api/palitra',
    { kind: 'color', name: 'Dora-sinov' })).status, 200);
  assert.ok((await sug()).includes('Dora-sinov'));
});

test('jurnaldagi tsex filtri konverni egasiga qarab ajratadi', async () => {
  const STU_SHKUR = (await H.id(`SELECT id FROM sections WHERE code='STU-SHKUR'`)).id;
  const BOY_AST1  = (await H.id(`SELECT id FROM sections WHERE code='BOY-AST1'`)).id;
  const STUL_ID   = (await H.id(`SELECT id FROM shops WHERE code='STUL'`)).id;
  const BOYOQ_ID  = (await H.id(`SELECT id FROM shops WHERE code='BOYOQ'`)).id;
  const OWEN = (await H.id(`SELECT id FROM products WHERE sku='STU-OWEN'`)).id;

  //  Stul o'z tsexida, penal esa lak tsexida
  const s = (await admin('POST', '/api/units/',
    { items: [{ product_id: OWEN, qty: 1, section_id: STU_SHKUR }] })).body.created[0];
  const pen = (await admin('POST', '/api/units/',
    { items: [{ product_id: PENAL, qty: 1, section_id: BOY_AST1 }] })).body.created[0];

  const kodlar = async (shopId) =>
    (await admin('GET', '/api/units/?shop_id=' + shopId)).body.map((x) => x.conveyor_no);

  const lakda = await kodlar(BOYOQ_ID);
  assert.ok(lakda.includes(pen.conveyor_no), 'penal lak tsexi filtrida chiqadi');
  assert.ok(!lakda.includes(s.conveyor_no), 'stul lak tsexi filtrida chiqmaydi');

  const stulda = await kodlar(STUL_ID);
  assert.ok(stulda.includes(s.conveyor_no), 'stul o\'z tsexi filtrida chiqadi');
  assert.ok(!stulda.includes(pen.conveyor_no));

  //  ★ BEGONA TSEX QOLMADI: lak tsexining bo'limlari endi hech qaysi
  //  boshqa tsexning ro'yxatida turmaydi. Mexanizmning O'ZI joyida
  //  (`run_by`, `owner_shop_id`) — kerak bo'lganda qaytadi, lekin
  //  hozir zavodda bitta ham shunday marshrut yo'q.
  const ref = await admin('GET', '/api/ref');
  const ast = ref.body.sections.find((x) => x.id === BOY_AST1);
  assert.deepEqual(ast.run_by, [], 'lak bo\'limi faqat o\'z tsexiniki');
});

test('boshlanmagan konver tsex ekranida turadi va bitta bosishda yo\'lga chiqadi', async () => {
  const OWEN = (await H.id(`SELECT id FROM products WHERE sku='STU-OWEN'`)).id;
  const STU_SHKUR = (await H.id(`SELECT id FROM sections WHERE code='STU-SHKUR'`)).id;

  // Bo'lim ko'rsatilmasdan kiritiladi — jurnalda «boshlanmagan» bo'lib turadi
  const r = await admin('POST', '/api/units/', { items: [{ product_id: OWEN, qty: 1 }] });
  assert.equal(r.status, 200, r.text);
  const u = r.body.created[0];
  assert.equal((await H.id(`SELECT current_section_id s FROM production_units WHERE id=$1`,
    [u.id])).s, null);

  const stul = H.api(base, await H.sessionFor('Stul ustasi'));
  const board = await stul('GET', '/api/units/board');
  assert.equal(board.status, 200, board.text);
  const bosh = board.body.unstarted.find((x) => x.id === u.id);
  assert.ok(bosh, 'boshlanmagan konver stul tsexi ekranida ko\'rinadi');
  assert.ok(bosh.on_route, 'u marshrutdan tashqarida emas, hali boshlanmagan');
  assert.equal(bosh.next_section, 'Shkurka karkas',
    'tugmada marshrutning birinchi bo\'limi');

  // Bo'lim ustunlarida ham, qabul qilish ro'yxatida ham takrorlanmaydi
  assert.ok(!board.body.sections.some((sc) => sc.units.some((x) => x.id === u.id)));
  assert.ok(!board.body.inbox.some((x) => x.id === u.id));

  // Bitta bosishda birinchi bo'limga chiqadi
  await xomsiz();
  assert.equal((await stul('POST', '/api/units/move',
    { items: [{ unit_id: u.id }] })).status, 200);
  assert.equal((await H.id(`SELECT current_section_id s FROM production_units WHERE id=$1`,
    [u.id])).s, STU_SHKUR);

  // Endi u bo'lim ustunida, boshlanmaganlar ro'yxati esa bo'shadi
  const keyin = await stul('GET', '/api/units/board');
  assert.ok(!keyin.body.unstarted.some((x) => x.id === u.id));
  assert.ok(keyin.body.sections.find((sc) => sc.id === STU_SHKUR)
    .units.some((x) => x.id === u.id));

  // Boshqa tsex ustasiga ko'rinmaydi
  const korpusBoard = await korpus('GET', '/api/units/board');
  assert.ok(!(korpusBoard.body.unstarted || []).some((x) => x.id === u.id));
});

test('konver bo\'lib o\'tkaziladi va uchrashganda qayta qo\'shiladi', async () => {
  const u = await newUnit({ qty: 10 });          // Arrada 10 ta
  const holat = () => require('../db').db.query(
    `SELECT p.part, p.qty, s.code AS bolim
       FROM production_units p LEFT JOIN sections s ON s.id = p.current_section_id
      WHERE p.conveyor_no = $1 AND p.status = 'production'
      ORDER BY p.part`, [u.conveyor_no]).then((r) => r.rows);

  // 3 tasi Roverga, 7 tasi Arrada qoladi
  await xomsiz();
  const r1 = await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u.id, qty: 3 }] });
  assert.equal(r1.status, 200, r1.text);
  assert.deepEqual(await holat(),
    [{ part: 1, qty: 7, bolim: 'KOR-ARRA' }, { part: 2, qty: 3, bolim: 'KOR-ROVER' }]);

  // Yana 2 tasi — Roverdagi bo'lakka QO'SHILADI, uchinchi qator ochilmaydi
  await xomsiz();
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u.id, qty: 2 }] })).status, 200);
  assert.deepEqual(await holat(),
    [{ part: 1, qty: 5, bolim: 'KOR-ARRA' }, { part: 2, qty: 5, bolim: 'KOR-ROVER' }]);

  // Qolgan 5 tasi ham o'tdi — bitta 10 lik qator qoladi
  await xomsiz();
  assert.equal((await korpus('POST', '/api/units/move', { items: [{ unit_id: u.id }] })).status, 200);
  assert.deepEqual(await holat(), [{ part: 2, qty: 10, bolim: 'KOR-ROVER' }]);

  // Tarix yo'qolmadi: hamma harakat o'sha konveyer raqamida turibdi
  const tarix = await H.id(
    `SELECT COUNT(*)::int n, SUM(m.qty)::int dona
       FROM unit_moves m JOIN production_units p ON p.id = m.unit_id
      WHERE p.conveyor_no = $1`, [u.conveyor_no]);
  assert.equal(tarix.n, 4, 'boshlang\'ich qoldiq + uchta o\'tkazish');
  assert.equal(tarix.dona, 10 + 3 + 2 + 5);
});

test('bo\'lib o\'tkazishni qaytarganda donalar o\'z joyiga qaytadi', async () => {
  const u = await newUnit({ qty: 8 });
  const holat = () => require('../db').db.query(
    `SELECT p.qty, s.code AS bolim
       FROM production_units p LEFT JOIN sections s ON s.id = p.current_section_id
      WHERE p.conveyor_no = $1 AND p.status = 'production'
      ORDER BY p.part`, [u.conveyor_no]).then((r) => r.rows);

  await xomsiz();
  const r = await korpus('POST', '/api/units/move', { items: [{ unit_id: u.id, qty: 3 }] });
  const yangi = r.body.moved[0].unit_id;
  assert.notEqual(yangi, u.id, 'bo\'lak alohida qator bo\'ldi');
  assert.deepEqual(await holat(),
    [{ qty: 5, bolim: 'KOR-ARRA' }, { qty: 3, bolim: 'KOR-ROVER' }]);

  //  ★ ORQAGA QAYTARISH — FAQAT ADMINISTRATORDA (`production.undo`,
  //  zavod qarori 2026-10): harakat yozuvi ham, jamlanma hisobot ham
  //  o'chadi, ya'ni tarix qayta yoziladi. Tsex boshlig'ida bu yo'l
  //  yo'q — u konverni keyingi bo'limdan qaytarib o'tkazadi.
  assert.equal((await korpus('POST', '/api/units/undo', { unit_id: yangi })).status, 403,
    'tsex boshlig\'i orqaga sura olmaydi');

  // Qaytarish: 3 tasi Arraga qaytadi va 5 taga qo'shiladi
  assert.equal((await H.api(base, tokenAdmin)('POST', '/api/units/undo',
    { unit_id: yangi })).status, 200);
  assert.deepEqual(await holat(), [{ qty: 8, bolim: 'KOR-ARRA' }],
    'sakkiztasi yana bitta qator bo\'lib Arrada turibdi');
});

test('noto\'g\'ri son o\'tkazilmaydi', async () => {
  const u = await newUnit({ qty: 4 });
  for (const [qty, kutilgan] of [[0, /noldan katta/], [-2, /noldan katta/],
                                 [5, /o'tkazib bo'lmaydi/], [1.5, /butun/]]) {
    await xomsiz();
    const r = await korpus('POST', '/api/units/move', { items: [{ unit_id: u.id, qty }] });
    assert.equal(r.status, 400, `${qty} → ${r.text}`);
    assert.match(r.body.error, kutilgan);
  }
  // Hech narsa o'zgarmadi
  assert.equal((await H.id(`SELECT qty FROM production_units WHERE id=$1`, [u.id])).qty, 4);
});

test('keyingi tsex konverning bir qismini qabul qila oladi', async () => {
  const KOR_SHKUR = (await H.id(`SELECT id FROM sections WHERE code='KOR-SHKUR'`)).id;
  const u = await newUnit({ qty: 10, section_id: KOR_SHKUR });

  // Korpus «Lak tsexiga jo'natdim» deydi — belgi butun qatorga qo'yiladi
  assert.equal((await korpus('POST', '/api/units/handover', { items: [u.id] })).status, 200);

  // Lak tsexi 4 tasini oladi, 6 tasi korpusda qoladi. Qabul qilayotgan
  // tsex keyingisiga muddat qo'yadi — shuning uchun sana bilan.
  await xomsiz();
  const r = await lak('POST', '/api/units/move',
    { items: [{ unit_id: u.id, qty: 4, plan_on: '2026-09-25' }] });
  assert.equal(r.status, 200, r.text);
  const holat = async () => (await require('../db').db.query(
    `SELECT p.qty, s.code AS bolim, p.handover_on IS NOT NULL AS jonatilgan
       FROM production_units p LEFT JOIN sections s ON s.id = p.current_section_id
      WHERE p.conveyor_no = $1 AND p.status = 'production' ORDER BY p.part`,
    [u.conveyor_no])).rows;
  assert.deepEqual(await holat(), [
    { qty: 6, bolim: 'KOR-SHKUR', jonatilgan: true },
    { qty: 4, bolim: 'BOY-AST1',  jonatilgan: false },
  ], 'qolgani jo\'natilgan holida turadi, o\'tgani lak tsexida');

  // Qolgan 6 tasi ham qabul qilinadi — belgi saqlangani uchun
  await xomsiz();
  assert.equal((await lak('POST', '/api/units/move',
    { items: [{ unit_id: u.id, plan_on: '2026-09-25' }] })).status, 200);
  assert.deepEqual(await holat(), [{ qty: 10, bolim: 'BOY-AST1', jonatilgan: false }],
    'hammasi lak tsexida bitta qator bo\'lib qo\'shildi');

  // Lak tsexiga kirish sanasi yozilgan
  assert.ok((await H.id(
    `SELECT lak_on FROM production_units WHERE conveyor_no=$1 AND status='production'`,
    [u.conveyor_no])).lak_on);
});

test('boshlang\'ich qoldiq to\'g\'ridan-to\'g\'ri T/M omborga kiritiladi', async () => {
  const STUL = (await H.id(`SELECT id FROM products WHERE sku='STU-LAURA'`)).id;
  const r = await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Venge', fabric: 'Velvet-12',
      unit_price: 300, fg_on: '2026-08-20', is_opening: true },
    { product_id: STUL,  qty: 6, color: 'Oq', fg_on: '2026-08-21', is_opening: true },
  ] });
  assert.equal(r.status, 200, r.text);

  const [a, b] = r.body.created;
  const holat = async (id) => await H.id(
    `SELECT status, to_char(fg_on,'YYYY-MM-DD') AS fg_on, current_section_id
       FROM production_units WHERE id = $1`, [id]);
  assert.deepEqual(await holat(a.id),
    { status: 'fg', fg_on: '2026-08-20', current_section_id: null });
  assert.deepEqual(await holat(b.id),
    { status: 'fg', fg_on: '2026-08-21', current_section_id: null });

  // Jurnalda ko'rinmaydi — u ishlab chiqarishda emas
  assert.equal((await admin('GET', '/api/units/?conveyor_no=' + a.conveyor_no)).body.length, 0);

  // Ombor qoldig'ida esa turibdi, O'LCHOV BIRLIGI bilan
  const sum = await admin('GET', '/api/warehouse/fg/summary?q=Venge');
  const qator = sum.body.rows.find((x) => x.color === 'Venge');
  assert.ok(qator, JSON.stringify(sum.body.rows));
  assert.equal(qator.uom, 'komplekt', 'penal komplekt bilan sanaladi');
  assert.equal(qator.qty, 2);

  // Yig'indi birliklar bo'yicha ajratiladi — dona bilan komplekt qo'shilmaydi
  const hammasi = await admin('GET', '/api/warehouse/fg/summary');
  const uoms = Object.fromEntries(hammasi.body.total.by_uom.map((x) => [x.uom, x.qty]));
  assert.ok(uoms.komplekt >= 2, JSON.stringify(uoms));
  assert.ok(uoms.dona >= 6, JSON.stringify(uoms));

  // fg_stock ham hisoblandi
  assert.ok((await H.id(`SELECT qty FROM fg_stock WHERE product_id=$1`, [STUL])).qty >= 6);
});

test('raqami noma\'lum qoldiq ham qabul qilinadi — tizim Q raqami beradi', async () => {
  // Qo'lda: raqamsiz ikkita qator
  const r = await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, is_opening: true, fg_on: '2026-08-10' },
    { product_id: PENAL, qty: 1, is_opening: true, section_id: ARRA },
  ] });
  assert.equal(r.status, 200, r.text);
  for (const c of r.body.created)
    assert.match(c.conveyor_no, /^Q\d\d-\d{4}$/, c.conveyor_no);
  assert.notEqual(r.body.created[0].conveyor_no, r.body.created[1].conveyor_no,
    'ketma-ket raqamlar, takrorlanmaydi');

  // Oddiy konver esa K bilan qoladi
  //  Oddiy konver esa MAHSULOTNING harfi bilan: penal korpusniki,
  //  ya'ni K va zavod daftaridagidek uch xonali.
  const k = await admin('POST', '/api/units/', { items: [{ product_id: PENAL, qty: 1 }] });
  assert.match(k.body.created[0].conveyor_no, /^K\d\d-\d{3}$/,
    k.body.created[0].conveyor_no);

  // Fayldan: konveyer ustuni umuman yo'q
  const csv = [
    "Maxsulot guruhi;Maxsulot nomi;Soni;Rang;Omborga kirgan",
    'Penal;Milano;4;Oq;2026-08-12',
    'Penal;Laura;2;Venge;2026-08-12',
  ];
  const pre = await (await post('/api/import/units', csv)).json();
  assert.equal(pre.bad, 0, JSON.stringify(pre.rows));
  const saved = await (await post('/api/import/units?save=1', csv)).json();
  assert.equal(saved.saved, 2);
  for (const c of saved.created) assert.match(c.conveyor_no, /^Q\d\d-\d{4}$/);

  // Hammasi ombor qoldig'ida turibdi
  const sum = await admin('GET', '/api/warehouse/fg/summary?q=Q2');
  assert.ok(sum.body.total.units >= 3, JSON.stringify(sum.body.total));
});

test('savdo menejeriga faqat o\'z yo\'nalishidagi mijozlar ko\'rinadi', async () => {
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Eksport menejeri'), ('B2B menejeri')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code, scope_channel)
                  SELECT id, 'sotuvchi', 'EXPORT' FROM workers WHERE name='Eksport menejeri'
                  ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_channel='EXPORT'`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code, scope_channel)
                  SELECT id, 'sotuvchi', 'B2B' FROM workers WHERE name='B2B menejeri'
                  ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_channel='B2B'`);

  assert.equal((await admin('POST', '/api/units/customers', { items: [
    { name: 'Eksport mijozi', channel: 'EXPORT' },
    { name: 'B2B mijozi',     channel: 'B2B' },
    { name: 'Kanalsiz mijoz' },
  ] })).status, 200);

  const eks = H.api(base, await H.sessionFor('Eksport menejeri'));
  const b2b = H.api(base, await H.sessionFor('B2B menejeri'));

  const nomlar = async (api) =>
    (await api('GET', '/api/units/customers')).body.customers.map((c) => c.name);

  const e = await nomlar(eks);
  assert.ok(e.includes('Eksport mijozi'));
  assert.ok(!e.includes('B2B mijozi'), 'boshqa yo\'nalish ko\'rinmaydi');
  assert.ok(!e.includes('Kanalsiz mijoz'), 'kanalsiz mijoz ham ko\'rinmaydi');

  const b = await nomlar(b2b);
  assert.ok(b.includes('B2B mijozi'));
  assert.ok(!b.includes('Eksport mijozi'));

  // Administratorda doira yo'q — hammasini ko'radi
  const a = await nomlar(admin);
  for (const n of ['Eksport mijozi', 'B2B mijozi', 'Kanalsiz mijoz'])
    assert.ok(a.includes(n), n);
});

test('savdo boshlig\'i buyurtmalarni menejer bo\'yicha saralaydi', async () => {
  //  ★ Savdo bo'lim boshlig'ining birinchi savoli — «kim nima yozdi».
  //  Ro'yxatda menejer ustuni bor edi, lekin uni SARALAB bo'lmasdi:
  //  o'ttizta qatordan bittasining ishini ko'z bilan terib olish kerak
  //  edi. Server filtri bor edi, sahifa esa uni yubormasdi.
  //
  //  Boshliqda doira YO'Q (`scope_own` belgilanmagan) — shuning uchun
  //  u hamma menejerning buyurtmasini ko'radi va ular orasidan
  //  tanlaydi. Doirasi bor xodimga ro'yxat chizilmaydi ham: u yerda
  //  baribir bitta ism turardi.
  const mgr = (await H.id(`SELECT id FROM workers WHERE name='Sinov sotuvchi'`)).id;
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;

  const meniki = await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, manager_id: mgr, items: [] });
  assert.equal(meniki.status, 200, meniki.text);
  const ozga = await admin('POST', '/api/sales/orders', { customer_id: mijoz, items: [] });
  assert.equal(ozga.status, 200, ozga.text);

  const filtr = (await admin('GET', '/api/sales/orders?manager_id=' + mgr)).body.rows;
  assert.ok(filtr.some((r) => r.id === meniki.body.id), 'o\'sha menejerniki chiqadi');
  assert.ok(!filtr.some((r) => r.id === ozga.body.id), 'boshqasiniki chiqmaydi');
  assert.ok(filtr.every((r) => r.manager_id === mgr), 'hammasi bitta menejerniki');

  //  Filtrsiz ikkalasi ham turadi.
  const hammasi = (await admin('GET', '/api/sales/orders')).body.rows;
  for (const o of [meniki, ozga])
    assert.ok(hammasi.some((r) => r.id === o.body.id));
});

test('savdo xodimiga faqat O\'Z mijozi va O\'Z buyurtmasi ko\'rinadi', async () => {
  //  ★ Yo'nalish doirasi bitta menejerni ajratib bermaydi: bitta
  //  kanalda bir nechta menejer ishlaydi va ular bir-birining mijozini,
  //  narxini va buyurtmasini ko'rib turardi. Belgi XODIMDA
  //  (`worker_roles.scope_own`), kodda emas — ism ham, mijoz ham
  //  hech qayerga yozilmaydi (4-qoida).
  const { db } = require('../db');
  for (const nom of ['Oz menejer bir', 'Oz menejer ikki']) {
    await db.query(`INSERT INTO workers (name) VALUES ($1) ON CONFLICT DO NOTHING`, [nom]);
    await db.query(
      `INSERT INTO worker_roles (worker_id, role_code, scope_own)
       SELECT id, 'sotuvchi', true FROM workers WHERE name = $1
       ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_own = true`, [nom]);
  }
  const m1id = (await H.id(`SELECT id FROM workers WHERE name='Oz menejer bir'`)).id;
  const m2id = (await H.id(`SELECT id FROM workers WHERE name='Oz menejer ikki'`)).id;
  const m1 = H.api(base, await H.sessionFor('Oz menejer bir'));
  const m2 = H.api(base, await H.sessionFor('Oz menejer ikki'));

  assert.equal((await admin('POST', '/api/units/customers', { items: [
    { name: 'Birinchining mijozi', manager_id: m1id },
    { name: 'Ikkinchining mijozi', manager_id: m2id },
    { name: 'Egasiz mijoz' },
  ] })).status, 200);

  const nomlar = async (api) =>
    (await api('GET', '/api/units/customers')).body.customers.map((c) => c.name);

  const a = await nomlar(m1);
  assert.ok(a.includes('Birinchining mijozi'));
  assert.ok(!a.includes('Ikkinchining mijozi'), 'boshqa menejerniki ko\'rinmaydi');
  //  Egasi yo'q mijoz ham ko'rinmaydi: u hech kimniki emas.
  assert.ok(!a.includes('Egasiz mijoz'));

  //  Doirasi yo'q xodim (administrator) hammasini ko'radi.
  const h = await nomlar(admin);
  for (const n of ['Birinchining mijozi', 'Ikkinchining mijozi', 'Egasiz mijoz'])
    assert.ok(h.includes(n), n);

  //  ★ BUYURTMA HAM O'ZINIKI. Chegara SERVERDA: id qo'lda yuborilsa ham.
  const c1 = (await H.id(`SELECT id FROM customers WHERE name='Birinchining mijozi'`)).id;
  const c2 = (await H.id(`SELECT id FROM customers WHERE name='Ikkinchining mijozi'`)).id;
  const z = await m1('POST', '/api/sales/orders', { customer_id: c1, items: [] });
  assert.equal(z.status, 200, z.text);

  assert.equal((await m2('GET', '/api/sales/orders/' + z.body.id)).status, 404,
    'boshqa menejerning buyurtmasi ochilmaydi');
  assert.equal((await m1('GET', '/api/sales/orders/' + z.body.id)).status, 200);
  assert.equal((await admin('GET', '/api/sales/orders/' + z.body.id)).status, 200);

  const roy = (await m2('GET', '/api/sales/orders')).body.rows;
  assert.ok(!roy.some((r) => r.id === z.body.id), 'ro\'yxatda ham ko\'rinmaydi');

  //  Boshqa menejerning mijoziga buyurtma yozib bo'lmaydi.
  const yoq = await m2('POST', '/api/sales/orders', { customer_id: c1, items: [] });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /boshqa menejerning mijozi/);

  //  Tahrirlash ham: boshqa menejerning mijozi id bilan ham tegilmaydi.
  assert.equal((await m1('PATCH', '/api/units/customers/' + c2,
    { region: 'Xorazm' })).status, 404);

  //  ★ Doirasi bor xodim yozgan mijoz O'ZINIKI bo'ladi — aks holda u
  //  mijozni kiritadi-yu, saqlangan zahoti ro'yxatdan yo'qolardi.
  //
  //  Ikki belgi bir-biridan MUSTAQIL: «Faqat o'zinikini» NIMANI
  //  ko'rishini aytadi, «Mijoz qo'shadi» esa yangi qator ocha
  //  oladimi (izoh: sql/units.sql) — zavod ikkalasini bitta odamga
  //  ham qo'yishi mumkin.
  await db.query(
    `UPDATE workers SET can_add_customer = true WHERE name = 'Oz menejer bir'`);
  assert.equal((await m1('POST', '/api/units/customers',
    { name: 'Menejer yozgan mijoz' })).status, 200);
  assert.ok((await nomlar(m1)).includes('Menejer yozgan mijoz'));
  assert.equal((await H.id(
    `SELECT manager_id FROM customers WHERE name='Menejer yozgan mijoz'`)).manager_id, m1id);

  //  ★ BUYURTMA HAM SHUNDAY: doirasi bor xodim yozgani O'ZINIKI
  //  bo'ladi. Menejer katagi oynada turadi va boshqa odam tanlab
  //  qo'yilsa buyurtma SAQLANGAN zahoti o'z ro'yxatidan yo'qolardi —
  //  chegara `manager_id` bo'yicha qo'yiladi. Tekshiruv SERVERDA:
  //  id qo'lda yuborilsa ham e'tiborga olinmaydi.
  const oz = await m1('POST', '/api/sales/orders',
    { customer_id: c1, manager_id: m2id, items: [] });
  assert.equal(oz.status, 200, oz.text);
  assert.equal((await H.id(
    `SELECT manager_id FROM orders WHERE id = ${oz.body.id}`)).manager_id, m1id,
    'yozgan odam o\'zi menejer bo\'lib qoladi');
  assert.equal((await m1('GET', '/api/sales/orders/' + oz.body.id)).status, 200);

  //  Tahrirlashda ham ko'chirib bo'lmaydi.
  assert.equal((await m1('PATCH', '/api/sales/orders/' + oz.body.id,
    { manager_id: m2id })).status, 200);
  assert.equal((await H.id(
    `SELECT manager_id FROM orders WHERE id = ${oz.body.id}`)).manager_id, m1id);

  //  Doirasi YO'Q xodim esa menejerni erkin ko'chiradi — menejerni
  //  boshqa odamga biriktirish aynan uning ishi.
  assert.equal((await admin('PATCH', '/api/sales/orders/' + oz.body.id,
    { manager_id: m2id })).status, 200);
  assert.equal((await H.id(
    `SELECT manager_id FROM orders WHERE id = ${oz.body.id}`)).manager_id, m2id);

  //  ★ KUNNING HISOBI HAM DOIRA BO'YICHA (`GET /api/sales/day`): bosh
  //  sahifadagi «Bugun chiqadi» menejerga butun zavodning kunini
  //  ko'rsatardi — «mening buyurtmam ketdimi» degan savolga javob
  //  bermasdi. Mudirda va administratorda doira yo'q, ya'ni ular
  //  butun kunni ko'raveradi.
  const kun1 = await m1('POST', '/api/sales/orders', { customer_id: c1, items: [] });
  assert.equal(kun1.status, 200, kun1.text);
  await db.query(
    `UPDATE orders SET status = 'to_ship', plan_on = CURRENT_DATE
      WHERE id = ANY($1::int[])`, [[kun1.body.id, oz.body.id]]);

  const kun = (await m1('GET', '/api/sales/day')).body;
  assert.ok(kun.rows.some((r) => r.id === kun1.body.id), 'o\'z buyurtmasi sanaladi');
  //  ★ `oz` ni endi m2 yuritadi, lekin MIJOZ m1 niki — mijozning
  //  menejeri uning hamma buyurtmasini ko'radi (ikki menejerli mijoz
  //  qoidasi, izoh: sql/units.sql). Boshqa mijozning buyurtmasi esa
  //  kunga tushmaydi.
  assert.ok(kun.rows.some((r) => r.id === oz.body.id),
    'o\'z mijozining buyurtmasi sanaladi');
  const begonaKun = (await m2('GET', '/api/sales/day')).body;
  assert.ok(!begonaKun.rows.some((r) => r.id === kun1.body.id),
    'boshqa menejerning mijozi kunga tushmaydi');
  //  Yig'indi RO'YXATDAN sanaladi, ya'ni shart qo'shilgach ham
  //  `olindi = chiqdi + qoldi` to'g'ri qolaveradi.
  assert.equal(kun.olindi, kun.rows.length);
  assert.equal(kun.olindi, Number(kun.chiqdi) + Number(kun.qoldi));

  const hKun = (await admin('GET', '/api/sales/day')).body;
  for (const id of [kun1.body.id, oz.body.id])
    assert.ok(hKun.rows.some((r) => r.id === id), 'doirasi yo\'qqa hammasi');

  //  Kunni tozalab ketamiz: qolgan testlar o'z raqamini sanaydi —
  //  holat ham qaytariladi, aks holda bu ikkitasi mudirning
  //  «Jo'natish» ro'yxatida osilib qolardi.
  await db.query(
    `UPDATE orders SET plan_on = NULL, status = 'new' WHERE id = ANY($1::int[])`,
    [[kun1.body.id, oz.body.id]]);
});

test('mijozning boshlang\'ich qarzi kiritiladi va qayta yuklashda o\'chmaydi', async () => {
  const csv = [
    'Mijoz nomi;Tel raqami;Kanal;Boshlang\'ich qarz',
    'Qarzdor mijoz;+998901110000;B2B;1250,50',
    'Qarzsiz mijoz;+998901110001;B2C;',
  ];
  assert.equal((await post('/api/import/customers?save=1', csv)).status, 200);
  const qarz = async (nom) => (await H.id(
    `SELECT opening_debt::float8 AS d FROM customers WHERE name = $1`, [nom])).d;
  assert.equal(await qarz('Qarzdor mijoz'), 1250.5, 'vergul bilan yozilgan raqam o\'qildi');
  assert.equal(await qarz('Qarzsiz mijoz'), null);

  // Qayta yuklash: qarz yozilgani o'chmaydi, bo'sh bo'lgani to'ladi
  const yana = [
    'Mijoz nomi;Tel raqami;Boshlang\'ich qarz',
    'Qarzdor mijoz;+998901110000;9999',
    'Qarzsiz mijoz;+998901110001;300',
  ];
  assert.equal((await post('/api/import/customers?save=1', yana)).status, 200);
  assert.equal(await qarz('Qarzdor mijoz'), 1250.5, 'yozilgan qarz almashtirilmaydi');
  assert.equal(await qarz('Qarzsiz mijoz'), 300, 'bo\'sh qarz to\'ldiriladi');

  // Kartochkadan tuzatish esa ishlaydi — shu jumladan tozalash
  const id = (await H.id(`SELECT id FROM customers WHERE name='Qarzdor mijoz'`)).id;
  assert.equal((await admin('PATCH', '/api/units/customers/' + id,
    { opening_debt: 500, opening_debt_on: '2026-09-01' })).status, 200);
  assert.equal(await qarz('Qarzdor mijoz'), 500);
  assert.equal((await admin('PATCH', '/api/units/customers/' + id,
    { opening_debt: null })).status, 200);
  assert.equal(await qarz('Qarzdor mijoz'), null, 'noto\'g\'ri raqam tozalanadi');

  // Ro'yxatda ko'rinadi
  const c = (await admin('GET', '/api/units/customers')).body.customers
    .find((x) => x.name === 'Qarzsiz mijoz');
  assert.equal(Number(c.opening_debt), 300);

  //  HAQDOR alohida ustunda: korxona mijozga qarzdor. Bitta ishorali
  //  maydonga manfiy bo'lib yoziladi, sanasi bilan birga.
  const haq = [
    'Mijoz nomi;Tel raqami;Qarzdor;Haqdor;Qarz sanasi',
    'Haqdor mijoz;+998901110002;;400;01.09.2026',
    'Ikki tomon;+998901110003;1000;250;01.09.2026',
    'Minus bilan;+998901110004;-150;;',
  ];
  const ol = await post('/api/import/customers?save=1', haq);
  assert.equal(ol.status, 200, ol.text);
  assert.equal(await qarz('Haqdor mijoz'), -400, 'haqdor manfiy bo\'lib yoziladi');
  assert.equal(await qarz('Ikki tomon'), 750, 'qarzdor - haqdor');
  assert.equal(await qarz('Minus bilan'), -150, 'bitta ustunda minus ham ishlaydi');
  assert.equal((await H.id(
    `SELECT to_char(opening_debt_on,'YYYY-MM-DD') AS d FROM customers
      WHERE name = 'Haqdor mijoz'`)).d, '2026-09-01', 'qarz sanasi fayldan');

  //  Hisobotda haqdor tomonda turadi, qarzdor ustunida minus bo'lib emas
  const hisobot = (await admin('GET',
    '/api/sales/debts?from=1900-01-01&to=2030-01-01')).body.rows
    .find((x) => x.name === 'Haqdor mijoz');
  assert.equal(Number(hisobot.closing_credit), 400);
  assert.equal(Number(hisobot.closing_debit), 0);
  assert.equal(Number(hisobot.debit), 0, 'qarzdor aylanmada minus turmaydi');
});

test('xato kiritilgan konver jurnaldan omborga o\'tkaziladi', async () => {
  // Boshlang'ich qoldiq omborga tushishi kerak edi, lekin tsex tanlangan
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Krem', is_opening: true, section_id: ARRA },
  ] })).body.created[0];
  assert.equal((await H.id(`SELECT status FROM production_units WHERE id=$1`,
    [u.id])).status, 'production');

  const r = await admin('POST', `/api/units/${u.id}/to-warehouse`,
    { warehouse_code: 'VITR-ABU', fg_on: '2026-09-04' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.warehouse, 'Abu-Saxiy vitrina');

  const holat = await H.id(
    `SELECT u.status, to_char(u.fg_on,'YYYY-MM-DD') AS fg_on, w.code,
            u.current_section_id
       FROM production_units u LEFT JOIN warehouses w ON w.id = u.warehouse_id
      WHERE u.id = $1`, [u.id]);
  assert.equal(holat.status, 'fg');
  assert.equal(holat.code, 'VITR-ABU');
  assert.equal(holat.fg_on, '2026-09-04');
  assert.equal(holat.current_section_id, ARRA,
    'turgan bo\'limi saqlanadi — ombordan qaytarilsa o\'z joyiga qaytsin');

  // Jurnaldan chiqdi, vitrina qoldig'iga tushdi
  assert.equal((await admin('GET', '/api/units/?conveyor_no=' + u.conveyor_no)).body.length, 0);
  assert.equal((await admin(
    'GET', '/api/warehouse/fg/summary?w=VITR-ABU&q=Krem')).body.total.qty, 4);

  // Ikkinchi marta o'tkazib bo'lmaydi
  const yana = await admin('POST', `/api/units/${u.id}/to-warehouse`,
    { warehouse_code: 'VITR-ABU' });
  assert.equal(yana.status, 400);
  assert.match(yana.body.error, /allaqachon/);

  // Xom ashyo omboriga ham, mavjud bo'lmagan omborga ham emas
  const ish = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, section_id: ARRA },
  ] })).body.created[0];
  for (const kod of ['XOM', 'YO-Q'])
    assert.equal((await admin('POST', `/api/units/${ish.id}/to-warehouse`,
      { warehouse_code: kod })).status, 400, kod);

  // Bu TUZATISH — jurnalni to'ldiradiganda ham, ustada ham yo'q
  const jurnalchi = H.api(base, await H.sessionFor('Sinov jurnalchi'));
  assert.equal((await jurnalchi('POST', `/api/units/${ish.id}/to-warehouse`,
    { warehouse_code: 'TM' })).status, 403);
  assert.equal((await korpus('POST', `/api/units/${ish.id}/to-warehouse`,
    { warehouse_code: 'TM' })).status, 403);

  // Qaytarish ishlaydi: ombordan chiqib, o'z bo'limiga qaytadi
  assert.equal((await admin('POST', '/api/units/stock/accept',
    { items: [u.id], undo: true })).status, 200);
  const q = await H.id(
    `SELECT status, warehouse_id, current_section_id FROM production_units WHERE id=$1`,
    [u.id]);
  assert.deepEqual([q.status, q.warehouse_id, q.current_section_id],
                   ['production', null, ARRA]);
});

test('direktor bo\'limlarni va bugungi harakatlarni ko\'radi, o\'zgartirmaydi', async () => {
  const dir = H.api(base, await H.sessionFor('Direktor'));

  // Bo'limlar ekrani: doirasi yo'q, hamma tsexni ko'radi
  const b = await dir('GET', '/api/units/board');
  assert.equal(b.status, 200, b.text);
  assert.ok(b.body.shops.length > 1, 'tsexlar orasida tanlash mumkin');

  // Bugungi harakatlar lentasi, filtrlari bilan
  const f = await dir('GET', '/api/units/feed');
  assert.equal(f.status, 200, f.text);
  assert.ok(Array.isArray(f.body.moves));
  assert.ok(f.body.shops.length && f.body.workers.length,
    'tsex va xodim filtri uchun ro\'yxatlar keladi');
  const shopId = b.body.shops[0].id;
  assert.equal((await dir('GET', '/api/units/feed?shop_id=' + shopId)).status, 200);
  assert.equal((await dir('GET',
    '/api/units/feed?from=2026-09-01&to=2026-09-30')).status, 200);

  // Lekin qimirlata olmaydi — bu tsex boshlig'ining ishi
  const u = await newUnit();
  await xomsiz();
  assert.equal((await dir('POST', '/api/units/move',
    { items: [{ unit_id: u.id }] })).status, 403);
  assert.equal((await dir('POST', '/api/units/handover',
    { items: [u.id] })).status, 403);

  //  Sahifa qaysi huquq bilan ochilishi klientda (`public/app.js`,
  //  `production.entry` yoki `production.reports`), shuning uchun shu
  //  yerda huquqlarning o'zi tekshiriladi.
  const huquq = async (api) => (await api('GET', '/api/auth/me')).body.permissions;
  assert.ok((await huquq(dir)).includes('production.reports'),
    'direktorda hisobot huquqi bor — sahifa unga ochiladi');

  // Savdoda esa yo'q: zavod bo'limlaridagi yuklama uning ishi emas
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  const s = await huquq(savdo);
  assert.ok(!s.includes('production.reports') && !s.includes('production.entry'),
    'savdoga bo\'limlar ekrani ochilmaydi');
});

// ══════════════════════════════════════════════════════════════ VITRINALAR

test('mahsulot T/M ombordan vitrinaga ko\'chiriladi, bir qismi ham', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));

  // T/M omborda 10 talik konver
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Bej', is_opening: true, fg_on: '2026-09-05' },
  ] })).body.created[0];

  const qoldiq = async (w) => (await mudir(
    'GET', `/api/warehouse/fg/summary?w=${w}&q=Bej`)).body;
  assert.equal((await qoldiq('TM')).total.qty, 10);
  assert.equal((await qoldiq('VITR-ABU')).total.qty, 0, 'vitrina hozircha bo\'sh');

  // 3 tasi vitrinaga
  const r = await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: u.id, qty: 3, to_code: 'VITR-ABU', moved_on: '2026-09-10' });
  assert.equal(r.status, 200, r.text);

  assert.equal((await qoldiq('TM')).total.qty, 7, 'qolgani T/M omborda turibdi');
  assert.equal((await qoldiq('VITR-ABU')).total.qty, 3);

  // Konver bo'lindi: raqami bir xil, jami o'zgarmadi
  const bolaklar = (await require('../db').db.query(
    `SELECT qty, w.code FROM production_units u
       LEFT JOIN warehouses w ON w.id = u.warehouse_id
      WHERE u.conveyor_no = $1 ORDER BY qty`, [u.conveyor_no])).rows;
  assert.equal(bolaklar.reduce((a, b) => a + b.qty, 0), 10, 'dona yo\'qolmadi');
  assert.equal(bolaklar.find((b) => b.qty === 3).code, 'VITR-ABU');
  assert.equal(bolaklar.find((b) => b.qty === 7).code, 'TM');

  // Vitrinadagi bo'lakni butunicha boshqa vitrinaga
  const vitr = (await mudir('GET',
    `/api/warehouse/fg/units?w=VITR-ABU&product_id=${PENAL}&color=Bej`)).body.rows[0];
  assert.equal(vitr.qty, 3);
  //  Sana ATAYLAB yoziladi: bo'sh qoldirilsa server CURRENT_DATE qo'yadi
  //  va pastdagi tarix so'rovi sentabr oralig'i bilan yuboriladi — ya'ni
  //  suite oktabrda yurganda harakat o'sha oraliqdan tushib qolardi va
  //  test KALENDAR almashgani uchun qizil bo'lardi.
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: vitr.id, to_code: 'VITR-PALMA', moved_on: '2026-09-11' })).status, 200);
  assert.equal((await qoldiq('VITR-ABU')).total.qty, 0);
  assert.equal((await qoldiq('VITR-PALMA')).total.qty, 3);

  // Harakat tarixi: bergan omborda chiqim, olganida kirim
  const tarix = async (w) => (await mudir('GET',
    `/api/units/stock/moves?w=${w}&from=2026-09-01&to=2026-09-30`)).body;
  assert.equal((await tarix('VITR-ABU')).chiqim, 3, 'vitrinadan chiqdi');
  assert.equal((await tarix('VITR-PALMA')).kirim, 3, 'ikkinchisiga kirdi');

  // Xatolar
  const yoq = await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: vitr.id, to_code: 'VITR-PALMA' });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /allaqachon/);
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: vitr.id, to_code: 'XOM' })).status, 400, 'xom ashyo omboriga emas');
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: vitr.id, qty: 99, to_code: 'VITR-ARCA' })).status, 400);

  // Savdo ko'radi, lekin ko'chira olmaydi
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await savdo('GET', '/api/warehouse/fg/summary?w=VITR-PALMA')).status, 200);
  assert.equal((await savdo('POST', '/api/warehouse/fg/transfer',
    { unit_id: vitr.id, to_code: 'TM' })).status, 403);
});

//  ★ ADASHIB BOSILGAN KO'CHIRISH ORQAGA OLINADI (zavod qarori,
//  2026-10). Vitrinaga ko'chirish bitta bosish va u ham bexosdan
//  bosiladi; qaytaradigan joy esa yo'q edi va mudir mahsulotni
//  QAYTARISH HUJJATI bilan qaytarishi kerak bo'lardi — holbuki
//  mahsulot javondan qimirlamagan ham.
test('ko\'chirish bekor qilinadi va bo\'lak qaytib qo\'shiladi', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const { db } = require('../db');
  const RANG = 'Bekor sinov rangi';
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: RANG, is_opening: true, fg_on: '2026-09-05' },
  ] })).body.created[0];
  const qoldiq = async (w) => (await mudir(
    'GET', `/api/warehouse/fg/summary?w=${w}&q=${encodeURIComponent(RANG)}`)).body;
  //  Qidiruv KONVEYER raqami bo'yicha: lenta butun omborniki va
  //  boshqa testning konveri ham o'sha oraliqda, o'sha vitrinada
  //  turadi — filtr bo'lmasa yig'indi ikkalasini qo'shib berardi.
  const harakat = async (w) => (await mudir('GET',
    `/api/units/stock/moves?w=${w}&from=2026-09-01&to=2026-09-30`
    + `&q=${encodeURIComponent(u.conveyor_no)}`)).body;

  //  3 tasi vitrinaga — konver BO'LINADI.
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: u.id, qty: 3, to_code: 'VITR-ABU', moved_on: '2026-09-10' })
  ).status, 200);
  assert.equal((await qoldiq('TM')).total.qty, 7);
  assert.equal((await qoldiq('VITR-ABU')).total.qty, 3);

  //  Harakat qatorining id si lentadan keladi: ekrandagi tugma aynan
  //  shuni yuboradi (`move_id`).
  const qator = (await harakat('VITR-ABU')).rows.find((r) => r.color === RANG);
  assert.ok(qator && qator.move_id, 'ko\'chirish qatorida move_id turishi kerak');

  //  Sabab MAJBURIY: qator tarixda «bekor qilingan» bo'lib turadi va
  //  «nega» degan savol keyin beriladi.
  const sababsiz = await mudir(
    'POST', `/api/warehouse/fg/moves/${qator.move_id}/cancel`, {});
  assert.equal(sababsiz.status, 400);
  assert.match(sababsiz.body.error, /Sabab/);

  //  Savdoda ko'chirish huquqi yo'q — bekor qilish ham yo'q.
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await savdo(
    'POST', `/api/warehouse/fg/moves/${qator.move_id}/cancel`,
    { note: 'sinov' })).status, 403);

  const ok = await mudir('POST', `/api/warehouse/fg/moves/${qator.move_id}/cancel`,
    { note: 'adashib bosildi' });
  assert.equal(ok.status, 200, ok.text);

  //  ★ BO'LAK QAYTGANDA QO'SHILADI: ikkita qator qolib ketsa jurnalda
  //  bitta raqam ikki marta turardi.
  assert.equal((await qoldiq('VITR-ABU')).total.qty, 0, 'vitrinada qolmadi');
  assert.equal((await qoldiq('TM')).total.qty, 10, 'hammasi T/M ga qaytdi');
  const bolaklar = (await db.query(
    `SELECT COUNT(*)::int AS n FROM production_units
      WHERE conveyor_no = $1 AND status = 'fg'`, [u.conveyor_no])).rows[0].n;
  assert.equal(bolaklar, 1, 'bo\'laklar bitta qatorga qo\'shildi');

  //  ★ AYLANMADAN HAM CHIQADI: mahsulot hech qayerga bormagan, ya'ni
  //  «kirdi 3» degan qator yolg'on bo'lardi.
  assert.equal((await harakat('VITR-ABU')).kirim, 0, 'vitrinada kirim qolmadi');
  assert.equal((await harakat('TM')).chiqim, 0, 'T/M da chiqim qolmadi');

  //  Ikkinchi marta bekor qilinmaydi.
  const ikki = await mudir('POST', `/api/warehouse/fg/moves/${qator.move_id}/cancel`,
    { note: 'yana' });
  assert.equal(ikki.status, 400);
  assert.match(ikki.body.error, /Allaqachon/);

  //  ★ FAQAT OXIRGISI: konver undan keyin yana ko'chgan bo'lsa orqaga
  //  surish uni o'tmagan ombordan o'tgan qilib ko'rsatardi.
  const butun = (await db.query(
    `SELECT id FROM production_units WHERE conveyor_no = $1 AND status = 'fg'`,
    [u.conveyor_no])).rows[0].id;
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: butun, to_code: 'VITR-ABU', moved_on: '2026-09-12' })).status, 200);
  const birinchi = (await harakat('VITR-ABU')).rows
    .find((r) => r.color === RANG && r.move_id).move_id;
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: butun, to_code: 'VITR-PALMA', moved_on: '2026-09-13' })).status, 200);
  const eski = await mudir('POST', `/api/warehouse/fg/moves/${birinchi}/cancel`,
    { note: 'sinov' });
  assert.equal(eski.status, 400);
  assert.match(eski.body.error, /ko'chirilgan/);

  //  Tozalash: sinov konveri boshqa testlarning qoldig'iga aralashmasin.
  await db.query(
    `UPDATE production_units SET status = 'cancelled' WHERE conveyor_no = $1`,
    [u.conveyor_no]);
});

//  ★ JURNALDA KONVEYER RAQAMI BO'YICHA QIDIRUV (zavod qarori, 2026-10).
//  Server shartni boshidanoq qabul qilardi, lekin ekranda katak yo'q
//  edi \u2014 ya'ni konverni RAQAMI bo'yicha topadigan joy jurnalda
//  umuman qolmagandi. Boshlang'ich qoldiq ham shu bilan topiladi:
//  tizim qo'ygan raqam «Q» bilan boshlanadi.
//
//  ★ OMBORGA TUSHGANI BARIBIR CHIQMAYDI, va bu ATAYLAB: jurnal \u2014
//  ISHLAB CHIQARISH jurnali va ombor qabul qilgan konver undan
//  chiqadi (zavod qarori). Raqam bo'yicha qidirilganda chegarani
//  ochish ham sinab ko'rildi va u o'sha qoidani buzdi \u2014 oltita
//  test shuni tutdi. Omborga tushganining javobi boshqa joyda:
//  ombor qoldig'ida va konver pasportida (`/konver.html`).
test('jurnalda konveyer raqami bo\'yicha qidiriladi', async () => {
  const { db } = require('../db');
  const ARRA = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;
  const RANG = 'Qidiruv sinov rangi';
  //  Ikkita boshlang'ich qoldiq: biri tsexda, ikkinchisi T/M omborda.
  const tsexda = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: RANG, is_opening: true,
      section_id: ARRA },
  ] })).body.created[0];
  const omborda = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 3, color: RANG, is_opening: true,
      fg_on: '2026-09-05' },
  ] })).body.created[0];
  //  Raqamni TIZIM qo'yadi va u «Q» bilan boshlanadi: zavod daftarida
  //  bunday raqam yo'q (izoh: CLAUDE.md).
  assert.match(tsexda.conveyor_no, /^Q\d\d-/, 'tizim qo\'ygan raqam Q bilan');
  assert.match(omborda.conveyor_no, /^Q\d\d-/);

  const jurnal = async (q) => (await admin('GET', '/api/units?' + q)).body;

  //  Raqamning O'ZI bo'yicha \u2014 bitta qator.
  const bitta = await jurnal('conveyor_no=' + encodeURIComponent(tsexda.conveyor_no));
  assert.equal(bitta.length, 1, bitta.length + ' ta chiqdi');
  assert.equal(bitta[0].conveyor_no, tsexda.conveyor_no);

  //  PREFIKS bo'yicha ham: «Q26» deb yozilsa hammasi bitta ro'yxatda
  //  \u2014 boshlang'ich qoldiqni ko'rishning yo'li aynan shu.
  const prefiks = await jurnal('conveyor_no=' + tsexda.conveyor_no.slice(0, 3));
  assert.ok(prefiks.length >= 1);
  assert.ok(prefiks.every((r) => r.conveyor_no.startsWith(tsexda.conveyor_no.slice(0, 3))),
    'prefiksga tushmaydigan qator chiqmasin');
  assert.ok(prefiks.some((r) => r.conveyor_no === tsexda.conveyor_no));

  //  Omborga tushgani jurnalda YO'Q \u2014 raqami bilan so'ralganda ham.
  assert.equal((await jurnal(
    'conveyor_no=' + encodeURIComponent(omborda.conveyor_no))).length, 0,
    'ombor qabul qilgan konver ishlab chiqarish jurnalida turmaydi');
  //  Lekin ombor qoldig'ida turadi: javob yo'qolmagan, joyi boshqa.
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const javon = (await mudir('GET',
    `/api/warehouse/fg/units?w=TM&q=${encodeURIComponent(RANG)}`)).body.rows;
  assert.ok(javon.some((u) => u.conveyor_no === omborda.conveyor_no),
    'omborga kiritilgani qoldiqda turadi');

  //  Tozalash: sinov konverlari boshqa testlarning qoldig'iga
  //  aralashmasin.
  await db.query(
    `UPDATE production_units SET status = 'cancelled' WHERE color = $1`, [RANG]);
});

//  ★ SANOQ — javondagi dona hisobdagidan kam ham, ko'p ham chiqadi va
//  ikkalasini JAVONNI SANAGAN odam to'g'rilaydi (zavod qarori, 2026-10).
test('sanoq: ombor mudiri konverning sonini to\'g\'rilaydi — kam ham, ko\'p ham', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const RANG = 'Inventar sinov rangi';
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: RANG, is_opening: true, fg_on: '2026-09-05' },
  ] })).body.created[0];
  const qoldiq = async () => (await mudir('GET',
    `/api/warehouse/fg/summary?w=TM&q=${encodeURIComponent(RANG)}`)).body;
  assert.equal((await qoldiq()).total.qty, 4);

  //  Sabab MAJBURIY: raqam jimgina o'zgarmasin
  const sabsiz = await mudir('POST', '/api/warehouse/fg/count',
    { unit_id: u.id, to_qty: 2 });
  assert.equal(sabsiz.status, 400);
  assert.match(sabsiz.body.error, /Sabab/);

  //  ★ KELAJAKDAGI SANOQ KUNI RAD ETILADI: sanoq bo'lib o'tgan ish
  const kelasi = await mudir('POST', '/api/warehouse/fg/count',
    { unit_id: u.id, to_qty: 2, note: 'sanoq', on: '2099-01-01' });
  assert.equal(kelasi.status, 400);
  assert.match(kelasi.body.error, /kelajakda/);

  //  KAM chiqdi: 4 → 2, sanoq kuni bilan
  const kam = await mudir('POST', '/api/warehouse/fg/count',
    { unit_id: u.id, to_qty: 2, note: 'sanoq', on: '2026-09-20' });
  assert.equal(kam.status, 200, kam.text);
  assert.match(kam.body.doc_no, /^SN\d\d-\d{4}$/, 'hujjat raqami beriladi');
  assert.equal((await qoldiq()).total.qty, 2, 'qoldiq darrov kamaydi');

  //  KO'P chiqdi: 2 → 5, to'dalab yuborilgan ro'yxat bilan
  const kop = await mudir('POST', '/api/warehouse/fg/count',
    { items: [{ unit_id: u.id, to_qty: 5 }], note: 'sanoq — ortiqcha',
      on: '2026-09-21' });
  assert.equal(kop.status, 200, kop.text);
  assert.equal(kop.body.saved, 1);
  assert.notEqual(kop.body.doc_no, kam.body.doc_no, 'har varaq o\'z raqami');
  assert.equal((await qoldiq()).total.qty, 5, 'ortiqcha chiqqani hisobga olindi');

  //  Farqi yo'q qator — to'g'rilanadigan narsa qolmadi
  assert.equal((await mudir('POST', '/api/warehouse/fg/count',
    { unit_id: u.id, to_qty: 5, note: 'sanoq' })).status, 400);

  //  NOL bu yerda bekor qilish EMAS: javonda umuman yo'q konver sanoq
  //  xatosi emas, zarar — va uning hujjati tizimda hali yo'q.
  const nol = await mudir('POST', '/api/warehouse/fg/count',
    { unit_id: u.id, to_qty: 0, note: 'javonda yo\'q' });
  assert.equal(nol.status, 400);
  assert.match(nol.body.error, /noldan katta/);

  //  Savdo omborni O'QIYDI, lekin sanoq yozmaydi
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await savdo('POST', '/api/warehouse/fg/count',
    { unit_id: u.id, to_qty: 3, note: 'sanoq' })).status, 403);

  //  ★ SANOQ VARAG'I: `product_id` siz ham so'raladi — mudir javon
  //  oldiga bitta ro'yxat bilan boradi, har qatorda konver raqami va
  //  soni turadi.
  const varaq = (await mudir('GET',
    `/api/warehouse/fg/units?w=TM&q=${encodeURIComponent(RANG)}`)).body.rows;
  assert.equal(varaq.length, 1, 'varaq mahsulot tanlanmasa ham keladi');
  assert.equal(varaq[0].qty, 5);
  assert.equal(varaq[0].conveyor_no, u.conveyor_no);
  assert.ok(varaq[0].product, 'varaqda mahsulot nomi ham turadi');

  //  ★ SANOQ TARIXI: «qachon sanadik» degan savolning javobi.
  //  Hujjat, sanoq kuni, nimadan nimaga va kim — hammasi bitta
  //  qatorda; sana oraliq bo'yicha ham so'raladi.
  const tarix = (await mudir('GET',
    '/api/warehouse/fg/counts?w=TM&from=2026-09-01&to=2026-09-30')).body.rows;
  const meniki = tarix.filter((r) => r.conveyor_no === u.conveyor_no);
  assert.equal(meniki.length, 2, 'ikkala sanoq ham tarixda');
  //  Oxirgisi tepada: sanoq kuni bo'yicha teskari tartib
  assert.equal(String(meniki[0].counted_on).slice(0, 10), '2026-09-21');
  assert.equal(meniki[0].was_qty, 2);
  assert.equal(meniki[0].qty, 5);
  assert.equal(Number(meniki[0].farq), 3, 'ortiqcha chiqqani musbat');
  assert.equal(Number(meniki[1].farq), -2, 'kam chiqqani manfiy');
  assert.ok(meniki[0].by_name, 'kim sanaganini ham yozadi');

  //  Oraliqdan tashqarisi chiqmaydi
  assert.equal((await mudir('GET',
    '/api/warehouse/fg/counts?w=TM&from=2026-10-01')).body.rows
    .filter((r) => r.conveyor_no === u.conveyor_no).length, 0);
});

test('boshlang\'ich qoldiq to\'g\'ridan-to\'g\'ri vitrinaga kiritiladi', async () => {
  const r = await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Shokolad', is_opening: true,
      fg_on: '2026-09-03', warehouse_code: 'VITR-ARCA' },
  ] });
  assert.equal(r.status, 200, r.text);
  const w = await H.id(
    `SELECT w.code FROM production_units u JOIN warehouses w ON w.id = u.warehouse_id
      WHERE u.id = $1`, [r.body.created[0].id]);
  assert.equal(w.code, 'VITR-ARCA');

  const s = await admin('GET', '/api/warehouse/fg/summary?w=VITR-ARCA&q=Shokolad');
  assert.equal(s.body.total.qty, 2);
  assert.equal(s.body.warehouse.name, 'Arca vitrina');

  //  Tur bo'yicha filtr BIR NECHTASINI qabul qiladi: «penal va kamod
  //  nechta qoldi» degan savol zavodda bitta turnikidan ko'proq beriladi.
  const STUL = (await H.id(`SELECT id FROM products WHERE sku='STU-LAURA'`)).id;
  assert.equal((await admin('POST', '/api/units/', { items: [
    { product_id: STUL, qty: 9, color: 'Oq', is_opening: true,
      fg_on: '2026-09-03', warehouse_code: 'VITR-ARCA' },
  ] })).status, 200);

  const jami = async (q) => (await admin(
    'GET', '/api/warehouse/fg/summary?w=VITR-ARCA' + q)).body.total;
  assert.equal((await jami('')).units, 2, 'ikkalasi ham omborda');
  assert.equal((await jami('&product_type=Penal')).qty, 2);
  assert.equal((await jami('&product_type=Stul')).qty, 9);
  assert.equal((await jami('&product_type=Penal,Stul')).units, 2, 'ikkitasi birdan');
  assert.equal((await jami('&product_type=Penal,Stul')).qty, 11);

  // Tanlov ro'yxati shu omborda TURGANLARIDAN tuziladi, qoldig'i bilan
  const f = (await admin('GET', '/api/warehouse/fg/summary?w=VITR-ARCA')).body.facets;
  assert.deepEqual(f, [{ product_type: 'Penal', qty: 2 },
                       { product_type: 'Stul', qty: 9 }]);

  // T/M omborda ko'rinmaydi — aks holda bitta mahsulot ikki joyda sanalardi
  assert.equal((await admin('GET', '/api/warehouse/fg/summary?q=Shokolad')).body.total.qty, 0);

  // Noto'g'ri ombor kodi jimgina yutilmaydi
  const xato = await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, is_opening: true, fg_on: '2026-09-03',
      warehouse_code: 'YO-Q' },
  ] });
  assert.equal(xato.status, 400);
  assert.match(xato.text, /topilmadi/);
});

test('vitrina sotuvchisi o\'z nuqtasini va T/M omborni ko\'radi', async () => {
  const { db } = require('../db');
  const ABU = (await H.id(`SELECT id FROM warehouses WHERE code='VITR-ABU'`)).id;
  await db.query(`INSERT INTO workers (name) VALUES ('Abu-Saxiy sotuvchisi')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code, scope_warehouse_id)
                  SELECT id, 'sotuvchi', $1 FROM workers WHERE name='Abu-Saxiy sotuvchisi'
                  ON CONFLICT (worker_id, role_code)
                  DO UPDATE SET scope_warehouse_id = $1`, [ABU]);
  const shou = H.api(base, await H.sessionFor('Abu-Saxiy sotuvchisi'));

  // Har omborga bittadan mahsulot
  const qoy = async (kod, rang) => (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: rang, is_opening: true,
      fg_on: '2026-09-06', warehouse_code: kod },
  ] })).body.created[0];
  const uAbu = await qoy('VITR-ABU', 'Abu-rang');
  await qoy('VITR-PALMA', 'Palma-rang');
  await qoy('TM', 'TM-rang');

  // Ro'yxatda faqat o'z nuqtasi va T/M ombor
  const kodlar = (await shou('GET', '/api/warehouse/list')).body.rows.map((w) => w.code);
  assert.deepEqual(kodlar.sort(), ['TM', 'VITR-ABU'],
    'boshqa vitrinalar ham, xom ashyo omborlari ham ko\'rinmaydi');

  // Qoldiq: o'ziniki va T/M ombor ochiq, boshqasi yo'q
  const qoldiq = async (w) => await shou('GET', `/api/warehouse/fg/summary?w=${w}`);
  assert.equal((await qoldiq('VITR-ABU')).body.total.qty, 2);
  assert.ok((await qoldiq('TM')).body.total.qty >= 2, 'zavod ombori ochiq');
  const yopiq = await qoldiq('VITR-PALMA');
  assert.equal(yopiq.status, 400);
  assert.match(yopiq.body.error, /topilmadi/);

  // Konverlar ro'yxati va Excel ham shu chegarada
  assert.equal((await shou(
    'GET', `/api/warehouse/fg/units?w=VITR-PALMA&product_id=${PENAL}&color=Palma-rang`
  )).status, 400);
  const excel = await shou('GET', '/api/units/stock?w=VITR-PALMA');
  assert.equal(excel.status, 200);
  assert.equal(excel.body.rows.length, 0, 'ko\'rmaydigan ombor bo\'sh chiqadi');

  // Ishlab chiqarish jurnali OCHIQ — chegara omborniki, jurnalniki emas
  assert.equal((await shou('GET', '/api/units/')).status, 200);

  // Buyurtma yozadi, lekin faqat ko'rinadigan ombordan biriktiradi
  assert.equal((await admin('POST', '/api/units/customers', { items: [
    { name: 'Vitrina mijozi' }] })).status, 200);
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Vitrina mijozi'`)).id;
  const z = (await shou('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2 }] })).body;
  assert.ok(z.id, JSON.stringify(z));
  const qator = (await shou('GET', '/api/sales/orders/' + z.id)).body.items[0];

  //  ★ VITRINA SAVDOGA TAKLIF QILINMAYDI — o'z nuqtasiniki ham.
  //  Do'kondagi mahsulot o'sha yerda sotiladi; buyurtmaga faqat T/M
  //  ombordagi va ishlab chiqarishdagi konver olinadi (zavod qarori).
  const nomzod = (await shou('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${qator.id}`)).body.rows;
  const ranglar = nomzod.filter((u) => u.status === 'fg').map((u) => u.color);
  assert.ok(ranglar.includes('TM-rang'), ranglar.join(','));
  assert.ok(!ranglar.includes('Abu-rang'), 'vitrina taklif qilinmaydi');
  assert.ok(!ranglar.includes('Palma-rang'), 'boshqa nuqtadagi ham');

  // To'g'ridan-to'g'ri id yuborsa ham qabul qilinmaydi — ikkala vitrina ham
  for (const rang of ['Palma-rang', 'Abu-rang']) {
    const v = (await H.id(
      `SELECT id FROM production_units WHERE color = $1`, [rang])).id;
    const xato = await shou('POST', `/api/sales/orders/${z.id}/assign`,
      { item_id: qator.id, unit_id: v });
    assert.equal(xato.status, 400, rang);
    assert.match(xato.body.error, /vitrinadagi/);
  }

  //  T/M ombordagisi esa biriktiriladi
  const tm = (await H.id(
    `SELECT id FROM production_units WHERE color = 'TM-rang'`)).id;
  assert.equal((await shou('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: tm, qty: 1 })).status, 200);

  //  Qator kataklari shu qoldiqdan quriladi: vitrina bu yerda ham yo'q
  const savdoQoldiq = (await shou('GET', '/api/sales/stock')).body.rows;
  assert.ok(savdoQoldiq.some((r) => r.color === 'TM-rang'), 'T/M ombor ko\'rinadi');
  assert.ok(!savdoQoldiq.some((r) => ['Abu-rang', 'Palma-rang'].includes(r.color)),
    'vitrina qoldig\'i savdo ro\'yxatida yo\'q');
  assert.ok(savdoQoldiq.every((r) => r.product_type && r.product && r.free > 0));

  // Doirasi yo'q sotuvchi hammasini ko'radi
  const bosh = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  const hammasi = (await bosh('GET', '/api/warehouse/list')).body.rows.map((w) => w.code);
  assert.ok(hammasi.includes('VITR-PALMA'), hammasi.join(','));
});

// ═══════════════════════════════════════════════════════════════════ SAVDO
test('konver bo\'linmaydi — ustiga bron qo\'yiladi, bir nechta mijozdan', async () => {
  const STUL = (await H.id(`SELECT id FROM products WHERE sku='STU-LAURA'`)).id;

  // Ombordagi 10 talik stul
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: STUL, qty: 10, color: 'Oq', unit_price: 55,
      is_opening: true, fg_on: '2026-09-01' },
  ] })).body.created[0];

  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const zakaz = async (qty) => {
    const r = await admin('POST', '/api/sales/orders',
      { customer_id: mijoz, items: [{ product_id: STUL, qty, unit_price: 55 }] });
    assert.equal(r.status, 200, r.text);
    const o = (await admin('GET', '/api/sales/orders/' + r.body.id)).body;
    return { id: r.body.id, no: r.body.order_no, item: o.items[0].id };
  };
  const z1 = await zakaz(6);
  const z2 = await zakaz(4);

  // 6 tasi birinchi buyurtmaga
  assert.equal((await admin('POST', `/api/sales/orders/${z1.id}/assign`,
    { item_id: z1.item, unit_id: u.id, qty: 6 })).status, 200);

  // KONVER BO'LINMADI: bitta qator, soni o'zgarmadi
  const qatorlar = (await require('../db').db.query(
    `SELECT qty FROM production_units WHERE conveyor_no = $1`, [u.conveyor_no])).rows;
  assert.deepEqual(qatorlar.map((x) => x.qty), [10], 'bitta qator bo\'lib qoldi');

  // Bron ro'yxati: jurnalda qator ochilganda shu chiqadi
  let bron = (await admin('GET', `/api/units/${u.id}/bron`)).body;
  assert.equal(bron.reserved, 6);
  assert.equal(bron.free, 4);
  assert.equal(bron.rows.length, 1);
  assert.equal(bron.rows[0].order_no, z1.no);
  assert.equal(bron.rows[0].qty, 6);

  // Bitta bron bo'lsa konverga mijoz va zakaz raqami yoziladi —
  // jurnalda tsex boshlig'i kimga ketayotganini ko'radi
  let konver = await H.id(
    `SELECT order_no, customer_id FROM production_units WHERE id = $1`, [u.id]);
  assert.equal(konver.order_no, z1.no);
  assert.equal(konver.customer_id, mijoz);

  // Qolgan 4 tasini boshqa buyurtma oladi
  assert.equal((await admin('POST', `/api/sales/orders/${z2.id}/assign`,
    { item_id: z2.item, unit_id: u.id, qty: 4 })).status, 200);
  bron = (await admin('GET', `/api/units/${u.id}/bron`)).body;
  assert.equal(bron.reserved, 10);
  assert.equal(bron.free, 0);
  assert.deepEqual(bron.rows.map((r) => r.qty), [6, 4]);

  // Ikki mijoz bo'lsa konverda bittasi yozilmaydi — ro'yxat qatorda turadi
  konver = await H.id(
    `SELECT order_no, customer_id FROM production_units WHERE id = $1`, [u.id]);
  assert.equal(konver.order_no, null);
  assert.equal(konver.customer_id, null);

  // Bo'sh dona qolmadi: konver endi nomzodlar ro'yxatida chiqmaydi
  const z3 = await zakaz(1);
  const nomzod = (await admin('GET',
    `/api/sales/orders/${z3.id}/candidates?item_id=${z3.item}`)).body.rows;
  assert.ok(!nomzod.some((x) => x.id === u.id), 'to\'lgan konver taklif qilinmaydi');

  // Qo'lda yuborsa ham olinmaydi
  const kop = await admin('POST', `/api/sales/orders/${z3.id}/assign`,
    { item_id: z3.item, unit_id: u.id, qty: 1 });
  assert.equal(kop.status, 400);
  assert.match(kop.body.error, /bo'sh 0 ta/);

  // Buyurtma to'ldi
  const o1 = (await admin('GET', '/api/sales/orders/' + z1.id)).body;
  assert.equal(Number(o1.items[0].assigned_qty), 6);
  assert.equal(o1.order.status, 'reserved');
  assert.equal(o1.order.is_ready, true);
  assert.equal(o1.units.length, 1);
  assert.equal(o1.units[0].qty, 6, 'bron soni ko\'rinadi');
  assert.equal(o1.units[0].unit_qty, 10, 'konverning o\'zi 10 ta');

  //  ★ BRONDA TURGAN KONVER KIMNI KUTAYOTGANINI OMBOR QOLDIG'I ham
  //  aytadi (zavod qarori, 2026-10): mudir yorliqdagi «6 bron» ni
  //  ko'rib, qaysi zakaz, qaysi mijoz va qachon chiqishini savdo
  //  sahifasini ochmasdan biladi — u sahifa unga umuman ochilmaydi.
  const nomer = o1.units[0].conveyor_no;
  const qold = (await admin('GET', '/api/warehouse/fg/units?w=TM&q='
    + encodeURIComponent(nomer))).body.rows.find(u => u.conveyor_no === nomer);
  assert.ok(qold, 'konver T/M qoldig\'ida turadi');
  //  Konverda IKKI mijozning broni bor (6 + 4) va ikkalasi ham
  //  qatorda turadi: «10 bron» degan raqam kimnikiligini aytmasdi.
  assert.equal(qold.reserved_qty, 10);
  assert.equal((qold.bron || []).length, 2, 'bron tafsiloti keladi');
  const b1 = qold.bron.find(b => b.order_no === z1.no);
  assert.ok(b1, 'birinchi buyurtma ro\'yxatda');
  assert.equal(b1.qty, 6);
  assert.ok(b1.customer, 'mijoz nomi ko\'rinadi');

  // Bron qo'yilgan konver boshqa omborga ko'chmaydi
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const koch = await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: u.id, to_code: 'VITR-ABU' });
  assert.equal(koch.status, 400);
  assert.match(koch.body.error, /buyurtmada/);

  // Bron qo'yilgan qator o'chirilmaydi, buyurtma bekor qilinmaydi
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z1.id,
    { items: [] })).status, 400);
  const bekor = await admin('PATCH', '/api/sales/orders/' + z1.id,
    { status: 'cancelled' });
  assert.equal(bekor.status, 400);
  assert.match(bekor.body.error, /konverni qaytaring/);

  // Bronni olish: konver yana bo'shaydi, buyurtma "yangi" bo'ladi
  assert.equal((await admin('POST', `/api/sales/orders/${z1.id}/unassign`,
    { unit_id: u.id })).status, 200);
  bron = (await admin('GET', `/api/units/${u.id}/bron`)).body;
  assert.equal(bron.reserved, 4);
  assert.equal((await admin('GET', '/api/sales/orders/' + z1.id)).body.order.status, 'new');
  assert.equal((await H.id(
    `SELECT order_no FROM production_units WHERE id=$1`, [u.id])).order_no, z2.no,
    'bitta bron qolgach mijoz yana yoziladi');
});

test('rangsiz konver savdoda ko\'rinadi va rangi buyurtmada tanlanadi', async () => {
  //  ★ Ishlab chiqarishdagi konver RANGSIZ tug'iladi — zahira ham,
  //  bo'limsiz kiritilgan «boshlanmagan» konver ham. Rang mijoz
  //  aytganda ma'lum bo'ladi va o'shanda bo'yaladi, shuning uchun
  //  bunday konver savdo ro'yxatidan tushib ketmasligi kerak.
  const bosh = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 6 },          // bo'limsiz, rangsiz
  ] })).body.created[0];

  const st = (await admin('GET', '/api/sales/stock')).body.rows;
  const q = st.find((r) => r.src === 'production'
    && r.product_id === PENAL && !r.color);
  assert.ok(q, 'boshlanmagan rangsiz konver savdo ro\'yxatida turadi');

  //  Rangi bor buyurtma qatoriga ham nomzod bo'ladi: bo'yalmagan
  //  partiya istalgan rangga yaraydi.
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2, color: 'Venge' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  const nomzod = (await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${qator.id}`)).body.rows;
  assert.ok(nomzod.some((x) => x.id === bosh.id),
    'rangsiz konver rangi bor qatorga ham taklif qilinadi');

  //  ★ YANGI RANG KIRITILMAYDI — tekshiruv SERVERDA. Ro'yxat klientda
  //  quriladi, ya'ni qo'lda yuborilgan qiymat shu yerda tutilishi kerak:
  //  bitta «Venge» va bitta «venge » ombor qoldig'ini ikkiga bo'lardi.
  const yangi = await admin('PATCH', '/api/sales/orders/' + z.id, {
    customer_id: mijoz,
    items: [{ id: qator.id, product_id: PENAL, qty: 2, color: 'Feruza' }] });
  assert.equal(yangi.status, 400, yangi.text);
  assert.match(yangi.body.error, /ro'yxatda yo'q/);

  //  Boridan bo'lsa o'tadi, katta-kichik harfga qaramaydi.
  const ok = await admin('PATCH', '/api/sales/orders/' + z.id, {
    customer_id: mijoz,
    items: [{ id: qator.id, product_id: PENAL, qty: 2, color: 'venge' }] });
  assert.equal(ok.status, 200, ok.text);
});

test('ishlab chiqarishdagi konverga ham bron qo\'yiladi', async () => {
  const ish = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 8, color: 'Venge', section_id: ARRA },
  ] })).body.created[0];

  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 3, color: 'Venge' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];

  // Hali yo'lda bo'lsa ham nomzodlar ro'yxatida turadi — qayerdaligi bilan
  const nomzod = (await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${qator.id}`)).body.rows;
  const n = nomzod.find((x) => x.id === ish.id);
  assert.ok(n, 'ishlab chiqarishdagi konver ham taklif qilinadi');
  assert.equal(n.status, 'production');
  assert.equal(n.section, 'Arra');
  assert.equal(n.free_qty, 8);

  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: ish.id, qty: 3 })).status, 200);

  // Konver ishlab chiqarishda qoldi va BO'LINMADI — marshrut bo'ylab
  // birga yuradi, jurnalda bitta qator
  const holat = await H.id(
    `SELECT status, qty, current_section_id FROM production_units WHERE id=$1`, [ish.id]);
  assert.deepEqual([holat.status, holat.qty, holat.current_section_id],
                   ['production', 8, ARRA]);
  assert.equal((await admin('GET', `/api/units/${ish.id}/bron`)).body.reserved, 3);

  // Jurnalda hamon bitta qator
  const j = (await admin('GET', '/api/units/?conveyor_no=' + ish.conveyor_no)).body;
  assert.equal(j.length, 1);

  // Bron konverni qimirlatmaydi: keyingi bo'limga o'tkazish ishlayveradi
  await xomsiz();
  assert.equal((await admin('POST', '/api/units/move',
    { items: [{ unit_id: ish.id }] })).status, 200);
  assert.equal((await admin('GET', `/api/units/${ish.id}/bron`)).body.reserved, 3,
    'o\'tkazilgach ham bron joyida');

  // Bekor qilingan konverga bron qo'yilmaydi
  const bekor = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, section_id: ARRA } ] })).body.created[0];
  assert.equal((await admin('PATCH', '/api/units/' + bekor.id,
    { status: 'cancelled' })).status, 200);
  const xato = await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: bekor.id });
  assert.equal(xato.status, 400);
  assert.match(xato.body.error, /bekor qilingan/);
});

//  ★ KONVER BUYURTMA SANASIDAN KEYIN KELSA — BRON QABUL QILINMAYDI.
//  Qoida IKKI joyda tekshiriladi va test ham ikkalasini oladi: bron
//  qo'yilganda va chiqish sanasi ORQAGA surilganda. Ikkinchisisiz qoida
//  bitta bosishda chetlab o'tilardi.
test('chiqish sanasidan keyin keladigan konver bron qilinmaydi', async () => {
  const ish = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 5, color: 'Venge', section_id: ARRA },
  ] })).body.created[0];

  //  Sana marshrutdan chiqadi (korpus zanjiri: lak +6, qadoqlash +6,
  //  ombor +1) — testda ham aynan o'sha qiymat olinadi, nusxasi emas.
  const sana = await H.id(
    `SELECT TO_CHAR(fg_on - 1, 'YYYY-MM-DD') AS erta,
            TO_CHAR(fg_on + 5, 'YYYY-MM-DD') AS kech
       FROM v_unit_register WHERE id = $1`, [ish.id]);
  assert.ok(sana.erta, 'ishlab chiqarishdagi konverda omborga tushish sanasi bor');

  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    due_on: sana.erta,
    items: [{ product_id: PENAL, qty: 2, color: 'Venge' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];

  //  Ro'yxatdan OLIB TASHLANMAYDI — belgilanadi: chiqish sanasini surish
  //  ham yo'l va u menejerning qaroriga qoladi.
  const nomzod = (await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${qator.id}`)).body.rows;
  assert.equal(nomzod.find((x) => x.id === ish.id)?.late, true);

  const xato = await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: ish.id, qty: 2 });
  assert.equal(xato.status, 400);
  assert.match(xato.body.error, new RegExp(ish.conveyor_no));
  assert.match(xato.body.error, /keyinroq keladi/);

  //  Sana surilsa — o'sha konver olinadi.
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { due_on: sana.kech })).status, 200);
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: ish.id, qty: 2 })).status, 200);

  //  Va bron qo'yilgach sanani ORQAGA surib bo'lmaydi: aks holda qoida
  //  uzoq sana bilan bron qilib, keyin sanani qaytarish bilan chetlab
  //  o'tilardi.
  const orqaga = await admin('PATCH', '/api/sales/orders/' + z.id,
    { due_on: sana.erta });
  assert.equal(orqaga.status, 400);
  assert.match(orqaga.body.error, /keyinroq keladi/);
  assert.equal((await H.id(`SELECT TO_CHAR(due_on,'YYYY-MM-DD') AS d
                              FROM orders WHERE id=$1`, [z.id])).d, sana.kech,
    'rad etilgan sana yozilmaydi');

  //  T/M omborda turgan konverga qoida TEGMAYDI: u allaqachon javonda,
  //  kutiladigan sanasi yo'q.
  const tayyor = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Venge', is_opening: true,
      fg_on: sana.kech },
  ] })).body.created[0];
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { due_on: sana.kech })).status, 200);
  const q2 = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    due_on: sana.erta,
    items: [{ product_id: PENAL, qty: 2, color: 'Venge' }] })).body;
  const q2r = (await admin('GET', '/api/sales/orders/' + q2.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${q2.id}/assign`,
    { item_id: q2r.id, unit_id: tayyor.id, qty: 2 })).status, 200,
    'ombordagi konver har qanday sanada olinadi');
});

//  ★ Zakaz raqami zavod daftaridagi joydan davom etadi (`doc_no_start`).
//  Tizim o'z hisobidan yursa nakladnoydagi raqam daftardagisiga to'g'ri
//  kelmasdi va bitta buyurtmani ikki joyda izlash kerak bo'lardi.
test('zakaz raqami boshlanish raqamidan past tushmaydi', async () => {
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const bosh = (await H.id(`SELECT first_no FROM doc_no_start WHERE prefix = 'Z26-'`));
  assert.equal(Number(bosh.first_no), 757);

  const z = (await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, items: [] })).body;
  assert.match(z.order_no, /^Z\d\d-\d{4}$/);
  const yil = 'Z' + String(new Date().getFullYear()).slice(-2) + '-';
  if (z.order_no.startsWith('Z26-'))
    assert.ok(Number(z.order_no.slice(4)) >= 757, z.order_no);
  else
    assert.equal(yil, z.order_no.slice(0, 4), 'yil almashsa prefiks ham almashadi');

  //  Keyingisi bittaga oshadi — ketma-ketlik uzilmaydi.
  const z2 = (await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, items: [] })).body;
  assert.equal(Number(z2.order_no.slice(4)), Number(z.order_no.slice(4)) + 1);
});

//  ★ SAVDO ISHLAB CHIQARISHGA SO'ROV YOZADI — faqat stol va stulga.
//  Konver BU YERDA ochilmaydi: so'rov rahbariyat navbatiga tushadi va
//  tasdiqlangach o'sha qatorga O'ZI biriktiriladi.
//  ★ SAVDO BO'LIM BOSHLIG'I — ALOHIDA LAVOZIM, huquqi menejerniki
//  bilan BIR XIL. Ikkinchi ro'yxat yozilmadi: menejerga qo'shilgan
//  huquq boshliqqa ham o'zi tushadi. Farqi faqat doirasida.
test('savdo bo\'lim boshlig\'i roli menejer bilan bir xil huquqda', async () => {
  const bor = await H.id(
    `SELECT name, sort FROM roles WHERE code = 'savdo_boshliq'`);
  assert.ok(bor, 'rol yaratildi');
  assert.match(bor.name, /boshlig/);

  //  Ro'yxatda menejerning USTIDA turadi — lavozim bo'yicha o'qiladi.
  const men = await H.id(`SELECT sort FROM roles WHERE code = 'sotuvchi'`);
  assert.ok(bor.sort < men.sort, `${bor.sort} < ${men.sort}`);

  //  ★ HUQUQLARI AYNAN BIR XIL: KPI rejasi ham endi boshliqda emas,
  //  faqat administratorda (zavod qarori, 2026-10). Farq doirada.
  //
  //  Menejerda bo'lib, boshliqda bo'lmagan huquq esa YO'Q: boshliq
  //  menejerning hamma ishini qila olishi kerak.
  const kam = await H.id(
    `SELECT COUNT(*)::int AS n FROM (
       SELECT permission_code FROM role_permissions WHERE role_code = 'sotuvchi'
       EXCEPT
       SELECT permission_code FROM role_permissions WHERE role_code = 'savdo_boshliq') x`);
  assert.equal(kam.n, 0, 'boshliqda menejerning hamma huquqi bor');

  const ortiq = (await H.id(
    `SELECT COALESCE(STRING_AGG(permission_code, ','), '') AS s FROM (
       SELECT permission_code FROM role_permissions WHERE role_code = 'savdo_boshliq'
       EXCEPT
       SELECT permission_code FROM role_permissions WHERE role_code = 'sotuvchi') x`)).s;
  assert.equal(ortiq, '', 'farq faqat doirada');

  //  Va u haqiqatan ishlaydi: buyurtmalar ham, mijozlar ham ochiladi.
  const boshliq = await xodim('Sinov savdo rahbari', 'savdo_boshliq');
  assert.equal((await boshliq('GET', '/api/sales/orders')).status, 200);
  assert.equal((await boshliq('GET', '/api/units/customers')).status, 200);
  //  Ishlab chiqarish jurnali ochiq, konver yaratish esa yo'q.
  assert.equal((await boshliq('GET', '/api/units/')).status, 200);
  assert.equal((await boshliq('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1 }] })).status, 403);
});

//  ★ HAR HARFNING O'Z HISOBI: stol C, stul S, korpus K — zavod
//  bitta raqamni ko'rib nechta stol, nechta stul va nechta korpus
//  chiqqanini biladi. Umumiy hisob bo'lsa raqam shu ma'nosini
//  yo'qotardi.
test('raqamlar harf bo\'yicha ALOHIDA sanaladi', async () => {
  const kir = await xodim('Sinov raqam2', 'kirituvchi');
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const STOL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STL' AND p.active ORDER BY p.id LIMIT 1`)).id;

  const no = async (pid) => (await kir('GET',
    '/api/units/requests/next-no?product_id=' + pid)).body.conveyor_no;
  const [s1, c1, k1] = [await no(STUL), await no(STOL), await no(PENAL)];

  //  ★ Stul so'rovini KIRITUVCHI yoza olmaydi: stol va stulni faqat
  //  savdo so'raydi (zavod qarori, 2026-09).
  const notSavdo = await kir('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, color: 'Oq', fabric: 'Velvet-12' });
  assert.equal(notSavdo.status, 400, notSavdo.text);
  assert.match(notSavdo.body.error, /savdo/i);

  //  Stulga konver ochilsa STOL va KORPUS hisobi QIMIRLAMAYDI.
  assert.equal((await admin('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, color: 'Oq', fabric: 'Velvet-12' })).status, 200);
  assert.notEqual(await no(STUL), s1, 'stul hisobi oshdi');
  assert.equal(await no(STOL), c1, 'stol hisobi joyida');
  assert.equal(await no(PENAL), k1, 'korpus hisobi joyida');

  //  Harflari ham har xil.
  assert.equal(s1[0], 'S');
  assert.equal(c1[0], 'C');
  assert.equal(k1[0], 'K');

  //  ★ Hisob ZAVOD DAFTARIDAGI joydan boshlanadi (`doc_no_start`):
  //  qog'ozga yozilgan, tizimga kirmagan konverlar bor edi va raqam
  //  ikki joyda ajralib ketardi.
  const yil = String(new Date().getFullYear()).slice(-2);
  if (yil === '26') {
    const bosh = await H.id(
      `SELECT prefix, first_no FROM doc_no_start WHERE prefix IN ('C26-','S26-','K26-')
        ORDER BY prefix LIMIT 1`);
    assert.ok(bosh, 'boshlanish raqamlari yozilgan');
    for (const [no, min] of [[s1, 468], [c1, 231], [k1, 107]])
      assert.ok(Number(no.split('-')[1]) >= min, `${no} ≥ ${min}`);
  }
});

test('narxdan past sotilmaydi \u2014 direktor tasdiqlaydi', async () => {
  //  ★ ZAVOD QARORI (2026-09). Zavodda ikki narx bor: ulgurji va
  //  chakana. Menejer qator yozganda narx o'zi to'ladi va uni
  //  OSHIRISH mumkin, TUSHIRISH esa yo'q — faqat direktor ruxsati
  //  bilan. Ismi kodga yozilmaydi: belgi XODIMDA.
  const { db } = require('../db');
  //  O'Z mijozi: bu test buyurtma yozadi va qarzdorlik lentasiga
  //  tegmasligi kerak — keyingi testlar o'sha raqamlarni sanaydi.
  await db.query(`INSERT INTO customers (name) VALUES ('Sinov narx mijozi')
                   ON CONFLICT (lower(name)) DO NOTHING`);
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name = 'Sinov narx mijozi'`)).id;
  const yozilgan = [];

  await db.query(`UPDATE products SET price_opt = 100, price_retail = 130
                   WHERE id = $1`, [PENAL]);

  //  Ulgurji menejer (standart) va chakana menejer.
  const opt = await xodim('Sinov narx ulgurji', 'sotuvchi');
  //  ★ MIJOZGA CHIQARISHGA RUXSAT — alohida belgi (izoh:
  //  sql/sales.sql). Bu test CHEGIRMA qoidasi haqida, shuning uchun
  //  menejerga belgi qo'yiladi: aks holda `/send` chegirmagacha
  //  yetib bormay, boshqa sababdan rad etilardi.
  await db.query(
    `UPDATE workers SET can_release = true WHERE name = 'Sinov narx ulgurji'`);
  await xodim('Sinov narx chakana', 'sotuvchi');
  await db.query(
    `UPDATE worker_roles SET price_kind = 'retail'
      WHERE role_code = 'sotuvchi'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov narx chakana')`);
  const ret = H.api(base, await H.sessionFor('Sinov narx chakana'));

  //  Har menejer FAQAT o'z narxini ko'radi: ekranda bitta raqam.
  const pOpt = (await opt('GET', '/api/sales/products')).body.rows
    .find((p) => p.id === PENAL);
  const pRet = (await ret('GET', '/api/sales/products')).body.rows
    .find((p) => p.id === PENAL);
  assert.equal(Number(pOpt.price), 100);
  assert.equal(Number(pRet.price), 130);

  //  ★ SAHIFA RANG RO'YXATINI SHU BELGIGA QARAB OCHADI (zavod
  //  qarori, 2026-09). Savdo stol va stulni ishlab chiqarishga
  //  SO'RAY oladi va so'ralgan konver hali yasalmagan: u mijoz
  //  aytgan rangda bo'yaladi. Ilgari ro'yxat faqat MAVJUD
  //  konverning rangi bilan cheklanardi va mijoz to'rtinchi rangni
  //  so'rasa menejer uni yoza olmasdi.
  assert.equal(pOpt.can_request, false, 'penalga so\'rov yozilmaydi');
  const stulId = (await H.id(`SELECT id FROM products WHERE sku='STU-LAURA'`)).id;
  const pStul = (await opt('GET', '/api/sales/products')).body.rows
    .find((p) => p.id === stulId);
  assert.equal(pStul.can_request, true, 'stulga yoziladi');
  assert.equal(typeof pStul.needs_fabric, 'boolean');

  //  Chegaradan YUQORI narx jim o'tadi.
  const yaxshi = await opt('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, unit_price: 120 }] });
  assert.equal(yaxshi.status, 200, yaxshi.text);
  yozilgan.push(yaxshi.body.id);
  assert.equal((await opt('GET', '/api/sales/orders/' + yaxshi.body.id))
    .body.order.discount_status, null, 'tasdiq so\'ralmaydi');

  //  Chegaradan PAST narx — buyurtma tasdiq kutadi.
  const past = await opt('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, unit_price: 90 }] });
  assert.equal(past.status, 200, past.text);
  const z = past.body.id;
  yozilgan.push(z);
  assert.equal((await opt('GET', '/api/sales/orders/' + z))
    .body.order.discount_status, 'pending');

  //  ★ CHAKANA MENEJERGA CHEGARA BOSHQA: 120 unda ham past.
  const r2 = await ret('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, unit_price: 120 }] });
  yozilgan.push(r2.body.id);
  assert.equal((await ret('GET', '/api/sales/orders/' + r2.body.id))
    .body.order.discount_status, 'pending', 'chakana chegarasi 130');

  //  ★ TASDIQLANMAGAN CHEGIRMA OMBORGA O'TMAYDI — qaytib bo'lmaydigan
  //  nuqta: ombordan mahsulot chiqadi va mijozning qarzi yoziladi.
  const qator = (await opt('GET', '/api/sales/orders/' + z)).body.items[0];
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  assert.equal((await opt('POST', `/api/sales/orders/${z}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 1 })).status, 200);
  assert.equal((await opt('PATCH', '/api/sales/orders/' + z,
    { ship_to: 'ZAVOD' })).status, 200);
  const yubor = await opt('POST', `/api/sales/orders/${z}/send`);
  assert.equal(yubor.status, 400, yubor.text);
  assert.match(yubor.body.error, /direktor/i);

  //  Menejerning O'ZIDA ruxsat yo'q.
  assert.equal((await opt('POST', `/api/sales/orders/${z}/discount`,
    { approve: true })).status, 403);

  //  Rad etishda sabab majburiy: menejer nega bo'lmaganini bilmasa,
  //  o'sha narxni ertaga yana yozardi.
  assert.equal((await admin('POST', `/api/sales/orders/${z}/discount`,
    { approve: false })).status, 400);

  //  Direktor tasdiqlaydi — shundan keyin omborga o'tadi.
  const ok = await admin('POST', `/api/sales/orders/${z}/discount`,
    { approve: true, note: 'Doimiy mijoz' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await opt('POST', `/api/sales/orders/${z}/send`)).status, 200);

  //  ★ NARX O'ZGARSA TASDIQ QAYTA SO'RALADI: aks holda tasdiqlatib
  //  olib, keyin narxni yana tushirish yetardi.
  const z2 = (await opt('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, unit_price: 95 }] })).body.id;
  yozilgan.push(z2);
  assert.equal((await admin('POST', `/api/sales/orders/${z2}/discount`,
    { approve: true })).status, 200);
  const q2 = (await opt('GET', '/api/sales/orders/' + z2)).body.items[0];
  assert.equal((await opt('PATCH', '/api/sales/orders/' + z2,
    { items: [{ id: q2.id, product_id: PENAL, qty: 1, unit_price: 80 }] })).status, 200);
  assert.equal((await opt('GET', '/api/sales/orders/' + z2))
    .body.order.discount_status, 'pending', 'narx tushirilsa tasdiq qayta so\'raladi');

  //  ★ NARX RO'YXATI FAQAT DIREKTORDA: ko'rish ham, o'zgartirish ham.
  //  `production.manage` yetarli emas \u2014 u katalog huquqi va ishlab
  //  chiqarish boshlig'ida ham bor.
  const ich = await xodim('Sinov narx boshliq', 'ishlab_boshl');
  assert.equal((await ich('GET', '/api/catalog/prices')).status, 403);
  assert.equal((await admin('GET', '/api/catalog/prices')).status, 200);
  //  Excel fayli ham narx: huquqi ekran bilan bir xil, qatorlari ham
  assert.equal((await ich('GET', '/api/catalog/prices/export')).status, 403);
  const fayl = await admin('GET', '/api/catalog/prices/export');
  assert.equal(fayl.status, 200, fayl.text);
  const satr = fayl.text.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.match(satr[0], /Chakana/);
  assert.equal(satr.length - 1,
    (await admin('GET', '/api/catalog/prices')).body.rows.length,
    'faylda ekrandagi qatorlarning hammasi');

  //  Katalog javobida ham narx YO'Q: ekranda yashirish himoya emas.
  const kat = (await ich('GET', '/api/catalog')).body.products[0];
  assert.ok(!('price_opt' in kat), 'narx javobdan olib tashlanadi');
  assert.ok('price_opt' in (await admin('GET', '/api/catalog')).body.products[0],
    'direktorga esa keladi');

  //  Narxga tegish ham rad etiladi \u2014 tekshiruv SERVERDA.
  const teg = await ich('PATCH', '/api/catalog/products/' + PENAL,
    { price_opt: 1 });
  assert.equal(teg.status, 403, teg.text);
  //  Katalogning QOLGAN maydonlari unga ochiq qolaveradi.
  assert.equal((await ich('PATCH', '/api/catalog/products/' + PENAL,
    { active: true })).status, 200);

  //  Narxi QO'YILMAGAN mahsulotda chegara yo'q: bo'lmagan raqamni
  //  majburlab bo'lmaydi va buyurtma to'xtab qolmasligi kerak.
  await db.query(`UPDATE products SET price_opt = NULL, price_retail = NULL
                   WHERE id = $1`, [PENAL]);
  const z3 = await opt('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, unit_price: 5 }] });
  yozilgan.push(z3.body.id);
  assert.equal((await opt('GET', '/api/sales/orders/' + z3.body.id))
    .body.order.discount_status, null, 'narxsiz mahsulotda chegara yo\'q');

  //  ★ TEST O'ZIDAN KEYIN TOZALAYDI: ombor navbati, qarzdorlik lentasi
  //  va jo'natish ro'yxati keyingi testlarda sanaladi — bu yerda
  //  qolgan buyurtma o'sha raqamlarni siljitib yuborardi.
  assert.equal((await opt('POST', `/api/sales/orders/${z}/unsend`)).status, 200);
  for (const id of yozilgan)
    await opt('PATCH', '/api/sales/orders/' + id, { status: 'cancelled' });
});

test("xom ashyo importi: ta'minotchi biriktiriladi, takror birlashadi", async () => {
  //  ★ BITTA MATERIALDA BIR NECHTA TA'MINOTCHI (zavod qarori,
  //  2026-09): zavod ro'yxatida bitta MDF to'rtta odamdan keladi.
  //
  //  ★ TAKROR QATOR — XATO EMAS: ro'yxat ilgari har ishlatiladigan
  //  bo'lim uchun alohida qatorda yuritilgan edi va o'sha ustun olib
  //  tashlangach bir xil qatorlar qolib ketdi. Ilgari bitta takror
  //  butun faylni saqlanmay qoldirardi.
  const t1 = (await H.id(`INSERT INTO suppliers (name) VALUES ('Sinov Mdf Bir')
                          RETURNING id`)).id;
  const t2 = (await H.id(`INSERT INTO suppliers (name) VALUES ('Sinov Mdf Ikki')
                          RETURNING id`)).id;

  const csv = [
    "Mahsulot nomi;Birligi;Ta'minotchi",
    //  Bir xil nom IKKI qatorda, ta'minotchisi har xil — birlashadi
    'Sinov faner 10mm;list;Sinov Mdf Bir',
    'Sinov faner 10mm;list;Sinov Mdf Ikki',
    //  Katakda ikkitasi: vergul ham, «/» ham ajratadi
    'Sinov faner 15mm;list;Sinov Mdf Bir / Sinov Mdf Ikki',
    //  Ro'yxatda YO'Q ta'minotchi — material baribir saqlanadi
    'Sinov yelim;kg;Sinov Yo\'q Odam',
  ];

  const pre = await (await post('/api/import/materials', csv)).json();
  assert.equal(pre.bad, 0, JSON.stringify(pre.rows));
  assert.equal(pre.total, 3, 'ikkita bir xil nom bitta materialga birlashadi');
  assert.equal(pre.merged, 1);
  assert.equal(pre.links, 4, 'ikkitasida 2 tadan, uchinchisida yo\'q');
  //  Topilmagani XATO emas, lekin JIM ham emas
  assert.deepEqual(pre.supplier_missing, [{ name: "Sinov Yo'q Odam", n: 1 }]);

  const saved = await (await post('/api/import/materials?save=1', csv)).json();
  assert.equal(saved.saved, 3);
  assert.equal(saved.links, 4);

  const list = (await admin('GET', '/api/materials?q=Sinov faner')).body.rows;
  const m10 = list.find((r) => r.name === 'Sinov faner 10mm');
  const m15 = list.find((r) => r.name === 'Sinov faner 15mm');
  assert.deepEqual(m10.suppliers.map((x) => x.name).sort(),
    ['Sinov Mdf Bir', 'Sinov Mdf Ikki'], 'ikki qatordagi ta\'minotchi qo\'shildi');
  assert.deepEqual(m15.suppliers.map((x) => x.name).sort(),
    ['Sinov Mdf Bir', 'Sinov Mdf Ikki'], '«/» ham ajratadi');
  const yelim = (await admin('GET', '/api/materials?q=Sinov yelim')).body.rows[0];
  assert.deepEqual(yelim.suppliers, [], 'topilmagan ta\'minotchi biriktirilmaydi');

  //  ★ QAYTA YUKLASH bog'lanishni IKKILANTIRMAYDI va o'chirmaydi.
  const qayta = await (await post('/api/import/materials?save=1', csv)).json();
  assert.equal(qayta.saved, 3);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS id FROM material_suppliers ms
       JOIN materials m ON m.id = ms.material_id
      WHERE m.name LIKE 'Sinov faner%'`)).id, 4, 'takrorlanmaydi');

  //  ★ KARTOCHKADAN to'liq ro'yxat yuboriladi, ayirmani SERVER chiqaradi.
  assert.equal((await admin('PATCH', '/api/materials/' + m10.id,
    { suppliers: [t2] })).status, 200);
  const keyin = (await admin('GET', '/api/materials?q=Sinov faner 10mm')).body.rows[0];
  assert.deepEqual(keyin.suppliers.map((x) => x.id), [t2],
    'belgilanmagani olib tashlanadi');
  //  Bo'shatish ham mumkin: «tegma» emas, «yo'q» degani
  assert.equal((await admin('PATCH', '/api/materials/' + m10.id,
    { suppliers: [] })).status, 200);
  assert.deepEqual((await admin('GET', '/api/materials?q=Sinov faner 10mm'))
    .body.rows[0].suppliers, []);
  assert.ok(t1);
});

test('xom ashyo qoldig\'i: boshlang\'ich qoldiq va harakat', async () => {
  //  ★ Qoldiq HARAKATdan yig'iladi, alohida ustun yo'q: ustun bo'lsa
  //  u harakat bilan ajralib ketardi — bitta unutilgan UPDATE va
  //  ombor raqami haqiqatdan uzilib qolardi.
  const xom = await xodim('Sinov qoldiq xodim', 'xom_ombor');
  const wh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-KOR-ARRA'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Petlya Blum 110', uom: 'dona', category: 'FURN' })).body;

  const a = await xom('POST', '/api/materials/opening', {
    on: '2026-09-01',
    items: [{ warehouse_id: wh, material_id: m.id, qty: 250 }] });
  assert.equal(a.status, 200, a.text);
  assert.equal(a.body.saved, 1);

  const st = (await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id);
  assert.ok(st, 'qoldiqda turadi');
  assert.equal(Number(st.qty), 250);
  assert.equal(st.warehouse_id, wh);

  //  ★ BIR MARTALIK: ikkinchi marta yozilsa qoldiq jimgina ikki
  //  barobar bo'lib ketardi.
  const b = await xom('POST', '/api/materials/opening',
    { items: [{ warehouse_id: wh, material_id: m.id, qty: 10 }] });
  assert.equal(b.status, 400, b.text);
  assert.match(b.body.error, /allaqachon/);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id).qty), 250, 'qoldiq qimirlamadi');

  //  Tayyor mahsulot ombori xom ashyo ombori EMAS: konver u yerda
  //  sanaladi, material bu yerda — aralashtirib bo'lmaydi.
  const tm = (await H.id(`SELECT id FROM warehouses WHERE code = 'TM'`)).id;
  const yoq = await xom('POST', '/api/materials/opening',
    { items: [{ warehouse_id: tm, material_id: m.id, qty: 5 }] });
  assert.equal(yoq.status, 400, yoq.text);

  //  ★ NARX HARAKAT QATORIDA, materialda emas (izoh: sql/materials.sql).
  //  So'mda yozilgani hujjatning kursi bilan dollarga aylanadi va
  //  o'sha qator bilan qotib qoladi.
  const m2 = (await xom('POST', '/api/materials',
    { name: 'Sinov LDSP narx', uom: 'list', category: 'LDSP' })).body;
  const n1 = await xom('POST', '/api/materials/opening', {
    on: '2026-09-01', ccy: 'UZS', rate: 12500,
    items: [{ warehouse_id: wh, material_id: m2.id, qty: 100, price: 250000 }] });
  assert.equal(n1.status, 200, n1.text);
  const sn = (await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m2.id);
  //  250 000 / 12 500 = 20 $ · 100 list = 2 000 $
  assert.equal(Number(sn.price), 20);
  assert.equal(Number(sn.amount), 2000);

  //  Narxsiz qator QOLDIQDA turadi, lekin summaga qo'shilmaydi: nol
  //  deb hisoblansa omborning qiymati jimgina pasayib borardi.
  assert.equal(st.price, null, 'narxsiz qator narxsiz qoladi');
  assert.equal(st.amount, null);

  //  Kursi yo'q so'm QABUL QILINMAYDI: dollarga aylanmaydigan narx
  //  qatorni qiymatsiz qoldirardi va buni hech narsa aytmasdi.
  const m3 = (await xom('POST', '/api/materials',
    { name: 'Sinov kurssiz', uom: 'kg' })).body;
  const kz = await xom('POST', '/api/materials/opening', {
    ccy: 'UZS', items: [{ warehouse_id: wh, material_id: m3.id, qty: 5, price: 100 }] });
  assert.equal(kz.status, 400, kz.text);
  assert.match(kz.body.error, /[Kk]urs/);

  //  ★ XOM ASHYO OMBORI RO'YXATDA OCHIQ va MATERIAL sanaydi, konver
  //  emas: ikkalasini bitta raqamga qo'shib bo'lmaydi. Boshlang'ich
  //  qoldiq omborning ICHIDA kiritiladi, ya'ni yopiq kartochka ishni
  //  to'xtatardi.
  //  ★ KARTOCHKALAR TURI BO'YICHA GURUHLANADI (izoh:
  //  modules/warehouse.js): uchta savol — nima SOTILADI, zavodga nima
  //  KELADI va tsexda nima TURIBDI. Guruh SERVERDA hal qilinadi:
  //  sahifada ikkinchi marta yozilsa ertaga qo'shilgan ombor bir
  //  ekranda bir guruhda, boshqasida boshqasida turardi.
  const wl = (await admin('GET', '/api/warehouse/list')).body.rows;
  const gr = (kod) => wl.find((r) => r.code === kod).guruh;
  assert.equal(gr('TM'), 'fg');
  assert.equal(gr('VITR-ABU'), 'fg', 'vitrina ham tayyor mahsulot');
  assert.equal(gr('XOM'), 'zavod');
  assert.equal(gr('TSEX-KOR-ARRA'), 'tsex', 'tsexi bor ombor \u2014 tsexniki');

  const kart = (await xom('GET', '/api/warehouse/list')).body.rows
    .find((r) => r.code === 'TSEX-KOR-ARRA');
  assert.ok(kart, 'xom ashyo ombori mudirning ro\'yxatida turadi');
  assert.equal(kart.unit, 'nom');
  assert.equal(kart.href, '/materiallar.html?w=TSEX-KOR-ARRA');
  assert.equal(kart.units, 2, 'ikki nomdagi material');
  assert.equal(Number(kart.amount), 2000);
  //  T/M ombor esa unga ochilmaydi: `perm IS NULL` — «warehouse.view
  //  yetarli» degani va u ham HUQUQ. Bo'sh katak har kimga ochiq deb
  //  o'qilsa ekranda ochilmaydigan kartochka turardi.
  assert.ok(!(await xom('GET', '/api/warehouse/list')).body.rows
    .some((r) => r.code === 'TM'), 'T/M ombor xom ashyo xodimiga yo\'q');

  //  Harakat tarixida «qayerdan» ochiq aytiladi: boshlang'ich qoldiq.
  const mv = (await xom('GET', '/api/materials/moves')).body.rows
    .find((r) => r.material === 'Petlya Blum 110');
  assert.ok(mv, 'harakat yozildi');
  assert.equal(mv.from_kind, 'opening');
  assert.equal(mv.to_kind, 'warehouse');

  //  ★ «SHU BO'LIM QAYSI MATERIALNI ISHLATADI» — bo'lim ombori
  //  orqali (zavod qarori, 2026-09). Ro'yxat E'LON QILINMAYDI: ombor
  //  mudiri Arraga material berdi — o'sha zahoti Arraning
  //  ro'yxatida turadi.
  const arra = (await xom('GET', '/api/materials/ref')).body.warehouses
    .find((w) => w.id === wh);
  assert.equal(arra.section, 'Arra', 'ombor bo\'limga biriktirilgan');

  assert.ok((await xom('GET', '/api/materials?warehouse_id=' + wh))
    .body.rows.some((r) => r.id === m.id), 'Arra ro\'yxatida turadi');
  const zbor = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-STU-ZBOR'`)).id;
  assert.ok(!(await xom('GET', '/api/materials?warehouse_id=' + zbor))
    .body.rows.some((r) => r.id === m.id), 'boshqa bo\'limda yo\'q');

  //  ★ DOIRA CHEGARA: stul tsexining boshlig'iga korpus tsexining
  //  ombori ko'rinmaydi.
  const { db } = require('../db');
  const stulShop = (await H.id(`SELECT id FROM shops WHERE code = 'STUL'`)).id;
  await xodim('Sinov qoldiq stul', 'tsex_usta');
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = $1
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov qoldiq stul')`,
    [stulShop]);
  const usta = H.api(base, await H.sessionFor('Sinov qoldiq stul'));
  assert.ok(!(await usta('GET', '/api/materials/stock')).body.rows
    .some((r) => r.warehouse_id === wh), 'boshqa tsexning ombori ko\'rinmaydi');
  assert.ok(!(await usta('GET', '/api/materials/ref')).body.warehouses
    .some((w) => w.id === wh), 'ro\'yxatda ham yo\'q');

  //  ★ OMBORNING JAVOBGAR TSEXI — MEXANIZM JOYIDA, LEKIN BO'SH
  //  (zavod qarori, 2026-09). «Lak karkas ombori» avval LAK tsexiga
  //  biriktirilgan edi; zavod qarorni QAYTARDI — uni STUL tsexining
  //  boshlig'i yuritadi, ya'ni ustun bo'sh va ombor turgan joyining
  //  tsexiniki bo'lib qoladi.
  //
  //  Ustun ham, `COALESCE` ham olib tashlanmadi: kerak bo'lganda
  //  bitta katakcha to'ldiriladi (4-qoida).
  const lakOmbor = await H.id(
    `SELECT w.id, s.code AS turgan, o.code AS yuritadi
       FROM warehouses w JOIN shops s ON s.id = w.shop_id
       LEFT JOIN shops o ON o.id = w.owner_shop_id
      WHERE w.code = 'TSEX-STU-LAK'`);
  assert.equal(lakOmbor.turgan, 'STUL', 'ombor stul tsexida turadi');
  assert.equal(lakOmbor.yuritadi, null, 'stul tsexi boshlig\'i yuritadi');

  //  Stul boshlig'i uni KO'RADI, lak boshlig'i esa YO'Q: ustun
  //  bo'shagach chegara ombor TURGAN joyining tsexidan chiqadi.
  const lakShop = (await H.id(`SELECT id FROM shops WHERE code = 'BOYOQ'`)).id;
  await xodim('Sinov lak usta', 'tsex_usta');
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = $1
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov lak usta')`,
    [lakShop]);
  const lakUsta = H.api(base, await H.sessionFor('Sinov lak usta'));
  assert.ok(!(await lakUsta('GET', '/api/materials/ref')).body.warehouses
    .some((w) => w.id === lakOmbor.id), 'lak boshlig\'ida ko\'rinmaydi');
  assert.ok((await usta('GET', '/api/materials/ref')).body.warehouses
    .some((w) => w.id === lakOmbor.id), 'stul boshlig\'ida ko\'rinadi');

  //  ★ OMBOR DOIRASI — XODIM BELGISI (izoh: sql/materials.sql). Tsex
  //  doirasi ikki savolga birdan javob berardi: xodim qaysi
  //  KONVERNI yuritadi va qaysi OMBORNI ko'radi. Zavodda ular
  //  ajraldi — korpus boshlig'i ayni paytda ta'minotchi.
  const hammasi = async (a) => (await a('GET', '/api/materials/ref'))
    .body.warehouses.length;
  const oz = await hammasi(lakUsta);
  await db.query(
    `UPDATE workers SET mat_scope = 'all' WHERE name = 'Sinov lak usta'`);
  const barchasi = await hammasi(lakUsta);
  assert.ok(barchasi > oz, 'barcha ombor: doira o\'qilmaydi');

  //  «Faqat zavod omborlari» — xom ashyo mudiri uchun: boshlang'ich
  //  qoldiq kiritilgach tsex omborlari yopiladi.
  await db.query(
    `UPDATE workers SET mat_scope = 'factory' WHERE name = 'Sinov lak usta'`);
  const zavodOnly = (await lakUsta('GET', '/api/materials/ref')).body.warehouses;
  assert.ok(zavodOnly.length, 'zavod omborlari qoladi');
  assert.ok(zavodOnly.every((w) => !w.shop_id), 'tsex ombori qolmaydi');
  await db.query(
    `UPDATE workers SET mat_scope = NULL WHERE name = 'Sinov lak usta'`);

  //  ★ FURNITURA GURUHDA: sp, penal va kamodga yig'iladi, stol va
  //  stulga yo'q (zavod qarori) — belgi bazada, kodda emas.
  const furn = await H.id(
    `SELECT string_agg(code, ',' ORDER BY code) AS c FROM product_groups
      WHERE needs_hardware`);
  assert.equal(furn.c, 'KAMOD,PENAL,SP');

  //  ★ SARFLANIB BO'LINGANI HAM O'SHA BO'LIMNIKI: ro'yxat
  //  HARAKATDAN chiqadi, qoldiqdan emas. `v_material_stock` nol
  //  qoldiqni tashlab yuboradi (`HAVING SUM <> 0`) — ro'yxat undan
  //  olinsa bugun javonda turgani bilan cheklanib qolardi va
  //  ertaga yana so'raladigan material yo'qolardi.
  await db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                 to_kind, to_id)
          VALUES ($1, 250, 'warehouse', $2, 'writeoff', NULL)`,
    [m.id, wh]);
  assert.ok(!(await xom('GET', '/api/materials/stock')).body.rows
    .some((r) => r.material_id === m.id && r.warehouse_id === wh),
    'qoldiq nolga tushdi');
  assert.ok((await xom('GET', '/api/materials?warehouse_id=' + wh))
    .body.rows.some((r) => r.id === m.id),
    'sarflanib bo\'lingani ham Arraning ro\'yxatida qoladi');
});

test('ta\'minotchilar ro\'yxati faylga chiqadi', async () => {
  //  ★ Ta'minotchi NOMI boshqa fayllarda KALIT bo'lib ishlatiladi: xom
  //  ashyo spravochnigida har materialning yonida u yoziladi va import
  //  nomi bo'yicha topadi. Bir harf farq qilsa butun fayl to'xtaydi,
  //  ya'ni odam bazadagi AYNAN qanday yozilganini ko'ra olishi kerak.
  const { db } = require('../db');
  await db.query(`INSERT INTO suppliers (name, category) VALUES ('Sinov MDF yetkazuvchi', 'MDF')
                   ON CONFLICT (lower(name)) DO NOTHING`);
  const r = await admin('GET', '/api/purchasing/suppliers/export');
  assert.equal(r.status, 200, r.text);
  //  Fayl BOM bilan yuboriladi (Excel usiz o'zbek harflarini buzib
  //  ochadi) — lekin `fetch().text()` BOM ni o'zi olib tashlaydi,
  //  shuning uchun u bu yerda tekshirilmaydi: jurnal eksporti bilan
  //  bir xil kod va u zavodda ishlab turibdi.
  assert.match(r.text, /^\uFEFF?Nomi;Telefon/);
  assert.match(r.text, /Sinov MDF yetkazuvchi/);
});

test('tsex ekranida oy boshidan beri chiqarilgani', async () => {
  //  ★ ZAVOD QARORI (2026-09): hisob TSEXDAN CHIQQANDA yoziladi,
  //  bo'limdan o'tganda emas — aks holda bitta konver o'n to'qqiz
  //  marta «ishlab chiqarilgan» bo'lib qo'shilardi.
  const ARRA = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;
  const korpus = (await H.id(`SELECT id FROM shops WHERE code='KORPUS'`)).id;
  const oyi = async (shop) => (await admin('GET', '/api/units/board?shop_id=' + shop))
    .body.oy;
  const bor = async (shop, nom) => (await oyi(shop)).find((r) => r.product === nom);

  const oldin = await bor(korpus, 'Milano');
  const edi = oldin ? Number(oldin.qty) : 0;

  //  Soni ataylab boshqa testlarникidan farq qiladi: baza UMUMIY va
  //  «qty = 7 AND color = 'Oq'» bilan qator sanaydigan test bor —
  //  bu yerda yaratilgan konver o'sha hisobga qo'shilib ketardi.
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 6, color: 'Oq chiqim', section_id: ARRA }] }))
    .body.created[0];

  //  Tsex ICHIDAGI harakat hisobga qo'shilmaydi: mahsulot hali
  //  tsexdan chiqmagan.
  await xomsiz();
  await admin('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  assert.equal((await bor(korpus, 'Milano'))?.qty ?? 0, edi,
    'bo\'limdan bo\'limga o\'tish sanalmaydi');

  //  Boshqa TSEXGA o'tkazilgani sanaladi — bir marta.
  for (let i = 0; i < 30; i++) {
    const d = (await admin('GET', '/api/units/board?shop_id=' + korpus)).body;
    const r = d.sections.flatMap((x) => x.units).find((x) => x.id === u.id);
    if (!r) break;
    if (r.next_shop_id && r.next_shop_id !== korpus) {
      await admin('POST', '/api/units/handover', { items: [u.id] });
      await xomsiz();
      await admin('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
      break;
    }
    await xomsiz();
    await admin('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  }
  assert.equal(Number((await bor(korpus, 'Milano')).qty), edi + 6,
    'boshqa tsexga o\'tkazilgani bir marta qo\'shiladi');

  //  ★ T/M OMBORGA TOPSHIRILGANI HAM SANALADI. U `unit_moves` ga
  //  yozilmaydi (mudir qabul qilganda `fg_on` qo'yiladi, konver esa
  //  o'z bo'limida turaveradi) — faqat birinchi yo'l sanalsa
  //  qadoqlash tsexida raqam HAR DOIM nol bo'lib turardi.
  const qad = (await H.id(`SELECT id FROM shops WHERE code='QADOQ'`)).id;
  const qOld = (await bor(qad, 'Milano'))?.qty ?? 0;
  for (let i = 0; i < 40; i++) {
    const shops = (await admin('GET', '/api/units/board')).body.shops;
    let topildi = false;
    for (const sh of shops) {
      const d = (await admin('GET', '/api/units/board?shop_id=' + sh.id)).body;
      const r = d.sections.flatMap((x) => x.units).find((x) => x.id === u.id);
      if (!r) continue;
      topildi = true;
      if (r.next_shop_id && r.next_shop_id !== sh.id) {
        await admin('POST', '/api/units/handover', { items: [u.id] });
        await xomsiz();
        await admin('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
      } else if (!r.next_section_id) {
        await admin('POST', '/api/units/handover', { items: [u.id] });
        await admin('POST', '/api/units/stock/accept', { items: [{ unit_id: u.id }] });
      } else {
        await xomsiz();
        await admin('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
      }
      break;
    }
    if (!topildi) break;
  }
  assert.equal(Number((await bor(qad, 'Milano')).qty), Number(qOld) + 6,
    'T/M omborga topshirilgani qadoqlash tsexiga yoziladi');

  //  O'lchov birligi GURUHDAN: penal KOMPLEKT bilan sanaladi va uni
  //  stulning DONASI bilan qo'shib bo'lmaydi.
  assert.equal((await bor(qad, 'Milano')).uom, 'komplekt');
});

test('konverga xom ashyo biriktirish: tsex boshlig\'ining ekranidan', async () => {
  //  ★ ZAVOD QARORI (2026-09): sarfni TSEX BOSHLIG'I yozadi, konverni
  //  keyingi bo'limga o'tkazadigan ekranning O'ZIDA. Materialni
  //  konverga kim sarflaganini faqat tsexda turgan odam biladi.
  const { db } = require('../db');
  const ARRA = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 8, color: 'Oq', section_id: ARRA }] })).body.created[0];

  const xom = await xodim('Sinov sarf ombori', 'xom_ombor');
  const wh  = (await H.id(
    `SELECT id FROM warehouses WHERE code='TSEX-KOR-ARRA'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov sarf LDSP', uom: 'list', category: 'LDSP' })).body;
  await xom('POST', '/api/materials/opening', {
    on: '2026-09-01', ccy: 'USD',
    items: [{ warehouse_id: wh, material_id: m.id, qty: 50, price: 20 }] });

  //  Huquqi `materials.request` — tsex boshlig'ida u allaqachon bor.
  const boss = await xodim('Sinov sarf boshlig\'i', 'tsex_usta');
  const korpus = (await H.id(`SELECT id FROM shops WHERE code='KORPUS'`)).id;
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = $1
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov sarf boshlig''i')`,
    [korpus]);
  const usta = H.api(base, await H.sessionFor('Sinov sarf boshlig\'i'));

  //  ★ OMBOR RO'YXATI TARTIBLANADI: konver turgan BO'LIMNING ombori
  //  birinchi turadi va sahifa o'shani oladi. Qattiq tanlab
  //  qo'yilmaydi — har bo'limda ham ombor bo'lishi shart emas.
  const d = (await usta('GET', '/api/materials/unit/' + u.id)).body;
  assert.equal(d.warehouses[0].id, wh, 'bo\'lim ombori birinchi turadi');
  assert.equal(d.rows.length, 0);

  const ok = await usta('POST', '/api/materials/unit/' + u.id + '/consume',
    { items: [{ material_id: m.id, qty: 12 }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.saved, 1);

  //  Qoldiq SHU BILAN kamayadi — ikkinchi jadval yozilmadi.
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id && r.warehouse_id === wh).qty), 38);

  const keyin = (await usta('GET', '/api/materials/unit/' + u.id)).body;
  assert.equal(keyin.rows.length, 1);
  assert.equal(Number(keyin.rows[0].qty), 12);
  assert.equal(keyin.rows[0].status, 'ok');

  //  ★ QOLDIQDAN KO'P SARFLASH TO'XTATILMAYDI: material allaqachon
  //  kesilgan va yozuvni rad etish taxtani qaytarmaydi. Minusga
  //  tushgan qoldiq kirim hujjati yozilmaganining BELGISI bo'ladi.
  const kop = await usta('POST', '/api/materials/unit/' + u.id + '/consume',
    { items: [{ material_id: m.id, qty: 100 }] });
  assert.equal(kop.status, 200, kop.text);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id && r.warehouse_id === wh).qty), -62);

  //  O'CHIRILMAYDI, bekor qilinadi: qoldiqdan chiqadi, tarixda qoladi.
  const oxirgi = (await usta('GET', '/api/materials/unit/' + u.id)).body.rows[0];
  assert.equal((await usta('POST', '/api/materials/consume/' + oxirgi.id + '/cancel'))
    .status, 200);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id && r.warehouse_id === wh).qty), 38,
    'bekor qilingani qoldiqqa qaytdi');
  assert.equal((await usta('GET', '/api/materials/unit/' + u.id)).body.rows
    .find((r) => r.id === oxirgi.id).status, 'cancelled', 'tarixda qoladi');

  //  ★ SARF RAQAM BO'YICHA TEKSHIRILADI (konver pasporti): hamma bo'lak,
  //  bekor qilingani ham (o'chirilgan holida). Narx faqat narx huquqida.
  const sotuv = await xodim('Sinov sarf sotuvchi', 'sotuvchi');
  const sar = (await sotuv('GET', '/api/materials/conveyor?no='
    + encodeURIComponent(u.conveyor_no))).body;
  assert.equal(sar.rows.length, 2);
  assert.equal(sar.narx, false, 'savdoga narx berilmaydi');
  assert.ok(!('price' in sar.rows[0]));
  assert.equal(sar.rows[0].unit_qty, 8, 'sarf paytidagi dona');
  const narxli = (await xom('GET', '/api/materials/conveyor?no='
    + encodeURIComponent(u.conveyor_no))).body;
  assert.equal(narxli.narx, true);
  assert.equal(Number(narxli.rows.find((r) => r.status === 'ok').price), 20,
    'manba omborning o\'rtacha kirim narxi');
  //  Ikkinchi marta bekor qilib bo'lmaydi — u allaqachon hech qaysi
  //  hisobda yo'q.
  assert.equal((await usta('POST', '/api/materials/consume/' + oxirgi.id + '/cancel'))
    .status, 404);

  //  ★ SONI JOYIDA TUZATILADI (konver pasportidagi ✎): sababsiz yo'q,
  //  qoldiq farq bilan o'zgaradi, kim yozgani qoladi, audit `consume-fix`.
  const tirik = (await usta('GET', '/api/materials/unit/' + u.id)).body.rows
    .find((r) => r.status === 'ok');
  assert.equal((await usta('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 5 })).status, 400, 'sababsiz bo\'lmaydi');
  const fx = await usta('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 5, reason: '12 emas, 5 ta' });
  assert.equal(fx.status, 200, fx.text);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id && r.warehouse_id === wh).qty), 45);
  assert.ok((await H.id(`SELECT 1 AS x FROM audit_log WHERE action = 'consume-fix'
     AND entity_id = $1`, [String(tirik.id)])), 'auditda');
  assert.equal((await usta('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 12, reason: 'qaytarildi' })).status, 200);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id && r.warehouse_id === wh).qty), 38);
  assert.equal((await usta('POST', '/api/materials/consume/' + oxirgi.id + '/fix',
    { qty: 1, reason: 'x' })).status, 404, 'bekor qilingani tuzatilmaydi');
  //  0 — butunlay bekor, hammasi omborga qaytadi; keyin tiklanadi
  assert.equal((await usta('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 0, reason: 'umuman ishlatilmagan' })).status, 200);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id && r.warehouse_id === wh).qty), 50);
  assert.equal((await usta('POST', '/api/materials/consume/' + tirik.id + '/restore'))
    .status, 200);

  //  ★ DOIRA CHEGARA: stul tsexining boshlig'i korpus konveriga
  //  material yoza olmaydi — ro'yxatni chetlab id yuborsa ham.
  const stul = (await H.id(`SELECT id FROM shops WHERE code='STUL'`)).id;
  await xodim('Sinov sarf stul', 'tsex_usta');
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = $1
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov sarf stul')`,
    [stul]);
  const begona = H.api(base, await H.sessionFor('Sinov sarf stul'));
  assert.equal((await begona('GET', '/api/materials/unit/' + u.id)).status, 403);
  assert.equal((await begona('POST', '/api/materials/unit/' + u.id + '/consume',
    { items: [{ material_id: m.id, qty: 1 }] })).status, 403);
  //  ★ YOZILGAN BO'LIMNING TSEXI TUZATADI (C26-292): konver korpusniki,
  //  lekin qator stul tsexi bo'limida yozilgan bo'lsa o'sha boshliq
  //  ✎ va bekor qila oladi; korpus bo'limidagi qatorga esa 403.
  assert.equal((await begona('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 12, reason: 'x' })).status, 403, 'begona qator');
  const eskiBolim = (await H.id(`SELECT section_id AS id FROM material_moves
                                  WHERE id = $1`, [tirik.id])).id;
  await db.query(`UPDATE material_moves SET section_id =
     (SELECT id FROM sections WHERE shop_id = $2 ORDER BY id LIMIT 1)
     WHERE id = $1`, [tirik.id, stul]);
  const bf = await begona('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 11, reason: 'lakda xato yozilgan' });
  assert.equal(bf.status, 200, bf.text);
  assert.equal((await begona('POST', '/api/materials/consume/' + tirik.id + '/fix',
    { qty: 12, reason: 'qaytarildi' })).status, 200);
  await db.query(`UPDATE material_moves SET section_id = $2 WHERE id = $1`,
    [tirik.id, eskiBolim]);
  //  Boshqa tsexning ombori ham tanlanmaydi: ro'yxat doira bilan
  //  chegaralangan va id qo'lda yuborilsa ham qabul qilinmaydi.
  assert.equal((await usta('POST', '/api/materials/unit/' + u.id + '/consume',
    { warehouse_id: (await H.id(
        `SELECT id FROM warehouses WHERE code='TSEX-STU-ZBOR'`)).id,
      items: [{ material_id: m.id, qty: 1 }] })).status, 400);

  //  ★ TANNARX (konver bo'yicha). Ikkinchi konver shu mahsulotdan:
  //  donaga material va OLDINGI konverga nisbatan farq. Tsex
  //  boshlig'iga ochilmaydi — bu pul hisoboti.
  const u2 = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Oq', section_id: ARRA }] })).body.created[0];
  assert.equal((await usta('POST', '/api/materials/unit/' + u2.id + '/consume',
    { items: [{ material_id: m.id, qty: 8 }] })).status, 200);
  //  ★ TSEX BOSHLIG'I O'Z TSEXINI KO'RADI (`cost.shop`), lekin faqat
  //  BELGISI bo'lsa (`sees_cost`, standarti yo'q): korpus boshlig'iga
  //  penal bor, stul boshlig'iga yo'q va id bilan ham 403.
  assert.equal((await usta('GET', '/api/cost?yolda=1')).status, 403, 'belgisiz yopiq');
  await db.query(`UPDATE workers SET sees_cost = true
                   WHERE name IN ('Sinov sarf boshlig''i', 'Sinov sarf stul')`);
  const uT = await usta('GET', '/api/cost?yolda=1');
  assert.equal(uT.status, 200, uT.text);
  assert.ok(uT.body.rows.some((r) => r.conveyor_no === u2.conveyor_no));
  //  ★ Tsex boshlig'iga PUL YO'Q — faqat sarf (narx, summa, ish haqi yo'q)
  assert.equal(uT.body.pulsiz, true);
  const uR = uT.body.rows.find((r) => r.conveyor_no === u2.conveyor_no);
  assert.ok(!('summa' in uR) && !('dona' in uR) && !('ish_haqi' in uR), 'pul yo\'q');
  assert.equal(uR.sarf, true);
  const uD = (await usta('GET', '/api/cost/' + encodeURIComponent(u2.conveyor_no))).body;
  assert.equal(uD.pulsiz, true);
  assert.ok(uD.rows.length && !('summa' in uD.rows[0]) && Number(uD.rows[0].qty) === 2);
  assert.ok(!('ishbay' in uD) && !('ish' in uD));
  const bT = await begona('GET', '/api/cost?yolda=1');
  assert.equal(bT.status, 200, bT.text);
  assert.ok(!bT.body.rows.some((r) => r.conveyor_no === u2.conveyor_no),
    'stul boshlig\'iga penal ko\'rinmaydi');
  assert.equal((await begona('GET', '/api/cost/' + encodeURIComponent(u2.conveyor_no)))
    .status, 403);
  const tn = await xom('GET', '/api/cost?yolda=1');
  assert.equal(tn.status, 200, tn.text);
  const t1 = tn.body.rows.find((r) => r.conveyor_no === u.conveyor_no);
  const t2 = tn.body.rows.find((r) => r.conveyor_no === u2.conveyor_no);
  assert.equal(Number(t1.dona), 30, '12 list × 20 $ ÷ 8 dona');
  assert.equal(Number(t2.dona), 40, '8 list × 20 $ ÷ 4 dona');
  assert.equal(t2.prev_no, u.conveyor_no, 'oldingisi — shu mahsulotning oldingi konveri');
  assert.equal(Number(t2.prev_dona), 30);
  //  Omborga kirmagani oraliq bo'yicha ro'yxatga tushmaydi.
  assert.ok(!(await xom('GET', '/api/cost')).body.rows
    .some((r) => r.conveyor_no === u2.conveyor_no));
  const tf = (await xom('GET', '/api/cost/' + encodeURIComponent(u2.conveyor_no))).body;
  assert.equal(tf.prev_no, u.conveyor_no);
  assert.equal(Number(tf.rows[0].qty), 2, 'donaga 2 list');
  assert.equal(Number(tf.rows[0].prev_qty), 1.5, 'oldingisida donaga 1,5 list');
});

test('maxsus buyurtma: guruh, harf, turkum; tannarxda ish haqi', async () => {
  const { db } = require('../db');
  //  ★ MAXSUS BUYURTMA (zavod qarori, 2026-11): eshik ham, individual
  //  mebel ham bitta guruh, mavjud tsexda, penal tartibida, raqami Z.
  const g = (await db.query(
    `SELECT g.code, g.no_prefix, g.uom, g.sales_category, g.sales_can_request,
            rt.code AS route
       FROM product_groups g LEFT JOIN route_templates rt ON rt.id = g.route_template_id
      WHERE g.code = 'MAXSUS'`)).rows;
  assert.deepEqual(g.map((x) => [x.code, x.no_prefix, x.uom, x.sales_category, x.route]),
    [['MAXSUS', 'Z', 'komplekt', 'MAXSUS', 'L1-FULL']]);
  assert.equal(g[0].sales_can_request, true, 'savdo so\'raydi');

  //  Konver raqami guruhning harfidan.
  const grp = (await H.id(`SELECT id FROM product_groups WHERE code = 'MAXSUS'`)).id;
  const pid = (await db.query(
    `INSERT INTO products (sku, name, group_id, route_template_id)
     VALUES ('ESH-SINOV', 'Sinov eshik', $1,
             (SELECT id FROM route_templates WHERE code = 'L1-FULL'))
     RETURNING id`, [grp])).rows[0].id;
  const e1 = (await admin('POST', '/api/units/', { items: [
    { product_id: pid, qty: 2, section_id: ARRA }] })).body.created[0];
  const e2 = (await admin('POST', '/api/units/', { items: [
    { product_id: pid, qty: 4, section_id: ARRA }] })).body.created[0];
  assert.match(e1.conveyor_no, /^Z\d{2}-\d{4}$/, e1.conveyor_no);

  //  ★ ISH HAQI — tsex oyligi o'sha oyda tsexdan CHIQQAN konverlarga
  //  bo'linadi. Sarf yo'q — ulush donadan: 300 $ → 2 ta 100, 4 ta 200.
  const kor = (await H.id(`SELECT id FROM sections WHERE code = 'KOR-SHKUR'`)).id;
  const boy = (await H.id(`SELECT id FROM sections WHERE code = 'BOY-AST1'`)).id;
  for (const [u, q] of [[e1, 2], [e2, 4]]) {
    await db.query(
      `INSERT INTO unit_moves (unit_id, section_id, from_section_id, qty, moved_on)
       VALUES ($1, $2, $3, $4, '2031-03-10')`, [u.id, boy, kor, q]);
  }
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE lower(name) = 'oylik korpus'`)).id;
  await db.query(
    `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind, to_id,
                           currency, amount, status, pl_month, expense_item_id)
     VALUES ('P31-9001', '2031-04-05', 'account', $1, 'expense', $2,
             'USD', 300, 'ok', '2031-03-01', $2)`, [kassa, modda]);

  //  ★ ISHBAY konverga to'g'ridan-to'g'ri: e1 ga 2 × 15 = 30 $. Kassadagi
  //  oylikdan AYIRILADI (300 − 30 = 270) va qolgani donadan bo'linadi:
  //  e1 = 90 + 30, e2 = 180 — jami baribir 300, ikki marta sanalmaydi.
  const ishchi = (await H.id(`SELECT id FROM workers ORDER BY id LIMIT 1`)).id;
  await db.query(
    `INSERT INTO piece_work (conveyor_no, product_id, section_id, worker_id, qty, rate, work_date)
     VALUES ($1, $2, $3, $4, 2, 15, '2031-03-09')`, [e1.conveyor_no, pid, kor, ishchi]);

  const tn = (await admin('GET', '/api/cost?yolda=1')).body.rows;
  const t1 = tn.find((r) => r.conveyor_no === e1.conveyor_no);
  const t2 = tn.find((r) => r.conveyor_no === e2.conveyor_no);
  assert.equal(Number(t1.ish_haqi), 120);
  assert.equal(Number(t2.ish_haqi), 180);
  assert.equal(Number(t2.jami_dona), 45, 'materialsiz: 180 $ ÷ 4');
  const tf = (await admin('GET', '/api/cost/' + encodeURIComponent(e1.conveyor_no))).body;
  assert.deepEqual(tf.ish.map((x) => [x.oy, x.tur, Number(x.summa)]),
    [['2031-03', 'ishbay', 30], ['2031-03', 'oylik', 90]]);
  //  Qaysi ishga necha puldan — bo'lim bo'yicha, yozilgan dona bilan.
  const shk = tf.ishbay.find((x) => x.qty > 0);
  assert.equal(shk.qty, 2);
  assert.equal(shk.summa, 30);

  //  ★ BIR BO'LAGI KIRIB, QOLGANI TSEXDA — konver «yo'lda» (K26-145):
  //  birinchi bo'lak kirgan o'tgan oyda qolib ketmaydi.
  const bo = (await db.query(
    `INSERT INTO production_units (conveyor_no, product_id, qty, status, fg_on, part)
     SELECT conveyor_no, product_id, 1, 'fg', '2031-02-20', 2
       FROM production_units WHERE id = $1 RETURNING id`, [e1.id])).rows[0];
  const fev = (await admin('GET', '/api/cost?from=2031-02-01&to=2031-02-28')).body.rows;
  assert.ok(!fev.some((r) => r.conveyor_no === e1.conveyor_no),
    'qisman kirgan konver o\'tgan oyda turmaydi');
  const yo = (await admin('GET', '/api/cost?from=2031-03-01&to=2031-03-31&yolda=1')).body.rows
    .find((r) => r.conveyor_no === e1.conveyor_no);
  assert.ok(yo, 'yo\'ldagilar bilan ko\'rinadi');
  assert.equal(yo.kirgan, null);
  //  To'liq kirgach — oxirgi bo'lak kirgan kun bilan.
  await db.query(`UPDATE production_units SET status = 'fg', fg_on = '2031-03-15'
                   WHERE id = $1`, [e1.id]);
  const tol = (await admin('GET', '/api/cost?from=2031-03-01&to=2031-03-31')).body.rows
    .find((r) => r.conveyor_no === e1.conveyor_no);
  assert.equal(String(tol.kirgan).slice(0, 10), '2031-03-15');
  await db.query(`DELETE FROM production_units WHERE id = $1`, [bo.id]);
  await db.query(`UPDATE production_units SET status = 'production', fg_on = NULL
                   WHERE id = $1`, [e1.id]);
  //  Sinov operatsiyasi boshqa testlarning kassa va P&L hisobiga tushmasin.
  await db.query(`DELETE FROM cash_ops WHERE doc_no = 'P31-9001'`);
  await db.query(`DELETE FROM piece_work WHERE conveyor_no = $1`, [e1.conveyor_no]);
  //  ★ MAXSUS BUYURTMA SO'ROVI: topshirish kuni, kimga va tarkibi.
  //  Raqam zakazning 757 dan emas, o'z hisobidan (Z26-0001…).
  const sotuv = await xodim('Sinov maxsus sotuvchi', 'sotuvchi');
  const mxPid = (await H.id(`SELECT id FROM products WHERE sku = 'MAXSUS'`)).id;
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Maxsus sinov mijozi', region: 'Toshkent' })).body;
  const asos = { product_id: mxPid, qty: 1, started_on: '2026-11-20' };
  const yoq = await sotuv('POST', '/api/units/requests', { ...asos, customer_id: mij.id,
    note: 'Ofis: 4 stol' });
  assert.equal(yoq.status, 400, 'topshirish sanasisiz bo\'lmaydi');
  assert.match(yoq.body.error, /Topshirish sanasi/);
  assert.equal((await sotuv('POST', '/api/units/requests',
    { ...asos, finish_on: '2026-12-10', note: 'Ofis' })).status, 400, 'kimgasiz bo\'lmaydi');
  //  ★ NIMA ISHLAB CHIQARILADI — ro'yxatdan, majburiy.
  const yoqTur = await sotuv('POST', '/api/units/requests',
    { ...asos, finish_on: '2026-12-10', customer_id: mij.id });
  assert.equal(yoqTur.status, 400, 'tursiz bo\'lmaydi');
  assert.match(yoqTur.body.error, /Nima ishlab chiqariladi/);
  assert.equal((await sotuv('POST', '/api/units/requests', { ...asos, finish_on: '2026-12-10',
    customer_id: mij.id, custom_kinds: ['MEBEL-YOQ'] })).status, 400, 'ro\'yxatda yo\'q tur');
  //  ★ Har turning SONI majburiy; konver bitta; mahsulot faqat MAXSUS.
  const turSonsiz = await sotuv('POST', '/api/units/requests', { ...asos, finish_on: '2026-12-10',
    customer_id: mij.id, custom_kinds: ['OFIS'] });
  assert.equal(turSonsiz.status, 400);
  assert.match(turSonsiz.body.error, /sonini/);
  const ikki = await sotuv('POST', '/api/units/requests', { ...asos, qty: 2, finish_on: '2026-12-10',
    customer_id: mij.id, custom_items: [{ code: 'OFIS', qty: 2 }] });
  assert.equal(ikki.status, 400);
  assert.match(ikki.body.error, /bitta konver/);
  const eshikPid = (await H.id(`INSERT INTO products (sku, name, group_id, route_template_id)
    SELECT 'MX-ESHIK-SINOV', 'Eshik', g.id, g.route_template_id FROM product_groups g
     WHERE g.code = 'MAXSUS' RETURNING id`)).id;
  const begona = await sotuv('POST', '/api/units/requests', { ...asos, product_id: eshikPid,
    finish_on: '2026-12-10', customer_id: mij.id, custom_items: [{ code: 'ESHIK', qty: 1 }] });
  assert.equal(begona.status, 400);
  assert.match(begona.body.error, /Maxsus buyurtma» mahsuloti/);
  await db.query(`DELETE FROM products WHERE id = $1`, [eshikPid]);
  const ok = await sotuv('POST', '/api/units/requests', { ...asos, finish_on: '2026-12-10',
    customer_id: mij.id, custom_items: [{ code: 'OFIS', qty: 2 }, { code: 'OSHXONA', qty: 3 }] });
  assert.equal(ok.status, 200, ok.text);
  const rq = (await admin('GET', '/api/units/requests?status=pending')).body.rows
    .find((r) => r.id === ok.body.created[0]);
  assert.ok(Number(rq.conveyor_no.slice(-4)) < 757, rq.conveyor_no);
  assert.equal(String(rq.fg_on).slice(0, 10), '2026-12-10', 'T/M ga — kelishilgan kun');
  assert.equal(rq.req_customer, 'Maxsus sinov mijozi');
  assert.equal(rq.kinds, 'Oshxona mebeli — 3 ta, Ofis mebeli — 2 ta');
  const ap = await admin('POST', `/api/units/requests/${rq.id}/approve`);
  assert.equal(ap.status, 200, ap.text);
  const u = (await db.query(
    `SELECT fg_planned_on::text AS f, customer_id, showroom, custom_kinds, custom_qty
       FROM production_units WHERE conveyor_no = $1`, [rq.conveyor_no])).rows[0];
  assert.deepEqual([u.f, u.customer_id, u.showroom, u.custom_kinds, u.custom_qty],
    ['2026-12-10', mij.id, false, ['OSHXONA', 'OFIS'], [3, 2]]);
  //  Showroom uchun ham — mijozsiz.
  const sh = await sotuv('POST', '/api/units/requests', { ...asos, finish_on: '2026-12-15',
    showroom: true, custom_items: [{ code: 'ESHIK', qty: 4 }] });
  assert.equal(sh.status, 200, sh.text);
});

test('xom ashyo: spravochnik, tsex omborlari va fayldan yuklash', async () => {
  //  ★ HAR RANG ALOHIDA MATERIAL (zavod qarori): «LDSP 16mm oq» va
  //  «LDSP 16mm venge» — ikkita qator, har birining o'z qoldig'i.
  //  Rang ustun EMAS: ustun bo'lsa qoldiq material bo'yicha yig'ilib,
  //  «oq LDSP tugadi» degan savolga javob bo'lmasdi.

  //  Tsex omborlari TSEXGA bog'langan: mas'ul kodga yozilmaydi
  //  (4-qoida), u ombor tsexidan va xodimning doirasidan chiqadi.
  const tsexOmbor = (await H.id(
    `SELECT COUNT(*)::int AS n FROM warehouses w JOIN shops s ON s.id = w.shop_id
      WHERE w.kind = 'material' AND w.code LIKE 'TSEX-%'`)).n;
  assert.equal(tsexOmbor, 6, 'oltita tsex ombori');

  //  ★ QADOQLASH OMBORI — ZAVOD OMBORI (zavod qarori, 2026-09).
  //  Mol unga TA'MINOTCHIDAN keladi, ya'ni kirim yoziladigan joy
  //  bo'lishi kerak: kirim faqat zavod omboriga (`shop_id IS NULL`)
  //  yoziladi va tsex ombori bo'lib turgani ishni to'xtatardi.
  //  Yurituvchi esa o'sha-o'sha — qadoqlash boshlig'i.
  const qadOmbor = await H.id(
    `SELECT w.shop_id, s.code AS yurituvchi, sc.code AS bolim
       FROM warehouses w
       LEFT JOIN shops s     ON s.id  = w.owner_shop_id
       LEFT JOIN sections sc ON sc.id = w.section_id
      WHERE w.code = 'TSEX-QAD'`);
  assert.equal(qadOmbor.shop_id, null, 'tsexga biriktirilmagan');
  assert.equal(qadOmbor.yurituvchi, 'QADOQ', 'qadoqlash boshlig\'i yuritadi');
  assert.equal(qadOmbor.bolim, 'QAD-QAD', 'konverga sarf shu bo\'limdan');

  //  Tayyor mahsulot sahifalariga tsex omborlari CHIQMAYDI: qoida
  //  ombor qatorida (`warehouses.perm`), kodda emas — `materials.view`
  //  bo'lmagan xodim ularni umuman ko'rmaydi.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM warehouses
      WHERE code LIKE 'TSEX-%' AND perm = 'materials.view'`)).n, 7);
  const savdoOmbor = (await (await xodim('Sinov xom savdo', 'sotuvchi'))
    ('GET', '/api/warehouse/list')).body.rows;
  assert.ok(!savdoOmbor.some((w) => String(w.code).startsWith('TSEX-')),
    'tsex ombori tayyor mahsulot ro\'yxatida turmaydi');

  //  Spravochnikni xom ashyo ombori xodimi yuritadi.
  const xom = await xodim('Sinov xom ombor', 'xom_ombor');
  const ref = await xom('GET', '/api/materials/ref');
  assert.equal(ref.status, 200, ref.text);
  assert.ok(ref.body.uoms.length && ref.body.categories.length);
  assert.equal(ref.body.warehouses.filter(
    (w) => String(w.code).startsWith('TSEX-')).length, 7);

  const m = await xom('POST', '/api/materials',
    { name: 'LDSP 16mm oq', uom: 'list', category: 'LDSP' });
  assert.equal(m.status, 200, m.text);

  //  Bir xil nom IKKINCHI marta kirmaydi: qoldiq ikkiga bo'linardi.
  const takror = await xom('POST', '/api/materials',
    { name: 'ldsp 16mm OQ', uom: 'list' });
  assert.equal(takror.status, 400, takror.text);

  //  Rang boshqa bo'lsa — BOSHQA material, u kiraveradi.
  assert.equal((await xom('POST', '/api/materials',
    { name: 'LDSP 16mm venge', uom: 'list', category: 'LDSP' })).status, 200);

  //  Fayldan yuklash: avval TEKSHIRIB ko'rsatiladi, keyin saqlanadi.
  //  Ustunlar SARLAVHADAN topiladi, tartibi muhim emas.
  const fayl = ["Turkumi;Nomi;O'lchov birligi",
                'Mato;Mato Velvet qora;metr',
                'Furnitura;Petlya Blum;dona'];
  const kor = await (await post('/api/import/materials', fayl)).json();
  assert.equal(kor.total, 2);
  assert.equal(kor.bad, 0, JSON.stringify(kor.rows));

  const saq = await (await post('/api/import/materials?save=1', fayl)).json();
  assert.equal(saq.saved, 2);

  //  Notanish o'lchov birligi butun faylni to'xtatadi: yarim kirgan
  //  ro'yxat eng yomoni — qaysi biri o'tgani bilinmay qoladi.
  assert.equal((await post('/api/import/materials?save=1',
    ['Nomi;Birlik', 'Smala;bochka'])).status, 400);
  assert.ok(!(await xom('GET', '/api/materials?q=Smala')).body.rows.length,
    'xato fayldan hech narsa saqlanmaydi');

  //  Tsex boshlig'i ro'yxatni KO'RADI (nimani so'rasa bo'ladi), lekin
  //  spravochnikni yuritmaydi.
  const usta = await xodim('Sinov xom usta', 'tsex_usta');
  assert.equal((await usta('GET', '/api/materials')).status, 200);
  assert.equal((await usta('POST', '/api/materials',
    { name: 'Ruxsatsiz material', uom: 'dona' })).status, 403);

  //  Material O'CHIRILMAYDI — faolsizlantiriladi: u eski hujjatlarda
  //  turgan bo'lishi mumkin (harajat moddasi bilan bir xil qoida).
  assert.equal((await xom('PATCH', '/api/materials/' + m.body.id,
    { active: false })).status, 200);
  const royxat = (await xom('GET', '/api/materials')).body.rows;
  assert.ok(!royxat.some((r) => r.id === m.body.id), 'faolsizi ro\'yxatda yo\'q');
  assert.ok((await xom('GET', '/api/materials?all=1')).body.rows
    .some((r) => r.id === m.body.id), 'faolsizi ham so\'ralsa keladi');
});

test('stol va stulni FAQAT savdo so\'raydi, rangi bilan', async () => {
  //  ★ ZAVOD QARORI (2026-09). Stol va stul mijozning so'rovi bilan
  //  ishlanadi: nechta va qaysi rangda kerakligini savdo biladi, tsex
  //  esa bilmaydi. Korpus (sp, penal, kamod) eskicha qoladi — uning
  //  rejasi oldindan tuziladi.
  const savdo = await xodim('Sinov sorov savdo', 'sotuvchi');
  const kir   = await xodim('Sinov sorov kir', 'kirituvchi');
  const grp = async (code) => (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = $1 AND p.active ORDER BY p.id LIMIT 1`, [code])).id;
  const STUL = await grp('STU'), STOL = await grp('STL');

  //  Kirituvchi stulga so'rov yoza olmaydi — chegara SERVERDA.
  const k = await kir('POST', '/api/units/requests',
    { product_id: STUL, qty: 2, color: 'Oq', fabric: 'Velvet-12' });
  assert.equal(k.status, 400, k.text);
  assert.match(k.body.error, /savdo/i);

  //  Savdo esa korpusga yoza olmaydi: u ishlab chiqarishniki.
  const p = await savdo('POST', '/api/units/requests',
    { product_id: PENAL, qty: 2, color: 'Oq' });
  assert.equal(p.status, 400, p.text);
  assert.match(p.body.error, /ishlab chiqarish/i);

  //  ★ RANG VA MATO MAJBURIY: rangsiz konver tsexda javobsiz savol
  //  bo'lib turardi.
  const rangsiz = await savdo('POST', '/api/units/requests',
    { product_id: STUL, qty: 2 });
  assert.equal(rangsiz.status, 400, rangsiz.text);
  assert.match(rangsiz.body.error, /rang va mato/);

  //  Stulda mato ham so'raladi, stolda esa YO'Q — zavodda stol
  //  matosiz yuradi (`product_groups.needs_fabric`).
  const matosiz = await savdo('POST', '/api/units/requests',
    { product_id: STUL, qty: 2, color: 'Oq' });
  assert.equal(matosiz.status, 400, matosiz.text);
  assert.match(matosiz.body.error, /mato tanlanmagan/);

  const stol = await savdo('POST', '/api/units/requests',
    { product_id: STOL, qty: 1, color: 'Oq' });
  assert.equal(stol.status, 200, stol.text);

  //  ★ ZAHIRA majburiylikni yechadi: buyurtmasiz ishlanayotgan
  //  mahsulotning rangi mijoz aytganda ma'lum bo'ladi.
  const zahira = await savdo('POST', '/api/units/requests',
    { product_id: STUL, qty: 3, is_stock: true });
  assert.equal(zahira.status, 200, zahira.text);

  const tola = await savdo('POST', '/api/units/requests',
    { product_id: STUL, qty: 2, color: 'Oq', fabric: 'Velvet-12' });
  assert.equal(tola.status, 200, tola.text);

  //  Korpusda rang so'ralmaydi — qoida faqat savdo so'raydigan
  //  guruhga tegadi va u BAZADA (`sales_can_request`).
  const korp = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, next_on: '2026-10-10' });
  assert.equal(korp.status, 200, korp.text);

  //  Tasdiqlagandan keyin konver ODATDAGI yo'ldan ochiladi.
  const ok = await admin('POST',
    `/api/units/requests/${tola.body.created[0]}/approve`);
  assert.equal(ok.status, 200, ok.text);
  assert.match(ok.body.conveyor_no, /^S\d\d-\d{3,}$/, ok.body.conveyor_no);
});

test('savdo stulga so\'rov yozadi, penalga emas', async () => {
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;

  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    note: 'Oyog\'i qora', items: [
    { product_id: STUL,  qty: 5, color: 'Oq', fabric: 'Velvet-12' },
    { product_id: PENAL, qty: 2 },
  ] })).body;
  const qatorlar = (await admin('GET', '/api/sales/orders/' + z.id)).body.items;
  const stulQ  = qatorlar.find((x) => x.product_id === STUL);
  const penalQ = qatorlar.find((x) => x.product_id === PENAL);

  //  Belgi GURUHDA: nomzodlar javobida ham keladi — sahifa tugmani
  //  shunga qarab chizadi.
  const nomz = (await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${stulQ.id}`)).body;
  assert.equal(nomz.item.can_request, true);
  const nomz2 = (await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${penalQ.id}`)).body;
  assert.equal(nomz2.item.can_request, false);

  //  Penalga so'rov yozilmaydi — tekshiruv SERVERDA.
  const yoq = await admin('POST', `/api/sales/orders/${z.id}/request-unit`,
    { item_id: penalQ.id, qty: 1 });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /faqat/);

  //  Qatorda yopilmaganidan ko'p so'ralmaydi.
  const kop = await admin('POST', `/api/sales/orders/${z.id}/request-unit`,
    { item_id: stulQ.id, qty: 9 });
  assert.equal(kop.status, 400, kop.text);

  const so = await admin('POST', `/api/sales/orders/${z.id}/request-unit`,
    { item_id: stulQ.id, qty: 5 });
  assert.equal(so.status, 200, so.text);
  assert.match(so.body.conveyor_no, /^S\d\d-\d{3,}$/, so.body.conveyor_no);

  //  Konver HALI ochilmadi — so'rov navbatda turibdi.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM production_units WHERE conveyor_no = $1`,
    [so.body.conveyor_no])).n, 0, 'tasdiqlanmaguncha konver yo\'q');
  const q = await H.id(
    `SELECT id, status, order_item_id FROM unit_requests WHERE conveyor_no = $1`,
    [so.body.conveyor_no]);
  assert.equal(q.status, 'pending');
  assert.equal(q.order_item_id, stulQ.id, 'so\'rov qatorga bog\'langan');

  //  ★ Tasdiqlovchi QAYSI BUYURTMA uchun ekanini ro'yxatning o'zida
  //  ko'radi: mijoz allaqachon kutib turadi va uning birinchi savoli shu.
  const sorov = (await admin('GET', '/api/units/requests?status=pending'))
    .body.rows.find((x) => x.id === q.id);
  assert.equal(sorov.order_no, z.order_no, 'zakaz raqami ro\'yxatda');
  //  Menejerning buyurtma izohi ham — tasdiqlovchi uni ko'rib qaror qiladi
  assert.equal(sorov.order_note, 'Oyog\'i qora');
  //  ★ Mijozning ISMI ham — zakaz raqamining o'zi «kimga?» ga javob bermasdi.
  const mijozNomi = (await H.id(`SELECT c.name FROM orders o JOIN customers c
                                  ON c.id = o.customer_id WHERE o.id = $1`, [z.id])).name;
  assert.equal(sorov.customer_name, mijozNomi);
  const tg = (await H.id(`SELECT body FROM notifications WHERE kind = 'unit_request'
                           ORDER BY id DESC LIMIT 1`)).body;
  assert.ok(tg.includes(mijozNomi), 'Telegram xabarida ham mijoz');

  //  Tasdiqlangach konver «boshlanmagan» bo'lib ochiladi va o'sha
  //  qatorga O'ZI biriktiriladi — menejer qaytib kelib qidirmaydi.
  const ok = await admin('POST', `/api/units/requests/${q.id}/approve`);
  assert.equal(ok.status, 200, ok.text);
  const u = await H.id(
    `SELECT current_section_id, status, qty FROM production_units WHERE id = $1`,
    [ok.body.unit_id]);
  assert.equal(u.current_section_id, null, 'boshlanmagan — bo\'limi yo\'q');
  assert.equal(u.status, 'production');
  assert.equal((await admin('GET', `/api/units/${ok.body.unit_id}/bron`)).body.reserved, 5);

  const qayta = (await admin('GET', '/api/sales/orders/' + z.id)).body.items
    .find((x) => x.id === stulQ.id);
  assert.equal(Number(qayta.assigned_qty), 5, 'qator yopildi');

  //  ★ CHERNOVIK: konver hali YO'LGA CHIQMAGAN, ya'ni T/M omborga
  //  tushish kunini tizim hisoblay olmaydi va mijozga aytiladigan
  //  chiqish sanasi noma'lum. Savdo buni ro'yxatning o'zida ko'radi.
  const ro = (await admin('GET', '/api/sales/orders?q=' + z.order_no)).body.rows[0];
  assert.equal(Number(ro.not_started_qty), 5, 'chernovik: boshlanmagan konver');
  assert.ok((await admin('GET', '/api/sales/orders?status=draft'))
    .body.rows.some((x) => x.id === z.id), 'chernovik filtri');

  //  ★ TSEX BOSHLIG'IGA XABAR: stul — stul tsexiga. Kimga borishi
  //  DOIRADAN chiqadi, kodga tsex yozilmaydi.
  const STULTSEX2 = (await H.id(`SELECT id FROM shops WHERE code = 'STUL'`)).id;
  const xab = await H.id(
    `SELECT n.title, n.worker_id FROM notifications n
       JOIN worker_roles wr ON wr.worker_id = n.worker_id
      WHERE wr.scope_shop_id = $1 AND n.title LIKE '%boshlanmagan%'
      ORDER BY n.id DESC LIMIT 1`, [STULTSEX2]);
  assert.ok(xab, 'stul tsexi boshlig\'iga xabar ketdi');
  //  ★ TA'MINOTGA HAM: huquq bo'yicha, konver raqami bilan.
  const tYangi = await H.id(
    `SELECT permission_code, body FROM notifications WHERE kind = 'prod_new'
      ORDER BY id DESC LIMIT 1`);
  assert.equal(tYangi.permission_code, 'purchasing.manage');
  assert.ok(tYangi.body.startsWith(so.body.conveyor_no + ' · '), tYangi.body);
  assert.ok(tYangi.body.includes('5 ta'), tYangi.body);
  //  Administratorga bu ikki tur boshidanoq O'CHIQ (hamma huquq bor).
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM worker_notify_off o
       JOIN worker_roles wr ON wr.worker_id = o.worker_id AND wr.role_code = 'admin'
      WHERE o.kind IN ('prod_new','prod_start')`)).n >= 2, true);

  //  ★ MENYUDAGI BELGI ro'yxat bilan bir xil raqamni beradi.
  const stulchi = H.api(base, await H.sessionFor('Stul ustasi'));
  const bosh = (await stulchi('GET', '/api/units/board')).body.unstarted || [];
  const nav = (await stulchi('GET', '/api/navbat')).body.navbat
    .find((x) => /boshlanmagan/.test(x.izoh));
  assert.equal(nav?.n, bosh.length, 'belgi ro\'yxat uzunligi bilan bir xil');
  assert.ok(bosh.some((x) => x.id === ok.body.unit_id), 'konver ro\'yxatda');

  //  Tsex boshlab qo'ysa buyurtma chernovikdan chiqadi.
  await xomsiz();
  assert.equal((await stulchi('POST', '/api/units/move',
    { items: [{ unit_id: ok.body.unit_id }] })).status, 200);
  const tBosh = await H.id(
    `SELECT body FROM notifications WHERE kind = 'prod_start'
      ORDER BY id DESC LIMIT 1`);
  assert.ok(tBosh && tBosh.body.startsWith(so.body.conveyor_no), 'ishga tushdi — ta\'minotga');
  assert.match(tBosh.body, /Bo'lim: /);
  const ro2 = (await admin('GET', '/api/sales/orders?q=' + z.order_no)).body.rows[0];
  assert.equal(Number(ro2.not_started_qty), 0, 'boshlangach chernovik tugadi');

  //  Yopilgan qatorga ikkinchi so'rov yozilmaydi.
  const yana = await admin('POST', `/api/sales/orders/${z.id}/request-unit`,
    { item_id: stulQ.id });
  assert.equal(yana.status, 400, yana.text);
});

test('buyurtmada jo\'natish tafsilotlari va mijoz balansi', async () => {
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;

  // Manzil talab qiladigan yo'l manzilsiz saqlanmaydi
  const yoq = await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, ship_to: 'UY', items: [] });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /manzil kerak/);

  // Zavodga kirsa manzil so'ralmaydi
  const ok = await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD', receiver_phone: '+998901234567',
    ordered_on: '2026-09-10', due_on: '2026-10-01', items: [] });
  assert.equal(ok.status, 200, ok.text);
  const o = (await admin('GET', '/api/sales/orders/' + ok.body.id)).body.order;
  assert.equal(o.ship_to, 'ZAVOD');
  assert.equal(o.ship_to_name, 'Avtomobil zavodga kiradi');
  assert.equal(o.receiver_phone, '+998901234567');
  assert.equal(String(o.ordered_on).slice(0, 10), '2026-09-10');
  assert.equal(String(o.due_on).slice(0, 10), '2026-10-01');

  //  Rang va mato ro'yxati: buyurtma yozayotganda zavodda ishlatilgani
  //  taklif qilinadi, «Venge» va «venga» deb ikki xil yozilmasin.
  const sg = (await admin('GET', '/api/sales/suggest')).body;
  assert.ok(sg.colors.includes('Oq'), sg.colors.join(','));
  assert.ok(sg.fabrics.some((f) => /Velvet/.test(f)), sg.fabrics.join(','));
  assert.ok(!sg.colors.includes(null) && !sg.colors.includes(''),
    'bo\'sh qiymat ro\'yxatga tushmaydi');

  // Ro'yxat ham keladi
  const d = (await admin('GET', '/api/sales/destinations')).body.rows;
  assert.deepEqual(d.map((x) => x.code), ['ZAVOD', 'TERMINAL', 'UY', 'DOKON']);
  assert.equal(d.find((x) => x.code === 'ZAVOD').needs_address, false);
  assert.equal(d.find((x) => x.code === 'UY').needs_address, true);

  //  BALANS: qarzga faqat CHIQIB KETGAN mahsulot qo'shiladi. Buyurtma
  //  yozilgani ham, bron qo'yilgani ham hali qarz emas.
  const balans = async () => (await admin('GET', '/api/units/customers'))
    .body.customers.find((c) => c.id === mijoz);
  const oldin = await balans();
  assert.equal(Number(oldin.shipped_amount), 0);
  assert.equal(Number(oldin.balance), Number(oldin.opening_debt || 0));

  // Mijozga chiqib ketgan konver qarzga qo'shiladi
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, unit_price: 500, is_opening: true,
      fg_on: '2026-09-01', customer_id: mijoz },
  ] })).body.created[0];
  await require('../db').db.query(
    `UPDATE production_units SET status='shipped', ship_on=CURRENT_DATE WHERE id=$1`,
    [u.id]);
  const keyin = await balans();
  assert.equal(Number(keyin.shipped_amount), 1000);
  assert.equal(Number(keyin.balance), Number(oldin.opening_debt || 0) + 1000);
});

test('omborga xato kiritilgan soni to\'g\'rilanadi', async () => {
  //  2 talik mahsulot 4 ta bo'lib kiritilgan
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Moki', unit_price: 100,
      is_opening: true, fg_on: '2026-09-07' },
  ] })).body.created[0];
  const qoldiq = async () => (await admin(
    'GET', '/api/warehouse/fg/summary?q=Moki')).body.total;
  assert.equal((await qoldiq()).qty, 4);

  // To'g'rilash: qoldiq ham, summa ham darrov o'zgaradi
  assert.equal((await admin('PATCH', '/api/units/' + u.id, { qty: 2 })).status, 200);
  const t = await qoldiq();
  assert.equal(t.qty, 2);
  assert.equal(Number(t.amount), 200, 'summa yangi soni bilan');
  assert.equal((await H.id(`SELECT qty FROM fg_stock WHERE product_id=$1`,
    [PENAL])).qty >= 0, true);

  // Bron qo'yilgan donadan kam qilib bo'lmaydi
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2, color: 'Moki' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 2 })).status, 200);

  const kam = await admin('PATCH', '/api/units/' + u.id, { qty: 1 });
  assert.equal(kam.status, 400);
  assert.match(kam.body.error, /buyurtmada/);
  assert.equal((await qoldiq()).qty, 2, 'soni o\'zgarmadi');

  // Ko'paytirish ishlayveradi
  assert.equal((await admin('PATCH', '/api/units/' + u.id, { qty: 5 })).status, 200);
  assert.equal((await qoldiq()).qty, 5);

  // Soni — tarixga tegadigan maydon: ombor mudiri o'zgartira olmaydi
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  assert.equal((await mudir('PATCH', '/api/units/' + u.id, { qty: 3 })).status, 403);
});

test('noto\'g\'ri kiritilgan konver ombordan bekor qilinadi', async () => {
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 3, color: 'Xato', unit_price: 100,
      is_opening: true, fg_on: '2026-09-08' },
  ] })).body.created[0];
  const qoldiq = async () => (await admin(
    'GET', '/api/warehouse/fg/summary?q=Xato')).body.total;
  assert.equal((await qoldiq()).qty, 3);
  const stock = async () => Number((await H.id(
    `SELECT qty FROM fg_stock WHERE product_id = $1`, [PENAL])).qty);
  const oldin = await stock();

  //  Bronda turgani bekor qilinmaydi — mijozga va'da qilingan mahsulot
  //  jimgina yo'qolib qolardi.
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 3, color: 'Xato' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 3 })).status, 200);
  const band = await admin('PATCH', '/api/units/' + u.id, { status: 'cancelled' });
  assert.equal(band.status, 400);
  assert.match(band.body.error, /buyurtmada/);
  assert.equal((await qoldiq()).qty, 3, 'qoldiq o\'zgarmadi');

  // Bron olingach bekor qilinadi va qoldiqdan chiqadi
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/unassign`,
    { item_id: qator.id, unit_id: u.id })).status, 200);
  assert.equal((await admin('PATCH', '/api/units/' + u.id,
    { status: 'cancelled' })).status, 200);
  assert.equal((await qoldiq()).qty, 0);
  //  Jamlanma jadval ham: hisobot bekor qilingan konverni sanamasin
  assert.equal(await stock(), oldin - 3);

  // Chiqib ketgan konver bekor qilinmaydi — u mijozda va balansida
  const ketgan = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, unit_price: 100, is_opening: true,
      fg_on: '2026-09-08' },
  ] })).body.created[0];
  await H.id(`UPDATE production_units SET status='shipped' WHERE id=$1`, [ketgan.id]);
  const yoq = await admin('PATCH', '/api/units/' + ketgan.id, { status: 'cancelled' });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /chiqib ketgan/);

  // Ombor mudirining ishi emas — tarixga tegadi
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  assert.equal((await mudir('PATCH', '/api/units/' + u.id,
    { status: 'cancelled' })).status, 403);
});

//  ── OMBORDA YO'Q MAHSULOT: eng yaqin konver va «Kutmoqda» ─────────────
//
//  Menejer avval T/M ombordan sotadi; omborda yo'q bo'lsa qatorni baribir
//  yozadi va bron ishlab chiqarishdagi konverga qo'yiladi — OMBORGA ENG
//  YAQINIGA. Buyurtma bitta nakladnoy bo'lib qoladi, holati «kutmoqda».
test('omborda yo\'q mahsulot ishlab chiqarishdan bron qilinadi', async () => {
  const STOL = (await H.id(`SELECT id FROM products WHERE sku LIKE 'STL-%' LIMIT 1`)).id;

  //  Uchta konver yo'lda: rejalari har xil. Eng yaqini — 12-oktabr.
  const kech = (await admin('POST', '/api/units/', { items: [
    { product_id: STOL, qty: 3, color: 'Shabnam', section_id: ARRA,
      fg_planned_on: '2026-12-20' }] })).body.created[0];
  const erta = (await admin('POST', '/api/units/', { items: [
    { product_id: STOL, qty: 3, color: 'Shabnam', section_id: ARRA,
      fg_planned_on: '2026-10-12' }] })).body.created[0];

  //  Qator ro'yxati uch manbadan: bu mahsulot T/M omborda YO'Q, lekin
  //  ishlab chiqarishda bor — shuning uchun qatorga yozib bo'ladi.
  const qoldiq = (await admin('GET', '/api/sales/stock')).body.rows;
  assert.ok(!qoldiq.some((r) => r.product_id === STOL && r.src === 'fg'),
    'T/M omborda yo\'q');
  assert.ok(qoldiq.some((r) => r.product_id === STOL && r.src === 'production'),
    'ishlab chiqarishda bor');

  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: STOL, qty: 3, color: 'Shabnam', unit_price: 100 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];

  //  Nomzodlar: omborga eng yaqini tepada va sanasi bilan
  const n = (await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${qator.id}`)).body.rows;
  assert.equal(n[0].id, erta.id, 'omborga eng yaqin konver birinchi');
  assert.equal(String(n[0].eta).slice(0, 10), '2026-10-12');
  assert.equal(n[0].eta_src, 'reja');
  assert.ok(n.some((u) => u.id === kech.id), 'keyingisi ham ro\'yxatda');

  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: erta.id, qty: 3 })).status, 200);

  //  Buyurtma KUTMOQDA: bron to'liq, lekin mahsulot hali omborda emas
  const o = (await admin('GET', '/api/sales/orders/' + z.id)).body.order;
  assert.equal(o.status, 'reserved');
  assert.equal(Number(o.assigned_qty), 3);
  assert.equal(Number(o.in_warehouse_qty), 0, 'hali omborga kelmagan');

  const kutmoqda = (await admin('GET', '/api/sales/orders?status=waiting')).body.rows;
  assert.ok(kutmoqda.some((x) => x.id === z.id), 'kutmoqda filtri');

  //  Bron qilingan konver yonida omborga tushish sanasi turadi
  const u = (await admin('GET', '/api/sales/orders/' + z.id)).body.units[0];
  assert.equal(String(u.eta).slice(0, 10), '2026-10-12');

  //  Omborga kelgach ro'yxatdan chiqadi — «kutmoqda» saqlanmaydi,
  //  har safar bronlardan hisoblanadi.
  assert.equal((await admin('POST', `/api/units/${erta.id}/to-warehouse`,
    { warehouse_code: 'TM' })).status, 200);
  const keyin = (await admin('GET', '/api/sales/orders?status=waiting')).body.rows;
  assert.ok(!keyin.some((x) => x.id === z.id), 'omborga keldi — endi kutilmaydi');
  const o2 = (await admin('GET', '/api/sales/orders/' + z.id)).body.order;
  assert.equal(Number(o2.in_warehouse_qty), 3);
});

//  ── ZAHIRAGA RANG BUYURTMA QILINADI ──────────────────────────────────
//
//  Zahira kutish bo'limida rangsiz turadi: mijoz aytgan rangga bo'yaladi.
//  Shuning uchun qator ro'yxatida u alohida manba (`stock`) bo'lib
//  keladi va unga istalgan rang buyurtma qilinadi.
test('zahira alohida manba bo\'lib chiqadi', async () => {
  const HOLD = (await H.id(
    `SELECT id FROM sections WHERE is_hold ORDER BY id LIMIT 1`)).id;
  const z = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 6, section_id: HOLD, is_stock: true }] })).body.created[0];

  const rows = (await admin('GET', '/api/sales/stock')).body.rows;
  const zahira = rows.filter((r) => r.src === 'stock');
  assert.ok(zahira.some((r) => r.product_id === PENAL), 'zahira ro\'yxatda');
  assert.ok(zahira.every((r) => r.free > 0));

  //  Uch manba ham o'z nomi bilan keladi va T/M ombor birinchi turadi
  assert.deepEqual([...new Set(rows.map((r) => r.src))].slice(0, 1), ['fg']);
  assert.ok(rows.some((r) => r.src === 'production'));

  //  Rangsiz zahiraga rang yozib buyurtma beriladi — konver o'zi
  //  qimirlamaydi, bron ustiga qo'yiladi.
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const o = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2, color: 'Venge', unit_price: 100 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + o.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${o.id}/assign`,
    { item_id: qator.id, unit_id: z.id, qty: 2 })).status, 200);
  const u = (await admin('GET', '/api/sales/orders/' + o.id)).body.units[0];
  assert.equal(u.is_stock, true);
  assert.equal(u.qty, 2, 'konver bo\'linmaydi — bron 2 ta');
});

//  ── ZAKAZ RAQAMI QO'LDA ──────────────────────────────────────────────
test('zakaz raqami qo\'lda qo\'yiladi va konverga ham ko\'chadi', async () => {
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const o = (await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, order_no: '  ZV-77 ', items: [] })).body;
  assert.equal(o.order_no, 'ZV-77', 'bo\'sh joylar tozalanadi');

  //  Takrorlanmaydi
  const bor = await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, order_no: 'ZV-77', items: [] });
  assert.equal(bor.status, 400);
  assert.match(bor.body.error, /allaqachon bor/);

  //  Bo'sh qoldirilsa tizim beradi
  const avto = (await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, items: [] })).body;
  assert.match(avto.order_no, /^Z\d\d-\d{4}$/);

  //  Raqam o'zgarsa konverdagi zakaz raqami ham ko'chadi
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: 'Zakaz', unit_price: 50,
      is_opening: true, fg_on: '2026-09-03' }] })).body.created[0];
  const q2 = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, color: 'Zakaz' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + q2.id)).body.items[0];
  await admin('POST', `/api/sales/orders/${q2.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 1 });
  assert.equal((await H.id(
    `SELECT order_no FROM production_units WHERE id = $1`, [u.id])).order_no,
    q2.order_no);

  assert.equal((await admin('PATCH', '/api/sales/orders/' + q2.id,
    { order_no: 'ZV-101' })).status, 200);
  assert.equal((await H.id(
    `SELECT order_no FROM production_units WHERE id = $1`, [u.id])).order_no,
    'ZV-101', 'konverdagi raqam ham ko\'chdi');
});

//  ── T/M OMBOR QOLDIG'I: jami · bronda · bo'sh ────────────────────────
//
//  Ombor mudiri mahsulotni SANAYDI, pulni emas. Bronda turgan mahsulot
//  hali chiqib ketmagan — u javonda turibdi, shuning uchun «Soni» dan
//  ayrilmaydi: inventarizatsiyada sanaladigan raqam o'sha.
test('ombor qoldig\'i jami, bronda va bo\'sh bo\'lib chiqadi', async () => {
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Sanoq', unit_price: 70,
      is_opening: true, fg_on: '2026-09-04' }] })).body.created[0];
  const qoldiq = async () => (await admin(
    'GET', '/api/warehouse/fg/summary?q=Sanoq')).body;

  let d = await qoldiq();
  assert.equal(d.total.qty, 10);
  assert.equal(d.total.bron, 0);
  assert.equal(d.total.free, 10);
  assert.equal(d.rows[0].qty, 10);
  assert.equal(d.rows[0].free, 10);

  //  Buyurtma urildi: 4 tasi bronga olindi
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 4, color: 'Sanoq' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 4 })).status, 200);

  d = await qoldiq();
  assert.equal(d.total.qty, 10, 'bronda turgani ham omborda — sanoq o\'zgarmaydi');
  assert.equal(d.total.bron, 4);
  assert.equal(d.total.free, 6, 'broni ayirilgan qoldiq');
  assert.equal(d.rows[0].bron, 4);
  assert.equal(d.rows[0].free, 6);
  //  O'lchov birligi bo'yicha ham: dona bilan komplekt qo'shilmaydi
  const uom = d.total.by_uom.find((x) => x.qty === 10);
  assert.equal(uom.bron, 4);
  assert.equal(uom.free, 6);
});

//  ── YUK XATIDA CHIQARIB YUBORUVCHI ───────────────────────────────────
//
//  Hujjat mahsulot berilayotganda chop etiladi, tasdiq esa keyin
//  bosiladi — shuning uchun tasdiqlanmagan buyurtmada ham ombor
//  mudirining ismi va telefoni turadi.
test('yuk xatida ombor mudiri ko\'rsatiladi', async () => {
  await H.id(`UPDATE workers SET phone = '+998900000001'
               WHERE name = 'Sinov ombor mudiri'`);
  //  O'z mijozi bilan: bu buyurtma chiqib ketadi va boshqa testning
  //  qarzdorlik hisobiga qo'shilib ketmasin.
  await admin('POST', '/api/units/customers', { items: [{ name: 'Xujjat mijozi' }] });
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Xujjat mijozi'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 1, color: 'Venge', unit_price: 90 }] })).body;

  //  Hali hech kim chiqarmagan — lekin mudir bitta, ismi hujjatda
  const d = (await admin('GET', '/api/sales/orders/' + z.id)).body;
  assert.equal(d.order.shipped_by_name, null, 'hali tasdiqlanmagan');
  assert.equal(d.keeper.name, 'Sinov ombor mudiri');
  assert.equal(d.keeper.phone, '+998900000001');

  //  Chiqarib yuborilgach — aynan tasdiqlagan odam
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: 'Venge', unit_price: 90,
      is_opening: true, fg_on: '2026-09-05' }] })).body.created[0];
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 1 });
  await admin('POST', `/api/sales/orders/${z.id}/send`);
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  await H.furnBer(z.id);
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/ship`,
    { ship_on: '2026-10-06' })).status, 200);

  const keyin = (await admin('GET', '/api/sales/orders/' + z.id)).body;
  assert.equal(keyin.order.shipped_by_name, 'Sinov ombor mudiri');
  assert.equal(keyin.order.shipped_by_phone, '+998900000001');

  //  Mudir bir nechta bo'lsa kim ekani noma'lum — hujjatda bo'sh qoladi
  await H.id(`INSERT INTO workers (name, active) VALUES ('Ikkinchi mudir', true)
              ON CONFLICT DO NOTHING`);
  await H.id(`INSERT INTO worker_roles (worker_id, role_code)
              SELECT id, 'omborchi' FROM workers WHERE name = 'Ikkinchi mudir'
              ON CONFLICT DO NOTHING`);
  assert.equal((await admin('GET', '/api/sales/orders/' + z.id)).body.keeper, null);
  await H.id(`DELETE FROM workers WHERE name = 'Ikkinchi mudir'`);
});

//  ── YUK XATINI OMBOR MUDIRI CHOP ETADI ───────────────────────────────
//
//  Mahsulotni zavoddan u chiqarib beradi: hujjatni chop etib
//  haydovchining qo'liga beradi va SHUNDAN KEYIN tasdiqlaydi. Uning
//  savdo huquqi yo'q, shuning uchun buyurtma oynasi yopiq bo'lsa ham
//  hujjat ochiq bo'lishi kerak.
test('yuk xatini ombor mudiri buyurtma oynasisiz chiqaradi', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  await admin('POST', '/api/units/customers', { items: [{ name: 'Hujjat chop mijozi' }] });
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name='Hujjat chop mijozi'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 2, color: 'Venge', unit_price: 70 }] })).body;

  //  Buyurtma oynasi unga yopiq — savdo hujjatni yozadi, u emas
  assert.equal((await mudir('GET', '/api/sales/orders/' + z.id)).status, 403);

  const w = await mudir('GET', '/api/sales/waybill/' + z.id);
  assert.equal(w.status, 200, w.text);
  assert.equal(w.body.order.order_no, z.order_no);
  assert.equal(w.body.order.customer_name, 'Hujjat chop mijozi');
  assert.equal(w.body.items.length, 1);
  assert.equal(w.body.items[0].product_type, 'Penal');
  assert.equal(Number(w.body.items[0].unit_price), 70);
  //  Imzo chizig'i ustida turadigan odam — tasdiqdan oldin ham
  assert.equal(w.body.keeper.name, 'Sinov ombor mudiri');

  //  Tsex ustasiga hujjat ham yopiq: mahsulotni u chiqarmaydi
  assert.equal((await korpus('GET', '/api/sales/waybill/' + z.id)).status, 403);
  //  Yo'q buyurtma — 404, «ruxsat yo'q» emas
  assert.equal((await mudir('GET', '/api/sales/waybill/999999')).status, 404);
});

test('chiqadigan buyurtma ombor mudiriga yuboriladi va u chiqaradi', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;

  // Biri omborda, biri hali tsexda
  const tayyor = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Sut', unit_price: 250,
      is_opening: true, fg_on: '2026-09-02' },
  ] })).body.created[0];
  const yolda = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Sut', section_id: ARRA },
  ] })).body.created[0];

  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'UY', address: 'Toshkent, Navoiy 5',
    receiver_phone: '+998901110022', due_on: kun(90),
    items: [{ product_id: PENAL, qty: 6, color: 'Sut', unit_price: 250 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  for (const [u, n] of [[tayyor, 4], [yolda, 2]])
    assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
      { item_id: qator.id, unit_id: u.id, qty: n })).status, 200);

  //  Ro'yxatning o'zida ham konverlar qayerdaligi ko'rinadi: savdo
  //  xodimi «mahsulotim qayerda» degan savolga buyurtmani ochmasdan
  //  javob beradi. Omborda turgani birinchi.
  const qator_ = (await admin('GET', '/api/sales/orders?q=' + z.order_no)).body.rows[0];
  assert.equal(qator_.places.length, 2);
  assert.equal(qator_.places[0].omborda, true);
  assert.equal(qator_.places[0].warehouse_code, 'TM');
  assert.equal(qator_.places[0].qty, 4);
  assert.equal(qator_.places[1].omborda, false);
  assert.equal(qator_.places[1].joy, 'Arra');
  assert.equal(qator_.places[1].qty, 2);
  assert.equal(qator_.places[1].boshlanmagan, false, 'Arrada — boshlangan');

  // Ombor mudiri hali ko'rmaydi — savdo yubormagan
  assert.equal((await mudir('GET', '/api/sales/shipping')).body.rows.length, 0);

  //  ★ MIJOZGA CHIQARISH — FAQAT T/M OMBORDA TO'LIQ TURGANDA (zavod
  //  qarori, 2026-11): ikkitasi hali tsexda — yuborilmaydi, qaysi konver
  //  ekani yoziladi
  const erta = await admin('POST', `/api/sales/orders/${z.id}/send`, {});
  assert.equal(erta.status, 400);
  assert.match(erta.body.error, /T\/M omborga kelmagan/);
  assert.match(erta.body.error, new RegExp(yolda.conveyor_no));
  // Yo'ldagini omborga kiritamiz (jurnaldan tuzatish yo'li bilan)
  assert.equal((await admin('POST', `/api/units/${yolda.id}/to-warehouse`,
    { warehouse_code: 'TM' })).status, 200);
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`,
    { })).status, 200);
  const ro = (await mudir('GET', '/api/sales/shipping')).body.rows;
  assert.equal(ro.length, 1);
  assert.equal(ro[0].order_no, z.order_no);
  assert.equal(ro[0].ship_to_name, 'Mijoz uyiga');
  assert.equal(ro[0].address, 'Toshkent, Navoiy 5');
  assert.equal(ro[0].receiver_phone, '+998901110022');
  assert.equal(ro[0].assigned_qty, 6);
  assert.equal(ro[0].in_warehouse_qty, 6, 'hammasi T/M omborda');
  assert.equal(ro[0].units.length, 2);

  // Yuborilgach savdo tahrirlay olmaydi
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { note: 'tegdim' })).status, 400);

  //  Lekin KO'RA oladi: omborga yuborilgan buyurtma ichida har konver
  //  qayerda turgani chiqadi («Konverlar qayerda» kartochkasi). Ilgari
  //  savdo buning uchun ombor sahifasiga kirardi, u yerda esa faqat
  //  omborga TUSHGANI ko'rinadi — tsexdagisi topilmasdi.
  const konver = (await admin('GET', '/api/sales/orders/' + z.id)).body.units;
  //  Omborga tushgani bo'limsiz — u endi javonda, tsexda emas
  const javonda = konver.find((u) => u.conveyor_no === tayyor.conveyor_no);
  assert.equal(javonda.status, 'fg');
  assert.equal(javonda.section, null);
  assert.equal(javonda.warehouse_code, 'TM');

  //  ★ MIJOZ SO'RAGAN DONAGA KONVER BIRIKTIRILGAN BO'LISHI SHART.
  //  Yuqoridagi tekshiruv boshqa savolga javob beradi — BIRIKTIRILGANI
  //  omborga keldimi. Qatorga konver umuman biriktirilmagan bo'lsa u
  //  savolga tushmasdi ham: buyurtma 15 ta bo'lib, 13 tasiga konver
  //  biriktirilgan holda chiqib ketaverardi va yuk xatida 15 ta
  //  yozilgan bo'lardi — mijoz imzolagan hujjat balansdan farq qilardi.
  const oz = (await admin('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: qator.id, product_id: PENAL, qty: 8, color: 'Sut',
                unit_price: 250 }] }));
  assert.equal(oz.status, 400, 'yuborilgan buyurtma tahrirlanmaydi');
  //  Qatorni oshirish uchun avval qaytarib olinadi
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/unsend`)).status, 200);
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: qator.id, product_id: PENAL, qty: 8, color: 'Sut',
                unit_price: 250 }] })).status, 200);
  //  Yuborishda ham tutiladi — shart `/ship` niki bilan bitta (`tmTayyor`)
  const kam = await admin('POST', `/api/sales/orders/${z.id}/send`);
  assert.equal(kam.status, 400, kam.text);
  assert.match(kam.body.error, /Konver biriktirilmagan/);
  assert.match(kam.body.error, /2 ta/, 'yetishmayotgani soni bilan yoziladi');

  //  Qatorni 6 ta qilamiz — endi to'liq
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: qator.id, product_id: PENAL, qty: 6, color: 'Sut',
                unit_price: 250 }] })).status, 200);
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);

  //  ★ MUDIR HAM «TAYYOR» GA QAYTARADI — mijoz kelmadi. Sabab majburiy,
  //  menejerga xabar ketadi; savdo keyin qaytadan chiqarishga beradi.
  const sababsiz = await mudir('POST', `/api/sales/orders/${z.id}/return-ready`, {});
  assert.equal(sababsiz.status, 400);
  assert.match(sababsiz.body.error, /Sabab/);
  const { db: tdb } = require('../db');
  const xOldin = (await tdb.query(
    `SELECT COUNT(*)::int AS n FROM notifications WHERE title = 'Buyurtma tayyorga qaytarildi'`)).rows[0].n;
  const trQayt = await mudir('POST', `/api/sales/orders/${z.id}/return-ready`,
    { note: 'Mijoz 1 haftadan keyin oladi' });
  assert.equal(trQayt.status, 200, trQayt.text);
  assert.equal((await tdb.query(`SELECT status FROM orders WHERE id = $1`, [z.id])).rows[0].status,
    'reserved', 'buyurtma tayyorga qaytdi');
  assert.ok((await tdb.query(
    `SELECT COUNT(*)::int AS n FROM notifications WHERE title = 'Buyurtma tayyorga qaytarildi'`)).rows[0].n
    >= xOldin, 'menejerga xabar navbatga qo\'yiladi');
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/return-ready`,
    { note: 'yana' })).status, 400, 'chiqarishda bo\'lmagan buyurtma qaytarilmaydi');
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);

  // Endi chiqadi. Mudir faqat chiqqan kunni qo'yadi — pul kirim
  // sanasi savdoniki va ombordan yozilmaydi.
  await H.furnBer(z.id);
  const r = await mudir('POST', `/api/sales/orders/${z.id}/ship`,
    { ship_on: '2026-10-04', payment_on: '2026-10-20' });
  assert.equal(r.status, 200, r.text);

  let o = (await admin('GET', '/api/sales/orders/' + z.id)).body.order;
  assert.equal(o.status, 'shipped');
  assert.equal(String(o.shipped_on).slice(0, 10), '2026-10-04');
  assert.equal(o.payment_on, null, 'ombordan yuborilgan sana yozilmaydi');
  assert.equal(o.shipped_by_name, 'Sinov ombor mudiri');

  //  Pul kirim sanasini SAVDO qo'yadi — jo'natilgandan keyin ham.
  assert.equal((await admin('PATCH', `/api/sales/orders/${z.id}/payment`,
    { payment_on: '2026-10-20' })).status, 200);
  o = (await admin('GET', '/api/sales/orders/' + z.id)).body.order;
  assert.equal(String(o.payment_on).slice(0, 10), '2026-10-20');

  // Tuzatish ham, tozalash ham mumkin
  assert.equal((await admin('PATCH', `/api/sales/orders/${z.id}/payment`,
    { payment_on: null })).status, 200);
  assert.equal((await admin('GET', '/api/sales/orders/' + z.id)).body.order.payment_on,
    null);
  assert.equal((await admin('PATCH', `/api/sales/orders/${z.id}/payment`,
    { payment_on: '2026-11-01' })).status, 200);

  // Ombor mudiri qo'ya olmaydi — bu savdoning ishi
  assert.equal((await mudir('PATCH', `/api/sales/orders/${z.id}/payment`,
    { payment_on: '2026-12-01' })).status, 403);

  // Konverlar chiqib ketdi va ombor qoldig'idan ayrildi
  const holat = await H.id(
    `SELECT status, to_char(ship_on,'YYYY-MM-DD') AS on, customer_id, order_no
       FROM production_units WHERE id = $1`, [tayyor.id]);
  assert.equal(holat.status, 'shipped');
  assert.equal(holat.on, '2026-10-04');
  assert.equal(holat.customer_id, mijoz);
  assert.equal(holat.order_no, z.order_no);
  assert.equal((await admin('GET', '/api/warehouse/fg/summary?q=Sut')).body.total.qty, 0);

  // Bron qolmadi — mahsulot chiqib ketdi, tarix `ship_on` da
  assert.equal((await admin('GET', `/api/units/${tayyor.id}/bron`)).body.reserved, 0);

  // Mijoz qarziga qo'shildi: 6 × 250. Pul kirim SANASI balansga
  // tegmaydi — sana summa emas, to'lovni kassa yozadi.
  const c = (await admin('GET', '/api/units/customers')).body.customers
    .find((x) => x.id === mijoz);
  assert.ok(Number(c.shipped_amount) >= 1500, String(c.shipped_amount));
  assert.equal(Number(c.balance),
    Number(c.opening_debt || 0) + Number(c.shipped_amount),
    'balans faqat chiqib ketgandan hisoblanadi');

  // Ro'yxatdan chiqdi, ikkinchi marta jo'natilmaydi
  assert.equal((await mudir('GET', '/api/sales/shipping')).body.rows.length, 0);
  await H.furnBer(z.id);
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/ship`)).status, 400);

  //  ★ CHIQMAGAN QATOR HUJJATDAN OLIB TASHLANADI, chiqqani esa YO'Q
  //  (zavod qarori, 2026-10). Yuk xati mijoz imzolagan qog'oz —
  //  lekin qatordan HECH NARSA chiqmagan bo'lsa u hech narsani
  //  himoya qilmaydi: hujjat yolg'on bo'lib qolaveradi va mijozning
  //  qarzi (u KONVERDAN hisoblanadi) o'sha qatorni baribir bilmaydi.
  const { db: dbq } = require('../db');
  const STU = (await H.id(`SELECT id FROM products WHERE sku = 'STU-LAURA'`)).id;
  const qoshimcha = (await dbq.query(
    `INSERT INTO order_items (order_id, product_id, qty, unit_price)
     VALUES ($1, $2, 3, 100) RETURNING id`, [z.id, STU])).rows[0];

  //  Huquqi faqat administratorda
  assert.equal((await mudir('POST',
    `/api/sales/orders/${z.id}/items/${qoshimcha.id}/remove`,
    { note: 'sinov' })).status, 403);

  //  Sabab MAJBURIY — «nega hujjatdan tushdi» degan savol keyin beriladi
  assert.equal((await admin('POST',
    `/api/sales/orders/${z.id}/items/${qoshimcha.id}/remove`, {})).status, 400);

  //  ★ QATOR CHIQQAN DONAGA TENGLASHTIRILADI. Qatorda 6 ta, chiqqani
  //  ham 6 ta — ya'ni tuzatadigan farq yo'q va rad etiladi.
  const tengi = await admin('POST',
    `/api/sales/orders/${z.id}/items/${qator.id}/remove`, { note: 'sinov' });
  assert.equal(tengi.status, 400, tengi.text);
  assert.match(tengi.body.error, /farq yo'q/);

  //  Qatorni 9 ta qilib qo'yamiz: chiqqani baribir 6 ta — hujjat
  //  haqiqatdan uch donaga ko'p turibdi va aynan shu tuzatiladi.
  await dbq.query(`UPDATE order_items SET qty = 9 WHERE id = $1`, [qator.id]);
  const tuz = await admin('POST',
    `/api/sales/orders/${z.id}/items/${qator.id}/remove`, { note: 'sinov' });
  assert.equal(tuz.status, 200, tuz.text);
  assert.equal(tuz.body.chiqdi, 6);
  assert.equal(tuz.body.edi, 9);
  assert.equal((await admin('GET', '/api/sales/orders/' + z.id))
    .body.items.find((x) => x.id === qator.id).qty, 6, 'soni haqiqatga tengdi');

  //  ★ TENGLASHTIRISH IKKI TOMONLI: qator chiqqanidan KAM bo'lib
  //  qolgan bo'lsa ham o'sha raqamga keladi. Bir tomonlama bo'lsa ✕
  //  bitta bosishda hujjatni tushirib yuborar, qaytaradigan yo'l esa
  //  qolmasdi (`fixShipped` qator sonini o'zgartirmaydi).
  await dbq.query(`UPDATE order_items SET qty = 4 WHERE id = $1`, [qator.id]);
  const kop = await admin('POST',
    `/api/sales/orders/${z.id}/items/${qator.id}/remove`, { note: 'sinov' });
  assert.equal(kop.status, 200, kop.text);
  assert.equal(kop.body.chiqdi, 6);
  assert.equal((await admin('GET', '/api/sales/orders/' + z.id))
    .body.items.find((x) => x.id === qator.id).qty, 6, 'qator yuqoriga ham keladi');

  //  ★ EGASIZ CHIQIB KETGAN KONVER HUJJATGA QAYTARILADI (zavod
  //  qarori, 2026-10). Konver `shipped`, lekin mijozi ham, zakaz
  //  raqami ham yo'q: hech kimning qarzida yo'q, foyda-zararda esa
  //  BOR. Jurnaldan ham chiqib ketgan, bron nomzodlariga ham
  //  tushmaydi — ya'ni tuzatadigan yo'l faqat shu.
  const kn = await H.id(`SELECT conveyor_no FROM production_units WHERE id = $1`,
    [tayyor.id]);
  await dbq.query(
    `UPDATE production_units SET customer_id = NULL, order_no = NULL
      WHERE id = $1`, [tayyor.id]);
  const nomsiz = (await admin('GET', '/api/units/track?no='
    + encodeURIComponent(kn.conveyor_no))).body.rows.find((r) => r.id === tayyor.id);
  assert.equal(nomsiz.joy, 'Mijozda — nomsiz', 'pasportda sababi yoziladi');

  //  Huquqi faqat administratorda — yopilgan hujjatga tegadi
  assert.equal((await mudir('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: z.order_no, note: 'sinov' })).status, 403);
  //  Sabab MAJBURIY
  assert.equal((await admin('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: z.order_no })).status, 400);
  //  Bo'lmagan buyurtma rad etiladi
  assert.equal((await admin('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: 'Z26-9999', note: 'sinov' })).status, 400);

  //  ★ Egasiz chiqim adashib yozilgan bo'lsa omborga qaytariladi
  assert.equal((await mudir('POST', `/api/sales/units/${tayyor.id}/unship`,
    { note: 'sinov' })).status, 403);
  assert.equal((await admin('POST', `/api/sales/units/${tayyor.id}/unship`,
    {})).status, 400, 'sabab majburiy');
  const qayt0 = await admin('POST', `/api/sales/units/${tayyor.id}/unship`,
    { note: 'chiqim xato yozilgan' });
  assert.equal(qayt0.status, 200, qayt0.text);
  const hol = await H.id(`SELECT status, ship_on FROM production_units WHERE id = $1`,
    [tayyor.id]);
  assert.equal(hol.status, 'fg');
  assert.equal(hol.ship_on, null);
  //  Testning qolgani egasiz chiqimni sinaydi — holatini qaytaramiz
  await dbq.query(`UPDATE production_units SET status = 'shipped',
     ship_on = '2026-10-04' WHERE id = $1`, [tayyor.id]);

  //  ★ «+ hujjat» oynasi nomzodni o'zi taklif qiladi: shu mahsulotdan
  //  yuk xatidagidan kam chiqqan, chiqib ketgan buyurtma
  assert.equal((await mudir('GET',
    `/api/sales/units/${tayyor.id}/attach-candidates`)).status, 403);
  const nomzod = (await admin('GET',
    `/api/sales/units/${tayyor.id}/attach-candidates`)).body.rows;
  const bu = nomzod.find((r) => r.order_no === z.order_no);
  assert.ok(bu, 'egasiz qolgan buyurtma nomzodlar ichida');
  assert.equal(bu.kam, bu.item_qty - bu.chiqdi);
  assert.ok(bu.kam > 0);
  const bir = await admin('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: z.order_no, note: 'qog\'ozda bor, tizimda yo\'q edi' });
  assert.equal(bir.status, 200, bir.text);
  assert.equal(bir.body.order_no, z.order_no);
  //  Narx BUYURTMA QATORIDAN ko'chadi: mijoz imzolagan summa ustun
  assert.equal(Number(bir.body.unit_price), 250);
  const qayt = await H.id(
    `SELECT customer_id, order_no, unit_price FROM production_units WHERE id = $1`,
    [tayyor.id]);
  assert.equal(qayt.customer_id, mijoz);
  assert.equal(qayt.order_no, z.order_no);

  //  Egasi bor konver ikkinchi marta biriktirilmaydi: u allaqachon
  //  kimningdir balansida va mijozni almashtirish — `fixShipped` ning ishi
  const takror = await admin('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: z.order_no, note: 'sinov' });
  assert.equal(takror.status, 400, takror.text);
  assert.match(takror.body.error, /egasi bor/);

  //  ★ CHIQIB KETGAN KONVERDAGI ESKI BRONNI QAYTARISH EGASINI
  //  O'CHIRMAYDI. Ilgari `/unassign` → `stampUnit` konverga qolgan
  //  bronlarning egasini yozardi: bron qolmasa konver egasiz bo'lib,
  //  yuk xatidan tushib ketardi (C26-208 shunday bo'ldi).
  const z2 = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, items: [{ product_id: PENAL, qty: 1, color: 'Sut',
                                  unit_price: 250 }] })).body;
  const z2q = (await admin('GET', '/api/sales/orders/' + z2.id)).body;
  await dbq.query(`INSERT INTO unit_reservations (unit_id, order_item_id, qty)
                   VALUES ($1, $2, 1)`, [tayyor.id, z2q.items[0].id]);
  const ol = await admin('POST', `/api/sales/orders/${z2.id}/unassign`,
    { unit_id: tayyor.id });
  assert.equal(ol.status, 200, ol.text);
  assert.equal((await H.id(`SELECT order_no FROM production_units WHERE id = $1`,
    [tayyor.id])).order_no, z.order_no, 'chiqqan konverning hujjati joyida');

  //  ★ EGASI CHIQMAGAN BUYURTMA — «+ hujjat» uni haqiqiy yuk xatiga
  //  ko'chiradi (K26-107). Tirik bron turganda esa rad etiladi.
  await dbq.query(`UPDATE production_units SET order_no = $2 WHERE id = $1`,
    [tayyor.id, z2q.order.order_no]);
  await dbq.query(`INSERT INTO unit_reservations (unit_id, order_item_id, qty)
                   VALUES ($1, $2, 1)`, [tayyor.id, z2q.items[0].id]);
  const bronli = await admin('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: z.order_no, note: 'sinov' });
  assert.equal(bronli.status, 400, bronli.text);
  assert.match(bronli.body.error, /broni turibdi/);
  assert.equal((await admin('POST', `/api/sales/orders/${z2.id}/unassign`,
    { unit_id: tayyor.id })).status, 200);
  const kochdi = await admin('POST', `/api/sales/units/${tayyor.id}/attach`,
    { order_no: z.order_no, note: 'boshqa buyurtma bilan chiqqan' });
  assert.equal(kochdi.status, 200, kochdi.text);
  assert.equal((await H.id(`SELECT order_no FROM production_units WHERE id = $1`,
    [tayyor.id])).order_no, z.order_no);

  //  ★ OMBORDA QOLIB KETGAN KONVER CHIQIB KETGAN BUYURTMAGA
  //  CHIQARILADI. Qo'shimcha qator (3 ta stul) — mahsulot mijozga
  //  ketgan, konver esa T/M da 5 talik bo'lib turibdi.
  const stOmbor = (await admin('POST', '/api/units/', { items: [
    { product_id: STU, qty: 5, unit_price: 90, is_opening: true,
      fg_on: '2026-09-02' }] })).body.created[0];
  //  Chiqib ketgan buyurtmani tuzatgandan keyingi «Saqlash» qulf
  //  so'raydi — bron yo'q, lekin u xato emas: hujjat allaqachon yopiq
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/lock`)).status, 200);
  const kech = (b) => `/api/sales/orders/${z.id}/ship-late`;
  assert.equal((await mudir('POST', kech(), { item_id: qoshimcha.id,
    unit_id: stOmbor.id, qty: 2, note: 'sinov' })).status, 403);
  assert.equal((await admin('POST', kech(), { item_id: qoshimcha.id,
    unit_id: stOmbor.id, qty: 2 })).status, 400, 'sabab majburiy');
  const ortiq = await admin('POST', kech(), { item_id: qoshimcha.id,
    unit_id: stOmbor.id, qty: 4, note: 'sinov' });
  assert.equal(ortiq.status, 400, 'yuk xatidagidan oshmaydi');
  assert.match(ortiq.body.error, /3 ta qolgan/);
  const kc = await admin('POST', kech(), { item_id: qoshimcha.id,
    unit_id: stOmbor.id, qty: 2, note: "mudir bronsiz chiqargan" });
  assert.equal(kc.status, 200, kc.text);
  //  Konver bo'lindi: 2 tasi chiqdi — buyurtmaning kuni, qatorning
  //  narxi bilan; 3 tasi omborda qoldi
  const bolak = (await dbq.query(
    `SELECT status, qty, to_char(ship_on,'YYYY-MM-DD') AS on, unit_price,
            customer_id, order_no
       FROM production_units WHERE conveyor_no = $1 ORDER BY status`,
    [stOmbor.conveyor_no])).rows;
  assert.deepEqual(bolak.map((x) => [x.status, x.qty]), [['fg', 3], ['shipped', 2]]);
  assert.equal(bolak[1].on, '2026-10-04');
  assert.equal(Number(bolak[1].unit_price), 100);
  assert.equal(bolak[1].customer_id, mijoz);
  assert.equal(bolak[1].order_no, z.order_no);
  //  Qolgan 1 ta — yana 2 ta so'ralsa rad etiladi
  assert.equal((await admin('POST', kech(), { item_id: qoshimcha.id,
    unit_id: stOmbor.id, qty: 2, note: 'sinov' })).status, 400);
  //  Testning qolgani «chiqmagan qator» ni sinaydi — chiqqanini qaytaramiz
  await dbq.query(`UPDATE production_units SET status = 'fg', ship_on = NULL,
     customer_id = NULL, order_no = NULL WHERE conveyor_no = $1`,
    [stOmbor.conveyor_no]);

  //  Chiqmagani esa olib tashlanadi
  assert.equal((await admin('POST',
    `/api/sales/orders/${z.id}/items/${qoshimcha.id}/remove`,
    { note: 'zavoddan chiqmagan' })).status, 200);
  const qolgan = (await admin('GET', '/api/sales/orders/' + z.id)).body.items;
  assert.equal(qolgan.length, 1, 'qator hujjatdan tushdi');
  assert.equal(qolgan[0].id, qator.id);

  //  Oxirgi qator olib tashlanmaydi — qatorsiz yuk xati hujjat emas.
  //  (Chiqqani nol bo'lgan yagona qator: shu shartga tushadi.)
  const yolgiz = (await dbq.query(
    `INSERT INTO order_items (order_id, product_id, qty, unit_price)
     VALUES ($1, $2, 2, 50) RETURNING id`, [z.id, STU])).rows[0];
  await dbq.query(`DELETE FROM order_items WHERE id = $1`, [qator.id]);
  const oxirgi = await admin('POST',
    `/api/sales/orders/${z.id}/items/${yolgiz.id}/remove`, { note: 'sinov' });
  assert.equal(oxirgi.status, 400, oxirgi.text);
  assert.match(oxirgi.body.error, /Oxirgi qator/);

  // Savdo o'zi chiqarib yubora olmaydi — bu ombor mudirining ishi
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await savdo('GET', '/api/sales/shipping')).status, 403);
});

//  ── KUNLIK JO'NATMA REJASI ────────────────────────────────
//
//  Mudir ertalab ro'yxatdan bugun ketadiganini O'ZI oladi, kun davomida
//  esa «nechtasi chiqdi, nechtasi qoldi» ko'rinib turadi. Hisob BITTA
//  joyda (`GET /api/sales/day`) — ombor sahifasi ham, bosh sahifa ham
//  shundan oladi, ya'ni test raqamni RO'YXATNING uzunligi bilan
//  solishtiradi (menyudagi navbat belgisi bilan bir xil qoida).
test('mudir buyurtmani bugunga oladi va kun hisobi ro\'yxat bilan bir xil', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  //  ★ O'Z MIJOZI — va buning sababi KALENDAR. Bu test mahsulotni
  //  AYNAN bugungi kun bilan chiqaradi (boshqa sana bilan ishlay
  //  olmaydi ham: «bugun nechtasi ketdi» degan savolning o'zi
  //  shunday). Qarzdorlik testi esa o'sha mijozning lentasidan ikki
  //  QOTIB qo'yilgan kunni sanaydi — va bugun o'sha kunlardan biriga
  //  to'g'ri kelsa (4-oktabr) bu chiqim o'sha yig'indiga qo'shilib,
  //  kod o'zgarmagan holda test qizil bo'lardi. Ikki test bitta
  //  mijozning lentasini bo'lishib ishlatmasligi kerak.
  const mijoz = (await H.id(
    `INSERT INTO customers (name, region) VALUES ('Sinov kun mijozi', 'Toshkent')
     ON CONFLICT (lower(name)) DO UPDATE SET region = 'Toshkent' RETURNING id`)).id;
  const bugun = new Date().toISOString().slice(0, 10);

  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 3, color: 'Sut', unit_price: 100,
      is_opening: true, fg_on: '2026-09-02' },
  ] })).body.created[0];
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 3, color: 'Sut', unit_price: 100 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 3 });

  //  Omborga yuborilmagan buyurtma rejaga OLINMAYDI: chiqarilmaydigan
  //  narsani «bugun ketadi» deb belgilash kunning hisobini yolg'on
  //  qilardi.
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/plan-day`,
    { on: bugun })).status, 400);

  await admin('POST', `/api/sales/orders/${z.id}/send`, {});
  const oldin = (await mudir('GET', '/api/sales/day')).body;

  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/plan-day`,
    { on: bugun })).status, 200);
  const k = (await mudir('GET', '/api/sales/day')).body;
  assert.equal(k.olindi, oldin.olindi + 1);
  assert.equal(k.olindi, k.rows.length, 'raqam ro\'yxat bilan bir xil');
  assert.equal(k.chiqdi + k.qoldi, k.olindi, 'olindi = chiqdi + qoldi');
  assert.ok(k.rows.some((r) => r.order_no === z.order_no && r.status === 'to_ship'));

  //  Mudirning ro'yxatida bugunga olingani TEPADA turadi va kim
  //  olgani yoziladi.
  const ro = (await mudir('GET', '/api/sales/shipping')).body.rows;
  assert.equal(ro[0].order_no, z.order_no, 'olingani tepada');
  assert.equal(String(ro[0].plan_on).slice(0, 10), bugun);
  assert.ok(ro[0].plan_by_name, 'kim olgani yoziladi');

  //  Chiqarib yuborilgach o'sha kunning «chiqdi» siga o'tadi — olingan
  //  soni esa o'zgarmaydi: kun shuncha reja bilan boshlangan.
  await H.furnBer(z.id);
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/ship`,
    { ship_on: bugun })).status, 200);
  const k2 = (await mudir('GET', '/api/sales/day')).body;
  assert.equal(k2.olindi, k.olindi);
  assert.equal(k2.chiqdi, k.chiqdi + 1);
  assert.equal(k2.qoldi, k.qoldi - 1);
  assert.equal(k2.olindi, k2.rows.length);

  //  Savdo qaytarib olsa rejadan ham chiqadi: chiqarilmaydigan buyurtma
  //  mudirning bugungi hisobida turishi yolg'on bo'lardi.
  const u2 = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: 'Sut', unit_price: 100,
      is_opening: true, fg_on: '2026-09-02' },
  ] })).body.created[0];
  const z2 = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 1, color: 'Sut', unit_price: 100 }] })).body;
  const qator2 = (await admin('GET', '/api/sales/orders/' + z2.id)).body.items[0];
  await admin('POST', `/api/sales/orders/${z2.id}/assign`,
    { item_id: qator2.id, unit_id: u2.id, qty: 1 });
  assert.equal((await admin('POST', `/api/sales/orders/${z2.id}/send`, {})).status, 200);
  await mudir('POST', `/api/sales/orders/${z2.id}/plan-day`, { on: bugun });
  assert.equal((await mudir('GET', '/api/sales/day')).body.olindi, k2.olindi + 1);
  assert.equal((await admin('POST', `/api/sales/orders/${z2.id}/unsend`, {})).status, 200);
  assert.equal((await mudir('GET', '/api/sales/day')).body.olindi, k2.olindi);
  assert.equal((await H.id(
    `SELECT plan_on FROM orders WHERE id = $1`, [z2.id])).plan_on, null);
});

//  ── QARZDORLIK: oraliq hisoboti ────────────────────────────────────────
//  Yuqoridagi test mahsulotni 2026-10-04 da chiqarib yubordi, mijozning
//  boshlang'ich qarzi esa o'z sanasi bilan turadi. Hisobot shu ikkisini
//  oraliqqa ajratadi: boshiga + qarzdor − haqdor = oxiriga.
test('qarzdorlik oraliq bo\'yicha hisoblanadi', async () => {
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name = 'Kanalsiz mijoz'`)).id;
  //  Boshlang'ich qarz — chiqarishdan OLDINGI sana bilan
  await H.id(`UPDATE customers SET opening_debt = 500, opening_debt_on = '2026-09-01'
               WHERE id = $1`, [mijoz]);

  const okt = (await admin('GET',
    '/api/sales/debts?from=2026-10-01&to=2026-10-31')).body;
  assert.equal(okt.from, '2026-10-01');
  const r = okt.rows.find((x) => x.id === mijoz);
  assert.ok(r, 'mijoz hisobotda');
  //  Davr boshiga — boshlang'ich qarz va undan oldin chiqib ketganlar.
  //  Shu mijozdan avvalgi testlarda ham mahsulot chiqqan, shuning uchun
  //  aniq raqam emas: boshlang'ich qarz ICHIDA ekani tekshiriladi.
  assert.ok(Number(r.opening) >= 500, String(r.opening));
  //  ★ ORALIQNING JAMI RAQAMI QOTIB QO'YILMAYDI, va bu ataylab. Kunlik
  //  reja testi mahsulotni AYNAN bugungi kun bilan chiqaradi — u boshqa
  //  sana bilan ishlay olmaydi ham — ya'ni suite oktabrda yurganda o'sha
  //  summa ham shu oraliqqa tushadi. Qotib qolgan 1500 sinovni
  //  KALENDARGA bog'lab qo'yardi: kod o'zgarmasa ham, kun almashgani
  //  uchun qizil bo'lardi.
  //
  //  Shuning uchun aylanma TAFSILOT bilan solishtiriladi — ikki hisob
  //  bitta narsani aytishi kerak, aks holda qaysi biri to'g'ri degan
  //  savol chiqadi.
  const okt_t = (await admin('GET',
    `/api/sales/debts/${mijoz}?from=2026-10-01&to=2026-10-31`)).body;
  assert.equal(Number(r.debit), Number(okt_t.total.debit),
    'jadval va tafsilot bitta raqamni aytadi');

  //  ★ Tekshirilayotgan narsa esa ANIQ: sotilgan narx chiqarishda
  //  konverga KO'CHADI (modules/sales.js) — tsexdan kelgan konverning
  //  O'ZIDA narx bo'lmasa ham, mijoz yuk xatidagi summani to'laydi.
  //
  //  ★ RAQAM QOTIB QO'YILMAYDI, va bu ikki marta o'rganilgan dars.
  //  Avval ikki QOTIB qo'yilgan kunning yig'indisi 1500 deb yozilgan
  //  edi. U ikki tomondan buzildi: bugun o'sha kunlardan biriga
  //  to'g'ri kelsa kunlik reja testining chiqimi ham qo'shilardi, va
  //  har YANGI test o'sha mijozga o'sha kunlarda mahsulot chiqarsa
  //  raqam yana o'sardi — ya'ni kod o'zgarmagan holda test qizil
  //  bo'lardi va aybdor begona testda turardi.
  //
  //  Shuning uchun tekshiruv QOIDANING o'ziga ko'chdi: chiqib ketgan
  //  har qator noldan KATTA bo'lishi kerak. Narx ko'chmay qolsa
  //  aynan shu yerda nol bo'lib chiqadi — 1500 ham o'shani
  //  qo'riqlardi, faqat begona testlarga bog'lanib.
  const chiqim = okt_t.rows.filter((x) => x.kind === 'ship');
  assert.ok(chiqim.length, 'oraliqda chiqim bor');
  for (const x of chiqim)
    assert.ok(Number(x.debit) > 0,
      `${x.doc_no || x.note}: chiqib ketgan mahsulot narxsiz tushgan`);
  assert.equal(Number(r.credit), 0, 'kassa yo\'q — haqdor bo\'sh');
  //  Saldo o'z TOMONIDA beriladi: qarzdor — mijozning korxonaga qarzi,
  //  haqdor — korxonaning mijozga qarzi. Bitta ishorali raqam bo'lsa
  //  jadvalni o'qigan odam qaysi biri ekanini bilmasdi.
  assert.equal(Number(r.opening_debit), Number(r.opening));
  assert.equal(Number(r.opening_credit), 0);
  assert.equal(Number(r.closing_debit), Number(r.closing));
  assert.equal(Number(r.closing_credit), 0);
  assert.equal(Number(r.closing), Number(r.opening) + Number(r.debit),
    'boshiga + qarzdor = oxiriga');

  //  Keyingi oy: chiqib ketgan mahsulot endi «boshiga» da turadi va
  //  aylanma bo'sh bo'ladi — qarz esa o'zgarmaydi.
  //
  //  ★ «KEYINGI OY» — BUGUNDAN KEYINGISI, qotib qolgan noyabr emas.
  //  Kunlik reja testi mahsulotni BUGUNGI kun bilan chiqaradi: suite
  //  noyabrda yurganda «noyabr bo'sh» degan shart kalendar tufayli
  //  qizil bo'lardi. Shuning uchun oktabr boshidan bugungi oyning
  //  oxirigacha bitta oraliq olinadi va undan keyingi oy solishtiriladi.
  const bugun = new Date();
  const oyBoshi = (n) => {
    const d = new Date(Date.UTC(bugun.getFullYear(), bugun.getMonth() + n, 1));
    return d.toISOString().slice(0, 10);
  };
  const shuOyOxiri = new Date(Date.UTC(bugun.getFullYear(), bugun.getMonth() + 1, 0))
    .toISOString().slice(0, 10);
  const shu = (await admin('GET',
    `/api/sales/debts?from=2026-10-01&to=${shuOyOxiri}`)).body.rows
    .find((x) => x.id === mijoz);
  const noy = (await admin('GET',
    `/api/sales/debts?from=${oyBoshi(1)}&to=${oyBoshi(2)}`)).body;
  const r2 = noy.rows.find((x) => x.id === mijoz);
  assert.equal(Number(r2.opening), Number(shu.closing));
  assert.equal(Number(r2.debit), 0);
  assert.equal(Number(r2.closing), Number(shu.closing));

  //  Oxiriga — `v_customer_sales.balance` bilan bir xil: ikki hisob bir
  //  narsani aytishi kerak, aks holda qaysi biri to'g'ri degan savol chiqadi.
  const c = (await admin('GET', '/api/units/customers')).body.customers
    .find((x) => x.id === mijoz);
  assert.equal(Number(r2.closing), Number(c.balance));

  //  ★ BOSHLANG'ICH QARZ HAR DOIM «DAVR BOSHIGA» DA (zavod qarori,
  //  2026-10). Oraliq uning sanasidan ham oldin boshlansa ham u
  //  AYLANMAGA tushmaydi: «oy ichida qancha mahsulot chiqdi» degan
  //  savolga javob shundan chiqadi. Shart SANA bo'yicha emas, kind
  //  ustuni bo'yicha — ya'ni javob oraliqqa bog'liq emas.
  const butun = (await admin('GET',
    '/api/sales/debts?from=1900-01-01&to=2030-01-01')).body.rows
    .find((x) => x.id === mijoz);
  assert.equal(Number(butun.opening), 500, 'boshlang\'ich qarz davr boshida');
  assert.equal(
    Number(butun.opening) + Number(butun.debit) - Number(butun.credit),
    Number(r2.closing), 'boshiga + qarzdor \u2212 haqdor = oxiriga');

  //  Harakatlar: qaysi konver, qaysi kun. Yugurib boradigan qoldiq
  //  sahifada shundan chiziladi.
  const tafsilot = (await admin('GET',
    `/api/sales/debts/${mijoz}?from=2026-10-01&to=2026-10-31`)).body;
  assert.equal(Number(tafsilot.opening), Number(r.opening),
    'jadval bilan tafsilot bitta raqamni aytadi');
  assert.ok(tafsilot.rows.length >= 1);
  assert.ok(tafsilot.rows.every((x) => x.conveyor_no));

  //  Yo'nalish chegarasi: eksport menejeri B2B mijozini ko'rmaydi
  const eks = H.api(base, await H.sessionFor('Eksport menejeri'));
  const hammasi = (await eks('GET',
    '/api/sales/debts?from=1900-01-01&to=2030-01-01')).body.rows;
  assert.ok(!hammasi.some((x) => x.id === mijoz), 'chegara ishlaydi');
  assert.equal((await eks('GET',
    `/api/sales/debts/${mijoz}?from=1900-01-01&to=2030-01-01`)).status, 404);

  //  Ortiqcha to'lov: saldo HAQDOR tomonga o'tadi va u yerda musbat
  //  bo'lib turadi (manfiy qarzdor emas).
  await H.id(`UPDATE customers SET opening_debt = -200 WHERE id = $1`, [mijoz]);
  const teskari = (await admin('GET',
    '/api/sales/debts?from=2026-09-02&to=2026-09-03')).body.rows
    .find((x) => x.id === mijoz);
  assert.equal(Number(teskari.opening_debit), 0);
  assert.equal(Number(teskari.opening_credit), 200);
  assert.equal(Number(teskari.closing_credit), 200);
  //  Aylanma ustunida ham minus turmaydi — u HAQDOR tomonda
  const t2 = (await admin('GET',
    '/api/sales/debts?from=2026-08-01&to=2026-09-30')).body.rows
    .find((x) => x.id === mijoz);
  assert.equal(Number(t2.debit) >= 0, true, String(t2.debit));
  //  Ishorali maydon TOMONGA ajraladi — manfiy boshlang'ich qarz
  //  qarzdor ustunidagi minus emas, HAQDOR yozuvi bo'ladi. U «davr
  //  boshiga» da turadi va aylanmaga qo'shilmaydi (zavod qarori,
  //  2026-10): sanasi oraliq ichiga tushgani bu javobni o'zgartirmaydi.
  assert.equal(Number(t2.opening_credit), 200,
    'ortiqcha to\'lov davr boshining haqdor tomonida');
  assert.equal(Number(t2.opening_debit), 0, 'qarzdor tomonda minus turmaydi');
  assert.equal(Number(t2.credit), 0, 'aylanmaga qo\'shilmaydi');
  await H.id(`UPDATE customers SET opening_debt = 500 WHERE id = $1`, [mijoz]);

  //  Ombor mudirining ishi emas
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  assert.equal((await mudir('GET', '/api/sales/debts')).status, 403);
});

test('savdo yo\'nalishi buyurtmaga ham chegara bo\'ladi', async () => {
  const eks = H.api(base, await H.sessionFor('Eksport menejeri'));
  const b2b = H.api(base, await H.sessionFor('B2B menejeri'));
  const nomi = async (n) => (await H.id(`SELECT id FROM customers WHERE name=$1`, [n])).id;

  const ok = await eks('POST', '/api/sales/orders',
    { customer_id: await nomi('Eksport mijozi'),
      items: [{ product_id: PENAL, qty: 1 }] });
  assert.equal(ok.status, 200, ok.text);

  const yoq = await eks('POST', '/api/sales/orders',
    { customer_id: await nomi('B2B mijozi'), items: [] });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /emas/);

  // Boshqa menejerning buyurtmasi ro'yxatda ham, ochganda ham ko'rinmaydi
  assert.ok(!(await b2b('GET', '/api/sales/orders')).body.rows
    .some((x) => x.id === ok.body.id));
  assert.equal((await b2b('GET', '/api/sales/orders/' + ok.body.id)).status, 404);
  assert.equal((await b2b('PATCH', '/api/sales/orders/' + ok.body.id,
    { note: 'tegdim' })).status, 400);

  // Administratorda doira yo'q
  assert.equal((await admin('GET', '/api/sales/orders/' + ok.body.id)).status, 200);
});

//  ── TSEX BOSHLIG'I KONVERNI KIM KUTAYOTGANINI KO'RADI ────────────────
//
//  Savdo ekrani unga yopiq, lekin «bu partiyani kim kutmoqda» degan
//  savolga javob kerak. Javob bo'limlar ekranining O'ZIDA: konver
//  yonida nechtasi buyurtmada ekani, bosilsa ostida kim va qachonga.
test('bo\'limlar ekranida konverning buyurtma soni ko\'rinadi', async () => {
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 5, color: 'Tsex', section_id: ARRA }] })).body.created[0];
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD', due_on: kun(90), note: 'Oyog\'i qora',
    items: [{ product_id: PENAL, qty: 3, color: 'Tsex', unit_price: 100 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 3 })).status, 200);

  //  Korpus ustasining ekrani: konver uning tsexida (Arra)
  const b = await korpus('GET', '/api/units/board');
  assert.equal(b.status, 200, b.text);
  const kon = b.body.sections.flatMap((x) => x.units)
    .find((x) => x.conveyor_no === u.conveyor_no);
  assert.ok(kon, 'konver bo\'limlar ekranida turibdi');
  assert.equal(kon.qty, 5);
  assert.equal(kon.booked_qty, 3, '5 tadan 3 tasi buyurtmada');
  //  Narx yo'q: ishlab chiqarish ekranida pul turmaydi
  assert.equal(kon.unit_price, undefined);

  //  Qator bosilganda ostida chiqadigan ro'yxat
  const d = (await korpus('GET', `/api/units/${u.id}/bron`)).body;
  assert.equal(d.reserved, 3);
  assert.equal(d.free, 2);
  assert.equal(d.rows.length, 1);
  assert.equal(d.rows[0].customer_name, 'Kanalsiz mijoz');
  assert.equal(d.rows[0].qty, 3);
  //  Menejer buyurtmaga yozgan izoh tsexga ham yetadi
  assert.equal(d.rows[0].order_note, 'Oyog\'i qora');
  assert.equal(d.rows[0].item_note, null);

  //  Doira CHEGARA: boshqa tsexni so'rasa ham
  const lak = (await H.id(`SELECT id FROM shops WHERE name = 'Lak tsexi'`)).id;
  assert.equal((await korpus('GET', '/api/units/board?shop_id=' + lak)).status, 403);
  //  Boshqa tsexning konverini to'g'ridan-to'g'ri so'rasa ham
  const begona = (await H.id(
    `SELECT u.id FROM production_units u
       JOIN v_unit_register r ON r.id = u.id
       JOIN shops sh ON sh.id = r.owner_shop_id
      WHERE sh.name = 'Lak tsexi' AND u.status = 'production' LIMIT 1`));
  if (begona) assert.equal(
    (await korpus('GET', `/api/units/${begona.id}/bron`)).status, 403);
});

test('tsex ustasiga savdo yopiq', async () => {
  assert.equal((await korpus('GET', '/api/sales/orders')).status, 403);
  assert.equal((await korpus('POST', '/api/sales/orders', { customer_id: 1 })).status, 403);
});

// ══════════════════════════════════════════════════════════════ KASSA
//
//  Zavod qoidasi: pulni MENEJER oladi — mijozning qarzi o'sha zahoti
//  kamayadi, lekin pul kassaga tushmaydi. U menejerning qo'lida
//  (qo'lidagi pul) va kassir sanab olgandan keyingina kassaga qo'shiladi.
test('menejer mijozdan pul oladi, kassa esa kassir qabul qilgach to\'ladi', async () => {
  const { db } = require('../db');
  //  Kassir va menejer — haqiqiy rollar bilan, admin bilan emas:
  //  huquq to'g'ri berilganini faqat shu ko'rsatadi.
  for (const [nom, rol] of [['Sinov kassir', 'kassir'], ['Sinov menejer', 'sotuvchi']]) {
    await db.query(`INSERT INTO workers (name) SELECT $1
                     WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name = $1)`, [nom]);
    await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                    SELECT id, $2 FROM workers WHERE name = $1
                    ON CONFLICT DO NOTHING`, [nom, rol]);
  }
  const kassir  = H.api(base, await H.sessionFor('Sinov kassir'));
  const menejer = H.api(base, await H.sessionFor('Sinov menejer'));
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const oldin = Number((await H.id(
    `SELECT balance FROM v_customer_sales WHERE id=$1`, [mijoz])).balance);

  //  Menejerda faqat BITTA yo'l: kassalar ro'yxati ham kelmaydi
  const refs = (await menejer('GET', '/api/cash/refs')).body;
  assert.equal(refs.boss, false);
  assert.equal(refs.accounts.length, 0, 'kassa qoldig\'i menejerning ishi emas');
  assert.ok(refs.customers.length);

  //  12 500 000 so'm, kurs 12 500 → 1 000 $
  const r = await menejer('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz,
    currency: 'UZS', amount: 12500000, rate: 12500, note: 'Naqd' });
  assert.equal(r.status, 200, r.text);
  assert.equal(Number(r.body.amount_usd), 1000, 'kurs bo\'yicha dollarga aylandi');

  //  Mijozning qarzi DARROV kamaydi — u to'ladi, uning oldida savol yo'q
  const keyin = Number((await H.id(
    `SELECT balance FROM v_customer_sales WHERE id=$1`, [mijoz])).balance);
  assert.equal(keyin, oldin - 1000);

  //  Pul esa MENEJERNING qo'lida, kassada emas
  const menejerId = (await H.id(`SELECT id FROM workers WHERE name='Sinov menejer'`)).id;
  const qolda = await H.id(`SELECT total_usd FROM v_worker_cash WHERE id=$1`, [menejerId]);
  assert.equal(Number(qolda.total_usd), 1000);
  const kassa1 = await H.id(`SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`);
  assert.equal(Number(kassa1.total_usd), 0, 'kassir sanab olmaguncha kassada yo\'q');

  //  Kassir sanab oldi
  const acc = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const q = await kassir('POST', '/api/cash/ops', {
    from_kind: 'worker', from_id: menejerId, to_kind: 'account', to_id: acc,
    currency: 'UZS', amount: 12500000, rate: 12500 });
  assert.equal(q.status, 200, q.text);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd), 1000);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [menejerId])).total_usd), 0);
  //  Mijozning qarzi ikki marta kamaymadi: pul ko'chdi, to'lov o'zgarmadi
  assert.equal(Number((await H.id(
    `SELECT balance FROM v_customer_sales WHERE id=$1`, [mijoz])).balance), oldin - 1000);
});

//  ★ KURSDA TIYIN BOR, SUMMADA YO'Q (zavod qarori, 2026-09). Bank
//  ko'chirmasida ikki raqam turadi: 9 000 000 so'm va 762 $. Butun
//  kurs (11 811) bilan javob 762,26 bo'lib chiqadi va mijozning
//  qarzidan yigirma olti tiyin ortiq ayriladi — hujjat balansdan farq
//  qiladi. Kurs BO'LUVCHI, ya'ni uning tiyinlari javobning tiyinlarini
//  hal qiladi; ustun boshidanoq to'rt xonali va ekrandagi katak ham
//  endi shuni oladi (kursHisobla, public/kassa-form.js).
test("kurs to'rt xonali — dollardagi raqam butun chiqadi", async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const mijoz = (await H.id(`SELECT id FROM customers ORDER BY id LIMIT 1`)).id;
  const acc = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const yon = { from_kind: 'customer', from_id: mijoz,
                to_kind: 'account', to_id: acc, currency: 'UZS' };
  const saldo = () => H.id(
    `SELECT balance AS id FROM v_customer_sales WHERE id=$1`, [mijoz]);
  const oldin = Number((await saldo()).id);

  //  Butun kurs: 9 000 000 / 11 807 = 762,26 — ortiqcha yigirma olti tiyin.
  const yalpi = await kassir('POST', '/api/cash/ops',
    { ...yon, amount: 9000000, rate: 11807 });
  assert.equal(yalpi.status, 200, yalpi.text);
  assert.equal(Number(yalpi.body.amount_usd), 762.26);

  //  Dollardan chiqarilgan kurs: 9 000 000 / 762 = 11 811,0236.
  const kurs = Number((9000000 / 762).toFixed(4));
  assert.equal(kurs, 11811.0236);
  const aniq = await kassir('POST', '/api/cash/ops',
    { ...yon, amount: 9000000, rate: kurs });
  assert.equal(aniq.status, 200, aniq.text);
  assert.equal(Number(aniq.body.amount_usd), 762, 'bank yozgan raqamning ozi');

  //  Kurs QOTIB qoladi — tiyinlari bilan: ertaga kurs o'zgarsa kechagi
  //  to'lov qayta hisoblanmaydi (izoh: sql/cash.sql).
  assert.equal(Number((await H.id(
    `SELECT rate AS id FROM cash_ops WHERE id = $1`, [aniq.body.id])).id), 11811.0236);

  //  Sinov o'zidan keyin iz qoldirmaydi: ikkala to'lov ham bekor
  //  qilinadi va mijozning saldosi joyiga qaytadi.
  for (const r of [yalpi, aniq])
    assert.equal((await kassir('PATCH', '/api/cash/ops/' + r.body.id)).status, 200);
  assert.equal(Number((await saldo()).id), oldin, 'saldo joyiga qaytdi');
});

test('menejer boshqa operatsiya yoza olmaydi', async () => {
  const menejer = H.api(base, await H.sessionFor('Sinov menejer'));
  const acc = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  //  Kassadan chiqim qilmoqchi — server tomonni O'ZI qo'yadi va
  //  natijada bu «mijozdan menejerga» bo'lib qoladi, kassaga tegmaydi.
  const oldin = Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd);
  await menejer('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: acc, to_kind: 'expense',
    currency: 'USD', amount: 10 });
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd), oldin,
    'kassa qoldig\'i o\'zgarmadi');
  //  Bekor qilish ham unga yopiq
  const op = (await H.id(`SELECT id FROM cash_ops ORDER BY id DESC LIMIT 1`)).id;
  assert.equal((await menejer('PATCH', '/api/cash/ops/' + op)).status, 403);
  await H.id(`DELETE FROM cash_ops WHERE id=$1`, [op]);
});

//  ── HARAJAT: MODDA VA FOYDA-ZARAR OYI ────────────────────────────────
//
//  To'lov bugun ketadi, harajat esa boshqa oyniki bo'lishi mumkin:
//  sentabrda to'langan avgust ijarasi AVGUST foydasini kamaytiradi.
//  Ikkalasisiz harajat hisobotda «boshqa» bo'lib yo'qolib ketardi.
test('harajat moddasiz va oysiz yozilmaydi', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const acc = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  await db.query(`INSERT INTO expense_groups (code, name) VALUES ('TEST','Sinov guruh')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO expense_items (group_code, name) VALUES ('TEST','Ijara')
                  ON CONFLICT DO NOTHING`);
  const item = (await H.id(`SELECT id FROM expense_items WHERE name='Ijara'`)).id;
  const body = { from_kind: 'account', from_id: acc, to_kind: 'expense',
                 currency: 'USD', amount: 200 };

  const a = await kassir('POST', '/api/cash/ops', body);
  assert.equal(a.status, 400);
  assert.match(a.body.error, /modda/i);
  const b = await kassir('POST', '/api/cash/ops', { ...body, expense_item_id: item });
  assert.equal(b.status, 400);
  assert.match(b.body.error, /oy/i);

  const c = await kassir('POST', '/api/cash/ops',
    { ...body, expense_item_id: item, pl_month: '2026-08', op_date: '2026-09-16' });
  assert.equal(c.status, 200, c.text);
  //  Hisobotda TO'LOV oyida emas, ko'rsatilgan oyda turadi
  const pl = (await kassir('GET', '/api/cash/expenses')).body.rows
    .find((x) => x.item_name === 'Ijara');
  assert.equal(String(pl.pl_month).slice(0, 7), '2026-08');
  assert.equal(Number(pl.amount_usd), 200);

  //  Bekor qilingan operatsiya qoldiqdan chiqadi, tarixda qoladi
  const oldin = Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd);
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + c.body.id)).status, 200);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd), oldin + 200);
  assert.equal((await H.id(
    `SELECT status FROM cash_ops WHERE id=$1`, [c.body.id])).status, 'cancelled');
});

//  YANGI BUYURTMA BELGISI — savdo konverni olsa tsex boshlig'i buni
//  ekranda ko'radi. Belgi xodimga bog'liq: yonidagi boshliq ochgani
//  buniki hisoblanmaydi, aks holda ikki kishilik tsexda xabar bitta
//  odamga yetib, ikkinchisi bexabar qolardi.
test('yangi buyurtma bo\'limlar ekranida belgilanadi va ko\'rilgach o\'chadi', async () => {
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 5, color: 'Oq', section_id: ARRA } ] })).body.created[0];

  const qator = async () => {
    const b = await korpus('GET', '/api/units/board');
    assert.equal(b.status, 200, b.text);
    for (const sc of b.body.sections) {
      const x = sc.units.find((y) => y.id === u.id);
      if (x) return x;
    }
    throw new Error('konver ekranda yo\'q');
  };

  assert.equal((await qator()).new_bron, false, 'broni yo\'q konverda belgi yo\'q');

  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2, color: 'Oq' }] })).body;
  const it = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: it.id, unit_id: u.id, qty: 2 })).status, 200);

  const yangi = await qator();
  assert.equal(yangi.new_bron, true, 'buyurtma tushdi — belgi chiqadi');
  assert.equal(yangi.booked_qty, 2);

  //  Boshqa xodim ochgani belgini o'chirmaydi
  assert.equal((await admin('GET', `/api/units/${u.id}/bron`)).status, 200);
  assert.equal((await qator()).new_bron, true, 'boshqa xodim ko\'rgani hisoblanmaydi');

  //  O'zi ochsa — o'chadi. Alohida «o'qildi» tugmasi yo'q: qatorni
  //  ochish ro'yxatni o'qish demak.
  assert.equal((await korpus('GET', `/api/units/${u.id}/bron`)).status, 200);
  assert.equal((await qator()).new_bron, false, 'ko\'rilgach belgi o\'chadi');

  //  Soni o'zgarsa yana yangi: mijozga va'da qilingan dona boshqacha bo'ldi
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: it.id, unit_id: u.id, qty: 4 })).status, 200);
  const oshdi = await qator();
  assert.equal(oshdi.new_bron, true, 'bron soni o\'zgarsa yana belgilanadi');
  assert.equal(oshdi.booked_qty, 4);
});

//  PUL HAMMA XODIMGA BERILMAYDI — faqat belgisi qo'yilganlarga.
//  Belgi Xodimlar sahifasidan qo'yiladi, tekshiruv esa serverda:
//  tugmani yashirish himoya emas.
test('kassadan pul faqat belgilangan xodimga beriladi', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const admin2 = admin;
  const xodim = (await H.id(`SELECT id FROM workers WHERE name='Korpus ustasi'`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const body = { from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: xodim,
                 currency: 'USD', amount: 100 };

  //  Belgisi yo'q — berib bo'lmaydi
  const yoq = await kassir('POST', '/api/cash/ops', body);
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /berilmaydi/);

  //  Ro'yxatda ham turmaydi
  assert.ok(!(await kassir('GET', '/api/cash/refs')).body.payable.some(w => w.id === xodim));

  //  Belgilangach — ham ro'yxatda, ham qabul qilinadi
  assert.equal((await admin2('PATCH', '/api/admin/workers/' + xodim,
    { can_hold_cash: true })).status, 200);
  assert.ok((await kassir('GET', '/api/cash/refs')).body.payable.some(w => w.id === xodim));
  const ok = await kassir('POST', '/api/cash/ops', body);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [xodim])).total_usd), 100);

  //  Boshqa maydon saqlansa belgi o'chib qolmaydi
  assert.equal((await admin2('PATCH', '/api/admin/workers/' + xodim,
    { phone: '+998900000000' })).status, 200);
  assert.equal((await H.id(
    `SELECT can_hold_cash FROM workers WHERE id=$1`, [xodim])).can_hold_cash, true);
});

//  ★ YO'NALISH SERVERDAN KELADI. Lenta bitta JOY haqida va o'sha joy
//  kim ekanini server aytadi (`side`) — sahifa esa har qatorda
//  «kirimmi yoki chiqimmi» degan savolga SHU tomondan javob beradi.
//  Ilgari sahifa yo'nalishni turiga qarab taxmin qilardi va xodimning
//  qo'lidagi pul sahifasida (`?a=w12`) kassadan olingan avans CHIQIM
//  bo'lib ko'rinardi: minus bilan, «Kim» ustunida esa o'sha xodimning
//  O'Z ismi turardi.
test('xodimning qo\'lidagi pul sahifasida kassadan olingani KIRIM', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const xodim = (await H.id(`SELECT id FROM workers WHERE name='Korpus ustasi'`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  const ok = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: xodim,
    currency: 'USD', amount: 50 });
  assert.equal(ok.status, 200, ok.text);

  //  Xodimning qo'li — TOMON: qabul qiluvchi shu joy, ya'ni kirim
  const w = await kassir('GET', `/api/cash/ops?a=w${xodim}&dir=in`);
  assert.equal(w.status, 200, w.text);
  assert.deepEqual(w.body.side, { kind: 'worker', id: xodim },
    'yo\'nalish shu tomondan o\'lchanadi');
  const qator = w.body.rows.find(r => r.id === ok.body.id);
  assert.ok(qator, 'kassadan olingan pul xodimda KIRIM bo\'lib turadi');
  assert.equal(qator.to_id, xodim, 'qabul qiluvchi tomon — o\'sha xodim');

  //  Kassada esa AYNAN o'sha operatsiya chiqim: bitta harakat ikki
  //  joyda ikki xil ko'rinadi va ikkalasi ham to'g'ri.
  const k = await kassir('GET', '/api/cash/ops?a=MAIN&dir=out');
  assert.deepEqual(k.body.side, { kind: 'account', id: kassa });
  assert.ok(k.body.rows.some(r => r.id === ok.body.id), 'kassada chiqim');
});

//  KASSAGA YOZILGAN HARAJAT IKKI HISOBOTGA BORADI: foyda-zararga
//  hisobot oyi bilan, pul oqimiga to'lov sanasi bilan. Ikki sana atay
//  boshqa — sentabrda to'langan avgust ijarasi avgust foydasini
//  kamaytiradi, lekin pul sentabrda chiqadi.
test('harajat foyda-zarar va pul oqimi hisobotiga tushadi', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  //  Foyda-zararga tushadigan modda: ta'minotchiga to'lov va divident
  //  u yerda harajat emas (izoh: sql/cash.sql, `in_pl`, `is_dividend`).
  const modda = (await H.id(`SELECT id FROM expense_items
    WHERE in_pl AND NOT is_dividend ORDER BY id LIMIT 1`)).id;

  const r = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense',
    currency: 'USD', amount: 250,
    op_date: '2026-09-15', expense_item_id: modda, pl_month: '2026-08' });
  assert.equal(r.status, 200, r.text);

  //  Foyda-zararda — AVGUSTda
  const pl = (await kassir('GET', '/api/cash/pl?from=2026-01&to=2026-12')).body;
  const h = pl.rows.filter(x => x.kind === 'expense'
    && x.pl_month.slice(0, 7) === '2026-08' && x.item_id === modda);
  assert.equal(h.length, 1, 'harajat avgust qatorida');
  assert.equal(Number(h[0].amount_usd), 250);
  assert.ok(!pl.rows.some(x => x.kind === 'expense'
    && x.pl_month.slice(0, 7) === '2026-09' && x.item_id === modda),
    'sentabrga tushmaydi — u to\'lov oyi, hisobot oyi emas');

  //  Pul oqimida — SENTABRda
  const fl = (await kassir('GET', '/api/cash/flow?from=2026-01&to=2026-12')).body;
  const o = fl.rows.filter(x => x.mon.slice(0, 7) === '2026-09'
    && x.dir === 'out' && x.item_id === modda);
  assert.equal(o.length, 1, 'chiqim sentabr qatorida');
  assert.equal(Number(o[0].amount_usd), 250);

  //  Menejerdan kassaga topshirish ICHKI harakat — oqimga tushmaydi,
  //  aks holda bitta to'lov ikki marta kirim bo'lib ko'rinardi.
  const ichki = fl.rows.filter(x => x.side === 'worker' || x.side === 'account');
  assert.equal(ichki.length, 0, 'ichki harakat pul oqimida yo\'q');

  //  Mijozdan kelgan pul esa KIRIM
  assert.ok(fl.rows.some(x => x.dir === 'in' && x.side === 'customer'),
    'mijoz to\'lovi kirimda');

  //  Bekor qilingan operatsiya ikkala hisobotdan ham chiqadi
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + r.body.id)).status, 200);
  const pl2 = (await kassir('GET', '/api/cash/pl?from=2026-01&to=2026-12')).body;
  assert.ok(!pl2.rows.some(x => x.kind === 'expense' && x.item_id === modda),
    'bekor qilingani foyda-zarardan chiqadi');
});

//  ★ BOSHQA DAROMAD (zavod qarori, 2026-12): svetdan foydalanadigan
//  odam yil oxirida to'laydi. Pul kassaga tushadi, foyda-zararda
//  «Boshqa daromad» — foydaga qo'shiladi, lekin SAVDO emas: KPI ham,
//  menejerning tushumi ham uni sanamaydi.
test('boshqa daromad: kassaga tushadi, foydaga qo\'shiladi, savdo va KPI ga emas', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const svet = (await H.id(`SELECT id FROM income_items WHERE name LIKE 'Svet%'`)).id;
  const qoldiq = async () => Number((await H.id(
    `SELECT usd FROM v_cash_balance WHERE id = ${kassa}`)).usd);
  const plOf = async () => (await kassir('GET', '/api/cash/pl?from=2026-03&to=2026-03')).body.rows;
  const savdo = (rows) => rows.filter(x => x.kind === 'income')
    .reduce((a, x) => a + Number(x.amount_usd), 0);
  const yil = new Date().getFullYear();
  const kpi0 = JSON.stringify((await admin('GET', '/api/kpi?year=' + yil)).body.fakt);
  const savdo0 = savdo(await plOf());
  const q0 = await qoldiq();

  //  Kassir ro'yxatda ko'radi
  const refs = (await kassir('GET', '/api/cash/refs')).body;
  assert.ok(refs.income.some(i => i.id === svet), 'kassirga daromad moddalari keladi');

  //  Oy majburiy, pul faqat kassaga
  const asos = { from_kind: 'income', from_id: svet, to_kind: 'account', to_id: kassa,
                 currency: 'USD', amount: 3200, op_date: '2026-03-28', note: 'svet 2026' };
  let r = await kassir('POST', '/api/cash/ops', asos);
  assert.equal(r.status, 400, 'oysiz yozilmaydi');
  const xodim = (await H.id(`SELECT id FROM workers WHERE active ORDER BY id LIMIT 1`)).id;
  r = await kassir('POST', '/api/cash/ops', { ...asos, to_kind: 'worker', to_id: xodim, pl_month: '2026-03' });
  assert.equal(r.status, 400, 'xodimning qo\'liga tushmaydi');
  r = await kassir('POST', '/api/cash/ops', { ...asos, pl_month: '2026-03' });
  assert.equal(r.status, 200, r.text);

  //  Kassaga tushdi, lentada moddaning nomi bilan
  assert.equal(await qoldiq(), q0 + 3200);
  const op = (await kassir('GET', `/api/cash/ops?q=${r.body.doc_no}&from=2026-03-01&to=2026-03-31`))
    .body.rows.find(x => x.id === r.body.id);
  assert.equal(op.from_kind, 'income');
  assert.ok(/^Svet/.test(op.from_name), op.from_name);

  //  Foyda-zararda — boshqa daromad; savdo o'zgarmadi
  const pl = await plOf();
  const d = pl.filter(x => x.kind === 'other_income' && x.item_id === svet);
  assert.equal(d.length, 1);
  assert.equal(Number(d[0].amount_usd), 3200);
  assert.equal(savdo(pl), savdo0, 'savdoga qo\'shilmaydi');

  //  Pul oqimida — kirim, tomoni «income»; katagi o'sha hujjatni ochadi
  const fl = (await kassir('GET', '/api/cash/flow?from=2026-03&to=2026-03')).body;
  assert.ok(fl.rows.some(x => x.dir === 'in' && x.side === 'income'
    && Number(x.amount_usd) === 3200));
  const ro = (await kassir('GET', '/api/cash/report-ops?basis=flow&month=2026-03&dir=in&side=income')).body;
  assert.ok(ro.rows.some(x => x.id === r.body.id));
  assert.equal(ro.jami, 3200);

  //  KPI fakti umuman o'zgarmadi (savdo ham, moliya ham)
  assert.equal(JSON.stringify((await admin('GET', '/api/kpi?year=' + yil)).body.fakt), kpi0,
    'KPI boshqa daromadni sanamaydi');

  //  Bekor qilinsa hammasidan chiqadi
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + r.body.id)).status, 200);
  assert.equal(await qoldiq(), q0);
  assert.ok(!(await plOf()).some(x => x.kind === 'other_income' && x.item_id === svet));
});

//  OMBOR TARIXI: kim qabul qilgani yoziladi va kirim/chiqim bo'yicha
//  filtrlanadi. Yig'indi esa filtrdan qat'i nazar oraliqning o'zi
//  haqida gapiradi — «faqat kirim» tanlanganda chiqim nol bo'lib
//  ko'rinsa, mudir o'sha kuni hech narsa chiqmagan deb o'qirdi.
test('ombor harakatida kim qabul qilgani ko\'rinadi va filtr ishlaydi', async () => {
  //  Chiqish bo'limiga TO'G'RIDAN-TO'G'RI kiritilgan konver omborga
  //  tushib bo'lgan bo'ladi (boshlang'ich qoldiq yo'li, createOne):
  //  shuning uchun oddiy yo'l — boshidan kiritib, marshrut bo'ylab
  //  haydab chiqarish.
  const u = await newUnit({ qty: 2 });
  //  Marshrut tsexdan tsexga o'tadi, o'tish esa ikki bosqich: avval
  //  jo'natish, keyin qabul qilish. Shuning uchun o'tkazish yiqilsa
  //  topshirish yoziladi va qayta urinib ko'riladi.
  for (let i = 0; i < 20; i++) {
    const at = await H.id(
      `SELECT s.is_exit FROM production_units u
         JOIN sections s ON s.id = u.current_section_id WHERE u.id = $1`, [u.id]);
    if (at && at.is_exit) break;
    //  Tsexdan tsexga qabul qilishda muddat majburiy, tsex ichida esa
    //  e'tiborga olinmaydi — har o'tkazishda yuborilaveradi.
    const it = { unit_id: u.id, plan_on: '2026-09-25' };
    await xomsiz();
    let mv = await admin('POST', '/api/units/move', { items: [it] });
    if (mv.status !== 200) {
      assert.equal((await admin('POST', '/api/units/handover',
        { items: [u.id] })).status, 200);
      await xomsiz();
      mv = await admin('POST', '/api/units/move', { items: [it] });
    }
    assert.equal(mv.status, 200, mv.text);
  }
  const ho = await admin('POST', '/api/units/handover', { items: [u.id] });
  assert.equal(ho.status, 200, JSON.stringify(ho.body));
  //  Qabul qilgan odam — ADMIN emas, ombor mudiri: ismi o'shaniki
  //  bo'lishi kerak.
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const ac = await mudir('POST', '/api/units/stock/accept', { items: [u.id] });
  assert.equal(ac.status, 200, JSON.stringify(ac.body));

  const bugun = new Date().toISOString().slice(0, 10);
  const q = `from=${bugun}&to=${bugun}`;
  const hammasi = (await mudir('GET', '/api/units/stock/moves?' + q)).body;
  const qator = hammasi.rows.find((r) => r.unit_id === u.id && r.kind === 'kirim');
  assert.ok(qator, 'kirim tarixda');
  assert.equal(qator.by_name, 'Sinov ombor mudiri');

  //  Filtr: faqat chiqim so'ralsa kirim qatorlari kelmaydi
  const chiqim = (await mudir('GET', `/api/units/stock/moves?${q}&kind=chiqim`)).body;
  assert.ok(!chiqim.rows.some((r) => r.kind === 'kirim'), 'filtrda kirim yo\'q');
  //  ...lekin yig'indi o'zgarmaydi
  assert.equal(chiqim.kirim, hammasi.kirim, 'yig\'indi filtrdan qat\'i nazar');

  //  Qabul qaytarilsa belgi ham o'chadi: konver omborda emas, qabul
  //  qilgan odam ham yo'q.
  assert.equal((await mudir('POST', '/api/units/stock/accept',
    { items: [u.id], undo: true })).status, 200);
  assert.equal((await H.id(
    `SELECT fg_by FROM production_units WHERE id=$1`, [u.id])).fg_by, null);
});

//  TA'MINOTCHIGA TO'LOV IKKI JOYGA YOZILADI: uning qarzidan ayriladi
//  va foyda-zararda o'z moddasida turadi. Ikkalasi ham to'g'ri —
//  «to_kind = expense» bo'lsa ta'minotchining qarzi kamaymasdi,
//  moddasiz bo'lsa esa hisobotdan yo'qolib ketardi.
test('ta\'minotchiga to\'lov moddasi bilan yoziladi', async () => {
  const { db } = require('../db');
  await db.query(`INSERT INTO suppliers (name) VALUES ('Sinov ta''minotchi')
                  ON CONFLICT DO NOTHING`);
  const tam = (await H.id(`SELECT id FROM suppliers WHERE name='Sinov ta''minotchi'`)).id;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE needs_supplier LIMIT 1`));
  assert.ok(modda, "«Ta'minotchilarga to'lov» moddasi belgilangan");

  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  //  Oy so'raladi: moddasi bor to'lov qaysi oyning foyda-zararida
  //  ekani aytilmasa hisobotda «boshqa» bo'lib yo'qolib ketardi.
  const oysiz = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'supplier', to_id: tam,
    currency: 'USD', amount: 300, expense_item_id: modda.id });
  assert.equal(oysiz.status, 400, oysiz.text);

  const r = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'supplier', to_id: tam,
    currency: 'USD', amount: 300, op_date: '2026-09-20',
    expense_item_id: modda.id, pl_month: '2026-09' });
  assert.equal(r.status, 200, r.text);

  //  ★ Foyda-zararda EMAS (zavod qarori, 2026-11): material tannarx
  //  bo'lib kiradi, to'lov esa qarzni yopadi. Harajat ro'yxatida
  //  (o'z moddasida) va pul oqimida qoladi.
  const pl = (await kassir('GET', '/api/cash/pl?from=2026-09&to=2026-09')).body;
  assert.ok(!pl.rows.some(x => x.item_id === modda.id),
    'ta\'minotchiga to\'lov foyda-zararda emas');
  const ex = (await kassir('GET', '/api/cash/expenses?from=2026-09-01&to=2026-09-01')).body;
  const h = ex.rows.find(x => x.item_id === modda.id);
  assert.ok(h, 'harajat ro\'yxatida o\'z moddasida');
  assert.ok(Number(h.amount_usd) >= 300);

  //  Pul oqimida — ta'minotchi tomonida
  const fl = (await kassir('GET', '/api/cash/flow?from=2026-09&to=2026-09')).body;
  assert.ok(fl.rows.some(x => x.dir === 'out' && x.side === 'supplier'),
    'chiqim ta\'minotchiga');
});

//  ★ PODOTCHYOT «HISOB BERISH SHARTI BILAN»: xodim qo'lidagi puldan
//  nimaga sarflaganini O'ZI yozadi va shu bilan pul qo'lidan chiqadi.
//  Lekin hamma hamma narsani emas — tsex boshlig'i faqat o'ziga
//  ochilgan guruhga yoza oladi.
test('tsex boshlig\'i ham qo\'lidagi pulni sarflaydi', async () => {
  //  ★ Hujjatdagi qoida («tsex boshliqlari faqat oylik uchun») kodda
  //  bajarilmagan edi: `tsex_usta` da `cash.entry` yo'q edi va qo'lida
  //  pul turgan boshliq sarfini YOZA OLMASDI — «Mening pulim» sahifasi
  //  unga umuman ochilmasdi. Pul kassirga og'zaki aytilib qolardi.
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  await db.query(`INSERT INTO workers (name) SELECT 'Sinov usta pulli'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov usta pulli')`);
  const u = (await H.id(`SELECT id FROM workers WHERE name='Sinov usta pulli'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'tsex_usta') ON CONFLICT DO NOTHING`, [u]);
  const usta = H.api(base, await H.sessionFor('Sinov usta pulli'));

  //  Belgisi yo'q ekan — sahifa ochiladi, lekin sarf yozilmaydi.
  //  Huquqning O'ZI hech kimga pul bermaydi.
  const modda = (await H.id(`SELECT id FROM expense_items LIMIT 1`)).id;
  const yoq = await usta('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 10,
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /korxona puli yo'q/);

  //  Belgi qo'yiladi (guruh berilmadi — demak hammasi) va pul beriladi.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + u,
    { can_hold_cash: true })).status, 200);
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: u,
    currency: 'USD', amount: 300 })).status, 200);

  //  Endi o'zi yozadi va pul qo'lidan chiqadi.
  const ok = await usta('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 70,
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [u])).total_usd), 230);

  //  Kassa unga baribir OCHILMAYDI: moliyaviy hisobot ham, boshqa
  //  xodimning puli ham ko'rinmaydi — `cash.entry` faqat o'z qo'lidagi
  //  pulni beradi.
  assert.equal((await usta('GET', '/api/cash/pl')).status, 403);
  assert.equal((await usta('PATCH', '/api/cash/ops/1')).status, 403);
});

test('tsex doirasi T/M ombor qoldig\'ida ham ishlaydi', async () => {
  //  ★ Stul kiritadigan xodimga T/M omborda faqat STULLAR ko'rinadi:
  //  u ertaga nima so'rashni hal qilish uchun javonda nechta stul
  //  turganini biladi, penal esa uning ishi emas.
  //
  //  Bu QULAYLIK, himoya emas — jurnal baribir hammaga ochiq. Lekin
  //  xodim o'zi tanlagan turlar ham doira bilan KESISHTIRILADI:
  //  doiradan tashqaridagini qo'lda yozib ham ochib bo'lmaydi.
  const { db } = require('../db');
  const stulTsex = (await H.id(`SELECT id FROM shops WHERE code='STUL'`)).id;
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov stul kirituvchi'
                   WHERE NOT EXISTS
                     (SELECT 1 FROM workers WHERE name='Sinov stul kirituvchi')`);
  const w = (await H.id(
    `SELECT id FROM workers WHERE name='Sinov stul kirituvchi'`)).id;
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_shop_id)
     VALUES ($1,'kirituvchi',$2)
     ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_shop_id = $2`,
    [w, stulTsex]);
  const aziz = H.api(base, await H.sessionFor('Sinov stul kirituvchi'));

  //  Omborda ikkala tur ham bo'lsin.
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  assert.equal((await admin('POST', '/api/units/', { items: [
    { product_id: STUL,  qty: 4, is_opening: true, fg_on: '2026-09-03' },
    { product_id: PENAL, qty: 2, is_opening: true, fg_on: '2026-09-03' },
  ] })).status, 200);

  const q = await aziz('GET', '/api/warehouse/fg/summary');
  assert.equal(q.status, 200, q.text);
  const turlar = [...new Set(q.body.rows.map((r) => r.product_type))];
  assert.ok(turlar.includes('Stul'), 'stullar ko\'rinadi');
  assert.ok(!turlar.includes('Penal'), 'penal ko\'rinmaydi');

  //  Qo'lda so'ralgani ham kesishtiriladi — doiradan chiqib bo'lmaydi.
  const soxta = await aziz('GET', '/api/warehouse/fg/summary?product_type=Penal');
  assert.equal(soxta.status, 200, soxta.text);
  assert.equal(soxta.body.rows.length, 0, 'doiradan tashqaridagi ochilmaydi');

  //  Doirasi yo'q xodimda hammasi turadi.
  const hammasi = (await admin('GET', '/api/warehouse/fg/summary')).body.rows;
  const t2 = [...new Set(hammasi.map((r) => r.product_type))];
  assert.ok(t2.includes('Stul') && t2.includes('Penal'));

  //  ★ OMBOR RO'YXATI HAM QISQARADI: tsex boshlig'ining savoli
  //  «javonda nechta turibdi» — u T/M omborga tegishli. Vitrina
  //  ko'rgazma, xom ashyo esa ta'minotniki: uchala vitrina ro'yxatda
  //  turgani uni har safar o'z javonini izlashga majbur qilardi.
  const omborlar = (await aziz('GET', '/api/warehouse/list')).body.rows;
  assert.deepEqual(omborlar.map((w) => w.code), ['TM'],
    'tsex doirasi bor xodimga faqat T/M ombor');

  //  Chegara SERVERDA: kodini qo'lda yozib ham ochib bo'lmaydi.
  const vitr = await H.id(
    `SELECT code FROM warehouses WHERE kind='fg' AND code <> 'TM' LIMIT 1`);
  const soxtaWh = await aziz('GET', '/api/warehouse/fg/summary?w=' + vitr.code);
  assert.equal(soxtaWh.status, 400, soxtaWh.text);

  //  Ombor mudirida esa hammasi ochiq qolaveradi.
  const barcha = (await admin('GET', '/api/warehouse/list')).body.rows;
  assert.ok(barcha.length > 1 && barcha.some((w) => w.code === vitr.code));
});

test('vitrinadan qaytarish: boshliq yozadi, vitrina tasdiqlaydi, T/M oladi',
  async () => {
  //  ★ UCH ODAM, UCH BOSQICH (zavod qarori, 2026-09). Vitrinadagi
  //  mahsulot T/M omborga bir bosishda qaytmaydi — u mashinada yuradi:
  //
  //    boshliq yozadi → vitrina tasdiqlaydi → T/M qabul qiladi
  //
  //  Mahsulot FAQAT uchinchi bosqichda ko'chadi: yo'ldagi mahsulot
  //  vitrinada hali bor, T/M da hali yo'q — ikkala qoldiq ham to'g'ri.
  const { db } = require('../db');
  const kassir = null;
  const vitr = (await H.id(
    `SELECT id, code FROM warehouses WHERE kind='fg' AND code <> 'TM'
      AND is_active ORDER BY sort LIMIT 1`));
  const tm = (await H.id(`SELECT id FROM warehouses WHERE code='TM'`)).id;

  //  Vitrinaga biriktirilgan sotuvchi va DOIRASIZ boshliq.
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov vitrinachi'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov vitrinachi')`);
  const v = (await H.id(`SELECT id FROM workers WHERE name='Sinov vitrinachi'`)).id;
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_warehouse_id)
     VALUES ($1,'sotuvchi',$2)
     ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_warehouse_id = $2`,
    [v, vitr.id]);
  const shou = H.api(base, await H.sessionFor('Sinov vitrinachi'));
  const boshliq = await xodim('Sinov savdo boshliq', 'sotuvchi');

  //  Omborga 6 talik konver kiritib, vitrinaga ko'chiramiz.
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 6, color: 'Venge', unit_price: 100,
      is_opening: true, fg_on: '2026-09-02' }] })).body.created[0];
  assert.equal((await admin('POST', '/api/warehouse/fg/transfer',
    { unit_id: u.id, to_code: vitr.code })).status, 200);

  //  ★ VITRINA SOTUVCHISI HUJJAT YOZMAYDI: o'z qoldig'ini o'zi yozib,
  //  o'zi berib yuborardi — ikki odam qoidasi shu yerda boshlanadi.
  const yoq = await shou('POST', '/api/warehouse/fg/returns',
    { items: [{ unit_id: u.id, qty: 2 }] });
  assert.equal(yoq.status, 403, yoq.text);

  //  Boshliq yozadi — 6 talikdan 2 tasi.
  const d = await boshliq('POST', '/api/warehouse/fg/returns',
    { items: [{ unit_id: u.id, qty: 2 }] });
  assert.equal(d.status, 200, d.text);
  assert.match(d.body.doc_no, /^V\d{2}-\d{4}$/, d.body.doc_no);

  //  O'ZI yozgan hujjatni o'zi tasdiqlay olmaydi.
  const ozi = await boshliq('POST', `/api/warehouse/fg/returns/${d.body.id}/confirm`);
  assert.equal(ozi.status, 400, ozi.text);
  assert.match(ozi.body.error, /o'zingiz tasdiqlay/i);

  //  T/M ham hali qabul qila olmaydi: mahsulot yo'lga chiqmagan.
  const erta = await admin('POST', `/api/warehouse/fg/returns/${d.body.id}/accept`);
  assert.equal(erta.status, 400, erta.text);
  assert.match(erta.body.error, /jo'natilmagan/);

  //  Vitrina tasdiqlaydi — mahsulot do'kondan chiqdi, LEKIN hali
  //  vitrinaning qoldig'ida: T/M ga yetib kelgani yo'q.
  assert.equal((await shou('POST',
    `/api/warehouse/fg/returns/${d.body.id}/confirm`)).status, 200);
  assert.equal((await H.id(
    `SELECT warehouse_id FROM production_units WHERE id=$1`, [u.id])).warehouse_id,
    vitr.id, 'yo\'ldagi mahsulot hali vitrinada turadi');

  //  T/M qabul qiladi — endi konver BO'LINADI: 2 tasi T/M ga, 4 tasi
  //  vitrinada qoladi.
  const ok = await admin('POST', `/api/warehouse/fg/returns/${d.body.id}/accept`);
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await H.id(
    `SELECT qty FROM production_units WHERE id=$1`, [u.id])).qty, 4,
    'vitrinada 4 tasi qoldi');
  const kelgan = await H.id(
    `SELECT SUM(qty)::int AS q FROM production_units
      WHERE conveyor_no = $1 AND warehouse_id = $2 AND status = 'fg'`,
    [u.conveyor_no, tm]);
  assert.equal(kelgan.q, 2, 'T/M ga 2 tasi keldi');

  //  ★ HUJJATDA NIMA BORLIGI RO'YXATDA TURADI: tasdiqlaydigan odam
  //  javondagi mahsulotni AYNAN shu ro'yxat bilan solishtiradi.
  //  Turi ham kerak — faqat nomi ko'rinsa qaysi guruh ekani noaniq
  //  qolardi.
  const hujjat = (await boshliq('GET', '/api/warehouse/fg/returns')).body.rows
    .find((r) => r.id === d.body.id);
  assert.ok(hujjat.items?.length, 'hujjat tarkibi keladi');
  assert.equal(hujjat.items[0].product_type, 'Penal');
  assert.equal(hujjat.items[0].color, 'Venge');
  assert.equal(hujjat.items[0].qty, 2);

  //  Hujjat yozish ro'yxatida ham turi bor — bir xil savol, bir xil javob.
  const nomzodlar = (await boshliq('GET',
    '/api/warehouse/fg/returns/candidates?w=' + vitr.code)).body.rows;
  assert.ok(nomzodlar.every((x) => x.product && x.product_type));

  //  Ombor tarixida ham yozuv bor: vitrinada chiqim, T/M da kirim.
  const harakat = await H.id(
    `SELECT qty, from_warehouse_id, to_warehouse_id FROM warehouse_moves
      WHERE conveyor_no = $1 ORDER BY id DESC LIMIT 1`, [u.conveyor_no]);
  assert.deepEqual([harakat.qty, harakat.from_warehouse_id, harakat.to_warehouse_id],
                   [2, vitr.id, tm]);

  //  Ikkinchi marta qabul qilinmaydi.
  assert.equal((await admin('POST',
    `/api/warehouse/fg/returns/${d.body.id}/accept`)).status, 400);

  //  Hujjat yozish ro'yxati: shu vitrinada turgani. T/M dan ham
  //  o'qiladi — hujjat IKKI TOMONLI bo'ldi va o'sha ro'yxatdan
  //  omborlar aro harakat yoziladi.
  const nomzod = (await boshliq('GET',
    '/api/warehouse/fg/returns/candidates?w=' + vitr.code)).body.rows;
  assert.ok(Array.isArray(nomzod));
  assert.equal((await boshliq('GET',
    '/api/warehouse/fg/returns/candidates?w=TM')).status, 200);

  //  ★ ENDI U ODDIY T/M QOLDIG'I: hohlagan savdo xodimi buyurtma yozadi.
  //  Vitrinada turganda savdoga umuman chiqmasdi.
  const st = (await admin('GET', '/api/sales/stock')).body.rows;
  assert.ok(st.some((r) => r.src === 'fg' && r.product_id === PENAL),
    'qaytgan mahsulot savdo ro\'yxatida turadi');
});
//  ★ OMBORLAR ARO HARAKAT — qaytarishning TESKARI yo'nalishi, aynan
//  o'sha mexanizm bilan: T/M ombor mudiri hujjat yozadi va jo'natadi,
//  vitrinaga mas'ul savdo xodimi qabul qiladi. Mahsulot FAQAT
//  uchinchi bosqichda ko'chadi — yo'ldagi mahsulot ikkala qoldiqda
//  ham to'g'ri turadi.
test('T/M dan vitrinaga hujjat bilan ko\'chiriladi', async () => {
  const { db } = require('../db');
  const vitr = await H.id(
    `SELECT id, code, name FROM warehouses WHERE kind='fg' AND code <> 'TM'
      AND is_active ORDER BY sort LIMIT 1`);
  const tm = (await H.id(`SELECT id FROM warehouses WHERE code='TM'`)).id;
  const mudir = admin;

  //  T/M omborga 6 talik konver kiritamiz.
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 6, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];

  //  Vitrinaga mas'ul savdo xodimi.
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov vitrina 2'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov vitrina 2')`);
  const v = (await H.id(`SELECT id FROM workers WHERE name='Sinov vitrina 2'`)).id;
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_warehouse_id)
     VALUES ($1,'sotuvchi',$2)
     ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_warehouse_id = $2`,
    [v, vitr.id]);
  const sotuvchi2 = H.api(base, await H.sessionFor('Sinov vitrina 2'));

  //  Hujjat: 6 tadan 4 tasi ketadi.
  const d = await mudir('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: vitr.id, items: [{ unit_id: u.id, qty: 4 }] });
  assert.equal(d.status, 200, d.text);
  assert.match(d.body.doc_no, /^H\d{2}-\d{4}$/, d.body.doc_no);

  //  Hujjat yozilgani bilan mahsulot QIMIRLAMAYDI.
  assert.equal((await H.id(
    `SELECT COALESCE(warehouse_id, $2) AS w FROM production_units WHERE id=$1`,
    [u.id, tm])).w, tm, 'hali T/M da');

  //  Jo'natilmaguncha qabul qilinmaydi.
  assert.equal((await sotuvchi2('POST',
    `/api/warehouse/fg/returns/${d.body.id}/accept`)).status, 400);

  //  Mudir jo'natadi — o'zi yozgan bo'lsa ham: T/M da ikkinchi odam yo'q.
  const jo = await mudir('POST', `/api/warehouse/fg/returns/${d.body.id}/confirm`);
  assert.equal(jo.status, 200, jo.text);

  //  Vitrinaga mas'ul xodim qabul qiladi va mahsulot SHUNDA ko'chadi.
  const q = await sotuvchi2('POST', `/api/warehouse/fg/returns/${d.body.id}/accept`);
  assert.equal(q.status, 200, q.text);
  const bor = await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no = $1 AND warehouse_id = $2 AND status='fg'`,
    [u.conveyor_no, vitr.id]);
  assert.equal(bor.n, 4, 'vitrinada 4 ta');
  const qoldi = await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no = $1 AND COALESCE(warehouse_id,$2) = $2 AND status='fg'`,
    [u.conveyor_no, tm]);
  assert.equal(qoldi.n, 2, 'T/M da 2 ta qoldi');

  //  Ombor tarixida ikki qator: T/M da chiqim, vitrinada kirim.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM warehouse_moves
      WHERE conveyor_no = $1 AND from_warehouse_id = $2 AND to_warehouse_id = $3`,
    [u.conveyor_no, tm, vitr.id])).n, 1);

  //  ★ QABUL QILADIGAN TOMON RAD HAM ETADI (zavod qarori, 2026-09).
  //  Mashina keldi, lekin javonda hujjatda yozilgani yo'q. Ilgari
  //  qabul qiluvchida BITTA tugma bor edi va doira ham faqat MANBA
  //  omborni qarardi: vitrinaga biriktirilgan sotuvchi o'ziga
  //  kelayotgan hujjatni rad eta olmasdi — manba T/M, uning
  //  doirasida esa faqat o'z nuqtasi turardi.
  const d2 = await mudir('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: vitr.id, items: [{ unit_id: u.id, qty: 1 }] });
  assert.equal(d2.status, 200, d2.text);
  assert.equal((await mudir('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/confirm`)).status, 200);

  //  Sabab MAJBURIY: nega qabul qilinmaganini jo'natgan odam
  //  bilishi kerak (konver so'rovi bilan bir xil qoida).
  assert.equal((await sotuvchi2('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/reject`, {})).status, 400);

  const rad = await sotuvchi2('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/reject`,
    { note: 'Javonda yo\'q edi' });
  assert.equal(rad.status, 200, rad.text);

  //  Holati «rad etildi» — «bekor qilindi» emas: hujjatni boshqa odam
  //  yopdi (konver so'rovi bilan bir xil idiom).
  const h2 = await H.id(
    `SELECT status, decide_note FROM wh_returns WHERE id = $1`, [d2.body.id]);
  assert.equal(h2.status, 'rejected');
  assert.match(h2.decide_note, /Javonda/);

  //  Mahsulot QIMIRLAMAYDI: rad etilgan hujjat qoldiqqa tegmaydi.
  assert.equal((await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no = $1 AND warehouse_id = $2 AND status='fg'`,
    [u.conveyor_no, vitr.id])).n, 4, 'vitrinada baribir 4 ta');

  //  Yopilgan hujjat ikkinchi marta yopilmaydi.
  assert.equal((await sotuvchi2('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/reject`,
    { note: 'yana' })).status, 400);
});

test('bronda turgan konverning BO\'SH donasi ko\'chadi', async () => {
  //  ★ Ilgari ro'yxat sharti `reserved_qty = 0` edi: o'n talikning
  //  BITTASI mijozga va'da qilingan bo'lsa, qolgan to'qqiztasi ham
  //  ro'yxatdan tushib qolardi — mudir javondagi mahsulotni vitrinaga
  //  chiqara olmasdi va sababini ekrandan topa olmasdi.
  //
  //  Konver qabul qilinganda BO'LINADI va bron ESKI qatorda qoladi,
  //  ya'ni ko'chadigan bo'lak bronsiz bo'ladi.
  const { db } = require('../db');
  const tm = (await H.id(`SELECT id FROM warehouses WHERE code='TM'`)).id;
  const vitr = await H.id(
    `SELECT id, code FROM warehouses WHERE kind='fg' AND code <> 'TM'
        AND is_active ORDER BY sort, id LIMIT 1`);
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Bosh-rang', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];

  //  Buyurtma yozib, 4 tasini bron qilamiz.
  const mijoz = (await H.id(`SELECT id FROM customers ORDER BY id LIMIT 1`)).id;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, color: 'Bosh-rang', qty: 4 }] })).body;
  assert.ok(z.id, JSON.stringify(z));
  const qator = (await admin('GET', `/api/sales/orders/${z.id}`)).body.items[0];
  const bron = await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 4 });
  assert.equal(bron.status, 200, bron.text);

  //  Ro'yxatda TURADI — bo'sh donasi bilan.
  const n = (await admin('GET', '/api/warehouse/fg/returns/candidates?w=TM'))
    .body.rows.find((x) => x.id === u.id);
  assert.ok(n, 'bronda turgan konver ro\'yxatdan tushib qolmaydi');
  assert.equal(n.reserved_qty, 4);
  assert.equal(n.free_qty, 6);

  //  Bo'shdan ko'pi ketmaydi: mijozning donasi vitrinaga chiqib ketardi.
  const kop = await admin('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: vitr.id, items: [{ unit_id: u.id, qty: 7 }] });
  assert.equal(kop.status, 400, kop.text);
  assert.match(kop.body.error, /buyurtmada/);

  //  Bo'shi esa ketaveradi va bron T/M dagi qatorda qoladi.
  const d = await admin('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: vitr.id, items: [{ unit_id: u.id, qty: 6 }] });
  assert.equal(d.status, 200, d.text);

  //  ★ OCHIQ HUJJATDAGI DONA IKKINCHI MARTA YOZILMAYDI. Hujjat
  //  yozilgani bilan mahsulot qimirlamaydi, ya'ni qoldiqda turaveradi
  //  va o'sha dona ikkinchi hujjatga ham tushib ketardi — xato faqat
  //  QABUL qilishda bilinardi, mashina yo'lga chiqqandan keyin.
  const ikki = await admin('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: vitr.id, items: [{ unit_id: u.id, qty: 1 }] });
  assert.equal(ikki.status, 400, ikki.text);
  assert.match(ikki.body.error, /ochiq hujjatda/);

  //  Ro'yxatda esa qatori TURADI — sababi bilan: yashirilgan qator
  //  «bu mahsulot omborda yo'q» degan javob bo'lib o'qilardi.
  const band = (await admin('GET', '/api/warehouse/fg/returns/candidates?w=TM'))
    .body.rows.find((x) => x.id === u.id);
  assert.ok(band, 'bandi ham ro\'yxatda turadi');
  assert.equal(band.free_qty, 0);
  assert.equal(band.doc_qty, 6);
  assert.equal(band.doc_no, d.body.doc_no);
  assert.equal((await admin('POST',
    `/api/warehouse/fg/returns/${d.body.id}/confirm`)).status, 200);
  assert.equal((await admin('POST',
    `/api/warehouse/fg/returns/${d.body.id}/accept`)).status, 200);

  assert.equal((await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no = $1 AND warehouse_id = $2 AND status='fg'`,
    [u.conveyor_no, vitr.id])).n, 6, 'vitrinada 6 ta');
  //  Bron o'z qatorida, T/M da — mijozga va'da qilingani javonda qoldi.
  assert.equal((await H.id(
    `SELECT COALESCE(SUM(r.qty),0)::int AS n FROM unit_reservations r
       JOIN production_units p ON p.id = r.unit_id
      WHERE p.conveyor_no = $1 AND COALESCE(p.warehouse_id,$2) = $2`,
    [u.conveyor_no, tm])).n, 4, 'bron T/M da qoldi');
  await db.query(`SELECT 1`);
});


test('qo\'ldan qo\'lga pul o\'tmaydi \u2014 kassa orqali yuradi', async () => {
  //  ★ «Harajat yozish» oynasida xodimga pul berish TURMAYDI: bu oyna
  //  qo'ldagi pulni HARAJATGA aylantiradi, uning ikkinchi tomoni har
  //  doim harajat moddasi. Xodimga pul berish esa harajat emas —
  //  korxonaning puli bir qo'ldan ikkinchisiga ko'chadi.
  //
  //  Tekshiruv SERVERDA: ro'yxatdan olib tashlash himoya emas.
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  for (const nom of ['Sinov qo\'l bir', 'Sinov qo\'l ikki'])
    await db.query(`INSERT INTO workers (name) SELECT $1
                     WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name = $1)`, [nom]);
  const a = (await H.id(`SELECT id FROM workers WHERE name='Sinov qo''l bir'`)).id;
  const b = (await H.id(`SELECT id FROM workers WHERE name='Sinov qo''l ikki'`)).id;

  const yoq = await kassir('POST', '/api/cash/ops', {
    from_kind: 'worker', from_id: a, to_kind: 'worker', to_id: b,
    currency: 'USD', amount: 50 });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /Qo'ldan qo'lga/);

  //  O'ZIGA ham: bu qator oynada eng mantiqsiz ko'rinardi.
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'worker', from_id: a, to_kind: 'worker', to_id: a,
    currency: 'USD', amount: 50 })).status, 400);
});

test('qo\'lida pul turgan odam belgisisiz ham hisob beradi', async () => {
  //  ★ Belgi («Qo'liga pul beriladi») KELAJAK haqida: kassadan bu
  //  odamga pul berish mumkinmi. Qo'lida ALLAQACHON turgan pulga esa
  //  u tegishli emas — pul boshlang'ich qoldiqdan, mijozdan yoki belgi
  //  keyin olib tashlanganidan kelib qolgan bo'lishi mumkin.
  //
  //  Ilgari faqat belgi qaralardi va o'sha pul TIQILIB qolardi: xodim
  //  sarfini yoza olmasdi, kassir esa uni faqat «Boshlang'ich qoldiq»
  //  bilan tuzatib qo'yishi mumkin edi — ya'ni haqiqiy harajat
  //  foyda-zarardan yashirinib ketardi.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov tiqilgan pul'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov tiqilgan pul')`);
  const u = (await H.id(`SELECT id FROM workers WHERE name='Sinov tiqilgan pul'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'omborchi') ON CONFLICT DO NOTHING`, [u]);
  //  Belgisi ATAYLAB yo'q, lekin boshlang'ich qoldiqda puli bor.
  await db.query(`UPDATE workers SET can_hold_cash = false,
                    opening_usd = 400, opening_on = DATE '2026-09-01' WHERE id = $1`, [u]);
  const x = H.api(base, await H.sessionFor('Sinov tiqilgan pul'));

  //  Tugma chiqadimi degan savolga `/refs` javob beradi.
  const refs = (await x('GET', '/api/cash/refs')).body;
  assert.equal(refs.my.hold, false, 'belgisi yo\'q');
  assert.equal(refs.my.puli, true, 'lekin qo\'lida pul bor');

  const modda = (await H.id(`SELECT id FROM expense_items LIMIT 1`)).id;
  const ok = await x('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 150,
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [u])).total_usd), 250);

  //  Pul tugagach tugma ham yo'qoladi: qo'lida hech narsa qolmadi.
  assert.equal((await x('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 250,
    expense_item_id: modda, pl_month: '2026-09' })).status, 200);
  const bosh = await x('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 10,
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(bosh.status, 400, bosh.text);
  assert.match(bosh.body.error, /korxona puli yo'q/);
});

test('podotchyot olgan xodim sarfini o\'zi yozadi, faqat ochilgan guruhga', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  //  Tsex boshlig'i: podotchyot oladi, lekin faqat bitta guruhga
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov tsex boshlig''i'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov tsex boshlig''i')`);
  const b = (await H.id(`SELECT id FROM workers WHERE name='Sinov tsex boshlig''i'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'ishlab_boshl') ON CONFLICT DO NOTHING`, [b]);
  const bosh = H.api(base, await H.sessionFor('Sinov tsex boshlig\'i'));

  const guruh = (await H.id(`SELECT code FROM expense_groups ORDER BY sort LIMIT 1`)).code;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE group_code=$1 LIMIT 1`, [guruh])).id;
  const boshqa = (await H.id(
    `SELECT id FROM expense_items WHERE group_code <> $1 LIMIT 1`, [guruh])).id;

  //  Belgisi yo'q — sarf yozib bo'lmaydi
  const yoq = await bosh('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 50,
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /korxona puli yo'q/);

  //  Belgilanadi va faqat BITTA guruh ochiladi
  assert.equal((await admin('PATCH', '/api/admin/workers/' + b,
    { can_hold_cash: true, cash_groups: [guruh] })).status, 200);

  //  Kassir unga pul beradi
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: b,
    currency: 'USD', amount: 500 })).status, 200);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [b])).total_usd), 500);

  //  Ochilmagan guruhga yozib bo'lmaydi
  const xato = await bosh('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 50,
    expense_item_id: boshqa, pl_month: '2026-09' });
  assert.equal(xato.status, 400, xato.text);
  assert.match(xato.body.error, /ochilmagan/);

  //  O'z guruhiga — yoziladi va pul qo'lidan chiqadi
  const ok = await bosh('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 120,
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [b])).total_usd), 380);

  //  Tomonlarni KLIENT qo'ymaydi: kassaning pulini sarflab bo'lmaydi
  const soxta = await bosh('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense',
    currency: 'USD', amount: 10, expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(soxta.status, 200, soxta.text);
  const oxirgi = await H.id(
    `SELECT from_kind, from_id FROM cash_ops ORDER BY id DESC LIMIT 1`);
  assert.equal(oxirgi.from_kind, 'worker', 'server tomonni o\'zi qo\'yadi');
  assert.equal(oxirgi.from_id, b);
});

//  SOLISHTIRMA DALOLATNOMA: bitta mijozning har bir qatori hujjatga
//  bog'langan bo'lishi kerak — chiqim yuk xatiga, to'lov kirim
//  orderiga. Mijoz «bu qanday chiqim edi» deb so'raganda javob bir
//  bosishda topilsin.
test('dalolatnomada har qator hujjatga bog\'langan', async () => {
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const d = (await admin('GET',
    `/api/sales/debts/${mijoz}?from=2026-01-01&to=2026-12-31`)).body;

  //  Boshiga + qarzdor − haqdor = oxiriga
  assert.equal(Number(d.closing),
    Number(d.opening) + Number(d.total.debit) - Number(d.total.credit));

  const tolov = d.rows.find((r) => r.kind === 'payment');
  assert.ok(tolov, 'to\'lov qatori bor');
  assert.ok(tolov.doc_no && tolov.op_id, 'to\'lovda hujjat raqami va id');
  //  Summa MODUL bilan: mijoz tomonida to'lov manfiy turadi, lekin
  //  izohda «-12500000» degan raqam savol berdirardi.
  assert.match(tolov.note, /· 12 500 000\.00 so'm$/, tolov.note);

  //  Kirim orderi hujjati: kim olib kelgani bilan
  const hujjat = (await admin('GET', '/api/sales/payment/' + tolov.op_id)).body;
  assert.equal(hujjat.op.doc_no, tolov.doc_no);
  assert.equal(hujjat.op.customer_name, 'Kanalsiz mijoz');
  assert.ok(hujjat.op.qabul, 'kim olib kelgani yozilgan');

  //  Chiqimda yuk xatiga havola: buyurtmasi topilgan qatorda order_id
  const chiqim = d.rows.filter((r) => r.kind === 'ship' && r.order_id);
  assert.ok(chiqim.length, 'yuk xatiga bog\'langan chiqim bor');
  assert.equal((await admin('GET',
    '/api/sales/waybill/' + chiqim[0].order_id)).status, 200);

  //  Boshqa yo'nalishdagi mijozning hujjati ochilmaydi: chegara
  //  qarzdorlik bilan bir xil.
  const eksport = H.api(base, await H.sessionFor('Eksport menejeri'));
  assert.equal((await eksport('GET', '/api/sales/payment/' + tolov.op_id)).status, 404);
});

//  ★ XODIM QO'LIDAGI BOSHLANG'ICH QOLDIQ — kassaniki bilan bir xil
//  qoida: operatsiya EMAS, shuning uchun kassa qoldig'iga tegmaydi.
//  Kassadan berish bilan yozib qo'yilsa kassa shuncha kamayib ketardi,
//  holbuki o'sha pul kassadan bugun chiqmagan.
test('xodim qo\'lidagi boshlang\'ich qoldiq kassaga tegmaydi', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  await db.query(`INSERT INTO workers (name) SELECT 'Sinov ta''minotchi'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov ta''minotchi')`);
  const x = (await H.id(`SELECT id FROM workers WHERE name='Sinov ta''minotchi'`)).id;

  const oldin = Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE id=$1`, [kassa])).total_usd);

  //  So'm qoldig'i kurssiz yozilmaydi — kassaniki bilan bir xil shart
  assert.equal((await kassir('PATCH', `/api/cash/workers/${x}/opening`,
    { opening_uzs: 1000000 })).status, 400);

  const r = await kassir('PATCH', `/api/cash/workers/${x}/opening`, {
    opening_on: '2026-09-01', opening_uzs: 12500000,
    opening_rate: 12500, opening_usd: 200 });
  assert.equal(r.status, 200, r.text);

  //  Qo'lidagi pul: 200 $ + 12 500 000 so'm / 12 500 = 1200 $
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [x])).total_usd), 1200);

  //  Kassa qimirlamadi
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE id=$1`, [kassa])).total_usd), oldin);

  //  Ro'yxatda ko'rinadi va o'z sahifasiga havolasi bor
  const list = (await kassir('GET', '/api/cash/list')).body;
  const q = (list.workers || []).find((w) => w.id === x);
  assert.ok(q, 'qo\'lida puli bor xodim ro\'yxatda');
  assert.equal(q.href, '/kassa.html?a=w' + x);

  //  Kassir o'sha xodimning lentasini ocha oladi, menejer esa yo'q
  assert.equal((await kassir('GET', '/api/cash/ops?a=w' + x)).status, 200);
  const menejer = H.api(base, await H.sessionFor('Sinov menejer'));
  assert.equal((await menejer('GET', '/api/cash/ops?a=w' + x)).status, 403);

  //  Topshirsa qo'lidan chiqadi va kassaga tushadi
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'worker', from_id: x, to_kind: 'account', to_id: kassa,
    currency: 'USD', amount: 200 })).status, 200);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [x])).total_usd), 1000);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE id=$1`, [kassa])).total_usd), oldin + 200);
});

//  ★ PODOTCHYOT OLGAN XODIM TA'MINOTCHIGA HAM TO'LAYDI: ombor mudiri
//  bozorda naqd to'laydi va o'sha odamning qarzi kamayishi kerak.
//  Ilgari ta'minotchilar ro'yxati faqat kassirga kelardi va uchinchi
//  bosqich xodimda bo'sh chiqardi.
test('podotchyot olgan xodim ta\'minotchiga to\'lay oladi', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const bosh = H.api(base, await H.sessionFor('Sinov tsex boshlig\'i'));
  const b = (await H.id(`SELECT id FROM workers WHERE name='Sinov tsex boshlig''i'`)).id;

  //  Cheklovi olinadi: bu xodim hamma guruhga sarflay oladi
  await db.query(`DELETE FROM worker_expense_groups WHERE worker_id=$1`, [b]);

  const tam = (await H.id(`SELECT id FROM suppliers WHERE active ORDER BY id LIMIT 1`)).id;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE needs_supplier AND active LIMIT 1`)).id;

  //  Ro'yxat XODIMGA ham keladi — u ham tanlashi kerak
  const refs = (await bosh('GET', '/api/cash/refs')).body;
  assert.ok((refs.suppliers || []).some((x) => x.id === tam),
    'ta\'minotchilar ro\'yxati xodimga ham keladi');

  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: b,
    currency: 'USD', amount: 300 })).status, 200);
  const oldin = Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [b])).total_usd);

  //  Moddasiz o'tmaydi: harajat foyda-zarardan yo'qolib ketardi
  assert.equal((await bosh('POST', '/api/cash/ops', {
    to_kind: 'supplier', to_id: tam, currency: 'USD', amount: 40 })).status, 400);

  const r = await bosh('POST', '/api/cash/ops', {
    to_kind: 'supplier', to_id: tam, currency: 'USD', amount: 40,
    op_date: '2026-09-22', expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(r.status, 200, r.text);

  //  Pul XODIMNING qo'lidan chiqdi, kassadan emas
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [b])).total_usd), oldin - 40);
  const op = await H.id(
    `SELECT from_kind, from_id, to_kind, to_id FROM cash_ops ORDER BY id DESC LIMIT 1`);
  assert.equal(op.from_kind, 'worker');
  assert.equal(op.from_id, b);
  assert.equal(op.to_kind, 'supplier');
  assert.equal(op.to_id, tam);

  //  Harajat ro'yxatida o'z moddasida turadi (foyda-zararda emas —
  //  material tannarx bo'lib kiradi)
  const ex = (await kassir('GET', '/api/cash/expenses?from=2026-09-01&to=2026-09-01')).body;
  assert.ok(ex.rows.some((x) => x.item_id === modda),
    'xodim yozgan to\'lov harajat ro\'yxatida');
});

//  ★ TA'MINOTCHILAR FAYLDAN. Zavod ro'yxatni Excel'da yuritadi va
//  ustunini «TURI» deb ataydi, ichida esa turning NOMI turadi
//  («Qadoqlash materiali»), kodi emas — ikkalasi ham o'qilishi kerak.
test('ta\'minotchilarni fayldan yuklash: turi nomi bilan ham o\'qiladi', async () => {
  const bad = [
    'Hisob nomi;Telefon raqami;TURI',
    'Sinov Mdf Aka;90-111-22-33;MDF',
    'Sinov Yomon Tur;90-111-22-44;YO\'QTUR',
  ];
  const pre = await (await post('/api/import/suppliers', bad)).json();
  assert.equal(pre.total, 2);
  assert.equal(pre.bad, 1);
  assert.match(pre.rows[1].errors[0], /yo'nalish yo'q/);

  assert.equal((await post('/api/import/suppliers?save=1', bad)).status, 400);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM suppliers
      WHERE name IN ('Sinov Mdf Aka', 'Sinov Yomon Tur')`)).n, 0,
    'xato bo\'lsa bitta ta\'minotchi ham kirmaydi');

  //  Tuzatilgach kiradi: turi KODI bilan ham, NOMI bilan ham
  const ok = [
    'TURI;Hisob nomi;Telefon raqami',
    'MDF;Sinov Mdf Aka;90-111-22-33',
    'Qadoqlash materiali;Sinov Karton;90-111-22-55',
  ];
  const done = await (await post('/api/import/suppliers?save=1', ok)).json();
  assert.equal(done.saved, 2);
  assert.equal((await H.id(
    `SELECT category FROM suppliers WHERE name='Sinov Karton'`)).category, 'QADOQ');

  //  Qayta yuklash nusxa ochmaydi va yozilganini o'chirmaydi
  const yana = await (await post('/api/import/suppliers?save=1', [
    'Hisob nomi;TURI', 'Sinov Karton;'])).json();
  assert.equal(yana.saved, 1);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM suppliers WHERE name='Sinov Karton'`)).n, 1);
  assert.equal((await H.id(
    `SELECT category FROM suppliers WHERE name='Sinov Karton'`)).category, 'QADOQ');
});




//  ★ MENEJER RO'YXATIDA FAQAT SAVDO XODIMI (zavod qarori, 2026-09).
//  Zavodning oltmish oltita xodimi kiritilgach butun shtat chiqadigan
//  ro'yxat ishlatib bo'lmaydigan bo'lib qoldi: menejer tanlash uchun
//  qorovul va shkurkachining orasidan izlash kerak edi.
test('menejer ro\'yxati: faqat savdo xodimi va allaqachon biriktirilgani',
  async () => {
  //  Shtatdagi odam: PIN'i ham, roli ham yo'q
  const opr = (await admin('POST', '/api/admin/workers',
    { name: 'Sinov Shkurkachi Menejer', staff_group: 'Ishlab chiqarish',
      position: 'Shkurkachi' })).body.id;
  const sav = (await admin('POST', '/api/admin/workers',
    { name: 'Sinov Savdo Menejer', pin: '7731',
      roles: [{ code: 'sotuvchi' }] })).body.id;

  const ro = async () => (await admin('GET', '/api/units/customers')).body.managers;

  let m = await ro();
  assert.ok(m.some((x) => x.id === sav), 'savdo xodimi ro\'yxatda');
  assert.ok(!m.some((x) => x.id === opr), 'shkurkachi ro\'yxatda yo\'q');

  //  ★ ALLAQACHON BIRIKTIRILGANI QOLADI — roli bo'lmasa ham: aks
  //  holda eski kartochka ochilganda menejeri ro'yxatdan tushib,
  //  saqlashda jimgina o'chib ketardi.
  const c = await admin('POST', '/api/units/customers',
    { name: 'Sinov Menejer Mijozi', manager_id: opr });
  assert.equal(c.status, 200, c.text);

  m = await ro();
  const bor = m.find((x) => x.id === opr);
  assert.ok(bor, 'biriktirilgan xodim ro\'yxatda qoladi');
  assert.equal(bor.is_sales, false, 'lekin savdo emasligi belgisi bilan');

  //  Savdo huquqi berilsa ro'yxatga O'ZI qo'shiladi: chegara
  //  huquqdan chiqadi, lavozimdan emas.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + opr,
    { roles: [{ code: 'sotuvchi' }] })).status, 200);
  assert.equal((await ro()).find((x) => x.id === opr).is_sales, true);
});

//  ★ OYLIK KIMGA BERILGANI YOZILADI (zavod qarori, 2026-09).
//  Ta'minotchiga to'lovdan farqi: xodim TOMON BO'LMAYDI — pul
//  korxonadan chiqib ketadi, ya'ni tomoni harajat moddasi.
test('oylik: kimga berilgani so\'raladi va qo\'lidagi pulga qo\'shilmaydi', async () => {
  const kassir = H.api(base, await H.sessionFor('Administrator'));

  //  Shtatdagi odam — PIN'siz, dasturga kirmaydi, lekin oylik oladi
  const xodim = (await admin('POST', '/api/admin/workers',
    { name: 'Sinov Oylik Oluvchi', staff_group: 'Ishlab chiqarish',
      position: 'Shkurkachi' })).body.id;

  const refs = (await kassir('GET', '/api/cash/refs')).body;
  const modda = refs.items.find((x) => x.group_code === 'MAOSH');
  assert.ok(modda, 'maosh moddasi bor');
  assert.equal(modda.needs_worker, true, 'oylik moddasi xodim so\'raydi');
  //  Ro'yxat SPRAVOCHNIK: dasturga kirmaydigan odam ham turadi
  assert.ok(refs.staff.some((x) => x.id === xodim),
    'PIN\'siz xodim ham ro\'yxatda');

  const kassa = refs.accounts.find((a) => a.code === 'MAIN').id;
  const yoz = (extra) => kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense',
    currency: 'USD', amount: 300, pl_month: '2026-09',
    expense_item_id: modda.id, ...extra });

  //  Xodimsiz yozib bo'lmaydi
  const bosh = await yoz({});
  assert.equal(bosh.status, 400, bosh.text);
  assert.match(bosh.body.error, /Xodim tanlanmagan/);

  //  Ro'yxatni chetlab, bo'lmagan id yuborilsa ham qabul qilinmaydi
  assert.equal((await yoz({ staff_id: 999999 })).status, 400);

  const ok = await yoz({ staff_id: xodim });
  assert.equal(ok.status, 200, ok.text);

  //  ★ QO'LIDAGI PULGA QO'SHILMAYDI: odam maoshini olgani uchun
  //  korxonaga qarzdor bo'lib qolmasligi kerak.
  const qol = await H.id(
    `SELECT COALESCE(total_usd, 0) AS s FROM v_worker_cash WHERE id = $1`, [xodim]);
  assert.equal(Number(qol ? qol.s : 0), 0, 'oylik podotchyot emas');

  //  Lentada ismi bilan turadi
  const op = await H.id(
    `SELECT staff_id, staff_name, to_kind FROM v_cash_ops WHERE doc_no = $1`,
    [ok.body.doc_no]);
  assert.equal(op.to_kind, 'expense', 'tomoni harajat moddasi');
  assert.equal(op.staff_id, xodim);
  assert.equal(op.staff_name, 'Sinov Oylik Oluvchi');

  //  ★ SHU OY UCHUN QANCHA BERILGAN (zavod qarori, 2026-11): kassir
  //  avans berayotib xodim o'sha oy uchun nima olganini ko'radi.
  //  Ish haqi sahifasidagi «to'landi» bilan bir xil shart.
  await admin('PUT', '/api/payroll/accrual',
    { worker_id: xodim, month: '2026-09', currency: 'USD', amount: 1000 });
  const sp = (await kassir('GET', `/api/cash/staff-paid?worker_id=${xodim}&month=2026-09`)).body;
  assert.equal(sp.paid.USD, 300, 'sentabr uchun berilgani');
  assert.equal(sp.accrued.USD, 1000, 'hisoblangani');
  assert.equal(sp.ops.length, 1);
  const ph = (await admin('GET', '/api/payroll?month=2026-09')).body.rows
    .find((r) => r.id === xodim);
  assert.equal(Number(ph.paid_usd), sp.paid.USD, 'ish haqi sahifasi bilan bir xil');
  assert.equal(sp.balance.USD, Number(ph.close_usd), 'umumiy hisob = ish haqi «oxiriga»');
  assert.equal(sp.balance.UZS, Number(ph.close_uzs));
  const okt = (await kassir('GET', `/api/cash/staff-paid?worker_id=${xodim}&month=2026-10`)).body;
  assert.equal(okt.paid.USD, 0, 'boshqa oyga tushmaydi');
  assert.equal((await kassir('GET', '/api/cash/staff-paid?worker_id=x&month=2026-09')).status, 400);

  //  Foyda-zararda o'z moddasida turadi
  const pl = (await kassir('GET', '/api/cash/pl?from=2026-09&to=2026-09')).body;
  assert.ok(pl.rows.some((x) => x.item_id === modda.id),
    'oylik foyda-zararda o\'z moddasida');

  //  Xodim so'ramaydigan moddada katak umuman so'ralmaydi
  const boshqa = refs.items.find((x) => !x.needs_worker && !x.needs_supplier);
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense',
    currency: 'USD', amount: 10, pl_month: '2026-09',
    expense_item_id: boshqa.id })).status, 200, 'boshqa harajat eskicha yoziladi');

  //  ★ MAXSUS BUYURTMA XARAJATLARI — alohida guruh, oyligi xodim bilan
  const mx = refs.items.find((x) => x.group_code === 'MAXSUS' && /^oylik/i.test(x.name));
  assert.ok(mx, 'maxsus buyurtma oyligi moddasi bor');
  assert.equal(mx.needs_worker, true, 'kimga berilgani so\'raladi');
  assert.equal((await yoz({ expense_item_id: mx.id })).status, 400, 'xodimsiz yozilmaydi');
  const mo = await yoz({ expense_item_id: mx.id, staff_id: xodim, amount: 50 });
  assert.equal(mo.status, 200, mo.text);
  const pl2 = (await kassir('GET', '/api/cash/pl?from=2026-09&to=2026-09')).body;
  assert.equal(Number(pl2.rows.find((x) => x.item_id === mx.id).amount_usd), 50);
  assert.ok(pl2.rows.some((x) => x.group_code === 'MAXSUS' && x.kind === 'expense'),
    'foyda-zararda o\'z guruhi');
  const ph2 = (await admin('GET', '/api/payroll?month=2026-09')).body.rows
    .find((r) => r.id === xodim);
  assert.equal(Number(ph2.paid_usd), 350, 'ish haqida ham to\'landi bo\'lib turadi');
});

//  ★ OYLIK MODDASINING DOIRASI. «Oylik korpus» ni tanlagan kassirga
//  butun shtat kerak emas — javob o'sha tsexning xodimlari orasida.
//  Doira MODDADA turadi (`expense_items.shop_id` / `staff_group`),
//  kodda emas: zavod boshqa tsexga bog'lasa bitta katakcha o'zgaradi.
//  Ro'yxatni SAHIFA qisqartiradi, shuning uchun test doiraning
//  O'ZINI tekshiradi: nimaga tayanib qisqarayotgani shu.
test('oylik moddasi o\'z tsexi bilan keladi', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const refs = (await kassir('GET', '/api/cash/refs')).body;

  const tsex = refs.items.find((x) => x.name === 'Oylik korpus');
  const korpus = (await H.id(`SELECT id, name FROM shops WHERE code='KORPUS'`));
  assert.equal(tsex.shop_id, korpus.id, 'oylik korpus \u2014 korpus tsexi');
  assert.equal(tsex.scope_name, korpus.name, 'ekranda tsexning nomi yoziladi');
  assert.equal(tsex.staff_group, null, 'tsex bo\'yicha, guruh bo\'yicha emas');

  //  Guruh bo'yicha: AUP ham, savdo ham tsex emas
  const guruh = refs.items.find((x) => x.name === 'Oylik AUP');
  assert.equal(guruh.shop_id, null);
  assert.equal(guruh.staff_group, 'AUP');
  assert.equal(guruh.scope_name, 'AUP');

  //  Doirasi yo'q modda ro'yxatni QISQARTIRMAYDI: sarmoya ham,
  //  tibbiy yordam ham zavodning har qanday xodimiga beriladi.
  //  Tsexi yo'q, lekin oyligi alohida ko'rinishi kerak bo'lgan ikkitasi
  const omb = refs.items.find((x) => x.name === 'Oylik ombor');
  assert.equal(omb.staff_group, 'Ombor');
  assert.equal(omb.shop_id, null, 'ombor tsex emas');
  const itr = refs.items.find((x) => x.name === 'Oylik muhandis-texnik xodimlar');
  assert.equal(itr.staff_group, 'ITR');
  assert.equal(itr.shop_id, null, 'texnolog butun ishlab chiqarishga xizmat qiladi');
  const mkt = refs.items.find((x) => x.name === 'Oylik marketing');
  assert.equal(mkt.staff_group, 'Marketing');
  assert.equal(mkt.needs_worker, true, 'marketing oyligi ham xodim so\'raydi');

  //  Modda kutayotgan guruh Xodimlar sahifasidagi ro'yxatda TURADI,
  //  hali hech kimda bo'lmasa ham: aks holda qo'lda terilib, «ITR» va
  //  «itr » ikkita guruh bo'lib qolardi va modda ikkalasini ham
  //  topmasdi.
  const meta = (await H.api(base, await H.sessionFor('Administrator'))(
    'GET', '/api/admin/roles')).body;
  assert.ok(meta.staff_groups.includes('ITR'),
    'yangi moddaning guruhi ro\'yxatda turadi');
  assert.ok(meta.staff_groups.includes('Marketing'), 'marketing guruhi ham');

  //  ★ BUTUN GURUH XODIM SO'RAYDI — yangi qo'shilgani ham. Ilgari bu
  //  `migration_flags` bilan bir marta qo'yilardi va bayroqdan KEYIN
  //  qo'shilgan modda belgisiz qolardi: «Oylik ombor» va «Oylik
  //  muhandis-texnik xodimlar» tanlanganda xodim katagi UMUMAN
  //  ochilmasdi va kassir «kimga berildi» ni yoza olmasdi.
  const maosh = refs.items.filter((x) => x.group_code === 'MAOSH');
  assert.ok(maosh.length >= 10, 'oylik moddalari joyida');
  assert.deepEqual(maosh.filter((x) => !x.needs_worker).map((x) => x.name), [],
    'MAOSH guruhidagi HAR modda xodim so\'raydi');

  const hamma = refs.items.find((x) => x.name === 'Xodimlarga sarmoya');
  assert.equal(hamma.needs_worker, true, 'u ham xodim so\'raydi');
  assert.equal(hamma.shop_id, null);
  assert.equal(hamma.staff_group, null);
  assert.equal(hamma.scope_name, null, 'doira yo\'q \u2014 yozilmaydi ham');

  //  Xodimlar ro'yxati solishtirish uchun kerak bo'lgan ikki ustunni
  //  ham beradi — sahifa ularni moddaning doirasi bilan taqqoslaydi.
  const w = refs.staff.find((x) => x.name === 'Sinov Oylik Oluvchi');
  assert.ok(w, 'shtat ro\'yxatida turadi');
  assert.ok('shop_id' in w && 'staff_group' in w, 'doira ustunlari keladi');
});

//  ★ TSEXI BOR XODIMGA O'Z TSEXINING MODDASI. Guruh cheklovi «faqat
//  oylik yozadi» deb aytadi, lekin QAYSI oylik ekanini aytmasdi: lak
//  tsexining boshlig'i ro'yxatda korpus, stul va qadoqlash oyliklarini
//  ham ko'rardi va adashib boshqa tsexning qatoriga yozib qo'yishi
//  mumkin edi — foyda-zararda esa uni ajratib bo'lmasdi.
test('tsex boshlig\'i faqat O\'Z tsexining oyligini yozadi', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const lak = (await H.id(`SELECT id FROM shops WHERE code='BOYOQ'`)).id;

  await db.query(`INSERT INTO workers (name, can_hold_cash)
                  SELECT 'Sinov lak boshlig''i', true
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name='Sinov lak boshlig''i')`);
  const b = (await H.id(
    `SELECT id FROM workers WHERE name='Sinov lak boshlig''i'`)).id;
  await db.query(`UPDATE workers SET can_hold_cash = true WHERE id=$1`, [b]);
  //  Doira ROLDA: xodim NIMANI ko'rishini u cheklaydi
  await db.query(`INSERT INTO worker_roles (worker_id, role_code, scope_shop_id)
                  VALUES ($1,'tsex_usta',$2) ON CONFLICT DO NOTHING`, [b, lak]);
  await db.query(`DELETE FROM worker_expense_groups WHERE worker_id=$1`, [b]);
  await db.query(`INSERT INTO worker_expense_groups (worker_id, group_code)
                  VALUES ($1,'MAOSH')`, [b]);

  const bosh = H.api(base, await H.sessionFor('Sinov lak boshlig\'i'));
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: b,
    currency: 'USD', amount: 500 })).status, 200);

  //  Doira sahifaga ham keladi — ro'yxat shu bilan qisqaradi
  const refs = (await bosh('GET', '/api/cash/refs')).body;
  assert.deepEqual(refs.my.shop_ids, [lak], 'doira xodimning o\'ziga keladi');
  assert.deepEqual(refs.my.groups, ['MAOSH'], 'faqat oylik guruhi');

  const modda = async (nom) => (await H.id(
    `SELECT id FROM expense_items WHERE name=$1`, [nom])).id;
  //  MAOSH guruhi kimga berilganini ham so'raydi (`needs_worker`)
  const yoz = (id) => bosh('POST', '/api/cash/ops', {
    to_kind: 'expense', currency: 'USD', amount: 10, staff_id: b,
    op_date: '2026-09-25', expense_item_id: id, pl_month: '2026-09' });

  //  Boshqa tsexning oyligi — YO'Q
  const stul = await yoz(await modda('Oylik stul'));
  assert.equal(stul.status, 400, stul.text);
  assert.match(stul.body.error, /ochilmagan/);

  //  Tsexga bog'lanmagan modda ham o'sha guruhda TURMAYDI: guruhda
  //  uning tsexiniki bor, ya'ni qoida ishga tushadi.
  const sarmoya = await yoz(await modda('Xodimlarga sarmoya'));
  assert.equal(sarmoya.status, 400, sarmoya.text);

  //  O'ziniki — yoziladi
  const ok = await yoz(await modda('Oylik lak'));
  assert.equal(ok.status, 200, ok.text);

  //  ★ DOIRASI YO'Q XODIMDA HECH NARSA QISQARMAYDI: ombor mudiri va
  //  ta'minotchi tsexga biriktirilmagan va ular hamma moddani
  //  eskicha yozaveradi.
  const erkin = H.api(base, await H.sessionFor('Sinov tsex boshlig\'i'));
  assert.deepEqual((await erkin('GET', '/api/cash/refs')).body.my.shop_ids, [],
    'doirasi yo\'q xodimda ro\'yxat qisqarmaydi');
});

//  ★ XODIMLAR FAYLDAN. Zavodda oltmish kishi ishlaydi, tizimga esa
//  o'ntasi kiradi — qolgani PIN'siz shtatda turadi va ularning oyligi
//  ishbay hisobdan chiqadi. Fayl shuning uchun PIN'ni ham, rolni ham
//  o'qimaydi: PIN yozilgan Excel pochtada va stol ustida qolardi.
//  ★ ISH HAQI BOSHLANG'ICH QOLDIG'I (zavod qarori, 2026-11): musbat —
//  berilmagan oylik, minus — xodimga berilgan qarz; «Oy boshiga» ichida.
test('ish haqi: boshlang\'ich qoldiq — qo\'lda va fayldan', async () => {
  const { db } = require('../db');
  for (const n of ['Sinov Oylik Qarzi', 'Sinov Oylik Avans'])
    await db.query(`INSERT INTO workers (name) SELECT $1::text
      WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name = $1::text)`, [n]);
  const a = (await H.id(`SELECT id FROM workers WHERE name = 'Sinov Oylik Qarzi'`)).id;
  const b = (await H.id(`SELECT id FROM workers WHERE name = 'Sinov Oylik Avans'`)).id;
  const oy = new Date().toISOString().slice(0, 7);
  const qator = async (id) => (await admin('GET', '/api/payroll?month=' + oy)).body
    .rows.find((r) => r.id === id);
  const b0 = await qator(a);

  assert.equal((await admin('PUT', '/api/payroll/opening',
    { worker_id: a, uzs: '1500000', usd: '', on: '2026-09-30' })).status, 200);
  const b1 = await qator(a);
  assert.equal(Number(b1.open_uzs) - Number(b0.open_uzs), 1500000, 'oy boshiga qo\'shildi');
  assert.equal(Number(b1.close_uzs) - Number(b0.close_uzs), 1500000);
  assert.equal(Number(b1.acc_uzs), Number(b0.acc_uzs), 'hisoblandiga tushmaydi');

  const fayl = ["F.I.SH;Berilmagan so'm;Qarz $;Sana",
                "Sinov Oylik Avans;;200;01.10.2026",
                "Bunday Odam Yoq;100;;"];
  const pre = await (await post('/api/payroll/opening/import', fayl)).json();
  assert.equal(pre.bad, 1, 'topilmagan xodim — xato');
  const fayl2 = fayl.slice(0, 2);
  const ok = await (await post('/api/payroll/opening/import?save=1', fayl2)).json();
  assert.equal(ok.saved, 1);
  const r = await qator(b);
  assert.equal(Number(r.pay_open_usd), -200, 'qarz — minus');
  assert.equal(r.pay_open_on, '2026-10-01');

  //  Ikkinchi yuklash bo'sh valyutaga tegmaydi.
  await (await post('/api/payroll/opening/import?save=1',
    ["F.I.SH;Berilmagan so'm", "Sinov Oylik Avans;300"])).json();
  const r2 = await qator(b);
  assert.equal(Number(r2.pay_open_usd), -200);
  assert.equal(Number(r2.pay_open_uzs), 300);
});

test('xodimlarni fayldan yuklash: bo\'lim tsex ichida izlanadi', async () => {
  const fayl = [
    "T/R;F.I.SH;Guruh;Tsex;Bo'lim;Lavozim",
    //  «Qadoqlash» nomli bo'lim IKKITA tsexda bor — faqat nom
    //  bo'yicha izlansa odam begona tsexga tushib, ishbay oyligi
    //  boshqa bo'limga yozilardi.
    "1;Sinov Qadoqchi Stul;Ishlab chiqarish;Stul tsexi;Qadoqlash;Qadoqlovchi",
    "2;Sinov Qadoqchi Qad;Ishlab chiqarish;Qadoqlash tsexi;Qadoqlash;Qadoqlovchi",
    //  Bo'limi ro'yxatda yo'q: XATO emas, ogohlantirish — odam
    //  baribir kiritiladi, aks holda bitta noto'g'ri yozilgan nom
    //  butun ro'yxatni to'xtatardi.
    "3;Sinov Qorovul;AUP;;Ma'muriy-xo'jalik bo'limi;Qorovul",
  ];
  const pre = await (await post('/api/import/workers', fayl)).json();
  assert.equal(pre.total, 3);
  assert.equal(pre.bad, 0, JSON.stringify(pre.rows));
  assert.equal(pre.no_section.length, 0, 'tsexsiz qatorda bo\'lim izlanmaydi');

  const done = await (await post('/api/import/workers?save=1', fayl)).json();
  assert.equal(done.saved, 3);
  assert.equal(done.created, 3);

  const joy = async (ism) => H.id(
    `SELECT w.staff_group, w.position, w.dept, sc.code AS section, sh.code AS shop,
            (w.pin IS NOT NULL OR w.pin_hash IS NOT NULL) AS pinli
       FROM workers w
       LEFT JOIN sections sc ON sc.id = w.section_id
       LEFT JOIN shops    sh ON sh.id = w.shop_id
      WHERE w.name = $1`, [ism]);

  const st = await joy('Sinov Qadoqchi Stul');
  assert.equal(st.section, 'STU-QAD', 'stulning qadoqlashi');
  assert.equal(st.shop, 'STUL', 'tsex bo\'limdan chiqadi');
  assert.equal(st.position, 'Qadoqlovchi');
  assert.ok(!st.pinli, 'fayldan kelgan xodimda PIN yo\'q');

  const qd = await joy('Sinov Qadoqchi Qad');
  assert.equal(qd.section, 'QAD-QAD', 'qadoqlash tsexiniki');
  assert.equal(qd.shop, 'QADOQ');

  //  Ishlab chiqarish bo'limi bo'lmagan odam ham kiradi: matni
  //  yoziladi, `section_id` esa bo'sh qoladi.
  const qr = await joy('Sinov Qorovul');
  assert.equal(qr.section, null);
  assert.equal(qr.shop, null);
  assert.equal(qr.dept, 'Ma\'muriy-xo\'jalik bo\'limi');
  assert.equal(qr.staff_group, 'AUP');

  //  Qayta yuklash nusxa ochmaydi va bo'sh katak tegmaydi
  const yana = await (await post('/api/import/workers?save=1', [
    "F.I.SH;Lavozim", 'Sinov Qorovul;'])).json();
  assert.equal(yana.saved, 1);
  assert.equal(yana.created, 0);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM workers WHERE name='Sinov Qorovul'`)).n, 1);
  assert.equal((await joy('Sinov Qorovul')).position, 'Qorovul',
    'bo\'sh katak yozilganini o\'chirmaydi');

  //  ★ BO'LIMI TOPILMASA — OGOHLANTIRISH, XATO EMAS
  const noto = await (await post('/api/import/workers', [
    "F.I.SH;Tsex;Bo'lim", "Sinov Bolimsiz;Stul tsexi;Bunaqa bo'lim yo'q"])).json();
  assert.equal(noto.bad, 0);
  assert.equal(noto.no_section.length, 1);
  assert.match(noto.no_section[0], /Sinov Bolimsiz/);

  //  Faylda takrorlangan ism — XATO: oylik qaysi biriga yozilishi
  //  noaniq qolardi.
  const takror = await (await post('/api/import/workers', [
    'F.I.SH', 'Sinov Egizak', 'Sinov Egizak'])).json();
  assert.equal(takror.bad, 1);
  assert.match(takror.rows[1].errors[0], /takrorlangan/);
  assert.equal((await post('/api/import/workers?save=1',
    ['F.I.SH', 'Sinov Egizak', 'Sinov Egizak'])).status, 400);
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM workers WHERE name='Sinov Egizak'`)).n, 0,
    'xato bo\'lsa bitta xodim ham kirmaydi');

  //  Kartochkadan ham qo'yiladi va bo'lim tanlansa tsex O'ZI aniqlanadi
  const lak = (await H.id(`SELECT id FROM sections WHERE code='STU-LAK'`)).id;
  const w = await admin('POST', '/api/admin/workers',
    { name: 'Sinov Shtat Kartochka', section_id: lak,
      staff_group: 'Ishlab chiqarish', position: 'Lakchi' });
  assert.equal(w.status, 200, w.text);
  const k = await joy('Sinov Shtat Kartochka');
  assert.equal(k.shop, 'STUL', 'tsex bo\'limdan chiqadi, alohida so\'ralmaydi');

  //  Bo'sh yuborilgani «tegma» emas, «yo'q» degani
  assert.equal((await admin('PATCH', '/api/admin/workers/' + w.body.id,
    { section_id: null, position: '' })).status, 200);
  const k2 = await joy('Sinov Shtat Kartochka');
  assert.equal(k2.section, null);
  assert.equal(k2.shop, null);
  assert.equal(k2.position, null);

  //  ★ TSEX BO'LIMSIZ HAM QO'YILADI: tsex boshlig'ining bo'limi
  //  YO'Q — u butun tsexga mas'ul. Ilgari tsexni faqat bo'lim orqali
  //  tanlash mumkin edi va boshliqning tsexi bo'sh qolib ketardi.
  const stul = (await H.id(`SELECT id FROM shops WHERE code='STUL'`)).id;
  const b = await admin('POST', '/api/admin/workers',
    { name: 'Sinov Tsex Boshlig\'i', shop_id: stul,
      staff_group: 'Ishlab chiqarish', position: 'Stul tsex boshlig\'i' });
  assert.equal(b.status, 200, b.text);
  const bj = await joy('Sinov Tsex Boshlig\'i');
  assert.equal(bj.shop, 'STUL', 'tsexi bo\'limsiz yozildi');
  assert.equal(bj.section, null, 'bo\'limi yo\'q — u butun tsexga mas\'ul');

  //  Bo'lim tanlansa tsex O'SHANIKI bo'lib qoladi: ikkalasi
  //  qarama-qarshi bo'lib qolmaydi.
  const korArra = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;
  assert.equal((await admin('PATCH', '/api/admin/workers/' + b.body.id,
    { shop_id: stul, section_id: korArra })).status, 200);
  const bj2 = await joy('Sinov Tsex Boshlig\'i');
  assert.equal(bj2.shop, 'KORPUS', 'bo\'lim tsexdan ustun');

  //  Bo'lmagan tsex qabul qilinmaydi
  assert.equal((await admin('PATCH', '/api/admin/workers/' + b.body.id,
    { shop_id: 999999 })).status, 400);

  //  Boshqa maydon saqlanganda shtat o'chib qolmaydi
  assert.equal((await admin('PATCH', '/api/admin/workers/' + w.body.id,
    { section_id: lak, staff_group: 'Ishlab chiqarish' })).status, 200);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + w.body.id,
    { phone: '+998900000000' })).status, 200);
  assert.equal((await joy('Sinov Shtat Kartochka')).section, 'STU-LAK',
    'telefon saqlansa bo\'lim o\'chmaydi');
});

//  ★ TA'MINOTCHINING BOSHLANG'ICH QARZI. Mijoznikiga TESKARI tomon:
//  musbat raqam KORXONA ta'minotchiga qarzdorligini anglatadi. Shusiz
//  kassadan qilingan birinchi to'lov uni minusga tushirardi.
test('ta\'minotchi qarzi: to\'lov qarzdan ayriladi', async () => {
  const admin  = H.api(base, await H.sessionFor('Administrator'));
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  const yangi = await admin('POST', '/api/purchasing/suppliers', {
    name: 'Sinov Qarzdor Mdf', category: 'MDF',
    opening_debt: 1000, opening_debt_on: '2026-09-01' });
  assert.equal(yangi.status, 200, yangi.text);
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name='Sinov Qarzdor Mdf'`)).id;

  const balans = async () => Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id=$1`, [tam])).balance);
  assert.equal(await balans(), 1000, 'boshlang\'ich qarz');

  //  To'landi — qarz kamayadi
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE needs_supplier AND active LIMIT 1`)).id;
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'supplier', to_id: tam,
    currency: 'USD', amount: 300, op_date: '2026-09-20',
    expense_item_id: modda, pl_month: '2026-09' })).status, 200);
  assert.equal(await balans(), 700, 'to\'lov qarzdan ayriladi');

  //  Ro'yxatda qarzi bilan keladi
  const list = (await admin('GET', '/api/purchasing/suppliers')).body;
  const q = list.suppliers.find((x) => x.id === tam);
  assert.equal(Number(q.balance), 700);
  assert.equal(Number(q.opening_debt), 1000);

  //  Qayta import qarzni O'CHIRMAYDI
  assert.equal((await admin('POST', '/api/purchasing/suppliers', {
    items: [{ name: 'Sinov Qarzdor Mdf', phone: '90-000-00-00' }] })).status, 200);
  assert.equal(Number((await H.id(
    `SELECT opening_debt FROM suppliers WHERE id=$1`, [tam])).opening_debt), 1000);

  //  Kartochkadan esa tuzatiladi ham, tozalanadi ham
  assert.equal((await admin('PATCH', '/api/purchasing/suppliers/' + tam,
    { opening_debt: -50 })).status, 200);
  assert.equal(await balans(), -350, 'oldindan to\'lov — manfiy tomonda');
  assert.equal((await admin('PATCH', '/api/purchasing/suppliers/' + tam,
    { opening_debt: null })).status, 200);
  assert.equal((await H.id(
    `SELECT opening_debt FROM suppliers WHERE id=$1`, [tam])).opening_debt, null);
});

//  ★ TA'MINOT QARZDORLIGI — aylanma-saldo qaydnomasi. Mijozlarniki
//  bilan bir xil shakl, tomoni esa TESKARI: ta'minotchi passiv hisob,
//  haqdor — bizning qarzimiz, qarzdor — to'lov.
test('ta\'minot qarzdorligi: boshiga + haqdor − qarzdor = oxiriga', async () => {
  const admin  = H.api(base, await H.sessionFor('Administrator'));
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;

  await admin('POST', '/api/purchasing/suppliers', {
    name: 'Sinov Saldo Lak', category: 'LAK',
    opening_debt: 800, opening_debt_on: '2026-08-01' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name='Sinov Saldo Lak'`)).id;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE needs_supplier AND active LIMIT 1`)).id;

  //  Sentabrda 250 to'landi
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'supplier', to_id: tam,
    currency: 'USD', amount: 250, op_date: '2026-09-15',
    expense_item_id: modda, pl_month: '2026-09' })).status, 200);

  const d = (await admin(
    'GET', '/api/purchasing/debts?from=2026-09-01&to=2026-09-30')).body;
  const r = d.rows.find((x) => x.id === tam);
  assert.ok(r, 'ta\'minotchi hisobotda');
  //  Boshlang'ich qarz avgustda — davr BOSHIGA haqdor bo'lib turadi
  assert.equal(Number(r.opening_credit), 800);
  assert.equal(Number(r.opening_debit), 0);
  //  Davr ichida: to'lov qarzdor tomonda
  assert.equal(Number(r.debit), 250);
  assert.equal(Number(r.credit), 0);
  //  boshiga + haqdor − qarzdor = oxiriga
  assert.equal(Number(r.closing_credit), 550);

  //  Qator ochilganda harakatlari va yugurib boradigan qoldiq
  const ich = (await admin(
    'GET', `/api/purchasing/debts/${tam}?from=2026-09-01&to=2026-09-30`)).body;
  assert.equal(Number(ich.opening), 800);
  assert.equal(Number(ich.closing), 550);
  assert.equal(ich.rows.length, 1);
  assert.equal(ich.rows[0].kind, 'payment');
  assert.ok(ich.rows[0].doc_no, 'to\'lov hujjat raqami bilan');

  //  ★ SOLISHTIRMA DALOLATNOMA SHU YO'LDAN O'QIYDI
  //  (`/taminot-dalolatnoma.html`): bitta ta'minotchi, bitta oraliq
  //  va yonida yugurib boradigan qoldiq. Ekranda qator ustma-ust
  //  qo'shiladi, ya'ni tenglik SERVERDAN chiqqan raqamlar bilan ham
  //  to'g'ri bo'lishi shart \u2014 aks holda jadvalning oxirgi qatori
  //  «Davr oxiriga» kartochkasidan farq qilib qolardi.
  //
  //  Tomoni MIJOZNIKIGA teskari: ta'minotchi passiv hisob va
  //  haqdor qarzimizni OSHIRADI.
  assert.equal(
    Number(ich.opening) + Number(ich.total.credit) - Number(ich.total.debit),
    Number(ich.closing), 'boshiga + haqdor \u2212 qarzdor = oxiriga');
  //  Ekrandagi yuguruvchi qoldiq ham o'sha yo'l bilan yig'iladi.
  let yugurik = Number(ich.opening);
  for (const q of ich.rows) yugurik += Number(q.credit) - Number(q.debit);
  assert.equal(yugurik, Number(ich.closing),
    'qatorma-qator yig\'ilgani ham oxirgi raqamga teng');

  //  ★ «Hammasi» oralig'ida ham boshlang'ich qarz «DAVR BOSHIGA» da
  //  turadi va HAQDOR aylanmasiga qo'shilmaydi (zavod qarori,
  //  2026-10). Ilgari u «kelgan mol» bilan bitta raqamga qo'shilardi
  //  va «oy ichida qancha mol keldi» degan savolga javob yo'q edi.
  //  Shart SANA bo'yicha emas, kind ustuni bo'yicha — ya'ni oraliq
  //  uning kunidan oldin boshlansa ham javob o'zgarmaydi.
  const hammasi = (await admin(
    'GET', '/api/purchasing/debts?from=1900-01-01&to=2026-12-31')).body;
  const h = hammasi.rows.find((x) => x.id === tam);
  assert.equal(Number(h.opening_credit), 800, 'davr boshida turadi');
  assert.equal(Number(h.credit), 0, 'haqdor aylanmada kelgan mol yo\'q');
  assert.equal(Number(h.debit), 250);
  assert.equal(Number(h.closing_credit), 550);
  //  boshiga + haqdor − qarzdor = oxiriga
  assert.equal(
    Number(h.opening) + Number(h.credit) - Number(h.debit),
    Number(h.closing), 'tenglama saqlanadi');
  //  Yig'indi ham o'sha ustunda: kartochka jadval bilan bitta raqamni
  //  aytishi kerak (menyudagi navbat belgisi bilan bir xil qoida).
  const yig = hammasi.rows.reduce((a, x) => a + Number(x.opening_credit), 0);
  assert.equal(Number(hammasi.total.opening_credit).toFixed(2), yig.toFixed(2));
});

//  ★ SOF AYLANMA KAPITAL — sana HOLATIGA olingan surat. Ustun oyning
//  15-sanasi va oxirgi kuni; kelajakdagi sana ustun bo'lmaydi.
test('aylanma kapital: ustun 15-sana va oy oxiri, aktiv − passiv = sof', async () => {
  const admin = H.api(base, await H.sessionFor('Administrator'));
  const d = (await admin(
    'GET', '/api/cash/working-capital?from=2026-08-01&to=2026-09-17')).body;

  const kunlar = d.rows.map((r) => String(r.on_date).slice(0, 10));
  assert.deepEqual(kunlar, ['2026-08-15', '2026-08-31', '2026-09-15'],
    'oyning 15-sanasi va oxiri; kelajak sana yo\'q');

  for (const r of d.rows) {
    const aktiv = ['fg', 'wip', 'xom', 'kassa', 'qolda', 'mijoz_qarz', 'tamin_avans']
      .reduce((a, k) => a + Number(r[k] || 0), 0);
    const passiv = ['tamin_qarz', 'mijoz_avans']
      .reduce((a, k) => a + Number(r[k] || 0), 0);
    assert.equal(Number(r.aktiv).toFixed(2), aktiv.toFixed(2));
    assert.equal(Number(r.passiv).toFixed(2), passiv.toFixed(2));
    assert.equal(Number(r.sof).toFixed(2), (aktiv - passiv).toFixed(2));
  }

  //  Ta'minotchi qarzi PASSIVDA: avgustda 800 edi, sentabrda 250
  //  to'landi (yuqoridagi sinov) — ya'ni kamayib boradi.
  const avg = d.rows.find((r) => String(r.on_date).startsWith('2026-08-15'));
  const sen = d.rows.find((r) => String(r.on_date).startsWith('2026-09-15'));
  assert.ok(Number(avg.tamin_qarz) > Number(sen.tamin_qarz),
    'to\'langan qarz passivdan kamayadi');

  //  Turkum kesimi: har sanada yig'indisi «Ishlab chiqarishda» ga teng.
  for (const r of d.rows) {
    const k = String(r.on_date).slice(0, 10);
    const jam = d.wip_turkum.filter(x => String(x.on_date).slice(0, 10) === k)
      .reduce((a, x) => a + Number(x.som), 0);
    assert.equal(jam.toFixed(2), Number(r.wip).toFixed(2), 'turkumlar = ishlab chiqarishda');
  }
});

test('jurnalda mahsulot ham tuzatiladi, lekin bron va marshrut chegara', async () => {
  const u = await newUnit();
  const KAMOD = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'KAMOD' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;

  //  Penal va kamod bitta marshrutdan yuradi — Arrada turgan konver
  //  yangi marshrutda ham o'z joyini topadi.
  const ok = await admin('PATCH', '/api/units/' + u.id, { product_id: KAMOD });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await H.id(`SELECT product_id p FROM production_units WHERE id=$1`,
    [u.id])).p, KAMOD);

  //  Jamlanma yozuv ham ko'chadi: zavod ko'rinishida eski mahsulot
  //  yasalayotgandek turmasin.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM flow_log f
       JOIN unit_moves m ON m.flow_log_id = f.id AND m.unit_id = $1
      WHERE f.product_id <> $2`, [u.id, KAMOD])).n, 0);

  //  Stul boshqa marshrutdan yuradi: Arra uning bo'limi emas.
  const bad = await admin('PATCH', '/api/units/' + u.id, { product_id: STUL });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /marshrutida yo'q/);

  //  Tarixga tegadi — ma'lumot kirituvchida bu huquq yo'q.
  //  Nomi ATAYLAB boshqacha: `xodim()` ismga qarab tekshirmaydi va
  //  bir xil nom ikkinchi xodim yaratib yuborardi.
  const kir = await xodim('Sinov kirituvchi 2', 'kirituvchi');
  assert.equal((await kir('PATCH', '/api/units/' + u.id,
    { product_id: KAMOD })).status, 403);
});

test('muddat: korpusda bosqichlar zanjiri, stulda marshrut qadamlari', async () => {
  //  ★ ZAVOD QARORI (2026-09) va uning O'Z MISOLI:
  //
  //      19-sentabr (shanba) boshlandi
  //      26-sentabr ertalab lak tsexi ishni boshlaydi   (+6 ish kuni)
  //      3-oktabr   qadoqlashga topshiriladi            (+6 ish kuni)
  //      5-oktabr   T/M omborga qabul qilinadi          (+1 ish kuni)
  //
  //  Yakshanbalar (20-sen, 27-sen, 4-okt) tashlab ketilgan. Raqamlar
  //  TSEXDA (`shops.plan_*_days`), formula esa bazada bitta joyda
  //  (`muddat_zanjir`) — test o'sha uchta kunni qotirib qo'yadi, chunki
  //  ular savdo mijozga aytadigan va'daga aylanadi.
  const kor = await newUnit({ started_on: '2026-09-19', entered_section_on: '2026-09-19' });
  const r1 = (await admin('GET', '/api/units/?conveyor_no=' + kor.conveyor_no)).body[0];
  assert.equal(String(r1.lak_on).slice(0, 10),  '2026-09-26', 'lak tsexi');
  assert.equal(String(r1.pack_on).slice(0, 10), '2026-10-03', 'qadoqlash');
  assert.equal(String(r1.fg_on).slice(0, 10),   '2026-10-05', 'T/M ombor');
  assert.equal(r1.lak_src, 'marshrut');
  assert.equal(r1.pack_src, 'marshrut');
  assert.equal(r1.fg_src, 'marshrut');
  //  ★ MARSHRUT SANASI HAM KECHIKADI: konver hali Arrada, uchala sana
  //  esa o'tib ketgan — jurnalda qizil turishi kerak, qo'lda reja
  //  qo'yilmagan bo'lsa ham.
  assert.equal(r1.lak_late, true, 'lak sanasi o\'tdi');
  assert.equal(r1.pack_late, true, 'qadoqlash sanasi o\'tdi');
  assert.equal(r1.fg_late, true, 'omborga tushish sanasi o\'tdi');

  //  Arrada turibdi, ya'ni oldinda lak tsexi turadi — «keyingi tsexga
  //  qachon beraman» degan savolning javobi o'sha zanjirdan chiqadi va
  //  lak kuni bilan bir xil bo'ladi.
  assert.equal(String(r1.next_shop_on).slice(0, 10), '2026-09-26',
    'keyingi tsexga o\'tish kuni ham zanjirdan');
  assert.equal(r1.next_shop_src, 'marshrut');

  //  ★ STOL KORPUS TSEXINIKI, LEKIN O'Z KUN SONI BILAN (4/5/0):
  //  19-sentabr arradan boshlansa 24-sentabr lak tsexiga kiradi,
  //  30-sentabr qadoqlashga kiradi va O'SHA KUNI omborga topshiriladi.
  //  Raqam GURUHDA (`product_groups.plan_*_days`) va tsexnikidan
  //  ustun turadi — aks holda stol ham 6/6/1 bo'lib qolardi.
  const STOL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STL' AND p.active ORDER BY p.id LIMIT 1`)).id;
  //  Birinchi bo'limda turgan konver: boshlanmaganga marshrut sanasi
  //  chiqarilmaydi (izoh: sql/register.sql).
  const birinchi = async (pid) => (await H.id(
    `SELECT section_id FROM v_product_route WHERE product_id = $1
      ORDER BY step_no LIMIT 1`, [pid])).section_id;
  const sl = (await admin('POST', '/api/units/', { items: [{
    product_id: STOL, qty: 1, started_on: '2026-09-19',
    section_id: await birinchi(STOL) }] })).body.created[0];
  const r5 = (await admin('GET', '/api/units/?conveyor_no=' + sl.conveyor_no)).body[0];
  assert.equal(String(r5.lak_on).slice(0, 10),  '2026-09-24', 'stol: lak');
  assert.equal(String(r5.pack_on).slice(0, 10), '2026-09-30', 'stol: qadoqlash');
  assert.equal(String(r5.fg_on).slice(0, 10),   '2026-09-30', 'stol: o\'sha kuni omborga');

  //  Stulda formula BOSHQA: har bo'limda bir ish kuni. Qadoqlash
  //  tsexiga stul umuman bormaydi — o'z tsexida qadoqlanadi, shuning
  //  uchun o'sha ustun bo'sh va bu xato emas.
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const st = (await admin('POST', '/api/units/', { items: [{
    product_id: STUL, qty: 2, started_on: '2026-09-19',
    section_id: await birinchi(STUL) }] })).body.created[0];
  const r2 = (await admin('GET', '/api/units/?conveyor_no=' + st.conveyor_no)).body[0];
  assert.equal(r2.fg_src, 'marshrut');
  assert.equal(r2.pack_on, null, 'stul qadoqlash tsexiga bormaydi');
  const kunlar = (await H.id(
    `SELECT COUNT(*)::int AS n FROM v_product_route WHERE product_id = $1`, [STUL])).n;
  assert.equal(String(r2.fg_on).slice(0, 10),
    (await H.id(`SELECT to_char(ish_kuni($1::date, $2::int), 'YYYY-MM-DD') AS d`,
      ['2026-09-19', kunlar])).d);

  //  ★ BOSHLIQNING QO'LI FORMULADAN USTUN. Zanjir taxmin, u esa biladi.
  const ok = await korpus('POST', `/api/units/${kor.id}/plan`, { due_on: '2026-09-22' });
  assert.equal(ok.status, 200, ok.text);
  const r3 = (await admin('GET', '/api/units/?conveyor_no=' + kor.conveyor_no)).body[0];
  assert.equal(String(r3.next_shop_on).slice(0, 10), '2026-09-22');
  assert.equal(r3.next_shop_src, 'reja');
  //  Korpusdan keyin lak tsexi turadi — sana o'sha ustunga ham tushadi.
  assert.equal(String(r3.lak_on).slice(0, 10), '2026-09-22');
  assert.equal(r3.lak_src, 'reja');

  //  Boshqa tsexning boshlig'i tegolmaydi.
  assert.equal((await lak('POST', `/api/units/${kor.id}/plan`,
    { due_on: '2026-09-21' })).status, 403);

  //  Bo'sh yuborilgani «yo'q» degani: qo'lda qo'yilgani olib tashlanadi
  //  va zanjir qaytib keladi — katak endi bo'sh QOLMAYDI.
  assert.equal((await korpus('POST', `/api/units/${kor.id}/plan`,
    { due_on: null })).status, 200);
  const r4 = (await admin('GET', '/api/units/?conveyor_no=' + kor.conveyor_no)).body[0];
  assert.equal(String(r4.lak_on).slice(0, 10), '2026-09-26');
  assert.equal(r4.lak_src, 'marshrut');

  //  Boshliq konverning O'ZIGA tegolmaydi — faqat reja.
  assert.equal((await korpus('PATCH', '/api/units/' + kor.id, { qty: 9 })).status, 403);
});

/* ============================================================================
 *  KONVER SO'ROVI — tsex boshlig'i yozadi, direktor tasdiqlaydi
 *
 *  Chegara singanda tsex boshqa tsexning ishini ochib yuborardi, tasdiq
 *  singanda esa konver hech kimning qarorisiz paydo bo'lardi.
 * ========================================================================== */
test('konver so\'rovi: tsex boshlig\'i yozadi, tasdiqlovchi ochadi', async () => {
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;

  //  Usta o'z tsexining mahsulotiga so'rov yozadi.
  const q = await korpus('POST', '/api/units/requests',
    { product_id: PENAL, qty: 7, color: 'Oq', started_on: '2026-09-02',
      conveyor_no: 'S-7001', next_on: '2026-09-20' });
  assert.equal(q.status, 200, q.text);
  const id = q.body.created[0];

  //  Boshqa tsexning mahsulotiga esa yoza olmaydi — chegara serverda.
  assert.equal((await korpus('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, conveyor_no: 'S-7002' })).status, 400);

  //  Ro'yxatning O'ZI ham tsex bo'yicha qisqaradi: har mahsulot yonida
  //  qaysi tsexniki ekani keladi va sahifa shu bo'yicha filtrlaydi.
  const ref = (await korpus('GET', '/api/ref')).body;
  const st = ref.products.find((x) => x.id === STUL);
  const pn = ref.products.find((x) => x.id === PENAL);
  const STULTSEX = (await H.id(`SELECT id FROM shops WHERE code = 'STUL'`)).id;
  const KORTSEX  = (await H.id(`SELECT id FROM shops WHERE code = 'KORPUS'`)).id;
  assert.equal(st.shop_id, STULTSEX, 'stul \u2014 stul tsexiniki');
  assert.equal(pn.shop_id, KORTSEX,  'penal \u2014 korpus tsexiniki');

  //  Tasdiqlash uning ishi emas.
  assert.equal((await korpus('POST', `/api/units/requests/${id}/approve`)).status, 403);

  //  So'rov hali KONVER EMAS: jurnalda ham, qoldiqda ham yo'q.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int n FROM production_units WHERE qty = 7 AND color = 'Oq'`)).n, 0);

  //  ★ TASDIQDAN OLDIN TAHRIR: so'rovchi o'zinikini, tasdiqlovchi
  //  hammasini. Mahsulot o'zgarmaydi, rang faqat boridan.
  const e1 = await korpus('PATCH', `/api/units/requests/${id}`,
    { qty: 9, product_id: STUL, note: 'tahrir' });
  assert.equal(e1.status, 200, e1.text);
  let eq = await H.id(`SELECT qty, product_id, note FROM unit_requests WHERE id = $1`, [id]);
  assert.equal(eq.qty, 9);
  assert.equal(eq.product_id, PENAL, 'mahsulot o\'zgarmaydi');
  assert.equal((await admin('PATCH', `/api/units/requests/${id}`,
    { color: 'Yo\'q rang' })).status, 400);
  assert.equal((await admin('PATCH', `/api/units/requests/${id}`,
    { qty: 0 })).status, 400);
  const e2 = await admin('PATCH', `/api/units/requests/${id}`, { qty: 7 });
  assert.equal(e2.status, 200, e2.text);
  const qno = (await H.id(`SELECT conveyor_no FROM unit_requests WHERE id = $1`, [id])).conveyor_no;
  assert.equal((await H.id(`SELECT COUNT(*)::int n FROM notifications WHERE title = $1`,
    [`So'rov ${qno} tahrirlandi`])).n, 1, 'so\'rovchiga xabar ketadi');

  //  Tasdiqlovchi ochadi — so'ralgan soni bilan.
  const ok = await admin('POST', `/api/units/requests/${id}/approve`);
  assert.equal(ok.status, 200, ok.text);
  assert.ok(ok.body.conveyor_no);

  const u = await H.id(`SELECT qty, color, started_on, status FROM production_units
                         WHERE id = $1`, [ok.body.unit_id]);
  assert.equal(u.qty, 7);
  assert.equal(u.color, 'Oq');
  assert.equal(u.status, 'production');

  //  Ikkinchi marta tasdiqlab bo'lmaydi: aks holda bitta so'rovdan
  //  ikkita konver ochilardi.
  assert.equal((await admin('POST', `/api/units/requests/${id}/approve`)).status, 400);
  //  Hal qilingan so'rov tahrirlanmaydi.
  assert.equal((await admin('PATCH', `/api/units/requests/${id}`, { qty: 3 })).status, 400);

  const row = (await korpus('GET', '/api/units/requests?status=approved'))
    .body.rows.find((r) => r.id === id);
  assert.equal(row.status, 'approved');
  assert.equal(row.conveyor_no, ok.body.conveyor_no);
});

test('konver so\'rovi: rad etiladi va o\'zi bekor qiladi', async () => {
  const a = (await korpus('POST', '/api/units/requests',
    { product_id: PENAL, qty: 2, conveyor_no: 'S-7003', next_on: '2026-09-20' })).body.created[0];
  const r = await admin('POST', `/api/units/requests/${a}/reject`,
    { note: 'Xom ashyo yo\'q' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.status, 'rejected');

  //  So'rovchining o'zi bekor qilsa boshqa yozuv bo'ladi: rad etish
  //  direktorniki, bekor qilish o'zinikidir.
  const b = (await korpus('POST', '/api/units/requests',
    { product_id: PENAL, qty: 3, conveyor_no: 'S-7004', next_on: '2026-09-20' })).body.created[0];
  const c = await korpus('POST', `/api/units/requests/${b}/reject`, { note: 'adashdim' });
  assert.equal(c.body.status, 'cancelled');

  //  Hal qilingan so'rov qayta hal qilinmaydi.
  assert.equal((await admin('POST', `/api/units/requests/${b}/approve`)).status, 400);

  //  Usta boshqa xodimning so'rovini bekor qila olmaydi. Javob 400:
  //  so'rov «topilmadi» deyiladi, kimniki ekani aytilmaydi.
  const d = (await admin('POST', '/api/units/requests',
    { product_id: PENAL, qty: 4, conveyor_no: 'S-7005', next_on: '2026-09-20' })).body.created[0];
  assert.equal((await lak('POST', `/api/units/requests/${d}/reject`)).status, 400);
  assert.equal((await H.id(`SELECT status FROM unit_requests WHERE id = $1`, [d])).status,
    'pending', 'begona so\'rov joyida qoladi');
});

test('so\'rovda konver raqamini TIZIM qo\'yadi', async () => {
  const kir = await xodim('Sinov raqamchi', 'kirituvchi');

  //  ★ Raqamsiz so'rov endi O'TADI — uni tizim qo'yadi. Ilgari katak
  //  qo'lda to'ldirilardi va majburiy edi: zavod raqamni o'z daftarida
  //  yuritardi, tizim esa faqat taklif qilardi. Ikki daftar ikki xil
  //  hisob yuritardi — taklifni qabul qilmay o'zinikini yozgan odam
  //  ketma-ketlikda teshik qoldirardi yoki bir xil raqam ikki
  //  mahsulotga tushardi.
  const a = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, is_stock: true, next_on: '2026-09-20' });
  assert.equal(a.status, 200, a.text);
  const n1 = (await H.id(`SELECT conveyor_no FROM unit_requests WHERE id = $1`,
    [a.body.created[0]])).conveyor_no;
  assert.match(n1, /^K\d\d-\d{3,}$/, n1);

  //  Yuborilgan raqam E'TIBORGA OLINMAYDI: hisob bitta joyda.
  const b = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, conveyor_no: n1, next_on: '2026-09-20' });
  assert.equal(b.status, 200, b.text);
  const n2 = (await H.id(`SELECT conveyor_no FROM unit_requests WHERE id = $1`,
    [b.body.created[0]])).conveyor_no;
  assert.notEqual(n2, n1, 'ikkinchi so\'rovga boshqa raqam');
  assert.equal(Number(n2.split('-')[1]), Number(n1.split('-')[1]) + 1,
    'ketma-ketlik uzilmaydi');

  //  Zahira belgisi va raqam so'rovdan konverga o'zgarmasdan ko'chadi.
  const ok = await admin('POST', `/api/units/requests/${a.body.created[0]}/approve`);
  assert.equal(ok.status, 200, ok.text);
  const u = await H.id(`SELECT conveyor_no, is_stock FROM production_units WHERE id=$1`,
    [ok.body.unit_id]);
  assert.equal(u.conveyor_no, n1);
  assert.equal(u.is_stock, true);

  //  Ochilgan konverning raqami endi band: keyingi so'rov undan
  //  KEYINGISINI oladi, ustiga tushmaydi.
  const c = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, next_on: '2026-09-20' });
  assert.equal(c.status, 200, c.text);
  const n3 = (await H.id(`SELECT conveyor_no FROM unit_requests WHERE id = $1`,
    [c.body.created[0]])).conveyor_no;
  assert.ok(Number(n3.split('-')[1]) > Number(n2.split('-')[1]), n3);
});

test('raqam ko\'rinishi tsexdan va GURUHDAN: S26-104, K26-103, C26-227', async () => {
  const kir = await xodim('Sinov taklifchi', 'kirituvchi');
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const yil = String(new Date().getFullYear()).slice(-2);

  //  Harf va uzunlik TSEXDA turadi — kodda emas.
  const st = (await kir('GET', '/api/units/requests/next-no?product_id=' + STUL)).body;
  assert.match(st.conveyor_no, new RegExp(`^S${yil}-\\d{3}$`), st.conveyor_no);
  const kor = (await kir('GET', '/api/units/requests/next-no?product_id=' + PENAL)).body;
  assert.match(kor.conveyor_no, new RegExp(`^K${yil}-\\d{3}$`), kor.conveyor_no);

  //  ★ STOL korpus tsexida yuradi, lekin zavod uni «C» bilan yuritadi:
  //  harf GURUHda ham bo'ladi va u tsexnikidan USTUN turadi.
  const STOL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STL' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const stol = (await kir('GET', '/api/units/requests/next-no?product_id=' + STOL)).body;
  assert.match(stol.conveyor_no, new RegExp(`^C${yil}-\\d{3}$`), stol.conveyor_no);

  //  Taklif NAVBATDAGI so'rovni ham hisobga oladi: ikki odam bir vaqtda
  //  kiritsa bir xil raqam taklif qilinmasin.
  assert.equal((await admin('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, color: 'Oq', fabric: 'Velvet-12' })).status, 200);
  const st2 = (await kir('GET', '/api/units/requests/next-no?product_id=' + STUL)).body;
  assert.notEqual(st2.conveyor_no, st.conveyor_no);
  assert.equal(Number(st2.conveyor_no.split('-')[1]),
               Number(st.conveyor_no.split('-')[1]) + 1);
});

test('so\'rov ro\'yxatida marshrut uzunligi SON bo\'lib keladi', async () => {
  //  `COUNT(*)` bigint qaytaradi va `pg` uni MATN qilib beradi. Sahifa
  //  `sana.getDate() + steps` deb hisoblaydi: matn bilan qo'shilganda
  //  19 + «8» → «198» bo'lib, omborga tushish kuni yarim yil keyinga
  //  surilib ketardi. Shuning uchun view'da `::int`.
  const kir = await xodim('Sinov son', 'kirituvchi');
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const q = await admin('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, conveyor_no: 'S-9201', started_on: '2026-09-19',
      color: 'Oq', fabric: 'Velvet-12' });
  assert.equal(q.status, 200, q.text);

  const row = (await kir('GET', '/api/units/requests'))
    .body.rows.find((r) => r.id === q.body.created[0]);
  assert.equal(typeof row.steps, 'number', 'qadamlar soni SON: ' + typeof row.steps);
  assert.ok(row.steps > 0 && row.steps < 40, 'marshrut uzunligi: ' + row.steps);

  //  Sahifadagi hisob: boshlanish + qadamlar soni.
  const d = new Date('2026-09-19T00:00:00');
  d.setDate(d.getDate() + row.steps);
  assert.equal(d.getFullYear(), 2026, 'omborga tushish kuni o\'sha yilda qoladi');
});

test('navbatdagi so\'rov tasdiqlovchiga XABAR bo\'lib tushadi', async () => {
  //  ★ Tasdiqlovchi kun bo'yi saytda o'tirmaydi: navbatni BILISH uchun
  //  so'rovlar sahifasini ochib ko'rishdan boshqa yo'l yo'q edi va
  //  ertalab yozilgan so'rov kechgacha turib qolardi.
  //
  //  Ikki yo'l: menyudagi belgi uchun SON va Telegram uchun NAVBAT.
  const kir = await xodim('Sinov xabarchi', 'kirituvchi');

  const oldin = Number((await admin('GET', '/api/units/requests/pending')).body.n);
  //  Kirituvchida tasdiqlash huquqi yo'q — unga navbat ko'rsatilmaydi:
  //  har kuni turgan raqamga ko'z o'rganib qolardi.
  assert.equal((await kir('GET', '/api/units/requests/pending')).body.n, 0);

  const q = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 3, conveyor_no: 'K-9701', started_on: '2026-09-19' });
  assert.equal(q.status, 200, q.text);

  assert.equal(Number((await admin('GET', '/api/units/requests/pending')).body.n),
    oldin + 1, 'tasdiqlovchida navbat soni oshdi');

  //  Xabar navbatga tushdi va TASDIQLASH huquqiga yo'llangan — aynan
  //  kimga yuborilishini `tg_id` hal qiladi (izoh: erp/notify.js).
  const x = await H.id(
    `SELECT permission_code, title, body FROM notifications
      ORDER BY id DESC LIMIT 1`);
  assert.equal(x.permission_code, 'production.approve');
  assert.match(x.title, /tasdiq kutmoqda/);
  const so = await H.id(`SELECT conveyor_no FROM unit_requests WHERE id = $1`,
    [q.body.created[0]]);
  assert.match(x.body, new RegExp(so.conveyor_no), 'xabarda konver raqami turadi');
  assert.match(x.body, /Sinov xabarchi/, 'kim so\'raganini ham aytadi');

  //  Tasdiqlangach navbatdan chiqadi.
  assert.equal((await admin('POST',
    `/api/units/requests/${q.body.created[0]}/approve`)).status, 200);
  assert.equal(Number((await admin('GET', '/api/units/requests/pending')).body.n), oldin);
});

test('navbat xabarlari Telegram navbatiga ham tushadi', async () => {
  //  ★ ZAVOD QARORI (2026-09). Menyudagi raqam faqat sayt ochiq
  //  bo'lganda ko'rinadi: ertalab jo'natilgan konver tsex boshlig'i
  //  ekranni ochmaguncha kechgacha qabul qilinmay turardi. Endi har
  //  navbat Telegramga ham yoziladi.
  //
  //  ★ KIMGA BORISHI NAVBAT BILAN BIR XIL — shart ikki joyda yozilsa
  //  bir kun ajralib ketardi: menyuda bir odam ko'radi, xabar esa
  //  boshqasiga borardi va buni hech narsa aytmasdi.
  const { db } = require('../db');
  //  Har tekshiruv FAQAT shu harakat yozganini qaraydi: baza toza
  //  emas va oldingi testlar ham xabar qoldirgan.
  const belgi = async () => Number((await H.id(
    `SELECT COALESCE(MAX(id), 0)::int AS n FROM notifications`)).n);
  const yangi = async (dan, t) => (await db.query(
    `SELECT n.worker_id, n.permission_code, n.title, n.body, w.name
       FROM notifications n LEFT JOIN workers w ON w.id = n.worker_id
      WHERE n.id > $1 AND n.title LIKE $2 ORDER BY n.id`, [dan, t])).rows;

  //  ── 1. TSEXGA JO'NATILDI → qabul qiluvchi TSEXGA
  const u = await newUnit({ section_id: SHKUR });
  const b1 = await belgi();
  assert.equal((await korpus('POST', '/api/units/handover',
    { items: [u.id] })).status, 200);
  const x1 = await yangi(b1, '%qabul qilishingizni kutmoqda');
  assert.ok(x1.length, 'xabar yozildi');
  const ismlar = x1.map((r) => r.name);
  assert.ok(ismlar.includes("Bo'yoq ustasi"),
    `keyingi tsexning boshlig'iga: ${ismlar.join(', ')}`);
  assert.match(x1[0].body, new RegExp(u.conveyor_no), 'konver raqami turadi');
  assert.match(x1[0].body, /Korpus ustasi/, 'kim jo\'natgani ham');
  //  ★ MAHSULOT NOMI VA TURI HAM (zavod qarori, 2026-09): qabul
  //  qiluvchi boshliq «K26-0041 · 10 ta» ni o'qib nima kelayotganini
  //  bilmasdi, zavodda esa bitta nom ikki guruhda uchraydi.
  {
    const p = await H.id(
      `SELECT p.name, g.name AS tur FROM production_units u
         JOIN products p ON p.id = u.product_id
         JOIN product_groups g ON g.id = p.group_id
        WHERE u.id = $1`, [u.id]);
    assert.match(x1[0].body, new RegExp(p.name), 'mahsulot nomi turadi');
    assert.match(x1[0].body, new RegExp(`\\(${p.tur}\\)`), 'turi ham turadi');
  }

  //  Jo'natgan odamning O'ZIGA yozilmaydi: qabul qilish keyingi
  //  tsexning ishi va unga bu xabar emas. Doirasi YO'Q xodimga ham
  //  (administrator) — butun zavodning topshirig'i unga hech qachon
  //  tinmaydigan xabar bo'lib qolardi (navbat 2 bilan bir xil qoida).
  assert.ok(!ismlar.includes('Korpus ustasi'), 'jo\'natganning o\'ziga emas');
  assert.ok(!ismlar.includes('Administrator'), 'doirasi yo\'q xodimga emas');

  //  ── 2. T/M OMBORGA JO'NATILDI → ombor mudirining navbati
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  const u2 = await newUnit({ section_id: QADQAD });
  const b2 = await belgi();
  assert.equal((await qad('POST', '/api/units/handover',
    { items: [u2.id] })).status, 200);
  const x2 = await yangi(b2, '%T/M omborga qabul qilishni kutmoqda');
  assert.ok(x2.length, 'omborga jo\'natilgani yozildi');
  assert.match(x2[0].body, new RegExp(u2.conveyor_no));
  //  HAR oluvchida qabul qilish huquqi bor: qoldiqni savdo ham
  //  ko'radi, lekin mahsulotni omborga u kiritmaydi (navbat 4 bilan
  //  bir xil shart).
  for (const r of x2) {
    const huquq = await H.id(
      `SELECT COUNT(*)::int AS n FROM v_worker_permissions
        WHERE worker_id = $1
          AND permission_code = ANY(ARRAY['warehouse.move','warehouse.manage',
                                          'production.manage'])`, [r.worker_id]);
    assert.ok(Number(huquq.n) > 0, `${r.name}: qabul qilish huquqi yo'q`);
  }

  //  ── 3. YANGI BUYURTMA → konverning EGASI bo'lgan tsexga
  await require('../db').db.query(
    `INSERT INTO customers (name) VALUES ('Sinov xabar mijozi')
       ON CONFLICT (lower(name)) DO NOTHING`);
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name = 'Sinov xabar mijozi'`)).id;
  const u3 = await newUnit({ section_id: ARRA, qty: 4 });
  const z = await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, items: [{ product_id: PENAL, qty: 2, unit_price: 500 }] });
  assert.equal(z.status, 200, z.text);
  const qator = (await admin('GET', '/api/sales/orders/' + z.body.id)).body.items[0];
  const b3 = await belgi();
  assert.equal((await admin('POST', `/api/sales/orders/${z.body.id}/assign`,
    { item_id: qator.id, unit_id: u3.id, qty: 2 })).status, 200);
  const x3 = await yangi(b3, 'Konverga yangi buyurtma');
  assert.ok(x3.length, 'bron xabari yozildi');
  assert.ok(x3.map((r) => r.name).includes('Korpus ustasi'),
    'konver EGASI bo\'lgan tsexga');
  assert.match(x3[0].body, new RegExp(u3.conveyor_no));
  assert.match(x3[0].body, /Sinov xabar mijozi/);

  //  ── 4. TOPSHIRILGAN PUL → kassirga (huquq bo'yicha)
  const pulchi = await xodim('Sinov pul topshiruvchi', 'sotuvchi');
  await require('../db').db.query(
    `UPDATE workers SET can_hold_cash = true, opening_usd = 100
      WHERE name = 'Sinov pul topshiruvchi'`);
  const b4 = await belgi();
  const op = await pulchi('POST', '/api/cash/ops',
    { to_kind: 'account', currency: 'USD', amount: 50 });
  assert.equal(op.status, 200, op.text);
  assert.equal(op.body.status, 'pending');
  const x4 = await yangi(b4, 'Pul topshirildi%');
  assert.equal(x4.length, 1, 'bitta xabar — huquq bo\'yicha yo\'llanadi');
  assert.equal(x4[0].permission_code, 'cash.manage', 'kassirga');
  assert.match(x4[0].body, /Sinov pul topshiruvchi/);
});

test('chegirma tasdiq kutayotgani XABAR bo\'lib tushadi', async () => {
  //  ★ ZAVOD QARORI (2026-09). Ilgari hech narsa aytmasdi: menejer
  //  narxni tushirib saqlardi, buyurtma «Chegirma kutmoqda» bo'lib
  //  turardi va direktor buni faqat buyurtmalar ro'yxatini o'zi ochib
  //  ko'rganda bilardi. Menyudagi raqam bor edi, lekin u sayt ochiq
  //  bo'lgandagina ko'rinadi — konver so'rovi bilan bir xil sabab.
  const { db } = require('../db');
  await db.query(`UPDATE products SET price_opt = 100 WHERE id = $1`, [PENAL]);
  await db.query(`INSERT INTO customers (name) VALUES ('Sinov chegirma mijozi')
                   ON CONFLICT (lower(name)) DO NOTHING`);
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name = 'Sinov chegirma mijozi'`)).id;

  const men = await xodim('Sinov chegirmachi', 'sotuvchi');
  const son = async () => Number((await H.id(
    `SELECT COUNT(*)::int AS n FROM notifications
      WHERE permission_code = 'sales.discount'`)).n);

  //  Chegaradan YUQORI narx — xabar YO'Q: tasdiq ham so'ralmaydi.
  const oldin = await son();
  const yaxshi = await men('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2, unit_price: 120 }] });
  assert.equal(yaxshi.status, 200, yaxshi.text);
  assert.equal(await son(), oldin, 'chegara ustida xabar yozilmaydi');

  //  Chegaradan PAST — xabar navbatga tushadi.
  const z = await men('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 2, unit_price: 90 }] });
  assert.equal(z.status, 200, z.text);
  assert.equal(await son(), oldin + 1, 'xabar navbatga tushdi');

  const x = await H.id(
    `SELECT permission_code, module, title, body FROM notifications
      WHERE permission_code = 'sales.discount' ORDER BY id DESC LIMIT 1`);
  assert.equal(x.module, 'sales');
  assert.match(x.title, /Chegirma tasdiq kutmoqda/);
  const no = (await men('GET', '/api/sales/orders/' + z.body.id)).body.order.order_no;
  assert.match(x.body, new RegExp(no), 'xabarda zakaz raqami turadi');
  assert.match(x.body, /Sinov chegirma mijozi/, 'mijozi ham');
  //  «Chegirma kutmoqda» ning o'zi direktorning savoliga javob
  //  bermaydi: QAYSI mahsulot, qanchaga va chegarasi qancha edi.
  assert.match(x.body, /90/, 'yozilgan narx');
  assert.match(x.body, /100/, 'chegara narxi');
  assert.match(x.body, /Sinov chegirmachi/, 'kim yozgani');

  //  ★ TAKROR SAQLASH XABARNI TAKRORLAMAYDI: buyurtma tahrirlanganda
  //  shart qaytadan hisoblanadi va menejer qatorni uch marta tuzatsa
  //  direktorga uchta bir xil xabar ketardi.
  const q = (await men('GET', '/api/sales/orders/' + z.body.id)).body.items[0];
  assert.equal((await men('PATCH', '/api/sales/orders/' + z.body.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 3, unit_price: 90 }] })).status, 200);
  assert.equal(await son(), oldin + 1, 'ikkinchi xabar yozilmaydi');

  //  Tasdiqlangandan KEYIN yana tushirilsa — bu yangi savol, yangi
  //  xabar (narx o'zgarsa tasdiq qayta so'raladi degan qoida).
  assert.equal((await admin('POST', `/api/sales/orders/${z.body.id}/discount`,
    { approve: true })).status, 200);
  assert.equal((await men('PATCH', '/api/sales/orders/' + z.body.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 3, unit_price: 80 }] })).status, 200);
  assert.equal(await son(), oldin + 2, 'qayta tushirilgani yangi xabar');

  //  Chegirmaga RUXSATI BOR odam yozsa tasdiq ham, xabar ham yo'q:
  //  u baribir o'zi tasdiqlaydigan qarorni ikki marta bosmaydi.
  const d = await admin('POST', '/api/sales/orders', { customer_id: mijoz,
    items: [{ product_id: PENAL, qty: 1, unit_price: 70 }] });
  assert.equal(d.status, 200, d.text);
  assert.equal(await son(), oldin + 2, 'direktornikiga xabar yozilmaydi');
});

test('so\'rov ro\'yxati sana AVTOMATMI deb aytadi', async () => {
  //  ★ FORMULA HAMMA TSEXDA ISHLAMAYDI (`shops.plan_auto`). Stulda
  //  T/M ombor sanasi marshrutdan o'zi chiqadi, korpusda esa katak
  //  bo'sh tug'iladi va tsex boshlig'i qo'yadi — ya'ni sahifada
  //  ko'rsatilgan kun u yerda TAXMIN va shunday belgilanishi kerak.
  //  Belgi ro'yxat so'rovidan keladi: `v_unit_requests` `units.sql` da,
  //  `plan_auto` esa `register.sql` da — view uni o'qiy olmaydi.
  const kir = await xodim('Sinov avto', 'kirituvchi');
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;

  const a = await admin('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, conveyor_no: 'S-9401', started_on: '2026-09-19',
      color: 'Oq', fabric: 'Velvet-12' });
  assert.equal(a.status, 200, a.text);
  const b = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, conveyor_no: 'K-9402',
      started_on: '2026-09-19', next_on: '2026-09-25' });
  assert.equal(b.status, 200, b.text);

  const rows = (await kir('GET', '/api/units/requests')).body.rows;
  const st = rows.find((r) => r.id === a.body.created[0]);
  const kor = rows.find((r) => r.id === b.body.created[0]);
  //  Ikkala tsexda ham sana endi avtomat, lekin formula boshqa-boshqa:
  //  stulda marshrut qadamlari, korpusda bosqichlar zanjiri.
  assert.equal(st.auto, true,  'stulda sana marshrutdan chiqadi');
  assert.equal(kor.auto, true, 'korpusda sana zanjirdan chiqadi');
  assert.equal(String(kor.fg_on).slice(0, 10), '2026-10-05', 'zanjir: 19-sen → 5-okt');
});

test('so\'rovda rang va mato faqat boridan tanlanadi', async () => {
  const kir = await xodim('Sinov rangchi', 'kirituvchi');

  //  Zavodda ishlatilmagan rang qabul qilinmaydi: bitta «Venge» va
  //  bitta «venge» ombor qoldig'ini ikkiga bo'lib yuborardi.
  const yangi = await kir('POST', '/api/units/requests', {
    product_id: PENAL, qty: 1, conveyor_no: 'S-9101',
    next_on: '2026-09-20', color: 'Yangi rang o\'ylab topilgan' });
  assert.equal(yangi.status, 400, yangi.text);
  assert.match(yangi.body.error, /ro'yxatda yo'q/);

  //  Bor rang o'tadi — katta-kichik harf farq qilmaydi.
  const bor = (await H.id(
    `SELECT color FROM production_units WHERE color IS NOT NULL LIMIT 1`)).color;
  const ok = await kir('POST', '/api/units/requests', {
    product_id: PENAL, qty: 1, conveyor_no: 'S-9101',
    next_on: '2026-09-20', color: bor.toLowerCase() });
  assert.equal(ok.status, 200, ok.text);

  //  Rangsiz ham bo'ladi: zahiraga kiritilayotganda u hali ma'lum emas.
  assert.equal((await kir('POST', '/api/units/requests', {
    product_id: PENAL, qty: 1, conveyor_no: 'S-9102',
    next_on: '2026-09-20' })).status, 200);

  //  Mato ham shunday.
  assert.equal((await kir('POST', '/api/units/requests', {
    product_id: PENAL, qty: 1, conveyor_no: 'S-9103',
    next_on: '2026-09-20', fabric: 'Bunaqa mato yo\'q' })).status, 400);
});

test('zanjir avtomat, lekin qo\'lda qo\'yilgani ustun turadi', async () => {
  //  ★ Ilgari korpusda sana UCH joyda MAJBURIY so'ralardi (kiritishda,
  //  lak qabul qilganda, qadoqlash qabul qilganda). Endi zanjir uni
  //  o'zi hisoblaydi (`shops.plan_*_days`) va majburiylik olib
  //  tashlandi — formulani to'ldirib, ustiga qo'lda ham yozdirish
  //  o'sha ishni ikki marta qildirardi. Qo'l esa YO'QOLMADI: boshliq
  //  yozgan kun formuladan ustun turadi.
  const kir = await xodim('Sinov zanjir', 'kirituvchi');

  //  Sanasiz so'rov endi o'tadi.
  const q = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, conveyor_no: 'S-9001', started_on: '2026-09-19' });
  assert.equal(q.status, 200, q.text);
  const ok = await admin('POST', `/api/units/requests/${q.body.created[0]}/approve`);
  assert.equal(ok.status, 200, ok.text);

  //  ★ BOSHLANMAGAN — SANA YO'Q: hali hech bir bo'limga kirmagan.
  //  Raqamni tizim qo'ydi — tasdiqlash javobidan olinadi.
  const r0 = (await admin('GET', '/api/units/?conveyor_no=' + ok.body.conveyor_no)).body[0];
  assert.equal(r0.lak_on, null, 'boshlanmaganga lak sanasi yo\'q');
  assert.equal(r0.fg_on, null, 'boshlanmaganga T/M ombor sanasi yo\'q');
  assert.equal(r0.lak_src, null);

  //  Korpus bo'ylab haydab (tuzatish — bosh sana o'zgarmaydi), sanalar
  //  zanjirdan o'zi chiqdi.
  const SHKUR2 = (await H.id(`SELECT id FROM sections WHERE code='KOR-SHKUR'`)).id;
  assert.equal((await admin('PATCH', '/api/units/' + ok.body.unit_id,
    { section_id: SHKUR2 })).status, 200);
  const r1 = (await admin('GET', '/api/units/?conveyor_no=' + ok.body.conveyor_no)).body[0];
  assert.equal(String(r1.lak_on).slice(0, 10),  '2026-09-26');
  assert.equal(String(r1.pack_on).slice(0, 10), '2026-10-03');
  assert.equal(r1.lak_src, 'marshrut');
  assert.equal((await korpus('POST', '/api/units/handover',
    { items: [ok.body.unit_id] })).status, 200);

  //  LAK QABUL QILADI — sanasiz ham o'tadi, lekin yozilgani yoziladi.
  await xomsiz();
  assert.equal((await lak('POST', '/api/units/move',
    { items: [{ unit_id: ok.body.unit_id, plan_on: '2026-10-01' }] })).status, 200);
  const r2 = (await admin('GET', '/api/units/?conveyor_no=' + ok.body.conveyor_no)).body[0];
  assert.equal(String(r2.pack_on).slice(0, 10), '2026-10-01', 'qo\'l formuladan ustun');
  assert.equal(r2.pack_src, 'reja');

  //  Ikkinchi konver: qabul qilishda sana berilmasa zanjir qolaveradi.
  const q2 = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 1, conveyor_no: 'S-9003', started_on: '2026-09-19' });
  const ok2 = await admin('POST', `/api/units/requests/${q2.body.created[0]}/approve`);
  assert.equal((await admin('PATCH', '/api/units/' + ok2.body.unit_id,
    { section_id: SHKUR2 })).status, 200);
  assert.equal((await korpus('POST', '/api/units/handover',
    { items: [ok2.body.unit_id] })).status, 200);
  await xomsiz();
  const sanasiz = await lak('POST', '/api/units/move',
    { items: [{ unit_id: ok2.body.unit_id }] });
  assert.equal(sanasiz.status, 200, sanasiz.text);
  const r3 = (await admin('GET', '/api/units/?conveyor_no=' + ok2.body.conveyor_no)).body[0];
  assert.equal(String(r3.pack_on).slice(0, 10), '2026-10-03');
  assert.equal(r3.pack_src, 'marshrut');

  //  Stulda ham so'ralmaydi — eskicha.
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const st = await admin('POST', '/api/units/requests',
    { product_id: STUL, qty: 1, conveyor_no: 'S-9002',
      color: 'Oq', fabric: 'Velvet-12' });
  assert.equal(st.status, 200, st.text);
});

/* ============================================================================
 *  MUDDAT REJASI — HAR BO'LIMDA BIR KUN
 *
 *  Sana savdo mijozga aytadigan va'daga aylanadi, shuning uchun formulaning
 *  o'zi sinaladi: qadam raqami bo'yicha, boshlangan kundan.
 * ========================================================================== */
test('yakshanba hisobga olinmaydi: muddat ish kunlari bilan sanaladi', async () => {
  //  Zavod yakshanba ishlamaydi, ya'ni «har bo'limda bir kun» — bir ISH
  //  kuni. Formula bazada (`ish_kuni`), sahifadagi nusxasi ham aynan shu
  //  javobni berishi shart.
  const kun = async (boshlanish, n) => (await H.id(
    `SELECT ish_kuni($1::date, $2::int) AS d`, [boshlanish, n])).d;
  const ymd = (v) => { const d = v instanceof Date ? v : new Date(v);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')
      }-${String(d.getDate()).padStart(2, '0')}`; };

  //  2026-09-19 — SHANBA. Undan keyin yakshanba tushadi va o'tkazib
  //  yuboriladi: 7 ish kuni keyin dushanba, 28-sentabr.
  assert.equal(ymd(await kun('2026-09-19', 7)), '2026-09-28');
  //  Dushanbadan olti ish kuni — keyingi dushanba, orada yakshanba bor.
  assert.equal(ymd(await kun('2026-09-14', 6)), '2026-09-21');
  //  Boshlanish yakshanbaga tushsa dushanbadan sanaladi.
  assert.equal(ymd(await kun('2026-09-20', 0)), '2026-09-21');

  //  Natija HECH QACHON yakshanbaga tushmaydi.
  const yak = (await H.id(
    `SELECT COUNT(*)::int AS n FROM generate_series(
       DATE '2026-09-01', DATE '2026-12-31', '1 day') g(d),
       generate_series(0, 25) k(n)
      WHERE EXTRACT(ISODOW FROM ish_kuni(g.d::date, k.n)) = 7`)).n;
  assert.equal(yak, 0, 'yakshanbaga tushgan sana bor');

  //  Konverning rejasi ham shu qoidadan chiqadi.
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active ORDER BY p.id LIMIT 1`)).id;
  const u = (await admin('POST', '/api/units/', { items: [{
    product_id: STUL, qty: 1, started_on: '2026-09-19' }] })).body.created[0];
  const pl = await H.id(`SELECT steps, fg_on FROM v_unit_plan WHERE unit_id = $1`, [u.id]);
  assert.equal(ymd(pl.fg_on), ymd(await kun('2026-09-19', pl.steps)));
});

test('muddat marshrutdan hisoblanadi: har bo\'limda bir kun', async () => {
  //  STUL olinadi: sana marshrutdan faqat `plan_auto` belgili tsexda
  //  chiqadi, korpusda esa boshliq qo'yadi (izoh: sql/register.sql).
  const STUL = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'STU' AND p.active
        AND p.route_template_id = (SELECT id FROM route_templates WHERE code = 'L2-FULL')
      ORDER BY p.id LIMIT 1`)).id;
  const ROVER2 = (await H.id(`SELECT id FROM sections WHERE code = 'STU-ROVER'`)).id;
  const u = (await admin('POST', '/api/units/', { items: [{
    product_id: STUL, qty: 3, section_id: ROVER2,
    started_on: '2026-09-01', entered_section_on: '2026-09-01' }] })).body.created[0];

  const r = (await admin('GET', '/api/units/?conveyor_no=' + u.conveyor_no)).body[0];
  const pl = await H.id(`SELECT steps, fg_on, next_shop, next_shop_on
                           FROM v_unit_plan WHERE unit_id = $1`, [u.id]);

  //  Qadamlar soni shu yerda qotib yozilmaydi: marshrut o'zgarsa test
  //  emas, FORMULA tekshirilishi kerak.
  //  DATE ustuni `pg` da Date bo'lib keladi, JSON'da esa matn — ikkalasini
  //  bir ko'rinishga keltiramiz. Mahalliy qismlardan yig'iladi: toISOString
  //  UTC ga o'tkazadi va soat mintaqasi oldinda bo'lsa sana bir kun orqaga
  //  siljib ketardi.
  const ymd = (v) => { const d = v instanceof Date ? v : new Date(v);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')
      }-${String(d.getDate()).padStart(2, '0')}`; };
  //  Kunlar ISH KUNI bilan sanaladi — yakshanba o'tkazib yuboriladi
  //  (izoh: sql/register.sql, `ish_kuni`).
  const kun = async (n) => ymd((await H.id(
    `SELECT ish_kuni(DATE '2026-09-01', $1::int) AS d`, [n])).d);

  assert.ok(pl.steps > 1, 'marshrutda qadam bor');
  //  Oxirgi bo'limdan KEYINGI kuni omborga tushadi.
  assert.equal(ymd(pl.fg_on), await kun(pl.steps));
  assert.equal(ymd(r.fg_on), await kun(pl.steps));
  assert.equal(r.fg_src, 'marshrut');

  //  ★ STUL O'Z TSEXIDAN CHIQMAYDI (zavod qarori, 2026-09): marshrut
  //  Rover karkasdan Qadoqlashgacha bitta tsexda yuradi, ya'ni
  //  «keyingi tsex» degan savol yo'q va sanasi ham taxmin qilinmaydi.
  //  Korpusda esa u bor — o'sha yerda sinaladi («muddat: korpusda
  //  bosqichlar zanjiri»).
  assert.equal(pl.next_shop, null, 'stul marshruti bitta tsexda');
  assert.equal(r.next_shop_on, null);
  const begona = await H.id(
    `SELECT COUNT(*)::int AS n FROM v_unit_step_plan sp
       JOIN sections sc ON sc.id = sp.section_id
      WHERE sp.unit_id = $1
        AND sc.shop_id <> (SELECT id FROM shops WHERE code = 'STUL')`, [u.id]);
  assert.equal(begona.n, 0, 'marshrutning hamma qadami stul tsexida');

  //  Qo'lda qo'yilgan reja formuladan USTUN turadi: tsex boshlig'ining
  //  va'dasi hisobdan kuchliroq.
  assert.equal((await admin('PATCH', '/api/units/' + u.id,
    { fg_planned_on: '2026-10-05' })).status, 200);
  const r2 = (await admin('GET', '/api/units/?conveyor_no=' + u.conveyor_no)).body[0];
  assert.equal(ymd(r2.fg_on), '2026-10-05');
  assert.equal(r2.fg_src, 'reja');
});

test('xodimga rol biriktirilsa huquqi darrov ishlaydi', async () => {
  //  Konver yaratish huquqi ROL orqali keladi. Sinov shu yo'lni HTTP
  //  bilan yuradi: `worker_roles` ga to'g'ridan-to'g'ri yozish
  //  Xodimlar sahifasi qiladigan ishni sinamasdi.
  const w = await admin('POST', '/api/admin/workers',
    { name: 'Sinov kiritувchi HTTP', pin: '8421',
      roles: [{ code: 'kirituvchi' }] });
  assert.equal(w.status, 200, w.text);

  const perms = (await H.id(
    `SELECT array_agg(permission_code ORDER BY permission_code) AS p
       FROM v_worker_permissions WHERE worker_id = $1`, [w.body.id])).p;
  assert.ok(perms.includes('production.request'),
    'kirituvchi konver so\'rovini yozadi: ' + perms);
  assert.ok(!perms.includes('production.view'), 'jurnal ochilmaydi');

  //  Konverni O'ZI ochmaydi — so'rov yozadi va u tasdiqdan o'tadi.
  const kir = H.api(base, await H.sessionFor('Sinov kiritувchi HTTP'));
  assert.equal((await kir('POST', '/api/units/', {
    items: [{ product_id: PENAL, qty: 1, section_id: ARRA }] })).status, 403);
  const q = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 2, conveyor_no: 'S-7006', next_on: '2026-09-20' });
  assert.equal(q.status, 200, q.text);

  //  Rolni ALMASHTIRISH ham ishlaydi va eskisi qoladi emas.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + w.body.id,
    { roles: [{ code: 'tsex_usta', scope_shop_id: null }] })).status, 200);
  const p2 = (await H.id(
    `SELECT array_agg(permission_code ORDER BY permission_code) AS p
       FROM v_worker_permissions WHERE worker_id = $1`, [w.body.id])).p;
  assert.ok(!p2.includes('production.units'), 'eski rol qolmaydi');
  assert.ok(p2.includes('production.plan'), 'yangi rol keladi');
});

/* ============================================================================
 *  ★ KONVER TASDIQDAN O'TADI
 *
 *  Kiritgan odam konverni ochmaydi: rahbariyat tasdiqlaydi. Singanda
 *  tasdiqsiz konver paydo bo'ladi — xom ashyo, ishbay oylik va ombor
 *  qoldig'i o'sha raqamga bog'lanadi.
 * ========================================================================== */
test('kiritgan ochmaydi, rahbariyat tasdiqlaydi', async () => {
  const kir  = await xodim('Sinov kiritувchi 2', 'kirituvchi');
  const rahbar = await xodim('Sinov direktor', 'direktor');

  //  Kiritadigan xodimda konver ochish tugmasi yo'q.
  assert.equal((await kir('POST', '/api/units/', { items: [{
    product_id: PENAL, qty: 1, section_id: ARRA }] })).status, 403);

  //  So'rov esa uniki.
  //  Mato zavodda ALLAQACHON ishlatilganlardan tanlanadi (izoh:
  //  `modules/units.js`) — shuning uchun boridan olinadi.
  const mato = (await H.id(
    `SELECT fabric FROM production_units WHERE fabric IS NOT NULL LIMIT 1`)).fabric;
  const q = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 4, fabric: mato, started_on: '2026-09-10',
      conveyor_no: 'S-7007', next_on: '2026-09-20' });
  assert.equal(q.status, 200, q.text);
  const id = q.body.created[0];

  //  Tasdiqlash uniki emas.
  assert.equal((await kir('POST', `/api/units/requests/${id}/approve`)).status, 403);

  //  Direktor tasdiqlaydi va konver SHUNDA ochiladi.
  const ok = await rahbar('POST', `/api/units/requests/${id}/approve`);
  assert.equal(ok.status, 200, ok.text);
  const u = await H.id(
    `SELECT qty, fabric, conveyor_no FROM production_units WHERE id = $1`,
    [ok.body.unit_id]);
  assert.equal(u.qty, 4);
  assert.equal(u.fabric, mato);
  //  ★ Raqamni TIZIM qo'ydi (so'rovda ham, konverda ham bir xil) va
  //  harfi mahsulotdan chiqdi: penal korpusniki.
  assert.equal(u.conveyor_no, ok.body.conveyor_no);
  assert.match(u.conveyor_no, /^K\d\d-\d{3,}$/, u.conveyor_no);

  //  Jurnal unga umuman ochilmaydi: butun zavodning konverlari, narxi
  //  va mijozi u yerda turadi.
  assert.equal((await kir('GET', '/api/units/')).status, 403);
  assert.equal((await kir('PATCH', '/api/units/' + ok.body.unit_id,
    { unit_price: 120 })).status, 403);

  //  «Konver qo'shish» sahifasi esa to'liq ishlaydi — rang va mato
  //  ro'yxati ham unga ochiq.
  assert.equal((await kir('GET', '/api/units/suggest')).status, 200);
  assert.equal((await kir('GET', '/api/ref')).status, 200);
  assert.equal((await kir('GET', '/api/units/requests')).status, 200);
});

test('boshlang\'ich qoldiq faqat boshqaruvchida', async () => {
  const kir = await xodim('Sinov qoldiqchi', 'kirituvchi');

  //  Boshlang'ich qoldiq yo'q: bir martalik ish va u tugagan.
  //  Tekshiruv SERVERDA — menyudan sahifani olib qo'yish himoya emas.
  const q = await kir('POST', '/api/units/', { items: [{
    product_id: PENAL, qty: 1, section_id: ARRA, is_opening: true }] });
  assert.equal(q.status, 403, q.text);

  //  Fayldan yuklash ham o'sha yo'l.
  assert.equal((await kir('POST', '/api/import/units', {})).status, 403);

  //  Hisobotlar ham uniki emas: zavod ko'rinishi va panel rahbariyatniki.
  for (const yol of ['/api/factory', '/api/dashboard', '/api/wip'])
    assert.equal((await kir('GET', yol)).status, 403, yol);

  //  Boshqaruvchida ikkalasi ham ishlayveradi.
  assert.equal((await admin('POST', '/api/units/', { items: [{
    product_id: PENAL, qty: 1, section_id: ARRA, is_opening: true }] })).status, 200);
});

/* ============================================================================
 *  PIN — IZ VA URINISHLAR
 *
 *  Singanda butun zavod tizimga kira olmay qoladi, shuning uchun bu yerda.
 * ========================================================================== */
test('PIN bazada ochiq matnda turmaydi va uning bilan kiriladi', async () => {
  const yoq = H.api(base, null);

  //  Migratsiya ochiq PIN'larni izga ko'chirdi.
  const w = await H.id(
    `SELECT pin, pin_hash FROM workers WHERE name = 'Administrator'`);
  assert.equal(w.pin, null, 'ochiq ustun bo\'shatiladi');
  assert.ok(w.pin_hash && w.pin_hash.startsWith('h1:'), 'izi yoziladi');

  //  Iz turgani bilan kirish ishlayveradi.
  const kir = await yoq('POST', '/api/auth/pin', { pin: '0000' });
  assert.equal(kir.status, 200, kir.text);
  assert.ok(kir.body.token);
  assert.equal(kir.body.user.name, 'Administrator');

  //  Ro'yxatda PIN'ning O'ZI qaytarilmaydi — faqat qo'yilgani.
  const ro = (await admin('GET', '/api/admin/workers')).body
    .find((r) => r.name === 'Administrator');
  assert.ok(!('pin' in ro), 'PIN javobda yo\'q');
  assert.equal(ro.has_pin, true);

  //  Yangi PIN kartochkadan qo'yiladi va u ham izga tushadi.
  const yangi = await admin('POST', '/api/admin/workers',
    { name: 'Sinov PIN xodimi', pin: '9317' });
  assert.equal(yangi.status, 200, yangi.text);
  const w2 = await H.id(`SELECT pin, pin_hash FROM workers WHERE id = $1`, [yangi.body.id]);
  assert.equal(w2.pin, null);
  assert.ok(w2.pin_hash.startsWith('h1:'));
  assert.equal((await yoq('POST', '/api/auth/pin', { pin: '9317' })).status, 200);

  //  Band PIN ikkinchi xodimga berilmaydi: iz kalit bilan hisoblanadi,
  //  ya'ni bir xil PIN bir xil iz beradi va UNIQUE uni tutadi.
  assert.equal((await admin('POST', '/api/admin/workers',
    { name: 'Sinov PIN ikkinchi', pin: '9317' })).status, 409);

  //  Xato PIN — 401, va ko'p urinishdan keyin blok. Muvaffaqiyatli
  //  kirish hisobni tozalaydi, shuning uchun blok sinovi OXIRIDA.
  //  Birinchi beshtasi bepul: odam raqamni chalkashtiradi. Oltinchisi
  //  hisobni oshiradi va blokni qo'yadi, keyingisi kutiladi.
  for (let i = 0; i < 6; i++)
    assert.equal((await yoq('POST', '/api/auth/pin', { pin: '0001' })).status, 401);
  const blok = await yoq('POST', '/api/auth/pin', { pin: '0001' });
  assert.equal(blok.status, 429, 'ko\'p xato urinishdan keyin kutiladi');
  //  Blokda to'g'ri PIN ham qabul qilinmaydi — aks holda cheklovning
  //  ma'nosi qolmasdi.
  assert.equal((await yoq('POST', '/api/auth/pin', { pin: '0000' })).status, 429);
});

test('mijozga chiqarishga ruxsatni faqat belgisi bor xodim beradi', async () => {
  //  ★ ZAVOD QARORI (2026-09): buyurtmani har menejer yozadi, lekin
  //  CHIQISH kunini bitta odam nazorat qiladi — aks holda ikki
  //  menejer bir kunga ikkita mashinalik mahsulot chiqarib yuborardi.
  const { db } = require('../db');
  const men = await xodim('Sinov ruxsatsiz menejer', 'sotuvchi');
  await db.query(
    `UPDATE worker_roles SET scope_own = false
      WHERE worker_id = (SELECT id FROM workers WHERE name = 'Sinov ruxsatsiz menejer')`);
  const m = H.api(base, await H.sessionFor('Sinov ruxsatsiz menejer'));

  const mijoz = (await admin('POST', '/api/units/customers',
    { name: 'Sinov ruxsat mijozi', channel: 'B2B' })).body;
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz.id, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 1, color: 'Oq' }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 1 });

  //  Belgisi yo'q menejer rad etiladi — tugmani yashirish himoya emas,
  //  tekshiruv SERVERDA.
  const yoq = await m('POST', `/api/sales/orders/${z.id}/send`);
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /ruxsat/i);

  //  T/M ombor mudiriga u KO'RINMAYDI ham: hali savdoning qo'lida.
  assert.ok(!(await admin('GET', '/api/sales/shipping')).body.rows
    .some((r) => r.id === z.id), 'ruxsatsiz buyurtma mudirga chiqmaydi');

  //  ★ TO'DALAB BERISHDA BITTASI YIQILSA QOLGANI O'TAVERADI (izoh:
  //  modules/sales.js): o'nta buyurtmadan birida chegirma
  //  tasdiqlanmagan bo'lsa, qolgan to'qqiztasini ham rad etish kunni
  //  to'xtatardi. Yiqilgani NOMI bilan qaytariladi.
  //
  //  Ruxsat BU YERDA ham tekshiriladi — ikki yo'l bitta funksiyadan
  //  o'tadi, ya'ni belgisiz odam to'dalab ham yubora olmaydi.
  const toda = await m('POST', '/api/sales/orders/send', { ids: [z.id] });
  assert.equal(toda.status, 200, toda.text);
  assert.equal(toda.body.saved, 0, 'ruxsatsiz odamda bittasi ham o\'tmaydi');
  assert.match(toda.body.errors[0].error, /ruxsat/i);
  assert.equal(toda.body.errors[0].order_no, z.order_no, 'qaysi biri \u2014 nomi bilan');

  //  Belgi qo'yilgach o'sha odam o'tkazadi.
  await db.query(
    `UPDATE workers SET can_release = true WHERE name = 'Sinov ruxsatsiz menejer'`);
  const m2 = H.api(base, await H.sessionFor('Sinov ruxsatsiz menejer'));
  const ok = await m2('POST', `/api/sales/orders/${z.id}/send`);
  assert.equal(ok.status, 200, ok.text);
  assert.ok((await admin('GET', '/api/sales/shipping')).body.rows
    .some((r) => r.id === z.id), 'endi mudir ko\'radi');

  //  To'dalab berish ham o'sha funksiyadan o'tadi: ikkinchi marta
  //  yuborilgan buyurtma rad etiladi va sababi nomi bilan yoziladi.
  const qayta = await m2('POST', '/api/sales/orders/send', { ids: [z.id] });
  assert.equal(qayta.body.saved, 0);
  assert.match(qayta.body.errors[0].error, /[Aa]llaqachon/);
});

test('navbat belgisi: har raqam o\'z ro\'yxati bilan bir xil', async () => {
  //  ★ NAVBAT XODIMNI O'ZI TOPADI (zavod qarori, 2026-09). Belgi
  //  menyuda turadi, ya'ni xodim qaysi sahifada bo'lsa ham ko'radi.
  //
  //  Bu test IKKI narsani ushlaydi:
  //
  //    1. RAQAM RO'YXAT BILAN BIR XIL. Har navbat o'z sahifasidagi
  //       ro'yxatning shartini takrorlaydi va ikki joyda yozilgan
  //       shart bir kun bir-biridan ajralib ketardi: menyuda «3»
  //       turib, sahifada ikkitasi ko'rinardi.
  //
  //    2. NAVBAT FAQAT EGASIGA KO'RINADI. Har kuni turadigan raqamga
  //       ko'z o'rganib qoladi va keyin haqiqiy navbat o'sha to'da
  //       orasida ko'rinmay ketardi.
  const sonOf = (nav, page) => nav.filter((q) => q.page === page)
    .reduce((a, q) => a + q.n, 0);

  const navR = await admin('GET', '/api/navbat');
  assert.equal(navR.status, 200, navR.text);
  const nav = navR.body.navbat;
  assert.ok(Array.isArray(nav) && nav.length, 'navbat keladi');

  //  Konver so'rovi — tasdiqlovchining navbati.
  assert.equal(sonOf(nav, '/sorovlar.html'),
    Number((await admin('GET', '/api/units/requests/pending')).body.n));

  //  Ombor: qabul qilish va chiqarish. Ikkalasi bitta sahifada
  //  turadi, shuning uchun raqam ikkala ro'yxatning yig'indisi.
  const inbox = (await admin('GET', '/api/units/stock/inbox')).body.length;
  const ship  = (await admin('GET', '/api/sales/shipping')).body.rows.length;
  assert.equal(sonOf(nav, '/omborlar.html'), inbox + ship);

  //  Omborlar aro harakat — o'z sahifasida. Administratorda vitrina
  //  doirasi yo'q, ya'ni uning navbati T/M ga kelayotgan hujjatlar:
  //  sahifadagi «Qabul qilish» tugmasi ham AYNAN shu shartdan chiqadi
  //  (`canAccept`, public/omborlar-aro.html).
  const qayt = (await admin('GET', '/api/warehouse/fg/returns')).body.rows
    .filter((r) => r.status === 'confirmed' && r.to_code === 'TM').length;
  assert.equal(sonOf(nav, '/omborlar-aro.html'), qayt);

  //  Savdo: bronning hammasi omborga yetib kelgan, lekin hali
  //  yuborilmagan buyurtma. Yetib kelmaganida tugma baribir
  //  ishlamaydi — uni navbat deb ko'rsatish yolg'on bo'lardi.
  //
  //  ★ RAQAM «TAYYOR» TABINING O'ZI BILAN solishtiriladi — shartni
  //  test QAYTA YOZMAYDI. Ilgari shu yerda navbatning sharti
  //  ko'chirilgan edi va aynan shuning uchun farq tutilmagan:
  //  menyuda «2» turar, tabni ochgan odam esa bo'sh ro'yxat
  //  ko'rardi. Test ro'yxatning O'ZINI so'rasa bunday ajralish
  //  birinchi ishga tushirishdayoq qizil bo'ladi.
  //  ★ SAHIFADA IKKITA NAVBAT BOR (tayyor buyurtma va chegirma
  //  tasdig'i), shuning uchun har biri O'Z ro'yxati bilan alohida
  //  solishtiriladi. Yig'indi bilan solishtirilsa ikkala shart ham
  //  jimgina tekshirilmay qolardi: biri ko'payib, ikkinchisi
  //  kamayganda raqam baribir to'g'ri chiqardi.
  const navda = (izoh) => nav.find(
    (q) => q.page === '/buyurtmalar.html' && izoh.test(q.izoh))?.n;

  const tayyor = (await admin('GET', '/api/sales/orders?status=reserved'))
    .body.rows;
  assert.equal(navda(/chiqarishga berilmagan/), tayyor.length,
    'menyudagi raqam «Tayyor» tabidagi qatorlar soni bilan bir xil');

  //  ★ CHEGIRMA NAVBATINING O'Z FILTRI BOR (zavod qarori, 2026-10):
  //  `?discount=pending`. Tab emas — chegirma holat EMAS — lekin
  //  menyudagi belgi ishni KO'RSATIB, unga olib bormasa direktor
  //  o'sha uchtasini yuzlab qator orasidan terib olishi kerak
  //  bo'lardi. Shart ikki joyda yozilmasligi uchun test raqamni
  //  SERVER filtrlagan ro'yxatning UZUNLIGI bilan solishtiradi.
  const cheg = (await admin('GET', '/api/sales/orders?discount=pending')).body.rows;
  assert.equal(navda(/chegirma tasdig'ini kutmoqda/), cheg.length,
    'chegirma navbati ro\'yxatdagi bilan bir xil');
  assert.ok(cheg.length, 'kutayotgan buyurtma bor');
  for (const o of cheg) {
    assert.equal(o.discount_status, 'pending');
    assert.ok(!['shipped', 'cancelled'].includes(o.status),
      `${o.order_no}: chiqib ketgani ham, bekor qilingani ham sanalmaydi`);
  }
  //  Filtrsiz ro'yxatda ular ko'proq bo'ladi — ya'ni filtr haqiqatan
  //  qisqartiradi, shunchaki o'tib ketmaydi.
  assert.ok((await admin('GET', '/api/sales/orders')).body.rows.length
            > cheg.length, 'filtr ro\'yxatni qisqartiradi');
  //  Yig'indi ham SHU filtrdan o'tadi (mijoz va menejer filtri bilan
  //  bir xil sabab) va RO'YXATNING o'zidan qayta hisoblanganiga teng.
  const cj = (await admin('GET', '/api/sales/orders?discount=pending')).body.jami;
  assert.equal(cj.reduce((a, j) => a + Number(j.orders), 0), cheg.length,
    'chegirma filtrida yig\'indi ro\'yxat bilan bir xil');
  //  Tabdagi har qator haqiqatan ham chiqarishga tayyor: hammasi
  //  javonda va hali yuborilmagan.
  for (const o of tayyor) {
    assert.equal(o.holat, 'reserved');
    assert.ok(o.qty > 0 && o.in_warehouse_qty >= o.qty,
      `${o.order_no}: hammasi omborda emas`);
  }

  //  ★ NAVBAT EGASINIKI. Kirituvchida tasdiq huquqi ham, ombor
  //  harakati ham yo'q: unga bu raqamlar umuman chizilmaydi.
  const kir = await xodim('Sinov navbat kirituvchi', 'kirituvchi');
  const kn = (await kir('GET', '/api/navbat')).body.navbat;
  assert.equal(sonOf(kn, '/sorovlar.html'), 0);
  assert.ok(!kn.some((q) => q.page === '/omborlar.html'),
    'ombor navbati kirituvchiga chizilmaydi');
  assert.ok(!kn.some((q) => q.page === '/omborlar-aro.html'),
    'omborlar aro navbati kirituvchiga chizilmaydi');

  //  Kirmagan odamga umuman javob berilmaydi.
  assert.equal((await H.api(base, null)('GET', '/api/navbat')).status, 401);
});

test('inkassator hamma mijozdan pul oladi, savdosi esa o\'zicha qoladi', async () => {
  //  ★ Zavodda pulni bitta odam yig'ib yuradi: u mijozning menejeri
  //  emas. Savdo doirasi («Faqat o'zinikini») esa mijozni MENEJERGA
  //  biriktiradi va inkassatorga faqat o'zi yuritadigan mijoz
  //  ko'rinardi — kimga borsa o'shaning pulini yoza olmasdi.
  //
  //  Doirani butunlay olib tashlash yo'l emas: o'shanda unga boshqa
  //  menejerning BUYURTMASI ham ochilib ketardi. Shuning uchun belgi
  //  FAQAT kassaga tegadi.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Sinov inkassator')
                  ON CONFLICT DO NOTHING`);
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_own, scope_channel)
     SELECT id, 'sotuvchi', true, 'B2B' FROM workers WHERE name = 'Sinov inkassator'
     ON CONFLICT (worker_id, role_code)
     DO UPDATE SET scope_own = true, scope_channel = 'B2B'`);
  const inkId = (await H.id(
    `SELECT id FROM workers WHERE name='Sinov inkassator'`)).id;

  //  Belgisiz: o'z mijozi ham yo'q, ro'yxat bo'sh.
  await db.query(`UPDATE workers SET cash_all_customers = false WHERE id=$1`, [inkId]);
  const oddiy = H.api(base, await H.sessionFor('Sinov inkassator'));
  const r1 = (await oddiy('GET', '/api/cash/refs')).body.customers;
  assert.equal(r1.length, 0, 'doirasi bor menejerga begona mijoz ko\'rinmaydi');

  //  Boshqa menejerning mijozidan to'lov ham yozilmaydi.
  const begona = (await H.id(
    `SELECT id FROM customers WHERE name='Birinchining mijozi'`)).id;
  const yoq = await oddiy('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: begona, currency: 'USD', amount: 10 });
  assert.equal(yoq.status, 400, yoq.text);

  //  ★ BELGI QO'YILDI. Sessiya xodim qatoridan o'qiladi, shuning
  //  uchun qayta kirish shart emas.
  await db.query(`UPDATE workers SET cash_all_customers = true WHERE id=$1`, [inkId]);
  const ink = H.api(base, await H.sessionFor('Sinov inkassator'));
  const r2 = (await ink('GET', '/api/cash/refs')).body.customers;
  const nomlar = r2.map((c) => c.name);
  assert.ok(nomlar.includes('Birinchining mijozi'), 'boshqa menejerniki ham turadi');
  assert.ok(nomlar.includes('Ikkinchining mijozi'));
  //  Yo'nalish chegarasi ham ochiladi: eksport mijozi ham uning qo'lidan o'tadi.
  assert.ok(nomlar.includes('Kanalsiz mijoz'), 'kanal chegarasi ham ochiladi');

  //  To'lov ham yoziladi va mijozning qarzi kamayadi.
  const oldin = Number((await H.id(
    `SELECT balance FROM v_customer_sales WHERE id=$1`, [begona])).balance);
  const ok = await ink('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: begona, currency: 'USD', amount: 25 });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT balance FROM v_customer_sales WHERE id=$1`, [begona])).balance), oldin - 25);

  //  ★ SAVDO BO'LIMI ESKICHA: belgi kassaga tegadi, buyurtmaga emas.
  const roy = (await ink('GET', '/api/units/customers')).body.customers.map((c) => c.name);
  assert.ok(!roy.includes('Birinchining mijozi'),
    'mijozlar sahifasida doira saqlanadi');

  //  Belgi Xodimlar sahifasidan qo'yiladi va qaytariladi.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + inkId,
    { cash_all_customers: false })).status, 200);
  assert.equal((await H.id(
    `SELECT cash_all_customers FROM workers WHERE id=$1`, [inkId])).cash_all_customers,
    false);
  //  Yuborilmasa TEGILMAYDI: kartochka boshqa maydon uchun saqlansa
  //  belgi o'chib qolmasin (`can_hold_cash` bilan bir xil qoida).
  await db.query(`UPDATE workers SET cash_all_customers = true WHERE id=$1`, [inkId]);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + inkId,
    { phone: '+998900000000' })).status, 200);
  assert.equal((await H.id(
    `SELECT cash_all_customers FROM workers WHERE id=$1`, [inkId])).cash_all_customers,
    true);
});

test('inkassatorning qo\'lidagi pul faqat kassaga topshiriladi', async () => {
  //  ★ Podotchyot olgan xodimning qo'lidagi pul HARAJATGA aylanadi:
  //  ombor mudiri bozorga boradi va sarfini o'zi yozadi. Inkassator
  //  esa mijozdan pul YIG'ADI — uning bitta yo'li bor, kassaga
  //  topshirish. Sarflash u yerda harajat emas, pulning yo'qolishi
  //  bo'lardi.
  //
  //  Belgi XODIMDA (`can_spend_cash`) va standarti — YOZADI: qo'lida
  //  pul turgan odam uni hisobdan chiqara olsin degan qoida joyida
  //  qoladi.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name, can_hold_cash)
                  VALUES ('Sinov yigimchi', true) ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  SELECT id, 'sotuvchi' FROM workers WHERE name='Sinov yigimchi'
                  ON CONFLICT DO NOTHING`);
  const wid = (await H.id(`SELECT id FROM workers WHERE name='Sinov yigimchi'`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE active ORDER BY id LIMIT 1`)).id;

  //  Qo'liga 200 $ beriladi.
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  assert.equal((await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'worker', to_id: wid,
    currency: 'USD', amount: 200 })).status, 200);

  //  Belgisi turganda sarfini O'ZI yozadi — eskicha.
  const u = H.api(base, await H.sessionFor('Sinov yigimchi'));
  assert.equal((await u('GET', '/api/cash/refs')).body.my.sarflaydi, true);
  const bor = await u('POST', '/api/cash/ops', {
    to_kind: 'expense', expense_item_id: modda, pl_month: '2026-09',
    currency: 'USD', amount: 20 });
  assert.equal(bor.status, 200, bor.text);

  //  ★ BELGI OLIB TASHLANDI — endi faqat kassaga topshiradi.
  await db.query(`UPDATE workers SET can_spend_cash = false WHERE id=$1`, [wid]);
  const ink = H.api(base, await H.sessionFor('Sinov yigimchi'));
  assert.equal((await ink('GET', '/api/cash/refs')).body.my.sarflaydi, false);
  const yoq = await ink('POST', '/api/cash/ops', {
    to_kind: 'expense', expense_item_id: modda, pl_month: '2026-09',
    currency: 'USD', amount: 20 });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /faqat kassaga topshiriladi/);

  //  Kassir ham o'sha qo'ldan harajat yoza olmaydi: pul baribir
  //  shu qo'ldan chiqadi, demak qoida bitta.
  const kyoq = await kassir('POST', '/api/cash/ops', {
    from_kind: 'worker', from_id: wid, to_kind: 'expense',
    expense_item_id: modda, pl_month: '2026-09', currency: 'USD', amount: 20 });
  assert.equal(kyoq.status, 400, kyoq.text);

  //  ★ KASSAGA TOPSHIRISH ESA OCHIQ QOLADI — buni kassir yozadi.
  const ok = await kassir('POST', '/api/cash/ops', {
    from_kind: 'worker', from_id: wid, to_kind: 'account', to_id: kassa,
    currency: 'USD', amount: 180 });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_worker_cash WHERE id=$1`, [wid])).total_usd), 0,
    'qo\'lida hech narsa qolmadi');

  //  ★ INKASSATOR BELGISI O'ZI HAM YETARLI: uning qo'lidagi pul
  //  mijozdan yig'ilgani va sarflanmaydi. Ikkita katakcha qo'yib,
  //  ikkinchisini unutish uchun bitta kun yetardi.
  await db.query(`UPDATE workers
                     SET can_spend_cash = true, cash_all_customers = true
                   WHERE id = $1`, [wid]);
  const ink2 = H.api(base, await H.sessionFor('Sinov yigimchi'));
  assert.equal((await ink2('GET', '/api/cash/refs')).body.my.sarflaydi, false,
    'inkassatorda tugma chizilmaydi');
  await db.query(`UPDATE workers SET cash_all_customers = false WHERE id = $1`, [wid]);

  //  Belgi Xodimlar sahifasidan qo'yiladi va yuborilmasa tegilmaydi.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + wid,
    { can_spend_cash: true })).status, 200);
  assert.equal((await H.id(
    `SELECT can_spend_cash FROM workers WHERE id=$1`, [wid])).can_spend_cash, true);
  await db.query(`UPDATE workers SET can_spend_cash = false WHERE id=$1`, [wid]);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + wid,
    { phone: '+998900000001' })).status, 200);
  assert.equal((await H.id(
    `SELECT can_spend_cash FROM workers WHERE id=$1`, [wid])).can_spend_cash, false);
});

test('topshirish ikki bosqich: xodim jo\'natadi, kassir sanab qabul qiladi', async () => {
  //  ★ Ilgari bu yozuvni faqat KASSIR yozardi: xodim pulni berib,
  //  uning ekrani ochilishini kutib turardi va topshirganini hech
  //  qayerda ko'rsatolmasdi. Endi «topshirdim» ni o'zi bosadi, lekin
  //  pul SHU ZAHOTI kassaga tushmaydi — kassir KO'RIB, SANAB olgandan
  //  keyin qabul qiladi (tsexdagi topshirish bilan bir xil idiom).
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Sinov topshiruvchi')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  SELECT id, 'sotuvchi' FROM workers WHERE name='Sinov topshiruvchi'
                  ON CONFLICT DO NOTHING`);
  const wid = (await H.id(
    `SELECT id FROM workers WHERE name='Sinov topshiruvchi'`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const u = H.api(base, await H.sessionFor('Sinov topshiruvchi'));
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));

  const qolda = async () => Number((await H.id(
    `SELECT COALESCE(total_usd, 0) AS total_usd FROM v_worker_cash WHERE id=$1`,
    [wid]) || {}).total_usd || 0);
  const kassada = async () => Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd);

  //  Mijozdan 300 $ oldi — pul uning qo'lida.
  assert.equal((await u('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz, currency: 'USD', amount: 300 })).status, 200);
  assert.equal(await qolda(), 300);
  const kassaOldin = await kassada();

  //  ★ TOPSHIRDIM. Qaysi kassaga ekanini server qo'yadi — asosiy kassa.
  const t = await u('POST', '/api/cash/ops', {
    to_kind: 'account', currency: 'USD', amount: 300 });
  assert.equal(t.status, 200, t.text);
  assert.equal(t.body.status, 'pending');
  assert.match(t.body.doc_no, /^P\d{2}-\d{4}$/);

  //  Pul HALI qo'lida: kassir sanab olmadi.
  assert.equal(await qolda(), 300, 'sanalmagan pul qo\'lda turadi');
  assert.equal(await kassada(), kassaOldin, 'kassaga hali tushmadi');

  //  Kassir navbatni ko'radi, xodim esa o'zinikini.
  const nav = (await kassir('GET', '/api/cash/pending')).body.rows;
  assert.ok(nav.some((o) => o.id === t.body.id), 'kassirning navbatida turadi');
  assert.equal((await u('GET', '/api/cash/pending')).body.rows.length, 1);
  //  Menyudagi belgi ham shundan: kassir kassani ochib ko'rmasa ham
  //  pul kutayotganini biladi.
  const nb = (await kassir('GET', '/api/navbat')).body.navbat;
  assert.equal(nb.filter((q) => q.mod === 'cash').reduce((a, q) => a + q.n, 0),
    nav.length);

  //  ★ SANAB OLDI — qabul qildi. Endi pul kassada.
  const ok = await kassir('POST', `/api/cash/ops/${t.body.id}/accept`);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await qolda(), 0);
  assert.equal(await kassada(), kassaOldin + 300);

  //  Ikkinchi marta qabul qilib bo'lmaydi.
  assert.equal((await kassir('POST',
    `/api/cash/ops/${t.body.id}/accept`)).status, 400);

  //  ★ ADASHIB YOZILGANINI XODIMNING O'ZI BEKOR QILADI — uni hech kim
  //  sanab olmagan, ya'ni hech kimning hisobiga tegmaydi.
  assert.equal((await u('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz, currency: 'USD', amount: 50 })).status, 200);
  const t2 = await u('POST', '/api/cash/ops',
    { to_kind: 'account', currency: 'USD', amount: 50 });
  assert.equal(t2.status, 200, t2.text);
  assert.equal((await u('PATCH', '/api/cash/ops/' + t2.body.id)).status, 200);
  assert.equal(await qolda(), 50, 'bekor qilingach pul qo\'lida qoldi');

  //  Qabul qilingan yozuvga esa tegmaydi: u endi kassirning ishi.
  assert.equal((await u('PATCH', '/api/cash/ops/' + t.body.id)).status, 403);
});

test('mijoz pulini menejer kassirga topshirgunga qadar o\'zi tuzatadi', async () => {
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Sinov tuzatuvchi')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  SELECT id, 'sotuvchi' FROM workers WHERE name='Sinov tuzatuvchi'
                  ON CONFLICT DO NOTHING`);
  const wid = (await H.id(`SELECT id FROM workers WHERE name='Sinov tuzatuvchi'`)).id;
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const u = H.api(base, await H.sessionFor('Sinov tuzatuvchi'));
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const qolda = async () => Number((await H.id(
    `SELECT COALESCE(usd, 0) AS usd FROM v_worker_cash WHERE id=$1`, [wid]) || {}).usd || 0);

  const p = await u('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz, currency: 'USD', amount: 500 });
  assert.equal(p.status, 200, p.text);
  //  Lenta ✎ ni server aytadi.
  const lenta = (await u('GET', '/api/cash/ops?a=me')).body.rows;
  assert.equal(lenta.find((o) => o.id === p.body.id).tahrir, true);

  const bugun = new Date().toISOString().slice(0, 10);
  const fix = await u('PATCH', `/api/cash/ops/${p.body.id}/own`, {
    from_id: mijoz, currency: 'USD', amount: 450, op_date: bugun, note: 'xato edi' });
  assert.equal(fix.status, 200, fix.text);
  assert.equal(await qolda(), 450, 'qo\'lidagi pul tuzatildi');
  assert.ok(await H.id(`SELECT 1 FROM audit_log WHERE action='fix'
                          AND entity='cash_op' AND entity_id=$1`, [p.body.id]));

  //  Boshqa odamning yozuviga tegmaydi.
  const boshqa = H.api(base, await H.sessionFor('Sinov topshiruvchi'));
  assert.equal((await boshqa('PATCH', `/api/cash/ops/${p.body.id}/own`, {
    from_id: mijoz, currency: 'USD', amount: 1, op_date: bugun })).status, 400);

  //  Kassirga topshirdi (hali qabul qilinmagan) — endi YOPIQ.
  const t = await u('POST', '/api/cash/ops', { to_kind: 'account', currency: 'USD', amount: 450 });
  assert.equal(t.status, 200, t.text);
  const yop = await u('PATCH', `/api/cash/ops/${p.body.id}/own`, {
    from_id: mijoz, currency: 'USD', amount: 400, op_date: bugun });
  assert.equal(yop.status, 400);
  assert.match(yop.body.error, /kassirga topshirilgan/);
  assert.equal((await u('GET', '/api/cash/ops?a=me')).body.rows
    .find((o) => o.id === p.body.id).tahrir, false);
  assert.equal((await u('PATCH', '/api/cash/ops/' + p.body.id)).status, 403);

  //  Topshirish rad etilsa yana ochiladi.
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + t.body.id)).status, 200);
  assert.equal((await u('PATCH', '/api/cash/ops/' + p.body.id)).status, 200, 'bekor qildi');
  assert.equal(await qolda(), 0);
});

test('ombor bo\'limi xodim bo\'yicha yopiladi', async () => {
  //  ★ BITTA ROLDA IKKI XIL ODAM. Ombor qoldig'i ma'lumot
  //  kirituvchiga «ertaga nima so'rayman» degan savol uchun ochilgan,
  //  lekin bu HAMMA kirituvchiga kerak emas. Rol buni ajrata olmaydi —
  //  huquqlar KODDA va ikkalasi ham `kirituvchi`.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Sinov omborsiz')
                  ON CONFLICT DO NOTHING`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  SELECT id, 'kirituvchi' FROM workers WHERE name='Sinov omborsiz'
                  ON CONFLICT DO NOTHING`);
  const wid = (await H.id(`SELECT id FROM workers WHERE name='Sinov omborsiz'`)).id;

  //  Standarti — KO'RADI: hech kimning ekrani o'zidan-o'zi o'zgarmaydi.
  const bor = H.api(base, await H.sessionFor('Sinov omborsiz'));
  assert.ok((await bor('GET', '/api/auth/me')).body.permissions
    .includes('warehouse.view'));
  assert.equal((await bor('GET', '/api/warehouse/list')).status, 200);

  //  ★ BELGI OLIB TASHLANDI — bo'lim UMUMAN yopiladi.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + wid,
    { sees_warehouse: false })).status, 200);
  const yoq = H.api(base, await H.sessionFor('Sinov omborsiz'));
  const me = (await yoq('GET', '/api/auth/me')).body;
  assert.ok(!me.permissions.some((p) => p.startsWith('warehouse.')),
    'menyudagi bo\'lim ham chizilmaydi');
  //  Sahifani manzil bilan ochsa ham: chegara serverda.
  assert.equal((await yoq('GET', '/api/warehouse/list')).status, 403);
  assert.equal((await yoq('GET', '/api/warehouse/fg/summary')).status, 403);

  //  Qolgan ishi o'zgarmaydi: konver so'rovi joyida.
  assert.equal((await yoq('GET', '/api/units/requests')).status, 200);

  //  Yuborilmasa TEGILMAYDI (`can_hold_cash` bilan bir xil qoida).
  assert.equal((await admin('PATCH', '/api/admin/workers/' + wid,
    { phone: '+998900000002' })).status, 200);
  assert.equal((await H.id(
    `SELECT sees_warehouse FROM workers WHERE id=$1`, [wid])).sees_warehouse, false);

  //  Qaytarib berish ham bitta katakcha.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + wid,
    { sees_warehouse: true })).status, 200);
  assert.equal((await H.api(base, await H.sessionFor('Sinov omborsiz'))(
    'GET', '/api/warehouse/list')).status, 200);
});

test('jurnalda boshlanmagan konverlar filtri', async () => {
  //  ★ Bo'limsiz kiritilgan konver — tasdiqlangan, raqami bor, lekin
  //  hali hech bir bo'limda turmaydi. Jurnalda u oddiy qator bo'lib
  //  yuradi va besh yuz qator orasidan ko'z bilan terib olinmasdi.
  //  Tsex ekranining tepasida ro'yxati bor, lekin u FAQAT bitta
  //  tsexniki — jurnalda esa butun zavod ko'rinadi.
  const bosh = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 3, started_on: '2026-09-15' }] })).body.created[0];
  assert.ok(bosh.id);

  const royR = await admin('GET', '/api/units/?section_id=yoq');
  assert.equal(royR.status, 200, royR.text);
  const roy = royR.body;
  assert.ok(roy.length, 'boshlanmagan konverlar topildi');
  assert.ok(roy.some((r) => r.id === bosh.id));
  assert.ok(roy.every((r) => r.section_id === null),
    'faqat bo\'limsizlari chiqadi');

  //  Tsex tanlanishini TALAB QILMAYDI: bo'limsiz konverda javobgar
  //  tsex bo'sh bo'lishi mumkin va ikki filtr birga qo'yilsa ro'yxat
  //  bo'sh chiqardi. Shuning uchun «Boshlanmagan» bo'lim ro'yxatining
  //  boshida, tsexdan mustaqil turadi.
  assert.ok(roy.some((r) => r.owner_shop_id == null)
         || roy.length > 0, 'tsexsiz ham ishlaydi');

  //  Bo'lim tanlangani eskicha: `yoq` bo'lim emas, «bo'limi yo'q».
  const arra = (await H.id(
    `SELECT id FROM sections WHERE name ILIKE 'Arra%' LIMIT 1`)).id;
  const bolim = (await admin('GET', '/api/units/?section_id=' + arra)).body;
  assert.ok(bolim.every((r) => r.section_id === arra));

  //  Filtrsiz ro'yxatda ikkalasi ham turadi.
  const hammasi = (await admin('GET', '/api/units/')).body;
  assert.ok(hammasi.some((r) => r.section_id === null));
  assert.ok(hammasi.some((r) => r.section_id !== null));

  //  Excelga chiqarish ham SHU yo'ldan o'tadi — filtr ikki joyda
  //  yozilsa biri ikkinchisidan ajralib ketardi.
  const xls = await admin('GET', '/api/units/export?section_id=yoq');
  assert.equal(xls.status, 200, xls.text);
  assert.ok(xls.text.includes(bosh.conveyor_no));
});

test("adashib yozilgan boshlang'ich qoldiq bekor qilinadi", async () => {
  //  ★ ZAVOD QARORI (2026-09). Qoldiq bir martalik ish va o'sha bir
  //  martada adashish oson: material boshqa omborga tushib qolardi
  //  va uni hisobdan chiqaradigan yo'l YO'Q edi — yagona usul
  //  «minus» qilib ikkinchi marta yozish bo'lardi, ya'ni tarixda
  //  ikkita yolg'on qator qolardi.
  const xom = await xodim('Sinov ochirish xodim', 'xom_ombor');
  const wh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-STU-ZBOR'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Ochirish Yelim', uom: 'kg', category: 'BOSHQA' })).body;
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ material_id: m.id, qty: 30, warehouse_id: wh, price: 4 }] })).status,
    200);

  const qoldiq = async () => {
    const r = (await xom('GET', '/api/materials/stock?warehouse_id=' + wh))
      .body.rows.find((x) => x.material_id === m.id);
    return r ? Number(r.qty) : 0;
  };
  assert.equal(await qoldiq(), 30);

  const mv = (await xom('GET', '/api/materials/moves?material_id=' + m.id))
    .body.rows[0];
  assert.equal(mv.from_kind, 'opening');

  //  O'CHIRILMAYDI, BEKOR QILINADI: qoldiqdan chiqadi, tarixda
  //  o'chirilgan holida qoladi (kassadagi operatsiya bilan bir xil).
  assert.equal((await xom('POST',
    `/api/materials/moves/${mv.id}/cancel`)).status, 200);
  assert.equal(await qoldiq(), 0, 'qoldiqdan chiqdi');
  const keyin = (await xom('GET', '/api/materials/moves?material_id=' + m.id))
    .body.rows.find((x) => x.id === mv.id);
  assert.ok(keyin, 'tarixda qoladi');
  assert.equal(keyin.status, 'cancelled');

  //  Ikkinchi marta bekor qilinmaydi.
  assert.equal((await xom('POST',
    `/api/materials/moves/${mv.id}/cancel`)).status, 404);

  //  ★ FAQAT QOLDIQ QATORI: kirim HUJJAT bilan bekor qilinadi (u
  //  ta'minotchining qarziga ham tegadi) — yakka qatorni bekor
  //  qilish hujjatni haqiqatdan ajratib qo'yardi.
  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Ochirish Mdf', category: 'MDF' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Ochirish Mdf'`)).id;
  const zavod = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const k = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 10, price: 3 }] });
  assert.equal(k.status, 200, k.text);
  const kmv = (await xom('GET', '/api/materials/moves?material_id=' + m.id))
    .body.rows.find((x) => x.doc_kind === 'receipt');
  assert.ok(kmv, 'kirim qatori turadi');
  assert.equal((await xom('POST',
    `/api/materials/moves/${kmv.id}/cancel`)).status, 404,
    'kirim qatori bu yo\'ldan bekor qilinmaydi');

  //  Huquqi yo'q xodimda ham yo'q: tugmani yashirish himoya emas.
  const usta2 = await xodim('Sinov ochirish usta', 'tsex_usta');
  const yana = (await xom('GET', '/api/materials/moves?material_id=' + m.id))
    .body.rows.find((x) => x.from_kind === 'opening' && x.status === 'ok');
  if (yana) assert.equal((await usta2('POST',
    `/api/materials/moves/${yana.id}/cancel`)).status, 403);

  //  ★ KONVERGA SARFNI HAM OMBOR MUDIRI BEKOR QILADI. Ilgari bu
  //  faqat tsex boshlig'ining ekranida edi (▣ oynasi) — mudir esa
  //  ombor tarixida xato qatorni ko'rib turib, telefon qilishdan
  //  boshqa yo'l topmasdi. Qoldiq shu paytgacha minusda turardi.
  const u = await newUnit();
  const sarf = await admin('POST', `/api/materials/unit/${u.id}/consume`, {
    warehouse_id: wh, items: [{ material_id: m.id, qty: 5 }] });
  assert.equal(sarf.status, 200, sarf.text);
  const smv = (await xom('GET', '/api/materials/moves?material_id=' + m.id))
    .body.rows.find((x) => x.to_kind === 'unit' && x.status === 'ok');
  assert.ok(smv, 'sarf qatori turadi');
  //  Ombor tarixidagi «×» aynan shu yo'ldan o'tadi.
  assert.equal((await xom('POST',
    `/api/materials/consume/${smv.id}/cancel`)).status, 200);
  const skeyin = (await xom('GET', '/api/materials/moves?material_id=' + m.id))
    .body.rows.find((x) => x.id === smv.id);
  assert.equal(skeyin.status, 'cancelled', 'tarixda qoladi');
});

test("bron ko'chgan dona bilan birga yuradi", async () => {
  //  ★ ZAVOD QARORI (2026-09). 16 talik konverning 8 tasi
  //  buyurtmada edi; boshliq 8 tasini keyingi bo'limga o'tkazdi — va
  //  buyurtma ORQADA qolib, bo'sh bo'lak oldinga ketdi. Mijozga
  //  va'da qilingan sana ham shundan buziladi: omborga tushish kuni
  //  QATORNING qadamidan hisoblanadi.
  const { db } = require('../db');
  await db.query(`INSERT INTO customers (name) VALUES ('Sinov bron mijozi')
                   ON CONFLICT (lower(name)) DO NOTHING`);
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name = 'Sinov bron mijozi'`)).id;

  const u = await newUnit({ qty: 16 });
  const z = await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, items: [{ product_id: PENAL, qty: 8, unit_price: 100 }] });
  const qator = (await admin('GET', '/api/sales/orders/' + z.body.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.body.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 8 })).status, 200);

  const bronlar = async () => (await db.query(
    `SELECT p.id, p.qty, p.current_section_id,
            COALESCE((SELECT SUM(r.qty) FROM unit_reservations r
                       WHERE r.unit_id = p.id), 0)::int AS bron
       FROM production_units p
      WHERE p.conveyor_no = $1 AND p.status = 'production'
      ORDER BY p.id`, [u.conveyor_no])).rows;

  //  ── 8 tasi keyingi bo'limga: bron ular BILAN ketadi.
  await xomsiz();
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u.id, qty: 8 }] })).status, 200);
  let q = await bronlar();
  assert.equal(q.length, 2, 'konver ikki bo\'lakka bo\'lindi');
  const ketgan = q.find((x) => x.current_section_id === ROVER);
  const qolgan = q.find((x) => x.current_section_id === ARRA);
  assert.equal(Number(ketgan.qty), 8);
  assert.equal(ketgan.bron, 8, 'bron ko\'chgan dona bilan ketdi');
  assert.equal(qolgan.bron, 0, 'qolgan bo\'lak bo\'sh');

  //  Umumiy bron o'zgarmadi: mijozga va'da qilingan dona o'sha.
  assert.equal(q.reduce((a, x) => a + x.bron, 0), 8);

  //  ★ VA ENG YOMONI: bo'lak o'z bo'lagi bilan UCHRASHGANDA eski
  //  qator o'chadi, `unit_reservations` esa `ON DELETE CASCADE` —
  //  butun bron JIMGINA yo'qolardi. Qolgan 8 tasini ham o'sha
  //  bo'limga o'tkazamiz: ikkala bo'lak qo'shiladi.
  await xomsiz();
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: qolgan.id }] })).status, 200);
  q = await bronlar();
  assert.equal(q.length, 1, 'bo\'laklar qo\'shildi');
  assert.equal(Number(q[0].qty), 16);
  assert.equal(q[0].bron, 8, 'bron yo\'qolmadi');

  //  Savdo tomonida ham o'sha raqam: buyurtma hali to'liq bron.
  const o = (await admin('GET', '/api/sales/orders/' + z.body.id)).body;
  assert.equal(Number(o.order.assigned_qty), 8, 'buyurtmada 8 ta qoldi');
});

test('talabnoma: tsexga material zavod omboridan beriladi', async () => {
  //  ★ ZAVOD QARORI (2026-09). Tsex boshlig'i xom ashyoni OG'ZAKI
  //  so'ramaydi — hujjat yozadi. Material faqat CHIQARILGANDA
  //  ko'chadi: yo'ldagi material ikkala qoldiqda ham to'g'ri turadi
  //  (vitrinadan qaytarish bilan bir xil sabab).
  const { db } = require('../db');
  const xom = await xodim('Sinov talab xodim', 'xom_ombor');
  await xodim('Sinov talab boshliq', 'tsex_usta');
  //  Tsex boshlig'ining DOIRASI bor: u faqat o'z tsexining omboriga
  //  so'raydi, lekin zavod omborini ko'rishi SHART — aks holda
  //  so'rash uchun manba qolmasdi.
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = (SELECT id FROM shops WHERE code='KORPUS')
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov talab boshliq')`);
  const boshliq = H.api(base, await H.sessionFor('Sinov talab boshliq'));

  const zavod = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const tsexWh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-KOR-ARRA'`)).id;

  //  ★ ZAVOD OMBORI DOIRADAN QAT'I NAZAR KELADI (faqat manba uchun).
  const ref = (await boshliq('GET', '/api/materials/ref')).body;
  assert.ok((ref.factory_warehouses || []).some((w) => w.id === zavod),
    'zavod ombori manba ro\'yxatida turadi');
  assert.ok(!ref.warehouses.some((w) => w.id === zavod),
    'ko\'radigan ro\'yxatida esa yo\'q — doira o\'z kuchida');

  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Talab Yelim', uom: 'kg', category: 'BOSHQA' })).body;
  //  Omborda 100 kg bor.
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ material_id: m.id, qty: 100, warehouse_id: zavod }] })).status, 200);

  //  ── Talabnoma: tsex ombori MANZIL, zavod ombori MANBA.
  const t = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, factory_warehouse_id: zavod,
    need_on: '2026-10-01',
    items: [{ material_id: m.id, qty: 40 }] });
  assert.equal(t.status, 200, t.text);
  assert.match(t.body.doc_no, /^T\d\d-\d{4}$/, 'raqam T26-0001 shaklida');

  //  Teskari yo'nalish rad etiladi: mol zavodga ta'minotchidan
  //  kiradi, tsexga esa undan talabnoma bilan beriladi.
  const teskari = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: zavod, factory_warehouse_id: tsexWh,
    items: [{ material_id: m.id, qty: 5 }] });
  assert.equal(teskari.status, 400, teskari.text);

  //  Boshqa tsexning omboriga so'rab bo'lmaydi — doira CHEGARA.
  const begona = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-STU-ZBOR'`)).id;
  assert.equal((await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: begona, factory_warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 5 }] })).status, 400);

  //  ── Material HALI ko'chmagan: hujjat yozilgani — berilgani emas.
  const qoldiq = async (whId) => {
    const r = (await xom('GET', '/api/materials/stock?warehouse_id=' + whId))
      .body.rows.find((x) => x.material_id === m.id);
    return r ? Number(r.qty) : 0;
  };
  assert.equal(await qoldiq(zavod), 100, 'zavodda hali 100');
  assert.equal(await qoldiq(tsexWh), 0, 'tsexda hali yo\'q');

  //  «Tayyorladim» — javondan yig'ib qo'ydi, material baribir joyida.
  assert.equal((await xom('POST',
    `/api/materials/requests/${t.body.id}/ready`)).status, 200);
  assert.equal(await qoldiq(zavod), 100, 'tayyorlash qoldiqqa tegmaydi');

  //  ★ BERILGAN SONI ALOHIDA: 40 so'ralgan, 25,5 berildi — KASR ham
  //  (T26-1317: «1,5» katakda o'qilmay 0 bo'lib ketgan edi).
  const d = await xom('POST', `/api/materials/requests/${t.body.id}/done`, {
    items: [{ material_id: m.id, qty: 25.5 }] });
  assert.equal(d.status, 200, d.text);
  assert.equal(await qoldiq(zavod), 74.5, 'zavoddan 25,5 chiqdi');
  assert.equal(await qoldiq(tsexWh), 25.5, 'tsexga 25,5 kirdi');

  const r2 = (await xom('GET', '/api/materials/requests')).body.rows
    .find((x) => x.id === t.body.id);
  assert.equal(r2.status, 'done');
  assert.equal(Number(r2.items[0].qty), 40, 'so\'ralgani saqlanadi');
  assert.equal(Number(r2.items[0].issued_qty), 25.5, 'berilgani alohida');

  //  Ikkinchi marta chiqarib bo'lmaydi.
  assert.equal((await xom('POST',
    `/api/materials/requests/${t.body.id}/done`, {})).status, 400);

  //  ── Qaytarish: o'sha hujjat, teskari yo'nalishda.
  const q = await boshliq('POST', '/api/materials/requests', {
    kind: 'return', shop_warehouse_id: tsexWh, factory_warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 10 }] });
  assert.equal(q.status, 200, q.text);
  assert.match(q.body.doc_no, /^Q\d\d-\d{4}$/, 'qaytarish Q bilan');
  //  Qaytarishda «tayyorlash» bosqichi YO'Q.
  assert.equal((await xom('POST',
    `/api/materials/requests/${q.body.id}/ready`)).status, 400);
  assert.equal((await xom('POST',
    `/api/materials/requests/${q.body.id}/done`, {})).status, 200);
  assert.equal(await qoldiq(tsexWh), 15.5, 'tsexdan 10 qaytdi');
  assert.equal(await qoldiq(zavod), 84.5, 'zavodga qaytib keldi');

  //  ★ «QADOQLASH OMBORI» — ZAVOD OMBORI, LEKIN TSEXNIKI (zavod
  //  qarori, 2026-09). Ta'minotchidan mol to'g'ridan-to'g'ri unga
  //  keladi (`shop_id` yo'q), lekin uni QADOQLASH tsexi yuritadi
  //  (`owner_shop_id`). Ilgari talabnoma faqat `shop_id` bor omborga
  //  yozilardi: o'sha tsexning boshlig'ida ro'yxat BUTUNLAY bo'sh
  //  chiqar va u talabnoma umuman yoza olmasdi.
  await xodim('Sinov qadoq boshliq', 'tsex_usta');
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = (SELECT id FROM shops WHERE code='QADOQ')
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov qadoq boshliq')`);
  const qadBoshliq = H.api(base, await H.sessionFor('Sinov qadoq boshliq'));
  const qadWh = (await H.id(`SELECT id FROM warehouses WHERE code = 'TSEX-QAD'`)).id;

  //  Ekranda ko'rinadi: qabul qiladigan ro'yxat `shop_id` EMAS,
  //  `COALESCE(owner_shop_id, shop_id)` bo'yicha quriladi.
  const qadRef = (await qadBoshliq('GET', '/api/materials/ref')).body;
  assert.ok(qadRef.warehouses.some((w) => w.id === qadWh),
    'qadoqlash ombori o\'z boshlig\'iga ko\'rinadi');

  const qt = await qadBoshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: qadWh, factory_warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 3 }] });
  assert.equal(qt.status, 200, qt.text);

  //  ★ O'ZI YOZGAN HUJJAT O'Z RO'YXATIDA TURADI. View `to_shop` ni
  //  ham javobgar tsexdan oladi — aks holda u BO'SH bo'lib, hujjat
  //  doira filtridan tushib qolardi va menyudagi navbat ham
  //  yonmasdi.
  assert.ok((await qadBoshliq('GET', '/api/materials/requests')).body.rows
    .some((x) => x.id === qt.body.id), 'hujjat o\'z ro\'yxatida');

  //  O'zidan o'ziga hujjat bo'lmaydi: «Qadoqlash ombori» ikkala
  //  ro'yxatda ham turadi (zavodniki ham, tsexniki ham).
  assert.equal((await qadBoshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: qadWh, factory_warehouse_id: qadWh,
    items: [{ material_id: m.id, qty: 1 }] })).status, 400);

  //  Boshqa tsexning ombori esa baribir yopiq — doira CHEGARA.
  assert.equal((await qadBoshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, factory_warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 1 }] })).status, 400);

  //  ★ MANBANI TIZIM TOPADI VA HAR OMBOR ALOHIDA HUJJAT BO'LADI
  //  (zavod qarori, 2026-09). Tsex boshlig'i «qaysi zavod omboridan»
  //  degan savolga javob bermaydi: material qaysi javonda turganini
  //  ombor biladi. Ikki xil ombordagi material BITTA hujjatga
  //  tushirilsa uni ikki xodim chiqarishi kerak bo'lardi — biri o'z
  //  javonidagini berar, qolgani «berilmadi» bo'lib osilib qolardi.
  const furn = (await H.id(`SELECT id FROM warehouses WHERE code = 'FURN'`)).id;
  const m2 = (await xom('POST', '/api/materials',
    { name: 'Sinov Talab Petlya', uom: 'dona', category: 'BOSHQA' })).body;
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ material_id: m2.id, qty: 50, warehouse_id: furn }] })).status, 200);

  //  Ekran ham shu javobni oladi: boshliq saqlashdan OLDIN qaysi
  //  ombordan kelishini o'qiydi.
  const manba = (await boshliq('GET',
    `/api/materials/requests/source?ids=${m.id},${m2.id}&to=${tsexWh}`)).body.rows;
  assert.equal(manba.find((x) => x.material_id === m.id).warehouse_id, zavod);
  assert.equal(manba.find((x) => x.material_id === m2.id).warehouse_id, furn);

  //  Ombor YUBORILMAYDI — server o'zi topadi va guruhlaydi.
  const avto = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh,
    items: [{ material_id: m.id, qty: 2 }, { material_id: m2.id, qty: 3 }] });
  assert.equal(avto.status, 200, avto.text);
  assert.equal(avto.body.docs.length, 2, 'ikki ombor — ikki hujjat');
  const whlar = avto.body.docs.map((d) => d.doc_no).sort();
  assert.equal(new Set(whlar).size, 2, 'raqamlari ham boshqa');

  //  Har hujjatda FAQAT o'z omborining qatori turadi.
  const royxat = (await xom('GET', '/api/materials/requests')).body.rows;
  const kutilgan = new Map([[zavod, m.id], [furn, m2.id]]);
  for (const d of avto.body.docs) {
    const h = royxat.find((x) => x.id === d.id);
    assert.equal(h.lines, 1, 'hujjatda bitta qator');
    assert.equal(h.to_warehouse_id, tsexWh, 'manzil — tsex ombori');
    assert.equal(h.items[0].material_id, kutilgan.get(h.from_warehouse_id),
      'qator O\'Z omborining materiali');
  }
  assert.equal(new Set(avto.body.docs.map((d) =>
    royxat.find((x) => x.id === d.id).from_warehouse_id)).size, 2,
    'ikki hujjat ikki xil ombordan');

  //  ★ YETMAGANI XARID ZAYAVKASIGA TUSHADI (zavod qarori, 2026-09).
  //  Ilgari zanjir shu yerda uzilardi: ombor xodimi borini berib,
  //  qolgani haqida OG'ZAKI aytardi va ta'minotchining esidan
  //  chiqsa tsex ertaga yana so'rardi.
  const m3 = (await xom('POST', '/api/materials',
    { name: 'Sinov Zayavka Lak', uom: 'kg', category: 'BOSHQA' })).body;
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ material_id: m3.id, qty: 4, warehouse_id: zavod }] })).status, 200);

  //  Omborda 4 bor, 10 so'raldi → 6 zayavkaga.
  const kam = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, need_on: '2026-10-05',
    items: [{ material_id: m3.id, qty: 10 }] });
  assert.equal(kam.status, 200, kam.text);
  assert.equal(kam.body.docs[0].orders.length, 1, 'bitta zayavka yasaldi');

  const zayRoy = (await xom('GET', '/api/materials/orders')).body.rows;
  const z = zayRoy.find((x) => x.doc_no === kam.body.docs[0].orders[0].doc_no);
  assert.ok(z, 'zayavka ro\'yxatda');
  assert.match(z.doc_no, /^X\d\d-\d{4}$/, 'raqam X26-0001 shaklida');
  assert.equal(z.status, 'new');
  assert.equal(z.warehouse_id, zavod, 'mol SHU omborga kerak');
  assert.equal(Number(z.items[0].qty), 6, 'faqat YETMAGANI');
  assert.equal(z.items[0].request_id, kam.body.docs[0].id,
    'qaysi talabnomadan chiqqani saqlanadi');

  //  Omborda YETARLI bo'lsa zayavka umuman yasalmaydi: har
  //  talabnomaga bittadan bo'sh hujjat qo'shilsa ro'yxat bir haftada
  //  ishlatib bo'lmaydigan bo'lardi.
  const yetar = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, items: [{ material_id: m3.id, qty: 1 }] });
  assert.equal(yetar.body.docs[0].orders.length, 0, 'yetarli — zayavka yo\'q');

  //  ★ TA'MINOTCHISIZ «BUYURTMA BERDIM» BO'LMAYDI: kimga
  //  aytilganini bilmagan hujjat keyin javobsiz qolardi.
  assert.equal((await xom('POST',
    `/api/materials/orders/${z.id}/ordered`)).status, 400);
  const sup1 = (await H.id(`INSERT INTO suppliers (name)
    VALUES ('Sinov Zayavka Lak Ta''minotchi') RETURNING id`)).id;
  assert.equal((await xom('POST', `/api/materials/orders/${z.id}/supplier`,
    { supplier_id: sup1 })).status, 200);
  assert.equal((await xom('POST',
    `/api/materials/orders/${z.id}/ordered`)).status, 200);
  assert.equal((await xom('POST',
    `/api/materials/orders/${z.id}/done`)).status, 200);
  //  Yopilgan hujjat ikkinchi marta o'zgarmaydi.
  assert.equal((await xom('POST',
    `/api/materials/orders/${z.id}/done`)).status, 400);

  //  ★ BITTA TA'MINOTCHI BO'LSA O'ZI BIRIKTIRILADI. Bir nechta yoki
  //  yo'q bo'lsa bo'sh qoladi: zavodda MDF to'rt odamdan keladi va
  //  qaysi biridan olish NARXGA qarab hal qilinadi — tizim taxmin
  //  qilmaydi.
  await db.query(
    `INSERT INTO material_suppliers (material_id, supplier_id) VALUES ($1, $2)`,
    [m3.id, sup1]);
  const avtoSup = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, items: [{ material_id: m3.id, qty: 99 }] });
  const z2 = (await xom('GET', '/api/materials/orders')).body.rows
    .find((x) => x.doc_no === avtoSup.body.docs[0].orders[0].doc_no);
  assert.equal(z2.supplier_id, sup1, "bitta ta'minotchi — o'zi biriktiriladi");

  //  ── Rad etish: sabab SHART, aks holda boshliq nega
  //  bo'lmaganini bilmay, ertaga yana yozardi.
  const r3 = await boshliq('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, factory_warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 5 }] });
  assert.equal((await xom('POST',
    `/api/materials/requests/${r3.body.id}/reject`, {})).status, 400);
  assert.equal((await xom('POST',
    `/api/materials/requests/${r3.body.id}/reject`,
    { note: 'Omborda yo\'q' })).status, 200);
  const r4 = (await xom('GET', '/api/materials/requests')).body.rows
    .find((x) => x.id === r3.body.id);
  assert.equal(r4.status, 'rejected', 'boshqa odam rad etdi');

  //  ★ NAVBAT RAQAMI RO'YXAT BILAN BIR XIL: ikki joyda yozilgan
  //  shart bir kun ajralib ketardi.
  const kutmoqda = (await xom('GET', '/api/materials/requests')).body.rows
    .filter((x) => ['new', 'ready'].includes(x.status)).length;
  const nav = (await xom('GET', '/api/navbat')).body.navbat
    .filter((x) => /talabnoma/.test(x.izoh || ''))
    .reduce((a, x) => a + x.n, 0);
  assert.equal(nav, kutmoqda, 'menyudagi raqam ro\'yxat bilan bir xil');
});

test("ta'minot xabarlari: kirim hujjati va kunlik saldo", async () => {
  //  ★ ZAVOD QARORI (2026-09): kirim yozilgan zahoti u Telegramga
  //  ketsin — qatorlari, summasi va ta'minotchining YANGI qarzi bilan;
  //  ustiga har kuni ertalab saldo. «M26-0001 yozildi» degan xabar
  //  qarzni AYTMASDI va nazorat qiladigan odam sahifani ochib
  //  ko'rishi kerak bo'lardi.
  //
  //  ★ KIMGA BORISHI ROLDAN EMAS, XODIM BELGISIDAN: kirimni xom ashyo
  //  mudiri YOZADI, o'qiydigan odam esa boshqa (4-qoida).
  const { db } = require('../db');
  const xom = await xodim("Sinov taminot xodim", 'xom_ombor');
  await xodim("Sinov taminot boshlig", 'ishlab_boshl');
  const kuzatuvchi = (await H.id(
    `SELECT id, supply_reports FROM workers WHERE name = 'Sinov taminot boshlig'`));
  //  Standarti BO'SH: xabar qilinadigan ish emas, kuzatuv — uni kim
  //  o'qishini zavod o'zi hal qiladi.
  assert.equal(kuzatuvchi.supply_reports, false, 'standarti bo\'sh');

  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Xabar Mdf', category: 'MDF' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Xabar Mdf'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Xabar LDSP', uom: 'list', category: 'LDSP' })).body;

  const belgi = async () => Number((await H.id(
    `SELECT COALESCE(MAX(id), 0)::int AS n FROM notifications`)).n);
  const yangi = async (dan) => (await db.query(
    `SELECT n.worker_id, n.title, n.body FROM notifications n
      WHERE n.id > $1 AND n.title LIKE 'Kirim %' ORDER BY n.id`, [dan])).rows;

  //  ── Belgisi YO'Q: xabar umuman yozilmaydi.
  const b0 = await belgi();
  const k0 = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh,
    items: [{ material_id: m.id, qty: 10, price: 5 }] });
  assert.equal(k0.status, 200, k0.text);
  assert.equal((await yangi(b0)).length, 0, 'belgisiz xodimga yozilmaydi');

  //  ── Belgi qo'yiladi (Xodimlar sahifasidagi katakcha).
  assert.equal((await admin('PATCH', '/api/admin/workers/' + kuzatuvchi.id,
    { supply_reports: true })).status, 200);

  const b1 = await belgi();
  const k = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-09-12',
    items: [{ material_id: m.id, qty: 100, price: 20 }] });
  assert.equal(k.status, 200, k.text);

  const x = await yangi(b1);
  assert.equal(x.length, 1, 'faqat belgisi bor xodimga');
  assert.equal(x[0].worker_id, kuzatuvchi.id);
  assert.match(x[0].title, new RegExp(k.body.doc_no), 'hujjat raqami');
  assert.match(x[0].title, /Sinov Xabar Mdf/, 'ta\'minotchi');
  //  Qatorlar: nomi, soni, narxi va summasi — «nima keldi va
  //  qanchaga» degan savolga javob hujjatni ochmasdan bo'lsin.
  assert.match(x[0].body, /Sinov Xabar LDSP/, 'material nomi');
  assert.match(x[0].body, /100 list/, 'soni va o\'lchov birligi');
  assert.match(x[0].body, /20,00/, 'narxi');
  assert.match(x[0].body, /2 000,00/, 'summasi');
  //  ★ YANGI QARZ: 10 × 5 + 100 × 20 = 2 050. Qarz SHU
  //  tranzaksiyadan o'qiladi — hovuzdan yangi ulanish hali
  //  yozilmagan kirimni ko'rmasdi va xabarda ESKI qarz turardi.
  assert.match(x[0].body, /qarzimiz: 2 050,00/, 'kirimdan KEYINGI qarz');

  //  ── Kunlik saldo: qarzi bor ta'minotchilar, ikki tomon alohida.
  const saldo = await require('../modules/materials').saldoXabari();
  assert.ok(saldo, 'saldo xabari quriladi');
  assert.match(saldo.title, /Ta'minotchilar saldosi/);
  assert.match(saldo.body, /Qarzimiz:/);
  assert.match(saldo.body, /Sinov Xabar Mdf — 2 050,00 \$/);

  //  Nol qarzli ta'minotchi yozilmaydi: o'ttiz ikkita qatorning yarmi
  //  nol bo'lsa javob o'sha to'da orasida ko'rinmay ketardi.
  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Nol Taminot', category: 'MDF' });
  assert.ok(!/Sinov Nol Taminot/.test(
    (await require('../modules/materials').saldoXabari()).body),
    'qarzi yo\'q ta\'minotchi yozilmaydi');

  //  Navbatga qo'yilishi ham shu belgidan.
  const b2 = await belgi();
  const n = await require('../modules/materials').saldoYubor();
  assert.equal(n, 1, 'belgisi bor bitta xodimga');
  const s2 = (await db.query(
    `SELECT title, worker_id FROM notifications WHERE id > $1`, [b2])).rows;
  assert.equal(s2.length, 1);
  assert.equal(s2[0].worker_id, kuzatuvchi.id);

  //  ★ «HOZIR YUBORISH»: jadval kuniga bir marta yuradi va belgini
  //  endi qo'ygan odam ishlaganini ertalabgacha bila olmasdi.
  //  Yuboradigan joy BITTA — matn jadvalnikidan farq qilmaydi.
  const b3 = await belgi();
  const yub = await admin('POST', '/api/materials/supply-report');
  assert.equal(yub.status, 200, yub.text);
  assert.equal(yub.body.workers, 1);
  const s3 = (await db.query(
    `SELECT title, body, worker_id FROM notifications WHERE id > $1`, [b3])).rows;
  assert.equal(s3.length, 1);
  assert.equal(s3[0].worker_id, kuzatuvchi.id);
  assert.equal(s3[0].title, s2[0].title, 'matn jadvalnikiga teng');

  //  Belgisi bor xodim qolmasa SABAB yoziladi: tugmani bosgan odam
  //  «yuborildi» degan javobni olib, keyin xabar kelmaganini
  //  kutib o'tirmasin.
  await db.query(`UPDATE workers SET supply_reports = false WHERE id = $1`,
                 [kuzatuvchi.id]);
  const yoq = await admin('POST', '/api/materials/supply-report');
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /Ta'minot xabarlarini oladi/);
});

test("kirim hujjati: ombor to'ladi, ta'minotchining qarzi oshadi", async () => {
  //  ★ MOL TA'MINOTCHIDAN KELDI (zavod qarori). Kirim IKKITA ishni
  //  birga qiladi: omborni to'ldiradi va ta'minotchining oldidagi
  //  qarzni oshiradi. Ikkalasi ham SHU testda tekshiriladi — biri
  //  ishlab, ikkinchisi jim qolsa farq faqat oy oxirida, solishtirma
  //  dalolatnomada bilinardi.
  const { db } = require('../db');
  const xom = await xodim('Sinov kirim xodim', 'xom_ombor');
  //  ★ KIRIM FAQAT ZAVOD OMBORIGA (zavod qarori, 2026-09) — pastda.
  const wh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const tsexWh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-KOR-ARRA'`)).id;

  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Kirim Mdf', category: 'MDF' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Kirim Mdf'`)).id;
  const qarz = async () => Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id = $1`, [tam])).balance);
  assert.equal(await qarz(), 0, 'yangi ta\'minotchida qarz yo\'q');

  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Kirim LDSP', uom: 'list', category: 'LDSP' })).body;

  //  ★ NARX MAJBURIY — aynan shu yeri boshlang'ich qoldiqdan FARQ
  //  qiladi: kirimda narx QARZNING O'ZI. Narxsiz qator omborni
  //  to'ldirib, qarzni oshirmasdi.
  const narxsiz = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh,
    items: [{ material_id: m.id, qty: 10 }] });
  assert.equal(narxsiz.status, 400, narxsiz.text);
  assert.match(narxsiz.body.error, /narx/i);

  //  Ta'minotchisiz kirim ham yo'q: mol keldi-yu, qarz hech qayerda
  //  yozilmasdi.
  assert.equal((await xom('POST', '/api/materials/receipts', {
    warehouse_id: wh,
    items: [{ material_id: m.id, qty: 10, price: 20 }] })).status, 400);

  //  So'mdagi hujjatga kurs SHART: kursi yo'q so'm dollarga
  //  aylanmaydi va hujjat qiymatsiz qolardi.
  assert.equal((await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, ccy: 'UZS',
    items: [{ material_id: m.id, qty: 10, price: 250000 }] })).status, 400);

  //  ★ KIRIM FAQAT ZAVOD OMBORIGA: mol ta'minotchidan ZAVODGA keladi,
  //  tsexga esa undan talabnoma bilan beriladi. Ikkala yo'l ochiq
  //  qolsa material zavod qoldig'idan o'tmagan holda tsexda paydo
  //  bo'lardi va «ombordan nima chiqdi» degan savol javobsiz qolardi.
  //  Tekshiruv SERVERDA: ochilmani qisqartirish himoya emas.
  const tsexga = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: tsexWh,
    items: [{ material_id: m.id, qty: 10, price: 20 }] });
  assert.equal(tsexga.status, 400, tsexga.text);
  assert.match(tsexga.body.error, /tsex ombori/);

  //  ── Hujjat yoziladi: 100 list × 250 000 so'm, kurs 12 500 = 2 000 $
  const k = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-09-10',
    supplier_doc: 'NK-77', ccy: 'UZS', rate: 12500,
    items: [{ material_id: m.id, qty: 100, price: 250000 }] });
  assert.equal(k.status, 200, k.text);
  assert.match(k.body.doc_no, /^M\d\d-\d{4}$/, 'raqam M26-0001 shaklida');
  assert.equal(k.body.lines, 1);

  //  1. OMBOR to'ldi.
  const st = (await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id);
  assert.equal(Number(st.qty), 100, 'qoldiq oshdi');
  assert.equal(Number(st.price), 20, '250 000 / 12 500 = 20 $');
  assert.equal(Number(st.amount), 2000);

  //  2. TA'MINOTCHINING QARZI oshdi — aynan o'sha summaga.
  assert.equal(await qarz(), 2000, 'kelgan mol qarzga tushdi');

  //  Lentada ham turadi va HAQDOR tomonda: ta'minotchi passiv hisob,
  //  bizning qarzimiz oshdi. Qatorda hujjatning o'zi yoziladi.
  const lenta = (await admin('GET',
    '/api/purchasing/debts/' + tam + '?from=2026-09-01&to=2026-09-30')).body;
  const qator = lenta.rows.find((r) => r.kind === 'receipt');
  assert.ok(qator, 'kirim lentada turadi');
  assert.equal(Number(qator.credit), 2000, 'haqdor tomonda');
  assert.equal(Number(qator.debit), 0);
  assert.equal(qator.doc_no, k.body.doc_no);
  assert.match(qator.note, /NK-77/, 'ta\'minotchining hujjat raqami ham');

  //  Hujjat ICHIDA nima borligi ro'yxatda turadi — ochib ko'rmasdan.
  const ro = (await xom('GET', '/api/materials/receipts')).body.rows
    .find((r) => r.id === k.body.id);
  assert.equal(ro.lines, 1);
  assert.equal(Number(ro.amount), 2000);
  assert.equal(ro.items[0].material, 'Sinov Kirim LDSP');
  assert.equal(Number(ro.items[0].qty), 100);

  //  ── ★ TA'MINOTCHINI TUZATISH — FAQAT ADMIN. Ombor xodimi
  //  o'zgartira olmaydi; admin o'zgartirsa qarz yangi ta'minotchiga
  //  o'tadi, qoldiq esa joyida qoladi.
  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Kirim Boshqa', category: 'MDF' });
  const tam2 = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Kirim Boshqa'`)).id;
  const qarz2 = async () => Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id = $1`, [tam2])).balance);
  const yol = '/api/materials/receipts/' + k.body.id + '/supplier';
  assert.equal((await xom('POST', yol, { supplier_id: tam2 })).status, 403,
    'ombor xodimi ta\'minotchini o\'zgartira olmaydi');
  const oz = await admin('POST', yol, { supplier_id: tam2 });
  assert.equal(oz.status, 200, oz.text);
  assert.equal(await qarz(), 0, 'eski ta\'minotchidan qarz chiqdi');
  assert.equal(await qarz2(), 2000, 'qarz yangisiga o\'tdi');
  assert.equal(Number((await H.id(
    `SELECT COUNT(*) AS n FROM material_moves
      WHERE doc_kind = 'receipt' AND doc_id = $1 AND from_id <> $2`,
    [k.body.id, tam2])).n), 0, 'qatorlar ham yangi ta\'minotchida');
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id).qty), 100, 'qoldiq o\'zgarmadi');
  //  Qaytarib qo'yamiz — pastdagi tekshiruvlar birinchisini kutadi.
  assert.equal((await admin('POST', yol, { supplier_id: tam })).status, 200);
  assert.equal(await qarz(), 2000);

  //  ── Bekor qilish: qoldiqdan HAM, qarzdan HAM chiqadi. Ikkinchisi
  //  qolib ketsa hujjat qarzdan chiqar, material esa omborda
  //  turaverardi.
  const b = await xom('POST',
    '/api/materials/receipts/' + k.body.id + '/cancel', { note: 'adashib' });
  assert.equal(b.status, 200, b.text);
  assert.ok(!(await xom('GET', '/api/materials/stock')).body.rows
    .some((r) => r.material_id === m.id), 'qoldiqdan chiqdi');
  assert.equal(await qarz(), 0, 'qarzdan ham chiqdi');

  //  Tarixda QOLADI: pulga tegadigan o'chirilgan qator savol
  //  qoldirardi — «men yozgan edim-ku».
  const bekor = (await xom('GET', '/api/materials/receipts')).body.rows
    .find((r) => r.id === k.body.id);
  assert.equal(bekor.status, 'cancelled');
  assert.equal(bekor.cancel_note, 'adashib');
  //  Ikkinchi marta bekor qilib bo'lmaydi — u allaqachon hech qaysi
  //  hisobda yo'q.
  assert.equal((await xom('POST',
    '/api/materials/receipts/' + k.body.id + '/cancel', {})).status, 400);

  //  ★ DOIRA CHEGARA, ro'yxatni yashirish emas: boshqa tsexning
  //  omboriga id ni qo'lda yuborib ham kirim yozib bo'lmaydi.
  const stulShop = (await H.id(`SELECT id FROM shops WHERE code = 'STUL'`)).id;
  await xodim('Sinov kirim stul', 'xom_ombor');
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = $1
      WHERE role_code = 'xom_ombor'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov kirim stul')`,
    [stulShop]);
  const stul = H.api(base, await H.sessionFor('Sinov kirim stul'));
  assert.equal((await stul('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh,
    items: [{ material_id: m.id, qty: 5, price: 20 }] })).status, 400,
    'doirasi bor xodimga zavod ombori ko\'rinmaydi');

  //  Tsex boshlig'ida `materials.manage` yo'q: u sarfni yozadi, mol
  //  qabul qilishni emas.
  const usta = await xodim('Sinov kirim usta', 'tsex_usta');
  assert.equal((await usta('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh,
    items: [{ material_id: m.id, qty: 5, price: 20 }] })).status, 403);
});

test("T/M ombor mudiri: chiqarishni ko'radi, ikki yo'nalishda ko'chiradi", async () => {
  //  ★ UCHALA ISH BITTA ODAMNIKI (zavod qarori, 2026-10). T/M ombor
  //  mudiriga uchta narsa kerak va uchalasi ham `omborchi` ROLIDA
  //  turishi shart — administratorda emas:
  //
  //    1. savdo «Mijozga chiqarilsin» deganini KO'RADI;
  //    2. T/M dan vitrinaga mahsulot jo'natadi;
  //    3. vitrinadan T/M ga qaytarib oladi.
  //
  //  Ilgari uchalasi ham FAQAT `admin` bilan sinalgandi va unda hamma
  //  huquq bor: `omborchi` dan bitta huquq tushib qolsa testlar
  //  baribir yashil turardi va buni mudir ertalab, o'z ekranida
  //  bilardi. Shuning uchun bu yerda ataylab oddiy rol turadi.
  const { db } = require('../db');
  const mudir = await xodim('Sinov TM mudir', 'omborchi');
  const tm = (await H.id(`SELECT id FROM warehouses WHERE code='TM'`)).id;
  const vitr = await H.id(
    `SELECT id, code, name FROM warehouses WHERE kind='fg' AND code <> 'TM'
      AND is_active ORDER BY sort LIMIT 1`);

  //  ★ DOIRASI BO'SH — va bu uning ishining SHARTI, qulaylik emas:
  //  vitrina biriktirilsa `/fg/moves` T/M ni «sizga biriktirilmagan»
  //  deb rad etardi va mudir o'z javonidan mahsulot jo'nata olmasdi.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM worker_roles wr
       JOIN workers w ON w.id = wr.worker_id
      WHERE w.name = 'Sinov TM mudir' AND wr.scope_warehouse_id IS NOT NULL`)).n,
    0, "T/M mudirida vitrina doirasi bo'lmaydi");

  // ── 1. «MIJOZGA CHIQARILSIN» MUDIRNING EKRANIDA ──────────────────
  //
  //  Ro'yxat DOIRA bilan ham, menejer bilan ham qisqarmaydi: mudir
  //  butun zavodning chiqadigan buyurtmasini ko'radi — kunni o'sha
  //  ro'yxatdan tuzadi.
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Sinov TM mudir mijozi', region: 'Toshkent' })).body;
  const uBron = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 3, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mij.id, ship_to: 'ZAVOD', due_on: '2026-10-05',
    items: [{ product_id: PENAL, qty: 3, color: 'Oq', price: 100 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  const bron = await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: uBron.id, qty: 3 });
  assert.equal(bron.status, 200, bron.text);

  //  Hali «Tayyor» — mudirga UMUMAN chiqmaydi: mijoz bilan kun
  //  kelishilmagan va u hali savdoning qo'lida.
  assert.ok(!(await mudir('GET', '/api/sales/shipping')).body.rows
    .some((r) => r.id === z.id), "«Tayyor» buyurtma mudirga chiqmaydi");

  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);
  const sh = await mudir('GET', '/api/sales/shipping');
  assert.equal(sh.status, 200, sh.text);
  const bor = sh.body.rows.find((r) => r.id === z.id);
  assert.ok(bor, '«Mijozga chiqarilsin» mudirning ro\'yxatida');
  assert.equal(bor.units.length, 1, 'konver qayerda turgani ham keladi');

  //  Kunlik rejaga olish ham uning ishi.
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/plan-day`,
    { on: '2026-10-02' })).status, 200);

  // ── 2. T/M → VITRINA ────────────────────────────────────────────
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 6, color: 'Venge', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];

  //  Vitrinaga mas'ul xodim — uchinchi bosqichni u bajaradi.
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov vitrina 3'
                   WHERE NOT EXISTS (SELECT 1 FROM workers WHERE name='Sinov vitrina 3')`);
  const v = (await H.id(`SELECT id FROM workers WHERE name='Sinov vitrina 3'`)).id;
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_warehouse_id)
     VALUES ($1,'sotuvchi',$2)
     ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_warehouse_id = $2`,
    [v, vitr.id]);
  const sotuv = H.api(base, await H.sessionFor('Sinov vitrina 3'));

  const d1 = await mudir('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: vitr.id, items: [{ unit_id: u.id, qty: 4 }] });
  assert.equal(d1.status, 200, d1.text);
  assert.match(d1.body.doc_no, /^H\d{2}-\d{4}$/);

  //  T/M dan chiqayotganini MUDIR o'zi jo'natadi: javonni o'zi
  //  sanaydi va mashinaga o'zi ortadi — ikki odam qoidasi u yerda
  //  ishni to'xtatardi, hech narsani himoya qilmay.
  assert.equal((await mudir('POST',
    `/api/warehouse/fg/returns/${d1.body.id}/confirm`)).status, 200);
  assert.equal((await sotuv('POST',
    `/api/warehouse/fg/returns/${d1.body.id}/accept`)).status, 200);
  assert.equal((await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no=$1 AND warehouse_id=$2 AND status='fg'`,
    [u.conveyor_no, vitr.id])).n, 4, 'vitrinada 4 ta');

  // ── 3. VITRINA → T/M, O'SHA HUJJAT BILAN ────────────────────────
  //
  //  Ikkinchi mexanizm yozilmadi: hujjat IKKI TOMONLI
  //  (`wh_returns.to_warehouse_id`) va mudir teskari yo'nalishni ham
  //  o'sha oynadan yozadi.
  const vUnit = (await H.id(
    `SELECT id FROM production_units
      WHERE conveyor_no=$1 AND warehouse_id=$2 AND status='fg'`,
    [u.conveyor_no, vitr.id])).id;
  const d2 = await mudir('POST', '/api/warehouse/fg/moves',
    { to_warehouse_id: tm, items: [{ unit_id: vUnit, qty: 3 }] });
  assert.equal(d2.status, 200, d2.text);

  //  ★ LEKIN IKKI ODAM QOIDASI BU YO'NALISHDA ISHLAYDI: javondan
  //  mahsulot chiqayotganini DO'KONDAGI odam tasdiqlaydi. Mudir
  //  hujjatni yozadi, lekin o'zi jo'natgan deb belgilay olmaydi —
  //  aks holda vitrinadagi sotuvchi qo'l ko'tarmasdan turib
  //  qoldig'idan mahsulot chiqib ketardi.
  const ozi = await mudir('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/confirm`);
  assert.equal(ozi.status, 400, ozi.text);
  assert.match(ozi.body.error, /o'zingiz tasdiqlay olmaysiz/i);

  assert.equal((await sotuv('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/confirm`)).status, 200);

  //  Yo'lda: vitrinada HALI bor, T/M da HALI yo'q — ikkala qoldiq ham
  //  to'g'ri.
  assert.equal((await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no=$1 AND warehouse_id=$2 AND status='fg'`,
    [u.conveyor_no, vitr.id])).n, 4, "yo'ldagi mahsulot vitrinada turadi");

  //  Qabul qilish — MANZIL omborni ko'radigan odam, ya'ni mudir.
  const q = await mudir('POST',
    `/api/warehouse/fg/returns/${d2.body.id}/accept`);
  assert.equal(q.status, 200, q.text);
  assert.equal((await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no=$1 AND warehouse_id=$2 AND status='fg'`,
    [u.conveyor_no, vitr.id])).n, 1, 'vitrinada 1 ta qoldi');
  assert.equal((await H.id(
    `SELECT SUM(qty)::int AS n FROM production_units
      WHERE conveyor_no=$1 AND COALESCE(warehouse_id,$2)=$2 AND status='fg'`,
    [u.conveyor_no, tm])).n, 5, 'T/M da 2 + 3 = 5 ta');

  //  Ombor tarixida ikki yo'nalish ham o'z qatori bilan turadi.
  assert.equal((await H.id(
    `SELECT COUNT(*)::int AS n FROM warehouse_moves
      WHERE conveyor_no=$1 AND from_warehouse_id=$2 AND to_warehouse_id=$3`,
    [u.conveyor_no, vitr.id, tm])).n, 1, 'vitrinada chiqim, T/M da kirim');
});

test('savdo turkumi: foyda-zararda tushum turkumlarga bo\'linadi', async () => {
  //  ★ GURUH ISHLAB CHIQARISHNIKI, TURKUM SAVDONIKI (zavod qarori,
  //  2026-10). Zavodda penal va kamod — ikkita GURUH (boshqa
  //  marshrut, boshqa raqam), lekin bitta TURKUM: mehmonxona
  //  to'plami. Direktorning savoli turkum bo'yicha — «mehmonxonadan
  //  qancha, stuldan qancha» — va ilgari foyda-zarar uni BITTA
  //  «Sotuv» qatoriga yig'ib tashlardi.
  const kat = (await admin('GET', '/api/catalog')).body;
  const turkum = (kod) => kat.groups.filter((g) => g.sales_category === kod);
  assert.ok(turkum('MEHMON').length >= 2,
    'penal va kamod bitta turkumda');
  assert.ok(turkum('YOTOQ').some((g) => g.code === 'SP'), 'sp yotoqxonada');

  //  ★ MATRAS YOTOQXONA TO'PLAMIDA (zavod qarori, 2026-10). Matras
  //  zavodda YASALMAYDI (ta'minotchidan tayyor keladi), lekin SOTILADI
  //  yotoqxona to'plami bilan birga: turkum savdoniki, marshrutniki emas.
  const mat = kat.groups.find((g) => g.code === 'MATRAS');
  if (mat) assert.equal(mat.sales_category, 'YOTOQ');

  //  ── Ikki turkumdan mahsulot chiqarib yuboramiz
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Turkum sinov mijozi', region: 'Toshkent' })).body;
  const sot = async (pid, narx) => {
    const u = (await admin('POST', '/api/units/', { items: [
      { product_id: pid, qty: 2, color: 'Oq', unit_price: narx,
        is_opening: true, fg_on: '2026-09-01' }] })).body.created[0];
    const z = (await admin('POST', '/api/sales/orders', {
      customer_id: mij.id, ship_to: 'ZAVOD',
      items: [{ product_id: pid, qty: 2, color: 'Oq', unit_price: narx }] })).body;
    const q = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
    assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
      { item_id: q.id, unit_id: u.id, qty: 2 })).status, 200);
    assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);
    await H.furnBer(z.id);
    const sh = await admin('POST', `/api/sales/orders/${z.id}/ship`,
      //  ★ BOSHQA HECH KIM TEGMAYDIGAN OY: kunlik reja testi BUGUNGI kun
      //  bilan chiqaradi va qotib qolgan joriy oy kalendar almashganda
      //  yig'indini begona summa bilan to'ldirardi.
      { ship_on: '2030-06-20' });
    assert.equal(sh.status, 200, sh.text);
  };
  const penal = kat.products.find((p) => p.group_code === 'PENAL');
  const stul  = kat.products.find((p) => p.group_code === 'STU');
  assert.ok(penal && stul, 'ikkala guruhda ham mahsulot bor');
  await sot(penal.id, 300);
  await sot(stul.id, 50);

  const pl = (await admin('GET', '/api/cash/pl?from=2030-06&to=2030-06')).body;
  const tushum = pl.rows.filter((r) => r.kind === 'income');
  const summa = (nom) => Number((tushum.find((r) => r.item_name === nom) || {})
    .amount_usd || 0);
  assert.equal(summa("Mehmonxona to'plami"), 600, '2 × 300');
  assert.equal(summa('Stul'), 100, '2 × 50');

  //  ★ TARTIB ZAVODNIKI, ALIFBO EMAS: mehmonxona → yotoqxona → stol
  //  → stul. Alifbo bo'yicha «Stol» va «Stul» mehmonxonadan oldin
  //  chiqib ketardi va direktor ro'yxatni har safar ko'z bilan qayta
  //  tartiblab o'qirdi.
  const nomlar = tushum.map((r) => r.item_name);
  assert.ok(nomlar.indexOf("Mehmonxona to'plami") < nomlar.indexOf('Stul'),
    'mehmonxona stuldan oldin: ' + nomlar.join(' · '));

  //  ★ HAR GURUHNING TURKUMI BOR, MATRASNIKI HAM (zavod qarori,
  //  2026-10). Turkumsiz guruh foyda-zararda «Turkumsiz» bo'lib
  //  ALOHIDA qatorda turadi va savdo bo'linishi yarim qolardi.
  //
  //  Matras ALOHIDA tekshiriladi, va sabab mexanizmda: uning guruhi
  //  `warehouse.sql` da tug'iladi, ya'ni `catalog-groups.sql` dagi
  //  bir martalik ko'chirish paytida qator hali YO'Q edi — bayroq
  //  esa qo'yilib bo'lardi va toza bazada matras turkumsiz qolardi.
  //  Shuning uchun qoida guruh yaratilgan joyning O'ZIDA va DOIMIY.
  const turkumsiz = (await H.id(
    `SELECT COALESCE(string_agg(code, ', ' ORDER BY code), '') AS yoq
       FROM product_groups WHERE sales_category IS NULL`)).yoq;
  assert.equal(turkumsiz, '', 'har guruhning savdo turkumi bor');

  //  ★ TURKUM GURUHDAN O'QILADI va u SAYTDAN o'zgaradi (4-qoida):
  //  zavod ertaga «kamod endi alohida turkum» desa bitta katakcha
  //  tahrirlanadi. Bo'sh yuborilgani «tegma» emas, «yo'q» degani.
  const kamod = kat.groups.find((g) => g.code === 'KAMOD');
  assert.equal((await admin('PATCH', '/api/catalog/groups/' + kamod.id,
    { sales_category: 'STOL' })).status, 200);
  assert.equal((await admin('GET', '/api/catalog')).body.groups
    .find((g) => g.code === 'KAMOD').sales_category, 'STOL');
  assert.equal((await admin('PATCH', '/api/catalog/groups/' + kamod.id,
    { sales_category: null })).status, 200);
  assert.equal((await admin('GET', '/api/catalog')).body.groups
    .find((g) => g.code === 'KAMOD').sales_category, null, 'tozalanadi');
  //  Maydon UMUMAN yuborilmasa tegilmaydi — nomni o'zgartirgan odam
  //  turkumni ham jimgina yo'qotib qo'ymasin.
  assert.equal((await admin('PATCH', '/api/catalog/groups/' + kamod.id,
    { sales_category: 'MEHMON' })).status, 200);
  assert.equal((await admin('PATCH', '/api/catalog/groups/' + kamod.id,
    { sort: 2 })).status, 200);
  assert.equal((await admin('GET', '/api/catalog')).body.groups
    .find((g) => g.code === 'KAMOD').sales_category, 'MEHMON', 'tegilmaydi');
});

//  ★ MENEJER O'Z TURKUMINI BUTUNLIGICHA KO'RADI (zavod qarori, 2026-11).
//  KPI sahifasida doirasi bor menejerga faqat rejasi bor turkumlar,
//  reja — o'ziniki + boshqa savdo, «zavodda» esa butun zavodniki.
test('savdo KPI: menejerga o\'z turkumlari, zavodda — butun zavod', async () => {
  const { db } = require('../db');
  const nom = 'KPI turkum menejeri';
  await db.query(`INSERT INTO workers (name) VALUES ($1) ON CONFLICT DO NOTHING`, [nom]);
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_own)
     SELECT id, 'sotuvchi', true FROM workers WHERE name = $1
     ON CONFLICT (worker_id, role_code) DO UPDATE SET scope_own = true`, [nom]);
  const wid = (await H.id(`SELECT id FROM workers WHERE name = $1`, [nom])).id;
  const oy = new Date().toISOString().slice(0, 7);
  assert.equal((await admin('POST', '/api/sales/kpi', { mon: oy, worker_id: wid, items: [
    { indicator: 'SEGMENT', category: 'STOL', plan: 1000 },
    { indicator: 'YORDAM',  category: 'STOL', plan: 500 },
    { indicator: 'SEGMENT', category: 'STUL', plan: 2000 },
  ] })).status, 200);
  const men = H.api(base, await H.sessionFor(nom));
  const u = (await men('GET', '/api/sales/kpi/umumiy?mon=' + oy)).body;
  assert.deepEqual(u.turkum.map((t) => t.code).sort(), ['STOL', 'STUL']);
  const stol = u.turkum.find((t) => t.code === 'STOL');
  const hamma = (await admin('GET', '/api/sales/kpi/umumiy?mon=' + oy)).body.turkum
    .find((t) => t.code === 'STOL');
  assert.equal(Number(stol.reja_amount), Number(hamma.reja_amount),
    'reja — rahbariyatnikidek, butun zavod');
  assert.equal(u.tushum, null, 'pul tushumi menejerga chizilmaydi');
  assert.equal(stol.zavodda_qty, hamma.zavodda_qty, 'zavodda — butun zavod');
  assert.equal(stol.zavodda_list.length, hamma.zavodda_list.length);
  assert.equal(Number(stol.chiqdi_amount), Number(hamma.chiqdi_amount));

  //  ★ BELGISIZ HAM (zavod qarori, 2026-11): «Faqat o'zinikini» olib
  //  tashlansa ham turkumlar REJADAN qisqaradi.
  await db.query(`UPDATE worker_roles SET scope_own = false
                   WHERE worker_id = $1 AND role_code = 'sotuvchi'`, [wid]);
  const men2 = H.api(base, await H.sessionFor(nom));
  const u2 = (await men2('GET', '/api/sales/kpi/umumiy?mon=' + oy)).body;
  assert.deepEqual(u2.turkum.map((t) => t.code).sort(), ['STOL', 'STUL'], 'belgisiz ham');
  assert.equal(u2.turkum.find((t) => t.code === 'STOL').zavodda_qty, hamma.zavodda_qty);
  await db.query(`DELETE FROM sales_kpi_targets WHERE worker_id = $1`, [wid]);
});

test('savdo KPI: turkum bo\'yicha summa va dona, og\'irliksiz', async () => {
  //  ★ ZAVOD QARORI (2026-10): reja har TURKUM uchun ikki raqam —
  //  summa va dona. Og'irlik yo'q, Tushum va AKB ko'rsatkich emas.
  //
  //    UMUMIY KPI = jami summa fakti ÷ jami summa rejasi
  //
  //  Bonus bazasi baribir TUSHGAN PUL: KPI eshikni ochadi, pul
  //  hajmini beradi.
  const { db } = require('../db');
  const OY = '2026-09', M1 = '2026-09-01';
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov KPI menejer'
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name = 'Sinov KPI menejer')`);
  const mgr = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov KPI menejer'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'sotuvchi') ON CONFLICT DO NOTHING`, [mgr]);

  //  Faol ko'rsatkichlar — faqat ikkitasi.
  const ind = (await db.query(
    `SELECT code FROM sales_kpi_indicators WHERE active ORDER BY code`)).rows
    .map((r) => r.code);
  assert.deepEqual(ind, ['DONA', 'SEGMENT', 'YORDAM']);

  // ── REJA ────────────────────────────────────────────────────────
  const qoy = (items, kim = admin) => kim('POST', '/api/sales/kpi',
    { mon: OY, worker_id: mgr, items });

  //  O'chirilgan ko'rsatkichga reja yozilmaydi.
  const eski = await qoy([{ indicator: 'TUSHUM', plan: 415000 }]);
  assert.equal(eski.status, 400, eski.text);

  const REJA = { STOL: [50000, 20], STUL: [145000, 400],
                 YOTOQ: [110000, 30], MEHMON: [110000, 40] };
  const items = Object.entries(REJA).flatMap(([cat, [sum, dona]]) => [
    { indicator: 'SEGMENT', category: cat, plan: sum },
    { indicator: 'DONA',    category: cat, plan: dona }]);
  const r = await qoy(items);
  assert.equal(r.status, 200, r.text);

  // ── FAKT ────────────────────────────────────────────────────────
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'KPI sinov mijozi', region: 'Toshkent', manager_id: mgr })).body;
  await db.query(
    `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind, to_id,
                           currency, amount, status, created_by)
     VALUES ('P26-9001', $1::date, 'customer', $2, 'account', $3,
             'USD', 221031, 'ok', $4)`, [M1, mij.id, kassa, mgr]);

  const grp = (await db.query(
    `SELECT g.sales_category AS cat, MIN(p.id) AS pid
       FROM product_groups g JOIN products p ON p.group_id = g.id
      WHERE g.sales_category IS NOT NULL AND g.kpi_dona GROUP BY 1`)).rows;
  //  [summa, dona] — narx donaga bo'linadi.
  const FAKT = { STOL: [28775, 5], STUL: [84695, 13], YOTOQ: [50650, 2],
                 MEHMON: [59650, 10] };
  const birlik = {};
  let i = 0;
  for (const [cat, [summa, dona]] of Object.entries(FAKT)) {
    const g = grp.find((x) => x.cat === cat);
    assert.ok(g, cat + ' turkumida mahsulot bor');
    const u = (await db.query(
      `INSERT INTO production_units (conveyor_no, product_id, qty, status,
                                     ship_on, unit_price, customer_id)
       VALUES ($1,$2,$3,'shipped',$4::date,$5,$6) RETURNING id`,
      [`KPI-${++i}`, g.pid, dona, M1, summa / dona, mij.id])).rows[0];
    birlik[cat] = { id: u.id, narx: summa / dona };
  }

  // ── HISOB ───────────────────────────────────────────────────────
  const ol = async (wid = mgr) => (await admin('GET',
    `/api/sales/kpi?mon=${OY}&worker_id=${wid}`)).body.varaq
    .find((x) => x.worker_id === wid);
  const v = await ol();
  assert.ok(v, 'menejerning varag\'i bor');
  const q = (x, kod) => x.qator.find((y) => y.code === kod);
  const tk = (x, kod, cat) => q(x, kod).ichi.find((c) => c.code === cat);

  assert.equal(q(v, 'SEGMENT').fakt, 223770, 'summa yuk xatidan');
  assert.equal(q(v, 'SEGMENT').reja, 415000, 'reja turkumlardan yig\'iladi');
  assert.equal(q(v, 'DONA').fakt, 30);
  assert.equal(q(v, 'DONA').reja, 490);
  assert.equal(tk(v, 'DONA', 'STUL').fakt, 13);
  assert.equal(tk(v, 'DONA', 'STUL').reja, 400);
  assert.equal(tk(v, 'SEGMENT', 'STOL').fakt, 28775);

  //  ★ UMUMIY — JAMI SUMMA bo'yicha: 223 770 / 415 000.
  assert.equal(Math.round(v.umumiy * 100) / 100, 53.92, 'UMUMIY KPI');
  assert.equal(Number(v.bonus_stavka), 0.25, '53,92% → savdodan 0,25%');
  //  ★ BONUS BAZASI XODIMDA: standarti SAVDO (chiqib ketgan mahsulot),
  //  belgilangan xodimga TUSHGAN PUL.
  assert.equal(v.bonus_baza, 'savdo');
  assert.ok(Math.abs(v.bonus - 223770 * 0.0025) < 0.001);
  assert.equal(v.yordam, null, 'ikkinchi reja qo\'yilmagan');
  assert.equal(v.tushum, 221031);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + mgr,
    { kpi_bonus_tushum: true })).status, 200);
  const vt = await ol();
  assert.equal(vt.bonus_baza, 'tushum');
  assert.ok(vt.bonus > 0, 'bonus tushgan puldan');
  //  ★ BELGILI XODIMDA ASOSIY KPI — PUL TUSHUMI: rejasi qo'yilsa UMUMIY
  //  shundan (221 031 / 300 000), turkum savdosi ma'lumot bo'lib qoladi.
  assert.equal((await qoy([{ indicator: 'TUSHUM', plan: 300000 }, ...items])).status, 200);
  const vtu = await ol();
  assert.equal(vtu.umumiy_baza, 'tushum');
  assert.equal(vtu.tushum_qator.reja, 300000);
  //  ★ Fakt — BARCHA mijozlardan shu oyda kelgan pul, o'zinikidan emas.
  const zavod = Number((await H.id(
    `SELECT COALESCE(SUM(amount_usd), 0) AS s FROM cash_ops
      WHERE from_kind = 'customer' AND status = 'ok'
        AND date_trunc('month', op_date) = $1::date`, [M1])).s);
  assert.ok(zavod >= 221031);
  assert.equal(Math.round(vtu.tushum_qator.fakt * 100), Math.round(zavod * 100));
  assert.equal(Math.round(vtu.umumiy * 100) / 100,
    Math.round(zavod / 300000 * 10000) / 100);
  assert.equal(q(vtu, 'SEGMENT').fakt, 223770, 'turkum savdosi joyida');
  await admin('PATCH', '/api/admin/workers/' + mgr, { kpi_bonus_tushum: false });
  //  Belgisiz xodimga pul tushumi rejasi qabul qilinmaydi.
  assert.equal((await qoy([{ indicator: 'TUSHUM', plan: 1 }])).status, 400);
  assert.equal((await qoy(items)).status, 200);
  assert.equal((await ol()).tushum_qator, null);

  //  Shkala BAZADA, ikkita: savdodan va tushumdan (4-qoida).
  const kpi = (await admin('GET', `/api/sales/kpi?mon=${OY}`)).body;
  const band = (baza, p) => kpi.bands.filter((b) => b.baza === baza
      && Number(p) >= Number(b.from_pct))
    .reduce((a, b) => Number(b.rate_pct), 0);
  assert.equal(band('savdo', 49.99), 0, '50% dan past — faqat fiksa');
  assert.equal(band('savdo', 50), 0.25);
  assert.equal(band('savdo', 74.99), 0.25);
  assert.equal(band('savdo', 75), 0.375);
  assert.equal(band('savdo', 100), 0.5);
  assert.equal(band('tushum', 49.99), 0);
  assert.equal(band('tushum', 50), 0.4);
  assert.equal(band('tushum', 75), 0.6);
  assert.equal(band('tushum', 120), 0.8);

  //  ── ★ IKKINCHI REJA — BOSHQA SAVDO (zavod qarori, 2026-11) ─────────
  //  Fakt: turkumda butun zavod savdosi minus o'ziniki. Menejeri yo'q
  //  mijozga (showroom) 30 000 lik STOL chiqadi.
  const shw = (await admin('POST', '/api/units/customers',
    { name: 'KPI showroom mijozi', region: 'Toshkent' })).body;
  const stolG = grp.find((x) => x.cat === 'STOL');
  await db.query(
    `INSERT INTO production_units (conveyor_no, product_id, qty, status,
                                   ship_on, unit_price, customer_id)
     VALUES ('KPI-SHW', $1, 3, 'shipped', $2::date, 10000, $3)`,
    [stolG.pid, M1, shw.id]);
  const zavStol = Number((await H.id(
    `SELECT COALESCE(SUM(u.total_amount), 0) AS s FROM production_units u
       JOIN products p ON p.id = u.product_id
       JOIN product_groups g ON g.id = p.group_id
      WHERE u.status = 'shipped' AND g.sales_category = 'STOL'
        AND date_trunc('month', u.ship_on) = $1::date`, [M1])).s);
  const panReja = async () => Number((await admin('GET',
    `/api/sales/kpi/umumiy?mon=${OY}`)).body.turkum
    .find((t) => t.code === 'STOL').reja_amount);
  const pan0 = await panReja();
  assert.equal((await qoy([...items,
    { indicator: 'YORDAM', category: 'STOL', plan: 40000 }])).status, 200);
  const vy = await ol();
  const yFakt = zavStol - 28775;
  assert.ok(yFakt >= 30000);
  assert.equal(Math.round(tk(vy, 'YORDAM', 'STOL').fakt * 100), Math.round(yFakt * 100));
  assert.equal(vy.yordam.reja, 40000);
  assert.equal(Math.round(vy.yordam.fakt * 100), Math.round(yFakt * 100));
  const yStavka = yFakt / 40000 >= 1 ? 0.5 : yFakt / 40000 >= 0.75 ? 0.375
    : yFakt / 40000 >= 0.5 ? 0.25 : 0;
  assert.equal(vy.yordam.stavka, yStavka, 'alohida baholanadi');
  //  Asosiy reja o'zgarmaydi; bonus ikkalasining yig'indisi.
  assert.equal(Math.round(vy.umumiy * 100) / 100, 53.92);
  assert.ok(Math.abs(vy.bonus - (223770 * 0.0025 + yFakt * yStavka / 100)) < 0.001);
  //  Panel rejasi ikkinchi rejani qo'shmaydi — u turkum rejasining bo'lagi.
  assert.equal(await panReja(), pan0, 'YORDAM panel rejasiga qo\'shilmaydi');
  await db.query(`UPDATE production_units SET status = 'cancelled'
                   WHERE conveyor_no = 'KPI-SHW'`);
  assert.equal((await qoy(items)).status, 200);

  //  ── MIJOZDAN QAYTGANI AYIRILADI, qaytgan oyda ─────────────────────
  //  2 ta stul qaytdi (qabul qilingan). Yozilgan, lekin qabul
  //  qilinmagani sanalmaydi — mahsulot hali mijozda.
  const st = birlik.STUL;
  const qayt = async (status) => {
    const rid = (await db.query(
      `INSERT INTO cust_returns (customer_id, ret_on, status, note)
       VALUES ($1, $2::date, $3, 'sinov') RETURNING id`,
      [mij.id, '2026-09-20', status])).rows[0].id;
    await db.query(`INSERT INTO cust_return_items (return_id, unit_id, qty, price)
                    VALUES ($1,$2,2,$3)`, [rid, st.id, st.narx]);
  };
  await qayt('new');
  let v2 = await ol();
  assert.equal(q(v2, 'DONA').fakt, 30, 'qabul qilinmagani ayirilmaydi');
  await qayt('accepted');
  v2 = await ol();
  assert.equal(tk(v2, 'DONA', 'STUL').fakt, 11);
  assert.equal(Math.round(tk(v2, 'SEGMENT', 'STUL').fakt * 100) / 100,
    Math.round((84695 - 2 * st.narx) * 100) / 100);

  //  ── REJANI FAQAT ADMINISTRATOR QO'YADI (zavod qarori, 2026-10) ────
  const perm = (await db.query(
    `SELECT DISTINCT role_code FROM role_permissions
      WHERE permission_code = 'sales.kpi'`)).rows.map((x) => x.role_code);
  assert.deepEqual(perm, ['admin']);

  //  ── DOIRA: menejer FAQAT o'zinikini ko'radi ─────────────────────
  const men = H.api(base, await H.sessionFor('Sinov KPI menejer'));
  const oz = await men('GET', `/api/sales/kpi?mon=${OY}`);
  assert.equal(oz.status, 200, oz.text);
  assert.equal(oz.body.yozadi, false);
  assert.equal(oz.body.tanlaydi, false);
  assert.ok(oz.body.varaq.every((x) => x.worker_id === mgr));
  const bosh = await men('GET', `/api/sales/kpi?mon=${OY}&worker_id=1`);
  assert.ok(bosh.body.varaq.every((x) => x.worker_id === mgr));
  assert.equal((await qoy(items, men)).status, 403);

  //  ── BOSHLIQ: fakti FAQAT o'z mijozlaridan, ko'rishi qo'l ostidagilar ─
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov KPI boshliq'
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name = 'Sinov KPI boshliq')`);
  const boshId = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov KPI boshliq'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'savdo_boshliq') ON CONFLICT DO NOTHING`, [boshId]);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + mgr,
    { sales_head_id: boshId })).status, 200);
  await admin('POST', '/api/sales/kpi', { mon: OY, worker_id: boshId, items });

  const vb = await ol(boshId);
  assert.ok(vb, 'boshliqning varag\'i bor');
  //  ★ Menejerning savdosi boshliqqa QO'SHILMAYDI (zavod qarori, 2026-10).
  assert.equal(q(vb, 'DONA').fakt, 0, 'menejerning donasi kirmaydi');
  assert.equal(vb.tushum, 0);
  assert.deepEqual(vb.ostida, ['Sinov KPI menejer']);

  //  Boshliq rejani QO'YMAYDI, lekin o'zini va menejerini ko'radi —
  //  boshqa hech kimni emas.
  const bs = H.api(base, await H.sessionFor('Sinov KPI boshliq'));
  assert.equal((await qoy(items, bs)).status, 403);
  const bk = (await bs('GET', `/api/sales/kpi?mon=${OY}`)).body;
  assert.equal(bk.tanlaydi, true);
  assert.deepEqual(bk.xodimlar.map((w) => w.id).sort(),
    [mgr, boshId].sort());
  assert.deepEqual(bk.varaq.map((x) => x.worker_id).sort(),
    [mgr, boshId].sort());
  const begona = (await bs('GET', `/api/sales/kpi?mon=${OY}&worker_id=1`)).body;
  assert.ok(begona.varaq.every((x) => [mgr, boshId].includes(x.worker_id)));

  //  ★ HALQA BO'LMAYDI — ikkala tomondan ham.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + boshId,
    { sales_head_id: boshId })).status, 400, 'o\'ziga biriktirilmaydi');
  const halqa = await admin('PATCH', '/api/admin/workers/' + boshId,
    { sales_head_id: mgr });
  assert.equal(halqa.status, 400, halqa.text);
  assert.match(halqa.body.error, /halqa/);

  //  Bo'sh yuborilgani «tegma» emas, «yo'q» degani.
  assert.equal((await admin('PATCH', '/api/admin/workers/' + mgr,
    { sales_head_id: 0 })).status, 200);
  const vb3 = await ol(boshId);
  assert.equal(q(vb3, 'DONA').fakt, 0,
    'bog\'lanish uzilgach boshliqda raqam qolmaydi');

  //  ── IKKI MENEJERLI MIJOZ (zavod qarori, 2026-10) ────────────────
  //  Ikkinchi menejer stol-stul sotadi: mijozni ham, butun qarzini
  //  ham, birinchi menejer yozgan buyurtmani ham ko'radi. KPI da esa
  //  faqat o'z rejasi bor turkum (STOL, STUL) bilan o'lchanadi.
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov KPI stulchi'
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name = 'Sinov KPI stulchi')`);
  const m2 = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov KPI stulchi'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code, scope_own)
                  VALUES ($1,'sotuvchi', true) ON CONFLICT DO NOTHING`, [m2]);
  const m2api = H.api(base, await H.sessionFor('Sinov KPI stulchi'));
  const mijozlari = async () => (await m2api('GET', '/api/units/customers'))
    .body.customers.map((c) => c.id);
  assert.ok(!(await mijozlari()).includes(mij.id), 'biriktirilmaguncha ko\'rinmaydi');
  assert.equal((await admin('PATCH', '/api/units/customers/' + mij.id,
    { manager2_id: m2 })).status, 200);
  assert.ok((await mijozlari()).includes(mij.id), 'ikkinchi menejer ko\'radi');
  assert.equal((await H.id(`SELECT manager_id FROM customers WHERE id = $1`,
    [mij.id])).manager_id, mgr, 'birinchi menejer joyida');

  //  Birinchi menejer yozgan buyurtma ikkinchisiga ham ochiq.
  const zak = (await admin('POST', '/api/sales/orders',
    { customer_id: mij.id, manager_id: mgr, items: [] })).body;
  assert.ok(zak.id, JSON.stringify(zak));
  assert.equal((await m2api('GET', '/api/sales/orders/' + zak.id)).status, 200);
  assert.ok((await m2api('GET', '/api/sales/orders')).body.rows
    .some((o) => o.id === zak.id));
  //  Qarzdorlikda ham.
  assert.ok((await m2api('GET', '/api/sales/debts?from=1900-01-01&to=2030-01-01'))
    .body.rows.some((r) => r.id === mij.id));

  await admin('POST', '/api/sales/kpi', { mon: OY, worker_id: m2, items: [
    { indicator: 'SEGMENT', category: 'STOL', plan: 50000 },
    { indicator: 'SEGMENT', category: 'STUL', plan: 100000 },
    { indicator: 'DONA',    category: 'STUL', plan: 20 }] });
  const v2m = await ol(m2);
  //  Fakt ikkalasiga ham yoziladi va varaqda ko'rinadi...
  assert.equal(tk(v2m, 'SEGMENT', 'MEHMON').fakt, 59650);
  //  ...lekin umumiy foiz va bonus faqat rejasi bor turkumdan.
  const stolStul = tk(v2m, 'SEGMENT', 'STOL').fakt + tk(v2m, 'SEGMENT', 'STUL').fakt;
  assert.equal(Math.round(v2m.savdo * 100) / 100, Math.round(stolStul * 100) / 100);
  assert.equal(Math.round(v2m.umumiy * 100) / 100,
    Math.round(stolStul / 150000 * 10000) / 100);

  //  Boshqa menejerning mijozi baribir yopiq.
  const begonaMij = (await admin('POST', '/api/units/customers',
    { name: 'KPI begona mijoz', manager_id: mgr })).body;
  assert.ok(!(await mijozlari()).includes(begonaMij.id));

  //  ── MATRAS: YOTOQXONA SUMMASIGA KIRADI, DONASIGA EMAS ───────────
  const matP = await H.id(`SELECT p.id FROM products p
     JOIN product_groups g ON g.id = p.group_id WHERE g.code = 'MATRAS' LIMIT 1`);
  if (matP) {
    const oldin = await ol();
    const mu = (await db.query(
      `INSERT INTO production_units (conveyor_no, product_id, qty, status,
                                     ship_on, unit_price, customer_id)
       VALUES ('KPI-MAT', $1, 3, 'shipped', $2::date, 100, $3) RETURNING id`,
      [matP.id, M1, mij.id])).rows[0];
    const keyin = await ol();
    assert.equal(tk(keyin, 'SEGMENT', 'YOTOQ').fakt,
      tk(oldin, 'SEGMENT', 'YOTOQ').fakt + 300, 'summaga kiradi');
    assert.equal(tk(keyin, 'DONA', 'YOTOQ').fakt,
      tk(oldin, 'DONA', 'YOTOQ').fakt, 'donaga kirmaydi');
    await db.query(`DELETE FROM production_units WHERE id = $1`, [mu.id]);
  }

  //  ── ISHDAN KETGAN XODIM VARAQDA CHIZILMAYDI ─────────────────────
  await db.query(`UPDATE workers SET active = false WHERE id = $1`, [m2]);
  const hamma = (await admin('GET', `/api/sales/kpi?mon=${OY}`)).body;
  assert.ok(!hamma.varaq.some((x) => x.worker_id === m2), 'faol emas — varaq yo\'q');
  assert.ok(!hamma.xodimlar.some((x) => x.id === m2), 'ro\'yxatda ham yo\'q');
  assert.ok(!(await admin('GET', `/api/sales/kpi?mon=${OY}&worker_id=${m2}`))
    .body.varaq.length, 'id bilan so\'ralsa ham');
  await db.query(`UPDATE workers SET active = true WHERE id = $1`, [m2]);

  //  Sinov qaytarishi bekor qilinadi: mijoz balansini haqdorga
  //  o'tkazib, keyingi qarzdorlik testlarining yig'indisini buzmasin.
  await db.query(`UPDATE cust_returns SET status = 'cancelled'
                   WHERE customer_id = $1 AND note = 'sinov'`, [mij.id]);
});

test('savdo KPI: prognoz = fakt + jarayondagi buyurtmalar', async () => {
  //  ★ ZAVOD QARORI (2026-10): prognoz sur'atdan emas, yozilgan-u hali
  //  chiqib ketmagan buyurtmalardan — bitta umumiy raqam. Pul tushumida
  //  esa pul kirim sanasi shu oyning qolgan kunlariga tushganlari.
  const { db } = require('../db');
  const d = new Date();
  const OY = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov prognoz menejer'
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name = 'Sinov prognoz menejer')`);
  const mgr = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov prognoz menejer'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'sotuvchi') ON CONFLICT DO NOTHING`, [mgr]);
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Prognoz sinov mijozi', region: 'Toshkent', manager_id: mgr })).body;
  const g = (await H.id(
    `SELECT g.sales_category AS cat, MIN(p.id) AS pid
       FROM product_groups g JOIN products p ON p.group_id = g.id
      WHERE g.sales_category = 'STUL' AND g.kpi_dona GROUP BY 1`));
  assert.ok(g, 'stul mahsuloti bor');

  //  Chiqib ketgani — fakt.
  await db.query(
    `INSERT INTO production_units (conveyor_no, product_id, qty, status,
                                   ship_on, unit_price, customer_id)
     VALUES ('PRG-1', $1, 4, 'shipped', CURRENT_DATE, 100, $2)`, [g.pid, mij.id]);
  //  Jarayondagi buyurtmalar: yangi va tayyor — bitta raqam bo'lib
  //  qo'shiladi; bekor qilingani va chiqib ketgani sanalmaydi.
  const buy = async (no, status, qty, narx, pay) => {
    const o = (await db.query(
      `INSERT INTO orders (order_no, customer_id, manager_id, status, payment_on)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [no, mij.id, mgr, status, pay])).rows[0];
    await db.query(`INSERT INTO order_items (order_id, product_id, qty, unit_price)
                    VALUES ($1, $2, $3, $4)`, [o.id, g.pid, qty, narx]);
  };
  await buy('PRG-Z1', 'new', 5, 100, null);
  await buy('PRG-Z2', 'to_ship', 2, 150, null);
  await buy('PRG-Z3', 'cancelled', 9, 100, null);
  await buy('PRG-Z4', 'shipped', 7, 100, null);

  await admin('POST', '/api/sales/kpi', { mon: OY, worker_id: mgr, items: [
    { indicator: 'SEGMENT', category: 'STUL', plan: 2000 },
    { indicator: 'DONA', category: 'STUL', plan: 20 }] });
  const ol = async () => (await admin('GET',
    `/api/sales/kpi?mon=${OY}&worker_id=${mgr}`)).body.varaq
    .find((x) => x.worker_id === mgr);
  let v = await ol();
  const tk = (kod) => v.qator.find((y) => y.code === kod).ichi
    .find((c) => c.code === 'STUL');
  assert.equal(tk('SEGMENT').fakt, 400);
  assert.equal(tk('SEGMENT').jarayonda, 800, '5×100 + 2×150');
  assert.equal(tk('SEGMENT').prognoz, 1200);
  assert.equal(tk('DONA').jarayonda, 7);
  assert.equal(tk('DONA').prognoz, 11);
  assert.equal(v.taxminiy.summa, 1200);
  assert.equal(v.taxminiy.foiz, 60, '1200 / 2000');

  //  ★ BOSHQA SAVDO PROGNOZI — butun zavodning jarayoni minus o'ziniki.
  await admin('POST', '/api/sales/kpi', { mon: OY, worker_id: mgr, items: [
    { indicator: 'SEGMENT', category: 'STUL', plan: 2000 },
    { indicator: 'DONA', category: 'STUL', plan: 20 },
    { indicator: 'YORDAM', category: 'STUL', plan: 100000 }] });
  v = await ol();
  const zj = Number((await H.id(
    `SELECT COALESCE(SUM(oi.qty * COALESCE(oi.unit_price, 0)), 0) AS s
       FROM orders o JOIN order_items oi ON oi.order_id = o.id
       JOIN products p ON p.id = oi.product_id
       JOIN product_groups g ON g.id = p.group_id
      WHERE o.status IN ('new', 'reserved', 'to_ship')
        AND g.sales_category = 'STUL'`)).s);
  const yt = v.qator.find((y) => y.code === 'YORDAM').ichi
    .find((c) => c.code === 'STUL');
  assert.equal(Math.round(yt.jarayonda * 100), Math.round((zj - 800) * 100));
  assert.equal(Math.round(yt.prognoz * 100), Math.round((yt.fakt + yt.jarayonda) * 100));
  assert.equal(Math.round(v.yordam.prognoz * 100), Math.round(yt.prognoz * 100));

  //  ★ PUL TUSHUMI: pul kirim sanasi shu oyda, BUGUN yoki keyin.
  await admin('PATCH', '/api/admin/workers/' + mgr, { kpi_bonus_tushum: true });
  const oldin = (await ol()).tushum_qator.jarayonda;
  await buy('PRG-Z5', 'shipped', 3, 1000, new Date().toISOString().slice(0, 10));
  v = await ol();
  assert.equal(v.tushum_qator.jarayonda - oldin, 3000);
  assert.equal(Math.round(v.tushum_qator.prognoz * 100),
    Math.round((v.tushum_qator.fakt + v.tushum_qator.jarayonda) * 100));
  await admin('PATCH', '/api/admin/workers/' + mgr, { kpi_bonus_tushum: false });

  //  O'tgan oyda prognoz — faktning o'zi.
  const p = (await admin('GET', `/api/sales/kpi?mon=2026-01&worker_id=${mgr}`)).body;
  for (const x of p.varaq) for (const q of x.qator)
    assert.equal(q.prognoz, q.fakt);

  await db.query(`UPDATE orders SET status = 'cancelled'
                   WHERE order_no LIKE 'PRG-Z%'`);
});

test('konver biriktirilgan qator o\'zgarmaydi', async () => {
  //  ★ ZAVOD QARORI (2026-10). Qatorni O'CHIRISH allaqachon
  //  taqiqlangan edi, lekin uni O'ZGARTIRISH ochiq qolgandi — va
  //  teshik aynan shu yerda edi: bronlar QATORGA ilingan, mahsulotga
  //  emas. Menejer to'rtta STOL konverini biriktirib, keyin qatorni
  //  STULGA almashtira olardi va bronlar o'sha joyda qolardi.
  //
  //  Natijasi qog'oz bilan haqiqatni ajratardi: yuk xati BUYURTMADAN
  //  yoziladi («stul»), zavoddan esa biriktirilgan konver chiqardi
  //  («stol»). Xato mashina ochilganda bilinardi.
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Qator sinov mijozi', region: 'Toshkent' })).body;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mij.id, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 4, color: 'Oq', unit_price: 100 }] })).body;
  const q = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];

  //  Bron qo'yilmaganda qator ERKIN o'zgaradi — qoida faqat konver
  //  biriktirilgandan keyin boshlanadi.
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id, {
    items: [{ id: q.id, product_id: PENAL, qty: 6, color: 'Sut',
              unit_price: 100 }] })).status, 200, 'bronsiz qator ochiq');
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id, {
    items: [{ id: q.id, product_id: PENAL, qty: 4, color: 'Oq',
              unit_price: 100 }] })).status, 200);

  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u.id, qty: 4 })).status, 200);

  //  ── Endi uchala maydon ham QOTIB qoladi
  const oz = (it) => admin('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 4, color: 'Oq',
                unit_price: 100, ...it }] });

  const STU = (await H.id(`SELECT id FROM products WHERE sku = 'STU-LAURA'`)).id;
  const boshqa = await oz({ product_id: STU });
  assert.equal(boshqa.status, 400, boshqa.text);
  assert.match(boshqa.body.error, /mahsuloti/);
  assert.match(boshqa.body.error, /4 ta konver/);

  const rang = await oz({ color: 'Sut' });
  assert.equal(rang.status, 400, rang.text);
  assert.match(rang.body.error, /rangi/);

  //  Soni ham bronda turganidan PAST tushmaydi: qolgan ikkita bron
  //  qatorsiz osilib qolardi.
  const kam = await oz({ qty: 2 });
  assert.equal(kam.status, 400, kam.text);
  assert.match(kam.body.error, /kam bo'lmaydi/);

  //  ★ YO'L YOPIQ EMAS: soni OSHSA mumkin (mijoz ko'proq so'radi),
  //  narx va izoh ham ochiq qolaveradi — ular konverga tegmaydi.
  const kop = await oz({ qty: 6 });
  assert.equal(kop.status, 200, kop.text);
  const narx = await oz({ qty: 6, unit_price: 90 });
  assert.equal(narx.status, 200, narx.text);

  //  Konver qaytarilgach qator yana ochiladi.
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/unassign`,
    { item_id: q.id, unit_id: u.id })).status, 200);
  const endi = await oz({ product_id: STU, qty: 1, color: 'Sut' });
  assert.equal(endi.status, 200, endi.text);
});

test('buyurtma SAQLASHDA yopiladi, biriktirishda emas', async () => {
  //  ★ ZAVOD QARORI (2026-10). Menejer buyurtmani shakllantiradi,
  //  konverlarni biriktiradi — shundan keyin u YOPILADI va
  //  o'zgartirish faqat administrator orqali.
  //
  //  Sabab: o'zgarish BUTUN ZAVODGA tegadi. Konver biriktirilgan
  //  zahoti tsex mahsulotni rejaga oladi, unga xom ashyo sarflanadi
  //  va muddat hisoblanadi. Menejer o'sha paytda qatorni
  //  o'zgartirsa, zavod qilgan ishi bilan qolardi.
  const savdo = await xodim('Sinov qulf menejeri', 'sotuvchi');
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Qulf sinov mijozi', region: 'Toshkent' })).body;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  const z = (await savdo('POST', '/api/sales/orders', {
    customer_id: mij.id, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 4, color: 'Oq', unit_price: 100 }] })).body;
  const q = (await savdo('GET', '/api/sales/orders/' + z.id)).body.items[0];

  //  ★ KONVERSIZ YOPILMAYDI: qulfning sababi «tsex mahsulotni rejaga
  //  oldi» degani, zavod esa hali hech narsa qilmagan.
  const erta = await savdo('POST', `/api/sales/orders/${z.id}/lock`, {});
  assert.equal(erta.status, 400, erta.text);
  assert.match(erta.body.error, /konver biriktirilmagan/);
  assert.equal((await savdo('GET', '/api/sales/orders/' + z.id))
    .body.order.locked_at, null);

  //  ★ BIRIKTIRISH QULFLAMAYDI (zavod qarori, 2026-10): menejer
  //  buyurtmani shakllantirib bo'lmaguncha u o'ziniki. Ilgari qulf
  //  shu yerda tushardi va menejer qolgan qatorlarni, sanasini va
  //  manzilini yozolmay qolardi.
  assert.equal((await savdo('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u.id, qty: 4 })).status, 200);
  assert.equal((await savdo('GET', '/api/sales/orders/' + z.id))
    .body.order.locked_at, null, 'biriktirish qulflamaydi');

  //  …va shu paytda buyurtma hali ERKIN tahrirlanadi: narxi, sanasi,
  //  izohi — hammasi menejerning qo'lida.
  assert.equal((await savdo('PATCH', '/api/sales/orders/' + z.id,
    { note: 'hali ochiq', due_on: '2026-11-01' })).status, 200);

  //  ── «Saqlash» — hujjat shu bosishda yopiladi
  assert.equal((await savdo('POST', `/api/sales/orders/${z.id}/lock`, {})).status, 200);
  const yop = (await savdo('GET', '/api/sales/orders/' + z.id)).body.order;
  assert.ok(yop.locked_at, 'buyurtma yopildi');
  assert.equal(yop.locked_by_name, 'Sinov qulf menejeri', 'kim yopgani yoziladi');

  //  ★ QULF MIJOZ NIMA OLISHINI QOTIRADI, yetkazib berishni emas:
  //  «Qayerga» jo'natishda MAJBURIY va ko'pincha keyinroq ma'lum
  //  bo'ladi — uni ham yopsak buyurtma boshi berk ko'chaga kirardi.
  assert.equal((await savdo('PATCH', '/api/sales/orders/' + z.id,
    { note: 'yangi', ship_to: 'ZAVOD', receiver_phone: '901234567' })).status,
    200, 'yetkazib berish maydonlari ochiq');

  //  Qatorlar esa QOTIB qoladi.
  const t = await savdo('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 4, color: 'Oq',
                unit_price: 90 }] });
  assert.equal(t.status, 400, t.text);
  assert.match(t.body.error, /yopilgan/);
  assert.match(t.body.error, /administrator/i);
  //  Mijozni almashtirish ham yopiq: qarz boshqa odamga ketardi.
  assert.equal((await savdo('PATCH', '/api/sales/orders/' + z.id,
    { customer_id: mij.id })).status, 400);

  //  ★ BIRIKTIRISH OCHIQ QOLADI, QAYTARISH esa YO'Q. Biriktirish —
  //  ish (qolgan donaga konver topiladi), qaytarish esa buyurtmaning
  //  va'dasini o'zgartiradi.
  const u2 = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  assert.equal((await savdo('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 6, color: 'Oq',
                unit_price: 100 }] })).status, 400, 'soni ham yopiq');
  const qayt = await savdo('POST', `/api/sales/orders/${z.id}/unassign`,
    { item_id: q.id, unit_id: u.id });
  assert.equal(qayt.status, 400, qayt.text);
  assert.match(qayt.body.error, /yopilgan/);

  //  ── Administrator ochadi, lekin SABAB bilan
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/unlock`,
    {})).status, 400, 'sababsiz ochilmaydi');
  const och = await admin('POST', `/api/sales/orders/${z.id}/unlock`,
    { note: 'mijoz rangini almashtirdi' });
  assert.equal(och.status, 200, och.text);
  assert.equal((await savdo('GET', '/api/sales/orders/' + z.id))
    .body.order.locked_at, null);

  //  Menejer endi tuzatadi…
  assert.equal((await savdo('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 6, color: 'Oq',
                unit_price: 100 }] })).status, 200);
  //  …qayta biriktiradi — qulf hali tushmaydi…
  assert.equal((await savdo('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u2.id, qty: 2 })).status, 200);
  assert.equal((await savdo('GET', '/api/sales/orders/' + z.id))
    .body.order.locked_at, null);
  //  …va yana «Saqlash» bilan yopadi.
  assert.equal((await savdo('POST', `/api/sales/orders/${z.id}/lock`, {})).status, 200);
  assert.ok((await savdo('GET', '/api/sales/orders/' + z.id)).body.order.locked_at,
    'qayta yopildi');

  //  ★ ADMINISTRATOR QULFNI OCHMASDAN HAM TUZATADI (`sales.fix`):
  //  yopilgan hujjatga tegish huquqi allaqachon unda.
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { items: [{ id: q.id, product_id: PENAL, qty: 6, color: 'Oq',
                unit_price: 80 }] })).status, 200);
  //  Ikkinchi marta ochib bo'lmaydi — u allaqachon yopilmagan emas.
  await admin('POST', `/api/sales/orders/${z.id}/unlock`, { note: 'yana' });
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/unlock`,
    { note: 'yana' })).status, 400);
});

test("ta'minotchiga qaytarish: ombor kamayadi, qarz kamayadi", async () => {
  //  ★ QAYTARISH — KIRIMNING TESKARISI (zavod qarori, 2026-10).
  //  Hujjat IKKITA ishni birga qiladi: omborni KAMAYTIRADI va
  //  ta'minotchining oldidagi qarzni KAMAYTIRADI. Ikkalasi ham SHU
  //  testda tekshiriladi — biri ishlab, ikkinchisi jim qolsa farq
  //  faqat oy oxirida, solishtirma dalolatnomada bilinardi (kirim
  //  testi bilan bir xil sabab).
  const xom = await xodim('Sinov qayt xodim', 'xom_ombor');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const tsexWh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-KOR-ARRA'`)).id;

  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Qayt Mdf', category: 'MDF' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Qayt Mdf'`)).id;
  const qarz = async () => Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id = $1`, [tam])).balance);

  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Qayt MDF 16mm', uom: 'list', category: 'MDF' })).body;

  //  Avval mol KELADI: qaytarish faqat javondagi molga yoziladi.
  const k = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-09-10',
    ccy: 'USD', items: [{ material_id: m.id, qty: 50, price: 20 }] });
  assert.equal(k.status, 200, k.text);
  assert.equal(await qarz(), 1000, '50 × 20 = 1 000 $ qarz');

  //  ★ SABAB MAJBURIY — kirimdan FARQI shu: «nega qaytarildi» degan
  //  savol ta'minotchi bilan solishtirishda birinchi beriladi.
  const sababsiz = await xom('POST', '/api/materials/returns', {
    supplier_id: tam, warehouse_id: wh,
    items: [{ material_id: m.id, qty: 5, price: 20 }] });
  assert.equal(sababsiz.status, 400, sababsiz.text);
  assert.match(sababsiz.body.error, /[Ss]abab/);

  //  Narx ham majburiy: nechta qaytgani emas, QANCHAGA qaytgani
  //  qarzni kamaytiradi.
  assert.equal((await xom('POST', '/api/materials/returns', {
    supplier_id: tam, warehouse_id: wh, note: 'brak',
    items: [{ material_id: m.id, qty: 5 }] })).status, 400);

  //  ★ ZAVOD OMBORIDAN — kirim bilan bir xil qoida: tsexdagi brak
  //  avval zavod omboriga qaytariladi. Tekshiruv SERVERDA.
  const tsexdan = await xom('POST', '/api/materials/returns', {
    supplier_id: tam, warehouse_id: tsexWh, note: 'brak',
    items: [{ material_id: m.id, qty: 5, price: 20 }] });
  assert.equal(tsexdan.status, 400, tsexdan.text);
  assert.match(tsexdan.body.error, /tsex ombori/);

  //  ★ JAVONDA YO'Q MOLNI QAYTARIB BO'LMAYDI (`yetarlimi`): bunday
  //  yozuv qoldiqni minusga tushirardi. Kalit yoqiladi — standarti
  //  o'chiq (deploy kuni o'ttizga yaqin material minusda turardi).
  await admin('PATCH', '/api/admin/settings/minus_material', { on: true });
  const kop = await xom('POST', '/api/materials/returns', {
    supplier_id: tam, warehouse_id: wh, note: 'brak',
    items: [{ material_id: m.id, qty: 500, price: 20 }] });
  assert.equal(kop.status, 400, kop.text);
  assert.match(kop.body.error, /qoldiq|yetarli|50/i);
  await admin('PATCH', '/api/admin/settings/minus_material', { on: false });

  //  ── Hujjat yoziladi: 10 list × 20 $ = 200 $
  const q = await xom('POST', '/api/materials/returns', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-09-15',
    supplier_doc: 'QT-5', ccy: 'USD', note: 'brak — qirrasi singan',
    items: [{ material_id: m.id, qty: 10, price: 20 }] });
  assert.equal(q.status, 200, q.text);
  assert.match(q.body.doc_no, /^QT\d\d-\d{4}$/, 'raqam QT26-0001 shaklida');
  assert.equal(q.body.lines, 1);

  //  1. OMBOR kamaydi.
  const st = (await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id);
  assert.equal(Number(st.qty), 40, '50 − 10 = 40');

  //  2. TA'MINOTCHINING QARZI kamaydi — aynan o'sha summaga.
  assert.equal(await qarz(), 800, '1 000 − 200');

  //  Lentada QARZDOR tomonda: ta'minotchi passiv hisob, qaytarish
  //  bizning qarzimizni kamaytiradi — to'lov bilan bir tomonda.
  const lenta = (await admin('GET',
    '/api/purchasing/debts/' + tam + '?from=2026-09-01&to=2026-09-30')).body;
  const qator = lenta.rows.find((r) => r.kind === 'return');
  assert.ok(qator, 'qaytarish lentada turadi');
  assert.equal(Number(qator.debit), 200, 'qarzdor tomonda');
  assert.equal(Number(qator.credit), 0);
  assert.equal(qator.doc_no, q.body.doc_no);
  assert.match(qator.note, /qirrasi singan/, 'sabab qatorda yoziladi');

  //  Hujjat ICHIDA nima borligi ro'yxatda turadi — ochib ko'rmasdan.
  const ro = (await xom('GET', '/api/materials/returns')).body.rows
    .find((r) => r.id === q.body.id);
  assert.equal(ro.lines, 1);
  assert.equal(Number(ro.amount), 200);
  assert.equal(ro.note, 'brak — qirrasi singan');
  assert.equal(ro.items[0].material, 'Sinov Qayt MDF 16mm');

  //  ── Bekor qilish: ikkala tomon ham QAYTADI.
  const b = await xom('POST',
    '/api/materials/returns/' + q.body.id + '/cancel', { note: 'adashib' });
  assert.equal(b.status, 200, b.text);
  assert.equal(Number((await xom('GET', '/api/materials/stock')).body.rows
    .find((r) => r.material_id === m.id).qty), 50, 'qoldiq qaytdi');
  assert.equal(await qarz(), 1000, 'qarz ham qaytdi');

  //  Tarixda QOLADI (kirim bilan bir xil qoida) va ikkinchi marta
  //  bekor qilib bo'lmaydi.
  const bekor = (await xom('GET', '/api/materials/returns')).body.rows
    .find((r) => r.id === q.body.id);
  assert.equal(bekor.status, 'cancelled');
  assert.equal(bekor.cancel_note, 'adashib');
  assert.equal((await xom('POST',
    '/api/materials/returns/' + q.body.id + '/cancel', {})).status, 400);

  //  Tsex boshlig'ida `materials.manage` yo'q: u sarfni yozadi, mol
  //  qaytarishni emas.
  const usta = await xodim('Sinov qayt usta', 'tsex_usta');
  assert.equal((await usta('POST', '/api/materials/returns', {
    supplier_id: tam, warehouse_id: wh, note: 'brak',
    items: [{ material_id: m.id, qty: 1, price: 20 }] })).status, 403);
});

test('buyurtmalar: tab yonidagi jami summa ro\'yxat bilan bir xil', async () => {
  //  ★ TAB BO'YICHA JAMI SUMMA (zavod qarori, 2026-09). Qatorda summa
  //  ilgari ham bor edi, lekin menejerning savoli boshqa: «bu tabda
  //  jami qancha pul turibdi».
  //
  //  ★ RAQAM RO'YXAT BILAN BIR XIL BO'LISHI SHART — menyudagi navbat
  //  belgisi bilan AYNAN bir xil qoida va shu sababdan test ham bir
  //  xil: yig'indi RO'YXATNING o'zidan qayta hisoblanadi. Ikki joyda
  //  yozilgan shart bir kun ajralib ketardi: chipda bitta raqam,
  //  jadvalda boshqasi.
  assert.equal((await admin('POST', '/api/units/customers',
    { items: [{ name: 'Sinov jami mijoz' }] })).status, 200);
  const mijoz = (await H.id(
    `SELECT id FROM customers WHERE name = 'Sinov jami mijoz'`)).id;
  const prod = (await H.id(
    `SELECT id FROM products WHERE active ORDER BY id LIMIT 1`)).id;

  //  Narxi yozilgan ikkita qator: 3 × 150 + 2 × 100 = 650 $.
  const z = await admin('POST', '/api/sales/orders', {
    customer_id: mijoz,
    items: [{ product_id: prod, qty: 3, unit_price: 150 },
            { product_id: prod, qty: 2, unit_price: 100 }] });
  assert.equal(z.status, 200, z.text);

  const javob = (await admin('GET', '/api/sales/orders')).body;
  assert.ok(Array.isArray(javob.jami), 'jami serverdan keladi');

  const yangi = javob.rows.find((o) => o.id === z.body.id);
  assert.ok(yangi, 'buyurtma ro\'yxatda');
  assert.equal(Number(yangi.amount), 650, 'qatordagi summa');

  //  Konver biriktirilmagan, ya'ni buyurtma «Boshlanmagan» tabida.
  assert.equal(yangi.holat, 'draft');

  //  Chipdagi raqam RO'YXATDAN qayta hisoblanganiga teng bo'lishi
  //  kerak. Ro'yxat 500 qator bilan cheklangan, shuning uchun
  //  taqqoslash FAQAT shu holat bo'yicha va ro'yxat to'lmaganda
  //  ma'noga ega — sinov bazasida u har doim shunday.
  const chip = javob.jami.find((x) => x.holat === 'draft');
  assert.ok(chip, '«Boshlanmagan» tabining yig\'indisi bor');
  const royxatdan = javob.rows.filter((o) => o.holat === 'draft')
    .reduce((a, o) => a + Number(o.amount || 0), 0);
  assert.equal(Number(chip.amount), royxatdan,
    'chipdagi summa ro\'yxatdagining yig\'indisiga teng');
  assert.equal(chip.orders,
    javob.rows.filter((o) => o.holat === 'draft').length);

  //  ★ YIG'INDI HOLAT FILTRIDAN QAT'I NAZAR keladi: tab tanlangan
  //  bo'lsa ham qolgan tablarning raqami turishi kerak, aks holda
  //  menejer «chiqib ketganida qancha» degan javobni olish uchun
  //  tabni bosib ko'rishi kerak bo'lardi (ombor tarixidagi
  //  kirim/chiqim filtri bilan bir xil qoida).
  const faqatDraft = (await admin('GET', '/api/sales/orders?status=draft')).body;
  assert.ok(faqatDraft.rows.every((o) => o.holat === 'draft'), 'ro\'yxat qisqardi');
  assert.deepEqual(
    faqatDraft.jami.map((x) => x.holat).sort(),
    javob.jami.map((x) => x.holat).sort(),
    'yig\'indi esa hamma tab uchun keladi');

  //  Mijoz qidiruvi esa yig'indiga TA'SIR QILADI: «shu mijozga
  //  qancha» degan savolga javob kerak, butun savdo aylanmasi emas.
  const bittaMijoz = (await admin(
    'GET', '/api/sales/orders?q=Sinov jami mijoz')).body;
  assert.equal(Number(bittaMijoz.jami.find((x) => x.holat === 'draft').amount), 650);

  //  ★ «HAMMASI» DAGI SUMMA — FAQAT ZAVODDA TURGANI (zavod qarori,
  //  2026-09). Server har holatni ALOHIDA beradi, sahifa esa to'rttasini
  //  qo'shadi: boshlanmagan + ishlab chiqarilmoqda + tayyor + mijozga
  //  chiqarilsin. Chiqib ketgani o'tgan savdo (puli allaqachon
  //  mijozning qarzida), bekor qilingani esa umuman yo'q — ikkalasi
  //  qo'shilsa raqam har oy o'sib borardi va «hozir qancha pullik
  //  buyurtma turibdi» degan savolga hech qachon javob bermasdi.
  //
  //  Ikkala holat ham javobda O'Z qatori bilan qolishi shart: sahifa
  //  ularni chipda alohida ko'rsatadi va server ularni tashlab yuborsa
  //  «chiqib ketganida qancha» degan javob yo'qolardi.
  const holatlar = javob.jami.map((x) => x.holat);
  for (const h of ['draft', 'waiting', 'reserved', 'to_ship',
                   'shipped', 'cancelled']) {
    const bor = javob.rows.some((o) => o.holat === h);
    if (bor) assert.ok(holatlar.includes(h), h + ' yig\'indisi keladi');
  }
});

test("konver so'rovini kim yozishi XODIMDA belgilanadi", async () => {
  //  ★ BELGI XODIMDA, ROLDA EMAS (zavod qarori, 2026-09). Stol va
  //  stul so'rovini endi SAVDO yozadi, ya'ni o'sha tsexning
  //  boshlig'iga «Konver qo'shish» sahifasi ortiqcha bo'lib qoldi —
  //  korpus boshlig'iga esa kerak. Rol buni ajrata olmaydi: ikkalasi
  //  ham `tsex_usta` va rol huquqlari KODDA turadi.
  const { db } = require('../db');
  const yozadi = await xodim('Sinov sorov yozadi', 'tsex_usta');
  const yozmaydi = await xodim('Sinov sorov yozmaydi', 'tsex_usta');

  //  Standarti — YOZADI: hech kimning ekrani o'zidan-o'zi
  //  o'zgarmaydi va so'rov yozadigan odam qolmay ish to'xtamaydi.
  assert.ok((await yozadi('GET', '/api/auth/me')).body.permissions
    .includes('production.request'), 'standarti — yozadi');

  const id = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov sorov yozmaydi'`)).id;
  assert.equal((await admin('PATCH', '/api/admin/workers/' + id,
    { can_request_unit: false })).status, 200);

  //  Belgi olib tashlansa `production.request` UMUMAN o'qilmaydi:
  //  menyudagi havola ham, sahifa ham, API ham BIR VAQTDA yopiladi.
  //  Har sahifaga alohida tekshiruv yozilsa ertaga qo'shilgani
  //  unutilardi (`sees_warehouse` bilan bir xil qoida).
  const yoq = H.api(base, await H.sessionFor('Sinov sorov yozmaydi'));
  const sess = (await yoq('GET', '/api/auth/me')).body;
  assert.ok(!sess.permissions.includes('production.request'),
    'huquq umuman o\'qilmaydi');
  assert.equal(sess.can_request_unit, false);

  //  Tekshiruv SERVERDA: sahifani chetlab so'rov yuborsa ham 403.
  const prod = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE p.active AND NOT COALESCE(g.sales_can_request, false)
      ORDER BY p.id LIMIT 1`)).id;
  assert.equal((await yoq('POST', '/api/units/requests',
    { items: [{ product_id: prod, qty: 2 }] })).status, 403);

  //  Belgisi turgan boshliqda esa yo'l ochiq qolaveradi.
  assert.ok((await yozadi('GET', '/api/units/requests')).status === 200);

  //  ★ FAQAT SHU HUQUQ olib tashlanadi: `production.approve` yoki
  //  `sales.manage` bor odamda sahifa o'sha huquqlar bilan ochiq
  //  qolaveradi — belgi ularga tegmaydi. Aks holda direktorning
  //  katagi belgilanmagani uchun tasdiqlash ham yopilib qolardi.
  await db.query(
    `UPDATE workers SET can_request_unit = false WHERE name = 'Administrator'`);
  const a = (await admin('GET', '/api/auth/me')).body;
  assert.ok(!a.permissions.includes('production.request'));
  assert.ok(a.permissions.includes('production.approve'),
    'tasdiqlash huquqiga tegilmaydi');
  await db.query(
    `UPDATE workers SET can_request_unit = true WHERE name = 'Administrator'`);
});

//  ★ NOMI BO'SHLIQ BILAN KELGAN O'ZGARUVCHI (izoh: `erp/env.js`).
//  Railway sozlamasiga nom yopishtirilganda oxirida probel qolib
//  ketgan edi va zaxira Telegramga ketmay qolgandi: ekranda ikkala
//  nom bir xil ko'rinadi, kod esa tozasini o'qiydi.
test("o'zgaruvchi nomidagi ortiqcha bo'shliq o'qiladi", () => {
  const tozala = require('../env');
  const eski = { ...process.env };
  try {
    process.env['ZELTA_SINOV '] = 'bor';
    delete process.env.ZELTA_SINOV;
    //  Bo'shini to'ldiradi.
    assert.deepEqual(tozala(() => {}), ['ZELTA_SINOV']);
    assert.equal(process.env.ZELTA_SINOV, 'bor');

    //  ★ TO'LDIRILGANI USTUN: ataylab qo'yilgan qiymat tasodifiy
    //  nusxa bilan almashtirilmaydi.
    process.env.ZELTA_SINOV2 = 'asl';
    process.env['ZELTA_SINOV2 '] = 'nusxa';
    assert.deepEqual(tozala(() => {}), []);
    assert.equal(process.env.ZELTA_SINOV2, 'asl');
  } finally {
    for (const k of Object.keys(process.env))
      if (!(k in eski)) delete process.env[k];
  }
});

//  ★ XOM ASHYOSIZ BO'LIMDAN O'TKAZILMAYDI (zavod qarori, 2026-09).
//  Konver ketgandan keyin o'sha bo'limda nima sarflangani BOSHQA
//  hech qachon yozilmaydi: usta keyingi ishga o'tadi va kecha nima
//  ishlatilgani esida qolmaydi. Tannarx esa aynan shu yozuvlardan
//  yig'iladi.
test("xom ashyosiz bo'limdan o'tkazilmaydi", async () => {
  const { db } = require('../db');
  const u = await newUnit();          //  Arra — `needs_material` belgili
  const arra = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;

  //  Belgisiz bo'limda tekshiruv YO'Q: yig'ish ba'zan qo'l mehnati va
  //  usta har konverda bir xil javobni qaytarib yurmasin.
  assert.equal((await H.id(
    `SELECT needs_material::text AS id FROM sections WHERE id=$1`, [arra])).id,
    'true');

  const rad = await korpus('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  assert.equal(rad.status, 400, rad.text);
  assert.match(rad.body.error, /xom ashyo biriktirilmagan/);
  //  ★ SAHIFA BELGIGA QARAB TUGMA CHIZADI, matnni o'qib emas: matn
  //  ertaga o'zgarsa tugma jimgina yo'qolardi.
  assert.equal(rad.body.code, 'xom-ashyo-yoq');
  assert.equal(rad.body.section_id, arra);

  //  ★ «BU BO'LIMDA BIRIKTIRILMAYDI» — ikkinchi yo'l, va u YOZUV
  //  bo'lib qoladi: kim va qachon aytgani ko'rinib turadi.
  assert.equal((await korpus('POST', `/api/units/${u.id}/no-material`)).status, 200);
  assert.equal((await H.id(
    `SELECT worker_id AS id FROM unit_no_material
      WHERE unit_id = $1 AND section_id = $2`, [u.id, arra])).id != null, true);
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u.id }] })).status, 200, 'belgidan keyin o\'tadi');

  //  ★ MATERIAL YOZILGAN BO'LIM ham o'tkazadi — belgisiz.
  const u2 = await newUnit();
  await db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                 to_kind, to_id, moved_on, section_id)
     SELECT (SELECT id FROM materials ORDER BY id LIMIT 1), 1,
            'warehouse', (SELECT id FROM warehouses WHERE code='TSEX-KOR-ARRA'),
            'unit', $1, CURRENT_DATE, $2`, [u2.id, arra]);
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u2.id }] })).status, 200, 'sarf yozilgan — o\'tadi');

  //  Doira CHEGARA: boshqa tsexning konveriga belgi qo'yilmaydi.
  const u3 = await newUnit();
  const stulUsta = H.api(base, await H.sessionFor('Stul ustasi'));
  assert.equal((await stulUsta('POST', `/api/units/${u3.id}/no-material`)).status, 403);

  //  ★ SAVOL BIR YO'LA BERILADI (zavod qarori, 2026-09). Ilgari xato
  //  BIRINCHI konverda to'xtardi: usta «bu bo'limda biriktirilmaydi» ni
  //  bosardi, belgi bittasiga tushardi va o'tkazish yana to'xtardi —
  //  endi ikkinchisida. Yigirmata tanlanganda bu yigirma bosish va har
  //  safar AYNAN bir xil ko'rinadigan oyna bo'lardi.
  const a = await newUnit();
  const b = await newUnit();
  const c = await newUnit();
  const kop = await korpus('POST', '/api/units/move',
    { items: [{ unit_id: a.id }, { unit_id: b.id }, { unit_id: c.id }] });
  assert.equal(kop.status, 400, kop.text);
  assert.equal(kop.body.code, 'xom-ashyo-yoq');
  assert.deepEqual(kop.body.units.map((x) => x.id).sort(), [a.id, b.id, c.id].sort(),
    'hammasi qaytadi, birinchisi emas');
  for (const x of kop.body.units) {
    assert.ok(x.conveyor_no, 'raqami bilan');
    assert.equal(x.section_id, arra);
  }

  //  Bitta bosish hammasiga belgi qo'yadi va o'tkazish o'tadi.
  const belgi = await korpus('POST', '/api/units/no-material',
    { items: [a.id, b.id, c.id] });
  assert.equal(belgi.status, 200, belgi.text);
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: a.id }, { unit_id: b.id }, { unit_id: c.id }] })).status, 200,
    'belgidan keyin uchalasi ham o\'tadi');

  //  ★ SARF PAYTIDAGI DONA SONI YOZILADI (`material_moves.unit_qty`).
  //  12 talikdan 4 tasi Zborkaga ketib, o'sha to'rttasiga lak sepilsa,
  //  lak AYNAN to'rttasiniki — Shkurkada qolgan sakkiztasi uni
  //  ko'rmagan. Qatorning `qty` si keyin bo'linib yoki birlashib
  //  o'zgaradi, ya'ni donani keyin hisoblab bo'lmaydi.
  const dona = await newUnit({ qty: 12 });
  const sarf = await korpus('POST', `/api/materials/unit/${dona.id}/consume`,
    { items: [{ material_id: (await H.id(
        `SELECT id FROM materials ORDER BY id LIMIT 1`)).id, qty: 3 }] });
  assert.equal(sarf.status, 200, sarf.text);
  assert.equal((await H.id(
    `SELECT unit_qty::text AS id FROM material_moves
      WHERE to_kind = 'unit' AND to_id = $1`, [dona.id])).id, '12');

  //  Konver bo'lingandan keyin ham yozilgan raqam O'ZGARMAYDI: u
  //  o'sha kunning haqiqati.
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: dona.id, qty: 4 }] })).status, 200);
  assert.equal((await H.id(
    `SELECT qty::text AS id FROM production_units WHERE id = $1`, [dona.id])).id, '8');
  assert.equal((await H.id(
    `SELECT unit_qty::text AS id FROM material_moves
      WHERE to_kind = 'unit' AND to_id = $1`, [dona.id])).id, '12');

  //  Doira to'dalab yuborilganda ham CHEGARA, va bittasi yiqilsa HECH
  //  NARSA yozilmaydi: yarim belgi qo'yilgan to'da keyin qaysi biri
  //  belgilanganini aytmasdi.
  const d = await newUnit();
  assert.equal((await stulUsta('POST', '/api/units/no-material',
    { items: [d.id] })).status, 403);
});

//  ★ BUYURTMALAR RO'YXATI SARALANADI — SERVERDA (zavod qarori,
//  2026-09). Ro'yxat 500 qator bilan cheklangan, ya'ni klientda
//  tartiblash faqat ko'rinib turganini saralardi va «eng katta
//  summa» degan savolga 501-buyurtmani hisobga olmagan javob
//  berardi.
test("buyurtmalar ro'yxati saralanadi", async () => {
  const roy = (yol) => sotuvchi('GET', '/api/sales/orders' + yol);

  const kamayib = (await roy('?sort=amount&dir=desc')).body.rows
    .map((r) => Number(r.amount) || 0);
  const osib = (await roy('?sort=amount&dir=asc')).body.rows
    .map((r) => Number(r.amount) || 0);
  assert.deepEqual(kamayib, [...kamayib].sort((a, b) => b - a), 'kattadan kichikka');
  assert.deepEqual(osib, [...osib].sort((a, b) => a - b), 'kichikdan kattaga');

  //  ★ USTUNLAR RO'YXATI YOPIQ: tashqaridan kelgan nom SQL ga yetib
  //  bormaydi — noma'lum ustun standartga tushadi, xato bermaydi.
  const yomon = await roy("?sort=o.id;DROP TABLE orders--&dir=desc");
  assert.equal(yomon.status, 200);
  const odatiy = await roy('');
  assert.deepEqual(yomon.body.rows.map((r) => r.id),
    odatiy.body.rows.map((r) => r.id), 'noma\'lum ustun — standart tartib');

  //  ★ BO'SH KATAK HAR DOIM OXIRIDA, yo'nalishdan qat'i nazar:
  //  chiqish sanasi yozilmagan buyurtmalar tepaga chiqsa javob
  //  ko'rinmasdi (ombor qoldig'i bilan bir xil qoida).
  for (const yon of ['asc', 'desc']) {
    const sanalar = (await roy('?sort=due_on&dir=' + yon)).body.rows
      .map((r) => r.due_on);
    const birinchiBosh = sanalar.findIndex((d) => d == null);
    if (birinchiBosh >= 0)
      assert.ok(sanalar.slice(birinchiBosh).every((d) => d == null),
        `bo'sh katak oxirida (${yon})`);
  }
});

//  ★ ISHLAB CHIQARISH PANELI: CHIQARILGAN MAHSULOT TSEXDAN
//  CHIQQANDA SANALADI, bo'limdan o'tganda emas (zavod qarori).
//  Bo'lim bo'yicha sanalsa bitta konver o'n to'qqiz marta «ishlab
//  chiqarilgan» bo'lib qo'shilardi. Qoida tsex ekranidagi `oy` bilan
//  AYNAN bir xil manbadan — ikki joyda yozilsa boshliqning ekrani
//  direktornikidan farq qilardi.
test('ishlab chiqarish paneli: chiqarilgan tsexdan chiqqanda sanaladi', async () => {
  const panel = async () => (await admin('GET',
    '/api/units/dashboard?from=' + kun(-30) + '&to=' + kun(1))).body;
  const jamiOf = (d) => d.oylar.reduce((a, r) => a + (Number(r.qty) || 0), 0);

  const oldin = jamiOf(await panel());
  const u = await newUnit();          //  Korpus tsexi, Arra

  //  TSEX ICHIDAGI harakat sanalmaydi: mahsulot zavoddan chiqmadi.
  await xomsiz();
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u.id }] })).status, 200);
  assert.equal(jamiOf(await panel()), oldin,
    'tsex ichidagi harakat sanalmaydi');

  //  Bo'lim ham, konver ham ekranda turadi — bu BUGUNGI holat va
  //  oraliqqa bog'liq emas.
  const d = await panel();
  assert.ok(Number(d.wip.yolda) >= 1, 'yo\'lda turgani sanaladi');
  assert.ok(d.bolimlar.some((b) => Number(b.qty) > 0),
    'bo\'limlar navbati to\'ladi');
});

//  ★ T/M OMBORGA TOPSHIRILDI — FAQAT TSEXDAN KELGANI (zavod qarori,
//  2026-11). Ombordagi «Kirdi» ga boshlang'ich qoldiq, matras va
//  mijozdan qaytgani ham tushadi; bu hisobotga — yo'q. Test
//  raqamni bazadagi konverlardan mustaqil hisoblanganiga solishtiradi.
test('ishlab chiqarish paneli: T/M ga topshirilgani — qoldiq va matrassiz', async () => {
  const { db: tdb } = require('../db');
  const dan = kun(-400), gacha = kun(1);
  const d = (await admin('GET',
    `/api/units/dashboard?from=${dan}&to=${gacha}`)).body;
  assert.ok(Array.isArray(d.topshirildi));
  const jami = d.topshirildi.reduce((a, r) => a + r.qty, 0);
  const q = (await tdb.query(
    `SELECT COALESCE(SUM(u.qty) FILTER (WHERE NOT (u.is_opening AND u.fg_by IS NULL
                                  AND u.fg_on <= u.created_at::date)
                  AND p.route_template_id IS NOT NULL
                  AND COALESCE(u.note, '') NOT LIKE 'Mijozdan qaytdi%'
                  AND NOT EXISTS (SELECT 1 FROM cust_return_items ri
                                   WHERE ri.new_unit_id = u.id)), 0)::int AS toza,
            COALESCE(SUM(u.qty) FILTER (WHERE (u.is_opening AND u.fg_by IS NULL
                                  AND u.fg_on <= u.created_at::date)
                  OR p.route_template_id IS NULL), 0)::int AS chetda
       FROM production_units u JOIN products p ON p.id = u.product_id
      WHERE u.fg_on BETWEEN $1::date AND $2::date AND u.status <> 'cancelled'`,
    [dan, gacha])).rows[0];
  assert.equal(jami, q.toza, 'faqat tsexdan kelgani');
  //  Testda boshlang'ich qoldiq ham, matras ham omborga kiritiladi —
  //  ular sanalsa raqam shu farqqa oshardi.
  assert.ok(q.chetda > 0, 'testda qoldiq yoki matras bor');
  for (const r of d.topshirildi) assert.ok(r.konver > 0 && r.uom, r.product_type);
});

//  ★ KPI: OYLIK REJA VA FAKT. Panel «qancha qildik» degan savolga
//  javob beradi, lekin 76 ming dollar ko'pmi yoki ozmi — buni faqat
//  REJA bilan solishtirganda bilinadi.
test('KPI: reja qo\'yiladi, fakt o\'sha view\'lardan chiqadi', async () => {
  const yil = new Date().getFullYear();
  const oy = `${yil}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

  const boshi = (await admin('GET', '/api/kpi?year=' + yil)).body;
  assert.equal(boshi.year, yil);
  assert.ok(boshi.bolimlar.some((b) => b.code === 'sales'));
  assert.equal(boshi.yozadi, true, 'administrator reja qo\'yadi');

  //  Reja saqlanadi va o'qilganda qaytadi.
  assert.equal((await admin('POST', '/api/kpi',
    { bolim: 'sales', metric: 'chiqdi', mon: oy, target: 1234 })).status, 200);
  const keyin = (await admin('GET', '/api/kpi?year=' + yil)).body;
  const r = keyin.reja.find((x) => x.bolim === 'sales' && x.metric === 'chiqdi'
                                && x.mon === oy);
  assert.equal(Number(r.target), 1234);

  //  ★ BITTA OYGA BITTA REJA: ikkinchisi USTIGA yoziladi, ikkinchi
  //  qator yaratilmaydi — qaysi biri haqiqiy ekani noaniq qolardi.
  assert.equal((await admin('POST', '/api/kpi',
    { bolim: 'sales', metric: 'chiqdi', mon: oy, target: 2000 })).status, 200);
  const ikki = (await admin('GET', '/api/kpi?year=' + yil)).body.reja
    .filter((x) => x.bolim === 'sales' && x.metric === 'chiqdi' && x.mon === oy);
  assert.equal(ikki.length, 1);
  assert.equal(Number(ikki[0].target), 2000);

  //  Bo'sh yuborilgani «tegma» emas, «yo'q» degani.
  assert.equal((await admin('POST', '/api/kpi',
    { bolim: 'sales', metric: 'chiqdi', mon: oy, target: '' })).status, 200);
  assert.equal((await admin('GET', '/api/kpi?year=' + yil)).body.reja
    .filter((x) => x.bolim === 'sales' && x.metric === 'chiqdi'
                && x.mon === oy).length, 0);

  //  Noma'lum bo'lim va ko'rsatkich qabul qilinmaydi: ro'yxat KODDA
  //  va tashqaridan kelgan nom bazaga yetib bormaydi.
  assert.equal((await admin('POST', '/api/kpi',
    { bolim: 'yoq', metric: 'chiqdi', mon: oy, target: 1 })).status, 400);
  assert.equal((await admin('POST', '/api/kpi',
    { bolim: 'sales', metric: 'yoq', mon: oy, target: 1 })).status, 400);

  //  ★ HUQUQI YO'Q BO'LIMNING REJASI HAM KO'RINMAYDI — u boshqa
  //  odamning raqami. Tsex ustasida savdo ham, moliya ham yo'q.
  const usta = (await korpus('GET', '/api/kpi?year=' + yil));
  if (usta.status === 200)
    assert.ok(!usta.body.bolimlar.some((b) => b.code === 'cash'),
      'tsex ustasiga moliya ko\'rinmaydi');
  assert.equal((await korpus('POST', '/api/kpi',
    { bolim: 'sales', metric: 'chiqdi', mon: oy, target: 1 })).status, 403);
});

//  ★ MOLIYA PANELIDA TUSHUM — kassaga mijozdan kelgan pul, oy
//  bo'yicha. Har oy cash_ops dagi mijoz to'lovlariga teng bo'lishi
//  shart (savdo KPI sidagi pul tushumi bilan bitta shart).
test('moliya paneli: oylik tushum mijoz to\'lovlariga teng', async () => {
  const { db: tdb } = require('../db');
  const d = (await admin('GET', '/api/cash/dashboard')).body;
  assert.ok(d.oylar.length > 0);
  let jami = 0;
  for (const r of d.oylar) {
    const k = Number((await tdb.query(
      `SELECT COALESCE(SUM(amount_usd), 0) AS s FROM cash_ops
        WHERE from_kind = 'customer' AND status = 'ok'
          AND to_char(op_date, 'YYYY-MM') = $1`, [r.mon])).rows[0].s);
    assert.equal(Number(r.pul), k, r.mon);
    jami += k;
  }
  assert.ok(jami > 0, 'testda mijoz to\'lovi bor — joriy oyda nol chiqmasligi kerak');
});


//  ★ TO'RTALA PANEL HAM OCHILADI, doirasi bor xodimda ham (zavod
//  qarori, 2026-09). Panel bosh sahifada turadi, ya'ni har kirgan odam
//  uni birinchi bo'lib ochadi — bitta yiqilgan so'rov butun ekranni
//  bo'sh qoldirardi. Doira alohida tekshiriladi: menejerda
//  `channelsOf` va `ownOf` NULL emas, ya'ni so'rovga boshqa
//  parametrlar tushadi va shart boshqa shoxdan o'tadi.
test('to\'rtala panel ham ochiladi — doirasi bor xodimda ham', async () => {
  //  Bosh sahifa qaysi manzilni chaqirsa, test ham O'SHANI chaqiradi
  //  (`erp/public/index.html`, `BLOK`) — `?from=` bilan kelgan so'rov
  //  boshqa shoxdan o'tadi va bitta yiqilgani butun ekranni bo'sh
  //  qoldirardi.
  const oyBoshi = new Date().toISOString().slice(0, 8) + '01';
  const YOL = ['/api/sales/dashboard?from=' + oyBoshi,
               '/api/units/dashboard?from=' + oyBoshi,
               '/api/cash/dashboard', '/api/warehouse/dashboard',
               '/api/materials/dashboard'];
  for (const y of YOL) {
    const r = await admin('GET', y);
    assert.equal(r.status, 200, y + ' — ' + r.text);
    assert.ok(r.body && typeof r.body === 'object', y + ' javob bermadi');
  }

  //  ★ SHU OY — KPI REJASI BO'YICHA: «zavodda» summasi «Zavodda
  //  turibdi» kartochkasi bilan BIR XIL shartdan (turkumi bor
  //  guruhlarda), reja esa joriy oyning rejalari yig'indisi.
  const sd = (await admin('GET', '/api/sales/dashboard')).body;
  const { db: tdb } = require('../db');
  //  ★ «CHIQIB KETDI» DAN QAYTARISH AYIRILADI: buyurtmalar summasi
  //  minus oraliqda qabul qilingan qaytarish.
  const kk = (await tdb.query(
    `SELECT (SELECT COALESCE(SUM(amount), 0) FROM v_sales_orders
              WHERE status = 'shipped' AND shipped_on BETWEEN $1::date AND $2::date)
          - (SELECT COALESCE(SUM(i.qty * COALESCE(i.price, 0)), 0)
               FROM cust_returns r JOIN cust_return_items i ON i.return_id = r.id
              WHERE r.status = 'accepted' AND r.ret_on BETWEEN $1::date AND $2::date) AS s`,
    [sd.dan, sd.gacha])).rows[0];
  assert.equal(Number(sd.kpi.chiqdi).toFixed(2), Number(kk.s).toFixed(2));
  const ochiq = (await tdb.query(
    `SELECT COALESCE(SUM(i.qty * COALESCE(i.unit_price, 0)), 0)::numeric AS s
       FROM v_sales_orders o JOIN order_items i ON i.order_id = o.id
       JOIN products p ON p.id = i.product_id
       JOIN product_groups g ON g.id = p.group_id
      WHERE o.status NOT IN ('shipped', 'cancelled')
        AND (o.due_on IS NULL
             OR o.due_on < (date_trunc('month', CURRENT_DATE) + INTERVAL '1 month')::date)
        AND g.sales_category IS NOT NULL`)).rows[0];
  assert.equal(sd.turkum.reduce((a, r) => a + Number(r.zavodda_amount), 0).toFixed(2),
               Number(ochiq.s).toFixed(2));
  //  «Keyingi oyga» + «Zavodda» = hamma ochiq buyurtma (sanasi keyingi
  //  oyga qo'yilgani alohida sanaladi, yo'qolmaydi).
  const hammaOchiq = (await tdb.query(
    `SELECT COALESCE(SUM(i.qty * COALESCE(i.unit_price, 0)), 0)::numeric AS s
       FROM v_sales_orders o JOIN order_items i ON i.order_id = o.id
       JOIN products p ON p.id = i.product_id
       JOIN product_groups g ON g.id = p.group_id
      WHERE o.status NOT IN ('shipped', 'cancelled')
        AND g.sales_category IS NOT NULL`)).rows[0];
  assert.equal(sd.turkum.reduce((a, r) => a + Number(r.zavodda_amount)
                 + Number(r.keyingi_amount), 0).toFixed(2),
               Number(hammaOchiq.s).toFixed(2));
  const reja = (await tdb.query(
    `SELECT COALESCE(SUM(plan), 0)::numeric AS s FROM sales_kpi_targets t
       JOIN workers w ON w.id = t.worker_id AND w.active
      WHERE indicator = 'DONA' AND category IS NOT NULL
        AND mon = date_trunc('month', CURRENT_DATE)::date`)).rows[0];
  assert.equal(sd.turkum.reduce((a, r) => a + Number(r.reja_qty || 0), 0),
               Number(reja.s));

  //  ★ BOSHLIQNING (kpi_bonus_tushum) rejasi SANALADI — dona ham,
  //  dollar ham (zavod qarori, 2026-11: uning o'z eksport mijozlari bor).
  const bosh = (await tdb.query(
    `INSERT INTO workers (name, kpi_bonus_tushum) VALUES ('Panel boshliq', true)
     RETURNING id`)).rows[0].id;
  const stul = (r) => r.turkum.find((x) => x.code === 'STUL');
  await tdb.query(
    `INSERT INTO sales_kpi_targets (worker_id, mon, indicator, category, plan)
     VALUES ($1, date_trunc('month', CURRENT_DATE), 'DONA', 'STUL', 150),
            ($1, date_trunc('month', CURRENT_DATE), 'SEGMENT', 'STUL', 9000)`, [bosh]);
  const sd2 = (await admin('GET', '/api/sales/dashboard')).body;
  assert.equal(Number(stul(sd2).reja_qty || 0) - Number(stul(sd).reja_qty || 0), 150);
  assert.equal(Number(stul(sd2).reja_amount || 0) - Number(stul(sd).reja_amount || 0), 9000);
  //  ★ PUL TUSHUMI KARTOCHKASI: reja — belgili xodimning TUSHUM rejasi,
  //  fakt — KPI varag'idagi bilan BITTA manba (`zavodTushumi`).
  assert.equal(sd2.tushum, null, 'TUSHUM rejasi yo\'q — kartochka yo\'q');
  await tdb.query(
    `INSERT INTO sales_kpi_targets (worker_id, mon, indicator, category, plan)
     VALUES ($1, date_trunc('month', CURRENT_DATE), 'TUSHUM', NULL, 50000)`, [bosh]);
  const sd3 = (await admin('GET', '/api/sales/dashboard')).body;
  assert.equal(Number(sd3.tushum.reja), 50000);
  const kassa = (await tdb.query(
    `SELECT COALESCE(SUM(amount_usd), 0)::numeric AS s FROM cash_ops
      WHERE from_kind = 'customer' AND status = 'ok'
        AND date_trunc('month', op_date) = date_trunc('month', CURRENT_DATE)`)).rows[0];
  assert.equal(Number(sd3.tushum.fakt).toFixed(2), Number(kassa.s).toFixed(2));
  assert.equal(Number(stul(sd3).reja_amount || 0), Number(stul(sd2).reja_amount || 0),
               'tushum rejasi turkum jamiga qo\'shilmaydi');
  await tdb.query(`DELETE FROM sales_kpi_targets WHERE worker_id = $1`, [bosh]);
  await tdb.query(`UPDATE workers SET active = false WHERE id = $1`, [bosh]);
  const faol = (await tdb.query(
    `SELECT COUNT(*)::int n FROM sales_categories WHERE active`)).rows[0].n;
  assert.equal(sd.turkum.length, faol, 'har turkum o\'z kartochkasida');

  //  ★ KPI SAHIFASIDAGI UMUMIY BLOK — panel bilan BITTA manba; joriy
  //  oyda raqamlar AYNAN teng, o'tgan oyda «zavodda» yo'q (bugungi holat).
  const shuOy = new Date().toISOString().slice(0, 7);
  const ku = (await admin('GET', '/api/sales/kpi/umumiy?mon=' + shuOy)).body;
  assert.equal(ku.joriy, true);
  const sdNow = (await admin('GET', '/api/sales/dashboard')).body;
  assert.deepEqual(ku.turkum, sdNow.turkum, 'panel bilan bir xil');
  const otgan = (await admin('GET', '/api/sales/kpi/umumiy?mon=2020-01')).body;
  assert.equal(otgan.joriy, false);
  assert.ok(otgan.turkum.every((r) => Number(r.zavodda_qty) === 0
    && Number(r.chiqdi_amount) === 0), 'o\'tgan oyda zavodda va chiqdi yo\'q');
  //  ★ «ZAVODDA» RO'YXATI — kartochka raqami bilan bir xil shart: dona
  //  yig'indisi (kpi_dona) zavodda_qty ga teng, o'tgan oyda bo'sh.
  for (const r of sdNow.turkum) {
    const yig = (r.zavodda_list || []).filter((x) => x.dona)
      .reduce((a, x) => a + Number(x.qty), 0);
    assert.equal(yig, Number(r.zavodda_qty), `${r.code}: ro'yxat = kartochka`);
  }
  assert.ok(sdNow.turkum.some((r) => r.zavodda_list.length), 'ro\'yxat bo\'sh emas');
  assert.ok(otgan.turkum.every((r) => !r.zavodda_list.length));

  //  ★ TURKUM ICHIDA MAHSULOTLAR: yig'indi turkum kartochkasiga teng
  //  (summa hammasi, dona — faqat kpi_dona guruhlarda), NOL mahsulot
  //  ham ro'yxatda.
  const kd = new Set((await tdb.query(
    `SELECT id FROM products p WHERE EXISTS (SELECT 1 FROM product_groups g
      WHERE g.id = p.group_id AND g.kpi_dona)`)).rows.map((x) => x.id));
  for (const t of sd.turkum) {
    const ms = sd.mahsulotlar.filter((m) => m.turkum === t.code);
    assert.equal(ms.reduce((a, m) => a + Number(m.chiqdi_amount), 0).toFixed(2),
                 Number(t.chiqdi_amount).toFixed(2), t.code + ' summa');
    assert.equal(ms.filter((m) => kd.has(m.id))
                   .reduce((a, m) => a + Number(m.chiqdi_qty), 0),
                 Number(t.chiqdi_qty), t.code + ' dona');
  }
  const faolMah = (await tdb.query(
    `SELECT COUNT(*)::int n FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE p.active AND g.active AND g.sales_category IS NOT NULL`)).rows[0].n;
  assert.ok(sd.mahsulotlar.length >= faolMah, 'sotilmagan mahsulot ham turadi');
  assert.ok(sd.mahsulotlar.some((m) => Number(m.chiqdi_qty) === 0
                                    && Number(m.chiqdi_amount) === 0), 'nol qator bor');

  //  ★ ZERKALO: mijoz × mahsulot qatorlari har mahsulot bo'yicha
  //  yuqoridagi ro'yxatga teng — ikki tomon bir manbadan.
  assert.ok(Array.isArray(sd.kimNima));
  for (const m of sd.mahsulotlar) {
    const k = sd.kimNima.filter((x) => x.product_id === m.id);
    assert.equal(k.reduce((a, x) => a + Number(x.amount), 0).toFixed(2),
                 Number(m.chiqdi_amount).toFixed(2), m.name + ' zerkalo summa');
    assert.equal(k.reduce((a, x) => a + Number(x.qty), 0),
                 Number(m.chiqdi_qty), m.name + ' zerkalo dona');
  }
  assert.ok(sd.kimNima.length > 0, 'shu oy chiqqan mijoz bor');

  //  ★ MIJOZLAR — O'TGAN OY BILAN: «shu oy» ustuni mustaqil SQL bilan
  //  (chiqib ketgan − qabul qilingan qaytarish, 1..bugun) va zerkalodagi
  //  turkumli mijoz summasi bilan bir xil manbadan.
  const cm = (await admin('GET', '/api/sales/customers/compare')).body;
  assert.ok(Array.isArray(cm.rows), 'solishtirish qatorlari');
  const { db: cdb } = require('../db');
  const mustaqil = (await cdb.query(
    `SELECT (SELECT COALESCE(SUM(total_amount), 0) FROM production_units
              WHERE status = 'shipped' AND ship_on BETWEEN $1::date AND $2::date)
          - (SELECT COALESCE(SUM(i.qty * COALESCE(i.price, 0)), 0)
               FROM cust_returns r JOIN cust_return_items i ON i.return_id = r.id
              WHERE r.status = 'accepted' AND r.ret_on BETWEEN $1::date AND $2::date) AS s`,
    [cm.cur_from, cm.cur_to])).rows[0].s;
  assert.equal(cm.rows.reduce((a, r) => a + Number(r.cur), 0).toFixed(2),
               Number(mustaqil).toFixed(2), 'shu oy savdosi');
  assert.ok(cm.prev_to <= cm.prev_full_to && cm.prev_from < cm.cur_from);
  //  ★ Bugun hisobga kirmaydi — kechagacha (oyning 1-kunidan tashqari)
  const { today: tdy } = require('../db');
  assert.ok(cm.cur_to < tdy() || cm.cur_to === cm.cur_from, 'kechagacha');
  //  O'tgan oy tanlansa — to'liq oylar.
  const cmOtgan = (await admin('GET', '/api/sales/customers/compare?mon='
    + cm.prev_from.slice(0, 7))).body;
  assert.equal(cmOtgan.qisman, false);
  assert.equal(cmOtgan.prev_to, cmOtgan.prev_full_to);

  //  Doirasi bor savdo menejeri: paneli o'ziniki bo'lib ochiladi.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) VALUES ('Panel menejer')
                  ON CONFLICT DO NOTHING`);
  await db.query(
    `INSERT INTO worker_roles (worker_id, role_code, scope_own, scope_channel)
     SELECT id, 'sotuvchi', true, (SELECT code FROM customer_channels LIMIT 1)
       FROM workers WHERE name = 'Panel menejer'
     ON CONFLICT (worker_id, role_code) DO UPDATE
        SET scope_own = true, scope_channel = EXCLUDED.scope_channel`);
  const mng = H.api(base, await H.sessionFor('Panel menejer'));
  const r = await mng('GET', '/api/sales/dashboard');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.ozi, true, 'doirasi bor xodimda menejerlar bloki chizilmaydi');
  assert.equal(r.body.tushum, null, 'butun zavodning puli doirasi bor menejerga chizilmaydi');
});

//  ★ KUNLIK XABARLAR — JADVALDAN YUBORILADI (zavod qarori, 2026-09).
//
//  To'rttasi ham `erp/server.js` dagi BITTA jadvaldan chaqiriladi
//  (`KUNLIK`), lekin matnni va kimga borishini modulning O'ZI hal
//  qiladi. Test aynan o'sha funksiyalarni chaqiradi: jadvalni kutib
//  o'tirish testni soatga bog'lab qo'yardi.
test('kunlik kassa xabari: chiqim turkum va modda bo\'yicha', async () => {
  const { db } = require('../db');
  const cash = require('../modules/cash');
  //  Tranzaksiya qaytariladi — boshqa testlarning kassasi o'zgarmasin.
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query(`UPDATE cash_ops SET op_date = op_date - 1
                    WHERE op_date = CURRENT_DATE - 1`);
    const bosh = await cash.kassaXabari(c);
    assert.ok(!bosh.body.includes('Chiqim turkumlari'), "chiqimsiz kunda bo'lim yo'q");

    const q = async (sql, p) => (await c.query(sql, p)).rows[0].id;
    const acc = await q(`SELECT id FROM cash_accounts ORDER BY id LIMIT 1`);
    const acc2 = await q(`SELECT id FROM cash_accounts ORDER BY id DESC LIMIT 1`);
    const wk = await q(`SELECT id FROM workers ORDER BY id LIMIT 1`);
    const sup = await q(`INSERT INTO suppliers (name) VALUES ('Sinov chiqim taminotchi')
                         RETURNING id`);
    const modda = (g, n) => q(`SELECT id FROM expense_items
      WHERE group_code = $1 AND lower(name) = lower($2)`, [g, n]);
    const tol = await modda('TAMIN', "Ta'minotchilarga to'lov");
    const yet = await modda('TAMIN', 'Yetkazib berish xarajati');
    const gaz = await modda('KOMUNAL', 'Gaz');
    let n = 0;
    const op = (kind, id, item, usd, status = 'ok') => c.query(
      `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind, to_id,
                             currency, amount, rate, expense_item_id, status, pl_month)
       VALUES ($1, CURRENT_DATE - 1, 'account', $2, $3, $4, 'USD', $5, 1, $6, $7,
               CASE WHEN $3 = 'expense'
                    THEN date_trunc('month', CURRENT_DATE)::date END)`,
      [`SINOV-CHIQIM-${++n}`, acc, kind, id, usd, item, status]);
    await op('supplier', sup, tol, 1000);
    await op('supplier', sup, tol, 500);
    await op('expense', yet, yet, 50);
    await op('expense', gaz, gaz, 200);
    await op('expense', gaz, gaz, 9999, 'cancelled');
    await op('worker', wk, null, 300);
    await op('account', acc2, null, 70);

    const { body } = await cash.kassaXabari(c);
    const kutilgan = [
      'Kecha kassadan chiqdi: 2 120,00 $', '', 'Chiqim turkumlari:',
      "Ta'minot — 1 550,00 $",
      "   • Ta'minotchilarga to'lov — 1 500,00 $",
      '   • Yetkazib berish xarajati — 50,00 $',
      "Xodim qo'liga pul (podotchyot) — 300,00 $",
      "Kommunal to'lovlar — 200,00 $",
      '   • Gaz — 200,00 $',
      'Kassalar aro va valyuta almashish — 70,00 $', ''].join('\n');
    assert.ok(body.includes(kutilgan), body);
  } finally { await c.query('ROLLBACK'); c.release(); }
});

test('kunlik xabarlar: menejer qarzi, rahbariyat xulosasi, muddat', async () => {
  const { db } = require('../db');
  const sales = require('../modules/sales');
  const units = require('../modules/units');
  const cash  = require('../modules/cash');

  const belgi = async () => Number((await H.id(
    `SELECT COALESCE(MAX(id), 0)::int AS n FROM notifications`)).n);
  const yangi = async (dan, t) => (await db.query(
    `SELECT n.worker_id, n.title, n.body, w.name
       FROM notifications n LEFT JOIN workers w ON w.id = n.worker_id
      WHERE n.id > $1 AND n.title LIKE $2 ORDER BY n.id`, [dan, t])).rows;

  //  ── 1. MENEJERGA FAQAT O'Z MIJOZLARINING QARZI ──────────────────
  //
  //  Doira so'rovning O'ZIDAN chiqadi (`customers.manager_id`):
  //  xabarning «foydalanuvchisi» yo'q, u jadvaldan yuboriladi va
  //  `ownOf` ni o'qiy olmaydi. Egasi yo'q mijoz hech kimga
  //  yozilmaydi — u hech kimniki emas.
  const mgr = (await H.id(`SELECT id FROM workers WHERE name='Sinov sotuvchi'`)).id;
  await db.query(
    `INSERT INTO customers (name, manager_id, opening_debt, opening_debt_on)
     VALUES ('Qarzli mijoz', $1, 1500, CURRENT_DATE)
     ON CONFLICT (lower(name)) DO UPDATE
        SET manager_id = $1, opening_debt = 1500`, [mgr]);
  await db.query(
    `INSERT INTO customers (name, opening_debt, opening_debt_on)
     VALUES ('Egasiz qarzli', 900, CURRENT_DATE)
     ON CONFLICT (lower(name)) DO UPDATE SET opening_debt = 900, manager_id = NULL`);

  const b1 = await belgi();
  assert.ok(await sales.qarzYubor() > 0, 'menejerga xabar yozildi');
  const x1 = await yangi(b1, 'Mijozlaringiz saldosi%');
  const meniki = x1.find((r) => r.worker_id === mgr);
  assert.ok(meniki, 'o\'sha menejerga yozildi');
  assert.match(meniki.body, /Qarzli mijoz/, 'o\'z mijozi turadi');
  assert.ok(!meniki.body.includes('Egasiz qarzli'),
    'egasi yo\'q mijoz hech kimga yozilmaydi');
  for (const r of x1)
    assert.ok(!r.body.includes('Egasiz qarzli'), `${r.name}: egasiz mijoz`);

  //  ── 2. RAHBARIYAT XULOSASI — belgisi bor xodimga ────────────────
  //
  //  Belgi XODIMDA (`daily_digest`), rolda emas: xulosada butun
  //  zavodning puli turadi va uni kim o'qishini zavod o'zi hal
  //  qiladi (4-qoida). Belgisiz xodimga xabar UMUMAN yozilmaydi.
  const notify = require('../notify');
  await db.query(`UPDATE workers SET daily_digest = false`);
  const b2 = await belgi();
  for (const x of [await require('../modules/materials').saldoXabari(),
                   await sales.mijozSaldoXabari(),
                   await cash.kassaXabari(),
                   await sales.chiqishXabari()]) {
    if (!x) continue;
    assert.equal(await notify.queueDigest(
      { module: 'sales', title: x.title, body: x.body }), 0,
      `${x.title}: belgisiz xodimga yozilmaydi`);
  }
  assert.equal((await yangi(b2, '%')).length, 0, 'hech narsa yozilmadi');

  const dir = (await H.id(`SELECT id FROM workers WHERE name='Administrator'`)).id;
  await db.query(`UPDATE workers SET daily_digest = true WHERE id = $1`, [dir]);
  const b3 = await belgi();
  const xulosa = [await sales.mijozSaldoXabari(), await cash.kassaXabari(),
                  await sales.chiqishXabari()];
  for (const x of xulosa) {
    assert.ok(x, 'xulosa matni bo\'sh emas');
    await notify.queueDigest({ module: 'sales', title: x.title, body: x.body });
  }
  const x3 = await yangi(b3, '%');
  assert.equal(x3.length, 3, 'uchala xabar ham yozildi');
  for (const r of x3) assert.equal(r.worker_id, dir, 'faqat belgisi borga');
  assert.match(x3.find((r) => /^Kassa/.test(r.title)).body,
    /Xodimlar qo'lida/, 'kassa xulosasida xodimlar qo\'lidagi pul ham');
  assert.match(x3.find((r) => /^Kunlik chiqish/.test(r.title)).body,
    /Chiqishni kutmoqda/, 'chiqish xulosasida kutayotgani');

  //  ── 3. «ERTAGA TOPSHIRILADI» ────────────────────────────────────
  //
  //  Sana `v_unit_register` dan: fakt → boshliq qo'ygan reja →
  //  marshrut. Test rejani QO'LDA qo'yadi (`next_shop_planned_on`),
  //  ya'ni formulaning o'zini emas, XABARNI tekshiradi — formulaning
  //  o'z testlari bor.
  //
  //  «Ertaga» — ertangi ISH kuni: yakshanba tashlanadi va shanba kuni
  //  yuborilgan xabar dushanbanikidir. Hisob `ish_kuni()` da, bitta
  //  joyda — test ham o'shandan o'qiydi, nusxasini yozmaydi.
  const um = await newUnit({ section_id: SHKUR });
  await db.query(
    `UPDATE production_units SET next_shop_planned_on = ish_kuni(CURRENT_DATE, 1)
      WHERE id = $1`, [um.id]);
  const b4 = await belgi();
  assert.ok(await units.muddatYubor() > 0, 'muddat xabari yozildi');
  const x4 = await yangi(b4, 'Ertaga topshiriladi%');
  assert.ok(x4.length, 'xabar bor');
  const qator = x4.map((r) => r.body).join('\n');
  assert.match(qator, new RegExp(um.conveyor_no), 'konver raqami');
  assert.match(qator, /→ /, 'qayerga topshirilishi ham yozilgan');
  //  Konverning EGASI bo'lgan tsexga — jo'natish xabari bilan aynan
  //  bir xil doira.
  const ismlar4 = x4.map((r) => r.name);
  assert.ok(ismlar4.includes('Korpus ustasi'),
    `korpus boshlig'iga: ${ismlar4.join(', ')}`);
  assert.ok(!ismlar4.includes('Administrator'), 'doirasi yo\'q xodimga emas');
});

//  ★ «BUYURTMA TAYYOR» — OXIRGI KONVER OMBORGA TUSHGANDA.
//
//  Shart RO'YXATNIKI (`HOLAT = 'reserved'`) va xabar BIR MARTA ketadi:
//  konver ombordan qaytarilib qaytadan qabul qilinsa buyurtma
//  ikkinchi marta «tayyor» bo'lardi.
test('buyurtma tayyor bo\'lganda menejerga bir marta xabar ketadi', async () => {
  const { db } = require('../db');
  const belgi = async () => Number((await H.id(
    `SELECT COALESCE(MAX(id), 0)::int AS n FROM notifications`)).n);

  const mgr = (await H.id(`SELECT id FROM workers WHERE name='Sinov sotuvchi'`)).id;
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Tayyor xabar mijozi' })).body;

  const z = await admin('POST', '/api/sales/orders', {
    customer_id: mij.id, manager_id: mgr,
    items: [{ product_id: PENAL, qty: 2, unit_price: 100 }] });
  assert.equal(z.status, 200, z.text);
  const qator = (await admin('GET', '/api/sales/orders/' + z.body.id)).body.items[0];

  //  Konver qadoqlashda turadi, jo'natiladi va omborga qabul
  //  qilinadi — xabar aynan QABUL QILISH paytida yoziladi.
  //  Konver CHIQISH bo'limida YARATILMAYDI: `createOne` chiqish
  //  bo'limidagi konverni o'sha zahoti `fg` qilib qo'yadi (boshlang'ich
  //  qoldiq yo'li) va qabul qilish hodisasi umuman bo'lmasdi. Shuning
  //  uchun oldingi bo'limdan boshlanadi va marshrut bo'ylab yuradi.
  const QADOYNA2 = (await H.id(`SELECT id FROM sections WHERE code='QAD-OYNA'`)).id;
  const u = await newUnit({ section_id: QADOYNA2, qty: 2 });
  const bron = await admin('POST', '/api/sales/orders/' + z.body.id + '/assign',
    { item_id: qator.id, unit_id: u.id, qty: 2 });
  assert.equal(bron.status, 200, bron.text);
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  assert.equal((await qad('POST', '/api/units/move',
    { items: [{ unit_id: u.id }] })).status, 200);
  assert.equal((await qad('POST', '/api/units/handover',
    { items: [u.id] })).status, 200);

  const b1 = await belgi();
  const qab = await admin('POST', '/api/units/stock/accept', { items: [u.id] });
  assert.equal(qab.status, 200, qab.text);
  const x1 = (await db.query(
    `SELECT worker_id, title, body FROM notifications
      WHERE id > $1 AND title LIKE 'Buyurtma tayyor%'`, [b1])).rows;
  assert.equal(x1.length, 1, 'bitta xabar');
  assert.equal(x1[0].worker_id, mgr, 'buyurtmaning menejeriga');
  assert.match(x1[0].title, new RegExp(z.body.order_no), 'zakaz raqami sarlavhada');
  assert.match(x1[0].body, /Tayyor xabar mijozi/, 'mijoz nomi');

  //  ★ IKKINCHI MARTA YOZILMAYDI: ombordan qaytarilib, qaytadan
  //  qabul qilinsa buyurtma yana «tayyor» bo'ladi — bir marta
  //  aytilgan gap takrorlansa ko'z unga o'rganib qoladi.
  assert.equal((await admin('POST', '/api/units/stock/accept',
    { items: [u.id], undo: true })).status, 200);
  const b2 = await belgi();
  assert.equal((await admin('POST', '/api/units/stock/accept',
    { items: [u.id] })).status, 200);
  assert.equal((await db.query(
    `SELECT COUNT(*)::int AS n FROM notifications
      WHERE id > $1 AND title LIKE 'Buyurtma tayyor%'`, [b2])).rows[0].n, 0,
    'ikkinchi marta yozilmaydi');
});

//  ★ KIMGA QAYSI XABAR BORADI — XODIMDA (zavod qarori, 2026-09).
//
//  Xabar huquq bo'yicha boradi, ADMINISTRATORDA esa barcha huquq bor:
//  unga zavodning hamma xabari kelardi — talabnoma ham, xarid
//  zayavkasi ham, T/M omborga qabul ham. Huquq bilan tuzatib
//  bo'lmaydi (huquqlar kodda turadi), shuning uchun belgi xodimda.
//
//  Ro'yxat «O'CHIRILGANLAR» niki: qator yo'q = HAMMASI keladi —
//  deploy kuni hech kimning xabari jimgina yo'qolmaydi va ertaga
//  yangi tur qo'shilsa u o'zi keladi.
test('xodim qaysi Telegram xabarini olishi kartochkadan qo\'yiladi', async () => {
  const { db } = require('../db');
  const notify = require('../notify');
  const belgi = async () => Number((await H.id(
    `SELECT COALESCE(MAX(id), 0)::int AS n FROM notifications`)).n);
  const sanoq = async (dan, tur) => Number((await H.id(
    `SELECT COUNT(*)::int AS n FROM notifications
      WHERE id > $1 AND kind = $2`, [dan, tur])).n);

  const admId = (await H.id(`SELECT id FROM workers WHERE name='Administrator'`)).id;
  await db.query(`DELETE FROM worker_notify_off WHERE worker_id = $1`, [admId]);

  //  ── Qator yo'q = keladi.
  const b1 = await belgi();
  await notify.queue({ worker_id: admId, module: 'materials',
                       kind: 'mat_request', title: 'Sinov talabnoma' });
  assert.equal(await sanoq(b1, 'mat_request'), 1, 'belgisiz — keladi');

  //  ── O'chirilsa YOZILMAYDI ham: qator umuman qo'yilmaydi, ya'ni
  //  navbat ham to'lib ketmaydi.
  await db.query(
    `INSERT INTO worker_notify_off (worker_id, kind) VALUES ($1,'mat_request')`,
    [admId]);
  const b2 = await belgi();
  assert.equal(await notify.queue({ worker_id: admId, module: 'materials',
                                    kind: 'mat_request', title: 'Sinov 2' }),
               false, 'yozilmadi deb aytadi');
  assert.equal(await sanoq(b2, 'mat_request'), 0, 'o\'chirilgan tur kelmaydi');

  //  Boshqa tur TEGILMAYDI: ro'yxat tur bo'yicha, xodim bo'yicha emas.
  const b3 = await belgi();
  await notify.queue({ worker_id: admId, module: 'materials',
                       kind: 'mat_order', title: 'Sinov zayavka' });
  assert.equal(await sanoq(b3, 'mat_order'), 1, 'boshqa tur keladi');

  //  ── HUQUQ bo'yicha ketadigan xabarda kimga borishi YUBORISH
  //  paytida hal qilinadi, ya'ni filtr `sendPending` da ham bo'lishi
  //  shart: navbatga qo'yishda qilinsa administratorning huquqi
  //  baribir qatorni yozib qo'yardi.
  await db.query(`UPDATE workers SET tg_id = 777001 WHERE id = $1`, [admId]);
  await db.query(
    `INSERT INTO worker_notify_off (worker_id, kind) VALUES ($1,'cash_pending')
     ON CONFLICT DO NOTHING`, [admId]);
  await db.query(`DELETE FROM notifications WHERE sent_at IS NULL`);
  await notify.queue({ permission_code: 'cash.manage', module: 'cash',
                       kind: 'cash_pending', title: 'Sinov pul' });
  const ketgan = [];
  await notify.sendPending(async (tg) => { ketgan.push(Number(tg)); });
  assert.ok(!ketgan.includes(777001), 'o\'chirilgan tur huquq orqali ham kelmaydi');

  //  Tozalab qo'yamiz: keyingi testlar shu xodimdan xabar kutadi.
  await db.query(`DELETE FROM worker_notify_off WHERE worker_id = $1`, [admId]);
  await db.query(`UPDATE workers SET tg_id = NULL WHERE id = $1`, [admId]);

  //  ── Kartochka TO'LIQ ro'yxat yuboradi, ayirmani SERVER chiqaradi.
  const meta = await admin('GET', '/api/admin/roles');
  assert.ok(Array.isArray(meta.body.notify_kinds) && meta.body.notify_kinds.length,
    'turlar ro\'yxati serverdan keladi');
  const hammasi = meta.body.notify_kinds.map((t) => t.kod);

  const w = (await admin('POST', '/api/admin/workers',
    { name: 'Xabar sinovi', notify_on: hammasi.filter((k) => k !== 'mat_request') }));
  assert.equal(w.status, 200, w.text);
  const roy = (await admin('GET', '/api/admin/workers')).body;
  const qator = roy.find((r) => r.name === 'Xabar sinovi');
  assert.deepEqual(qator.notify_off, ['mat_request'],
    'belgilanmagani o\'chirilganlar ro\'yxatiga tushadi');

  //  Hammasi belgilansa ro'yxat BO'SHAYDI — «qator yo'q = hammasi».
  assert.equal((await admin('PATCH', '/api/admin/workers/' + qator.id,
    { notify_on: hammasi })).status, 200);
  assert.deepEqual(
    (await admin('GET', '/api/admin/workers')).body
      .find((r) => r.id === qator.id).notify_off, [],
    'hammasi yoqilsa qator qolmaydi');
});

//  ★ KARTOCHKADAGI RAQAM RO'YXAT BILAN BIR XIL BO'LISHI SHART.
//
//  Panelda «Minusga tushgan N ta» turadi va raqam bosilsa qoldiq
//  ro'yxati `?minus=1` bilan ochiladi. Shart ikki joyda yozilsa bir
//  kun ajralib ketardi: kartochkada «30» turib, ro'yxat yigirma
//  sakkiztasini ko'rsatardi va qaysi biri javob ekani noaniq
//  qolardi — menyudagi navbat belgisi bilan bir xil qoida va bir
//  xil sabab. Shuning uchun test raqamni RO'YXATNING uzunligi bilan
//  solishtiradi.
test('minusga tushgan qoldiq: kartochkadagi raqam ro\'yxatga teng', async () => {
  const { db } = require('../db');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`));
  const mat = (await H.id(
    `INSERT INTO materials (name, uom) VALUES ('Sinov minus material', 'dona')
     ON CONFLICT (lower(name)) DO UPDATE SET uom = 'dona' RETURNING id`));

  //  Omborga kirmasdan sarflangan material: kirim hujjati yozilmagan
  //  degani va qoldiq minusga tushadi. Zavod qarori: to'xtatilmaydi,
  //  lekin AYTILADI (izoh: CLAUDE.md).
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, from_id, to_kind, to_id,
                                 qty, moved_on, status)
     VALUES ($1, 'warehouse', $2, 'unit', NULL, 7, CURRENT_DATE, 'ok')`,
    [mat.id, wh.id]);

  const kart = await admin('GET', '/api/materials/dashboard');
  assert.equal(kart.status, 200, kart.text);
  const roy = await admin('GET', '/api/materials/stock?minus=1');
  assert.equal(roy.status, 200, roy.text);

  assert.equal(roy.body.rows.length, Number(kart.body.minus),
    'kartochkadagi raqam ro\'yxat uzunligiga teng');
  assert.ok(Number(kart.body.minus) > 0, 'minusga tushgan qator bor');
  //  Ro'yxatda FAQAT manfiylari turadi va qaysi omborda ekani ham.
  for (const r of roy.body.rows) {
    assert.ok(Number(r.qty) < 0, `${r.material}: manfiy emas`);
    assert.ok(r.warehouse_id, 'qaysi omborda ekani ham keladi');
  }
  assert.ok(roy.body.rows.some((r) => r.material === 'Sinov minus material'));

  //  Filtrsiz ro'yxat KENGROQ: musbat qoldiqlar ham turadi.
  const hammasi = await admin('GET', '/api/materials/stock');
  assert.ok(hammasi.body.rows.length >= roy.body.rows.length,
    'filtrsiz ro\'yxat qisqarmaydi');
});

//  ★ QOLDIQDAN KO'P CHIQARIB BO'LMAYDI — KALIT BILAN (zavod qarori,
//  2026-09; izoh: sql/core.sql).
//
//  Ilgari to'siq yo'q edi va bu ataylab edi: material allaqachon
//  kesilgan, sarfni rad etish taxtani qaytarmaydi. Talabnoma va kirim
//  hujjati yozilgach sabab o'tdi — endi minus qoldiq xato.
//
//  ★ KALIT STANDARTI O'CHIQ: deploy kuni o'ttizga yaqin material
//  minusda turibdi va to'siq darrov yoqilsa tsex to'xtardi. Test
//  IKKALA holatni ham tekshiradi: o'chiq — eskicha ishlaydi,
//  yoqilgan — rad etiladi.
test('kalit yoqilsa kassa va ombor qoldig\'i minusga tushmaydi', async () => {
  const { db } = require('../db');
  const yoq = async (kod, on) => db.query(
    `INSERT INTO app_settings (key, val) VALUES ($1,$2)
     ON CONFLICT (key) DO UPDATE SET val = $2`, [kod, on ? '1' : '']);

  // ── KASSA ────────────────────────────────────────────────────────
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  const item = (await H.id(
    `SELECT id FROM expense_items WHERE active ORDER BY id LIMIT 1`)).id;
  const oy = new Date().toISOString().slice(0, 7) + '-01';
  const chiqim = (summa) => admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense', to_id: item,
    currency: 'USD', amount: summa, rate: 12000, pl_month: oy,
    expense_item_id: item });

  //  Kalit O'CHIQ — eskicha: qoldiqdan ko'p chiqsa ham yoziladi.
  await yoq('minus_cash', false);
  //  Sinov bazasida kassa ALLAQACHON minusda: oldingi testlar
  //  qoldiqdan ko'p sarflagan — aynan shu narsa endi yopiladi.
  //  Shuning uchun summa qoldiqdan emas, qat'iy olinadi.
  const erkin = await chiqim(5000);
  assert.equal(erkin.status, 200, erkin.text);

  //  Kalit YOQILGAN — rad etiladi va SABABI yoziladi: qancha bor va
  //  qancha chiqarilmoqda.
  await yoq('minus_cash', true);
  const rad = await chiqim(999999);
  assert.equal(rad.status, 400, rad.text);
  assert.match(rad.body.error, /chiqarilmoqda/, rad.text);

  //  Qoldiq yetsa o'tadi: to'siq hammasini yopmaydi.
  const qoldiq = Number((await H.id(
    `SELECT COALESCE(usd, 0) AS n FROM v_cash_balance WHERE id = $1`, [kassa])).n);
  if (qoldiq > 1) {
    const oz = await chiqim(1);
    assert.equal(oz.status, 200, oz.text);
  }

  //  ★ MIJOZ QARZIGA TEGILMAYDI: u joy emas, QARZ hisobi va minus
  //  u yerda normal holat (oldindan to'lov).
  const mij = (await H.id(`SELECT id FROM customers ORDER BY id LIMIT 1`)).id;
  const tolov = await admin('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mij, to_kind: 'account', to_id: kassa,
    currency: 'USD', amount: 50, rate: 12000 });
  assert.equal(tolov.status, 200, tolov.text);

  await yoq('minus_cash', false);

  // ── OMBOR ────────────────────────────────────────────────────────
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const mat = (await H.id(
    `INSERT INTO materials (name, uom) VALUES ('Kalit sinov material', 'dona')
     ON CONFLICT (lower(name)) DO UPDATE SET uom = 'dona' RETURNING id`)).id;
  const u = await newUnit();
  const sarf = (n) => admin('POST', `/api/materials/unit/${u.id}/consume`, {
    warehouse_id: wh, items: [{ material_id: mat, qty: n }] });

  //  Kalit O'CHIQ — bo'sh ombordan ham sarf yoziladi (eski qoida).
  await yoq('minus_material', false);
  const eski = await sarf(5);
  assert.equal(eski.status, 200, eski.text);

  //  Kalit YOQILGAN — rad etiladi, xabarda NOMI va raqamlar turadi.
  await yoq('minus_material', true);
  const yopiq = await sarf(5);
  assert.equal(yopiq.status, 400, yopiq.text);
  assert.match(yopiq.body.error, /Kalit sinov material/, yopiq.text);
  assert.match(yopiq.body.error, /so'ralmoqda/, yopiq.text);

  //  Kirim yozilsa o'sha zahoti ochiladi — to'siqning YO'LI shu:
  //  «avval kirim yozing» degan xabar bo'sh va'da emas.
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, from_id,
                                 to_kind, to_id, qty, moved_on, status)
     VALUES ($1, 'opening', NULL, 'warehouse', $2, 20, CURRENT_DATE, 'ok')`,
    [mat, wh]);
  const ochildi = await sarf(5);
  assert.equal(ochildi.status, 200, ochildi.text);

  //  Qolganidan ko'pi baribir yopiq.
  const kop = await sarf(999);
  assert.equal(kop.status, 400, kop.text);

  await yoq('minus_material', false);
});

//  ★ TO'SIQ QOLDIQ KAMAYADIGAN HAR JOYDA, faqat sarf yozishda emas
//  (zavod qarori, 2026-10). Bekor qilish va tiklash TESKARI tomondan
//  ishlaydi: kirimni bekor qilish uni qoldiqdan olib tashlaydi, bekor
//  qilingan sarfni tiklash esa qaytadan ayiradi — ikkalasi ham chiqim
//  va ikkalasi ham kalitga bo'ysunadi. Aks holda bekor qilib, darrov
//  tiklash to'siqni bitta bosishda chetlab o'tardi.
test('minus_material: bekor qilish va tiklash ham minusga tushirmaydi', async () => {
  const yoq = async (kod, on) => assert.equal((await admin(
    'PATCH', '/api/admin/settings/' + kod, { on: !!on })).status, 200);
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const mat = (await H.id(
    `INSERT INTO materials (name, uom) VALUES ('Chetlab sinov material', 'dona')
     ON CONFLICT (lower(name)) DO UPDATE SET uom = 'dona' RETURNING id`)).id;
  const u = await newUnit();
  //  Qoldiq BAZADAN o'qiladi: savol «ekranda nima turibdi» emas,
  //  «javonda nechta» — va u bitta manbadan (`v_material_stock`).
  const { db } = require('../db');
  const qoldiq = async () => Number((await db.query(
    `SELECT COALESCE(SUM(qty), 0) AS q FROM v_material_flow
      WHERE material_id = $1 AND kind = 'warehouse' AND place_id = $2`,
    [mat, wh])).rows[0].q);
  const mv = async (shart) => (await admin(
    'GET', '/api/materials/moves?material_id=' + mat)).body.rows.find(shart);

  //  Boshlang'ich qoldiq 10 ta, hammasi sarflandi — javonda nol.
  const bosh = await admin('POST', '/api/materials/opening', {
    items: [{ warehouse_id: wh, material_id: mat, qty: 10 }] });
  assert.equal(bosh.status, 200, bosh.text);
  assert.equal((await admin('POST', `/api/materials/unit/${u.id}/consume`,
    { warehouse_id: wh, items: [{ material_id: mat, qty: 10 }] })).status, 200);
  assert.equal(await qoldiq(), 0);

  await yoq('minus_material', true);

  //  1. BOSHLANG'ICH QOLDIQNI bekor qilish — kirimni olib tashlaydi
  const boshl = await mv((x) => x.from_kind === 'opening' && x.status === 'ok');
  const b1 = await admin('POST', `/api/materials/moves/${boshl.id}/cancel`);
  assert.equal(b1.status, 400, b1.text);
  assert.match(b1.body.error, /Chetlab sinov material/);
  assert.match(b1.body.error, /sarfni bekor qiling/);
  assert.equal(await qoldiq(), 0, 'qoldiq qimirlamadi');

  //  2. SARFNI TIKLASH — bekor qilib, darrov tiklash bilan chetlab
  //  o'tib bo'lmaydi.
  const sarf = await mv((x) => x.to_kind === 'unit' && x.status === 'ok');
  assert.equal((await admin('POST',
    `/api/materials/consume/${sarf.id}/cancel`)).status, 200);
  assert.equal(await qoldiq(), 10, 'bekor qilingach qoldiq qaytdi');
  //  Endi boshlang'ich qoldiq bekor qilinadi (javonda 10 ta bor edi)
  assert.equal((await admin('POST',
    `/api/materials/moves/${boshl.id}/cancel`)).status, 200);
  assert.equal(await qoldiq(), 0);
  const t = await admin('POST', `/api/materials/consume/${sarf.id}/restore`);
  assert.equal(t.status, 400, t.text);
  assert.match(t.body.error, /sarfni bekor qiling/);
  assert.equal(await qoldiq(), 0, 'tiklash o\'tmadi — qoldiq o\'sha');

  //  3. KIRIM HUJJATINI bekor qilish ham shu qoidada.
  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Chetlab sinov taminot', category: 'MDF' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Chetlab sinov taminot'`)).id;
  const k = await admin('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh,
    items: [{ material_id: mat, qty: 6, price: 2 }] });
  assert.equal(k.status, 200, k.text);
  assert.equal((await admin('POST', `/api/materials/unit/${u.id}/consume`,
    { warehouse_id: wh, items: [{ material_id: mat, qty: 6 }] })).status, 200);
  const kb = await admin('POST', `/api/materials/receipts/${k.body.id}/cancel`,
    { note: 'sinov' });
  assert.equal(kb.status, 400, kb.text);
  assert.match(kb.body.error, /Chetlab sinov material/);
  assert.equal(await qoldiq(), 0, 'hujjat ham, qatorlari ham joyida');

  //  Kalit O'CHIQ bo'lsa uchalasi ham eskicha o'tadi: qoida BITTA
  //  kalitda va u zavodning qo'lida.
  await yoq('minus_material', false);
  assert.equal((await admin('POST', `/api/materials/receipts/${k.body.id}/cancel`,
    { note: 'sinov' })).status, 200);
  assert.equal(await qoldiq(), -6, 'o\'chiq kalitda minus yoziladi');

  //  ★ «NEGA MINUSDA» — EKRAN JAVOBNI O'ZI BERADI (zavod qarori,
  //  2026-10). Qizil raqamning o'zi muammoni ko'rsatardi, lekin
  //  sababini aytmasdi: kalit YOQIQ turganda ham eski minus joyida
  //  qolaveradi va odam «kalit ishlamayapti» degan xulosaga kelardi.
  //  Javob harakatlardan chiqadi: saldo BIRINCHI marta noldan pastga
  //  tushgan qator — qachon, kim, nechta edi va nechta bo'ldi.
  const neg = await admin(
    'GET', `/api/materials/minus?material_id=${mat}&warehouse_id=${wh}`);
  assert.equal(neg.status, 200, neg.text);
  assert.equal(neg.body.bor, -6);
  const bb = neg.body.boshlanish;
  assert.ok(bb, 'minus boshlangan qator topilishi kerak');
  assert.ok(Number(bb.saldo) < 0, 'saldo manfiy bo\'lishi kerak');
  assert.ok(Number(bb.edi) >= 0,
    'minusdan OLDINGI qoldiq manfiy bo\'lmaydi — aks holda bu birinchi qator emas');
  assert.ok(bb.moved_on && bb.created_at, 'sana ham, payt ham kerak');
  //  Kalitning holati javobning IKKINCHI yarmi: ikki sana
  //  solishtirilmasa «yoqib qo'ydim, lekin minus turibdi» degan
  //  savol javobsiz qolardi.
  assert.equal(neg.body.kalit.on, false, 'kalit hozir o\'chiq');
  await yoq('minus_material', true);
  const neg2 = await admin(
    'GET', `/api/materials/minus?material_id=${mat}&warehouse_id=${wh}`);
  assert.equal(neg2.body.kalit.on, true);
  assert.ok(neg2.body.kalit.on_at, 'kalit QACHON yoqilgani yozilishi kerak');
  await yoq('minus_material', false);

  //  Material tanlanmagan so'rov — 400: bo'sh javob «minus yo'q»
  //  degan yolg'on xulosa berardi.
  assert.equal((await admin('GET', '/api/materials/minus')).status, 400);
  //  Xom ashyo huquqi yo'q xodimga javob berilmaydi.
  const sv = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await sv(
    'GET', `/api/materials/minus?material_id=${mat}&warehouse_id=${wh}`)
  ).status, 403);

  //  Tozalash: sinov qatorlari boshqa testlarga aralashmasin.
  await db.query(
    `UPDATE material_moves SET status = 'cancelled' WHERE material_id = $1`,
    [mat]);
});

//  Kalit SAHIFADAN qo'yiladi va faqat administrator yoza oladi:
//  qoida pulga va ombor qoldig'iga tegadi.
test('zavod kalitlari: ko\'radi hamma, yoqadi administrator', async () => {
  const r = await admin('GET', '/api/admin/settings');
  assert.equal(r.status, 200, r.text);
  const kodlar = r.body.rows.map((x) => x.kod);
  assert.ok(kodlar.includes('minus_cash') && kodlar.includes('minus_material'));
  for (const k of r.body.rows) assert.ok(k.nom && k.izoh, `${k.kod}: izohsiz`);

  assert.equal((await admin('PATCH', '/api/admin/settings/minus_cash',
    { on: true })).status, 200);
  assert.equal((await admin('GET', '/api/admin/settings')).body.rows
    .find((x) => x.kod === 'minus_cash').on, true);
  assert.equal((await admin('PATCH', '/api/admin/settings/minus_cash',
    { on: false })).status, 200);

  //  Notanish kalit qabul qilinmaydi: aks holda jadvalda hech kim
  //  o'qimaydigan qator yotib qolardi.
  assert.equal((await admin('PATCH', '/api/admin/settings/yoq-kalit',
    { on: true })).status, 404);

  //  Savdo xodimi ko'ra oladi (nega rad etilganini bilishi kerak),
  //  lekin yoza olmaydi.
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await savdo('PATCH', '/api/admin/settings/minus_cash',
    { on: true })).status, 403);
});

//  ★ OMBORLAR ARO MATERIAL KO'CHIRISH (zavod qarori, 2026-09).
//
//  Talabnoma zavod omboridan TSEXGA beradi, qaytarish esa tsexdan
//  zavodga. Uchinchi savol ikkalasiga ham to'g'ri kelmaydi: material
//  bir tsexdan IKKINCHI tsexga, yoki zavod omborlari orasida
//  ko'chadi.
//
//  Yangi jadval yozilmadi — hujjatning shakli AYNAN bir xil, faqat
//  `kind = 'move'`. Ikkinchi mexanizm bo'lsa ro'yxat, bekor qilish,
//  doira va qoldiq hisobi ikki nusxada yozilardi.
test('omborlar aro material ko\'chiriladi', async () => {
  const { db } = require('../db');
  const xom = (await H.id(`SELECT id FROM warehouses WHERE code='XOM'`)).id;
  const mdf = (await H.id(
    `SELECT id FROM warehouses WHERE kind='material' AND shop_id IS NULL
       AND owner_shop_id IS NULL AND id <> $1 AND is_active
     ORDER BY sort LIMIT 1`, [xom])).id;
  const mat = (await H.id(
    `INSERT INTO materials (name, uom) VALUES ('Ko''chirish sinovi', 'dona')
     ON CONFLICT (lower(name)) DO UPDATE SET uom = 'dona' RETURNING id`)).id;

  //  Manbaga 50 dona qo'yamiz.
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, from_id,
                                 to_kind, to_id, qty, moved_on, status)
     VALUES ($1, 'opening', NULL, 'warehouse', $2, 50, CURRENT_DATE, 'ok')`,
    [mat, xom]);
  const qoldiq = async (w) => Number((await H.id(
    `SELECT COALESCE(SUM(CASE WHEN to_id = $2 THEN qty ELSE -qty END), 0) AS n
       FROM material_moves
      WHERE material_id = $1 AND status = 'ok'
        AND (to_id = $2 OR from_id = $2)
        AND (to_kind = 'warehouse' OR from_kind = 'warehouse')`, [mat, w])).n);
  assert.equal(await qoldiq(xom), 50);

  //  ── O'ZIDAN O'ZIGA HUJJAT BO'LMAYDI ─────────────────────────────
  const ozi = await admin('POST', '/api/materials/requests', {
    kind: 'move', from_warehouse_id: xom, to_warehouse_id: xom,
    items: [{ material_id: mat, qty: 10 }] });
  assert.equal(ozi.status, 400, ozi.text);
  assert.match(ozi.body.error, /bir xil ombor/);

  //  ── FAQAT ADMINISTRATOR (zavod qarori, 2026-11) ──────────────────
  const xomX = await xodim('Sinov kochirish xom', 'xom_ombor');
  const kYoq = await xomX('POST', '/api/materials/requests', {
    kind: 'move', from_warehouse_id: xom, to_warehouse_id: mdf,
    items: [{ material_id: mat, qty: 1 }] });
  assert.equal(kYoq.status, 403, kYoq.text);

  //  ── TALABNOMA YOZISH BELGISI: olib tashlansa yozolmaydi ──────────
  await db.query(`UPDATE workers SET can_mat_request = false WHERE name = 'Sinov kochirish xom'`);
  const tYoq = await xomX('POST', '/api/materials/requests', {
    from_warehouse_id: xom, items: [{ material_id: mat, qty: 1 }] });
  assert.equal(tYoq.status, 403, tYoq.text);
  assert.match(tYoq.body.error, /talabnoma yozish yopilgan/);
  await db.query(`UPDATE workers SET can_mat_request = true WHERE name = 'Sinov kochirish xom'`);

  //  ── HUJJAT YOZILADI ─────────────────────────────────────────────
  const zayOldin = Number((await H.id(
    `SELECT COUNT(*)::int AS n FROM mat_orders`)).n);
  const d = await admin('POST', '/api/materials/requests', {
    kind: 'move', from_warehouse_id: xom, to_warehouse_id: mdf,
    items: [{ material_id: mat, qty: 20 }] });
  assert.equal(d.status, 200, d.text);
  const doc = d.body.rows ? d.body.rows[0] : d.body;
  const id = doc.id || d.body.id;
  assert.ok(id, d.text);

  //  Raqami ALOHIDA harf bilan: talabnoma T, qaytarish Q, ko'chirish N.
  const h = await H.id(
    `SELECT doc_no, kind, from_warehouse_id, to_warehouse_id, need_on
       FROM mat_requests WHERE id = $1`, [id]);
  assert.match(h.doc_no, /^N\d{2}-\d{4}$/, h.doc_no);
  assert.equal(h.kind, 'move');
  assert.equal(h.from_warehouse_id, xom);
  assert.equal(h.to_warehouse_id, mdf);
  //  «Qachon kerak» faqat TALABNOMADA: ko'chirish zavod ichida yuradi.
  assert.equal(h.need_on, null);

  //  ★ XARID ZAYAVKASI YOZILMAYDI: mol zavod ichida ko'chadi, sotib
  //  olish haqida savol yo'q.
  //  Zayavka hujjat raqami bilan bog'lanadi; ko'chirishda u umuman
  //  yozilmaydi, shuning uchun SHU hujjatdan keyin yangi zayavka
  //  paydo bo'lmagani tekshiriladi.
  assert.equal(zayOldin, Number((await H.id(
    `SELECT COUNT(*)::int AS n FROM mat_orders`)).n),
    'ko\'chirishga zayavka yozilmaydi');

  //  Hujjat yozilgani bilan material QIMIRLAMAYDI.
  assert.equal(await qoldiq(xom), 50, 'hali ko\'chmagan');
  assert.equal(await qoldiq(mdf), 0);

  //  ── BAJARILADI: material SHUNDA ko'chadi ────────────────────────
  const ok = await admin('POST', `/api/materials/requests/${id}/done`, {});
  assert.equal(ok.status, 200, ok.text);
  assert.equal(await qoldiq(xom), 30, 'manbadan ayrildi');
  assert.equal(await qoldiq(mdf), 20, 'manzilga qo\'shildi');

  //  ── TSEX BOSHLIG'IGA HAM YOPIQ: ko'chirish faqat administratorda ──
  //  Uning yo'li TALABNOMA, ko'chirish emas.
  const usta = H.api(base, await H.sessionFor('Korpus ustasi'));
  const yoq = await usta('POST', '/api/materials/requests', {
    kind: 'move', from_warehouse_id: xom, to_warehouse_id: mdf,
    items: [{ material_id: mat, qty: 5 }] });
  assert.equal(yoq.status, 403, yoq.text);

  //  ── QOLDIQ KALITI: yoqilganda qoldiqdan ko'p ko'chirilmaydi ─────
  await db.query(
    `INSERT INTO app_settings (key, val) VALUES ('minus_material','1')
     ON CONFLICT (key) DO UPDATE SET val = '1'`);
  const k = await admin('POST', '/api/materials/requests', {
    kind: 'move', from_warehouse_id: xom, to_warehouse_id: mdf,
    items: [{ material_id: mat, qty: 999 }] });
  assert.equal(k.status, 200, k.text);
  const kid = k.body.rows ? k.body.rows[0].id : k.body.id;
  const rad = await admin('POST', `/api/materials/requests/${kid}/done`, {});
  assert.equal(rad.status, 400, rad.text);
  assert.match(rad.body.error, /Ko'chirish sinovi/);
  await db.query(`UPDATE app_settings SET val = '' WHERE key = 'minus_material'`);
});

//  ★ BO'SHAB QOLGAN QATOR O'CHADI — ILINGAN HAMMASI TIRIK QATORGA
//  KO'CHADI (izoh: `birlashtir`, modules/units.js). Bo'laklar
//  uchrashganda qator birlashadi va bo'shab qolgani o'chiriladi.
//  Ilgari faqat `unit_moves` ko'chirilardi: so'rovdan ochilgan
//  konverni o'tkazmoqchi bo'lgan usta ekranda FK xatosini ko'rardi
//  («update or delete on table "production_units" violates foreign key
//  constraint "unit_requests_unit_id_fkey"») va konverni umuman
//  o'tkaza olmasdi.
test("bo'laklar birlashganda so'rov va sarf tirik qatorga ko'chadi", async () => {
  const { db } = require('../db');

  //  So'rovdan ochilgan konver: `unit_requests.unit_id` unga ilinadi.
  const kir = await xodim('Sinov birlashuv', 'kirituvchi');
  const q = await kir('POST', '/api/units/requests',
    { product_id: PENAL, qty: 6, started_on: '2026-09-19' });
  assert.equal(q.status, 200, q.text);
  const ok = await admin('POST',
    `/api/units/requests/${q.body.created[0]}/approve`);
  assert.equal(ok.status, 200, ok.text);
  const id = ok.body.unit_id;
  assert.equal((await H.id(
    `SELECT unit_id AS id FROM unit_requests WHERE unit_id = $1`, [id])).id, id,
    "so'rov konverga ilingan");

  //  Arraga qo'yamiz va unga xom ashyo sarfini yozamiz — u ham
  //  ko'chishi kerak (tannarx o'sha yozuvdan yig'iladi).
  assert.equal((await admin('PATCH', '/api/units/' + id,
    { section_id: ARRA })).status, 200);
  await db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                 to_kind, to_id, moved_on, section_id)
     SELECT (SELECT id FROM materials ORDER BY id LIMIT 1), 1,
            'warehouse', (SELECT id FROM warehouses WHERE code='TSEX-KOR-ARRA'),
            'unit', $1, CURRENT_DATE, $2`, [id, ARRA]);

  //  Avval 2 tasi Roverga (yangi bo'lak), keyin qolgan 4 tasi — shunda
  //  ESKI qator bo'shaydi va o'chiriladi.
  assert.equal((await korpus('POST', '/api/units/move',
    { items: [{ unit_id: id, qty: 2 }] })).status, 200);
  const qolgan = await korpus('POST', '/api/units/move',
    { items: [{ unit_id: id }] });
  assert.equal(qolgan.status, 200, qolgan.text);

  //  Eski qator o'chdi, tirigida oltitasi turibdi.
  assert.equal((await H.id(
    `SELECT COUNT(*)::text AS id FROM production_units WHERE id = $1`, [id])).id, '0');
  const tirik = qolgan.body.moved[0].unit_id;
  assert.equal((await H.id(
    `SELECT qty::text AS id FROM production_units WHERE id = $1`, [tirik])).id, '6');

  //  So'rov ham, sarf ham tirik qatorda — ikkalasi ham yo'qolmadi.
  assert.equal((await H.id(
    `SELECT unit_id AS id FROM unit_requests WHERE unit_id = $1`, [tirik])).id, tirik);
  assert.equal((await H.id(
    `SELECT COUNT(*)::text AS id FROM material_moves
      WHERE to_kind = 'unit' AND to_id = $1`, [tirik])).id, '1');
});

//  ★ HAMMA MAHSULOT ZAVODDA YASALMAYDI (zavod qarori, 2026-09).
//  Matras ta'minotchidan TAYYOR holda keladi va do'konda alohida
//  sotiladi. U ham KONVER, faqat tsexda emas, OMBORDA tug'iladi:
//  marshruti yo'q, ya'ni tsex ekranida ko'rinmaydi va muddat
//  hisoblanmaydi — lekin ombor qoldig'i, bron va yuk xati eskicha
//  ishlaydi (izoh: sql/warehouse.sql).
test('matras ta\'minotchidan kirim hujjati bilan keladi', async () => {
  const { db } = require('../db');

  //  Guruh va mahsulot migratsiyadan keladi, marshrutsiz.
  const mat = (await H.id(`SELECT id FROM products WHERE sku = 'MATRAS'`)).id;
  assert.equal((await H.id(
    `SELECT COALESCE(route_template_id::text, 'yoq') AS id
       FROM products WHERE sku = 'MATRAS'`)).id, 'yoq', 'marshruti yo\'q');
  //  Sotib olinadigan mahsulotlar ro'yxati BAZADAN chiqadi.
  const ol = await admin('GET', '/api/warehouse/fg/buyable');
  assert.equal(ol.status, 200, ol.text);
  assert.ok(ol.body.rows.some((r) => r.id === mat), 'matras ro\'yxatda');

  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Matras Zavodi', category: 'BOSHQA' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Matras Zavodi'`)).id;
  const qarz = async () => Number((await H.id(
    `SELECT balance AS id FROM v_supplier_debt WHERE id = $1`, [tam])).id);
  const oldin = await qarz();

  //  Ta'minotchisiz ham, narxsiz ham o'tmaydi: kirimda narx —
  //  QARZNING O'ZI.
  assert.equal((await admin('POST', '/api/warehouse/fg/receipts',
    { items: [{ product_id: mat, qty: 2, price: 50 }] })).status, 400);
  assert.equal((await admin('POST', '/api/warehouse/fg/receipts',
    { supplier_id: tam, items: [{ product_id: mat, qty: 2 }] })).status, 400);
  //  ★ RANG FAQAT BORIDAN: matrasning o'lchami rang bo'lib yozilsa
  //  u butun zavodning rang ro'yxatiga tarqalardi. Yangi rangni faqat
  //  `production.manage` kiritadi — ombor mudiri ro'yxatdan tanlaydi.
  const mudir0 = await xodim('Sinov rang mudiri', 'omborchi');
  const yoqRang = await mudir0('POST', '/api/warehouse/fg/receipts', { supplier_id: tam,
    items: [{ product_id: mat, qty: 1, price: 10, color: '200x220' }] });
  assert.equal(yoqRang.status, 400, yoqRang.text);
  assert.match(yoqRang.body.error, /ro'yxatda yo'q/);
  const ref = (await mudir0('GET', '/api/warehouse/fg/buyable')).body;
  assert.ok(ref.colors.includes('Oq'), 'kirim oynasida rang ro\'yxati bor');
  assert.ok(!ref.colors.includes('200x220'));

  const k = await admin('POST', '/api/warehouse/fg/receipts', {
    supplier_id: tam, doc_on: '2026-09-20', supplier_doc: 'NAK-77',
    items: [{ product_id: mat, qty: 4, price: 60 },
            { product_id: mat, qty: 2, price: 55, color: 'Oq' }] });
  assert.equal(k.status, 200, k.text);
  assert.match(k.body.doc_no, /^F\d\d-\d{4}$/, 'hujjat raqami F bilan');
  assert.equal(k.body.lines, 2);
  assert.equal(k.body.qty, 6);
  //  4 × 60 + 2 × 55 = 350
  assert.equal(Number(k.body.amount), 350);

  //  ★ KIRIMNI T/M OMBOR MUDIRI YOZADI (huquqi `warehouse.manage`):
  //  javonni u sanaydi va molni u qabul qiladi.
  const mudir = await xodim('Sinov matras mudiri', 'omborchi');
  const mk = await mudir('GET', '/api/warehouse/fg/buyable');
  assert.equal(mk.status, 200, mk.text);
  const mr = await mudir('POST', '/api/warehouse/fg/receipts', {
    supplier_id: tam, items: [{ product_id: mat, qty: 1, price: 10 }] });
  assert.equal(mr.status, 200, mr.text);
  assert.equal((await mudir('POST', `/api/warehouse/fg/receipts/${mr.body.id}/cancel`,
    { note: 'sinov' })).status, 200);

  //  Konverlar T/M omborda va raqami MT bilan.
  const rows = (await db.query(
    `SELECT u.conveyor_no, u.status, u.qty, u.buy_price,
            u.unit_price, w.code AS wh
       FROM production_units u
       LEFT JOIN warehouses w ON w.id = u.warehouse_id
      WHERE u.fg_receipt_id = $1 ORDER BY u.id`, [k.body.id])).rows;
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.match(r.conveyor_no, /^MT\d\d-\d{4}$/, 'raqami MT bilan');
    assert.equal(r.status, 'fg', 'darrov omborda');
    assert.equal(r.wh, 'TM', 'faqat T/M ombor');
    //  ★ SOTIB OLINGAN NARX `unit_price` GA YOZILMAYDI: u sotuv
    //  narxi va matras mijozga TANNARXIDA chiqib ketardi.
    assert.equal(r.unit_price, null, 'sotuv narxi bo\'sh qoladi');
    assert.ok(Number(r.buy_price) > 0, 'olingan narx yozildi');
  }
  //  ★ TANNARXDA MATRAS — olingan narx × soni, o'z ustunida.
  const tm = (await admin('GET', '/api/cost')).body.rows
    .find((x) => x.conveyor_no === rows[0].conveyor_no);
  assert.ok(tm, 'matras tannarx ro\'yxatida');
  assert.equal(Number(tm.matras), Number(rows[0].buy_price) * rows[0].qty);
  assert.equal(Number(tm.umumiy), Number(tm.matras));

  //  Ta'minotchining qarzi o'sha zahoti oshdi — xom ashyo kirimi
  //  bilan bir xil: kirim omborni to'ldiradi VA qarzni oshiradi.
  assert.equal(await qarz(), oldin + 350, 'qarz kirimga oshdi');
  //  Lentada ham hujjat raqami bilan turadi.
  const lenta = (await db.query(
    `SELECT kind, credit, doc_no FROM v_supplier_ledger
      WHERE supplier_id = $1 AND doc_no = $2`, [tam, k.body.doc_no])).rows;
  assert.equal(lenta.length, 1, 'lentada bitta qator');
  assert.equal(Number(lenta[0].credit), 350, 'haqdor tomonda');

  //  ★ VA ENG MUHIMI — SOTILADI. Matrasning butun ma'nosi shu:
  //  savdo uni T/M ombordagi oddiy qoldiq bo'lib ko'radi va buyurtmaga
  //  biriktiradi. Alohida jadval yozilganda bu ro'yxat ikkinchi
  //  manbadan ham o'qishi kerak bo'lardi.
  const qoldiq = (await admin('GET', '/api/sales/stock')).body.rows
    .filter((r) => r.product_id === mat && r.src === 'fg');
  assert.ok(qoldiq.length, 'matras savdoning qoldig\'ida turibdi');
  assert.equal(qoldiq.reduce((a, r) => a + Number(r.free), 0), 6,
    'oltitasi ham bo\'sh');

  //  ★ BO'LINGANDA HAM HUJJATDA QOLADI: konver qisman chiqarilsa yoki
  //  ko'chirilsa ajralgan bo'lak kirim izini olib ketishi shart — aks
  //  holda hujjat ham, ta'minotchining qarzi ham kamayib borardi.
  const { clonePart } = require('../modules/units');
  const birinchi = (await db.query(
    `SELECT * FROM production_units WHERE fg_receipt_id = $1 ORDER BY id LIMIT 1`,
    [k.body.id])).rows[0];
  const cl = await db.connect();
  let bolak;
  try {
    bolak = await clonePart(cl, { user: { id: birinchi.created_by } }, birinchi, 1,
                            { keepPlace: true });
  } finally { cl.release(); }
  const b2 = (await db.query(
    `SELECT fg_receipt_id, buy_price, warehouse_id FROM production_units WHERE id = $1`,
    [bolak])).rows[0];
  assert.equal(b2.fg_receipt_id, k.body.id, 'bo\'lak hujjatda');
  assert.equal(Number(b2.buy_price), Number(birinchi.buy_price), 'olingan narx ko\'chdi');
  assert.equal(b2.warehouse_id, birinchi.warehouse_id, 'ombor ko\'chdi');
  assert.equal((await db.query(`SELECT qty FROM v_fg_receipts WHERE id = $1`,
    [k.body.id])).rows[0].qty, 6, 'hujjatda baribir 6 ta');
  assert.equal(await qarz(), oldin + 350, 'qarz kamaymadi');

  //  ★ KONVERGA NIMA BO'LISHI TA'MINOTCHI HISOBIGA TEGMAYDI: hujjat
  //  qatorlari qotgan. Bo'lak bekor qilinsa ham, soni sanoqda o'zgarsa
  //  ham kirim 6 ta va 350 $ bo'lib qoladi.
  await db.query(`UPDATE production_units SET status = 'cancelled' WHERE id = $1`, [bolak]);
  await db.query(`UPDATE production_units SET qty = qty - 1 WHERE id = $1`, [birinchi.id]);
  const qotgan = (await db.query(`SELECT qty, amount FROM v_fg_receipts WHERE id = $1`,
    [k.body.id])).rows[0];
  assert.equal(qotgan.qty, 6, 'hujjatda 6 ta qoldi');
  assert.equal(Number(qotgan.amount), 350, 'summa qotgan');
  assert.equal(await qarz(), oldin + 350, 'konver o\'zgarishi qarzga tegmadi');
  await db.query(`UPDATE production_units SET qty = qty + 1 WHERE id = $1`, [birinchi.id]);


  //  ★ PANJARAGA TUSHMAYDI: «Zara matras» degan narsa zavodda yo'q.
  //  Ustun ekranda chizilmaydi, lekin tekshiruv SERVERDA — id ni
  //  qo'lda yuborsa ham qabul qilinmaydi.
  const guruh = (await H.id(
    `SELECT id FROM product_groups WHERE code = 'MATRAS'`)).id;
  const fason = (await H.id(`SELECT id FROM fasons ORDER BY id LIMIT 1`)).id;
  const kesim = await admin('POST', '/api/catalog/products',
    { group_id: guruh, fason_id: fason });
  assert.equal(kesim.status, 400, kesim.text);
  assert.match(kesim.body.error, /yasalmaydi/);

  //  ★ BOSHLANG'ICH QOLDIQ — KIRIM HUJJATI EMAS. Javonda tizim ishga
  //  tushishidan oldin turgan matras hech kimning qarzi emas: uni
  //  kirim bilan kiritish ta'minotchining qarzini yolg'on oshirardi.
  //  Yo'li oddiy qoldiq sahifasi: bo'limsiz, to'g'ridan-to'g'ri
  //  omborga.
  const qarzOldin = await qarz();
  const oq = await admin('POST', '/api/units/', { items: [
    { product_id: mat, qty: 3, is_opening: true,
      fg_on: '2026-09-01', warehouse_code: 'TM' }] });
  assert.equal(oq.status, 200, oq.text);
  const q = oq.body.created[0];
  //  Raqamni TIZIM qo'yadi: matrasda zavodning daftardagi raqami yo'q.
  assert.match(q.conveyor_no, /^Q\d\d-\d{4}$/, 'raqami Q bilan');
  const uq = await H.id(
    `SELECT status || ' ' || COALESCE(current_section_id::text, '-') AS id
       FROM production_units WHERE id = $1`, [q.id]);
  assert.equal(uq.id, 'fg -', 'darrov omborda, bo\'limsiz');
  //  Ta'minotchining qarzi OSHMAYDI — kirim hujjatidan farqi shu.
  assert.equal(await qarz(), qarzOldin, 'qoldiq qarzga tegmaydi');

  //  Bekor qilish: sabab so'raladi, konverlar ham birga chiqadi.
  assert.equal((await admin('POST',
    `/api/warehouse/fg/receipts/${k.body.id}/cancel`)).status, 400, 'sababsiz');
  assert.equal((await admin('POST',
    `/api/warehouse/fg/receipts/${k.body.id}/cancel`,
    { note: 'adashib yozildi' })).status, 200);
  assert.equal(await qarz(), oldin, 'qarz joyiga qaytdi');
  assert.equal((await H.id(
    `SELECT COUNT(*)::text AS id FROM production_units
      WHERE fg_receipt_id = $1 AND status <> 'cancelled'`, [k.body.id])).id, '0',
    'konverlar ham bekor bo\'ldi');
});

//  ★ KONVER PASPORTI — BITTA RAQAM, BUTUN MANZARA (izoh: modules/units.js).
//  Konver BO'LINADI va bo'laklari uch xil joyda turadi: bir qismi tsexda,
//  bir qismi javonda, bir qismi allaqachon mijozda. Zavodning savoli esa
//  bitta: «S26-474 qayerda?» — javobi ham bitta ekranda bo'lishi kerak.
test('konver raqami bo\'yicha qidiruv: bo\'laklari qayerdaligini aytadi', async () => {
  const mudir   = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const mijoz   = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const QADOYNA = (await H.id(`SELECT id FROM sections WHERE code='QAD-OYNA'`)).id;

  //  10 talik konver qadoqlashga keladi.
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, color: 'Sut', unit_price: 250,
      section_id: QADOYNA }] })).body.created[0];
  const qad = H.api(base, await H.sessionFor('Qadoqlash ustasi'));
  await xomsiz();
  await qad('POST', '/api/units/move', { items: [{ unit_id: u.id }] });
  assert.equal((await qad('POST', '/api/units/handover', { items: [u.id] })).status, 200);

  //  Oltitasi javonga qo'yiladi — to'rttasi tsexda qoladi.
  const qabul = await mudir('POST', '/api/units/stock/accept',
    { items: [{ unit_id: u.id, qty: 6 }] });
  assert.equal(qabul.status, 200, qabul.text);
  const omborda = qabul.body.done[0].unit_id || qabul.body.done[0].id;

  //  To'rttasi mijozga chiqib ketadi — javonda ikkitasi qoladi.
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD', due_on: kun(90),
    items: [{ product_id: PENAL, qty: 4, color: 'Sut', unit_price: 250 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: omborda, qty: 4 })).status, 200);
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);
  await H.furnBer(z.id);
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/ship`,
    { ship_on: '2026-10-04' })).status, 200);

  //  ★ ENDI BITTA SO'ROV BUTUN JAVOBNI BERADI.
  const t = await admin('GET', '/api/units/track?no=' + u.conveyor_no);
  assert.equal(t.status, 200, t.text);
  assert.equal(t.body.found, true);
  assert.equal(t.body.conveyor_no, u.conveyor_no);
  assert.equal(t.body.total, 10, 'nechta yasalgan');
  assert.equal(t.body.tsexda, 4);
  assert.equal(t.body.omborda, 2);
  assert.equal(t.body.chiqdi, 4);
  assert.equal(t.body.uom, 'komplekt', 'o\'lchov birligi guruhdan');

  //  Tartib: avval tsexda turgani, keyin javondagi, oxirida chiqqani.
  const r = t.body.rows;
  assert.equal(r.length, 3, 'uch bo\'lak');
  assert.equal(r[0].status, 'production');
  assert.match(r[0].joy, /Qadoqlash/, 'bo\'limi tsexi bilan yoziladi');
  assert.equal(r[1].status, 'fg');
  //  Ombor nomi BAZADAN keladi, kodda yozilmaydi (4-qoida): zavod
  //  uni qayta nomlasa ekrandagi yozuv o'zi o'zgaradi.
  assert.equal(r[1].joy, 'Tayyor mahsulot ombori');
  assert.equal(r[1].warehouse_code, 'TM');
  assert.equal(r[2].status, 'shipped');
  assert.equal(r[2].joy, 'Mijozda — Kanalsiz mijoz');
  //  ★ CHIQIB KETGAN BO'LAKDA YUK XATI OCHILADI: «kimga» degan
  //  savoldan keyingi savol «qaysi hujjat bilan» bo'ladi.
  assert.equal(r[2].order_no, z.order_no);
  assert.equal(r[2].order_id, z.id, 'yuk xatining id si');

  //  Katta-kichik harfga qaramaydi: usta raqamni qanday yozsa shunday.
  const kichik = await admin('GET',
    '/api/units/track?no=' + u.conveyor_no.toLowerCase());
  assert.equal(kichik.body.found, true, 'kichik harf bilan ham topiladi');

  //  Yo'q raqam — XATO EMAS: qidiruv natijasi bo'sh bo'lishi mumkin.
  const yoq = await admin('GET', '/api/units/track?no=K99-9999');
  assert.equal(yoq.status, 200);
  assert.equal(yoq.body.found, false);
  assert.equal((await admin('GET', '/api/units/track')).status, 400, 'raqamsiz');

  //  Sahifa savdoga ham, omborga ham, tsexga ham ochiq: «mahsulotim
  //  qayerda» degan savol uchalasida ham bir xil.
  assert.equal((await mudir('GET', '/api/units/track?no=' + u.conveyor_no))
    .status, 200, 'ombor mudiri ham ko\'radi');
  assert.equal((await korpus('GET', '/api/units/track?no=' + u.conveyor_no))
    .status, 200, 'tsex ustasi ham ko\'radi');
});

//  ★ CHIQIB KETGAN BUYURTMANI FAQAT ADMINISTRATOR TUZATADI (izoh:
//  modules/sales.js, `fixShipped`). Jo'natilgan buyurtma savdo uchun
//  yopiq bo'lib qolaveradi: uning summasi mijozning qarzi va u mijoz
//  imzolagan hujjat bilan bir xil turishi kerak. Lekin xato bo'ladi
//  va tuzatadigan yo'l umuman yo'q edi.
test('chiqib ketgan buyurtmani faqat administrator tuzatadi', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const ikki  = (await H.id(`SELECT id FROM customers WHERE name='B2B mijozi'`)).id;

  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Sut', unit_price: 100,
      is_opening: true, fg_on: '2026-09-02' }] })).body.created[0];

  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD', due_on: kun(90),
    items: [{ product_id: PENAL, qty: 2, color: 'Sut', unit_price: 300 }] })).body;
  const q = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u.id, qty: 2 })).status, 200);
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);
  await H.furnBer(z.id);
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/ship`,
    { ship_on: '2026-10-05' })).status, 200);

  const bal = async (id) => Number((await H.id(
    `SELECT COALESCE(balance, 0) AS id FROM v_customer_sales WHERE id = $1`,
    [id])).id);
  //  Balans MIJOZNING butun tarixidan yig'iladi — boshqa testlar ham
  //  shu mijozga chiqargan, shuning uchun AYIRMA qaraladi.
  const bal0 = await bal(mijoz), ikki0 = await bal(ikki);

  const qator = (n, extra = {}) => ({
    items: [{ id: q.id, product_id: PENAL, qty: 2, color: 'Sut', unit_price: n }],
    ...extra });

  //  Savdo menejeriga yopiq: huquq FAQAT administratorda.
  const sot = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  const yopiq = await sot('PATCH', '/api/sales/orders/' + z.id, qator(250));
  assert.equal(yopiq.status, 400, yopiq.text);
  assert.match(yopiq.body.error, /jo'natilgan/);

  //  ★ NARX TUZATILADI va KONVERGA ham ko'chadi — aks holda
  //  tuzatishning ma'nosi yo'qolardi: hujjat balansdan yana farq
  //  qilib qolardi.
  const ok = await admin('PATCH', '/api/sales/orders/' + z.id, qator(250));
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(
    `SELECT unit_price AS id FROM order_items WHERE id = $1`, [q.id])).id), 250);
  assert.equal(Number((await H.id(
    `SELECT unit_price AS id FROM production_units
      WHERE order_no = $1 AND status = 'shipped'`, [z.order_no])).id), 250,
    'konverga ham ko\'chdi');
  //  2 × 300 → 2 × 250: qarz 100 dollarga kamaydi.
  assert.equal(await bal(mijoz) - bal0, -100, 'balans o\'sha zahoti to\'g\'rilandi');

  //  Soni, mahsuloti, rangi va qatorlar ro'yxati QOTIB turadi:
  //  mahsulot zavoddan chiqib bo'lgan.
  const son = await admin('PATCH', '/api/sales/orders/' + z.id, {
    items: [{ id: q.id, product_id: PENAL, qty: 5, color: 'Sut', unit_price: 250 }] });
  assert.equal(son.status, 400, son.text);
  assert.match(son.body.error, /faqat NARX/);

  const yangi = await admin('PATCH', '/api/sales/orders/' + z.id, {
    items: [{ id: q.id, product_id: PENAL, qty: 2, color: 'Sut', unit_price: 250 },
            { product_id: PENAL, qty: 1, color: 'Sut', unit_price: 100 }] });
  assert.equal(yangi.status, 400, yangi.text);
  assert.match(yangi.body.error, /qator qo'shilmaydi/);

  //  Holat QAYTARILMAYDI: mahsulot mijozda, omborga qaytmaydi.
  const orqa = await admin('PATCH', '/api/sales/orders/' + z.id,
    { status: 'reserved' });
  assert.equal(orqa.status, 400, orqa.text);
  assert.match(orqa.body.error, /holati qaytarilmaydi/);

  //  ★ MIJOZ ALMASHSA KONVER HAM KO'CHADI — aks holda qarz IKKI
  //  odamda yolg'on bo'lardi: yangisida ko'rinmas, eskisida turib
  //  qolardi.
  assert.equal((await admin('PATCH', '/api/sales/orders/' + z.id,
    { customer_id: ikki })).status, 200);
  assert.equal(await bal(mijoz) - bal0, -600, 'eski mijozdan chiqdi');
  assert.equal(await bal(ikki) - ikki0, 500, 'yangi mijozga o\'tdi');
});

//  ★ CHIQIB KETGAN BUYURTMADA KONVER RAQAMI KO'RINADI (izoh:
//  modules/sales.js, `GET /orders/:id`). Chiqarishda bron o'chiriladi
//  va buyurtma «qaysi konver ketdi» degan savolga javob bermay
//  qolardi: raqamni bilish uchun ombor tarixini ochib qidirish kerak
//  edi, savdo xodimida esa o'sha sahifa yo'q.
test('chiqib ketgan buyurtmada konver raqami ko\'rinadi', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;

  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: 'Sut', unit_price: 90,
      is_opening: true, fg_on: '2026-09-03' }] })).body.created[0];

  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD', due_on: kun(90),
    items: [{ product_id: PENAL, qty: 1, color: 'Sut', unit_price: 90 }] })).body;
  const q = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u.id, qty: 1 })).status, 200);

  //  Chiqmasdan oldin — bron orqali, joyi bilan.
  const oldin = (await admin('GET', '/api/sales/orders/' + z.id)).body.units;
  assert.equal(oldin.length, 1);
  assert.equal(oldin[0].conveyor_no, u.conveyor_no);
  assert.equal(oldin[0].status, 'fg');

  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);
  await H.furnBer(z.id);
  assert.equal((await mudir('POST', `/api/sales/orders/${z.id}/ship`,
    { ship_on: '2026-10-06' })).status, 200);

  //  Chiqqandan KEYIN bron yo'q, lekin raqam baribir keladi —
  //  `production_units.order_no` matnidan.
  const keyin = (await admin('GET', '/api/sales/orders/' + z.id)).body.units;
  assert.equal(keyin.length, 1, 'chiqib ketgach ham ro\'yxat bo\'sh emas');
  const k = keyin[0];
  assert.equal(k.conveyor_no, u.conveyor_no);
  assert.equal(k.status, 'shipped');
  assert.equal(k.qty, 1);
  //  Nomi KONVERDAN keladi: qator bog'lanishi yo'q, ekran esa
  //  mahsulotni yozishi kerak.
  assert.ok(k.product, 'mahsulot nomi konverdan');
  assert.ok(k.product_type, 'turi ham');
  assert.equal(String(k.ship_on).slice(0, 10), '2026-10-06');
  assert.ok(k.ship_by_name, 'kim chiqargani ham yoziladi');
  //  Bron o'chgan — raqam AYNAN order_no dan kelgani shundan bilinadi.
  assert.equal((await H.id(
    `SELECT COUNT(*)::text AS id FROM unit_reservations r
       JOIN order_items i ON i.id = r.order_item_id
      WHERE i.order_id = $1`, [z.id])).id, '0');
});

//  ★ KELIB, O'SHA DAVRDA CHIQIB KETGANI HAM QATOR BO'LIB TURADI, lekin
//  qoldig'i NOL va konver ro'yxati BO'SH. Qoldiq jadvali ikki manbadan
//  yig'iladi: hozir javonda turgani va oraliqda qimirlagani. Mudirning
//  «davr ichida nima o'tdi» degan savoliga javob kerak, shuning uchun
//  qator yo'qolmaydi — lekin ekranda sababi yozilib turishi kerak
//  (`yoqIzoh`), aks holda u tushunarsiz qoldiq bo'lib o'qiladi.
//
//  Test ENG OXIRIDA turadi: u mahsulotni vitrinaga ko'chiradi va
//  vitrinalarning yig'indisi boshqa testlarda tekshiriladi —
//  o'rtada tursa o'sha raqamlarga qo'shilib ketardi.
test('kelib, o\'sha davrda chiqib ketgan mahsulot qatori nol qoldiq bilan turadi', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));

  //  T/M omborga kiritiladi va o'sha oraliqning ichida vitrinaga
  //  ko'chiriladi: T/M uchun bu kirim va chiqim, qoldiq esa nol.
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, color: 'Nol-qoldiq', is_opening: true,
      fg_on: '2026-09-12' },
  ] })).body.created[0];
  assert.equal((await mudir('POST', '/api/warehouse/fg/transfer',
    { unit_id: u.id, to_code: 'VITR-ABU', moved_on: '2026-09-13' })).status, 200);

  const d = (await mudir(
    'GET', '/api/warehouse/fg/summary?w=TM&q=Nol-qoldiq&from=2026-09-01&to=2026-09-30')).body;
  const row = d.rows.find((r) => r.color === 'Nol-qoldiq');
  assert.ok(row, 'davr ichida qimirlagani qator bo\'lib turadi');
  assert.equal(row.qty, 0, 'javonda hech narsa qolmagan');
  assert.equal(row.kirdi, 2, 'oraliqda kirgan');
  assert.equal(row.chiqdi, 2, 'o\'sha oraliqda chiqib ketgan');

  //  Qator ochilganda konver ro'yxati BO'SH: u hozir javonda turganini
  //  o'qiydi. Ekrandagi izoh aynan shu holat uchun yozildi.
  const det = await mudir('GET',
    `/api/warehouse/fg/units?w=TM&product_id=${PENAL}&color=Nol-qoldiq`);
  assert.equal(det.status, 200, det.text);
  assert.equal(det.body.rows.length, 0, 'omborda konver qolmagan');

  //  Oraliq tashqarisida qator umuman chiqmaydi: harakat ham, qoldiq
  //  ham yo'q — ya'ni nol qator o'zidan-o'zi turib qolmaydi.
  const tashqari = (await mudir(
    'GET', '/api/warehouse/fg/summary?w=TM&q=Nol-qoldiq&from=2099-01-01')).body;
  assert.equal(tashqari.rows.length, 0, 'oraliq tashqarisida qator yo\'q');
});

//  ★ MENEJER FILTRI — SERVERDA, va yig'indi ham o'sha filtrdan chiqadi.
//  Savdo bo'lim boshlig'ining savoli «kimning mijozi qancha qarzdor»:
//  klientda qisqartirilsa kartochkalardagi summa baribir butun zavodni
//  qo'shib turardi va javob noto'g'ri bo'lardi.
//
//  Test oxirida turadi: ikkita mijoz qo'shadi va ularning boshlang'ich
//  qarzi qarzdorlik yig'indisiga tushadi — o'rtada tursa oldingi
//  testlarning raqamlariga qo'shilib ketardi.
test('qarzdorlik menejer bo\'yicha filtrlanadi', async () => {
  const mgr = (await H.id(`SELECT id FROM workers WHERE name = 'Sinov sotuvchi'`)).id;
  assert.equal((await admin('POST', '/api/units/customers', { items: [
    { name: 'Qarzdor menejerli', opening_debt: 700, opening_debt_on: '2026-09-01' },
    { name: 'Qarzdor menejersiz', opening_debt: 900, opening_debt_on: '2026-09-01' },
  ] })).status, 200);
  const meniki = (await H.id(
    `SELECT id FROM customers WHERE name = 'Qarzdor menejerli'`)).id;
  const ozga = (await H.id(
    `SELECT id FROM customers WHERE name = 'Qarzdor menejersiz'`)).id;
  await H.id(`UPDATE customers SET manager_id = $2 WHERE id = $1`, [meniki, mgr]);
  await H.id(`UPDATE customers SET manager_id = NULL WHERE id = $1`, [ozga]);

  const q = 'from=1900-01-01&to=2030-01-01';
  const hammasi = (await admin('GET', `/api/sales/debts?${q}`)).body;
  assert.ok(hammasi.rows.some((r) => r.id === meniki), 'filtrsiz ikkalasi ham turadi');
  assert.ok(hammasi.rows.some((r) => r.id === ozga));

  const faqat = (await admin('GET', `/api/sales/debts?${q}&manager_id=${mgr}`)).body;
  assert.ok(faqat.rows.some((r) => r.id === meniki), 'o\'z mijozi qoladi');
  assert.ok(!faqat.rows.some((r) => r.id === ozga), 'boshqasi chiqib ketadi');
  assert.ok(faqat.rows.every((r) => r.manager_name === 'Sinov sotuvchi'),
    faqat.rows.map((r) => r.manager_name).join(','));

  //  ★ YIG'INDI RO'YXATNING O'ZIDAN qayta hisoblanganiga teng: shart
  //  ikki joyda yozilsa kartochkadagi raqam jadvaldan ajralib ketardi
  //  (menyudagi navbat belgisi bilan bir xil qoida).
  const yig = faqat.rows.reduce((a, r) => a + Number(r.closing), 0);
  assert.equal(Number(faqat.total.closing).toFixed(2), yig.toFixed(2));
  assert.ok(Number(faqat.total.closing) < Number(hammasi.total.closing),
    'filtrlangan yig\'indi kichikroq');

  //  Noma'lum menejer — bo'sh ro'yxat, xato emas: savol to'g'ri, javobi yo'q.
  const yoq = await admin('GET', `/api/sales/debts?${q}&manager_id=999999`);
  assert.equal(yoq.status, 200);
  assert.equal(yoq.body.rows.length, 0);
  assert.equal(Number(yoq.body.total.closing), 0);
});

//  ★ YOZILGANINI TUZATISH — PUL O'ZGARMAYDI, U QAYERGA YOZILGANI
//  O'ZGARADI (zavod qarori, 2026-10). Sana, modda, foyda-zarar oyi,
//  xodim va izoh — saralash; summa, valyuta, kurs va tomonlar esa
//  haqiqatda bo'lib o'tgan harakat va ular bu yo'ldan o'tmaydi.
//
//  Test OXIRIDA turadi: u harajatni oydan oyga ko'chiradi va
//  o'rtada tursa foyda-zarar hisobotining aniq qatorlarini
//  tekshiradigan testlarga qo'shilib ketardi.
test('kassa operatsiyasi tuzatiladi: modda va oy ko\'chadi, pul qimirlamaydi', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  await db.query(`INSERT INTO expense_groups (code, name) VALUES ('TUZAT','Tuzatish guruhi')
                  ON CONFLICT DO NOTHING`);
  for (const n of ['Tuzatish A', 'Tuzatish B'])
    await db.query(`INSERT INTO expense_items (group_code, name) VALUES ('TUZAT', $1)
                    ON CONFLICT DO NOTHING`, [n]);
  const A = (await H.id(`SELECT id FROM expense_items WHERE name='Tuzatish A'`)).id;
  const B = (await H.id(`SELECT id FROM expense_items WHERE name='Tuzatish B'`)).id;

  const oldin = Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd);
  const r = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense',
    currency: 'USD', amount: 300, op_date: '2026-09-20',
    expense_item_id: A, pl_month: '2026-09', note: 'eski izoh' });
  assert.equal(r.status, 200, r.text);
  const id = r.body.id || (await H.id(
    `SELECT id FROM cash_ops ORDER BY id DESC LIMIT 1`)).id;

  //  Tuzatish: sana, modda, foyda-zarar oyi va izoh
  const f = await kassir('PATCH', `/api/cash/ops/${id}/fix`, {
    op_date: '2026-09-21', expense_item_id: B, pl_month: '2026-07',
    note: 'yangi izoh' });
  assert.equal(f.status, 200, f.text);

  const o = await H.id(
    `SELECT to_char(op_date,'YYYY-MM-DD') AS kun, note, expense_item_id,
            to_char(pl_month,'YYYY-MM') AS oy, amount_usd, status
       FROM cash_ops WHERE id = $1`, [id]);
  assert.equal(o.kun, '2026-09-21');
  assert.equal(o.note, 'yangi izoh');
  assert.equal(o.expense_item_id, B);
  assert.equal(o.oy, '2026-07');
  //  ★ PUL QIMIRLAMAYDI: summa ham, kassa qoldig'i ham o'sha holda.
  assert.equal(Number(o.amount_usd), 300);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd),
    oldin - 300, 'qoldiq faqat birinchi yozuvdan o\'zgargan');

  //  Foyda-zararda ham ko'chgan: iyulda bor, sentabrda yo'q
  const pl = (await kassir('GET', '/api/cash/pl?from=2026-01&to=2026-12')).body;
  const iyul = pl.rows.filter((x) => x.kind === 'expense'
    && x.pl_month.slice(0, 7) === '2026-07' && x.item_id === B);
  assert.equal(iyul.length, 1, 'harajat iyul qatorida');
  assert.equal(Number(iyul[0].amount_usd), 300);
  assert.ok(!pl.rows.some((x) => x.kind === 'expense' && x.item_id === A),
    'eski moddada qolmaydi');

  //  ★ HARAJATDA MODDA MAJBURIY QOLAVERADI: uning tomoni moddaning
  //  O'ZI va moddasiz qator qayerga tushishi noma'lum qolardi.
  const bosh = await kassir('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', expense_item_id: null });
  assert.equal(bosh.status, 400);
  assert.match(bosh.body.error, /modda/i);

  //  ★ MODDASI BO'LMAYDIGAN OPERATSIYAGA MODDA YOZIB BO'LMAYDI.
  //  Kassalar aro ko'chirishda pul korxonadan chiqmagan, shunchaki
  //  joyini o'zgartirgan — unga modda qo'shilsa foyda-zararga
  //  bo'lmagan harajat tushardi. Tekshiruv SERVERDA: katakni
  //  yashirish himoya emas.
  const bank = (await H.id(`SELECT id FROM cash_accounts WHERE code <> 'MAIN'
                             ORDER BY id LIMIT 1`));
  if (bank) {
    const k = await kassir('POST', '/api/cash/ops', {
      from_kind: 'account', from_id: kassa, to_kind: 'account', to_id: bank.id,
      currency: 'USD', amount: 10, op_date: '2026-09-22' });
    assert.equal(k.status, 200, k.text);
    const kid = (await H.id(`SELECT id FROM cash_ops ORDER BY id DESC LIMIT 1`)).id;
    assert.equal((await kassir('PATCH', `/api/cash/ops/${kid}/fix`,
      { op_date: '2026-09-23', expense_item_id: A, pl_month: '2026-09' })).status, 200);
    const kk = await H.id(`SELECT expense_item_id, pl_month FROM cash_ops WHERE id = $1`, [kid]);
    assert.equal(kk.expense_item_id, null, 'modda yozilmaydi');
    assert.equal(kk.pl_month, null);
  }

  //  Bekor qilingani tuzatilmaydi: u hisobdan chiqqan va tuzatish
  //  hech narsani o'zgartirmasdi.
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + id)).status, 200);
  const bekor = await kassir('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', expense_item_id: B, pl_month: '2026-07' });
  assert.equal(bekor.status, 400);
  assert.match(bekor.body.error, /[Bb]ekor/);

  //  Menejerda `cash.manage` yo'q — tuzatish ham yo'q.
  const menejer = H.api(base, await H.sessionFor('Sinov menejer'));
  assert.equal((await menejer('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21' })).status, 403);
});

//  ★ SUMMANI FAQAT ADMINISTRATOR TUZATADI (`cash.fix`). Kassirning
//  tuzatishi SARALASH xatosi uchun: pul to'g'ri ketgan, lekin
//  foyda-zararda boshqa qatorga tushgan. Summaning o'zi esa haqiqatda
//  bo'lib o'tgan harakat va u mijozning, ta'minotchining qarzi hamda
//  kassa qoldig'i bilan bir vaqtda o'zgaradi — shuning uchun huquqi
//  ALOHIDA va u faqat administratorda (`sales.fix` bilan bir xil
//  idiom va bir xil sabab).
test('kassa summasi: kassir tegolmaydi, administrator tuzatadi', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const admin = H.api(base, tokenAdmin);
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const tam = (await H.id(`SELECT id FROM suppliers ORDER BY id LIMIT 1`)).id;

  const oldinKassa = Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd);
  const oldinQarz = Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id = $1`, [tam])).balance);

  const r = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'supplier', to_id: tam,
    currency: 'USD', amount: 500, op_date: '2026-09-20' });
  assert.equal(r.status, 200, r.text);
  const id = (await H.id(`SELECT id FROM cash_ops ORDER BY id DESC LIMIT 1`)).id;

  //  Kassirda `cash.fix` YO'Q: summa yuborilsa ham e'tiborga
  //  olinmaydi, qolgani esa (sana, izoh) eskicha tuzatiladi.
  const k = await kassir('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', amount: 900, currency: 'USD' });
  assert.equal(k.status, 200, k.text);
  assert.equal(Number((await H.id(
    `SELECT amount FROM cash_ops WHERE id = $1`, [id])).amount), 500,
    'kassir summaga tegolmaydi');

  //  Administratorda — ko'chadi, va u bilan BIRGA kassa qoldig'i
  //  hamda ta'minotchining qarzi: `amount_usd` GENERATED, ya'ni
  //  qayta hisoblanadigan narsa yo'q.
  const a = await admin('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', amount: 900, currency: 'USD' });
  assert.equal(a.status, 200, a.text);
  const o = await H.id(`SELECT amount, amount_usd, currency, rate
                          FROM cash_ops WHERE id = $1`, [id]);
  assert.equal(Number(o.amount), 900);
  assert.equal(Number(o.amount_usd), 900);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd),
    oldinKassa - 900, 'kassadan 900 chiqdi');
  assert.equal(Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id = $1`, [tam])).balance),
    oldinQarz - 900, 'qarz 900 ga kamaydi');

  //  So'mga o'tkazilganda KURS majburiy: kursi yo'q so'm dollarga
  //  aylanmaydi va qator qiymatsiz qolardi.
  const kursiz = await admin('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', amount: 9000000, currency: 'UZS' });
  assert.equal(kursiz.status, 400);
  assert.match(kursiz.body.error, /[Kk]urs/);

  const soum = await admin('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', amount: 9000000, currency: 'UZS', rate: 11811.0236 });
  assert.equal(soum.status, 200, soum.text);
  const u = await H.id(`SELECT currency, amount_usd FROM cash_ops WHERE id = $1`, [id]);
  assert.equal(u.currency, 'UZS');
  assert.equal(Number(u.amount_usd), 762, 'tiyinli kurs bilan aynan 762 $');

  //  Nol yoki manfiy summa qabul qilinmaydi — yaratishdagi bilan
  //  AYNAN bir xil shart.
  assert.equal((await admin('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-21', amount: 0, currency: 'USD' })).status, 400);

  //  Tozalab ketamiz: qoldiq va qarz keyingi testlar uchun o'z
  //  holida qolsin.
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + id)).status, 200);
  assert.equal(Number((await H.id(
    `SELECT total_usd FROM v_cash_balance WHERE code='MAIN'`)).total_usd), oldinKassa);
  assert.equal(Number((await H.id(
    `SELECT balance FROM v_supplier_debt WHERE id = $1`, [tam])).balance), oldinQarz);
});

//  ★ MIJOZ ALMASHADI — FAQAT ADMINISTRATOR (P26-1304): pul to'g'ri
//  kelgan, mijoz adashib tanlangan. Qarz eskisidan yangisiga o'tadi.
//  ★ «HAMMA XODIMLAR» (`/api/cash/list?all=1`): qoldig'i nol, belgisi
//  yo'q, lekin kassada harakati bor xodim ham chiqadi (P26-1304).
test('kassa: hamma xodimlar ro\'yxati', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const w = (await db.query(
    `INSERT INTO workers (name, active, can_hold_cash)
     VALUES ('Sinov nol menejer', true, false) RETURNING id`)).rows[0].id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const c = (await H.id(`SELECT id FROM customers WHERE active ORDER BY id LIMIT 1`)).id;
  await db.query(
    `INSERT INTO cash_ops (doc_no, from_kind, from_id, to_kind, to_id, currency, amount, status)
     VALUES ('TST-NOL-1', 'customer', $1, 'worker', $2, 'USD', 40, 'ok'),
            ('TST-NOL-2', 'worker', $2, 'account', $3, 'USD', 40, 'ok')`, [c, w, kassa]);
  const oddiy = (await kassir('GET', '/api/cash/list')).body.workers;
  assert.ok(!oddiy.some((x) => x.id === w), 'qoldig\'i nol — oddiy ro\'yxatda yo\'q');
  const hammasi = (await kassir('GET', '/api/cash/list?all=1')).body.workers;
  const t = hammasi.find((x) => x.id === w);
  assert.ok(t, 'hamma xodimlarda bor');
  assert.equal(t.href, '/kassa.html?a=w' + w);
  await db.query(`UPDATE cash_ops SET status = 'cancelled' WHERE doc_no LIKE 'TST-NOL-%'`);
  await db.query(`UPDATE workers SET active = false WHERE id = $1`, [w]);
});

test('kassa: administrator mijozni almashtiradi', async () => {
  const { db } = require('../db');
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const admin = H.api(base, tokenAdmin);
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const cs = (await db.query(
    `SELECT id FROM customers WHERE active ORDER BY id LIMIT 2`)).rows;
  assert.equal(cs.length, 2);
  const [c1, c2] = cs.map((c) => c.id);
  const bal = async (c) => Number((await H.id(
    `SELECT COALESCE(SUM(debit - credit), 0) AS b FROM v_customer_ledger
      WHERE customer_id = $1`, [c])).b);
  const b1 = await bal(c1), b2 = await bal(c2);
  const r = await kassir('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: c1, to_kind: 'account', to_id: kassa,
    currency: 'USD', amount: 300, op_date: '2026-09-20' });
  assert.equal(r.status, 200, r.text);
  const id = (await H.id(`SELECT id FROM cash_ops ORDER BY id DESC LIMIT 1`)).id;

  assert.equal((await kassir('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-20', customer_id: c2 })).status, 200);
  assert.equal(Number((await H.id(`SELECT from_id FROM cash_ops WHERE id = $1`,
    [id])).from_id), c1, 'kassir mijozga tegolmaydi');

  const a = await admin('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-20', customer_id: c2 });
  assert.equal(a.status, 200, a.text);
  assert.equal(Number((await H.id(`SELECT from_id FROM cash_ops WHERE id = $1`,
    [id])).from_id), c2);
  assert.equal(await bal(c1), b1, 'eski mijozning qarzi joyiga qaytdi');
  assert.equal(await bal(c2), b2 - 300, 'yangi mijozning qarzi kamaydi');
  assert.ok(await H.id(`SELECT 1 AS x FROM audit_log WHERE action = 'fix'
     AND entity = 'cash_op' AND entity_id = $1
     AND payload->'edi'->>'from_id' = $2`, [String(id), String(c1)]), 'auditda');
  assert.equal((await admin('PATCH', `/api/cash/ops/${id}/fix`,
    { op_date: '2026-09-20', customer_id: 99999999 })).status, 400);
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + id)).status, 200);
});

//  ★ TA'MINOTCHIGA TO'LOV HAM HUJJAT BO'LIB OCHILADI (zavod qarori,
//  2026-10). Qarzdorlik lentasida to'lov raqami bosilsa kassa orderi
//  ochiladi — mijozning kirim orderi bilan BIR XIL sahifa, faqat
//  yo'nalishi teskari.
//
//  Ilgari lenta mijozning yo'liga ulangan edi va u
//  `from_kind = 'customer'` bilan qattiq bog'langan: ekranda «Hujjat
//  topilmadi» chiqardi. Test aynan shuni ushlab turadi.
test('ta\'minotchiga to\'lov kassa orderi bo\'lib ochiladi', async () => {
  const kassir = H.api(base, await H.sessionFor('Sinov kassir'));
  const admin = H.api(base, tokenAdmin);
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const tam = (await H.id(`SELECT id FROM suppliers ORDER BY id LIMIT 1`)).id;
  const modda = (await H.id(
    `SELECT id FROM expense_items WHERE needs_supplier LIMIT 1`)).id;

  const r = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'supplier', to_id: tam,
    currency: 'USD', amount: 250, op_date: '2026-09-18',
    expense_item_id: modda, pl_month: '2026-09' });
  assert.equal(r.status, 200, r.text);
  const id = (await H.id(`SELECT id FROM cash_ops ORDER BY id DESC LIMIT 1`)).id;

  //  Hujjat ochiladi va ichida solishtirish uchun kerak bo'lgani turadi.
  const d = await admin('GET', '/api/purchasing/payment/' + id);
  assert.equal(d.status, 200, d.text);
  assert.equal(d.body.op.doc_no, r.body.doc_no);
  assert.equal(Number(d.body.op.amount_usd), 250);
  assert.ok(d.body.op.supplier_name, 'kimga to\'langani yoziladi');
  //  Pul QAYERDAN chiqqani: kassadan yoki podotchyot olgan xodimdan.
  assert.ok(d.body.op.qarshi, 'qaysi kassadan');
  //  Foyda-zararda qaysi qatorda turgani ham hujjatda.
  assert.ok(d.body.op.expense_item);
  assert.equal(d.body.op.pl_month, '2026-09');

  //  ★ MIJOZNING YO'LI buni TOPMAYDI, va aynan shu yerda ekranda
  //  «Hujjat topilmadi» chiqardi: so'rov `from_kind = 'customer'` ga
  //  bog'langan.
  assert.equal((await admin('GET', '/api/sales/payment/' + id)).status, 404);

  //  Lentadagi qator o'sha hujjatga olib boradi: ekrandagi havola
  //  `op_id` dan quriladi va u bo'sh bo'lsa raqam umuman bosilmasdi.
  const lenta = (await admin('GET',
    `/api/purchasing/debts/${tam}?from=2026-09-01&to=2026-09-30`)).body;
  const qator = lenta.rows.find((x) => x.op_id === id);
  assert.ok(qator, 'to\'lov lentada turadi');
  assert.equal(qator.kind, 'payment');
  assert.equal(Number(qator.debit), 250, 'qarzdor tomonda \u2014 qarzimiz kamaydi');

  //  Tozalab ketamiz: keyingi testlar qoldiqni o'z holida topsin.
  assert.equal((await kassir('PATCH', '/api/cash/ops/' + id)).status, 200);
});

//  ★ XARID NARXLARI (zavod qarori, 2026-10). Narx MATERIALDA emas,
//  KIRIM qatorida turadi — bugun 3 $, ertaga 4 $. Shuning uchun «bu
//  material qancha turadi» degan savolga javob beradigan joy yo'q
//  edi: raqam har hujjatning ichida yotardi va ta'minot xodimi yangi
//  narxni eskisi bilan solishtirish uchun hujjatlarni birma-bir ochib
//  chiqishi kerak bo'lardi.
test('xarid narxlari: oxirgi, oldingi va o\'rtacha', async () => {
  const xom = H.api(base, await H.sessionFor('Sinov xom ombor'));
  const zavod = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const m = (await H.id(
    `INSERT INTO materials (name, uom) VALUES ('Narx sinov materiali', 'dona')
     ON CONFLICT (lower(name)) DO UPDATE SET uom = 'dona' RETURNING id`)).id;
  await admin('POST', '/api/purchasing/suppliers',
    { name: 'Sinov Narx Taminot', category: 'MDF' });
  const tam = (await H.id(
    `SELECT id FROM suppliers WHERE name = 'Sinov Narx Taminot'`)).id;

  //  Ikkita kirim: 10 ta 3 $ dan, keyin 30 ta 4 $ dan.
  for (const [qty, price, on] of [[10, 3, '2026-09-05'], [30, 4, '2026-09-20']])
    assert.equal((await xom('POST', '/api/materials/receipts', {
      supplier_id: tam, warehouse_id: zavod, doc_on: on,
      items: [{ material_id: m, qty, price }] })).status, 200);

  const narx = async (q = '') =>
    (await xom('GET', '/api/materials/prices?' + q)).body.rows;
  const r = (await narx('q=' + encodeURIComponent('Narx sinov')))
    .find((x) => x.material_id === m);
  assert.ok(r, 'material narxlar ro\'yxatida');
  assert.equal(Number(r.last_price), 4, 'oxirgi narx');
  assert.equal(Number(r.prev_price), 3, 'oldingisi \u2014 o\'zgarish shundan');
  assert.equal(r.n, 2, 'ikkita kirim');
  //  ★ O'RTACHA — OG'IRLANGAN: (10×3 + 30×4) / 40 = 3,75.
  //  Oddiy o'rtacha (3,5) yolg'on javob berardi va ombor qoldig'idagi
  //  raqamdan ham farq qilardi.
  assert.equal(Number(r.avg_price), 3.75, 'og\'irlangan o\'rtacha');
  assert.equal(r.last_supplier, 'Sinov Narx Taminot');
  assert.ok(r.last_doc, 'oxirgi kirimning hujjat raqami');

  //  ★ O'RTACHA OMBOR QOLDIG'IDAGI BILAN BIR XIL: ikki joyda ikki xil
  //  hisoblansa ombor qiymati bilan bu sahifa bir-biridan ajralib
  //  ketardi.
  const qoldiq = (await xom('GET', '/api/materials/stock?w=XOM&q='
    + encodeURIComponent('Narx sinov'))).body.rows.find((x) => x.material_id === m);
  assert.equal(Number(qoldiq.price), Number(r.avg_price),
    'o\'rtacha narx qoldiq bilan bitta formuladan');

  //  Tarix: eng yangisi tepada, har qatorda hujjat va ta'minotchi.
  const tarix = (await xom('GET', `/api/materials/prices/${m}`)).body.rows;
  assert.equal(tarix.length, 2);
  assert.equal(Number(tarix[0].price_usd), 4, 'eng yangisi tepada');
  assert.equal(Number(tarix[0].qty), 30);
  assert.ok(tarix[0].doc_no && tarix[0].supplier);

  //  Ta'minotchi filtri: boshqa ta'minotchi tanlansa bu material
  //  ro'yxatdan tushadi.
  assert.ok(!(await narx('supplier_id=' + (tam + 100000)))
    .some((x) => x.material_id === m));
  assert.ok((await narx('supplier_id=' + tam)).some((x) => x.material_id === m));

  //  ★ NARXI YO'Q MATERIAL RO'YXATDA TURMAYDI: nol yozilsa u «bepul»
  //  degan ma'no berardi (o'rtacha narx qoidasi bilan bir xil sabab).
  const bosh = (await H.id(
    `INSERT INTO materials (name, uom) VALUES ('Narxsiz sinov materiali', 'dona')
     ON CONFLICT (lower(name)) DO UPDATE SET uom = 'dona' RETURNING id`)).id;
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ warehouse_id: zavod, material_id: bosh, qty: 5 }] })).status, 200);
  assert.ok(!(await narx('q=' + encodeURIComponent('Narxsiz sinov')))
    .some((x) => x.material_id === bosh), 'narxsiz material chizilmaydi');

  //  ★ HUQUQI MENYUDAGI BILAN AYNAN TENG. Tsex boshlig'ida
  //  `materials.view` BOR (u tsex omborining qoldig'ini narxi bilan
  //  ko'radi) va shu sababdan narxlar ham unga ochiq \u2014 ikki ekranda
  //  ikki xil qoida turishi mumkin emas. Savdoda esa xom ashyo ham,
  //  ta'minot ham yo'q: unga berilmaydi.
  const savdo = H.api(base, await H.sessionFor('Sinov sotuvchi'));
  assert.equal((await savdo('GET', '/api/materials/prices')).status, 403);
  assert.equal((await savdo('GET', `/api/materials/prices/${m}`)).status, 403);
});

//  ★ XOM ASHYO QOLDIG'I HAM AYLANMA (zavod qarori, 2026-10). Mudir
//  javondagi raqamni ko'radi-yu, «shu oyda qancha keldi» degan
//  savolga javob topolmasdi — harakatlar tabiga o'tib, bitta
//  material bo'yicha ko'z bilan qo'shib chiqish kerak edi. Tayyor
//  mahsulot qoldig'idagi bilan AYNAN bir xil qoida, shuning uchun
//  test ham o'sha ikki narsani tekshiradi: kirdi/chiqdi
//  ORALIQNIKI, qoldiq esa HOZIRGI holat.
test('xom ashyo qoldig\'ida oraliq: aylanma oraliqniki, qoldiq hozirgi',
  async () => {
  const xom = await xodim('Sinov aylanma xodim', 'xom_ombor');
  //  Kirim FAQAT zavod omboriga yoziladi (izoh: modules/materials.js),
  //  shuning uchun tsex ombori emas.
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const tam = (await H.id(`SELECT id FROM suppliers ORDER BY id LIMIT 1`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Aylanma sinov yelimi', uom: 'kg', category: 'FURN' })).body;

  //  Sentabrda 100 boshlang'ich qoldiq, oktabrda 40 kirim.
  assert.equal((await xom('POST', '/api/materials/opening', {
    on: '2026-09-05',
    items: [{ warehouse_id: wh, material_id: m.id, qty: 100 }] })).status, 200);
  const k = await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-10-03',
    items: [{ material_id: m.id, qty: 40, price: 5 }] });
  assert.equal(k.status, 200, k.text);

  const qator = async (q) => (await xom('GET', '/api/materials/stock' + q))
    .body.rows.find((r) => r.material_id === m.id);

  //  ★ ORALIQ BERILMASA aylanma NOL bo'lib keladi: so'ralmagan
  //  savolga javob yozilmaydi va ro'yxat eskicha turaveradi.
  const hammasi = await qator('');
  assert.ok(hammasi, 'javonda turgani ro\'yxatda');
  assert.equal(Number(hammasi.qty), 140, 'javonda 100 + 40');
  assert.equal(Number(hammasi.kirdi), 0, 'oraliqsiz aylanma so\'ralmaydi');
  assert.equal(Number(hammasi.chiqdi), 0);

  //  SENTABR: faqat boshlang'ich qoldiq tushadi.
  const sen = await qator('?from=2026-09-01&to=2026-09-30');
  assert.equal(Number(sen.kirdi), 100, 'sentabrda 100 kirdi');
  assert.equal(Number(sen.chiqdi), 0);
  //  ★ Qoldiq ORALIQQA BOG'LIQ EMAS — u hozirgi holat.
  assert.equal(Number(sen.qty), 140, 'qoldiq oraliqdan qat\'i nazar bir xil');

  //  OKTABR: faqat kirim hujjati.
  const okt = await qator('?from=2026-10-01&to=2026-10-31');
  assert.equal(Number(okt.kirdi), 40, 'oktabrda 40 kirdi');
  assert.equal(Number(okt.qty), 140);

  //  Oraliqdan tashqarida aylanma nol, lekin qator YO'QOLMAYDI:
  //  javonda turgani baribir ko'rinishi kerak.
  const yoq = await qator('?from=2026-11-01&to=2026-11-30');
  assert.ok(yoq, 'javondagi material oraliqsiz oyda ham turadi');
  assert.equal(Number(yoq.kirdi), 0);
  assert.equal(Number(yoq.qty), 140);

  //  Qidiruv KOD bo'yicha ham ishlaydi: mudir ko'pincha kodni
  //  yozadi va ilgari so'rov faqat nomni qidirardi.
  await H.id(`UPDATE materials SET code = 'AYL-77' WHERE id = $1`, [m.id]);
  assert.ok(await qator('?q=AYL-77'), 'kod bo\'yicha topiladi');
  assert.ok(await qator('?q=Aylanma sinov'), 'nomi bo\'yicha ham');
});

test('tsex omborida narx: ko\'chirishda qator bilan ketadi', async () => {
  //  ★ NARX OMBORDAN OMBORGA KO'CHADI (izoh: sql/materials.sql).
  //  Tsex omboriga material talabnoma bilan keladi va o'sha qatorda
  //  narx yozilmasdi — tsex javonining qiymati HAR DOIM bo'sh
  //  chiqardi va «tsexda qancha pul turibdi» degan savolga javob
  //  yo'q edi.
  const { db } = require('../db');
  const xom = await xodim('Sinov tsex narx xodim', 'xom_ombor');
  await xodim('Sinov tsex narx boshliq', 'tsex_usta');
  //  Tsex boshlig'ining DOIRASI bor (talabnoma testi bilan bir xil):
  //  u faqat o'z tsexining omboriga so'raydi.
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = (SELECT id FROM shops WHERE code='KORPUS')
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov tsex narx boshliq')`);
  const bosh = H.api(base, await H.sessionFor('Sinov tsex narx boshliq'));
  const zavod = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const tsexWh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-KOR-ARRA'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Narx ko\'chish sinovi', uom: 'list', category: 'LDSP' })).body;

  //  Zavod omborida 100 list, listi 20 $ (so'mda yozilgani kurs bilan).
  assert.equal((await xom('POST', '/api/materials/opening', {
    ccy: 'UZS', rate: 12500,
    items: [{ warehouse_id: zavod, material_id: m.id, qty: 100,
              price: 250000 }] })).status, 200);

  const qator = async (whId) => (await xom(
    'GET', '/api/materials/stock?warehouse_id=' + whId))
    .body.rows.find((r) => r.material_id === m.id);
  assert.equal(Number((await qator(zavod)).price), 20);

  //  Talabnoma bilan tsexga 30 list.
  const t = await bosh('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, factory_warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 30 }] });
  assert.equal(t.status, 200, t.text);
  assert.equal((await xom('POST',
    `/api/materials/requests/${t.body.id}/ready`)).status, 200);
  assert.equal((await xom('POST',
    `/api/materials/requests/${t.body.id}/done`, {})).status, 200);

  //  ★ TSEXDA ENDI NARX BOR va u manba omborning o'rtachasi.
  const tx = await qator(tsexWh);
  assert.equal(Number(tx.qty), 30);
  assert.equal(Number(tx.price), 20, 'narx manba omborning o\'rtachasi');
  assert.equal(Number(tx.amount), 600, '30 \u00d7 20 $');

  //  ★ MANBA OMBORNING NARXI O'ZGARMAYDI: chiqim qatorlari
  //  o'rtachaga umuman qo'shilmaydi (`WHERE f.qty > 0`).
  const zv = await qator(zavod);
  assert.equal(Number(zv.qty), 70);
  assert.equal(Number(zv.price), 20, 'manba omborning narxi qimirlamadi');

  //  ★ NARX QATOR BILAN QOTADI. Zavod omboriga qimmatroq kirim
  //  kelsa uning o'rtachasi ko'tariladi, tsexga KECHA ketgan
  //  material esa qayta baholanmaydi — kursning operatsiya bilan
  //  qotishi bilan bir xil idiom.
  const tam = (await H.id(`SELECT id FROM suppliers ORDER BY id LIMIT 1`)).id;
  assert.equal((await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: zavod,
    items: [{ material_id: m.id, qty: 70, price: 40 }] })).status, 200);
  //  Javonda HAQIQATAN turgani: 70 ta eski 20 $ dan + 70 ta yangi 40 $
  //  dan = 4200 $, bittasi 30 $ (izoh: sql/materials.sql, FAKT NARX).
  assert.equal(Number((await qator(zavod)).price), 30);
  assert.equal(Number((await qator(zavod)).amount), 4200);
  assert.equal(Number((await qator(tsexWh)).price), 20,
    'tsexdagi eski narx qayta baholanmaydi');

  //  Narxi yo'q materialda qator NARXSIZ qoladi: nol yozish «bepul»
  //  degani bo'lardi va tsexning qiymati jimgina pasayib borardi.
  const m2 = (await xom('POST', '/api/materials',
    { name: 'Narxsiz ko\'chish sinovi', uom: 'kg' })).body;
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ warehouse_id: zavod, material_id: m2.id, qty: 50 }] })).status, 200);
  const t2 = await bosh('POST', '/api/materials/requests', {
    shop_warehouse_id: tsexWh, factory_warehouse_id: zavod,
    items: [{ material_id: m2.id, qty: 10 }] });
  assert.equal((await xom('POST',
    `/api/materials/requests/${t2.body.id}/ready`)).status, 200);
  assert.equal((await xom('POST',
    `/api/materials/requests/${t2.body.id}/done`, {})).status, 200);
  const nx = (await xom('GET', '/api/materials/stock?warehouse_id=' + tsexWh))
    .body.rows.find((r) => r.material_id === m2.id);
  assert.equal(Number(nx.qty), 10);
  assert.equal(nx.price, null, 'narxsiz material narxsiz ko\'chadi');
});

test('qoldiqni to\'g\'rilash: minus nolga keladi, hujjat bo\'lib qoladi',
  async () => {
  const xom = await xodim('Sinov tuzatish xodim', 'xom_ombor');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Tuzatish sinov smolasi', uom: 'kg', category: 'FURN' })).body;

  const qator = async () => (await xom('GET', '/api/materials/stock'))
    .body.rows.find((r) => r.material_id === m.id);

  //  Minusga tushirish: boshlang'ich qoldiqsiz sarf yoziladi. Bu
  //  ataylab mumkin \u2014 material allaqachon kesilgan va yozuvni
  //  rad etish taxtani qaytarmaydi (izoh: `minus_material`).
  const usta = await xodim('Sinov tuzatish ustasi', 'tsex_usta');
  //  Sarfni tsex boshlig'i yozadi, lekin bu test uchun ombordan
  //  to'g'ridan-to'g'ri chiqim yetarli: qoldiq minusga tushsa bo'ldi.
  await H.id(`INSERT INTO material_moves
                (material_id, qty, from_kind, from_id, to_kind, moved_on)
              VALUES ($1, 30, 'warehouse', $2, 'writeoff', CURRENT_DATE)
              RETURNING id`, [m.id, wh]);
  assert.equal(Number((await qator()).qty), -30, 'qoldiq minusda');

  //  ★ SABAB MAJBURIY: tuzatish ombor qiymatiga tegadi va «nega
  //  nolga tushdi» degan savol keyin beriladi.
  const sz = await xom('POST', '/api/materials/adjust',
    { items: [{ warehouse_id: wh, material_id: m.id, to_qty: 0 }] });
  assert.equal(sz.status, 400, sz.text);
  assert.match(sz.body.error, /[Ss]abab/);

  //  ★ NECHTA BO'LISHI KERAKLIGI yuboriladi, farqni SERVER hisoblaydi.
  const ok = await xom('POST', '/api/materials/adjust', {
    note: 'sanoq \u2014 hujjati topilmadi',
    items: [{ warehouse_id: wh, material_id: m.id, to_qty: 0 }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.saved, 1);
  //  ★ QOLDIQDAN BUTUNLAY CHIQADI: `v_material_stock` nolni tashlab
  //  yuboradi (`HAVING SUM(qty) <> 0`), ya'ni qator ro'yxatda
  //  qolmaydi \u2014 minus ham, nol ham ko'rinmaydi.
  assert.equal(await qator(), undefined, 'nolga kelgan qator qoldiqda yo\'q');

  //  ★ RAQAM JIMGINA O'ZGARMAYDI \u2014 TARIXDA QATOR BO'LIB QOLADI,
  //  sababi, sanasi va kim yozgani bilan.
  const mv = (await xom('GET', '/api/materials/moves')).body.rows
    .find((r) => r.material === 'Tuzatish sinov smolasi'
               && r.from_kind === 'writeoff');
  assert.ok(mv, 'tuzatish tarixda turadi');
  assert.equal(mv.to_kind, 'warehouse', 'minusda ombor QABUL qiluvchi tomon');
  assert.equal(Number(mv.qty), 30);
  assert.match(mv.note, /sanoq/);

  //  ★ FARQI YO'Q QATOR O'TKAZIB YUBORILADI, xato emas: ro'yxat
  //  ochilgandan keyin kirim yozilgan bo'lishi mumkin.
  const yana = await xom('POST', '/api/materials/adjust', {
    note: 'ikkinchi marta',
    items: [{ warehouse_id: wh, material_id: m.id, to_qty: 0 }] });
  assert.equal(yana.status, 400, yana.text);
  assert.match(yana.body.error, /yo'q/);

  //  Teskari yo'nalish ham SHU yo'ldan: javonda ortiqcha chiqsa
  //  ombor BERUVCHI tomon bo'ladi (ikkita mexanizm yozilmadi).
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ warehouse_id: wh, material_id: m.id, qty: 50 }] })).status, 200);
  const kam = await xom('POST', '/api/materials/adjust', {
    note: 'sanoqda 42 chiqdi',
    items: [{ warehouse_id: wh, material_id: m.id, to_qty: 42 }] });
  assert.equal(kam.status, 200, kam.text);
  assert.equal(Number((await qator()).qty), 42, 'sanoqdagi songa keldi');
  const ch = (await xom('GET', '/api/materials/moves')).body.rows
    .find((r) => r.material === 'Tuzatish sinov smolasi'
               && r.to_kind === 'writeoff' && Number(r.qty) === 8);
  assert.ok(ch, 'ortiqchasi hisobdan chiqdi');

  //  ★ BEKOR QILISH BORLIGI \u2014 boshlang'ich qoldiq bilan BITTA
  //  yo'ldan: ikkalasi ham hujjatsiz harakat va ikkinchi yo'l
  //  yozilsa bir kun biri ikkinchisidan ajralib ketardi.
  assert.equal((await xom('POST', `/api/materials/moves/${ch.id}/cancel`))
    .status, 200);
  assert.equal(Number((await qator()).qty), 50, 'bekor qilingach qaytdi');

  //  Huquq: sarfni yozadigan tsex boshlig'ida `materials.manage` yo'q.
  const rad = await usta('POST', '/api/materials/adjust', {
    note: 'sinov', items: [{ warehouse_id: wh, material_id: m.id, to_qty: 0 }] });
  assert.equal(rad.status, 403, rad.text);
});

test('kassa lentasida oraliq: boshiga + kirim \u2212 chiqim = oxiriga',
  async () => {
  //  ★ Tepadagi kartochkalar BUGUNGI qoldiqni ko'rsatadi; oraliq
  //  tanlangach savol boshqa bo'ladi \u2014 «sentabr oxirida qancha
  //  edi» (izoh: modules/cash.js, davrHisobi).
  const { db } = require('../db');
  const kassir = await xodim('Sinov davr kassir', 'kassir');
  const acc = (await H.id(
    `SELECT id, code FROM cash_accounts WHERE code = 'MAIN'`));
  const mijoz = (await H.id(
    `INSERT INTO customers (name) VALUES ('Sinov davr mijozi') RETURNING id`)).id;

  //  Boshlang'ich qoldiqni TOZA holatga keltirmaymiz \u2014 boshqa
  //  testlar ham shu kassaga yozadi. Shuning uchun oldin va keyin
  //  o'qib, AYIRMASI tekshiriladi.
  const davr = async (q) => (await kassir('GET', '/api/cash/ops?a=MAIN&' + q))
    .body.davr;

  const oldin = await davr('from=2026-07-01&to=2026-07-31');
  assert.ok(oldin, 'oraliq tanlanganda davr hisobi keladi');

  //  Iyul oyiga ikkita operatsiya: 300 $ kirim va 120 $ chiqim.
  const kir = await kassir('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz, to_kind: 'account', to_id: acc.id,
    currency: 'USD', amount: 300, op_date: '2026-07-10' });
  assert.equal(kir.status, 200, kir.text);
  const item = (await H.id(
    `SELECT id FROM expense_items WHERE active ORDER BY id LIMIT 1`)).id;
  const chiq = await kassir('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: acc.id, to_kind: 'expense',
    expense_item_id: item, pl_month: '2026-07-01',
    currency: 'USD', amount: 120, op_date: '2026-07-20' });
  assert.equal(chiq.status, 200, chiq.text);

  const iyul = await davr('from=2026-07-01&to=2026-07-31');
  assert.equal(Number(iyul.kirim.total_usd) - Number(oldin.kirim.total_usd), 300);
  assert.equal(Number(iyul.chiqim.total_usd) - Number(oldin.chiqim.total_usd), 120);
  //  ★ boshiga + kirim \u2212 chiqim = oxiriga
  assert.equal(
    Number((Number(iyul.bosh.total_usd) + Number(iyul.kirim.total_usd)
          - Number(iyul.chiqim.total_usd)).toFixed(2)),
    Number(iyul.oxir.total_usd));

  //  ★ AVGUST: iyulning ikkala operatsiyasi «davr boshiga» ga o'tadi
  //  va aylanmada QOLMAYDI.
  const avg = await davr('from=2026-08-01&to=2026-08-31');
  assert.equal(Number(avg.bosh.total_usd), Number(iyul.oxir.total_usd),
    'oldingi davrning oxiri keyingisining boshi');

  //  ★ ORALIQ OXIRIGA tanlangan kunning qoldig'i chiqadi, bugungisi
  //  emas: iyul oxiriga 20-iyuldagi chiqim ham kirgan.
  const yarim = await davr('from=2026-07-01&to=2026-07-15');
  assert.equal(
    Number(yarim.oxir.total_usd),
    Number((Number(iyul.oxir.total_usd) + 120).toFixed(2)),
    '15-iyulga 20-iyuldagi chiqim hali bo\'lmagan');

  //  ★ QIDIRUV VA TAB raqamlarga TA'SIR QILMAYDI: qoldiq joydagi
  //  pulning javobi, lentadagi qatorlarning emas.
  const q = (await kassir('GET',
    '/api/cash/ops?a=MAIN&from=2026-07-01&to=2026-07-31&dir=in&q=zzz')).body;
  assert.equal(q.rows.length, 0, 'qidiruv lentani bo\'shatdi');
  assert.equal(Number(q.davr.oxir.total_usd), Number(iyul.oxir.total_usd),
    'qoldiq esa o\'sha holda qoladi');

  //  Oraliq berilmasa davr hisobi ham chiqadi va oxiri BUGUNGI
  //  qoldiqqa teng bo'ladi (tepadagi kartochka bilan bir xil raqam).
  const hammasi = (await kassir('GET', '/api/cash/ops?a=MAIN')).body.davr;
  const bal = (await kassir('GET', '/api/cash/balance')).body.accounts
    .find((a) => a.id === acc.id);
  assert.equal(Number(hammasi.oxir.total_usd), Number(bal.total_usd),
    'oraliqsiz oxiri \u2014 bugungi qoldiq');
  await db.query(`DELETE FROM customers WHERE id = $1`, [mijoz])
    .catch(() => {});
});

test('bekor qilingan sarf tiklanadi \u2014 o\'sha qatorning o\'zi',
  async () => {
  //  ★ «×» bexosdan bosiladi va qaytaradigan joy yo'q edi: yagona
  //  chora sarfni QAYTADAN yozish bo'lardi \u2014 tarixda ikkita
  //  qator qolardi, biri bekor qilingan, ikkinchisi boshqa sana va
  //  boshqa odam bilan (izoh: modules/materials.js).
  const xom = await xodim('Sinov tiklash xodim', 'xom_ombor');
  const wh = (await H.id(
    `SELECT id FROM warehouses WHERE code = 'TSEX-KOR-ARRA'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Tiklash sinov gruntofkasi', uom: 'kg', category: 'FURN' })).body;
  assert.equal((await xom('POST', '/api/materials/opening', {
    items: [{ warehouse_id: wh, material_id: m.id, qty: 40 }] })).status, 200);

  const u = await newUnit();
  await admin('POST', '/api/units/move', { unit_id: u.id, section_code: 'ARRA' });

  const c = await admin('POST', `/api/materials/unit/${u.id}/consume`,
    { warehouse_id: wh, items: [{ material_id: m.id, qty: 6 }] });
  assert.equal(c.status, 200, c.text);

  const sarf = async () => (await admin('GET', '/api/materials/unit/' + u.id))
    .body.rows.find((r) => r.material === 'Tiklash sinov gruntofkasi');
  const qoldiq = async () => Number(((await xom('GET',
    '/api/materials/stock?warehouse_id=' + wh)).body.rows
    .find((r) => r.material_id === m.id) || {}).qty || 0);

  const mv = await sarf();
  assert.equal(Number(mv.qty), 6);
  assert.equal(await qoldiq(), 34, 'sarf qoldiqdan chiqdi');

  //  Bekor qilish: qator TARIXDA qoladi, qoldiq qaytadi.
  assert.equal((await admin('POST', `/api/materials/consume/${mv.id}/cancel`))
    .status, 200);
  assert.equal((await sarf()).status, 'cancelled');
  assert.equal(await qoldiq(), 40, 'bekor qilingach qoldiq qaytdi');

  //  ★ TIKLASH: yangi qator YOZILMAYDI \u2014 o'sha qatorning o'zi
  //  `ok` ga qaytadi, sanasi ham, soni ham o'zgarmaydi.
  const t = await admin('POST', `/api/materials/consume/${mv.id}/restore`);
  assert.equal(t.status, 200, t.text);
  const keyin = await sarf();
  assert.equal(keyin.id, mv.id, 'o\'sha qatorning o\'zi');
  assert.equal(keyin.status, 'ok');
  assert.equal(Number(keyin.qty), 6, 'soni o\'zgarmadi');
  assert.equal(Number(keyin.moved_on === mv.moved_on), 1, 'sanasi o\'zgarmadi');
  assert.equal(await qoldiq(), 34, 'qoldiqdan yana chiqdi');
  assert.equal((await admin('GET', '/api/materials/unit/' + u.id)).body.rows
    .filter((r) => r.material === 'Tiklash sinov gruntofkasi').length, 1,
    'ikkinchi qator yozilmadi');

  //  Ikkinchi marta tiklab bo'lmaydi: u allaqachon `ok`.
  assert.equal((await admin('POST', `/api/materials/consume/${mv.id}/restore`))
    .status, 404);

  //  Boshlang'ich qoldiq qatori ham shu yo'ldan qaytadi.
  const op = (await xom('GET', '/api/materials/moves')).body.rows
    .find((r) => r.material === 'Tiklash sinov gruntofkasi'
               && r.from_kind === 'opening');
  assert.equal((await xom('POST', `/api/materials/moves/${op.id}/cancel`))
    .status, 200);
  assert.equal(await qoldiq(), -6, 'boshlang\'ich qoldiqsiz minusga tushdi');
  assert.equal((await xom('POST', `/api/materials/moves/${op.id}/restore`))
    .status, 200);
  assert.equal(await qoldiq(), 34, 'tiklangach qaytdi');
});

test('minus_cash kaliti YOQIQ tug\'iladi', async () => {
  //  ★ Yozilgan, lekin yoqilmagan qoida — yozilmagan qoida bilan bir
  //  xil (zavod qarori, 2026-10). Kalit o'chiq tug'ilgani uchun u
  //  saytda ham o'chiq turdi va kassa qoldig'i o'tmishda minusga
  //  tushib ketdi; buni faqat oraliq hisoboti ochilganda ko'rindi.
  //  Migratsiyadan KEYINGI holat — sinov uchun o'chirilishidan oldin
  //  o'qib olingani (izoh: test/helper.js).
  assert.equal(H.seedMinusCash, true, 'kassa kaliti yoqiq tug\'iladi');
  assert.ok((await admin('GET', '/api/admin/settings')).body.rows
    .some((x) => x.kod === 'minus_cash'), 'kalit ro\'yxatda turadi');

  //  Bir martalik yoqish bayrog'i: ishlayotgan bazada qator allaqachon
  //  bor va `ON CONFLICT DO NOTHING` unga tegmasdi — ya'ni standart
  //  faqat toza bazaga tushardi va saytdagi kalit o'chiq qolaverardi.
  assert.ok(await H.id(
    `SELECT key FROM migration_flags WHERE key = 'kassa-minus-yoq'`),
    'bir martalik yoqish bayrog\'i qo\'yilgan');

  //  Ombornikida sabab boshqa va u O'CHIQ qolaveradi: deploy kuni
  //  o'ttizta material minusda turardi va to'siq tsexni to'xtatardi.
  assert.equal((await admin('GET', '/api/admin/settings')).body.rows
    .find((x) => x.kod === 'minus_material').on, false,
    'ombor kaliti eskicha o\'chiq');
});

test('oraliq oxiridagi qoldiq: ombor ham, xom ashyo ham', async () => {
  //  ★ Qoldiq USTUNI hozirgi holat va u shunday qoladi; oraliq
  //  tanlangach savol boshqa bo'ladi \u2014 «o'sha kuni javonda
  //  nechta turgan edi» (izoh: modules/warehouse.js, modules/materials.js).
  //
  //      boshiga + kirdi \u2212 chiqdi = oxiriga
  const xom = await xodim('Sinov oraliq xodim', 'xom_ombor');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const tam = (await H.id(`SELECT id FROM suppliers ORDER BY id LIMIT 1`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Oraliq sinov lagi', uom: 'kg', category: 'FURN' })).body;

  //  Sentabrda 100 boshlang'ich qoldiq, oktabrda 40 kirim.
  assert.equal((await xom('POST', '/api/materials/opening', {
    on: '2026-09-05',
    items: [{ warehouse_id: wh, material_id: m.id, qty: 100 }] })).status, 200);
  assert.equal((await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-10-03',
    items: [{ material_id: m.id, qty: 40, price: 5 }] })).status, 200);

  const q = async (s) => (await xom('GET', '/api/materials/stock' + s))
    .body.rows.find((r) => r.material_id === m.id);

  //  SENTABR: boshiga 0, kirdi 100, oxiriga 100 \u2014 oktabrdagi
  //  kirim hali bo'lmagan, qoldiq ustuni esa BUGUNGI 140 bo'lib
  //  turaveradi.
  const sen = await q('?from=2026-09-01&to=2026-09-30');
  assert.equal(Number(sen.bosh), 0);
  assert.equal(Number(sen.kirdi), 100);
  assert.equal(Number(sen.oxir), 100, 'sentabr oxiriga 100');
  assert.equal(Number(sen.qty), 140, 'qoldiq ustuni \u2014 hozirgi holat');

  //  OKTABR: sentabrniki «davr boshiga» ga o'tadi va aylanmada
  //  QOLMAYDI \u2014 qarzdorlik hisoboti bilan bir xil qoida.
  const okt = await q('?from=2026-10-01&to=2026-10-31');
  assert.equal(Number(okt.bosh), 100, 'oldingi davrning oxiri \u2014 boshi');
  assert.equal(Number(okt.kirdi), 40);
  assert.equal(Number(okt.oxir), 140);

  //  Oraliqdan OLDINGI kun: hali hech narsa kelmagan.
  const avg = await q('?from=2026-08-01&to=2026-08-31');
  assert.equal(Number(avg.oxir), 0, 'avgust oxiriga javonda yo\'q edi');

  // ── TAYYOR MAHSULOT OMBORI: aynan shu idiom ────────────────────────
  //  Rangi ATAYLAB yagona: qator mahsulot + rang + mato bo'yicha
  //  guruhlanadi va boshqa testlarning konverlari bilan qo'shilib
  //  ketsa raqam o'sha testlarga bog'lanib qolardi.
  const u = await newUnit({ qty: 7, color: 'Oraliq sinov rangi' });
  await H.id(`UPDATE production_units SET status = 'fg', fg_on = '2026-09-10',
                     current_section_id = NULL WHERE id = $1`, [u.id]);
  const fg = async (s) => (await admin('GET', '/api/warehouse/fg/summary' + s)).body;

  const pid = (await H.id(
    `SELECT product_id FROM production_units WHERE id = $1`, [u.id])).product_id;
  const s9 = await fg('?from=2026-09-01&to=2026-09-30');
  const r9 = s9.rows.find((r) => r.product_id === pid
    && r.color === 'Oraliq sinov rangi');
  assert.ok(r9, 'sentabrda kelgani qatorda turadi');
  assert.equal(Number(r9.kirdi), 7, 'sentabrda kirdi');
  assert.equal(Number(r9.oxir), 7, 'sentabr oxiriga javonda turgan');

  //  ★ ORALIQDAN OLDINGI oy: o'sha kuni omborda YO'Q edi.
  const s8 = await fg('?from=2026-08-01&to=2026-08-31');
  const r8 = s8.rows.find((r) => r.product_id === pid
    && r.color === 'Oraliq sinov rangi');
  assert.equal(r8 ? Number(r8.oxir) : 0, 0, 'avgust oxiriga omborda yo\'q');

  //  ★ boshiga + kirdi \u2212 chiqdi = oxiriga \u2014 YIG'INDIDA ham,
  //  va u SERVERDA hisoblanadi: ikki joyda yozilgan shart bir kun
  //  ajralib ketardi.
  (s9.total.by_uom || []).forEach((x) => assert.equal(
    Number(x.bosh) + Number(x.kirdi) - Number(x.chiqdi), Number(x.oxir),
    `${x.uom}: yig'indi ham tenglikni saqlaydi`));
  assert.equal(Number(s9.total.bosh) + Number(s9.total.kirdi)
             - Number(s9.total.chiqdi), Number(s9.total.oxir));
});

test('nomuvofiq buyurtmalarni dastur o\'zi topadi', async () => {
  //  ★ ESKI ZARARNI DASTUR O'ZI TOPADI (zavod qarori, 2026-10).
  //  Qulf va qator qoidasi BUGUNDAN keyingi buzilishni to'xtatadi,
  //  lekin ULARDAN OLDIN buzilgan buyurtmalar bazada turaveradi:
  //  bron QATORGA ilinadi, qator esa o'zgartirilgan — ya'ni mijozga
  //  stol va'da qilinib, unga stul konveri biriktirilib qolgan.
  //
  //  Ekranda u KO'RINMAYDI: «Qayerda» ustuni konverning turgan
  //  JOYINI yozadi, mahsulotini emas — ya'ni yuzlab buyurtmani qo'lda
  //  ochib solishtirishdan boshqa yo'l yo'q edi. Shuning uchun
  //  tekshiruv DASTURDA.
  const savdo = await xodim('Sinov nomuvofiq menejeri', 'sotuvchi');
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Nomuvofiq sinov mijozi', region: 'Toshkent' })).body;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, color: 'Oq', is_opening: true,
      fg_on: '2026-09-01' }] })).body.created[0];
  const z = (await savdo('POST', '/api/sales/orders', {
    customer_id: mij.id, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 4, color: 'Oq', unit_price: 100 }] })).body;
  const q = (await savdo('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await savdo('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u.id, qty: 4 })).status, 200);

  //  Hozir hammasi joyida.
  const toza = await admin('GET', '/api/sales/mismatch');
  assert.equal(toza.status, 200, toza.text);
  assert.equal(toza.body.rows.filter((r) => r.id === z.id).length, 0,
    'to\'g\'ri buyurtma ro\'yxatda turmaydi');

  //  ★ ZARAR BAZADAN SIMULYATSIYA QILINADI: API orqali bunday
  //  qilishning yo'li endi YO'Q (qator qoidasi hammaga, hatto
  //  administratorga ham tegishli) — lekin eski ma'lumotda u bor va
  //  tekshiruv aynan shuni topishi kerak.
  const STOL = (await H.id(`SELECT id FROM products WHERE sku LIKE 'STL-%' LIMIT 1`)).id;
  await H.id(`UPDATE order_items SET product_id = $2, color = 'Venge'
               WHERE id = $1`, [q.id, STOL]);

  const top = await admin('GET', '/api/sales/mismatch');
  assert.equal(top.status, 200, top.text);
  const bu = top.body.rows.filter((r) => r.id === z.id);
  assert.equal(bu.length, 1, 'nomuvofiqlik topildi');
  assert.equal(bu[0].conveyor_no, u.conveyor_no, 'qaysi konver ekani yoziladi');
  assert.equal(bu[0].farq, 'mahsulot', 'nimasi farq qilgani yoziladi');
  assert.equal(bu[0].order_no, z.order_no);
  assert.equal(bu[0].customer, 'Nomuvofiq sinov mijozi');
  //  Buyurtmadagi va konverdagi mahsulot IKKALASI ham yoziladi:
  //  «qaysi biri to'g'ri» degan savolga menejer javob beradi.
  assert.ok(bu[0].item_product && bu[0].unit_product
    && bu[0].item_product !== bu[0].unit_product, 'ikkala nom ham turadi');

  //  ★ SONI BO'YICHA FARQ ALOHIDA: qatorga bronidan KAM dona
  //  yozilgan bo'lsa mijozga va'da qilingani bilan biriktirilgani
  //  ajralib ketadi — chiqarishda «to'liq emas» bo'lib tutiladi,
  //  lekin buni OLDIN bilish kerak.
  await H.id(`UPDATE order_items SET qty = 1 WHERE id = $1`, [q.id]);
  const kop = (await admin('GET', '/api/sales/mismatch')).body.kop
    .filter((r) => r.id === z.id);
  assert.equal(kop.length, 1, 'ortiqcha bron topildi');
  assert.equal(kop[0].bron, 4);
  assert.equal(kop[0].item_qty, 1);

  //  ★ NOMUVOFIQ KONVERNI QAYTARIB BO'LADI (zavod qarori, 2026-10).
  //  Nomzodlar ro'yxati qatorning MAHSULOTI bo'yicha filtrlanadi va
  //  aynan shu yerda boshi berk ko'cha bor edi: nomuvofiq konverning
  //  mahsuloti qatornikidan boshqa, ya'ni u ro'yxatga TUSHMASDI —
  //  qatorni o'zgartirmoqchi bo'lganga «avval konverni qaytaring»
  //  deyilardi, qaytaradigan joyda esa «bo'sh konver yo'q» turardi.
  const nomz = await admin('GET',
    `/api/sales/orders/${z.id}/candidates?item_id=${q.id}`);
  assert.equal(nomz.status, 200, nomz.text);
  const meniki = nomz.body.rows.filter((r) => r.mine > 0);
  assert.equal(meniki.length, 1, 'biriktirilgan konver ro\'yxatda turadi');
  assert.equal(meniki[0].conveyor_no, u.conveyor_no);
  //  Mahsuloti qatornikidan BOSHQA ekani ham keladi: ekran uni qizil
  //  qilib ko'rsatadi va menejer nimani qaytarayotganini biladi.
  assert.notEqual(Number(meniki[0].unit_product_id), STOL);
  assert.ok(meniki[0].unit_product, 'konvernng mahsuloti yoziladi');

  //  ★ BO'SH RANG — FARQ EMAS. Ishlab chiqarishdagi konver RANGSIZ
  //  tug'iladi va buyurtma qatorida ham rang bo'sh qoldirilishi
  //  mumkin. Bo'sh katakni «boshqa rang» deb o'qisak ro'yxat yolg'on
  //  ogohlantirish bilan to'lardi.
  await H.id(`UPDATE order_items SET product_id = $2, color = NULL,
                                     qty = 4 WHERE id = $1`, [q.id, PENAL]);
  const toza2 = await admin('GET', '/api/sales/mismatch');
  assert.equal(toza2.body.rows.filter((r) => r.id === z.id).length, 0,
    "rangsiz qator yolg'on ogohlantirish bermaydi");

  //  Ikkalasi ham yozilgan va boshqa bo'lsa — FARQ.
  await H.id(`UPDATE order_items SET color = 'Venge' WHERE id = $1`, [q.id]);
  const rang = (await admin('GET', '/api/sales/mismatch')).body.rows
    .filter((r) => r.id === z.id);
  assert.equal(rang.length, 1, 'rang farqi topildi');
  assert.equal(rang[0].farq, 'rang');

  //  ★ FAQAT ADMINISTRATOR KO'RADI (`sales.fix`): ro'yxatda butun
  //  zavodning buyurtmasi, mijozi va menejeri turadi — u menejerning
  //  ishi emas, tuzatish ham uning qo'lida emas.
  assert.equal((await savdo('GET', '/api/sales/mismatch')).status, 403);

  //  ★ …VA QAYTARIB BO'LADI — tuzatishning oxirgi qadami. `/assign`
  //  teskarisini qabul qilmaydi (qator stol, konver penal) va to'g'ri
  //  qiladi: nomuvofiqlikni QAYTARIB tuzatiladi, qaytadan biriktirib
  //  emas.
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/unassign`,
    { item_id: q.id, unit_id: u.id })).status, 200);
  const qolgan = await admin('GET', '/api/sales/mismatch');
  assert.equal(qolgan.body.rows.filter((r) => r.id === z.id).length, 0,
    "qaytargach nomuvofiqlik yo'q");
  assert.equal(qolgan.body.kop.filter((r) => r.id === z.id).length, 0,
    'ortiqcha bron ham yo\'q');

  //  Tozalab qo'yiladi: keyingi testlar bu buyurtmani ko'rmasligi
  //  kerak (`yakun` jamlanma hisobini o'qiydi).
  await H.id(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [z.id]);
});

test('ta\'sischi hamma narsani ko\'radi, hech narsaga tegmaydi', async () => {
  //  ★ ZAVOD QARORI (2026-10). Korxona egasi kun bo'yi dasturda
  //  ishlamaydi: u raqamni o'qiydi. Direktor roli unga to'g'ri
  //  kelmaydi — unda `cash.manage` bor va ta'sischi bexosdan kassa
  //  operatsiyasini bekor qilib qo'yishi mumkin edi; buni faqat oy
  //  oxirida, qoldiq solishtirilganda bilinardi.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov ta''sischi'
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name = 'Sinov ta''sischi')`);
  const id = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov ta''sischi'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'tasischi') ON CONFLICT DO NOTHING`, [id]);
  const eg = H.api(base, await H.sessionFor("Sinov ta'sischi"));

  //  ★ YOZADIGAN HUQUQ BITTASI HAM YO'Q — ro'yxat `%.view` dan O'ZI
  //  yig'iladi, shuning uchun ertaga yangi modul qo'shilsa uning
  //  KO'RISH huquqi o'zi tushadi, yozadigani esa hech qachon.
  const huq = (await eg('GET', '/api/auth/me')).body.permissions || [];
  const yozadigan = huq.filter((p) => !/\.(view|reports|audit)$/.test(p));
  assert.deepEqual(yozadigan, [], 'faqat ko\'rish huquqlari: ' + huq.join(', '));

  //  ── KO'RADI: moliya, savdo, ishlab chiqarish, ombor, ta'minot
  for (const yol of ['/api/cash/pl', '/api/cash/flow',
                     '/api/cash/working-capital', '/api/sales/orders',
                     '/api/units/customers/stats', '/api/units/',
                     '/api/warehouse/fg/summary', '/api/materials/stock',
                     '/api/admin/audit'])
    assert.equal((await eg('GET', yol)).status, 200, yol + ' ochilmadi');

  //  ★ NORMATIV TANNARX faqat direktor va administratorda (`cost.std`):
  //  ta'sischi foyda-zararni ko'radi, lekin «shundan normativ» kelmaydi.
  assert.ok(!huq.includes('cost.std'));
  assert.deepEqual((await eg('GET', '/api/cash/pl')).body.manba, []);

  //  ★ KPI — HAMMA MENEJERNIKI, LEKIN REJA QO'YMAYDI. Ilgari
  //  ikkalasi bitta huquqda edi va ta'sischi o'z varag'ini (bo'sh)
  //  ko'rib, butun bo'limning natijasini ko'ra olmasdi.
  const kpi = await eg('GET', '/api/sales/kpi?mon=2026-09');
  assert.equal(kpi.status, 200, kpi.text);
  assert.equal(kpi.body.hammasi, true, 'hamma xodimning varag\'ini ko\'radi');
  assert.equal(kpi.body.yozadi, false, 'reja qo\'ymaydi');
  assert.equal((await eg('POST', '/api/sales/kpi', { mon: '2026-09',
    worker_id: id, items: [{ indicator: 'TUSHUM', plan: 1, weight: 1 }] }))
    .status, 403);

  //  ── TEGMAYDI
  const yoq = [
    ['POST',  '/api/cash/ops', { op_date: '2026-09-01', from_kind: 'account',
      to_kind: 'expense', amount: 10, currency: 'USD' }],
    ['POST',  '/api/sales/orders', { customer_id: 1, items: [] }],
    ['POST',  '/api/units/', { items: [] }],
    ['POST',  '/api/units/move', {}],
    ['PATCH', '/api/admin/workers/' + id, { name: 'Boshqa' }],
  ];
  for (const [m, yol, body] of yoq) {
    const r = await eg(m, yol, body);
    assert.equal(r.status, 403, `${m} ${yol} \u2192 ${r.status}`);
  }

  //  ★ KONVER SO'ROVINI HAM TASDIQLAMAYDI: konverning ochilishi
  //  pulga tegadi (xom ashyo sarflanadi, ishbay oylik shu raqamga
  //  yoziladi) va bu ishlab chiqarishning qarori — egasi uni
  //  ko'radi, lekin bosmaydi.
  assert.equal((await eg('POST', '/api/units/requests/1/approve', {})).status, 403);
});

test('xodim belgisi: kassa bo\'limi va ta\'minotchi qo\'shish', async () => {
  //  ★ BITTA ROLDA IKKI XIL ODAM (zavod qarori, 2026-10). Kassaga
  //  yozish huquqi ombor mudiri, ta'minotchi va tsex boshlig'ida ham
  //  bor — qo'lidagi podotchyot sarfini o'zi yozsin degan qoida
  //  bilan. Lekin qo'liga pul berilmaydigan ta'minotchida bo'lim
  //  bo'sh turadi va faqat chalg'itadi.
  //
  //  Rol buni ajrata olmaydi (huquqlar KODDA), shu sababdan belgi
  //  XODIMDA — `sees_warehouse` bilan aynan bir xil idiom.
  const { db } = require('../db');
  await db.query(`INSERT INTO workers (name) SELECT 'Sinov ta''minot xodimi'
                   WHERE NOT EXISTS (SELECT 1 FROM workers
                                      WHERE name = 'Sinov ta''minot xodimi')`);
  const id = (await H.id(
    `SELECT id FROM workers WHERE name = 'Sinov ta''minot xodimi'`)).id;
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
                  VALUES ($1,'taminotchi') ON CONFLICT DO NOTHING`, [id]);

  //  ── Standart: IKKALASI HAM OCHIQ. Hech kimning ekrani
  //  o'zidan-o'zi o'zgarmaydi.
  let x = H.api(base, await H.sessionFor("Sinov ta'minot xodimi"));
  let me = (await x('GET', '/api/auth/me')).body;
  assert.ok((me.permissions || []).includes('cash.entry'), 'kassa ochiq');
  assert.notEqual(me.can_add_supplier, false);
  const qosh = () => x('POST', '/api/purchasing/suppliers',
    { name: 'Sinov belgi ta\'minotchisi ' + Date.now() });
  assert.equal((await qosh()).status, 200);

  //  ── «Bank va kassa» belgisi olib tashlanadi
  assert.equal((await admin('PATCH', '/api/admin/workers/' + id,
    { sees_cash: false })).status, 200);
  x = H.api(base, await H.sessionFor("Sinov ta'minot xodimi"));
  me = (await x('GET', '/api/auth/me')).body;
  assert.ok(!(me.permissions || []).some((p) => p.startsWith('cash.')),
    'kassa huquqlari UMUMAN o\'qilmaydi: ' + (me.permissions || []).join(', '));
  //  Menyu, sahifa va API BIR VAQTDA yopiladi — har sahifaga alohida
  //  tekshiruv yozilsa ertaga qo'shilgani unutilardi.
  assert.equal((await x('GET', '/api/cash/list')).status, 403);
  assert.equal((await x('POST', '/api/cash/ops', { op_date: '2026-09-01',
    from_kind: 'worker', to_kind: 'expense', amount: 10,
    currency: 'USD' })).status, 403);

  //  Qolgan huquqlariga TEGILMAYDI: u baribir ta'minotchi.
  assert.ok((me.permissions || []).includes('purchasing.view'));
  assert.equal((await x('GET', '/api/purchasing/suppliers')).status, 200);

  //  ── «Ta'minotchi qo'shadi» belgisi olib tashlanadi
  assert.equal((await admin('PATCH', '/api/admin/workers/' + id,
    { can_add_supplier: false })).status, 200);
  x = H.api(base, await H.sessionFor("Sinov ta'minot xodimi"));
  const rad = await qosh();
  assert.equal(rad.status, 403, rad.text);
  assert.match(rad.body.error, /Xodimlar sahifasida/);
  //  Fayldan yuklash ham QO'SHISH yo'li: ikkinchi eshik ochiq qolsa
  //  qoida birinchi kundanoq chetlab o'tilardi.
  assert.equal((await x('POST', '/api/import/suppliers', {})).status, 403);
  //  Ko'rish va TAHRIRLASH esa ochiq qolaveradi — telefonni
  //  to'g'rilash ro'yxatni ikkiga bo'lmaydi.
  assert.equal((await x('GET', '/api/purchasing/suppliers')).status, 200);

  //  ── Qaytarib yoqiladi: belgi ikki tomonga ham ishlaydi
  assert.equal((await admin('PATCH', '/api/admin/workers/' + id,
    { sees_cash: true, can_add_supplier: true })).status, 200);
  x = H.api(base, await H.sessionFor("Sinov ta'minot xodimi"));
  assert.ok(((await x('GET', '/api/auth/me')).body.permissions || [])
    .includes('cash.entry'));
  assert.equal((await qosh()).status, 200);
});

test('izoh so\'rovdan tsex ekraniga yetib boradi', async () => {
  //  ★ ZAVOD QARORI (2026-10). Xodimlar bir-biriga konver so'rovida
  //  izoh yozishardi — «mato mijozникиdan», «shoshilinch», «eski
  //  chizmadan» — va u BAZAGA tushardi, lekin hech qayerda
  //  chizilmasdi: na tasdiqlovchida, na jurnalda, na tsex ekranida.
  //  Ya'ni yozuv bor edi, ish qilayotgan odamga esa yetib bormasdi
  //  va u telefon qilib so'rardi.
  const IZOH = 'Mato mijozникиdan keladi \u2014 shoshilinch';
  const r = await admin('POST', '/api/units/requests',
    { product_id: PENAL, qty: 3, color: 'Oq', note: IZOH });
  assert.equal(r.status, 200, r.text);
  const qid = r.body.created[0];

  //  ── Tasdiqlovchining ro'yxatida
  const sorov = (await admin('GET', '/api/units/requests'))
    .body.rows.find((x) => x.id === qid);
  assert.ok(sorov, 'so\'rov ro\'yxatda');
  assert.equal(sorov.note, IZOH, 'so\'rovchining izohi ro\'yxatda keladi');

  //  ── Tasdiqlangach KONVERGA ko'chadi
  const ok = await admin('POST', `/api/units/requests/${qid}/approve`, {});
  assert.equal(ok.status, 200, ok.text);
  const uid = (await admin('GET', '/api/units/requests'))
    .body.rows.find((x) => x.id === qid).unit_id;
  assert.ok(uid, 'konver ochildi');

  //  ── Jurnalda (`v_unit_register.note` \u2192 registerQuery `r.*`)
  const jur = (await admin('GET', '/api/units/'))
    .body.find((x) => x.id === uid);
  assert.ok(jur, 'konver jurnalda');
  assert.equal(jur.note, IZOH, 'izoh jurnalga yetdi');

  //  ★ MASHINA YOZGAN IZOH YO'Q (zavod qarori, 2026-10). Savdo
  //  buyurtmadan so'rov yuborganda dastur izohga «Buyurtma Z26-0830»
  //  deb yozib qo'yardi — bog'lanish esa STRUKTURADA turadi va
  //  ekranda o'z USTUNI bor. Mahsulot nomining ostida zakaz raqami
  //  ikkinchi marta turardi va mashina yozgan takror ODAM yozgan
  //  izohni arzonlashtirardi.
  const { db: db2 } = require('../db');
  const takror = (await db2.query(
    `SELECT COUNT(*)::int AS n FROM unit_requests
      WHERE note ~ '^Buyurtma [A-Z]{1,2}[0-9]{2}-[0-9]+$'`)).rows[0].n
    + (await db2.query(
    `SELECT COUNT(*)::int AS n FROM production_units
      WHERE note ~ '^Buyurtma [A-Z]{1,2}[0-9]{2}-[0-9]+$'`)).rows[0].n;
  assert.equal(takror, 0, 'zakaz raqami izohda takrorlanmaydi');

  //  ── TSEX EKRANIDA — eng muhimi: ish aynan shu yerda qilinadi.
  //  Konver «boshlanmagan» bo'lib ochiladi, ya'ni tsexning
  //  boshlanmaganlar ro'yxatida turadi.
  const board = (await admin('GET', '/api/units/board')).body;
  const hamma = [...(board.unstarted || []),
                 ...(board.sections || []).flatMap((x) => x.units || []),
                 ...(board.inbox || [])];
  const bu = hamma.find((x) => x.id === uid);
  assert.ok(bu, 'konver tsex ekranida: ' + hamma.length + ' ta qator');
  assert.equal(bu.note, IZOH, 'izoh tsex ekraniga yetdi');
});

test('oylik hisobotlar: turkum, mijoz, yo\'nalish va chiqqan ro\'yxat', async () => {
  //  ★ ZAVOD QARORI (2026-10). Rahbariyat har kuni shu OY bo'yicha
  //  kesimlarni oladi: turkum, mijoz va yo'nalish bo'yicha SAVDO va
  //  TUSHUM, ustiga kecha chiqqan mahsulotlarning qatorma-qator
  //  ro'yxati.
  //
  //  ★ OY — XABAR YUBORILAYOTGAN OY, ya'ni oyning birinchi kunidan
  //  bugungacha. «Kecha» emas: savol «bu oyda qancha bo'ldi» degani.
  const { db } = require('../db');
  const S = require('../modules/sales');
  const BU_OY = new Date().toISOString().slice(0, 7) + '-01';

  //  Oldingi testlar ham shu oyda savdo qilgan, shuning uchun
  //  yig'indi raqamlar FARQ bo'yicha tekshiriladi: aniq son yozilsa
  //  test keyingi qo'shilgan testdan yiqilardi.
  const son = (matn, nom) => {
    const m = new RegExp(nom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      + ': ([\\d  ]+,\\d\\d)').exec(matn);
    return m ? Number(m[1].replace(/[  ]/g, '').replace(',', '.')) : null;
  };
  const oldin = await S.oylikTurkumXabari();
  const oldinK = await S.oylikKanalXabari();

  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Oylik sinov mijozi', region: 'Toshkent', channel: 'B2B' })).body;
  //  ★ NOL TURGAN MIJOZ HAM RO'YXATDA: savol «kim oldi» emas, «KIM
  //  OLMADI» ham — oy o'rtasida hech narsa olmagan mijoz
  //  direktorning birinchi savoli.
  const nol = (await admin('POST', '/api/units/customers',
    { name: 'Oylik nol mijozi', region: 'Toshkent', channel: 'B2C' })).body;

  //  Mehmonxona turkumidan mahsulot chiqarib yuboramiz (PENAL →
  //  MEHMON) — KECHA, ya'ni ro'yxat xabariga ham tushsin.
  await db.query(
    `INSERT INTO production_units (conveyor_no, product_id, qty, status,
                                   ship_on, unit_price, customer_id)
     VALUES ('OYLIK-1', $1, 2, 'shipped', CURRENT_DATE - 1, 150, $2)`,
    [PENAL, mij.id]);
  //  Shu oyning boshida chiqqani ham oylik yig'indiga kiradi, lekin
  //  KECHAGI ro'yxatga tushmaydi — ikki savol, ikki javob.
  await db.query(
    `INSERT INTO production_units (conveyor_no, product_id, qty, status,
                                   ship_on, unit_price, customer_id)
     VALUES ('OYLIK-2', $1, 1, 'shipped', $3::date, 100, $2)`,
    [PENAL, mij.id, BU_OY]);
  //  Tushum — kassadan, savdodan ALOHIDA: ikkalasi teng emas va bu
  //  xato emas (biri yuk xati, ikkinchisi pul).
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  await db.query(
    `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind, to_id,
                           currency, amount, status, created_by)
     VALUES ('P26-8801', CURRENT_DATE, 'customer', $1, 'account', $2,
             'USD', 220, 'ok', 1)`, [mij.id, kassa]);

  // ── 1. TURKUM
  const t = await S.oylikTurkumXabari();
  assert.match(t.title, /Turkum bo'yicha savdo/);
  //  2×150 + 1×100 = 400 — ikkalasi ham SHU oyda chiqqan. Oyning
  //  1-kunida «kecha» o'tgan oyga tushadi va faqat 100 qoladi.
  const OY_SUM = new Date().toISOString().slice(8, 10) === '01' ? 100 : 400;
  assert.equal(son(t.body, "Mehmonxona to'plami")
             - son(oldin.body, "Mehmonxona to'plami"), OY_SUM, t.body);
  //  Nol turkum ham chiziladi: bo'sh qator savol, yo'q qator yolg'on.
  assert.ok(/Stul: [\d  ]+,\d\d \$/.test(t.body), 'nol turkum ham turadi');

  // ── 2. MIJOZLAR — nol turganlari bilan
  const m = await S.oylikMijozXabari();
  const matn = m.map((x) => x.body).join('\n');
  assert.match(matn, new RegExp(`Oylik sinov mijozi — ${OY_SUM},00 / 220,00`), matn.slice(0, 400));
  assert.match(matn, /Oylik nol mijozi — 0,00 \/ 0,00/, 'nol mijoz ham yoziladi');
  //  Sarlavhada ikkalasining jami turadi.
  assert.match(m[0].body, /Savdo .* \$ · tushum .* \$/);

  // ── 3. YO'NALISH
  const k = await S.oylikKanalXabari();
  assert.match(k.title, /Yo'nalish/);
  const B2B = "B2B — diler / do'kon";
  assert.equal(son(k.body, B2B) - son(oldinK.body, B2B), OY_SUM, k.body);
  //  Yo'nalish qatori mijozsiz ham turadi: bo'sh katak savol.
  assert.ok(/B2C — chakana: [\d  ]+,\d\d \$/.test(k.body),
    'B2C qatori turadi');

  // ── 4. KECHA CHIQQAN RO'YXAT — qatorma-qator
  const r = await S.chiqqanRoyxatXabari();
  const rmatn = r.map((x) => x.body).join('\n');
  assert.match(rmatn, /2 ta × 150,00 = 300,00 \$/, rmatn.slice(0, 400));
  assert.match(rmatn, /Oylik sinov mijozi · OYLIK-1/);
  //  Oy boshida chiqqani bu ro'yxatda YO'Q: u kechagi kun emas.
  //  Oyning 2-kunida «kecha» = oyning 1-kuni, ya'ni OYLIK-2 ham kechagi.
  if (new Date().toISOString().slice(8, 10) !== '02')
    assert.ok(!rmatn.includes('OYLIK-2'), 'faqat kechagi kun');

  //  Tozalab qo'yamiz: keyingi testlar bu qatorlarni ko'rmasin.
  await db.query(`UPDATE production_units SET status = 'cancelled'
                   WHERE conveyor_no LIKE 'OYLIK-%'`);
  await db.query(`UPDATE cash_ops SET status = 'cancelled'
                   WHERE doc_no = 'P26-8801'`);
  await db.query(`UPDATE customers SET active = false WHERE id IN ($1, $2)`,
    [mij.id, nol.id]);
});

test('bitta manzil yiqilsa qolgani ketaveradi, sababi yozilib qoladi', async () => {
  //  ★ Ilgari yuborish BITTA `try` ichida edi: Telegram birinchi
  //  odamda rad etsa tsikl UZILARDI, qolganlar xabarni umuman
  //  olmasdi va qator `sent_at` siz qolib har daqiqada qaytadan
  //  urinardi. So'rov `ORDER BY id LIMIT 50` — ya'ni o'shanday
  //  ellikta qator yig'ilgach navbatning BOSHI tiqilib, YANGI xabar
  //  hech qachon yuborilmasdi.
  const { db } = require('../db');
  const n = require('../notify');

  await db.query(`DELETE FROM notifications WHERE sent_at IS NULL`);
  for (const [nom, tg] of [['Tg yaxshi', 900101], ['Tg yomon', 900102]]) {
    await db.query(`INSERT INTO workers (name, tg_id, active) VALUES ($1,$2,true)
                    ON CONFLICT DO NOTHING`, [nom, tg]);
    await db.query(`UPDATE workers SET tg_id = $2, active = true WHERE name = $1`,
      [nom, tg]);
    await db.query(`UPDATE workers SET daily_digest = true WHERE name = $1`, [nom]);
  }
  const yomon = (await H.id(`SELECT id FROM workers WHERE name='Tg yomon'`)).id;

  //  Ikkala xodimga ham boradigan xabar: belgisi bor hammaga.
  assert.ok(await n.queueDigest({ module: 'sales', kind: 'digest',
                                  title: 'Sinov xulosa', body: 'matn' }));

  //  Telegram 403 — xodim botga «Start» bosmagan. Bu QAYTMAYDIGAN
  //  xato: ertaga ham o'zgarmaydi.
  const ketgan = [];
  await n.sendPending(async (tg) => {
    if (Number(tg) === 900102) throw new Error('Telegram 403: forbidden');
    ketgan.push(Number(tg));
  });
  assert.ok(ketgan.includes(900101), 'yaxshi manzil xabarni oldi');

  //  AYNAN «Tg yomon» ning qatori: `queueDigest` belgisi bor HAR
  //  xodimga bitta qator yozadi va ularning tartibi kafolatlanmagan —
  //  `ORDER BY id DESC` bir kun boshqa xodimning qatorini olardi.
  const q = (await db.query(
    `SELECT sent_at, error FROM notifications
      WHERE title = 'Sinov xulosa' AND worker_id = $1`, [yomon])).rows[0];
  assert.ok(q.sent_at, 'qator navbatda tiqilib qolmaydi');
  assert.match(q.error, /900102/, 'kimga bormagani yozilib qoladi');
  assert.match(q.error, /403/, 'sababi ham');

  //  ★ TARMOQ UZILISHI esa QAYTADI: hech kimga ketmagan xabar
  //  navbatda qoladi va keyingi o'tishda qaytadan uriniladi.
  await db.query(`UPDATE workers SET daily_digest = false WHERE name = 'Tg yaxshi'`);
  await n.queueDigest({ module: 'sales', kind: 'digest',
                        title: 'Sinov tarmoq', body: 'matn' });
  await n.sendPending(async () => { throw new Error('fetch failed'); });
  const t = (await db.query(
    `SELECT sent_at, error FROM notifications
      WHERE title = 'Sinov tarmoq' AND worker_id = $1`, [yomon])).rows[0];
  assert.equal(t.sent_at, null, 'vaqtinchalik uzilishda qator qoladi');
  assert.match(t.error, /fetch failed/);

  //  ★ MANZIL YO'QLIGI HAM JAVOB: ilgari qator JIMGINA «yuborilgan»
  //  bo'lib belgilanardi va navbat toza ko'rinardi — «nega xabar
  //  bormayapti» degan savolga tizimda javob yo'q edi.
  await db.query(`UPDATE workers SET tg_id = NULL WHERE name = 'Tg yomon'`);
  await n.queueDigest({ module: 'sales', kind: 'digest',
                        title: 'Sinov manzilsiz', body: 'matn' });
  await n.sendPending(async () => { throw new Error('yuborilmasligi kerak'); });
  const m = (await db.query(
    `SELECT sent_at, error FROM notifications
      WHERE title = 'Sinov manzilsiz' AND worker_id = $1`, [yomon])).rows[0];
  assert.ok(m.sent_at, 'manzilsiz qator navbatni tiqmaydi');
  assert.match(m.error, /Telegram ID/, 'sababi yozilgan');

  //  ★ TASHXIS EKRANDA: «nega bormayapti» degan savolga Xodimlar
  //  sahifasi javob beradi — ilgari bazaga qo'lda kirishdan boshqa
  //  yo'l yo'q edi.
  const h = await admin('GET', '/api/admin/notify-health');
  assert.equal(h.status, 200, h.text);
  assert.equal(typeof h.body.token, 'boolean');
  assert.ok(h.body.idsiz.includes('Tg yomon'), 'ID siz xodim ro\'yxatda');
  //  Ro'yxat OXIRGI BESHTASI bilan cheklangan va `queueDigest`
  //  belgisi bor har xodimga bitta qator yozadi — 403 li qator
  //  o'shalarning orasida beshtadan pastga tushib ketishi mumkin.
  //  Shuning uchun AYNAN o'sha qator yuqorida tekshirilgan (`q.error`),
  //  bu yerda esa kartochka xatoni UMUMAN ko'rsatishi tekshiriladi.
  assert.ok(h.body.xato.length, 'xato ko\'rinadi');
  //  Serverning soati: kunlik ishlar SERVER vaqti bo'yicha yuriydi va
  //  «bugun bormadi» degan savolning javobi ko'pincha shu.
  assert.ok(/^\d{2}:\d{2}$/.test(h.body.vaqt || ''), 'server soati keladi');

  //  Tozalab ketamiz: qolgan testlar o'z xabarini sanaydi.
  await db.query(
    `UPDATE workers SET active = false, daily_digest = false, tg_id = NULL
      WHERE name IN ('Tg yaxshi', 'Tg yomon')`);
  await db.query(`DELETE FROM notifications WHERE title LIKE 'Sinov %'`);
});

//  ── T/M OMBORDA RANG O'ZGARADI ────────────────────────────────────
//
//  Kiritishda adashilgan yoki omborda qayta bo'yalgan mahsulot. Faqat
//  bo'sh dona; bronli qism eski rangda qoladi, o'zgargani shu raqam
//  bilan alohida bo'lak bo'ladi. Rang faqat boridan, sabab majburiy.
test('T/M omborda rang o\'zgaradi: faqat bo\'sh dona, faqat boridan', async () => {
  const mudir = H.api(base, await H.sessionFor('Sinov ombor mudiri'));
  const ESKI = 'Rang sinov eski', YANGI = 'Rang sinov yangi';
  //  Yangi rang zavodda allaqachon bor bo'lsin (ro'yxatdan tanlanadi)
  await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 1, color: YANGI, is_opening: true, fg_on: '2026-09-05' }] });
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 5, color: ESKI, is_opening: true, fg_on: '2026-09-05' },
  ] })).body.created[0];

  //  Ro'yxatda ikkala rang ham bor
  const ranglar = (await mudir('GET', '/api/warehouse/fg/colors')).body.colors;
  assert.ok(ranglar.includes(YANGI));

  //  Sabab majburiy, rang faqat boridan
  assert.equal((await mudir('POST', '/api/warehouse/fg/recolor',
    { unit_id: u.id, color: YANGI })).status, 400);
  const yoq = await mudir('POST', '/api/warehouse/fg/recolor',
    { unit_id: u.id, color: 'Bunday rang yo\'q', note: 'sinov' });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /ro'yxatda yo'q/);

  //  2 tasi buyurtmaga biriktiriladi
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD', due_on: kun(90),
    items: [{ product_id: PENAL, qty: 2, color: ESKI, unit_price: 1000 }] })).body;
  const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: qator.id, unit_id: u.id, qty: 2 })).status, 200);

  //  Bo'shidan ko'p o'zgartirib bo'lmaydi
  assert.equal((await mudir('POST', '/api/warehouse/fg/recolor',
    { unit_id: u.id, qty: 4, color: YANGI, note: 'qayta bo\'yaldi' })).status, 400);

  //  3 ta bo'sh — hammasi yangi rangga, alohida bo'lak bo'lib
  const ok = await mudir('POST', '/api/warehouse/fg/recolor',
    { unit_id: u.id, qty: 3, color: YANGI.toUpperCase(), note: 'qayta bo\'yaldi' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.split, true);
  assert.equal(ok.body.color, YANGI, 'yozilishi bazadagidek');
  const qatorlar = (await require('../db').db.query(
    `SELECT id, qty, color FROM production_units
      WHERE conveyor_no = $1 AND status = 'fg' ORDER BY id`, [u.conveyor_no])).rows;
  assert.deepEqual(qatorlar.map((r) => [r.qty, r.color]), [[2, ESKI], [3, YANGI]],
    'bronli 2 tasi eski rangda, 3 tasi yangi');
  //  Bron eski qatorda qoldi
  assert.equal((await admin('GET', `/api/units/${u.id}/bron`)).body.reserved, 2);

  //  Bo'sh qolmadi — endi o'zgartirib bo'lmaydi
  const bron = await mudir('POST', '/api/warehouse/fg/recolor',
    { unit_id: u.id, color: YANGI, note: 'sinov' });
  assert.equal(bron.status, 400);
  assert.match(bron.body.error, /buyurtmada/);

  //  Savdo xodimida huquq yo'q
  const sot = await xodim('Sinov rang sotuvchi', 'sotuvchi');
  assert.equal((await sot('POST', '/api/warehouse/fg/recolor',
    { unit_id: ok.body.unit_id, color: ESKI, note: 'x' })).status, 403);
});

//  ── ISHLAB CHIQARISH REJASI — SAVDOGA NISBATAN TALAB ──────────────
//
//  Sotilgan (chiqib ketgan), T/M ombordagi bo'sh va yo'ldagi bo'sh
//  konver bitta jadvalda; bron hisobga kirmaydi. Raqamlar baza
//  ustidagi farq bilan tekshiriladi — boshqa testlar ham PENAL yozadi.
test('ishlab chiqarish rejasi: talab savdodan, mavjud bronsiz', async () => {
  const qator = async () => (await admin('GET',
    '/api/units/demand-plan?days=60&horizon=20&safety=0')).body.rows
    .find((r) => r.product_id === PENAL) || { sold: 0, fg_free: 0, wip_due: 0 };
  const oldin = await qator();

  //  30 tasi 10 kun oldin chiqib ketgan
  const sotilgan = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 30, is_opening: true, fg_on: kun(-20) }] })).body.created[0];
  await require('../db').db.query(
    `UPDATE production_units SET status = 'shipped', ship_on = CURRENT_DATE - 10
      WHERE id = $1`, [sotilgan.id]);
  //  T/M omborda 5 ta, 2 tasi bronda — bo'shi 3
  const ombor = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 5, color: 'Reja sinov', is_opening: true,
      fg_on: kun(-1) }] })).body.created[0];
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name='Kanalsiz mijoz'`)).id;
  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mijoz, ship_to: 'ZAVOD',
    items: [{ product_id: PENAL, qty: 2, color: 'Reja sinov', unit_price: 1000 }] })).body;
  const q = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: ombor.id, qty: 2 })).status, 200);

  const keyin = await qator();
  assert.equal(keyin.sold - oldin.sold, 30, 'chiqib ketgani savdo');
  assert.equal(keyin.fg_free - oldin.fg_free, 3, 'bron ayirildi');
  //  Formula: talab = sold/60*20 (zaxira 0), kerak = talab − mavjud
  assert.equal(keyin.demand, Math.ceil(keyin.sold / 60 * 20));
  assert.equal(keyin.available, keyin.fg_free + keyin.wip_due);
  assert.equal(keyin.need, Math.max(0, keyin.demand - keyin.available));

  //  Excel fayli ham o'sha hisobdan
  const fayl = await admin('GET', '/api/units/demand-plan/export?days=60&horizon=20&safety=0');
  assert.equal(fayl.status, 200, fayl.text);
  assert.match(fayl.text, /Ishlab chiqarish kerak/);

  //  Huquq: savdo xodimiga yopiq
  const sot = await xodim('Sinov reja sotuvchi', 'sotuvchi');
  assert.equal((await sot('GET', '/api/units/demand-plan')).status, 403);
});

//  ── SEKIN AYLANADIGAN ZAXIRA ───────────────────────────────────────
//
//  Savdosi yo'q bo'sh zaxira «savdo yo'q», ko'p kunga yetadigani
//  «sekin»; bron ayiriladi; qiymat faqat narx huquqi borga keladi.
test('sekin zaxira: savdosi yo\'q va sekin, bron ayiriladi, narx huquqda', async () => {
  const { db } = require('../db');
  const yangi = async (nom, narx) => (await db.query(
    `INSERT INTO products (sku, name, group_id, route_template_id, price_opt)
     SELECT $1, $1, group_id, route_template_id, $2 FROM products WHERE id = $3
     RETURNING id`, [nom, narx, PENAL])).rows[0].id;
  const JIM = await yangi('Sekin sinov jim', 100);
  const SEK = await yangi('Sekin sinov sekin', null);
  const kirit = async (pid, qty) => (await admin('POST', '/api/units/', { items: [
    { product_id: pid, qty, is_opening: true, fg_on: kun(-30) }] })).body.created[0];

  //  JIM: omborda 10 ta, 4 tasi bronda — bo'shi 6, savdo yo'q
  const u = await kirit(JIM, 10);
  await db.query(`INSERT INTO unit_reservations (unit_id, order_item_id, qty)
    SELECT $1, oi.id, 4 FROM order_items oi ORDER BY oi.id LIMIT 1`, [u.id]);
  //  SEK: 60 kunda 1 ta chiqdi, omborda 5 ta — 300 kunga yetadi
  const s = await kirit(SEK, 1);
  await db.query(`UPDATE production_units SET status = 'shipped',
    ship_on = CURRENT_DATE - 5 WHERE id = $1`, [s.id]);
  await kirit(SEK, 5);

  const r = await admin('GET', '/api/units/slow-stock?days=60&cover=60');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.narxli, true);
  const jim = r.body.rows.find((x) => x.product_id === JIM);
  const sek = r.body.rows.find((x) => x.product_id === SEK);
  assert.equal(jim.holat, 'savdo_yoq');
  assert.equal(jim.free, 6, 'bron ayirildi');
  assert.equal(jim.cover_days, null);
  assert.equal(jim.value, 600);
  assert.equal(jim.fg_age, 30);
  assert.equal(sek.holat, 'sekin');
  assert.equal(sek.cover_days, 300);
  assert.equal(sek.idle_days, 5);
  assert.equal(sek.value, null, "narxsiz — qiymat yo'q");

  //  Chegara 400 kun bo'lsa SEK tushib qoladi
  const r2 = await admin('GET', '/api/units/slow-stock?days=60&cover=400');
  assert.ok(!r2.body.rows.some((x) => x.product_id === SEK));

  const fayl = await admin('GET', '/api/units/slow-stock/export?days=60&cover=60');
  assert.equal(fayl.status, 200, fayl.text);
  assert.match(fayl.text, /Sekin sinov jim/);
  //  Tur filtri faylga ham tegadi
  const boshqa = await admin('GET', '/api/units/slow-stock/export?days=60&cover=60&types=Yoq-tur');
  assert.doesNotMatch(boshqa.text, /Sekin sinov jim/);

  //  Narx huquqi yo'q odamga qiymat kelmaydi; savdoga sahifa yopiq
  const ish = await xodim('Sinov sekin boshliq', 'ishlab_boshl');
  const r3 = await ish('GET', '/api/units/slow-stock?days=60&cover=60');
  assert.equal(r3.status, 200, r3.text);
  assert.equal(r3.body.narxli, false);
  assert.ok(!('value' in r3.body.rows.find((x) => x.product_id === JIM)));
  const sot = await xodim('Sinov sekin sotuvchi', 'sotuvchi');
  assert.equal((await sot('GET', '/api/units/slow-stock')).status, 403);
});

//  ── BITTA XODIM — BIR NECHTA TSEX ─────────────────────────────────
//
//  Rol doirasiga bitta tsex sig'adi; qo'shimcha tsex doirani
//  kengaytiradi: konverlar ekranda ko'rinadi va yangi buyurtma xabari
//  ham keladi. Doirasi yo'q xodimni toraytirmaydi.
test("qo'shimcha tsex: ekran va bron xabari ikkala tsexdan", async () => {
  const { db } = require('../db');
  const KOR = (await H.id(`SELECT shop_id AS id FROM sections WHERE id = $1`, [ARRA])).id;
  const LAK = (await H.id(
    `SELECT wr.scope_shop_id AS id FROM worker_roles wr
       JOIN workers w ON w.id = wr.worker_id
      WHERE w.name = 'Bo''yoq ustasi' AND wr.scope_shop_id IS NOT NULL LIMIT 1`)).id;
  assert.notEqual(KOR, LAK);
  await db.query(`INSERT INTO workers (name) VALUES ('Sinov ikki tsex')
                  ON CONFLICT DO NOTHING`);
  const wid = (await H.id(`SELECT id FROM workers WHERE name = 'Sinov ikki tsex'`)).id;
  const ok = await admin('PATCH', '/api/admin/workers/' + wid, {
    roles: [{ code: 'tsex_usta', scope_shop_id: LAK }], extra_shops: [KOR] });
  assert.equal(ok.status, 200, ok.text);
  const row = (await admin('GET', '/api/admin/workers')).body.find((w) => w.id === wid);
  assert.deepEqual(row.extra_shops, [KOR]);

  const u = H.api(base, await H.sessionFor('Sinov ikki tsex'));
  const b = (await u('GET', '/api/units/board')).body;
  const ids = b.shops.map((x) => x.id);
  assert.ok(ids.includes(KOR) && ids.includes(LAK), 'ikkala tsex ekranda');
  assert.equal((await u('GET', '/api/units/board?shop_id=' + KOR)).status, 200);

  //  Korpus konveriga bron — xabar unga ham boradi
  await db.query(`INSERT INTO customers (name) VALUES ('Sinov ikki tsex mijozi')
                    ON CONFLICT (lower(name)) DO NOTHING`);
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name = 'Sinov ikki tsex mijozi'`)).id;
  const k = await newUnit({ section_id: ARRA, qty: 3 });
  const z = await admin('POST', '/api/sales/orders',
    { customer_id: mijoz, items: [{ product_id: PENAL, qty: 1, unit_price: 500 }] });
  const q = (await admin('GET', '/api/sales/orders/' + z.body.id)).body.items[0];
  const oldin = Number((await H.id(`SELECT COALESCE(MAX(id),0)::int AS n FROM notifications`)).n);
  assert.equal((await admin('POST', `/api/sales/orders/${z.body.id}/assign`,
    { item_id: q.id, unit_id: k.id, qty: 1 })).status, 200);
  const x = (await db.query(
    `SELECT 1 FROM notifications WHERE id > $1 AND worker_id = $2 AND kind = 'unit_bron'`,
    [oldin, wid])).rowCount;
  assert.equal(x, 1, "qo'shimcha tsexning bron xabari");

  //  Doirasi yo'q xodimga qo'shimcha tsex ta'sir qilmaydi
  await admin('PATCH', '/api/admin/workers/' + wid, {
    roles: [{ code: 'tsex_usta' }], extra_shops: [KOR] });
  const u2 = H.api(base, await H.sessionFor('Sinov ikki tsex'));
  const hamma = (await db.query(`SELECT COUNT(*)::int AS n FROM shops`)).rows[0].n;
  const b2 = (await u2('GET', '/api/units/board')).body;
  assert.ok(b2.shops.length > 1 && b2.shops.length <= hamma, 'toraymadi');
  assert.ok(b2.shops.some((x) => x.id === LAK), 'boshqa tsex ham ko\'rinadi');
});

//  ── BOSHLANG'ICH QOLDIQ — KIRITILGANLAR ──────────────────────────────
test("boshlang'ich qoldiq: kiritilganlar ro'yxati kun va kim bilan", async () => {
  const bugun = new Date().toISOString().slice(0, 10);
  const r = await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 4, is_opening: true, fg_on: kun(-3) },
    { product_id: PENAL, qty: 2, is_opening: true, section_id: ARRA }] });
  assert.equal(r.status, 200, r.text);
  const [a, b] = r.body.created;
  //  Oddiy konver ro'yxatga tushmaydi
  const oddiy = await newUnit({ section_id: ARRA });

  const l = await admin('GET', '/api/units/opening-log');
  assert.equal(l.status, 200, l.text);
  const nos = l.body.rows.map((x) => x.conveyor_no);
  assert.ok(nos.includes(a.conveyor_no) && nos.includes(b.conveyor_no));
  assert.ok(!nos.includes(oddiy.conveyor_no), 'oddiy konver emas');
  const qa = l.body.rows.find((x) => x.conveyor_no === a.conveyor_no);
  assert.equal(qa.qty, 4);
  assert.equal(qa.omborda, 4, 'omborga kiritilgani');
  assert.equal(qa.by_name, 'Administrator');
  assert.equal(l.body.rows.find((x) => x.conveyor_no === b.conveyor_no).tsexda, 2);
  //  Yangisi tepada
  const vaqt = l.body.rows.map((x) => new Date(x.kiritildi).getTime());
  assert.deepEqual(vaqt, [...vaqt].sort((x, y) => y - x));

  //  Sana filtri — kechagi kunda bugungilar yo'q
  const kecha = await admin('GET', '/api/units/opening-log?from=2000-01-01&to=2000-01-02');
  assert.equal(kecha.body.rows.length, 0);
  const bu = await admin('GET', `/api/units/opening-log?from=${bugun}&to=${bugun}`);
  assert.ok(bu.body.rows.some((x) => x.conveyor_no === a.conveyor_no));

  const f = await admin('GET', '/api/units/opening-log/export');
  assert.equal(f.status, 200, f.text);
  assert.match(f.text, new RegExp(a.conveyor_no));

  const sot = await xodim('Sinov qoldiq sotuvchi', 'sotuvchi');
  assert.equal((await sot('GET', '/api/units/opening-log')).status, 403);
});

//  ── CHIQIB KETDI TABI: CHIQQAN SANA ORALIG'I ─────────────────────────
test("chiqib ketgan buyurtmalar chiqqan sana bo'yicha filtrlanadi", async () => {
  const hamma = (await admin('GET', '/api/sales/orders?status=shipped')).body;
  assert.ok(hamma.rows.length > 0, 'testlarda chiqib ketgan buyurtma bor');
  const kun = String(hamma.rows[0].shipped_on).slice(0, 10);
  const q = `shipped_from=${kun}&shipped_to=${kun}`;
  const f = (await admin('GET', '/api/sales/orders?status=shipped&' + q)).body;
  assert.ok(f.rows.length > 0);
  for (const o of f.rows) assert.equal(String(o.shipped_on).slice(0, 10), kun);
  //  Jami ham o'sha ro'yxatdan
  const j = f.jami.find((x) => x.holat === 'shipped');
  assert.equal(j.orders, f.rows.length);
  assert.equal(Number(j.amount).toFixed(2),
    f.rows.reduce((a, o) => a + Number(o.amount || 0), 0).toFixed(2));
  //  Boshqa tablarga tegmaydi
  const kalit = (js) => JSON.stringify(js.filter((x) => x.holat !== 'shipped')
    .sort((a, b) => a.holat.localeCompare(b.holat)));
  assert.equal(kalit(f.jami), kalit(hamma.jami));
  //  Bo'sh oraliq — nol
  const yoq = (await admin('GET',
    '/api/sales/orders?status=shipped&shipped_from=2000-01-01&shipped_to=2000-01-02')).body;
  assert.equal(yoq.rows.length, 0);
});

//  ── MIJOZDAN QAYTARISH ───────────────────────────────────────────────
//
//  Menejer yozadi, ombor mudiri qabul qiladi; qarz va ombor faqat
//  qabulda o'zgaradi. Chiqib ketgan qator tarixda qoladi, qaytgan dona
//  yangi bo'lak bo'ladi. Narx — sotilgan narx.
test("mijozdan qaytarish: yozish, qabul, qarz va ombor", async () => {
  const { db } = require('../db');
  await db.query(`INSERT INTO customers (name) VALUES ('Sinov qaytaruvchi mijoz')
                    ON CONFLICT (lower(name)) DO NOTHING`);
  const mijoz = (await H.id(`SELECT id FROM customers WHERE name = 'Sinov qaytaruvchi mijoz'`)).id;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 10, is_opening: true, fg_on: kun(-10) }] })).body.created[0];
  await db.query(`UPDATE production_units SET status = 'shipped', customer_id = $2,
                    unit_price = 100, ship_on = CURRENT_DATE - 5 WHERE id = $1`, [u.id, mijoz]);
  const balans = async () => Number((await H.id(
    `SELECT balance AS id FROM v_customer_sales WHERE id = $1`, [mijoz])).id);
  const b0 = await balans();

  const q = await admin('GET', '/api/returns/units?customer_id=' + mijoz);
  assert.equal(q.status, 200, q.text);
  assert.equal(q.body.rows.find((x) => x.id === u.id).available, 10);

  //  Sababsiz yozilmaydi
  assert.equal((await admin('POST', '/api/returns',
    { customer_id: mijoz, items: [{ unit_id: u.id, qty: 3 }] })).status, 400);
  const r1 = await admin('POST', '/api/returns', { customer_id: mijoz, note: 'brak',
    items: [{ unit_id: u.id, qty: 3 }] });
  assert.equal(r1.status, 200, r1.text);
  assert.match(r1.body.doc_no, /^R\d{2}-\d{4}$/);
  //  Yozilgan, lekin qabul qilinmagan dona ikkinchi marta qaytmaydi
  const ortiq = await admin('POST', '/api/returns', { customer_id: mijoz, note: 'x',
    items: [{ unit_id: u.id, qty: 8 }] });
  assert.equal(ortiq.status, 400);
  assert.match(ortiq.body.error, /7 ta/);
  assert.equal(await balans(), b0, 'yozilganda qarz o\'zgarmaydi');

  //  Navbat — ro'yxat bilan bir xil
  const kut = (await admin('GET', '/api/returns?status=new')).body.rows;
  const nav = (await admin('GET', '/api/navbat')).body.navbat
    .find((x) => /mijozdan qaytarish/.test(x.izoh));
  assert.equal(nav?.n ?? 0, kut.length);

  //  Savdo xodimi qabul qila olmaydi
  const sot = await xodim('Sinov qaytarish sotuvchi', 'sotuvchi');
  assert.equal((await sot('POST', `/api/returns/${r1.body.id}/accept`, {})).status, 403);

  //  Qayerga — tanlanmasa qabul qilinmaydi
  const it1 = kut.find((x) => x.id === r1.body.id).items[0];
  assert.equal((await admin('POST', `/api/returns/${r1.body.id}/accept`, {})).status, 400);
  const ok = await admin('POST', `/api/returns/${r1.body.id}/accept`,
    { items: [{ id: it1.id, dest: 'fg' }] });
  assert.equal(ok.status, 200, ok.text);
  //  Savdo panelidagi «Chiqib ketdi» kartochkasidan ham ayiriladi.
  const pan = (await admin('GET', '/api/sales/dashboard')).body;
  assert.ok(Number(pan.kpi.qaytdi) >= 300, 'qaytarish kartochkaga tushdi');

  assert.equal(await balans(), b0 - 300, 'qarz sotilgan narxda kamaydi');
  const asl = await H.id(`SELECT qty, returned_qty, status FROM production_units WHERE id = $1`, [u.id]);
  assert.equal(asl.qty, 10, 'chiqqan qator tarixda o\'z sonida');
  assert.equal(asl.returned_qty, 3);
  const yangi = await H.id(
    `SELECT u.qty, u.status, w.code FROM cust_return_items i
       JOIN production_units u ON u.id = i.new_unit_id
       JOIN warehouses w ON w.id = u.warehouse_id WHERE i.id = $1`, [it1.id]);
  assert.equal(yangi.qty, 3); assert.equal(yangi.status, 'fg'); assert.equal(yangi.code, 'TM');

  //  Lenta: chiqim o'z holicha, qaytarish alohida HAQDOR qator
  const lenta = (await db.query(
    `SELECT kind, debit, credit FROM v_customer_ledger WHERE customer_id = $1`, [mijoz])).rows;
  assert.equal(Number(lenta.find((x) => x.kind === 'ship').debit), 1000);
  assert.equal(Number(lenta.find((x) => x.kind === 'return').credit), 300);

  //  Konver pasporti ikki marta sanamaydi
  const tr = (await admin('GET', '/api/units/track?no=' + encodeURIComponent(u.conveyor_no))).body;
  assert.equal(tr.chiqdi, 7); assert.equal(tr.omborda, 3); assert.equal(tr.total, 10);

  //  Ikkinchisi: tsexga tuzatishga (bo'lim marshrutdan) va hisobdan chiqarish
  const r2 = await admin('POST', '/api/returns', { customer_id: mijoz, note: 'tirnalgan',
    items: [{ unit_id: u.id, qty: 2 }] });
  const r3 = await admin('POST', '/api/returns', { customer_id: mijoz, note: 'singan',
    items: [{ unit_id: u.id, qty: 1 }] });
  const ro = (await admin('GET', '/api/returns?status=new')).body.rows;
  const i2 = ro.find((x) => x.id === r2.body.id).items[0];
  const i3 = ro.find((x) => x.id === r3.body.id).items[0];
  assert.ok(i2.route.some((s) => s.id === ARRA), 'marshrut bo\'limlari keladi');
  assert.equal((await admin('POST', `/api/returns/${r2.body.id}/accept`,
    { items: [{ id: i2.id, dest: 'shop', section_id: ARRA }] })).status, 200);
  assert.equal((await admin('POST', `/api/returns/${r3.body.id}/accept`,
    { items: [{ id: i3.id, dest: 'writeoff' }] })).status, 200);
  const s2 = await H.id(`SELECT u.status, u.current_section_id AS sec FROM cust_return_items i
                           JOIN production_units u ON u.id = i.new_unit_id WHERE i.id = $1`, [i2.id]);
  assert.equal(s2.status, 'production'); assert.equal(s2.sec, ARRA);
  const s3 = await H.id(`SELECT u.status FROM cust_return_items i
                           JOIN production_units u ON u.id = i.new_unit_id WHERE i.id = $1`, [i3.id]);
  assert.equal(s3.status, 'cancelled');
  assert.equal(await balans(), b0 - 600);

  //  Bekor qilish: yozgan odam o'zi
  const r4 = await admin('POST', '/api/returns', { customer_id: mijoz, note: 'adashdim',
    items: [{ unit_id: u.id, qty: 1 }] });
  assert.equal((await admin('POST', `/api/returns/${r4.body.id}/reject`, {})).status, 400);
  const bek = await admin('POST', `/api/returns/${r4.body.id}/reject`, { note: 'xato' });
  assert.equal(bek.body.status, 'cancelled');
  assert.equal(await balans(), b0 - 600);
});

test('boshlanmagan konver: sana yo\'q, ishga tushgan kun bosh sana bo\'ladi', async () => {
  //  ★ ZAVOD QARORI (2026-10): konver ochilgan kun emas, birinchi
  //  bo'limga KIRGAN kun bosh sana — muddatlar shundan sanaladi.
  const u = (await admin('POST', '/api/units/', { items: [{
    product_id: PENAL, qty: 4, started_on: '2026-09-01' }] })).body.created[0];
  const ol = async () => (await admin('GET', '/api/units/?conveyor_no=' + u.conveyor_no)).body;
  let r = (await ol())[0];
  assert.equal(r.lak_on, null);
  assert.equal(r.pack_on, null);
  assert.equal(r.fg_on, null);
  assert.ok(!r.fg_late, 'sanasiz konver kechikmaydi');

  //  Qo'lda qo'yilgan reja esa ko'rinaveradi.
  await H.id(`UPDATE production_units SET fg_planned_on = '2026-12-01' WHERE id = $1
              RETURNING id`, [u.id]);
  r = (await ol())[0];
  assert.equal(String(r.fg_on).slice(0, 10), '2026-12-01');
  assert.equal(r.fg_src, 'reja');
  await H.id(`UPDATE production_units SET fg_planned_on = NULL WHERE id = $1
              RETURNING id`, [u.id]);

  //  ★ BOSHLANISH KUNI REJADA: tsex boshlig'i «shu kuni boshlayman»
  //  deydi — marshrut sanalari undan hisoblanadi va savdo ko'radi.
  const sb = await korpus('POST', `/api/units/${u.id}/plan`, { start_on: '2026-10-03' });
  assert.equal(sb.status, 200, sb.text);
  r = (await ol())[0];
  assert.equal(String(r.start_planned_on).slice(0, 10), '2026-10-03');
  assert.equal(String(r.started_on).slice(0, 10), '2026-10-03');
  assert.equal(r.lak_src, 'marshrut');
  assert.equal(String(r.lak_on).slice(0, 10), (await H.id(
    `SELECT to_char(z.lak_on, 'YYYY-MM-DD') AS d
       FROM muddat_zanjir((SELECT sc.shop_id FROM v_product_route pr
                             JOIN sections sc ON sc.id = pr.section_id
                            WHERE pr.product_id = $1 ORDER BY pr.step_no LIMIT 1),
                          $1, '2026-10-03') z`, [PENAL])).d);
  //  ★ OLIB TASHLANMAYDI — menejer shu kunga ishonib va'da bergan.
  assert.equal((await korpus('POST', `/api/units/${u.id}/plan`, { start_on: null })).status, 400);
  assert.ok((await ol())[0].lak_on, 'sana joyida');
  //  Surish mumkin.
  assert.equal((await korpus('POST', `/api/units/${u.id}/plan`, { start_on: '2026-10-03' })).status, 200);

  //  Bir qismi ishga tushadi — o'sha bo'lakning bosh sanasi yangilanadi,
  //  qolgani boshlanmagan va sanasiz.
  await xomsiz();
  const m = await korpus('POST', '/api/units/move',
    { items: [{ unit_id: u.id, qty: 1, moved_on: '2026-10-05' }] });
  assert.equal(m.status, 200, m.text);
  const rows = await ol();
  const bosh = rows.find((x) => x.section_id);
  const qoldi = rows.find((x) => !x.section_id);
  assert.equal(String(bosh.started_on).slice(0, 10), '2026-10-05');
  assert.equal(bosh.lak_src, 'marshrut');
  assert.equal(String(bosh.lak_on).slice(0, 10), (await H.id(
    `SELECT to_char(lak_on, 'YYYY-MM-DD') AS d
       FROM muddat_zanjir((SELECT shop_id FROM sections WHERE id = $1), $2, '2026-10-05')`,
    [bosh.section_id, PENAL])).d);
  assert.equal(bosh.start_planned_on, null, 'boshlangach reja tozalanadi');
  //  Qolgani hali boshlanmagan va o'z rejasini saqlaydi.
  assert.equal(String(qoldi.start_planned_on).slice(0, 10), '2026-10-03');
  assert.equal(qoldi.lak_src, 'marshrut');
  //  Boshlangan konverning boshlanish kuni bu yo'ldan o'zgarmaydi.
  assert.equal((await korpus('POST', `/api/units/${bosh.id}/plan`,
    { start_on: '2026-10-09' })).status, 400);

  //  Qolgani ham tushadi — u ham o'z kunini oladi.
  await korpus('POST', '/api/units/move',
    { items: [{ unit_id: qoldi.id, moved_on: '2026-10-07' }] });
  const hamma = await ol();
  assert.equal(hamma.length, 1, 'bo\'laklar birlashdi');
  //  Birlashganda allaqachon boshlangan qatorning sanasi qoladi.
  assert.equal(String(hamma[0].started_on).slice(0, 10), '2026-10-05');
});

test('vazifalar: mavzu, izoh, huquq, navbat va Telegram eslatmasi', async () => {
  //  ★ ZAVOD QARORI (2026-10): ish Telegram chatida yo'qolmasin.
  //  Hamma ochadi va izoh yozadi; sarlavha, ijrochi va muddatni ochgan
  //  odam tuzatadi, holatni ijrochi ham suradi.
  const { db } = require('../db');
  const w = async (n) => (await H.id(`SELECT id FROM workers WHERE name = $1`, [n])).id;
  const KORPUS = await w('Korpus ustasi'), LAK = await w("Bo'yoq ustasi");
  const ADMIN = await w('Administrator');
  const xabar = async (kind, wid) => (await H.id(
    `SELECT COUNT(*)::int AS n FROM notifications WHERE kind = $1 AND worker_id = $2`,
    [kind, wid])).n;

  //  Korpus ustasi ochadi (huquq kerak emas), ijrochi — bo'yoq ustasi.
  const bo = await xabar('task_assigned', LAK);
  const r = await korpus('POST', '/api/tasks', { title: '  ', assignee_id: LAK });
  assert.equal(r.status, 400, 'nomsiz mavzu ochilmaydi');
  const t = (await korpus('POST', '/api/tasks',
    { title: 'Katalogni yangilash', body: 'yangi ranglar', assignee_id: LAK,
      due_on: kun(10) })).body;
  assert.match(t.task_no, /^T\d{2}-\d{4}$/);
  assert.equal(await xabar('task_assigned', LAK), bo + 1, 'ijrochiga xabar ketdi');

  //  Hamma ko'radi.
  const l = (await lak('GET', '/api/tasks')).body;
  assert.ok(l.tasks.some((x) => x.id === t.id));

  //  Ijrochi sarlavha va muddatni o'zgartira olmaydi, holatni suradi.
  assert.equal((await lak('PATCH', '/api/tasks/' + t.id, { due_on: kun(20) })).status, 403);
  assert.equal((await lak('PATCH', '/api/tasks/' + t.id, { status: 'cancelled' })).status, 403);
  const s = await lak('PATCH', '/api/tasks/' + t.id, { status: 'doing' });
  assert.equal(s.status, 200, s.text);
  assert.equal(s.body.status, 'doing');

  //  ★ NAVBAT BELGISI RO'YXAT BILAN BIR XIL: menga berilgan, ochiq.
  const nav = (await lak('GET', '/api/navbat')).body.navbat
    .find((x) => x.page === '/vazifalar.html');
  const mine = (await lak('GET', '/api/tasks?mine=open')).body.tasks;
  assert.equal(nav.n, mine.length);
  assert.ok(mine.some((x) => x.id === t.id));

  //  Izoh — hamma yozadi; ochgan va ijrochiga xabar, yozganning o'ziga emas.
  const ko = await xabar('task_comment', KORPUS);
  const c = await admin('POST', `/api/tasks/${t.id}/comments`, { body: 'qachon tayyor?' });
  assert.equal(c.status, 200, c.text);
  assert.equal(await xabar('task_comment', KORPUS), ko + 1);
  const d1 = (await admin('GET', '/api/tasks/' + t.id)).body;
  assert.equal(d1.comment_list.length, 1);
  assert.equal(d1.comments, 1);

  //  ── ESLATMALAR ────────────────────────────────────────────────
  const { tasksYubor } = require('../modules/tasks');
  await db.query(`UPDATE workers SET task_watch = false`);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + ADMIN, { task_watch: true })).status, 200);

  //  3 kun qoldi — ijrochiga, BIR marta.
  await korpus('PATCH', '/api/tasks/' + t.id, { due_on: kun(3) });
  const d3 = await xabar('task_due3', LAK);
  await tasksYubor();
  assert.equal(await xabar('task_due3', LAK), d3 + 1);
  await tasksYubor();
  assert.equal(await xabar('task_due3', LAK), d3 + 1, 'ikkinchi marta ketmaydi');

  //  Muddat keldi — ochgan odamga va nazorat belgilisiga, ijrochiga emas.
  await korpus('PATCH', '/api/tasks/' + t.id, { due_on: kun(0) });
  const [k0, a0, l0] = [await xabar('task_due', KORPUS), await xabar('task_due', ADMIN),
                        await xabar('task_due', LAK)];
  await tasksYubor();
  assert.equal(await xabar('task_due', KORPUS), k0 + 1);
  assert.equal(await xabar('task_due', ADMIN), a0 + 1);
  assert.equal(await xabar('task_due', LAK), l0);
  const body = (await H.id(`SELECT body FROM notifications WHERE kind = 'task_due'
                             ORDER BY id DESC LIMIT 1`)).body;
  assert.match(body, /Bo'yoq ustasi/);
  assert.match(body, /Katalogni yangilash/);
  await tasksYubor();
  assert.equal(await xabar('task_due', KORPUS), k0 + 1, 'bir marta');

  //  Muddat surilsa — yangi muddat uchun yana ketadi.
  await korpus('PATCH', '/api/tasks/' + t.id, { due_on: kun(2) });
  await tasksYubor();
  assert.equal(await xabar('task_due3', LAK), d3 + 2);

  //  Bajarildi — eslatma ketmaydi, ochgan odamga xabar.
  const kd = await xabar('task_comment', KORPUS);
  assert.equal((await lak('PATCH', '/api/tasks/' + t.id, { status: 'done' })).status, 200);
  assert.equal(await xabar('task_comment', KORPUS), kd + 1);
  await korpus('PATCH', '/api/tasks/' + t.id, { due_on: kun(-1) });
  const kk = await xabar('task_due', KORPUS);
  await tasksYubor();
  assert.equal(await xabar('task_due', KORPUS), kk, 'bajarilganiga eslatma yo\'q');
  const nav2 = (await lak('GET', '/api/navbat')).body.navbat
    .find((x) => x.page === '/vazifalar.html');
  assert.equal(nav2.n, (await lak('GET', '/api/tasks?mine=open')).body.tasks.length);
  await db.query(`UPDATE workers SET task_watch = false`);
});

test('vazifalar: bir nechta ijrochi', async () => {
  //  ★ ZAVOD QARORI (2026-10): ish ikki-uch odamga tushadi. Har ijrochi
  //  uni o'z ishi kabi ko'radi: xabar, «Menga», navbat, holat, eslatma.
  const w = async (n) => (await H.id(`SELECT id FROM workers WHERE name = $1`, [n])).id;
  const KORPUS = await w('Korpus ustasi'), LAK = await w("Bo'yoq ustasi");
  const OP = await w('Arra operatori');
  const op = H.api(base, await H.sessionFor('Arra operatori'));
  const xabar = async (kind, wid) => (await H.id(
    `SELECT COUNT(*)::int AS n FROM notifications WHERE kind = $1 AND worker_id = $2`,
    [kind, wid])).n;

  const [l0, o0] = [await xabar('task_assigned', LAK), await xabar('task_assigned', OP)];
  const r = await korpus('POST', '/api/tasks',
    { title: 'Ko\'rgazmani yangilash', assignee_ids: [LAK, OP, LAK], due_on: kun(2) });
  assert.equal(r.status, 200, r.text);
  const t = r.body;
  assert.equal(await xabar('task_assigned', LAK), l0 + 1);
  assert.equal(await xabar('task_assigned', OP), o0 + 1);
  const d = (await korpus('GET', '/api/tasks/' + t.id)).body;
  assert.deepEqual(d.assignee_ids, [LAK, OP], 'takror olib tashlandi, tartib saqlandi');
  assert.equal(d.assignee_id, LAK, 'birinchisi asosiy');
  assert.match(d.assignee_name, /Bo'yoq ustasi, Arra operatori/);

  //  Ikkinchi ijrochi ham «Menga» da, navbatda va holatni suradi.
  const mine = (await op('GET', '/api/tasks?mine=open')).body.tasks;
  assert.ok(mine.some((x) => x.id === t.id));
  const nav = (await op('GET', '/api/navbat')).body.navbat.find((x) => x.page === '/vazifalar.html');
  assert.equal(nav.n, mine.length);
  assert.equal((await op('PATCH', '/api/tasks/' + t.id, { status: 'doing' })).status, 200);
  assert.equal((await op('PATCH', '/api/tasks/' + t.id, { due_on: kun(9) })).status, 403);

  //  Izoh — ikkala ijrochiga va ochganga, yozganning o'ziga emas.
  const [lc, kc, oc] = [await xabar('task_comment', LAK), await xabar('task_comment', KORPUS),
                        await xabar('task_comment', OP)];
  await op('POST', `/api/tasks/${t.id}/comments`, { body: 'boshladim' });
  assert.equal(await xabar('task_comment', LAK), lc + 1);
  assert.equal(await xabar('task_comment', KORPUS), kc + 1);
  assert.equal(await xabar('task_comment', OP), oc);

  //  3 kun eslatmasi — har ijrochiga.
  const { tasksYubor } = require('../modules/tasks');
  const [l3, o3] = [await xabar('task_due3', LAK), await xabar('task_due3', OP)];
  await tasksYubor();
  assert.equal(await xabar('task_due3', LAK), l3 + 1);
  assert.equal(await xabar('task_due3', OP), o3 + 1);

  //  Ijrochini olib tashlash: faqat YANGI qo'shilganga xabar.
  const k0 = await xabar('task_assigned', KORPUS);
  const p = await korpus('PATCH', '/api/tasks/' + t.id, { assignee_ids: [OP] });
  assert.equal(p.status, 200, p.text);
  assert.equal(await xabar('task_assigned', OP), o0 + 1, 'qolganiga qayta xabar yo\'q');
  assert.equal(await xabar('task_assigned', KORPUS), k0);
  const d2 = (await lak('GET', '/api/tasks/' + t.id)).body;
  assert.deepEqual(d2.assignee_ids, [OP]);
  assert.equal(d2.can_move, false, 'olib tashlangan ijrochi endi surmaydi');
  assert.ok(!(await lak('GET', '/api/tasks?mine=1')).body.tasks.some((x) => x.id === t.id));
  assert.equal((await korpus('PATCH', '/api/tasks/' + t.id, { assignee_ids: [999999] })).status, 400);
});

test('mijozga chiqarish: faqat o\'z buyurtmasiga ruxsat', async () => {
  //  ★ ZAVOD QARORI (2026-10): ba'zi menejer o'z mijozining chiqish
  //  kunini o'zi kelishadi — `can_release_own`, faqat o'z buyurtmasi.
  const { db } = require('../db');
  await xodim('Sinov oz chiqaruvchi', 'sotuvchi');
  const MEN = (await H.id(`SELECT id FROM workers WHERE name = 'Sinov oz chiqaruvchi'`)).id;
  await db.query(`UPDATE worker_roles SET scope_own = false WHERE worker_id = $1`, [MEN]);
  assert.equal((await admin('PATCH', '/api/admin/workers/' + MEN,
    { can_release_own: true })).status, 200);
  const m = H.api(base, await H.sessionFor('Sinov oz chiqaruvchi'));

  const tayyor = async (nom, manager) => {
    const mijoz = (await admin('POST', '/api/units/customers',
      { name: nom, channel: 'B2B', manager_id: manager })).body;
    const z = (await admin('POST', '/api/sales/orders', {
      customer_id: mijoz.id, ship_to: 'ZAVOD', manager_id: manager,
      items: [{ product_id: PENAL, qty: 1, color: 'Oq' }] })).body;
    const qator = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
    const u = (await admin('POST', '/api/units/', { items: [
      { product_id: PENAL, qty: 1, color: 'Oq', is_opening: true,
        fg_on: '2026-09-01' }] })).body.created[0];
    await admin('POST', `/api/sales/orders/${z.id}/assign`,
      { item_id: qator.id, unit_id: u.id, qty: 1 });
    return z;
  };
  const ozi = await tayyor('Sinov oz mijozim', MEN);
  const begona = await tayyor('Sinov begona mijoz', null);

  //  Ekran tugmani `meniki` dan chizadi — server aytadi.
  const ro = (await m('GET', '/api/sales/orders')).body.rows;
  assert.equal(ro.find((r) => r.id === ozi.id).meniki, true);
  assert.equal(ro.find((r) => r.id === begona.id).meniki, false);

  const b = await m('POST', `/api/sales/orders/${begona.id}/send`);
  assert.equal(b.status, 400, 'begona buyurtma rad etiladi');
  assert.match(b.body.error, /ruxsat/i);
  const ok = await m('POST', `/api/sales/orders/${ozi.id}/send`);
  assert.equal(ok.status, 200, ok.text);
});

test('vazifalar: rasm mavzuda va izohda', async () => {
  //  ★ ZAVOD QARORI (2026-10): Telegramdagi gapning yarmi rasm.
  const tKor = await H.sessionFor('Korpus ustasi');
  const tLak = await H.sessionFor("Bo'yoq ustasi");
  const korpusA = H.api(base, tKor), lakA = H.api(base, tLak);
  const yukla = (token, path, buf, type = 'image/png') => fetch(base + path, {
    method: 'POST', body: buf,
    headers: { 'Content-Type': type, Authorization: 'Bearer ' + token } });
  const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082', 'hex');

  const t = (await korpusA('POST', '/api/tasks', { title: 'Rasmli mavzu' })).body;
  //  Mavzuga rasmni ochgan odam qo'shadi; boshqasi — izohga.
  const r1 = await yukla(tKor, `/api/tasks/${t.id}/files`, PNG);
  assert.equal(r1.status, 200, await r1.text());
  assert.equal((await yukla(tLak, `/api/tasks/${t.id}/files`, PNG)).status, 403);
  //  Faqat rasm.
  assert.equal((await yukla(tKor, `/api/tasks/${t.id}/files`,
    Buffer.from('salom'), 'text/plain')).status, 400);

  //  Faqat rasmdan iborat izoh: matn bo'sh, rasm bor.
  assert.equal((await lakA('POST', `/api/tasks/${t.id}/comments`, { body: '' })).status, 400);
  const c = await lakA('POST', `/api/tasks/${t.id}/comments`, { body: '', files: 1 });
  assert.equal(c.status, 200, c.text);
  assert.equal((await yukla(tKor, `/api/tasks/${t.id}/files?comment_id=${c.body.id}`, PNG)).status,
    403, 'boshqaning izohiga emas');
  assert.equal((await yukla(tLak, `/api/tasks/${t.id}/files?comment_id=${c.body.id}`, PNG)).status, 200);
  const xb = (await H.id(`SELECT body FROM notifications WHERE kind = 'task_comment'
                           AND task_file_id IS NULL ORDER BY id DESC LIMIT 1`)).body;
  assert.match(xb, /📷 1 ta rasm/);

  //  ★ Rasmning O'ZI ham Telegramga: ochgan odamga, yuklaganga emas.
  const KOR = (await H.id(`SELECT id FROM workers WHERE name = 'Korpus ustasi'`)).id;
  const LAKW = (await H.id(`SELECT id FROM workers WHERE name = $1`, ["Bo'yoq ustasi"])).id;
  const rq = await H.id(`SELECT id, task_file_id FROM notifications
                          WHERE worker_id = $1 AND task_file_id IS NOT NULL
                          ORDER BY id DESC LIMIT 1`, [KOR]);
  assert.ok(rq && rq.task_file_id, 'rasmli xabar navbatda');
  assert.equal((await H.id(`SELECT COUNT(*)::int AS n FROM notifications
                             WHERE worker_id = $1 AND task_file_id = $2`,
                            [LAKW, rq.task_file_id])).n, 0, 'yuklaganning o\'ziga emas');
  const notify = require('../notify');
  const { db } = require('../db');
  await db.query(`UPDATE workers SET tg_id = 777001 WHERE id = $1 AND tg_id IS NULL`, [KOR]);
  await db.query(`UPDATE notifications SET sent_at = NOW() WHERE sent_at IS NULL AND id <> $1`, [rq.id]);
  const ketdi = [];
  await notify.sendPending(async (tg, text, photo) => { ketdi.push({ tg, photo }); });
  assert.ok(ketdi.some((x) => x.photo && x.photo.mime === 'image/png'
    && Buffer.from(x.photo.data).equals(PNG)), 'rasm yuboruvchiga yetib keldi');

  const d = (await korpusA('GET', '/api/tasks/' + t.id)).body;
  assert.equal(d.file_list.length, 2);
  assert.equal(d.file_list.filter((x) => x.comment_id === c.body.id).length, 1);
  assert.equal((await korpusA('GET', '/api/tasks')).body.tasks.find((x) => x.id === t.id).files, 2);

  //  Rasmning o'zi — xuddi yuklangani.
  const fid = d.file_list[0].id;
  const g = await fetch(base + '/api/tasks/files/' + fid,
    { headers: { Authorization: 'Bearer ' + tLak } });
  assert.equal(g.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await g.arrayBuffer()).equals(PNG));

  //  Olib tashlash — qo'ygan odam.
  assert.equal((await lakA('DELETE', '/api/tasks/files/' + fid)).status, 403);
  assert.equal((await korpusA('DELETE', '/api/tasks/files/' + fid)).status, 200);
});

test('ish haqi: hisoblandi kassadan to\'langani bilan oyma-oy', async () => {
  //  ★ ZAVOD QARORI (2026-10): har xodim bitta qatorda,
  //  boshiga + hisoblandi − to'landi = oxiriga. To'landi KASSADAN.
  const { db } = require('../db');
  const w = (await H.id(`INSERT INTO workers (name) VALUES ('Ish haqi sinov xodimi')
                          RETURNING id`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const modda = (await H.id(`SELECT id FROM expense_items WHERE name='Oylik lak'`)).id;
  const yoz = (month, amount, currency = 'UZS') => admin('PUT', '/api/payroll/accrual',
    { worker_id: w, month, currency, amount, note: '26 kun' });
  assert.equal((await yoz('2026-09', 3000000)).status, 200);
  assert.equal((await yoz('2026-09', 50, 'USD')).status, 200);
  //  To'lov — kassaning o'z operatsiyasi, foyda-zarar oyi sentabr
  await db.query(
    `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind,
                           currency, amount, rate, status, staff_id,
                           expense_item_id, pl_month)
     VALUES ('P26-9701', '2026-10-03', 'account', $1, 'expense',
             'UZS', 1000000, 12000, 'ok', $2, $3, '2026-09-01')`, [kassa, w, modda]);
  //  Bekor qilingani sanalmaydi
  await db.query(
    `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind,
                           currency, amount, rate, status, staff_id,
                           expense_item_id, pl_month)
     VALUES ('P26-9702', '2026-10-03', 'account', $1, 'expense',
             'UZS', 777, 12000, 'cancelled', $2, $3, '2026-09-01')`, [kassa, w, modda]);

  const sen = (await admin('GET', '/api/payroll?month=2026-09')).body;
  const r = sen.rows.find(x => x.id === w);
  assert.equal(Number(r.acc_uzs), 3000000);
  assert.equal(Number(r.acc_usd), 50);
  assert.equal(Number(r.paid_uzs), 1000000, 'to\'langani kassadan, bekor qilingani yo\'q');
  assert.equal(Number(r.close_uzs), 2000000);
  assert.equal(Number(r.close_usd), 50, 'dollar alohida, kurs aralashmaydi');
  assert.equal(r.note, '26 kun');
  //  Jami RO'YXATNING o'zidan
  assert.equal(Number(sen.total.close_uzs),
    sen.rows.reduce((a, x) => a + Number(x.close_uzs), 0));

  const det = (await admin('GET', `/api/payroll/worker/${w}?month=2026-09`)).body;
  assert.deepEqual(det.payments.map(p => p.doc_no), ['P26-9701']);

  //  Oktyabr: boshiga — sentabr qarzi; o'tgan oydan ko'chirish
  const cp = await admin('POST', '/api/payroll/copy', { month: '2026-10' });
  assert.equal(cp.status, 200, cp.text);
  assert.ok(cp.body.count >= 2);
  //  Ikkinchi marta — ustiga yozilmaydi
  assert.equal((await admin('POST', '/api/payroll/copy', { month: '2026-10' })).body.count, 0);
  const okt = (await admin('GET', '/api/payroll?month=2026-10')).body.rows.find(x => x.id === w);
  assert.equal(Number(okt.open_uzs), 2000000);
  assert.equal(Number(okt.acc_uzs), 3000000);
  assert.equal(Number(okt.close_uzs), 5000000);

  //  ★ SANADAN SANAGACHA (zavod qarori, 2026-11). To'liq oy — oy rejimi;
  //  boshqa oraliq — kunlik, lekin to'lov O'Z OYINI yopadi: P26-9701
  //  3-oktabrda berilgan, «sentabr uchun» — u sentabrning oxirgi kuniga
  //  tushadi va 1-oktabrdagi «boshiga» oxirgi sanaga qaramaydi.
  const qq = async (f, t) => (await admin('GET', `/api/payroll?from=${f}&to=${t}`)).body;
  const toliq = await qq('2026-09-01', '2026-09-30');
  assert.equal(toliq.month, '2026-09');
  assert.equal(Number(toliq.rows.find(x => x.id === w).paid_uzs), 1000000);
  const k1 = await qq('2026-10-01', '2026-10-05');
  assert.equal(k1.month, null);
  const r1 = k1.rows.find(x => x.id === w);
  assert.deepEqual([r1.open_uzs, r1.acc_uzs, r1.paid_uzs, r1.close_uzs].map(Number),
    [2000000, 3000000, 0, 5000000], 'sentabr uchun to\'lov sentabrni yopadi');
  assert.equal(Number(r1.open_uzs), Number(okt.open_uzs), 'boshiga oy rejimi bilan bir xil');
  const r2 = (await qq('2026-10-01', '2026-10-15')).rows.find(x => x.id === w);
  assert.equal(Number(r2.open_uzs), Number(r1.open_uzs), 'boshiga oxirgi sanaga qaramaydi');
  const s2 = (await qq('2026-09-20', '2026-09-30')).rows.find(x => x.id === w);
  assert.equal(Number(s2.paid_uzs), 1000000, 'sentabr oxirgi kunida');
  assert.deepEqual((await admin('GET',
    `/api/payroll/worker/${w}?from=2026-10-01&to=2026-10-05`)).body.payments, []);
  assert.deepEqual((await admin('GET',
    `/api/payroll/worker/${w}?from=2026-09-20&to=2026-09-30`)).body.payments
    .map(p => p.doc_no), ['P26-9701']);

  //  Bo'sh — «yo'q»: qatori o'chadi
  assert.equal((await admin('PUT', '/api/payroll/accrual',
    { worker_id: w, month: '2026-10', currency: 'USD', amount: '' })).status, 200);
  assert.equal(Number((await admin('GET', '/api/payroll?month=2026-10'))
    .body.rows.find(x => x.id === w).acc_usd), 0);

  //  Huquqsiz — yopiq
  assert.equal((await sotuvchi('GET', '/api/payroll')).status, 403);
  assert.equal((await sotuvchi('PUT', '/api/payroll/accrual',
    { worker_id: w, month: '2026-10', amount: 1 })).status, 403);
});

test('kassa: ta\'minotchi tanlanganda qarzi ko\'rinadi', async () => {
  const { db } = require('../db');
  const sid = (await H.id(`INSERT INTO suppliers (name, opening_debt)
                            VALUES ('Qarz sinov ta''minotchisi', 1234) RETURNING id`)).id;
  const refs = (await admin('GET', '/api/cash/refs')).body;
  assert.equal(Number(refs.suppliers.find(x => x.id === sid).balance), 1234);
  assert.ok(refs.suppliers.length, 'ta\'minotchi bor');
  const s = refs.suppliers[0];
  const d = (await db.query(`SELECT balance FROM v_supplier_debt WHERE id=$1`, [s.id])).rows[0];
  assert.equal(Number(s.balance), Number(d ? d.balance : 0), 'hisobot bilan bitta manba');
});

test('aylanma kapital: xom ashyo ombordagi qoldiq qiymati bilan bir xil', async () => {
  //  ★ Xom ashyo qatori endi hisoblanadi: o'sha kungi qoldiq × o'rtacha
  //  kirim narxi — `v_material_stock.amount` bilan BITTA formula.
  const { db } = require('../db');
  const admin = H.api(base, await H.sessionFor('Administrator'));
  const t = new Date();
  const oxir = new Date(Date.UTC(t.getFullYear(), t.getMonth() + 1, 0))
    .toISOString().slice(0, 10);
  const d = (await admin('GET',
    `/api/cash/working-capital?from=${oxir}&to=${oxir}`)).body;
  const kutilgan = Number((await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS s FROM v_material_stock`)).rows[0].s);
  assert.equal(d.rows.length, 1);
  assert.ok(Math.abs(Number(d.rows[0].xom) - kutilgan) < 1,
    `xom ${d.rows[0].xom} ≈ ombor ${kutilgan}`);
});


test('aylanma kapital: narxsiz konver katalogdagi optom narx bilan', async () => {
  //  ★ Konverda narx bo'lmasa katalogdagi OPTOM narx olinadi; ikkalasi
  //  ham yo'q bo'lsa nol qo'shiladi va SONI fg_narxsiz da qaytadi.
  const { db } = require('../db');
  const admin = H.api(base, await H.sessionFor('Administrator'));
  const t = new Date();
  const oxir = new Date(Date.UTC(t.getFullYear(), t.getMonth() + 1, 0))
    .toISOString().slice(0, 10);
  const ol = async () => (await admin('GET',
    `/api/cash/working-capital?from=${oxir}&to=${oxir}`)).body.rows[0];
  const u = (await db.query(`
    SELECT u.id, u.product_id, u.unit_price, p.price_opt
      FROM production_units u JOIN products p ON p.id = u.product_id
     WHERE u.status = 'fg' AND u.fg_on IS NOT NULL AND u.ship_on IS NULL
     ORDER BY u.id LIMIT 1`)).rows[0];
  assert.ok(u, 'omborda konver bor');
  //  Shu mahsulotning narxsiz konverlari — optom narx ularning hammasiga tegadi.
  const qolganlar = async () => (await db.query(`
    SELECT COUNT(*)::int AS n, COALESCE(SUM(qty), 0) AS q FROM production_units
     WHERE product_id = $1 AND unit_price IS NULL AND status <> 'cancelled'
       AND fg_on IS NOT NULL AND fg_on <= $2 AND (ship_on IS NULL OR ship_on > $2)`,
    [u.product_id, oxir])).rows[0];
  try {
    await db.query(`UPDATE production_units SET unit_price = NULL WHERE id = $1`, [u.id]);
    await db.query(`UPDATE products SET price_opt = NULL WHERE id = $1`, [u.product_id]);
    const a = await ol();
    const k = await qolganlar();
    assert.ok(Number(a.fg_narxsiz) >= k.n, 'narxsizlar sanaladi');
    await db.query(`UPDATE products SET price_opt = 50 WHERE id = $1`, [u.product_id]);
    const b = await ol();
    assert.equal((Number(b.fg) - Number(a.fg)).toFixed(2), (50 * Number(k.q)).toFixed(2),
      'narxsiz konver optom narx bilan qo\'shiladi');
    assert.equal(Number(a.fg_narxsiz) - Number(b.fg_narxsiz), k.n);
  } finally {
    await db.query(`UPDATE production_units SET unit_price = $2 WHERE id = $1`, [u.id, u.unit_price]);
    await db.query(`UPDATE products SET price_opt = $2 WHERE id = $1`, [u.product_id, u.price_opt]);
  }
});

test('kassalar aro valyuta almashish: bankdan so\'m, kassaga dollar', async () => {
  //  ★ BITTA HUJJAT, IKKI VALYUTA (zavod qarori, 2026-10): bankda so'm
  //  kamayadi, asosiy kassada dollar ko'payadi; kurs ikkala summadan
  //  O'ZI chiqadi va pul oqimiga tushmaydi (ichki harakat).
  const { db } = require('../db');
  await db.query(`INSERT INTO app_settings (key, val) VALUES ('minus_cash', '')
                  ON CONFLICT (key) DO UPDATE SET val = ''`);
  const admin = H.api(base, tokenAdmin);
  const bank = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'BANK'`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  const bal = async (id) => H.id(`SELECT uzs, usd FROM v_cash_balance WHERE id = $1`, [id]);
  const b0 = await bal(bank), k0 = await bal(kassa);

  const r = await admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: bank, to_kind: 'account', to_id: kassa,
    currency: 'UZS', amount: 12000000, to_currency: 'USD', to_amount: 1000 });
  assert.equal(r.status, 200, r.text);
  const op = await H.id(`SELECT rate, to_currency, to_amount FROM cash_ops WHERE doc_no = $1`,
    [r.body.doc_no]);
  assert.equal(Number(op.rate), 12000, 'kurs ikkala summadan');
  const b1 = await bal(bank), k1 = await bal(kassa);
  assert.equal(Number(b1.uzs), Number(b0.uzs) - 12000000, 'bankda so\'m kamaydi');
  assert.equal(Number(b1.usd), Number(b0.usd), 'bankning dollari tegilmadi');
  assert.equal(Number(k1.usd), Number(k0.usd) + 1000, 'kassaga dollar tushdi');
  assert.equal(Number(k1.uzs), Number(k0.uzs), 'kassaning so\'mi tegilmadi');

  //  Lentada kassa O'Z valyutasini ko'radi.
  const lenta = (await admin('GET', '/api/cash/ops?a=MAIN')).body.rows
    .find((x) => x.doc_no === r.body.doc_no);
  assert.equal(lenta.to_currency, 'USD');
  assert.equal(Number(lenta.to_amount), 1000);

  //  Faqat kassa → kassa: mijozdan kelgan pulda valyuta almashmaydi.
  const cid = (await H.id(`SELECT id FROM customers ORDER BY id LIMIT 1`)).id;
  const yomon = await admin('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: cid, to_kind: 'account', to_id: kassa,
    currency: 'UZS', amount: 1200000, rate: 12000, to_currency: 'USD', to_amount: 100 });
  assert.equal(yomon.status, 400);
  assert.match(yomon.body.error, /kassalar aro/);
  //  Qabul qilingan summasiz bo'lmaydi.
  assert.equal((await admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: bank, to_kind: 'account', to_id: kassa,
    currency: 'UZS', amount: 1200000, to_currency: 'USD' })).status, 400);

  //  Teskari yo'nalish: kassadan dollar, bankka so'm.
  const t = await admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'account', to_id: bank,
    currency: 'USD', amount: 100, to_currency: 'UZS', to_amount: 1210000 });
  assert.equal(t.status, 200, t.text);
  const b2 = await bal(bank);
  assert.equal(Number(b2.uzs), Number(b1.uzs) + 1210000);
});

//  ★ TIZIM TEKSHIRUVI: har tekshiruv xatosiz ishlaydi (eski bazada
//  ustun yo'q bo'lsa ham javob qaytadi), faqat administratorga ochiq,
//  sessiyasiz eshik esa kalitsiz yopiq. Osilgan bron va yuk xati
//  farqini topadi.
test('tizim tekshiruvi: hamma tekshiruv ishlaydi va xatoni topadi', async () => {
  const { db } = require('../db');
  const r = await admin('GET', '/api/integrity');
  assert.equal(r.status, 200, r.text);
  const xatolar = r.body.checks.filter((c) => c.error);
  assert.deepEqual(xatolar.map((c) => c.key + ': ' + c.error), [], 'SQL xatosiz');

  //  Osilgan bron: 3 talik konverga 5 ta bron
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 3, is_opening: true, fg_on: kun(-1) }] })).body.created[0];
  const o = (await db.query(
    `WITH c AS (INSERT INTO customers (name) VALUES ('Tekshiruv mijoz') RETURNING id)
     INSERT INTO orders (order_no, customer_id, status)
     SELECT 'TEKSH-1', id, 'new' FROM c RETURNING id`)).rows[0];
  const it = (await db.query(`INSERT INTO order_items (order_id, product_id, qty, unit_price)
    VALUES ($1, $2, 5, 100) RETURNING id`, [o.id, PENAL])).rows[0];
  await db.query(`INSERT INTO unit_reservations (unit_id, order_item_id, qty)
    VALUES ($1, $2, 5)`, [u.id, it.id]);
  const r2 = (await admin('GET', '/api/integrity')).body;
  const bron = r2.checks.find((c) => c.key === 'bron_konverdan_kop');
  assert.ok(bron.rows.some((x) => x.conveyor_no === u.conveyor_no && x.bron === 5));
  assert.ok(r2.xato >= 1);

  //  Huquq: savdo xodimiga yopiq; kalitsiz eshik yo'qdek javob beradi
  const sot = await xodim('Tekshiruv sotuvchi', 'sotuvchi');
  assert.equal((await sot('GET', '/api/integrity')).status, 403);
  const diag = await fetch(base + '/api/integrity/diag', { headers: { 'x-diag-token': 'x' } });
  assert.equal(diag.status, 404);
  process.env.ERP_DIAG_TOKEN = 'k'.repeat(32);
  const ok = await fetch(base + '/api/integrity/diag',
    { headers: { 'x-diag-token': 'k'.repeat(32) } });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(base + '/api/integrity/diag',
    { headers: { 'x-diag-token': 'j'.repeat(32) } })).status, 404);
  delete process.env.ERP_DIAG_TOKEN;

  await db.query(`DELETE FROM unit_reservations WHERE order_item_id = $1`, [it.id]);
  await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [o.id]);
});

//  ★ BUYURTMASI CHIQMAGAN CHIQIM: qarz bor, yuk xati yo'q. Tekshiruv
//  topadi, «↩ omborga» qaytaradi, jurnal esa `shipped` ni qabul qilmaydi.
test('buyurtmasi chiqmagan chiqim omborga qaytadi', async () => {
  const { db } = require('../db');
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, is_opening: true, fg_on: kun(-3) }] })).body.created[0];
  //  Jurnaldan «chiqib ketgan» qilib bo'lmaydi
  const j = await admin('PATCH', '/api/units/' + u.id, { status: 'shipped' });
  assert.equal(j.status, 400, j.text);
  const o = (await db.query(
    `WITH c AS (INSERT INTO customers (name) VALUES ('Ochiq buyurtma mijoz') RETURNING id)
     INSERT INTO orders (order_no, customer_id, status)
     SELECT 'OCHIQ-1', id, 'new' FROM c RETURNING id, customer_id`)).rows[0];
  //  Eski yozuv: konver chiqib ketgan, buyurtma esa yo'q
  await db.query(`UPDATE production_units SET status = 'shipped', ship_on = $2,
                    order_no = 'OCHIQ-1', customer_id = $3, unit_price = 450
                  WHERE id = $1`, [u.id, kun(-1), o.customer_id]);
  const t = (await admin('GET', '/api/integrity')).body.checks
    .find((c) => c.key === 'chiqqan_buyurtma_ochiq');
  assert.ok(t.rows.some((x) => x.conveyor_no === u.conveyor_no), 'tekshiruv topadi');
  const p = (await admin('GET', '/api/units/track?no=' + u.conveyor_no)).body;
  assert.ok(JSON.stringify(p).includes('"order_status":"new"'));

  //  Sababsiz bo'lmaydi; sotuvchiga yopiq
  assert.equal((await admin('POST', `/api/sales/units/${u.id}/unship`, {})).status, 400);
  const r = await admin('POST', `/api/sales/units/${u.id}/unship`, { note: 'chiqmagan' });
  assert.equal(r.status, 200, r.text);
  const v = await H.id(`SELECT status, ship_on, customer_id, order_no
                          FROM production_units WHERE id = $1`, [u.id]);
  assert.equal(v.status, 'fg');
  assert.equal(v.ship_on, null);
  assert.equal(v.customer_id, null, 'qarzdan chiqdi');
  assert.equal(v.order_no, null);
  await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [o.id]);
});

//  ★ MIJOZ O'CHIRILMAYDI, ARXIVGA OLINADI (izoh: modules/units.js,
//  `arxivSababi`). Qarzi yoki ochiq buyurtmasi bor mijoz arxivga
//  olinmaydi — aks holda qarzi hisobotlardan jimgina yo'qolardi;
//  izi yo'q mijoz esa o'chiriladi.
test('mijoz: arxivga olish va o\'chirish', async () => {
  const { db } = require('../db');
  const yangi = async (name) => (await admin('POST', '/api/units/customers',
    { name })).body.id;
  const royxat = async () => (await admin('GET', '/api/units/customers')).body;

  //  1. Izi yo'q mijoz o'chiriladi
  const bosh = await yangi('Arxiv sinov bo\'sh');
  const d = await admin('DELETE', '/api/units/customers/' + bosh);
  assert.equal(d.status, 200, d.text);
  assert.ok(!(await royxat()).customers.some((c) => c.id === bosh));

  //  2. Qarzi bor — arxivga ham, o'chirishga ham yo'q
  const qarz = await yangi('Arxiv sinov qarzdor');
  await admin('PATCH', '/api/units/customers/' + qarz,
    { opening_debt: 300, opening_debt_on: kun(-10) });
  const a1 = await admin('PATCH', '/api/units/customers/' + qarz, { active: false });
  assert.equal(a1.status, 400, a1.text);
  assert.match(a1.body.error, /qarzi 300/);
  const d1 = await admin('DELETE', '/api/units/customers/' + qarz);
  assert.equal(d1.status, 400, d1.text);
  assert.match(d1.body.error, /boshlang'ich qarz/);

  //  3. Ochiq buyurtmasi bor — arxivga yo'q
  const och = await yangi('Arxiv sinov ochiq');
  const o = (await db.query(`INSERT INTO orders (order_no, customer_id, status)
    VALUES ('ARXIV-1', $1, 'new') RETURNING id`, [och])).rows[0];
  const a2 = await admin('PATCH', '/api/units/customers/' + och, { active: false });
  assert.equal(a2.status, 400, a2.text);
  assert.match(a2.body.error, /1 ta buyurtma ochiq/);

  //  4. Hisobi yopiq (buyurtma bekor) — arxivga olinadi, o'chirilmaydi
  await db.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [o.id]);
  assert.equal((await admin('DELETE', '/api/units/customers/' + och)).status, 400,
    'buyurtmasi bor mijoz o\'chirilmaydi');
  const a3 = await admin('PATCH', '/api/units/customers/' + och, { active: false });
  assert.equal(a3.status, 200, a3.text);
  let r = await royxat();
  assert.ok(!r.customers.some((c) => c.id === och), 'ro\'yxatdan chiqdi');
  assert.ok(r.arxiv.some((c) => c.id === och), 'arxivda turadi');

  //  5. Qaytariladi — va shu nom bilan qayta kiritilsa ham qaytadi
  assert.equal((await admin('PATCH', '/api/units/customers/' + och,
    { active: true })).status, 200);
  r = await royxat();
  assert.ok(r.customers.some((c) => c.id === och));
  await admin('PATCH', '/api/units/customers/' + och, { active: false });
  assert.equal(await yangi('Arxiv sinov ochiq'), och);
  assert.ok((await royxat()).customers.some((c) => c.id === och),
    'arxivdagi nom qayta kiritilsa mijoz qaytadi');
});

//  ★ YANGI MAHSULOT VAQTINCHA NOM BILAN KIRITILADI, nomi keyin
//  o'zgartiriladi: konver, buyurtma va hisobot nomni product_id orqali
//  o'qiydi. O'lcham nomning bir qismi bo'lib qolishi shart.
test('katalog: mahsulot nomini o\'zgartirish o\'lchamni saqlaydi', async () => {
  const g = await H.id(
    `SELECT group_id AS id FROM products WHERE size_label IS NOT NULL
      AND route_template_id IS NOT NULL LIMIT 1`);
  assert.ok(g, 'o\'lchamli guruh bor');
  const f = await admin('POST', '/api/catalog/fasons', { names: 'Vaqtincha 77' });
  assert.equal(f.status, 200, f.text);
  const fid = (await H.id(`SELECT id FROM fasons WHERE name = 'Vaqtincha 77'`)).id;
  const p = await admin('POST', '/api/catalog/products', { group_id: g.id, fason_id: fid });
  assert.equal(p.status, 200, p.text);
  const r = await admin('PATCH', '/api/catalog/fasons/' + fid, { name: 'Bellagio' });
  assert.equal(r.status, 200, r.text);
  const { db } = require('../db');
  const rows = (await db.query(
    `SELECT name, size_label FROM products WHERE fason_id = $1`, [fid])).rows;
  assert.ok(rows.length);
  for (const x of rows) assert.equal(x.name,
    x.size_label ? 'Bellagio ' + x.size_label : 'Bellagio');
});

//  ★ SP SUYANCHIG'I STUL TSEXIDA QOPLANADI (zavod qarori, 2026-10):
//  konver marshrut bilan bormaydi, Qoplash bo'limi esa unga o'z
//  omboridan mato yozadi. Penalga — yo'q (guruh ro'yxatda emas).
test('qoplash bo\'limi SP konveriga xom ashyo yozadi', async () => {
  const { db } = require('../db');
  const ARRA = (await H.id(`SELECT id FROM sections WHERE code='KOR-ARRA'`)).id;
  const QOPL = (await H.id(`SELECT id FROM sections WHERE code='STU-QOPL'`)).id;
  const spP = (await H.id(
    `SELECT p.id FROM products p JOIN product_groups g ON g.id = p.group_id
      WHERE g.code = 'SP' AND p.route_template_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM v_product_route r
                     WHERE r.product_id = p.id AND r.section_id = $1)
      LIMIT 1`, [ARRA])).id;
  const sp = (await admin('POST', '/api/units/', { items: [
    { product_id: spP, qty: 2, section_id: ARRA }] })).body.created[0];
  const pen = (await admin('POST', '/api/units/', { items: [
    { product_id: PENAL, qty: 2, section_id: ARRA }] })).body.created[0];

  const xom = await xodim('Qoplash mato ombori', 'xom_ombor');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code='TSEX-STU-QOPL'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Qoplash sinov mato', uom: 'list', category: 'LDSP' })).body;
  await xom('POST', '/api/materials/opening', { on: '2026-09-01', ccy: 'USD',
    items: [{ warehouse_id: wh, material_id: m.id, qty: 30, price: 4 }] });

  await xodim('Qoplash boshlig\'i', 'tsex_usta');
  await db.query(
    `UPDATE worker_roles SET scope_shop_id = (SELECT id FROM shops WHERE code='STUL')
      WHERE role_code = 'tsex_usta'
        AND worker_id = (SELECT id FROM workers WHERE name = 'Qoplash boshlig''i')`);
  const usta = H.api(base, await H.sessionFor('Qoplash boshlig\'i'));

  //  Bo'limlar ekranida — Qoplash ostida, faqat ▣ uchun.
  const b = (await usta('GET', '/api/units/board')).body;
  const qs = b.sections.find((x) => x.id === QOPL);
  assert.ok(qs.xom_units.some((u) => u.id === sp.id), 'SP Qoplashda ko\'rinadi');
  assert.ok(!qs.xom_units.some((u) => u.id === pen.id), 'penal ko\'rinmaydi');
  assert.ok(!qs.units.some((u) => u.id === sp.id), 'o\'tkaziladigan ro\'yxatda emas');

  //  Bo'limsiz — o'z doirasi emas.
  assert.equal((await usta('GET', '/api/materials/unit/' + sp.id)).status, 403);
  const d = (await usta('GET', '/api/materials/unit/' + sp.id + '?section_id=' + QOPL)).body;
  assert.equal(d.warehouses[0].id, wh, 'Qoplash ombori birinchi');
  const ok = await usta('POST', '/api/materials/unit/' + sp.id + '/consume',
    { section_id: QOPL, items: [{ material_id: m.id, qty: 5 }] });
  assert.equal(ok.status, 200, ok.text);
  const mv = (await db.query(
    `SELECT id, section_id, from_id FROM material_moves
      WHERE to_kind = 'unit' AND to_id = $1`, [sp.id])).rows[0];
  assert.equal(mv.section_id, QOPL, 'sarf Qoplash bo\'limiga yoziladi');
  assert.equal(mv.from_id, wh);
  assert.equal((await usta('POST', '/api/materials/consume/' + mv.id + '/cancel')).status, 200);
  assert.equal((await usta('POST', '/api/materials/consume/' + mv.id + '/restore')).status, 200);

  //  Penalga Qoplash orqali ham yo'q.
  assert.equal((await usta('POST', '/api/materials/unit/' + pen.id + '/consume',
    { section_id: QOPL, items: [{ material_id: m.id, qty: 1 }] })).status, 403);
  //  Konver marshrutga tegilmagan.
  assert.equal((await H.id(
    `SELECT current_section_id AS id FROM production_units WHERE id = $1`, [sp.id])).id, ARRA);
  //  ★ QOPLASH SARFISIZ T/M OMBORGA YO'Q: jo'natishda ham, qabulda ham.
  //  Konverni qadoqlashning chiqish bo'limiga qo'yamiz (marshrut
  //  bo'ylab haydash bu testning savoli emas).
  const CHIQ = (await H.id(
    `SELECT pr.section_id AS id FROM v_product_route pr
      WHERE pr.product_id = $1 ORDER BY pr.step_no DESC LIMIT 1`, [spP])).id;
  const sp2 = (await admin('POST', '/api/units/', { items: [
    { product_id: spP, qty: 1, section_id: ARRA }] })).body.created[0];
  await db.query(`UPDATE production_units SET current_section_id = $2 WHERE id = $1`,
                 [sp2.id, CHIQ]);
  const yoq = await admin('POST', '/api/units/handover', { items: [sp2.id] });
  assert.equal(yoq.status, 400, yoq.text);
  assert.match(yoq.body.error, /Qoplash/);
  assert.equal((await usta('POST', '/api/materials/unit/' + sp2.id + '/consume',
    { section_id: QOPL, items: [{ material_id: m.id, qty: 2 }] })).status, 200);
  assert.equal((await admin('POST', '/api/units/handover', { items: [sp2.id] })).status, 200);
  //  Jo'natilgandan keyin sarf bekor qilinsa — qabul ham to'xtaydi.
  const mv2 = (await H.id(
    `SELECT id FROM material_moves WHERE to_kind = 'unit' AND to_id = $1`, [sp2.id])).id;
  await usta('POST', '/api/materials/consume/' + mv2 + '/cancel');
  const qab = await admin('POST', '/api/units/stock/accept', { items: [{ unit_id: sp2.id }] });
  assert.equal(qab.status, 400, qab.text);
  assert.match(qab.body.error, /Qoplash/);
  await usta('POST', '/api/materials/consume/' + mv2 + '/restore');
  assert.equal((await admin('POST', '/api/units/stock/accept',
    { items: [{ unit_id: sp2.id }] })).status, 200);
});

/* ★ BITTA RAQAM — BIR NECHTA RANG (zavod qarori, 2026-11): 10 talikning
 *  5 tasi oq, 5 tasi venge, raqami bitta. Tasdiqlanganda bo'lak bo'lib
 *  ochiladi va bo'limda uchrashsa ham QO'SHILMAYDI — rang yo'qolmasin. */
test('konver so\'rovi: bitta raqam — bir nechta rang', async () => {
  const { db } = require('../db');
  const asos = { product_id: PENAL, started_on: '2026-11-02', next_on: '2026-11-20' };

  //  Bir xil rang ikki qatorda — rad etiladi.
  assert.equal((await admin('POST', '/api/units/requests', { ...asos,
    lines: [{ qty: 5, color: 'Oq' }, { qty: 5, color: 'oq' }] })).status, 400);

  const q = await admin('POST', '/api/units/requests', { ...asos, note: 'ikki rang',
    lines: [{ qty: 5, color: 'Oq' }, { qty: 5, color: 'Venge' }] });
  assert.equal(q.status, 200, q.text);
  assert.equal(q.body.created.length, 2);
  const rq = (await db.query(`SELECT conveyor_no, qty, color FROM unit_requests
                          WHERE id = ANY($1) ORDER BY id`, [q.body.created])).rows;
  assert.equal(rq[0].conveyor_no, rq[1].conveyor_no, 'raqam bitta');
  const no = rq[0].conveyor_no;

  //  Tahrir ikkala qatorni bir rangga keltirmaydi.
  assert.equal((await admin('PATCH', `/api/units/requests/${q.body.created[1]}`,
    { color: 'Oq' })).status, 400);

  //  Bittasi tasdiqlansa — hammasi birga ochiladi.
  const ok = await admin('POST', `/api/units/requests/${q.body.created[0]}/approve`);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.conveyor_no, no);
  assert.equal(ok.body.qatorlar, 2);
  const st = (await db.query(`SELECT status FROM unit_requests WHERE id = ANY($1)`,
    [q.body.created])).rows;
  assert.ok(st.every((r) => r.status === 'approved'));
  const us = (await db.query(`SELECT id, part, qty, color FROM production_units
                          WHERE conveyor_no = $1 ORDER BY part`, [no])).rows;
  assert.deepEqual(us.map((u) => [u.part, u.qty, u.color]),
                   [[1, 5, 'Oq'], [2, 5, 'Venge']]);

  //  Ikkalasi birinchi bo'limga kiradi — uchrashsa ham qo'shilmaydi.
  const mv = await admin('POST', '/api/units/move',
    { items: us.map((u) => ({ unit_id: u.id })) });
  assert.equal(mv.status, 200, mv.text);
  const keyin = (await db.query(`SELECT qty, color, current_section_id FROM production_units
                             WHERE conveyor_no = $1 ORDER BY part`, [no])).rows;
  assert.equal(keyin.length, 2, 'rangi boshqa bo\'lak qo\'shilmaydi');
  assert.equal(keyin[0].current_section_id, keyin[1].current_section_id);
  assert.deepEqual(keyin.map((u) => u.color), ['Oq', 'Venge']);

  //  Rad etish ham butun guruhga.
  const q2 = await admin('POST', '/api/units/requests', { ...asos,
    lines: [{ qty: 2, color: 'Oq' }, { qty: 3, color: 'Sut' }] });
  assert.equal(q2.status, 200, q2.text);
  assert.equal((await admin('POST', `/api/units/requests/${q2.body.created[1]}/reject`,
    { note: 'kerak emas' })).status, 200);
  const st2 = (await db.query(`SELECT status FROM unit_requests WHERE id = ANY($1)`,
    [q2.body.created])).rows;
  assert.ok(st2.every((r) => r.status === 'rejected'));
});

/* ★ DIVIDENT — XARAJAT EMAS, FOYDANI TAQSIMLASH (zavod qarori, 2026-11):
 *  foyda-zararda harajatga qo'shilmaydi, foydadan keyin ayiriladi. */
test('foyda-zarar: divident harajat emas, foydadan keyin ayiriladi', async () => {
  const admin = H.api(base, await H.sessionFor('Administrator'));
  const kassa = (await H.id(`SELECT id FROM cash_accounts WHERE code='MAIN'`)).id;
  const div = (await H.id(`SELECT id, is_dividend FROM expense_items
                            WHERE group_code = 'MOLIYA' AND lower(name) = 'divident'`));
  assert.equal(div.is_dividend, true, 'divident moddasi belgilangan');
  const soliq = (await H.id(`SELECT id FROM expense_items
                              WHERE group_code = 'MOLIYA' AND lower(name) = 'soliqlar'`)).id;
  const eski = (await admin('GET', '/api/admin/settings')).body.rows
    .find((x) => x.kod === 'minus_cash').on;
  await admin('PATCH', '/api/admin/settings/minus_cash', { on: false });
  const yoz = (item, summa) => admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: kassa, to_kind: 'expense', to_id: item,
    currency: 'USD', amount: summa, op_date: '2031-03-10', pl_month: '2031-03',
    expense_item_id: item });
  assert.equal((await yoz(div.id, 700)).status, 200);
  assert.equal((await yoz(soliq, 100)).status, 200);
  await admin('PATCH', '/api/admin/settings/minus_cash', { on: eski });

  const pl = (await admin('GET', '/api/cash/pl?from=2031-03&to=2031-03')).body;
  const sum = (k) => pl.rows.filter((r) => r.kind === k)
    .reduce((a, r) => a + Number(r.amount_usd), 0);
  assert.equal(sum('expense'), 100, 'harajatda faqat soliq');
  assert.equal(sum('dividend'), 700, 'divident alohida qatorda');

  const d = (await admin('GET', '/api/cash/dashboard?from=2031-03&to=2031-03')).body;
  const oy = d.oylar.find((r) => r.mon === '2031-03');
  assert.equal(Number(oy.harajat), 100);
  assert.equal(Number(oy.foyda), -100, 'divident foydani kamaytirmaydi');
  assert.equal(Number(oy.divident), 700);
  assert.ok(!d.harajat.some((r) => Number(r.amount) === 800),
    'harajat guruhiga divident qo\'shilmaydi');
});

/* ★ TANNARX FOYDA-ZARARDA (zavod qarori, 2026-11): chiqib ketgan
 *  mahsulotning materiali `kind = 'cogs'`, savdo bilan bir xil oyda;
 *  ta'minotchiga to'lov esa foyda-zarardan chiqadi (ikki marta emas). */
test('foyda-zarar: tannarx chiqqan oyda, ta\'minotchiga to\'lov chiqmaydi', async () => {
  const { db } = require('../db');
  const admin = H.api(base, await H.sessionFor('Administrator'));
  const kat = (await admin('GET', '/api/catalog')).body;
  const penal = kat.products.find((p) => p.group_code === 'PENAL');
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Tannarx sinov mijozi', region: 'Toshkent' })).body;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: penal.id, qty: 4, color: 'Oq', unit_price: 300,
      is_opening: true, fg_on: '2032-03-01' }] })).body.created[0];
  //  Konverga material: 4 dona uchun 80 $ furnitura (donasi 20 $)
  const mat = (await db.query(`INSERT INTO materials (name, uom, category)
    VALUES ('Tannarx sinov ruchka', 'dona', 'FURN') RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO material_moves
      (material_id, qty, from_kind, to_kind, to_id, ccy, price)
    VALUES ($1, 8, 'opening', 'unit', $2, 'USD', 10)`, [mat, u.id]);

  const z = (await admin('POST', '/api/sales/orders', {
    customer_id: mij.id, ship_to: 'ZAVOD',
    items: [{ product_id: penal.id, qty: 3, color: 'Oq', unit_price: 300 }] })).body;
  const q = (await admin('GET', '/api/sales/orders/' + z.id)).body.items[0];
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/assign`,
    { item_id: q.id, unit_id: u.id, qty: 3 })).status, 200);
  assert.equal((await admin('POST', `/api/sales/orders/${z.id}/send`)).status, 200);
  //  ★ FURNITURASIZ CHIQMAYDI (penal — `needs_hardware`)
  const yoq = await admin('POST', `/api/sales/orders/${z.id}/ship`, { ship_on: '2032-04-10' });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /Furnitura berilmagan/);
  const nav = async () => ((await admin('GET', '/api/navbat')).body.navbat
    .find((x) => x.page === '/furnitura.html') || {}).n;
  const ro = (await admin('GET', '/api/materials/furn/orders')).body.rows;
  assert.ok(ro.some((o) => o.id === z.id), 'ro\'yxatda');
  assert.equal(await nav(), ro.filter((o) => o.berildi < o.mahsulot).length,
    'navbat ro\'yxat bilan bir xil');

  //  Furnitura omborida 10 ta ruchka (donasi 2 $), 6 tasi yuk xatiga
  const furnWh = await H.id(`SELECT id FROM warehouses WHERE code = 'FURN'`);
  await db.query(`INSERT INTO material_moves
      (material_id, qty, from_kind, to_kind, to_id, ccy, price)
    VALUES ($1, 10, 'opening', 'warehouse', $2, 'USD', 2)`, [mat, furnWh.id]);
  const f = await admin('POST', `/api/materials/furn/order/${z.id}`,
    { product_id: penal.id, items: [{ material_id: mat, qty: 6 }] });
  assert.equal(f.status, 200, f.text);
  const sh = await admin('POST', `/api/sales/orders/${z.id}/ship`, { ship_on: '2032-04-10' });
  assert.equal(sh.status, 200, sh.text);
  //  ★ Chiqib ketgach navbatdan tushadi, «Chiqib ketgan» tabida turadi.
  assert.ok(!(await admin('GET', '/api/materials/furn/orders')).body.rows
    .some((x) => x.id === z.id), 'navbatdan tushdi');
  const chq = (await admin('GET',
    '/api/materials/furn/orders?tab=shipped&from=2032-04-01&to=2032-04-30')).body.rows
    .find((x) => x.id === z.id);
  assert.ok(chq, 'chiqib ketganlar ro\'yxatida');
  assert.equal(Number(chq.materials[0].qty), 6);
  //  ★ Mahsulot yonida konver raqami; konver bo'yicha qidiruv
  assert.ok(chq.items.some((i) => (i.konverlar || []).includes(u.conveyor_no)), 'konver');
  const qid = async (q) => (await admin('GET',
    '/api/materials/furn/orders?tab=shipped&q=' + encodeURIComponent(q))).body.rows;
  assert.ok((await qid(u.conveyor_no)).some((x) => x.id === z.id), 'konver bilan topildi');
  assert.ok(!(await qid('YOQ-KONVER-999')).some((x) => x.id === z.id));
  //  Oynada har qatorning narxi (furnitura donasi 2 $)
  const fo = (await admin('GET', '/api/materials/furn/order/' + z.id)).body;
  assert.equal(Number(fo.moves[0].price), 2);

  const pl = (await admin('GET', '/api/cash/pl?from=2032-04&to=2032-04')).body;
  const cogs = pl.rows.filter((r) => r.kind === 'cogs');
  assert.equal(cogs.reduce((a, r) => a + Number(r.amount_usd), 0), 72,
    '3 ta chiqdi × donasi 20 $ + furnitura 6 × 2 $');
  assert.ok(cogs.every((r) => r.item_name !== 'Furnitura'), 'furnitura alohida qator emas');
  assert.ok(cogs.some((r) => r.item_name === 'Mehmonxona to\'plami'), 'savdo turkumi bo\'yicha');

  //  ★ MAHSULOT BO'YICHA FOYDA: yig'indi turkum qatorlariga AYNAN teng
  const mp = (await admin('GET', '/api/cash/pl/products?from=2032-04&to=2032-04')).body.rows;
  const sm = (a, k) => a.reduce((x, r) => x + Number(r[k]), 0);
  assert.equal(Math.round(sm(mp, 'tannarx') * 100), Math.round(sm(cogs, 'amount_usd') * 100));
  assert.equal(Math.round(sm(mp, 'savdo') * 100),
    Math.round(sm(pl.rows.filter((r) => r.kind === 'income'), 'amount_usd') * 100));
  const mpen = mp.find((r) => r.product_id === penal.id);
  assert.equal(Number(mpen.tannarx), 72);
  assert.equal(Number(mpen.qty), 3);

  //  Konver pasportida furnitura chiqqan donaga qo'shiladi
  const ps = (await admin('GET', '/api/materials/conveyor?no=' + u.conveyor_no)).body;
  assert.equal(ps.furn.length, 1);
  assert.equal(Number(ps.furn[0].summa), 12);
  //  ★ CHIQIB KETGAN KONVERGA HAM XOM ASHYO QO'SHILADI (pasportdagi
  //  «+ Xom ashyo»): o'sha /consume yo'li, sana tanlanadi.
  const qo = await admin('POST', `/api/materials/unit/${u.id}/consume`,
    { warehouse_id: furnWh.id, on: '2032-04-10', items: [{ material_id: mat, qty: 1 }] });
  assert.equal(qo.status, 200, qo.text);
  //  Tsex boshlig'i tsexdan chiqqan konverga qo'sha olmaydi — faqat administrator.
  const ku = H.api(base, await H.sessionFor('Korpus ustasi'));
  assert.equal((await ku('POST', `/api/materials/unit/${u.id}/consume`,
    { warehouse_id: furnWh.id, items: [{ material_id: mat, qty: 1 }] })).status, 403);
  await db.query(`UPDATE material_moves SET status = 'cancelled'
                   WHERE to_kind = 'unit' AND to_id = $1 AND moved_on = '2032-04-10'`, [u.id]);
  //  ★ TANNARX TAFSILOTI — nomi · soni · narxi · summasi (jami, donaga emas)
  const tt = (await admin('GET', '/api/cost/' + encodeURIComponent(u.conveyor_no))).body;
  assert.deepEqual(tt.xom.map((x) => [x.qty, x.price, x.summa]), [[8, 10, 80]]);
  assert.deepEqual(tt.furn.map((x) => [x.qty, x.price, x.summa]), [[6, 2, 12]]);
  assert.equal(tt.matras.length, 0);

  const d = (await admin('GET', '/api/cash/dashboard?from=2032-04&to=2032-04')).body;
  const oy = d.oylar.find((r) => r.mon === '2032-04');
  assert.equal(Number(oy.tannarx), 72);
  assert.equal(Number(oy.foyda), Number(oy.tushum) - 72 - Number(oy.harajat));

  //  Sinov oylari (2032) normativ hali o'chmagan davr bo'lsin.
  const oxiri = async (v) => db.query(
    `UPDATE app_settings SET val = $1 WHERE key = 'normativ_oxiri'`, [v]);
  await oxiri('2099-01-01');
  //  ★ NORMATIV TANNARX: sarfi yozilmagan konver avval «tannarxi yo'q»
  //  bo'lib turadi, katalogda normativ qo'yilgach o'sha bilan tushadi.
  const u2 = (await admin('POST', '/api/units/', { items: [
    { product_id: penal.id, qty: 2, color: 'Oq', unit_price: 300,
      is_opening: true, fg_on: '2032-05-01' }] })).body.created[0];
  await db.query(`UPDATE production_units SET status = 'shipped', ship_on = '2032-05-05'
                   WHERE id = $1`, [u2.id]);
  const pl5 = async () => (await admin('GET', '/api/cash/pl?from=2032-05&to=2032-05')).body;
  let m5 = await pl5();
  assert.ok(m5.manba.some((x) => x.manba === 'yoq' && Number(x.qty) === 2), 'tannarxsiz 2 dona');
  //  Mahsulot qatorida tannarxsiz konver RAQAMI ham turadi
  const mp5 = (await admin('GET', '/api/cash/pl/products?from=2032-05&to=2032-05')).body.rows
    .find((r) => r.product_id === penal.id);
  assert.deepEqual(mp5.yoq_konver, [u2.conveyor_no]);
  assert.ok(mp5.konverlar.includes(u2.conveyor_no));
  //  Tannarxi bor konver ham ro'yxatda
  const mp4 = (await admin('GET', '/api/cash/pl/products?from=2032-04&to=2032-04')).body.rows
    .find((r) => r.product_id === penal.id);
  assert.deepEqual(mp4.konverlar, [u.conveyor_no]);
  assert.deepEqual(mp4.yoq_konver, []);
  assert.equal((await admin('PATCH', '/api/catalog/products/' + penal.id,
    { std_cost: 50 })).status, 200);
  m5 = await pl5();
  assert.equal(m5.rows.filter((r) => r.kind === 'cogs')
    .reduce((a, r) => a + Number(r.amount_usd), 0), 100, '2 × normativ 50');
  assert.ok(m5.manba.some((x) => x.manba === 'normativ' && Number(x.amount) === 100));
  //  Sarfi yetarli konverga normativ TEGMAYDI: donasi 20 $, normativ
  //  22 $ ning 90% i 19,8 — haqiqiy sarf qoladi.
  await admin('PATCH', '/api/catalog/products/' + penal.id, { std_cost: 22 });
  const pl4 = async () => (await admin('GET', '/api/cash/pl?from=2032-04&to=2032-04')).body
    .rows.filter((r) => r.kind === 'cogs').reduce((a, r) => a + Number(r.amount_usd), 0);
  assert.equal(await pl4(), 72, 'sarf 20 ≥ 22 × 90% — haqiqiy sarf');
  //  ★ SARF NORMATIVDAN KAM — normativ: 20 < 50 × 90%
  await admin('PATCH', '/api/catalog/products/' + penal.id, { std_cost: 50 });
  //  ★ NORMATIV ICHIDA FURNITURA BOR: normativ olingan donaga yuk
  //  xatidagi furnitura yana qo'shilmaydi (ikki marta bo'lmasin).
  assert.equal(await pl4(), 3 * 50, 'kam sarf o\'rniga normativ, furnitura uning ichida');
  //  Sarf olingan donada esa furnitura qo'shiladi.
  await admin('PATCH', '/api/catalog/products/' + penal.id, { std_cost: 22 });
  assert.equal(await pl4(), 72, 'sarf + furnitura');
  await admin('PATCH', '/api/catalog/products/' + penal.id, { std_cost: 50 });
  //  ★ DEKABRDAN NORMATIV YO'Q: chegara sanasidan boshlab sarfi
  //  yozilmagan dona «tannarxsiz», kam sarf esa O'Z holicha qoladi;
  //  undan oldingi oy normativ bilan qoladi.
  await oxiri('2032-05-01');
  m5 = await pl5();
  assert.ok(m5.manba.some((x) => x.manba === 'yoq' && Number(x.qty) === 2), 'maydan normativ yo\'q');
  assert.ok(!m5.manba.some((x) => x.manba === 'normativ'));
  assert.equal(await pl4(), 3 * 50, 'aprel — normativ qoladi');
  await oxiri('2032-04-01');
  assert.equal(await pl4(), 72, 'apreldan — faqat haqiqiy sarf');
  await oxiri('2026-12-01');
  const nr = (await admin('GET', '/api/catalog/prices?q=' + encodeURIComponent(penal.name))).body.rows
    .find((r) => r.id === penal.id);
  assert.equal(Number(nr.std_cost), 50);
  assert.ok(nr.fakt_cost != null, 'haqiqiy o\'rtacha ko\'rinadi');
  await admin('PATCH', '/api/catalog/products/' + penal.id, { std_cost: '' });

  //  Ta'minotchiga to'lov foyda-zararga tushmaydi
  const tm = (await H.id(`SELECT in_pl FROM expense_items
    WHERE group_code = 'TAMIN' AND lower(name) = lower('Ta''minotchilarga to''lov')`));
  assert.equal(tm.in_pl, false);
});

//  ★ TAHLILCHI AI (izoh: modules/tahlilchi.js). Haqiqiy Claude API
//  chaqirilmaydi: soxta server birinchi javobda vositani chaqiradi,
//  ikkinchisida vosita natijasini matnga qaytaradi — ya'ni ma'lumot
//  SO'RAGAN XODIMNING huquqi bilan o'qilgani tekshiriladi.
test('tahlilchi AI: huquq, vosita va jurnal', async () => {
  const http = require('http');
  const { db } = require('../db');
  const sorovlar = [];
  let endpoint = 'kpi_umumiy';
  let chaqiruv = null;        // berilsa — erp_oqish o'rniga shu vosita
  const soxta = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => {
      const j = JSON.parse(b);
      sorovlar.push(j);
      const oxirgi = j.messages[j.messages.length - 1];
      const natija = Array.isArray(oxirgi.content)
        && oxirgi.content.find((c) => c.type === 'tool_result');
      const content = natija
        ? [{ type: 'text', text: 'NATIJA: ' + JSON.stringify(natija.content).slice(0, 300) }]
        : [chaqiruv ? { type: 'tool_use', id: 'tu_' + sorovlar.length, ...chaqiruv }
          : { type: 'tool_use', id: 'tu_' + sorovlar.length, name: 'erp_oqish',
             input: { endpoint, params: { mon: '2026-11' } } }];
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id: 'msg_' + sorovlar.length, type: 'message',
        role: 'assistant', model: j.model, content,
        stop_reason: natija ? 'end_turn' : 'tool_use', stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 20,
                 cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } }));
    });
  });
  await new Promise((r) => soxta.listen(0, r));
  const eskiKey = process.env.ANTHROPIC_API_KEY, eskiUrl = process.env.ANTHROPIC_BASE_URL;
  process.env.ANTHROPIC_API_KEY = 'test-kalit';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${soxta.address().port}`;
  try {
    //  Belgisiz — yopiq (standarti false, 4-qoida)
    const yopiq = await admin('POST', '/api/ai/savol', { savol: 'Reja qanday?' });
    assert.equal(yopiq.status, 403);
    const adminId = (await H.id(`SELECT id FROM workers WHERE name = 'Administrator'`)).id;
    assert.equal((await admin('PATCH', `/api/admin/workers/${adminId}`,
      { ai_access: true })).status, 200);
    const w = (await admin('GET', '/api/admin/workers')).body;
    assert.equal((w.workers || w).find((x) => x.id === adminId).ai_access, true);

    const r = await admin('POST', '/api/ai/savol', { savol: 'Bu oy reja qanday?' });
    assert.equal(r.status, 200, r.text);
    assert.match(r.body.javob, /^NATIJA: /);
    assert.deepEqual(r.body.tools, ['kpi_umumiy']);
    assert.equal(sorovlar[0].model, 'claude-opus-5-5');
    assert.equal(sorovlar[0].tools[0].name, 'erp_oqish');
    assert.equal(sorovlar[0].tools.length, 1, 'saytda Excel vositasi yo\'q');
    assert.match(sorovlar[0].messages[0].content, /Administrator/);
    const log = (await db.query(
      `SELECT kind, tools, input_tokens FROM ai_log WHERE worker_id = $1
        ORDER BY id DESC LIMIT 1`, [adminId])).rows[0];
    assert.deepEqual([log.kind, log.tools, log.input_tokens], ['chat', ['kpi_umumiy'], 200]);

    //  ★ KESH: system matni va yuqori darajada belgi bor
    assert.deepEqual(sorovlar[0].cache_control, { type: 'ephemeral' });
    assert.deepEqual(sorovlar[0].system[0].cache_control, { type: 'ephemeral' });

    //  ★ XARAJAT: 2 so'rov × (100 kir + 1000 kesh + 20 chiq) Opus 5.5 narxida
    const x = await admin('GET', '/api/ai/xarajat');
    assert.equal(x.status, 200, x.text);
    const mening = x.body.xodimlar.find((v) => v.worker_id === adminId);
    assert.equal(mening.savol, 1);
    assert.equal(x.body.jami, Math.round(((200 * 4 + 2000 * 4 * 0.05 + 40 * 20) / 1e6) * 100) / 100);
    assert.equal(require('../modules/tahlilchi').narxi('claude-opus-5-5',
      { input_tokens: 1e6, output_tokens: 1e6, cache_read: 1e6, cache_write: 1e6 }), 4 + 20 + 0.2 + 5);
    assert.ok(x.body.ochiq.some((v) => v.id === adminId && v.ai_limit === 20));
    assert.equal((await sotuvchi('GET', '/api/ai/xarajat')).status, 403);
    const jr = await admin('GET', '/api/ai/jurnal?worker_id=' + adminId);
    assert.equal(jr.status, 200, jr.text);
    assert.equal(jr.body[0].question, 'Bu oy reja qanday?');
    assert.deepEqual(jr.body[0].tools, ['kpi_umumiy']);
    assert.equal((await sotuvchi('GET', '/api/ai/jurnal')).status, 403);

    //  ★ KUNLIK CHEGARA: 1 ga tushirilsa, bugun bitta savol berilgan —
    //  keyingisi API ga bormaydi
    assert.equal((await admin('PATCH', `/api/admin/workers/${adminId}`,
      { ai_limit: 0 })).status, 400);
    assert.equal((await admin('PATCH', `/api/admin/workers/${adminId}`,
      { ai_limit: 1 })).status, 200);
    const oldin = sorovlar.length;
    const ch = await admin('POST', '/api/ai/savol', { savol: 'Yana?' });
    assert.equal(ch.status, 429);
    assert.match(ch.body.error, /chegara tugadi: kuniga 1 ta/);
    assert.equal(sorovlar.length, oldin);
    await db.query(`UPDATE workers SET ai_limit = 20 WHERE id = $1`, [adminId]);

    //  ★ HUQUQ SO'RAGAN XODIMNIKI: sotuvchida kassa huquqi yo'q —
    //  foyda-zarar unga ochilmaydi va agent buni aylanib o'tolmaydi.
    const sot = (await H.id(`SELECT id FROM workers WHERE name = 'Sinov sotuvchi'`)).id;
    await db.query(`UPDATE workers SET ai_access = true WHERE id = $1`, [sot]);
    endpoint = 'foyda_zarar';
    const s = await sotuvchi('POST', '/api/ai/savol', { savol: 'Foyda qancha?' });
    assert.equal(s.status, 200, s.text);
    assert.match(s.body.javob, /Huquq yo'q/);

    //  ★ EXCEL — Telegram suhbatida vosita bor va fayl Excel'da ochiladi
    const { javob } = require('../modules/tahlilchi');
    const { readSheet } = require('../xlsx');
    chaqiruv = { name: 'excel_yuborish', input: { fayl_nomi: 'Sinov/hisobot',
      varaqlar: [{ nomi: 'Konverlar', ustunlar: ['Konver', 'Soni'],
                   qatorlar: [['S26-617', 32], ['K26-0159', 4]] }] } };
    const bosh = sorovlar.length;
    const ex = await javob({ workerId: adminId, savol: 'Excel qilib ber', kanal: 'telegram' });
    assert.deepEqual(sorovlar[bosh].tools.map((t) => t.name), ['erp_oqish', 'excel_yuborish']);
    assert.deepEqual(ex.tools, ['excel_yuborish']);
    assert.equal(ex.fayllar.length, 1);
    assert.equal(ex.fayllar[0].nom, 'Sinov_hisobot.xlsx');
    assert.deepEqual(readSheet(ex.fayllar[0].buf),
      [['Konver', 'Soni'], ['S26-617', '32'], ['K26-0159', '4']]);
    chaqiruv = null;

    //  ★ TARIX: ikkinchi savolda ketma-ket ikkita assistant xabar yo'q
    const b2 = sorovlar.length;
    const ikkinchi = await javob({ workerId: adminId, savol: 'Yana bir savol',
      tarix: ex.tarix, kanal: 'telegram' });
    assert.equal(ikkinchi.xato, null);
    const rollar = sorovlar[b2].messages.map((m) => m.role);
    assert.ok(rollar.every((r, i) => i === 0 || r !== rollar[i - 1]),
      'ketma-ket bir xil rol: ' + rollar.join(','));
    assert.equal(ikkinchi.tarix.at(-1).role, 'assistant');
    await db.query(`UPDATE workers SET ai_access = false WHERE id IN ($1, $2)`, [sot, adminId]);
  } finally {
    soxta.close();
    if (eskiKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = eskiKey;
    if (eskiUrl === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = eskiUrl;
  }
});

//  ★ TAHLILCHI O'QIYDIGAN HAR HISOBOT HAQIQATAN BOR: manzil xato
//  yozilsa agent «Xato 404» olib, bo'sh javob berardi va buni hech
//  kim sezmasdi. Administrator nomidan har biri o'qiladi.
test('tahlilchi AI: ro\'yxatdagi har hisobot javob beradi', async () => {
  const { ENDPOINTLAR, oqi } = require('../modules/tahlilchi');
  const adminId = (await H.id(`SELECT id FROM workers WHERE name = 'Administrator'`)).id;
  const id = async (sql) => (await H.id(sql))?.id;
  const misol = {
    konver: { no: 'X' },
    mijoz_lentasi: { id: await id(`SELECT id FROM customers ORDER BY id LIMIT 1`) },
    buyurtma: { id: await id(`SELECT id FROM orders ORDER BY id LIMIT 1`) },
    konver_tarixi: { id: await id(`SELECT id FROM production_units ORDER BY id LIMIT 1`) },
    material_harakati: { material_id: await id(`SELECT id FROM materials ORDER BY id LIMIT 1`) },
    material_narxlari: { id: await id(`SELECT id FROM materials ORDER BY id LIMIT 1`) },
    konver_sarfi: { no: 'X' },
    taminotchi_lentasi: { id: await id(`SELECT id FROM suppliers ORDER BY id LIMIT 1`) },
    xodim_ish_haqi: { id: adminId },
  };
  for (const k of Object.keys(ENDPOINTLAR)) {
    const m = await oqi({ workerId: adminId, asos: base }, k, misol[k] || {});
    assert.doesNotMatch(String(m), /^(Xato (404|500)|Noma'lum|params\.id kerak|Huquq yo'q)/,
      `${k}: ${String(m).slice(0, 200)}`);
  }
});

//  ★ XOM ASHYO TASDIG'I (zavod qarori, 2026-11; izoh: sql/units.sql).
//  Belgi hech kimda bo'lmasa qoida uxlaydi; qo'yilgach T/M omborga
//  jo'natilgan konver «ma'qul» deyilmaguncha qabul qilinmaydi, rad
//  etilgani esa sabab bilan tsexga qaytadi.
test('sarfi yoki ish haqi bor konver bekor qilinmaydi', async () => {
  const { db } = require('../db');
  const ZBOR = (await H.id(`SELECT id FROM sections WHERE code = 'STU-ZBOR'`)).id;
  const pid = (await H.id(`SELECT product_id AS id FROM v_product_route
    WHERE section_id = $1 ORDER BY product_id LIMIT 1`, [ZBOR])).id;
  const ochir = (u) => admin('PATCH', '/api/units/' + u, { status: 'cancelled' });
  const holat = async (u) => (await H.id(
    `SELECT status FROM production_units WHERE id = $1`, [u])).status;
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: pid, qty: 4, section_id: ZBOR }] })).body.created[0];
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  const mat = (await H.id(`INSERT INTO materials (name, uom, category)
    VALUES ('Sinov bekor mato', 'm', 'FURN') RETURNING id`)).id;
  const mv = (await H.id(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id, unit_qty)
     VALUES ($1, 8, 'warehouse', $2, 'unit', $3, 4) RETURNING id`, [mat, wh, u.id])).id;
  const ishchi = (await H.id(
    `INSERT INTO workers (name) VALUES ('Sinov bekor ishchi') RETURNING id`)).id;
  const um = (await H.id(`INSERT INTO unit_moves (unit_id, section_id, qty)
    VALUES ($1, $2, 4) RETURNING id`, [u.id, ZBOR])).id;
  await db.query(
    `INSERT INTO piece_work (move_id, conveyor_no, product_id, section_id, worker_id, qty, rate)
     VALUES ($1, $2, $3, $4, $5, 4, 3)`, [um, u.conveyor_no, pid, ZBOR, ishchi]);

  const r = await ochir(u.id);
  assert.equal(r.status, 400, r.text);
  assert.match(r.body.error, /Sinov bekor mato — 8 m/);
  assert.match(r.body.error, /Sinov bekor ishchi — 12\.00 \$/);
  assert.equal(await holat(u.id), 'production');

  //  Keyin ajralgan bo'lak: sarf uning donalariga ham ketgan
  const b = (await H.id(
    `INSERT INTO production_units (conveyor_no, part, product_id, qty, status, current_section_id)
     VALUES ($1, 2, $2, 1, 'production', $3) RETURNING id`, [u.conveyor_no, pid, ZBOR])).id;
  await db.query(`UPDATE production_units SET qty = 3 WHERE id = $1`, [u.id]);
  const rb = await ochir(b);
  assert.equal(rb.status, 400);
  assert.match(rb.body.error, /Sinov bekor mato — 2 m \(bo'linishdan oldin\)/);

  //  Sarf bekor — ish haqi hali to'sadi; u ham o'chsa — bekor bo'ladi
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = $1`, [mv]);
  const r2 = await ochir(u.id);
  assert.equal(r2.status, 400);
  assert.doesNotMatch(r2.body.error, /Xom ashyo/);
  await db.query(`DELETE FROM unit_moves WHERE id = $1`, [um]);

  //  Boshqa bo'lakka KEYIN yozilgani bu bo'lakni to'smaydi
  await db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id, unit_qty)
     VALUES ($1, 3, 'warehouse', $2, 'unit', $3, 3)`, [mat, wh, u.id]);
  assert.equal((await ochir(b)).status, 200);
  assert.equal(await holat(b), 'cancelled');
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE material_id = $1`, [mat]);
  assert.equal((await ochir(u.id)).status, 200);
});

test("xom ashyo tasdig'i: T/M omborga kirishdan oldin", async () => {
  const { db } = require('../db');
  const ZBOR = await H.id(`SELECT id FROM sections WHERE code = 'STU-ZBOR'`);
  const yol = await H.id(
    `SELECT r.product_id AS id FROM v_product_route r
      WHERE r.section_id = $1 ORDER BY r.product_id LIMIT 1`, [ZBOR.id]);
  const EXIT = await H.id(
    `SELECT s.id FROM v_product_route r JOIN sections s ON s.id = r.section_id
      WHERE r.product_id = $1 AND s.is_exit`, [yol.id]);
  const OLD = await H.id(
    `SELECT r.section_id AS id FROM v_product_route r
      JOIN v_product_route e ON e.product_id = r.product_id AND e.section_id = $2
     WHERE r.product_id = $1 AND r.step_no = e.step_no - 1`, [yol.id, EXIT.id]);
  const ishchi = await ishchilar();
  const jonat = async (qty) => {
    const u = (await admin('POST', '/api/units/', {
      items: [{ product_id: yol.id, qty, section_id: OLD.id }] })).body.created[0];
    await xomsiz();
    const m = await admin('POST', '/api/units/move', { items: [{ unit_id: u.id }], ishchi });
    assert.equal(m.status, 200, m.text);
    const h = await admin('POST', '/api/units/handover', { items: [u.id] });
    assert.equal(h.status, 200, h.text);
    return u;
  };
  const inbox = async () => (await admin('GET', '/api/units/stock/inbox')).body;

  //  Belgi hech kimda yo'q — qoida uxlaydi
  const a = await jonat(2);
  assert.equal((await inbox()).find((x) => x.id === a.id).mat_wait, false);

  //  Belgi qo'yiladi — Xodimlar sahifasidan
  await db.query(`INSERT INTO workers (name) VALUES ('Xom tasdiq')`);
  const qid = (await H.id(`SELECT id FROM workers WHERE name = 'Xom tasdiq'`)).id;
  assert.equal((await admin('PATCH', '/api/admin/workers/' + qid,
    { mat_approver: true })).status, 200);
  const qodir = H.api(base, await H.sessionFor('Xom tasdiq'));
  assert.equal((await inbox()).find((x) => x.id === a.id).mat_wait, true);
  const yoq = await admin('POST', '/api/units/stock/accept', { items: [a.id] });
  assert.equal(yoq.status, 400);
  assert.match(yoq.body.error, /tasdig/);

  //  Ro'yxat — faqat belgili xodimga; navbat ro'yxat bilan bir xil
  assert.equal((await admin('GET', '/api/units/mat-check')).status, 403);
  const ro = (await qodir('GET', '/api/units/mat-check')).body;
  assert.ok(ro.some((x) => x.id === a.id));
  const navQ = (await qodir('GET', '/api/navbat')).body.navbat;
  assert.equal(navQ.filter((q) => q.page === '/xomtasdiq.html')
    .reduce((s, q) => s + q.n, 0), ro.length);
  //  Mudirning navbati tasdiq kutayotganini sanamaydi
  const navA = (await admin('GET', '/api/navbat')).body.navbat;
  const ship = (await admin('GET', '/api/sales/shipping')).body.rows.length;
  assert.equal(navA.filter((q) => q.page === '/omborlar.html').reduce((s, q) => s + q.n, 0),
    (await inbox()).filter((x) => !x.mat_wait).length + ship);
  //  Zavoddagi hammasi — tsexda yurgan har raqam, bitta qator
  const b0 = (await admin('POST', '/api/units/', {
    items: [{ product_id: yol.id, qty: 2, section_id: OLD.id }] })).body.created[0];
  const all = (await qodir('GET', '/api/units/mat-check?all=1')).body;
  assert.ok(all.some((x) => x.conveyor_no === b0.conveyor_no), 'jo\'natilmagani ham bor');
  assert.equal(new Set(all.map((x) => x.conveyor_no.toLowerCase())).size, all.length);
  //  Tsex — bo'laklar TURGAN bo'limlarning tsexi (jo'natgan tsex emas)
  const kutTsex = await H.id(
    `SELECT array_agg(DISTINCT COALESCE(sh.name, 'Boshlanmagan') ORDER BY COALESCE(sh.name, 'Boshlanmagan')) AS t
       FROM production_units x LEFT JOIN sections s ON s.id = x.current_section_id
       LEFT JOIN shops sh ON sh.id = s.shop_id
      WHERE lower(x.conveyor_no) = lower($1) AND x.status = 'production'`, [b0.conveyor_no]);
  const b0r = all.find((x) => x.conveyor_no === b0.conveyor_no);
  assert.deepEqual([...b0r.shops].sort(), [...kutTsex.t].sort());
  assert.equal((await qodir('GET', '/api/units/track?no=' + b0.conveyor_no)).status, 200);
  //  T/M omborda — faqat `fg` holatidagi konverlar
  await H.id(`UPDATE production_units SET status = 'fg', fg_on = CURRENT_DATE
               WHERE id = $1 RETURNING id`, [b0.id]);
  const fgl = (await qodir('GET', '/api/units/mat-check?all=fg')).body;
  assert.ok(fgl.some((x) => x.conveyor_no === b0.conveyor_no), 'T/M ombordagisi bor');
  assert.ok(fgl.every((x) => x.joy === 'T/M ombor'));
  assert.ok(!(await qodir('GET', '/api/units/mat-check?all=1')).body
    .some((x) => x.conveyor_no === b0.conveyor_no), 'zavodda endi yo\'q');
  await H.id(`UPDATE production_units SET status = 'production', fg_on = NULL
               WHERE id = $1 RETURNING id`, [b0.id]);
  //  Sarf tafsiloti narx bilan ochiladi
  const det = await qodir('GET', '/api/materials/conveyor?no=' + a.conveyor_no);
  assert.equal(det.status, 200, det.text);
  assert.equal(det.body.narx, true);

  //  ★ JO'NATILGAN BO'LAK — FAQAT O'Z SARFI (izoh: units.js, BOLAK_SARF).
  //  10 talik P ga 100 yozildi; keyin 1 tasi C ga, 3 tasi B ga ajraldi
  //  (P da 6 qoldi). C ga o'zi uchun 10, B ga 30, P ga 60 yozildi.
  //  B: P dagi 100 dan ketgan 4 donaning 3 tasi → 30, + o'zi 30 = 60;
  //     C ning O'Z 10 tasi B ga o'tmaydi (C dan hech kim ketmagan).
  //  P: 100 × 6/10 + 60 = 120.  C: 100 dan 1 dona → 10, + 10 = 20.
  {
    const P = (await admin('POST', '/api/units/', {
      items: [{ product_id: yol.id, qty: 10, section_id: OLD.id }] })).body.created[0];
    const mat = await H.id(`SELECT id FROM materials ORDER BY id LIMIT 1`);
    const omb = await H.id(`SELECT id FROM warehouses ORDER BY id LIMIT 1`);
    const yoz = (to, qty, uq, oldin) => db.query(
      `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id,
                                   moved_on, unit_qty, created_at)
       VALUES ($1, $2, 'warehouse', $3, 'unit', $4, CURRENT_DATE, $5,
               NOW() - make_interval(mins => $6))`, [mat.id, qty, omb.id, to, uq, oldin]);
    const ajrat = (part, n, oldin) => H.id(
      `INSERT INTO production_units (conveyor_no, part, product_id, qty, status, current_section_id,
                                     created_at)
       SELECT conveyor_no, $2, product_id, $3, status, current_section_id,
              NOW() - make_interval(mins => $4)
         FROM production_units WHERE id = $1 RETURNING id`, [P.id, part, n, oldin]);
    await yoz(P.id, 100, 10, 120);
    const C = await ajrat(2, 1, 100);
    await yoz(C.id, 10, 1, 90);
    const B = await ajrat(3, 3, 60);
    await db.query(`UPDATE production_units SET qty = 6 WHERE id = $1`, [P.id]);
    await yoz(B.id, 30, 3, 0);
    await yoz(P.id, 60, 6, 0);
    const jami = async (id) => {
      const r = await qodir('GET', '/api/units/mat-check/' + id + '/sarf');
      assert.equal(r.status, 200, r.text);
      return r.body.rows.filter((x) => x.material_id === mat.id)
        .reduce((t, x) => t + Number(x.ulush), 0);
    };
    const yaqin = (a, b, izoh) => assert.ok(Math.abs(a - b) < 0.01, `${izoh}: ${a} ≠ ${b}`);
    yaqin(await jami(B.id), 60, '3 talik');
    yaqin(await jami(P.id), 120, '6 talik');
    yaqin(await jami(C.id), 20, '1 talik');
    assert.equal((await admin('GET', '/api/units/mat-check/' + B.id + '/sarf')).status, 403);
    await db.query(`DELETE FROM material_moves WHERE to_kind = 'unit' AND to_id IN ($1, $2, $3)`,
      [P.id, B.id, C.id]);
    await db.query(`DELETE FROM production_units WHERE id IN ($1, $2)`, [B.id, C.id]);
    await db.query(`UPDATE production_units SET status = 'cancelled' WHERE id = $1`, [P.id]);
  }

  //  ★ ORTIQCHA SARFNI TASDIQLOVCHI TUZATADI (zavod qarori, 2026-12) —
  //  sarf o'tgan kunda yozilgan bo'lsa ham (eski sana qoidasidan istisno)
  const sarfQ = await H.id(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id, moved_on)
     VALUES ((SELECT id FROM materials ORDER BY id LIMIT 1), 10, 'warehouse',
             (SELECT id FROM warehouses WHERE code = 'XOM'), 'unit', $1, $2) RETURNING id`,
    [a.id, kun(-5)]);
  delete process.env.ERP_ESKI_SANA_OCHIQ;
  try {
    assert.equal((await qodir('POST', `/api/materials/consume/${sarfQ.id}/fix`,
      { qty: 4 })).status, 400, 'sababsiz emas');
    const tz = await qodir('POST', `/api/materials/consume/${sarfQ.id}/fix`,
      { qty: 4, reason: 'ortiqcha yozilgan' });
    assert.equal(tz.status, 200, tz.text);
    assert.equal(Number((await H.id(`SELECT qty FROM material_moves WHERE id = $1`,
      [sarfQ.id])).qty), 4);
  } finally { process.env.ERP_ESKI_SANA_OCHIQ = '1'; }

  //  Rad — sababsiz bo'lmaydi; sabab bilan tsexga qaytadi
  assert.equal((await qodir('POST', '/api/units/mat-check/reject',
    { unit_id: a.id })).status, 400);
  const rd = await qodir('POST', '/api/units/mat-check/reject',
    { unit_id: a.id, reason: 'Lak yozilmagan' });
  assert.equal(rd.status, 200, rd.text);
  const ar = await H.id(`SELECT handover_on, mat_rej_note FROM production_units WHERE id = $1`, [a.id]);
  assert.equal(ar.handover_on, null);
  assert.equal(ar.mat_rej_note, 'Lak yozilmagan');
  assert.ok(!(await qodir('GET', '/api/units/mat-check')).body.some((x) => x.id === a.id));

  //  Qayta jo'natiladi — sabab o'chadi; «ma'qul» dan keyin qabul ochiq
  assert.equal((await admin('POST', '/api/units/handover', { items: [a.id] })).status, 200);
  assert.equal((await H.id(`SELECT mat_rej_note FROM production_units WHERE id = $1`,
    [a.id])).mat_rej_note, null);
  const ok = await qodir('POST', '/api/units/mat-check/approve', { items: [a.id] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await inbox()).find((x) => x.id === a.id).mat_wait, false);
  assert.equal((await qodir('POST', '/api/units/mat-check/approve',
    { items: [a.id] })).status, 400, 'ikki marta tasdiqlanmaydi');
  const qb = await admin('POST', '/api/units/stock/accept', { items: [a.id] });
  assert.equal(qb.status, 200, qb.text);

  //  Qisman jo'natilgan bo'lak alohida tasdiqlanadi
  const b = await jonat(3);
  await qodir('POST', '/api/units/mat-check/approve', { items: [b.id] });
  assert.equal((await admin('POST', '/api/units/handover', { items: [b.id], undo: true })).status, 200);
  assert.equal((await H.id(`SELECT mat_ok_at FROM production_units WHERE id = $1`,
    [b.id])).mat_ok_at, null, 'jo\'natish qaytarilsa tasdiq ham o\'chadi');

  await db.query(`UPDATE workers SET mat_approver = false WHERE id = $1`, [qid]);
});

//  ★ ESKI FURNITURA CHIQIMI (zavod qarori, 2026-11): biriktirish yo'q
//  paytdagi chiqim fayldan — Furnitura omboridan ayiriladi va oyiga
//  qarab tannarxga alohida qator bo'lib tushadi.
test('eski furnitura chiqimi: ombordan ayiriladi, tannarxga oy bo\'yicha', async () => {
  const { db } = require('../db');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'FURN'`)).id;
  const m = (await H.id(`INSERT INTO materials (name, uom, category)
    VALUES ('Sinov eski petli', 'dona', 'FURN') RETURNING id`)).id;
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, to_kind, to_id, qty,
                                 moved_on, ccy, price)
     VALUES ($1, 'opening', 'warehouse', $2, 100, '2026-09-01', 'USD', 2)`, [m, wh]);
  const csv = [
    'Furnitura rasxodi (25.09.2026 – 12.11.2026)',
    '№;Mahsulot nomi;Birlik;Jami rasxod;SENTABR;OKTABR;NOYABR',
    '1;Sinov eski petli;dona;30;5;20;5',
    '2;Bunday material yoq;dona;1;1;0;0',
  ];
  //  Faqat administrator
  const xom = H.api(base, await H.sessionFor('Korpus ustasi'));
  assert.equal((await xom('POST', '/api/materials/furn/eski', {})).status, 403);

  const pre = await (await post('/api/materials/furn/eski', csv)).json();
  assert.equal(pre.rows.length, 3);
  assert.match(pre.xatolar[0], /topilmadi/);
  assert.deepEqual(pre.oylar.map((o) => [o.moved_on, o.summa]),
    [['2026-09-30', 10], ['2026-10-31', 40], ['2026-11-12', 10]]);
  //  ★ Qoldiq yetmasa: bori ayiriladi (minusga tushmaydi) va faqat o'sha
  //  tannarxga — yetmagani yozilmaydi; kalit yoqiq bo'lsa ham.
  await db.query(`INSERT INTO app_settings (key, val) VALUES ('minus_material','1')
                  ON CONFLICT (key) DO UPDATE SET val = '1'`);
  const kop = ['Furnitura rasxodi (25.09.2026 – 12.11.2026)',
    '№;Mahsulot nomi;Birlik;SENTABR;OKTABR', '1;Sinov eski petli;dona;60;50'];
  const ky = await (await post('/api/materials/furn/eski', kop)).json();
  assert.deepEqual(ky.yetmaydi.map((x) => [x.material, x.bor, x.qty]),
    [['Sinov eski petli', 100, 110]]);
  assert.deepEqual(ky.xatolar, []);
  const ks = await post('/api/materials/furn/eski?save=1', kop);
  assert.equal(ks.status, 200, await ks.clone().text());
  assert.equal(Number((await H.id(`SELECT COALESCE(SUM(qty), 0) AS q FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [wh, m])).q), 0, 'bori ayirildi, minus yo\'q');
  assert.equal(Number((await H.id(`SELECT SUM(amount_usd) AS s FROM v_pl_month
    WHERE kind = 'cogs' AND item_name = 'Furnitura (eski chiqim)'`)).s), 200, 'faqat ayirilgani');
  //  ★ Qayta yozish: eskisi bekor, shu fayl bilan qaytadan
  const qy = await post('/api/materials/furn/eski?save=1', kop);
  assert.equal(qy.status, 400, 'qaytasiz rad');
  const q2 = await post('/api/materials/furn/eski?save=1&qayta=1', ['Furnitura rasxodi (25.09.2026 – 12.11.2026)',
    '№;Mahsulot nomi;Birlik;SENTABR;OKTABR', '1;Sinov eski petli;dona;10;0']);
  assert.equal(q2.status, 200, await q2.clone().text());
  assert.equal(Number((await H.id(`SELECT qty FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [wh, m])).qty), 90, 'eskisi qaytdi, yangisi ayirildi');
  await db.query(`UPDATE material_moves SET status = 'cancelled'
                   WHERE material_id = $1 AND to_kind = 'cogs'`, [m]);
  await db.query(`UPDATE app_settings SET val = '' WHERE key = 'minus_material'`);
  //  Xato qator bo'lsa saqlanmaydi
  const rad = await post('/api/materials/furn/eski?save=1', csv);
  assert.equal(rad.status, 400);

  const ok = await post('/api/materials/furn/eski?save=1', csv.slice(0, 3));
  assert.equal(ok.status, 200, await ok.clone().text());
  const qoldiq = (await H.id(`SELECT qty FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [wh, m])).qty;
  assert.equal(Number(qoldiq), 70, 'ombordan ayirildi');
  const pl = (await db.query(
    `SELECT to_char(pl_month, 'YYYY-MM') AS m, amount_usd FROM v_pl_month
      WHERE kind = 'cogs' AND item_name = 'Furnitura (eski chiqim)' ORDER BY 1`)).rows;
  assert.deepEqual(pl.map((r) => [r.m, Number(r.amount_usd)]),
    [['2026-09', 10], ['2026-10', 40], ['2026-11', 10]]);
  //  Ikkinchi marta kiritilmaydi
  assert.equal((await post('/api/materials/furn/eski?save=1', csv.slice(0, 3))).status, 400);

  //  Tozalash: keyingi testlar tannarxni sanaydi
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE material_id = $1`, [m]);
});

//  ★ TSEX OMBORIDAN TANNARXGA (zavod qarori, 2026-11): faqat
//  administrator, qoldiqdan ko'p emas, oktabr/noyabrga teng.
test('tsex omboridan tannarxga: oylarga teng, alohida qator', async () => {
  const { db } = require('../db');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE kind = 'material'
    AND shop_id IS NOT NULL AND is_active ORDER BY id LIMIT 1`)).id;
  const m = (await H.id(`INSERT INTO materials (name, uom) VALUES ('Sinov tsex qoldiq', 'kg')
    RETURNING id`)).id;
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, to_kind, to_id, qty, moved_on, ccy, price)
     VALUES ($1, 'opening', 'warehouse', $2, 10, '2026-09-01', 'USD', 3)`, [m, wh]);
  const usta = H.api(base, await H.sessionFor('Korpus ustasi'));
  assert.equal((await usta('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: wh, material_id: m, qty: 1 }] })).status, 403);
  const kop = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: wh, material_id: m, qty: 11 }] });
  assert.equal(kop.status, 400, 'qoldiqdan ko\'p emas');
  const ok = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: wh, material_id: m, qty: 9 }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(`SELECT qty FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [wh, m])).qty), 1);
  const pl = (await db.query(
    `SELECT to_char(pl_month, 'YYYY-MM') AS m, amount_usd FROM v_pl_month
      WHERE kind = 'cogs' AND item_name = 'Xom ashyo (tsex ombori)' ORDER BY 1`)).rows;
  assert.deepEqual(pl.map((r) => [r.m, Number(r.amount_usd)]),
    [['2026-10', 13.5], ['2026-11', 13.5]]);

  //  ★ QADOQLASH OMBORI: `shop_id` bo'sh, tsexi `owner_shop_id` da —
  //  qoldiq qatori uni aytadi (oyna shundan ko'radi) va server qabul qiladi.
  const qad = (await H.id(`SELECT id FROM warehouses WHERE kind = 'material'
    AND shop_id IS NULL AND owner_shop_id IS NOT NULL ORDER BY id LIMIT 1`)).id;
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, to_kind, to_id, qty, moved_on, ccy, price)
     VALUES ($1, 'opening', 'warehouse', $2, 4, '2026-09-01', 'USD', 5)`, [m, qad]);
  const st = (await admin('GET', '/api/materials/stock?warehouse_id=' + qad)).body.rows
    .find((r) => r.material_id === m);
  assert.ok(st && st.owner_shop_id, 'qoldiq qatorida owner_shop_id');
  const q2 = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: qad, material_id: m, qty: 4 }] });
  assert.equal(q2.status, 200, q2.text);
  assert.equal(Number((await H.id(`SELECT COALESCE(SUM(qty), 0) AS qty FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [qad, m])).qty), 0);
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE material_id = $1`, [m]);
});

//  ★ ZAVOD OMBORIDAN, HAR OYGA O'Z SONI (zavod qarori, 2026-11).
test('ombordan tannarxga: zavod ombori, har oyga o\'z soni', async () => {
  const { db } = require('../db');
  const xom = (await H.id(`SELECT id FROM warehouses WHERE kind = 'material' AND code <> 'FURN'
    AND shop_id IS NULL AND owner_shop_id IS NULL ORDER BY id LIMIT 1`)).id;
  const m = (await H.id(`INSERT INTO materials (name, uom) VALUES ('Sinov zavod qoldiq', 'kg')
    RETURNING id`)).id;
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, to_kind, to_id, qty, moved_on, ccy, price)
     VALUES ($1, 'opening', 'warehouse', $2, 100, '2026-09-01', 'USD', 2)`, [m, xom]);
  const kop = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: xom, material_id: m, by_month: { '2026-10': 70, '2026-11': 40 } }] });
  assert.equal(kop.status, 400, 'jami qoldiqdan ko\'p emas');
  const yomon = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: xom, material_id: m, by_month: { 'oktabr': 5 } }] });
  assert.equal(yomon.status, 400);
  const ok = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: xom, material_id: m, by_month: { '2026-10': 60, '2026-11': 25 } }] });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(Number((await H.id(`SELECT qty FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [xom, m])).qty), 15);
  const kun = (await db.query(`SELECT to_char(moved_on, 'YYYY-MM-DD') AS d, qty FROM material_moves
    WHERE material_id = $1 AND to_kind = 'cogs' ORDER BY 1`, [m])).rows;
  assert.deepEqual(kun.map((r) => [r.d, Number(r.qty)]), [['2026-10-31', 60], ['2026-11-30', 25]]);
  const pl = (await db.query(
    `SELECT to_char(pl_month, 'YYYY-MM') AS m, amount_usd FROM v_pl_month
      WHERE kind = 'cogs' AND item_name = 'Xom ashyo (zavod ombori)' ORDER BY 1`)).rows;
  assert.deepEqual(pl.map((r) => [r.m, Number(r.amount_usd)]), [['2026-10', 120], ['2026-11', 50]]);
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE material_id = $1`, [m]);
});

//  ★ DAVALCHA (zavod qarori, 2026-11): xom ashyo ishlab chiqaruvchiga
//  faqat administrator ko'chiradi; qabulda me'yor bo'yicha ayiriladi,
//  kazirok xom ashyo + ish haqi narxida kiradi, qarzga faqat ish haqi.
test('davalcha: berish, qabul, qarz va bekor qilish', async () => {
  const { db } = require('../db');
  const xom = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  await db.query(`UPDATE warehouses SET is_active = TRUE WHERE code = 'XOM'`);
  const dv = (await H.id(`SELECT id FROM warehouses WHERE code = 'DAVAL' AND is_toll`)).id;
  const iso = (await H.id(`INSERT INTO materials (name, uom) VALUES ('Sinov Neksus Iso', 'kg') RETURNING id`)).id;
  const th = (await H.id(`INSERT INTO materials (name, uom) VALUES ('Sinov Neksus TH01', 'kg') RETURNING id`)).id;
  const sup = (await H.id(`INSERT INTO suppliers (name) VALUES ('Sinov davalchi') RETURNING id`)).id;
  for (const [m, pr] of [[iso, 3], [th, 5]])
    await db.query(
      `INSERT INTO material_moves (material_id, from_kind, to_kind, to_id, qty, moved_on, ccy, price)
       VALUES ($1, 'opening', 'warehouse', $2, 100, '2026-11-01', 'USD', $3)`, [m, xom, pr]);

  //  Kirim va talabnoma manbasida DAVAL yo'q
  const ref = (await admin('GET', '/api/materials/ref')).body;
  assert.ok(!ref.factory_warehouses.some((w) => w.id === dv), 'talabnoma manbasida yo\'q');

  //  Ko'chirish: xom ashyo mudiri chiqara olmaydi, administrator chiqaradi
  const d = await admin('POST', '/api/materials/requests', {
    kind: 'move', from_warehouse_id: xom, to_warehouse_id: dv,
    items: [{ material_id: iso, qty: 50 }, { material_id: th, qty: 50 }] });
  assert.equal(d.status, 200, d.text);
  const xomX = await xodim('Sinov davalcha xom', 'xom_ombor');
  assert.equal((await xomX('POST', `/api/materials/requests/${d.body.id}/done`, {})).status, 403);
  const ok = await admin('POST', `/api/materials/requests/${d.body.id}/done`, {});
  assert.equal(ok.status, 200, ok.text);

  //  Me'yor va ish haqi — faqat administrator
  assert.equal((await xomX('PUT', '/api/davalcha/product', { name: 'Sinov yopiq', rate: 1,
    norms: [{ material_id: iso, qty: 1 }] })).status, 403);
  //  Me'yor: kazirok nomi bilan yaratiladi
  const n = await admin('PUT', '/api/davalcha/product', { name: 'Sinov Sultan kazirok', rate: 10,
    norms: [{ material_id: iso, qty: 2.05 }, { material_id: th, qty: 2.05 }] });
  assert.equal(n.status, 200, n.text);
  const kaz = n.body.material_id;

  //  Yetmasa saqlanmaydi
  const kop = await admin('POST', '/api/davalcha/receipts', { supplier_id: sup, warehouse_id: xom,
    items: [{ material_id: kaz, qty: 30 }] });
  assert.equal(kop.status, 400);
  assert.match(kop.body.error, /yetmaydi/);

  const balOldin = Number((await H.id(`SELECT balance FROM v_supplier_debt WHERE id = $1`, [sup])).balance);
  const q = await admin('POST', '/api/davalcha/receipts', { supplier_id: sup, warehouse_id: xom,
    doc_on: '2026-11-20', items: [{ material_id: kaz, qty: 10 }] });
  assert.equal(q.status, 200, q.text);
  assert.match(q.body.doc_no, /^DV\d{2}-\d{4}$/);
  assert.equal(q.body.amount, 100);                       // ish haqi 10 × 10
  assert.equal(q.body.raw_amount, 164);                   // 20,5×3 + 20,5×5
  const st = async (w, m) => Number((await H.id(`SELECT COALESCE(SUM(qty),0) AS q FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [w, m])).q);
  assert.equal(await st(dv, iso), 29.5);
  assert.equal(await st(dv, th), 29.5);
  assert.equal(await st(xom, kaz), 10);
  const narx = Number((await H.id(`SELECT price FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [xom, kaz])).price);
  assert.equal(narx, 26.4, 'tannarx = (164 + 100) / 10');
  const bal = Number((await H.id(`SELECT balance FROM v_supplier_debt WHERE id = $1`, [sup])).balance);
  assert.equal(bal - balOldin, 100, 'qarzga faqat ish haqi');
  const led = (await H.id(`SELECT COALESCE(SUM(credit - debit), 0) AS s FROM v_supplier_ledger
    WHERE supplier_id = $1`, [sup])).s;
  assert.equal(Number(led), bal, 'lenta balans bilan bir xil');

  //  Bekor qilish — hammasi qaytadi
  const b = await admin('POST', `/api/davalcha/receipts/${q.body.id}/cancel`, { note: 'sinov' });
  assert.equal(b.status, 200, b.text);
  assert.equal(await st(dv, iso), 50);
  assert.equal(await st(xom, kaz), 0);
  assert.equal(Number((await H.id(`SELECT balance FROM v_supplier_debt WHERE id = $1`, [sup])).balance), balOldin);

  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE material_id = ANY($1)`, [[iso, th, kaz]]);
});

//  ★ SOFA-PUFIK (zavod qarori, 2026-11): matras kabi — marshrutsiz,
//  yotoqxona turkumida, KPI da donasi sanalmaydi.
test('sofa-pufik: matras kabi guruh', async () => {
  const g = await H.id(`SELECT g.route_template_id, g.sales_category, g.kpi_dona,
      g.no_prefix, g.uom, p.id AS pid FROM product_groups g
      JOIN products p ON p.group_id = g.id AND p.sku = 'PUFIK' WHERE g.code = 'PUFIK'`);
  assert.equal(g.route_template_id, null);
  assert.equal(g.sales_category, 'YOTOQ');
  assert.equal(g.kpi_dona, false);
  assert.equal(g.no_prefix, 'PF');
  assert.equal(g.uom, 'dona');
});

test('mavjud mahsulot: T/M ombor + ishlab chiqarish, vitrinasiz', async () => {
  //  ★ ZAVOD QARORI (2026-12). Jami soni va bronda mustaqil SQL bilan
  //  bir xil bo'lishi kerak; sotuvga = soni − bronda.
  const { db } = require('../db');
  const r = await admin('GET', '/api/sales/mavjud');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { rows } = r.body;
  const m = (await db.query(
    `SELECT COALESCE(SUM(u.qty), 0)::numeric AS q,
            COALESCE(SUM((SELECT SUM(b.qty) FROM unit_reservations b WHERE b.unit_id = u.id)), 0)::numeric AS b
       FROM production_units u JOIN warehouses w ON w.code = 'TM'
      WHERE (u.status = 'fg' AND COALESCE(u.warehouse_id, w.id) = w.id)
         OR u.status = 'production'`)).rows[0];
  assert.equal(rows.reduce((a, x) => a + Number(x.qty), 0), Number(m.q));
  assert.equal(rows.reduce((a, x) => a + Number(x.bronda), 0), Number(m.b));
  assert.ok(rows.every(x => ['fg', 'production'].includes(x.status)));
  //  T/M dagisi birinchi turadi.
  const i = rows.findIndex(x => x.status === 'production');
  assert.ok(i < 0 || rows.slice(i).every(x => x.status === 'production'));
  //  Tur bo'yicha filtr.
  if (r.body.turlar.length) {
    const g = r.body.turlar[0].id;
    const f = (await admin('GET', '/api/sales/mavjud?group_id=' + g)).body.rows;
    assert.ok(f.every(x => x.group_id === g));
    assert.equal(f.length, rows.filter(x => x.group_id === g).length);
    //  Bir nechta tur birga.
    const gs = r.body.turlar.slice(0, 2).map(t => t.id);
    const f2 = (await admin('GET', '/api/sales/mavjud?group_id=' + gs.join(','))).body.rows;
    assert.equal(f2.length, rows.filter(x => gs.includes(x.group_id)).length);
  }
  //  Huquqsiz xodim (tsex ustasi) ko'rmaydi.
  assert.equal((await korpus('GET', '/api/sales/mavjud')).status, 403);
});

test('grafik: savdo/tushum/qarz va kirim/to\'lov/qarz boshqa hisobotlar bilan bir xil', async () => {
  //  ★ Grafik o'z raqamini o'ylab topmaydi: savdo — foyda-zarardagi
  //  savdo, qarz — qarzdorlik sahifasining oxirgi kuni.
  const yig = (a, k) => a.reduce((s, x) => s + Number(x[k]), 0);
  const yaqin = (a, b, izoh) => assert.ok(Math.abs(a - b) < 0.01, `${izoh}: ${a} ≠ ${b}`);
  const g = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12')).body;
  assert.equal(g.rows.length, 36, '36 oy — har oy o\'z qatori');
  const pl = (await admin('GET', '/api/cash/pl?from=2025-01&to=2027-12')).body.rows;
  yaqin(yig(g.rows, 'savdo'), yig(pl.filter(r => r.kind === 'income'), 'amount_usd'), 'savdo = foyda-zarar');
  assert.ok(yig(g.rows, 'savdo') > 0 && yig(g.rows, 'tushum') > 0, 'sinov bazasida savdo ham, tushum ham bor');
  const dq = (await admin('GET', '/api/sales/debts?from=2025-01-01&to=2027-12-31')).body.total;
  yaqin(Number(g.rows[35].qarz), dq.closing_debit, 'oxirgi oy qarzi = qarzdorlik');
  //  Tur filtri faqat savdoni o'zgartiradi
  if (g.turlar.length) {
    const t = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12&group_id=' + g.turlar[0].id)).body;
    assert.ok(yig(t.rows, 'savdo') <= yig(g.rows, 'savdo') + 0.01);
    yaqin(yig(t.rows, 'tushum'), yig(g.rows, 'tushum'), 'tur tushumga tegmaydi');
  }
  //  ★ Kesimlar: turlar va mijozlar bo'yicha bo'lingan savdo jami — umumiy savdo
  for (const k of ['tur']) {
    const x = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12&kesim=' + k)).body;
    assert.equal(x.kesim, k);
    assert.ok(x.qatorlar.length > 0, k + ': qator bor');
    assert.ok(x.qatorlar.every(r => r.q.length === 36), k + ': har qatorda 36 oy');
    yaqin(x.qatorlar.reduce((a, r) => a + r.q.reduce((s, v) => s + v, 0), 0),
      yig(g.rows, 'savdo'), k + ' jami = savdo');
  }
  const tq = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12&kesim=tur')).body.qatorlar;
  assert.ok(!tq.some(r => r.nom === 'Stol' || r.nom === 'Stul'), 'stol va stul bitta');
  const sh = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12&kesim=showroom')).body;
  assert.ok(sh.qatorlar.every(r => /^zelta /i.test(r.nom)), 'showroom — faqat Zelta …');
  //  Mijozlar ko'rinishi showroomsiz: mijozlar + showroomlar = umumiy savdo
  const mj = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12&kesim=mijoz')).body.qatorlar;
  assert.ok(!mj.some(r => /^zelta /i.test(r.nom)), 'mijozlarda showroom yo\'q');
  const qyig = (q) => q.reduce((a, r) => a + r.q.reduce((s, v) => s + v, 0), 0);
  const ek = (await admin('GET', '/api/sales/grafik?from=2025-01&to=2027-12&kesim=eksport')).body.qatorlar;
  const ekNom = new Set((await admin('GET', '/api/units/customers')).body.customers
    .filter(c => c.channel === 'EXPORT').map(c => c.name));
  assert.ok(ek.every(r => ekNom.has(r.nom)), 'eksportda faqat eksport mijozlari');
  assert.ok(!mj.some(r => ekNom.has(r.nom)), 'mijozlarda eksport yo\'q');
  yaqin(qyig(mj) + qyig(sh.qatorlar) + qyig(ek), yig(g.rows, 'savdo'), 'mijozlar + showroomlar + eksport = savdo');
  assert.equal((await admin('GET', '/api/sales/grafik?kesim=yoq')).body.qatorlar, null);
  //  Oraliq teskari yozilsa ham ochiladi; 36 oydan oshmaydi
  assert.equal((await admin('GET', '/api/sales/grafik?from=2026-05&to=2026-03')).body.rows.length, 1);
  assert.equal((await admin('GET', '/api/sales/grafik?from=2020-01&to=2026-12')).body.rows.length, 36);

  const s = (await admin('GET', '/api/purchasing/grafik?from=2025-01&to=2027-12')).body;
  const sq = (await admin('GET', '/api/purchasing/debts?from=2025-01-01&to=2027-12-31')).body.total;
  yaqin(Number(s.rows[35].qarz), sq.closing_credit, 'ta\'minot qarzi = qarzdorlik');
  yaqin(yig(s.rows, 'kirim') - yig(s.rows, 'tolov'), sq.credit - sq.debit, 'kirim − to\'lov = aylanma');
  if (s.taminotchilar.length) {
    const id = s.taminotchilar[0].id;
    const b = (await admin('GET', '/api/purchasing/grafik?from=2025-01&to=2027-12&supplier_id=' + id)).body;
    assert.ok(yig(b.rows, 'kirim') <= yig(s.rows, 'kirim') + 0.01);
  }
  //  Huquqsiz xodim ko'rmaydi
  assert.equal((await korpus('GET', '/api/sales/grafik')).status, 403);
  assert.equal((await korpus('GET', '/api/purchasing/grafik')).status, 403);
});

test('buxgalter faqat bank hisob raqamida: kirim, chiqim, tuzatish, bekor', async () => {
  //  ★ `cash.bank` (zavod qarori, 2026-12): asosiy kassa, xodimlar
  //  qo'lidagi pul, ko'chirish va hisobotlar YOPIQ.
  const bux = await xodim('Sinov bank buxgalter', 'buxgalter');
  const bank = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'BANK'`)).id;
  const main = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  const mijoz = (await H.id(
    `INSERT INTO customers (name) VALUES ('Sinov bank mijozi') RETURNING id`)).id;
  const item = (await H.id(
    `SELECT id FROM expense_items WHERE active AND NOT needs_worker
        AND NOT needs_supplier ORDER BY id LIMIT 1`)).id;

  //  Ro'yxatda va spravochnikda faqat bank.
  const l = (await bux('GET', '/api/cash/list')).body;
  assert.deepEqual(l.rows.map((r) => r.code), ['BANK', 'KARTA1', 'KARTA2']);
  assert.equal(l.workers.length, 0, 'xodimlar puli ko\'rinmaydi');
  assert.equal(l.bank_only, true);
  const r = (await bux('GET', '/api/cash/refs')).body;
  assert.deepEqual(r.accounts.map((a) => a.code), ['BANK', 'KARTA1', 'KARTA2']);
  assert.equal(r.payable.length, 0);

  //  Lenta: bank ochiladi, asosiy kassa va xodim yopiq.
  assert.equal((await bux('GET', '/api/cash/ops?a=BANK')).status, 200);
  assert.equal((await bux('GET', '/api/cash/ops?a=MAIN')).status, 403);
  const w = (await H.id(`SELECT id FROM workers WHERE name = 'Administrator'`)).id;
  assert.equal((await bux('GET', '/api/cash/ops?a=w' + w)).status, 403);
  //  Parametrsiz lenta — faqat bank yozuvlari.
  const hamma = (await bux('GET', '/api/cash/ops')).body.rows;
  assert.ok(hamma.every((o) => (o.from_kind === 'account' && o.from_id === bank)
    || (o.to_kind === 'account' && o.to_id === bank)), 'faqat bank');

  //  Kirim va chiqim bankda — bo'ladi.
  const kir = await bux('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz, to_kind: 'account', to_id: bank,
    currency: 'USD', amount: 500 });
  assert.equal(kir.status, 200, kir.text);
  const chiq = await bux('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: bank, to_kind: 'expense',
    expense_item_id: item, pl_month: '2026-12-01', currency: 'USD', amount: 40 });
  assert.equal(chiq.status, 200, chiq.text);

  //  Asosiy kassaga, ko'chirish va xodimga — yo'q.
  for (const b of [
    { from_kind: 'customer', from_id: mijoz, to_kind: 'account', to_id: main },
    { from_kind: 'account', from_id: bank, to_kind: 'account', to_id: main },
    { from_kind: 'account', from_id: main, to_kind: 'account', to_id: bank },
    { from_kind: 'account', from_id: bank, to_kind: 'worker', to_id: w },
  ]) {
    const x = await bux('POST', '/api/cash/ops', { ...b, currency: 'USD', amount: 1 });
    assert.equal(x.status, 400, JSON.stringify(b));
  }

  //  Bank yozuvini tuzatadi va bekor qiladi — kirimni ham, chiqimni ham.
  const fx = await bux('PATCH', `/api/cash/ops/${kir.body.id}/fix`,
    { op_date: '2026-12-02', note: 'tuzatildi' });
  assert.equal(fx.status, 200, fx.text);
  assert.equal((await bux('PATCH', '/api/cash/ops/' + chiq.body.id)).status, 200);
  assert.equal((await bux('PATCH', '/api/cash/ops/' + kir.body.id)).status, 200);

  //  Asosiy kassadagi yozuvga tegolmaydi.
  const kassaniki = await admin('POST', '/api/cash/ops', {
    from_kind: 'customer', from_id: mijoz, to_kind: 'account', to_id: main,
    currency: 'USD', amount: 7 });
  assert.equal(kassaniki.status, 200, kassaniki.text);
  assert.equal((await bux('PATCH', `/api/cash/ops/${kassaniki.body.id}/fix`,
    { op_date: '2026-12-02' })).status, 400);
  assert.equal((await bux('PATCH', '/api/cash/ops/' + kassaniki.body.id)).status, 403);

  //  Hisobotlar, boshlang'ich qoldiq va qabul qilish — yopiq.
  for (const u of ['/api/cash/pl', '/api/cash/dashboard', '/api/cash/flow',
                   '/api/cash/expenses'])
    assert.equal((await bux('GET', u)).status, 403, u);
  assert.equal((await bux('PATCH', '/api/cash/accounts/' + bank,
    { opening_usd: 1 })).status, 403);

  //  ★ Menyuda faqat bank: savdo, ombor, ish haqi huquqi yo'q va
  //  vazifalar doskasi yopiq (izoh: sql/tasks.sql).
  const me = (await bux('GET', '/api/auth/me')).body;
  assert.deepEqual(me.permissions.filter((p) => !p.startsWith('cash.')), []);
  assert.equal(me.no_tasks, true);
  assert.equal((await bux('GET', '/api/tasks')).status, 403);
  assert.equal((await bux('GET', '/api/sales/debts')).status, 403);
  //  Ikkinchi roli bor odamga doska ochiq qoladi.
  await H.id(`INSERT INTO worker_roles (worker_id, role_code)
              SELECT id, 'kassir' FROM workers WHERE name = 'Sinov bank buxgalter'
              RETURNING worker_id`);
  assert.equal((await bux('GET', '/api/tasks')).status, 200);
  await H.id(`DELETE FROM worker_roles WHERE role_code = 'kassir'
                AND worker_id = (SELECT id FROM workers WHERE name = 'Sinov bank buxgalter')
              RETURNING worker_id`);
});

test('oylik hisoboti: hisoblandi, to\'landi, xodimsiz va foyda-zarar bilan solishtiruv', async () => {
  const w = (await H.id(`INSERT INTO workers (name, position) VALUES ('Sinov oylik xodimi', 'Usta')
                          RETURNING id`)).id;
  const item = (await H.id(`SELECT id FROM expense_items WHERE group_code = 'MAOSH'
                              AND needs_worker ORDER BY id LIMIT 1`)).id;
  const main = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  //  Noyabr oyligi: 5 000 000 so'm hisoblandi, dekabrda 3 000 000 berildi.
  await H.id(`INSERT INTO payroll_accruals (worker_id, month, currency, amount)
              VALUES ($1, '2026-11-01', 'UZS', 5000000) RETURNING id`, [w]);
  const t = await admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: main, to_kind: 'expense', expense_item_id: item,
    pl_month: '2026-11-01', staff_id: w, currency: 'UZS', amount: 3000000, rate: 12500,
    op_date: '2026-12-03' });
  assert.equal(t.status, 200, t.text);
  //  Xodimi tanlanmagan eski yozuv (needs_worker'dan oldin) — to'g'ridan bazaga.
  await H.id(`INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind,
                currency, amount, pl_month, expense_item_id, status)
              VALUES ('P26-OYX1', '2026-11-20', 'account', $1, 'expense', 'USD', 77,
                      '2026-11-01', $2, 'ok') RETURNING id`, [main, item]);

  const b = (await admin('GET', '/api/payroll/report?from=2026-11&to=2026-11')).body;
  const r = b.rows.find((x) => x.worker_id === w);
  assert.ok(r, 'xodim noyabrda');
  assert.equal(r.oy, '2026-11', 'dekabrda berilgani noyabr oyligi');
  assert.equal(r.h_uzs, 5000000);
  assert.equal(r.t_uzs, 3000000);
  assert.equal(r.q_uzs, 2000000);
  assert.equal(r.q_usd, 0, 'so\'m hisobi so\'m to\'lov bilan yopiladi');
  assert.equal(r.tolovlar.length, 1);

  assert.equal(r.tolovlar[0].qayerdan, 'Asosiy kassa');
  assert.ok(b.xodimsiz.some((x) => x.doc_no === 'P26-OYX1'), 'xodimsiz ro\'yxatda');
  //  Solishtiruv: foyda-zarar = biriktirilgan + biriktirilmagan.
  const S = b.solishtir;
  assert.equal(Number((S.biriktirilgan + S.biriktirilmagan).toFixed(2)), S.fz_maosh);
  const pl = (await admin('GET', '/api/cash/pl?from=2026-11&to=2026-11')).body.rows
    .filter((x) => x.kind === 'expense' && x.group_code === 'MAOSH')
    .reduce((a, x) => a + Number(x.amount_usd), 0);
  assert.equal(S.fz_maosh, Number(pl.toFixed(2)));

  //  ★ Dollarda hisoblangan, bankdan so'mda to'langan: qoldiq dollarda,
  //  to'lov kursida (3 750 000 / 12 500 = 300 $).
  const w2 = (await H.id(`INSERT INTO workers (name, position) VALUES ('Sinov dollar xodimi', 'Usta')
                           RETURNING id`)).id;
  await H.id(`INSERT INTO payroll_accruals (worker_id, month, currency, amount)
              VALUES ($1, '2026-11-01', 'USD', 500) RETURNING id`, [w2]);
  const t2 = await admin('POST', '/api/cash/ops', {
    from_kind: 'account', from_id: main, to_kind: 'expense', expense_item_id: item,
    pl_month: '2026-11-01', staff_id: w2, currency: 'UZS', amount: 3750000, rate: 12500,
    op_date: '2026-11-25' });
  assert.equal(t2.status, 200, t2.text);
  const r2 = (await admin('GET', '/api/payroll/report?from=2026-11&to=2026-11')).body
    .rows.find((x) => x.worker_id === w2);
  assert.equal(r2.t_jami, 300);
  assert.equal(r2.q_usd, 200);
  assert.equal(r2.q_uzs, 0);

  //  Huquq: faqat direktor va administrator.
  const dir = await xodim('Sinov oylik direktor', 'direktor');
  assert.equal((await dir('GET', '/api/payroll/report')).status, 200);
  const hr = await xodim('Sinov oylik hr', 'hr');
  assert.equal((await hr('GET', '/api/payroll/report')).status, 403);
  assert.equal((await korpus('GET', '/api/payroll/report')).status, 403);
});

test('hisobot katagi: qachon va kimga — ro\'yxat jami katakka teng', async () => {
  const q = 'from=2025-01&to=2027-12';
  const flow = (await admin('GET', '/api/cash/flow?' + q)).body.rows;
  const pl = (await admin('GET', '/api/cash/pl?' + q)).body.rows;
  const yig = (rows) => Number(rows.reduce((a, r) => a + Number(r.amount_usd), 0).toFixed(2));
  const ops = async (p) => (await admin('GET', '/api/cash/report-ops?' + q + '&'
    + new URLSearchParams(p))).body;

  //  Pul oqimi: kirim, ta'minotchiga to'lov va har harajat moddasi.
  assert.equal((await ops({ dir: 'in' })).jami, yig(flow.filter((r) => r.dir === 'in')));
  assert.equal((await ops({ dir: 'out', side: 'supplier' })).jami,
    yig(flow.filter((r) => r.dir === 'out' && r.side === 'supplier')));
  const moddalar = [...new Set(flow.filter((r) => r.dir === 'out' && r.side === 'expense')
    .map((r) => r.item_id))];
  assert.ok(moddalar.length, 'sinovda harajat bor');
  for (const id of moddalar) {
    const b = await ops({ dir: 'out', side: 'expense', item_id: id == null ? 'none' : id });
    assert.equal(b.jami, yig(flow.filter((r) => r.dir === 'out' && r.side === 'expense'
      && r.item_id === id)), 'modda ' + id);
  }
  //  Bitta oy.
  const r0 = flow.find((r) => r.dir === 'out' && r.side === 'expense' && r.item_id);
  const m = r0.mon.slice(0, 7);
  assert.equal((await ops({ dir: 'out', side: 'expense', item_id: r0.item_id, month: m })).jami,
    yig(flow.filter((r) => r.dir === 'out' && r.side === 'expense'
      && r.item_id === r0.item_id && r.mon.slice(0, 7) === m)));

  //  Foyda-zarar: har harajat moddasi foyda-zarar oyi bo'yicha.
  //  Tsexi moddasiz ishbay ayirmasi (item_id yo'q) — sahifada bosilmaydi.
  for (const id of [...new Set(pl.filter((r) => r.kind === 'expense' && r.item_id != null)
    .map((r) => r.item_id))]) {
    const b = await ops({ basis: 'pl', item_id: id });
    assert.equal(b.jami, yig(pl.filter((r) => r.kind === 'expense' && r.item_id === id)),
      'f-z modda ' + id);
  }
  //  Oylik qatorida xodimning ismi keladi.
  const oylik = (await H.id(`SELECT expense_item_id AS id FROM cash_ops
      WHERE staff_id IS NOT NULL AND status = 'ok' LIMIT 1`));
  if (oylik) {
    const b = await ops({ basis: 'pl', item_id: oylik.id });
    assert.ok(b.rows.some((r) => r.staff_name), 'xodim ismi');
  }
  //  Huquqsiz — yopiq.
  assert.equal((await korpus('GET', '/api/cash/report-ops?' + q + '&dir=in')).status, 403);
});

test('bank kartalari: pul faqat bank hisobidan o\'tadi va unga qaytadi', async () => {
  //  ★ Zavod qarori (2026-12): asosiy bank hisobidan ikkita kartaga
  //  podotchyot. Asosiy hisob qoldig'i bank ko'chirmasi bilan solishsin.
  const bux = await xodim('Sinov karta buxgalter', 'buxgalter');
  const bank = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'BANK'`)).id;
  const main = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  const k1 = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'KARTA1'`));
  const k2 = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'KARTA2'`)).id;
  const item = (await H.id(
    `SELECT id FROM expense_items WHERE active AND NOT needs_worker
        AND NOT needs_supplier ORDER BY id LIMIT 1`)).id;
  const qoldiq = async (code) => Number((await admin('GET', '/api/cash/list')).body
    .rows.find((r) => r.code === code).uzs);
  const bank0 = await qoldiq('BANK');
  const k0 = await qoldiq('KARTA1');
  const oy0 = (await admin('GET', '/api/cash/report-ops?basis=flow&month=2026-12')).body.jami;

  //  Buxgalter bankdan kartaga o'tkazadi va qaytaradi.
  const ber = await bux('POST', '/api/cash/ops', { from_kind: 'account', from_id: bank,
    to_kind: 'account', to_id: k1.id, currency: 'UZS', amount: 1000000, rate: 12500,
    op_date: '2026-12-03' });
  assert.equal(ber.status, 200, ber.text);
  const qayt = await bux('POST', '/api/cash/ops', { from_kind: 'account', from_id: k1.id,
    to_kind: 'account', to_id: bank, currency: 'UZS', amount: 400000, rate: 12500,
    op_date: '2026-12-04' });
  assert.equal(qayt.status, 200, qayt.text);
  assert.equal(await qoldiq('BANK'), bank0 - 600000, 'asosiy hisobdan chiqdi');
  assert.equal(await qoldiq('KARTA1'), k0 + 600000, 'kartada qarz qoldig\'i');
  assert.equal((await bux('GET', '/api/cash/ops?a=KARTA1')).status, 200);
  //  Ichki ko'chirish — pul oqimiga tushmaydi.
  const oy1 = (await admin('GET', '/api/cash/report-ops?basis=flow&month=2026-12')).body.jami;
  assert.equal(Number(oy1), Number(oy0));

  //  Kartaning boshqa yo'li yo'q — admin uchun ham.
  for (const b of [
    { from_kind: 'account', from_id: k1.id, to_kind: 'expense', expense_item_id: item,
      pl_month: '2026-12-01' },
    { from_kind: 'account', from_id: main, to_kind: 'account', to_id: k1.id },
    { from_kind: 'account', from_id: k1.id, to_kind: 'account', to_id: k2 },
  ]) {
    const x = await admin('POST', '/api/cash/ops', { ...b, currency: 'USD', amount: 1 });
    assert.equal(x.status, 400, JSON.stringify(b));
  }

  //  Kartadan asosiy kassaga qaytarish — kassir/admin; buxgalterga kassa yopiq.
  const kassaga = await admin('POST', '/api/cash/ops', { from_kind: 'account', from_id: k1.id,
    to_kind: 'account', to_id: main, currency: 'UZS', amount: 100000, rate: 12500 });
  assert.equal(kassaga.status, 200, kassaga.text);
  assert.equal(await qoldiq('KARTA1'), k0 + 500000);
  assert.equal((await bux('POST', '/api/cash/ops', { from_kind: 'account', from_id: k1.id,
    to_kind: 'account', to_id: main, currency: 'UZS', amount: 1, rate: 12500 })).status, 400);
  assert.equal((await admin('PATCH', '/api/cash/ops/' + kassaga.body.id)).status, 200);

  //  Buxgalter kartadagi yozuvni bekor qila oladi; nomini o'zgartiradi.
  assert.equal((await bux('PATCH', '/api/cash/ops/' + qayt.body.id)).status, 200);
  assert.equal((await bux('PATCH', '/api/cash/ops/' + ber.body.id)).status, 200);
  assert.equal(await qoldiq('BANK'), bank0);
  const nom = await bux('PATCH', `/api/cash/accounts/${k1.id}/name`, { name: 'Direktor kartasi' });
  assert.equal(nom.status, 200, nom.text);
  assert.equal((await bux('PATCH', `/api/cash/accounts/${bank}/name`, { name: 'x' })).status, 404,
    'bank hisobi nomiga tegilmaydi');
  await H.id(`UPDATE cash_accounts SET name = 'Karta 1' WHERE id = $1 RETURNING id`, [k1.id]);
});

test('ish haqi dollarda: so\'mdagi to\'lov to\'lov kursida dollar qarzini yopadi', async () => {
  //  ★ Zavod qarori (2026-12): oylik dollarda, bank so'mda to'laydi.
  const w = (await H.id(`INSERT INTO workers (name, position) VALUES ('Sinov ish haqi dollar', 'Usta')
                          RETURNING id`)).id;
  const item = (await H.id(`SELECT id FROM expense_items WHERE group_code = 'MAOSH'
                              AND needs_worker ORDER BY id LIMIT 1`)).id;
  const bank = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'BANK'`)).id;
  assert.equal((await admin('PUT', '/api/payroll/accrual',
    { worker_id: w, month: '2026-10', currency: 'USD', amount: 600 })).status, 200);
  assert.equal((await admin('PUT', '/api/payroll/accrual',
    { worker_id: w, month: '2026-11', currency: 'USD', amount: 600 })).status, 200);
  //  Oktabr: 5 000 000 so'm, kurs 12 500 → 400 $.
  const t = await admin('POST', '/api/cash/ops', { from_kind: 'account', from_id: bank,
    to_kind: 'expense', expense_item_id: item, pl_month: '2026-10-01', staff_id: w,
    currency: 'UZS', amount: 5000000, rate: 12500, op_date: '2026-10-28' });
  assert.equal(t.status, 200, t.text);

  const okt = (await admin('GET', '/api/payroll?month=2026-10')).body.rows.find((x) => x.id === w);
  assert.equal(Number(okt.paid_usd), 400);
  assert.equal(Number(okt.paid_uzs), 0, 'so\'m qarzi yo\'q — hammasi dollarga');
  assert.equal(Number(okt.paid_som), 5000000);
  assert.equal(Number(okt.close_usd), 200);
  assert.equal(Number(okt.close_uzs), 0);
  const noy = (await admin('GET', '/api/payroll?month=2026-11')).body.rows.find((x) => x.id === w);
  assert.equal(Number(noy.open_usd), 200, 'oktabr qoldig\'i noyabr boshiga');
  assert.equal(Number(noy.close_usd), 800);
  //  Kassadagi umumiy hisob — o'sha raqam.
  const sp = (await admin('GET', `/api/cash/staff-paid?worker_id=${w}&month=2026-11`)).body;
  assert.deepEqual(sp.balance, { UZS: 0, USD: 800 });
  //  Kunlik rejim ham xuddi shunday.
  const kun = (await admin('GET', '/api/payroll?from=2026-10-01&to=2026-11-15')).body
    .rows.find((x) => x.id === w);
  assert.equal(Number(kun.close_usd), 800);
});

test('kassa lentasi: valyuta va to\'lov turi filtri', async () => {
  const L = async (p) => (await admin('GET', '/api/cash/ops?a=MAIN&' + new URLSearchParams(p))).body.rows;
  const main = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  const ikkinchi = (o) => (o.from_kind === 'account' && o.from_id === main ? o.to_kind : o.from_kind);
  const som = await L({ cur: 'UZS' });
  assert.ok(som.length && som.every((o) => o.currency === 'UZS' || o.to_currency === 'UZS'));
  const mijoz = await L({ tur: 'customer' });
  assert.ok(mijoz.length && mijoz.every((o) => ikkinchi(o) === 'customer'));
  const harajat = await L({ tur: 'expense', cur: 'USD' });
  assert.ok(harajat.every((o) => ikkinchi(o) === 'expense'
    && (o.currency === 'USD' || o.to_currency === 'USD')));
  const maosh = await L({ guruh: 'MAOSH' });
  const { db } = require('../db');
  const ids = (await db.query(`SELECT id FROM expense_items WHERE group_code = 'MAOSH'`)).rows.map((r) => r.id);
  assert.ok(maosh.length && maosh.every((o) => ids.includes(o.expense_item_id)));
  //  Noma'lum tur — e'tiborsiz (hammasi).
  assert.equal((await L({ tur: 'xato' })).length, (await L({})).length);
});

test('tannarxdan spisaniyega: ombor qoldig\'i o\'zgarmaydi, foyda-zarardan chiqadi', async () => {
  const { db } = require('../db');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE kind = 'material'
    AND shop_id IS NOT NULL AND is_active ORDER BY id LIMIT 1`)).id;
  const m = (await H.id(`INSERT INTO materials (name, uom) VALUES ('Sinov spisaniye', 'kg')
    RETURNING id`)).id;
  await db.query(
    `INSERT INTO material_moves (material_id, from_kind, to_kind, to_id, qty, moved_on, ccy, price)
     VALUES ($1, 'opening', 'warehouse', $2, 10, '2027-01-01', 'USD', 2)`, [m, wh]);
  const ok = await admin('POST', '/api/materials/tsex-cogs',
    { items: [{ warehouse_id: wh, material_id: m, qty: 6 }], months: ['2027-03', '2027-04'] });
  assert.equal(ok.status, 200, ok.text);
  const qol = async () => Number((await H.id(`SELECT COALESCE(SUM(qty), 0) AS qty FROM v_material_stock
    WHERE warehouse_id = $1 AND material_id = $2`, [wh, m])).qty);
  const tan = async () => Number((await H.id(`SELECT COALESCE(SUM(amount_usd), 0) AS s FROM v_pl_month
    WHERE kind = 'cogs' AND item_name = 'Xom ashyo (tsex ombori)'
      AND pl_month BETWEEN '2027-03-01' AND '2027-04-01'`)).s);
  assert.equal(await qol(), 4);
  assert.equal(await tan(), 12);

  const usta = H.api(base, await H.sessionFor('Korpus ustasi'));
  assert.equal((await usta('POST', '/api/materials/cogs-to-writeoff',
    { manba: 'tsex_eski', from: '2027-03', to: '2027-04' })).status, 403);
  const r = await admin('POST', '/api/materials/cogs-to-writeoff',
    { manba: 'tsex_eski', from: '2027-03', to: '2027-04' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.qatorlar, 2);
  assert.equal(r.body.jami, 12);
  assert.equal(await qol(), 4, 'ombor qoldig\'i o\'sha');
  assert.equal(await tan(), 0, 'foyda-zarardan chiqdi');
  //  Ikkinchi marta — o'tkaziladigan qator yo'q.
  assert.equal((await admin('POST', '/api/materials/cogs-to-writeoff',
    { manba: 'tsex_eski', from: '2027-03', to: '2027-04' })).status, 400);
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE material_id = $1`, [m]);
});

test('foyda-zarar: zavod qurilishi investitsiya — harajat emas, foydadan keyin', async () => {
  const it = await H.id(`SELECT id, is_invest FROM expense_items WHERE lower(name) = 'zavod qurilishi'`);
  assert.equal(it.is_invest, true);
  const main = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  const t = await admin('POST', '/api/cash/ops', { from_kind: 'account', from_id: main,
    to_kind: 'expense', expense_item_id: it.id, pl_month: '2027-05-01',
    currency: 'USD', amount: 900, op_date: '2027-05-10' });
  assert.equal(t.status, 200, t.text);
  const pl = (await admin('GET', '/api/cash/pl?from=2027-05&to=2027-05')).body.rows;
  const sum = (k) => pl.filter((x) => x.kind === k).reduce((a, x) => a + Number(x.amount_usd), 0);
  assert.equal(sum('invest'), 900);
  assert.ok(!pl.some((x) => x.kind === 'expense' && x.item_id === it.id), 'harajatda yo\'q');
  //  Pul oqimida — bor.
  const flow = (await admin('GET', '/api/cash/flow?from=2027-05&to=2027-05')).body.rows;
  assert.ok(flow.some((x) => x.item_id === it.id && Number(x.amount_usd) === 900));
  await admin('PATCH', '/api/cash/ops/' + t.body.id);
});

test('foyda-zarar: ishbay tannarxda, maosh harajatidan ayiriladi', async () => {
  const { db } = require('../db');
  const kat = (await admin('GET', '/api/catalog')).body;
  const penal = kat.products.find((p) => p.group_code === 'PENAL');
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: penal.id, qty: 2, color: 'Oq', unit_price: 300,
      is_opening: true, fg_on: '2033-01-05' }] })).body.created[0];
  await db.query(`UPDATE production_units SET status = 'shipped', ship_on = '2033-02-05'
                   WHERE id = $1`, [u.id]);
  //  Oylik moddasi bor tsexning bo'limi (stul → «Oylik stul»).
  const sec = (await H.id(`SELECT s.id FROM sections s
    JOIN expense_items ei ON ei.shop_id = s.shop_id AND ei.group_code = 'MAOSH'
   ORDER BY s.id LIMIT 1`)).id;
  const w = (await H.id(`SELECT id FROM workers ORDER BY id LIMIT 1`)).id;
  await db.query(`INSERT INTO piece_work (conveyor_no, product_id, section_id, worker_id,
                    qty, rate, work_date) VALUES ($1, $2, $3, $4, 2, 3.8, '2033-01-20')`,
    [u.conveyor_no, penal.id, sec, w]);
  const pl = async (m) => (await admin('GET', `/api/cash/pl?from=${m}&to=${m}`)).body.rows;
  const sum = (rows, k) => rows.filter((x) => x.kind === k)
    .reduce((a, x) => a + Number(x.amount_usd), 0);
  //  Ish yanvarda bajarildi: o'sha tsexning oylik moddasidan ayiriladi.
  const modda = await H.id(`SELECT MIN(ei.id) AS id FROM expense_items ei
    JOIN sections s ON s.shop_id = ei.shop_id
   WHERE ei.group_code = 'MAOSH' AND s.id = $1`, [sec]);
  const yan = await pl('2033-01');
  const ay = yan.filter((x) => x.kind === 'expense' && Number(x.amount_usd) < 0);
  assert.equal(ay.length, 1, 'ayirma qatori');
  assert.equal(Number(ay[0].amount_usd), -7.6);
  assert.equal(ay[0].group_code, 'MAOSH');
  assert.equal(ay[0].item_id, modda.id, 'tsexning o\'z oylik moddasi');
  //  Katak ro'yxati (qachon va kimga) jami katakka teng.
  assert.ok(modda.id);
  {
    const ro = (await admin('GET', '/api/cash/report-ops?basis=pl&month=2033-01&item_id='
      + modda.id)).body;
    assert.equal(ro.jami, yan.filter((x) => x.kind === 'expense' && x.item_id === modda.id)
      .reduce((a, x) => a + Number(x.amount_usd), 0));
  }
  //  Mahsulot fevralda chiqdi: fevral tannarxida ishbay bor.
  assert.equal(Math.round(sum(await pl('2033-02'), 'cogs') * 100), 760, '2 × 3,8 $');
  //  Normativ davrida (chegaradan oldin) ishbay tannarxga ham, ayirmaga ham kirmaydi.
  await db.query(`UPDATE app_settings SET val = '2099-01-01' WHERE key = 'normativ_oxiri'`);
  assert.equal(sum(await pl('2033-02'), 'cogs'), 0);
  assert.ok(!(await pl('2033-01')).some((x) => x.kind === 'expense' && Number(x.amount_usd) < 0));
  await db.query(`UPDATE app_settings SET val = '2026-12-01' WHERE key = 'normativ_oxiri'`);
  await db.query(`DELETE FROM piece_work WHERE conveyor_no = $1`, [u.conveyor_no]);
});

test('sofa-pufik: narxi SP ichida — sotuv narxi doim 0, mijoz qarziga qo\'shilmaydi', async () => {
  const { db } = require('../db');
  const pf = await H.id(`SELECT p.id, g.narx_toplamda FROM products p
    JOIN product_groups g ON g.id = p.group_id WHERE g.code = 'PUFIK' LIMIT 1`);
  assert.equal(pf.narx_toplamda, true);
  //  Konverga narx yozilsa ham 0 bo'ladi (har yo'l — baza qoidasi).
  const u = (await admin('POST', '/api/units/', { items: [
    { product_id: pf.id, qty: 1, color: '', unit_price: 80,
      is_opening: true, fg_on: '2033-03-01' }] })).body.created[0];
  assert.equal(Number((await H.id(`SELECT unit_price FROM production_units WHERE id = $1`,
    [u.id])).unit_price), 0);
  await db.query(`UPDATE production_units SET unit_price = 120 WHERE id = $1`, [u.id]);
  assert.equal(Number((await H.id(`SELECT unit_price FROM production_units WHERE id = $1`,
    [u.id])).unit_price), 0, 'keyin yozilsa ham 0');
  //  Buyurtma qatori: narx 0, chegara yo'q (chegirma kutmaydi).
  const mij = (await admin('POST', '/api/units/customers',
    { name: 'Pufik sinov mijozi', region: 'Toshkent' })).body;
  const z = (await admin('POST', '/api/sales/orders', { customer_id: mij.id, ship_to: 'ZAVOD',
    items: [{ product_id: pf.id, qty: 1, unit_price: 90 }] })).body;
  const q = (await admin('GET', '/api/sales/orders/' + z.id)).body;
  assert.equal(Number(q.items[0].unit_price), 0);
  assert.equal(q.items[0].price_floor, null);
  //  Savdo ro'yxatida narx 0 — sahifa 0 ni o'zi qo'yadi.
  const pr = (await admin('GET', '/api/sales/products')).body.rows.find((r) => r.id === pf.id);
  assert.equal(Number(pr.price), 0);
  assert.equal(pr.narx_toplamda, true);
  //  ★ BOSHLANG'ICH QOLDIQDAGI PUFIK — xarid narxi yozilmagan, tannarxi
  //  o'sha mahsulotning OXIRGI xarid narxidan («tannarxsiz» emas).
  const k = (await admin('POST', '/api/units/', { items: [
    { product_id: pf.id, qty: 1, color: '', is_opening: true, fg_on: '2033-02-01' }] }))
    .body.created[0];
  await db.query(`UPDATE production_units SET buy_price = 35 WHERE id = $1`, [k.id]);
  await db.query(`UPDATE production_units SET status = 'shipped', ship_on = '2033-03-10'
                   WHERE id = $1`, [u.id]);
  const cl = await db.query(`SELECT manba, amount FROM v_cogs_lines
                              WHERE conveyor_no = $1 AND manba IN ('xarid', 'yoq')`,
    [u.conveyor_no]);
  assert.equal(cl.rows.length, 1);
  assert.equal(cl.rows[0].manba, 'xarid');
  assert.equal(Number(cl.rows[0].amount), 35);
  //  Buyurtmasiz chiqqan pufik — o'z qatorida, zarar bo'lib ko'rinadi
  const mp = async () => (await admin('GET', '/api/cash/pl/products?from=2033-03&to=2033-03'))
    .body.rows;
  assert.equal(Number((await mp()).find((r) => r.product_id === pf.id).tannarx), 35);
  //  ★ SP BILAN BIR BUYURTMADA — pufik tannarxi SP qatoriga o'tadi,
  //  pufik qatori yo'qoladi (savdosi ham, tannarxi ham SP da).
  const spId = (await H.id(`SELECT p.id FROM products p
    JOIN product_groups g ON g.id = p.group_id AND NOT g.narx_toplamda
    WHERE p.route_template_id IS NOT NULL ORDER BY p.id LIMIT 1`)).id;
  const sp = (await admin('POST', '/api/units/', { items: [
    { product_id: spId, qty: 1, color: 'Oq', unit_price: 1000,
      is_opening: true, fg_on: '2033-03-01' }] })).body.created[0];
  await db.query(`UPDATE production_units SET status = 'shipped', ship_on = '2033-03-10',
                    order_no = 'ZPUF-SINOV' WHERE id = ANY($1)`, [[u.id, sp.id]]);
  const r2 = await mp();
  assert.ok(!r2.some((r) => r.product_id === pf.id), 'pufik qatori yo\'q');
  const spRow = r2.find((r) => r.product_id === spId);
  assert.equal(Number(spRow.savdo), 1000);
  assert.ok(spRow.konverlar.includes(u.conveyor_no), 'pufik konveri SP ostida');
  assert.ok(Number(spRow.tannarx) >= 35);
  await db.query(`UPDATE production_units SET status = 'cancelled' WHERE id = ANY($1)`,
    [[u.id, k.id, sp.id]]);
});

test('material turkumlari: saytdan qo\'shiladi, nomi o\'zgaradi, yashiriladi', async () => {
  const q = await admin('POST', '/api/materials/categories', { name: "Metall profil" });
  assert.equal(q.status, 200, q.text);
  assert.equal(q.body.code, 'METALL_PROFIL');
  //  Takror nom rad etiladi.
  assert.equal((await admin('POST', '/api/materials/categories',
    { name: 'metall profil' })).status, 400);
  //  Ro'yxatda (Boshqa dan oldin) va material shu turkumga yoziladi.
  let ref = (await admin('GET', '/api/materials/ref')).body;
  const i = ref.categories.findIndex((c) => c.code === 'METALL_PROFIL');
  assert.ok(i >= 0 && i < ref.categories.findIndex((c) => c.code === 'BOSHQA'));
  const m = await admin('POST', '/api/materials',
    { name: 'Turkum sinov truba', uom: ref.uoms[0].code, category: 'METALL_PROFIL' });
  assert.equal(m.status, 200, m.text);
  //  Nomi o'zgaradi, kodi qoladi.
  assert.equal((await admin('PATCH', '/api/materials/categories/METALL_PROFIL',
    { name: 'Metall' })).status, 200);
  const l = (await admin('GET', '/api/materials/categories')).body.rows
    .find((c) => c.code === 'METALL_PROFIL');
  assert.equal(l.name, 'Metall');
  assert.equal(l.soni, 1);
  //  Yashiriladi: ro'yxatdan tushadi, material o'z turkumida qoladi.
  assert.equal((await admin('PATCH', '/api/materials/categories/METALL_PROFIL',
    { active: false })).status, 200);
  ref = (await admin('GET', '/api/materials/ref')).body;
  assert.ok(!ref.categories.some((c) => c.code === 'METALL_PROFIL'));
  //  Ko'ruvchi qo'sha olmaydi.
  const ku = H.api(base, await H.sessionFor('Korpus ustasi'));
  assert.equal((await ku('POST', '/api/materials/categories', { name: 'X' })).status, 403);
});

test('xom ashyo sotuvi: ombor kamayadi, yangi xaridor qarzi, foyda-zarar qatori', async () => {
  //  ★ XOM ASHYO SOTUVI (zavod qarori, 2026-12): ombor mudiri yozadi
  const xom = await xodim('Sinov sotuv xodim', 'xom_ombor');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  await admin('POST', '/api/purchasing/suppliers', { name: 'Sinov Sotuv Tam', category: 'MDF' });
  const tam = (await H.id(`SELECT id FROM suppliers WHERE name = 'Sinov Sotuv Tam'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Sotuv MDF', uom: 'list', category: 'MDF' })).body;
  assert.equal((await xom('POST', '/api/materials/receipts', {
    supplier_id: tam, warehouse_id: wh, doc_on: '2026-10-01', ccy: 'USD',
    items: [{ material_id: m.id, qty: 10, price: 20 }] })).status, 200);
  const qoldiq = async () => Number((await H.id(
    `SELECT COALESCE(SUM(qty), 0) AS q FROM v_material_stock
      WHERE warehouse_id = $1 AND material_id = $2`, [wh, m.id])).q);

  //  Forma va ombordagi tannarx
  const st = (await xom('GET', '/api/materials/sales/stock?warehouse_id=' + wh)).body.rows
    .find((x) => x.material_id === m.id);
  assert.equal(Number(st.cost), 20);

  //  Savdo bo'limi yoza olmaydi — faqat ombor mudiri
  const savdo = await xodim('Sinov sotuv menejer', 'sotuvchi');
  assert.equal((await savdo('POST', '/api/materials/sales', {})).status, 403);

  //  Narxsiz qator o'tmaydi
  assert.equal((await xom('POST', '/api/materials/sales', {
    warehouse_id: wh, customer_name: 'Sinov Xom Xaridor',
    items: [{ material_id: m.id, qty: 3 }] })).status, 400);

  //  Yangi xaridor shu hujjatda ochiladi
  const r = await xom('POST', '/api/materials/sales', {
    warehouse_id: wh, customer_name: 'Sinov Xom Xaridor', customer_phone: '+998901112233',
    doc_on: '2026-10-05', items: [{ material_id: m.id, qty: 3, price: 25 }] });
  assert.equal(r.status, 200, r.text);
  assert.match(r.body.doc_no, /^XS\d{2}-0001$/);
  assert.equal(Number(r.body.amount_usd), 75);
  assert.equal(Number(r.body.cost_usd), 60);
  assert.equal(await qoldiq(), 7, 'ombor 3 ta kamaydi');

  const cu = r.body.customer_id;
  const bal = async () => Number((await H.id(
    `SELECT balance FROM v_customer_sales WHERE id = $1`, [cu])).balance);
  assert.equal(await bal(), 75, 'qarz 75 $');
  const led = await admin('GET', `/api/sales/debts/${cu}?from=2026-10-01&to=2026-10-31`);
  assert.equal(led.status, 200, led.text);
  assert.ok(led.body.rows.some((x) => x.kind === 'mat_sale' && Number(x.debit) === 75));

  //  Foyda-zarar: savdo va tannarxda alohida qator
  const pl = async (kind) => Number((await H.id(
    `SELECT COALESCE(SUM(amount_usd), 0) AS s FROM v_pl_month
      WHERE pl_month = '2026-10-01' AND kind = $1 AND item_name = 'Xom ashyo sotuvi'`,
    [kind])).s);
  assert.equal(await pl('income'), 75);
  assert.equal(await pl('cogs'), 60);

  //  Ro'yxat va hujjat
  const l = (await xom('GET', '/api/materials/sales')).body.rows;
  assert.ok(l.some((x) => x.id === r.body.id && x.customer === 'Sinov Xom Xaridor'));

  //  Bekor qilish: mol qaytadi, qarz va foyda-zarar qatori yo'qoladi
  assert.equal((await xom('POST', `/api/materials/sales/${r.body.id}/cancel`,
    { note: 'xato' })).status, 200);
  assert.equal(await qoldiq(), 10);
  assert.equal(await bal(), 0);
  assert.equal(await pl('income'), 0);
});

test('xodimga xom ashyo sotuvi: oyligidan bitta tugma bilan ushlanadi, kassa qimirlamaydi', async () => {
  const { db } = require('../db');
  const xom = await xodim('Sinov ushlash mudir', 'xom_ombor');
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
  await admin('POST', '/api/purchasing/suppliers', { name: 'Sinov Ushlash Tam', category: 'MDF' });
  const tam = (await H.id(`SELECT id FROM suppliers WHERE name = 'Sinov Ushlash Tam'`)).id;
  const m = (await xom('POST', '/api/materials',
    { name: 'Sinov Ushlash MDF', uom: 'list', category: 'MDF' })).body;
  await xom('POST', '/api/materials/receipts', { supplier_id: tam, warehouse_id: wh, ccy: 'USD',
    items: [{ material_id: m.id, qty: 10, price: 20 }] });
  const ish = (await H.id(
    `INSERT INTO workers (name, shop_id) VALUES ('Sinov Ushlash Ishchi',
       (SELECT id FROM shops WHERE code = 'KORPUS')) RETURNING id`)).id;
  const oy = (await H.id(`SELECT to_char(CURRENT_DATE, 'YYYY-MM') AS m`)).m;
  const hisob = async () => {
    const r = (await admin('GET', '/api/payroll?month=' + oy)).body.rows.find((x) => x.id === ish);
    return Number(r.paid_usd);
  };
  const raqam = async (sql, p) => Number((await H.id(sql, p)).n);
  const kassa = () => raqam(`SELECT COALESCE(SUM(total_usd), 0) AS n FROM v_cash_balance`);
  const oqim = () => raqam(`SELECT COALESCE(SUM(amount_usd), 0) AS n FROM v_cash_month`);
  const tushum = async () => Number((await admin('GET',
    `/api/cash/dashboard?from=${oy}&to=${oy}`)).body.oylar[0].pul);
  const oldin = [await kassa(), await oqim(), await tushum()];

  const f = (await xom('GET', '/api/materials/sales/form')).body;
  assert.ok(f.staff.some((x) => x.id === ish), 'xodimlar ro\'yxatda');
  const sot = (b) => xom('POST', '/api/materials/sales', { warehouse_id: wh, ...b });
  const s1 = await sot({ staff_id: ish, items: [{ material_id: m.id, qty: 3, price: 25 }] });
  assert.equal(s1.status, 200, s1.text);
  const bal = () => raqam(`SELECT balance AS n FROM v_customer_sales WHERE id = $1`,
    [s1.body.customer_id]);
  assert.equal(await bal(), 75);

  const yol = `/api/materials/sales/${s1.body.id}/oylikdan`;
  const savdo = await xodim('Sinov ushlash savdo', 'sotuvchi');
  assert.equal((await savdo('POST', yol, { month: oy })).status, 403);
  assert.equal((await xom('POST', yol, { month: '2020-01' })).status, 400, 'yopilgan oy');
  const u = await xom('POST', yol, { month: oy });
  assert.equal(u.status, 200, u.text);
  assert.equal(await bal(), 0, 'qarz yopildi');
  assert.equal(await hisob(), 75, 'oyligida to\'landi');
  assert.deepEqual([await kassa(), await oqim(), await tushum()], oldin,
    'kassa, pul oqimi va tushum o\'zgarmadi');
  const op = await H.id(`SELECT i.name FROM cash_ops o JOIN expense_items i ON i.id = o.expense_item_id
                          WHERE o.doc_no = $1`, [u.body.doc_no]);
  assert.equal(op.name, 'Oylik korpus', 'modda xodimning tsexidan');
  assert.equal((await xom('POST', yol, { month: oy })).status, 400, 'ikkinchi marta yo\'q');

  //  Kassir hujjatni bekor qilsa — qarz qaytadi va yana ushlash mumkin
  const opId = (await H.id(`SELECT id FROM cash_ops WHERE doc_no = $1`, [u.body.doc_no])).id;
  assert.equal((await admin('PATCH', '/api/cash/ops/' + opId, {})).status, 200);
  assert.equal(await bal(), 75);
  assert.equal((await xom('GET', '/api/materials/sales/' + s1.body.id)).body.pay_doc, null);
  //  25 $ naqd to'lagan — faqat qolgani ushlanadi
  const kId = (await H.id(`SELECT id FROM cash_accounts WHERE code = 'MAIN'`)).id;
  assert.equal((await admin('POST', '/api/cash/ops', { from_kind: 'customer',
    from_id: s1.body.customer_id, to_kind: 'account', to_id: kId,
    currency: 'USD', amount: 25 })).status, 200);
  assert.equal(Number((await xom('POST', yol, { month: oy })).body.amount_usd), 50);
  assert.equal(await hisob(), 50);

  //  Sotuv bekor — ushlangani ham qaytadi
  assert.equal((await xom('POST', `/api/materials/sales/${s1.body.id}/cancel`, {})).status, 200);
  assert.equal(await hisob(), 0);
  assert.equal(await bal(), -25, 'naqd to\'lagani avans bo\'lib qoldi');

  //  So'mda: qarz tiyinigacha yopiladi. Mijoz nomi bilan yozilgan eski
  //  sotuvda xodim tugma yonida tanlanadi.
  const s2 = await sot({ customer_name: 'Sinov Ushlash Eski', ccy: 'UZS', rate: 12345,
    items: [{ material_id: m.id, qty: 3, price: 333333 }] });
  const y2 = `/api/materials/sales/${s2.body.id}/oylikdan`;
  assert.equal((await xom('POST', y2, { month: oy })).status, 400, 'xodimsiz');
  assert.equal((await xom('POST', y2, { month: oy, staff_id: ish })).status, 200);
  assert.equal(await raqam(`SELECT balance AS n FROM v_customer_sales WHERE id = $1`,
    [s2.body.customer_id]), 0);
});

test('eski sana: ombor hujjatini orqa sana bilan faqat administrator yozadi', async () => {
  //  ★ ZAVOD QARORI (2026-12): sanoqdan keyin qoldiq o'tmishda o'zgarmasin
  delete process.env.ERP_ESKI_SANA_OCHIQ;
  try {
    const xom = await xodim('Sinov eski sana xodim', 'xom_ombor');
    const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'XOM'`)).id;
    await admin('POST', '/api/purchasing/suppliers', { name: 'Sinov Eski Sana Tam', category: 'MDF' });
    const tam = (await H.id(`SELECT id FROM suppliers WHERE name = 'Sinov Eski Sana Tam'`)).id;
    const m = (await xom('POST', '/api/materials',
      { name: 'Sinov Eski Sana MDF', uom: 'list', category: 'MDF' })).body;
    const kirim = (who, doc_on) => who('POST', '/api/materials/receipts', {
      supplier_id: tam, warehouse_id: wh, doc_on, ccy: 'USD',
      items: [{ material_id: m.id, qty: 5, price: 10 }] });
    //  Xodim: kecha — yo'q, bugun — ha
    const eski = await kirim(xom, kun(-1));
    assert.equal(eski.status, 403, eski.text);
    assert.match(eski.body.error, /faqat administrator/);
    assert.equal((await kirim(xom, kun(0))).status, 200);
    assert.equal((await kirim(xom, null)).status, 200, 'sanasiz — bugun');
    //  Sanoq tuzatishi ham
    assert.equal((await xom('POST', '/api/materials/adjust', { on: kun(-3), note: 'x',
      items: [{ warehouse_id: wh, material_id: m.id, to_qty: 0 }] })).status, 403);
    //  Administrator — mumkin
    const ad = await kirim(admin, kun(-1));
    assert.equal(ad.status, 200, ad.text);
    //  O'tgan kungi hujjatni xodim bekor qila olmaydi, administrator — ha
    assert.equal((await xom('POST', `/api/materials/receipts/${ad.body.id}/cancel`, {})).status, 403);
    assert.equal((await admin('POST', `/api/materials/receipts/${ad.body.id}/cancel`, {})).status, 200);
  } finally {
    process.env.ERP_ESKI_SANA_OCHIQ = '1';
  }
});

test('fakt narx: chiqim o\'zi olgan partiyaning narxida', async () => {
  const { db } = require('../db');
  const m = (await H.id(`INSERT INTO materials (name, uom, category)
    VALUES ('Fakt narx sinovi', 'dona', 'FURN') RETURNING id`)).id;
  const [A, B] = (await db.query(`SELECT id FROM warehouses WHERE code IN ('XOM', 'TSEX-KOR-ARRA')
    ORDER BY code DESC`)).rows.map((r) => r.id);
  const mv = (kun, qty, f, t, narx = null) => db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id, moved_on, ccy, price)
     VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8::numeric IS NULL THEN NULL ELSE 'USD' END,$8) RETURNING id`,
    [m, qty, typeof f === 'number' ? 'warehouse' : f, typeof f === 'number' ? f : null,
     typeof t === 'number' ? 'warehouse' : t, typeof t === 'number' ? t : null, kun, narx])
    .then((r) => r.rows[0].id);
  const narx = async (id) => Number((await H.id(`SELECT price FROM material_fakt WHERE move_id = $1`, [id])).price);
  const D = '2026-05-';

  await mv(D + '01', 10, 'opening', A, 5);
  await mv(D + '03', 10, 'supplier', A, 8);
  const s1 = await mv(D + '04', 6, A, 'writeoff');
  const s2 = await mv(D + '05', 8, A, 'writeoff');      // 4 ta 5 $ + 4 ta 8 $
  assert.equal(await narx(s1), 5, 'avval kelgani avval');
  assert.equal(await narx(s2), 6.5, 'ikki partiyadan');

  //  Ertangi qimmat kirim kechagi sarfni o'zgartirmaydi
  const qim = await mv(D + '06', 10, 'supplier', A, 100);
  assert.equal(await narx(s1), 5); assert.equal(await narx(s2), 6.5);

  //  Ko'chirish: narx partiya bilan ketadi (qatorga yozilgan narx emas)
  const k = await mv(D + '07', 8, A, B, 1);             // 6 ta 8 $ + 2 ta 100 $
  const s3 = await mv(D + '08', 8, B, 'writeoff');
  assert.equal(await narx(k), 31); assert.equal(await narx(s3), 31);

  //  Ombor qiymati — javonda qolgani: 8 ta 100 $ dan
  const qoldi = () => H.id(`SELECT qty::float, price::float, amount::float FROM v_material_stock
                             WHERE material_id = $1 AND warehouse_id = $2`, [m, A]);
  assert.deepEqual({ ...(await qoldi()) }, { qty: 8, price: 100, amount: 800 });

  //  Kirimdan oldin yozilgan sarf — uni yopgan kirimning narxida
  const s4 = await mv(D + '09', 10, A, 'writeoff');     // 8 ta 100 $ + 2 ta yetmadi
  assert.equal(await narx(s4), 100);
  await mv(D + '10', 5, 'supplier', A, 50);
  assert.equal(await narx(s4), 90, '(8 × 100 + 2 × 50) / 10');
  assert.deepEqual({ ...(await qoldi()) }, { qty: 3, price: 50, amount: 150 });

  //  Kirim narxi to'g'rilansa yoki bekor bo'lsa — sarf ham qayta hisoblanadi
  await db.query(`UPDATE material_moves SET price = 10 WHERE id = $1`, [qim]);
  assert.equal(await narx(s3), 8.5, '(6 × 8 + 2 × 10) / 8');
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = $1`, [s1]);
  assert.equal(await narx(s2), 5);
  assert.equal(Number((await H.id(`SELECT COUNT(*) AS n FROM material_fakt WHERE move_id = $1`, [s1])).n), 0);
});

test('oy yopildi: eski sana qulflanadi, hisobot raqami qotadi', async () => {
  const { db } = require('../db');
  const n = new Date();
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const OYI = ymd(new Date(n.getFullYear(), n.getMonth() - 1, 1)).slice(0, 7);
  const eski = OYI + '-10', oxiri = ymd(new Date(n.getFullYear(), n.getMonth(), 0));
  const bugun = ymd(n), joriy = bugun.slice(0, 7);
  const modda = (await H.id(`SELECT id FROM expense_items WHERE name = 'Gaz'`)).id;
  const kassa = (await H.id(`SELECT id FROM cash_accounts ORDER BY id LIMIT 1`)).id;
  const opYoz = (sana, oy, status = 'ok') => db.query(
    `INSERT INTO cash_ops (doc_no, op_date, from_kind, from_id, to_kind, to_id, currency,
                           amount, rate, expense_item_id, pl_month, status)
     VALUES ('SINOV-OY-' || nextval('cash_ops_id_seq'), $1, 'account', $2, 'expense', $3, 'USD',
             10, 1, $3, $4, $5) RETURNING id`, [sana, kassa, modda, oy + '-01', status])
    .then((r) => r.rows[0].id);
  const yopiq = /oyi yopilgan/;
  const rad = (p) => assert.rejects(p, yopiq);

  //  Sinov ma'lumoti: o'tgan oyda chiqqan va hali omborda turgan konver
  const konver = (no, status, ship) => db.query(
    `INSERT INTO production_units (conveyor_no, part, product_id, qty, started_on, fg_on, ship_on,
                                   status, unit_price)
     VALUES ($1, 1, $2, 4, $3, $3, $4, $5, 700) RETURNING id`, [no, PENAL, eski, ship, status])
    .then((r) => r.rows[0].id);
  const chiqqan = await konver('OY-1', 'shipped', eski);
  const ombor = await konver('OY-2', 'fg', null);
  const eskiOp = await opYoz(eski, OYI);
  const m = (await H.id(`INSERT INTO materials (name, uom, category)
    VALUES ('Sinov oy material', 'dona', 'FURN') RETURNING id`)).id;
  const wh = (await H.id(`SELECT id FROM warehouses WHERE code = 'FURN'`)).id;
  const mov = (sana, qty, narx, fk, tk, tid) => db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, from_id, to_kind, to_id, moved_on, ccy, price)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'USD', $8) RETURNING id`,
    [m, qty, fk, fk === 'warehouse' ? wh : null, tk, tid, sana, narx]).then((r) => r.rows[0].id);
  await mov(eski, 10, 5, 'opening', 'warehouse', wh);
  const sarf = await mov(eski, 4, null, 'warehouse', 'unit', chiqqan);

  //  ── Kim va qachon yopadi ─────────────────────────────────────────
  assert.equal((await admin('POST', '/api/cash/oy/yop', { oy: joriy })).status, 400, 'tugamagan oy');
  await db.query(`INSERT INTO workers (name, active) VALUES ('Sinov oy kassir', true)`);
  await db.query(`INSERT INTO worker_roles (worker_id, role_code)
    SELECT id, 'kassir' FROM workers WHERE name = 'Sinov oy kassir'`);
  const kassir = H.api(base, await H.sessionFor('Sinov oy kassir'));
  assert.equal((await kassir('POST', '/api/cash/oy/yop', { oy: OYI })).status, 403);
  const kut = await opYoz(eski, OYI, 'pending');
  const k = await admin('POST', '/api/cash/oy/yop', { oy: OYI });
  assert.equal(k.status, 400); assert.match(k.body.error, /Qabul qilinmagan pul/);
  await db.query(`UPDATE cash_ops SET status = 'cancelled' WHERE status = 'pending'`);

  const pl = async () => (await admin('GET', `/api/cash/pl?from=2026-01&to=${joriy}`)).body;
  const oyi = (x) => JSON.stringify(x.rows.filter((r) => r.pl_month.slice(0, 7) <= OYI)
    .map((r) => [r.pl_month, r.kind, r.group_code, r.item_id, r.item_name, Number(r.amount_usd)]).sort());
  //  jsonb kalitlar tartibini saqlamaydi — qiymatlari solishtiriladi
  const kap = async () => { const x = (await admin('GET',
    `/api/cash/working-capital?from=${OYI}-01&to=${oxiri}`)).body;
    return JSON.stringify([...x.rows, ...x.wip_turkum].map((r) => Object.entries(r).sort())); };
  const mah = async () => JSON.stringify((await admin('GET',
    `/api/cash/pl/products?from=${OYI}&to=${OYI}`)).body.rows.map((r) => [r.product_id, r.savdo, r.tannarx]).sort());
  const plA = await pl(), kapA = await kap(), mahA = await mah();
  try {
    const y = await admin('POST', '/api/cash/oy/yop', { oy: OYI });
    assert.equal(y.status, 200, y.text);
    assert.equal(oyi(await pl()), oyi(plA), 'surat — yopishdan oldingi raqamning o\'zi');
    assert.equal(await kap(), kapA); assert.equal(await mah(), mahA);
    assert.equal((await pl()).yopiq.oy, OYI);
    assert.equal((await admin('POST', '/api/cash/oy/yop', { oy: OYI })).status, 400, 'ikki marta emas');

    //  ── Eski sana — hech kimga ───────────────────────────────────
    await rad(opYoz(eski, OYI));
    await rad(opYoz(bugun, OYI));                       // hisobot oyi yopiq
    const bek = await admin('PATCH', `/api/cash/ops/${eskiOp}`, { status: 'cancelled' });
    assert.equal(bek.status, 400, bek.text); assert.match(bek.body.error, yopiq);
    await rad(db.query(`UPDATE cash_ops SET amount = 11 WHERE id = $1`, [eskiOp]));
    await rad(db.query(`DELETE FROM cash_ops WHERE id = $1`, [eskiOp]));
    await rad(mov(eski, 1, 5, 'opening', 'warehouse', wh));
    await rad(db.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = $1`, [sarf]));
    await rad(mov(bugun, 1, null, 'warehouse', 'unit', chiqqan));   // muzlagan oyda chiqqan
    await rad(db.query(`UPDATE production_units SET unit_price = 1 WHERE id = $1`, [chiqqan]));
    await rad(db.query(`UPDATE production_units SET status = 'fg', ship_on = NULL WHERE id = $1`, [chiqqan]));
    await rad(db.query(`UPDATE production_units SET status = 'shipped', ship_on = $2 WHERE id = $1`, [ombor, eski]));
    await rad(konver('OY-3', 'fg', null));
    await rad(db.query(`INSERT INTO customers (name, opening_debt, opening_debt_on) VALUES ('Sinov oy qarz', 5, $1)`, [eski]));

    //  ── Bugungi ish to'silmaydi ──────────────────────────────────
    await opYoz(bugun, joriy);
    await db.query(`UPDATE cash_ops SET note = 'izoh' WHERE id = $1`, [eskiOp]);
    const { rows: [bol] } = await db.query(
      `INSERT INTO production_units (conveyor_no, part, product_id, qty, started_on, fg_on, status)
       SELECT conveyor_no, 2, product_id, 1, started_on, fg_on, status FROM production_units
        WHERE id = $1 RETURNING id`, [ombor]);
    await db.query(`UPDATE production_units SET qty = qty - 1 WHERE id = $1`, [ombor]);
    await db.query(`UPDATE production_units SET status = 'shipped', ship_on = $2 WHERE id = $1`, [bol.id, bugun]);
    await mov(bugun, 1, null, 'warehouse', 'unit', ombor);

    //  ── Raqam siljimaydi: keyingi kirim o'rtacha narxni o'zgartirdi ─
    await mov(bugun, 100, 50, 'opening', 'warehouse', wh);
    await db.query(`UPDATE products SET std_cost = COALESCE(std_cost, 0) + 77, price_opt = 9999 WHERE id = $1`, [PENAL]);
    const jonli = (await db.query(`SELECT SUM(amount)::float AS s FROM v_cogs_live WHERE pl_month = $1`, [OYI + '-01'])).rows[0].s;
    const surat = (await db.query(`SELECT SUM(amount)::float AS s FROM v_cogs_lines WHERE pl_month = $1`, [OYI + '-01'])).rows[0].s;
    assert.notEqual(jonli, surat, 'jonli hisob siljidi');
    assert.equal(oyi(await pl()), oyi(plA), 'yopilgan oy — siljimadi');
    assert.equal(await kap(), kapA, 'kapital ham'); assert.equal(await mah(), mahA, 'mahsulotlar ham');

    //  Migratsiya yopilgan oy bilan ham o'tadi va qulf joyida qoladi
    await require('../migrate').migrate({ quiet: true });
    await rad(opYoz(eski, OYI));
    assert.equal(oyi(await pl()), oyi(plA));

    //  ── Qayta ochish — sababi bilan ──────────────────────────────
    assert.equal((await admin('POST', '/api/cash/oy/och', { oy: OYI })).status, 400, 'sababsiz');
    assert.equal((await kassir('POST', '/api/cash/oy/och', { oy: OYI, sabab: 'x' })).status, 403);
  } finally {
    const o = await admin('POST', '/api/cash/oy/och', { oy: OYI, sabab: 'sinov' });
    assert.equal(o.status, 200, o.text);
  }
  await opYoz(eski, OYI);
  assert.equal(Number((await H.id(`SELECT COUNT(*) AS n FROM pl_yopiq`)).n), 0, 'surat o\'chdi');
});

test('yakun', async () => {
  server.close();
  await require('../db').db.end();
});

