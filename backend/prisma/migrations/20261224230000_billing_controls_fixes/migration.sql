-- Slice 28 fixes (probe findings BL-M1, BL-M3, BL-M4, BL-P1). Each function starts from its latest definition (ip_concession_patient_part_paise, ip_concession_credit_or_settlement_waiting
-- and ip_bill_is_current: 20261224103000; billing_limit_change_guard: 20261224102000; billing_approver_role_at: 20261224105000).

-- BL-M1: on an insured admission with a final approval the patient's part is read from what is still due AFTER receipts (admission_balance_paise, which already counts the approved
-- concessions), the way the bill's insurance block and the discharge credit do: payer = min(final approval, due), patient = due - payer. A concession then never lowers the payer's part.
-- The cash path (no case) is unchanged: the amount due before receipts. NULL while the case has no final approval (BL5).
CREATE OR REPLACE FUNCTION ip_concession_patient_part_paise(p_admission uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  due bigint;
  fin bigint;
  has_case boolean;
BEGIN
  SELECT true, c.final_approved_paise INTO has_case, fin FROM public.ins_case c WHERE c.admission_id = p_admission AND c.status <> 'CANCELLED';
  IF NOT coalesce(has_case, false) THEN
    RETURN greatest(public.admission_net_before_concessions_paise(p_admission) - public.ip_concessions_approved_paise(p_admission), 0);
  END IF;
  IF fin IS NULL THEN
    RETURN NULL;
  END IF;
  due := greatest(-public.admission_balance_paise(p_admission), 0);
  RETURN due - least(fin, due);
END $$;

-- BL-M4: a credit or a settlement that waits on the live final bill blocks a concession only while the patient is still in the ward (a bill can be made again). Once the stay is
-- ended as a discharge nobody can finish or withdraw the approved "Dues accepted" credit, and BL14 allows a concession on the dues left at departure.
CREATE OR REPLACE FUNCTION ip_concession_credit_or_settlement_waiting(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.ip_end_billable(p_admission) AND (
         EXISTS (SELECT 1 FROM public.ip_bill b JOIN public.ip_discharge_credit c ON c.final_bill_id = b.id
                  WHERE b.admission_id = p_admission AND b.kind = 'FINAL' AND b.status = 'LIVE' AND c.status IN ('PENDING', 'APPROVED'))
      OR EXISTS (SELECT 1 FROM public.ip_bill b JOIN public.admission a ON a.id = b.admission_id JOIN public.receipt r ON r.encounter_id = a.encounter_id AND r.kind::text = 'SETTLEMENT'
                  WHERE b.admission_id = p_admission AND b.kind = 'FINAL' AND b.status = 'LIVE'))
$$;

-- BL-M4: a concession approved after departure lowers the dues but the departed patient's final bill cannot be made again, so it stays current: for an admission whose bill can no
-- longer be made (ip_end_billable false) a concession changes nothing about whether the bill is current (the ledger, deposits and package must still be as billed).
CREATE OR REPLACE FUNCTION ip_bill_is_current(p_bill uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT b.status = 'LIVE'
       AND NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.encounter_id = b.encounter_id
                          AND NOT EXISTS (SELECT 1 FROM public.ip_bill_line l WHERE l.bill_id = b.id AND l.charge_id = c.id))
       AND NOT EXISTS (SELECT 1 FROM public.charge_credit k WHERE k.encounter_id = b.encounter_id
                          AND NOT EXISTS (SELECT 1 FROM public.ip_bill_line l WHERE l.bill_id = b.id AND l.credit_id = k.id))
       AND coalesce((SELECT sum(r.amount_paise) FROM public.receipt r WHERE r.encounter_id = b.encounter_id AND r.kind = 'DEPOSIT'), 0) = b.deposits_paise
       AND b.admission_package_id IS NOT DISTINCT FROM (SELECT p.id FROM public.ip_admission_package p WHERE p.admission_id = b.admission_id AND p.status = 'ACTIVE')
       AND b.covered_paise = public.ip_package_covered_paise(b.admission_id)
       AND (CASE WHEN public.ip_end_billable(b.admission_id)
                 THEN public.admission_net_charges_paise(b.admission_id) = b.net_charges_paise
                      AND b.concessions_paise = public.ip_concession_applied_paise(b.admission_id)
                      AND NOT EXISTS (SELECT 1 FROM public.ip_concession q WHERE q.admission_id = b.admission_id AND q.status = 'APPROVED' AND q.decided_at > b.made_at)
                 ELSE public.admission_net_before_concessions_paise(b.admission_id) = b.net_charges_paise + b.concessions_paise END)
      FROM public.ip_bill b WHERE b.id = p_bill), false)
$$;

-- BL-M3: the limit in force at an instant is the row that was live then by the instant it was written (not by hospital date: a change ends the old row "yesterday" and starts
-- the new one today, which dated every earlier approval of the same day by the new limit). The latest row written at or before the instant; for an instant before any row existed
-- (older, back-dated data) the earliest row of the role and scope.
CREATE OR REPLACE FUNCTION billing_approver_role_at(p_user uuid, p_scope text, p_at timestamptz) RETURNS TABLE (role_code text, max_paise bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT r.code::text, l.max_paise
    FROM public.user_role ur
    JOIN public.role r ON r.id = ur.role_id
    JOIN public.role_permission rp ON rp.role_id = r.id
         AND rp.permission = CASE p_scope WHEN 'DISCOUNT' THEN 'billing.discount.approve' WHEN 'CONCESSION' THEN 'billing.concession.approve' WHEN 'WRITE_OFF' THEN 'billing.claim.close.approve' END
    JOIN public.billing_approval_limit l ON l.role_code = r.code AND l.scope = p_scope
         AND l.id = (SELECT x.id FROM public.billing_approval_limit x WHERE x.role_code = r.code AND x.scope = p_scope
                      ORDER BY (x.created_at <= p_at) DESC, CASE WHEN x.created_at <= p_at THEN x.created_at END DESC NULLS LAST, x.created_at ASC, x.id LIMIT 1)
   WHERE ur.user_id = p_user AND ur.unit_id IS NULL AND ur.created_at <= p_at AND (ur.revoked_at IS NULL OR ur.revoked_at > p_at)
   ORDER BY l.max_paise DESC NULLS FIRST, r.code
   LIMIT 1
$$;

-- BL-P1: a limit change is decided only by someone who holds billing.approval_limit.change.approve (BL6), in the database too. Withdrawal by the proposer is unaffected.
CREATE OR REPLACE FUNCTION billing_limit_change_guard() RETURNS trigger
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
    IF NEW.status IN ('APPROVED', 'REJECTED') AND NOT public.records_user_holds(uid, 'billing.approval_limit.change.approve') THEN
      RAISE EXCEPTION 'a limit change is decided by the medical superintendent' USING ERRCODE = 'HIS36';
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
