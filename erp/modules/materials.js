// ============================================================================
//  XOM ASHYO — spravochnik
//
//  ★ HAR RANG ALOHIDA MATERIAL (zavod qarori): «LDSP 16mm oq» va
//  «LDSP 16mm venge» — ikkita qator, har birining o'z qoldig'i.
//  Tayyor mahsulotdagi `color` bilan adashtirmaslik kerak: u yerda
//  rang konverning xususiyati, bu yerda esa materialning O'ZI boshqa.
//
//  Huquq: ko'rish — materials.view, o'zgartirish — materials.manage.
//  Ikkisi alohida: tsex boshlig'i va ta'minotchi ro'yxatni KO'RADI
//  (nima bor, nimani so'rasa bo'ladi), spravochnikni esa xom ashyo
//  ombori xodimi yuritadi.
// ============================================================================
const express = require('express');
const { db, wrap, audit, kalit, eskiSana, isAdmin } = require('../db');
const { need } = require('../auth');
const notify = require('../notify');
const { nextDocNo: kassaRaqami } = require('./cash');

const router = express.Router();

const VIEW   = ['materials.view', 'materials.manage', 'materials.request',
                'production.manage'];
const MANAGE = ['materials.manage', 'production.manage'];

const trim = (v) => {
  const s = String(v ?? '').trim();
  return s || null;
};

//  Spravochnik yonidagi ro'yxatlar: turkum, o'lchov birligi va
//  omborlar. Bitta so'rov — sahifa ochilganda uchtasi ham kerak.
//
//  Omborlar IKKI guruh: zavodniki (xom ashyo, MDF, furnitura) va
//  TSEXNIKI. Tsexnikilari `shop_id` bilan ajratiladi va xodimning
//  tsex doirasi bo'yicha qisqaradi — boshliqqa faqat o'z tsexining
//  ombori ko'rinadi (4-qoida: ism ham, tsex ham kodga yozilmaydi).
router.get('/ref', need(...VIEW), wrap(async (req, res) => {
  const doira = whDoira(req);
  const [cats, uoms, whs, sups, kurs] = await Promise.all([
    db.query(`SELECT code, name FROM material_categories WHERE active ORDER BY sort, name`),
    db.query(`SELECT code, name FROM material_uoms ORDER BY sort, name`),
    db.query(
      `SELECT w.id, w.code, w.name, w.shop_id, s.name AS shop, w.is_active,
              w.owner_shop_id, o.name AS owner_shop, w.is_toll,
              --  ★ OMBOR QAYSI BO'LIMNIKI (izoh: sql/materials.sql):
              --  bo'sh bo'lsa butun tsexniki.
              w.section_id, sc.name AS section
         FROM warehouses w
         LEFT JOIN shops s ON s.id = w.shop_id
         LEFT JOIN shops o ON o.id = w.owner_shop_id
         LEFT JOIN sections sc ON sc.id = w.section_id
        WHERE w.kind = 'material'
          --  Doira CHEGARA: tsexi biriktirilgan xodimga zavod
          --  omborlari ham, boshqa tsexning ombori ham ko'rinmaydi.
          --  Doirasi yo'q xodimda (ombor xodimi, rahbariyat) hammasi.
          --
          --  ★ JAVOBGAR TSEX USTUN (izoh: sql/materials.sql): «Lak
          --  karkas ombori» stul tsexida turadi, lekin uni LAK tsexi
          --  boshlig'i yuritadi — ishlab chiqarishdagi javobgar
          --  tsex bilan aynan bir xil qoida.
          AND ($1::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))
        ORDER BY w.sort, w.name`,
      [doira]),
    //  Ta'minotchilar SPRAVOCHNIK: unda na qarz bor, na to'lov —
    //  shuning uchun doira qo'yilmaydi, material bog'laydigan har
    //  kimga ochiq (kassadagi `/refs` bilan bir xil qoida).
    db.query(`SELECT id, name FROM suppliers WHERE active ORDER BY name`),
    //  ★ KURS OLDINDAN TO'LDIRILADI — oxirgi ishlatilgani (kassadagi
    //  `/refs` bilan bir xil). Kursni baribir ODAM yozadi, lekin uni
    //  har safar noldan terib o'tirish shart emas: kurs kunda bir
    //  marta o'zgaradi. Ikki manba bitta savolga javob beradi —
    //  kassaning kursi ham, omborniki ham o'sha kunniki, shuning
    //  uchun ikkalasidan YANGIROG'I olinadi.
    db.query(`SELECT rate FROM (
                SELECT rate, op_date AS d, id FROM cash_ops
                 WHERE rate IS NOT NULL AND status = 'ok'
                UNION ALL
                SELECT rate, moved_on, id FROM material_moves
                 WHERE rate IS NOT NULL AND status = 'ok') x
               ORDER BY d DESC, id DESC LIMIT 1`),
  ]);
  //  ★ QISQARGAN RO'YXAT SABABINI AYTADI (zavod qarori, 2026-09).
  //  Doirasi bor xodimga faqat o'z tsexining ombori keladi va bu
  //  TO'G'RI, lekin ekran buni aytmasdi: «tsex omborlari
  //  ko'rinmayapti» degan savolga javob faqat Xodimlar sahifasini
  //  ochib, rol yonidagi ro'yxatni ko'rgandan keyin topilardi.
  //  Oylik moddasining doirasi bilan bir xil idiom (izoh:
  //  modules/cash.js): ro'yxat qisqarsa QAYSI doira bilan
  //  qisqargani o'sha yerda yozilib turadi.
  const doiraNom = req.user.mat_scope === 'factory' ? ['Zavod omborlari']
    : doira
      ? (await db.query(`SELECT name FROM shops WHERE id = ANY($1) ORDER BY name`,
                        [doira])).rows.map((r) => r.name)
      : [];

  //  ★ ZAVOD OMBORLARI DOIRADAN QAT'I NAZAR KELADI — faqat
  //  TALABNOMANING manbasi uchun. Tsex boshlig'ining doirasi uning
  //  KO'RADIGAN ro'yxatini cheklaydi (qoldiq, harakat), lekin
  //  talabnoma yozish uchun manba kerak: zavod ombori hech kimning
  //  tsexida emas va doira uni ro'yxatdan chiqarib tashlardi, ya'ni
  //  so'rash uchun joy qolmasdi.
  //
  //  Bu QULAYLIK emas, ishning SHARTI — lekin qoldiqni ochmaydi:
  //  ro'yxatda faqat nomi turadi, `/stock` esa eskicha doira bilan
  //  chegaralangan.
  const zavodWhs = doira
    ? (await db.query(
        `SELECT id, code, name FROM warehouses
          WHERE kind = 'material' AND is_active AND shop_id IS NULL
            AND NOT is_toll
          ORDER BY sort, name`)).rows
    : whs.rows.filter((w) => !w.shop_id && !w.is_toll);

  res.json({ categories: cats.rows, uoms: uoms.rows, warehouses: whs.rows,
             factory_warehouses: zavodWhs,
             suppliers: sups.rows, scope_shops: doiraNom,
             rate: kurs.rows[0] ? Number(kurs.rows[0].rate) : null });
}));

//  Ro'yxat. Qidiruv nomi va kodi bo'yicha: zavodda bitta material
//  ikki xil atalishi mumkin va xodim qaysi biri bilan izlashini
//  o'ylab o'tirmasin.
router.get('/', need(...VIEW), wrap(async (req, res) => {
  const q = trim(req.query.q);
  const { rows } = await db.query(
    `SELECT m.*, c.name AS category_name, u.name AS uom_name,
            --  ★ TA'MINOTCHI RO'YXATDA TURADI, alohida so'rovda emas:
            --  «kimdan olamiz» degan savol material tanlanganda emas,
            --  RO'YXATNI ko'zdan kechirayotganda beriladi — ta'minotchi
            --  tugatganda o'sha ustundan qolganini topadi.
            COALESCE((SELECT json_agg(json_build_object('id', sp.id, 'name', sp.name)
                                      ORDER BY sp.name)
                        FROM material_suppliers ms
                        JOIN suppliers sp ON sp.id = ms.supplier_id
                       WHERE ms.material_id = m.id), '[]') AS suppliers
       FROM materials m
       LEFT JOIN material_categories c ON c.code = m.category
       LEFT JOIN material_uoms u       ON u.code = m.uom
      WHERE ($1::text IS NULL
             OR m.name ILIKE '%' || $1 || '%'
             OR COALESCE(m.code, '') ILIKE '%' || $1 || '%')
        AND ($2::text IS NULL OR m.category = $2)
        --  ★ «SHU BO'LIM QAYSI MATERIALNI ISHLATADI» — HARAKATDAN,
        --  qoldiqdan EMAS. Sarflanib bo'lingani ham o'sha bo'limniki:
        --  «v_material_stock» nol qoldiqni tashlab yuboradi va
        --  ro'yxat bugun javonda turgani bilan cheklanib qolardi —
        --  ertaga yana so'raladigan material esa yo'qolardi.
        --
        --  Ro'yxat E'LON QILINMAYDI, o'zi to'ladi: ombor mudiri
        --  Arraga LDSP berdi — o'sha zahoti Arraning ro'yxatida
        --  turadi (izoh: sql/materials.sql).
        AND ($4::int IS NULL OR EXISTS (
              SELECT 1 FROM material_moves mv
               WHERE mv.material_id = m.id
                 AND mv.to_kind = 'warehouse' AND mv.to_id = $4
                 AND mv.status = 'ok'))
        --  Faolsizi YASHIRILADI, lekin o'chirilmaydi: u eski
        --  hujjatlarda turgan bo'lishi mumkin (harajat moddasi bilan
        --  bir xil qoida). all=1 bo'lsa ikkalasi ham chiqadi.
        AND ($3::boolean OR m.active)
      ORDER BY c.code NULLS LAST, m.name
      LIMIT 2000`,
    [q, trim(req.query.category), req.query.all === '1',
     req.query.warehouse_id ? Number(req.query.warehouse_id) : null]);
  res.json({ rows });
}));

