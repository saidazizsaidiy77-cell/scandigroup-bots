-- ============================================================================
--  KASSA — pul harakati
--
--  Zavodda ikkita pul joyi bor: ASOSIY KASSA (naqd) va BANK hisob raqami.
--  Ikkalasida ham so'm va dollar yuriydi. Hisob-kitob esa DOLLARDA: so'mda
--  kelgan pul o'sha operatsiyaning kursi bilan dollarga aylanadi va
--  mijozning (yoki ta'minotchining) qarzidan SHU dollar ayiriladi. Kurs
--  operatsiya bilan birga saqlanadi — ertaga kurs o'zgarsa kechagi to'lov
--  qayta hisoblanmaydi.
--
--  ★ HAR OPERATSIYA — QAYERDAN → QAYERGA
--
--  Pul o'zidan-o'zi paydo bo'lmaydi va yo'qolmaydi: u bir joydan ikkinchi
--  joyga ko'chadi. Shuning uchun bitta jadval va har qatorda ikki tomon.
--  Tomon beshta turdan biri:
--
--    account   — kassa yoki bank hisobi
--    worker    — XODIMNING QO'LIDAGI PUL: menejer mijozdan olgan,
--                lekin kassirga topshirmagan pul ham shu yerda
--    customer  — mijoz
--    supplier  — ta'minotchi
--    expense   — harajat (pul tizimdan chiqib ketdi)
--
--  Zavoddagi hamma harakat shu ikkilik bilan yoziladi:
--
--    menejer mijozdan pul oldi      mijoz    → menejer
--    kassir menejerdan qabul qildi  menejer  → asosiy kassa
--    mijoz to'g'ridan kassaga to'ladi mijoz  → asosiy kassa
--    xodim qo'liga pul berildi      kassa    → xodim
--    xodim qoldiqni qaytardi        xodim    → kassa
--    ta'minotchiga to'lov           kassa    → ta'minotchi
--    harajat                        kassa    → harajat moddasi
--    kassalar aro / valyuta almashish  kassa → kassa
--
--  ★ MENEJER OLGAN PUL DARROV KASSAGA TUSHMAYDI
--
--  Menejer mijozdan pulni oldi — mijozning qarzi O'SHA ZAHOTI kamayadi
--  (mijoz to'ladi, uning oldida savol qolmadi). Lekin pul hali kassada
--  emas, MENEJERNING qo'lida: u kassirga topshirguncha korxonaga qarzdor
--  bo'lib turadi. Kassir sanab olgach ikkinchi operatsiya yoziladi va pul
--  asosiy kassaga qo'shiladi.
--
--  Ikki bosqich tsexdagi topshirish bilan bir xil sababdan: hech kimning
--  qo'l ko'tarishisiz pul kassaga kirib qolmasin.
-- ============================================================================

-- ─────────────────────────────────────────────────────────── KASSALAR
--
--  Ro'yxat BAZADA, kodda emas — yangi hisob raqami ochilsa shu faylga
--  bitta qator qo'shiladi, sahifaga tegilmaydi (omborlar bilan bir xil).
CREATE TABLE IF NOT EXISTS cash_accounts (
  id        SERIAL PRIMARY KEY,
  code      TEXT UNIQUE NOT NULL,
  name      TEXT NOT NULL,
  --  cash — naqd pul sanaladigan kassa; bank — hisob raqami
  kind      TEXT NOT NULL DEFAULT 'cash' CHECK (kind IN ('cash', 'bank')),
  sort      INT  NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  note      TEXT
);

--  ★ BOSHLANG'ICH QOLDIQ — tizim ishga tushgan kundagi pul. Bir
--  martalik raqam, hisoblanmaydi: undan keyingi hamma narsa
--  operatsiyalardan chiqadi. Mijozning `opening_debt` i bilan bir xil
--  mantiq — shusiz kassa birinchi kundanoq minusda turardi.
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS opening_uzs  NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS opening_usd  NUMERIC(16,2) NOT NULL DEFAULT 0;
--  So'mdagi boshlang'ich qoldiqni dollarga aylantiradigan kurs: o'sha
--  kundagi kurs, keyin o'zgarmaydi.
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS opening_rate NUMERIC(14,4);
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS opening_on   DATE;

INSERT INTO cash_accounts (code, name, kind, sort) VALUES
  ('MAIN', 'Asosiy kassa',       'cash', 1),
  ('BANK', 'Bank hisob raqami',  'bank', 2)
ON CONFLICT (code) DO NOTHING;

--  ★ HAR KASSANING O'Z ASOSIY VALYUTASI.
--
--  Hisob-kitob baribir dollarda, lekin EKRANDAGI katta raqam o'sha
--  joyda kunda ishlatiladigan pulda bo'lishi kerak: asosiy kassada
--  naqd dollar yuradi, bank hisob raqamida esa oldi-berdi so'mda
--  bo'ladi. Dollarga aylantirilgan raqamni ko'rgan buxgalter uni
--  bank ko'chirmasi bilan solishtira olmasdi.
--
--  Belgi KASSADA, kodda emas: yangi hisob raqami ochilsa shu qatorga
--  valyutasi yoziladi, sahifaga tegilmaydi.
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS main_ccy TEXT NOT NULL DEFAULT 'USD'
  CHECK (main_ccy IN ('UZS', 'USD'));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'kassa-valyuta') THEN
    UPDATE cash_accounts SET main_ccy = 'UZS' WHERE code = 'BANK';
    INSERT INTO migration_flags (key) VALUES ('kassa-valyuta');
  END IF;
END $$;

--  ★ BANK KARTALARI — BANK HISOB RAQAMINING ICHIDA (zavod qarori,
--  2026-12). Asosiy hisob raqamidan ikkita kartaga pul podotchyot
--  sifatida o'tkaziladi va keyin qaytadi. Bank ko'chirmasida pul
--  asosiy hisobdan CHIQADI — ERP'da ham shunday bo'lsin, aks holda
--  asosiy hisob qoldig'i bank bilan solishmasdi.
--
--  Karta — alohida kassa, `parent_id` si BANK. Kirim faqat ota
--  hisobdan; qaytarish ota hisobga yoki asosiy kassaga (server ham
--  tekshiradi, modules/cash.js `kartaXato`). Kassalar aro ko'chirish
--  hisobotlarga tushmaydi (v_cash_month) — pul korxonadan chiqmagan.
ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS parent_id INT REFERENCES cash_accounts(id);
INSERT INTO cash_accounts (code, name, kind, sort, main_ccy, parent_id)
SELECT v.code, v.name, 'bank', v.sort, 'UZS', b.id
  FROM (VALUES ('KARTA1', 'Karta 1', 3), ('KARTA2', 'Karta 2', 4)) AS v(code, name, sort)
  JOIN cash_accounts b ON b.code = 'BANK'
ON CONFLICT (code) DO NOTHING;

-- ────────────────────────────────────────────────── HARAJAT MODDALARI
--
--  Guruh → kichik guruh. Ro'yxat zavoddan keladi; bo'sh bo'lsa harajat
--  yozib bo'lmaydi va bu TO'G'RI: moddasiz harajat keyin hech qanday
--  hisobotga tushmaydi.
CREATE TABLE IF NOT EXISTS expense_groups (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INT  NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS expense_items (
  id         SERIAL PRIMARY KEY,
  group_code TEXT NOT NULL REFERENCES expense_groups(code) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  sort       INT  NOT NULL DEFAULT 100,
  active     BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_items_name
  ON expense_items(group_code, lower(name));


--  Zavod ro'yxati. Kiritilgan modda O'CHIRILMAYDI — u operatsiyalarda
--  ishlatilgan bo'lishi mumkin; keraksizi `active = false` qilinadi va
--  eski hisobotda joyida qoladi. Qayta deploy'da nomi tiklanmaydi:
--  saytdan tuzatilgan nom keyingi migratsiyada eskisiga qaytib qolmasin
--  (ON CONFLICT DO NOTHING).
INSERT INTO expense_groups (code, name, sort) VALUES
  ('TAMIN', 'Ta''minot', 10),
  ('ASOSIY', 'Asosiy vositalar', 20),
  ('KOMUNAL', 'Kommunal to''lovlar', 30),
  ('MAOSH', 'Xodimlar maoshi', 40),
  ('XOJALIK', 'Xo''jalik xarajatlari', 50),
  ('MARKET', 'Marketing va savdo xarajatlari', 60),
  ('MOLIYA', 'Moliyaviy xarajatlar', 70),
  ('XIZMAT', 'Xizmat ko''rsatish', 80),
  ('BOSHQA', 'Boshqa xarajatlar', 90)
ON CONFLICT (code) DO NOTHING;

INSERT INTO expense_items (group_code, name, sort) VALUES
  ('TAMIN', 'Ta''minotchilarga to''lov', 10),
  ('TAMIN', 'Yetkazib berish xarajati', 20),
  ('ASOSIY', 'Asosiy vositalar uchun', 10),
  ('ASOSIY', 'Asbob-anjom', 20),
  ('ASOSIY', 'Tig'' charxlash', 30),
  ('ASOSIY', 'Ta''mirlash xarajati', 40),
  ('ASOSIY', 'Zavod qurilishi', 50),
  ('KOMUNAL', 'Elektr energiya', 10),
  ('KOMUNAL', 'Suv', 20),
  ('KOMUNAL', 'Gaz', 30),
  ('KOMUNAL', 'Internet', 40),
  ('MAOSH', 'Oylik AUP', 10),
  --  Tsexi yo'q, lekin oyligi alohida ko'rinishi kerak bo'lgan ikki
  --  guruh (zavod qarori, 2026-09): texnolog va dizayner butun ishlab
  --  chiqarishga xizmat qiladi, ombor mudirlari esa umuman tsexda
  --  emas. Ikkalasi ham GURUH bo'yicha bog'lanadi, tsex bo'yicha emas.
  ('MAOSH', 'Oylik muhandis-texnik xodimlar', 15),
  ('MAOSH', 'Oylik korpus', 20),
  ('MAOSH', 'Oylik lak', 30),
  ('MAOSH', 'Oylik qadoqlash', 40),
  ('MAOSH', 'Oylik stul', 50),
  ('MAOSH', 'Oylik savdo', 60),
  ('MAOSH', 'Oylik ombor', 65),
  --  Marketing bo'limi (zavod qarori, 2026-11): tsexi yo'q, oyligi
  --  foyda-zararda alohida ko'rinsin — guruh bo'yicha bog'lanadi.
  ('MAOSH', 'Oylik marketing', 67),
  ('MAOSH', 'Xodimlarga sarmoya', 70),
  ('MAOSH', 'Tibbiy yordam', 80),
  ('XOJALIK', 'Oziq-ovqat', 10),
  ('XOJALIK', 'Tozalik mahsulotlari', 20),
  ('XOJALIK', 'Bog'' xarajati', 30),
  ('XOJALIK', 'Kanstovar', 40),
  ('MARKET', 'Marketing', 10),
  ('MARKET', 'Target', 20),
  ('MARKET', 'Savdo', 30),
  ('MARKET', 'Vistavka', 40),
  ('MARKET', 'Yetkazib berish (savdo)', 50),
  ('MOLIYA', 'Soliqlar', 10),
  ('MOLIYA', 'Divident', 20),
  ('XIZMAT', 'IT sarmoya', 10),
  ('BOSHQA', 'Bank xizmati', 10),
  ('BOSHQA', 'Bojxona xizmati', 20),
  ('BOSHQA', 'Benzin', 30)
ON CONFLICT (group_code, lower(name)) DO NOTHING;

--  ★ QAYSI MODDADA TA'MINOTCHI SO'RALADI.
--
--  «Ta'minotchilarga to'lov» — harajat moddasi, lekin pul MA'LUM bir
--  ta'minotchiga ketadi va uning qarzidan ayrilishi kerak. Ikkalasi
--  ham to'g'ri va ikkalasi ham kerak: modda foyda-zararga, ta'minotchi
--  esa qarz hisobiga.
--
--  Belgi MODDADA turadi, kodda emas: ertaga «Yetkazib berish xarajati»
--  ham ta'minotchiga bog'lansa, shu qatorga bitta `true` yoziladi.
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS needs_supplier BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'modda-taminotchi') THEN
    UPDATE expense_items SET needs_supplier = true
     WHERE group_code = 'TAMIN' AND lower(name) = lower('Ta''minotchilarga to''lov');
    INSERT INTO migration_flags (key) VALUES ('modda-taminotchi');
  END IF;
END $$;

--  ★ OYLIK — KIMNIKI EKANI SO'RALADI (zavod qarori, 2026-09).
--
--  «Oylik korpus» degan chiqim kassadan chiqib ketardi va kimga
--  berilgani hech qayerda yozilmasdi: hujjatda faqat modda turardi.
--  Oyning oxirida «Farruxga berdikmi» degan savolga javob beradigan
--  yagona joy kassirning xotirasi bo'lib qolardi.
--
--  Belgi MODDADA, kodda emas — ta'minotchiniki bilan bir xil idiom:
--  ertaga «Tibbiy yordam» ham odamga bog'lansa, o'sha qatorga bitta
--  `true` yoziladi (4-qoida).
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS needs_worker BOOLEAN NOT NULL DEFAULT false;

--  ★ BU BIR MARTALIK KO'CHIRISH EMAS, DOIMIY QOIDA (PIN izi bilan bir
--  xil idiom: `erp/migrate.js`, `hashPins`). Ilgari `migration_flags`
--  bilan bir marta bajarilardi va aynan shu yerda tuzoq bor edi:
--  bayroq qo'yilgandan KEYIN guruhga qo'shilgan modda belgisiz
--  qolardi. «Oylik ombor» va «Oylik muhandis-texnik xodimlar» shunday
--  qo'shildi — ekranda xodim katagi UMUMAN ochilmadi va kassir
--  «kimga berildi» ni yoza olmadi.
--
--  Butun MAOSH guruhi: oylik ham, sarmoya ham, tibbiy yordam ham
--  MA'LUM bir odamga beriladi. Guruh bo'yicha qo'yiladi, nom bo'yicha
--  emas — zavod moddani qayta nomlasa belgi yo'qolmasin.
UPDATE expense_items SET needs_worker = true
 WHERE group_code = 'MAOSH' AND NOT needs_worker;

--  ★ MAXSUS BUYURTMA XARAJATLARI — ALOHIDA GURUH (zavod qarori,
--  2026-11). Maxsus buyurtma mijozining puli asosiy kassaga tushadi va
--  undan qisman maxsus buyurtmaning o'z xarajatlari qilinadi. Ular
--  umumiy moddalarga aralashsa foyda-zararda «maxsus buyurtma qancha
--  xarajat qildi» degan savolga javob qolmasdi. Guruh foyda-zararda
--  O'Z qatori bo'lib chiqadi (`v_pl_month`, `kind = 'expense'`).
--
--  ★ OYLIK HAM SHU YERDA: maxsus buyurtmada ishlagan xodimning oyligi
--  shu guruhga yoziladi va kimga berilgani so'raladi (`needs_worker`).
--  Ish haqi sahifasi «to'landi» ni `staff_id` dan o'qiydi, ya'ni oylik
--  u yerda ham ko'rinadi; tannarxdagi tsex oyligi taqsimotiga
--  (`MAOSH` + tsex) esa tushmaydi — ikki marta sanalmaydi.
INSERT INTO expense_groups (code, name, sort) VALUES
  ('MAXSUS', 'Maxsus buyurtma xarajatlari', 45)
ON CONFLICT (code) DO NOTHING;
INSERT INTO expense_items (group_code, name, sort) VALUES
  ('MAXSUS', 'Oylik (maxsus buyurtma)', 10),
  ('MAXSUS', 'Material va furnitura', 20),
  ('MAXSUS', 'Xizmat va usta', 30),
  ('MAXSUS', 'Yetkazib berish va o''rnatish', 40),
  ('MAXSUS', 'Boshqa xarajat', 50)
ON CONFLICT (group_code, lower(name)) DO NOTHING;
--  Doimiy qoida (MAOSH bilan bir xil idiom): guruhdagi har «Oylik…»
--  moddasi xodimni so'raydi — keyin qo'shilgani ham.
UPDATE expense_items SET needs_worker = true
 WHERE group_code = 'MAXSUS' AND lower(name) LIKE 'oylik%' AND NOT needs_worker;

-- ──────────────────────────────────────────────────────── OPERATSIYA
CREATE TABLE IF NOT EXISTS cash_ops (
  id        SERIAL PRIMARY KEY,
  doc_no    TEXT UNIQUE NOT NULL,
  op_date   DATE NOT NULL DEFAULT CURRENT_DATE,

  --  Ikki tomon. `*_id` tomon turiga qarab o'qiladi: account → kassa,
  --  worker → xodim, customer → mijoz, supplier → ta'minotchi,
  --  expense → harajat moddasi (`expense_item_id` da).
  from_kind TEXT NOT NULL CHECK (from_kind IN
              ('account', 'worker', 'customer', 'supplier')),
  from_id   INT  NOT NULL,
  to_kind   TEXT NOT NULL CHECK (to_kind IN
              ('account', 'worker', 'customer', 'supplier', 'expense')),
  to_id     INT,

  --  Summa O'SHA valyutada, kurs esa 1$ necha so'mligi. Dollarda
  --  to'langanda kurs kerak emas.
  currency  TEXT NOT NULL CHECK (currency IN ('UZS', 'USD')),
  amount    NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  rate      NUMERIC(14,4) CHECK (rate IS NULL OR rate > 0),
  --  Hisob-kitob dollarda: qarz ham, hisobot ham shu ustundan. Kurs
  --  operatsiya bilan birga qotib qoladi.
  amount_usd NUMERIC(16,2) GENERATED ALWAYS AS (
    CASE WHEN currency = 'USD' THEN amount
         ELSE ROUND(amount / NULLIF(rate, 0), 2) END) STORED,
  CONSTRAINT cash_ops_rate_required
    CHECK (currency = 'USD' OR rate IS NOT NULL),

  --  ★ HARAJAT QAYSI OYNING FOYDA-ZARARIDA
  --
  --  To'lov bugun ketadi, harajatning o'zi esa boshqa oyniki bo'lishi
  --  mumkin: sentabrda to'langan avgust ijarasi avgust foydasini
  --  kamaytiradi. Shuning uchun to'lov sanasi (`op_date`) va hisobot
  --  oyi (`pl_month`) ALOHIDA. Oyning birinchi kuni saqlanadi.
  pl_month  DATE,
  expense_item_id INT REFERENCES expense_items(id),

  --  Qaysi buyurtma uchun to'lov: majburiy emas, mijoz to'lovi umumiy
  --  qarzga ham tushaveradi.
  order_id  INT REFERENCES orders(id) ON DELETE SET NULL,

  note      TEXT,
  --  Bekor qilingan operatsiya o'chmaydi, tarixda qoladi va hech qaysi
  --  qoldiqqa qo'shilmaydi.
  status    TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'cancelled')),
  created_by INT REFERENCES workers(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cash_ops_date ON cash_ops(op_date DESC);
CREATE INDEX IF NOT EXISTS idx_cash_ops_from ON cash_ops(from_kind, from_id);
CREATE INDEX IF NOT EXISTS idx_cash_ops_to   ON cash_ops(to_kind, to_id);
CREATE INDEX IF NOT EXISTS idx_cash_ops_pl   ON cash_ops(pl_month);

--  Harajatda modda ham, oy ham bo'lishi shart: ikkalasisiz harajat
--  hisobotda «boshqa» bo'lib yo'qolib ketardi.
--  ★ TOPSHIRISH IKKI BOSQICH (zavod qarori, 2026-09): xodim
--  «topshirdim» deydi, kassir esa pulni KO'RIB, SANAB oladi va shundan
--  keyin qabul qiladi. Ikkinchi bosqichgacha operatsiya `pending`
--  bo'lib turadi va u hech qaysi qoldiqqa qo'shilmaydi (`v_cash_flow`
--  faqat `ok` ni o'qiydi): pul hali xodimning qo'lida, kassada esa
--  yo'q — ikkala raqam ham to'g'ri.
--
--  Tsexdagi topshirish va vitrinadan qaytarish bilan bir xil idiom va
--  bir xil sabab: hech kimning qo'l ko'tarishisiz pul kassaga kirib
--  qolmasin. Ilgari bu yozuvni faqat KASSIR yozardi — ya'ni xodim
--  pulni berib, uni hisobdan chiqarish uchun kassirning ekrani
--  ochilishini kutib turardi va topshirganini hech qayerda
--  ko'rsatolmasdi.
--
--  Alohida jadval yozilmadi: hujjat baribir o'sha operatsiya, raqami
--  ham o'sha (P26-0004). Yarim yozuv ikkinchi jadvalda tursa, qabul
--  qilinganda uni ko'chirib o'tirish kerak bo'lardi.
ALTER TABLE cash_ops DROP CONSTRAINT IF EXISTS cash_ops_status_check;
ALTER TABLE cash_ops ADD  CONSTRAINT cash_ops_status_check
  CHECK (status IN ('ok', 'pending', 'cancelled'));

--  ★ KASSALAR ARO VALYUTA ALMASHISH (zavod qarori, 2026-10). Bankdan
--  so'm chiqadi, asosiy kassaga dollar kiradi — bitta hujjat, ikki
--  valyuta. Ustunlar QABUL QILUVCHI tomonniki: bo'sh bo'lsa u ham
--  beruvchiniki bilan bir xil (oddiy ko'chirish). Faqat kassa → kassa.
ALTER TABLE cash_ops ADD COLUMN IF NOT EXISTS to_currency TEXT
  CHECK (to_currency IN ('UZS', 'USD'));
ALTER TABLE cash_ops ADD COLUMN IF NOT EXISTS to_amount NUMERIC(18,2)
  CHECK (to_amount > 0);
ALTER TABLE cash_ops DROP CONSTRAINT IF EXISTS cash_ops_to_ccy;
ALTER TABLE cash_ops ADD  CONSTRAINT cash_ops_to_ccy CHECK (
  (to_currency IS NULL AND to_amount IS NULL)
  OR (to_currency IS NOT NULL AND to_amount IS NOT NULL
      AND to_currency <> currency
      AND from_kind = 'account' AND to_kind = 'account'));

ALTER TABLE cash_ops DROP CONSTRAINT IF EXISTS cash_ops_expense_needs;
ALTER TABLE cash_ops ADD  CONSTRAINT cash_ops_expense_needs CHECK (
  to_kind <> 'expense' OR (expense_item_id IS NOT NULL AND pl_month IS NOT NULL));

--  ★ BOSHQA DAROMAD (zavod qarori, 2026-12). Zavodning svetidan
--  foydalanadigan odam yil oxirida pul to'laydi — u mijoz emas (savdo
--  yo'q, qarzi yo'q) va ta'minotchi ham emas. Pul to'g'ridan-to'g'ri
--  KASSAGA tushadi, tomoni — daromad MODDASI:
--      income → account,   from_id = income_items.id
--  Harajat moddalaridan ALOHIDA jadval: harajat ro'yxatlari, oylik
--  doirasi va `v_expenses` unga umuman tegmaydi.
--
--  Foyda-zararda «Boshqa daromad» — FOYDAGA qo'shiladi, lekin SAVDO
--  emas (`kind = 'other_income'`): savdo KPI si ham, menejerning pul
--  tushumi ham (`from_kind = 'customer'`) uni sanamaydi.
--  Faqat kassir yozadi (izoh: modules/cash.js, POST /ops).
CREATE TABLE IF NOT EXISTS income_items (
  id     SERIAL PRIMARY KEY,
  name   TEXT NOT NULL,
  sort   INT  NOT NULL DEFAULT 100,
  active BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_income_items_name ON income_items(lower(name));
INSERT INTO income_items (name, sort) VALUES
  ('Svet (elektr) uchun', 10), ('Ijara', 20), ('Boshqa', 90)
  ON CONFLICT DO NOTHING;

ALTER TABLE cash_ops DROP CONSTRAINT IF EXISTS cash_ops_from_kind_check;
ALTER TABLE cash_ops ADD  CONSTRAINT cash_ops_from_kind_check CHECK (from_kind IN
  ('account', 'worker', 'customer', 'supplier', 'income'));
ALTER TABLE cash_ops DROP CONSTRAINT IF EXISTS cash_ops_income_needs;
ALTER TABLE cash_ops ADD  CONSTRAINT cash_ops_income_needs CHECK (
  from_kind <> 'income' OR (to_kind = 'account' AND pl_month IS NOT NULL
                            AND expense_item_id IS NULL));

--  ★ KIMNING OYLIGI — TOMON EMAS, ALOHIDA USTUN.
--
--  Oylik ta'minotchiga to'lovga o'xshamaydi va aynan shu yerda
--  adashish oson. Ta'minotchida pul UNING QARZIDAN ayriladi, ya'ni u
--  operatsiyaning TOMONI bo'ladi (`to_kind = 'supplier'`). Oylikda esa
--  pul korxonadan CHIQIB KETADI: uning tomoni — harajat moddasi.
--
--  `to_kind = 'worker'` yozilsa oylik «xodimning qo'lidagi pul» bo'lib
--  qolardi (`v_worker_cash`): odam maoshini olgani uchun korxonaga
--  qarzdor bo'lib turar, kassir esa undan o'sha pulni qaytarib
--  so'rayveradigan ro'yxatda ko'rardi. Foyda-zararga ham tushmasdi.
--
--  Shuning uchun alohida ustun: pul harajatga ketadi, yonida esa
--  KIMNIKI ekani yozilib turadi. Ishbay oylik moduli yozilganda
--  hisoblangan va berilgan shu ustundan solishtiriladi.
ALTER TABLE cash_ops ADD COLUMN IF NOT EXISTS staff_id INT REFERENCES workers(id);
CREATE INDEX IF NOT EXISTS idx_cash_ops_staff ON cash_ops(staff_id)
  WHERE staff_id IS NOT NULL;

--  ★ OYLIK — O'Z TSEXINING XODIMIGA (zavod qarori, 2026-09).
--
--  «Oylik korpus» ni tanlagan kassirga oltmish oltita ism kerak emas:
--  javob o'sha tsexning o'n beshtasi orasida. Ilgari uchinchi bosqichda
--  BUTUN shtat turardi va kassir har safar «Oylik lak» ni tanlab,
--  keyin lak tsexining odamini oltmish ism orasidan qidirib o'tirardi.
--
--  Doira MODDADA turadi, kodda emas (4-qoida): zavod «Oylik lak» ni
--  boshqa tsexga bog'lasa yoki yangi modda qo'shsa bitta katakcha
--  o'zgaradi. Ikki o'lchov, chunki zavodning oylik moddalari ikki xil:
--
--    shop_id      TSEX bo'yicha — Oylik korpus, lak, qadoqlash, stul
--    staff_group  GURUH bo'yicha — Oylik AUP, Oylik savdo
--
--  Ikkalasi ham bo'sh bo'lishi mumkin va o'shanda ro'yxat umuman
--  qisqarmaydi: «Xodimlarga sarmoya» va «Tibbiy yordam» zavodning
--  har qanday xodimiga beriladi. Ikkalasi birga qo'yilsa ikkala shart
--  ham talab qilinadi.
--
--  Bu QULAYLIK, himoya emas — oylik xavfsizlik chegarasi emas va
--  server har faol xodimni qabul qilaveradi. Shuning uchun ekranda
--  «hammasini ko'rsatish» ham bor: xodim boshqa tsexda yozilib qolgan
--  bo'lsa kassirning ishi to'xtab qolmaydi.
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS shop_id     INT REFERENCES shops(id);
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS staff_group TEXT;

--  Boshlang'ich bog'lanish — bir martalik (izoh: CLAUDE.md,
--  «Bir martalik ma'lumot ko'chirishlar»). Keyin o'zgartirilgani
--  qaytarib qo'yilmaydi.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'oylik-doira') THEN
    UPDATE expense_items ei
       SET shop_id = sh.id
      FROM (VALUES ('Oylik korpus', 'KORPUS'), ('Oylik lak',  'BOYOQ'),
                   ('Oylik qadoqlash', 'QADOQ'), ('Oylik stul', 'STUL'))
             AS v(modda, tsex)
      JOIN shops sh ON sh.code = v.tsex
     WHERE ei.group_code = 'MAOSH' AND lower(ei.name) = lower(v.modda);

    UPDATE expense_items ei
       SET staff_group = v.guruh
      FROM (VALUES ('Oylik AUP', 'AUP'), ('Oylik savdo', 'Savdo')) AS v(modda, guruh)
     WHERE ei.group_code = 'MAOSH' AND lower(ei.name) = lower(v.modda);

    INSERT INTO migration_flags (key) VALUES ('oylik-doira');
  END IF;
END $$;

--  Keyinroq qo'shilgan ikki modda: alohida bayroq bilan, chunki
--  birinchisi allaqachon o'tib bo'lgan bazalarda ham bog'lanishi kerak.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'oylik-doira-2') THEN
    UPDATE expense_items ei
       SET staff_group = v.guruh
      FROM (VALUES ('Oylik ombor', 'Ombor'),
                   ('Oylik muhandis-texnik xodimlar', 'ITR')) AS v(modda, guruh)
     WHERE ei.group_code = 'MAOSH' AND lower(ei.name) = lower(v.modda);

    INSERT INTO migration_flags (key) VALUES ('oylik-doira-2');
  END IF;
END $$;

--  Oylik marketing — o'z bayrog'i bilan (oldingilar allaqachon o'tgan).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'oylik-doira-marketing') THEN
    UPDATE expense_items
       SET staff_group = 'Marketing'
     WHERE group_code = 'MAOSH' AND lower(name) = 'oylik marketing';
    INSERT INTO migration_flags (key) VALUES ('oylik-doira-marketing');
  END IF;
END $$;

-- ═══════════════════════════════════════════════════════ PUL HARAKATI
--
--  Har operatsiya IKKI QATOR bo'lib ochiladi: beruvchi tomonda minus,
--  oluvchi tomonda plyus. Shundan keyin har qanday qoldiq bitta yig'indi
--  bo'lib qoladi — kassaniki ham, xodim qo'lidagi puliki ham, mijozning
--  to'lovi ham. Ikkita alohida hisob yozilmaydi va ular bir-biridan
--  ajralib ketmaydi.
--
--  Harajat tomoni ham shu yerda: uning «qoldig'i» — o'sha moddaga
--  jami qancha sarflangani, ya'ni foyda-zarardagi raqam.
DROP VIEW IF EXISTS v_cash_flow CASCADE;
CREATE VIEW v_cash_flow AS
SELECT o.id AS op_id, o.doc_no, o.op_date, o.pl_month,
       o.from_kind AS side_kind, o.from_id AS side_id,
       o.currency, (-o.amount)::numeric(18,2) AS amount,
       (-o.amount_usd)::numeric(16,2) AS amount_usd,
       o.rate, o.note, o.order_id, o.expense_item_id,
       o.to_kind AS other_kind, o.to_id AS other_id
  FROM cash_ops o WHERE o.status = 'ok'
UNION ALL
--  Qabul qiluvchi tomon valyuta almashganda O'Z valyutasida oladi.
--  Dollari ham o'ziniki: so'm → $ da qabul qilingan dollarning o'zi
--  (bo'lishdan chiqqan tiyin farqi qoldiqqa tushmasin).
SELECT o.id, o.doc_no, o.op_date, o.pl_month,
       o.to_kind, o.to_id,
       COALESCE(o.to_currency, o.currency),
       COALESCE(o.to_amount, o.amount),
       CASE WHEN o.to_currency = 'USD' THEN o.to_amount ELSE o.amount_usd END,
       o.rate, o.note, o.order_id, o.expense_item_id,
       o.from_kind, o.from_id
  FROM cash_ops o WHERE o.status = 'ok';

-- ─────────────────────────────────────────────── OPERATSIYALAR LENTASI
--
--  Ikkala tomonning NOMI bilan: ekranda «Kanalsiz mijoz → Asosiy kassa»
--  bo'lib o'qiladi. Tomon turi beshta bo'lgani uchun nom ham beshta
--  jadvaldan kelishi mumkin — COALESCE bittasini tanlaydi.
DROP VIEW IF EXISTS v_cash_ops CASCADE;
CREATE VIEW v_cash_ops AS
SELECT o.id, o.doc_no, o.op_date, o.from_kind, o.from_id, o.to_kind, o.to_id,
       o.currency, o.amount, o.rate, o.amount_usd, o.pl_month,
       o.expense_item_id, o.order_id, o.note, o.status, o.created_at,
       --  Kimning oyligi: TOMON emas, alohida ustun (izoh yuqorida).
       o.staff_id, sw.name AS staff_name,
       COALESCE(fa.name, fw.name, fc.name, fs.name, fi.name) AS from_name,
       COALESCE(ta.name, tw.name, tc.name, ts.name, ei.name) AS to_name,
       eg.name  AS expense_group,
       ei.name  AS expense_item,
       ord.order_no,
       w.name   AS created_by_name,
       o.to_currency, o.to_amount
  FROM cash_ops o
  LEFT JOIN cash_accounts fa ON o.from_kind = 'account'  AND fa.id = o.from_id
  LEFT JOIN workers       fw ON o.from_kind = 'worker'   AND fw.id = o.from_id
  LEFT JOIN customers     fc ON o.from_kind = 'customer' AND fc.id = o.from_id
  LEFT JOIN suppliers     fs ON o.from_kind = 'supplier' AND fs.id = o.from_id
  LEFT JOIN income_items  fi ON o.from_kind = 'income'   AND fi.id = o.from_id
  LEFT JOIN cash_accounts ta ON o.to_kind   = 'account'  AND ta.id = o.to_id
  LEFT JOIN workers       tw ON o.to_kind   = 'worker'   AND tw.id = o.to_id
  LEFT JOIN customers     tc ON o.to_kind   = 'customer' AND tc.id = o.to_id
  LEFT JOIN suppliers     ts ON o.to_kind   = 'supplier' AND ts.id = o.to_id
  LEFT JOIN expense_items ei ON ei.id = o.expense_item_id
  LEFT JOIN expense_groups eg ON eg.code = ei.group_code
  LEFT JOIN orders        ord ON ord.id = o.order_id
  LEFT JOIN workers       sw ON sw.id = o.staff_id
  LEFT JOIN workers       w  ON w.id = o.created_by;

-- ──────────────────────────────────────────────────── KASSA QOLDIG'I
--
--  So'm va dollar ALOHIDA: kassada ikkalasi ham jismonan turadi va mudir
--  ikkalasini alohida sanaydi. Uchinchi raqam — dollardagi jami: so'm
--  KELGAN KUNIDAGI kursi bilan hisoblangan, bugungi kurs bilan emas.
--  Shuning uchun u «hozir sotsam qancha bo'ladi» degani emas, «qancha
--  kirgan» degani.
DROP VIEW IF EXISTS v_cash_balance CASCADE;
CREATE VIEW v_cash_balance AS
SELECT a.id, a.code, a.name, a.kind, a.sort, a.is_active, a.main_ccy,
       a.opening_uzs, a.opening_usd, a.opening_rate, a.opening_on,
       (a.opening_uzs + COALESCE(SUM(f.amount)
          FILTER (WHERE f.currency = 'UZS'), 0))::numeric(18,2) AS uzs,
       (a.opening_usd + COALESCE(SUM(f.amount)
          FILTER (WHERE f.currency = 'USD'), 0))::numeric(16,2) AS usd,
       (a.opening_usd
          + CASE WHEN a.opening_rate > 0
                 THEN ROUND(a.opening_uzs / a.opening_rate, 2) ELSE 0 END
          + COALESCE(SUM(f.amount_usd), 0))::numeric(16,2) AS total_usd,
       MAX(f.op_date) AS last_on
  FROM cash_accounts a
  LEFT JOIN v_cash_flow f ON f.side_kind = 'account' AND f.side_id = a.id
 GROUP BY a.id, a.code, a.name, a.kind, a.sort, a.is_active, a.main_ccy,
          a.opening_uzs, a.opening_usd, a.opening_rate, a.opening_on;

-- ──────────────────────────────────────── KIMGA PUL BERISH MUMKIN
--
--  Zavodda pul hamma xodimga berilmaydi — beshta odam oladi (ta'minot,
--  xo'jalik ishlari). Shuning uchun belgi XODIMDA turadi, kassa
--  sahifasida emas: kassir ro'yxatdan tanlaydi, kimni tanlash mumkinligini
--  esa administrator Xodimlar sahifasida hal qiladi. Ro'yxat kodga
--  yozilmaydi (4-qoida) — ertaga oltinchi odam qo'shilsa katakcha
--  belgilanadi, kod tegilmaydi.
--
--  Bu FAQAT berishni cheklaydi. Mijozdan pul olgan menejerning qo'lida
--  pul baribir paydo bo'ladi va uni topshiradi — unga belgi kerak emas.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS can_hold_cash BOOLEAN NOT NULL DEFAULT false;

--  ★ INKASSATOR — HAMMA MIJOZDAN PUL OLADI (zavod qarori, 2026-09).
--
--  Savdo doirasi mijozni MENEJERGA biriktiradi: «Faqat o'zinikini»
--  belgisi bor xodimga faqat o'zi yuritadigan mijoz ko'rinadi va
--  boshqasidan to'lov yozib bo'lmaydi (izoh: sql/units.sql, `scope_own`).
--  Zavodda esa pulni bitta odam yig'ib yuradi: u mijozning menejeri
--  emas, INKASSATOR — kimga bormasin, o'sha kuni olgan pulini o'zi
--  kiritadi.
--
--  Doirani butunlay olib tashlash yo'l emas: o'shanda unga boshqa
--  menejerning BUYURTMASI, narxi va mijoz kartochkasi ham ochilib
--  ketardi. Shuning uchun belgi FAQAT KASSAGA tegadi — «Mijozdan pul
--  olindi» oynasidagi ro'yxat va o'sha to'lovning tekshiruvi
--  (`modules/cash.js`). Savdo bo'limi eskicha qolaveradi.
--
--  Yo'nalish chegarasi ham shu belgi bilan ochiladi: eksport mijozi
--  ham, B2B ham bitta odamning qo'lidan o'tadi va pulni kim olgani
--  mijozning kanaliga bog'liq emas.
--
--  Belgi XODIMDA — `can_hold_cash` bilan bir xil idiom va bir xil
--  joyda (Xodimlar sahifasi): ism ham, lavozim ham kodga yozilmaydi
--  (4-qoida).
ALTER TABLE workers ADD COLUMN IF NOT EXISTS cash_all_customers
  BOOLEAN NOT NULL DEFAULT false;

--  ★ QO'LIDAGI PULNI HARAJATGA YOZADIMI (zavod qarori, 2026-09).
--
--  Podotchyot olgan xodimning qo'lidagi pul SARFLANADI: ombor mudiri
--  bozorga boradi va nimaga ketganini o'zi yozadi. Inkassatorning
--  qo'lidagi pul esa boshqa narsa — u mijozdan yig'ilgan korxona puli
--  va uning bitta yo'li bor: KASSAGA topshiriladi. Sarflash u yerda
--  harajat emas, yo'qolish bo'lardi.
--
--  Belgi `can_hold_cash` ni ALMASHTIRMAYDI, ikkalasi boshqa savolga
--  javob beradi:
--
--    can_hold_cash    kassadan bu odamga pul BERILADIMI
--    can_spend_cash   qo'lidagi pulni HARAJATGA yozadimi
--
--  Standarti `true`: qo'lida pul turgan odam uni hisobdan chiqara
--  olishi — allaqachon qo'yilgan qoida va u pulning tiqilib
--  qolishidan saqlaydi. Belgi OLIB TASHLANADIGAN joy bitta:
--  inkassator. Tekshiruv serverda, xodimning O'ZI yozganida ham,
--  kassir uning sahifasidan yozganida ham — pul baribir o'sha
--  qo'ldan chiqadi.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS can_spend_cash
  BOOLEAN NOT NULL DEFAULT true;

--  ★ «BANK VA KASSA» BO'LIMI HAMMAGA KERAK EMAS (zavod qarori,
--  2026-10). `cash.entry` ombor mudiri, ta'minotchi va tsex
--  boshlig'ida ham bor — qo'lidagi podotchyot sarfini o'zi yozsin
--  degan qoida bilan. Lekin bu HAMMA o'sha roldagi odamga kerak
--  emas: qo'liga pul berilmaydigan ta'minotchida bo'lim bo'sh
--  turadi va faqat chalg'itadi.
--
--  Rol buni ajrata olmaydi: ikkalasi ham `taminotchi` va rol
--  huquqlari KODDA turadi (`sql/core-seed.sql`), ya'ni bitta odam
--  uchun o'zgartirib bo'lmaydi. Shuning uchun belgi XODIMDA —
--  `sees_warehouse` bilan AYNAN bir xil idiom, bir xil sabab va bir
--  xil joyda (Xodimlar sahifasi). Kodga na ism, na lavozim
--  yoziladi (4-qoida).
--
--  Standarti `true`: hech kimning ekrani o'zidan-o'zi o'zgarmaydi.
--
--  Belgi olib tashlansa xodimning `cash.*` huquqlari UMUMAN
--  o'qilmaydi (`erp/auth.js`, `loadWorker`) — menyudagi bo'lim ham,
--  sahifalar ham, API ham BIR VAQTDA yopiladi. Har sahifaga alohida
--  tekshiruv yozilsa ertaga qo'shilgani unutilardi.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS sees_cash
  BOOLEAN NOT NULL DEFAULT true;

--  ★ QO'LIDAGI PULNI NIMAGA SARFLASHI MUMKIN.
--
--  Pul «hisob berish sharti bilan» beriladi: xodim sarflab, nimaga
--  ketganini o'zi yozadi. Lekin hamma hamma narsani yoza olmaydi —
--  ombor mudiri va korpus boshlig'i barcha harajatni qiladi, tsex
--  boshliqlari esa faqat oylik uchun.
--
--  Cheklov GURUH bo'yicha: modda qo'shilsa ro'yxat o'zi kengayadi va
--  har xodimga qaytadan belgilab chiqish kerak bo'lmaydi.
--
--  ★ QATOR YO'Q = HAMMA GURUH. Tsex doirasi bilan bir xil qoida
--  (`scope_shop_id`): bo'sh doira cheklov yo'qligini anglatadi.
CREATE TABLE IF NOT EXISTS worker_expense_groups (
  worker_id  INT  NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  group_code TEXT NOT NULL REFERENCES expense_groups(code) ON DELETE CASCADE,
  PRIMARY KEY (worker_id, group_code)
);

-- ─────────────────────────────────────────────── XODIM QO'LIDAGI PUL
--
--  Ikki yo'ldan to'ladi: xodimga kassadan berilgan pul va
--  menejer mijozdan olib, hali kassirga topshirmagani. Ikkalasi ham
--  bitta narsa — xodimning qo'lidagi, korxonaga qarz pul.
--
--  ★ BOSHLANG'ICH QOLDIQ XODIMDA HAM BOR. Tizim ishga tushgan kuni
--  pul faqat kassada emas, odamlarning qo'lida ham turadi: ta'minotchi
--  bozorga ketgan, menejerda mijozdan olgani bor. Kassaning
--  `opening_*` i bilan bir xil mantiq va bir xil sabab — operatsiya
--  EMAS, chunki uning «qayerdan» i yo'q: pul tizimdan oldin ham bor
--  edi. Kassadan berish bilan yozib qo'yilsa kassa qoldig'i shuncha
--  kamayib ketardi, holbuki o'sha pul kassadan bugun chiqmagan.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS opening_uzs  NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE workers ADD COLUMN IF NOT EXISTS opening_usd  NUMERIC(16,2) NOT NULL DEFAULT 0;
--  So'mdagi qoldiqni dollarga aylantiradigan kurs: o'sha kundagi kurs,
--  keyin o'zgarmaydi (hisob-kitob baribir dollarda).
ALTER TABLE workers ADD COLUMN IF NOT EXISTS opening_rate NUMERIC(14,4);
ALTER TABLE workers ADD COLUMN IF NOT EXISTS opening_on   DATE;

--  LEFT JOIN: qoldig'i bor, lekin hali bitta ham operatsiyasi yo'q
--  xodim ham qatorda turishi kerak — aks holda birinchi kuni kassir
--  uni «kimdan pul olsam bo'ladi» ro'yxatida topa olmasdi.
DROP VIEW IF EXISTS v_worker_cash CASCADE;
CREATE VIEW v_worker_cash AS
SELECT w.id, w.name, w.phone,
       w.opening_uzs, w.opening_usd, w.opening_rate, w.opening_on,
       (w.opening_uzs + COALESCE(SUM(f.amount)
          FILTER (WHERE f.currency = 'UZS'), 0))::numeric(18,2) AS uzs,
       (w.opening_usd + COALESCE(SUM(f.amount)
          FILTER (WHERE f.currency = 'USD'), 0))::numeric(16,2) AS usd,
       (w.opening_usd
          + CASE WHEN w.opening_rate > 0
                 THEN ROUND(w.opening_uzs / w.opening_rate, 2) ELSE 0 END
          + COALESCE(SUM(f.amount_usd), 0))::numeric(16,2) AS total_usd,
       MAX(f.op_date) AS last_on
  FROM workers w
  LEFT JOIN v_cash_flow f ON f.side_kind = 'worker' AND f.side_id = w.id
 GROUP BY w.id, w.name, w.phone,
          w.opening_uzs, w.opening_usd, w.opening_rate, w.opening_on;

--  ★ DIVIDENT — XARAJAT EMAS, FOYDANI TAQSIMLASH (zavod qarori,
--  2026-11). U «Moliyaviy xarajatlar» ichida turardi va foyda-zararda
--  harajat bo'lib ayirilardi: foyda kam ko'rinardi, holbuki divident
--  foydaning O'ZIDAN beriladi. Endi u FOYDADAN KEYIN turadi:
--
--      savdo − harajat = foyda
--      foyda − divident = qoldiq
--
--  Belgi MODDADA (4-qoida), boshlang'ichi bir martalik: saytdan
--  qayta nomlangan modda keyingi deployda qaytarib belgilanmasin.
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS is_dividend BOOLEAN NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'divident-foydadan') THEN
    UPDATE expense_items SET is_dividend = true
     WHERE group_code = 'MOLIYA' AND lower(name) = 'divident';
    INSERT INTO migration_flags (key) VALUES ('divident-foydadan');
  END IF;
END $$;

--  ★ TA'MINOTCHIGA TO'LOV FOYDA-ZARARDA EMAS (zavod qarori, 2026-11).
--  Material foyda-zararga TANNARX bo'lib kiradi — chiqib ketgan
--  mahsulotga sarflangani. To'lov esa qarzni yopish: u ham harajat
--  bo'lib tursa bitta material ikki marta ayirilardi. To'lov pul
--  oqimida va ta'minotchi qarzida qoladi. Belgi MODDADA, bir martalik.
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS in_pl BOOLEAN NOT NULL DEFAULT true;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'taminot-pl-dan') THEN
    UPDATE expense_items SET in_pl = false
     WHERE group_code = 'TAMIN' AND lower(name) = lower('Ta''minotchilarga to''lov');
    INSERT INTO migration_flags (key) VALUES ('taminot-pl-dan');
  END IF;
END $$;

--  ★ INVESTITSIYA — HARAJAT EMAS (zavod qarori, 2026-12). Zavod
--  qurilishi (showroom) — yillar xizmat qiladigan mulk, oyning harajati
--  emas. Foyda-zararda u divident kabi FOYDADAN KEYIN turadi:
--      foyda − divident − investitsiya = qoldiq
--  Pul oqimida o'zgarishsiz qoladi — pul baribir chiqib ketgan.
ALTER TABLE expense_items ADD COLUMN IF NOT EXISTS is_invest BOOLEAN NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'qurilish-investitsiya') THEN
    UPDATE expense_items SET is_invest = true
     WHERE lower(name) = lower('Zavod qurilishi');
    INSERT INTO migration_flags (key) VALUES ('qurilish-investitsiya');
  END IF;
END $$;

-- ───────────────────────────────────── HARAJAT: FOYDA-ZARAR KESIMIDA
--
--  To'lov sanasi bo'yicha emas, HISOBOT OYI bo'yicha (`pl_month`):
--  sentabrda to'langan avgust ijarasi avgust foydasini kamaytiradi.
DROP VIEW IF EXISTS v_expenses CASCADE;
CREATE VIEW v_expenses AS
SELECT o.pl_month, eg.code AS group_code, eg.name AS group_name, eg.sort AS group_sort,
       ei.id AS item_id, ei.name AS item_name,
       SUM(o.amount_usd)::numeric(16,2) AS amount_usd,
       COUNT(*)::int AS ops,
       ei.is_dividend, ei.in_pl, ei.is_invest
  FROM cash_ops o
  JOIN expense_items  ei ON ei.id = o.expense_item_id
  JOIN expense_groups eg ON eg.code = ei.group_code
 --  Tomoni ta'minotchi bo'lgan to'lov ham shu yerda: moddasi
 --  qo'yilgan bo'lsa u foyda-zararning bir qatori. Shart faqat
 --  moddaning O'ZI — «to_kind = expense» bo'lsa ta'minotchiga
 --  to'langan pul hisobotdan yo'qolib ketardi.
 WHERE o.status = 'ok' AND o.expense_item_id IS NOT NULL
 GROUP BY o.pl_month, eg.code, eg.name, eg.sort, ei.id, ei.name, ei.is_dividend, ei.in_pl,
          ei.is_invest;

-- ════════════════════════════════════════════════ FOYDA-ZARAR (P&L)
--
--  `v_pl_month` endi `sql/materials.sql` da (ENG OXIRIDA): unga
--  TANNARX qo'shildi va u xom ashyo sarfini (`material_moves`,
--  `v_material_flow`) o'qiydi — ular kassadan keyin yaratiladi.
--  Bitta view, bitta fayl (2-qoida): bu yerda nusxasi YO'Q.

-- ══════════════════════════════════════════════════════════ PUL OQIMI
--
--  Korxonaning puli IKKI joyda turadi: kassalarda va xodimlarning
--  qo'lida. Shuning uchun oqim shu ikkoviga KIRGAN va undan CHIQQAN
--  pul: menejerdan kassaga o'tkazish ichki harakat va hisobotga
--  tushmaydi — aks holda bitta to'lov ikki marta kirim bo'lib
--  ko'rinardi. Kassalar aro ko'chirish va valyuta almashish ham shunday.
--
--  Sana — TO'LOV kuni (`op_date`), harajatning foyda-zarar oyi emas:
--  pul oqimi pul QACHON qimirlaganini sanaydi. Foyda-zarar boshqa
--  savolga javob beradi va shuning uchun boshqa hisobot.
DROP VIEW IF EXISTS v_cash_month CASCADE;
CREATE VIEW v_cash_month AS
SELECT date_trunc('month', o.op_date)::date AS mon,
       CASE WHEN o.from_kind IN ('account', 'worker') THEN 'out' ELSE 'in' END AS dir,
       --  Tashqi tomon: pul kimdan keldi yoki kimga ketdi
       CASE WHEN o.from_kind IN ('account', 'worker') THEN o.to_kind
            ELSE o.from_kind END AS side,
       ei.group_code, eg.name AS group_name, eg.sort AS group_sort,
       ei.id AS item_id, ei.name AS item_name,
       SUM(o.amount_usd)::numeric(16,2) AS amount_usd,
       COUNT(*)::int AS ops
  FROM cash_ops o
  LEFT JOIN expense_items  ei ON ei.id = o.expense_item_id
  LEFT JOIN expense_groups eg ON eg.code = ei.group_code
 WHERE o.status = 'ok'
   AND NOT (o.from_kind IN ('account', 'worker')
        AND o.to_kind   IN ('account', 'worker'))
   --  Oylikdan ushlab qolish (izoh: `mat_sales.pay_op_id`) — pul
   --  kassaga ham, qo'lga ham tegmagan.
   AND NOT (o.from_kind = 'customer' AND o.to_kind = 'expense')
 GROUP BY 1, 2, 3, 4, 5, 6, 7, 8;

-- ═══════════════════════════════════ MIJOZ BALANSI — TO'LOVLAR BILAN
--
--  Ikki view SHU YERGA ko'chirildi (ilgari `units.sql` va `sales.sql`
--  da edi): ular endi `cash_ops` ni o'qiydi, u esa migratsiyada shu
--  fayldagina yaratiladi. Toza bazada oldingi joyida qolsa, view
--  bo'lmagan jadvalni izlab yiqilardi — ya'ni sayt ko'tarilmasdi.
--
--  Formula to'ldi:
--      boshlang'ich qarz + chiqib ketgan mahsulot − TO'LOVLAR
--
--  To'lov mijozdan chiqqan zahoti hisobga oladi — menejer olganda ham,
--  kassaga to'g'ridan to'langanda ham. Mijoz uchun farqi yo'q: u to'ladi
--  va qarzi kamaydi. Pulning kassaga yetib borishi KORXONANING ichki
--  ishi (pul menejerning qo'lida) va mijozning qarziga aloqasi yo'q.
-- ══════════════════════════════════════════ TA'MINOTCHINING QARZI
--
--  ★ `v_supplier_debt` va `v_supplier_ledger` BU YERDA EMAS —
--  `sql/materials.sql` da. Ular KIRIM HUJJATINI ham o'qiydi
--  (`v_mat_receipts`) va u migratsiyada shu fayldan KEYIN
--  yaratiladi: bu yerda qolsa toza bazada yo'q jadvalni izlab
--  yiqilardi (1-qoida).
--
--  Nusxasi qoldirilmadi: bitta view — bitta fayl, aks holda ikkinchi
--  deployда «cannot drop columns from view» bilan yiqilardi
--  (2-qoida). Mijoz balansi esa shu faylda qolaveradi — u
--  `cash_ops` dan boshqa hech narsani o'qimaydi.

-- ══════════════════════════════════════════════ XOM ASHYO SOTUVI
--
--  ★ ZAVOD QARORI (2026-12). Ortiqcha xom ashyo (MDF, mato, yelim...)
--  boshqa korxona yoki odamga sotiladi. Hujjatni XOM ASHYO OMBORI
--  MUDIRI yozadi (`materials.manage`), savdo bo'limi emas: mol uning
--  javonidan chiqadi. Xaridor — oddiy mijoz (`customers`), kerak
--  bo'lsa hujjatning o'zida yangisi ochiladi.
--
--  Hujjat uch ishni birga qiladi:
--    1) ombor qoldig'i kamayadi (`material_moves`, `to_kind = 'sale'`,
--       `doc_kind = 'mat_sale'`) — qatorlari sql/materials.sql da;
--    2) mijozning qarzi oshadi (`v_customer_ledger`, `kind = 'mat_sale'`);
--       to'lov odatdagi kassa orqali, mijozga;
--    3) foyda-zararda «Xom ashyo sotuvi» — savdo ham, tannarx ham
--       ALOHIDA qator (mebel marjasi aralashmasin).
--
--  SARLAVHA SHU FAYLDA, chunki qarz view'lari shu yerda va ular
--  `material_moves` dan (keyingi fayl) o'qiy olmaydi (1-qoida) —
--  shuning uchun jami summa va tannarx sarlavhada QOTIB turadi.
--  Savdo bo'limi KPI siga kirmaydi.
CREATE TABLE IF NOT EXISTS mat_sales (
  id           SERIAL PRIMARY KEY,
  doc_no       TEXT UNIQUE,
  customer_id  INT  NOT NULL REFERENCES customers(id),
  warehouse_id INT  NOT NULL REFERENCES warehouses(id),
  doc_on       DATE NOT NULL DEFAULT CURRENT_DATE,
  ccy          TEXT NOT NULL DEFAULT 'USD' CHECK (ccy IN ('USD', 'UZS')),
  rate         NUMERIC(14,4),
  amount_usd   NUMERIC(16,2) NOT NULL DEFAULT 0,  -- sotuv summasi
  cost_usd     NUMERIC(16,2),                     -- tannarx (o'rtacha kirim narxida)
  no_cost      INT NOT NULL DEFAULT 0,            -- narxi topilmagan qator soni
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'cancelled')),
  created_by   INT REFERENCES workers(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cancelled_by INT REFERENCES workers(id),
  cancelled_at TIMESTAMPTZ,
  cancel_note  TEXT
);
CREATE INDEX IF NOT EXISTS idx_mat_sales_customer ON mat_sales(customer_id);
--  ★ XODIMGA SOTUV — OYLIGIDAN USHLANADI (zavod qarori, 2026-12).
--  `staff_id` — xaridor xodim bo'lsa kimligi; `pay_op_id` — ushlab
--  qolish hujjati: BITTA kassa operatsiyasi, mijoz → harajat (oylik
--  moddasi, `staff_id` bilan). Qarz yopiladi, oyligida «to'landi»
--  bo'ladi, kassaga esa tegilmaydi — pul aslida qimirlamagan.
ALTER TABLE mat_sales ADD COLUMN IF NOT EXISTS staff_id  INT REFERENCES workers(id);
ALTER TABLE mat_sales ADD COLUMN IF NOT EXISTS pay_op_id INT REFERENCES cash_ops(id);

