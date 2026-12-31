-- Slice 24 (planned discharge), D2 to D4: the discharge advice, the discharge summary in versions and the two clearances (guard SQLSTATE HIS32).
-- CreateTable
CREATE TABLE "ip_discharge_advice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'LIVE',
    "advice_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expected_departure_at" TIMESTAMPTZ(6) NOT NULL,
    "note" VARCHAR(300),
    "advised_by_staff_id" UUID NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "withdrawn_at" TIMESTAMPTZ(6),
    "withdrawn_by_staff_id" UUID,
    "withdraw_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_discharge_advice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_discharge_summary_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'DRAFT',
    "sections" JSONB NOT NULL DEFAULT '{}',
    "frozen" JSONB,
    "based_on_version_no" INTEGER,
    "amendment_reason" VARCHAR(300),
    "drafted_by_staff_id" UUID NOT NULL,
    "drafted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signed_by_staff_id" UUID,
    "signed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_discharge_summary_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_discharge_clearance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "ticks" JSONB,
    "recorded_by_staff_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMPTZ(6),
    "undone_by_staff_id" UUID,
    "undo_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_discharge_clearance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ip_discharge_advice_admission_id_advice_at_idx" ON "ip_discharge_advice"("admission_id", "advice_at");

-- CreateIndex
CREATE INDEX "ip_discharge_advice_patient_id_idx" ON "ip_discharge_advice"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_discharge_advice_one_live" ON "ip_discharge_advice"("admission_id") WHERE ((status)::text = 'LIVE'::text);

-- CreateIndex
CREATE INDEX "ip_discharge_summary_version_patient_id_idx" ON "ip_discharge_summary_version"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_discharge_summary_version_admission_id_version_no_key" ON "ip_discharge_summary_version"("admission_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "ip_discharge_summary_one_draft" ON "ip_discharge_summary_version"("admission_id") WHERE ((status)::text = 'DRAFT'::text);

-- CreateIndex
CREATE INDEX "ip_discharge_clearance_admission_id_idx" ON "ip_discharge_clearance"("admission_id");

-- CreateIndex
CREATE INDEX "ip_discharge_clearance_patient_id_idx" ON "ip_discharge_clearance"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_discharge_clearance_one_live" ON "ip_discharge_clearance"("admission_id", "kind") WHERE (undone_at IS NULL);

