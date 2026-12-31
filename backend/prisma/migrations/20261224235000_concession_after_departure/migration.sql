-- Slice 28 fix (verifier findings BLV-1, BLV-2, BLV-3). Starts from ip_concession_patient_part_paise of 20261224230000_billing_controls_fixes.
-- For a stay that can no longer be billed (a discharge, ip_end_billable false) the patient's part is the dues still owed (what the balance says after deposits), less what an APPROVED
-- "Payer will pay" credit on the live final bill fixes as the payer's part (capped at the dues). So a concession after departure is capped at the dues, and never lowers the payer's credit.
CREATE OR REPLACE FUNCTION ip_concession_patient_part_paise(p_admission uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  due bigint;
  fin bigint;
  has_case boolean;
  payer_credit bigint;
BEGIN
  SELECT true, c.final_approved_paise INTO has_case, fin FROM public.ins_case c WHERE c.admission_id = p_admission AND c.status <> 'CANCELLED';
  IF coalesce(has_case, false) AND fin IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT public.ip_end_billable(p_admission) THEN
    due := greatest(-public.admission_balance_paise(p_admission), 0);
    SELECT coalesce(sum(k.amount_paise), 0) INTO payer_credit
      FROM public.ip_discharge_credit k JOIN public.ip_bill b ON b.id = k.final_bill_id
     WHERE k.admission_id = p_admission AND b.status = 'LIVE' AND k.status = 'APPROVED' AND k.reason = 'PAYER_WILL_PAY';
    RETURN due - least(payer_credit, due);
  END IF;
  IF NOT coalesce(has_case, false) THEN
    RETURN greatest(public.admission_net_before_concessions_paise(p_admission) - public.ip_concessions_approved_paise(p_admission), 0);
  END IF;
  due := greatest(-public.admission_balance_paise(p_admission), 0);
  RETURN due - least(fin, due);
END $$;
