// ══════════════════════════════════════════════════════════ VAZIFALAR
//
//  ★ ZAVOD QARORI (2026-10). Ish Telegram chatida yo'qolardi: mavzu
//  ustiga mavzu tushadi va kerakli savol yuqorida qolib ketadi. Endi
//  har ish — MAVZU: kim bajaradi, qachongacha, va ostida izohlar.
//  Doska Trello kabi: Yangi · Jarayonda · Tekshiruvda · Bajarildi.
//
//  ★ HAMMA KO'RADI, HAMMA OCHADI, HAMMA IZOH YOZADI (zavod qarori):
//  huquq qo'yilmadi, faqat tizimga kirgan bo'lishi kerak.
//
//  O'ZGARTIRISH esa chegaralangan va chegara SERVERDA:
//    sarlavha, tafsilot, ijrochi, muddat   ochgan odam yoki administrator
//    holat (doskada surish)                ochgan odam, ijrochi, administrator
//
//  ★ IJROCHI BIR NECHTA (`task_assignees`, zavod qarori 2026-10). Har
//  ijrochi o'z ishi kabi ko'radi: «Menga» filtri, menyudagi navbat,
//  holatni surish, izoh va eslatma xabarlari — HAMMASIGA. Muddat kuni
//  rahbarga ketadigan xabarda ismlarning hammasi yoziladi.
//  Ijrochi o'z ishini «Jarayonda» va «Tekshiruvda» ga suradi; muddatni
//  esa o'zi suza olmaydi — aks holda eslatma ham, nazorat ham ma'nosiz
//  bo'lardi. «Administrator» — `admin.users` huquqi (xodimlarni
//  boshqaradigan odam); kodga ism yozilmaydi (4-qoida).
//
//  ★ ESLATMA IKKI XIL (`tasksYubor`, kunlik jadvalda — `erp/server.js`):
//    muddatga 3 kun (yoki kam) qolganda   →  IJROCHIGA
//    muddat kuni (yoki o'tib ketgan)       →  OCHGAN odamga va
//                                             «Vazifa nazorati» belgili
//                                             rahbarlarga: «bugun shu
//                                             xodim bajarishi kerak edi,
//                                             so'rang»
//  Har biri BIR MARTA, va QAYSI muddat uchun yuborilgani saqlanadi
//  (`remind_for`, `due_sent_for`): muddat surilsa eslatma yangi kun
//  uchun qaytadan ketadi, bir xil kunga ikkinchi marta ketmaydi.
const express = require('express');
const { db, wrap, audit, today } = require('../db');
const notify = require('../notify');

const router = express.Router();

const HOLATLAR = ['new', 'doing', 'review', 'done', 'cancelled'];
const OCHIQ = ['new', 'doing', 'review'];
const admin = (req) => req.user.permissions.includes('admin.users');
const kirgan = (req, res, next) => req.user ? next()
  : res.status(401).json({ error: 'Kirish talab qilinadi' });
router.use(kirgan);
//  Vazifalarsiz rol (izoh: sql/tasks.sql) — menyuda ham, API da ham.
router.use((req, res, next) => req.user.no_tasks
  ? res.status(403).json({ error: 'Vazifalar sizga ochilmagan' }) : next());

