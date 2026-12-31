-- AlterTable
ALTER TABLE "mis_digest" ADD COLUMN     "derived" JSONB;

-- CreateTable
CREATE TABLE "mis_kpi_proposal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(60) NOT NULL,
    "meaning" VARCHAR(1000) NOT NULL,
    "numerator" VARCHAR(300),
    "denominator" VARCHAR(300),
    "exclusions" VARCHAR(1000),
    "target" INTEGER,
    "formula_version" INTEGER NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "proposed_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_kpi_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_kpi_definition_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(60) NOT NULL,
    "version" INTEGER NOT NULL,
    "meaning" VARCHAR(1000) NOT NULL,
    "numerator" VARCHAR(300),
    "denominator" VARCHAR(300),
    "exclusions" VARCHAR(1000),
    "target" INTEGER,
    "formula_version" INTEGER NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "proposal_id" UUID NOT NULL,
    "proposed_by_staff_id" UUID NOT NULL,
    "signed_by_staff_id" UUID NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL,
    "approval_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_kpi_definition_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_monthly_setting" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "live_from_month" VARCHAR(7) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_monthly_setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_monthly_pack" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "month" VARCHAR(7) NOT NULL,
    "built_at" TIMESTAMPTZ(6) NOT NULL,
    "audience" VARCHAR(6) NOT NULL,
    "late" BOOLEAN NOT NULL,
    "release_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_monthly_pack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_monthly_value" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pack_id" UUID NOT NULL,
    "kpi_code" VARCHAR(60) NOT NULL,
    "definition_version" INTEGER,
    "status" VARCHAR(15) NOT NULL,
    "value" BIGINT,
    "numerator" BIGINT,
    "denominator" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_monthly_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_monthly_release" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pack_id" UUID NOT NULL,
    "released_at" TIMESTAMPTZ(6) NOT NULL,
    "early" BOOLEAN NOT NULL,
    "reason" VARCHAR(300),
    "released_by_staff_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_monthly_release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_scorecard" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pack_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "department_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_scorecard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_scorecard_value" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scorecard_id" UUID NOT NULL,
    "kpi_code" VARCHAR(60) NOT NULL,
    "definition_version" INTEGER,
    "status" VARCHAR(15) NOT NULL,
    "value" BIGINT,
    "numerator" BIGINT,
    "denominator" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_scorecard_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_scorecard_department_value" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pack_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "kpi_code" VARCHAR(60) NOT NULL,
    "value" BIGINT,
    "numerator" BIGINT,
    "denominator" BIGINT,
    "doctor_count" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_scorecard_department_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_scorecard_query" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scorecard_id" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "raised_at" TIMESTAMPTZ(6) NOT NULL,
    "raised_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_scorecard_query_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mis_scorecard_query_answer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "query_id" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "answered_at" TIMESTAMPTZ(6) NOT NULL,
    "answered_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mis_scorecard_query_answer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mis_kpi_proposal_code_idx" ON "mis_kpi_proposal"("code");

-- CreateIndex
CREATE UNIQUE INDEX "mis_kpi_definition_version_proposal_id_key" ON "mis_kpi_definition_version"("proposal_id");

-- CreateIndex
CREATE UNIQUE INDEX "mis_kpi_definition_version_code_version_key" ON "mis_kpi_definition_version"("code", "version");

-- CreateIndex
CREATE INDEX "mis_monthly_setting_set_at_idx" ON "mis_monthly_setting"("set_at");

-- CreateIndex
CREATE UNIQUE INDEX "mis_monthly_pack_month_key" ON "mis_monthly_pack"("month");

-- CreateIndex
CREATE UNIQUE INDEX "mis_monthly_value_pack_id_kpi_code_key" ON "mis_monthly_value"("pack_id", "kpi_code");

-- CreateIndex
CREATE UNIQUE INDEX "mis_monthly_release_pack_id_key" ON "mis_monthly_release"("pack_id");

