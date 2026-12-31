# 0025 Nursing handover and diet (Inpatient care 6 and 7)

Date: 2026-12-19. Status: accepted.

Slice 21 (the workflows document's **Inpatient care steps 6 and 7**, and the daily cycle's "every shift change: nursing handover" row): a handover note for each patient in a ward or ICU at every shift change, a handover record that the next shift accepts (a handover not accepted, or not done, is flagged), the diet order of every admitted patient, and the kitchen list that shows diet changes at once. It builds on admission and beds ([0020](0020-admission-beds.md)), the census setting ([0021](0021-worker-census.md)), ward care ([0023](0023-ward-care.md): the chart, ward and department scope, `ipd_nurse_may`, ACCESS logging, how a chart tab is added) and the medication loop ([0024](0024-medication-loop.md): the shifts, missed doses per shift, how a seed plants past times).

The spec was the slice 21 file in `docs/specs/`, deleted with this record (it was never committed, so it is not in git history). Its sections are numbered H1 to H15; code comments and this record use those numbers.

**Process.** This ran as a workflow, as slices 11 to 20 did:
1. Shared contracts and rules first (`shared/src/contracts/handover-diet.js`, `shared/src/shifts.js`, `handover-rules.js`, `diet-rules.js`, four permissions, problem codes). The shift helpers moved from `medication-rules.js` to `shifts.js`, and `medication-rules.js` re-exports them.
2. Builders: two backend builders (roles, setting, handover; diet, kitchen list and the demo seed) and two frontend builders (handover screens; diet and kitchen screens). An earlier attempt had left the schema models, migration `20261219180000` and the frontend hooks; they were kept.
3. Two checks: a safety probe (eight findings, each proved by a failing test in a scratch copy) and a frontend and backend alignment check (eight findings; three the same as probe findings).
4. Fixers (one per side), a reconcile step for the backend fixer's contract changes, and an independent verifier that attacked the fixes and found four more defects, which were fixed.
5. Final runs, then a docs pass (this record, the handover pack, the user guide).

## What was built

- **Permissions (H1).** Four new, already in `shared/src/permissions.js`: `inpatient.handover.write` (ward nurse, per ward or ICU unit), `inpatient.handover.oversee` (nursing superintendent and medical superintendent, hospital-wide), `inpatient.diet.order` (ward nurse per unit; dietician hospital-wide) and `inpatient.kitchen.list` (kitchen and dietician, hospital-wide). Details: [security.md](../security.md).
- **Roles and logins (H1).** Three new roles in the platform seed: **Nursing superintendent** (`nursing_superintendent`, required profession NURSING; oversee, `inpatient.admission.read`, `inpatient.bed.read`), **Dietician** (`dietician`, no required profession; `inpatient.diet.order`, `inpatient.kitchen.list`, `inpatient.admission.read`, `patients.allergy.read`; **no** `inpatient.chart.read`) and **Kitchen** (`kitchen`, the kitchen list only). `ward_nurse` gained `inpatient.handover.write` and `inpatient.diet.order`; `medical_superintendent` gained the oversee permission. Designations `NURSING_SUPERINTENDENT`, `DIETICIAN` and `KITCHEN_SUPERVISOR` with their role pairs. The seed inserts every role permission with ON CONFLICT DO NOTHING, so a re-seed upgrades an already seeded database.
- **Shifts (H2).** Slice 20's shifts, now in `shared/src/shifts.js`: Morning 08:00 to 14:00, "Afternoon and evening" 14:00 to 20:00, Night 20:00 to 08:00 (hospital time); a night shift belongs to the date it starts. Added: the shift of a (date, shift) key and its bounds, the previous and next shift.
- **Handover record (H3).** One handover per ward or ICU unit and shift: `ip_handover` (status DRAFT, SUBMITTED, ACCEPTED or CLOSED), `ip_handover_note` (an SBAR note per patient in a bed: Situation required, Background, Assessment and Recommendation optional, up to 500 characters each; the last author; **frozen facts** filled at submission: early-warning score and band, missed doses in the shift, diet in words, "in ward at submit") and `ip_handover_addendum` (insert-only).
  - A ward nurse of the unit writes the handover of the shift in progress, or of the previous shift while it is still a draft or missing (late writing). The first saved note creates the draft; any ward nurse of the unit may write any patient's note, each note keeps its last author.
  - **Hand over** opens 60 minutes before the shift ends; every patient in a bed of the unit needs a note (`handover_incomplete` lists the beds); notes of patients who left stay with "in ward at submit" false; a unit with no patients hands over an empty handover. From then the notes are frozen.
  - **Accept handover** opens 30 minutes before the outgoing shift ends, for a handover that is SUBMITTED, by a ward nurse of the unit who did not hand it over and wrote no note of it (`same_nurse`); an optional comment; two nurses accepting at once give exactly one acceptance.
  - **Add addendum** by a ward nurse of the unit (or the nursing superintendent) until 48 hours after the shift ends.
  - **Close with a reason** by the nursing superintendent for a SUBMITTED handover that was not accepted, a draft, or a shift with no handover (the row is created CLOSED), once the shift has ended. Closing never fills or changes a note.
  - Every read of a handover writes one ACCESS audit event per patient shown.
