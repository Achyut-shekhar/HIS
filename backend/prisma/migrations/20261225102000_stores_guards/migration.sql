-- Slice 29 (E2, E12), part 1: the database side of non-formulary use and of the store kinds.
--  1. pharmacy_non_formulary_valid(patient, item, encounter) and the guard of the request table (HIS38).
--  2. prescription_line_guard (latest: 20261216150000) and ip_med_order_guard (latest: 20261221101000) accept an item that is not in the formulary when an approved,
--     unexpired use of it exists for that patient and encounter; everything else they check is unchanged.
--  3. dispense_guard (latest: 20261217180200) and ip_dispense_guard (20261219154000) refuse a store that is not a PHARMACY store (HIS38): nobody dispenses from MAIN, OT or TRANSIT.

-- ---- 1. Is an approved non-formulary use valid now? Approved on hospital day D, it holds through D + 30 (the whole day) and while its encounter is current (an OPD or emergency
-- visit not yet completed, cancelled or closed as not seen; an admission not yet ended or cancelled).
CREATE FUNCTION pharmacy_non_formulary_valid(p_patient uuid, p_item uuid, p_encounter uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.pharmacy_non_formulary_use u
     WHERE u.patient_id = p_patient AND u.item_id = p_item AND u.encounter_id = p_encounter AND u.status = 'APPROVED'
       AND public.hospital_today() <= public.hospital_date(u.decided_at) + 30
       AND ((u.encounter_kind = 'VISIT' AND EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = u.encounter_id AND e.status IN ('REGISTERED', 'WAITING', 'IN_CONSULTATION')))
         OR (u.encounter_kind = 'ADMISSION' AND EXISTS (SELECT 1 FROM public.admission a WHERE a.encounter_id = u.encounter_id AND a.status IN ('STARTED', 'ALLOTTED', 'IN_WARD')))))
$$;
REVOKE ALL ON FUNCTION pharmacy_non_formulary_valid(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmacy_non_formulary_valid(uuid, uuid, uuid) TO his_app;

-- The request: written by the encounter's doctor (a visit's own doctor, or a doctor of the admission as for a medicine order) for the encounter's patient and a medicine that is in the item
-- master but not in the formulary; decided as its approval request says by someone who holds the approve permission; withdrawn only by the person who asked.
CREATE FUNCTION pharmacy_non_formulary_use_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  enc record;
  acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'PENDING' OR NEW.status = 'PENDING' THEN
      RAISE EXCEPTION 'a decided non-formulary request is frozen' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.version <> OLD.version + 1 OR (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a decision changes only the status of a non-formulary request' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'pharmacy.non_formulary_use' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
      RAISE EXCEPTION 'a non-formulary request is decided as its approval request says' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.status IN ('APPROVED', 'REJECTED') AND NOT public.records_user_holds(uid, 'pharmacy.non_formulary.approve') THEN
      RAISE EXCEPTION 'a non-formulary request is decided by the medical superintendent' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.status = 'WITHDRAWN' AND OLD.created_by_id <> uid THEN
      RAISE EXCEPTION 'a non-formulary request is withdrawn by the doctor who asked' USING ERRCODE = 'HIS38';
    END IF;
    NEW.decided_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new non-formulary request is pending' USING ERRCODE = 'HIS38';
  END IF;
  SELECT e.patient_id, e.type, e.status, e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a non-formulary request is for its encounter''s patient' USING ERRCODE = 'HIS38';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF NEW.encounter_kind = 'VISIT' THEN
    IF enc.type NOT IN ('OPD', 'EMERGENCY') OR enc.status NOT IN ('REGISTERED', 'WAITING', 'IN_CONSULTATION') OR acting IS NULL OR acting IS DISTINCT FROM enc.doctor_staff_id THEN
      RAISE EXCEPTION 'a non-formulary request is by the doctor of a current visit' USING ERRCODE = 'HIS38';
    END IF;
  ELSE
    IF enc.type <> 'IPD' OR NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.encounter_id = NEW.encounter_id AND a.status IN ('STARTED', 'ALLOTTED', 'IN_WARD'))
       OR NOT public.ipd_doctor_may(NEW.encounter_id, uid, 'inpatient.medication.order') THEN
      RAISE EXCEPTION 'a non-formulary request is by a doctor of a current admission' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.drug_item i JOIN public.drug_generic g ON g.id = i.generic_id WHERE i.id = NEW.item_id AND i.kind = 'DRUG' AND i.active AND NOT i.in_formulary AND g.active) THEN
    RAISE EXCEPTION 'a non-formulary request is for an active medicine that is not in the formulary' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_non_formulary_use_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_non_formulary_use_guard BEFORE INSERT OR UPDATE ON pharmacy_non_formulary_use FOR EACH ROW EXECUTE FUNCTION pharmacy_non_formulary_use_guard();

