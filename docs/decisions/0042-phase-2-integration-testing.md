# 0042 Integration testing of Phase 2

Date: 2026-12-24. Status: accepted.

The one integration (Playwright) run of Phase 2, agreed with the user on 2026-12-24 once every row of the workflows document's tables was built (slices 14–37, decisions [0015](0015-laboratory.md) to [0041](0041-monthly-mis.md)). It follows the OPD run of [0014](0014-opd-integration-testing.md), and repairs that suite first. The plan was the spec `docs/specs/phase-2-e2e.md`, deleted with this record.

**Process.** Ultracode was off, so this ran as separate background agents, not a workflow:
1. **Harness (P0):** the Phase 2 stack in `e2e/phase2/`.
2. **OPD repair (R):** the 17 December suite brought up to date.
3. **Six journey builders (P1–P6),** each on its own slot, at most four at a time: more caused database timeouts (Prisma P2028) on this machine.
4. **Two fixers** for bugs outside the builders' own areas, and one agent for an intermittent demo seed failure.
5. **Final runs,** one at a time, with nothing else on the database server.

## The Phase 2 stack (`e2e/phase2/`)

- **Slots:** `E2E_SLOT` 0–7 picks the database `his_test_e2e_p2_<slot>` and the ports API `4200+slot`, app `5200+slot`, patient server `4300+slot`, patient page `5300+slot`. The dev ports and the OPD suite's ports are refused.
- **Global setup:** refuses within 15 minutes of midnight in India; makes the slot's database from `his_base`, migrates it, runs the platform seed and the **full demo seed** with a run password; builds the staff app and the patient page; starts the API, the patient server and both previews. Seeding takes 140–390 s depending on load. The worker is not started: a journey that needs a job runs it with `runJob`.
- **The demo seed's guard is unchanged** (`his_dev` only). The seed child first checks that its connection really is `his_test_e2e_p2_<slot>` as `his_app`, then gives the seed a client that answers only the guard's one question, the technique of `backend/src/demo-seed.test.js`.
- **Commands:** `npm run e2e:p2` (fresh stack, run, drop); `E2E_SLOT=n npm run e2e:p2:up` (keep a stack running); `E2E_SLOT=n E2E_P2_ATTACH=1 npm run e2e:p2 -- phase2/journeys/<file>` (run against it); `E2E_SLOT=n npm run e2e:p2:down`. See [e2e/phase2/README.md](../../e2e/phase2/README.md).
- **Two-step logins** (IT admin, the president, a director) enrol through the API in global setup.
- **Departure from the spec:** attach mode keeps the run password, the authenticator secrets and the feedback link in `e2e/.output/p2-<slot>/state.json` (mode 0600, deleted by `down`), because a second process has to read them. The spec had them in memory only.

**Journeys use up demo cases.** Each journey passes once on a fresh stack; a second run on the same stack fails by design (a case already discharged, a link already used). Seeded patient names and UHIDs are random on every seed, so journeys find cases by record number, unit or time, never by name.

## The OPD suite, repaired

35 of 35 passed again (7.8 min). Every failure was a journey that later slices had made out of date; none was an app bug:
- **Navigation:** every role's menu is longer now.
- **IT admin:** the IT home has a **Background jobs** tile.
- **OPD queues:** two appointment columns were added.
- **Accounts file:** it gained a `kind` column.
- **Two-role suggestions:** the grant dialog now suggests two roles for some designations.
- **Switched-off login:** a disabled login now says "Your login has been switched off. Contact IT if this is wrong."
- **Test helper:** `navigate` now matches a whole label, because "Staff" also matched "Staffing norms".

**Port override:** `E2E_WEB_PORT` overrides the app port (default 5174) for when another program holds it.

## Journeys now (31 scenario files and a smoke test)

