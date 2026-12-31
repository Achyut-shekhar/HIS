-- CreateTable
CREATE TABLE "mis_red_flag_rule_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(60) NOT NULL,
    "version" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,
    "severity" VARCHAR(8) NOT NULL,
    "owner_kind" VARCHAR(5) NOT NULL,
    "owner_role_code" VARCHAR(60),
    "owner_staff_id" UUID,
    "enabled" BOOLEAN NOT NULL,
    "valid_from" TIMESTAMPTZ(6) NOT NULL,
    "reason" VARCHAR(300),
    "set_by_staff_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_red_flag_rule_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_daily_value" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "date" DATE NOT NULL,
    "measure_code" VARCHAR(40) NOT NULL,
    "value" BIGINT,
    "frozen_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_daily_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_restatement" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "date" DATE NOT NULL,
    "measure_code" VARCHAR(40) NOT NULL,
    "frozen_value" BIGINT,
    "new_value" BIGINT,
    "found_on" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_restatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_digest_setting" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "live_from" DATE NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_digest_setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_digest" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "date" DATE NOT NULL,
    "built_at" TIMESTAMPTZ(6) NOT NULL,
    "audience" VARCHAR(6) NOT NULL,
    "late" BOOLEAN NOT NULL,
    "numbers" JSONB NOT NULL,
    "restatements" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_digest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_digest_flag" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "digest_id" UUID NOT NULL,
    "signal_code" VARCHAR(60) NOT NULL,
    "rule_version_id" UUID NOT NULL,
    "severity" VARCHAR(8) NOT NULL,
    "owner" JSONB NOT NULL,
    "count" INTEGER NOT NULL,
    "items" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_digest_flag_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mis_red_flag_rule_version_code_valid_from_idx" ON "mis_red_flag_rule_version"("code", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "mis_red_flag_rule_version_code_version_key" ON "mis_red_flag_rule_version"("code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "mis_daily_value_date_measure_code_key" ON "mis_daily_value"("date", "measure_code");

-- CreateIndex
CREATE INDEX "mis_restatement_date_idx" ON "mis_restatement"("date");

-- CreateIndex
CREATE UNIQUE INDEX "mis_restatement_date_measure_code_found_on_key" ON "mis_restatement"("date", "measure_code", "found_on");

-- CreateIndex
CREATE INDEX "mis_digest_setting_set_at_idx" ON "mis_digest_setting"("set_at");

-- CreateIndex
CREATE UNIQUE INDEX "mis_digest_date_key" ON "mis_digest"("date");

