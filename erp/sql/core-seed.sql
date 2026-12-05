-- ============================================================================
--  YADRO SPRAVOCHNIGI: huquqlar va rollar
--
--  Huquqlar bo'lajak modullar uchun ham oldindan yozilgan. Modul kodi hali
--  yozilmagan bo'lsa ham huquq mavjud bo'ladi — modul qo'shilganda rollarni
--  qayta o'ylab chiqish shart bo'lmaydi.
-- ============================================================================

INSERT INTO permissions (code, module, name) VALUES
  -- Ishlab chiqarish (ishlayapti)
  ('production.view',   'production', 'Ishlab chiqarishni ko''rish'),
  ('production.entry',  'production', 'Bo''limdan dona o''tkazish, brak, to''xtash'),
  --
  --  ★ ORQAGA QAYTARISH — ALOHIDA HUQUQ, va u FAQAT administratorda
  --  (zavod qarori, 2026-10). «O'tkazish» kuniga o'nlab marta
  --  bosiladi va uning yonida turgan «qaytarish» ham o'sha qo'l
  --  bilan bosilardi: harakat yozuvi ham, jamlanma hisobot ham
  --  o'chadi, ya'ni TARIX jimgina qayta yoziladi va buni keyin hech
  --  narsa aytmasdi. Ustasida esa ikkinchi yo'l bor — konverni
  --  keyingi bo'limdan qaytarib o'tkazish; u tarixni saqlaydi.
  --  Ro'yxatda hech kimga berilmaydi: administrator uni «hamma
  --  huquq» qatori bilan oladi (`sales.fix`, `cash.fix` bilan bir
  --  xil idiom va bir xil sabab).
  ('production.undo',   'production', 'Oxirgi o''tkazishni qaytarish'),
  --  Konverni OCHISH endi bu huquqda emas: kiritilgani tasdiqdan
  --  o'tadi (izoh: `modules/units.js`, `POST /`). Bu huquq jurnalni
  --  TO'LDIRISH: zakaz, mijoz, narx, rang, mato.
  ('production.units',  'production', 'Konver jurnali: zakaz/mijoz/narx/rang'),
  ('production.manage', 'production', 'Marshrut, reja, bo''lim quvvati, spravochnik'),
  -- Jamlanma hisobotlar: zavod ko'rinishi va boshqaruv paneli. Jurnaldan
  -- alohida, chunki jurnalni sotuvchi ham ko'radi (o'z buyurtmasi qayerda
  -- turganini biladi), zavod yuklamasi esa uning ishi emas.
  ('production.reports','production', 'Zavod ko''rinishi va boshqaruv paneli'),
  --  ★ KONVER SO'ROVI ikki huquqqa bo'lingan (izoh: sql/units.sql).
  --  So'rashni tsex boshlig'i qiladi, ochishni esa direktor: konverning
  --  ochilishi xom ashyoga, ishbay oylikka va ombor qoldig'iga tegadi.
  --  `production.units` dan alohida: u konverni TO'G'RIDAN-TO'G'RI
  --  ochadi, bu esa faqat navbatga qo'yadi.
  ('production.request','production', 'Konver so''rovi: tsex boshlig''i yozadi'),
  --  ★ MUDDAT REJASI. Stulda sana marshrutdan o'zi chiqadi, korpusda esa
  --  tsex boshlig'i qo'yadi (izoh: sql/register.sql, `shops.plan_auto`) —
  --  shuning uchun unga jurnalni ochmaydigan alohida huquq kerak: u
  --  faqat REJA sanalarini yozadi, konverning o'ziga tegmaydi.
  ('production.plan',   'production', 'Muddat rejasi: tsexdan chiqish sanasi'),
  ('production.approve','production', 'Konver so''rovini tasdiqlash'),
  -- Xom ashyo va tayyor mahsulot ombori (rejada)
  ('warehouse.view',    'warehouse',  'Ombor qoldiqlarini ko''rish'),
  ('warehouse.move',    'warehouse',  'Kirim / chiqim / ko''chirish'),
  ('warehouse.manage',  'warehouse',  'Inventarizatsiya, hisobdan chiqarish'),
  -- Xom ashyo omborlarini ko'rish. T/M ombordan alohida: savdo tayyor
  -- mahsulotni ko'radi, xom ashyoni esa ta'minot va o'z mudiri.
  ('warehouse.material','warehouse',  'Xom ashyo omborlarini ko''rish'),
  --  ★ XOM ASHYO MODULI (zavod qarori, 2026-09). Tayyor mahsulot
  --  ombori bilan bir xil huquqlar yozilmadi: u yerda konver yuradi,
  --  bu yerda esa material — va ularni bitta odam yuritmaydi.
  --  Uch huquq, uch xil odam:
  --    view    — spravochnik va qoldiq (rahbariyat, ta'minot);
  --    request — tsex boshlig'i: talabnoma yozadi va sarfni yozadi;
  --    manage  — xom ashyo ombori xodimi: tayyorlaydi va chiqaradi.
  ('materials.view',    'materials',  'Xom ashyo spravochnigi va qoldig''i'),
  ('materials.request', 'materials',  'Talabnoma yozish va sarfni yozish'),
  ('materials.manage',  'materials',  'Xom ashyo ombori: kirim, chiqim, tayyorlash'),
  -- Ta'minot (rejada)
  ('purchasing.view',   'purchasing', 'Ta''minotchilar va buyurtmalarni ko''rish'),
  ('purchasing.manage', 'purchasing', 'Ta''minot buyurtmasi berish'),
  -- Savdo va mijozlar (rejada)
  ('sales.view',        'sales',      'Mijozlar va sotuvni ko''rish'),
  ('sales.manage',      'sales',      'Sotuv, zakaz, jo''natma'),
  --  ★ CHEGIRMAGA RUXSAT (zavod qarori, 2026-09). Menejer narxni
  --  oshira oladi, tushira olmaydi — lekin haqiqiy kelishuvda
  --  chegirma kerak bo'ladi va yo'l butunlay yopilmadi: past narx
  --  yozilgan buyurtma tasdiq kutadi. Qarorni DIREKTOR beradi, savdo
  --  boshlig'i emas: narx siyosati uning ishi. Ismi kodga
  --  yozilmaydi (4-qoida) — bu huquq, lavozim emas.
  ('sales.discount',    'sales',      'Narxdan past sotishga ruxsat'),
  --  ★ CHIQIB KETGAN BUYURTMANI TUZATISH (zavod qarori, 2026-09).
  --  Jo'natilgan buyurtma savdo uchun YOPIQ va shunday qolishi kerak:
  --  uning qatorlari mijoz imzolagan yuk xati, summasi esa uning
  --  qarzi. Lekin xato bo'ladi — mijoz adashib tanlanadi, narx
  --  boshqa yoziladi — va tuzatadigan yo'l umuman yo'q edi: konver
  --  jurnaldan ham chiqib ketgan.
  --
  --  Huquq ALOHIDA va u FAQAT administratorda: `sales.manage` bor
  --  har menejer chiqib ketgan hujjatni qayta yoza olsa, qarz
  --  jimgina o'zgarib turardi. Ro'yxatda hech kimga berilmaydi —
  --  administrator uni «hamma huquq» qatori bilan oladi (pastda).
  ('sales.fix',         'sales',      'Chiqib ketgan buyurtmani tuzatish'),
  --  ★ KPI REJASINI QO'YISH. Ko'rish huquqi ALOHIDA emas: har savdo
  --  xodimi O'Z raqamini ko'radi (doira bilan), reja qo'yadigan odam
  --  esa qo'l ostidagilarnikini ham. Direktor va administrator savdo
  --  bo'lim boshlig'iga, boshliq esa o'z menejerlariga qo'yadi.
  ('sales.kpi',         'sales',      'Savdo KPI rejasini qo''yish'),
  -- Kassa (rejada)
  ('cash.view',         'cash',       'Kassa hisobotlarini ko''rish'),
  ('cash.entry',        'cash',       'Kirim / chiqim kiritish'),
  ('cash.manage',       'cash',       'Kassa yopish, tuzatish, tasdiqlash'),
  --  ★ FAQAT BANK HISOB RAQAMI (zavod qarori, 2026-12) — buxgalter.
  --  Bankka kirim, bankdan chiqim, bank yozuvini tuzatish va bekor
  --  qilish; asosiy kassa, xodimlar puli va hisobotlar yopiq
  --  (izoh: modules/cash.js, `bankchi`).
  ('cash.bank',         'cash',       'Faqat bank hisob raqami: kirim, chiqim, tuzatish'),
  --
  --  ★ SUMMANI TUZATISH — ALOHIDA HUQUQ, va u FAQAT administratorda.
  --  `cash.manage` bor har kassir yozilgan operatsiyaning summasini
  --  qayta yoza olsa, mijozning va ta'minotchining qarzi hamda kassa
  --  qoldig'i ekrandan jimgina o'zgarib turardi — pulning o'zi esa
  --  haqiqatda bo'lib o'tgan harakat. `sales.fix` bilan bir xil
  --  idiom va bir xil sabab: ro'yxatda hech kimga berilmaydi,
  --  administrator uni «hamma huquq» qatori bilan oladi (pastda).
  ('cash.fix',          'cash',       'Kassa operatsiyasining summasini tuzatish'),
  -- Maosh (rejada)
  ('payroll.view',      'payroll',    'Maosh hisobotlarini ko''rish'),
  ('payroll.manage',    'payroll',    'Maosh hisoblash va to''lash'),
  --  ★ O'Z TSEXINING ISH HAQI (zavod qarori, 2026-11): tsex boshlig'i
  --  o'z odamlarining hisoblangan va to'langanini KO'RADI — faqat
  --  o'qish va faqat tsex doirasidagi xodimlar (`modules/payroll.js`).
  ('payroll.shop',      'payroll',    'O''z tsexining ish haqini ko''rish'),
  --  ★ O'Z TSEXINING TANNARXI (zavod qarori, 2026-11): stul boshlig'iga
  --  stul konverlari — faqat o'qish, tsex doirasi (`modules/cost.js`).
  ('cost.shop',         'reports',    'O''z tsexining tannarxini ko''rish'),
  --  ★ NORMATIV TANNARX (zavod qarori, 2026-11): faqat direktor va
  --  administrator ko'radi va qo'yadi — Narxlar sahifasidagi ustun,
  --  Excel va foyda-zarardagi «shundan normativ» qatori.
  ('cost.std',          'reports',    'Normativ tannarxni ko''rish va qo''yish'),
  -- Boshqaruv
  --  ★ OYLIK HISOBOTI (zavod qarori, 2026-12) — direktor va administrator:
  --  har xodim oyma-oy hisoblandi · to'landi, qaysi modda va kassadan.
  ('payroll.report',    'payroll',    'Oylik hisoboti: hisoblandi, to''landi, modda'),
  ('admin.users',       'admin',      'Xodim va rollarni boshqarish'),
  ('admin.audit',       'admin',      'Audit jurnalini ko''rish')
ON CONFLICT (code) DO NOTHING;

-- Rollar. surface — bu rol qaysi ko'rinishda ishlaydi:
--   web     — brauzer (kompyuter, ofis)
--   miniapp — Telegram Mini App (telefon)
--   bot     — faqat bot xabarlari, interfeys yo'q
INSERT INTO roles (code, name, surface, sort) VALUES
  ('admin',        'Administrator',           'web',     1),
  --  ★ TA'SISCHI — FAQAT KO'RADI (zavod qarori, 2026-10). Korxona
  --  egasi kun bo'yi dasturda ishlamaydi: u raqamni o'qiydi —
  --  foyda-zarar, pul oqimi, aylanma kapital, qarzdorlik, savdo,
  --  ishlab chiqarish va ombor.
  --
  --  Direktor roli unga to'g'ri kelmaydi: unda `cash.manage` bor,
  --  ya'ni ta'sischi bexosdan kassa operatsiyasini bekor qilib
  --  qo'yishi mumkin edi — va buni faqat oy oxirida, qoldiq
  --  solishtirilganda bilinardi. Ko'rish roli hech narsani
  --  buzolmaydi, ya'ni unga BUTUN zavodni ochish xavfsiz.
  ('tasischi',     'Ta''sischi',              'web',     2),
  ('direktor',     'Direktor',                'web',     3),
  ('ishlab_boshl', 'Ishlab chiqarish boshlig''i','web',  4),
  ('kirituvchi',   'Ma''lumot kirituvchi',    'web',     5),
  ('tsex_usta',    'Tsex ustasi',             'miniapp', 6),
  ('operator',     'Bo''lim operatori',       'miniapp', 7),
  ('omborchi',     'Ombor mudiri',            'web',     8),
  ('taminotchi',   'Ta''minotchi',            'web',     9),
  --  ★ SAVDO BO'LIM BOSHLIG'I — ALOHIDA LAVOZIM (zavod qarori, 2026-09).
  --
  --  Ilgari u ham «Sotuv menejeri» deb yozilardi va farqi faqat
  --  DOIRASIDA edi: yo'nalish tanlanmagan, «Faqat o'zinikini»
  --  belgilanmagan. Huquqi baribir bir xil, lekin ekranda va hujjatda
  --  uning yonida noto'g'ri lavozim turardi — zavodda bu ikki xil odam
  --  va menejerni boshliq deb o'qish chalkashlik berardi.
  --
  --  Huquqlari `sotuvchi` dan KO'CHIRILADI (pastda), ya'ni ikkinchi
  --  ro'yxat yozilmadi: menejerga qo'shilgan huquq boshliqqa ham o'zi
  --  tushadi. Farqi faqat doirasida qolaveradi — boshliqda u bo'sh
  --  bo'ladi va u butun savdoni ko'radi.
  ('savdo_boshliq','Savdo bo''lim boshlig''i', 'web',     9),
  ('sotuvchi',     'Sotuv menejeri',          'web',    10),
  ('kassir',       'Kassir',                  'web',    11),
  ('buxgalter',    'Buxgalter',               'web',    12),
  ('hr',           'HR / kadrlar',            'web',    13),
  --  ★ XOM ASHYO OMBORI — ALOHIDA ODAM (zavod qarori, 2026-09).
  --  Tayyor mahsulot ombori mudiri bilan bitta rolga qo'shilmadi:
  --  u yerda konver sanaladi va mijozga chiqariladi, bu yerda esa
  --  material tsexga beriladi — ikki xil ish, ikki xil odam.
  ('xom_ombor',    'Xom ashyo ombori',        'web',    14)
ON CONFLICT (code) DO NOTHING;

--  Eski bazada tartib eskicha qolgan (`ON CONFLICT DO NOTHING` uni
--  tegmaydi): boshliq menejerning USTIDA tursin — ro'yxat lavozim
--  bo'yicha o'qiladi. Rol tartibi saytdan tahrirlanmaydi, shuning uchun
--  `migration_flags` kerak emas: qoida kodda va har migratsiyada
--  o'rnatiladi.
UPDATE roles SET sort = 10 WHERE code = 'sotuvchi'  AND sort <> 10;
UPDATE roles SET sort = 11 WHERE code = 'kassir'    AND sort <> 11;
UPDATE roles SET sort = 12 WHERE code = 'buxgalter' AND sort <> 12;
UPDATE roles SET sort = 13 WHERE code = 'hr'        AND sort <> 13;

-- Admin — hamma huquq
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'admin', code FROM permissions ON CONFLICT DO NOTHING;


-- ★ TA'SISCHI — HAMMA NARSANI KO'RADI, HECH NARSAGA TEGMAYDI
--
--  Ro'yxat `%.view` dan O'ZI yig'iladi, bitta-bitta sanalmaydi:
--  ertaga yangi modul qo'shilsa uning ko'rish huquqi ta'sischiga
--  O'ZI tushadi va «nega yangi hisobot menga ochilmayapti» degan
--  savol chiqmaydi (direktornikida ham AYNAN shu idiom).
--
--  Ustiga uchtasi: ishlab chiqarish hisobotlari (zavod ko'rinishi va
--  panel — `production.view` ularni ochmaydi), audit jurnali («kim
--  nima qildi» — egasining savoli) va xom ashyo ko'rinishi.
--
--  Yozadigan huquq BITTASI HAM yo'q: na kassa, na tasdiqlash, na
--  chegirma. Shuning uchun unga butun zavodni ochish xavfsiz.
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'tasischi', code FROM permissions WHERE code LIKE '%.view'
UNION ALL SELECT 'tasischi', 'production.reports'
UNION ALL SELECT 'tasischi', 'admin.audit'
ON CONFLICT DO NOTHING;


-- Direktor — hamma narsani ko'radi, kassani tasdiqlaydi
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'direktor', code FROM permissions WHERE code LIKE '%.view'
UNION ALL SELECT 'direktor', 'cash.manage'
UNION ALL SELECT 'direktor', 'production.reports'
--  Direktor konver so'rovini TASDIQLAYDI: qolgan hamma joyda u faqat
--  qaraydi, bu esa uning qarori (izoh: sql/units.sql).
UNION ALL SELECT 'direktor', 'production.approve'
--  Chegirmani ham DIREKTOR tasdiqlaydi: narx siyosati uning ishi.
UNION ALL SELECT 'direktor', 'sales.discount'
UNION ALL SELECT 'direktor', 'cost.std'
UNION ALL SELECT 'direktor', 'admin.audit'
UNION ALL SELECT 'direktor', 'payroll.report'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code) VALUES
  ('ishlab_boshl', 'production.view'),  ('ishlab_boshl', 'production.entry'),
  ('ishlab_boshl', 'production.units'), ('ishlab_boshl', 'production.manage'),
  ('ishlab_boshl', 'production.request'), ('ishlab_boshl', 'production.approve'),
  ('ishlab_boshl', 'production.plan'),
  ('ishlab_boshl', 'production.reports'), ('ishlab_boshl', 'warehouse.view'),
  ('ishlab_boshl', 'warehouse.material'),
  --  Xom ashyo: boshliq butun zavodning talabnomasini ko'radi va o'zi
  --  ham yozadi — tsexlar uning ostida.
  ('ishlab_boshl', 'materials.view'), ('ishlab_boshl', 'materials.request'),

  -- Ma'lumot kirituvchining ishi BITTA: ishlab chiqarishga kiradigan
  -- konverni yozib berish. Kiritgani TASDIQDAN o'tadi (izoh:
  -- sql/units.sql) — tasdiqlash direktor, ishlab chiqarish boshlig'i va
  -- administratorda. Jurnal, boshlang'ich qoldiq va hisobotlar unda
  -- YO'Q (pastdagi DELETE'lar).
  ('kirituvchi',   'production.entry'), ('kirituvchi', 'production.request'),

  -- Tsex ustasida FAQAT o'tkazish huquqi. production.view jurnal, zavod
  -- ko'rinishi va panelni ochadi — ustaga bularning hammasi ortiqcha
  -- ma'lumot: u kuniga bitta ekranga qaraydi va bitta tugma bosadi.
  -- Ortiqcha sahifa foyda bermaydi, faqat chalkashtiradi.
  --  Tsex boshlig'i ishlab chiqarishga nima kirishini o'zi rejalashtiradi,
  --  lekin konverni o'zi ochmaydi — so'rov yozadi (izoh: sql/units.sql).
  ('tsex_usta',    'production.entry'), ('tsex_usta', 'production.request'),
  ('tsex_usta',    'production.plan'),
  --  ★ TSEX OMBORI BOSHLIQNIKI (zavod qarori, 2026-09). Talabnomani
  --  u yozadi (qaysi ombordan, nima, qancha, qachon kerak) va sarfni
  --  ham u yozadi. Qaysi ombor uniki ekani KODDA emas: ombor tsexga
  --  biriktiriladi (`warehouses.shop_id`), xodimda esa tsex doirasi
  --  bor — ismlar kodga yozilmaydi (4-qoida).
  ('tsex_usta',    'materials.view'), ('tsex_usta', 'materials.request'),
  ('operator',     'production.entry'),

  -- Ombor mudiri: zavodning HAMMA omborini ko'radi — tayyor mahsulot,
  -- vitrinalar va xom ashyo. U qabul qiladi, qoldiqni yuritadi,
  -- inventarizatsiya qiladi. warehouse.manage va warehouse.material hali
  -- kodda to'liq ishlatilmaydi — modullar qo'shilganda rolni qayta ochish
  -- shart bo'lmasin.
  ('omborchi',     'warehouse.view'), ('omborchi', 'warehouse.move'),
  ('omborchi',     'warehouse.manage'), ('omborchi', 'warehouse.material'),
  --  ★ XOM ASHYO OMBORLARI `materials.view` GA O'TDI (izoh:
  --  sql/warehouse.sql), shuning uchun huquq shu yerga ham
  --  qo'shiladi: zavod qarori «ombor mudiri zavodning HAMMA omborini
  --  ko'radi» degan edi va uni refaktoring jimgina bekor qila
  --  olmaydi. Faqat KO'RISH: `materials.manage` unda yo'q — material
  --  kiritish va tsexga berish xom ashyo xodimining ishi.
  ('omborchi',     'materials.view'),

  ('taminotchi',   'purchasing.view'), ('taminotchi', 'purchasing.manage'),
  ('taminotchi',   'warehouse.view'), ('taminotchi', 'warehouse.material'),
  --  Ta'minotchi xom ashyoni SOTIB OLADI: qoldiqni ko'rishi kerak
  --  (nima tugadi), lekin tsexga berish ombor xodimining ishi.
  ('taminotchi',   'materials.view'),

  --  ★ XOM ASHYO OMBORI XODIMI. Talabnomani ko'radi, tayyorlaydi va
  --  chiqaradi; chiqarilgan material avtomat tsex omboriga tushadi.
  --  Tayyor mahsulot ombori unga ochilmaydi — u boshqa odamning ishi.
  ('xom_ombor',    'materials.view'), ('xom_ombor', 'materials.manage'),
  ('xom_ombor',    'purchasing.view'),

  -- Sotuv menejeriga ishlab chiqarishdan FAQAT jurnal: o'z buyurtmasi
  -- qaysi bo'limda turganini bilishi kerak. Zavod yuklamasi, panel va
  -- konver yaratish — ishlab chiqarishning ishi. T/M ombor qoldig'i esa
  -- kerak: nima sotishga tayyor turganini ko'rmasa savdo qila olmaydi.
  ('sotuvchi',     'sales.view'), ('sotuvchi', 'sales.manage'),
  ('sotuvchi',     'warehouse.view'), ('sotuvchi', 'production.view'),
  --  Pulni mijozdan MENEJER oladi: dasturda mijozni tanlab kirim
  --  qiladi va mijozning qarzi o'sha zahoti kamayadi. `cash.entry`
  --  unga faqat SHUNI beradi — pul o'z qo'lida qoladi, kassa
  --  qoldig'i va boshqa operatsiyalar ko'rinmaydi ham (modules/cash.js).
  ('sotuvchi',     'cash.entry'),
  --  ★ QO'LIDAGI PULNI SARFLAGAN XODIM HISOBOT BERADI. Ombor mudiri va
  --  ishlab chiqarish boshliqlari podotchyot oladi va nimaga
  --  sarflaganini O'ZI yozadi — kassirga og'zaki aytib, u yozib
  --  o'tirmaydi. `cash.entry` shuni beradi, boshqa hech narsani:
  --  kassa qoldig'i ham, boshqa xodimning puli ham ko'rinmaydi.
  --
  --  Nimaga sarflashi mumkinligi esa XODIMDA belgilanadi
  --  (`worker_expense_groups`, izoh: sql/cash.sql): tsex boshliqlari
  --  faqat oylik uchun, ombor mudiri hamma harajat uchun.
  ('omborchi',     'cash.entry'),
  ('ishlab_boshl', 'cash.entry'),
  --  ★ TSEX BOSHLIG'I HAM PODOTCHYOT OLADI. Yuqoridagi izoh buni
  --  allaqachon aytib turardi («tsex boshliqlari faqat oylik uchun»),
  --  lekin huquqning O'ZI berilmagan edi: qo'lida pul turgan boshliq
  --  sarfini yoza olmasdi — «Mening pulim» sahifasi unga umuman
  --  ochilmasdi va pul kassirga og'zaki aytilib qolardi.
  --
  --  Huquqning o'zi hech kimga pul BERMAYDI: kassa qoldig'i ham,
  --  boshqa xodimning puli ham ko'rinmaydi, va «Qo'liga pul beriladi»
  --  belgisi qo'yilmagan boshliqda sahifa bo'sh turadi — server ham
  --  rad etadi (`modules/cash.js`, `can_hold_cash`).
  ('tsex_usta',    'cash.entry'),
  ('tsex_usta',    'payroll.shop'),
  ('tsex_usta',    'cost.shop'),
  --  Ta'minotchi ham: u bozorga naqd pul bilan boradi va qaytib kelib
  --  nimaga sarflaganini yozadi — bu roldagi odamning asosiy ishi.
  --  Yuqoridagi izoh («ta'minotchi bozorga ketgan») buni allaqachon
  --  aytib turardi, huquqning o'zi esa berilmagan edi.
  ('taminotchi',   'cash.entry'),
  --  ★ KONVER KIRITADIGAN XODIMGA OMBOR QOLDIG'I. U ertaga nima
  --  so'rashni hal qilish uchun javonda nechta turganini bilishi
  --  kerak edi — ilgari buni tsex boshlig'idan so'rab yurardi.
  --  Tsex doirasi u yerda ham ishlaydi: stul kiritadigan odamga
  --  faqat stullar ko'rinadi (izoh: modules/warehouse.js, `typeScope`).
  ('kirituvchi',   'warehouse.view'),

  --  Kassir pulni sanab oladi, chiqim qiladi va tuzatadi — ya'ni
  --  `cash.manage`. `cash.entry` ning o'zi faqat «o'z qo'lidagi pul»
  --  degani va kassirga yetmaydi.
  ('kassir',       'cash.view'), ('kassir', 'cash.entry'),
  ('kassir',       'cash.manage'),

  ('buxgalter',    'cash.bank'),

  ('hr',           'payroll.view'), ('hr', 'admin.users')
ON CONFLICT DO NOTHING;

-- Ustadan ortiqcha huquqni olib tashlaymiz: rol oldin jurnalni ham
-- ochardi. Rol huquqlari saytdan tahrirlanmaydi, shuning uchun bu yerda
-- e'lon qilingan ro'yxat yagona haqiqat — qo'lda berilgan huquq bilan
-- to'qnashmaydi.
DELETE FROM role_permissions
 WHERE role_code = 'tsex_usta' AND permission_code = 'production.view';

-- ★ BUXGALTERGA FAQAT BANK (zavod qarori, 2026-12). Ilgari unda
-- kassirning to'liq huquqi bor edi: asosiy kassa, xodimlar qo'lidagi
-- pul va moliyaviy hisobotlar. Endi `cash.bank` (yuqorida) — bank
-- hisob raqamidagi kirim/chiqim, xolos.
DELETE FROM role_permissions
 WHERE role_code = 'buxgalter' AND permission_code IN ('cash.view', 'cash.manage');
-- Savdo, ombor va ish haqi ham (zavod qarori, 2026-12): buxgalterning
-- menyusida faqat «Bank va kassa» qoladi.
DELETE FROM role_permissions
 WHERE role_code = 'buxgalter'
   AND permission_code IN ('payroll.view', 'payroll.manage',
                           'warehouse.view', 'sales.view');

-- Ombor mudiridan ham xuddi shunday. production.view unga jurnal, zavod
-- ko'rinishi, panel va mijozlarni ochardi — ular boshqa odamning ishi.
-- Kerakli hamma narsa T/M ombor sahifasining o'zida: qabul qilish
-- ro'yxati, qoldiq va kirim/chiqim. Konver qayerda turgani kerak bo'lsa,
-- bu qatorni o'chirish kifoya.
DELETE FROM role_permissions
 WHERE role_code = 'omborchi' AND permission_code = 'production.view';

-- Sotuvchida ilgari production.units ham bor edi — u bilan jurnaldan
-- yangi konver ochilardi va boshlang'ich qoldiq sahifasi ochilardi.
-- Ikkalasi ham ishlab chiqarishning ishi; buyurtma bo'yicha konver savdo
-- moduli orqali ochiladi (u yozilgunga qadar — kirituvchi orqali).
DELETE FROM role_permissions
 WHERE role_code = 'sotuvchi' AND permission_code = 'production.units';

-- Ma'lumot kirituvchidan hisobotlar olib tashlandi (zavod qarori,
-- 2026-09). Uning ishi bitta: konver kiritish va jurnalni to'ldirish.
-- `production.reports` esa zavod ko'rinishini va boshqaruv panelini
-- ochardi — butun zavodning yuklamasi, bo'lim navbatlari va kunlik
-- ko'rsatkichlari. Bu rahbariyatning ko'rinishi; kiritadigan xodimda u
-- faqat menyuni to'ldirib turardi.
--
-- INSERT dan o'chirishning O'ZI yetmaydi: `ON CONFLICT DO NOTHING`
-- mavjud bazadagi qatorni olib tashlamaydi, ya'ni eski huquq joyida
-- qolib ketardi.
DELETE FROM role_permissions
 WHERE role_code = 'kirituvchi' AND permission_code = 'production.reports';

