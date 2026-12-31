-- Slice 16: an admission request can be ADMITTED (a portal admission has a bed allotted). Its own migration, as the value cannot be used in the transaction that adds it.
ALTER TYPE inpatient_admission_status ADD VALUE 'ADMITTED' BEFORE 'ADMITTED_EXTERNALLY';
