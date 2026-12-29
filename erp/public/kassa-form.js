// ============================================================================
//  ORDER — BANKDAGI TO'LOV TOPSHIRIQNOMASIGA O'XSHASH OYNA
//
//  Kassir qog'ozdagi hujjatni to'ldirgandek to'ldiradi: tepada hujjat
//  nomi va qaysi kassa, ostida sana, kimdan/kimga, summa va kurs, eng
//  pastda dollardagi raqam. Shuning uchun uchta shakl bor, oltita emas:
//
//    KIRIM       kimdan keldi → SHU kassaga
//    CHIQIM      SHU kassadan → kimga ketdi (yoki harajatga)
//    KO'CHIRISH  SHU kassadan → boshqa kassaga (valyuta almashish ham)
//
//  Ikkinchi tomon ro'yxatida XODIM YO'Q (zavod qarori): korxonaga pul
//  mijozdan keladi va ta'minotchiga hamda harajatga ketadi. Xodim
//  qo'lidagi pul — bu korxonaning O'Z puli, uning kassaga qaytishi
//  «kirim» emas, topshirish; shuning uchun umumiy ro'yxatda turmaydi.
let form = null;

const SIDE_LABEL = { account: 'Kassa', worker: 'Xodim', payable: 'Xodim',
                     customer: 'Mijoz', supplier: "Ta'minotchi",
                     //  ★ BOSHQA DAROMAD (izoh: sql/cash.sql) — faqat kassirga
                     income: 'Boshqa daromad' };

const SIDE_LIST = (kind) => ({
  //  ★ KARTA (izoh: sql/cash.sql): kartadan — ota hisobga yoki asosiy
  //  kassaga, kartaga — faqat ota hisobdan.
  account:  (refs.accounts  || []).filter(a => isMe() || a.code !== A)
              .filter(a => { const j = (refs.accounts || []).find(x => x.code === A);
                if (!j) return true;
                return j.parent_id ? (a.id === j.parent_id || a.code === 'MAIN')
                                   : (!a.parent_id || a.parent_id === j.id); })
              .map(a => [`account:${a.id}`, a.name]),
  //  Xodim faqat TOPSHIRISH oynasida, va yonida qo'lidagi pul turadi:
  //  kassir sanab olgan pulini shu raqam bilan solishtiradi.
  worker:   (refs.workers   || []).map(w => [`worker:${w.id}`,
              w.name + (Number(w.total_usd) ? ` · ${usd(w.total_usd)} $` : '')]),
  customer: (refs.customers || []).map(c =>
              [`customer:${c.id}`, c.name + (c.region ? ` · ${c.region}` : '')]),
  supplier: (refs.suppliers || []).map(s => [`supplier:${s.id}`,
              s.name + (Number(s.balance) ? ` · ${qarzMatn(s.balance)}` : '')]),
  //  Qo'liga pul BERILADIGAN xodimlar: belgisi Xodimlar sahifasida
  //  qo'yiladi. Qiymati baribir `worker:` — bazada bitta tur, farq
  //  faqat kimni tanlash mumkinligida.
  payable:  (refs.payable   || []).map(w => [`worker:${w.id}`, w.name]),
  income:   (refs.income    || []).map(i => [`income:${i.id}`, i.name]),
}[kind] || []);

//  Chiqimning BIRINCHI bosqichi: pul qayerga ketishi mumkin.
//  Ta'minotchi va xodim ham shu yerda — kassir uchun ular ham
//  «qayerga» degan savolning javobi, harajat guruhlaridan farqi yo'q.
function outGroups() {
  //  ★ TA'MINOTCHIGA TO'LOV — TA'MINOT GURUHINING ICHIDA, yuqorida
  //  EMAS (zavod qarori). U harajat guruhi bilan bir qatorda turardi
  //  va bitta ishga ikkita yo'l ochilib qolgandi: yuqoridagi yorliq
  //  ham, «Ta'minot → Ta'minotchilarga to'lov» ham. Ikkinchisi to'g'ri
  //  yo'l — u harajat MODDASINI ham yozadi, ya'ni to'lov foyda-zararda
  //  o'z qatorida qoladi; birinchisi esa moddasiz o'tib ketardi.
  //
  //  Uchinchi bosqich (qaysi ta'minotchi) o'zgarmadi: u moddaning
  //  belgisidan chiqadi (`needs_supplier`, izoh: sql/cash.sql).
  //
  //  ★ «HARAJAT YOZISH» OYNASIDA XODIM YO'Q — KIM YOZAYOTGANIDAN
  //  QAT'I NAZAR. Bu oyna qo'ldagi pulni HARAJATGA aylantiradi, uning
  //  ikkinchi tomoni har doim harajat moddasi. Xodimga pul berish esa
  //  harajat emas: korxonaning puli bir qo'ldan ikkinchisiga ko'chadi
  //  va uning moddasi yo'q.
  //
  //  Ro'yxatda turgani mantiqsiz edi — xodimning qo'lidagi puldan
  //  boshqa xodimga, ustiga O'ZIGA ham «podotchyot berish» taklif
  //  qilinardi. Pul kassa orqali yuradi: berish ham, qabul qilish ham
  //  KASSANING oynasida, chunki u yerda ikkinchi tomoni baribir kassa.
  const sarf = form === 'spend';
  const ozi = ozimi();
  const ruxsat = (refs.my && refs.my.groups) || [];
  //  Ro'yxati bo'sh bo'lsa ham turadi: ilgari qator umuman chiqmasdi
  //  va kassir «xodimga pul berish yo'q ekan» deb o'ylardi.
  const g = sarf || refs.bank_only ? [] : [['worker', "Xodim qo'liga pul (podotchyot)"]];
  (refs.groups || []).forEach(x => {
    if (ozi && ruxsat.length && !ruxsat.includes(x.code)) return;
    if ((refs.items || []).some(i => i.group_code === x.code))
      g.push(['g:' + x.code, x.name]);
  });
  return g;
}

//  Cheklov faqat XODIMNING O'ZI yozganida: kassir boshqa xodimning
//  sahifasida chekni qo'lida ushlab turibdi va uni yozib qo'yishi
//  kerak. Guruh ham, modda ham SHU shartdan o'tadi — ikki joyda
//  yozilsa bir kun bir-biridan ajralib ketardi.
const ozimi = () => form === 'spend' && isMe();

//  Ikkinchi bosqich: tanlangan guruhning ichi. Qiymat baribir
//  «tur:id» bo'lib qoladi — saqlash yo'li bitta (saveOp).
function outItems(g) {
  if (g === 'worker') return (refs.payable || []).map(x => [`worker:${x.id}`, x.name]);
  if (g && g.startsWith('g:')) {
    const code = g.slice(2);
    let list = (refs.items || []).filter(i => i.group_code === code);
    //  ★ TSEXI BOR XODIMGA O'Z TSEXINING MODDASI. Guruh cheklovi
    //  «Erbo'l faqat oylik yozadi» deb aytadi, lekin QAYSI oylik
    //  ekanini aytmasdi: lak tsexining boshlig'i ro'yxatda korpus,
    //  stul va qadoqlash oyliklarini ham ko'rardi.
    //
    //  Qoida GURUH ichida ishlaydi: o'sha guruhda xodimning tsexiga
    //  bog'langan modda BO'LSA, undan faqat o'shanisi qoladi.
    //  Bog'langani yo'q bo'lsa guruh butunligicha turaveradi —
    //  «Ta'minot» va «Kommunal» tsexga bog'lanmagan va ombor mudiri
    //  ularni eskicha yozaveradi. Tekshiruv SERVERDA ham
    //  (`POST /ops`): ro'yxatni chetlab, id ni qo'lda yuborsa ham
    //  qabul qilinmaydi.
    const doira = ozimi() ? ((refs.my && refs.my.shop_ids) || []) : [];
    if (doira.length && list.some(i => doira.includes(i.shop_id)))
      list = list.filter(i => doira.includes(i.shop_id));
    return list.map(i => [`expense:${i.id}`, i.name]);
  }
  return [];
}