-- CreateIndex
CREATE INDEX "mis_scorecard_staff_id_idx" ON "mis_scorecard"("staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "mis_scorecard_pack_id_staff_id_key" ON "mis_scorecard"("pack_id", "staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "mis_scorecard_value_scorecard_id_kpi_code_key" ON "mis_scorecard_value"("scorecard_id", "kpi_code");

-- CreateIndex
CREATE UNIQUE INDEX "mis_scorecard_department_value_pack_id_department_id_kpi_co_key" ON "mis_scorecard_department_value"("pack_id", "department_id", "kpi_code");

-- CreateIndex
CREATE INDEX "mis_scorecard_query_scorecard_id_idx" ON "mis_scorecard_query"("scorecard_id");

-- CreateIndex
CREATE UNIQUE INDEX "mis_scorecard_query_answer_query_id_key" ON "mis_scorecard_query_answer"("query_id");

-- AddForeignKey
ALTER TABLE "mis_monthly_value" ADD CONSTRAINT "mis_monthly_value_pack_id_fkey" FOREIGN KEY ("pack_id") REFERENCES "mis_monthly_pack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_monthly_release" ADD CONSTRAINT "mis_monthly_release_pack_id_fkey" FOREIGN KEY ("pack_id") REFERENCES "mis_monthly_pack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_scorecard" ADD CONSTRAINT "mis_scorecard_pack_id_fkey" FOREIGN KEY ("pack_id") REFERENCES "mis_monthly_pack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_scorecard_value" ADD CONSTRAINT "mis_scorecard_value_scorecard_id_fkey" FOREIGN KEY ("scorecard_id") REFERENCES "mis_scorecard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_scorecard_department_value" ADD CONSTRAINT "mis_scorecard_department_value_pack_id_fkey" FOREIGN KEY ("pack_id") REFERENCES "mis_monthly_pack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_scorecard_query" ADD CONSTRAINT "mis_scorecard_query_scorecard_id_fkey" FOREIGN KEY ("scorecard_id") REFERENCES "mis_scorecard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mis_scorecard_query_answer" ADD CONSTRAINT "mis_scorecard_query_answer_query_id_fkey" FOREIGN KEY ("query_id") REFERENCES "mis_scorecard_query"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Slice 37: the monthly MIS (KPI dictionary, monthly pack, doctor scorecards, queries). Every table here is append-only: his_app has INSERT and SELECT and nothing else, and guard triggers raise HIS44
-- (HIS09 for separation of duties) as a backstop, so a role with more rights still cannot change a signed definition, a pack, a scorecard, a release, a query or an answer. The rules mirror
-- shared/src/kpi-rules.js. mis_kpi_proposal is the eleventh table (the spec had ten): the approvals engine needs a stored subject to hash and show.
-- ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

-- 1. Shape.
ALTER TABLE mis_kpi_proposal
  ADD CONSTRAINT mis_kpi_proposal_code CHECK (code ~ '^[a-z][a-z0-9_]{1,59}$'),
  ADD CONSTRAINT mis_kpi_proposal_meaning CHECK (char_length(btrim(meaning)) BETWEEN 20 AND 1000 AND his_is_clean_text(meaning)),
  ADD CONSTRAINT mis_kpi_proposal_numerator CHECK (numerator IS NULL OR (char_length(btrim(numerator)) BETWEEN 1 AND 300 AND his_is_clean_text(numerator))),
  ADD CONSTRAINT mis_kpi_proposal_denominator CHECK (denominator IS NULL OR (char_length(btrim(denominator)) BETWEEN 1 AND 300 AND his_is_clean_text(denominator))),
  ADD CONSTRAINT mis_kpi_proposal_exclusions CHECK (exclusions IS NULL OR (char_length(btrim(exclusions)) BETWEEN 1 AND 1000 AND his_is_clean_text(exclusions))),
  ADD CONSTRAINT mis_kpi_proposal_target CHECK (target IS NULL OR target >= 0),
  ADD CONSTRAINT mis_kpi_proposal_formula_version CHECK (formula_version > 0),
  ADD CONSTRAINT mis_kpi_proposal_reason CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300 AND his_is_clean_text(reason));
