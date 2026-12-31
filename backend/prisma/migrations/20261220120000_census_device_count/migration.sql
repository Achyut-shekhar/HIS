-- Slice 23 (the ICU stay), I4: device days frozen at the midnight census. census_device_count holds, per census run, unit and device kind, how
-- many patients on that unit's census lines had at least one active, not-entered-in-error episode of the kind at the run's as_of
-- (inserted_at <= as_of < coalesce(removed_at, infinity)). Written only by the census engine, only while its run is RUNNING, insert-only,
-- frozen with the run; a rerun writes its own rows. Guard SQLSTATE HIS31 recomputes the number from the run's own lines, so nothing but the
-- census's own answer can be stored (a written value that differs is refused, even for the owner).

-- CreateTable
CREATE TABLE "census_device_count" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "run_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "patients" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "census_device_count_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "census_device_count_unit_id_idx" ON "census_device_count"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "census_device_count_run_unit_kind" ON "census_device_count"("run_id", "unit_id", "kind");

-- AddForeignKey
ALTER TABLE "census_device_count" ADD CONSTRAINT "census_device_count_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "census_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "census_device_count" ADD CONSTRAINT "census_device_count_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written SQL: audit, grants, shape and the guard (HIS31).
-- =====================================================================
SELECT his_enable_audit('census_device_count', 'full');

REVOKE ALL ON census_device_count FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON census_device_count TO his_app;
-- Reports read numbers, never who: no patient column exists.
GRANT SELECT (id, run_id, unit_id, kind, patients) ON census_device_count TO his_report;

ALTER TABLE census_device_count
  ADD CONSTRAINT census_device_count_shape CHECK (patients >= 0 AND kind IN ('VENTILATOR', 'CENTRAL_LINE', 'URINARY_CATHETER'));

CREATE FUNCTION census_device_count_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  run record;
  expected int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the day''s device counts are frozen: a correction is a new version' USING ERRCODE = 'HIS31';
  END IF;
  SELECT r.status, r.as_of INTO run FROM public.census_run r WHERE r.id = NEW.run_id;
  IF NOT FOUND OR run.status <> 'RUNNING' THEN
    RAISE EXCEPTION 'device counts are written only while the census is being taken' USING ERRCODE = 'HIS31';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.census_unit_count c WHERE c.run_id = NEW.run_id AND c.unit_id = NEW.unit_id) THEN
    RAISE EXCEPTION 'device counts follow the unit''s own count in the same census' USING ERRCODE = 'HIS31';
  END IF;
  SELECT count(DISTINCT l.admission_id)::int INTO expected
    FROM public.census_line l
    JOIN public.ip_device_episode e ON e.admission_id = l.admission_id
   WHERE l.run_id = NEW.run_id AND l.unit_id = NEW.unit_id AND e.kind = NEW.kind AND e.status <> 'ENTERED_IN_ERROR'
     AND e.inserted_at <= run.as_of AND (e.removed_at IS NULL OR e.removed_at > run.as_of);
  IF NEW.patients <> expected THEN
    RAISE EXCEPTION 'the device count is the number of the unit''s census patients with the device at the instant' USING ERRCODE = 'HIS31';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION census_device_count_guard() FROM PUBLIC;
CREATE TRIGGER census_device_count_guard BEFORE INSERT OR UPDATE ON census_device_count FOR EACH ROW EXECUTE FUNCTION census_device_count_guard();