//  Oylar ro'yxati: qo'lda yozilmaydi, tanlanadi. «2026-09» ni terish
//  klaviaturani ochib, formatni eslab turishni talab qilardi —
//  ro'yxatda esa oy nomi bilan turadi va xato yozib bo'lmaydi.
const OYLAR = ['Yanvar','Fevral','Mart','Aprel','May','Iyun',
               'Iyul','Avgust','Sentabr','Oktabr','Noyabr','Dekabr'];
function oyOptions(tanlangan) {
  const now = new Date();
  const out = [];
  //  O'n ikki oy orqaga va bitta oldinga: harajat o'tgan oyniki
  //  bo'lishi odatiy hol, kelasi oyniki esa kamdan-kam.
  //  Kelasi oydan boshlab O'N IKKI oy orqaga: ro'yxat tepasida yaqin
  //  oylar tursin, uzoq o'tmish esa pastda.
  for (let k = 1; k >= -12; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1);
    const v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    out.push(`<option value="${v}"${v === tanlangan ? ' selected' : ''}>${
      OYLAR[d.getMonth()]} ${d.getFullYear()}</option>`);
  }
  return out.join('');
}

//  Uchinchi bosqich — TA'MINOTCHI. Faqat moddasi shuni talab qilsa
//  chiqadi (`needs_supplier`, izoh: sql/cash.sql): pul ma'lum bir
//  ta'minotchiga ketadi va uning qarzidan ayriladi, modda esa
//  foyda-zararda qoladi.
//
//  Qirqta ta'minotchi ro'yxatdan ko'z bilan qidiriladigan narsa emas,
//  shuning uchun ustida qidiruv katagi turadi.
//
//  ★ MODDADA ESA QIDIRUV YO'Q (zavod qarori, 2026-09). Ilgari bor edi
//  va ro'yxat o'ntadan oshganda o'zi chiqardi. Natijada BITTA
//  «Harajat moddasi» yozuvining ostida IKKITA katak turardi: tepasi
//  bo'sh qidiruv, pastida esa haqiqiy ro'yxat — kassir moddani ikki
//  marta so'rayotgandek o'qirdi va yuqoridagi bo'sh katakka yozardi.
//
//  Ro'yxat baribir qisqa: guruh BIRINCHI bosqichda tanlanadi va
//  ichida o'ntacha modda qoladi. Ochilmaning o'zida esa harf bosilsa
//  brauzer o'sha qatorga sakraydi — qidiruv allaqachon bor.
//  Ta'minotchi va xodimda boshqacha: u yerda ro'yxat OCHILMA emas,
//  yozuvlar ro'yxati va uzunligi oltmishgacha boradi.

//  ★ UCHINCHI BOSQICH IKKI XIL BO'LADI, lekin BITTA payt: modda yo
//  ta'minotchini so'raydi, yo xodimni. Ikkalasi bir vaqtda kerak
//  bo'ladigan harajat yo'q — ta'minotchiga to'lov odamga, oylik esa
//  ta'minotchiga bog'lanmaydi.
function outThird() {
  const box = $('fSupBox');
  if (!box) return;
  const val = $('fItem') ? $('fItem').value : '';
  const id  = val.startsWith('expense:') ? Number(val.slice(8)) : 0;
  const it  = (refs.items || []).find(x => x.id === id);

  const xod = $('fStaffBox');
  if (xod) {
    xod.hidden = !(it && it.needs_worker);
    //  Modda almashsa tanlangan xodim ham, doiradan chiqish ham
    //  tozalanadi: «Oylik korpus» dan «Oylik stul» ga o'tilganda
    //  korpusning odami katakda turib qolardi va kassir uni
    //  sezmasdan saqlab yuborardi.
    if (xod.hidden || id !== staffItem) {
      $('fStaff').value = ''; $('fStaffQ').value = ''; staffAll = false;
    }
    staffItem = xod.hidden ? 0 : id;
    if (!xod.hidden) staffFilter();
  }

  box.hidden = !(it && it.needs_supplier);
  if (box.hidden) { $('fSup').value = ''; $('fSupQ').value = ''; return calc(); }
  supFilter();
}

//  ★ KIMGA OYLIK BERILDI. Ta'minotchi bilan bir xil ko'rinish va bir
//  xil sabab: oltmish ismni ochilmadan ko'z bilan qidirib bo'lmaydi,
//  shuning uchun qidiruv katagi ustida turadi va topilganlar shu
//  yerda ro'yxat bo'lib chiqadi.
//
//  Ism ostida LAVOZIMI va bo'limi yoziladi: zavodda bir xil familiya
//  uchraydi (uchta Ro'zimurodov) va faqat ism ko'rinsa kassir qaysi
//  biriga berayotganini bilmasdi.
//  ★ RO'YXAT MODDANING DOIRASIGA QISQARADI (izoh: sql/cash.sql).
//  «Oylik korpus» ni tanlagan kassirga oltmish oltita ism kerak emas:
//  javob o'sha tsexning o'n beshtasi orasida. Doira MODDADA turadi
//  (`shop_id` — tsex, `staff_group` — guruh) va bo'sh bo'lsa ro'yxat
//  umuman qisqarmaydi: «Xodimlarga sarmoya» har qanday xodimga
//  beriladi.
//
//  Bu QULAYLIK, himoya emas: server baribir har faol xodimni qabul
//  qiladi. Shuning uchun izohda «hammasini ko'rsatish» turadi —
//  xodim boshqa tsexda yozilib qolgan bo'lsa ish to'xtab qolmasin.
let staffAll = false, staffItem = 0;

function staffAllToggle() { staffAll = !staffAll; staffFilter(); }