-- CreateIndex
CREATE INDEX "mis_digest_flag_rule_version_id_idx" ON "mis_digest_flag"("rule_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "mis_digest_flag_digest_id_signal_code_key" ON "mis_digest_flag"("digest_id", "signal_code");

-- AddForeignKey
ALTER TABLE "mis_digest_flag" ADD CONSTRAINT "mis_digest_flag_digest_id_fkey" FOREIGN KEY ("digest_id") REFERENCES "mis_digest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_digest_flag" ADD CONSTRAINT "mis_digest_flag_rule_version_id_fkey" FOREIGN KEY ("rule_version_id") REFERENCES "mis_red_flag_rule_version"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Slice 36: the president's red flags, the frozen daily numbers and the 9:00 digest. Every table here is append-only: his_app has INSERT and SELECT and nothing else, and a guard trigger raises
-- HIS44 on UPDATE and DELETE as a backstop (a role with more rights still cannot change a frozen number, a rule version or a digest). The rules mirror shared/src/red-flag-rules.js and mis-rules.js.
-- ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Shape.
ALTER TABLE mis_red_flag_rule_version
  ADD CONSTRAINT mis_rule_code_shape CHECK (code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT mis_rule_version CHECK (version >= 1),
  ADD CONSTRAINT mis_rule_threshold CHECK (threshold >= 0 AND threshold <= 1000),
  ADD CONSTRAINT mis_rule_severity CHECK (severity IN ('HIGH', 'MEDIUM', 'LOW')),
  ADD CONSTRAINT mis_rule_owner CHECK (
    (owner_kind = 'ROLE' AND owner_role_code IS NOT NULL AND owner_role_code ~ '^[a-z][a-z0-9_]{1,59}$' AND owner_staff_id IS NULL)
    OR (owner_kind = 'STAFF' AND owner_staff_id IS NOT NULL AND owner_role_code IS NULL)),
  ADD CONSTRAINT mis_rule_reason CHECK (
    (version = 1 AND reason IS NULL AND set_by_staff_id IS NULL)
    OR (version >= 2 AND reason IS NOT NULL AND char_length(btrim(reason)) BETWEEN 5 AND 300 AND his_is_clean_text(reason) AND set_by_staff_id IS NOT NULL));
ALTER TABLE mis_daily_value
  ADD CONSTRAINT mis_daily_value_measure_shape CHECK (measure_code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT mis_daily_value_not_negative CHECK (value IS NULL OR value >= 0);
ALTER TABLE mis_restatement
  ADD CONSTRAINT mis_restatement_measure_shape CHECK (measure_code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT mis_restatement_differs CHECK (new_value IS DISTINCT FROM frozen_value),
  ADD CONSTRAINT mis_restatement_not_negative CHECK ((frozen_value IS NULL OR frozen_value >= 0) AND (new_value IS NULL OR new_value >= 0)),
  ADD CONSTRAINT mis_restatement_after_the_day CHECK (found_on > date);
ALTER TABLE mis_digest_setting ADD CONSTRAINT mis_digest_setting_reason CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300 AND his_is_clean_text(reason));
ALTER TABLE mis_digest
  ADD CONSTRAINT mis_digest_audience CHECK (audience IN ('SHADOW', 'LIVE')),
  ADD CONSTRAINT mis_digest_numbers_shape CHECK (jsonb_typeof(numbers) = 'array' AND jsonb_typeof(restatements) = 'array');
ALTER TABLE mis_digest_flag
  ADD CONSTRAINT mis_digest_flag_signal_shape CHECK (signal_code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT mis_digest_flag_severity CHECK (severity IN ('HIGH', 'MEDIUM', 'LOW')),
  ADD CONSTRAINT mis_digest_flag_count CHECK (count >= 1),
  ADD CONSTRAINT mis_digest_flag_items CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 50),
  ADD CONSTRAINT mis_digest_flag_owner CHECK (jsonb_typeof(owner) = 'object');

-- 2. Audit and privileges. No DELETE or UPDATE for the app; reports read the aggregate numbers only (never a rule, an owner's name, a digest or an item).
SELECT his_enable_audit('mis_red_flag_rule_version', 'stamp');
SELECT his_enable_audit('mis_daily_value', 'stamp');
SELECT his_enable_audit('mis_restatement', 'stamp');
SELECT his_enable_audit('mis_digest_setting', 'stamp');
SELECT his_enable_audit('mis_digest', 'stamp');
SELECT his_enable_audit('mis_digest_flag', 'stamp');
GRANT SELECT, INSERT ON mis_red_flag_rule_version, mis_daily_value, mis_restatement, mis_digest_setting, mis_digest, mis_digest_flag TO his_app;
GRANT SELECT ON mis_daily_value, mis_restatement TO his_report;

-- 3. Frozen tables: no change, no delete (HIS44).
CREATE FUNCTION mis_frozen_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION '% is frozen: it is never changed or deleted', TG_TABLE_NAME USING ERRCODE = 'HIS44'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_frozen_guard() FROM PUBLIC;
CREATE TRIGGER mis_daily_value_guard BEFORE INSERT OR UPDATE OR DELETE ON mis_daily_value FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_digest_guard BEFORE INSERT OR UPDATE OR DELETE ON mis_digest FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();

-- 4. A restatement says what a FROZEN number is now: the date's value exists and is the one named, and the recount came after the day (CHECK above).
CREATE FUNCTION mis_restatement_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  frozen record;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a restatement is never changed or deleted' USING ERRCODE = 'HIS44'; END IF;
  SELECT d.value INTO frozen FROM public.mis_daily_value d WHERE d.date = NEW.date AND d.measure_code = NEW.measure_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'only a frozen number is restated' USING ERRCODE = 'HIS44'; END IF;
  IF frozen.value IS DISTINCT FROM NEW.frozen_value THEN RAISE EXCEPTION 'a restatement names the frozen value as it is' USING ERRCODE = 'HIS44'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_restatement_guard() FROM PUBLIC;
CREATE TRIGGER mis_restatement_guard BEFORE INSERT OR UPDATE OR DELETE ON mis_restatement FOR EACH ROW EXECUTE FUNCTION mis_restatement_guard();

-- 5. Rule versions: insert only. Version n is the one after n - 1 (a gap or a repeat is refused). Version 1 comes from the system (the platform seed); a later one is made by the signed-in person, valid from
-- now (a minute of leeway), never before the version it replaces. An owner is a role that exists, or a member of staff who has not left. The system user (the seed, a test) may date a version freely.
CREATE FUNCTION mis_rule_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  prev record;
  system boolean := public.his_current_user_id() = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a rule version is never changed or deleted: a new version replaces it' USING ERRCODE = 'HIS44'; END IF;
  SELECT v.version, v.valid_from INTO prev FROM public.mis_red_flag_rule_version v WHERE v.code = NEW.code ORDER BY v.version DESC LIMIT 1;
  IF NEW.version <> COALESCE(prev.version, 0) + 1 THEN RAISE EXCEPTION 'a rule version follows the one before it' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.version = 1 THEN
    IF NOT system THEN RAISE EXCEPTION 'version 1 of a rule is made by the platform seed' USING ERRCODE = 'HIS44'; END IF;
  ELSE
    IF NEW.valid_from < prev.valid_from THEN RAISE EXCEPTION 'a rule version is valid from no earlier than the one before it' USING ERRCODE = 'HIS44'; END IF;
    IF NOT system THEN
      actor := public.his_user_staff_id(public.his_current_user_id());
      IF actor IS NULL OR NEW.set_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a rule is changed by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
      IF NEW.valid_from < now() - interval '1 minute' OR NEW.valid_from > now() + interval '1 minute' THEN RAISE EXCEPTION 'a rule version is valid from now on' USING ERRCODE = 'HIS44'; END IF;
    END IF;
  END IF;
  IF NEW.owner_kind = 'ROLE' AND NOT EXISTS (SELECT 1 FROM public.role r WHERE r.code = NEW.owner_role_code) THEN RAISE EXCEPTION 'the owner role does not exist' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.owner_kind = 'STAFF' AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.owner_staff_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN RAISE EXCEPTION 'the owner is not a member of staff who has not left' USING ERRCODE = 'HIS44'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_rule_version_guard() FROM PUBLIC;
CREATE TRIGGER mis_rule_version_guard BEFORE INSERT OR UPDATE OR DELETE ON mis_red_flag_rule_version FOR EACH ROW EXECUTE FUNCTION mis_rule_version_guard();

-- 6. The date the president starts receiving the digest: insert only, by the signed-in person for today or later (the date is not before the day it is set), set at no earlier than the one before.
-- The system user (the demo seed) may date a setting freely.
CREATE FUNCTION mis_digest_setting_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  last_at timestamptz;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a digest audience setting is never changed or deleted: a new one replaces it' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.live_from < public.hospital_date(NEW.set_at) THEN RAISE EXCEPTION 'the president starts receiving the digest from today or later' USING ERRCODE = 'HIS44'; END IF;
  SELECT max(s.set_at) INTO last_at FROM public.mis_digest_setting s;
  IF last_at IS NOT NULL AND NEW.set_at < last_at THEN RAISE EXCEPTION 'a setting is made after the one before it' USING ERRCODE = 'HIS44'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.set_by_staff_id) THEN RAISE EXCEPTION 'a setting is made by a member of staff' USING ERRCODE = 'HIS44'; END IF;
  IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.set_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a setting is made by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
    IF NEW.set_at < now() - interval '1 minute' OR NEW.set_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'a setting is made now' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_digest_setting_guard() FROM PUBLIC;
CREATE TRIGGER mis_digest_setting_guard BEFORE INSERT OR UPDATE OR DELETE ON mis_digest_setting FOR EACH ROW EXECUTE FUNCTION mis_digest_setting_guard();

-- 7. A digest flag is written with its digest (the same transaction) and names a rule version of its own signal: a flag is never added to a digest later, never changed, never deleted.
CREATE FUNCTION mis_digest_flag_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  made timestamptz;
  of_code text;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'a digest flag is frozen: it is never changed or deleted' USING ERRCODE = 'HIS44'; END IF;
  SELECT d.created_at INTO made FROM public.mis_digest d WHERE d.id = NEW.digest_id;
  IF made IS NULL OR made <> NEW.created_at THEN RAISE EXCEPTION 'a flag is written with its digest, not added later' USING ERRCODE = 'HIS44'; END IF;
  SELECT v.code INTO of_code FROM public.mis_red_flag_rule_version v WHERE v.id = NEW.rule_version_id;
  IF of_code IS DISTINCT FROM NEW.signal_code THEN RAISE EXCEPTION 'a flag names a rule version of its own signal' USING ERRCODE = 'HIS44'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_digest_flag_guard() FROM PUBLIC;
CREATE TRIGGER mis_digest_flag_guard BEFORE INSERT OR UPDATE OR DELETE ON mis_digest_flag FOR EACH ROW EXECUTE FUNCTION mis_digest_flag_guard();
