// ============================================================================
//  TANNARX — konver bo'yicha (zavod qarori, 2026-10)
//
//  Alohida modul emas, «Hisobotlar» ichidagi sahifa: tannarx o'zi
//  ma'lumot yaratmaydi — u xom ashyo sarfidan (keyin ish haqi va oy
//  yopishdagi umumiy harajatdan) O'QIYDI. Ikkinchi nusxa bir kun
//  manbadan ajralib ketardi.
//
//  ★ 1-BOSQICH — MATERIAL. ★ 2-BOSQICH — ISH HAQI: tsex oyligi
//  taqsimlanadi (pastda, `taqsim`). Kommunal (oy yopishda, tannarxga
//  proporsional) keyingi bosqich.
//
//  ★ RAQAM BO'YICHA, qator bo'yicha emas: konver bo'linadi va sarf
//  qaysi bo'lakda turgani tasodif (CLAUDE.md, «TANNARX QATOR BO'YICHA
//  EMAS»). Dona — konver pasportidagi «Jami yasalgan» bilan BIR XIL
//  qoida: bekor qilingani yo'q, mijozdan qaytgani ikki marta sanalmaydi.
//
//  ★ BRAK TANNARXGA KIRADI (zavod qarori, 2026-10): material
//  SARFLANGAN donaga emas, CHIQQAN (bekor qilinmagan) donaga
//  bo'linadi — brakning puli qolganlarning ustiga tushadi.
//
//  Narx — material olingan omborning O'RTACHA kirim narxi
//  (`v_material_stock` formulasi); harakat qatorida narx qotgan
//  bo'lsa (`price_usd`) o'sha ustun. Oy yopilmaguncha o'rtacha
//  yangi kirim bilan siljiydi — qotishi oy yopishning ishi.
// ============================================================================
const express = require('express');
const { db, wrap } = require('../db');
const { need } = require('../auth');

const router = express.Router();

//  Tannarx — PUL hisoboti: rahbariyat, buxgalter, ishlab chiqarish
//  boshlig'i, xom ashyo mudiri va ta'minot. Tsex boshlig'ida
//  `materials.view` bor, lekin unga ochilmaydi.
const TOLIQ = ['cash.view', 'cash.manage', 'production.manage',
               'materials.manage', 'purchasing.view'];
//  ★ TSEX BOSHLIG'I O'Z TSEXINI KO'RADI (`cost.shop`, zavod qarori
//  2026-11): stul boshlig'iga stul tannarxi. Mahsulot qaysi tsexniki —
//  `shopOfProduct` bilan BIR XIL qoida (javobgar tsex → marshrutning
//  birinchi qadami). Doira — rolning tsexi va QO'SHIMCHA tsexlari
//  (`scope_shop_ids`), ish haqi sahifasi bilan bir xil. Chegara SERVERDA.
//  ★ TSEX BOSHLIG'IGA PUL YO'Q (zavod qarori, 2026-11): u faqat xom
//  ashyo SARFINI — nechta, donaga va oldingi konver bilan farq —
//  ko'radi; narx, summa va ish haqi javobdan SERVERDA olib tashlanadi.
const HUQUQ = [...TOLIQ, 'cost.shop'];
const toliq = (req) => TOLIQ.some((p) => req.user.permissions.includes(p));
const doira = (req) => (toliq(req) ? null : (req.user.scope_shop_ids || []));
const PUL = ['summa', 'dona', 'ish_haqi', 'ish_dona', 'jami_dona', 'prev_dona', 'narxsiz',
             'furnitura', 'matras', 'umumiy'];
const MAHSULOT_TSEXI = `COALESCE(g.owner_shop_id,
  (SELECT sc.shop_id FROM v_product_route r JOIN sections sc ON sc.id = r.section_id
    WHERE r.product_id = p.id ORDER BY r.step_no LIMIT 1))`;

