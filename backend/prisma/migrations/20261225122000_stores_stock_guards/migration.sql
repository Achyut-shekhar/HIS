-- Slice 29 (E6, E7, E8, E12), part 3: the database's own rules for indents, issues and transfers, stock counts and adjustments (SQLSTATE HIS38), and the ledger guard's checks of the
-- new movement reasons against their documents (HIS17). Each rule the services check first is checked here again, whatever path writes.
-- stock_ledger_guard is re-created from its latest definition (20261219221000_ot_item_use), keeping search_path = pg_catalog, public.

-- The usual question of the stores guards: does the user cover this unit for this permission (a hospital-wide grant covers every unit; a unit grant only its own)? From LIVE grants, as the
-- permission loader counts them. SECURITY DEFINER because his_app cannot read the grant tables (modelled on his_mlc_has_permission).
CREATE FUNCTION pharmacy_covers_unit(p_user uuid, p_permission text, p_unit uuid) RETURNS boolean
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
REVOKE ALL ON FUNCTION pharmacy_covers_unit(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pharmacy_covers_unit(uuid, text, uuid) TO his_app;

-- =====================================================================
-- Indents
-- =====================================================================
-- A new indent is SUBMITTED, by someone whose grant covers its unit, for an active unit that does not hold the main store. It moves only: SUBMITTED to CANCELLED by its raiser before any
-- issue; or, in the transaction of an issue or a closing by the store keeper, to the status its lines say (CLOSED when every line is issued in full or closed, PARTLY_ISSUED when anything was
-- issued, else SUBMITTED), the version moving by one each time.
CREATE FUNCTION pharmacy_indent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  want text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'SUBMITTED' OR NEW.version <> 0 OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new indent is submitted' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.unit u WHERE u.id = NEW.unit_id AND u.active)
       OR EXISTS (SELECT 1 FROM public.pharmacy_store s WHERE s.unit_id = NEW.unit_id AND s.kind = 'MAIN') THEN
      RAISE EXCEPTION 'an indent is raised by an active unit other than the main store' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.indent.create', NEW.unit_id) THEN
      RAISE EXCEPTION 'an indent is raised by someone whose grant covers the unit' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'cancel_reason', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'cancel_reason', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'an indent changes only its status' USING ERRCODE = 'HIS38';
  END IF;
  IF OLD.status NOT IN ('SUBMITTED', 'PARTLY_ISSUED') OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'an open indent changes, and each change moves its version by one' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.status = 'CANCELLED' THEN
    IF OLD.status <> 'SUBMITTED' OR OLD.created_by_id <> uid
       OR EXISTS (SELECT 1 FROM public.pharmacy_issue i WHERE i.indent_id = NEW.id)
       OR EXISTS (SELECT 1 FROM public.pharmacy_indent_line l WHERE l.indent_id = NEW.id AND (l.issued > 0 OR l.close_reason IS NOT NULL)) THEN
      RAISE EXCEPTION 'an indent is cancelled by its raiser before anything is issued' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.cancel_reason IS NOT NULL THEN
    RAISE EXCEPTION 'only a cancelled indent has a cancel reason' USING ERRCODE = 'HIS38';
  END IF;
  IF NOT public.records_user_holds(uid, 'pharmacy.issue') THEN
    RAISE EXCEPTION 'an indent is issued against by the store keeper' USING ERRCODE = 'HIS38';
  END IF;
  SELECT CASE WHEN bool_and(l.close_reason IS NOT NULL OR l.issued >= l.requested) THEN 'CLOSED' WHEN bool_or(l.issued > 0) THEN 'PARTLY_ISSUED' ELSE 'SUBMITTED' END INTO want
    FROM public.pharmacy_indent_line l WHERE l.indent_id = NEW.id;
  IF want IS DISTINCT FROM NEW.status THEN
    RAISE EXCEPTION 'an indent takes the status its lines say' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_indent_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_indent_guard BEFORE INSERT OR UPDATE ON pharmacy_indent FOR EACH ROW EXECUTE FUNCTION pharmacy_indent_guard();

-- An indent has at least one line (at most 50), written with it.
CREATE FUNCTION pharmacy_indent_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  n int;
BEGIN
  SELECT count(*) INTO n FROM public.pharmacy_indent_line l WHERE l.indent_id = NEW.id;
  IF n = 0 OR n > 50 THEN
    RAISE EXCEPTION 'an indent has from 1 to 50 lines' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_indent_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_indent_complete AFTER INSERT ON pharmacy_indent DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_indent_complete();

-- An indent line: written with its indent for an active item (a non-formulary medicine needs an approved use in the last 30 days, any patient). It changes only by the store keeper: units
-- issued (rising, with the issue rows of this line: see the complete trigger) and a closing reason, set once.
CREATE FUNCTION pharmacy_indent_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  o record;
BEGIN
  SELECT x.status, x.version, x.created_at INTO o FROM public.pharmacy_indent x WHERE x.id = NEW.indent_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an indent line is of an existing indent' USING ERRCODE = 'HIS38';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF o.status <> 'SUBMITTED' OR o.version <> 0 OR o.created_at <> now() OR NEW.issued <> 0 OR NEW.close_reason IS NOT NULL THEN
      RAISE EXCEPTION 'indent lines are written with their indent, before anything is issued' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.drug_item i WHERE i.id = NEW.item_id AND i.active
                    AND (i.kind <> 'DRUG' OR i.in_formulary
                         OR EXISTS (SELECT 1 FROM public.pharmacy_non_formulary_use n WHERE n.item_id = i.id AND n.status = 'APPROVED'
                                     AND (n.decided_at AT TIME ZONE 'Asia/Kolkata')::date + 30 >= public.hospital_today()))) THEN
      RAISE EXCEPTION 'an indent line is for an active item (a non-formulary medicine needs an approved use)' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['issued', 'close_reason', 'close_note', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['issued', 'close_reason', 'close_note', 'updated_at', 'updated_by_id'])
     OR o.status NOT IN ('SUBMITTED', 'PARTLY_ISSUED')
     OR NEW.issued < OLD.issued
     OR (OLD.close_reason IS NOT NULL AND (NEW.close_reason IS DISTINCT FROM OLD.close_reason OR NEW.close_note IS DISTINCT FROM OLD.close_note OR NEW.issued <> OLD.issued))
     OR NOT public.records_user_holds(public.his_current_user_id(), 'pharmacy.issue') THEN
    RAISE EXCEPTION 'an indent line changes only by the store keeper issuing against it or closing it, once' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_indent_line_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_indent_line_guard BEFORE INSERT OR UPDATE ON pharmacy_indent_line FOR EACH ROW EXECUTE FUNCTION pharmacy_indent_line_guard();

