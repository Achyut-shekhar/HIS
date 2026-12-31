-- Slice 20 (M6): the charge source of a medicine dispensed to the ward (source_id = the ip_dispense_line), in its own migration.
-- AlterEnum
ALTER TYPE "billing_charge_source" ADD VALUE 'PHARMACY_IP_DISPENSE_LINE';