DROP VIEW IF EXISTS v_customer_sales CASCADE;
CREATE VIEW v_customer_sales AS
SELECT c.id, c.name, c.country, c.region, c.phone,
       ch.name AS channel_name, c.channel,
       c.manager_id, m.name AS manager_name,
       c.opening_debt, c.opening_debt_on,
       COUNT(u.id)                            AS units,
       COALESCE(SUM(u.qty), 0)                AS qty,
       COALESCE(SUM(u.total_amount), 0)       AS amount,
       COUNT(DISTINCT u.order_no)             AS orders,
       MAX(u.started_on)                      AS last_order_on,
       --  Qarzga faqat CHIQIB KETGAN mahsulot qo'shiladi: buyurtma
       --  yozilgani yoki konver biriktirilgani hali qarz emas —
       --  mahsulot mijozda emas.
       COALESCE(SUM(u.total_amount) FILTER (WHERE u.status = 'shipped'), 0)
         AS shipped_amount,
       pay.paid AS paid_amount,
       (COALESCE(c.opening_debt, 0)
         + COALESCE(SUM(u.total_amount) FILTER (WHERE u.status = 'shipped'), 0)
         - pay.paid - qayt.amount + xs.amount)::numeric(16,2) AS balance,
       --  ★ MIJOZDAN QAYTGANI (qabul qilingani): qarzdan ayiriladi
       qayt.amount AS returned_amount,
       --  Ikkinchi menejer (izoh: sql/units.sql) — oxirida, 2-qoida.
       c.manager2_id, m2.name AS manager2_name,
       --  ★ XOM ASHYO SOTUVI (yuqorida) — qarzga qo'shiladi
       xs.amount AS mat_amount
