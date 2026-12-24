/* ============================================================================
 *  ★ TAHLILCHI AI (zavod qarori, 2026-11; `sql/ai.sql`)
 *
 *  Telegram'da savolga javob beradi («bu oy stul rejasi qanday?»,
 *  «kim qancha qarzdor?») va har kuni ertalab tahliliy xulosa yozadi.
 *  Faqat raqam emas — TAHLIL: rejadan qayerda orqada, nega va nima
 *  qilish kerak.
 *
 *  ★ MA'LUMOT SAYT BILAN BIR XIL API DAN, SO'RAGAN XODIMNING HUQUQI
 *  BILAN. Agent bazaga to'g'ridan-to'g'ri kirmaydi: har savol uchun
 *  o'sha xodimning sessiyasi ochiladi va ichki HTTP so'rov yuboriladi.
 *  Shuning uchun doira (`ownOf`, `scopeOf`, `channelsOf`) va huquqlar
 *  IKKINCHI marta yozilmadi — menejer botdan ham faqat o'z mijozini
 *  ko'radi, saytdagi bilan aynan bir xil. Faqat O'QIYDI: ro'yxatda
 *  birorta yozadigan yo'l yo'q.
 *
 *  Kimga ochiq — XODIMDA (`workers.ai_access`, 4-qoida), standarti
 *  `false`: har javob pul turadi.
 * ========================================================================== */
const express = require('express');
const { db, wrap } = require('../db');
const { createSession, need } = require('../auth');

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';

//  ★ NARX — 1 MILLION TOKEN UCHUN, $ (Anthropic narxlar sahifasi,
//  2026-12). Keshga yozish kiruvchining 1,25 barobari, keshdan o'qish
//  shu modellarda 0,05 barobari. Ro'yxatda yo'q model «AI xarajati»
//  sahifasida narxsiz ko'rinadi — taxmin bilan raqam aytilmaydi.
const NARX = {
  'claude-opus-5-6':   { kir: 4, chiq: 20, oqish: 0.05 },
  'claude-opus-5-5':   { kir: 4, chiq: 20, oqish: 0.05 },
  'claude-sonnet-5-6': { kir: 2, chiq: 10, oqish: 0.05 },
  'claude-sonnet-5-5': { kir: 2, chiq: 10, oqish: 0.05 },
};
function narxi(model, t) {
  const n = NARX[model];
  if (!n) return null;
  return (Number(t.input_tokens || 0) * n.kir
        + Number(t.cache_write || 0) * n.kir * 1.25
        + Number(t.cache_read || 0) * n.kir * n.oqish
        + Number(t.output_tokens || 0) * n.chiq) / 1e6;
}

//  ★ KUNLIK CHEGARA (izoh: sql/ai.sql). Kun — Toshkent kuni: server
//  UTC da yuradi va kechki 19:00 dan keyingi savol «ertangi» bo'lib
//  qolmasin. Faqat suhbat sanaladi, ertalabki xulosa emas.
async function chegara(workerId) {
  const { rows } = await db.query(
    `SELECT w.ai_limit AS lim,
            (SELECT COUNT(*)::int FROM ai_log l
              WHERE l.worker_id = w.id AND l.kind = 'chat'
                AND l.created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Tashkent')
                                     AT TIME ZONE 'Asia/Tashkent')) AS n
       FROM workers w WHERE w.id = $1`, [workerId]);
  const r = rows[0] || { lim: 0, n: 0 };
  return { lim: r.lim, n: r.n, tugadi: r.n >= r.lim };
}
const chegaraMatn = (c) => `Bugungi chegara tugadi: kuniga ${c.lim} ta savol. `
  + 'Ertaga qayta yozing yoki ko\'proq kerak bo\'lsa administratorga ayting.';
const { writeBook } = require('../xlsx');
const EXCEL_VARAQ = 10, EXCEL_QATOR = 5000;
const MAX_JAVOB = 30000;        // bitta vosita javobi (belgi) — kontekst to'lmasin
const TARIX_DAQIQA = 30;        // shuncha jim turilsa suhbat yangidan boshlanadi
const TARIX_SAVOL = 8;          // bitta suhbatda shuncha savoldan keyin ham

