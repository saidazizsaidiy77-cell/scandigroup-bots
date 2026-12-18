-- ═══════════════════════════════════════════════════════ SAVDO KPI
--
--  ★ NOMLAR `sales_kpi_*`, va bu ATAYLAB. Loyihada ALLAQACHON
--  `kpi_targets` bor (`sql/cash.sql`, `modules/kpi.js`) va u BOSHQA
--  narsa: zavodning BO'LIM rejasi — «ishlab chiqarish bu oyda qancha
--  qildi». Bu yerdagisi esa savdo XODIMINING shaxsiy KPI si:
--  og'irlik, turkum va bonus shkalasi bilan.
--
--  Ikkalasi bitta nomda bo'lsa migratsiya yiqilardi va 1-qoida
--  bo'yicha SAYT UMUMAN KO'TARILMASDI. Shuning uchun prefiks:
--  «savdo KPI si» ekani nomning o'zidan ko'rinib tursin.
--
--  ★ KPI UCHTA NARSADAN YIG'ILADI (zavod qarori, 2026-10). Savdo
--  xodimining oylik natijasi bitta raqam emas: u bir nechta
--  ko'rsatkichdan, har biri o'z OG'IRLIGI bilan qo'shiladi.
--
--    Bajarilish    = Fakt / Reja
--    KPIga ta'siri = Bajarilish × Og'irlik
--    UMUMIY KPI    = ta'sirlarning yig'indisi
--
--  Og'irliklar yig'indisi 1,00 bo'lishi kerak — aks holda UMUMIY KPI
--  o'z ma'nosini yo'qotadi (0,9 bo'lsa hech kim 100% ga yetolmaydi,
--  1,1 bo'lsa hammasini bajargan odam 110% oladi). Tekshiruv
--  serverda: reja saqlanayotganda aytiladi.
--
--  ★ KO'RSATKICHLAR RO'YXATI BAZADA, kodda emas (4-qoida). Zavod
--  hozir uchtasini ishlatadi, ertaga to'rtinchisini qo'shadi —
--  «Qarzdorlik» va «Yangi mijoz» qatorlari shu sababdan hoziroq
--  yoziladi, lekin O'CHIQ (`active = false`): ro'yxatda turgani
--  bilan hisobga tushmaydi.

CREATE TABLE IF NOT EXISTS sales_kpi_indicators (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  --  O'lchov birligi: pul (`usd`) yoki dona (`ta`). Ekran raqamni
  --  shunga qarab yozadi — AKB ni dollar qilib ko'rsatish yolg'on
  --  bo'lardi.
  unit TEXT NOT NULL DEFAULT 'usd' CHECK (unit IN ('usd', 'ta')),
  --  ★ SEGMENT KO'RSATKICHI ICHIDA TURKUMLAR BOR va ular ALOHIDA
  --  ko'rsatkich EMAS: og'irlikni ota qator ko'taradi, to'rttasi esa
  --  uning tafsiloti. Teskarisi qilinsa og'irliklar yig'indisi
  --  buzilardi va bitta savdo ikki marta sanalardi.
  by_category BOOLEAN NOT NULL DEFAULT false,
  --  Standart og'irlik — yangi oyga reja qo'yilganda shu tushadi.
  --  Haqiqiy og'irlik REJADA turadi: bir xodimga tushum muhimroq,
  --  boshqasiga mijozlar bazasi.
  default_weight NUMERIC(5,4) NOT NULL DEFAULT 0,
  sort   INT     NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true
);

INSERT INTO sales_kpi_indicators (code, name, unit, by_category, default_weight, sort, active)
VALUES
  ('TUSHUM',  'Tushum',                 'usd', false, 0.70, 1, true),
  ('AKB',     'AKB',                    'ta',  false, 0.15, 2, true),
  ('SEGMENT', 'Segment bo''yicha savdo','usd', true,  0.15, 3, true),
  --  Hali ishlatilmaydi — zavod qo'shganda `active` yoqiladi.
  ('QARZ',    'Muddati o''tgan qarz',   'usd', false, 0.00, 4, false),
  ('YANGI',   'Yangi mijoz',            'ta',  false, 0.00, 5, false),
  ('DONA',    'Turkum bo''yicha savdo, dona', 'ta', true, 0.00, 4, true)