FROM customers c
LEFT JOIN customer_channels ch ON ch.code = c.channel
LEFT JOIN workers m            ON m.id = c.manager_id
LEFT JOIN workers m2           ON m2.id = c.manager2_id
LEFT JOIN production_units u   ON u.customer_id = c.id AND u.status <> 'cancelled'
--  To'lovlar alohida LATERAL bilan: konverlar bilan bitta JOIN ga
--  qo'shilsa har to'lov har konverga ko'payib, summa bir necha barobar
--  bo'lib ketardi.
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(-f.amount_usd), 0)::numeric(16,2) AS paid
    FROM v_cash_flow f
   WHERE f.side_kind = 'customer' AND f.side_id = c.id) pay ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(i.qty * COALESCE(i.price, 0)), 0)::numeric(16,2) AS amount
    FROM cust_return_items i
    JOIN cust_returns r ON r.id = i.return_id
   WHERE r.status = 'accepted' AND r.customer_id = c.id) qayt ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(x.amount_usd), 0)::numeric(16,2) AS amount
    FROM mat_sales x WHERE x.status = 'ok' AND x.customer_id = c.id) xs ON true
WHERE c.active
GROUP BY c.id, c.name, c.country, c.region, c.phone, ch.name, c.channel,
         c.manager_id, m.name, c.opening_debt, c.opening_debt_on, pay.paid,
         qayt.amount, c.manager2_id, m2.name, xs.amount;