function staffFilter() {
  const it = (refs.items || []).find(x => x.id === staffItem);
  const cheklov = it && (it.shop_id || it.staff_group) ? it : null;
  const dr = staffAll ? null : cheklov;
  const ichida = (x) => !dr
    || ((!dr.shop_id || x.shop_id === dr.shop_id)
     && (!dr.staff_group
         //  Ikkala tomon ham TOZALANADI: kiritishda bo'shliq
         //  qirqiladi (`shtat()` va import), lekin ilgari yozilgan
         //  qatorda «ITR » bo'lib qolgan bo'lishi mumkin va u jimgina
         //  mos kelmasdi — ro'yxat bo'sh chiqib, sababi ko'rinmasdi.
         || String(x.staff_group || '').trim().toLowerCase()
            === String(dr.staff_group).trim().toLowerCase()));

  const q = ($('fStaffQ') ? $('fStaffQ').value : '').trim().toLowerCase();
  const mos = (x) => !q || x.name.toLowerCase().includes(q)
    || (x.position || '').toLowerCase().includes(q)
    || (x.dept || '').toLowerCase().includes(q)
    || (x.shop || '').toLowerCase().includes(q);
  const doira = (refs.staff || []).filter(ichida);
  const list = doira.filter(mos);
  if (q && list.length === 1) $('fStaff').value = String(list[0].id);
  const bor = $('fStaff').value;
  $('fStaffList').innerHTML = list.length
    ? list.map(x => `<button type="button"${
        String(x.id) === bor ? ' class="on"' : ''
      } onclick="staffPick(${x.id})">${esc(x.name)}${
        x.position || x.dept ? `<span class="muted"> \u00b7 ${
          esc([x.position, x.dept].filter(Boolean).join(' \u00b7 '))}</span>` : ''
      }</button>`).join('')
    : `<div class="none">${doira.length
        ? 'Bunday xodim topilmadi'
        : (refs.staff || []).length
        //  Doira bo'sh chiqsa SABABINI aytadi va qaysi katak
        //  to'ldirilishi kerakligini ham: tsex bo'yicha bog'langan
        //  moddaga tsex, guruh bo'yichasiga esa guruh. Ilgari har
        //  ikkalasiga ham «tsexini qo'ying» deb yozilardi va guruh
        //  bo'yicha bog'langan moddada bu noto'g'ri maslahat edi.
        ? `Bu doirada xodim yo'q \u2014 Xodimlar sahifasida ${dr && dr.shop_id
             ? 'tsexini' : `guruhini «${esc(dr ? dr.staff_group : '')}» deb`
           } qo'ying`
        : "Ro'yxat bo'sh \u2014 Xodimlar sahifasidan kiriting"}</div>`;
  //  Qidiruvsiz oltmish qator ekranni egallab ketardi — kassir
  //  nomni yozadi, ro'yxat esa unga qisqaradi. Doira qo'yilgan bo'lsa
  //  QAYSI doira ekani ham shu yerda yoziladi: qisqargan ro'yxat
  //  sababini aytmasa, kassir yo'q odamni qidirib yurardi.
  $('fStaffHint').innerHTML = (q ? `${list.length} ta topildi`
    : `${doira.length} ta xodim \u2014 ismini yozing`)
    + (cheklov ? ` \u00b7 ${dr
        ? `<b>${esc(cheklov.scope_name || '')}</b> <button type="button"
             class="lnk" onclick="staffAllToggle()">hammasini ko'rsatish</button>`
        : `<button type="button" class="lnk" onclick="staffAllToggle()">faqat ${
             esc(cheklov.scope_name || '')}</button>`}` : '');
  calc();
  staffPaid();
}

function staffPick(id) {
  const w = (refs.staff || []).find(x => x.id === id);
  if (!w) return;
  $('fStaff').value = String(id);
  $('fStaffQ').value = w.name;
  staffFilter();
}

//  ★ SHU OY UCHUN QANCHA BERILGAN (zavod qarori, 2026-11). Kassir
//  avans berayotib xodim shu oy uchun nima olganini ko'radi: «Noyabr
//  uchun berilgan 50 $ · hisoblangan 500 $ · qoldi 450 $». Oy —
//  formadagi foyda-zarar oyi, raqam serverdan (`/staff-paid`, ish haqi
//  sahifasidagi «to'landi» bilan bitta shart). Huquq yetmasa jim
//  turadi: bu yordamchi yozuv, to'siq emas.
let paidReq = 0;
async function staffPaid() {
  const el = $('fStaffPaid');
  if (!el) return;
  const wid = Number($('fStaff') && $('fStaff').value) || 0;
  const mon = $('fMonth') ? $('fMonth').value : '';
  if (!wid || !mon || ($('fStaffBox') && $('fStaffBox').hidden)) { el.innerHTML = ''; return; }
  const my = ++paidReq;
  let d;
  try { d = await App.api(`/api/cash/staff-paid?worker_id=${wid}&month=${mon}`); }
  catch (e) { if (my === paidReq) el.innerHTML = ''; return; }
  if (my !== paidReq) return;
  //  ★ FAQAT UMUMIY HISOB (zavod qarori, 2026-11): kassada boshqa
  //  ma'lumot kerak emas. Xodim qarzdor — qizil, korxona qarzdor — qora.
  //  Raqam ish haqi sahifasidagi «oxiriga» bilan bir xil.
  const b = d.balance || { USD: 0, UZS: 0 };
  const qism = ['USD', 'UZS'].filter(c => b[c]).map(c => {
    const s = `${usd(Math.abs(b[c]))} ${c === 'USD' ? '$' : "so'm"}`;
    return b[c] > 0 ? `korxona qarzdor ${s}` : `<span class="late">xodim qarzdor ${s}</span>`;
  });
  el.innerHTML = `<b>${qism.join(' \u00b7 ') || 'hisob yopiq'}</b>`;
}

//  Topilganlar SHU YERDA, ro'yxat bo'lib turadi — bosib ochiladigan
//  ochilma emas. Kassir nomni yozadi va javobni o'sha zahoti ko'radi;
//  ilgari yozgandan keyin yana ochilmani ochishi kerak edi, ya'ni
//  bitta tanlov uchun ikkita harakat.
//
//  Bittasi qolsa O'ZI tanlanadi: ro'yxatda bitta qator turganda uni
//  bosish odamdan javobni ikkinchi marta so'rash bo'lardi.
//  ★ TA'MINOTCHIGA QANCHA QARZMIZ (zavod qarori, 2026-10). Pul
//  berayotgan odam buni tanlash paytida ko'rishi kerak — buyurtmada
//  mijozning balansi bilan bir xil sabab. Musbat — biz qarzdormiz,
//  manfiy — u bizga qarzdor (avans). Raqam serverdan, ta'minot
//  hisoboti bilan bitta manba (`v_supplier_debt`).
const qarzMatn = (b) => {
  const x = Number(b) || 0;
  return !x ? "qarz yo'q"
    : x > 0 ? `qarzimiz ${usd(x)} $` : `avans ${usd(-x)} $`;
};
function supQarz() {
  const id = Number(String($('fSup') ? $('fSup').value : '').split(':')[1]);
  const s = (refs.suppliers || []).find(x => x.id === id);
  const el = $('fSupHint');
  if (!s || !el) return false;
  //  To'lovdan keyin qancha qoladi: summa dollarga aylangan raqamdan.
  const d = Number($('fSum') && $('fSum').value) || 0;
  const keyin = Number(s.balance) - d;
  el.innerHTML = `<b>${esc(s.name)}</b>: ${qarzMatn(s.balance)}` + (d
    ? ` \u00b7 to'lovdan keyin: <b class="${keyin < 0 ? 'late' : ''}">${qarzMatn(keyin)}</b>` : '');
  return true;
}

function supFilter() {
  const q = ($('fSupQ') ? $('fSupQ').value : '').trim().toLowerCase();
  const list = (refs.suppliers || [])
    .filter(x => !q || x.name.toLowerCase().includes(q));
  if (q && list.length === 1) $('fSup').value = `supplier:${list[0].id}`;
  const bor = $('fSup').value;
  $('fSupList').innerHTML = list.length
    ? list.map(x => `<button type="button"${
        `supplier:${x.id}` === bor ? ' class="on"' : ''
      } onclick="supPick(${x.id})">${esc(x.name)}${Number(x.balance)
        ? ` <span class="muted" style="font-size:12px">· ${qarzMatn(x.balance)}</span>` : ''}</button>`).join('')
    //  Bo'sh ro'yxat sababini AYTADI: kassir «tizim ishlamayapti» deb
    //  o'ylab, to'lovni yozmay qo'yardi. Ro'yxat Ta'minot bo'limidan
    //  to'ladi — bir marta import qilinadi.
    : `<div class="none">${(refs.suppliers || []).length
        ? "Bunday ta'minotchi topilmadi"
        : "Ro'yxat bo'sh — Ta'minot → Ta'minotchilar sahifasidan kiriting"}</div>`;
  const bori = (refs.suppliers || []).length;
  $('fSupHint').textContent = q ? `${list.length} ta topildi`
    : bori ? `${bori} ta ta'minotchi` : '';
  calc();
  supQarz();
}

//  Tanlangach qidiruv katagiga nomi yoziladi: ro'yxat bitta qatorga
//  qisqaradi va kim tanlanganini oyna yopilguncha ko'rsatib turadi.
function supPick(id) {
  const s = (refs.suppliers || []).find(x => x.id === id);
  if (!s) return;
  $('fSup').value = `supplier:${id}`;
  $('fSupQ').value = s.name;
  supFilter();
}

function outSecond() {
  const g = $('fSide') ? $('fSide').value : '';
  const list = outItems(g);
  const box = $('fItemBox');
  if (!box) return;
  box.hidden = !g;
  $('fItemLab').textContent = g === 'worker' ? 'Xodim' : 'Harajat moddasi';
  //  Ro'yxat bo'sh bo'lsa sababi yoziladi: bo'sh ro'yxat «tizim
  //  ishlamayapti» degan taassurot qoldirardi.
  $('fItem').innerHTML = list.length
    ? `<option value="">— tanlang —</option>` +
      list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')
    : `<option value="">${g === 'worker'
        ? "— qo'liga pul beriladigan xodim belgilanmagan —"
        : '— modda yo\'q —'}</option>`;
  $('fItemHint').textContent = g === 'worker' && !list.length
    ? "Xodimlar sahifasida «Qo'liga pul beriladi» katagini belgilang" : '';
  outThird();
}

