-- Slice 19 (ward care), part 3, nursing: the early-warning scale as a versioned master (W5), observations (W4), a doctor's review of
-- a high score (W6), intake and output (W7) and fall and pressure-sore reassessments (W8). The generated part is what Prisma writes from
-- prisma/schema; everything after "Hand-written" is by hand: checks, audit, grants and the guards (HIS27).

-- CreateTable
CREATE TABLE "ews_scale_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" INTEGER NOT NULL,
    "status" VARCHAR(12) NOT NULL,
    "effective_from" DATE NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "medium_from" INTEGER NOT NULL,
    "high_from" INTEGER NOT NULL,
    "single_parameter_points" INTEGER NOT NULL,
    "interval_zero_min" INTEGER NOT NULL,
    "interval_low_min" INTEGER NOT NULL,
    "interval_low_medium_min" INTEGER NOT NULL,
    "interval_medium_min" INTEGER NOT NULL,
    "interval_high_min" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ews_scale_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ews_scale_band" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version_id" UUID NOT NULL,
    "parameter" VARCHAR(20) NOT NULL,
    "low" INTEGER,
    "high" INTEGER,
    "points" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ews_scale_band_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_observation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_staff_id" UUID NOT NULL,
    "respiratory_rate" INTEGER,
    "spo2" INTEGER,
    "on_oxygen" BOOLEAN,
    "systolic_bp" INTEGER,
    "diastolic_bp" INTEGER,
    "pulse" INTEGER,
    "temperature_tenths" INTEGER,
    "consciousness" VARCHAR(16),
    "pain_score" INTEGER,
    "note" VARCHAR(500),
    "scale_version_id" UUID NOT NULL,
    "score_calculated" BOOLEAN NOT NULL,
    "points" JSONB,
    "total_points" INTEGER,
    "highest_single_points" INTEGER,
    "band" VARCHAR(12),
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "error_reason" VARCHAR(200),
    "error_at" TIMESTAMPTZ(6),
    "error_by_staff_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_ews_review" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "observation_id" UUID NOT NULL,
    "admission_id" UUID NOT NULL,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by_staff_id" UUID NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_ews_review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_fluid_entry" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_staff_id" UUID NOT NULL,
    "direction" VARCHAR(3) NOT NULL,
    "route" VARCHAR(12) NOT NULL,
    "volume_ml" INTEGER NOT NULL,
    "note" VARCHAR(200),
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "error_reason" VARCHAR(200),
    "error_at" TIMESTAMPTZ(6),
    "error_by_staff_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_fluid_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_risk_assessment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "level" VARCHAR(4) NOT NULL,
    "score" INTEGER,
    "note" VARCHAR(500),
    "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assessed_by_staff_id" UUID NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "error_reason" VARCHAR(200),
    "error_at" TIMESTAMPTZ(6),
    "error_by_staff_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_risk_assessment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ews_scale_version_version_key" ON "ews_scale_version"("version");

-- CreateIndex
CREATE INDEX "ews_scale_band_version_id_parameter_idx" ON "ews_scale_band"("version_id", "parameter");

-- CreateIndex
CREATE INDEX "ip_observation_admission_id_observed_at_idx" ON "ip_observation"("admission_id", "observed_at");

-- CreateIndex
CREATE INDEX "ip_observation_patient_id_idx" ON "ip_observation"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_ews_review_observation_id_key" ON "ip_ews_review"("observation_id");

-- CreateIndex
CREATE INDEX "ip_ews_review_admission_id_idx" ON "ip_ews_review"("admission_id");

-- CreateIndex
CREATE INDEX "ip_fluid_entry_admission_id_observed_at_idx" ON "ip_fluid_entry"("admission_id", "observed_at");

-- CreateIndex
CREATE INDEX "ip_fluid_entry_patient_id_idx" ON "ip_fluid_entry"("patient_id");

