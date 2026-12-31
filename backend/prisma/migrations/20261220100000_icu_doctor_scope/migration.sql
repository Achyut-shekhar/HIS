-- Slice 23 (the ICU stay), the ICU doctor: ipd_doctor_may (latest definition: 20261219100000_ward_care_orders, the only one) gains a second branch.
-- A doctor of the admission is still the doctor of the encounter's department holding the permission hospital-wide. Now also a user who holds the
-- permission through a grant scoped to exactly the UNIT of the admission's CURRENT bed, when that unit's kind is ICU (the ICU and the HDU). The
-- branch follows the open bed stay, so a patient who leaves the unit's beds leaves the ICU doctor's scope at once (a transfer closes the stay).
-- Every guard that calls ipd_doctor_may (orders, round notes, medicine orders, critical values and findings, ipd_staff_may) inherits it.
-- Not a department branch: the unit branch ignores the department, and a HOSPITAL-WIDE grant never opens it (only a department's doctors
-- are doctors of a department's patients), so ipd_unit_grant counts a grant for that unit only.

-- A LIVE grant of the permission for exactly this unit (his_mlc_has_permission's checks, without the hospital-wide clause).
CREATE FUNCTION ipd_unit_grant(p_user uuid, p_permission text, p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_unit IS NOT NULL AND EXISTS (
    SELECT 1
      FROM public.app_user u
      JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
      JOIN public.role_permission rp ON rp.role_id = ur.role_id AND rp.permission = p_permission
     WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
       AND ur.unit_id = p_unit
       AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
REVOKE ALL ON FUNCTION ipd_unit_grant(uuid, text, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ipd_doctor_may(p_encounter uuid, p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT (s.department_id = e.department_id AND public.his_mlc_has_permission(u.id, p_permission, NULL))
        OR EXISTS (
          SELECT 1
            FROM public.admission a
            JOIN public.bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
            JOIN public.bed b ON b.id = st.bed_id
            JOIN public.unit un ON un.id = b.unit_id AND un.kind = 'ICU'
           WHERE a.encounter_id = e.id AND public.ipd_unit_grant(u.id, p_permission, b.unit_id))
      FROM public.encounter e
      JOIN public.app_user u ON u.id = p_user
      JOIN public.staff s ON s.id = u.staff_id
     WHERE e.id = p_encounter AND e.type = 'IPD' AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_doctor_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_doctor_may(uuid, uuid, text) TO his_app;