ON CONFLICT (code) DO NOTHING;

--  ★ KPI OG'IRLIKSIZ — TURKUM BO'YICHA SUMMA VA DONA (zavod qarori,
--  2026-10). Savdo xodimlari ko'paydi va reja endi har TURKUM uchun
--  ikki raqam bilan qo'yiladi: qancha dollarlik va nechta dona.
--  Tushum (kassa) va AKB ko'rsatkich sifatida olib tashlandi,
--  og'irlik ham: UMUMIY KPI = turkumlar bo'yicha jami summa fakti ÷
--  jami summa rejasi (`modules/sales.js`, `GET /kpi`). Dona har
--  turkumda alohida ko'rinadi, lekin umumiy foizga kirmaydi — stul
--  DONA, penal KOMPLEKT va ularni qo'shib bo'lmaydi.
--
--  Bir martalik: keyin saytdan (yoki bazadan) qaytarib yoqilgani
--  keyingi deploy'da o'chirilmasin. TUSHUM fakti view'da QOLADI —
--  bonus bazasi baribir tushgan pul.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'kpi-ogirliksiz') THEN
    UPDATE sales_kpi_indicators SET active = false WHERE code IN ('TUSHUM', 'AKB');
    UPDATE sales_kpi_indicators
       SET name = 'Turkum bo''yicha savdo, $', default_weight = 0
     WHERE code = 'SEGMENT';
    INSERT INTO migration_flags (key) VALUES ('kpi-ogirliksiz');
  END IF;
END $$;

