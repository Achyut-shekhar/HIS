-- Phase 1 slice 13: the masters screens (docs/specs/phase-1-slice-13-masters.md).
-- (1) master_change: the subject of a masters approval request, insert only.
-- (2) approval_request_id on the three versioned sets, a CHECK and the guard HIS20: an APPROVED set is written only
--     by the approval of the matching kind, decided by the current user. PROVISIONAL (seed) sets carry none.
-- (3) item, generic and vendor rows: UPDATE only on the columns M3 lets change.
-- (4) the gate (HIS20): a Laboratory or Radiology investigation with no definition cannot be ordered.

-- CreateTable
CREATE TABLE "master_change" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(64) NOT NULL,
    "op" VARCHAR(30) NOT NULL,
    "target_id" UUID,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "master_change_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "dose_rule_set" ADD COLUMN "approval_request_id" UUID;
ALTER TABLE "lab_range_set" ADD COLUMN "approval_request_id" UUID;
ALTER TABLE "rad_definition_version" ADD COLUMN "approval_request_id" UUID;

-- CreateIndex
CREATE INDEX "master_change_kind_target_id_idx" ON "master_change"("kind", "target_id");
CREATE UNIQUE INDEX "dose_rule_set_approval_request_id_key" ON "dose_rule_set"("approval_request_id");
CREATE UNIQUE INDEX "lab_range_set_approval_request_id_key" ON "lab_range_set"("approval_request_id");
CREATE UNIQUE INDEX "rad_definition_version_approval_request_id_key" ON "rad_definition_version"("approval_request_id");

-- 1. master_change: insert only (no UPDATE grant), audited.
ALTER TABLE master_change ADD CONSTRAINT master_change_kind_op CHECK (
  (kind = 'pharmacy.formulary_change' AND op IN ('GENERIC_CREATE', 'GENERIC_UPDATE', 'ITEM_CREATE', 'ITEM_UPDATE', 'DOSE_RULES', 'VENDOR_CREATE', 'VENDOR_UPDATE'))
  OR (kind = 'lab.test_setup_change' AND op IN ('DEFINITION_CREATE', 'DEFINITION_UPDATE', 'RANGE_SET'))
  OR (kind = 'radiology.study_setup_change' AND op IN ('DEFINITION_CREATE', 'VERSION')));
ALTER TABLE master_change ADD CONSTRAINT master_change_payload_object CHECK (jsonb_typeof(payload) = 'object');
SELECT his_enable_audit('master_change', 'full');
REVOKE ALL ON master_change FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON master_change TO his_app;

-- 2. An APPROVED set names its approval request; a PROVISIONAL one has none.
ALTER TABLE dose_rule_set ADD CONSTRAINT dose_rule_set_approved_has_request CHECK ((status = 'APPROVED') = (approval_request_id IS NOT NULL));
ALTER TABLE lab_range_set ADD CONSTRAINT lab_range_set_approved_has_request CHECK ((status = 'APPROVED') = (approval_request_id IS NOT NULL));
ALTER TABLE rad_definition_version ADD CONSTRAINT rad_definition_version_approved_has_request CHECK ((status = 'APPROVED') = (approval_request_id IS NOT NULL));

CREATE FUNCTION master_set_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  want text;
  req record;
  me uuid := public.his_current_user_id();
BEGIN
  IF NEW.status = 'PROVISIONAL' THEN
    IF NEW.approval_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'a provisional set has no approval request' USING ERRCODE = 'HIS20';
    END IF;
    RETURN NEW;
  END IF;
  want := CASE TG_TABLE_NAME
            WHEN 'lab_range_set' THEN 'lab.test_setup_change'
            WHEN 'rad_definition_version' THEN 'radiology.study_setup_change'
            ELSE 'pharmacy.formulary_change' END;
  SELECT r.kind, r.status, r.decided_by_id, r.subject_id INTO req FROM public.approval_request r WHERE r.id = NEW.approval_request_id;
  IF NOT FOUND OR req.kind <> want OR req.status <> 'APPROVED' OR req.decided_by_id IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'an approved set is written only by the approval of its own kind, decided by the user writing it' USING ERRCODE = 'HIS20';
  END IF;
  -- And the approved change is about this very master.
  IF TG_TABLE_NAME = 'dose_rule_set' THEN
    IF NOT EXISTS (SELECT 1 FROM public.master_change c WHERE c.id = req.subject_id AND c.kind = want AND c.op = 'DOSE_RULES') THEN
      RAISE EXCEPTION 'the approved change is not a change of the dose rules' USING ERRCODE = 'HIS20';
    END IF;
  ELSIF TG_TABLE_NAME = 'lab_range_set' THEN
    IF NOT EXISTS (SELECT 1 FROM public.master_change c WHERE c.id = req.subject_id AND c.kind = want
                    AND ((c.op = 'RANGE_SET' AND c.target_id = NEW.definition_id)
                      OR (c.op = 'DEFINITION_CREATE' AND NEW.version = 1
                          AND c.target_id = (SELECT d.service_id FROM public.lab_test_definition d WHERE d.id = NEW.definition_id)))) THEN
      RAISE EXCEPTION 'the approved change is not a change of this test' USING ERRCODE = 'HIS20';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.master_change c WHERE c.id = req.subject_id AND c.kind = want
                    AND ((c.op = 'VERSION' AND c.target_id = NEW.definition_id)
                      OR (c.op = 'DEFINITION_CREATE' AND NEW.version = 1
                          AND c.target_id = (SELECT d.service_id FROM public.rad_study_definition d WHERE d.id = NEW.definition_id)))) THEN
      RAISE EXCEPTION 'the approved change is not a change of this study' USING ERRCODE = 'HIS20';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION master_set_approval_guard() FROM PUBLIC;
