-- Slice 29 review fixes (HIS37, HIS38). One physical difference is adjusted once; a counted figure a submit has named as different is frozen; the stores documents are complete in the database.

-- ST-M1: one count at a time per store, while its adjustment waits too (a second count would take its system quantity from a ledger that does not yet carry the first adjustment).
DROP INDEX "pharmacy_stock_count_one_open";
CREATE UNIQUE INDEX "pharmacy_stock_count_one_open" ON "pharmacy_stock_count"("store_id") WHERE ((status)::text = ANY (ARRAY['OPEN'::text, 'SUBMITTED'::text]));

-- ST-M2: a submit that names a line as different from the system quantity freezes its counted figure (the counter cannot try figures until the difference disappears).
ALTER TABLE "pharmacy_count_line" ADD COLUMN "revealed_at" TIMESTAMPTZ(6);
GRANT UPDATE (revealed_at) ON pharmacy_count_line TO his_app;
CREATE OR REPLACE FUNCTION pharmacy_count_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  c record;
BEGIN
  SELECT x.status, x.store_id, x.item_kind, x.version, x.created_at INTO c FROM public.pharmacy_stock_count x WHERE x.id = NEW.count_id;
  IF NOT FOUND OR c.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a count line is of an open count' USING ERRCODE = 'HIS38';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF c.created_at <> now() OR NEW.counted_units IS NOT NULL OR NEW.reason IS NOT NULL OR NEW.revealed_at IS NOT NULL THEN
      RAISE EXCEPTION 'count lines are written with their count, not yet counted' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_balance s JOIN public.drug_batch b ON b.id = s.batch_id JOIN public.drug_item i ON i.id = b.item_id
                    WHERE s.store_id = c.store_id AND s.batch_id = NEW.batch_id AND (c.item_kind IS NULL OR i.kind::text = c.item_kind)) THEN
      RAISE EXCEPTION 'a count line is a batch the store has a balance row for' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['counted_units', 'counted_at', 'system_units', 'reason', 'note', 'revealed_at', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['counted_units', 'counted_at', 'system_units', 'reason', 'note', 'revealed_at', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a count line changes only its count and its reason' USING ERRCODE = 'HIS38';
  END IF;
  IF OLD.revealed_at IS NOT NULL AND (NEW.counted_units IS DISTINCT FROM OLD.counted_units OR NEW.counted_at IS DISTINCT FROM OLD.counted_at) THEN
    RAISE EXCEPTION 'a counted figure that a submit named as different is not changed: only its reason is added' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.revealed_at IS DISTINCT FROM OLD.revealed_at AND (OLD.revealed_at IS NOT NULL OR NEW.revealed_at IS NULL OR OLD.counted_units IS NULL) THEN
    RAISE EXCEPTION 'a counted line is marked as revealed once' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.counted_units IS DISTINCT FROM OLD.counted_units OR NEW.counted_at IS DISTINCT FROM OLD.counted_at THEN
    IF NEW.counted_units IS NULL THEN
      RAISE EXCEPTION 'a counted line stays counted' USING ERRCODE = 'HIS38';
    END IF;
    NEW.counted_at := clock_timestamp();
    SELECT coalesce(sum(k.quantity), 0) INTO NEW.system_units FROM public.stock_ledger k WHERE k.store_id = c.store_id AND k.batch_id = NEW.batch_id;
  ELSIF NEW.system_units IS DISTINCT FROM OLD.system_units THEN
    RAISE EXCEPTION 'the system quantity of a count line is set when it is counted' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.reason IS NOT NULL AND NEW.counted_units IS NULL THEN
    RAISE EXCEPTION 'a reason is for a counted line' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;

-- ST-M3: a receipt against an order stocks only what its receipt batches accepted.
CREATE OR REPLACE FUNCTION goods_receipt_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'goods_receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.goods_receipt_line l WHERE l.receipt_id = NEW.id)
       AND NOT (NEW.order_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.pharmacy_receipt_batch b WHERE b.receipt_id = NEW.id)) THEN
      RAISE EXCEPTION 'a goods receipt has at least one line' USING ERRCODE = 'HIS17';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.stock_ledger k JOIN public.goods_receipt r ON r.id = NEW.receipt_id
                    WHERE k.reason = 'RECEIPT' AND k.source_id = NEW.id AND k.batch_id = NEW.batch_id
                      AND k.quantity = NEW.quantity AND k.store_id = r.store_id) THEN
      RAISE EXCEPTION 'a receipt line puts its quantity into stock, in the transaction that writes it' USING ERRCODE = 'HIS17';
    END IF;
    IF EXISTS (SELECT 1 FROM public.goods_receipt r WHERE r.id = NEW.receipt_id AND r.order_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM public.pharmacy_receipt_batch b WHERE b.receipt_line_id = NEW.id) THEN
      RAISE EXCEPTION 'a stock line of a receipt against an order is a batch the receipt accepted' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  RETURN NULL;
