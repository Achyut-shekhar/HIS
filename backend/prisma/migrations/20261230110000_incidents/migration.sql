-- CreateTable
CREATE TABLE "qa_incident" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(24) NOT NULL,
    "reported_by_staff_id" UUID NOT NULL,
    "reported_at" TIMESTAMPTZ(6) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "unit_id" UUID NOT NULL,
    "category" VARCHAR(24) NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "immediate_action" VARCHAR(2000),
    "reporter_harm" VARCHAR(10) NOT NULL,
    "patient_id" UUID,
    "patient_uhid_entered" VARCHAR(20),
    "status" VARCHAR(18) NOT NULL DEFAULT 'REPORTED',
    "graded_harm" VARCHAR(10),
    "graded_category" VARCHAR(24),
    "graded_by_staff_id" UUID,
    "graded_at" TIMESTAMPTZ(6),
    "serious" BOOLEAN NOT NULL DEFAULT false,
    "investigator_staff_id" UUID,
    "investigation_due_on" DATE,
    "findings" VARCHAR(4000),
    "contributing_factors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "findings_by_staff_id" UUID,
    "findings_at" TIMESTAMPTZ(6),
    "closure_note" VARCHAR(2000),
    "closed_by_staff_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "declined_reason" VARCHAR(500),
    "duplicate_of_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_incident_action" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "incident_id" UUID NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "owner_staff_id" UUID NOT NULL,
    "due_on" DATE NOT NULL,
    "status" VARCHAR(8) NOT NULL DEFAULT 'OPEN',
    "done_note" VARCHAR(500),
    "done_at" TIMESTAMPTZ(6),
    "dropped_reason" VARCHAR(500),
    "dropped_by_staff_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_incident_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_incident_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "incident_id" UUID NOT NULL,
    "kind" VARCHAR(22) NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "by_staff_id" UUID NOT NULL,
    "note" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_incident_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "qa_incident_number_key" ON "qa_incident"("number");

-- CreateIndex
CREATE INDEX "qa_incident_reported_by_staff_id_reported_at_idx" ON "qa_incident"("reported_by_staff_id", "reported_at");

-- CreateIndex
CREATE INDEX "qa_incident_status_investigation_due_on_idx" ON "qa_incident"("status", "investigation_due_on");

-- CreateIndex
CREATE INDEX "qa_incident_investigator_staff_id_idx" ON "qa_incident"("investigator_staff_id");

-- CreateIndex
CREATE INDEX "qa_incident_reported_at_idx" ON "qa_incident"("reported_at");

-- CreateIndex
CREATE INDEX "qa_incident_patient_id_idx" ON "qa_incident"("patient_id");

-- CreateIndex
CREATE INDEX "qa_incident_action_incident_id_idx" ON "qa_incident_action"("incident_id");

-- CreateIndex
CREATE INDEX "qa_incident_action_owner_staff_id_status_idx" ON "qa_incident_action"("owner_staff_id", "status");

-- CreateIndex
CREATE INDEX "qa_incident_action_status_due_on_idx" ON "qa_incident_action"("status", "due_on");