//  ★ AGENT O'QIY OLADIGAN HISOBOTLAR — BITTA RO'YXAT. Har biri saytdagi
//  sahifaning O'Z API si: raqam ekrandagi bilan bir xil chiqadi.
const ENDPOINTLAR = {
  konver:            ['/api/units/track', 'Bitta konver (raqami bo\'yicha) qayerda: tsexda, omborda, mijozda. params: no (masalan S26-474)'],
  jurnal:            ['/api/units/', 'Ishlab chiqarish jurnali — konverlar ro\'yxati (500 tagacha): qaysi tsex va bo\'limda, holati, muddati, kechikishi. params: status (production — tsexda, fg — T/M omborda, shipped — jo\'natilgan, cancelled), order_no, conveyor_no, customer_id, shop_id, section_id ("yoq" — boshlanmagan), from, to (boshlangan sana), q (qidiruv), sort, dir'],
  konver_tarixi:     ['/api/units/:id/history', 'Bitta konverning bo\'limdan bo\'limga o\'tish tarixi (sana, kim). params: id (konver id — jurnal yoki buyurtmadan)'],
  ishlab_panel:      ['/api/units/dashboard', 'Ishlab chiqarish paneli: tsexlardan chiqqan, T/M omborga topshirilgan (turi va oy bo\'yicha). params: from, to (YYYY-MM-DD)'],
  sekin_qoldiq:      ['/api/units/slow-stock', 'Omborda uzoq turib qolgan mahsulot'],
  talab_reja:        ['/api/units/demand-plan', 'Buyurtma talabi va ishlab chiqarish rejasi'],
  savdo_panel:       ['/api/sales/dashboard', 'Savdo paneli: shu oy turkum bo\'yicha REJA, CHIQDI, ZAVODDA, pul tushumi; mahsulot va mijoz kesimi. params: from, to'],
  kpi_umumiy:        ['/api/sales/kpi/umumiy', 'KPI: turkum rejasi bajarilishi, tanlangan oy. params: mon (YYYY-MM)'],
  kpi_varaq:         ['/api/sales/kpi', 'Har menejerning KPI varag\'i (reja, fakt, indeks, oy oxiriga taxmin). params: mon (YYYY-MM), worker_id'],
  buyurtmalar:       ['/api/sales/orders', 'Buyurtmalar ro\'yxati va har tab bo\'yicha jami summa. params: status (draft — qoralama, waiting — ishlab chiqarilmoqda, reserved — omborda tayyor, to_ship — jo\'natishga, shipped — chiqib ketgan, cancelled), q, customer_id, manager_id, shipped_from, shipped_to, discount ("pending")'],
  buyurtma:          ['/api/sales/orders/:id', 'Bitta buyurtma ichi: qatorlari va biriktirilgan konverlar — har konver raqami, soni, holati, qaysi tsex va bo\'limda turgani, tayyor bo\'lish sanasi (eta). params: id (buyurtma id — buyurtmalar ro\'yxatidan)'],
  mijozlar:          ['/api/units/customers', 'Mijozlar ro\'yxati: id, nomi, yo\'nalishi, menejeri, savdosi — boshqa hisobotga customer_id topish uchun'],
  kunlik_jonatma:    ['/api/sales/day', 'Bugungi jo\'natma rejasi: olindi, chiqdi, qoldi'],
  mijoz_qarzlari:    ['/api/sales/debts', 'Mijozlar qarzdorligi (boshiga, qarzdor, haqdor, oxiriga). params: from, to, q, manager_id'],
  mijoz_lentasi:     ['/api/sales/debts/:id', 'Bitta mijozning harakatlari (chiqim, to\'lov, qaytarish). params: id (mijoz id), from, to'],
  nomuvofiq:         ['/api/sales/mismatch', 'Nomuvofiq buyurtmalar: bron va qator farqi, kam chiqqan'],
  kassalar:          ['/api/cash/list', 'Kassalar va bank qoldig\'i, xodimlar qo\'lidagi pul'],
  foyda_zarar:       ['/api/cash/pl', 'Foyda-zarar: savdo, tannarx, harajat, foyda, divident, oylar bo\'yicha. params: from, to'],
  foyda_mahsulot:    ['/api/cash/pl/products', 'Foyda-zarar mahsulot bo\'yicha: savdo, tannarx, foyda, ulush. params: from, to'],
  pul_oqimi:         ['/api/cash/flow', 'Pul oqimi: kirim (mijozdan), chiqim, oylar bo\'yicha. params: from, to'],
  harajatlar:        ['/api/cash/expenses', 'Harajatlar moddalar bo\'yicha. params: from, to'],
  moliya_panel:      ['/api/cash/dashboard', 'Moliya paneli: oylik savdo, harajat, foyda, tushum. params: from, to'],
  aylanma_kapital:   ['/api/cash/working-capital', 'Sof aylanma kapital: ombor, ishlab chiqarishda, xom ashyo, kassa, qarzlar. params: from, to'],
  tm_konverlar:      ['/api/warehouse/fg/units', 'T/M omborda turgan konverlar ro\'yxati: raqami, mahsulot, rang, soni, bronmi. params: w (ombor kodi), q, product_type'],
  tm_ombor:          ['/api/warehouse/fg/summary', 'Tayyor mahsulot ombori qoldig\'i, bronda, kirdi/chiqdi. params: w (ombor kodi, standart TM), q, from, to'],
  omborlar:          ['/api/warehouse/list', 'Omborlar ro\'yxati va qoldig\'i'],
  xom_ashyo:         ['/api/materials/stock', 'Xom ashyo qoldig\'i va qiymati. params: w (ombor kodi), from, to'],
  xom_ashyo_minus:   ['/api/materials/minus', 'Minusga tushgan materiallar'],
  materiallar:       ['/api/materials/', 'Xom ashyo ro\'yxati: id, nomi, o\'lchovi, turkumi — material_id topish uchun. params: q, category, warehouse_id'],
  material_harakati: ['/api/materials/moves', 'Bitta materialning kirim-chiqimi: sana, hujjat, miqdor, haqiqiy (FIFO) narx. params: material_id, from, to'],
  material_narxlari: ['/api/materials/prices/:id', 'Bitta materialning kirim narxlari tarixi (ta\'minotchi va sana bo\'yicha). params: id (material id)'],
  konver_sarfi:      ['/api/materials/conveyor', 'Bitta konverga ketgan xom ashyo sarfi va qiymati. params: no (konver raqami, masalan K26-0159)'],
  xom_kirimlar:      ['/api/materials/receipts', 'Xom ashyo kirim hujjatlari (ta\'minotchidan). params: from, to, q, supplier_id, warehouse_id'],
  taminot_qarzlari:  ['/api/purchasing/debts', 'Ta\'minotchilar oldidagi qarz. params: q, from, to'],
  taminotchilar:     ['/api/purchasing/suppliers', 'Ta\'minotchilar ro\'yxati: id, nomi, turkumi, qarzi — supplier_id topish uchun'],
  taminotchi_lentasi: ['/api/purchasing/debts/:id', 'Bitta ta\'minotchi bilan harakatlar: kirim, to\'lov, qaytarish. params: id (ta\'minotchi id), from, to'],
  tannarx:           ['/api/cost', 'Konver tannarxi: material, ish haqi, oldingisiga farq. params: from, to'],
  narxlar:           ['/api/catalog/prices', 'Mahsulot narxlari (savdo narxi; ruxsat bo\'lsa normativ tannarx). params: q'],
  xodim_ish_haqi:    ['/api/payroll/worker/:id', 'Bitta xodimning ish haqi: hisoblandi, to\'landi, qoldiq. params: id (xodim id — ish_haqi hisobotidan), from, to'],
  ish_haqi:          ['/api/payroll', 'Ish haqi: hisoblandi, to\'landi, qarz. params: month (YYYY-MM) yoki from, to'],
  zavod_yuklama:     ['/api/factory', 'Zavod ko\'rinishi: bo\'limlar oldidagi navbat va yuklama'],
  tizim_tekshiruvi:  ['/api/integrity', 'Tizim tekshiruvi: hujjat, qoldiq va qarz bir-biriga mos kelmagan joylar'],
};