function sidePicker(id, kinds, extra) {
  const groups = kinds.map(k => [SIDE_LABEL[k], SIDE_LIST(k)])
                      .filter(([, list]) => list.length);
  if (!groups.length && !extra)
    return `<select id="${id}" disabled><option>— ro'yxat bo'sh —</option></select>`;
  const grp = ([lab, list]) => `<optgroup label="${esc(lab)}">${list.map(([v, t]) =>
    `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</optgroup>`;
  return `<select id="${id}" onchange="calc()">
    <option value="">— tanlang —</option>
    ${extra || ''}${groups.map(grp).join('')}</select>`;
}

//  Shakl turiga qarab ikkinchi tomon kim bo'lishi mumkin.
const FORMS = {
  in:   { t: 'Kirim orderi',  who: 'Kimdan', into: true,
          kinds: () => isMe() ? ['customer'] : ['customer', 'supplier', 'income'] },
  //  ★ CHIQIM IKKI BOSQICH: avval GURUH, keyin uning ichidagi.
  //
  //  Bitta ro'yxatda o'ttizta «Guruh · Modda» qatori turardi va kassir
  //  kerakligini topguncha butun ro'yxatni o'qib chiqardi. Endi avval
  //  to'qqizta guruh ko'rinadi (ustiga ta'minotchi va xodim), tanlangach
  //  esa faqat o'shaning ichidagilar.
  out:  { t: 'Chiqim orderi', who: 'Kimga', two: true },
  //  TOPSHIRISH — kirim emas. Menejer mijozdan olgan pul korxonaniki,
  //  u shunchaki menejerning qo'lida turibdi; kassaga kelishi yangi
  //  pul emas, o'sha pulning joyi o'zgarishi. Shuning uchun alohida
  //  oyna va alohida nom: «Kirim» ro'yxatida xodim turmaydi.
  take: { t: 'Xodimdan qabul qilish', who: 'Kim topshirdi', into: true,
          kinds: () => ['worker'] },
  //  ★ PODOTCHYOT BERISH — o'z oynasi. Chiqimning ichida ham turadi
  //  («Xodim qo'liga pul» guruhi), lekin kassir buni kuniga bir necha
  //  marta qiladi va har safar guruh tanlab o'tirishi kerak bo'lardi.
  //  Topshirish allaqachon alohida tugma — berish ham shunday bo'lishi
  //  kerak: ikkalasi bitta ishning ikki tomoni.
  //  Ro'yxatda faqat BELGISI bor xodimlar (`payable`).
  give: { t: 'Xodimga podotchyot', who: 'Kimga beriladi',
          kinds: () => ['payable'] },
  move: { t: "Ko'chirish", who: 'Qaysi kassaga', kinds: () => ['account'] },
  //  ★ HISOBOT: xodim qo'lidagi puldan nimaga sarflaganini O'ZI yozadi.
  //  Pul qo'lidan chiqadi va harajatga aylanadi — podotchyot shu bilan
  //  yopiladi. Ro'yxatda faqat unga ochilgan guruhlar turadi.
  spend: { t: 'Harajat yozish', who: 'Nimaga', two: true },
  //  ★ KASSIRGA TOPSHIRISH. Tomon so'ralmaydi: naqd pul asosiy
  //  kassaga tushadi va uni SERVER qo'yadi — xodimga kassalar
  //  ro'yxati umuman ochilmaydi (izoh: modules/cash.js).
  //
  //  Bosilgani «pul kassada» degani EMAS: yozuv kassir sanab
  //  olgunicha kutib turadi va qoldiqqa qo'shilmaydi.
  hand: { t: 'Kassirga topshirish', who: 'Qayerga', fixed: 'Asosiy kassa' },
};

//  ★ MIJOZ PULINI MENEJER O'ZI TUZATADI — KASSIRGA TOPSHIRGUNCHA
//  (izoh: modules/cash.js, `OZ_OCHIQ`). O'sha kirim oynasi, yozuv
//  bilan to'ldirilgan; qaysi qator ochiqligini SERVER aytadi
//  (`tahrir`).
let editId = null;
function editOwn(id) {
  const o = ops.find((x) => x.id === id);
  if (!o) return;
  openForm('in');
  editId = id;
  document.querySelector('.ord-head .t').textContent = `Kirim orderi · ${o.doc_no} — tuzatish`;
  $('fDate').value = String(o.op_date || '').slice(0, 10);
  $('fSide').value = `customer:${o.from_id}`;
  $('fCur').value = o.currency;
  $('fAmt').value = o.amount;
  if (o.rate) $('fRate').value = String(Number(o.rate));
  $('fNote').value = o.note || '';
  calc();
}

function openForm(kind) {
  const F = FORMS[kind];
  if (!F) return;
  form = kind;
  editId = null;
  dollarQotgan = false;
  const bugun = isoDay(new Date());
  //  Harajat — chiqimning bir turi, alohida tugma emas: kassir «kimga»
  //  o'rniga harajat moddasini tanlaydi va shu zahoti foyda-zarar oyi
  //  so'raladi.
  const harajat = kind === 'out'
    ? `<optgroup label="Harajat">${refs.groups.map(g => {
         const list = refs.items.filter(i => i.group_code === g.code);
         return list.map(i =>
           `<option value="expense:${i.id}">${esc(g.name)} · ${esc(i.name)}</option>`).join('');
       }).join('')}</optgroup>` : '';

  $('modalRoot').innerHTML = `
    <div class="overlay" onclick="if(event.target===this)closeForm()">
      <div class="modal" style="max-width:600px">
        <div class="row" style="justify-content:flex-end;margin-bottom:4px">
          <button onclick="closeForm()">Yopish</button></div>

        <!--  Hujjat boshi: bu qanaqa order va qaysi kassaga. Raqamni
              tizim saqlashda beradi (P26-0004) — oldindan band qilib
              qo'yilsa, bekor qilingan oynadan bo'sh raqam qolardi. -->
        <div class="ord-head">
          <div class="t">${esc(F.t)}</div>
          <div class="n">${esc(here.title || here.name)}</div>
        </div>

        <div class="fields">
          <div><label>Sana</label>
            <input id="fDate" type="date" value="${bugun}"><div class="hint"></div></div>

          <div class="wide"><label>${esc(F.who)}</label>
            ${F.fixed
              ? `<input value="${esc(F.fixed)}" disabled>`
              : F.two
              ? `<select id="fSide" onchange="outSecond()">
                   <option value="">— tanlang —</option>
                   ${outGroups().map(([v, t]) =>
                     `<option value="${esc(v)}">${esc(t)}</option>`).join('')}
                 </select>`
              : sidePicker('fSide', F.kinds(), harajat)}
            <div class="hint" id="fSideHint"></div></div>

          <!--  Ikkinchi bosqich: guruh tanlangach uning ichidagilar.
                Boshida yashirin turadi — bo'sh ro'yxat savol berdiradi. -->
          ${F.two ? `<div class="wide" id="fItemBox" hidden>
            <label id="fItemLab">Modda</label>
            <select id="fItem" onchange="outThird()"></select>
            <div class="hint" id="fItemHint"></div></div>

          <!--  Uchinchi bosqich: qaysi ta'minotchiga. Qirqta nomni ko'z
                bilan qidirib bo'lmaydi — ustida qidiruv katagi turadi. -->
          <div class="wide" id="fSupBox" hidden>
            <label>Ta'minotchi</label>
            <input id="fSupQ" placeholder="nomi bo'yicha qidirish"
                   oninput="supFilter()" style="margin-bottom:8px">
            <input type="hidden" id="fSup">
            <div id="fSupList" class="pick"></div>
            <div class="hint" id="fSupHint"></div></div>

          <!--  Uchinchi bosqichning ikkinchi ko'rinishi: OYLIK kimga.
                Modda shuni talab qilsa chiqadi (needs_worker) va
                ta'minotchiniki bilan hech qachon birga turmaydi. -->
          <div class="wide" id="fStaffBox" hidden>
            <label>Kimga \u2014 xodim</label>
            <input id="fStaffQ" placeholder="ism, lavozim yoki bo'lim"
                   oninput="staffFilter()" style="margin-bottom:8px">
            <input type="hidden" id="fStaff">
            <div id="fStaffList" class="pick"></div>
            <div class="hint" id="fStaffHint"></div>
            <div class="hint" id="fStaffPaid"></div></div>` : ''}

          <div><label>Summa</label>
            <input id="fAmt" type="number" min="0" step="0.01" inputmode="decimal"
              oninput="calc()"><div class="hint"></div></div>

          <div><label>Valyuta</label>
            <select id="fCur" onchange="calc()">
              <option value="UZS">So'm</option><option value="USD">Dollar</option>
            </select><div class="hint"></div></div>

          ${kind === 'move' ? `
          <!--  ★ VALYUTA ALMASHISH (zavod qarori, 2026-10). Bankdan so'm
                chiqadi, kassaga dollar kiradi — bitta hujjat. Kassir
                ikkala summani yozadi, KURS ulardan o'zi chiqadi. -->
          <div><label>Kassaga tushdi — valyuta</label>
            <select id="fToCur" onchange="calc()">
              <option value="">o'sha valyutada</option>
              <option value="USD">Dollar</option><option value="UZS">So'm</option>
            </select><div class="hint">boshqa valyutada tushsa tanlang</div></div>
          <div id="fToAmtBox" hidden><label>Kassaga tushgan summa</label>
            <input id="fToAmt" type="number" min="0" step="0.01" inputmode="decimal"
              oninput="calc()"><div class="hint" id="fToHint"></div></div>` : ''}

          <!--  Kurs HAR OPERATSIYADA: pulni kiritayotgan odam o'sha
                to'lovning kursini yozadi va u operatsiya bilan birga
                qotib qoladi.

                ★ KURSDA TIYIN BOR, SUMMADA YO'Q (zavod qarori,
                2026-09). Bank 9 000 000 so'm yozadi va uni 762 $ deb
                ko'rsatadi — butun kurs bunday chiqmaydi: 11 807 bilan
                762,26 bo'lib qoladi va mijozning qarzidan yigirma olti
                tiyin ortiq ayriladi. Kurs BO'LUVCHI, ya'ni uning
                tiyinlari javobning tiyinlarini hal qiladi; bazada u
                boshidanoq to'rt xonali (cash_ops.rate, NUMERIC(14,4))
                va endi katak ham shuni oladi. -->
          <div id="fRateBox"><label>Kurs, 1$ = so'm</label>
            <input id="fRate" type="number" min="0" step="0.0001" inputmode="decimal"
              value="${refs.rate || ''}" oninput="dollarQotgan = false; calc()">
            <div class="hint" id="fRateHint">${refs.rate ? 'oxirgi kurs' : ''}</div></div>

          <!--  ★ QAYSI OYNING FOYDA-ZARARIGA: to'lov bugun ketadi,
                harajat esa boshqa oyniki bo'lishi mumkin. -->
          <div id="fMonthBox" hidden><label>Foyda-zarar oyi</label>
            <select id="fMonth" onchange="staffPaid()">${oyOptions(bugun.slice(0, 7))}</select>
            <div class="hint">qaysi oy hisobotiga tushsin</div></div>

          <div class="wide"><label>Izoh</label>
            <input id="fNote" placeholder="ixtiyoriy"></div>
        </div>

        <!--  ★ DOLLARDAGI RAQAM HAM YOZILADI, faqat ko'rsatilmaydi
              (zavod qarori, 2026-09). Bank ko'chirmasida ikki raqam
              turadi: 9 000 000 so'm va 762 $. Kassirda esa faqat
              KURS katagi bor edi va u o'sha ikki raqamdan uchinchisini
              QO'LDA chiqarishi kerak bo'lardi — butun kurs yozsa
              javob 762,26 bo'lib chiqar, mijozning qarzidan ortiqcha
              ayrilardi va farqni hech narsa tushuntirmasdi.

              Ikkinchi katak qo'shilmadi: yirik raqamning O'ZI katak
              bo'ldi. Savol bitta — «bank qancha dollar deb yozgan» —
              va javob o'sha yozilgan joyda turadi.

              Yo'nalish IKKI TOMONLI, lekin oddiy: summa yoki kurs
              o'zgarsa dollar qayta hisoblanadi, dollar yozilsa KURS
              chiqadi. Summa — birlamchi fakt (bank ko'chirmasida
              turgan raqam), shuning uchun u ustun. -->
        <div class="ord-sum">
          <div><span class="muted" style="font-size:13px">Dollarda</span>
            <div class="row" style="gap:6px;align-items:baseline">
              <input id="fSum" class="big" type="number" min="0" step="0.01"
                inputmode="decimal" placeholder="—" oninput="kursHisobla()">
              <span class="muted" style="font-size:20px">$</span></div>
            <div class="hint" id="fSumHint"></div></div>
          <div class="row" style="gap:10px">
            <button class="primary" onclick="saveOp()">Saqlash</button>
            <button onclick="closeForm()">Bekor qilish</button></div>
        </div>
      </div>
    </div>`;
  //  Bo'sh ro'yxat sababini AYTADI: «— ro'yxat bo'sh —» degan yozuv
  //  kassirni nima qilish kerakligi haqida savol bilan qoldirardi.
  if (kind === 'give' && !(refs.payable || []).length)
    $('fSideHint').textContent =
      "Xodimlar sahifasida «Qo'liga pul beriladi» katagini belgilang";
  calc();
}

const closeForm = () => { $('modalRoot').innerHTML = ''; form = null; };

//  Kurs katagi faqat SO'M da kerak; harajat oyi esa faqat harajatda.
//  Ikkalasi ham tanlangan zahoti ochiladi — kassir bo'sh katakni
//  qidirib o'tirmasin.
function calc() {
  if (!$('fCur')) return;
  const so = $('fCur').value === 'UZS';
  $('fRateBox').hidden = !so;
  //  Foyda-zarar oyi faqat HARAJATda so'raladi: ta'minotchiga to'lov
  //  ham, xodimga berilgan pul ham harajat emas — ular qarzning
  //  o'rin almashishi.
  const side = String($('fItem') ? $('fItem').value
                                 : ($('fSide') ? $('fSide').value : ''));
  //  Ta'minotchiga to'lovda ham oy so'raladi: modda saqlanadi va
  //  foyda-zararga o'sha oy bilan tushadi.
  //  Boshqa daromadda ham: u qaysi oyning foydasiga tushishi so'raladi.
  $('fMonthBox').hidden = !(side.startsWith('expense:') || side.startsWith('income:'));
  const a = Number($('fAmt').value) || 0;
  //  Valyuta almashsa kurs ikkala summadan chiqadi va katagi yopiladi:
  //  uchinchi raqamni qo'lda yozish ikki raqamdan biriga zid bo'lardi.
  const alm = almashish();
  if (alm) {
    $('fToAmtBox').hidden = false;
    $('fRateBox').hidden = true;
    const t = Number($('fToAmt').value) || 0;
    const kurs = a > 0 && t > 0 ? (so ? a / t : t / a) : 0;
    $('fToHint').textContent = kurs
      ? `kurs ${Number(kurs.toFixed(4)).toLocaleString('ru-RU')} so'm` : '';
    $('fSum').readOnly = true;
    const dd = so ? t : a;
    $('fSum').value = dd ? dd.toFixed(2) : '';
    $('fSumHint').textContent = '';
    return;
  }
  if ($('fToAmtBox')) $('fToAmtBox').hidden = true;
  //  ★ DOLLAR YOZILGAN BO'LSA U QOTADI (zavod qarori, 2026-12): odam
  //  avval dollarni, keyin so'mni yozsa, so'm o'zgarganda KURS qayta
  //  chiqadi — dollar eski kurs bilan qayta hisoblanib, yozgani
  //  o'chib ketmaydi. Kurs qo'lda yozilsa — yana dollar hisoblanadi.
  if (so && dollarQotgan && Number($('fSum').value) > 0) {
    $('fSum').readOnly = false;
    kursHisobla();
    return;
  }
  const r = Number($('fRate').value) || 0;
  const d = so ? (r > 0 ? a / r : 0) : a;
  //  Dollarda kurs yo'q: raqam summaning O'ZI va uni tahrirlash
  //  summani ikki joydan yozish bo'lardi.
  $('fSum').readOnly = !so;
  $('fSum').value = d ? d.toFixed(2) : '';
  $('fSumHint').textContent = so
    ? 'bank qancha dollar yozgan bo\'lsa shuni yozing — kurs o\'zi chiqadi'
    : '';
  //  Summa o'zgarsa «to'lovdan keyin» ham yangilanadi.
  if ($('fSupBox') && !$('fSupBox').hidden) supQarz();
}

