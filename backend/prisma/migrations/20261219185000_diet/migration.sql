-- CreateTable
CREATE TABLE "ip_diet_order" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "diet_type" VARCHAR(16) NOT NULL,
    "modifiers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "food_preference" VARCHAR(8),
    "food_allergies" VARCHAR(200),
    "fluid_limit_ml" INTEGER,
    "energy_kcal" INTEGER,
    "protein_g" INTEGER,
    "instructions" VARCHAR(300),
    "nbm_reason" VARCHAR(100),
    "nbm_until" TIMESTAMPTZ(6),
    "status" VARCHAR(10) NOT NULL DEFAULT 'ACTIVE',
    "ordered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ordered_by_staff_id" UUID NOT NULL,
    "ordered_by_role" VARCHAR(12) NOT NULL,
    "replaced_by_id" UUID,
    "superseded_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_diet_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_kitchen_ack" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "acked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acked_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_kitchen_ack_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ip_diet_order_replaced_by_id_key" ON "ip_diet_order"("replaced_by_id");

-- CreateIndex
CREATE INDEX "ip_diet_order_admission_id_ordered_at_idx" ON "ip_diet_order"("admission_id", "ordered_at");

-- CreateIndex
CREATE INDEX "ip_diet_order_patient_id_idx" ON "ip_diet_order"("patient_id");

-- CreateIndex
CREATE INDEX "ip_kitchen_ack_acked_at_idx" ON "ip_kitchen_ack"("acked_at");

