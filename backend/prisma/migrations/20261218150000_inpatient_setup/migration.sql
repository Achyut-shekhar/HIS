-- Slice 17: bed setup and money setup through approvals (docs/specs W12, decision 0017's pattern).
-- Two approval kinds, inpatient.bed_setup and inpatient.money_setup, keep their subject in master_change (insert only, like the masters kinds).
-- What the database enforces (HIS23): a bed class's name or room service, a deposit rule's values, a bed's class and a bed's active flag change
-- only inside the transaction of an APPROVED request of the right kind that the same user decided (decided_at = this transaction's now()),
-- whose change names this very object and these very values; a bed's class or active flag changes only while it is VACANT_CLEAN or BLOCKED;
-- and a ward is deactivated only when every bed of it is inactive.

-- 1. master_change: the new kinds and their ops.
ALTER TABLE master_change DROP CONSTRAINT master_change_kind_op;
ALTER TABLE master_change ADD CONSTRAINT master_change_kind_op CHECK (
  (kind = 'pharmacy.formulary_change' AND op IN ('GENERIC_CREATE', 'GENERIC_UPDATE', 'ITEM_CREATE', 'ITEM_UPDATE', 'DOSE_RULES', 'VENDOR_CREATE', 'VENDOR_UPDATE'))
  OR (kind = 'lab.test_setup_change' AND op IN ('DEFINITION_CREATE', 'DEFINITION_UPDATE', 'RANGE_SET'))
  OR (kind = 'radiology.study_setup_change' AND op IN ('DEFINITION_CREATE', 'VERSION'))
  OR (kind = 'inpatient.bed_setup' AND op IN ('WARD_CREATE', 'WARD_RENAME', 'WARD_SET_ACTIVE', 'BEDS_ADD', 'BED_CLASS_CHANGE', 'BED_SET_ACTIVE'))
  OR (kind = 'inpatient.money_setup' AND op IN ('CLASS_UPDATE', 'DEPOSIT_RULE')));

-- 2. The request that backs the last approved change of a bed class and of a deposit rule.
ALTER TABLE "bed_class" ADD COLUMN "approval_request_id" UUID;
ALTER TABLE "deposit_rule" ADD COLUMN "approval_request_id" UUID;
CREATE UNIQUE INDEX "bed_class_approval_request_id_key" ON "bed_class"("approval_request_id");
CREATE UNIQUE INDEX "deposit_rule_approval_request_id_key" ON "deposit_rule"("approval_request_id");

ALTER TABLE deposit_rule ADD CONSTRAINT deposit_rule_approved_has_request CHECK ((status = 'APPROVED') = (approval_request_id IS NOT NULL));
ALTER TABLE deposit_rule ADD CONSTRAINT deposit_rule_low_below_minimum CHECK (low_balance_paise < minimum_paise);

-- 3. The change of an approved request, when it is a request of `p_kind` decided by the current user in this very transaction, with one of
-- `p_ops`, about `p_target`; else NULL. The shape of master_set_approval_guard (HIS20), narrowed to one transaction.
CREATE FUNCTION inpatient_setup_change(p_kind text, p_request uuid, p_ops text[], p_target uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT c.payload -> 'change'
    FROM public.approval_request r JOIN public.master_change c ON c.id = r.subject_id AND c.kind = r.kind
   WHERE r.id = p_request AND r.kind = p_kind AND r.status = 'APPROVED'
     AND r.decided_by_id = public.his_current_user_id() AND r.decided_at = now()
     AND c.op = ANY (p_ops) AND c.target_id IS NOT DISTINCT FROM p_target
$$;
REVOKE ALL ON FUNCTION inpatient_setup_change(text, uuid, text[], uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inpatient_setup_change(text, uuid, text[], uuid) TO his_app;

-- 4. A bed class: made by the seed; afterwards only its name and room service change, by an approved CLASS_UPDATE.
CREATE OR REPLACE FUNCTION bed_class_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  change jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.active AND s.category = 'ACCOMMODATION') THEN
    RAISE EXCEPTION 'a bed class is priced by an active accommodation service' USING ERRCODE = 'HIS23';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.approval_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'a new bed class has no approval request' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.code, NEW.active, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.code, OLD.active, OLD.created_at) THEN
    RAISE EXCEPTION 'a bed class keeps its code and is never deactivated here' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a bed class moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.approval_request_id IS NULL OR NEW.approval_request_id IS NOT DISTINCT FROM OLD.approval_request_id THEN
    RAISE EXCEPTION 'a bed class changes only by a new approved request' USING ERRCODE = 'HIS23';
  END IF;
  change := public.inpatient_setup_change('inpatient.money_setup', NEW.approval_request_id, ARRAY['CLASS_UPDATE'], NEW.id);
  IF change IS NULL OR change ->> 'name' IS DISTINCT FROM NEW.name OR change ->> 'serviceId' IS DISTINCT FROM NEW.service_id::text THEN
    RAISE EXCEPTION 'a bed class changes only as its own approved request says, decided by the user writing it' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;

-- 5. A deposit rule: made PROVISIONAL by the seed; every later change is APPROVED and names the approval of a DEPOSIT_RULE change.
CREATE FUNCTION deposit_rule_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  change jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PROVISIONAL' OR NEW.approval_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'a deposit rule starts PROVISIONAL, with no approval request' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.bed_class_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.bed_class_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a deposit rule is for never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a deposit rule moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.status <> 'APPROVED' OR NEW.approval_request_id IS NULL OR NEW.approval_request_id IS NOT DISTINCT FROM OLD.approval_request_id THEN
    RAISE EXCEPTION 'a deposit rule changes only to APPROVED, by a new approved request' USING ERRCODE = 'HIS23';
  END IF;
  change := public.inpatient_setup_change('inpatient.money_setup', NEW.approval_request_id, ARRAY['DEPOSIT_RULE'], NEW.bed_class_id);
  IF change IS NULL OR change ->> 'minimumPaise' IS DISTINCT FROM NEW.minimum_paise::text OR change ->> 'lowBalancePaise' IS DISTINCT FROM NEW.low_balance_paise::text THEN
    RAISE EXCEPTION 'a deposit rule changes only as its own approved request says, decided by the user writing it' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION deposit_rule_guard() FROM PUBLIC;
CREATE TRIGGER deposit_rule_guard BEFORE INSERT OR UPDATE ON deposit_rule FOR EACH ROW EXECUTE FUNCTION deposit_rule_guard();

GRANT UPDATE (name, service_id, approval_request_id, version) ON bed_class TO his_app;
GRANT UPDATE (minimum_paise, low_balance_paise, status, approval_request_id, version) ON deposit_rule TO his_app;
GRANT UPDATE (bed_class_id) ON bed TO his_app;

-- 6. A ward (a unit of kind WARD or ICU) is deactivated only when every bed of it is inactive.
CREATE FUNCTION unit_setup_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.active AND NOT NEW.active AND OLD.kind IN ('WARD', 'ICU')
     AND EXISTS (SELECT 1 FROM public.bed b WHERE b.unit_id = OLD.id AND b.active) THEN
    RAISE EXCEPTION 'a ward with an active bed is not deactivated' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION unit_setup_guard() FROM PUBLIC;
CREATE TRIGGER unit_setup_guard BEFORE UPDATE ON unit FOR EACH ROW EXECUTE FUNCTION unit_setup_guard();

-- 7. A bed: as before (a new bed is vacant and clean; the state machine; every state change writes its event), and now two setup changes
-- of an existing bed: its class and its active flag, each only while the bed is VACANT_CLEAN or BLOCKED, one at a time, and only inside
-- the transaction of the approved BED_CLASS_CHANGE / BED_SET_ACTIVE request that names this bed and these values. The request is named
-- in the transaction-local setting app.setup_request_id (the guard does not trust it: it checks the request itself).
CREATE OR REPLACE FUNCTION bed_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  change jsonb;
  req uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'VACANT_CLEAN' THEN
      RAISE EXCEPTION 'a new bed is vacant and clean' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.kind IN ('WARD', 'ICU') AND u.active) THEN
      RAISE EXCEPTION 'a bed is in an active ward or ICU unit' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.id = NEW.bed_class_id AND c.active) THEN
      RAISE EXCEPTION 'a bed is of an active bed class' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    NEW.state_since := now();
    NEW.blocked_reason := NULL;
    NEW.change_via := NULL;
    NEW.change_reason := NULL;
    NEW.change_admission_id := NULL;
    NEW.change_transfer_id := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.code, NEW.unit_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.code, OLD.unit_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what a bed is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a bed moves its version by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NEW.bed_class_id IS DISTINCT FROM OLD.bed_class_id OR NEW.active IS DISTINCT FROM OLD.active THEN
    IF NEW.bed_class_id IS DISTINCT FROM OLD.bed_class_id AND NEW.active IS DISTINCT FROM OLD.active THEN
      RAISE EXCEPTION 'a bed changes its class or its active flag, one at a time' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.state IS DISTINCT FROM OLD.state OR OLD.state NOT IN ('VACANT_CLEAN', 'BLOCKED') THEN
      RAISE EXCEPTION 'only a vacant or blocked bed changes its class or its active flag (bed_not_vacant_for_setup)' USING ERRCODE = 'HIS23';
    END IF;
    BEGIN
      req := nullif(current_setting('app.setup_request_id', true), '')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      req := NULL;
    END;
    IF NEW.bed_class_id IS DISTINCT FROM OLD.bed_class_id THEN
      IF NOT OLD.active OR NOT EXISTS (SELECT 1 FROM public.bed_class c WHERE c.id = NEW.bed_class_id AND c.active) THEN
        RAISE EXCEPTION 'an active bed moves to an active bed class' USING ERRCODE = 'HIS23';
      END IF;
      change := public.inpatient_setup_change('inpatient.bed_setup', req, ARRAY['BED_CLASS_CHANGE'], NEW.id);
      IF change IS NULL OR change ->> 'bedClass' IS DISTINCT FROM (SELECT c.code::text FROM public.bed_class c WHERE c.id = NEW.bed_class_id) THEN
        RAISE EXCEPTION 'a bed changes its class only as its own approved request says, decided by the user writing it' USING ERRCODE = 'HIS23';
      END IF;
    ELSE
      IF NEW.active AND NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.active) THEN
        RAISE EXCEPTION 'a bed is reactivated in an active ward' USING ERRCODE = 'HIS23';
      END IF;
      change := public.inpatient_setup_change('inpatient.bed_setup', req, ARRAY['BED_SET_ACTIVE'], NEW.id);
      IF change IS NULL OR (change ->> 'active')::boolean IS DISTINCT FROM NEW.active THEN
        RAISE EXCEPTION 'a bed is switched on or off only as its own approved request says, decided by the user writing it' USING ERRCODE = 'HIS23';
      END IF;
    END IF;
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('VACANT_CLEAN', 'RESERVED', 'RESERVE'), ('VACANT_CLEAN', 'OCCUPIED', 'ALLOT'), ('VACANT_CLEAN', 'BLOCKED', 'BLOCK'),
        ('RESERVED', 'VACANT_CLEAN', 'RELEASE'), ('RESERVED', 'VACANT_CLEAN', 'EXPIRE'), ('RESERVED', 'OCCUPIED', 'ALLOT'),
        ('OCCUPIED', 'VACANT_DIRTY', 'STAY_ENDED'), ('OCCUPIED', 'VACANT_CLEAN', 'STAY_VOIDED'),
        ('VACANT_DIRTY', 'CLEANING', 'START_CLEANING'), ('VACANT_DIRTY', 'BLOCKED', 'BLOCK'),
        ('CLEANING', 'VACANT_CLEAN', 'MARK_READY'), ('CLEANING', 'BLOCKED', 'BLOCK'),
        ('BLOCKED', 'VACANT_DIRTY', 'UNBLOCK')) AS t(f, t, v)
       WHERE t.f = OLD.state::text AND t.t = NEW.state::text AND t.v = NEW.change_via) THEN
      RAISE EXCEPTION 'a bed does not move from % to % that way (bed_transition_refused)', OLD.state, NEW.state USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.change_via IN ('ALLOT', 'STAY_ENDED', 'STAY_VOIDED') AND NEW.change_admission_id IS NULL THEN
      RAISE EXCEPTION 'a bed taken or freed by a stay names the admission' USING ERRCODE = 'HIS23';
    END IF;
    IF NEW.change_via = 'BLOCK' THEN
      IF NEW.change_reason IS NULL THEN
        RAISE EXCEPTION 'a blocked bed has a reason' USING ERRCODE = 'HIS23';
      END IF;
      NEW.blocked_reason := NEW.change_reason;
    ELSE
      NEW.blocked_reason := NULL;
    END IF;
    INSERT INTO public.bed_state_event (bed_id, from_state, to_state, via, reason, admission_id, transfer_id, created_by_id)
    VALUES (NEW.id, OLD.state, NEW.state, NEW.change_via, NEW.change_reason, NEW.change_admission_id, NEW.change_transfer_id, public.his_current_user_id());
    NEW.state_since := now();
  ELSE
    NEW.state_since := OLD.state_since;
    NEW.blocked_reason := OLD.blocked_reason;
  END IF;
  NEW.change_via := NULL;
  NEW.change_reason := NULL;
  NEW.change_admission_id := NULL;
  NEW.change_transfer_id := NULL;
  RETURN NEW;
END $$;