-- CreateIndex
CREATE INDEX "qa_incident_event_incident_id_at_idx" ON "qa_incident_event"("incident_id", "at");

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_reported_by_staff_id_fkey" FOREIGN KEY ("reported_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_graded_by_staff_id_fkey" FOREIGN KEY ("graded_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_investigator_staff_id_fkey" FOREIGN KEY ("investigator_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_findings_by_staff_id_fkey" FOREIGN KEY ("findings_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_closed_by_staff_id_fkey" FOREIGN KEY ("closed_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident" ADD CONSTRAINT "qa_incident_duplicate_of_id_fkey" FOREIGN KEY ("duplicate_of_id") REFERENCES "qa_incident"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident_action" ADD CONSTRAINT "qa_incident_action_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "qa_incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident_action" ADD CONSTRAINT "qa_incident_action_owner_staff_id_fkey" FOREIGN KEY ("owner_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident_action" ADD CONSTRAINT "qa_incident_action_dropped_by_staff_id_fkey" FOREIGN KEY ("dropped_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident_event" ADD CONSTRAINT "qa_incident_event_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "qa_incident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_incident_event" ADD CONSTRAINT "qa_incident_event_by_staff_id_fkey" FOREIGN KEY ("by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---- Slice 34 (E2, E6): incident reporting. Shapes, audit, grants and the guards (HIS42).
-- The reporter's identity is confidential (QG5): nothing here is readable by his_report, and the guards below keep what the reporter wrote unchangeable.

-- ---- Shapes
ALTER TABLE qa_incident ADD CONSTRAINT qa_incident_shape CHECK (
  version >= 0
  AND number ~ '^IR-[0-9]{4}-[0-9]{6,}$'
  AND category IN ('PATIENT_FALL','MEDICATION_ERROR','PATIENT_IDENTIFICATION','PRESSURE_INJURY','SHARPS_INJURY','EQUIPMENT_FAILURE','INFECTION','VIOLENCE','PROCEDURE_SURGERY','BLOOD_TRANSFUSION','DIET','DOCUMENTATION','SECURITY_PROPERTY','FIRE_SAFETY','OTHER')
  AND (graded_category IS NULL OR graded_category IN ('PATIENT_FALL','MEDICATION_ERROR','PATIENT_IDENTIFICATION','PRESSURE_INJURY','SHARPS_INJURY','EQUIPMENT_FAILURE','INFECTION','VIOLENCE','PROCEDURE_SURGERY','BLOOD_TRANSFUSION','DIET','DOCUMENTATION','SECURITY_PROPERTY','FIRE_SAFETY','OTHER'))
  AND reporter_harm IN ('NEAR_MISS','NO_HARM','MILD','MODERATE','SEVERE','DEATH')
  AND (graded_harm IS NULL OR graded_harm IN ('NEAR_MISS','NO_HARM','MILD','MODERATE','SEVERE','DEATH'))
  AND status IN ('REPORTED','INVESTIGATING','FINDINGS_RECORDED','CLOSED','DECLINED')
  AND his_is_clean_text(description) AND char_length(btrim(description)) BETWEEN 10 AND 4000
  AND (immediate_action IS NULL OR (his_is_clean_text(immediate_action) AND char_length(btrim(immediate_action)) BETWEEN 1 AND 2000))
  AND (patient_uhid_entered IS NULL OR (his_is_clean_text(patient_uhid_entered) AND char_length(btrim(patient_uhid_entered)) BETWEEN 1 AND 20))
  AND contributing_factors IS NOT NULL
  AND contributing_factors <@ ARRAY['COMMUNICATION','TRAINING_COMPETENCE','STAFFING_WORKLOAD','POLICY_PROCEDURE','EQUIPMENT','ENVIRONMENT','PATIENT_FACTORS','MEDICATION_SUPPLY_LABELLING','DOCUMENTATION','OTHER']::text[]
  AND cardinality(contributing_factors) <= 10
  AND (findings IS NULL OR (his_is_clean_text(findings) AND char_length(btrim(findings)) BETWEEN 10 AND 4000))
  AND (closure_note IS NULL OR (his_is_clean_text(closure_note) AND char_length(btrim(closure_note)) BETWEEN 10 AND 2000))
  AND (declined_reason IS NULL OR (his_is_clean_text(declined_reason) AND char_length(btrim(declined_reason)) BETWEEN 3 AND 500))
  AND ((graded_harm IS NULL) = (graded_category IS NULL)) AND ((graded_harm IS NULL) = (graded_by_staff_id IS NULL)) AND ((graded_harm IS NULL) = (graded_at IS NULL))
  AND ((findings IS NULL) = (findings_by_staff_id IS NULL)) AND ((findings IS NULL) = (findings_at IS NULL))
  AND ((closure_note IS NULL) = (closed_by_staff_id IS NULL)) AND ((closure_note IS NULL) = (closed_at IS NULL))
  AND (duplicate_of_id IS NULL OR (status = 'DECLINED' AND duplicate_of_id <> id))
  AND CASE status
        WHEN 'REPORTED' THEN graded_harm IS NULL AND investigator_staff_id IS NULL AND investigation_due_on IS NULL AND findings IS NULL AND cardinality(contributing_factors) = 0
                             AND closure_note IS NULL AND declined_reason IS NULL
        WHEN 'INVESTIGATING' THEN graded_harm IS NOT NULL AND investigator_staff_id IS NOT NULL AND investigation_due_on IS NOT NULL AND findings IS NULL
                                  AND cardinality(contributing_factors) = 0 AND closure_note IS NULL AND declined_reason IS NULL
        WHEN 'FINDINGS_RECORDED' THEN graded_harm IS NOT NULL AND investigator_staff_id IS NOT NULL AND investigation_due_on IS NOT NULL AND findings IS NOT NULL
                                      AND cardinality(contributing_factors) >= 1 AND closure_note IS NULL AND declined_reason IS NULL
        WHEN 'CLOSED' THEN graded_harm IS NOT NULL AND investigator_staff_id IS NOT NULL AND investigation_due_on IS NOT NULL AND findings IS NOT NULL
                           AND cardinality(contributing_factors) >= 1 AND closure_note IS NOT NULL AND declined_reason IS NULL
        ELSE declined_reason IS NOT NULL AND findings IS NULL AND closure_note IS NULL
      END);
ALTER TABLE qa_incident_action ADD CONSTRAINT qa_incident_action_shape CHECK (
  version >= 0 AND status IN ('OPEN','DONE','DROPPED')
  AND his_is_clean_text(description) AND char_length(btrim(description)) BETWEEN 3 AND 1000
  AND (done_note IS NULL OR (his_is_clean_text(done_note) AND char_length(btrim(done_note)) BETWEEN 3 AND 500))
  AND (dropped_reason IS NULL OR (his_is_clean_text(dropped_reason) AND char_length(btrim(dropped_reason)) BETWEEN 3 AND 500))
  AND CASE status
        WHEN 'OPEN' THEN done_note IS NULL AND done_at IS NULL AND dropped_reason IS NULL AND dropped_by_staff_id IS NULL
        WHEN 'DONE' THEN done_note IS NOT NULL AND done_at IS NOT NULL AND dropped_reason IS NULL AND dropped_by_staff_id IS NULL
        ELSE dropped_reason IS NOT NULL AND dropped_by_staff_id IS NOT NULL AND done_note IS NULL AND done_at IS NULL
      END);
ALTER TABLE qa_incident_event ADD CONSTRAINT qa_incident_event_shape CHECK (
  kind IN ('REPORTED','GRADED','INVESTIGATOR_CHANGED','DUE_DATE_CHANGED','FINDINGS_RECORDED','ACTION_ADDED','ACTION_DONE','ACTION_DROPPED','NOTE_ADDED','CLOSED','DECLINED')
  AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 1000)));

