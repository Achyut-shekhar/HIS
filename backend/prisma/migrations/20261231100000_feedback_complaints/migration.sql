-- This migration needs the database login of the patient feedback page, which only the PostgreSQL superuser can create (npm run db:bootstrap).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'his_patient') THEN
    RAISE EXCEPTION 'the database login his_patient does not exist: run npm run db:bootstrap first (it needs the PostgreSQL superuser), then apply this migration again';
  END IF;
END $$;

-- CreateTable
CREATE TABLE "qa_feedback_link" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token_hash" BYTEA NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "encounter_id" UUID,
    "admission_id" UUID,
    "patient_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "doctor_staff_id" UUID,
    "service_date" DATE NOT NULL,
    "expires_on" DATE NOT NULL,
    "status" VARCHAR(4) NOT NULL DEFAULT 'OPEN',
    "used_at" TIMESTAMPTZ(6),
    "voided_at" TIMESTAMPTZ(6),
    "void_reason" VARCHAR(14),
    "made_by_staff_id" UUID NOT NULL,
    "made_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_feedback_link_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_feedback_response" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "link_id" UUID,
    "kind" VARCHAR(10) NOT NULL,
    "encounter_id" UUID,
    "admission_id" UUID,
    "patient_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "doctor_staff_id" UUID,
    "service_date" DATE NOT NULL,
    "channel" VARCHAR(6) NOT NULL,
    "overall" SMALLINT NOT NULL,
    "doctor_care" SMALLINT,
    "waiting_time" SMALLINT,
    "front_desk" SMALLINT,
    "cleanliness" SMALLINT,
    "nursing_care" SMALLINT,
    "food" SMALLINT,
    "billing_discharge" SMALLINT,
    "comment" VARCHAR(1000),
    "wants_contact" BOOLEAN NOT NULL DEFAULT false,
    "received_on" DATE NOT NULL,
    "entered_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_feedback_response_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_complaint" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(24) NOT NULL,
    "source" VARCHAR(12) NOT NULL,
    "received_via" VARCHAR(11) NOT NULL,
    "department_id" UUID NOT NULL,
    "patient_id" UUID,
    "encounter_id" UUID,
    "admission_id" UUID,
    "response_id" UUID,
    "category" VARCHAR(16) NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "wants_contact" BOOLEAN NOT NULL,
    "contact_number" VARCHAR(10),
    "recorded_by_staff_id" UUID,
    "received_on" DATE NOT NULL,
    "reply_due_on" DATE NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "replied_at" TIMESTAMPTZ(6),
    "replied_by_staff_id" UUID,
    "reply_method" VARCHAR(11),
    "reply_text" VARCHAR(2000),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_staff_id" UUID,
    "outcome" VARCHAR(13),
    "close_note" VARCHAR(1000),
    "withdrawn_at" TIMESTAMPTZ(6),
    "withdrawn_by_staff_id" UUID,
    "withdrawn_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_complaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_complaint_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "complaint_id" UUID NOT NULL,
    "kind" VARCHAR(14) NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "by_staff_id" UUID,
    "note" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "qa_complaint_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "qa_feedback_link_token_hash_key" ON "qa_feedback_link"("token_hash");

-- CreateIndex
CREATE INDEX "qa_feedback_link_patient_id_idx" ON "qa_feedback_link"("patient_id");

-- CreateIndex
CREATE INDEX "qa_feedback_link_department_id_made_at_idx" ON "qa_feedback_link"("department_id", "made_at");

-- CreateIndex
CREATE UNIQUE INDEX "qa_feedback_response_link_id_key" ON "qa_feedback_response"("link_id");

-- CreateIndex
CREATE INDEX "qa_feedback_response_department_id_received_on_idx" ON "qa_feedback_response"("department_id", "received_on");

-- CreateIndex
CREATE INDEX "qa_feedback_response_doctor_staff_id_received_on_idx" ON "qa_feedback_response"("doctor_staff_id", "received_on");

-- CreateIndex
CREATE INDEX "qa_feedback_response_patient_id_idx" ON "qa_feedback_response"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "qa_complaint_number_key" ON "qa_complaint"("number");

-- CreateIndex
CREATE UNIQUE INDEX "qa_complaint_response_id_key" ON "qa_complaint"("response_id");

-- CreateIndex
CREATE INDEX "qa_complaint_department_id_status_reply_due_on_idx" ON "qa_complaint"("department_id", "status", "reply_due_on");

-- CreateIndex
CREATE INDEX "qa_complaint_status_reply_due_on_idx" ON "qa_complaint"("status", "reply_due_on");

-- CreateIndex
CREATE INDEX "qa_complaint_received_on_idx" ON "qa_complaint"("received_on");

-- CreateIndex
CREATE INDEX "qa_complaint_patient_id_idx" ON "qa_complaint"("patient_id");

-- CreateIndex
CREATE INDEX "qa_complaint_event_complaint_id_at_idx" ON "qa_complaint_event"("complaint_id", "at");

