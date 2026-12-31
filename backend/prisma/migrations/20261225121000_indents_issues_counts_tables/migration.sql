-- Slice 29 (E6, E7, E8), part 3: indents, issues and transfers, stock counts, adjustments.
-- The generated part follows prisma/schema/stores-stock.prisma; the hand-written part below it is shapes, audit and grants. The guards (HIS38) are in the next migration.
-- CreateTable
CREATE TABLE "pharmacy_indent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(30) NOT NULL,
    "unit_id" UUID NOT NULL,
    "status" VARCHAR(13) NOT NULL DEFAULT 'SUBMITTED',
    "note" VARCHAR(300),
    "cancel_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_indent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_indent_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "indent_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "requested" INTEGER NOT NULL,
    "issued" INTEGER NOT NULL DEFAULT 0,
    "close_reason" VARCHAR(15),
    "close_note" VARCHAR(200),
    "units90" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_indent_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_issue" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(30) NOT NULL,
    "indent_id" UUID NOT NULL,
    "to_unit_id" UUID NOT NULL,
    "to_store_id" UUID,
    "status" VARCHAR(12) NOT NULL,
    "short_reason" VARCHAR(200),
    "received_at" TIMESTAMPTZ(6),
    "received_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_issue_row" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "issue_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "units" INTEGER NOT NULL,
    "received_units" INTEGER,
    "leg2_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_issue_row_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_stock_count" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(30) NOT NULL,
    "store_id" UUID NOT NULL,
    "item_kind" VARCHAR(10),
    "status" VARCHAR(9) NOT NULL DEFAULT 'OPEN',
    "cancel_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_stock_count_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_count_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "count_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "counted_units" INTEGER,
    "counted_at" TIMESTAMPTZ(6),
    "system_units" INTEGER,
    "reason" VARCHAR(15),
    "note" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_count_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_count_unrecorded" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "count_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_no" VARCHAR(30) NOT NULL,
    "expiry_date" DATE NOT NULL,
    "units" INTEGER NOT NULL,
    "note" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_count_unrecorded_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_stock_adjustment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" VARCHAR(30) NOT NULL,
    "source" VARCHAR(17) NOT NULL,
    "store_id" UUID NOT NULL,
    "count_id" UUID,
    "issue_id" UUID,
    "status" VARCHAR(9) NOT NULL DEFAULT 'PENDING',
    "value_paise" BIGINT NOT NULL,
    "decided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_stock_adjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pharmacy_adjustment_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "adjustment_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "difference_units" INTEGER NOT NULL,
    "reason" VARCHAR(15) NOT NULL,
    "note" VARCHAR(200),
    "value_paise" BIGINT NOT NULL,
    "count_line_id" UUID,
    "issue_row_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_adjustment_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_indent_number_key" ON "pharmacy_indent"("number");

-- CreateIndex
CREATE INDEX "pharmacy_indent_unit_id_status_idx" ON "pharmacy_indent"("unit_id", "status");

-- CreateIndex
CREATE INDEX "pharmacy_indent_status_created_at_idx" ON "pharmacy_indent"("status", "created_at");

-- CreateIndex
CREATE INDEX "pharmacy_indent_created_at_idx" ON "pharmacy_indent"("created_at");

-- CreateIndex
CREATE INDEX "pharmacy_indent_line_item_id_idx" ON "pharmacy_indent_line"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_indent_line_indent_id_item_id_key" ON "pharmacy_indent_line"("indent_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_issue_number_key" ON "pharmacy_issue"("number");

-- CreateIndex
CREATE INDEX "pharmacy_issue_indent_id_idx" ON "pharmacy_issue"("indent_id");

-- CreateIndex
CREATE INDEX "pharmacy_issue_to_unit_id_status_idx" ON "pharmacy_issue"("to_unit_id", "status");

-- CreateIndex
CREATE INDEX "pharmacy_issue_to_store_id_status_idx" ON "pharmacy_issue"("to_store_id", "status");

-- CreateIndex
CREATE INDEX "pharmacy_issue_created_at_idx" ON "pharmacy_issue"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_issue_row_leg2_id_key" ON "pharmacy_issue_row"("leg2_id");

-- CreateIndex
CREATE INDEX "pharmacy_issue_row_line_id_idx" ON "pharmacy_issue_row"("line_id");

-- CreateIndex
CREATE INDEX "pharmacy_issue_row_batch_id_idx" ON "pharmacy_issue_row"("batch_id");