-- CreateIndex
CREATE INDEX "ip_risk_assessment_admission_id_kind_assessed_at_idx" ON "ip_risk_assessment"("admission_id", "kind", "assessed_at");

-- CreateIndex
CREATE INDEX "ip_risk_assessment_patient_id_idx" ON "ip_risk_assessment"("patient_id");

-- AddForeignKey
ALTER TABLE "ews_scale_band" ADD CONSTRAINT "ews_scale_band_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "ews_scale_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_observation" ADD CONSTRAINT "ip_observation_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_observation" ADD CONSTRAINT "ip_observation_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_observation" ADD CONSTRAINT "ip_observation_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_observation" ADD CONSTRAINT "ip_observation_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_observation" ADD CONSTRAINT "ip_observation_scale_version_id_fkey" FOREIGN KEY ("scale_version_id") REFERENCES "ews_scale_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_observation" ADD CONSTRAINT "ip_observation_error_by_staff_id_fkey" FOREIGN KEY ("error_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_ews_review" ADD CONSTRAINT "ip_ews_review_observation_id_fkey" FOREIGN KEY ("observation_id") REFERENCES "ip_observation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_ews_review" ADD CONSTRAINT "ip_ews_review_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_ews_review" ADD CONSTRAINT "ip_ews_review_reviewed_by_staff_id_fkey" FOREIGN KEY ("reviewed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_fluid_entry" ADD CONSTRAINT "ip_fluid_entry_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_fluid_entry" ADD CONSTRAINT "ip_fluid_entry_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_fluid_entry" ADD CONSTRAINT "ip_fluid_entry_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_fluid_entry" ADD CONSTRAINT "ip_fluid_entry_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_fluid_entry" ADD CONSTRAINT "ip_fluid_entry_error_by_staff_id_fkey" FOREIGN KEY ("error_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_risk_assessment" ADD CONSTRAINT "ip_risk_assessment_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_risk_assessment" ADD CONSTRAINT "ip_risk_assessment_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_risk_assessment" ADD CONSTRAINT "ip_risk_assessment_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_risk_assessment" ADD CONSTRAINT "ip_risk_assessment_assessed_by_staff_id_fkey" FOREIGN KEY ("assessed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_risk_assessment" ADD CONSTRAINT "ip_risk_assessment_error_by_staff_id_fkey" FOREIGN KEY ("error_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- =====================================================================
-- Hand-written
-- =====================================================================

-- ---- The scale master (W5): reference data, inserted by the base seed, never changed (a new version supersedes).
ALTER TABLE ews_scale_version
  ADD CONSTRAINT ews_scale_version_shape CHECK (
    version >= 1 AND status IN ('PROVISIONAL', 'APPROVED')
    AND his_is_clean_text(name) AND char_length(name) BETWEEN 3 AND 80
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 500))
    AND medium_from >= 1 AND high_from > medium_from AND single_parameter_points >= 1
    AND interval_zero_min BETWEEN 5 AND 2880 AND interval_low_min BETWEEN 5 AND 2880 AND interval_low_medium_min BETWEEN 5 AND 2880
    AND interval_medium_min BETWEEN 5 AND 2880 AND interval_high_min BETWEEN 5 AND 2880);
ALTER TABLE ews_scale_band
  ADD CONSTRAINT ews_scale_band_shape CHECK (
    parameter IN ('RESPIRATORY_RATE', 'SPO2', 'OXYGEN', 'SYSTOLIC_BP', 'PULSE', 'CONSCIOUSNESS', 'TEMPERATURE')
    AND points BETWEEN 0 AND 9 AND (low IS NULL OR high IS NULL OR low <= high));