//  Ko'chirishda kassaga BOSHQA valyuta tushyaptimi.
const almashish = () => !!($('fToCur') && $('fToCur').value
                            && $('fToCur').value !== $('fCur').value);

//  ★ KURSNI DOLLARDAN CHIQARISH (izoh: yuqorida). Bu «kursni o'ylab
//  topish» EMAS: boshlang'ich qoldiqda so'm va dollar ikkita ALOHIDA
//  pul va ularni bo'lish o'ylab topilgan kurs berardi — shuning uchun
//  boshlang'ich qoldiq oynasida bu YO'Q va qo'shilmaydi ham. Bu yerda
//  esa BITTA pul ikki xil yozilgan: bank o'sha to'lovni 9 000 000 so'm
//  ham, 762 $ ham deb ko'rsatgan, ya'ni kurs — haqiqat, taxmin emas.
let dollarQotgan = false;
function kursHisobla() {
  dollarQotgan = Number(($('fSum') || {}).value) > 0;
  if (!$('fCur') || $('fCur').value !== 'UZS' || almashish()) return;
  const a = Number($('fAmt').value) || 0;
  const d = Number($('fSum').value) || 0;
  if (!(a > 0 && d > 0)) return;
  //  To'rt xona — bazadagi ustun bilan bir xil (NUMERIC(14,4)).
  //  Ortiqcha nol qirqiladi: 11811,0236 ham, 12000 ham o'qiladigan
  //  bo'lib tursin.
  $('fRate').value = String(Number((a / d).toFixed(4)));
  $('fRateHint').textContent = 'dollardagi raqamdan hisoblandi';
  if ($('fSupBox') && !$('fSupBox').hidden) supQarz();
}

