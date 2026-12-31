-- CreateEnum
CREATE TYPE "fac_waste_category" AS ENUM ('YELLOW', 'RED', 'WHITE', 'BLUE');

-- CreateTable
CREATE TABLE "fac_waste_operator" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "authorisation_no" VARCHAR(60) NOT NULL,
    "authorised_until" DATE NOT NULL,
    "phone" VARCHAR(24),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_waste_operator_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_waste_handover" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(20) NOT NULL,
    "operator_id" UUID NOT NULL,
    "handover_date" DATE NOT NULL,
    "handed_over_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handed_over_by_id" UUID NOT NULL,
    "vehicle_no" VARCHAR(20) NOT NULL,
    "collector_name" VARCHAR(80) NOT NULL,
    "manifest_no" VARCHAR(60),
    "operator_grams" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_waste_handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_waste_handover_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "handover_id" UUID NOT NULL,
    "category" "fac_waste_category" NOT NULL,
    "bags" INTEGER NOT NULL,
    "grams" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_waste_handover_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_waste_entry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "unit_id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "category" "fac_waste_category" NOT NULL,
    "bags" INTEGER NOT NULL,
    "grams" INTEGER NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_id" UUID NOT NULL,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(300),
    "replaces_id" UUID,
    "handover_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_waste_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fac_waste_left_out" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "handover_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_waste_left_out_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fac_waste_handover_number_key" ON "fac_waste_handover"("number");

-- CreateIndex
CREATE INDEX "fac_waste_handover_operator_id_idx" ON "fac_waste_handover"("operator_id");

-- CreateIndex
CREATE INDEX "fac_waste_handover_handover_date_idx" ON "fac_waste_handover"("handover_date");

-- CreateIndex
CREATE UNIQUE INDEX "fac_waste_handover_line_handover_id_category_key" ON "fac_waste_handover_line"("handover_id", "category");

-- CreateIndex
CREATE UNIQUE INDEX "fac_waste_entry_replaces_id_key" ON "fac_waste_entry"("replaces_id");

-- CreateIndex
CREATE INDEX "fac_waste_entry_unit_id_entry_date_idx" ON "fac_waste_entry"("unit_id", "entry_date");

-- CreateIndex
CREATE INDEX "fac_waste_entry_handover_id_idx" ON "fac_waste_entry"("handover_id");

-- CreateIndex
CREATE UNIQUE INDEX "fac_waste_left_out_handover_id_entry_id_key" ON "fac_waste_left_out"("handover_id", "entry_id");

-- AddForeignKey
ALTER TABLE "fac_waste_handover" ADD CONSTRAINT "fac_waste_handover_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "fac_waste_operator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_handover" ADD CONSTRAINT "fac_waste_handover_handed_over_by_id_fkey" FOREIGN KEY ("handed_over_by_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_handover_line" ADD CONSTRAINT "fac_waste_handover_line_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "fac_waste_handover"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_entry" ADD CONSTRAINT "fac_waste_entry_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_entry" ADD CONSTRAINT "fac_waste_entry_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_entry" ADD CONSTRAINT "fac_waste_entry_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_entry" ADD CONSTRAINT "fac_waste_entry_replaces_id_fkey" FOREIGN KEY ("replaces_id") REFERENCES "fac_waste_entry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_entry" ADD CONSTRAINT "fac_waste_entry_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "fac_waste_handover"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_left_out" ADD CONSTRAINT "fac_waste_left_out_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "fac_waste_handover"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fac_waste_left_out" ADD CONSTRAINT "fac_waste_left_out_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "fac_waste_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===================================================================================================================================================
-- Hand-written part (slice 33, backend 2: biomedical waste, spec E3 and E7). The rules mirror shared/src/facilities-compliance-rules.js.
-- ===================================================================================================================================================

-- 1. CHECKs. Weights are whole grams (an entry weighs 1 g to 200 kg, FB7), bags 1 to 999; the number is BMW-<financial year>-<6 or more digits>.
ALTER TABLE fac_waste_operator
  ADD CONSTRAINT fac_waste_operator_shape CHECK (
    char_length(btrim(name)) >= 3 AND char_length(btrim(authorisation_no)) >= 3 AND version >= 0
    AND (phone IS NULL OR phone ~ '^\+?[0-9][0-9 -]{5,18}[0-9]$'));
-- One authorisation number once, ignoring case and outer spaces (a repeat is a duplicate).
CREATE UNIQUE INDEX fac_waste_operator_authorisation_no_key ON fac_waste_operator (lower(btrim(authorisation_no)));

