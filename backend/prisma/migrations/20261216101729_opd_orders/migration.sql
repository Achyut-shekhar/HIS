-- CreateEnum
CREATE TYPE "opd_order_priority" AS ENUM ('ROUTINE', 'URGENT');

-- CreateEnum
CREATE TYPE "opd_order_item_status" AS ENUM ('ORDERED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "billing_charge_entry" ADD VALUE 'REVERSAL';

-- AlterEnum
ALTER TYPE "billing_charge_source" ADD VALUE 'OPD_ORDER_ITEM';

-- CreateTable
CREATE TABLE "clinical_order" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "ordered_by_staff_id" UUID NOT NULL,
    "ordered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "clinical_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_order_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "encounter_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "priority" "opd_order_priority" NOT NULL,
    "note" VARCHAR(500),
    "status" "opd_order_item_status" NOT NULL DEFAULT 'ORDERED',
    "cancel_reason" VARCHAR(200),
    "cancelled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "clinical_order_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clinical_order_encounter_id_ordered_at_idx" ON "clinical_order"("encounter_id", "ordered_at");

-- CreateIndex
CREATE INDEX "clinical_order_patient_id_idx" ON "clinical_order"("patient_id");

-- CreateIndex
CREATE INDEX "clinical_order_ordered_by_staff_id_idx" ON "clinical_order"("ordered_by_staff_id");

-- CreateIndex
CREATE INDEX "clinical_order_item_order_id_idx" ON "clinical_order_item"("order_id");

-- CreateIndex
CREATE INDEX "clinical_order_item_encounter_id_idx" ON "clinical_order_item"("encounter_id");

-- CreateIndex
CREATE INDEX "clinical_order_item_patient_id_idx" ON "clinical_order_item"("patient_id");

-- CreateIndex
CREATE INDEX "clinical_order_item_service_id_idx" ON "clinical_order_item"("service_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinical_order_item_one_active" ON "clinical_order_item"("encounter_id", "service_id") WHERE (status = 'ORDERED');

-- AddForeignKey
ALTER TABLE "clinical_order" ADD CONSTRAINT "clinical_order_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_order" ADD CONSTRAINT "clinical_order_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_order" ADD CONSTRAINT "clinical_order_ordered_by_staff_id_fkey" FOREIGN KEY ("ordered_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_order_item" ADD CONSTRAINT "clinical_order_item_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "clinical_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_order_item" ADD CONSTRAINT "clinical_order_item_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_order_item" ADD CONSTRAINT "clinical_order_item_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_order_item" ADD CONSTRAINT "clinical_order_item_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "billable_service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