async function saveOp() {
  //  Ikki bosqichli shaklda javob IKKINCHI katakda: birinchisi faqat
  //  guruh, uning o'zi bilan operatsiya yozib bo'lmaydi.
  //  Ta'minotchi so'ralgan bo'lsa TOMON o'shaniki: pul uning qarzidan
  //  ayriladi. Harajat moddasi yo'qolmaydi — u yonida saqlanadi va
  //  foyda-zararda o'z qatorida turadi (izoh: modules/cash.js).
  //  ★ TOPSHIRISHDA TOMON SO'RALMAYDI: pul o'z qo'lidan asosiy
  //  kassaga ketadi va ikkalasini ham server qo'yadi.
  if (form === 'hand') {
    try {
      const r = await App.api('/api/cash/ops', { method: 'POST', body: JSON.stringify({
        op_date: $('fDate').value || null, currency: $('fCur').value,
        amount: $('fAmt').value, rate: $('fRate').value || null,
        note: $('fNote').value, to_kind: 'account' }) });
      toast(`${r.doc_no} · kassir qabul qilishini kutmoqda`);
      closeForm();
      reload();
    } catch (e) { toast(e.message, true); }
    return;
  }

  const supOchiq = $('fSupBox') && !$('fSupBox').hidden;
  //  ★ OYLIKDA XODIM TOMON EMAS. Ta'minotchida u tomonga aylanadi
  //  (pul uning qarzidan ayriladi), oylikda esa pul korxonadan
  //  chiqib ketadi va tomoni harajat moddasi bo'lib qoladi — xodim
  //  esa yonida, «kimniki» bo'lib yoziladi (izoh: sql/cash.sql).
  const xodOchiq = $('fStaffBox') && !$('fStaffBox').hidden;
  if (xodOchiq && !$('fStaff').value) return toast('Xodim tanlanmagan', true);
  const modda = $('fItem') && $('fItemBox') && !$('fItemBox').hidden
    ? String($('fItem').value || '') : '';
  const raw = String((supOchiq ? $('fSup').value : (modda || $('fSide').value)) || '');
  const [kind, id] = raw.split(':');
  if (!kind) return toast(supOchiq ? "Ta'minotchi tanlanmagan"
                                   : 'Tomon tanlanmagan', true);
  //  SHU kassa doim bir tomonda: kirimda oluvchi, chiqimda beruvchi.
  //  Menejerda esa u o'zi (`me`) — serverda ham shunday qo'yiladi.
  const meSide = { kind: 'worker', id: refs.me.id };
  //  ★ XODIMNING SAHIFASIDA TOMON O'SHA XODIM, kassa emas: qo'lidagi
  //  puldan yozilgan harajat uning qo'lidan chiqishi kerak. Ilgari bu
  //  yerda kassa turardi va sahifa kassaning id sini topa olmay
  //  «Qayerdan tanlanmagan» deb yiqilardi.
  const acc = isMe() ? meSide
    : W ? { kind: 'worker', id: here.id }
    : { kind: 'account', id: (refs.accounts.find(a => a.code === A) || {}).id };
  const other = kind === 'expense' ? { kind: 'expense', id: null }
                                   : { kind, id: Number(id) };
  const body = {
    op_date: $('fDate').value || null,
    currency: $('fCur').value,
    amount: $('fAmt').value,
    rate: $('fRate').value || null,
    note: $('fNote').value,
    ...(FORMS[form].into ? { from_kind: other.kind, from_id: other.id,
                             to_kind: acc.kind, to_id: acc.id }
                         : { from_kind: acc.kind, from_id: acc.id,
                             to_kind: other.kind, to_id: other.id }),
    ...(kind === 'expense'
      ? { expense_item_id: Number(id), pl_month: $('fMonth').value }
      : supOchiq && modda.startsWith('expense:')
      ? { expense_item_id: Number(modda.slice(8)), pl_month: $('fMonth').value }
      : kind === 'income' ? { pl_month: $('fMonth').value } : {}),
    ...(xodOchiq ? { staff_id: Number($('fStaff').value) } : {}),
    ...(almashish() ? { to_currency: $('fToCur').value,
                        to_amount: $('fToAmt').value } : {}),
  };
  if (editId) {
    try {
      const r = await App.api(`/api/cash/ops/${editId}/own`, { method: 'PATCH',
        body: JSON.stringify({ from_id: body.from_id, op_date: body.op_date,
          currency: body.currency, amount: body.amount, rate: body.rate,
          note: body.note }) });
      toast(`${r.doc_no} tuzatildi · ${usd(r.amount_usd)} $`);
      closeForm();
      reload();
    } catch (e) { toast(e.message, true); }
    return;
  }
  try {
    const r = await App.api('/api/cash/ops',
      { method: 'POST', body: JSON.stringify(body) });
    toast(`${r.doc_no} · ${usd(r.amount_usd)} $`);
    closeForm();
    reload();
  } catch (e) { toast(e.message, true); }
}

// ────────────────────────────────────────────── BOSHLANG'ICH QOLDIQ
//
//  Tizim ishga tushgan kundagi pul. Operatsiya EMAS: uning «qayerdan» i
//  yo'q — pul tizimdan oldin ham bor edi. Shuning uchun kassaning o'z
//  maydoni, mijozning `opening_debt` i bilan bir xil mantiq. Shusiz
//  kassa birinchi kundanoq minusda turardi.
function openOpening() {
  const a = here;
  $('modalRoot').innerHTML = `
    <div class="overlay" onclick="if(event.target===this)closeForm()">
      <div class="modal" style="max-width:560px">
        <div class="row" style="justify-content:flex-end;margin-bottom:4px">
          <button onclick="closeForm()">Yopish</button></div>
        <div class="ord-head">
          <div class="t">Boshlang'ich qoldiq</div>
          <div class="n">${esc(a.name)}</div>
        </div>
        <p class="muted" style="margin:-8px 0 16px">Tizim ishga tushgan kundagi pul${
          W ? " — shu xodimning qo'lida turgani" : ''}.
          Bir martalik raqam: undan keyingi hammasi operatsiyalardan chiqadi.</p>
        <div class="fields">
          <div><label>Sana</label>
            <input id="oDate" type="date" value="${(a.opening_on || '').slice(0, 10)}">
            <div class="hint"></div></div>
          <div><label>So'm</label>
            <input id="oUzs" type="number" step="0.01" inputmode="decimal"
              value="${Number(a.opening_uzs) || ''}" oninput="oCalc()">
            <div class="hint"></div></div>
          <!--  Kurs oldindan to'ldiriladi (oxirgi ishlatilgani). Uni
                so'm va dollar qoldig'idan HISOBLAB bo'lmaydi: ular
                ikkita alohida pul, biri ikkinchisining aylantirilgani
                emas — uzs/usd bo'lsa o'ylab topilgan kurs chiqardi. -->
          <div><label>Kurs, 1$ = so'm</label>
            <input id="oRate" type="number" step="0.01" inputmode="decimal"
              value="${Number(a.opening_rate) || refs.rate || ''}" oninput="oCalc()">
            <div class="hint" id="oHint">so'm qoldig'i uchun</div></div>
          <div><label>Dollar</label>
            <input id="oUsd" type="number" step="0.01" inputmode="decimal"
              value="${Number(a.opening_usd) || ''}" oninput="oCalc()">
            <div class="hint"></div></div>
        </div>
        <!--  Jami dollarda: so'm qoldig'i kurs bilan aylantirilib,
              dollardagiga qo'shiladi. Kassir raqamni SAQLASHDAN OLDIN
              ko'radi — bir nol ortiqcha yozilgani shu yerda bilinadi. -->
        <div class="ord-sum" style="margin-top:4px">
          <div><span class="muted" style="font-size:13px">Jami dollarda</span>
            <div class="big" id="oSum">—</div></div>
        </div>
        <div class="row" style="gap:10px;margin-top:22px">
          <button class="primary" onclick="saveOpening()">Saqlash</button>
          <button onclick="closeForm()">Bekor qilish</button></div>
      </div></div>`;
  oCalc();
}

