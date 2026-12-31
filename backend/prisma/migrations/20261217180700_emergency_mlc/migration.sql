-- CreateEnum
CREATE TYPE "mlc_nature" AS ENUM ('ROAD_TRAFFIC', 'ASSAULT', 'BURNS', 'POISONING', 'FALL', 'HANGING', 'SEXUAL_ASSAULT', 'ANIMAL_BITE', 'OTHER');

-- CreateEnum
CREATE TYPE "mlc_intimation_mode" AS ENUM ('PHONE', 'IN_PERSON', 'WRITTEN');

-- CreateTable
CREATE TABLE "mlc_record" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "mlc_no" VARCHAR(20) NOT NULL,
    "ed_case_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mlc_record_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mlc_record_version" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "mlc_record_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "nature" "mlc_nature" NOT NULL,
    "history_as_told" VARCHAR(4000) NOT NULL,
    "injuries_noted" VARCHAR(4000) NOT NULL,
    "police_station" VARCHAR(100) NOT NULL,
    "intimated_at" TIMESTAMPTZ(6) NOT NULL,
    "intimation_mode" "mlc_intimation_mode" NOT NULL,
    "officer_name" VARCHAR(100),
    "gd_entry_no" VARCHAR(40),
    "brought_by_police" BOOLEAN NOT NULL,
    "recorded_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mlc_record_version_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mlc_record_mlc_no_key" ON "mlc_record"("mlc_no");

-- CreateIndex
CREATE UNIQUE INDEX "mlc_record_ed_case_id_key" ON "mlc_record"("ed_case_id");

