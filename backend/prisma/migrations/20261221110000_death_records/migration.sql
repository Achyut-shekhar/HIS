-- AlterTable
ALTER TABLE "patient" ADD COLUMN     "deceased_at" TIMESTAMPTZ(6),
ADD COLUMN     "deceased_source" VARCHAR(15),
ADD COLUMN     "deceased_source_id" UUID;

-- CreateTable
CREATE TABLE "ip_death_detail" (
    "end_record_id" UUID NOT NULL,
    "resuscitation_attempted" BOOLEAN NOT NULL,
    "resuscitation_note" VARCHAR(300),
    "cause_immediate" VARCHAR(300) NOT NULL,
    "cause_immediate_interval" VARCHAR(60),
    "cause_b" VARCHAR(300),
    "cause_b_interval" VARCHAR(60),
    "cause_c" VARCHAR(300),
    "cause_c_interval" VARCHAR(60),
    "underlying_line" VARCHAR(1) NOT NULL,
    "underlying_text" VARCHAR(300) NOT NULL,
    "other_conditions" VARCHAR(500),
    "manner_of_death" VARCHAR(21) NOT NULL,
    "medico_legal" BOOLEAN NOT NULL,
    "medico_legal_auto" BOOLEAN NOT NULL,
    "medico_legal_note" VARCHAR(300),
    "relatives_recorded_at" TIMESTAMPTZ(6),
    "relatives_informed_by_staff_id" UUID,
    "relatives_none_known" BOOLEAN,
    "relatives_name" VARCHAR(100),
    "relatives_relation" VARCHAR(40),
    "relatives_phone" VARCHAR(20),
    "relatives_informed_at" TIMESTAMPTZ(6),
    "relatives_note" VARCHAR(300),
    "body_left_at" TIMESTAMPTZ(6),
    "body_destination" VARCHAR(11),
    "body_left_by_staff_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_death_detail_pkey" PRIMARY KEY ("end_record_id")
);

-- CreateTable
CREATE TABLE "ip_death_certificate" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "end_record_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "cause_immediate" VARCHAR(300) NOT NULL,
    "cause_immediate_interval" VARCHAR(60),
    "cause_b" VARCHAR(300),
    "cause_b_interval" VARCHAR(60),
    "cause_c" VARCHAR(300),
    "cause_c_interval" VARCHAR(60),
    "underlying_line" VARCHAR(1) NOT NULL,
    "underlying_text" VARCHAR(300) NOT NULL,
    "other_conditions" VARCHAR(500),
    "manner_of_death" VARCHAR(21) NOT NULL,
    "amendment_reason" VARCHAR(300),
    "signed_by_staff_id" UUID NOT NULL,
    "signed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_death_certificate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ip_body_handover" (
    "end_record_id" UUID NOT NULL,
    "handed_to" VARCHAR(8) NOT NULL,
    "handed_at" TIMESTAMPTZ(6) NOT NULL,
    "handed_by_staff_id" UUID NOT NULL,
    "witness_staff_id" UUID NOT NULL,
    "relative_name" VARCHAR(100),
    "relative_relation" VARCHAR(40),
    "id_proof_type" VARCHAR(16),
    "id_proof_last4" VARCHAR(4),
    "relative_phone" VARCHAR(20),
    "officer_name" VARCHAR(100),
    "officer_rank" VARCHAR(40),
    "badge_no" VARCHAR(40),
    "police_station" VARCHAR(100),
    "police_reference" VARCHAR(60),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_body_handover_pkey" PRIMARY KEY ("end_record_id")
);

-- CreateTable
CREATE TABLE "ip_death_registration" (
    "end_record_id" UUID NOT NULL,
    "reported_on" DATE NOT NULL,
    "registration_reference" VARCHAR(60) NOT NULL,
    "certificate_copy_sent" BOOLEAN NOT NULL,
    "recorded_by_staff_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "ip_death_registration_pkey" PRIMARY KEY ("end_record_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ip_death_certificate_end_record_id_version_no_key" ON "ip_death_certificate"("end_record_id", "version_no");

-- AddForeignKey
ALTER TABLE "ip_death_detail" ADD CONSTRAINT "ip_death_detail_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_detail" ADD CONSTRAINT "ip_death_detail_relatives_informed_by_staff_id_fkey" FOREIGN KEY ("relatives_informed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_detail" ADD CONSTRAINT "ip_death_detail_body_left_by_staff_id_fkey" FOREIGN KEY ("body_left_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_certificate" ADD CONSTRAINT "ip_death_certificate_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_certificate" ADD CONSTRAINT "ip_death_certificate_signed_by_staff_id_fkey" FOREIGN KEY ("signed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_body_handover" ADD CONSTRAINT "ip_body_handover_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_body_handover" ADD CONSTRAINT "ip_body_handover_handed_by_staff_id_fkey" FOREIGN KEY ("handed_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_body_handover" ADD CONSTRAINT "ip_body_handover_witness_staff_id_fkey" FOREIGN KEY ("witness_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_registration" ADD CONSTRAINT "ip_death_registration_end_record_id_fkey" FOREIGN KEY ("end_record_id") REFERENCES "ip_end_record"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ip_death_registration" ADD CONSTRAINT "ip_death_registration_recorded_by_staff_id_fkey" FOREIGN KEY ("recorded_by_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