-- ---- Audit and grants. Never DELETE. The reporter's columns have no UPDATE grant at all; the guard refuses a change of them as well.
SELECT his_enable_audit('qa_incident', 'full');
SELECT his_enable_audit('qa_incident_action', 'full');
SELECT his_enable_audit('qa_incident_event', 'full');
REVOKE ALL ON qa_incident, qa_incident_action, qa_incident_event FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON qa_incident, qa_incident_action, qa_incident_event TO his_app;
GRANT UPDATE (status, version, graded_harm, graded_category, graded_by_staff_id, graded_at, serious, investigator_staff_id, investigation_due_on, findings, contributing_factors,
              findings_by_staff_id, findings_at, closure_note, closed_by_staff_id, closed_at, declined_reason, duplicate_of_id) ON qa_incident TO his_app;
GRANT UPDATE (status, version, done_note, done_at, dropped_reason, dropped_by_staff_id) ON qa_incident_action TO his_app;

-- ---- The guards (HIS42). They mirror shared/src/incident-rules.js (the machine, who may act, the serious rule, the due-date and 90-day limits); a test proves both agree.
-- 1. The incident.
CREATE FUNCTION qa_incident_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  manage boolean;
  today date := public.hospital_today();
  common text[] := ARRAY['version', 'updated_at', 'updated_by_id'];
  allowed text[];
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an incident is never deleted' USING ERRCODE = 'HIS42'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'an incident is written by a signed-in member of staff' USING ERRCODE = 'HIS42'; END IF;
  manage := public.ipd_pharmacist_may(uid, 'quality.incident.manage');
  IF TG_OP = 'INSERT' THEN
    IF NEW.reported_by_staff_id <> actor THEN RAISE EXCEPTION 'an incident is reported by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.status <> 'REPORTED' OR NEW.version <> 0 THEN RAISE EXCEPTION 'an incident is reported as REPORTED' USING ERRCODE = 'HIS42'; END IF;
    NEW.reported_at := now();
    IF NEW.occurred_at > NEW.reported_at THEN RAISE EXCEPTION 'the time of the event cannot be in the future' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.reported_at - NEW.occurred_at > interval '2160 hours' THEN RAISE EXCEPTION 'an incident is reported within 90 days of the event' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.duplicate_of_id IS NOT NULL THEN RAISE EXCEPTION 'a new incident is not a duplicate' USING ERRCODE = 'HIS42'; END IF;
    NEW.serious := NEW.reporter_harm IN ('SEVERE', 'DEATH');
    RETURN NEW;
  END IF;
  -- Update: what the reporter wrote never changes, and nothing changes after CLOSED or DECLINED.
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'graded_harm', 'graded_category', 'graded_by_staff_id', 'graded_at', 'serious', 'investigator_staff_id', 'investigation_due_on', 'findings',
                            'contributing_factors', 'findings_by_staff_id', 'findings_at', 'closure_note', 'closed_by_staff_id', 'closed_at', 'declined_reason', 'duplicate_of_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'version', 'graded_harm', 'graded_category', 'graded_by_staff_id', 'graded_at', 'serious', 'investigator_staff_id', 'investigation_due_on', 'findings',
                            'contributing_factors', 'findings_by_staff_id', 'findings_at', 'closure_note', 'closed_by_staff_id', 'closed_at', 'declined_reason', 'duplicate_of_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what the reporter wrote never changes' USING ERRCODE = 'HIS42';
  END IF;
  IF OLD.status IN ('CLOSED', 'DECLINED') THEN RAISE EXCEPTION 'a closed or declined incident does not change' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.version <> OLD.version + 1 THEN RAISE EXCEPTION 'each change of an incident moves its version by one' USING ERRCODE = 'HIS42'; END IF;
  IF actor = OLD.reported_by_staff_id THEN
    RAISE EXCEPTION 'the reporter does not grade, investigate, record findings on, decline or close their own report' USING ERRCODE = 'HIS42';
  END IF;

  IF OLD.status = 'REPORTED' AND NEW.status = 'INVESTIGATING' THEN
    allowed := common || ARRAY['status', 'graded_harm', 'graded_category', 'graded_by_staff_id', 'graded_at', 'serious', 'investigator_staff_id', 'investigation_due_on'];
    IF NOT manage THEN RAISE EXCEPTION 'an incident is graded by the quality team' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.graded_by_staff_id IS DISTINCT FROM actor OR NEW.graded_harm IS NULL OR NEW.graded_category IS NULL THEN RAISE EXCEPTION 'an incident is graded by the signed-in person with a harm and a category' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.investigator_staff_id = OLD.reported_by_staff_id THEN RAISE EXCEPTION 'the reporter cannot investigate their own report' USING ERRCODE = 'HIS42'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.app_user u ON u.staff_id = s.id WHERE s.id = NEW.investigator_staff_id AND s.status IN ('ACTIVE', 'NOTICE') AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())) THEN
      RAISE EXCEPTION 'the investigator is a member of staff with a live login who has not left' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.investigation_due_on < today OR NEW.investigation_due_on > today + 90 THEN RAISE EXCEPTION 'the investigation is due from today to 90 days ahead' USING ERRCODE = 'HIS42'; END IF;
    NEW.graded_at := now();
    NEW.serious := OLD.serious OR NEW.graded_harm IN ('SEVERE', 'DEATH');
  ELSIF OLD.status = 'INVESTIGATING' AND NEW.status = 'INVESTIGATING' THEN
    allowed := common || ARRAY['investigator_staff_id', 'investigation_due_on'];
    IF NOT manage THEN RAISE EXCEPTION 'the investigator and the due date are changed by the quality team' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.investigator_staff_id IS NOT DISTINCT FROM OLD.investigator_staff_id AND NEW.investigation_due_on IS NOT DISTINCT FROM OLD.investigation_due_on THEN
      RAISE EXCEPTION 'this change of an incident is not allowed' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.investigator_staff_id IS DISTINCT FROM OLD.investigator_staff_id THEN
      IF NEW.investigator_staff_id = OLD.reported_by_staff_id THEN RAISE EXCEPTION 'the reporter cannot investigate their own report' USING ERRCODE = 'HIS42'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.app_user u ON u.staff_id = s.id WHERE s.id = NEW.investigator_staff_id AND s.status IN ('ACTIVE', 'NOTICE') AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())) THEN
        RAISE EXCEPTION 'the investigator is a member of staff with a live login who has not left' USING ERRCODE = 'HIS42';
      END IF;
    END IF;
    IF NEW.investigation_due_on IS DISTINCT FROM OLD.investigation_due_on AND (NEW.investigation_due_on < today OR NEW.investigation_due_on > today + 90) THEN
      RAISE EXCEPTION 'the investigation is due from today to 90 days ahead' USING ERRCODE = 'HIS42';
    END IF;
  ELSIF OLD.status = 'INVESTIGATING' AND NEW.status = 'FINDINGS_RECORDED' THEN
    allowed := common || ARRAY['status', 'findings', 'contributing_factors', 'findings_by_staff_id', 'findings_at'];
    IF NOT (manage OR actor = OLD.investigator_staff_id) THEN RAISE EXCEPTION 'findings are recorded by the investigator or the quality team' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.findings_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'findings are recorded by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
    NEW.findings_at := now();
  ELSIF OLD.status IN ('REPORTED', 'INVESTIGATING') AND NEW.status = 'DECLINED' THEN
    allowed := common || ARRAY['status', 'declined_reason', 'duplicate_of_id'];
    IF NOT manage THEN RAISE EXCEPTION 'an incident is declined by the quality team' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.duplicate_of_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.qa_incident d WHERE d.id = NEW.duplicate_of_id) THEN RAISE EXCEPTION 'the incident it duplicates does not exist' USING ERRCODE = 'HIS42'; END IF;
  ELSIF OLD.status = 'FINDINGS_RECORDED' AND NEW.status = 'CLOSED' THEN
    allowed := common || ARRAY['status', 'closure_note', 'closed_by_staff_id', 'closed_at'];
    IF NOT manage THEN RAISE EXCEPTION 'an incident is closed by the quality team' USING ERRCODE = 'HIS42'; END IF;
    IF actor = OLD.investigator_staff_id THEN RAISE EXCEPTION 'the investigator does not close the incident they investigated' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.closed_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an incident is closed by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
    IF EXISTS (SELECT 1 FROM public.qa_incident_action a WHERE a.incident_id = OLD.id AND a.status = 'OPEN') THEN RAISE EXCEPTION 'an incident is closed once every action is done or dropped' USING ERRCODE = 'HIS42'; END IF;
    NEW.closed_at := now();
  ELSE
    RAISE EXCEPTION 'this change of an incident is not allowed' USING ERRCODE = 'HIS42';
  END IF;
  IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN RAISE EXCEPTION 'this change of an incident changes more than the step allows' USING ERRCODE = 'HIS42'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qa_incident_guard() FROM PUBLIC;
