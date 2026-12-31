# 0016 Radiology for OPD orders

Date: 2026-12-17. Status: accepted.

Phase 1, slice 12: the workflows document's **Diagnostics › Radiology**, steps 1–3 and 5, for OPD visits. Step 4 (images to PACS through the DICOM worklist) is Phase 6.

**Process.** This ran as a workflow, the same way as the lab ([0015](0015-laboratory.md)):
1. Shared contracts first.
2. The backend and frontend builders in parallel.
3. Two checks in parallel: a safety probe that proved each finding with a failing test, and a frontend/backend alignment check.
4. Fixers, then each full suite once.

The first run stopped at its first call on a network certificate error (`SELF_SIGNED_CERT_IN_CHAIN`). It wrote nothing, and the resumed run completed.

## What was built

- **Roles** (platform seed; department RADIOLOGY with designations RADIOLOGY_DESK_EXEC, RADIOGRAPHER and RADIOLOGIST):
  - `radiology_desk` books, reschedules and cancels, manages machines and downtime, and prints the slip.
  - `radiographer` checks in, records contrast consent, and starts and finishes a study.
  - `radiologist` (clinical: a verified medical registration is needed) writes, releases and amends reports, and records who was told of a critical finding.
  - The doctor and the medical superintendent read reports. The OPD nurse sees the status words only (`radiology.status.read`).
- **Study definitions.** PROVISIONAL, versioned definitions for every radiology service: modality, slot length, contrast, preparation instructions, and a report template (Technique, Findings, Impression). A new service, **RAD-CT-ABD-C "CT abdomen with contrast"**, was added through the catalogue and tariff approvals.
- **Radiology 1, the order.**
  - An imaging order needs a clinical question of 5–500 characters, enforced by the API and the database (HIS19).
  - `GET /opd/orderables` now says whether a service is imaging (`imaging`) and whether it uses contrast (`usesContrast`).
  - The order form shows the patient's latest creatinine for a contrast study. The order still goes through.
- **Radiology 2, booking.**
  - **To book** lists paid imaging orders, urgent first. Cash patients pay before booking.
  - The **Machine calendar** shows one column per machine with bookings, downtime, free time and machine hours.
  - The database refuses double bookings with an exclusion constraint. A machine's busy time lives in `rad_machine_block`, written only by triggers, because one exclusion constraint cannot span two tables. In a test, 20 parallel bookings of one slot give exactly one success and no accession gap.
  - Downtime blocks the calendar and is refused over an existing booking.
  - Reschedule, **Cancel booking** (with a reason) and **Did not come** are available. A missed study returns to **To book**, marked "Did not come on …".
  - Accession numbers `RD-2627-NNNNNN` are gap-free per financial year.
  - The appointment slip carries the preparation instructions.
- **Radiology 3, performing.**
  - **Today's studies**: check in with the identity tick, record contrast consent, then **Start** and **Finish**. Machine hours come from those times.
  - **Contrast guard at Start**, in the API and the database:
    - a released serum creatinine at or below 1.5 mg/dL from a sample **collected** in the last 30 days, and newer than any other released creatinine;
    - recorded consent;
    - no override.
  - The value and report version used are stored on the study.
- **Radiology 5, reports.**
  - **Reporting** has three tabs: To report, Drafts, Released.
  - The template fills the draft. **Verify and release** is one step by the radiologist, and writes version 1, frozen and equal to the saved draft.
  - **Amend** needs a reason and writes version 2 onwards.
  - Release and amend take an Idempotency-Key.
- **Critical findings.** These follow the lab's rules: an entry closes only with a named recipient, and turns Overdue after 30 minutes, computed. The medical superintendent's **Critical values** page lists lab and radiology entries together, and the menu count adds both. An amendment marked critical opens a new entry when none is open.
- **The doctor's Imaging card** (consultation and visit pages):
  - status words, from "Waiting for payment" and "Booked for 18 Dec, 10:20 (CT scanner)" to "Report ready" and "Amended";
  - the impression first, then findings and technique;
  - the accession number and **Print report**;
  - **Open images** when `PACS_VIEWER_URL_TEMPLATE` is set (https, containing `{accession}`, checked at start-up), otherwise "Search the PACS for accession RD-…";
  - an **Acknowledge** banner for a critical finding, which never shows unreleased text.

  Opening a released report writes an access event. Front office and cashiers get 403.
- **Demo data:** logins `lalit.badoni` (desk), `hemant.pundir` (radiographer) and `ritu.kothiyal` (radiologist, verified registration). Machines XR-1, USG-1, CT-1 and MRI-1. Every case in the spec is seeded through the real services, including downtime on USG-1 from 14:00 to 17:00 and a contrast study blocked for lack of a creatinine. The "Did not come" case is seeded only when seeding runs after 08:10 IST, because its booked time must have ended.
- **User guide:** new [radiology-desk](../user-guide/roles/radiology-desk.md), [radiographer](../user-guide/roles/radiographer.md) and [radiologist](../user-guide/roles/radiologist.md) pages. The doctor, OPD nurse and medical superintendent pages are updated.

