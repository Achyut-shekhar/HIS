-- Slice 24 (D9, D13): an admission whose stay has ended. Its own migration (a new enum value cannot be used in the transaction that adds it); the guards,
-- CHECKs and tables that use it are in the next one.
ALTER TYPE "admission_status" ADD VALUE 'ENDED';
