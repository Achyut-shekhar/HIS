-- CreateEnum
CREATE TYPE "hr_renewal_kind" AS ENUM ('REGISTRATION', 'CERTIFICATE');

-- CreateEnum
CREATE TYPE "hr_renewal_threshold" AS ENUM ('D60', 'D30', 'D7', 'EXPIRED');

-- CreateTable
CREATE TABLE "hr_renewal_alert" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "hr_renewal_kind" NOT NULL,
    "subject_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "threshold" "hr_renewal_threshold" NOT NULL,
    "valid_until" DATE NOT NULL,
    "raised_on" DATE NOT NULL,
    "resolved_on" DATE,
    "acknowledged_by_id" UUID,
    "acknowledged_at" TIMESTAMPTZ(6),
    "ack_note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "hr_renewal_alert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hr_renewal_alert_staff_id_idx" ON "hr_renewal_alert"("staff_id");

-- CreateIndex
CREATE INDEX "hr_renewal_alert_raised_on_idx" ON "hr_renewal_alert"("raised_on");

-- CreateIndex
CREATE UNIQUE INDEX "hr_renewal_alert_kind_subject_id_threshold_key" ON "hr_renewal_alert"("kind", "subject_id", "threshold");

-- AddForeignKey
ALTER TABLE "hr_renewal_alert" ADD CONSTRAINT "hr_renewal_alert_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
