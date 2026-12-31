-- CreateEnum
CREATE TYPE "admission_end_kind" AS ENUM ('DISCHARGED', 'LAMA', 'DEATH', 'REFERRED', 'ABSCONDED');

-- DropIndex
DROP INDEX "admission_one_live_per_patient";

-- CreateTable
CREATE TABLE "ip_gate_pass" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(20) NOT NULL,
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "final_bill_id" UUID NOT NULL,
    "status" VARCHAR(5) NOT NULL DEFAULT 'VALID',
    "issued_by_staff_id" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "used_at" TIMESTAMPTZ(6),
    "used_by_staff_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_gate_pass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_end" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" "admission_end_kind" NOT NULL,
    "ended_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "gate_pass_id" UUID,
    "recorded_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "admission_end_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ip_gate_pass_number_key" ON "ip_gate_pass"("number");

-- CreateIndex
CREATE INDEX "ip_gate_pass_admission_id_idx" ON "ip_gate_pass"("admission_id");

-- CreateIndex
CREATE INDEX "ip_gate_pass_patient_id_idx" ON "ip_gate_pass"("patient_id");

-- CreateIndex
CREATE INDEX "ip_gate_pass_final_bill_id_idx" ON "ip_gate_pass"("final_bill_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_gate_pass_one_live" ON "ip_gate_pass"("admission_id") WHERE (((status)::text = 'VALID'::text) OR ((status)::text = 'USED'::text));

-- CreateIndex
CREATE UNIQUE INDEX "admission_end_admission_id_key" ON "admission_end"("admission_id");

-- CreateIndex
CREATE UNIQUE INDEX "admission_end_gate_pass_id_key" ON "admission_end"("gate_pass_id");

-- CreateIndex
CREATE INDEX "admission_end_patient_id_idx" ON "admission_end"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "admission_one_live_per_patient" ON "admission"("patient_id") WHERE (status <> 'CANCELLED' AND status <> 'ENDED');

-- AddForeignKey
ALTER TABLE "ip_gate_pass" ADD CONSTRAINT "ip_gate_pass_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_gate_pass" ADD CONSTRAINT "ip_gate_pass_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_gate_pass" ADD CONSTRAINT "ip_gate_pass_final_bill_id_fkey" FOREIGN KEY ("final_bill_id") REFERENCES "ip_bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_gate_pass" ADD CONSTRAINT "ip_gate_pass_issued_by_staff_id_fkey" FOREIGN KEY ("issued_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_gate_pass" ADD CONSTRAINT "ip_gate_pass_used_by_staff_id_fkey" FOREIGN KEY ("used_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_end" ADD CONSTRAINT "admission_end_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_end" ADD CONSTRAINT "admission_end_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_end" ADD CONSTRAINT "admission_end_gate_pass_id_fkey" FOREIGN KEY ("gate_pass_id") REFERENCES "ip_gate_pass"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_end" ADD CONSTRAINT "admission_end_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Slice 24 (D8, D9, D13): the gate pass, the end of the stay and ENDED. Guard SQLSTATE HIS32.
-- ENDED is a value added by the previous migration (20261220220000_admission_ended).

ALTER TABLE ip_gate_pass ADD CONSTRAINT ip_gate_pass_shape CHECK (
  version >= 0 AND status IN ('VALID', 'VOID', 'USED') AND number ~ '^GP-[0-9]{4}-[0-9]{6,}$'
  AND ((status = 'USED') = (used_at IS NOT NULL)) AND ((used_at IS NULL) = (used_by_staff_id IS NULL)));
-- Only a discharge ends a stay in this slice; the next slice lifts this CHECK for LAMA, DEATH, REFERRED and ABSCONDED.
ALTER TABLE admission_end ADD CONSTRAINT admission_end_shape CHECK (kind = 'DISCHARGED' AND gate_pass_id IS NOT NULL);

SELECT his_enable_audit('ip_gate_pass', 'full');
SELECT his_enable_audit('admission_end', 'full');
REVOKE ALL ON ip_gate_pass, admission_end FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_gate_pass, admission_end TO his_app;
-- Never DELETE. A gate pass changes by being voided or used; an end record never changes.
GRANT UPDATE (status, used_at, used_by_staff_id, version) ON ip_gate_pass TO his_app;

-- ADMISSION STATUS: ENDED needs a ward arrival and no cancellation.
ALTER TABLE admission DROP CONSTRAINT admission_status_shape;
ALTER TABLE admission ADD CONSTRAINT admission_status_shape CHECK (CASE status
    WHEN 'STARTED' THEN allotted_at IS NULL AND ward_arrived_at IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'ALLOTTED' THEN allotted_at IS NOT NULL AND ward_arrived_at IS NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'IN_WARD' THEN allotted_at IS NOT NULL AND ward_arrived_at IS NOT NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'ENDED' THEN allotted_at IS NOT NULL AND ward_arrived_at IS NOT NULL AND cancelled_at IS NULL AND cancel_reason IS NULL
    WHEN 'CANCELLED' THEN ward_arrived_at IS NULL AND cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL
                          AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) >= 3 AND cancel_reason !~ '  '
    ELSE false END);

-- The inpatient encounter may be COMPLETED (the stay ended).
ALTER TABLE encounter DROP CONSTRAINT encounter_state_times;
ALTER TABLE encounter ADD CONSTRAINT encounter_state_times CHECK (
  CASE WHEN type = 'EMERGENCY' THEN
    token_no IS NULL AND cancelled_at IS NULL AND not_seen_at IS NULL AND (
      CASE status
        WHEN 'WAITING' THEN doctor_staff_id IS NULL AND called_at IS NULL AND completed_at IS NULL
        WHEN 'IN_CONSULTATION' THEN doctor_staff_id IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NULL
        WHEN 'COMPLETED' THEN doctor_staff_id IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NOT NULL
        ELSE false
      END)
  WHEN type = 'IPD' THEN
    token_no IS NULL AND not_seen_at IS NULL AND (
      CASE status
        WHEN 'WAITING' THEN called_at IS NULL AND cancelled_at IS NULL AND completed_at IS NULL
        WHEN 'IN_CONSULTATION' THEN called_at IS NOT NULL AND cancelled_at IS NULL AND completed_at IS NULL
        WHEN 'COMPLETED' THEN called_at IS NOT NULL AND cancelled_at IS NULL AND completed_at IS NOT NULL
        WHEN 'CANCELLED' THEN called_at IS NULL AND cancelled_at IS NOT NULL AND completed_at IS NULL
        ELSE false
      END)
  ELSE
    CASE status
      WHEN 'REGISTERED' THEN token_no IS NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL AND payer_kind = 'CASH'
      WHEN 'WAITING' THEN token_no IS NOT NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
      WHEN 'IN_CONSULTATION' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL
      WHEN 'COMPLETED' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NOT NULL AND cancelled_at IS NULL
      WHEN 'CANCELLED' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NOT NULL
      WHEN 'NOT_SEEN' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
      ELSE false
    END
  END);

-- ---- Helpers
-- A gate pass has been issued for the admission: the patient left on it (USED), or it is VALID and its final bill is still current. A VALID pass whose bill
-- stopped being current is void (read from the ledger, never a flag; the service writes VOID when it issues the next pass). Replaces the slice's first
-- version, which looked for the table through to_regclass before it existed.
CREATE OR REPLACE FUNCTION ip_gate_pass_issued(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.ip_gate_pass g
                  WHERE g.admission_id = p_admission AND (g.status = 'USED' OR (g.status = 'VALID' AND public.ip_bill_is_current(g.final_bill_id))))
$$;

-- The departure's helper: a nurse with inpatient.departure.record for exactly the unit of the admission's open stay, while the admission is IN_WARD and
-- holds a VALID gate pass whose final bill is current. The medicine-order and diet guards let the departing nurse end them.
CREATE FUNCTION ip_departure_may(p_admission uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ipd_unit_nurse_may(p_admission, p_user, 'inpatient.departure.record')
     AND EXISTS (SELECT 1 FROM public.admission a JOIN public.ip_gate_pass g ON g.admission_id = a.id
                  WHERE a.id = p_admission AND a.status = 'IN_WARD' AND g.status = 'VALID' AND public.ip_bill_is_current(g.final_bill_id))
$$;
REVOKE ALL ON FUNCTION ip_departure_may(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_departure_may(uuid, uuid) TO his_app;

-- ---- The gate pass (HIS32). INSERT: for an admission IN_WARD, by the signed-in cashier (inpatient.gate_pass.issue), for the admission's live final bill while it is
-- current; with a live advice, a signed latest summary, both clearances, the account settled (balance not negative, or an approved discharge credit for this bill)
-- and, when the patient is in credit, a refund request for this bill; numbered by its financial year's counter. UPDATE: VALID to VOID only when the bill is no
-- longer current; VALID to USED only by the departure (the admission is ENDED and its end record names this pass); nothing else.
CREATE FUNCTION ip_gate_pass_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  bill record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  fy_start integer;
  label text;
  issued bigint;
  balance bigint;
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a gate pass is written by a signed-in member of staff' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - (ARRAY['status', 'used_at', 'used_by_staff_id', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'used_at', 'used_by_staff_id', 'version'] || keep)) THEN
      RAISE EXCEPTION 'a gate pass changes only by being voided or used' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 OR OLD.status <> 'VALID' THEN
      RAISE EXCEPTION 'only a valid gate pass changes, and each change moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'VOID' THEN
      IF public.ip_bill_is_current(OLD.final_bill_id) OR NEW.used_at IS NOT NULL THEN
        RAISE EXCEPTION 'a gate pass is voided only when its final bill is no longer current' USING ERRCODE = 'HIS32';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.status = 'USED' THEN
      IF NOT EXISTS (SELECT 1 FROM public.admission a JOIN public.admission_end e ON e.admission_id = a.id
                      WHERE a.id = OLD.admission_id AND a.status = 'ENDED' AND e.gate_pass_id = OLD.id AND e.recorded_by_staff_id = acting)
         OR NEW.used_by_staff_id IS DISTINCT FROM acting THEN
        RAISE EXCEPTION 'a gate pass is used by the departure that ended the stay' USING ERRCODE = 'HIS32';
      END IF;
      NEW.used_at := now();
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a gate pass is voided or used, nothing else' USING ERRCODE = 'HIS32';
  END IF;

  SELECT a.status, a.patient_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a gate pass is issued only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id OR NEW.issued_by_staff_id <> acting OR NEW.status <> 'VALID' OR NEW.version <> 0 OR NEW.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'a gate pass is issued valid, by the signed-in person, for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NOT public.his_mlc_has_permission(uid, 'inpatient.gate_pass.issue', NULL) THEN
    RAISE EXCEPTION 'a gate pass is issued by the cashier' USING ERRCODE = 'HIS32';
  END IF;
  SELECT b.id INTO bill FROM public.ip_bill b
   WHERE b.id = NEW.final_bill_id AND b.admission_id = NEW.admission_id AND b.kind = 'FINAL' AND b.status = 'LIVE' AND public.ip_bill_is_current(b.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a gate pass is for the admission''s live final bill while it is current' USING ERRCODE = 'HIS32';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ip_discharge_advice d WHERE d.admission_id = NEW.admission_id AND d.status = 'LIVE')
     OR NOT EXISTS (SELECT 1 FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id AND v.status = 'SIGNED'
                      AND v.version_no = (SELECT max(x.version_no) FROM public.ip_discharge_summary_version x WHERE x.admission_id = NEW.admission_id))
     OR (SELECT count(DISTINCT c.kind) FROM public.ip_discharge_clearance c WHERE c.admission_id = NEW.admission_id AND c.undone_at IS NULL) <> 2 THEN
    RAISE EXCEPTION 'a gate pass needs a live discharge advice, a signed summary and both clearances' USING ERRCODE = 'HIS32';
  END IF;
  balance := public.admission_balance_paise(NEW.admission_id);
  IF balance < 0 AND NOT EXISTS (SELECT 1 FROM public.ip_discharge_credit c WHERE c.final_bill_id = NEW.final_bill_id AND c.status = 'APPROVED') THEN
    RAISE EXCEPTION 'a gate pass needs the account settled or an approved discharge credit' USING ERRCODE = 'HIS32';
  END IF;
  IF balance > 0 AND NOT EXISTS (SELECT 1 FROM public.billing_refund f WHERE f.final_bill_id = NEW.final_bill_id AND f.status NOT IN ('REJECTED', 'WITHDRAWN')) THEN
    RAISE EXCEPTION 'a gate pass needs a refund request for the deposit left over' USING ERRCODE = 'HIS32';
  END IF;
  fy_start := extract(year FROM public.hospital_today())::integer - CASE WHEN extract(month FROM public.hospital_today()) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
  SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'inpatient.gate_pass' AND c.period = label;
  IF issued IS NULL OR NEW.number <> 'GP-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END) THEN
    RAISE EXCEPTION 'a gate pass number is the one its year''s counter handed out' USING ERRCODE = 'HIS32';
  END IF;
  NEW.issued_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_gate_pass_guard() FROM PUBLIC;
CREATE TRIGGER ip_gate_pass_guard BEFORE INSERT OR UPDATE ON ip_gate_pass FOR EACH ROW EXECUTE FUNCTION ip_gate_pass_guard();

-- ---- The end record (HIS32): written once, when the open stay ended in this transaction, by the nurse of that stay's unit, against the admission's valid
-- gate pass; it never changes.
CREATE FUNCTION admission_end_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  stay_unit uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an admission''s end record never changes' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT a.status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF acting IS NULL OR NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id OR NEW.recorded_by_staff_id <> acting THEN
    RAISE EXCEPTION 'an end record is written by the signed-in person for an admission in the ward' USING ERRCODE = 'HIS32';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = NEW.admission_id AND s.ended_at IS NULL AND s.voided_at IS NULL) THEN
    RAISE EXCEPTION 'the stay ends before the admission does' USING ERRCODE = 'HIS32';
  END IF;
  SELECT b.unit_id INTO stay_unit FROM public.bed_stay s JOIN public.bed b ON b.id = s.bed_id
   WHERE s.admission_id = NEW.admission_id AND s.ended_at = now() AND s.voided_at IS NULL;
  IF stay_unit IS NULL OR NOT public.ipd_unit_grant(uid, 'inpatient.departure.record', stay_unit) THEN
    RAISE EXCEPTION 'the departure is recorded by a nurse of the unit the patient left' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.kind <> 'DISCHARGED' OR NOT EXISTS (SELECT 1 FROM public.ip_gate_pass g WHERE g.id = NEW.gate_pass_id AND g.admission_id = NEW.admission_id
                                              AND g.status = 'VALID' AND public.ip_bill_is_current(g.final_bill_id)) THEN
    RAISE EXCEPTION 'a discharge ends the stay against the admission''s valid gate pass' USING ERRCODE = 'HIS32';
  END IF;
  NEW.ended_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION admission_end_guard() FROM PUBLIC;
CREATE TRIGGER admission_end_guard BEFORE INSERT OR UPDATE ON admission_end FOR EACH ROW EXECUTE FUNCTION admission_end_guard();
CREATE CONSTRAINT TRIGGER admission_end_consistent AFTER INSERT ON admission_end DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION admission_consistent();

-- ---- Re-created from their latest definitions
CREATE OR REPLACE FUNCTION public.admission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  rq record;
  enc record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT q.status, q.patient_id, q.ward_type, q.urgency, e.type AS source_type INTO rq
      FROM public.admission_request q JOIN public.encounter e ON e.id = q.source_encounter_id WHERE q.id = NEW.admission_request_id;
    IF NOT FOUND OR rq.status <> 'REQUESTED' OR rq.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'an admission is started from a waiting request of the same patient (admission_not_startable)' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.requested_ward_type <> rq.ward_type OR NEW.urgency <> rq.urgency OR NEW.is_emergency IS DISTINCT FROM (rq.source_type = 'EMERGENCY') THEN
      RAISE EXCEPTION 'an admission repeats its request''s ward type, urgency and origin' USING ERRCODE = 'HIS23';
    END IF;
    SELECT e.type, e.status, e.patient_id, e.department_id, e.doctor_staff_id, e.payer_kind, e.price_list_id, e.panel_reference INTO enc
      FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.type <> 'IPD' OR enc.status <> 'WAITING' OR enc.patient_id <> NEW.patient_id OR enc.department_id <> NEW.department_id
       OR enc.doctor_staff_id <> NEW.consultant_staff_id OR enc.payer_kind <> NEW.payer_kind OR enc.price_list_id <> NEW.price_list_id
       OR enc.panel_reference IS DISTINCT FROM NEW.panel_reference THEN
      RAISE EXCEPTION 'an admission has a new inpatient encounter of its patient, department, consultant and payer' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new admission' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff st WHERE st.id = NEW.consultant_staff_id AND st.status IN ('ACTIVE', 'NOTICE') AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'the consultant is serving staff of the department' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admission a WHERE a.patient_id = ANY(public.patient_family_ids(NEW.patient_id)) AND a.status NOT IN ('CANCELLED', 'ENDED')) THEN
      RAISE EXCEPTION 'this patient already has an admission in progress (admission_live_exists)' USING ERRCODE = 'HIS23';
    END IF;
    fy_start := extract(year FROM public.hospital_today())::integer - CASE WHEN extract(month FROM public.hospital_today()) < 4 THEN 1 ELSE 0 END;
    label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
    SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'inpatient.admission' AND c.period = label;
    expected_no := 'IP-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
    IF expected_no IS NULL OR NEW.admission_no <> expected_no THEN
      RAISE EXCEPTION 'an admission''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS23';
    END IF;
    NEW.status := 'STARTED';
    NEW.version := 0;
    NEW.started_at := now();
    NEW.allotted_at := NULL;
    NEW.ward_arrived_at := NULL;
    NEW.cancelled_at := NULL;
    NEW.cancel_reason := NULL;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_no, NEW.admission_request_id, NEW.patient_id, NEW.encounter_id, NEW.department_id, NEW.consultant_staff_id,
      NEW.price_list_id, NEW.payer_kind, NEW.panel_reference, NEW.is_emergency, NEW.requested_ward_type, NEW.urgency, NEW.started_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_no, OLD.admission_request_id, OLD.patient_id, OLD.encounter_id, OLD.department_id, OLD.consultant_staff_id,
      OLD.price_list_id, OLD.payer_kind, OLD.panel_reference, OLD.is_emergency, OLD.requested_ward_type, OLD.urgency, OLD.started_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what an admission is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an admission moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  NEW.allotted_at := OLD.allotted_at;
  NEW.ward_arrived_at := OLD.ward_arrived_at;
  NEW.cancelled_at := OLD.cancelled_at;
  IF OLD.status = 'STARTED' AND NEW.status = 'ALLOTTED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL AND s.started_at = now()) THEN
      RAISE EXCEPTION 'a bed is allotted in the transaction that starts its stay' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an allotment changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.allotted_at := now();
  ELSIF OLD.status = 'ALLOTTED' AND NEW.status = 'STARTED' THEN
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.voided_at = now()) THEN
      RAISE EXCEPTION 'an allotment is undone in the transaction that voids its stay' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an undone allotment changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.allotted_at := NULL;
  ELSIF OLD.status = 'ALLOTTED' AND NEW.status = 'IN_WARD' THEN
    IF NOT EXISTS (SELECT 1 FROM public.nursing_assessment n WHERE n.admission_id = OLD.id AND n.identity_checked) THEN
      RAISE EXCEPTION 'the ward receives a patient with the initial assessment and the band checked' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'receiving the patient changes only the status' USING ERRCODE = 'HIS23';
    END IF;
    NEW.ward_arrived_at := now();
  ELSIF OLD.status IN ('STARTED', 'ALLOTTED') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL THEN
      RAISE EXCEPTION 'a cancelled admission has a reason' USING ERRCODE = 'HIS23';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL) THEN
      RAISE EXCEPTION 'an admission is cancelled once its stay is voided' USING ERRCODE = 'HIS23';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status = 'IN_WARD' AND NEW.status = 'ENDED' THEN
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'ending the stay changes only the status' USING ERRCODE = 'HIS32';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = OLD.id AND s.ended_at IS NULL AND s.voided_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = OLD.id AND e.ended_at = now()) THEN
      RAISE EXCEPTION 'an admission ends in the transaction that ends its stay and writes its end record' USING ERRCODE = 'HIS32';
    END IF;
  ELSE
    RAISE EXCEPTION 'this change of an admission is not allowed' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.status <> 'CANCELLED' THEN
    NEW.cancel_reason := NULL;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.admission_consistent()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  a record;
  enc_status public.opd_visit_status;
  req_status public.inpatient_admission_status;
  open_stays integer;
  holds integer;
  has_end boolean;
BEGIN
  SELECT x.id, x.status, x.encounter_id, x.admission_request_id INTO a FROM public.admission x
   WHERE x.id = (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'admission' THEN 'id' ELSE 'admission_id' END)::uuid;
  SELECT e.status INTO enc_status FROM public.encounter e WHERE e.id = a.encounter_id;
  SELECT q.status INTO req_status FROM public.admission_request q WHERE q.id = a.admission_request_id;
  SELECT count(*) INTO open_stays FROM public.bed_stay s WHERE s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL;
  SELECT count(*) INTO holds FROM public.bed_reservation r WHERE r.admission_id = a.id AND r.released_at IS NULL;
  SELECT EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = a.id) INTO has_end;
  IF NOT (CASE a.status
        WHEN 'STARTED' THEN open_stays = 0 AND enc_status = 'WAITING' AND req_status = 'REQUESTED'
        WHEN 'ALLOTTED' THEN open_stays = 1 AND holds = 0 AND enc_status = 'WAITING' AND req_status = 'ADMITTED'
        WHEN 'IN_WARD' THEN open_stays = 1 AND holds = 0 AND enc_status = 'IN_CONSULTATION' AND req_status = 'ADMITTED' AND NOT has_end
        WHEN 'ENDED' THEN open_stays = 0 AND holds = 0 AND enc_status = 'COMPLETED' AND req_status = 'ADMITTED' AND has_end
        WHEN 'CANCELLED' THEN open_stays = 0 AND holds = 0 AND enc_status = 'CANCELLED' AND req_status = 'REQUESTED'
        ELSE false END) THEN
    RAISE EXCEPTION 'an admission agrees with its bed stay, hold, encounter and request' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.bed_stay_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  bd record;
  a record;
  tr record;
  ward public.inpatient_ward_type;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT b.state, b.bed_class_id, b.active, c.code INTO bd FROM public.bed b JOIN public.bed_class c ON c.id = b.bed_class_id WHERE b.id = NEW.bed_id FOR UPDATE OF b;
    IF NOT FOUND OR NOT bd.active THEN
      RAISE EXCEPTION 'a stay is in an active bed' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.bed_class_id IS DISTINCT FROM bd.bed_class_id THEN
      RAISE EXCEPTION 'a stay copies the class of its bed' USING ERRCODE = 'HIS23';
    END IF;
    SELECT x.status, x.requested_ward_type INTO a FROM public.admission x WHERE x.id = NEW.admission_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a stay is of an admission' USING ERRCODE = 'HIS23';
    END IF;
    NEW.started_at := now();
    NEW.ended_at := NULL;
    NEW.voided_at := NULL;
    NEW.void_reason := NULL;
    IF NEW.transfer_id IS NULL THEN
      IF a.status <> 'STARTED' THEN
        RAISE EXCEPTION 'a bed is allotted to an admission that has none (admission_state_changed)' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT (bd.state = 'VACANT_CLEAN' OR (bd.state = 'RESERVED' AND EXISTS (
            SELECT 1 FROM public.bed_reservation r
             WHERE r.bed_id = NEW.bed_id AND r.released_at IS NULL AND r.transfer_id IS NULL
               AND (r.admission_id = NEW.admission_id OR r.expires_at <= now())))) THEN
        RAISE EXCEPTION 'this bed cannot be allotted now (bed_not_available)' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.admission_consent k WHERE k.admission_id = NEW.admission_id AND k.kind = 'GENERAL' AND k.voided_at IS NULL) THEN
        RAISE EXCEPTION 'a bed is allotted after the general consent is recorded (consent_required)' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT public.inpatient_deposit_ok(NEW.admission_id, NEW.bed_class_id) THEN
        RAISE EXCEPTION 'a cash admission needs the minimum deposit or an approved waiver (deposit_short)' USING ERRCODE = 'HIS23';
      END IF;
      ward := a.requested_ward_type;
    ELSE
      SELECT t.status, t.admission_id, t.requested_ward_type INTO tr FROM public.transfer t WHERE t.id = NEW.transfer_id FOR UPDATE;
      IF NOT FOUND OR tr.status <> 'BED_HELD' OR tr.admission_id <> NEW.admission_id OR a.status <> 'IN_WARD' THEN
        RAISE EXCEPTION 'a transfer''s stay is for an admission in the ward, while the transfer holds a bed' USING ERRCODE = 'HIS23';
      END IF;
      IF NOT (bd.state = 'RESERVED' AND EXISTS (
            SELECT 1 FROM public.bed_reservation r WHERE r.bed_id = NEW.bed_id AND r.released_at IS NULL AND r.transfer_id = NEW.transfer_id)) THEN
        RAISE EXCEPTION 'a transfer''s stay is in the bed held for that transfer' USING ERRCODE = 'HIS23';
      END IF;
      ward := tr.requested_ward_type;
    END IF;
    IF bd.code <> ward AND NEW.class_difference_reason IS NULL THEN
      RAISE EXCEPTION 'a bed of another class than asked for needs a reason (bed_class_reason_required)' USING ERRCODE = 'HIS23';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_id, NEW.bed_id, NEW.bed_class_id, NEW.started_at, NEW.transfer_id, NEW.class_difference_reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_id, OLD.bed_id, OLD.bed_class_id, OLD.started_at, OLD.transfer_id, OLD.class_difference_reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a stay is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF OLD.ended_at IS NOT NULL OR OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a stay that has ended or been voided does not change' USING ERRCODE = 'HIS23';
  END IF;
  SELECT x.status INTO a FROM public.admission x WHERE x.id = OLD.admission_id FOR UPDATE;
  IF NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL THEN
    IF a.status <> 'ALLOTTED' OR NEW.void_reason IS NULL OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'a stay is voided, with a reason, while the admission is allotted and the ward has not received the patient' USING ERRCODE = 'HIS23';
    END IF;
    NEW.voided_at := now();
  ELSIF NEW.ended_at IS NOT NULL THEN
    IF a.status <> 'IN_WARD' THEN
      RAISE EXCEPTION 'a stay ends, for now, only for a patient in the ward' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.transfer t WHERE t.admission_id = OLD.admission_id AND t.status = 'BED_HELD')
       AND NOT public.ip_departure_may(OLD.admission_id, public.his_current_user_id()) THEN
      RAISE EXCEPTION 'a stay ends when the ward receives a transfer, or when the nurse of its unit records the departure against a valid gate pass' USING ERRCODE = 'HIS32';
    END IF;
    NEW.ended_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a stay is not allowed' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.encounter_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  acting_staff uuid;
  issued bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('REGISTERED', 'WAITING') THEN
      RAISE EXCEPTION 'a new visit is REGISTERED or WAITING' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new visit is not cancelled' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.type = 'EMERGENCY' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.doctor_staff_id IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new emergency case is WAITING, with no token, no doctor and no referral' USING ERRCODE = 'HIS21';
    END IF;
    IF NEW.type = 'IPD' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new inpatient encounter is WAITING, with no token and no referral' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' AND NEW.type = 'OPD' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new visit (it is read through its survivor)' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a visit is for an active patient record (a merged one is read through its survivor)' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a visit is to an active department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s
                    WHERE s.id = NEW.consultation_service_id AND s.active AND s.category = 'CONSULTATION'
                      AND (s.department_id = NEW.department_id OR NEW.type = 'IPD')) THEN
      RAISE EXCEPTION 'a visit''s consultation is an active consultation of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.type IN ('OPD', 'IPD') AND NOT EXISTS (SELECT 1 FROM public.staff st
                    WHERE st.id = NEW.doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')
                      AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s doctor is serving staff of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.price_list p
                    WHERE p.id = NEW.price_list_id
                      AND ((NEW.payer_kind = 'CASH' AND p.payer_type = 'CASH')
                        OR (NEW.payer_kind = 'PANEL' AND p.payer_type <> 'CASH' AND p.active))) THEN
      RAISE EXCEPTION 'a cash visit is on the CASH list, a panel visit on an active panel' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.referral_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.opd_referral r
                      WHERE r.id = NEW.referral_id AND r.status = 'OPEN' AND r.patient_id = ANY(public.patient_family_ids(NEW.patient_id))
                        AND r.to_department_id = NEW.department_id) THEN
        RAISE EXCEPTION 'a visit made from a referral is for its patient, in its department, while it is open' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    IF NEW.token_no IS NOT NULL THEN
      SELECT c.last_value INTO issued FROM public.number_series_counter c
       WHERE c.series = 'opd.token.' || NEW.doctor_staff_id::text AND c.period = to_char(NEW.service_date, 'YYYY-MM-DD');
      IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
        RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date, NEW.referral_id)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date, OLD.referral_id)
     OR (NEW.type IN ('OPD', 'IPD') AND NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;
  NEW.not_seen_at := OLD.not_seen_at;

  IF NEW.type = 'EMERGENCY' THEN
    IF NEW.token_no IS NOT NULL OR NEW.cancel_reason IS NOT NULL OR NEW.status NOT IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') THEN
      RAISE EXCEPTION 'an emergency case has no token and is never cancelled or closed as not seen' USING ERRCODE = 'HIS21';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = OLD.id AND c.departed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'the emergency case has been handed over: nothing about it changes' USING ERRCODE = 'HIS21';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id THEN
      IF NEW.doctor_staff_id IS NULL OR acting_staff IS DISTINCT FROM NEW.doctor_staff_id OR NOT EXISTS (
           SELECT 1 FROM public.ed_doctor_assignment a JOIN public.ed_case c ON c.id = a.ed_case_id
            WHERE c.encounter_id = OLD.id AND a.doctor_staff_id = NEW.doctor_staff_id AND a.previous_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id
              AND a.assigned_at = now()) THEN
        RAISE EXCEPTION 'a case changes doctor only when that doctor takes it (the assignment is written in the same transaction)' USING ERRCODE = 'HIS21';
      END IF;
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF OLD.doctor_staff_id IS NOT NULL OR NEW.doctor_staff_id IS NULL THEN
        RAISE EXCEPTION 'a waiting case is taken by a doctor' USING ERRCODE = 'HIS21';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.doctor_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
      END IF;
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
      IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id OR acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'only the case''s doctor finishes it' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
        RAISE EXCEPTION 'a case cannot be finished without a signed consultation note' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.ed_case c JOIN public.ed_disposition d ON d.ed_case_id = c.id WHERE c.encounter_id = OLD.id) THEN
        RAISE EXCEPTION 'a case cannot be finished without its disposition' USING ERRCODE = 'HIS21';
      END IF;
      NEW.completed_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.type = 'IPD' THEN
    -- An inpatient encounter follows its admission (admission_consistent checks the pair at commit): WAITING while the admission is
    -- started or has a bed, IN_CONSULTATION once the ward received the patient, CANCELLED with a cancelled admission. No token, no
    -- fee, no doctor call-in, and a deposit receipt does not stop the cancel (the deposit is refunded).
    IF NEW.token_no IS NOT NULL OR NEW.referral_id IS NOT NULL OR NEW.not_seen_reason IS NOT NULL THEN
      RAISE EXCEPTION 'an inpatient encounter has no token, referral or not-seen close' USING ERRCODE = 'HIS23';
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.cancel_reason IS NOT NULL THEN
        RAISE EXCEPTION 'the ward receives the patient: nothing else changes' USING ERRCODE = 'HIS23';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'WAITING' AND NEW.status = 'CANCELLED' THEN
      IF NEW.cancel_reason IS NULL THEN
        RAISE EXCEPTION 'a cancelled admission has a reason' USING ERRCODE = 'HIS23';
      END IF;
      NEW.cancelled_at := now();
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
      IF NEW.cancel_reason IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.encounter_id = OLD.id AND a.status = 'ENDED') THEN
        RAISE EXCEPTION 'an inpatient encounter is completed when its admission ends' USING ERRCODE = 'HIS32';
      END IF;
      NEW.completed_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS23';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'the day of this visit has ended: its fee is no longer collected' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
                WHERE c.encounter_id = OLD.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
                  AND public.charge_payable_paise(c.id) > 0
                  AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)) THEN
      RAISE EXCEPTION 'the token comes after the payment: a cash fee of this visit is unpaid' USING ERRCODE = 'HIS11';
    END IF;
    SELECT c.last_value INTO issued FROM public.number_series_counter c
     WHERE c.series = 'opd.token.' || OLD.doctor_staff_id::text AND c.period = to_char(OLD.service_date, 'YYYY-MM-DD');
    IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
      RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
    END IF;
    NEW.token_issued_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL OR NEW.token_no IS DISTINCT FROM OLD.token_no THEN
      RAISE EXCEPTION 'a cancelled visit has a reason and keeps the token it had' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt r WHERE r.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a paid visit is not cancelled: it needs a refund' USING ERRCODE = 'HIS11';
    END IF;
    NEW.cancelled_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'NOT_SEEN' THEN
    IF OLD.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a visit is closed as not seen only after its day has ended' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL OR NEW.not_seen_reason IS NULL
       OR NEW.not_seen_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a visit closed as not seen has a reason, the person who closed it and the token it had' USING ERRCODE = 'HIS11';
    END IF;
    NEW.not_seen_at := now();
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'a patient is called in only on the visit''s own day' USING ERRCODE = 'HIS11';
    END IF;
    NEW.called_at := now();
  ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
      RAISE EXCEPTION 'a visit cannot be finished without a signed consultation note' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.visit_outcome o WHERE o.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a visit cannot be finished without its outcome' USING ERRCODE = 'HIS11';
    END IF;
    NEW.completed_at := now();
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.ip_med_order_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  it record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  newest integer;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'medicine orders are for a patient who is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a medicine order is written by a signed-in member of staff' USING ERRCODE = 'HIS28';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'verified_by_staff_id', 'verified_at', 'second_checked_by_staff_id', 'second_checked_at', 'rejected_by_staff_id', 'rejected_at',
                               'rejection_reason', 'stopped_by_staff_id', 'stopped_at', 'stop_reason', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status', 'verified_by_staff_id', 'verified_at', 'second_checked_by_staff_id', 'second_checked_at', 'rejected_by_staff_id', 'rejected_at',
                               'rejection_reason', 'stopped_by_staff_id', 'stopped_at', 'stop_reason', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a signed medicine order never changes: it is verified, rejected or stopped' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an order moves its version by one' USING ERRCODE = 'HIS28';
    END IF;
    -- The columns of a step the move does not make stay as they were (the move sets the person and the time itself).
    IF NEW.status IN ('VERIFIED', 'AWAITING_SECOND_CHECK') AND OLD.status = 'PENDING_VERIFY' THEN
      IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.medication.verify') THEN
        RAISE EXCEPTION 'only a pharmacist verifies a medicine order' USING ERRCODE = 'HIS28';
      END IF;
      IF (NEW.status = 'AWAITING_SECOND_CHECK') <> OLD.high_alert THEN
        RAISE EXCEPTION 'a high-alert order waits for a second check; any other is verified at once' USING ERRCODE = 'HIS28';
      END IF;
      IF (NEW.rejected_by_staff_id, NEW.stopped_by_staff_id, NEW.second_checked_by_staff_id) IS DISTINCT FROM (NULL::uuid, NULL::uuid, NULL::uuid) THEN
        RAISE EXCEPTION 'verifying an order changes only its verification' USING ERRCODE = 'HIS28';
      END IF;
      NEW.verified_by_staff_id := acting;
      NEW.verified_at := now();
    ELSIF NEW.status = 'VERIFIED' AND OLD.status = 'AWAITING_SECOND_CHECK' THEN
      IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.medication.verify') THEN
        RAISE EXCEPTION 'only a pharmacist checks a high-alert order a second time' USING ERRCODE = 'HIS28';
      END IF;
      IF acting = OLD.verified_by_staff_id THEN
        RAISE EXCEPTION 'the second check of a high-alert order is by a different pharmacist' USING ERRCODE = 'HIS28';
      END IF;
      IF NEW.verified_by_staff_id IS DISTINCT FROM OLD.verified_by_staff_id OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
        RAISE EXCEPTION 'the first verification never changes' USING ERRCODE = 'HIS28';
      END IF;
      NEW.second_checked_by_staff_id := acting;
      NEW.second_checked_at := now();
    ELSIF NEW.status = 'REJECTED' AND OLD.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK') THEN
      IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.medication.verify') THEN
        RAISE EXCEPTION 'only a pharmacist rejects a medicine order' USING ERRCODE = 'HIS28';
      END IF;
      IF NEW.verified_by_staff_id IS DISTINCT FROM OLD.verified_by_staff_id OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
        RAISE EXCEPTION 'rejecting an order changes only its rejection' USING ERRCODE = 'HIS28';
      END IF;
      NEW.rejected_by_staff_id := acting;
      NEW.rejected_at := now();
    ELSIF NEW.status = 'STOPPED' AND OLD.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED') THEN
      IF NOT (public.ipd_doctor_may(NEW.encounter_id, uid, 'inpatient.medication.order')
              OR (NEW.stop_reason = 'Discharged' AND public.ip_departure_may(NEW.admission_id, uid))) THEN
        RAISE EXCEPTION 'only a doctor of the admission''s department stops a medicine order (or the departure, with the reason Discharged)' USING ERRCODE = 'HIS28';
      END IF;
      IF (NEW.verified_by_staff_id, NEW.verified_at, NEW.second_checked_by_staff_id, NEW.second_checked_at, NEW.rejected_by_staff_id)
         IS DISTINCT FROM (OLD.verified_by_staff_id, OLD.verified_at, OLD.second_checked_by_staff_id, OLD.second_checked_at, OLD.rejected_by_staff_id) THEN
        RAISE EXCEPTION 'stopping an order changes only its stop' USING ERRCODE = 'HIS28';
      END IF;
      NEW.stopped_by_staff_id := acting;
      NEW.stopped_at := now();
    ELSE
      RAISE EXCEPTION 'that move of a medicine order is not allowed (%  to %)', OLD.status, NEW.status USING ERRCODE = 'HIS28';
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT: a doctor of the admission's department writes a new, unverified order.
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a medicine order is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.ordered_by_staff_id <> acting OR NOT public.ipd_doctor_may(NEW.encounter_id, uid, 'inpatient.medication.order') THEN
    RAISE EXCEPTION 'a medicine order is written by a doctor of the admission''s department' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
    RAISE EXCEPTION 'a medicine order needs the allergy list reviewed in this admission' USING ERRCODE = 'HIS28';
  END IF;
  SELECT i.generic_id, i.dose_unit, g.high_alert INTO it
    FROM public.drug_item i JOIN public.drug_generic g ON g.id = i.generic_id
   WHERE i.id = NEW.item_id AND i.active AND i.in_formulary AND g.active;
  IF NOT FOUND OR it.generic_id <> NEW.generic_id OR it.dose_unit <> NEW.dose_unit OR it.high_alert <> NEW.high_alert THEN
    RAISE EXCEPTION 'a medicine order is for an active formulary drug, in its own dose unit, with its generic''s high-alert flag' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.status <> 'PENDING_VERIFY' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new medicine order waits for verification' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.start_at < now() - interval '16 minutes' OR NEW.start_at > now() + interval '24 hours 1 minute' THEN
    RAISE EXCEPTION 'an order starts from 15 minutes ago to 24 hours ahead' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.stop_at IS NOT NULL AND NEW.stop_at <> NEW.start_at + NEW.days * interval '24 hours' THEN
    RAISE EXCEPTION 'an order stops its days after it starts' USING ERRCODE = 'HIS28';
  END IF;
  SELECT max(s.version) INTO newest FROM public.drug_interaction_set s;
  IF NOT EXISTS (SELECT 1 FROM public.drug_interaction_set s WHERE s.id = NEW.interaction_set_id AND s.version = newest) THEN
    RAISE EXCEPTION 'an order is checked against the newest interaction list' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.replaces_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.ip_med_order o WHERE o.id = NEW.replaces_order_id AND o.admission_id = NEW.admission_id AND o.status = 'STOPPED') THEN
    RAISE EXCEPTION 'a changed order replaces a stopped order of the same admission' USING ERRCODE = 'HIS28';
  END IF;
  NEW.ordered_at := now();
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.ip_diet_order_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
    IF adm.unit_id IS NULL OR NOT (public.ipd_unit_may(adm.unit_id, uid, 'inpatient.diet.order') OR public.ip_departure_may(OLD.admission_id, uid)) THEN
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
END $function$;