//  Material qatorlari — har konver raqami × material. Ikkala yo'l
//  ham shundan o'qiydi: ro'yxat (jami) va ochilgan qator (tafsilot).
const SARF = `
  ortacha AS (
    SELECT place_id, material_id,
           SUM(qty * price_usd) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL)
           / NULLIF(SUM(qty) FILTER (WHERE qty > 0 AND price_usd IS NOT NULL), 0)
             AS price
      FROM v_material_flow WHERE kind = 'warehouse'
     GROUP BY place_id, material_id),
  sarf AS (
    SELECT u.conveyor_no, mv.material_id,
           SUM(mv.qty) AS qty,
           SUM(mv.qty * COALESCE(mv.price_usd, o.price)) AS summa,
           COUNT(*) FILTER (WHERE COALESCE(mv.price_usd, o.price) IS NULL)::int
             AS narxsiz
      FROM material_moves mv
      JOIN production_units u ON u.id = mv.to_id
      LEFT JOIN ortacha o ON o.place_id = mv.from_id
                         AND o.material_id = mv.material_id
                         AND mv.from_kind = 'warehouse'
     WHERE mv.to_kind = 'unit' AND mv.status = 'ok'
     GROUP BY u.conveyor_no, mv.material_id),
  --  ★ FURNITURA — yuk xatiga MAHSULOT bo'yicha yoziladi (izoh:
  --  modules/materials.js, FURN_KERAK) va konverga shu buyurtmada shu
  --  mahsulotdan chiqqan donaga bo'linadi — konver pasporti bilan BIR
  --  XIL bog'lanish (order_no + product_id).
  fmv AS (
    SELECT o.order_no, mv.product_id, mv.material_id,
           SUM(mv.qty) AS qty,
           SUM(mv.qty * COALESCE(mv.price_usd, a.price)) AS summa
      FROM material_moves mv
      JOIN orders o ON o.id = mv.to_id AND o.status = 'shipped'
      LEFT JOIN ortacha a ON a.place_id = mv.from_id
                         AND a.material_id = mv.material_id
     WHERE mv.to_kind = 'order' AND mv.status = 'ok'
     GROUP BY 1, 2, 3),
  fsoni AS (
    SELECT order_no, product_id, SUM(qty) AS soni
      FROM production_units
     WHERE status = 'shipped' AND order_no IS NOT NULL
     GROUP BY 1, 2),
  furn AS (
    SELECT u.conveyor_no, f.material_id,
           SUM(f.qty * u.qty / NULLIF(fs.soni, 0)) AS qty,
           SUM(f.summa * u.qty / NULLIF(fs.soni, 0)) AS summa
      FROM production_units u
      JOIN fmv f    ON f.order_no = u.order_no AND f.product_id = u.product_id
      JOIN fsoni fs ON fs.order_no = u.order_no AND fs.product_id = u.product_id
     WHERE u.status = 'shipped'
     GROUP BY 1, 2),
  fjam AS (
    SELECT conveyor_no, SUM(summa) AS summa FROM furn GROUP BY conveyor_no),
  konv AS (
    SELECT u.conveyor_no,
           (array_agg(u.product_id ORDER BY u.id))[1] AS product_id,
           COALESCE(SUM(CASE WHEN u.status = 'shipped'
                             THEN u.qty - COALESCE(u.returned_qty, 0)
                             ELSE u.qty END)
                    FILTER (WHERE u.status <> 'cancelled'), 0)::int AS soni,
           --  ★ MATRAS — sotib olingan mahsulotning tannarxi (buy_price,
           --  dollarda): material ham, ish haqi ham yo'q.
           SUM((CASE WHEN u.status = 'shipped'
                     THEN u.qty - COALESCE(u.returned_qty, 0) ELSE u.qty END)
               * u.buy_price)
             FILTER (WHERE u.status <> 'cancelled' AND u.buy_price IS NOT NULL) AS matras,
           MAX(u.buy_price) AS buy_price,
           --  ★ KONVER TO'LIQ KIRGANDA «KIRGAN» (zavod qarori, 2026-12).
           --  Bir bo'lagi omborga kirib, qolgani hali tsexda bo'lsa
           --  konver «yo'lda» turadi: aks holda u birinchi bo'lak
           --  kirgan o'tgan oyning ro'yxatida qolib, joriy oyda umuman
           --  ko'rinmasdi (K26-145). To'liq kirgach — OXIRGI bo'lak
           --  kirgan kun bilan, tannarxi o'shanda tugaydi.
           CASE WHEN bool_or(u.status = 'production') THEN NULL
                ELSE MAX(u.fg_on) FILTER (WHERE u.status <> 'cancelled')
           END AS kirgan,
           MIN(u.started_on) AS boshlangan,
           bool_or(u.status = 'production') AS yolda,
           bool_and(u.is_opening) AS opening
      FROM production_units u
     GROUP BY u.conveyor_no),
  jam AS (
    SELECT conveyor_no, SUM(summa) AS summa, SUM(narxsiz)::int AS narxsiz,
           COUNT(*)::int AS nom
      FROM sarf GROUP BY conveyor_no),
  k AS (
    SELECT konv.*, jam.summa, COALESCE(jam.narxsiz, 0) AS narxsiz,
           COALESCE(jam.nom, 0) AS nom,
           jam.summa / NULLIF(konv.soni, 0) AS dona
      FROM konv LEFT JOIN jam USING (conveyor_no)),
  --  ★ ISH HAQI — TSEX OYLIGI TAQSIMLANADI (zavod qarori, 2026-11).
  --  Ishbay yo'q joyda tsexning oy oyligi (kassadagi «Oylik korpus»,
  --  moddaning tsexi — expense_items.shop_id, foyda-zarar oyi
  --  bo'yicha) o'sha oyda TSEXDAN CHIQQAN konverlarga bo'linadi —
  --  tsex ekranidagi «oy boshidan beri chiqarildi» bilan BIR XIL
  --  qoida: boshqa tsexga o'tdi yoki T/M omborga topshirildi.
  --  Ulush — chiqqan dona × donaning material tannarxi (kommunal
  --  bilan bir xil asos); shu oyda hech kimda sarf bo'lmasa — dona.
  chiqish AS (
    SELECT f.shop_id, date_trunc('month', mv.moved_on)::date AS oy,
           u.conveyor_no, SUM(mv.qty)::numeric AS qty
      FROM unit_moves mv
      JOIN sections f ON f.id = mv.from_section_id
      JOIN sections t ON t.id = mv.section_id
      JOIN production_units u ON u.id = mv.unit_id
     WHERE f.shop_id <> t.shop_id AND u.status <> 'cancelled'
     GROUP BY 1, 2, 3
    UNION ALL
    SELECT s.shop_id, date_trunc('month', u.fg_on)::date, u.conveyor_no,
           SUM(u.qty)::numeric
      FROM production_units u
      JOIN sections s ON s.id = u.current_section_id
     WHERE u.fg_on IS NOT NULL AND u.status <> 'cancelled' AND NOT u.is_opening
     GROUP BY 1, 2, 3),
  oylik AS (
    SELECT ei.shop_id,
           COALESCE(c.pl_month, date_trunc('month', c.op_date))::date AS oy,
           SUM(c.amount_usd) AS summa
      FROM cash_ops c JOIN expense_items ei ON ei.id = c.expense_item_id
     WHERE c.status = 'ok' AND ei.group_code = 'MAOSH' AND ei.shop_id IS NOT NULL
     GROUP BY 1, 2),
  --  ★ ISHBAY — KONVERGA TO'G'RIDAN-TO'G'RI (zavod qarori, 2026-11).
  --  Stulda ish dona bilan to'lanadi va har yozuv o'z konverini
  --  biladi (piece_work.conveyor_no): taqsimlash shart emas va oylik
  --  kassadan berilishini kutmaydi — konver bo'limdan o'tgan kuniyoq
  --  tannarxga tushadi. Kassadagi «Oylik stul» ichida o'sha ishbay
  --  ham bor, shuning uchun tsex-oy bo'yicha undan AYIRILADI va
  --  faqat QOLGANI (boshliq, ishbaysiz bo'limlar) eskicha
  --  taqsimlanadi — bitta pul ikki marta sanalmaydi.
  ishbay AS (
    SELECT s.shop_id, date_trunc('month', p.work_date)::date AS oy,
           p.conveyor_no, SUM(p.amount) AS summa
      FROM piece_work p JOIN sections s ON s.id = p.section_id
     GROUP BY 1, 2, 3),
  qolgan AS (
    SELECT ol.shop_id, ol.oy,
           GREATEST(ol.summa - COALESCE(
             (SELECT SUM(i.summa) FROM ishbay i
               WHERE i.shop_id = ol.shop_id AND i.oy = ol.oy), 0), 0) AS summa
      FROM oylik ol),
  vazn AS (
    SELECT ch.shop_id, ch.oy, ch.conveyor_no, ch.qty,
           ch.qty * COALESCE(k.dona, 0) AS w
      FROM chiqish ch LEFT JOIN k USING (conveyor_no)),
  taqsim AS (
    SELECT v.conveyor_no, v.shop_id, v.oy, 'oylik' AS tur,
           ol.summa * CASE WHEN t.w > 0 THEN v.w / t.w
                           ELSE v.qty / NULLIF(t.q, 0) END AS summa
      FROM vazn v
      JOIN (SELECT shop_id, oy, SUM(w) AS w, SUM(qty) AS q
              FROM vazn GROUP BY 1, 2) t USING (shop_id, oy)
      JOIN qolgan ol USING (shop_id, oy)
     WHERE ol.summa > 0
    UNION ALL
    SELECT conveyor_no, shop_id, oy, 'ishbay', summa FROM ishbay),
  ish AS (
    SELECT conveyor_no, SUM(summa) AS summa FROM taqsim GROUP BY conveyor_no),
  --  ★ UMUMIY TANNARX = xom ashyo + furnitura + matras + ish haqi
  --  (zavod qarori, 2026-11).
  tam AS (
    SELECT k.*, fjam.summa AS furnitura, ish.summa AS ish_haqi,
           NULLIF(COALESCE(k.summa, 0) + COALESCE(fjam.summa, 0)
                  + COALESCE(k.matras, 0) + COALESCE(ish.summa, 0), 0) AS umumiy
      FROM k
      LEFT JOIN fjam USING (conveyor_no)
      LEFT JOIN ish  USING (conveyor_no)),
  --  Oldingi konver — SHU mahsulotning, tannarxi bor, omborga oldin
  --  kirgani; solishtirish UMUMIY donaga bo'yicha. Tannarxsiz konver
  --  olinmaydi: nol bilan solishtirish «+100%» degan yolg'on berardi.
  oldin AS (
    SELECT conveyor_no,
           LAG(conveyor_no) OVER w AS prev_no,
           LAG(umumiy / NULLIF(soni, 0)) OVER w AS prev_dona
      FROM tam
     WHERE umumiy IS NOT NULL
    WINDOW w AS (PARTITION BY product_id
                 ORDER BY kirgan NULLS LAST, boshlangan NULLS LAST, conveyor_no))`;