const SYSTEM = `Sen ZELTA ERP ning tahlilchisisan — Scandi Group mebel fabrikasi (penal, kamod, sp, stol, stul, matras, maxsus buyurtma).
Rahbariyat va xodimlarga Telegram'da javob berasan.

QOIDALAR
- Har raqamni erp_oqish vositasi bilan O'QI. Xotiradan yoki taxmin bilan raqam AYTMA. Ma'lumot topilmasa — shuni ayt.
- Ma'lumot SO'RAGAN XODIMNING huquqi bilan o'qiladi. «Huquq yo'q» kelsa: «bu ma'lumot sizga ochiq emas» deb ayt, aylanib o'tishga urinma.
- Faqat raqam emas, TAHLIL ber: reja bilan solishtir, o'tgan davr bilan solishtir, nima yaxshi, nima xavf, nega bo'lishi mumkin va 1–3 ta aniq tavsiya. Sabab taxmin bo'lsa — «ehtimol» deb ayt.
- Javob QISQA va tuzilmali: sarlavha, 3–8 qator, oxirida «Tavsiya». Telegram oddiy matn: jadval chizma, «•» bilan ro'yxat qil, ko'pi bilan bitta *qalin* so'z.
- Har raqamning manbasini bir so'z bilan ayt: (Savdo paneli), (Qarzdorlik), (Foyda-zarar)...
- Dollar ($) va so'm alohida pul — qo'shma. Dona (stul) va komplekt (penal, kamod, sp, stol) qo'shilmaydi.
- Sana: DD.MM.YYYY. Pul: 12 500 $ ko'rinishida.
- Xodim qaysi tilda yozsa — o'sha tilda (o'zbek lotin yoki rus) javob ber.
- Sen faqat o'qiysan: hech narsani o'zgartira olmaysan. Biror ish qilish kerak bo'lsa — kim va qayerda qilishini ayt.
- EXCEL: xodim «Excel», «fayl», «jadval qilib ber» desa yoki javob 15 qatordan uzun ro'yxat bo'lsa — excel_yuborish vositasi bilan fayl yasa (vosita ro'yxatda bo'lsa). Har varaqda bitta mantiqiy jadval, ustun nomlari o'zbekcha, pul va dona — SON bo'lib (matn emas). Matnda faqat 3–6 qatorli qisqa xulosa yoz va fayl yuborilganini ayt; jadvalni matnga takrorlama.

ATAMALAR
konver — ishlab chiqarish birligi, raqami bilan (K26-0041 korpus, S26-104 stul, C26-227 stol, Z26-0001 maxsus);
turkum — savdo kesimi: mehmonxona (penal, kamod), yotoqxona (sp, matras), stol, stul;
T/M ombor — tayyor mahsulot ombori; bron — konver buyurtmaga biriktirilgan; zahira — buyurtmasiz ishlangan;
savdo — mijozga CHIQIB KETGAN mahsulot summasi; tushum — kassaga KELGAN pul (ular har xil).`;