-- ---- Observations (W4)
ALTER TABLE ip_observation
  ADD CONSTRAINT ip_observation_ranges CHECK (
    (respiratory_rate IS NULL OR respiratory_rate BETWEEN 0 AND 80)
    AND (spo2 IS NULL OR spo2 BETWEEN 50 AND 100)
    AND (systolic_bp IS NULL OR systolic_bp BETWEEN 40 AND 300)
    AND (diastolic_bp IS NULL OR diastolic_bp BETWEEN 20 AND 200)
    AND (systolic_bp IS NULL OR diastolic_bp IS NULL OR diastolic_bp < systolic_bp)
    AND (pulse IS NULL OR pulse BETWEEN 20 AND 300)
    AND (temperature_tenths IS NULL OR temperature_tenths BETWEEN 250 AND 450)
    AND (pain_score IS NULL OR pain_score BETWEEN 0 AND 10)
    AND (consciousness IS NULL OR consciousness IN ('ALERT', 'NEW_CONFUSION', 'VOICE', 'PAIN', 'UNRESPONSIVE'))),
  ADD CONSTRAINT ip_observation_a_measure CHECK (
    respiratory_rate IS NOT NULL OR spo2 IS NOT NULL OR on_oxygen IS NOT NULL OR systolic_bp IS NOT NULL OR diastolic_bp IS NOT NULL
    OR pulse IS NOT NULL OR temperature_tenths IS NOT NULL OR consciousness IS NOT NULL OR pain_score IS NOT NULL),
  ADD CONSTRAINT ip_observation_score_shape CHECK (
    (score_calculated AND points IS NOT NULL AND jsonb_typeof(points) = 'object' AND total_points IS NOT NULL AND highest_single_points IS NOT NULL
       AND band IN ('ZERO', 'LOW', 'LOW_MEDIUM', 'MEDIUM', 'HIGH') AND total_points >= 0 AND highest_single_points BETWEEN 0 AND total_points)
    OR (NOT score_calculated AND points IS NULL AND total_points IS NULL AND highest_single_points IS NULL AND band IS NULL)),
  ADD CONSTRAINT ip_observation_state CHECK (
    version >= 0 AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 500))
    AND ((status = 'ACTIVE' AND error_reason IS NULL AND error_at IS NULL AND error_by_staff_id IS NULL)
      OR (status = 'ENTERED_IN_ERROR' AND error_reason IS NOT NULL AND his_is_clean_text(error_reason) AND char_length(error_reason) BETWEEN 3 AND 200
          AND error_at IS NOT NULL AND error_by_staff_id IS NOT NULL)));

ALTER TABLE ip_ews_review
  ADD CONSTRAINT ip_ews_review_shape CHECK (his_is_clean_text(note) AND char_length(note) BETWEEN 3 AND 500);

-- ---- Intake and output (W7)
ALTER TABLE ip_fluid_entry
  ADD CONSTRAINT ip_fluid_entry_shape CHECK (
    volume_ml BETWEEN 1 AND 5000
    AND ((direction = 'IN' AND route IN ('ORAL', 'IV', 'TUBE_FEED', 'BLOOD', 'OTHER'))
      OR (direction = 'OUT' AND route IN ('URINE', 'DRAIN', 'VOMIT', 'STOOL', 'ASPIRATE', 'OTHER')))
    AND version >= 0 AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 200))
    AND ((status = 'ACTIVE' AND error_reason IS NULL AND error_at IS NULL AND error_by_staff_id IS NULL)
      OR (status = 'ENTERED_IN_ERROR' AND error_reason IS NOT NULL AND his_is_clean_text(error_reason) AND char_length(error_reason) BETWEEN 3 AND 200
          AND error_at IS NOT NULL AND error_by_staff_id IS NOT NULL)));

-- ---- Risk reassessments (W8)
ALTER TABLE ip_risk_assessment
  ADD CONSTRAINT ip_risk_assessment_shape CHECK (
    kind IN ('FALL', 'PRESSURE') AND level IN ('LOW', 'HIGH') AND (score IS NULL OR score BETWEEN 0 AND 100)
    AND version >= 0 AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 500))
    AND ((status = 'ACTIVE' AND error_reason IS NULL AND error_at IS NULL AND error_by_staff_id IS NULL)
      OR (status = 'ENTERED_IN_ERROR' AND error_reason IS NOT NULL AND his_is_clean_text(error_reason) AND char_length(error_reason) BETWEEN 3 AND 200
          AND error_at IS NOT NULL AND error_by_staff_id IS NOT NULL)));