-- ---- 2 and 3. The guards below are the latest definitions with the changes named in each comment.

-- prescription_line_guard: a line is an active formulary drug, or one with an approved, unexpired non-formulary use for the patient and visit.
CREATE OR REPLACE FUNCTION prescription_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  rx record;
  item record;
  rule record;
  per_day integer;
  outside boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a prescription line never changes: cancel the prescription and write a new one' USING ERRCODE = 'HIS15';
  END IF;
  SELECT p.encounter_id, p.patient_id, p.status, p.dose_rule_set_id, p.created_at, p.created_by_id INTO rx
    FROM public.prescription p WHERE p.id = NEW.prescription_id;
  IF NOT FOUND OR rx.created_at <> now() OR rx.created_by_id <> public.his_current_user_id() THEN
    RAISE EXCEPTION 'lines are added only in the transaction, by the user, that writes their prescription' USING ERRCODE = 'HIS15';
  END IF;
  IF rx.encounter_id <> NEW.encounter_id OR rx.patient_id <> NEW.patient_id OR rx.status <> 'SIGNED' THEN
    RAISE EXCEPTION 'a line is in a signed prescription of its own visit and patient' USING ERRCODE = 'HIS15';
  END IF;
  SELECT i.generic_id, i.dose_unit INTO item FROM public.drug_item i WHERE i.id = NEW.item_id AND i.active
     AND (i.in_formulary OR public.pharmacy_non_formulary_valid(NEW.patient_id, NEW.item_id, NEW.encounter_id));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a line is an active formulary drug (or one approved for this patient)' USING ERRCODE = 'HIS15';
  END IF;
  IF item.dose_unit <> NEW.dose_unit THEN
    RAISE EXCEPTION 'a dose is in its drug''s unit' USING ERRCODE = 'HIS15';
  END IF;
  IF EXISTS (SELECT 1 FROM public.prescription_line l
               JOIN public.drug_item i2 ON i2.id = l.item_id
               JOIN public.prescription p2 ON p2.id = l.prescription_id
              WHERE l.encounter_id = NEW.encounter_id AND p2.status = 'SIGNED' AND i2.generic_id = item.generic_id) THEN
    RAISE EXCEPTION 'the same generic is not prescribed twice in a visit' USING ERRCODE = 'HIS15';
  END IF;
  IF NEW.dose_check = 'NO_RULE' THEN
    RETURN NEW;
  END IF;
  SELECT r.* INTO rule FROM public.dose_rule r
   WHERE r.id = NEW.dose_rule_id AND r.rule_set_id = rx.dose_rule_set_id AND r.generic_id = item.generic_id
     AND r.route = NEW.route AND r.dose_unit = NEW.dose_unit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a dose check names the rule of its prescription''s rule set for the drug, route and unit' USING ERRCODE = 'HIS15';
  END IF;
  per_day := CASE NEW.frequency WHEN 'OD' THEN 1 WHEN 'BD' THEN 2 WHEN 'TDS' THEN 3 WHEN 'QID' THEN 4 WHEN 'HS' THEN 1 WHEN 'STAT' THEN 1 ELSE NULL END;
  outside := NEW.dose < rule.min_single OR NEW.dose > rule.max_single OR (per_day IS NOT NULL AND NEW.dose * per_day > rule.max_daily);
  IF outside <> (NEW.dose_check = 'OUT_OF_RANGE') THEN
    RAISE EXCEPTION 'a dose check says what the rule says' USING ERRCODE = 'HIS15';
  END IF;
  RETURN NEW;
END $$;

-- ip_med_order_guard: the same for an inpatient medicine order.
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
   WHERE i.id = NEW.item_id AND i.active AND g.active
     AND (i.in_formulary OR public.pharmacy_non_formulary_valid(NEW.patient_id, NEW.item_id, NEW.encounter_id));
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