-- Units issued on a line are exactly the units of its issue rows (and never above the units requested: the CHECK of the line).
CREATE FUNCTION pharmacy_indent_line_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT l.issued FROM public.pharmacy_indent_line l WHERE l.id = NEW.id) <> (SELECT coalesce(sum(r.units), 0) FROM public.pharmacy_issue_row r WHERE r.line_id = NEW.id) THEN
    RAISE EXCEPTION 'the units issued on an indent line are those of its issue rows' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_indent_line_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_indent_line_complete AFTER INSERT OR UPDATE ON pharmacy_indent_line DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_indent_line_complete();

-- =====================================================================
-- Issues and transfers
-- =====================================================================
-- An issue is written by the store keeper against an open indent, to the indent's unit; to a unit that holds a store it is a transfer (IN_TRANSIT, to that store), to any other unit it is
-- ISSUED. It moves only: ISSUED to ACKNOWLEDGED by someone whose grant covers the unit (indent.create), IN_TRANSIT to RECEIVED by someone whose grant covers the receiving store's unit
-- (count.do), once every row has its received units; less than issued needs a reason.
CREATE FUNCTION pharmacy_issue_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  ind record;
  store_id uuid;
  store_unit uuid;
  unfinished int;
  short boolean;
  want_status text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT x.unit_id, x.status INTO ind FROM public.pharmacy_indent x WHERE x.id = NEW.indent_id;
    IF NOT FOUND OR ind.status NOT IN ('SUBMITTED', 'PARTLY_ISSUED') OR NEW.to_unit_id <> ind.unit_id THEN
      RAISE EXCEPTION 'an issue is against an open indent, to its unit' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT public.records_user_holds(uid, 'pharmacy.issue') THEN
      RAISE EXCEPTION 'an issue is made by the store keeper' USING ERRCODE = 'HIS38';
    END IF;
    SELECT s.id INTO store_id FROM public.pharmacy_store s WHERE s.unit_id = NEW.to_unit_id AND s.active AND s.kind IN ('PHARMACY', 'OT');
    want_status := CASE WHEN store_id IS NULL THEN 'ISSUED' ELSE 'IN_TRANSIT' END;
    IF NEW.to_store_id IS DISTINCT FROM store_id OR NEW.status <> want_status
       OR NEW.version <> 0 OR NEW.short_reason IS NOT NULL OR NEW.received_at IS NOT NULL THEN
      RAISE EXCEPTION 'an issue to a store is in transit to it; to any other unit it waits for the unit to acknowledge' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pharmacy_store m WHERE m.kind = 'MAIN' AND m.active) THEN
      RAISE EXCEPTION 'issues are made from the main store' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'short_reason', 'received_at', 'received_by_id', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'short_reason', 'received_at', 'received_by_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'an issue changes only when the unit acknowledges it or the store receives it' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.version <> OLD.version + 1 OR NOT ((OLD.status = 'ISSUED' AND NEW.status = 'ACKNOWLEDGED') OR (OLD.status = 'IN_TRANSIT' AND NEW.status = 'RECEIVED')) THEN
    RAISE EXCEPTION 'an issue moves from issued to acknowledged, or from in transit to received, once' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.status = 'ACKNOWLEDGED' THEN
    IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.indent.create', NEW.to_unit_id) THEN
      RAISE EXCEPTION 'an issue is acknowledged by someone whose grant covers the unit' USING ERRCODE = 'HIS38';
    END IF;
  ELSE
    SELECT s.unit_id INTO store_unit FROM public.pharmacy_store s WHERE s.id = NEW.to_store_id;
    IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.count.do', store_unit) THEN
      RAISE EXCEPTION 'a transfer is received by someone whose grant covers the receiving store''s unit' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  SELECT count(*) FILTER (WHERE r.received_units IS NULL), coalesce(bool_or(r.received_units < r.units), false) INTO unfinished, short FROM public.pharmacy_issue_row r WHERE r.issue_id = NEW.id;
  IF unfinished > 0 THEN
    RAISE EXCEPTION 'every row of an issue says how many units were received' USING ERRCODE = 'HIS38';
  END IF;
  IF short AND NEW.short_reason IS NULL THEN
    RAISE EXCEPTION 'receiving less than was issued needs a reason' USING ERRCODE = 'HIS38';
  END IF;
  IF NOT short AND NEW.short_reason IS NOT NULL THEN
    RAISE EXCEPTION 'a reason is for a shortfall' USING ERRCODE = 'HIS38';
  END IF;
  NEW.received_at := now();
  NEW.received_by_id := uid;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_issue_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_issue_guard BEFORE INSERT OR UPDATE ON pharmacy_issue FOR EACH ROW EXECUTE FUNCTION pharmacy_issue_guard();

