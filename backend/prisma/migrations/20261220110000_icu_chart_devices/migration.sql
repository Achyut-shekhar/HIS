-- Slice 23 (the ICU stay): the hourly ICU chart and device episodes (docs/decisions/0027-icu.md).
-- ip_observation gains icu_entry (the observation belongs to an hourly ICU entry: it may carry no vitals, and the person who writes it holds
-- inpatient.icu.chart.record instead of inpatient.observation.record); ip_icu_observation is the entry's ICU row (1:1, same id); the intake and
-- output lines of an entry are ordinary ip_fluid_entry rows written in the same transaction. ip_device_episode is a ventilator, central line or
-- urinary catheter episode. Guard SQLSTATE HIS31 for the new tables; the observation and fluid guards keep HIS27.

-- AlterTable
ALTER TABLE "ip_observation" ADD COLUMN     "icu_entry" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ip_icu_observation" (
    "id" UUID NOT NULL,
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL,
    "mean_arterial_pressure" INTEGER,
    "cvp_cmh2o" INTEGER,
    "gcs_eye" INTEGER,
    "gcs_verbal" INTEGER,
    "gcs_verbal_t" BOOLEAN NOT NULL DEFAULT false,
    "gcs_motor" INTEGER,
    "gcs_total" INTEGER,
    "pupil_left_mm" INTEGER,
    "pupil_left_reaction" VARCHAR(8),
    "pupil_right_mm" INTEGER,
    "pupil_right_reaction" VARCHAR(8),
    "rass" INTEGER,
    "vent_mode" VARCHAR(8),
    "fio2" INTEGER,
    "peep" INTEGER,
    "set_rate" INTEGER,
    "tidal_volume_ml" INTEGER,
    "peak_pressure" INTEGER,
    "glucose_mg_dl" INTEGER,
    "infusions" JSONB NOT NULL DEFAULT '[]',
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_icu_observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_device_episode" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "detail" VARCHAR(30) NOT NULL,
    "side" VARCHAR(5),
    "inserted_at" TIMESTAMPTZ(6) NOT NULL,
    "inserted_where" VARCHAR(20) NOT NULL,
    "inserted_by_staff_id" UUID,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recorded_by_staff_id" UUID NOT NULL,
    "note" VARCHAR(200),
    "status" VARCHAR(16) NOT NULL DEFAULT 'IN_PLACE',
    "removed_at" TIMESTAMPTZ(6),
    "removal_reason" VARCHAR(20),
    "removal_reason_note" VARCHAR(200),
    "removed_by_staff_id" UUID,
    "error_reason" VARCHAR(200),
    "error_at" TIMESTAMPTZ(6),
    "error_by_staff_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_device_episode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ip_icu_observation_admission_id_observed_at_idx" ON "ip_icu_observation"("admission_id", "observed_at");

-- CreateIndex
CREATE INDEX "ip_icu_observation_patient_id_idx" ON "ip_icu_observation"("patient_id");

-- CreateIndex
CREATE INDEX "ip_device_episode_admission_id_inserted_at_idx" ON "ip_device_episode"("admission_id", "inserted_at");

-- CreateIndex
CREATE INDEX "ip_device_episode_patient_id_idx" ON "ip_device_episode"("patient_id");

