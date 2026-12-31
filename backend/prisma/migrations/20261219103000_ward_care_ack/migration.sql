-- Slice 19 (ward care): who may acknowledge an inpatient's critical value or finding (W3), as the screens ask it. The database guards
-- (lab_critical_entry_guard, rad_critical_entry_guard, replaced in ward_care_orders) are the backstop; this is the same rule for a staff
-- member, so the lab's and radiology's services and the doctor's card say "acknowledgeable" exactly when the guard will allow it.

-- A staff member's own login holds the permission, for the inpatient encounter's department (ipd_doctor_may, by the login).
CREATE FUNCTION ipd_staff_may(p_encounter uuid, p_staff uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(bool_or(public.ipd_doctor_may(p_encounter, u.id, p_permission)), false)
    FROM public.app_user u WHERE p_staff IS NOT NULL AND u.staff_id = p_staff
$$;
REVOKE ALL ON FUNCTION ipd_staff_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_staff_may(uuid, uuid, text) TO his_app;

-- The order item of an inpatient encounter: its orderer, the admission's consultant, or any doctor of the department holding
-- inpatient.order.place, may acknowledge its critical value or finding. false for any other encounter (their rule is the ordering doctor's).
CREATE FUNCTION ipd_may_acknowledge(p_item uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT p_staff IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.clinical_order_item i
      JOIN public.clinical_order o ON o.id = i.order_id
      JOIN public.encounter e ON e.id = i.encounter_id
     WHERE i.id = p_item AND e.type = 'IPD'
       AND (o.ordered_by_staff_id = p_staff OR e.doctor_staff_id = p_staff OR public.ipd_staff_may(e.id, p_staff, 'inpatient.order.place')))
$$;
REVOKE ALL ON FUNCTION ipd_may_acknowledge(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_may_acknowledge(uuid, uuid) TO his_app;
