-- Slice 25 (E2 to E7, E12): the guards of the other ways a stay ends. SQLSTATE HIS33. Each rule the services check first is checked here again.
-- The functions slice 24 wrote are re-created from their latest definitions with only this slice's change.

-- Whether the person (an app user) is the one who recorded the live end record of the admission in this very transaction: the recorder closes the
-- discharge advice and voids a valid gate pass when recording an end, even when he or she (an absconding nurse) could not otherwise.
CREATE FUNCTION ip_end_just_recorded(p_admission uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.ip_end_record r JOIN public.app_user u ON u.staff_id = r.recorded_by_staff_id
                  WHERE r.admission_id = p_admission AND r.status = 'RECORDED' AND r.recorded_at = now() AND u.id = p_user)
$$;
REVOKE ALL ON FUNCTION ip_end_just_recorded(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_end_just_recorded(uuid, uuid) TO his_app;

-- The reason written on a medicine order stopped by the end of the stay: the live end record's, else Discharged (the gate pass).
CREATE FUNCTION ip_stop_reason(p_admission uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT CASE r.kind WHEN 'LAMA' THEN 'LAMA' WHEN 'REFERRED' THEN 'Referred out' WHEN 'DEATH' THEN 'Died' WHEN 'ABSCONDED' THEN 'Absconded' END
                     FROM public.ip_end_record r WHERE r.admission_id = p_admission AND r.status = 'RECORDED'), 'Discharged')
