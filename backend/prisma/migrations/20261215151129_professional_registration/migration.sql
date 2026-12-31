-- CreateEnum
CREATE TYPE "hr_profession" AS ENUM ('MEDICAL', 'NURSING', 'PHARMACY');

-- CreateEnum
CREATE TYPE "hr_registration_revoke_reason" AS ENUM ('ENTERED_IN_ERROR', 'SUSPENDED_BY_COUNCIL', 'REMOVED_FROM_REGISTER', 'OTHER');

-- AlterTable
ALTER TABLE "role" ADD COLUMN     "required_profession" "hr_profession";

-- CreateTable
CREATE TABLE "professional_registration" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "staff_id" UUID NOT NULL,
    "profession" "hr_profession" NOT NULL,
    "council" VARCHAR(200) NOT NULL,
    "registration_no" VARCHAR(40) NOT NULL,
    "registered_on" DATE,
    "valid_until" DATE,
    "verified_at" TIMESTAMPTZ(6),
    "verified_by_id" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_id" UUID,
    "revoke_reason" "hr_registration_revoke_reason",
    "revoke_note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "professional_registration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "professional_registration_staff_id_profession_idx" ON "professional_registration"("staff_id", "profession");

-- CreateIndex
CREATE INDEX "professional_registration_profession_registration_no_idx" ON "professional_registration"("profession", "registration_no");

-- AddForeignKey
ALTER TABLE "professional_registration" ADD CONSTRAINT "professional_registration_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_registration" ADD CONSTRAINT "professional_registration_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_registration" ADD CONSTRAINT "professional_registration_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written: professional registrations, verified by a second person,
-- and clinical roles that need one (Phase 0 slice B;
-- docs/specs/phase-0-professional-registration.md, section 2). Nothing here
-- changes what Prisma models, so the drift check is unaffected.
-- src/modules/hr/hr-db.test.js tries every rule below.
--
-- What these rules trust. The verifier, whoever revokes, and "not your own
-- registration" compare with his_current_user_id() (app.user_id), which
-- his_app sets per transaction (withTx): they stop application bugs, not
-- someone holding his_app's password, who can claim to be anyone (as HIS07).
-- The verifier must also have decided an APPROVED request of kind
-- hr.professional_registration for this row, and approval_request's own
-- rules (HIS04, maker != checker) hold whoever writes.
-- =====================================================================

-- 1. Shapes. What HR typed is checked by the API first (shared
-- createRegistrationRequest); these are the backstop for any other writer.
ALTER TABLE professional_registration
  -- As written on the certificate: clean text, 3 or more characters, single spaces.
  ADD CONSTRAINT professional_registration_council_clean CHECK (his_is_clean_text(council) AND char_length(council) >= 3 AND council !~ '  '),
  -- Spaces removed and upper-cased by the API; a letter or digit first (never a spreadsheet formula).
  ADD CONSTRAINT professional_registration_number_shape CHECK (registration_no ~ '^[A-Z0-9][A-Z0-9/.-]{0,39}$'),
  -- The last valid day comes after the registration date when both are known.
  ADD CONSTRAINT professional_registration_dates CHECK (valid_until IS NULL OR registered_on IS NULL OR valid_until > registered_on),
  -- Verified: when and by whom, together.
  ADD CONSTRAINT professional_registration_verified_pair CHECK ((verified_at IS NULL) = (verified_by_id IS NULL)),
  -- The plan's rule: the verifier is not the person who entered it (created_by_id
  -- is stamped by his_stamp from app.user_id, never by code).
  ADD CONSTRAINT professional_registration_maker_checker CHECK (verified_by_id <> created_by_id),
  -- Revoked: when, by whom and why, together; only a verified registration is revoked.
  ADD CONSTRAINT professional_registration_revoked_shape CHECK ((revoked_at IS NULL) = (revoked_by_id IS NULL)
                                                                AND (revoked_at IS NULL) = (revoke_reason IS NULL)),
  ADD CONSTRAINT professional_registration_revoked_when_verified CHECK (revoked_at IS NULL OR verified_at IS NOT NULL),
  -- OTHER needs a note; a note only with a revocation; clean text.
  ADD CONSTRAINT professional_registration_revoke_note CHECK ((revoke_reason IS DISTINCT FROM 'OTHER' OR revoke_note IS NOT NULL)
                                                              AND (revoke_note IS NULL OR revoked_at IS NOT NULL)
                                                              AND his_is_clean_text(revoke_note));

