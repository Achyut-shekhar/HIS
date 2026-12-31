-- Fix forward of 20261223230000: the CANCELLED step of a case cancelled with its admission carries an empty document list (the step shape check needs one).
CREATE OR REPLACE FUNCTION ins_case_cancel_with_admission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.ins_case_event (case_id, kind, occurred_at, documents)
  SELECT c.id, 'CANCELLED', now(), ARRAY[]::text[] FROM public.ins_case c WHERE c.admission_id = NEW.id AND c.status NOT IN ('CLOSED', 'CANCELLED');
  RETURN NULL;
END $$;

-- Cases already open on a cancelled admission are cancelled now (the system user stamps them).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
INSERT INTO ins_case_event (case_id, kind, occurred_at, documents)
SELECT c.id, 'CANCELLED', now(), ARRAY[]::text[] FROM ins_case c JOIN admission a ON a.id = c.admission_id WHERE a.status = 'CANCELLED' AND c.status NOT IN ('CLOSED', 'CANCELLED');
SELECT set_config('app.user_id', '', false);
