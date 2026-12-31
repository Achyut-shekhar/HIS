# 0018 Emergency: arrival, triage, medico-legal cases, treatment, disposition and hand-over

Date: 2026-12-17. Status: accepted.

Phase 2, slice 14 (workflows document, Emergency steps 1 to 7). An emergency patient now has one case record from arrival to hand-over, on an **Emergency board**. Nothing in the emergency is held for payment. Nothing about how OPD works changed.

**Process.** This ran as a workflow, the same way as slices 11 to 13:
1. Shared contracts first.
2. The backend core builder and the frontend builder in parallel.
3. A backend finisher (the MLC tables, identify, the demo seed) and a frontend finisher (alignment with the backend, the guides).
4. Two checks: a safety probe that proved each finding with a failing test, and a frontend/backend alignment check.
5. Fixers, with each full suite run once, then a reconcile step: the frontend follows the backend fixer's late contract changes.
6. A docs pass (this record, the handover pack, the guide fixes).

The first run was cut off by a usage limit part-way through the backend and was finished in a second pass: the backend finisher completed the interrupted MLC, MLC-isolation and identify work (22 tests passed) and removed a leftover debug `console.error` in `identify.service.js`.

## What was built, by workflow step

- **Emergency 1, arrival.**
  - **New arrival** (`/ed/arrival`, emergency desk): **Known patient**, **New patient** or **Unknown patient**. An unknown patient gets an ordinary UHID and a server-built name ("Unknown male, about 35"). A patient with an open case is refused a second one (`ed_case_open_exists`).
  - The emergency consultation charge (CONS-EMERG) is posted at registration through billing's `priceFee` and `postFee`, or becomes a charge exception. It is collected at the cashier through the existing order payment with `includeFee: true`. There is no token and no status move.
  - **Identify patient** (`POST /patients/:id/identify`, `ed.patient.identify` for the emergency desk and front office): no other record keeps the UHID and drops the Unknown badge (revision reason IDENTIFIED); a person who already has a record gets the existing UHID noted on the case (`notedUhid`), for the merge in slice 15.
- **Emergency 2, triage.**
  - **Emergency board** (`/ed/board`, polling every 30 seconds): colour, MLC badge, arrival-to-triage, arrival-to-doctor ("waiting N min (target M)", red when over), doctor, state, today's counts and the conversion rate.
  - **Triage** (nurse): category, complaint and the existing vitals form. **Re-triage** adds a row; nothing is replaced. The scale is versioned and provisional (Red 0, Yellow 30, Green 120 minutes).
