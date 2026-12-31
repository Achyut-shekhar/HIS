-- CreateTable
CREATE TABLE "ip_handover" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "unit_id" UUID NOT NULL,
    "shift_date" DATE NOT NULL,
    "shift" VARCHAR(8) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by_staff_id" UUID,
    "accepted_at" TIMESTAMPTZ(6),
    "accepted_by_staff_id" UUID,
    "accept_comment" VARCHAR(300),
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_staff_id" UUID,
    "close_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_handover_note" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "handover_id" UUID NOT NULL,
    "admission_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "situation" VARCHAR(500) NOT NULL,
    "background" VARCHAR(500),
    "assessment" VARCHAR(500),
    "recommendation" VARCHAR(500),
    "written_by_staff_id" UUID NOT NULL,
    "written_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "author_staff_ids" UUID[],
    "ews_score" INTEGER,
    "ews_band" VARCHAR(12),
    "missed_doses" INTEGER,
    "diet_summary" VARCHAR(200),
    "in_ward_at_submit" BOOLEAN,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_handover_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_handover_addendum" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "note_id" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "written_by_staff_id" UUID NOT NULL,
    "written_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_handover_addendum_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ip_handover_shift_date_idx" ON "ip_handover"("shift_date");

-- CreateIndex
CREATE UNIQUE INDEX "ip_handover_one_per_unit_shift" ON "ip_handover"("unit_id", "shift_date", "shift");

-- CreateIndex
CREATE INDEX "ip_handover_note_admission_id_idx" ON "ip_handover_note"("admission_id");