const xato = (msg, status = 400) => Object.assign(new Error(msg), { status });
const sana = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null);
//  Bazadan kelgan DATE — `Date` obyekti; uni mahalliy kun qilib yozish.
const isoKun = (d) => {
  if (!d) return null;
  if (typeof d === 'string') return d.slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const kunYoz = (d) => {
  const s = isoKun(d);
  if (!s) return '';
  const [y, m, k] = s.split('-');
  return `${k}.${m}.${y.slice(-2)}`;
};

//  Raqam: T26-0001. Tranzaksiya qulfi bilan — ikki odam bir vaqtda
//  ochsa ham takrorlanmaydi (`cust_returns` bilan bir xil idiom).
async function nextNo(c) {
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('tasks_no'))`);
  const prefix = `T${String(new Date().getFullYear()).slice(-2)}-`;
  const { rows } = await c.query(
    `SELECT COALESCE(MAX(SUBSTRING(task_no FROM '\\d+$')::int), 0) + 1 AS n
       FROM tasks WHERE task_no LIKE $1`, [`${prefix}%`]);
  return prefix + String(rows[0].n).padStart(4, '0');
}

//  Kelgan ijrochilar: `assignee_ids` (ro'yxat) yoki eski `assignee_id`.
//  Tartib saqlanadi (birinchisi — `tasks.assignee_id`), takror olib
//  tashlanadi, har biri FAOL xodim bo'lishi shart.
async function ijrochilar(c, b) {
  const xom = Array.isArray(b.assignee_ids) ? b.assignee_ids
    : (b.assignee_id == null || b.assignee_id === '' ? [] : [b.assignee_id]);
  const ids = [...new Set(xom.filter((x) => x != null && x !== '').map(Number))];
  if (ids.some((x) => !Number.isInteger(x))) throw xato('Ijrochi noto\'g\'ri');
  if (!ids.length) return [];
  const { rows } = await c.query(
    `SELECT id FROM workers WHERE id = ANY($1::int[]) AND active`, [ids]);
  if (rows.length !== ids.length) throw xato('Ijrochi topilmadi yoki faol emas');
  return ids;
}

//  Ro'yxatni yozadi va `assignee_id` ni birinchisiga tenglaydi. YANGI
//  qo'shilganlarni qaytaradi — «sizga vazifa berildi» faqat ularga.
async function ijrochiYoz(c, taskId, ids) {
  const eski = (await c.query(`SELECT worker_id FROM task_assignees WHERE task_id = $1`,
    [taskId])).rows.map((r) => r.worker_id);
  await c.query(`DELETE FROM task_assignees WHERE task_id = $1 AND NOT (worker_id = ANY($2::int[]))`,
    [taskId, ids]);
  for (const [i, w] of ids.entries())
    await c.query(
      `INSERT INTO task_assignees (task_id, worker_id, pos) VALUES ($1,$2,$3)
       ON CONFLICT (task_id, worker_id) DO UPDATE SET pos = EXCLUDED.pos`, [taskId, w, i]);
  await c.query(`UPDATE tasks SET assignee_id = $2 WHERE id = $1`, [taskId, ids[0] || null]);
  return ids.filter((w) => !eski.includes(w));
}

const ijrochiIds = async (c, taskId) => (await c.query(
  `SELECT worker_id FROM task_assignees WHERE task_id = $1 ORDER BY pos`, [taskId]))
  .rows.map((r) => r.worker_id);

//  «Mening ishim» sharti BITTA joyda: ro'yxat (`?mine`), navbat
//  (`modules/nav.js`) va holatni surish huquqi shundan.
const MENIKI = (n) => `EXISTS (SELECT 1 FROM task_assignees ta
                                WHERE ta.task_id = t.id AND ta.worker_id = $${n})`;

const QATOR = `
  SELECT t.*, cr.name AS creator_name,
         ij.assignees, ij.assignee_ids,
         COALESCE(ij.names, '') AS assignee_name,
         db.name AS done_by_name,
         (SELECT COUNT(*)::int FROM task_comments c WHERE c.task_id = t.id) AS comments,
         (SELECT COUNT(*)::int FROM task_files f WHERE f.task_id = t.id) AS files,
         (SELECT MAX(c.created_at) FROM task_comments c WHERE c.task_id = t.id) AS last_comment_at,
         (t.status IN ('new', 'doing', 'review') AND t.due_on < CURRENT_DATE) AS late,
         (t.due_on - CURRENT_DATE) AS days_left
    FROM tasks t
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('id', w.id, 'name', w.name) ORDER BY ta.pos) AS assignees,
             array_agg(w.id ORDER BY ta.pos) AS assignee_ids,
             string_agg(w.name, ', ' ORDER BY ta.pos) AS names
        FROM task_assignees ta JOIN workers w ON w.id = ta.worker_id
       WHERE ta.task_id = t.id) ij ON true
    LEFT JOIN workers cr ON cr.id = t.created_by
    LEFT JOIN workers db ON db.id = t.done_by`;

//  ★ MENGA — ijrochilar orasida men bor, ochiq holatda. Menyudagi navbat
//  belgisi AYNAN shu shartni sanaydi (`modules/nav.js`) va test raqamni
//  shu ro'yxatning uzunligi bilan solishtiradi.
router.get('/', wrap(async (req, res) => {
  const p = [];
  const shart = [];
  //  Bajarilgani va bekor qilingani 30 kun turadi: doska yillar o'tib
  //  minglab kartochka bilan to'lib ketmasin. Butun tarix `?all=1` da.
  if (!req.query.all)
    shart.push(`(t.status IN ('new', 'doing', 'review')
                 OR COALESCE(t.done_at, t.updated_at) > NOW() - INTERVAL '30 days')`);
  if (req.query.mine === '1') { p.push(req.user.id); shart.push(MENIKI(p.length)); }
  if (req.query.mine === 'open') {
    p.push(req.user.id);
    shart.push(`${MENIKI(p.length)} AND t.status IN ('new', 'doing')`);
  }
  if (req.query.created === '1') { p.push(req.user.id); shart.push(`t.created_by = $${p.length}`); }
  const q = String(req.query.q || '').trim();
  if (q) {
    p.push(`%${q}%`);
    shart.push(`(t.title ILIKE $${p.length} OR t.task_no ILIKE $${p.length}
                 OR t.body ILIKE $${p.length} OR ij.names ILIKE $${p.length})`);
  }
  const { rows } = await db.query(
    `${QATOR} ${shart.length ? 'WHERE ' + shart.join(' AND ') : ''}
     ORDER BY t.due_on NULLS LAST, t.id DESC LIMIT 1000`, p);
  //  Ijrochi ro'yxati — FAOL xodimlar. Telegram ID si borlari ajralib
  //  turadi: ID siz odamga eslatma bormaydi va buni oynaning o'zi
  //  aytishi kerak.
  const workers = (await db.query(
    `SELECT id, name, position, (tg_id IS NOT NULL) AS has_tg
       FROM workers WHERE active ORDER BY name`)).rows;
  res.json({ tasks: rows, workers, me: req.user.id, admin: admin(req) });
}));

router.get('/:id', wrap(async (req, res) => {
  const t = (await db.query(`${QATOR} WHERE t.id = $1`, [Number(req.params.id)])).rows[0];
  if (!t) throw xato('Mavzu topilmadi', 404);
  const comments = (await db.query(
    `SELECT c.id, c.body, c.created_at, c.worker_id, w.name AS worker_name
       FROM task_comments c LEFT JOIN workers w ON w.id = c.worker_id
      WHERE c.task_id = $1 ORDER BY c.created_at, c.id`, [t.id])).rows;
  //  Rasmlarning O'ZI emas, ro'yxati: sahifa har birini alohida so'raydi.
  const files = (await db.query(
    `SELECT id, comment_id, size, created_by FROM task_files
      WHERE task_id = $1 ORDER BY id`, [t.id])).rows;
  res.json({ ...t, comment_list: comments, file_list: files,
             can_edit: admin(req) || t.created_by === req.user.id,
             can_move: admin(req) || t.created_by === req.user.id
                       || (t.assignee_ids || []).includes(req.user.id) });
}));

//  Ijrochilarga «sizga yangi ish» xabari. O'zi o'ziga yozganida yuborilmaydi.
async function ijrochigaAyt(c, req, t, kimlar, sarlavha) {
  for (const w of kimlar.filter((x) => x !== req.user.id))
    await notify.queue({
      worker_id: w, module: 'tasks', kind: 'task_assigned',
      title: `${sarlavha} — ${t.task_no}`,
      body: `${t.title}${t.due_on ? `\nMuddat: ${kunYoz(t.due_on)}` : ''}`
          + `\nOchgan: ${req.user.name || ''}` }, c);
}

router.post('/', wrap(async (req, res) => {
  const title = String(req.body.title || '').trim();
  if (!title) throw xato('Mavzu nomini yozing');
  const body = String(req.body.body || '').trim() || null;
  const due = req.body.due_on ? sana(req.body.due_on) : null;
  if (req.body.due_on && !due) throw xato('Muddat noto\'g\'ri');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const ids = await ijrochilar(client, req.body);
    const no = await nextNo(client);
    const t = (await client.query(
      `INSERT INTO tasks (task_no, title, body, assignee_id, due_on, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [no, title, body, ids[0] || null, due, req.user.id])).rows[0];
    await ijrochiYoz(client, t.id, ids);
    t.assignee_ids = ids;
    await ijrochigaAyt(client, req, t, ids, 'Sizga yangi vazifa');
    await audit(req, { module: 'tasks', action: 'create', entity: 'tasks',
                       entity_id: t.id, payload: { task_no: no } }, client);
    await client.query('COMMIT');
    res.json(t);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}));