//  ── Xodim sessiyasi: sayt bilan bir xil huquq va doira ─────────────────
const tokenlar = new Map();
async function tokenOl(workerId, yangi = false) {
  if (!yangi && tokenlar.has(workerId)) return tokenlar.get(workerId);
  const t = await createSession(workerId, 'bot');
  tokenlar.set(workerId, t);
  return t;
}

//  Bitta hisobotni o'qish. Javob agentga MATN bo'lib qaytadi.
async function oqi({ workerId, asos }, endpoint, params = {}) {
  const e = ENDPOINTLAR[endpoint];
  if (!e) return `Noma'lum hisobot: ${endpoint}`;
  const p = { ...(params || {}) };
  let yol = e[0];
  if (yol.includes(':id')) {
    const id = Number(p.id);
    if (!id) return 'params.id kerak';
    yol = yol.replace(':id', String(id));
    delete p.id;
  }
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(p))
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  const url = asos + yol + (qs.toString() ? '?' + qs : '');
  let r;
  for (let urinish = 0; urinish < 2; urinish++) {
    r = await fetch(url, { headers: { authorization: 'Bearer ' + await tokenOl(workerId, urinish > 0) } });
    if (r.status !== 401) break;
  }
  if (r.status === 403) return 'Huquq yo\'q: bu ma\'lumot shu xodimga ochiq emas.';
  const matn = await r.text();
  if (!r.ok) return `Xato ${r.status}: ${matn.slice(0, 500)}`;
  return matn.length > MAX_JAVOB
    ? matn.slice(0, MAX_JAVOB) + `\n…[qisqartirildi: jami ${matn.length} belgi — filtr bilan aniqroq so'rang]`
    : matn;
}

let mijoz = null;
function claude() {
  if (!mijoz) {
    const Anthropic = require('@anthropic-ai/sdk').default;
    mijoz = new Anthropic();     // ANTHROPIC_API_KEY (va ANTHROPIC_BASE_URL) muhitdan
  }
  return mijoz;
}
const yoqilganmi = () => String(process.env.ANTHROPIC_API_KEY || '').trim() !== '';

