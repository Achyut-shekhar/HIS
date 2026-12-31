-- Slice 20 (M6): the ledger reason of a cancelled ward dispense line (source_id = the line), in its own migration.
-- AlterEnum
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE 'IP_DISPENSE_CANCEL';