// ═══════════════════════════════════════════ MATERIAL TURKUMLARI
//
//  ★ TURKUM SAYTDAN QO'SHILADI (zavod qarori, 2026-12). Ro'yxat
//  ilgari faqat kodda edi va yangi tur kelsa dasturchini kutardi.
//  Kod (`code`) nomdan O'ZI yasaladi va keyin o'zgarmaydi: materiallar
//  unga bog'langan. Nomi o'zgartiriladi, keraksizi YASHIRILADI —
//  o'chirilmaydi (eski materiallar o'sha turkumda turibdi).
router.get('/categories', need(...VIEW), wrap(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT c.code, c.name, c.sort, c.active,
            (SELECT COUNT(*) FROM materials m WHERE m.category = c.code)::int AS soni
       FROM material_categories c ORDER BY c.active DESC, c.sort, c.name`);
  res.json({ rows });
}));

const turkumKod = (nom) => nom.toUpperCase()
  .replace(/[ʻʼ'`‘’]/g, '').replace(/[^A-Z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '').slice(0, 20) || 'T';

router.post('/categories', need(...MANAGE), wrap(async (req, res) => {
  const name = trim(req.body.name);
  if (!name) return res.status(400).json({ error: 'Turkum nomi kiritilmagan' });
  const bor = (await db.query(
    `SELECT code FROM material_categories WHERE lower(name) = lower($1)`, [name])).rows[0];
  if (bor) return res.status(400).json({ error: `«${name}» turkumi allaqachon bor` });
  const asos = turkumKod(name);
  let code = asos;
  for (let i = 2; (await db.query(
    `SELECT 1 FROM material_categories WHERE code = $1`, [code])).rowCount; i++)
    code = asos.slice(0, 17) + '_' + i;
  //  Yangisi «Boshqa» (99) dan oldin, oxirgi oddiy turkumdan keyin.
  const sort = (await db.query(
    `SELECT COALESCE(MAX(sort) FILTER (WHERE sort < 99), 0) + 1 AS s
       FROM material_categories`)).rows[0].s;
  await db.query(`INSERT INTO material_categories (code, name, sort) VALUES ($1, $2, $3)`,
    [code, name, Math.min(sort, 98)]);
  await audit(req, { module: 'materials', action: 'category-create',
                     entity: 'material_categories', payload: { code, name } });
  res.json({ code });
}));

router.patch('/categories/:code', need(...MANAGE), wrap(async (req, res) => {
  const code = String(req.params.code);
  const old = (await db.query(`SELECT * FROM material_categories WHERE code = $1`, [code])).rows[0];
  if (!old) return res.status(404).json({ error: 'Turkum topilmadi' });
  const name = 'name' in req.body ? trim(req.body.name) : old.name;
  if (!name) return res.status(400).json({ error: 'Turkum nomi kiritilmagan' });
  const active = 'active' in req.body ? req.body.active === true : old.active;
  const bor = (await db.query(
    `SELECT 1 FROM material_categories WHERE lower(name) = lower($1) AND code <> $2`,
    [name, code])).rowCount;
  if (bor) return res.status(400).json({ error: `«${name}» turkumi allaqachon bor` });
  await db.query(`UPDATE material_categories SET name = $2, active = $3 WHERE code = $1`,
    [code, name, active]);
  await audit(req, { module: 'materials', action: 'category-update',
                     entity: 'material_categories',
                     payload: { code, edi: { name: old.name, active: old.active },
                                endi: { name, active } } });
  res.json({ ok: true });
}));

//  Bitta material qo'lda qo'shiladi — ro'yxat fayldan yuklanadi,
//  lekin ertaga bitta yangi material kelsa fayl yasab o'tirmasin.
router.post('/', need(...MANAGE), wrap(async (req, res) => {
  const name = trim(req.body.name);
  const uom  = trim(req.body.uom);
  if (!name) return res.status(400).json({ error: 'Nomi kiritilmagan' });
  if (!uom)  return res.status(400).json({ error: "O'lchov birligi tanlanmagan" });
  try {
    const r = (await db.query(
      `INSERT INTO materials (code, name, uom, category, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [trim(req.body.code), name, uom, trim(req.body.category),
       trim(req.body.note), req.user.id])).rows[0];
    await audit(req, { module: 'materials', action: 'create', entity: 'materials',
                       entity_id: r.id, payload: { name } });
    res.json({ id: r.id });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({
      error: `«${name}» allaqachon ro'yxatda bor` });
    if (e.code === '23503') return res.status(400).json({
      error: "Turkum yoki o'lchov birligi ro'yxatda yo'q" });
    throw e;
  }
}));

router.patch('/:id', need(...MANAGE), wrap(async (req, res) => {
  const set = [], val = [req.params.id];
  for (const f of ['code', 'name', 'uom', 'category', 'note']) {
    if (!(f in req.body)) continue;
    val.push(trim(req.body[f]));
    set.push(`${f} = $${val.length}`);
  }
  if ('active' in req.body) {
    val.push(req.body.active === true);
    set.push(`active = $${val.length}`);
  }
  //  ★ TA'MINOTCHI RO'YXATI TO'LIQ KELADI, qo'shimcha emas: oyna
  //  qaysilar belgilanganini yuboradi va server ayirmani o'zi
  //  chiqaradi. «Qo'sh» va «olib tashla» degan ikkita yo'l yozilsa
  //  ekrandagi belgi bilan bazadagi ro'yxat bir kun ajralib ketardi.
  //
  //  IMPORT esa teskari: u faqat QO'SHADI (izoh: `modules/import.js`) —
  //  fayl saytdan qo'yilgan bog'lanishni bilmaydi va uni o'chirib
  //  yuborishga haqqi yo'q.
  const sup = Array.isArray(req.body.suppliers)
    ? [...new Set(req.body.suppliers.map(Number).filter(Number.isInteger))] : null;
  if (!set.length && !sup) return res.status(400).json({ error: "O'zgarish yo'q" });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    let row;
    if (set.length) {
      row = (await client.query(
        `UPDATE materials SET ${set.join(', ')} WHERE id = $1 RETURNING id, name`,
        val)).rows[0];
    } else {
      row = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1`, [req.params.id])).rows[0];
    }
    if (!row) { await client.query('ROLLBACK'); client.release();
                return res.status(404).json({ error: 'Material topilmadi' }); }

    if (sup) {
      await client.query(
        `DELETE FROM material_suppliers
          WHERE material_id = $1 AND NOT (supplier_id = ANY($2::int[]))`,
        [row.id, sup]);
      for (const sid of sup)
        await client.query(
          `INSERT INTO material_suppliers (material_id, supplier_id, created_by)
           VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [row.id, sid, req.user.id]);
    }
    //  3-qoida: tranzaksiya ichida hovuzdan yangi ulanish so'ralmaydi.
    await audit(req, { module: 'materials', action: 'update', entity: 'materials',
                       entity_id: row.id, payload: req.body }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23503' && /material_suppliers/.test(e.constraint || ''))
      return res.status(400).json({ error: "Bunday ta'minotchi ro'yxatda yo'q" });
    if (e.code === '23505') return res.status(400).json({
      error: 'Bunday nom yoki kod allaqachon bor' });
    if (e.code === '23503') return res.status(400).json({
      error: "Turkum yoki o'lchov birligi ro'yxatda yo'q" });
    throw e;
  } finally { client.release(); }
}));

// ═══════════════════════════════════════════════ QOLDIQ VA HARAKAT
//
//  Qoldiq `v_material_stock` dan yig'iladi — alohida «qoldiq» ustuni
//  yo'q. Ustun bo'lsa u harakat bilan ajralib ketardi: bitta unutilgan
//  UPDATE va ombor raqami haqiqatdan uzilib qolardi.
//
//  Doira CHEGARA: tsexi biriktirilgan xodim FAQAT o'z tsexining
//  omborlarini ko'radi. Ombor xodimi va rahbariyatda doira yo'q —
//  ularga hammasi ochiq.
//  ★ MINUSGA TUSHGAN QATOR — SHART BITTA JOYDA (zavod qarori,
//  2026-09). Panelda ularning SONI turadi, qoldiq ro'yxatida esa
//  o'zlari; shart ikki joyda yozilsa bir kun ajralib ketardi —
//  kartochkada «30» turib, ro'yxat yigirma sakkiztasini ko'rsatardi
//  va qaysi biri javob ekani noaniq qolardi (menyudagi navbat belgisi
//  bilan bir xil qoida va bir xil sabab).
const MINUS = 's.qty < 0';

//  ★ NARX OMBORDAN OMBORGA KO'CHADI (zavod qarori, 2026-10; izoh:
//  sql/materials.sql). Tsex omboriga material talabnoma yoki
//  ko'chirish bilan keladi va o'sha qatorda narx YOZILMASDI — ya'ni
//  tsex javonida turgan materialning qiymati har doim bo'sh chiqardi.
//
//  Narx materialning emas, KIRIMNING xususiyati: bugun LDSP
//  250 000, ertaga 270 000. Qo'lda yozilgan raqam ertasigayoq
//  haqiqatdan uzilardi, shuning uchun javob mexanizmning o'zida —
//  material chiqqan paytda uning tannarxi MA'LUM: manba omborning
//  o'rtacha kirim narxi. U qatorga yoziladi va qator bilan QOTIB
//  qoladi (kurs bilan bir xil idiom).
//
//  Narxi yo'q bo'lsa NULL qolaveradi: nol yozish «bepul» degani
//  bo'lardi va tsexning qiymati jimgina pasayib borardi.
//
//  Hisob-kitob dollarda, ya'ni `ccy` har doim USD va kurs yozilmaydi:
//  o'rtacha allaqachon `price_usd` dan chiqqan.
async function chiqishNarxi(client, whId, materialId) {
  const r = (await client.query(
    `SELECT price FROM v_material_stock
      WHERE warehouse_id = $1 AND material_id = $2`, [whId, materialId])).rows[0];
  return r && r.price != null ? Number(r.price) : null;
}

//  ★ QOLDIQDAN KO'P SARFLAB BO'LMAYDI (zavod qarori, 2026-09; kalit
//  `minus_material`, izoh: sql/core.sql).
//
//  Ilgari to'siq YO'Q edi va bu ataylab edi: material allaqachon
//  kesilgan, sarfni rad etish taxtani qaytarmaydi — faqat yozuvni
//  yo'qotadi va tannarx butunlay ko'rinmay qoladi. Ustiga talabnoma
//  moduli yozilmagan edi va tsex omborlari bo'sh turardi, ya'ni
//  to'siq birinchi kundanoq hamma ishni to'xtatardi.
//
//  Ikkala sabab ham o'tdi: talabnoma ham, kirim hujjati ham yozildi
//  va omborlar to'la boshladi — endi minus qoldiq xato.
//
//  ★ TEKSHIRUV HAR QATOR UCHUN ALOHIDA va AYNAN yozishdan oldin:
//  bitta so'rovda bir xil material ikki marta uchrasa, ikkinchisi
//  birinchisi ayirilgan qoldiqni ko'radi (tranzaksiya o'z yozuvini
//  o'qiydi). Hammasini oldindan yig'ib tekshirish ikkinchi hisob
//  bo'lardi va bir kun qoldiqdan ajralib ketardi.
//
//  Xato xabarida NOMI, omborda nechta borligi va nechta so'ralgani
//  yoziladi: «yetmaydi» degan xabar qaysi qator ekanini aytmasdi va
//  boshliq hujjatni birma-bir ochib chiqardi.
//  ★ TO'SIQ SARF YOZISHDA EMAS, QOLDIQ KAMAYADIGAN HAR JOYDA
//  (zavod qarori, 2026-10). Ilgari u faqat IKKI yo'lda turardi —
//  konverga sarf va talabnoma chiqarish — lekin qoldiqni kamaytiradigan
//  yo'l beshta va qolgan uchtasi TESKARI tomondan ishlaydi: kirim
//  hujjatini yoki boshlang'ich qoldiqni BEKOR qilish o'sha kirimni
//  qoldiqdan olib tashlaydi, bekor qilingan sarfni TIKLASH esa uni
//  qaytadan ayiradi.
//
//  Natijada kalit yoqilgan bo'lsa ham qoldiq minusga tushaverardi va
//  eng yomoni — bekor qilib, darrov tiklash to'siqni bitta bosishda
//  chetlab o'tardi: yozilgan, lekin chetlab o'tiladigan qoida —
//  yozilmagan qoida bilan bir xil (kassadagi kalit bilan bir xil
//  sabab).
//
//  `nega` — oxirgi jumla: «kirim yozing» degan maslahat sarfga
//  to'g'ri keladi, bekor qilishga esa yo'q — u yerda javob boshqa:
//  avval o'sha materialning sarfini bekor qilish kerak.
async function yetarlimi(client, whId, materialId, qty, nomi, nega) {
  if (!await kalit('minus_material', client)) return;
  const r = (await client.query(
    `SELECT COALESCE(s.qty, 0) AS bor, COALESCE(s.uom, m.uom) AS uom,
            m.name
       FROM materials m
       LEFT JOIN v_material_stock s
              ON s.material_id = m.id AND s.warehouse_id = $2
      WHERE m.id = $1`, [materialId, whId])).rows[0];
  const bor = Number(r?.bor || 0);
  if (Number(qty) <= bor) return;
  const e = new Error(
    `«${r?.name || nomi || 'Material'}» — omborda ${son(bor)} ${r?.uom || ''}`
    + ` bor, ${son(qty)} ${nega ? 'chiqariladi' : "so'ralmoqda"}.`
    + ` ${nega || "Avval kirim yoki boshlang'ich qoldiq yozing."}`);
  e.status = 400;
  throw e;
}

//  Bekor qilish va tiklashda beriladigan maslahat: o'sha qoldiqdan
//  allaqachon sarflangan, ya'ni yo'l kirim yozish emas — avval
//  sarfning o'zini bekor qilish.
const SARF_BOR = "Bu qoldiqdan allaqachon sarflangan — avval o'sha "
               + "sarfni bekor qiling yoki kirim yozing.";

//  ★ XOM ASHYO QOLDIG'I HAM AYLANMA (zavod qarori, 2026-10). Tayyor
//  mahsulot ombori bilan AYNAN bir xil idiom va bir xil sabab: mudir
//  javondagi raqamni ko'radi-yu, «shu oyda qancha keldi, qancha
//  ketdi» degan savolga javob topolmasdi — harakatlar tabiga o'tib,
//  bitta material bo'yicha ko'z bilan qo'shib chiqish kerak edi.
//
//  Sana IKKI XIL ishlaydi va buni bilib qo'yish kerak: **kirdi va
//  chiqdi tanlangan ORALIQ bo'yicha**, **qoldiq, narx va summa esa
//  HOZIRGI holat**. Boshqacha bo'lishi mumkin emas — «1-sentabrdagi
//  qoldiq» boshqa savol va uni oraliq filtri bilan aralashtirib
//  bo'lmaydi; sahifa buni o'zi yozib turadi.
//
//  ★ ORALIQ QATOR HAM QO'SHADI (`FULL JOIN`, tayyor mahsulot
//  qoldig'idagi bilan bir xil): kelib, o'sha davrning O'ZIDA
//  sarflanib bo'lingan material javonda qolmaydi
//  (`v_material_stock` nol qoldiqni tashlab yuboradi) va ro'yxatdan
//  butunlay tushib ketardi — «LDSP qani» degan savolga javob
//  bo'lmasdi. Oraliq BERILMAGANDA esa qo'shiladigan narsa yo'q:
//  `ay` bo'sh qoladi va ro'yxat eskicha, faqat javondagisi bo'lib
//  turaveradi.
//  ★ ORALIQ OXIRIDAGI QOLDIQ (zavod qarori, 2026-10). Qoldiq USTUNI
//  hozirgi holat va u shunday qoladi — mudirning kunlik savoli shu.
//  Oraliq tanlangach savol boshqa bo'ladi: «30-sentabrda javonda
//  nechta turgan edi», va ilgari javob ekranda YO'Q edi.
//
//  Javob HARAKATDAN chiqadi, saqlangan ustundan emas: «o'sha kungi
//  qoldiq» degan ustun yo'q va bo'lishi ham kerak emas — har kun
//  uchun bitta qator yozib boriladigan jadval birinchi esdan chiqqan
//  joyda haqiqatdan uzilib ketardi.
//
//      boshiga + kirdi − chiqdi = oxiriga
//
//  Shart `HAVING` da: oraliqdan oldin kelib, o'sha oraliqdan oldin
//  sarflanib bo'lingan material uchala raqam ham nol bo'lib qatorda
//  turardi va ro'yxatni butun tarix bilan to'ldirardi.
const ICHIDA = `(($5::date IS NULL OR f.moved_on >= $5)
                 AND ($6::date IS NULL OR f.moved_on <= $6))`;

router.get('/stock', need(...VIEW), wrap(async (req, res) => {
  const doira = whDoira(req);
  const from = trim(req.query.from), to = trim(req.query.to);
  const { rows } = await db.query(
    `WITH ay AS (
       SELECT f.place_id AS warehouse_id, f.material_id,
              COALESCE(SUM(f.qty) FILTER (
                WHERE f.qty > 0 AND ${ICHIDA}), 0)::NUMERIC(14,3) AS kirdi,
              COALESCE(SUM(-f.qty) FILTER (
                WHERE f.qty < 0 AND ${ICHIDA}), 0)::NUMERIC(14,3) AS chiqdi,
              --  ★ ORALIQ BOSHIGA — oraliqdan OLDINGI harakatning sof
              --  yig'indisi (izoh pastda).
              COALESCE(SUM(f.qty) FILTER (
                WHERE f.moved_on < $5), 0)::NUMERIC(14,3) AS bosh
         FROM v_material_flow f
        WHERE f.kind = 'warehouse'
          --  Oraliq berilmasa aylanma SO'RALMAGAN: shart yolg'on
          --  bo'lib qoladi va FULL JOIN eski ro'yxatni beradi.
          AND ($5::date IS NOT NULL OR $6::date IS NOT NULL)
          AND ($6::date IS NULL OR f.moved_on <= $6)
        GROUP BY f.place_id, f.material_id
       HAVING COALESCE(SUM(f.qty) FILTER (
                WHERE f.qty > 0 AND ${ICHIDA}), 0) <> 0
           OR COALESCE(SUM(-f.qty) FILTER (
                WHERE f.qty < 0 AND ${ICHIDA}), 0) <> 0
           OR COALESCE(SUM(f.qty) FILTER (WHERE f.moved_on < $5), 0) <> 0
     )
     SELECT COALESCE(s.warehouse_id, ay.warehouse_id) AS warehouse_id,
            w.code AS warehouse_code, w.name AS warehouse, w.shop_id,
            w.owner_shop_id,
            COALESCE(s.material_id, ay.material_id)    AS material_id,
            mt.name AS material, mt.uom, mt.category,
            COALESCE(s.qty, 0)::NUMERIC(14,3) AS qty,
            s.price, s.amount,
            COALESCE(ay.kirdi, 0)  AS kirdi,
            COALESCE(ay.chiqdi, 0) AS chiqdi,
            --  Oraliq boshiga va oxiriga. Oxiri SERVERDA hisoblanadi,
            --  sahifada emas: ikki joyda yozilgan shart bir kun
            --  ajralib ketardi (tayyor mahsulot ombori bilan bir xil
            --  qoida va bir xil sabab).
            COALESCE(ay.bosh, 0) AS bosh,
            (COALESCE(ay.bosh, 0) + COALESCE(ay.kirdi, 0)
               - COALESCE(ay.chiqdi, 0))::NUMERIC(14,3) AS oxir,
            c.name AS category_name, u.name AS uom_name
       FROM v_material_stock s
       FULL JOIN ay ON ay.warehouse_id = s.warehouse_id
                   AND ay.material_id  = s.material_id
       JOIN warehouses w ON w.id = COALESCE(s.warehouse_id, ay.warehouse_id)
       JOIN materials mt ON mt.id = COALESCE(s.material_id, ay.material_id)
       LEFT JOIN material_categories c ON c.code = mt.category
       LEFT JOIN material_uoms u       ON u.code = mt.uom
      WHERE ($1::int[] IS NULL
             OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))
        AND ($2::int IS NULL OR w.id = $2)
        --  ★ QIDIRUV KODNI HAM OLADI: zavodda uch yuzdan ortiq nom
        --  bor va mudir ko'pincha kodni yozadi (spravochnikdagi
        --  qidiruv bilan bir xil shart).
        AND ($3::text IS NULL OR mt.name ILIKE '%' || $3 || '%'
             OR COALESCE(mt.code, '') ILIKE '%' || $3 || '%')
        --  ★ FAQAT MINUSGA TUSHGANI. Zavodda o'n to'rtta ombor va uch
        --  yuzdan ortiq nom bor — minusga tushgan o'ttiztasini ko'z
        --  bilan terib olish uchun har omborni birma-bir ochish kerak
        --  edi. Ular ALLAQACHON qizil bo'lib turadi, lekin faqat
        --  o'sha omborning ichida.
        AND (NOT $4::boolean OR ${MINUS})
      ORDER BY w.sort, mt.category NULLS LAST, mt.name
      LIMIT 3000`,
    [doira,
     Number(req.query.warehouse_id) || null, trim(req.query.q),
     req.query.minus === '1', from || null, to || null]);
  res.json({ rows, from: from || '', to: to || '' });
}));

//  Harakat tarixi: qaysi kuni, qayerdan qayerga, nechta va kim.
//  «Qancha bor» degan savoldan keyingi savol «qayerdan keldi» bo'ladi.
router.get('/moves', need(...VIEW), wrap(async (req, res) => {
  const doira = whDoira(req);
  const { rows } = await db.query(
    `SELECT m.id, m.moved_on, m.qty, m.note, m.status,
            m.from_kind, m.to_kind, m.doc_kind,
            mt.name AS material, mt.uom,
            fw.name AS from_name, tw.name AS to_name,
            w.name  AS worker
       FROM material_moves m
       JOIN materials mt        ON mt.id = m.material_id
       LEFT JOIN warehouses fw  ON fw.id = m.from_id AND m.from_kind = 'warehouse'
       LEFT JOIN warehouses tw  ON tw.id = m.to_id   AND m.to_kind   = 'warehouse'
       LEFT JOIN workers w      ON w.id  = m.worker_id
      WHERE ($1::int[] IS NULL
             OR COALESCE(fw.owner_shop_id, fw.shop_id, 0) = ANY($1)
             OR COALESCE(tw.owner_shop_id, tw.shop_id, 0) = ANY($1))
        AND ($2::date IS NULL OR m.moved_on >= $2)
        AND ($3::date IS NULL OR m.moved_on <= $3)
        AND ($4::int IS NULL OR m.material_id = $4)
      ORDER BY m.moved_on DESC, m.id DESC
      LIMIT 500`,
    [doira, trim(req.query.from), trim(req.query.to),
     Number(req.query.material_id) || null]);
  res.json({ rows });
}));

// ═══════════════════════════════════ XARID NARXLARI
//
//  ★ NARX MATERIALDA EMAS, KIRIM QATORIDA (izoh: yuqorida va
//  CLAUDE.md) — bugun LDSP 250 000, ertaga 270 000. Shuning uchun
//  «bu material qancha turadi» degan savolga javob beradigan joy
//  yo'q edi: raqam har kirim qatorida alohida yotardi va ta'minot
//  xodimi yangi narxni eskisi bilan solishtirish uchun kirim
//  hujjatlarini birma-bir ochib chiqishi kerak bo'lardi.
//
//  Savol UCHTA va uchalasi ham bitta qatorda javob topadi:
//
//      OXIRGI narx     bugun qancha so'rashyapti
//      OLDINGI narx    o'tgan safar qancha edi \u2014 o'zgarish shundan
//      O'RTACHA narx   ombor qoldig'i qaysi bahoda turibdi
//
//  ★ O'RTACHA NARX — `v_material_stock` dagi bilan BIR XIL formula
//  (`SUM(qty × narx) / SUM(qty)`, faqat KIRGAN qatorlar bo'yicha):
//  ikki joyda ikki xil hisoblansa ombor qiymati bilan bu sahifa
//  bir-biridan ajralib ketardi.
//
//  ★ FAQAT NARXI BOR QATORLAR. Narx IXTIYORIY (javonda turgan
//  materialning bahosi hali ma'lum bo'lmasligi mumkin) va narxsiz
//  qator o'rtachaga umuman qo'shilmaydi \u2014 na surat, na maxraj.
//  Shu sababdan ro'yxatda ham faqat narxi borlari turadi: narxsiz
//  material «0 $» bo'lib ko'rinsa u «bepul» degan ma'no berardi.
const NARX_KIRIM = `
  SELECT mv.id, mv.material_id, mv.moved_on, mv.qty,
         mv.price, mv.price_usd, mv.ccy, mv.rate,
         mv.from_kind, mv.note,
         r.doc_no, r.supplier_id, sp.name AS supplier
    FROM material_moves mv
    --  Hujjat IXTIYORIY: boshlang'ich qoldiq ham narx bilan kiradi va
    --  u ham javobning bir qismi \u2014 javon o'sha bahoda turibdi.
    LEFT JOIN mat_receipts r ON r.id = mv.doc_id
                            AND mv.doc_kind = 'receipt' AND r.status = 'ok'
    LEFT JOIN suppliers sp   ON sp.id = r.supplier_id
   WHERE mv.status = 'ok' AND mv.to_kind = 'warehouse'
     AND mv.price_usd IS NOT NULL AND mv.qty > 0`;

//  ★ HUQUQI MENYUDAGI BILAN AYNAN TENG va `materials.request` UNGA
//  KIRMAYDI: tsex boshlig'i talabnoma yozadi va sarfni yozadi, mol
//  qancha turgani esa uning ishi emas \u2014 narx ta'minot va rahbariyat
//  savoli. `...VIEW` ishlatilsa u o'z ichiga `materials.request` ni ham
//  olardi va sahifa menyuda chizilmay, API esa ochiq qolardi.
const NARX_HUQUQ = ['purchasing.view', 'purchasing.manage',
                    'materials.view', 'materials.manage'];

router.get('/prices', need(...NARX_HUQUQ), wrap(async (req, res) => {
  const { rows } = await db.query(
    `WITH kirim AS (${NARX_KIRIM}),
          nom AS (
       SELECT k.*, ROW_NUMBER() OVER (PARTITION BY k.material_id
                                      ORDER BY k.moved_on DESC, k.id DESC) AS rn
         FROM kirim k),
          ort AS (
       SELECT material_id,
              (SUM(qty * price_usd) / NULLIF(SUM(qty), 0))::numeric(16,4) AS avg_price,
              COUNT(*)::int AS n,
              MIN(price_usd)::numeric(16,4) AS min_price,
              MAX(price_usd)::numeric(16,4) AS max_price
         FROM kirim GROUP BY material_id)
     SELECT m.id AS material_id, m.name AS material, m.code,
            COALESCE(u.name, m.uom) AS uom, c.name AS category_name,
            a.price_usd AS last_price, a.moved_on AS last_on,
            a.price AS last_raw, a.ccy AS last_ccy, a.rate AS last_rate,
            a.supplier AS last_supplier, a.doc_no AS last_doc,
            b.price_usd AS prev_price,
            o.avg_price, o.n, o.min_price, o.max_price
       FROM materials m
       JOIN nom a ON a.material_id = m.id AND a.rn = 1
       LEFT JOIN nom b ON b.material_id = m.id AND b.rn = 2
       LEFT JOIN ort o ON o.material_id = m.id
       LEFT JOIN material_categories c ON c.code = m.category
       LEFT JOIN material_uoms u       ON u.code = m.uom
      WHERE m.active
        --  Qidiruv NOM va KOD bo'yicha: zavodda uch yuzdan ortiq nom
        --  bor va mudir ko'pincha kodni yozadi (qoldiqdagi bilan bir
        --  xil shart).
        AND ($1::text IS NULL OR m.name ILIKE '%' || $1 || '%'
             OR m.code ILIKE '%' || $1 || '%')
        --  Ta'minotchi filtri: «shu odamdan nima olganmiz». Shart
        --  OXIRGI kirimga emas, MATERIALGA tegadi \u2014 u hech
        --  bo'lmaganda bir marta o'shandan kelgan bo'lsa ro'yxatda
        --  turadi, aks holda ta'minotchi almashgan material javobdan
        --  jimgina tushib qolardi.
        AND ($2::int IS NULL OR EXISTS (
              SELECT 1 FROM kirim k2
               WHERE k2.material_id = m.id AND k2.supplier_id = $2))
        AND ($3::text IS NULL OR m.category = $3)
      ORDER BY m.name
      LIMIT 2000`,
    [trim(req.query.q), Number(req.query.supplier_id) || null,
     trim(req.query.category)]);
  res.json({ rows });
}));

//  Bitta materialning narx TARIXI — qator ochilganda. «Nega qimmat
//  bo'ldi» degan savolning javobi shu yerda: qachon, kimdan, qancha
//  dona va qaysi valyutada.
router.get('/prices/:id', need(...NARX_HUQUQ), wrap(async (req, res) => {
    const { rows } = await db.query(
      `SELECT k.* FROM (${NARX_KIRIM}) k
        WHERE k.material_id = $1
        ORDER BY k.moved_on DESC, k.id DESC
        LIMIT 200`, [Number(req.params.id) || 0]);
    res.json({ rows });
  }));

// ──────────────────────────────────────── «NEGA MINUSDA» — BITTA JAVOB
//
//  ★ QIZIL RAQAM O'ZINI TUSHUNTIRADI (zavod qarori, 2026-10).
//  Manfiy qoldiq kirim hujjati yozilmaganining BELGISI va u ekranda
//  allaqachon qizil bo'lib turadi — lekin belgi savolni beradi,
//  javobni bermaydi. «Ombor qoldig'i minusga tushmasin» kaliti YOQIQ
//  turganda ham eski minus joyida qolaveradi (kalit faqat BUNDAN
//  KEYINGI chiqimni to'xtatadi, o'tmishdagi yozuvni tuzatmaydi) va
//  ekran buni aytmasdi: odam kalitni qayta-qayta tekshirib, «nega
//  ishlamayapti» degan savol bilan qolardi. Javob esa bazada bor.
//
//  Javob HARAKATLARDAN chiqadi, saqlangan ustundan emas (ombor
//  aylanmasi bilan bir xil qoida): qatorlar SANA bo'yicha yugurib
//  qo'shiladi va saldo BIRINCHI marta noldan pastga tushgan qator
//  topiladi — qachon, kim, qaysi hujjat, nechta edi va nechta bo'ldi.
//
//  Yoniga KALITNING O'ZI qo'yiladi (`app_settings.updated_at`) va
//  ikkisi solishtiriladi. Ikki javob bir-biridan ATAYLAB ajratiladi:
//
//    minus kalitdan OLDIN   →  savol tugadi, tuzatish yo'li uchta
//    minus kalitdan KEYIN   →  bu KODNING xatosi va ekran shuni aytadi
//
//  Ajratmaslik eng yomon yo'l edi: «kalit ishlamayapti» degan shubha
//  har safar qolardi va haqiqiy teshik o'sha shubhaning ichida
//  ko'rinmay ketardi (bron belgisi bilan bir xil sabab).
//
//  Doira bu yerda ham CHEGARA: ko'rinmaydigan omborning minusi ham
//  uniki emas.
router.get('/minus', need(...VIEW), wrap(async (req, res) => {
  const doira = whDoira(req);
  const mId = Number(req.query.material_id) || 0;
  const wId = Number(req.query.warehouse_id) || 0;
  if (!mId || !wId) return res.status(400).json({ error: 'Material tanlanmagan' });

  const bosh = (await db.query(
    `SELECT m.name AS material, COALESCE(s.qty, 0)::NUMERIC(14,3) AS bor,
            COALESCE(s.uom, m.uom) AS uom, w.name AS warehouse
       FROM materials m
       JOIN warehouses w ON w.id = $2
       LEFT JOIN v_material_stock s
              ON s.material_id = m.id AND s.warehouse_id = w.id
      WHERE m.id = $1
        AND ($3::int[] IS NULL
             OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($3))`,
    [mId, wId, doira])).rows[0];
  if (!bosh) return res.status(404).json({ error: 'Topilmadi' });

  //  Saldo yugurib boradi: `SUM(...) OVER (ORDER BY ...)`. `id`
  //  UNIQUE, ya'ni teng qator yo'q va tartib har safar bir xil
  //  chiqadi — aks holda javob so'rovdan so'rovga o'zgarib turardi.
  const qator = (await db.query(
    `WITH f AS (
       SELECT f.id, f.moved_on, f.qty, f.note, f.doc_kind, f.doc_id,
              f.other_kind, f.other_id, f.worker_id, f.created_at,
              SUM(f.qty) OVER (ORDER BY f.moved_on, f.id) AS saldo
         FROM v_material_flow f
        WHERE f.material_id = $1 AND f.kind = 'warehouse' AND f.place_id = $2
     )
     SELECT f.id, f.moved_on, f.qty, f.note, f.doc_kind, f.created_at,
            f.other_kind, f.saldo, (f.saldo - f.qty) AS edi,
            wk.name AS worker, ow.name AS other_wh, sp.name AS other_sup,
            u.conveyor_no
       FROM f
       LEFT JOIN workers wk  ON wk.id = f.worker_id
       LEFT JOIN warehouses ow ON ow.id = f.other_id
                              AND f.other_kind = 'warehouse'
       LEFT JOIN suppliers sp  ON sp.id = f.other_id
                              AND f.other_kind = 'supplier'
       LEFT JOIN production_units u ON u.id = f.other_id
                                   AND f.other_kind = 'unit'
      WHERE f.saldo < 0
      ORDER BY f.moved_on, f.id
      LIMIT 1`, [mId, wId])).rows[0] || null;

  const k = (await db.query(
    `SELECT val, updated_at FROM app_settings WHERE key = 'minus_material'`
  )).rows[0] || null;

  res.json({
    material: bosh.material, uom: bosh.uom, warehouse: bosh.warehouse,
    bor: Number(bosh.bor),
    //  Kalitning holati va QACHON o'zgargani: javobning yarmi shu
    //  sanada turadi.
    kalit: { on: String(k?.val || '0') === '1', on_at: k?.updated_at || null },
    boshlanish: qator,
  });
}));

// ─────────────────────────────────────────────── BOSHLANG'ICH QOLDIQ
//
//  Tizim ishga tushgan kundagi holat: qaysi omborda qaysi materialdan
//  nechta. Bir martalik ish, mijozning `opening_debt` i va kassaning
//  boshlang'ich qoldig'i bilan bir xil mantiq — shusiz ombor birinchi
//  kundanoq minusda turardi.
//
//  Harakat jadvalining O'ZIDA yoziladi (`from_kind = 'opening'`):
//  ikkinchi manba har so'rovda UNION talab qilardi va bir kun
//  qoldiqdan ajralib ketardi. «Qayerdan» i esa yashirilmaydi — u
//  ochiq aytiladi: boshlang'ich qoldiq.
router.post('/opening', need(...MANAGE), wrap(async (req, res) => {
  eskiSana(req, req.body.on);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });
  const on = trim(req.body.on);

  //  ★ NARX HUJJATNING VALYUTASIDA (izoh: sql/materials.sql). Kurs
  //  hujjat bo'yicha bitta: bitta javonni bir qatorda dollarda,
  //  ikkinchisida so'mda baholash mumkin, lekin o'sha kunning kursi
  //  baribir bitta — uni har qatorda qayta terish bitta xato raqam
  //  uchun o'nta imkoniyat berardi (kassadagi order bilan bir xil).
  const ccy  = req.body.ccy === 'UZS' ? 'UZS' : 'USD';
  const rate = Number(req.body.rate) || null;

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    let n = 0;
    for (const it of items) {
      const qty = Number(it.qty);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const wh = (await client.query(
        `SELECT id, name, kind FROM warehouses WHERE id = $1`,
        [it.warehouse_id])).rows[0];
      if (!wh) throw new Error('Ombor tanlanmagan');
      if (wh.kind !== 'material')
        throw new Error(`«${wh.name}» xom ashyo ombori emas`);
      const mt = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1`, [it.material_id])).rows[0];
      if (!mt) throw new Error('Material topilmadi');

      //  Bir martalik: o'sha ombor va material uchun boshlang'ich
      //  qoldiq ikkinchi marta yozilmaydi — aks holda qoldiq jimgina
      //  ikki barobar bo'lib ketardi.
      const bor = (await client.query(
        `SELECT 1 FROM material_moves
          WHERE from_kind = 'opening' AND to_kind = 'warehouse'
            AND to_id = $1 AND material_id = $2 AND status = 'ok'`,
        [wh.id, mt.id])).rowCount;
      if (bor) throw new Error(
        `«${mt.name}» uchun «${wh.name}» da boshlang'ich qoldiq allaqachon yozilgan`);

      //  Narx IXTIYORIY: javonda turgan materialning bahosi hali
      //  ma'lum bo'lmasligi mumkin va bu qatorni kiritishga to'siq
      //  bo'lmasligi kerak — omborning qiymati esa BOR narxlardan
      //  hisoblanadi va sahifa buni o'zi aytib turadi. Nol yozish
      //  yo'l emas edi: u «bepul» degani bo'lib qolardi.
      const price = Number(it.price) > 0 ? Number(it.price) : null;
      if (price && ccy === 'UZS' && !rate)
        throw new Error("So'mdagi narx uchun kurs kerak");

      //  Narxi yo'q qatorda valyuta ham, kurs ham yozilmaydi: ular
      //  narxning tafsiloti va narxsiz qatorda hech narsa anglatmaydi.
      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, to_kind, to_id,
                                     moved_on, note, worker_id, price, ccy, rate)
         VALUES ($1,$2,'opening','warehouse',$3,
                 COALESCE($4::date, CURRENT_DATE), $5, $6, $7, $8, $9)`,
        [mt.id, qty, wh.id, on, trim(it.note), req.user.id,
         price, price ? ccy : null, price && ccy === 'UZS' ? rate : null]);
      n++;
    }
    if (!n) throw new Error('Birorta ham qator kiritilmadi');
    await audit(req, { module: 'materials', action: 'opening',
                       entity: 'material_moves', entity_id: n,
                       payload: { count: n } }, client);
    await client.query('COMMIT');
    res.json({ saved: n });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════════════ QOLDIQNI TO'G'RILASH
//
//  ★ MINUSGA TUSHGAN QOLDIQ HUJJAT BILAN NOLGA KELADI (zavod qarori,
//  2026-10). Qoldiq minusga tushishi mumkin va bu ataylab: material
//  allaqachon kesilgan, sarfni rad etish taxtani qaytarmaydi
//  (izoh: `minus_material`). Minus esa BELGI bo'lib qoladi — kirim
//  hujjati yozilmagan.
//
//  Belgini o'chiradigan uchta to'g'ri yo'l bor va ularning hammasi
//  MA'LUM SABABNIKI:
//
//    mol haqiqatda kelgan, hujjati yozilmagan  →  KIRIM (qarz oshadi)
//    tizimdan oldin javonda turgan             →  BOSHLANG'ICH QOLDIQ
//    sarf adashib yozilgan                     →  o'sha qatorni bekor
//
//  To'rtinchi hol ham bor va aynan shu yerda hal qilinadi: sabab
//  TOPILMADI. Material qayerdan kelgani endi ma'lum emas, hech kim
//  undan pul so'ramayapti va javonda nol turibdi — ya'ni uchala yo'l
//  ham yolg'on yozuv bo'lardi. Ilgari bunday qator MINUSDA qolib
//  ketardi va qizil raqam har kuni ko'rinib turardi: ko'z unga
//  o'rganib qolgach, YANGI va haqiqiy minus o'sha to'da orasida
//  ko'rinmay ketardi.
//
//  ★ RAQAM JIMGINA O'ZGARMAYDI — HUJJAT BO'LIB O'ZGARADI. Qoldiqni
//  `UPDATE` bilan nolga qo'yish eng oson yo'l edi va eng yomoni: kim,
//  qachon va NEGA o'zgartirgani hech qayerda qolmasdi. Shuning uchun
//  tuzatish ham oddiy HARAKAT bo'ladi (`material_moves`) — sabab,
//  sana va xodim bilan, tarixda ko'rinadi va kerak bo'lsa bekor
//  qilinadi (kassadagi operatsiya bilan bir xil qoida).
//
//  Tomoni — `writeoff`, va u IKKI YO'NALISHDA ishlaydi:
//
//    qoldiq MINUSDA   writeoff → ombor   «hisobdan tashqari kelgan»
//    qoldiq ORTIQCHA  ombor → writeoff   «hisobdan chiqarildi»
//
//  Ikkinchisi birinchisi bilan BITTA yo'ldan o'tadi: sanoqda ikkala
//  farq ham chiqadi va ikkita mexanizm yozilsa biri ertaga
//  ikkinchisidan ajralib ketardi (vitrinadan qaytarish hujjatining
//  ikki tomonli bo'lgani bilan bir xil sabab).
//
//  ★ NECHTAGA EMAS, NECHTA BO'LISHI KERAKLIGI yuboriladi (`to_qty`).
//  Farqni SERVER hisoblaydi: ekran ochilgandan keyin kirim yozilgan
//  bo'lsa, ekrandagi farq allaqachon eskirgan bo'lardi va tuzatish
//  qoldiqni boshqa tomonga og'dirib yuborardi. Sanoqda beriladigan
//  savol ham aynan shu: «javonda nechta chiqdi».
//
//  ★ NARX YOZILMAYDI. Hisobdan tashqari kelgan materialning bahosi
//  ma'lum emas, nol yozish esa «bepul» degani bo'lardi — narxsiz
//  qator o'rtachaga umuman qo'shilmaydi (na surat, na maxraj), ya'ni
//  omborning qiymati o'z narxli kirimlaridan hisoblanaveradi.
//
//  Huquqi `materials.manage` — javonni sanaydigan odam. Ombor
//  doirasi bu yerda ham CHEGARA: id ni qo'lda yuborib boshqa tsexning
//  omborini to'g'rilab bo'lmaydi.
router.post('/adjust', need(...MANAGE), wrap(async (req, res) => {
  eskiSana(req, req.body.on);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });
  //  Sabab MAJBURIY: tuzatish pulga tegadi (ombor qiymati o'zgaradi)
  //  va «nega nolga tushdi» degan savol keyin beriladi. Sababsiz
  //  hujjat o'sha savolni javobsiz qoldirardi.
  const sabab = trim(req.body.note);
  if (!sabab) return res.status(400).json({ error: 'Sabab yozilmagan' });
  const on = trim(req.body.on);
  const doira = whDoira(req);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    let n = 0, jami = 0;
    for (const it of items) {
      const wh = (await client.query(
        `SELECT w.id, w.name, w.kind FROM warehouses w
          WHERE w.id = $1
            AND ($2::int[] IS NULL
                 OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))`,
        [it.warehouse_id, doira])).rows[0];
      if (!wh) throw new Error('Ombor tanlanmagan');
      if (wh.kind !== 'material')
        throw new Error(`«${wh.name}» xom ashyo ombori emas`);
      const mt = (await client.query(
        `SELECT m.id, m.name, m.uom,
                COALESCE(s.qty, 0)::NUMERIC(14,3) AS bor
           FROM materials m
           LEFT JOIN v_material_stock s
                  ON s.material_id = m.id AND s.warehouse_id = $2
          WHERE m.id = $1`, [it.material_id, wh.id])).rows[0];
      if (!mt) throw new Error('Material topilmadi');

      //  Bo'sh yuborilgani NOL degani: minusni nolga keltirish shu
      //  oynaning asosiy ishi va uni har qatorda qo'lda terib
      //  o'tirish ortiqcha bo'lardi.
      const nishon = it.to_qty === '' || it.to_qty == null ? 0 : Number(it.to_qty);
      if (!Number.isFinite(nishon) || nishon < 0)
        throw new Error(`«${mt.name}» — sanoq soni noto'g'ri`);
      const farq = Number((nishon - Number(mt.bor)).toFixed(3));
      //  Farqi yo'q qator O'TKAZIB YUBORILADI, xato emas: ro'yxat
      //  ochilgandan keyin kirim yozilgan bo'lishi mumkin va o'shanda
      //  tuzatiladigan narsa qolmagan.
      if (!farq) continue;

      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, moved_on, note, worker_id)
         VALUES ($1, $2,
                 CASE WHEN $3 THEN 'writeoff' ELSE 'warehouse' END,
                 CASE WHEN $3 THEN NULL      ELSE $4::int    END,
                 CASE WHEN $3 THEN 'warehouse' ELSE 'writeoff' END,
                 CASE WHEN $3 THEN $4::int   ELSE NULL       END,
                 COALESCE($5::date, CURRENT_DATE), $6, $7)`,
        [mt.id, Math.abs(farq), farq > 0, wh.id, on || null, sabab, req.user.id]);
      n++;
      jami += farq;
    }
    if (!n) throw new Error("To'g'rilanadigan qator yo'q");
    await audit(req, { module: 'materials', action: 'adjust',
                       entity: 'material_moves', entity_id: n,
                       payload: { count: n, note: sabab } }, client);
    await client.query('COMMIT');
    res.json({ saved: n, jami: Number(jami.toFixed(3)) });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════ KONVERGA XOM ASHYO BIRIKTIRISH
