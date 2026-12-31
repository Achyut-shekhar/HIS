-- Slice 30 verifier fix WF-V2. A shift that has already started keeps counting the person who was rostered on it, even if they are suspended or have left since: only shifts
-- that have not started drop a person who can no longer be rostered (hr_not_rosterable). From 20261226230000_workforce_review_fixes (WF-M1).
CREATE OR REPLACE FUNCTION hr_roster_unacknowledged(p_roster uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT count(*)::int
    FROM public.hr_roster r
   CROSS JOIN generate_series(0, 6) AS d(i)
   CROSS JOIN unnest(enum_range(NULL::public.hr_roster_shift)) AS sh(shift)
   CROSS JOIN LATERAL (SELECT public.hr_required_staff(r.unit_id, r.department_id, sh.shift, r.week_start + d.i) AS required) q
   WHERE r.id = p_roster AND q.required IS NOT NULL
     AND (SELECT count(*) FROM public.hr_roster_entry e
           WHERE e.roster_id = r.id AND e.date = r.week_start + d.i AND e.shift = sh.shift AND e.status = 'ON_DUTY' AND e.removed_at IS NULL
             AND (e.starts_at <= now() OR public.hr_not_rosterable(e.staff_id, e.date, r.unit_id, r.department_id) IS NULL)) < q.required
     AND NOT EXISTS (SELECT 1 FROM public.hr_roster_ack a
                      WHERE a.roster_id = r.id AND a.date = r.week_start + d.i AND a.shift = sh.shift AND char_length(btrim(a.note)) >= 10)
$$;