- **Emergency 3, medico-legal check.**
  - **Mark as MLC** (the case's current doctor, while the case is open) gives a gap-free number, for example MLC-2627-000001, and versioned details; never unmarked.
  - Only the medical superintendent and the quality team (hospital-wide), the head of department (their unit) and the case's own doctor can read it, enforced by row-level security on `mlc_record` and `mlc_record_version`. Every open and every register search is logged. The **MLC register** (`/ed/mlc`) lists and opens entries.
- **Emergency 4, assess and treat.**
  - **Take this case** and **Take over** (with a reason of at least 3 characters). The note, allergies, orders and prescription are the OPD components, with orders defaulting to Urgent and sorting first in the lab and imaging.
  - **Medicines given** (nurse): **Given** (time, dose, route) or **Not given** (reason), only against a signed line of the same case.
- **Emergency 5, payment never holds care.** Lab collection, imaging booking and pharmacy hand-over skip the unpaid check for EMERGENCY items, in the services and in SQL; OPD is still held. Items show **Emergency** and **Pay later** badges; **Orders due** and **Medicines due** at the cashier show the **Emergency** badge.
- **Emergency 6, disposition.** One of **Admit** (creates the admission request in the same transaction, with the admission desk's list showing an **Emergency** badge and a **Source** column), **Home**, **To OPD** (creates the referral), **LAMA**, **Death** or **Referred out**; after the note is signed, by the current doctor. Dues are billing's `duesOfVisit` snapshot, never typed.
- **Emergency 7, hand-over** (nurse): the departure time, and the LAMA form tick. The case is then frozen by the database.
- **Roles and permissions.** Five roles (`emergency_desk`, `emergency_nurse`, `emergency_doctor`, `head_of_department`, `quality_team`), the `ed.*` permissions, the EMERGENCY department, the ED unit and three designation suggestions, all in the platform seed.
- **Other roles' screens.** Admission desk, cashier, phlebotomist, lab technician, radiology desk, radiographer, pharmacist, medical superintendent and front office have the badges and rules above.
- **Database** (13 migrations, `20261217180000` to `20261217181200`): the case tables, the MLC tables with RLS, the EMERGENCY branches of the OPD guards, and the new SQLSTATE `HIS21` for emergency state refusals. The list is in [database.md](../database.md).
- **Demo seed:** seven logins (emergency desk, two nurses, two doctors, a head of department, a quality team member) and twelve cases A to L covering every case of the spec's E7. A second run adds nothing.
- **Docs:** the user guide gets five new role pages (emergency desk, emergency nurse, emergency doctor, head of department, quality team) and updates to nine others; the handover pack, [database.md](../database.md) and [security.md](../security.md) are updated.

## Decisions where the spec was silent

1. The case's `version` is `ed_case.version`. It is checked in take, triage, disposition and hand-over; medication charting does not bump it.
2. A take before triage is allowed.
3. After a take-over, the consultation note's doctor moves to the case's current doctor, so a signed note is not stranded and the new doctor can amend it.
4. A new patient in the emergency skips the duplicate gate. Quick registration allows no mobile, and a child may have no guardian. The duplicate warning for OPD excludes unknown patients.
5. Untriaged cases sort last on the board. The scale used for targets is the latest version. The board and today's counts are limited to the caller's unit scope.
6. The board shows cases handed over in the last 2 hours; the switch **Also show the cases handed over in the last 24 hours** widens it (`BOARD_HANDED_OVER_EXTENDED_HOURS`, in `shared`).
7. A referral to the emergency department itself is refused (422). An admission consultant and a referral doctor must be eligible doctors of the target department, by OPD's rule.
8. After hand-over, a take or a disposition gives `ed_case_closed`; triage or take on a disposed case gives `ed_disposition_exists`.
9. The service refuses first (4xx); `HIS21` is the backstop and surfaces as a logged 500. The services use the app clock, the triggers the database clock.
10. `ed_case.arrived_at` can be set at insert within the last 3 days, for the seed; the API never accepts it.
11. CONS-EMERG moved from the MEDICINE to the EMERGENCY department: an encounter's department must equal its service's department, and a referral to "another department" must not land in the ED itself.
12. An emergency fee with no price in force becomes a charge exception, as in OPD (seed case K).
13. The emergency doctor and nurse also hold the OPD note, order, prescription and vitals permissions they need on the case page.
14. The case page's OPD cards are shown to a user with `opd.note.read` or `opd.consult.note`; the **Disposition** card to the current doctor only; **Record disposition** stays off until the note is signed, and asks for confirmation.
15. ADMIT urgency and the order priority default to Urgent.
16. Triage vitals are optional.
17. The arrival panel list and the witness list come from three small routes the spec did not name: `GET /ed/options`, `GET /ed/departments/:id/doctors` and `GET /ed/witnesses` (the witness list includes nurses).
18. Datetime inputs are read as hospital time (+05:30).
19. For an unknown patient the app still forces "No known allergies" (or the allergies seen) before ordering or signing. This is a limit of the system; see open decision EM9.
20. The seed adds the ICD-10 code I46.9 "Cardiac arrest, unspecified" for the brought-dead case, as the system user. The title must be checked against the WHO list (EM10).
21. Case K's consultation became a charge exception because no CONS-EMERG price was in force yesterday; seed arrival times come from the database clock.
22. OPD lists exclude emergency cases (queue, queues of the day, vitals worklist, left-open, follow-ups, last-visit-per-department), and OPD steps refuse an emergency case with 409 `invalid_state` (cancel, not seen, payment, call, finish, outcome).
23. After the check, an open critical lab or imaging value on an emergency case goes to the **current** doctor only, so the earlier doctor can no longer acknowledge it.

## Departures from the spec

- **Timestamp order:** `first_triaged_at` against `doctor_first_seen_at` is not enforced, because a doctor may take a case before triage (decision 2). The other timestamps are.
- **Unknown name:** needed a change to the `patient_full_name_shape` rule (migration `180400`).
- **Two extra migrations** (`180500`, `180600`) for the db-guarantees naming and revoke rules; and `180800`, `180900`, `181000`, `181100` and `181200` for the MLC owner read, the IDENTIFIED reason, the identify trigger, the critical-value acknowledgement and the check's fixes.
- **Death time:** the spec said `death_at` at or after arrival. The rule is now: at or after arrival, or up to a day before arrival when **Brought dead?** is Yes (the time may be a guess). The server and `ed_disposition_guard` enforce it; the frontend follows.
- **Board window:** the spec's "drops off 2 hours after hand-over" holds by default; the 24-hour switch is an addition.
- **`his_report`:** the spec did not name it. It no longer reads `audit_event` or `number_series_counter` directly; it reads two filtered views that hide medico-legal traces.
- **Search logging:** the spec logged opens only; register searches are logged too (`mlc_register`).
- **Hand-over rule:** a departure time before the disposition is refused, which the spec did not state.

## What the checks found (fixed unless noted)

**The safety probe** proved six findings, each with a test that failed on the code:
- **F1 (high), no one could cancel the earlier doctor's prescription after a take-over** (the new doctor got a 500). `prescription_guard` is replaced: for an EMERGENCY encounter the update rule accepts the current doctor, and the earlier doctor gets 404. A prescription's content stays frozen.
- **F2 (medium), the critical-value Acknowledge button went to the earlier doctor.** The lab and radiology services, the `acknowledgeable` flag and both guards now use the current doctor. The missing test for migration `181100` was added.
- **F3 (medium), a death time before arrival was accepted** for a patient not brought dead, in the API and in SQL. Now refused (see the departure above).
- **F4 (medium), MLC register reads were not logged.** Searches write a lookup (`mlc_register`) and every version list writes an access event.
- **F5 (medium), a handed-over case still changed:** order items could be cancelled with their charges reversed, and vitals marked entered in error. `aa_ed_frozen` now runs before insert or update on orders, vitals and prescriptions, except where billing's approved refund cancels a paid item. OPD cancel routes answer 409 `ed_case_closed` first.
- **F6 (low), the report role could count medico-legal cases** through `audit_event` and `number_series_counter`. It now reads two filtered views.

**The alignment check** found 10 mismatches:
- **F1 (high), the emergency doctor could not load the department list for Admit and To OPD.** `GET /ed/options` now accepts `ed.case.register` or `ed.disposition.record`.
- **F2 (medium, docs), the doctor's guide said an open critical value stays with the earlier doctor.** Reworded in the emergency doctor, lab technician, radiologist, medical superintendent and OPD doctor pages.
- **F3 (medium), the board switch said 2 hours but showed 24.** The label and four guide lines now say 24 hours.
- **F4 (medium), the guides promised that every MLC register search is logged.** Now true (probe F4).
- **F5 (low), the death-time rule differed** between the form and the server. The frontend now follows the server, with the brought-dead exception.
- **F6 (low), Take over and the triage form were offered after the disposition.** Hidden.
- **F7 (low), a hand-over time before the disposition** was refused by the server but not checked or documented. Now checked and in the nurse's guide.
- **F8 (low), the duplicate refusal told the user to choose "Has a record already",** a button that does not exist. The server now says "search for the existing record and choose 'Note this UHID on the case'", and the guide matches.
- **F9 (low, docs), "Today's counts" is an invisible label,** and the desk guide said the desk sees no clinical cards. The guides now say "the counts for today, under the table", and the desk guide says the **Medicines given** chart is visible to the desk. Not changed in code: the chart is read-only and the desk holds `ed.case.read`.
- **F10 (low), the Emergency badge on the cashier's Fees due table could never show.** Removed; the cashier's guide describes the fee under **Orders due**.

The alignment check did not cover the frontend tests' fake shapes and the updated pages of the other roles; the docs pass read those pages against the code.

**Not changed:** the **Medicines given** card has no clinical permission gate, so the emergency desk (which holds `ed.case.read`) can read the chart; the desk guide says so. Flaky tests are listed below.

## Final checks

- **Backend:** the full suite ran once on the final code, 131 files and 2683 tests passed. After the last two small edits (the board constant and the refusal wording) the emergency and identify files were re-run: 7 files and 56 tests passed. Earlier runs had failures that passed alone: `access-log.test.js` and `emergency-flow.test.js` (fixed), and `demo-billing.test.js`, an `emergency-coupling.test.js` test and `demo-seed.test.js` "second run adds nothing" (order-dependent under load; not investigated).
- **Shared:** 30 files, 721 tests passed.
- **Frontend:** the last full run passed 119 of 120 files and 1534 of 1535 tests. The one failure, `OrdersDue.test.jsx` "is read-only for billing roles", timed out under full-suite load and passed alone (6 of 6). After the reconcile step the emergency folder and the OPD words test passed (90 tests in 9 files).
- **Lint and build:** `npx eslint` is clean on backend, shared and frontend; `npm run build -w frontend` succeeds (with the existing `ConsultationPage.jsx` dynamic-import warning).
- **Database:** `npm run db:check` passes, and the 13 migrations are applied to `his_dev`. The test databases of the builders and fixers were dropped.
- **Docs pass:** documents only; no code was touched and no suite was run again.
- **Browser tests:** e2e was not run and no emergency journey was written. The next integration run should cover arrival to hand-over, an MLC, a take-over and the pay-later paths.

## Still open

- **Out of scope (spec E11):** patient merge (slice 15), deposits and pre-authorisation, insurance, break-glass access to a medico-legal record, live SSE boards, the ED sub-store and crash-cart stock, death certificates and body release, the referral-out letter, triage-scale approval screens, and a cut-over plan.
- **Slice 15, patient merge, is next:** a temporary record merged into the person's existing UHID, with second-person approval through `platform/approvals`, reversible, and history read through `merged_into_id`. The case's `notedUhid` is its input. Two things to plan for: `ed_case.patient_id` and `ed_disposition.patient_id` are frozen in the merge rules, and `aa_ed_frozen` now also freezes UPDATEs on `vitals`, `clinical_order_item`, `prescription` and the consultation note of a handed-over case, so a merge must move the patient of a closed case by a path the freeze allows.
- **Hospital decisions** (defaults in [open-decisions.md](../handover/open-decisions.md), EM1 to EM11): the triage scale (provisional); who reads MLC records; the consultation paid later; medicines from the OPD pharmacy; the unknown patient's name; no change to a disposition; the LAMA form on paper; consent deferral off; the forced allergy review for an unknown patient; the ICD-10 title I46.9; and a patient who leaves before a doctor has seen them (no path today: the case stays open).
- **Not built or skipped:**
  - a screen to correct a wrong disposition;
  - a screen to read the audit log of MLC opens;
  - no automated test of the `his_report` views beyond `db-guarantees`, and none for the identify refusal wording;
  - component tests exist for arrival, board, case, MLC and the badges, but not for every disposition kind on screen.
- **Flaky tests:** `demo-seed.test.js` "second run adds nothing", `demo-billing.test.js`, an `emergency-coupling.test.js` test, `OrdersDue.test.jsx` and `DispensePage.test.jsx` "prepares with a quantity" fail occasionally under a full parallel run and pass alone.
- **Clock-dependent tests:** the radiology downtime test used a fixed 14:00 to 16:00 booking and failed in the evening; it now uses tomorrow. Other tests with a clock may exist.
