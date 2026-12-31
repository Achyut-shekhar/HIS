-- Slice 22 (O7): the stock ledger reason of a cancelled item use, in its own migration.
-- AlterEnum
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE 'OT_USE_CANCEL';