-- CreateIndex
CREATE INDEX "pharmacy_issue_row_item_id_idx" ON "pharmacy_issue_row"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_issue_row_issue_id_line_id_batch_id_key" ON "pharmacy_issue_row"("issue_id", "line_id", "batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_stock_count_number_key" ON "pharmacy_stock_count"("number");

-- CreateIndex
CREATE INDEX "pharmacy_stock_count_store_id_created_at_idx" ON "pharmacy_stock_count"("store_id", "created_at");

-- CreateIndex
CREATE INDEX "pharmacy_stock_count_created_at_idx" ON "pharmacy_stock_count"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_stock_count_one_open" ON "pharmacy_stock_count"("store_id") WHERE ((status)::text = 'OPEN'::text);

-- CreateIndex
CREATE INDEX "pharmacy_count_line_batch_id_idx" ON "pharmacy_count_line"("batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_count_line_count_id_batch_id_key" ON "pharmacy_count_line"("count_id", "batch_id");

-- CreateIndex
CREATE INDEX "pharmacy_count_unrecorded_item_id_idx" ON "pharmacy_count_unrecorded"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_count_unrecorded_count_id_item_id_batch_no_key" ON "pharmacy_count_unrecorded"("count_id", "item_id", "batch_no");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_stock_adjustment_number_key" ON "pharmacy_stock_adjustment"("number");

-- CreateIndex
CREATE INDEX "pharmacy_stock_adjustment_store_id_status_idx" ON "pharmacy_stock_adjustment"("store_id", "status");

-- CreateIndex
CREATE INDEX "pharmacy_stock_adjustment_count_id_idx" ON "pharmacy_stock_adjustment"("count_id");

-- CreateIndex
CREATE INDEX "pharmacy_stock_adjustment_issue_id_idx" ON "pharmacy_stock_adjustment"("issue_id");

-- CreateIndex
CREATE INDEX "pharmacy_stock_adjustment_created_at_idx" ON "pharmacy_stock_adjustment"("created_at");

-- CreateIndex
CREATE INDEX "pharmacy_adjustment_line_batch_id_idx" ON "pharmacy_adjustment_line"("batch_id");

-- CreateIndex
CREATE INDEX "pharmacy_adjustment_line_count_line_id_idx" ON "pharmacy_adjustment_line"("count_line_id");

-- CreateIndex
CREATE INDEX "pharmacy_adjustment_line_issue_row_id_idx" ON "pharmacy_adjustment_line"("issue_row_id");

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_adjustment_line_adjustment_id_batch_id_key" ON "pharmacy_adjustment_line"("adjustment_id", "batch_id");

-- AddForeignKey
ALTER TABLE "pharmacy_indent" ADD CONSTRAINT "pharmacy_indent_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_indent_line" ADD CONSTRAINT "pharmacy_indent_line_indent_id_fkey" FOREIGN KEY ("indent_id") REFERENCES "pharmacy_indent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_indent_line" ADD CONSTRAINT "pharmacy_indent_line_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue" ADD CONSTRAINT "pharmacy_issue_indent_id_fkey" FOREIGN KEY ("indent_id") REFERENCES "pharmacy_indent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue" ADD CONSTRAINT "pharmacy_issue_to_unit_id_fkey" FOREIGN KEY ("to_unit_id") REFERENCES "unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue" ADD CONSTRAINT "pharmacy_issue_to_store_id_fkey" FOREIGN KEY ("to_store_id") REFERENCES "pharmacy_store"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue_row" ADD CONSTRAINT "pharmacy_issue_row_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "pharmacy_issue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue_row" ADD CONSTRAINT "pharmacy_issue_row_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "pharmacy_indent_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue_row" ADD CONSTRAINT "pharmacy_issue_row_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_issue_row" ADD CONSTRAINT "pharmacy_issue_row_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_stock_count" ADD CONSTRAINT "pharmacy_stock_count_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_count_line" ADD CONSTRAINT "pharmacy_count_line_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "pharmacy_stock_count"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_count_line" ADD CONSTRAINT "pharmacy_count_line_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_count_unrecorded" ADD CONSTRAINT "pharmacy_count_unrecorded_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "pharmacy_stock_count"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_count_unrecorded" ADD CONSTRAINT "pharmacy_count_unrecorded_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_stock_adjustment" ADD CONSTRAINT "pharmacy_stock_adjustment_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_stock_adjustment" ADD CONSTRAINT "pharmacy_stock_adjustment_count_id_fkey" FOREIGN KEY ("count_id") REFERENCES "pharmacy_stock_count"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_stock_adjustment" ADD CONSTRAINT "pharmacy_stock_adjustment_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "pharmacy_issue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_adjustment_line" ADD CONSTRAINT "pharmacy_adjustment_line_adjustment_id_fkey" FOREIGN KEY ("adjustment_id") REFERENCES "pharmacy_stock_adjustment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_adjustment_line" ADD CONSTRAINT "pharmacy_adjustment_line_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_adjustment_line" ADD CONSTRAINT "pharmacy_adjustment_line_count_line_id_fkey" FOREIGN KEY ("count_line_id") REFERENCES "pharmacy_count_line"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pharmacy_adjustment_line" ADD CONSTRAINT "pharmacy_adjustment_line_issue_row_id_fkey" FOREIGN KEY ("issue_row_id") REFERENCES "pharmacy_issue_row"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written
-- =====================================================================
-- ---- Shapes. Every quantity is UNITS.
ALTER TABLE pharmacy_indent
  ADD CONSTRAINT pharmacy_indent_shape CHECK (
    number ~ '^IND/[0-9]{4}-[0-9]{2}/[0-9]{6,}$' AND status IN ('SUBMITTED', 'PARTLY_ISSUED', 'CLOSED', 'CANCELLED') AND version >= 0
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 300))
    AND (cancel_reason IS NULL OR (status = 'CANCELLED' AND his_is_clean_text(cancel_reason) AND char_length(btrim(cancel_reason)) BETWEEN 3 AND 200)));