SELECT his_enable_audit('ews_scale_version', 'full');
SELECT his_enable_audit('ews_scale_band', 'full');
SELECT his_enable_audit('ip_observation', 'full');
SELECT his_enable_audit('ip_ews_review', 'full');
SELECT his_enable_audit('ip_fluid_entry', 'full');
SELECT his_enable_audit('ip_risk_assessment', 'full');

REVOKE ALL ON ews_scale_version, ews_scale_band, ip_observation, ip_ews_review, ip_fluid_entry, ip_risk_assessment FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ews_scale_version, ews_scale_band, ip_observation, ip_ews_review, ip_fluid_entry, ip_risk_assessment TO his_app;
-- Rows never change except entering one in error.
GRANT UPDATE (status, error_reason, error_at, error_by_staff_id, version) ON ip_observation TO his_app;
GRANT UPDATE (status, error_reason, error_at, error_by_staff_id, version) ON ip_fluid_entry TO his_app;
GRANT UPDATE (status, error_reason, error_at, error_by_staff_id, version) ON ip_risk_assessment TO his_app;
-- his_report: the scale (reference data) only. Observations, fluids and reviews are clinical: the ward screens read them through the API.
GRANT SELECT ON ews_scale_version, ews_scale_band TO his_report;

-- ---- Who may write on the ward: the user's LIVE grant of the permission for the unit of the admission's current bed
-- (ipd_doctor_may is the doctors' version, by department).
CREATE FUNCTION ipd_nurse_may(p_admission uuid, p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.his_mlc_has_permission(u.id, p_permission, b.unit_id)
      FROM public.admission a
      JOIN public.bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      JOIN public.bed b ON b.id = st.bed_id
      JOIN public.app_user u ON u.id = p_user
      JOIN public.staff s ON s.id = u.staff_id
     WHERE a.id = p_admission AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_nurse_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_nurse_may(uuid, uuid, text) TO his_app;

-- ---- The observation (HIS27). INSERT: for an admission IN_WARD, its encounter and patient; recorded by the signed-in ward nurse of the
-- ward the patient is in (inpatient.observation.record); taken not more than 2 hours (one minute of clock slack) before, nor more than
-- 2 minutes (and one of slack) after, now, and not before the patient reached the ward; scored against the LATEST scale version and the
-- stored score equal to what the version's bands give (all seven parameters: points, total, highest single, band; fewer: no score).
-- UPDATE: only entering it in error, once, by a nurse of that ward, with a reason.
CREATE FUNCTION ip_observation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  sc record;
  p text;
  v integer;
  pts integer;
  n integer := 0;
  total integer := 0;
  hi integer := 0;
  calc jsonb := '{}'::jsonb;
  bnd text;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.ward_arrived_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'observations are recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.observation.record') THEN
    RAISE EXCEPTION 'observations are recorded by a nurse of the ward the patient is in' USING ERRCODE = 'HIS27';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an observation never changes: it can only be entered in error' USING ERRCODE = 'HIS27';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an observation is entered in error once, and never back' USING ERRCODE = 'HIS27';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an observation moves its version by one' USING ERRCODE = 'HIS27';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an observation is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.recorded_by_staff_id <> acting THEN
    RAISE EXCEPTION 'an observation is recorded by the signed-in nurse' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new observation is active' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at > now() + interval '3 minutes' THEN
    RAISE EXCEPTION 'an observation cannot be taken in the future' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at < now() - interval '121 minutes' THEN
    RAISE EXCEPTION 'an observation is recorded within 2 hours of being taken' USING ERRCODE = 'HIS27';
  END IF;
  IF adm.ward_arrived_at IS NULL OR NEW.observed_at < adm.ward_arrived_at THEN
    RAISE EXCEPTION 'an observation cannot be taken before the patient reached the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT s.id, s.medium_from, s.high_from, s.single_parameter_points INTO sc
    FROM public.ews_scale_version s ORDER BY s.version DESC LIMIT 1;
  IF NOT FOUND OR sc.id <> NEW.scale_version_id THEN
    RAISE EXCEPTION 'an observation is scored against the latest early-warning scale' USING ERRCODE = 'HIS27';
  END IF;
  FOR p IN SELECT unnest(ARRAY['RESPIRATORY_RATE', 'SPO2', 'OXYGEN', 'SYSTOLIC_BP', 'PULSE', 'CONSCIOUSNESS', 'TEMPERATURE']) LOOP
    v := CASE p
      WHEN 'RESPIRATORY_RATE' THEN NEW.respiratory_rate
      WHEN 'SPO2' THEN NEW.spo2
      WHEN 'OXYGEN' THEN CASE WHEN NEW.on_oxygen IS NULL THEN NULL WHEN NEW.on_oxygen THEN 1 ELSE 0 END
      WHEN 'SYSTOLIC_BP' THEN NEW.systolic_bp
      WHEN 'PULSE' THEN NEW.pulse
      WHEN 'CONSCIOUSNESS' THEN CASE WHEN NEW.consciousness IS NULL THEN NULL WHEN NEW.consciousness = 'ALERT' THEN 0 ELSE 1 END
      ELSE NEW.temperature_tenths END;
    IF v IS NOT NULL THEN
      n := n + 1;
      SELECT b.points INTO pts FROM public.ews_scale_band b
       WHERE b.version_id = sc.id AND b.parameter = p AND (b.low IS NULL OR v >= b.low) AND (b.high IS NULL OR v <= b.high)
       ORDER BY b.points DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'the early-warning scale has no band for this value' USING ERRCODE = 'HIS27';
      END IF;
      calc := calc || jsonb_build_object(p, pts);
      total := total + pts;
      IF pts > hi THEN hi := pts; END IF;
    END IF;
  END LOOP;
  IF n = 7 THEN
    bnd := CASE WHEN total >= sc.high_from THEN 'HIGH' WHEN total >= sc.medium_from THEN 'MEDIUM'
                WHEN hi >= sc.single_parameter_points THEN 'LOW_MEDIUM' WHEN total = 0 THEN 'ZERO' ELSE 'LOW' END;
    IF NOT NEW.score_calculated OR NEW.points IS DISTINCT FROM calc OR NEW.total_points IS DISTINCT FROM total
       OR NEW.highest_single_points IS DISTINCT FROM hi OR NEW.band IS DISTINCT FROM bnd THEN
      RAISE EXCEPTION 'the stored score is not what the early-warning scale gives' USING ERRCODE = 'HIS27';
    END IF;
  ELSIF NEW.score_calculated OR NEW.points IS NOT NULL OR NEW.total_points IS NOT NULL OR NEW.highest_single_points IS NOT NULL OR NEW.band IS NOT NULL THEN
    RAISE EXCEPTION 'a score is calculated only when all seven parameters are recorded' USING ERRCODE = 'HIS27';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_observation_guard() FROM PUBLIC;
CREATE TRIGGER ip_observation_guard BEFORE INSERT OR UPDATE ON ip_observation
  FOR EACH ROW EXECUTE FUNCTION ip_observation_guard();

-- ---- A doctor's review (HIS27): insert-only; of an active observation scored MEDIUM or HIGH, of an admission IN_WARD, by the
-- signed-in doctor of the admission's department holding inpatient.ews.review. The time is the database's.
CREATE FUNCTION ip_ews_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o record;
  acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a review never changes' USING ERRCODE = 'HIS27';
  END IF;
  SELECT x.admission_id, x.encounter_id, x.status, x.band, a.status AS admission_status INTO o
    FROM public.ip_observation x JOIN public.admission a ON a.id = x.admission_id WHERE x.id = NEW.observation_id;
  IF NOT FOUND OR o.admission_id <> NEW.admission_id THEN
    RAISE EXCEPTION 'a review is of an observation of its admission' USING ERRCODE = 'HIS27';
  END IF;
  IF o.admission_status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a review is recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  IF o.status <> 'ACTIVE' OR o.band IS NULL OR o.band NOT IN ('MEDIUM', 'HIGH') THEN
    RAISE EXCEPTION 'only an active observation scored medium or high is reviewed' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NEW.reviewed_by_staff_id <> acting
     OR NOT public.ipd_doctor_may(o.encounter_id, public.his_current_user_id(), 'inpatient.ews.review') THEN
    RAISE EXCEPTION 'a review is recorded by a doctor of the admission''s department' USING ERRCODE = 'HIS27';
  END IF;
  NEW.reviewed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_ews_review_guard() FROM PUBLIC;
CREATE TRIGGER ip_ews_review_guard BEFORE INSERT OR UPDATE ON ip_ews_review
  FOR EACH ROW EXECUTE FUNCTION ip_ews_review_guard();

-- ---- Intake and output (HIS27): the observation's rules (window, nurse, admission) without a score and without the arrival check.
CREATE FUNCTION ip_fluid_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'intake and output are recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.observation.record') THEN
    RAISE EXCEPTION 'intake and output are recorded by a nurse of the ward the patient is in' USING ERRCODE = 'HIS27';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an entry never changes: it can only be entered in error' USING ERRCODE = 'HIS27';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an entry is entered in error once, and never back' USING ERRCODE = 'HIS27';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an entry moves its version by one' USING ERRCODE = 'HIS27';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an entry is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.recorded_by_staff_id <> acting OR NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'an entry is recorded, active, by the signed-in nurse' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at > now() + interval '3 minutes' THEN
    RAISE EXCEPTION 'an entry cannot be measured in the future' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.observed_at < now() - interval '121 minutes' THEN
    RAISE EXCEPTION 'an entry is recorded within 2 hours of being measured' USING ERRCODE = 'HIS27';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_fluid_entry_guard() FROM PUBLIC;