ALTER TABLE fac_waste_handover
  ADD CONSTRAINT fac_waste_handover_shape CHECK (
    number ~ '^BMW-[0-9]{4}-[0-9]{6,}$'
    AND char_length(btrim(vehicle_no)) >= 4 AND char_length(btrim(collector_name)) >= 2
    AND (manifest_no IS NULL OR char_length(btrim(manifest_no)) >= 3)
    AND (operator_grams IS NULL OR operator_grams >= 1));

ALTER TABLE fac_waste_handover_line
  ADD CONSTRAINT fac_waste_handover_line_shape CHECK (bags >= 1 AND grams >= 1);

ALTER TABLE fac_waste_entry
  ADD CONSTRAINT fac_waste_entry_shape CHECK (
    bags BETWEEN 1 AND 999 AND grams BETWEEN 1 AND 200000
    AND (replaces_id IS NULL OR replaces_id <> id)
    AND ((voided_at IS NULL AND voided_by_id IS NULL AND void_reason IS NULL)
      OR (voided_at IS NOT NULL AND voided_by_id IS NOT NULL AND char_length(btrim(void_reason)) BETWEEN 5 AND 300))
    AND NOT (handover_id IS NOT NULL AND voided_at IS NOT NULL));

ALTER TABLE fac_waste_left_out
  ADD CONSTRAINT fac_waste_left_out_shape CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300);

-- 2. Audit and privileges. No DELETE anywhere; only the columns that move can be updated.
SELECT his_enable_audit('fac_waste_operator', 'full');
SELECT his_enable_audit('fac_waste_handover', 'full');
SELECT his_enable_audit('fac_waste_handover_line', 'full');
SELECT his_enable_audit('fac_waste_entry', 'full');
SELECT his_enable_audit('fac_waste_left_out', 'full');
GRANT SELECT, INSERT ON fac_waste_operator, fac_waste_handover, fac_waste_handover_line, fac_waste_entry, fac_waste_left_out TO his_app;
GRANT UPDATE (name, authorisation_no, authorised_until, phone, active, version) ON fac_waste_operator TO his_app;
GRANT UPDATE (operator_grams) ON fac_waste_handover TO his_app;
GRANT UPDATE (voided_at, voided_by_id, void_reason, handover_id) ON fac_waste_entry TO his_app;
GRANT SELECT ON fac_waste_operator, fac_waste_handover, fac_waste_handover_line, fac_waste_entry, fac_waste_left_out TO his_report;

-- 3. The operator guard (HIS41): added active and new; every change bumps the version by one; never deleted.
CREATE FUNCTION fac_waste_operator_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a waste operator is made inactive, never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NOT NEW.active THEN RAISE EXCEPTION 'a waste operator is added active and new' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'the identity of a waste operator never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a waste operator change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_waste_operator_guard() FROM PUBLIC;
CREATE TRIGGER fac_waste_operator_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_waste_operator FOR EACH ROW EXECUTE FUNCTION fac_waste_operator_guard();

-- 4. The handover guard (HIS41). Insert: by the signed-in person, now, on today's hospital date, to an ACTIVE operator whose authorisation is valid on that date (valid-until is inclusive), with no
-- operator weight yet. Update: only the operator's weight, added once. Never deleted.
CREATE FUNCTION fac_waste_handover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  op RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a waste handover is never deleted' USING ERRCODE = 'HIS41'; END IF;
  IF TG_OP = 'INSERT' THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.handed_over_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a handover is made by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.handed_over_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a handover is made now, never in the future or the past' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.handover_date IS DISTINCT FROM public.hospital_today() THEN RAISE EXCEPTION 'a handover is dated today' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.operator_grams IS NOT NULL THEN RAISE EXCEPTION 'the operator weight is added after the handover' USING ERRCODE = 'HIS41'; END IF;
    SELECT o.active, o.authorised_until INTO op FROM public.fac_waste_operator o WHERE o.id = NEW.operator_id;
    IF NOT FOUND OR NOT op.active THEN RAISE EXCEPTION 'a handover goes to an active operator' USING ERRCODE = 'HIS41'; END IF;
    IF op.authorised_until < NEW.handover_date THEN RAISE EXCEPTION 'the operator authorisation has ended' USING ERRCODE = 'HIS41'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.number IS DISTINCT FROM OLD.number OR NEW.operator_id IS DISTINCT FROM OLD.operator_id OR NEW.handover_date IS DISTINCT FROM OLD.handover_date
     OR NEW.handed_over_at IS DISTINCT FROM OLD.handed_over_at OR NEW.handed_over_by_id IS DISTINCT FROM OLD.handed_over_by_id OR NEW.vehicle_no IS DISTINCT FROM OLD.vehicle_no
     OR NEW.collector_name IS DISTINCT FROM OLD.collector_name OR NEW.manifest_no IS DISTINCT FROM OLD.manifest_no OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a handover never changes except the operator weight added once' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.operator_grams IS NOT NULL OR NEW.operator_grams IS NULL THEN RAISE EXCEPTION 'the operator weight is added once' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_waste_handover_guard() FROM PUBLIC;
