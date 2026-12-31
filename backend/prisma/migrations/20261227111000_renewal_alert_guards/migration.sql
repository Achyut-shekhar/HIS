-- Renewal alerts (slice 31, Hospital HR 7, spec E3 and E6): the shape CHECKs, the crossing date rule that mirrors shared/src/training-rules.js (thresholdCrossingDate), the guard (HIS40), audit
-- and grants for hr_renewal_alert (created by the previous migration). The job hr.renewal_alerts raises and resolves alerts as the system user; an expired registration report is
-- acknowledged by a holder of hr.renewal.acknowledge, never the person the report is about. Nothing is deleted.

-- 1. The rule: the date a threshold is crossed (valid_until minus 60, 30 or 7 days; the day after valid_until for EXPIRED). A test proves it agrees with the shared rule.
CREATE FUNCTION hr_renewal_crossing_date(p_threshold hr_renewal_threshold, p_valid_until date) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE p_threshold WHEN 'D60' THEN p_valid_until - 60 WHEN 'D30' THEN p_valid_until - 30 WHEN 'D7' THEN p_valid_until - 7 ELSE p_valid_until + 1 END
$$;
GRANT EXECUTE ON FUNCTION hr_renewal_crossing_date(hr_renewal_threshold, date) TO his_app, his_report;

-- 2. Shapes: a certificate alerts at 30 days and when expired (TE7); an acknowledgement is whole (who, when, note) and only an expired registration has one.
ALTER TABLE hr_renewal_alert
  ADD CONSTRAINT hr_renewal_alert_threshold_kind CHECK (kind = 'REGISTRATION' OR threshold IN ('D30', 'EXPIRED')),
  ADD CONSTRAINT hr_renewal_alert_ack_whole CHECK ((acknowledged_by_id IS NULL AND acknowledged_at IS NULL AND ack_note IS NULL)
                                                OR (acknowledged_by_id IS NOT NULL AND acknowledged_at IS NOT NULL AND ack_note IS NOT NULL AND char_length(btrim(ack_note)) >= 10)),
  ADD CONSTRAINT hr_renewal_alert_ack_only_expired_registration CHECK (acknowledged_at IS NULL OR (kind = 'REGISTRATION' AND threshold = 'EXPIRED'));

-- 3. Audit and privileges. No DELETE. The job inserts and resolves; the acknowledgement sets its three columns once. The note stays out of the reporting role.
SELECT his_enable_audit('hr_renewal_alert', 'full');
GRANT SELECT, INSERT ON hr_renewal_alert TO his_app;
GRANT UPDATE (resolved_on, acknowledged_by_id, acknowledged_at, ack_note) ON hr_renewal_alert TO his_app;
GRANT SELECT (id, kind, subject_id, staff_id, threshold, valid_until, raised_on, resolved_on, created_at) ON hr_renewal_alert TO his_report;

-- 4. The guard (HIS40). `uid` is the caller; `own` the staff record of the caller's login. The system user (the job, the seeds) raises and resolves alerts.
CREATE FUNCTION hr_renewal_alert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  sys boolean := uid = '4e6f11f8-7568-4f99-a722-9781243261c1'::uuid;
  own uuid := public.his_user_staff_id(public.his_current_user_id());
  ok boolean;
  ignore text[] := ARRAY['updated_at', 'updated_by_id'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT sys THEN RAISE EXCEPTION 'renewal alerts are raised by the nightly job' USING ERRCODE = 'HIS40'; END IF;
    IF NEW.resolved_on IS NOT NULL OR NEW.acknowledged_at IS NOT NULL THEN
      RAISE EXCEPTION 'an alert is raised unresolved and unacknowledged' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.raised_on < public.hr_renewal_crossing_date(NEW.threshold, NEW.valid_until) THEN
      RAISE EXCEPTION 'an alert is raised once its threshold is crossed' USING ERRCODE = 'HIS40';
    END IF;
    IF NEW.kind = 'REGISTRATION' THEN
      SELECT EXISTS (SELECT 1 FROM public.professional_registration r WHERE r.id = NEW.subject_id AND r.staff_id = NEW.staff_id AND r.valid_until = NEW.valid_until AND r.verified_at IS NOT NULL) INTO ok;
    ELSE
      SELECT EXISTS (SELECT 1 FROM public.hr_training_completion k WHERE k.id = NEW.subject_id AND k.staff_id = NEW.staff_id AND k.valid_until = NEW.valid_until) INTO ok;
    END IF;
    IF NOT ok THEN RAISE EXCEPTION 'an alert is about a registration or a certificate of the person, with its valid-until day' USING ERRCODE = 'HIS40'; END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ignore - ARRAY['resolved_on', 'acknowledged_by_id', 'acknowledged_at', 'ack_note'])
     IS DISTINCT FROM (to_jsonb(OLD) - ignore - ARRAY['resolved_on', 'acknowledged_by_id', 'acknowledged_at', 'ack_note']) THEN
    RAISE EXCEPTION 'an alert changes only when it is resolved or acknowledged' USING ERRCODE = 'HIS40';
  END IF;
  IF NEW.resolved_on IS DISTINCT FROM OLD.resolved_on THEN
    IF NOT sys THEN RAISE EXCEPTION 'an alert is resolved by the nightly job' USING ERRCODE = 'HIS40'; END IF;
    IF OLD.resolved_on IS NOT NULL OR NEW.resolved_on IS NULL THEN RAISE EXCEPTION 'an alert is resolved once' USING ERRCODE = 'HIS40'; END IF;
    IF NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at THEN RAISE EXCEPTION 'resolve or acknowledge, not both at once' USING ERRCODE = 'HIS40'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at OR NEW.acknowledged_by_id IS DISTINCT FROM OLD.acknowledged_by_id OR NEW.ack_note IS DISTINCT FROM OLD.ack_note THEN
    IF OLD.acknowledged_at IS NOT NULL THEN RAISE EXCEPTION 'a report is acknowledged once' USING ERRCODE = 'HIS40'; END IF;
    IF NOT public.hr_user_holds_permission(uid, 'hr.renewal.acknowledge') THEN
      RAISE EXCEPTION 'an expired registration is acknowledged by whoever it is reported to' USING ERRCODE = 'HIS40';
    END IF;
    IF own IS NOT DISTINCT FROM NEW.staff_id THEN RAISE EXCEPTION 'nobody acknowledges their own expired registration' USING ERRCODE = 'HIS40'; END IF;
    IF NEW.acknowledged_by_id IS DISTINCT FROM uid OR NEW.acknowledged_at IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'an acknowledgement stamps who and when' USING ERRCODE = 'HIS40';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_renewal_alert_guard() FROM PUBLIC;
CREATE TRIGGER hr_renewal_alert_guard BEFORE INSERT OR UPDATE ON hr_renewal_alert FOR EACH ROW EXECUTE FUNCTION hr_renewal_alert_guard();
