-- Slice 28: job_run_guard (HIS24) from its definition in 20261218130100_platform_jobs, with NEEDS_REVIEW frozen like SUCCEEDED (a finished run never changes, never claimed again).
CREATE OR REPLACE FUNCTION job_run_guard() RETURNS trigger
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
  IF OLD.status IN ('SUCCEEDED', 'NEEDS_REVIEW') THEN
    RAISE EXCEPTION 'a finished job run never changes' USING ERRCODE = 'HIS24';
  END IF;
  RETURN NEW;
END $$;
