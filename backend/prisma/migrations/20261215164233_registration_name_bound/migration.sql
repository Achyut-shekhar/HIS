-- AlterTable. Generated as NOT NULL; added nullable here instead, filled from
-- the staff records below, then made NOT NULL (the end state is Prisma's).
ALTER TABLE "professional_registration" ADD COLUMN     "registered_name" VARCHAR(200);

-- =====================================================================
-- Hand-written: a professional registration is bound to the name it was
-- entered under (docs/specs/phase-0-professional-registration.md; review
-- fix 1). The verifier checks the number against the council's register,
-- which lists it under a name; the approval's signed payload now holds that
-- name, and a registration counts ("current", R5) only while the staff
-- member's name is still the one it was entered under. A rename makes it
-- stop counting until HR enters it again under the new name and a second
-- person verifies it (R6 allows a new entry beside a verified one).
-- test/registration-db.test.js tries every rule below.
-- =====================================================================

-- 1. Registrations entered before this migration: the staff member's name
-- now, as the system user (audited). The guard refuses any change to a
-- revoked row, so it is off for this one statement and on again at once.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
ALTER TABLE professional_registration DISABLE TRIGGER professional_registration_guard;
UPDATE professional_registration pr SET registered_name = s.full_name FROM staff s WHERE s.id = pr.staff_id;
ALTER TABLE professional_registration ENABLE TRIGGER professional_registration_guard;
SELECT set_config('app.user_id', '', false);

ALTER TABLE professional_registration ALTER COLUMN registered_name SET NOT NULL;
-- Clean text, as every free text the API stores.
ALTER TABLE professional_registration
  ADD CONSTRAINT professional_registration_registered_name_clean CHECK (his_is_clean_text(registered_name));

-- 2. The guard, as in migration professional_registration, and now:
-- - INSERT: registered_name is the staff record's full_name at that moment,
--   whatever the writer sent (the API locks the staff row first, so a rename
--   cannot cross it; any other interleaving leaves a name that differs, and
--   such a registration simply does not count).
-- - UPDATE: registered_name never changes, like the other entered columns.
-- The app holds no UPDATE grant on the column either.
CREATE OR REPLACE FUNCTION professional_registration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  acting uuid := public.his_current_user_id();
  acting_is_registered boolean := EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = acting AND u.staff_id = NEW.staff_id);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.verified_at IS NOT NULL OR NEW.verified_by_id IS NOT NULL OR NEW.revoked_at IS NOT NULL
       OR NEW.revoked_by_id IS NOT NULL OR NEW.revoke_reason IS NOT NULL OR NEW.revoke_note IS NOT NULL THEN
      RAISE EXCEPTION 'a new registration is unverified and unrevoked' USING ERRCODE = 'HIS08';
    END IF;
    IF acting_is_registered THEN
      RAISE EXCEPTION 'nobody enters their own professional registration' USING ERRCODE = 'HIS08';
    END IF;
    -- NULL for an unknown staff member: NOT NULL refuses it (the foreign key would too).
    NEW.registered_name := (SELECT s.full_name FROM public.staff s WHERE s.id = NEW.staff_id);
    RETURN NEW;
  END IF;

  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked registration never changes' USING ERRCODE = 'HIS08';
  END IF;
  IF (NEW.id, NEW.staff_id, NEW.profession, NEW.council, NEW.registration_no, NEW.registered_on, NEW.valid_until, NEW.registered_name, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM (OLD.id, OLD.staff_id, OLD.profession, OLD.council, OLD.registration_no, OLD.registered_on, OLD.valid_until, OLD.registered_name, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what was entered for a registration never changes' USING ERRCODE = 'HIS08';
  END IF;

  IF OLD.verified_at IS NOT NULL THEN
    IF (NEW.verified_at, NEW.verified_by_id) IS DISTINCT FROM (OLD.verified_at, OLD.verified_by_id) THEN
      RAISE EXCEPTION 'a registration is verified once' USING ERRCODE = 'HIS08';
    END IF;
  ELSIF NEW.verified_at IS NOT NULL OR NEW.verified_by_id IS NOT NULL THEN
    IF NEW.verified_by_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'the verifier is the acting user' USING ERRCODE = 'HIS08';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r
                    WHERE r.kind = 'hr.professional_registration' AND r.subject_id = NEW.id
                      AND r.status = 'APPROVED' AND r.decided_by_id = NEW.verified_by_id) THEN
      RAISE EXCEPTION 'a registration is verified only by whoever approved its request' USING ERRCODE = 'HIS08';
    END IF;
    IF acting_is_registered THEN
      RAISE EXCEPTION 'nobody verifies their own professional registration' USING ERRCODE = 'HIS08';
    END IF;
    IF NEW.verified_at IS NOT NULL THEN
      NEW.verified_at := now(); -- the pair CHECK refuses a verifier without a time
    END IF;
  END IF;

  IF NEW.revoked_at IS NOT NULL OR NEW.revoked_by_id IS NOT NULL OR NEW.revoke_reason IS NOT NULL OR NEW.revoke_note IS NOT NULL THEN
    IF OLD.verified_at IS NULL THEN
      RAISE EXCEPTION 'only a verified registration is revoked' USING ERRCODE = 'HIS08';
    END IF;
    IF NEW.revoked_by_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'whoever revokes a registration is the acting user' USING ERRCODE = 'HIS08';
    END IF;
    IF acting_is_registered THEN
      RAISE EXCEPTION 'nobody revokes their own professional registration' USING ERRCODE = 'HIS08';
    END IF;
    IF NEW.revoked_at IS NOT NULL THEN
      NEW.revoked_at := now(); -- the shape CHECK refuses a reason or revoker without a time
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 3. "Current" (R5), now also: entered under the staff member's name as it
-- is at the time of the check. his_user_may_hold_role, and so HIS10, call
-- this. The app's copy is platform/authz/registrations.js
-- (isCurrentRegistration); test/registration-db.test.js compares the two.
-- CREATE OR REPLACE keeps the function's owner and grants.
CREATE OR REPLACE FUNCTION his_staff_has_current_registration(p_staff uuid, p_profession hr_profession) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.professional_registration pr
      JOIN public.staff s ON s.id = pr.staff_id
     WHERE pr.staff_id = p_staff AND pr.profession = p_profession
       AND pr.verified_at IS NOT NULL AND pr.revoked_at IS NULL
       AND (pr.valid_until IS NULL OR pr.valid_until >= public.hospital_today())
       AND pr.registered_name = s.full_name)
$$;