ALTER TABLE mis_kpi_definition_version
  ADD CONSTRAINT mis_kpi_version_code CHECK (code ~ '^[a-z][a-z0-9_]{1,59}$'),
  ADD CONSTRAINT mis_kpi_version_number CHECK (version >= 1),
  ADD CONSTRAINT mis_kpi_version_meaning CHECK (char_length(btrim(meaning)) BETWEEN 20 AND 1000 AND his_is_clean_text(meaning)),
  ADD CONSTRAINT mis_kpi_version_numerator CHECK (numerator IS NULL OR (char_length(btrim(numerator)) BETWEEN 1 AND 300 AND his_is_clean_text(numerator))),
  ADD CONSTRAINT mis_kpi_version_denominator CHECK (denominator IS NULL OR (char_length(btrim(denominator)) BETWEEN 1 AND 300 AND his_is_clean_text(denominator))),
  ADD CONSTRAINT mis_kpi_version_exclusions CHECK (exclusions IS NULL OR (char_length(btrim(exclusions)) BETWEEN 1 AND 1000 AND his_is_clean_text(exclusions))),
  ADD CONSTRAINT mis_kpi_version_target CHECK (target IS NULL OR target >= 0),
  ADD CONSTRAINT mis_kpi_version_formula_version CHECK (formula_version > 0),
  ADD CONSTRAINT mis_kpi_version_reason CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300 AND his_is_clean_text(reason));
ALTER TABLE mis_monthly_setting
  ADD CONSTRAINT mis_monthly_setting_month CHECK (live_from_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT mis_monthly_setting_reason CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300 AND his_is_clean_text(reason));
ALTER TABLE mis_monthly_pack
  ADD CONSTRAINT mis_monthly_pack_month CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT mis_monthly_pack_audience CHECK (audience IN ('SHADOW', 'LIVE')),
  ADD CONSTRAINT mis_monthly_pack_window CHECK (release_at > built_at);
ALTER TABLE mis_monthly_value
  ADD CONSTRAINT mis_monthly_value_code CHECK (kpi_code ~ '^[a-z][a-z0-9_]{1,59}$' AND kpi_code NOT LIKE 'doc\_%'),
  ADD CONSTRAINT mis_monthly_value_status CHECK (status IN ('SIGNED', 'UNSIGNED', 'NEEDS_RESIGNING', 'NO_SOURCE', 'NO_DATA')),
  ADD CONSTRAINT mis_monthly_value_number_only_if_signed CHECK ((status = 'SIGNED' AND value IS NOT NULL AND definition_version IS NOT NULL) OR (status <> 'SIGNED' AND value IS NULL AND numerator IS NULL AND denominator IS NULL)),
  ADD CONSTRAINT mis_monthly_value_unsigned CHECK (status <> 'UNSIGNED' OR definition_version IS NULL),
  ADD CONSTRAINT mis_monthly_value_not_negative CHECK ((value IS NULL OR value >= 0) AND (numerator IS NULL OR numerator >= 0) AND (denominator IS NULL OR denominator >= 0) AND (definition_version IS NULL OR definition_version >= 1));
ALTER TABLE mis_monthly_release
  ADD CONSTRAINT mis_monthly_release_reason CHECK (reason IS NULL OR (char_length(btrim(reason)) BETWEEN 5 AND 300 AND his_is_clean_text(reason))),
  ADD CONSTRAINT mis_monthly_release_person_needs_reason CHECK (released_by_staff_id IS NULL OR reason IS NOT NULL),
  ADD CONSTRAINT mis_monthly_release_early_is_a_person CHECK (NOT early OR released_by_staff_id IS NOT NULL);
ALTER TABLE mis_scorecard_value
  ADD CONSTRAINT mis_scorecard_value_code CHECK (kpi_code ~ '^doc_[a-z0-9_]{1,55}$'),
  ADD CONSTRAINT mis_scorecard_value_status CHECK (status IN ('SIGNED', 'UNSIGNED', 'NEEDS_RESIGNING', 'NO_SOURCE', 'NO_DATA')),
  ADD CONSTRAINT mis_scorecard_value_number_only_if_signed CHECK ((status = 'SIGNED' AND value IS NOT NULL AND definition_version IS NOT NULL) OR (status <> 'SIGNED' AND value IS NULL AND numerator IS NULL AND denominator IS NULL)),
  ADD CONSTRAINT mis_scorecard_value_unsigned CHECK (status <> 'UNSIGNED' OR definition_version IS NULL),
  ADD CONSTRAINT mis_scorecard_value_not_negative CHECK ((value IS NULL OR value >= 0) AND (numerator IS NULL OR numerator >= 0) AND (denominator IS NULL OR denominator >= 0) AND (definition_version IS NULL OR definition_version >= 1));