- **Flags (H4), computed on read, no job.** `NOT_ACCEPTED` ("Handover not accepted by the next shift"): SUBMITTED and not accepted 30 minutes after the shift ended; always on. `NOT_HANDED_OVER` ("Handover not done"): a unit with a patient in a bed during the shift and no submitted, accepted or closed handover 30 minutes after the shift ended; only for shifts starting on or after the setting **`handover_first_date`** (unset means off). The last 3 days are read; a flag clears when the handover is accepted or closed. Shown on My ward, on the ward's Handover page and on the Handovers page.
- **Diet order (H6).** `ip_diet_order`: diet type (Normal, Soft, Semi-solid, Full liquid, Clear liquid, Tube feed, Nil by mouth), modifiers (Diabetic, Low salt, Low fat, Renal, High protein, Bland), food preference (Vegetarian, Vegetarian with egg, Non-vegetarian, Jain), the **food allergies** text the kitchen sees (up to 200), fluid limit (100 to 5000 mL a day), energy (500 to 5000 kcal), protein (10 to 300 g), instructions (up to 300), nil by mouth reason (up to 100) and "until" (at most 72 hours ahead). A change is a new order that names the one it replaces; one ACTIVE order per admission; orders are frozen except the move to SUPERSEDED. When a nil by mouth order's "until" has passed the diet reads "Nil by mouth ended at HH:mm: diet to confirm". Only for a patient IN_WARD in a bed. One shared function writes the diet in words for every screen.
- **Kitchen list (H10).** For the next meal (Breakfast 08:00, cut-off 06:30; Lunch 13:00, 11:00; Evening tea 16:30, 15:30; Dinner 19:30, 17:30), every patient in a bed by ward and bed: initials only, the diet, the food allergies text, fluid limit and instructions; "Nil by mouth: no tray", "No diet order: ask the ward" and "Diet to confirm: ask the ward" rows; totals per diet for cooking. **Late change** (written after the cut-off and before the meal) and **New** (written after the kitchen last selected **Mark changes seen**, `ip_kitchen_ack`). Print, and a 30-second refresh. No ACCESS event, because the list holds no name.
- **Screens.**
  - Ward nurse: the **Handover** page of the ward (from My ward), the **Handover** card and the **Diet** column on My ward, the chart's **Diet** and **Handover** tabs and the banner's Diet field.
  - Nursing superintendent and medical superintendent: **Handovers** (all wards, last 3 days, **Flagged only**, **View**, **Close with a reason**).
  - Dietician: **Diet orders** and a patient's diet page.
  - Kitchen and dietician: **Kitchen list**.
  - Navigation: "Handovers", "Diet orders" and "Kitchen list" in the group "Wards and beds".