-- ═══════════════════════════════════════════════════ QARZDORLIK LENTASI
--
--  `v_customer_sales.balance` — mijozning BUGUNGI qarzi, bitta raqam.
--  Zavodga esa oraliq kerak: «1-sentabr holatiga qancha edi, oy ichida
--  qancha qo'shildi, 30-sentabrda qancha bo'ldi». Buning uchun balansni
--  emas, uni hosil qiladigan HARAKATLARNI sanasi bilan berish kerak —
--  shu view o'sha lenta.
--
--  Har qator bitta harakat:
--    `debit`  — QARZDOR: mijozning qarzi oshdi (mahsulot unga chiqdi)
--    `credit` — HAQDOR:  qarzi kamaydi (to'lov)
--
--  Sanasi yo'q harakat 1900-01-01 bo'ladi: u har qanday oraliqdan OLDIN
--  bo'lgan hisoblanadi, ya'ni «boshiga» ustuniga tushadi va yig'indidan
--  yo'qolib qolmaydi.
DROP VIEW IF EXISTS v_customer_ledger CASCADE;
CREATE VIEW v_customer_ledger AS
SELECT c.id                                           AS customer_id,
       COALESCE(c.opening_debt_on, DATE '1900-01-01') AS on_date,
       'opening'::text                                AS kind,
       'Boshlang''ich qarz'::text                     AS note,
       NULL::text                                     AS conveyor_no,
       NULL::text                                     AS order_no,
       --  Tomonga shu yerda ajratiladi: manfiy boshlang'ich qarz —
       --  QARZDOR ustunidagi minus emas, HAQDOR (korxona mijozga
       --  qarzdor, ya'ni oldindan to'lov).
       GREATEST(c.opening_debt, 0)::numeric(16,2)     AS debit,
       GREATEST(-c.opening_debt, 0)::numeric(16,2)    AS credit,
       --  Hujjatga o'tish uchun: chiqimda BUYURTMA id si (yuk xati),
       --  to'lovda esa OPERATSIYA id si va raqami (kirim orderi).
       --  Raqamning o'zi matn, id esa havola — solishtirma
       --  dalolatnomada qator bosilsa o'sha hujjat ochiladi.
       NULL::int  AS order_id,
       NULL::text AS doc_no,
       NULL::int  AS op_id
  FROM customers c
 WHERE COALESCE(c.opening_debt, 0) <> 0
UNION ALL
SELECT u.customer_id,
       COALESCE(u.ship_on, DATE '1900-01-01'),
       'ship'::text,
       --  ★ MAHSULOT NOMI VA TURI BIRGA (zavod qarori, 2026-10).
       --  Izohda faqat nom turardi — «Elizabetta — 6 ta» — va mijoz
       --  bilan yuzma-yuz o'tirganda u qaysi mahsulot ekanini
       --  aytmasdi: zavodda bitta nom IKKI guruhda uchraydi (Milano
       --  penal ham bor, Milano stul ham). Tayyor mahsulotda nom va
       --  turi birga o'qiladi — yuk xati, konver pasporti va ombor
       --  qoldig'i hammasi shunday yozadi va hujjat ulardan
       --  ajralib turmasligi kerak.
       (COALESCE(p.name, 'Mahsulot')
          || COALESCE(' · ' || g.name, '')
          || ' — ' || u.qty || ' ta')::text,
       u.conveyor_no::text,
       u.order_no::text,
       GREATEST(COALESCE(u.total_amount, 0), 0)::numeric(16,2),
       GREATEST(-COALESCE(u.total_amount, 0), 0)::numeric(16,2),
       (SELECT o2.id FROM orders o2 WHERE o2.order_no = u.order_no),
       NULL::text, NULL::int
  FROM production_units u
  LEFT JOIN products p       ON p.id = u.product_id
  LEFT JOIN product_groups g ON g.id = p.group_id
 WHERE u.status = 'shipped' AND u.customer_id IS NOT NULL
   AND COALESCE(u.total_amount, 0) <> 0
UNION ALL
--  ★ TO'LOVLAR. Mijoz tomonidagi pul harakati: undan chiqqani (to'lov)
--  HAQDOR, unga qaytarilgani QARZDOR. Ishora `v_cash_flow` da
--  allaqachon qo'yilgan, bu yerda faqat tomonga ajratiladi.
SELECT f.side_id,
       f.op_date,
       'payment'::text,
       --  Summa MODUL bilan: mijoz tomonida to'lov manfiy bo'lib turadi
       --  (pul undan chiqdi), lekin izohda «-12500000» degan raqam
       --  savol berdirardi — tomoni allaqachon HAQDOR ustunida.
       ('To''lov — ' || f.doc_no
         || CASE WHEN f.currency = 'UZS'
                 --  Ajratuvchi PROBEL: baza lokali vergul qo'yardi va
                 --  «12,500,000.00» degan raqam zavodda o'qilmaydi.
                 THEN ' · ' || REPLACE(TRIM(TO_CHAR(ABS(f.amount),
                        'FM999G999G999G990D00')), ',', ' ') || ' so''m'
                 ELSE '' END)::text,
       NULL::text,
       ord.order_no::text,
       GREATEST(f.amount_usd, 0)::numeric(16,2),
       GREATEST(-f.amount_usd, 0)::numeric(16,2),
       ord.id, f.doc_no, f.op_id
  FROM v_cash_flow f
  LEFT JOIN orders ord ON ord.id = f.order_id
 WHERE f.side_kind = 'customer'