ALTER TABLE mis_scorecard_department_value
  ADD CONSTRAINT mis_scorecard_department_value_code CHECK (kpi_code ~ '^doc_[a-z0-9_]{1,55}$'),
  ADD CONSTRAINT mis_scorecard_department_value_doctors CHECK (doctor_count >= 3),
  ADD CONSTRAINT mis_scorecard_department_value_not_negative CHECK ((value IS NULL OR value >= 0) AND (numerator IS NULL OR numerator >= 0) AND (denominator IS NULL OR denominator >= 0));
ALTER TABLE mis_scorecard_query ADD CONSTRAINT mis_scorecard_query_text CHECK (char_length(btrim(text)) BETWEEN 5 AND 500 AND his_is_clean_text(text));
ALTER TABLE mis_scorecard_query_answer ADD CONSTRAINT mis_scorecard_query_answer_text CHECK (char_length(btrim(text)) BETWEEN 5 AND 500 AND his_is_clean_text(text));

-- 2. Audit and privileges. No DELETE or UPDATE for the app. Reports read hospital KPI values and the signed definitions only: never a scorecard, a department value, a query or an answer (MM15).
SELECT his_enable_audit('mis_kpi_proposal', 'stamp');
SELECT his_enable_audit('mis_kpi_definition_version', 'stamp');
SELECT his_enable_audit('mis_monthly_setting', 'stamp');
SELECT his_enable_audit('mis_monthly_pack', 'stamp');
SELECT his_enable_audit('mis_monthly_value', 'stamp');
SELECT his_enable_audit('mis_monthly_release', 'stamp');
SELECT his_enable_audit('mis_scorecard', 'stamp');
SELECT his_enable_audit('mis_scorecard_value', 'stamp');
SELECT his_enable_audit('mis_scorecard_department_value', 'stamp');
SELECT his_enable_audit('mis_scorecard_query', 'stamp');
SELECT his_enable_audit('mis_scorecard_query_answer', 'stamp');
GRANT SELECT, INSERT ON mis_kpi_proposal, mis_kpi_definition_version, mis_monthly_setting, mis_monthly_pack, mis_monthly_value, mis_monthly_release, mis_scorecard, mis_scorecard_value,
  mis_scorecard_department_value, mis_scorecard_query, mis_scorecard_query_answer TO his_app;
GRANT SELECT ON mis_monthly_pack, mis_monthly_value, mis_kpi_definition_version TO his_report;

-- 3. Frozen tables: no change, no delete (HIS44), the slice 36 function.
CREATE TRIGGER mis_kpi_proposal_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_kpi_proposal FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_kpi_definition_version_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_kpi_definition_version FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_monthly_setting_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_monthly_setting FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_monthly_pack_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_monthly_pack FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_monthly_value_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_monthly_value FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_monthly_release_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_monthly_release FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_scorecard_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_scorecard FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_scorecard_value_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_scorecard_value FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_scorecard_department_value_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_scorecard_department_value FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_scorecard_query_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_scorecard_query FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();
CREATE TRIGGER mis_scorecard_query_answer_frozen BEFORE INSERT OR UPDATE OR DELETE ON mis_scorecard_query_answer FOR EACH ROW EXECUTE FUNCTION mis_frozen_guard();

-- 4. A proposal is made by the signed-in person (a member of staff), for a formula version above 0 (CHECK). The system user (the demo seed, a test) is not held to the signed-in person.
CREATE FUNCTION mis_kpi_proposal_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.proposed_by_staff_id) THEN RAISE EXCEPTION 'a proposal is made by a member of staff' USING ERRCODE = 'HIS44'; END IF;
  IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.proposed_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a proposal is made by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_kpi_proposal_guard() FROM PUBLIC;
