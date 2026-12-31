# 0017 Masters screens: formulary, vendors, lab test setup, imaging study setup

Date: 2026-12-17. Status: accepted.

Phase 1, slice 13. Medicines, dose rules, vendors, lab test setups and imaging study setups are now changed from screens, each through a second person's approval. Before this they came only from the seed. A Laboratory or Radiology service with no setup can no longer be ordered.

**Process.** This ran as a workflow, the same way as slices 11 and 12:
1. Shared contracts first.
2. The backend and frontend builders in parallel.
3. Two checks: a safety probe that proved each finding with a failing test, and a frontend/backend alignment check.
4. Fixers, with each full suite run once.
5. A reconcile step: the frontend follows the backend fixer's late contract changes.

## What was built

- **Three approval kinds** through the one approvals engine. Each request carries one change, and approving needs a fresh password.

  | Kind | Proposes | Approves | Changes |
  |---|---|---|---|
  | `pharmacy.formulary_change` | pharmacist | medical superintendent | new generic (with allergy terms); new medicine (existing or new generic); medicine change (brand, default route, schedule, in formulary, active); dose rule changes; new vendor; vendor active or inactive |
  | `lab.test_setup_change` | lab technician, pathologist | pathologist | set up a test (container, pathologist release, parameters, ranges, critical limits, delta rules); change pathologist release; new ranges |
  | `radiology.study_setup_change` | radiology desk, radiographer, radiologist | radiologist | set up a study (modality, slot, contrast, preparation, template); new version |

  - **Nine permissions:** `pharmacy|lab|radiology.master.read|propose|approve`. The doctor reads the formulary. The medical superintendent reads all three and approves pharmacy changes.
  - **Pending changes:** every change waits in **Approvals** with a Review screen that shows old against new, including a per-parameter band table for ranges. Lists mark a subject with a waiting change.
- **Screens:**
  - Pharmacy: **Formulary**, with a **Dose rules** tab, and **Vendors**.
  - Laboratory: **Test setup**, with each test marked **Not set up**, **Waiting for approval**, **Provisional** or **Approved**.
  - Radiology: **Study setup**.
- **What stays fixed once created,** because records point at it:
  - a medicine's code, generic, form, strength and dose unit;
  - a generic's name;
  - a vendor's name;
  - a lab test's container and parameters;
  - a study's modality.

  A different strength is a new medicine.
- **Versioned sets:** dose rules, lab ranges and study setups get a new version each time. An approved version is written as APPROVED and names its approval request. Prescriptions, results and bookings keep the version they were checked against.
- **Approving the provisional values:** a request may carry the current values unchanged, for example "Approve as they are". Once a test's ranges are approved, its new reports stop printing "Reference ranges are provisional".
- **Out-of-date and repeated requests are refused:**
  - A request written against an older version is refused at approval with 409 `master_changed`.
  - A second waiting change to the same medicine, generic or vendor is refused when proposed.
  - A second waiting setup of the same test or study is refused with `definition_exists`.
- **The database backs all of this** (migrations `20261217160000_masters_approvals`, `20261217161000_masters_lab_pathologist_flag` and `20261217170000_masters_review_fixes`; a new SQLSTATE HIS20):
  - **Approved sets:** an APPROVED set needs an APPROVED request of the right kind, decided by the current user, for that subject.
  - **No provisional set over an approved one.**
  - **Definitions:** a lab or radiology definition can only be written by an approval (or the system user, for seeds).
  - **Pathologist release:** the flag changes only under an approved request.
  - **Fixed columns:** the app role cannot update them.
- **The gate.** Any Laboratory or Radiology service without a definition and a set shows greyed in the order form ("Not set up in the laboratory yet" or "Not set up in radiology yet"). The API (422 `service_not_set_up`) and a database trigger both refuse it.
- **Goods receipt** refuses an inactive vendor (`vendor_inactive`) or medicine (`item_inactive`).
- **User guide:** these pages are updated:
  - pharmacist and medical superintendent;
  - lab technician, pathologist and phlebotomist;
  - radiology desk, radiographer and radiologist;
  - doctor and billing executive (a new lab or imaging service must then be set up before doctors can order it);
  - approvals and the glossary.

