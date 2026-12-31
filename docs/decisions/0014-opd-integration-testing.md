# 0014 Integration testing of the OPD flow

Date: 2026-12-17. Status: accepted.

The one integration (Playwright) run agreed on 2026-12-16, now that the OPD flow is built: the workflows document's **Front office and OPD steps 3–11** and **Billing steps 2, 5, 7 and 8** (slices 3–10, decisions [0006](0006-opd-visit-fee-token-queue.md) to [0013](0013-discounts-refunds-day-close.md)).

**Process.** Ultracode was on, so this ran as a workflow in four steps, one at a time, because e2e uses fixed ports and one database:
1. **Repair** the journeys the later slices had made out of date.
2. **Extend:** one full walk-in journey, plus journeys for outcomes and billing adjustments.
3. **Critique:** an independent read-only check of coverage, step by step, which found 20 gaps.
4. **Close gaps**, then every suite once.

## What the first run showed

21 of 27 journeys passed. The 6 failures were all journeys written before later slices. None was an app bug:
- Finishing a visit now needs an outcome (slice 7).
- Menus gained items in slices 6–10 (navigation, the new-hire and new-doctor menus).
- `staff-and-logins.spec.js:236` failed only because the test before it had failed.

## Journeys now (35 in 17 files)

| File | What it proves |
|---|---|
| `opd-journey.spec.js` (new) | One walk-in patient end to end, through each person's screen:<br>1. Goods receipt.<br>2. Registration and a cash visit.<br>3. Fee collected: 500.00, receipt and token.<br>4. Out-of-range vitals, flagged on the right measures only.<br>5. Allergy review: orders refused until it is done.<br>6. Signed note with J06.<br>7. Creatinine ordered.<br>8. Paracetamol prescribed, dose checked.<br>9. Follow-up outcome, then Finish.<br>10. Patient listed on Follow-ups.<br>11. Orders collected: 400.00.<br>12. Dispensed and handed over, stock 100 → 91.<br>13. Medicines collected: 27.00.<br>14. OPD bill: Charged 900.00, Paid 900.00, Still due 0.00. |
| `billing-adjustments.spec.js` (new) | **Discount:** proposed, approved with the "Confirm it is you" re-authentication, collected at the lower amount, shown on the report. A paid line has no **Propose discount**, and the API refuses it (`already_paid`).<br>**Refund:** approved with re-authentication, paid by the cashier with an `RF-` voucher; the drawer goes down.<br>**Charge exception:** priced and then collected.<br>**Yesterday:** a waiting patient can't be called in, and an unpaid fee can't be collected (`visit_day_ended`). Both left-open visits are closed as not seen, and the bills show the reversed fee with nothing due.<br>**Day close:** yesterday closed with a card difference and a reason. Today can't be closed. The CSV has no patient names. The database refuses a session dated the closed day. |
| `opd-outcomes.spec.js` (new) | Finishing without an outcome is refused.<br>A follow-up appears on the right date only.<br>A referral shows on **Referrals**, and **Start visit** pre-fills the form.<br>An admission request is recorded as admitted.<br>Front office sees the outcome without the note or diagnosis. |
| `pharmacy-checks.spec.js` (new) | **Allergy match and over-range dose:** **Sign and send** stays disabled until both reasons are given.<br>**Duplicate drug:** refused.<br>**Dispensing:** a line bounced; hand-over before payment refused (`payment_due`), then allowed after payment.<br>**Registers:** H1 register and **Bounces** updated. |
| `opd-visit.spec.js`, `vitals-consultation.spec.js` (repaired) | The visit and consultation journeys, now with the outcome step. Front office is refused the vitals, note, prescriptions and allergies through the API (403). |
| The other 11 files | Earlier journeys: logins, two-step login, privileged access, registrations, billing approvals, cashier, front office and navigation, with menus updated. |

**Test-only setup:**
- **Yesterday's data:** the app can't backdate, so `support/seed-yesterday.js` makes yesterday's cashier session, receipts and left-open visits through the API. It then moves their dates back through the owner connection, with the guard triggers off inside one transaction.
- **An old login:** `support/stale-reauth.js` makes the billing head's login more than 5 minutes old, so the re-authentication dialog really appears.
- **The midnight guard:** global setup refuses to start within 15 minutes of midnight in India, because a run that crosses it would set up the wrong "yesterday".
- **Not used anywhere else:** none of this is used by the app or the demo seed.

