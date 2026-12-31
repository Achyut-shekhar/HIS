-- AlterEnum
ALTER TYPE "opd_visit_status" ADD VALUE 'NOT_SEEN';

-- AlterTable
ALTER TABLE "encounter" ADD COLUMN     "not_seen_at" TIMESTAMPTZ(6),
ADD COLUMN     "not_seen_by_id" UUID,
ADD COLUMN     "not_seen_reason" VARCHAR(200);

-- AddForeignKey
ALTER TABLE "encounter" ADD CONSTRAINT "encounter_not_seen_by_id_fkey" FOREIGN KEY ("not_seen_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
