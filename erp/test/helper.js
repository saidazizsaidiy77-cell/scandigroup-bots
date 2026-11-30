// ============================================================================
//  SINOV MUHITI
//
//  Har ishga tushirishda toza baza quriladi va migratsiya o'tkaziladi —
//  testlar bir-biridan qolgan ma'lumotga tayanmasin.
//
//  Server haqiqiy holida ko'tariladi va so'rovlar HTTP orqali yuboriladi:
//  funksiyalarni to'g'ridan-to'g'ri chaqirish huquq tekshiruvini, body
//  o'qishni va yo'l tanlashni chetlab o'tardi — ya'ni aynan xato ko'p
//  bo'ladigan qatlamni sinamay qolardi.
// ============================================================================
const crypto = require('crypto');
const { Client } = require('pg');

//  PIN izi maxfiy kalit bilan hisoblanadi (izoh: `erp/pin.js`). Sinov
//  HAQIQIY yo'ldan yursin — zavodda kalit qo'yilgan bo'ladi, kalitsiz
//  yo'l esa faqat vaqtinchalik.
process.env.ERP_PIN_SECRET = process.env.ERP_PIN_SECRET || 'sinov-kaliti-0123456789';

const ADMIN_URL = process.env.TEST_ADMIN_URL
  || 'postgresql://postgres@127.0.0.1:5433/postgres';
const DB = process.env.TEST_DB || 'zelta_test';
const testUrl = () => ADMIN_URL.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`);

async function freshDatabase() {
  const admin = new Client({ connectionString: ADMIN_URL, ssl: false });
  await admin.connect();
  // Ochiq ulanishlar bo'lsa DROP kutib qoladi
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = $1 AND pid <> pg_backend_pid()`, [DB]);
  await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
  await admin.query(`CREATE DATABASE ${DB}`);
  await admin.end();

  process.env.DATABASE_URL = testUrl();
  process.env.PGSSL = 'off';
  const { migrate } = require('../migrate');
  await migrate({ quiet: true });

  //  ★ «KASSA MINUSGA TUSHMASIN» KALITI SINOVDA O'CHIRILADI, lekin
  //  avval O'QIB olinadi (`seedMinusCash`). Zavodda u YOQIQ tug'iladi
  //  — bu qoidaning o'zi va unga alohida test bor. Qolgan testlar esa
  //  boshqa narsani sinaydi: ularning kassasi bo'sh tug'iladi va har
  //  biriga boshlang'ich qoldiq kiritish o'nlab qatorni, ustiga
  //  qoldiq raqamiga tayanadigan tekshiruvlarni ham o'zgartirardi.
  //
  //  Qoidaning O'ZI o'z testlarida tekshiriladi: ular kalitni ataylab
  //  yoqib, keyin o'chiradi.
  const { db } = require('../db');
  module.exports.seedMinusCash = String((await db.query(
    `SELECT val FROM app_settings WHERE key = 'minus_cash'`)).rows[0]?.val || '')
    .trim() !== '';
  await db.query(`UPDATE app_settings SET val = '' WHERE key = 'minus_cash'`);
}

// Server va baza moduli DATABASE_URL ni o'qib bo'lgan bo'lishi kerak,
// shuning uchun ular bazadan KEYIN talab qilinadi.
async function startServer() {
  const express = require('express');
  const path = require('path');
  const auth = require('../auth');
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use(auth.authenticate);
  app.use('/api/auth', auth.router);
  app.use('/api', require('../modules/production'));
  app.use('/api/admin', require('../modules/admin'));
  app.use('/api/units', require('../modules/units'));
  app.use('/api/palitra', require('../modules/palitra'));
  app.use('/api/ishbay', require('../modules/ishbay'));
  app.use('/api/davalcha', require('../modules/davalcha'));
  app.use('/api/catalog', require('../modules/catalog'));
  app.use('/api/purchasing', require('../modules/purchasing'));
  app.use('/api/import', require('../modules/import'));
  app.use('/api/warehouse', require('../modules/warehouse'));
  app.use('/api/sales', require('../modules/sales'));
  app.use('/api/returns', require('../modules/returns'));
  app.use('/api/cash', require('../modules/cash'));
  app.use('/api/materials', require('../modules/materials'));
  app.use('/api/cost', require('../modules/cost'));
  app.use('/api/navbat', require('../modules/nav'));
  app.use('/api/tasks', require('../modules/tasks'));
  app.use('/api/payroll', require('../modules/payroll'));
  // Tizim tekshiruvi: hujjat, qoldiq va qarz bir xil raqamni aytadimi.
  app.use('/api/integrity', require('../modules/integrity'));
  app.use('/api/ai', require('../modules/tahlilchi').router);
  app.use('/api/kpi', require('../modules/kpi'));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// Xodim nomi bo'yicha sessiya ochadi — PIN orqali kirishni har testda
// takrorlamaslik uchun. Token bazada sha256 bilan saqlanadi.
async function sessionFor(name) {
  const { db } = require('../db');
  const token = crypto.randomBytes(24).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const { rows } = await db.query(
    `INSERT INTO sessions (token, worker_id, surface, expires_at)
     SELECT $1, id, 'web', NOW() + interval '1 day' FROM workers WHERE name = $2
     RETURNING worker_id`, [hash, name]);
  if (!rows[0]) throw new Error(`Xodim topilmadi: ${name}`);
  return token;
}

// So'rov yordamchisi: javob matnini ham qaytaradi, shunda xato xabari
// test natijasida ko'rinadi va nima bo'lganini topish uchun log kerak emas.
function api(base, token) {
  return async (method, path, body) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* CSV yoki bo'sh javob */ }
    return { status: r.status, body: json, text };
  };
}

const id = async (sql, params) =>
  (await require('../db').db.query(sql, params)).rows[0];

//  ★ FURNITURASIZ CHIQMAYDI (zavod qarori, 2026-11): sp, penal va kamodli
//  buyurtmani chiqaradigan testlar furniturani shu yerdan yozadi — qoidaning
//  o'zi `foyda-zarar: tannarx` testida tekshiriladi. To'g'ridan-to'g'ri
//  harakat yoziladi (qoldiq tekshiruvi kerak emas).
async function furnBer(orderId) {
  const { db } = require('../db');
  const { FURN_KERAK } = require('../modules/materials');
  let m = (await db.query(
    `SELECT id FROM materials WHERE name = 'Test furnitura'`)).rows[0];
  if (!m) m = (await db.query(`INSERT INTO materials (name, uom, category)
    VALUES ('Test furnitura', 'dona', 'FURN') RETURNING id`)).rows[0];
  await db.query(
    `INSERT INTO material_moves (material_id, qty, from_kind, to_kind, to_id, product_id)
     SELECT $2, 1, 'opening', 'order', k.order_id, k.product_id
       FROM (${FURN_KERAK}) k WHERE k.order_id = $1 AND NOT k.berildi`,
    [orderId, m.id]);
}

module.exports = { freshDatabase, startServer, sessionFor, api, id, testUrl, furnBer };