//
//  ★ ZAVOD QARORI (2026-09): sarfni TSEX BOSHLIG'I yozadi, o'z
//  telefonidan, konverni keyingi bo'limga o'tkazadigan ekranning
//  O'ZIDA.
//
//  Sarf ombor xodimining ishi emas: materialni konverga kim
//  sarflaganini faqat tsexda turgan odam biladi va u o'sha yerda —
//  bo'limlar ekranida — turadi. Alohida sahifa qilinsa boshliq kun
//  bo'yi ikki ekran orasida yurardi va ko'pincha umuman yozmasdi;
//  yozilmagan sarf esa tannarxni butunlay yo'q qiladi.
//
//  Harakat `material_moves` da, boshqa hech qayerda: ombor → KONVER
//  (`to_kind = 'unit'`). Ombor qoldig'i shu bilan kamayadi va ikkinchi
//  jadval yozilmadi — «qancha bor» va «qancha ketdi» bitta manbadan
//  hisoblanadi.
//
//  Huquqi `materials.request` — nomi shuni aytadi: «talabnoma yozish
//  va SARFNI yozish». Tsex boshlig'ida u allaqachon bor.

//  Konverning doirasi — ishlab chiqarishdagi bilan AYNAN bir xil
//  qoida (`/:id/bron`, `modules/units.js`): javobgar tsex, u bo'sh
//  bo'lsa marshrutning birinchi qadami. Ikki xil yozilsa boshliq o'z
//  konverini bir ekranda ko'rib, ikkinchisida ko'rmay qolardi.
async function konverDoira(req, id) {
  //  Konverning doirasi OMBORNIKI emas, ishlab chiqarishniki: xodim
  //  qaysi konverga material biriktira olishini tsex doirasi hal
  //  qiladi va ombor belgisi («barcha ombor») unga tegmaydi.
  const d = req.user.scope_shop_ids || [];
  const doira = d.length ? d : null;
  if (!doira) return;
  const ok = (await db.query(
    `SELECT 1 FROM v_unit_register WHERE id = $1
      AND COALESCE(owner_shop_id, (
            SELECT s2.shop_id FROM v_product_route pr
              JOIN sections s2 ON s2.id = pr.section_id
             WHERE pr.product_id = v_unit_register.product_id
             ORDER BY pr.step_no LIMIT 1)) = ANY($2)`,
    [id, doira])).rowCount;
  if (!ok) throw Object.assign(
    new Error('Bu konver sizning doirangizda emas'), { status: 403 });
}

//  ★ BEGONA BO'LIM — FAQAT XOM ASHYO (zavod qarori, 2026-10;
//  `section_material_groups`). SP suyanchig'i stul tsexining «Qoplash»
//  bo'limida qoplanadi, konver esa u yerga marshrut bo'yicha bormaydi.
//  O'sha bo'limning boshlig'i SP konveriga o'z omboridan mato yozadi:
//  doirasi konverniki emas, BO'LIMNIKI. Qaytaradi: sarf yoziladigan
//  bo'lim (va uning tsexi), yo'q bo'lsa null.
async function mehmonBolim(q, req, unitId, sectionId) {
  if (!sectionId) return null;
  const d = req.user.scope_shop_ids || [];
  return (await q.query(
    `SELECT s.id AS section_id, s.shop_id
       FROM section_material_groups smg
       JOIN sections s ON s.id = smg.section_id
       JOIN production_units u ON u.id = $1
       JOIN products p ON p.id = u.product_id AND p.group_id = smg.group_id
      WHERE smg.section_id = $2
        AND ($3::int[] IS NULL OR s.shop_id = ANY($3))`,
    [unitId, Number(sectionId) || 0, d.length ? d : null])).rows[0] || null;
}

//  ★ XOM ASHYO TASDIG'IDA TUZATISH (zavod qarori, 2026-12). Tasdiqlovchi
//  (`production.matcheck`) T/M omborga jo'natilgan, hali tasdiqlanmagan
//  konverning ORTIQCHA sarfini tuzatadi — sarf o'tgan kunda yozilgan
//  bo'lsa ham (eski sana qoidasidan istisno: konver hali ochiq).
async function tasdiqdaTuzatadi(q, req, unitId) {
  if (!req.user.permissions.includes('production.matcheck')) return false;
  return (await q.query(
    `SELECT 1 FROM production_units u
       JOIN production_units k ON lower(k.conveyor_no) = lower(u.conveyor_no)
      WHERE u.id = $1 AND k.status = 'production'
        AND k.handover_on IS NOT NULL AND k.mat_ok_at IS NULL`,
    [unitId])).rowCount > 0;
}

//  Konverning o'z doirasi YOKI begona bo'lim — ikkalasidan biri.
async function sarfDoira(q, req, unitId, sectionId) {
  const m = await mehmonBolim(q, req, unitId, sectionId);
  if (m) return m;
  await konverDoira(req, unitId);
  return null;
}

//  ★ YOZILGAN SARF QATORI — YOZILGAN BO'LIMNING TSEXI HAM TUZATADI
//  (zavod qarori, 2026-11; C26-292). Konver egasi Korpus, xato esa lak
//  tsexida yozilgan: konver lakdan o'tib ketgan va lak boshlig'iga
//  «doirangizda emas» chiqardi. Mavjud qatorni (tuzatish, bekor,
//  tiklash) qator yozilgan BO'LIMNING tsexi yoki manba OMBORNING tsexi
//  doirada bo'lsa ham ochiladi; bo'lmasa — eskicha `sarfDoira`.
async function sarfQatorDoira(q, req, mv) {
  const d = req.user.scope_shop_ids || [];
  if (d.length) {
    const ok = (await q.query(
      `SELECT 1 FROM material_moves m
         LEFT JOIN sections s   ON s.id = m.section_id
         LEFT JOIN warehouses w ON w.id = m.from_id AND m.from_kind = 'warehouse'
        WHERE m.id = $1
          AND (s.shop_id = ANY($2)
               OR COALESCE(w.owner_shop_id, w.shop_id) = ANY($2))`,
      [mv.id, d])).rowCount;
    if (ok) return null;
  }
  return sarfDoira(q, req, mv.to_id, mv.section_id);
}

//  ★ OMBOR RO'YXATI TARTIBLANADI, TANLAB QO'YILMAYDI. Eng to'g'risi
//  birinchi turadi — konver turgan BO'LIMNING ombori, keyin o'sha
//  bo'lim TSEXining ombori — va sahifa birinchisini oladi.
//
//  Qattiq tanlab qo'yilmasligining sababi: har bo'limda ham, har
//  tsexda ham ombor bo'lishi SHART emas (stul tsexida bo'limsiz ombor
//  yo'q). Topilmasa oyna umuman ochilmasdi va boshliq nega
//  ishlamayotganini bilmasdi. Endi ro'yxat qisqarmaydi — faqat
//  tartibi javob beradi.
const OMBOR = `
  SELECT w.id, w.code, w.name, w.section_id, sc.name AS section,
         COALESCE(o.name, sh.name) AS shop
    FROM warehouses w
    LEFT JOIN sections sc ON sc.id = w.section_id
    LEFT JOIN shops    sh ON sh.id = w.shop_id
    LEFT JOIN shops    o  ON o.id  = w.owner_shop_id
   WHERE w.kind = 'material' AND w.is_active
     AND ($1::int[] IS NULL
          OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))
   ORDER BY (w.section_id IS NOT DISTINCT FROM $2::int) DESC,
            (w.shop_id IS NOT DISTINCT FROM $3::int
             AND w.section_id IS NULL) DESC,
            w.sort, w.name`;

//  ★ KONVERNING XOM ASHYO SARFI — RAQAM BO'YICHA (zavod qarori,
//  2026-10; konver pasportidagi «Xom ashyo sarfi»). Sarf yozilardi,
//  lekin uni TEKSHIRADIGAN joy yo'q edi: ▣ oynasi bitta BO'LAKNI
//  ko'rsatadi, konver esa bo'linadi va sarf qaysi bo'lakda turgani
//  tasodif. Shuning uchun ro'yxat RAQAMNING hamma qatori bo'yicha
//  yig'iladi — tannarx qoidasi bilan bir xil.
//
//  Narx faqat narx huquqi borida: pasport savdo va ombor uchun ham
//  ochiq va u yerda pul turmaydi. Narx — manba omborning O'RTACHA
//  kirim narxi (`v_material_stock` bilan bir xil formula).
//  Xom ashyo tasdiqlovchisi ham pulni ko'radi: qaror sarfning qiymatiga
//  qarab qilinadi (izoh: sql/units.sql, `mat_approver`).
const SARF_NARX = [...NARX_HUQUQ, 'production.manage', 'cash.view', 'production.matcheck'];
router.get('/conveyor', need(...VIEW, 'production.view', 'production.entry',
  'production.matcheck'),
  wrap(async (req, res) => {
  const no = String(req.query.no || '').trim();
  if (!no) return res.status(400).json({ error: 'Konver raqami yozilmagan' });
  const narx = SARF_NARX.some((p) => req.user.permissions.includes(p));
  const { rows } = await db.query(
    `WITH ortacha AS (
       SELECT place_id, material_id,
              SUM(qty * price_usd) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL)
              / NULLIF(SUM(qty) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL), 0)
                AS price
         FROM v_material_flow WHERE kind = 'warehouse'
        GROUP BY place_id, material_id)
     SELECT mv.id, mv.qty, mv.unit_qty, mv.moved_on, mv.status, mv.note,
            m.id AS material_id, m.name AS material, m.code, m.uom,
            w.name AS warehouse, sc.name AS section,
            wk.name AS worker, u.part,
            --  Bo'lak (xom ashyo tasdig'ida har bo'lakning o'z sarfi)
            u.id AS unit_id, u.qty AS unit_now, u.status AS unit_status,
            o.price::NUMERIC(16,4) AS price
       FROM material_moves mv
       JOIN production_units u ON u.id = mv.to_id
       JOIN materials m ON m.id = mv.material_id
       LEFT JOIN warehouses w ON w.id = mv.from_id AND mv.from_kind = 'warehouse'
       LEFT JOIN sections sc  ON sc.id = w.section_id
       LEFT JOIN workers wk   ON wk.id = mv.worker_id
       LEFT JOIN ortacha o    ON o.place_id = mv.from_id
                             AND o.material_id = mv.material_id
                             AND mv.from_kind = 'warehouse'
      WHERE mv.to_kind = 'unit' AND lower(u.conveyor_no) = lower($1)
      ORDER BY mv.moved_on, mv.id`, [no]);
  if (!narx) rows.forEach((r) => { delete r.price; });
  //  ★ CHIQQANDAN KEYIN FURNITURA O'ZI QO'SHILADI (zavod qarori,
  //  2026-11). Furnitura yuk xatiga MAHSULOT bo'yicha yoziladi; konver
  //  qaysi qatorniki ekani saqlanmagan, shuning uchun ulush shu
  //  buyurtmada shu mahsulotdan chiqqan donaga bo'linadi (`order_no` +
  //  `product_id` — `sotilgan-narx` bilan bir xil bog'lanish).
  const furn = narx ? (await db.query(
    `WITH ortacha AS (
       SELECT place_id, material_id,
              SUM(qty * price_usd) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL)
              / NULLIF(SUM(qty) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL), 0)
                AS price
         FROM v_material_flow WHERE kind = 'warehouse'
        GROUP BY place_id, material_id),
     f AS (
       SELECT o.order_no, mv.product_id,
              SUM(mv.qty * COALESCE(mv.price_usd, a.price)) AS summa
         FROM material_moves mv
         JOIN orders o ON o.id = mv.to_id AND o.status = 'shipped'
         LEFT JOIN ortacha a ON a.place_id = mv.from_id
                            AND a.material_id = mv.material_id
        WHERE mv.to_kind = 'order' AND mv.status = 'ok'
        GROUP BY 1, 2),
     s AS (
       SELECT order_no, product_id, SUM(qty) AS soni
         FROM production_units
        WHERE status = 'shipped' AND order_no IS NOT NULL
        GROUP BY 1, 2)
     SELECT u.order_no, SUM(u.qty)::int AS qty,
            SUM(f.summa * u.qty / NULLIF(s.soni, 0))::NUMERIC(16,2) AS summa
       FROM production_units u
       JOIN f ON f.order_no = u.order_no AND f.product_id = u.product_id
       JOIN s ON s.order_no = u.order_no AND s.product_id = u.product_id
      WHERE lower(u.conveyor_no) = lower($1) AND u.status = 'shipped'
      GROUP BY u.order_no ORDER BY u.order_no`, [no])).rows : [];
  res.json({ conveyor_no: no, narx, rows, furn });
}));

//  Konverga nima biriktirilgani va qayerdan olinishi mumkinligi —
//  BITTA so'rovda: telefonda oyna ochilganda ikkinchi so'rovni kutib
//  turish sezilarli.
router.get('/unit/:id', need(...VIEW, 'materials.request'),
  wrap(async (req, res) => {
  const mehmon = await sarfDoira(db, req, req.params.id, req.query.section_id);
  const doira = whDoira(req);
  const u = (await db.query(
    `SELECT u.id, u.conveyor_no, u.qty, u.current_section_id AS section_id,
            p.name AS product, s.name AS section, s.shop_id
       FROM production_units u
       LEFT JOIN products p ON p.id = u.product_id
       LEFT JOIN sections s ON s.id = u.current_section_id
      WHERE u.id = $1`, [req.params.id])).rows[0];
  if (!u) return res.status(404).json({ error: 'Konver topilmadi' });
  //  Begona bo'limdan ochilsa ombor tartibi O'SHA bo'limdan: Qoplash
  //  ombori birinchi, konver turgan bo'limniki emas.
  const joy = mehmon || u;

  const [whs, rows] = await Promise.all([
    db.query(OMBOR, [doira, joy.section_id, joy.shop_id]),
    //  Bekor qilingani ham chiqadi, lekin o'chirilgan holida: sarf
    //  PULGA tegadi va yo'qolgan qator savol qoldirardi («men yozgan
    //  edim-ku»). Ombor qoldig'iga esa qo'shilmaydi (`status = 'ok'`).
    db.query(
      `SELECT mv.id, mv.qty, mv.moved_on, mv.status, mv.price_usd,
              m.name AS material, m.uom, w.name AS warehouse,
              wk.name AS worker
         FROM material_moves mv
         JOIN materials m ON m.id = mv.material_id
         LEFT JOIN warehouses w ON w.id = mv.from_id AND mv.from_kind = 'warehouse'
         LEFT JOIN workers wk   ON wk.id = mv.worker_id
        WHERE mv.to_kind = 'unit' AND mv.to_id = $1
        ORDER BY mv.id DESC`, [req.params.id]),
  ]);
  res.json({ unit: u, warehouses: whs.rows, rows: rows.rows });
}));

//  ★ QOLDIQDAN KO'P SARFLASH TO'XTATILMAYDI, lekin AYTILADI (zavod
//  qarori, 2026-09). Material allaqachon kesilgan — yozuvni rad etish
//  taxtani qaytarmaydi, faqat yozuvni yo'qotadi. Ombor qoldig'i
//  minusga tushsa bu kirim hujjati yozilmaganining BELGISI bo'ladi va
//  ekranda qizil bo'lib turadi.
//
//  To'siq qo'yilsa modul birinchi kundanoq ishlamasdi: tsex omborlari
//  hozircha bo'sh va talabnoma moduli hali yozilmagan.
router.post('/unit/:id/consume', need('materials.request', ...MANAGE),
  wrap(async (req, res) => {
  eskiSana(req, req.body.on);
  const mehmon = await sarfDoira(db, req, req.params.id, req.body.section_id);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });
  const doira = whDoira(req);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const u = (await client.query(
      `SELECT u.id, u.qty, u.status, u.current_section_id AS section_id, s.shop_id
         FROM production_units u
         LEFT JOIN sections s ON s.id = u.current_section_id
        WHERE u.id = $1 AND u.status <> 'cancelled'`,
      [req.params.id])).rows[0];
    if (!u) throw new Error('Konver topilmadi');
    //  ★ TSEXDAN CHIQQAN KONVERGA — FAQAT ADMINISTRATOR (`sales.fix`,
    //  zavod qarori 2026-11; pasportdagi «+ Xom ashyo»). Omborda yoki
    //  mijozda turgan konverning tannarxi yopilgan oyga tegadi — tsex
    //  boshlig'i sarfni tsexda (▣) yozadi.
    if (u.status !== 'production' && !(req.user.permissions || []).includes('sales.fix'))
      throw Object.assign(new Error('Tsexdan chiqqan konverga xom ashyoni faqat administrator qo\'shadi'),
                          { status: 403 });
    delete u.status;
    //  Begona bo'limda sarf O'SHA bo'limga yoziladi: ish shu yerda
    //  qilingan va «qaysi bo'limda sarflandi» degan savolning javobi.
    if (mehmon) Object.assign(u, mehmon);

    //  Ombor RO'YXATDAN tanlanadi va ro'yxat doira bilan chegaralangan:
    //  id ni qo'lda yuborib boshqa tsexning omboridan yozib bo'lmaydi
    //  (tugmani yashirish himoya emas).
    const whs = (await client.query(
      OMBOR, [doira, u.section_id, u.shop_id])).rows;
    const wh = req.body.warehouse_id
      ? whs.find((w) => w.id === Number(req.body.warehouse_id))
      : whs[0];
    if (!wh) throw new Error('Ombor topilmadi');

    let n = 0;
    for (const it of items) {
      const qty = Number(it.qty);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const m = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1 AND active`,
        [it.material_id])).rows[0];
      if (!m) throw new Error('Material topilmadi');
      await yetarlimi(client, wh.id, m.id, qty, m.name);
      //  Narx yozilmaydi: sarflangan materialning bahosi KIRIMLARDAN
      //  hisoblanadi (o'rtacha narx, izoh: sql/materials.sql). Boshliq
      //  har qatorda narx terib o'tirsa bitta xato raqam butun
      //  tannarxni buzardi.
      await client.query(
        //  ★ QAYSI BO'LIMDA SARFLANGANI YOZILADI (izoh:
        //  sql/materials.sql). Konver bo'limdan bo'limga o'tkazilganda
        //  «shu bo'limda material biriktirilganmi» degan savolga javob
        //  AYNAN shu ustundan chiqadi. Ombordan chiqarib bo'lmasdi:
        //  `warehouses.section_id` ixtiyoriy va tsexning umumiy ombori
        //  har doim bo'limsiz turadi.
        //  ★ DONA SONI HAM YOZILADI (`unit_qty`, izoh: sql/materials.sql):
        //  sarf AYNAN shu paytdagi donalarga qilingan va qatorning `qty`
        //  si ertaga bo'linib yoki birlashib o'zgaradi — keyin
        //  hisoblab bo'lmaydi.
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, moved_on, note, worker_id,
                                     section_id, unit_qty)
         VALUES ($1,$2,'warehouse',$3,'unit',$4,
                 COALESCE($5::date, CURRENT_DATE), $6, $7, $8, $9)`,
        [m.id, qty, wh.id, u.id, trim(req.body.on), trim(it.note), req.user.id,
         u.section_id, u.qty]);
      n++;
    }
    if (!n) throw new Error('Birorta ham qator kiritilmadi');
    await audit(req, { module: 'materials', action: 'consume',
                       entity: 'production_units', entity_id: Number(u.id),
                       payload: { warehouse_id: wh.id, count: n } }, client);
    await client.query('COMMIT');
    res.json({ saved: n, warehouse: wh.name });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Adashib yozilgani O'CHIRILMAYDI, bekor qilinadi: qoldiqdan chiqadi,
