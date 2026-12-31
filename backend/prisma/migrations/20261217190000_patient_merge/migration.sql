-- CreateTable
CREATE TABLE "patient_merge_proposal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "survivor_id" UUID NOT NULL,
    "merged_id" UUID NOT NULL,
    "survivor_version" INTEGER NOT NULL,
    "merged_version" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "acknowledged_warnings" TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "patient_merge_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_merge" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "survivor_id" UUID NOT NULL,
    "merged_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "merge_request_id" UUID NOT NULL,
    "merged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversal_request_id" UUID,
    "reversed_at" TIMESTAMPTZ(6),
    "reversal_reason" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "patient_merge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_merge_moved_row" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "seq" BIGSERIAL NOT NULL,
    "merge_id" UUID NOT NULL,
    "table_name" VARCHAR(40) NOT NULL,
    "row_id" UUID NOT NULL,
    "column_name" VARCHAR(40) NOT NULL,
    "from_value" VARCHAR(40),
    "to_value" VARCHAR(40),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "patient_merge_moved_row_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_unmerge_proposal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "merge_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "patient_unmerge_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_merge_proposal_survivor_id_idx" ON "patient_merge_proposal"("survivor_id");

-- CreateIndex
CREATE INDEX "patient_merge_proposal_merged_id_idx" ON "patient_merge_proposal"("merged_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_merge_merge_request_id_key" ON "patient_merge"("merge_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_merge_reversal_request_id_key" ON "patient_merge"("reversal_request_id");

-- CreateIndex
CREATE INDEX "patient_merge_survivor_id_idx" ON "patient_merge"("survivor_id");

-- CreateIndex
CREATE INDEX "patient_merge_merged_id_idx" ON "patient_merge"("merged_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_merge_one_unreversed" ON "patient_merge"("merged_id") WHERE (reversed_at IS NULL);

-- CreateIndex
CREATE INDEX "patient_merge_moved_row_merge_id_seq_idx" ON "patient_merge_moved_row"("merge_id", "seq");

-- CreateIndex
CREATE INDEX "patient_unmerge_proposal_merge_id_idx" ON "patient_unmerge_proposal"("merge_id");

-- AddForeignKey
ALTER TABLE "patient_merge_proposal" ADD CONSTRAINT "patient_merge_proposal_survivor_id_fkey" FOREIGN KEY ("survivor_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge_proposal" ADD CONSTRAINT "patient_merge_proposal_merged_id_fkey" FOREIGN KEY ("merged_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge" ADD CONSTRAINT "patient_merge_survivor_id_fkey" FOREIGN KEY ("survivor_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge" ADD CONSTRAINT "patient_merge_merged_id_fkey" FOREIGN KEY ("merged_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_merge_moved_row" ADD CONSTRAINT "patient_merge_moved_row_merge_id_fkey" FOREIGN KEY ("merge_id") REFERENCES "patient_merge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_unmerge_proposal" ADD CONSTRAINT "patient_unmerge_proposal_merge_id_fkey" FOREIGN KEY ("merge_id") REFERENCES "patient_merge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written (slice 15, patient merge): shape CHECKs, audit, grants, the family function and the HIS22 guards.
-- =====================================================================

-- 1. Shapes.
ALTER TABLE patient_merge_proposal ADD CONSTRAINT patient_merge_proposal_shape CHECK (
  survivor_id <> merged_id AND survivor_version >= 0 AND merged_version >= 0
  AND char_length(reason) BETWEEN 3 AND 500 AND his_is_clean_text(reason)
  AND acknowledged_warnings IS NOT NULL AND cardinality(acknowledged_warnings) <= 4);
ALTER TABLE patient_merge ADD CONSTRAINT patient_merge_shape CHECK (
  survivor_id <> merged_id AND version >= 0 AND char_length(reason) BETWEEN 3 AND 500 AND his_is_clean_text(reason)
  AND (reversal_request_id IS NULL) = (reversed_at IS NULL) AND (reversed_at IS NULL) = (reversal_reason IS NULL)
  AND (reversal_reason IS NULL OR (char_length(reversal_reason) BETWEEN 3 AND 500 AND his_is_clean_text(reversal_reason)))
  AND (reversal_request_id IS NULL OR reversal_request_id <> merge_request_id));
ALTER TABLE patient_merge_moved_row ADD CONSTRAINT patient_merge_moved_row_shape CHECK (
  ((table_name = 'patient' AND column_name IN ('status', 'merged_into_id'))
    OR (table_name IN ('patient_identifier', 'patient_allergy') AND column_name = 'patient_id')
    OR (table_name = 'patient_allergy_state' AND column_name = 'state'))
  AND from_value IS DISTINCT FROM to_value);
ALTER TABLE patient_unmerge_proposal ADD CONSTRAINT patient_unmerge_proposal_shape CHECK (char_length(reason) BETWEEN 3 AND 500 AND his_is_clean_text(reason));

-- 2. Audit and grants: no DELETE; the proposals and the log are insert-only; a merge's reversal columns are set once.
SELECT his_enable_audit('patient_merge_proposal', 'full');
SELECT his_enable_audit('patient_merge', 'full');
SELECT his_enable_audit('patient_merge_moved_row', 'full');
SELECT his_enable_audit('patient_unmerge_proposal', 'full');
REVOKE ALL ON patient_merge_proposal, patient_merge, patient_merge_moved_row, patient_unmerge_proposal FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON patient_merge_proposal, patient_merge, patient_merge_moved_row, patient_unmerge_proposal TO his_app;
GRANT UPDATE (reversal_request_id, reversed_at, reversal_reason, version) ON patient_merge TO his_app;
GRANT USAGE ON SEQUENCE patient_merge_moved_row_seq_seq TO his_app;
-- The columns a merge moves; the guards below let only an approved apply write them.
GRANT UPDATE (status, merged_into_id) ON patient TO his_app;
GRANT UPDATE (patient_id) ON patient_identifier TO his_app;
GRANT UPDATE (patient_id) ON patient_allergy TO his_app;

-- 3. The family: the survivor and every record merged into it, for either record's id (empty for an unknown id).
CREATE FUNCTION patient_family_ids(p uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(array_agg(f.id), ARRAY[]::uuid[])
    FROM public.patient p0
    JOIN public.patient f ON f.id = coalesce(p0.merged_into_id, p0.id) OR f.merged_into_id = coalesce(p0.merged_into_id, p0.id)
   WHERE p0.id = p
$$;
REVOKE ALL ON FUNCTION patient_family_ids(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION patient_family_ids(uuid) TO his_app;

-- 4. Is this transaction inside the apply of an approved request of one of these kinds, decided by the current user?
CREATE FUNCTION patient_merge_context_ok(kinds text[]) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.approval_request r
                  WHERE r.kind = ANY(kinds) AND r.status = 'APPROVED'
                    AND r.decided_by_id = public.his_current_user_id() AND r.decided_at = now())
$$;
REVOKE ALL ON FUNCTION patient_merge_context_ok(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION patient_merge_context_ok(text[]) TO his_app;

-- 5. patient: status and merged_into_id change only inside the apply of an approved merge or reversal (HIS22), and a MERGED record is read-only.
CREATE FUNCTION patient_merge_pointer_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF OLD.status = 'MERGED' AND NEW.status = 'MERGED'
     AND (to_jsonb(NEW) - ARRAY['merged_into_id', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['merged_into_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a merged record is read-only' USING ERRCODE = 'HIS22';
  END IF;
  IF NEW.status = OLD.status AND NEW.merged_into_id IS NOT DISTINCT FROM OLD.merged_into_id THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'merged_into_id', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'merged_into_id', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'a merge changes only the status and the pointer' USING ERRCODE = 'HIS22';
  END IF;
  IF OLD.status = 'ACTIVE' AND NEW.status = 'MERGED' THEN
    -- The merge: this record, into a known active record, decided by the current user in this transaction.
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id
                    WHERE r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                      AND p.merged_id = NEW.id AND p.survivor_id = NEW.merged_into_id) THEN
      RAISE EXCEPTION 'a record is merged only by an approved merge request decided by the user writing it' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient s WHERE s.id = NEW.merged_into_id AND s.status = 'ACTIVE' AND s.merged_into_id IS NULL AND NOT s.is_unknown) THEN
      RAISE EXCEPTION 'a record is merged into an active, known record that is not itself merged' USING ERRCODE = 'HIS22';
    END IF;
    IF EXISTS (SELECT 1 FROM public.patient c WHERE c.merged_into_id = NEW.id) THEN
      RAISE EXCEPTION 'records merged into this one point at the survivor first (no chains)' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF OLD.status = 'MERGED' AND NEW.status = 'MERGED' THEN
    IF NOT EXISTS (SELECT 1 FROM public.patient s WHERE s.id = NEW.merged_into_id AND s.status = 'ACTIVE' AND s.merged_into_id IS NULL) THEN
      RAISE EXCEPTION 'a merged record points at an active record that is not itself merged' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT (EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id
                     WHERE r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                       AND p.merged_id = OLD.merged_into_id AND p.survivor_id = NEW.merged_into_id)
         OR EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id
                      JOIN public.patient_merge pm ON pm.id = u.merge_id
                     WHERE r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                       AND pm.survivor_id = OLD.merged_into_id AND pm.merged_id = NEW.merged_into_id)) THEN
      RAISE EXCEPTION 'a merged record is re-pointed only by the apply of an approved merge or reversal' USING ERRCODE = 'HIS22';
    END IF;
  ELSIF OLD.status = 'MERGED' AND NEW.status = 'ACTIVE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id
                     JOIN public.patient_merge pm ON pm.id = u.merge_id
                    WHERE r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now()
                      AND pm.merged_id = NEW.id AND pm.survivor_id = OLD.merged_into_id) THEN
      RAISE EXCEPTION 'a record is reactivated only by an approved reversal decided by the user writing it' USING ERRCODE = 'HIS22';
    END IF;
  ELSE
    RAISE EXCEPTION 'this change of a record''s status is not allowed' USING ERRCODE = 'HIS22';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_merge_pointer_guard() FROM PUBLIC;
CREATE TRIGGER patient_merge_pointer_guard BEFORE UPDATE ON patient
  FOR EACH ROW EXECUTE FUNCTION patient_merge_pointer_guard();

-- 6. patient_merge: written by the apply of its own approved request only; the reversal columns are set once.
CREATE FUNCTION patient_merge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.reversal_request_id IS NOT NULL OR NEW.reversed_at IS NOT NULL OR NEW.reversal_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a new merge is not reversed' USING ERRCODE = 'HIS22';
    END IF;
    NEW.version := 0;
    IF NOT EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_merge_proposal p ON p.id = r.subject_id
                    WHERE r.id = NEW.merge_request_id AND r.kind = 'patients.merge' AND r.status = 'APPROVED'
                      AND r.decided_by_id = me AND r.decided_at = now()
                      AND p.survivor_id = NEW.survivor_id AND p.merged_id = NEW.merged_id AND p.reason = NEW.reason) THEN
      RAISE EXCEPTION 'a merge is written only by the apply of its approved request, decided by the user writing it' USING ERRCODE = 'HIS22';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['reversal_request_id', 'reversed_at', 'reversal_reason', 'version', 'updated_at', 'updated_by_id'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['reversal_request_id', 'reversed_at', 'reversal_reason', 'version', 'updated_at', 'updated_by_id']) THEN
    RAISE EXCEPTION 'what a merge is never changes' USING ERRCODE = 'HIS22';
  END IF;
  IF OLD.reversal_request_id IS NOT NULL THEN
    RAISE EXCEPTION 'a merge is reversed once' USING ERRCODE = 'HIS22';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a merge moves its version by one' USING ERRCODE = 'HIS22';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.approval_request r JOIN public.patient_unmerge_proposal u ON u.id = r.subject_id
                  WHERE r.id = NEW.reversal_request_id AND r.kind = 'patients.unmerge' AND r.status = 'APPROVED'
                    AND r.decided_by_id = me AND r.decided_at = now() AND u.merge_id = OLD.id AND u.reason = NEW.reversal_reason) THEN
    RAISE EXCEPTION 'a merge is reversed only by the apply of its approved reversal, decided by the user writing it' USING ERRCODE = 'HIS22';
  END IF;
  NEW.reversed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_merge_guard() FROM PUBLIC;
CREATE TRIGGER patient_merge_guard BEFORE INSERT OR UPDATE ON patient_merge
  FOR EACH ROW EXECUTE FUNCTION patient_merge_guard();

-- 7. The log: a row is written only inside the apply of the merge it belongs to.
CREATE FUNCTION patient_merge_moved_row_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patient_merge pm JOIN public.approval_request r ON r.id = pm.merge_request_id
                  WHERE pm.id = NEW.merge_id AND r.kind = 'patients.merge' AND r.status = 'APPROVED'
                    AND r.decided_by_id = public.his_current_user_id() AND r.decided_at = now()) THEN
    RAISE EXCEPTION 'a moved row is logged only by the apply of its own merge' USING ERRCODE = 'HIS22';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_merge_moved_row_guard() FROM PUBLIC;
CREATE TRIGGER patient_merge_moved_row_guard BEFORE INSERT ON patient_merge_moved_row
  FOR EACH ROW EXECUTE FUNCTION patient_merge_moved_row_guard();

-- 8. Every change of status, merged_into_id or patient_id has its log row (checked at commit): the merge's own row,
-- or, for a reversal, the same row read backwards. TG_ARGV holds the columns to check.
CREATE FUNCTION patient_merge_log_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
  col text;
  fromv text;
  tov text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    fromv := to_jsonb(OLD) ->> col;
    tov := to_jsonb(NEW) ->> col;
    IF fromv IS NOT DISTINCT FROM tov THEN CONTINUE; END IF;
    IF NOT (EXISTS (SELECT 1 FROM public.patient_merge_moved_row m JOIN public.patient_merge pm ON pm.id = m.merge_id
                      JOIN public.approval_request r ON r.id = pm.merge_request_id
                     WHERE m.table_name = TG_TABLE_NAME AND m.row_id = NEW.id AND m.column_name = col
                       AND m.from_value IS NOT DISTINCT FROM fromv AND m.to_value IS NOT DISTINCT FROM tov
                       AND r.kind = 'patients.merge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now())
         OR EXISTS (SELECT 1 FROM public.patient_merge_moved_row m JOIN public.patient_merge pm ON pm.id = m.merge_id
                      JOIN public.approval_request r ON r.id = pm.reversal_request_id
                     WHERE m.table_name = TG_TABLE_NAME AND m.row_id = NEW.id AND m.column_name = col
                       AND m.from_value IS NOT DISTINCT FROM tov AND m.to_value IS NOT DISTINCT FROM fromv
                       AND r.kind = 'patients.unmerge' AND r.status = 'APPROVED' AND r.decided_by_id = me AND r.decided_at = now())) THEN
      RAISE EXCEPTION 'a change of % has no logged moved row of an approved merge or reversal', col USING ERRCODE = 'HIS22';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION patient_merge_log_check() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER patient_merge_log_check AFTER UPDATE ON patient
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.merged_into_id IS DISTINCT FROM NEW.merged_into_id)
  EXECUTE FUNCTION patient_merge_log_check('status', 'merged_into_id');
CREATE CONSTRAINT TRIGGER patient_merge_log_check AFTER UPDATE ON patient_identifier
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.patient_id IS DISTINCT FROM NEW.patient_id)
  EXECUTE FUNCTION patient_merge_log_check('patient_id');
CREATE CONSTRAINT TRIGGER patient_merge_log_check AFTER UPDATE ON patient_allergy
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.patient_id IS DISTINCT FROM NEW.patient_id)
  EXECUTE FUNCTION patient_merge_log_check('patient_id');

-- 9. patient_identifier: no new identifier on a MERGED record; patient_id moves only inside a merge or reversal (to an active record).
CREATE FUNCTION patient_identifier_merge_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new identifier' USING ERRCODE = 'HIS22';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    IF NOT public.patient_merge_context_ok(ARRAY['patients.merge', 'patients.unmerge']) THEN
      RAISE EXCEPTION 'an identifier moves to another record only inside an approved merge or reversal' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'an identifier moves to an active record' USING ERRCODE = 'HIS22';
    END IF;
    IF (to_jsonb(NEW) - ARRAY['patient_id', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['patient_id', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a move changes nothing else of an identifier' USING ERRCODE = 'HIS22';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patient_identifier_merge_guard() FROM PUBLIC;
CREATE TRIGGER patient_identifier_merge_guard BEFORE INSERT OR UPDATE ON patient_identifier
  FOR EACH ROW EXECUTE FUNCTION patient_identifier_merge_guard();

-- 10. Allergies: a MERGED record takes none (HIS22; any other non-active record stays HIS14); a row moves between records only inside a merge or reversal.
CREATE OR REPLACE FUNCTION patient_allergy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'a new allergy must start ACTIVE' USING ERRCODE = 'HIS14';
    END IF;
    NEW.version := 0;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new allergy' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'allergies are recorded only on an active patient record' USING ERRCODE = 'HIS14';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    IF NOT public.patient_merge_context_ok(ARRAY['patients.merge', 'patients.unmerge']) THEN
      RAISE EXCEPTION 'an allergy moves to another record only inside an approved merge or reversal' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'an allergy moves to an active record' USING ERRCODE = 'HIS22';
    END IF;
    IF (to_jsonb(NEW) - ARRAY['patient_id', 'updated_at', 'updated_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['patient_id', 'updated_at', 'updated_by_id']) THEN
      RAISE EXCEPTION 'a move changes nothing else of an allergy' USING ERRCODE = 'HIS22';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.patient_id, NEW.substance, NEW.reaction, NEW.severity)
     IS DISTINCT FROM
     (OLD.id, OLD.patient_id, OLD.substance, OLD.reaction, OLD.severity) THEN
    RAISE EXCEPTION 'an allergy entry cannot be edited: mark it entered in error and add a new one' USING ERRCODE = 'HIS14';
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status <> 'ENTERED_IN_ERROR' THEN
    RAISE EXCEPTION 'an allergy can only move from ACTIVE to ENTERED_IN_ERROR' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an allergy moves its version by one' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION patient_allergy_state_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 0;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no allergy state' USING ERRCODE = 'HIS22';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'allergy state belongs to an active patient record' USING ERRCODE = 'HIS14';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'allergy state keeps its patient' USING ERRCODE = 'HIS14';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of allergy state moves its version by one' USING ERRCODE = 'HIS14';
  END IF;
  RETURN NEW;
END $$;

-- 11. encounter_guard: a new visit on a MERGED record is HIS22 (any other non-active record stays HIS11); a referral made before a merge
-- still becomes a visit for any record of the family. The rest of the function is unchanged (updates never look at the patient's status,
-- so work already open on a merged record's visit goes on to its end).
CREATE OR REPLACE FUNCTION public.encounter_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
    IF NEW.type = 'EMERGENCY' AND (NEW.status <> 'WAITING' OR NEW.token_no IS NOT NULL OR NEW.doctor_staff_id IS NOT NULL OR NEW.referral_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a new emergency case is WAITING, with no token, no doctor and no referral' USING ERRCODE = 'HIS21';
    END IF;
    NEW.version := 0;
    NEW.token_issued_at := CASE WHEN NEW.status = 'WAITING' AND NEW.type = 'OPD' THEN now() END;
    NEW.called_at := NULL;
    NEW.completed_at := NULL;
    NEW.cancelled_at := NULL;
    IF EXISTS (SELECT 1 FROM public.patient p WHERE p.id = NEW.patient_id AND p.status = 'MERGED') THEN
      RAISE EXCEPTION 'a merged record takes no new visit (it is read through its survivor)' USING ERRCODE = 'HIS22';
    END IF;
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
    IF NEW.type = 'OPD' AND NOT EXISTS (SELECT 1 FROM public.staff st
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
    IF NEW.referral_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.opd_referral r
                      WHERE r.id = NEW.referral_id AND r.status = 'OPEN' AND r.patient_id = ANY(public.patient_family_ids(NEW.patient_id))
                        AND r.to_department_id = NEW.department_id) THEN
        RAISE EXCEPTION 'a visit made from a referral is for its patient, in its department, while it is open' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    IF NEW.token_no IS NOT NULL THEN
      SELECT c.last_value INTO issued FROM public.number_series_counter c
       WHERE c.series = 'opd.token.' || NEW.doctor_staff_id::text AND c.period = to_char(NEW.service_date, 'YYYY-MM-DD');
      IF issued IS DISTINCT FROM NEW.token_no::bigint THEN
        RAISE EXCEPTION 'a token is the value its doctor''s counter for the day handed out' USING ERRCODE = 'HIS11';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.visit_no, NEW.type, NEW.patient_id, NEW.department_id, NEW.consultation_service_id,
      NEW.visit_type, NEW.payer_kind, NEW.price_list_id, NEW.panel_reference, NEW.service_date, NEW.referral_id)
     IS DISTINCT FROM
     (OLD.id, OLD.visit_no, OLD.type, OLD.patient_id, OLD.department_id, OLD.consultation_service_id,
      OLD.visit_type, OLD.payer_kind, OLD.price_list_id, OLD.panel_reference, OLD.service_date, OLD.referral_id)
     OR (NEW.type = 'OPD' AND NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id) THEN
    RAISE EXCEPTION 'what a visit is never changes' USING ERRCODE = 'HIS11';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a visit moves its version by one' USING ERRCODE = 'HIS11';
  END IF;
  NEW.token_issued_at := OLD.token_issued_at;
  NEW.called_at := OLD.called_at;
  NEW.completed_at := OLD.completed_at;
  NEW.cancelled_at := OLD.cancelled_at;
  NEW.not_seen_at := OLD.not_seen_at;

  IF NEW.type = 'EMERGENCY' THEN
    IF NEW.token_no IS NOT NULL OR NEW.cancel_reason IS NOT NULL OR NEW.status NOT IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') THEN
      RAISE EXCEPTION 'an emergency case has no token and is never cancelled or closed as not seen' USING ERRCODE = 'HIS21';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ed_case c WHERE c.encounter_id = OLD.id AND c.departed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'the emergency case has been handed over: nothing about it changes' USING ERRCODE = 'HIS21';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id THEN
      IF NEW.doctor_staff_id IS NULL OR acting_staff IS DISTINCT FROM NEW.doctor_staff_id OR NOT EXISTS (
           SELECT 1 FROM public.ed_doctor_assignment a JOIN public.ed_case c ON c.id = a.ed_case_id
            WHERE c.encounter_id = OLD.id AND a.doctor_staff_id = NEW.doctor_staff_id AND a.previous_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id
              AND a.assigned_at = now()) THEN
        RAISE EXCEPTION 'a case changes doctor only when that doctor takes it (the assignment is written in the same transaction)' USING ERRCODE = 'HIS21';
      END IF;
    END IF;
    IF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
      IF OLD.doctor_staff_id IS NOT NULL OR NEW.doctor_staff_id IS NULL THEN
        RAISE EXCEPTION 'a waiting case is taken by a doctor' USING ERRCODE = 'HIS21';
      END IF;
      NEW.called_at := now();
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'IN_CONSULTATION' THEN
      IF NEW.doctor_staff_id IS NOT DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
      END IF;
    ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
      IF NEW.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id OR acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
        RAISE EXCEPTION 'only the case''s doctor finishes it' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
        RAISE EXCEPTION 'a case cannot be finished without a signed consultation note' USING ERRCODE = 'HIS21';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.ed_case c JOIN public.ed_disposition d ON d.ed_case_id = c.id WHERE c.encounter_id = OLD.id) THEN
        RAISE EXCEPTION 'a case cannot be finished without its disposition' USING ERRCODE = 'HIS21';
      END IF;
      NEW.completed_at := now();
    ELSE
      RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS21';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'REGISTERED' AND NEW.status = 'WAITING' THEN
    IF NEW.token_no IS NULL OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a visit gets its token as it starts waiting' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'the day of this visit has ended: its fee is no longer collected' USING ERRCODE = 'HIS11';
    END IF;
    IF EXISTS (SELECT 1 FROM public.charge c JOIN public.price_list p ON p.id = c.price_list_id
                WHERE c.encounter_id = OLD.id AND c.entry_type = 'CHARGE' AND p.payer_type = 'CASH' AND c.amount_paise > 0
                  AND public.charge_payable_paise(c.id) > 0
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
  ELSIF OLD.status IN ('REGISTERED', 'WAITING') AND NEW.status = 'NOT_SEEN' THEN
    IF OLD.service_date >= public.hospital_today() THEN
      RAISE EXCEPTION 'a visit is closed as not seen only after its day has ended' USING ERRCODE = 'HIS11';
    END IF;
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL OR NEW.not_seen_reason IS NULL
       OR NEW.not_seen_by_id IS DISTINCT FROM public.his_current_user_id() THEN
      RAISE EXCEPTION 'a visit closed as not seen has a reason, the person who closed it and the token it had' USING ERRCODE = 'HIS11';
    END IF;
    NEW.not_seen_at := now();
  ELSIF OLD.status = 'WAITING' AND NEW.status = 'IN_CONSULTATION' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF OLD.service_date < public.hospital_today() THEN
      RAISE EXCEPTION 'a patient is called in only on the visit''s own day' USING ERRCODE = 'HIS11';
    END IF;
    NEW.called_at := now();
  ELSIF OLD.status = 'IN_CONSULTATION' AND NEW.status = 'COMPLETED' THEN
    IF NEW.token_no IS DISTINCT FROM OLD.token_no OR NEW.cancel_reason IS NOT NULL THEN
      RAISE EXCEPTION 'calling in and finishing change only the status' USING ERRCODE = 'HIS11';
    END IF;
    SELECT u.staff_id INTO acting_staff FROM public.app_user u WHERE u.id = public.his_current_user_id();
    IF acting_staff IS DISTINCT FROM OLD.doctor_staff_id THEN
      RAISE EXCEPTION 'only the visit''s own doctor calls the patient in and finishes the visit' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.consultation_note n WHERE n.encounter_id = OLD.id AND n.current_version >= 1) THEN
      RAISE EXCEPTION 'a visit cannot be finished without a signed consultation note' USING ERRCODE = 'HIS11';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.visit_outcome o WHERE o.encounter_id = OLD.id) THEN
      RAISE EXCEPTION 'a visit cannot be finished without its outcome' USING ERRCODE = 'HIS11';
    END IF;
    NEW.completed_at := now();
  ELSE
    RAISE EXCEPTION 'this status change is not allowed' USING ERRCODE = 'HIS11';
  END IF;
  RETURN NEW;
END $function$;

-- 12. rad_booking_guard: the contrast creatinine is the family's newest released one (stored on a sibling record, or newer on a sibling, counts).
-- The rest of the function is unchanged.
CREATE OR REPLACE FUNCTION rad_booking_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  me uuid := public.his_current_user_id();
  i record;
  dv record;
  m record;
  counter_value bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 0 OR NEW.status <> 'BOOKED' THEN
      RAISE EXCEPTION 'a new booking is BOOKED, version 0' USING ERRCODE = 'HIS19';
    END IF;
    SELECT it.encounter_id, it.patient_id, it.service_id INTO i FROM public.clinical_order_item it WHERE it.id = NEW.order_item_id;
    IF NOT FOUND OR i.encounter_id <> NEW.encounter_id OR i.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'a booking is of an order item of its visit and patient' USING ERRCODE = 'HIS19';
    END IF;
    IF NOT public.rad_item_bookable(NEW.order_item_id) THEN
      RAISE EXCEPTION 'a study is booked only while it is ordered and paid for (or owes nothing)' USING ERRCODE = 'HIS19';
    END IF;
    SELECT d.modality, v.slot_minutes, v.version, (SELECT max(x.version) FROM public.rad_definition_version x WHERE x.definition_id = d.id) AS newest INTO dv
      FROM public.rad_definition_version v JOIN public.rad_study_definition d ON d.id = v.definition_id
     WHERE v.id = NEW.definition_version_id AND d.service_id = i.service_id;
    IF NOT FOUND OR dv.version <> dv.newest OR dv.slot_minutes <> NEW.slot_minutes THEN
      RAISE EXCEPTION 'a booking takes the study''s newest definition and its slot length' USING ERRCODE = 'HIS19';
    END IF;
    SELECT k.modality, k.active INTO m FROM public.rad_machine k WHERE k.id = NEW.machine_id;
    IF NOT FOUND OR NOT m.active OR m.modality <> dv.modality THEN
      RAISE EXCEPTION 'a study is booked on an active machine of its modality' USING ERRCODE = 'HIS19';
    END IF;
    SELECT c.last_value INTO counter_value FROM public.number_series_counter c
     WHERE c.series = 'radiology.accession' AND c.period = substring(NEW.accession from 4 for 4);
    IF NOT FOUND OR substring(NEW.accession from 9 for 6)::bigint NOT BETWEEN 1 AND counter_value THEN
      RAISE EXCEPTION 'an accession number is a value of the gap-free accession counter' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.accession, NEW.order_item_id, NEW.encounter_id, NEW.patient_id, NEW.definition_version_id, NEW.slot_minutes, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.accession, OLD.order_item_id, OLD.encounter_id, OLD.patient_id, OLD.definition_version_id, OLD.slot_minutes, OLD.created_at) THEN
    RAISE EXCEPTION 'what a booking is never changes' USING ERRCODE = 'HIS19';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a booking moves its version by one' USING ERRCODE = 'HIS19';
  END IF;

  IF NEW.status = OLD.status THEN
    IF (NEW.machine_id, NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.machine_id, OLD.starts_at, OLD.ends_at) THEN
      -- A move.
      IF OLD.status NOT IN ('BOOKED', 'CHECKED_IN') THEN
        RAISE EXCEPTION 'a study that has started or ended is not moved' USING ERRCODE = 'HIS19';
      END IF;
      IF NEW.machine_id <> OLD.machine_id THEN
        SELECT k.modality, k.active INTO m FROM public.rad_machine k WHERE k.id = NEW.machine_id;
        IF NOT FOUND OR NOT m.active OR m.modality <> (SELECT k.modality FROM public.rad_machine k WHERE k.id = OLD.machine_id) THEN
          RAISE EXCEPTION 'a study moves to an active machine of its modality' USING ERRCODE = 'HIS19';
        END IF;
      END IF;
      IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','machine_id','starts_at','ends_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','machine_id','starts_at','ends_at']) THEN
        RAISE EXCEPTION 'a move changes nothing else' USING ERRCODE = 'HIS19';
      END IF;
    ELSIF NEW.consent_at IS NOT NULL AND OLD.consent_at IS NULL THEN
      -- The contrast consent.
      IF OLD.status <> 'CHECKED_IN' OR NOT EXISTS (SELECT 1 FROM public.rad_definition_version v WHERE v.id = OLD.definition_version_id AND v.uses_contrast) THEN
        RAISE EXCEPTION 'contrast consent is recorded at check-in, for a contrast study' USING ERRCODE = 'HIS19';
      END IF;
      IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','consent_at','consent_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','consent_at','consent_by_id']) THEN
        RAISE EXCEPTION 'recording the consent changes nothing else' USING ERRCODE = 'HIS19';
      END IF;
      NEW.consent_at := now();
      NEW.consent_by_id := me;
    ELSE
      RAISE EXCEPTION 'this change of a booking is not allowed' USING ERRCODE = 'HIS19';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'BOOKED' AND NEW.status = 'CHECKED_IN' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','id_checked_at','id_checked_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','id_checked_at','id_checked_by_id']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    NEW.id_checked_at := now();
    NEW.id_checked_by_id := me;
  ELSIF OLD.status = 'CHECKED_IN' AND NEW.status = 'STARTED' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','started_at','started_by_id','contrast_creatinine','contrast_creatinine_at','contrast_lab_result_id','contrast_report_version']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','started_at','started_by_id','contrast_creatinine','contrast_creatinine_at','contrast_lab_result_id','contrast_report_version']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clinical_order_item it WHERE it.id = OLD.order_item_id AND it.status = 'ORDERED') THEN
      RAISE EXCEPTION 'a cancelled order is not performed' USING ERRCODE = 'HIS19';
    END IF;
    IF EXISTS (SELECT 1 FROM public.rad_definition_version v WHERE v.id = OLD.definition_version_id AND v.uses_contrast) THEN
      IF OLD.consent_at IS NULL OR NEW.contrast_creatinine IS NULL THEN
        RAISE EXCEPTION 'a contrast study starts with the consent recorded and a creatinine' USING ERRCODE = 'HIS19';
      END IF;
      IF NEW.contrast_creatinine > 1.5
         OR public.hospital_today() - (NEW.contrast_creatinine_at AT TIME ZONE 'Asia/Kolkata')::date NOT BETWEEN 0 AND 30
         OR NOT EXISTS (
           SELECT 1 FROM public.lab_report_version v
             JOIN public.lab_result r ON r.id = v.result_id
             JOIN public.lab_sample s ON s.id = r.sample_id
             JOIN public.lab_report_value rv ON rv.report_id = v.id
             JOIN public.lab_test_parameter p ON p.id = rv.parameter_id
            WHERE r.id = NEW.contrast_lab_result_id AND r.patient_id = ANY(public.patient_family_ids(NEW.patient_id)) AND r.status = 'RELEASED'
              AND v.version_no = NEW.contrast_report_version AND v.version_no = r.report_version
              AND p.code = 'CREAT' AND rv.value_num = NEW.contrast_creatinine
              AND abs(extract(epoch FROM (s.collected_at - NEW.contrast_creatinine_at))) < 0.001)
         OR EXISTS (
           SELECT 1 FROM public.lab_report_version v2
             JOIN public.lab_result r2 ON r2.id = v2.result_id AND r2.status = 'RELEASED' AND v2.version_no = r2.report_version
             JOIN public.lab_sample s2 ON s2.id = r2.sample_id
             JOIN public.lab_report_value rv2 ON rv2.report_id = v2.id
             JOIN public.lab_test_parameter p2 ON p2.id = rv2.parameter_id
            WHERE r2.patient_id = ANY(public.patient_family_ids(NEW.patient_id)) AND p2.code = 'CREAT' AND rv2.value_num IS NOT NULL
              AND s2.collected_at > NEW.contrast_creatinine_at + interval '1 millisecond') THEN
        RAISE EXCEPTION 'a contrast study starts with the patient''s newest released creatinine, of at most 1.5 mg/dL, taken in the last 30 days' USING ERRCODE = 'HIS19';
      END IF;
    ELSIF (NEW.contrast_creatinine, NEW.contrast_creatinine_at, NEW.contrast_lab_result_id, NEW.contrast_report_version) IS DISTINCT FROM (NULL::numeric, NULL::timestamptz, NULL::uuid, NULL::int) THEN
      RAISE EXCEPTION 'only a contrast study stores a creatinine' USING ERRCODE = 'HIS19';
    END IF;
    NEW.started_at := now();
    NEW.started_by_id := me;
  ELSIF OLD.status = 'STARTED' AND NEW.status = 'FINISHED' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','finished_at','finished_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','finished_at','finished_by_id']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    NEW.finished_at := now();
    NEW.finished_by_id := me;
  ELSIF OLD.status IN ('BOOKED', 'CHECKED_IN') AND NEW.status = 'CANCELLED' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','cancelled_at','cancelled_by_id','cancel_reason']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','cancelled_at','cancelled_by_id','cancel_reason']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := me;
  ELSIF OLD.status IN ('BOOKED', 'CHECKED_IN') AND NEW.status = 'NO_SHOW' THEN
    IF (to_jsonb(NEW) - ARRAY['status','version','updated_at','updated_by_id','no_show_at','no_show_by_id']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','version','updated_at','updated_by_id','no_show_at','no_show_by_id']) THEN
      RAISE EXCEPTION 'a change of status changes nothing but what its own step stamps' USING ERRCODE = 'HIS19';
    END IF;
    IF now() < OLD.ends_at THEN
      RAISE EXCEPTION 'a study is marked as not come after its end time' USING ERRCODE = 'HIS19';
    END IF;
    NEW.no_show_at := now();
    NEW.no_show_by_id := me;
  ELSE
    RAISE EXCEPTION 'a booking moves only BOOKED -> CHECKED_IN -> STARTED -> FINISHED, or to CANCELLED or NO_SHOW before it starts' USING ERRCODE = 'HIS19';
  END IF;
  RETURN NEW;
END $$;