-- dispense_guard: the store is a PHARMACY store (HIS38).
CREATE OR REPLACE FUNCTION public.dispense_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  rx record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT p.encounter_id, p.patient_id, p.status INTO rx FROM public.prescription p WHERE p.id = NEW.prescription_id FOR SHARE;
    IF NOT FOUND OR rx.status <> 'SIGNED' OR rx.encounter_id <> NEW.encounter_id OR rx.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a dispense is of a signed prescription, for its visit and patient' USING ERRCODE = 'HIS17';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active) THEN
      RAISE EXCEPTION 'a dispense is from an active store' USING ERRCODE = 'HIS17';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.kind = 'PHARMACY') THEN
      RAISE EXCEPTION 'a dispense is from a pharmacy store, never the main store, the OT store or the transit store' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.status <> 'PREPARED' OR NEW.version <> 0 THEN
      RAISE EXCEPTION 'a new dispense is PREPARED, version 0' USING ERRCODE = 'HIS17';
    END IF;
    NEW.prepared_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.prescription_id, NEW.encounter_id, NEW.patient_id, NEW.store_id, NEW.prepared_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.prescription_id, OLD.encounter_id, OLD.patient_id, OLD.store_id, OLD.prepared_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a dispense is never changes' USING ERRCODE = 'HIS17';
  END IF;
  IF OLD.status <> 'PREPARED' OR NEW.status NOT IN ('HANDED_OVER', 'CANCELLED') THEN
    RAISE EXCEPTION 'a dispense moves only from PREPARED to HANDED_OVER or CANCELLED' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a dispense moves its version by one' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.status = 'HANDED_OVER' THEN
    IF NOT EXISTS (SELECT 1 FROM public.encounter e WHERE e.id = OLD.encounter_id AND e.type = 'EMERGENCY') AND EXISTS (
      SELECT 1 FROM public.charge c
        JOIN public.dispense_line l ON l.id = c.source_id
        JOIN public.price_list p ON p.id = c.price_list_id
       WHERE c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.entry_type = 'CHARGE' AND l.dispense_id = OLD.id
         AND p.payer_type = 'CASH' AND c.amount_paise > 0
         AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)) THEN
      RAISE EXCEPTION 'a dispense is handed over only once its cash charges are paid' USING ERRCODE = 'HIS17';
    END IF;
    NEW.handed_over_at := now();
    NEW.handed_over_by_id := public.his_current_user_id();
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.charge c
        JOIN public.dispense_line l ON l.id = c.source_id
        JOIN public.receipt_allocation a ON a.charge_id = c.id
       WHERE c.source_type = 'PHARMACY_DISPENSE_LINE' AND c.entry_type = 'CHARGE' AND l.dispense_id = OLD.id) THEN
      RAISE EXCEPTION 'a paid dispense is not cancelled: it needs a refund' USING ERRCODE = 'HIS17';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := public.his_current_user_id();
  END IF;
  RETURN NEW;
END $function$;

-- ip_dispense_guard: the store is a PHARMACY store (HIS38).
CREATE OR REPLACE FUNCTION ip_dispense_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  adm record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a ward dispense never changes' USING ERRCODE = 'HIS28';
  END IF;
  SELECT a.status, a.encounter_id, a.patient_id INTO adm FROM public.admission a WHERE a.id = NEW.admission_id;
  IF NOT FOUND OR adm.status <> 'IN_WARD' THEN
    RAISE EXCEPTION 'medicines are dispensed to a patient who is in the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF adm.encounter_id <> NEW.encounter_id OR adm.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a ward dispense is for its admission''s encounter and patient' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT public.ipd_pharmacist_may(public.his_current_user_id(), 'pharmacy.ward.dispense') THEN
    RAISE EXCEPTION 'only a pharmacist dispenses to the ward' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active) THEN
    RAISE EXCEPTION 'a ward dispense is from an active store' USING ERRCODE = 'HIS28';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.kind = 'PHARMACY') THEN
    RAISE EXCEPTION 'a ward dispense is from a pharmacy store, never the main store, the OT store or the transit store' USING ERRCODE = 'HIS38';
  END IF;
  NEW.dispensed_at := now();
  RETURN NEW;
END $$;
