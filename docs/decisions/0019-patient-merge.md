# 0019 Patient merge: two records of one person, approved by a second person and reversible

Date: 2026-12-17. Status: accepted.

Phase 2, slice 15 (the control on Emergency step 1: an unknown patient's temporary record is "merged with the real one later", and duplicates of known patients). Two records of one person can now be joined: the old record is kept, read-only, as **Merged**; its identifiers and allergies move to the record that stays (the **survivor**); everything else stays where it was written and is read through the merge. A medical records officer approves, and a merge can be reversed. Nothing about how OPD or the emergency works changed, except that a merged record takes no new work.

**Process.** This ran as a workflow, the same way as slices 11 to 14:
1. Shared contracts first (`shared/src/contracts/patient-merge.js`, `shared/src/patient-merge-rules.js`).
2. The backend builder and the frontend builder in parallel.
3. Two checks: a safety probe that proved each finding with a failing test, and a frontend/backend alignment check.
4. Fixers (one per side), with each full suite run once, then a reconcile step: the frontend followed the backend fixer's late contract changes.
5. A docs pass (this record, the handover pack, the user guide).

## What was built

- **The merge (spec PM3).** `patients.merge` moves the merged record's `patient_identifier` and `patient_allergy` rows to the survivor and sets the merged record to MERGED with `merged_into_id` = the survivor. A record already merged into the merged record is flattened to point at the survivor, and logged, so `merged_into_id` never forms a chain. The survivor must be ACTIVE, not unknown and not itself merged. Every change is one row in `patient_merge_moved_row`, so the reversal undoes exactly what was done.
- **The allergy state.** The survivor's state is recomputed: HAS_ALLERGIES if any active allergy exists after the move, otherwise its own state. An UNKNOWN state never becomes NONE_KNOWN through a merge: the temporary record's "No known allergies" was recorded for an unconscious stranger. `patient_allergy_state.patient_id` became a frozen rule in `PATIENT_MERGE_RULES`, with the reason.
- **Clashes (PM4).** The preview and the apply both run them. Blocking: either record merged, the same record, the survivor unknown, a merge already pending, both with an open emergency case, both with a visit with the same doctor on the same day, both with an admission request still REQUESTED, an identifier of the same kind with different values. Warnings (the proposer ticks each, and the ticks are stored in the payload and shown to the approver): different sex, birth dates more than 5 years apart, a "not the same person" decision, a known record with a visit in the last 24 hours. The apply re-runs everything under locks on both rows in id order and also takes the writers' own advisory locks (`opd.visit:`, `ed.case:`, `patients.allergies:`).
- **Reversal (PM6).** `patients.unmerge` reverses an applied, unreversed merge once, at any time, with a reason and a second person's approval. The merged record is active again and its identifiers and allergies move back (only the rows still at the logged value), flattened records return to what they pointed at, and both allergy states are recomputed. Rows added to the survivor after the merge stay with it.
- **The family (PM5).** `patient_family_ids(uuid)` in SQL, and `patientFamilyIds` and `patientRootOf` in `patients/index.js` for the other modules. The three clinical safety checks read the family: the lab delta check (the previous released result), the repeat-test warning, and the contrast creatinine check (the service and the `rad_booking_guard` trigger changed together). The other reads: the visit lists, the last visit per department, the open visit and open case lookups, follow-ups, the referral lock, and the allergy list and state. Search by a merged UHID or old hospital number returns the survivor with `foundByMergedUhid`, and the duplicate warning never offers a MERGED record.
- **A merged record is read-only (PM5, PM10).** A new visit, emergency arrival, demographics edit, identify, and an allergy write with no open encounter answer 409 `patient_merged` with `mergedInto { id, uhid }`; `HIS22` stands behind them in the database. Work already open on the merged record (a visit in progress, an emergency case being treated, orders at the lab) carries on to its end.
- **Approvals (PM7).** Two kinds, `patients.merge` and `patients.unmerge`, registered by `createPatientsModule({ approvals })` on the one approvals engine. Permission pair `patients.merge.approve` and `patients.merge.read`, lock name `patients.merge`, `requiresRecentAuth`. Each has `describe`, `annotate` (the clashes as of now, as a lowercase problem code in `blockedBy`) and `apply`.
- **API (PM9)**, as built: `POST /patients/merge-preview`; `POST /patients/merges` (Idempotency-Key, 201, a `Location` header to `/approvals/:id`); `POST /patients/merges/search`; `GET /patients/merges/:id`; `POST /patients/merges/:id/reversal` (Idempotency-Key, 201). `GET /patients/:id` gains `mergedInto`, `mergedRecords` and `mergePending`. Problem codes: `patient_merged`, `merge_blocked`, `merge_stale`, `merge_pending_exists`, `merge_same_record`, `merge_survivor_unknown`, `merge_already_reversed`, `merge_warnings_not_acknowledged`. The propose check order is: MERGED, stale versions, clashes, then the unacknowledged warnings (422).
- **Roles and permissions (PM2).** The platform seed adds the role `medical_records` (`patients.patient.read`, `patients.merge.propose`, `.approve` and `.read`) and the designation MEDICAL_RECORDS_OFFICER. `patients.merge.propose` and `.read` went to the front office and the emergency desk, and `patients.merge.read` to the medical superintendent.
- **Database (PM10).** Five migrations, `20261217190000` to `20261217200100`, applied to `his_dev` and listed in [database.md](../database.md): the tables `patient_merge_proposal`, `patient_unmerge_proposal`, `patient_merge` and `patient_merge_moved_row`; `patient_family_ids`; column grants; the guards raising the new SQLSTATE `HIS22`. A record's status and pointer change only inside the apply of an approved request decided by the current user; no chains and no self-merge; identifiers and allergies move only with their log row; the log is insert-only; at most one unreversed merge per merged record (a partial unique index).
- **Screens (PM8).**
  - Patient page: the card **Merge records**, the card **Merged records**, the red banner on a merged record, the blue "A merge is waiting for approval." banner, and the badge "Found by merged UHID" in the search.
  - Emergency case page: **Propose merge into UHID (number)**.
  - Approvals inbox: a Review component for each kind.
  - **Merge history** (`/patients/merges`, in the Front office menu group) and a detail page with **Propose reversal**.
  - "from UHID (number)" tags on visit rows, the repeat-test warning and the contrast creatinine line.
- **Demo seed (PM11).** One login, `sarika.pundir` (Sarika Pundir, medical records officer), and six merges through the real services: a waiting one proposed from emergency case M (a new case: an unknown woman with an existing UHID noted), an applied merge with an allergy moved, a merge approved and then reversed, a rejected one, a second waiting one, and an applied merge of the unknown man of emergency case A (a Penicillin allergy recorded on the temporary record moved to his record). The demo seed now has thirteen emergency cases, A to M. A second run adds nothing.
- **Docs.** The new role page [medical-records-officer.md](../user-guide/roles/medical-records-officer.md), updates to nine other guide pages (front office, emergency desk, emergency doctor, doctor, lab technician, radiographer, medical superintendent, the approvals page, the guide index and glossary), the handover pack (overview, open decisions PM1 to PM9, demo script scenario 4.12 and refusals 50 to 58, technical handover), [database.md](../database.md) and [security.md](../security.md).

## Decisions where the spec was silent

1. **The case of a merged emergency patient stays where it was written.** `ed_case.patient_id` and `ed_disposition.patient_id` are frozen (decision 0018 asked how a merge would move a handed-over case). They are not moved: the case stays on the temporary record and the survivor's history reads it through the family. Nothing in the freeze triggers had to change.
2. **Admission requests are not refused for a MERGED patient** (a departure from PM10.4). An admission request is created only from an open encounter (an OPD outcome or an emergency disposition), so refusing it would strand a doctor's work in progress. "New admission" is covered by the refusal of a new encounter.
3. **Allergies on a MERGED record with an open encounter** (REGISTERED, WAITING or IN_CONSULTATION) read and write through the survivor, so the consultation's allergy gate keeps working. With no open encounter an allergy write gives `patient_merged`. A visit's allergy digest can change at the merge, so its review goes stale (`allergies_changed`). This is intended.
4. **Referrals** (database guard and service lock) accept a referral of any record of the family; otherwise a referral written before a merge would be stranded.
5. **Two subject tables** (`patient_merge_proposal`, `patient_unmerge_proposal`) were added because the approvals engine needs `UNIQUE (kind, subject_id)` per request.
6. **Reversal order** differs from "reverse log order", because the database rules force it: reactivate the merged record, restore flattened children, move identifiers and allergies back (only if still at the logged value), then recompute both allergy states. A reversal is also blocked when the survivor is no longer ACTIVE or the merged record no longer points at it, or when a request is pending. Entered-in-error allergies and revoked identifiers move too.
7. **One lock name**, `patients.merge`, for every merge and reversal proposal and decision.
8. **An owner bypass** (`session_user = his_owner`) for the pointer guard and the log check, so a console repair is possible and the existing tests that simulate a merge as the owner keep working. The app role cannot reach it.
9. **Patient-level readers.** The spec's lab results card, imaging card, dispense history and prescriptions have no patient-level reader (all are per visit), so there was nothing to change.
10. **Merge flow placement.** The Merge records card is part of the patient page, not a registry section. The history routes sit under their own `patients.merge.read` guard, so reading the history does not need `patients.patient.read`. `"merges"` was added to the breadcrumb path words.
11. **Preview.** It is read once with the current record as survivor, and read again swapped if the default survivor is the other record. The emergency case starts with the noted record as the survivor.
12. **A masked mobile on the Review screen.** The approver sees the last four digits of each mobile only, and an ACCESS row is written for both records.

## Departures from the spec

- **PM10.4:** admission requests are not refused for a merged patient (decision 2).
- **PM6:** the reversal order differs (decision 6), and a reversal is blocked while the survivor has allergies, or an allergy status, written after the merge (finding PM-1 below). A legitimate allergy added after the merge also blocks it, until a doctor marks it entered in error or the status is restored. This is a cost the hospital decides on (open decision PM7).
- **PM5, "from UHID X" on every history row:** built on the visit lists, the repeat-test warning and the contrast creatinine line. **Not built** on the lab report's previous value (`previousFromUhid`): the lab result keeps no record of which record it came from, so it needs a new column. The delta check itself reads the family. The two frontend reads in `ReportTable.jsx` and `ReportSheet.jsx` stay in place and show nothing until the column exists (open decision PM9).
- **PM5, a merged record's banner text:** "This record was merged into UHID X on DATE. It takes no new work: open the surviving record."
- **PM1:** the review screen is a `describe` that runs inside a transaction as the reader (the approvals engine passes the actor), so the ACCESS rows are written (finding PM-3).
- **Migration history:** `20261217200000` re-created `patient_merge_pointer_guard` without the owner bypass (a mistake caught in tests); `20261217200100` corrects it. An applied migration is never edited, so the replay passes through a wrong intermediate and ends right. [database.md](../database.md) says so.
- A stray empty migration `20261217150241_patient_merge` was applied to `his_dev` during setup; its folder and its `_prisma_migrations` row were removed, and `db:check` was clean.

## What the checks found (fixed unless noted)

**The safety probe** proved seven findings, each with a test that failed on the code:
- **PM-1 (high), allergies written through a merged record's open visit land on the survivor unlogged,** so a reversal left them on the wrong person and hid them from the patient being treated. Fixed in the smallest safe way: `findReversalClashes` returns the blocking clash `ALLERGIES_CHANGED_SINCE_MERGE` when the survivor has an ACTIVE allergy created after the merge, or an allergy state written after the merge that differs from the state the merge left. The compare is done in SQL. The "tag and move back" fix was not done. It guards the reversal, not the moment of the write.
- **PM-2 (high), a referral written on the merged record could not be used** (a visit on the survivor failed with a 500, HIS16). `opd_referral_guard` now accepts any record of the family (migration `200000`).
- **PM-3 (medium), the approval page showed both records' full demographics to a reader without `patients.patient.read` and wrote no ACCESS row.** `describe` now runs as the reader, writes the access rows and masks the mobile.
- **PM-4 (low), a reversal's idempotency fingerprint left out the merge id,** so a reused key on another merge replayed the first. The path is in the fingerprint now: the same key on another merge is 422.
- **PM-5 (low), the moved-row log was not tied to its own merge.** `patient_merge_moved_row_guard` now requires identifiers and allergies to go from the merge's merged record to its survivor and to belong to the merged record now; state rows must be the survivor's; patient rows must be the merged record or one merged into it. Four wrong shapes give HIS22.
- **PM-6 (low), two concurrent approved merges could chain** (B into A, A into D). The pointer guard locks the survivor row `FOR SHARE`; a two-connection test shows the second waits and gets HIS22.
- **PM-7 (low), a replayed proposal answered outside the contract.** `mergeRequestAnswer.status` is now PENDING, APPROVED, REJECTED or WITHDRAWN.

**The alignment check** found eight mismatches:
- **F1 (high), the frontend read "from UHID" fields the API never sent.** Added `fromUhid` (null when the row belongs to the page's own record) to the OPD visit rows, the recent lab order rows and the live contrast creatinine. **Not done:** the lab `previousFromUhid` (needs a column; see the departures). The reconcile step confirmed the frontend reads match the new fields; no per-tag UI test exists, because the fields did not exist when the screens were built.
- **F2 (medium), the demo seed lacked an applied merge of a temporary emergency record.** Added (merge 6, case A).
- **F3 (low), the pending-request badge had no words for the merge codes.** Now "Cannot be approved: records clash", "records changed", "warnings not ticked" and "already reversed".
- **F4 (low), the apply-time warning refusal had no words** and no **Reject** offer. Added.
- **F5 (low), the front office and the emergency desk can read merge reasons.** Comment only. The seed grants `patients.merge.read` to the records role, the medical superintendent, the front office and the emergency desk. Splitting the permission is left as open decision PM8.
- **F6 (low), the medical superintendent can open the merge history but its record links need `patients.patient.read`.** The links are plain text without that permission (frontend); the role was not given `patients.patient.read`, which would expose every patient's demographics to it.
- **F7 (low), the review of a decided request showed a red clash that was only the consequence of the decision.** The clash section now shows only while the request is pending.
- **F8 (low), the reversal card title** differed from its label. Now "Reversal".

**Not changed:** the medico-legal case of a merged emergency record stays on the temporary record and is read by the same people as before (decision 0018, EM2).

## Final checks

- **Backend** (the fixer's run on the final backend code, its own database): 2724 passed and 2 failed, of 2726. The two failures were `src/demo-seed.test.js` ("second run adds nothing") and `dispensing-concurrency.test.js`; both passed alone (19 tests). The builder's earlier run was 2719 of 2720, with the same demo-seed test failing under load and passing alone (17 of 17).
- **Shared:** 32 files, 750 tests passed.
- **Frontend:** the fixer's first full run passed 121 of 122 files and 1560 of 1561 tests (one lab test timed out under load); a second run had no failures (its counts were not captured). After the reconcile step the merge folder, the OPD visits and the radiology tests passed (13 files, 154 tests). The builder ran 867 of 869 on the related folders, with two failures fixed or passing alone.
- **Lint and build:** `npx eslint backend shared` and `npx eslint frontend` are clean; `npm run build -w frontend` succeeds (with the existing dynamic-import warning in OPD).
- **Database:** `npm run db:check` passes, and all five migrations are applied to `his_dev` (not wiped, not seeded). The test databases of the builders, the fixers and the probe were dropped.
- **Docs pass:** documents only; no code was run again.
- **Browser tests:** e2e was not run and no merge journey was written. The next integration run should cover an emergency merge, a duplicate merge, a rejection and a reversal.

## Still open

- **Out of scope (spec PM1):** the duplicate-review queue that scans the database (Phase 5), ABHA linking, changing the survivor's demographics inside a merge, and merging more than two records in one request.
- **Hospital decisions** (defaults in [open-decisions.md](../handover/open-decisions.md), PM1 to PM9): who approves; the survivor's demographics; the allergy-state rule; the warning thresholds; reversal at any time and once; no automatic scan (the spec's six defaults); the reversal block while allergies changed after the merge (PM7); who reads merge reasons (PM8); and the lab's "previous value" source (PM9).
- **Not built or skipped:**
  - the `previousFromUhid` tag on the lab report;
  - the "tag and move back" fix for allergies written through a merged record's open visit (PM-1): only the reversal is guarded;
  - a screen for the access log of merge reads;
  - component tests for the "from UHID" tags in the visit table, the lab report and the contrast lines (only the helpers are tested).
- **Flaky tests** (see also decision 0018): `demo-seed.test.js` "second run adds nothing", `dispensing-concurrency.test.js`, and one lab table test in the frontend fail occasionally under a full parallel run and pass alone.
- **Slice 16, admission, transfer and beds steps 2 to 8, with deposits (Billing 3), is next.**