-- A received transfer has moved its units on from TRANSIT into the store (both ledger legs of every row that received units), and a shortfall has its transit loss adjustment.
CREATE FUNCTION pharmacy_issue_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status = 'RECEIVED' THEN
    IF EXISTS (SELECT 1 FROM public.pharmacy_issue_row r
                WHERE r.issue_id = NEW.id AND r.received_units > 0
                  AND (SELECT count(*) FROM public.stock_ledger k WHERE k.source_id = r.leg2_id AND k.reason IN ('TRANSFER_OUT', 'TRANSFER_IN')) <> 2) THEN
      RAISE EXCEPTION 'a received transfer moves its units from transit into the store' USING ERRCODE = 'HIS38';
    END IF;
    IF EXISTS (SELECT 1 FROM public.pharmacy_issue_row r
                WHERE r.issue_id = NEW.id AND r.received_units < r.units
                  AND NOT EXISTS (SELECT 1 FROM public.pharmacy_adjustment_line l JOIN public.pharmacy_stock_adjustment a ON a.id = l.adjustment_id
                                   WHERE l.issue_row_id = r.id AND a.source = 'TRANSIT_LOSS')) THEN
      RAISE EXCEPTION 'a shortfall of a transfer is written off as a transit loss' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_issue_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_issue_complete AFTER UPDATE ON pharmacy_issue DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_issue_complete();

-- An issue row: written with its issue for the line of its indent, the line's item, a batch of that item that has not expired and has a balance row in the main store, and a line not closed
-- before. It changes only by its received units, once, when the issue is acknowledged or received.
CREATE FUNCTION pharmacy_issue_row_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  i record;
  l record;
BEGIN
  SELECT x.indent_id, x.status, x.version, x.created_at INTO i FROM public.pharmacy_issue x WHERE x.id = NEW.issue_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an issue row is of an existing issue' USING ERRCODE = 'HIS38';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT y.indent_id, y.item_id, y.close_reason INTO l FROM public.pharmacy_indent_line y WHERE y.id = NEW.line_id;
    IF i.version <> 0 OR i.created_at <> now() OR NEW.received_units IS NOT NULL OR NOT FOUND OR l.indent_id <> i.indent_id OR l.item_id <> NEW.item_id OR l.close_reason IS NOT NULL THEN
      RAISE EXCEPTION 'issue rows are written with their issue, for an open line of its indent' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.drug_batch b JOIN public.stock_balance s ON s.batch_id = b.id JOIN public.pharmacy_store m ON m.id = s.store_id AND m.kind = 'MAIN'
                    WHERE b.id = NEW.batch_id AND b.item_id = NEW.item_id AND b.expiry_date >= public.hospital_today()) THEN
      RAISE EXCEPTION 'an issue takes a batch of the item that has not expired and is in the main store' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['received_units', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['received_units', 'updated_at', 'updated_by_id'])
     OR OLD.received_units IS NOT NULL OR NEW.received_units IS NULL OR i.status NOT IN ('ISSUED', 'IN_TRANSIT') THEN
    RAISE EXCEPTION 'an issue row records its received units once, while the issue waits' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_issue_row_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_issue_row_guard BEFORE INSERT OR UPDATE ON pharmacy_issue_row FOR EACH ROW EXECUTE FUNCTION pharmacy_issue_row_guard();

-- Every issue row has its movement out of the main store (ISSUE to a consuming unit; TRANSFER_OUT and TRANSFER_IN into transit for a transfer), of its batch and units.
CREATE FUNCTION pharmacy_issue_row_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  to_store uuid;
  moves int;
  needed int;
BEGIN
  SELECT i.to_store_id INTO to_store FROM public.pharmacy_issue i WHERE i.id = NEW.issue_id;
  SELECT count(*) INTO moves FROM public.stock_ledger k
   WHERE k.source_id = NEW.id AND k.batch_id = NEW.batch_id AND abs(k.quantity) = NEW.units
     AND ((to_store IS NULL AND k.reason = 'ISSUE') OR (to_store IS NOT NULL AND k.reason IN ('TRANSFER_OUT', 'TRANSFER_IN')));
  needed := CASE WHEN to_store IS NULL THEN 1 ELSE 2 END;
  IF moves <> needed THEN
    RAISE EXCEPTION 'every issue row has its stock movement out of the main store' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_issue_row_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_issue_row_complete AFTER INSERT ON pharmacy_issue_row DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_issue_row_complete();

-- The same check from the issue row's side: a row written without its line's issued units is refused at commit.
CREATE FUNCTION pharmacy_issue_row_line_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (SELECT l.issued FROM public.pharmacy_indent_line l WHERE l.id = NEW.line_id) <> (SELECT coalesce(sum(r.units), 0) FROM public.pharmacy_issue_row r WHERE r.line_id = NEW.line_id) THEN
    RAISE EXCEPTION 'the units issued on an indent line are those of its issue rows' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_issue_row_line_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_issue_row_line_complete AFTER INSERT ON pharmacy_issue_row DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_issue_row_line_complete();