--  ★ REJA XODIM VA OY BO'YICHA. Kim kimga qo'yishi huquqdan chiqadi
--  (`sales.kpi`), kodda ism yozilmaydi (4-qoida): direktor va
--  administrator savdo bo'lim boshlig'iga, boshliq esa o'z
--  menejerlariga.
CREATE TABLE IF NOT EXISTS sales_kpi_targets (
  id        SERIAL PRIMARY KEY,
  worker_id INT  NOT NULL REFERENCES workers(id),
  --  Oyning BIRINCHI kuni: reja oylik va uni kun bilan saqlash
  --  «qaysi kunniki» degan savolni ochiq qoldirardi.
  mon       DATE NOT NULL,
  indicator TEXT NOT NULL REFERENCES sales_kpi_indicators(code),
  --  Turkum FAQAT `by_category` ko'rsatkichida to'ladi; ota qatorda
  --  bo'sh qoladi va og'irlik aynan o'sha qatorda turadi.
  category  TEXT REFERENCES sales_categories(code),
  plan      NUMERIC(16,2) NOT NULL CHECK (plan >= 0),
  weight    NUMERIC(5,4)  CHECK (weight IS NULL OR (weight >= 0 AND weight <= 1)),
  set_by    INT REFERENCES workers(id),
  set_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

--  `category` NULL bo'lgani ham TAKRORLANMASIN: Postgres'da NULL lar
--  bir-biriga teng emas, ya'ni oddiy UNIQUE ikkita ota qatorni o'tkazib
--  yuborardi va og'irlik ikki marta sanalardi.
--  COALESCE indeks IFODASI bo'lgani uchun QO'SHIMCHA qavs talab
--  qiladi: oddiy funksiya chaqiruvi emas va qavssiz Postgres uni
--  ustun nomi deb o'qiydi («column category does not exist»).
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_kpi_targets_uniq
  ON sales_kpi_targets (worker_id, mon, indicator, (COALESCE(category, '')));
CREATE INDEX IF NOT EXISTS idx_sales_kpi_targets_mon ON sales_kpi_targets (mon);

--  ★ BONUS SHKALASI BAZADA (zavod qarori, 2026-10):
--
--    KPI < 50%       faqat fiksa oylik
--    50 – 79,99%     tushgan pulning 0,75%
--    80% va yuqori   tushgan pulning 1%
--
--  Bosqich qo'shish yoki stavkani o'zgartirish — bitta qator, kodga
--  tegilmaydi. Qator KPI ning QUYI chegarasi bilan yoziladi: hisob
--  «shu foizdan katta yoki teng bo'lgan eng yuqori bosqich» ni
--  oladi, ya'ni oraliqlar orasida teshik qolmaydi.
CREATE TABLE IF NOT EXISTS sales_kpi_bands (
  from_pct NUMERIC(6,2) PRIMARY KEY CHECK (from_pct >= 0),
  rate_pct NUMERIC(6,4) NOT NULL CHECK (rate_pct >= 0)
);

INSERT INTO sales_kpi_bands (from_pct, rate_pct) VALUES
  (0,  0),
  (50, 0.75),
  (80, 1)
ON CONFLICT (from_pct) DO NOTHING;

--  ★ IKKI SHKALA — SAVDODAN VA TUSHUMDAN (zavod qarori, 2026-11).
--  Bitta shkala ikki xil bazaga to'g'ri kelmaydi: pul tushumidan
--  bonus oladigan xodimning stavkasi savdodan oladigan menejernikidan
--  boshqa. Shuning uchun shkala BAZA bo'yicha (`baza`):
--
--    bajarilish      savdodan    tushumdan
--    < 50%           0           0
--    50 – 74,99%     0,25%       0,4%
--    75 – 99,99%     0,375%      0,6%
--    100% va ortiq   0,5%        0,8%
--
--  Eski `sales_kpi_bands` (bitta shkala) o'qilmaydi, lekin
--  o'chirilmaydi: jadval tarixda turadi. Raqamlar BAZADA, kodda emas
--  (4-qoida) — `ON CONFLICT DO NOTHING`, ya'ni saytdan (bazadan)
--  o'zgartirilgan stavka keyingi deploy'da qaytmaydi.
CREATE TABLE IF NOT EXISTS sales_kpi_scale (
  baza     TEXT NOT NULL CHECK (baza IN ('savdo', 'tushum')),
  from_pct NUMERIC(6,2) NOT NULL CHECK (from_pct >= 0),
  rate_pct NUMERIC(6,4) NOT NULL CHECK (rate_pct >= 0),
  PRIMARY KEY (baza, from_pct)
);

INSERT INTO sales_kpi_scale (baza, from_pct, rate_pct) VALUES
  ('savdo',  0,   0), ('savdo',  50, 0.25), ('savdo',  75, 0.375), ('savdo',  100, 0.5),
  ('tushum', 0,   0), ('tushum', 50, 0.4),  ('tushum', 75, 0.6),   ('tushum', 100, 0.8)
ON CONFLICT (baza, from_pct) DO NOTHING;

--  ★ IKKINCHI REJA — «BOSHQA SAVDO» (`YORDAM`, zavod qarori 2026-11).
--  Turkum menejeri (korpus — Bahrom, stol-stul — Aziz) o'z mijozlaridan
--  tashqari showroom, SMM va eksport savdosiga ham yordam beradi:
--  turkumning umumiy rejasi ikkiga bo'linadi — o'ziniki va QOLGANI.
--  Fakt — o'sha turkumda BUTUN zavodning savdosi minus o'zining
--  savdosi (`modules/sales.js`, `GET /kpi`), ya'ni ikkala reja bitta
--  savdoni ikki marta sanamaydi. Har reja ALOHIDA baholanadi va bonus
--  ikkalasidan qo'shiladi.
INSERT INTO sales_kpi_indicators (code, name, unit, by_category, default_weight, sort, active)
VALUES ('YORDAM', 'Boshqa savdo (showroom, SMM, eksport), $', 'usd', true, 0, 6, true)
ON CONFLICT (code) DO NOTHING;

-- ───────────────────────────────────────────────────────── FAKT
--
--  ★ UCHALA RAQAM HAM MIJOZNING MENEJERIGA yoziladi
--  (`customers.manager_id`), pulni qo'lida kim olib kelganiga
--  qaramay. Zavodda inkassator bor va u HAMMA mijozdan yig'adi —
--  to'lovni olgan odamga yozsak butun bo'limning tushumi bitta
--  odamga tushib ketardi.
--
--  ★ TUSHUM — PUL, SEGMENT esa YUK XATI, va ular TENG EMAS. Mahsulot
--  chiqdi-yu puli kelmadi, yoki teskarisi: oldindan to'lov. Ikkala
--  raqam ham to'g'ri, faqat boshqa savolga javob beradi. Shuning
--  uchun ular alohida ko'rsatkich va alohida og'irlik bilan turadi.
--
--  Turkum GURUHDAN o'qiladi (`sales_category`): penal va kamod
--  ikkita guruh, bitta turkum (izoh: sql/catalog-groups.sql).
-- ────────────────────────────────────────── KIM KIMNING QO'L OSTIDA
--
--  ★ BOSHLIQNING KPI SI — QO'L OSTIDAGILARNING YIG'INDISI (zavod
--  qarori, 2026-10). Savdo bo'lim boshlig'i o'z qo'li bilan mijoz
--  yuritmaydi: direktor UNGA reja qo'yadi, u esa o'z menejerlariga
--  qo'yadi va ularning natijasi orqali o'z rejasini bajaradi.
--
--  Ilgari fakt QAT'IY `customers.manager_id` dan yurardi, ya'ni
--  boshliqning varag'ida hamma raqam NOL bo'lib turardi — unga reja
--  qo'yish mumkin edi-yu, bajarilishi hech qachon ko'rinmasdi.
--
--  Bog'lanish BAZADA, rolda emas (4-qoida): zavodda ertaga ikkinchi
--  bo'lim boshlig'i paydo bo'lsa yoki menejer boshqasiga o'tsa bitta
--  katakcha ko'chadi. Rol buni ajrata olmaydi — `savdo_boshliq`
--  rolining O'ZI kimning qo'l ostida kim turganini aytmaydi.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS sales_head_id INT
  REFERENCES workers(id);

--  O'ZINI O'ZIGA biriktirib bo'lmaydi: halqa hosil bo'lardi va
--  boshliqning savdosi o'ziga ikki marta qo'shilardi.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'workers_sales_head_not_self') THEN
    ALTER TABLE workers ADD CONSTRAINT workers_sales_head_not_self
      CHECK (sales_head_id IS NULL OR sales_head_id <> id);
  END IF;
