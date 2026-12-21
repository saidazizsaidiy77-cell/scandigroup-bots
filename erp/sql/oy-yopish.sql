-- ═══════════════════════════════════════════════ OY YOPISH
--
--  ★ HISOBOT TOPSHIRILDI — RAQAM O'ZGARMAYDI (zavod qarori, 2026-12).
--  Foyda-zarar rahbarga topshiriladi, keyin qaralsa raqam boshqa edi.
--  Sababi IKKITA va ikkalasi ham yopiladi:
--    1. kimdir eski sana bilan yozadi, tuzatadi yoki bekor qiladi —
--       yozuv QULFLANADI (triggerlar: sql/oy-qulf.sql);
--    2. hech kim eski sanaga tegmasa ham tannarx siljiydi: material
--       narxi — O'RTACHA kirim narxi, ertangi kirim uni o'zgartiradi —
--       hisobotning o'zi SURATGA olinadi (`pl_yopiq`, `cogs_yopiq`,
--       `closed_months.kapital`).
--
--  Qulf BITTA CHEGARA: yopilgan eng oxirgi oy va undan oldingi HAMMA
--  narsa. Shuning uchun `month` — «shu oygacha», har qator bitta yopish.
CREATE TABLE IF NOT EXISTS closed_months (
  month     DATE PRIMARY KEY CHECK (month = date_trunc('month', month)::date),
  closed_by INT REFERENCES workers(id),
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  --  Sof aylanma kapital surati: { rows: [...], turkum: [...] }
  kapital   JSONB
);

--  Suratlar — `v_pl_month` va `v_cogs_lines` ning AYNAN ustunlari.
CREATE TABLE IF NOT EXISTS pl_yopiq (
  pl_month DATE NOT NULL, kind TEXT, group_code TEXT, group_name TEXT, group_sort INT,
  item_id INT, item_name TEXT, amount_usd NUMERIC(16,2), ops INT, item_sort INT);
CREATE INDEX IF NOT EXISTS pl_yopiq_idx ON pl_yopiq (pl_month);
CREATE TABLE IF NOT EXISTS cogs_yopiq (
  pl_month DATE NOT NULL, product_id INT, conveyor_no TEXT, qty NUMERIC,
  amount NUMERIC, manba TEXT, sarf_narx NUMERIC);
CREATE INDEX IF NOT EXISTS cogs_yopiq_idx ON cogs_yopiq (pl_month);

--  Oxirgi yopiq KUN (yopilgan oy bo'lmasa — NULL).
CREATE OR REPLACE FUNCTION yopiq_kun() RETURNS DATE LANGUAGE sql STABLE AS $$
  SELECT (MAX(month) + INTERVAL '1 month' - INTERVAL '1 day')::date FROM closed_months $$;
CREATE OR REPLACE FUNCTION oy_yopiq(d DATE) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COALESCE(d <= yopiq_kun(), false) $$;
