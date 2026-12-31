-- Slice 29 (E4, E5), part 2: purchase orders and the goods receipt against an order.
-- The generated part follows prisma/schema/purchasing.prisma (and goods_receipt.order_id); the hand-written rules below it are the database's own guarantees (HIS38).

-- AlterTable
ALTER TABLE "goods_receipt" ADD COLUMN     "order_id" UUID;

-- CreateTable
CREATE TABLE "pharmacy_purchase_order" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(30) NOT NULL,
    "status" VARCHAR(15) NOT NULL DEFAULT 'WAITING',
    "vendor_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_date" DATE NOT NULL,
    "expected_date" DATE NOT NULL,
    "note" VARCHAR(300),
    "total_paise" BIGINT NOT NULL,
    "closed_reason" VARCHAR(200),
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_purchase_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_purchase_order_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "packs" INTEGER NOT NULL,
    "pack_size" INTEGER NOT NULL,
    "rate_pack_paise" BIGINT NOT NULL,
    "accepted_packs" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_purchase_order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_receipt_batch" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "receipt_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "batch_no" VARCHAR(30) NOT NULL,
    "expiry_date" DATE NOT NULL,
    "mrp_pack_paise" BIGINT NOT NULL,
    "accepted_packs" INTEGER NOT NULL,
    "damaged_packs" INTEGER NOT NULL,
    "excess_packs" INTEGER NOT NULL,
    "rejected_packs" INTEGER NOT NULL,
    "receipt_line_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_receipt_batch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_purchase_order_number_key" ON "pharmacy_purchase_order"("number");

-- CreateIndex
CREATE INDEX "pharmacy_purchase_order_status_expected_date_idx" ON "pharmacy_purchase_order"("status", "expected_date");

-- CreateIndex
CREATE INDEX "pharmacy_purchase_order_vendor_id_idx" ON "pharmacy_purchase_order"("vendor_id");

-- CreateIndex
CREATE INDEX "pharmacy_purchase_order_created_at_idx" ON "pharmacy_purchase_order"("created_at");

-- CreateIndex
CREATE INDEX "pharmacy_purchase_order_line_item_id_idx" ON "pharmacy_purchase_order_line"("item_id");