//  tarixda qoladi (kassadagi operatsiya va material harakati bilan bir
//  xil qoida). Bekor qilingan qatorni ikkinchi marta bekor qilib
//  bo'lmaydi — u allaqachon hech qaysi hisobda yo'q.
router.post('/consume/:id/cancel', need('materials.request', ...MANAGE),
  wrap(async (req, res) => {
  const mv = (await db.query(
    `SELECT id, to_id, section_id, moved_on FROM material_moves
      WHERE id = $1 AND to_kind = 'unit' AND status = 'ok'`,
    [req.params.id])).rows[0];
  if (!mv) return res.status(404).json({ error: 'Sarf topilmadi' });
  eskiSana(req, mv.moved_on, "O'tgan kungi sarfni bekor qilishni");
  await sarfQatorDoira(db, req, mv);
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = $1`,
                 [mv.id]);
  await audit(req, { module: 'materials', action: 'consume-cancel',
                     entity: 'material_moves', entity_id: mv.id });
  res.json({ ok: true });
}));

//  ★ SARFNING SONI TUZATILADI — KONVER QAYERDA TURGANIDAN QAT'I NAZAR
//  (zavod qarori, 2026-11; konver pasportidagi ✎). C26-292 da korpus
//  tsexi Owen oyoqni 76 ta deb yozgan, xato esa xom ashyo tasdig'ida —
//  konver qadoqlashda — topildi. ▣ faqat O'Z bo'limidagi konverda, ya'ni
//  tuzatish uchun konverni lakdan korpusgacha orqaga haydash kerak
//  bo'lardi: yolg'on harakat, faqat bitta raqam uchun. Endi o'sha
//  QATORNING o'zi tuzatiladi: bo'lim, ombor, kun va kim yozgani
//  qoladi, faqat soni almashadi; eski va yangi soni hamda SABAB
//  auditda (`consume-fix`). Doira bekor qilish bilan BITTA (`sarfDoira`
//  — konverning egasi tsexi, joyi emas). Ko'paytirishda ombor to'sig'i
//  faqat FARQQA qo'yiladi: eski soni allaqachon qoldiqdan ayirilgan.
router.post('/consume/:id/fix', need('materials.request', ...MANAGE, 'production.matcheck'),
  wrap(async (req, res) => {
  const qty = Number(req.body?.qty);
  const sabab = String(req.body?.reason || '').trim();
  //  0 — butunlay bekor: hammasi o'z omboriga qaytadi (C26-292: 76 ta
  //  Owen oyoq korpus tsex omboriga qaytishi kerak edi)
  if (!(qty >= 0) || req.body?.qty === '' || req.body?.qty == null)
    return res.status(400).json({ error: "Sonini yozing (0 — butunlay bekor)" });
  if (!sabab) return res.status(400).json({ error: 'Sababini yozing' });
  //  Doira tranzaksiyadan OLDIN: `konverDoira` hovuzdan o'qiydi (3-qoida)
  const bor = (await db.query(
    `SELECT id, to_id, section_id, moved_on FROM material_moves
      WHERE id = $1 AND to_kind = 'unit' AND status = 'ok'`, [req.params.id])).rows[0];
  if (!bor) return res.status(404).json({ error: 'Sarf topilmadi' });
  const tasdiqda = await tasdiqdaTuzatadi(db, req, bor.to_id);
  if (!tasdiqda) {
    //  Tasdiqlovchidan boshqasi — eskicha: materials huquqi va doira
    if (!req.user.permissions.some((x) => ['materials.request', ...MANAGE].includes(x)))
      return res.status(403).json({ error: 'Faqat tasdiq kutayotgan konverning sarfi' });
    eskiSana(req, bor.moved_on, "O'tgan kungi sarfni tuzatishni");
    await sarfQatorDoira(db, req, bor);
  }
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const mv = (await client.query(
      `SELECT id, to_id, section_id, from_kind, from_id, material_id, qty
         FROM material_moves
        WHERE id = $1 AND to_kind = 'unit' AND status = 'ok' FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!mv) throw Object.assign(new Error('Sarf topilmadi'), { status: 404 });
    const farq = qty - Number(mv.qty);
    if (farq > 0 && mv.from_kind === 'warehouse')
      await yetarlimi(client, mv.from_id, mv.material_id, farq);
    if (qty === 0)
      await client.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = $1`, [mv.id]);
    else
      await client.query(`UPDATE material_moves SET qty = $2 WHERE id = $1`, [mv.id, qty]);
    await audit(req, { module: 'materials', action: 'consume-fix',
      entity: 'material_moves', entity_id: mv.id,
      payload: { edi: Number(mv.qty), boldi: qty, sabab } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, edi: Number(mv.qty), boldi: qty });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  ★ ADASHIB YOZILGAN BOSHLANG'ICH QOLDIQ BEKOR QILINADI (zavod
//  qarori, 2026-09). Qoldiq bir martalik ish va o'sha bir martada
//  adashish oson: material boshqa omborga tushib qolardi va uni
//  hisobdan chiqaradigan yo'l YO'Q edi — tuzatishning yagona usuli
//  o'sha materialni «minus» qilib ikkinchi marta yozish bo'lardi,
//  ya'ni ombor tarixida ikkita yolg'on qator qolardi.
//
//  O'CHIRILMAYDI, BEKOR QILINADI: qoldiqdan chiqadi, tarixda esa
//  o'chirilgan holida qoladi (kassadagi operatsiya va konverga sarf
//  bilan bir xil qoida).
//
//  FAQAT boshlang'ich qoldiq qatori: kirim HUJJAT bilan bekor
//  qilinadi (u ta'minotchining qarziga ham tegadi), talabnomaniki
//  esa o'z hujjatining qatori — bitta qatorni yakka bekor qilish
//  hujjatni haqiqatdan ajratib qo'yardi.
//  ★ TO'G'RILASH QATORI HAM SHU YO'LDAN BEKOR QILINADI (zavod qarori,
//  2026-10). Boshlang'ich qoldiq ham, sanoq tuzatishi ham HUJJATSIZ
//  harakat: ikkalasi ham to'g'ridan-to'g'ri `material_moves` ga
//  yoziladi va ikkalasini ham faqat shu yerdan orqaga olish mumkin.
//  Ikkinchi yo'l yozilsa bir kun biri ikkinchisidan ajralib ketardi
//  — shart BITTA joyda turadi.
//
//  Ombor tomoni ikki xil bo'lishi mumkin: tuzatish ombornikini
//  OSHIRSA ombor qabul qiluvchi tomonda, kamaytirsa beruvchi tomonda
//  turadi. Doira esa ikkalasida ham bir xil tekshiriladi.
const QOLDA = `((m.from_kind = 'opening'   AND m.to_kind = 'warehouse')
             OR (m.from_kind = 'writeoff'  AND m.to_kind = 'warehouse')
             OR (m.from_kind = 'warehouse' AND m.to_kind = 'writeoff')
             OR (m.from_kind IN ('warehouse', 'opening') AND m.to_kind = 'cogs'))`;

// ───────────────────────────────────────── BEKOR QILISHNI QAYTARISH
//
//  ★ ADASHIB BEKOR QILINGANI QAYTARILADI (zavod qarori, 2026-10).
//  Bekor qilish bitta bosish va u ham bexosdan bosiladi — «×»
//  o'tkazish tugmasining yonida turadi. Qaytaradigan joy esa YO'Q edi:
//  yagona chora o'sha sarfni QAYTADAN yozish bo'lardi va o'shanda
//  tarixda ikkita qator qolardi — biri bekor qilingan, ikkinchisi
//  yangi, boshqa sana va boshqa odam bilan. Konveyer raqami bo'yicha
//  tannarx yig'indisi to'g'ri chiqardi-yu, «kim va qachon sarfladi»
//  degan savolga ikkita javob bo'lib qolardi.
//
//  Qaytarish YANGI QATOR YOZMAYDI: o'sha qatorning o'zi `ok` ga
//  qaytadi — sanasi ham, soni ham, kim yozgani ham o'sha holda
//  qoladi. Audit jurnalida esa uchala harakat ham ko'rinadi
//  (`consume`, `consume-cancel`, `consume-restore`): «kim bekor
//  qildi va kim qaytardi» degan savol alohida javob talab qiladi.
//
//  Huquqi va doirasi bekor qilish bilan AYNAN bir xil: qaytarish ham
//  o'sha qatorga tegadi va ikkinchi qoida yozilsa bir kun biri
//  ikkinchisidan ajralib ketardi.
router.post('/consume/:id/restore', need('materials.request', ...MANAGE),
  wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const mv = (await client.query(
      `SELECT id, to_id, from_id, material_id, qty, section_id, moved_on FROM material_moves
        WHERE id = $1 AND to_kind = 'unit' AND status = 'cancelled'
        FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!mv) { const e = new Error('Bekor qilingan sarf topilmadi');
               e.status = 404; throw e; }
    eskiSana(req, mv.moved_on, "O'tgan kungi sarfni tiklashni");
    await sarfQatorDoira(client, req, mv);
    //  Tiklash sarfni QAYTA ayiradi — ya'ni u yozishning o'zi bilan
    //  bir xil qoidaga bo'ysunadi. Aks holda bekor qilib, darrov
    //  tiklash to'siqni bitta bosishda chetlab o'tardi.
    await yetarlimi(client, mv.from_id, mv.material_id, mv.qty, null, SARF_BOR);
    await client.query(`UPDATE material_moves SET status = 'ok' WHERE id = $1`,
                       [mv.id]);
    await audit(req, { module: 'materials', action: 'consume-restore',
                       entity: 'material_moves', entity_id: mv.id }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Boshlang'ich qoldiq va sanoq tuzatishi ham shu yo'ldan qaytadi —
//  shart QOLDA da, bitta joyda (bekor qilish bilan bir xil).
router.post('/moves/:id/restore', need(...MANAGE), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const mv = (await client.query(
      `SELECT m.id, w.name AS ombor, m.material_id, m.qty, m.from_kind, m.from_id,
              m.moved_on
         FROM material_moves m
         JOIN warehouses w
           ON w.id = CASE WHEN m.to_kind = 'warehouse' THEN m.to_id ELSE m.from_id END
        WHERE m.id = $1 AND m.status = 'cancelled'
          AND ${QOLDA}
          AND m.doc_kind IS NULL
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
        FOR UPDATE OF m`,
      [req.params.id, whDoira(req)])).rows[0];
    if (!mv) {
      const e = new Error(
        "Bekor qilingan qator topilmadi. Kirim hujjati o'z oynasidan, "
        + "talabnomaniki esa hujjatdan tiklanadi");
      e.status = 404; throw e;
    }
    eskiSana(req, mv.moved_on, "O'tgan kungi qatorni tiklashni");
    //  Qator IKKI tomonlama: ombor QABUL QILUVCHI tomonda bo'lsa
    //  tiklash qoldiqni oshiradi (boshlang'ich qoldiq, sanoqdagi
    //  «hisobda yo'q edi») — unga to'siq kerak emas. Ombor
    //  BERUVCHI tomonda bo'lsa (sanoqdagi «hisobdan chiqarildi»)
    //  tiklash qoldiqni KAMAYTIRADI va qoida o'sha: minusga
    //  tushirmaydi.
    if (mv.from_kind === 'warehouse')
      await yetarlimi(client, mv.from_id, mv.material_id, mv.qty, null, SARF_BOR);
    await client.query(`UPDATE material_moves SET status = 'ok' WHERE id = $1`,
                       [mv.id]);
    await audit(req, { module: 'materials', action: 'move-restore',
                       entity: 'material_moves', entity_id: mv.id,
                       payload: { warehouse: mv.ombor } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

router.post('/moves/:id/cancel', need(...MANAGE), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const mv = (await client.query(
      `SELECT m.id, w.name AS ombor, m.material_id, m.qty,
              m.to_kind, m.to_id, m.moved_on,
              (m.from_kind = 'opening') AS boshlangich
         FROM material_moves m
         JOIN warehouses w
           ON w.id = CASE WHEN m.to_kind = 'warehouse' THEN m.to_id ELSE m.from_id END
        WHERE m.id = $1 AND m.status = 'ok'
          AND ${QOLDA}
          AND m.doc_kind IS NULL
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
        FOR UPDATE OF m`,
      [req.params.id, whDoira(req)])).rows[0];
    if (!mv) {
      const e = new Error(
        "Boshlang'ich qoldiq yoki to'g'rilash qatori topilmadi. Kirim "
        + "hujjati o'z oynasidan, talabnomaniki esa hujjatdan bekor qilinadi");
      e.status = 404; throw e;
    }
    eskiSana(req, mv.moved_on, "O'tgan kungi qatorni bekor qilishni");
    //  Bekor qilish TESKARI tomonga ishlaydi: ombor qabul qiluvchi
    //  tomonda bo'lsa (boshlang'ich qoldiq, «hisobda yo'q edi») bekor
    //  qilish o'sha kirimni qoldiqdan OLIB TASHLAYDI — ya'ni u ham
    //  chiqim va o'sha qoidaga bo'ysunadi.
    if (mv.to_kind === 'warehouse')
      await yetarlimi(client, mv.to_id, mv.material_id, mv.qty, null, SARF_BOR);
    await client.query(
      `UPDATE material_moves SET status = 'cancelled' WHERE id = $1`, [mv.id]);
    await audit(req, { module: 'materials',
                       action: mv.boshlangich ? 'opening-cancel' : 'adjust-cancel',
                       entity: 'material_moves', entity_id: mv.id,
                       payload: { warehouse: mv.ombor } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════════════ FURNITURA YUK XATIGA
//
//  ★ ZAVOD QARORI (2026-11; izoh: sql/materials.sql, `needs_hardware`).
//  Furnitura tsexda konverga QO'YILMAYDI — mahsulot sotilmasa ruchkalar
//  ham omborda muzlab yotardi. Xom ashyo mudiri chiqayotgan buyurtmani
//  ko'radi va har MAHSULOTIGA kerakli furniturani yozadi; ombor qoldig'i
//  shu paytda kamayadi, tannarx esa buyurtma chiqib ketgan oyda o'sha
//  mahsulotning turkumiga tushadi.
//
//  Ro'yxat — «Mijozga chiqarilsin» (`to_ship`) buyurtmalar: savdo kunni
//  kelishib bo'lgan, mudir yig'adi. Belgisi bor guruhning mahsuloti
//  bo'lmasa buyurtma ro'yxatga tushmaydi.
//
//  Shart BITTA joyda (`FURN_KERAK`): ro'yxat, navbat va `/ship` dagi
//  to'siq bir xil qatorlarni sanaydi.
const FURN_KERAK = `
  SELECT i.order_id, i.product_id, p.name AS product, g.name AS product_type,
         SUM(i.qty)::int AS qty,
         EXISTS (SELECT 1 FROM material_moves mv
                  WHERE mv.to_kind = 'order' AND mv.to_id = i.order_id
                    AND mv.product_id = i.product_id AND mv.status = 'ok') AS berildi,
         --  Shu buyurtmadagi shu mahsulotning konverlari (zavod qarori,
         --  2026-12): furnitura qaysi konverga ketganini ko'rish uchun.
         (SELECT ARRAY_AGG(DISTINCT u.conveyor_no ORDER BY u.conveyor_no)
            FROM production_units u JOIN orders o2 ON o2.order_no = u.order_no
           WHERE o2.id = i.order_id AND u.product_id = i.product_id
             AND u.status <> 'cancelled') AS konverlar
    FROM order_items i
    JOIN products p       ON p.id = i.product_id
    JOIN product_groups g ON g.id = p.group_id AND g.needs_hardware
   GROUP BY i.order_id, i.product_id, p.name, g.name`;

async function furnOmbor(client, req, id) {
  const r = (await client.query(
    `SELECT w.id, w.name FROM warehouses w
      WHERE w.kind = 'material' AND w.is_active AND w.shop_id IS NULL
        AND ${id ? 'w.id = $2' : "w.code = 'FURN'"}
        AND ($1::int[] IS NULL OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))`,
    id ? [whDoira(req), id] : [whDoira(req)])).rows[0];
  if (!r) { const e = new Error('Ombor topilmadi'); e.status = 400; throw e; }
  return r;
}

// ═══════════════════════════════════════════ ESKI FURNITURA CHIQIMI
//
//  ★ ZAVOD QARORI (2026-11). 25.09–12.11 oralig'ida furnitura ombordan
//  chiqqan, lekin mahsulotga biriktirish yo'q edi: ombor qoldig'i
//  kamaymagan va tannarxga tushmagan. Zavod oyma-oy taqsimotni Excel'da
//  tuzdi (birinchi varaq: «Mahsulot nomi» · «Birlik» · oy ustunlari —
//  SENTABR, OKTABR, NOYABR…). Har oy × material — bitta harakat:
//  Furnitura ombori → TANNARX (`to_kind = 'cogs'`), narx — omborning
//  o'rtacha kirim narxi, sana — oyning oxirgi kuni (sarlavhadagi
//  oraliq oxiri o'sha oyda bo'lsa — o'sha kun). Foyda-zararda alohida
//  «Furnitura (eski chiqim)» qatori.
//
//  Faqat administrator (`sales.fix`). Avval TEKSHIRIB ko'rsatiladi
//  (`?save=1` siz), xato qator bo'lsa hech narsa saqlanmaydi; bir
//  marta kiritiladi — qayta yuklash rad etiladi (bekor qilish
//  «Harakat» tabidan, qatorma-qator).
const OY_NOM = { yanvar: 1, fevral: 2, mart: 3, aprel: 4, may: 5, iyun: 6,
  iyul: 7, avgust: 8, sentabr: 9, sentyabr: 9, oktabr: 10, oktyabr: 10,
  noyabr: 11, dekabr: 12 };
const nrm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9а-яё]/gi, '');

router.post('/furn/eski', need('sales.fix'),
  express.raw({ type: '*/*', limit: '10mb' }),
  wrap(async (req, res) => {
  const { readSheet } = require('../xlsx');
  const { isXlsx, parseCsv } = require('./import').helpers;
  const buf = req.body;
  if (!buf || !buf.length) return res.status(400).json({ error: "Fayl bo'sh" });
  let t;
  try { t = isXlsx(buf) ? readSheet(buf) : parseCsv(buf.toString('utf8')); } catch (e) {
    return res.status(400).json({ error: "Faylni o'qib bo'lmadi: " + e.message });
  }
  const hi = t.findIndex((r) => r.some((c) => /mahsulot nomi|material/i.test(c))
                              && r.some((c) => OY_NOM[nrm(c)]));
  if (hi < 0) return res.status(400).json({
    error: "Sarlavha topilmadi: «Mahsulot nomi» va oy ustunlari (SENTABR, OKTABR…) kerak" });
  const H = t[hi];
  const nameCol = H.findIndex((c) => /mahsulot nomi|material/i.test(c));
  const oylar = H.map((c, i) => ({ i, m: OY_NOM[nrm(c)] })).filter((x) => x.m);
  //  Yil va oxirgi kun sarlavhadan («… (25.09.2026 – 12.11.2026)»).
  const sanalar = t.slice(0, hi).flat().join(' ')
    .match(/\d{2}\.\d{2}\.\d{4}/g) || [];
  const oxir = sanalar.length ? sanalar[sanalar.length - 1].split('.').reverse().join('-') : null;
  const yil = oxir ? Number(oxir.slice(0, 4)) : new Date().getFullYear();
  const sana = (m) => {
    const ym = `${yil}-${String(m).padStart(2, '0')}`;
    if (oxir && oxir.startsWith(ym)) return oxir;
    const d = new Date(Date.UTC(yil, m, 0));
    return d.toISOString().slice(0, 10);
  };

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const wh = (await client.query(
      `SELECT id, name FROM warehouses WHERE code = 'FURN'`)).rows[0];
    if (!wh) throw Object.assign(new Error('Furnitura ombori topilmadi'), { status: 400 });
    //  ★ QAYTA YOZISH (`?qayta=1`): avvalgi eski chiqim qatorlari bekor
    //  qilinadi (qoldiq qaytadi) va hisob shu fayldan qayta quriladi —
    //  bitta tranzaksiyada, ko'rib chiqishda ham (u baribir qaytariladi).
    const qayta = req.query.qayta === '1';
    //  Faqat Furnitura omborining eski chiqimi (tsex omborinikiga tegmaydi).
    const bor = Number((await client.query(
      `SELECT COUNT(*)::int AS n FROM material_moves
        WHERE to_kind = 'cogs' AND status = 'ok' AND from_id = $1`, [wh.id])).rows[0].n);
    if (bor && qayta)
      await client.query(`UPDATE material_moves SET status = 'cancelled'
                           WHERE to_kind = 'cogs' AND status = 'ok' AND from_id = $1`, [wh.id]);
    const mats = (await client.query(`SELECT id, name, uom FROM materials`)).rows;
    const byNrm = new Map(mats.map((m) => [nrm(m.name), m]));

    const rows = [], xatolar = [];
    for (const r of t.slice(hi + 1)) {
      const nom = String(r[nameCol] || '').trim();
      if (!nom || /^jami/i.test(nom)) continue;
      const m = byNrm.get(nrm(nom));
      const oy = oylar.map((o) => ({ m: o.m, qty: Number(String(r[o.i]).replace(',', '.')) || 0 }))
                      .filter((o) => o.qty > 0);
      if (!oy.length) continue;
      if (!m) { xatolar.push(`«${nom}» — materiallar ro'yxatida topilmadi`); continue; }
      for (const o of oy) rows.push({ material_id: m.id, material: m.name, uom: m.uom,
                                      month: o.m, moved_on: sana(o.m), qty: o.qty });
    }
    if (!rows.length && !xatolar.length) xatolar.push("Faylda miqdor yo'q");

    //  Narx — omborning o'rtacha kirim narxi (chiqishNarxi), qoldiq ham.
    const narx = new Map();
    for (const r of rows) {
      if (!narx.has(r.material_id))
        narx.set(r.material_id, await chiqishNarxi(client, wh.id, r.material_id));
      r.price_usd = narx.get(r.material_id);
      r.summa = r.price_usd == null ? null : Math.round(r.qty * r.price_usd * 100) / 100;
    }
    const narxsiz = [...new Set(rows.filter((r) => r.price_usd == null).map((r) => r.material))];
    //  ★ OMBORDA BORI AYIRILADI VA FAQAT O'SHA TANNARXGA (zavod qarori,
    //  2026-11). Ombor minusga tushmaydi: har material uchun ombordagi
    //  qoldiqdan ko'p ayirilmaydi (oylar tartibida); yetmagan qismi
    //  tannarxga ham YOZILMAYDI. Ro'yxatda qaysi materialda qancha
    //  yetmagani ko'rinadi.
    const qoldi = new Map(), yetmaydi = [];
    const kerak = new Map();
    rows.forEach((r) => kerak.set(r.material_id,
      { material: r.material, uom: r.uom, qty: (kerak.get(r.material_id)?.qty || 0) + r.qty }));
    for (const [id, k] of kerak) {
      const b = Math.max(0, Number((await client.query(
        `SELECT qty FROM v_material_stock WHERE warehouse_id = $1 AND material_id = $2`,
        [wh.id, id])).rows[0]?.qty || 0));
      qoldi.set(id, b);
      if (k.qty > b) yetmaydi.push({ ...k, bor: b });
    }
    const omborga = req.query.ombor !== '0';
    rows.forEach((r) => {
      const b = qoldi.get(r.material_id);
      r.ombordan = Math.min(r.qty, b);
      qoldi.set(r.material_id, Math.round((b - r.ombordan) * 1000) / 1000);
      //  Tannarxga faqat ombordan ayirilgani tushadi.
      const q = omborga ? r.ombordan : r.qty;
      r.summa = r.price_usd == null ? null : Math.round(q * r.price_usd * 100) / 100;
    });
    //  ★ «FAQAT TANNARXGA» (`?ombor=0`): ombor qoldig'i o'sha chiqimdan
    //  KEYIN sanalgan bo'lsa (boshlang'ich qoldiq) u allaqachon kam —
    //  ikkinchi marta ayirilmaydi. Tomon `opening`, ombor qoldig'iga
    //  tegmaydi; narx baribir omborning o'rtachasi.
    if (bor && !qayta) xatolar.push(`Eski chiqim allaqachon kiritilgan (${bor} qator) — `
                         + "«Qayta yozish» eskisini bekor qilib, shu fayl bilan yozadi");

    const oyJami = {};
    rows.forEach((r) => { oyJami[r.moved_on] = (oyJami[r.moved_on] || 0) + (r.summa || 0); });
    const javob = { ombor: wh.name, rows, xatolar, narxsiz, yetmaydi,
      oylar: Object.entries(oyJami).sort().map(([d, s]) => ({ moved_on: d, summa: Math.round(s * 100) / 100 })) };

    if (req.query.save !== '1' || xatolar.length) {
      await client.query('ROLLBACK');
      return res.status(req.query.save === '1' && xatolar.length ? 400 : 200)
        .json(req.query.save === '1' ? { ...javob, error: xatolar[0] } : javob);
    }
    const yoz = (r, qty, from, izoh) => client.query(
      `INSERT INTO material_moves (material_id, from_kind, from_id, to_kind, to_id,
                                   qty, moved_on, note, worker_id, ccy, price)
       VALUES ($1, $8, $2, 'cogs', NULL, $3, $4, $5, $6,
               CASE WHEN $7::numeric IS NULL THEN NULL ELSE 'USD' END, $7)`,
      [r.material_id, wh.id, qty, r.moved_on,
       'Eski furnitura chiqimi (biriktirishdan oldin)' + izoh,
       req.user.id, r.price_usd, from]);
    for (const r of rows) {
      const omb = omborga ? r.ombordan : 0;
      if (omb > 0) await yoz(r, omb, 'warehouse', '');
      //  Ombordan ayirilmagan qism tannarxga YOZILMAYDI (zavod qarori,
      //  2026-11) — faqat «faqat tannarxga» rejimida (`?ombor=0`).
      if (!omborga && r.qty > 0.0005) await yoz(r, r.qty, 'opening', ' — faqat tannarx');
    }
    await audit(req, { module: 'materials', action: 'furn-eski', entity: 'material_moves',
                       payload: { qatorlar: rows.length, oylar: javob.oylar,
                                  bekor_qilindi: qayta ? bor : 0 } }, client);
    await client.query('COMMIT');
    res.json({ ...javob, ok: true });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════════ TSEX OMBORIDAN TANNARXGA
//
//  ★ ZAVOD QARORI (2026-11). Tsex omborlarida konverga biriktirilmagan
//  xom ashyo qolgan: u ishlatilgan, lekin sarfi yozilmagan — qoldiq
//  ortiqcha, tannarx kam. Administrator material va sonini tanlab
//  chiqaradi; har qator OYLARGA TENG bo'linadi (standarti oktabr va
//  noyabr, 50/50, oyning oxirgi kuni bilan) va `to_kind = 'cogs'` bo'lib
//  foyda-zararda alohida «Xom ashyo (tsex ombori)» qatoriga tushadi.
//  Narx — o'sha omborning o'rtacha kirim narxi; qoldiqdan ko'p
//  chiqarilmaydi. Bekor qilish xom ashyo «Harakat» tabidan (`QOLDA`).
//
//  ★ ZAVOD OMBORIDAN HAM, HAR OYGA O'Z SONI (zavod qarori, 2026-11).
//  Xom ashyo omboridan ikki material oyma-oy aniq son bilan chiqariladi:
//  qatorda `by_month` ({'2026-10': q, ...}) — bo'lmasa eskicha teng.
//  Foyda-zararda zavod ombori «Xom ashyo (zavod ombori)» qatori
//  (`v_cogs_lines`, manba `xom_eski`).
router.post('/tsex-cogs', need('sales.fix'), wrap(async (req, res) => {
  const r3 = (x) => Math.round(Number(x) * 1000) / 1000;
  const OY = /^\d{4}-\d{2}$/;
  //  `by_month` — har oyga o'z soni ({'2026-10': 120, '2026-11': 80});
  //  bo'lmasa `qty` oylarga teng bo'linadi.
  const items = (Array.isArray(req.body.items) ? req.body.items : [])
    .map((i) => {
      const bm = i.by_month && typeof i.by_month === 'object'
        ? Object.entries(i.by_month).map(([m, q]) => [m, r3(q)]).filter(([, q]) => q > 0)
        : null;
      if (bm && bm.some(([m]) => !OY.test(m))) bm.bad = true;
      return { warehouse_id: Number(i.warehouse_id), material_id: Number(i.material_id),
               by_month: bm && bm.length ? bm : null, bad: bm?.bad,
               qty: bm && bm.length ? r3(bm.reduce((a, [, q]) => a + q, 0)) : r3(i.qty) };
    })
    .filter((i) => i.warehouse_id && i.material_id && i.qty > 0);
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });
  if (items.some((i) => i.bad)) return res.status(400).json({ error: "Oy noto'g'ri" });
  const oylar = (Array.isArray(req.body.months) && req.body.months.length
    ? req.body.months : ['2026-10', '2026-11'])
    .filter((m) => OY.test(m));
  if (!oylar.length) return res.status(400).json({ error: "Oy noto'g'ri" });
  const oxirgi = (m) => {
    const [y, mm] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
  };
  const izoh = 'Tsex omboridan tannarxga' + (trim(req.body.note) ? ' — ' + trim(req.body.note) : '');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const jami = {};
    for (const it of items) {
      const w = (await client.query(
        `SELECT id, name FROM warehouses WHERE id = $1 AND kind = 'material'`,
        [it.warehouse_id])).rows[0];
      if (!w) throw Object.assign(new Error('Faqat xom ashyo omboridan'), { status: 400 });
      const bor = Number((await client.query(
        `SELECT qty FROM v_material_stock WHERE warehouse_id = $1 AND material_id = $2`,
        [w.id, it.material_id])).rows[0]?.qty || 0);
      if (it.qty > bor + 0.0005) {
        const nom = (await client.query(`SELECT name FROM materials WHERE id = $1`,
          [it.material_id])).rows[0]?.name;
        throw Object.assign(new Error(`«${nom}» — ${w.name} da ${son(bor)} bor, `
          + `${son(it.qty)} chiqarilmoqda`), { status: 400 });
      }
      const narx = await chiqishNarxi(client, w.id, it.material_id);
      //  Har oyga o'z soni — yoki teng bo'linadi (yaxlitlash qoldig'i
      //  oxirgi oyga).
      let reja = it.by_month;
      if (!reja) {
        const bolak = Math.floor(it.qty / oylar.length * 1000) / 1000;
        let qoldi = it.qty;
        reja = oylar.map((m, i) => {
          const q = i === oylar.length - 1 ? r3(qoldi) : bolak;
          qoldi -= q;
          return [m, q];
        });
      }
      for (const [oy, q] of reja) {
        if (q <= 0) continue;
        await client.query(
          `INSERT INTO material_moves (material_id, from_kind, from_id, to_kind, to_id,
                                       qty, moved_on, note, worker_id, ccy, price)
           VALUES ($1, 'warehouse', $2, 'cogs', NULL, $3, $4, $5, $6,
                   CASE WHEN $7::numeric IS NULL THEN NULL ELSE 'USD' END, $7)`,
          [it.material_id, w.id, q, oxirgi(oy), izoh, req.user.id, narx]);
        jami[oy] = (jami[oy] || 0) + (narx == null ? 0 : q * narx);
      }
    }
    const oy = Object.entries(jami).map(([m, s]) => ({ month: m, summa: Math.round(s * 100) / 100 }));
    await audit(req, { module: 'materials', action: 'tsex-cogs', entity: 'material_moves',
                       payload: { qatorlar: items.length, oylar: oy } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, oylar: oy });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════ TANNARXDAN SPISANIYEGA O'TKAZISH
//
//  ★ ZAVOD QARORI (2026-12). Ombordagi ortiqcha xom ashyo tannarxga
//  chiqarilgan edi (`to_kind = 'cogs'`, yuqorida), lekin o'sha oylarda
//  sarfi yozilmagan konverlarga NORMATIV tannarx allaqachon olingan
//  (`v_cogs_lines`, manba `normativ`) — bitta material foyda-zararda
//  ikki marta ayirildi. Chora: o'sha qatorlar SPISANIYE bo'ladi.
//
//  Qator O'Z JOYIDA almashadi: soni, sanasi, ombori, narxi o'zgarmaydi
//  — ombor qoldig'i faqat beruvchi tomonga qaraydi (`v_material_flow`),
//  ya'ni bugungi va o'tgan kunlardagi qoldiq aynan o'sha. Foyda-zarardan
//  esa chiqadi (`v_cogs_lines` faqat `cogs` ni o'qiydi).
//  Boshlang'ich qoldiqdan («faqat tannarx») yozilgani omborga tegmagan
//  — u spisaniye emas, shunchaki bekor qilinadi.
//
//  Manba foyda-zarardagi qator bilan bir xil: `xom_eski` (zavod
//  ombori), `tsex_eski` (tsex ombori), `furn_eski` (Furnitura ombori).
const ESKI_SQL = {
  furn_eski: `w.code = 'FURN'`,
  tsex_eski: `w.code IS DISTINCT FROM 'FURN' AND COALESCE(w.owner_shop_id, w.shop_id) IS NOT NULL`,
  xom_eski:  `w.code IS DISTINCT FROM 'FURN' AND COALESCE(w.owner_shop_id, w.shop_id) IS NULL`,
};
router.post('/cogs-to-writeoff', need('sales.fix'), wrap(async (req, res) => {
  const manba = String(req.body.manba || '');
  const OY = /^\d{4}-\d{2}$/;
  const from = String(req.body.from || ''), to = String(req.body.to || '');
  if (!ESKI_SQL[manba]) return res.status(400).json({ error: "Manba noto'g'ri" });
  if (!OY.test(from) || !OY.test(to) || from > to)
    return res.status(400).json({ error: "Oraliq noto'g'ri" });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const shart = `m.to_kind = 'cogs' AND m.status = 'ok'
        AND m.moved_on >= $1::date AND m.moved_on < ($2::date + interval '1 month')
        AND ${ESKI_SQL[manba]}`;
    const { rows } = await client.query(
      `SELECT m.id, m.from_kind,
              m.qty * COALESCE(m.price_usd, m.price) AS summa
         FROM material_moves m LEFT JOIN warehouses w ON w.id = m.from_id
        WHERE ${shart} FOR UPDATE OF m`, [from + '-01', to + '-01']);
    if (!rows.length) throw Object.assign(new Error("O'tkaziladigan qator yo'q"), { status: 400 });
    const ombordan = rows.filter((r) => r.from_kind === 'warehouse').map((r) => r.id);
    const bosh = rows.filter((r) => r.from_kind !== 'warehouse').map((r) => r.id);
    if (ombordan.length)
      await client.query(`UPDATE material_moves SET to_kind = 'writeoff',
                            note = COALESCE(note, '') || ' — tannarxdan spisaniyega'
                           WHERE id = ANY($1)`, [ombordan]);
    if (bosh.length)
      await client.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = ANY($1)`, [bosh]);
    const jami = Math.round(rows.reduce((a, r) => a + Number(r.summa || 0), 0) * 100) / 100;
    await audit(req, { module: 'materials', action: 'cogs-to-writeoff', entity: 'material_moves',
                       payload: { manba, from, to, spisaniye: ombordan.length,
                                  bekor: bosh.length, ids: rows.map((r) => r.id) } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, qatorlar: rows.length, spisaniye: ombordan.length,
               bekor: bosh.length, jami });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

router.get('/furn/orders', need(...VIEW), wrap(async (req, res) => {
  //  ★ CHIQIB KETGANLARI HAM (zavod qarori, 2026-11; `?tab=shipped`).
  //  Navbat chiqarilgach bo'shaydi va «nima berdik» degan savolga
  //  javob qolmasdi. Furniturasi yozilib, chiqib ketgan buyurtmalar —
  //  chiqqan kuni bo'yicha, berilgan material va soni bilan.
  if (req.query.tab === 'shipped') {
    const { rows } = await db.query(
      `WITH k AS (${FURN_KERAK})
       SELECT o.id, o.order_no, o.shipped_on, c.name AS customer,
              (SELECT json_agg(json_build_object('product', k.product,
                 'product_type', k.product_type, 'qty', k.qty,
                 'berildi', k.berildi, 'konverlar', k.konverlar) ORDER BY k.product)
                 FROM k WHERE k.order_id = o.id) AS items,
              (SELECT json_agg(json_build_object('material', x.material,
                 'uom', x.uom, 'qty', x.qty) ORDER BY x.material)
                 FROM (SELECT m.name AS material, m.uom, SUM(mv.qty) AS qty
                         FROM material_moves mv
                         JOIN materials m ON m.id = mv.material_id
                        WHERE mv.to_kind = 'order' AND mv.to_id = o.id
                          AND mv.status = 'ok'
                        GROUP BY m.name, m.uom) x) AS materials
         FROM orders o
         LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.status = 'shipped'
          AND EXISTS (SELECT 1 FROM material_moves mv
                       WHERE mv.to_kind = 'order' AND mv.to_id = o.id
                         AND mv.status = 'ok')
          AND ($1::date IS NULL OR o.shipped_on >= $1)
          AND ($2::date IS NULL OR o.shipped_on <= $2)
          --  Konver (yoki zakaz) raqami bo'yicha qidiruv
          AND ($3::text IS NULL OR o.order_no ILIKE '%' || $3 || '%'
               OR EXISTS (SELECT 1 FROM production_units u
                           WHERE u.order_no = o.order_no
                             AND u.conveyor_no ILIKE '%' || $3 || '%'))
        ORDER BY o.shipped_on DESC NULLS LAST, o.id DESC
        LIMIT 500`, [req.query.from || null, req.query.to || null,
                     String(req.query.q || '').trim() || null]);
    return res.json({ rows });
  }
  const { rows } = await db.query(
    `WITH k AS (${FURN_KERAK})
     SELECT o.id, o.order_no, o.due_on, o.plan_on, c.name AS customer,
            COUNT(*)::int AS mahsulot,
            COUNT(*) FILTER (WHERE k.berildi)::int AS berildi,
            json_agg(json_build_object('product', k.product,
              'product_type', k.product_type, 'qty', k.qty,
              'berildi', k.berildi) ORDER BY k.product) AS items
       FROM orders o
       JOIN k ON k.order_id = o.id
       LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.status = 'to_ship'
      GROUP BY o.id, c.name
      ORDER BY (COUNT(*) FILTER (WHERE NOT k.berildi) = 0), o.due_on NULLS LAST, o.id`);
  res.json({ rows });
}));

router.get('/furn/order/:id', need(...VIEW), wrap(async (req, res) => {
  const o = (await db.query(
    `SELECT o.id, o.order_no, o.status, o.due_on, o.shipped_on, c.name AS customer
       FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.id = $1`, [req.params.id])).rows[0];
  if (!o) return res.status(404).json({ error: 'Buyurtma topilmadi' });
  const [items, moves] = await Promise.all([
    db.query(`SELECT * FROM (${FURN_KERAK}) k WHERE k.order_id = $1
               ORDER BY k.product`, [o.id]),
    //  ★ NARX VA SUMMA (zavod qarori, 2026-12) — tannarxdagi bilan bir
    //  xil: qatorning o'z narxi, bo'lmasa manba omborning o'rtacha kirim
    //  narxi. Faqat narx huquqi borida (`SARF_NARX`).
    db.query(
      `WITH ortacha AS (
         SELECT place_id, material_id,
                SUM(qty * price_usd) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL)
                / NULLIF(SUM(qty) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL), 0)
                  AS price
           FROM v_material_flow WHERE kind = 'warehouse'
          GROUP BY place_id, material_id)
       SELECT mv.id, mv.product_id, mv.qty, mv.moved_on, mv.status,
              m.name AS material, m.code, m.uom, w.name AS warehouse,
              wk.name AS worker,
              COALESCE(mv.price_usd, a.price)::numeric(16,4) AS price
         FROM material_moves mv
         JOIN materials m ON m.id = mv.material_id
         LEFT JOIN warehouses w ON w.id = mv.from_id AND mv.from_kind = 'warehouse'
         LEFT JOIN workers wk   ON wk.id = mv.worker_id
         LEFT JOIN ortacha a    ON a.place_id = mv.from_id
                               AND a.material_id = mv.material_id
                               AND mv.from_kind = 'warehouse'
        WHERE mv.to_kind = 'order' AND mv.to_id = $1
        ORDER BY mv.id`, [o.id]),
  ]);
  if (!SARF_NARX.some((p) => req.user.permissions.includes(p))) {
    moves.rows.forEach((r) => { delete r.price; });
  }
  res.json({ order: o, items: items.rows, moves: moves.rows,
             warehouse: await furnOmbor(db, req, null).catch(() => null) });
}));

router.post('/furn/order/:id', need(...MANAGE), wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const o = (await client.query(
      `SELECT id, order_no, status FROM orders WHERE id = $1 FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!o) throw new Error('Buyurtma topilmadi');
    //  Chiqib ketgan buyurtmaga yozilmaydi: tannarx o'sha oyda yopilgan.
    if (o.status !== 'to_ship')
      throw new Error('Furnitura faqat «Mijozga chiqarilsin» dagi buyurtmaga yoziladi');
    const k = (await client.query(
      `SELECT * FROM (${FURN_KERAK}) k WHERE k.order_id = $1 AND k.product_id = $2`,
      [o.id, req.body.product_id])).rows[0];
    if (!k) throw new Error('Bu mahsulotga furnitura yozilmaydi');
    const wh = await furnOmbor(client, req, Number(req.body.warehouse_id) || null);
    let n = 0;
    for (const it of items) {
      const qty = Number(it.qty);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const m = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1 AND active`,
        [it.material_id])).rows[0];
      if (!m) throw new Error('Material topilmadi');
      await yetarlimi(client, wh.id, m.id, qty, m.name);
      //  Narx chiqish paytida QOTADI (izoh: `chiqishNarxi`): buyurtma
      //  bir hafta kutsa ham tannarx o'sha kungi o'rtacha bilan.
      const narx = await chiqishNarxi(client, wh.id, m.id);
      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, product_id, note, worker_id,
                                     ccy, price)
         VALUES ($1,$2,'warehouse',$3,'order',$4,$5,$6,$7,
                 CASE WHEN $8::numeric IS NULL THEN NULL ELSE 'USD' END, $8)`,
        [m.id, qty, wh.id, o.id, k.product_id, trim(it.note), req.user.id, narx]);
      n++;
    }
    if (!n) throw new Error('Birorta ham qator kiritilmadi');
    await audit(req, { module: 'materials', action: 'furnitura', entity: 'order',
                       entity_id: o.id,
                       payload: { product_id: k.product_id, warehouse_id: wh.id,
                                  count: n } }, client);
    await client.query('COMMIT');
    res.json({ saved: n });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Adashib yozilgani bekor qilinadi — faqat buyurtma hali chiqmagan
//  bo'lsa: chiqib ketgan yuk xatining furniturasi mijozda.
router.post('/furn/moves/:id/cancel', need(...MANAGE), wrap(async (req, res) => {
  const mv = (await db.query(
    `SELECT mv.id, o.status FROM material_moves mv
       JOIN orders o ON o.id = mv.to_id
      WHERE mv.id = $1 AND mv.to_kind = 'order' AND mv.status = 'ok'`,
    [req.params.id])).rows[0];
  if (!mv) return res.status(404).json({ error: 'Qator topilmadi' });
  if (mv.status === 'shipped')
    return res.status(400).json({ error: 'Buyurtma chiqib ketgan — furnitura mijozda' });
  await db.query(`UPDATE material_moves SET status = 'cancelled' WHERE id = $1`, [mv.id]);
  await audit(req, { module: 'materials', action: 'furnitura-cancel',
                     entity: 'material_moves', entity_id: mv.id });
  res.json({ ok: true });
}));

// ════════════════════════════════════════════════════ KIRIM HUJJATI
//
//  ★ MOL TA'MINOTCHIDAN KELDI (izoh: sql/materials.sql). Boshlang'ich
//  qoldiq bir martalik ish; kundalik hayotda material omborga HUJJAT
//  bilan kiradi va u ikkita ishni BIRGA qiladi: omborni to'ldiradi va
//  ta'minotchining oldidagi qarzni oshiradi.
//
//  Qatorlar alohida jadvalda emas, `material_moves` ning O'ZIDA:
//  «omborda qancha bor» degan savol bitta manbadan hisoblanishi kerak.

//  Hujjat raqami: M26-0001 — «mol». Konver `K`, zakaz `Z`, pul `P`,
//  vitrinadan qaytarish `V`, omborlar aro `H`. Qulf bilan: ikki xodim
//  bir vaqtda yozsa ham raqam takrorlanmaydi.
async function nextReceiptNo(client) {
  const prefix = `M${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM mat_receipts WHERE doc_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

//  Ombor doirasi — `/ref` dagi bilan AYNAN bir xil shart: ro'yxatda
//  ko'rinmaydigan omborning hujjati ham ko'rinmasligi kerak, aks
//  holda tsex boshlig'i o'z ekranida begona kirimni o'qirdi.
//  ★ OMBOR DOIRASI — BITTA JOYDA (izoh: sql/materials.sql). Uchta
//  javob bor va ikkitasi tsex doirasidan CHIQMAYDI:
//
//    'all'      — barcha ombor: doira o'qilmaydi;
//    'factory'  — faqat ZAVOD omborlari: `[0]`;
//    NULL       — tsexi bo'yicha, ya'ni eskicha.
//
//  Zavod ombori `COALESCE(owner_shop_id, shop_id, 0)` da NOLGA
//  aylanadi, shuning uchun uchala javob ham BITTA massiv bo'lib
//  chiqadi va so'rovlarga ikkinchi shart qo'shilmaydi — qo'shilsa u
//  o'n bir joyda takrorlanib, biri ertaga unutilardi.
const whDoira = (req) => {
  if (req.user.mat_scope === 'all')     return null;
  if (req.user.mat_scope === 'factory') return [0];
  const d = req.user.scope_shop_ids || [];
  return d.length ? d : null;
};

const SANA = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);

//  Xabar MATN bo'lib ketadi, ya'ni raqamni o'qiydigan qilib yozish
//  serverning ishi: sahifadagi `pul()` bilan bir xil ko'rinish —
//  mingliklar ajratilgan, ikki kasr.
//  Minglik ajratgichi ODDIY bo'shliq: `toLocaleString` uzilmaydigan
//  bo'shliq (U+00A0) qo'yadi va u ba'zi Telegram klientlarida boshqa
//  belgi bo'lib chiqadi.
//
//  ★ FORMAT `erp/notify.js` DA, bitta joyda: savdo xabariga ham
//  summa qo'shilgach ikkinchi nusxa ajralib ketardi — bitta
//  xabarda «2 100,00», ikkinchisida «2100» turardi.
//  Sana formati ham o'sha yerda va o'sha sababdan (izoh: erp/notify.js).
const { pul, son, kun } = require('../notify');

//  ★ QARZ IKKI TOMONLI (izoh: sql/materials.sql). Musbat bo'lsa BIZ
//  qarzdormiz, manfiy bo'lsa ta'minotchi — ishorali raqamni o'qigan
//  odam tomonni teskari tushunib qolardi.
const qarzQatori = (nom, bal) => {
  const v = Number(bal || 0);
  if (!v) return `${nom}: qarz yo'q`;
  return v > 0 ? `${nom}ga qarzimiz: ${pul(v)} $`
               : `${nom} bizga qarzdor: ${pul(-v)} $`;
};

//  Ro'yxat. Filtrlar SERVERDA: oraliq katta bo'lsa qatorlar
//  chegarasiga yetib, klientda yarmi yo'qolardi (ombor tarixi bilan
//  bir xil sabab).
router.get('/receipts', need(...VIEW), wrap(async (req, res) => {
  const from = SANA(req.query.from), to = SANA(req.query.to);
  const { rows } = await db.query(
    `SELECT r.id, r.doc_no, r.doc_on, r.supplier_id, r.supplier, r.supplier_doc,
            r.warehouse_id, r.warehouse, r.warehouse_code, r.ccy, r.rate,
            r.note, r.status, r.lines, r.amount, r.items,
            r.created_by_name, r.cancelled_by_name, r.cancel_note
       FROM v_mat_receipts r
       JOIN warehouses w ON w.id = r.warehouse_id
      WHERE ($1::int[] IS NULL
             OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))
        AND ($2::int  IS NULL OR r.supplier_id  = $2)
        AND ($3::int  IS NULL OR r.warehouse_id = $3)
        AND ($4::date IS NULL OR r.doc_on >= $4)
        AND ($5::date IS NULL OR r.doc_on <= $5)
        AND ($6::text IS NULL OR r.doc_no ILIKE '%' || $6 || '%'
             OR r.supplier ILIKE '%' || $6 || '%'
             OR r.supplier_doc ILIKE '%' || $6 || '%')
      ORDER BY r.doc_on DESC, r.id DESC
      LIMIT 300`,
    [whDoira(req), Number(req.query.supplier_id) || null,
     Number(req.query.warehouse_id) || null, from, to,
     String(req.query.q || '').trim() || null]);
  res.json({ rows });
}));

router.get('/receipts/:id', need(...VIEW), wrap(async (req, res) => {
  const r = (await db.query(
    `SELECT r.* FROM v_mat_receipts r
       JOIN warehouses w ON w.id = r.warehouse_id
      WHERE r.id = $1
        AND ($2::int[] IS NULL
             OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))`,
    [req.params.id, whDoira(req)])).rows[0];
  if (!r) return res.status(404).json({ error: 'Kirim hujjati topilmadi' });
  res.json(r);
}));

//  ★ NARX MAJBURIY — va aynan shu yeri boshlang'ich qoldiqdan FARQ
//  qiladi (izoh: sql/materials.sql). Qoldiqda narx ixtiyoriy: javonda
//  turgan materialning bahosi hali ma'lum bo'lmasligi mumkin. Kirimda
//  esa narx — QARZNING O'ZI: narxsiz qator omborni to'ldirib,
//  ta'minotchining qarzini oshirmasdi va farqi faqat oy oxirida,
//  solishtirma dalolatnomada bilinardi.
router.post('/receipts', need(...MANAGE), wrap(async (req, res) => {
  eskiSana(req, req.body.doc_on);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });

  const ccy  = req.body.ccy === 'UZS' ? 'UZS' : 'USD';
  const rate = Number(req.body.rate) || null;
  if (ccy === 'UZS' && !rate)
    return res.status(400).json({ error: "So'mdagi hujjat uchun kurs kerak" });

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const sup = (await client.query(
      `SELECT id, name FROM suppliers WHERE id = $1 AND active`,
      [req.body.supplier_id])).rows[0];
    if (!sup) throw new Error("Ta'minotchi tanlanmagan");

    //  ★ KIRIM FAQAT ZAVOD OMBORIGA (zavod qarori, 2026-09): Xom
    //  ashyo, MDF va Furnitura — ular `shop_id` siz turadi. Mol
    //  ta'minotchidan zavodga keladi; TSEX omboriga esa u boshqa
    //  yo'ldan boradi — zavod omboridan TALABNOMA bilan. Ikkala yo'l
    //  ochiq qolsa bitta material ikki marta kirim bo'lib, zavod
    //  qoldig'idan o'tmagan holda tsexda paydo bo'lardi va
    //  «ombordan nima chiqdi» degan savol javobsiz qolardi.
    //
    //  Tekshiruv SERVERDA: ro'yxatni chetlab id yuborilsa ham qabul
    //  qilinmaydi — ochilmani qisqartirish himoya emas.
    const wh = (await client.query(
      `SELECT w.id, w.name, w.shop_id FROM warehouses w
        WHERE w.id = $1 AND w.kind = 'material' AND w.is_active
          AND NOT w.is_toll
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))`,
      [req.body.warehouse_id, whDoira(req)])).rows[0];
    if (!wh) throw new Error('Ombor tanlanmagan');
    if (wh.shop_id) throw new Error(
      `«${wh.name}» — tsex ombori. Kirim zavod omboriga yoziladi, `
      + 'tsexga esa undan talabnoma bilan beriladi');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('mat_receipt_no'))`);
    const doc_no = await nextReceiptNo(client);

    const r = (await client.query(
      `INSERT INTO mat_receipts (doc_no, supplier_id, warehouse_id, doc_on,
                                 supplier_doc, ccy, rate, note, created_by)
       VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),$5,$6,$7,$8,$9)
       RETURNING id`,
      [doc_no, sup.id, wh.id, SANA(req.body.doc_on), trim(req.body.supplier_doc),
       ccy, ccy === 'UZS' ? rate : null, trim(req.body.note),
       req.user.id])).rows[0];

    let n = 0;
    for (const it of items) {
      const qty   = Number(it.qty);
      const price = Number(it.price);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const mt = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1`, [it.material_id])).rows[0];
      if (!mt) throw new Error('Material topilmadi');
      if (!Number.isFinite(price) || price <= 0)
        throw new Error(`«${mt.name}» — narx yozilmagan`);

      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, moved_on, note,
                                     doc_kind, doc_id, worker_id,
                                     price, ccy, rate)
         VALUES ($1,$2,'supplier',$3,'warehouse',$4,
                 COALESCE($5::date, CURRENT_DATE), $6, 'receipt', $7, $8,
                 $9, $10, $11)`,
        [mt.id, qty, sup.id, wh.id, SANA(req.body.doc_on), trim(it.note),
         r.id, req.user.id, price, ccy, ccy === 'UZS' ? rate : null]);
      n++;
    }
    if (!n) throw new Error('Birorta ham qator kiritilmadi');

    //  ★ KIRIM HUJJATI TELEGRAMGA — QATORLARI BILAN (zavod qarori,
    //  2026-09). Kirim ikki ishni birga qiladi: omborni to'ldiradi va
    //  ta'minotchining qarzini oshiradi. «M26-0001 yozildi» degan
    //  xabar ikkinchisini AYTMASDI va nazorat qiladigan odam qarzni
    //  bilish uchun sahifani ochib ko'rishi kerak bo'lardi — shuning
    //  uchun xabarda nima kelgani, qanchaga va qarz endi qancha
    //  bo'lgani turadi.
    //
    //  Qarz SHU tranzaksiyaning `client` idan o'qiladi (3-qoida):
    //  hovuzdan yangi ulanish hali yozilmagan kirimni ko'rmasdi va
    //  xabarda ESKI qarz turardi.
    const hujjat = (await client.query(
      `SELECT doc_on, amount, items FROM v_mat_receipts WHERE id = $1`,
      [r.id])).rows[0];
    const qarz = (await client.query(
      `SELECT balance FROM v_supplier_debt WHERE id = $1`, [sup.id])).rows[0];
    await notify.queueSupply({
      module: 'materials', kind: 'mat_receipt',
      title: `Kirim ${doc_no} · ${sup.name}`,
      body: [
        `${kun(hujjat.doc_on)} · ${wh.name}`,
        '',
        ...(hujjat.items || []).map((x) =>
          `${x.material} · ${son(x.qty)} ${x.uom || ''} × ${pul(x.price)}`
          + ` ${ccy === 'UZS' ? "so'm" : '$'} = ${pul(x.amount)} $`),
        '',
        `Jami: ${pul(hujjat.amount)} $`,
        qarz ? qarzQatori(sup.name, qarz.balance) : '',
      ].filter((x) => x !== null).join('\n'),
    }, client);

    await audit(req, { module: 'materials', action: 'receipt',
                       entity: 'mat_receipts', entity_id: r.id,
                       payload: { doc_no, supplier: sup.name,
                                  warehouse: wh.name, lines: n } }, client);
    await client.query('COMMIT');
    res.json({ id: r.id, doc_no, lines: n });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  ★ TA'MINOTCHINI TUZATISH — FAQAT ADMINISTRATOR (zavod qarori,
//  2026-12). Kirim adashib boshqa ta'minotchiga yozilsa, uni bekor
//  qilib qayta yozish shart emas: hujjat raqami, qatorlari va
//  sarflari o'zgarmaydi, faqat qarz bir ta'minotchidan ikkinchisiga
//  o'tadi. Pulga tegadigan o'zgarish bo'lgani uchun faqat admin va
//  har biri auditga eski/yangi nomi bilan yoziladi.
//
//  Ta'minotchi IKKI joyda turadi: hujjatda (`mat_receipts`, qarz
//  shundan hisoblanadi) va har qatorning `from_id` sida (material
//  tarixi). Ikkalasi BIRGA o'zgaradi — biri qolsa tarixda bir nom,
//  qarzda boshqa nom turardi.
router.post('/receipts/:id/supplier', need(...MANAGE), wrap(async (req, res) => {
  if (!isAdmin(req))
    return res.status(403).json({ error: "Ta'minotchini faqat administrator o'zgartiradi" });
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query(
      `SELECT r.id, r.doc_no, r.supplier_id, sp.name AS supplier
         FROM mat_receipts r JOIN suppliers sp ON sp.id = r.supplier_id
        WHERE r.id = $1 FOR UPDATE OF r`, [req.params.id])).rows[0];
    if (!r) throw new Error('Kirim hujjati topilmadi');
    const sup = (await client.query(
      `SELECT id, name FROM suppliers WHERE id = $1 AND active`,
      [Number(req.body.supplier_id) || null])).rows[0];
    if (!sup) throw new Error("Ta'minotchi tanlanmagan");
    if (sup.id === r.supplier_id) throw new Error("Ta'minotchi o'zi shu");

    await client.query(
      `UPDATE mat_receipts SET supplier_id = $2 WHERE id = $1`, [r.id, sup.id]);
    await client.query(
      `UPDATE material_moves SET from_id = $2
        WHERE doc_kind = 'receipt' AND doc_id = $1 AND from_kind = 'supplier'`,
      [r.id, sup.id]);

    await audit(req, { module: 'materials', action: 'receipt-supplier',
                       entity: 'mat_receipts', entity_id: r.id,
                       payload: { doc_no: r.doc_no, from: r.supplier,
                                  to: sup.name } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, supplier: sup.name });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Adashib yozilgani O'CHIRILMAYDI, bekor qilinadi: qoldiqdan ham,
//  ta'minotchining qarzidan ham chiqadi, tarixda esa qoladi. Hujjat
//  va uning qatorlari BIRGA bekor qilinadi — ikkinchisi qolib ketsa
//  hujjat qarzdan chiqar, material esa omborda turaverardi.
router.post('/receipts/:id/cancel', need(...MANAGE), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query(
      `SELECT r.id, r.doc_no, r.doc_on FROM mat_receipts r
         JOIN warehouses w ON w.id = r.warehouse_id
        WHERE r.id = $1 AND r.status = 'ok'
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
        FOR UPDATE OF r`,
      [req.params.id, whDoira(req)])).rows[0];
    if (!r) throw new Error('Kirim hujjati topilmadi');
    eskiSana(req, r.doc_on, "O'tgan kungi kirimni bekor qilishni");

    //  Kirimni bekor qilish uning qatorlarini qoldiqdan olib
    //  tashlaydi, ya'ni har qator CHIQIM bo'lib ishlaydi va o'sha
    //  qoidaga bo'ysunadi: kelgan moldan allaqachon sarflangan
    //  bo'lsa hujjat bekor qilinmaydi — avval sarf bekor qilinadi.
    const qatorlar = (await client.query(
      `SELECT m.material_id, m.qty, m.to_id, mt.name
         FROM material_moves m
         JOIN materials mt ON mt.id = m.material_id
        WHERE m.doc_kind = 'receipt' AND m.doc_id = $1 AND m.status = 'ok'
          AND m.to_kind = 'warehouse'
        FOR UPDATE OF m`, [r.id])).rows;
    for (const q of qatorlar)
      await yetarlimi(client, q.to_id, q.material_id, q.qty, q.name, SARF_BOR);

    await client.query(
      `UPDATE material_moves SET status = 'cancelled'
        WHERE doc_kind = 'receipt' AND doc_id = $1`, [r.id]);
    await client.query(
      `UPDATE mat_receipts
          SET status = 'cancelled', cancelled_by = $2,
              cancelled_at = NOW(), cancel_note = $3
        WHERE id = $1`, [r.id, req.user.id, trim(req.body.note)]);

    await audit(req, { module: 'materials', action: 'receipt-cancel',
                       entity: 'mat_receipts', entity_id: r.id,
                       payload: { doc_no: r.doc_no,
                                  note: trim(req.body.note) } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═════════════════════════ TA'MINOTCHIGA QAYTARIB BERISH
//
//  ★ MOL QAYTIB KETADI, QARZ ESA QOLIB KETARDI (zavod qarori,
//  2026-10; izoh: sql/materials.sql). Brak chiqadi, o'lcham to'g'ri
//  kelmaydi, ortiqcha keltiriladi — mol ta'minotchiga qaytariladi.
//  Tizimda yo'li yo'q edi va ikki yomon chora qolardi: yo kirim
//  hujjatini BEKOR qilish (holbuki qolgan qatorlari javonda turibdi),
//  yo sanoq bilan hisobdan chiqarish — o'shanda ta'minotchining qarzi
//  KAMAYMASDI va biz qaytarib bergan mol uchun ham qarzdor bo'lib
//  turardik.
//
//  Kirimning TESKARISI va ataylab AYNAN shu shaklda: ro'yxat, bekor
//  qilish, doira va qoldiq hisobi bitta idiomdan o'tadi.
async function nextReturnNo(client) {
  //  `QT` — ikki harf: «Q» yolg'iz o'zi band (tizim qo'ygan konver
  //  raqami `Q26-...`) va bitta harf ikki xil hujjatni atasa ekrandagi
  //  raqam qaysi biri ekani noaniq qolardi (matras `MT`, sanoq `SN`
  //  bilan bir xil sabab).
  const prefix = `QT${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM mat_returns WHERE doc_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

router.get('/returns', need(...VIEW), wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM v_mat_returns
      WHERE ($1::int[] IS NULL OR COALESCE(shop_id, 0) = ANY($1))
        AND ($2::int IS NULL OR supplier_id = $2)
        AND ($3::date IS NULL OR doc_on >= $3)
        AND ($4::date IS NULL OR doc_on <= $4)
      ORDER BY doc_on DESC, id DESC
      LIMIT 500`,
    [whDoira(req), Number(req.query.supplier_id) || null,
     SANA(req.query.from), SANA(req.query.to)]);
  res.json({ rows });
}));

router.get('/returns/:id', need(...VIEW), wrap(async (req, res) => {
  const r = (await db.query(
    `SELECT r.* FROM v_mat_returns r
       JOIN warehouses w ON w.id = r.warehouse_id
      WHERE r.id = $1
        AND ($2::int[] IS NULL
             OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))`,
    [req.params.id, whDoira(req)])).rows[0];
  if (!r) return res.status(404).json({ error: 'Qaytarish hujjati topilmadi' });
  res.json(r);
}));

router.post('/returns', need(...MANAGE), wrap(async (req, res) => {
  eskiSana(req, req.body.doc_on);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });

  //  ★ SABAB MAJBURIY (kirimdan FARQI shu): «nega qaytarildi» degan
  //  savol ta'minotchi bilan solishtirishda birinchi beriladi va
  //  javobi hujjatning o'zida turishi kerak.
  const sabab = trim(req.body.note);
  if (!sabab) return res.status(400).json({ error: 'Sabab yozilmagan' });

  const ccy  = req.body.ccy === 'UZS' ? 'UZS' : 'USD';
  const rate = Number(req.body.rate) || null;
  if (ccy === 'UZS' && !rate)
    return res.status(400).json({ error: "So'mdagi hujjat uchun kurs kerak" });

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const sup = (await client.query(
      `SELECT id, name FROM suppliers WHERE id = $1 AND active`,
      [req.body.supplier_id])).rows[0];
    if (!sup) throw new Error("Ta'minotchi tanlanmagan");

    //  Qaytarish ham ZAVOD omboridan — kirim bilan bir xil qoida:
    //  mol ta'minotchidan zavodga keladi va unga zavoddan qaytadi.
    //  Tsexda topilgan brak avval zavod omboriga qaytariladi.
    const wh = (await client.query(
      `SELECT w.id, w.name, w.shop_id FROM warehouses w
        WHERE w.id = $1 AND w.kind = 'material' AND w.is_active
          AND NOT w.is_toll
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))`,
      [req.body.warehouse_id, whDoira(req)])).rows[0];
    if (!wh) throw new Error('Ombor tanlanmagan');
    if (wh.shop_id) throw new Error(
      `«${wh.name}» — tsex ombori. Qaytarish zavod omboridan yoziladi, `
      + 'tsexdagi mol avval zavod omboriga qaytariladi');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('mat_return_no'))`);
    const doc_no = await nextReturnNo(client);

    const r = (await client.query(
      `INSERT INTO mat_returns (doc_no, supplier_id, warehouse_id, doc_on,
                                supplier_doc, ccy, rate, note, created_by)
       VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),$5,$6,$7,$8,$9)
       RETURNING id`,
      [doc_no, sup.id, wh.id, SANA(req.body.doc_on), trim(req.body.supplier_doc),
       ccy, ccy === 'UZS' ? rate : null, sabab, req.user.id])).rows[0];

    let n = 0;
    for (const it of items) {
      const qty   = Number(it.qty);
      const price = Number(it.price);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const mt = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1`, [it.material_id])).rows[0];
      if (!mt) throw new Error('Material topilmadi');
      //  ★ NARX MAJBURIY va u QARZNING O'ZI: nechta qaytgani emas,
      //  QANCHAGA qaytgani qarzni kamaytiradi. Raqam o'rtacha kirim
      //  narxidan OLINMAYDI va olinishi ham kerak emas: o'rtacha —
      //  bizning hisobimiz, qaytarishdagi narx esa ta'minotchi bilan
      //  KELISHILGANI va u hujjat bilan qotadi. Qo'lda yoziladi.
      if (!Number.isFinite(price) || price <= 0)
        throw new Error(`«${mt.name}» — narx yozilmagan`);

      //  ★ QOLDIQ KAMAYADI, ya'ni to'siq SHU YERDA HAM (izoh:
      //  `yetarlimi`): javonda yo'q molni ta'minotchiga qaytarib
      //  bo'lmaydi va bunday yozuv qoldiqni minusga tushirardi.
      await yetarlimi(client, wh.id, mt.id, qty, mt.name);

      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, moved_on, note,
                                     doc_kind, doc_id, worker_id,
                                     price, ccy, rate)
         VALUES ($1,$2,'warehouse',$3,'supplier',$4,
                 COALESCE($5::date, CURRENT_DATE), $6, 'return', $7, $8,
                 $9, $10, $11)`,
        [mt.id, qty, wh.id, sup.id, SANA(req.body.doc_on), trim(it.note),
         r.id, req.user.id, price, ccy, ccy === 'UZS' ? rate : null]);
      n++;
    }
    if (!n) throw new Error('Birorta ham qator kiritilmadi');

    //  Xabar kirimnikisi bilan bir xil shaklda va bir xil sababdan:
    //  hujjat ikki ishni birga qiladi — omborni kamaytiradi va
    //  qarzni kamaytiradi. Ikkinchisi yozilmasa nazorat qiladigan
    //  odam qarzni bilish uchun sahifani ochib ko'rishi kerak
    //  bo'lardi. Qarz SHU tranzaksiyaning `client` idan o'qiladi
    //  (3-qoida).
    const hujjat = (await client.query(
      `SELECT doc_on, amount, items FROM v_mat_returns WHERE id = $1`,
      [r.id])).rows[0];
    const qarz = (await client.query(
      `SELECT balance FROM v_supplier_debt WHERE id = $1`, [sup.id])).rows[0];
    await notify.queueSupply({
      module: 'materials', kind: 'mat_return',
      title: `Qaytarildi ${doc_no} · ${sup.name}`,
      body: [
        `${kun(hujjat.doc_on)} · ${wh.name} · ${sabab}`,
        '',
        ...(hujjat.items || []).map((x) =>
          `${x.material} · ${son(x.qty)} ${x.uom || ''} × ${pul(x.price)}`
          + ` ${ccy === 'UZS' ? "so'm" : '$'} = ${pul(x.amount)} $`),
        '',
        `Jami: ${pul(hujjat.amount)} $`,
        qarz ? qarzQatori(sup.name, qarz.balance) : '',
      ].filter((x) => x !== null).join('\n'),
    }, client);

    await audit(req, { module: 'materials', action: 'return',
                       entity: 'mat_returns', entity_id: r.id,
                       payload: { doc_no, supplier: sup.name,
                                  warehouse: wh.name, lines: n,
                                  note: sabab } }, client);
    await client.query('COMMIT');
    res.json({ id: r.id, doc_no, lines: n });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Adashib yozilgani O'CHIRILMAYDI, bekor qilinadi — kirim bilan bir
//  xil qoida. Bekor qilish mol OMBORGA QAYTADI degani, ya'ni qoldiq
//  OSHADI va to'siq bu yerda kerak emas; ta'minotchining qarzi esa
//  qaytib ko'tariladi.
router.post('/returns/:id/cancel', need(...MANAGE), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query(
      `SELECT r.id, r.doc_no, r.doc_on FROM mat_returns r
         JOIN warehouses w ON w.id = r.warehouse_id
        WHERE r.id = $1 AND r.status = 'ok'
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
        FOR UPDATE OF r`,
      [req.params.id, whDoira(req)])).rows[0];
    if (!r) throw new Error('Qaytarish hujjati topilmadi');
    eskiSana(req, r.doc_on, "O'tgan kungi qaytarishni bekor qilishni");

    await client.query(
      `UPDATE material_moves SET status = 'cancelled'
        WHERE doc_kind = 'return' AND doc_id = $1`, [r.id]);
    await client.query(
      `UPDATE mat_returns
          SET status = 'cancelled', cancelled_by = $2,
              cancelled_at = NOW(), cancel_note = $3
        WHERE id = $1`, [r.id, req.user.id, trim(req.body.note)]);

    await audit(req, { module: 'materials', action: 'return-cancel',
                       entity: 'mat_returns', entity_id: r.id,
                       payload: { doc_no: r.doc_no,
                                  note: trim(req.body.note) } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════ KUNLIK TA'MINOTCHILAR SALDOSI
//
//  ★ ZAVOD QARORI (2026-09): har kuni ertalab «kimga qancha
//  qarzmiz» degan javob o'zi kelsin. Sahifa bor edi, lekin uni ochib
//  ko'rish kerak edi — kirim esa kun bo'yi yoziladi va qarz
//  jimgina o'sib borardi.
//
//  Xabar `notifications` NAVBATIGA qo'yiladi, Telegramga shu yerdan
//  yuborilmaydi: jadval Telegramning javobini kutmasligi kerak
//  (konver so'rovi bilan bir xil idiom, izoh: erp/notify.js).
//
//  Qarzi NOL bo'lgan ta'minotchi yozilmaydi: o'ttiz ikkita qatorning
//  yarmi nol bo'lsa javob o'sha to'da orasida ko'rinmay ketardi.
//  Ikki tomon ham ALOHIDA yoziladi va yig'indi qisqartirilmaydi —
//  biri 1000 qarzdor, boshqasi 1000 haqdor bo'lsa «0» degan javob
//  ikkalasini ham yashirardi (qarzdorlik hisoboti bilan bir xil
//  qoida).
async function saldoXabari(client) {
  const c = client || db;
  const { rows } = await c.query(
    `SELECT name, balance FROM v_supplier_debt
      WHERE balance <> 0 ORDER BY balance DESC, name`);
  if (!rows.length) return null;

  const biz  = rows.filter((r) => Number(r.balance) > 0);
  const ular = rows.filter((r) => Number(r.balance) < 0);
  const jami = (a) => a.reduce((x, r) => x + Math.abs(Number(r.balance)), 0);
  const qator = (r) => `${r.name} — ${pul(Math.abs(r.balance))} $`;

  const matn = [];
  if (biz.length) {
    matn.push('Qarzimiz:', ...biz.map(qator), `Jami: ${pul(jami(biz))} $`);
  }
  if (ular.length) {
    if (matn.length) matn.push('');
    matn.push('Bizga qarzdor:', ...ular.map(qator),
              `Jami: ${pul(jami(ular))} $`);
  }
  return { title: `Ta'minotchilar saldosi · ${kun(new Date())}`,
           body: matn.join('\n'), rows: rows.length };
}

//  Server buni kuniga bir marta chaqiradi (izoh: erp/server.js).
async function saldoYubor(client) {
  const x = await saldoXabari(client);
  if (!x) return 0;
  return notify.queueSupply(
    { module: 'materials', kind: 'supply_saldo',
      title: x.title, body: x.body }, client);
}

// ═══════════════════════════════════════════════════ TALABNOMA
//
//  ★ ZAVOD QARORI (2026-09). Tsex boshlig'i xom ashyoni OG'ZAKI
//  so'ramaydi — hujjat yozadi: qaysi ombordan, qaysi material va
//  qancha kerak. Jadvallar va bosqichlar `sql/materials.sql` da
//  yozilgan, bu yerda faqat yo'llari.
//
//  ★ MANBA — ZAVOD OMBORI, MANZIL — TSEX OMBORI. Mol zavodga
//  ta'minotchidan kiradi (`/receipts`), tsexga esa undan TALABNOMA
//  bilan beriladi. Ikkala yo'l ochiq qolsa material zavod
//  qoldig'idan UMUMAN o'tmagan holda tsexda paydo bo'lardi.
//
//  ★ DOIRA BU YERDA IKKI XIL ISHLAYDI, va aynan shu yeri boshqa
//  ro'yxatlardan farq qiladi: tsex boshlig'ining doirasi MANZILNI
//  cheklaydi (faqat o'z tsexining omboriga so'raydi), MANBANI esa
//  yo'q — zavod ombori hech kimning tsexida emas va doira uni
//  ro'yxatdan chiqarib tashlardi, ya'ni so'rash uchun joy qolmasdi.
//  Talabnomada ham AYNAN o'sha doira: ro'yxatda ko'rinmaydigan
//  omborning hujjati ham ko'rinmasligi kerak.
const talabDoira = whDoira;

//  Hujjat raqami BITTA joyda: harf + yilning ikki raqami +
//  ketma-ketlik (talabnoma T, qaytarish Q, xarid zayavkasi X).
//  Jadval nomi SQL da parametr bo'la olmaydi, shuning uchun ro'yxat
//  YOPIQ — tashqaridan kelgan nom bu yerga yetib bormaydi.
const HUJJAT = { mat_requests: true, mat_orders: true };
async function nextDocNo(client, jadval, harf) {
  if (!HUJJAT[jadval]) throw new Error("Noma'lum hujjat jadvali");
  const prefix = `${harf}${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM ${jadval} WHERE doc_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

//  Talabnoma T, qaytarish Q, omborlar aro ko'chirish N.
const nextReqNo = (client, kind) =>
  nextDocNo(client, 'mat_requests',
    kind === 'return' ? 'Q' : kind === 'move' ? 'N' : 'T');

//  Ro'yxat. Doira CHEGARA: tsex boshlig'i o'z tsexining hujjatini
//  ko'radi, xom ashyo xodimi (doirasiz) hammasini.
//  ★ HAR TAB YONIDA O'Z SONI (zavod qarori, 2026-10; savdo
//  buyurtmalaridagi `jami` bilan AYNAN bir xil idiom va bir xil
//  sabab). Tayyorlaydigan odamning savoli «nechtasi kutmoqda» —
//  o'ttizta qatorni ko'z bilan sanab bo'lmaydi.
//
//  Raqam SERVERDA hisoblanadi, sahifada emas, va shu sababdan ikki
//  narsa to'g'ri bo'ladi. Birinchisi: ro'yxat 500 qator bilan
//  cheklangan, ya'ni klientdagi sanoq 501-hujjatdan keyin jimgina
//  kamayib borardi. Ikkinchisi: raqam HAR holat uchun keladi,
//  tanlangani uchun emas — aks holda «nechtasi rad etilgan» degan
//  javobni olish uchun tabni bosib ko'rish kerak bo'lardi (ombor
//  tarixidagi kirim/chiqim filtri bilan bir xil qoida).
//
//  Shart ro'yxatnikiga AYNAN teng, faqat HOLAT filtri olib tashlangan
//  — u yerda holat guruh bo'lib turadi. TURI esa sanoqqa ta'sir
//  qiladi: «faqat qaytarish» tanlangan bo'lsa savol ham o'sha
//  hujjatlar haqida bo'ladi.
router.get('/requests', need(...VIEW), wrap(async (req, res) => {
  const doira = talabDoira(req);
  const kind  = trim(req.query.kind);
  const { rows } = await db.query(
    `SELECT * FROM v_mat_requests r
      WHERE ($1::int[] IS NULL
             OR r.to_shop = ANY($1) OR r.from_shop = ANY($1))
        AND ($2::text IS NULL OR r.status = $2)
        AND ($3::text IS NULL OR r.kind = $3)
      ORDER BY r.id DESC LIMIT 500`,
    [doira, trim(req.query.status), kind]);
  const jami = (await db.query(
    `SELECT r.status, COUNT(*)::int AS n
       FROM v_mat_requests r
      WHERE ($1::int[] IS NULL
             OR r.to_shop = ANY($1) OR r.from_shop = ANY($1))
        AND ($2::text IS NULL OR r.kind = $2)
      GROUP BY r.status`, [doira, kind])).rows;
  res.json({ rows, jami });
}));

//  ═════════════════════════════════════════ MANBANI TIZIM TOPADI
//
//  ★ ZAVOD QARORI (2026-09). Tsex boshlig'i «qaysi zavod omboridan»
//  degan savolga javob bermasligi kerak: u NIMA kerakligini biladi,
//  material qaysi javonda turganini esa ombor biladi. Ilgari u ikkala
//  omborni ham qo'lda tanlardi va ikki xato chiqardi — noto'g'ri
//  ombor tanlansa hujjat begona odamga borardi, ikki xil ombordagi
//  material esa BITTA hujjatga tushib, yarmi bajarilmay qolardi.
//
//  Javob MA'LUMOTDAN chiqadi, kodga yozilgan ro'yxatdan emas
//  (4-qoida) va uch bosqichda — birinchi topilgani javob:
//
//    1. QOLDIQ — material hozir qaysi zavod omborida turibdi.
//       Bir nechta bo'lsa ko'prog'i: ishni bugun bajara oladigani.
//    2. TARIX — hech qayerda qolmagan bo'lsa, oxirgi marta qaysi
//       omborga KIRGAN. Tugab qolgani «u yerdan kelmaydi» degani
//       emas: aynan shuning uchun so'ralyapti.
//    3. Ikkalasi ham bo'lmasa — birinchi zavod ombori (Xom ashyo).
//       Yangi material hech qayerda uchramaydi va uni javobsiz
//       qoldirish talabnomani umuman yozdirmasdi.
//
//  Manzil omborning O'ZI chiqarib tashlanadi: «Qadoqlash ombori»
//  ham zavodniki, ham tsexniki — o'zidan o'ziga hujjat bo'lmaydi.
async function manbaTop(client, idlar, tashqari) {
  const zavod = (await client.query(
    `SELECT id, name FROM warehouses
      WHERE kind = 'material' AND is_active AND shop_id IS NULL
        AND NOT is_toll AND id <> COALESCE($1, 0)
      ORDER BY sort, name`, [tashqari || null])).rows;
  if (!zavod.length) throw new Error("Zavod ombori topilmadi");
  const bor = new Set(zavod.map((w) => w.id));

  const { rows } = await client.query(
    `SELECT m.id AS material_id,
            COALESCE(q.warehouse_id, k.to_id) AS wh
       FROM UNNEST($1::int[]) AS m(id)
       LEFT JOIN LATERAL (
         SELECT s.warehouse_id FROM v_material_stock s
          WHERE s.material_id = m.id AND s.shop_id IS NULL AND s.qty > 0
            AND s.warehouse_id <> COALESCE($2, 0)
            AND NOT EXISTS (SELECT 1 FROM warehouses x
                             WHERE x.id = s.warehouse_id AND x.is_toll)
          ORDER BY s.qty DESC, s.warehouse_id LIMIT 1) q ON true
       LEFT JOIN LATERAL (
         SELECT mm.to_id FROM material_moves mm
          JOIN warehouses w ON w.id = mm.to_id AND w.shop_id IS NULL
                           AND NOT w.is_toll
          WHERE mm.material_id = m.id AND mm.to_kind = 'warehouse'
            AND mm.status = 'ok' AND mm.to_id <> COALESCE($2, 0)
          ORDER BY mm.moved_on DESC, mm.id DESC LIMIT 1) k ON true`,
    [idlar, tashqari || null]);

  const xarita = new Map();
  for (const r of rows)
    xarita.set(r.material_id,
      bor.has(r.wh) ? zavod.find((w) => w.id === r.wh) : zavod[0]);
  return xarita;
}

//  ═════════════════════════════════════ YETMAGANI — XARID ZAYAVKASI
//
//  ★ ZAVOD QARORI (2026-09). Tsex 10 kg yelim so'radi, omborda 2 kg
//  bor. Ilgari zanjir shu yerda UZILARDI: ombor xodimi 2 kg ni
//  berib, qolgani haqida OG'ZAKI aytardi. Ta'minotchi eslab qolsa
//  oldi, esidan chiqsa tsex ertaga yana so'rardi.
//
//  Endi farq HUJJAT bo'ladi — `X26-0001`. Qoida talabnomaning
//  ombor bo'yicha guruhlanishi bilan AYNAN bir xil, faqat kalit
//  boshqa: kimdan olamiz (`material_suppliers`).
//
//    bitta ta'minotchi     →  o'shaniki
//    bir nechta yoki yo'q  →  BO'SH qoladi, keyin tanlanadi
//
//  Zavodda MDF to'rt odamdan keladi va qaysi biridan olish NARXGA
//  qarab hal qilinadi — buni tizim taxmin qilmaydi (izoh:
//  sql/materials.sql).
//
//  ★ NOL ZAYAVKA YOZILMAYDI: omborda yetarli bo'lsa hujjat umuman
//  yasalmaydi. Har talabnomaga bittadan bo'sh zayavka qo'shilsa
//  ro'yxat bir haftada ishlatib bo'lmaydigan bo'lardi.
async function zayavkaYoz(client, req, { wh, qatorlar, request_id, need_on }) {
  //  Omborda AYNAN SHU PAYTDA nechta bor. Yo'q material `v_material_stock`
  //  da umuman qator bermaydi (`HAVING SUM <> 0`), shuning uchun
  //  COALESCE bilan nolga tushiriladi.
  const { rows } = await client.query(
    `SELECT q.id AS material_id, m.name,
            COALESCE(st.qty, 0)::numeric AS bor,
            (SELECT COUNT(*) FROM material_suppliers ms
              WHERE ms.material_id = q.id) AS sup_soni,
            (SELECT MIN(ms.supplier_id) FROM material_suppliers ms
              WHERE ms.material_id = q.id) AS sup_id
       FROM UNNEST($1::int[]) AS q(id)
       JOIN materials m ON m.id = q.id
       LEFT JOIN v_material_stock st
              ON st.material_id = q.id AND st.warehouse_id = $2`,
    [qatorlar.map((x) => x.id), wh.id]);

  const kamlar = [];
  for (const r of rows) {
    const kerak = Number(qatorlar.find((x) => x.id === r.material_id).qty);
    const kam = kerak - Number(r.bor);
    if (kam <= 0) continue;
    kamlar.push({ id: r.material_id, name: r.name, qty: kam,
                  //  Bitta ta'minotchi bo'lsagina biriktiriladi.
                  sup: Number(r.sup_soni) === 1 ? r.sup_id : null });
  }
  if (!kamlar.length) return [];

  const yigin = new Map();
  for (const k of kamlar) {
    const kalit = k.sup || 0;
    if (!yigin.has(kalit)) yigin.set(kalit, { sup: k.sup, qatorlar: [] });
    yigin.get(kalit).qatorlar.push(k);
  }

  const chiqdi = [];
  for (const g of yigin.values()) {
    const doc_no = await nextDocNo(client, 'mat_orders', 'X');
    const o = (await client.query(
      `INSERT INTO mat_orders (doc_no, supplier_id, warehouse_id, need_on,
                               created_by)
       VALUES ($1,$2,$3,$4::date,$5) RETURNING id`,
      [doc_no, g.sup, wh.id, need_on || null, req.user.id])).rows[0];
    for (const k of g.qatorlar)
      await client.query(
        `INSERT INTO mat_order_items (order_id, material_id, qty, request_id)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (order_id, material_id) DO UPDATE SET qty = $3`,
        [o.id, k.id, k.qty, request_id]);
    await audit(req, { module: 'materials', action: 'order-new',
                       entity: 'mat_orders', entity_id: o.id,
                       payload: { doc_no, lines: g.qatorlar.length } }, client);
    chiqdi.push({ id: o.id, doc_no, lines: g.qatorlar.length,
                  supplier_id: g.sup,
                  qatorlar: g.qatorlar.map((k) => `${k.name} — ${k.qty}`) });
  }
  return chiqdi;
}

//  Manbani EKRAN ham ko'rsatadi: boshliq saqlashdan oldin har
//  materialning yonida qaysi ombordan kelishini o'qiydi. Tizim jim
//  hal qilsa, hujjat begona omborga ketgani faqat rad etilganda
//  bilinardi (kirim oynasidagi «jami» bilan bir xil sabab).
router.get('/requests/source', need('materials.request', ...MANAGE),
  wrap(async (req, res) => {
  const idlar = String(req.query.ids || '').split(',')
    .map(Number).filter(Boolean).slice(0, 200);
  if (!idlar.length) return res.json({ rows: [] });
  const client = await db.connect();
  try {
    const x = await manbaTop(client, idlar, Number(req.query.to) || null);
    res.json({ rows: idlar.map((id) => ({ material_id: id,
      warehouse_id: x.get(id)?.id || null, warehouse: x.get(id)?.name || null })) });
  } finally { client.release(); }
}));

//  ★ YOZADIGAN ODAM — `materials.request`: tsex boshlig'i va ishlab
//  chiqarish boshlig'i. Xom ashyo xodimi talabnoma YOZMAYDI — u
//  tayyorlaydi va chiqaradi.
router.post('/requests', need('materials.request', ...MANAGE),
  wrap(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });
  const kind = ['return', 'move'].includes(req.body.kind)
    ? req.body.kind : 'issue';
  //  Omborlar aro ko'chirish — FAQAT administrator (zavod qarori,
  //  2026-11; `sales.fix` faqat unda). Ekranda tugma ham chizilmaydi.
  if (kind === 'move' && !req.user.permissions.includes('sales.fix'))
    return res.status(403).json({ error: "Ko'chirish faqat administratorda" });
  //  Talabnoma yozish — xodim belgisida (izoh: sql/units.sql): yozgan
  //  odam o'zi chiqarib yubormasin.
  if (kind !== 'move' && req.user.can_mat_request === false)
    return res.status(403).json({ error: "Sizga talabnoma yozish yopilgan" });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const doira = talabDoira(req);

    //  Tsex ombori — hujjatning TSEX tomoni; zavod ombori — ZAVOD
    //  tomoni. `kind` yo'nalishni aytadi, ustunlar esa qayerdan
    //  qayerga ekanini.
    //  ★ OMBORLAR ARO KO'CHIRISH — IKKALA OMBOR HAM QO'LDA
    //  TANLANADI (zavod qarori, 2026-09).
    //
    //  Talabnomada manbani tizim topadi (`manbaTop`): savol «bu
    //  material qaysi zavod omborida bor». Ko'chirishda esa savol
    //  boshqa va javobni faqat ODAM biladi: MDF ombori to'lib qoldi,
    //  qolganini xom ashyoga olib qo'yamiz. Tizim buni taxmin qila
    //  olmaydi, shuning uchun taxmin ham qilmaydi.
    //
    //  Ikkala ombor ham DOIRADA bo'lishi shart va bu ikki tomonlama:
    //  tsex boshlig'i o'z tsexidan boshqa tsexga ko'chira olmaydi —
    //  manzil uning doirasida emas. Zavod omborlari (tsexsiz)
    //  orasidagi ko'chirish esa doirasi YO'Q xodimniki: xom ashyo
    //  xodimi va administrator.
    const kochir = kind === 'move' ? await (async () => {
      const olish = async (id, nomi) => {
        const w = (await client.query(
          `SELECT id, name, shop_id, owner_shop_id FROM warehouses
            WHERE id = $1 AND kind = 'material' AND is_active`, [id])).rows[0];
        if (!w) throw new Error(`${nomi} ombor tanlanmagan`);
        const tsexi = w.owner_shop_id || w.shop_id;
        //  Zavod ombori (tsexsiz) — doirasi bor xodimga yopiq: uning
        //  yo'li TALABNOMA, ko'chirish emas.
        if (doira && !(tsexi && doira.includes(tsexi)))
          throw new Error(`«${w.name}» sizning doirangizda emas`);
        return w;
      };
      const from = await olish(req.body.from_warehouse_id, 'Qayerdan');
      const to   = await olish(req.body.to_warehouse_id,   'Qayerga');
      //  O'zidan o'ziga hujjat bo'lmaydi: qoldiq o'zgarmasdi, hujjat
      //  esa navbatda turardi (vitrinadan qaytarish bilan bir xil).
      if (from.id === to.id)
        throw new Error(`«${from.name}» — ikkala katakda bir xil ombor tanlangan`);
      return { from, to };
    })() : null;

    const tsexWh = kochir ? kochir.to : (await client.query(
      `SELECT id, name, shop_id, owner_shop_id FROM warehouses
        WHERE id = $1 AND kind = 'material' AND is_active`,
      [req.body.shop_warehouse_id])).rows[0];
    if (!tsexWh) throw new Error('Tsex ombori tanlanmagan');
    //  ★ «TSEXNIKI» — JOYI BO'YICHA YOKI JAVOBGARI BO'YICHA (zavod
    //  qarori, 2026-09). Ilgari faqat `shop_id` qaralardi va
    //  «Qadoqlash ombori» rad etilardi: u ZAVOD ombori
    //  (ta'minotchidan mol to'g'ridan-to'g'ri unga keladi, ya'ni
    //  `shop_id` yo'q), lekin uni QADOQLASH tsexi yuritadi
    //  (`owner_shop_id`) va materialni o'sha tsex so'raydi. Natijada
    //  o'sha tsexning boshlig'i talabnoma umuman yoza olmasdi.
    //
    //  Shart `/ref` dagi doira bilan BITTA manbadan
    //  (`COALESCE(owner_shop_id, shop_id)`), aks holda ekranda
    //  ko'ringan ombor serverda rad etilardi.
    //  Ko'chirishda ikkala ombor ham yuqorida tekshirilgan: quyidagi
    //  shartlar TALABNOMAniki — manzil tsexning ombori bo'lishi
    //  kerakligini aytadi, ko'chirishda esa ikkala tomon ham zavod
    //  ombori bo'lishi mumkin.
    const tsexi = tsexWh.owner_shop_id || tsexWh.shop_id;
    if (!kochir) {
      if (!tsexi)
        throw new Error(`«${tsexWh.name}» hech bir tsexniki emas — `
          + `talabnoma tsexning omboriga yoziladi`);
      if (doira && !doira.includes(tsexi))
        throw new Error(`«${tsexWh.name}» sizning doirangizda emas`);
    }

    //  Qatorlar avval TOZALANADI: soni yozilmagani hujjatga ham,
    //  guruhlashga ham tushmasin.
    const toza = [];
    for (const it of items) {
      const qty = Number(it.qty);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const mt = (await client.query(
        `SELECT id, name FROM materials WHERE id = $1`, [it.material_id])).rows[0];
      if (!mt) throw new Error('Material topilmadi');
      toza.push({ id: mt.id, name: mt.name, qty });
    }
    if (!toza.length) throw new Error('Birorta ham qator kiritilmadi');

    //  ★ HAR OMBOR — ALOHIDA HUJJAT (zavod qarori, 2026-09). Ombor
    //  tanlanmagan bo'lsa manbani tizim topadi (izoh: `manbaTop`) va
    //  qatorlar o'sha bo'yicha guruhlanadi: xom ashyoniki bitta
    //  hujjat, furnituraniki boshqasi. Bitta hujjatga tushirilsa uni
    //  IKKI xodim chiqarishi kerak bo'lardi — biri o'z javonidagini
    //  berar, qolgani esa «berilmadi» bo'lib osilib qolardi.
    let guruhlar;
    if (kochir) {
      //  Manba bitta va qo'lda tanlangan — guruhlash kerak emas.
      guruhlar = [{ wh: kochir.from, qatorlar: toza }];
    } else if (req.body.factory_warehouse_id) {
      const zavodWh = (await client.query(
        `SELECT id, name, shop_id FROM warehouses
          WHERE id = $1 AND kind = 'material' AND is_active`,
        [req.body.factory_warehouse_id])).rows[0];
      if (!zavodWh) throw new Error('Zavod ombori tanlanmagan');
      if (zavodWh.shop_id)
        throw new Error(`«${zavodWh.name}» tsex ombori — talabnoma zavod omboriga yoziladi`);
      //  O'zidan o'ziga hujjat bo'lmaydi: «Qadoqlash ombori» ikkala
      //  ro'yxatda ham turadi.
      if (zavodWh.id === tsexWh.id)
        throw new Error(`«${tsexWh.name}» — ikkala katakda bir xil ombor tanlangan`);
      guruhlar = [{ wh: zavodWh, qatorlar: toza }];
    } else {
      const xarita = await manbaTop(client, toza.map((x) => x.id), tsexWh.id);
      const yigin = new Map();
      for (const q of toza) {
        const wh = xarita.get(q.id);
        if (!wh) throw new Error(`«${q.name}» qaysi ombordan kelishi topilmadi`);
        if (!yigin.has(wh.id)) yigin.set(wh.id, { wh, qatorlar: [] });
        yigin.get(wh.id).qatorlar.push(q);
      }
      guruhlar = [...yigin.values()];
    }

    const hujjatlar = [];
    for (const g of guruhlar) {
      const doc_no = await nextReqNo(client, kind);
      const r = (await client.query(
        `INSERT INTO mat_requests (doc_no, kind, from_warehouse_id,
                                   to_warehouse_id, need_on, note, created_by)
         VALUES ($1,$2,$3,$4,$5::date,$6,$7) RETURNING id`,
        [doc_no, kind,
         //  Yo'nalishni USTUNLAR aytadi, `kind` emas: qaytarishda
         //  tsex beradi, talabnomada zavod, ko'chirishda esa
         //  ikkalasi ham qo'lda tanlangan.
         kind === 'return' ? tsexWh.id : g.wh.id,
         kind === 'return' ? g.wh.id : tsexWh.id,
         kind === 'issue' ? SANA(req.body.need_on) : null,
         trim(req.body.note), req.user.id])).rows[0];

      for (const q of g.qatorlar)
        await client.query(
          `INSERT INTO mat_request_items (request_id, material_id, qty)
           VALUES ($1,$2,$3)
           ON CONFLICT (request_id, material_id) DO UPDATE SET qty = $3`,
          [r.id, q.id, q.qty]);

      //  ★ TAYYORLAYDIGAN ODAMGA AYTILADI. U kun bo'yi talabnoma
      //  sahifasida o'tirmaydi va ertalab yozilgani kechgacha yotib
      //  qolardi — tsex esa materialsiz turardi.
      await notify.queueWarehouse({
        //  `kind:` — XABARNING turi (izoh: erp/notify.js); pastdagi
        //  `kind === 'return'` esa HUJJATNING turi. Ikkalasi boshqa
        //  narsa va bir-birini to'sib qo'ymaydi: biri obyektning
        //  maydoni, ikkinchisi tashqaridagi o'zgaruvchi.
        perms: ['materials.manage'], module: 'materials', kind: 'mat_request',
        title: kind === 'return'
          ? `Qaytarish ${doc_no} · ${tsexWh.name}`
          : kind === 'move'
          ? `Ko'chirish ${doc_no} · ${tsexWh.name}`
          : `Talabnoma ${doc_no} · ${tsexWh.name}`,
        body: `${g.wh.name}${SANA(req.body.need_on)
                  ? ' · kerak: ' + SANA(req.body.need_on) : ''}`
              + `\n${g.qatorlar.length} ta material`
              + `\n\nKim yozdi: ${req.user.name}`,
      }, client);

      await audit(req, { module: 'materials', action: 'request-new',
                         entity: 'mat_requests', entity_id: r.id,
                         payload: { doc_no, kind, lines: g.qatorlar.length } },
                  client);
      //  ★ YETMAGANI XARID ZAYAVKASIGA TUSHADI (izoh: `zayavkaYoz`).
      //  Faqat TALABNOMADA: qaytarishda mol omborga KELADI, ya'ni
      //  sotib olish haqida savol yo'q.
      //  Xarid zayavkasi FAQAT talabnomada: qaytarishda mol omborga
      //  keladi, ko'chirishda esa zavod ichida yuradi — ikkalasida
      //  ham sotib olish haqida savol yo'q.
      const zay = kind !== 'issue' ? []
        : await zayavkaYoz(client, req, { wh: g.wh, qatorlar: g.qatorlar,
                                          request_id: r.id,
                                          need_on: SANA(req.body.need_on) });
      for (const z of zay) {
        //  ★ TA'MINOTGA AYTILADI. Ta'minotchi kun bo'yi zayavka
        //  sahifasida o'tirmaydi va yozilgani kechgacha yotib
        //  qolardi — mol esa ertaga ham kelmasdi.
        await notify.queueWarehouse({
          perms: ['materials.manage', 'purchasing.view'],
          module: 'materials', kind: 'mat_order',
          title: `Xarid zayavkasi ${z.doc_no} · ${g.wh.name}`,
          body: `${z.qatorlar.join('\n')}`
                + `\n\nTalabnoma: ${doc_no} · ${tsexWh.name}`
                + `\nKim yozdi: ${req.user.name}`,
        }, client);
      }

      hujjatlar.push({ id: r.id, doc_no, warehouse: g.wh.name,
                       lines: g.qatorlar.length,
                       orders: zay.map((z) => ({ doc_no: z.doc_no,
                                                 lines: z.lines })) });
    }

    await client.query('COMMIT');
    //  Birinchi hujjat eskicha ham qaytariladi: sahifa endi
    //  `docs` ni o'qiydi, lekin javobning shakli buzilmasin.
    res.json({ id: hujjatlar[0].id, doc_no: hujjatlar[0].doc_no,
               lines: toza.length, docs: hujjatlar });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

// ═══════════════════════════════════════════════ XOM ASHYO PANELI
//
//  ★ OMBOR PANELI BILAN ALOHIDA YO'L, va bu ataylab: T/M ombor
//  mudiri bilan xom ashyo mudiri IKKI xil odam va ikkinchisida
//  `warehouse.view` yo'q. Bitta yo'lga qo'shilsa ulardan biri
//  ekranni umuman ocha olmasdi — sahifa esa ikkalasini ham
//  ko'rsatadi va qaysinisini ola olsa o'shani chizadi.
//
//  Doira CHEGARA: tsex boshlig'iga o'z tsexining ombori, xom ashyo
//  xodimiga zavodniki — `whDoira` bilan bir xil shart.
router.get('/dashboard', need(...VIEW), wrap(async (req, res) => {
  const doira = whDoira(req);

  const [qiymat, omborlar, minus, zayavka, talab, qarz] = await Promise.all([
    //  ★ NOMLAR SONI, DONA EMAS: bittasi kg, bittasi list, bittasi
    //  rulon va ularni qo'shib bo'lmaydi (ombor kartochkasidagi
    //  bilan aynan bir xil qoida).
    db.query(
      `SELECT COUNT(DISTINCT material_id)::int AS nom,
              COALESCE(SUM(amount), 0)::numeric AS usd
         FROM v_material_stock s
         JOIN warehouses w ON w.id = s.warehouse_id
        WHERE ($1::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))`, [doira]),

    db.query(
      `SELECT w.name, COUNT(DISTINCT s.material_id)::int AS nom,
              COALESCE(SUM(s.amount), 0)::numeric AS usd
         FROM warehouses w
         LEFT JOIN v_material_stock s ON s.warehouse_id = w.id
        WHERE w.kind = 'material' AND w.is_active
          AND ($1::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))
        GROUP BY w.name, w.sort ORDER BY usd DESC NULLS LAST, w.sort`, [doira]),

    //  ★ MINUSGA TUSHGAN QOLDIQ — KIRIM HUJJATI YOZILMAGANINING
    //  BELGISI (izoh: CLAUDE.md). Nolga qisish yolg'on bo'lardi,
    //  yashirish esa xatoni ko'rinmas qilardi — shuning uchun u
    //  panelda ALOHIDA raqam bo'lib turadi.
    //  Shart `MINUS` da, bitta joyda: kartochkadagi raqam qoldiq
    //  ro'yxatidagi qatorlar soniga TENG bo'lishi shart — test ham
    //  shuni solishtiradi.
    db.query(
      `SELECT COUNT(*)::int AS soni
         FROM v_material_stock s
         JOIN warehouses w ON w.id = s.warehouse_id
        WHERE ${MINUS}
          AND ($1::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))`, [doira]),

    db.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'new')::int AS yangi,
              COUNT(*) FILTER (WHERE status = 'ordered')::int AS berilgan
         FROM mat_orders`),

    db.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'new')::int AS yangi,
              COUNT(*) FILTER (WHERE status = 'ready')::int AS tayyor
         FROM mat_requests`),

    //  Ta'minotchiga qarz: «kimga qancha qarzmiz» — ta'minot
    //  sahifasidagi birinchi savol.
    db.query(
      `SELECT name, balance::numeric AS usd FROM v_supplier_debt
        WHERE balance > 0 ORDER BY balance DESC LIMIT 8`),
  ]);

  res.json({
    nom: qiymat.rows[0].nom, usd: qiymat.rows[0].usd,
    omborlar: omborlar.rows, minus: minus.rows[0].soni,
    zayavka: zayavka.rows[0], talab: talab.rows[0], qarz: qarz.rows,
  });
}));

