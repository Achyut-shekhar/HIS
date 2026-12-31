-- Slice 28 (E4): the monthly discounts report says, for each approval, which role's limit the approver had when they decided: billing_approver_role_at(user, scope, instant) is the
-- role they held then (granted before the instant and not revoked or expired by it, holding the scope's approve permission now) that has the highest limit for the scope in force on that
-- hospital date (no limit first); no row when they had none. SECURITY DEFINER because his_app cannot read the grant tables.
CREATE FUNCTION billing_approver_role_at(p_user uuid, p_scope text, p_at timestamptz) RETURNS TABLE (role_code text, max_paise bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT r.code::text, l.max_paise
    FROM public.user_role ur
    JOIN public.role r ON r.id = ur.role_id
    JOIN public.role_permission rp ON rp.role_id = r.id
         AND rp.permission = CASE p_scope WHEN 'DISCOUNT' THEN 'billing.discount.approve' WHEN 'CONCESSION' THEN 'billing.concession.approve' WHEN 'WRITE_OFF' THEN 'billing.claim.close.approve' END
    JOIN public.billing_approval_limit l ON l.role_code = r.code AND l.scope = p_scope
         AND l.valid_from <= (p_at AT TIME ZONE 'Asia/Kolkata')::date AND (l.valid_to IS NULL OR l.valid_to >= (p_at AT TIME ZONE 'Asia/Kolkata')::date)
   WHERE ur.user_id = p_user AND ur.unit_id IS NULL AND ur.created_at <= p_at AND (ur.revoked_at IS NULL OR ur.revoked_at > p_at)
   ORDER BY l.max_paise DESC NULLS FIRST, r.code
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION billing_approver_role_at(uuid, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_approver_role_at(uuid, text, timestamptz) TO his_app;