CREATE TRIGGER qa_incident_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_incident FOR EACH ROW EXECUTE FUNCTION qa_incident_guard();

-- 2. The actions: added to an open incident by its investigator or the quality team (never the reporter), for an owner who is serving with a live login; OPEN to DONE by the owner alone, or to DROPPED by the quality team.
CREATE FUNCTION qa_incident_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  inc RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'an incident action is never deleted' USING ERRCODE = 'HIS42'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'an incident action is written by a signed-in member of staff' USING ERRCODE = 'HIS42'; END IF;
  SELECT i.status, i.reported_by_staff_id, i.investigator_staff_id INTO inc FROM public.qa_incident i WHERE i.id = NEW.incident_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'an action belongs to an incident' USING ERRCODE = 'HIS42'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.version <> 0 THEN RAISE EXCEPTION 'an action starts open' USING ERRCODE = 'HIS42'; END IF;
    IF inc.status NOT IN ('INVESTIGATING', 'FINDINGS_RECORDED') THEN RAISE EXCEPTION 'an action is added while the incident is being investigated' USING ERRCODE = 'HIS42'; END IF;
    IF actor = inc.reported_by_staff_id OR NOT (actor = inc.investigator_staff_id OR public.ipd_pharmacist_may(uid, 'quality.incident.manage')) THEN
      RAISE EXCEPTION 'an action is added by the investigator or the quality team, never the reporter' USING ERRCODE = 'HIS42';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.app_user u ON u.staff_id = s.id WHERE s.id = NEW.owner_staff_id AND s.status IN ('ACTIVE', 'NOTICE') AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())) THEN
      RAISE EXCEPTION 'the owner is a member of staff with a live login who has not left' USING ERRCODE = 'HIS42';
    END IF;
    IF NEW.due_on < public.hospital_today() THEN RAISE EXCEPTION 'an action is due today or later' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'done_note', 'done_at', 'dropped_reason', 'dropped_by_staff_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'done_note', 'done_at', 'dropped_reason', 'dropped_by_staff_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what an action says never changes' USING ERRCODE = 'HIS42';
  END IF;
  IF OLD.status <> 'OPEN' THEN RAISE EXCEPTION 'only an open action changes' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.version <> OLD.version + 1 THEN RAISE EXCEPTION 'each change of an action moves its version by one' USING ERRCODE = 'HIS42'; END IF;
  IF inc.status IN ('CLOSED', 'DECLINED') THEN RAISE EXCEPTION 'the actions of a closed or declined incident do not change' USING ERRCODE = 'HIS42'; END IF;
  IF NEW.status = 'DONE' THEN
    IF actor <> OLD.owner_staff_id THEN RAISE EXCEPTION 'an action is marked done by its owner' USING ERRCODE = 'HIS42'; END IF;
    NEW.done_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status = 'DROPPED' THEN
    IF actor = inc.reported_by_staff_id OR NOT public.ipd_pharmacist_may(uid, 'quality.incident.manage') THEN RAISE EXCEPTION 'an action is dropped by the quality team, never the reporter' USING ERRCODE = 'HIS42'; END IF;
    IF NEW.dropped_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an action is dropped by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'this change of an action is not allowed' USING ERRCODE = 'HIS42';
END $$;
REVOKE ALL ON FUNCTION qa_incident_action_guard() FROM PUBLIC;
CREATE TRIGGER qa_incident_action_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_incident_action FOR EACH ROW EXECUTE FUNCTION qa_incident_action_guard();

-- 3. The timeline: insert only, written by the signed-in person for an incident that exists, at the database's time.
CREATE FUNCTION qa_incident_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the timeline of an incident is only ever added to' USING ERRCODE = 'HIS42'; END IF;
  IF actor IS NULL OR NEW.by_staff_id <> actor THEN RAISE EXCEPTION 'a timeline entry is written by the signed-in person' USING ERRCODE = 'HIS42'; END IF;
  NEW.at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qa_incident_event_guard() FROM PUBLIC;
CREATE TRIGGER qa_incident_event_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_incident_event FOR EACH ROW EXECUTE FUNCTION qa_incident_event_guard();