// ═══════════════════════════════════════════ XARID ZAYAVKASI
//
//  Ro'yxat. Doira CHEGARA: zayavka OMBORGA bog'langan, ya'ni
//  talabnoma bilan bir xil qoida — ko'rinmaydigan omborning hujjati
//  ham ko'rinmaydi.
router.get('/orders', need('purchasing.view', ...MANAGE), wrap(async (req, res) => {
  const doira = whDoira(req);
  const { rows } = await db.query(
    `SELECT * FROM v_mat_orders o
      WHERE ($1::int[] IS NULL OR EXISTS (
               SELECT 1 FROM warehouses w
                WHERE w.id = o.warehouse_id
                  AND COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1)))
        AND ($2::text IS NULL OR o.status = $2)
      ORDER BY o.id DESC LIMIT 500`,
    [doira, trim(req.query.status)]);
  res.json({ rows });
}));

//  ★ TA'MINOTCHI KEYIN TANLANADI. Bitta materialda bir nechta
//  ta'minotchi bo'ladi (zavodda MDF to'rttasidan keladi) va qaysi
//  biridan olish NARXGA qarab hal qilinadi — tizim taxmin qilmaydi.
//  Bo'sh yuborilgani «tegma» emas, «yo'q» degani: xato tanlangan
//  ta'minotchi olib tashlanadi.
router.post('/orders/:id/supplier', need(...MANAGE), wrap(async (req, res) => {
  const sup = Number(req.body.supplier_id) || null;
  if (sup && !(await db.query(
    `SELECT 1 FROM suppliers WHERE id = $1 AND active`, [sup])).rows[0])
    return res.status(400).json({ error: "Ta'minotchi topilmadi" });
  const { rows } = await db.query(
    `UPDATE mat_orders SET supplier_id = $2
      WHERE id = $1 AND status IN ('new', 'ordered') RETURNING doc_no`,
    [req.params.id, sup]);
  if (!rows[0]) return res.status(400).json({ error: 'Hujjat yopilgan' });
  await audit(req, { module: 'materials', action: 'order-supplier',
                     entity: 'mat_orders', entity_id: Number(req.params.id),
                     payload: { doc_no: rows[0].doc_no, supplier_id: sup } });
  res.json({ ok: true });
}));