CREATE TRIGGER mis_kpi_proposal_guard BEFORE INSERT ON mis_kpi_proposal FOR EACH ROW EXECUTE FUNCTION mis_kpi_proposal_guard();

-- 5. A signed version: written in the transaction that approves its proposal (the request is APPROVED and names this proposal), copies the proposal exactly, follows the version before it, and is signed by the
-- signed-in person, never the person who proposed it (HIS09).
CREATE FUNCTION mis_kpi_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  p record;
  prev int;
  actor uuid;
BEGIN
  SELECT * INTO p FROM public.mis_kpi_proposal WHERE id = NEW.proposal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'a signed version comes from a proposal' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.signed_by_staff_id = p.proposed_by_staff_id OR NEW.signed_by_staff_id = NEW.proposed_by_staff_id THEN RAISE EXCEPTION 'a definition is never signed by the person who proposed it' USING ERRCODE = 'HIS09'; END IF;
  IF NEW.code <> p.code OR NEW.meaning <> p.meaning OR NEW.numerator IS DISTINCT FROM p.numerator OR NEW.denominator IS DISTINCT FROM p.denominator OR NEW.exclusions IS DISTINCT FROM p.exclusions
     OR NEW.target IS DISTINCT FROM p.target OR NEW.formula_version <> p.formula_version OR NEW.reason <> p.reason OR NEW.proposed_by_staff_id <> p.proposed_by_staff_id THEN
    RAISE EXCEPTION 'a signed version is exactly what was proposed' USING ERRCODE = 'HIS44';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.approval_request r WHERE r.id = NEW.approval_request_id AND r.kind = 'mis.kpi_definition' AND r.subject_id = NEW.proposal_id AND r.status::text = 'APPROVED') THEN
    RAISE EXCEPTION 'a definition is signed through an approved request' USING ERRCODE = 'HIS44';
  END IF;
  SELECT max(v.version) INTO prev FROM public.mis_kpi_definition_version v WHERE v.code = NEW.code;
  IF NEW.version <> COALESCE(prev, 0) + 1 THEN RAISE EXCEPTION 'a definition version follows the one before it' USING ERRCODE = 'HIS44'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.signed_by_staff_id) THEN RAISE EXCEPTION 'a definition is signed by a member of staff' USING ERRCODE = 'HIS44'; END IF;
  IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.signed_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a definition is signed by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_kpi_version_guard() FROM PUBLIC;
CREATE TRIGGER mis_kpi_version_guard BEFORE INSERT ON mis_kpi_definition_version FOR EACH ROW EXECUTE FUNCTION mis_kpi_version_guard();

-- 6. The first month a pack is LIVE: set by the signed-in person for this month or later (the system user may set an earlier month: the demo seed), made no earlier than the setting before it.
CREATE FUNCTION mis_monthly_setting_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid;
  last_at timestamptz;
  system boolean := public.his_current_user_id() = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
BEGIN
  IF NOT system AND NEW.live_from_month < to_char(public.hospital_date(NEW.set_at), 'YYYY-MM') THEN RAISE EXCEPTION 'the monthly audience starts from this month or later' USING ERRCODE = 'HIS44'; END IF;
  SELECT max(s.set_at) INTO last_at FROM public.mis_monthly_setting s;
  IF last_at IS NOT NULL AND NEW.set_at < last_at THEN RAISE EXCEPTION 'a setting is made after the one before it' USING ERRCODE = 'HIS44'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.set_by_staff_id) THEN RAISE EXCEPTION 'a setting is made by a member of staff' USING ERRCODE = 'HIS44'; END IF;
  IF NOT system THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.set_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a setting is made by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
    IF NEW.set_at < now() - interval '1 minute' OR NEW.set_at > now() + interval '1 minute' THEN RAISE EXCEPTION 'a setting is made now' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_monthly_setting_guard() FROM PUBLIC;
