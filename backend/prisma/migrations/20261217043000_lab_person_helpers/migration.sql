-- Slice 11: who a user is, for the lab screens (a login's staff record: its name and id). Read only helpers.
CREATE FUNCTION his_user_staff_name(p_user uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT s.full_name FROM public.app_user u JOIN public.staff s ON s.id = u.staff_id WHERE u.id = p_user
$$;
CREATE FUNCTION his_user_staff_id(p_user uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT u.staff_id FROM public.app_user u WHERE u.id = p_user
$$;
REVOKE ALL ON FUNCTION his_user_staff_name(uuid), his_user_staff_id(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_user_staff_name(uuid), his_user_staff_id(uuid) TO his_app;