//  ★ HOLATNI ODAM QO'YADI, kirim hujjati EMAS. Kirim boshqa
//  sababdan ham bo'ladi (rejali zapas, boshqa tsexning ehtiyoji) va
//  zayavka jimgina «keldi» bo'lib qolardi — mol esa kelmagan
//  bo'lardi (izoh: sql/materials.sql).
//
//  «Buyurtma berdim» dan oldin TA'MINOTCHI tanlangan bo'lishi
//  shart: kimga aytilganini bilmagan hujjat keyin javobsiz qolardi.
router.post('/orders/:id/ordered', need(...MANAGE), wrap(async (req, res) => {
  const o = (await db.query(
    `SELECT id, doc_no, supplier_id, status FROM mat_orders WHERE id = $1`,
    [req.params.id])).rows[0];
  if (!o) return res.status(404).json({ error: 'Hujjat topilmadi' });
  if (o.status !== 'new') return res.status(400).json({ error: 'Hujjat yopilgan' });
  if (!o.supplier_id)
    return res.status(400).json({ error: "Avval ta'minotchini tanlang" });
  await db.query(
    `UPDATE mat_orders SET status = 'ordered', decided_by = $2, decided_at = NOW()
      WHERE id = $1`, [o.id, req.user.id]);
  await audit(req, { module: 'materials', action: 'order-ordered',
                     entity: 'mat_orders', entity_id: o.id,
                     payload: { doc_no: o.doc_no } });
  res.json({ ok: true });
}));