$$;
REVOKE ALL ON FUNCTION ip_stop_reason(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_stop_reason(uuid) TO his_app;

-- The unit of the admission's last (open or ended) stay, or NULL.
CREATE FUNCTION ip_last_stay_unit(p_admission uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT b.unit_id FROM public.bed_stay s JOIN public.bed b ON b.id = s.bed_id
   WHERE s.admission_id = p_admission AND s.voided_at IS NULL ORDER BY s.started_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION ip_last_stay_unit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_last_stay_unit(uuid) TO his_app;

-- E7: medicines are returned for 72 hours after a stay ended other than by a discharge, by a nurse of the unit of the last stay.
CREATE FUNCTION ip_return_window_open(p_admission uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.admission_end e JOIN public.admission a ON a.id = e.admission_id
                  WHERE e.admission_id = p_admission AND a.status = 'ENDED' AND e.kind <> 'DISCHARGED' AND now() <= e.ended_at + interval '72 hours')
$$;
REVOKE ALL ON FUNCTION ip_return_window_open(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_return_window_open(uuid) TO his_app;
CREATE FUNCTION ip_return_nurse_may(p_admission uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.admission a WHERE a.id = p_admission AND a.status = 'IN_WARD')
              THEN public.ipd_nurse_may(p_admission, p_user, 'inpatient.medication.administer')
              WHEN public.ip_return_window_open(p_admission)
              THEN public.ipd_unit_may(public.ip_last_stay_unit(p_admission), p_user, 'inpatient.medication.administer')
              ELSE false END
$$;
REVOKE ALL ON FUNCTION ip_return_nurse_may(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ip_return_nurse_may(uuid, uuid) TO his_app;

-- ---- The end record
CREATE FUNCTION ip_end_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  adm record;
  perm text;
  ok boolean;
  bal bigint;
  free_cols text[] := ARRAY['status', 'version', 'ended_at', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'voided_at', 'voided_by_staff_id',
                            'void_reason', 'void_approval_request_id', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'an end record is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT a.status, a.patient_id, a.encounter_id, a.ward_arrived_at, a.payer_kind INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.status <> 'IN_WARD' OR adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a stay ends in one of these ways only for a patient in the ward' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.recorded_by_staff_id <> acting THEN
      RAISE EXCEPTION 'an end record is written by the signed-in person' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.kind = 'ABSCONDED' THEN
      ok := public.ipd_nurse_may(NEW.admission_id, uid, 'inpatient.abscond.record');
    ELSE
      perm := CASE NEW.kind WHEN 'LAMA' THEN 'inpatient.lama.record' WHEN 'REFERRED' THEN 'inpatient.referral_out.record' ELSE 'inpatient.death.record' END;
      ok := public.ipd_doctor_may(adm.encounter_id, uid, perm);
    END IF;
    IF NOT coalesce(ok, false) THEN
      RAISE EXCEPTION 'this end is recorded by a doctor of the patient (an absconding by the nurse of the ward)' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.status <> 'RECORDED' OR NEW.version <> 0 OR NEW.ended_at IS NOT NULL OR NEW.withdrawn_at IS NOT NULL OR NEW.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new end record is RECORDED, version 0' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.event_at > now() + interval '2 minutes' OR NEW.event_at < adm.ward_arrived_at THEN
      RAISE EXCEPTION 'the time of the event is not in the future and not before the patient reached the ward' USING ERRCODE = 'HIS33';
    END IF;
    bal := public.admission_balance_paise(NEW.admission_id);
    NEW.balance_paise := bal;
    NEW.dues_status := CASE WHEN adm.payer_kind = 'PANEL' THEN 'PANEL' WHEN bal >= 0 THEN 'SETTLED' ELSE 'OUTSTANDING' END;
    NEW.recorded_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE: only a RECORDED record moves, to ENDED, WITHDRAWN or VOIDED.
  IF (to_jsonb(NEW) - free_cols) IS DISTINCT FROM (to_jsonb(OLD) - free_cols) THEN
    RAISE EXCEPTION 'what an end record says never changes' USING ERRCODE = 'HIS33';
  END IF;
  IF OLD.status <> 'RECORDED' OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'only a recorded end changes, and each change moves its version by one' USING ERRCODE = 'HIS33';
  END IF;
  SELECT a.status, a.encounter_id INTO adm FROM public.admission a WHERE a.id = OLD.admission_id;
  IF NEW.status = 'ENDED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.admission_end e WHERE e.admission_id = OLD.admission_id AND e.end_record_id = OLD.id AND e.ended_at = now())
       OR (to_jsonb(NEW) - ARRAY['status', 'version', 'ended_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'ended_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'an end is marked ended in the transaction that ends the stay' USING ERRCODE = 'HIS33';
    END IF;
    NEW.ended_at := now();
  ELSIF NEW.status = 'WITHDRAWN' THEN
    IF adm.status <> 'IN_WARD' OR NEW.withdrawn_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a LAMA or a referral is withdrawn by the signed-in doctor while the patient is in the ward' USING ERRCODE = 'HIS33';
    END IF;
    perm := CASE OLD.kind WHEN 'LAMA' THEN 'inpatient.lama.record' WHEN 'REFERRED' THEN 'inpatient.referral_out.record' END;
    IF perm IS NULL OR NOT public.ipd_doctor_may(adm.encounter_id, uid, perm) THEN
      RAISE EXCEPTION 'a LAMA or a referral is withdrawn by a doctor of the patient' USING ERRCODE = 'HIS33';
    END IF;
    NEW.withdrawn_at := now();
  ELSIF NEW.status = 'VOIDED' THEN
    IF OLD.kind <> 'DEATH' OR adm.status <> 'IN_WARD' OR NEW.voided_by_staff_id IS DISTINCT FROM acting THEN
      RAISE EXCEPTION 'a death is voided, before the body leaves the ward, by the person who decided the approval' USING ERRCODE = 'HIS33';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r WHERE r.id = NEW.void_approval_request_id AND r.kind = 'inpatient.death_void'
                    AND r.subject_id = OLD.id AND r.status = 'APPROVED') THEN
      RAISE EXCEPTION 'a death is voided on an approved request' USING ERRCODE = 'HIS33';
    END IF;
    NEW.voided_at := now();
  ELSE
    RAISE EXCEPTION 'this change of an end record is not allowed' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_end_record_guard() FROM PUBLIC;
CREATE TRIGGER ip_end_record_guard BEFORE INSERT OR UPDATE ON ip_end_record FOR EACH ROW EXECUTE FUNCTION ip_end_record_guard();

-- An end record is ENDED exactly when the admission has ended with it (checked at commit, from both tables).
CREATE FUNCTION ip_end_record_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rid uuid := CASE TG_TABLE_NAME WHEN 'ip_end_record' THEN (to_jsonb(NEW) ->> 'id')::uuid ELSE (to_jsonb(NEW) ->> 'end_record_id')::uuid END;
  r record;
  ended boolean;
BEGIN
  IF rid IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT x.status, x.admission_id INTO r FROM public.ip_end_record x WHERE x.id = rid;
  SELECT EXISTS (SELECT 1 FROM public.admission_end e JOIN public.admission a ON a.id = e.admission_id WHERE e.end_record_id = rid AND a.status = 'ENDED') INTO ended;
  IF ended <> (r.status = 'ENDED') THEN
    RAISE EXCEPTION 'an end record is ended exactly when its admission has ended with it' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ip_end_record_consistent() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER ip_end_record_consistent AFTER INSERT OR UPDATE ON ip_end_record DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_end_record_consistent();
CREATE CONSTRAINT TRIGGER ip_end_record_consistent AFTER INSERT ON admission_end DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ip_end_record_consistent();

-- ---- The detail of each kind
CREATE FUNCTION ip_end_detail_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  er record;
  dob date;
  on_day date;
  years integer;
  want text := CASE TG_TABLE_NAME WHEN 'ip_lama_detail' THEN 'LAMA' WHEN 'ip_referral_detail' THEN 'REFERRED' ELSE 'ABSCONDED' END;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'the detail of an end record is written by a signed-in member of staff' USING ERRCODE = 'HIS33';
  END IF;
  SELECT r.kind, r.status, r.recorded_by_staff_id, r.recorded_at, r.event_at, r.admission_id, r.patient_id INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME <> 'ip_abscond_detail' OR OLD.acknowledged_at IS NOT NULL
       OR (to_jsonb(NEW) - ARRAY['acknowledged_at', 'acknowledged_by_staff_id', 'acknowledge_note', 'updated_at', 'updated_by_id'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['acknowledged_at', 'acknowledged_by_staff_id', 'acknowledge_note', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'the detail of an end record never changes, but for the acknowledgement of an absconding, once' USING ERRCODE = 'HIS33';
    END IF;
    IF er.status <> 'ENDED' OR NEW.acknowledged_by_staff_id IS DISTINCT FROM acting OR NOT public.ipd_pharmacist_may(uid, 'inpatient.abscond.acknowledge') THEN
      RAISE EXCEPTION 'an absconding is acknowledged once, by the medical superintendent' USING ERRCODE = 'HIS33';
    END IF;
    NEW.acknowledged_at := now();
    RETURN NEW;
  END IF;
  IF NOT FOUND OR er.kind <> want OR er.status <> 'RECORDED' OR er.recorded_at <> now() OR er.recorded_by_staff_id <> acting THEN
    RAISE EXCEPTION 'the detail is written with its end record, by the person who recorded it' USING ERRCODE = 'HIS33';
  END IF;
  IF TG_TABLE_NAME = 'ip_lama_detail' THEN
    IF NEW.witness_staff_id = er.recorded_by_staff_id THEN
      RAISE EXCEPTION 'the witness of a LAMA form is not the person who records it' USING ERRCODE = 'HIS33';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.witness_staff_id AND s.status IN ('ACTIVE', 'NOTICE'))
       OR NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.counselled_by_staff_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN
      RAISE EXCEPTION 'the witness and the counsellor are serving staff' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.form_signed_at IS DISTINCT FROM er.event_at THEN
      RAISE EXCEPTION 'the time a LAMA form was signed is the record''s event time' USING ERRCODE = 'HIS33';
    END IF;
    SELECT p.birth_date INTO dob FROM public.patient p WHERE p.id = er.patient_id;
    on_day := (NEW.form_signed_at AT TIME ZONE 'Asia/Kolkata')::date;
    years := CASE WHEN dob > on_day THEN 0 ELSE extract(year FROM age(on_day, dob))::integer END;
    NEW.patient_age_years := years;
  ELSIF TG_TABLE_NAME = 'ip_abscond_detail' THEN
    IF NEW.noticed_at IS DISTINCT FROM er.event_at OR NEW.ms_informed_at > now() + interval '2 minutes' OR NEW.relative_informed_at > now() + interval '2 minutes' THEN
      RAISE EXCEPTION 'the time it was noticed is the record''s event time, and no time is in the future' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.acknowledged_at IS NOT NULL THEN
      RAISE EXCEPTION 'an absconding is acknowledged afterwards' USING ERRCODE = 'HIS33';
    END IF;
  ELSIF NEW.acceptance_confirmed_at > now() + interval '2 minutes' THEN
    RAISE EXCEPTION 'the acceptance was not confirmed in the future' USING ERRCODE = 'HIS33';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ip_end_detail_guard() FROM PUBLIC;
CREATE TRIGGER ip_lama_detail_guard BEFORE INSERT OR UPDATE ON ip_lama_detail FOR EACH ROW EXECUTE FUNCTION ip_end_detail_guard();
CREATE TRIGGER ip_referral_detail_guard BEFORE INSERT OR UPDATE ON ip_referral_detail FOR EACH ROW EXECUTE FUNCTION ip_end_detail_guard();
CREATE TRIGGER ip_abscond_detail_guard BEFORE INSERT OR UPDATE ON ip_abscond_detail FOR EACH ROW EXECUTE FUNCTION ip_end_detail_guard();

-- ---- The departure choke point: ip_departure_may (stay end, medicine stop, diet supersede, order cancel) now also covers the end records (E2).
CREATE OR REPLACE FUNCTION public.ip_departure_may(p_admission uuid, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT
    -- a discharge: the nurse of the open stay's unit, against a valid gate pass whose bill is current
    (public.ipd_unit_nurse_may(p_admission, p_user, 'inpatient.departure.record')
       AND EXISTS (SELECT 1 FROM public.admission a JOIN public.ip_gate_pass g ON g.admission_id = a.id
                    WHERE a.id = p_admission AND a.status = 'IN_WARD' AND g.status = 'VALID' AND public.ip_bill_is_current(g.final_bill_id)))
    -- a LAMA or a referral waiting to leave: the same nurse
    OR (public.ipd_unit_nurse_may(p_admission, p_user, 'inpatient.departure.record')
       AND EXISTS (SELECT 1 FROM public.admission a JOIN public.ip_end_record r ON r.admission_id = a.id
                    WHERE a.id = p_admission AND a.status = 'IN_WARD' AND r.status = 'RECORDED' AND r.kind IN ('LAMA', 'REFERRED')))
    -- an absconding: the nurse of the ward (or the nursing superintendent) who records it
    OR (public.ipd_nurse_may(p_admission, p_user, 'inpatient.abscond.record')
       AND EXISTS (SELECT 1 FROM public.admission a JOIN public.ip_end_record r ON r.admission_id = a.id
                    WHERE a.id = p_admission AND a.status = 'IN_WARD' AND r.status = 'RECORDED' AND r.kind = 'ABSCONDED'))
    -- a death: the body leaves the ward (the nurse), and the recording doctor ends the orders
    OR (public.ipd_nurse_may(p_admission, p_user, 'inpatient.body.release')
       AND EXISTS (SELECT 1 FROM public.admission a JOIN public.ip_end_record r ON r.admission_id = a.id
                    WHERE a.id = p_admission AND a.status = 'IN_WARD' AND r.status = 'RECORDED' AND r.kind = 'DEATH'))
    OR (EXISTS (SELECT 1 FROM public.admission a JOIN public.ip_end_record r ON r.admission_id = a.id
                 WHERE a.id = p_admission AND a.status = 'IN_WARD' AND r.status = 'RECORDED' AND r.kind = 'DEATH'
                   AND public.ipd_doctor_may(a.encounter_id, p_user, 'inpatient.death.record')))
$function$;

-- ---- The end of the stay: admission_end_guard for every kind.
CREATE OR REPLACE FUNCTION public.admission_end_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  er record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  stay_unit uuid;
  perm text;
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
  IF stay_unit IS NULL THEN
    RAISE EXCEPTION 'an admission ends in the transaction that ends its stay' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.kind = 'DISCHARGED' THEN
    IF NOT public.ipd_unit_staff_grant(uid, 'inpatient.departure.record', stay_unit) THEN
      RAISE EXCEPTION 'the departure is recorded by a nurse of the unit the patient left' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.end_record_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.ip_gate_pass g WHERE g.id = NEW.gate_pass_id AND g.admission_id = NEW.admission_id
                                                      AND g.status = 'VALID' AND public.ip_bill_is_current(g.final_bill_id)) THEN
      RAISE EXCEPTION 'a discharge ends the stay against the admission''s valid gate pass' USING ERRCODE = 'HIS32';
    END IF;
  ELSE
    SELECT r.kind, r.status, r.admission_id, r.recorded_by_staff_id INTO er FROM public.ip_end_record r WHERE r.id = NEW.end_record_id;
    IF NOT FOUND OR NEW.gate_pass_id IS NOT NULL OR er.admission_id <> NEW.admission_id OR er.kind <> NEW.kind::text OR er.status <> 'RECORDED' THEN
      RAISE EXCEPTION 'this way of ending a stay ends it against its own recorded end' USING ERRCODE = 'HIS33';
    END IF;
    IF NEW.kind IN ('LAMA', 'REFERRED') THEN
      IF NOT public.ipd_unit_staff_grant(uid, 'inpatient.departure.record', stay_unit) THEN
        RAISE EXCEPTION 'the departure is recorded by a nurse of the unit the patient left' USING ERRCODE = 'HIS33';
      END IF;
      IF NEW.kind = 'REFERRED' AND NOT EXISTS (SELECT 1 FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id AND v.status = 'SIGNED'
                                                 AND v.version_no = (SELECT max(x.version_no) FROM public.ip_discharge_summary_version x WHERE x.admission_id = NEW.admission_id)) THEN
        RAISE EXCEPTION 'a referral leaves with its signed referral summary (referral_summary_unsigned)' USING ERRCODE = 'HIS33';
      END IF;
    ELSIF NEW.kind = 'ABSCONDED' THEN
      IF er.recorded_by_staff_id <> acting OR NOT public.ipd_unit_may(stay_unit, uid, 'inpatient.abscond.record') THEN
        RAISE EXCEPTION 'an absconding ends the stay as the nurse who records it' USING ERRCODE = 'HIS33';
      END IF;
    ELSE
      IF NOT public.ipd_unit_may(stay_unit, uid, 'inpatient.body.release') THEN
        RAISE EXCEPTION 'the body leaves the ward by a nurse of the ward' USING ERRCODE = 'HIS33';
      END IF;
    END IF;
  END IF;
  NEW.ended_at := now();
  RETURN NEW;
END $function$;

-- ip_med_order_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.ip_med_order_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  it record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  newest integer;
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'medicine orders are for a patient who is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a medicine order is written by a signed-in member of staff' USING ERRCODE = 'HIS28';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'verified_by_staff_id', 'verified_at', 'second_checked_by_staff_id', 'second_checked_at', 'rejected_by_staff_id', 'rejected_at',
                               'rejection_reason', 'stopped_by_staff_id', 'stopped_at', 'stop_reason', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status', 'verified_by_staff_id', 'verified_at', 'second_checked_by_staff_id', 'second_checked_at', 'rejected_by_staff_id', 'rejected_at',
                               'rejection_reason', 'stopped_by_staff_id', 'stopped_at', 'stop_reason', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a signed medicine order never changes: it is verified, rejected or stopped' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of an order moves its version by one' USING ERRCODE = 'HIS28';
    END IF;
    -- The columns of a step the move does not make stay as they were (the move sets the person and the time itself).
    IF NEW.status IN ('VERIFIED', 'AWAITING_SECOND_CHECK') AND OLD.status = 'PENDING_VERIFY' THEN
      IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.medication.verify') THEN
        RAISE EXCEPTION 'only a pharmacist verifies a medicine order' USING ERRCODE = 'HIS28';
      END IF;
      IF (NEW.status = 'AWAITING_SECOND_CHECK') <> OLD.high_alert THEN
        RAISE EXCEPTION 'a high-alert order waits for a second check; any other is verified at once' USING ERRCODE = 'HIS28';
      END IF;
      IF (NEW.rejected_by_staff_id, NEW.stopped_by_staff_id, NEW.second_checked_by_staff_id) IS DISTINCT FROM (NULL::uuid, NULL::uuid, NULL::uuid) THEN
        RAISE EXCEPTION 'verifying an order changes only its verification' USING ERRCODE = 'HIS28';
      END IF;
      NEW.verified_by_staff_id := acting;
      NEW.verified_at := now();
    ELSIF NEW.status = 'VERIFIED' AND OLD.status = 'AWAITING_SECOND_CHECK' THEN
      IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.medication.verify') THEN
        RAISE EXCEPTION 'only a pharmacist checks a high-alert order a second time' USING ERRCODE = 'HIS28';
      END IF;
      IF acting = OLD.verified_by_staff_id THEN
        RAISE EXCEPTION 'the second check of a high-alert order is by a different pharmacist' USING ERRCODE = 'HIS28';
      END IF;
      IF NEW.verified_by_staff_id IS DISTINCT FROM OLD.verified_by_staff_id OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
        RAISE EXCEPTION 'the first verification never changes' USING ERRCODE = 'HIS28';
      END IF;
      NEW.second_checked_by_staff_id := acting;
      NEW.second_checked_at := now();
    ELSIF NEW.status = 'REJECTED' AND OLD.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK') THEN
      IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.medication.verify') THEN
        RAISE EXCEPTION 'only a pharmacist rejects a medicine order' USING ERRCODE = 'HIS28';
      END IF;
      IF NEW.verified_by_staff_id IS DISTINCT FROM OLD.verified_by_staff_id OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
        RAISE EXCEPTION 'rejecting an order changes only its rejection' USING ERRCODE = 'HIS28';
      END IF;
      NEW.rejected_by_staff_id := acting;
      NEW.rejected_at := now();
    ELSIF NEW.status = 'STOPPED' AND OLD.status IN ('PENDING_VERIFY', 'AWAITING_SECOND_CHECK', 'VERIFIED') THEN
      IF NOT (public.ipd_doctor_may(NEW.encounter_id, uid, 'inpatient.medication.order')
              OR (NEW.stop_reason = public.ip_stop_reason(NEW.admission_id) AND public.ip_departure_may(NEW.admission_id, uid))) THEN
        RAISE EXCEPTION 'only a doctor of the admission''s department stops a medicine order (or the departure, with the reason Discharged)' USING ERRCODE = 'HIS28';
      END IF;
      IF (NEW.verified_by_staff_id, NEW.verified_at, NEW.second_checked_by_staff_id, NEW.second_checked_at, NEW.rejected_by_staff_id)
         IS DISTINCT FROM (OLD.verified_by_staff_id, OLD.verified_at, OLD.second_checked_by_staff_id, OLD.second_checked_at, OLD.rejected_by_staff_id) THEN
        RAISE EXCEPTION 'stopping an order changes only its stop' USING ERRCODE = 'HIS28';
      END IF;
      NEW.stopped_by_staff_id := acting;
      NEW.stopped_at := now();
    ELSE
      RAISE EXCEPTION 'that move of a medicine order is not allowed (%  to %)', OLD.status, NEW.status USING ERRCODE = 'HIS28';
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT: a doctor of the admission's department writes a new, unverified order.
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a medicine order is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.ordered_by_staff_id <> acting OR NOT public.ipd_doctor_may(NEW.encounter_id, uid, 'inpatient.medication.order') THEN
    RAISE EXCEPTION 'a medicine order is written by a doctor of the admission''s department' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
    RAISE EXCEPTION 'a medicine order needs the allergy list reviewed in this admission' USING ERRCODE = 'HIS28';
  END IF;
  SELECT i.generic_id, i.dose_unit, g.high_alert INTO it
    FROM public.drug_item i JOIN public.drug_generic g ON g.id = i.generic_id
   WHERE i.id = NEW.item_id AND i.active AND i.in_formulary AND g.active;
  IF NOT FOUND OR it.generic_id <> NEW.generic_id OR it.dose_unit <> NEW.dose_unit OR it.high_alert <> NEW.high_alert THEN
    RAISE EXCEPTION 'a medicine order is for an active formulary drug, in its own dose unit, with its generic''s high-alert flag' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.status <> 'PENDING_VERIFY' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new medicine order waits for verification' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.start_at < now() - interval '16 minutes' OR NEW.start_at > now() + interval '24 hours 1 minute' THEN
    RAISE EXCEPTION 'an order starts from 15 minutes ago to 24 hours ahead' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.stop_at IS NOT NULL AND NEW.stop_at <> NEW.start_at + NEW.days * interval '24 hours' THEN
    RAISE EXCEPTION 'an order stops its days after it starts' USING ERRCODE = 'HIS28';
  END IF;
  SELECT max(s.version) INTO newest FROM public.drug_interaction_set s;
  IF NOT EXISTS (SELECT 1 FROM public.drug_interaction_set s WHERE s.id = NEW.interaction_set_id AND s.version = newest) THEN
    RAISE EXCEPTION 'an order is checked against the newest interaction list' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.replaces_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.ip_med_order o WHERE o.id = NEW.replaces_order_id AND o.admission_id = NEW.admission_id AND o.status = 'STOPPED') THEN
    RAISE EXCEPTION 'a changed order replaces a stopped order of the same admission' USING ERRCODE = 'HIS28';
  END IF;
  NEW.ordered_at := now();
  RETURN NEW;
END $function$;

-- ip_gate_pass_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.ip_gate_pass_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  bill record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  fy_start integer;
  label text;
  issued bigint;
  balance bigint;
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a gate pass is written by a signed-in member of staff' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - (ARRAY['status', 'used_at', 'used_by_staff_id', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'used_at', 'used_by_staff_id', 'version'] || keep)) THEN
      RAISE EXCEPTION 'a gate pass changes only by being voided or used' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 OR OLD.status <> 'VALID' THEN
      RAISE EXCEPTION 'only a valid gate pass changes, and each change moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'VOID' THEN
      IF (public.ip_bill_is_current(OLD.final_bill_id) AND NOT EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.admission_id = OLD.admission_id AND r.status = 'RECORDED' AND r.recorded_at = now())) OR NEW.used_at IS NOT NULL THEN
        RAISE EXCEPTION 'a gate pass is voided only when its final bill is no longer current' USING ERRCODE = 'HIS32';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.status = 'USED' THEN
      IF NOT EXISTS (SELECT 1 FROM public.admission a JOIN public.admission_end e ON e.admission_id = a.id
                      WHERE a.id = OLD.admission_id AND a.status = 'ENDED' AND e.gate_pass_id = OLD.id AND e.recorded_by_staff_id = acting)
         OR NEW.used_by_staff_id IS DISTINCT FROM acting THEN
        RAISE EXCEPTION 'a gate pass is used by the departure that ended the stay' USING ERRCODE = 'HIS32';
      END IF;
      NEW.used_at := now();
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a gate pass is voided or used, nothing else' USING ERRCODE = 'HIS32';
  END IF;

  SELECT a.status, a.patient_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'a gate pass is issued only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id OR NEW.issued_by_staff_id <> acting OR NEW.status <> 'VALID' OR NEW.version <> 0 OR NEW.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'a gate pass is issued valid, by the signed-in person, for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NOT public.ipd_pharmacist_may(uid, 'inpatient.gate_pass.issue') THEN
    RAISE EXCEPTION 'a gate pass is issued by the cashier' USING ERRCODE = 'HIS32';
  END IF;
  SELECT b.id INTO bill FROM public.ip_bill b
   WHERE b.id = NEW.final_bill_id AND b.admission_id = NEW.admission_id AND b.kind = 'FINAL' AND b.status = 'LIVE' AND public.ip_bill_is_current(b.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a gate pass is for the admission''s live final bill while it is current' USING ERRCODE = 'HIS32';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ip_discharge_advice d WHERE d.admission_id = NEW.admission_id AND d.status = 'LIVE')
     OR NOT EXISTS (SELECT 1 FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id AND v.status = 'SIGNED'
                      AND v.version_no = (SELECT max(x.version_no) FROM public.ip_discharge_summary_version x WHERE x.admission_id = NEW.admission_id))
     OR (SELECT count(DISTINCT c.kind) FROM public.ip_discharge_clearance c WHERE c.admission_id = NEW.admission_id AND c.undone_at IS NULL) <> 2 THEN
    RAISE EXCEPTION 'a gate pass needs a live discharge advice, a signed summary and both clearances' USING ERRCODE = 'HIS32';
  END IF;
  balance := public.admission_balance_paise(NEW.admission_id);
  IF balance < 0 AND NOT EXISTS (SELECT 1 FROM public.ip_discharge_credit c WHERE c.final_bill_id = NEW.final_bill_id AND c.status = 'APPROVED') THEN
    RAISE EXCEPTION 'a gate pass needs the account settled or an approved discharge credit' USING ERRCODE = 'HIS32';
  END IF;
  IF balance > 0 AND NOT EXISTS (SELECT 1 FROM public.billing_refund f WHERE f.final_bill_id = NEW.final_bill_id AND f.status NOT IN ('REJECTED', 'WITHDRAWN')) THEN
    RAISE EXCEPTION 'a gate pass needs a refund request for the deposit left over' USING ERRCODE = 'HIS32';
  END IF;
  fy_start := extract(year FROM public.hospital_today())::integer - CASE WHEN extract(month FROM public.hospital_today()) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
  SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'inpatient.gate_pass' AND c.period = label;
  IF issued IS NULL OR NEW.number <> 'GP-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END) THEN
    RAISE EXCEPTION 'a gate pass number is the one its year''s counter handed out' USING ERRCODE = 'HIS32';
  END IF;
  NEW.issued_at := now();
  RETURN NEW;
END $function$;

-- ip_discharge_advice_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.ip_discharge_advice_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
  last_change jsonb;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'discharge is advised only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT (public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.discharge.advise') OR (TG_OP = 'UPDATE' AND NEW.status = 'WITHDRAWN' AND public.ip_end_just_recorded(NEW.admission_id, uid))) THEN
    RAISE EXCEPTION 'discharge is advised by a doctor of the patient' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'LIVE' THEN
      RAISE EXCEPTION 'a withdrawn discharge advice is frozen' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a discharge advice moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'LIVE' THEN
      IF (to_jsonb(NEW) - (ARRAY['expected_departure_at', 'changes', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['expected_departure_at', 'changes', 'version'] || keep)) THEN
        RAISE EXCEPTION 'a change of the expected departure changes only that' USING ERRCODE = 'HIS32';
      END IF;
      IF NEW.expected_departure_at < now() - interval '6 minutes' OR NEW.expected_departure_at > now() + interval '7 days 1 minute' THEN
        RAISE EXCEPTION 'the expected departure is not more than 5 minutes back nor 7 days ahead' USING ERRCODE = 'HIS32';
      END IF;
      IF NEW.expected_departure_at = OLD.expected_departure_at
         OR jsonb_array_length(NEW.changes) <> jsonb_array_length(OLD.changes) + 1
         OR left(NEW.changes::text, length(OLD.changes::text) - 1) IS DISTINCT FROM left(OLD.changes::text, length(OLD.changes::text) - 1) THEN
        RAISE EXCEPTION 'a changed expected departure is kept on the advice, once, with its old time' USING ERRCODE = 'HIS32';
      END IF;
      last_change := NEW.changes -> (jsonb_array_length(NEW.changes) - 1);
      IF last_change ->> 'byStaffId' IS DISTINCT FROM acting::text
         OR (last_change ->> 'previousExpectedDepartureAt')::timestamptz IS DISTINCT FROM OLD.expected_departure_at
         OR (last_change ->> 'at')::timestamptz NOT BETWEEN now() - interval '1 minute' AND now() + interval '1 minute' THEN
        RAISE EXCEPTION 'a change of the expected departure is recorded by the signed-in person with the old time' USING ERRCODE = 'HIS32';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.status = 'WITHDRAWN' THEN
      IF (to_jsonb(NEW) - (ARRAY['status', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'version'] || keep))
         IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'withdrawn_at', 'withdrawn_by_staff_id', 'withdraw_reason', 'version'] || keep)) THEN
        RAISE EXCEPTION 'a withdrawal changes only the withdrawal' USING ERRCODE = 'HIS32';
      END IF;
      IF NEW.withdrawn_by_staff_id <> acting THEN
        RAISE EXCEPTION 'a withdrawal is recorded by the signed-in person' USING ERRCODE = 'HIS32';
      END IF;
      IF public.ip_gate_pass_issued(NEW.admission_id) THEN
        RAISE EXCEPTION 'discharge advice cannot be withdrawn once the gate pass is issued' USING ERRCODE = 'HIS32';
      END IF;
      NEW.withdrawn_at := now();
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a discharge advice is changed or withdrawn, nothing else' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a discharge advice is for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.advised_by_staff_id <> acting OR NEW.status <> 'LIVE' OR NEW.version <> 0 OR NEW.changes <> '[]'::jsonb THEN
    RAISE EXCEPTION 'a discharge advice is given, live, by the signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.expected_departure_at < now() - interval '6 minutes' OR NEW.expected_departure_at > now() + interval '7 days 1 minute' THEN
    RAISE EXCEPTION 'the expected departure is not more than 5 minutes back nor 7 days ahead' USING ERRCODE = 'HIS32';
  END IF;
  NEW.advice_at := now();
  RETURN NEW;
END $function$;

-- ip_discharge_summary_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.ip_discharge_summary_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  adm record;
  acting uuid;
  uid uuid := public.his_current_user_id();
  keep text[] := ARRAY['updated_at', 'updated_by_id'];
  latest record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'SIGNED' THEN
    RAISE EXCEPTION 'a signed discharge summary version is frozen: amend it as a new version' USING ERRCODE = 'HIS32';
  END IF;
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'the discharge summary is written only while the patient is in the ward' USING ERRCODE = 'HIS32';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'the discharge summary is written by a signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'each change of a summary version moves its version by one' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.status = 'DRAFT' THEN
      IF NOT public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.discharge.summary.write') THEN
        RAISE EXCEPTION 'the discharge summary is drafted by a doctor of the patient' USING ERRCODE = 'HIS32';
      END IF;
      IF (to_jsonb(NEW) - (ARRAY['sections', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['sections', 'version'] || keep)) THEN
        RAISE EXCEPTION 'saving a draft changes only its sections' USING ERRCODE = 'HIS32';
      END IF;
      RETURN NEW;
    END IF;
    IF (to_jsonb(NEW) - (ARRAY['status', 'frozen', 'signed_by_staff_id', 'signed_at', 'version'] || keep)) IS DISTINCT FROM (to_jsonb(OLD) - (ARRAY['status', 'frozen', 'signed_by_staff_id', 'signed_at', 'version'] || keep)) THEN
      RAISE EXCEPTION 'signing changes only the signature and the frozen parts' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT public.ipd_may_sign_discharge(NEW.admission_id, uid) THEN
      RAISE EXCEPTION 'the discharge summary is signed by the admission''s consultant or the head of its department' USING ERRCODE = 'HIS32';
    END IF;
    IF NEW.signed_by_staff_id <> acting THEN
      RAISE EXCEPTION 'a signature is the signed-in person''s' USING ERRCODE = 'HIS32';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ip_discharge_advice d WHERE d.admission_id = NEW.admission_id AND d.status = 'LIVE')
       AND NOT EXISTS (SELECT 1 FROM public.ip_end_record r WHERE r.admission_id = NEW.admission_id AND r.status = 'RECORDED' AND r.kind IN ('LAMA', 'REFERRED', 'DEATH')) THEN
      RAISE EXCEPTION 'the discharge summary is signed after discharge is advised' USING ERRCODE = 'HIS32';
    END IF;
    IF jsonb_typeof(NEW.sections -> 'finalDiagnoses') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.sections -> 'finalDiagnoses') = 0
       OR btrim(coalesce(NEW.sections ->> 'course', '')) = ''
       OR (NEW.sections ->> 'condition') IS NULL OR (NEW.sections ->> 'condition') NOT IN ('IMPROVED', 'STABLE', 'UNCHANGED', 'DETERIORATED') THEN
      RAISE EXCEPTION 'a discharge summary is signed with a final diagnosis, the course in hospital and the condition' USING ERRCODE = 'HIS32';
    END IF;
    NEW.signed_at := now();
    RETURN NEW;
  END IF;
  IF NOT public.ipd_doctor_may(adm.encounter_id, uid, 'inpatient.discharge.summary.write') THEN
    RAISE EXCEPTION 'the discharge summary is drafted by a doctor of the patient' USING ERRCODE = 'HIS32';
  END IF;
  IF adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a discharge summary is for its admission''s patient' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.drafted_by_staff_id <> acting OR NEW.status <> 'DRAFT' OR NEW.version <> 0 OR NEW.frozen IS NOT NULL THEN
    RAISE EXCEPTION 'a discharge summary version starts as a draft by the signed-in person' USING ERRCODE = 'HIS32';
  END IF;
  SELECT max(v.version_no) AS no INTO latest FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id;
  IF NEW.version_no <> coalesce(latest.no, 0) + 1 THEN
    RAISE EXCEPTION 'a summary version is numbered one after the latest' USING ERRCODE = 'HIS32';
  END IF;
  IF NEW.version_no > 1 AND NOT EXISTS (
       SELECT 1 FROM public.ip_discharge_summary_version v WHERE v.admission_id = NEW.admission_id AND v.version_no = NEW.based_on_version_no AND v.status = 'SIGNED'
          AND v.version_no = latest.no) THEN
    RAISE EXCEPTION 'an amendment is based on the latest signed version' USING ERRCODE = 'HIS32';
  END IF;
  NEW.drafted_at := now();
  RETURN NEW;
END $function$;

-- clinical_order_item_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.clinical_order_item_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  enc record;
  acting uuid;
  refunded boolean := false;
BEGIN
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.type INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an order item is for its visit''s patient' USING ERRCODE = 'HIS11';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT EXISTS (SELECT 1 FROM public.billing_refund r JOIN public.charge c ON c.id = r.charge_id
                    WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = OLD.id AND c.entry_type = 'CHARGE' AND r.status = 'APPROVED')
      INTO refunded;
  END IF;
  IF NOT refunded THEN
    IF enc.type = 'IPD' THEN
      IF acting IS NULL OR NOT (public.ipd_doctor_may(NEW.encounter_id, public.his_current_user_id(), 'inpatient.order.place')
                                OR (TG_OP = 'UPDATE' AND NEW.status = 'CANCELLED' AND coalesce(left(NEW.cancel_reason, 12) = 'Stay ended: ', false)
                                    AND public.ip_departure_may((SELECT a.id FROM public.admission a WHERE a.encounter_id = NEW.encounter_id), public.his_current_user_id()))) THEN
        RAISE EXCEPTION 'only a doctor of the admission''s department orders and cancels' USING ERRCODE = 'HIS11';
      END IF;
    ELSIF acting IS DISTINCT FROM enc.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor orders and cancels' USING ERRCODE = 'HIS11';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ORDERED' OR NEW.cancel_reason IS NOT NULL OR NEW.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new order item is ORDERED' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clinical_order o
                    WHERE o.id = NEW.order_id AND o.encounter_id = NEW.encounter_id AND o.patient_id = NEW.patient_id) THEN
      RAISE EXCEPTION 'an order item is in an order of its own visit' USING ERRCODE = 'HIS11';
    END IF;
    IF enc.status <> 'IN_CONSULTATION' THEN
      RAISE EXCEPTION 'orders are placed only while the patient is with the doctor' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
      RAISE EXCEPTION 'orders need the allergy list reviewed in this visit' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.service_id AND s.active AND s.category IN ('INVESTIGATION', 'PROCEDURE')) THEN
      RAISE EXCEPTION 'an order item is an active investigation or procedure' USING ERRCODE = 'HIS11';
    END IF;
    NEW.ordered_on := public.hospital_today();
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.order_id, NEW.encounter_id, NEW.patient_id, NEW.service_id, NEW.priority, NEW.note, NEW.ordered_on, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.order_id, OLD.encounter_id, OLD.patient_id, OLD.service_id, OLD.priority, OLD.note, OLD.ordered_on, OLD.created_at) THEN
    RAISE EXCEPTION 'what an order item is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF OLD.status <> 'ORDERED' OR NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'an order item moves only from ORDERED to CANCELLED' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an order item moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  IF enc.status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'an order item is cancelled only on a visit with the doctor or finished' USING ERRCODE = 'HIS11';
  END IF;
  IF NOT refunded AND EXISTS (SELECT 1 FROM public.charge c JOIN public.receipt_allocation a ON a.charge_id = c.id
              WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = OLD.id AND c.entry_type = 'CHARGE') THEN
    RAISE EXCEPTION 'a paid order item is not cancelled: it needs a refund' USING ERRCODE = 'HIS11';
  END IF;
  IF enc.type = 'IPD' AND (
       EXISTS (SELECT 1 FROM public.lab_sample_item x JOIN public.lab_sample s ON s.id = x.sample_id
                WHERE x.order_item_id = OLD.id AND s.status IN ('COLLECTED', 'RECEIVED'))
       OR EXISTS (SELECT 1 FROM public.rad_booking b WHERE b.order_item_id = OLD.id AND b.status IN ('CHECKED_IN', 'STARTED', 'FINISHED'))) THEN
    RAISE EXCEPTION 'an inpatient order is cancelled only until its sample is collected or its study checked in' USING ERRCODE = 'HIS11';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
