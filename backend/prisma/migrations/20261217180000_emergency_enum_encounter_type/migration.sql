-- Slice 14 (emergency): an encounter can be an emergency case. ALTER TYPE ... ADD VALUE is its own migration: the value cannot be used in the transaction that adds it.
ALTER TYPE opd_encounter_type ADD VALUE 'EMERGENCY';