-- CreateIndex
CREATE INDEX "ip_handover_note_patient_id_idx" ON "ip_handover_note"("patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "ip_handover_note_one_per_patient" ON "ip_handover_note"("handover_id", "admission_id");

-- CreateIndex
CREATE INDEX "ip_handover_addendum_note_id_written_at_idx" ON "ip_handover_addendum"("note_id", "written_at");

-- AddForeignKey
ALTER TABLE "ip_handover" ADD CONSTRAINT "ip_handover_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover" ADD CONSTRAINT "ip_handover_submitted_by_staff_id_fkey" FOREIGN KEY ("submitted_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover" ADD CONSTRAINT "ip_handover_accepted_by_staff_id_fkey" FOREIGN KEY ("accepted_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover" ADD CONSTRAINT "ip_handover_closed_by_staff_id_fkey" FOREIGN KEY ("closed_by_staff_id") REFERENCES "staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover_note" ADD CONSTRAINT "ip_handover_note_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "ip_handover"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover_note" ADD CONSTRAINT "ip_handover_note_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover_note" ADD CONSTRAINT "ip_handover_note_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover_note" ADD CONSTRAINT "ip_handover_note_written_by_staff_id_fkey" FOREIGN KEY ("written_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover_addendum" ADD CONSTRAINT "ip_handover_addendum_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "ip_handover_note"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_handover_addendum" ADD CONSTRAINT "ip_handover_addendum_written_by_staff_id_fkey" FOREIGN KEY ("written_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- =====================================================================
-- Hand-written (slice 21, H3 and H11): nursing handover. The database repeats the rules the API checks (HIS29), so a wrong write fails
-- even from a console: a handover is a draft until it is submitted, its notes freeze with it, addenda are append-only, the states only
-- move DRAFT -> SUBMITTED -> ACCEPTED | CLOSED (or DRAFT -> CLOSED), and the accepter is not the submitter and wrote no note.
-- The windows in time (submit 60 minutes before the shift ends, accept 30 minutes before, addenda 48 hours after) are the API's: they
-- are read at the app's clock, which the tests move.
-- =====================================================================

-- ---- Shapes
ALTER TABLE ip_handover
  ADD CONSTRAINT ip_handover_shape CHECK (
    shift IN ('MORNING', 'EVENING', 'NIGHT') AND status IN ('DRAFT', 'SUBMITTED', 'ACCEPTED', 'CLOSED') AND version >= 0
    AND (accept_comment IS NULL OR (his_is_clean_text(accept_comment) AND char_length(accept_comment) BETWEEN 1 AND 300))
    AND (close_reason IS NULL OR (his_is_clean_text(close_reason) AND char_length(close_reason) BETWEEN 3 AND 300))
    AND (submitted_at IS NULL) = (submitted_by_staff_id IS NULL)
    AND (accepted_at IS NULL) = (accepted_by_staff_id IS NULL)
    AND (closed_at IS NULL) = (closed_by_staff_id IS NULL)
    AND CASE status
      WHEN 'DRAFT' THEN submitted_at IS NULL AND accepted_at IS NULL AND closed_at IS NULL AND accept_comment IS NULL AND close_reason IS NULL
      WHEN 'SUBMITTED' THEN submitted_at IS NOT NULL AND accepted_at IS NULL AND closed_at IS NULL AND accept_comment IS NULL AND close_reason IS NULL
      WHEN 'ACCEPTED' THEN submitted_at IS NOT NULL AND accepted_at IS NOT NULL AND closed_at IS NULL AND close_reason IS NULL
      ELSE closed_at IS NOT NULL AND close_reason IS NOT NULL AND accepted_at IS NULL AND accept_comment IS NULL
    END);

ALTER TABLE ip_handover_note
  ADD CONSTRAINT ip_handover_note_shape CHECK (
    his_is_clean_text(situation) AND char_length(situation) BETWEEN 1 AND 500
    AND (background IS NULL OR (his_is_clean_text(background) AND char_length(background) BETWEEN 1 AND 500))
    AND (assessment IS NULL OR (his_is_clean_text(assessment) AND char_length(assessment) BETWEEN 1 AND 500))
    AND (recommendation IS NULL OR (his_is_clean_text(recommendation) AND char_length(recommendation) BETWEEN 1 AND 500))
    AND version >= 0 AND author_staff_ids IS NOT NULL AND cardinality(author_staff_ids) >= 1 AND written_by_staff_id = ANY(author_staff_ids)
    -- The frozen facts are filled together, once, at submission.
    AND (CASE WHEN in_ward_at_submit IS NULL
           THEN ews_score IS NULL AND ews_band IS NULL AND missed_doses IS NULL AND diet_summary IS NULL
           ELSE (ews_score IS NULL) = (ews_band IS NULL)
        END)
    AND (ews_score IS NULL OR ews_score BETWEEN 0 AND 100)
    AND (ews_band IS NULL OR ews_band IN ('ZERO', 'LOW', 'LOW_MEDIUM', 'MEDIUM', 'HIGH'))
    AND (missed_doses IS NULL OR missed_doses >= 0)
    AND (diet_summary IS NULL OR (his_is_clean_text(diet_summary) AND char_length(diet_summary) BETWEEN 1 AND 200)));

ALTER TABLE ip_handover_addendum
  ADD CONSTRAINT ip_handover_addendum_shape CHECK (his_is_clean_text(text) AND char_length(text) BETWEEN 1 AND 500);

-- ---- Who may act for a unit: the user's LIVE grant of the permission, hospital-wide or for this unit (his_mlc_has_permission is not
-- callable by his_app, so the guards go through this wrapper), the staff record active or on notice.
CREATE FUNCTION ipd_unit_may(p_unit uuid, p_user uuid, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT coalesce((
    SELECT public.his_mlc_has_permission(u.id, p_permission, p_unit)
      FROM public.app_user u JOIN public.staff s ON s.id = u.staff_id
     WHERE u.id = p_user AND s.status IN ('ACTIVE', 'NOTICE')), false)
$$;
REVOKE ALL ON FUNCTION ipd_unit_may(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ipd_unit_may(uuid, uuid, text) TO his_app;

-- ---- The handover (HIS29). INSERT: a DRAFT by a ward nurse of the unit (inpatient.handover.write), or a CLOSED row by the holder of
-- inpatient.handover.oversee for a shift that had no handover; the unit is a ward or ICU. The times and the people are stamped here.
-- UPDATE: only the state move, as H3.6 allows; the accepter is not the submitter and wrote no note of it; submitting needs every note's
-- frozen facts filled; each change moves the version by one.
CREATE FUNCTION ip_handover_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  kind text;
  free_cols text[] := ARRAY['status', 'submitted_at', 'submitted_by_staff_id', 'accepted_at', 'accepted_by_staff_id', 'accept_comment',
                            'closed_at', 'closed_by_staff_id', 'close_reason', 'version', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a handover is changed by a signed-in member of staff' USING ERRCODE = 'HIS29';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT un.kind::text INTO kind FROM public.unit un WHERE un.id = NEW.unit_id;
    IF kind IS NULL OR kind NOT IN ('WARD', 'ICU') THEN
      RAISE EXCEPTION 'a handover is of a ward or ICU unit' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.version <> 0 THEN
      RAISE EXCEPTION 'a new handover has version 0' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.status = 'DRAFT' THEN
      IF NOT public.ipd_unit_may(NEW.unit_id, uid, 'inpatient.handover.write') THEN
        RAISE EXCEPTION 'a handover is started by a ward nurse of the unit' USING ERRCODE = 'HIS29';
      END IF;
    ELSIF NEW.status = 'CLOSED' THEN
      IF NOT public.ipd_unit_may(NEW.unit_id, uid, 'inpatient.handover.oversee') THEN
        RAISE EXCEPTION 'a handover is closed by the nursing superintendent' USING ERRCODE = 'HIS29';
      END IF;
      IF NEW.submitted_at IS NOT NULL OR NEW.accepted_at IS NOT NULL THEN
        RAISE EXCEPTION 'a handover created closed was never submitted' USING ERRCODE = 'HIS29';
      END IF;
      NEW.closed_at := now();
      NEW.closed_by_staff_id := acting;
    ELSE
      RAISE EXCEPTION 'a new handover is a draft, or created closed' USING ERRCODE = 'HIS29';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF (to_jsonb(NEW) - free_cols) IS DISTINCT FROM (to_jsonb(OLD) - free_cols) THEN
    RAISE EXCEPTION 'only the state of a handover changes' USING ERRCODE = 'HIS29';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a handover moves its version by one' USING ERRCODE = 'HIS29';
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status = 'SUBMITTED' THEN
    IF NOT public.ipd_unit_may(OLD.unit_id, uid, 'inpatient.handover.write') THEN
      RAISE EXCEPTION 'a handover is handed over by a ward nurse of the unit' USING ERRCODE = 'HIS29';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_handover_note n WHERE n.handover_id = OLD.id AND n.in_ward_at_submit IS NULL) THEN
      RAISE EXCEPTION 'every note is given its facts when the handover is handed over' USING ERRCODE = 'HIS29';
    END IF;
    NEW.submitted_at := now();
    NEW.submitted_by_staff_id := acting;
  ELSIF OLD.status = 'SUBMITTED' AND NEW.status = 'ACCEPTED' THEN
    IF NOT public.ipd_unit_may(OLD.unit_id, uid, 'inpatient.handover.write') THEN
      RAISE EXCEPTION 'a handover is accepted by a ward nurse of the unit' USING ERRCODE = 'HIS29';
    END IF;
    IF acting = OLD.submitted_by_staff_id THEN
      RAISE EXCEPTION 'the nurse who handed a handover over does not accept it' USING ERRCODE = 'HIS29';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ip_handover_note n WHERE n.handover_id = OLD.id AND acting = ANY(n.author_staff_ids)) THEN
      RAISE EXCEPTION 'a nurse who wrote a note of a handover does not accept it' USING ERRCODE = 'HIS29';
    END IF;
    NEW.accepted_at := now();
    NEW.accepted_by_staff_id := acting;
  ELSIF OLD.status IN ('DRAFT', 'SUBMITTED') AND NEW.status = 'CLOSED' THEN
    IF NOT public.ipd_unit_may(OLD.unit_id, uid, 'inpatient.handover.oversee') THEN
      RAISE EXCEPTION 'a handover is closed by the nursing superintendent' USING ERRCODE = 'HIS29';
    END IF;
    NEW.closed_at := now();
    NEW.closed_by_staff_id := acting;
  ELSE
    RAISE EXCEPTION 'a handover moves only draft, submitted, then accepted or closed (or draft to closed)' USING ERRCODE = 'HIS29';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ip_handover_guard BEFORE INSERT OR UPDATE ON ip_handover FOR EACH ROW EXECUTE FUNCTION ip_handover_guard();
REVOKE ALL ON FUNCTION ip_handover_guard() FROM PUBLIC;

-- ---- A note (HIS29). INSERT: in a DRAFT, for a patient IN_WARD in a bed of the handover's unit, by a ward nurse of that unit, who becomes
-- its author; no frozen facts yet. UPDATE, while the handover is a DRAFT only: a new text by a ward nurse of the unit (the last author
-- moves and is added to author_staff_ids, who ever wrote on the handover), or the frozen facts, filled once, which ends editing.
CREATE FUNCTION ip_handover_note_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  h record;
  adm record;
  text_cols text[] := ARRAY['situation', 'background', 'assessment', 'recommendation', 'written_by_staff_id', 'written_at', 'author_staff_ids', 'version', 'updated_at', 'updated_by_id'];
  fact_cols text[] := ARRAY['ews_score', 'ews_band', 'missed_doses', 'diet_summary', 'in_ward_at_submit', 'version', 'updated_at', 'updated_by_id'];
BEGIN
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL THEN
    RAISE EXCEPTION 'a handover note is written by a signed-in member of staff' USING ERRCODE = 'HIS29';
  END IF;
  SELECT x.id, x.unit_id, x.status INTO h FROM public.ip_handover x WHERE x.id = NEW.handover_id;
  IF NOT FOUND OR h.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'the notes of a handover that is not a draft are frozen' USING ERRCODE = 'HIS29';
  END IF;
  IF NOT public.ipd_unit_may(h.unit_id, uid, 'inpatient.handover.write') THEN
    RAISE EXCEPTION 'a handover note is written by a ward nurse of the unit' USING ERRCODE = 'HIS29';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT a.status::text AS status, a.patient_id, b.unit_id INTO adm
      FROM public.admission a
      LEFT JOIN public.bed_stay st ON st.admission_id = a.id AND st.ended_at IS NULL AND st.voided_at IS NULL
      LEFT JOIN public.bed b ON b.id = st.bed_id
     WHERE a.id = NEW.admission_id;
    IF NOT FOUND OR adm.status <> 'IN_WARD' OR adm.unit_id IS DISTINCT FROM h.unit_id THEN
      RAISE EXCEPTION 'a handover note is for a patient in a bed of the unit' USING ERRCODE = 'HIS29';
    END IF;
    IF adm.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a handover note is for its admission''s patient' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.version <> 0 OR NEW.in_ward_at_submit IS NOT NULL THEN
      RAISE EXCEPTION 'a new note has version 0 and no frozen facts' USING ERRCODE = 'HIS29';
    END IF;
    IF NEW.written_by_staff_id <> acting THEN
      RAISE EXCEPTION 'a note is written by the signed-in nurse' USING ERRCODE = 'HIS29';
    END IF;
    NEW.written_at := now();
    NEW.author_staff_ids := ARRAY[acting];
    RETURN NEW;
  END IF;
  -- UPDATE
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a note moves its version by one' USING ERRCODE = 'HIS29';
  END IF;
  IF OLD.in_ward_at_submit IS NOT NULL THEN
    RAISE EXCEPTION 'a note with its frozen facts never changes' USING ERRCODE = 'HIS29';
  END IF;
  IF NEW.in_ward_at_submit IS NOT NULL THEN
    IF (to_jsonb(NEW) - fact_cols) IS DISTINCT FROM (to_jsonb(OLD) - fact_cols) THEN
      RAISE EXCEPTION 'the frozen facts are filled without changing the note' USING ERRCODE = 'HIS29';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - text_cols) IS DISTINCT FROM (to_jsonb(OLD) - text_cols) THEN
    RAISE EXCEPTION 'only the text of a note changes' USING ERRCODE = 'HIS29';
  END IF;
  IF NEW.written_by_staff_id <> acting THEN
    RAISE EXCEPTION 'a note is rewritten by the signed-in nurse' USING ERRCODE = 'HIS29';
  END IF;
  NEW.written_at := now();
  NEW.author_staff_ids := (SELECT array_agg(DISTINCT x) FROM unnest(OLD.author_staff_ids || acting) AS x);
  RETURN NEW;
END $$;
CREATE TRIGGER ip_handover_note_guard BEFORE INSERT OR UPDATE ON ip_handover_note FOR EACH ROW EXECUTE FUNCTION ip_handover_note_guard();
REVOKE ALL ON FUNCTION ip_handover_note_guard() FROM PUBLIC;

-- ---- An addendum (HIS29): insert-only, to a note of a handover that was submitted, by a ward nurse of the unit or the holder of
-- inpatient.handover.oversee, who is its writer. Never changed (no UPDATE grant either).
CREATE FUNCTION ip_handover_addendum_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  uid uuid := public.his_current_user_id();
  acting uuid;
  h record;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'an addendum is never changed' USING ERRCODE = 'HIS29';
  END IF;
  SELECT u.staff_id INTO acting FROM public.app_user u WHERE u.id = uid;
  IF acting IS NULL OR NEW.written_by_staff_id <> acting THEN
    RAISE EXCEPTION 'an addendum is written by the signed-in member of staff' USING ERRCODE = 'HIS29';
  END IF;
  SELECT x.unit_id, x.submitted_at INTO h
    FROM public.ip_handover_note n JOIN public.ip_handover x ON x.id = n.handover_id WHERE n.id = NEW.note_id;
  IF NOT FOUND OR h.submitted_at IS NULL THEN
    RAISE EXCEPTION 'an addendum is added to a note of a handover that was submitted' USING ERRCODE = 'HIS29';
  END IF;
  IF NOT (public.ipd_unit_may(h.unit_id, uid, 'inpatient.handover.write') OR public.ipd_unit_may(h.unit_id, uid, 'inpatient.handover.oversee')) THEN
    RAISE EXCEPTION 'an addendum is added by a ward nurse of the unit or the nursing superintendent' USING ERRCODE = 'HIS29';
  END IF;
  NEW.written_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER ip_handover_addendum_guard BEFORE INSERT OR UPDATE ON ip_handover_addendum FOR EACH ROW EXECUTE FUNCTION ip_handover_addendum_guard();
REVOKE ALL ON FUNCTION ip_handover_addendum_guard() FROM PUBLIC;

SELECT his_enable_audit('ip_handover', 'full');
SELECT his_enable_audit('ip_handover_note', 'full');
SELECT his_enable_audit('ip_handover_addendum', 'full');

REVOKE ALL ON ip_handover, ip_handover_note, ip_handover_addendum FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON ip_handover, ip_handover_note, ip_handover_addendum TO his_app;
GRANT UPDATE (status, submitted_at, submitted_by_staff_id, accepted_at, accepted_by_staff_id, accept_comment, closed_at, closed_by_staff_id, close_reason, version) ON ip_handover TO his_app;
GRANT UPDATE (situation, background, assessment, recommendation, written_by_staff_id, written_at, author_staff_ids, ews_score, ews_band, missed_doses, diet_summary, in_ward_at_submit, version) ON ip_handover_note TO his_app;
-- Clinical: no access for his_report. The addendum has no UPDATE and no DELETE at all.