-- =====================================================================
-- Counts
-- =====================================================================
-- A count is OPEN, started by someone whose grant covers the store's unit, for an active store that holds stock (never TRANSIT); one is open at a time per store (unique index). It moves only:
-- OPEN to CANCELLED (with a reason); OPEN to SUBMITTED once every line is counted and every difference has its reason and its adjustment (written in the same transaction); OPEN to CLOSED
-- when every line is counted and none differs; SUBMITTED to CLOSED when its adjustment was approved, to REJECTED when it was rejected or withdrawn.
CREATE FUNCTION pharmacy_stock_count_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  st record;
  adj text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT s.kind, s.unit_id INTO st FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active;
    IF NOT FOUND OR st.kind NOT IN ('MAIN', 'PHARMACY', 'OT') THEN
      RAISE EXCEPTION 'a count is of an active store that holds stock, never the transit store' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.status <> 'OPEN' OR NEW.version <> 0 OR NOT public.pharmacy_covers_unit(uid, 'pharmacy.count.do', st.unit_id) THEN
      RAISE EXCEPTION 'a count is opened by someone whose grant covers the store''s unit' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'cancel_reason', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'cancel_reason', 'updated_at', 'updated_by_id'])
     OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a count changes only its status, and the version moves by one' USING ERRCODE = 'HIS38';
  END IF;
  IF OLD.status = 'OPEN' THEN
    SELECT s.unit_id INTO st FROM public.pharmacy_store s WHERE s.id = NEW.store_id;
    IF NEW.status = 'CANCELLED' THEN
      IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.count.do', st.unit_id) THEN
        RAISE EXCEPTION 'a count is cancelled by someone whose grant covers the store''s unit' USING ERRCODE = 'HIS38';
      END IF;
    ELSIF NEW.status IN ('SUBMITTED', 'CLOSED') THEN
      IF NOT public.pharmacy_covers_unit(uid, 'pharmacy.count.do', st.unit_id) THEN
        RAISE EXCEPTION 'a count is submitted by someone whose grant covers the store''s unit' USING ERRCODE = 'HIS38';
      END IF;
      IF EXISTS (SELECT 1 FROM public.pharmacy_count_line l WHERE l.count_id = NEW.id AND l.counted_units IS NULL) THEN
        RAISE EXCEPTION 'every line of a count is counted before it is submitted' USING ERRCODE = 'HIS38';
      END IF;
      IF EXISTS (SELECT 1 FROM public.pharmacy_count_line l WHERE l.count_id = NEW.id AND l.counted_units <> l.system_units AND l.reason IS NULL) THEN
        RAISE EXCEPTION 'every difference of a count has its reason' USING ERRCODE = 'HIS38';
      END IF;
      IF (NEW.status = 'SUBMITTED') <> EXISTS (SELECT 1 FROM public.pharmacy_count_line l WHERE l.count_id = NEW.id AND l.counted_units <> l.system_units) THEN
        RAISE EXCEPTION 'a count with differences is submitted for approval; one without closes' USING ERRCODE = 'HIS38';
      END IF;
      IF (NEW.status = 'SUBMITTED') <> EXISTS (SELECT 1 FROM public.pharmacy_stock_adjustment a WHERE a.count_id = NEW.id AND a.status = 'PENDING') THEN
        RAISE EXCEPTION 'a submitted count has its adjustment waiting for approval' USING ERRCODE = 'HIS38';
      END IF;
    ELSE
      RAISE EXCEPTION 'an open count is submitted, closed or cancelled' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF OLD.status = 'SUBMITTED' THEN
    SELECT a.status INTO adj FROM public.pharmacy_stock_adjustment a WHERE a.count_id = NEW.id;
    IF (NEW.status = 'CLOSED' AND adj IS DISTINCT FROM 'APPROVED') OR (NEW.status = 'REJECTED' AND adj NOT IN ('REJECTED', 'WITHDRAWN')) OR NEW.status NOT IN ('CLOSED', 'REJECTED') THEN
      RAISE EXCEPTION 'a submitted count is closed or rejected as its adjustment was decided' USING ERRCODE = 'HIS38';
    END IF;
  ELSE
    RAISE EXCEPTION 'a decided count never changes' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_stock_count_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_stock_count_guard BEFORE INSERT OR UPDATE ON pharmacy_stock_count FOR EACH ROW EXECUTE FUNCTION pharmacy_stock_count_guard();