//  ★ SAVOLGA JAVOB — BITTA JOY. Telegram ham, sayt ham, kunlik
//  xulosa ham shundan o'tadi.
async function javob({ workerId, savol, tarix = [], asos, kind = 'chat', kanal = 'sayt' }) {
  const { betaTool } = require('@anthropic-ai/sdk/helpers/beta/json-schema');
  const ishlatilgan = [];
  const fayllar = [];
  const vosita = betaTool({
    name: 'erp_oqish',
    description: 'ZELTA ERP hisobotini o\'qiydi (faqat o\'qish). Hisobotlar:\n'
      + Object.entries(ENDPOINTLAR).map(([k, v]) => `- ${k}: ${v[1]}`).join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        endpoint: { type: 'string', enum: Object.keys(ENDPOINTLAR) },
        params: { type: 'object', description: 'So\'rov parametrlari (matn qiymatlar)',
                  additionalProperties: { type: ['string', 'number'] } },
      },
      required: ['endpoint'],
    },
    run: async ({ endpoint, params }) => {
      ishlatilgan.push(endpoint);
      try { return await oqi({ workerId, asos }, endpoint, params); }
      catch (e) { return 'Xato: ' + e.message; }
    },
  });

  //  ★ EXCEL — faqat Telegram suhbatida: fayl o'sha yerga yuboriladi.
  //  Saytda va ertalabki xulosada fayl yetkaziladigan joy yo'q.
  const excel = betaTool({
    name: 'excel_yuborish',
    description: 'Excel (.xlsx) fayl yasab, xodimga Telegram\'da yuboradi. '
      + 'Ma\'lumotni avval erp_oqish bilan o\'qi, keyin shu yerga jadval qilib ber. '
      + `Ko'pi bilan ${EXCEL_VARAQ} varaq, har varaqda ${EXCEL_QATOR} qator.`,
    inputSchema: {
      type: 'object',
      properties: {
        fayl_nomi: { type: 'string', description: 'Masalan: Ishlab_chiqarilmoqda_23.12.2026 (kengaytmasiz)' },
        varaqlar: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              nomi: { type: 'string' },
              ustunlar: { type: 'array', items: { type: 'string' } },
              qatorlar: { type: 'array', items: { type: 'array',
                items: { type: ['string', 'number', 'null'] } } },
            },
            required: ['nomi', 'ustunlar', 'qatorlar'],
          },
        },
      },
      required: ['fayl_nomi', 'varaqlar'],
    },
    run: async ({ fayl_nomi, varaqlar }) => {
      ishlatilgan.push('excel_yuborish');
      if (fayllar.length >= 3) return 'Bitta javobda 3 tadan ortiq fayl yuborilmaydi.';
      const vs = (Array.isArray(varaqlar) ? varaqlar : []).slice(0, EXCEL_VARAQ).map((v) => ({
        nomi: String(v?.nomi || 'Varaq'),
        ustunlar: (Array.isArray(v?.ustunlar) ? v.ustunlar : []).map(String),
        qatorlar: (Array.isArray(v?.qatorlar) ? v.qatorlar : []).slice(0, EXCEL_QATOR)
          .map((q) => (Array.isArray(q) ? q : [q])),
      }));
      if (!vs.length) return 'Varaq yo\'q — kamida bitta varaq kerak.';
      const nom = (String(fayl_nomi || 'Hisobot').replace(/[^\p{L}\p{N}._ -]/gu, '_')
        .replace(/\.xlsx$/i, '').slice(0, 80) || 'Hisobot') + '.xlsx';
      fayllar.push({ nom, buf: writeBook(vs) });
      return `Fayl tayyor: ${nom} (${vs.map((v) => `${v.nomi}: ${v.qatorlar.length} qator`).join(', ')}). `
        + 'Javobdan keyin xodimga yuboriladi.';
    },
  });

  const w = (await db.query(
    `SELECT w.name, COALESCE(string_agg(r.name, ', '), '') AS rollar
       FROM workers w
       LEFT JOIN worker_roles wr ON wr.worker_id = w.id
       LEFT JOIN roles r ON r.code = wr.role_code
      WHERE w.id = $1 GROUP BY w.name`, [workerId])).rows[0] || {};
  const bugun = new Date().toISOString().slice(0, 10);
  const messages = [...tarix, { role: 'user',
    content: `[Bugun ${bugun}. So'rayapti: ${w.name || '—'} (${w.rollar || 'rolsiz'})]\n${savol}` }];

  let oxirgi = null, kirdi = 0, chiqdi = 0, okidi = 0, yozdi = 0, xato = null, matn = '';
  //  ★ KESH (narxni kamaytiradi). Har savol 3–10 marta API ga boradi va
  //  har safar oldingi hammasi QAYTA yuboriladi. Ikki belgi:
  //  · system matnida — u hamma xodim uchun bir xil, keyingi savol
  //    (boshqa xodimniki ham) uni keshdan o'qiydi;
  //  · yuqori darajadagi `cache_control` — belgi oxirgi xabarga o'zi
  //    siljiydi va vosita aylanasidagi har keyingi qadam oldingisini
  //    keshdan o'qiydi.
  const runner = claude().beta.messages.toolRunner({
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 12,
    thread: false,
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    cache_control: { type: 'ephemeral' },
    output_config: { effort: 'medium' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    tools: kanal === 'telegram' ? [vosita, excel] : [vosita],
    messages,
  });
  try {
    for await (const m of runner) {
      oxirgi = m;
      kirdi += Number(m.usage?.input_tokens || 0);
      chiqdi += Number(m.usage?.output_tokens || 0);
      okidi += Number(m.usage?.cache_read_input_tokens || 0);
      yozdi += Number(m.usage?.cache_creation_input_tokens || 0);
    }
    if (oxirgi?.stop_reason === 'refusal')
      matn = 'Bu savolga javob bera olmayman.';
    else
      matn = (oxirgi?.content || []).filter((b) => b.type === 'text')
        .map((b) => b.text).join('\n').trim() || 'Javob bo\'sh chiqdi — savolni boshqacha yozib ko\'ring.';
  } catch (e) {
    xato = e.message;
    matn = 'Tahlilchi hozir javob bera olmadi. Birozdan keyin qayta yozing.';
  }
  //  Tarix baribir rad etilsa (masalan, eski xotiradagi suhbat) — xodim
  //  javobsiz qolmasin: shu savol bir marta YANGI suhbat bo'lib so'raladi.
  if (xato && tarix.length && /bound to a different conversation/.test(xato))
    return javob({ workerId, savol, tarix: [], asos, kind, kanal });
  await db.query(
    `INSERT INTO ai_log (worker_id, kind, question, answer, tools, input_tokens,
                         output_tokens, error, model, cache_read, cache_write)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [workerId, kind, savol, matn, ishlatilgan, kirdi, chiqdi, xato,
     oxirgi?.model || MODEL, okidi, yozdi]);
  //  ★ TARIX — RUNNER QANDAY YUBORGAN BO'LSA SHUNDAY (append-only).
  //  `runner.params.messages` oxirgi javobni O'ZI ichiga oladi. Ilgari
  //  u yana bir marta qo'shilardi: ikkita assistant xabar ketma-ket
  //  turib qolardi va keyingi savolda API «thinking block is bound to a
  //  different conversation» deb rad etardi (2026-12: Fozilning ketma-ket
  //  savollari). Oxirgisi assistant bo'lmasa (eski SDK) — qo'shiladi.
  let keyingi = tarix;
  if (!xato && oxirgi) {
    keyingi = [...runner.params.messages];
    if (keyingi[keyingi.length - 1]?.role !== 'assistant')
      keyingi.push({ role: 'assistant', content: oxirgi.content });
  }
  return { matn, tarix: keyingi, tools: ishlatilgan, xato, fayllar };
}

//  ── Sayt yo'li: POST /api/ai/savol ────────────────────────────────────
const router = express.Router();
let ASOS = null;
const asosOl = (req) => ASOS || `${req.protocol}://127.0.0.1:${req.socket.localPort}`;

async function ruxsatmi(workerId) {
  const { rows } = await db.query(
    `SELECT 1 FROM workers WHERE id = $1 AND active AND ai_access`, [workerId]);
  return rows.length > 0;
}

router.post('/savol', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Kirish kerak' });
  if (!await ruxsatmi(req.user.id))
    return res.status(403).json({ error: 'Tahlilchi sizga ochilmagan — Xodimlar sahifasida «Tahlilchi AI» belgisi' });
  if (!yoqilganmi()) return res.status(503).json({ error: 'ANTHROPIC_API_KEY qo\'yilmagan' });
  const savol = String(req.body?.savol || '').trim().slice(0, 2000);
  if (!savol) return res.status(400).json({ error: 'Savol bo\'sh' });
  const c = await chegara(req.user.id);
  if (c.tugadi) return res.status(429).json({ error: chegaraMatn(c) });
  const r = await javob({ workerId: req.user.id, savol, asos: asosOl(req) });
  res.json({ javob: r.matn, tools: r.tools });
}));

