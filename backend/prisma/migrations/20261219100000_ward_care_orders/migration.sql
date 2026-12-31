-- Slice 19 (ward care), part 1: inpatient lab and imaging orders (W3, W12). Hand-written, because Prisma cannot express the backfill, the
-- guards or the grants; the schema change itself (clinical_order_item.ordered_on and the replaced partial unique index) is what
-- `prisma migrate diff` would generate. Rules, in order:
--  1. One uncancelled order of a service per encounter per HOSPITAL DATE (clinical_order_item.ordered_on): an inpatient needs the same
--     test on another day. An OPD or emergency encounter is one day, so nothing changes for them in practice.
--  2. ipd_doctor_may: the one place that says "this user is a doctor of the inpatient encounter's department holding this permission".
--  3. The order, order item and allergy review guards (HIS11, HIS14) accept, on an IPD encounter, any such doctor (not only the
--     consultant); an IPD item is cancelled only until the lab has collected the sample or radiology has checked the patient in.
--  4. item_never_held: care is never held for payment on an EMERGENCY or an IPD encounter (the one rule the lab, radiology and the
--     "Pay later" flag share).
--  5. The critical value and critical finding guards (HIS18, HIS19): on an IPD encounter the ordering doctor, the consultant or any
--     doctor of the department holding inpatient.order.place acknowledges.

-- =====================================================================
-- 1. ordered_on and the replaced index
-- =====================================================================
DROP INDEX "clinical_order_item_one_active";
ALTER TABLE "clinical_order_item" ADD COLUMN "ordered_on" DATE;
-- Every existing item gets the hospital date its order was placed on, written as the system user (audited). The item guard refuses
-- any update of an item that is not a cancel, so it, the emergency freeze and the deferred charge check are off for this one statement.
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
ALTER TABLE clinical_order_item DISABLE TRIGGER clinical_order_item_guard;
ALTER TABLE clinical_order_item DISABLE TRIGGER aa_ed_frozen;
ALTER TABLE clinical_order_item DISABLE TRIGGER clinical_order_item_charged;
UPDATE clinical_order_item i SET ordered_on = hospital_date(o.ordered_at) FROM clinical_order o WHERE o.id = i.order_id;
ALTER TABLE clinical_order_item ENABLE TRIGGER clinical_order_item_charged;
ALTER TABLE clinical_order_item ENABLE TRIGGER aa_ed_frozen;
ALTER TABLE clinical_order_item ENABLE TRIGGER clinical_order_item_guard;
SELECT set_config('app.user_id', '', false);
ALTER TABLE "clinical_order_item" ALTER COLUMN "ordered_on" SET NOT NULL;
ALTER TABLE "clinical_order_item" ALTER COLUMN "ordered_on" SET DEFAULT hospital_today();
CREATE UNIQUE INDEX "clinical_order_item_one_active" ON "clinical_order_item"("encounter_id", "service_id", "ordered_on") WHERE (status = 'ORDERED');

