--  ★ TAHLILCHI AI (zavod qarori, 2026-11; `modules/tahlilchi.js`).
--  Telegram'da savolga javob beradi va har kuni ertalab tahliliy xulosa
--  yozadi. Ma'lumotni SAYT bilan bir xil API dan, SO'RAGAN XODIMNING
--  huquqi va doirasi bilan o'qiydi — ikkinchi qoida yozilmaydi.
--
--  Kimga ochiq — XODIMDA (4-qoida), standarti `false`: har javob pul
--  turadi (Claude API) va kimga berilishini zavod hal qiladi.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS ai_access BOOLEAN NOT NULL DEFAULT false;

--  Har savol va javob — narx va «nima so'radi» degan savolga javob.
CREATE TABLE IF NOT EXISTS ai_log (
  id          BIGSERIAL PRIMARY KEY,
  worker_id   INT REFERENCES workers(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL DEFAULT 'chat',      -- chat | daily
  question    TEXT,
  answer      TEXT,
  tools       TEXT[],
  input_tokens  INT,
  output_tokens INT,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_log_worker ON ai_log (worker_id, created_at DESC);

--  ★ XARAJAT HIMOYASI (zavod qarori, 2026-12). Har savol pul turadi —
--  bitta xodim kuniga 100 ta savol bersa ham hech narsa to'xtatmasdi.
--  Chegara XODIMDA (4-qoida): direktorga ko'proq, menejerga kamroq.
--  Faqat suhbat sanaladi; ertalabki xulosa chegaraga kirmaydi.
ALTER TABLE workers ADD COLUMN IF NOT EXISTS ai_limit INT NOT NULL DEFAULT 20;
DO $$ BEGIN
  ALTER TABLE workers ADD CONSTRAINT workers_ai_limit_chk CHECK (ai_limit BETWEEN 1 AND 500);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

--  Narx hisobi uchun: qaysi model javob berdi va keshdan qancha o'qildi
--  (keshdan o'qilgan token oddiysidan 20 barobar arzon).
ALTER TABLE ai_log ADD COLUMN IF NOT EXISTS model        TEXT;
ALTER TABLE ai_log ADD COLUMN IF NOT EXISTS cache_read   INT NOT NULL DEFAULT 0;
ALTER TABLE ai_log ADD COLUMN IF NOT EXISTS cache_write  INT NOT NULL DEFAULT 0;