-- CreateIndex
CREATE INDEX "pharmacy_purchase_order_line_contract_id_idx" ON "pharmacy_purchase_order_line"("contract_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_purchase_order_line_order_id_item_id_key" ON "pharmacy_purchase_order_line"("order_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_receipt_batch_receipt_line_id_key" ON "pharmacy_receipt_batch"("receipt_line_id");

-- CreateIndex
CREATE INDEX "pharmacy_receipt_batch_order_line_id_idx" ON "pharmacy_receipt_batch"("order_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_receipt_batch_receipt_id_order_line_id_batch_no_key" ON "pharmacy_receipt_batch"("receipt_id", "order_line_id", "batch_no");

-- CreateIndex
CREATE INDEX "goods_receipt_order_id_idx" ON "goods_receipt"("order_id");

-- AddForeignKey
ALTER TABLE "goods_receipt" ADD CONSTRAINT "goods_receipt_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "pharmacy_purchase_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_purchase_order" ADD CONSTRAINT "pharmacy_purchase_order_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_purchase_order" ADD CONSTRAINT "pharmacy_purchase_order_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_purchase_order_line" ADD CONSTRAINT "pharmacy_purchase_order_line_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "pharmacy_purchase_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_purchase_order_line" ADD CONSTRAINT "pharmacy_purchase_order_line_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_purchase_order_line" ADD CONSTRAINT "pharmacy_purchase_order_line_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "pharmacy_rate_contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_receipt_batch" ADD CONSTRAINT "pharmacy_receipt_batch_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_receipt_batch" ADD CONSTRAINT "pharmacy_receipt_batch_order_line_id_fkey" FOREIGN KEY ("order_line_id") REFERENCES "pharmacy_purchase_order_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_receipt_batch" ADD CONSTRAINT "pharmacy_receipt_batch_receipt_line_id_fkey" FOREIGN KEY ("receipt_line_id") REFERENCES "goods_receipt_line"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written
-- =====================================================================
-- ---- Shapes. Packs count packs (an order, a receipt batch); stock quantities elsewhere are units.
ALTER TABLE pharmacy_purchase_order
  ADD CONSTRAINT pharmacy_purchase_order_shape CHECK (
    number ~ '^PO/[0-9]{4}-[0-9]{2}/[0-9]{6,}$' AND status IN ('WAITING', 'APPROVED', 'PARTLY_RECEIVED', 'RECEIVED', 'REJECTED', 'CANCELLED', 'SHORT_CLOSED')
    AND total_paise BETWEEN 1 AND 10000000000 AND version >= 0 AND expected_date >= order_date
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 300))
    AND ((status IN ('CANCELLED', 'SHORT_CLOSED')) = (closed_reason IS NOT NULL))
    AND (closed_reason IS NULL OR (his_is_clean_text(closed_reason) AND char_length(btrim(closed_reason)) BETWEEN 3 AND 200)));
ALTER TABLE pharmacy_purchase_order_line
  ADD CONSTRAINT pharmacy_purchase_order_line_shape CHECK (
    packs BETWEEN 1 AND 100000 AND pack_size BETWEEN 1 AND 10000 AND rate_pack_paise BETWEEN 1 AND 100000000 AND accepted_packs BETWEEN 0 AND packs);
ALTER TABLE pharmacy_receipt_batch
  ADD CONSTRAINT pharmacy_receipt_batch_shape CHECK (
    batch_no ~ '^[A-Z0-9][A-Z0-9/._-]{0,29}$' AND mrp_pack_paise BETWEEN 1 AND 5000000
    AND accepted_packs BETWEEN 0 AND 100000 AND damaged_packs BETWEEN 0 AND 100000 AND excess_packs BETWEEN 0 AND 100000 AND rejected_packs BETWEEN 0 AND 100000
    AND accepted_packs + damaged_packs + excess_packs + rejected_packs > 0
    AND (accepted_packs = 0 OR rejected_packs = 0)
    AND ((accepted_packs > 0) = (receipt_line_id IS NOT NULL)));

-- ---- Audit and grants. Nothing is deleted. An order changes only its status, version, reason and decision time; a line only the packs accepted so far.
SELECT his_enable_audit('pharmacy_purchase_order', 'full');
SELECT his_enable_audit('pharmacy_purchase_order_line', 'full');
SELECT his_enable_audit('pharmacy_receipt_batch', 'full');
REVOKE ALL ON pharmacy_purchase_order, pharmacy_purchase_order_line, pharmacy_receipt_batch FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON pharmacy_purchase_order, pharmacy_purchase_order_line, pharmacy_receipt_batch TO his_app;
GRANT UPDATE (status, version, closed_reason, decided_at) ON pharmacy_purchase_order TO his_app;
GRANT UPDATE (accepted_packs) ON pharmacy_purchase_order_line TO his_app;

-- ---- A purchase order (HIS38). Born WAITING for approval (it IS the request), by a holder of pharmacy.purchase.create, for the main store and an active vendor, dated today (the hospital date the server read, which midnight may have just moved on).
-- It moves only: WAITING to APPROVED or REJECTED as its approval request says (HIS37 limits the approver in the approval_request trigger), WAITING to CANCELLED when the request
-- was withdrawn, APPROVED to CANCELLED while nothing was accepted, APPROVED or PARTLY_RECEIVED to PARTLY_RECEIVED or RECEIVED in the transaction of a receipt against it (the status
-- says whether anything is still due), PARTLY_RECEIVED to SHORT_CLOSED. A cancel and a short-close carry a reason.
CREATE FUNCTION pharmacy_purchase_order_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  accepted bigint;
  due boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'WAITING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL OR NEW.closed_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new purchase order waits for approval' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT public.records_user_holds(uid, 'pharmacy.purchase.create') THEN
      RAISE EXCEPTION 'a purchase order is raised by the purchase officer' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active AND s.kind = 'MAIN') THEN
      RAISE EXCEPTION 'a purchase order is delivered to the main store' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.vendor v WHERE v.id = NEW.vendor_id AND v.active) THEN
      RAISE EXCEPTION 'a purchase order is to an active vendor' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.order_date NOT BETWEEN public.hospital_today() - 1 AND public.hospital_today() THEN
      RAISE EXCEPTION 'a purchase order is dated today (or yesterday, for one raised across midnight)' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'closed_reason', 'decided_at', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'closed_reason', 'decided_at', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a purchase order changes only its status' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a purchase order moves its version by one' USING ERRCODE = 'HIS38';
  END IF;
  SELECT coalesce(sum(l.accepted_packs), 0), coalesce(bool_or(l.accepted_packs < l.packs), false) INTO accepted, due
    FROM public.pharmacy_purchase_order_line l WHERE l.order_id = NEW.id;
  IF OLD.status = 'WAITING' AND NEW.status IN ('APPROVED', 'REJECTED') THEN
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'pharmacy.purchase_order' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a purchase order is decided as its approval request says' USING ERRCODE = 'HIS38';
    END IF;
    NEW.decided_at := now();
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'CANCELLED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'pharmacy.purchase_order' AND a.subject_id = NEW.id AND a.status::text = 'WITHDRAWN') THEN
      RAISE EXCEPTION 'a waiting purchase order is cancelled by withdrawing its request' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF OLD.status = 'APPROVED' AND NEW.status = 'CANCELLED' THEN
    IF accepted <> 0 OR NOT public.records_user_holds(uid, 'pharmacy.purchase.create') THEN
      RAISE EXCEPTION 'an order is cancelled by the purchase officer before anything is received' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF OLD.status IN ('APPROVED', 'PARTLY_RECEIVED') AND NEW.status IN ('PARTLY_RECEIVED', 'RECEIVED') THEN
    IF accepted = 0 OR (NEW.status = 'RECEIVED') = due OR NOT EXISTS (SELECT 1 FROM public.goods_receipt r WHERE r.order_id = NEW.id AND r.received_at = now()) THEN
      RAISE EXCEPTION 'an order is received in the transaction of a receipt, as the packs accepted say' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF OLD.status = 'PARTLY_RECEIVED' AND NEW.status = 'SHORT_CLOSED' THEN
    IF NOT (public.records_user_holds(uid, 'pharmacy.purchase.create') OR public.records_user_holds(uid, 'pharmacy.purchase.approve')) THEN
      RAISE EXCEPTION 'an order is short-closed by the purchase officer or the materials manager' USING ERRCODE = 'HIS38';
    END IF;
  ELSE
    RAISE EXCEPTION 'a purchase order cannot move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_purchase_order_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_purchase_order_guard BEFORE INSERT OR UPDATE ON pharmacy_purchase_order FOR EACH ROW EXECUTE FUNCTION pharmacy_purchase_order_guard();