-- =====================================================================
-- 2. A doctor of an inpatient encounter's department holding a permission (hospital-wide grant), from the user's LIVE grants
-- =====================================================================
CREATE FUNCTION ipd_doctor_may(p_encounter uuid, p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.his_mlc_has_permission(u.id, p_permission, NULL)
      FROM public.encounter e
      JOIN public.app_user u ON u.id = p_user
      JOIN public.staff s ON s.id = u.staff_id
     WHERE e.id = p_encounter AND e.type = 'IPD' AND s.department_id = e.department_id AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_doctor_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_doctor_may(uuid, uuid, text) TO his_app;

-- =====================================================================
-- 3. The order, its item and the allergy review (HIS11, HIS14), replaced
-- =====================================================================
-- clinical_order_guard (latest: opd_orders_rules): an IPD order is placed by the signed-in doctor of the department with
-- inpatient.order.place; any other encounter's by its own doctor, as before.
CREATE OR REPLACE FUNCTION clinical_order_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an order never changes' USING ERRCODE = 'HIS11';
  END IF;
  SELECT e.patient_id, e.doctor_staff_id, e.status, e.type INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'an order is for its visit''s patient' USING ERRCODE = 'HIS11';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF enc.type = 'IPD' THEN
    IF acting IS NULL OR NEW.ordered_by_staff_id <> acting OR NOT public.ipd_doctor_may(NEW.encounter_id, public.his_current_user_id(), 'inpatient.order.place') THEN
      RAISE EXCEPTION 'only a doctor of the admission''s department orders' USING ERRCODE = 'HIS11';
    END IF;
  ELSIF acting IS DISTINCT FROM enc.doctor_staff_id OR NEW.ordered_by_staff_id <> enc.doctor_staff_id THEN
    RAISE EXCEPTION 'only the visit''s own doctor orders' USING ERRCODE = 'HIS11';
  END IF;
  IF enc.status <> 'IN_CONSULTATION' THEN
    RAISE EXCEPTION 'orders are placed only while the patient is with the doctor' USING ERRCODE = 'HIS11';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.allergy_review r WHERE r.encounter_id = NEW.encounter_id) THEN
    RAISE EXCEPTION 'orders need the allergy list reviewed in this visit' USING ERRCODE = 'HIS11';
  END IF;
  NEW.ordered_at := now();
  RETURN NEW;
END $$;

-- clinical_order_item_guard (latest: billing_discounts_refunds, with its refund clause kept). Besides the IPD doctor rule: the item's
-- hospital date is set here (ordered_on, never changes), and an IPD item cannot be cancelled once a sample of it is collected or
-- its study is checked in.
CREATE OR REPLACE FUNCTION clinical_order_item_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
      IF acting IS NULL OR NOT public.ipd_doctor_may(NEW.encounter_id, public.his_current_user_id(), 'inpatient.order.place') THEN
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
END $$;

-- allergy_review_guard (latest: clinical_vitals_consultation): on an IPD encounter any doctor of the department holding
-- inpatient.order.place or inpatient.round.write reviews the allergy list (HIS14); any other encounter's, its own doctor, as before.
CREATE OR REPLACE FUNCTION allergy_review_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_doc uuid;
  v_status public.opd_visit_status;
  v_type public.opd_encounter_type;
  v_acting uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an allergy review never changes' USING ERRCODE = 'HIS14';
  END IF;
  SELECT e.doctor_staff_id, e.status, e.type INTO v_doc, v_status, v_type FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF v_doc IS NULL OR v_status NOT IN ('IN_CONSULTATION', 'COMPLETED') THEN
    RAISE EXCEPTION 'allergies can be reviewed only once the visit is with the doctor' USING ERRCODE = 'HIS14';
  END IF;
  SELECT u.staff_id INTO v_acting FROM public.app_user u WHERE u.id = public.his_current_user_id();
  IF v_type = 'IPD' THEN
    IF v_acting IS NULL OR NOT (public.ipd_doctor_may(NEW.encounter_id, public.his_current_user_id(), 'inpatient.order.place')
                                OR public.ipd_doctor_may(NEW.encounter_id, public.his_current_user_id(), 'inpatient.round.write')) THEN
      RAISE EXCEPTION 'only a doctor of the admission''s department reviews its allergies' USING ERRCODE = 'HIS14';
    END IF;
  ELSIF v_acting IS DISTINCT FROM v_doc THEN
    RAISE EXCEPTION 'only the visit''s own doctor reviews its allergies' USING ERRCODE = 'HIS14';
  END IF;
  NEW.reviewed_at := now();
  RETURN NEW;
END $$;

-- =====================================================================
-- 4. Never held for payment: an EMERGENCY or an IPD encounter's item (the one rule)
-- =====================================================================
CREATE FUNCTION item_never_held(p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.encounter e ON e.id = i.encounter_id
                  WHERE i.id = p_item AND e.type IN ('EMERGENCY', 'IPD'))
$$;
REVOKE ALL ON FUNCTION item_never_held(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION item_never_held(uuid) TO his_app;

-- The "Pay later" flag: an item that is never held but whose cash charge is still unpaid (emergency_pay_later, now also IPD).
CREATE OR REPLACE FUNCTION ed_item_pay_later(p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT public.item_never_held(p_item)
     AND EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id))