//  Jami: so'm kurs bilan dollarga aylantirilib, dollardagiga qo'shiladi.
//  Kurs yo'q bo'lsa so'm qismi hisoblanmaydi va buni ekran aytib turadi —
//  yarim hisoblangan raqam noto'g'ri raqamdan battar.
//
//  Kursning O'ZI esa hisoblanmaydi: so'm va dollar qoldig'i ikkita
//  ALOHIDA pul, biri ikkinchisining aylantirilgani emas. uzs/usd bo'lsa
//  o'ylab topilgan kurs chiqardi va butun hisob shunga qurilardi.
function oCalc() {
  if (!$('oSum')) return;
  //  O'zgaruvchi nomi `usd` EMAS: shu nomda global formatlovchi funksiya
  //  bor va u soya ostida qolib ketardi.
  const som = Number($('oUzs').value) || 0;
  const dol = Number($('oUsd').value) || 0;
  const r   = Number($('oRate').value) || 0;
  const jami = dol + (r > 0 ? som / r : 0);
  $('oSum').innerHTML = jami
    ? `${usd(jami)} <span class="muted">$</span>` : '<span class="muted">—</span>';
  $('oHint').textContent = som && !r ? "so'm uchun kurs kerak" : "so'm qoldig'i uchun";
}

async function saveOpening() {
  try {
    //  Yo'l joyga qarab: kassaniki `cash_accounts` ga, xodimniki
    //  `workers` ga. Ikkalasi ham bir xil maydonlar, bir xil qoida —
    //  bir martalik raqam, operatsiya emas.
    await App.api(W ? '/api/cash/workers/' + here.id + '/opening'
                    : '/api/cash/accounts/' + here.id,
      { method: 'PATCH', body: JSON.stringify({
        opening_on: $('oDate').value || null,
        opening_uzs: $('oUzs').value || 0,
        opening_usd: $('oUsd').value || 0,
        opening_rate: $('oRate').value || null,
      }) });
    toast('Saqlandi'); closeForm(); reload();
  } catch (e) { toast(e.message, true); }
}

// ═════════════════════════════════════ YOZILGANINI TUZATISH
//
//  ★ PUL O'ZGARMAYDI, U QAYERGA YOZILGANI O'ZGARADI (zavod qarori,
//  2026-10). Operatsiyada ikki xil narsa turadi: summa, valyuta,
//  kurs va TOMONLAR — haqiqatda bo'lib o'tgan harakat; sana, modda,
//  foyda-zarar oyi, xodim va izoh esa uning QAYERGA yozilgani.
//
//  Birinchisi ekrandan qayta yozilmaydi: u mijozning yoki
//  ta'minotchining qarzini jimgina o'zgartirardi va kassa qoldig'i
//  sababini aytmasdi. Xato bo'lsa yo'l eskicha — operatsiya BEKOR
//  qilinadi va qaytadan yoziladi, ikkala hujjat ham tarixda qoladi.
//
//  Ikkinchisi saralash xatosi: pul to'g'ri ketgan, lekin
//  foyda-zararda boshqa qatorga tushgan. Uni bekor qilib qayta yozish
//  hujjat raqamini bekorga yoqardi va lentada bitta to'lov ikkita
//  qator bo'lib turardi — shuning uchun JOYIDA tuzatiladi.
//
//  Sabab EKRANDA yoziladi: nimaga tegib bo'lmasligini bilmagan odam
//  summa katagini qidirib yurardi.
function fixOp(id) {
  const o = ops.find((x) => x.id === id);
  if (!o) return;
  //  Modda faqat moddasi BO'LISHI MUMKIN bo'lgan operatsiyada:
  //  kassalar aro ko'chirishga yoki podotchyotga modda yozib qo'yish
  //  foyda-zararga bo'lmagan harajatni qo'shardi (tekshiruv ham
  //  serverda — oynani o'zgartirish himoya emas).
  const moddali = o.to_kind === 'expense' || o.to_kind === 'supplier';
  const it = refs.items.find((x) => x.id === o.expense_item_id) || null;
  //  Pul ham HOLATDA turadi: oyna har o'zgarishda qayta chiziladi va
  //  katakdan o'qilsa guruh almashganda terilgan summa yo'qolardi.
  fixState = { id, moddali, group: it ? it.group_code : '',
               item: o.expense_item_id || '',
               month: String(o.pl_month || '').slice(0, 7),
               staff: o.staff_id || '',
               cur: o.currency, amount: String(o.amount || ''),
               rate: o.rate ? String(Number(o.rate)) : '',
               note: o.note || '', date: String(o.op_date || '').slice(0, 10),
               //  Mijoz tomoni (bo'lsa) — faqat `cash.fix` da almashadi
               cust: o.from_kind === 'customer' ? o.from_id
                   : o.to_kind === 'customer' ? o.to_id : null };
  drawFix();
}

let fixState = null;