-- Jurnal ham olib tashlandi (zavod qarori, 2026-09). Kiritadigan
-- xodimning ishi bitta va u «Konver qo'shish» sahifasida bajariladi;
-- jurnal esa butun zavodning konverlari, narxi va mijozi bilan turadi.
--
-- `production.units` ham shu bilan birga ketadi: u jurnalni TO'LDIRISH
-- huquqi edi (zakaz, mijoz, narx, rang) va jurnalsiz ortida hech qanday
-- ekran qolmaydi. Ochilmaydigan huquq rol jadvalida yolg'on bo'lib
-- turardi.
DELETE FROM role_permissions
 WHERE role_code = 'kirituvchi'
   AND permission_code IN ('production.view', 'production.units');

-- Huquq nomi ham shunday: ON CONFLICT DO NOTHING eski bazada matnni
-- yangilamaydi, shuning uchun alohida yoziladi.
UPDATE permissions SET name = 'Konver jurnali: zakaz/mijoz/narx/rang'
 WHERE code = 'production.units';

-- Rol nomi va ko'rinishi ham kodda. ON CONFLICT DO NOTHING eski bazada
-- nomni yangilamaydi, shuning uchun alohida yoziladi.
UPDATE roles SET name = 'Ombor mudiri', surface = 'web'
 WHERE code = 'omborchi';