END $$;

--  ★ BONUS BAZASI XODIMDA (zavod qarori, 2026-10): menejerlarga
--  SAVDODAN (chiqib ketgan mahsulot, rejasi bor turkumlar bo'yicha),
--  belgilangan xodimga — TUSHGAN PULDAN. Standarti `false`: ilgari
--  hammaga tushgan puldan edi, zavod endi uni bitta odamga qoldirdi.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS kpi_bonus_tushum BOOLEAN
  NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_workers_sales_head
  ON workers(sales_head_id) WHERE sales_head_id IS NOT NULL;

--  ★ DONA SANOG'IGA KIRMAYDIGAN GURUH (`product_groups.kpi_dona`,
--  zavod qarori 2026-10). Matras yotoqxona to'plami bilan sotiladi va
--  uning SUMMASI turkumning savdosiga qo'shiladi — lekin u to'plam
--  emas: «nechta yotoqxona to'plami sotildi» degan savolga matras
--  qo'shilsa bitta to'plam ikki marta sanalardi. Belgi BAZADA, guruhda
--  (4-qoida): ertaga boshqa qo'shimcha mahsulot ham shunday bo'lsa
--  bitta katakcha. Bir martalik (bayroq) — saytdan o'zgartirilgani
--  qaytarilmaydi.
ALTER TABLE product_groups ADD COLUMN IF NOT EXISTS kpi_dona BOOLEAN
  NOT NULL DEFAULT true;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'matras-donasiz') THEN
    UPDATE product_groups SET kpi_dona = false WHERE code = 'MATRAS';
    INSERT INTO migration_flags (key) VALUES ('matras-donasiz');
  END IF;
