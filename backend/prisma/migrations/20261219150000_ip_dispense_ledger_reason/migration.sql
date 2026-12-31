-- Slice 20 (M6): the stock ledger reason of a ward dispense line (source_id = the ip_dispense_line). A new enum value is committed before anything uses it, so it is a migration of its own.
-- AlterEnum
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE 'IP_DISPENSE';
