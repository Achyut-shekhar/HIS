-- Slice 14: the reason of the revision that identifies an unknown emergency patient. ALTER TYPE ... ADD VALUE is its own migration.
ALTER TYPE "patient_change_reason" ADD VALUE 'IDENTIFIED';
