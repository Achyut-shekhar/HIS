-- Slice 25 (E6): a proposal that a death was recorded in error (approval kind inpatient.death_void; the approval's subject is the proposal, so a rejected proposal does not
-- close the door). Insert-only. The end record's VOIDED guard (ip_end_record_guard) now reads the approval through the proposal.

-- CreateTable
CREATE TABLE "ip_death_void_proposal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "end_record_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "proposed_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_death_void_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ip_death_void_proposal_end_record_id_idx" ON "ip_death_void_proposal"("end_record_id");

-- AddForeignKey
ALTER TABLE "ip_death_void_proposal" ADD CONSTRAINT "ip_death_void_proposal_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_void_proposal" ADD CONSTRAINT "ip_death_void_proposal_proposed_by_staff_id_fkey" FOREIGN KEY ("proposed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE ip_death_void_proposal ADD CONSTRAINT ip_death_void_proposal_shape CHECK (char_length(btrim(reason)) >= 20);
SELECT his_enable_audit('ip_death_void_proposal', 'full');
REVOKE ALL ON ip_death_void_proposal FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_death_void_proposal TO his_app;

CREATE FUNCTION ip_death_void_proposal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  er record;
  adm record;
  d record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a proposal never changes' USING ERRCODE = 'HIS33';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT r.kind, r.status, r.admission_id INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  IF acting IS NULL OR NOT FOUND OR er.kind <> 'DEATH' OR er.status <> 'RECORDED' OR NEW.proposed_by_staff_id <> acting THEN
    RAISE EXCEPTION 'a correction is proposed by the signed-in doctor for a death that is recorded' USING ERRCODE = 'HIS33';
  END IF;
  SELECT a.status INTO adm FROM public.admission a WHERE a.id = er.admission_id;
  SELECT x.body_left_at INTO d FROM public.ip_death_detail x WHERE x.end_record_id = NEW.end_record_id;
  IF adm.status <> 'IN_WARD' OR d.body_left_at IS NOT NULL THEN
    RAISE EXCEPTION 'a death is corrected only before the body has left the ward' USING ERRCODE = 'HIS33';
  END IF;
  IF NOT public.ip_death_doctor_may(er.admission_id, uid, 'inpatient.death.void.propose') THEN
    RAISE EXCEPTION 'a correction is proposed by a treating doctor or the head of department' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_death_void_proposal_guard() FROM PUBLIC;
CREATE TRIGGER ip_death_void_proposal_guard BEFORE INSERT OR UPDATE ON ip_death_void_proposal FOR EACH ROW EXECUTE FUNCTION ip_death_void_proposal_guard();

-- ip_end_record_guard: re-created from its latest definition (stay_end_guards) with one change: the approved request's subject is the proposal of this death, and the
-- reason written on the record is the proposal's.
CREATE OR REPLACE FUNCTION ip_end_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
  perm text;
  ok boolean;
  bal bigint;
  free_cols text[] := ARRAY['status', 'version', 'ended_at', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'voided_at', 'voided_by_staff_id',
                            'void_reason', 'void_approval_request_id', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'an end record is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT a.status, a.patient_id, a.encounter_id, a.ward_arrived_at, a.payer_kind INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a stay ends in one of these ways only for a patient in the ward' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.recorded_by_staff_id <> acting THEN
      RAISE EXCEPTION 'an end record is written by the signed-in person' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.kind = 'ABSCONDED' THEN
      ok := public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.abscond.record');
    ELSE
      perm := CASE NEW.kind WHEN 'LAMA' THEN 'inpatient.lama.record' WHEN 'REFERRED' THEN 'inpatient.referral_out.record' ELSE 'inpatient.death.record' END;
      ok := public.ipd_doctor_may(adm.encounter_id, uid, perm);
    END IF;
    IF NOT coalesce(ok, false) THEN
      RAISE EXCEPTION 'this end is recorded by a doctor of the patient (an absconding by the nurse of the ward)' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.status <> 'RECORDED' OR NEW.version <> 0 OR NEW.ended_at IS NOT NULL OR NEW.withdrawn_at IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new end record is RECORDED, version 0' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.event_at > now() + interval '2 minutes' OR NEW.event_at < adm.ward_arrived_at THEN
      RAISE EXCEPTION 'the time of the event is not in the future and not before the patient reached the ward' USING ERRCODE = 'HIS33';
    END IF;
    bal := public.admission_balance_paise(NEW.admission_id);
    NEW.balance_paise := bal;
    NEW.dues_status := CASE WHEN adm.payer_kind = 'PANEL' THEN 'PANEL' WHEN bal >= 0 THEN 'SETTLED' ELSE 'OUTSTANDING' END;
    NEW.recorded_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE: only a RECORDED record moves, to ENDED, WITHDRAWN or VOIDED.
  IF (to_jsonb(NEW) - free_cols) IS DISTINCT FROM (to_jsonb(OLD) - free_cols) THEN
    RAISE EXCEPTION 'what an end record says never changes' USING ERRCODE = 'HIS33';
  END IF;
  IF OLD.status <> 'RECORDED' OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'only a recorded end changes, and each change moves its version by one' USING ERRCODE = 'HIS33';
  END IF;
  SELECT a.status, a.encounter_id INTO adm FROM public.admission a WHERE a.id = OLD.admission_id;
  IF NEW.status = 'ENDED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = OLD.admission_id AND e.end_record_id = OLD.id AND e.ended_at = now())
       OR (to_jsonb(NEW) - ARRAY['status', 'version', 'ended_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'ended_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an end is marked ended in the transaction that ends the stay' USING ERRCODE = 'HIS33';
    END IF;
    NEW.ended_at := now();
  ELSIF NEW.status = 'WITHDRAWN' THEN
    IF adm.status <> 'IN_WARD' OR NEW.withdrawn_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a LAMA or a referral is withdrawn by the signed-in doctor while the patient is in the ward' USING ERRCODE = 'HIS33';
    END IF;
    perm := CASE OLD.kind WHEN 'LAMA' THEN 'inpatient.lama.record' WHEN 'REFERRED' THEN 'inpatient.referral_out.record' END;
    IF perm IS NULL OR NOT public.ipd_doctor_may(adm.encounter_id, uid, perm) THEN
      RAISE EXCEPTION 'a LAMA or a referral is withdrawn by a doctor of the patient' USING ERRCODE = 'HIS33';
    END IF;
    NEW.withdrawn_at := now();
  ELSIF NEW.status = 'VOIDED' THEN
    IF OLD.kind <> 'DEATH' OR adm.status <> 'IN_WARD' OR NEW.voided_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a death is voided, before the body leaves the ward, by the person who decided the approval' USING ERRCODE = 'HIS33';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r WHERE r.id = NEW.void_approval_request_id AND r.kind = 'inpatient.death_void'
                    AND r.status = 'APPROVED' AND EXISTS (SELECT 1 FROM public.ip_death_void_proposal p WHERE p.id = r.subject_id AND p.end_record_id = OLD.id AND p.reason = NEW.void_reason)) THEN
      RAISE EXCEPTION 'a death is voided on an approved request' USING ERRCODE = 'HIS33';
    END IF;
    NEW.voided_at := now();
  ELSE
    RAISE EXCEPTION 'this change of an end record is not allowed' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_end_record_guard() FROM PUBLIC;
