-- Slice 25 (E10): the deceased mark of patients whose emergency case ended in a DEATH disposition before the mark existed. The earliest death wins when a patient has more
-- than one. Appointments they held stay as they are (a past record); the review cases of those dispositions were backfilled with the reviews (quality_reviews).
SELECT set_config('app.user_id', '4e6f11f8-7568-4f99-a722-9781243261c1', false);
UPDATE patient p SET deceased_at = d.death_at, deceased_source = 'ED_DEATH', deceased_source_id = d.id
  FROM (SELECT DISTINCT ON (x.patient_id) x.patient_id, x.id, x.death_at FROM ed_disposition x WHERE x.kind = 'DEATH' ORDER BY x.patient_id, x.death_at, x.id) d
 WHERE d.patient_id = p.id AND p.deceased_at IS NULL;