- **API.** Under `/api/v1/inpatient`:
  - Handover: `GET /wards/:unitId/handover`; `PUT /wards/:unitId/handover/notes/:admissionId`; `POST /wards/:unitId/handover/submit` and `/close` (Idempotency-Key); `POST /handovers/:id/accept`; `POST /handover-notes/:id/addenda` (Idempotency-Key); `GET /handovers/:id`; `GET /handovers?unitId=&flagged=true` (oversee); `GET /admissions/:id/handover-notes` (the chart section).
  - Diet: `GET /admissions/:id/diet`; `POST /admissions/:id/diet-orders` (Idempotency-Key, 201 `{order, replaced}`); `GET /diet-orders?unitId=&flag=`.
  - Kitchen: `GET /kitchen-list?date=&meal=`; `POST /kitchen-list/seen` (Idempotency-Key).
  - The existing lists gained fields: the My ward answer `GET /wards/:unitId/census` has `unit.handover` and a `diet` on each patient in a bed; the chart has `diet` and `youCan.orderDiet`; the Inpatients search and Ward rounds rows have `diet`.
  - New problem codes: `handover_not_editable`, `note_version_stale`, `handover_too_early` (with `opensAt`), `handover_incomplete` (with the beds), `handover_already_closed`, `handover_not_submitted`, `same_nurse` (with the reason SUBMITTER or NOTE_AUTHOR), `addendum_window_passed`, `diet_order_changed`, `not_in_ward`.
- **Database (H11).** Four migrations and the new SQLSTATE **`HIS29`**:
  - `20261219180000_handover_setting`: the `handover_first_date` setting; both `app_setting` CHECKs re-created so an impossible date such as 2026-02-31 is refused for both date settings.
  - `20261219181000_handover`: the three handover tables, `ipd_unit_may(unit, user, permission)` (SECURITY DEFINER, the unit-scoped or hospital-wide check the diet guard reuses) and the three guards `ip_handover_guard`, `ip_handover_note_guard` and `ip_handover_addendum_guard`.
  - `20261219185000_diet`: `ip_diet_order`, `ip_kitchen_ack`, the IMMUTABLE function `ip_diet_modifiers_ok`, the partial unique index `ip_diet_order_one_active`, the CHECK `ip_diet_order_shape`, and the guards `ip_diet_order_guard` and `ip_kitchen_ack_guard`.
  - `20261219190000_handover_submitter_kept` (from the probe, HD-5): `ip_handover_guard` re-created so that no change of `submitted_at` or `submitted_by_staff_id` is accepted other than the DRAFT to SUBMITTED stamp.
  - All five tables are audited `full`, grant SELECT and INSERT (and column-level UPDATE where a state moves) to `his_app`, nothing to `his_report`, and no DELETE. Details: [database.md](../database.md), [security.md](../security.md).
