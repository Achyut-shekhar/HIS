-- CreateEnum
CREATE TYPE "pharmacy_dispense_status" AS ENUM ('PREPARED', 'HANDED_OVER', 'CANCELLED');

-- CreateEnum
CREATE TYPE "pharmacy_bounce_reason" AS ENUM ('OUT_OF_STOCK', 'NOT_IN_FORMULARY', 'PATIENT_DECLINED', 'SUBSTITUTE_REFUSED');

-- CreateEnum
CREATE TYPE "pharmacy_ledger_reason" AS ENUM ('RECEIPT', 'DISPENSE', 'DISPENSE_CANCEL');

-- AlterEnum
ALTER TYPE "billing_charge_source" ADD VALUE 'PHARMACY_DISPENSE_LINE';

-- AlterTable
ALTER TABLE "charge" ADD COLUMN     "description" VARCHAR(200),
ADD COLUMN     "quantity" INTEGER,
ALTER COLUMN "service_id" DROP NOT NULL,
ALTER COLUMN "tariff_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "pharmacy_store" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "pharmacy_store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "gstin" VARCHAR(15),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "vendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drug_batch" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "item_id" UUID NOT NULL,
    "batch_no" VARCHAR(30) NOT NULL,
    "expiry_date" DATE NOT NULL,
    "pack_size" INTEGER NOT NULL,
    "mrp_pack_paise" BIGINT NOT NULL,
    "cost_pack_paise" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "drug_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "store_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "invoice_no" VARCHAR(40) NOT NULL,
    "invoice_date" DATE NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "goods_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "receipt_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "pack_size" INTEGER NOT NULL,
    "mrp_pack_paise" BIGINT NOT NULL,
    "cost_pack_paise" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "goods_receipt_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_ledger" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "store_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" "pharmacy_ledger_reason" NOT NULL,
    "source_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "stock_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balance" (
    "store_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "on_hand" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "stock_balance_pkey" PRIMARY KEY ("store_id","batch_id")
);

-- CreateTable
CREATE TABLE "dispense" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "prescription_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "status" "pharmacy_dispense_status" NOT NULL DEFAULT 'PREPARED',
    "prepared_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handed_over_at" TIMESTAMPTZ(6),
    "handed_over_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(200),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "dispense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispense_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dispense_id" UUID NOT NULL,
    "prescription_line_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "dispense_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispense_line_batch" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "line_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "dispense_line_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispense_bounce" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dispense_id" UUID NOT NULL,
    "prescription_line_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "reason" "pharmacy_bounce_reason" NOT NULL,
    "note" VARCHAR(200),
    "prescriber_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "dispense_bounce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "h1_register" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dispense_line_id" UUID NOT NULL,
    "dispensed_at" TIMESTAMPTZ(6) NOT NULL,
    "patient_id" UUID NOT NULL,
    "patient_name" VARCHAR(200) NOT NULL,
    "uhid" VARCHAR(20) NOT NULL,
    "prescriber_staff_id" UUID NOT NULL,
    "prescriber_name" VARCHAR(200) NOT NULL,
    "prescriber_registration" VARCHAR(40) NOT NULL,
    "item_id" UUID NOT NULL,
    "item_name" VARCHAR(200) NOT NULL,
    "item_strength" VARCHAR(60) NOT NULL,
    "batch_no" VARCHAR(200) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "h1_register_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "narcotic_register" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "dispense_line_id" UUID NOT NULL,
    "dispensed_at" TIMESTAMPTZ(6) NOT NULL,
    "patient_id" UUID NOT NULL,
    "patient_name" VARCHAR(200) NOT NULL,
    "uhid" VARCHAR(20) NOT NULL,
    "prescriber_staff_id" UUID NOT NULL,
    "prescriber_name" VARCHAR(200) NOT NULL,
    "prescriber_registration" VARCHAR(40) NOT NULL,
    "item_id" UUID NOT NULL,
    "item_name" VARCHAR(200) NOT NULL,
    "item_strength" VARCHAR(60) NOT NULL,
    "batch_no" VARCHAR(200) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "narcotic_register_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_store_code_key" ON "pharmacy_store"("code");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_name_key" ON "vendor"("name");