UNION ALL
--  ★ MIJOZDAN QAYTGANI — HAQDOR: qarzi kamaydi. Chiqim qatori o'z
--  sanasida o'zgarmaydi (mijoz o'sha kuni haqiqatan olgan), qaytgani
--  esa O'Z kunida alohida qator — dalolatnomada ikkala hujjat ham
--  ko'rinadi (izoh: sql/warehouse.sql).
SELECT r.customer_id,
       r.ret_on,
       'return'::text,
       ('Qaytarildi — ' || COALESCE(p.name, 'Mahsulot')
          || COALESCE(' · ' || g.name, '')
          || ' — ' || i.qty || ' ta')::text,
       u.conveyor_no::text,
       u.order_no::text,
       GREATEST(-(i.qty * COALESCE(i.price, 0)), 0)::numeric(16,2),
       GREATEST(i.qty * COALESCE(i.price, 0), 0)::numeric(16,2),
       (SELECT o2.id FROM orders o2 WHERE o2.order_no = u.order_no),
       r.doc_no, NULL::int
  FROM cust_return_items i
  JOIN cust_returns r        ON r.id = i.return_id AND r.status = 'accepted'
  JOIN production_units u    ON u.id = i.unit_id
  LEFT JOIN products p       ON p.id = u.product_id
  LEFT JOIN product_groups g ON g.id = p.group_id