//  ── AI XARAJATI: GET /api/ai/xarajat?from&to ──────────────────────────
//  Kim qancha so'radi va qancha pul ketdi — jurnaldan (ai_log). Narx
//  `NARX` jadvalidan hisoblanadi; Anthropic hisobidagi raqam bilan
//  bir xil bo'lishi uchun kesh tokenlari ham alohida sanaladi.
router.get('/xarajat', need('admin.users'), wrap(async (req, res) => {
  const kun = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const bugun = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const from = kun(req.query.from) || bugun.slice(0, 8) + '01';
  const to = kun(req.query.to) || bugun;
  const { rows } = await db.query(
    `SELECT l.worker_id, w.name, l.kind, l.model,
            (l.created_at AT TIME ZONE 'Asia/Tashkent')::date AS kun,
            COUNT(*)::int AS n,
            COUNT(*) FILTER (WHERE l.error IS NOT NULL)::int AS xato,
            SUM(l.input_tokens)::bigint AS input_tokens,
            SUM(l.output_tokens)::bigint AS output_tokens,
            SUM(l.cache_read)::bigint AS cache_read,
            SUM(l.cache_write)::bigint AS cache_write
       FROM ai_log l LEFT JOIN workers w ON w.id = l.worker_id
      WHERE (l.created_at AT TIME ZONE 'Asia/Tashkent')::date BETWEEN $1 AND $2
      GROUP BY 1, 2, 3, 4, 5`, [from, to]);
  const xodim = new Map(), kunlar = new Map();
  let jami = 0, savol = 0, xulosa = 0, narxsiz = 0;
  for (const r of rows) {
    const usd = narxi(r.model || MODEL, r);
    if (usd === null) narxsiz += r.n;
    const u = usd || 0;
    jami += u;
    if (r.kind === 'chat') savol += r.n; else xulosa += r.n;
    const x = xodim.get(r.worker_id) || { worker_id: r.worker_id, name: r.name || '—',
      savol: 0, xulosa: 0, xato: 0, usd: 0 };
    if (r.kind === 'chat') x.savol += r.n; else x.xulosa += r.n;
    x.xato += r.xato; x.usd += u;
    xodim.set(r.worker_id, x);
    const k = String(r.kun instanceof Date ? r.kun.toISOString() : r.kun).slice(0, 10);
    const d = kunlar.get(k) || { kun: k, savol: 0, xulosa: 0, usd: 0 };
    if (r.kind === 'chat') d.savol += r.n; else d.xulosa += r.n;
    d.usd += u;
    kunlar.set(k, d);
  }
  const yaxlit = (v) => Math.round(v * 100) / 100;
  const { rows: ochiq } = await db.query(
    `SELECT id, name, ai_limit, tg_id IS NOT NULL AS tg, daily_digest
       FROM workers WHERE active AND ai_access ORDER BY name`);
  res.json({
    from, to, model: MODEL, kalit: yoqilganmi(),
    jami: yaxlit(jami), savol, xulosa, narxsiz,
    xodimlar: [...xodim.values()].map((x) => ({ ...x, usd: yaxlit(x.usd) }))
      .sort((a, b) => b.usd - a.usd),
    kunlar: [...kunlar.values()].map((d) => ({ ...d, usd: yaxlit(d.usd) }))
      .sort((a, b) => (a.kun < b.kun ? 1 : -1)),
    ochiq,
  });
}));

