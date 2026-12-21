-- ═══════════════════════════════════════ YOPILGAN OYNING QULFI
--
--  ★ QULF BAZADA, har sahifada emas (izoh: sql/oy-yopish.sql). Sana
--  yozadigan yo'l o'ttizdan ortiq; tekshiruv har biriga qo'yilsa ertaga
--  qo'shilgani unutilardi. Trigger esa hammasini ushlaydi.
--
--  Bugungi ish TO'SILMAYDI: noyabrda boshlangan konver dekabrda
--  bo'linadi, omborga kiradi, chiqadi — ular bugungi sana bilan.
--
--  Migratsiya o'tadi (`erp.migratsiya`, izoh: migrate.js): u eski
--  qatorga tegsa va yiqilsa sayt umuman ko'tarilmasdi.
CREATE OR REPLACE FUNCTION oy_tekshir(d DATE, nima TEXT DEFAULT 'sanasi') RETURNS VOID
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('erp.migratsiya', true) = '1' OR NOT oy_yopiq(d) THEN RETURN; END IF;
  RAISE EXCEPTION USING ERRCODE = 'OYYOP', MESSAGE = format(
    '%s oyi yopilgan — %s %s bilan yozib, tuzatib yoki bekor qilib bo''lmaydi. '
    'Hisobot topshirilgan: bugungi sana bilan yozing yoki administrator oyni qayta ochsin.',
    to_char(d, 'MM.YYYY'), to_char(d, 'DD.MM.YYYY'), nima);
END $$;

