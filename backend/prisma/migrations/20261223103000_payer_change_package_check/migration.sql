-- Slice 27: a payer change is refused while a package is attached or waiting for approval (its price is the current payer's). ip_payer_change_check is re-created from
-- its definition in 20261223101000_payer_change_guards, plus that check.
CREATE OR REPLACE FUNCTION ip_payer_change_check(p_admission uuid, p_to uuid, p_kind text, p_ref text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
  pl record;
BEGIN
  SELECT a.encounter_id, a.status::text AS status INTO adm FROM public.admission a WHERE a.id = p_admission;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a payer change is of an admission' USING ERRCODE = 'HIS35';
  END IF;
  PERFORM 1 FROM public.encounter e WHERE e.id = adm.encounter_id FOR UPDATE;
  IF adm.status NOT IN ('STARTED', 'ALLOTTED', 'IN_WARD') THEN
    RAISE EXCEPTION 'the payer changes only while the admission is not ended' USING ERRCODE = 'HIS35';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge c WHERE c.encounter_id = adm.encounter_id)
     OR EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.encounter_id = adm.encounter_id)
     OR EXISTS (SELECT 1 FROM public.ip_bill b WHERE b.admission_id = p_admission) THEN
    RAISE EXCEPTION 'the payer of an admission cannot change once a charge, a charge exception or a bill exists' USING ERRCODE = 'HIS35';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ip_admission_package p WHERE p.admission_id = p_admission AND p.status IN ('PENDING', 'ACTIVE')) THEN
    RAISE EXCEPTION 'the payer of an admission cannot change while a package is attached or waiting' USING ERRCODE = 'HIS35';
  END IF;
  SELECT p.payer_type::text AS payer_type, p.active INTO pl FROM public.price_list p WHERE p.id = p_to;
  IF NOT FOUND OR NOT pl.active OR ((p_kind = 'CASH') <> (pl.payer_type = 'CASH')) OR ((p_kind = 'PANEL') <> (p_ref IS NOT NULL)) THEN
    RAISE EXCEPTION 'the new payer is an active price list of the kind the admission says' USING ERRCODE = 'HIS35';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ip_payer_change c WHERE c.admission_id = p_admission AND c.to_price_list_id = p_to AND c.status = 'APPROVED' AND c.decided_at = now()) THEN
    RAISE EXCEPTION 'the payer of an admission changes by an approved payer change' USING ERRCODE = 'HIS35';
  END IF;
END $$;
