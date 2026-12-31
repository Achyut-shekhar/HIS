-- Slice 22 (O8): the charge source of the case's anaesthesia charge (source_id = the ot_case), in its own migration.
-- AlterEnum
ALTER TYPE "billing_charge_source" ADD VALUE 'OT_ANAESTHESIA';