-- CreateIndex
CREATE INDEX "drug_batch_expiry_date_idx" ON "drug_batch"("expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "drug_batch_item_batch_unique" ON "drug_batch"("item_id", "batch_no");

-- CreateIndex
CREATE INDEX "goods_receipt_received_at_idx" ON "goods_receipt"("received_at");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_invoice_unique" ON "goods_receipt"("vendor_id", "invoice_no");

-- CreateIndex
CREATE INDEX "goods_receipt_line_batch_id_idx" ON "goods_receipt_line"("batch_id");

-- CreateIndex
CREATE INDEX "goods_receipt_line_item_id_idx" ON "goods_receipt_line"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_line_batch_unique" ON "goods_receipt_line"("receipt_id", "batch_id");

-- CreateIndex
CREATE INDEX "stock_ledger_store_id_batch_id_idx" ON "stock_ledger"("store_id", "batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_ledger_source_unique" ON "stock_ledger"("reason", "source_id");

-- CreateIndex
CREATE INDEX "stock_balance_batch_id_idx" ON "stock_balance"("batch_id");

-- CreateIndex
CREATE INDEX "dispense_status_prepared_at_idx" ON "dispense"("status", "prepared_at");

-- CreateIndex
CREATE INDEX "dispense_encounter_id_idx" ON "dispense"("encounter_id");

-- CreateIndex
CREATE INDEX "dispense_patient_id_idx" ON "dispense"("patient_id");

-- CreateIndex
CREATE INDEX "dispense_store_id_idx" ON "dispense"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispense_one_active" ON "dispense"("prescription_id") WHERE (status <> 'CANCELLED');

-- CreateIndex
CREATE INDEX "dispense_line_prescription_line_id_idx" ON "dispense_line"("prescription_line_id");

-- CreateIndex
CREATE INDEX "dispense_line_item_id_idx" ON "dispense_line"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispense_line_unique" ON "dispense_line"("dispense_id", "prescription_line_id");

-- CreateIndex
CREATE INDEX "dispense_line_batch_batch_id_idx" ON "dispense_line_batch"("batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispense_line_batch_unique" ON "dispense_line_batch"("line_id", "batch_id");

-- CreateIndex
CREATE INDEX "dispense_bounce_created_at_idx" ON "dispense_bounce"("created_at");

-- CreateIndex
CREATE INDEX "dispense_bounce_item_id_idx" ON "dispense_bounce"("item_id");

-- CreateIndex
CREATE INDEX "dispense_bounce_prescriber_staff_id_idx" ON "dispense_bounce"("prescriber_staff_id");

-- CreateIndex
CREATE INDEX "dispense_bounce_prescription_line_id_idx" ON "dispense_bounce"("prescription_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "dispense_bounce_unique" ON "dispense_bounce"("dispense_id", "prescription_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "h1_register_dispense_line_id_key" ON "h1_register"("dispense_line_id");

-- CreateIndex
CREATE INDEX "h1_register_dispensed_at_idx" ON "h1_register"("dispensed_at");

-- CreateIndex
CREATE INDEX "h1_register_patient_id_idx" ON "h1_register"("patient_id");

-- CreateIndex
CREATE INDEX "h1_register_prescriber_staff_id_idx" ON "h1_register"("prescriber_staff_id");

-- CreateIndex
CREATE INDEX "h1_register_item_id_idx" ON "h1_register"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "narcotic_register_dispense_line_id_key" ON "narcotic_register"("dispense_line_id");

-- CreateIndex
CREATE INDEX "narcotic_register_dispensed_at_idx" ON "narcotic_register"("dispensed_at");

-- CreateIndex
CREATE INDEX "narcotic_register_patient_id_idx" ON "narcotic_register"("patient_id");

-- CreateIndex
CREATE INDEX "narcotic_register_prescriber_staff_id_idx" ON "narcotic_register"("prescriber_staff_id");

-- CreateIndex
CREATE INDEX "narcotic_register_item_id_idx" ON "narcotic_register"("item_id");

-- AddForeignKey
ALTER TABLE "drug_batch" ADD CONSTRAINT "drug_batch_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt" ADD CONSTRAINT "goods_receipt_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt" ADD CONSTRAINT "goods_receipt_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "goods_receipt_line_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "goods_receipt_line_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_line" ADD CONSTRAINT "goods_receipt_line_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balance" ADD CONSTRAINT "stock_balance_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense" ADD CONSTRAINT "dispense_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "pharmacy_store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_line" ADD CONSTRAINT "dispense_line_dispense_id_fkey" FOREIGN KEY ("dispense_id") REFERENCES "dispense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_line" ADD CONSTRAINT "dispense_line_prescription_line_id_fkey" FOREIGN KEY ("prescription_line_id") REFERENCES "prescription_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_line" ADD CONSTRAINT "dispense_line_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_line_batch" ADD CONSTRAINT "dispense_line_batch_line_id_fkey" FOREIGN KEY ("line_id") REFERENCES "dispense_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_line_batch" ADD CONSTRAINT "dispense_line_batch_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "drug_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_bounce" ADD CONSTRAINT "dispense_bounce_dispense_id_fkey" FOREIGN KEY ("dispense_id") REFERENCES "dispense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_bounce" ADD CONSTRAINT "dispense_bounce_prescription_line_id_fkey" FOREIGN KEY ("prescription_line_id") REFERENCES "prescription_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_bounce" ADD CONSTRAINT "dispense_bounce_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispense_bounce" ADD CONSTRAINT "dispense_bounce_prescriber_staff_id_fkey" FOREIGN KEY ("prescriber_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "h1_register" ADD CONSTRAINT "h1_register_dispense_line_id_fkey" FOREIGN KEY ("dispense_line_id") REFERENCES "dispense_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "h1_register" ADD CONSTRAINT "h1_register_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "h1_register" ADD CONSTRAINT "h1_register_prescriber_staff_id_fkey" FOREIGN KEY ("prescriber_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "h1_register" ADD CONSTRAINT "h1_register_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "narcotic_register" ADD CONSTRAINT "narcotic_register_dispense_line_id_fkey" FOREIGN KEY ("dispense_line_id") REFERENCES "dispense_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "narcotic_register" ADD CONSTRAINT "narcotic_register_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "narcotic_register" ADD CONSTRAINT "narcotic_register_prescriber_staff_id_fkey" FOREIGN KEY ("prescriber_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "narcotic_register" ADD CONSTRAINT "narcotic_register_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "drug_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

