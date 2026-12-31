-- bed_consistent and admission_consistent serve several tables; plpgsql refused NEW.bed_id / NEW.admission_id on the table that lacks
-- the column even in the branch not taken. The key now comes from the row as JSON. Same rules, same triggers.
CREATE OR REPLACE FUNCTION bed_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  b uuid := (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'bed' THEN 'id' ELSE 'bed_id' END)::uuid;
  st public.bed_state;
  open_stays integer;
  live_holds integer;
BEGIN
  SELECT x.state INTO st FROM public.bed x WHERE x.id = b;
  SELECT count(*) INTO open_stays FROM public.bed_stay s WHERE s.bed_id = b AND s.ended_at IS NULL AND s.voided_at IS NULL;
  SELECT count(*) INTO live_holds FROM public.bed_reservation r WHERE r.bed_id = b AND r.released_at IS NULL;
  IF open_stays > 1 OR live_holds > 1 OR (st = 'OCCUPIED') <> (open_stays = 1) OR (st = 'RESERVED') <> (live_holds = 1) THEN
    RAISE EXCEPTION 'a bed is occupied exactly when it has an open stay and reserved exactly when it has a live reservation' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION admission_consistent() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
  enc_status public.opd_visit_status;
  req_status public.inpatient_admission_status;
  open_stays integer;
  holds integer;
BEGIN
  SELECT x.id, x.status, x.encounter_id, x.admission_request_id INTO a FROM public.admission x
   WHERE x.id = (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'admission' THEN 'id' ELSE 'admission_id' END)::uuid;
  SELECT e.status INTO enc_status FROM public.encounter e WHERE e.id = a.encounter_id;
  SELECT q.status INTO req_status FROM public.admission_request q WHERE q.id = a.admission_request_id;
  SELECT count(*) INTO open_stays FROM public.bed_stay s WHERE s.admission_id = a.id AND s.ended_at IS NULL AND s.voided_at IS NULL;
  SELECT count(*) INTO holds FROM public.bed_reservation r WHERE r.admission_id = a.id AND r.released_at IS NULL;
  IF NOT (CASE a.status
        WHEN 'STARTED' THEN open_stays = 0 AND enc_status = 'WAITING' AND req_status = 'REQUESTED'
        WHEN 'ALLOTTED' THEN open_stays = 1 AND holds = 0 AND enc_status = 'WAITING' AND req_status = 'ADMITTED'
        WHEN 'IN_WARD' THEN open_stays = 1 AND holds = 0 AND enc_status = 'IN_CONSULTATION' AND req_status = 'ADMITTED'
        WHEN 'CANCELLED' THEN open_stays = 0 AND holds = 0 AND enc_status = 'CANCELLED' AND req_status = 'REQUESTED'
        ELSE false END) THEN
    RAISE EXCEPTION 'an admission agrees with its bed stay, hold, encounter and request' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NULL;
END $$;