ALTER TABLE pharmacy_indent_line
  ADD CONSTRAINT pharmacy_indent_line_shape CHECK (
    requested BETWEEN 1 AND 1000000 AND issued BETWEEN 0 AND requested AND units90 >= 0
    AND (close_reason IS NULL OR close_reason IN ('OUT_OF_STOCK', 'NOT_NEEDED', 'SUBSTITUTED', 'OTHER'))
    AND (close_note IS NULL OR (close_reason IS NOT NULL AND his_is_clean_text(close_note) AND char_length(btrim(close_note)) BETWEEN 1 AND 200))
    AND (close_reason IS DISTINCT FROM 'OTHER' OR close_note IS NOT NULL));
ALTER TABLE pharmacy_issue
  ADD CONSTRAINT pharmacy_issue_shape CHECK (
    number ~ '^ISS/[0-9]{4}-[0-9]{2}/[0-9]{6,}$' AND status IN ('ISSUED', 'IN_TRANSIT', 'ACKNOWLEDGED', 'RECEIVED') AND version >= 0
    AND ((status IN ('IN_TRANSIT', 'RECEIVED')) = (to_store_id IS NOT NULL))
    AND ((status IN ('ACKNOWLEDGED', 'RECEIVED')) = (received_at IS NOT NULL)) AND ((received_at IS NULL) = (received_by_id IS NULL))
    AND (short_reason IS NULL OR (his_is_clean_text(short_reason) AND char_length(btrim(short_reason)) BETWEEN 3 AND 200)));
ALTER TABLE pharmacy_issue_row
  ADD CONSTRAINT pharmacy_issue_row_shape CHECK (units BETWEEN 1 AND 1000000 AND (received_units IS NULL OR received_units BETWEEN 0 AND units));
ALTER TABLE pharmacy_stock_count
  ADD CONSTRAINT pharmacy_stock_count_shape CHECK (
    number ~ '^CNT/[0-9]{4}-[0-9]{2}/[0-9]{6,}$' AND status IN ('OPEN', 'SUBMITTED', 'CLOSED', 'REJECTED', 'CANCELLED') AND version >= 0
    AND (item_kind IS NULL OR item_kind IN ('DRUG', 'CONSUMABLE', 'IMPLANT'))
    AND ((status = 'CANCELLED') = (cancel_reason IS NOT NULL))
    AND (cancel_reason IS NULL OR (his_is_clean_text(cancel_reason) AND char_length(btrim(cancel_reason)) BETWEEN 3 AND 200)));