## Bugs the journeys found

1. **Formulary search.** "paracetamol 500", the example the screen and the doctor guide give, found nothing, because the whole text was matched as one piece. Now each word, up to 6, must match the code, generic name, brand, strength or form (`formulary.repo.js`, with a unit test).
2. **Goods receipt "Search drugs" lost the receipt.** The search box was a form inside the receipt's form, so in a real browser clicking it reloaded the page. It is now a plain button, and Enter searches (`GoodsReceiptPage.jsx`, with a unit test).
3. **A backend test that depended on the time of day.** `discounts-refunds.test.js` used the UTC date as "today", so 5 tests failed between 00:00 and 05:30 in India. It now uses the hospital date.
4. **User guide:** three menu items were missing: **Refunds** (cashier), **Prescriptions** (doctor), **Visits left open** (OPD nurse). They have been added.

## Final checks

- **E2E:** 35 of 35 journeys passed in 4.6 minutes.
- **Backend:** 2415 passed. The 5 failures were the time-of-day test above. After the fix, that file passes 26 of 26; the full suite wasn't rerun, because only that test file changed.
- **Shared:** 575 passed.
- **Frontend:** 1224 passed.
- **Lint, build and `db:check`:** clean.

**Repeat runs.** Repeating the four new files three times passed the first round only. The later rounds fail by design, not at random: each journey uses one fixed patient, who may have only one visit a day, and two of them reuse a fixed invoice number. Making them repeatable would need a patient and an invoice number per round.

## Still open

- **Not covered by any journey:**
  - cancelling a visit or an unpaid order;
  - refunding the paid fee of a patient closed as not seen;
  - rejecting or withdrawing a discount;
  - cancelling an unpaid dispense, and the narcotic register;
  - follow-up and free follow-up visit types, and card or UPI through the **Collect** dialog;
  - day close refused while a session of that day is still open (it needs a second cashier login in the e2e seed);
  - the person who proposed a discount or refund being refused as its approver (it needs a login holding both billing roles; the database rule is unit-tested);
  - the referred visit itself (it needs a Cardiology doctor in the e2e seed).
- **Data the app couldn't produce:** the e2e setup's yesterday receipts belong to visits still dated today. This is documented in `data.js`.
- **Locators:** a few still use CSS (`dd.his-mono`) instead of labels.
- **A possible staleness bug:** front office's list of a patient's visits stayed cached after the doctor finished the visit, and the journey reloads the page to see it. This hasn't been checked against the code yet.

## 2026-12-24 repair

The first run after slices 11-37 passed 22, failed 6 and left 7 not run (they follow a failed journey in the same file). Every failure was a journey out of date; no app bug was found.

- `navigation.spec.js` and `support/data.js` (the new hire's and the doctor's menus): every role's menu now lists the places later slices added (appointments, merge history, wards and discharges, stores, workforce and facilities), as each role's user guide describes. The test's time limit is 300 s (twelve logins).
- `it-admin.spec.js`: the IT home has a **Background jobs** tile, and the navbar **Exits**, **Clearance** and **Background jobs**.
- `opd-visit.spec.js`: the OPD queues table has two new columns, **Appointments booked** and **Appointments checked in**. The front-office guide's table was missing them and is fixed.
- `billing-adjustments.spec.js`: the accounts file has a new last column, `kind`.
- `staff-and-logins.spec.js`, `professional-registration.spec.js`: the grant dialog suggests a second role for two designations (Emergency desk for a front-office executive, Emergency doctor for a medical officer).
- `support/journey.js`: `navigate` matches the whole menu label, because "Staff" also matched "Staffing norms".
- `support/config.js`: `E2E_WEB_PORT` moves the app port when another program holds 5174 (default unchanged).
- `staff-and-logins.spec.js`: a disabled login's next click now shows "Your login has been switched off. Contact IT if this is wrong." (the session-ended reason), not "You were logged out."