-- A count line: written with its count for a batch the store has a balance row for (of the item kind the count is limited to). It is counted blind: counted_units set by the counter; the
-- database stamps the time and the system quantity (the store's ledger total of the batch at that moment, which the service holds still by locking the batch's balance row) with it, so a
-- dispense after the counting is never a difference. A reason comes with the submit. Only while the count is OPEN.
CREATE FUNCTION pharmacy_count_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  c record;
BEGIN
  SELECT x.status, x.store_id, x.item_kind, x.version, x.created_at INTO c FROM public.pharmacy_stock_count x WHERE x.id = NEW.count_id;
  IF NOT FOUND OR c.status <> 'OPEN' THEN
    RAISE EXCEPTION 'a count line is of an open count' USING ERRCODE = 'HIS38';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF c.created_at <> now() OR NEW.counted_units IS NOT NULL OR NEW.reason IS NOT NULL THEN
      RAISE EXCEPTION 'count lines are written with their count, not yet counted' USING ERRCODE = 'HIS38';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_balance s JOIN public.drug_batch b ON b.id = s.batch_id JOIN public.drug_item i ON i.id = b.item_id
                    WHERE s.store_id = c.store_id AND s.batch_id = NEW.batch_id AND (c.item_kind IS NULL OR i.kind::text = c.item_kind)) THEN
      RAISE EXCEPTION 'a count line is a batch the store has a balance row for' USING ERRCODE = 'HIS38';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['counted_units', 'counted_at', 'system_units', 'reason', 'note', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['counted_units', 'counted_at', 'system_units', 'reason', 'note', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a count line changes only its count and its reason' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.counted_units IS DISTINCT FROM OLD.counted_units OR NEW.counted_at IS DISTINCT FROM OLD.counted_at THEN
    IF NEW.counted_units IS NULL THEN
      RAISE EXCEPTION 'a counted line stays counted' USING ERRCODE = 'HIS38';
    END IF;
    NEW.counted_at := clock_timestamp();
    SELECT coalesce(sum(k.quantity), 0) INTO NEW.system_units FROM public.stock_ledger k WHERE k.store_id = c.store_id AND k.batch_id = NEW.batch_id;
  ELSIF NEW.system_units IS DISTINCT FROM OLD.system_units THEN
    RAISE EXCEPTION 'the system quantity of a count line is set when it is counted' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.reason IS NOT NULL AND NEW.counted_units IS NULL THEN
    RAISE EXCEPTION 'a reason is for a counted line' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_count_line_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_count_line_guard BEFORE INSERT OR UPDATE ON pharmacy_count_line FOR EACH ROW EXECUTE FUNCTION pharmacy_count_line_guard();

-- A batch found that the store has no record of: noted while the count is open, by someone covering the store's unit, only when the store has no balance row for that item and batch number.
CREATE FUNCTION pharmacy_count_unrecorded_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  c record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a noted batch never changes' USING ERRCODE = 'HIS38';
  END IF;
  SELECT x.status, x.store_id, s.unit_id INTO c FROM public.pharmacy_stock_count x JOIN public.pharmacy_store s ON s.id = x.store_id WHERE x.id = NEW.count_id;
  IF NOT FOUND OR c.status <> 'OPEN' OR NOT public.pharmacy_covers_unit(public.his_current_user_id(), 'pharmacy.count.do', c.unit_id) THEN
    RAISE EXCEPTION 'a batch is noted on an open count by someone covering the store''s unit' USING ERRCODE = 'HIS38';
  END IF;
  IF EXISTS (SELECT 1 FROM public.drug_batch b JOIN public.stock_balance s ON s.batch_id = b.id AND s.store_id = c.store_id WHERE b.item_id = NEW.item_id AND b.batch_no = NEW.batch_no) THEN
    RAISE EXCEPTION 'a batch the store has a record of is counted on its line, not noted' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_count_unrecorded_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_count_unrecorded_guard BEFORE INSERT OR UPDATE ON pharmacy_count_unrecorded FOR EACH ROW EXECUTE FUNCTION pharmacy_count_unrecorded_guard();

-- =====================================================================
-- Adjustments
-- =====================================================================
-- An adjustment waits for approval (kind pharmacy.stock_adjustment; HIS37 limits the approver in the approval_request trigger). A COUNT or EXPIRED_WRITE_OFF one is proposed by someone covering
-- the store's unit (count.do), into an active MAIN, PHARMACY or OT store (a COUNT of the open count of that store); a TRANSIT_LOSS one is written in the transaction that received a transfer,
-- against the TRANSIT store. It moves only: PENDING to APPROVED, REJECTED or WITHDRAWN as its approval request says, the version moving by one.
CREATE FUNCTION pharmacy_stock_adjustment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  st record;
  c record;
  i record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' OR NEW.version <> 0 OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new adjustment waits for approval' USING ERRCODE = 'HIS38';
    END IF;
    SELECT s.kind, s.unit_id INTO st FROM public.pharmacy_store s WHERE s.id = NEW.store_id AND s.active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an adjustment is of an active store' USING ERRCODE = 'HIS38';
    END IF;
    IF NEW.source = 'TRANSIT_LOSS' THEN
      SELECT x.status, x.to_store_id, x.received_by_id, x.received_at INTO i FROM public.pharmacy_issue x WHERE x.id = NEW.issue_id;
      IF st.kind <> 'TRANSIT' OR NOT FOUND OR i.status <> 'RECEIVED' OR i.received_at <> now() OR i.received_by_id <> uid THEN
        RAISE EXCEPTION 'a transit loss is written against the transit store when the transfer is received' USING ERRCODE = 'HIS38';
      END IF;
    ELSE
      IF st.kind NOT IN ('MAIN', 'PHARMACY', 'OT') OR NOT public.pharmacy_covers_unit(uid, 'pharmacy.count.do', st.unit_id) THEN
        RAISE EXCEPTION 'a count or write-off adjustment is proposed by someone covering the store''s unit, for a store that holds stock' USING ERRCODE = 'HIS38';
      END IF;
      IF NEW.source = 'COUNT' THEN
        SELECT x.status, x.store_id INTO c FROM public.pharmacy_stock_count x WHERE x.id = NEW.count_id;
        IF NOT FOUND OR c.status <> 'OPEN' OR c.store_id <> NEW.store_id THEN
          RAISE EXCEPTION 'a count adjustment is of the open count of its store' USING ERRCODE = 'HIS38';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'version', 'decided_at', 'updated_at', 'updated_by_id'])
     OR OLD.status <> 'PENDING' OR NEW.status NOT IN ('APPROVED', 'REJECTED', 'WITHDRAWN') OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a pending adjustment is decided once, and the version moves by one' USING ERRCODE = 'HIS38';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'pharmacy.stock_adjustment' AND a.subject_id = NEW.id AND a.status::text = NEW.status) THEN
    RAISE EXCEPTION 'an adjustment is decided as its approval request says' USING ERRCODE = 'HIS38';
  END IF;
  NEW.decided_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_stock_adjustment_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_stock_adjustment_guard BEFORE INSERT OR UPDATE ON pharmacy_stock_adjustment FOR EACH ROW EXECUTE FUNCTION pharmacy_stock_adjustment_guard();