--  Umumiy qulf. ARGV: [0] sana ustunlari, [1] raqamga tegadigan
--  ustunlar, [2] qaysi `status` hisobga kiradi (bo'sh — hammasi).
--  Hisobga tegmaydigan ustun (izoh, bog'lanish) o'zgarsa — mumkin.
CREATE OR REPLACE FUNCTION oy_qulf() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  o JSONB := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  n JSONB := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  sana TEXT[] := string_to_array(TG_ARGV[0], ',');
  hol  TEXT[] := string_to_array(NULLIF(TG_ARGV[2], ''), ',');
  k TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT EXISTS (SELECT 1 FROM unnest(sana || string_to_array(TG_ARGV[1], ',')
                                        || ARRAY['status']) c
                    WHERE o->>c IS DISTINCT FROM n->>c) THEN RETURN NULL; END IF;
  END IF;
  FOREACH k IN ARRAY sana LOOP
    IF o IS NOT NULL AND (hol IS NULL OR o->>'status' = ANY(hol)) THEN
      PERFORM oy_tekshir((o->>k)::date, CASE k WHEN 'pl_month' THEN 'hisobot oyi' ELSE 'sanasi' END);
    END IF;
    IF n IS NOT NULL AND (hol IS NULL OR n->>'status' = ANY(hol)) THEN
      PERFORM oy_tekshir((n->>k)::date, CASE k WHEN 'pl_month' THEN 'hisobot oyi' ELSE 'sanasi' END);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

--  Boshlang'ich qoldiq/qarz: ARGV[0] — sana ustuni, qolgani — raqamlar.
--  Sanasiz qarz hisobotda «eng boshidan» sanaladi (1900).
CREATE OR REPLACE FUNCTION oy_qulf_bosh() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  o JSONB := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}' END;
  n JSONB := to_jsonb(NEW);
  farq BOOLEAN := false; ob BOOLEAN := false; nb BOOLEAN := false; i INT;
BEGIN
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    farq := farq OR COALESCE((o->>TG_ARGV[i])::numeric, 0) <> COALESCE((n->>TG_ARGV[i])::numeric, 0);
    ob := ob OR COALESCE((o->>TG_ARGV[i])::numeric, 0) <> 0;
    nb := nb OR COALESCE((n->>TG_ARGV[i])::numeric, 0) <> 0;
  END LOOP;
  IF NOT farq AND NOT ((ob OR nb) AND o->>TG_ARGV[0] IS DISTINCT FROM n->>TG_ARGV[0]) THEN
    RETURN NULL; END IF;
  IF ob THEN PERFORM oy_tekshir(COALESCE((o->>TG_ARGV[0])::date, '1900-01-01'), 'boshlang''ich qoldig''i'); END IF;
  IF nb THEN PERFORM oy_tekshir(COALESCE((n->>TG_ARGV[0])::date, '1900-01-01'), 'boshlang''ich qoldig''i'); END IF;
  RETURN NULL;
END $$;

--  ★ KONVER. Chiqib ketgani — hujjat: soni, narxi, mijozi qulflanadi.
--  Chiqmagani esa bugungi ish: faqat eski sana QO'YIB bo'lmaydi.
--  Bo'lak ajralganda (`clonePart`) yangi qator eski sanani ko'chiradi —
--  u yangi yozuv emas: o'sha raqamda o'sha sanali qator bor.
CREATE OR REPLACE FUNCTION oy_qulf_konver() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'shipped' THEN PERFORM oy_tekshir(OLD.ship_on, 'chiqish sanasi'); END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'cancelled' AND oy_yopiq(LEAST(NEW.started_on, NEW.fg_on,
         CASE WHEN NEW.status = 'shipped' THEN NEW.ship_on END)) THEN
      IF oy_yopiq(NEW.started_on) AND NOT EXISTS (SELECT 1 FROM production_units u
           WHERE u.conveyor_no = NEW.conveyor_no AND u.id <> NEW.id
             AND u.started_on = NEW.started_on) THEN
        PERFORM oy_tekshir(NEW.started_on, 'boshlanish sanasi'); END IF;
      IF oy_yopiq(NEW.fg_on) AND NOT EXISTS (SELECT 1 FROM production_units u
           WHERE u.conveyor_no = NEW.conveyor_no AND u.id <> NEW.id
             AND u.fg_on = NEW.fg_on) THEN
        PERFORM oy_tekshir(NEW.fg_on, 'omborga kirgan sanasi'); END IF;
      IF NEW.status = 'shipped' THEN PERFORM oy_tekshir(NEW.ship_on, 'chiqish sanasi'); END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF (OLD.status = 'shipped' OR NEW.status = 'shipped')
     AND (OLD.status, OLD.ship_on, OLD.qty, OLD.unit_price, OLD.product_id,
          OLD.customer_id, OLD.buy_price)
         IS DISTINCT FROM
         (NEW.status, NEW.ship_on, NEW.qty, NEW.unit_price, NEW.product_id,
          NEW.customer_id, NEW.buy_price) THEN
    IF OLD.status = 'shipped' THEN PERFORM oy_tekshir(OLD.ship_on, 'chiqish sanasi'); END IF;
    IF NEW.status = 'shipped' THEN PERFORM oy_tekshir(NEW.ship_on, 'chiqish sanasi'); END IF;
  END IF;
  IF NEW.started_on IS DISTINCT FROM OLD.started_on THEN
    PERFORM oy_tekshir(NEW.started_on, 'boshlanish sanasi'); END IF;
  IF NEW.fg_on IS DISTINCT FROM OLD.fg_on THEN
    PERFORM oy_tekshir(NEW.fg_on, 'omborga kirgan sanasi'); END IF;
  RETURN NULL;
END $$;

--  ★ YOPILGAN OYDA CHIQQAN KONVERGA BUGUN SARF YOZILMAYDI. Tannarx
--  mahsulot CHIQQAN oyga tushadi, u esa muzlagan: sarf na o'sha oyda, na
--  bu oyda ko'rinardi — material jimgina yo'qolardi.
CREATE OR REPLACE FUNCTION oy_qulf_sarf() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE r material_moves; d DATE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.status, OLD.qty, OLD.material_id, OLD.price_usd)
       IS NOT DISTINCT FROM (NEW.status, NEW.qty, NEW.material_id, NEW.price_usd) THEN
      RETURN NULL; END IF;
  END IF;
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  IF TG_OP <> 'UPDATE' AND r.status <> 'ok' THEN RETURN NULL; END IF;
  IF r.to_kind = 'unit' THEN
    SELECT ship_on INTO d FROM production_units WHERE id = r.to_id AND status = 'shipped';
  ELSIF r.to_kind = 'order' THEN
    SELECT shipped_on INTO d FROM orders WHERE id = r.to_id AND status = 'shipped';
  END IF;
  PERFORM oy_tekshir(d, 'chiqish sanasi');
  RETURN NULL;