END $$;
--  Sofa-pufik ham matras kabi: summasi yotoqxona to'plamida, donasi
--  «nechta to'plam» degan savolga qo'shilmaydi (izoh: sql/warehouse.sql).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'pufik-donasiz') THEN
    UPDATE product_groups SET kpi_dona = false WHERE code = 'PUFIK';
    INSERT INTO migration_flags (key) VALUES ('pufik-donasiz');
  END IF;
END $$;

DROP VIEW IF EXISTS v_sales_kpi_fact CASCADE;
CREATE VIEW v_sales_kpi_fact AS
--  Shoxlar alohida yig'iladi, keyin BITTA qatorga qo'shiladi: chiqim va
--  qaytarish bir oy va bir turkumga tushsa ekranda ikkita qator emas,
--  sof raqam turishi kerak.
SELECT worker_id, mon, indicator, category,
       SUM(fakt)::numeric(16,2) AS fakt
  FROM (
--  ★ BITTA MIJOZ IKKI ODAMGA SANALADI: o'z menejeriga va uning
--  bo'lim boshlig'iga. Yig'indi SHU YERDA, har ko'rsatkichda emas —
--  AKB `COUNT(DISTINCT)` bilan hisoblanadi va menejerlarning
--  raqamini qo'shib bo'lmaydi: bitta mijoz ikkalasidan ham olgan
--  bo'lsa boshliqda ikki marta sanalardi. Mijozni oldindan
--  ko'paytirib, keyin guruhlash bu savolni o'zi hal qiladi.
--
--  Bir qavat yetarli: zavodda zanjir «direktor → bo'lim boshlig'i →
--  menejer» va direktorning o'zi dasturda o'lchanmaydi. Rekursiya
--  yozilsa bugun hech narsa bermay, ertaga halqani tekshirish
--  kerak bo'lardi.
--  ★ FAKT FAQAT O'ZIGA BIRIKTIRILGAN MIJOZDAN (zavod qarori, 2026-10 —
--  oldingi «boshliqqa qo'l ostidagilarning yig'indisi» qarorini
--  almashtiradi). Savdo bo'lim boshlig'ining ham o'z mijozlari bor va u
--  shular bilan o'lchanadi; bo'lim yig'indisi uning varag'ini butun
--  bo'limning savdosi bilan to'ldirib, o'zi nima qilgani ko'rinmay
--  qolardi. `sales_head_id` KO'RISH uchun qoladi: boshliq qo'l
--  ostidagilarning varag'ini ochadi (`GET /kpi`).
WITH kim AS (
  SELECT c.id AS customer_id, c.manager_id AS worker_id
    FROM customers c
   WHERE c.manager_id IS NOT NULL
  --  ★ IKKINCHI MENEJER ham (izoh: sql/units.sql). Mijozning savdosi
  --  ikkalasiga ham yoziladi; har biri faqat o'z rejasi bor turkum
  --  bo'yicha o'lchanadi. `UNION` (ALL emas): bitta odam ikkala katakda
  --  tursa mijoz unga BIR marta tushadi.
  UNION
  SELECT c.id, c.manager2_id
    FROM customers c
   WHERE c.manager2_id IS NOT NULL
)
--  1. TUSHUM — mijozdan kelgan pul. Bekor qilingani va hali qabul
--  qilinmagani (`pending`) sanalmaydi: pul hali kassada emas.
SELECT k.worker_id                                   AS worker_id,
       date_trunc('month', o.op_date)::date          AS mon,
       'TUSHUM'::text                                AS indicator,
       NULL::text                                    AS category,
       SUM(o.amount_usd)::numeric(16,2)              AS fakt
  FROM cash_ops o
  JOIN kim k ON k.customer_id = o.from_id
 WHERE o.from_kind = 'customer' AND o.status = 'ok'
   AND o.to_kind <> 'expense'   -- oylikdan ushlangani tushum emas
 GROUP BY 1, 2