- **Merge.** `ip_handover_note.patient_id` and `ip_diet_order.patient_id` are `frozen` in `PATIENT_MERGE_RULES` (`admission.patient_id` is frozen too, so the merge stays consistent).
- **Demo seed (H12).** Four logins (EMP-1039 to EMP-1042): `kusum.dimri` (nursing superintendent, verified nursing registration), `geeta.juyal` (ward nurse of the medical ward, verified nursing registration), `meena.thapliyal` (dietician, new department Dietetics) and `jagdish.bijalwan` (kitchen, new department Kitchen). Handover cases HO1 (medical ward, three shifts back: handed over by `pushpa.bisht`, accepted by `geeta.juyal`, one addendum), HO2 (two shifts back: handed over, **not accepted**) and HO3 (a draft in progress in the ICU by `lalita.rawat`); diet cases DT-A (N6), DT-B (N7, two orders), DT-C (N9, nil by mouth ended), DT-D (the ICU's two patients, no order) and a kitchen acknowledgement three hours before the run. Demo script scenario 4.18.

## Decisions

1. **Acceptance is a receipt, not an approval.** The next shift's nurse receives the handover as a nurse receives a transfer (slice 16); it does not go through `platform/approvals` (no payload hash, no re-authentication, no inbox). The separation that matters is kept in the database: the accepter is not the submitter and wrote no note (`HIS29`, API `same_nurse`).
2. **The dietician has no chart access (DT11).** The role holds `inpatient.diet.order`, `inpatient.kitchen.list`, `inpatient.admission.read` and `patients.allergy.read` but not `inpatient.chart.read`: she works from the diet page (banner, allergies, current order and history). A guessed chart or handover-notes address gives her 403. Cost: she cannot see observations or results in the system.
3. **The kitchen sees initials, bed and diet only (DT6).** No name, UHID, diagnosis, patient id or allergy list; the kitchen reads the "food allergies" text a nurse or dietician typed for it. No ACCESS event is written for the kitchen list.
4. **Doctors read the diet, they do not order it (DT3).** A doctor reads the Diet tab and the handover notes on the chart; they instruct the nurse.
5. **A change of diet names the order it replaces.** A stale replace, a replace of an unknown id, or a null replace over an existing order is `409 diet_order_changed`; concurrent first orders give exactly one (lock order: Idempotency-Key, then the admission row).
6. **Time windows are checked in the API, not in the database** (submit, accept, addenda, writable shifts, `nbm_until` in the future), because the tests move the app's clock and the database cannot follow it. The database keeps the shape, the states, the people and the frozen rows.
7. **The database stamps times and people.** `submitted_at`, `accepted_at`, `ordered_at`, the writer and the acknowledger are set by the guard triggers, so a forged value is overridden.
8. **Note version in the API is the stored version plus one** (probe HD-1): a new note is sent at version 0, a saved note shows 1 or more, so a first save can never overwrite a note saved meanwhile. `handover.version` counts state changes.
9. **Missed doses in a note's facts count MISSED, MISSED_CLOSED and OVERDUE** doses scheduled in the shift's own window (start inclusive, end exclusive): a dose still overdue at hand-over would be missed at shift end, so the next shift must know.
10. **Close is allowed once the shift has ended** (`now` at or after its end), not at the +30 minute flag instant. A draft is closed with its own version; `version: null` names only a shift with no row (verifier HV-2).
11. **Submit and save are for the shift in progress or the previous one.** A previous shift's draft or missing row can be written and handed over late.
12. **Lock order.** Idempotency-Key, the handover row, then admissions ascending; the empty unit creates its draft and submits in one transaction.
13. **"Had a patient in a bed during the shift"** for the NOT_HANDED_OVER flag means a bed stay overlapping the shift with the ward arrival recorded; an allotted bed the patient has not yet reached does not count.
14. **Diet visibility** has its own rule (`dietVisible`), not ward care's `careVisible`, which would 404 a dietician: unit scope means the unit of the current bed, hospital-wide sees every admission. A nurse asking about an admission with no open bed stay gets 404; a dietician gets 409 `not_in_ward`.
15. **The role on an order** is DIETICIAN only when the caller holds `inpatient.diet.order` hospital-wide and is not a ward nurse of the order's unit; otherwise WARD_NURSE (verifier HV-1). The database accepts the DIETICIAN label only with the hospital-wide grant.
16. **`GET /diet-orders` is for hospital-wide `inpatient.diet.order` holders, so the dietician only.** The oversee roles hold no `diet.order`; nothing was added for them.
17. **A nil by mouth order that has ended** counts under NIL_BY_MOUTH in the kitchen totals, and its row says "Diet to confirm: ask the ward".
18. **Mark changes seen** needs hospital-wide `inpatient.kitchen.list` and records the click time and the time of the list the kitchen had on screen (`seenUpTo`, see the follow-up fixes). New means written after `seenUpTo`.
19. **Frontend.** Ward nurses get no new menu entry: they reach Handover from My ward and Diet from the chart and My ward. The Handovers page's ward picker comes from the bed board and shows only to a user who also holds `inpatient.bed.read` (the nursing superintendent). The dietician's ward and flag filters run in the browser. Every request body is parsed with the shared schemas before it is sent.

## Departures from the spec

1. **H5 and H7, the My ward path.** The spec says "GET /ward"; the built answer is `GET /wards/:unitId/census` with `unit.handover` (the contract header's comments were corrected in the docs pass).
2. **H12, HO3 is in the ICU, not the HDU.** The demo HDU has no patients; the ICU has two (R6 and E).
3. **H6.2, the "waiting" block.** The handover page and the My ward block also carry `waiting` (the SUBMITTED handover awaiting acceptance, previous shift first) and each patient has `previousNote`; the contract file's schemas do not list them (the answers are not zod-validated).
4. **H10, `GET /diet-orders`** is not for "oversee roles" (decision 16).
5. **H3.5, close.** A draft can be closed as well as a submitted handover or a missing row (the states of H3.6 allow DRAFT to CLOSED).
6. **H12, the seeded facts.** In the planted handovers the early-warning score is the patient's latest score now, missed doses are 0 (1 for N6 in HO2) and the diet summary is "No diet order": demo approximations, since the past cannot be recomputed.
7. **H13, late writing in the browser.** Built in the follow-up fixes below: the **Previous shift** card has a note editor for each patient while that shift is a draft (or has no handover yet), and the **Hand over the previous shift** button.
8. **`plantHandover` and the demo seed** plant HO1 and HO2 by disabling the two handover guards for one transaction as the database owner (as slices 19 and 20 did). The shape CHECKs, the unique indexes and the audit triggers stay on. Without `MIGRATION_DATABASE_URL` they are skipped and the summary says `NO_OWNER_CONNECTION`.
9. **`migrate dev` still fails here with a shadow-database permission error** (as in slices 19 and 20); the generated DDL was assembled with the hand-written guards in the migration files. `npm run db:check` passes.

## What the checks found

**The safety probe** (a scratch copy; eight findings, each with a failing test; the regression tests are in the repository: [`backend/test/handover-diet-probe-regressions.test.js`](../../backend/test/handover-diet-probe-regressions.test.js), 12 tests after the verifier's fixes):
- **HD-7 (high, both sides)**, My ward never showed the Handover card: the server put `handover` at the top level of the census answer and the screen read `unit.handover`. **Fixed (backend):** the answer is `unit.handover`, as the contract says; the screen reads only that (a first frontend fix that accepted both was removed in the reconcile step).
- **HD-1 (high, both)**, version 0 meant both "no note" and "the note just saved", so a second nurse silently overwrote a note. **Fixed:** decision 8.
- **HD-2 (medium)**, from 00:00 to 08:00 the flags missed the oldest night shift's handover (a false "Handover not done" and a lost NOT_ACCEPTED; the builder's look-back test failed between 14:00 and 20:00). **Fixed:** handovers are read back to the earliest of the look-back and the flag shifts.
- **HD-3 (medium, both)**, the Handovers page sent `version: null` to close a draft and the server refused. **Fixed:** the page reads the draft's version and sends it; the server first accepted null for a draft too, which the verifier showed to be wrong (HV-2).
- **HD-6 (medium, frontend)**, no late hand-over. **Fixed in part, then in full by the follow-up fixes:** the button **Hand over the previous shift** was added first; the editors for the previous shift's notes came later.
- **HD-4 (medium)**, the answers to submit, close and save showed every patient's note but wrote no ACCESS row. **Fixed:** one row per patient shown.
- **HD-5 (low)**, in raw SQL an accept or close could rewrite who handed the handover over and when. **Fixed:** migration `20261219190000`.
- **HD-8 (low)**, a ward nurse with a hospital-wide grant had her diet orders labelled Dietician. **Fixed:** decision 15 (the first fix, labelling by the ward-care scope, itself broke a unit-scoped dietician: HV-1).
- Held up: one ACTIVE diet order per admission (concurrent and raw SQL), stale replace, frozen orders, nil by mouth rules, refusals when the patient is not in a bed, the transfer moving the kitchen row at once, the kitchen seeing initials only, no patient data in URLs or logs, guessed ids from another ward, a doctor, the kitchen or the dietician refused, shift and meal edges at 02:30, 08:30, 14:30 and 18:30 UTC, and merge consistency.
- **Raised as a question for the hospital, then fixed (K-NEW):** "Mark changes seen" stamped the click time, so an order written in the up-to-30-second gap since the kitchen's last refresh never showed New. See the follow-up fixes.

**The alignment check** (both sides read; nothing run) found every handover, diet and kitchen path, method, request body, Idempotency-Key and problem code matching, both sides using the shared shift, meal and diet rules, every spec screen present and the navigation gating matching the seeded grants. Eight findings: **F1** (the same as HD-7), **F2** (the same as HD-3), **F3** (late writing, partly built: HD-6), **F4** (the kitchen meal picker had no option when the next meal is tomorrow's breakfast: **fixed**), **F5** (a nil by mouth request could carry hidden energy and protein values: **fixed**, they are sent as null), **F6** (the chart's Handover tab showed "Left the unit" twice: **fixed**; Accept can show on two handovers: **fixed in the follow-up fixes**), **F7** (no explanation when Accept is not yet open: **fixed**, "You can accept from HH:mm."), **F8** (the contract header comments differed from the built API: **fixed in the docs pass**).

**The reconcile step** made the frontend follow the backend fixer's contract changes (`unit.handover`).

**The verifier** attacked the fixes in a second scratch copy. HD-1, HD-4, HD-5 and HD-7 held up. Four defects were found and fixed, with their probes in the regression file:
- **HV-1 (medium)**, the HD-8 rule ignored the order's unit: a dietician granted for one ward got a 500 (HIS29) on every diet order, and a nurse who is also the hospital's dietician was labelled WARD_NURSE in other wards. **Fixed:** decision 15.
- **HV-2 (low)**, close with `version: null` also closed a draft a nurse had started after the superintendent's page showed nothing. **Fixed:** decision 10.
- **HV-3 (low)**, from 00:00 to 08:00 the oversight list also showed the morning and evening handovers of four days back. **Fixed:** a handover older than the look-back is listed only when its shift is a flag shift.
- **HV-4 (older test fault)**, a test in `handover.test.js` (NOT_HANDED_OVER needs a patient in a bed during the shift and the setting) failed whenever the suite ran outside 08:00 to 14:00 IST, because it assumed the shift two ahead starts on a later date. **Fixed:** the setting is set a day after the shift's date.

## Final checks

- **Backend, one full run on the final code** (database `his_test_hofinal`, 4 workers, 580 s): **183 files, 3323 tests: 3322 passed, 1 skipped, 0 failed.** No fix and no second run were needed.
- **Shared:** 48 files, 1106 tests, all passed.
- **Frontend, one full run:** 144 files, 1956 tests, all passed (156.8 s). `npx eslint frontend` clean. `npm run build -w frontend` succeeds (the existing warnings: a main chunk of 1,142 kB, and two `INEFFECTIVE_DYNAMIC_IMPORT` cases, `radiology/report/ReportPage.jsx` and `opd/consultation/ConsultationPage.jsx`).
- **Lint:** `npx eslint backend shared` printed nothing (exit 0).
- **Database:** `npm run db:check` passes ("migrations replay to exactly prisma/schema", "database matches prisma/schema"); the four migrations are applied to `his_dev` (not wiped, not seeded).
- **New tests** (as the builders reported them; the fixers' and the verifier's additions are not re-counted): backend `handover.test.js` 23, `handover-db.test.js` 14 (raw SQL as `his_app`), `diet.test.js` 17, `diet-db.test.js` 13, `handover-diet-probe-regressions.test.js` 12, and the demo seed test (`demo-seed.test.js`, 21 tests, with a committed test that uses the owner connection to check the planted handovers, the ended nil by mouth, the five-hour-old order and the three-hour-old acknowledgement); frontend `handover.test.jsx` 18, `handover-fixes.test.jsx`, `diet.test.jsx` 17 and the navigation tests; shared tests for shifts, handover rules and diet rules (hostile values for every schema).
- **Not tested:** a real patient merge with a handover note or a diet order (only the generic merge-rules test covers the two new rules); a patient leaving the unit is simulated by ending the bed stay as the database owner, not through the transfer API; the weak frontend test "a ward nurse with only unit grants cannot open Diet orders" only proves that a user with no permissions gets a refusal page (route gating is covered by the navigation test).
- **Not run:** e2e (no handover or diet journey exists). The next integration run should cover: a nurse writes notes and hands over; a nurse of the next shift accepts; the nurse who wrote it cannot; a handover left unaccepted is flagged and closed with a reason; a nurse orders a diet; the dietician replaces it; the kitchen list shows it as Late change and New, with initials only; nil by mouth shows no tray.
- **Test databases.** The builders', probe's, fixers', verifiers' and the final runs' databases were dropped (a database with its `_tpl` and `_w*` copies).

## Follow-up fixes

The three items this record first listed as still open were built afterwards, then attacked by an independent verifier, whose eight defects were fixed.

**1. K-NEW: New compares with the list the kitchen read, not the click.**
- Migration `20261219200000_kitchen_ack_seen_up_to`: `ip_kitchen_ack.seen_up_to` (TIMESTAMPTZ NOT NULL, backfilled to `acked_at`, indexed). `ip_kitchen_ack_guard` is re-created: still no UPDATE or DELETE, and the database clamps a future `seen_up_to` to now. Grants unchanged (insert-only for `his_app`). Applied to `his_dev`; `npm run db:check` passes.
- `POST /kitchen-list/seen`: body `{}` is now `{ seenUpTo }` (the `asOf` of the list on screen; strict; missing or malformed is 422; older than 24 hours is 422 on the field `seenUpTo`, "Refresh the kitchen list, then mark the changes seen"). The 201 answer `{ seenAt, seenBy }` is now `{ seenAt, seenUpTo, seenBy }`; a replay returns the same answer.
- `GET /kitchen-list` keeps `lastSeenAt` and gains `lastSeenUpTo` and `lastSeenBy`. A row's `isNew` is `orderedAt` after `lastSeenUpTo` (it was after `lastSeenAt`); with no acknowledgement every order is New.
- Screen: **Mark changes seen** sends the `asOf` of the list on screen; the line reads "Changes last marked seen at (time) by (name)." (it had no "by (name)").

**2. Accept only on the handover the server names as waiting.** The Handover page shows **Accept handover**, "You can accept from HH:mm." and the same-nurse notice only on the handover whose id is `waiting.handoverId`; the card "Handover waiting for acceptance" shows only for that one. A previous handover that is not the waiting one goes in "Previous shift" with no Accept. My ward's Handover card offers Accept only when `waiting` is set and `youCan.accept` is true.

**3. Editing the previous shift's notes.** While the previous shift is a draft, or has no handover yet, and `youCan.writePrevious` is true, the card "Previous shift: (shift)" has a note editor for each patient in a bed (the same four boxes and **Save note**, sent with the previous shift's date and shift), the notes of patients who have left (read only) and **Hand over the previous shift**.

**The verifier** found eight defects (S21XV-1 to 8), all fixed, with regression tests:
- **S21XV-1 (high, frontend):** at a shift change a half-typed note could be saved into the new previous shift, over another nurse's note (the editor's key left out the shift). **Fixed:** the shift is in the key of both editors.
- **S21XV-2 (medium, backend):** an order whose transaction began before the list's `asOf` but committed after the list was read never showed New (a nil by mouth order could be hidden from the kitchen). **Fixed:** New is measured against `seenUpTo` minus a 10-second grace (`NEW_GRACE_MS`, longer than any write transaction). Cost: an order written up to 10 seconds before the list read may show New once more.
- **S21XV-3 (medium, frontend):** after one lost response, **Mark changes seen** failed on every click (the key was reused with a new body). **Fixed:** the key follows the body.
- **S21XV-4 (low, older server rule):** a late hand-over of the previous shift required a note for a patient who arrived after that shift ended. **Fixed:** for a shift that is not in progress, only stays that began before it ended need a note. Not done: refusing such a note in `saveNote`, and hiding that patient's editor on screen.
- **S21XV-5 (low):** notes of patients who had left were hidden while the editors showed. **Fixed:** shown read only.
- **S21XV-6 (low, test):** the kitchen privacy test in `diet.test.js` failed once any acknowledgement existed in the shared test database, because `lastSeenBy` carries a staff name. **Fixed:** it checks the patient rows only.
- **S21XV-7 (low):** late writing was not offered when the previous shift had no handover row. **Fixed.**
- **S21XV-8 (nit):** the previous-shift editor showed the current shift's missed doses and new orders. **Fixed:** the facts are hidden there.

