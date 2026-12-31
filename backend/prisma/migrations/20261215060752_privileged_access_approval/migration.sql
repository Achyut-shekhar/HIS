-- CreateEnum
CREATE TYPE "platform_privileged_action" AS ENUM ('GRANT_ROLE', 'RESET_PASSWORD', 'RESET_TWO_STEP');

-- AlterTable
ALTER TABLE "role" ADD COLUMN     "grant_needs_approval" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "privileged_access_request" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "action" "platform_privileged_action" NOT NULL,
    "target_user_id" UUID NOT NULL,
    "role_id" UUID,
    "unit_id" UUID,
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "privileged_access_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "privileged_access_request_target_user_id_action_idx" ON "privileged_access_request"("target_user_id", "action");

-- AddForeignKey
ALTER TABLE "privileged_access_request" ADD CONSTRAINT "privileged_access_request_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privileged_access_request" ADD CONSTRAINT "privileged_access_request_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privileged_access_request" ADD CONSTRAINT "privileged_access_request_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written: privileged access requests and role.grant_needs_approval
-- (Phase 0 slice A addendum, spec section 10). Nothing here changes what
-- Prisma models, so the drift check is unaffected.
-- =====================================================================

-- 1. A role whose grant needs a second IT administrator keeps needing it,
-- unless the owner (a migration) says otherwise. his_app may turn the flag
-- on (for the platform seed), never off.
CREATE FUNCTION role_grant_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.grant_needs_approval AND NOT NEW.grant_needs_approval
     AND NOT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'USAGE') THEN
    RAISE EXCEPTION 'only the owner (a migration) may stop a role needing approval' USING ERRCODE = 'HIS08';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION role_grant_approval_guard() FROM PUBLIC;
CREATE TRIGGER role_grant_approval_guard BEFORE UPDATE ON role
  FOR EACH ROW EXECUTE FUNCTION role_grant_approval_guard();

-- Seed the four privileged roles on databases seeded before this migration,
-- as the system user (audited).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
UPDATE role
   SET grant_needs_approval = true
 WHERE code IN ('it_admin', 'hr_manager', 'hr_executive', 'billing_head')
   AND NOT grant_needs_approval;
SELECT set_config('app.user_id', '', false);

-- 2. Privileged access requests: insert-only payload of a
-- platform.privileged_access approval_request.
ALTER TABLE privileged_access_request
  ADD CONSTRAINT privileged_access_request_shape
    CHECK ((action = 'GRANT_ROLE') = (role_id IS NOT NULL)
           AND (action = 'GRANT_ROLE' OR (unit_id IS NULL AND expires_at IS NULL))),
  ADD CONSTRAINT privileged_access_request_expiry
    CHECK (expires_at IS NULL OR expires_at > created_at);

CREATE FUNCTION privileged_access_request_frozen() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'a privileged access request cannot change once created' USING ERRCODE = 'HIS08';
END $$;
REVOKE ALL ON FUNCTION privileged_access_request_frozen() FROM PUBLIC;
CREATE TRIGGER privileged_access_request_frozen BEFORE UPDATE ON privileged_access_request
  FOR EACH ROW EXECUTE FUNCTION privileged_access_request_frozen();

-- 3. Audit and grants. Nothing is deleted; his_app reads and inserts only;
-- his_report has no access to admin approval payloads.
SELECT his_enable_audit('privileged_access_request', 'full');
GRANT SELECT, INSERT ON privileged_access_request TO his_app;