UNION ALL
--  2. AKB — oraliqda mahsulot OLGAN mijozlar soni (zavod qarori):
--  buyurtma yozgani emas, to'lagani ham emas — mahsulotni olgani.
SELECT k.worker_id, date_trunc('month', u.ship_on)::date, 'AKB', NULL,
       COUNT(DISTINCT u.customer_id)::numeric(16,2)
  FROM production_units u
  JOIN kim k ON k.customer_id = u.customer_id
 WHERE u.status = 'shipped' AND u.ship_on IS NOT NULL
 GROUP BY 1, 2
UNION ALL
--  3. SEGMENT — chiqib ketgan mahsulot summasi, TURKUM bo'yicha.
--  Turkumi yo'q guruh ham qatorda qoladi (`category` bo'sh): uning
--  savdosi yig'indiga qo'shiladi, lekin qaysi turkumga tegishli
--  ekani ko'rinmaydi — bo'sh katak savol, yo'q qator esa yolg'on.
SELECT k.worker_id, date_trunc('month', u.ship_on)::date, 'SEGMENT',
       g.sales_category,
       SUM(u.total_amount)::numeric(16,2)
  FROM production_units u
  JOIN kim k            ON k.customer_id = u.customer_id
  JOIN products p       ON p.id = u.product_id
  JOIN product_groups g ON g.id = p.group_id
 WHERE u.status = 'shipped' AND u.ship_on IS NOT NULL
   AND u.total_amount IS NOT NULL
 GROUP BY 1, 2, 4
UNION ALL
--  4. DONA — chiqib ketgan mahsulot SONI, turkum bo'yicha.
SELECT k.worker_id, date_trunc('month', u.ship_on)::date, 'DONA',
       g.sales_category,
       SUM(u.qty)::numeric(16,2)
  FROM production_units u
  JOIN kim k            ON k.customer_id = u.customer_id
  JOIN products p       ON p.id = u.product_id
  JOIN product_groups g ON g.id = p.group_id
 WHERE u.status = 'shipped' AND u.ship_on IS NOT NULL
   AND g.kpi_dona
 GROUP BY 1, 2, 4
UNION ALL
--  5. ★ MIJOZDAN QAYTGANI AYIRILADI — summa ham, dona ham, QAYTGAN
--  oyda (foyda-zarar bilan bir xil qoida: chiqqan oyning raqami
--  o'zgarmaydi). Faqat QABUL QILINGANI: yozilgan, lekin ombor
--  ko'rmagan mahsulot hali mijozda. Summa — hujjatda qotgan sotilgan
--  narx.
SELECT k.worker_id, date_trunc('month', r.ret_on)::date, x.ind,
       g.sales_category,
       -SUM(CASE x.ind WHEN 'DONA' THEN i.qty
                       ELSE i.qty * COALESCE(i.price, 0) END)::numeric(16,2)
  FROM cust_returns r
  JOIN cust_return_items i ON i.return_id = r.id
  JOIN production_units u  ON u.id = i.unit_id
  JOIN kim k               ON k.customer_id = r.customer_id
  JOIN products p          ON p.id = u.product_id
  JOIN product_groups g    ON g.id = p.group_id
  CROSS JOIN (VALUES ('SEGMENT'), ('DONA')) x(ind)
 WHERE r.status = 'accepted'
   AND (x.ind <> 'DONA' OR g.kpi_dona)
 GROUP BY 1, 2, 3, 4
  ) t
 GROUP BY 1, 2, 3, 4;
