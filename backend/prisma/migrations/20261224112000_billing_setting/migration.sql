-- Slice 28 (E6, BL9): the hospital's billing settings, one row: interim_every_days is N, the set day of the interim bill for long stays. The billing head changes it (the
-- permission that proposes a limit change, held through a live hospital-wide role), the version moves by one, nothing else changes, nothing is deleted.
CREATE TABLE "billing_setting" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "interim_every_days" INTEGER NOT NULL DEFAULT 7,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "billing_setting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "billing_setting_singleton_key" ON "billing_setting"("singleton");

ALTER TABLE billing_setting
  ADD CONSTRAINT billing_setting_shape CHECK (singleton AND interim_every_days BETWEEN 2 AND 30 AND version >= 0);

-- The seeded row (N = 7), written as the system user before the guard below exists.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO billing_setting (interim_every_days) VALUES (7);
SELECT set_config('app.user_id', '', false);

-- HIS36: the one row is never added or removed; a change moves the version by one and only N, and is made by a user who holds the permission (not the system, not a login without it).
CREATE FUNCTION billing_setting_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'the billing settings are one row that is changed, never added' USING ERRCODE = 'HIS36';
  END IF;
  IF NEW.id <> OLD.id OR NEW.singleton <> OLD.singleton OR NEW.created_at <> OLD.created_at OR NEW.created_by_id <> OLD.created_by_id OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a billing setting change moves the version by one and changes only the value' USING ERRCODE = 'HIS36';
  END IF;
  IF NOT public.records_user_holds(public.his_current_user_id(), 'billing.approval_limit.change.propose') THEN
    RAISE EXCEPTION 'the billing settings are changed by the billing head' USING ERRCODE = 'HIS36';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_setting_guard() FROM PUBLIC;
CREATE TRIGGER billing_setting_guard BEFORE INSERT OR UPDATE ON billing_setting FOR EACH ROW EXECUTE FUNCTION billing_setting_guard();
CREATE FUNCTION billing_setting_no_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'the billing settings are one row that is changed, never removed' USING ERRCODE = 'HIS36';
END $$;
REVOKE ALL ON FUNCTION billing_setting_no_delete() FROM PUBLIC;
CREATE TRIGGER billing_setting_no_delete BEFORE DELETE ON billing_setting FOR EACH ROW EXECUTE FUNCTION billing_setting_no_delete();

SELECT his_enable_audit('billing_setting', 'full');

REVOKE ALL ON billing_setting FROM PUBLIC, his_app, his_report;
GRANT SELECT ON billing_setting TO his_app;
GRANT UPDATE (interim_every_days, version) ON billing_setting TO his_app;