router.patch('/:id', wrap(async (req, res) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const t = (await client.query(`SELECT * FROM tasks WHERE id = $1 FOR UPDATE`,
      [Number(req.params.id)])).rows[0];
    if (!t) throw xato('Mavzu topilmadi', 404);
    const egasi = admin(req) || t.created_by === req.user.id;
    const eskiIds = await ijrochiIds(client, t.id);
    const suradi = egasi || eskiIds.includes(req.user.id);
    const b = req.body;
    const yangi = { ...t };

    const tahrir = ['title', 'body', 'assignee_id', 'assignee_ids', 'due_on'].filter((k) => k in b);
    if (tahrir.length && !egasi)
      throw xato('Sarlavha, ijrochi va muddatni mavzuni ochgan odam o\'zgartiradi', 403);
    if ('title' in b) {
      yangi.title = String(b.title || '').trim();
      if (!yangi.title) throw xato('Mavzu nomini yozing');
    }
    if ('body' in b) yangi.body = String(b.body || '').trim() || null;
    const ijTegildi = 'assignee_ids' in b || 'assignee_id' in b;
    const ids = ijTegildi ? await ijrochilar(client, b) : eskiIds;
    //  Bo'sh yuborilgani «tegma» emas, «yo'q» degani — muddat olib
    //  tashlanadi (reja sanasi bilan bir xil idiom).
    if ('due_on' in b) {
      yangi.due_on = b.due_on ? sana(b.due_on) : null;
      if (b.due_on && !yangi.due_on) throw xato('Muddat noto\'g\'ri');
    }
    if ('status' in b) {
      if (!HOLATLAR.includes(b.status)) throw xato('Holat noto\'g\'ri');
      if (!suradi) throw xato('Holatni ochgan odam yoki ijrochi o\'zgartiradi', 403);
      //  Bekor qilish — ochgan odamning qarori: ijrochi o'ziga berilgan
      //  ishni o'zi yo'q qilib qo'ymasin.
      if (b.status === 'cancelled' && !egasi)
        throw xato('Mavzuni ochgan odam bekor qiladi', 403);
      yangi.status = b.status;
    }
    const tugadi = yangi.status === 'done' && t.status !== 'done';
    const u = (await client.query(
      `UPDATE tasks SET title = $2, body = $3, due_on = $4,
              status = $5, updated_at = NOW(),
              done_at = CASE WHEN $5 = 'done' THEN COALESCE(done_at, NOW()) END,
              done_by = CASE WHEN $5 = 'done' THEN COALESCE(done_by, $6) END
        WHERE id = $1 RETURNING *`,
      [t.id, yangi.title, yangi.body, isoKun(yangi.due_on),
       yangi.status, req.user.id])).rows[0];
    if (ijTegildi) {
      const qoshildi = await ijrochiYoz(client, t.id, ids);
      u.assignee_id = ids[0] || null;
      await ijrochigaAyt(client, req, u, qoshildi, 'Sizga vazifa berildi');
    }
    u.assignee_ids = ids;
    //  Bajarildi — ochgan odamga aytiladi: u ishni bergan va natijani
    //  kutadi. O'zi bosgan bo'lsa yuborilmaydi.
    if (tugadi && t.created_by && t.created_by !== req.user.id)
      await notify.queue({
        worker_id: t.created_by, module: 'tasks', kind: 'task_comment',
        title: `Bajarildi — ${t.task_no}`,
        body: `${t.title}\n${req.user.name || ''} bajarildi deb belgiladi` }, client);
    await audit(req, { module: 'tasks', action: 'update', entity: 'tasks', entity_id: t.id,
                       payload: { status: u.status, fields: tahrir } }, client);
    await client.query('COMMIT');
    res.json(u);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}));