## Departures from the spec

- **Demo lab request:** the waiting lab setup is for a new service, **Ferritin (LAB-FERRITIN)**, which billing adds in the seed. Vitamin D stays **Not set up** wherever its service exists.
- **Demo X-ray change:** the approved X-ray chest version changes the preparation text, not the slot length. A longer slot collided with the seeded X-ray bookings.
- **Demo new medicine:** the waiting one is Montelukast (MONT-10).
- **The gate covers every Laboratory or Radiology service,** not only investigations. It also needs a definition **with a set**, not just a definition.
- **Change history:** every proposal is also stored in an insert-only `master_change` table, so a subject's history can be read without opening each approval.
- **Note length:** notes on approved lab and radiology sets are kept to 300 characters, and dose-rule notes to 500.

## What the checks found (fixed unless noted)

The safety probe proved 9 defects; the alignment check found 7 mismatches.
- **A second waiting change to a medicine silently undid the first** (for example a schedule change) when approved. Now refused when proposed.
- **Re-running `npm run db:seed` reverted an approved schedule change** (cefixime back to H1). The seed no longer touches it.
- **The app role could insert a PROVISIONAL set above an APPROVED one,** which then became current. The database refuses it.
- **A lab definition written outside the approval flow opened the gate** for an empty test. Definitions now need an approval, and the gate needs a set.
- **Smaller fixes:**
  - an item could be reactivated under an inactive generic;
  - a note cut at 300 characters could end in a space and fail;
  - a dose too large for the column was caught only at approval;
  - non-investigation services escaped the gate;
  - a replayed proposal always answered "PENDING".
- **Screens:**
  - an error on a field the form doesn't show now prints the server's message;
  - Goods receipt now has words for the inactive vendor and medicine;
  - the new-medicine review shows the generic's name;
  - an outdated request has its own badge in the inbox.
- **Guides** (after the workflow): I replaced a message row in the lab technician's guide that the lab never shows, and added the setup messages to the pathologist and radiology guides.
- **Not fixed:**
  - a waiting **new** generic, medicine or vendor appears only in **Approvals**, not in the lists (there is nothing yet to attach it to);
  - the dose-rule review shows "Generic" with an id for a generic that had no rule before.

## Final checks

- **Shared:** 671 tests pass, and lint is clean.
- **Backend:** the full suite ran once, with 2601 of 2602 passing. The failure was `demo-seed.test.js` "second run adds nothing", the same test that failed once under full load in slice 11. It passed alone (17/17).
- **Frontend:** the full suite's first run passed 1447 of 1448. One radiology setup dialog test failed and passed on a second full run. The pharmacy, lab, radiology and shared folders then passed 329 of 329. The reconcile step's files pass (36 tests). Lint and the build are clean.
- **Database:** `db:check` passes, and the three migrations are applied to `his_dev`. Leftover `his_test_mstf` copies were dropped.
- **Browser tests:** e2e was not run. The gate may affect journeys that order lab or radiology services, if their test database lacks the setups. Check this at the next integration run.

## Still open

- **Two flaky tests:**
  - `demo-seed.test.js` "second run adds nothing" (a registration outcome, under a full parallel run);
  - one radiology setup dialog test.
- **No CSV import** for the first full load of masters (with billing's slice 2b).
- **Still seed-only:** vital ranges, the early-warning scale and ICD-10 codes.
- **Fixed lab parameters:** a parameter cannot be added to an existing lab test. Set up a new service instead.
- **Hospital decisions** (defaults in brackets):
  1. Who approves formulary, dose-rule and vendor changes. (The medical superintendent, as chair of the drugs and therapeutics committee.)
  2. Who approves lab and imaging setups. (A pathologist; a radiologist.)