router.post('/orders/:id/done', need(...MANAGE), wrap(async (req, res) => {
  const { rows } = await db.query(
    `UPDATE mat_orders SET status = 'done', decided_by = $2, decided_at = NOW()
      WHERE id = $1 AND status IN ('new', 'ordered') RETURNING doc_no`,
    [req.params.id, req.user.id]);
  if (!rows[0]) return res.status(400).json({ error: 'Hujjat yopilgan' });
  await audit(req, { module: 'materials', action: 'order-done',
                     entity: 'mat_orders', entity_id: Number(req.params.id),
                     payload: { doc_no: rows[0].doc_no } });
  res.json({ ok: true });
}));

//  Bekor qilishda SABAB so'raladi — talabnomani rad etish bilan bir
//  xil idiom: nega olinmaganini bilmagan tsex ertaga yana so'rardi.
router.post('/orders/:id/reject', need(...MANAGE), wrap(async (req, res) => {
  const sabab = trim(req.body.note);
  if (!sabab) return res.status(400).json({ error: 'Sabab yozilmagan' });
  const { rows } = await db.query(
    `UPDATE mat_orders SET status = 'cancelled', decided_by = $2,
            decided_at = NOW(), decide_note = $3
      WHERE id = $1 AND status IN ('new', 'ordered') RETURNING doc_no`,
    [req.params.id, req.user.id, sabab]);
  if (!rows[0]) return res.status(400).json({ error: 'Hujjat yopilgan' });
  await audit(req, { module: 'materials', action: 'order-cancel',
                     entity: 'mat_orders', entity_id: Number(req.params.id),
                     payload: { doc_no: rows[0].doc_no, note: sabab } });
  res.json({ ok: true });
}));

//  «Tayyorladim» — javondan yig'ib qo'ydi. Material HALI ko'chmaydi:
//  u chiqarilganda ko'chadi (uchinchi bosqich).
router.post('/requests/:id/ready', need(...MANAGE), wrap(async (req, res) => {
  const { rows } = await db.query(
    `UPDATE mat_requests SET status = 'ready', ready_by = $2, ready_at = NOW()
      WHERE id = $1 AND status = 'new' AND kind = 'issue'
      RETURNING doc_no`, [req.params.id, req.user.id]);
  if (!rows[0]) return res.status(400).json({
    error: "Hujjat topilmadi yoki allaqachon tayyorlangan" });
  await audit(req, { module: 'materials', action: 'request-ready',
                     entity: 'mat_requests', entity_id: Number(req.params.id),
                     payload: { doc_no: rows[0].doc_no } });
  res.json({ ok: true });
}));

