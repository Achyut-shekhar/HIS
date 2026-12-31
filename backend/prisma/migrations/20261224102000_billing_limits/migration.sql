-- Slice 28 (E2): approval limits by role. billing_decider_limits(user, scope) lists the limits of the roles the user holds NOW (hospital-wide, live, the login active, the role's
-- registration current) that also hold the scope's approve permission: one row per such role that has a current limit row (max_paise NULL = no limit). No row = cannot approve.
-- The highest limit wins and NULL beats any number (the same rule as deciderLimit in shared/src/billing-control-rules.js). SECURITY DEFINER because his_app cannot read the grant tables.
CREATE FUNCTION billing_decider_limits(p_user uuid, p_scope text) RETURNS TABLE (max_paise bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT l.max_paise
    FROM public.app_user u
    JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now()) AND ur.unit_id IS NULL
    JOIN public.role r ON r.id = ur.role_id
    JOIN public.role_permission rp ON rp.role_id = ur.role_id
         AND rp.permission = CASE p_scope WHEN 'DISCOUNT' THEN 'billing.discount.approve' WHEN 'CONCESSION' THEN 'billing.concession.approve' WHEN 'WRITE_OFF' THEN 'billing.claim.close.approve' END
    JOIN public.billing_approval_limit l ON l.role_code = r.code AND l.scope = p_scope AND l.valid_from <= public.hospital_today() AND (l.valid_to IS NULL OR l.valid_to >= public.hospital_today())
   WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
     AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE
$$;
REVOKE ALL ON FUNCTION billing_decider_limits(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_decider_limits(uuid, text) TO his_app;

-- Whether the user's limit for the scope covers the amount (exactly the limit is allowed).
CREATE FUNCTION billing_decider_allows(p_user uuid, p_scope text, p_amount bigint) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.billing_decider_limits(p_user, p_scope) x WHERE x.max_paise IS NULL OR x.max_paise >= p_amount)
$$;
REVOKE ALL ON FUNCTION billing_decider_allows(uuid, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_decider_allows(uuid, text, bigint) TO his_app;

-- The seeded defaults (BL1), written as the system user before the guard below exists.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO billing_approval_limit (role_code, scope, max_paise, valid_from) VALUES
  ('billing_head', 'DISCOUNT', 500000, DATE '2026-01-01'),
  ('billing_head', 'CONCESSION', 2500000, DATE '2026-01-01'),
  ('billing_head', 'WRITE_OFF', 2500000, DATE '2026-01-01'),
  ('medical_superintendent', 'DISCOUNT', NULL, DATE '2026-01-01'),
  ('medical_superintendent', 'CONCESSION', NULL, DATE '2026-01-01'),
  ('medical_superintendent', 'WRITE_OFF', NULL, DATE '2026-01-01');
SELECT set_config('app.user_id', '', false);

-- ---- A limit change (kind billing.approval_limit_change): proposed by the billing head, decided as its approval request says (the medical superintendent, never the proposer:
-- the database refuses maker = checker on approval_request).
CREATE FUNCTION billing_limit_change_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided limit change is frozen' USING ERRCODE = 'HIS36';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the status of a limit change' USING ERRCODE = 'HIS36';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'billing.approval_limit_change' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a limit change is decided as its approval request says' USING ERRCODE = 'HIS36';
    END IF;
    NEW.decided_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new limit change is pending' USING ERRCODE = 'HIS36';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.role r WHERE r.code = NEW.role_code) THEN
    RAISE EXCEPTION 'a limit change is for a role that exists' USING ERRCODE = 'HIS36';
  END IF;
  IF NOT public.records_user_holds(uid, 'billing.approval_limit.change.propose') THEN
    RAISE EXCEPTION 'a limit change is proposed by the billing head' USING ERRCODE = 'HIS36';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_limit_change_guard() FROM PUBLIC;
CREATE TRIGGER billing_limit_change_guard BEFORE INSERT OR UPDATE ON billing_limit_change FOR EACH ROW EXECUTE FUNCTION billing_limit_change_guard();

-- ---- A limit row starts only by an approved change decided in the same transaction (dated from today) and ends only by the same, the day before; never edited otherwise.
CREATE FUNCTION billing_approval_limit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  today date := public.hospital_today();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.valid_to IS NOT NULL OR NEW.valid_to IS DISTINCT FROM today - 1
       OR (to_jsonb(NEW) - ARRAY['valid_to', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['valid_to', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a limit is never edited in place: a change ends it the day before it starts the next' USING ERRCODE = 'HIS36';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billing_limit_change c WHERE c.status = 'APPROVED' AND c.decided_at = now() AND c.role_code = OLD.role_code AND c.scope = OLD.scope) THEN
      RAISE EXCEPTION 'a limit ends only by a change approved now' USING ERRCODE = 'HIS36';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.change_id IS NULL OR NEW.valid_to IS NOT NULL OR NEW.valid_from <> today
     OR NOT EXISTS (SELECT 1 FROM public.billing_limit_change c WHERE c.id = NEW.change_id AND c.status = 'APPROVED' AND c.decided_at = now()
                       AND c.role_code = NEW.role_code AND c.scope = NEW.scope AND c.max_paise IS NOT DISTINCT FROM NEW.max_paise) THEN
    RAISE EXCEPTION 'a limit starts only by a change approved now, dated from today' USING ERRCODE = 'HIS36';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_approval_limit_guard() FROM PUBLIC;
CREATE TRIGGER billing_approval_limit_guard BEFORE INSERT OR UPDATE ON billing_approval_limit FOR EACH ROW EXECUTE FUNCTION billing_approval_limit_guard();

-- ---- The backstop of the limit (HIS36): an OPD discount moves to APPROVED only within its approver's limit, read from the approver's live grants in the approving transaction.
CREATE FUNCTION billing_discount_limit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status::text = 'APPROVED' AND OLD.status::text <> 'APPROVED' AND NOT public.billing_decider_allows(public.his_current_user_id(), 'DISCOUNT', NEW.amount_paise) THEN
    RAISE EXCEPTION 'a discount above the approver''s limit is decided by someone with a higher limit' USING ERRCODE = 'HIS36';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION billing_discount_limit_guard() FROM PUBLIC;
CREATE TRIGGER billing_discount_limit_guard BEFORE UPDATE ON billing_discount FOR EACH ROW EXECUTE FUNCTION billing_discount_limit_guard();