-- An order has at least one line and its total is the sum of its lines (checked when the transaction commits, so the lines may be written after the header).
CREATE FUNCTION pharmacy_purchase_order_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  n int;
  total numeric;
BEGIN
  SELECT count(*), coalesce(sum(l.packs::numeric * l.rate_pack_paise), 0) INTO n, total FROM public.pharmacy_purchase_order_line l WHERE l.order_id = NEW.id;
  IF n = 0 OR total <> NEW.total_paise THEN
    RAISE EXCEPTION 'an order has lines, and its total is the sum of packs times rate' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_purchase_order_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_purchase_order_complete AFTER INSERT ON pharmacy_purchase_order
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_purchase_order_complete();

-- ---- A purchase order line (HIS38): written only with its own order (WAITING), for an active item, with the pack size and rate of the vendor's contract valid on the order date;
-- never edited, except accepted_packs, which rises only while the order is open for receipt (the batches of the receipt say by how much, see the complete trigger).
CREATE FUNCTION pharmacy_purchase_order_line_guard() RETURNS trigger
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
    IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.active) THEN
      RAISE EXCEPTION 'an order line is for an active item' USING ERRCODE = 'HIS38';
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
REVOKE ALL ON FUNCTION pharmacy_purchase_order_line_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_purchase_order_line_guard BEFORE INSERT OR UPDATE ON pharmacy_purchase_order_line FOR EACH ROW EXECUTE FUNCTION pharmacy_purchase_order_line_guard();

-- The packs a line has accepted are exactly those its receipt batches accepted (and never above the packs ordered: the CHECK of the line). Two receipts racing for the last packs
-- both raise accepted_packs: the second waits on the row, then fails that CHECK.
CREATE FUNCTION pharmacy_order_line_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.accepted_packs <> (SELECT coalesce(sum(b.accepted_packs), 0) FROM public.pharmacy_receipt_batch b WHERE b.order_line_id = NEW.id) THEN
    RAISE EXCEPTION 'the packs an order line has accepted are those of its receipt batches' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_order_line_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_order_line_complete AFTER INSERT OR UPDATE ON pharmacy_purchase_order_line
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_order_line_complete();

CREATE FUNCTION pharmacy_receipt_batch_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT l.accepted_packs FROM public.pharmacy_purchase_order_line l WHERE l.id = NEW.order_line_id)
     <> (SELECT coalesce(sum(b.accepted_packs), 0) FROM public.pharmacy_receipt_batch b WHERE b.order_line_id = NEW.order_line_id) THEN
    RAISE EXCEPTION 'the packs an order line has accepted are those of its receipt batches' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_receipt_batch_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_receipt_batch_complete AFTER INSERT ON pharmacy_receipt_batch
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_receipt_batch_complete();