CREATE TRIGGER fac_waste_handover_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_waste_handover FOR EACH ROW EXECUTE FUNCTION fac_waste_handover_guard();

-- 5. The line and left-out guards (HIS41): written only with their handover (in the transaction that made it), never changed or deleted.
CREATE FUNCTION fac_waste_handover_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a handover line never changes' USING ERRCODE = 'HIS41'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fac_waste_handover h WHERE h.id = NEW.handover_id AND h.handed_over_at = now()) THEN
    RAISE EXCEPTION 'lines are written with their handover' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_waste_handover_line_guard() FROM PUBLIC;
CREATE TRIGGER fac_waste_handover_line_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_waste_handover_line FOR EACH ROW EXECUTE FUNCTION fac_waste_handover_line_guard();

CREATE FUNCTION fac_waste_left_out_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'an entry left out of a handover never changes' USING ERRCODE = 'HIS41'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fac_waste_handover h WHERE h.id = NEW.handover_id AND h.handed_over_at = now()) THEN
    RAISE EXCEPTION 'an entry is left out with its handover' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_waste_left_out_guard() FROM PUBLIC;
CREATE TRIGGER fac_waste_left_out_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_waste_left_out FOR EACH ROW EXECUTE FUNCTION fac_waste_left_out_guard();

-- 6. The entry guard (HIS41).
--   Insert: recorded by the signed-in person, now; not voided, not handed over; the date is today or yesterday (the 10:00 cut of yesterday is the service's rule: the database knows only the day),
--           or, for the corrected entry that replaces a voided one, the date of that entry (same unit and date, the original already voided and not handed over).
--   Update: what was recorded never changes. A voided or handed-over entry never changes. A waiting entry is either voided once (by the signed-in person, now, with a reason) or handed over once
--           (to a handover made in this transaction, and only if it was recorded before the handover started).
CREATE FUNCTION fac_waste_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  orig RECORD;
  h_at timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a waste entry is never deleted' USING ERRCODE = 'HIS41'; END IF;
  actor := public.his_user_staff_id(public.his_current_user_id());
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.recorded_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an entry is recorded by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.recorded_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an entry is recorded now' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.voided_at IS NOT NULL OR NEW.handover_id IS NOT NULL THEN RAISE EXCEPTION 'an entry is recorded waiting' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.entry_date > public.hospital_today() THEN RAISE EXCEPTION 'an entry is not dated in the future' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.replaces_id IS NULL THEN
      IF NEW.entry_date < public.hospital_today() - 1 THEN RAISE EXCEPTION 'an entry is dated today or yesterday' USING ERRCODE = 'HIS41'; END IF;
    ELSE
      SELECT e.unit_id, e.entry_date, e.voided_at, e.handover_id INTO orig FROM public.fac_waste_entry e WHERE e.id = NEW.replaces_id;
      IF NOT FOUND OR orig.voided_at IS NULL OR orig.handover_id IS NOT NULL OR orig.unit_id IS DISTINCT FROM NEW.unit_id OR orig.entry_date IS DISTINCT FROM NEW.entry_date THEN
        RAISE EXCEPTION 'a corrected entry replaces a voided one of the same unit and date' USING ERRCODE = 'HIS41';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.unit_id IS DISTINCT FROM OLD.unit_id OR NEW.entry_date IS DISTINCT FROM OLD.entry_date OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.bags IS DISTINCT FROM OLD.bags OR NEW.grams IS DISTINCT FROM OLD.grams OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at OR NEW.recorded_by_id IS DISTINCT FROM OLD.recorded_by_id
     OR NEW.replaces_id IS DISTINCT FROM OLD.replaces_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'what an entry recorded never changes' USING ERRCODE = 'HIS41';
  END IF;
  IF OLD.voided_at IS NOT NULL THEN RAISE EXCEPTION 'a voided entry never changes' USING ERRCODE = 'HIS41'; END IF;
  IF OLD.handover_id IS NOT NULL THEN RAISE EXCEPTION 'a handed-over entry never changes' USING ERRCODE = 'HIS41'; END IF;
  IF NEW.voided_at IS NOT NULL THEN
    IF NEW.handover_id IS NOT NULL THEN RAISE EXCEPTION 'an entry is voided or handed over, not both' USING ERRCODE = 'HIS41'; END IF;
    IF actor IS NULL OR NEW.voided_by_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an entry is voided by the signed-in person' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.voided_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an entry is voided now' USING ERRCODE = 'HIS41'; END IF;
  ELSIF NEW.handover_id IS NOT NULL THEN
    IF NEW.voided_by_id IS NOT NULL OR NEW.void_reason IS NOT NULL THEN RAISE EXCEPTION 'a handed-over entry is not voided' USING ERRCODE = 'HIS41'; END IF;
    SELECT h.handed_over_at INTO h_at FROM public.fac_waste_handover h WHERE h.id = NEW.handover_id;
    IF NOT FOUND OR h_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'an entry is handed over in the transaction that makes the handover' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.recorded_at > h_at THEN RAISE EXCEPTION 'a handover takes only entries recorded before it started' USING ERRCODE = 'HIS41'; END IF;
  ELSE
    RAISE EXCEPTION 'an entry changes only by being voided or handed over' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_waste_entry_guard() FROM PUBLIC;
CREATE TRIGGER fac_waste_entry_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_waste_entry FOR EACH ROW EXECUTE FUNCTION fac_waste_entry_guard();

-- 7. The deferred checks (HIS41, at commit): a handover has at least one entry, and its lines are exactly the sums (bags and grams) of the entries it took, one line per category present.
-- The same test runs from the handover, from a line and from an entry that is handed over; each trigger has its own function (the search-path and privilege checks are per trigger function).
CREATE FUNCTION fac_waste_handover_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fac_waste_entry e WHERE e.handover_id = NEW.id)
     OR EXISTS (
       SELECT 1
         FROM (SELECT category, sum(bags) AS bags, sum(grams) AS grams FROM public.fac_waste_entry WHERE handover_id = NEW.id GROUP BY category) e
         FULL JOIN (SELECT category, bags, grams FROM public.fac_waste_handover_line WHERE handover_id = NEW.id) l USING (category)
        WHERE e.bags IS DISTINCT FROM l.bags OR e.grams IS DISTINCT FROM l.grams) THEN
    RAISE EXCEPTION 'a handover has entries and its lines equal the sums of the entries it took' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fac_waste_handover_balanced() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER fac_waste_handover_balanced AFTER INSERT ON fac_waste_handover DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fac_waste_handover_balanced();