END $function$;

-- ot_booking_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.ot_booking_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  uid uuid := public.his_current_user_id();
  adm record;
  th record;
  slot_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT a.status, a.patient_id, a.department_id, a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
      RAISE EXCEPTION 'a booking is of an admission in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.patient_id <> adm.patient_id THEN
      RAISE EXCEPTION 'a booking is of its admission''s patient' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_doctor_may(adm.encounter_id, uid, 'ot.booking.write') THEN
      RAISE EXCEPTION 'a booking is made by a doctor of the admission''s department' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s WHERE s.id = NEW.procedure_service_id AND s.category = 'PROCEDURE' AND s.active AND s.code LIKE 'OT-PROC-%') THEN
      RAISE EXCEPTION 'a booking is for an active operation procedure of the catalogue' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.id = NEW.surgeon_staff_id AND s.department_id = adm.department_id AND s.status IN ('ACTIVE', 'NOTICE')) THEN
      RAISE EXCEPTION 'the surgeon is a member of staff of the admission''s department' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.anaesthetist_staff_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.staff s JOIN public.app_user u ON u.staff_id = s.id
          WHERE s.id = NEW.anaesthetist_staff_id AND s.status IN ('ACTIVE', 'NOTICE') AND public.ipd_unit_may(NULL, u.id, 'ot.pac.record')) THEN
      RAISE EXCEPTION 'the planned anaesthetist is an anaesthetist' USING ERRCODE = 'HIS30';
    END IF;
    SELECT t.active, t.unit_id INTO th FROM public.ot_theatre t WHERE t.id = NEW.theatre_id;
    IF NOT FOUND OR NOT th.active THEN
      RAISE EXCEPTION 'a booking is in an active theatre' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.start_at < now() - interval '1 minute' OR NEW.start_at > now() + interval '30 days' + interval '1 minute' THEN
      RAISE EXCEPTION 'a booking starts now or later, at most 30 days ahead' USING ERRCODE = 'HIS30';
    END IF;
    NEW.end_at := NEW.start_at + NEW.duration_min * interval '1 minute';
    NEW.status := 'BOOKED';
    NEW.cancel_reason := NULL;
    NEW.cancelled_at := NULL;
    NEW.cancelled_by_id := NULL;
    NEW.reschedule_reason := NULL;
    NEW.version := 0;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.admission_id, NEW.patient_id, NEW.procedure_service_id, NEW.procedure_text, NEW.side, NEW.surgeon_staff_id, NEW.assistant_text,
      NEW.anaesthetist_staff_id, NEW.planned_anaesthesia, NEW.implants_note, NEW.notes, NEW.created_at, NEW.created_by_id)
     IS DISTINCT FROM
     (OLD.id, OLD.admission_id, OLD.patient_id, OLD.procedure_service_id, OLD.procedure_text, OLD.side, OLD.surgeon_staff_id, OLD.assistant_text,
      OLD.anaesthetist_staff_id, OLD.planned_anaesthesia, OLD.implants_note, OLD.notes, OLD.created_at, OLD.created_by_id) THEN
    RAISE EXCEPTION 'what a booking says never changes: it is cancelled and booked again' USING ERRCODE = 'HIS30';
  END IF;
  SELECT a.encounter_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  SELECT t.unit_id INTO th FROM public.ot_theatre t WHERE t.id = NEW.theatre_id;

  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'BOOKED' AND NEW.status IN ('CONFIRMED', 'CANCELLED'))
    OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('BOOKED', 'CANCELLED', 'IN_PROGRESS'))
    OR (OLD.status = 'IN_PROGRESS' AND NEW.status = 'CLOSED')) THEN
    RAISE EXCEPTION 'a booking does not move from % to %', OLD.status, NEW.status USING ERRCODE = 'HIS30';
  END IF;

  slot_changed := (NEW.theatre_id, NEW.start_at, NEW.duration_min) IS DISTINCT FROM (OLD.theatre_id, OLD.start_at, OLD.duration_min);
  IF slot_changed THEN
    IF OLD.status NOT IN ('BOOKED', 'CONFIRMED') OR NEW.status NOT IN ('BOOKED', 'CONFIRMED') THEN
      RAISE EXCEPTION 'only a booked or confirmed operation is rescheduled' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.reschedule_reason IS NULL OR NOT public.ipd_doctor_may(adm.encounter_id, uid, 'ot.booking.write') THEN
      RAISE EXCEPTION 'a doctor of the admission''s department reschedules, with a reason' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.ot_theatre t WHERE t.id = NEW.theatre_id AND t.active) THEN
      RAISE EXCEPTION 'a booking is in an active theatre' USING ERRCODE = 'HIS30';
    END IF;
    IF NEW.start_at < now() - interval '1 minute' OR NEW.start_at > now() + interval '30 days' + interval '1 minute' THEN
      RAISE EXCEPTION 'a booking starts now or later, at most 30 days ahead' USING ERRCODE = 'HIS30';
    END IF;
    NEW.end_at := NEW.start_at + NEW.duration_min * interval '1 minute';
  ELSE
    NEW.end_at := OLD.end_at;
    NEW.reschedule_reason := OLD.reschedule_reason;
  END IF;

  IF NEW.status = 'CANCELLED' AND OLD.status <> 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL OR NOT (public.ipd_doctor_may(adm.encounter_id, uid, 'ot.booking.write') OR public.ipd_unit_may(th.unit_id, uid, 'ot.case.run')
                              OR (left(NEW.cancel_reason, 12) = 'Stay ended: ' AND public.ip_departure_may(NEW.admission_id, uid))) THEN
      RAISE EXCEPTION 'a booking is cancelled with a reason by a doctor of the department or the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := uid;
  ELSIF (NEW.cancel_reason, NEW.cancelled_at, NEW.cancelled_by_id) IS DISTINCT FROM (OLD.cancel_reason, OLD.cancelled_at, OLD.cancelled_by_id) THEN
    RAISE EXCEPTION 'the cancellation of a booking is written once' USING ERRCODE = 'HIS30';
  END IF;

  IF NEW.status = 'CLOSED' AND OLD.status <> 'CLOSED' AND NOT EXISTS (SELECT 1 FROM public.ot_case c WHERE c.booking_id = NEW.id AND c.status = 'CLOSED') THEN
    RAISE EXCEPTION 'a booking closes with its closed case' USING ERRCODE = 'HIS30';
  END IF;
  IF NEW.status = 'IN_PROGRESS' AND OLD.status <> 'IN_PROGRESS' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ot_case c WHERE c.booking_id = NEW.id) THEN
      RAISE EXCEPTION 'an operation starts with its case: the patient is checked in' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status = 'IN_WARD') THEN
      RAISE EXCEPTION 'an operation starts only while the patient is in the ward' USING ERRCODE = 'HIS30';
    END IF;
    IF NOT public.ipd_unit_may(th.unit_id, uid, 'ot.case.run') THEN
      RAISE EXCEPTION 'an operation is started by the OT nurse of the unit' USING ERRCODE = 'HIS30';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- ip_med_return_guard: this slice's change (E2 to E7); the rest is the latest earlier definition.
