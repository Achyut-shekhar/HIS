# 0030 Medical records: completeness, ICD-10 coding, closure, reopening, retention and the release of copies (Other ways a stay ends, "Medical records")

Date: 2026-12-21. Status: accepted.

Slice 26 (the workflows document's **Medical records** paragraph, under "Other ways a stay ends": *after departure the medical records department checks the file is complete, codes the diagnoses and procedures in ICD-10 and closes the record; copies are released only with the patient's consent or a legal request, and each release is logged; the retention period is set by the MRD*). Every ENDED inpatient stay (discharged, LAMA, death, referred out, absconded) now has a **medical record** that the medical records officer completes, codes and **closes**. Closing locks the clinical writes the earlier slices left open on an ended stay, a closed record is **reopened** only by the medical superintendent, each record gets a **retention** date from a rule the superintendent approves, and **copies** are released on a legal basis, approved by a second person and logged. It builds on slice 24 (admission ENDED, `admission_end`, the summary, the departure; decision [0028](0028-discharge.md)) and slice 25 (`ip_end_record`, the death steps, the Deceased mark, the Stay ends page, the quality module; decision [0029](0029-stay-ends.md)).

The spec was the slice 26 file in `docs/specs/`, deleted with this record. Its sections are numbered E1 to E15 and its hospital decisions MR1 to MR20; code comments and this record use those numbers. The shared contract header [`shared/src/contracts/records.js`](../../shared/src/contracts/records.js) lists every route; the pure rules (statuses, completeness items, code ranges, requesters and legal bases, retention dates, the 7-day rule) are in [`shared/src/records-rules.js`](../../shared/src/records-rules.js).

**Process.** This ran as a workflow, as slices 11 to 25 did:
1. Shared contracts and rules first (the contract file with its route header, `records-rules.js`, the permissions, the problem codes). The frontend tests fail on any call that is not in the header.
2. Builders: three backend builders (the record, completeness, coding, closing and the lock; reopening, retention and releases; the demo seed) and two frontend builders (Charts, the record page and Records to complete; Releases, Retention and the three approval Reviews), then the user guide.
3. Three checks: two probes in scratch copies (integrity, concurrency and the clock: 8 findings; access, privacy and release rules: 6 findings) and a frontend and backend alignment check (8 findings).
4. Fixers (one per side), a reconcile step, and an independent verifier that attacked the backend fixes and found 3 more, which were fixed.
5. Final runs, then a docs pass (this record, the handover pack).

## What was built

