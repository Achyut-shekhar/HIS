-- Slice 24: ip_gate_pass_guard called his_mlc_has_permission directly, which the app role may not execute (permission denied): it asks the SECURITY DEFINER helper
-- ipd_pharmacist_may (a hospital-wide grant of the permission for a serving member of staff) as the other guards do.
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
      IF public.ip_bill_is_current(OLD.final_bill_id) OR NEW.used_at IS NOT NULL THEN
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
END $function$

;