CREATE FUNCTION fac_waste_line_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fac_waste_entry e WHERE e.handover_id = NEW.handover_id)
     OR EXISTS (
       SELECT 1
         FROM (SELECT category, sum(bags) AS bags, sum(grams) AS grams FROM public.fac_waste_entry WHERE handover_id = NEW.handover_id GROUP BY category) e
         FULL JOIN (SELECT category, bags, grams FROM public.fac_waste_handover_line WHERE handover_id = NEW.handover_id) l USING (category)
        WHERE e.bags IS DISTINCT FROM l.bags OR e.grams IS DISTINCT FROM l.grams) THEN
    RAISE EXCEPTION 'a handover has entries and its lines equal the sums of the entries it took' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fac_waste_line_balanced() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER fac_waste_line_balanced AFTER INSERT ON fac_waste_handover_line DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fac_waste_line_balanced();

CREATE FUNCTION fac_waste_entry_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.handover_id IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fac_waste_entry e WHERE e.handover_id = NEW.handover_id)
     OR EXISTS (
       SELECT 1
         FROM (SELECT category, sum(bags) AS bags, sum(grams) AS grams FROM public.fac_waste_entry WHERE handover_id = NEW.handover_id GROUP BY category) e
         FULL JOIN (SELECT category, bags, grams FROM public.fac_waste_handover_line WHERE handover_id = NEW.handover_id) l USING (category)
        WHERE e.bags IS DISTINCT FROM l.bags OR e.grams IS DISTINCT FROM l.grams) THEN
    RAISE EXCEPTION 'a handover has entries and its lines equal the sums of the entries it took' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fac_waste_entry_balanced() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER fac_waste_entry_balanced AFTER UPDATE OF handover_id ON fac_waste_entry DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fac_waste_entry_balanced();