ALTER TABLE pharmacy_count_line
  ADD CONSTRAINT pharmacy_count_line_shape CHECK (
    (counted_units IS NULL) = (counted_at IS NULL) AND (counted_units IS NULL) = (system_units IS NULL)
    AND (counted_units IS NULL OR counted_units BETWEEN 0 AND 10000000) AND (system_units IS NULL OR system_units >= 0)
    AND (reason IS NULL OR reason IN ('DAMAGED', 'EXPIRED', 'BREAKAGE', 'MISSING', 'RECORDING_ERROR', 'OTHER'))
    AND (note IS NULL OR (reason IS NOT NULL AND his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 200))
    AND (reason IS DISTINCT FROM 'OTHER' OR note IS NOT NULL));
ALTER TABLE pharmacy_count_unrecorded
  ADD CONSTRAINT pharmacy_count_unrecorded_shape CHECK (
    batch_no ~ '^[A-Z0-9][A-Z0-9/._-]{0,29}$' AND units BETWEEN 1 AND 10000000
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 200)));
ALTER TABLE pharmacy_stock_adjustment
  ADD CONSTRAINT pharmacy_stock_adjustment_shape CHECK (
    number ~ '^ADJ/[0-9]{4}-[0-9]{2}/[0-9]{6,}$' AND source IN ('COUNT', 'EXPIRED_WRITE_OFF', 'TRANSIT_LOSS') AND status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')
    AND value_paise BETWEEN 0 AND 100000000000 AND version >= 0
    AND ((source = 'COUNT') = (count_id IS NOT NULL)) AND ((source = 'TRANSIT_LOSS') = (issue_id IS NOT NULL)));
ALTER TABLE pharmacy_adjustment_line
  ADD CONSTRAINT pharmacy_adjustment_line_shape CHECK (
    difference_units <> 0 AND abs(difference_units) <= 1000000 AND value_paise BETWEEN 0 AND 100000000000
    AND reason IN ('DAMAGED', 'EXPIRED', 'BREAKAGE', 'MISSING', 'RECORDING_ERROR', 'OTHER')
    AND (note IS NULL OR (his_is_clean_text(note) AND char_length(btrim(note)) BETWEEN 1 AND 200))
    AND (reason <> 'OTHER' OR note IS NOT NULL) AND (count_line_id IS NULL OR issue_row_id IS NULL));

-- ---- An index for what a store used lately (usual use, formulary review).
CREATE INDEX "stock_ledger_store_id_created_at_idx" ON "stock_ledger"("store_id", "created_at");

-- ---- Audit and grants. Nothing is deleted. Each table changes only the columns that carry its state.
SELECT his_enable_audit('pharmacy_indent', 'full');
SELECT his_enable_audit('pharmacy_indent_line', 'full');
SELECT his_enable_audit('pharmacy_issue', 'full');
SELECT his_enable_audit('pharmacy_issue_row', 'full');
SELECT his_enable_audit('pharmacy_stock_count', 'full');
SELECT his_enable_audit('pharmacy_count_line', 'full');
SELECT his_enable_audit('pharmacy_count_unrecorded', 'full');
SELECT his_enable_audit('pharmacy_stock_adjustment', 'full');
SELECT his_enable_audit('pharmacy_adjustment_line', 'full');
REVOKE ALL ON pharmacy_indent, pharmacy_indent_line, pharmacy_issue, pharmacy_issue_row, pharmacy_stock_count, pharmacy_count_line, pharmacy_count_unrecorded,
  pharmacy_stock_adjustment, pharmacy_adjustment_line FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON pharmacy_indent, pharmacy_indent_line, pharmacy_issue, pharmacy_issue_row, pharmacy_stock_count, pharmacy_count_line, pharmacy_count_unrecorded,
  pharmacy_stock_adjustment, pharmacy_adjustment_line TO his_app;
GRANT UPDATE (status, version, cancel_reason) ON pharmacy_indent TO his_app;
GRANT UPDATE (issued, close_reason, close_note) ON pharmacy_indent_line TO his_app;
GRANT UPDATE (status, version, short_reason, received_at, received_by_id) ON pharmacy_issue TO his_app;
GRANT UPDATE (received_units) ON pharmacy_issue_row TO his_app;
GRANT UPDATE (status, version, cancel_reason) ON pharmacy_stock_count TO his_app;
GRANT UPDATE (counted_units, counted_at, system_units, reason, note) ON pharmacy_count_line TO his_app;
GRANT UPDATE (status, version, decided_at) ON pharmacy_stock_adjustment TO his_app;
