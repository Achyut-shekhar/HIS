-- Phase 2 slice 17: the charge source of a census bed-day (source_id = the census line). A new enum value is committed before anything
-- uses it, so it is a migration of its own.
-- AlterEnum
ALTER TYPE "billing_charge_source" ADD VALUE 'IPD_BED_DAY';
