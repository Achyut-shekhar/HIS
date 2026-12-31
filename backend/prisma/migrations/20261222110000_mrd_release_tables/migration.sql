-- CreateTable
CREATE TABLE "mrd_chart_reopen_proposal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "chart_id" UUID NOT NULL,
    "closure_no" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "proposed_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_chart_reopen_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mrd_retention_proposal" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "class" VARCHAR(7) NOT NULL,
    "hold" BOOLEAN NOT NULL,
    "years" INTEGER,
    "minor_until_age" INTEGER,
    "effective_from" DATE NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "proposed_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "mrd_retention_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_release" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(16) NOT NULL,
    "status" VARCHAR(9) NOT NULL DEFAULT 'REQUESTED',
    "version" INTEGER NOT NULL DEFAULT 0,
    "patient_id" UUID NOT NULL,
    "requester_kind" VARCHAR(20) NOT NULL,
    "requester_name" VARCHAR(100) NOT NULL,
    "relation" VARCHAR(60),
    "id_proof_type" VARCHAR(20),
    "id_proof_last4" VARCHAR(4),
    "purpose" VARCHAR(300) NOT NULL,
    "legal_basis" VARCHAR(30) NOT NULL,
    "evidence_reference" VARCHAR(120),
    "evidence_date" DATE,
    "evidence_authority" VARCHAR(120),
    "evidence_officer" VARCHAR(120),
    "needs_ms" BOOLEAN NOT NULL,
    "requested_by_staff_id" UUID NOT NULL,
    "approval_request_id" UUID,
    "decided_by_staff_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_note" VARCHAR(500),
    "cancelled_by_staff_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" VARCHAR(500),
    "released_by_staff_id" UUID,
    "released_at" TIMESTAMPTZ(6),
    "release_mode" VARCHAR(9),
    "release_copies" INTEGER,
    "received_by" VARCHAR(100),
    "received_id_type" VARCHAR(20),
    "received_id_last4" VARCHAR(4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "record_release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_release_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "release_id" UUID NOT NULL,
    "admission_id" UUID NOT NULL,
    "documents" TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "record_release_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mrd_chart_reopen_proposal_chart_id_idx" ON "mrd_chart_reopen_proposal"("chart_id");

-- CreateIndex
CREATE INDEX "mrd_retention_proposal_class_idx" ON "mrd_retention_proposal"("class");

-- CreateIndex
CREATE UNIQUE INDEX "record_release_number_key" ON "record_release"("number");

-- CreateIndex
CREATE INDEX "record_release_patient_id_idx" ON "record_release"("patient_id");

-- CreateIndex
CREATE INDEX "record_release_status_created_at_idx" ON "record_release"("status", "created_at");

-- CreateIndex
CREATE INDEX "record_release_item_admission_id_idx" ON "record_release_item"("admission_id");

-- CreateIndex
CREATE UNIQUE INDEX "record_release_item_release_id_admission_id_key" ON "record_release_item"("release_id", "admission_id");

-- AddForeignKey
ALTER TABLE "mrd_chart_reopen_proposal" ADD CONSTRAINT "mrd_chart_reopen_proposal_chart_id_fkey" FOREIGN KEY ("chart_id") REFERENCES "mrd_chart"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_chart_reopen_proposal" ADD CONSTRAINT "mrd_chart_reopen_proposal_proposed_by_staff_id_fkey" FOREIGN KEY ("proposed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mrd_retention_proposal" ADD CONSTRAINT "mrd_retention_proposal_proposed_by_staff_id_fkey" FOREIGN KEY ("proposed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_requested_by_staff_id_fkey" FOREIGN KEY ("requested_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_decided_by_staff_id_fkey" FOREIGN KEY ("decided_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_cancelled_by_staff_id_fkey" FOREIGN KEY ("cancelled_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release" ADD CONSTRAINT "record_release_released_by_staff_id_fkey" FOREIGN KEY ("released_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release_item" ADD CONSTRAINT "record_release_item_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "record_release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "record_release_item" ADD CONSTRAINT "record_release_item_admission_id_fkey" FOREIGN KEY ("admission_id") REFERENCES "admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Slice 26 (E7, E8, E9, E12): the reopening and retention proposals and the release of copies. Hand-written rules follow the generated tables.
-- ---- Shapes
ALTER TABLE mrd_chart_reopen_proposal ADD CONSTRAINT mrd_chart_reopen_proposal_shape CHECK (closure_no >= 1 AND char_length(btrim(reason)) >= 20);
ALTER TABLE mrd_retention_proposal ADD CONSTRAINT mrd_retention_proposal_shape CHECK (
  class IN ('MLC', 'DEATH', 'MINOR', 'GENERAL') AND char_length(btrim(reason)) >= 3
  AND CASE WHEN hold THEN years IS NULL AND minor_until_age IS NULL
           ELSE years BETWEEN 1 AND 100 AND (minor_until_age IS NULL OR (class = 'MINOR' AND minor_until_age BETWEEN 18 AND 30)) END);
ALTER TABLE record_release ADD CONSTRAINT record_release_shape CHECK (
  number ~ '^RL-[0-9]{4}-[0-9]{6}$' AND version >= 0
  AND status IN ('REQUESTED', 'APPROVED', 'RELEASED', 'REFUSED', 'CANCELLED')
  AND char_length(btrim(requester_name)) >= 2 AND char_length(btrim(purpose)) >= 3
  AND (relation IS NULL OR char_length(btrim(relation)) >= 2)
  -- who asks, and on which basis (MR13)
  AND CASE requester_kind
        WHEN 'PATIENT' THEN legal_basis = 'PATIENT_REQUEST' AND relation IS NULL AND id_proof_type IS NOT NULL
        WHEN 'RELATIVE' THEN legal_basis IN ('PATIENT_CONSENT', 'LEGAL_HEIR') AND relation IS NOT NULL AND id_proof_type IS NOT NULL
        WHEN 'LEGAL_REPRESENTATIVE' THEN legal_basis = 'GUARDIAN_OR_REPRESENTATIVE' AND relation IS NOT NULL AND id_proof_type IS NOT NULL
        WHEN 'INSURER' THEN legal_basis IN ('PATIENT_CONSENT', 'LEGAL_HEIR') AND relation IS NULL
        WHEN 'POLICE' THEN legal_basis = 'POLICE_REQUISITION' AND relation IS NULL
        WHEN 'COURT' THEN legal_basis = 'COURT_ORDER' AND relation IS NULL
        WHEN 'OTHER_HOSPITAL' THEN legal_basis IN ('PATIENT_CONSENT', 'LEGAL_HEIR') AND relation IS NULL
        ELSE false END
  -- the ID proof: its kind and last 4 characters only (MR15)
  AND (id_proof_type IS NULL) = (id_proof_last4 IS NULL)
  AND (id_proof_type IS NULL OR (id_proof_type IN ('AADHAAR', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'PAN', 'OTHER') AND id_proof_last4 ~ '^[A-Za-z0-9]{4}$'
                                 AND (id_proof_type <> 'AADHAAR' OR id_proof_last4 ~ '^[0-9]{4}$')))
  -- the evidence the basis needs, and nothing it does not
  AND CASE legal_basis
        WHEN 'PATIENT_REQUEST' THEN evidence_reference IS NULL AND evidence_date IS NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
        WHEN 'PATIENT_CONSENT' THEN evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
        WHEN 'LEGAL_HEIR' THEN evidence_reference IS NOT NULL AND evidence_date IS NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
        WHEN 'GUARDIAN_OR_REPRESENTATIVE' THEN evidence_reference IS NOT NULL AND evidence_date IS NULL AND evidence_authority IS NULL AND evidence_officer IS NULL
        WHEN 'POLICE_REQUISITION' THEN evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NOT NULL AND evidence_officer IS NOT NULL
        WHEN 'COURT_ORDER' THEN evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND evidence_authority IS NOT NULL AND evidence_officer IS NULL
        ELSE false END
  AND (legal_basis NOT IN ('POLICE_REQUISITION', 'COURT_ORDER') OR needs_ms)
  -- the facts of each state
  AND CASE status
        WHEN 'REQUESTED' THEN decided_by_staff_id IS NULL AND decided_at IS NULL AND cancelled_at IS NULL AND released_at IS NULL
        WHEN 'APPROVED' THEN decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL AND approval_request_id IS NOT NULL AND cancelled_at IS NULL AND released_at IS NULL
        WHEN 'REFUSED' THEN decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL AND approval_request_id IS NOT NULL AND cancelled_at IS NULL AND released_at IS NULL
        WHEN 'CANCELLED' THEN cancelled_by_staff_id IS NOT NULL AND cancelled_at IS NOT NULL AND char_length(btrim(cancel_reason)) >= 5 AND decided_at IS NULL AND released_at IS NULL
        WHEN 'RELEASED' THEN decided_by_staff_id IS NOT NULL AND decided_at IS NOT NULL AND approval_request_id IS NOT NULL AND cancelled_at IS NULL
                             AND released_by_staff_id IS NOT NULL AND released_at IS NOT NULL AND release_mode IN ('IN_PERSON', 'POST', 'EMAIL')
                             AND release_copies BETWEEN 1 AND 5000 AND char_length(btrim(received_by)) >= 2
                             AND CASE release_mode WHEN 'IN_PERSON' THEN received_id_type IS NOT NULL AND received_id_last4 IS NOT NULL ELSE received_id_type IS NULL AND received_id_last4 IS NULL END
        ELSE false END
  AND (status = 'RELEASED' OR (release_mode IS NULL AND release_copies IS NULL AND received_by IS NULL AND received_id_type IS NULL AND received_id_last4 IS NULL AND released_by_staff_id IS NULL))
  AND (received_id_type IS NULL OR (received_id_type IN ('AADHAAR', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'PAN', 'OTHER') AND received_id_last4 ~ '^[A-Za-z0-9]{4}$'
                                    AND (received_id_type <> 'AADHAAR' OR received_id_last4 ~ '^[0-9]{4}$'))));
ALTER TABLE record_release_item ADD CONSTRAINT record_release_item_shape CHECK (
  cardinality(documents) BETWEEN 1 AND 8
  AND documents <@ ARRAY['DISCHARGE_SUMMARY', 'LAB_REPORTS', 'RADIOLOGY_REPORTS', 'OPERATION_NOTES', 'DEATH_CERTIFICATE_COPY', 'REFERRAL_LETTER', 'LAMA_FORM', 'FULL_FILE']::text[]);

-- ---- Audit and grants. Nothing is ever deleted. A release changes only through its states; the proposals never change.
SELECT his_enable_audit('mrd_chart_reopen_proposal', 'full');
SELECT his_enable_audit('mrd_retention_proposal', 'full');
SELECT his_enable_audit('record_release', 'full');
SELECT his_enable_audit('record_release_item', 'full');
REVOKE ALL ON mrd_chart_reopen_proposal, mrd_retention_proposal, record_release, record_release_item FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON mrd_chart_reopen_proposal, mrd_retention_proposal, record_release, record_release_item TO his_app;
GRANT UPDATE (status, version, approval_request_id, decided_by_staff_id, decided_at, decision_note, cancelled_by_staff_id, cancelled_at, cancel_reason,
              released_by_staff_id, released_at, release_mode, release_copies, received_by, received_id_type, received_id_last4) ON record_release TO his_app;
