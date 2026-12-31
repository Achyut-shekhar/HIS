-- =====================================================================
-- Hand-written only: the Prisma schema does not change (prisma migrate diff
-- from opd_visit to prisma/schema is empty). Fixes from the slice 3 review
-- (docs/decisions/0006). Each guard of migration opd_visit that changes is
-- replaced whole (CREATE OR REPLACE keeps its trigger); the two new rules are
-- deferred constraint triggers. Codes as before: HIS11 the visit, HIS12 the
-- money, HIS13 the counters; each is a bug or an attack (the API refuses
-- every case first), so a 500, logged.
--
--   1. Counters are audited in full.
--   2. A visit may be cancelled while WAITING too (a panel, free or unpriced
--      visit gets its token at once), as long as no receipt exists; it keeps
--      its token. Calling in and finishing only on the visit's own day.
--   3. A visit is charged (or its charge exception written) in the
--      transaction that creates it.
--   4. A receipt only in a session of today, only for a visit still waiting
--      for its fee (held FOR SHARE), and only with the number its year's
--      counter handed out in the same transaction.
--   5. A token only with the value its doctor's counter for the day handed
--      out; a counter of these two series moves only with its record.
--   6. A charge uses the first price in force in resolvePrices' order, and
--      names the visit's doctor exactly when its service is priced per doctor
--      (as priceFee does); so does a charge exception.
-- Every function here: search_path = pg_catalog, not SECURITY DEFINER, and
-- nobody may call it directly.
-- =====================================================================

-- 1. Counters: full audit. A counter's value is a receipt number or a token,
-- so who moved it, and when, is evidence (an audit_event per move, keyed
-- series:period). his_stamp is already there (opd_visit made it 'stamp').
CREATE TRIGGER his_audit AFTER INSERT OR UPDATE ON number_series_counter
  FOR EACH ROW EXECUTE FUNCTION his_audit('series', 'period');
COMMENT ON TABLE number_series_counter IS 'audit: full';

-- 2. A cancelled visit: no call or finish, cancelled_at set; it keeps the
-- token it had (a WAITING visit cancelled), so the token numbers of a
-- doctor's day stay gap-free and unique. Any payer may now be cancelled.
ALTER TABLE encounter DROP CONSTRAINT encounter_state_times;
ALTER TABLE encounter ADD CONSTRAINT encounter_state_times CHECK (CASE status
    WHEN 'REGISTERED' THEN token_no IS NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL AND payer_kind = 'CASH'
    WHEN 'WAITING' THEN token_no IS NOT NULL AND called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL
    WHEN 'IN_CONSULTATION' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL
    WHEN 'COMPLETED' THEN token_no IS NOT NULL AND called_at IS NOT NULL AND completed_at IS NOT NULL AND cancelled_at IS NULL
    WHEN 'CANCELLED' THEN called_at IS NULL AND completed_at IS NULL AND cancelled_at IS NOT NULL
    ELSE false END);