-- AddForeignKey
ALTER TABLE "ip_discharge_advice" ADD CONSTRAINT "ip_discharge_advice_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_advice" ADD CONSTRAINT "ip_discharge_advice_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_advice" ADD CONSTRAINT "ip_discharge_advice_advised_by_staff_id_fkey" FOREIGN KEY ("advised_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_advice" ADD CONSTRAINT "ip_discharge_advice_withdrawn_by_staff_id_fkey" FOREIGN KEY ("withdrawn_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_summary_version" ADD CONSTRAINT "ip_discharge_summary_version_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_summary_version" ADD CONSTRAINT "ip_discharge_summary_version_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_summary_version" ADD CONSTRAINT "ip_discharge_summary_version_drafted_by_staff_id_fkey" FOREIGN KEY ("drafted_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_summary_version" ADD CONSTRAINT "ip_discharge_summary_version_signed_by_staff_id_fkey" FOREIGN KEY ("signed_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_clearance" ADD CONSTRAINT "ip_discharge_clearance_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_clearance" ADD CONSTRAINT "ip_discharge_clearance_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_clearance" ADD CONSTRAINT "ip_discharge_clearance_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_discharge_clearance" ADD CONSTRAINT "ip_discharge_clearance_undone_by_staff_id_fkey" FOREIGN KEY ("undone_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---- Shapes
ALTER TABLE ip_discharge_advice
  ADD CONSTRAINT ip_discharge_advice_shape CHECK (
    version >= 0 AND status IN ('LIVE', 'WITHDRAWN')
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 300))
    AND jsonb_typeof(changes) = 'array' AND jsonb_array_length(changes) <= 50 AND octet_length(changes::text) <= 40000
    AND ((status = 'LIVE' AND withdrawn_at IS NULL AND withdrawn_by_staff_id IS NULL AND withdraw_reason IS NULL)
      OR (status = 'WITHDRAWN' AND withdrawn_at IS NOT NULL AND withdrawn_by_staff_id IS NOT NULL AND withdrawn_at >= advice_at
          AND withdraw_reason IS NOT NULL AND his_is_clean_text(withdraw_reason) AND char_length(withdraw_reason) BETWEEN 10 AND 300)));

ALTER TABLE ip_discharge_summary_version
  ADD CONSTRAINT ip_discharge_summary_version_shape CHECK (
    version >= 0 AND version_no BETWEEN 1 AND 1000 AND status IN ('DRAFT', 'SIGNED')
    AND jsonb_typeof(sections) = 'object' AND octet_length(sections::text) <= 60000
    AND (frozen IS NULL OR (jsonb_typeof(frozen) = 'object' AND octet_length(frozen::text) <= 120000))
    AND ((version_no = 1 AND amendment_reason IS NULL AND based_on_version_no IS NULL)
      OR (version_no > 1 AND based_on_version_no IS NOT NULL AND based_on_version_no < version_no
          AND amendment_reason IS NOT NULL AND his_is_clean_text(amendment_reason) AND char_length(amendment_reason) BETWEEN 10 AND 300))
    AND ((status = 'DRAFT' AND signed_by_staff_id IS NULL AND signed_at IS NULL AND frozen IS NULL)
      OR (status = 'SIGNED' AND signed_by_staff_id IS NOT NULL AND signed_at IS NOT NULL AND frozen IS NOT NULL)));

ALTER TABLE ip_discharge_clearance
  ADD CONSTRAINT ip_discharge_clearance_shape CHECK (
    version >= 0 AND kind IN ('NURSING', 'PHARMACY')
    AND ((kind = 'NURSING' AND ticks IS NOT NULL AND jsonb_typeof(ticks) = 'object' AND octet_length(ticks::text) <= 500)
      OR (kind = 'PHARMACY' AND ticks IS NULL))
    AND ((undone_at IS NULL AND undone_by_staff_id IS NULL AND undo_reason IS NULL)
      OR (undone_at IS NOT NULL AND undone_by_staff_id IS NOT NULL AND undone_at >= recorded_at
          AND undo_reason IS NOT NULL AND his_is_clean_text(undo_reason) AND char_length(undo_reason) BETWEEN 10 AND 300)));

SELECT his_enable_audit('ip_discharge_advice', 'full');
SELECT his_enable_audit('ip_discharge_summary_version', 'full');
SELECT his_enable_audit('ip_discharge_clearance', 'full');

REVOKE ALL ON ip_discharge_advice, ip_discharge_summary_version, ip_discharge_clearance FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_discharge_advice, ip_discharge_summary_version, ip_discharge_clearance TO his_app;
-- Never DELETE. An advice changes by a changed expected time or its withdrawal; a summary version by being saved as a draft or signed (then frozen);
-- a clearance only by being undone.
GRANT UPDATE (status, expected_departure_at, changes, withdrawn_at, withdrawn_by_staff_id, withdraw_reason, version) ON ip_discharge_advice TO his_app;
GRANT UPDATE (status, sections, frozen, signed_by_staff_id, signed_at, version) ON ip_discharge_summary_version TO his_app;
GRANT UPDATE (undone_at, undone_by_staff_id, undo_reason, version) ON ip_discharge_clearance TO his_app;

-- ---- Helpers (SECURITY DEFINER helper functions only; the trigger functions are not)
-- The signer of a discharge summary (DC1): holds inpatient.discharge.summary.sign hospital-wide (with a verified registration: his_mlc_has_permission checks it
-- through his_user_may_hold_role) AND is the admission's consultant, or holds the head_of_department role (live) with a staff record in the admission's department.
CREATE FUNCTION ipd_may_sign_discharge(p_admission uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.his_mlc_has_permission(u.id, 'inpatient.discharge.summary.sign', NULL)
       AND (a.consultant_staff_id = u.staff_id
            OR (s.department_id = a.department_id AND EXISTS (
                  SELECT 1 FROM public.user_role ur JOIN public.role r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
                     AND r.code = 'head_of_department' AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)))
      FROM public.admission a
      JOIN public.app_user u ON u.id = p_user
      JOIN public.staff s ON s.id = u.staff_id
     WHERE a.id = p_admission AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_may_sign_discharge(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_may_sign_discharge(uuid, uuid) TO his_app;

-- Whether a gate pass has been issued for the admission (one that is not void). The gate pass table comes with the gate pass part of this slice; until
-- it exists the answer is false. The advice cannot be withdrawn and a clearance cannot be undone once it is true.
CREATE FUNCTION ip_gate_pass_issued(p_admission uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  issued boolean := false;
BEGIN
  IF to_regclass('public.ip_gate_pass') IS NULL THEN RETURN false; END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.ip_gate_pass WHERE admission_id = $1 AND status IN (''VALID'', ''USED''))' INTO issued USING p_admission;
  RETURN issued;
END $$;
REVOKE ALL ON FUNCTION ip_gate_pass_issued(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_gate_pass_issued(uuid) TO his_app;

-- ---- The advice (HIS32). INSERT: for an admission IN_WARD, by a doctor of the admission (inpatient.discharge.advise: the department's doctor or the ICU
-- doctor of the unit), the signed-in person; the expected departure not more than 5 minutes back and not more than 7 days ahead; the time of advice is
-- the database's. UPDATE: a changed expected time (kept in `changes`, same limits) or the withdrawal (with a reason, while no gate pass exists); nothing else.
CREATE FUNCTION ip_discharge_advice_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
  last_change jsonb;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'discharge is advised only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.discharge.advise') THEN
    RAISE EXCEPTION 'discharge is advised by a doctor of the patient' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'LIVE' THEN
      RAISE EXCEPTION 'a withdrawn discharge advice is frozen' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a discharge advice moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'LIVE' THEN
      IF (to_jsonb(NEW) - (ARRAY['expected_departure_at', 'changes', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['expected_departure_at', 'changes', 'version'] || keep)) THEN
        RAISE EXCEPTION 'a change of the expected departure changes only that' USING ERRCODE = 'HIS32';
      END IF;
      IF NEW.expected_departure_at < now() - interval '6 minutes' OR NEW.expected_departure_at > now() + interval '7 days 1 minute' THEN
        RAISE EXCEPTION 'the expected departure is not more than 5 minutes back nor 7 days ahead' USING ERRCODE = 'HIS32';
      END IF;
      IF NEW.expected_departure_at = OLD.expected_departure_at
         OR jsonb_array_length(NEW.changes) <> jsonb_array_length(OLD.changes) + 1
         OR left(NEW.changes::text, length(OLD.changes::text) - 1) IS DISTINCT FROM left(OLD.changes::text, length(OLD.changes::text) - 1) THEN
        RAISE EXCEPTION 'a changed expected departure is kept on the advice, once, with its old time' USING ERRCODE = 'HIS32';
      END IF;
      last_change := NEW.changes -> (jsonb_array_length(NEW.changes) - 1);
      IF last_change ->> 'byStaffId' IS DISTINCT FROM acting::text
         OR (last_change ->> 'previousExpectedDepartureAt')::timestamptz IS DISTINCT FROM OLD.expected_departure_at
         OR (last_change ->> 'at')::timestamptz NOT BETWEEN now() - interval '1 minute' AND now() + interval '1 minute' THEN
        RAISE EXCEPTION 'a change of the expected departure is recorded by the signed-in person with the old time' USING ERRCODE = 'HIS32';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.status = 'WITHDRAWN' THEN
      IF (to_jsonb(NEW) - (ARRAY['status', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'version'] || keep))
         IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'version'] || keep)) THEN
        RAISE EXCEPTION 'a withdrawal changes only the withdrawal' USING ERRCODE = 'HIS32';
      END IF;
      IF NEW.withdrawn_by_staff_id <> acting THEN
        RAISE EXCEPTION 'a withdrawal is recorded by the signed-in person' USING ERRCODE = 'HIS32';
      END IF;
      IF public.ip_gate_pass_issued(NEW.admission_id) THEN
        RAISE EXCEPTION 'discharge advice cannot be withdrawn once the gate pass is issued' USING ERRCODE = 'HIS32';
      END IF;
      NEW.withdrawn_at := now();
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a discharge advice is changed or withdrawn, nothing else' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a discharge advice is for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.advised_by_staff_id <> acting OR NEW.status <> 'LIVE' OR NEW.version <> 0 OR NEW.changes <> '[]'::jsonb THEN
    RAISE EXCEPTION 'a discharge advice is given, live, by the signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.expected_departure_at < now() - interval '6 minutes' OR NEW.expected_departure_at > now() + interval '7 days 1 minute' THEN
    RAISE EXCEPTION 'the expected departure is not more than 5 minutes back nor 7 days ahead' USING ERRCODE = 'HIS32';
  END IF;
  NEW.advice_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_discharge_advice_guard() FROM PUBLIC;
CREATE TRIGGER ip_discharge_advice_guard BEFORE INSERT OR UPDATE ON ip_discharge_advice
  FOR EACH ROW EXECUTE FUNCTION ip_discharge_advice_guard();

-- ---- The summary version (HIS32). INSERT: for an admission IN_WARD, by a doctor of the admission (inpatient.discharge.summary.write), the signed-in person;
-- a draft, version number one more than the latest (an amendment, version 2 and up, is based on the latest signed version and has a reason). UPDATE: a draft
-- is saved (sections only) by a doctor of the admission, or signed by the consultant or the department's head (ipd_may_sign_discharge) when the advice is live
-- and it has a final diagnosis, the course and the condition; a signed version never changes again.
CREATE FUNCTION ip_discharge_summary_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
  latest record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'SIGNED' THEN
    RAISE EXCEPTION 'a signed discharge summary version is frozen: amend it as a new version' USING ERRCODE = 'HIS32';
  END IF;
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'the discharge summary is written only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'the discharge summary is written by a signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a summary version moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'DRAFT' THEN
      IF NOT public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.discharge.summary.write') THEN
        RAISE EXCEPTION 'the discharge summary is drafted by a doctor of the patient' USING ERRCODE = 'HIS32';
      END IF;
      IF (to_jsonb(NEW) - (ARRAY['sections', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['sections', 'version'] || keep)) THEN
        RAISE EXCEPTION 'saving a draft changes only its sections' USING ERRCODE = 'HIS32';
      END IF;
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - (ARRAY['status', 'frozen', 'signed_by_staff_id', 'signed_at', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'frozen', 'signed_by_staff_id', 'signed_at', 'version'] || keep)) THEN
      RAISE EXCEPTION 'signing changes only the signature and the frozen parts' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT public.ipd_may_sign_discharge(NEW.admission_id, uid) THEN
      RAISE EXCEPTION 'the discharge summary is signed by the admission''s consultant or the head of its department' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.signed_by_staff_id <> acting THEN
      RAISE EXCEPTION 'a signature is the signed-in person''s' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ip_discharge_advice d WHERE d.admission_id = NEW.admission_id AND d.status = 'LIVE') THEN
      RAISE EXCEPTION 'the discharge summary is signed after discharge is advised' USING ERRCODE = 'HIS32';
    END IF;
    IF jsonb_typeof(NEW.sections -> 'finalDiagnoses') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.sections -> 'finalDiagnoses') = 0
       OR btrim(coalesce(NEW.sections ->> 'course', '')) = ''
       OR (NEW.sections ->> 'condition') IS NULL OR (NEW.sections ->> 'condition') NOT IN ('IMPROVED', 'STABLE', 'UNCHANGED', 'DETERIORATED') THEN
      RAISE EXCEPTION 'a discharge summary is signed with a final diagnosis, the course in hospital and the condition' USING ERRCODE = 'HIS32';
    END IF;
    NEW.signed_at := now();
    RETURN NEW;
  END IF;
  IF NOT public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.discharge.summary.write') THEN
    RAISE EXCEPTION 'the discharge summary is drafted by a doctor of the patient' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a discharge summary is for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.drafted_by_staff_id <> acting OR NEW.status <> 'DRAFT' OR NEW.version <> 0 OR NEW.frozen IS NOT NULL THEN
    RAISE EXCEPTION 'a discharge summary version starts as a draft by the signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  SELECT max(v.version_no) AS no INTO latest FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id;
  IF NEW.version_no <> coalesce(latest.no, 0) + 1 THEN
    RAISE EXCEPTION 'a summary version is numbered one after the latest' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.version_no > 1 AND NOT EXISTS (
       SELECT 1 FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id AND v.version_no = NEW.based_on_version_no AND v.status = 'SIGNED'
          AND v.version_no = latest.no) THEN
    RAISE EXCEPTION 'an amendment is based on the latest signed version' USING ERRCODE = 'HIS32';
  END IF;
  NEW.drafted_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_discharge_summary_guard() FROM PUBLIC;
CREATE TRIGGER ip_discharge_summary_guard BEFORE INSERT OR UPDATE ON ip_discharge_summary_version
  FOR EACH ROW EXECUTE FUNCTION ip_discharge_summary_guard();

-- ---- The clearances (HIS32). INSERT: for an admission IN_WARD with a live discharge advice. NURSING: by a nurse holding inpatient.discharge.clearance.nursing for
-- the unit of the patient's current bed, with all three ticks true, and no device in place. PHARMACY: by a holder of inpatient.discharge.clearance.pharmacy,
-- with no medicine return waiting for its check. UPDATE: only the undo (with a reason, by one who may record it, before the gate pass).
CREATE FUNCTION ip_discharge_clearance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
  perm text;
  may boolean;
BEGIN
  SELECT a.status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a discharge clearance is recorded only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  perm := CASE WHEN NEW.kind = 'NURSING' THEN 'inpatient.discharge.clearance.nursing' ELSE 'inpatient.discharge.clearance.pharmacy' END;
  may := acting IS NOT NULL AND CASE WHEN NEW.kind = 'NURSING' THEN public.ipd_unit_nurse_may(NEW.admission_id, uid, perm) ELSE public.ipd_pharmacist_may(uid, perm) END;
  IF NOT may THEN
    RAISE EXCEPTION 'a discharge clearance is recorded by the nurse of the patient''s unit or the pharmacy' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.undone_at IS NOT NULL THEN
      RAISE EXCEPTION 'an undone clearance is frozen' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a clearance moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF (to_jsonb(NEW) - (ARRAY['undone_at', 'undone_by_staff_id', 'undo_reason', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['undone_at', 'undone_by_staff_id', 'undo_reason', 'version'] || keep)) THEN
      RAISE EXCEPTION 'undoing a clearance changes only the undo' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.undone_by_staff_id <> acting THEN
      RAISE EXCEPTION 'an undo is recorded by the signed-in person' USING ERRCODE = 'HIS32';
    END IF;
    IF public.ip_gate_pass_issued(NEW.admission_id) THEN
      RAISE EXCEPTION 'a clearance cannot be undone once the gate pass is issued' USING ERRCODE = 'HIS32';
    END IF;
    NEW.undone_at := now();
    RETURN NEW;
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a clearance is for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.recorded_by_staff_id <> acting OR NEW.version <> 0 OR NEW.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'a clearance is recorded by the signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ip_discharge_advice d WHERE d.admission_id = NEW.admission_id AND d.status = 'LIVE') THEN
    RAISE EXCEPTION 'a clearance needs a live discharge advice' USING ERRCODE = 'HIS32';
  END IF;
  IF public.ip_gate_pass_issued(NEW.admission_id) THEN
    RAISE EXCEPTION 'no clearance is recorded once the gate pass is issued' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.kind = 'NURSING' THEN
    IF NOT (NEW.ticks = jsonb_build_object('linesAndDevicesRemoved', true, 'belongingsHandedOver', true, 'medicinesSentBack', true)) THEN
      RAISE EXCEPTION 'the nursing clearance needs every tick' USING ERRCODE = 'HIS32';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_device_episode d WHERE d.admission_id = NEW.admission_id AND d.status = 'IN_PLACE') THEN
      RAISE EXCEPTION 'a device is still in place: remove it first' USING ERRCODE = 'HIS32';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.ip_med_return r WHERE r.admission_id = NEW.admission_id AND r.status = 'PENDING_CHECK') THEN
    RAISE EXCEPTION 'a medicine return still waits for its check' USING ERRCODE = 'HIS32';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_discharge_clearance_guard() FROM PUBLIC;
CREATE TRIGGER ip_discharge_clearance_guard BEFORE INSERT OR UPDATE ON ip_discharge_clearance
  FOR EACH ROW EXECUTE FUNCTION ip_discharge_clearance_guard();