-- ---- A receipt batch (HIS38): insert-only, in the transaction of its receipt, against an order open for receipt, for one of that order's lines. A batch expiring within 90 days
-- of today is rejected (nothing accepted), any other is never rejected. Accepted packs are stocked: the goods receipt line of the batch, in the item's own batch, with the order
-- line's pack size and cost, holds accepted packs x pack size units. Damaged, excess and rejected packs are recorded and never stocked.
CREATE FUNCTION pharmacy_receipt_batch_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  l record;
  g record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a receipt batch never changes' USING ERRCODE = 'HIS38';
  END IF;
  SELECT x.order_id, x.received_at INTO r FROM public.goods_receipt x WHERE x.id = NEW.receipt_id;
  SELECT y.order_id, y.item_id, y.pack_size, y.rate_pack_paise, o.status INTO l
    FROM public.pharmacy_purchase_order_line y JOIN public.pharmacy_purchase_order o ON o.id = y.order_id WHERE y.id = NEW.order_line_id;
  IF r.order_id IS NULL OR l.order_id IS NULL OR r.order_id <> l.order_id OR r.received_at <> now() OR l.status NOT IN ('APPROVED', 'PARTLY_RECEIVED') THEN
    RAISE EXCEPTION 'a receipt batch is of a line of the order its receipt is against, while that order is open' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.expiry_date <= public.hospital_today() + 90 THEN
    IF NEW.accepted_packs <> 0 THEN
      RAISE EXCEPTION 'a batch expiring within 90 days is rejected, not accepted' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF NEW.rejected_packs <> 0 THEN
    RAISE EXCEPTION 'only a batch expiring within 90 days is rejected' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.accepted_packs > 0 THEN
    SELECT k.receipt_id, k.item_id, k.quantity, k.pack_size, k.mrp_pack_paise, k.cost_pack_paise, b.batch_no, b.expiry_date INTO g
      FROM public.goods_receipt_line k JOIN public.drug_batch b ON b.id = k.batch_id WHERE k.id = NEW.receipt_line_id;
    IF NOT FOUND OR g.receipt_id <> NEW.receipt_id OR g.item_id <> l.item_id OR g.pack_size <> l.pack_size OR g.cost_pack_paise <> l.rate_pack_paise
       OR g.mrp_pack_paise <> NEW.mrp_pack_paise OR g.batch_no <> NEW.batch_no OR g.expiry_date <> NEW.expiry_date
       OR g.quantity::bigint <> NEW.accepted_packs::bigint * l.pack_size THEN
      RAISE EXCEPTION 'accepted packs are stocked: accepted packs x pack size units, at the order''s pack size and cost, in the batch entered' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_receipt_batch_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_receipt_batch_guard BEFORE INSERT OR UPDATE ON pharmacy_receipt_batch FOR EACH ROW EXECUTE FUNCTION pharmacy_receipt_batch_guard();

-- ---- goods_receipt_guard (latest definition: 20261216171000) plus HIS38: a receipt into the main store names an order (an approved or partly received one of that vendor and store);
-- the transit store takes no receipt; a receipt without an order is the direct receipt into the OPD pharmacy or the OT store.
CREATE OR REPLACE FUNCTION goods_receipt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  sk public.pharmacy_store_kind;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a goods receipt never changes' USING ERRCODE = 'HIS17';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active)
     OR NOT EXISTS (SELECT 1 FROM public.vendor v WHERE v.id = NEW.vendor_id AND v.active) THEN
    RAISE EXCEPTION 'a goods receipt is into an active store from an active vendor' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.invoice_date > public.hospital_today() THEN
    RAISE EXCEPTION 'an invoice is not dated in the future' USING ERRCODE = 'HIS17';
  END IF;
  SELECT s.kind INTO sk FROM public.pharmacy_store s WHERE s.id = NEW.store_id;
  IF NEW.order_id IS NULL THEN
    IF sk IN ('MAIN', 'TRANSIT') THEN
      RAISE EXCEPTION 'a receipt into the main store names an order, and the transit store takes no receipt' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF sk <> 'MAIN' OR NOT EXISTS (SELECT 1 FROM public.pharmacy_purchase_order o
                                      WHERE o.id = NEW.order_id AND o.vendor_id = NEW.vendor_id AND o.store_id = NEW.store_id AND o.status IN ('APPROVED', 'PARTLY_RECEIVED')) THEN
    RAISE EXCEPTION 'a receipt against an order is into the main store, from the order''s vendor, while the order is open' USING ERRCODE = 'HIS38';
  END IF;
  NEW.received_at := now();
  RETURN NEW;
END $$;

-- goods_receipt_complete (latest definition: 20261216171000): a receipt against an order may hold only damaged, excess or rejected packs (no stock line), as long as it records its batches.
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
  END IF;
  RETURN NULL;
END $$;
