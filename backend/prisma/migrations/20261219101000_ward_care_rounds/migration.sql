-- Slice 19 (ward care), part 2: the doctor's round note (W2) and the round_due_time setting (W9). The generated part (CreateTable,
-- CreateIndex, AddForeignKey) is what Prisma writes from prisma/schema; everything after it is hand-written: checks, audit, grants,
-- and the guards (HIS27). Guard SQLSTATE HIS27 is this slice's (the nursing tables of part 3 use it too).

-- CreateTable
CREATE TABLE "ip_round_note" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "author_staff_id" UUID NOT NULL,
    "first_signed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_round_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_round_note_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "note_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "findings" VARCHAR(4000),
    "assessment" VARCHAR(2000) NOT NULL,
    "plan" VARCHAR(2000) NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signed_by_staff_id" UUID NOT NULL,
    "amendment_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_round_note_version_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ip_round_note_admission_id_first_signed_at_idx" ON "ip_round_note"("admission_id", "first_signed_at");

-- CreateIndex
CREATE INDEX "ip_round_note_patient_id_idx" ON "ip_round_note"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_round_note_version_note_id_version_no_key" ON "ip_round_note_version"("note_id", "version_no");

-- AddForeignKey
ALTER TABLE "ip_round_note" ADD CONSTRAINT "ip_round_note_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_round_note" ADD CONSTRAINT "ip_round_note_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_round_note" ADD CONSTRAINT "ip_round_note_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_round_note" ADD CONSTRAINT "ip_round_note_author_staff_id_fkey" FOREIGN KEY ("author_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_round_note_version" ADD CONSTRAINT "ip_round_note_version_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "ip_round_note"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_round_note_version" ADD CONSTRAINT "ip_round_note_version_signed_by_staff_id_fkey" FOREIGN KEY ("signed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written
-- =====================================================================
ALTER TABLE ip_round_note_version
  ADD CONSTRAINT ip_round_note_version_shape CHECK (
    version_no >= 1
    AND (findings IS NULL OR (his_is_clean_text(findings) AND char_length(findings) BETWEEN 1 AND 4000))
    AND his_is_clean_text(assessment) AND char_length(assessment) BETWEEN 3 AND 2000
    AND his_is_clean_text(plan) AND char_length(plan) BETWEEN 3 AND 2000
    AND ((version_no = 1) = (amendment_reason IS NULL))
    AND (amendment_reason IS NULL OR (his_is_clean_text(amendment_reason) AND char_length(amendment_reason) BETWEEN 3 AND 200)));

SELECT his_enable_audit('ip_round_note', 'full');
SELECT his_enable_audit('ip_round_note_version', 'full');

-- Insert-only: no UPDATE grant at all (an amendment is a new version row). No DELETE.
REVOKE ALL ON ip_round_note, ip_round_note_version FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_round_note, ip_round_note_version TO his_app;
-- his_report: nothing (clinical text). The ward screens read through the API.

-- The note (HIS27): written while the admission is IN_WARD, for its encounter and patient, by the signed-in doctor of the admission's
-- department holding inpatient.round.write (the author is that doctor), once the allergy list is reviewed on the admission's encounter.
-- Never updated. The time is the database's.
CREATE FUNCTION ip_round_note_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a round note never changes: an amendment is a new version' USING ERRCODE = 'HIS27';
  END IF;
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a round note is written only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a round note is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NEW.author_staff_id <> acting
     OR NOT public.ipd_doctor_may(NEW.encounter_id, public.his_current_user_id(), 'inpatient.round.write') THEN
    RAISE EXCEPTION 'a round note is written by a doctor of the admission''s department' USING ERRCODE = 'HIS27';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
    RAISE EXCEPTION 'a round note needs the allergy list reviewed on this admission' USING ERRCODE = 'HIS27';
  END IF;
  NEW.first_signed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_round_note_guard() FROM PUBLIC;
CREATE TRIGGER ip_round_note_guard BEFORE INSERT OR UPDATE ON ip_round_note
  FOR EACH ROW EXECUTE FUNCTION ip_round_note_guard();

-- Every note has its first version, written in the same transaction.
CREATE FUNCTION ip_round_note_has_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.ip_round_note_version v WHERE v.note_id = NEW.id AND v.version_no = 1) THEN
    RAISE EXCEPTION 'a round note has its first version' USING ERRCODE = 'HIS27';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ip_round_note_has_version() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ip_round_note_has_version AFTER INSERT ON ip_round_note
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_round_note_has_version();

-- A version (HIS27): the next number of its note; signed by the signed-in staff member, who for an amendment is the note's author
-- (nobody amends another doctor's note) and for the first version is the author; the admission still IN_WARD; the time is the database's.
CREATE FUNCTION ip_round_note_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  n record;
  acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a round note version never changes' USING ERRCODE = 'HIS27';
  END IF;
  SELECT x.author_staff_id, x.encounter_id, a.status INTO n
    FROM public.ip_round_note x JOIN public.admission a ON a.id = x.admission_id WHERE x.id = NEW.note_id;
  IF NOT FOUND OR n.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a round note is written or amended only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR acting <> n.author_staff_id OR NEW.signed_by_staff_id <> acting THEN
    RAISE EXCEPTION 'only the author amends a round note' USING ERRCODE = 'HIS27';
  END IF;
  IF NOT public.ipd_doctor_may(n.encounter_id, public.his_current_user_id(), 'inpatient.round.write') THEN
    RAISE EXCEPTION 'a round note is signed by a doctor of the admission''s department' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.version_no <> coalesce((SELECT max(v.version_no) FROM public.ip_round_note_version v WHERE v.note_id = NEW.note_id), 0) + 1 THEN
    RAISE EXCEPTION 'a round note version is the next number' USING ERRCODE = 'HIS27';
  END IF;
  NEW.signed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_round_note_version_guard() FROM PUBLIC;
CREATE TRIGGER ip_round_note_version_guard BEFORE INSERT OR UPDATE ON ip_round_note_version
  FOR EACH ROW EXECUTE FUNCTION ip_round_note_version_guard();

-- =====================================================================
-- The round_due_time setting (W9): HH:MM hospital time. Replaces the check of platform_jobs (keeping its keys).
-- =====================================================================
ALTER TABLE app_setting DROP CONSTRAINT app_setting_value;
ALTER TABLE app_setting
  ADD CONSTRAINT app_setting_value CHECK (
    CASE key
      WHEN 'census_first_date' THEN value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      WHEN 'refresh_token_retention_days' THEN value ~ '^[1-9][0-9]{0,3}$'
      WHEN 'round_due_time' THEN value ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      ELSE false
    END
  );