-- The OPD visit (HIS11), replacing opd_visit's guard. On INSERT: as before,
-- and a token (when the visit gets one at once) is the value the doctor's
-- counter opd.token.<staff id> for the service date stands at in this
-- transaction (nextInSeries moved it just before). On UPDATE: what the visit
-- is never changes; the version moves by one; the status moves only
--   REGISTERED -> WAITING            a token (the counter's value, as above),
--                                    once every cash charge above zero is paid;
--   REGISTERED or WAITING -> CANCELLED  a reason, the token kept, no receipt;
--   WAITING -> IN_CONSULTATION -> COMPLETED  only by the visit's own doctor
--                                    (the acting login's staff record), and
--                                    only on the visit's own day.
-- Each time is the database's now(), whatever the writer sent.
CREATE OR REPLACE FUNCTION encounter_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  acting_staff uuid;
  issued bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('REGISTERED', 'WAITING') THEN
      RAISE EXCEPTION 'a new visit is REGISTERED or WAITING' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new visit is not cancelled' USING ERRCODE = 'HIS11';
    END IF;
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'a visit is for an active patient record (a merged one is read through its survivor)' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a visit is to an active department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.billable_service s
                    WHERE s.id = NEW.consultation_service_id AND s.active AND s.category = 'CONSULTATION'
                      AND s.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s consultation is an active consultation of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.staff st
                    WHERE st.id = NEW.doctor_staff_id AND st.status IN ('ACTIVE', 'NOTICE')
                      AND st.department_id = NEW.department_id) THEN
      RAISE EXCEPTION 'a visit''s doctor is serving staff of its department' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.price_list p
                    WHERE p.id = NEW.price_list_id
                      AND ((NEW.payer_kind = 'CASH' AND p.payer_type = 'CASH')
                        OR (NEW.payer_kind = 'PANEL' AND p.payer_type <> 'CASH' AND p.active))) THEN
      RAISE EXCEPTION 'a cash visit is on the CASH list, a panel visit on an active panel' USING ERRCODE = 'HIS11';
    END IF;
    -- Last, so a visit wrong in another way says why. (Whether a state needs a token is the CHECK's.)
    IF NEW.token_no IS NOT NULL THEN
      SELECT c.last_value INTO issued FROM public.number_series_counter c
       WHERE c.series = 'opd.token.' || NEW.doctor_staff_id::text AND c.period = to_char(NEW.service_date, 'YYYY-MM-DD');
      IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
        RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.doctor_staff_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.doctor_staff_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  -- Times are the database's; a step sets only its own.
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
                WHERE c.encounter_id = OLD.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
                  AND NOT EXISTS (SELECT 1 FROM public.receipt_allocation a WHERE a.charge_id = c.id)) THEN
      RAISE EXCEPTION 'the token comes after the payment: a cash fee of this visit is unpaid' USING ERRCODE = 'HIS11';
    END IF;
    SELECT c.last_value INTO issued FROM public.number_series_counter c
     WHERE c.series = 'opd.token.' || OLD.doctor_staff_id::text AND c.period = to_char(OLD.service_date, 'YYYY-MM-DD');
    IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
      RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
    END IF;
    NEW.token_issued_at := now();
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'CANCELLED' THEN
    IF NEW.cancel_reason IS NULL OR NEW.token_no IS DISTINCT FROM OLD.token_no THEN
      RAISE EXCEPTION 'a cancelled visit has a reason and keeps the token it had' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.receipt r WHERE r.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a paid visit is not cancelled: it needs a refund' USING ERRCODE = 'HIS11';
    END IF;
    NEW.cancelled_at := now();
  ELSIF (OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION') OR (OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED') THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date <> public.hospital_today() THEN
      RAISE EXCEPTION 'a patient is called in, and a visit finished, only on the visit''s own day' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.status = 'IN_CONSULTATION' THEN
      NEW.called_at := now();
    ELSE
      NEW.completed_at := now();
    END IF;
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $$;

-- 3. Every visit is charged, or its charge exception written, in the
-- transaction that creates it (HIS11, at commit): a visit never gets a token
-- with no fee row behind it. charge_source_unique and
-- charge_exception_source_unique serve the lookups.
CREATE FUNCTION encounter_charged() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = 'OPD_CONSULTATION' AND c.source_id = NEW.id AND c.entry_type = 'CHARGE')
     AND NOT EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.source_type = 'OPD_CONSULTATION' AND x.source_id = NEW.id) THEN
    RAISE EXCEPTION 'a visit is charged, or its charge exception written, in the transaction that creates it' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION encounter_charged() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER encounter_charged AFTER INSERT ON encounter
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION encounter_charged();

-- 4. A receipt (HIS12), replacing opd_visit's guard: written only in the
-- writer's own OPEN session (held FOR SHARE to commit) whose business date is
-- the hospital date today; for its visit's patient, and only while the visit
-- waits for its fee (REGISTERED, held FOR SHARE: a cancel waits for the
-- payment, and a payment after a cancel sees CANCELLED); and numbered with
-- the value the billing.receipt counter of the session's financial year
-- (April to March, labelled as shared/src/dates.js financialYearLabel does)
-- stands at in this transaction, formatted as receiptNumber does
-- (RC-2627-000001; more digits past 999999). Never changed.
CREATE OR REPLACE FUNCTION receipt_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  sess record;
  enc record;
  fy_start integer;
  label text;
  issued bigint;
  expected_no text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a receipt never changes: a refund is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT s.status, s.cashier_user_id, s.business_date INTO sess
    FROM public.cashier_session s WHERE s.id = NEW.cashier_session_id FOR SHARE;
  IF NOT FOUND OR sess.status <> 'OPEN' OR sess.cashier_user_id IS DISTINCT FROM public.his_current_user_id() THEN
    RAISE EXCEPTION 'a receipt is written only in the writer''s own open session' USING ERRCODE = 'HIS12';
  END IF;
  IF sess.business_date <> public.hospital_today() THEN
    RAISE EXCEPTION 'a receipt is written only in a session of today: close the earlier day''s session' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.status INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id FOR SHARE;
  IF NOT FOUND OR enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'a receipt is for its visit''s patient' USING ERRCODE = 'HIS12';
  END IF;
  IF enc.status <> 'REGISTERED' THEN
    RAISE EXCEPTION 'a receipt pays a visit still waiting for its fee (never a cancelled one)' USING ERRCODE = 'HIS12';
  END IF;
  fy_start := extract(year FROM sess.business_date)::integer - CASE WHEN extract(month FROM sess.business_date) < 4 THEN 1 ELSE 0 END;
  label := lpad((fy_start % 100)::text, 2, '0') || lpad(((fy_start + 1) % 100)::text, 2, '0');
  SELECT c.last_value INTO issued FROM public.number_series_counter c WHERE c.series = 'billing.receipt' AND c.period = label;
  expected_no := 'RC-' || label || '-' || (CASE WHEN issued < 1000000 THEN lpad(issued::text, 6, '0') ELSE issued::text END);
  IF expected_no IS NULL OR NEW.receipt_no <> expected_no THEN
    RAISE EXCEPTION 'a receipt''s number is the one its year''s counter handed out' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;