- **The record (E2).** `mrd_chart` (one row per admission, created lazily by the officer's first write on an ENDED stay; status OPEN, CLOSED or REOPENED; before the first write the screens show **Not started**), `mrd_chart_event` (every closing and reopening, insert only), the coding tables `mrd_chart_diagnosis` and `mrd_chart_procedure` (recoding supersedes rows, nothing is deleted), `mrd_chart_exception` (an item accepted as missing, with the reason), the new master `procedure_code` and `mrd_retention_rule`. The records module is `backend/src/modules/records` (routes under `/api/v1/records`, composed before `admin` in `modules/index.js`); it reaches other modules only through their `index.js`.
- **Reading an ended stay (E2).** A holder of `records.chart.read` opens the chart of an ENDED stay read-only through the inpatient scope functions (`careRow`, `dischargeRow`, `endRow`, the diet, OT and report reads), never a stay still in the ward (404) and never the restricted medico-legal record (only `medicoLegal: true` crosses, through a yes or no function). Every chart open writes its ACCESS row as before.
- **Completeness (E3).** Computed each time the record is read: 22 possible items (general consent, nursing assessment, a signed round note, no unsigned drafts, every lab and radiology order resolved, the OT checklist, note and consent per OT case, the item of each end kind, the medico-legal register entry, and the two the officer ticks: **Physical file received** and **Paper pages filed**). Each has an owner (Doctor, Nursing, Operation theatre team, Medical superintendent, Medical records) and the words for where it can still be fixed. The officer may **Accept as missing** any item with a reason of 20 to 500 characters; the coding is not an item and can never be accepted.
- **Coding (E5).** The principal diagnosis, up to 20 secondary diagnoses, the external cause (V01 to Y98, required when a diagnosis is S00 to T98), the underlying cause of death (a death only) and up to 20 procedures from the procedure master with their dates, saved as a draft with the record's version; suggestions (the provisional code, the summary's final diagnoses, the certificate's causes, the OT procedures) are shown and never saved by themselves.
- **Closing and the lock (E6).** **Close the record** needs every item resolved or accepted and the coding right; it stores the retention. The database (HIS34, one trigger `aa_mrd_closed` on many tables) then refuses the clinical writes the earlier slices left open on that stay: discharge summary versions, round notes and their versions, the general consent, the nursing assessment, the death steps, the end records, medicine returns, the OT case, checklist, note, anaesthesia record and their addenda, handover addenda, and the record's own coding. The API answers 409 `record_closed`. Billing, quality reviews and lab and radiology report amendments are not locked (MR9); a report version released after closing shows as **Changed after closure**.
- **Reopening (E7).** The officer **Propose reopen** (reason of 20 characters or more); the medical superintendent approves with a password re-entry (approval kind `records.chart_reopen`); approving sets REOPENED, lifts the lock and keeps the coding as a draft; closing again is a new closure.
- **Retention (E8).** Four classes (Medico-legal, Death, Minor (under 18), General (adult stay)), the first that applies in that order; rules with an effective date, changed only through the kind `records.retention_change`; **Due for review** lists closed records whose date has passed. Nothing is deleted.
- **Release of copies (E9).** A request per patient for up to 10 stays and their documents, with the requester, the ID kind and its last 4 characters only, the purpose and a legal basis with its evidence; REQUESTED, then APPROVED or REFUSED (the kind `records.release`) or CANCELLED by the officer who made it; **Record release** (in person, post or email, copies, received by, the ID checked in person); the **release slip** (`RL-2627-000123`); the log with filters. No fee is taken (MR16).
- **Records to complete (E4).** A work list for doctors, ICU doctors and heads of department (the doctor and OT items of their department's stays) and for the nursing superintendent (the nursing items).
- **Screens (E10).** Menu **Medical records**: Stay ends, **Charts** (tabs To do, Ready to close, Closed, Changed after closure, Due for review; polls every 60 seconds), **Releases** (tabs Requested, To release, Released, Refused or cancelled) and **Retention**; menu **Wards and beds**: **Records to complete**; the record page `/records/charts/:admissionId`; three approval Reviews; a closed-record notice on the inpatient chart. Every button follows the server's `youCan` flags.
- **Permissions.** `records.chart.read`, `.code`, `.close`, `records.chart.reopen.propose` and `.approve`, `records.release.read`, `.request`, `.record`, `.approve`, `records.retention.read`, `.propose`, `.approve` and `records.deficiency.read`. Granted to `medical_records` (everything except the two approvals of reopening and retention), `medical_superintendent` (chart read, the three approvals, the reads), `doctor`, `icu_doctor`, `head_of_department` and `nursing_superintendent` (Records to complete).
- **New guard SQLSTATE `HIS34`** ("the medical record is closed" and the rules of the record, reopening, retention and releases); the API maps it to 409 `record_closed`.
- **Migrations** (eight, all applied to `his_dev`; the last two fix earlier ones forward): `20261222100000_mrd_tables`, `20261222101000_mrd_guards`, `20261222102000_mrd_live_code_index`, `20261222103000_procedure_code_audit_key`, `20261222110000_mrd_release_tables`, `20261222111000_mrd_release_guards`, `20261222230000_mrd_review_fixes` and `20261222235000_mrd_minor_class_age`.
- **Demo data (E13).** `seedDemoRecordsMasters`, `seedDemoRecordStays` and `seedDemoRecords` make the cases MR-A to MR-G and five releases through the real services (scenario 4.23); a second medical records officer, `rekha.bhandari`, decides the releases the first one requests.
- **Docs.** The user guide (the medical records officer, medical superintendent, doctor, ICU doctor, head of department and nursing superintendent pages), the handover pack, `docs/database.md` and `docs/security.md`.

## Decisions

The twenty the hospital must confirm (MR1 to MR20) are in [open-decisions.md](../handover/open-decisions.md), section 11K, with the defaults built. Numbered here are the decisions taken while building where the spec was silent.

1. **What closing locks, exactly (MR9).** The lock covers the writes listed above. Not locked: the pharmacist's check of a medicine return (it moves stock and money; the nurse's return insert is locked), a doctor's cancel of an order item (lab and radiology also cancel items), billing, quality reviews, and report amendments.
2. **The lock takes the admission row.** A writer of an ENDED stay takes the admission `FOR SHARE`, a close takes it `FOR UPDATE`, then the `mrd_chart` row (lock order admission, then chart, also in the reopen apply). A close waits for a write in flight and a write after the close is refused.
3. **Accept as missing applies to every completeness item** (including the two ticks) and answers 201 with an Idempotency-Key. The coding can never be accepted.
4. **Close is offered (`youCan.close`) only when the server would accept it.** The Close panel is shown only to holders of `records.chart.close`; others read "Medical records closes this record."
5. **No unsigned round-note drafts exist** (a round note is written and signed in one step), so "No unsigned drafts left on the stay" sees a discharge summary draft and an unsigned OT note or anaesthesia record only. The demo case MR-B uses a missing round note as its doctor's item.
6. **The medico-legal register item applies only when an emergency MLC case exists**, and is computed by a SECURITY DEFINER function (`ip_admission_mlc_entry_complete`) that returns yes or no.
7. **The receive date is from the end date to today.** The retention class uses the hospital date of the admission's `started_at`.
8. **Retention at closing is derived in the database too.** `mrd_chart_guard` computes the class, accepts only a rule of that class and the `retain_until` the rule gives (`records-rules.js` and the SQL agree, including a 29 February birthday: a person is a minor until the 18th birthday as PostgreSQL's date arithmetic counts it).
9. **Retention proposals** start today or later; one pending proposal per class; at decision a date that has passed or an existing rule for that date gives 409. Closed records keep their date.
10. **Who is "the medical superintendent".** The kinds tell the superintendent from an officer by the permission `records.chart.reopen.approve` (held by the superintendent alone), through the SECURITY DEFINER helper `records_user_holds`, in the engine's `checkDecider` and `canDecideFor` and in the database trigger. `checkDecider` applies to a refusal too, so only the superintendent refuses a request only the superintendent may decide.
11. **Medico-legal is checked again at decision time** (the stored `needs_ms`, or any stay medico-legal now), so a stay flagged after the request still needs the superintendent.
12. **A release is cancelled only by the officer who made it** (the engine lets only the maker withdraw); the cancel reason is stored as the approval's decision note. A withdrawal from Approvals with a note shorter than 5 characters stores the reason "Withdrawn by the officer who asked".
13. **A PATIENT requester is refused for a deceased patient** (`PATIENT_DECEASED`) **and for a patient under 18** (`PATIENT_NOT_ADULT`), both inside the 422 `release_basis_missing` problems. A deceased patient's copies go to a legal heir (LEGAL_HEIR); a living patient's by written consent (PATIENT_CONSENT).
14. **A request for a merged-away record is stored on the record that stays** (`patientRootOf`); its stays are checked against the patient's family; a request is checked against the family again at approval and at release (decision 21).
15. **Documents shown in the release patient search are those that exist**: the full file always, the discharge summary if signed, lab reports if a result is released, radiology reports if a report version exists, operation notes if a note is signed, the death certificate copy for a death, the referral letter for a referral and the LAMA form for a LAMA. A medico-legal stay shows only the flag.
16. **The release number** comes from the numbering series `records.release` (period the financial year; `RL-2627-000123`); the counter is taken last in the transaction.
17. **The release patient search is a patient lookup**: it draws on the per-user lookup limit and writes `record_lookup`. Opening a release or a reopening request at Approvals writes an ACCESS row for the reader.
18. **The work list computes To do and Ready to close in memory** over all non-closed ENDED stays, then pages by cursor; Closed, Changed after closure and Due for review page in SQL. Ready to close runs the same coding rules as Close.
19. **Records to complete.** A doctor or head of department is anyone holding `inpatient.discharge.advise` without `inpatient.death.void.approve`, narrowed to their department; the nursing superintendent anyone holding `inpatient.handover.oversee`. The scan is bounded (batches of 100, at most 5 batches). Rows carry an "Open the chart" link for `inpatient.chart.read` holders and an "Open Stay ends" link for `inpatient.stay_end.read` holders.
20. **The inpatient chart answer gains `recordClosedAt`** (an instant, or null; set only for a CLOSED record of an ENDED stay) for the chart's "Medical record closed on" notice.
21. **A release is checked against merges under a lock.** `lockItemPatients` takes the patient rows of a release's stays `FOR SHARE` (by id, the order merges lock in) before the family check at approval and at release, so a merge reversal still in progress cannot slip past (the verifier's V2).
22. **Approval kind titles** follow the server's words: "Reopen a medical record", "Release of copies", "Change a retention rule". The printed slip is titled "Release of medical record copies".
23. **Test clock.** The records tests take the hospital date from `hospitalDate(new Date())`, never the UTC date, so they pass between 00:00 and 05:30 IST.

## Departures from the spec

- **Round-note drafts (E3 item 4)** do not exist; see decision 5.
- **The lock covers more than E6 named** (the OT case records and handover addenda, found by the probes), and less than "any other post-end clinical write the map finds": the exceptions are decision 1.
- **MR-I6: the database checks the retention class, a rule of that class and the date that rule gives, but not that the rule is the one in force today.** The test clock can disagree with `hospital_today()`, so a check against today's rule would refuse legitimate closings in tests. The API picks the rule in force.
- **The ID last-4 comparison at a release is case-insensitive** in the service and in the database; the shared schema was not changed.
- **A release is cancelled only by its requester** (decision 12), not by any officer.
- **Demo cases MR-E, MR-F and MR-G are LAMAs, not discharges,** to keep the seed light; only MR-A, MR-B and MR-D go through a real discharge. MR-D has a small deposit and a released blood count, so the final bill leaves a balance to settle (an emergency admission cannot take a deposit waiver). MR-G's `retain_until` is planted (today minus 20 days) so it shows as Due for review; it is inconsistent with the ten-year rule on purpose.
- **ICD-10 titles in the demo masters were written from memory of WHO ICD-10 (2019)** and not checked against the WHO browser: A41.9, I21.9, K74.6, K92.2, N18.9, R57.2, S06.0, S06.5, S06.9, S52.5, V02.1, V89.2. **Verify them before relying on them.** The six procedures are LOCAL names, not a coding system (MR5). They are inserted by raw SQL as the system user (`ON CONFLICT DO NOTHING`) because the generated Prisma client had no `procedureCode` model when the seed was written.
- **A first `npm run migrate:new`** applied generated tables to `his_dev` under a timestamp name; that row and folder were removed, the four empty tables dropped and the migrations re-applied in the slice's stamp range. `his_dev` ends with only the names above and `db:check` passes.

## What the checks found

**The integrity, concurrency and clock probe** (8 findings):
- **MR-I1 (high)**: a release approved before a merge reversal still handed one person's stay to another. **Fixed**: a release request is refused (409 `release_state_changed`) once a merge involving its patient was undone, by the API at approval and at release and by `record_release_guard` (HIS34); **the verifier's V2** found the check did not wait for a reversal in progress, **fixed** (decision 21).
- **MR-I2 (medium)**: the lock missed the OT case, its checklist, the operation note and the anaesthesia record. **Fixed** (migration `20261222230000`).
- **MR-I3 (medium)**: the lock missed handover addenda. **Fixed** (same migration; two tests, previous and next shift).
- **MR-I4 (medium)**: an X-ray performed but never reported counted as resolved and as a releasable report. **Fixed**: the checks read `rad_report_version`.
- **MR-I5 (low)**: close accepted a code made inactive after it was saved. **Fixed** (409 `coding_invalid`; `mrd_chart_complete` checks it too).
- **MR-I6 (low)**: the retention given at closing was not checked in the database. **Fixed, with the departure above**; **the verifier's V1** found the database's age rule (`age()`) disagreed with the app's for a patient born on 29 February admitted on 28 February of the 18th-birthday year, so that record could never be closed; **fixed** (migration `20261222235000`).
- **MR-I7 (low)**: Ready to close listed a death with no underlying cause. **Fixed.**
- **MR-I8 (low)**: the records tests used the UTC date. **Fixed** (decision 23).

**The access and privacy probe** (6 findings):
- **MR-P1 (medium)**: a handover addendum was accepted on a closed record. **Fixed** (with MR-I3).
- **MR-P2 (medium)**: the release patient search was neither logged nor bounded. **Fixed** (decision 17). **Left:** the inpatient admissions search and the billing searches also skip the limiter and the lookup log, so `docs/security.md`'s sentence that every way of finding a patient is bounded and logged is still not true everywhere.
- **MR-P3 (medium)**: opening a release or reopening request at Approvals wrote no ACCESS row. **Fixed.**
- **MR-P4 (low)**: an in-person release was refused, as "record closed", when the ID's last 4 characters differed only in case. **Fixed** in the database guard.
- **MR-P5 (low)**: the backstop for releases only the superintendent may decide read only the stored `needs_ms`. **Fixed** (decision 11).
- **MR-P6 (low)**: withdrawing a release request with a 3 or 4 character note gave 422. **Fixed** (decision 12).
- **Held up under attack:** the officer reads ENDED stays only and no write is reachable through the read-only chart; the restricted MLC record is not readable; Records to complete is narrowed to the department; the basis and evidence rules hold for each requester; stays only from the patient's family; a release by its maker, before approval, twice, after a cancel or refusal, or changed after RELEASED is refused by the API and by SQL; only the ID kind and its last 4 characters are stored; no patient data in URLs or logs; no deadlock found (admission, then chart).

**The alignment check** (both sides read; 8 findings):
- **MR-A1 (high)**: the officer could not reach the Discharge tab and the Diet tab was refused. **Fixed** (the diet route accepts `records.chart.read` for an ENDED stay; the Discharge and Diet tabs show for the officer).
- **MR-A2 (high)**: the OT tab links and the lab and radiology reports were unreachable for the officer. **Fixed**: for an ENDED stay the OT case and booking, the lab results and report and the radiology imaging and report reads accept the officer, read only (404 while the patient is in the ward, writes still 403); the links show for the officer on an ENDED stay.
- **MR-A3 (medium)**: Records to complete rows had no link. **Partly fixed** (decision 19). **The ICU doctor and the nursing superintendent see no link**, because they hold neither `inpatient.chart.read` nor `inpatient.stay_end.read`; whether to give them one is a policy decision (open).
- **MR-A4 (medium)**: the stale words of the Review components differed from what the backend sends. **Fixed** (`record_changed`, `effective_date_passed`, `patient_changed`).
- **MR-A5 (low)**: `recordClosedAt` was not in the contract header. **Fixed** (a line in the header of `records.js`).
- **MR-A6 (low)**: the Close panel and the reopen dialog were shown to roles that cannot use them. **Fixed** (decision 4).
- **MR-A7 (low)**: the changed-after-closure answer could carry a null `staffId`. **Fixed** (the shared schema allows null).
- **MR-A8 (low)**: approval kind titles differed. **Fixed** (decision 22).

**The verifier** found 3 more (V1 and V2 above, both fixed with probe tests that failed before and pass after; **V3**, the HR registrations test, failed on every run because doctors now also hold `records.deficiency.read`: a stale expectation, fixed).

## Final checks

- **Backend, one full run** (database `his_test_mrfinal`, 4 workers, 1305 s): **222 files, 3810 tests: 3802 passed, 7 failed, 1 skipped.** The 7 failures, in 4 files:
  - **Three stale expectations of this slice's new permission** (the doctor now holds `records.deficiency.read`): `clinical-grants.test.js` (2) and `access-notify.test.js` (1). Fixed.
  - **Four census tests not caused by this slice:** `ip-bill-census.test.js` (3: the readiness tests saw 1 missing date instead of at least 2, or no census dates) and `worker-census-probe-regressions.test.js` (1: D1, date 2026-11-13, no occupied count and no bed-day charge). They assume no census has run yet for the earlier dates in the worker's shared database; a later run backfills every earlier day, so they fail when another census-taking file ran first on the same worker. No slice 26 test calls `takeCensus`. **Not fixed**: the fix is isolation (a private database copy, or dates no other file uses).
  - The four failing files re-run: **4 files, 36 tests, all passed.** No second full run was made.
- **Shared, one full run:** 59 files, 1451 tests, all passed.
- **Frontend, one full run:** 167 files, 2294 tests, all passed (242 s). `npx eslint frontend` clean; `npm run build -w frontend` succeeds (the existing chunk-size warning and two `INEFFECTIVE_DYNAMIC_IMPORT` notices).
- **Lint:** `npx eslint .` from the repo root, no output. **Database:** `npm run db:check` passes (both checks); the eight migrations are applied to `his_dev` (not wiped, not seeded).
- **Tests of this slice** (as counted by their builders and fixers): backend `charts.test.js` 13, `closed-lock.test.js` 6, `deficiencies.test.js` 3, `reopen.test.js` 9, `retention.test.js` 5, `releases.test.js` 12, `records-reads.test.js` 3, `backend/test/records-probe-regressions.test.js` 22 (the probes' and the verifier's tests, including MR-V1 and MR-V2); `src/demo-seed.test.js` 27 (the records cases, the upgrade of an older `his_dev`); shared `records-rules.test.js` and `contracts/records.test.js` (38 in the latter); frontend `charts.test.jsx` (Charts, the record page, Records to complete), `releases.test.jsx` 10, `retention.test.jsx` 5 and `reviews.test.jsx`. The enumerating tests (`db-guarantees`, `merge-rules`, `platform-seed`, `patients.limits`, the frontend `navigation` test) were extended.
- **Not tested:** a release across a merge on the happy path (the reversal cases are covered by MR-I1 and MR-V2); the medico-legal check through an emergency MLC case (the death's own flag uses the same helper and is tested); the OT addendum locks have no integration test (the migration and a raw SQL probe only); a report amended after closing through the lab amend API is shown by the demo seed (MR-E) and implemented in `changedAfter`, not tested through the API; `release.kind.js`'s approve path has no test of its own for the merge-reversal wait.
- **Not run:** e2e (no medical records journey exists).
- **Test databases.** The builders', probes', fixers', verifiers' and the final run's databases and their copies were dropped.

## Still open

- **Once, after pulling this slice:** restart `npm run dev:backend`, `npm run db:migrate`, then `npm run db:seed` (the new permissions reach an existing `his_dev` only that way), then `npm run db:seed:demo` on the day of the test session (the cases need `MIGRATION_DATABASE_URL`, the demo stock, the lab seed and seven free beds M-29 to M-35 in the Medical ward).
- **Hospital decisions** (defaults in [open-decisions.md](../handover/open-decisions.md), MR1 to MR20, section 11K): above all the **retention periods** (MR11: placeholders), the **procedure coding system** (MR5), the **ICD-10 list** and its licence (MR6), who approves a release (MR14) and the legal bases (MR13).
- **Not built:**
  - destruction of records past their retention (never in the system, MR12);
  - OPD and emergency-only records (MR1, MR17);
  - fees for copies (MR16) and scanning the released papers;
  - **the correction of a death after the body left the ward** (SE16, MR20): a reopened record does not void a death;
  - the full WHO ICD-10 list and a masters import for it; a procedure master screen (the master is loaded through the seed);
  - a records-owned view of a stay still in the ward (the officer sees ENDED stays only);
  - no browser (e2e) journeys for slices 11 to 26.
- **To look at:**
  - the **ICU doctor and the nursing superintendent** have no link from Records to complete to the chart (MR-A3);
  - the census tests that depend on census rows other files leave in the worker's shared database (`ip-bill-census.test.js`, `worker-census-probe-regressions.test.js`), also seen in the slice 25 final run;
  - the other patient searches (admissions, billing) that skip the lookup limit and log, against `docs/security.md`'s wording (MR-P2);
  - the MR-I6 departure (the rule in force today is not checked in the database);
  - `completeness.js` exports an unused `deficiencyFixAt`;
  - the ICD-10 titles of the demo masters (above);
  - a half-finished demo seed does not complete a release that was created and not yet decided;
  - any new permission needs the lists in `access-notify`, `clinical-grants`, `registrations`, `logins`, `platform-seed`, `registration-db` and the frontend `navigation` tests updated (done here).
- **Next slice:** following the workflows document, **Billing and insurance**: packages, and the cashless insurance and government scheme steps 1 to 6.