-- AddForeignKey
ALTER TABLE "ip_icu_observation" ADD CONSTRAINT "ip_icu_observation_id_fkey" FOREIGN KEY ("id") REFERENCES "ip_observation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_icu_observation" ADD CONSTRAINT "ip_icu_observation_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_icu_observation" ADD CONSTRAINT "ip_icu_observation_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_device_episode" ADD CONSTRAINT "ip_device_episode_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_device_episode" ADD CONSTRAINT "ip_device_episode_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_device_episode" ADD CONSTRAINT "ip_device_episode_inserted_by_staff_id_fkey" FOREIGN KEY ("inserted_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_device_episode" ADD CONSTRAINT "ip_device_episode_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_device_episode" ADD CONSTRAINT "ip_device_episode_removed_by_staff_id_fkey" FOREIGN KEY ("removed_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_device_episode" ADD CONSTRAINT "ip_device_episode_error_by_staff_id_fkey" FOREIGN KEY ("error_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---- ip_observation: an ICU entry may carry no vitals (its ICU measures or intake and output lines are the measure)
ALTER TABLE ip_observation DROP CONSTRAINT ip_observation_a_measure;
ALTER TABLE ip_observation
  ADD CONSTRAINT ip_observation_a_measure CHECK (
    icu_entry OR respiratory_rate IS NOT NULL OR spo2 IS NOT NULL OR on_oxygen IS NOT NULL OR systolic_bp IS NOT NULL OR diastolic_bp IS NOT NULL
    OR pulse IS NOT NULL OR temperature_tenths IS NOT NULL OR consciousness IS NOT NULL OR pain_score IS NOT NULL);

-- ---- ip_icu_observation
ALTER TABLE ip_icu_observation
  ADD CONSTRAINT ip_icu_observation_ranges CHECK (
    (mean_arterial_pressure IS NULL OR mean_arterial_pressure BETWEEN 20 AND 250)
    AND (cvp_cmh2o IS NULL OR cvp_cmh2o BETWEEN -5 AND 40)
    AND (gcs_eye IS NULL OR gcs_eye BETWEEN 1 AND 4)
    AND (gcs_verbal IS NULL OR gcs_verbal BETWEEN 1 AND 5)
    AND (gcs_motor IS NULL OR gcs_motor BETWEEN 1 AND 6)
    AND (gcs_total IS NULL OR gcs_total BETWEEN 3 AND 15)
    AND (pupil_left_mm IS NULL OR pupil_left_mm BETWEEN 1 AND 9)
    AND (pupil_right_mm IS NULL OR pupil_right_mm BETWEEN 1 AND 9)
    AND (pupil_left_reaction IS NULL OR pupil_left_reaction IN ('BRISK', 'SLUGGISH', 'FIXED'))
    AND (pupil_right_reaction IS NULL OR pupil_right_reaction IN ('BRISK', 'SLUGGISH', 'FIXED'))
    AND (rass IS NULL OR rass BETWEEN -5 AND 4)
    AND (vent_mode IS NULL OR vent_mode IN ('VC', 'PC', 'SIMV', 'PSV', 'CPAP', 'NIV', 'HFNC', 'NONE'))
    AND (fio2 IS NULL OR fio2 BETWEEN 21 AND 100)
    AND (peep IS NULL OR peep BETWEEN 0 AND 30)
    AND (set_rate IS NULL OR set_rate BETWEEN 0 AND 60)
    AND (tidal_volume_ml IS NULL OR tidal_volume_ml BETWEEN 50 AND 1500)
    AND (peak_pressure IS NULL OR peak_pressure BETWEEN 0 AND 80)
    AND (glucose_mg_dl IS NULL OR glucose_mg_dl BETWEEN 20 AND 800)),
  -- GCS: eye, verbal (a number, or T when intubated) and motor, all or none, with the total
  ADD CONSTRAINT ip_icu_observation_gcs CHECK (
    NOT (gcs_verbal IS NOT NULL AND gcs_verbal_t)
    AND (gcs_eye IS NULL) = (gcs_motor IS NULL)
    AND (gcs_eye IS NULL) = (gcs_verbal IS NULL AND NOT gcs_verbal_t)
    AND (gcs_eye IS NULL) = (gcs_total IS NULL)),
  -- A setting needs its mode (FiO2 alone is oxygen therapy and is allowed)
  ADD CONSTRAINT ip_icu_observation_vent CHECK (vent_mode IS NOT NULL OR (peep IS NULL AND set_rate IS NULL AND tidal_volume_ml IS NULL AND peak_pressure IS NULL)),
  ADD CONSTRAINT ip_icu_observation_infusions CHECK (jsonb_typeof(infusions) = 'array' AND jsonb_array_length(infusions) <= 10),
  ADD CONSTRAINT ip_icu_observation_state CHECK (version >= 0 AND status IN ('ACTIVE', 'ENTERED_IN_ERROR'));

-- ---- ip_device_episode
ALTER TABLE ip_device_episode
  ADD CONSTRAINT ip_device_episode_shape CHECK (
    kind IN ('VENTILATOR', 'CENTRAL_LINE', 'URINARY_CATHETER')
    AND ((kind = 'VENTILATOR' AND detail IN ('ENDOTRACHEAL_TUBE', 'TRACHEOSTOMY'))
      OR (kind = 'CENTRAL_LINE' AND detail IN ('SUBCLAVIAN', 'INTERNAL_JUGULAR', 'FEMORAL', 'PICC', 'OTHER'))
      OR (kind = 'URINARY_CATHETER' AND detail IN ('URETHRAL', 'SUPRAPUBIC')))
    AND (side IS NULL OR (kind = 'CENTRAL_LINE' AND side IN ('LEFT', 'RIGHT')))
    AND (kind <> 'CENTRAL_LINE' OR detail = 'OTHER' OR side IS NOT NULL)
    AND inserted_where IN ('THIS_UNIT', 'OT', 'EMERGENCY', 'WARD', 'OUTSIDE_HOSPITAL')
    AND (inserted_by_staff_id IS NOT NULL OR inserted_where IN ('OUTSIDE_HOSPITAL', 'EMERGENCY'))
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(note) BETWEEN 1 AND 200))
    AND version >= 0),
  ADD CONSTRAINT ip_device_episode_state CHECK (
    status IN ('IN_PLACE', 'REMOVED', 'ENTERED_IN_ERROR')
    AND (removed_at IS NULL) = (removal_reason IS NULL) AND (removed_at IS NULL) = (removed_by_staff_id IS NULL)
    AND (removed_at IS NULL OR removed_at >= inserted_at)
    AND (removal_reason IS NULL OR removal_reason IN ('NO_LONGER_NEEDED', 'REPLACED', 'ACCIDENTAL', 'BLOCKED_OR_FAILED', 'DEATH', 'OTHER'))
    AND (removal_reason_note IS NULL OR (removal_reason IS NOT NULL AND his_is_clean_text(removal_reason_note) AND char_length(removal_reason_note) BETWEEN 3 AND 200))
    AND (removal_reason IS DISTINCT FROM 'OTHER' OR removal_reason_note IS NOT NULL)
    AND ((status = 'IN_PLACE' AND removed_at IS NULL AND error_reason IS NULL AND error_at IS NULL AND error_by_staff_id IS NULL)
      OR (status = 'REMOVED' AND removed_at IS NOT NULL AND error_reason IS NULL AND error_at IS NULL AND error_by_staff_id IS NULL)
      OR (status = 'ENTERED_IN_ERROR' AND error_reason IS NOT NULL AND his_is_clean_text(error_reason) AND char_length(error_reason) BETWEEN 3 AND 200
          AND error_at IS NOT NULL AND error_by_staff_id IS NOT NULL)));

-- At most one ventilator and one urinary catheter in place per admission (several central lines may be).
CREATE UNIQUE INDEX ip_device_episode_one_active ON ip_device_episode (admission_id, kind)
  WHERE status = 'IN_PLACE' AND kind IN ('VENTILATOR', 'URINARY_CATHETER');

SELECT his_enable_audit('ip_icu_observation', 'full');
SELECT his_enable_audit('ip_device_episode', 'full');

REVOKE ALL ON ip_icu_observation, ip_device_episode FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_icu_observation, ip_device_episode TO his_app;
-- Never DELETE. An ICU row changes only by being entered in error (with its observation); an episode only by its removal (once) or being entered in error.
GRANT UPDATE (status, version) ON ip_icu_observation TO his_app;
GRANT UPDATE (status, removed_at, removal_reason, removal_reason_note, removed_by_staff_id, error_reason, error_at, error_by_staff_id, version) ON ip_device_episode TO his_app;

-- ---- The observation and fluid guards (HIS27): an ICU entry's rows are written by the holder of inpatient.icu.chart.record
CREATE OR REPLACE FUNCTION ip_observation_guard() RETURNS trigger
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
  -- An ICU entry's observation is written by whoever holds inpatient.icu.chart.record for the unit (the ICU nurse and the ICU doctor); an
  -- ordinary one by a nurse holding inpatient.observation.record.
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(),
       CASE WHEN (CASE WHEN TG_OP = 'UPDATE' THEN OLD.icu_entry ELSE NEW.icu_entry END) THEN 'inpatient.icu.chart.record' ELSE 'inpatient.observation.record' END) THEN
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
CREATE OR REPLACE FUNCTION ip_fluid_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  rec_at timestamptz;
  rec_by uuid;
  may boolean;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.ward_arrived_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'intake and output are recorded only while the patient is in the ward' USING ERRCODE = 'HIS27';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  -- The ward's nurse (inpatient.observation.record), or the holder of inpatient.icu.chart.record for a line that belongs to an ICU entry: the
  -- ICU observation of the same admission, time, person and transaction (a fluid line takes the entry's time and is written with it).
  may := acting IS NOT NULL AND public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.observation.record');
  IF acting IS NOT NULL AND NOT may AND public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.icu.chart.record') THEN
    rec_at := CASE WHEN TG_OP = 'INSERT' THEN now() ELSE OLD.recorded_at END;
    rec_by := CASE WHEN TG_OP = 'INSERT' THEN acting ELSE OLD.recorded_by_staff_id END;
    may := EXISTS (SELECT 1 FROM public.ip_observation o
                    WHERE o.admission_id = NEW.admission_id AND o.icu_entry AND o.observed_at = NEW.observed_at
                      AND o.recorded_at = rec_at AND o.recorded_by_staff_id = rec_by);
  END IF;
  IF NOT may THEN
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
  IF adm.ward_arrived_at IS NULL OR NEW.observed_at < adm.ward_arrived_at THEN
    RAISE EXCEPTION 'an entry cannot be measured before the patient reached the ward' USING ERRCODE = 'HIS27';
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

-- ---- The ICU row (HIS31). INSERT: for an admission IN_WARD whose CURRENT bed is in an ICU-kind unit; by the signed-in holder of
-- inpatient.icu.chart.record for that unit; the observation it belongs to is this entry's (same id, admission, patient, time, recorder) and
-- is an active ICU entry; MAP and the GCS total are what the observation's pressures and the GCS fields give; a mode that needs an invasive
-- ventilator (VC, PC, SIMV, PSV, CPAP) needs a ventilator episode in place. UPDATE: only entering it in error, once, after its observation was.
CREATE FUNCTION ip_icu_observation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  obs record;
  acting uuid;
  expect_map integer;
  expect_gcs integer;
BEGIN
  SELECT a.status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'the ICU chart is written only while the patient is in the ward' USING ERRCODE = 'HIS31';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF acting IS NULL OR NOT public.ipd_nurse_may(NEW.admission_id, public.his_current_user_id(), 'inpatient.icu.chart.record') THEN
    RAISE EXCEPTION 'the ICU chart is written by the ICU staff of the unit the patient is in' USING ERRCODE = 'HIS31';
  END IF;
  SELECT o.id, o.admission_id, o.patient_id, o.observed_at, o.icu_entry, o.recorded_by_staff_id, o.status, o.systolic_bp, o.diastolic_bp INTO obs
    FROM public.ip_observation o WHERE o.id = NEW.id;
  IF NOT FOUND OR NOT obs.icu_entry THEN
    RAISE EXCEPTION 'an ICU row belongs to an ICU entry''s observation' USING ERRCODE = 'HIS31';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an ICU row never changes: it can only be entered in error' USING ERRCODE = 'HIS31';
    END IF;
    IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' OR obs.status <> 'ENTERED_IN_ERROR' THEN
      RAISE EXCEPTION 'an ICU row is entered in error once, with its observation' USING ERRCODE = 'HIS31';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an ICU row moves its version by one' USING ERRCODE = 'HIS31';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.bed_stay st JOIN public.bed b ON b.id = st.bed_id JOIN public.unit un ON un.id = b.unit_id
        WHERE st.admission_id = NEW.admission_id AND st.ended_at IS NULL AND st.voided_at IS NULL AND un.kind = 'ICU') THEN
    RAISE EXCEPTION 'the ICU chart is written only while the patient''s bed is in an ICU unit' USING ERRCODE = 'HIS31';
  END IF;
  IF obs.admission_id <> NEW.admission_id OR obs.patient_id <> NEW.patient_id OR adm.patient_id <> NEW.patient_id
     OR obs.observed_at <> NEW.observed_at OR obs.recorded_by_staff_id <> acting OR obs.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'an ICU row is for its own active observation: same admission, patient, time and recorder' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.status <> 'ACTIVE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new ICU row is active' USING ERRCODE = 'HIS31';
  END IF;
  expect_map := CASE WHEN obs.systolic_bp IS NOT NULL AND obs.diastolic_bp IS NOT NULL THEN round((obs.systolic_bp + 2 * obs.diastolic_bp)::numeric / 3)::integer END;
  IF NEW.mean_arterial_pressure IS DISTINCT FROM expect_map THEN
    RAISE EXCEPTION 'the mean arterial pressure is computed from the systolic and diastolic pressures' USING ERRCODE = 'HIS31';
  END IF;
  expect_gcs := CASE WHEN NEW.gcs_eye IS NOT NULL THEN NEW.gcs_eye + NEW.gcs_motor + coalesce(NEW.gcs_verbal, 1) END;
  IF NEW.gcs_total IS DISTINCT FROM expect_gcs THEN
    RAISE EXCEPTION 'the Glasgow coma scale total is computed from eye, verbal and motor' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.vent_mode IN ('VC', 'PC', 'SIMV', 'PSV', 'CPAP') AND NOT EXISTS (
       SELECT 1 FROM public.ip_device_episode d WHERE d.admission_id = NEW.admission_id AND d.kind = 'VENTILATOR' AND d.status = 'IN_PLACE') THEN
    RAISE EXCEPTION 'a ventilator mode needs a ventilator in place' USING ERRCODE = 'HIS31';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_icu_observation_guard() FROM PUBLIC;