//  Ro'yxat — omborga KIRGAN kuni bo'yicha, ketma-ket. Ishlab
//  chiqarishdagi konver (`yolda=1`) ham qo'shilishi mumkin: uning
//  sarfi hali to'liq emas va ekran buni yozib turadi.
router.get('/', need(...HUQUQ), wrap(async (req, res) => {
  const from = req.query.from || null, to = req.query.to || null;
  const yolda = req.query.yolda === '1';
  const { rows } = await db.query(
    `WITH ${SARF}
     SELECT k.conveyor_no, k.soni, k.kirgan, k.boshlangan, k.yolda,
            k.summa::NUMERIC(16,2) AS summa, k.dona::NUMERIC(16,2) AS dona,
            k.narxsiz, k.nom,
            k.furnitura::NUMERIC(16,2) AS furnitura,
            k.matras::NUMERIC(16,2) AS matras,
            k.ish_haqi::NUMERIC(16,2) AS ish_haqi,
            (k.ish_haqi / NULLIF(k.soni, 0))::NUMERIC(16,2) AS ish_dona,
            k.umumiy::NUMERIC(16,2) AS umumiy,
            (k.umumiy / NULLIF(k.soni, 0))::NUMERIC(16,2) AS jami_dona,
            o.prev_no, o.prev_dona::NUMERIC(16,2) AS prev_dona,
            p.id AS product_id, p.name AS product, g.name AS product_type, g.uom
       FROM tam k
       JOIN products p ON p.id = k.product_id
       LEFT JOIN product_groups g ON g.id = p.group_id
       LEFT JOIN oldin o ON o.conveyor_no = k.conveyor_no
      --  Marshrutsiz mahsulot faqat sotib olingan bo'lsa (matras).
      WHERE (p.route_template_id IS NOT NULL OR k.matras IS NOT NULL)
        AND NOT k.opening AND k.soni > 0
        AND (  (k.kirgan IS NOT NULL
                AND ($1::date IS NULL OR k.kirgan >= $1)
                AND ($2::date IS NULL OR k.kirgan <= $2))
            OR ($3 AND k.kirgan IS NULL))
        AND ($4::int[] IS NULL OR ${MAHSULOT_TSEXI} = ANY($4))
      ORDER BY k.kirgan NULLS LAST, k.boshlangan NULLS LAST, k.conveyor_no`,
    [from, to, yolda, doira(req)]);
  if (!toliq(req)) {
    for (const r of rows) {
      r.sarf = r.nom > 0;
      for (const k of PUL) delete r[k];
    }
    return res.json({ rows, pulsiz: true });
  }
  res.json({ rows });
}));