-- An adjustment has lines, its value is the sum of their values, the amount recorded for its limit check is that value, and a count adjustment has one line for each line that differs.
CREATE FUNCTION pharmacy_stock_adjustment_complete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  n int;
  total numeric;
BEGIN
  SELECT count(*), coalesce(sum(l.value_paise), 0) INTO n, total FROM public.pharmacy_adjustment_line l WHERE l.adjustment_id = NEW.id;
  IF n = 0 OR total <> NEW.value_paise THEN
    RAISE EXCEPTION 'an adjustment has lines, and its value is the sum of theirs' USING ERRCODE = 'HIS38';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_limited_amount a WHERE a.kind = 'pharmacy.stock_adjustment' AND a.subject_id = NEW.id AND a.amount_paise = NEW.value_paise) THEN
    RAISE EXCEPTION 'an adjustment is checked against its own value' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.source = 'COUNT' AND n <> (SELECT count(*) FROM public.pharmacy_count_line c WHERE c.count_id = NEW.count_id AND c.counted_units <> c.system_units) THEN
    RAISE EXCEPTION 'a count adjustment has a line for every difference of the count' USING ERRCODE = 'HIS38';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pharmacy_stock_adjustment_complete() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pharmacy_stock_adjustment_complete AFTER INSERT ON pharmacy_stock_adjustment DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pharmacy_stock_adjustment_complete();

-- An adjustment line: written with its adjustment (insert-only), on a batch the store has a balance row for (so a positive adjustment never makes stock appear for a batch the store has no
-- record of), valued at |difference| x cost per unit rounded up. A count line is the count's own difference and reason; an expired write-off takes everything of an expired batch; a transit
-- loss is exactly what a transfer's row was short, once.
CREATE FUNCTION pharmacy_adjustment_line_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
  b record;
  cl record;
  ir record;
  oh int;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an adjustment line never changes' USING ERRCODE = 'HIS38';
  END IF;
  SELECT x.source, x.store_id, x.status, x.created_at, x.count_id, x.issue_id INTO a FROM public.pharmacy_stock_adjustment x WHERE x.id = NEW.adjustment_id;
  IF NOT FOUND OR a.status <> 'PENDING' OR a.created_at <> now() THEN
    RAISE EXCEPTION 'adjustment lines are written with their adjustment' USING ERRCODE = 'HIS38';
  END IF;
  SELECT d.cost_pack_paise, d.pack_size, d.expiry_date INTO b FROM public.drug_batch d WHERE d.id = NEW.batch_id;
  SELECT s.on_hand INTO oh FROM public.stock_balance s WHERE s.store_id = a.store_id AND s.batch_id = NEW.batch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an adjustment is only on a batch the store has a balance row for' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.value_paise <> (abs(NEW.difference_units)::bigint * b.cost_pack_paise + b.pack_size - 1) / b.pack_size THEN
    RAISE EXCEPTION 'the value of an adjustment line is its units times the batch''s cost per unit, rounded up' USING ERRCODE = 'HIS38';
  END IF;
  IF a.source = 'COUNT' THEN
    SELECT c.count_id, c.batch_id, c.counted_units, c.system_units, c.reason, c.note INTO cl FROM public.pharmacy_count_line c WHERE c.id = NEW.count_line_id;
    IF NOT FOUND OR cl.count_id <> a.count_id OR cl.batch_id <> NEW.batch_id OR NEW.difference_units <> cl.counted_units - cl.system_units
       OR NEW.reason IS DISTINCT FROM cl.reason OR NEW.note IS DISTINCT FROM cl.note OR NEW.issue_row_id IS NOT NULL THEN
      RAISE EXCEPTION 'a count adjustment line is the difference and the reason of its count line' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF a.source = 'EXPIRED_WRITE_OFF' THEN
    IF NEW.reason <> 'EXPIRED' OR b.expiry_date >= public.hospital_today() OR NEW.difference_units <> -oh OR NEW.count_line_id IS NOT NULL OR NEW.issue_row_id IS NOT NULL THEN
      RAISE EXCEPTION 'a write-off takes everything of an expired batch' USING ERRCODE = 'HIS38';
    END IF;
  ELSE
    SELECT r.issue_id, r.batch_id, r.units, r.received_units INTO ir FROM public.pharmacy_issue_row r WHERE r.id = NEW.issue_row_id;
    IF NOT FOUND OR ir.issue_id <> a.issue_id OR ir.batch_id <> NEW.batch_id OR NEW.difference_units <> -(ir.units - ir.received_units) OR NEW.count_line_id IS NOT NULL THEN
      RAISE EXCEPTION 'a transit loss is exactly what the transfer row was short' USING ERRCODE = 'HIS38';
    END IF;
    IF EXISTS (SELECT 1 FROM public.pharmacy_adjustment_line o JOIN public.pharmacy_stock_adjustment oa ON oa.id = o.adjustment_id
                WHERE o.issue_row_id = NEW.issue_row_id AND oa.status IN ('PENDING', 'APPROVED')) THEN
      RAISE EXCEPTION 'a transit loss is written off once' USING ERRCODE = 'HIS38';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pharmacy_adjustment_line_guard() FROM PUBLIC;