//  ★ IZOH — HAMMA YOZADI. Telegramdagi gap shu yerga ko'chadi va
//  mavzuning o'zida qoladi. Ijrochi va ochgan odamga xabar ketadi
//  (yozgan odamning o'ziga emas): izoh ko'pincha savol va javob kutadi.
router.post('/:id/comments', wrap(async (req, res) => {
  const body = String(req.body.body || '').trim();
  //  Faqat rasmdan iborat izoh ham bo'ladi: rasmlar shu javobdagi
  //  `id` bilan keyin yuklanadi (`/:id/files?comment_id=`).
  const rasm = Math.max(0, Number(req.body.files) || 0);
  if (!body && !rasm) throw xato('Izoh bo\'sh');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const t = (await client.query(`SELECT * FROM tasks WHERE id = $1`,
      [Number(req.params.id)])).rows[0];
    if (!t) throw xato('Mavzu topilmadi', 404);
    const c = (await client.query(
      `INSERT INTO task_comments (task_id, worker_id, body) VALUES ($1,$2,$3) RETURNING *`,
      [t.id, req.user.id, body])).rows[0];
    await client.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1`, [t.id]);
    const kimga = [...new Set([...await ijrochiIds(client, t.id), t.created_by])]
      .filter((x) => x && x !== req.user.id);
    for (const w of kimga)
      await notify.queue({
        worker_id: w, module: 'tasks', kind: 'task_comment',
        title: `Yangi izoh — ${t.task_no}`,
        body: `${t.title}\n${req.user.name || ''}: ${body.slice(0, 500)}`
            + (rasm ? `${body ? '\n' : ''}📷 ${rasm} ta rasm` : '') }, client);
    await client.query('COMMIT');
    res.json(c);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}));

//  ═══════════════════════════════════════════════ RASM
//
//  Xom bayt bilan keladi (`import.js` dagi fayl yuklash bilan bir xil
//  idiom — base64 hajmni uchdan biriga oshirardi). Faqat RASM: boshqa
//  fayl brauzerda ochilmaydi va bazani bekorga to'ldirardi. Hajmni
//  sahifa kichraytiradi; chegara esa serverda (izoh: sql/tasks.sql).
const RASM_TUR = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const RASM_MAX = 5 * 1024 * 1024;

router.post('/:id/files',
  express.raw({ type: () => true, limit: RASM_MAX }),
  wrap(async (req, res) => {
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!RASM_TUR.includes(mime)) throw xato('Faqat rasm yuklanadi (JPEG, PNG, WebP)');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw xato('Fayl bo\'sh');
    const t = (await db.query(`SELECT id, created_by, task_no, title FROM tasks WHERE id = $1`,
      [Number(req.params.id)])).rows[0];
    if (!t) throw xato('Mavzu topilmadi', 404);
    //  Mavzuning O'ZIGA — ochgan odam yoki administrator (sarlavha bilan
    //  bir xil chegara); izohga — o'sha izohni yozgan odam.
    if (!req.query.comment_id && !admin(req) && t.created_by !== req.user.id)
      throw xato('Mavzuga rasmni ochgan odam qo\'shadi — siz izohga qo\'shing', 403);
    //  Izohga tegishli bo'lsa — o'sha mavzuning izohi bo'lishi shart.
    const cid = req.query.comment_id ? Number(req.query.comment_id) : null;
    if (cid) {
      const c = (await db.query(
        `SELECT worker_id FROM task_comments WHERE id = $1 AND task_id = $2`,
        [cid, t.id])).rows[0];
      if (!c) throw xato('Izoh topilmadi', 404);
      if (c.worker_id !== req.user.id) throw xato('Rasmni izoh yozgan odam qo\'shadi', 403);
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const f = (await client.query(
        `INSERT INTO task_files (task_id, comment_id, mime, size, data, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, comment_id, size`,
        [t.id, cid, mime, req.body.length, req.body, req.user.id])).rows[0];
      await client.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1`, [t.id]);
      //  ★ RASM TELEGRAMGA HAM (izoh: sql/tasks.sql). Kimga — matnli
      //  xabar bilan bir xil: izoh rasmi ijrochilar va ochgan odamga,
      //  mavzuning o'z rasmi ijrochilarga; yuklagan odamning o'ziga emas.
      //  Navbat id bo'yicha yuradi, ya'ni rasm o'z matnidan KEYIN keladi.
      const ijr = await ijrochiIds(client, t.id);
      const kimga = [...new Set(cid ? [...ijr, t.created_by] : ijr)]
        .filter((x) => x && x !== req.user.id);
      for (const w of kimga)
        await notify.queue({
          worker_id: w, module: 'tasks', kind: cid ? 'task_comment' : 'task_assigned',
          title: `📷 ${t.task_no}`,
          body: `${t.title}\n${req.user.name || ''}`, task_file_id: f.id }, client);
      await client.query('COMMIT');
      res.json(f);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally { client.release(); }
  }));