| Scenario | File | Tests | What it proves |
|---|---|---|---|
| 4.2 Critical lab value | `4-02-critical-lab.spec.js` | 1 | Entered, verified, the "tell the doctor" prompt, the doctor's banner and acknowledgement, the superintendent's list; a radiology finding recorded in person |
| 4.3 Contrast check | `4-03-contrast.spec.js` | 1 | **Start** blocked without a creatinine in 30 days; the doctor is told to order kidney tests first |
| 4.4 Rejected sample | `4-04-rejected-sample.spec.js` | 1 | Reject reasons (Other needs a note), the doctor's "recollection due", a new sample number |
| 4.5 Medicine approval | `4-05-medicine-approval.spec.js` | 1 | Approved by the superintendent; a proposal withdrawn; dose rules version 2 |
| 4.6 Lab test setup | `4-06-lab-test-setup.spec.js` | 1 | A test greyed until set up; the catalogue, setup and approval chain; ordered with price pending |
| 4.7 Reference ranges | `4-07-ranges.spec.js` | 1 | The provisional line goes from new reports once ranges are approved, and stays on old ones |
| 4.8 Onboarding | `4-08-onboarding.spec.js` | 6 | The doctor role refused until the registration is verified; a privileged role needs a second IT admin; a one-time password shown once |
| 4.11 Emergency | `4-11-emergency.spec.js` | 1 | Unknown arrival to admission: triage, orders, medico-legal flag, pay-later charges, hand-over, take-over with its refusal |
| 4.12 Patient merge | `4-12-merge.spec.js` | 1 | Merge proposed and approved, search by the merged UHID, read-only history, reversal |
| 4.13 Admission | `4-13-admission.spec.js` | 1 | Deposit, bed, wristband, ICU to HDU transfer, short deposit, waiver, refund |
| 4.14 Census and beds | `4-14-census-beds.spec.js` | 2 | Census versions and Run again, no money for the desk, charge exceptions, bed setup approvals, the Deposits list with a low balance |
| 4.15 Appointments | `4-15-appointments.spec.js` | 1 | Schedules and absences, a full slot, booking for registered and unregistered callers, reminders, reschedule, check-in, Did not come |
| 4.16 Ward care | `4-16-ward-care.spec.js` | 1 | Observations with the score, intake and output, the review that clears the alert, round notes, orders |
| 4.17 Medication loop | `4-17-medication.spec.js` | 8 | Duplicate and allergy refusals, pharmacist verify and reject, the second pharmacist, labels, wrong wristband and wrong medicine refused, returns, held, refused and missed doses |
| 4.18 Handover and diet | `4-18-handover-diet.spec.js` | 1 | Handover notes and the time gate, the kitchen's view, diet changes and their history |
| 4.19 Operation theatre | `4-19-ot.spec.js` | 6 | Double booking refused, consent and anaesthetic check before check-in, checklist order, implant serials, closing the case |
| 4.20 ICU | `4-20-icu.spec.js` | 7 | MAP and coma score worked out, device refusals, device days after the census |
| 4.21 Planned discharge | `4-21-discharge.spec.js` | 7 | Summary signing and amendment, clearances, settlement refusals, gate pass, Patient left, credit and refund |
| 4.22 Other stay ends | `4-22-stay-ends.spec.js` | 8 | LAMA, referral, absconding, a death recorded then corrected by a second person, reviews, Dues |
| 4.23 Medical records | `4-23-medical-records.spec.js` | 8 | Coding, closing refused then allowed, reopening, retention, releases and the medico-legal rule |
| 4.24 Insurance | `4-24-insurance.spec.js` | 9 | Packages, payer change, the insurance desk, claims, deductions, write-off |
| 4.25 Billing controls | `4-25-billing-controls.spec.js` | 10 | Concession limits and maker-checker, the superintendent above the limit, Not billed, interim bills, the discounts report |
| 4.26 Stores | `4-26-stores.spec.js` | 15 | Rate contracts, purchase orders and limits, receipts over quantity refused, indents, transfers, counts, write-offs |
| 4.27 Rosters | `4-27-rosters.spec.js` | 7 | Publish with a shortfall, norms, attendance, the punch file, leave with cover, swaps |
| 4.28 Training and exit | `4-28-training-exit.spec.js` | 9 | Sessions and certificates, renewals, an exit, its last day and clearance |
| 4.29 Maintenance | `4-29-maintenance.spec.js` | 9 | A fault with a photo, assign, sign-off by the raiser, escalation, repeat faults, a breakdown blocking the CT |
| 4.30 Housekeeping, waste, licences | `4-30-housekeeping-waste-licences.spec.js` | 12 | Rounds and inspection (not of one's own round), waste handover refused to an expired operator, licence renewals, duties |
| 4.31 Incidents and alerts | `4-31-incidents-alerts.spec.js` | 10 | The reporter sees no grading, investigation and closing, who may acknowledge, escalation, alert times |
| 4.32 Feedback and complaints | `4-32-feedback-complaints.spec.js` | 9 | The slip shows no names; the patient page on its own host (used and tampered links refused, nothing kept in the browser); complaints, replies, escalation, scores |
| 4.33 Red flags and digest | `4-33-red-flags-digest.spec.js` | 10 | No patient names in the digest, the shadow digest hidden from the president, rule versions, frozen daily numbers |
| 4.34 Monthly MIS | `4-34-monthly-mis.spec.js` | 9 | Definition signing, the pack's badges, the scorecard and its three queries, Release now, who reads what after release |

## Bugs the journeys found

Each fix has a unit test beside the code.

**Fixed by the builders, in their own areas:**
1. **Bed board:** after **Allot this bed** the user was left on "A bed is chosen only for a started admission" (`BedBoardPage.jsx`).
2. **Lab results:** after **Verify** the page never showed "A critical value was found: tell the doctor and record who was told." The page re-keys on the answer and dropped the per-call callbacks (`TestPage.jsx`).
3. **Lab test setup:** "Sent for approval" never showed; the form was swapped out first (`SetupFormPage.jsx`).
4. **Appointments:** the reschedule dialog stayed open on the new appointment (`RescheduleDialog.jsx`).
5. **Discharge:** while an amendment draft was open, a signed summary counted as unsigned, which blocked the gate pass (`discharge.billing-facts.js`, `gate-pass.repo.js`, `discharge.service.js`).
6. **Packages:** **Remove package** was never shown (`PackageCard.jsx`).
7. **Interim-bill setting:** "Saved." vanished at once (`SettingsCard.jsx`).
8. **Purchase orders:** the Inbox text read "Purchase order PO/…: undefined"; the vendor name was never read (`purchasing.repo.js`).
9. **Maintenance:** the request's **Asset** line was not a link (`RequestPage.jsx`).

**Fixed by the fixers:**

10. **Deposits page crashed** ("This page could not be shown") whenever any balance was below zero, which the demo data has. A negative balance now shows as a signed amount, also on the deposit page and the take-deposit dialog.
11. **Times in the same minute were refused.** Screens record whole minutes while the server stamped seconds, so **Now** in the minute of a check-in or arrival came out "before" it.
    - Fixed at the source: OT check-in and emergency arrival are stamped to the minute.
    - Fixed by comparing at the minute: the emergency hand-over against the disposition; ward and ICU observations, fluid entries and stay-end times against the ward arrival.
    - The database guards agree with the API. Migration `20270102110000_minute_precision_times`.
12. **Charge exceptions** named a bed-day by the visit number; they now show the IP number.
13. **Emergency Identify patient:** "Saved" was never seen (`IdentifyPatientCard.jsx`).
14. **"(c) Due to" showed as "© Due to"** on the death form. The Manrope font's ligature turns "(c)" into ©; ligatures are now off app-wide (`app/typography.css`).
15. **Masters approval panel:** the same lost-message pattern as item 2 (`ProposePanel.jsx`).
16. **The demo seed failed at random** with "Give the reasons the checks ask for". It planted an Ibuprofen allergy on a random patient, who on a rare draw became the N9 case or the fourth OPD prescription patient, both ordered ibuprofen without a reason. The planted allergy is now Aspirin, which no seeded order uses, and `demo-seed-allergies.test.js` checks that no planted allergy can clash with a seeded order. An existing `his_dev` is not affected: re-runs reuse its patients in the same order.

17. **The live digest showed "rule v1"** for a flag whose rule the seed had just changed to version 2: the seed built the digest with the instant it read at its start (`demo-mis.js`). It now builds it after the rule change.
18. **Seeded cases taken twice.** Two later seed steps picked the patients with the highest UHIDs and no visit today, which were the appointment patients, so checking one in was refused ("already has a visit with this doctor today"). They now skip patients with an appointment (`demo-lab-criticals.js`, `demo-admission-requests.js`). The feedback seed now skips visits with a critical value, which scenario 4.31 needs unanswered (`demo-feedback.js`).
19. **The seeded merges moved a random number of allergies.** Pairs are found by similar names, and on some draws a pair included a patient who already carried a planted allergy, which was then moved too. Patients with an allergy are now kept out of the pairs (`demo-merges.js`), as the emergency merge already did.

**Found by the final unit run** (the full suites after every fix):

20. **A vendor's name with a phone number in it made raising a purchase order a server error (500).** The order's approval summary carries the vendor's name, and the approvals engine refuses any summary with a run of 10 digits (a tripwire for mobile numbers and UHIDs). A new helper, `summaryText` in `platform/approvals`, turns such a run in master text into "…"; the purchase order (vendor name) and the non-formulary request (medicine name and code) use it. The tripwire stays for everything else. Found because the tests' random vendor names sometimes held 10 digits; those names now have a hyphen.
21. **Two tests out of date or tied to the clock:** the OPD charge-exceptions test expected the list without the stay's IP number (bug 12 added it); and the My ward dose count expected one due dose, but a "first dose now" twice-daily order (09:00 and 21:00) placed between 20:00 and 21:00, or 08:00 and 09:00, has two (see Still open).

**Found by the first full Phase 2 run** (all files on one fresh stack, 169 passed, 4 failed; none an app bug):

22. **4.14** still expected the charge exception to name the visit number; bug 12 made it the IP number. The journey, two demo-script lines and two billing guides now say "IP number".
23. **4.20 device days, a seed tied to its hour.** The ICU central line was put in 20 hours before the seed, so a seed after 20:00 put it in after midnight and yesterday's census did not count it. It now goes in 25 hours before (`demo-icu.js`, demo script ICU-A), before the last midnight at any hour.
24. **4.22 borrowed 4.25's case.** Absconding was recorded on NB-A, and absconding cancels orders not yet started (as designed, SE5), so NB-A's waiting ECG left **Not billed** before 4.25 read it. 4.22 now records the absconding on DC-A, which 4.21 leaves advised on the ward and no later journey reads.
25. **4.17 tied to the hour.** Hold and refuse need a Calpol dose still to come today; between about 19:00 and 23:00 there is none on today's tab. The journey now skips those steps at that hour and says so in the report (an annotation, "skipped step"); the backend tests cover them at any hour.
26. **The demo seed failed after 21:40 (since slice 36).** Its late emergency arrival is entered for 21:40 three days ago, and the database refuses an arrival more than three days old (HIS21), so any demo seed run after 21:40, on `his_dev` too, stopped there. From 21:30 the seed now uses two days ago, also a frozen date (`demo-mis.js`, demo script 4.33).

**Wrong in the demo script, not in the app:** the potassium alert AL-D is settled by its source when the doctor acknowledges the lab entry, so it is not under "Acknowledged by me"; the appointment Sessions table shows only sessions in force or planned, not the ended ones; and about 25 labels and messages, now matching the screens.


**Test helper changes:** the login waits 30 s for the home page (it timed out twice under load); `runJob` errors carry only redacted text, never the original error, because it can hold a connection string with its password; `runJob` builds the worker's own job registry (`createWorker`), so it can run every job the worker runs, including the alert escalation.

## Not covered

- **Clinical:** the deposit fall and the cashier's **Medicines due** (4.17); the H1 register; **Change** on a medication order; reschedule, the void consent, a "Not fit" check, the OT charges and the OT consumable proposal (4.19); transfer out of ICU, the early-warning review (4.20); a newly charted emergency medicine (4.11); ward sample lists and critical values (4.16).
- **Time-gated:** the actual handover **Hand over** and **Accept** (open only near the end of a shift) and the handover start date; a critical value's Overdue state (30 minutes after seeding); a live Run again with the worker.
- **Billing and records:** a late charge after discharge (4.21); parts of the death steps (4.22); the gate pass after an insurance approval and recording a new deduction (4.24).
- **Front office:** booking from a follow-up or referral, and registering a patient during a caller's check-in (4.15); the red "merged" banner, which no screen links to (4.12).
- **HR and governance:** roster steps 3 and 11, training steps 4 and 12; withdrawing a complaint; a successful audience date change and the monthly pack job.

## The demo data and the clock

- **Some screens depend on the hour of the run:**
  - today's dose grid shows no Due or Overdue slot after 14:00;
  - today's appointment slots read "Slot has passed" after 13:00;
  - seeded critical values become Overdue 30 minutes after seeding;
  - 4.17's hold and refuse steps need a Calpol dose still to come today: from about 19:00 to 23:00 (hold) and 17:00 to midnight (refuse) the journey skips them, noted in the report.
- **Seeding fails under heavy load:** it failed once with a transaction timeout (P2028) while four stacks were seeding at once.

## Final checks

Run one at a time on 2026-12-24, with nothing else on the machine, on the final code:

| Check | Result |
|---|---|
| Lint | Clean |
| Shared unit tests | 2,134 of 2,134 |
| Frontend unit tests | 3,149 of 3,149 |
| Backend unit tests | 5,153 of 5,185 passed, 19 skipped, 13 failed in 11 files (39 min, 4 workers). Fixed: the three tests of items 20 and 21. Passed when re-run alone: six files that failed on the load (transaction timeouts, and counts or lists another file on the same worker had changed). Still failing until the user re-runs `npm run db:bootstrap`: the two FC-P2 tests of slice 35. The files changed after this run passed again on their own |
| Frontend build | Works |
| `npm run db:check` | Migrations replay to the schema, and `his_dev` matches |
| OPD browser suite (`npm run e2e`) | 35 of 35 (5.7 min) |
| Phase 2 browser suite (`npm run e2e:p2`, all files on one fresh stack) | First run: 169 passed, 4 failed (items 22 to 25). Second run: the seed stopped (item 26). Third run, 21:50 to 22:14: **173 of 173** (23.4 min); 4.17 skipped its hold and refuse steps at that hour (item 25) |

Every stack and test database was dropped after its run.

## Still open

- **A close second dose (hospital decision):** a "first dose now" order placed within an hour before one of its regular times shows both doses as due; for a twice-daily order started at 20:30, the 21:00 dose is due 30 minutes after the first. The ward's nurse decides today; whether the regular dose should be skipped, and within how many hours, is for the hospital's pharmacy and nursing leads.
- **The OPD navigation test** lists every role's full menu, so each new screen breaks it. Assert only the entries a journey uses.
- **Repeat runs:** journeys are not repeatable on one stack (see above). Making them so would need each to create its own cases.
- **Order inside files:** a few files depend on the order of their own tests (4.17: dispense before the bedside scan; return before the day of doses). Each is commented.
- **Alert escalation runs:** the escalation journeys accept "not claimed" from the job when it ran just before, then check what the person sees.
- **Not in the browser suite:** the worker's own schedule, SMS and e-mail (not built), and printing (stubbed: the journeys check the text sent to print).
