-- Slice 21 follow-up (K-NEW): Mark changes seen records what the kitchen actually saw (the asOf of the list on screen), not the moment of the click.
ALTER TABLE "ip_kitchen_ack" ADD COLUMN "seen_up_to" TIMESTAMPTZ(6);

-- Existing rows: seen up to the click. The table is insert-only, so the triggers (guard and audit) are off for this one backfill.
ALTER TABLE ip_kitchen_ack DISABLE TRIGGER USER;
UPDATE ip_kitchen_ack SET seen_up_to = acked_at;
ALTER TABLE ip_kitchen_ack ENABLE TRIGGER USER;
ALTER TABLE "ip_kitchen_ack" ALTER COLUMN "seen_up_to" SET NOT NULL;

CREATE INDEX "ip_kitchen_ack_seen_up_to_idx" ON "ip_kitchen_ack"("seen_up_to");

-- The guard from 20261219185000_diet with the new column: the database stamps the time and the person, and a seen_up_to in the future is
-- clamped to now (a client cannot hide changes by sending a later time). An insert that sends none means "seen up to now".
CREATE OR REPLACE FUNCTION ip_kitchen_ack_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a kitchen acknowledgement is never changed' USING ERRCODE = 'HIS29';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NOT public.ipd_unit_may(NULL, uid, 'inpatient.kitchen.list') THEN
    RAISE EXCEPTION 'the kitchen list is acknowledged by the kitchen or a dietician' USING ERRCODE = 'HIS29';
  END IF;
  NEW.acked_by_staff_id := acting;
  NEW.acked_at := now();
  NEW.seen_up_to := least(coalesce(NEW.seen_up_to, now()), now());
  RETURN NEW;
END $$;
