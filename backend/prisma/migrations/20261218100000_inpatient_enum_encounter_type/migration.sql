-- Slice 16 (admission, beds and deposits): an encounter can be an inpatient admission's. ALTER TYPE ... ADD VALUE is its own migration: the value cannot be used in the transaction that adds it.
ALTER TYPE opd_encounter_type ADD VALUE 'IPD';