router.get('/files/:fid', wrap(async (req, res) => {
  const f = (await db.query(`SELECT mime, data FROM task_files WHERE id = $1`,
    [Number(req.params.fid)])).rows[0];
  if (!f) throw xato('Rasm topilmadi', 404);
  res.set('Content-Type', f.mime);
  res.set('Cache-Control', 'private, max-age=86400');
  res.send(f.data);
}));

//  Adashib qo'yilgan rasmni QO'YGAN odam yoki administrator olib tashlaydi.
router.delete('/files/:fid', wrap(async (req, res) => {
  const f = (await db.query(`SELECT id, created_by FROM task_files WHERE id = $1`,
    [Number(req.params.fid)])).rows[0];
  if (!f) throw xato('Rasm topilmadi', 404);
  if (!admin(req) && f.created_by !== req.user.id)
    throw xato('Rasmni qo\'ygan odam olib tashlaydi', 403);
  await db.query(`DELETE FROM task_files WHERE id = $1`, [f.id]);
  res.json({ ok: true });
}));

//  ═══════════════════════════════════════════════ KUNLIK ESLATMA
//
//  Kunlik jadvaldan chaqiriladi (`KUNLIK`, `erp/server.js`) — xabar
//  NAVBATGA qo'yiladi, yuborish alohida (tokensiz ham hech narsa
//  buzilmaydi). Qaytaradigan raqam — navbatga qo'yilgan xabarlar soni.
async function tasksYubor() {
  let n = 0;
  //  1. Muddatga 3 kun yoki kam qoldi — HAR IJROCHIGA, bir muddatga bir marta.
  const yaqin = (await db.query(
    `SELECT t.*, (t.due_on - CURRENT_DATE) AS qoldi FROM tasks t
      WHERE t.status IN ('new', 'doing', 'review')
        AND EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id)
        AND t.due_on BETWEEN CURRENT_DATE + 1 AND CURRENT_DATE + 3
        AND t.remind_for IS DISTINCT FROM t.due_on`)).rows;
  for (const t of yaqin) {
    for (const w of await ijrochiIds(db, t.id))
      if (await notify.queue({
        worker_id: w, module: 'tasks', kind: 'task_due3',
        title: `Muddatga ${t.qoldi} kun qoldi — ${t.task_no}`,
        body: `${t.title}\nMuddat: ${kunYoz(t.due_on)}` })) n++;
    await db.query(`UPDATE tasks SET remind_for = due_on WHERE id = $1`, [t.id]);
  }

  //  2. Muddat keldi (yoki o'tib ketgan, lekin hali aytilmagan) —
  //  OCHGAN odamga va «Vazifa nazorati» belgili rahbarlarga.
  const kelgan = (await db.query(
    `SELECT t.*, (SELECT string_agg(w.name, ', ' ORDER BY ta.pos)
                    FROM task_assignees ta JOIN workers w ON w.id = ta.worker_id
                   WHERE ta.task_id = t.id) AS assignee_name
       FROM tasks t
      WHERE t.status IN ('new', 'doing', 'review') AND t.due_on <= CURRENT_DATE
        AND t.due_sent_for IS DISTINCT FROM t.due_on`)).rows;
  if (kelgan.length) {
    const nazorat = (await db.query(
      `SELECT id FROM workers WHERE active AND task_watch`)).rows.map((r) => r.id);
    for (const t of kelgan) {
      const kim = t.assignee_name || 'ijrochi belgilanmagan';
      const kimga = [...new Set([t.created_by, ...nazorat])].filter(Boolean);
      for (const w of kimga)
        if (await notify.queue({
          worker_id: w, module: 'tasks', kind: 'task_due',
          title: `Muddat keldi — ${t.task_no}`,
          body: `Bugun ${kim} «${t.title}» ishini bajarishi kerak edi`
              + `${isoKun(t.due_on) < today() ? ` (muddat ${kunYoz(t.due_on)})` : ''}`
              + `. So'rang.` })) n++;
      await db.query(`UPDATE tasks SET due_sent_for = due_on WHERE id = $1`, [t.id]);
    }
  }
  return n;
}

module.exports = router;
module.exports.tasksYubor = tasksYubor;
