-- Facilities (slice 32): the audit log names a row by its `id` column, so fac_priority_limit (keyed by its priority) gets one, as every audited table has. The priority stays unique.
-- The table is empty when this runs on a database that has not been seeded yet; on a seeded one the ids are made here.
ALTER TABLE "fac_priority_limit" DROP CONSTRAINT "fac_priority_limit_pkey";
ALTER TABLE "fac_priority_limit" ADD COLUMN "id" UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE "fac_priority_limit" ADD CONSTRAINT "fac_priority_limit_pkey" PRIMARY KEY ("id");
CREATE UNIQUE INDEX "fac_priority_limit_priority_key" ON "fac_priority_limit"("priority");

-- The guard also keeps the id fixed (the function is replaced whole; the rest is as before).
CREATE OR REPLACE FUNCTION fac_priority_limit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.priority IS DISTINCT FROM OLD.priority OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'a priority is never changed' USING ERRCODE = 'HIS41';
    END IF;
    IF NEW.version IS DISTINCT FROM OLD.version + 1 THEN RAISE EXCEPTION 'a limit change bumps the version by one' USING ERRCODE = 'HIS41'; END IF;
    IF NEW.assign_within_minutes = OLD.assign_within_minutes AND NEW.done_within_minutes = OLD.done_within_minutes THEN
      RAISE EXCEPTION 'a limit change changes a limit' USING ERRCODE = 'HIS41';
    END IF;
  ELSIF NEW.version <> 0 THEN
    RAISE EXCEPTION 'a limit starts at version 0' USING ERRCODE = 'HIS41';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fac_priority_limit_history h
                  WHERE h.priority = NEW.priority AND h.assign_within_minutes = NEW.assign_within_minutes AND h.done_within_minutes = NEW.done_within_minutes AND h.effective_from = now()) THEN
    RAISE EXCEPTION 'a limit is kept with its history row' USING ERRCODE = 'HIS41';
  END IF;
  RETURN NEW;
END $$;