-- 2. The life of a registration. Runs after his_stamp (triggers fire in name
-- order), so created_by_id is already the acting user's. HIS08 is a bug or an
-- attack: a 500, logged (the API refuses each case first).
-- - INSERT: entered unverified and unrevoked, and not by the registered person.
-- - UPDATE: what was entered never changes. Verified once, from nothing: by
--   the acting user, who decided an APPROVED hr.professional_registration
--   request for this row (the engine records the decision before the kind's
--   apply runs, in the same transaction) and is not the registered person.
--   Revoked once, only when already verified (so never in the same UPDATE
--   as the verification), by the acting user, who is not the registered
--   person; after that nothing changes. The two times are the database's
--   (now(), the transaction's start), never the code's.
CREATE FUNCTION professional_registration_guard() RETURNS trigger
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
    RETURN NEW;
  END IF;

  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked registration never changes' USING ERRCODE = 'HIS08';
  END IF;
  IF (NEW.id, NEW.staff_id, NEW.profession, NEW.council, NEW.registration_no, NEW.registered_on, NEW.valid_until, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM (OLD.id, OLD.staff_id, OLD.profession, OLD.council, OLD.registration_no, OLD.registered_on, OLD.valid_until, OLD.created_at, OLD.created_by_id) THEN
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
REVOKE ALL ON FUNCTION professional_registration_guard() FROM PUBLIC;
CREATE TRIGGER professional_registration_guard BEFORE INSERT OR UPDATE ON professional_registration
  FOR EACH ROW EXECUTE FUNCTION professional_registration_guard();

-- 3. "Current" (spec R5), in one place for the database: verified, not
-- revoked, and its last valid day is today or later in hospital time (or none
-- is recorded). The app's copy is platform/authz/registrations.js; a test
-- compares the two.
CREATE FUNCTION his_staff_has_current_registration(p_staff uuid, p_profession hr_profession) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.professional_registration pr
     WHERE pr.staff_id = p_staff AND pr.profession = p_profession
       AND pr.verified_at IS NOT NULL AND pr.revoked_at IS NULL
       AND (pr.valid_until IS NULL OR pr.valid_until >= public.hospital_today()))
$$;
REVOKE ALL ON FUNCTION his_staff_has_current_registration(uuid, hr_profession) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_staff_has_current_registration(uuid, hr_profession) TO his_app;

-- Whether login p_user may be given role p_role now: always for a role that
-- needs no profession; else only with a current registration of it on the
-- login's staff record (never for a login without one). NULL for an unknown
-- role (the foreign key reports that).
CREATE FUNCTION his_user_may_hold_role(p_user uuid, p_role uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT r.required_profession IS NULL
      OR coalesce((SELECT public.his_staff_has_current_registration(u.staff_id, r.required_profession)
                     FROM public.app_user u
                    WHERE u.id = p_user AND u.staff_id IS NOT NULL), false)
    FROM public.role r
   WHERE r.id = p_role
$$;
REVOKE ALL ON FUNCTION his_user_may_hold_role(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_user_may_hold_role(uuid, uuid) TO his_app;

-- 4. A clinical role is granted only with a current registration (R9), on
-- every path that inserts a grant: the admin API (which refuses first, 409
-- registration_required), an approved platform.privileged_access grant, the
-- admin:grant console command (run as the owner, so this holds for it too),
-- and the seeds. HIS10 is a bug or an attack: a 500, logged. Grants made
-- before are not checked again: one stops counting while no current
-- registration exists (the permission loader, R10), and counts again once a
-- renewed one is verified.
CREATE FUNCTION user_role_registration_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF public.his_user_may_hold_role(NEW.user_id, NEW.role_id) IS FALSE THEN
    RAISE EXCEPTION 'a clinical role needs a current verified professional registration' USING ERRCODE = 'HIS10';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION user_role_registration_guard() FROM PUBLIC;
CREATE TRIGGER user_role_registration_guard BEFORE INSERT ON user_role
  FOR EACH ROW EXECUTE FUNCTION user_role_registration_guard();

-- 5. Which roles are clinical (R1) is the owner's decision: his_app may set
-- role.required_profession where it is null (the platform seed), never clear
-- or change it, as with grant_needs_approval and requires_two_factor.
CREATE FUNCTION role_required_profession_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.required_profession IS NOT NULL AND NEW.required_profession IS DISTINCT FROM OLD.required_profession
     AND NOT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'USAGE') THEN
    RAISE EXCEPTION 'only the owner (a migration) may clear or change the profession a role needs' USING ERRCODE = 'HIS08';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION role_required_profession_guard() FROM PUBLIC;
CREATE TRIGGER role_required_profession_guard BEFORE UPDATE ON role
  FOR EACH ROW EXECUTE FUNCTION role_required_profession_guard();

-- The two clinical roles on databases seeded before this migration, as the
-- system user (audited). Their existing grants then stop counting until a
-- registration is verified (R10); the demo seed adds the demo ones.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
UPDATE role SET required_profession = 'MEDICAL' WHERE code = 'doctor' AND required_profession IS NULL;
UPDATE role SET required_profession = 'PHARMACY' WHERE code = 'pharmacist' AND required_profession IS NULL;
SELECT set_config('app.user_id', '', false);

-- 6. Audit and grants. Every entry, verification and revocation is audited
-- (field names and a digest). Nothing is deleted. The app inserts
-- registrations and writes only the verification and revocation columns (the
-- stamp columns are written by his_stamp, which needs no grant); the column
-- grant also lets it lock a row (SELECT ... FOR UPDATE). Reports may read
-- registrations: they hold no patient data.
SELECT his_enable_audit('professional_registration', 'full');
GRANT SELECT, INSERT ON professional_registration TO his_app;
GRANT UPDATE (verified_at, verified_by_id, revoked_at, revoked_by_id, revoke_reason, revoke_note) ON professional_registration TO his_app;
GRANT SELECT ON professional_registration TO his_report;