UNION ALL
--  ★ XOM ASHYO SOTUVI — QARZDOR (izoh: yuqorida, `mat_sales`)
SELECT x.customer_id, x.doc_on, 'mat_sale'::text,
       ('Xom ashyo sotuvi — ' || x.doc_no)::text,
       NULL::text, NULL::text,
       GREATEST(x.amount_usd, 0)::numeric(16,2),
       GREATEST(-x.amount_usd, 0)::numeric(16,2),
       NULL::int, x.doc_no, NULL::int
  FROM mat_sales x
 WHERE x.status = 'ok';

-- ════════════════════════════════════════════ KPI — OYLIK REJA
--
--  ★ ZAVOD QARORI (2026-09). Panel «qancha qildik» degan savolga
--  javob beradi, lekin javobning O'ZI yetarli emas: 76 ming dollar
--  ko'pmi yoki ozmi — buni faqat REJA bilan solishtirganda bilinadi.
--  Ilgari reja direktorning daftarida turardi va oy oxirida esdan
--  chiqardi.
--
--  Reja OY bo'yicha qo'yiladi: zavodning rejasi shunday tuziladi va
--  hisobot oyi ham shu (foyda-zarar bilan bir xil o'q).
--
--  ★ KO'RSATKICH RO'YXATI KODDA, reja esa BAZADA — va bu 4-qoidaga
--  zid emas: ro'yxat ma'lumot emas, KODNING o'zi. Har ko'rsatkich
--  aniq bir SQL javobiga bog'langan («chiqib ketgan savdo» —
--  v_sales_orders dagi summa) va uni bazadan o'qib bo'lmaydi.
--  Raqamni esa zavod qo'yadi va u har oy o'zgaradi.
--
--  Bo'lim va ko'rsatkich MATN bo'lib saqlanadi, id emas: ro'yxat
--  kodda turadi va id bilan bog'lansa har yangi ko'rsatkich uchun
--  migratsiya yozish kerak bo'lardi.
CREATE TABLE IF NOT EXISTS kpi_targets (
  id      SERIAL PRIMARY KEY,
  bolim   TEXT NOT NULL,
  metric  TEXT NOT NULL,
  mon     DATE NOT NULL,
  target  NUMERIC(16,2) NOT NULL,
  note    TEXT,
  created_by INT REFERENCES workers(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by INT REFERENCES workers(id),
  updated_at TIMESTAMPTZ,
  --  Bitta oyga bitta reja: ikkinchisi yozilsa qaysi biri haqiqiy
  --  ekani noaniq qolardi. Qayta yozilsa USTIGA yoziladi.
  UNIQUE (bolim, metric, mon)
);

CREATE INDEX IF NOT EXISTS kpi_targets_oy_idx ON kpi_targets (mon, bolim);

-- ══════════════════════════════════════════════ ISH HAQI — HISOBLANDI
--
--  ★ OYMA-OY: HISOBLANDI · TO'LANDI (zavod qarori, 2026-10). Oylik
--  kassadan chiqardi va kimga berilgani yozilardi (`cash_ops.staff_id`),
--  lekin QANCHA BERILISHI KERAK EDI degan raqam hech qayerda yo'q edi —
--  ya'ni «kimga qancha qarzmiz» degan savolga javob kassirning
--  daftarida qolardi.
--
--  Bu jadval faqat HISOBLANGANINI saqlaydi. To'langani alohida
--  yozilmaydi: u kassaning O'ZIDAN o'qiladi (`staff_id` bilan yozilgan
--  har operatsiya, foyda-zarar oyi bo'yicha) — ikkinchi nusxa bir kun
--  kassadan ajralib ketardi.
--
--  Valyuta bo'yicha ALOHIDA va kurs YO'Q: so'mda hisoblangan oylik
--  so'mda to'lanadi va ikkalasini dollarga aylantirish kurs farqidan
--  yolg'on qoldiq chiqarardi (kassadagi «so'm va dollar — ikkita
--  alohida pul» bilan bir xil qoida).
CREATE TABLE IF NOT EXISTS payroll_accruals (
  id         SERIAL PRIMARY KEY,
  worker_id  INT NOT NULL REFERENCES workers(id),
  month      DATE NOT NULL CHECK (month = date_trunc('month', month)::date),
  currency   TEXT NOT NULL DEFAULT 'UZS' CHECK (currency IN ('UZS', 'USD')),
  amount     NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  note       TEXT,
  created_by INT REFERENCES workers(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (worker_id, month, currency)
);
CREATE INDEX IF NOT EXISTS payroll_accruals_month_idx ON payroll_accruals (month);

--  ★ ISH HAQI BOSHLANG'ICH QOLDIG'I (zavod qarori, 2026-11). Tizimdan
--  oldin ikki xil hisob qolgan: BERILMAGAN oylik (korxona xodimga
--  qarzdor) va xodimga BERILGAN qarz (xodim korxonaga qarzdor).
--  Ikkalasi bitta ISHORALI maydonda — ish haqi «oxiriga» si bilan bir
--  xil tomon: musbat — korxona qarzdor, manfiy — xodim qarzdor.
--  Kassadagi `opening_*` (qo'ldagi pul) BOSHQA narsa: u kassaning puli.
--  Hisobotda «Oy boshiga» ning ICHIDA turadi, sanasidan qat'i nazar
--  (qarzdorlikdagi `kind = 'opening'` bilan bir xil qoida).
ALTER TABLE workers ADD COLUMN IF NOT EXISTS pay_open_uzs  NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE workers ADD COLUMN IF NOT EXISTS pay_open_usd  NUMERIC(16,2) NOT NULL DEFAULT 0;
ALTER TABLE workers ADD COLUMN IF NOT EXISTS pay_open_on   DATE;
ALTER TABLE workers ADD COLUMN IF NOT EXISTS pay_open_note TEXT;

-- ═════════════════════════════════════════════════════ ISHBAY OYLIK
--
--  ★ BO'LIMDAN O'TGANDA HISOBLANADI (zavod qarori, 2026-11). Stul
--  tsexida ish DONA bilan to'lanadi: Zborka karkas bir stul uchun
--  3,8 $, Shkurka 2,2 $ … Narx BO'LIMDA (`sections.piece_rate`, $ bir
--  donaga) — kodda emas (4-qoida): zavod narxni o'zgartirsa bitta
--  katakcha tahrirlanadi, yangi bo'lim qo'shilsa unga narx yoziladi.
--
--  Hisob konver bo'limdan KETAYOTGANDA yoziladi: ish o'sha bo'limda
--  bajarildi. Usta o'tkazishda o'sha bo'limning xodimlaridan BIRINI
--  tanlaydi (`workers.section_id`) va pul unga yoziladi.
--
--  Har yozuv HARAKATGA bog'langan (`move_id`): oxirgi o'tkazish
--  orqaga qaytarilsa (`production.undo`) ishbay yozuvi ham birga
--  o'chadi — o'tmagan ishga pul qolmasin. Narx yozuv bilan QOTADI:
--  ertaga narx o'zgarsa kechagi ish qayta hisoblanmaydi.
ALTER TABLE sections ADD COLUMN IF NOT EXISTS piece_rate NUMERIC(10,2)
  CHECK (piece_rate IS NULL OR piece_rate > 0);

CREATE TABLE IF NOT EXISTS piece_work (
  id          SERIAL PRIMARY KEY,
  move_id     INT UNIQUE REFERENCES unit_moves(id) ON DELETE CASCADE,
  conveyor_no TEXT NOT NULL,
  product_id  INT REFERENCES products(id),
  section_id  INT NOT NULL REFERENCES sections(id),
  worker_id   INT NOT NULL REFERENCES workers(id),
  qty         INT NOT NULL CHECK (qty > 0),
  rate        NUMERIC(10,2) NOT NULL CHECK (rate > 0),
  amount      NUMERIC(14,2) GENERATED ALWAYS AS (qty * rate) STORED,
  work_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by  INT REFERENCES workers(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS piece_work_worker_idx ON piece_work (worker_id, work_date);
CREATE INDEX IF NOT EXISTS piece_work_conv_idx   ON piece_work (conveyor_no, section_id);

--  ★ MODEL BO'YICHA NARX (zavod qarori, 2026-11). Bo'lim narxi umumiy
--  qoida, lekin ba'zi modelda ish boshqacha: Onix stulning Zborkasi
--  3,8 $ emas, 2 $. Mahsulot narxi bo'limnikidan USTUN, bo'sh bo'lsa
--  bo'limniki olinadi (`ishbayKerak`, `modules/units.js`). Narx saytdan
--  qo'yiladi (`/ishbay.html`), kodga model nomi yozilmaydi.
--  ★ TSEX BOSHLIG'I — T/M OMBORGA KIRGAN HAR DONADAN (zavod qarori,
--  2026-11). Stul tsexining boshlig'i har stuldan 1,5 $ oladi, lekin
--  bo'limdan o'tganda emas: mahsulot T/M omborga QABUL qilinganda
--  (`acceptStock`). Kim va qancha — TSEXDA (`shops.head_*`), kodga ism
--  yozilmaydi (4-qoida). Yozuv o'sha `piece_work` ga tushadi
--  (`kind = 'boshliq'`, `unit_id`): ish haqi «hisoblandi» si ham,
--  tannarx ham uni o'zi oladi. Ombor qabuli qaytarilsa yozuv o'chadi.
ALTER TABLE shops ADD COLUMN IF NOT EXISTS head_worker_id INT REFERENCES workers(id);
ALTER TABLE shops ADD COLUMN IF NOT EXISTS head_piece_rate NUMERIC(10,2)
  CHECK (head_piece_rate IS NULL OR head_piece_rate > 0);
ALTER TABLE piece_work ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'bolim';
ALTER TABLE piece_work ADD COLUMN IF NOT EXISTS unit_id INT
  REFERENCES production_units(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS product_piece_rates (
  product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  section_id INT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  rate       NUMERIC(10,2) NOT NULL CHECK (rate > 0),
  PRIMARY KEY (product_id, section_id)
);

--  Zavod bergan narxlar — bir martalik: keyin saytdan yoki bazadan
--  o'zgartirilgani keyingi deploy'da qaytarib qo'yilmasin.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'ishbay-stul') THEN
    UPDATE sections s SET piece_rate = v.rate
      FROM (VALUES ('STU-ZBOR', 3.80), ('STU-SHKUR', 2.20), ('STU-AST', 1.30),
                   ('STU-ASTSH', 2.20), ('STU-LAK', 2.60), ('STU-QOPL', 4.00))
           AS v(code, rate)
     WHERE s.code = v.code;
    INSERT INTO migration_flags (key) VALUES ('ishbay-stul');
  END IF;
END $$;