END $$;

DO $$
DECLARE t TEXT[];
BEGIN
  FOREACH t SLICE 1 IN ARRAY ARRAY[
    ['cash_ops', 'op_date,pl_month', 'from_kind,from_id,to_kind,to_id,currency,amount,rate,to_currency,to_amount,expense_item_id,staff_id', 'ok,pending'],
    --  `to_id` YO'Q: bo'laklar birlashganda sarf tirik qatorga ko'chadi
    ['material_moves', 'moved_on', 'qty,material_id,from_kind,from_id,to_kind,ccy,rate,price,price_usd', 'ok'],
    ['piece_work', 'work_date', 'qty,rate,worker_id,section_id', ''],
    ['unit_moves', 'moved_on', '', ''],
    ['cust_returns', 'ret_on', 'customer_id', 'accepted'],
    ['mat_sales', 'doc_on', 'customer_id,amount_usd,cost_usd', 'ok'],
    ['mat_receipts', 'doc_on', 'supplier_id,warehouse_id,ccy,rate', 'ok'],
    ['mat_returns', 'doc_on', 'supplier_id,warehouse_id,ccy,rate', 'ok'],
    ['fg_receipts', 'doc_on', 'supplier_id,warehouse_id,ccy,rate', 'ok'],
    ['orders', 'shipped_on', 'customer_id', 'shipped'],
    ['payroll_accruals', 'month', 'amount,currency,worker_id', '']
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS oy_qulf ON %I', t[1]);
    EXECUTE format('CREATE TRIGGER oy_qulf AFTER INSERT OR UPDATE OR DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION oy_qulf(%L, %L, %L)', t[1], t[2], t[3], t[4]);
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS oy_qulf ON warehouse_moves;
--  Yo'ldagi ko'chirish keyingi oyda qabul qilinadi — faqat yangi yozuv.
CREATE TRIGGER oy_qulf AFTER INSERT ON warehouse_moves
  FOR EACH ROW EXECUTE FUNCTION oy_qulf('moved_on', '', '');
DROP TRIGGER IF EXISTS oy_qulf ON production_units;
CREATE TRIGGER oy_qulf AFTER INSERT OR UPDATE OR DELETE ON production_units
  FOR EACH ROW EXECUTE FUNCTION oy_qulf_konver();
DROP TRIGGER IF EXISTS oy_qulf_sarf ON material_moves;
CREATE TRIGGER oy_qulf_sarf AFTER INSERT OR UPDATE OR DELETE ON material_moves
  FOR EACH ROW EXECUTE FUNCTION oy_qulf_sarf();

DROP TRIGGER IF EXISTS oy_qulf ON customers;
CREATE TRIGGER oy_qulf AFTER INSERT OR UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION oy_qulf_bosh('opening_debt_on', 'opening_debt');
DROP TRIGGER IF EXISTS oy_qulf ON suppliers;
CREATE TRIGGER oy_qulf AFTER INSERT OR UPDATE ON suppliers
  FOR EACH ROW EXECUTE FUNCTION oy_qulf_bosh('opening_debt_on', 'opening_debt');
DROP TRIGGER IF EXISTS oy_qulf ON cash_accounts;
CREATE TRIGGER oy_qulf AFTER INSERT OR UPDATE ON cash_accounts
  FOR EACH ROW EXECUTE FUNCTION oy_qulf_bosh('opening_on', 'opening_uzs', 'opening_usd', 'opening_rate');
DROP TRIGGER IF EXISTS oy_qulf ON workers;
CREATE TRIGGER oy_qulf AFTER INSERT OR UPDATE ON workers
  FOR EACH ROW EXECUTE FUNCTION oy_qulf_bosh('opening_on', 'opening_uzs', 'opening_usd', 'opening_rate');