//  ── OXIRGI SAVOLLAR: GET /api/ai/jurnal ───────────────────────────────
//  «Nega javob bermadi?» degan savolga javob: savol, javob boshi,
//  qaysi hisobotlar o'qildi va xato matni. Faqat administrator.
router.get('/jurnal', need('admin.users'), wrap(async (req, res) => {
  const wid = Number(req.query.worker_id) || null;
  const { rows } = await db.query(
    `SELECT l.id, l.created_at, l.worker_id, w.name, l.kind, l.question,
            LEFT(l.answer, 600) AS answer, l.tools, l.error, l.model,
            l.input_tokens, l.output_tokens, l.cache_read, l.cache_write
       FROM ai_log l LEFT JOIN workers w ON w.id = l.worker_id
      WHERE ($1::int IS NULL OR l.worker_id = $1)
      ORDER BY l.id DESC LIMIT 50`, [wid]);
  res.json(rows.map((r) => ({ ...r, usd: narxi(r.model || MODEL, r) })));
}));

//  ── Telegram: botga yozilgan savol ────────────────────────────────────
const suhbat = new Map();       // chatId → { tarix, vaqt, n }

function bolib(matn, n = 3900) {
  const out = [];
  let s = matn;
  while (s.length > n) {
    let i = s.lastIndexOf('\n', n);
    if (i < n / 2) i = n;
    out.push(s.slice(0, i));
    s = s.slice(i);
  }
  if (s.trim()) out.push(s);
  return out;
}

async function tg(token, metod, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${metod}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) {
    const e = new Error(`Telegram ${r.status}: ${j.description || ''}`);
    e.status = r.status;
    throw e;
  }
  return j.result;
}