CREATE TRIGGER mis_monthly_setting_guard BEFORE INSERT ON mis_monthly_setting FOR EACH ROW EXECUTE FUNCTION mis_monthly_setting_guard();

-- 7. The pack and everything in it: only the system user (the builder) writes a number; the pack's month is before the month it was built in; every part is written in the transaction that writes the pack (the
-- same transaction time), never added later; a figure names a definition version that exists; a department figure is for a KPI that has been signed and counts exactly the department's scorecards (at least 3).
CREATE FUNCTION mis_pack_part_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  made timestamptz;
  n int;
BEGIN
  IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN RAISE EXCEPTION 'only the builder writes the numbers of a monthly pack' USING ERRCODE = 'HIS44'; END IF;
  IF TG_TABLE_NAME = 'mis_monthly_pack' THEN
    IF NEW.month >= to_char(public.hospital_date(NEW.built_at), 'YYYY-MM') THEN RAISE EXCEPTION 'a pack is of a month that is over' USING ERRCODE = 'HIS44'; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'mis_scorecard_value' THEN
    SELECT c.created_at INTO made FROM public.mis_scorecard c WHERE c.id = NEW.scorecard_id;
  ELSE
    SELECT p.created_at INTO made FROM public.mis_monthly_pack p WHERE p.id = NEW.pack_id;
  END IF;
  IF made IS NULL OR made <> NEW.created_at THEN RAISE EXCEPTION 'a pack is written whole, never added to later' USING ERRCODE = 'HIS44'; END IF;
  IF TG_TABLE_NAME IN ('mis_monthly_value', 'mis_scorecard_value') THEN
    IF NEW.definition_version IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mis_kpi_definition_version v WHERE v.code = NEW.kpi_code AND v.version = NEW.definition_version) THEN
      RAISE EXCEPTION 'a figure names a definition version that exists' USING ERRCODE = 'HIS44';
    END IF;
  ELSIF TG_TABLE_NAME = 'mis_scorecard_department_value' THEN
    IF NOT EXISTS (SELECT 1 FROM public.mis_kpi_definition_version v WHERE v.code = NEW.kpi_code) THEN RAISE EXCEPTION 'a department figure needs a signed definition' USING ERRCODE = 'HIS44'; END IF;
    SELECT count(*) INTO n FROM public.mis_scorecard c WHERE c.pack_id = NEW.pack_id AND c.department_id = NEW.department_id;
    IF n <> NEW.doctor_count OR n < 3 THEN RAISE EXCEPTION 'a department figure is for at least 3 doctors with a scorecard' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_pack_part_guard() FROM PUBLIC;
CREATE TRIGGER mis_monthly_pack_guard BEFORE INSERT ON mis_monthly_pack FOR EACH ROW EXECUTE FUNCTION mis_pack_part_guard();
CREATE TRIGGER mis_monthly_value_guard BEFORE INSERT ON mis_monthly_value FOR EACH ROW EXECUTE FUNCTION mis_pack_part_guard();
CREATE TRIGGER mis_scorecard_guard BEFORE INSERT ON mis_scorecard FOR EACH ROW EXECUTE FUNCTION mis_pack_part_guard();
CREATE TRIGGER mis_scorecard_value_guard BEFORE INSERT ON mis_scorecard_value FOR EACH ROW EXECUTE FUNCTION mis_pack_part_guard();
CREATE TRIGGER mis_scorecard_department_value_guard BEFORE INSERT ON mis_scorecard_department_value FOR EACH ROW EXECUTE FUNCTION mis_pack_part_guard();

-- 8. A release: of a LIVE pack, once (unique). The job's release (no person) is at or after the pack's release time; a person's release is by the signed-in person (needs a reason: CHECK), and is "early" exactly when
-- it comes before the release time. Serialised with the queries of the pack (one lock on the pack), so a query is never raised after the release row.
CREATE FUNCTION mis_monthly_release_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  p record;
  actor uuid;
