-- Slice 24: admission_end_guard called ipd_unit_grant, which the app role may not execute (permission denied). A SECURITY DEFINER helper for a
-- grant scoped to exactly a unit, held by a serving member of staff (the same rule as ipd_unit_nurse_may, for a unit instead of an admission's open stay).
CREATE FUNCTION ipd_unit_staff_grant(p_user uuid, p_permission text, p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.ipd_unit_grant(u.id, p_permission, p_unit)
      FROM public.app_user u JOIN public.staff s ON s.id = u.staff_id
     WHERE u.id = p_user AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_unit_staff_grant(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_unit_staff_grant(uuid, text, uuid) TO his_app;

CREATE OR REPLACE FUNCTION public.admission_end_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  stay_unit uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an admission''s end record never changes' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT a.status, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF acting IS NULL OR NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id OR NEW.recorded_by_staff_id <> acting THEN
    RAISE EXCEPTION 'an end record is written by the signed-in person for an admission in the ward' USING ERRCODE = 'HIS32';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bed_stay s WHERE s.admission_id = NEW.admission_id AND s.ended_at IS NULL AND s.voided_at IS NULL) THEN
    RAISE EXCEPTION 'the stay ends before the admission does' USING ERRCODE = 'HIS32';
  END IF;
  SELECT b.unit_id INTO stay_unit FROM public.bed_stay s JOIN public.bed b ON b.id = s.bed_id
   WHERE s.admission_id = NEW.admission_id AND s.ended_at = now() AND s.voided_at IS NULL;
  IF stay_unit IS NULL OR NOT public.ipd_unit_staff_grant(uid, 'inpatient.departure.record', stay_unit) THEN
    RAISE EXCEPTION 'the departure is recorded by a nurse of the unit the patient left' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.kind <> 'DISCHARGED' OR NOT EXISTS (SELECT 1 FROM public.ip_gate_pass g WHERE g.id = NEW.gate_pass_id AND g.admission_id = NEW.admission_id
                                              AND g.status = 'VALID' AND public.ip_bill_is_current(g.final_bill_id)) THEN
    RAISE EXCEPTION 'a discharge ends the stay against the admission''s valid gate pass' USING ERRCODE = 'HIS32';
  END IF;
  NEW.ended_at := now();
  RETURN NEW;
END $function$

;