function drawFix() {
  const F = fixState, o = ops.find((x) => x.id === F.id);
  const it = refs.items.find((x) => x.id === Number(F.item)) || null;
  const xodimKerak = !!(it && it.needs_worker);
  //  ★ SUMMA FAQAT `cash.fix` DA — administrator. Tekshiruv baribir
  //  SERVERDA: katakni chizmaslik himoya emas.
  const pul = App.can('cash.fix');
  const so = F.cur === 'UZS';
  const dollar = so ? (Number(F.rate) > 0 ? Number(F.amount) / Number(F.rate) : 0)
                    : Number(F.amount) || 0;
  $('modalRoot').innerHTML = `
    <div class="overlay" onclick="if(event.target===this)closeForm()">
      <div class="modal" style="max-width:560px">
        <div class="row" style="justify-content:space-between;margin-bottom:10px">
          <h2 style="margin:0">${esc(o.doc_no)} — tuzatish</h2>
          <button onclick="closeForm()">Yopish</button></div>

        <!--  Hujjatning o'zgarmaydigan yuzi: odam qaysi operatsiyani
              tuzatayotganini ko'rib tursin. -->
        <div class="ord-head" style="margin-bottom:14px">
          <div class="t">${esc(o.from_name || '')} → ${esc(o.to_name || '')}</div>
          <div class="muted" style="font-size:12px">${o.currency === 'UZS'
            ? uzs(o.amount) + " so'm · kurs " + uzs(o.rate)
            : usd(o.amount) + ' $'} · <b>${usd(o.amount_usd)} $</b>${
            pul ? ' · <i>yozilgani</i>' : ''}</div>
        </div>

        <div class="fields">
          <div><label>Sana</label>
            <input id="xDate" type="date" value="${esc(F.date)}"></div>
          ${!F.moddali ? '' : `
          <div><label>Harajat guruhi</label>
            <select id="xGroup" onchange="fixSet('group', this.value)">
              <option value="">—</option>
              ${refs.groups.map((g) => `<option value="${esc(g.code)}"${
                g.code === F.group ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}
            </select></div>
          <div><label>Harajat moddasi</label>
            <select id="xItem" onchange="fixSet('item', this.value)"${
              F.group ? '' : ' disabled'}>
              <option value="">—</option>
              ${refs.items.filter((i) => i.group_code === F.group).map((i) =>
                `<option value="${i.id}"${Number(F.item) === i.id ? ' selected' : ''}>${
                  esc(i.name)}</option>`).join('')}
            </select></div>
          ${!F.item ? '' : `
          <div><label>Foyda-zarar oyi</label>
            <select id="xMonth">${oyOptions(F.month)}</select></div>`}
          ${!xodimKerak ? '' : `
          <div><label>Kimga berildi</label>
            <select id="xStaff">
              <option value="">—</option>
              ${refs.staff.map((w) => `<option value="${w.id}"${
                Number(F.staff) === w.id ? ' selected' : ''}>${esc(w.name)}${
                w.position ? ' · ' + esc(w.position) : ''}</option>`).join('')}
            </select></div>`}`}
          ${!pul || !F.cust ? '' : `
          <div style="grid-column:1/-1"><label>Mijoz</label>
            <select id="xCust">
              ${(refs.customers || []).some((c) => c.id === Number(F.cust)) ? ''
                : `<option value="${F.cust}" selected>${esc(o.from_kind === 'customer'
                    ? o.from_name : o.to_name)}</option>`}
              ${(refs.customers || []).map((c) => `<option value="${c.id}"${
                c.id === Number(F.cust) ? ' selected' : ''}>${esc(c.name)}${
                c.region ? ' · ' + esc(c.region) : ''}</option>`).join('')}
            </select></div>`}
          ${!pul ? '' : `
          <div><label>Valyuta</label>
            <select id="xCur" onchange="fixSet('cur', this.value)">
              <option value="UZS"${so ? ' selected' : ''}>so'm</option>
              <option value="USD"${so ? '' : ' selected'}>$</option>
            </select></div>
          <div><label>Summa</label>
            <input id="xAmt" type="number" step="0.01" value="${esc(F.amount)}"
                   oninput="fixMoney('amount', this.value)"></div>
          ${!so ? '' : `
          <div><label>Kurs</label>
            <input id="xRate" type="number" step="0.0001" value="${esc(F.rate)}"
                   oninput="fixMoney('rate', this.value)"></div>`}
          <div><label>Dollarda</label>
            <input id="xSum" type="number" step="0.01"${so ? '' : ' readonly'}
                   value="${dollar ? dollar.toFixed(2) : ''}"
                   oninput="fixMoney('usd', this.value)">
            <div class="hint">${so
              ? "bank qancha dollar yozgan bo'lsa shuni yozing \u2014 kurs o'zi chiqadi"
              : ''}</div></div>`}
          <div style="grid-column:1/-1"><label>Izoh</label>
            <input id="xNote" value="${esc(F.note)}"></div>
        </div>

        <p class="muted" style="font-size:12px;margin:12px 0 0">${pul
          ? `Summa o'zgarsa mijozning yoki ta'minotchining qarzi va kassa
             qoldig'i ham o'zgaradi — eski qiymat audit jurnalida qoladi.
             ${F.cust ? `Mijoz adashib tanlangan bo'lsa shu yerda
             almashtiriladi — qarz eski mijozdan yangisiga o'tadi.
             Qolgan tomon (kassa, xodim) o'zgarmaydi.` : `<b>Tomonlar
             (kimdan → kimga) bu yerdan o'zgarmaydi</b>: boshqa odam —
             boshqa hodisa, tuzatish emas. Unda operatsiya bekor qilinadi
             va qaytadan yoziladi.`}`
          : `Summa, valyuta, kurs va tomonlar bu yerdan o'zgarmaydi — ular
             haqiqatda bo'lib o'tgan harakat. Ularda xato bo'lsa operatsiya
             <b>bekor qilinadi</b> va qaytadan yoziladi: ikkala hujjat ham
             tarixda qoladi.`}</p>

        <div class="row" style="justify-content:flex-end;margin-top:14px">
          <button class="primary" onclick="saveFix()">Saqlash</button></div>
      </div>
    </div>`;
}

//  Guruh almashsa modda TOZALANADI: eski guruhning moddasi katakda
//  turib qolsa saqlashda u yoziladi va odam buni ko'rmasdi. Modda
//  almashsa xodim ham shunday.
function fixSet(k, v) {
  //  Oyna qayta chiziladi, ya'ni kataklarda TERILGAN hammasi avval
  //  holatga ko'chiriladi: valyuta almashtirilgani izohni yoki
  //  tanlangan oyni o'chirib yuborishi kerak emas.
  if ($('xMonth')) fixState.month = $('xMonth').value;
  if ($('xStaff')) fixState.staff = $('xStaff').value;
  if ($('xNote')) fixState.note = $('xNote').value;
  if ($('xDate')) fixState.date = $('xDate').value;
  if ($('xCust')) fixState.cust = $('xCust').value;
  //  Valyuta almashsa kurs tozalanadi: dollarda u yo'q, so'mga
  //  qaytilganda esa eski kurs yangi summaga tegishli emas.
  if (k === 'cur') { fixState.cur = v; fixState.rate = ''; }
  if (k === 'group') { fixState.group = v; fixState.item = ''; fixState.staff = ''; }
  if (k === 'item') { fixState.item = v; fixState.staff = ''; }
  drawFix();
}

//  ★ KURSDA TIYIN BOR, SUMMADA YO'Q — yaratish oynasidagi bilan
//  AYNAN bir xil qoida (izoh: `kursHisobla`). Summa yoki kurs
//  o'zgarsa dollar qayta hisoblanadi, dollar yozilsa kurs chiqadi:
//  ko'chirmada turgan birlamchi fakt — summa.
//  Oyna qayta chizilmaydi: kataklar joyida yangilanadi, aks holda
//  terayotgan odamning kursori sakrab ketardi.
function fixMoney(k, v) {
  const F = fixState;
  if (k === 'amount') F.amount = v;
  if (k === 'rate') { F.rate = v; F.usdQotgan = false; }
  const so = F.cur === 'UZS';
  //  Dollar qo'lda yozilgan bo'lsa so'm o'zgarganda KURS qayta chiqadi
  //  (yaratish oynasidagi `dollarQotgan` bilan bir xil qoida).
  if (k === 'usd') F.usdQotgan = Number(v) > 0;
  if (k === 'usd' || (k === 'amount' && F.usdQotgan && $('xSum'))) {
    if (!so) return;
    const a = Number(F.amount) || 0, d = Number(k === 'usd' ? v : $('xSum').value) || 0;
    if (!(a > 0 && d > 0)) return;
    //  To'rt xona — bazadagi ustun bilan bir xil (NUMERIC(14,4)).
    F.rate = String(Number((a / d).toFixed(4)));
    if ($('xRate')) $('xRate').value = F.rate;
    return;
  }
  const a = Number(F.amount) || 0, r = Number(F.rate) || 0;
  const d = so ? (r > 0 ? a / r : 0) : a;
  if ($('xSum')) $('xSum').value = d ? d.toFixed(2) : '';
}

async function saveFix() {
  const F = fixState;
  try {
    await App.api(`/api/cash/ops/${F.id}/fix`, { method: 'PATCH',
      body: JSON.stringify({
        op_date: $('xDate').value,
        note: $('xNote').value,
        expense_item_id: $('xItem') ? $('xItem').value || null : null,
        pl_month: $('xMonth') ? $('xMonth').value : null,
        staff_id: $('xStaff') ? $('xStaff').value || null : null,
        //  Huquqi bo'lmaganda umuman yuborilmaydi: server ham shu
        //  qoidani qo'yadi, lekin ikkalasi bir xil gapirsin.
        ...($('xCust') ? { customer_id: $('xCust').value } : {}),
        ...($('xAmt') ? { amount: $('xAmt').value, currency: F.cur,
                          rate: F.cur === 'UZS' ? F.rate : null } : {}),
      }) });
    toast('Tuzatildi'); closeForm(); reload();
  } catch (e) { toast(e.message, true); }
}


App.start(async () => {
  refs = await App.api('/api/cash/refs');
  await reload();
}, 'cash.view', 'cash.entry', 'cash.manage', 'cash.bank');
