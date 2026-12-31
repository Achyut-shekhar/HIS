-- Slice 28 (E6, E10): the interim bill the worker makes for a long stay: one per admission per hospital day, whatever runs it and however often (the system user's own interim bills only;
-- the billing executive may make as many as the work needs). The service checks first under the admission lock; this is the backstop. hospital_date() is IMMUTABLE.
CREATE UNIQUE INDEX ip_bill_one_system_interim_per_day ON ip_bill (admission_id, public.hospital_date(made_at))
  WHERE kind = 'INTERIM' AND created_by_id = '4e6f11f8-7568-4f99-a722-9781243261c1';