END $$;

-- ST-M4: the amount an order's approval limit is checked against is the order's own total.
CREATE OR REPLACE FUNCTION pharmacy_purchase_order_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  n int;
  total numeric;
BEGIN
  SELECT count(*), coalesce(sum(l.packs::numeric * l.rate_pack_paise), 0) INTO n, total FROM public.pharmacy_purchase_order_line l WHERE l.order_id = NEW.id;
  IF n = 0 OR total <> NEW.total_paise THEN
    RAISE EXCEPTION 'an order has lines, and its total is the sum of packs times rate' USING ERRCODE = 'HIS38';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_limited_amount a WHERE a.kind = 'pharmacy.purchase_order' AND a.subject_id = NEW.id AND a.amount_paise = NEW.total_paise) THEN
    RAISE EXCEPTION 'an order is checked against its own total' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;

-- ST-M7: the order line guard holds the non-formulary rule the indent line guard holds.
CREATE OR REPLACE FUNCTION pharmacy_purchase_order_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o record;
BEGIN
  SELECT x.vendor_id, x.status, x.version, x.order_date, x.created_at INTO o FROM public.pharmacy_purchase_order x WHERE x.id = NEW.order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an order line is of an existing order' USING ERRCODE = 'HIS38';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF o.status <> 'WAITING' OR o.version <> 0 OR o.created_at <> now() OR NEW.accepted_packs <> 0 THEN
      RAISE EXCEPTION 'order lines are written with their order, before anything is received' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.active
                    AND (i.kind <> 'DRUG' OR i.in_formulary
                         OR EXISTS (SELECT 1 FROM public.pharmacy_non_formulary_use n WHERE n.item_id = i.id AND n.status = 'APPROVED'
                                     AND (n.decided_at AT TIME ZONE 'Asia/Kolkata')::date + 30 >= public.hospital_today()))) THEN
      RAISE EXCEPTION 'an order line is for an active item (a non-formulary medicine needs an approved use)' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_rate_contract c
                    WHERE c.id = NEW.contract_id AND c.vendor_id = o.vendor_id AND c.item_id = NEW.item_id AND c.pack_size = NEW.pack_size AND c.rate_pack_paise = NEW.rate_pack_paise
                      AND c.valid_from <= o.order_date AND (c.valid_to IS NULL OR c.valid_to >= o.order_date)) THEN
      RAISE EXCEPTION 'an order line takes its pack size and rate from the vendor''s contract on the order date' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['accepted_packs', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['accepted_packs', 'updated_at', 'updated_by_id'])
     OR NEW.accepted_packs <= OLD.accepted_packs OR o.status NOT IN ('APPROVED', 'PARTLY_RECEIVED') THEN
    RAISE EXCEPTION 'an order line changes only by accepting more packs while the order is open for receipt' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;

-- ST-M6: an approved adjustment has the ADJUSTMENT movement of each of its lines (store, batch and signed units), checked when the transaction commits.
CREATE FUNCTION pharmacy_stock_adjustment_moved() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'APPROVED' AND EXISTS (
       SELECT 1 FROM public.pharmacy_adjustment_line l
        WHERE l.adjustment_id = NEW.id
          AND NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'ADJUSTMENT' AND k.source_id = l.id AND k.batch_id = l.batch_id AND k.store_id = NEW.store_id AND k.quantity = l.difference_units)) THEN
    RAISE EXCEPTION 'an approved adjustment has moved the stock of every one of its lines' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_stock_adjustment_moved() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_stock_adjustment_moved AFTER UPDATE ON pharmacy_stock_adjustment DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_stock_adjustment_moved();

