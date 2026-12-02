# ZELTA ERP — Scandi Group

Mebel fabrikasi uchun ishlab chiqarish tizimi. Node 18+ · Express · PostgreSQL.
Frontend freymvork yo'q: har sahifa oddiy HTML + `public/app.js`.

```
npm start            # server
npm test             # testlar (lokal PostgreSQL kerak)
npm run erp:migrate  # migratsiya
npm run erp:backup   # bazani faylga tushirish
```

Railway `main` ni avtomatik deploy qiladi.

---

## ⚠️ Buzilmasligi kerak bo'lgan to'rtta qoida

**1. Barcha SQL idempotent.** `IF NOT EXISTS`, `ON CONFLICT`, `CREATE OR REPLACE`.
`ERP_AUTO_MIGRATE=1` — server `listen()` dan oldin `migrate()` chaqiradi.
Migratsiya yiqilsa **sayt umuman ko'tarilmaydi**. Har o'zgarishdan keyin toza
bazada VA eski baza ustida uch martadan sinang.

**2. Bitta view — bitta fayl.** `CREATE OR REPLACE VIEW` ustunni faqat oxiriga
qo'sha oladi. Ustun o'rtaga qo'yilsa yoki nomi o'zgarsa `DROP VIEW` + `CREATE`
kerak. View ikki faylda bo'lsa ikkinchi deployда *"cannot drop columns from
view"* bilan yiqiladi. `v_unit_register`, `v_catalog`, `v_suppliers` shu
sababdan DROP+CREATE.

**3. Tranzaksiya ichida hovuzdan yangi ulanish so'ralmaydi.** `audit()` ga
o'sha tranzaksiyaning `client` ini uzating (izoh: `erp/db.js`).

**4. Kodga mijoz ismi, telefoni yoki PIN yozilmaydi.** Ular bazada va
saytdan boshqariladi.

---

## Asosiy tushunchalar

**Konver** (`production_units`) — kuzatuvning asosiy birligi: bitta
mahsulot, o'z raqami bilan (`K26-0041`). Zavod uni shunday ataydi.

**★ RAQAMNING KO'RINISHI TSEXDA** (`shops.no_prefix`, `shops.no_width`,
zavod qarori 2026-09):

    S26-104    S — stul, 26 — 2026 yil, 104 — ketma-ketligi
    K26-0041   korpusniki: harfi ham, raqam uzunligi ham boshqa

Zavod raqamni o'z daftarida yuritadi va mahsulotning O'ZIGA yozib
qo'yadi, shuning uchun tizim taklif qiladigan raqam qog'ozdagisiga
o'xshashi shart. Harf ham, uzunlik ham bazada — yangi tsex qo'shilganda
kodga tegilmaydi.
Boshlang'ich qoldiqda raqami noma'lum mahsulot bo'ladi — raqam katagi
bo'sh qoldiriladi va tizim `Q26-0007` beradi: **Q** bosh harfi raqamni
zavod emas, tizim qo'yganini aytadi.
Sifat shikoyati, ishbay oylik va xom ashyo sarfi — hammasi shu raqamga
bog'lanadi, shuning uchun ombor qoldig'i ham dona emas, konver hisobida.

**Marshrut** — mahsulot qaysi bo'limlardan, qaysi tartibda o'tadi.
`route_templates` + `route_steps`, mahsulotga `route_template_id` orqali
biriktiriladi. Haqiqiy manba: **`sql/routes.sql`** — tartib faqat shu yerda.

**★ MUDDAT MARSHRUTDAN HISOBLANADI: har bo'limda BIR KUN** (zavod
qarori, 2026-09) — STULDA. Korpusda formula boshqa: bosqichlar zanjiri,
pastda. Sana konverning boshlangan kunidan va qadam raqamidan chiqadi
(`v_unit_step_plan`, `v_unit_plan`, `sql/register.sql`):

    N-qadamga kirish   =  started_on + (N − 1) ISH KUNI
    T/M omborga kirish =  started_on + qadamlar soni ISH KUNI

Ya'ni birinchi bo'limda konver boshlangan KUNNING O'ZIDA turadi,
oxirgi bo'limdan keyingi ish kuni esa omborga tushadi.

**★ YAKSHANBA HISOBGA OLINMAYDI** (zavod qarori, 2026-09): zavod o'sha
kuni ishlamaydi, shuning uchun «bir kun» — bir ISH kuni va haftada
oltitasi bor (dushanba–shanba). Sana hech qachon yakshanbaga tushmaydi;
boshlanish kuni yakshanbaga to'g'ri kelsa dushanbadan sanaladi.

Formula BITTA joyda — `ish_kuni(sana, kun)` funksiyasi
(`sql/register.sql`). **Sahifada nusxasi YO'Q**: `sorovlar.html` sanani
serverdan so'raydi (`GET /api/units/requests/next-no?started_on=`) va
faqat ko'rsatadi. Ilgari nusxa bor edi va ikki formula paydo bo'lgach
ikkalasini ham ko'chirish kerak bo'lardi — bittasini tahrir qilib,
ikkinchisini unutish uchun bitta deploy yetardi va ekrandagi va'da
jurnaldagidan farq qilib qolardi. Lak va qadoqlash sanalari ham
shundan — o'sha tsexning marshrutdagi birinchi qadami.

Eski hisob (`v_unit_eta`, `MAX(qty/quvvat) + SUM(1/quvvat)`) olib
tashlandi. U ikki narsani talab qilardi: har bo'limning quvvati
kiritilgan bo'lishi va u haqiqatga yaqin bo'lishi. Quvvati yo'q bo'lim
yo'lda uchrasa muddat UMUMAN chiqmasdi — savdo mijozga sana ayta
olmasdi. Ustiga u `CURRENT_DATE` dan hisoblardi, ya'ni javob har kuni
surilib borardi: kecha «25-sentabr» degan konver bugun «26-sentabr»
bo'lardi va kechikish hech qachon ko'rinmasdi. Yangi formulada sana
QOTIB turadi — konver kechiksa reja o'tmishda qoladi va `fg_late`,
`lak_late`, `pack_late` ustunlari aynan shuni ko'rsatadi.

**★ MARSHRUT SANASI HAM KECHIKADI** (zavod qarori, 2026-10). Ilgari
`*_late` faqat QO'LDA qo'yilgan rejani tekshirardi va marshrutdan
chiqqan sana o'tib ketsa ham jurnalda qora turardi — sana qotib
turishining butun ma'nosi yo'qolardi. Endi ekrandagi sananing O'ZI
(reja → marshrut) bugundan oldin, fakti yo'q va konver hali ishlab
chiqarishda bo'lsa — qizil «kechikdi».

Manba belgisi uchta: **fakt** (bo'lib bo'lgan) → **reja** (tsex
boshlig'i qo'lda qo'ygan, formuladan USTUN) → **marshrut** (formula).
Zahiraga marshrut sanasi chiqarilmaydi: u buyurtma kutadi, marshrut
kutmaydi.

**★ HAR TSEXDA O'Z FORMULASI** (`shops.plan_auto` va `plan_*_days`,
zavod qarori 2026-09). Sana ikkala tsexda ham avtomat, lekin **bir xil
formula bilan emas**.

**Stulda — MARSHRUT QADAMLARI**: yo'li qisqa (6–8 bo'lim) va bir tekis
yuradi, shuning uchun har bo'limda bir ish kuni degan hisob to'g'ri
javob beradi.

**Korpusda (sp, penal, kamod, stol) — BOSQICHLAR ZANJIRI**: o'n to'qqiz
bo'limning ba'zisida konver bir necha kun turadi (quritish, kamera
navbati), ba'zisidan bir kunda o'tadi — qadamlarni sanash u yerda
yolg'on kun berardi. Zavod o'lchagani bo'lim emas, BOSQICHLAR
orasidagi masofa:

    penal, kamod, sp        lak +6   qadoqlash +6   ombor +1
    stol                    lak +4   qadoqlash +5   ombor +0

19-sentabrdan (shanba) boshlanganda, yakshanbalarsiz:

    penal/kamod/sp   26-sen lak  ·  3-okt qadoqlash  ·  5-okt ombor
    stol             24-sen lak  · 30-sen qadoqlash  · 30-sen ombor

Stol qadoqlangan KUNIYOQ omborga topshiriladi (`+0`): yo'li qisqaroq,
prisadka va kromka yo'q.

Zanjir `muddat_zanjir(tsex, boshlanish)` funksiyasida, BITTA joyda: uni
jurnal ham, so'rovlar ro'yxati ham shundan oladi. Uchala raqam ham
to'ldirilgan bo'lishi shart — yarmi kiritilgani o'rtadagi sanani
jimgina noto'g'ri chiqarardi, shuning uchun yo hammasi, yo hech qaysisi
(bo'sh bo'lsa tsex marshrut qadamlari bilan hisoblaydi).

Raqamlar BAZADA, kodda emas — omborning `perm` i va xodimning
`can_hold_cash` i bilan bir xil idiom: zavod 6 ni 7 ga o'zgartirsa
bitta katakcha tahrirlanadi. Ikki qavat: TSEXda (`shops.plan_*_days`)
umumiy qoida turadi, GURUHda (`product_groups.plan_*_days`) esa undan
chetga chiqish — stol korpus tsexida yuradi, lekin o'z kun soni bilan.
Guruhniki ustun. Shu sababdan yangi guruh qo'shilganda u jim qolmaydi:
raqami yozilmasa tsexnikini oladi va formula almashib ketmaydi. Qaysi tsexniki ekani marshrutni
BOSHLAYDIGAN qadamdan chiqadi, turgan joyidan emas: stul lak bo'limiga
o'tganda ham stul tsexiniki bo'lib qoladi va qoidasi o'zgarmaydi.

**★ SANA QO'LDA HAM QO'YILADI, LEKIN MAJBURIY EMAS.** Ilgari korpusda
u UCH joyda majburiy so'ralardi (kiritayotganda, lak qabul qilganda,
qadoqlash qabul qilganda), chunki formula u tsexda ishlamasdi. Endi
zanjir sanani o'zi hisoblaydi va majburiylik olib tashlandi: formulani
to'ldirib, ustiga o'sha kunni qo'lda ham yozdirish bitta ishni ikki
marta qildirardi.

**Qo'l YO'QOLMADI**: boshliq yozgan kun formuladan USTUN turadi
(`reja` → `marshrut`) va bo'sh yuborilgani «tegma» emas, «yo'q»
degani — olib tashlansa zanjir qaytib keladi. Uch yo'l ham ochiq
qolaveradi: so'rovda, qabul qilishda va bo'limlar ekranidagi sana
katagida.

Majburiylik belgisi konverning EGASINIKI, qabul qilgan tsexniki emas:
stul lak tsexiga kirganda ham stul tsexiniki bo'lib qoladi
(`shopOfProduct`). Ilgari qabul qilgan tsexning belgisi o'qilardi va
lak tsexida `plan_auto` yo'qligi uchun STULDA ham sana so'ralardi.

Ekranda har doim BITTA sana so'raladi, chunki boshliqning savoli bitta:
keyingi tsexga qachon beraman. **Qaysi ustunga yozilishini SERVER hal
qiladi** — `keyingiTsex()` oldinda qaysi tsex turganini topadi,
`planUstunlar()` esa sanani `lak_planned_on`, `pack_planned_on` yoki
`fg_planned_on` ga yozadi (va har uchalasida `next_shop_planned_on`).
Qoida **bitta joyda**, uch yo'l ham shundan o'tadi: so'rov, qabul
qilish va boshliqning sana katagi. Ikkiga bo'linsa bir joyda qo'yilgan
kun ikkinchisida ko'rinmay qolardi.

Qabul qilishda sana `POST /api/units/move` ning `plan_on` maydonida
keladi va faqat TSEX ALMASHGANDA talab qilinadi: tsex ichidagi harakat
(arra → freza) rejaga tegmaydi.

**Boshliq muddatni o'z ekranidan ham qo'yadi** (`production.plan`,
`POST /api/units/:id/plan`, bo'limlar ekranidagi sana katagi). Unga
jurnal ochilmaydi va ochilishi ham kerak emas — u yerda narx, mijoz va
butun zavodning konverlari turadi; bu huquq esa FAQAT reja sanalarini
yozadi va faqat o'z tsexining konveriga (tsex doirasi — chegara).
Ekranda bitta sana so'raladi («qachon topshiriladi»), **qaysi ustunga
yozilishini SERVER hal qiladi**: oldinda lak tursa `lak_planned_on`,
qadoqlash bo'lsa `pack_planned_on`, tsex qolmagan bo'lsa
`fg_planned_on` — va har uchalasida `next_shop_planned_on`. Shu qoida
bo'limlar ekranidagi orqaga sanash bilan BIR manbadan chiqadi, aks
holda boshliq qo'ygan kun o'sha ekranda ko'rinmasdi. Bo'sh yuborilgani
«tegma» emas, «yo'q» degani — xato sana olib tashlanadi.

**★ BOSHLANMAGAN KONVERGA SANA CHIQARILMAYDI** (zavod qarori,
2026-10; `v_unit_register` dagi `pl` join sharti). Ilgari bo'limsiz
konverga ham lak va T/M ombor sanasi chiqardi — bosh sanadan, ya'ni
konver OCHILGAN kundan sanab. Konver esa hali hech bir bo'limga
kirmagan: sana yolg'on va'da edi va savdo uni mijozga aytib qo'yardi.
Endi marshrut sanasi yo'q, jurnalda «boshlanganda» yoziladi; tsex
boshlig'i QO'LDA qo'ygan reja esa ko'rinaveradi.

**★ BOSHLANISH KUNI REJADA** (`production_units.start_planned_on`,
zavod qarori 2026-10). Sanasiz konverda savdo chiqish kunini bilmasdi.
Tsex boshlig'i «Boshlanmagan» ro'yxatida **«+ boshlanish kuni»** ni
bosadi (`POST /api/units/:id/plan`, `start_on`, `production.plan` va
tsex doirasi) — `started_on` o'sha kunga yoziladi va marshrut sanalari
undan chiqadi. Faqat boshlanmagan konverga. **Olib tashlanmaydi, faqat
suriladi**: menejer shu kunga ishonib mijozga va'da bergan bo'lishi
mumkin va reja jimgina yo'qolsa va'da izsiz qolardi. Haqiqatda boshlanganda reja
tozalanadi va haqiqiy kun yoziladi.

**★ BOSH SANA — ISHGA TUSHGAN KUN** (`placePieces`, modules/units.js).
Boshlanmagan konver birinchi bo'limga kirgan kuni `started_on` o'sha
kunga yangilanadi va marshrut sanalari shundan sanaladi. Bir qismi
tushsa faqat o'sha bo'lak yangilanadi; boshlangan qatorga qo'shilsa
uning sanasi qoladi. Jurnaldagi tuzatish (`PATCH`, bo'lim qo'lda)
bosh sanaga tegmaydi — u tarixni to'g'rilash.

Zavod ko'rinishidagi (`/zavod.html`) jamlanma muddat hali ham
quvvatdan hisoblanadi (`v_position_eta`, `v_section_rate`) — u boshqa
savolga javob beradi: bitta konver emas, bo'lim oldidagi butun navbat.

**Harakat** (`unit_moves`) — konver bo'limdan bo'limga o'tdi. Har o'tkazish
jamlanma `flow_log` ga ham yoziladi (hisobotlar shundan hisoblanadi).
Harakatda `qty` (nechta dona ko'chdi) va `from_section_id` (qayerdan) bor.

**Konver bo'linadi.** 10 ta stulning 3 tasi keyingi bo'limga o'tadi, 7 tasi
joyida qoladi — ya'ni konver bir vaqtda bir nechta bo'limda turadi. Alohida
"joylashuvlar" jadvali yo'q: har bo'lak O'ZI qator bo'ladi, raqami bir xil,
`part` bilan farqlanadi. Shuning uchun ekran, jurnal, muddat va ombor
eskicha ishlaydi — har qator baribir bitta joydagi bitta konver.
Bo'laklar uchrashsa QO'SHILADI va bo'shab qolgan qator o'chadi (tarixi
qo'shilgan qatorga ko'chadi), shuning uchun donama-dona o'tkazilsa ham
qatorlar ko'paymaydi. Yagona joy: `placePieces()` — o'tkazish ham,
qaytarish ham shundan o'tadi.

**★ BITTA RAQAM — BUTUN MANZARA** (zavod qarori, 2026-09;
`GET /api/units/track`, `/konver.html`). Konver bo'lingani uchun
zavodning eng ko'p beriladigan savoliga — «S26-474 qayerda?» — javob
BITTA joyda yo'q edi: bir qismi tsexda, bir qismi javonda, bir qismi
allaqachon mijozda. Buni bilish uchun jurnalni, ombor qoldig'ini va
buyurtmalar ro'yxatini birin-ketin ochib chiqish, ustiga bo'laklarni
ko'z bilan qo'shish kerak edi — va uchala sahifa uch xil huquqda
turadi, ya'ni savdo xodimi javobning yarmini umuman ko'rmasdi.

Endi raqam yoziladi va javob bitta ekranda: 10 tadan 4 tasi tsexda,
2 tasi T/M omborda, 4 tasi Qarshi Husanga Z26-0117 yuk xati bilan
chiqib ketgan. Yig'indi ham shu yerda — **jami = tsexda + omborda +
chiqdi**, bekor qilinganisiz (u yasalmagan, lekin qatori ro'yxatda
turadi: «nega 12 emas, 10 ta» degan savolga javob o'sha qatorda).

**Joy nomini SERVER qo'yadi** (`joy` ustuni) — buyurtmalar
ro'yxatidagi `HOLAT` bilan AYNAN bir xil qoida va bir xil sabab: ikki
joyda yozilgan shart bir kun ajralib ketardi va ekran jurnaldagidan
boshqa javob berib qolardi. Ombor nomi ham BAZADAN keladi (4-qoida):
zavod uni qayta nomlasa ekrandagi yozuv o'zi o'zgaradi.

Hujjat ustuni bitta, lekin har holatda BOSHQA savolga javob beradi:
chiqib ketganida «qaysi yuk xati bilan» (bosilsa ochiladi — ombor
tarixidagi zakaz raqami bilan bir xil idiom), omborda turganida «kim
kutmoqda», tsexda esa «jo'natilganmi».

**Doira bu yerda CHEGARA EMAS**, jurnal bilan bir xil: sotuvchi o'z
buyurtmasi qayerda turganini, tsex boshlig'i esa o'zi yasagan
konverni ko'rishi kerak, ombor mudiri esa javonga nima kelishini —
savol uchalasida ham bir xil, shuning uchun sahifa to'rtala huquqqa
ham ochiq. **Narx YO'Q**: ishlab chiqarish jurnali bilan bir xil
qoida — u savdo va kassaniki.

**Topshirish ikki bosqich.** Tsexdan tsexga o'tish:
jo'natuvchi «jo'natdim» (`production_units.handover_*`) → qabul qiluvchi
o'tkazadi. Jo'natilmagan konverni qabul qilib bo'lmaydi. Jo'natish —
harakat EMAS, mahsulot joyidan qimirlamaydi.

**★ BOSQICHDAN SAKRAB BO'LMAYDI** (zavod qarori, 2026-09;
`handoverOne`). Topshirish — MARSHRUTNING chegarasida bo'ladigan ish:
konver yo keyingi TSEXGA o'tadi, yo chiqish bo'limidan T/M omborga.
Ilgari server faqat DOIRANI qarardi va o'rtadagi bo'limda turgan
konverni ham «jo'natilgan» deb belgilash mumkin edi — doirasi keng
xodim (yoki doirasi umuman qo'yilmagan) o'zidan oldingi bosqichning
ustidan sakrab, mahsulotni to'g'ridan-to'g'ri omborga yozib yuborardi.
Ombor mudiri ro'yxatda kelmagan mahsulotni ko'rardi va oradagi tsex o'z
ishini qilmaganini hech narsa aytmasdi.

Ikkita shart, va ikkalasi ham EKRANDAGI tugma bilan bir xil hisobdan
chiqadi (`/board`, `leaves`): oldinda BOSHQA tsexning qadami bo'lsa —
o'sha tsexga topshiriladi; qadam qolmagan bo'lsa — chiqish bo'limidan
omborga. Qolgan hammasi sakrash: konver hali o'z tsexining ichida
yuribdi. Chegara DOIRADAN emas, MARSHRUTDAN chiqadi — administratorga
ham tegishli.

**★ NECHTASI JO'NATILAYOTGANI SO'RALADI** (zavod qarori, 2026-09).
Tsex o'n talikning to'rttasini tayyorlab, qolganini ertaga beradi —
qadoqlash T/M omborga topshirganda ham shunday. Ilgari jo'natish
HAMMASINI belgilardi: qabul qiluvchi ro'yxatda o'n ta ko'rib, qo'lida
to'rttasini sanardi va farqni hech narsa tushuntirmasdi.

Konver bo'linadi: jo'natilgani YANGI bo'lak bo'ladi (raqami o'sha),
qolgani esa eski qatorda, o'z bo'limida va belgisiz turaveradi. Ekranda
o'tkazish bilan BITTA oyna — savol boshqa («nechtasi jo'natiladi»).

**★ XOM ASHYO TASDIG'I — T/M OMBORGA KIRISHDAN OLDIN** (zavod qarori,
2026-11; `workers.mat_approver`, `production_units.mat_ok_*`/`mat_rej_*`,
`/api/units/mat-check`, `/xomtasdiq.html`). Tsex «T/M omborga
jo'natdim» degach belgili xodim konverga yozilgan xom ashyoni ko'radi:
raqamning butun sarfi, donaga, shu mahsulotning OLDINGI konveri bilan
farq (normativ — faqat `cost.std` da). **«Ma'qul»** — mudirga
`fg_inbox` xabari ketadi va qabul ochiladi; **«Rad»** (sabab
MAJBURIY) — jo'natish bekor bo'ladi, konver tsex ekraniga qaytadi va
sabab o'sha yerda qizil turadi, qayta jo'natilganda o'chadi. Har
JO'NATISH alohida tasdiqlanadi (qisman bo'lak ham); jo'natish
qaytarilsa tasdiq ham o'chadi. Hamma yasalgan mahsulotga (matras
jo'natilmaydi). Shart BITTA joyda (`MAT_KUTADI`): `acceptStock`,
`/stock/inbox` dagi `mat_wait`, mudirning navbati (kutayotgani
sanalmaydi) va tasdiqlovchining navbati. Huquq faqat BELGIDAN
(`production.matcheck`, `erp/auth.js`; rolda yo'q, administratorda
ham). **Belgi hech kimda bo'lmasa qoida UXLAYDI** — deploy kuni ombor
to'xtab qolmasin.
**«Zavoddagi hammasi»** tabi (`?all=1`): tsexda yurgan istalgan
konverning sarfi, raqam bo'yicha bitta qator, faqat ko'rish; konver
pasporti ham shu belgiga ochiq. Ustida **tsex** va **mahsulot turi** filtri
(jurnaldagidek, KLIENTDA — ro'yxatda LIMIT yo'q); boshlanmagan konver
«Boshlanmagan» tsexi bo'lib turadi.
**Tsex — bo'lak TURGAN bo'limning tsexi** (`shops`), jo'natgan tsex
(`handover_shop_id`) emas: u iz bo'lib qabuldan keyin ham qoladi va
Korpus jo'natgan konver Polirovkada «Korpus» bo'lib turardi. Bo'laklari
ikki tsexda bo'lsa ikkalasida ham topiladi.
Ochilgan qatorda har material yonida **kim kiritgani** — xodim, soni va
kuni (zavod qarori, 2026-11): xato sarf topilganda birinchi savol
«kim yozdi».

**Omborlar** (`warehouses`) — zavodda bitta ombor yo'q: T/M ombor, uchta
vitrina (showroom) va xom ashyo omborlari. Ro'yxat bazada,
`sql/warehouse.sql` da. `kind='fg'` — qoldiq konver hisobida;
`kind='material'` — xom ashyo (hali yozilmagan). `is_active=FALSE` ombor
ro'yxatda «rejada» bo'lib turadi, ochilmaydi. Yangi ombor qo'shish — shu
faylga bitta qator, sahifaga tegilmaydi.

Konver qaysi omborda turgani `production_units.warehouse_id` da. NULL —
T/M ombor: ustun qo'shilgunga qadar kiritilgan konverlar shu yerda deb
o'qiladi (`v_fg_units` COALESCE bilan). Har ombor bitta sahifadan
ochiladi — `/ombor.html?w=VITR-ABU` — va qoldiq, tarix, Excel hammasi
o'sha ombor haqida gapiradi.

**Vitrinaga mahsulot ikki yo'l bilan tushadi.** Ishlab chiqarish vitrinaga
TOPSHIRMAYDI: qadoqlash tsexidan kelgan mahsulot har doim T/M omborga
qabul qilinadi, vitrinaga u shu yerdan ko'chiriladi — aks holda ombor
mudiri ko'rmagan mahsulot hisobga tushib qolardi.

  1. **Ko'chirish** — T/M ombor qoldig'ida konver raqamini bosib, omborni
     tanlash (`warehouse/fg/transfer`). Konverning BIR QISMI ham ko'chadi:
     10 talikdan 3 tasi vitrinaga chiqadi, 7 tasi omborda qoladi —
     konver bo'linadi (`clonePart`), raqami bir xil qoladi. Buyurtmaga
     biriktirilgan konver ko'chmaydi: avval ajratiladi.
  2. **Boshlang'ich qoldiq** — «Tseh» ustunidan vitrina tanlanadi: hozir
     vitrinada turgan mahsulot to'g'ridan-to'g'ri o'sha yerga kiritiladi.
     Fayldan yuklashda ham shu — `warehouse_code` ustuni.

**★ VITRINADAN QAYTARISH — UCH ODAM, UCH BOSQICH** (zavod qarori,
2026-09; `wh_returns`, `wh_return_items`, `sql/warehouse.sql`).
Vitrinadagi mahsulot T/M omborga bir bosishda qaytmaydi — u mashinada
yuradi va yo'lda turgan holati bo'ladi:

    1. savdo bo'lim boshlig'i   hujjatni shakllantiradi      new
    2. vitrinadagi xodim        tasdiqlaydi — do'kondan chiqdi  confirmed
    3. T/M ombor mudiri         kelganda qabul qiladi        accepted

Shundan keyin mahsulot oddiy T/M qoldig'i bo'ladi va **hohlagan savdo
xodimi** unga buyurtma yozadi — savdo baribir faqat T/M dan oladi.

**Mahsulot FAQAT uchinchi bosqichda ko'chadi**: `warehouse_id` o'sha
paytda T/M bo'ladi va harakat `warehouse_moves` ga yoziladi. Ya'ni
yo'ldagi mahsulot ikkala qoldiqda ham to'g'ri turadi — vitrinada hali
bor, T/M da hali yo'q. Bir bosishlik `fg/transfer` shuni bera olmasdi:
do'kondan chiqqan mahsulot T/M da allaqachon turgandek ko'rinardi va
mudir uni sanay olmasdi. Ustiga unda HUJJAT yo'q: kim qaytargani, kim
bergani va kim olgani hech qayerda yozilmasdi.

**★ TESKARI YO'NALISH HAM HUJJAT BILAN** (zavod qarori, 2026-09;
`POST /api/warehouse/fg/moves`, T/M omborning «Qaytarish» tabidagi
**«+ Omborlar aro harakat»**). Vitrinaga mahsulot bir bosishda
ko'chirilardi (`fg/transfer`): T/M da kamayib, vitrinada ko'payardi.
Mahsulot esa mashinada yuradi — vitrinadagi sotuvchi uni qo'liga
olmasdan turib qoldiqqa kirib ketardi va «kelmadi» degan bahsning
hujjati hech qayerda bo'lmasdi.

Endi u qaytarish bilan BIR XIL yo'ldan yuradi, faqat teskari
yo'nalishda — ikkinchi mexanizm yozilmadi, hujjat IKKI TOMONLI bo'ldi
(`wh_returns.to_warehouse_id`):

    1. T/M ombor mudiri   hujjatni shakllantiradi       new
    2. o'sha mudir        «jo'natdim» — mashina ketdi   confirmed
    3. vitrinaga mas'ul   qabul qiladi                  accepted
       savdo xodimi

Hujjat raqami **`H26-0001`** (qaytarish `V`). Oynada sana, qaysi
omborga va konverlar ro'yxati — javondagi mahsulot, qo'lda raqam
terilmaydi.

**Kim nima qilishi DOIRADAN chiqadi, lavozimdan emas**: jo'natadigan —
MANBA omborni ko'radigan odam, qabul qiladigan — MANZIL omborni
ko'radigani. Shuning uchun bitta qoida ikkala yo'nalishga ham to'g'ri
keladi. **Ikki odam qoidasi esa faqat vitrinadan chiqayotganda**: T/M
da ikkinchi odam yo'q — mudir javonni o'zi sanaydi, hujjatni o'zi
yozadi va mashinaga o'zi ortadi; qoida u yerda ishni to'xtatardi,
hech narsani himoya qilmay.

**★ IKKI ODAM QOIDASI — DOIRADAN CHIQADI, LAVOZIMDAN EMAS.** Hujjatni
**vitrinasi biriktirilmagan** savdo xodimi yozadi (boshliq, bosh ofis),
va yozgan odam uni **O'ZI tasdiqlay olmaydi** (`created_by <>
confirmed_by`). Vitrina sotuvchisi hujjat yozmaydi — aks holda u o'z
qoldig'ini o'zi yozib, o'zi berib yuborardi. Kodga na ism, na lavozim
yozilmaydi (4-qoida).

**Bitta hujjat — bitta vitrina**: uni bitta odam tasdiqlaydi va bitta
mashina olib keladi. Ikki do'kondan yig'ilgan hujjatni kim tasdiqlashi
ham noma'lum bo'lib qolardi. Konverning BIR QISMI qaytadi: 6 talikdan
2 tasi — qolgani vitrinada qoladi va konver qabul qilishda bo'linadi
(`clonePart`).

**Hujjatda NIMA borligi ro'yxatda turadi** (`v_wh_returns.items`):
mahsulot, uning TURI, rangi va soni. Tasdiqlaydigan odam javondagi
mahsulotni aynan shu ro'yxat bilan solishtiradi — ilgari katakda
qatorlar SONI turardi («2») va nima qaytayotganini bilish uchun
hujjatni ochib ko'rishdan boshqa yo'l yo'q edi. Turi ham yoziladi:
zavodda bitta nom ikki guruhda uchraydi va faqat nomi ko'rinsa qaysi
biri ekani noaniq qolardi. Hujjat yozish oynasida ham shu — bir xil
savol, bir xil javob.

Hujjat raqami **`V26-0001`** (konver `K`, zakaz `Z`, pul `P`), saqlashda
beriladi. Rad etish ham, yozgan odamning bekor qilishi ham bitta
yo'ldan (`/reject`), lekin holati boshqa: `rejected` — boshqaniki,
`cancelled` — o'zinikidir; sabab ikkalasida ham so'raladi (konver
so'rovi bilan bir xil idiom).

**★ HAMMA MAHSULOT ZAVODDA YASALMAYDI — MATRAS** (zavod qarori,
2026-09; `fg_receipts`, `sql/warehouse.sql`, T/M omborning **«Kirim»**
tabi). Matras ta'minotchidan TAYYOR holda keladi va do'konda alohida
sotiladi: yotoqxona to'plamiga qo'shib ham beriladi, yakka o'zi ham
ketadi. Tizimda esa bunday tur yo'q edi — har konver marshrutdan
o'tardi.

**Alohida jadval YOZILMADI**: matras ham KONVER, faqat u tsexda emas,
OMBORDA tug'iladi. Marshruti yo'q (`route_template_id IS NULL`), ya'ni
tsex ekranida ko'rinmaydi, muddat hisoblanmaydi va topshirish
so'ralmaydi — lekin ombor qoldig'i, bron, yuk xati va mijoz balansi
ESKICHA ishlaydi, chunki ularning hammasi konverni o'qiydi. Teskarisi
qilinsa savdo, bron, hisobot va balans IKKI manbadan o'qishi kerak
bo'lardi va bitta esdan chiqqan joy matrasni hisobotdan tushirib
qoldirardi.

Guruh bo'lib turishining sababi: raqamning harfi, o'lchov birligi va
savdo qoidalari GURUHda yoziladi. Raqami **`MT26-0001`** — «M» band
(xom ashyo kirimi `M26-0001`) va bitta harf ikki xil hujjatni atasa
ekrandagi raqam qaysi biri ekani noaniq qolardi. Zavodda matrasning
bitta turi sotiladi; o'lcham bo'yicha ajratish kerak bo'lsa har
o'lcham ALOHIDA mahsulot bo'ladi — xom ashyodagi «har rang alohida
material» bilan bir xil qoida.

**Mol HUJJAT bilan kiradi** (`F26-0001`) va hujjat IKKI ishni birga
qiladi: omborni to'ldiradi va **ta'minotchining oldidagi qarzni
oshiradi** — xom ashyo kirimi bilan aynan bir xil sabab.
`v_supplier_debt` va `v_supplier_ledger` ikkala kirimni ham o'qiydi.

**★ SOFA-PUFIK — MATRAS BILAN AYNAN BIR XIL** (zavod qarori, 2026-11;
`sql/warehouse.sql`, guruh `PUFIK` «Pufik», mahsulot «Sofa-pufik»).
Boshqa ta'minotchidan tayyor keladi va ma'lum SP larga qo'shib
beriladi: marshrutsiz konver, T/M ombor «Kirim» tabidan, raqami
`PF26-0001`. Savdo turkumi YOTOQ — KPI da summasi yotoqxona
to'plamiga qo'shiladi, donasi yo'q (`kpi_dona = false`, bir martalik
`pufik-donasiz`).

**★ TA'MINOTCHI HISOBI — HUJJATNING O'Z QATORLARIDAN** (zavod qarori,
2026-10; `fg_receipt_lines`). Biz matrasni ta'minotchidan sotib olamiz
va mijozga sotamiz — bular IKKI alohida hisob. Ilgari hujjat
qatorlarni jonli konverlardan o'qirdi (`fg_receipt_id`) va mijozga
chiqish, bo'linish, sanoq yoki konverni bekor qilish ta'minotchining
qarzini jimgina o'zgartirardi — solishtirma dalolatnoma to'g'ri
chiqmasdi. Endi qator hujjat yozilganda QOTADI (mahsulot, rang, soni,
dollardagi narx), `v_fg_receipts` faqat shundan o'qiydi; konver —
havola (`unit_id`). Qarz faqat hujjatni BEKOR qilish va ta'minotchiga
qaytarish bilan o'zgaradi. Eski hujjatlar bir martalik to'ldirildi
(`migration_flags`: `fg-kirim-qatorlar`). Ombor qoldig'i esa
konverlardan sanalaveradi.

**★ BO'LINGAN MATRAS HUJJATDAN TUSHMAYDI** (zavod qarori, 2026-10;
`clonePart`, `modules/units.js`). Konver qisman chiqarilganda yoki
ko'chirilganda ajralgan bo'lak `fg_receipt_id`, `buy_price`, ombor va
`fg_by` ni ham oladi. Ilgari olmasdi va bo'lak hujjatdan tushib qolardi:
kirimda 10 ta turib 7 ta ko'rinardi, ta'minotchining qarzi va
dalolatnoma kamayib borardi. Eski bo'laklar qardoshidan tiklandi
(`migration_flags`: `matras-bolak-kirim`); mijozdan qaytgan yangi bo'lak
tegilmaydi — asl qator hujjatda turibdi. «Tizim tekshiruvi» da
`fg_kirim_bolak`.

**★ BOSHLANG'ICH QOLDIG'I ODDIY YO'LDAN KIRADI** (zavod qarori,
2026-09; `/qoldiq.html`). Javonda tizim ishga tushishidan oldin turgan
matras hech kimning qarzi emas — uni kirim hujjati bilan kiritish
ta'minotchining qarzini yolg'on oshirardi. Shuning uchun u boshqa
tayyor mahsulot bilan BIR XIL yo'ldan: «Boshlang'ich qoldiq»
sahifasida «Tseh» ustunidan T/M ombor tanlanadi.

Ilgari ro'yxat marshruti borlar bilan cheklangan edi va matras unga
umuman tushmasdi — ya'ni uni kiritadigan joy QOLMAGAN edi. Endi
marshrutsiz mahsulot ham ro'yxatda, lekin **tsex ham, «boshlanmagan»
ham unga taklif qilinmaydi**: u zavodda yasalmaydi, ya'ni hech qachon
bo'limda turmaydi va server baribir rad etardi («bu mahsulot
marshrutida yo'q»). Ro'yxatda faqat omborlar qoladi va T/M o'zi
tanlanadi. Raqam katagi ham tozalanadi: matrasda zavodning daftardagi
raqami YO'Q va tizim `Q26-0007` beradi — qoldiqning umumiy qoidasi.

**★ KATALOG PANJARASIGA TUSHMAYDI.** Panjara «qaysi NOM qaysi
guruhda» degan savolga javob beradi: Milano penal ham bor, Milano
stul ham. Sotib olinadigan mahsulotda bu savolning javobi yo'q —
«Zara matras» degan narsa zavodda uchramaydi. Ustun bo'lib turgani
faqat chalg'itmasdi: katak bosilsa o'sha yo'q mahsulot YARATILARDI.
Ajratadigan belgi — MARSHRUT, va tekshiruv serverda ham
(`POST /api/catalog/products`): ustunni yashirish himoya emas.
Guruhlar ro'yxatida esa u o'z qatorida turaveradi — o'lchov birligi,
harfi va savdo qoidalari o'sha yerda yoziladi.

**★ KIRIM — OMBORLAR → T/M OMBOR → «KIRIM» TABI** (zavod qarori,
2026-10; `/ombor.html?w=TM&tab=buy`, `warehouse.manage`). Menyuda
alohida «Matras kirimi» qatori bir kun turdi va olib tashlandi: mudir
T/M omborda kun bo'yi turadi va kirim o'sha omborning ichida bo'lishi
kerak — ikkinchi yo'l menyuni to'ldirardi, xolos. Ombor sahifasi
`?tab=` ni o'qiydi (ochilmaydigan tab e'tiborga olinmaydi) — xom
ashyodagi havola shundan foydalanadi.
«+ Yangi kirim» oynasi ochilmasa sababi xabar bo'lib chiqadi (`buyOpen`):
ilgari shablondagi bitta xato tugmani JIM o'chirib qo'ygan edi.
Xom ashyo «Kirim hujjati» oynasida ham ombor ostida «T/M ombor bu yerda
yo'q — Matras kirimi →» havolasi turadi: mudir matrasni o'sha oynadan
izlab, uni MATERIAL qilib kiritib yuborardi.

**Kirim FAQAT T/M OMBORGA**: mol ta'minotchidan ZAVODGA keladi,
vitrinaga esa u T/M dan omborlar aro hujjat bilan boradi (xom
ashyodagi «kirim faqat zavod omboriga» bilan bir xil qoida). Ombor
ro'yxatda so'ralmaydi ham — javobi bitta bo'lgan savol.

**Ta'minotchi ham, narx ham MAJBURIY**: ta'minotchisiz kirim omborni
to'ldirib, qarzni jimgina tashlab ketardi; narx esa kirimda QARZNING
O'ZI. Valyuta va kurs hujjat bo'yicha bitta, kurs qator bilan qotadi.

**★ OLINGAN NARX `unit_price` GA YOZILMAYDI**, va bu muhim.
`unit_price` — SOTUV narxi: chiqarishda buyurtma qatoridan
ko'chiriladi va qatorda narx bo'lmasa kartochkadagisi qoladi. Sotib
olingan narx o'sha katakka yozilsa matras mijozga TANNARXIDA chiqib
ketardi. Shuning uchun alohida ustun — **`buy_price`** (dollarda), va
u sotib olinadigan tayyor mahsulotning tannarxi: uning material sarfi
ham, ishbay oyligi ham yo'q. Yasaladigan konverda bu katak bo'sh
qoladi.

**O'chirilmaydi, bekor qilinadi**: hujjat ham, uning konverlari ham
BIRGA — ikkinchisi qolib ketsa hujjat qarzdan chiqar, mahsulot esa
omborda turaverardi. Bronda turgani yoki chiqib ketgani bo'lsa
bekor qilinmaydi (ombordagi konverni bekor qilish bilan bir xil
qoida). Huquqi **`warehouse.manage`**: molni T/M ombor mudiri qabul
qiladi va hujjatni ham o'zi yozadi — javonni u sanaydi; xom ashyo
kirimi esa `materials.manage` da qolaveradi.

Kiritishda adashilsa — ombor o'rniga tsex tanlanib ketsa — konverni
o'sha zahoti omborga o'tkazadigan tuzatish bor:
`POST /api/units/:id/to-warehouse` (faqat `production.manage`). Bu
qabul qilish EMAS: marshrut bo'ylab haydab chiqarish yolg'on harakat
yozardi, o'chirib qayta kiritish esa konveyer raqamini yo'qotardi.
Turgan bo'limi saqlanadi, shuning uchun ombordan qaytarilsa o'z joyiga
qaytadi. **Jurnaldagi tugma (🏠) yashirilgan** — kerak bo'lganda bir
martalik yoqiladi (`public/jurnal.html` dagi `FIX_TO_WAREHOUSE` →
`true`), ish tugagach yana `false` (2026-11: V-018 va ishlab
chiqarishdagi konverlar shunday tuzatildi). Yoqilganda ishlab
chiqarishdagi HAR konverda chiziladi (`status = 'production'`), faqat
`production.manage` da — server ham shuni tekshiradi.

**Ombor tarixida KIM ustuni** — kirimda kim qabul qilgan, chiqimda kim
chiqargan (`production_units.fg_by` va `ship_by`, ko'chirishda esa
allaqachon bor `warehouse_moves.worker_id`). Dona yetishmaganda savol
aynan shu bo'ladi; audit jurnalida yozuv bor, lekin u ombor mudiriga
ochilmaydi va konver bo'yicha izlash uchun mo'ljallanmagan ham.

Konver raqami ostida **zakaz raqami**, bosilsa o'sha **yuk xati**
ochiladi: «kim chiqargan» degan savoldan keyingi savol «qaysi hujjat
bilan» bo'ladi. Ustun qo'shilgunga qadar chiqib ketganlarda «kim» bo'sh
qolardi — buyurtmadagi yozuvdan bir martalik ko'chirildi
(`migration_flags`: `ship-by-eski`).

Yonida **kirim/chiqim filtri** va **mijoz bo'yicha qidiruv**: mudirning
savoli ko'pincha bitta tomon haqida — «bugun nima keldi» — yoki bitta
mijoz haqida: «Qarshi Husanga nima chiqqan». Qidiruv katagi konver va
zakaz raqamini ham oladi, ya'ni qaysi ustunda izlashni o'ylash shart
emas. Ikkalasi ham SERVERDA (`?kind=`, `?q=`), chunki oraliq katta
bo'lsa qatorlar chegarasiga yetib, klientda yarmi yo'qolardi.

**Yig'indi kartochkalari kirim/chiqim filtridan QAT'I NAZAR**
hisoblanadi: «faqat kirim» tanlangan kunda chiqim nol bo'lib ko'rinsa,
mudir o'sha kuni hech narsa chiqmagan deb o'qirdi. Mijoz qidiruvi esa
yig'indiga TA'SIR QILADI — «shu mijozga qancha chiqqan» degan savolga
javob kerak, butun ombor aylanmasi emas.

Omborlar aro ko'chirish `warehouse_moves` ga yoziladi va ombor tarixida
IKKI qator bo'lib chiqadi: berganida chiqim, olganida kirim. Ishlab
chiqarishdan kirim esa mahsulot BIRINCHI tushgan omborga yoziladi, hozir
turganiga emas — aks holda ko'chirilgan mahsulot vitrinada ikki marta
kirim bo'lib ko'rinardi.

**★ STUL O'Z TSEXIDAN CHIQMAYDI** (zavod qarori, 2026-09;
`sql/routes.sql`, `sql/production-seed.sql`). Ilgari stul lak ishini
BO'YOQLASH tsexining kabinasida olardi va o'sha yerdan qaytib kelardi:
konver begona tsexning bo'limida turar, uni kim yuritishi esa alohida
ustun bilan hal qilinardi. Endi stul tsexining O'Z bo'limlari bor va
marshrut ularga ko'chdi:

    Rover karkas → Zborka karkas → Shkurka karkas →
    Astar sepish karkas → Astar shkurka karkas → Lak karkas →
    Qoplash → Qadoqlash

Sakkizta qadamning hammasi stul tsexida, ya'ni topshirish ham, javobgar
tsex savoli ham umuman qolmadi. Yo'lda turgan konverlar bir martalik
ko'chirildi (`migration_flags`: `stul-lak-kochdi`) — aks holda ular
marshrutdan TASHQARIDA qolib, usta ekranida «keyingi bo'lim» tugmasi
yo'qolardi.

**★ LAK SANASI BO'LIMDAN HAM O'QILADI** (`sections.milestone`). Belgi
ilgari faqat TSEXda turardi (`shops.milestone`) va «lak tsexiga kirgan
kun» o'sha tsexga kirishdan chiqardi. Stul endi u yerga kirmaydi, ya'ni
`lak_on` jimgina yo'qolib qolardi — savdo mijozga sana ayta olmasdi.
Shuning uchun belgi BO'LIMda ham bor (STU-LAK) va o'qilishi bitta
joyda: `COALESCE(bo'limniki, tsexniki)`. Zahira ham shu bo'limda
kutadi (`is_hold`).

**★ MAXSUS BUYURTMA** (zavod qarori, 2026-11; `sql/warehouse.sql`,
guruh `MAXSUS`). Eshik ham, individual mebel ham BITTA yo'nalish va
bitta guruh: zavod ularni T/M omborga zahiraga YASAMAYDI — faqat
MIJOZ yoki SHOWROOM buyurtmasi bilan. Mavjud tsexlarda, penal · kamod
· sp tartibida yuradi (`L1-FULL`), alohida tsex ochilmadi. Raqami:

    Z26-0001   maxsus buyurtma (eshik, individual mebel…)

⚠️ `Z` zakaz raqami bilan bir xil harf (`Z26-0758`) — zavod qarori;
ekranda konver va zakaz bir xil ko'rinadi. Kerak bo'lsa
`product_groups.no_prefix` da bitta katak almashtiriladi (4-qoida).

Savdo turkumi — **«Maxsus buyurtma»**, KOMPLEKT bilan. Savdo so'rov
yozadi (`sales_can_request`): narx buyurtma olinganda qatorda qo'yiladi
va konver o'sha qatorga o'zi biriktiriladi. Bir martalik qismi
`migration_flags`: `maxsus-buyurtma`, `maxsus-qoidalar`; harf va
turkum doimiy qoida (faqat bo'sh katak).

**★ BITTA KONVER — BUTUN BUYURTMA** (zavod qarori, 2026-11;
`product_groups.is_custom`, `maxsusTekshir`, `modules/units.js`). Bitta
maxsus buyurtmada ofis, horeca va oshxona mebeli birga bo'ladi va har
biriga konver ochish kerak emas: umumiy mahsulot **«Maxsus buyurtma»**
(`sku = 'MAXSUS'`), tarkibi IZOHDA (majburiy). Faqat shu guruhda
(penal, kamod, stol, stulga tegmaydi):

    sana     BOSHLANISH + mijoz bilan kelishilgan TOPSHIRISH kuni
             (`unit_requests.finish_on` → `fg_planned_on`, reja —
             formuladan ustun); tsexdan tsexga sana so'ralmaydi
    kimga    MIJOZ yoki SHOWROOM (`customer_id`, `showroom`) — konverga
             ko'chadi; zahira yo'q
    rang     so'ralmaydi
    turi     NIMA ishlab chiqariladi — Eshik · Horeca · Oshxona · Ofis
             mebeli, bir nechtasi birga, MAJBURIY (`custom_kinds`,
             ro'yxat bazada; `unit_requests`/`production_units
             .custom_kinds`). Tafsilot izohda, ixtiyoriy

**★ HAR TURNING SONI, KONVER BITTA** (zavod qarori, 2026-11;
`custom_qty`, `custom_items` [{code, qty}]). Tur yonida soni yoziladi
(«Eshik — 5 ta, Ofis mebeli — 2 ta»), konverning o'zi esa BITTA — summa
umumiy, buyurtma qatorida qo'yiladi. Mahsulot ro'yxatida guruhdan faqat
«Maxsus buyurtma» turadi: saytdan ochilgan «Eshik», «HORECA mebellari»
kabi nomlar ko'rinmaydi va server ham yangi so'rovda rad etadi
(`maxsusTekshir`, `yangi`). Eski so'rov tahrirda tegilmaydi.
Tafsilot katagi KO'P QATORLI (`textarea`, so'rov va tahrir oynasida;
zavod qarori, 2026-11): har mahsulot o'z qatorida yoziladi, Telegramdan
yopishtirilgan ro'yxat ham. Ekranda qatorlar saqlanadi (`.izoh`,
`white-space: pre-line`).

Buyurtmadan so'ralganda mijoz va sana BUYURTMANING o'zidan (`due_on`).
**Raqam o'z hisobidan** (`Z26-0001`): `doc_no_start` dagi `Z26-` qatori
(757) zakazniki va konverga tegmaydi (`nextConveyorNo`).

**Javobgar tsex** (`product_groups.owner_shop_id`) — bo'lim konver
QAYERDA ekanini aytadi, javobgar tsex esa KIM boshqarayotganini: begona
tsexning bo'limida turgan konver o'z boshlig'ining ekranida ustun bo'lib
ko'rinadi va topshirish so'ralmaydi. Bo'sh bo'lsa — turgan joyining
tsexi boshqaradi. Doira, topshirish va ekran shu ustunga tayanadi
(`v_unit_register.owner_shop_id`).

**Hozir zavodda bunday marshrut YO'Q** — stul ko'chgach hammasi o'z
tsexida yuradi. Mexanizm OLIB TASHLANMADI: ustun ham, `run_by` ham
joyida qoladi va kerak bo'lganda bitta katakcha to'ldiriladi
(4-qoida). Olib tashlansa ertaga o'sha ish qaytadan yozilardi.

**★ RO'YXAT FAQAT KETMA-KETLIK BO'YICHA** (zavod qarori, 2026-09).
Tsex ekranida konverlar MUDDAT bo'yicha turardi: kechikkani tepaga
chiqardi. Zavodda esa konver navbat bilan yuradi — kechikkanini oldinga
surish ORQADAGISINI kechiktirardi va bitta konverni qutqarish uchun
o'ntasi navbatdan chiqib ketardi; ustiga ro'yxat har kuni qayta
tuzilib, usta kechagi tartibni topa olmasdi. Endi tartib RAQAM bo'yicha,
qog'oz daftardagidek. Kechikish yo'qolmadi — qator yonida qizil belgi
bo'lib turadi, faqat navbatni buzmaydi.

**★ OY BOSHIDAN BERI NIMA CHIQARILGANI TSEX EKRANIDA TURADI** (zavod
qarori, 2026-09; `/api/units/board` dagi `oy`, `oyKart()`). Boshliqning
ikkinchi savoli — «bu oy qancha qildik». Ilgari javob faqat zavod
ko'rinishida edi va u boshliqqa ochilmaydi (`production.reports` savdo
va rahbariyatniki); o'zi esa kun bo'yi AYNAN shu ekranda turadi.

**★ HISOB TSEXDAN CHIQQANDA YOZILADI, bo'limdan o'tganda emas.**
Bo'lim bo'yicha sanalsa bitta konver o'n to'qqiz marta «ishlab
chiqarilgan» bo'lib qo'shilardi — javob esa bitta: tsexdan nechta
mahsulot CHIQDI.

Ikki yo'l bilan chiqadi va **ikkalasi ham sanaladi**:

  1. **boshqa TSEXGA o'tkazildi** — `unit_moves`, bo'limi begona
     tsexga tushgan qator;
  2. **T/M OMBORGA topshirildi** — qadoqlash tsexining yagona chiqishi,
     va u `unit_moves` ga YOZILMAYDI: mudir qabul qilganda `fg_on`
     qo'yiladi, konver esa o'z bo'limida turaveradi. Faqat birinchisi
     sanalsa oxirgi tsexda raqam HAR DOIM nol bo'lib turardi.

Tsex — BO'LIMNING tsexi, javobgar tsex emas: ish mahsulot JISMONAN
turgan joyda bajariladi. Konver uch tsexdan o'tsa uchalasida ham
sanaladi — har biri o'sha ishni qilgan.

**Sarlavhada yig'indi, ostida mahsulotlar**, va yig'indi O'LCHOV
BIRLIGI bo'yicha ajratiladi: stul DONA, penal KOMPLEKT — qo'shib
bo'lmaydi (ombor qoldig'i bilan bir xil qoida). Ro'yxat **beshta
bilan cheklanadi** va qolgani bosilganda ochiladi: telefonda o'nta
mahsulot qatori butun ekranni egallab, ish — bo'limlar ro'yxati —
pastga tushib ketardi.

**★ T/M OMBORGA TOPSHIRILDI — TURI BO'YICHA** (zavod qarori,
2026-11; `/api/units/dashboard` dagi `topshirildi`, Ishlab chiqarish
paneli). «Oktabrda nechta penal, kamod, stol, stul, sp ishlab
chiqardik» — ombordagi «Kirdi» bunga toza javob bermaydi: unga
vitrinadan va mijozdan qaytgani, boshlang'ich qoldiq va matras ham
tushadi. Jadval: qator — TUR (o'lchov birligi bilan), ustun — OY,
qavsda konverlar soni. Faqat tsexdan kelgani: `fg_on` (mudir qabul
qilgan kun), marshruti bor, OMBORGA to'g'ridan-to'g'ri kiritilgan
boshlang'ich qoldiq emas (`is_opening`, `fg_by` bo'sh, `fg_on <=
created_at`; tsexda kiritilib keyin qabul qilingani SANALADI), mijozdan qaytgan bo'lak
emas (`cust_return_items.new_unit_id` yoki izoh — `clonePart` uni
ko'chiradi). Test mustaqil SQL bilan solishtiradi.

**Tsex boshlig'i konverni kim kutayotganini ko'radi** — bo'limlar
ekranining O'ZIDA, alohida oyna emas. Konver yonida ikkita raqam turadi:
soni (jismonan nechta) va ostida «N buyurtmada». Qator bosilsa ostida
kim, nechta va qachonga kutayotgani chiqadi (`GET /api/units/:id/bron` —
jurnalda ham shu yo'l, ikkinchi so'rov yozilmadi). **Pul yo'q.**

Alohida tab qilinmadi: boshliq kun bo'yi bo'limlar ro'yxatida turadi va
javob o'sha yerda, ish qilayotgan joyida bo'lishi kerak — ikkinchi
ekranga o'tib, qaytib kelib o'tirmasin. Alohida ustun ham qilinmadi:
telefonda qator panjaraga aylanadi (`.board`, `style.css`) va yettinchi
ustunga joy yo'q, shuning uchun raqam SONI katagining ichida turadi.

`/:id/bron` huquqi `production.entry` ni ham oladi: tsex ustasida jurnal
yo'q, lekin o'z konverini kim kutayotganini bilishi kerak. Tsex doirasi
u yerda ham CHEGARA — boshqa tsexning konveri so'ralsa 403.

**Yangi buyurtma oltin nuqta bilan turadi** (`unit_bron_seen`). «N
buyurtmada» yozuvining o'zi yetarli emas: u har kuni turadi va ko'z unga
o'rganib qoladi — boshliq 10 talik konverni bir hafta ko'rib yurib,
bugun unga mijoz biriktirilganini sezmay qolardi. Shuning uchun har
xodim uchun «shu konverni qachon ochib ko'rdim» yozib boriladi: undan
keyin tushgan bron YANGI bo'lib turadi. Bo'lim sarlavhasida ham soni
chiqadi («2 ta yangi buyurtma») — telefonda bir bo'limga o'nlab qator
tushadi va ularni birma-bir ko'zdan kechirish kerak bo'lardi.

Belgi xodimga bog'langan: bir tsexda ikki boshliq bo'lsa, birining
ko'rgani ikkinchisiniki hisoblanmaydi. **Alohida «o'qildi» tugmasi
yo'q** — qatorni ochish ro'yxatni o'qish demak, va `/:id/bron` o'sha
so'rovning o'zida belgini o'chiradi (ikkinchi so'rov yozilmadi).

Bron SONI oshirilsa ham yangi — mijozga va'da qilingan dona o'zgardi;
`created_at` bunda qimirlamaydi, shuning uchun alohida `changed_at`.
Belgi ishga tushgan kungacha qo'yilgan bronlar yangi hisoblanmaydi
(`migration_flags`: `bron-korildi`): aks holda birinchi deploy'dan keyin
har tsexda o'nlab belgi chiqib, haqiqiy yangi buyurtma o'sha to'da
orasida ko'rinmay ketardi.

Telegram xabari BRON uchun yozilmadi (zavod qarori): boshliq kun bo'yi
bo'limlar ro'yxatida turadi va ekrandagi belgi yetarli. Konver
SO'ROVIGA esa yozildi — pastda: tasdiqlovchi u ekranda o'tirmaydi.

**★ KONVER TASDIQDAN O'TADI** (`unit_requests`, `/sorovlar.html`,
`sql/units.sql`). Zavod qarori (2026-09): konverni **hech kim o'zi
ochmaydi**. Kim kiritsa ham — ma'lumot kirituvchi bo'ladimi, tsex
boshlig'i bo'ladimi — yozgani navbatga tushadi va **rahbariyat
tasdiqlagandan keyin** konverga aylanadi. Sabab: konverning ochilishi
pulga tegadi — xom ashyo sarflanadi, ishbay oylik shu raqamga yoziladi
va ombor qoldig'i o'zgaradi.

  **Yozadi** — `production.request`: ma'lumot kirituvchi va tsex
  boshlig'i.
  **Tasdiqlaydi** — `production.approve`: direktor, ishlab chiqarish
  boshlig'i, administrator.

Konverni TO'G'RIDAN-TO'G'RI ochish (`POST /api/units/`) endi
`production.manage` da — ya'ni tasdiqlaydigan odamning o'zida.
Jurnaldagi «+ Yangi konver» tugmasi ham o'sha huquqda; qolganlarda u
umuman chizilmaydi.

`production.units` endi konver OCHMAYDI: u jurnalni TO'LDIRISH huquqi —
zakaz, mijoz, narx, rang, mato.

**Alohida jadval, `status='draft'` EMAS.** Konver jadvali butun tizimning
o'qi: jurnal, ombor qoldig'i, WIP, bron, balans va o'nlab view shundan
o'qiydi. Yarim haqiqiy qator o'sha yerda tursa, uni har bir so'rovda
chetlab o'tish kerak bo'lardi va bitta esdan chiqqan joy tasdiqlanmagan
mahsulotni qoldiqqa qo'shib yuborardi.

**★ KONVER RAQAMINI TIZIM QO'YADI, XODIM EMAS** (zavod qarori,
2026-09). Ilgari katak so'rovda qo'lda to'ldirilardi va MAJBURIY edi:
zavod raqamni o'z daftarida yuritardi, tizim esa faqat taklif qilardi.
Ikki daftar ikki xil hisob yuritardi — taklifni qabul qilmay o'zinikini
yozgan odam ketma-ketlikda teshik qoldirardi yoki bir xil raqam ikki
mahsulotga tushardi. Endi hisob BITTA joyda va kelgan qiymat e'tiborga
olinmaydi (`requestOne`, `modules/units.js`).

Katak QOLDI, lekin faqat ko'rsatkich bo'lib: xodim mahsulotni tanlagan
zahoti qaysi raqam berilishini ko'radi
(`GET /api/units/requests/next-no`) va o'shani mahsulotning ustiga
yozadi. Raqam so'rov yozilayotganda tutiladi, tasdiqlashda emas —
navbatdagi so'rovlar ham hisobga olinadi va ikki odam bir vaqtda
kiritsa bir xil raqam chiqmaydi (tranzaksiyada `pg_advisory_xact_lock`).

**★ HARF GURUHDA HAM BO'LADI** (`product_groups.no_prefix`,
`no_width`):

    C26-227   stol
    K26-103   sp, penal, kamod
    S26-462   stul

Stol korpus tsexida yuradi, lekin zavod uni «C» bilan yuritadi —
tsexning harfi unga to'g'ri kelmaydi. Muddat kunlari bilan BIR XIL ikki
qavat: TSEXda umumiy qoida (`shops.no_prefix`), GURUHda esa undan
chetga chiqish; guruhniki ustun, bo'sh bo'lsa tsexniki olinadi va yangi
guruh jim qolmaydi. `createOne()` ham shu yo'ldan o'tadi: ilgari u har
doim «K» berardi va jurnaldan ochilgan stul `K26-...` bo'lib ketardi,
so'rov orqali ochilgani esa `S26-...`.

**★ RANG VA MATO FAQAT BORIDAN** (zavod qarori, 2026-09). So'rov
oynasida ikkalasi ham RO'YXAT, qo'lda yozilmaydi: bitta «Venge» va
bitta «venge » (oxirida bo'shliq bilan) ombor qoldig'ini ikkiga bo'lib
yuborardi va savdo ro'yxatida bir xil rang ikki marta turardi. Yangi
rang — zavodning qarori, terish xatosi emas: u jurnal orqali
(`production.units`) kiritiladi va shundan keyin ro'yxatda paydo
bo'ladi. Tekshiruv serverda, katta-kichik harfga qaramaydi. Bo'sh
qoldirish mumkin: zahiraga kiritilayotganda rang hali ma'lum emas.

**★ RANG VA MATO RO'YXATI — BITTA JOYDA** (zavod qarori, 2026-11;
`unit_palette`, `modules/palitra.js`, Ma'lumotnomalar → **«Ranglar va
matolar»**, `/ranglar.html`). Ro'yxat konverlardan yig'iladi va
matras kirimidagi erkin katakdan «200x220», «Dora» kabi yozuvlar butun
zavodning rang ro'yxatiga tarqalgan edi. Endi ro'yxat = konverlarda
ishlatilgani + oldindan QO'SHILGANI − OLIB TASHLANGANI (`royxat`),
tekshiruv bitta (`tekshir`): so'rov, buyurtma, matras kirimi, ombordagi
rangni tuzatish va jurnal shundan o'tadi.

**Yangi rangni faqat sahifa qo'shadi** (`production.manage` —
administrator va ishlab chiqarish boshlig'i); so'rov, buyurtma va
kirimda HAMMA faqat ro'yxatdan tanlaydi. Istisno — jurnal tahriri
(`yangi: true`), u allaqachon faqat o'sha ikki rolga ochiq. **Olib
tashlash konverga TEGMAYDI** (`hidden`): buyurtma va bron o'sha matnga
bog'langan — nom faqat ro'yxatlardan chiqadi va yangi yozuvda qabul
qilinmaydi; turgan qiymat tegilmasa tekshirilmaydi. Matras kirimidagi
«Rangi» ham endi ochilma.

**Zahira belgisi ham so'rovda** (`is_stock`): buyurtmasiz, oldindan
ishlanayotgani kiritayotgan odamga boshidan ma'lum — tasdiqlangandan
keyin jurnaldan qidirib belgilash ortiqcha ish bo'lardi.

**★ IZOH XODIMDAN XODIMGA YOZILADI, va u KO'RINADI** (zavod qarori,
2026-10). So'rov oynasida «Izoh» katagi bor va unga tsex boshlig'i
mahsulotning tafsilotini yozadi («o'ng tomoni oyna», «mijoz
o'lchamini o'zgartirdi»). Katak ishlardi, lekin yozilgani HECH QAYERDA
ko'rinmasdi: tasdiqlovchi so'rovni ko'rar, izohini ko'rmasdi; konver
ochilgach jurnalda ham, usta ekranida ham u yo'q edi. Ya'ni odam
yozardi va javob olmasdi — keyin yozishni to'xtatardi.

Endi izoh UCHALA ekranda mahsulot nomining OSTIDA, mayda yozuvda
(`.izoh`, `style.css`): so'rovlar ro'yxatida, jurnalda va bo'limlar
ekranida. Alohida ustun qilinmadi — telefonda qator panjaraga
aylanadi va yettinchi ustunga joy yo'q (bron soni bilan bir xil
sabab). **Mijoz ismi ham** (zavod qarori, 2026-10): savdo yozgan so'rovda
zakaz raqami yonida mijoz turadi — so'rovlar ro'yxatida ham, Telegram
xabarida ham («Z26-0758 · Qarshi Husan»): tasdiqlovchining birinchi
savoli «bu kimga?».

**Telegram xabariga ham qo'shiladi** (`requestOne` izohni
qaytaradi): tasdiqlovchi ko'pincha javobni o'sha yerda beradi va
sahifani umuman ochmaydi.

`/board` ning select ro'yxati ATAYLAB to'liq sanalgan
(`v_unit_register` dan `r.*` emas), shuning uchun yangi ustun u yerga
QO'LDA qo'shiladi — jurnalga esa o'zi tushadi. Buni bilib qo'yish
kerak: ustun view'ga qo'shilgani bilan usta ekranida paydo
bo'lmaydi.

**★ TIZIM IZOHGA O'Z MATNINI YOZMAYDI.** Savdo so'rov yuborganda
izohga `Buyurtma Z26-0758` deb yozib qo'yilardi va natijasi ikki
tomondan noto'g'ri edi: zakaz raqami jurnalda ALLAQACHON o'z ustunida
turadi, ya'ni ekranda bir xil raqam ikki marta ko'rinardi — ustiga u
odamning katagini EGALLAB olardi: boshliq o'z izohini yozsa, uning
ustiga mashina yozgani tushardi. Izoh — ODAMNING gapi, tizimning
yozuvi emas; eski qatorlar bir martalik tozalandi
(`migration_flags`: `izoh-zakaz-takror`).

Tasdiqlangach konver ODATDAGI `createOne()` bilan ochiladi: raqami ham,
harakat yozuvi ham, jamlanma hisobot ham bir xil yo'ldan o'tadi.
**So'ralgani AYNAN o'sha holida** ochiladi — soni ham, rangi ham
o'zgartirilmaydi: tasdiqlovchi boshqacha xohlasa rad etadi va sababini
yozadi, aks holda boshliq nima so'raganini keyin solishtirib bo'lmasdi.

**★ TASDIQDAN OLDIN TAHRIRLANADI** (zavod qarori, 2026-10;
`PATCH /api/units/requests/:id`, ro'yxatdagi **«Tahrirlash»**). Bitta
xato raqam uchun so'rovni rad etib, qaytadan yozish raqamni yoqardi va
ish bir kun turib qolardi. Kutib turgan so'rovda soni, rang, mato,
sanalar, izoh va zahira belgisi tuzatiladi; **mahsulot o'zgarmaydi** —
konver raqamining harfi undan chiqqan. Kim: tasdiqlovchi yoki so'rovni
yozgan odamning o'zi. Tekshiruv yozishdagi bilan BITTA
(`sorovTekshir`). Solishtirish yo'qolmadi: eski va yangi qiymat audit
jurnalida (`request-edit`, `edi`/`boldi`), tasdiqlovchi tuzatsa
so'rovchiga Telegram ketadi — nima o'zgargani bilan. Tasdiqlash esa
eskicha: ekranda turgan holida ochiladi.

**★ BITTA RAQAM — BIR NECHTA RANG** (zavod qarori, 2026-11;
`requestOne` dagi `lines`, so'rov oynasidagi **«+ Boshqa rang»**).
10 talik konverning 5 tasi bir rangda, 5 tasi boshqasida bo'ladi,
raqami esa BITTA — zavod uni mahsulotga shunday yozadi. Har rang
qatori ALOHIDA so'rov qatori bo'ladi (o'z soni, rangi, matosi), raqam
umumiy; kalit raqam + rang + mato (`idx_unit_req_no_rang`). Bir xil
rang ikki qatorda rad etiladi, zahirada va buyurtma qatoriga
so'rovda bitta rang.

**Bitta konver — bitta qaror**: qatorlardan biri tasdiqlansa yoki rad
etilsa butun raqam birga hal bo'ladi — yarmi jurnalda, yarmi navbatda
qolmaydi. Tasdiqlanganda bo'lak bo'lib ochiladi (`createOne` dagi
`qism`, `part` 1, 2…) — konver bo'linishi bilan bir xil idiom, ya'ni
jurnal, muddat, ombor va tannarx eskicha ishlaydi.

**Rangi boshqa bo'lak QO'SHILMAYDI** (`placePieces`): bo'laklar bir
bo'limda uchrashsa ham rang yoki mato boshqa bo'lsa alohida qator
bo'lib qoladi — aks holda bittasining rangi jimgina yo'qolardi. Ombor
ichidagi qo'shilish allaqachon rangni tekshirardi.

Chegara so'rashda ham bor: tsexi biriktirilgan xodim FAQAT o'z
tsexining mahsulotiga so'rov yozadi (mahsulot qaysi tsexniki —
`owner_shop_id`, bo'lmasa marshrutning birinchi qadami). Doirasi
bo'lmagan xodim hamma mahsulotga yozadi.

**Ro'yxatning O'ZI ham shu doira bo'yicha qisqaradi**: stul kiritadigan
odamga faqat stullar ko'rinadi — penal oldida turib, har safar
o'rtasidan izlab o'tirmasin. Buning uchun `/api/ref` har mahsulot yonida
`shop_id` ni ham beradi (javobgar tsex → marshrutni boshlaydigan
bo'limning tsexi), sahifa esa uni xodimning `scope_shop_ids` i bilan
solishtiradi. **Bu QULAYLIK, himoya emas**: chegara baribir serverda
(`shopOfProduct`) — ro'yxatni chetlab, id ni qo'lda yuborsa ham qabul
qilinmaydi.

**★ SO'ROVNI KIM YOZISHI XODIMDA BELGILANADI**
(`workers.can_request_unit`, zavod qarori 2026-09). Stol va stul
so'rovini endi SAVDO yozadi, ya'ni o'sha tsexning boshlig'iga «Konver
qo'shish» sahifasi ortiqcha bo'lib qoldi — korpus boshlig'iga esa u
kerak.

**Rol buni ajrata olmaydi**: ikkalasi ham `tsex_usta` va rol huquqlari
KODDA turadi (`sql/core-seed.sql`), ya'ni bitta odam uchun
o'zgartirib bo'lmaydi. Shuning uchun belgi XODIMDA —
`can_hold_cash`, `sees_warehouse`, `can_release` bilan bir xil idiom
va bir xil sabab. Kodga na ism, na lavozim yoziladi (4-qoida):
ertaga o'sha odam almashsa bitta katakcha ko'chadi.

**Standarti `true`** — hech kimning ekrani o'zidan-o'zi o'zgarmaydi
(`sees_warehouse` bilan bir xil sabab). `false` bo'lsa deploy kuni
so'rov yozadigan odam qolmay, ish birinchi kundanoq to'xtardi;
ortiqcha so'rovchi esa zararsiz — so'rov baribir rahbariyat
tasdig'idan o'tadi.

Belgi olib tashlansa **`production.request` UMUMAN o'qilmaydi**
(`erp/auth.js`, `loadWorker`): menyudagi havola ham, sahifa ham, API
ham BIR VAQTDA yopiladi. Har sahifaga alohida tekshiruv yozilsa
ertaga qo'shilgani unutilardi. **Faqat SHU huquq** olib tashlanadi:
`production.approve` yoki `sales.manage` bor odamda sahifa o'sha
huquqlar bilan ochiq qolaveradi — aks holda direktorning katagi
belgilanmagani uchun TASDIQLASH ham yopilib qolardi.

Doira **Xodimlar sahifasida** qo'yiladi: rol yonidagi «Barcha tsex»
ro'yxatidan tsex tanlanadi. Kodga ism ham, tsex ham yozilmaydi
(4-qoida). Bo'lim so'ralmaydi: konver
«boshlanmagan» bo'lib ochiladi va boshliq uni o'z ekranidan bir bosishda
ishga tushiradi.

**★ NAVBAT TASDIQLOVCHINI O'ZI TOPADI** (zavod qarori, 2026-09).
Tasdiqlovchi kun bo'yi so'rovlar sahifasida o'tirmaydi: u jurnalda,
hisobotda yoki umuman saytdan tashqarida bo'ladi. Ilgari navbatni
BILISH uchun o'sha sahifani ochib ko'rishdan boshqa yo'l yo'q edi va
ertalab yozilgan so'rov kechgacha turib qolardi. Ikki yo'l bilan
aytiladi va ikkalasi bir-biriga bog'liq emas:

  1. **Menyudagi belgi** — pastda, «Navbat» bo'limida: so'rov navbati
     o'sha yerdagi navbatlardan bittasi.

  2. **Telegram** — belgi faqat sayt ochiq bo'lganda ko'rinadi,
     direktorning cho'ntagida esa telefon turadi. So'rov yozilganda
     xabar `notifications` NAVBATIGA qo'yiladi (`production.approve`
     huquqiga yo'llanadi), yuborilishi esa alohida: API javobi
     Telegramning javobini kutmaydi — bot javob bermasa so'rov yozish
     ham to'xtab qolardi.

     Yuboruvchi `erp/server.js` da (`xabarJadvali`), daqiqada bir marta,
     zaxira jadvali bilan bir xil idiom — alohida bot jarayoni
     ko'tarilmadi. **`ERP_TG_TOKEN` yo'q bo'lsa JIM turadi** va hech
     narsani buzmaydi: xabarlar navbatda yig'ilaveradi. Kimga borishini
     xodimning `tg_id` si hal qiladi (Xodimlar sahifasida yoziladi —
     kodga na ism, na raqam: 4-qoida).

`notify.queue()` ga tranzaksiya ichidan `client` UZATILADI (3-qoida):
hovuzdan yangi ulanish o'sha tranzaksiyani ko'rmasdi va so'rov
qaytarilsa bo'lmagan konver haqida xabar ketardi.

Rad etish ham, so'rovchining o'zi bekor qilishi ham bitta yo'ldan
(`/reject`), lekin holati boshqa: `rejected` — direktorniki,
`cancelled` — o'zinikidir. Sabab ikkalasida ham so'raladi: boshliq nega
bo'lmaganini bilmasa, o'sha so'rovni ertaga yana yozardi.

**Boshlanmagan konver** — bo'limsiz kiritilgan. U marshrutining BIRINCHI
qadamiga qarab egasini topadi: penal/kamod/sp/stol — korpus tsexi, stul —
stul tsexi. Tsex ekranining tepasida «Boshlanmagan» ro'yxati bo'lib
turadi, tugmasi marshrutning birinchi bo'limini yozadi («→ Arra»).

**Jurnalda ham filtri bor**: «Bo'lim» ro'yxatining boshida
**«— Boshlanmagan —»** turadi (`section_id=yoq`). Tsex ekranidagi
ro'yxat FAQAT bitta tsexniki, jurnalda esa butun zavod ko'rinadi —
ilgari bo'limsiz konverni besh yuz qator orasidan ko'z bilan terib
olish kerak edi.

Filtr **tsex tanlanishini talab qilmaydi** va shu sababdan ro'yxatning
eng boshida: bo'limsiz konverda javobgar tsex bo'sh bo'lishi mumkin (u
marshrutning birinchi qadamidan chiqadi) va ikki filtr birga qo'yilsa
ro'yxat bo'sh chiqardi. `yoq` — bo'lim EMAS, «bo'limi yo'q» degani;
alohida parametr yozilmadi, chunki savol bitta va Excelga chiqarish
ham shu yo'ldan o'tadi (`registerQuery`).

**O'lchov birligi** (`product_groups.uom`) — stul DONA bilan, penal, kamod,
sp va stol KOMPLEKT bilan sanaladi. Guruhga biriktiriladi, mahsulotga emas.
Ombor yig'indisi shu sababdan bitta raqam emas: `by_uom` bo'lib chiqadi —
dona bilan komplektni qo'shib bo'lmaydi.

**★ BOSHLANG'ICH QOLDIQ — FAQAT `production.manage`** (zavod qarori,
2026-09). Bu bir martalik ish va u bajarilib bo'lgan: kundalik konver
kiritadigan xodimga sahifa kerak emas va faqat chalg'itadi. Ochiq
qolsa oddiy konver adashib `Q` raqami bilan ochilib, jamlanma
hisobotga «boshlang'ich qoldiq» bo'lib tushib ketardi — va u yerdan
bo'lim quvvati hisobidan chiqarib tashlanardi.

Tekshiruv **serverda**, `createOne()` da: menyudan sahifani olib
qo'yish himoya emas. Fayldan yuklash (`POST /api/import/units`) ham
o'sha huquqda — u ham `is_opening` yo'li.

**Boshlang'ich qoldiqni omborga kiritish.** «Boshlang'ich qoldiq» sahifasida
**Tseh** ustunidan «T/M ombor» tanlansa, bo'lim katagi o'chadi va «T/M ombor»
ustunidagi sana REJA emas, omborga kirgan FAKT kun bo'ladi: konver darrov
`fg` holatida yaratiladi va qoldiqqa tushadi. Fayldan yuklashda xuddi shu
ish «Omborga kirgan» ustuni bilan bo'ladi. Qoida `createOne()` da — ikkala
yo'l ham shundan o'tadi.

**★ NARX — YUK XATIDAN.** Mijozning qarzi u imzolagan hujjatdagi
summadan hisoblanadi, konver kartochkasidagi narxdan emas: zavod qarori
(«programmani har doim yuk xatidan chiqib ketgan narx bo'yicha ol»).
Chiqarish tasdiqlanganda buyurtma qatoridagi narx konverga KO'CHIRILADI
(`production_units.unit_price`), shuning uchun balans, qarzdorlik va
dalolatnoma uchalasi bir xil raqamni aytadi. Ilgari ikki narx bo'lardi va
qog'ozdagi summa balansdan farq qilardi; narxsiz konver esa balansdan
butunlay tushib qolardi. Eski chiqimlar bir martalik ko'chirildi
(`migration_flags`: `sotilgan-narx`).

**Tan narx hali yo'q**: xom ashyo va ta'minot moduli yozilgandan keyin
shakllanadi; boshlang'ich qoldiq va hozir chiqayotgan mahsulotga zavod
o'zi qo'yadi.

**Mijoz balansi** (`v_customer_sales.balance`) — `boshlang'ich qarz +
CHIQIB KETGAN mahsulot summasi`. Zavod qoidasi: buyurtma yozilgani ham,
bron qo'yilgani ham hali qarz emas — mahsulot mijozda emas. To'lovlar
ayirilmaydi: kassa moduli yozilganda o'sha yerga bitta ayirma qo'shiladi.
Buyurtma oynasida mijoz tanlanganda balans ostida chiqadi.

**Qarzdorlik hisoboti** (`v_customer_ledger`, `/qarzdorlik.html`) — balans
bitta raqam, zavodga esa ORALIQ kerak: «1-sentabrda qancha edi, oy ichida
qancha qo'shildi, 30-sentabrda qancha bo'ldi». Shuning uchun hisobot
balansdan emas, uni hosil qiladigan HARAKATLARdan yig'iladi — har biri
o'z sanasi bilan:

    boshiga + qarzdor - haqdor = oxiriga

**Qarzdor** (debit) — MIJOZNING korxonaga qarzi; mahsulot chiqqanda
oshadi. **Haqdor** (kredit) — KORXONANING mijozga qarzi: oldindan to'lov,
ortiqcha o'tkazma. Saldo shu ikki tomondan birida turadi, shuning uchun
jadvalda bitta ishorali ustun emas, **ikkita ustun**: «boshiga qarzdor /
haqdor», «davr ichida qarzdor / haqdor», «oxiriga qarzdor / haqdor».
Ilgari bitta ustun edi va manfiy raqam haqdorni anglatardi, lekin buni
jadval hech qayerda aytmasdi — 300 ni ko'rgan odam kim kimga qarzdorligini
bilmasdi. Tomonga ajratish `v_customer_ledger` da boshlanadi
(`GREATEST(...)`): manfiy boshlang'ich qarz qarzdor ustunidagi minus emas,
haqdor yozuvi bo'ladi. Yig'indi ham tomon bo'yicha qo'shiladi, ishoralar
qisqartirilmaydi: biri 1000 qarzdor, boshqasi 1000 haqdor bo'lsa «0»
degan javob ikkalasini ham yashirardi.

Kassa moduli yozilmagani uchun haqdor aylanmasi hozircha deyarli bo'sh
(faqat manfiy boshlang'ich qarz tushadi): u yozilganda `v_customer_ledger` ga
bitta UNION shoxi qo'shiladi va hisobot o'zi to'ladi — sahifa ham, so'rov
ham o'zgarmaydi. Sanasi yo'q harakat 1900-01-01 bo'ladi: har qanday
oraliqdan oldin turadi va yig'indidan yo'qolib qolmaydi.

Qator bosilganda ostida o'sha mijozning harakatlari chiqadi (qaysi konver,
qaysi zakaz, qaysi kun) va yonida yugurib boradigan qoldiq. Chegara savdo
bilan bir xil: menejer faqat o'z yo'nalishidagi mijozlarni ko'radi.

**★ MENEJER BO'YICHA FILTR** (zavod qarori, 2026-10). Savdo bo'lim
boshlig'ining savoli «kimning mijozi qancha qarzdor»: menejer ustuni
ilgari ham bor edi, lekin uni SARALAB bo'lmasdi — butun zavodning
ro'yxatidan bittasining mijozlarini ko'z bilan terib olish kerak edi
(buyurtmalar ro'yxatidagi menejer filtri bilan bir xil sabab).

Filtr **SERVERDA** (`?manager_id=`): klientda qisqartirilsa yuqoridagi
kartochkalar baribir butun zavodni qo'shib turardi va «shu menejerga
qancha qarz» degan savolga javob bermasdi. Yig'indi ham filtrlangan
ro'yxatdan chiqadi va test uni RO'YXATNING o'zidan qayta
hisoblanganiga solishtiradi.

Ro'yxat buyurtmalar sahifasi bilan **BIR manbadan**
(`/api/units/customers` dagi `managers`, faqat `is_sales`), aks holda
ikki ekranda ikki xil menejer ro'yxati turardi. **Doirasi bor xodimga
chizilmaydi** — u yerda baribir bitta ism turardi. Filtr CHEGARA
emas: `ownOf` o'z joyida qoladi va ikkalasi `customers.manager_id` ni
alohida shart bo'lib qaraydi.

**★ CHOP ETISH — QOG'OZ O'ZI AYTIB TURADI** (zavod qarori,
2026-10). Aylanma-saldo qaydnomasi devorga ilib qo'yiladi, ya'ni
varaqning o'zi qachongi ekanini aytishi kerak: ekranda sana filtri
turadi, qog'ozda esa YO'Q edi va ikki hafta o'tib raqam qaysi kunniki
ekani noma'lum bo'lib qolardi.

Sarlavha ishlab chiqarish jurnali bilan BIR XIL idiom (`print-head`,
`print-only`): korxona nomi, **oraliq**, **menejer filtri**, qidiruv,
mijozlar soni, chop etilgan kun-soat va **chop etgan XODIM** — devorda
ikkita varaq yonma-yon tursa qaysi birini kim olgani savol bo'lardi.
Ism BAZADAN, sessiyadagi xodimdan keladi (4-qoida). «Hammasi» oralig'i
qog'ozda sana emas, **«boshidan»** deb yoziladi: `01.01.00` sana bo'lib
o'qilardi, holbuki u belgi.

**Yig'indi uchun ikkinchi jadval yozilmadi**: qog'ozda kartochkalar
chizilmaydi (`@media print`: `.grid`), lekin raqam jadvalning «Jami»
qatorida turaveradi — u yerda allaqachon bor.

**★ TA'MINOTCHILAR HISOBOTIDA HAM** (`/taminot-qarzdorlik.html`), va
bir vaqtda: ikkala hisobot ataylab bir xil shaklda (ОСВ) va bitta
ko'z bilan o'qiladi — bittasida chop etish bo'lib, ikkinchisida
bo'lmasa shakl buzilardi (boshlang'ich qoldiq ustuni bilan bir xil
sabab). Farqi bitta: **menejer filtri YO'Q** — u ta'minotchilar
hisobotida umuman chizilmaydi, ya'ni qog'ozda ham yozilmaydi.
Telegram javobi (**«1 ta xodimga yuborildi»**) ham `.no-print`: u
ekrandagi ish quroli, hujjatning o'zi emas.

**`.no-print` endi UMUMIY** (`style.css`, `print-only` ning juftligi):
ilgari u faqat `yukxati.css` da edi va boshqa sahifa undan
foydalanolmasdi. Ekrandagi maslahat yozuvi («qatorni bossangiz
harakatlari chiqadi») qog'ozga chiqmaydi, ustunlarni tushuntiradigan
izoh esa chiqadi — u hujjatning o'zi.

**★ BOSHLANG'ICH QOLDIQ — «DAVR BOSHIGA» NING ICHIDA, AYLANMADA
EMAS** (zavod qarori, 2026-10). Boshlang'ich qarz lentada SANALI qator
bo'lib turadi (`opening_debt_on`), ya'ni o'sha sana tanlangan oraliqqa
tushsa u AYLANMAGA qo'shilib ketardi: ta'minotchida kartochka «kelgan
mol va boshlang'ich qarz» deb turardi va «oy ichida qancha mol keldi»
degan savolga javob yo'q edi — 20 833 ning qancha qismi haqiqiy
yetkazib berish ekanini faqat qatorni ochib bilish mumkin edi.

Birinchi yechim ALOHIDA, uchinchi ustun bo'lgan edi: na saldo, na
aylanma — tizim ishga tushgan kundagi raqam. U bir necha kun turdi va
tuzoq ko'rindi: sana oraliqqa faqat BIR MARTA, tizim ishga tushgan
oyda tushadi. Undan keyingi har oraliqda boshlang'ich qoldiq o'tmishda
qoladi, ya'ni ustun HAR DOIM nol bo'lib turaveradi — jadvalda ikkita
bo'sh ustun va yuqorida nol turgan kartochka. Bo'sh ustun savol
beradi, javob emas.

Endi u **«Davr boshiga» ning ichida** va aylanmadan TASHQARIDA:

    boshiga + qarzdor − haqdor = oxiriga   (mijoz)
    boshiga + haqdor − qarzdor = oxiriga   (ta'minotchi)

**Shart SANA bo'yicha emas, `kind` bo'yicha** (`kind = 'opening'`):
boshlang'ich qarz — «davr boshidagi saldo» degani va uning sanasi
oraliqning ichiga tushgani bu javobni o'zgartirmaydi. «Hammasi»
oralig'ida ham, kelasi oyda ham bitta raqam chiqadi.

Shu bilan birinchi muammo ham joyida hal bo'lib qoladi: boshlang'ich
qarz «kelgan mol» ga QO'SHILMAYDI, ya'ni haqdor aylanmasi faqat
davr ichida kelgan molni aytadi.

**Ikkala hisobotda ham bir vaqtda qilindi** — ular ataylab bir xil
shaklda (ОСВ) va bitta ko'z bilan o'qiladi: bittasida ustun paydo
bo'lib yoki yo'qolib, ikkinchisida qolsa shakl buzilardi.

**Solishtirma dalolatnoma** (`/dalolatnoma.html`) — o'sha lentaning
MIJOZGA beriladigan ko'rinishi: bitta mijoz, bitta oraliq, boshiga va
oxiriga saldosi bilan. Hisobot «kim qancha qarzdor» degan savolga zavod
ichida javob beradi, dalolatnoma esa mijoz bilan YUZMA-YUZ solishtirish
uchun — shuning uchun har qator HUJJATGA bog'langan:

  · chiqib ketgan mahsulot — zakaz raqami, bosilsa **yuk xati** ochiladi;
  · to'lov — order raqami (`P26-0004`), bosilsa **kirim orderi** ochiladi
    (`public/kassa-orderi.html`): kimdan, kim olib kelgan, summa, kurs.

**★ MAHSULOT NOMI VA TURI BIRGA YOZILADI** (zavod qarori, 2026-10;
`v_customer_ledger` dagi `note`). Lentada faqat nom turardi —
«Elizabetta — 6 ta» — va mijoz bilan yuzma-yuz o'tirganda u qaysi
mahsulot ekanini aytmasdi: zavodda bitta nom IKKI guruhda uchraydi
(Milano penal ham bor, Milano stul ham). Tayyor mahsulotda nom va
turi bitta narsa: yuk xati ham, konver pasporti ham, ombor qoldig'i
ham, so'rovlar ro'yxati ham **`Nomi · Turi`** deb yozadi va hujjat
ulardan ajralib turishi mumkin emas. Chiqarishdagi «konver
biriktirilmagan» xabari ham shu shaklda.

«Bu 500 dollar qayerdan chiqdi» degan savolga jadvaldagi raqamning o'zi
javob bermasdi — mijoz hujjatni ko'rishi kerak. Ikkalasi ham ALOHIDA
oynada ochiladi: dalolatnoma yonida ochiq turadi, mijoz bilan qator
bo'yicha yuriladi.

Yo'li `v_customer_ledger` ga qo'shilgan `order_id`, `doc_no`, `op_id`
ustunlaridan keladi — sahifa qaysi hujjat ekanini o'zi biladi, ikkinchi
so'rov yozilmadi. To'lov hujjati `GET /api/sales/payment/:id` dan
o'qiladi (savdo huquqi, yo'nalish chegarasi bilan).

**Boshlang'ich qarzdorlik** (`customers.opening_debt`, `$`) — tizim ishga
tushgan kundagi mijoz qarzi. Bir martalik raqam, hisoblanmaydi: kassa
yozilganda qarz shundan davom etadi (`boshlang'ich + sotuvlar − to'lovlar`).
Maydon ISHORALI: musbat — mijoz korxonaga qarzdor, **manfiy — korxona
mijozga qarzdor** (haqdor, ya'ni oldindan to'lov). Ikkita maydon
qilinmadi: bittasi to'ldirilib ikkinchisi unutilsa qarz ikki joyda yotib
qolardi; hisobot uni o'zi tomonga ajratadi.

Ikki yo'ldan kiritiladi:
  1. **Mijoz kartochkasidan** — «Boshlang'ich qarz» va «Qarz sanasi».
     Haqdor minus bilan yoziladi va maydon ostida yozayotganda qaysi
     tomon ekani chiqib turadi.
  2. **Fayldan** — «Qarzdor» va «Haqdor» ALOHIDA ustun (zavod ro'yxati
     shunday yuritiladi va minus qo'yishni hech kim unutmaydi), ustiga
     «Qarz sanasi». Bitta ustunda minus bilan yozilgani ham o'qiladi:
     `opening_debt = qarzdor − haqdor` (`modules/import.js`).

Qayta yuklashda yozilgani O'CHMAYDI, faqat bo'sh bo'lsa to'ladi —
kartochkadan esa tuzatish ham, tozalash ham mumkin.

**★ MIJOZ O'CHIRILMAYDI, ARXIVGA OLINADI** (zavod qarori, 2026-10;
`arxivSababi`, `modules/units.js`; mijoz kartochkasidagi **«Arxivga
olish»**). Mijozga buyurtma, yuk xati, to'lov va konver bog'langan —
qator o'chirilsa qarzdorlik, dalolatnoma va foyda-zarar tarixi
buzilardi. Arxivdagi mijoz (`customers.active = false`) ro'yxatlardan
va buyurtma oynasidan chiqadi, lekin `v_customer_sales` ham uni
o'qimaydi — ya'ni QARZI hisobotlardan jimgina yo'qolardi. Shuning
uchun faqat **hisobi yopiq** mijoz arxivga olinadi: balansi nol,
ochiq buyurtmasi, zavodda unga yozilgan konveri va qabul qilinmagan
qaytarishi yo'q; rad etilsa sabab nomi bilan keladi. Tekshiruv
SERVERDA (`PATCH /customers/:id`, `active: false`). Ro'yxat ostida
**«Arxiv (N)»** — u yerdan qaytariladi; arxivdagi nom qayta
kiritilsa ham mijoz qaytadi.

**Izi yo'q mijoz esa O'CHIRILADI** (`DELETE /api/units/customers/:id`):
buyurtmasi, konveri, kassa operatsiyasi, qaytarishi va boshlang'ich
qarzi yo'q — adashib kiritilgan. Huquqi mijoz qo'shish bilan bir xil
(`can_add_customer`), doira chegarasi bilan; audit `delete`.

**Buyurtma** (`orders` + `order_items`) — mijoz nima so'ragani, qatorlari
bilan: bitta buyurtmada bir nechta mahsulot bo'ladi. Raqamni tizim beradi
(`Z26-0001`). Zavod uni IKKI manbadan bajaradi (zavod qarori): T/M omborda
tayyor turgan konverdan yoki buyurtma kutayotgan **zahiradan**. Buyurtma
uchun yangi konver OCHILMAYDI — ishlab chiqarish o'z rejasi bilan yuradi.
**Stol va stulda bu qoida yumshatildi** (zavod qarori, 2026-09): pastda,
«Savdo ishlab chiqarishga so'rov yozadi».

**★ ZAKAZ RAQAMI ZAVOD DAFTARIDAGI JOYDAN DAVOM ETADI** (`doc_no_start`,
`sql/sales.sql`). Tizim raqamni o'z hisobidan yuritardi, zavodning
qog'oz daftarida esa hisob boshqa joyda turibdi: 2026 yilda
757-buyurtma yozilgan. Ikki raqam ajralib ketsa nakladnoydagi raqam
daftardagisiga to'g'ri kelmasdi. Endi har prefiks uchun boshlanish
raqami bazada turadi va hisob undan past tushmaydi:
`GREATEST(eng katta + 1, first_no)`. Raqam KODDA emas, BAZADA. 2027
uchun alohida qator yozish shart emas: yil almashganda prefiks ham
almashadi (`Z27-`) va qator topilmagach hisob 1 dan boshlanadi.

Sarlavhada: mijoz (balansi bilan), menejer, **buyurtma sanasi**,
**chiqib ketish sanasi**, **qayerga** (`order_destinations`: zavodga
kiradi / yuk terminaliga / mijoz uyiga / do'konga) va **kutib oluvchi
raqami**. Manzil faqat kerak bo'lgan yo'lda so'raladi va o'shanda
majburiy (`needs_address`) — mashina qayerga borishini keyin hech kim
topa olmasdi.

**★ QATOR MAVJUD KONVERLARDAN YOZILADI** (`/api/sales/stock`).
Buyurtma oynasi — **to'liq ekran** (`public/buyurtmalar.html`, `.order-view`;
nomi `sheet` EMAS — u style.css da band va to'qnashsa maydonlar ko'rinmay
qoladi). Maydonlar bir xil kenglikdagi panjarada, to'rttadan.

Qatorda **Mahsulot → Rangi → Matosi**, har biri alohida katak.
**Birinchi mahsulot tanlanadi** (turi uning yonida yozilib turadi):
menejer mijozdan «Milano penal» deb eshitadi, «penal» deb emas.
**Hammasi ro'yxatdan — qo'lda yozish yo'q**: zavodda mahsulot, rangi va
matosi birgalikda bitta narsa, ro'yxatda bo'lmagan rang esa hech qachon
konver topmasdi.

**Ro'yxatda dona soni yozilmaydi.** Tanlash paytida u chalg'itadi:
menejer mijoz so'ragan miqdorni yozadi, konverdagi qolgan dona esa
boshqa mijozniki. Mahsulot ostida faqat QAYERDAN kelishi turadi, aniq
soni esa bron oynasida, har konverning yonida.

Izohda **hamma manba** yoziladi, bittasi emas: «T/M omborda bor ·
ishlab chiqarishda». Ilgari faqat birinchisi chiqardi va omborda bori
ko'rinib, yo'ldagi konver yashirinib qolardi — menejer «T/M omborda
bor» ni o'qib, ishlab chiqarishdagini olish taklif qilinmagan deb
o'ylardi. Holbuki u ham biriktiriladi: «Konver» oynasida uchala manba
ham turadi va omborga eng yaqini tepada. Rang HALI TANLANMAGAN bo'lsa
mahsulotning hamma satri qaraladi — aks holda to'la ombor ustida
«omborda yo'q» deb yozilardi (`srcHint`). Shu sababdan bron qilingan konver yonida ham konverning umumiy
hajmi ko'rsatilmaydi (ilgari «4 / 48» edi va buyurtma 48 ta deb
o'qilardi) — faqat SHU buyurtmaga olingan soni.

Ro'yxat **uch manbadan**, shu tartibda:

  1. **T/M omborda** — tayyor turibdi, darrov beriladi.
  2. **Zahirada** — kutish bo'limida buyurtma kutmoqda.
  3. **Ishlab chiqarishda** — yo'lda; bo'limsiz kiritilgan
     «boshlanmagan» konver ham shu yerda.

To'rtinchi manba yo'q: «buyurtma uchun yangi konver ochilmaydi» degan
qoida sotiladigan narsa allaqachon mavjudligini anglatadi. Eski
buyurtma ochilganda ro'yxatda qolmagan qiymat «Ro'yxatda yo'q» guruhida
saqlanadi — qator o'z qiymatini yo'qotmaydi.

**★ RANGI YO'Q KONVER HAR QANDAY RANGGA YARAYDI** (zavod qarori).
Ishlab chiqarishdagi konver RANGSIZ tug'iladi — zahira ham,
boshlanmagan partiya ham: rang mijoz aytganda ma'lum bo'ladi va
o'shanda bo'yaladi. Shuning uchun:

  · menejer rang tanlagan zahoti ular ro'yxatdan TUSHIB KETMAYDI
    (`rowsFor`, `bosh()` — `public/buyurtmalar.html`);
  · rang katagiga «Rangi tanlanadi» guruhi qo'shiladi: zavodda
    ishlatilgan ranglarning hammasi (`/api/sales/suggest`);
  · izohda «ishlab chiqarishda — rangi tanlanadi» deb yoziladi:
    «bor» bilan «bo'yab beramiz» bir xil javob emas.

Ilgari bu faqat ZAHIRAGA tegishli edi va boshqa rangsiz konver rang
tanlangan zahoti yo'qolardi — menejer «bu rangda konver yo'q» degan
javobni olardi, holbuki zavodda o'sha mahsulotning bo'yalmagan
partiyasi turgan bo'lardi va buyurtma bekorga rad etilardi.

**T/M OMBORDAGI rangsiz konverga bu tegishli emas**: u tayyor turibdi
va rangi allaqachon bor, shunchaki yozilmagan. Uni «istalgan rangga
yaraydi» deb ko'rsatish yolg'on va'da bo'lardi.

**Rang va mato bu yerda ham FAQAT BORIDAN** — so'rov oynasidagi bilan
bir xil qoida. Tekshiruv **serverda** (`assertRang`, `modules/sales.js`):
ro'yxat klientda quriladi, ya'ni qo'lda yuborilgan qiymat shu yerda
tutilishi kerak — bitta «Venge» va bitta «venge » ombor qoldig'ini
ikkiga bo'lib yuborardi. Katta-kichik harfga qaramaydi. Eski
buyurtmada TURGAN qiymat tegilmasa tekshirilmaydi: o'sha rangdagi
konver sotilib ketgan bo'lishi mumkin va qator o'z qiymatini
yo'qotmasligi kerak.

**Zakaz raqami qo'lda ham qo'yiladi** (`orders.order_no`, UNIQUE). Zavod
o'z daftarida raqam yuritadi va nakladnoyda o'sha raqam turishi kerak;
bo'sh qoldirilsa tizim beradi (`Z26-0001`). Raqam o'zgartirilsa
konverlardagi zakaz raqami ham ko'chadi (`production_units.order_no` —
matn), aks holda jurnaldagi raqam buyurtmanikidan ajralib qolardi.

**Vitrina savdoga umuman chiqmaydi.** Do'kondagi mahsulot ko'rgazmada
turadi: u yerdan ham sotilmaydi, sotuv T/M ombordan ketadi. Shuning
uchun qator ro'yxatida ham, bron nomzodlarida ham vitrina yo'q —
vitrina sotuvchisiga o'z nuqtasiniki ham. Tekshiruv serverda
(`CANDIDATE_WHERE` va `/assign`): to'g'ridan-to'g'ri id yuborilsa ham
qabul qilinmaydi. Ombor sahifasida qoldig'i ko'rinaveradi — chegara
savdoniki.

**★ BRON — konver bo'linmaydi** (`unit_reservations`). Konver
buyurtmaning aniq QATORIGA bron qilinadi: bir xil mahsulot ikki xil
rangda bo'lishi mumkin. Bitta konverda bir nechta mijozning broni
bo'ladi — «10 ta ishlanmoqda, 6 tasi Alisherga, 4 tasi bo'sh».

Ilgari bir qismi olinsa konver BO'LINARDI. Ishlab chiqarishdagi konver
uchun bu noto'g'ri: 10 ta stul bitta partiya bo'lib yuradi, bo'limdan
bo'limga birga o'tadi, jurnalda bitta qator bo'lib turishi kerak.
Shuning uchun bron alohida jadval, konverning o'zi qimirlamaydi.
Ombordagi mahsulotda ham xuddi shu — manba bitta bo'lsin.

Bron **uch manbaga** qo'yiladi: T/M ombor (tayyor — vitrina EMAS),
zahira (rangi tanlanadi) va **ishlab chiqarish** (hali yo'lda). Boshqa
buyurtmaga konverning faqat QOLGANI taklif qilinadi.

Ishlab chiqarishdagilar **omborga eng yaqini** bo'yicha saralanadi va
yonida omborga tushish sanasi turadi (`v_unit_register.fg_on`: fakt →
tsex boshlig'i qo'ygan reja → marshrut va quvvatdan taxmin). Mijoz
tezroq oladigan konver tepada tursin — menejer «shu kuni beramiz»
deyishi uchun.

**★ CHIQISH SANASIDAN KEYIN KELADIGAN KONVER OLINMAYDI** (zavod
qarori, 2026-09; `assertMuddat`, `modules/sales.js`). Buyurtmada
«chiqib ketish sanasi» turadi — mijozga aytilgan kun; ishlab
chiqarishdagi konver esa o'z sanasi bilan keladi. Ikkalasi
qarama-qarshi bo'lishi mumkin: mahsulot 5-oktabrda omborga tushadi,
buyurtma esa 30-sentabrda chiqishi kerak.

Ilgari bunday bron JIMGINA qabul qilinardi va buyurtma «Kutmoqda»
bo'lib turaverardi: menejer mijozga sana aytib qo'ygan, ombor mudiri
esa o'sha kuni chiqara olmasdi. Xato chiqish KUNI bilinardi, ya'ni
tuzatishga kech edi. Endi bron rad etiladi va sabab menejerning
O'ZIGA yoziladi: qaysi konver, qachon keladi va buyurtma qachon
chiqadi. Ikki yo'l ham ochiq va ikkalasi ham menejerniki — sanani
keyinga surish yoki omborda turgan boshqa konverni olish; tizim o'zi
hech qaysisini tanlamaydi.

Tekshiruv IKKI joyda va BITTA funksiyada: bron qo'yilganda va chiqish
sanasi o'zgartirilganda. Ikkinchisisiz qoida bitta bosishda chetlab
o'tilardi — uzoq sana bilan bron qilib, keyin sanani oldinga surish
yetardi.

Tegmaydigan uchta hol: **T/M omborda** turgan konver (allaqachon
javonda, kutiladigan sanasi yo'q), **zahira** (unga muddat bashorat
qilinmaydi) va **chiqish sanasi yozilmagan** buyurtma (va'da yo'q —
buzilgan va'da ham yo'q).

Nomzodlar ro'yxatidan OLIB TASHLANMAYDI, sanasi qizil bo'lib turadi
(«chiqish sanasidan keyin»): menejer buni bosishdan oldin ko'radi,
lekin sanani surish ham yo'l va u menejerning qaroriga qoladi.

**★ SAVDO ISHLAB CHIQARISHGA SO'ROV YOZADI — FAQAT STOL VA STULGA**
(zavod qarori, 2026-09; `POST /api/sales/orders/:id/request-unit`,
`product_groups.sales_can_request`).

Menejer mijozdan «12 ta Zero stul» so'rovini oladi; T/M omborda ham,
zahirada ham, ishlab chiqarishda ham u yo'q. Ilgari javob bitta edi —
rad etish: savdo ishlab chiqarishga ish qo'sha olmasdi va buyurtma
yo'qolardi. Endi konver oynasining ostida **«So'rov yuborish»** turadi.

**Konver BU YERDA OCHILMAYDI.** So'rov odatdagi navbatga tushadi va
rahbariyat tasdiqlaydi (`production.approve`), Telegram xabari ham
o'sha yo'ldan ketadi: konverning ochilishi pulga tegadi — xom ashyo
sarflanadi, ishbay oylik shu raqamga yoziladi — va bu qoida savdo
uchun ham o'zgarmaydi. So'rovni yozadigan joy BITTA (`requestOne`,
`modules/units.js`): raqam, rang tekshiruvi va muddat qoidasi ikki
nusxada bo'lsa bir kun bir-biridan ajralib ketardi.

Tasdiqlangach konver **«boshlanmagan»** bo'lib ochiladi — tsex
boshlig'i uni o'z ekranidan bir bosishda yo'lga chiqaradi, ya'ni
ishlab chiqarish o'z tartibini yo'qotmaydi — va **o'sha qatorga O'ZI
biriktiriladi** (`unit_requests.order_item_id`). Bron qo'lda
qoldirilsa menejer har kuni so'rovlar ro'yxatini ochib, tasdiqlanganini
kutib o'tirardi va keyin konverni jurnaldan qidirib topardi. Soni qator
YOPILMAGANI bilan cheklanadi: so'rovdan keyin o'sha qatorga boshqa
konver biriktirilgan bo'lishi mumkin. Chiqish sanasi bu bronda
tekshirilmaydi (`assertMuddat`) — konver aynan shu buyurtma uchun
so'ralgan va rad etish tasdiqlashning O'ZINI yiqitardi.

**SP, PENAL va KAMODga tegishli emas**: ularning yo'li uzun va rejasi
oldindan tuziladi, savdo esa o'rtasiga qator qo'shib yuborardi. Ro'yxat
BAZADA — ertaga zavod «endi kamod ham» desa bitta katakcha belgilanadi
(4-qoida). Tugma ularda umuman chizilmaydi, tekshiruv esa **serverda**:
qator id sini qo'lda yuborsa ham qabul qilinmaydi.

**Ekranda «bron» so'zi yo'q.** Bron — ICHKI mexanizm (konverni qatorga
biriktirish); menejer esa buyurtma qay ahvolda ekanini o'qiydi:

  · **Boshlanmagan** — konver biriktirilmagan, yoki bor-u tsex uni
    yo'lga chiqarmagan;
  · **Ishlab chiqarilmoqda** — bir qismi hali omborga kelmagan;
  · **Tayyor** — hammasi T/M omborda, chiqarishga tayyor;
  · **Mijozga chiqarilsin** — savdo mijoz bilan kunini kelishdi va
    chiqarishga ruxsat berdi; mudir chiqarishni kutmoqda;
  · **Chiqib ketdi** — mudir tasdiqladi, mahsulot zavoddan chiqdi va
    mijoz balansiga qo'shildi;
  · **Bekor qilingan**.

**★ «OMBORGA YUBORILDI» EMAS, «MIJOZGA CHIQARILSIN»** (zavod qarori,
2026-09). Nom OMBORNI emas, MIJOZNI ko'rsatishi kerak: mahsulot tayyor
bo'lgach savdo mijoz bilan gaplashadi, chiqish kunini kelishadi va
SHUNDAN KEYIN chiqarishga ruxsat beradi. «Omborga yuborildi» esa ichki
ko'chirishdek o'qilardi — go'yo mahsulot boshqa javonga o'tgandek,
holbuki bu MIJOZGA berilishi haqidagi qaror. Tugma ham shunday:
«Omborga yuborish» → **«Mijozga chiqarish»**.

**★ RUXSATNI BITTA ODAM BERADI** (`workers.can_release`, zavod qarori
2026-09). Buyurtmani har menejer yozadi, lekin CHIQISH kunini bitta
odam nazorat qiladi: aks holda ikki menejer bir kunga ikkita mashinalik
mahsulot chiqarib yuborardi va buni faqat ombor eshigi oldida bilinardi.

**Belgi XODIMDA, rolda emas** (`can_hold_cash`, `cash_all_customers` va
`sees_warehouse` bilan bir xil idiom). Rol buni ajrata olmaydi: ruxsat
beradigan odam ham `sotuvchi`, qolganlari ham, va rol huquqlari KODDA
turadi — bitta odam uchun o'zgartirib bo'lmaydi. Kodga ism ham, lavozim
ham yozilmaydi (4-qoida): ertaga o'sha odam almashsa bitta katakcha
ko'chadi. Qo'yiladigan joyi — **Xodimlar sahifasi**, «Savdo» bo'limida.

**Standarti `false`, va bu ataylab**: `true` bo'lsa qoida BUGUN
ishlamasdi — ertaga ishga olingan menejer ham jim turib ruxsat bera
olardi, ya'ni «bitta odam» degan qoidaning o'zi buzilardi. Belgisi yo'q
xodimda tugma UMUMAN chizilmaydi va SABABI ekranda yozilib turadi —
tugmani topolmagan odam uni qidirib yurmasin. Tekshiruv **serverda**:
yashirish himoya emas.

**Administratorga belgi bir martalik qo'yiladi**
(`migration_flags`: `chiqarish-qayta-tasdiq`): standarti `false` bo'lgani
uchun deploy kuni u hech kimda bo'lmasdi va HECH KIM — tuzatadigan
odamning o'zi ham — ruxsat bera olmasdi. Keyin zavod belgini kimga
qo'yishni o'zi hal qiladi.

**★ TURGAN BUYURTMALAR «TAYYOR» GA QAYTARILDI** (o'sha bayroq bilan).
Qoida ishga tushgan kuni «Mijozga chiqarilsin» da turgan buyurtmalarni
ESKI tartib yuborgan edi — ularni hech kim yangi qoida bo'yicha
tasdiqlamagan. Qolib ketsa mudir ertalab ularni chiqarib yuborardi va
ruxsat bosqichi birinchi kundanoq chetlab o'tilgan bo'lardi. Kunlik reja
ham tozalanadi — `/unsend` bilan AYNAN bir xil yo'l. Chiqib ketganlarga
TEGILMAYDI: mahsulot mijozda va uning qarzida.

**★ BELGI HOLAT NOMI BILAN BIR XIL ATALMAYDI** (zavod qarori, 2026-09).
To'liq bo'lmagan buyurtmaning yonidagi yozuv ilgari «Mijozga
chiqarilsin» deb turardi va «Ishlab chiqarilmoqda» tabidagi qatorda
AYNAN holat nomi ko'rinardi — menejer uni buyurtma allaqachon o'sha
holatda deb o'qirdi, holbuki mahsulotning bir qismi hali tsexda. Endi
belgi ODAM bosgan tugmaning izi bo'lib turadi (**«Chiqarishga
berilgan»**), holat esa o'z ustunida qoladi: ikkala javob aralashmaydi.

Holat va mexanizm O'ZGARMADI (`orders.status = 'to_ship'`), faqat
ekrandagi nomi: baza ustuni, `/send`, `/unsend` va mudirning ro'yxati
o'sha holda qoladi.

**T/M ombor mudiri FAQAT shu holatdagi buyurtmani ko'radi**
(`GET /api/sales/shipping`, `WHERE o.status = 'to_ship'`) — «Tayyor»
buyurtma unga UMUMAN chiqmaydi: u hali savdoning qo'lida va mijoz bilan
kun kelishilmagan. Mudir uni chiqarib yuborsa mijozga aytilmagan kunda
mashina ketardi.

**Tab tartibi ham o'zgardi** — endi ISHNING ketma-ketligi bo'yicha:
«Tayyor» menejerning qo'lida turgani, «Mijozga chiqarilsin» esa undan
KEYIN keladi va mudirning ishi bo'lib qoladi. Ilgari teskari edi
(«Omborga yuborildi» oldinda), chunki u ombor kunini tuzadigan ro'yxat
edi.

**★ TUGMA IKKI JOYDA: QATORDA VA TO'DALAB** (zavod qarori, 2026-09).
Ilgari u faqat buyurtma ICHIDA edi — ruxsat beradigan odam ertalab
o'nta «Tayyor» buyurtmani har birini ochib, tugmani bosib, yopib
chiqardi: o'ttiz bosish. Endi:

  · **qatorda** «Chiqarishga» tugmasi — kun davomida bitta buyurtma
    uchun («mijoz qo'ng'iroq qildi, ertaga olib ketadi»);
  · **katakcha + tepadagi bitta tugma** — ertalabki to'da uchun.

Ikkalasi ham «Tayyor» qatorda va faqat BELGISI bor xodimda chiziladi.
Tugma **belgilanganda** chiqadi: doim turgan «0 tasini chiqarishga
berish» savol qoldirardi.

**Sana bu yerda SO'RALMAYDI.** «Chiqib ketish sanasi» buyurtmada
allaqachon turadi — menejer uni mijoz bilan kelishib qo'ygan — va u
uchta joyda ishlaydi: bron tekshiruvida (`assertMuddat`), mudirning
saralashida va kechikish belgisida. Ruxsat berayotganda uni ikkinchi
marta so'rash o'sha maydonni ikki joydan tahrirlash bo'lardi (muddat
masalasida zavod buni allaqachon rad etgan: «bitta ishni ikki marta
qildirardi»). Kun o'zgarsa buyurtma ochiladi va sana O'SHA YERDA
to'g'rilanadi.

**Qoida BITTA joyda** — `sendOne()` (`modules/sales.js`): chegirma,
«qayerga» va ruxsat tekshiruvlari ikki nusxada bo'lsa to'dalab
yuborilgani bitta-bitta yuborilganidan boshqa qoidaga bo'ysunardi.

**★ BITTASI YIQILSA QOLGANI O'TAVERADI**, va bu ataylab: o'nta
buyurtmadan birida chegirma tasdiqlanmagan bo'lsa, qolgan to'qqiztasini
ham rad etish kunni to'xtatardi. Yiqilgani **NOMI va SABABI** bilan
qaytariladi — «bittasi o'tmadi» degan xabar qaysi biri ekanini aytmasdi
va odam ro'yxatni qaytadan ko'zdan kechirardi.

**★ O'Z BUYURTMASIGA RUXSAT** (`workers.can_release_own`, zavod
qarori 2026-10). Ba'zi menejer o'z mijozining chiqish kunini o'zi
kelishadi. Belgi `can_release` dan TOR: faqat o'zi yozgan yoki o'z
mijozining (1- yoki 2-menejer) buyurtmasi — `assertOwn` bilan bir xil
uch maydon. Ekran tugmani `meniki` dan chizadi (`/orders` va
`/orders/:id` javobida, SERVER hisoblaydi), tekshiruv `sendOne` da.
Belgi Xodimlar sahifasida, standarti `false` (4-qoida).

**«Qaytarib olish»** esa `sales.manage` da qolaveradi va mudir
chiqarmaguncha ochiq: xato bergan menejer o'zi orqaga oladi.

**★ MUDIR HAM «TAYYOR» GA QAYTARADI** (zavod qarori, 2026-10;
`POST /api/sales/orders/:id/return-ready`, «Jo'natish» tabidagi
**«Tayyorga qaytarish»**). Mijoz kelmay qoldi yoki kunni surdi —
buyurtma mudirning ro'yxatida osilib turardi va qaytarish faqat
savdoning qo'lida edi. Yo'l `/unsend` bilan AYNAN bir xil (holat va
kunlik reja tozalanadi), farqi ikkita: **sabab MAJBURIY** va
menejerga Telegram ketadi (`order_ready`) — yangi kunni mijoz bilan u
kelishadi va qaytadan chiqarishga beradi. Huquqi `SHIP` (ombor
mudiri).

**★ TAB YONIDA JAMI SUMMA** (`GET /api/sales/orders` javobidagi
`jami`; zavod qarori 2026-09). Qatorda summa ilgari ham bor edi,
lekin menejerning savoli boshqa: «bu tabda jami qancha pul turibdi» —
o'ttizta qatorni ko'z bilan qo'shib bo'lmaydi.

Raqam **SERVERDA** hisoblanadi, sahifada emas, va shu sababdan ikki
narsa to'g'ri bo'ladi. Birinchisi: ro'yxat 500 qator bilan
cheklangan, ya'ni klientdagi yig'indi 501-buyurtmadan keyin jimgina
kamayib borardi. Ikkinchisi: raqam HAR tab uchun keladi, tanlangani
uchun emas — aks holda menejer «chiqib ketganida qancha» degan
javobni olish uchun tabni bosib ko'rishi kerak bo'lardi (ombor
tarixidagi kirim/chiqim filtri bilan bir xil qoida).

Shart ro'yxatnikiga AYNAN teng, faqat HOLAT filtri olib tashlangan —
u yerda holat guruh bo'lib turadi. **Mijoz va menejer filtri esa
yig'indiga TA'SIR QILADI**: «shu mijozga qancha» degan savolga javob
kerak, butun savdo aylanmasi emas. Test raqamni RO'YXATNING o'zidan
qayta hisoblanganiga solishtiradi — menyudagi navbat belgisi bilan
bir xil qoida va bir xil sabab: ikki joyda yozilgan shart bir kun
ajralib ketardi.

Nol ham yoziladi: bo'sh raqam «hisoblanmadi» degan savol qoldirardi,
nol esa javob — bu tabda buyurtma yo'q.

**★ «HAMMASI» DAGI SUMMA — FAQAT ZAVODDA TURGANI** (zavod qarori,
2026-09): boshlanmagan + ishlab chiqarilmoqda + tayyor + mijozga
chiqarilsin. Ilgari u HAMMA holatni qo'shardi va javob ma'nosini
yo'qotardi: chiqib ketgani o'tgan savdo (uning puli allaqachon
mijozning qarzida va foyda-zararda), bekor qilingani esa umuman
yo'q. Ikkalasi qo'shilgach raqam har oy o'sib borardi va «hozir
qancha pullik buyurtma turibdi» degan savolga hech qachon javob
bermasdi.

Ikkala tab ham o'z summasi bilan JOYIDA qoladi — «chiqib ketganida
qancha» ham savol, faqat boshqa savol. Shu sababdan chipda raqam nima
ekani yozilib turadi (**«· zavodda»**): qolgan oltitasini qo'shgan
odam boshqa raqam olardi va sababini bilmasdi. Server har holatni
ALOHIDA beradi, qo'shishni sahifa qiladi — qaysi holat «faol»
ekani EKRANNING savoli, serverniki emas.

**★ HOLAT BITTA JOYDA HISOBLANADI** (`HOLAT`, `modules/sales.js`;
zavod qarori 2026-09). Ilgari u IKKI joyda edi: sahifa qatordagi
yozuvni o'zi chiqarardi, tab esa serverdagi boshqa shartdan kelardi.
Shartlar bir-birining ustiga tushardi va qator O'ZI TURGAN TABDAN
boshqa nom bilan ko'rinardi — «Omborda» tabida «Chernovik» va
«Kutmoqda» yozuvli qatorlar aralashib yotardi va qaysi biri javob
ekani noaniq qolardi. Endi server `holat` ustunini beradi, sahifa esa
faqat NOMINI qo'yadi (`STATUS`); tab ro'yxati ham o'sha nomlardan
quriladi.

Tartib yuqoridan pastga o'qiladi, birinchi to'g'ri kelgani javob:
tugagan buyurtma (bekor, chiqib ketdi) → boshlanmagan → ishlab
chiqarilmoqda → mijozga chiqarilsin → tayyor.

**Ekrandagi tab tartibi ISHNING ketma-ketligi bo'yicha**: «Tayyor»
oldinda — u hali menejerning qo'lida, mijoz bilan kun kelishilmoqda;
«Mijozga chiqarilsin» undan keyin va u mudirning ishi.

**★ «BOSHLANMAGAN» — IKKI HOL, BITTA JAVOB** (zavod qarori, 2026-09):
konver umuman biriktirilmagan YOKI biriktirilgan-u tsex uni yo'lga
chiqarmagan. Ikkalasida ham chiqish kuni NOMA'LUM — sana konverning
boshlangan kunidan sanaladi — ya'ni menejer mijozga sana aytib
qo'ymasligi kerak, va savol bitta. Alohida «Yangi» tab shu sababdan
olib tashlandi.

**★ YUBORILGAN, LEKIN HALI TAYYOR EMAS — belgisi bilan.** Bunday
buyurtma o'z joyida («Boshlanmagan» yoki «Ishlab chiqarilmoqda»)
turadi, yonida esa **«Chiqarishga berilgan»** yozuvi. Belgisiz qolsa
menejer uni yubormaganman deb o'ylardi va ikkinchi marta yuborishga
urinardi. Bu OGOHLANTIRISH emas, oddiy yozuv: yuborish to'liq
bo'lmaganda ham mumkin (yuqorida).

**★ MAHSULOT QAYERDA TURGANI «MIJOZGA CHIQARILSIN» DAN USTUN**, va bu
ataylab: o'sha tabda hali tsexda yurgan, hatto BOSHLANMAGAN buyurtmalar
ham turardi va tab «bu yerdagilarni mudir chiqaradi» degan yolg'on
va'dani berardi. Yuborilgani ODAMNING bosgan tugmasi, javonda turgani
esa MAHSULOTNING o'zi haqida — ikkinchisi kuchliroq.

**Holat saqlanmaydi, har safar bronlardan hisoblanadi**: saqlangan
belgi konver omborga kelgan kuni haqiqatdan ajralib qolardi. Saqlanib
turadigani faqat odam bosgan tugmaning izi (`orders.status`) va
tahrirlash, «Qaytarib olish», chop etish o'shanga qaraydi — ekrandagi
nomga emas: `to_ship` buyurtma «Boshlanmagan» bo'lib ko'rinsa ham
savdo uchun YOPIQ bo'lib qolaveradi.

**«Chegirma kutmoqda» — holat EMAS**, buyurtmaning ustiga tushgan
ikkinchi savol: yonida ALOHIDA belgi bo'lib turadi. Ilgari holatning
O'RNIGA yozilardi va qator yana o'z tabidan boshqa nom bilan
ko'rinardi; endi ikkala javob ham bir vaqtda o'qiladi.

**★ KUTAYOTGANLARINI TOPADIGAN FILTR** (zavod qarori, 2026-10;
`GET /api/sales/orders?discount=pending`, ro'yxat ustidagi
**«Chegirma kutmoqda»** katakchasi). Menyuda «3 ta buyurtma chegirma
tasdig'ini kutmoqda» deb turardi, lekin o'sha uchtasini TOPADIGAN
yo'l yo'q edi: chegirma holat emas, ya'ni tabi ham yo'q, va zavodda
yuzlab buyurtma bor. Belgi ishni KO'RSATARDI, lekin unga olib
bormasdi — direktor har qatorni ochib ko'rishdan boshqa yo'l
topolmasdi.

**Tab QILINMADI**: chegirma holat emas (yuqorida) va tab bo'lsa qator
yana o'z tabidan boshqa nom bilan ko'rinardi. Katakcha — ombor
qoldig'idagi «Faqat fakt» bilan bir xil idiom.

**Shart nav.js dagi NAVBAT bilan AYNAN bir xil**
(`discount_status = 'pending'`, chiqib ketgani ham, bekor qilingani
ham sanalmaydi): ikki joyda boshqacha yozilsa menyuda bitta raqam,
ro'yxatda boshqasi turardi. Test raqamni SHU ro'yxatning UZUNLIGI
bilan solishtiradi.

Filtr **SERVERDA** va **yig'indiga ham ta'sir qiladi** — mijoz va
menejer filtri bilan bir xil sabab: «chegirma kutayotganlarida qancha
pul turibdi» degan savolga javob kerak, butun savdo aylanmasi emas.
**Hammaga chiziladi**: direktor tasdiqlaydi, menejer esa «mening
qaysi buyurtmam kutmoqda» degan savolga javob oladi — u ham mijozga
narx ayta olmay turadi; doira (`ownOf`) o'z joyida qoladi.

Manzildan ham qo'yiladi (`?discount=pending`), lekin **menyu havolasi
uni olmaydi**: u butun buyurtmalar sahifasi va navbat belgisi
o'shanga ilinadi (`data-page`) — havolaga filtr yozilsa menyu qatori
har safar qisqargan ro'yxatni ochardi.

**Tasdiqlash tugmasining o'zi buyurtmaning ICHIDA qolaveradi**
(`chegirmaCard`): qaror narx va qatorlarni ko'rib qabul qilinadi,
ro'yxatdan bir bosishda tasdiqlash esa ularni ko'rmasdan qabul
qilish bo'lardi.

Buyurtma baribir BITTA nakladnoy: yarmi tayyor bo'lgani uchun
bo'linmaydi — hammasi omborga yetib kelmaguncha chiqarilmaydi.

Shu sababdan buyurtma ekranida ham, ro'yxatda ham alohida «bron» ustuni
yo'q: u qator sonini takrorlardi («4 / 4»). **Konver biriktirish ham,
qaytarish ham bitta oynadan** — qatordagi «Konver» tugmasi. Nomzodlar
ro'yxatida shu qatorga allaqachon olingan konverlar eng tepada turadi va
yonida «Qaytarish» tugmasi bo'ladi (`CANDIDATE_WHERE` da `mine`).

**Yopilgan buyurtma YUK XATI bo'lib o'qiladi** (chiqarishga berilgan,
chiqib ketgan yoki bekor qilingan) — qog'ozdagi hujjat kabi:

    tepada    korxona nomi (`FIRMA`) va «Yuk xati № 515 · 15.09.26»
    chapda    YETKAZIB BERUVCHI: korxona, menejer va uning telefoni
    o'ngda    MIJOZ: nomi, regioni, qayerga, kutib oluvchi raqami
    qatorlar  mahsulot · rangi · matosi · soni · narxi · summasi, «Jami»
    pastda    imzo joylari — chapda **chiqarib yuboruvchi: ombor mudiri**
              (mahsulotni zavoddan u chiqarib beradi), o'ngda qabul qilib
              oluvchi

Chiqarib yuboruvchining ismi va telefoni chiziq ustida turadi: tasdiqlagan
bo'lsa AYNAN o'sha odam (`shipped_by_name`), hali tasdiqlamagan bo'lsa
**ombor mudiri** — hujjat mahsulot berilayotganda chop etiladi, tasdiq
esa keyin bosiladi. Mudir `omborchi` rolidagi yagona faol xodimdan
olinadi (`keeper`, `GET /orders/:id`); bir nechta bo'lsa bo'sh qoladi va
qog'ozda qo'lda yoziladi. Administrator hisobga olinmaydi: unda hamma
huquq bor, lekin mahsulotni u chiqarmaydi. **Telefon xodim
kartochkasidan keladi** — Xodimlar sahifasida yozilmagan bo'lsa
hujjatda ham chiqmaydi.

Ikki tomon bir xil kenglikda — yuk xati shunday o'qiladi. Bo'sh maydon
umuman yozilmaydi. **Mijoz balansi ekranda turadi, qog'ozga chiqmaydi**
(`.no-print`): yuk xati mijozning qo'liga beriladi va u yerda korxonaning
ichki hisobi yozilib turishi shart emas. Pul kirim sanasi, «Omborga
yuborildi» qatori va «Qaytarib olish» tugmasi ham shunday — ular ish
qurollari, hujjatning o'zi emas. Ism ham, telefon ham BAZADAN keladi
(`shipped_by_name`, `shipped_by_phone`) — kodga yozilmaydi (4-qoida). **«Chop etish»** tugmasi bor: qog'ozga faqat hujjat
tushadi (ro'yxat ham, tugmalar ham chiqmaydi). Korxona nomi kodda bitta
qator (`FIRMA`) — u mijoz ma'lumoti emas, zavodning o'z nomi.

**★ CHIQQAN KUN — FAKT, raqamning CHAP tarafida** (zavod qarori,
2026-09). Ro'yxatda ikkita sana bor edi va ikkalasi ham VA'DA:
«Yozilgan» buyurtma qachon olingani, «Muddat» esa mijozga aytilgan
kun. Mahsulot HAQIQATDA qachon chiqqani (`orders.shipped_on`) faqat
buyurtmani ochib ko'rilardi — «Chiqib ketdi» tabi esa aynan shu savol
bilan ochiladi.

Eng chapda turadi, chunki o'sha tab KUNLAR bo'yicha o'qiladi: qog'oz
daftardagidek, avval sana, keyin nima chiqqani.

**Ustun FAQAT o'sha tabda chiziladi** (zavod qarori, 2026-09):
boshlanmagan, ishlab chiqarilmoqda va tayyor buyurtmada bu sana YO'Q
va bo'lishi ham mumkin emas — mahsulot hali zavodda. Hamma tabda
tursa uchtasida butunlay bo'sh bo'lib qolardi va «nega
to'ldirilmagan» degan savol berardi: bo'sh katak bu yerda javob emas,
savol.

Sarlavha ham, katak ham, bo'sh ro'yxatning `colspan` i ham BITTA
shartdan chiqadi (`chiqqan = status === 'shipped'`): ikki joyda
yozilsa biri ko'rinib, ikkinchisi yo'qolib ustunlar siljib ketardi.

Ko'rinishi yonidagi ikki sana bilan BIR XIL: bitta qatorda uchta sana
turadi va biri boshqacha yozilsa u xato bo'lib o'qilardi.

Server tomonida hech narsa qo'shilmadi — `shipped_on` allaqachon
`v_sales_orders` da va `/orders` uni `o.*` bilan beradi.

Ro'yxatda ham tugmasi boshqa: tahrirlanadiganda ✎, yopilganda 👁 —
qatorning o'zi ham bosiladi.

**Yuk xatini OMBOR MUDIRI chop etadi.** Zavodda tartib shunday:
mudir hujjatni chiqaradi → haydovchining qo'liga beradi → mashina
ortiladi → va SHUNDAN KEYIN «Chiqarib yubordim» ni bosadi. Tasdiqdan
keyin chop etish kech bo'lardi — qog'oz allaqachon yo'lda.

Uning savdo huquqi yo'q (`omborchi` — faqat `warehouse.*`), ya'ni
buyurtma oynasi unga ochilmaydi. Shuning uchun hujjatga alohida yo'l bor:
`GET /api/sales/waybill/:id` (savdo ham, ombor ham o'qiydi) va
`public/yukxati.html` — tugmasi ombor «Jo'natish» tabidagi har
kartochkada. Sahifa faqat O'QIYDI: buyurtma ham, bron ham u yerdan
o'zgarmaydi; balans ham berilmaydi — mijozning qarzi ombor mudirining
ishi emas.

**Hujjatning o'zi bitta faylda** — `public/yukxati.js`
(`Waybill.html(...)`), uslubi `public/yukxati.css` da. Uni ikki sahifa
chizadi (savdo buyurtmani ochganda va mudir chop etganda) va qog'ozda
ikkalasi bir xil chiqishi kerak: matn ikki nusxada bo'lsa biri ertaga
ikkinchisidan orqada qolardi.

**«Qayerda» ustuni** (tahrir ko'rinishida, qator oxirida) — biriktirilgan
konver hozir qayerda: «T/M ombor» yoki «Arra · Korpus tsexi», yonida
nechtaligi. Buyurtma chiqarishga berilgach ustunlar hujjatga aylanadi,
shuning uchun o'sha ma'lumot **«Konverlar qayerda»** kartochkasiga
ko'chadi (`trackCard`): har konver, turgan bo'limi va tsexi, soni va
omborga tushish sanasi. Omborga tushgach bo'lim yozilmaydi — «T/M
ombor · turibdi» bo'lib qoladi: konver endi tsexda emas, javonda.
Kartochka `.no-print` — yuk xatiga chiqmaydi, u ish quroli. Bekor
qilingan buyurtmada ko'rsatilmaydi: mahsulot zavodda yo'q. Shusiz
savdo «mahsulotim qayerda» degan savolga javob topolmasdi: ombor
sahifasida faqat omborga TUSHGANI ko'rinadi, tsexda yurgani qoldiqda
yo'q.

**★ CHIQIB KETGANDA HAM CHIZILADI, LEKIN SAVOL BOSHQA** (zavod qarori,
2026-09): «qayerda» emas, **«QAYSI konver chiqdi»**. Mahsulot zavodda
yo'q, ya'ni joyini ko'rsatish ma'nosiz — lekin RAQAM kerak bo'lib
qolaveradi: mijoz shikoyat qilsa, brak chiqsa yoki «qaysi partiyadan
edi» deb so'ralsa javob o'sha raqamda. Ilgari kartochka umuman
chizilmasdi va raqamni bilish uchun OMBOR TARIXINI ochib, mijoz yoki
zakaz raqami bo'yicha qidirish kerak edi — savdo xodimida esa u
sahifa yo'q.

Ikki ustun almashadi: «Qayerda» → **kim chiqargan**, «Omborga» →
**chiqqan kun**. Raqam bosilsa **konver pasporti** ochiladi
(`/konver.html?no=`) — «qaysi partiyadan edi» degan savolning
davomi o'sha yerda.

**Bog'lanish `production_units.order_no` MATNIDAN o'qiladi**, brondan
emas: chiqarishda bron o'chiriladi (mahsulot ketdi, kutadigan narsa
qolmadi) va eski so'rov yopilgan buyurtmada BO'SH qaytarardi. Matn
buyurtma raqami o'zgarganda ham ko'chadi (izoh: `PATCH /orders/:id`),
ya'ni ikkalasi hech qachon ajralmaydi; `order_no` UNIQUE, shuning
uchun raqam bitta buyurtmani anglatadi.

Mahsulot nomi ham KONVERDAN keladi: qator bog'lanishi yo'q va ekran
nomni baribir yozishi kerak. Shakl ikkala holatda ham BIR XIL, ya'ni
kartochka bitta (`trackCard`) — ikki nusxa yozilsa biri ertaga
ikkinchisidan orqada qolardi.

**Ro'yxatda ham shu ustun bor** (`joylar`, `/api/sales/orders` dagi
`places`): har buyurtmaning konverlari joyi bo'yicha guruhlangan holda
keladi, omborda turgani birinchi. Ilgari ro'yxatda faqat holat turardi
(«Kutmoqda») va joyini bilish uchun buyurtmalarni birma-bir ochish kerak
edi. Ikkitadan ko'p joy bo'lsa qolgani «+N» — hammasi buyurtma ichida.

**★ «BOSHLANMAGAN» JOYI HAR DOIM KO'RINADI.** Ustunga ikkita joy
sig'adi va aynan boshlanmagan qator «+N» ichida qolib ketardi:
buyurtma «Boshlanmagan» tabida turar, ustunda esa T/M ombor va
tsexdagi bo'lim ko'rinib, SABABI ko'rinmasdi — «hammasi boshlangan-ku,
nega bu yerda?». Server uni omborning ORQASIDAN saralaydi
(`boshlanmagan` ustuni), sahifa esa kafolatlaydi: omborlar ko'p bo'lsa
ham u ikkinchi o'ringa ko'chiriladi. Rangi ham boshqa — u javob, oddiy
joy emas. Ikkalasi bir manbadan: `u.status = 'production' AND
u.current_section_id IS NULL` — tab ham, chip ham shundan.
Konver biriktirilmagan bo'lsa katak BO'SH: «Yangi» holati buni
allaqachon aytadi. Chiqib ketgan va bekor qilingan buyurtma so'ralmaydi
ham — mahsulot zavodda yo'q. Savdo xodimi mijozga «qayerda ekan» degan savolga shu
ustundan javob beradi. Konver keyingi bo'limga o'tsa **o'zi
yangilanadi**: ochiq buyurtma har daqiqada qayta o'qiladi — faqat
kutilayotgani (ishlab chiqarishda koneri bori), faqat oyna ochiq
turganda va BITTA zanjir bilan (izoh: `planTick`).

Server xabarlarida ham «bron» so'zi yo'q: «N tasi buyurtmada — avval
konverni qaytaring».

Bitta bron bo'lsa konverga mijoz va zakaz raqami yoziladi — jurnalda
tsex boshlig'i «bu Alisherniki» deb ko'radi. Bir nechta bo'lsa bo'sh
qoladi: **jurnalda qator bosilganda** ostida bronlar ro'yxati chiqadi
(`GET /api/units/:id/bron`) — kim, nechta, qaysi zakaz.

**Jurnalda uch ustun: «Soni · Bronda · Bo'sh»** — ombor qoldig'idagi
bilan bir xil: soni JISMONAN nechta, bronda mijozga va'da qilingani,
bo'sh esa qolgani. Tsex boshlig'i 10 talik konverni ko'rib «hammasi
bo'sh» deb o'ylardi, holbuki 6 tasi allaqachon mijozniki. **Narx va
summa ustunlari yo'q** (ekranda ham, Excelda ham): ishlab chiqarish
jurnali nechta mahsulot yasalayotganini sanaydi, pulini emas — u savdo
va kassaniki. Narx maydonining O'ZI kartochkada qoladi: mijoz balansi
o'shandan hisoblanadi.

Bronda turgan dona `unit_reservations` dan hisoblanadi va
`registerQuery` da, view da EMAS: `unit_reservations` savdo jadvali va
migratsiyada `register.sql` dan keyin yaratiladi — toza bazada
`v_unit_register` uni topa olmasdi.

«Bajarilgan» degan belgi saqlanmaydi, har safar bronlardan hisoblanadi
(`v_sales_orders`): saqlangan belgi bir kun haqiqatdan ajralib qolardi.

**★ CHIQARISHNI OMBOR MUDIRI NAZORAT QILADI.** Savdo buyurtmani yozadi
va bron qo'yadi, lekin mahsulotni zavoddan CHIQARIB YUBORMAYDI:

    yangi → tayyor/kutmoqda → **omborda** → chiqib ketdi
            (savdo biriktirdi)  (savdo yubordi) (mudir tasdiqladi)

«Mijozga chiqarish» dan keyin buyurtma savdo uchun YOPILADI — mudir
ko'rib turgan ro'yxat ostidan o'zgarib ketmasin. Kerak bo'lsa savdo
qaytarib oladi (`/unsend`), mudir hali chiqarmagan bo'lsa.

Mudirning «Jo'natish» tabida: nima, qancha, qayerga, kim kutib oladi va
har konver qayerda turgani. Tepasida **filtr**: chiqib ketish sanasi
(dan–gacha), mijoz va zakaz raqami (`shipF`, `shipRows`). Sana —
CHIQIB KETISH sanasi bo'yicha, savdo qachon yuborganiga qarab emas:
mudir kunini «bugun nima ketadi» deb tuzadi. Mijozlar ro'yxati SHU
ro'yxatdan yig'iladi — unga zavodning barcha mijozi emas, hozir
chiqishni kutayotganlari kerak. Filtr KLIENTDA: ro'yxat kichik (faqat
chiqarilishi kerak bo'lganlar) va yozgan zahoti javob beradi.

**★ SANASI O'TIB KETGANI QIZIL BO'LIB TURADI** (zavod qarori,
2026-09). Chiqarish KUNINI mudir o'zi hal qiladi — `/ship` `due_on` ni
tekshirmaydi va erta ham, kech ham chiqarish mumkin: mashina, haydovchi
va yo'l uning ishi va tizim uning o'rniga qaror qilmaydi. Lekin sana
SAVDONIKI: mijozga aytilgan kun, bron ham shundan tekshiriladi
(`assertMuddat`). O'tib ketgani ko'rinmasa mudir uni oddiy qator deb
o'qirdi — ro'yxat allaqachon shu sana bo'yicha saralanadi
(`ORDER BY o.due_on NULLS LAST`), ya'ni kechikkani tepada turadi, lekin
NEGA tepada turgani yozilmasdi. Endi sana qizil (`.late`) va yonida
necha kun kechikkani turadi; bugun ketadigani «bugun» deb belgilanadi.

Bu OGOHLANTIRISH, to'siq emas: tugma ishlayveradi. Bloklash yo'l emas
edi — mijoz erta kelib qolsa yoki mashina bir kun kechiksa mudirning
ishi butunlay to'xtardi.

**★ KUNLIK JO'NATMA REJASI — MUDIR O'ZI OLADI** (`orders.plan_on`,
`POST /api/sales/orders/:id/plan-day`, zavod qarori 2026-09).

Mudirning ro'yxatida o'ttizta buyurtma turadi, mashinaga esa oltitasi
sig'adi — ya'ni ro'yxat KUN emas. «Bugun nechtasi chiqdi, nechtasi
chiqmadi» degan savolga javob beradigan joy yo'q edi: direktor uni
mudirga telefon qilib so'rardi.

Endi mudir ertalab ro'yxatdan bugun ketadiganini O'ZI oladi
(«Bugunga olish»), yuk xatlarini chiqaradi — va kun shundan quriladi.
**Sana bilan avtomat qilinmadi**: `due_on` mijozga aytilgan VA'DA,
mashinaga nima sig'ishini va haydovchi qayerga borishini esa faqat
mudir biladi. Ikkinchi bosish rejadan chiqaradi; kim olgani ham
yoziladi (`plan_by`) — ikki mudir bo'lsa «buni kim qo'ydi» degan savol
paydo bo'ladi.

**Chiqmay qolgani ro'yxatdan TUSHMAYDI**: ertangi kunda ham turadi va
yonida qaysi kundan qolgani yoziladi. Tushib qolsa u unutilardi —
mahsulot baribir ketishi kerak.

**Savdo qaytarib olsa (`/unsend`) rejadan ham chiqadi**: buyurtma endi
chiqarilmaydi, ya'ni mudirning bugungi hisobida turishi yolg'on
bo'lardi. Rejaga faqat `to_ship` buyurtma olinadi — chiqib ketganini
«bugun ketadi» deb belgilash kunning hisobini buzardi.

**★ KUNNING HISOBI BITTA JOYDA** (`GET /api/sales/day`): **olindi ·
chiqdi · qoldi**. Uni ombor sahifasi ham, BOSH SAHIFA ham shundan
oladi — direktor, savdo va mudir bir xil raqamni ko'radi. Shart ikki
joyda yozilsa bir kun bir-biridan ajralib ketardi (menyudagi navbat
belgisi bilan bir xil qoida), shuning uchun test raqamni RO'YXATNING
uzunligi bilan solishtiradi.

Kunga tushadigani: o'sha kunga YOKI UNDAN OLDINGA olingan va hali
chiqmagani, ustiga o'sha kuni chiqib ketgani. Shu sababdan
`olindi = chiqdi + qoldi` har doim to'g'ri qoladi, kechikkani esa
yo'qolib ketmaydi. Kechikkanini SQL sanaydi, sahifa emas: sanani matn
qilib kesish soat mintaqasi bilan bir kun surilib ketardi.

Huquqi: olish — `SHIP` (ombor mudiri), hisobni ko'rish — savdo va
ombor huquqlari (`KUN`), ya'ni direktorga ham ochiq (`%.view`).

**★ MIJOZGA CHIQARISH — FAQAT T/M OMBORDA TO'LIQ TURGANDA** (zavod
qarori, 2026-11; `tmTayyor`, `modules/sales.js`). Pastdagi «chegara
chiqarishda» qoidasi BEKOR: mudirning ro'yxati hali tsexda yurgan
buyurtmalar bilan to'lardi. Endi `sendOne` ham `/ship` bilan AYNAN
bir xil ikki shartni qo'yadi (bitta funksiya): biriktirilgan har
konver T/M omborda va mijoz so'ragan har donaga konver biriktirilgan.
Ekranda tugma faqat «Tayyor» holatda, qolganida sababi yoziladi.
Quyidagi matn tarix uchun.

**CHEGARA CHIQARISHDA, YUBORISHDA EMAS (eski qoida).** To'liq bo'lmagan buyurtma
ham omborga YUBORILADI va bu ataylab: savdo mudirga OLDINDAN aytadi —
«bu ketadi, qolganini kutyapmiz» — mudir esa kunini shunga qarab
tuzadi va konverlar qayerda turganini o'z ekranida ko'rib boradi.
Mahsulot baribir chiqmaydi: `/ship` **IKKI** shartni qo'yadi va
ikkalasi ham boshqa savolga javob beradi.

**1. Biriktirilgani omborga keldimi** — bronning hammasi javonga
kelmaguncha chiqarmaydi va qaysi konver yetishmayotganini nomi bilan
yozadi: yarmi tsexda turganda «jo'natildi» deb yozib qo'yish mijoz
qarzini ham noto'g'ri oshirardi.

**2. ★ MIJOZ SO'RAGAN DONAGA KONVER BIRIKTIRILGANMI** (zavod qarori,
2026-09). Birinchi shart buni TUTMASDI: qatorga konver umuman
biriktirilmagan bo'lsa u savolga tushmasdi ham. Buyurtma 15 ta bo'lib,
13 tasiga konver biriktirilgan holda chiqib ketaverardi — va natijasi
qog'oz bilan haqiqatni ajratardi: yuk xatining qatorlari BUYURTMADAN
olinadi (15 ta), zavoddan esa 13 ta chiqardi va mijozning qarziga ham
13 tasi yozilardi. Mijoz imzolagan hujjat balansdan farq qilardi va
xato mashina ochilganda bilinardi, ya'ni tuzatishga kech edi.

Yetishmayotgani MAHSULOT NOMI bilan yoziladi: buyurtmada bir nechta
qator bo'ladi va «to'liq emas» degan xabar qaysi biri ekanini
aytmasdi. Tuzatish yo'li ham xabarda — savdo «Qaytarib olish» bilan
orqaga oladi, konver biriktiradi va qaytadan yuboradi (yuborilgan
buyurtma tahrirlanmaydi).

Tasdiqlashda mudir **chiqib ketgan sanani** qo'yadi.

**Pul kirim sanasi** (`orders.payment_on`) — SAVDONIKI, ombor mudiriniki
emas: pul masalasini mijoz bilan menejer kelishadi. Buyurtma
OLINAYOTGANDA so'ralmaydi — o'shanda hali gap bo'lmaydi; saqlangan
buyurtma kartochkasida istalgan payt yoziladi va tuzatiladi,
jo'natilgandan keyin ham (`PATCH /orders/:id/payment`). Bu SANA, summa
emas: mijoz balansiga tegmaydi, to'lovning o'zini kassa moduli yozadi.

**★ SOTILGAN NARX CHIQARISHDA KONVERGA KO'CHADI.** Mijoz YUK XATIDAGI
summani to'laydi, konver kartochkasidagini emas: kartochkadagi narx
ishlab chiqarish uchun qo'yilgan, buyurtma qatoridagi esa menejer mijoz
bilan kelishgani. Ikkalasi har xil bo'lsa balans hujjatdan farq qilib
qolardi — mijoz 2 100 imzolab, qarzdorlikda 2 160 turardi. Tsexdan
kelgan konverda narx umuman bo'lmasligi ham mumkin va o'shanda chiqib
ketgan mahsulot qarzga UMUMAN tushmasdi.

Qatorda narx yozilmagan bo'lsa kartochkadagisi qoladi — yolg'on nol
yozilmaydi. Allaqachon chiqib ketganlar bir martalik ko'chirish bilan
to'g'rilandi (`migration_flags`: `sotilgan-narx`), faqat ANIQ holatda:
buyurtmada shu mahsulotdan bitta qator bo'lsa. Ikkita bo'lsa (bir xil
mahsulot ikki rangda, ikki narxda) qaysi biri ekanini bilib bo'lmaydi
va taxmin qilingan narx yolg'on qarz yozardi.

Tasdiqlangach konverlar `shipped` bo'ladi, `ship_on` yoziladi, ombor
qoldig'idan chiqadi va mijoz balansiga qo'shiladi. Konverning faqat
BRON QILINGAN qismi chiqadi: qolgani boshqa mijozniki bo'lishi mumkin,
shuning uchun kerak bo'lsa shu yerda bo'linadi.

**★ CHIQIB KETGANNI FAQAT ADMINISTRATOR TUZATADI** (`sales.fix`, zavod
qarori 2026-09; `fixShipped`, `modules/sales.js`). Jo'natilgan
buyurtma savdo uchun yopiq va shunday qolishi kerak: uning qatorlari
mijoz IMZOLAGAN yuk xati, summasi esa uning qarzi. Lekin xato bo'ladi
— mijoz adashib tanlanadi, narx boshqa yoziladi — va tuzatadigan yo'l
UMUMAN yo'q edi: konver jurnaldan ham chiqib ketgan, ya'ni na
buyurtmadan, na jurnaldan tegib bo'lmasdi. Yagona chora bazaga qo'lda
kirish bo'lardi.

Huquq **ALOHIDA va faqat administratorda**: `sales.manage` bor har
menejer yopilgan hujjatni qayta yoza olsa, mijozning qarzi jimgina
o'zgarib turardi. Ro'yxatda hech kimga berilmaydi — administrator uni
«hamma huquq» qatori bilan oladi (`sql/core-seed.sql`).

**Chegara MAHSULOTNING qayerdaligidan chiqadi, qulaylikdan emas:**

    o'zgaradi     mijoz · menejer · sanalar · qayerga · manzil ·
                  kutib oluvchi · izoh · zakaz raqami · qator NARXI
    o'zgarmaydi   qator soni, mahsuloti, rangi, matosi va qatorlar
                  ro'yxati — mahsulot zavoddan chiqib bo'lgan va
                  qog'ozdagi dona haqiqatda ketgani
    umuman yo'q   holatni qaytarish: chiqib ketganni «tayyor» ga
                  surish mahsulotni omborga qaytarmaydi — u mijozda —
                  faqat qoldiqni yolg'on qilardi

**★ NARX KONVERGA HAM KO'CHADI**, aks holda tuzatishning MA'NOSI
yo'qolardi: mijozning qarzi konverdan hisoblanadi
(`v_customer_sales`), yuk xati esa buyurtma qatoridan — bittasi
o'zgarib, ikkinchisi qolsa hujjat balansdan YANA farq qilardi.

Konver qaysi qatorniki ekani SAQLANMAGAN: bron chiqarishda o'chiriladi
va bog'lanish faqat `production_units.order_no` matni bo'lib qoladi.
Shuning uchun `sotilgan-narx` bir martalik ko'chirishi bilan AYNAN bir
xil qoida: narx faqat ANIQ holatda ko'chadi — buyurtmada shu
mahsulotdan BITTA qator bo'lsa. Ikkita bo'lsa qaysi biri ekanini bilib
bo'lmaydi va taxmin qilingan narx yolg'on qarz yozardi, shuning uchun
tizim taxmin qilmaydi — RAD ETADI va sababini yozadi.

**★ CHIQMAGAN QATOR HUJJATDAN OLIB TASHLANADI** (zavod qarori,
2026-10; `POST /orders/:id/items/:itemId/remove`, qatordagi **✕**).
Qatorlar ro'yxati qotib turishining sababi bitta: qog'ozdagi dona
HAQIQATDA ketgan. Bitta hol bu asosni buzadi — qatordan **hech
narsa chiqmagan**: konver tsexda qolib ketgan, yuk xatida esa
turibdi. O'shanda qoida hech narsani himoya qilmaydi: hujjat
yolg'on bo'lib qolaveradi, mijozning qarzi esa (u KONVERDAN
hisoblanadi) o'sha qatorni baribir bilmaydi — ya'ni qog'oz bilan
balans AJRALIB turadi.

**★ OLIB TASHLASH — UMUMIY QOIDANING CHEGARA HOLATI.** Savol
aslida kengroq: hujjat haqiqatni aytsin. Yuk xatida 40 dona turib,
zavoddan 29 tasi chiqqan bo'lsa qog'oz bilan balans AJRALIB
turaveradi — qarz KONVERDAN hisoblanadi va u 29 tani biladi.
Shuning uchun qator **CHIQQAN DONAGA TENGLASHTIRILADI**, hech
narsa chiqmagan bo'lsa esa butunlay olib tashlanadi: bitta yo'l,
ikkita natija.

**Soni IXTIYORIY raqamga o'zgartirilmaydi**: yagona to'g'ri javob
CHIQQAN dona va uni server o'zi biladi. Qo'lda raqam so'ralsa
yopilgan hujjat oddiy tahrirga aylanardi.

    tenglashadi  chiqqani qatordagidan KAM bo'lsa (40 → 29)
    o'chadi      shu mahsulotdan bitta ham konver chiqmagan bo'lsa
    bo'lmaydi    tuzatadigan farq yo'q (chiqqani qatordagicha)
    bo'lmaydi    qatorda tirik bron bor — avval konver qaytariladi
    bo'lmaydi    oxirgi qatorni O'CHIRISH — qatorsiz yuk xati hujjat
                 emas; sonini tuzatish esa o'shanda ham ochiq

Shart MAHSULOT bo'yicha (`order_no` matni + `product_id`): konver
qaysi QATORNIKI ekani saqlanmagan — `sotilgan-narx` va «kam
chiqqan» bilan AYNAN bir xil qoida va bir xil sabab. **Sabab
MAJBURIY** (qulfni ochish bilan bir xil idiom), audit jurnalida
yozuv `fix` deb turadi. Huquqi `sales.fix` — faqat administrator.

**★ EGASIZ CHIQIB KETGAN KONVER HUJJATGA QAYTARILADI** (zavod
qarori, 2026-10; `POST /api/sales/units/:id/attach`, konver
pasportidagi **«+ hujjat»**). Pasportda «Mijozda — nomsiz» degan
qator turardi: mahsulot zavoddan CHIQIB KETGAN
(`status = 'shipped'`), lekin mijozi ham, zakaz raqami ham
yozilmagan. Ya'ni u hech kimning hujjatida va hech kimning qarzida
yo'q — foyda-zararda esa BOR (`v_pl_month` har chiqqan konverni
o'qiydi): tushum turadi, qarz esa yo'q.

**Tuzatadigan joy UMUMAN yo'q edi.** Konver `shipped`, ya'ni
jurnaldan chiqib ketgan va bron nomzodlariga ham tushmaydi
(`CANDIDATE_WHERE`: faqat `fg` va `production`). Yangi konver yasash
yo'l emas: o'shanda foyda-zarar bitta mahsulotni IKKI marta sanardi.
Yagona chora bazaga qo'lda kirish bo'lib qolardi.

Shuning uchun biriktirish — bron EMAS, hujjatning o'zini
to'g'rilash: `customer_id`, `order_no` va narx konverga yoziladi,
ya'ni `/ship` qiladigan ishning aynan o'zi.

    bo'ladi     `shipped`, mijozi ham, zakaz raqami ham BO'SH konver
    bo'lmaydi   egasi bor konver — u kimningdir balansida va
                mijozni almashtirish `fixShipped` ning ishi
    bo'lmaydi   buyurtma hali chiqib ketmagan — zavodda turgan
                konverga oddiy bron qo'yiladi
    bo'lmaydi   buyurtmada shu mahsulotning qatori yo'q — chiqib
                ketgan hujjatga qator qo'shilmaydi

**Narx BUYURTMA QATORIDAN ko'chadi** (mijoz imzolagan summa ustun),
lekin faqat ANIQ holatda: shu mahsulotdan BITTA qator bo'lsa —
`sotilgan-narx` bir martalik ko'chirishi va `fixShipped` bilan aynan
bir xil qoida. Narx hech qaysi tomonda bo'lmasa RAD etiladi: qarz nol
bo'lib yozilardi.

**Qator O'ZI tenglashmaydi.** Biriktirilgandan keyin yuk xatining
qatori chiqqan donadan kam bo'lib qolishi mumkin (6 turgan joyda 29
chiqdi) — uni qatordagi ✕ tenglashtiradi. Ikki savol, ikki bosish:
bu konver kimniki, va hujjatda nechta yozilgan.

Huquqi **`sales.fix`** — faqat administrator; **sabab MAJBURIY** va
audit jurnalida yozuv `fix` deb turadi. Pasportdagi bo'sh katak
o'rnida endi tugma yoki «hujjat yo'q» yozuvi turadi: bo'sh katak bu
yerda javob emas, savol.

**★ OMBORDA QOLIB KETGAN KONVER HAM CHIQARILADI** (zavod qarori,
2026-10; `POST /api/sales/orders/:id/ship-late`, konver oynasidagi
**«Chiqarish»**). Teskari hol: buyurtma «Chiqib ketdi», mahsulot
mijozda, konver esa tizimda hali T/M omborda — mudir uni bronsiz
chiqarib yuborgan. Qarz va dalolatnoma konverdan hisoblanadi, ya'ni
summa hech qayerga tushmasdi («Kam chiqqan» ro'yxati buni ko'rsatadi).

Yozuv `/ship` niki bilan AYNAN bir xil, faqat bitta konverga:
holat, **buyurtmaning chiqqan kuni**, kim chiqargani, qatorning
narxi, mijoz, zakaz. Bir qismi olinsa konver bo'linadi. **Soni
yuk xatidagidan oshmaydi** (qator − allaqachon chiqqani, mahsulot
bo'yicha), bronda turgan dona olinmaydi, vitrina olinmaydi. Huquqi
`sales.fix`, **sabab MAJBURIY**, audit `fix`.

**★ BUYURTMASI CHIQMAGAN CHIQIM HAM OMBORGA** (zavod qarori,
2026-10; Z-544). Konver «chiqib ketgan» va zakaz raqami bor, lekin
o'sha buyurtma O'ZI chiqmagan — ya'ni yuk xati yo'q, imzo yo'q, qarz
esa (u konverdan) mijozga yozilib turibdi. «Mijozdan qaytarish» bu
yerda yo'l emas: lentaga bo'lmagan savdo ham, bo'lmagan qaytish ham
qolardi. Shuning uchun `/unship` buni ham oladi: konver `fg` ga
qaytadi, mijoz va zakaz raqami tozalanadi (eski qiymati auditda).
Pasportda zakaz yonida **«buyurtma chiqmagan»** tegi va «↩ omborga»;
«Tizim tekshiruvi» da `chiqqan_buyurtma_ochiq`.

**Jurnaldan holat FAQAT «bekor qilingan» ga o'zgaradi**
(`PATCH /api/units/:id`): `shipped`, `fg` va boshqasi o'z yo'lidan
(/ship, qabul, o'tkazish) — ular hujjat, bron va qarzni birga yozadi.
Ilgari API har qanday holatni qabul qilardi.

**Chiqib ketgan buyurtma QULFSIZ HAM YOPIQ**: administrator tuzatib
«Saqlash» ni bossa `/lock` so'ralmaydi va server ham `ok` qaytaradi —
bron chiqarishda o'chiriladi, ya'ni qulf sharti u yerda har doim
«yopilmadi» deb rad etardi, tuzatish esa allaqachon saqlangan edi.

«Kam chiqqan» ro'yxatida mahsulot TURI bilan yoziladi
(`Orex · Penal`): bitta nom ikki guruhda uchraydi.

**Nomzodlar oynaning O'ZIDA** (`GET /api/sales/units/:id/attach-candidates`):
«+ hujjat» bosilsa shu mahsulotdan yuk xatidagidan KAM chiqqan,
chiqib ketgan buyurtmalar chiqadi («kam chiqqan» bilan bir xil shart),
chiqqan kuni konvernikiga yaqini tepada. Bu TAKLIF — tanlash va sabab
odamniki, tekshiruv `/attach` da; qo'lda raqam yozish ham qoladi.

**★ «BUYURTMA CHIQMAGAN» EGASI HAM ALMASHTIRILADI** (zavod qarori,
2026-10; K26-107). Konver chiqib ketgan, zakaz raqami esa hali
chiqmagan buyurtmani ko'rsatadi — u hujjat emas, eskidan qolgan bron
izi. Mahsulot boshqa buyurtma bilan ketgan bo'lsa pasportdagi
**«+ hujjat»** uni o'sha yuk xatiga ko'chiradi (`/attach`); tirik
bron turgan bo'lsa avval o'sha qaytariladi. Eski egasi auditda (`edi`).

**★ CHIQIB KETGAN KONVERNING EGASINI BRON YOZMAYDI** (`stampUnit`,
`modules/units.js`). Unda mijoz va zakaz raqami HUJJAT (`/ship`
yozadi). Ilgari osilib qolgan bronni qaytarish egasini qayta yozardi:
bron qolmasa konver egasiz bo'lib yuk xatidan tushardi (C26-208),
boshqa bron qolsa o'sha buyurtmaniki bo'lib qolardi (K26-107).

**★ EGASIZ CHIQIM UMUMAN BO'LMAGAN BO'LSA — OMBORGA**
(`POST /api/sales/units/:id/unship`, pasportdagi **«↩ omborga»**).
Ikkinchi javob ham bor: yozuv xato, mahsulot javonda. Konver `fg`
ga qaytadi, `ship_on`/`ship_by` tozalanadi. Faqat EGASIZ va
qaytarishsiz konver: egasi bori kimningdir yuk xati va qarzi — uning
yo'li «Mijozdan qaytarish». `sales.fix`, sabab MAJBURIY, audit `fix`.

**Mijoz almashsa konver ham ko'chadi** (`production_units.customer_id`):
buyurtmada mijozni almashtirib, konverni eskisida qoldirish qarzni IKKI
odamda yolg'on qilardi — yangisida ko'rinmas, eskisida turib qolardi.

**`saveItems` bu yo'lda ishlatilmaydi**: u qatorni o'chiradi, qayta
yozadi va chegirma tasdig'ini qaytadan hisoblaydi — yopilgan hujjatda
uchalasi ham noto'g'ri bo'lardi. Audit jurnalida yozuv `fix` deb
turadi, `update` emas: «kim yopilgan hujjatga tegdi» degan savol
alohida javob talab qiladi.

Ekranda qator kataklari QOTIB turadi va faqat narx ochiq qoladi,
ro'yxatda esa tugma yana ✎ bo'ladi. Bu KO'RINISH — tekshiruv
**serverda**: qatorni qo'lda yuborsa ham qabul qilinmaydi.

**Zahira** (`is_stock`) — buyurtmasiz, oldindan ishlangan mahsulot. U
`sections.is_hold` belgili bo'limda buyurtma kutadi (korpus → Rang sepish,
stul → Lak karkas). Zahiraga muddat bashorat qilinmaydi.

---

## Buyurtma yopiladi — qulf

**★ «SAQLASH» — BUYURTMANI YOPADIGAN BOSISH** (zavod qarori, 2026-10;
`orders.locked_at`, `locked_by`, `POST /api/sales/orders/:id/lock`).
Menejer qatorlarni to'ldiradi, har biriga konver biriktiradi va
shundan keyin BITTA marta saqlaydi — o'sha bosish hujjatni yopadi.

Sabab: bron konverni mahsulotga emas, buyurtmaning aniq QATORIGA
biriktiriladi (`unit_reservations.order_item_id`). Qator keyin
o'zgartirilsa — mahsuloti, rangi yoki soni — bron o'z joyida qolardi
va buyurtma ichida ikki haqiqat paydo bo'lardi: qatorda bir mahsulot,
unga biriktirilgan konverda boshqasi. Yuk xati qatorlardan, mijozning
qarzi esa konverdan hisoblanadi, ya'ni ikkalasi ajralib ketardi va
xato faqat mashina ortilganda bilinardi.

**★ QULF BIRIKTIRISHDA EMAS, SAQLASHDA TUSHADI.** Ilgari u konver
biriktirilgan zahoti tushardi va natijasi teskari bo'lib chiqdi:
menejer qatorni yozib, konverni biriktirar — va o'sha zahoti
buyurtmasi yopilib qolardi, ya'ni ikkinchi qatorni qo'sha olmasdi.
Yechim ham o'sha ekrandan chiqdi: «Konver» tugmasi avval buyurtmani
JIMGINA saqlaydi (qatorlar id siz bron qo'yilmaydi), lekin
QULFLAMAYDI — qulf faqat «Saqlash» bosilganda.

**★ KONVERSIZ YOPILMAYDI, va bu to'siq emas — MA'NO.** Qulfning
sababi «tsex mahsulotni rejaga oldi» degan fakt; konveri ham, so'rovi
ham yo'q buyurtmada zavod hali hech narsa qilmagan, ya'ni yopadigan
narsa ham yo'q — u menejerning qog'ozida turaveradi. Shu sababdan
«Saqlash» tugmasi konver biriktirilmaguncha UMUMAN chizilmaydi va
sababi ekranda yozilib turadi.

**So'rov ham SANALADI** (`unit_requests.order_item_id`, `pending`):
konver hali ochilmagan bo'lsa ham rahbariyat tasdiqlagach u o'sha
qatorga O'ZI biriktiriladi, ya'ni zavod allaqachon ishga kirishgan.
Faqat bronni sanasak stol va stul buyurtmalari — savdo so'rov
yozadigan yagona ikkitasi — hech qachon yopilmasdi.

**★ QULFNI ADMINISTRATOR OCHADI** (`POST /orders/:id/unlock`,
`sales.fix`), va ATAYLAB ikki bosqich: administrator ochadi, menejer
tuzatadi. Yo'l berkitilmaydi — xato bo'lganda yagona chora bazaga
qo'lda kirish bo'lib qolardi — lekin o'zgarish zavodga tegadi va uni
bitta odam bilib turishi kerak. **Sabab MAJBURIY** (konver so'rovi
bilan bir xil idiom): «nega ochildi» degan savol oy oxirida beriladi.
Qayta biriktirilsa qulf O'ZI qaytadan tushadi — ochiq qolgan buyurtma
unutilardi.

**★ ESKI XATONI TIZIM O'ZI TOPADI** (`GET /api/sales/mismatch`,
`sales.fix`). Qulf bundan KEYINGISINI to'xtatadi, o'tmishda yozilgani
esa joyida qoladi va uni ekrandan topib bo'lmasdi — «Qayerda» ustuni
faqat JOYNI ko'rsatardi, zavodda esa yuzlab buyurtma bor. Ro'yxat uch
xil farqni topadi va har birini ALOHIDA aytadi: qatorda bir mahsulot,
konverda boshqasi; rangi yoki matosi boshqa; biriktirilgani
so'ralgandan KO'P (soni keyin kamaytirilgan).

Rang va mato faqat IKKALA tomoni ham to'ldirilgan bo'lsa
solishtiriladi: ishlab chiqarishdagi konver RANGSIZ tug'iladi va
bo'sh katakni farq deb o'qish butun ro'yxatni yolg'on
ogohlantirishga to'ldirardi. Holat `v_sales_orders` dan o'qiladi,
`orders` dan emas — ekrandagi tab bilan AYNAN bir xil nom chiqadi
(holat bitta joyda hisoblanadi degan qoida).

Chiqib ketganlar ham ro'yxatda: ular tuzatilmaydi (mahsulot
mijozda), lekin shikoyat kelganda «nega shunday bo'ldi» degan
savolning javobi o'sha yerda.

**★ «KAM CHIQQAN» — CHIQIB KETGANNING O'Z SAVOLI** (zavod qarori,
2026-10). Yuqoridagi ikkala so'rov ham BRONGA qaraydi, chiqarishda
esa bron o'chiriladi — ya'ni yopilgan buyurtmada ular hech narsa
ko'rmasdi. Savol esa aynan o'sha yerda beriladi: **yuk xatida 40
dona turibdi, konverlar bo'yicha esa 29 ta chiqqan**.

Hujjat QATORLARDAN bosiladi, mijozning qarzi esa KONVERDAN
hisoblanadi (`v_customer_sales`) — farq mijoz imzolagan qog'oz
bilan balansni ajratadi va u faqat shikoyat kelganda bilinardi.

Bog'lanish `production_units.order_no` MATNI va MAHSULOT bo'yicha:
qaysi konver qaysi QATORNIKI ekani saqlanmagan (bron chiqarishda
o'chiriladi), lekin «shu mahsulotdan nechta chiqdi» degan savolga
javob bor. Tuzatilmaydi — mahsulot mijozda.

**★ YOPILGAN BUYURTMAGA SO'ROV KONVERI BIRIKTIRILMAYDI** (zavod
qarori, 2026-10; `modules/units.js`). Savdo so'rov yozadi, tasdiq
esa ertaga keladi — oradagi kunda buyurtma chiqib ketgan yoki bekor
qilingan bo'lishi mumkin. Shart yo'q edi va natijasi ekranda
ko'rindi: buyurtma «Chiqib ketdi» bo'lib turar, ichida esa tsexda
yurgan konverning TIRIK broni bo'lardi.

Ikki zarari bor edi. Konver BAND bo'lib qolardi — allaqachon
berilgan buyurtmani kutib turar va boshqa mijozga taklif
qilinmasdi; ustiga **«Qaysi konver chiqdi» kartochkasi o'sha tirik
bronni ko'rsatib, HAQIQATDA chiqqan konverlarni yashirardi**
(`units.length ? units : shipped` — tirik bron ustun turardi).

So'rovning O'ZI tasdiqlanaveradi va konver ochiladi: tsex
mahsulotni allaqachon rejaga olgan va tasdiqni rad etish ishlab
chiqarishni to'xtatardi — konver zahira bo'lib qoladi, savdo kerak
bo'lsa qo'lda biriktiradi. Ekran ham FAKTNI aytadi: chiqib ketgan
buyurtmada kartochka CHIQQAN konverlarni ko'rsatadi
(`o.status === 'shipped' ? shipped : units`).

**Qatordagi «konver biriktirilmagan» yozuvi esa XATO EMAS**: bron
chiqarishda o'chiriladi va yopilgan buyurtmada u har doim shunday
turadi. Javob kartochkada.

**★ BIRIKTIRILGAN KONVER RO'YXATDA HAR DOIM TURADI**, mahsuloti
boshqa bo'lsa ham (`CANDIDATE_WHERE`, `modules/sales.js`). Nomzodlar
ro'yxati MAHSULOT bo'yicha qisqaradi — to'g'ri — lekin o'sha shart
allaqachon biriktirilgan konverga ham tegib ketardi: qatori keyin
boshqa mahsulotga o'zgartirilgan buyurtmada oyna «bo'sh konver yo'q»
deb turar, biriktirilganini esa KO'RSATMASDI. Ya'ni uni QAYTARIB
olishning yo'li qolmasdi va buyurtma boshi berk ko'chaga kirardi:
server «avval konverni qaytaring» deydi, ekranda esa qaytaradigan
qator yo'q.

Endi shart ikki shoxli: `mine.qty > 0` BO'LSA qator baribir turadi,
qolganiga mahsulot filtri qo'llanadi. Yonida qizil belgi — **«mahsulot
boshqa»** — va «Qaytarish» tugmasi: tizim o'zi hech narsani
tanlamaydi, lekin javob ekranda bo'ladi.

---

## Mijozdan qaytarish

**★ QAYTGAN MAHSULOT HUJJAT BILAN KIRADI** (zavod qarori, 2026-10;
`cust_returns`, `R26-0001`, `modules/returns.js`, `/qaytarish.html`).
Ikki odam, ikki bosqich — vitrinadan qaytarish bilan bir xil idiom:

    1. savdo menejeri   hujjatni yozadi: qaysi konverdan nechta, sabab   new
    2. ombor mudiri     mahsulotni ko'rib qabul qiladi                   accepted

**Qarz ham, ombor ham FAQAT qabulda o'zgaradi**: yo'ldagi mahsulot hali
mijozniki. Yozilgan, lekin qabul qilinmagan dona ikkinchi hujjatga
tushmaydi (`BOSH`). Sabab MAJBURIY. Rad etish va bekor qilish bitta
yo'ldan (`/reject`): `rejected` — mudirniki, `cancelled` — o'zinikidir.

**Qabulda har konver uchun QAYERGA ketishi tanlanadi**: T/M omborga
(butun — qayta sotiladi), tsexga tuzatishga (marshrutdagi bo'limga yoki
«boshlanmagan») yoki hisobdan chiqariladi. Konverning BIR QISMI qaytadi.

**★ CHIQIB KETGAN QATOR TARIXDA O'Z HOLICHA QOLADI.** Mijoz 10 ta
olgani — u imzolagan yuk xatidagi fakt; 2 tasi qaytgani — boshqa
kunning boshqa fakti. Shuning uchun chiqqan qatorga faqat
`returned_qty` qo'shiladi, qaytgan dona esa YANGI bo'lak bo'lib
tug'iladi (raqami o'sha). Qarz ham shunday: chiqim qatori qisqarmaydi,
lentaga QAYTARISH qatori (HAQDOR) o'z kuni bilan qo'shiladi —
dalolatnomada ikkala hujjat ham ko'rinadi.

**Summa — SOTILGAN narx** (`unit_price`, yuk xatidan), hujjat
yozilganda qotadi. U uch joyga tushadi: mijoz balansi
(`v_customer_sales.returned_amount`), qarzdorlik lentasi
(`v_customer_ledger`, `kind = 'return'`) va foyda-zarar (`v_pl_month` —
QAYTGAN oyning savdosidan ayiriladi, chiqqan oyniki o'zgarmaydi).
Konver pasporti (`/track`) chiqqan qatordan qaytganini ayirib sanaydi —
aks holda bitta dona ikki marta sanalardi.

**Hali ayirilmaydi**: savdo KPI fakti, kesim kartochkalari
(`v_channel_sales` …) va kunlik xulosa — ular yalpi chiqimni sanaydi.

Huquqi: yozish — `sales.manage` (savdo doirasi CHEGARA: `channelsOf`,
`ownOf`); qabul — `warehouse.move`/`manage`, `production.manage`.
Ombor mudiriga Telegram xabari (`cust_return`) va menyuda navbat
(`nav.js`, 6b).

**Menyuda SAVDO bo'limida** (zavod qarori, 2026-10): savdo huquqi bor
xodimda sahifa Ombor bo'limida takrorlanmaydi (`modYoq`,
`public/app.js`) va navbat belgisi ham Savdoga tushadi. Ombor
mudirida savdo yo'q — unga Ombor bo'limida qoladi, aks holda qabul
qiladigan joyi yo'qolardi.

---

## Kassa

**Ikkita pul joyi** (`cash_accounts`): **Asosiy kassa** (naqd) va **Bank
hisob raqami**. Ikkalasida ham so'm va dollar yuriydi. Ro'yxat bazada —
yangi hisob raqami ochilsa `sql/cash.sql` ga bitta qator, sahifaga
tegilmaydi (omborlar bilan bir xil).

**Har kassaning O'Z asosiy valyutasi** (`cash_accounts.main_ccy`):
asosiy kassada naqd DOLLAR yuradi, bank hisob raqamida esa oldi-berdi
SO'MDA bo'ladi. Hisob-kitob baribir dollarda, lekin ekrandagi KATTA
raqam o'sha joyda kunda ishlatiladigan pulda turadi — dollarga
aylantirilgan raqamni buxgalter bank ko'chirmasi bilan solishtira
olmasdi. Ostida ikkalasi ham yoziladi, ya'ni hech narsa yashirilmaydi.
Kassa ichida ham shu valyuta birinchi kartochka bo'lib turadi.
Belgi KASSADA, kodda emas.

**Hisob-kitob DOLLARDA.** So'mda kelgan pul o'sha operatsiyaning kursi
bilan dollarga aylanadi (`amount_usd`) va mijozning yoki ta'minotchining
qarzidan SHU dollar ayiriladi. Kurs operatsiya bilan birga qotib qoladi:
ertaga kurs o'zgarsa kechagi to'lov qayta hisoblanmaydi. **Kursni har
operatsiyada pulni kiritayotgan odam yozadi** (zavod qarori).

**★ HAR OPERATSIYA — QAYERDAN → QAYERGA.** Pul o'zidan-o'zi paydo
bo'lmaydi va yo'qolmaydi. Shuning uchun bitta jadval (`cash_ops`) va har
qatorda ikki tomon; tomon beshta turdan biri: `account` (kassa),
`worker` (xodimning qo'lidagi pul), `customer`, `supplier`,
`expense` (harajat). Zavoddagi hamma harakat shu ikkilik bilan yoziladi:

    menejer mijozdan pul oldi         mijoz    → menejer
    kassir menejerdan qabul qildi     menejer  → asosiy kassa
    xodim qo'liga pul berildi         kassa    → xodim
    ta'minotchiga to'lov              kassa    → ta'minotchi
    harajat                           kassa    → harajat moddasi
    kassalar aro / valyuta almashish  kassa    → kassa

Har operatsiya `v_cash_flow` da IKKI QATOR bo'lib ochiladi (beruvchida
minus, oluvchida plyus) — shundan keyin har qanday qoldiq bitta yig'indi
bo'lib qoladi: kassaniki ham, xodim qo'lidagi puliki ham, mijozning
to'lovi ham. Ikkita alohida hisob yozilmaydi va ular bir-biridan ajralib
ketmaydi.

**★ MENEJER OLGAN PUL DARROV KASSAGA TUSHMAYDI.** Menejer mijozdan pulni
oldi — **mijozning qarzi o'sha zahoti kamayadi** (mijoz to'ladi, uning
oldida savol qolmadi). Lekin pul hali kassada emas, MENEJERNING qo'lida:
u kassirga topshirguncha korxonaga qarzdor bo'lib turadi
(`v_worker_cash`). Kassir sanab olgach ikkinchi operatsiya yoziladi va
pul asosiy kassaga qo'shiladi. Ikki bosqich tsexdagi topshirish bilan
bir xil sababdan: hech kimning qo'l ko'tarishisiz pul kassaga kirib
qolmasin.

Xodim qo'liga berilgan pul ham shu balansda: ikkalasi ham bitta narsa —
xodimning qo'lidagi, korxonaga qarz pul.

**★ TOPSHIRISH IKKI BOSQICH** (`cash_ops.status = 'pending'`, zavod
qarori 2026-09):

    1. xodim    «Kassirga topshirish»            pending
    2. kassir   pulni KO'RADI, SANAB oladi       ok
                va shundan keyin qabul qiladi

Ilgari bu yozuvni faqat KASSIR yozardi: xodim pulni berib, uning
ekrani ochilishini kutib turardi va topshirganini hech qayerda
ko'rsatolmasdi. Endi «topshirdim» ni o'zi bosadi — lekin pul SHU
ZAHOTI kassaga tushmaydi: `pending` yozuv hech qaysi qoldiqqa
qo'shilmaydi (`v_cash_flow` faqat `ok` ni o'qiydi), ya'ni pul hali
xodimning qo'lida, kassada esa yo'q va **ikkala raqam ham to'g'ri**.
Tsexdagi topshirish va vitrinadan qaytarish bilan bir xil idiom va
bir xil sabab: hech kimning qo'l ko'tarishisiz pul kassaga kirib
qolmasin.

**Qaysi kassaga ekani so'ralmaydi** — naqd pul ASOSIY kassaga tushadi
va uni server qo'yadi: xodimga kassalar ro'yxati umuman ochilmaydi.

**Alohida jadval yozilmadi**: hujjat baribir o'sha operatsiya, raqami
ham o'sha (`P26-0004`). Yarim yozuv ikkinchi jadvalda tursa, qabul
qilinganda uni ko'chirib o'tirish kerak bo'lardi.

**Sanagani ekrandagidan boshqa chiqsa QABUL QILINMAYDI**: hujjat rad
etiladi va xodim to'g'ri summa bilan qaytadan yozadi. Raqamni
kassirning o'zi tuzatishi ikkinchi haqiqat yaratardi — xodim «500
topshirdim» deb, kassa «450 qabul qildim» deb turardi va farqning
hujjati hech qayerda bo'lmasdi.

**Adashib yozilganini xodimning O'ZI bekor qiladi** (`PATCH /ops/:id`):
uni hech kim sanab olmagan, ya'ni bekor qilish hech kimning hisobiga
tegmaydi. Qabul qilingandan keyin esa bu kassirning ishi — konver
so'rovi bilan bir xil idiom (`rejected` boshqaniki, `cancelled`
o'zinikidir).

**★ MIJOZ PULINI MENEJER O'ZI TUZATADI — KASSIRGA TOPSHIRGUNCHA**
(zavod qarori, 2026-11; `OZ_OCHIQ`, `PATCH /api/cash/ops/:id/own`,
«Mening pulim» lentasidagi **✎** va **×**). Menejer mijozdan olgan
pulni xato yozsa (summa, mijoz, kurs, sana) tuzatadigan yo'l yo'q edi.
Endi o'zi yozgan `mijoz → o'zi` yozuvini, undan KEYIN kassaga
topshirish (kutib turgani ham, qabul qilingani ham) yozilmaguncha,
o'zi tuzatadi yoki bekor qiladi: pulni hali hech kim sanab olmagan.
Topshirgach yopiladi — kassirning ishi; topshirish rad etilsa yana
ochiladi. Qaysi qator ochiqligini SERVER aytadi (`/ops` dagi
`tahrir`). Mijoz doirasi yozishdagi bilan bitta (`assertSide`),
qo'ldagi pul minusga tushmaydi (`minus_cash`), audit `fix`.

**Navbat menyuda turadi** (`/api/navbat`, `cash` bo'limi): kassir
kassa sahifasini ochib ko'rmasa, pul xodimning qo'lida kechgacha
qolib ketardi. Kassalar ro'yxatining USTIDA ham kartochka bo'lib
chiqadi — kassalarni ko'zdan kechirishdan oldin ko'rinsin.

Kassirning eski yo'li ham joyida: **«Xodimdan qabul qilish»** —
dasturga kirmaydigan xodim uchun (ro'yxatda qo'lida puli borlar
summasi bilan turadi).

**★ HARAJAT QAYSI OYNING FOYDA-ZARARIDA.** To'lov bugun ketadi, harajat
esa boshqa oyniki bo'lishi mumkin: sentabrda to'langan avgust ijarasi
AVGUST foydasini kamaytiradi. Shuning uchun to'lov sanasi (`op_date`) va
hisobot oyi (`pl_month`) ALOHIDA, va harajat yozilayotganda oy
**so'raladi**. Modda ham, oy ham majburiy (`cash_ops_expense_needs`):
ikkalasisiz harajat hisobotda «boshqa» bo'lib yo'qolib ketardi. Hisobot
`v_expenses` — to'lov sanasi bo'yicha emas, hisobot oyi bo'yicha.

**Harajat moddalari** (`expense_groups` → `expense_items`) — guruh va
kichik guruh. Zavod ro'yxati **kiritilgan** (`sql/cash.sql`): to'qqizta
guruh — ta'minot, asosiy vositalar, kommunal, maosh, xo'jalik,
marketing, moliyaviy, xizmat va boshqa.

Modda O'CHIRILMAYDI: u operatsiyalarda ishlatilgan bo'lishi mumkin va
eski hisobotdan yo'qolib qolardi — keraksizi `active = false` qilinadi.
Qayta deploy'da nomi ham tiklanmaydi (`ON CONFLICT DO NOTHING`):
saytdan tuzatilgan nom keyingi migratsiyada eskisiga qaytib qolmasin.

**Xodimning qo'lida ham boshlang'ich qoldiq bor** (`workers.opening_*`)
— tizim ishga tushgan kuni pul faqat kassada emas, odamlarning qo'lida
ham turadi: ta'minotchi bozorga ketgan, menejerda mijozdan olgani bor.
Kassadan berish bilan yozib qo'yilsa kassa qoldig'i shuncha kamayib
ketardi, holbuki o'sha pul kassadan bugun chiqmagan.

Shu sababdan xodimning qo'li ham **JOY** bo'lib ochiladi:
`/kassa.html?a=w12` — sarlavhada «qo'ldagi pul» yorlig'i bilan, ichida
o'sha odamning lentasi va «✎ Boshlang'ich qoldiq» tugmasi. Kassalar
ro'yxatida ostida «Xodimlar qo'lidagi pul» bo'limi turadi: qo'lida puli
borlar VA belgisi bor xodimlar (`can_hold_cash`) — biri «kimdan pul
olsam bo'ladi», ikkinchisi «kimga qoldiq yozishim kerak» degan savolning
javobi.

**★ «HAMMA XODIMLAR» TUGMASI** (zavod qarori, 2026-11;
`/api/cash/list?all=1`). Qoldig'i nol, belgisi yo'q menejer ro'yxatga
tushmasdi va uning lentasidagi hujjatni (P26-1304 — mijozi adashgan
to'lov) tuzatadigan joyga yo'l qolmasdi. Tugma bosilsa kassada
HARAKATI bo'lgan har faol xodim ham chiqadi; standart — eskicha.
Xodimning O'Z sahifasi (`?a=w12`) ham shu ro'yxatdan o'qiydi
(`kassa.html`, `reload`) — aks holda bosilgan xodim «topilmadi» edi.

**Kassa — kartochka, xodim — JADVAL.** Kassa ikkita va har biri o'z
joyi: qoldig'i yirik raqam bo'lib turishi kerak. Xodim esa o'ntacha va
ko'pchiligining qo'lida nol turadi — o'nta kartochka butun ekranni
egallab, javobi bor bittasi ularning orasida yo'qolib ketardi.

Jadval UCH ustun: **kim · qo'lida · jami $**. Beshta ustun keng
ekranda bir-biridan uzoqlashib, ismning javobi narigi chekkada
qolardi; ustiga ko'pchilikning katagi bo'sh bo'lib, jadval siyrak
ko'rinardi. Oxirgi harakat ismning OSTIDA, mayda yozuvda — u tafsilot,
ustun emas. «Qo'lida» faqat QO'SHIMCHA gap aytganda yoziladi: dollari
bo'lgan odamning yonida «630,00 $ · 630,00 $» turardi, so'm bo'lsa esa
jami uni kurs bilan aylantirgan va tafsilot qo'lida aslida nima
turganini aytadi. Eng ko'p puli bori tepada, qator bosilsa o'sha
odamning sahifasi ochiladi.

**«Mening qo'limdagi pul» kassirda alohida kartochka EMAS** — uning
puli kassada, qo'lida emas, va kartochka baribir nol bo'lib turardi.
Qo'liga pul olsa jadvalda o'zi chiqadi. Menejerda esa u yagona joy,
shuning uchun unga kartochka bo'lib qoladi. Sahifa u yerda faqat O'QIYDI: pul berish ham, qabul qilish ham
kassaning o'z oynasidan bo'ladi, chunki ikkinchi tomoni baribir kassa.
Yozadigan odam — kassir (`cash.manage`), xodimning o'zi emas.

**Boshlang'ich qoldiq** (`cash_accounts.opening_*`) — tizim ishga
tushgan kundagi pul. Bir martalik raqam, mijozning `opening_debt` i
bilan bir xil mantiq: operatsiya EMAS, chunki uning «qayerdan» i yo'q —
pul tizimdan oldin ham bor edi. Shusiz kassa birinchi kundanoq minusda
turardi. So'mdagi qoldiq uchun o'sha kundagi kurs ham yoziladi.

**Operatsiya O'CHMAYDI, bekor qilinadi** (`status='cancelled'`):
qoldiqdan chiqadi, tarixda qoladi. Pulda o'chirilgan qator eng yomon
narsa.

**★ TUZATISH BOR, LEKIN CHEGARASI PULNING O'ZIDAN CHIQADI** (zavod
qarori, 2026-10; `PATCH /api/cash/ops/:id/fix`, lentadagi **✎**).
Operatsiyada ikki xil narsa turadi va ular bir xil emas:

    PUL        qancha, qaysi valyutada, qaysi kursda, KIMDAN KIMGA
    QAYERGA    qaysi kun, qaysi harajat moddasi, qaysi foyda-zarar
               oyi, kimning oyligi va izoh

Birinchisi — haqiqatda bo'lib o'tgan harakat. Uni ekrandan qayta
yozish TARIXNI jimgina almashtirardi: mijozning yoki ta'minotchining
qarzi o'zgarib turar, kassa qoldig'i esa sababini aytmasdi. Shuning
uchun oddiy kassirda yo'l eskicha — **bekor qilinadi va qaytadan
yoziladi**, ikkala hujjat ham tarixda qoladi.

**★ SUMMA ESA TUZATILADI, LEKIN FAQAT ADMINISTRATORDA**
(`cash.fix`, zavod qarori 2026-10). Bekor qilib qayta yozish har doim
ham yo'l emas: hujjat allaqachon mijozga yoki ta'minotchiga
ko'rsatilgan, raqami lentada turibdi va bitta to'lov ikkita qator
bo'lib ikkilanib qolardi. Xato esa oddiy — bitta nol ortiqcha,
kursning tiyini tushib qolgan.

Huquq **ALOHIDA va faqat administratorda**: `cash.manage` bor har
kassir summani qayta yoza olsa, mijozning va ta'minotchining qarzi
hamda kassa qoldig'i ekrandan jimgina o'zgarib turardi. Ro'yxatda
hech kimga berilmaydi — administrator uni «hamma huquq» qatori bilan
oladi (`sql/core-seed.sql`), `sales.fix` bilan AYNAN bir xil idiom va
bir xil sabab.

**Tekshiruv yaratishdagi bilan BIR XIL**: summa noldan katta,
dollarda kurs yo'q, so'mda esa **majburiy** — kursi yo'q so'm
dollarga aylanmaydi va qator qiymatsiz qolardi. Qayta hisoblanadigan
narsa YO'Q: `amount_usd` — GENERATED ustun, ya'ni qarz ham, qoldiq
ham, foyda-zarar ham uni bazaning O'ZIDAN oladi.

**TOMONLAR (kimdan → kimga) baribir o'zgarmaydi**, `cash.fix` bilan
ham: boshqa odam — boshqa hodisa, tuzatish emas. Unda operatsiya
bekor qilinadi va qaytadan yoziladi.

**★ ISTISNO — MIJOZ ADASHIB TANLANGAN** (zavod qarori, 2026-11;
P26-1304; `customer_id` `/fix` da). Pul to'g'ri kelgan, faqat mijoz
boshqasi tanlangan: bekor qilib qayta yozish hujjat raqamini yoqardi
va menejerning qo'lidagi pul bir zum minusga tushardi. `cash.fix`
(administrator) ✎ oynasida mijozni BOSHQA MIJOZGA almashtiradi —
qarz eskisidan yangisiga o'tadi; kassa, xodim va ta'minotchi tomoni
baribir o'zgarmaydi. Eski mijoz auditda (`edi.from_id`/`to_id`).

Ekranda summa, valyuta va kurs kataklari **faqat huquqi borida**
chiziladi, **«KURSDA TIYIN BOR, SUMMADA YO'Q»** idiomi bilan: dollar
yozilsa kurs o'zi chiqadi. Tekshiruv SERVERDA — huquqi yo'q odam
summa yuborsa ham e'tiborga olinmaydi va qolgani (sana, modda, izoh)
eskicha tuzatiladi: katakni chizmaslik himoya emas.

Ikkinchisi — SARALASH xatosi: pul to'g'ri ketgan, lekin
foyda-zararda boshqa qatorga tushgan. Bekor qilib qayta yozish hujjat
raqamini bekorga yoqardi va lentada bitta to'lov ikkita qator bo'lib
turardi, shuning uchun u **joyida** tuzatiladi.

**Modda faqat moddasi BO'LISHI MUMKIN bo'lgan operatsiyada**
(`to_kind` — `expense` yoki `supplier`): kassalar aro ko'chirishga
yoki xodimga berilgan podotchyotga modda yozib qo'yish foyda-zararga
BO'LMAGAN harajatni qo'shardi — pul korxonadan chiqmagan, shunchaki
joyini o'zgartirgan. Harajatda modda MAJBURIY qolaveradi (uning tomoni
moddaning O'ZI), ta'minotchiga to'lovda esa ixtiyoriy — yaratishdagi
bilan aynan bir xil shart, va xodim ham moddaning belgisidan
(`needs_worker`) so'raladi.

**Bekor qilingani tuzatilmaydi** (hisobdan chiqqan), **kutib turgani
ham** (`pending`): u hali qabul qilinmagan va uning yo'li boshqa —
rad etiladi, xodim qaytadan yozadi.

Huquqi **`cash.manage`** — kassir va buxgalter: moddani to'g'rilash
aynan ularning ishi; **summa esa `cash.fix` da**, faqat
administratorda (yuqorida). Audit jurnalida yozuv **`fix`** deb
turadi, `update` emas, va eski qiymat ham yoziladi — pul qatori ham
shu yerda (`edi`/`boldi`): «kim yozilgan hujjatga tegdi» degan savol
alohida javob talab qiladi.

Sabab **EKRANDA** yozilib turadi: nimaga tegib bo'lmasligini bilmagan
odam summa katagini qidirib yurardi.

**★ KASSALAR ARO VALYUTA ALMASHISH** (zavod qarori, 2026-10;
`cash_ops.to_currency`, `to_amount`). Bankdan so'm chiqadi, asosiy
kassaga dollar kiradi — BITTA hujjat. «Ko'chirish / valyuta» oynasida
«Kassaga tushdi — valyuta» tanlansa ikkinchi summa so'raladi va KURS
ikkalasidan O'ZI chiqadi (kurs katagi yopiladi — «kursda tiyin bor,
summada yo'q» bilan bir xil sabab). `v_cash_flow` ning qabul qiluvchi
shoxi `to_*` ni o'qiydi: bankning so'mi kamayadi, kassaning dollari
oshadi; dollar qiymati qabul qilingan dollarning O'ZI. Faqat kassa →
kassa (`CHECK` va serverda); ichki harakat bo'lgani uchun pul oqimiga
tushmaydi. Summani `/fix` bilan tuzatib bo'lmaydi — ikki summa bog'liq,
bekor qilinadi va qaytadan yoziladi.

**Avval KASSALAR ro'yxati, keyin kassaning ichi** — omborlar bilan bir
xil idiom: zavodda ikkita pul joyi bor va ular bir-biriga o'xshamaydi,
qoldig'i ham alohida sanaladi. `/kassalar.html` — ro'yxat (har kassa
kartochkasida so'm, dollar va jami $, yonida xodimning o'z puli);
`/kassa.html?a=MAIN` — bitta kassaning ichi. `a=me` — xodimning O'Z
qo'lidagi puli: menejer uchun bu uning yagona «kassasi», shuning uchun
ro'yxat unga to'g'ridan-to'g'ri o'sha sahifani ochadi (bitta ombor
qolganda ham shunday).

Kassa ichida **uchta tab** — bu yerga nima KELDI, bu yerdan nima KETDI,
va hammasi. Yo'nalish SHU joyga nisbatan: menejerdan kassaga o'tgan pul
menejerda chiqim, kassada kirim, va ikkalasi ham to'g'ri. Lentada
ikkinchi tomon yoziladi, o'zi emas — har qatorda bittasi baribir
«Asosiy kassa» bo'lardi.

**★ KASSA MINUSGA TUSHMAYDI, VA KALIT YOQIQ TUG'ILADI** (zavod
qarori, 2026-10; `minus_cash`). Qoida allaqachon yozilgan edi
(`POST /api/cash/ops`: kassadan va xodimning qo'lidan turganidan ko'p
pul chiqarib bo'lmaydi, valyuta alohida, topshirishga qo'yilgani ham
band) — lekin kalit **o'chiq tug'ilardi** va saytda ham o'chiq turdi:
hech kim yoqmadi. Natijada kassa qoldig'i o'tmishda minusga tushib
ketdi va buni faqat oraliq hisoboti ochilganda ko'rindi.

**Yozilgan, lekin yoqilmagan qoida — yozilmagan qoida bilan bir xil.**
Shuning uchun standart o'zgardi: `minus_cash` endi `'1'` bo'lib
tug'iladi, ishlayotgan bazada esa bir martalik yoqiladi
(`migration_flags`: `kassa-minus-yoq`) — `ON CONFLICT DO NOTHING`
mavjud qatorga tegmaydi, ya'ni standartning o'zi faqat toza bazaga
tushardi. Keyin saytdan o'chirilgani QAYTARIB yoqilmaydi: zavod bir
kunga o'chirishi mumkin (masalan xodimning qo'lidagi qoldiq minusda
turgan bo'lsa, boshlang'ich qoldiq kiritilgunga qadar).

**Ombor kaliti esa O'CHIQ qolaveradi** va sababi boshqa: deploy kuni
o'ttizga yaqin material minusda turardi va to'siq tsexni birinchi
kundanoq to'xtatardi. Kassada bunday sabab yo'q — ikkita kalit aynan
shuning uchun alohida.

**★ MINUS QOLDIQ — XATO BELGISI, javob emas.** Javonda manfiy pul
turmaydi: raqam minusga tushgan bo'lsa yo **boshlang'ich qoldiq
kiritilmagan**, yo kalit o'chiq turganda qoldiqdan ko'p chiqarilgan.
Ilgari u oddiy qora raqam bo'lib turardi va ko'z undan o'tib ketardi.
Endi qizil (`.late`) va sababi yonida yozilib turadi — tepadagi
kartochkalarda ham, «Davr boshiga / Davr oxiriga» da ham (xom
ashyodagi minus bilan bir xil qoida va bir xil sabab: nolga qisish
yolg'on bo'lardi, yashirish esa xatoni ko'rinmas qilardi).

**O'tmishdagi minusni kalit tuzatmaydi** — u faqat bundan keyingi
chiqimni to'xtatadi. Tuzatish yo'li bitta va u materialdagi bilan bir
xil: **boshlang'ich qoldiqni kiritish** («✎ Boshlang'ich qoldiq»),
ya'ni tizim ishga tushgan kuni javonda turgan pulni yozish.

**★ ORALIQ TANLANGANDA O'SHA KUNNING QOLDIG'I CHIQADI** (zavod
qarori, 2026-10; `davrHisobi`, `modules/cash.js`). Tepadagi
kartochkalar BUGUNGI qoldiqni ko'rsatadi va bu to'g'ri — kassirning
kunlik savoli shu. Lekin sana filtri qo'yilgach savol boshqa bo'ladi:
«sentabr oxirida qancha edi». Javob ekranda YO'Q edi va buxgalter
lentadagi qatorlarni ko'z bilan qo'shib chiqishi kerak bo'lardi;
ustiga lenta 500 qator bilan cheklangan, ya'ni javob jimgina kam
chiqardi.

Shakl qarzdorlik hisoboti bilan AYNAN bir xil (ОСВ) va bitta ko'z
bilan o'qiladi — filtr kartochkasining ostida to'rtta raqam:

    boshiga + kirim − chiqim = oxiriga

**Boshlang'ich qoldiq «DAVR BOSHIGA» ning ichida** va aylanmaga
qo'shilmaydi — qarzdorlik hisobotidagi bilan bir xil qoida va bir xil
sabab: u «davr boshidagi saldo» degani va uning sanasi oraliqning
ichiga tushgani bu javobni o'zgartirmaydi. Aks holda «oy ichida qancha
pul kirdi» degan savolga javob yo'qolardi.

**Qidiruv va tab hisobga OLINMAYDI**: qoldiq — joyda turgan PULNING
javobi, lentadagi qatorlarning emas. Hujjat raqami bo'yicha
qisqartirilgan «oxiriga» yolg'on raqam bo'lardi (ombor qoldig'idagi
kirim/chiqim filtri bilan bir xil qoida). Sahifa buni o'zi yozib
turadi, «30.09.26 holatiga» degan sana bilan birga — aks holda
tepadagi «Jami» bilan pastdagi «Davr oxiriga» ikkita boshqa raqam
bo'lib, qaysi biri qaysi kunniki ekani noma'lum qolardi.

**Oxiriga SERVERDA hisoblanadi**, sahifada emas: ikki joyda yozilgan
shart bir kun ajralib ketardi va ekrandagi «boshiga + kirim − chiqim»
yig'indisi «oxiriga» dan farq qilib qolardi (menyudagi navbat belgisi
bilan bir xil qoida). Katta raqam JAMI dollarda, ostida esa so'm va
dollar alohida — ular ikkita ALOHIDA pul.

**★ YO'NALISHNI SERVER AYTADI** (`GET /api/cash/ops` javobidagi `side`,
zavod qarori 2026-09). Lenta bitta JOY haqida va o'sha joy kim ekanini
server allaqachon biladi — sahifa esa har qatorda «bu kirimmi yoki
chiqimmi» degan savolga SHU tomondan javob beradi: operatsiyaning
qabul qiluvchi tomoni shu joy bo'lsa — kirim.

Ilgari javobda faqat qatorlar kelardi va sahifa yo'nalishni turiga
qarab taxmin qilardi (`to_kind === 'account'`). Kassada u to'g'ri
ishlardi, XODIMNING qo'lidagi pul sahifasida (`?a=w12`) esa hamma
qator chiqim bo'lib ko'rinardi: kassadan olingan avansda MINUS turar,
«Kim» ustunida esa o'sha xodimning O'Z ismi yozilib turardi — pul
kirganmi yoki chiqqanmi, o'qib bo'lmasdi. Nom bo'yicha solishtirish
ham shu bilan olib tashlandi: id bitta, nom esa takrorlanishi mumkin.

**Ishora va rang ham shundan**: kirim yashil «+», chiqim qizil «−».
Ishorasiz raqam qaysi tomon ekanini aytmasdi — kassadan olingan avans
ham, kassaga topshirilgan pul ham bir xil «7 480,91» bo'lib turardi.
«Kim» ustunida yo'nalish o'qi bo'lib turadi: kirimda «←», chiqimda
«→».

**Order — bankdagi to'lov topshiriqnomasiga o'xshash oyna.** Kassir
qog'ozdagi hujjatni to'ldirgandek to'ldiradi: tepada hujjat nomi va
qaysi kassa, ostida sana, kimdan/kimga, summa, valyuta va kurs, eng
pastda dollardagi raqam yirik shrift bilan. **Harajat ham chiqimning bir
turi**: «Kimga» ro'yxatidan harajat moddasi tanlansa foyda-zarar oyi shu
zahoti so'raladi.

**★ CHIQIM IKKI BOSQICH: avval GURUH, keyin uning ichidagi.** Bitta
ro'yxatda o'ttizta «Guruh · Modda» qatori turardi va kassir kerakligini
topguncha butun ro'yxatni o'qib chiqardi. Endi «Kimga» da avval
to'qqizta harajat guruhi ko'rinadi, ustiga **Xodim qo'liga pul** —
kassir uchun u ham «qayerga» degan savolning javobi, guruhlardan farqi
yo'q: xodimga berilgan pul harajat EMAS, korxonaning puli bir joydan
ikkinchisiga ko'chadi va uning moddasi yo'q. Tanlangach ikkinchi katak
ochiladi va faqat o'shaning ichidagilar turadi.

**★ MODDA RO'YXATIDA QIDIRUV YO'Q** (zavod qarori, 2026-09). Ilgari
bor edi va ro'yxat o'ntadan oshganda O'ZI chiqardi. «Oylik ombor» va
«Oylik muhandis-texnik xodimlar» qo'shilgach MAOSH guruhi o'ntaga
yetdi va qidiruv yonib ketdi: BITTA «Harajat moddasi» yozuvining
ostida IKKITA katak turib qoldi — tepasi bo'sh qidiruv, pastida esa
haqiqiy ro'yxat. Kassir moddani ikki marta so'rayotgandek o'qirdi.

Ro'yxat baribir qisqa: guruh BIRINCHI bosqichda tanlanadi va ichida
o'ntacha modda qoladi. Ochilmaning o'zida harf bosilsa brauzer o'sha
qatorga sakraydi — qidiruv allaqachon bor. Ta'minotchi va xodimda
boshqacha va u yerda QOLDI: ro'yxat ochilma emas, yozuvlar ro'yxati
va uzunligi oltmishgacha boradi.

**Ta'minotchiga to'lov esa yuqorida TURMAYDI** (zavod qarori): u
«Ta'minot» guruhining ichida, «Ta'minotchilarga to'lov» moddasi bo'lib.
Ilgari ikkalasi ham bor edi va bitta ishga ikkita yo'l ochilib qolgandi:
guruh ichidagisi harajat MODDASINI ham yozadi, ya'ni to'lov
foyda-zararda o'z qatorida qoladi — yuqoridagi yorliq esa moddasiz
o'tib ketardi va hisobotdan yo'qolardi.

**★ «HARAJAT YOZISH» OYNASIDA XODIM YO'Q** — kim yozayotganidan qat'i
nazar. Bu oyna qo'ldagi pulni HARAJATGA aylantiradi va uning ikkinchi
tomoni har doim harajat moddasi. Xodimga pul berish esa harajat emas:
korxonaning puli bir qo'ldan ikkinchisiga ko'chadi va uning moddasi
yo'q. Ro'yxatda turgani mantiqsiz edi — xodimning qo'lidagi puldan
boshqa xodimga, ustiga O'ZIGA ham «podotchyot berish» taklif qilinardi.

**Qo'ldan qo'lga pul O'TMAYDI** (`worker → worker`, tekshiruv serverda):
xodim avval kassirga topshiradi, kassir ikkinchisiga beradi — shunda
har ikkala harakatning hujjati bo'ladi va qoldiq kimning qo'lida
turganini aniq aytadi. Ro'yxatdan olib tashlash himoya emas.

**★ TA'MINOTCHIGA TO'LOVDA UCHINCHI BOSQICH.** «Ta'minotchilarga
to'lov» moddasi tanlansa QAYSI ta'minotchi ekani so'raladi: pul ma'lum
bir odamga ketadi va uning qarzidan ayrilishi kerak, modda esa
foyda-zararda qoladi. Ikkalasi ham yoziladi — tomon `supplier`, yonida
`expense_item_id` va `pl_month`. Shu sababdan `v_expenses` endi
`to_kind = 'expense'` ni emas, **moddaning O'ZINI** qidiradi: aks holda
ta'minotchiga to'langan pul hisobotdan yo'qolib ketardi.

Belgi MODDADA (`expense_items.needs_supplier`), kodda emas: ertaga
«Yetkazib berish xarajati» ham ta'minotchiga bog'lansa, o'sha qatorga
bitta `true` yoziladi.

**★ OYLIKDA HAM UCHINCHI BOSQICH — KIMGA BERILDI**
(`expense_items.needs_worker`, `cash_ops.staff_id`; zavod qarori
2026-09). «Oylik korpus» degan chiqim kassadan chiqib ketardi va
kimga berilgani hech qayerda yozilmasdi: hujjatda faqat modda
turardi. Oyning oxirida «Farruxga berdikmi» degan savolga javob
beradigan yagona joy kassirning xotirasi bo'lib qolardi.

**Belgi butun MAOSH guruhida**: oylik ham, sarmoya ham, tibbiy yordam
ham MA'LUM bir odamga beriladi. Guruh bo'yicha qo'yiladi, nom bo'yicha
emas — zavod moddani qayta nomlasa belgi yo'qolmasin.

**★ BU BIR MARTALIK KO'CHIRISH EMAS, DOIMIY QOIDA** (PIN izi bilan bir
xil idiom: `erp/migrate.js`, `hashPins`). Ilgari `migration_flags`
bilan bir marta bajarilardi va aynan shu yerda tuzoq bor edi: bayroq
qo'yilgandan KEYIN guruhga qo'shilgan modda belgisiz qolardi. «Oylik
ombor» va «Oylik muhandis-texnik xodimlar» shunday qo'shildi — toza
bazada hammasi to'g'ri ishlardi, ishlayotgan bazada esa xodim katagi
UMUMAN ochilmasdi va kassir «kimga berildi» ni yoza olmasdi. Endi
belgi har migratsiyada guruh bo'yicha qo'yiladi va testda BUTUN guruh
tekshiriladi, bitta modda emas.

**Doimiy qoida va bir martalik ko'chirishni ajratish**: bayroq
O'TMISHDAGI ma'lumotni tuzatish uchun (saytdan qilingan o'zgarish
qaytib qolmasin), GURUHGA tegishli qoida esa kelajakda qo'shiladigan
qatorga ham tegishli — unga bayroq qo'yilmaydi.

**★ XODIM TOMON BO'LMAYDI, va aynan shu yerda adashish oson.**
Ta'minotchida pul UNING QARZIDAN ayriladi, ya'ni u operatsiyaning
TOMONI bo'ladi (`to_kind='supplier'`). Oylikda esa pul korxonadan
CHIQIB KETADI: tomoni — harajat moddasi. `to_kind='worker'` yozilsa
oylik «xodimning qo'lidagi pul» bo'lib qolardi (`v_worker_cash`) —
odam maoshini olgani uchun korxonaga qarzdor bo'lib turar, kassir
esa undan o'sha pulni qaytarib so'raydigan ro'yxatda ko'rardi;
foyda-zararga ham tushmasdi.

Shuning uchun ALOHIDA ustun: pul harajatga ketadi, yonida esa KIMNIKI
ekani yozilib turadi. Ishbay oylik moduli yozilganda hisoblangan va
berilgan shu ustundan solishtiriladi.

**Ro'yxatda BUTUN SHTAT turadi** — dasturga kiradiganlar emas:
zavodda oltmish kishi ishlaydi va oylik hammasiga beriladi. Ism
ostida lavozimi va bo'limi yoziladi (zavodda uchta Ro'zimurodov bor),
qidiruv esa ism, lavozim va bo'lim bo'yicha ishlaydi. Ta'minotchilar
bilan bir xil sabab: bu SPRAVOCHNIK, unda na qoldiq bor, na qarz —
shuning uchun HAMMAGA keladi; tsex boshlig'i faqat oylik guruhiga
sarflaydi, ya'ni uchinchi bosqich aynan unga kerak.

**Ikki uchinchi bosqich hech qachon birga turmaydi**: modda yo
ta'minotchini so'raydi, yo xodimni. Ta'minotchiga to'lov odamga,
oylik esa ta'minotchiga bog'lanmaydi.

**★ MAXSUS BUYURTMA XARAJATLARI — ALOHIDA GURUH** (zavod qarori,
2026-11; `expense_groups.code = 'MAXSUS'`, `sql/cash.sql`). Maxsus
buyurtma mijozini direktor yuritadi (mijoz kartochkasida menejer —
kod emas, 4-qoida), puli ASOSIY kassaga tushadi va undan qisman
maxsus buyurtmaning o'z xarajatlari qilinadi. Ular umumiy moddalarga
aralashsa «maxsus buyurtma qancha xarajat qildi» degan savolga javob
qolmasdi, shuning uchun guruh alohida: oylik · material va furnitura ·
xizmat va usta · yetkazib berish va o'rnatish · boshqa. Foyda-zararda
O'Z qatori, savdosi esa «Maxsus buyurtma» turkumida.

**Oylik ham shu guruhda** va xodimni so'raydi (`needs_worker`,
«Oylik…» moddalariga DOIMIY qoida): ish haqi sahifasida to'landi
bo'lib ko'rinadi (`staff_id`), tannarxdagi tsex oyligi taqsimotiga
(`MAOSH` + tsex) esa tushmaydi — ikki marta sanalmaydi.

**★ RO'YXAT MODDANING DOIRASIGA QISQARADI** (`expense_items.shop_id`,
`expense_items.staff_group`; zavod qarori 2026-09). «Oylik korpus» ni
tanlagan kassirga oltmish oltita ism kerak emas: javob o'sha tsexning
o'n beshtasi orasida. Ilgari uchinchi bosqichda BUTUN shtat turardi
va kassir «Oylik lak» ni tanlagach lak tsexining odamini oltmish ism
orasidan qidirib o'tirardi — ro'yxat qaysi oylik yozilayotganini
bilardi-yu, hech narsa qilmasdi.

Doira MODDADA, kodda emas (4-qoida): zavod «Oylik lak» ni boshqa
tsexga bog'lasa yoki yangi modda qo'shsa bitta katakcha o'zgaradi.
**Ikki o'lchov**, chunki zavodning oylik moddalari ikki xil:

    shop_id      TSEX bo'yicha   Oylik korpus · lak · qadoqlash · stul
    staff_group  GURUH bo'yicha  Oylik AUP · savdo · ombor · ITR

**Tsexi yo'q, lekin oyligi ALOHIDA ko'rinishi kerak bo'lgan ikki guruh**
(zavod qarori, 2026-09): **muhandis-texnik xodimlar** (texnolog,
dizayner — butun ishlab chiqarishga xizmat qiladi, bitta tsexniki
emas) va **ombor** (xom ashyo va furnitura mudirlari, umuman tsexda
emas). Ikkalasi ham GURUH bo'yicha bog'lanadi. Tsex biriktirib
qo'yish yo'l emas edi: texnologning oyligi korpus tsexining
summasiga qo'shilib ketardi va «texnologlarga qancha ketdi» degan
savol foyda-zarardan yo'qolardi.

**★ MARKETING BO'LIMI — HAM GURUH BO'YICHA** (zavod qarori, 2026-11;
«Oylik marketing», `staff_group = 'Marketing'`, `migration_flags`:
`oylik-doira-marketing`). Marketing xodimlari olinmoqda va oyligi «Oylik
AUP» ga qo'shilib, foyda-zarardan yo'qolardi. Xodim kartochkasida
Guruh — `Marketing`, Bo'lim nomi — «Marketing bo'limi»; tsex bo'sh.

**Guruh ro'yxati IKKI manbadan** (`GET /api/admin/roles` dagi
`staff_groups`): shtatda ishlatilgani VA oylik moddasi kutayotgani
(`expense_items.staff_group`). Yangi modda qo'shilganda uning guruhi
hali hech kimda bo'lmaydi va ro'yxatda ham turmasdi — odam uni qo'lda
terardi, «ITR» va «itr » ikkita guruh bo'lib qolardi va modda
ikkalasini ham topmasdi. Endi u modda qo'shilgan zahoti Xodimlar
sahifasidagi «Guruh» katagida tanlanadi (rang va mato bilan bir xil
idiom: faqat boridan).

Ikkalasi ham bo'sh bo'lishi MUMKIN va o'shanda ro'yxat umuman
qisqarmaydi: «Xodimlarga sarmoya» va «Tibbiy yordam» zavodning har
qanday xodimiga beriladi. Ikkalasi birga qo'yilsa ikkala shart ham
talab qilinadi. Boshlang'ich bog'lanish bir martalik
(`migration_flags`: `oylik-doira`), keyin o'zgartirilgani qaytarib
qo'yilmaydi.

**Bu QULAYLIK, himoya emas**: oylik xavfsizlik chegarasi emas va
server har faol xodimni qabul qilaveradi. Shuning uchun izohda
**«hammasini ko'rsatish»** turadi — xodim boshqa tsexda yozilib
qolgan bo'lsa kassirning ishi to'xtab qolmasin, va doira QAYSI ekani
ham o'sha yerda yozilib turadi: qisqargan ro'yxat sababini aytmasa,
kassir yo'q odamni qidirib yurardi — va QAYSI katak to'ldirilishi
kerakligi ham: tsex bo'yicha bog'langan moddaga tsex, guruh
bo'yichasiga esa guruh. Modda almashsa tanlangan xodim
ham tozalanadi — «Oylik korpus» dan «Oylik stul» ga o'tilganda
korpusning odami katakda turib qolardi.

Lentada ismi moddaning yonida turadi («Oylik korpus · Abubakirov
Xasan»). Tekshiruv **serverda**: ro'yxatni chetlab, id ni qo'lda
yuborsa ham qabul qilinmaydi.

**★ TSEXI BOR XODIMGA O'Z TSEXINING MODDASI** (zavod qarori, 2026-09).
Guruh cheklovi (`worker_expense_groups`) «Erbo'l faqat oylik yozadi»
deb aytadi, lekin QAYSI oylik ekanini aytmasdi: lak tsexining
boshlig'i ro'yxatda korpus, stul va qadoqlash oyliklarini ham ko'rardi
va adashib boshqa tsexning qatoriga yozib qo'yishi mumkin edi —
foyda-zararda esa uni keyin ajratib bo'lmasdi.

Qoida **GURUH ichida** ishlaydi: o'sha guruhda xodimning tsexiga
bog'langan modda BO'LSA, undan faqat o'shanisi qoladi. Bog'langani
yo'q bo'lsa guruh butunligicha turaveradi — «Ta'minot» va «Kommunal»
moddalari tsexga bog'lanmagan va ombor mudiri ularni eskicha
yozaveradi. Doirasi yo'q xodimda (ombor mudiri, ta'minotchi) hech
narsa qisqarmaydi, kassir boshqa xodimning sahifasidan yozganda ham:
cheklov faqat XODIMNING O'ZI yozganida ishlaydi (guruh cheklovi bilan
bir xil shart, `ozimi()`).

Doira **rolniki** (`worker_roles.scope_shop_id` → `scopeOf`, bitta
joyda) — ombor qoldig'i ham o'shani o'qiydi. Tekshiruv **serverda**
(`POST /api/cash/ops`): ro'yxatni chetlab, modda id sini qo'lda
yuborsa ham qabul qilinmaydi.

**Ta'minotchiga to'lovni PODOTCHYOT OLGAN XODIM ham yozadi**: ombor
mudiri bozorda naqd to'laydi va o'sha odamning qarzi kamayishi kerak.
Pul xodimning qo'lidan chiqadi (`worker → supplier`), modda esa
foyda-zararda o'z qatorida qoladi va **majburiy**: xodim qaysi guruhga
sarflay olishi shundan tekshiriladi. Shu sababdan ta'minotchilar
ro'yxati `/refs` da HAMMAGA keladi — u spravochnik, unda na qarz bor,
na to'lov. Ilgari faqat kassirga kelardi va xodimda uchinchi bosqich
bo'sh chiqardi.

**Qirqta ta'minotchi ro'yxatdan ko'z bilan qidirilmaydi** — uzun
ro'yxat ustida qidiruv katagi turadi (o'ntadan oshsa o'zi chiqadi).
**Foyda-zarar oyi ham yozilmaydi, TANLANADI**: «2026-09» ni terish
formatni eslab turishni talab qilardi, ro'yxatda esa oy nomi bilan
turadi va xato yozib bo'lmaydi.

**Ta'minotchi va xodim ro'yxatda HAR DOIM turadi**, bo'sh bo'lsa ham:
ilgari bo'sh bo'lsa qator umuman chiqmasdi va kassir «xodimga pul
berish yo'q ekan» deb o'ylardi. Endi tanlanadi va ikkinchi katak nima
qilish kerakligini aytadi — «Xodimlar sahifasida belgilang».

**Kurs oldindan to'ldiriladi** — oxirgi ishlatilgani (`/refs` dagi
`rate`). Zavod qoidasi o'zgarmadi, kursni baribir odam yozadi; lekin
uni har safar noldan terib o'tirish shart emas: kurs kunda bir marta
o'zgaradi, operatsiya esa kuniga o'nlab bo'ladi. **Kursning O'ZI
hisoblanmaydi**: so'm va dollar qoldig'i ikkita ALOHIDA pul, biri
ikkinchisining aylantirilgani emas — `uzs/usd` bo'lsa o'ylab topilgan
kurs chiqardi va butun hisob shunga qurilardi. Boshlang'ich qoldiq
oynasida esa **jami dollarda** saqlashdan OLDIN ko'rinadi: bir nol
ortiqcha yozilgani shu yerda bilinadi.

**★ KURSDA TIYIN BOR, SUMMADA YO'Q** (zavod qarori, 2026-09). Bank
ko'chirmasida ikki raqam turadi: **9 000 000 so'm** va **762 $**.
Kassirda esa faqat kurs katagi bor edi va u o'sha ikki raqamdan
uchinchisini qo'lda chiqarishi kerak bo'lardi. Butun kurs yozsa javob
to'g'ri chiqmaydi: `9 000 000 / 11 807 = 762,26` — mijozning qarzidan
yigirma olti tiyin ortiq ayriladi va u imzolagan hujjat balansdan farq
qiladi. Kurs BO'LUVCHI, ya'ni uning tiyinlari javobning tiyinlarini hal
qiladi; bazada u boshidanoq to'rt xonali (`cash_ops.rate`,
`NUMERIC(14,4)`) va endi ekrandagi katak ham shuni oladi.

**Dollardagi raqam KO'RSATILMAYDI, YOZILADI ham.** Ikkinchi katak
qo'shilmadi — `.ord-sum` dagi yirik raqamning O'ZI katak bo'ldi
(`kursHisobla`, `public/kassa-form.js`): savol bitta («bank qancha
dollar deb yozgan») va javob o'sha yozilgan joyda turadi. Kassir 762 ni
yozadi, kurs esa `11 811,0236` bo'lib O'ZI chiqadi va operatsiya bilan
qotib qoladi.

Yo'nalish ikki tomonli, lekin **summa ustun**: summa yoki kurs
o'zgarsa dollar qayta hisoblanadi, dollar yozilsa kurs chiqadi —
ko'chirmada turgan birlamchi fakt summa. Dollarda yozilayotgan
operatsiyada katak faqat o'qiladi: u yerda kurs yo'q va raqam
summaning o'zi.

**Bu «kursni o'ylab topish» EMAS** va yuqoridagi qoidani buzmaydi.
Boshlang'ich qoldiqda so'm va dollar ikkita ALOHIDA pul — ularni
bo'lish haqiqatda bo'lmagan kurs berardi, shuning uchun u oynada bu
yo'q va qo'shilmaydi. Bu yerda esa BITTA pul ikki xil yozilgan: bank
o'sha to'lovni 9 000 000 so'm ham, 762 $ ham deb ko'rsatgan.

**Kirim va chiqim ro'yxatida XODIM YO'Q** (zavod qarori): korxonaga pul
mijozdan keladi, ta'minotchiga va harajatga ketadi. Xodimning qo'lidagi
pul korxonaning O'Z puli — uning kassaga kelishi kirim emas,
TOPSHIRISH. Shuning uchun u alohida oynada: **«Xodimdan qabul qilish»**.

Tugma faqat qo'lida korxona puli bor xodim bo'lganda chiqadi va
ro'yxatda faqat o'shalar turadi — yonida qo'lidagi summa bilan («Alisher
· 400,00 $»), kassir sanab olgan pulini shu raqam bilan solishtiradi.
Zavodning yigirmata xodimini ro'yxatga chiqarish «kimdan pul olsam
bo'ladi» degan savolga javob bermasdi. Topshirilgach xodim ro'yxatdan
o'zi chiqadi: qo'lida hech narsa qolmadi, ikkinchi marta qabul qilib
bo'lmaydi.

**★ PODOTCHYOT «HISOB BERISH SHARTI BILAN»** — xodim qo'lidagi puldan
nimaga sarflaganini O'ZI yozadi («Mening pulim» sahifasidagi «Harajat
yozish»). Pul qo'lidan chiqadi va harajatga aylanadi, podotchyot shu
bilan yopiladi. Kassirga og'zaki aytib, u yozib o'tirmaydi.

**★ QO'LIDA PUL BOR ODAM UNI HAR DOIM HISOBDAN CHIQARA OLADI.** Belgi
(«Qo'liga pul beriladi») KELAJAK haqida: kassadan bu odamga pul berish
mumkinmi. Qo'lida ALLAQACHON turgan pulga esa u tegishli emas — pul
boshlang'ich qoldiqdan, mijozdan yoki belgi keyin olib tashlanganidan
kelib qolgan bo'lishi mumkin.

Ilgari faqat belgi qaralardi va o'sha pul TIQILIB qolardi: xodim
sarfini yoza olmasdi, kassir esa uni faqat «Boshlang'ich qoldiq» bilan
TUZATIB qo'yishi mumkin edi — ya'ni haqiqiy harajat foyda-zarardan
yashirinib ketardi. Shart endi «belgisi bor YOKI qo'lida pul bor», va
pul tugagach tugma o'zi yo'qoladi.

**Kassir ham xodimning sahifasidan harajat yozadi** (`/kassa.html?a=w12`,
«Harajat yozish»). Hamma xodim dasturga kirmaydi: u chekni kassirning
qo'liga beradi va o'sha pul qo'lida osilib qolardi. Tugma SHU YERDA
turishining sababi: harajatning ikkinchi tomoni KASSA EMAS, harajat
moddasi — berish va qabul qilish kassaning oynasida, chunki u yerda
ikkinchi tomoni baribir kassa. Kassir yozayotganda guruh cheklovi
qo'yilmaydi: cheklov xodimning O'ZI yozganida ma'noga ega.

Lekin hamma hamma narsani yoza olmaydi: **qaysi harajat guruhlariga
sarflay olishi XODIMDA belgilanadi** (`worker_expense_groups`) — ombor
mudiri va korpus boshlig'i barcha harajatni qiladi, tsex boshliqlari
esa faqat oylik uchun. Cheklov GURUH bo'yicha: yangi modda qo'shilsa
ro'yxat o'zi kengayadi. **Qator yo'q = hamma guruh** — tsex doirasi
bilan bir xil qoida (`scope_shop_id`).

Huquqi `cash.entry`, ya'ni `omborchi`, `ishlab_boshl`, **`tsex_usta`**
va **`taminotchi`** ham oladi — lekin bu unga kassani ochmaydi: qoldiq ham, boshqa xodimning
puli ham ko'rinmaydi. Tsex boshlig'ida u ilgari YO'Q edi: qoida shu
yerda yozilib turardi («tsex boshliqlari faqat oylik uchun»), lekin
huquqning o'zi berilmagani uchun qo'lida pul turgan boshliqqa «Mening
pulim» sahifasi umuman ochilmasdi va sarf kassirga og'zaki aytilib
qolardi. **Huquqning O'ZI hech kimga pul bermaydi**: «Qo'liga pul
beriladi» belgisi qo'yilmagan xodimda sahifa bo'sh turadi va server ham
rad etadi — lekin endi SABABINI yozib turadi: tugmani topolmagan odam
uni kassirdan so'rab yurardi va ekran nima yetishmayotganini aytmasdi. Tomonlarni ham server qo'yadi: xodim yuborgan `from_kind`
e'tiborga olinmaydi, pul FAQAT o'z qo'lidan chiqadi. «Mijozdan pul
olindi» tugmasi esa savdo huquqi bor xodimda — tsex boshlig'iga u
tugma ko'rsatilmaydi.

**Pul hamma xodimga BERILMAYDI** — zavodda beshta odam oladi (zavod
qarori). Shuning uchun berish ham alohida oynada: **«Xodimga
podotchyot»**, ro'yxatida faqat belgisi qo'yilganlar.

Tugmasi «Xodimdan qabul qilish» ning YONIDA turadi — ikkalasi bitta
ishning ikki tomoni va kassir ularni kuniga bir necha marta qiladi.
Chiqimning ichida ham qolaveradi («Xodim qo'liga pul» guruhi), lekin
o'sha yo'l har safar ikki bosqichdan o'tishni talab qilardi. Ro'yxat
bo'sh bo'lsa sababi yoziladi: «Xodimlar sahifasida «Qo'liga pul
beriladi» katagini belgilang». Belgi XODIMDA
(`workers.can_hold_cash`), Xodimlar sahifasida qo'yiladi — pul olish
lavozimga emas, ishonchga bog'liq, va ro'yxat kodga yozilmaydi
(4-qoida): oltinchi odam qo'shilsa bitta katakcha belgilanadi.

Tekshiruv **serverda**: kassadan xodimga pul faqat belgisi bor odamga
chiqadi, to'g'ridan-to'g'ri id yuborilsa ham qabul qilinmaydi. Faqat
KASSADAN chiqqani tekshiriladi — menejer mijozdan olgan pul ham
«xodimga» tushadi, lekin u berilgan pul emas, o'zi yig'ib olgani.

Hujjat raqami SAQLASHDA beriladi (`P26-0004`) — oldindan band qilib
qo'yilsa, bekor qilingan oynadan bo'sh raqam qolardi.

**Boshlang'ich qoldiq** kassa ichidagi **«✎ Boshlang'ich qoldiq»**
tugmasida.

**Ikki xil odam, ikki xil ekran**:

  · **`cash.entry`** — SAVDO MENEJERI. Bitta yo'l (`mijoz → o'zi`), o'z
    qo'lidagi pul va o'z kirimlari; sahifa unga «Mening pulim» bo'lib
    ochiladi. Kassa qoldig'i ham, boshqa xodimning qo'lidagi puli ham unga
    ko'rinmaydi — serverda ham tomonlarni o'zi qo'yadi, klient
    boshqasini yuborsa qabul qilinmaydi. O'z qo'lidagi pulni sarflay
    olmaydi ham: chiqim tugmasi faqat kassada va faqat kassirda.
  · **`cash.manage`** — KASSIR va BUXGALTER: kassalar ro'yxati, har
    kassaning kirim/chiqimi, ko'chirish, boshlang'ich qoldiq, bekor
    qilish.
  · **`cash.view`** — faqat o'qish (rahbariyat).

Savdo yo'nalishi chegarasi bu yerda ham: B2B menejeri eksport mijozidan
to'lov yozib qo'ya olmaydi (`channelsOf`).

**★ INKASSATOR — HAMMA MIJOZDAN PUL OLADI** (`workers.cash_all_customers`,
zavod qarori 2026-09). Savdo doirasi mijozni MENEJERGA biriktiradi:
«Faqat o'zinikini» belgisi bor xodimga faqat o'zi yuritadigan mijoz
ko'rinadi. Zavodda esa pulni bitta odam yig'ib yuradi va u mijozning
menejeri emas — «Mijozdan pul olindi» oynasi unga bo'sh ro'yxat
chiqarardi.

Doirani butunlay olib tashlash yo'l emas: o'shanda inkassatorga boshqa
menejerning BUYURTMASI, narxi va mijoz kartochkasi ham ochilib ketardi.
Shuning uchun belgi FAQAT KASSAGA tegadi — `channelsOf` ham,
`ownOf` ham shu yerda ochiladi (`inkassator`, `mijozOwn`,
`modules/cash.js`), savdo bo'limi esa eskicha qoladi. Yo'nalish ham
ochiladi: pulni kim olgani mijozning kanaliga bog'liq emas.

Tekshiruv **serverda**: ro'yxatni chetlab, mijoz id sini qo'lda
yuborgan menejer baribir rad etiladi. Belgi XODIMDA va Xodimlar
sahifasida, «Qo'liga pul beriladi» ning yonida — kodga na ism, na
lavozim yoziladi (4-qoida).

**★ UNING QO'LIDAGI PUL SARFLANMAYDI** (`workers.can_spend_cash`,
zavod qarori 2026-09). Podotchyot olgan xodimning qo'lidagi pul
HARAJATGA aylanadi: ombor mudiri bozorga boradi va nimaga
sarflaganini o'zi yozadi. Inkassatorning qo'lidagi pul esa boshqa
narsa — u mijozdan yig'ilgan korxona puli va uning **bitta yo'li
bor: asosiy kassaga topshiriladi**. Sarflash u yerda harajat emas,
pulning yo'qolishi bo'lardi.

Belgi `can_hold_cash` ni almashtirmaydi — ikkalasi boshqa savolga
javob beradi:

    can_hold_cash    kassadan bu odamga pul BERILADIMI
    can_spend_cash   qo'lidagi pulni HARAJATGA yozadimi

Standarti **`true`**: «qo'lida pul bor odam uni har doim hisobdan
chiqara oladi» degan qoida joyida qoladi va pul tiqilib qolmaydi.

**★ INKASSATOR BELGISI O'ZI HAM YETARLI**: `cash_all_customers`
qo'yilgan xodimda tugma `can_spend_cash` dan QAT'I NAZAR chizilmaydi —
qoida yuqorida aytilgani: uning qo'lidagi pul mijozdan yig'ilgan va
uning bitta yo'li bor. Ikkita katakcha qo'yib, ikkinchisini unutish
uchun bitta kun yetardi. `can_spend_cash` esa inkassator BO'LMAGAN
xodimni yopish uchun qoladi (ombor mudiri, ta'minotchi).

Tekshiruv **serverda va BITTA joyda** (`modules/cash.js`, tomonlar
qo'yilgandan keyin): xodimning o'zi yozganida ham, kassir uning
sahifasidan yozganida ham pul baribir o'sha qo'ldan chiqadi, ya'ni
ikki yo'l ham shu qoidadan o'tadi. Ekranda tugma umuman chizilmaydi
va sababi yozilib turadi — tugmani topolmagan odam uni kassirdan
so'rab yurardi.

**Kassaga topshirish esa ochiq qoladi** — pastda, «Topshirish ikki
bosqich» bo'limida.

**★ BITTA HUJJAT, IKKI YO'NALISH** (zavod qarori, 2026-10;
`public/kassa-orderi.html`). Mijoz to'laganda pul KIRADI, ta'minotchiga
to'langanda CHIQADI — savol esa ikkalasida ham bitta: «bu `P26-0169`
qanday hujjat, qancha va kim bilan». Shuning uchun sahifa BITTA va
yo'nalishni `?kind=` aytadi: ikki nusxa yozilsa biri ertaga
ikkinchisidan orqada qolardi (`yukxati.js` bilan bir xil idiom va bir
xil sabab).

Ilgari sahifa faqat MIJOZNIKI edi (`kirim-orderi.html`) va ta'minotchi
lentasi ham o'shanga ulangan edi. So'rov esa
`from_kind = 'customer'` bilan qattiq bog'langan: ta'minotchining
to'lov raqami bosilganda ekranda **«Hujjat topilmadi»** chiqardi —
ya'ni «bu 3 850 dollar qayerdan chiqdi» degan savolga lenta javob
bermay qolardi. Ustiga ta'minot xodimida savdo huquqi yo'q va sahifa
unga umuman ochilmasdi.

Endi ikkita yo'l va **har biri o'z huquqida**:
`GET /api/sales/payment/:id` (savdo, yo'nalish va `ownOf` chegarasi
bilan) — kirim; `GET /api/purchasing/payment/:id`
(`purchasing.view`/`manage`) — chiqim. Sahifaning O'ZI to'rtala
huquqqa ochiq, lekin **chegara SERVERDA**: savdo xodimi
ta'minotchining hujjatini so'rasa 403 oladi — sahifani ochish huquqi
hujjatni ochish huquqi emas.

**Tomon IKKALA tarafda ham qidiriladi** (`to_kind` yoki `from_kind`):
lenta `v_cash_flow` dan o'qiydi va u har operatsiyani IKKI qator qilib
ochadi, ya'ni ta'minotchi beruvchi tomonda ham turishi mumkin
(qaytarib bergan pul). Bitta tomonni qattiq yozish o'sha qatorni yana
topilmas qilardi.

Chiqimda ikki qator QO'SHILADI va ikkalasi ham solishtirishda
so'raladi: **harajat moddasi** va **foyda-zarar oyi** — «bu to'lov
qayerga yozilgan». Zakaz qatori esa chizilmaydi: ta'minotchiga
to'lovning buyurtmasi yo'q. Imzo joylari ham almashadi
(«Topshirdi/Qabul qildi» → «Berdi/Oldi»).

**Mijoz balansi to'ldi**: `boshlang'ich qarz + chiqib ketgan mahsulot −
TO'LOVLAR`. Shu sababdan `v_customer_sales` va `v_customer_ledger`
**`sql/cash.sql` ga ko'chirildi** — ular endi `cash_ops` ni o'qiydi, u
esa migratsiyada eng oxirida yaratiladi. Eski joyida qolsa toza bazada
yo'q jadvalni izlab yiqilardi, ya'ni sayt ko'tarilmasdi.

---

## Ish haqi

**★ BITTA RO'YXAT, OYMA-OY: HISOBLANDI · TO'LANDI** (zavod qarori,
2026-10; `payroll_accruals`, `modules/payroll.js`, `/ish-haqi.html`).
Oylik kassadan chiqardi va kimga berilgani yozilardi (`staff_id`),
lekin QANCHA berilishi kerak edi degan raqam hech qayerda yo'q edi.
Endi har xodim bitta qatorda:

    boshiga + hisoblandi − to'landi = oxiriga

**Hisoblandi** — buxgalter oyma-oy yozadi (`payroll.manage`); qator
bosilsa so'm, dollar va izoh katagi ochiladi. Bo'sh — «yo'q», qatori
o'chadi. **«O'tgan oydan ko'chirish»** — oyliklar ko'pincha bir xil:
faqat shu oyda HALI YOZILMAGANLAR to'ladi, qo'lda tuzatilgani ustiga
yozilmaydi.

**To'landi KASSADAN o'qiladi**, alohida yozilmaydi: `staff_id` bilan
yozilgan har `ok` operatsiya (oylik, avans, sarmoya — xodimga berilgan
HAMMA pul), foyda-zarar oyi bo'yicha (`pl_month`, bo'lmasa to'lov
kuni). Ikkinchi nusxa bir kun kassadan ajralib ketardi. Qator ochilsa
o'sha oyning to'lov HUJJATLARI ko'rinadi. Kassada «Kimga — xodim»
tanlanmagan to'lov bu yerga TUSHMAYDI.

**So'm va dollar ALOHIDA, kurs yo'q**: so'mda hisoblangan oylik so'mda
to'lanadi, dollarga aylantirish kurs farqidan yolg'on qoldiq chiqarardi.
Oxiriga musbat — korxona qarzdor, manfiy (qizil) — ortiqcha berilgan.
Ishdan ketgan xodim hisobi yopilmaguncha ro'yxatda turadi.

Huquqi: ko'rish `payroll.view` (direktor `%.view` bilan oladi),
yozish `payroll.manage` (buxgalter, administrator).

**★ BOSHLANG'ICH QOLDIQ — BERILMAGAN OYLIK VA BERILGAN QARZ** (zavod
qarori, 2026-11; `workers.pay_open_*`, `PUT /api/payroll/opening`,
`POST /api/payroll/opening/import`). Tizimdan oldin ikki xil hisob
qolgan va ikkalasi BITTA ishorali maydonda, «oxiriga» bilan bir xil
tomon: musbat — korxona xodimga qarzdor (berilmagan oylik), manfiy —
xodim korxonaga qarzdor (berilgan qarz). So'm va dollar alohida.
«Oy boshiga» ning ICHIDA, sanasidan qat'i nazar (qarzdorlikdagi
`kind = 'opening'` bilan bir xil qoida); hisoblandiga tushmaydi.
Kassadagi `workers.opening_*` (qo'ldagi pul) BOSHQA narsa. Qator
ochilganda yoziladi, yozayotganda tomoni ostida chiqadi; fayldan:
F.I.SH · Berilmagan so'm · Berilmagan $ · Qarz so'm · Qarz $ · Sana —
qoldiq = berilmagan − qarz, bo'sh valyutaga tegilmaydi, topilmagan
xodim xato. Huquqi `payroll.manage`, audit `opening`.

**★ SANADAN SANAGACHA** (zavod qarori, 2026-11; `oraliq`,
`modules/payroll.js`; filtr ikki sana). To'liq oy tanlansa
(1-kundan oxirgi kungacha) — eskicha OY rejimi: to'landi foyda-zarar
oyi bo'yicha, hisoblash shu yerda yoziladi. Boshqa har qanday oraliq —
KUNLIK: to'landi kassadan berilgan KUN (`op_date`), ishbay ish kuni,
hisoblangan oylik o'z oyining 1-kuni bo'yicha; boshiga + hisoblandi −
to'landi = oxiriga saqlanadi. Kunlik rejimda hisoblash faqat
ko'rsatiladi (u OYGA yoziladi). `?month=` eskicha ishlaydi.

**★ TO'LOV O'Z OYINI YOPADI — KUNLIK REJIMDA HAM** (zavod qarori,
2026-11; `TOLOV_KUNI`). Oktabr oyligi noyabrda berilsa OKTABRNI yopadi:
kunlik rejimda u oktabrning OXIRGI kuniga, oldindan berilgan avans esa
o'z oyining 1-kuniga tushadi; oy ichida berilgani o'z kunida. Ilgari
kunlik rejim to'lovni faqat berilgan kun bo'yicha olardi va «1–30
noyabr» bilan «1–15 noyabr» da bir xil 1-noyabrning «boshiga» si har
xil chiqardi. Endi boshiga oxirgi sanaga qaramaydi va oy rejimi bilan
AYNAN teng (test solishtiradi).

**★ TSEX BOSHLIG'I O'Z ODAMLARINI KO'RADI** (`payroll.shop`, zavod
qarori 2026-11). `tsex_usta` da «Ish haqi» sahifasi ochiq, lekin FAQAT
o'z tsexining xodimlari — rolning tsexi va **qo'shimcha tsexlari**
(`scope_shop_ids`; zavod qarori, 2026-11: boshliq ikki tsexni birga
yuritsa ikkalasining odamlari ham uniki — lak + korpus) va xodimning tsexi (`workers.shop_id`, bo'sh bo'lsa
bo'limining tsexi). Hisoblandi, ishbay va to'landi hujjatlari bilan,
faqat O'QISH: yozish `payroll.manage` da qoladi. Doirasi yo'q
boshliqqa hech kim ko'rinmaydi. Chegara SERVERDA (`tsexlar`,
`modules/payroll.js`) — boshqa tsexning xodimi so'ralsa 403.
Sahifaning O'Z kirish tekshiruvi ham (`App.start`, `ish-haqi.html`)
shu huquqni oladi — menyu bilan API ochiq bo'lib, sahifa «Ruxsat yo'q»
deb turgan edi: huquq MENYUDA, API da va SAHIFADA — uch joyda yoziladi.

**★ TSEX BOSHLIG'I O'Z TSEXIGA HISOBLAYDI — BELGI BILAN** (zavod
qarori, 2026-11; `workers.payroll_accrue`, sessiyada `payroll.accrue`,
`erp/auth.js`). Stul tsexida oylikni boshliqning o'zi hisoblaydi. Rol
buni ajrata olmaydi — belgi XODIMDA (Xodimlar sahifasi, «Ish haqi — o'z
tsexiga hisoblaydi», standarti `false`; kodga ism yozilmaydi, 4-qoida).
Faqat `payroll.shop` bor boshliqqa beriladi. Ochiladigani FAQAT
«Hisoblandi» (`PUT /accrual`, `can_accrue`), doira ko'rishdagi bilan
BITTA (`tsexlar`) — boshqa tsexning xodimi 403. Boshlang'ich qoldiq,
fayldan yuklash va «o'tgan oydan ko'chirish» `payroll.manage` da
qoladi. Audit `accrual` — kim yozgani.

**★ ISHBAY — BO'LIMDAN O'TGANDA O'ZI HISOBLANADI** (zavod qarori,
2026-11; `sections.piece_rate`, `piece_work`, `sql/cash.sql`). Stul
tsexida ish DONA bilan to'lanadi, narx bir stul uchun, dollarda:

    Zborka karkas 3,8 · Shkurka karkas 2,2 · Astar sepish 1,3 ·
    Astar shkurka 2,2 · Lak karkas 2,6 · Qoplash 4

Narx BO'LIMDA (4-qoida), boshlang'ichi bir martalik (`migration_flags`:
`ishbay-stul`). Konver narxi bor bo'limdan OLDINGA o'tganda tsex
ekranida **«Kim bajardi?»** oynasi chiqadi (`code: 'ishbay'`, bo'lim
bo'yicha bitta savol, xom ashyo savoli bilan bir xil idiom) — ro'yxatda
o'sha bo'limga biriktirilgan xodimlar (`workers.section_id`); boshqa
bo'limning xodimi server rad etadi. Yozuv harakatga bog'langan
(`move_id`, `ON DELETE CASCADE`): o'tkazish orqaga qaytarilsa ishbay
ham o'chadi. Narx yozuv bilan qotadi.

**★ MODEL NARXI BO'LIMNIKIDAN USTUN** (zavod qarori, 2026-11;
`product_piece_rates`, `modules/ishbay.js`, Ma'lumotnomalar →
**«Ishbay narxlari»**, `/ishbay.html`). Onix stulning Zborkasi 3,8 $
emas, 2 $: model narxi qo'yilsa o'sha model uchun bo'lim narxi
o'rniga turadi, olib tashlansa bo'limniki qaytadi. Bo'lim narxi ham
shu sahifadan. Narx yozuv bilan qotadi, lekin **«hisoblanganlarni ham
qayta hisoblash»** belgisi bilan shu model + bo'limning ESKI yozuvlari
ham yangi narxga o'tadi — hisoblandi ish haqida o'zi o'zgaradi,
kassada berilgan pulga tegilmaydi; eski va yangi summa auditda
(`piece-rate`). Kodga model nomi yozilmaydi. Huquqi `production.manage`.

**★ TSEX BOSHLIG'I — T/M OMBORGA KIRGAN HAR DONADAN** (zavod qarori,
2026-11; `shops.head_worker_id`, `shops.head_piece_rate`,
`piece_work.kind = 'boshliq'`). Stul tsexining boshlig'i har stuldan
1,5 $ oladi — bo'limdan o'tganda emas, mahsulot T/M omborga QABUL
qilinganda (`acceptStock`, qisman qabulda — qabul qilingan dona). Kim
va qancha TSEXDA, «Ishbay narxlari» sahifasida (kodga ism yozilmaydi,
4-qoida). Ombor qabuli qaytarilsa yozuv o'chadi (`unit_id`). **«Shu
sanadan beri»** — boshliq qo'yilishidan oldin qabul qilinganlar ham
yoziladi, RAQAM bo'yicha allaqachon yozilgan dona ayirilib (ikki marta
yozilmaydi). Ish haqida «T/M omborga topshirildi» qatori, tannarxda
«Tsex boshlig'i» qatori; bo'lim ishbayining «bitta raqam — bir marta»
hisobiga aralashmaydi (`kind = 'bolim'`).

**Bitta raqam — bir marta**: orqaga qaytarish ishbay emas, va shu
bo'limda shu raqam uchun yozilgan dona raqamning umumiy donasidan
oshmaydi — qaytib kelgan bo'lak qayta o'tganda ikkinchi marta
to'lanmaydi. Doirasi yetmaydigan konverda savol berilmaydi (begona
bo'limning xodimlari ochilib qolmasin).

Ish haqi sahifasida ishbay «Hisoblandi, $» ga O'ZI qo'shiladi (ish
bajarilgan kunning oyi), qator ostida «shundan ishbay», ochilganda
bo'lim va mahsulot bo'yicha jadval. Jadval ostida **JAMI** — dona BO'LIM bo'yicha
(bitta stul Zborkadan ham, Qoplashdan ham o'tadi va qo'shilsa ikki
marta sanalardi), summa esa umumiy (`pieceJami`).

**★ XODIMGA PUL BERAYOTGANDA SHU OY UCHUN OLGANI KO'RINADI** (zavod
qarori, 2026-11; `GET /api/cash/staff-paid`, chiqim oynasidagi «Kimga —
xodim» ostida). Kassir Bahromga noyabr avansini berayotib u shu oy
uchun allaqachon nima olganini ko'radi: «Noyabr uchun berilgan 50 $ ·
hisoblangan 500 $ · qoldi 450 $» va to'lov hujjatlari. Oy —
formadagi foyda-zarar oyi. Shart ish haqi sahifasidagi «to'landi»
bilan AYNAN bir xil (`staff_id`, `ok`, `pl_month`, bo'lmasa to'lov
kuni) va test ikkalasini solishtiradi. Doira: kassa va ish haqi
huquqi bor odam — hamma xodim, tsex boshlig'i — faqat o'z tsexi
(403); ekranda huquq yetmasa yozuv jim turadi.

**★ BIRINCHI QATOR — UMUMIY HISOB** (zavod qarori, 2026-11;
`/staff-paid` dagi `balance`). Kassirning asosiy savoli shu oy emas,
butun hisob: «xodim korxonaga 3 000 $ qarzdor» yoki «korxona qarzdor».
Raqam ish haqi sahifasidagi «oxiriga» bilan AYNAN bir xil
(boshlang'ich qoldiq + tanlangan oygacha hisoblangan − to'langan),
test ikkalasini solishtiradi. Xodim qarzdor bo'lsa qizil, korxona
qarzdor bo'lsa qora. **Ekranda FAQAT shu** (zavod qarori): oy bo'yicha
berilgan va hujjatlar ro'yxati kassada kerak emas — ular ish haqi
sahifasida; server ularni baribir qaytaradi.

**★ TA'MINOTCHIGA PUL BERAYOTGANDA QARZI KO'RINADI** (zavod qarori,
2026-10; `/api/cash/refs` dagi `suppliers.balance`). Buyurtmada
mijozning balansi chiqqani bilan bir xil sabab: «unga qancha
qarzmiz». Ro'yxatda har nom yonida, tanlangach esa ostida —
summa yozilsa «to'lovdan keyin» ham. Manba `v_supplier_debt`,
ta'minot hisoboti bilan BITTA.

---

## Moliyaviy hisobotlar

Kassaga yozilgan harajat IKKI hisobotga boradi va ikkalasi bir xil
raqamni bermaydi — bermasligi ham kerak:

**Foyda-zarar** (`v_pl_month`, `/foyda-zarar.html`) — «qancha ishladik».
Tushum CHIQIB KETGAN mahsulotdan (`ship_on`), buyurtma yozilgan kundan
emas: buyurtma hali pul emas. Harajat esa HISOBOT OYI bo'yicha
(`pl_month`) — sentabrda to'langan avgust ijarasi avgust foydasini
kamaytiradi.

**Pul oqimi** (`v_cash_month`, `/pul-oqimi.html`) — «pul qayerda».
Sanasi TO'LOV kuni, kirimi esa sotuv emas, MIJOZDAN KELGAN PUL. Ichki
harakat hisobga olinmaydi: menejerdan kassaga topshirish ham, kassalar
aro ko'chirish ham pulni korxonadan chiqarmaydi — aks holda bitta to'lov
ikki marta kirim bo'lib ko'rinardi.

Shuning uchun «foyda bor, pul yo'q» degan holat aynan shu ikki hisobotni
yonma-yon qo'yganda ko'rinadi.

**★ DIVIDENT — XARAJAT EMAS, FOYDANI TAQSIMLASH** (zavod qarori,
2026-11; `expense_items.is_dividend`, `v_pl_month` dagi
`kind = 'dividend'`). U «Moliyaviy xarajatlar» ichida turardi va
foyda-zararda harajat bo'lib ayirilardi — foyda kam ko'rinardi,
holbuki divident foydaning O'ZIDAN beriladi. Endi:

    savdo − harajat = foyda
    foyda − divident = qoldiq

Oxirgi qator nomi **«Qoldiq»**, «taqsimlanmagan foyda» EMAS (zavod
qarori, 2026-11): ta'sischi bitta va foyda ulushlarga bo'linmaydi —
divident berilgandan keyin korxonada QOLGANI, xolos.

Kassada yozilishi o'zgarmadi (o'sha modda, o'sha oyna); faqat
hisobotdagi joyi boshqa. Harajatni o'qiydigan har joy
`kind = 'expense'` ni so'raydi, `<> 'income'` ni EMAS — aks holda
divident yana harajatga qo'shilib ketardi. Moliya panelida foyda
divident AYIRILMAGAN holda, ostida «divident N» yozuvi. Belgi
MODDADA, boshlang'ichi bir martalik (`migration_flags`:
`divident-foydadan`).

**★ TANNARX FOYDA-ZARARDA** (zavod qarori, 2026-11; `v_pl_month`
dagi `kind = 'cogs'`, view endi `sql/materials.sql` da):

    savdo − tannarx = yalpi foyda
    yalpi foyda − harajat = foyda
    foyda − divident = qoldiq

Tannarx — CHIQIB KETGAN mahsulotniki, savdo bilan bir xil o'qda
(`ship_on`), qaytgani qaytgan oyda ayiriladi. Tsexda va omborda
turgan mahsulotning sarfi hali tannarx emas — u zaxira. Ichida:
konverga yozilgan xom ashyo va FURNITURA sarfi (`material_moves`,
`to_kind = 'unit'`; bir donasi tannarx hisobotidagi bilan AYNAN bir
xil formula — raqamning hamma sarfi ÷ chiqqan dona), yuk xatiga
yozilgan furnitura (`to_kind = 'order'`, buyurtma chiqqan oyda) va
sotib olingan mahsulot (`buy_price`, matras). **Qator — SAVDO
TURKUMI** (mehmonxona · yotoqxona · stol · stul), material turkumi
emas (zavod qarori, 2026-11): savdo bilan yonma-yon o'qiladi va
furnitura alohida qator bo'lmaydi — mahsulotning o'z tannarxiga
qo'shiladi. **Ish haqi tannarxda EMAS** — u kassadagi oylik bo'lib
harajatda qoladi, ikki marta sanalmaydi.

**★ FURNITURA YUK XATIGA — XOM ASHYO MUDIRI YOZADI** (zavod qarori,
2026-11; `/furnitura.html`, `/api/materials/furn/*`). Tsexda konverga
qo'yilsa mahsulot sotilmaguncha furnitura pul bo'lib muzlardi. Mudir
«Mijozga chiqarilsin» dagi buyurtmani ochadi va HAR MAHSULOTIGA
(9083 penal, Milano sp) berilganini yozadi: `material_moves`,
`to_kind = 'order'`, `product_id` — qatorga emas, mahsulotga
(qatorlar «Qaytarib olish» dan keyin qayta yoziladi). Narx chiqish
paytida qotadi (`chiqishNarxi`), qoldiq to'sig'i (`yetarlimi`) bu
yerda ham. Chiqib ketganidan keyin bekor qilinmaydi.
**«Chiqib ketgan» tabi** (zavod qarori, 2026-11; `furn/orders?tab=shipped`):
navbat chiqarilgach bo'shaydi, «nima berdik» degan savol esa qoladi —
furniturasi yozilib chiqqan buyurtmalar chiqqan kuni bo'yicha, berilgan
material va soni bilan, sana filtri bilan; bosilsa o'sha oyna (faqat ko'rish).

**★ ESKI FURNITURA CHIQIMI — FAYLDAN, TANNARXGA OY BO'YICHA** (zavod
qarori, 2026-11; `POST /api/materials/furn/eski`, furnitura sahifasidagi
**«Eski chiqim (fayldan)»** tabi). 25.09–12.11 da furnitura ombordan
chiqqan, biriktirish esa yo'q edi: qoldiq kamaymagan, tannarxga
tushmagan. Zavod taqsimoti (birinchi varaq: «Mahsulot nomi» · oy
ustunlari SENTABR, OKTABR…) har oy × material bo'yicha Furnitura
omboridan `to_kind = 'cogs'` bo'lib chiqadi — sana oyning oxirgi kuni
(sarlavhadagi oraliq oxiri o'sha oyda bo'lsa — o'sha kun), narx
omborning o'rtacha kirim narxi. Mahsuloti noma'lum, shuning uchun
foyda-zararda turkumga bo'linmaydi — **«Furnitura (eski chiqim)»**
alohida tannarx qatori (`v_cogs_lines`, manba `furn_eski`; zavod
qarori). Normativ narxda furnitura YO'Q — ikki marta sanalmaydi.
Faqat administrator (`sales.fix`); avval tekshirib ko'rsatiladi,
topilmagan material bo'lsa saqlanmaydi; bir marta — qayta kiritish rad
etiladi; bekor qilish xom ashyo «Harakat» tabidan (`QOLDA`).
**Omborda bori ayiriladi va FAQAT O'SHA tannarxga** (zavod qarori,
2026-11): ombor minusga tushmaydi — har materialda qoldiqdan ko'p
ayirilmaydi (oylar tartibida), ayirilmagan qismi tannarxga ham
YOZILMAYDI; yetmaganlar tekshiruvda ro'yxat bo'lib chiqadi.
**«Qayta yozish»** (`?qayta=1`) avvalgi eski chiqim qatorlarini bekor
qilib (qoldiq qaytadi) shu fayl bilan qaytadan yozadi — bitta
tranzaksiyada.

**★ TSEX OMBORIDAN TANNARXGA** (zavod qarori, 2026-11;
`POST /api/materials/tsex-cogs`, xom ashyo qoldig'idagi **«↘ Tsex
omboridan tannarxga»**). Tsex omborlarida konverga biriktirilmagan
(sarfi yozilmagan) xom ashyo qolgan. Administrator (`sales.fix`)
material va sonini tanlaydi; har qator OYLARGA TENG bo'linadi
(standarti oktabr va noyabr, oyning oxirgi kuni) va `to_kind = 'cogs'`
bo'lib foyda-zararda alohida **«Xom ashyo (tsex ombori)»** qatori
(`v_cogs_lines`, manba `tsex_eski` — Furnitura omboridan bo'lsa
`furn_eski`). Narx — o'sha omborning o'rtachasi, qoldiqdan ko'p
chiqarilmaydi; bekor qilish xom ashyo «Harakat» tabidan (`QOLDA`).
**Qadoqlash ombori ham** (2026-11): u zavod ombori, tsexi
`owner_shop_id` da — oyna `shop_id` YOKI `owner_shop_id` bor qatorni
oladi (qoldiq javobida ikkalasi ham), server sharti bilan bir xil.
**Zavod omboridan ham, har oyga o'z soni** (zavod qarori, 2026-11;
tugma endi **«↘ Ombordan tannarxga»**): istalgan xom ashyo ombori
(Xom ashyo, MDF ham), oynada har material uchun Oktabr va Noyabr
ALOHIDA son (`by_month`; bo'lmasa eskicha teng). Jami qoldiqdan ko'p
emas. Zavod ombori foyda-zararda **«Xom ashyo (zavod ombori)»**
(manba `xom_eski`), tsex ombori o'z qatorida.

**★ DAVALCHA — XOM ASHYO BIZNIKI, ISH ISHLAB CHIQARUVCHINIKI** (zavod
qarori, 2026-11; `modules/davalcha.js`, `/davalcha.html`, Ta'minot →
**«Davalcha»**). Neksus Iso va TH01 tashqi ishlab chiqaruvchiga
beriladi, u kazirok qilib qaytaradi, unga faqat donabay ish haqi
to'lanadi. Xom ashyo **«Ishlab chiqaruvchida»** omboriga (`DAVAL`,
`warehouses.is_toll`) omborlar aro ko'chirish bilan boradi va
qaytadi — yozish ham, chiqarish ham **FAQAT administrator**
(`sales.fix`; ombor boshlig'iga berilmaydi). `is_toll` ombor zavod
omborlariga, kirimga va talabnoma manbasiga tushmaydi. Me'yor (1
donaga, kg) va ish haqi ($/dona) BAZADA (`toll_products`,
`toll_norms`), sahifadan yoziladi — **faqat administrator** (`sales.fix`;
qabul hujjati esa xom ashyo mudirida). **Qabul hujjati `DV26-0001`**:
me'yor bo'yicha DAVAL dan xom ashyo ayiriladi (`to_kind = 'toll'`;
yetmasa — kalitdan qat'i nazar — saqlanmaydi), kazirok tanlangan
omborga kiradi (`from_kind = 'toll'`), narxi = (xom ashyo + ish haqi)
÷ dona; ta'minotchi qarziga FAQAT ish haqi (`v_toll_receipts`,
`v_supplier_debt`, lentada «Ish haqi — DV…»). Qator narxi hujjat
bilan qotadi. Bekor qilinadi (sabab majburiy), kazirokdan berilgan
bo'lsa — yo'q.

**FURNITURASIZ CHIQMAYDI**: belgisi bor guruhning (`needs_hardware` —
sp, penal, kamod) har mahsulotiga furnitura yozilmaguncha `/ship`
rad etadi va mahsulot nomini yozadi. Shart BITTA joyda (`FURN_KERAK`,
`modules/materials.js`): ro'yxat, menyudagi navbat (xom ashyo mudiri,
`materials.manage`) va `/ship` shundan o'qiydi.

**Konver pasportida** (`/konver.html`, «Xom ashyo sarfi») chiqib
ketgan donaga furnitura O'ZI qo'shiladi: shu buyurtmada shu
mahsulotdan chiqqan donaga bo'linadi (`order_no` + `product_id`,
`sotilgan-narx` bilan bir xil bog'lanish). Faqat narx huquqida.
Tannarx hisoboti (`/tannarx.html`) hali faqat konver sarfini ko'radi.

**★ NORMATIV TANNARX — SARFI YOZILMAGAN KONVERGA** (zavod qarori,
2026-11; `products.std_cost`, `v_cogs_lines`, `sql/materials.sql`).
Oktyabrda chiqqan konverlarning ko'pi boshlang'ich qoldiqdan yoki sarf
yozila boshlashidan oldin yasalgan: tannarxi NOL bo'lib tushardi va
foyda yolg'on yuqori chiqardi. Endi har chiqqan konver qatori o'z
MANBASI bilan: `sarf` (haqiqiy) → `xarid` (`buy_price`) → `normativ`
(katalogdagi bir donaning normativ tannarxi) → `yoq`. **Sarf
normativdan ANCHA KAM bo'lsa ham normativ** (qisman yozilgan sarf):
chegara bazada — `app_settings.normativ_chegara`, foiz, standarti 90
(bir donaning sarfi normativning 90% idan kam bo'lsa). Normativ **Narxlar** sahifasida
(`sales.discount`), ostida «haqiqiy o'rtacha» — sarfi yozilgan
chiqqan konverlardan, raqam qo'yishga yordam. Foyda-zararda tannarx
ochilganda «shundan normativ tannarxdan» va qizil «tannarxi yo'q,
dona» qatorlari turadi (`/api/cash/pl` dagi `manba`). `v_cogs_lines`
**Ko'rish va qo'yish faqat direktor va administratorda** (`cost.std`,
zavod qarori 2026-11): qolganlarga Narxlardagi ustun, Excel ustuni va
foyda-zarardagi «shundan normativ» qatori kelmaydi — tekshiruv
SERVERDA. Foyda-zararning O'Z tannarx raqami esa hammaga bir xil.
`v_cogs_lines`
`v_material_flow` ga bog'liq, shuning uchun u o'sha view'dan OLDIN
CASCADE bilan tashlanadi va fayl oxirida qayta quriladi.

**★ MARJA FOIZDA** (zavod qarori, 2026-11; `/foyda-zarar.html`). Savdo
yaxshi oyda tannarx ham katta bo'ladi — dollardagi raqam o'zgarishni
ko'rsatmaydi, ULUSH esa ko'rsatadi. Foiz BITTA:

    Yalpi marja % = (savdo − tannarx) ÷ savdo × 100

Yalpi foyda ostida turadi; bosilsa TURI bo'yicha marja ochiladi
(yalpi foyda qatorining o'zi ham bosilsa turi bo'yicha ochiladi —
turkum savdosi − turkum tannarxi)
(mehmonxona · yotoqxona · stol · stul — har biri o'z savdosiga; savdo
ham, tannarx ham `v_pl_month` da turkum bo'yicha keladi). Boshqa foiz
qatori (tannarx %, harajat %, sof marja %) ataylab yo'q. «Jami» —
yig'indilar nisbati, oylik foizlarning o'rtachasi EMAS. Foyda
kartochkasi ostida ham, CSV da ham. Moliya paneliga qo'shilmadi.

**★ MAHSULOT BO'YICHA FOYDA** (zavod qarori, 2026-11;
`GET /api/cash/pl/products`, foyda-zarar ostidagi «Mahsulotlar
bo'yicha» kartochkasi). Turkum «nimadan qancha» deydi, direktorning
keyingi savoli — «qaysi MAHSULOTDAN»: foydasi yuqorisiga fokus,
foydasizini ro'yxatdan chiqarish. Har mahsulot: sotildi · savdo ·
tannarx · yalpi foyda · marja %, sarlavha bosilsa saralanadi,
standarti yalpi foyda bo'yicha. Turkum chiplari va qidiruv (nom,
turi); jadvaldagi turkum qatori (savdo, tannarx, yalpi, marja) bosilsa
shu turkum ochiladi. Manba `v_pl_month` bilan AYNAN bir xil (savdo
konverdan, qaytgani qaytgan oyda; tannarx `v_cogs_lines`), test
yig'indini turkum qatorlariga solishtiradi. Tannarxsiz donasi bor
mahsulot qizil izoh bilan — marjasi haqiqatdan yuqori.

**★ TA'MINOTCHIGA TO'LOV FOYDA-ZARARDAN CHIQDI** (`expense_items.in_pl`,
`migration_flags`: `taminot-pl-dan`). Material tannarx bo'lib keladi;
to'lov ham harajat bo'lib tursa bitta material ikki marta ayirilardi.
To'lov — qarzni yopish: pul oqimida, harajat ro'yxatida
(`v_expenses`) va ta'minotchi qarzida qoladi. Natijasi: sarf
yozilmagan oylarda foyda yuqori ko'rinadi — material konverga
yozilmasa tannarxga tushmaydi.

**★ MOLIYA PANELIDA TUSHUM USTUNI** (zavod qarori, 2026-10;
`/moliya-panel.html`, «Oylik natija», `/api/cash/dashboard` dagi
`oylar.pul`). Savdo bilan harajat yonida — kassaga MIJOZDAN kelgan pul,
to'lov kuni bo'yicha. Shart savdo KPI sidagi pul tushumi bilan BITTA
(`zavodTushumi`): `from_kind = 'customer'`, `status = 'ok'`. Foydaga
ta'sir qilmaydi — foyda savdodan; tushum bilan savdo farqi mijozlar
qarziga tushadi. Test har oyni `cash_ops` ga solishtiradi.

**Sof aylanma kapital** (`/aylanma-kapital.html`,
`GET /api/cash/working-capital`) — uchinchi savol: «qo'limizda nima
qoldi». Foyda-zarar «qancha ishladik», pul oqimi «pul qayerda» deydi,
bu esa korxonaning AYLANMA mablag'i: aktivdan majburiyat ayirilgani.
Foyda bo'lishi, lekin uning hammasi mijozning qarzida yotishi mumkin —
buni faqat shu hisobot ko'rsatadi.

**Ustun — SANA HOLATI, oy emas**: balans oraliqning emas, kunning
suratini oladi. Oyiga ikkita nuqta — **15-sana va oyning oxirgi kuni**
(zavod qarori). Kelajakdagi sana ustun bo'lmaydi: u bugungi holatni
boshqa kun deb yozib qo'yardi.

    AKTIV   T/M ombor · ishlab chiqarishda · xom ashyo · kassa va bank ·
            xodimlar qo'lida · mijozlarning qarzi · ta'minotchiga avans
    PASSIV  ta'minotchilarga qarz · mijozlardan avans
    SOF     aktiv − passiv

Har raqam O'SHA KUN holatiga hisoblanadi: kassa — boshlang'ich qoldiq
(sanasi kelgan bo'lsa) va o'sha kungacha bo'lgan harakat; ombor —
o'sha kuni javonda turgani (`fg_on <= kun` va chiqib ketgani keyin);
qarzlar — lentadagi saldo. **Xodim qo'lidagi pul AKTIV**: u
korxonaning puli, shunchaki javonda emas.

**Ishlab chiqarishdagi mahsulot ham aktiv** — tugallanmagan ishlab
chiqarish: zaxira xom ashyodan tayyor mahsulotgacha uchta holatda
turadi va o'rtadagisi ham korxonaniki. Qiymati — SOTUV narxi × soni:
boshlangan, lekin o'sha kuni hali omborga tushmagan konverlar. Narx
konverning o'zidan (`unit_price`), u bo'lmasa katalogdagi optom
narxdan olinadi (pastda, «★ NARXSIZ KONVER»).

**★ QATORI BOSILSA TURKUM KESIMI** (zavod qarori, 2026-10;
`wip_turkum`): mehmonxona to'plami, yotoqxona (sp) to'plami, stol va
stul alohida — savdo va foyda-zarar bilan bir xil kesim. Bosilmasa
jami summa turadi. Shart `wip` bilan AYNAN bir xil va test
turkumlar yig'indisini qatorning o'ziga solishtiradi.

**★ XOM ASHYO QATORI HISOBLANADI** (zavod qarori, 2026-10). Ilgari
u nol turardi (moduli yozilmagan edi). Endi o'sha kuni zavod va tsex
omborlarida turgan material × o'sha kungacha bo'lgan O'RTACHA kirim
narxi — `v_material_stock.amount` bilan BITTA formula, faqat sanaga
qisilgan. Narxsiz kirim o'rtachaga qo'shilmaydi, minus qoldiq minus
bo'lib qoladi (xato belgisi). Test raqamni ombor qoldig'ining
qiymatiga solishtiradi.

**Tannarx hali yo'q**, shuning uchun tayyor mahsulot ham, ishlab
chiqarishdagi ham SOTUV narxida sanalgan — ikkala raqam ham yuqori
chegara, ichida foyda ham turibdi. Sahifa buni o'zi aytib turadi. Xom
ashyo hisobi yozilgach tannarx shakllanadi va bu ikki qator o'zi
to'g'rilanadi; sahifa o'zgarmaydi.

**★ NARXSIZ KONVER — KATALOGDAGI OPTOM NARX BILAN** (zavod qarori,
2026-10). Konverga narx odatda CHIQARISHDA yoziladi (yuk xatidan),
ya'ni omborda va tsexda turgan mahsulotning ko'pida `unit_price` bo'sh
va u nol bo'lib qo'shilardi — T/M ombor qatori haqiqatdan ancha kam
chiqardi. Endi tartib: konverning o'z narxi → mahsulotning
`products.price_opt` → nol. Ikkalasi ham yo'q konverlar SONI
(`fg_narxsiz`, `wip_narxsiz`) katak ostida qizil yoziladi: raqamning
o'zi yolg'on emas, tushuntirilmagani yolg'on bo'lardi. Turkum kesimi
ham shu narxdan, ya'ni yig'indisi «Ishlab chiqarishda» ga teng qoladi.

**Ustun — OY.** Direktorning savoli «qaysi oyda nima bo'ldi»: bitta
yig'indi raqam unga javob bermaydi, oylar yonma-yon turgandagina o'sish
ham, sakrash ham ko'rinadi. Oylar ORALIQdan chiqadi, ma'lumotdan emas —
harajati yo'q oy ham bo'sh ustun bo'lib tursin: bo'sh ustun javob, yo'q
ustun esa savol. Guruh qatori bosilsa ostidan moddalari chiqadi. Manfiy
raqam qizil.

**Tannarx yo'q** — xom ashyo hisobi hali yozilmagan, shuning uchun bu
«yalpi foyda» emas: tushumdan zavodning PUL harajatlari ayirilgani.
Sahifa buni o'zi aytib turadi, aks holda raqam boshqa narsa deb
o'qilardi.

Huquqi `cash.view` / `cash.manage`: pul hisoboti buxgalter va
rahbariyatniki. Shu sababdan «Hisobotlar» moduli endi ikki huquqdan
birini oladi — ishlab chiqarish hisobotlari `production.reports` da
qolaveradi.

---

## Savdo paneli — shu oy, KPI rejasiga nisbatan

**★ «REJA QANCHA, QANCHASI CHIQDI, QANCHASI ZAVODDA»** (zavod qarori,
2026-10; `/api/sales/dashboard` dagi `turkum`, `/savdo-panel.html`).
Kesim — TURKUM (mehmonxona · yotoqxona · stol · stul), guruh emas:
KPI rejasi turkumga qo'yiladi va penal bilan kamod BITTA reja. Har
turkum — kartochka: katta raqam **bajarildi %** (chiqdi ÷ reja),
chiziqda to'q qismi chiqdi, chiziqli qismi zavodda, qora belgi reja;
ostida reja va chiqdi — SON va DOLLAR (zavod qarori, 2026-11: turkumning dollar rejasi
faqat menejer varaqlarida bo'lingan turardi), zavodda — faqat SON, va **chiqsa %**
((chiqdi + zavodda) ÷ reja). Tepada JAMI — dollarda (SEGMENT rejasi),
chunki dona bilan komplekt qo'shilmaydi.

**Reja** — joriy oyda BARCHA menejerlarga qo'yilgan DONA/SEGMENT
rejalari yig'indisi; doirasi bor menejerda faqat o'ziniki. Ishdan
ketgan xodimning rejasi sanalmaydi. **★ BOSHLIQNING REJASI HAM
SANALADI — dona ham, dollar ham** (zavod qarori, 2026-11): savdo
bo'lim boshlig'i (`kpi_bonus_tushum`) eksportni o'zi yuritadi va
uning turkum rejasi menejerlarnikiga kirmaydi. Ilgari dollar rejasi
tashlab yuborilardi va eksport rejasi jamidan tushib qolardi. Uning
PUL TUSHUMI rejasi esa alohida kartochkada, jamiga qo'shilmaydi.
**Chiqdi** — KPI fakti bilan bir xil qoida (`v_sales_kpi_fact`):
chiqib ketgan KONVER, qabul qilingan qaytarish ayirilgan, dona faqat
`kpi_dona` guruhda (matras emas). Menejerlar faktini qo'shib
bo'lmaydi — ikki menejerli mijoz ikki marta sanalardi — shuning
uchun konverning o'zidan, bir marta. **Zavodda** — «Zavodda turibdi»
kartochkasi bilan bir xil shart; buyurtmadagi SUMMA ekranda yo'q,
faqat jami «chiqsa %» ga kiradi — yonida o'sha summa ham (chiqdi +
zavodda, dollarda; zavod qarori, 2026-11). Oraliq filtriga bog'liq emas.

**★ «ZAVODDA» — FAQAT SHU OYDA CHIQADIGANI** (zavod qarori, 2026-11;
`zav`, `zr`): chiqish sanasi (`due_on`) keyingi oyga qo'yilgan buyurtma
bu oyning «Zavodda» va «Chiqsa» siga kirmaydi — dekabrda chiqadigani
noyabr rejasini yolg'on bajarardi. Sanasi o'tib ketgani va sanasizi
qoladi (ular hozir chiqishi kerak). «Zavodda turibdi» kartochkasi
(bugungi holat) o'zgarmadi.
**Keyingi oyga o'tgani ALOHIDA summa bo'lib turadi** (`kel`,
`keyingi_qty`/`keyingi_amount`): har kartochkada «Keyingi oyga» qatori
(soni · $, faqat bo'lsa) va jami satrida summasi. «Chiqsa» ga
qo'shilmaydi. Test: zavodda + keyingi oyga = hamma ochiq buyurtma.

**★ «ZAVODDA» BOSILSA — QAYSI BUYURTMALAR** (zavod qarori, 2026-11;
`turkumKpi` dagi `zavodda_list`, `Panel.kpiTurkum`). Kartochkadagi
raqam bosilsa ostida buyurtmalar ochiladi: zakaz (bosilsa
`/buyurtmalar.html?id=` buyurtmani ochadi), mijoz, mahsulot · turi ·
soni, holat va chiqish sanasi. Shart `zav` bilan AYNAN bir xil va
test dona yig'indisini (`kpi_dona`) kartochka raqamiga solishtiradi;
matras ro'yxatda turadi, lekin «dona sanalmaydi» deb yoziladi.

**★ PUL TUSHUMI — BESHINCHI KARTOCHKA** (zavod qarori, 2026-10;
`/api/sales/dashboard` dagi `tushum`). «KPI bonusi tushgan puldan»
belgili xodimning rejasi kassaga KELGAN pulga qo'yiladi va turkum
jamiga qo'shilmaydi (yuqorida) — shuning uchun alohida kartochka:
reja, **tushdi** (shu oy barcha mijozdan kassaga kelgan pul),
**kutilmoqda** (pul kirim sanasi shu oyning qolgan kunlariga qo'yilgan
buyurtmalar) va **tushsa %**. Fakt va kutilmoqda KPI varag'i bilan
BITTA joydan (`zavodTushumi`, `kutilganPuli`, `modules/sales.js`).
Rejasi yo'q oyda va doirasi bor menejerda chizilmaydi — u butun
zavodning puli.

**★ «CHIQIB KETDI» KARTOCHKASIDAN QAYTARISH AYIRILADI** (zavod qarori,
2026-10; `kpi.qaytdi`). Kartochka buyurtma summasini, KPI bloki esa
qaytganini ayirib turardi — ekranda bitta savolga ikki javob (284 341 va
283 691, farqi R26-0001). Endi ikkalasi ham ayiradi: oraliqda QABUL
qilingan qaytarish, hujjatdagi narx bilan; ostida «qaytarish −650 $
ayirilgan» yoziladi.

**★ TURKUM ICHIDA — QAYSI MAHSULOTDAN NECHTA** (zavod qarori,
2026-10; `/api/sales/dashboard` dagi `mahsulotlar`). KPI kartochkasi
ostida turkum tablari (chip) va jadval: mahsulot · turi · chiqdi ·
summa · zavodda. Qoida va doira kartochka bilan AYNAN bir xil, test
yig'indini kartochkaga solishtiradi (dona — faqat `kpi_dona`).
**Nol qator ham turadi**: so'rov MAHSULOTDAN boshlanadi (LEFT JOIN),
xira bo'lib — «nima sotilmayapti» ham savol.

**★ ZERKALO — KIM NIMA OLDI** (zavod qarori, 2026-10;
`/api/sales/dashboard` dagi `kimNima`). Mahsulot jadvalida qator
bosilsa ostida u QAYSI MIJOZLARGA chiqqani, pastdagi «Shu oy — mijoz
bo'yicha» kartochkasida mijoz bosilsa u NIMALARNI olgani (turkum
chiplari va qidiruv bilan). Ikki tomon BITTA qatorlar to'plamidan
(mijoz × mahsulot), qoida `mahsulotlar` bilan aynan bir xil — shu oy,
qaytarish ayirilgan, o'sha doira; test har mahsulot bo'yicha
yig'indini solishtiradi.

**★ MIJOZLAR — O'TGAN OY BILAN** (zavod qarori, 2026-11;
`GET /api/sales/customers/compare?mon=`, savdo panelidagi kartochka).
Savol: kimning savdosi o'sdi, kimniki tushdi. Har mijoz: o'tgan oy ·
shu oy · farq ($ va %), filtr — o'sgan · tushgan · yangi · to'xtagan,
standart saralash farq bo'yicha (eng ko'p tushgani tepada — qo'ng'iroq
ro'yxati). Savdo KPI bilan bir xil qoida: chiqib ketgan konver minus
qabul qilingan qaytarish. **Oy tugamagan bo'lsa TENG KUNLAR**
(1–10 dekabr ↔ 1–10 noyabr, o'tgan oy qisqa bo'lsa uning oxirigacha),
butun o'tgan oy alohida ustunda — aks holda oy boshida har mijoz
«tushgan» ko'rinardi. Doira dashboard bilan bir xil. Test «shu oy»
ustunini mustaqil SQL bilan solishtiradi.
Ustun nomlari OY NOMI bilan («Oktabr 1–30» · «Noyabr 1–30» · «Oktabr
jami»; to'liq oyda faqat nomi) — «o'tgan oy / shu oy» qaysi oy ekanini
aytmasdi.
**To'liq oy tanlansa o'tgan oy ham TO'LIQ** (2026-12): teng kunlar faqat
tugamagan oyda — noyabr (30 kun) oktabrni 1–30 ga qisqartirmaydi.

**★ KPI SAHIFASIDA HAM — TANLANGAN OY BO'YICHA** (zavod qarori,
2026-11; `GET /api/sales/kpi/umumiy?mon=`, `/savdo-kpi.html`). Shu blok
KPI varag'ining tepasida, «Oy» filtriga ergashadi. So'rov BITTA joyda
(`turkumKpi`, `tushumKpi`, `modules/sales.js`), chizish ham bitta
(`Panel.kpiTurkum`, `public/panel.js`; CSS `style.css` da) — panel
joriy oyni, KPI sahifasi tanlanganini so'raydi; test joriy oyda ikkalasini
solishtiradi. «Chiqdi» oyning ICHIDA (`ship_on < oy + 1 oy`, mahsulot
va «kim nima» jadvallarida ham); **«Zavodda» va «Chiqsa» faqat JORIY
oyda** — ular bugungi holat, o'tgan oyning savoli emas.

**★ FAQAT DOLLAR REJASI BO'LSA — FOIZ DOLLARDAN** (zavod qarori,
2026-12; `pulda`, `Panel.kpiTurkum`). Maxsus buyurtmaga dona rejasi
qo'yilmaydi (turlari har xil, konver bitta) — reja faqat summada.
Bajarildi va «Chiqsa» foizi faqat donadan hisoblanardi va kartochka
«reja qo'yilmagan» deb turardi. Endi dona rejasi yo'q, dollar rejasi
bor turkumda: bajarildi = chiqdi $ ÷ reja $, chiqsa = (chiqdi $ +
zavodda $) ÷ reja $, chiziq ham dollarda; yonida «· $» belgisi.

**★ JAMI IKKI QATOR: ASOSIY VA MAXSUS** (zavod qarori, 2026-12;
`jamiQator`, `Panel.kpiTurkum`). Tepadagi jami bitta edi va maxsus
buyurtmaning rejasi (150 000 $) to'rt turkumning rejasiga qo'shilib,
ikkalasining bajarilishi ham ko'rinmay qolardi. Endi ikki qator,
har biri o'z chizig'i bilan: **«Asosiy to'plamlar»** (mehmonxona ·
yotoqxona · stol · stul) va **«Maxsus buyurtma»** (turkum kodi
`MAXSUS`). Maxsus turkumi bo'lmasa — eskicha bitta qator.

**★ MAVJUD MAHSULOT — TURI BO'YICHA** (zavod qarori, 2026-12;
`GET /api/sales/mavjud`, `/mavjud.html`, Savdo → «Mavjud mahsulot»).
Menejerning savoli: «SP dan nechta bor, nechtasi band, qolgani qachon
omborga tushadi va qancha pul turibdi» — ilgari Excel'da qo'lda
yig'ilardi. Har konver (bo'lak) bitta qator: T/M omborda turgani
(tepada) va ishlab chiqarishda yurgani (T/M omborga tushish kuni
bo'yicha). Ustunlar: qayerda (T/M yoki bo'lim) · soni · bronda ·
sotuvga (soni − bronda) · T/M omborga (`v_unit_register.fg_on` —
jurnal bilan bitta manba, kechikkani qizil, zahira «zahira») · narx ·
summa (narx × soni). Narx — konverniki → `price_opt` (aylanma kapital
bilan bir xil tartib); narxsizi soni bilan qizil. **Vitrina YO'Q** —
savdoga chiqmaydi. Tur chiplari va qidiruv; soni o'lchov birligi
bo'yicha. Huquqi savdo va `production.reports`. Test jami soni va
bronni mustaqil SQL ga solishtiradi.
**Bir nechta tur birga** (zavod qarori, 2026-12): chip bosilsa
tanlovga qo'shiladi/olib tashlanadi, «Hammasi» tozalaydi; filtr
KLIENTDA, tanlov eslab qolinadi. API `?group_id=1,2` ni ham oladi.

Birinchi ikki urinish (guruh bo'yicha jadval, keyin ikki chiziqli
grafik) zavodga yoqmadi: savol «nechta sotdik» emas, «reja qanchaga
bajariladi» edi.

---

## Savdo turkumi va KPI

**★ TURKUM — GURUHNING USTIDAGI QAVAT** (`sales_categories`,
`product_groups.sales_category`, `sql/catalog-groups.sql`; zavod
qarori 2026-10). Ishlab chiqarish mahsulotni GURUH bilan yuritadi
(penal, kamod, sp, stol, stul) — marshrut, raqamning harfi va o'lchov
birligi o'sha yerda. Savdo esa boshqa kesimda gapiradi:

    MEHMON   Mehmonxona to'plami    penal · kamod
    YOTOQ    Yotoqxona to'plami     sp · matras
    STOL     Stol                   stol
    STUL     Stul                   stul

Ikkisini bitta ustunga sig'dirib bo'lmaydi: penal va kamod ishlab
chiqarishda IKKI guruh (marshruti va raqami boshqa), savdoda esa
BITTA javob — mehmonxona to'plami. Shuning uchun turkum alohida
qavat: ishlab chiqarish o'z guruhini yuritaveradi, savdo, KPI va
foyda-zarar esa turkum bo'yicha o'qiydi. Yangi guruh qo'shilganda u
bitta katakdan biriktiriladi, kodga tegilmaydi (4-qoida).

**Alohida JADVAL, matn ustuni emas**: bo'sh katakka qo'lda yozilsa
«Mehmonxona» va «mehmonxona » ikkita turkum bo'lib, hisobot jimgina
ikkiga bo'linardi (rang va mato bilan bir xil qoida — faqat boridan).

**★ MATRAS YOTOQXONA TO'PLAMIGA KIRADI** (zavod qarori, 2026-10;
ilgari mehmonxona edi — `migration_flags`: `matras-yotoq`). KPI da
uning SUMMASI turkum savdosiga qo'shiladi, DONASI esa yo'q: matras
to'plam emas va «nechta to'plam sotildi» degan savolga qo'shilsa
bitta to'plam ikki marta sanalardi (`product_groups.kpi_dona`, guruhda
— 4-qoida). Uning qatori
`sql/warehouse.sql` da — guruhning O'ZI o'sha faylda yaratilgani
uchun. Avval u `catalog-groups.sql` dagi bir martalik bayroqqa
qo'shilgan edi va ishlayotgan baza ustida to'g'ri ishladi, TOZA
bazada esa `MATRAS` o'sha paytda hali yo'q edi — turkumi bo'sh qolib
ketdi va hisobotda «Turkumsiz» bo'lib turdi. Shuning uchun u DOIMIY
qoida bo'lib yozildi (`WHERE sales_category IS NULL`): bayroq
O'TMISHDAGI ma'lumotni tuzatadi, keyin yaratiladigan qatorga tegishli
qoidani esa yo'q (oylik doirasi va PIN izi bilan bir xil idiom).
Tutgan narsa — migratsiya marosimi: toza baza ustida uch marta.

**Foyda-zararda savdo qatori turkumga bo'linadi** (`v_pl_month`,
`/foyda-zarar.html`): qator bosilsa ostidan to'rtta turkum chiqadi,
CSV ga ham shu tushadi. Turkum GURUHDAN o'qiladi, mahsulotdan emas —
bitta nom ikki guruhda uchraydi va mahsulot bo'yicha yozilsa ro'yxat
har safar yangi qator bilan o'sib borardi.

**★ «TUSHUM» EMAS, «SAVDO»** (zavod qarori, 2026-10). Chiqib ketgan
mahsulot summasi uchta ekranda «Tushum» deb turardi (foyda-zarar,
moliya paneli, KPI) va bu nom NOTO'G'RI edi: tushum — kassaga KELGAN
pul, bu esa mijozga BERILGAN mahsulot. Ikkalasi bir xil raqam emas va
«foyda bor, pul yo'q» degan holat aynan shu farqdan chiqadi; bitta
so'z ikkisini atagach pul oqimi hisoboti o'z ma'nosini yo'qotardi.

Ekrandagi NOM o'zgardi, kod esa emas: KPI ko'rsatkichining kodi
`tushum` bo'lib qolaveradi — u `kpi_targets.metric` da SAQLANGAN va
o'zgartirilsa zavod qo'ygan rejalar o'z ko'rsatkichini topmay qolardi.

---

**★ SAVDO XODIMINING KPI SI — TURKUM BO'YICHA SUMMA VA DONA,
OG'IRLIKSIZ** (zavod qarori, 2026-10; `sql/sales-kpi.sql`,
`public/savdo-kpi.html`). Savdo xodimlari ko'paydi va reja endi har
TURKUM (mehmonxona · yotoqxona · stol · stul) uchun ikki raqam bilan
qo'yiladi: **qancha dollarlik** (`SEGMENT`) va **nechta dona**
(`DONA`). Ilgari uchta ko'rsatkich og'irlik bilan qo'shilardi
(Tushum 0,70 · AKB 0,15 · Segment 0,15) — Tushum va AKB ko'rsatkich
sifatida o'chirildi (`migration_flags`: `kpi-ogirliksiz`), og'irlik
ham.

    UMUMIY KPI  =  rejasi bor turkumlar fakti ÷ ularning rejasi

**Dona umumiy foizga KIRMAYDI**: stul DONA, penal KOMPLEKT va
ularni qo'shib bo'lmaydi (ombor qoldig'i bilan bir xil qoida) — u
har turkumda o'z bajarilishi bilan turadi.

**Fakt — chiqib ketgan mahsulot, mijozdan qaytgani AYIRILGAN**:
qaytarish QAYTGAN oyda, faqat qabul qilingani, hujjatda qotgan
sotilgan narx bilan (foyda-zarar bilan bir xil qoida).

**★ BONUS BAZASI XODIMDA** (`workers.kpi_bonus_tushum`, zavod
qarori 2026-10): menejerga **SAVDODAN** (rejasi bor turkumlar
bo'yicha chiqib ketgan mahsulot), belgilangan xodimga **TUSHGAN
PULDAN** (kassa). Standarti `false` — savdo. Belgi Xodimlar
sahifasida, «Savdo bo'lim boshlig'i» ostida. TUSHUM fakti shu sababdan
view'da qoladi, ko'rsatkich bo'lmasa ham.

**★ BELGILI XODIMDA ASOSIY KPI — PUL TUSHUMI** (zavod qarori,
2026-10). «KPI bonusi tushgan puldan» belgisi bor xodimga (savdo
bo'lim boshlig'i) reja oynasida qo'shimcha «Pul tushumi rejasi, $»
so'raladi; rejasi qo'yilsa UMUMIY KPI va bonus kassaga KELGAN puldan
hisoblanadi, turkum savdosi esa ma'lumot uchun qoladi. **Fakti —
BARCHA mijozlardan** kassaga kelgan pul (zavod qarori, 2026-10), faqat
o'ziga biriktirilganlardan emas: uning ishi butun zavodning pulini olib
kirish. Ko'rsatkich
(`TUSHUM`) bazada o'chiq turaveradi — u faqat belgili xodimniki va
server boshqasiga uning rejasini qabul qilmaydi.

**★ IKKI MENEJERLI MIJOZ** (`customers.manager2_id`, zavod qarori
2026-10). B2B mijozida ikki menejer ishlaydi: biri stol-stul,
ikkinchisi korpus. **Ikkalasi mijozni, butun qarzini va HAMMA
buyurtmasini ko'radi** — «Faqat o'zinikini» chegarasi bitta
funksiyadan o'tadi (`mijoz_meniki(cid, w)`, `sql/units.sql`) va
mijozning menejeri (birinchi ham, ikkinchi ham) o'z mijozining
buyurtmasini kim yozganidan qat'i nazar ko'radi.

KPI fakti ikkalasiga ham yoziladi (`v_sales_kpi_fact`, `kim` CTE),
lekin **umumiy foiz va bonus FAQAT REJASI BOR turkumdan**: stol-stul
menejeriga korpusga reja qo'yilmaydi, ya'ni korpus savdosi uning
foizini ko'tarmaydi. Qaysi turkum kimniki ekanini kodga yozish
shart emas — reja buni aytadi. Varaqda esa hamma turkum ko'rinadi.
Ikkinchi menejerni doirasi yo'q xodim qo'yadi (mijoz kartochkasi,
«2-menejer»); 09:00 dagi qarz xabari ikkalasiga ham boradi.

**★ REJANI FAQAT ADMINISTRATOR QO'YADI** (`sales.kpi`, zavod
qarori 2026-10). Direktor va savdo boshlig'idan olib tashlandi —
DOIMIY qoida (`DELETE` `core-seed.sql` da), bayroq emas. Ko'rish
o'zgarmadi: rahbariyat hammasini (`production.reports`), boshliq
o'zini va qo'l ostidagilarni (`sales_head_id`), menejer o'zini.

**Nomlar `sales_kpi_*` bilan boshlanadi, va bu ataylab**: loyihada
ALLAQACHON `kpi_targets` bor (`sql/cash.sql`, `modules/kpi.js`) va u
BOSHQA narsa — zavodning BO'LIM rejasi. Ikkalasi bitta nomda bo'lsa
migratsiya yiqilardi, ya'ni 1-qoida bo'yicha sayt umuman
ko'tarilmasdi.

**Fayl migratsiyada ENG OXIRIDA**: `v_sales_kpi_fact` kassani ham
(`cash_ops`) va savdo turkumini ham (`sales_categories`) o'qiydi.

**★ BOSHLIQ HAM O'Z MIJOZLARI BILAN O'LCHANADI** (zavod qarori,
2026-10 — ilgari uning fakti qo'l ostidagilarning yig'indisi edi).
Savdo bo'lim boshlig'ining o'z mijozlari bor; bo'lim yig'indisi uning
varag'ini butun bo'limning savdosi bilan to'ldirib, o'zi nima
qilgani ko'rinmay qolardi. Fakt endi HAMMAGA bir xil:
`customers.manager_id` yoki `manager2_id` (`v_sales_kpi_fact`, `kim`
CTE).

`workers.sales_head_id` KO'RISH uchun qoladi: boshliq qo'l
ostidagilarning varag'ini ochadi va varaqda ularning ismi yozilib
turadi. Belgi Xodimlar sahifasida, kodga na ism, na lavozim
(4-qoida). O'zini o'ziga boshliq qilib qo'yib bo'lmaydi (`CHECK`) va
ikki odamni bir-biriga ham (`modules/admin.js`).

**Reja qo'yish huquqi `sales.kpi`** — FAQAT administrator (yuqorida).
Tugma huquqi yo'q odamda umuman chizilmaydi, tekshiruv esa serverda.

**★ IKKI REJA VA IKKI SHKALA** (zavod qarori, 2026-11;
`sales_kpi_scale`, `YORDAM`, `sql/sales-kpi.sql`). Turkum menejeri
(korpus, stol-stul) o'z mijozlaridan tashqari showroom, SMM va eksport
savdosiga ham yordam beradi, shuning uchun turkumning umumiy rejasi
ikkiga bo'linadi: **o'ziniki** (`SEGMENT`) va **boshqa savdo**
(`YORDAM`, reja oynasidagi uchinchi ustun). Boshqa savdo fakti — shu
turkumda BUTUN zavod savdosi minus o'ziniki (qaytarish ayirilgan), ya'ni
bitta savdo ikki rejada sanalmaydi. Ikki reja ALOHIDA baholanadi va
bonus qo'shiladi; panel rejasiga `YORDAM` kirmaydi (u turkum rejasining
bo'lagi).

    bajarilish      savdodan    tushumdan
    < 50%           0           0
    50 – 74,99%     0,25%       0,4%
    75 – 99,99%     0,375%      0,6%
    100% va ortiq   0,5%        0,8%

Shkala BAZADA, baza bo'yicha (`savdo` / `tushum`); eski
`sales_kpi_bands` o'qilmaydi.

**Boshqa savdoning oy oxiriga taxminiysi** ham o'zinikidek: fakt +
jarayondagi buyurtmalar, jarayoni esa fakt bilan AYNAN bir xil ayirma —
turkumda butun zavodning yozilgan, hali chiqmagan buyurtmalari minus
o'zinikilar (`zavodJarayon`, faqat joriy oyda).

**★ MENEJER O'Z TURKUMINI BUTUNLIGICHA KO'RADI** (zavod qarori,
2026-11; `turkumKpi` dagi `kimga`, faqat `/kpi/umumiy`). KPI
sahifasidagi turkum kartochkalarida doirasi bor menejerga faqat
REJASI BOR turkumlar chiziladi (stol-stul menejeriga penal yo'q),
reja — butun zavodning shu turkumdagi rejasi (pastda),
chiqdi va «zavodda» esa shu turkumda BUTUN zavodniki — bosilsa
showroom, SMM va eksport buyurtmalari ham ochiladi. Rejasi umuman
yo'q bo'lsa hamma turkum. Savdo paneli o'zgarmadi.

**★ RAQAMLAR RAHBARIYATNIKIDEK** (zavod qarori, 2026-11). Menejer
kartochkasida reja ham BUTUN zavodning shu turkumdagi rejasi (SEGMENT
yig'indisi), ya'ni administrator ko'rgan kartochka bilan AYNAN bir xil
— farqi faqat qaysi turkumlar chizilgani (o'z rejasi bor, `meniki`).
**Pul tushumi kartochkasi menejerga chizilmaydi** — u rahbariyatniki.
Test reja raqamini admin javobiga solishtiradi.

**★ QISQARISH REJADAN, BELGIDAN EMAS** (zavod qarori, 2026-11): «Faqat
o'zinikini» belgisi bo'lmagan menejerda ham turkumlar REJASIDAN
qisqaradi (`kimga` — o'zi). Rahbariyat (`kpiHammasi`) butun zavodni
ko'radi.

Reja oynasida **reja qo'yilgan turkumlar tepada**, qolgani bitta
«+ boshqa turkumlar» qatoriga yig'iladi (`pSaralash`): korpus
menejeriga stol-stul qatori ortiqcha. Hech qaysisida reja yo'q bo'lsa
hammasi ochiq — qaysi turkum unikiligini oyna bilmaydi.

**★ REJANI TAHRIRLASH — HAR VARAQDA «✎ Tahrirlash»** (zavod qarori,
2026-11; `planYukla`, `public/savdo-kpi.html`). Oyna o'sha xodimning
mavjud rejasi bilan ochiladi va oynada xodim yoki oy almashsa reja
serverdan QAYTA o'qiladi. Ilgari kataklar faqat ochilishda, tepadagi
tanlovdan to'lardi: boshqa xodim tanlansa eski raqamlar qolar va
«Saqlash» uning rejasini jimgina almashtirardi (`POST /kpi` oyning
rejasini butunlay qayta yozadi).

**★ OY OXIRIGA TAXMINIY FAKT = FAKT + JARAYONDAGI BUYURTMALAR**
(zavod qarori, 2026-10; ilgari «prognoz» sur'atdan edi — fakt ÷ o'tgan
kunlar ulushi — va oy boshidagi bitta katta yuk uni o'n barobar
qilardi). Jarayondagi — yozilgan, hali chiqib ketmagan buyurtma
(`new`, `reserved`, `to_ship`), holat bo'yicha BO'LINMAYDI. Bog'lanish
fakt bilan bir xil: mijozning menejeri (1 va 2), turkum guruhdan, dona
`kpi_dona` bilan. Pul tushumida — `payment_on` shu oyning BUGUNDAN
keyingi kunlariga tushgan buyurtmalar (butun zavod). Faqat JORIY oyda;
o'tgan oyda taxminiy = fakt. Tepada «Oy oxiriga taxminiy» kartochkasi,
umumiy KPI bilan bir xil bazada (`taxminiy.foiz`).

Ekranda har xodim o'z varaqasi: turkum · summa (reja · fakt ·
bajarilish · bugungacha reja · indeks · oy oxiriga taxminiy fakt va %) · dona (reja · fakt
· bajarilish). Rang **Indeksda**, bajarilishda emas: bajarilish oyning
FAKTI, indeks esa «orqadamanmi» degan savolning javobi.

---

## Vazifalar — doska

**★ ISH TELEGRAM CHATIDA YO'QOLMASIN** (zavod qarori, 2026-10;
`sql/tasks.sql`, `modules/tasks.js`, `/vazifalar.html`). Har ish —
MAVZU (`T26-0001`): sarlavha, tafsilot, ijrochi, muddat, holat va ostida
izohlar. Doska Trello kabi: **Yangi · Jarayonda · Tekshiruvda ·
Bajarildi** (bekor qilingani ham saqlanadi). Bajarilgani doskada 30 kun
turadi.

**Hamma ko'radi, hamma ochadi, hamma izoh yozadi** — huquq yo'q, faqat
kirgan bo'lish kerak. O'zgartirish chegarasi SERVERDA: sarlavha,
ijrochi va muddat — ochgan odam yoki administrator (`admin.users`);
holat — ular va ijrochi; bekor qilish — faqat ochgan odam.

**Telegram** (har biri `notify.TURLAR` da, xodim o'chira oladi):
ijrochiga «sizga vazifa berildi»; izoh — ijrochi va ochgan odamga
(yozganning o'ziga emas); bajarildi — ochgan odamga. Kunlik jadvalda
(`TASK_AT`, 09:00): **muddatga 3 kun yoki kam qolganda IJROCHIGA**,
**muddat kuni (yoki o'tib ketgan) OCHGAN odamga va «Vazifa nazorati»
belgili rahbarlarga** — «bugun shu xodim bajarishi kerak edi, so'rang».
Har biri BIR MARTA va qaysi MUDDAT uchun ketgani saqlanadi
(`remind_for`, `due_sent_for`): muddat surilsa yana ketadi.

Belgi XODIMDA (`workers.task_watch`, Xodimlar sahifasi), standarti
`false` — 4-qoida. Menyuda navbat: menga berilgan `new`/`doing`
(`?mine=open` bilan bir xil shart, test solishtiradi).

**★ IJROCHI BIR NECHTA** (`task_assignees`, zavod qarori 2026-10). Ish
ko'pincha ikki-uch odamga tushadi va bitta katakka faqat bittasi
sig'ardi. Oynada «+ ijrochi» yana bitta katak qo'shadi. Har ijrochi
uni o'z ishi kabi ko'radi: «sizga vazifa berildi», «Menga» filtri,
menyudagi navbat, holatni surish, izoh va 3 kunlik eslatma —
HAMMASIGA; muddat kuni rahbarga ketadigan xabarda ismlarning hammasi
yoziladi. «Mening ishim» sharti BITTA joyda (`MENIKI`,
`modules/tasks.js`) va navbat uni takrorlaydi. `tasks.assignee_id`
o'chirilmadi — ro'yxatning BIRINCHISI bo'lib sinxron qoladi;
to'ldirish doimiy qoida (u har doim ro'yxatda turadi). Ro'yxat
o'zgarganda xabar faqat YANGI qo'shilganga ketadi.

**★ RASM — MAVZUDA HAM, IZOHDA HAM** (`task_files`, zavod qarori
2026-10). Telegramdagi gapning yarmi rasm. **BAZADA** saqlanadi
(`BYTEA`): Railway diski har deployda tozalanadi, zaxira esa bazani
oladi. Sahifa kichraytiradi (1600 px, JPEG, `kichrayt`), server faqat
rasm turini va 5 MB gacha qabul qiladi. Mavzuning O'ZIGA — ochgan odam
yoki administrator, izohga — o'sha izohni yozgan odam; olib tashlash —
qo'ygan odam yoki administrator. Izoh faqat rasmdan iborat bo'lishi
mumkin; Telegram xabarida «📷 N ta rasm» yoziladi. Token sarlavhada,
shuning uchun rasm `App.blob()` bilan olinadi, `<img src>` bilan emas.

**★ RASMNING O'ZI TELEGRAMGA HAM KETADI** (zavod qarori, 2026-10;
`notifications.task_file_id`). Har yuklangan rasm ALOHIDA navbat
qatori bo'ladi va `sendPhoto` bilan ketadi (matn — uning izohi). Kimga
— matnli xabar bilan bir xil: izoh rasmi ijrochilar va ochgan odamga,
mavzuning o'z rasmi ijrochilarga, yuklaganning o'ziga emas. Navbatga
rasmning HAVOLASI yoziladi, nusxasi emas; yuboruvchi uni faqat o'sha
qator uchun o'qiydi. Navbat id bo'yicha yuradi — rasm o'z matnidan
keyin keladi.

## Navbat — menyudagi belgi

**★ NAVBAT XODIMNI O'ZI TOPADI** (zavod qarori, 2026-09).

Xodim kun bo'yi bitta sahifada o'tirmaydi: direktor jurnalda, tsex
boshlig'i bo'limlar ekranida, ombor mudiri qoldiqda bo'ladi. Ilgari
navbatni BILISH uchun tegishli sahifani ochib ko'rishdan boshqa yo'l
yo'q edi — ertalab jo'natilgan konver kechgacha qabul qilinmay turardi
va buni hech kim sezmasdi.

Shuning uchun har bo'limning navbati MENYUDA raqam bo'lib turadi:
qaysi sahifada tursa ham ko'radi. Belgi IKKI joyda — bo'lim nomida va
sahifa havolasida (bo'lim yopiq bo'lsa ostki qator umuman chizilmaydi,
ya'ni faqat bo'lim belgisi ko'rinadi). Sahifa sarlavhasiga ham
yoziladi (`(3) ZELTA`): boshqa tabda turgan odam yorliqning O'ZIDAN
ko'radi. Bitta zanjir va faqat oyna ochiq turganda — buyurtmalardagi
`planTick` bilan bir xil qoida.

Navbatlar (`erp/modules/nav.js`, `GET /api/navbat`):

| Sahifa | Navbat | Kimga |
|---|---|---|
| `/sorovlar.html` | tasdiq kutayotgan konver so'rovi | `production.approve` |
| `/harakat.html` | tsexga jo'natilgan, qabul qilinmagan konver | tsex doirasi bor `production.entry` |
| `/harakat.html` | konverga tushgan YANGI buyurtma (`unit_bron_seen`) | o'sha |
| `/xomtasdiq.html` | T/M omborga jo'natilgan, xom ashyosi tasdiqlanmagan konver | `production.matcheck` (belgi) |
| `/omborlar.html` | omborga jo'natilgan, qabul qilinmagan konver (tasdiq kutayotgani sanalmaydi) | `warehouse.move`/`manage` |
| `/omborlar.html` | chiqarishni kutayotgan buyurtma (`to_ship`) | o'sha |
| `/omborlar.html` | vitrinadan qaytarish hujjati | T/M da `confirmed`, vitrinada `new` |
| `/buyurtmalar.html` | bronning hammasi omborga kelgan, lekin yuborilmagan buyurtma | `sales.manage` |
| `/kassalar.html` | topshirilgan, lekin qabul qilinmagan pul | `cash.manage` |
| `/furnitura.html` | chiqarishga berilgan, furniturasi yozilmagan buyurtma | `materials.manage` |

**★ NAVBAT — QILINADIGAN ISH, «YANGI YOZUV» EMAS.** Ro'yxatga raqam
qo'yish oson, lekin har kuni turadigan raqamga ko'z o'rganib qoladi va
keyin haqiqiy navbat o'sha to'da orasida ko'rinmay ketadi. Shuning
uchun faqat KIMDIR HARAKAT QILISHINI kutayotgan narsa sanaladi va
faqat O'SHA odamga: tasdiqlamaydigan xodimga so'rov navbati, ombor
mudiri bo'lmagan xodimga qabul navbati umuman chizilmaydi. Nol
qaytarish ham bo'lardi, lekin o'shanda menyuda hech qachon
yonmaydigan belgi turib qolardi.

Doira bu yerda ham CHEGARA: tsex boshlig'i o'z tsexiga jo'natilganini,
vitrina sotuvchisi o'z nuqtasining hujjatini, menejer o'z buyurtmasini
sanaydi (`scopeOf`, `whScope`, `channelsOf`, `ownOf`). Tsexga
topshirilgan konver FAQAT doirasi bor xodimga sanaladi: direktorga
butun zavodning topshirig'i hech qachon nolga tushmaydigan raqam
bo'lib turardi.

**Qaysi navbat kimniki ekani SERVERDA hal qilinadi.** `public/app.js`
(`navbatTick`) huquqni ham, doirani ham tekshirmaydi — u faqat
kelgan raqamni chizadi: ikki joyda yozilgan qoida bir kun bir-biridan
ajralib ketardi va ekranda ko'rinmaydigan sahifaning raqami turib
qolardi. Belgi AYNAN o'z joyiga tushishi uchun menyu havolalarida
`data-mod` va `data-page` turadi — manzildan ajratib olish ham mumkin
edi, lekin bir nechta modulda turgan sahifa `?m=` bilan keladi.

Bitta bo'limda bir nechta navbat bo'ladi (omborda uchta) — bo'lim
nomidagi raqam ularning YIG'INDISI, izohda esa har biri alohida
yoziladi: aks holda «5» degan raqam nimadan yig'ilganini ochib
ko'rmasdan bilib bo'lmasdi.

**★ RAQAM RO'YXAT BILAN BIR XIL BO'LISHI SHART.** Har navbat o'z
sahifasidagi ro'yxatning SHARTINI takrorlaydi — ikkinchi marta
yozilgan shart bir kun ro'yxatdan ajralib ketardi: menyuda «3» turib,
sahifada ikkitasi ko'rinardi. Shuning uchun har navbat uchun test bor
va u raqamni ro'yxatning UZUNLIGI bilan solishtiradi
(`test/flow.test.js`).

Modul `erp/server.js` da ham, `erp/test/helper.js` da ham ulanadi:
test o'z ilovasini o'zi quradi.

## Kunlik xabarlar — Telegram

Menyudagi navbat belgisi sayt OCHIQ bo'lganda ko'rinadi, cho'ntakda esa
telefon turadi. Shuning uchun har kuni belgilangan vaqtda xabar
yuboriladi — va u navbat emas, HISOBOT: «bugun nima bo'ldi» degan
savolga javob.

**★ KUNLIK ISHLAR BITTA JADVALDA** (`KUNLIK`, `erp/server.js`; zavod
qarori 2026-09). Ilgari bittasi bor edi; zavod yana uchtasini so'ragach
har biriga o'z taymerini yozish kerak bo'lardi va VAQT OYNASI to'rt
nusxada turardi — bir kun ularning biri ikkinchisidan boshqacha ishlab
qolardi.

| Vaqt | Ish | Kimga |
|---|---|---|
| 08:00 (`DIGEST_AT`) | rahbariyat xulosasi — sakkiz xabar | `daily_digest` |
| 09:00 (`SUPPLY_AT`) | ta'minotchilar saldosi | `supply_reports` |
| 09:00 (`SALES_DEBT_AT`) | menejerga O'Z mijozlarining qarzi | savdo doirasi |
| 17:00 (`DUE_AT`) | ertaga topshiriladigan konverlar | tsex doirasi |

Ro'yxat KODDA: bu jadval, ma'lumot emas. **Kimga borishi esa har
ishning ichida va XODIM BELGISI bilan** hal qilinadi (4-qoida) —
kodga na ism, na lavozim yozilmaydi.

Vaqt SERVER vaqti bo'yicha (Railway'da UTC) va zaxira bilan bir xil
idiom: konteyner qayta ishga tushsa taymer noldan boshlanadi, shuning
uchun «bugun yuborildimi» degan xotira emas, VAQT OYNASI ishlatiladi —
ish faqat belgilangan vaqtdan keyingi 15 daqiqa ichida bajariladi.

Yuborish esa ALOHIDA: xabar `notifications` NAVBATIGA qo'yiladi,
jo'natuvchi daqiqada bir marta yuradi (`xabarJadvali`,
`notify.sendPending`). `ERP_TG_TOKEN` yo'q bo'lsa JIM turadi va hech
narsani buzmaydi — xabarlar navbatda yig'ilaveradi.

**★ TA'MINOT ISHLAB CHIQARISHNI KUZATADI** (zavod qarori, 2026-11;
`prod_new`, `prod_start`, `taminotXabari`, `modules/units.js`).
Ta'minotchi xom ashyoni OLDINDAN olib kelishi kerak, bo'limlar
ekranini esa ochmaydi. Ikki voqeada Telegram ketadi: konver so'rovi
TASDIQLANIB konver ochilganda («Ishlab chiqarishga yangi konver») va
konver BIRINCHI bo'limga kirganda («Konver ishga tushdi» — bo'lim va
tsex bilan). Matnda raqam · mahsulot · turi · soni, rangi, zakaz va
mijoz, izoh. Kimga — huquqdan (`purchasing.manage`, 4-qoida); har
xodim turini Xodimlar → «Xabarlar» da o'chira oladi. **Administratorga
boshidanoq O'CHIQ** (unda hamma huquq bor; bir martalik —
`migration_flags`: `taminot-xabar-admin`, saytdan qayta yoqiladi).

### Nega xabar bormaydi — zanjir to'rt bo'g'inli

Xabar to'rtta bo'g'indan o'tadi va bittasi uzilsa natija bir xil:
hech kimga hech narsa bormaydi.

    1  ERP_TG_TOKEN       server sozlamasida
    2  workers.tg_id      xodimning Telegram ID si
    3  botdagi «Start»    xodim suhbatni O'ZI boshlagan bo'lishi kerak
    4  navbat             `notifications`, daqiqada bir marta

**★ UCHINCHI BO'G'IN TIZIMNING QO'LIDA EMAS**: Telegram boti
foydalanuvchiga BIRINCHI bo'lib yoza olmaydi — bu Telegramning
qoidasi. Xodim botni ochib «Start» bosmaguncha har urinish `403`
bilan qaytadi, `tg_id` to'g'ri yozilgan bo'lsa ham.

**★ BITTA MANZIL YIQILSA QOLGANI KETAVERADI** (zavod qarori, 2026-10;
`sendPending`, `erp/notify.js`). Ilgari yuborish BITTA `try` ichida,
bitta tsikl bo'lib turardi va natijasi eng yomoni edi: Telegram
birinchi odamda rad etsa tsikl UZILARDI, qolganlar xabarni UMUMAN
olmasdi va qator `sent_at` siz qolib har daqiqada qaytadan urinardi.

Ustiga so'rov `ORDER BY id LIMIT 50` — ya'ni o'shanday ellikta qator
yig'ilgach navbatning BOSHI tiqilib qolardi va YANGI xabar hech qachon
yuborilmasdi. **Bitta xodimning bosilmagan «Start» i butun zavodni
xabarsiz qoldirardi** va buni hech narsa aytmasdi.

Endi har manzil ALOHIDA yuboriladi va xato yig'ib boriladi. Qaytarish
esa XATONING TURIGA qarab:

    Telegram 4xx       QAYTMAYDI — «Start» bosilmagani ertaga ham
                       o'zgarmaydi; qator yuborilgan bo'lib
                       belgilanadi, SABABI esa `error` da qoladi
    tarmoq yoki 5xx    QAYTADI — vaqtinchalik uzilish

Qaytarish faqat HECH KIMGA ketmaganda: bir qismi yetib borgan xabarni
qaytadan yuborish butun bo'limga ikkinchi nusxani berardi — yo'qolgan
bitta xabardan ko'ra yomonroq.

**★ MANZIL YO'QLIGI HAM JAVOB.** `tg_id` yozilmagan bo'lsa yuboradigan
joy yo'q — qaytadan urinish ham ma'nosiz. Ilgari qator JIMGINA
«yuborilgan» bo'lib belgilanardi va navbat TOZA ko'rinardi: «nega
xabar bormayapti» degan savolga tizimda javob umuman yo'q edi. Endi
sababi yozilib qoladi.

**★ TOKENSIZ JIM TURISH — JAVOB EMAS.** `ERP_TG_TOKEN` qo'yilmagan
bo'lsa tizim hech narsani buzmaydi, lekin ilgari bu haqda hech narsa
ham demasdi. Endi serverning jurnalida bitta qator turadi va u
birinchi qaraladigan joy.

**★ TASHXIS XODIMLAR SAHIFASIDA** (`GET /api/admin/notify-health`,
`admin.users`). Savol aynan o'sha yerda beriladi: Telegram ID ham,
xabar belgilari ham shu kartochkada qo'yiladi. To'rtta savol, to'rtta
raqam — har biri zanjirning bitta bo'g'ini: token bormi · navbatda
nechta kutmoqda · oxirgi rad javoblari AYNAN nima deyilgani bilan ·
belgisi bor, lekin ID si yo'q xodimlar ismi bilan.

Kartochka **faqat muammo BO'LGANDA** chiziladi: har kuni turadigan
yashil yozuvga ko'z o'rganib qoladi va haqiqiy uzilish o'sha orada
ko'rinmay ketardi (bron belgisi bilan bir xil qoida). Navbat soni esa
token BOR bo'lganda aytiladi — tokensiz navbatning to'lishi kutilgan
hol va ikkinchi marta aytish chalg'itardi.

**★ ZANJIRNING BIRINCHI BO'G'INI RO'YXATDA KO'RINADI** (zavod
qarori, 2026-10). «Nega bu odamga xabar bormadi» degan savolning
javobi uchta: belgisi bormi, Telegram ID si yozilganmi, botga
«Start» bosilganmi. Ikkinchisi Xodimlar ro'yxatida allaqachon
turardi, BIRINCHISI esa yo'q edi — uni bilish uchun oltmish olti
xodimning kartochkasini birma-bir ochib chiqishdan boshqa yo'l
qolmasdi. Belgining standarti `false`, ya'ni YANGI xodimda u
BO'LMAYDI va aynan shu eng ko'p uchraydigan sabab.

Endi ro'yxatda **«Kunlik xabar»** ustuni bor va u Telegram ID ning
YONIDA turadi: ikkala javob birga o'qiladi. Belgisi bor, lekin ID
si yo'q xodimda teg SARIQ bo'ladi. Ro'yxat KODDA (`XABAR`,
`public/xodimlar.html`) — bu kunlik ishlar JADVALI, zavod
ma'lumoti emas.

**★ SERVERNING SOATI HAM JAVOB.** Kunlik ishlar SERVER vaqti
bo'yicha yuriydi (Railway'da UTC) — 08:00 ga qo'yilgan xulosa
Toshkentda 13:00 da ketadi. «Bugun xabar bormadi» degan savol
ertalab beriladi va javobi ko'pincha shu: **vaqti hali kelmagan**.
Serverning soati esa ekranda hech qayerda ko'rinmasdi; endi u
tashxis kartochkasida turadi. Mahalliy vaqt kerak bo'lsa
`TZ=Asia/Tashkent` qo'yiladi.

### Rahbariyat xulosasi — 08:00

**★ SAKKIZ SAVOL, SAKKIZ XABAR** (`workers.daily_digest`,
`notify.queueDigest`). Bitta uzun xabar qilinmadi: Telegramda u bir
ekranga sig'masdi va direktor javobni o'rtasidan qidirib o'tirardi.

    1  ta'minotchilar saldosi        kimga qancha qarzmiz
    2  mijozlar saldosi              kim qancha qarzdor
    3  kassa qoldig'i                pul qayerda
    4  kecha chiqib ketgan buyurtma  jamlanma raqam
    5  turkum bo'yicha savdo         mehmonxona · yotoqxona · stol · stul
    6  mijozlar: savdo / tushum      HAMMA faol mijoz
    7  yo'nalish: savdo / tushum     B2B · B2C · eksport
    8  kecha chiqqan mahsulotlar     qatorma-qator ro'yxat

Ta'minot saldosi bu yerda IKKINCHI marta yuboriladi va bu takror
emas: ta'minotchi uni 09:00 da, direktor 08:00 da oladi. Matn BITTA
joydan (`saldoXabari`) — ikki nusxada bo'lsa biri ertaga
ikkinchisidan orqada qolardi.

**★ «SHU OY» — XABAR YUBORILAYOTGAN OY** (zavod qarori, 2026-10;
`date_trunc('month', CURRENT_DATE)`), o'tgan oy emas. Hisobot kun
bo'yi o'sib boradi va oyning ICHIDA «hozir qanday ketmoqda» degan
savolga javob beradi — oy yopilgandan keyingi hisob boshqa savol va
uning joyi foyda-zararda.

**★ NOL QATOR TASHLAB YUBORILMAYDI**, va bu ataylab: savdosi yo'q
turkum ham, oyda hech narsa olmagan mijoz ham o'z qatorida turadi.
Shu sababdan so'rovlar `sales_categories` va `customers` dan LEFT
JOIN bilan boshlanadi — savdodan boshlansa javobi nol bo'lgan qator
ro'yxatdan butunlay tushib qolardi va «bu mijozga shu oyda nima
sotdik» degan savol javobsiz qolardi: bo'sh qator javob, yo'q qator
esa savol (foyda-zarardagi bo'sh ustun bilan bir xil qoida).

**«Turkumsiz» esa faqat noldan katta bo'lsa yoziladi**: u turkum
emas, to'ldirilmagan katak — nol bo'lsa ekranda hech narsa
aytmaydi.

**★ UZUN XABAR BO'LAKLANADI** (`bolaklar`, 3500 belgi). Telegram 4096
belgi bilan cheklangan, zavodda esa qirqdan ortiq mijoz bor:
chegaradan oshgan xabar JIMGINA yuborilmasdi va buni hech narsa
aytmasdi. Sarlavhada bo'lak raqami turadi (**«(1/2)»**) — aks holda
ikkinchi bo'lak boshqa hisobot bo'lib o'qilardi. Shu sababdan
xabar yasovchilar MASSIV qaytaradi va `server.js` ularni `.flat()`
bilan o'tkazadi: bitta xabar ham, bo'laklangani ham bir xil yo'ldan.

**«Kecha chiqqan mahsulotlar» 4-xabarning TAFSILOTI**: jamlanma raqam
yuqorida turadi, bu esa «nima, kimga, qanchadan» degan ikkinchi
savol. Har konver o'z qatorida — mahsulot, guruhi, soni, narxi,
summasi, ostida mijoz va zakaz raqami.

---

## Tahlilchi AI — Telegram'da savol-javob va ertalabki tahlil

**★ RAQAM EMAS, TAHLIL** (zavod qarori, 2026-11; `modules/tahlilchi.js`,
`sql/ai.sql`). Botga savol yoziladi («bu oy stul rejasi qanday?», «kimga
qo'ng'iroq qilish kerak?», «S26-474 qayerda?») va Claude (`claude-opus-5-5`,
`AI_MODEL` bilan almashadi) ERP hisobotlarini O'QIB, rejaga va o'tgan
davrga solishtirib, xavf va 1–3 tavsiya bilan javob beradi. 08:10 da
(`AI_AT`) «Kunlik xulosa» belgisi bor xodimga ertalabki tahlil ketadi
(`ai_daily` turi — xodim o'chira oladi).

**★ HUQUQ IKKINCHI MARTA YOZILMADI.** Agent bazaga kirmaydi: har savol
uchun SO'RAGAN xodimning sessiyasi ochiladi (`surface = 'bot'`) va
saytning O'Z API si ichki HTTP bilan o'qiladi — `ownOf`, `scopeOf`,
`channelsOf` va huquqlar aynan saytdagidek. Menejer botdan ham faqat o'z
mijozini ko'radi; 403 kelsa agent «sizga ochiq emas» deydi (test buni
tekshiradi). Ro'yxat BITTA joyda (`ENDPOINTLAR`) va unda faqat GET —
agent hech narsani o'zgartira olmaydi.

**Kimga ochiq — XODIMDA** (`workers.ai_access`, Xodimlar sahifasida
«Tahlilchi AI», standarti `false` — 4-qoida): har javob pul turadi. Har
savol `ai_log` ga yoziladi: kim, nima, qaysi hisobotlar, tokenlar —
«qancha ketyapti» degan savolga javob.

**Yoqish**: `ANTHROPIC_API_KEY` (Railway sozlamasi) va `ERP_TG_TOKEN`;
ikkalasi bo'lmasa JIM turadi. Bot xabarni `getUpdates` bilan oladi —
botga webhook qo'yilgan bo'lsa 409 va jurnalda bitta qator. Sayt yo'li ham
bor: `POST /api/ai/savol`. Suhbat xotirasi 30 daqiqa yoki 8 savol,
`/yangi` — boshidan.

---

## Xodimlar — shtat va kirish

**★ TEST HISOBLARI FAQAT BO'SH BAZADA** (zavod qarori, 2026-09;
`sql/production-seed.sql`). «Administrator», «Korpus ustasi», «Arra
operatori» — zavodda bunday odam yo'q. Ular ikki ish uchun turadi:
testlar o'z bazasini shu yerdan quradi va birinchi deploy'da saytga
kiradigan bitta hisob bo'lishi kerak (aks holda yangi baza hech kimni
ichkariga kiritmasdi).

Haqiqiy xodimlar kiritilgach ular ortiqcha: oltmish kishilik ro'yxatda
«Bo'yoq ustasi» degan qator aralashib turadi va oylik berayotgan
kassir uni odam deb o'qiydi. Shuning uchun shart — jadval BO'SH
bo'lsa (`WHERE NOT EXISTS (SELECT 1 FROM workers)`): bir marta
quriladi va qaytib kelmaydi.

**★ PIN'lari OCHIQ va OSON** (0000, 1111…). Test uchun ataylab
shunday, lekin ishlayotgan saytda bu XAVF: «Administrator · 0000»
bilan kirgan har kim butun zavodni — narxni, mijozni, kassani —
ko'radi. Haqiqiy xodimlar kiritilgach ular Xodimlar sahifasidan
o'chiriladi («Faol» katakchasi), va migratsiya ularni QAYTARMAYDI.
O'chirilgan xodim saytga ham kira olmaydi (`erp/auth.js`), ro'yxatlarda
ham turmaydi.

**Oxirgi administratorni o'chirib bo'lmaydi degan qoida YO'Q** —
shuning uchun avval o'zingizga haqiqiy `admin` hisobi oching, kirib
ko'ring, keyin eskisini o'chiring. Teskarisi qilinsa saytga kiradigan
odam qolmaydi.

**★ ZAVODDA OLTMISH KISHI, TIZIMGA O'NTASI KIRADI** (zavod qarori,
2026-09; `workers.staff_group`, `shop_id`, `section_id`, `dept`,
`position` — `sql/production.sql`). Boshliq, mudir, menejer va kassir
dasturda ishlaydi: ularning PIN'i va roli bor. Arra operatori,
shkurkachi, qorovul va oshpaz esa dasturni umuman ochmaydi — lekin
OYLIK hammasiga beriladi va ishbay hisob konver qaysi bo'limdan
o'tganiga bog'lanadi. Shuning uchun shtat ro'yxati hoziroq
kiritiladi: modul ma'lumotsiz ishga tushmaydi.

**Alohida «xodimlar» jadvali yozilmadi**: o'shanda bitta odam ikki
joyda bo'lib, ishbay oylik qaysi biriga yozilishi noaniq qolardi.
Ajratadigan belgi — PIN: bo'lsa kiradi, bo'lmasa shtatda turadi.

**★ BO'LIM IKKI USTUNDA, va bu takror EMAS.** `section_id` —
zavodning ISHLAB CHIQARISH bo'limi (Arra, Shkurka, Lak karkas):
ishbay oylik aynan shundan hisoblanadi. `dept` esa qog'ozdagi nomi va
u kengroq — «HR», «Ma'muriy-xo'jalik bo'limi», «Logistika»: bularning
`sections` da qatori yo'q va bo'lishi ham kerak emas, chunki ular
orqali konver o'tmaydi. Matn HAR DOIM yoziladi, aks holda bo'limi
topilmagan odam shtatdan tushib qolardi.

**★ TSEX BO'LIMSIZ HAM QO'YILADI** (zavod qarori, 2026-09). Tsex
BOSHLIG'INING bo'limi YO'Q — u butun tsexga mas'ul; qorovul va
oshpazda ham bo'lim bor, boshliqda esa yo'q. Ilgari tsexni faqat
bo'lim orqali tanlash mumkin edi va Qodir, Erbo'l, Quvondiq,
Azizning tsexi jadvalda bo'sh qolib ketardi — rolining doirasida
«Stul tsexi» turgani bilan SHTATda joyi yo'q edi.

**Rol doirasi bilan adashtirmaslik kerak**: `worker_roles.scope_shop_id`
xodim NIMANI KO'RISHINI cheklaydi, `workers.shop_id` esa uning shtatdagi
joyini aytadi. Ikkalasi bir odamda har xil bo'lishi mumkin va bu xato
emas.

**Bo'lim tanlansa tsex O'SHANIKI** (`shtat()`, `modules/admin.js`):
ikki katak alohida to'ldirilsa bir kun qarama-qarshi bo'lib qolardi —
odam «Korpus tsexi» da turib, bo'limi stulnikida bo'lardi. Sahifada
ham shu: bo'lim tanlangan zahoti tsex katagi o'ziga keladi, tsex
tanlansa esa bo'limlar ro'yxati o'sha tsexnikiga qisqaradi (zavodda
yigirma sakkizta bo'lim bor va «Qadoqlash» ikkita tsexda uchraydi).

**★ KARTOCHKA TO'RT BO'LIMDA** (zavod qarori, 2026-11; `bolaklarga`,
`public/xodimlar.html`). Yigirmadan ortiq katakcha bitta uzun ro'yxatda
turardi, rollar esa eng pastda edi. Endi: **Asosiy** (ism, shtat,
telefon, PIN, Telegram ID, faol) · **Rol va doira** (rollar, tsex,
qo'shimcha tsexlar, ombor doirasi) · **Qo'shimcha huquqlar** (kassa,
ombor, savdo, ishlab chiqarish) · **Xabarlar**. Tepada XULOSA: rol
(doirasi bilan) va belgilanganlarning nomi — bu ko'rinish, hisob emas.
Kataklar o'sha-o'sha, faqat joyi (blok sarlavhasidan), saqlash
o'zgarmadi.

**Fayldan yuklanadi** (`POST /api/import/workers`, Xodimlar →
«Fayldan yuklash»): oltmish oltita qatorni qo'lda terib chiqish yarim
kunlik ish va o'nlab xato bo'lardi. Mijozlar va ta'minotchilar bilan
bir xil yo'l — avval TEKSHIRIB ko'rsatiladi, xato qator bo'lsa hech
narsa saqlanmaydi. Ustunlar sarlavhadan topiladi: F.I.SH (majburiy) ·
Guruh · Tsex · Bo'lim · Lavozim · Telefon.

**★ PIN VA ROL FAYLDAN O'QILMAYDI** — ustun bo'lsa ham. PIN yozilgan
Excel pochtada, telefonda va stol ustida qoladi, ya'ni izini yashirish
(`erp/pin.js`) hech narsa bermasdi. Ikkalasi ham kartochkadan
beriladi: doira va huquq bitta-bitta qo'yiladi.

**★ BO'LIM TSEX ICHIDA IZLANADI**: «Qadoqlash» nomli bo'lim IKKITA
tsexda bor (qadoqlash tsexida va stulda), «Lak» ham shunday — faqat
nom bo'yicha izlansa odam begona tsexning bo'limiga tushib, ishbay
oylik boshqa bo'limga yozilardi.

**Bo'limi topilmasa — OGOHLANTIRISH, xato emas**: odam baribir
kiritiladi va bo'limi kartochkadan qo'yiladi. Xato qilinsa butun fayl
saqlanmasdi va bitta noto'g'ri yozilgan nom oltmish kishini tizimdan
tashqarida qoldirardi. Ro'yxat saqlashdan OLDIN ko'rsatiladi.

**Qayta yuklashda to'ldirilgan katak USTUN turadi, bo'sh katak
tegmaydi**: shtat ro'yxatida fayl haqiqat manbai — odam Arradan
Frezaga o'tsa yangi fayl buni aytadi va eski bo'lim qolib ketmasligi
kerak. PIN, rol, doira va pul belgilariga esa umuman tegilmaydi.

---

## Kim nima ko'radi

Huquqlar: `permissions` → `roles` → `role_permissions` → `worker_roles`.
Rol huquqlari **kodda** (`sql/core-seed.sql`), saytdan tahrirlanmaydi.

| Rol | Huquq | Ko'radi |
|---|---|---|
| `tsex_usta` | `production.entry`, `production.request`, `production.plan`, `cash.entry`, `payroll.shop`, `cost.shop` (belgi bilan) | faqat «Bo'limlar aro harakat», faqat o'z tsexi; muddat rejasini qo'yadi va qo'lidagi podotchyot sarfini o'zi yozadi. **Konver so'rovi xodim belgisida** (`can_request_unit`): stol va stulni savdo so'raydi, ya'ni o'sha tsex boshlig'ida sahifa yopiladi |
| `kirituvchi` | `production.entry`, `production.request`, `warehouse.view` | **«Konver qo'shish»**, va belgisi qo'yilgan bo'lsa **ombor qoldig'i** — o'z tsexiniki: ertaga nima so'rashni hal qilish uchun javonda nechta turganini biladi (`sees_warehouse`, xodim bo'yicha). Jurnal, boshlang'ich qoldiq va hisobotlar YO'Q |
| `ishlab_boshl` | + `production.manage` | hammasi, tarixni tuzatish |
| `omborchi` | `warehouse.*`, `materials.view` | faqat «Ombor» bo'limi — barcha omborlar, xom ashyonikini ham (faqat KO'RISH) |
| `xom_ombor` | `materials.view`, `materials.manage`, `purchasing.view` | xom ashyo spravochnigi, material omborlari va ularning boshlang'ich qoldig'i — narx bilan. T/M ombor unga ochilmaydi |
| `sotuvchi` | `sales.*`, `warehouse.view`, `production.view` | mijozlar, buyurtmalar, T/M ombor + vitrinalar qoldig'i, jurnal — ombordan **faqat o'qish**. Vitrina biriktirilsa faqat o'sha nuqta + T/M ombor; «Faqat o'zinikini» belgilansa faqat o'z mijozi va o'z buyurtmasi |
| `savdo_boshliq` | `sotuvchi` bilan AYNAN bir xil | savdo bo'lim boshlig'i: farqi faqat **doirasida** — yo'nalish ham, «Faqat o'zinikini» ham bo'sh qoladi, ya'ni butun savdoni ko'radi |
| `tasischi` | hamma `%.view` + `production.reports`, `admin.audit` | korxona egasi: BUTUN zavodni ko'radi — foyda-zarar, pul oqimi, aylanma kapital, qarzdorlik, savdo, ishlab chiqarish, ombor va audit jurnali. **Yozadigan huquq BITTASI HAM yo'q** |
| `admin` | barchasi | hammasi. **`sales.fix`, `cash.fix` va `production.undo` faqat unda**: chiqib ketgan buyurtmani, kassa operatsiyasining summasini tuzatish va oxirgi o'tkazishni orqaga qaytarish |

**★ TA'SISCHI — FAQAT KO'RADI** (zavod qarori, 2026-10). Korxona egasi
kun bo'yi dasturda ishlamaydi: u RAQAMNI o'qiydi. Direktor roli unga
to'g'ri kelmaydi — unda `cash.manage` bor, ya'ni ta'sischi bexosdan
kassa operatsiyasini bekor qilib qo'yishi mumkin edi va buni faqat oy
oxirida, qoldiq solishtirilganda bilinardi.

Huquqlar ro'yxati `%.view` dan O'ZI yig'iladi, bitta-bitta sanalmaydi
(direktornikida ham AYNAN shu idiom): ertaga yangi modul qo'shilsa
uning ko'rish huquqi ta'sischiga O'ZI tushadi va «nega yangi hisobot
menga ochilmayapti» degan savol chiqmaydi. Ustiga uchtasi:
`production.reports` (zavod ko'rinishi va panel — `production.view`
ularni ochmaydi), `admin.audit` («kim nima qildi» — egasining savoli)
va xom ashyo ko'rinishi.

Hech narsani buzolmaydigan rolga BUTUN zavodni ochish xavfsiz — shu
sababdan unda doira ham qo'yilmaydi.

**`production.view` jurnalni ochadi, `production.reports` esa zavod
ko'rinishi va panelni.** Ikkisi alohida: sotuvchi o'z buyurtmasi qaysi
bo'limda turganini bilishi kerak, zavod yuklamasi esa uning ishi emas.

**Savdo jurnalni o'zgartira olmaydi.** Filtr ishlaydi, qolgani yo'q:
konver yaratish, o'tkazish, tahrirlash va bekor qilish — hammasi ishlab
chiqarishniki. Omborda esa faqat qoldiq: qabul qilish va kirim/chiqim
tarixi ombor mudiriniki. Tekshiruv serverda, tugmani yashirish bilan
chegaralanilmaydi.

**Qaysi omborni kim ko'rishi — `warehouses.perm` ustunida**, kodda emas.
`NULL` — `warehouse.view` yetarli (T/M ombor va vitrinalar: ikkalasida ham
tayyor mahsulot turadi); `materials.view` — xom ashyo, MDF, furnitura va
TSEX omborlari (xom ashyo xodimi, ta'minot, ishlab chiqarish boshlig'i va
ombor mudiri; savdoga ko'rinmaydi). Yangi ombor qo'shilganda huquq shu
qatorga yoziladi, modulga tegilmaydi. `NULL` ning O'ZI ham tekshiriladi —
u «tekshirilmaydi» degani emas (izoh: «Xom ashyo ombori ro'yxatda
ochiq»). Ko'rinadigan ombor bitta
bo'lsa, «Omborlar» sahifasi to'g'ridan-to'g'ri o'shanga o'tkazadi.

**★ TSEX DOIRASI OMBOR QOLDIG'IDA HAM** (zavod qarori, 2026-09).
Stul kiritadigan xodimga T/M omborda faqat STULLAR ko'rinadi: u ertaga
nima so'rashni hal qilish uchun javonda nechta stul turganini biladi,
penal esa uning ishi emas va ro'yxatning o'rtasidan har safar izlab
o'tirmasin. Ilgari u buni tsex boshlig'idan so'rab yurardi.

Tayanch nuqta — mahsulot GURUHI: qaysi tsexniki ekani guruhning
javobgar tsexidan, u bo'sh bo'lsa marshrutning BIRINCHI qadamidan
chiqadi (`shopOfProduct` bilan bir xil qoida).

Bu **QULAYLIK, himoya emas**: jurnal baribir hammaga ochiq va o'sha
konverlar u yerda turadi. Shuning uchun mavjud `product_type` filtriga
aylantiriladi (`typeScope`, `modules/warehouse.js`) — so'rovga ikkinchi
shart qo'shilmaydi. Xodim o'zi tanlagan turlar ham shu ro'yxat bilan
KESISHTIRILADI: doiradan tashqaridagini qo'lda yozib ham ochib
bo'lmaydi. Doirasi yo'q xodimda (ombor mudiri, savdo, rahbariyat)
hammasi turaveradi.

**★ OMBOR BITTA ROLDA IKKI XIL ODAMGA KERAK BO'LADI**
(`workers.sees_warehouse`, zavod qarori 2026-09). Qoldiq ma'lumot
kirituvchiga «ertaga nima so'rayman» degan savol uchun ochilgan edi,
lekin bu HAMMA kirituvchiga kerak emas: biriga ish quroli,
ikkinchisiga ortiqcha bo'lim.

Rol buni ajrata olmaydi — ikkalasi ham `kirituvchi` va rol huquqlari
KODDA turadi (`sql/core-seed.sql`), ya'ni bitta odam uchun
o'zgartirib bo'lmaydi. Shuning uchun belgi XODIMDA, Xodimlar
sahifasida: `can_hold_cash` va `cash_all_customers` bilan bir xil
idiom. Standarti `true` — hech kimning ekrani o'zidan-o'zi
o'zgarmaydi.

Belgi olib tashlansa xodimning `warehouse.*` huquqlari UMUMAN
o'qilmaydi (`erp/auth.js`, `loadWorker`) — menyudagi bo'lim ham,
sahifalar ham, API ham BIR VAQTDA yopiladi. Har sahifaga alohida
tekshiruv yozilsa, ertaga qo'shilgan sahifa unutilardi.

**★ OMBORLAR RO'YXATI HAM QISQARADI** (zavod qarori, 2026-09): tsex
doirasi bor xodimga FAQAT T/M ombor ochiladi. Uning savoli bitta —
«javonda nechta turibdi, ertaga nima so'rayman» — va u T/M omborga
tegishli: vitrina ko'rgazma, xom ashyo esa ta'minotniki. Ilgari uchala
vitrina ham ro'yxatda turardi va u har safar keraksiz kartochkalar
orasidan o'z javonini izlab o'tirardi.

Doira bo'sh MASSIV bo'lib qaytadi, NULL emas (`whScope`,
`modules/warehouse.js`; `whIds`, `modules/units.js`): so'rovdagi mavjud
shart o'sha holda `w.code = 'TM'` shoxiga tushadi va ikkinchi shart
yozilmaydi — yozilsa u birinchisidan uzilib ketardi. Vitrina
sotuvchisida nuqtasi bor, ya'ni qoida unga tegmaydi; ombor mudiri va
savdo boshlig'ida esa tsex doirasi yo'q. Vitrinadan qaytarish
hujjatlari ham shu bilan yopiladi (`retVisible`) — vitrina ko'rinmasa
uning hujjati ham uniki emas.

**★ KASSA HAM XODIM BELGISIDA** (`workers.sees_cash`, zavod qarori
2026-10). Ta'minot xodimi podotchyot oladi, ya'ni unga `cash.entry`
kerak — lekin «Bank va kassa» BO'LIMI kerak emas: u yerda kassa
qoldig'i, boshqa xodimlarning puli va butun zavodning pul harakati
turadi. Rol buni ajrata olmaydi: ikkalasi ham `taminotchi` va rol
huquqlari KODDA turadi, ya'ni bitta odam uchun o'zgartirib bo'lmaydi.

Shuning uchun belgi XODIMDA — `sees_warehouse` bilan AYNAN bir xil
idiom, bir xil sabab va bir xil joyda (Xodimlar sahifasi). Standarti
`true`: hech kimning ekrani o'zidan-o'zi o'zgarmaydi. Olib tashlansa
xodimning `cash.*` huquqlari UMUMAN o'qilmaydi (`erp/auth.js`,
`loadWorker`) — menyudagi bo'lim ham, sahifalar ham, API ham BIR
VAQTDA yopiladi.

**★ TA'MINOTCHI QO'SHISH HAM** (`workers.can_add_supplier`) —
mijozdagi `can_add_customer` ning KO'ZGU AKSI: bir xil savol, bir xil
idiom, bir xil standart. Zavodda bir nechta ta'minotchi bor va
ro'yxatni ulardan BIRI yuritadi; qolganida «Ta'minotchi qo'shish» va
«Ro'yxatni import qilish» tugmalari umuman chizilmaydi. **TAHRIRLASH
esa ochiq qolaveradi**: telefon yoki manzilni to'g'rilash ro'yxatni
ikkiga bo'lmaydi. Tekshiruv SERVERDA — `POST /api/purchasing/suppliers`
va `POST /api/import/suppliers`: tugmani yashirish himoya emas.

**Vitrina doirasi** — `worker_roles.scope_warehouse_id`. Vitrinalar
shaharning uch nuqtasida va har birida o'z sotuvchisi bor. Sotuvchiga
nuqtasi biriktirilsa u FAQAT o'sha vitrinaning qoldig'ini ko'radi —
ustiga **T/M omborni**: zavodda nima turganini bilmasa mijozga «olib
kelamiz» deya olmaydi (`warehousesOf` → `whScope`,
`modules/warehouse.js`). Bu KO'RISH doirasi: buyurtmaga esa vitrina
mahsuloti umuman biriktirilmaydi — o'zinikiniki ham.

Doira bo'sh = hamma ombor: bosh ofis menejeri (B2B, B2C, eksport) barcha
tayyor mahsulot omborlarini ko'radi. **Ishlab chiqarish jurnali esa
hammaga ochiq** — chegara omborniki, jurnalniki emas: sotuvchi o'z
buyurtmasi qaysi bo'limda turganini bilishi kerak. Xodimlar sahifasida
savdo roli tanlanganda yo'nalish yonida vitrina ham so'raladi.

**Savdo yo'nalishi** — `worker_roles.scope_channel`. Menejerga kanal
biriktirilsa (B2B, EXPORT...), u faqat o'sha kanaldagi mijozlarni ko'radi.
Bo'sh = hamma kanal. Tsex doirasi bilan bir xil: filtr emas, **chegara**
(`channelsOf(req)`). Xodimlar sahifasida savdo roli tanlanganda tsex
o'rniga yo'nalish so'raladi.

**★ O'Z MIJOZI, O'Z BUYURTMASI** — `worker_roles.scope_own` (zavod
qarori, 2026-09). Yo'nalish doirasi bitta menejerni ajratib bermaydi:
bitta kanalda bir nechta menejer ishlaydi va ular bir-birining mijozini,
narxini va buyurtmasini ko'rib turardi. Belgi qo'yilgan xodimga endi
FAQAT o'zi yuritadigan mijoz (`customers.manager_id`) va o'zi yozgan
buyurtma (`orders.manager_id`) ko'rinadi.

Chegara BITTA joyda — `ownOf(req)` (`erp/auth.js`), uni savdo, mijozlar
va kassa uchalasi shundan oladi: ular bir-biridan ajralib ketsa bitta
ekranda boshqa menejerning mijozi ko'rinib qolardi. Qamrovi:

  · mijozlar ro'yxati, kartochkasi va tahriri;
  · buyurtma ro'yxati, ochilishi, tahriri, bron va jo'natish;
  · yuk xati (ombor mudirida doira yo'q — unga ochiq qolaveradi);
  · qarzdorlik, dalolatnoma va kirim orderi;
  · kassadagi mijoz ro'yxati va to'lov yozish;
  · **savdo paneli va BOSH SAHIFA** (`/api/sales/dashboard`,
    `/api/sales/day`) — kartochkalardagi raqam ham o'z buyurtmalaridan
    yig'iladi;
  · KPI varaqasi — reja qo'yish huquqi yo'q xodim faqat O'ZINIKINI
    ko'radi (`sales.kpi`, izoh: «Savdo turkumi va KPI»).

**★ YOZGAN BUYURTMA O'ZINIKI BO'LADI** (zavod qarori, 2026-10;
`menejer()`, `modules/sales.js`) — mijoz kartochkasidagi bilan AYNAN
bir xil idiom va bir xil sabab. Menejer katagi oynada turadi va u
boshqa odamni tanlab qo'yishi mumkin edi: o'shanda buyurtma SAQLANGAN
zahoti o'z ro'yxatidan yo'qolardi — chegara `manager_id` bo'yicha
qo'yiladi — va menejer uni ikkinchi marta yozishga urinardi. Doirasi
yo'q xodim (bosh ofis, savdo boshlig'i) esa menejerni erkin tanlaydi:
menejerni boshqa odamga ko'chirish aynan uning ishi. Yozishda ham,
tahrirlashda ham bitta joydan o'tadi; tekshiruv SERVERDA.

**★ KUNNING HISOBI HAM DOIRA BO'YICHA** (`GET /api/sales/day`). Raqam
BITTA joyda qolaveradi — ombor sahifasi ham, bosh sahifa ham shundan
oladi — lekin JAVOB so'ragan odamga qarab qisqaradi: mudirda va
direktorda doira yo'q, ya'ni ular butun kunni ko'radi; o'zinikini
ko'radigan menejerga esa faqat O'Z buyurtmalari sanaladi. Ilgari u
bosh sahifada butun zavodning kunini ko'rardi va «bugun 14 ta
chiqadi» degan raqam «mening buyurtmam ketdimi» degan savolga javob
bermasdi. Shart RO'YXATGA qo'yiladi, yig'indiga emas — shuning uchun
`olindi = chiqdi + qoldi` baribir to'g'ri qolaveradi.

**★ DOIRA YO'NALISHNING O'RNINI BOSMAYDI**, va buni bilib qo'yish
kerak. Yo'nalish (`scope_channel`) bitta menejerni ajratib bermaydi:
zavodda B2C ning ichida uchta vitrina ham, SMM ham turadi va o'sha
kanalda bir nechta menejer ishlaydi — ya'ni «B2C» qo'yilgan xodim
o'sha kanalning HAMMA mijozini, qarzini va buyurtmasini ko'raveradi.
Ajratadigan belgi faqat **«Faqat o'zinikini»**. Ikkalasi birga
ishlaydi va biri ikkinchisini almashtirmaydi.

Belgi bir martalik qo'yilgan edi (`migration_flags`:
`savdo-oz-mijozi`, faqat `sotuvchi` roli uchun) va bayroqdan KEYIN
qo'shilgan xodimda u Xodimlar sahifasidagi standartdan keladi —
yangi xodimda BELGILANGAN bo'lib ochiladi, lekin saqlashda olib
tashlangani qaytarilmaydi. Shuning uchun «hammasi ko'rinib
ketdi» degan savolning birinchi javobi o'sha katakcha: xodim
qatorida rol yonida **«· o'zinikini»** yozuvi turadi.


**★ MENEJER RO'YXATIDA FAQAT SAVDO XODIMI** (zavod qarori, 2026-09;
`modules/units.js`, `GET /api/units/customers` dagi `managers`).
Ilgari butun shtat chiqardi va savdo roli borlar shunchaki tepada
turardi. Zavodning oltmish oltita xodimi kiritilgach bu ro'yxat
ishlatib bo'lmaydigan bo'lib qoldi: mijozga yoki buyurtmaga menejer
tanlash uchun qorovul, oshpaz va shkurkachining orasidan izlash kerak
edi — ularning hech qaysisi menejer bo'lmaydi ham.

Chegara HUQUQDAN chiqadi, lavozimdan emas (4-qoida): savdo huquqi
berilgan xodim ro'yxatda O'ZI paydo bo'ladi.

**Allaqachon biriktirilgani QOLADI** — roli keyin olib tashlangan
bo'lsa ham: aks holda eski mijoz kartochkasi ochilganda menejeri
ro'yxatdan tushib, saqlashda JIMGINA o'chib ketardi. Yonida `is_sales`
bo'sh bo'lib keladi va sahifa uni «·» belgisi bilan ko'rsatadi —
mijoz kartochkasida ham, buyurtma oynasida ham bir xil.

**Egasi yo'q mijoz ko'rinmaydi**: u hech kimniki emas. Shuning uchun
doirasi bor xodim YOZGAN mijoz o'sha zahoti O'ZINIKI bo'ladi — aks
holda u mijozni kiritadi-yu, saqlangan zahoti ro'yxatdan yo'qolardi.
Menejerni boshqa odamga ko'chirish doirasi yo'q xodimning ishi.

**★ KESIM KARTOCHKALARIDA IKKI SUMMA** (`v_channel_sales`,
`v_country_sales`, `v_region_sales`, `v_manager_sales`; zavod qarori,
2026-09). Ilgari bitta «SUMMA» ustuni turardi va u mijozga
BIRIKTIRILGAN hamma konverni qo'shardi: tsexda yurgani ham, omborda
turgani ham, chiqib ketgani ham. Direktor uni sotuv deb o'qirdi,
holbuki mahsulotning yarmi hali zavodda edi. Endi ikkita raqam:

  **Chiqdi, $** — mijoz OLGAN mahsulot (`status = 'shipped'`),
  foyda-zarar bilan bir xil o'q; saralash ham shu bo'yicha.
  **Kutilmoqda, $** — hali zavodda turgani: tsexda yoki omborda.

**DONA ustuni olib tashlandi**: stul DONA bilan, penal KOMPLEKT bilan
sanaladi va ularni qo'shib bo'lmaydi — yig'indi hech narsa anglatmasdi
(`product_groups.uom`).

**Narxsiz konver NOLGA qo'shiladi** (`total_amount = qty ×
COALESCE(unit_price, 0)`), shuning uchun qator ostida ularning soni
yoziladi: «60 dona, 1 000 $» degan javob aks holda tushunarsiz edi.
Raqamning o'zi yolg'on emas — tushuntirilmagani yolg'on bo'lardi.

**Mijozlar kesimi (`/customers/stats`) doirasi bor xodimga berilmaydi**:
«qaysi kanalda qancha sotildi» degan javob boshqa menejerlarning
raqamini ham ichiga olardi. Kartochkalar chizilmaydi, sahifa ishlayveradi.

Bo'sh qoldirilsa — butun savdo: **savdo bo'lim boshlig'i**, bosh ofis,
rahbariyat va administrator.

**★ BOSHLIQ — ALOHIDA LAVOZIM** (`savdo_boshliq`, zavod qarori
2026-09). Ilgari u ham `sotuvchi` edi va farqi faqat doirasida
qolardi — huquqi baribir bir xil, lekin ekranda va hujjatda uning
yonida **«Sotuv menejeri»** deb turardi. Zavodda bu ikki xil odam va
menejerni boshliq deb o'qish chalkashlik berardi.

Huquqlari `sotuvchi` dan **KO'CHIRILADI** (`sql/core-seed.sql`, eng
oxirida): ikkinchi ro'yxat yozilmadi — menejerga qo'shilgan huquq
boshliqqa ham o'zi tushadi. Qo'shilgani o'zi tushadi, OLIB TASHLANGANI
esa qolaveradi: kerak bo'lsa o'sha qator alohida o'chiriladi. Farqi
faqat doirasida qolaveradi va u **bo'sh** bo'ladi.

Uning birinchi savoli «kim nima yozdi», shuning uchun buyurtmalar
ro'yxatida **menejer filtri** turadi (`/api/sales/orders?manager_id=`).
Ustun ilgari ham bor edi, lekin uni SARALAB bo'lmasdi: o'ttizta
qatordan bittasining ishini ko'z bilan terib olish kerak edi. Doirasi
bor xodimga ro'yxat CHIZILMAYDI — u yerda baribir bitta ism turardi.
Mijozlar sahifasida alohida filtr qo'shilmadi: u yerdagi qidiruv
menejerning ismini ham oladi.

Xodimlar sahifasida savdo roli yonida **«Faqat o'zinikini»** katakchasi,
yangi xodimda BELGILANGAN bo'lib ochiladi. Tekshiruv serverda: ro'yxatni
chetlab, id ni qo'lda yuborsa ham qabul qilinmaydi.

**Tsex doirasi** — `worker_roles.scope_shop_id`. Doira bo'sh = hamma tsex.
Bu filtr emas, **chegara**: `scopeOf(req)` orqali so'rovga qo'shiladi,
klient uni o'chira olmaydi.

**★ QO'SHIMCHA TSEXLAR** (`worker_extra_shops`, zavod qarori 2026-10).
Rol doirasiga bitta tsex sig'adi (kalit `worker_id, role_code`), boshliq
esa ikki tsexni birga yuritadi. Xodimlar sahifasida «Qo'shimcha
tsexlar» belgilansa doira KENGAYADI: bo'limlar ekranida ikkala tsex
turadi va ikkalasining «konverga yangi buyurtma» Telegram xabari
keladi. Doirasi yo'q xodimga ta'sir qilmaydi — u allaqachon hammasini
ko'radi va bitta katakcha uni bitta tsexga qamab qo'ymasin. Qoida
ikki joyda va AYNAN bir xil: sessiyada `erp/auth.js`, xabar
oluvchilarida `v_worker_shop_scope`.

**Tarixga tegadigan maydonlar** faqat `production.manage` da: konveyer
raqami, soni, **mahsulot**, turgan joyi, FAKT sanalar.

**Mahsulotni jurnaldan tuzatish mumkin**: qog'oz jurnaldan ko'chirishda
boshqa fason tanlab qo'yish oddiy hol va keyin konverni o'chirib, qayta
kiritishdan boshqa yo'l qolmasdi — u esa konveyer raqamini yo'qotardi.
Uchta chegara bor: chiqib ketgan konverning mahsuloti o'zgarmaydi (u
mijozning yuk xatida va balansida), bronda turgani ham (mijozga AYNAN
shu mahsulot va'da qilingan), va turgan bo'limi yangi marshrutda
bo'lishi shart — aks holda konver marshrutdan tashqarida qolib, usta
ekranida «keyingi bo'lim» tugmasi yo'qolardi. Mahsulot almashsa
`flow_log` yozuvlari ham ko'chadi (zavod ko'rinishida eski mahsulot
yasalayotgandek turmasin) va T/M ombor qoldig'i ikkala mahsulot bo'yicha
qayta hisoblanadi. Oynada mahsulot tanlanganda bo'limlar ro'yxati shu
zahoti YANGI marshrutdan o'qiladi. Tekshiruv **serverda**
(`modules/units.js`, `RESTRICTED`) — katakni yashirish himoya emas.

**Ombor qoldig'i — AYLANMA.** Jadvalda beshta raqam: **Kirdi ·
Chiqdi · Bronda · Qoldiq · Jami**. Sana ikki xil ishlaydi va buni
bilib qo'yish kerak: **kirdi/chiqdi tanlangan ORALIQ bo'yicha**,
**bronda, qoldiq va jami esa HOZIRGI holat**. Boshqacha bo'lishi
mumkin emas —
«1-sentabrdagi qoldiq» boshqa savol va uni oraliq filtri bilan
aralashtirib bo'lmaydi; sahifa buni o'zi yozib turadi.

Qator IKKI manbadan tushadi (`FULL JOIN`): hozir omborda turgani
(`v_fg_units`) va davr ichida qimirlagani (`v_fg_moves`) — kelib, o'sha
davrning o'zida chiqib ketgan mahsulot ham qatorda ko'rinishi kerak,
garchi undan omborda hech narsa qolmagan bo'lsa ham.

**★ ORALIQ TANLANGANDA O'SHA KUNNING QOLDIG'I CHIQADI** (zavod
qarori, 2026-10). «Qoldiq» ustuni HOZIRGI holat va u shunday qoladi —
mudirning kunlik savoli shu. Lekin oraliq tanlangach savol boshqa
bo'ladi: «30-sentabrda javonda nechta turgan edi». Javob ekranda YO'Q
edi: sana faqat kirdi/chiqdi ga tegardi va odam «oraliq tanladim,
lekin qoldiq o'sha-o'sha» degan savol bilan qolardi.

Shakl qarzdorlik hisoboti va kassa lentasi bilan AYNAN bir xil (ОСВ)
va bitta ko'z bilan o'qiladi:

    boshiga + kirdi − chiqdi = oxiriga

**★ USTUN BITTA VA U SAVOLGA ERGASHADI** (zavod qarori, 2026-10).
Birinchi urinishda ikkita ustun bo'lgan edi — «Qoldiq» (bugungi) va
«Oraliq oxiriga» (tanlangan kun) — va niyat to'g'ri edi: bitta so'z
bitta raqamni atasin. Natijasi esa teskari chiqdi. Sana filtri
qo'yilgandan keyin mudirga BIR raqam kerak, ikkitasi emas, va
yonma-yon turgan ikki son har safar «qaysi biri menikidir» degan
savolni berardi; jadvalda to'qqizta ustun bo'lib, javob ularning
orasida yo'qolardi.

Endi **«Qoldiq» ning O'ZI oraliqqa ergashadi**: oraliq tanlanmagan
bo'lsa bugungi qoldiq, tanlangan bo'lsa O'SHA KUNNING oxiridagi
qoldiq. Shakl ham shundan to'liq bo'ladi — `kirdi − chiqdi` aynan
qoldiqning o'zgarishini beradi.

Qaysi kunniki ekanini **ekran o'zi aytadi** (jadval ustidagi izoh va
kartochkaning ostidagi yozuv): nom bitta bo'lgach sana yozilmasa
javob yana noaniq qolardi.

Yozilishi BITTA joyda — `qoldiqVal()` (`public/ombor.html`): jadval,
JAMI qatori, kartochka va saralash to'rttasi ham shundan o'qiydi,
aks holda ekrandagi ustun o'z yig'indisiga mos kelmay qolardi.

**Javob HARAKATDAN chiqadi, saqlangan ustundan emas**: omborda «o'sha
kungi qoldiq» degan ustun yo'q va bo'lishi ham kerak emas — har kun
uchun bitta qator yozib boriladigan jadval birinchi esdan chiqqan
joyda haqiqatdan uzilib ketardi. `boshiga` — oraliqdan OLDINGI
harakatning sof yig'indisi, shuning uchun aylanma endi oraliqdan
oldingisini ham o'qiydi (`<= to` gacha) va kirdi/chiqdi `FILTER`
bilan oraliqqa qisiladi.

**★ JAMI QIDIRUVGA HAM ERGASHADI** (zavod qarori, 2026-11). JAMI
qatori va kartochkalardagi kirdi, chiqdi va oraliq oxiri (`byUom`,
`/api/warehouse/fg/summary`) faqat tur filtrini olardi: «sultan» deb
izlanganda jadvalda Sultan turar, JAMI esa butun stulni qo'shardi.
Shart `AYL` dagi bilan AYNAN bir xil; test yig'indini RO'YXATNING
o'zidan qo'shilganiga solishtiradi.

**Shart `HAVING` da**: oraliqdan oldin kelib, o'sha oraliqdan oldin
chiqib ketgan mahsulot uchala raqam ham nol bo'lib qatorda turardi va
ro'yxatni butun tarix bilan to'ldirardi.

**Oxiriga SERVERDA hisoblanadi**, sahifada emas — jadval ostidagi
«JAMI» ham, tepadagi kartochka ham BITTA manbadan o'qiydi: ikki joyda
yozilgan shart bir kun ajralib ketardi.

**Xom ashyo omborida ham AYNAN shu** (`/materiallar.html`): u yerda
ham ustun bitta va oraliqqa ergashadi — ikkala sahifa ataylab bir xil
shaklda va bitta ko'z bilan o'qiladi, bittasida bo'lib ikkinchisida
bo'lmasa mudirning qo'lida ikki xil varaq bo'lardi. Minus o'sha
kunniki bo'lganda ham QIZIL va bosilsa «nega minusda» ochiladi.

**★ BO'SH QATOR SABABINI AYTADI** (zavod qarori, 2026-10). Shu
qoidaning ko'rinadigan oqibati bor: kelib, o'sha davrning o'zida chiqib
ketgan mahsulot qatorda **Qoldiq 0 · Jami 0** bo'lib turadi, qator
ochilganda esa konver ro'yxati BO'SH chiqadi — ro'yxat HOZIR javonda
turganini o'qiydi va o'sha konver allaqachon ketgan. Ilgari o'sha joyda
bitta «—» turardi va u hech narsa aytmasdi: mudir
«qanday qilib qo'shilgan, konver raqami ham yo'q» degan savol
bilan qolardi. Endi SABABI yoziladi («Hozir omborda yo'q —
oraliqda kirib, chiqib ketgan») va qaysi konver ekani
«Harakat» tabida — bo'sh katak bu yerda javob emas, savol.

**Savdoga esa bunday qator umuman chizilmaydi** (`korinadigan`): u yerda
aylanma ustunlari yo'q (izoh: `faqatQoldiq`), ya'ni qatorda yagona raqam
«Qoldiq 0» bo'lib qolardi va hech narsani tushuntirmasdi —
menejer javonda yo'q mahsulotni ro'yxatda ko'rib, nega turganini
bilmasdi. Uning savoli bitta: mijozga hozir nechtasini va'da qila
olaman. Bu KO'RINISH, himoya emas: server baribir o'sha qatorlarni
beradi va yuqoridagi kartochkalar o'zgarmaydi — nol qator
yig'indiga baribir nol qo'shadi.

Eng ostida **JAMI** qatori, o'lchov birligi bo'yicha ajratilgan: dona
bilan komplektni qo'shib bo'lmaydi. Alohida kartochka qilinmadi — ko'z
jadvaldan chiqib, qaysi raqam qaysi ustunniki ekanini qidirib qolardi.

**★ SARLAVHA BOSILSA SARALANADI, va saralash KLIENTDA** (zavod
qarori, 2026-09). Qoldiq so'rovida LIMIT yo'q — sahifada qatorlarning
HAMMASI turadi, ya'ni bosilgan zahoti javob beradi va serverga
ikkinchi marta borilmaydi. **Jurnalda teskari** va sababi ham
teskari: u 500 qator bilan cheklangan, ya'ni faqat ko'rinib turganini
saralash noto'g'ri javob berardi va u yerda saralash SERVERDA qoladi.

Yo'nalishni USTUNNING turi hal qiladi: **raqamda birinchi bosish
ko'pdan kichikka** — savol «qaysi mahsulot ko'p turibdi» va eng kichik
qatorni tepaga chiqarish javobni ikkinchi bosishga surardi; **matnda
A→Z**. Ikkinchi bosish teskariga o'giradi.

Standarti — SERVERNIKI (mahsulot · turi · rang · mato) va sahifa
ochilganda hech narsa saralanmaydi: mudir kechagi tartibni o'sha
joyidan topadi. Teng qiymatlar ham SERVER tartibida qoladi
(`Array.sort` barqaror), shuning uchun ikkinchi darajali kalit
yozilmadi va qatorlar har bosishda joyini almashtirmaydi.

**★ BO'SH KATAK HAR DOIM OXIRIDA**, yo'nalishdan qat'i nazar
(xodimlar ro'yxati bilan bir xil qoida): rangi yozilmagan o'nta qator
tepaga chiqsa javob ko'rinmasdi, bo'shni qidirayotgan odam esa ularni
oxirida birga topadi.

**Nol esa bo'sh EMAS, va ekrandagi «—» ikki xil narsani anglaydi.**
Aylanma ustunlarida («kirdi», «bronda») nol HAQIQIY javob — «bron
qo'yilmagan» — va o'z joyida turadi. Vitrinadagi **summada** esa u
NOMA'LUM: narxi yozilmagan konverning summasi nol emas va ekranda
ham «—» bo'lib turadi. Nol deb saralansa o'sishiga bosganda u eng
arzon bo'lib tepaga chiqardi, shuning uchun u bo'sh katak qoidasiga
tushadi.

Narxning RAQAMI alohida funksiyada (`narx()`) va uni ekran ham,
saralash ham shundan oladi: ikki nusxada bo'lsa «narx bo'yicha»
saralangan ro'yxat o'z ustuniga mos kelmay qolardi.

**★ OMBOR MUDIRI BIR QISMINI QABUL QILADI** (zavod qarori, 2026-09).
Qadoqlash «10 ta jo'natdim» deydi, mudir esa javonga 2 tasini qo'yadi:
qolgani hali kelmagan yoki sanoqda chiqmagan. Ilgari tugma faqat
HAMMASINI olardi va mudir ikki yomon yo'ldan birini tanlardi — yo
o'ntasini ham qabul qilib, kelmagan mahsulotni qoldiqqa yozib qo'yardi,
yo umuman bosmay, kelganini ham hisobsiz qoldirardi.

Konver bo'linadi: qabul qilingani yangi bo'lak bo'ladi, qolgani esa
eski qatorda «jo'natilgan» bo'lib ro'yxatda turaveradi — ikkala raqam
ham to'g'ri. **Bron ESKI qatorda qoladi**: teskarisi qilinsa 2 talik
qatorda 4 ta bron turib qolardi, ya'ni konverda bo'shdan ko'p band dona
bo'lardi va savdo hisobi buzilardi.

**★ LEKIN BRON BO'LAKDAN KO'P BO'LIB QOLMAYDI** (zavod qarori,
2026-10; `bronOrtigi`, `modules/units.js`). Qoida bron eski qatorda
qolgan donadan kam yoki teng bo'lganda to'g'ri edi. 10 talikning
hammasi buyurtmada bo'lsa-chi: 2 tasi qabul qilingach eski qatorda
8 dona, 10 bron turib qolardi. Chiqarishda `/ship` bron 10 ni ko'rib
buyurtmani to'liq deb o'tkazar, konverdan esa 8 tasi chiqardi —
yuk xatida 10, mijozning qarzida 8 (Z26-0849 aynan shunday chiqdi).
Endi qisman jo'natish va qisman qabulda ORTIQCHASI ajralgan bo'lak
bilan ketadi. `/ship` ham tutadi: bron konverdagi donadan ko'p bo'lsa
chiqarmaydi va konver raqamini yozadi.
Eskidan qolgan shunday bronlar **«Nomuvofiq buyurtmalar»** ro'yxatida
**«konverda yo'q»** bo'lib chiqadi (`/api/sales/mismatch` dagi
`osilgan`): konverda N dona, bronlar undan ko'p. Avtomatik
tuzatilmaydi — qaysi buyurtma qolishini tizim taxmin qilmaydi.

**★ ORQAGA QAYTARISH — FAQAT ADMINISTRATORDA** (`production.undo`,
`POST /api/units/undo`, zavod qarori 2026-10). «O'tkazish» bexosdan
bosilishi oddiy hol, lekin uni orqaga oladigan joy tsex ekranida YO'Q
edi: jurnal ustaga ochilmaydi va u boshliqqa qo'ng'iroq qilardi. Endi
tugma o'tkazishning yonida turadi (**↩**, kichik — xom ashyo tugmasi
bilan bir xil sabab).

Huquq **ALOHIDA va faqat administratorda** (`sales.fix`, `cash.fix`
bilan bir xil idiom): qaytarish harakat yozuvini ham
(`unit_moves`), jamlanma hisobotdagi qatorni ham (`flow_log`)
O'CHIRADI — ya'ni TARIX jimgina qayta yoziladi va buni keyin hech
narsa aytmaydi. Ilgari u `production.entry` da edi, ya'ni har tsex
ustasi API orqali chaqira olardi. **Jurnaldagi ↩ ham shu huquqqa
ko'chdi** — ikki ekranda ikki xil qoida turishi mumkin emas; ishlab
chiqarish boshlig'iga kerak bo'lsa `sql/core-seed.sql` ga bitta qator.

Ustada ikkinchi yo'l bor va u TARIXNI SAQLAYDI: konverni keyingi
bo'limdan qaytarib o'tkazish. Shuning uchun qaytarish «yo'q» emas,
boshqa odamniki.

**FAQAT OXIRGI harakat** qaytariladi: o'rtadagisini olib tashlash
konverni o'tmagan bo'limdan o'tgan qilib ko'rsatardi. Uch holda
umuman qaytarilmaydi — mijozga **jo'natilgan**, **T/M omborda**
(avval ombor qabulini qaytaradi) va **tsexga jo'natilgan** konver:
oxirgisida belgi qayerdan jo'natilganini aytadi va konverni orqaga
surish uni jo'natilmagan bo'limdan jo'natilgan qilib qo'yardi.
Ekranda ham chizilmaydi, tekshiruv esa SERVERDA.

**★ XOM ASHYO JOYIDAN QIMIRLAMAYDI, va bu to'g'ri**: material
HAQIQATDA sarflangan — qog'ozdagi yozuvni orqaga surish kesilgan
taxtani qaytarmaydi. Yozuv konverga ilingan (`material_moves`,
`to_kind = 'unit'`), HARAKATGA emas; bo'laklar uchrashsa esa u tirik
qatorga ko'chadi (`birlashtir`). Ya'ni **konveyer raqami bo'yicha
yig'indi o'zgarmaydi** — tannarx aynan shundan hisoblanadi.

Bitta joyi e'tibor talab qiladi va u tuzatildi: qaytgan dona YANGI
qator bo'lsa (qaytadigan joyda bo'lak turmagan bo'lsa) o'sha qatorda
«bu bo'limda material yozilgan» degan iz qolmasdi va konver oldinga
qayta o'tkazilganda `xomYoqmi` uni YANA so'rardi — boshliq ikkinchi
marta yozsa bitta sarf ikki marta hisoblanardi. Endi javobning IZI
ko'chiriladi (`unit_no_material`), sarfning O'ZI emas: u bo'linmaydi.

**★ TSEXGA QAYTARISH** (`POST /api/units/stock/return`). Qadoqlash
«jo'natdim» deb bosgan, lekin mahsulot omborga kelmagan: adashib
bosilgan yoki tsex uni qaytarib olgan. Qator ombor ro'yxatida osilib
qolardi — mudir uni qabul ham (mahsulot yo'q), olib tashlay ham
olmasdi, menyudagi navbat raqami esa hech qachon nolga tushmasdi. Yo'l
jo'natishni BEKOR QILADI (`handoverOne` undo bilan) — tsex
boshlig'ining tugmasi bilan aynan bir xil yozuv. Mahsulot joyidan
qimirlamaydi, faqat belgi o'chadi va konver tsex ekraniga qaytadi.
Qabul QILINGAN konver bu yo'l bilan qaytarilmaydi — u boshqa ish.

**Qabul qilish ro'yxatida ham «N buyurtmada» turadi** — jurnaldagi bilan
bir xil raqam, `v_unit_bron` dan. Qabul qiluvchining ishi navbat tuzish:
ichida mijoz kutayotgan konver avval qabul qilinsa, o'sha kuniyoq
chiqarib yuboriladi. Shu sababdan saralash ham shunga qarab
(`ORDER BY booked_qty DESC`), va yonida jo'natilgan sanasi bilan kim
jo'natgani turadi. Bitta mijoz bo'lsa ismi yoziladi, ko'p bo'lsa faqat
soni: qatorga uchta ism sig'maydi va baribir o'qilmasdi.

**T/M ombor qoldig'i — dona hisobi, pul emas.** Ombor mudiri mahsulotni
SANAYDI, shuning uchun T/M omborda narx va summa ustunlari yo'q; ularning
o'rnida uch raqam turadi:

  · **Bronda** — buyurtmaga olingani (`unit_reservations`).
  · **Qoldiq** — broni AYIRILGANI, ya'ni sotish mumkin bo'lgani.
  · **Qoldiq** — omborda JISMONAN turgani, bronda turgani bilan birga:
    u hali chiqib ketmagan, javonda turibdi. **Inventarizatsiyada
    sanaladigan raqam shu** — mudir javondagi donani shu ustun bilan
    solishtiradi. Sotish mumkin bo'lgani ikkovining ayirmasi.

Yuqorida ham shu: «Qoldiq» va «Bronda» kartochkalari. Ikkalasi ham
o'lchov birligi bilan — dona bilan komplektni qo'shib bo'lmaydi.

**★ BRONDA TURGAN KONVER KIMNI KUTAYOTGANINI AYTADI** (zavod qarori,
2026-10; `GET /api/warehouse/fg/units` dagi `bron`). Yorliqda «6
bron» turardi va mudirning savoli aynan shu yerda boshlanadi: QAYSI
zakaz, QAYSI mijoz va QACHON chiqadi. Javob faqat savdo sahifasida
edi — u esa ombor mudiriga umuman ochilmaydi, ya'ni u raqamni
ko'rib, kimnikiligini bilmasdi va menejerga qo'ng'iroq qilardi.

Endi qator ochilganda yorliqlarning OSTIDA mayda yozuv turadi:
konver raqami → soni · zakaz · mijoz · chiqish sanasi. Alohida
oyna qilinmadi — savol qator ochilgan joyda beriladi va javob ham
o'sha yerda bo'lishi kerak (tsex ekranidagi bron ro'yxati bilan bir
xil idiom). Bitta konverda bir nechta mijozning broni bo'ladi va
HAMMASI yoziladi: «10 bron» degan raqam kimnikiligini aytmasdi.

Manba `v_unit_bron` — jurnaldagi «N buyurtmada» bilan AYNAN bir
xil: ikki joyda yozilgan shart bir kun ajralib ketardi. **Narx
YO'Q**: T/M ombor dona sanaydi (ustunlar bilan bir xil qoida).
Sanasi o'tib ketgani QIZIL — jo'natish ro'yxatidagi bilan bir xil
sabab: mahsulot javonda turibdi, mijozga aytilgan kun esa o'tgan.

**★ «QOLDIQ» BITTA NARSANI ANGLAYDI** (zavod qarori, 2026-09).
Ilgari bitta ustun IKKI xil raqamni ko'rsatardi: savdoga bo'sh
qoldiqni, ombor mudiriga esa javondagi JISMONIY sonini. Bitta so'z
ikki raqamni atardi va «qoldiq nechta» degan savolga ikki odam ikki
xil javob berardi — menejer 3 deydi, mudir 10; ikkalasi ham to'g'ri
va ikkalasi ham bir-birini tushunmaydi.

**★ NOMLAR OXIRGI MARTA AYTILDI** (zavod qarori, 2026-10). Avval
qoldiq HAMMAGA bronni ayirgandagi bo'ldi va jismoniy soni «Jami» ga
chiqdi; keyin ikkalasi o'z nomini oldi — «Qoldiq» va «Bronsiz
qoldiq». Nom to'g'rilandi, **savol esa qolaverdi**: ikkita qoldiq
ustuni yonma-yon turgani ishni oson qilmadi, qiyin qildi — mudir ham,
menejer ham har safar qaysi biri o'ziniki ekanini ajratib o'qishi
kerak edi.

**★ QOLDIQ USTUNI BITTA** (zavod qarori, 2026-10) va u javonda
JISMONAN turganini aytadi — bronda turgani bilan birga,
inventarizatsiyada sanaladigan raqam. **«Bronsiz qoldiq» olib
tashlandi**: sotish mumkin bo'lgani yo'qolmadi, u endi **qoldiq
bilan bronda ning ayirmasi** va ikkala raqam ham yonma-yon turadi —
«10 qoldiq, 6 bronda».

**Bronda SAVDOGA ham chiziladi**, va aynan shu sababdan: menejer endi
javondagi jismoniy sonni ko'radi va bron ko'rsatilmasa o'sha raqamni
bo'sh deb o'qib, boshqa mijozga va'da qilingan mahsulotni ikkinchi
marta va'da qilardi. Vitrinada ustun chizilmaydi — u yerda bron
bo'lmaydi (vitrina savdoga chiqmaydi).

**★ T/M OMBORDA TEPADA TO'RTTA KARTOCHKA** (zavod qarori, 2026-10):
**kirdi · chiqdi · qoldiq · bronda**. Mudirning savoli yuqoridan
pastga o'qiladi — «nima keldi, nima ketdi, javonda nechta qoldi va
shundan nechtasi band». Ilgari tepada uchta kartochka turardi
(«Omborda», «Jami», «Qoldiq») va aylanma faqat jadvalda edi: «bu oyda
qancha keldi» degan savolga javob uchun ustunlarni ko'z bilan qo'shish
kerak edi.

**Nomlar jadval ustunlari bilan AYNAN bir xil** va tartibi ham o'sha:
bitta so'z bitta raqamni atashi kerak, aks holda tepadagi «Jami»
bilan ustundagi «Jami» boshqa-boshqa javob berardi. Konverlar soni
yo'qolmadi — «Qoldiq» kartochkasining ostida, mayda yozuvda.

Raqam O'LCHOV BIRLIGI bo'yicha ajratiladi (stul DONA, penal
KOMPLEKT) va yozilishi BITTA joyda — `uomKpi()`: kartochkalar bir
necha joyda bir xil chizilishi kerak. Nol ham yoziladi: bo'sh
kartochka «hisoblanmadi» degan savol qoldirardi.

Aylanma kartochkasi QAYSI oraliqniki ekanini o'zi aytadi
(`oraliqIzoh`) — «kirdi 40» degan raqam qaysi kunniki ekani noma'lum
qolmasin.

**Telefonda JAMI qatori ham kartochka bo'ladi**, qatorlar bilan BIR
XIL panjarada. Katagi `position:sticky; bottom:0` bo'lib qolgan edi
va to'qqiztasi ham BITTA nuqtada ustma-ust turardi: ko'rinadigani
faqat oxirgisi edi, qolgan sakkiz raqam ostida yashirinib yotardi.
Qotib turish USTUNLI jadvalda ma'noga ega, kartochkada emas.

**★ SAVDO AYLANMANI KO'RMAYDI** (zavod qarori, 2026-09). Ombor
mudirining savoli AYLANMA — bugun nima keldi, nima chiqdi. Savdo
xodimining savoli esa bitta: mijozga hozir nechtasini va'da qila
olaman. Shuning uchun **kirdi, chiqdi va harakat sanasi filtri unga
chizilmaydi**.

**Qoldiq va bronda esa QOLADI** (zavod qarori, 2026-10). Ilgari savdo
faqat bitta raqamni — bronni ayirgandagi qoldiqni — ko'rardi, chunki
«Qoldiq» ustuni jismoniy sonni ko'rsatardi va menejer uni bo'sh deb
o'qib, boshqa mijozga va'da qilingan mahsulotni ikkinchi marta va'da
qilardi. «Bronsiz qoldiq» ustuni olib tashlangach javob IKKI raqamga
bo'lindi — «10 qoldiq, 6 bronda» — va menejer ayirmani o'zi ko'radi.
Bitta raqam qoldirilsa u yana jismoniy son bo'lib, o'sha eski xato
qaytib kelardi.

Chegara HUQUQDAN chiqadi, lavozimdan emas (4-qoida): omborga YOZADIGAN
odamda aylanma qolaveradi. Bu KO'RINISH, himoya emas — server baribir
o'sha raqamlarni beradi.

**Vitrinada esa narx va summa qoladi**: u yerda nuqta hisobi yuritiladi
va bron bo'lmaydi (vitrina savdoga chiqmaydi), ya'ni ikkita nol ustun
faqat joy egallardi.

**Ombordagi konverning sonini to'g'rilash.** Kiritishda adashish
bo'ladi: 2 talik mahsulot 4 ta bo'lib yozilib ketadi. Omborga tushgan
konver jurnaldan chiqadi, ya'ni uni tahrirlaydigan joy qolmasdi —
shuning uchun ombor qoldig'ida konver raqamini bosganda «Sonini
to'g'rilash» turadi. **Bron qo'yilgan donadan kam qilib bo'lmaydi**:
mijozga va'da qilingan mahsulot jimgina yo'qolib qolardi.

**★ SANOQNI JAVONNI SANAGAN ODAM TO'G'RILAYDI** (zavod qarori,
2026-10; `POST /api/warehouse/fg/count`, qoldiqdagi **«⚖ Sanoq —
qoldiqni to'g'rilash»**). Ilgari soni faqat `production.manage` da
edi va ombor mudirida tugma UMUMAN chizilmasdi. Savol esa aynan
uning ekranida beriladi: inventarizatsiyada sanaladigan raqam
«Qoldiq» ustuni va javondagi donani u solishtiradi. Farq chiqsa (kam
ham, ko'p ham) mudir boshliqqa qo'ng'iroq qilardi — ya'ni sanoq
ko'pincha umuman yozilmasdi.

**★ FARQ RETROAKTIV TUZATILADI, va bu ataylab.** Tayyor mahsulot
qoldig'i KONVERLARDAN hisoblanadi (`v_fg_units`), ya'ni «3 ta kam»
degan javob har doim bitta konverning soni haqida: «2 talik mahsulot
4 ta bo'lib yozilgan». Bu KEYINGI yo'qotish emas, YOZUVDAGI xato —
javonda hech qachon 4 ta turmagan. Shuning uchun sana qo'yilgan
hujjat emas, konverning O'ZI to'g'rilanadi va «oraliq oxiriga» ham
to'g'ri chiqadi. **Xom ashyoda teskari**: u yerda farq SANA bilan
yoziladi (`writeoff`), chunki material haqiqatan sarflanib ketgan
bo'lishi mumkin. Ikki xil haqiqat — ikki xil mexanizm.

Shu sababdan javonda **umuman yo'q** konver bu yerdan bekor
QILINMAYDI (`to_qty` noldan katta): u sanoq xatosi emas, ZARAR — va
uning hujjati tizimda hali yo'q. Bekor qilish `production.manage` da
qolaveradi.

**Qoida BITTA joyda** — `sonniTogrila()` (`modules/units.js`):
jurnaldagi kartochka ham, ombordagi sanoq ham shundan o'tadi, ya'ni
bron tekshiruvi, jamlanma `flow_log` va `fg_stock` uchalasi bir xil
bo'ladi. Ikki nusxada yozilsa bir ekranda bron tekshirilib,
ikkinchisida tekshirilmasdi.

**★ RAQAM JIMGINA O'ZGARMAYDI — HUJJAT BO'LIB O'ZGARADI** (zavod
qarori, 2026-10; `fg_counts`, `sql/warehouse.sql`). O'zgarishning
O'ZI yetarli emas: «qachon sanadik, kim sanadi va nimadan nimaga
o'zgardi» degan savol oy oxirida beriladi va javobi faqat audit
jurnalida qolardi — u esa ombor mudiriga ochilmaydi. Shuning uchun
har sanoq **SANA** bilan yoziladi va hujjat raqami oladi
(**`SN26-0001`**): bitta varaqda to'g'rilangan konverlarning hammasi
BITTA raqam ostida turadi. «S» yolg'iz o'zi band (stul konveri
`S26-...`), shuning uchun ikki harf — matras `MT` bilan bir xil
sabab. **Sabab ham MAJBURIY**: o'zgarish ombor qiymatiga ham,
ishbay hisobga ham tegadi.

**★ SANA — SANOQ KUNI, HISOB KUNI EMAS**, va bu farq muhim. Javon
ertalab sanaladi, kompyuterga esa kechqurun yoki ertasiga yoziladi —
«qachon sanadik» degan savolga `created_at` emas, o'sha KUN javob
beradi. Lekin QOLDIQQA u tegmaydi: farq yuqoridagi sababdan
retroaktiv tuzatiladi va `fg_counts` faqat HUJJAT bo'lib turadi.
Teskarisi qilinsa bitta farq ikki marta hisoblanardi — biri
konverning yangi sonida, ikkinchisi harakat qatorida.

**Kelajakdagi sana RAD ETILADI** (tekshiruv serverda): sanoq bo'lib
o'tgan ish va bo'lmagan kunni yozib qo'yish hujjatni yolg'on
qilardi (aylanma kapital hisobotidagi «kelajakdagi sana ustun
bo'lmaydi» bilan bir xil qoida).

**Qatorlar alohida jadvalda emas, SHU jadvalning o'zida**: bitta
sanoq o'ntacha konverga tegadi va ikkinchi jadval «qaysi varaqda
nima bor» degan savolni ikki manbaga bo'lardi (xom ashyo kirimining
qatorlari `material_moves` da turgani bilan bir xil qoida).

**★ OXIRGI SANOQLAR OYNANING O'ZIDA** (`GET /api/warehouse/fg/counts`):
mudir varaqni ochganda bugun allaqachon sanalganini ko'rishi kerak,
aks holda o'sha javonni ikkinchi marta sanab, ikkinchi hujjat
yozardi va tarixda bitta farq ikkita qator bo'lib turardi. Alohida
tab qilinmadi: savol faqat sanoq payti beriladi va tab qolgan kun
bo'yi bo'sh turardi (tsex ekranidagi «javob ish qilayotgan joyida
bo'lsin» bilan bir xil sabab). Ro'yxat OMBOR bo'yicha va doirasi
ham o'sha — ko'rinmaydigan omborning sanog'i ham uniki emas.

**Sanoq varag'i bitta tugmada**: `GET /api/warehouse/fg/units` da
`product_id` endi IXTIYORIY — bo'sh bo'lsa butun omborning
konverlari keladi, har qatorda raqami va soni bilan. Ilgari u shart
edi va mudir sanoq uchun har qatorni birma-bir ochib chiqishi kerak
bo'lardi. Varaq EKRANDAGI filtr bilan bir xil (qidiruv va turlar),
lekin sana oralig'isiz: sanoq «javonda hozir nima turibdi» degan
savol. Huquqi **`warehouse.manage`** — «Inventarizatsiya, hisobdan
chiqarish»; ombor doirasi bu yerda ham CHEGARA va tekshiruv
SERVERDA.

**Noto'g'ri kiritilgan konverni bekor qilish** — xuddi shu oynada,
«Konverni bekor qilish». Jurnaldagi «×» bilan bitta yo'l
(`PATCH /api/units/:id`, `status='cancelled'`), lekin omborga tushgan
konver jurnaldan chiqib ketadi va u yerdan topilmasdi. Qoldiqdan ham,
jamlanma `fg_stock` dan ham chiqadi; tarixi o'chmaydi — konver «bekor
qilingan» bo'lib qoladi. Ikki holda bekor qilinmaydi: **bronda turgani**
(mijozga va'da qilingan) va **chiqib ketgani** (u mijozda va balansida —
qaytishi «Mijozdan qaytarish» hujjati bilan yoziladi, pastda).

---

## Uzun jadval — sarlavha qotib turadi

**★ QUTINING BALANDLIGINI SERVER EMAS, EKRAN HAL QILADI** (`.tbox`,
`erp/public/app.js`, zavod qarori 2026-09). Jurnal, buyurtmalar, ombor
qoldig'i va xodimlar ro'yxati — to'rttasi ham uzun va ustuni ko'p:
pastga tushganda qaysi raqam summa, qaysi biri soni ekani ko'rinmay
qolardi. Shuning uchun `thead` qotib turadi.

`position:sticky` faqat SCROLL KONTEYNER ichida ishlaydi, ya'ni jadval
o'z qutisida aylanishi kerak. Quti balandligi qattiq qiymat edi
(64–72vh) va aynan shu yerda tuzoq bor edi: tepada filtr kartochkasi
turadi, quti esa ekranning pastidan chiqib ketardi — odam qatorni
ko'rish uchun SAHIFANI surardi va quti sarlavhasi bilan birga yuqoriga
ketardi. Va'da buzilardi.

Endi balandlikni `app.js` o'lchab qo'yadi.

**★ QUTI TEPASIDAGI NARSA HISOBGA OLINMAYDI** (zavod qarori,
2026-09). Birinchi urinishda quti ekranning QOLGAN qismini olardi —
menyu va filtrdan keyingisini — va sahifa umuman surilmasdi. Natijasi
teskari bo'lib chiqdi: modullar menyusi ekranning uchdan birini
egallab HAR DOIM turib qolardi (u CSS da qotib turmaydi, shunchaki
surish uchun joy qolmagandi) va jadvalga yetti-sakkiz qator joy
qolardi.

Endi quti EKRAN balandligini oladi, ya'ni sahifa aynan tepasidagi
narsa chamasi suriladi: bir surishda menyu ham, filtr ham yuqoriga
chiqib ketadi va ekranda faqat jadval qoladi — sarlavhasi tepada
qotib turgan holda. 1440×900 da yetti qator o'rniga yigirma to'rtta
ko'rinadi.

Ikki tafsilot:

  · quti OSTIDAGI joy (kartochkaning bo'shlig'i, `body` ning
    `padding` i) **faqat QUTIDAN KEYIN HECH NARSA YO'Q bo'lgan
    joygacha** sanaladi: yuqoriga ko'tarilib boriladi va ortida joy
    egallaydigan element uchrasa to'xtaladi. Ilgari `body` ning
    pastidan o'lchanardi va XODIMLAR sahifasida o'sha o'lchovga pastda
    turgan ROLLAR kartochkasi ham qo'shilib ketardi — quti eng past
    chegaraga, UCH QATORGA tushib qolardi. Qutidan keyin kartochka
    bo'lsa sahifa unga TUSHISHI kerak: bu ortiqcha surilish emas,
    ikkinchi bo'lim;

  · «keyin hech narsa yo'q» degani JOY EGALLAYDIGAN narsa yo'q
    degani. `<script>` ham element va `lastElementChild` unga ilinib
    qolardi — o'shanda `body` ning pastki bo'shlig'i sanalmay,
    oxirigacha surilganda quti ekran tepasidan chiqib ketar va sarlavha
    kesilardi. Oqimdan chiqarilgani ham sanalmaydi: oyna ochilganda
    `.overlay` (`position:fixed`) quti ostida turgandek ko'rinib, uni
    eng past chegaragacha qisqartirardi;

  · o'lchov quti o'lchamidan ham, sahifa surilishidan ham qat'i
    nazar bir xil qoladi (ikki to'rtburchakning AYIRMASI), ya'ni
    kuzatuvchi o'zini o'zi chaqirib aylanmaydi;
  · qayta o'lchash `ResizeObserver` bilan — ombor sahifasida quti
    har chizilganda YANGIDAN yaratiladi va bir martalik `load` uni
    ko'rmasdi.

Sozlash DOM tayyor bo'lgach ulanadi: `app.js` `<head>` da turadi, ya'ni
o'sha paytda `document.body` hali YO'Q.

Sarlavhaning foni qattiq qiymat (shaffof bo'lsa ostidan qator ko'rinib
o'tardi), pastki chizig'i esa `box-shadow` bilan: `border-collapse:
collapse` da qotib turgan katakning chegarasi jadval bilan BIRGA
siljiydi va sarlavha qatorlarga yopishib qolardi.

Qog'ozda quti ochiladi (`@media print`: `.sheet,.tbox`) — jadval
to'liq chiqib, sahifalarga o'zi bo'linadi.

**★ SAHIFA KENGLIGI HAM BITTA** (zavod qarori, 2026-09). Ilgari
ikkita edi: 1280px standart va `body.wide` bilan 1720px — ustuni ko'p
jadval sahifalariga (jurnal, xodimlar, katalog, foyda-zarar…).
Natijada bitta modulning ichida sahifa sahifadan kengroq bo'lib
turardi: «Xodimlar va ish haqi» butun ekranni olar, «Bank va kassa»
esa o'rtada tor ustun bo'lib qolardi — va menyu ham har bosishda
siljib turardi. Kenglik SAHIFANING xususiyati emas, u butun
tizimniki.

Endi **1720px hammasida** va `body.wide` klassi umuman yo'q: qolgan
bo'lsa ertaga qo'shilgan sahifada uni yozish unutilardi va farq
qaytib kelardi.

Tor kerak bo'lgan joy O'ZI cheklaydi va bu to'g'ri: yuk xati
`.doc-page` (900px), kirim orderi (640px) va buyurtma ekrani
`.order-in` (1180px) — hujjat qog'ozdek o'qilishi kerak, jadval esa
ekranni to'liq ishlatsin.

---

## Fayllar

```
erp/
  server.js            modullarni ulaydi
  migrate.js           FILES ro'yxati — TARTIB MUHIM
  db.js                pool, wrap(), audit()
  auth.js              PIN, sessiya, need() guard
  xlsx.js              .xlsx o'qish (kutubxonasiz)
  backup.js            pg_dump → fayl
  sql/                 migratsiya, migrate.js dagi tartibda
  modules/             express router'lar
                       nav.js — menyudagi navbat belgisi (bitta joyda)
                       integrity.js — tizim tekshiruvi (hujjat ↔ qoldiq ↔ qarz)
  public/              sahifalar; app.js — menyu va sessiya
                       yukxati.js — yuk xati hujjati (ikki sahifa chizadi)
                       kassa-form.js — kirim/chiqim orderi oynasi
                       foyda-zarar.html, pul-oqimi.html — moliyaviy hisobot
                       savdo-kpi.html — savdo xodimining KPI varaqasi
  test/                node:test, HTTP orqali
```

`sql/` tartibi: core → core-seed → production → production-seed →
catalog-groups → production-sku → units → register → catalog → purchasing →
routes → sales → warehouse → cash → **materials** → **sales-kpi**. Yangi
fayl qo'shsangiz `migrate.js` ga ham yozing. Ombor savdodan keyin: uning
view'i savdo qo'shadigan ustunni ham o'qiydi. Kassa undan keyin: MIJOZ
balansi va qarzdorlik lentasi to'lovlarni ham o'qiydi. **Savdo KPI eng
oxirida**: `v_sales_kpi_fact` kassani ham (`cash_ops`), savdo turkumini
ham (`sales_categories`) o'qiydi.

**Xom ashyo ENG OXIRIDA**, va shu sababdan **TA'MINOTCHINING qarzi ham
o'sha yerda**: `v_supplier_debt` va `v_supplier_ledger` endi kirim
hujjatini (`v_mat_receipts`) ham o'qiydi. Ular `cash.sql` da yozilgan
edi va o'sha joyda qolsa toza bazada hali yo'q jadvalni izlab yiqilardi,
ya'ni sayt umuman ko'tarilmasdi. Nusxasi qoldirilmadi — bitta view,
bitta fayl (2-qoida).

**Menyuning yagona manbai** — `public/app.js` dagi `MODULES` va `PAGES`.
Yangi sahifa faqat shu ro'yxatga qo'shiladi.

**★ BO'LIM O'Z SAHIFALARIDAN OCHILADI** (zavod qarori, 2026-10).
Huquq ikki joyda yozilgan edi — BO'LIMDA (`MODULES.perm`) va
SAHIFADA (`PAGES.perm`) — va ikkalasi ajralib ketdi: «Materiallar»
spravochnigi `materials.manage` ga ochiq, lekin u «Ma'lumotnomalar»
bo'limida turadi va bo'lim faqat `production.manage` ni so'rardi. Xom
ashyo mudirida sahifa ochiq edi-yu, unga boradigan menyu qatori UMUMAN
chizilmasdi — «+ Material» tugmasini topadigan joy qolmagandi va
tugma yo'q deb o'qilardi.

Endi bo'lim o'ziga ochiq BITTA sahifa bo'lsa ko'rinadi, ya'ni shart
SAHIFADA, bitta joyda. `MODULES.perm` o'z joyida qoladi va faqat
SAHIFASI YO'Q bo'limga kerak («Asosiy vositalar» — «rejada»): u
yerda tekshiradigan sahifa yo'q. Shu sababdan yangi sahifa
qo'shilganda bo'lim huquqini ham tahrirlash esdan chiqmaydi — u
umuman tahrirlanmaydi.

**★ TA'MINOT VA XOM ASHYO — BITTA BO'LIM** (zavod qarori, 2026-10;
`supply`). Ilgari ikkita edi («Ta'minot» va «Xom ashyo») va chegarasi
hech qayerda ko'rinmasdi: ta'minotchi birinchisida, undan kelgan mol
ikkinchisida turardi, kirim hujjati esa ikkalasiga ham tegadi —
omborni to'ldiradi VA qarzni oshiradi. Xodim uni qaysi bo'limdan
izlashni har safar o'ylab topardi. Zanjir bitta: **ta'minotchi →
buyurtma → kirim → talabnoma → qarz**, ya'ni bo'lim ham bitta va
menyu shu tartibda o'qiladi.

    Panel · Ta'minotchilar · Kirimlar · Talabnoma · Buyurtmalar ·
    Qarzdorlik · [Dalolatnoma · Narxlar · Qaytarib berish — rejada]

**★ TALABNOMA — «CHIQIM» NING O'ZI.** Alohida «Chiqim» bo'limi
yozilmadi: zavod omboridan material FAQAT talabnoma bilan chiqadi,
ya'ni ikkalasi bitta narsa va ikki nom bitta ishni ikki joyda
qidirtirardi. **Harakat lentasi** esa shu sahifaning ichida ikkinchi
tab bo'lib turadi — «qaysi talabnoma bilan ketdi» degan savoldan
keyingi savol aynan o'sha yerda.

**★ BITTA SAHIFA, BIR NECHTA KO'RINISH** (`KORINISH`,
`public/materiallar.html`). «Kirimlar», «Talabnoma» va «Buyurtmalar»
uchalasi ham `/materiallar.html` ni ochadi va faqat ko'rinishi boshqa
(`?tab=`). Uch nusxa sahifa yozilsa qidiruv, chop etish, ombor doirasi
va minus belgisi uch joyda turardi va biri ertaga ikkinchisidan
ajralib ketardi. Tab qatori faqat IKKITASI birga o'qiladigan joyda
chiziladi (talabnoma + harakat, qoldiq + harakat).

Menyu havolasi endi `?tab=` ni ham oladi va qaysi qator «yoniq» ekani
shundan chiqadi (`shuSahifa`, `public/app.js`): manzil bir xil VA
havoladagi har parametr joriy manzilda ham shunday bo'lsa. `?m=`
tekshirilmaydi — u qaysi BO'LIMDAN kirilganini aytadi, sahifani emas.

**★ OMBORLAR ARO MATERIAL KO'CHIRISH — FAQAT ADMINISTRATOR** (zavod
qarori, 2026-11; `POST /api/materials/requests`, `kind = 'move'`).
Talabnoma va qaytarish eskicha; «Ko'chirish» tugmasi boshqa xodimga
chizilmaydi, server ham 403 beradi (`sales.fix` — faqat administratorda).

**★ TALABNOMA YOZISH — XODIM BELGISIDA** (zavod qarori, 2026-11;
`workers.can_mat_request`, Xodimlar → «Xom ashyo talabnomasini
yozadi», standarti `true`). Xom ashyo mudiri talabnomani o'zi yozib,
o'zi chiqarib yuborishi mumkin edi — belgi olib tashlansa talabnoma va
qaytarishni YOZOLMAYDI (server 403, tugmalar chizilmaydi), chiqarish va
sarf joyida. Tsex boshliqlarida yozish ochiq (`materials.request`).

**★ KASR SON — KATAKKA XOM RAQAM** (2026-11; T26-1317). «Beriladi»
katagi so'ralgan son bilan to'ldiriladi va u `son()` bilan yozilardi —
«1,5» (vergul). `type="number"` uni o'qimaydi, katak BO'SH qoladi va
jimgina 0 bo'lib chiqib ketardi: butun sonlar berildi, kasrlari yo'q.
Endi qiymat `Number(x.qty)`, bo'sh yoki o'qilmagan katak esa yuborilmaydi
— «bermagan bo'lsangiz 0 yozing». Qoida: `type="number"` ga hech qachon
formatlangan son yozilmaydi.

**★ MATERIALLAR SPRAVOCHNIGI — MA'LUMOTNOMALARDA.** U kundalik ish
emas: material bir marta kiritiladi va keyin faqat nomi tuzatiladi —
katalog va mijozlar ro'yxati bilan bir xil. Ta'minot bo'limida esa kun
bo'yi kirim va talabnoma ochiladi, spravochnik ularning orasida turib
faqat chalg'itardi.

**Ombor qoldig'i bu bo'limda YO'Q**: javob «Omborlar» da va u yerda
har ombor o'z kartochkasidan ochiladi (`/materiallar.html?w=KOD`).
Sahifaning qoldiq ko'rinishi joyida qolaveradi — faqat menyuda
ikkinchi marta takrorlanmaydi.

---

## Bir martalik ma'lumot ko'chirishlar

Saytdan qilingan o'zgarishni keyingi deploy qaytarib qo'ymasligi uchun
`migration_flags` ishlatiladi:

```sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM migration_flags WHERE key = 'nom') THEN
    -- ...
    INSERT INTO migration_flags (key) VALUES ('nom');
  END IF;
END $$;
```

---

## Sinash

```bash
npm test
```

Lokal PostgreSQL kerak. Boshqa manzil: `TEST_ADMIN_URL`.
Har ishga tushirishda toza baza quriladi, migratsiya ikki marta o'tkaziladi
(idempotentlik), keyin server ko'tarilib so'rovlar HTTP orqali yuboriladi.

**Buni GitHub ham bajaradi** (`.github/workflows/test.yml`): har push va
har PR da toza PostgreSQL ko'tariladi, testlar yuriydi va migratsiya toza
bazada uch marta o'tkaziladi. Commit yonida yashil yoki qizil belgi
turadi.

⚠️ **Qizil natija deployni TO'XTATMAYDI** — Railway `main` ni baribir
deploy qiladi. To'xtatish uchun GitHub'da `main` himoyalanadi
(Settings → Branches) va o'zgarish PR orqali kiritiladi: shunda
tekshiruvdan o'tmagan kod `main` ga umuman yetib bormaydi.

Deploydan oldin qo'lda ham tekshiring:

```bash
# toza bazada uch marta
npm run erp:migrate && npm run erp:migrate && npm run erp:migrate
# eski baza ustida ham — bu «cannot drop columns from view» ni tutadi
```

---

## Keyingi qadamlar

Tartib muhim: modul ma'lumotsiz ishga tushmaydi, ma'lumot esa zavoddan
keladi. Shuning uchun avval kiritish, keyin modul.

1. **T/M ombor qoldig'i** — omborda hozir turgan mahsulotlar: konveyer
   raqami, mahsulot, soni, rangi, matosi, omborga kirgan sanasi.
2. **Mijozlar bazasi** — nomi, telefoni, regioni, kanali.
   (Ikkalasi ham Excel'da bo'lsa yuklash yoziladi, qo'lda terilmaydi.)
3. **Savdo** — YOZILDI (`sql/sales.sql`, `modules/sales.js`,
   `public/buyurtmalar.html`, `public/qarzdorlik.html`): buyurtma, bron
   (ombor, zahira va ishlab chiqarishdan), chiqarishni ombor mudiri
   nazorat qilishi va oraliq bo'yicha qarzdorlik.
4. **Kassa** — YOZILDI (`sql/cash.sql`, `modules/cash.js`,
   `public/kassa.html`): ikkita hisob, so'm va dollar, menejer
   qo'lidagi puli, harajat foyda-zarar oyi bilan. Mijoz balansi to'ldi.
   Harajat moddalari zavod ro'yxati bilan kiritildi; foyda-zarar va pul
   oqimi hisobotlari yozildi.
   **Ta'minotchilar ro'yxati FAYLDAN yuklanadi**
   (`POST /api/import/suppliers`, Ta'minot → Ta'minotchilar): zavod uni
   Excel'da yuritadi va o'ttiz ikkita qatorni qo'lda terib chiqish bir
   soatlik ish va o'nta xato bo'lardi. Mijozlar bilan bir xil yo'l —
   avval TEKSHIRIB ko'rsatiladi, xato qator bo'lsa hech narsa
   saqlanmaydi; qayta yuklashda yozilgani o'chmaydi, faqat bo'sh
   maydon to'ladi. Ustunlar sarlavhasidan topiladi, tartibi muhim
   emas. Yo'nalish KODI bilan ham, NOMI bilan ham yoziladi: zavod
   faylida ustun «TURI» deb ataladi va ichida «Qadoqlash materiali»
   turadi, kod emas. Matn bo'lib yopishtirish ham qoldi — bitta-ikkita
   qator uchun fayl yasash ortiqcha.

   **Ta'minotchining BOSHLANG'ICH QARZI** (`suppliers.opening_debt`, `$`)
   — tizim ishga tushgan kundagi holat. Mijozning `opening_debt` i
   bilan bir xil mantiq va bir xil sabab: shusiz kassadan qilingan
   birinchi to'lov ta'minotchini MINUSGA tushirardi — biz unga
   qarzdor bo'lganimiz hech qayerda yozilmagan edi.

   Maydon ISHORALI va tomoni mijoznikiga **TESKARI**: musbat —
   KORXONA ta'minotchiga qarzdor (odatiy hol: mol olindi, puli
   berilmadi), manfiy — ta'minotchi korxonaga qarzdor (oldindan
   to'lov). Kartochkada maydon ostida qaysi tomon ekani yozilib
   turadi — ishorali maydonda minus qo'yishni unutgan odam qarzni
   teskari tomonga yozib qo'yardi va buni keyin hech narsa aytmasdi.

   Ikki yo'ldan kiritiladi, mijoz bilan bir xil: **kartochkadan**
   («Boshlang'ich qarz» + «Qarz sanasi») va **fayldan** («Qarzdor» va
   «Haqdor» alohida ustun, yoki bitta ustunda minus bilan). Qayta
   yuklashda yozilgani O'CHMAYDI, kartochkadan esa tuzatiladi ham,
   tozalanadi ham — bo'sh qoldirilgani «tegma» emas, «yo'q» degani.

   **Qarzdorlik hisoboti** (`v_supplier_ledger`,
   `/taminot-qarzdorlik.html`) — mijozlarniki bilan BIR XIL shakl:
   aylanma-saldo qaydnomasi (ОСВ), ya'ni `boshiga · davr ichida ·
   oxiriga`, har biri ikki ustun bo'lib. Qator bosilsa harakatlari va
   yugurib boradigan qoldiq chiqadi; to'lov raqami bosilsa **chiqim
   orderi** alohida oynada ochiladi (pastda).

   **★ TOMONI MIJOZNIKIGA TESKARI** — ta'minotchi PASSIV hisob:

     **Haqdor** (kredit) — bizning qarzimiz OSHADI: boshlang'ich qarz,
     kelgan mol (kirim hujjati yozilganda).
     **Qarzdor** (debet) — qarzimiz KAMAYADI: to'lov; oldindan to'lov
     ham shu tomonda.

         boshiga + haqdor − qarzdor = oxiriga

   **Boshlang'ich qoldiq «Davr boshiga» ning ichida** va haqdor
   aylanmasiga qo'shilmaydi — mijozlar hisoboti bilan aynan bir xil
   qoida va bir xil sabab (izoh yuqorida, «★ BOSHLANG'ICH QOLDIQ»).

   Saldo = `kredit − debet`, ya'ni musbat bo'lsa BIZ qarzdormiz —
   `v_supplier_debt.balance` bilan bir xil raqam. Sahifa ostida
   ikkalasining ma'nosi yozilib turadi: mijozlar hisobotiga o'rgangan
   ko'z bu yerda tomonni teskari o'qib qo'yardi.

      **Qarzi ro'yxatda turadi** (`v_supplier_debt.balance` =
   `boshlang'ich qarz + KELGAN MOL − to'langani`): «kimga qancha
   qarzmiz» ta'minotchilar sahifasidagi birinchi savol. View
   `sql/materials.sql` da, `cash.sql` da ham, `purchasing.sql` da ham
   EMAS: u `cash_ops` ni ham, kirim hujjatini ham o'qiydi va ikkinchisi
   migratsiyada eng oxirida yaratiladi (mijoz balansining `cash.sql` ga
   ko'chgani bilan bir xil sabab).

      **Yo'nalish nomlari zavodnikidek** (`supplier_categories`): MDF,
   Furnitura, Mato, Lak, Qadoqlash materiali, Oyna, Yarim tayyor
   mahsulot, Xizmat, Boshqa. Kod ham nom bilan bir xil — aks holda
   ekranda MDF turib, import matnida LDSP yozilardi. «Yarim tayyor
   mahsulot» (po'kak, rezina, plastmas oyoq, stul karkasi, smala) —
   zavodning eng katta guruhlaridan biri, «Boshqa» ga qo'shilsa
   bo'linish yo'qolardi.

## Ochiq savollar — zavoddan javob kutilmoqda

Bular hal bo'lmaguncha tegishli kod YOZILMAYDI: javobsiz taxmin qilib
qo'yilgan qoida keyin jimgina noto'g'ri ishlaydi.

**Xom ashyo spravochnigi** (ombor moduli shundan boshlanadi)
- ✅ HAL BO'LDI: **har rang ALOHIDA material** (zavod qarori).
  `LDSP 16mm oq` va `LDSP 16mm venge` — ikkita qator, har birining o'z
  qoldig'i va o'z narxi. Rang ustun EMAS: ustun bo'lsa qoldiq material
  bo'yicha yig'ilib, «oq LDSP tugadi» degan savolga javob bo'lmasdi.
  Tayyor mahsulotdagi `color` bilan adashtirmaslik kerak — u yerda rang
  konverning xususiyati, bu yerda esa materialning O'ZI boshqa.
- Ro'yxat Excel'dan yuklanadi (qo'lda terilmaydi). Kerakli ustunlar:
  nomi · o'lchov birligi (dona, m², kg, rulon…). Ixtiyoriy:
  **ta'minotchi** · turkum · kod · izoh.
- ✅ HAL BO'LDI: **tsex va bo'lim MATERIALDA umuman yozilmaydi**
  (zavod qarori, 2026-09) — javob ombordan chiqadi, pastda.
- Hali yo'q: **turkum** ustuni zavod faylida yo'q — material
  kiritildi, turkumi esa saytdan qo'yiladi.

**★ «SHU BO'LIM QAYSI MATERIALNI ISHLATADI» — OMBORDAN, RO'YXATDAN
EMAS** (`warehouses.section_id`, zavod qarori 2026-09). Ertaga Arra
bo'limi materialni konverga biriktiradi va unga to'qqiz yuz qatorlik
spravochnik emas, o'zi ishlatadigan o'ttiztasi kerak.

Ikki yo'l bor edi. Birinchisi — har MATERIALGA qaysi tsex va qaysi
bo'lim ishlatishini yozib chiqish. To'qqiz yuz qator QO'LDA
to'ldiriladi, mahsulot o'zgarsa ro'yxat jimgina yolg'on bo'lib qoladi
va eng yomoni — to'lmaguncha umuman ishlamaydi: bo'sh katak «hamma
joyda» degani, ya'ni ro'yxat baribir to'qqiz yuztaligicha turaveradi.

Ikkinchisi — SHU, va zavod shuni tanladi: javob omborning O'ZIDAN
chiqadi. Ombor mudiri Arraga 100 list LDSP berdi — o'sha zahoti LDSP
Arraning ro'yxatida turadi. Hech kim hech narsa E'LON QILMAYDI va
ro'yxat eskirmaydi; mexanizm ham yangi emas — zavodda bo'lim
omborlari allaqachon bor (`TSEX-KOR-ARRA`, `TSEX-STU-ZBOR`,
`TSEX-STU-LAK`, `TSEX-STU-QOPL`).

Ustun IXTIYORIY: bo'sh bo'lsa ombor butun tsexniki (Korpus tseh
ombori, Lak tseh ombori) yoki butun zavodniki (Xom ashyo, MDF,
Furnitura). Bog'lash bir martalik (`migration_flags`: `ombor-bolim`)
va BO'LIM KODI bo'yicha, nomi bo'yicha emas — nom saytdan
o'zgartiriladi (`production-seed.sql` da «Zborka karkas» bir marta
shunday qayta nomlangan) va o'shanda bog'lanish jimgina bo'sh qolib
ketardi.

**Ro'yxat HARAKATDAN chiqadi, QOLDIQDAN emas** (`material_moves`,
`/api/materials?warehouse_id=`). `v_material_stock` nol qoldiqni
tashlab yuboradi (`HAVING SUM(qty) <> 0`) — ro'yxat undan olinsa
bugun javonda turgani bilan cheklanib qolardi va sarflanib bo'lingan,
ertaga yana so'raladigan material yo'qolardi.

**★ NARX HARAKAT QATORIDA, MATERIALDA EMAS** (`material_moves.price`,
zavod qarori 2026-09). Materialning O'ZIDA narx ustuni bo'lishi mumkin
emas: bugun LDSP 250 000 so'm, ertaga 270 000 — ustun bo'lsa keyingi
kirim eski qoldiqning bahosini ham jimgina o'zgartirib yuborardi va
omborning kechagi qiymati bugun boshqacha chiqardi. Shuning uchun narx
KIRIM qatorida turadi va o'sha qator bilan qotib qoladi;
`material_suppliers` da narx yo'qligining sababi ham shu.

Narx faqat KIRIMDA ma'noga ega: boshlang'ich qoldiqda (javon qancha
turadi) va ta'minotchidan kelganda (qancha to'landi). **Chiqimda
yozilmaydi** — sarflangan materialning bahosi kirimlardan hisoblanadi,
aks holda ombordan chiqarayotgan odam har safar narx terib o'tirardi va
bitta xato raqam butun tannarxni buzardi.

**Valyuta va kurs — kassadagi idiom** (`cash_ops`): MDF dollarda
olinadi, mahalliy yelim so'mda. Hisob-kitob baribir dollarda
(`price_usd`, generated), lekin kiritayotgan odam O'ZI ko'rgan raqamni
yozadi. Kurs **hujjat bo'yicha bitta**: o'sha kunning kursi baribir
bitta va uni har qatorda qayta terish bitta xato raqam uchun o'nta
imkoniyat berardi. Kurs qator bilan qotadi — ertaga kurs o'zgarsa
kechagi kirim qayta hisoblanmaydi. So'mdagi narxning kursi **shart**
(`material_moves_rate_check`): kursi yo'q so'm dollarga aylanmaydi va
qator qiymatsiz qolardi, omborning jami summasi esa buni aytmasdi —
shunchaki kamayib turardi. Kurs oldindan to'ldiriladi: kassa va ombor
kursining YANGIROG'I (`/api/materials/ref` dagi `rate`).

**Narx IXTIYORIY**: javonda turgan materialning bahosi hali ma'lum
bo'lmasligi mumkin va bu qatorni kiritishga to'siq bo'lmasligi kerak.
Nol yozish yo'l emas edi — u «bepul» degani bo'lib qolardi. Narxsiz
qator **o'rtachaga umuman qo'shilmaydi**: na surat, na maxraj. Shuning
uchun narxsiz qatorlar SONI ombor sarlavhasida yoziladi («3 tasida narx
yo'q») — raqamning o'zi yolg'on emas, tushuntirilmagani yolg'on
bo'lardi.

`v_material_stock` dagi **narx — O'RTACHA kirim narxi**: `SUM(qty ×
narx) / SUM(qty)`, faqat KIRGAN qatorlar bo'yicha. Oxirgi kirimning
narxini olish yo'l emas edi: omborda ikki xil narxda kelgan bitta
material turadi va oxirgisi butun qoldiqning bahosini o'zgartirib
yuborardi.

**★ NARX OMBORDAN OMBORGA KO'CHADI** (zavod qarori, 2026-10;
`chiqishNarxi`, `modules/materials.js`). Tsex omborlarida narx
UMUMAN yo'q edi va sababi mexanizmda: materialga tsex omboriga
talabnoma yoki ko'chirish bilan keladi, o'sha qatorda esa narx
yozilmasdi — o'rtacha narx faqat narxi BOR kirim qatorlaridan
hisoblanadi, ya'ni tsex javonining qiymati HAR DOIM bo'sh chiqardi
va «tsexda qancha pul turibdi» degan savolga javob bo'lmasdi.

Qo'lda narx qo'yib chiqish yo'l emas: narx materialning emas,
KIRIMNING xususiyati — bugun LDSP 250 000, ertaga 270 000. Qo'lda
yozilgan raqam ertasigayoq haqiqatdan uzilardi va uni har
ko'chirishda qayta terib o'tirish kerak bo'lardi.

Javob mexanizmning O'ZIDA: material ombordan chiqqanda uning
tannarxi o'sha paytda MA'LUM — manba omborning o'rtacha kirim narxi.
U harakat qatoriga yoziladi va qator bilan QOTIB qoladi (kursning
operatsiya bilan qotishi bilan bir xil idiom): ertaga zavod ombori
qimmatroq narxda to'lsa, tsexga kecha ketgan material qayta
baholanmaydi.

**Bitta qator — bitta narx**: u beruvchi tomonda CHIQIM, qabul
qiluvchida KIRIM bo'lib o'qiladi (`v_material_flow` har qatorni ikki
marta ochadi). Chiqim qatorlari o'rtachaga umuman qo'shilmaydi
(`WHERE f.qty > 0`), ya'ni MANBA omborning narxi o'zgarmaydi — faqat
tsexniki to'ladi. Narxi yo'q bo'lsa NULL qolaveradi: nol yozish
«bepul» degani bo'lardi.

Eski ko'chirishlar bir martalik to'ldirildi (`migration_flags`:
`tsex-narx`) — manba omborning HOZIRGI o'rtachasi bilan, ya'ni bu
taxmin: o'sha kungi narx endi ma'lum emas. Zanjir bo'lgani uchun
(zavod ombori → tsex ombori → bo'lim ombori) bir necha marta
yuriladi va hech narsa o'zgarmagan joyda to'xtaladi.

**★ XOM ASHYO QOLDIG'I HAM AYLANMA** (zavod qarori, 2026-10;
`GET /api/materials/stock` dagi `from`/`to`). Mudir javondagi raqamni
ko'radi-yu, «shu oyda qancha keldi, qancha ketdi» degan savolga javob
topolmasdi: harakatlar tabiga o'tib, bitta material bo'yicha ko'z
bilan qo'shib chiqish kerak edi.

Tayyor mahsulot qoldig'i bilan AYNAN bir xil idiom va bir xil
ogohlantirish: **kirdi va chiqdi tanlangan ORALIQ bo'yicha**,
**qoldiq, narx va summa esa HOZIRGI holat**. Boshqacha bo'lishi
mumkin emas — «1-sentabrdagi qoldiq» boshqa savol va uni oraliq
filtri bilan aralashtirib bo'lmaydi; sahifa buni o'zi yozib turadi.

**Ikki ustun FAQAT oraliq tanlanganda chiziladi**: aks holda ikkita
nol ustun turib, nimani anglatishi hech qayerda yozilmasdi. Shu
sababdan so'rovda ham shart bor — oraliq berilmasa aylanma UMUMAN
hisoblanmaydi va ro'yxat eskicha, faqat javondagisi bo'lib turadi.

**★ CHOP ETISH VA «FAQAT FAKT»** (zavod qarori, 2026-10). Qoldiq IKKI
savolga javob beradi va ularning qog'ozi boshqa: «davr ichida nima
o'tdi» — aylanma; «javonda nima turibdi» — inventarizatsiya.
Ikkinchisi javon oldiga olib boriladi va u yerda ekran yo'q, ya'ni
varaqning O'ZI qaysi ombor, qaysi oraliq va qaysi filtr bilan
olinganini aytishi kerak (qarzdorlik hisoboti bilan bir xil idiom:
`print-head`, `print-only`).

**«Faqat fakt»** belgisi qo'yilsa qoldig'i nol qator chizilmaydi (u
`FULL JOIN` dan keladi — oraliqda kirib, o'sha oraliqda chiqib
ketgani) va AYLANMA ustunlari ham yopiladi. Ikkalasi bir varaqda tursa
qator «kirdi 40, qoldiq 0» bo'lib, sanoq varag'i yana savol beradigan
hujjatga aylanardi. Qoldiq, bron va summa HOZIRGI holat — ular
oraliqdan qat'i nazar to'g'ri va o'z joyida qoladi.

**Belgi SERVERGA bormaydi**: qoldiq so'rovida LIMIT yo'q va
qatorlarning hammasi sahifada turadi (saralash bilan bir xil sabab) —
javob bosilgan zahoti chiqadi. Yig'indi ham o'zgarmaydi: u javondagini
sanaydigan manbadan keladi va yashirilayotgan qatorlar unga baribir
nol qo'shardi. Ikkala sahifada ham bir xil (`/ombor.html` va
`/materiallar.html`): bittasida bo'lib, ikkinchisida bo'lmasa
mudirning qo'lida ikki xil varaq bo'lardi.

**View'ga TEGILMADI**: aylanma `v_material_flow` dan CTE bilan
olinadi va `v_material_stock` ga `FULL JOIN` qilinadi. Sabab ikkita.
Birinchisi — 2-qoida: view'ni o'zgartirish migratsiyani
qimirlatardi, bu esa shunchaki filtr uchun ortiqcha xavf.
Ikkinchisi tayyor mahsulot qoldig'idagi bilan bir xil: `FULL JOIN`
kelib, o'sha davrning O'ZIDA sarflanib bo'lingan materialni ham
qatorda saqlaydi — `v_material_stock` nol qoldiqni tashlab yuboradi
(`HAVING SUM(qty) <> 0`) va u ro'yxatdan butunlay tushib ketardi.

**Qidiruv endi KOD bo'yicha ham** (`materials.code`): zavodda uch
yuzdan ortiq nom bor va mudir ko'pincha kodni yozadi —
spravochnikdagi qidiruv bilan bir xil shart. Tayyor mahsulot
omborida ham qidiruv MAHSULOT nomi va TURI bo'yicha ishlardi, lekin
katakdagi yozuv faqat rang, mato va konveyer raqamini aytardi:
mudir mahsulot bo'yicha izlash mumkinligini bilmasdi.

**★ MOL HUJJAT BILAN KIRADI** (`mat_receipts`, `M26-0001`, xom ashyo
sahifasidagi **«Kirim»** tabi; zavod qarori 2026-09). Boshlang'ich
qoldiq bir martalik ish va u bajarilib bo'ladi; kundalik hayotda
material omborga ta'minotchidan keladi. Ilgari buning yo'li yo'q edi:
qoldiq bir marta kiritilib, keyin faqat KAMAYARDI — tsex boshlig'i
sarfni yozgani sayin raqam minusga tushib borardi va ekrandagi qizil
raqam «kirim hujjati yozilmagan» degan belgidan boshqa narsa
aytmasdi.

Kirim IKKI ishni BIRGA qiladi va shu sababdan alohida modul emas:
**omborni to'ldiradi** va **ta'minotchining oldidagi qarzni
oshiradi**. Biri ishlab, ikkinchisi jim qolsa farq faqat oy oxirida,
solishtirma dalolatnomada bilinardi.

**Alohida qator jadvali yozilmadi.** Qatorlar `material_moves` ning
O'ZIDA turadi (`doc_kind = 'receipt'`, `doc_id` — hujjat). Sabab
qoldiq bilan bir xil: «omborda qancha bor» degan savol BITTA manbadan
hisoblanishi kerak — qatorlar ikkinchi jadvalda tursa har kirimni
harakatga ko'chirish kerak bo'lardi va ikki ro'yxat bir kun
bir-biridan ajralib ketardi: hujjatda 100 list, qoldiqda 90.
`doc_id` ustuni boshidanoq hujjat uchun ajratilgan edi; yoniga
`doc_kind` qo'shildi, chunki talabnoma ham, kirim ham o'z jadvalida
1-raqamli qatorga ega bo'ladi.

**★ KIRIM FAQAT ZAVOD OMBORIGA** (zavod qarori, 2026-09): Xom ashyo,
MDF va Furnitura — tsexga biriktirilmagan uchtasi. Mol ta'minotchidan
ZAVODGA keladi; tsex omboriga esa u boshqa yo'ldan boradi — zavod
omboridan TALABNOMA bilan. Ikkala yo'l ochiq qolsa bitta material
zavod qoldig'idan UMUMAN o'tmagan holda tsexda paydo bo'lardi va
«ombordan bugun nima chiqdi» degan savol javobsiz qolardi.

Ochilmada ham o'n to'rtta ombor emas, uchtasi turadi — qolgan o'ntasi
javobi bo'lmagan savol bo'lardi. Ro'yxat qisqarishi QULAYLIK,
tekshiruv esa SERVERDA: id ni qo'lda yuborsa ham qabul qilinmaydi.
Zavod ombori `shop_id` siz turgani bilan ajraladi — ombor
kartochkalari guruhlanishi bilan AYNAN bir xil shart, aks holda bitta
ombor bir ekranda zavodniki, boshqasida tsexniki bo'lib turardi.

**★ TA'MINOTCHI MAJBURIY.** Ta'minotchisi yo'q kirim omborni
to'ldirib, qarzni jimgina tashlab ketardi — mol keldi, qarz esa hech
qayerda yozilmadi. Ta'minotchisiz material omborga faqat
BOSHLANG'ICH QOLDIQ bo'lib kiradi (uning «qayerdan» i yo'q).

**★ NARX HAM MAJBURIY, va aynan shu yeri boshlang'ich qoldiqdan FARQ
qiladi.** Qoldiqda narx ixtiyoriy: javonda turgan materialning bahosi
hali ma'lum bo'lmasligi mumkin va bu qatorni kiritishga to'siq
bo'lmasligi kerak. Kirimda esa narx — QARZNING O'ZI. Valyuta va kurs
HUJJAT bo'yicha bitta (boshlang'ich qoldiq va kassadagi order bilan
bir xil idiom), kurs qator bilan QOTADI. Jami saqlashdan OLDIN
ko'rinadi: bir nol ortiqcha yozilgani aynan shu yerda bilinadi,
ta'minotchining qarzida emas.

**Material OCHILMADAN emas, QIDIRUVDAN tanlanadi** — zavodda to'qqiz
yuz material bor va telefondagi ochilmada ularni aylantirib topib
bo'lmaydi (konverga xom ashyo biriktirish oynasi bilan bir xil
qoida).

**O'CHIRILMAYDI, bekor qilinadi**: hujjat ham, uning qatorlari ham
BIRGA — ikkinchisi qolib ketsa hujjat qarzdan chiqar, material esa
omborda turaverardi. Sabab so'raladi. Qoldiqdan ham, qarzdan ham
chiqadi; tarixda esa qoladi, chunki pulga tegadigan o'chirilgan qator
savol qoldirardi.

Huquqi **`materials.manage`** — xom ashyo ombori xodimi va
administrator. Tsex boshlig'ida u yo'q: u sarfni yozadi, mol qabul
qilishni emas. Ombor doirasi bu yerda ham CHEGARA: id ni qo'lda
yuborib boshqa tsexning omboriga kirim yozib bo'lmaydi.

Ta'minotchi qarzdorligi lentasida kirim HAQDOR tomonda turadi va
qatorda hujjat raqami yoziladi — «bu 3 400 dollar qayerdan chiqdi»
degan savolga jadvaldagi raqamning o'zi javob bermaydi (dalolatnomadagi
yuk xati bilan bir xil sabab). To'lov raqami bosilsa kirim orderi
ochiladi, kirim raqami esa faqat yoziladi: hujjatning alohida sahifasi
yo'q, u xom ashyo modulining ichida ochiladi.

**★ MOL HUJJAT BILAN QAYTADI HAM** (`mat_returns`, `QT26-0001`, xom
ashyo sahifasidagi **«Ta'minotchiga qaytarilgan»**; zavod qarori
2026-10). Brak chiqadi, o'lchami to'g'ri kelmaydi, ortiqcha kelgani
qaytariladi — va buning yo'li YO'Q edi. Ikki yomon chora qolardi: yo
kirim hujjati butunlay bekor qilinardi (holbuki molning qolgani
javonda turibdi va qarzning o'sha qismi haqiqiy), yo sanoq bilan
hisobdan chiqarilardi — o'shanda ombor to'g'ri bo'lardi-yu,
ta'minotchining qarzi o'z joyida qolardi va biz qaytarib bergan mol
uchun ikkinchi marta to'lab yurardik.

**QAYTARISH — KIRIMNING TESKARISI** va shu sababdan AYNAN o'sha
oynadan yoziladi (`kirimOch('return')`, `kMod`): ta'minotchi, ombor,
sana, valyuta, kurs, material qidiruvi, soni, narx va «jami» — hammasi
bir xil, farqi faqat YO'NALISHIDA. Ikkinchi oyna yozilsa qidiruv, kurs
va jami hisobi ikki joyda turardi va biri ertaga ikkinchisidan ajralib
ketardi (yuk xati hujjatining bitta faylda turgani bilan bir xil
idiom).

Hujjat IKKI ishni birga qiladi, kirim bilan AYNAN bir xil sababdan:
**omborni kamaytiradi** va **ta'minotchining qarzini kamaytiradi**.
Qatorlari ham alohida jadvalda emas, `material_moves` ning O'ZIDA
(`doc_kind = 'return'`, `from_kind = 'warehouse'`, `to_kind =
'supplier'`) — «omborda qancha bor» degan savol bitta manbadan
hisoblanishi kerak.

**★ SABAB MAJBURIY** (`mat_returns.note NOT NULL`) — kirimdan FARQI
shu. «Nega qaytarildi» degan savol ta'minotchi bilan solishtirishda
birinchi beriladi va javobi HUJJATNING O'ZIDA turishi kerak: audit
jurnalida yozuv bor, lekin u ombor xodimiga ochilmaydi. Kirimda
bunday savol yo'q — mol keldi.

**★ NARX HAM MAJBURIY, va u QARZNING O'ZI**: nechta qaytgani emas,
QANCHAGA qaytgani qarzni kamaytiradi. Raqam o'rtacha kirim narxidan
OLINMAYDI va olinishi ham kerak emas — o'rtacha BIZNING hisobimiz,
qaytarishdagi narx esa ta'minotchi bilan KELISHILGANI; u hujjat bilan
qotadi. Valyuta va kurs hujjat bo'yicha bitta, kurs qator bilan
qotadi (kirim bilan bir xil idiom).

**★ ZAVOD OMBORIDAN** (Xom ashyo, MDF, Furnitura) — kirim bilan bir
xil qoida va bir xil sabab: mol ta'minotchidan ZAVODGA keldi va unga
zavoddan qaytadi. Tsexda topilgan brak avval zavod omboriga
qaytariladi, aks holda material zavod qoldig'idan UMUMAN o'tmagan
holda ta'minotchiga ketardi.

**★ TO'SIQ BU YERDA HAM** (`yetarlimi`, `minus_material`): javonda
yo'q molni qaytarib bo'lmaydi — bunday yozuv qoldiqni minusga
tushirardi. Qoldiqni kamaytiradigan yo'l shu bilan OLTITA bo'ldi va
oltalasi ham bitta funksiyadan o'tadi.

**O'CHIRILMAYDI, bekor qilinadi**: qoldiq ham, qarz ham qaytadi,
hujjat esa tarixda qoladi. Huquqi **`materials.manage`** — javondagi
molni qaytarib beradigan odam o'sha molni qabul qilgan odam; tsex
boshlig'ida u yo'q. Ombor doirasi bu yerda ham CHEGARA.

Raqami **`QT26-0001`**: `Q` yolg'iz o'zi band (tizim qo'ygan konver
raqami `Q26-0007`), shuning uchun ikki harf — matras `MT` va sanoq
`SN` bilan bir xil sabab.

Ta'minotchi qarzdorligi lentasida qaytarish **QARZDOR** tomonda
turadi — to'lov bilan BIR tomonda: ikkalasi ham bizning qarzimizni
kamaytiradi. Qatorda sabab ham yoziladi, chunki jadvaldagi raqamning
o'zi «bu 200 dollar qayerdan chiqdi» degan savolga javob bermaydi.

**★ XOM ASHYO OMBORI RO'YXATDA OCHIQ** (zavod qarori, 2026-09).
Boshlang'ich qoldiq omborning ICHIDA kiritiladi — mudir «Arra ombori»
kartochkasini bosadi va o'sha zahoti o'sha omborning qoldig'ida turadi
(`/materiallar.html?w=TSEX-KOR-ARRA`). Ilgari material ombori KODDA
«rejada» bo'lib turardi (`kind === 'fg'`) va yopiq kartochka ishni
to'xtatardi.

**★ KARTOCHKALAR TURI BO'YICHA GURUHLANADI** (zavod qarori, 2026-09).
Ro'yxat o'n to'rtta kartochkaga yetdi va ular ARALASH turardi: T/M
ombor → xom ashyo → vitrinalar → tsex omborlari. Mudir o'z javonini har
safar ko'z bilan terib olardi. Uchta savol, uchta guruh:

    TAYYOR MAHSULOT    T/M ombor va vitrinalar — nima SOTILADI
    ZAVOD OMBORLARI    Xom ashyo · MDF · Furnitura — zavodga nima KELADI
    TSEX OMBORLARI     tsexi biriktirilganlari — tsexda nima TURIBDI

Guruh **SERVERDA** hal qilinadi (`kind` va `shop_id` dan), sahifada
emas: qoida ikki joyda yozilsa ertaga qo'shilgan ombor bir ekranda bir
guruhda, boshqa ekranda boshqasida turardi (navbat belgisi bilan bir
xil qoida). Sahifa guruhlarni SERVER tartibida ochadi va oldindan sanab
qo'ymaydi — yangi tur qo'shilsa u o'zi paydo bo'ladi.

**★ TARTIB QOTIB TURADI** (zavod qarori): qoldig'i bor ombor tepaga
CHIQARILMAYDI. Mudir kechagi kartochkani o'sha joyidan topsin — ombor
to'lgani sayin joyi o'zgaradigan ro'yxatda har safar qidirishga to'g'ri
kelardi (tsex ekranidagi «faqat ketma-ketlik bo'yicha» bilan bir xil
sabab). Bo'sh ombor ham o'z o'rnida qoladi.

**Ikki xil ombor — ikki xil hisob**: tayyor mahsulot ombori KONVER
sanaydi, xom ashyo ombori esa MATERIAL. Kartochkadagi raqam shu sababdan
boshqa jadvaldan olinadi va havolasi ham boshqa sahifaga olib boradi.
Materialda «nechta dona» degan savol YO'Q — bittasi kg, bittasi list,
bittasi rulon va qo'shib bo'lmaydi (dona/komplekt bilan bir xil sabab),
shuning uchun kartochkada NOMLAR soni turadi: «12 nom · $4 300».

**Doira ham ikki xil**: tayyor mahsulotda VITRINA bo'yicha (tsex doirasi
borga faqat T/M ombor), materialda esa TSEX bo'yicha — tsex boshlig'ining
ombori o'z tsexida turadi va u uni ko'rishi kerak. Shart xom ashyo
modulidagi bilan AYNAN bir xil (`/api/materials/ref`), aks holda bitta
ombor ikki ekranda ikki xil javob berardi.

**Huquqi `materials.view`** — TSEX omborlariniki bilan bir xil, va u
`sql/warehouse.sql` da, DOIMIY qoida bo'lib turadi. Ilgari
`warehouse.material` edi: u xom ashyo MODULIDAN oldin yozilgan va modul
kelgach ikki ro'yxat ajralib qoldi — o'sha omborni xom ashyo xodimi
modul ichida ko'rar, Omborlar ro'yxatida esa ko'rmasdi. T/M ombor
mudiriga esa `materials.view` ALOHIDA berildi: zavod qarori «ombor
mudiri zavodning HAMMA omborini ko'radi» degan edi va uni refaktoring
jimgina bekor qila olmaydi — faqat KO'RISH, chunki `materials.manage`
unda yo'q.

**Bu bir martalik ko'chirish EMAS, doimiy qoida.** Birinchi urinishda
huquq `migration_flags` bilan qo'yilgan edi va ikkinchi migratsiyada
`warehouse.sql` uni qaytarib eskisiga o'zgartirib qo'ydi — bayroq esa
allaqachon qo'yilgani uchun tuzata olmadi. Bayroq O'TMISHDAGI
ma'lumotni tuzatadi, kodda turadigan qoidani emas (PIN izi va oylik
doirasi bilan bir xil idiom). Omborning OCHILISHI esa bayroq bilan
(`xom-ombor-ochiq`): zavod ertaga birontasini yopsa keyingi deploy uni
qaytarib ochmasin.

**`perm IS NULL` ham HUQUQ** (`COALESCE(w.perm, 'warehouse.view')`): u
«`warehouse.view` yetarli» degani va tekshirilishi kerak. Ilgari bo'sh
katak har kimga ochiq deb o'qilardi va xom ashyo xodimi ro'yxatga
kirgan zahoti T/M ombor kartochkasini ko'rardi — bosganda esa
`/ombor.html` uni ichkariga kiritmasdi: ekranda ochilmaydigan havola
turardi.

**★ KONVERGA XOM ASHYONI TSEX BOSHLIG'I BIRIKTIRADI** (zavod qarori,
2026-09; `POST /api/materials/unit/:id/consume`, `/harakat.html` dagi
▣ tugmasi). Sarf ombor xodimining ishi emas: materialni konverga kim
sarflaganini faqat tsexda turgan odam biladi va u kun bo'yi AYNAN shu
ekranda — bo'limlar ro'yxatida — turadi. Alohida sahifa qilinsa
boshliq ikki ekran orasida yurardi va ko'pincha umuman yozmasdi;
yozilmagan sarf esa tannarxni butunlay yo'qotadi.

**Tugma o'tkazish tugmasining YONIDA va KICHIK** (`.ic`): boshliq
kuniga o'nlab marta o'tkazadi va bir-ikki marta material biriktiradi —
ikkinchi katta tugma birinchisining joyini torraytirardi (jo'natishni
qaytarish tugmasi bilan bir xil sabab). **Faqat O'Z bo'limidagi
konverda**: kelayotgani hali qabul qilinmagan va unga material
sarflanmaydi.

Harakat `material_moves` da, boshqa hech qayerda: ombor → KONVER
(`to_kind = 'unit'`). Ombor qoldig'i shu bilan kamayadi va ikkinchi
jadval yozilmadi — «qancha bor» va «qancha ketdi» bitta manbadan
hisoblanadi. **Narx yozilmaydi**: sarflangan materialning bahosi
kirimlardan chiqadi (o'rtacha narx).

**Ombor RO'YXATI tartiblanadi, tanlab qo'yilmaydi**: konver turgan
BO'LIMNING ombori birinchi turadi, keyin o'sha bo'lim TSEXining
ombori — sahifa birinchisini oladi. Qattiq tanlab qo'yilmasligining
sababi: har bo'limda ham, har tsexda ham ombor bo'lishi SHART emas
(stul tsexida bo'limsiz ombor yo'q) va topilmasa oyna umuman
ochilmasdi. Ro'yxat DOIRA bilan chegaralangan — id ni qo'lda yuborib
boshqa tsexning omboridan yozib bo'lmaydi.

**★ OCHILMA EMAS, QIDIRUV.** Zavodda to'qqiz yuz material bor va
telefondagi ochilmada ularni aylantirib topib bo'lmaydi. Tartib
JAVOBNI oldinga chiqaradi: avval SHU OMBORDA turgani qoldig'i bilan,
keyin spravochnikning qolgani. Qidiruv yozilmaguncha butun
spravochnik chiqarilmaydi — omborda turgani odatda o'ntacha va javob
ko'pincha o'sha yerda.

**★ TO'SIQ QOLDIQ KAMAYADIGAN HAR JOYDA, faqat sarf yozishda emas**
(zavod qarori, 2026-10; `yetarlimi`, `modules/materials.js`). Kalit
(`minus_material`) ikki yo'lda turardi — konverga sarf va talabnoma
chiqarish — lekin qoldiqni kamaytiradigan yo'l BESHTA va qolgan
uchtasi TESKARI tomondan ishlaydi:

    kirim hujjatini bekor qilish   kelgan molni qoldiqdan olib tashlaydi
    boshlang'ich qoldiqni bekor    o'sha kirimni olib tashlaydi
    bekor qilingan sarfni tiklash  uni qaytadan ayiradi

Natijada kalit YOQILGAN bo'lsa ham qoldiq minusga tushaverardi, va
eng yomoni: sarfni bekor qilib, darrov tiklash to'siqni BITTA
bosishda chetlab o'tardi. **Yozilgan, lekin chetlab o'tiladigan
qoida — yozilmagan qoida bilan bir xil** (kassadagi kalit bilan bir
xil sabab).

Endi beshala yo'l ham `yetarlimi()` dan o'tadi va xabar HOLATGA
qarab o'zgaradi: sarfda «avval kirim yozing», bekor qilishda esa
javob boshqa — «bu qoldiqdan allaqachon sarflangan, avval o'sha
sarfni bekor qiling». Birinchi maslahat u yerda yo'l emas edi:
kirim yozish bekor qilinayotgan hujjatni tuzatmaydi.

**Ombor tomoni qaysi tarafda turgani qaraladi**: `moves/:id/cancel`
da ombor QABUL QILUVCHI tomonda bo'lsa bekor qilish chiqim bo'ladi,
`moves/:id/restore` da esa teskari — ombor BERUVCHI tomonda bo'lsa
(sanoqdagi «hisobdan chiqarildi») tiklash chiqim bo'ladi. Shart
`QOLDA` bilan bir xil joyda o'qiladi.

**★ O'TMISHDAGI MINUSNI KALIT TUZATMAYDI** — u faqat BUNDAN
KEYINGI chiqimni to'xtatadi (kassadagi bilan AYNAN bir xil qoida).
Kalit yoqilgandan keyin ham qizil raqam turgan bo'lsa, u o'sha
kungacha yozilgan sarf: tuzatish yo'li uchta va hammasi pastda
(«★ MINUS HUJJAT BILAN NOLGA KELADI»).

**★ QOLDIQDAN KO'P SARFLASH TO'XTATILMAYDI, lekin AYTILADI** (zavod
qarori). Material allaqachon kesilgan — yozuvni rad etish taxtani
qaytarmaydi, faqat yozuvni yo'qotadi. To'siq qo'yilsa modul birinchi
kundanoq ishlamasdi: tsex omborlari hozircha bo'sh va talabnoma
moduli hali yozilmagan. Minusga tushgan qoldiq esa **kirim hujjati
yozilmaganining BELGISI** bo'ladi va ekranda QIZIL bo'lib turadi —
ham oynadagi ro'yxatda, ham ombor qoldig'ida. Nolga qisish yolg'on
bo'lardi, yashirish esa xatoni ko'rinmas qilardi.

**★ SARF SONI JOYIDA TUZATILADI** (zavod qarori, 2026-11;
`POST /api/materials/consume/:id/fix`, konver pasportidagi **✎**).
C26-292 da korpus tsexi Owen oyoqni 76 ta deb yozgan, xato esa
xom ashyo tasdig'ida — konver qadoqlashda — topildi. ▣ faqat O'Z
bo'limidagi konverda, ya'ni tuzatish uchun konverni lakdan korpusgacha
orqaga haydash kerak bo'lardi. Endi qatorning O'ZI tuzatiladi: bo'lim,
ombor, kun va kim yozgani qoladi, farq o'z omboriga qaytadi; **0 —
butunlay bekor**. Sabab MAJBURIY, audit `consume-fix` (`edi`/`boldi`).
Doira bekor qilish bilan bir xil (konverning egasi tsexi, joyi emas)
**yoki QATOR YOZILGAN tsex** (zavod qarori, 2026-11; `sarfQatorDoira`):
qator yozilgan bo'limning yoki manba omborning tsexi doirada bo'lsa
ham ✎, bekor va tiklash ochiq — stol korpusniki, xato esa lakda
yozilgan va lak boshlig'iga «doirangizda emas» chiqardi.

**Adashib yozilgani O'CHIRILMAYDI, bekor qilinadi**: qoldiqdan
chiqadi, tarixda o'chirilgan holida qoladi (kassadagi operatsiya
bilan bir xil qoida). Sarf PULGA tegadi va yo'qolgan qator savol
qoldirardi — «men yozgan edim-ku».

**★ BEKOR QILINGANI TIKLANADI** (zavod qarori, 2026-10;
`POST /api/materials/consume/:id/restore` va `/moves/:id/restore`,
ekranda **↩**). Bekor qilish bitta bosish va u ham bexosdan bosiladi —
«×» o'tkazish tugmasining yonida turadi. Qaytaradigan joy esa YO'Q
edi: yagona chora o'sha sarfni QAYTADAN yozish bo'lardi va tarixda
ikkita qator qolardi — biri bekor qilingan, ikkinchisi yangi, boshqa
sana va boshqa odam bilan. Konveyer raqami bo'yicha tannarx yig'indisi
to'g'ri chiqardi-yu, «kim va qachon sarfladi» degan savolga ikkita
javob bo'lib qolardi.

**Tiklash YANGI QATOR YOZMAYDI**: o'sha qatorning O'ZI `ok` ga qaytadi
— sanasi ham, soni ham, kim yozgani ham o'sha holda qoladi. Audit
jurnalida esa uchala harakat ko'rinadi (`consume`, `consume-cancel`,
`consume-restore`): «kim bekor qildi va kim tikladi» degan savol
alohida javob talab qiladi.

Huquqi va doirasi bekor qilish bilan AYNAN bir xil, yo'li ham o'sha
ikkitadan: sarf konverning doirasidan (`materials.request`),
boshlang'ich qoldiq va sanoq tuzatishi esa omborning doirasidan
(`materials.manage`, shart `QOLDA` da — bitta joyda). Kirim hujjati va
talabnoma bu yerdan tiklanmaydi: ularning O'Z hujjati bor.

Tugma ikkala ekranda ham turadi — xom ashyo «Harakat» tabida va
konverga material biriktirish oynasida (`/harakat.html` dagi ▣):
bekor qilish ikkalasida ham bor va qaytarish faqat bittasida qolsa
odam uni ikkinchi ekranda qidirib yurardi.

**★ MINUS HUJJAT BILAN NOLGA KELADI** (zavod qarori, 2026-10;
`POST /api/materials/adjust`, xom ashyo qoldig'idagi **«⚖ Sanoq —
qoldiqni to'g'rilash»**). Minusni o'chiradigan uchta to'g'ri yo'l bor va
ularning hammasi MA'LUM SABABNIKI:

    mol kelgan, hujjati yozilmagan   →  KIRIM (ta'minotchi qarzi oshadi)
    tizimdan oldin javonda turgan    →  BOSHLANG'ICH QOLDIQ (qarzsiz)
    sarf adashib yozilgan            →  o'sha qatorni bekor qilish

To'rtinchi hol ham bor: sabab TOPILMADI. Material qayerdan kelgani
endi ma'lum emas, hech kim undan pul so'ramayapti va javonda nol
turibdi — ya'ni uchala yo'l ham yolg'on yozuv bo'lardi. Bunday qator
minusda qolib ketardi va qizil raqam har kuni ko'rinib turardi: ko'z
unga o'rganib qolgach YANGI va haqiqiy minus o'sha to'da orasida
ko'rinmay ketardi (bron belgisi bilan bir xil sabab).

**Raqam jimgina o'zgarmaydi — HUJJAT bo'lib o'zgaradi.** Qoldiqni
`UPDATE` bilan nolga qo'yish eng oson yo'l edi va eng yomoni: kim,
qachon va NEGA o'zgartirgani hech qayerda qolmasdi. Shuning uchun
tuzatish ham oddiy HARAKAT bo'ladi (`material_moves`) — sabab, sana
va xodim bilan, tarixda ko'rinadi va kerak bo'lsa bekor qilinadi.
**Sabab MAJBURIY**: tuzatish ombor qiymatiga tegadi.

Tomoni — `writeoff`, va u IKKI YO'NALISHDA ishlaydi:

    qoldiq MINUSDA    writeoff → ombor    «sanoq — hisobda yo'q edi»
    qoldiq ORTIQCHA   ombor → writeoff    «sanoq — hisobdan chiqarildi»

Ikkinchisi birinchisi bilan BITTA yo'ldan o'tadi: sanoqda ikkala farq
ham chiqadi va ikkita mexanizm yozilsa biri ertaga ikkinchisidan
ajralib ketardi (vitrinadan qaytarish hujjatining ikki tomonli
bo'lgani bilan bir xil sabab). Shu sababdan oynaning nomi «hisobdan
chiqarish» emas: u faqat bitta yo'nalishni atardi.

**★ NECHTAGA emas, NECHTA BO'LISHI KERAKLIGI yuboriladi** (`to_qty`). Farqni SERVER hisoblaydi: ekran ochilgandan keyin
kirim yozilgan bo'lsa, ekrandagi farq allaqachon eskirgan bo'lardi va
tuzatish qoldiqni boshqa tomonga og'dirib yuborardi. Sanoqda
beriladigan savol ham aynan shu: «javonda nechta chiqdi». Farqi yo'q
qator o'tkazib yuboriladi, xato emas.

**★ OYNA EKRANDAGI HAMMA QATORNI YIG'ADI** (zavod qarori, 2026-10),
faqat minuslarni emas: server ikkala yo'nalishni boshidanoq bilardi,
lekin ortiqcha chiqqan dona uchun EKRANDA joy yo'q edi va mudir uni
hech qayerda yoza olmasdi. Zavodda o'n to'rtta ombor va uch yuzdan
ortiq nom bor, shuning uchun varaq ustida qidiruv turadi va
«hammasini belgilash» faqat KO'RINIB turgan qatorlarga tegadi.

**Standartlar BOSHQA, va bu ataylab**: minusda javob allaqachon
ma'lum (javonda manfiy dona turmaydi, ya'ni nol) — qator belgilangan
holda ochiladi; qolganida esa HOZIRGISI turadi va qator
belgilanmaydi. Teskarisi qilinsa uch yuz qatorli varaqda bitta
tasodifiy «hammasini belgilash» butun javonni nolga tushirardi. Bo'sh
qoldirilgani ham «nol sanadim» emas, «tegmadim» degani: qator o'z
standartiga qaytadi.

**Son yozilgani qatorni O'ZI belgilaydi**: sanagan odam katakka
raqam yozib, yonidagi katakchani bosishni unutardi va saqlashda
o'sha qator jimgina tushib qolardi. Qatorni belgidan chiqarish ham
mumkin: sababi aniq bo'lgan minus kirim bilan tuzatiladi va oyna uni
majburlamaydi.

**Narx yozilmaydi**: hisobdan tashqari kelgan materialning bahosi
ma'lum emas, nol esa «bepul» degani bo'lardi — narxsiz qator
o'rtachaga umuman qo'shilmaydi (na surat, na maxraj), ya'ni omborning
qiymati o'z narxli kirimlaridan hisoblanaveradi.

Bekor qilish boshlang'ich qoldiq bilan BITTA yo'ldan
(`POST /moves/:id/cancel`): ikkalasi ham hujjatsiz harakat va ikkinchi
yo'l yozilsa bir kun biri ikkinchisidan ajralib ketardi. Huquqi
**`materials.manage`** — javonni sanaydigan odam; ombor doirasi bu
yerda ham CHEGARA.

**★ SARFNI TEKSHIRISH — KONVER PASPORTIDA** (zavod qarori, 2026-10;
`GET /api/materials/conveyor?no=`, `/konver.html` dagi **«Xom ashyo
sarfi»**). ▣ oynasi bitta BO'LAKNI ko'rsatadi, konver esa bo'linadi
va sarf qaysi bo'lakda turgani tasodif — ya'ni sarfni tekshiradigan
joy yo'q edi. Ro'yxat RAQAMNING hamma qatori bo'yicha (tannarx
qoidasi bilan bir xil): sana, material, soni, sarf paytidagi dona,
ombor · bo'lim, kim; bekor qilingani o'chirilgan holida. Ostida
material bo'yicha jami. **Narx faqat narx huquqida** (`materials.*`,
`purchasing.*`, `production.manage`, `cash.view`) — manba omborning
o'rtacha kirim narxi; savdo va ombor uchun pasportda pul yo'q.
**«Chop etish»** qog'ozga faqat shu kartochkani chiqaradi, sarlavhada
konver, mahsulot, kun-soat va chop etgan xodim.

**★ CHIQIB KETGAN KONVERGA HAM XOM ASHYO QO'SHILADI** (zavod qarori,
2026-11; pasportdagi **«+ Xom ashyo»**, `xqOch`, `public/konver.html`).
▣ faqat tsexda turgan konverda, chiqib ketgani u ro'yxatda yo'q va
yozilmay qolgan material tannarxdan tushib qolardi. Yo'l ▣ bilan BITTA
(`POST /unit/:id/consume`): ombor, doira, `yetarlimi` o'sha. Bo'lak —
raqamning eng katta qatori (tannarx raqam bo'yicha). **Faqat
administrator** (`sales.fix`, zavod qarori 2026-11): tsexdan chiqqan
(`status <> 'production'`) konverga sarfni server tsex boshlig'iga
qabul qilmaydi (403) — u ▣ da, tsexda yozadi. Sana tanlanadi
(standarti bugun) — ombor qoldig'i o'sha kundan kamayadi; tannarx esa
konver chiqqan oyda, ya'ni o'sha oyning foyda-zarari o'zgaradi.

**★ BEGONA BO'LIM — FAQAT XOM ASHYO** (zavod qarori, 2026-10;
`section_material_groups`, `sql/materials.sql`). SP suyanchig'iga mato
stul tsexining «Qoplash» bo'limida qoplanadi, lekin konver u yerga
MARSHRUT bilan bormaydi: harakat, muddat va topshirish o'zgarmaydi.
Bo'limlar ekranida Qoplash ostida «xom ashyo» ro'yxati turadi —
ishlab chiqarishdagi SP konverlari, qayerda turgani bilan, faqat ▣.
Sarf O'SHA bo'limga va uning omboridan yoziladi (`section_id` so'rovda,
`mehmonBolim`); doira — bo'limning tsexi. Qaysi bo'lim qaysi guruhga
— bazada, bir martalik (`migration_flags`: `qoplash-sp`).

**★ QOPLASH SARFISIZ T/M OMBORGA YO'Q** (zavod qarori, 2026-10;
`qoplamaYoqmi`, `modules/units.js`). Konver Qoplashdan marshrut bilan
o'tmagani uchun bo'limdagi savol (`xomYoqmi`) uni so'ramaydi — sarf
yozilmasa mato tannarxdan jimgina tushardi. Chegara oxirida: T/M
omborga JO'NATISHDA ham, QABULDA ham. Sarf konver RAQAMI bo'yicha
qaraladi (bo'lak tasodif); bekor qilingani hisoblanmaydi.

Huquqi **`materials.request`** — nomi shuni aytadi: «talabnoma yozish
va SARFNI yozish». Tsex boshlig'ida u allaqachon bor; huquqi yo'q
xodimda tugma umuman chizilmaydi va tekshiruv serverda.

**★ TANNARX QATOR BO'YICHA EMAS, KONVEYER RAQAMI BO'YICHA YIG'ILADI**
(zavod qarori, 2026-09). Modulning o'zi hali yozilmagan, lekin qoida
HOZIR kerak: bugun yozilayotgan sarf ertaga shu formulaga tushadi va
noto'g'ri yig'ilsa buni faqat oy oxirida, pul hisobida bilinardi.

Sarf yozuvi konverning O'SHA QATORIGA ilinadi (`material_moves`,
`to_kind = 'unit'`). Konver esa bo'linadi: 12 talikdan 8 tasi keyingi
bo'limga o'tsa, sarf ESKI qatorda — qolgan 4 tada — qoladi va ketgan
8 tada material yozuvi UMUMAN bo'lmaydi. Qaysi bo'lakda turishi
TASODIF, shuning uchun «shu qatorning tannarxi» degan savolning javobi
yo'q. Raqam esa bo'linmaydi: bo'lak — joylashuv yozuvi, mahsulot emas,
u bo'linadi va qayta qo'shiladi; raqam mahsulotning USTIGA yozilgan va
o'zgarmaydi (zavod uni shunday yuritadi).

    konverning jami materiali  =  o'sha RAQAMNING hamma qatori bo'yicha
                                  SUM(qty × o'rtacha kirim narxi)
    donaga tannarx             =  jami ÷ raqamning umumiy donasi

**★ LEKIN BU FORMULA KONVER TUGAGANDA to'g'ri** — hammasi hamma
bo'limdan o'tgach. YO'LDA turganda bo'laklar bir xil emas: 12 talikdan
Zborkaga ketgan 4 tasi lakdan o'tsa, lak AYNAN o'sha to'rttasiga
sepiladi va Shkurkada qolgan sakkiztasi uni ko'rmagan. Jami ÷ 12 desa
lak puli lak ko'rmagan sakkiztaga ham taqsimlanardi — va o'sha 4 tasi
mijozga chiqib ketsa, ularning tannarxi kam bo'lib yozilardi.

Shuning uchun **har sarf yozuvida o'sha paytdagi DONA SONI turadi**
(`material_moves.unit_qty`). Donani keyin hisoblab bo'lmaydi:
qatorning `qty` si bo'linganda ham, birlashganda ham o'zgaradi — bu
kursning operatsiya bilan qotib qolishi bilan bir xil idiom va bir xil
sabab. Faqat KONVERGA sarfda ma'noga ega; kirimda va ko'chirishda bo'sh
qoladi.

Shundan keyin ikkala savol ham javob topadi:

    bo'lakning donaga tannarxi  =  Σ (o'sha bo'lak o'tgan har sarf
                                      summasi ÷ o'sha sarfdagi dona)
    konverning jami tannarxi    =  Σ (hamma sarf summasi)

12 talik konverda Shkurkada 12 000 so'mlik shkurka, keyin 4 tasi
Zborkaga o'tib 4 000 so'mlik yelim, keyin o'sha 4 tasiga 20 000 so'mlik
lak:

    ketgan 4 ta   1 000 + 1 000 + 5 000  =  donaga 7 000
    qolgan 8 ta   1 000                  =  donaga 1 000
    jami          4×7 000 + 8×1 000       =  36 000  ✓ (12+4+20 ming)

Sakkiztasi keyin o'sha yo'ldan o'tib lak oladi va ikkala bo'lak
tenglashadi — ya'ni tugagan konverda yuqoridagi soddaroq formula bilan
BIR XIL javob chiqadi. Farq faqat YO'LDA ko'rinadi, va aynan o'sha
paytda pul hisobiga kerak bo'ladi: tugallanmagan ishlab chiqarish
qiymati (`/aylanma-kapital.html`) va bir qismi chiqib ketgan
buyurtmaning tannarxi.

12 ta stulga Zborkada 10 list LDSP berilgan bo'lsa (listi 250 000
so'm, jami 2 500 000): donaga 208 333, ketgan 8 taga 1 666 667,
qolgan 4 taga 833 333 — yozuv jismonan 4 talik qatorda tursa ham.

Yig'indi shu sababdan BO'LAKLARNI BIRLASHTIRIB o'qiladi: bo'laklar
uchrashganda qator birlashadi va bo'shab qolgani o'chiriladi, o'sha
paytda sarf tirik qatorga ko'chadi (`birlashtir`, `modules/units.js`)
— ya'ni raqam bo'yicha yig'indi bo'linishdan ham, qayta qo'shilishdan
ham o'zgarmaydi. Ilgari ko'chirilmasdi va yozuv yo'q konverga ilinib
qolardi: formula ishlagan bo'lardi-yu, javobi kam chiqardi.

Har bo'lim ALOHIDA yoziladi va takror bo'lmaydi: ketgan 8 ta keyingi
bo'limda o'z materialini yozadi, Zborkanikini ikkinchi marta emas
(`sections.needs_material` bo'lim bo'yicha so'raydi). Narx esa O'RTACHA
kirim narxi (`v_material_stock`) — oxirgi kirimniki butun qoldiqning
bahosini o'zgartirib yuborardi.

**✅ BRAK TANNARXGA KIRADI** (zavod qarori, 2026-10): material
CHIQQAN (bekor qilinmagan) donaga bo'linadi — brakning puli
qolganlarning ustiga tushadi.

**★ TANNARX HISOBOTI — HISOBOTLAR ICHIDA, ALOHIDA MODUL EMAS**
(zavod qarori, 2026-10; `modules/cost.js`, `GET /api/cost`,
`/tannarx.html`). Tannarx o'zi ma'lumot yaratmaydi — sarfdan, keyin ish
haqi va kassadagi harajatdan O'QIYDI. Uch bosqich:

    1  material       YOZILDI — sarf × manba omborning o'rtacha narxi
    2  ish haqi       YOZILDI — tsex oyligi taqsimlanadi (pastda)
    3  kommunal       «oyni yopish»: shu oyda omborga kirgan konverlarga,
                      TANNARXIGA proporsional (zavod qarori), raqam qotadi

Har konver BITTA qator, omborga kirgan kuni (`MIN(fg_on)`) bo'yicha
ketma-ket: soni (pasportdagi «Jami yasalgan» bilan bir xil qoida),
jami material, bir donaga va **oldingi konverga nisbatan farq** — shu
mahsulotning sarfi bor oldingi konveri, $ va %. Sarfsiz konver
solishtirishga olinmaydi (nol bilan solishtirish yolg'on «+100%»
berardi), o'zi esa qizil «sarf yozilmagan» bo'lib turadi. Qator
bosilsa material bo'yicha, BIR DONAGA, oldingisi bilan yonma-yon —
«nega oshdi» degan savolning javobi. Boshlang'ich qoldiq (`is_opening`)
va marshrutsiz mahsulot (matras) ro'yxatga tushmaydi.

**★ ISH HAQI — TSEX OYLIGI KONVERGA TAQSIMLANADI** (zavod qarori,
2026-11; `cost.js` dagi `taqsim`). Ishbay yo'q: tsexning oy oyligi —
kassadagi `MAOSH` moddasi, tsexi bor (`expense_items.shop_id`: «Oylik
korpus», «Oylik lak»…), foyda-zarar oyi bo'yicha — o'sha oyda TSEXDAN
CHIQQAN konverlarga bo'linadi. «Chiqdi» — tsex ekranidagi «oy
boshidan beri» bilan bir xil: boshqa tsexga o'tdi (`unit_moves`) yoki
T/M omborga topshirildi (`fg_on`). Ulush — chiqqan dona × donaning
material tannarxi; o'sha oyda hech kimda sarf bo'lmasa — dona. Konver
uch tsexdan o'tsa uchalasining oyligidan oladi. Hisobotda «Ish haqi,
$» va **«Tannarx donaga»** (xom ashyo + ish haqi); ochilgan qatorda
qaysi tsex, qaysi oy. Konver chiqmagan oydagi oylik hech kimga
tushmaydi. Foyda-zararda oylik HARAJATda qoladi (ikki marta sanalmaydi
— bu tannarx hisoboti, P&L emas).

**★ ISHBAY — KONVERGA DARROV** (zavod qarori, 2026-11; `cost.js` dagi
`ishbay`, `qolgan`). Kassadagi oylik keyingi oyda beriladi, ya'ni
joriy oy konverlarida ish haqi BO'SH turardi. Stulda esa ish dona
bilan to'lanadi va har yozuv o'z konverini biladi
(`piece_work.conveyor_no`): u bo'limdan o'tgan kuniyoq tannarxga
tushadi, taqsimlanmaydi. Kassadagi tsex oyligidan o'sha oyning
ishbayi AYIRILADI va faqat QOLGANI (boshliq, ishbaysiz bo'limlar)
eskicha taqsimlanadi — bitta pul ikki marta sanalmaydi. Ochilgan
qatorda «· ishbay» bo'lib yoziladi.

**★ QAYSI ISHGA NECHA PULDAN** (zavod qarori, 2026-11; `/api/cost/:no`
dagi `ishbay`). Ochilgan qatorda «Ish haqi» yozuvi bosilsa marshrutdagi
narxi bor har bo'lim chiqadi: 1 dona narxi, yozilgan dona, summa,
donaga va oldingi konver bilan farq. Stulda to'liq yo'l 16,10 $ (12
dona — 193,20); 48 $ chiqqan konverda faqat Qoplash yozilgan — qolgan
bo'lim **«yozilmagan»** (qizil) bo'lib turadi, yarmi yozilgani «4 / 12».
Material jadvali joyida qoladi.

**★ TSEX BOSHLIG'IGA — FAQAT BELGI BILAN** (zavod qarori, 2026-11;
`cost.shop`, `workers.sees_cost`). Huquq `tsex_usta` rolida turadi,
lekin tannarxni hamma boshliq emas, bittasi ko'radi — rol buni ajrata
olmaydi, shuning uchun belgi XODIMDA (Xodimlar sahifasi, «Tannarx — o'z
tsexi», standarti `false`; `can_request_unit` bilan bir xil idiom:
belgisiz `cost.shop` UMUMAN o'qilmaydi). Ko'rinadigani — faqat O'Z
tsexining mahsuloti (`shopOfProduct` qoidasi, rolning tsexi va
qo'shimcha tsexlari — `scope_shop_ids`), boshqa konver id bilan
so'ralsa 403. Faqat o'qish. **★ PUL YO'Q** (zavod qarori, 2026-11):
boshliq faqat xom ashyo SARFINI ko'radi — materiallar, donaga soni va
oldingi konver bilan farq (%); narx, summa va ish haqi javobdan
SERVERDA olib tashlanadi (`pulsiz`, `modules/cost.js`).

**★ USTUNLAR — TANNARXNING HAMMA QISMI** (zavod qarori, 2026-11):
kirgan sana · konver · mahsulot nomi va turi · soni · **xom ashyo ·
furnitura · matras · ish haqi · umumiy** · donaga · oldingi konver ·
oldingi donaga · farq. Furnitura — yuk xatiga MAHSULOT bo'yicha
yozilgani, shu buyurtmada shu mahsulotdan chiqqan donaga bo'lingan
(konver pasporti bilan bir xil bog'lanish, `furn` CTE); matras —
`buy_price` × soni (marshrutsiz, sotib olingan mahsulot ham ro'yxatda).
Oldingi konver va farq UMUMIY donaga bo'yicha. Qator bosilsa avval
faqat TO'RT QATOR — xom ashyo · furnitura · ish haqi · matras va har
birining summasi (zavod qarori, 2026-11: sarlavhali to'rt jadval birdan
ochilib, ekranni to'ldirardi); qatori bosilsa o'sha bo'lim ochiladi:
xom ashyo, furnitura, matras — har qatorda nomi · soni · narxi
· summasi (konverning JAMI raqami, `/api/cost/:no` dagi `xom`, `furn`,
`matras`); ish haqi — qaysi bo'limga ishbay (dona · narx · summa,
yozilmagani qizil) va qaysi tsex oyligidan taqsimlangani.

**Mahsulot turi filtri** (penal, stul…) va qidiruv KLIENTDA: ro'yxatda
LIMIT yo'q, ya'ni hammasi sahifada turadi. Turlar yuklangan qatorlardan
yig'iladi; tanlangani chop etilgan varaqda ham yoziladi.

Huquqi: `cash.view`/`manage`, `production.manage`, `materials.manage`,
`purchasing.view` — tsex boshlig'iga ochilmaydi. Oy yopilmaguncha
o'rtacha narx yangi kirim bilan siljiydi; qotishi 3-bosqichning ishi.

**★ BITTA MATERIALDA BIR NECHTA TA'MINOTCHI** (`material_suppliers`,
zavod qarori 2026-09). Zavod ro'yxati buni o'zi ko'rsatdi: bitta MDF
materiali to'rtta odamdan keladi («Mdf Eman · Mdf Dilmurod aka · Mdf
Kharddecor · Mdf O'tkir»), oyna esa ikkitasidan. Materialning O'ZIDA
ustun bo'lsa («supplier_id») faqat bittasi sig'ardi va qolgani
yo'qolardi — ta'minotchi tugatganda «yana kimdan olamiz» degan savolga
javob qolmasdi.

**Narx bu yerda YO'Q**: u kirim hujjatidan chiqadi va har kelganda
boshqacha bo'ladi. Jadval faqat «kimdan olamiz» degan savolga javob
beradi.

**Ro'yxatda ustun bo'lib turadi**, kartochkada emas: savol material
tanlanganda emas, RO'YXATNI ko'zdan kechirayotganda beriladi —
bittasi tugatsa qolgani o'sha yerda ko'rinadi.

**Katakda vergul bilan yoziladi** («Mdf Eman , Mdf O'tkir»). Zavod
faylida «/» ham uchraydi («Oyna Abdulhamid / Oyna Farhod»), shuning
uchun ikkala belgi ham ajratadi.

**★ TAKROR QATOR — XATO EMAS, BIRLASHTIRILADI** (zavod qarori,
2026-09). Ro'yxat ilgari har ishlatiladigan BO'LIM uchun alohida
qatorda yuritilardi («Shpaklefka Oq» — uch bo'limda, uch qator), o'sha
ustun olib tashlangach esa bir xil qatorlar qolib ketdi. Ilgari bitta
takror BUTUN faylni saqlanmay qoldirardi.

Ta'minotchisi har xil bo'lsa ikkalasi ham biriktiriladi — «Ip» aynan
shunday. **O'lchov birligi** esa har xil bo'lsa XATO: bitta material
ham kg, ham dona bo'lib turolmaydi va qaysi biri to'g'riligini tizim
taxmin qilmaydi.

Kalit `norm()` — bo'shliq va tinish belgisi hisobga olinmaydi:
«Material Milano SP» va «Material (Milano sp)» bitta material. Baza
kaliti yumshoqroq (`lower(name)`), ya'ni import undan QAT'IYROQ
tozalaydi. Lekin JIM birlashtirilmaydi: qaysi nom qaysisiga
qo'shilgani ro'yxat bo'lib chiqadi (`merged_names`) — aks holda ikkita
boshqa-boshqa material bitta bo'lib qolgani faqat qoldiq noto'g'ri
chiqqanda bilinardi.

**★ TOPILMAGAN TA'MINOTCHI — OGOHLANTIRISH, XATO EMAS.** Material
baribir saqlanadi, faqat bog'lanishsiz: bitta noto'g'ri yozilgan nom
to'qqiz yuz materialni tizimdan tashqarida qoldirardi (bo'lim
topilmagan xodim bilan bir xil qoida). Lekin JIM ham qolmaydi —
preview'da ro'yxat bo'lib chiqadi, aks holda bog'lanmagani faqat
oylar o'tib, «kimdan olamiz» degan savolda bilinardi.

**Import faqat QO'SHADI, o'chirmaydi**: qayta yuklashda fayldan
tushmagan ta'minotchi joyida qoladi — uni saytdan qo'ygan odam bor va
fayl uni bilmaydi (mijoz va ta'minotchi importidagi «yozilgani
o'chmaydi» bilan bir xil). **Kartochka esa teskari**: u to'liq ro'yxat
yuboradi va ayirmani SERVER chiqaradi — «qo'sh» va «olib tashla»
degan ikkita yo'l yozilsa ekrandagi belgi bilan bazadagi ro'yxat bir
kun ajralib ketardi. Bo'sh yuborilgani «tegma» emas, «yo'q» degani.

Kartochkada ochilma EMAS, belgilanadigan ro'yxat: ochilmada bittasi
tanlanib, qolgani yo'qolardi. Ustida qidiruv katagi — ro'yxat
o'ttizta.

**Jo'natma**
- Mashina raqami, haydovchi va hujjat raqami yoziladimi? Hozir buyurtmada
  faqat qayerga, manzil va kutib oluvchining raqami bor.
- ✅ HAL BO'LDI: **buyurtma QISMAN chiqmaydi** (zavod qarori, 2026-09).
  `/ship` ikki shartni qo'yadi: bronning hammasi omborga kelgan
  bo'lishi va mijoz so'ragan DONAGA konver biriktirilgan bo'lishi
  (izoh: «Chegara chiqarishda, yuborishda emas»).

**Kassa** — ✅ HAL BO'LDI va yozildi. Zavod qarorlari: pulni savdo
menejeri o'zi kiritadi va mijozning qarzi o'sha zahoti kamayadi; pul
kassirga topshirilguncha menejerning qo'lida turadi; kursni har
operatsiyada kiritayotgan odam yozadi; harajatda foyda-zarar oyi
so'raladi.
- Hali yo'q: **to'lov turi** (naqd / plastik / o'tkazma) alohida ustun
  qilinmadi — kerak bo'lsa `cash_ops` ga bitta ustun va shakfga bitta
  katak qo'shiladi.

---

## Xavfsizlik

**★ PIN BAZADA OCHIQ MATNDA TURMAYDI** (`erp/pin.js`). Ilgari turardi:
bazani ochgan har kim — biz, hosting muhandisi, zaxira faylini qo'lga
kiritgan odam — hamma xodimning, shu jumladan direktorning PIN'ini
o'qiy olardi. Endi `workers.pin_hash` da uning IZI turadi va izdan
raqamni qaytarib bo'lmaydi.

**Iz bcrypt bilan emas, MAXFIY KALIT bilan hisoblanadi**
(`ERP_PIN_SECRET`, HMAC-SHA256). Sabab: PIN — 4 raqam, ya'ni 10 000
variant, va tuzli-sekin hash uni himoya qilmaydi — hamma variantni
sanab chiqish bir necha daqiqa. Kalit esa bazada emas, server
sozlamasida turadi: zaxira fayli oqib ketsa unda kalit yo'q va izlar
hech narsa bermaydi. Yon foydasi: iz deterministik, ya'ni
`pin_hash UNIQUE` ishlayveradi va kirish bitta indeksli so'rov bo'lib
qoladi.

**Kalit o'zgarsa hamma PIN ishlamay qoladi** — bir marta qo'yiladi va
saqlanadi. Kalit umuman qo'yilmagan bo'lsa tizim ESKICHA (ochiq matn
bilan) ishlayveradi va konsolga ogohlantirish yozadi: kalitni unutish
butun zavodni ishdan to'xtatgandan ko'ra shu yaxshi. Kalit qo'yilgach
ochiq ustun migratsiyada o'zi bo'shaydi (`erp/migrate.js`, `hashPins`).
`migration_flags` ishlatilmadi — bu bir martalik ko'chirish emas,
doimiy qoida: eski bazadan ochiq PIN bilan kelgan qator keyingi
migratsiyada ham tozalanadi.

Shu sababdan `production-seed.sql` dagi test xodimlari endi PIN bo'yicha
emas, ISM bo'yicha tekshiriladi: ochiq ustun bo'shagach PIN bo'yicha
tekshirish o'sha xodimlarni ikkinchi marta yaratib qo'yardi.

**Unutilgan PIN topilmaydi, YANGISI qo'yiladi.** Xodimlar sahifasida PIN
ustuni endi «qo'yilgan / —» deb turadi, kartochkadagi maydon esa har
doim bo'sh ochiladi. Qidiruv ham PIN'siz.

**Urinishlar cheklovi** (`ERP_PIN_TRIES`, standart 5) — iz o'zi yetarli
emas, xato urinish sekinlashishi kerak. Lekin tsexdagi bir nechta
terminal BITTA internetdan chiqadi: qat'iy blok qo'yilsa bitta
hazilkash butun zavodni to'xtatardi. Shuning uchun blok qisqa (eng ko'pi
5 daqiqa) va har muvaffaqiyatli kirish uni tozalaydi — haqiqiy xodim
kirdi, demak hujum emas. `ERP_PIN_TRIES=0` butunlay o'chiradi.

---

## Proksi va HTTPS

Server proksi ortida turadi (Railway, keyin o'z domenimiz), shuning uchun
`app.set('trust proxy', 1)` — usiz har so'rov proksining manzili bilan
kelardi va PIN urinishlari cheklovi butun zavodni BITTA manzil deb
o'qirdi: bitta telefondagi xato urinish qolganlarni ham bloklardi.

**HSTS** — HTTPS ustida ochilgan so'rovga «bu saytga boshqa hech qachon
http bilan borma» sarlavhasi qo'shiladi: tsexdagi telefon ochiq Wi-Fi'da
turadi va bitta http so'rovi sessiya tokenini ko'chaga chiqarardi. Shart
SO'ROVDAN o'qiladi (`req.secure` yoki `x-forwarded-proto`), muhitdan
emas — lokalda `http://localhost` bilan ishlaganda sarlavha qo'yilsa
brauzer saytni bir yil davomida https'ga majburlab, ochilmay qolardi.

---

## Sekin so'rov jurnali

**★ «SEKINLASHDI» DEGAN SAVOLGA RAQAM BILAN JAVOB** (zavod qarori,
2026-10; `ERP_SLOW_MS`, standart 500, `0` — o'chiq). Chegaradan uzoq
ishlagan har API so'rovi server jurnaliga bitta qator bo'lib tushadi:

    [sekin] 812ms GET /api/sales/orders 200 w=12
    [sekin-sql] 640ms SELECT o.*, ... FROM v_sales_orders o ...

Birinchisi QAYSI SAHIFA, ikkinchisi QAYSI SO'ROV (bitta yo'lda o'nta
so'rov bo'ladi). Yo'lning `?q=` qismi va SQL parametrlari YOZILMAYDI —
ularda mijoz ismi turadi (4-qoida). Faqat hovuzning `query` si
o'lchanadi (`erp/db.js`); tranzaksiya `client` lariga tegilmaydi.

Railway → Deployments → Logs da `[sekin` deb qidiriladi.

**Buyurtmalar ro'yxatidagi `meniki`** faqat `can_release_own` belgisi
bor xodimga hisoblanadi: qolganlarida ekran uni o'qimaydi, ro'yxat esa
500 qatorgacha va har qatorda `mijoz_meniki` chaqirilardi.

---

## Tizim tekshiruvi

**★ HUJJAT, QOLDIQ VA QARZ BIR XIL RAQAMNI AYTADI** (zavod qarori,
2026-10; `modules/integrity.js`, `/tekshiruv.html`, Hisobotlar →
«Tizim tekshiruvi»). Z26-0849 da yuk xatida 10 ta, qarzda 8 ta turardi
va xato faqat mijoz bilan solishtirishda bilindi. Qoida esa faqat
stulga emas, butun tizimga tegishli: yuk xati, kirim, talabnoma,
omborlar aro hujjat va kassa — har biri qoldiq va qarz bilan BIR XIL
raqamni aytishi shart.

Har soha uchun bitta savol, hammasi BITTA ro'yxatda (`TEKSHIRUVLAR`):
bron ↔ konver, yuk xati ↔ chiqqan konver (dona va summa), egasiz va
narxsiz chiqim, T/M jamlanma ↔ konverlar, matras kirimi ↔ konverlar,
xom ashyo minus va kirim qatorlari, omborlar aro yo'lda qolgan
hujjat, qaytarish, kassa minus va kursiz so'm, mijoz va ta'minotchi
balansi ↔ qarzdorlik lentasi.

**Faqat O'QIYDI** — qaysi hujjat to'g'ri ekanini tizim taxmin
qilmaydi; har xatoning yonida tuzatish yo'li yoziladi. Har tekshiruv
ALOHIDA bajariladi: bittasining SQL xatosi qolganini to'xtatmaydi.
Yangi hujjat turi qo'shilganda shu ro'yxatga bitta tekshiruv
qo'shiladi va test uni xatosiz ishlashini talab qiladi.

Ikki eshik: `GET /api/integrity` — `sales.fix` (administrator);
`GET /api/integrity/diag` — sessiyasiz, `X-Diag-Token` sarlavhasi
`ERP_DIAG_TOKEN` ga teng bo'lsa (kamida 24 belgi). Kalit qo'yilmagan
bo'lsa yo'l 404 qaytaradi. Javobda mijoz va xodim ISMI yo'q (4-qoida)
— hujjat va konver raqami, mahsulot va son.

---

## Zaxira

`npm run erp:backup` — butun bazani bitta faylga tushiradi
(`erp/backup.js`). Railway'ning o'z zaxirasi bor, lekin u BIR JOYDA
turadi: hisob yopilsa yoki to'lov uzilsa zaxira ham u bilan ketadi.

**★ NUSXA IKKI JOYDA va ikkalasi bir-biriga bog'liq emas:**

  1. **Telegram** — serverning O'ZI yopiq kanalga yuboradi
     (`BACKUP_TG_TOKEN` + `BACKUP_TG_CHAT`). Kanal shu sababdan yaxshi:
     zaxira to'xtaganini alohida nazorat qilish shart emas — bugungi
     fayl yo'q bo'lsa ko'rinib turadi. Telegram 50 MB dan katta faylni
     olmaydi va baza o'sganda bu jim to'xtamasin: chegara oshsa skript
     aniq aytadi va xato kodi bilan chiqadi.
  2. **OneDrive** — zavod kompyuterida `BACKUP_DIR` OneDrive papkasiga
     qo'yiladi, qolganini OneDrive ilovasining o'zi qiladi. **Serverni
     OneDrive'ga ulab bo'lmaydi**: uning kaliti jim o'ladi va zaxira
     to'xtaganini hech kim sezmasdi.

**★ FAYL SHIFRLANADI** (`BACKUP_PASS`, AES-256-GCM, kalit scrypt bilan).
Dump ichida mijozlarning telefonlari, xodimlar ismi va butun moliyaviy
hisob turadi — shifrlanmagan nusxani bulutga qo'yish uni ko'chaga
qo'yish bilan barobar. Ochish: `node erp/backup.js --och <fayl>`.
**Parol yo'qolsa nusxa ochilmaydi.** Parolsiz ishlatsa ham bo'ladi,
lekin skript ogohlantiradi va faylni bulutga qo'ymaslikni aytadi.

**Kunlik jadval** — `BACKUP_AT=03:00` (izoh: `erp/server.js`). Alohida
cron xizmati ko'tarilmadi: zaxira kuniga bir marta olinadi va uni
ikkinchi nazorat qilinadigan joyga aylantirish ortiqcha. Konteyner
qayta ishga tushsa taymer noldan boshlanadi, shuning uchun «bugun
olindimi» degan xotira emas, VAQT OYNASI ishlatiladi: zaxira faqat
belgilangan vaqtdan keyingi 15 daqiqa ichida olinadi. Vaqt SERVER
vaqti bo'yicha — Railway'da UTC, mahalliy vaqt kerak bo'lsa
`TZ=Asia/Tashkent` ham qo'yiladi.

`pg_dump` kerak. Railway'da yo'q bo'lsa `NIXPACKS_PKGS=postgresql`
sozlamasi qo'shiladi; skript buni xato xabarida ham aytadi.

---

## Hali yo'q

Talabnoma (ombordan tsexga berish — `mat_requests` jadvali bor, kodi
yo'q), omborlar aro material ko'chirish, norma (bitta mahsulotga
qancha material ketadi), **ishbay oylik**, **tannarx**, sifat nazorati
(brakda aybdor bo'lim va «tuzatishga qaytarildi» holati yo'q), offline
rejim.

Xom ashyo ombori endi TO'LIQ emas, lekin YOPIQ halqa: spravochnik →
boshlang'ich qoldiq → **kirim** → konverga sarf. Ya'ni «bu konverga
qancha material, qancha pulga ketdi» degan savolga javob bor —
tannarxning material qismi shundan chiqadi.
