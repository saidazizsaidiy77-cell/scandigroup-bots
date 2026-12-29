/* ZELTA ERP — umumiy klient qatlami: sessiya, huquq, so'rov.
   Har sahifa shuni ulaydi va App.start() bilan boshlaydi. */
const App = (() => {
  const KEY = 'erp.token';
  let me = null;

  const token    = () => localStorage.getItem(KEY);
  const setToken = (t) => t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY);

  //  `body` obyekt bo'lib kelsa MATNGA aylantiriladi. `fetch` uni o'zi
  //  qilmaydi — «[object Object]» deb jo'natadi va server JSON ni o'qiy
  //  olmay xato qaytaradi. Xato EKRANDA ko'rinadi, lekin sababi
  //  ko'rinmaydi: tugma bosiladi, «Xato» chiqadi va hammasi shu. Testlar
  //  ham tutmaydi — ular API ga to'g'ridan-to'g'ri murojaat qiladi,
  //  sahifa orqali emas. Shuning uchun qoida BITTA joyda: chaqiruvchi
  //  `JSON.stringify` ni unutsa ham ishlaydi.
  //
  //  FormData va matn tegilmaydi: birinchisini brauzerning o'zi
  //  chegarasi bilan yuboradi, ikkinchisi allaqachon tayyor.
  const tana = (b) => (b && typeof b === 'object' && !(b instanceof FormData)
    && !(b instanceof Blob) && !(b instanceof ArrayBuffer)) ? JSON.stringify(b) : b;

  async function api(path, opts = {}) {
    const r = await fetch(path, {
      ...opts,
      ...(opts.body !== undefined ? { body: tana(opts.body) } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...(token() ? { Authorization: 'Bearer ' + token() } : {}),
        ...(opts.headers || {}),
      },
    });
    if (r.status === 401) { setToken(null); gate(); throw new Error('Sessiya tugadi'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      //  ★ XATONING QOLGAN MAYDONLARI HAM SAQLANADI. Ilgari faqat
      //  matni olinardi va sahifa javobga qarab ish qila olmasdi —
      //  masalan «xom ashyo biriktirilmagan» xatosida tuzatish
      //  tugmasini chizish uchun matnni O'QIB CHIQISH kerak bo'lardi,
      //  ya'ni matn ertaga o'zgarsa tugma jimgina yo'qolardi.
      const e = new Error(j.error || 'Xato');
      Object.assign(e, j, { status: r.status });
      throw e;
    }
    return j;
  }

  // Fayl yuklab olish. Sessiya tokeni sarlavhada yuboriladi, shuning uchun
  // oddiy havola ishlamaydi — so'rov shu yerdan ketadi va javob brauzerga
  // fayl bo'lib beriladi.
  async function download(path, filename) {
    const r = await fetch(path, {
      headers: token() ? { Authorization: 'Bearer ' + token() } : {},
    });
    if (r.status === 401) { setToken(null); gate(); throw new Error('Sessiya tugadi'); }
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Xato');
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // Fayl yuborish. Xom bayt bilan ketadi — JSON ichida base64 qilish
  // hajmni uchdan bir baravar oshiradi va hech qanday foyda bermaydi.
  async function upload(path, file, type) {
    const r = await fetch(path, {
      method: 'POST',
      headers: {
        //  Rasmda turi kerak (izoh: modules/tasks.js), qolganda xom bayt.
        'Content-Type': type || 'application/octet-stream',
        ...(token() ? { Authorization: 'Bearer ' + token() } : {}),
      },
      body: file,
    });
    if (r.status === 401) { setToken(null); gate(); throw new Error('Sessiya tugadi'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Xato');
    return j;
  }

  // Rasmni ko'rsatish. Token sarlavhada, ya'ni `<img src>` o'zi
  // ololmaydi — so'rov shu yerdan ketadi va brauzerga havola qaytadi.
  async function blob(path) {
    const r = await fetch(path, {
      headers: token() ? { Authorization: 'Bearer ' + token() } : {},
    });
    if (!r.ok) throw new Error('Rasm ochilmadi');
    return URL.createObjectURL(await r.blob());
  }

  const can = (...p) => !!me && p.some((x) => me.permissions.includes(x));

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    setToken(null);
    location.reload();
  }

  // Kirish ekrani. Telegram Mini App ichida ochilsa PIN so'ralmaydi —
  // xodim initData imzosi orqali aniqlanadi.
  function gate(message) {
    document.body.insertAdjacentHTML('beforeend', `
      <div class="overlay" id="erpGate">
        <div class="modal" style="max-width:360px">
          <h2>ZELTA ERP</h2>
          <p class="muted" style="margin:8px 0 18px">Kirish uchun PIN kodingizni kiriting</p>
          ${message ? `<p class="tag bad" style="display:block;margin-bottom:12px">${message}</p>` : ''}
          <input id="erpPin" type="tel" inputmode="numeric" maxlength="6" placeholder="••••"
                 style="font-size:28px;text-align:center;letter-spacing:.4em">
          <button class="primary" style="width:100%;margin-top:14px" id="erpGo">Kirish</button>
        </div>
      </div>`);
    //  ★ AYLANAYOTGAN EKRAN SABABINI AYTADI (zavod qarori, 2026-10).
    //
    //  Kirish so'rovi javob bermasa tugma jimgina aylanib turardi va
    //  odam «programma osilib qolgan» degan xulosaga kelardi —
    //  holbuki sabab UCHTA va ularning har birining yo'li boshqa:
    //
    //    server umuman javob bermaydi  →  deploy yiqilgan yoki to'xtagan
    //    server javob beradi, baza yo'q  →  baza to'xtagan (`/health` 503)
    //    PIN noto'g'ri                 →  xodimning o'z xatosi
    //
    //  Birinchi ikkitasi SAYTNI ochgan odamga ko'rinmasdi: javob
    //  kelmaguncha ekranda hech narsa yozilmasdi. Endi kutish
    //  o'n ikki soniyadan oshsa ekran `/health` dan SO'RAYDI va
    //  topganini yozadi.
    //
    //  ★ SO'ROV TO'XTATILMAYDI, faqat sabab yoziladi: qat'iy
    //  muddat qo'yilsa sekin internetdagi haqiqiy kirish uzilib
    //  ketardi va tsexdagi telefon umuman kira olmasdi. Ekran
    //  gapiradi, so'rov esa kutaveradi.
    const sabab = async () => {
      const el = document.getElementById('erpKut');
      if (!el) return;
      el.textContent = 'Server javob bermayapti \u2014 tekshirilmoqda\u2026';
      try {
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 8000);
        const r = await fetch('/health', { signal: c.signal });
        clearTimeout(t);
        const j = await r.json().catch(() => ({}));
        el.innerHTML = j.ok
          //  Server tirik va baza ham javob beradi: muammo tarmoqda
          //  yoki PIN so'rovining o'zida.
          ? 'Server ishlayapti (baza ham javob beradi) \u2014 kutilmoqda\u2026'
          : 'Baza javob bermayapti. Railway\u2019da Postgres xizmati '
            + "to'xtagan yoki hisob uzilgan bo'lishi mumkin."
            + (j.error ? '<br><span class="muted">' + j.error + '</span>' : '');
      } catch {
        //  `/health` ning O'ZI javob bermadi: server ko'tarilmagan.
        //  Migratsiya yiqilsa sayt umuman ko'tarilmaydi (1-qoida) —
        //  javobni Railway'ning deploy jurnali beradi.
        el.innerHTML = "Server ko'tarilmagan \u2014 Railway'da oxirgi "
          + 'deploy jurnalini ochib ko\u2019ring.';
      }
    };

    const go = async () => {
      const g0 = document.getElementById('erpGate');
      if (g0 && !document.getElementById('erpKut'))
        g0.querySelector('.modal').insertAdjacentHTML('beforeend',
          '<p class="muted" id="erpKut" style="margin:12px 0 0;font-size:13px">'
          + 'Kutilmoqda\u2026</p>');
      const kech = setTimeout(sabab, 12000);
      try {
        const r = await api('/api/auth/pin',
          { method: 'POST', body: JSON.stringify({ pin: document.getElementById('erpPin').value }) });
        clearTimeout(kech);
        setToken(r.token);
        location.reload();
      } catch (e) {
        clearTimeout(kech);
        const g = document.getElementById('erpGate');
        if (g) g.remove();
        gate(e.message);
      }
    };
    document.getElementById('erpGo').onclick = go;
    document.getElementById('erpPin').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    document.getElementById('erpPin').focus();
  }

  // Telegram Mini App ichida bo'lsa avtomatik kirish
  async function tryTelegram() {
    const tg = window.Telegram?.WebApp;
    if (!tg?.initData) return false;
    try {
      const r = await api('/api/auth/telegram',
        { method: 'POST', body: JSON.stringify({ initData: tg.initData }) });
      setToken(r.token);
      me = r.user;
      return true;
    } catch { return false; }
  }



  // ASOSIY BO'LIMLAR — saytning yuqori qatori.
  //
  // Tartib zavod ishiga qarab: pul, sotuv, ombor, ishlab chiqarish, mulk.
  // Modul "tayyor" deb hisoblanadi, agar unga tegishli sahifa bo'lsa —
  // alohida bayroq yuritilmaydi, chunki u ro'yxatdan ajralib ketardi.
  //
  // Hali yozilmagan modul ham ko'rinadi: rahbar tizim qayerga o'sishini
  // ko'rib tursin. Bosilmaydi va "rejada" deb belgilanadi — ochilmaydigan
  // havola ochilmaydigan havoladan yomonroq.
  // Modul ro'yxati BITTA joyda: menyu ham, bosh sahifadagi kartochkalar ham
  // shundan chiziladi. Ilgari nomlar bu yerda ham, server.js da ham yozilgan
  // edi — natijada bitta modul bitta ekranda ikki xil atalardi
  // ("Sotib olish" / "Ta'minot"). Endi nom faqat shu ro'yxatda.
  //
  //   perm  — bo'sh bo'lsa hammaga ochiq; aks holda sanalganidan bittasi yetarli.
  //
  // "Ishlayaptimi yoki rejadami" bu yerda yozilmaydi — u sahifalar
  // ro'yxatidan chiqadi: moduldan xodimga ochiq sahifa bo'lsa, modul
  // ishlayapti. Shu sabab menyu bilan bosh sahifadagi kartochka hech qachon
  // qarama-qarshi bo'lmaydi: kulrang modul kartochkada ham "rejada" turadi.
  const MODULES = [
    { code: 'main',       name: 'Bosh sahifa',          perm: [] },
    //  ★ VAZIFALAR (izoh: sql/tasks.sql) — hammaga ochiq: zavodning
    //  umumiy stoli, ish Telegram chatida yo'qolmasin.
    { code: 'tasks',      name: 'Vazifalar',            perm: [] },
    { code: 'cash',       name: 'Bank va kassa',        perm: ['cash.view', 'cash.entry', 'cash.manage', 'cash.bank'] },
    { code: 'sales',      name: 'Savdo',                perm: ['sales.view', 'sales.manage'] },
    //  ★ TA'MINOT VA XOM ASHYO — BITTA BO'LIM (zavod qarori, 2026-10).
    //  Ilgari ikkita edi va chegarasi hech qayerda ko'rinmasdi:
    //  ta'minotchi «Ta'minot» da, undan kelgan mol esa «Xom ashyo» da
    //  turardi; kirim hujjati ikkalasiga ham tegadi (omborni to'ldiradi
    //  VA qarzni oshiradi) va xodim uni qaysi bo'limdan izlashni har
    //  safar o'ylab topardi. Zanjir bitta: ta'minotchi → buyurtma →
    //  kirim → talabnoma → qarz, ya'ni bo'lim ham bitta.
    { code: 'supply',     name: "Ta'minot va xom ashyo",
      perm: ['purchasing.view', 'purchasing.manage',
             'materials.view', 'materials.request', 'materials.manage'] },
    { code: 'warehouse',  name: 'Ombor',                perm: ['warehouse.view', 'warehouse.move', 'warehouse.manage'] },
    { code: 'production', name: 'Ishlab chiqarish',     perm: ['production.view', 'production.entry', 'production.units', 'production.manage', 'production.request', 'production.approve'] },
    { code: 'assets',     name: 'Asosiy vositalar',     perm: ['assets.view', 'assets.manage'] },
    { code: 'payroll',    name: 'Xodimlar va ish haqi', perm: ['payroll.view', 'payroll.manage', 'payroll.shop', 'admin.users'] },
    //  Hisobotlar ikki xil: ishlab chiqarishniki (`production.reports`)
    //  va pulniki (`cash.*`). Buxgalterda ishlab chiqarish huquqi yo'q,
    //  lekin foyda-zararni u ko'radi — shuning uchun ikkalasi ham.
    { code: 'reports',    name: 'Hisobotlar',
      perm: ['production.reports', 'cash.view', 'cash.manage'] },
    { code: 'refs',       name: "Ma'lumotnomalar",      perm: ['production.manage'] },
  ];


  // Sahifalar ro'yxati BITTA joyda: har sahifadagi navigatsiya ham, bosh
  // sahifadagi kartochkalar ham shundan chiziladi. Yangi sahifa qo'shilganda
  // shu ro'yxatga bitta qator qo'shiladi, qolgani o'zi ishlaydi.
  //
  // perm bo'sh bo'lsa sahifa hammaga ochiq; aks holda sanab o'tilgan
  // huquqlardan bittasi yetarli.
  const PAGES = [
    { href: '/', mod: 'main', nav: 'Bosh sahifa', perm: [] },
    { href: '/vazifalar.html', mod: 'tasks', nav: 'Vazifalar doskasi',
      title: 'Vazifalar', lead: 'Mavzu · ijrochi · muddat',
      text: "Har ish alohida mavzu: kim bajaradi, qachongacha va izohlar \u00b7 muddatga 3 kun qolganda ijrochiga, muddat kuni rahbariyatga Telegram xabari",
      perm: [] },
    { href: '/harakat.html', mod: 'production', nav: "Bo'limlar aro harakat",
      title: "Bo'limlar aro harakat", lead: 'Tsex ekrani',
      text: "Konverlar bo'limlar bo'yicha \u00b7 bitta bosishda keyingi bo'limga \u00b7 keyingi tsexga topshirishga qancha qolgani \u00b7 bugungi harakatlar lentasi",
      // Rahbariyat ham ko'radi, lekin faqat qaraydi: o'tkazish tugmalari
      // `production.entry` siz chizilmaydi (izoh: harakat.html).
      perm: ['production.entry', 'production.reports'] },
    { href: '/jurnal.html', mod: 'production', nav: 'Jurnal',
      title: 'Ishlab chiqarish jurnali', lead: 'Konveyer raqami bo\'yicha',
      text: "Har mahsulot: bosh sana, K\u2116, Z\u2116, rang, mato, tsex, bo'lim, mijoz, narx, muddatlar",
      perm: ['production.view'] },
    //  Konver pasporti: bitta raqam bo'yicha BUTUN manzara — nechta
    //  yasalgan, bo'laklari qayerda, kimga qaysi yuk xati bilan chiqqan.
    //  Jurnal ro'yxat beradi, bu esa BITTA konverning tarixini: savol
    //  ("mening mahsulotim qayerda") savdoda ham, omborda ham, tsexda
    //  ham bir xil, shuning uchun sahifa to'rtala huquqqa ham ochiq.
    { href: '/konver.html', mod: 'production', nav: 'Konver qidirish',
      title: 'Konver', lead: "Raqam bo'yicha",
      text: "Nechta yasalgan \u00b7 qaysi tsexda, qaysi omborda \u00b7 kimga, qaysi yuk xati bilan chiqib ketgan",
      perm: ['production.view', 'production.entry', 'warehouse.view', 'sales.view',
             'production.matcheck'] },
    //  Konver so'rovi: tsex boshlig'i yozadi, direktor tasdiqlaydi
    //  (izoh: sql/units.sql). Ikkala huquq ham shu sahifani ochadi —
    //  biri yozish, ikkinchisi tasdiqlash uchun.
    { href: '/sorovlar.html', mod: 'production', nav: "Konver qo'shish",
      title: "Konver qo'shish", lead: 'Kiritildi → tasdiqlandi',
      text: "Ishlab chiqarishga nima kirishi kiritiladi, konver esa rahbariyat tasdiqlagandan keyin ochiladi",
      //  Savdo ham shu sahifadan yozadi: stol va stul so'rovini endi
      //  FAQAT u beradi (izoh: modules/units.js, requestOne).
      perm: ['production.request', 'production.approve', 'sales.manage'] },
    //  ★ XOM ASHYO TASDIG'I (izoh: sql/units.sql) — T/M omborga
    //  jo'natilgan konverning sarfini belgili xodim ko'rib chiqadi.
    { href: '/xomtasdiq.html', mod: 'production', nav: "Xom ashyo tasdig'i",
      title: "Xom ashyo tasdig'i", lead: 'T/M omborga kirishdan oldin',
      text: "Jo'natilgan konverga yozilgan xom ashyo \u00b7 ma'qul yoki rad",
      perm: ['production.matcheck'] },
    { href: '/qoldiq.html', mod: 'production', nav: "Boshlang'ich qoldiq",
      title: "Boshlang'ich qoldiq", lead: 'Bir martalik kiritish',
      text: "Tizim ishga tushgan kundagi konveyerdagi va T/M omboridagi mahsulotlar",
      //  BIR MARTALIK ish va u bajarilib bo'lgan — kundalik konver
      //  kiritadigan xodimga bu sahifa kerak emas va faqat chalg'itadi:
      //  u yerdan kiritilgan konver `Q` raqamini oladi va jamlanma
      //  hisobotga «boshlang'ich qoldiq» bo'lib tushadi. Shuning uchun
      //  huquqi `production.manage` — tarixga tegadigan boshqa ishlar
      //  bilan bir xil.
      perm: ['production.manage'] },
    //  ★ PANEL HISOBOTLARDAN OLDIN: direktorning savoli «bu oy
    //  qancha qildik» — javob bitta ekranda turadi. «Zavod» esa
    //  boshqa savolga javob beradi: qaysi konver qayerda.
    { href: '/ishlab-panel.html', mod: 'reports',
      //  ★ NOM AJRATILADI: «Hisobotlar» bo'limida uchta «Panel»
      //  turib qolgan edi (ishlab chiqarish, moliya va eskisi) va
      //  qaysi biri qaysi ekani faqat bosib ko'rilardi.
      nav: 'Ishlab chiqarish paneli',
      group: 'Ishlab chiqarish hisobotlari',
      title: 'Ishlab chiqarish paneli', lead: 'Zavod bir ekranda',
      text: "Chiqarilgan mahsulot oylar bo'yicha \u00b7 tsex va mahsulot kesimi \u00b7 hozir yo'lda va boshlanmagan konverlar \u00b7 bo'limlarda nechta turibdi \u00b7 kechikkanlar",
      perm: ['production.reports', 'production.manage'] },
    //  ★ KPI — PANELLARNING YONIDA. Panel «qancha qildik» degan
    //  savolga javob beradi, lekin 76 ming dollar ko'pmi yoki ozmi —
    //  buni faqat REJA bilan solishtirganda bilinadi.
    { href: '/kpi.html', mod: 'reports', nav: 'KPI',
      group: 'Ishlab chiqarish hisobotlari',
      title: 'KPI — oylik reja', lead: 'Reja va fakt',
      text: "Har bo'limga oylik reja qo'yiladi \u00b7 yonida fakt va bajarilish foizi \u00b7 savdo, ishlab chiqarish, moliya va ombor",
      perm: ['production.reports', 'production.manage', 'sales.view',
             'sales.manage', 'cash.view', 'cash.manage',
             'warehouse.view', 'warehouse.manage'] },
    //  ★ ISHLAB CHIQARISH REJASI (zavod qarori, 2026-10): savdoga
    //  nisbatan qaysi mahsulotdan nechta yasash kerak. Hisob serverda
    //  (`talabRejasi`, modules/units.js) — sotilgan, T/M ombordagi bo'sh
    //  va yo'ldagi bo'sh konver bitta jadvalda.
    { href: '/reja.html', mod: 'reports', nav: 'Ishlab chiqarish rejasi',
      group: 'Ishlab chiqarish hisobotlari',
      title: 'Ishlab chiqarish rejasi', lead: 'Savdoga nisbatan talab',
      text: "Oxirgi savdo \u00b7 T/M ombordagi va yo'ldagi bo'sh mahsulot \u00b7 keyingi kunlarga nimadan nechta yasash kerak",
      perm: ['production.reports', 'production.manage'] },
    //  ★ SEKIN AYLANADIGAN ZAXIRA (zavod qarori, 2026-10): rejaning
    //  teskarisi — nimadan ORTIQCHA. Hisob serverda (`sekinZaxira`).
    { href: '/sekin.html', mod: 'reports', nav: 'Sekin zaxira',
      group: 'Ishlab chiqarish hisobotlari',
      title: 'Sekin aylanadigan zaxira', lead: 'Qotib turgan mahsulot',
      text: "Savdosi yo'q yoki sekin sotilayotgan bo'sh zaxira \u00b7 necha kundan beri turibdi \u00b7 qancha pul qotgan",
      perm: ['production.reports', 'production.manage'] },
    { href: '/zavod.html', mod: 'reports', nav: 'Zavod',
      group: 'Ishlab chiqarish hisobotlari',
      title: "Zavod ko'rinishi", lead: 'Nima qayerda',
      text: "Har mahsulot qaysi tsex va bo'limda \u00b7 qachon keyingi tsexga o'tadi \u00b7 qachon omborga kiradi",
      perm: ['production.reports'] },
    //  MOLIYAVIY HISOBOTLAR — kassaga kiritilgan harajat shu ikkovida
    //  ko'rinadi. Bittasi «qancha ishladik», ikkinchisi «pul qayerda»:
    //  ikkalasi bir xil raqamni bermaydi va bermasligi ham kerak
    //  (izoh: sql/cash.sql dagi v_pl_month va v_cash_month).
    //  ★ PANEL HISOBOTLARDAN OLDIN: direktorning savoli «qancha
    //  ishladik» — javob bitta ekranda turadi, jadval esa javobni
    //  TEKSHIRISH uchun.
    { href: '/moliya-panel.html', mod: ['cash', 'reports'],
      nav: 'Moliya paneli',
      group: 'Moliyaviy hisobotlar',
      title: 'Moliya paneli', lead: 'Uch savol bir ekranda',
      text: "Tushum, harajat va foyda oylar bo'yicha \u00b7 harajat qayerga ketdi \u00b7 kassa, bank va xodimlar qo'lidagi pul \u00b7 mijoz va ta'minotchi qarzi",
      perm: ['cash.view', 'cash.manage'] },
    { href: '/foyda-zarar.html', mod: 'reports', nav: 'Foyda-zarar',
      group: 'Moliyaviy hisobotlar',
      title: 'Foyda-zarar', lead: 'Oy bo\'yicha',
      text: "Tushum, harajat guruhlari va foyda \u00b7 har oy alohida ustun \u00b7 harajat hisobot oyi bo'yicha",
      perm: ['cash.view', 'cash.manage'] },
    { href: '/pul-oqimi.html', mod: 'reports', nav: 'Pul oqimi',
      group: 'Moliyaviy hisobotlar',
      title: 'Pul oqimi', lead: 'Kirim va chiqim',
      text: "Mijozlardan kelgan va ta'minot bilan harajatga ketgan pul \u00b7 to'lov sanasi bo'yicha \u00b7 hozirgi qoldiq",
      perm: ['cash.view', 'cash.manage'] },
    //  ★ TANNARX (zavod qarori, 2026-10) — alohida modul emas,
    //  hisobot: u xom ashyo sarfidan o'qiydi, o'zi hech narsa yozmaydi.
    { href: '/tannarx.html', mod: 'reports', nav: 'Tannarx',
      group: 'Moliyaviy hisobotlar',
      title: 'Tannarx', lead: 'Konver bo\'yicha',
      text: "Har konver ketma-ket \u00b7 bir donaga xom ashyo \u00b7 oldingi konverga nisbatan farq",
      perm: ['cash.view', 'cash.manage', 'production.manage',
             'materials.manage', 'purchasing.view', 'cost.shop'] },
    //  SOF AYLANMA KAPITAL — «qo'limizda nima qoldi». Foyda-zarar
    //  «qancha ishladik» degan savolga javob beradi va ikkalasi
    //  bir-birini almashtirmaydi: foyda bo'lishi, lekin puli
    //  mijozning qarzida yotishi mumkin.
    { href: '/aylanma-kapital.html', mod: 'reports', nav: 'Aylanma kapital',
      group: 'Moliyaviy hisobotlar',
      title: 'Sof aylanma kapital', lead: 'Aktiv va passiv',
      text: "Ombor, ishlab chiqarish, kassa va qarzlar \u00b7 oyning 15-sanasi va oxiriga",
      perm: ['cash.view', 'cash.manage'] },
    //  ★ TIZIM TEKSHIRUVI (zavod qarori, 2026-10): yuk xati, kirim,
    //  ombor, kassa va qarz bir xil raqamni aytadimi. Faqat o'qiydi.
    { href: '/tekshiruv.html', mod: 'reports', nav: 'Tizim tekshiruvi',
      title: 'Tizim tekshiruvi', lead: 'Hujjat ↔ qoldiq ↔ qarz',
      text: "Yuk xati, bron, ombor, xom ashyo, omborlar aro, kassa va qarzlar bir-biriga mos keladimi",
      perm: ['sales.fix'] },
    { href: '/dashboard.html', mod: 'reports', nav: 'Panel',
      group: 'Ishlab chiqarish hisobotlari',
      title: 'Boshqaruv paneli', lead: "Ko'rsatkichlar",
      text: "Reja/fakt \u00b7 bottleneck \u00b7 komplektlilik \u00b7 umumiy tsex yuklamasi \u00b7 Pareto",
      perm: ['production.reports'] },
    // Smena va Terminal menyudan olib tashlangan. Sahifalar va API joyida —
    // manzil bilan ochiladi, qaytarish uchun shu qatorlarni izohdan
    // chiqarish kifoya:
    //
    //   { href: '/smena.html', mod: 'production', nav: 'Smena',
    //     title: 'Smena kiritish', lead: 'Tsex boshliqlari uchun',
    //     text: "Bir tsexning barcha bo'limlari bo'yicha kunlik ma'lumotni bitta jadvalda kiritish",
    //     perm: ['production.entry'] },
    //   { href: '/terminal.html', mod: 'production', nav: 'Terminal',
    //     title: "Bo'lim terminali", lead: 'Tsex planshetlari',
    //     text: "Dona qayd etish · brak · to'xtash · kamera partiyasi",
    //     perm: ['production.entry'] },
    //
    // Jamlanma kiritish shu ikki sahifadan bo'lardi. Ularsiz ishlab
    // chiqarish jurnal orqali yuritiladi: birlik "O'tkazish" bilan
    // marshrutdagi keyingi bo'limga o'tadi va jamlanma yozuv ham
    // o'sha yerda yoziladi.
    //  ★ PANEL RO'YXATNING TEPASIDA. Menejerning kuni «bugun nima
    //  bor» degan savoldan boshlanadi va javob jadvalda emas,
    //  kartochkada turadi — jadval «qaysi buyurtma» degan KEYINGI
    //  savolga javob beradi.
    { href: '/savdo-panel.html', mod: 'sales', nav: 'Panel',
      title: 'Savdo paneli', lead: 'Raqamlar bir ekranda',
      text: "Chiqib ketgan savdo oylar bo'yicha \u00b7 yo'nalish, menejer va mahsulot kesimi \u00b7 zavodda turgan buyurtmalar \u00b7 eng katta qarzdorlar",
      perm: ['sales.view', 'sales.manage'] },
    { href: '/mijozlar.html', mod: ['sales', 'refs'], nav: 'Mijozlar',
      title: 'Mijozlar', lead: "Ro'yxat va kanal tahlili",
      text: "Mijoz nomi, region, telefon, kanal \u00b7 qaysi kanal qancha sotuv keltirdi",
      perm: ['production.view', 'sales.view'] },
    { href: '/buyurtmalar.html', mod: 'sales', nav: 'Buyurtmalar',
      title: 'Buyurtmalar', lead: 'Mijoz nima so\'ragan',
      text: "Buyurtma qatorlari \u00b7 T/M ombordan va zahiradan konver biriktirish \u00b7 muddat va summa",
      perm: ['sales.view', 'sales.manage'] },
    //  Kassa: pul harakati. Savdo menejeri ham shu sahifani ochadi,
    //  lekin unga faqat O'Z qo'lidagi pul va bitta tugma ko'rinadi —
    //  chegara serverda (`modules/cash.js`).
    //  Bo'limga kirilganda avval KASSALAR ro'yxati chiqadi, kassa
    //  tanlangach uning ichi ochiladi — omborlar bilan bir xil.
    { href: '/kassalar.html', mod: 'cash', nav: 'Kassalar',
      title: 'Bank va kassa', lead: 'Pul joylari',
      text: "Asosiy kassa va bank hisob raqami \u00b7 so'm va dollar \u00b7 xodimlar qo'lidagi pul",
      perm: ['cash.view', 'cash.entry', 'cash.manage', 'cash.bank'] },
    //  Menyuda ko'rinmaydi: kassaga faqat ro'yxat orqali kiriladi.
    //  Ro'yxatda qoladi — shusiz uning ustida turganda yuqoridagi
    //  bo'lim yonib turmaydi (ombor bilan bir xil).
    { href: '/kassa.html', mod: 'cash', nav: 'Kassa', hidden: true,
      title: 'Kassa', lead: 'Kirim, chiqim, qoldiq',
      text: "Bitta kassaning ichi \u00b7 kirim orderi \u00b7 chiqim va harajat \u00b7 boshlang'ich qoldiq",
      perm: ['cash.view', 'cash.entry', 'cash.manage', 'cash.bank'] },
    //  ★ KPI SAVDO BO'LIMIDA, hisobotlarda emas (zavod qarori,
    //  2026-10). «Hisobotlar» da allaqachon bo'limlar bo'yicha oylik
    //  reja turadi (`/kpi.html`) va ikkalasi bitta nom bilan yonma-yon
    //  tursa qaysi biri kimniki ekani noaniq qolardi. Bu esa
    //  MENEJERNING o'lchovi: u kun bo'yi savdo bo'limida turadi va
    //  javob o'sha yerda, ish qilayotgan joyida bo'lishi kerak.
    //
    //  Huquqi `sales.view`/`sales.manage`: har savdo xodimi O'Z
    //  foizini ko'radi, reja qo'yish esa `sales.kpi` da (direktor,
    //  savdo bo'lim boshlig'i, administrator) — chegara SERVERDA.
    //  ★ MAVJUD MAHSULOT (zavod qarori, 2026-12): turi bo'yicha T/M
    //  omborda va ishlab chiqarishda nima bor, qancha band, qachon
    //  omborga tushadi va qancha pul turibdi.
    { href: '/mavjud.html', mod: 'sales', nav: 'Mavjud mahsulot',
      title: 'Mavjud mahsulot', lead: 'Turi bo\'yicha',
      text: "T/M ombor va ishlab chiqarish \u00b7 soni, bronda, sotuvga \u00b7 T/M omborga tushish kuni \u00b7 narx va summa",
      perm: ['sales.view', 'sales.manage', 'production.reports'] },
    { href: '/savdo-kpi.html', mod: 'sales', nav: 'KPI',
      title: 'Savdo KPI', lead: 'Reja, fakt va bonus',
      text: "Tushum, AKB va segment bo'yicha oylik reja \u00b7 og'irlik bilan umumiy foiz \u00b7 shu bugungacha indeks va prognoz \u00b7 bonus stavkasi",
      perm: ['sales.view', 'sales.manage'] },
    //  ★ GRAFIK (zavod qarori, 2026-12): savdo, pul tushumi va mijozlar
    //  qarzi oylar bo'yicha bitta chizmada.
    { href: '/savdo-grafik.html', mod: 'sales', nav: 'Grafik',
      title: 'Savdo grafigi', lead: 'Savdo, tushum, qarz',
      text: "Oylar bo'yicha chiziqli grafik · mahsulot turi va mijoz filtri · tushumning savdoga nisbati",
      perm: ['sales.view', 'sales.manage'] },
    { href: '/qarzdorlik.html', mod: 'sales', nav: 'Qarzdorlik',
      title: 'Qarzdorlik', lead: 'Oraliq bo\'yicha',
      text: "Davr boshiga \u00b7 qarzdor/haqdor aylanmasi \u00b7 davr oxiriga \u00b7 mijoz kesimida harakatlari bilan",
      perm: ['sales.view', 'sales.manage'] },
    //  Qarzdorlik BARCHA mijozni bitta jadvalda ko'rsatadi, dalolatnoma
    //  esa BITTA mijozning har bir qatorini hujjat qilib beradi — mijoz
    //  bilan yuzma-yuz o'tirib solishtiriladigan qog'oz.
    { href: '/dalolatnoma.html', mod: 'sales', nav: 'Solishtirma dalolatnoma',
      title: 'Solishtirma dalolatnoma', lead: 'Mijoz bilan solishtirish',
      text: "Bitta mijozning davr ichidagi har bir harakati \u00b7 chiqim bosilsa yuk xati, to'lov bosilsa kirim orderi \u00b7 yonida yugurib boradigan qoldiq",
      perm: ['sales.view', 'sales.manage'] },
    //  \u2605 SOTUV NARXLARI. \u00abTa'minot va xom ashyo \u2014 bitta bo'lim\u00bb
    //  o'zgarishida bu qator materiallar bilan birga bexosdan o'chib
    //  ketgan edi: sahifa ham, API ham joyida qoldi, menyuda esa
    //  havolasi yo'qoldi. Xarid narxlari (`/xarid-narxlar.html`)
    //  bilan adashtirmaslik kerak \u2014 bu SAVDO narxi.
    { href: '/narxlar.html', mod: 'sales', nav: 'Narxlar',
      title: 'Narxlar', lead: 'Ulgurji va chakana',
      text: "Har mahsulotning ikki narxi \u00b7 menejer undan past sota olmaydi",
      //  \u2605 FAQAT DIREKTORDA (zavod qarori, 2026-09): narx siyosati
      //  uning ishi. `production.manage` yetarli emas \u2014 u katalog
      //  huquqi. Tekshiruv baribir serverda.
      perm: ['sales.discount'] },
    //  Hujjat sahifalari menyuda turmaydi: ular boshqa sahifadan,
    //  alohida oynada ochiladi (yukxati.html bilan bir xil).
    //  Bitta hujjat, ikki yo'nalish: mijoz to'laganda KIRIM, ta'minotchiga
    //  to'langanda CHIQIM orderi — ikkala lenta ham shu sahifaga ulanadi
    //  (izoh: public/kassa-orderi.html). Shuning uchun huquqi ham ikkala
    //  tomonniki: ta'minot xodimida savdo huquqi yo'q.
    { href: '/kassa-orderi.html', mod: 'sales', nav: 'Kassa orderi', hidden: true,
      perm: ['sales.view', 'sales.manage', 'purchasing.view', 'purchasing.manage'] },
    { href: '/taminotchilar.html', mod: ['supply', 'refs'], nav: "Ta'minotchilar",
      title: "Ta'minotchilar", lead: "Kimdan sotib olinadi",
      text: "Nomi, yo'nalishi, region, telefon, STIR, mas'ul xodim \u00b7 kirim hujjati va qarzdorlik shunga tayanadi",
      perm: ['purchasing.view', 'purchasing.manage'] },
    //  ★ MATERIALLAR SPRAVOCHNIGI — MA'LUMOTNOMALARDA (zavod qarori,
    //  2026-10). U kundalik ish emas: material bir marta kiritiladi va
    //  keyin faqat nomi tuzatiladi — katalog va mijozlar ro'yxati
    //  bilan bir xil. Ta'minot bo'limida esa kun bo'yi KIRIM va
    //  TALABNOMA ochiladi, spravochnik ularning orasida turib faqat
    //  chalg'itardi.
    { href: '/materiallar.html?tab=ref', mod: 'refs', nav: 'Materiallar',
      title: 'Materiallar', lead: 'Xom ashyo ro\'yxati',
      text: "Nomi \u00b7 o'lchov birligi \u00b7 turkumi \u00b7 ta'minotchilari \u00b7 har rang alohida material",
      perm: ['materials.view', 'materials.request', 'materials.manage',
             'production.manage'] },
    { href: '/ranglar.html', mod: 'refs', nav: 'Ranglar va matolar',
      title: 'Ranglar va matolar', lead: "Tanlov ro'yxati",
      text: "Yangi rang va matoni qo'shish, adashib yozilganini ro'yxatdan olib tashlash",
      perm: ['production.manage'] },
    //  ★ ISHBAY NARXLARI (zavod qarori, 2026-11): bo'lim narxi va
    //  undan ustun turadigan model narxi (izoh: modules/ishbay.js).
    { href: '/ishbay.html', mod: 'refs', nav: 'Ishbay narxlari',
      title: 'Ishbay narxlari', lead: "Bo'lim va model bo'yicha",
      text: "Bir dona ish uchun narx \u00b7 model narxi bo'limnikidan ustun \u00b7 eski yozuvlarni qayta hisoblash",
      perm: ['production.manage'] },
    { href: '/katalog.html', mod: 'refs', nav: 'Katalog',
      title: 'Katalog', lead: 'Mahsulot nomi va guruhi',
      text: "Fason, guruh va marshrut \u2014 yangi mahsulot qo'shish uchun kod tegilmaydi",
      perm: ['production.manage'] },
    // Bo'lim quvvati menyudan olib tashlangan. Sahifaning o'zi
    // (`sozlamalar.html`) va API joyida — kerak bo'lganda shu qatorni
    // izohdan chiqarish kifoya:
    //
    //   { href: '/sozlamalar.html', mod: 'refs', nav: "Bo'lim quvvati",
    //     title: "Bo'lim quvvati", lead: 'Muddat bashorati',
    //     text: "Har bo'limning kunlik quvvati — muddat hisobi shunga tayanadi",
    //     perm: ['production.manage'] },
    //
    // Muddat endi quvvatdan emas, marshrutdan hisoblanadi (har bo'limda
    // bir kun — izoh: sql/register.sql), shuning uchun bu sahifa
    // muddatga umuman kerak emas.
    //  ★ ISH HAQI — oyma-oy hisoblandi · to'landi (izoh:
    //  modules/payroll.js). To'langani kassadan o'qiladi.
    { href: '/ish-haqi.html', mod: 'payroll', nav: 'Ish haqi',
      title: 'Ish haqi', lead: 'Hisoblandi · to\'landi',
      text: "Har xodim oyma-oy: boshiga + hisoblandi − to'landi = oxiriga",
      //  Tsex boshlig'i — faqat o'z tsexining odamlari (payroll.shop).
      perm: ['payroll.view', 'payroll.manage', 'payroll.shop'] },
    //  ★ OYLIK HISOBOTI (izoh: modules/payroll.js, `/report`) —
    //  direktor va administrator: kimga, qachon, qaysi moddadan.
    { href: '/oylik-hisobot.html', mod: 'payroll', nav: 'Oylik hisoboti',
      title: 'Oylik hisoboti', lead: 'Kimga · qachon · qaysi moddadan',
      text: "Har xodim oyma-oy: hisoblandi, to'landi, qoldiq · to'lovlar sanasi, moddasi va kim bergani · xodimi tanlanmagan oylik",
      perm: ['payroll.report'] },
    { href: '/xodimlar.html', mod: 'payroll', nav: 'Xodimlar',
      title: 'Xodimlar', lead: 'Rollar va kirish',
      text: "Xodim qo'shish, PIN berish, rol va tsex biriktirish",
      perm: ['admin.users'] },
    //  ★ AI XARAJATI (izoh: modules/tahlilchi.js) — Tahlilchi AI ga
    //  kim qancha savol berdi va Claude API ga qancha pul ketdi.
    { href: '/ai-xarajat.html', mod: 'payroll', nav: 'AI xarajati',
      title: 'AI xarajati', lead: 'Tahlilchi AI',
      text: "Kim qancha savol berdi · kunlar bo'yicha xarajat · kimga ochiq va kuniga necha savol",
      perm: ['admin.users'] },

    // ─────────────────────────────────────────── HALI YOZILMAGAN BO'LIMLAR
    //
    //  Sahifasi yo'q bo'lim ham ro'yxatda turadi: `href` bo'lmasa menyuda
    //  kulrang, bosilmaydigan bo'lib chiqadi. Tizim qanday o'sishi
    //  ko'rinib tursin — xodim ham, ishlab chiquvchi ham qayerda nima
    //  turishini oldindan biladi.
    //
    //  Bo'lim yozilganda shu qatorga `href`, `title`, `lead` va `text`
    //  qo'shiladi, boshqa hech narsa o'zgartirilmaydi.

    // Savdo. "Buyurtma shakllantirish" alohida sahifa emas: buyurtma shu
    // yerdan yoziladi ham, ochiladi ham — ikki sahifa bo'lsa menejer yangi
    // buyurtmani qayerdan boshlashni har safar o'ylab o'tirardi.
    //  ★ «Buyurtmalar arxivi» va «O'chirilgan buyurtmalar» OLIB
    //  TASHLANDI (zavod qarori, 2026-09): ikkalasi ham alohida bo'lim
    //  emas, buyurtmalar ro'yxatining FILTRI — «Chiqib ketdi» va
    //  «Bekor qilingan» tablari o'sha yerda turibdi. Alohida sahifa
    //  qilinsa bitta ro'yxat uch joyda yashardi va menejer qaysi
    //  biridan qidirishni har safar o'ylab o'tirardi.
    //
    //  «Solishtirma dalolatnoma» ham olib tashlandi, lekin boshqa
    //  sababdan: u ALLAQACHON yozilgan va o'z sahifasi bilan yuqorida
    //  turibdi (`/dalolatnoma.html`). Bu yerda qolgani nusxa edi va
    //  ekranda bitta bo'lim ikki marta ko'rinardi — biri ishlaydigan
    //  havola, ikkinchisi «rejada» degan kulrang yozuv.
    //  ★ MIJOZDAN QAYTARISH (zavod qarori, 2026-10): menejer yozadi,
    //  ombor mudiri qabul qiladi — sahifa ikkala bo'limda ham.
    //  ★ SAVDOSI BOR XODIMDA FAQAT SAVDODA (zavod qarori, 2026-10):
    //  ikkala bo'limda turgani takror edi va Ombor bo'limi aynan shu
    //  sahifadan ochilardi. Ombor mudirida savdo yo'q — unga qoladi.
    { href: '/qaytarish.html', mod: ['sales', 'warehouse'], nav: 'Qaytib olish (mijozdan)',
      modYoq: { warehouse: ['sales.view', 'sales.manage'] },
      title: 'Mijozdan qaytarish', lead: 'Qaytgan mahsulot',
      text: "Menejer hujjat yozadi \u00b7 ombor mudiri qabul qiladi \u00b7 qarz sotilgan narxda kamayadi",
      perm: ['sales.view', 'sales.manage', 'warehouse.view', 'warehouse.move',
             'warehouse.manage'] },

    // ═══════════════════════════════ TA'MINOT VA XOM ASHYO
    //
    //  Zanjir bo'yicha tartiblangan, ekranda ham shunday o'qiladi:
    //  kimdan olamiz → nima so'raldi → nima keldi → tsexga nima berildi
    //  → qancha qarzmiz → qanday narxda.
    //
    //  ★ PANEL IKKI MODULDA: T/M ombor mudiri bilan xom ashyo mudiri
    //  IKKI xil odam va ularning huquqi ham boshqa. Sahifa ikkalasini
    //  ham ko'rsatadi, lekin huquqi yo'q bloki UMUMAN chizilmaydi —
    //  bo'sh blok «nega bo'sh» degan savol qoldirardi.
    { href: '/ombor-panel.html', mod: ['warehouse', 'supply'], nav: 'Panel',
      title: 'Ombor paneli', lead: 'Javonda nima bor',
      text: "T/M ombor va vitrinalar qoldig'i \u00b7 kirim-chiqim oylar bo'yicha \u00b7 javonda ko'p turgan mahsulot \u00b7 xom ashyo qiymati, minus qoldiq, zayavka va talabnoma \u00b7 ta'minotchilarga qarz",
      perm: ['warehouse.view', 'warehouse.manage',
             'materials.view', 'materials.manage'] },

    //  ★ BITTA SAHIFA, UCH QATOR (izoh: `yoli`, `shuSahifa`).
    //  Kirim, talabnoma va buyurtma uchalasi ham `/materiallar.html` ni
    //  ochadi va faqat KO'RINISHI boshqa: qidiruv, chop etish va ombor
    //  doirasi mantiqi bitta joyda qoladi.
    { href: '/materiallar.html?tab=kirim', mod: 'supply', nav: 'Kirimlar',
      title: "Kirim hujjatlari", lead: 'Ta\'minotchidan kelgan mol',
      text: "Hujjat omborni to'ldiradi VA ta'minotchining qarzini oshiradi \u00b7 narx va valyuta hujjat bo'yicha",
      perm: ['materials.view', 'materials.manage', 'purchasing.view'] },

    //  ★ DAVALCHA (zavod qarori, 2026-11; izoh: modules/davalcha.js):
    //  xom ashyo bizniki, ishlab chiqaruvchi kazirok qilib qaytaradi.
    { href: '/davalcha.html', mod: 'supply', nav: 'Davalcha',
      title: 'Davalcha', lead: 'Ishlab chiqaruvchiga xom ashyo',
      text: "Me'yor va ish haqi · kazirok qabul qilinadi, xom ashyo me'yor bo'yicha ayiriladi · qarzga faqat ish haqi",
      perm: ['materials.view', 'materials.manage', 'purchasing.view',
             'production.manage'] },

    //  ★ TALABNOMA — ZAVOD OMBORIDAN TSEXGA (zavod qarori, 2026-10).
    //  Alohida «Chiqim» bo'limi yozilmadi: zavoddan material faqat
    //  talabnoma bilan chiqadi, ya'ni ikkalasi BITTA narsa va ikki nom
    //  bitta ishni ikki joyda qidirtirardi. Harakat lentasi esa shu
    //  sahifaning ichida ikkinchi tab bo'lib turadi — «qaysi talabnoma
    //  bilan ketdi» degan savoldan keyingi savol aynan shu.
    { href: '/materiallar.html?tab=talab', mod: 'supply', nav: 'Talabnoma',
      title: 'Talabnomalar', lead: 'Zavod omboridan tsexga',
      text: "Tsex so'raydi, ombor chiqaradi \u00b7 yonida harakat lentasi: qaysi material qayerga ketdi",
      perm: ['materials.view', 'materials.request', 'materials.manage'] },

    //  ★ FURNITURA YUK XATIGA (zavod qarori, 2026-11): mudir chiqayotgan
    //  buyurtmaning har mahsulotiga furnitura yozadi; yozilmaguncha
    //  ombor mudiri chiqara olmaydi (izoh: modules/materials.js).
    { href: '/furnitura.html', mod: 'supply', nav: 'Furnitura yuk xatiga',
      title: 'Furnitura yuk xatiga', lead: 'Chiqayotgan buyurtmalar',
      text: "Har mahsulotga ruchka, petlya va boshqasi · yozilmaguncha buyurtma chiqmaydi",
      perm: ['materials.view', 'materials.manage'] },

    { href: '/materiallar.html?tab=zay', mod: 'supply', nav: 'Buyurtmalar',
      title: 'Xarid buyurtmalari', lead: 'Nima sotib olinadi',
      text: "Ombor yozadi, ta'minot bajaradi \u00b7 kimdan olinishi va qachon kelishi shu yerda",
      perm: ['materials.view', 'materials.request', 'materials.manage',
             'purchasing.view'] },

    //  Aylanma-saldo qaydnomasi (ОСВ): saldo boshiga, davr aylanmasi
    //  va saldo oxiriga — har biri qarzdor/haqdor bo'lib. Mijozlar
    //  hisoboti bilan bir xil shakl, tomoni esa teskari.
    { href: '/taminot-qarzdorlik.html', mod: 'supply', nav: 'Qarzdorlik',
      title: "Ta'minot qarzdorligi", lead: 'Kimga qancha qarzmiz',
      text: "Oraliq bo'yicha: davr boshiga \u00b7 davr ichida \u00b7 davr oxiriga",
      perm: ['purchasing.view', 'purchasing.manage'] },
    //  \u2605 GRAFIK (zavod qarori, 2026-12): savdo grafigining ko'zgusi \u2014
    //  kirim, to'langan pul va ta'minotchilarga qarz oylar bo'yicha.
    { href: '/taminot-grafik.html', mod: 'supply', nav: 'Grafik',
      title: "Ta'minot grafigi", lead: "Kirim, to'lov, qarz",
      text: "Oylar bo'yicha chiziqli grafik \u00b7 ta'minotchi filtri \u00b7 to'lovning kirimga nisbati",
      perm: ['purchasing.view', 'purchasing.manage'] },

    //  Hali yozilmaganlar — reja sahifasida turadi va nima
    //  kutilayotgani ko'rinib tursin.
    //  ★ MIJOZLARNIKI BILAN BIR XIL SHAKL (`/dalolatnoma.html`):
    //  ikkalasi bitta ko'z bilan o'qiladi va bittasida bo'lgan narsa
    //  ikkinchisida bo'lmasa shakl buzilardi. Tomoni esa TESKARI —
    //  ta'minotchi passiv hisob (izoh: sahifaning ichida).
    { href: '/taminot-dalolatnoma.html', mod: 'supply',
      nav: 'Solishtirma dalolatnoma',
      title: 'Solishtirma dalolatnoma', lead: "Ta'minotchi bilan yuzma-yuz",
      text: "Bitta ta'minotchi, bitta oraliq \u00b7 davr boshiga, har harakat va davr oxiriga \u00b7 to'lov qatori bosilsa chiqim orderi ochiladi",
      perm: ['purchasing.view', 'purchasing.manage'] },
    //  ★ XARID narxlari — SOTUV narxlari bilan adashtirmaslik kerak:
    //  ikkalasi ham «Narxlar», lekin biri savdoda va faqat direktorda
    //  (`sales.discount`), bu esa ta'minotniki. Shuning uchun nomida
    //  qaysi narx ekani YOZILIB turadi.
    { href: '/xarid-narxlar.html', mod: 'supply', nav: 'Narxlar',
      title: 'Xarid narxlari', lead: 'Qaysi materialni qancha olganmiz',
      text: "Oxirgi narx \u00b7 o'tgan safarga nisbatan o'zgarish \u00b7 o'rtacha narx \u00b7 qator bosilsa narx tarixi: qachon, kimdan, qaysi valyutada",
      perm: ['purchasing.view', 'purchasing.manage',
             'materials.view', 'materials.manage'] },
    //  ★ QAYTARISH — KIRIMNING TESKARISI va shuning uchun o'sha
    //  sahifaning yana bir ko'rinishi (izoh: `KORINISH`,
    //  `materiallar.html`): hujjat ikki ishni birga qiladi —
    //  omborni KAMAYTIRADI va ta'minotchining qarzini KAMAYTIRADI.
    //  Huquqi kirim bilan bir xil (`materials.manage`): javondagi
    //  molni qaytarib beradigan odam o'sha molni qabul qilgan odam.
    { href: '/materiallar.html?tab=qayt', mod: 'supply',
      nav: "Ta'minotchiga qaytarib berish",
      title: "Ta'minotchiga qaytarilgan",
      lead: 'Brak yoki kelishmagan mol',
      text: "Hujjat omborni kamaytiradi VA ta'minotchining qarzini kamaytiradi \u00b7 sabab majburiy \u00b7 zavod omboridan yoziladi",
      perm: ['materials.view', 'materials.manage', 'purchasing.view'] },

    //  ★ XOM ASHYO SOTUVI (zavod qarori, 2026-12; izoh: sql/cash.sql,
    //  `mat_sales`) — ombor mudiri yozadi: ombor kamayadi, xaridorning
    //  qarzi oshadi, foyda-zararda alohida qator.
    { href: '/xom-sotuv.html', mod: 'supply', nav: 'Xom ashyo sotuvi',
      title: 'Xom ashyo sotuvi', lead: 'Ortiqcha xom ashyoni sotish',
      text: "Ombor kamayadi \u00b7 xaridorning qarziga yoziladi \u00b7 foyda-zararda alohida qator",
      perm: ['materials.manage', 'production.manage'] },

    // Ombor. Zavodda bir nechta ombor bor (tayyor mahsulot, xom ashyo,
    // va zavod aytadigan boshqalari), shuning uchun bo'limga kirilganda
    // avval omborlar ro'yxati chiqadi — shu qator birinchi turgani
    // uchun yuqoridagi "Ombor" havolasi o'sha yerga olib boradi.
    { href: '/omborlar.html', mod: 'warehouse', nav: 'Omborlar',
      title: 'Omborlar', lead: 'Zavod omborlari',
      text: "Har ombor alohida: tayyor mahsulot, xom ashyo \u00b7 qoldig'i yonida turadi",
      perm: ['warehouse.view', 'production.view'] },
    //  ★ OMBORLAR ARO HARAKAT — «Omborlar» ning YONIDA. Ilgari u ombor
    //  sahifasining «Qaytarish» tabida turardi: T/M ombor mudiri
    //  vitrinaga mahsulot jo'natmoqchi bo'lib, tugmani «qaytarish»
    //  degan tab ichidan izlardi va topa olmasdi. Hujjat ikki
    //  yo'nalishda ham bitta, shuning uchun sahifasi ham bitta.
    { href: '/omborlar-aro.html', mod: 'warehouse', nav: 'Omborlar aro harakat',
      title: 'Omborlar aro harakat', lead: "Ombordan omborga jo'natish",
      text: "Hujjat uch bosqich: shakllantirish \u00b7 jo'natish \u00b7 qabul qilish \u00b7 mahsulot faqat qabul qilinganda ko'chadi",
      perm: ['warehouse.view', 'warehouse.move', 'warehouse.manage', 'sales.manage'] },
    // Menyuda ko'rinmaydi: omborga faqat omborlar ro'yxati orqali
    // kiriladi. Ikki yo'l bo'lsa, ertaga omborlar ko'payganda biri
    // ikkinchisidan orqada qolardi — menyuda bitta ombor, ro'yxatda
    // beshta. Sahifa ro'yxatda qoladi: shusiz uning ustida turganda
    // yuqoridagi "Ombor" bo'limi yonib turmaydi.
    { href: '/ombor.html', mod: 'warehouse', nav: 'T/M ombor', hidden: true,
      title: 'Tayyor mahsulot ombori', lead: 'Qoldiq va qabul qilish',
      text: "Turi, rangi, matosi bo'yicha qoldiq \u00b7 qatorni ochsa konver raqamlari \u00b7 qadoqlash tsexidan qabul qilish",
      perm: ['warehouse.view', 'production.view'] },
    //  Yuk xati menyuda ko'rinmaydi: u bitta buyurtmaning hujjati,
    //  ro'yxatdan emas, buyurtmadan ochiladi — savdo buyurtma oynasidan,
    //  ombor mudiri esa «Jo'natish» tabidagi tugmadan. Ro'yxatda qolishi
    //  kerak: shusiz sahifa ustida turganda yuqoridagi bo'lim yonmaydi.
    { href: '/yukxati.html', mod: ['sales', 'warehouse'], nav: 'Yuk xati', hidden: true,
      title: 'Yuk xati', lead: 'Buyurtma hujjati',
      text: "Yetkazib beruvchi va mijoz \u00b7 qatorlar va summa \u00b7 chiqarib yuboruvchi va qabul qiluvchi imzosi",
      perm: ['sales.view', 'sales.manage', 'warehouse.move', 'warehouse.manage'] },
    { mod: 'warehouse', nav: 'Omborga kirim',           perm: ['warehouse.move'] },
    { mod: 'warehouse', nav: 'Hisobdan chiqarish',      perm: ['warehouse.manage'] },

    // Hisobotlar
    { mod: 'reports', nav: 'Moliyaviy hisobotlar', perm: ['cash.view', 'production.manage'] },
    { mod: 'reports', nav: 'Savdo hisobotlari',    perm: ['sales.view', 'production.view'] },
    { mod: 'reports', nav: 'Ombor va tovarlar',    perm: ['warehouse.view', 'production.view'] },
  ];

  // Sahifa bir nechta modulda turishi mumkin: `mod` ro'yxat bo'lsa, u har
  // birida ko'rinadi. Mijozlar shunday — savdo uchun ham kerak,
  // ma'lumotnoma sifatida ham.
  //  `modYoq` — sahifa shu bo'limda turmaydi, agar xodimda o'sha
  //  huquqlardan biri bo'lsa: u sahifani o'z bo'limida allaqachon
  //  ko'radi va ikkinchi joyda takror faqat chalg'itadi.
  const inMod = (p, code) => {
    if (p.modYoq?.[code] && can(...p.modYoq[code])) return false;
    return Array.isArray(p.mod) ? p.mod.includes(code) : p.mod === code;
  };

  // Bir nechta modulda turgan sahifaga qaysi bo'limdan kirilgani manzilga
  // yoziladi — shunda menyu o'sha bo'limni yoqib turadi.
  //  ★ SAHIFA MANZILIDA `?tab=` BO'LISHI MUMKIN (zavod qarori, 2026-10).
  //  Bitta sahifa menyuda bir nechta qator bo'lib turadi: «Kirimlar»,
  //  «Talabnoma» va «Buyurtmalar» uchalasi ham `/materiallar.html` ni
  //  ochadi, faqat boshqa ko'rinish bilan. Uch nusxa sahifa yozilsa
  //  qidiruv, chop etish va doira mantiqi uch joyda turardi va biri
  //  ertaga ikkinchisidan ajralib ketardi.
  //
  //  ★ «REJADA» QATORIDA HAVOLA YO'Q, va bu yerda u YIQITARDI. Menyuda
  //  hali yozilmagan bo'limlar kulrang yozuv bo'lib turadi
  //  (`{ mod, nav, perm }` — `href` siz). `PAGES.find(shuSahifa)` esa
  //  butun ro'yxatni kechib o'tadi, FILTRLANMAGAN holida: birinchi
  //  href'siz qatorga yetganda `p.href.split` yiqilar, `drawNav`
  //  to'xtar va `App.start` sahifaning O'Z yuklash funksiyasiga
  //  umuman yetib bormasdi — ekran bo'sh qolardi. `Array.find`
  //  birinchi topilganda to'xtaydi, shuning uchun ro'yxatda o'sha
  //  qatordan OLDIN turgan sahifalar ishlar, keyingilari esa
  //  jimgina bo'sh ochilardi (ombor paneli shunday edi).
  const yoli = (p) => (p.href || '').split('?')[0];
  const hrefFor = (p, code) => {
    if (!Array.isArray(p.mod)) return p.href;
    return p.href + (p.href.includes('?') ? '&' : '?') + 'm=' + code;
  };
  //  Qaysi qator «yoniq»: manzil bir xil VA havoladagi har parametr
  //  joriy manzilda ham shunday bo'lsa. `?m=` tekshirilmaydi — u
  //  qaysi BO'LIMDAN kirilganini aytadi, sahifani emas.
  const shuSahifa = (p) => {
    //  Havolasi yo'q qator hech qachon «joriy sahifa» bo'lmaydi.
    if (!p.href) return false;
    const bu = location.pathname === '/index.html' ? '/' : location.pathname;
    if (yoli(p) !== bu) return false;
    const kerak = new URLSearchParams(p.href.split('?')[1] || '');
    const bor = new URLSearchParams(location.search);
    for (const [k, v] of kerak) if (bor.get(k) !== v) return false;
    return true;
  };

  // Xodimga ochiq sahifalar
  // `hidden` — sahifa boshqa sahifa orqali ochiladi, menyuda ham, bosh
  // sahifadagi kartochkalar orasida ham turmaydi.
  //  Vazifalarsiz rol (izoh: sql/tasks.sql): doska ham, bo'lim ham yo'q.
  const vazifasiz = (p) => me?.no_tasks === true
    && (Array.isArray(p.mod) ? p.mod : [p.mod || p.code]).includes('tasks');
  const pages = () => PAGES.filter((p) =>
    !p.hidden && !vazifasiz(p) && (!p.perm.length || can(...p.perm)));

  // Har sahifada bir xil navigatsiya: yuqorida asosiy bo'limlar, ostida
  // shu bo'limning sahifalari. Ilgari sahifalar bir-biriga bog'lanmagan edi
  // va har biriga alohida manzil bilan kirilardi — xodim uchun bu ishlamaydi.
  function drawNav() {
    const top = document.querySelector('.top');
    if (!top || document.querySelector('.nav')) return;

    const here = location.pathname === '/index.html' ? '/' : location.pathname;
    const open = pages();
    // Qaysi bo'limdamiz. Manzildagi `?m=` ustuvor: modul rejasi sahifasi ham,
    // bir nechta modulda turgan sahifa ham qaysi bo'limdan kirilganini
    // shu bilan aytadi.
    const q = new URLSearchParams(location.search).get('m');
    const cur = PAGES.find(shuSahifa) || PAGES.find((p) => yoli(p) === here);
    const active = (q && MODULES.some((m) => m.code === q)) ? q
      : cur ? (Array.isArray(cur.mod) ? cur.mod[0] : cur.mod) : null;

    // Xodim faqat o'ziga biriktirilgan bo'limlarni ko'radi. Huquqi yo'q
    // bo'lim umuman chizilmaydi — "rejada" deb ko'rsatish ham ortiqcha:
    // kassirga ishlab chiqarish bo'limi hech qachon kerak bo'lmaydi.
    //  ★ BO'LIM O'Z SAHIFALARIDAN OCHILADI (zavod qarori, 2026-10).
    //  Huquq IKKI joyda yozilgan edi — bo'limda va sahifada — va
    //  ikkalasi ajralib ketdi: «Materiallar» spravochnigi
    //  `materials.manage` ga ochiq, lekin u «Ma'lumotnomalar»
    //  bo'limida turadi va BO'LIM faqat `production.manage` ni
    //  so'rardi. Xom ashyo mudirida sahifa ochiq edi-yu, unga
    //  boradigan menyu qatori UMUMAN chizilmasdi: «+ Material»
    //  tugmasini topadigan joy qolmagandi.
    //
    //  Endi bo'lim o'ziga ochiq BITTA sahifa bo'lsa ko'rinadi —
    //  shart sahifada, bitta joyda. `m.perm` o'z joyida qoladi va
    //  faqat SAHIFASI YO'Q bo'limga kerak (`assets` — «rejada»):
    //  u yerda tekshiradigan sahifa yo'q.
    const mods = MODULES
      .filter((m) => !vazifasiz(m))
      .filter((m) => open.some((p) => inMod(p, m.code))
                  || !m.perm.length || can(...m.perm))
      .map((m) => {
        const on = m.code === active ? ' class="on"' : '';
        const first = open.find((p) => inMod(p, m.code) && p.href);
        //  `data-mod` / `data-page` — navbat belgisi shu bo'yicha
        //  qo'yiladi (`navbatTick`). Manzildan ajratib olish ham
        //  mumkin edi, lekin bir nechta modulda turgan sahifa
        //  `?m=` bilan keladi va qaysi bo'limniki ekani manzildan
        //  emas, shu yerdan aniq ko'rinadi.
        if (first) return `<a href="${hrefFor(first, m.code)}" data-mod="${m.code}"${on}>${m.name}</a>`;
        // Sahifasi yo'q, lekin bo'limlari rejalashtirilgan modul: reja
        // sahifasiga olib boradi — nima kutilayotgani ko'rinib tursin.
        if (open.some((p) => inMod(p, m.code)))
          return `<a href="/modul.html?m=${m.code}" data-mod="${m.code}"${on}>${m.name}</a>`;
        return `<span class="soon" title="Bu bo'lim hali yozilmagan">${m.name}</span>`;
      }).join('');

    // Faol bo'limning sahifalari. Bo'limda bitta sahifa bo'lsa ikkinchi
    // qator ortiqcha — ko'rsatilmaydi.
    // Ostki qatorda faqat yozilgan sahifalar. Rejadagilar bu yerda ham
    // ko'rsatilsa, modul sahifasidagi ro'yxatni ikkinchi marta takrorlab
    // qo'yardi — ular "Bo'limlar" havolasi ortida, bir joyda turadi.
    const sub = active ? open.filter((p) => inMod(p, active) && p.href) : [];
    const plan = active && open.some((p) => inMod(p, active) && !p.href)
      ? `<a href="/modul.html?m=${active}"${here === '/modul.html' ? ' class="on"' : ''}>Bo'limlar</a>`
      : '';
    const links = sub.map((p) =>
      `<a href="${hrefFor(p, active)}" data-page="${p.href}"${
        shuSahifa(p) ? ' class="on"' : ''}>${p.nav}</a>`).join('');
    const subRow = (sub.length + (plan ? 1 : 0)) > 1
      ? `<nav class="nav sub">${links}${plan}</nav>` : '';

    top.insertAdjacentHTML('afterend', `<nav class="nav mods">${mods}</nav>${subRow}`);
    navbatTick();

    // Sarlavha bosh sahifaga olib borsin — odam avval shuni bosadi
    const brand = top.querySelector('.brand');
    if (brand && here !== '/') {
      brand.style.cursor = 'pointer';
      brand.onclick = () => { location.href = '/'; };
    }
  }

  //  ★ NAVBAT XODIMNI O'ZI TOPADI — BELGI MENYUDA TURADI.
  //
  //  Xodim kun bo'yi bitta sahifada o'tirmaydi: direktor jurnalda,
  //  tsex boshlig'i bo'limlar ekranida, ombor mudiri qoldiqda bo'ladi.
  //  Ilgari navbatni BILISH uchun tegishli sahifani ochib ko'rishdan
  //  boshqa yo'l yo'q edi va ertalab jo'natilgan konver kechgacha
  //  qabul qilinmay turardi.
  //
  //  Shuning uchun belgi MENYUDA, ikki joyda: bo'lim nomida va sahifa
  //  havolasida — bo'lim yopiq bo'lsa ostki qator umuman chizilmaydi,
  //  ya'ni faqat bo'lim belgisi ko'rinadi va u yerga bosiladi.
  //  Sahifa sarlavhasiga ham yoziladi (`(3) ZELTA`): boshqa tabda
  //  turgan odam yorliqning O'ZIDAN ko'radi.
  //
  //  Qaysi navbat kimniki ekani SERVERDA hal qilinadi
  //  (`modules/nav.js`): bu yerda huquq ham, doira ham tekshirilmaydi —
  //  ikki joyda yozilgan qoida bir kun bir-biridan ajralib ketardi va
  //  ekranda ko'rinmaydigan sahifaning raqami turib qolardi.
  //
  //  BITTA zanjir bilan va faqat oyna ochiq turganda — buyurtmalar
  //  sahifasidagi `planTick` bilan bir xil qoida: brauzer tabni
  //  uxlatganda so'rov ham to'xtaydi.
  let navbatTimer = null;
  let navbat = [];
  const BAZA_TITLE = document.title;

  async function navbatTick() {
    clearTimeout(navbatTimer);
    if (!me) return;
    try { navbat = (await api('/api/navbat')).navbat || []; }
    catch { /* tarmoq uzildi — belgi eskicha qoladi, xato ko'rsatilmaydi */ }
    chizNavbat();
    if (document.visibilityState !== 'hidden')
      navbatTimer = setTimeout(navbatTick, 60000);
  }

  //  Bitta bo'limda bir nechta navbat bo'ladi (omborda: qabul qilish,
  //  chiqarish, qaytarish) — bo'lim nomidagi raqam ularning YIG'INDISI,
  //  izohda esa har biri alohida yoziladi. Aks holda «5» degan raqam
  //  nimadan yig'ilganini ochib ko'rmasdan bilib bo'lmasdi.
  function chizNavbat() {
    const jami = navbat.reduce((s, q) => s + q.n, 0);
    document.title = jami ? `(${jami}) ${BAZA_TITLE}` : BAZA_TITLE;

    const son = new Map(), izoh = new Map();
    for (const q of navbat) {
      if (!q.n) continue;
      for (const k of [`p:${q.page}`, `m:${q.mod}`]) {
        son.set(k, (son.get(k) || 0) + q.n);
        izoh.set(k, [...(izoh.get(k) || []), q.izoh]);
      }
    }

    for (const a of document.querySelectorAll('.nav a')) {
      a.querySelector('.badge')?.remove();
      const k = a.dataset.mod ? `m:${a.dataset.mod}`
              : a.dataset.page ? `p:${a.dataset.page}` : null;
      const n = k && son.get(k);
      if (!n) continue;
      a.insertAdjacentHTML('beforeend',
        ` <span class="badge" title="${izoh.get(k).join(' \u00b7 ')}">${n}</span>`);
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') navbatTick();
  });

  // Sahifa shu bilan boshlanadi:
  //   App.start(me => { ... }, 'production.view')
  async function start(onReady, ...required) {
    if (!me && token()) { try { me = await api('/api/auth/me'); } catch { me = null; } }
    if (!me) await tryTelegram();
    if (!me) return gate();

    if (required.length && !can(...required)) {
      document.body.innerHTML =
        `<div class="card" style="max-width:420px;margin:80px auto;text-align:center">
           <h2>Ruxsat yo'q</h2>
           <p class="muted" style="margin:10px 0 18px">Bu bo'lim sizning rolingizga ochiq emas.</p>
           <button onclick="App.logout()">Boshqa hisob bilan kirish</button></div>`;
      return;
    }
    // Sarlavhadagi foydalanuvchi paneli
    const slot = document.getElementById('erpUser');
    if (slot) slot.innerHTML =
      `<span class="muted">${me.name}${me.roles[0] ? ' · ' + me.roles[0].name : ''}</span>
       <button onclick="App.logout()">Chiqish</button>`;
    drawNav();
    onReady(me);
  }

  //  ★ ZAVOD KALITLARI — BITTA JOYDA CHIZILADI (izoh: sql/core.sql).
  //
  //  Kalit ikki sahifada turadi (kassa va xom ashyo) va u yerda
  //  ikki nusxa yozilsa bir kun ular ajralib ketardi: bir ekranda
  //  belgi yoqilgan, ikkinchisida sababi boshqacha yozilgan bo'lib
  //  qolardi.
  //
  //  ★ KO'RADI HAMMA, YOQADI ADMINISTRATOR. Qoida pulga va ombor
  //  qoldig'iga tegadi, ya'ni uni kim yoqqani muhim; lekin RAD
  //  ETILGAN odam nega rad etilganini bilishi kerak, shuning uchun
  //  holat hammaga ko'rinadi. Tekshiruv baribir serverda —
  //  katakchani yashirish himoya emas.
  async function kalitlar(el, kodlar) {
    if (!el) return;
    let r;
    try { r = await api('/api/admin/settings'); } catch { return; }
    const mos = r.rows.filter((k) => !kodlar || kodlar.includes(k.kod));
    if (!mos.length) return;
    const yoza = can('admin.users');
    el.innerHTML = `<div class="card"><h2>Qoidalar</h2>${mos.map((k) => `
      <div class="row" style="gap:10px;align-items:flex-start;margin-top:8px">
        <input type="checkbox" style="width:auto;margin-top:3px"
          ${k.on ? 'checked' : ''} ${yoza ? '' : 'disabled'}
          onchange="App.kalitYoz('${k.kod}', this)">
        <span style="flex:1">${k.nom}
          <span class="muted" style="font-size:12px;display:block">${k.izoh}${
            yoza ? '' : ' · o\'zgartirishni administrator qiladi'}</span></span>
      </div>`).join('')}</div>`;
  }

  //  Xato bo'lsa katakcha ESKI holatiga qaytariladi: belgilangan
  //  bo'lib turib, aslida saqlanmagan kalit eng yomoni — odam qoida
  //  ishlayapti deb o'ylardi.
  async function kalitYoz(kod, el) {
    const yangi = el.checked;
    try { await api('/api/admin/settings/' + kod, { method: 'PATCH', body: { on: yangi } }); }
    catch (e) { el.checked = !yangi; alert(e.message || 'Saqlanmadi'); }
  }

  return { api, download, upload, blob, can, start, logout, me: () => me, pages, inMod, hrefFor,
           kalitlar, kalitYoz,
           modules: () => MODULES
             .filter((m) => !vazifasiz(m) && (!m.perm.length || can(...m.perm)))
             .map((m) => ({ ...m,
               ready: pages().some((p) => inMod(p, m.code) && p.href) })) };
})();

//  ★ QOTIB TURADIGAN SARLAVHANING QUTISI — BALANDLIGI BITTA JOYDA.
//  Uzun jadval o'z qutisida aylanadi (`.tbox`), chunki `position:sticky`
//  faqat SCROLL KONTEYNER ichida ishlaydi. Balandlik qattiq qiymat edi
//  (64–72vh) va aynan shu yerda tuzoq bor edi: quti tepasida filtr
//  kartochkasi turadi, ya'ni quti ekranning pastidan chiqib ketardi va
//  odam qatorni ko'rish uchun SAHIFANI surardi — quti esa sarlavhasi
//  bilan birga yuqoriga ketardi va «sarlavha qotib turadi» degan va'da
//  buzilardi. Endi quti ekranning QOLGAN qismini to'ldiradi: surilish
//  faqat quti ichida bo'ladi.
//
//  O'lchov SAHIFA SURILISHIDAN qat'i nazar to'g'ri bo'lishi kerak
//  (`+ scrollY`), aks holda surilgan holatda o'lchansa quti har safar
//  uzayib borardi.
//
//  Qayta o'lchash `ResizeObserver` bilan: quti ombor sahifasida har
//  chizilganda YANGIDAN yaratiladi va bir martalik `load` uni
//  ko'rmasdi. O'zgarish 2px dan kichik bo'lsa yozilmaydi — quti
//  qisqarishi body balandligini o'zgartiradi va kuzatuvchi o'zini
//  o'zi chaqirib, aylanib qolardi.
(() => {
  const ENG_PAST = 240;    // shundan past qilinmaydi: quti o'qilmay qoladi
  //  Quti ostida ham joy bor — kartochkaning pastki bo'shlig'i va
  //  `body` ning `padding` i. Hisobga olinmasa sahifa bir necha o'n
  //  piksel surilib turardi.
  //
  //  Lekin u faqat QUTIDAN KEYIN HECH NARSA YO'Q bo'lgan joygacha
  //  sanaladi: yuqoriga ko'tarilib boriladi va element o'z ota-onasining
  //  OXIRGISI bo'lmasa to'xtaladi. Ilgari `body` ning pastidan
  //  o'lchanardi va Xodimlar sahifasida o'sha o'lchovga pastda turgan
  //  ROLLAR kartochkasi ham qo'shilib ketardi: quti eng past chegaraga,
  //  uch qatorga tushib qolardi. Qutidan keyin kartochka bo'lsa sahifa
  //  unga TUSHISHI kerak — bu ortiqcha surilish emas, ikkinchi bo'lim.
  //
  //  Ikki to'rtburchakning AYIRMASI bo'lgani uchun u quti o'lchamidan
  //  ham, sahifa surilishidan ham qat'i nazar bir xil qoladi: kuzatuvchi
  //  o'zini o'zi chaqirib aylanmaydi.
  //  «Keyin hech narsa yo'q» degani JOY EGALLAYDIGAN narsa yo'q degani:
  //  `<script>` ham element va `lastElementChild` unga ilinib qolardi —
  //  o'shanda `body` ning pastki bo'shlig'i sanalmay, oxirigacha
  //  surilganda quti ekran tepasidan chiqib ketar va sarlavha kesilardi.
  //  Oqimdan chiqarilgani ham sanalmaydi: oyna ochilganda `.overlay`
  //  (`position:fixed`) quti ostida turgandek ko'rinib, uni eng past
  //  chegaragacha qisqartirardi.
  const oqimda = (k) => {
    const r = k.getBoundingClientRect();
    if (!r.height) return false;
    const p = getComputedStyle(k).position;
    return p !== 'fixed' && p !== 'absolute';
  };
  function ostidagiJoy(el) {
    let joy = 0;
    for (let k = el; k && k !== document.body; k = k.parentElement) {
      const ota = k.parentElement;
      if (!ota) break;
      let keyin = false;
      for (let s = k.nextElementSibling; s; s = s.nextElementSibling)
        if (oqimda(s)) { keyin = true; break; }
      if (keyin) break;
      joy += ota.getBoundingClientRect().bottom - k.getBoundingClientRect().bottom;
    }
    return joy;
  }
  function olcha() {
    document.querySelectorAll('.tbox').forEach((el) => {
      const h = Math.max(ENG_PAST,
        Math.round(window.innerHeight - ostidagiJoy(el)));
      const hozir = parseFloat(el.style.maxHeight);
      if (!(Math.abs(hozir - h) <= 2)) el.style.maxHeight = h + 'px';
    });
  }
  //  `app.js` <head> da ulanadi, ya'ni bu yerda `document.body` hali
  //  YO'Q: kuzatuvchi darrov qo'yilsa xato bilan yiqilardi va quti
  //  umuman o'lchanmay qolardi.
  function ulan() {
    window.addEventListener('resize', olcha);
    if (window.ResizeObserver) new ResizeObserver(olcha).observe(document.body);
    olcha();
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', ulan);
  else ulan();
})();

//  ★ HAR JADVAL SARLAVHASI BOSILSA SARALANADI (zavod qarori, 2026-12).
//  Har sahifaga alohida yozilmaydi: bu yerda BITTA tutqich hamma
//  jadvalga xizmat qiladi. Ustunda raqam bo'lsa raqam bo'yicha (kattasi
//  oldin), sana bo'lsa sana bo'yicha, qolgani alifbo bo'yicha; ikkinchi
//  bosish — teskari. Bo'sh katak («—») har doim oxirida.
//
//  Tegilmaydi: o'z saralashi bor jadval (sarlavhada `onclick`),
//  `data-nosort`, ko'p qatorli sarlavhaning yuqori qatori.
//  «Jami» qatori va bir necha ustunni egallagan qator (guruh sarlavhasi,
//  oraliq jami) JOYIDA qoladi: saralash faqat ular orasidagi qatorlar
//  ichida bo'ladi — guruh buzilmaydi.
//
//  Sahifa jadvalni qayta chizsa (filtr, qidiruv) tanlangan saralash
//  qayta qo'yiladi: holat sarlavha matni bo'yicha eslab qolinadi.
(() => {
  const holat = new Map();          // imzo → { col, dir }
  const saralangan = new WeakSet(); // allaqachon tartiblangan qatorlar
  const toza = (t) => t.replace(/[↑↓]/g, '').replace(/\s+/g, ' ').trim();
  const imzo = (tr) => location.pathname + '|' +
    [...tr.closest('thead').rows].map((r) =>
      [...r.cells].map((c) => toza(c.textContent)).join('|')).join('/');
  //  Hisobot shakli (foyda-zarar, pul oqimi) — qator tartibi o'zi ma'no, `data-nosort`
  const ishlaydi = (table) => table && !table.closest('[data-nosort]')
    && !table.classList.contains('board')
    && !table.querySelector('thead [onclick]')
    //  `data-s` — sahifa o'zi (serverda) saralaydi: ikkinchi saralash
    //  ham strelka qo'shib, sarlavhada «↓↓↓↓» to'planib qolardi.
    && !table.querySelector('thead th[data-s]');
  const sarlavha = (table) => {
    const rows = table.tHead && table.tHead.rows;
    return rows && rows.length ? rows[rows.length - 1] : null;
  };
  //  Ustunning HAQIQIY o'rni (colspan hisobga olinadi)
  const ornida = (tr, idx) => {
    let k = 0;
    for (const c of tr.cells) {
      if (idx < k + c.colSpan) return c.colSpan === 1 ? c : null;
      k += c.colSpan;
    }
    return null;
  };
  //  Sarlavha to'ri: ko'p qatorli sarlavhada (rowspan/colspan) har
  //  katak qaysi ustundan boshlanishi — Qarzdorlikdagi «Mijoz» ikki
  //  qatorni egallaydi va pastki qator ustunlari undan keyin sanaladi.
  function tor(table) {
    const joy = [], bosh = new Map();
    [...table.tHead.rows].forEach((tr, r) => {
      joy[r] = joy[r] || [];
      let k = 0;
      for (const c of tr.cells) {
        while (joy[r][k]) k++;
        bosh.set(c, k);
        for (let i = 0; i < c.rowSpan; i++)
          for (let j = 0; j < c.colSpan; j++) {
            joy[r + i] = joy[r + i] || [];
            joy[r + i][k + j] = true;
          }
        k += c.colSpan;
      }
    });
    return { bosh, n: Math.max(0, ...joy.map((q) => q.length)) };
  }
  const ustunNo = (th) => tor(th.closest('table')).bosh.get(th) ?? -1;
  function kalit(td) {
    if (!td) return null;
    const inp = td.querySelector('input,select');
    let t = toza(inp && !td.textContent.trim() ? inp.value : td.textContent);
    if (!t || /^[—–-]+$/.test(t)) return null;
    const d = t.match(/^(\d{2})\.(\d{2})\.(\d{2}|\d{4})\b/);
    if (d) return { n: Number((d[3].length === 2 ? '20' + d[3] : d[3]) + d[2] + d[1]) };
    //  Raqam bilan BOSHLANSA — o'sha raqam: «1 247,32 $», «−4 728,06»,
    //  «56 dona», «40 $ shundan ishbay 40 $» (katak ostidagi izoh xalaqit
    //  bermaydi).
    const r = t.replace(/[−–]/g, '-')
      .match(/^[-+]?\d[\d\s\u00a0\u202f]*(?:[.,]\d+)?/);
    if (r) return { n: Number(r[0].replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')), t };
    return { t: t.toLowerCase() };
  }
  const qotgan = (tr, n) => {
    if ([...tr.cells].some((c) => c.colSpan > 1) || tr.cells.length !== n) return true;
    return /^jami\b/i.test(toza(tr.cells[0] ? tr.cells[0].textContent : ''))
      || /\b(jami|total)\b/.test(tr.className);
  };
  function sarala(table, col, dir) {
    const hr = sarlavha(table);
    if (!hr) return;
    const { n, bosh } = tor(table);
    const raqammi = [];
    for (const tb of table.tBodies) {
      const qatorlar = [...tb.rows];
      let bolak = [];
      const joyla = (oldin) => {
        if (bolak.length > 1) {
          const ks = bolak.map((tr, i) => ({ tr, i, k: kalit(ornida(tr, col)) }));
          const son = ks.some((x) => x.k && x.k.n != null);
          raqammi.push(son);
          ks.sort((a, b) => {
            if (!a.k && !b.k) return a.i - b.i;
            if (!a.k) return 1;
            if (!b.k) return -1;
            const v = son && a.k.n != null && b.k.n != null ? a.k.n - b.k.n
              : String(a.k.t ?? a.k.n).localeCompare(String(b.k.t ?? b.k.n), 'uz', { numeric: true });
            return (v || a.i - b.i) * (v ? dir : 1);
          });
          ks.forEach((x) => { tb.insertBefore(x.tr, oldin); saralangan.add(x.tr); });
        } else bolak.forEach((tr) => saralangan.add(tr));
        bolak = [];
      };
      for (const tr of qatorlar) {
        if (qotgan(tr, n)) { joyla(tr); saralangan.add(tr); }
        else bolak.push(tr);
      }
      joyla(null);
    }
    table.tHead.querySelectorAll('.sort-ok').forEach((s) => s.remove());
    const th = [...bosh.keys()].find((c) => c.colSpan === 1 && bosh.get(c) === col);
    if (th) {
      const s = document.createElement('span');
      s.className = 'sort-ok';
      s.textContent = dir > 0 ? ' ↑' : ' ↓';
      th.appendChild(s);
    }
  }
  document.addEventListener('click', (e) => {
    const th = e.target.closest && e.target.closest('thead th');
    if (!th || e.target.closest('input,button,select,a,label')) return;
    const table = th.closest('table');
    const hr = sarlavha(table);
    if (!ishlaydi(table) || th.colSpan !== 1) return;
    const col = ustunNo(th);
    const key = imzo(hr);
    const old = holat.get(key);
    let dir;
    if (old && old.col === col) dir = -old.dir;
    else {
      //  Raqamli ustun — kattasi oldin, matnli — A dan
      const birinchi = [...table.tBodies].flatMap((tb) => [...tb.rows])
        .map((tr) => kalit(ornida(tr, col))).find((k) => k);
      dir = birinchi && birinchi.n != null ? -1 : 1;
    }
    holat.set(key, { col, dir });
    sarala(table, col, dir);
  });
  //  Jadval qayta chizilganda saralashni qaytarish
  let kutish = false;
  function qayta() {
    kutish = false;
    if (!holat.size) return;
    document.querySelectorAll('table').forEach((table) => {
      const hr = sarlavha(table);
      if (!hr || !ishlaydi(table)) return;
      const h = holat.get(imzo(hr));
      if (!h) return;
      const birinchi = table.tBodies[0] && table.tBodies[0].rows[0];
      if (birinchi && !saralangan.has(birinchi)) sarala(table, h.col, h.dir);
    });
  }
  function ulan() {
    new MutationObserver(() => {
      if (!kutish) { kutish = true; requestAnimationFrame(qayta); }
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ulan);
  else ulan();
})();

// Telefonga o'rnatish. Xizmat ishchisi ro'yxatdan o'tgach brauzer ZELTA ni
// alohida ilova sifatida bosh ekranga qo'sha oladi: xodim manzil yozmaydi,
// brauzer paneli ko'rinmaydi. Ro'yxatdan o'tmasa ham sayt ishlayveradi —
// shuning uchun xatosi jim yutiladi.
if ('serviceWorker' in navigator && location.protocol === 'https:')
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
