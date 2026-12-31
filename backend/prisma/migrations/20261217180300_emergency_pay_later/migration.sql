-- Slice 14 (emergency): "Pay later" flags for the screens of other roles. An emergency item is never held for payment (emergency_tables);
-- these say whether it is still unpaid, so the lab, radiology and pharmacy screens can show Pay later instead of blocking.
-- Read-only and STABLE; they decide nothing.
CREATE FUNCTION ed_item_pay_later(p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.encounter e ON e.id = i.encounter_id WHERE i.id = p_item AND e.type = 'EMERGENCY')
     AND EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id))
$$;
REVOKE ALL ON FUNCTION ed_item_pay_later(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ed_item_pay_later(uuid) TO his_app;