## Departures from the spec

- **Booking hours apply to the start only:** 08:00:00 to 19:59:59. A study starting at 19:59 may end after 20:00, but never on the next day.
- **A contrast study can be booked** before its kidney check passes. The check is enforced at **Start**, so the desk can book while the doctor orders a creatinine.
- **The 30 days count from when the creatinine sample was collected**, not when its report was released. An amended old result can no longer hide a newer high one.
- **New endpoints:**
  - `GET /radiology/machines`, for the machine pickers;
  - `GET /opd/visits/:id/contrast-check`, mounted beside the OPD router, so OPD imports neither radiology nor lab.
- **The medical superintendent** oversees radiology critical findings with the existing `lab.critical.oversee`, since one page shows both.
- **A migration was edited:** the backend builder changed the not-yet-released first migration once (the `rad_booking_one_live` index, because Prisma could not replay `IN (...)` without drift). It then updated that migration's checksum in `his_dev` by hand. `db:check` passes on `his_dev`.

## What the checks found (all fixed unless noted)

The safety probe proved 8 defects; the alignment check found 14 mismatches. Both found the first one below.
- **A contrast study could never be booked from the screen.** Fixed: **Book** is offered for every paid study.
- **The contrast check picked the creatinine by report release time,** so an amended older sample could hide a newer high one. The database guard also accepted a superseded value. Fixed in the lab read and in migration `20261217150000_radiology_guard_tighten`.
- **A booking's status change could also change its other columns** (machine, time, consent). Fixed: the database guard now allows only that change's own columns.
- **The Imaging card never showed "Booked for …".**
- **Read-only roles saw Reschedule, Cancel booking and Did not come** on the calendar.
- **Release:**
  - releasing an untouched template draft failed with a misleading message;
  - a retried release left the editor stale;
  - release took no Idempotency-Key.
- **An amendment marked critical again**, after the first entry was closed, opened no new entry.
- **A tab in a report section** passed the contract but the database refused it. Tabs now become spaces.
- **A checked-in booking could be moved to another day.** It is now refused.
- **Problem extras named `status`** overwrote the HTTP status. They are now `bookingStatus` and `checkStatus`.
- **Cancelled and missed bookings appeared nowhere.** Missed ones now show on **To book**. Cancelled ones already showed their reason there.
- **Smaller fixes:**
  - past free times on today's calendar offered **Book**;
  - radiology critical entries used the lab's words;
  - imaging was detected by a code prefix;
  - some test fakes didn't match the real API shapes;
  - guide labels and tiles, and one permission description, differed from the screens.

## Final checks

- **Shared:** 635 tests pass, and lint is clean.
- **Backend:** the full suite ran once, with 2557 passed and 2 failed:
  - `demo-seed.test.js` failed because the seed didn't pass the new release key;
  - `test/db-guarantees.test.js` failed because it didn't expect the `email` and `relative_phone` columns added by another session's migration (below).

  Both were fixed, and those files then passed alone (17/17 and 123/123).
- **Frontend:** the full suite ran once, with 1364 tests passing; lint and the build are clean. After the workflow, I added the "Did not come on …" line to **To book** and three guide corrections. The radiology and app tests were then re-run (11 files, 231 tests, all pass). The full frontend suite was not run again.
- **Database:** `db:check` passes, and the four radiology migrations are applied to `his_dev`. The workflow's test databases were dropped.
- **Browser tests:** e2e was not run. Integration testing runs once per flow. `e2e/support/data.js` already has the three new logins.

## Still open

- **The calendar's booking dialog** offers only the first page of **To book** items.
- **Machines** shows today's downtime only. Downtime on another day is seen and ended on the **Machine calendar** for that day.
- **Another session's migration:** `20261217140000_patient_relative_phone_email` (patient email and relative's phone) appeared during this slice. It is not part of it. One demographics policy test failed once under those concurrent edits, and passes on its own.
- **No masters screens:** study definitions, like lab test definitions and formulary items, can only be changed through the seed. A billing service added through **Propose a catalogue change** can be ordered and charged, but not booked or reported until it has a definition.
- **Hospital decisions** (defaults in brackets; the spec's open list):
  1. Who approves the study definitions and templates. (PROVISIONAL.)
  2. The contrast kidney rule and who may override it. (Creatinine within 30 days of collection, at or below 1.5 mg/dL; no override.)
  3. Pay before booking or before the study. (Before booking.)
  4. Booking hours, how far ahead, and slot lengths. (08:00–20:00, 30 days; X-ray 10 min, ultrasound 20, CT 20, MRI 40.)
  5. The PACS viewer address, and when the DICOM worklist comes. (Unset: the accession number only.)
  6. Who enters machine downtime until facilities is built. (The radiology desk.)
