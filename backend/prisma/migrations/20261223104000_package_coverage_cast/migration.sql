-- Slice 27: ip_package_coverage returned numeric for the covered amount of a charge with credits (a plpgsql RETURN QUERY needs the declared bigint): cast it.
CREATE OR REPLACE FUNCTION ip_package_coverage(p_admission uuid)
RETURNS TABLE (for_charge_id uuid, by_inclusion_id uuid, covers_paise bigint, used_units bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  ap record;
  c record;
  inc record;
  used jsonb := '{}'::jsonb;
  kinds text[] := ARRAY['SERVICE', 'BED_DAYS', 'MEDICINES', 'CATEGORY'];
  classes text[] := ARRAY['GENERAL', 'SEMI_PRIVATE', 'PRIVATE', 'HDU', 'ICU'];
  k text;
  pkg_rank integer;
  c_rank integer;
  u bigint;
  room bigint;
  part bigint;
  ok boolean;
BEGIN
  SELECT p.package_version_id, v.bed_class, a.encounter_id INTO ap
    FROM public.ip_admission_package p JOIN public.billing_package_version v ON v.id = p.package_version_id JOIN public.admission a ON a.id = p.admission_id
   WHERE p.admission_id = p_admission AND p.status = 'ACTIVE';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  pkg_rank := array_position(classes, ap.bed_class);
  FOR c IN
    SELECT ch.id, ch.service_id, ch.source_type::text AS source_type, coalesce(ch.quantity, 1)::bigint AS units, s.category::text AS category,
           (SELECT bc.code::text FROM public.census_line cl JOIN public.bed_class bc ON bc.id = cl.bed_class_id
             WHERE ch.source_type::text = 'IPD_BED_DAY' AND cl.id = ch.source_id) AS bed_class,
           public.charge_payable_paise(ch.id) - coalesce((SELECT sum(k2.amount_paise) FROM public.charge_credit k2 WHERE k2.charge_id = ch.id), 0) AS net
      FROM public.charge ch LEFT JOIN public.billable_service s ON s.id = ch.service_id
     WHERE ch.encounter_id = ap.encounter_id AND ch.entry_type = 'CHARGE'
       AND NOT EXISTS (SELECT 1 FROM public.charge v WHERE v.source_type = ch.source_type AND v.source_id = ch.source_id AND v.entry_type = 'REVERSAL')
     ORDER BY ch.service_date, ch.created_at, ch.id
  LOOP
    IF c.net <= 0 THEN
      CONTINUE;
    END IF;
    c_rank := array_position(classes, c.bed_class);
    <<by_kind>>
    FOREACH k IN ARRAY kinds LOOP
      FOR inc IN SELECT i.id, i.limit_value, i.service_id, i.category FROM public.billing_package_inclusion i WHERE i.version_id = ap.package_version_id AND i.kind = k ORDER BY i.id LOOP
        ok := CASE k
                WHEN 'SERVICE' THEN c.service_id IS NOT NULL AND c.service_id = inc.service_id
                WHEN 'BED_DAYS' THEN c.source_type = 'IPD_BED_DAY' AND c_rank IS NOT NULL AND c_rank <= pkg_rank
                WHEN 'MEDICINES' THEN c.source_type IN ('PHARMACY_IP_DISPENSE_LINE', 'OT_ITEM_USE')
                ELSE c.category IS NOT NULL AND c.category = inc.category
              END;
        IF NOT coalesce(ok, false) THEN
          CONTINUE;
        END IF;
        u := coalesce((used ->> (inc.id::text))::bigint, 0);
        room := CASE WHEN inc.limit_value IS NULL THEN 9223372036854775807 ELSE inc.limit_value - u END;
        IF room <= 0 THEN
          CONTINUE;
        END IF;
        IF k IN ('SERVICE', 'BED_DAYS') THEN
          IF c.units > room THEN
            CONTINUE;
          END IF;
          used := jsonb_set(used, ARRAY[inc.id::text], to_jsonb(u + c.units), true);
          RETURN QUERY SELECT c.id, inc.id, c.net::bigint, c.units::bigint;
        ELSE
          part := least(c.net, room);
          used := jsonb_set(used, ARRAY[inc.id::text], to_jsonb(u + part), true);
          RETURN QUERY SELECT c.id, inc.id, part::bigint, part::bigint;
        END IF;
        EXIT by_kind;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