BEGIN
  SELECT * INTO p FROM public.mis_monthly_pack WHERE id = NEW.pack_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'a release is of a pack' USING ERRCODE = 'HIS44'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.pack_id::text, 0));
  IF p.audience <> 'LIVE' THEN RAISE EXCEPTION 'only a LIVE pack is released' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.early AND NEW.released_at >= p.release_at THEN RAISE EXCEPTION 'a release is early only before the release time' USING ERRCODE = 'HIS44'; END IF;
  IF NOT NEW.early AND NEW.released_at < p.release_at THEN RAISE EXCEPTION 'a release before the release time is early' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.released_by_staff_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.released_by_staff_id) THEN RAISE EXCEPTION 'a release is by a member of staff' USING ERRCODE = 'HIS44'; END IF;
    IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
      actor := public.his_user_staff_id(public.his_current_user_id());
      IF actor IS NULL OR NEW.released_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'a release is by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
    END IF;
  ELSIF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    RAISE EXCEPTION 'only the job releases without a person' USING ERRCODE = 'HIS44';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_monthly_release_guard() FROM PUBLIC;
CREATE TRIGGER mis_monthly_release_guard BEFORE INSERT ON mis_monthly_release FOR EACH ROW EXECUTE FUNCTION mis_monthly_release_guard();

-- 9. A query: raised by the scorecard's own doctor (the signed-in person), on a LIVE pack that is not yet released, at most 3 per scorecard.
CREATE FUNCTION mis_scorecard_query_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  c record;
  p record;
  actor uuid;
BEGIN
  SELECT * INTO c FROM public.mis_scorecard WHERE id = NEW.scorecard_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'a query is on a scorecard' USING ERRCODE = 'HIS44'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(c.pack_id::text, 0));
  SELECT * INTO p FROM public.mis_monthly_pack WHERE id = c.pack_id;
  IF p.audience <> 'LIVE' THEN RAISE EXCEPTION 'a query is raised on a LIVE pack' USING ERRCODE = 'HIS44'; END IF;
  IF EXISTS (SELECT 1 FROM public.mis_monthly_release r WHERE r.pack_id = c.pack_id) THEN RAISE EXCEPTION 'a query is raised before the pack is released' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.raised_by_staff_id IS DISTINCT FROM c.staff_id THEN RAISE EXCEPTION 'a query is raised by the scorecard''s own doctor' USING ERRCODE = 'HIS44'; END IF;
  IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR actor IS DISTINCT FROM c.staff_id THEN RAISE EXCEPTION 'a query is raised by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  IF (SELECT count(*) FROM public.mis_scorecard_query q WHERE q.scorecard_id = NEW.scorecard_id) >= 3 THEN RAISE EXCEPTION 'a scorecard has at most 3 queries' USING ERRCODE = 'HIS44'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_scorecard_query_guard() FROM PUBLIC;
CREATE TRIGGER mis_scorecard_query_guard BEFORE INSERT ON mis_scorecard_query FOR EACH ROW EXECUTE FUNCTION mis_scorecard_query_guard();

-- 10. An answer: one per query (unique), by a member of staff who is not the one who asked (HIS09), by the signed-in person.
CREATE FUNCTION mis_scorecard_query_answer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  q record;
  actor uuid;
BEGIN
  SELECT * INTO q FROM public.mis_scorecard_query WHERE id = NEW.query_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'an answer is to a query' USING ERRCODE = 'HIS44'; END IF;
  IF NEW.answered_by_staff_id = q.raised_by_staff_id THEN RAISE EXCEPTION 'a query is never answered by the person who raised it' USING ERRCODE = 'HIS09'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.answered_by_staff_id) THEN RAISE EXCEPTION 'an answer is by a member of staff' USING ERRCODE = 'HIS44'; END IF;
  IF public.his_current_user_id() <> '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid THEN
    actor := public.his_user_staff_id(public.his_current_user_id());
    IF actor IS NULL OR NEW.answered_by_staff_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'an answer is by the signed-in person' USING ERRCODE = 'HIS44'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mis_scorecard_query_answer_guard() FROM PUBLIC;
CREATE TRIGGER mis_scorecard_query_answer_guard BEFORE INSERT ON mis_scorecard_query_answer FOR EACH ROW EXECUTE FUNCTION mis_scorecard_query_answer_guard();
