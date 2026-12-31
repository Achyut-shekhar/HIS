-- =====================================================================
-- Hand-written: hardening two-step login and role grants (Phase 0 slice A
-- review). Nothing here changes what Prisma models, so the drift check is
-- unaffected. test/access-db.test.js tries every rule below.
--
-- What these rules can and cannot do. The rules that compare with the
-- acting user (his_current_user_id(), i.e. app.user_id) - HIS07 (no
-- self-grant) and the self-enrolment rules in 2 and 3 below - stop
-- application bugs. They do not stop someone who holds his_app's password:
-- his_app sets app.user_id itself (withTx), so a thief can claim to be
-- anyone, and can grant any role that is not refused for other reasons to
-- any login. The rules that do not depend on app.user_id (1: only the owner
-- turns two-step login off for a role; 2: last_step only moves forward and a
-- confirmed secret never changes; 4: a login challenge lives at most 5
-- minutes; 5: HIS09, separation of duties, which looks only at the grants)
-- hold against that too. None of them stops the owner.
-- =====================================================================

-- 1. A role that requires two-step login (D7) keeps requiring it, unless
-- the owner (a migration) says otherwise. his_app may update role rows (the
-- platform seed runs as it) and may turn the flag on, never off.
CREATE FUNCTION role_two_factor_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.requires_two_factor AND NOT NEW.requires_two_factor
     AND NOT pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'USAGE') THEN
    RAISE EXCEPTION 'only the owner (a migration) may stop a role requiring two-step login' USING ERRCODE = 'HIS08';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION role_two_factor_guard() FROM PUBLIC;
CREATE TRIGGER role_two_factor_guard BEFORE UPDATE ON role
  FOR EACH ROW EXECUTE FUNCTION role_two_factor_guard();

-- 2. A second factor (user_mfa). Only the user sets up their own: the row
-- is created, its secret replaced and its enrolment confirmed by a
-- transaction acting as that user. A confirmed secret never changes. The
-- last accepted time step only moves forward (no code is accepted twice); it
-- is cleared only with the enrolment itself, which is what IT's reset does
-- (enabled_at, last_step and pending_until back to null). An enrolment
-- confirmed once keeps its time until such a reset.
CREATE FUNCTION user_mfa_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  self boolean := NEW.user_id = public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT self THEN
      RAISE EXCEPTION 'only the user sets up their own two-step login' USING ERRCODE = 'HIS08';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.secret_enc IS DISTINCT FROM OLD.secret_enc THEN
    IF NOT self THEN
      RAISE EXCEPTION 'only the user replaces their own two-step login secret' USING ERRCODE = 'HIS08';
    END IF;
    IF OLD.enabled_at IS NOT NULL OR NEW.enabled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a confirmed two-step login secret never changes' USING ERRCODE = 'HIS08';
    END IF;
  END IF;
  IF OLD.enabled_at IS NULL AND NEW.enabled_at IS NOT NULL AND NOT self THEN
    RAISE EXCEPTION 'only the user confirms their own two-step login' USING ERRCODE = 'HIS08';
  END IF;
  IF OLD.enabled_at IS NOT NULL AND NEW.enabled_at IS NOT NULL AND NEW.enabled_at <> OLD.enabled_at THEN
    RAISE EXCEPTION 'a two-step login keeps the time it was confirmed' USING ERRCODE = 'HIS08';
  END IF;
  IF OLD.last_step IS NOT NULL AND NEW.last_step IS NULL AND NEW.enabled_at IS NOT NULL THEN
    RAISE EXCEPTION 'the last accepted step is cleared only with the enrolment (a reset)' USING ERRCODE = 'HIS08';
  END IF;
  IF NEW.last_step < OLD.last_step THEN
    RAISE EXCEPTION 'the last accepted step only moves forward' USING ERRCODE = 'HIS08';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION user_mfa_guard() FROM PUBLIC;
CREATE TRIGGER user_mfa_guard BEFORE INSERT OR UPDATE ON user_mfa
  FOR EACH ROW EXECUTE FUNCTION user_mfa_guard();

