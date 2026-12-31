# 0015 Laboratory for OPD orders

Date: 2026-12-17. Status: accepted.

Phase 1, slice 11: the workflows document's **Diagnostics › Laboratory**, step 1's duplicate warning and **steps 3–7**, for OPD visits. Steps 1 and 2 (order and payment) came in slice 5 ([0008](0008-opd-orders-and-bill.md)).

**Process.** This ran as a workflow because ultracode was on:
1. Shared contracts first, so both sides built against the same field names.
2. The backend and frontend builders in parallel.
3. Two checks in parallel: a safety probe that proved each finding with a failing test, and a frontend/backend alignment check.
4. Fixers, then each full suite once.

## What was built

- **Roles** (platform seed):
  - `phlebotomist` collects.
  - `lab_technician` collects, receives, rejects, enters and verifies, and releases tests that need no pathologist. They also record who was told about a critical value.
  - `pathologist` (clinical: a verified medical registration is needed) releases and amends, and can also record who was told.
  - `medical_superintendent` oversees critical values.
  - The OPD nurse gets the status words only (`lab.status.read`).
- **Test definitions.** PROVISIONAL, versioned sets for every seeded lab service: container, parameters, ranges by sex and age band, critical limits and a delta rule.
  - CBC, LFT and KFT need a pathologist; the rest don't.
  - Each result stores the set version it was checked against. Every report prints "Reference ranges are provisional, pending the pathologists' approval".
- **Lab 3, collection.** The **Sample collection** page lists today's patients and their tests by container. An unpaid cash test shows "Waiting for payment" and is refused (API and database).
  - The collector ticks "Name and UHID confirmed with the patient", then selects **Collect**.
  - Each container gets one sample, numbered gap-free (`SM-2627-000001`).
  - **Print label** carries a Code 128 barcode, drawn by an encoder in the repo with no new dependency.
- **Lab 4, receive or reject.** **Receive samples** takes a scanned or typed number.
  - **Reject** works before receiving or after, until a result is entered. It needs a reason, and it creates the recollection at once, marked "Recollect: haemolysed" on the collection list.
  - A recollection can share a tube with a new test.
- **Lab 5, results.**
  - **Lab worklist** has four tabs: To enter, To verify, Awaiting pathologist, Released today.
  - Values are flagged on the server: NORMAL, LOW, HIGH, CRITICAL, or **No range** (never "normal") when no range fits the patient's age and sex.
  - The **delta check** compares with the patient's last released value from an earlier or the same collection, within the rule's window.
- **Lab 6, verify, release, amend.**
  - The technician's **Verify** releases at once where no pathologist is needed.
  - A pathologist's **Release** must come from someone other than the technician who entered or verified the result. The database refuses the same person.
  - Release writes report version 1, and the database requires it to carry exactly the verified values.
  - **Amend** (pathologist, with a reason) writes version 2 and on. Every version is frozen, and older versions stay readable, marked "Replaced by version N".
- **Lab 7, critical values.**
  - Verifying a critical result opens an entry. It closes only with a named recipient: the technician's **Record who was told** (name, role, phone or in person, read-back confirmed), or the ordering doctor's **Acknowledge**.
  - An entry still open after 30 minutes shows **Overdue**. This is computed from the times; no job runs.
  - The **Critical values** page shows the overdue count in the menu. The medical superintendent and the pathologists see every entry.
- **Doctor.**
  - The **Lab results** card on the consultation and visit pages shows each test's status in words and the released values with flags and Delta.
  - A critical value shows before release, marked "verified by the lab, not yet released".
  - **Print report** prints the report. Opening a released report writes an access event.
  - The order form warns when the same test was ordered in the last 7 days.
- **Tidy-ups from 0014.** The demo seed now leaves each doctor at most one patient in consultation (`seedDemoTidy`). Front office's list of a patient's visits refetches every time the page opens.
- **Demo seed.**
  - Four new logins in `DEMO_STAFF`: `suresh.kunwar`, `kiran.mamgain`, `shalini.raturi` (registration UKMC/2011/01957) and `mahesh.dangwal`.
  - Every lab case in the spec, made through the real services.
  - The e2e `USERS` list follows.

## Departures from the spec

1. **The duplicate-warning route** uses `opd.order.place`. The spec's `opd.order.write` doesn't exist.
2. **Reject after receiving** is allowed until a result is entered (the spec said reject at receiving only). The workflows document puts rejection in the lab, and haemolysis is often seen after receipt.
3. **"Record who was told" has no time field:** the time is the server's. The contract still accepts `toldAt`, so a field can be added.
4. **"Today's received list"** on Receive samples shows only what was received on that screen in this session. No API lists received samples yet.
5. **The 7-day duplicate window is tested through the service** with a given hospital date, not through HTTP, because moving the app clock that far ends the session. The 30-minute overdue test does go through HTTP.
6. **The report header prints "GEIMS",** like the other slips. The hospital's exact name is still open.

## What the checks found (all fixed)

The **safety probe** proved 6 defects:
- **High: no sample could be rejected from the app.** The screen offered Reject after receiving, but the backend allowed it only before. So no recollection was ever raised.
- **Medium:**
  - the delta check chose the "last released" value by amendment time;
  - report version 1 wasn't tied to the verified values in the database;
  - a recollection with a later-cancelled test could never be collected;
  - collection failed when a recollection and a new test shared a container.
- **Low:** the seeded adult range started 4–5 days before the 18th birthday.

The **alignment check** found 9 mismatches. The rejection one was the same defect. The others:
- specific error messages hidden behind one sentence;
- an empty amendment reason on older versions;
- a closed critical value hidden on the doctor's card before release;
- the pathologist guide and a test fixture disagreeing with the seeded permissions;
- small wording and fixture differences.

## Final checks

- **Shared:** 600 passed.
- **Frontend:** 1283 passed. Lint and build clean.
- **Backend:**
  - The full run: 2487 passed, 1 failed. The failure was `demo-seed.test.js`, "the second run adds nothing", which passed alone.
  - I re-ran it with the lab and database-guarantee files in parallel: 346 of 346 passed.
  - An earlier run had a similar one-off failure in `lab-db.test.js` ("the payment rule"), which also passed alone.
- **Lint and `db:check`:** clean.
- **Migrations:** `20261217041910_lab_tables`, `20261217043000_lab_person_helpers` and `20261217100000_lab_reject_received_and_report_freeze`, applied to `his_dev`.
- **E2E:** none for this slice (2026-12-16 rule).

## Still open

- **Hospital decisions** (spec "Open"), shipped with these defaults:
  - who approves the lab masters: seeded as PROVISIONAL, with no approval step built;
  - which tests need a pathologist: CBC, LFT and KFT;
  - the escalation time and target: 30 minutes, the MS, on screen only;
  - the duplicate window: 7 days;
  - whether a paid test can be refunded after its sample is received: allowed today, and the lab shows the test as Cancelled;
  - the sample number format and the label printer.
- **Push alerts for overdue critical values** need the job and notification engine (Phase 0 item 2).
- **Label reprint after a page reload:** the collection answer doesn't carry the sample id of a collected test.
- **Two rare test failures under full parallel load** (above), not reproduced. Worth watching.
- **Radiology, analyser interfaces, the patient's SMS link, and inpatient and emergency samples** come later.