CREATE TRIGGER master_set_approval_guard BEFORE INSERT ON dose_rule_set
  FOR EACH ROW EXECUTE FUNCTION master_set_approval_guard();
CREATE TRIGGER master_set_approval_guard BEFORE INSERT ON lab_range_set
  FOR EACH ROW EXECUTE FUNCTION master_set_approval_guard();
CREATE TRIGGER master_set_approval_guard BEFORE INSERT ON rad_definition_version
  FOR EACH ROW EXECUTE FUNCTION master_set_approval_guard();

-- The older guards refused any status but PROVISIONAL; an approved set is now allowed when it names its request (HIS20 checks the rest).
CREATE OR REPLACE FUNCTION dose_rule_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'PROVISIONAL' AND NEW.approval_request_id IS NULL THEN
    RAISE EXCEPTION 'a new dose rule set starts PROVISIONAL unless an approval writes it' USING ERRCODE = 'HIS15';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION lab_range_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a lab range set is frozen once written: write a new version' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.status <> 'PROVISIONAL' AND NEW.approval_request_id IS NULL THEN
    RAISE EXCEPTION 'a new lab range set starts PROVISIONAL unless an approval writes it' USING ERRCODE = 'HIS18';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION rad_definition_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a study definition version is frozen: write a new version' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.status <> 'PROVISIONAL' AND NEW.approval_request_id IS NULL THEN
    RAISE EXCEPTION 'a new study definition version starts PROVISIONAL unless an approval writes it' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> coalesce((SELECT max(v.version) FROM public.rad_definition_version v WHERE v.definition_id = NEW.definition_id), 0) + 1 THEN
    RAISE EXCEPTION 'a study definition version is the next number' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;

-- 3. Item, generic and vendor rows change only in the columns M3 names: item default_route joins brand, schedule, in_formulary
-- and active; generic allergy_terms and active, and vendor active, are already granted.
GRANT UPDATE (default_route) ON drug_item TO his_app;

-- 4. The gate (HIS20): an INVESTIGATION of the Laboratory or Radiology department with no definition is not ordered.
CREATE FUNCTION clinical_order_item_setup_ready() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
              WHERE s.id = NEW.service_id AND s.category = 'INVESTIGATION' AND d.code = 'LABORATORY')
     AND NOT EXISTS (SELECT 1 FROM public.lab_test_definition x WHERE x.service_id = NEW.service_id) THEN
    RAISE EXCEPTION 'a laboratory test that is not set up in the laboratory cannot be ordered' USING ERRCODE = 'HIS20';
  END IF;
  IF EXISTS (SELECT 1 FROM public.billable_service s JOIN public.department d ON d.id = s.department_id
              WHERE s.id = NEW.service_id AND s.category = 'INVESTIGATION' AND d.code = 'RADIOLOGY')
     AND NOT EXISTS (SELECT 1 FROM public.rad_study_definition x WHERE x.service_id = NEW.service_id) THEN
    RAISE EXCEPTION 'an imaging study that is not set up in radiology cannot be ordered' USING ERRCODE = 'HIS20';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clinical_order_item_setup_ready() FROM PUBLIC;
CREATE TRIGGER clinical_order_item_setup_ready BEFORE INSERT ON clinical_order_item
  FOR EACH ROW EXECUTE FUNCTION clinical_order_item_setup_ready();