-- CreateIndex
CREATE INDEX "mlc_record_unit_id_created_at_idx" ON "mlc_record"("unit_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "mlc_record_version_mlc_record_id_version_no_key" ON "mlc_record_version"("mlc_record_id", "version_no");

-- AddForeignKey
ALTER TABLE "mlc_record_version" ADD CONSTRAINT "mlc_record_version_mlc_record_id_fkey" FOREIGN KEY ("mlc_record_id") REFERENCES "mlc_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written (slice 14, E3 and E5.7): who may read or write a medico-legal record, row-level security, and the rules.
-- =====================================================================

-- 1. CHECKs: clean text of the sizes the API contract allows.
ALTER TABLE mlc_record ADD CONSTRAINT mlc_record_no_shape CHECK (mlc_no ~ '^MLC-[0-9]{4}-[0-9]{6}$');
ALTER TABLE mlc_record_version ADD CONSTRAINT mlc_version_no_positive CHECK (version_no >= 1);
ALTER TABLE mlc_record_version ADD CONSTRAINT mlc_version_text CHECK (
  his_is_clean_text(history_as_told) AND char_length(history_as_told) >= 3
  AND his_is_clean_text(injuries_noted) AND char_length(injuries_noted) >= 3
  AND his_is_clean_text(police_station) AND char_length(police_station) >= 2
  AND (officer_name IS NULL OR (his_is_clean_text(officer_name) AND char_length(officer_name) >= 2))
  AND (gd_entry_no IS NULL OR (his_is_clean_text(gd_entry_no) AND char_length(gd_entry_no) >= 1)));

-- 2. Who may read or write, from the user's LIVE grants (not from anything the request carries). SECURITY DEFINER because the
-- policies run as his_app, which cannot read the grant tables; they read app.user_id (set by withTx) and return false for no user.
-- A grant counts as the permission loader counts it: not revoked, not expired, the login active and not past its end, the role's
-- profession registration current (R10), and for a unit-scoped grant only for that unit.
CREATE FUNCTION his_mlc_has_permission(p_user uuid, p_permission text, p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.app_user u
      JOIN public.user_role ur ON ur.user_id = u.id AND ur.revoked_at IS NULL AND (ur.expires_at IS NULL OR ur.expires_at > now())
      JOIN public.role_permission rp ON rp.role_id = ur.role_id AND rp.permission = p_permission
     WHERE u.id = p_user AND u.status = 'ACTIVE' AND (u.access_ends_at IS NULL OR u.access_ends_at > now())
       AND (ur.unit_id IS NULL OR ur.unit_id = p_unit)
       AND public.his_user_may_hold_role(u.id, ur.role_id) IS TRUE)
$$;
REVOKE ALL ON FUNCTION his_mlc_has_permission(uuid, text, uuid) FROM PUBLIC;

-- May the acting user read the medico-legal records of this unit: ed.mlc.read, hospital-wide or for the unit.
CREATE FUNCTION his_mlc_can_read(p_unit uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce(public.his_mlc_has_permission(nullif(current_setting('app.user_id', true), '')::uuid, 'ed.mlc.read', p_unit), false)
$$;
REVOKE ALL ON FUNCTION his_mlc_can_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_mlc_can_read(uuid) TO his_app;

-- May the acting user write the medico-legal record of this case: the case is not handed over, the user is the doctor
-- who has it now (their staff record is the encounter's doctor) and holds ed.mlc.write for the case's unit.
CREATE FUNCTION his_mlc_can_write(p_case uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.his_mlc_has_permission(u.id, 'ed.mlc.write', c.unit_id)
      FROM public.ed_case c
      JOIN public.encounter e ON e.id = c.encounter_id
      JOIN public.app_user u ON u.id = nullif(current_setting('app.user_id', true), '')::uuid AND u.staff_id = e.doctor_staff_id
     WHERE c.id = p_case AND c.departed_at IS NULL AND e.doctor_staff_id IS NOT NULL), false)
$$;
REVOKE ALL ON FUNCTION his_mlc_can_write(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION his_mlc_can_write(uuid) TO his_app;

-- 3. Audit (field names and a hash, never values: his_audit) and privileges. Insert-only: no UPDATE, no DELETE.
SELECT his_enable_audit('mlc_record', 'full');
SELECT his_enable_audit('mlc_record_version', 'full');
REVOKE ALL ON mlc_record, mlc_record_version FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON mlc_record, mlc_record_version TO his_app;
-- No grant to his_report: not even a count of medico-legal cases leaves the app.

-- 4. Row-level security, forced on the owner too: a row is visible to his_app only to a reader of its unit or the case's
-- current doctor while the case is open; a version follows its record (the sub-select is itself filtered by the record's policy).
ALTER TABLE mlc_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE mlc_record FORCE ROW LEVEL SECURITY;
ALTER TABLE mlc_record_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE mlc_record_version FORCE ROW LEVEL SECURITY;
CREATE POLICY mlc_record_read ON mlc_record FOR SELECT TO his_app
  USING (his_mlc_can_read(unit_id) OR his_mlc_can_write(ed_case_id));
CREATE POLICY mlc_record_write ON mlc_record FOR INSERT TO his_app
  WITH CHECK (his_mlc_can_write(ed_case_id));
CREATE POLICY mlc_version_read ON mlc_record_version FOR SELECT TO his_app
  USING (EXISTS (SELECT 1 FROM mlc_record r WHERE r.id = mlc_record_id));
CREATE POLICY mlc_version_write ON mlc_record_version FOR INSERT TO his_app
  WITH CHECK (EXISTS (SELECT 1 FROM mlc_record r WHERE r.id = mlc_record_id AND his_mlc_can_write(r.ed_case_id)));

-- 5. The rules (HIS21 for a state, 42501 for no scope). Each trigger's function is named after it, pins its search_path,
-- is not SECURITY DEFINER and is callable by no one but the owner (db-guarantees).

-- A record: of an open emergency case already marked MLC (in this transaction), in the case's unit, by the case's current
-- doctor; its number is the next of the financial year's gap-free counter 'ed.mlc'; written once, never changed.
CREATE FUNCTION mlc_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  cs record;
  label text;
  counter bigint;
  d date := public.hospital_today();
  fy int;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a medico-legal record is written once' USING ERRCODE = 'HIS21';
  END IF;
  SELECT c.unit_id, c.is_mlc, c.departed_at INTO cs FROM public.ed_case c WHERE c.id = NEW.ed_case_id;
  IF NOT FOUND OR cs.unit_id <> NEW.unit_id THEN
    RAISE EXCEPTION 'a medico-legal record is of an emergency case, in its unit' USING ERRCODE = 'HIS21';
  END IF;
  IF cs.departed_at IS NOT NULL THEN
    RAISE EXCEPTION 'the emergency case has been handed over: nothing is added to it' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT cs.is_mlc THEN
    RAISE EXCEPTION 'the case is marked as medico-legal in the same transaction as its record' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT public.his_mlc_can_write(NEW.ed_case_id) THEN
    RAISE EXCEPTION 'new row violates row-level security policy for table "mlc_record"' USING ERRCODE = '42501';
  END IF;
  fy := extract(year FROM d)::int - CASE WHEN extract(month FROM d) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy % 100)::text, 2, '0') || lpad(((fy + 1) % 100)::text, 2, '0');
  SELECT n.last_value INTO counter FROM public.number_series_counter n WHERE n.series = 'ed.mlc' AND n.period = label;
  IF counter IS NULL OR NEW.mlc_no IS DISTINCT FROM 'MLC-' || label || '-' || lpad(counter::text, 6, '0') THEN
    RAISE EXCEPTION 'the medico-legal number is the next of the financial year''s counter' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mlc_record_guard() FROM PUBLIC;
CREATE TRIGGER mlc_record_guard BEFORE INSERT OR UPDATE ON mlc_record FOR EACH ROW EXECUTE FUNCTION mlc_record_guard();

-- A version: of a record the writer can see, of an open case, numbered one after the last, by the case's current doctor;
-- the time it was recorded and who recorded it are the database's.
CREATE FUNCTION mlc_record_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rec record;
  last_no int;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a version of a medico-legal record is never changed' USING ERRCODE = 'HIS21';
  END IF;
  SELECT r.ed_case_id INTO rec FROM public.mlc_record r WHERE r.id = NEW.mlc_record_id; -- filtered by the record's policy
  IF NOT FOUND THEN
    RAISE EXCEPTION 'new row violates row-level security policy for table "mlc_record_version"' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.id = rec.ed_case_id AND c.departed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'the emergency case has been handed over: nothing is added to it' USING ERRCODE = 'HIS21';
  END IF;
  IF NOT public.his_mlc_can_write(rec.ed_case_id) THEN
    RAISE EXCEPTION 'new row violates row-level security policy for table "mlc_record_version"' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(max(v.version_no), 0) INTO last_no FROM public.mlc_record_version v WHERE v.mlc_record_id = NEW.mlc_record_id;
  IF NEW.version_no <> last_no + 1 THEN
    RAISE EXCEPTION 'a version of a medico-legal record is numbered one after the last' USING ERRCODE = 'HIS21';
  END IF;
  IF NEW.intimated_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'the police are not intimated in the future' USING ERRCODE = 'HIS21';
  END IF;
  NEW.recorded_at := now();
  NEW.recorded_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mlc_record_version_guard() FROM PUBLIC;
CREATE TRIGGER mlc_record_version_guard BEFORE INSERT OR UPDATE ON mlc_record_version FOR EACH ROW EXECUTE FUNCTION mlc_record_version_guard();

-- A record has its first version, written in its transaction; a case marked MLC has its record in the same transaction.
CREATE FUNCTION mlc_record_has_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mlc_record_version v WHERE v.mlc_record_id = NEW.id AND v.version_no = 1) THEN
    RAISE EXCEPTION 'a medico-legal record is written with its first version' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION mlc_record_has_version() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER mlc_record_has_version AFTER INSERT ON mlc_record DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION mlc_record_has_version();

CREATE FUNCTION ed_case_mlc_record_exists() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mlc_record r WHERE r.ed_case_id = NEW.id) THEN
    RAISE EXCEPTION 'a case is marked as medico-legal together with its medico-legal record' USING ERRCODE = 'HIS21';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ed_case_mlc_record_exists() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ed_case_mlc_record_exists AFTER UPDATE ON ed_case DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.is_mlc AND NOT OLD.is_mlc) EXECUTE FUNCTION ed_case_mlc_record_exists();
