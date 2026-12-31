-- Slice 25 (E9, E12): the quality module's death, LAMA and referral reviews. A case is opened in the event's own transaction, never by a request: an inpatient
-- LAMA, death or referral record, or an emergency disposition LAMA, DEATH or REFERRED_OUT (backfilled below for the dispositions that exist). A case carries the
-- medico-legal flag only, never MLC details. Guards (HIS33). Never DELETE: a draft save removes the old actions by `removed_at`.

-- CreateTable
CREATE TABLE "case_review" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(8) NOT NULL,
    "status" VARCHAR(6) NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 0,
    "end_record_id" UUID,
    "ed_disposition_id" UUID,
    "patient_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "event_at" TIMESTAMPTZ(6) NOT NULL,
    "due_date" DATE NOT NULL,
    "medico_legal" BOOLEAN NOT NULL DEFAULT false,
    "brought_dead" BOOLEAN,
    "meeting_date" DATE,
    "attendees" VARCHAR(500),
    "findings" VARCHAR(4000),
    "death_classification" VARCHAR(26),
    "lama_main_reason" VARCHAR(20),
    "lama_preventable" BOOLEAN,
    "referral_appropriate" BOOLEAN,
    "referral_gap" VARCHAR(10),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_staff_id" UUID,
    "closed_late" BOOLEAN,
    "voided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "case_review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_review_action" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "review_id" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "owner_staff_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "status" VARCHAR(4) NOT NULL DEFAULT 'OPEN',
    "done_at" TIMESTAMPTZ(6),
    "done_note" VARCHAR(500),
    "removed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "case_review_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_review_addendum" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "review_id" UUID NOT NULL,
    "text" VARCHAR(2000) NOT NULL,
    "added_by_staff_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "case_review_addendum_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "case_review_end_record_id_key" ON "case_review"("end_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "case_review_ed_disposition_id_key" ON "case_review"("ed_disposition_id");

-- CreateIndex
CREATE INDEX "case_review_patient_id_idx" ON "case_review"("patient_id");

-- CreateIndex
CREATE INDEX "case_review_department_id_idx" ON "case_review"("department_id");

-- CreateIndex
CREATE INDEX "case_review_status_due_date_idx" ON "case_review"("status", "due_date");

-- CreateIndex
CREATE INDEX "case_review_action_review_id_idx" ON "case_review_action"("review_id");

-- CreateIndex
CREATE INDEX "case_review_action_owner_staff_id_idx" ON "case_review_action"("owner_staff_id");

-- CreateIndex
CREATE INDEX "case_review_addendum_review_id_idx" ON "case_review_addendum"("review_id");

-- AddForeignKey
ALTER TABLE "case_review" ADD CONSTRAINT "case_review_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review" ADD CONSTRAINT "case_review_ed_disposition_id_fkey" FOREIGN KEY ("ed_disposition_id") REFERENCES "ed_disposition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review" ADD CONSTRAINT "case_review_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review" ADD CONSTRAINT "case_review_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review" ADD CONSTRAINT "case_review_closed_by_staff_id_fkey" FOREIGN KEY ("closed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review_action" ADD CONSTRAINT "case_review_action_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "case_review"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review_action" ADD CONSTRAINT "case_review_action_owner_staff_id_fkey" FOREIGN KEY ("owner_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review_addendum" ADD CONSTRAINT "case_review_addendum_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "case_review"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_review_addendum" ADD CONSTRAINT "case_review_addendum_added_by_staff_id_fkey" FOREIGN KEY ("added_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Shapes
ALTER TABLE case_review ADD CONSTRAINT case_review_shape CHECK (
  kind IN ('DEATH', 'LAMA', 'REFERRAL') AND status IN ('OPEN', 'CLOSED', 'VOID') AND version >= 0
  AND ((end_record_id IS NULL) <> (ed_disposition_id IS NULL))
  AND (kind = 'DEATH' OR brought_dead IS NULL)
  AND (death_classification IS NULL OR death_classification IN ('EXPECTED', 'UNEXPECTED_NOT_PREVENTABLE', 'POSSIBLY_PREVENTABLE', 'PREVENTABLE'))
  AND (lama_main_reason IS NULL OR lama_main_reason IN ('FINANCIAL', 'WANTS_OTHER_HOSPITAL', 'NOT_SATISFIED', 'FAMILY_REASONS', 'FEELS_BETTER', 'OTHER'))
  AND (referral_gap IS NULL OR referral_gap IN ('BED', 'SPECIALIST', 'FACILITY', 'NONE'))
  AND (kind = 'DEATH' OR death_classification IS NULL) AND (kind = 'LAMA' OR (lama_main_reason IS NULL AND lama_preventable IS NULL))
  AND (kind = 'REFERRAL' OR (referral_appropriate IS NULL AND referral_gap IS NULL))
  AND (findings IS NULL OR char_length(btrim(findings)) > 0)
  AND CASE status
        WHEN 'OPEN' THEN closed_at IS NULL AND closed_by_staff_id IS NULL AND closed_late IS NULL AND voided_at IS NULL
        WHEN 'CLOSED' THEN closed_at IS NOT NULL AND closed_by_staff_id IS NOT NULL AND closed_late IS NOT NULL AND voided_at IS NULL
                           AND meeting_date IS NOT NULL AND findings IS NOT NULL AND char_length(btrim(findings)) >= 30
                           AND CASE kind WHEN 'DEATH' THEN death_classification IS NOT NULL
                                         WHEN 'LAMA' THEN lama_main_reason IS NOT NULL AND lama_preventable IS NOT NULL
                                         ELSE referral_appropriate IS NOT NULL AND referral_gap IS NOT NULL END
        WHEN 'VOID' THEN voided_at IS NOT NULL AND closed_at IS NULL AND closed_by_staff_id IS NULL AND closed_late IS NULL
        ELSE false END);
ALTER TABLE case_review_action ADD CONSTRAINT case_review_action_shape CHECK (
  status IN ('OPEN', 'DONE') AND version >= 0 AND char_length(btrim(text)) >= 5
  AND ((status = 'DONE') = (done_at IS NOT NULL)) AND ((status = 'DONE') = (done_note IS NOT NULL))
  AND (done_note IS NULL OR char_length(btrim(done_note)) >= 3) AND (removed_at IS NULL OR status = 'OPEN'));
ALTER TABLE case_review_addendum ADD CONSTRAINT case_review_addendum_shape CHECK (char_length(btrim(text)) >= 5);

-- ---- Audit and grants
SELECT his_enable_audit('case_review', 'full');
SELECT his_enable_audit('case_review_action', 'full');
SELECT his_enable_audit('case_review_addendum', 'full');
REVOKE ALL ON case_review, case_review_action, case_review_addendum FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON case_review, case_review_action, case_review_addendum TO his_app;
-- Never DELETE. A review is saved as a draft, closed or voided; an action is removed (a draft save) or done; an addendum is never changed.
GRANT UPDATE (status, version, meeting_date, attendees, findings, death_classification, lama_main_reason, lama_preventable, referral_appropriate, referral_gap,
              closed_at, closed_by_staff_id, closed_late, voided_at) ON case_review TO his_app;
GRANT UPDATE (status, version, done_at, done_note, removed_at) ON case_review_action TO his_app;

-- ---- The guards (HIS33)
CREATE FUNCTION case_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  system boolean := public.his_current_user_id() = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  er record;
  d record;
  want text;
  mutable text[] := ARRAY['status', 'version', 'meeting_date', 'attendees', 'findings', 'death_classification', 'lama_main_reason', 'lama_preventable',
                          'referral_appropriate', 'referral_gap', 'closed_at', 'closed_by_staff_id', 'closed_late', 'voided_at', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL AND NOT system THEN
    RAISE EXCEPTION 'a review is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' OR NEW.version <> 0 OR NEW.meeting_date IS NOT NULL OR NEW.findings IS NOT NULL OR NEW.attendees IS NOT NULL
       OR NEW.death_classification IS NOT NULL OR NEW.lama_main_reason IS NOT NULL OR NEW.lama_preventable IS NOT NULL OR NEW.referral_appropriate IS NOT NULL
       OR NEW.referral_gap IS NOT NULL OR NEW.closed_at IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new review is open and empty' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.end_record_id IS NOT NULL THEN
      SELECT r.kind, r.status, r.patient_id, r.event_at, r.recorded_at, a.department_id INTO er
        FROM public.ip_end_record r JOIN public.admission a ON a.id = r.admission_id WHERE r.id = NEW.end_record_id;
      want := CASE er.kind WHEN 'LAMA' THEN 'LAMA' WHEN 'DEATH' THEN 'DEATH' WHEN 'REFERRED' THEN 'REFERRAL' END;
      IF NOT FOUND OR want IS NULL OR want <> NEW.kind OR er.patient_id <> NEW.patient_id OR er.department_id <> NEW.department_id OR er.event_at <> NEW.event_at
         OR (NOT system AND (er.status <> 'RECORDED' OR er.recorded_at <> now())) OR NEW.brought_dead IS NOT NULL THEN
        RAISE EXCEPTION 'a review is of a LAMA, death or referral record of the same patient, department and time, opened with it' USING ERRCODE = 'HIS33';
      END IF;
    ELSE
      SELECT x.kind, x.patient_id, x.death_at, x.disposed_at, x.brought_dead, e.department_id INTO d
        FROM public.ed_disposition x JOIN public.ed_case c ON c.id = x.ed_case_id JOIN public.encounter e ON e.id = c.encounter_id WHERE x.id = NEW.ed_disposition_id;
      want := CASE d.kind WHEN 'LAMA' THEN 'LAMA' WHEN 'DEATH' THEN 'DEATH' WHEN 'REFERRED_OUT' THEN 'REFERRAL' END;
      IF NOT FOUND OR want IS NULL OR want <> NEW.kind OR d.patient_id <> NEW.patient_id OR d.department_id <> NEW.department_id
         OR NEW.event_at IS DISTINCT FROM (CASE WHEN d.kind = 'DEATH' THEN d.death_at ELSE d.disposed_at END)
         OR NEW.brought_dead IS DISTINCT FROM (CASE WHEN d.kind = 'DEATH' THEN d.brought_dead END) THEN
        RAISE EXCEPTION 'a review is of an emergency LAMA, death or referral of the same patient, department and time' USING ERRCODE = 'HIS33';
      END IF;
    END IF;
    NEW.due_date := public.hospital_date(NEW.event_at) + CASE NEW.kind WHEN 'REFERRAL' THEN 14 ELSE 7 END;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'what a review is about never changes' USING ERRCODE = 'HIS33';
  END IF;
  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a closed or void review is frozen: it takes an addendum only' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a review moves its version by one' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.status = 'VOID' THEN
    IF NEW.voided_at IS NULL OR OLD.end_record_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.id = OLD.end_record_id AND r.status IN ('WITHDRAWN', 'VOIDED'))
       OR (to_jsonb(NEW) - ARRAY['status', 'version', 'voided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'voided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a review becomes void only with its withdrawn or voided end record' USING ERRCODE = 'HIS33';
    END IF;
    NEW.voided_at := now();
    RETURN NEW;
  END IF;
  IF NOT public.ipd_pharmacist_may(uid, 'quality.review.write') THEN
    RAISE EXCEPTION 'a review is written by the quality team, the medical superintendent or a head of department' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.meeting_date IS NOT NULL AND NEW.meeting_date > public.hospital_today() THEN
    RAISE EXCEPTION 'the meeting is today or earlier' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.status = 'OPEN' THEN
    IF NEW.closed_at IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'saving a draft does not close the review' USING ERRCODE = 'HIS33';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'CLOSED' THEN
    IF NEW.meeting_date IS NULL OR NEW.findings IS NULL OR char_length(btrim(NEW.findings)) < 30 THEN
      RAISE EXCEPTION 'a review is closed with the meeting date and findings of at least 30 characters' USING ERRCODE = 'HIS33';
    END IF;
    IF NOT (CASE NEW.kind WHEN 'DEATH' THEN NEW.death_classification IS NOT NULL
                          WHEN 'LAMA' THEN NEW.lama_main_reason IS NOT NULL AND NEW.lama_preventable IS NOT NULL
                          ELSE NEW.referral_appropriate IS NOT NULL AND NEW.referral_gap IS NOT NULL END) THEN
      RAISE EXCEPTION 'a review is closed with its classification' USING ERRCODE = 'HIS33';
    END IF;
    NEW.closed_at := now();
    NEW.closed_by_staff_id := acting;
    NEW.closed_late := public.hospital_today() > OLD.due_date;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'this change of a review is not allowed' USING ERRCODE = 'HIS33';
END $$;
REVOKE ALL ON FUNCTION case_review_guard() FROM PUBLIC;
CREATE TRIGGER case_review_guard BEFORE INSERT OR UPDATE ON case_review FOR EACH ROW EXECUTE FUNCTION case_review_guard();

CREATE FUNCTION case_review_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  rev record;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a review action is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  SELECT r.status INTO rev FROM public.case_review r WHERE r.id = NEW.review_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an action belongs to a review' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF rev.status <> 'OPEN' OR NEW.status <> 'OPEN' OR NEW.version <> 0 OR NEW.done_at IS NOT NULL OR NEW.removed_at IS NOT NULL
       OR NOT public.ipd_pharmacist_may(uid, 'quality.review.write')
       OR NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.owner_staff_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN
      RAISE EXCEPTION 'an action is added to an open review by its writer, for a serving owner' USING ERRCODE = 'HIS33';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'done_at', 'done_note', 'removed_at', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'done_at', 'done_note', 'removed_at', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what an action says never changes' USING ERRCODE = 'HIS33';
  END IF;
  IF OLD.status <> 'OPEN' OR OLD.removed_at IS NOT NULL OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'only an open action changes, and each change moves its version by one' USING ERRCODE = 'HIS33';
  END IF;
  IF NEW.status = 'DONE' THEN
    -- the owner marks it done, with a note, even after the review has closed
    IF acting <> OLD.owner_staff_id OR rev.status = 'VOID' OR NEW.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'an action is marked done by its owner' USING ERRCODE = 'HIS33';
    END IF;
    NEW.done_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status = 'OPEN' AND NEW.removed_at IS NOT NULL AND NEW.done_at IS NULL THEN
    IF rev.status <> 'OPEN' OR NOT public.ipd_pharmacist_may(uid, 'quality.review.write') THEN
      RAISE EXCEPTION 'an action is removed from an open review by its writer' USING ERRCODE = 'HIS33';
    END IF;
    NEW.removed_at := now();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'this change of an action is not allowed' USING ERRCODE = 'HIS33';
END $$;
REVOKE ALL ON FUNCTION case_review_action_guard() FROM PUBLIC;
CREATE TRIGGER case_review_action_guard BEFORE INSERT OR UPDATE ON case_review_action FOR EACH ROW EXECUTE FUNCTION case_review_action_guard();

CREATE FUNCTION case_review_addendum_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an addendum never changes' USING ERRCODE = 'HIS33';
  END IF;
  IF acting IS NULL OR NEW.added_by_staff_id <> acting OR NOT public.ipd_pharmacist_may(uid, 'quality.review.write')
     OR NOT EXISTS (SELECT 1 FROM public.case_review r WHERE r.id = NEW.review_id AND r.status = 'CLOSED') THEN
    RAISE EXCEPTION 'an addendum is added to a closed review by its writer' USING ERRCODE = 'HIS33';
  END IF;
  NEW.added_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION case_review_addendum_guard() FROM PUBLIC;
CREATE TRIGGER case_review_addendum_guard BEFORE INSERT OR UPDATE ON case_review_addendum FOR EACH ROW EXECUTE FUNCTION case_review_addendum_guard();

-- ---- Backfill: a review for every emergency LAMA, DEATH and REFERRED_OUT disposition that exists (the due dates come from the event dates, so old ones are overdue).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO case_review (kind, ed_disposition_id, patient_id, department_id, event_at, medico_legal, brought_dead)
SELECT CASE d.kind WHEN 'LAMA' THEN 'LAMA' WHEN 'DEATH' THEN 'DEATH' ELSE 'REFERRAL' END, d.id, d.patient_id, e.department_id,
       CASE WHEN d.kind = 'DEATH' THEN d.death_at ELSE d.disposed_at END, c.is_mlc, CASE WHEN d.kind = 'DEATH' THEN d.brought_dead END
  FROM ed_disposition d JOIN ed_case c ON c.id = d.ed_case_id JOIN encounter e ON e.id = c.encounter_id
 WHERE d.kind IN ('LAMA', 'DEATH', 'REFERRED_OUT');
