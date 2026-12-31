-- Phase 2 slice 17, the background worker: job_run (the lease of each run of a scheduled job) and app_setting (settings the API and the
-- worker must agree on). The pgboss schema is in the migration before this one.

-- CreateEnum
CREATE TYPE "platform_job_run_status" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "job_run" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "job" VARCHAR(64) NOT NULL,
    "run_key" VARCHAR(32) NOT NULL,
    "status" "platform_job_run_status" NOT NULL DEFAULT 'RUNNING',
    "claimed_by" VARCHAR(80) NOT NULL,
    "lease_until" TIMESTAMPTZ(6) NOT NULL,
    "heartbeat_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "triggered_by" VARCHAR(16) NOT NULL DEFAULT 'SCHEDULER',
    "error_code" VARCHAR(40),
    "counts" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_setting" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(64) NOT NULL,
    "value" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "app_setting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_run_recent" ON "job_run"("job", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "job_run_key" ON "job_run"("job", "run_key");

-- CreateIndex
CREATE UNIQUE INDEX "app_setting_key_key" ON "app_setting"("key");

-- =====================================================================
-- job_run
-- =====================================================================
COMMENT ON TABLE job_run IS 'audit: none (operational lease state, not records: a heartbeat every 30 seconds would only be noise; nothing here is patient data)';

ALTER TABLE job_run
  ADD CONSTRAINT job_run_shape CHECK (
    jsonb_typeof(counts) = 'object'
    AND job ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'
    AND triggered_by IN ('SCHEDULER', 'SWEEPER', 'START')
    AND attempts >= 1
    AND (status = 'RUNNING') = (finished_at IS NULL)
    AND (error_code IS NULL OR status IN ('FAILED', 'SKIPPED'))
    AND (status NOT IN ('FAILED', 'SKIPPED') OR error_code IS NOT NULL)
  );

-- HIS24: what a job run never does. A run starts RUNNING; its job and key never change; a SUCCEEDED run never changes at all (so a
-- finished key is never run again, whatever the code does); a FAILED or SKIPPED run may be claimed again (a retry); a RUNNING run
-- moves to a finished status only with its finish time.
CREATE FUNCTION job_run_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'RUNNING' THEN
      RAISE EXCEPTION 'a job run starts RUNNING' USING ERRCODE = 'HIS24';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.job <> OLD.job OR NEW.run_key <> OLD.run_key OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'a job run''s job and key never change' USING ERRCODE = 'HIS24';
  END IF;
  IF OLD.status = 'SUCCEEDED' THEN
    RAISE EXCEPTION 'a finished job run never changes' USING ERRCODE = 'HIS24';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION job_run_guard() FROM PUBLIC;
CREATE TRIGGER job_run_guard BEFORE INSERT OR UPDATE ON job_run
  FOR EACH ROW EXECUTE FUNCTION job_run_guard();

GRANT SELECT, INSERT ON job_run TO his_app;
GRANT UPDATE (status, claimed_by, lease_until, heartbeat_at, started_at, finished_at, attempts, triggered_by, error_code, counts) ON job_run TO his_app;
-- his_report: nothing (bookkeeping). The Background jobs screen reads through the API.

-- =====================================================================
-- app_setting
-- =====================================================================
SELECT his_enable_audit('app_setting', 'full');

-- Known keys only, each with its shape: a typo or an unknown key is refused by the database, so the API and the worker never read a
-- setting they do not understand. Add a key here (a migration) when a feature needs one.
ALTER TABLE app_setting
  ADD CONSTRAINT app_setting_value CHECK (
    CASE key
      WHEN 'census_first_date' THEN value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      WHEN 'refresh_token_retention_days' THEN value ~ '^[1-9][0-9]{0,3}$'
      ELSE false
    END
  );
-- A date that does not exist (2026-02-31) matches the pattern above; the cast refuses it (CASE keeps other keys from being cast).
ALTER TABLE app_setting
  ADD CONSTRAINT app_setting_date_exists CHECK (CASE WHEN key = 'census_first_date' THEN to_char(value::date, 'YYYY-MM-DD') = value ELSE true END);

GRANT SELECT, INSERT ON app_setting TO his_app;
GRANT UPDATE (value) ON app_setting TO his_app;
