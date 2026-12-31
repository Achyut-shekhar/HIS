-- Slice 29 (E1), part 1: stores have a kind and sit on a unit. A unit HOLDS stock when a store sits on it; every other unit consumes what it is issued.
-- Adds the units MAIN-STORE and PHARMACY, the stores MAIN and TRANSIT, and links OPD_PHARMACY to PHARMACY and OT to the OT unit (his_app has no UPDATE on these columns, so the
-- owner backfills here; on a new database the seed creates OPD_PHARMACY and OT with their kind and unit). The other units of the slice (laboratory, radiology) come with the seed.

-- CreateEnum
CREATE TYPE "pharmacy_store_kind" AS ENUM ('MAIN', 'PHARMACY', 'OT', 'TRANSIT');

-- AlterTable
ALTER TABLE "pharmacy_store" ADD COLUMN     "kind" "pharmacy_store_kind",
ADD COLUMN     "unit_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "pharmacy_store_unit_id_key" ON "pharmacy_store"("unit_id");

-- AddForeignKey
ALTER TABLE "pharmacy_store" ADD CONSTRAINT "pharmacy_store_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "unit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Hand-written
-- =====================================================================
-- The rows below are written by the owner as the system user (audited).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);

INSERT INTO unit (code, name, kind) VALUES ('MAIN-STORE', 'Main store', 'STORE'), ('PHARMACY', 'Pharmacy', 'PHARMACY') ON CONFLICT (code) DO NOTHING;
-- The OT unit is the platform seed's; a database that has an OT store but no OT unit yet gets it here (the seed's upsert then leaves it as it is).
INSERT INTO unit (code, name, kind, department_id)
  SELECT 'OT-MAIN', 'Main operation theatre', 'OT', (SELECT d.id FROM department d WHERE d.code = 'ANAESTHESIOLOGY')
   WHERE EXISTS (SELECT 1 FROM pharmacy_store s WHERE s.code = 'OT')
  ON CONFLICT (code) DO NOTHING;

UPDATE pharmacy_store SET kind = 'PHARMACY', unit_id = (SELECT u.id FROM unit u WHERE u.code = 'PHARMACY') WHERE code = 'OPD_PHARMACY';
UPDATE pharmacy_store SET kind = 'OT', unit_id = (SELECT u.id FROM unit u WHERE u.code = 'OT-MAIN') WHERE code = 'OT';
INSERT INTO pharmacy_store (code, name, kind, unit_id) VALUES
  ('MAIN', 'Main store', 'MAIN', (SELECT u.id FROM unit u WHERE u.code = 'MAIN-STORE')),
  ('TRANSIT', 'In transit', 'TRANSIT', NULL);
SELECT set_config('app.user_id', '', false);

-- Every store has a kind; a unit is linked to every store but TRANSIT (stock issued and not yet received sits in no unit).
ALTER TABLE pharmacy_store ALTER COLUMN kind SET NOT NULL;
ALTER TABLE pharmacy_store ADD CONSTRAINT pharmacy_store_kind_unit CHECK ((kind = 'TRANSIT') = (unit_id IS NULL));