-- 5. A counter of these two series moves (or starts) only together with the
-- record that carries the value it handed out (HIS13, at commit): a
-- billing.receipt value with the receipt of that number, an
-- opd.token.<staff id> value with that doctor's visit of that date and token.
-- With the guards above (a receipt's number and a token are the counter's
-- value in the writing transaction) and the unique indexes, the numbers of a
-- year and the tokens of a doctor's day run 1, 2, 3 ... with no gap and no
-- repeat, whoever writes. Other series are not checked (nextInSeries stays
-- generic). Each move is checked against the value it handed out.
CREATE FUNCTION number_series_counter_used() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.series = 'billing.receipt' THEN
    IF NOT EXISTS (SELECT 1 FROM public.receipt r
                    WHERE r.receipt_no = 'RC-' || NEW.period || '-'
                                         || (CASE WHEN NEW.last_value < 1000000 THEN lpad(NEW.last_value::text, 6, '0') ELSE NEW.last_value::text END)) THEN
      RAISE EXCEPTION 'a receipt number is handed out only with its receipt' USING ERRCODE = 'HIS13';
    END IF;
  ELSIF NEW.series LIKE 'opd.token.%' THEN
    IF NEW.series !~ '^opd\.token\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR NEW.period !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'an OPD token series names a doctor''s staff id and a hospital date' USING ERRCODE = 'HIS13';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.encounter e
                    WHERE e.doctor_staff_id = substr(NEW.series, 11)::uuid AND e.service_date = NEW.period::date
                      AND e.token_no = NEW.last_value) THEN
      RAISE EXCEPTION 'a token is handed out only with its visit' USING ERRCODE = 'HIS13';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION number_series_counter_used() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER number_series_counter_used AFTER INSERT OR UPDATE ON number_series_counter
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION number_series_counter_used();

-- 6. A charge (HIS12), replacing opd_visit's guard. As before, and: it names
-- the visit's doctor exactly when its service is priced per doctor (priceFee's
-- chargeDoctor), and its tariff row is the first in force in resolvePrices'
-- order (pricing.policy.js pickTariff): the doctor's row on the visit's list,
-- the generic row on the list, then, only for a panel that falls back to
-- cash, the doctor's row on CASH and the generic row on CASH. So no
-- lower-priority row is ever charged while a higher one is in force.
CREATE OR REPLACE FUNCTION charge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  list record;
  falls_back boolean;
  asked_doctor uuid;
  used_rank integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a charge never changes: a reversal is a new row' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id, e.status
    INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge is for an existing visit' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id OR NEW.service_date <> enc.service_date
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN s.doctor_pricing THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
  IF NEW.doctor_staff_id IS DISTINCT FROM asked_doctor THEN
    RAISE EXCEPTION 'a charge names the visit''s doctor exactly when its service is priced per doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT p.payer_type, p.fallback_to_cash INTO list FROM public.price_list p WHERE p.id = NEW.price_list_id;
  falls_back := list.payer_type <> 'CASH' AND list.fallback_to_cash;
  -- The rank of a row: 1 the doctor's on the list, 2 the generic on the list, 3 the doctor's on CASH, 4 the generic on CASH.
  SELECT (CASE WHEN t.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN t.doctor_id IS NULL THEN 1 ELSE 0 END)
    INTO used_rank
    FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
   WHERE t.id = NEW.tariff_id AND t.service_id = NEW.service_id AND t.amount_paise = NEW.amount_paise
     AND (t.doctor_id IS NULL OR t.doctor_id = NEW.doctor_staff_id)
     AND t.valid_from <= NEW.service_date AND (t.valid_to IS NULL OR t.valid_to > NEW.service_date)
     AND (t.price_list_id = NEW.price_list_id OR (falls_back AND tl.payer_type = 'CASH'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge says what its tariff row says, in force on its date' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tariff o JOIN public.price_list ol ON ol.id = o.price_list_id
     WHERE o.service_id = NEW.service_id
       AND (o.doctor_id IS NULL OR o.doctor_id = NEW.doctor_staff_id)
       AND o.valid_from <= NEW.service_date AND (o.valid_to IS NULL OR o.valid_to > NEW.service_date)
       AND (o.price_list_id = NEW.price_list_id OR (falls_back AND ol.payer_type = 'CASH'))
       AND (CASE WHEN o.price_list_id = NEW.price_list_id THEN 1 ELSE 3 END) + (CASE WHEN o.doctor_id IS NULL THEN 1 ELSE 0 END) < used_rank) THEN
    RAISE EXCEPTION 'a charge uses the first price in force, in resolvePrices'' order' USING ERRCODE = 'HIS12';
  END IF;
  IF list.payer_type = 'CASH' AND NEW.amount_paise > 0 AND enc.status <> 'REGISTERED' THEN
    RAISE EXCEPTION 'a cash fee is charged only on a visit waiting for it' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.source_type = NEW.source_type AND x.source_id = NEW.source_id) THEN
    RAISE EXCEPTION 'this source already has a charge exception' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;