-- AddForeignKey
ALTER TABLE "ip_diet_order" ADD CONSTRAINT "ip_diet_order_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_diet_order" ADD CONSTRAINT "ip_diet_order_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_diet_order" ADD CONSTRAINT "ip_diet_order_ordered_by_staff_id_fkey" FOREIGN KEY ("ordered_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_diet_order" ADD CONSTRAINT "ip_diet_order_replaced_by_id_fkey" FOREIGN KEY ("replaced_by_id") REFERENCES "ip_diet_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_kitchen_ack" ADD CONSTRAINT "ip_kitchen_ack_acked_by_staff_id_fkey" FOREIGN KEY ("acked_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- =====================================================================
-- Hand-written (slice 21, H6, H10 and H11): diet orders and the kitchen's acknowledgement. The database repeats the rules the API checks
-- (HIS29): one ACTIVE order per admission, orders frozen once written except the move to SUPERSEDED, nil by mouth needs a reason and takes
-- no modifiers, the numeric ranges, and an order only by a nurse of the unit (or a dietician) for a patient IN_WARD in a bed. A change is
-- written as: the active order moves to SUPERSEDED, the new order is inserted, then the old one names its successor (replaced_by_id, once).
-- =====================================================================

CREATE FUNCTION ip_diet_modifiers_ok(m text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT m IS NOT NULL
     AND m <@ ARRAY['DIABETIC', 'LOW_SALT', 'LOW_FAT', 'RENAL', 'HIGH_PROTEIN', 'SOFT_BLAND']::text[]
     AND cardinality(m) = (SELECT count(DISTINCT x) FROM unnest(m) AS x)
$$;

ALTER TABLE ip_diet_order
  ADD CONSTRAINT ip_diet_order_shape CHECK (
    diet_type IN ('NORMAL', 'SOFT', 'SEMI_SOLID', 'FULL_LIQUID', 'CLEAR_LIQUID', 'TUBE_FEED', 'NIL_BY_MOUTH')
    AND status IN ('ACTIVE', 'SUPERSEDED') AND ordered_by_role IN ('WARD_NURSE', 'DIETICIAN') AND version >= 0
    AND ip_diet_modifiers_ok(modifiers)
    AND (food_preference IS NULL OR food_preference IN ('VEG', 'EGG', 'NON_VEG', 'JAIN'))
    AND (food_allergies IS NULL OR (his_is_clean_text(food_allergies) AND char_length(food_allergies) BETWEEN 1 AND 200))
    AND (instructions IS NULL OR (his_is_clean_text(instructions) AND char_length(instructions) BETWEEN 1 AND 300))
    AND (nbm_reason IS NULL OR (his_is_clean_text(nbm_reason) AND char_length(nbm_reason) BETWEEN 1 AND 100))
    AND (fluid_limit_ml IS NULL OR fluid_limit_ml BETWEEN 100 AND 5000)
    AND (energy_kcal IS NULL OR energy_kcal BETWEEN 500 AND 5000)
    AND (protein_g IS NULL OR protein_g BETWEEN 10 AND 300)
    -- Nil by mouth: a reason, no modifiers, preference or fluid limit, an end at most 72 hours ahead. Any other diet carries none of it.
    AND CASE WHEN diet_type = 'NIL_BY_MOUTH'
          THEN nbm_reason IS NOT NULL AND cardinality(modifiers) = 0 AND food_preference IS NULL AND fluid_limit_ml IS NULL
               AND (nbm_until IS NULL OR (nbm_until > ordered_at AND nbm_until <= ordered_at + interval '72 hours'))
          ELSE nbm_reason IS NULL AND nbm_until IS NULL
        END
    -- ACTIVE: not superseded and not replaced. SUPERSEDED: has its time, and later names the order that replaced it.
    AND (status = 'SUPERSEDED') = (superseded_at IS NOT NULL)
    AND (status = 'SUPERSEDED' OR replaced_by_id IS NULL)
    AND (replaced_by_id IS NULL OR replaced_by_id <> id));

-- One ACTIVE order per admission: a concurrent first order loses on this index.
CREATE UNIQUE INDEX ip_diet_order_one_active ON ip_diet_order (admission_id) WHERE status = 'ACTIVE';

-- INSERT: an ACTIVE order, version 0, by the signed-in staff member (who is its orderer; the time is stamped here), for an admission IN_WARD in
-- a bed of a unit where they hold inpatient.diet.order (a DIETICIAN order needs the hospital-wide grant), for the admission's patient.
-- UPDATE: only the supersede move (ACTIVE -> SUPERSEDED, by someone who may order for the unit) and then, once, the name of the successor.
CREATE FUNCTION ip_diet_order_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
  succ record;
  free_cols text[] := ARRAY['status', 'replaced_by_id', 'superseded_at', 'version', 'updated_at', 'updated_by_id'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a diet order is never deleted' USING ERRCODE = 'HIS29';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a diet order is written by a signed-in member of staff' USING ERRCODE = 'HIS29';
  END IF;
  SELECT a.status::text AS status, a.patient_id, b.unit_id INTO adm
    FROM public.admission a
    LEFT JOIN public.bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
    LEFT JOIN public.bed b ON b.id = st.bed_id
   WHERE a.id = COALESCE(NEW.admission_id, OLD.admission_id);
  IF TG_OP = 'INSERT' THEN
    IF NOT FOUND OR adm.status <> 'IN_WARD' OR adm.unit_id IS NULL THEN
      RAISE EXCEPTION 'a diet order is for a patient in a bed of a ward' USING ERRCODE = 'HIS29';
    END IF;
    IF adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a diet order is for its admission''s patient' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 OR NEW.replaced_by_id IS NOT NULL OR NEW.superseded_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new diet order is active, version 0 and replaced by nothing' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.ordered_by_staff_id <> acting THEN
      RAISE EXCEPTION 'a diet order is written by the signed-in member of staff' USING ERRCODE = 'HIS29';
    END IF;
    IF NOT public.ipd_unit_may(adm.unit_id, uid, 'inpatient.diet.order') THEN
      RAISE EXCEPTION 'a diet is ordered by a nurse of the ward or a dietician' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.ordered_by_role = 'DIETICIAN' AND NOT public.ipd_unit_may(NULL, uid, 'inpatient.diet.order') THEN
      RAISE EXCEPTION 'a dietician order needs the hospital-wide permission' USING ERRCODE = 'HIS29';
    END IF;
    NEW.ordered_at := now();
    RETURN NEW;
  END IF;
  -- UPDATE
  IF (to_jsonb(NEW) - free_cols) IS DISTINCT FROM (to_jsonb(OLD) - free_cols) THEN
    RAISE EXCEPTION 'a diet order is frozen once written: it is only superseded' USING ERRCODE = 'HIS29';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a diet order moves its version by one' USING ERRCODE = 'HIS29';
  END IF;
  IF OLD.status = 'ACTIVE' AND NEW.status = 'SUPERSEDED' AND NEW.replaced_by_id IS NULL THEN
    IF adm.unit_id IS NULL OR NOT public.ipd_unit_may(adm.unit_id, uid, 'inpatient.diet.order') THEN
      RAISE EXCEPTION 'a diet is changed by a nurse of the ward or a dietician' USING ERRCODE = 'HIS29';
    END IF;
    NEW.superseded_at := now();
  ELSIF OLD.status = 'SUPERSEDED' AND NEW.status = 'SUPERSEDED' AND OLD.replaced_by_id IS NULL AND NEW.replaced_by_id IS NOT NULL
        AND NEW.superseded_at IS NOT DISTINCT FROM OLD.superseded_at THEN
    SELECT x.admission_id, x.ordered_by_staff_id, x.ordered_at INTO succ FROM public.ip_diet_order x WHERE x.id = NEW.replaced_by_id;
    IF NOT FOUND OR succ.admission_id <> OLD.admission_id OR succ.ordered_by_staff_id <> acting OR succ.ordered_at < OLD.ordered_at THEN
      RAISE EXCEPTION 'an order is replaced by a later order of the same admission, written by the same member of staff' USING ERRCODE = 'HIS29';
    END IF;
  ELSE
    RAISE EXCEPTION 'a diet order only moves ACTIVE to SUPERSEDED, then names the order that replaced it' USING ERRCODE = 'HIS29';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ip_diet_order_guard BEFORE INSERT OR UPDATE OR DELETE ON ip_diet_order FOR EACH ROW EXECUTE FUNCTION ip_diet_order_guard();
REVOKE ALL ON FUNCTION ip_diet_order_guard() FROM PUBLIC;

-- The kitchen's acknowledgement (HIS29): insert-only, by the signed-in member of staff who holds inpatient.kitchen.list hospital-wide;
-- the time and the person are stamped here.
ALTER TABLE ip_kitchen_ack ADD CONSTRAINT ip_kitchen_ack_shape CHECK (acked_at IS NOT NULL);

CREATE FUNCTION ip_kitchen_ack_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a kitchen acknowledgement is never changed' USING ERRCODE = 'HIS29';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT public.ipd_unit_may(NULL, uid, 'inpatient.kitchen.list') THEN
    RAISE EXCEPTION 'the kitchen list is acknowledged by the kitchen or a dietician' USING ERRCODE = 'HIS29';
  END IF;
  NEW.acked_by_staff_id := acting;
  NEW.acked_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER ip_kitchen_ack_guard BEFORE INSERT OR UPDATE OR DELETE ON ip_kitchen_ack FOR EACH ROW EXECUTE FUNCTION ip_kitchen_ack_guard();
REVOKE ALL ON FUNCTION ip_kitchen_ack_guard() FROM PUBLIC;

SELECT his_enable_audit('ip_diet_order', 'full');
SELECT his_enable_audit('ip_kitchen_ack', 'full');

REVOKE ALL ON ip_diet_order, ip_kitchen_ack FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_diet_order, ip_kitchen_ack TO his_app;
GRANT UPDATE (status, replaced_by_id, superseded_at, version) ON ip_diet_order TO his_app;
-- Clinical: no access for his_report. No DELETE at all, and an acknowledgement has no UPDATE.