-- AddForeignKey
ALTER TABLE "qa_feedback_link" ADD CONSTRAINT "qa_feedback_link_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_link" ADD CONSTRAINT "qa_feedback_link_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_link" ADD CONSTRAINT "qa_feedback_link_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_link" ADD CONSTRAINT "qa_feedback_link_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_link" ADD CONSTRAINT "qa_feedback_link_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_link" ADD CONSTRAINT "qa_feedback_link_made_by_staff_id_fkey" FOREIGN KEY ("made_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_response" ADD CONSTRAINT "qa_feedback_response_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "qa_feedback_link"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_response" ADD CONSTRAINT "qa_feedback_response_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_response" ADD CONSTRAINT "qa_feedback_response_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_response" ADD CONSTRAINT "qa_feedback_response_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_response" ADD CONSTRAINT "qa_feedback_response_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback_response" ADD CONSTRAINT "qa_feedback_response_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "qa_feedback_response"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_replied_by_staff_id_fkey" FOREIGN KEY ("replied_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_closed_by_staff_id_fkey" FOREIGN KEY ("closed_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint" ADD CONSTRAINT "qa_complaint_withdrawn_by_staff_id_fkey" FOREIGN KEY ("withdrawn_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint_event" ADD CONSTRAINT "qa_complaint_event_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "qa_complaint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_complaint_event" ADD CONSTRAINT "qa_complaint_event_by_staff_id_fkey" FOREIGN KEY ("by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---- Slice 35 (E2, E4, E5, E8): feedback and complaints. Shapes, audit, grants, the guards (HIS43), the patient page's system user, the two functions the patient server calls,
-- and the report views. The rules below mirror shared/src/feedback-rules.js (the slip window of 7 days, the link life of 14 days, the low score, the reply due date and its 30-day
-- limit, the 1 to 5 scores, the aspects of each kind); backend/src/modules/quality/features/feedback/feedback-db.test.js proves both agree at their edges.

-- CreateIndex (partial: Prisma writes them from the schema's raw where)
CREATE UNIQUE INDEX "qa_feedback_link_open_encounter" ON "qa_feedback_link"("encounter_id") WHERE ((status)::text = 'OPEN'::text);
CREATE UNIQUE INDEX "qa_feedback_link_open_admission" ON "qa_feedback_link"("admission_id") WHERE ((status)::text = 'OPEN'::text);
CREATE UNIQUE INDEX "qa_feedback_response_encounter" ON "qa_feedback_response"("encounter_id");
CREATE UNIQUE INDEX "qa_feedback_response_admission" ON "qa_feedback_response"("admission_id");

-- ---- The patient page's system user: the app.user_id of every write his_feedback_submit makes. It has no password and cannot log in (kind SYSTEM).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO app_user (id, username, display_name, kind, status, must_change_password)
VALUES ('7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38', 'patient_feedback_page', 'Patient feedback page', 'SYSTEM', 'ACTIVE', false);
SELECT set_config('app.user_id', '', false);

-- ---- Shapes
ALTER TABLE qa_feedback_link ADD CONSTRAINT qa_feedback_link_shape CHECK (
  kind IN ('OPD_VISIT', 'DISCHARGE')
  AND ((kind = 'OPD_VISIT' AND encounter_id IS NOT NULL AND admission_id IS NULL) OR (kind = 'DISCHARGE' AND admission_id IS NOT NULL AND encounter_id IS NULL))
  AND octet_length(token_hash) = 32
  AND expires_on >= service_date
  AND status IN ('OPEN', 'USED', 'VOID')
  AND CASE status
        WHEN 'OPEN' THEN used_at IS NULL AND voided_at IS NULL AND void_reason IS NULL
        WHEN 'USED' THEN used_at IS NOT NULL AND voided_at IS NULL AND void_reason IS NULL
        ELSE used_at IS NULL AND voided_at IS NOT NULL AND void_reason IN ('REPRINTED', 'PAPER_ENTERED')
      END);
ALTER TABLE qa_feedback_response ADD CONSTRAINT qa_feedback_response_shape CHECK (
  kind IN ('OPD_VISIT', 'DISCHARGE')
  AND ((kind = 'OPD_VISIT' AND encounter_id IS NOT NULL AND admission_id IS NULL) OR (kind = 'DISCHARGE' AND admission_id IS NOT NULL AND encounter_id IS NULL))
  AND channel IN ('ONLINE', 'PAPER') AND ((channel = 'ONLINE') = (link_id IS NOT NULL))
  AND overall BETWEEN 1 AND 5
  AND (doctor_care IS NULL OR doctor_care BETWEEN 1 AND 5) AND (waiting_time IS NULL OR waiting_time BETWEEN 1 AND 5) AND (front_desk IS NULL OR front_desk BETWEEN 1 AND 5)
  AND (cleanliness IS NULL OR cleanliness BETWEEN 1 AND 5) AND (nursing_care IS NULL OR nursing_care BETWEEN 1 AND 5) AND (food IS NULL OR food BETWEEN 1 AND 5)
  AND (billing_discharge IS NULL OR billing_discharge BETWEEN 1 AND 5)
  AND (kind <> 'OPD_VISIT' OR (nursing_care IS NULL AND food IS NULL AND billing_discharge IS NULL))
  AND (kind <> 'DISCHARGE' OR (waiting_time IS NULL AND front_desk IS NULL))
  AND (comment IS NULL OR (his_is_clean_text(comment) AND char_length(comment) BETWEEN 1 AND 1000)));
ALTER TABLE qa_complaint ADD CONSTRAINT qa_complaint_shape CHECK (
  number ~ '^CP-[0-9]{4}-[0-9]{6,}$' AND version >= 0
  AND source IN ('PATIENT_FORM', 'LOW_SCORE', 'RECORDED')
  AND received_via IN ('IN_PERSON', 'PHONE', 'LETTER', 'EMAIL', 'ONLINE_FORM', 'PAPER_FORM')
  AND category IN ('DOCTOR', 'NURSING', 'WAITING', 'BILLING', 'CLEANLINESS', 'FOOD', 'STAFF_BEHAVIOUR', 'OTHER')
  AND status IN ('OPEN', 'REPLIED', 'CLOSED', 'WITHDRAWN')
  AND ((source = 'RECORDED') = (response_id IS NULL))
  AND (source <> 'RECORDED' OR (received_via IN ('IN_PERSON', 'PHONE', 'LETTER', 'EMAIL') AND recorded_by_staff_id IS NOT NULL))
  AND (source = 'RECORDED' OR received_via IN ('ONLINE_FORM', 'PAPER_FORM'))
  AND his_is_clean_text(text) AND char_length(text) <= 2000 AND char_length(text) >= CASE WHEN source = 'LOW_SCORE' THEN 1 ELSE 10 END
  AND (contact_number IS NULL OR (contact_number ~ '^[0-9]{10}$' AND wants_contact))
  AND reply_due_on >= received_on AND reply_due_on <= received_on + 30
  AND ((replied_at IS NULL) = (replied_by_staff_id IS NULL)) AND ((replied_at IS NULL) = (reply_method IS NULL)) AND ((replied_at IS NULL) = (reply_text IS NULL))
  AND (reply_method IS NULL OR reply_method IN ('PHONE', 'IN_PERSON', 'LETTER', 'EMAIL', 'NOT_REACHED'))
  AND (reply_text IS NULL OR (his_is_clean_text(reply_text) AND char_length(reply_text) BETWEEN 10 AND 2000))
  AND ((closed_at IS NULL) = (closed_by_staff_id IS NULL)) AND ((closed_at IS NULL) = (outcome IS NULL)) AND ((closed_at IS NULL) = (close_note IS NULL))
  AND (outcome IS NULL OR outcome IN ('UPHELD', 'PARTLY_UPHELD', 'NOT_UPHELD'))
  AND (close_note IS NULL OR (his_is_clean_text(close_note) AND char_length(close_note) BETWEEN 5 AND 1000))
  AND ((withdrawn_at IS NULL) = (withdrawn_by_staff_id IS NULL)) AND ((withdrawn_at IS NULL) = (withdrawn_reason IS NULL))
  AND (withdrawn_reason IS NULL OR (his_is_clean_text(withdrawn_reason) AND char_length(withdrawn_reason) BETWEEN 3 AND 300))
  AND CASE status
        WHEN 'OPEN' THEN replied_at IS NULL AND closed_at IS NULL AND withdrawn_at IS NULL
        WHEN 'REPLIED' THEN replied_at IS NOT NULL AND closed_at IS NULL AND withdrawn_at IS NULL
        WHEN 'CLOSED' THEN closed_at IS NOT NULL AND withdrawn_at IS NULL AND (replied_at IS NOT NULL OR wants_contact = false)
        ELSE withdrawn_at IS NOT NULL AND closed_at IS NULL
      END);
ALTER TABLE qa_complaint_event ADD CONSTRAINT qa_complaint_event_shape CHECK (
  kind IN ('RECEIVED', 'ALERT_RAISED', 'REASSIGNED', 'DUE_CHANGED', 'REPLIED', 'CLOSED', 'WITHDRAWN', 'NOTE_ADDED')
  AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 1000)));

-- ---- Audit and grants. Never DELETE. A response is never updated (his_app has no UPDATE on it); a link changes only its state columns; a complaint only the columns a step moves.
-- Nothing here is readable by his_report: the link holds the token's hash, the response and the complaint carry a patient's own words.
SELECT his_enable_audit('qa_feedback_link', 'full');
SELECT his_enable_audit('qa_feedback_response', 'full');
SELECT his_enable_audit('qa_complaint', 'full');
SELECT his_enable_audit('qa_complaint_event', 'full');
REVOKE ALL ON qa_feedback_link, qa_feedback_response, qa_complaint, qa_complaint_event FROM PUBLIC, his_app, his_report, his_patient;
GRANT SELECT, INSERT ON qa_feedback_link, qa_feedback_response, qa_complaint, qa_complaint_event TO his_app;
GRANT UPDATE (status, used_at, voided_at, void_reason) ON qa_feedback_link TO his_app;
GRANT UPDATE (status, version, department_id, reply_due_on, replied_at, replied_by_staff_id, reply_method, reply_text, closed_at, closed_by_staff_id, outcome, close_note,
              withdrawn_at, withdrawn_by_staff_id, withdrawn_reason) ON qa_complaint TO his_app;

-- ---- Helpers
-- The financial year label of a date (April to March), as shared/src/dates.js financialYearLabel: 2027-03-31 is 2627, 2027-04-01 is 2728.
CREATE FUNCTION his_financial_year_label(p_date date) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT lpad((s.y % 100)::text, 2, '0') || lpad(((s.y + 1) % 100)::text, 2, '0')
    FROM (SELECT extract(year FROM p_date)::int - CASE WHEN extract(month FROM p_date) < 4 THEN 1 ELSE 0 END AS y) s
$$;
REVOKE ALL ON FUNCTION his_financial_year_label(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_financial_year_label(date) TO his_app;

-- The visit or stay a link or response is for, as the guards read it: for an OPD visit its type and status; for a stay its status and how it ended (null while it has not ended); the
-- patient, the department, the doctor (the visit's doctor or the stay's consultant) and the service date (the visit date, or the hospital date the stay ended).
CREATE FUNCTION qa_feedback_source_of(p_encounter_id uuid, p_admission_id uuid)
RETURNS TABLE (src_type text, src_status text, end_kind text, patient_id uuid, department_id uuid, doctor_staff_id uuid, service_date date)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT e.type::text, e.status::text, NULL::text, e.patient_id, e.department_id, e.doctor_staff_id, e.service_date
    FROM public.encounter e WHERE e.id = p_encounter_id AND p_admission_id IS NULL
  UNION ALL
  SELECT 'IPD'::text, a.status::text, x.kind::text, a.patient_id, a.department_id, a.consultant_staff_id, public.hospital_date(x.ended_at)
    FROM public.admission a LEFT JOIN public.admission_end x ON x.admission_id = a.id WHERE a.id = p_admission_id AND p_encounter_id IS NULL
$$;
REVOKE ALL ON FUNCTION qa_feedback_source_of(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qa_feedback_source_of(uuid, uuid) TO his_app;

-- ---- The guards (HIS43)
-- 1. The link: made for a completed OPD visit or an ended stay (discharged, LAMA or referred, never a death or an absconding) within 7 days of its service date, by a member of staff, expiring 14 days after the day it
-- is made; then OPEN to USED (only the patient page, with an online response, through the last day) or to VOID (a member of staff); a used or void link never changes.
CREATE FUNCTION qa_feedback_link_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  today date := public.hospital_today();
  src RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a feedback link is never deleted' USING ERRCODE = 'HIS43'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF actor IS NULL OR NEW.made_by_staff_id <> actor THEN RAISE EXCEPTION 'a feedback slip is made by the signed-in member of staff' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.status <> 'OPEN' THEN RAISE EXCEPTION 'a feedback link starts open' USING ERRCODE = 'HIS43'; END IF;
    NEW.made_at := now();
    IF NEW.expires_on <> today + 14 THEN RAISE EXCEPTION 'a feedback link works for 14 days from the day it is made' USING ERRCODE = 'HIS43'; END IF;
    SELECT * INTO src FROM public.qa_feedback_source_of(NEW.encounter_id, NEW.admission_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'a feedback link belongs to a visit or a stay' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.kind = 'OPD_VISIT' THEN
      IF src.src_type <> 'OPD' OR src.src_status <> 'COMPLETED' THEN RAISE EXCEPTION 'a slip is made for a completed outpatient visit' USING ERRCODE = 'HIS43'; END IF;
    ELSE
      IF src.src_status <> 'ENDED' OR src.end_kind IS NULL OR src.end_kind NOT IN ('DISCHARGED', 'LAMA', 'REFERRED') THEN
        RAISE EXCEPTION 'a slip is made for a stay that ended as discharged, LAMA or referred' USING ERRCODE = 'HIS43';
      END IF;
    END IF;
    IF today - src.service_date > 7 THEN RAISE EXCEPTION 'a slip is made up to 7 days after the visit or stay' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.patient_id <> src.patient_id OR NEW.department_id <> src.department_id OR NEW.doctor_staff_id IS DISTINCT FROM src.doctor_staff_id OR NEW.service_date <> src.service_date THEN
      RAISE EXCEPTION 'a feedback link says what its visit or stay says' USING ERRCODE = 'HIS43';
    END IF;
    IF EXISTS (SELECT 1 FROM public.qa_feedback_response r WHERE r.encounter_id IS NOT DISTINCT FROM NEW.encounter_id AND r.admission_id IS NOT DISTINCT FROM NEW.admission_id) THEN
      RAISE EXCEPTION 'this visit or stay has been answered already' USING ERRCODE = 'HIS43';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'OPEN' THEN RAISE EXCEPTION 'a used or void feedback link never changes' USING ERRCODE = 'HIS43'; END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'used_at', 'voided_at', 'void_reason', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'used_at', 'voided_at', 'void_reason', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what a feedback link says never changes' USING ERRCODE = 'HIS43';
  END IF;
  IF NEW.status = 'USED' THEN
    IF uid <> '7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38'::uuid THEN RAISE EXCEPTION 'a feedback link is used by the patient page' USING ERRCODE = 'HIS43'; END IF;
    IF today > OLD.expires_on THEN RAISE EXCEPTION 'this feedback link has expired' USING ERRCODE = 'HIS43'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.qa_feedback_response r WHERE r.link_id = OLD.id AND r.channel = 'ONLINE') THEN RAISE EXCEPTION 'a link is used by its response' USING ERRCODE = 'HIS43'; END IF;
    NEW.used_at := now();
  ELSIF NEW.status = 'VOID' THEN
    IF actor IS NULL THEN RAISE EXCEPTION 'a feedback link is voided by a member of staff' USING ERRCODE = 'HIS43'; END IF;
    NEW.voided_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a feedback link is not allowed' USING ERRCODE = 'HIS43';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qa_feedback_link_guard() FROM PUBLIC;
CREATE TRIGGER qa_feedback_link_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_feedback_link FOR EACH ROW EXECUTE FUNCTION qa_feedback_link_guard();

-- 2. The response: insert only. ONLINE is written by the patient page's user for its OPEN link, on today's date; PAPER by a member of staff (the form's date never in the future) once the source has no OPEN link left.
CREATE FUNCTION qa_feedback_response_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  today date := public.hospital_today();
  src RECORD;
  lnk RECORD;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a feedback response is never changed or deleted' USING ERRCODE = 'HIS43'; END IF;
  IF NEW.entered_by_id <> uid THEN RAISE EXCEPTION 'a response is entered by the signed-in user' USING ERRCODE = 'HIS43'; END IF;
  SELECT * INTO src FROM public.qa_feedback_source_of(NEW.encounter_id, NEW.admission_id);
  IF NOT FOUND OR NEW.patient_id <> src.patient_id OR NEW.department_id <> src.department_id OR NEW.doctor_staff_id IS DISTINCT FROM src.doctor_staff_id OR NEW.service_date IS DISTINCT FROM src.service_date THEN
    RAISE EXCEPTION 'a response says what its visit or stay says' USING ERRCODE = 'HIS43';
  END IF;
  IF NEW.channel = 'ONLINE' THEN
    IF uid <> '7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38'::uuid THEN RAISE EXCEPTION 'an online response is entered by the patient page' USING ERRCODE = 'HIS43'; END IF;
    SELECT l.status, l.kind, l.encounter_id, l.admission_id INTO lnk FROM public.qa_feedback_link l WHERE l.id = NEW.link_id;
    IF NOT FOUND OR lnk.status <> 'OPEN' OR lnk.kind <> NEW.kind OR lnk.encounter_id IS DISTINCT FROM NEW.encounter_id OR lnk.admission_id IS DISTINCT FROM NEW.admission_id THEN
      RAISE EXCEPTION 'an online response answers its own open link' USING ERRCODE = 'HIS43';
    END IF;
    IF NEW.received_on <> today THEN RAISE EXCEPTION 'an online response is received today' USING ERRCODE = 'HIS43'; END IF;
  ELSE
    IF actor IS NULL THEN RAISE EXCEPTION 'a paper response is entered by a member of staff' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.received_on > today THEN RAISE EXCEPTION 'the date of a paper form cannot be in the future' USING ERRCODE = 'HIS43'; END IF;
    IF EXISTS (SELECT 1 FROM public.qa_feedback_link l WHERE l.status = 'OPEN' AND l.encounter_id IS NOT DISTINCT FROM NEW.encounter_id AND l.admission_id IS NOT DISTINCT FROM NEW.admission_id) THEN
      RAISE EXCEPTION 'a paper form voids the open link first' USING ERRCODE = 'HIS43';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qa_feedback_response_guard() FROM PUBLIC;
CREATE TRIGGER qa_feedback_response_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_feedback_response FOR EACH ROW EXECUTE FUNCTION qa_feedback_response_guard();

-- 3. The complaint: opened OPEN at version 0 (by the patient page from an online response, by a member of staff from a paper response or as a recorded one), then only along
-- OPEN to REPLIED to CLOSED, or WITHDRAWN from OPEN or REPLIED; a close from OPEN only when the patient did not want contact; reply and close by a head of the complaint's department or a manager;
-- reassign, due-date change and withdraw by a manager; the reply due date never before the received date and never more than 30 days after it; CLOSED and WITHDRAWN never change.
CREATE FUNCTION qa_complaint_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
  today date := public.hospital_today();
  common text[] := ARRAY['version', 'updated_at', 'updated_by_id'];
  allowed text[];
  manage boolean;
  head boolean;
  resp RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'a complaint is never deleted' USING ERRCODE = 'HIS43'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.version <> 0 THEN RAISE EXCEPTION 'a complaint is opened as OPEN' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.received_on > today THEN RAISE EXCEPTION 'a complaint cannot be received in the future' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.response_id IS NOT NULL THEN
      SELECT r.channel, r.encounter_id, r.admission_id, r.patient_id, r.department_id, r.wants_contact, r.overall INTO resp FROM public.qa_feedback_response r WHERE r.id = NEW.response_id;
      IF NOT FOUND OR NEW.department_id <> resp.department_id OR NEW.patient_id IS DISTINCT FROM resp.patient_id OR NEW.encounter_id IS DISTINCT FROM resp.encounter_id
         OR NEW.admission_id IS DISTINCT FROM resp.admission_id OR NEW.wants_contact <> resp.wants_contact OR NEW.category <> 'OTHER' THEN
        RAISE EXCEPTION 'a complaint from a response says what the response says' USING ERRCODE = 'HIS43';
      END IF;
      IF NEW.source = 'LOW_SCORE' AND resp.overall > 2 THEN RAISE EXCEPTION 'a low-score complaint comes from a score of 1 or 2' USING ERRCODE = 'HIS43'; END IF;
      IF uid = '7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38'::uuid THEN
        IF resp.channel <> 'ONLINE' OR NEW.received_via <> 'ONLINE_FORM' OR NEW.recorded_by_staff_id IS NOT NULL THEN RAISE EXCEPTION 'the patient page opens complaints from its own online responses' USING ERRCODE = 'HIS43'; END IF;
      ELSE
        IF actor IS NULL OR resp.channel <> 'PAPER' OR NEW.received_via <> 'PAPER_FORM' OR NEW.recorded_by_staff_id IS DISTINCT FROM actor THEN
          RAISE EXCEPTION 'a complaint from a paper form is opened by the member of staff who entered it' USING ERRCODE = 'HIS43';
        END IF;
      END IF;
    ELSIF actor IS NULL OR NEW.recorded_by_staff_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'a recorded complaint is written by the signed-in member of staff' USING ERRCODE = 'HIS43';
    END IF;
    RETURN NEW;
  END IF;
  -- Update: what was received never changes, and nothing changes after CLOSED or WITHDRAWN.
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'department_id', 'reply_due_on', 'replied_at', 'replied_by_staff_id', 'reply_method', 'reply_text', 'closed_at', 'closed_by_staff_id', 'outcome', 'close_note',
                            'withdrawn_at', 'withdrawn_by_staff_id', 'withdrawn_reason', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status', 'version', 'department_id', 'reply_due_on', 'replied_at', 'replied_by_staff_id', 'reply_method', 'reply_text', 'closed_at', 'closed_by_staff_id', 'outcome', 'close_note',
                            'withdrawn_at', 'withdrawn_by_staff_id', 'withdrawn_reason', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what was received never changes' USING ERRCODE = 'HIS43';
  END IF;
  IF OLD.status IN ('CLOSED', 'WITHDRAWN') THEN RAISE EXCEPTION 'a closed or withdrawn complaint does not change' USING ERRCODE = 'HIS43'; END IF;
  IF NEW.version <> OLD.version + 1 THEN RAISE EXCEPTION 'each change of a complaint moves its version by one' USING ERRCODE = 'HIS43'; END IF;
  IF actor IS NULL THEN RAISE EXCEPTION 'a complaint is changed by a signed-in member of staff' USING ERRCODE = 'HIS43'; END IF;
  manage := public.ipd_pharmacist_may(uid, 'quality.complaint.manage');
  head := public.ipd_pharmacist_may(uid, 'quality.complaint.handle')
          AND EXISTS (SELECT 1 FROM public.staff s WHERE s.id = actor AND s.department_id = OLD.department_id);
  IF OLD.status = 'OPEN' AND NEW.status = 'OPEN' THEN
    allowed := common || ARRAY['department_id', 'reply_due_on'];
    IF NOT manage THEN RAISE EXCEPTION 'a complaint is reassigned and its due date changed by a manager' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.department_id IS NOT DISTINCT FROM OLD.department_id AND NEW.reply_due_on IS NOT DISTINCT FROM OLD.reply_due_on THEN
      RAISE EXCEPTION 'this change of a complaint is not allowed' USING ERRCODE = 'HIS43';
    END IF;
    IF NEW.reply_due_on < OLD.received_on OR NEW.reply_due_on > OLD.received_on + 30 THEN RAISE EXCEPTION 'the reply is due from the day received to 30 days after' USING ERRCODE = 'HIS43'; END IF;
  ELSIF OLD.status = 'OPEN' AND NEW.status = 'REPLIED' THEN
    allowed := common || ARRAY['status', 'replied_at', 'replied_by_staff_id', 'reply_method', 'reply_text'];
    IF NOT (manage OR head) THEN RAISE EXCEPTION 'a complaint is replied to by a head of its department or a manager' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.replied_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a reply is recorded by the signed-in person' USING ERRCODE = 'HIS43'; END IF;
    NEW.replied_at := now();
  ELSIF OLD.status IN ('OPEN', 'REPLIED') AND NEW.status = 'CLOSED' THEN
    allowed := common || ARRAY['status', 'closed_at', 'closed_by_staff_id', 'outcome', 'close_note'];
    IF NOT (manage OR head) THEN RAISE EXCEPTION 'a complaint is closed by a head of its department or a manager' USING ERRCODE = 'HIS43'; END IF;
    IF OLD.status = 'OPEN' AND OLD.wants_contact THEN RAISE EXCEPTION 'reply to the patient before closing' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.closed_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a complaint is closed by the signed-in person' USING ERRCODE = 'HIS43'; END IF;
    NEW.closed_at := now();
  ELSIF OLD.status IN ('OPEN', 'REPLIED') AND NEW.status = 'WITHDRAWN' THEN
    allowed := common || ARRAY['status', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdrawn_reason'];
    IF NOT manage THEN RAISE EXCEPTION 'a complaint is withdrawn by a manager' USING ERRCODE = 'HIS43'; END IF;
    IF NEW.withdrawn_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a complaint is withdrawn by the signed-in person' USING ERRCODE = 'HIS43'; END IF;
    NEW.withdrawn_at := now();
  ELSE
    RAISE EXCEPTION 'this change of a complaint is not allowed' USING ERRCODE = 'HIS43';
  END IF;
  IF (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN RAISE EXCEPTION 'this change of a complaint changes more than the step allows' USING ERRCODE = 'HIS43'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qa_complaint_guard() FROM PUBLIC;
CREATE TRIGGER qa_complaint_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_complaint FOR EACH ROW EXECUTE FUNCTION qa_complaint_guard();

-- 4. The timeline: insert only, for a complaint that exists, by the signed-in member of staff (or, with no staff, by the patient page or the system user, as null), at the database's time.
CREATE FUNCTION qa_complaint_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  actor uuid := public.his_user_staff_id(public.his_current_user_id());
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the timeline of a complaint is only ever added to' USING ERRCODE = 'HIS43'; END IF;
  IF actor IS NULL THEN
    IF NEW.by_staff_id IS NOT NULL OR uid NOT IN ('7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38'::uuid, '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid) THEN
      RAISE EXCEPTION 'a timeline entry is written by the signed-in person' USING ERRCODE = 'HIS43';
    END IF;
  ELSIF NEW.by_staff_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'a timeline entry is written by the signed-in person' USING ERRCODE = 'HIS43';
  END IF;
  NEW.at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qa_complaint_event_guard() FROM PUBLIC;
CREATE TRIGGER qa_complaint_event_guard BEFORE INSERT OR UPDATE OR DELETE ON qa_complaint_event FOR EACH ROW EXECUTE FUNCTION qa_complaint_event_guard();

-- ---- E4: what the patient page's database login may do. Exactly the two functions below. They run as their owner (his_owner), read the link by its token's SHA-256 (the server hashes the token;
-- the token never reaches the database), write as the patient page's system user and answer nothing about the patient. A refusal is HIS43 with the message feedback_link_not_found,
-- feedback_already_answered, feedback_link_expired or feedback_answers_invalid (the patient server maps them to 404, 409, 409 and 422).
-- A link as the person it was printed for sees it: OPEN, ANSWERED (used) or EXPIRED (OPEN past its date); a void or unknown link is no row. Nothing is written.
CREATE FUNCTION his_feedback_open(p_token_hash bytea)
RETURNS TABLE (state text, kind text, department_name text, service_date date, expires_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN k.status = 'USED' THEN 'ANSWERED' WHEN public.hospital_today() > k.expires_on THEN 'EXPIRED' ELSE 'OPEN' END,
         k.kind::text, d.name::text, k.service_date, k.expires_on
    FROM public.qa_feedback_link k JOIN public.department d ON d.id = k.department_id
   WHERE k.token_hash = p_token_hash AND k.status <> 'VOID'
$$;

CREATE FUNCTION his_feedback_submit(p_token_hash bytea, p_answers jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  patient_uid constant uuid := '7c1e9a42-3b8d-4f65-a0d7-5e2b6c9f1a38';
  today date := public.hospital_today();
  old_uid text := current_setting('app.user_id', true);
  asp jsonb := coalesce(p_answers -> 'aspects', '{}'::jsonb);
  c jsonb := p_answers -> 'comment';
  ct jsonb := p_answers -> 'complaintText';
  ticked boolean;
  wants boolean;
  overall int;
  comment_text text;
  lnk RECORD;
  allowed_aspects text[];
  k text;
  v jsonb;
  resp_id uuid;
  cpl_text text;
  cpl_source text;
  label text;
  n bigint;
  num text := NULL;
  cpl_id uuid;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN RAISE EXCEPTION 'feedback_link_not_found' USING ERRCODE = 'HIS43'; END IF;
  -- The answers, strictly (shared/src/feedback-rules.js and contracts/feedback.js): only the known keys, whole scores 1 to 5, clean text of the right length.
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_answers) q WHERE q <> ALL (ARRAY['overall', 'aspects', 'comment', 'wantsContact', 'complaint', 'complaintText'])) THEN
    RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43';
  END IF;
  IF jsonb_typeof(p_answers -> 'overall') IS DISTINCT FROM 'number' OR (p_answers ->> 'overall') !~ '^[1-5]$' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  overall := (p_answers ->> 'overall')::int;
  IF jsonb_typeof(asp) <> 'object' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(asp) LOOP
    IF k <> ALL (ARRAY['doctorCare', 'waitingTime', 'frontDesk', 'cleanliness', 'nursingCare', 'food', 'billingDischarge']) OR jsonb_typeof(v) IS DISTINCT FROM 'number' OR (asp ->> k) !~ '^[1-5]$' THEN
      RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43';
    END IF;
  END LOOP;
  IF c IS NOT NULL AND jsonb_typeof(c) NOT IN ('null', 'string') THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  comment_text := CASE WHEN c IS NULL OR jsonb_typeof(c) = 'null' THEN NULL ELSE p_answers ->> 'comment' END;
  IF comment_text IS NOT NULL AND NOT (public.his_is_clean_text(comment_text) AND char_length(comment_text) <= 1000) THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  IF (p_answers -> 'wantsContact') IS NOT NULL AND jsonb_typeof(p_answers -> 'wantsContact') <> 'boolean' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  IF (p_answers -> 'complaint') IS NOT NULL AND jsonb_typeof(p_answers -> 'complaint') <> 'boolean' THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  wants := coalesce((p_answers ->> 'wantsContact')::boolean, false);
  ticked := coalesce((p_answers ->> 'complaint')::boolean, false);
  IF ct IS NOT NULL AND jsonb_typeof(ct) NOT IN ('null', 'string') THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  cpl_text := CASE WHEN ct IS NULL OR jsonb_typeof(ct) = 'null' THEN NULL ELSE p_answers ->> 'complaintText' END;
  IF ticked THEN
    IF cpl_text IS NULL OR NOT (public.his_is_clean_text(cpl_text) AND char_length(cpl_text) BETWEEN 10 AND 2000) THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;
  ELSIF cpl_text IS NOT NULL THEN
    RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43';
  END IF;

  -- The link, locked: a second submit of the same link waits here and then finds it used.
  SELECT l.id, l.status, l.kind, l.encounter_id, l.admission_id, l.patient_id, l.department_id, l.doctor_staff_id, l.service_date, l.expires_on INTO lnk
    FROM public.qa_feedback_link l WHERE l.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR lnk.status = 'VOID' THEN RAISE EXCEPTION 'feedback_link_not_found' USING ERRCODE = 'HIS43'; END IF;
  IF lnk.status = 'USED' THEN RAISE EXCEPTION 'feedback_already_answered' USING ERRCODE = 'HIS43'; END IF;
  IF today > lnk.expires_on THEN RAISE EXCEPTION 'feedback_link_expired' USING ERRCODE = 'HIS43'; END IF;
  allowed_aspects := CASE lnk.kind
    WHEN 'OPD_VISIT' THEN ARRAY['doctorCare', 'waitingTime', 'frontDesk', 'cleanliness']
    ELSE ARRAY['doctorCare', 'nursingCare', 'food', 'cleanliness', 'billingDischarge']
  END;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(asp) q WHERE q <> ALL (allowed_aspects)) THEN RAISE EXCEPTION 'feedback_answers_invalid' USING ERRCODE = 'HIS43'; END IF;

  PERFORM set_config('app.user_id', patient_uid::text, true);
  INSERT INTO public.qa_feedback_response (link_id, kind, encounter_id, admission_id, patient_id, department_id, doctor_staff_id, service_date, channel, overall,
                                           doctor_care, waiting_time, front_desk, cleanliness, nursing_care, food, billing_discharge, comment, wants_contact, received_on)
  VALUES (lnk.id, lnk.kind, lnk.encounter_id, lnk.admission_id, lnk.patient_id, lnk.department_id, lnk.doctor_staff_id, lnk.service_date, 'ONLINE', overall,
          (asp ->> 'doctorCare')::smallint, (asp ->> 'waitingTime')::smallint, (asp ->> 'frontDesk')::smallint, (asp ->> 'cleanliness')::smallint,
          (asp ->> 'nursingCare')::smallint, (asp ->> 'food')::smallint, (asp ->> 'billingDischarge')::smallint, comment_text, wants, today)
  RETURNING id INTO resp_id;

  -- The complaint a response opens (FC8, FC9): the patient's own words when they ticked the box, else a score of 1 or 2 with the comment (or "No comment was given").
  IF ticked THEN
    cpl_source := 'PATIENT_FORM';
  ELSIF overall <= 2 THEN
    cpl_source := 'LOW_SCORE';
    cpl_text := coalesce(comment_text, 'No comment was given');
  END IF;
  IF cpl_source IS NOT NULL THEN
    label := public.his_financial_year_label(today);
    INSERT INTO public.number_series_counter (series, period, last_value) VALUES ('quality.complaint', label, 1)
    ON CONFLICT (series, period) DO UPDATE SET last_value = number_series_counter.last_value + 1
    RETURNING last_value INTO n;
    num := 'CP-' || label || '-' || lpad(n::text, 6, '0');
    INSERT INTO public.qa_complaint (number, source, received_via, department_id, patient_id, encounter_id, admission_id, response_id, category, text, wants_contact, received_on, reply_due_on)
    VALUES (num, cpl_source, 'ONLINE_FORM', lnk.department_id, lnk.patient_id, lnk.encounter_id, lnk.admission_id, resp_id, 'OTHER', cpl_text, wants, today, today + 7)
    RETURNING id INTO cpl_id;
    INSERT INTO public.qa_complaint_event (complaint_id, kind, by_staff_id) VALUES (cpl_id, 'RECEIVED', NULL);
  END IF;
  UPDATE public.qa_feedback_link SET status = 'USED' WHERE id = lnk.id;
  PERFORM set_config('app.user_id', coalesce(old_uid, ''), true);
  RETURN num;
END $$;

REVOKE ALL ON FUNCTION his_feedback_open(bytea), his_feedback_submit(bytea, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_feedback_open(bytea), his_feedback_submit(bytea, jsonb) TO his_patient;
-- The login reaches the schema to call them, and no table or sequence (it was granted none; this says so again).
GRANT USAGE ON SCHEMA public TO his_patient;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM his_patient;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM his_patient;

-- ---- Reports never read the complaint tables' audit trail or the complaint counter (the counter row carries the login and the time of a complaint, as an incident's does). From
-- 20261230235000_report_views_incident_counter with the four new tables and the series added.
CREATE OR REPLACE VIEW report_audit_event WITH (security_barrier = true) AS
  SELECT id, occurred_at, table_name, row_id, action, user_id, request_id, changed_fields, row_digest
    FROM audit_event
   WHERE table_name NOT IN ('mlc_record', 'mlc_record_version', 'qa_incident', 'qa_incident_action', 'qa_incident_event', 'alert', 'alert_recipient', 'alert_event',
                            'qa_feedback_link', 'qa_feedback_response', 'qa_complaint', 'qa_complaint_event')
     AND NOT (table_name = 'ed_case' AND 'is_mlc' = ANY (changed_fields))
     AND NOT (table_name = 'number_series_counter' AND (row_id LIKE 'quality.incident:%' OR row_id LIKE 'ed.mlc:%' OR row_id LIKE 'quality.complaint:%'));

CREATE OR REPLACE VIEW report_number_series_counter WITH (security_barrier = true) AS
  SELECT * FROM number_series_counter WHERE series NOT IN ('ed.mlc', 'quality.incident', 'quality.complaint');