-- A charge exception (HIS12), replacing opd_visit's guard: as before, and it
-- names the visit's doctor exactly when its service is priced per doctor, so
-- "no price in force" is asked for the doctor resolvePrices would ask for.
CREATE OR REPLACE FUNCTION charge_exception_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  enc record;
  list record;
  falls_back boolean;
  asked_doctor uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a charge exception does not change yet (resolving it is slice 6)' USING ERRCODE = 'HIS12';
  END IF;
  SELECT e.patient_id, e.price_list_id, e.service_date, e.consultation_service_id, e.doctor_staff_id
    INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a charge exception is for an existing visit' USING ERRCODE = 'HIS12';
  END IF;
  IF NEW.patient_id <> enc.patient_id OR NEW.price_list_id <> enc.price_list_id OR NEW.service_date <> enc.service_date
     OR (NEW.source_type = 'OPD_CONSULTATION' AND NEW.service_id <> enc.consultation_service_id)
     OR (NEW.doctor_staff_id IS NOT NULL AND NEW.doctor_staff_id <> enc.doctor_staff_id) THEN
    RAISE EXCEPTION 'a charge exception is for its visit''s patient, list, date, consultation and doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT CASE WHEN s.doctor_pricing THEN enc.doctor_staff_id END INTO asked_doctor FROM public.billable_service s WHERE s.id = NEW.service_id;
  IF NEW.doctor_staff_id IS DISTINCT FROM asked_doctor THEN
    RAISE EXCEPTION 'a charge exception names the visit''s doctor exactly when its service is priced per doctor' USING ERRCODE = 'HIS12';
  END IF;
  SELECT p.payer_type, p.fallback_to_cash INTO list FROM public.price_list p WHERE p.id = NEW.price_list_id;
  falls_back := list.payer_type <> 'CASH' AND list.fallback_to_cash;
  IF NEW.reason <> (CASE WHEN falls_back THEN 'NOT_IN_LIST_OR_CASH' ELSE 'NOT_IN_LIST' END)::public.billing_no_tariff_reason THEN
    RAISE EXCEPTION 'a charge exception''s reason says which lists were tried' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.tariff t JOIN public.price_list tl ON tl.id = t.price_list_id
     WHERE t.service_id = NEW.service_id
       AND (t.doctor_id IS NULL OR t.doctor_id = NEW.doctor_staff_id)
       AND t.valid_from <= NEW.service_date AND (t.valid_to IS NULL OR t.valid_to > NEW.service_date)
       AND (t.price_list_id = NEW.price_list_id OR (falls_back AND tl.payer_type = 'CASH'))) THEN
    RAISE EXCEPTION 'a charge exception only where no price is in force' USING ERRCODE = 'HIS12';
  END IF;
  IF EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = NEW.source_type AND c.source_id = NEW.source_id) THEN
    RAISE EXCEPTION 'this source already has a charge' USING ERRCODE = 'HIS12';
  END IF;
  RETURN NEW;
END $$;
