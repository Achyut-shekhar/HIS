-- Slice 19 (ward care): where an inpatient is now, for the lab's and radiology's lists ("Inpatient: <ward>, bed <code>", W3). Read-only
-- and STABLE; it decides nothing. null for any encounter that is not an inpatient's, or whose admission has no open bed stay.
CREATE FUNCTION ipd_location(p_encounter uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object('wardName', u.name, 'bedCode', b.code)
    FROM public.encounter e
    JOIN public.admission a ON a.encounter_id = e.id
    JOIN public.bed_stay s ON s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL
    JOIN public.bed b ON b.id = s.bed_id
    JOIN public.unit u ON u.id = b.unit_id
   WHERE e.id = p_encounter AND e.type = 'IPD'
$$;
REVOKE ALL ON FUNCTION ipd_location(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_location(uuid) TO his_app;