-- 3. A recovery code is made only by a transaction acting as its user
-- (enrolment and regeneration are the user's own). The rest is as before:
-- created unused, used once and never cleared, user and hash fixed.
CREATE OR REPLACE FUNCTION user_recovery_code_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'only the user gets new recovery codes for their own login' USING ERRCODE = 'HIS08';
    END IF;
    IF NEW.used_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new recovery code is unused' USING ERRCODE = 'HIS08';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.user_id, NEW.code_hash) IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.code_hash) THEN
    RAISE EXCEPTION 'a recovery code keeps its user and hash' USING ERRCODE = 'HIS08';
  END IF;
  IF OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at THEN
    RAISE EXCEPTION 'a recovery code is used once and stays used' USING ERRCODE = 'HIS08';
  END IF;
  RETURN NEW;
END $$;

-- 4. A login challenge (D10) lives 5 minutes. created_at is the database's
-- time (his_stamp); the extra minute allows for the API server's clock
-- running a little ahead of the database server's (the API sets expires_at
-- from its own clock). Every challenge the API ever made meets this, so the
-- existing rows are checked too.
ALTER TABLE login_challenge
  ADD CONSTRAINT login_challenge_short_lived CHECK (expires_at <= created_at + interval '6 minutes');

-- 5. Separation of duties (D1). No login holds, at the same time, a live
-- grant (not revoked, not expired) of a role that keeps staff records
-- (hr.staff.manage) and one of a role that gives out access
-- (platform.users.manage, platform.roles.manage), for any unit: one person
-- could otherwise invent an employee and give them a login. The admin API
-- refuses such a grant first (409 separation_of_duties), so HIS09 is a bug or
-- an attack: a 500, logged. Checked when a grant is made and when a role
-- gains one of these permissions. Both checks take one named lock first, so
-- two such changes at once are checked one after the other (the app's
-- transactions are READ COMMITTED: the second check sees the first's
-- commit). Existing rows are not checked (a database seeded by hand before
-- this rule keeps them; IT revokes one of the grants).
CREATE FUNCTION his_combines_duties(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(bool_or(rp.permission = 'hr.staff.manage'), false)
     AND coalesce(bool_or(rp.permission IN ('platform.users.manage', 'platform.roles.manage')), false)
    FROM public.user_role ur
    JOIN public.role_permission rp ON rp.role_id = ur.role_id
   WHERE ur.user_id = p_user AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
$$;
REVOKE ALL ON FUNCTION his_combines_duties(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_combines_duties(uuid) TO his_app;

CREATE FUNCTION user_role_duties_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.role_permission rp
                  WHERE rp.role_id = NEW.role_id
                    AND rp.permission IN ('hr.staff.manage', 'platform.users.manage', 'platform.roles.manage')) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('platform.duties', 0));
  IF public.his_combines_duties(NEW.user_id) THEN
    RAISE EXCEPTION 'a login cannot both keep staff records and give out access' USING ERRCODE = 'HIS09';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION user_role_duties_guard() FROM PUBLIC;
-- AFTER: the new grant is in the table the check reads.
CREATE TRIGGER user_role_duties_guard AFTER INSERT ON user_role
  FOR EACH ROW EXECUTE FUNCTION user_role_duties_guard();

CREATE FUNCTION role_permission_duties_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.permission NOT IN ('hr.staff.manage', 'platform.users.manage', 'platform.roles.manage') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('platform.duties', 0));
  IF EXISTS (SELECT 1 FROM public.user_role ur
              WHERE ur.role_id = NEW.role_id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
                AND public.his_combines_duties(ur.user_id)) THEN
    RAISE EXCEPTION 'a login holding this role would both keep staff records and give out access' USING ERRCODE = 'HIS09';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION role_permission_duties_guard() FROM PUBLIC;
CREATE TRIGGER role_permission_duties_guard AFTER INSERT OR UPDATE ON role_permission
  FOR EACH ROW EXECUTE FUNCTION role_permission_duties_guard();