//  ★ MATERIAL SHU YERDA KO'CHADI. Har qator uchun `material_moves` ga
//  bitta yozuv: ombordan omborga. Narx yozilmaydi — sarflangan
//  materialning bahosi KIRIMLARdan chiqadi (izoh: sql/materials.sql).
//
//  ★ BERILGAN SONI ALOHIDA: ombor xodimi 100 so'ralganda 60 ta bera
//  oladi — qolgani hali kelmagan. Ko'chadigani AYNAN berilgani,
//  so'ralgani emas: aks holda yo'q material tsex qoldig'iga tushib
//  qolardi.
router.post('/requests/:id/done', need('materials.request', ...MANAGE),
  wrap(async (req, res) => {
  eskiSana(req, req.body.on);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = (await client.query(
      `SELECT * FROM mat_requests WHERE id = $1 FOR UPDATE`,
      [req.params.id])).rows[0];
    if (!r) throw new Error('Hujjat topilmadi');
    if (r.status === 'done') throw new Error('Allaqachon chiqarilgan');
    if (!['new', 'ready'].includes(r.status))
      throw new Error('Hujjat yopilgan');

    //  ★ ISHLAB CHIQARUVCHIGA (DAVALCHA) — FAQAT ADMINISTRATOR (zavod
    //  qarori, 2026-11): xom ashyo zavoddan tashqariga ketadi va ombor
    //  boshlig'iga bu huquq berilmaydi — hujjatni yozish ham, chiqarish
    //  ham `sales.fix` da (izoh: modules/davalcha.js).
    const daval = (await client.query(
      `SELECT 1 FROM warehouses WHERE id IN ($1, $2) AND is_toll`,
      [r.from_warehouse_id, r.to_warehouse_id])).rows.length;
    if (daval && !req.user.permissions.includes('sales.fix'))
      throw Object.assign(new Error('Ishlab chiqaruvchiga ko\'chirish faqat administratorda'),
                          { status: 403 });

    //  ★ KO'CHIRISHNI MANBA OMBORNING EGASI BAJARADI (zavod qarori,
    //  2026-09). Talabnomani xom ashyo xodimi chiqaradi
    //  (`materials.manage`) va bu to'g'ri: mol ZAVOD omboridan
    //  beriladi. Ko'chirish esa tsexdan tsexga ham bo'ladi va u
    //  yerda xom ashyo xodimi umuman qatnashmaydi — materialni
    //  javonidan OLIB BERADIGAN odam tsex boshlig'ining o'zi.
    //
    //  Shuning uchun yo'l `materials.request` ga ham ochildi, lekin
    //  FAQAT ko'chirish uchun va FAQAT manba ombor o'z doirasida
    //  bo'lganda: talabnoma eskicha xom ashyo xodiminiki bo'lib
    //  qoladi. Tekshiruv SERVERDA — tugmani yashirish himoya emas.
    if (!req.user.permissions.some((x) => MANAGE.includes(x))) {
      if (r.kind !== 'move')
        throw Object.assign(new Error('Talabnomani xom ashyo xodimi chiqaradi'),
                            { status: 403 });
      const doira = talabDoira(req);
      const w = (await client.query(
        `SELECT name, COALESCE(owner_shop_id, shop_id) AS tsexi
           FROM warehouses WHERE id = $1`, [r.from_warehouse_id])).rows[0];
      if (doira && !(w?.tsexi && doira.includes(w.tsexi)))
        throw Object.assign(
          new Error(`«${w?.name || 'Manba ombor'}» sizning doirangizda emas`),
          { status: 403 });
    }

    const berilgan = new Map(
      (Array.isArray(req.body.items) ? req.body.items : [])
        .map((x) => [Number(x.material_id), Number(x.qty)]));

    const qatorlar = (await client.query(
      `SELECT x.id, x.material_id, x.qty, m.name
         FROM mat_request_items x JOIN materials m ON m.id = x.material_id
        WHERE x.request_id = $1`, [r.id])).rows;

    let n = 0;
    for (const q of qatorlar) {
      //  Yuborilmagan qator SO'RALGANICHA beriladi: ombor xodimi
      //  hammasini bergan bo'lsa raqamlarni qayta terib o'tirmasin.
      const v = berilgan.has(q.material_id)
        ? berilgan.get(q.material_id) : Number(q.qty);
      if (!Number.isFinite(v) || v < 0)
        throw new Error(`«${q.name}» — soni noto'g'ri`);
      await client.query(
        `UPDATE mat_request_items SET issued_qty = $2 WHERE id = $1`, [q.id, v]);
      if (!v) continue;
      //  Talabnomada manba ZAVOD ombori: undan turganidan ko'pini
      //  berib bo'lmaydi va yetmagani allaqachon xarid zayavkasiga
      //  tushgan (izoh: `zayavkaYoz`).
      await yetarlimi(client, r.from_warehouse_id, q.material_id, v, q.name);
      //  Narx MANBA omborning o'rtacha kirim narxidan olinadi va
      //  qator bilan qotadi (izoh: `chiqishNarxi`). Shu bilan
      //  qabul qiluvchi omborda qiymat paydo bo'ladi, manba
      //  omborniki esa o'zgarmaydi: chiqim qatorlari o'rtachaga
      //  umuman qo'shilmaydi.
      const narx = await chiqishNarxi(client, r.from_warehouse_id, q.material_id);
      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, moved_on, doc_kind,
                                     doc_id, worker_id, price, ccy)
         VALUES ($1,$2,'warehouse',$3,'warehouse',$4,
                 COALESCE($5::date, CURRENT_DATE), 'request', $6, $7,
                 $8, CASE WHEN $8::numeric IS NULL THEN NULL ELSE 'USD' END)`,
        [q.material_id, v, r.from_warehouse_id, r.to_warehouse_id,
         SANA(req.body.on), r.id, req.user.id, narx]);
      n++;
    }
    if (!n) throw new Error("Birorta ham qator chiqarilmadi");

    await client.query(
      `UPDATE mat_requests SET status = 'done', done_by = $2,
              done_on = COALESCE($3::date, CURRENT_DATE)
        WHERE id = $1`, [r.id, req.user.id, SANA(req.body.on)]);

    //  Yozgan odamga aytiladi: u materialni kutib turibdi va
    //  ombor eshigiga borishdan oldin bilishi kerak.
    //
    //  ★ QAYTARISHDA SO'Z BOSHQA: ombor xodimi materialni CHIQARMAYDI,
    //  QABUL QILADI — yo'nalish teskari. Ekrandagi tugma bilan bir xil
    //  so'z bo'lishi shart, aks holda xabarni o'qigan tsex boshlig'i
    //  hujjat teskari ketganini sezmasdi.
    //  Ko'chirishda ham so'z boshqa: material bir javondan
    //  ikkinchisiga KO'CHADI — chiqarilmaydi ham, qabul qilinmaydi
    //  ham. Ekrandagi tugma bilan bir xil so'z bo'lishi shart.
    const NOM = { return: 'Qaytarish', move: "Ko'chirish" };
    const FEL = { return: 'qabul qilindi', move: 'bajarildi' };
    const KIM = { return: 'Kim qabul qildi', move: "Kim ko'chirdi" };
    if (r.created_by)
      await notify.queue({
        worker_id: r.created_by, module: 'materials', kind: 'mat_done',
        title: `${NOM[r.kind] || 'Talabnoma'} ${r.doc_no}`
             + ` — ${FEL[r.kind] || 'chiqarildi'}`,
        body: `${n} ta material\n\n`
             + `${KIM[r.kind] || 'Kim chiqardi'}: ${req.user.name}`,
      }, client);

    await audit(req, { module: 'materials', action: 'request-done',
                       entity: 'mat_requests', entity_id: r.id,
                       payload: { doc_no: r.doc_no, lines: n } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, lines: n });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Rad etish ham, yozgan odamning bekor qilishi ham BITTA yo'ldan,
//  lekin holati boshqa: `rejected` — boshqaniki, `cancelled` —
//  o'zinikidir. Sabab ikkalasida ham so'raladi (konver so'rovi bilan
//  bir xil idiom).
router.post('/requests/:id/reject',
  need('materials.request', ...MANAGE), wrap(async (req, res) => {
  const sabab = trim(req.body.note);
  if (!sabab) return res.status(400).json({ error: 'Sabab yozilmagan' });
  const r = (await db.query(
    `SELECT * FROM mat_requests WHERE id = $1`, [req.params.id])).rows[0];
  if (!r) return res.status(404).json({ error: 'Hujjat topilmadi' });
  if (!['new', 'ready'].includes(r.status))
    return res.status(400).json({ error: 'Hujjat yopilgan' });
  const ozi = r.created_by === req.user.id;
  if (!ozi && !req.user.permissions.some((p) => MANAGE.includes(p)))
    return res.status(403).json({ error: "Bu hujjat sizniki emas" });

  await db.query(
    `UPDATE mat_requests SET status = $2, decided_by = $3, decided_at = NOW(),
            decide_note = $4 WHERE id = $1`,
    [r.id, ozi ? 'cancelled' : 'rejected', req.user.id, sabab]);
  await audit(req, { module: 'materials',
                     action: ozi ? 'request-cancel' : 'request-reject',
                     entity: 'mat_requests', entity_id: r.id,
                     payload: { doc_no: r.doc_no, note: sabab } });
  res.json({ ok: true, status: ozi ? 'cancelled' : 'rejected' });
}));

//  ★ «HOZIR YUBORISH» — SINASH UCHUN, va kundalik ish uchun ham
//  (zavod qarori, 2026-09). Jadval kuniga bir marta yuradi, ya'ni
//  belgini endi qo'ygan odam ertalabgacha ishlaganini bila olmasdi
//  va «keldimi?» degan savol bilan qolardi. Ustiga savol kun
//  o'rtasida ham beriladi: «hozir kimga qancha qarzmiz».
//
//  Yuboradigan joy BITTA (`saldoYubor`): xabar matni jadval bilan
//  bir xil bo'lishi shart, aks holda sinab ko'rilgani ertalab
//  kelganidan boshqacha bo'lardi.
router.post('/supply-report', need('purchasing.view', 'purchasing.manage'),
  wrap(async (req, res) => {
    const n = await saldoYubor();
    if (!n) return res.status(400).json({
      error: "Ta'minot xabarlarini oladigan xodim yo'q — Xodimlar "
           + "sahifasida «Ta'minot xabarlarini oladi» katagini belgilang" });
    res.json({ ok: true, workers: n });
  }));


// ══════════════════════════════════════════════ XOM ASHYO SOTUVI
//
//  ★ ZAVOD QARORI (2026-12; izoh: sql/cash.sql, `mat_sales`). Hujjatni
//  xom ashyo ombori MUDIRI yozadi: mol javondan chiqadi, xaridorning
//  qarzi oshadi, foyda-zararda «Xom ashyo sotuvi» qatori. Xaridor —
//  mijozlar ro'yxatidan yoki shu yerning o'zida YANGI mijoz.
//
//  Tannarx — sotuv paytidagi manba omborning o'rtacha kirim narxi
//  (`v_material_flow`, ombor qiymati bilan AYNAN bir xil formula).
const ORTACHA_NARX = `
  SELECT SUM(f.qty * f.price_usd) FILTER (WHERE f.qty > 0 AND f.price_usd IS NOT NULL)
         / NULLIF(SUM(f.qty) FILTER (WHERE f.qty > 0 AND f.price_usd IS NOT NULL), 0) AS narx
    FROM v_material_flow f
   WHERE f.kind = 'warehouse' AND f.place_id = $1 AND f.material_id = $2`;

async function nextSaleNo(client) {
  //  `XS` — «Xom ashyo Sotuvi»: konver (`Q26-`), qaytarish (`QT`)
  //  raqamlaridan ajralib tursin.
  const prefix = `XS${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM mat_sales WHERE doc_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

const SOTUV_SQL = `
  SELECT x.id, x.doc_no, x.doc_on, x.ccy, x.rate, x.amount_usd, x.cost_usd,
         x.no_cost, x.note, x.status, x.created_at, x.cancel_note,
         x.customer_id, c.name AS customer, c.phone AS customer_phone,
         x.warehouse_id, w.name AS warehouse,
         cw.name AS created_by_name, xw.name AS cancelled_by_name,
         x.staff_id, st.name AS staff,
         --  Oylikdan ushlangani (bekor qilingan hujjat sanalmaydi)
         po.doc_no AS pay_doc, po.amount_usd AS pay_usd,
         to_char(po.pl_month, 'YYYY-MM') AS pay_month, pw.name AS pay_staff,
         COALESCE(i.items, '[]'::json) AS items
    FROM mat_sales x
    JOIN customers  c ON c.id = x.customer_id
    JOIN warehouses w ON w.id = x.warehouse_id
    LEFT JOIN workers cw ON cw.id = x.created_by
    LEFT JOIN workers xw ON xw.id = x.cancelled_by
    LEFT JOIN workers st ON st.id = x.staff_id
    LEFT JOIN cash_ops po ON po.id = x.pay_op_id AND po.status = 'ok'
    LEFT JOIN workers pw ON pw.id = po.staff_id
    LEFT JOIN LATERAL (
      SELECT JSON_AGG(JSON_BUILD_OBJECT(
               'material_id', mm.material_id, 'material', mt.name, 'uom', mt.uom,
               'qty', mm.qty, 'price', mm.price, 'price_usd', mm.price_usd,
               'cost_usd', mm.cost_usd,
               'amount', ROUND(mm.qty * mm.price_usd, 2)) ORDER BY mt.name) AS items
        FROM material_moves mm
        JOIN materials mt ON mt.id = mm.material_id
       WHERE mm.doc_kind = 'mat_sale' AND mm.doc_id = x.id) i ON true`;

//  Forma uchun: omborlar (zavod xom ashyo omborlari, doirada) va mijozlar
router.get('/sales/form', need(...MANAGE), wrap(async (req, res) => {
  const [wh, cu, st] = await Promise.all([
    db.query(`SELECT w.id, w.name FROM warehouses w
               WHERE w.kind = 'material' AND w.is_active AND NOT w.is_toll
                 AND ($1::int[] IS NULL
                      OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($1))
               ORDER BY w.shop_id NULLS FIRST, w.name`, [whDoira(req)]),
    db.query(`SELECT id, name, phone FROM customers WHERE active ORDER BY name`),
    db.query(`SELECT id, name FROM workers WHERE active ORDER BY name`),
  ]);
  res.json({ warehouses: wh.rows, customers: cu.rows, staff: st.rows });
}));

//  Tanlangan ombordagi qoldiq va o'rtacha narx (tannarx)
router.get('/sales/stock', need(...MANAGE), wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT s.material_id, s.material, s.uom, s.qty,
            (SELECT (${ORTACHA_NARX.replace('$1', 's.warehouse_id').replace('$2', 's.material_id')}))::numeric(16,4) AS cost
       FROM v_material_stock s
       JOIN warehouses w ON w.id = s.warehouse_id
      WHERE s.warehouse_id = $1 AND s.qty > 0
        AND ($2::int[] IS NULL OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
      ORDER BY s.material`, [Number(req.query.warehouse_id) || 0, whDoira(req)]);
  res.json({ rows });
}));

router.get('/sales', need(...MANAGE), wrap(async (req, res) => {
  const { rows } = await db.query(
    `${SOTUV_SQL}
      WHERE ($1::date IS NULL OR x.doc_on >= $1)
        AND ($2::date IS NULL OR x.doc_on <= $2)
        AND ($3::int[] IS NULL OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($3))
      ORDER BY x.doc_on DESC, x.id DESC LIMIT 500`,
    [SANA(req.query.from), SANA(req.query.to), whDoira(req)]);
  res.json({ rows });
}));

router.get('/sales/:id', need(...MANAGE), wrap(async (req, res) => {
  const r = (await db.query(`${SOTUV_SQL} WHERE x.id = $1`, [req.params.id])).rows[0];
  if (!r) return res.status(404).json({ error: 'Sotuv hujjati topilmadi' });
  res.json(r);
}));

router.post('/sales', need(...MANAGE), wrap(async (req, res) => {
  eskiSana(req, req.body.doc_on);
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: "Qator yo'q" });
  const ccy  = req.body.ccy === 'UZS' ? 'UZS' : 'USD';
  const rate = Number(req.body.rate) || null;
  if (ccy === 'UZS' && !rate)
    return res.status(400).json({ error: "So'mdagi hujjat uchun kurs kerak" });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    //  Xaridor: tanlangan mijoz yoki YANGI (nomi bilan). Nomi bor
    //  mijoz qayta ochilmaydi — o'sha mijozga yoziladi.
    //  Xaridor XODIM bo'lsa uning nomidagi mijoz ochiladi (qarz mijozda
    //  yuradi), hujjatda esa kimligi turadi — oyligidan ushlash uchun.
    let cu, staff = null;
    if (req.body.staff_id) {
      staff = (await client.query(
        `SELECT id, name, phone FROM workers WHERE id = $1 AND active`,
        [req.body.staff_id])).rows[0];
      if (!staff) throw new Error('Bunday xodim yo\'q');
      cu = (await client.query(
        `INSERT INTO customers (name, phone, note)
         VALUES ($1, $2, 'Xodim — xom ashyo xaridori')
         ON CONFLICT (lower(name)) DO UPDATE SET active = true
         RETURNING id, name`, [staff.name, trim(staff.phone)])).rows[0];
    } else if (req.body.customer_id) {
      cu = (await client.query(`SELECT id, name FROM customers WHERE id = $1`,
        [req.body.customer_id])).rows[0];
    } else {
      const nomi = trim(req.body.customer_name);
      if (!nomi) throw new Error('Xaridor tanlanmagan');
      cu = (await client.query(
        `INSERT INTO customers (name, phone, note)
         VALUES ($1, $2, 'Xom ashyo xaridori')
         ON CONFLICT (lower(name)) DO UPDATE
           SET phone = COALESCE(customers.phone, EXCLUDED.phone), active = true
         RETURNING id, name`, [nomi, trim(req.body.customer_phone)])).rows[0];
    }
    if (!cu) throw new Error('Xaridor topilmadi');

    const wh = (await client.query(
      `SELECT w.id, w.name FROM warehouses w
        WHERE w.id = $1 AND w.kind = 'material' AND w.is_active AND NOT w.is_toll
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))`,
      [req.body.warehouse_id, whDoira(req)])).rows[0];
    if (!wh) throw new Error('Ombor tanlanmagan');

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('mat_sale_no'))`);
    const doc_no = await nextSaleNo(client);
    const x = (await client.query(
      `INSERT INTO mat_sales (doc_no, customer_id, warehouse_id, doc_on, ccy, rate,
                              note, created_by, staff_id)
       VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),$5,$6,$7,$8,$9)
       RETURNING id, doc_on`,
      [doc_no, cu.id, wh.id, SANA(req.body.doc_on), ccy,
       ccy === 'UZS' ? rate : null, trim(req.body.note), req.user.id,
       staff ? staff.id : null])).rows[0];

    let n = 0;
    for (const it of items) {
      const qty = Number(it.qty), price = Number(it.price);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const mt = (await client.query(`SELECT id, name FROM materials WHERE id = $1`,
        [it.material_id])).rows[0];
      if (!mt) throw new Error('Material topilmadi');
      if (!Number.isFinite(price) || price <= 0)
        throw new Error(`«${mt.name}» — sotuv narxi yozilmagan`);
      await yetarlimi(client, wh.id, mt.id, qty, mt.name);
      const narx = (await client.query(ORTACHA_NARX, [wh.id, mt.id])).rows[0].narx;
      await client.query(
        `INSERT INTO material_moves (material_id, qty, from_kind, from_id,
                                     to_kind, to_id, moved_on, note,
                                     doc_kind, doc_id, worker_id,
                                     price, ccy, rate, cost_usd)
         VALUES ($1,$2,'warehouse',$3,'sale',$4,$5,$6,'mat_sale',$7,$8,$9,$10,$11,$12)`,
        [mt.id, qty, wh.id, cu.id, x.doc_on, trim(it.note), x.id, req.user.id,
         price, ccy, ccy === 'UZS' ? rate : null, narx]);
      n++;
    }
    if (!n) throw new Error('Birorta ham qator kiritilmadi');

    //  Jami va tannarx sarlavhada QOTADI (qarz view'lari shundan o'qiydi)
    const j = (await client.query(
      `UPDATE mat_sales x SET
          amount_usd = t.summa, cost_usd = t.tannarx, no_cost = t.narxsiz
         FROM (SELECT COALESCE(SUM(ROUND(qty * price_usd, 2)), 0) AS summa,
                      COALESCE(SUM(ROUND(qty * cost_usd, 2)), 0) AS tannarx,
                      COUNT(*) FILTER (WHERE cost_usd IS NULL)::int AS narxsiz
                 FROM material_moves
                WHERE doc_kind = 'mat_sale' AND doc_id = $1) t
        WHERE x.id = $1
       RETURNING x.amount_usd, x.cost_usd, x.no_cost`, [x.id])).rows[0];

    await audit(req, { module: 'materials', action: 'sale', entity: 'mat_sales',
                       entity_id: x.id,
                       payload: { doc_no, customer: cu.name, warehouse: wh.name,
                                  lines: n, amount_usd: j.amount_usd } }, client);
    await client.query('COMMIT');
    res.json({ id: x.id, doc_no, customer_id: cu.id, lines: n, ...j });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  ★ OYLIGIDAN USHLAB QOLISH (zavod qarori, 2026-12; izoh: sql/cash.sql,
//  `mat_sales.pay_op_id`). Tugmani ombor mudirining O'ZI bosadi. «Pul
//  olindi» va «oylik berildi» ikki yozuv EMAS: kassaga pul tegmagan,
//  shuning uchun bitta operatsiya — mijoz → oylik moddasi.
//
//  Modda so'ralmaydi: xodimga OXIRGI yozilgan oylik moddasi, u bo'lmasa
//  tsexiniki yoki guruhiniki (`expense_items.shop_id` / `staff_group`).
//
//  Summa — sotuvniki, lekin xaridorning qolgan QARZIDAN ko'p emas: bir
//  qismini kassaga naqd to'lagan bo'lsa faqat qoldig'i ushlanadi.
router.post('/sales/:id/oylikdan', need(...MANAGE), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const x = (await client.query(
      `SELECT x.*, EXISTS (SELECT 1 FROM cash_ops o
                WHERE o.id = x.pay_op_id AND o.status = 'ok') AS ushlangan
         FROM mat_sales x JOIN warehouses w ON w.id = x.warehouse_id
        WHERE x.id = $1 AND x.status = 'ok'
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
        FOR UPDATE OF x`, [Number(req.params.id) || 0, whDoira(req)])).rows[0];
    if (!x) throw new Error('Sotuv hujjati topilmadi');
    if (x.ushlangan) throw new Error('Bu sotuv oylikdan allaqachon ushlangan');

    const w = (await client.query(
      `SELECT w.id, w.name, w.staff_group, COALESCE(w.shop_id, sc.shop_id) AS shop_id
         FROM workers w LEFT JOIN sections sc ON sc.id = w.section_id
        WHERE w.id = $1 AND w.active`,
      [Number(req.body.staff_id) || x.staff_id])).rows[0];
    if (!w) throw new Error('Xodim tanlanmagan');

    //  Oy: joriy yoki o'tgan. Eskirog'i yopilgan hisobni o'zgartirardi —
    //  uni faqat administrator yozadi (`eskiSana` bilan bir xil idiom).
    const m = String(req.body.month || '').slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new Error('Oy tanlanmagan');
    const ruxsat = (await client.query(
      `SELECT $1::date BETWEEN date_trunc('month', CURRENT_DATE) - interval '1 month'
                           AND date_trunc('month', CURRENT_DATE) AS ok`, [m + '-01'])).rows[0].ok;
    if (!ruxsat && !isAdmin(req))
      throw new Error('Faqat shu oy yoki o\'tgan oy oyligidan ushlanadi');

    const item = (await client.query(
      `SELECT i.id FROM expense_items i
         LEFT JOIN LATERAL (SELECT MAX(o.id) AS oxirgi FROM cash_ops o
            WHERE o.staff_id = $1 AND o.expense_item_id = i.id AND o.status = 'ok') t ON true
        WHERE i.active AND i.needs_worker AND lower(i.name) LIKE 'oylik%'
          AND (t.oxirgi IS NOT NULL OR i.shop_id = $2 OR i.staff_group = $3)
        ORDER BY t.oxirgi DESC NULLS LAST, (i.shop_id = $2) DESC NULLS LAST, i.id
        LIMIT 1`, [w.id, w.shop_id, w.staff_group])).rows[0];
    if (!item) throw new Error(`${w.name}: oylik moddasi topilmadi — `
      + 'Xodimlar sahifasida tsexini yoki guruhini belgilang');

    //  Bir xaridorning ikki sotuvi bir vaqtda ushlansa ikkalasi ham eski
    //  qarzni ko'rmasin.
    await client.query(`SELECT 1 FROM customers WHERE id = $1 FOR UPDATE`, [x.customer_id]);
    const qarz = Number((await client.query(
      `SELECT balance FROM v_customer_sales WHERE id = $1`, [x.customer_id])).rows[0].balance);
    const usd = Math.min(Number(x.amount_usd), qarz);
    if (!(usd > 0)) throw new Error('Xaridorning qarzi yo\'q — pulini to\'lab bo\'lgan');
    const som = x.ccy === 'UZS';
    const amount = som ? Math.round(usd * Number(x.rate) * 100) / 100 : usd;

    await client.query(`SELECT pg_advisory_xact_lock(hashtext('cash_doc_no'))`);
    const op = (await client.query(
      `INSERT INTO cash_ops (doc_no, from_kind, from_id, to_kind, currency, amount, rate,
                             pl_month, expense_item_id, note, created_by, staff_id)
       VALUES ($1, 'customer', $2, 'expense', $3, $4, $5, $6::date, $7, $8, $9, $10)
       RETURNING id, doc_no, amount_usd`,
      [await kassaRaqami(client), x.customer_id, som ? 'UZS' : 'USD', amount,
       som ? x.rate : null, m + '-01', item.id,
       `Oylikdan ushlandi — xom ashyo ${x.doc_no}`, req.user.id, w.id])).rows[0];
    await client.query(
      `UPDATE mat_sales SET pay_op_id = $2, staff_id = $3 WHERE id = $1`, [x.id, op.id, w.id]);

    await audit(req, { module: 'materials', action: 'sale-payroll', entity: 'mat_sales',
                       entity_id: x.id,
                       payload: { doc_no: x.doc_no, pay_doc: op.doc_no, staff: w.name,
                                  month: m, amount_usd: op.amount_usd } }, client);
    await client.query('COMMIT');
    res.json({ ok: true, doc_no: op.doc_no, amount_usd: op.amount_usd, staff: w.name });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

//  Adashib yozilgani bekor qilinadi: mol omborga qaytadi, qarz kamayadi
router.post('/sales/:id/cancel', need(...MANAGE), wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const x = (await client.query(
      `SELECT x.id, x.doc_no, x.doc_on, x.pay_op_id FROM mat_sales x
         JOIN warehouses w ON w.id = x.warehouse_id
        WHERE x.id = $1 AND x.status = 'ok'
          AND ($2::int[] IS NULL
               OR COALESCE(w.owner_shop_id, w.shop_id, 0) = ANY($2))
        FOR UPDATE OF x`, [req.params.id, whDoira(req)])).rows[0];
    if (!x) throw new Error('Sotuv hujjati topilmadi');
    eskiSana(req, x.doc_on, "O'tgan kungi sotuvni bekor qilishni");
    await client.query(`UPDATE material_moves SET status = 'cancelled'
                         WHERE doc_kind = 'mat_sale' AND doc_id = $1`, [x.id]);
    await client.query(
      `UPDATE mat_sales SET status = 'cancelled', cancelled_by = $2,
              cancelled_at = NOW(), cancel_note = $3 WHERE id = $1`,
      [x.id, req.user.id, trim(req.body.note)]);
    //  Oyligidan ushlangani ham birga qaytadi: mol yo'q — ushlash ham yo'q
    if (x.pay_op_id) await client.query(
      `UPDATE cash_ops SET status = 'cancelled' WHERE id = $1 AND status = 'ok'`,
      [x.pay_op_id]);
    await audit(req, { module: 'materials', action: 'sale-cancel', entity: 'mat_sales',
                       entity_id: x.id, payload: { doc_no: x.doc_no } }, client);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) {
    await client.query('ROLLBACK');
    return res.status(e.status || 400).json({ error: e.message });
  } finally { client.release(); }
}));

module.exports = router;
module.exports.saldoXabari = saldoXabari;
module.exports.FURN_KERAK = FURN_KERAK;
module.exports.saldoYubor = saldoYubor;