--  ★ SAVDO BO'LIM BOSHLIG'INING HUQUQLARI — MENEJERNIKIDAN KO'CHIRILADI.
--
--  Ikkinchi ro'yxat yozilmadi: boshliq menejer ko'radigan hamma narsani
--  ko'radi va farqi faqat DOIRASIDA (yo'nalish va «Faqat o'zinikini»
--  bo'sh). Ikki ro'yxat bo'lsa menejerga qo'shilgan huquq boshliqda
--  unutilardi va bitta ekran unga ochilmay qolardi.
--
--  Eng oxirida turadi: yuqorida `sotuvchi` ning huquqlari to'liq
--  yozilgan bo'lishi kerak. Qo'shilgani o'zi tushadi, OLIB TASHLANGANI
--  esa qolaveradi — kerak bo'lsa o'sha qator alohida o'chiriladi
--  (`DELETE FROM role_permissions`, yuqoridagi `kirituvchi` kabi).
INSERT INTO role_permissions (role_code, permission_code)
SELECT 'savdo_boshliq', permission_code
  FROM role_permissions WHERE role_code = 'sotuvchi'
ON CONFLICT DO NOTHING;

--  ★ KPI REJASINI FAQAT ADMINISTRATOR QO'YADI (zavod qarori, 2026-10).
--  Ilgari direktor boshliqqa, boshliq menejerlarga qo'yardi. Endi reja
--  bitta qo'ldan: administrator `sales.kpi` ni «hamma huquq» qatori
--  bilan oladi. Ko'rish o'zgarmadi — direktor va ta'sischi hammasini
--  (`production.reports`), boshliq o'zini va qo'l ostidagilarni,
--  menejer o'zini ko'radi.
--
--  DOIMIY qoida, bayroq emas: eski bazada bu qatorlar bor edi va
--  `ON CONFLICT DO NOTHING` ularni o'chirmaydi.
DELETE FROM role_permissions
 WHERE permission_code = 'sales.kpi' AND role_code <> 'admin';