**Tests (targeted runs only; the full suites were not re-run for these fixes, and slice 22's final full runs cover them).**
- First builders: backend `diet`, `diet-db`, `handover-diet-probe-regressions` and `demo-seed`, 67 tests; shared `handover-diet.test.js`, 20 tests; frontend inpatient folder, 14 files, 216 tests. Eslint clean; `npm run build -w frontend` builds; `npm run db:check` passes.
- Verifier fixes: frontend `src/features/inpatient`, 15 files, 219 tests; backend regression file plus the diet and handover feature tests, 5 files, 86 tests. New: `handover/handover-late.test.jsx` (5 tests) and 3 tests in the regression file. The S21XV-4 test was not run against the unfixed code, so it has not been shown to fail without the fix.

## Still open

- **Once, after pulling this slice:** `npm run db:migrate`, then `npm run db:seed` (the roles `nursing_superintendent`, `dietician` and `kitchen`, the three designations and the grants), and IT creates the logins: the nursing superintendent needs a verified Nursing registration; the dietician and the kitchen need none. For the "Handover not done" flag set the date with `npm run setting:set -w backend -- handover_first_date YYYY-MM-DD`; until then that flag is off.
- **Hospital decisions** (defaults in [open-decisions.md](../handover/open-decisions.md), DT1 to DT12): the shifts, the handover windows (60 minutes, 30 minutes, 48 hours), who writes a diet order, the SBAR note, the meal times and cut-offs, what the kitchen sees, the diet values, the same-nurse rule, the start date of the "not done" flag, no registration for a dietician, no chart for a dietician and meals as part of the room charge.
- **Not built:**
  - the server does not refuse a previous-shift note for a patient who arrived after that shift ended, and the screen still shows that patient's editor (the late hand-over no longer requires the note);
  - messages: a flag shows on screens only, nobody is messaged;
  - rosters, and "roster checked against punches" (HR 3 and 4);
  - diet charges (meals are part of the room charge), food stock, discharge (slice 24 will end the diet order), OT fasting rules (slice 22);
  - editing the meal times, the cut-offs, the diet lists or the shift times in the app (software change);
  - a dietetics registration in the system (PROFESSIONS has Medical, Nursing and Pharmacy only).
- **To look at:** any new permission needs the doctor's, ward nurse's and superintendent's permission lists in `access-notify`, `clinical-grants`, `registrations` and `logins` tests updated (done here).
- **Next slice:** following the workflows document, **OT booking and the OT day** (Inpatient care 8 and 9).