CREATE OR REPLACE FUNCTION public.number_series_counter_used()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NEW.series = 'billing.receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.receipt r
                    WHERE r.receipt_no = 'RC-' || NEW.period || '-'
                                         || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a receipt number is handed out only with its receipt' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'billing.refund' THEN
    IF NOT EXISTS (SELECT 1 FROM public.billing_refund f
                    WHERE f.refund_no = 'RF-' || NEW.period || '-'
                                        || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a refund number is handed out only with its refund' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'inpatient.admission' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission a
                    WHERE a.admission_no = 'IP-' || NEW.period || '-'
                                           || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'an admission number is handed out only with its admission' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series IN ('billing.ip_bill.interim', 'billing.ip_bill.final') THEN
    IF NOT EXISTS (SELECT 1 FROM public.ip_bill b
                    WHERE b.number = (CASE WHEN NEW.series = 'billing.ip_bill.final' THEN 'FB-' ELSE 'IB-' END) || NEW.period || '-'
                                     || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a bill number is handed out only with its bill' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series = 'inpatient.gate_pass' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ip_gate_pass g
                    WHERE g.number = 'GP-' || NEW.period || '-'
                                     || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a gate pass number is handed out only with its gate pass' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series LIKE 'opd.token.%' THEN
    IF NEW.series !~ '^opd\.token\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NEW.period !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'an OPD token series names a doctor''s staff id and a hospital date' USING ERRCODE = 'HIS13';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.encounter e
                    WHERE e.doctor_staff_id = substr(NEW.series, 11)::uuid AND e.service_date = NEW.period::date
                      AND e.token_no = NEW.last_value) THEN
      RAISE EXCEPTION 'a token is handed out only with its visit' USING ERRCODE = 'HIS13';
    END IF;
  END IF;
  RETURN NULL;
END $function$;
