-- Slice 28 (E5, Billing 2's control: "a done but not billed report catches leakage"): billing_not_billed lists, for every kind of work that carries a charge, what is done and has no
-- charge, what is done after its charge was reversed, and the charge exceptions left open. security_invoker: it reads what the caller may read. Columns:
--   tab          DONE_NO_CHARGE | DONE_AFTER_REVERSAL | EXCEPTION_WAITING
--   source_type  the charge's source type (billing_charge_source), source_id its source (a visit, an order item, a dispense line, a census line, an OT case or an item use)
--   event_id     the row's own id (the source for the first two lists, the exception for the third)
--   done_on      the hospital date the work was done (the exception's date for the third)
--   encounter_id, admission_id (null for a visit that is not an admission), department_id, description, exception_id, created_at (the exception's, for its age)
-- Rules (the map of the sources is in docs/database.md). A source with any charge exception (open, or priced into a charge) is never in the first list: the exception queue owns it; an
-- open one moves to the third list after 2 days. A free follow-up is a zero-price charge row, so it is charged. Cancelled and not-seen visits are not done. A bed-day is a census line that
-- is the current one of its date (a carried line stands for its original, a superseded run's line is not current) in a run that finished. Anaesthesia is a case's signed record.
CREATE VIEW billing_not_billed WITH (security_invoker = true) AS
WITH ev AS (
  -- the consultation: posted when the visit is made
  SELECT 'OPD_CONSULTATION'::billing_charge_source AS source_type, e.id AS source_id, e.id AS encounter_id, e.service_date AS done_on, e.department_id,
         s.name AS description, false AS order_work
    FROM public.encounter e JOIN public.billable_service s ON s.id = e.consultation_service_id
   WHERE e.type IN ('OPD', 'EMERGENCY') AND e.status NOT IN ('CANCELLED', 'NOT_SEEN')
  UNION ALL
  -- an order item that was worked on: a lab result entered, or a study finished
  SELECT 'OPD_ORDER_ITEM', i.id, i.encounter_id, d.done_on, e.department_id, s.name, true
    FROM public.clinical_order_item i
    JOIN public.encounter e ON e.id = i.encounter_id
    JOIN public.billable_service s ON s.id = i.service_id
    JOIN LATERAL (
      SELECT min(w.done_on) AS done_on FROM (
        SELECT public.hospital_date(r.entered_at) AS done_on FROM public.lab_result r WHERE r.order_item_id = i.id
        UNION ALL
        SELECT public.hospital_date(b.finished_at) FROM public.rad_booking b WHERE b.order_item_id = i.id AND b.status = 'FINISHED' AND b.finished_at IS NOT NULL
      ) w
    ) d ON d.done_on IS NOT NULL
  UNION ALL
  -- a medicine handed over (the charge was posted when it was prepared)
  SELECT 'PHARMACY_DISPENSE_LINE', l.id, d.encounter_id, public.hospital_date(d.handed_over_at), e.department_id, coalesce(di.brand_name, g.name, di.code), true
    FROM public.dispense_line l
    JOIN public.dispense d ON d.id = l.dispense_id AND d.status = 'HANDED_OVER' AND d.handed_over_at IS NOT NULL
    JOIN public.encounter e ON e.id = d.encounter_id
    JOIN public.drug_item di ON di.id = l.item_id LEFT JOIN public.drug_generic g ON g.id = di.generic_id
  UNION ALL
  -- a medicine dispensed to the ward and not cancelled
  SELECT 'PHARMACY_IP_DISPENSE_LINE', l.id, d.encounter_id, public.hospital_date(d.dispensed_at), e.department_id, coalesce(di.brand_name, g.name, di.code), true
    FROM public.ip_dispense_line l
    JOIN public.ip_dispense d ON d.id = l.dispense_id
    JOIN public.encounter e ON e.id = d.encounter_id
    JOIN public.drug_item di ON di.id = l.item_id LEFT JOIN public.drug_generic g ON g.id = di.generic_id
   WHERE l.cancelled_at IS NULL
  UNION ALL
  -- a bed-day: the original census line of a finished run that is still the current one of its date
  SELECT 'IPD_BED_DAY', l.id, a.encounter_id, r.census_date, a.department_id, 'Bed-day, ' || bc.name, false
    FROM public.census_line l
    JOIN public.census_run r ON r.id = l.run_id AND r.status = 'SUCCEEDED'
    JOIN public.admission a ON a.id = l.admission_id AND a.status <> 'CANCELLED'
    JOIN public.bed_class bc ON bc.id = l.bed_class_id
   WHERE l.carried_from_id IS NULL AND public.census_line_is_current(l.id)
  UNION ALL
  -- the three OT charges of a closed case, posted when it closed
  SELECT t.source_type, c.id, a.encounter_id, public.hospital_date(c.closed_at), a.department_id, t.label || ': ' || s.name, false
    FROM public.ot_case c
    JOIN public.ot_booking b ON b.id = c.booking_id
    JOIN public.admission a ON a.id = b.admission_id
    JOIN public.billable_service s ON s.id = b.procedure_service_id
    CROSS JOIN (VALUES ('OT_PROCEDURE'::billing_charge_source, 'Procedure'), ('OT_ANAESTHESIA', 'Anaesthesia'), ('OT_TIME', 'OT time')) AS t(source_type, label)
   WHERE c.status = 'CLOSED' AND c.closed_at IS NOT NULL
     AND (t.source_type <> 'OT_ANAESTHESIA' OR EXISTS (SELECT 1 FROM public.ot_anaesthesia_record r WHERE r.case_id = c.id))
  UNION ALL
  -- an item used in a closed case (charged when it was recorded)
  SELECT 'OT_ITEM_USE', u.id, a.encounter_id, public.hospital_date(u.created_at), a.department_id, coalesce(di.brand_name, g.name, di.code), false
    FROM public.ot_item_use u
    JOIN public.ot_case c ON c.id = u.case_id AND c.status = 'CLOSED'
    JOIN public.ot_booking b ON b.id = c.booking_id
    JOIN public.admission a ON a.id = b.admission_id
    JOIN public.drug_item di ON di.id = u.item_id LEFT JOIN public.drug_generic g ON g.id = di.generic_id
   WHERE u.status = 'ACTIVE'
)
SELECT 'DONE_NO_CHARGE'::text AS tab, ev.source_type, ev.source_id, ev.source_id AS event_id, ev.done_on, ev.encounter_id,
       (SELECT a.id FROM public.admission a WHERE a.encounter_id = ev.encounter_id) AS admission_id,
       ev.department_id, ev.description, NULL::uuid AS exception_id, NULL::timestamptz AS created_at
  FROM ev
 WHERE NOT EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = ev.source_type AND c.source_id = ev.source_id AND c.entry_type = 'CHARGE')
   AND NOT EXISTS (SELECT 1 FROM public.charge_exception x WHERE x.source_type = ev.source_type AND x.source_id = ev.source_id)
UNION ALL
SELECT 'DONE_AFTER_REVERSAL', ev.source_type, ev.source_id, ev.source_id, ev.done_on, ev.encounter_id,
       (SELECT a.id FROM public.admission a WHERE a.encounter_id = ev.encounter_id), ev.department_id, ev.description, NULL::uuid, NULL::timestamptz
  FROM ev
 WHERE ev.order_work
   AND EXISTS (SELECT 1 FROM public.charge c WHERE c.source_type = ev.source_type AND c.source_id = ev.source_id AND c.entry_type = 'REVERSAL')
UNION ALL
SELECT 'EXCEPTION_WAITING', x.source_type, x.source_id, x.id, public.hospital_date(x.created_at), x.encounter_id,
       (SELECT a.id FROM public.admission a WHERE a.encounter_id = x.encounter_id), e.department_id, s.name, x.id, x.created_at
  FROM public.charge_exception x
  JOIN public.encounter e ON e.id = x.encounter_id
  JOIN public.billable_service s ON s.id = x.service_id
 WHERE x.resolved_at IS NULL AND x.created_at < now() - interval '2 days'
   AND NOT (x.source_type = 'IPD_BED_DAY' AND NOT EXISTS (SELECT 1 FROM public.census_line l WHERE l.id = x.source_id AND public.census_line_is_current(l.id)))
   AND NOT (x.source_type = 'OPD_CONSULTATION' AND e.status IN ('CANCELLED', 'NOT_SEEN'))
   AND NOT (x.source_type = 'OPD_ORDER_ITEM' AND EXISTS (SELECT 1 FROM public.clinical_order_item i WHERE i.id = x.source_id AND i.status = 'CANCELLED'))
   AND NOT (x.source_type = 'OT_ITEM_USE' AND EXISTS (SELECT 1 FROM public.ot_item_use u WHERE u.id = x.source_id AND u.status <> 'ACTIVE'));

REVOKE ALL ON billing_not_billed FROM PUBLIC, his_report;
GRANT SELECT ON billing_not_billed TO his_app;