CREATE OR REPLACE FUNCTION public.ip_med_return_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  uid uuid := public.his_current_user_id();
  adm record;
  ln record;
  returned bigint;
  left_milli bigint;
BEGIN
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR (TG_OP = 'INSERT' AND adm.status <> 'IN_WARD' AND NOT public.ip_return_window_open(NEW.admission_id)) THEN
    RAISE EXCEPTION 'medicines are returned for a patient who is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'restocked', 'discarded', 'discard_reason', 'checked_at', 'checked_by_id', 'version', 'updated_at', 'updated_by_id'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'restocked', 'discarded', 'discard_reason', 'checked_at', 'checked_by_id', 'version', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a return never changes but to be checked' USING ERRCODE = 'HIS28';
    END IF;
    IF OLD.status <> 'PENDING_CHECK' OR NEW.status <> 'CHECKED' OR NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'a return is checked once, moving its version by one' USING ERRCODE = 'HIS28';
    END IF;
    IF NOT public.ipd_pharmacist_may(uid, 'pharmacy.return.check') THEN
      RAISE EXCEPTION 'only a pharmacist checks a return' USING ERRCODE = 'HIS28';
    END IF;
    IF NEW.restocked > 0 AND NOT EXISTS (
         SELECT 1 FROM public.ip_dispense_line l JOIN public.drug_batch b ON b.id = l.batch_id WHERE l.id = OLD.line_id AND b.expiry_date >= public.hospital_today()) THEN
      RAISE EXCEPTION 'units of an expired batch never go back on the shelf' USING ERRCODE = 'HIS28';
    END IF;
    NEW.checked_at := now();
    NEW.checked_by_id := uid;
    RETURN NEW;
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a return is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT public.ip_return_nurse_may(NEW.admission_id, uid) THEN
    RAISE EXCEPTION 'only a nurse of the ward the patient is in returns medicines' USING ERRCODE = 'HIS28';
  END IF;
  IF NEW.status <> 'PENDING_CHECK' OR NEW.version <> 0 THEN
    RAISE EXCEPTION 'a new return waits for the pharmacy''s check' USING ERRCODE = 'HIS28';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ip_discharge_clearance c WHERE c.admission_id = NEW.admission_id AND c.kind = 'PHARMACY' AND c.undone_at IS NULL) THEN
    RAISE EXCEPTION 'the pharmacy clearance is recorded: undo it before medicines are sent back' USING ERRCODE = 'HIS28';
  END IF;
  -- Serialise the returns of one line, then count what was already returned.
  SELECT l.quantity, l.cancelled_at, d.admission_id, o.dose_unit INTO ln
    FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id JOIN public.ip_med_order o ON o.id = l.order_id
   WHERE l.id = NEW.line_id FOR NO KEY UPDATE OF l;
  IF NOT FOUND OR ln.admission_id <> NEW.admission_id THEN
    RAISE EXCEPTION 'a return is from a line of its admission' USING ERRCODE = 'HIS28';
  END IF;
  IF ln.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'nothing is returned from a cancelled line' USING ERRCODE = 'HIS28';
  END IF;
  SELECT coalesce(sum(r.units), 0) INTO returned FROM public.ip_med_return r WHERE r.line_id = NEW.line_id;
  IF ln.dose_unit IN ('TABLET', 'CAPSULE') THEN
    left_milli := ln.quantity::bigint * 1000 - public.ip_line_given_milli(NEW.line_id) - returned * 1000;
  ELSE
    left_milli := (ln.quantity::bigint - returned) * 1000;
  END IF;
  IF NEW.units::bigint * 1000 > left_milli THEN
    RAISE EXCEPTION 'a return is at most the units left on the line' USING ERRCODE = 'HIS28';
  END IF;
  RETURN NEW;
END $function$;