CREATE TRIGGER ip_fluid_entry_guard BEFORE INSERT OR UPDATE ON ip_fluid_entry
  FOR EACH ROW EXECUTE FUNCTION ip_fluid_entry_guard();

-- ---- Risk reassessments (HIS27): by a ward nurse, for an admission IN_WARD; the time is the database's; only entering in error changes.
CREATE FUNCTION ip_risk_assessment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a risk is reassessed only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.observation.record') THEN
    RAISE EXCEPTION 'a risk is reassessed by a nurse of the ward the patient is in' USING ERRCODE = 'HIS27';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an assessment never changes: it can only be entered in error' USING ERRCODE = 'HIS27';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an assessment is entered in error once, and never back' USING ERRCODE = 'HIS27';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an assessment moves its version by one' USING ERRCODE = 'HIS27';
    END IF;
    NEW.error_at := now();
    NEW.error_by_staff_id := acting;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an assessment is for its admission''s encounter and patient' USING ERRCODE = 'HIS27';
  END IF;
  IF NEW.assessed_by_staff_id <> acting OR NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'an assessment is made, active, by the signed-in nurse' USING ERRCODE = 'HIS27';
  END IF;
  NEW.assessed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_risk_assessment_guard() FROM PUBLIC;
CREATE TRIGGER ip_risk_assessment_guard BEFORE INSERT OR UPDATE ON ip_risk_assessment
  FOR EACH ROW EXECUTE FUNCTION ip_risk_assessment_guard();

