-- Slice 22 (O7): the charge source of an item used in a case (source_id = the ot_item_use), in its own migration.
-- AlterEnum
ALTER TYPE "billing_charge_source" ADD VALUE 'OT_ITEM_USE';