-- ST-P3: the person who issued a transfer never receives it.
CREATE OR REPLACE FUNCTION pharmacy_issue_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  ind record;
  store_id uuid;
  store_unit uuid;
  unfinished int;
  short boolean;
  want_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT x.unit_id, x.status INTO ind FROM public.pharmacy_indent x WHERE x.id = NEW.indent_id;
    IF NOT FOUND OR ind.status NOT IN ('SUBMITTED', 'PARTLY_ISSUED') OR NEW.to_unit_id <> ind.unit_id THEN
      RAISE EXCEPTION 'an issue is against an open indent, to its unit' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT public.records_user_holds(uid, 'pharmacy.issue') THEN
      RAISE EXCEPTION 'an issue is made by the store keeper' USING ERRCODE = 'HIS38';
    END IF;
    SELECT s.id INTO store_id FROM public.pharmacy_store s WHERE s.unit_id = NEW.to_unit_id AND s.active AND s.kind IN ('PHARMACY', 'OT');
    want_status := CASE WHEN store_id IS NULL THEN 'ISSUED' ELSE 'IN_TRANSIT' END;
    IF NEW.to_store_id IS DISTINCT FROM store_id OR NEW.status <> want_status
       OR NEW.version <> 0 OR NEW.short_reason IS NOT NULL OR NEW.received_at IS NOT NULL THEN
      RAISE EXCEPTION 'an issue to a store is in transit to it; to any other unit it waits for the unit to acknowledge' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store m WHERE m.kind = 'MAIN' AND m.active) THEN
      RAISE EXCEPTION 'issues are made from the main store' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'short_reason', 'received_at', 'received_by_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'short_reason', 'received_at', 'received_by_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'an issue changes only when the unit acknowledges it or the store receives it' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.version <> OLD.version + 1 OR NOT ((OLD.status = 'ISSUED' AND NEW.status = 'ACKNOWLEDGED') OR (OLD.status = 'IN_TRANSIT' AND NEW.status = 'RECEIVED')) THEN
    RAISE EXCEPTION 'an issue moves from issued to acknowledged, or from in transit to received, once' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.status = 'ACKNOWLEDGED' THEN
    IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.indent.create', NEW.to_unit_id) THEN
      RAISE EXCEPTION 'an issue is acknowledged by someone whose grant covers the unit' USING ERRCODE = 'HIS38';
    END IF;
  ELSE
    IF uid = OLD.created_by_id THEN
      RAISE EXCEPTION 'a transfer is received by someone other than the person who issued it' USING ERRCODE = 'HIS38';
    END IF;
    SELECT s.unit_id INTO store_unit FROM public.pharmacy_store s WHERE s.id = NEW.to_store_id;
    IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.count.do', store_unit) THEN
      RAISE EXCEPTION 'a transfer is received by someone whose grant covers the receiving store''s unit' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  SELECT count(*) FILTER (WHERE r.received_units IS NULL), coalesce(bool_or(r.received_units < r.units), false) INTO unfinished, short FROM public.pharmacy_issue_row r WHERE r.issue_id = NEW.id;
  IF unfinished > 0 THEN
    RAISE EXCEPTION 'every row of an issue says how many units were received' USING ERRCODE = 'HIS38';
  END IF;
  IF short AND NEW.short_reason IS NULL THEN
    RAISE EXCEPTION 'receiving less than was issued needs a reason' USING ERRCODE = 'HIS38';
  END IF;
  IF NOT short AND NEW.short_reason IS NOT NULL THEN
    RAISE EXCEPTION 'a reason is for a shortfall' USING ERRCODE = 'HIS38';
  END IF;
  NEW.received_at := now();
  NEW.received_by_id := uid;
  RETURN NEW;
END $$;

-- ST-P2: the unit-scoped stores permissions leave the roles that must be granted hospital-wide for their own work (a hospital-wide grant covers every unit). The new role unit_stores,
-- granted per unit, carries them (the seed creates it).
DELETE FROM role_permission rp USING role r
 WHERE rp.role_id = r.id AND r.code IN ('pharmacist', 'lab_technician', 'radiographer', 'emergency_nurse')
   AND rp.permission IN ('pharmacy.indent.create', 'pharmacy.indent.read', 'pharmacy.count.do');