$$;

CREATE OR REPLACE FUNCTION public.lab_item_collectable(p_item uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.lab_test_definition d ON d.service_id = i.service_id
                  WHERE i.id = p_item AND i.status = 'ORDERED')
     AND (
       public.item_never_held(p_item)
       OR NOT EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)))
$function$;

CREATE OR REPLACE FUNCTION public.rad_item_bookable(p_item uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.clinical_order_item i JOIN public.rad_study_definition d ON d.service_id = i.service_id
                  WHERE i.id = p_item AND i.status = 'ORDERED')
     AND (
       public.item_never_held(p_item)
       OR NOT EXISTS (
       SELECT 1 FROM public.charge c JOIN public.price_list pl ON pl.id = c.price_list_id
        WHERE c.source_type = 'OPD_ORDER_ITEM' AND c.source_id = p_item AND c.entry_type = 'CHARGE'
          AND pl.payer_type = 'CASH' AND c.amount_paise > 0 AND public.charge_payable_paise(c.id) > 0
          AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)))
$function$;

-- =====================================================================
-- 5. Critical values and findings (HIS18, HIS19), replaced: on an IPD encounter the acknowledger is the ordering doctor, the
-- consultant (the entry's named doctor) or any doctor of the department holding inpatient.order.place. The entry still names the
-- encounter's own doctor at insert; the emergency clause is kept as it was.
-- =====================================================================
CREATE OR REPLACE FUNCTION lab_critical_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  enc record;
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT x.status, x.encounter_id, x.patient_id, x.verified_by_id INTO r FROM public.lab_result x WHERE x.id = NEW.result_id FOR SHARE;
    IF NOT FOUND OR r.status NOT IN ('VERIFIED', 'RELEASED') OR r.encounter_id <> NEW.encounter_id OR r.patient_id <> NEW.patient_id
       OR r.verified_by_id <> NEW.verified_by_id THEN
      RAISE EXCEPTION 'a critical value is of a verified result, with its visit, patient and verifier' USING ERRCODE = 'HIS18';
    END IF;
    SELECT e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.doctor_staff_id <> NEW.ordering_doctor_staff_id THEN
      RAISE EXCEPTION 'a critical value names the visit''s doctor' USING ERRCODE = 'HIS18';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a critical value opens open' USING ERRCODE = 'HIS18';
    END IF;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.result_id, NEW.encounter_id, NEW.patient_id, NEW.ordering_doctor_staff_id, NEW.verified_by_id, NEW.parameter_code, NEW.flag, NEW.value_text, NEW.opened_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.result_id, OLD.encounter_id, OLD.patient_id, OLD.ordering_doctor_staff_id, OLD.verified_by_id, OLD.parameter_code, OLD.flag, OLD.value_text, OLD.opened_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a critical value is never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed critical value never changes' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.closed_how IS NULL THEN
    RAISE EXCEPTION 'a critical value is closed with a named recipient' USING ERRCODE = 'HIS18';
  END IF;
  IF NEW.closed_how = 'COMMUNICATION' THEN
    IF NEW.to_name IS NULL OR NEW.to_role IS NULL OR NEW.how IS NULL OR NEW.read_back IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a critical value is closed with a named recipient: a name, a role, how, and a read-back' USING ERRCODE = 'HIS18';
    END IF;
    NEW.told_at := coalesce(NEW.told_at, now());
    IF NEW.told_at < OLD.opened_at THEN
      RAISE EXCEPTION 'the recipient cannot have been told before the critical value opened' USING ERRCODE = 'HIS18';
    END IF;
  ELSE
    -- An emergency case's alert is the current doctor's; an inpatient's is the ordering doctor's, the consultant's or any doctor of the
    -- department with inpatient.order.place; any other visit's, the ordering doctor's.
    IF NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.encounter e ON e.id = OLD.encounter_id
                    WHERE u.id = me AND u.staff_id IS NOT NULL
                      AND (u.staff_id = CASE WHEN e.type = 'EMERGENCY' THEN e.doctor_staff_id ELSE OLD.ordering_doctor_staff_id END
                           OR (e.type = 'IPD' AND (
                                 EXISTS (SELECT 1 FROM public.lab_result lr JOIN public.clinical_order_item i ON i.id = lr.order_item_id
                                           JOIN public.clinical_order o ON o.id = i.order_id
                                          WHERE lr.id = OLD.result_id AND o.ordered_by_staff_id = u.staff_id)
                                 OR public.ipd_doctor_may(e.id, u.id, 'inpatient.order.place'))))) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical value' USING ERRCODE = 'HIS18';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION rad_critical_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  r record;
  enc record;
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT v.booking_id, v.critical, v.released_by_id, b.encounter_id, b.patient_id,
           (SELECT max(x.version_no) FROM public.rad_report_version x WHERE x.booking_id = v.booking_id) = v.version_no AS newest INTO r
      FROM public.rad_report_version v JOIN public.rad_booking b ON b.id = v.booking_id WHERE v.id = NEW.report_version_id;
    IF NOT FOUND OR NOT r.critical OR NOT r.newest OR r.booking_id <> NEW.booking_id OR r.encounter_id <> NEW.encounter_id
       OR r.patient_id <> NEW.patient_id OR r.released_by_id <> NEW.released_by_id THEN
      RAISE EXCEPTION 'a critical finding is of a released report marked critical, with its study, visit, patient and releaser' USING ERRCODE = 'HIS19';
    END IF;
    SELECT e.doctor_staff_id INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.doctor_staff_id <> NEW.ordering_doctor_staff_id THEN
      RAISE EXCEPTION 'a critical finding names the visit''s doctor' USING ERRCODE = 'HIS19';
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a critical finding opens open' USING ERRCODE = 'HIS19';
    END IF;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.booking_id, NEW.report_version_id, NEW.encounter_id, NEW.patient_id, NEW.ordering_doctor_staff_id, NEW.released_by_id, NEW.opened_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.booking_id, OLD.report_version_id, OLD.encounter_id, OLD.patient_id, OLD.ordering_doctor_staff_id, OLD.released_by_id, OLD.opened_at, OLD.created_at) THEN
    RAISE EXCEPTION 'what a critical finding is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed critical finding never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.closed_how IS NULL THEN
    RAISE EXCEPTION 'a critical finding is closed with a named recipient' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.closed_how = 'COMMUNICATION' THEN
    IF NEW.to_name IS NULL OR NEW.to_role IS NULL OR NEW.how IS NULL OR NEW.read_back IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'a critical finding is closed with a named recipient: a name, a role, how, and a read-back' USING ERRCODE = 'HIS19';
    END IF;
    NEW.told_at := coalesce(NEW.told_at, now());
    IF NEW.told_at < OLD.opened_at THEN
      RAISE EXCEPTION 'the recipient cannot have been told before the critical finding opened' USING ERRCODE = 'HIS19';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.app_user u JOIN public.encounter e ON e.id = OLD.encounter_id
                    WHERE u.id = me AND u.staff_id IS NOT NULL
                      AND (u.staff_id = CASE WHEN e.type = 'EMERGENCY' THEN e.doctor_staff_id ELSE OLD.ordering_doctor_staff_id END
                           OR (e.type = 'IPD' AND (
                                 EXISTS (SELECT 1 FROM public.rad_booking rb JOIN public.clinical_order_item i ON i.id = rb.order_item_id
                                           JOIN public.clinical_order o ON o.id = i.order_id
                                          WHERE rb.id = OLD.booking_id AND o.ordered_by_staff_id = u.staff_id)
                                 OR public.ipd_doctor_may(e.id, u.id, 'inpatient.order.place'))))) THEN
      RAISE EXCEPTION 'only the ordering doctor acknowledges a critical finding' USING ERRCODE = 'HIS19';
    END IF;
  END IF;
  NEW.closed_at := now();
  NEW.closed_by_id := me;
  RETURN NEW;
END $$;