//  Ochilgan qator — material bo'yicha, OLDINGI konver bilan yonma-yon:
//  «nega 1 $ oshdi» degan savolga javob shu yerda — qaysi material
//  ko'p ketgan yoki qimmatlashgan.
router.get('/:no', need(...HUQUQ), wrap(async (req, res) => {
  const no = String(req.params.no || '').trim();
  const { rows: [k] } = await db.query(
    `WITH ${SARF}
     SELECT k.conveyor_no, k.soni, o.prev_no,
            (SELECT soni FROM k k2 WHERE k2.conveyor_no = o.prev_no) AS prev_soni
       FROM k LEFT JOIN oldin o USING (conveyor_no)
      WHERE k.conveyor_no = $1`, [no]);
  if (!k) return res.status(404).json({ error: 'Konver topilmadi' });
  const sh = doira(req);
  if (sh) {
    const { rows: [t] } = await db.query(
      `SELECT ${MAHSULOT_TSEXI} AS shop_id
         FROM production_units u JOIN products p ON p.id = u.product_id
         LEFT JOIN product_groups g ON g.id = p.group_id
        WHERE u.conveyor_no = $1 LIMIT 1`, [no]);
    if (!t || !sh.includes(t.shop_id)) {
      return res.status(403).json({ error: 'Bu konver sizning tsexingizniki emas' });
    }
  }
  const { rows } = await db.query(
    `WITH ${SARF}
     SELECT s.conveyor_no, s.material_id, m.name AS material, m.code, m.uom,
            s.qty::NUMERIC(14,3) AS qty, s.summa::NUMERIC(16,2) AS summa,
            s.narxsiz
       FROM sarf s JOIN materials m ON m.id = s.material_id
      WHERE s.conveyor_no = ANY($1)
      ORDER BY s.summa DESC NULLS LAST, m.name`,
    [[k.conveyor_no, k.prev_no].filter(Boolean)]);
  const bu = rows.filter((r) => r.conveyor_no === k.conveyor_no);
  const ol = new Map(rows.filter((r) => r.conveyor_no === k.prev_no)
    .map((r) => [r.material_id, r]));
  const dona = (v, n) => (v == null || !n ? null : Number(v) / n);
  const out = bu.map((r) => {
    const p = ol.get(r.material_id);
    ol.delete(r.material_id);
    return { material: r.material, code: r.code, uom: r.uom, narxsiz: r.narxsiz,
             qty: dona(r.qty, k.soni), summa: dona(r.summa, k.soni),
             prev_qty: p ? dona(p.qty, k.prev_soni) : null,
             prev_summa: p ? dona(p.summa, k.prev_soni) : null };
  });
  //  Oldingisida bo'lib, bunisida YO'Q material ham yoziladi —
  //  tannarx kamaygan bo'lsa sababi ko'pincha shu (sarf yozilmagan).
  for (const p of ol.values()) out.push({ material: p.material, code: p.code,
    uom: p.uom, qty: null, summa: null,
    prev_qty: dona(p.qty, k.prev_soni), prev_summa: dona(p.summa, k.prev_soni) });
  //  Ish haqi qayerdan kelgani — tsex va oy bo'yicha: «bu 40 $ qaysi
  //  oylikdan» degan savolga javob.
  const { rows: ish } = await db.query(
    `WITH ${SARF}
     SELECT sh.name AS shop, to_char(t.oy, 'YYYY-MM') AS oy, t.tur,
            t.summa::NUMERIC(16,2) AS summa
       FROM taqsim t JOIN shops sh ON sh.id = t.shop_id
      WHERE t.conveyor_no = $1 AND t.summa IS NOT NULL
      ORDER BY t.oy, sh.name, t.tur`, [k.conveyor_no]);
  //  ★ ISHBAY — QAYSI ISHGA NECHA PULDAN (zavod qarori, 2026-11).
  //  «Nega bu konverda ish haqi boshqa» degan savolning javobi: marshrut
  //  bo'yicha narxi bor har bo'lim, uning bir dona narxi, «Kim bajardi?»
  //  da yozilgan dona va summa — shu konver va oldingisi yonma-yon.
  //  Yozilmagan bo'lim ham qatorda turadi: farq ko'pincha shundan.
  const { rows: ib } = await db.query(
    `WITH pr AS (
       SELECT DISTINCT ON (u.conveyor_no) u.conveyor_no, u.product_id
         FROM production_units u WHERE u.conveyor_no = ANY($1)
        ORDER BY u.conveyor_no, u.id),
     yol AS (
       SELECT r.section_id, MIN(r.step_no) AS step
         FROM pr JOIN v_product_route r ON r.product_id = pr.product_id
        GROUP BY r.section_id),
     pw AS (
       SELECT conveyor_no, section_id, SUM(qty)::int AS qty, SUM(amount) AS summa
         FROM piece_work WHERE conveyor_no = ANY($1) AND kind = 'bolim'
        GROUP BY 1, 2)
     SELECT s.id AS section_id, s.name AS section,
            --  Model narxi bo'limnikidan ustun (izoh: sql/cash.sql)
            COALESCE((SELECT ppr.rate FROM product_piece_rates ppr
                        JOIN pr ON pr.product_id = ppr.product_id
                       WHERE pr.conveyor_no = $2 AND ppr.section_id = s.id),
                     s.piece_rate) AS rate,
            yol.step, pw.conveyor_no, pw.qty, pw.summa::NUMERIC(14,2) AS summa
       FROM sections s
       LEFT JOIN yol ON yol.section_id = s.id
       LEFT JOIN pw ON pw.section_id = s.id
      WHERE pw.section_id IS NOT NULL
         OR (yol.section_id IS NOT NULL AND COALESCE(s.piece_rate, 0) > 0)
      ORDER BY yol.step NULLS LAST, s.name`,
    [[k.conveyor_no, k.prev_no].filter(Boolean), k.conveyor_no]);
  const ishbay = new Map();
  for (const r of ib) {
    const x = ishbay.get(r.section_id) || ishbay.set(r.section_id,
      { section: r.section, rate: r.rate == null ? null : Number(r.rate),
        qty: 0, summa: 0, prev_qty: 0, prev_summa: 0 }).get(r.section_id);
    if (r.conveyor_no === k.conveyor_no) { x.qty += r.qty; x.summa += Number(r.summa); }
    else if (r.conveyor_no === k.prev_no) { x.prev_qty += r.qty; x.prev_summa += Number(r.summa); }
  }
  //  ★ TSEX BOSHLIG'I — T/M omborga kirgan har donadan (izoh:
  //  sql/cash.sql, `shops.head_*`): bo'lim emas, alohida qator.
  const { rows: bosh } = await db.query(
    `SELECT conveyor_no, SUM(qty)::int AS qty, SUM(amount)::numeric(14,2) AS summa,
            MAX(rate) AS rate
       FROM piece_work WHERE conveyor_no = ANY($1) AND kind = 'boshliq'
      GROUP BY 1`, [[k.conveyor_no, k.prev_no].filter(Boolean)]);
  if (bosh.length) {
    const x = { section: "Tsex boshlig'i — T/M omborga", rate: null,
                qty: 0, summa: 0, prev_qty: 0, prev_summa: 0 };
    for (const r of bosh) {
      if (r.conveyor_no === k.conveyor_no) {
        x.qty += r.qty; x.summa += Number(r.summa); x.rate = Number(r.rate);
      } else { x.prev_qty += r.qty; x.prev_summa += Number(r.summa); }
    }
    ishbay.set('boshliq', x);
  }
  //  ★ TAFSILOT — TO'RT BO'LIM, har birida nomi · soni · narxi ·
  //  summasi (zavod qarori, 2026-11): «bu 700 $ qayerdan» degan savolga
  //  konverning JAMI raqami bilan javob.
  const { rows: xf } = await db.query(
    `WITH ${SARF}
     SELECT 'xom' AS tur, m.name, m.code, m.uom, s.qty, s.summa, s.narxsiz
       FROM sarf s JOIN materials m ON m.id = s.material_id
      WHERE s.conveyor_no = $1
     UNION ALL
     SELECT 'furn', m.name, m.code, m.uom, f.qty, f.summa, 0
       FROM furn f JOIN materials m ON m.id = f.material_id
      WHERE f.conveyor_no = $1
     UNION ALL
     SELECT 'matras', p.name, NULL, g.uom, k.soni, k.matras, 0
       FROM k JOIN products p ON p.id = k.product_id
       LEFT JOIN product_groups g ON g.id = p.group_id
      WHERE k.conveyor_no = $1 AND k.matras IS NOT NULL
     ORDER BY 1, 6 DESC NULLS LAST, 2`, [k.conveyor_no]);
  const qism = (t) => xf.filter((r) => r.tur === t).map((r) => {
    const qty = Number(r.qty), summa = r.summa == null ? null : Number(r.summa);
    return { name: r.name, code: r.code, uom: r.uom, qty,
             price: summa != null && qty ? summa / qty : null, summa,
             narxsiz: r.narxsiz };
  });
  if (!toliq(req)) {
    for (const r of out) { delete r.summa; delete r.prev_summa; delete r.narxsiz; }
    return res.json({ conveyor_no: k.conveyor_no, soni: k.soni, prev_no: k.prev_no,
                      prev_soni: k.prev_soni, rows: out, pulsiz: true });
  }
  res.json({ conveyor_no: k.conveyor_no, soni: k.soni, prev_no: k.prev_no,
             prev_soni: k.prev_soni, rows: out, ish, ishbay: [...ishbay.values()],
             xom: qism('xom'), furn: qism('furn'), matras: qism('matras') });
}));

module.exports = router;
