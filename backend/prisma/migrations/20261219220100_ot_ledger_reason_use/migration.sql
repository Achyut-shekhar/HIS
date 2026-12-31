-- Slice 22 (O7): the stock ledger reason of an item used in a case (source_id = the ot_item_use), in its own migration.
-- AlterEnum
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE 'OT_USE';