CREATE TRIGGER pharmacy_adjustment_line_guard BEFORE INSERT OR UPDATE ON pharmacy_adjustment_line FOR EACH ROW EXECUTE FUNCTION pharmacy_adjustment_line_guard();

-- =====================================================================
-- The ledger guard: stock_ledger_guard from 20261219221000, plus ISSUE, TRANSFER_OUT, TRANSFER_IN and ADJUSTMENT, each checked against its document (batch, store, sign, quantity, once per
-- source: the ledger's unique (reason, source_id)), and the TRANSIT store kept for transfers and their adjustments only.
-- =====================================================================
CREATE OR REPLACE FUNCTION stock_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  src record;
  leg record;
  st_kind text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the stock ledger is append-only' USING ERRCODE = 'HIS17';
  END IF;
  SELECT s.kind::text INTO st_kind FROM public.pharmacy_store s WHERE s.id = NEW.store_id;
  IF st_kind = 'TRANSIT' AND NEW.reason NOT IN ('TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT') THEN
    RAISE EXCEPTION 'the transit store holds stock that is on its way: only transfers and their adjustments move it' USING ERRCODE = 'HIS38';
  END IF;
  IF NEW.reason = 'RECEIPT' THEN
    SELECT l.batch_id, l.quantity AS qty, r.store_id INTO src
      FROM public.goods_receipt_line l JOIN public.goods_receipt r ON r.id = l.receipt_id WHERE l.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id OR NEW.quantity <> src.qty THEN
      RAISE EXCEPTION 'a receipt movement is the quantity of its receipt line' USING ERRCODE = 'HIS17';
    END IF;
  ELSIF NEW.reason = 'ISSUE' THEN
    -- Slice 29: units out of the main store to a consuming unit, of an issue row (created in this transaction).
    SELECT r.batch_id, r.units, r.created_at, i.to_store_id INTO src FROM public.pharmacy_issue_row r JOIN public.pharmacy_issue i ON i.id = r.issue_id WHERE r.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.to_store_id IS NOT NULL OR st_kind <> 'MAIN' OR NEW.quantity <> -src.units OR src.created_at <> now() THEN
      RAISE EXCEPTION 'an issue movement takes the issue row''s units out of the main store' USING ERRCODE = 'HIS17';
    END IF;
  ELSIF NEW.reason IN ('TRANSFER_OUT', 'TRANSFER_IN') THEN
    -- Slice 29: a transfer in two steps. Step one (source = the issue row's id): out of the main store, into TRANSIT, the row's units. Step two (source = the row's leg2_id): out of TRANSIT
    -- and into the receiving store, the units the store received, in the transaction of the receipt.
    SELECT r.batch_id, r.units, r.received_units, r.created_at, i.to_store_id, i.status, i.received_at INTO src
      FROM public.pharmacy_issue_row r JOIN public.pharmacy_issue i ON i.id = r.issue_id WHERE r.id = NEW.source_id;
    IF FOUND THEN
      IF src.batch_id <> NEW.batch_id OR src.to_store_id IS NULL OR src.created_at <> now() THEN
        RAISE EXCEPTION 'a transfer movement is of an issue row of an issue to a store' USING ERRCODE = 'HIS17';
      END IF;
      IF NEW.reason = 'TRANSFER_OUT' THEN
        IF st_kind <> 'MAIN' OR NEW.quantity <> -src.units THEN
          RAISE EXCEPTION 'a transfer takes the row''s units out of the main store' USING ERRCODE = 'HIS17';
        END IF;
      ELSE
        IF st_kind <> 'TRANSIT' OR NEW.quantity <> src.units
           OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'TRANSFER_OUT' AND k.source_id = NEW.source_id) THEN
          RAISE EXCEPTION 'a transfer puts the row''s units into transit once they left the main store' USING ERRCODE = 'HIS17';
        END IF;
      END IF;
    ELSE
      SELECT r.batch_id, r.received_units, i.to_store_id, i.status, i.received_at INTO leg
        FROM public.pharmacy_issue_row r JOIN public.pharmacy_issue i ON i.id = r.issue_id WHERE r.leg2_id = NEW.source_id;
      IF NOT FOUND OR leg.batch_id <> NEW.batch_id OR leg.status <> 'RECEIVED' OR leg.received_at <> now() OR coalesce(leg.received_units, 0) < 1 THEN
        RAISE EXCEPTION 'a transfer movement is of an issue row of a transfer received now' USING ERRCODE = 'HIS17';
      END IF;
      IF NEW.reason = 'TRANSFER_OUT' THEN
        IF st_kind <> 'TRANSIT' OR NEW.quantity <> -leg.received_units THEN
          RAISE EXCEPTION 'a receipt takes the units received out of transit' USING ERRCODE = 'HIS17';
        END IF;
      ELSE
        IF NEW.store_id <> leg.to_store_id OR NEW.quantity <> leg.received_units
           OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'TRANSFER_OUT' AND k.source_id = NEW.source_id) THEN
          RAISE EXCEPTION 'a receipt puts the units received into the receiving store once they left transit' USING ERRCODE = 'HIS17';
        END IF;
      END IF;
    END IF;
  ELSIF NEW.reason = 'ADJUSTMENT' THEN
    -- Slice 29: an approved adjustment line, in the transaction of its approval, into its store and batch, as many units as the line says (signed). A positive adjustment only on a batch the store
    -- has a balance row for: stock appears only by receipt or transfer.
    SELECT l.batch_id, l.difference_units AS qty, a.store_id, a.status, a.decided_at INTO src
      FROM public.pharmacy_adjustment_line l JOIN public.pharmacy_stock_adjustment a ON a.id = l.adjustment_id WHERE l.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id OR NEW.quantity <> src.qty OR src.status <> 'APPROVED' OR src.decided_at <> now() THEN
      RAISE EXCEPTION 'an adjustment movement is the signed units of a line of an adjustment approved now' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.quantity > 0 AND NOT EXISTS (SELECT 1 FROM public.stock_balance s WHERE s.store_id = NEW.store_id AND s.batch_id = NEW.batch_id) THEN
      RAISE EXCEPTION 'a positive adjustment is only on a batch the store has a balance row for' USING ERRCODE = 'HIS38';
    END IF;
  ELSIF NEW.reason IN ('IP_DISPENSE', 'IP_DISPENSE_CANCEL') THEN
    -- Slice 20: a ward line's units out (while the line stands) and back in (once it is cancelled and its IP_DISPENSE row exists).
    SELECT l.batch_id, l.quantity AS qty, d.store_id, l.cancelled_at INTO src
      FROM public.ip_dispense_line l JOIN public.ip_dispense d ON d.id = l.dispense_id WHERE l.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'a ward dispense movement is of its line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'IP_DISPENSE' THEN
      IF NEW.quantity <> -src.qty OR src.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'a ward dispense takes the line''s quantity out while the line stands' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.cancelled_at IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'IP_DISPENSE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled ward line puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  ELSIF NEW.reason IN ('OT_USE', 'OT_USE_CANCEL') THEN
    -- Slice 22: an item line's units out of the OT store (while the line stands) and back in (once it is cancelled and its OT_USE row exists).
    SELECT u.batch_id, u.units AS qty, u.status, st.id AS store_id INTO src
      FROM public.ot_item_use u CROSS JOIN public.pharmacy_store st WHERE u.id = NEW.source_id AND st.code = 'OT';
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'an OT item movement is of its line''s batch and the OT store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'OT_USE' THEN
      IF NEW.quantity <> -src.qty OR src.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'an OT item use takes the line''s units out while the line stands' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.status <> 'CANCELLED'
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'OT_USE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled OT item line puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  ELSIF NEW.reason = 'IP_RETURN' THEN
    -- Slice 20: the units a pharmacist checked back on the shelf, into the line's batch (not expired) and store.
    SELECT l.batch_id, d.store_id, r.status, r.restocked, b.expiry_date INTO src
      FROM public.ip_med_return r JOIN public.ip_dispense_line l ON l.id = r.line_id JOIN public.ip_dispense d ON d.id = l.dispense_id
      JOIN public.drug_batch b ON b.id = l.batch_id WHERE r.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id OR src.status <> 'CHECKED' OR src.restocked < 1 OR NEW.quantity <> src.restocked THEN
      RAISE EXCEPTION 'a return puts back the units the pharmacist checked back on the shelf, into the line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF src.expiry_date < public.hospital_today() THEN
      RAISE EXCEPTION 'units of an expired batch never go back on the shelf' USING ERRCODE = 'HIS17';
    END IF;
  ELSE
    SELECT x.batch_id, x.quantity AS qty, d.store_id, d.status INTO src
      FROM public.dispense_line_batch x JOIN public.dispense_line l ON l.id = x.line_id JOIN public.dispense d ON d.id = l.dispense_id
     WHERE x.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'a dispense movement is of its dispense line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'DISPENSE' THEN
      IF NEW.quantity <> -src.qty OR src.status <> 'PREPARED' THEN
        RAISE EXCEPTION 'a dispense takes the line''s quantity out while the dispense is prepared' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.status <> 'CANCELLED'
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'DISPENSE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled dispense puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  END IF;
  -- UPDATE first: an INSERT ... ON CONFLICT checks the CHECK (on_hand >= 0) on the proposed row before it resolves
  -- the conflict, so a negative movement would always fail. A first movement of a batch inserts; a racing first
  -- movement of the same batch (two receipts) falls back to the update.
  UPDATE public.stock_balance SET on_hand = on_hand + NEW.quantity WHERE store_id = NEW.store_id AND batch_id = NEW.batch_id;
  IF NOT FOUND THEN
    BEGIN
      INSERT INTO public.stock_balance (store_id, batch_id, on_hand, created_by_id) VALUES (NEW.store_id, NEW.batch_id, NEW.quantity, public.his_current_user_id());
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.stock_balance SET on_hand = on_hand + NEW.quantity WHERE store_id = NEW.store_id AND batch_id = NEW.batch_id;
    END;
  END IF;
  RETURN NEW;
END $$;