CREATE TRIGGER ip_icu_observation_guard BEFORE INSERT OR UPDATE ON ip_icu_observation
  FOR EACH ROW EXECUTE FUNCTION ip_icu_observation_guard();

-- ---- An ICU entry's observation and its ICU row stand or fall together (checked at commit): an ICU observation has its ICU row, and enters
-- error with it and with its intake and output lines (those of the same admission, time, person and transaction).
CREATE FUNCTION ip_observation_icu_pair() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT NEW.icu_entry THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ip_icu_observation i WHERE i.id = NEW.id AND i.status = NEW.status) THEN
    RAISE EXCEPTION 'an ICU entry''s observation and its ICU row are written, and entered in error, together' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.status = 'ENTERED_IN_ERROR' AND EXISTS (
       SELECT 1 FROM public.ip_fluid_entry f
        WHERE f.admission_id = NEW.admission_id AND f.observed_at = NEW.observed_at AND f.recorded_at = NEW.recorded_at
          AND f.recorded_by_staff_id = NEW.recorded_by_staff_id AND f.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'an ICU entry is entered in error with its intake and output lines' USING ERRCODE = 'HIS31';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ip_observation_icu_pair() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ip_observation_icu_pair AFTER INSERT OR UPDATE OF status ON ip_observation
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_observation_icu_pair();

-- ---- A device episode (HIS31). INSERT: for an admission IN_WARD, by the signed-in nurse of the ward or doctor of the admission (inpatient.device.record);
-- active, version 0; put in not more than one minute ahead, and (unless outside the hospital or in the emergency) not earlier than 48 hours
-- before the admission; recorded within 48 hours of the insertion or with a note ("late record"). UPDATE: the removal, once (not before the
-- insertion, not ahead, not more than 48 hours back; by the signed-in person), or entering it in error (once, also after removal); nothing else.
CREATE FUNCTION ip_device_episode_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id, a.started_at INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'devices are recorded only while the patient is in the ward' USING ERRCODE = 'HIS31';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT (public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.device.record') OR public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.device.record')) THEN
    RAISE EXCEPTION 'devices are recorded by the nurse of the ward or a doctor of the patient' USING ERRCODE = 'HIS31';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a device episode moves its version by one' USING ERRCODE = 'HIS31';
    END IF;
    IF OLD.status = 'IN_PLACE' AND NEW.status = 'REMOVED' THEN
      IF (to_jsonb(NEW) - (ARRAY['status', 'removed_at', 'removal_reason', 'removal_reason_note', 'removed_by_staff_id', 'version'] || keep))
         IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'removed_at', 'removal_reason', 'removal_reason_note', 'removed_by_staff_id', 'version'] || keep)) THEN
        RAISE EXCEPTION 'a removal changes only the removal' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_by_staff_id <> acting THEN
        RAISE EXCEPTION 'a removal is recorded by the signed-in person' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_at < OLD.inserted_at THEN
        RAISE EXCEPTION 'a device cannot be removed before it was put in' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_at > now() + interval '1 minute' THEN
        RAISE EXCEPTION 'a removal cannot be in the future' USING ERRCODE = 'HIS31';
      END IF;
      IF NEW.removed_at < now() - interval '48 hours' THEN
        RAISE EXCEPTION 'a removal is entered within 48 hours' USING ERRCODE = 'HIS31';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD.status IN ('IN_PLACE', 'REMOVED') AND NEW.status = 'ENTERED_IN_ERROR' THEN
      IF (to_jsonb(NEW) - (ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version'] || keep))
         IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'error_reason', 'error_at', 'error_by_staff_id', 'version'] || keep)) THEN
        RAISE EXCEPTION 'entering a device in error changes only that' USING ERRCODE = 'HIS31';
      END IF;
      NEW.error_at := now();
      NEW.error_by_staff_id := acting;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a removed or erroneous device episode is frozen: it can only be entered in error' USING ERRCODE = 'HIS31';
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a device episode is for its admission''s patient' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.recorded_by_staff_id <> acting OR NEW.status <> 'IN_PLACE' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a device episode is recorded, in place, by the signed-in person' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.inserted_at > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'a device cannot be put in in the future' USING ERRCODE = 'HIS31';
  END IF;
  IF NEW.inserted_where NOT IN ('OUTSIDE_HOSPITAL', 'EMERGENCY') AND NEW.inserted_at < adm.started_at - interval '48 hours' THEN
    RAISE EXCEPTION 'a device put in before the admission is recorded as put in outside the hospital or in the emergency' USING ERRCODE = 'HIS31';
  END IF;
  IF now() - NEW.inserted_at > interval '48 hours' AND NEW.note IS NULL THEN
    RAISE EXCEPTION 'a record made more than 48 hours after the insertion needs a note' USING ERRCODE = 'HIS31';
  END IF;
  NEW.recorded_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_device_episode_guard() FROM PUBLIC;
CREATE TRIGGER ip_device_episode_guard BEFORE INSERT OR UPDATE ON ip_device_episode
  FOR EACH ROW EXECUTE FUNCTION ip_device_episode_guard();