//  Fayl yuborish (sendDocument) — multipart, JSON emas.
async function hujjat(token, chatId, f) {
  const fd = new FormData();
  fd.set('chat_id', String(chatId));
  fd.set('document', new Blob([f.buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), f.nom);
  const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(`Telegram ${r.status}: ${j.description || ''}`);
}

async function xabarniQayta(token, msg) {
  const chatId = msg.chat.id;
  const savol = String(msg.text || '').trim();
  const yoz = (text) => tg(token, 'sendMessage', { chat_id: chatId, text });
  const w = (await db.query(
    `SELECT id FROM workers WHERE tg_id = $1 AND active AND ai_access`,
    [msg.from?.id])).rows[0];
  if (!w) {
    if (savol === '/start' || savol.startsWith('/'))
      return yoz('Assalomu alaykum! Tahlilchi sizga hali ochilmagan — administratorga ayting '
        + '(Xodimlar sahifasida «Tahlilchi AI» belgisi va Telegram ID).');
    return;     // begona odamga jim: bot boshqa xabarlar uchun ham ishlaydi
  }
  if (savol === '/start' || savol === '/yangi') {
    suhbat.delete(chatId);
    return yoz('Tahlilchi tayyor. Savol yozing, masalan:\n'
      + '• Bu oy stul rejasi qanday ketyapti?\n'
      + '• Kim qancha qarzdor, kimga qo\'ng\'iroq qilish kerak?\n'
      + '• S26-474 qayerda?\n'
      + '• Oktabr foyda-zararini tahlil qil\n'
      + '/yangi — yangi suhbat');
  }
  if (!savol) return;
  const c = await chegara(w.id);
  if (c.tugadi) return yoz(chegaraMatn(c));
  let s = suhbat.get(chatId);
  if (!s || Date.now() - s.vaqt > TARIX_DAQIQA * 60000 || s.n >= TARIX_SAVOL)
    s = { tarix: [], n: 0 };
  const yozmoqda = setInterval(() => tg(token, 'sendChatAction',
    { chat_id: chatId, action: 'typing' }).catch(() => {}), 4500);
  tg(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  try {
    const r = await javob({ workerId: w.id, savol: savol.slice(0, 2000), tarix: s.tarix,
                            asos: ASOS, kanal: 'telegram' });
    suhbat.set(chatId, { tarix: r.tarix, vaqt: Date.now(), n: s.n + 1 });
    for (const b of bolib(r.matn)) await yoz(b);
    for (const f of r.fayllar || []) {
      try { await hujjat(token, chatId, f); }
      catch (e) {
        console.error('[tahlilchi] fayl:', e.message);
        await yoz(`Faylni (${f.nom}) yuborib bo'lmadi. Birozdan keyin qayta so'rang.`);
      }
    }
  } finally { clearInterval(yozmoqda); }
}

//  Server ko'tarilgach chaqiriladi. `ERP_TG_TOKEN` va `ANTHROPIC_API_KEY`
//  ikkalasi bo'lmasa JIM turadi — xabar navbati bilan bir xil idiom.
function boshla(asos) {
  ASOS = asos;
  const token = String(process.env.ERP_TG_TOKEN || '').trim();
  if (!token || !yoqilganmi()) {
    console.warn('Tahlilchi AI: O\'CHIQ — ERP_TG_TOKEN va ANTHROPIC_API_KEY kerak');
    return;
  }
  console.log(`Tahlilchi AI: yoqilgan (${MODEL})`);
  let offset = 0;
  const navbat = new Map();       // chatId → oldingi javob tugashini kutish
  const aylana = async () => {
    for (;;) {
      try {
        const yangilar = await tg(token, 'getUpdates',
          { offset, timeout: 50, allowed_updates: ['message'] });
        for (const u of yangilar) {
          offset = u.update_id + 1;
          const msg = u.message;
          if (!msg || msg.chat?.type !== 'private' || !msg.text) continue;
          const oldin = navbat.get(msg.chat.id) || Promise.resolve();
          const keyin = oldin.then(() => xabarniQayta(token, msg))
            .catch((e) => console.error('[tahlilchi] XATO:', e.message));
          navbat.set(msg.chat.id, keyin);
        }
      } catch (e) {
        //  409 — botga webhook qo'yilgan yoki ikkinchi nusxa ishlayapti:
        //  ikkalasi ham bir vaqtda xabar ololmaydi, shuning uchun to'xtaymiz.
        if (e.status === 409) {
          console.error('[tahlilchi] getUpdates 409 — botda webhook yoki ikkinchi nusxa bor. To\'xtadi.');
          return;
        }
        console.error('[tahlilchi] getUpdates:', e.message);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  aylana();
}

//  ── Kunlik tahlil (KUNLIK jadvali, `AI_AT`) ───────────────────────────
//  «Kunlik xulosa» belgisi bor VA tahlilchi ochiq xodimga — har biriga
//  O'Z huquqi bilan: menejerga o'z mijozlari, direktorga butun zavod.
const KUNLIK_SAVOL = `Ertalabki tahliliy xulosa tayyorla (kechagi kun va shu oy):
1) Savdo: shu oy turkum rejalari bajarilishi, oy oxiriga taxmin, kim ortda.
2) Ishlab chiqarish: kechikayotgan konverlar, omborga topshirilgani.
3) Pul: kassa, tushum, eng katta qarzdorlar va bugun kimga qo'ng'iroq qilish kerak.
4) Tizim tekshiruvida xato bo'lsa — qisqa.
Oxirida «Bugun 3 ta ish» — eng muhim uchta aniq ish. Ochiq bo'lmagan bo'limni o'tkazib yubor.
Hammasi 3000 belgidan oshmasin.`;

async function kunlikYubor() {
  if (!yoqilganmi() || !ASOS) return 0;
  const notify = require('../notify');
  const { rows } = await db.query(
    `SELECT id FROM workers
      WHERE active AND ai_access AND daily_digest AND tg_id IS NOT NULL`);
  let n = 0;
  for (const w of rows) {
    const r = await javob({ workerId: w.id, savol: KUNLIK_SAVOL, asos: ASOS, kind: 'daily' });
    if (r.xato) continue;
    if (await notify.queue({ worker_id: w.id, module: 'ai', kind: 'ai_daily',
                             title: 'Tahlilchi — ertalabki xulosa', body: r.matn })) n++;
  }
  return n;
}

module.exports = { router, javob, boshla, kunlikYubor, ENDPOINTLAR, oqi, narxi };
