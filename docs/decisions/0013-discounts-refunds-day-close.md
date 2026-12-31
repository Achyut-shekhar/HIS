# 0013 Discounts, refunds, day close and pricing charge exceptions

Date: 2026-12-16. Status: accepted.

Phase 1, slice 10: the workflows document's **Billing steps 5** (discounts), **7** (payment and refund) and **8** (day close), and the control of **step 2** (charge exceptions priced from billing's queue), for OPD. It also closes the cancel gap from [0012](0012-close-visit.md).

**Process.** This slice ran as a workflow because ultracode was on:
1. Part 10a (discounts, refunds, cancel fix), then part 10b (day close, accounts export, pricing exceptions). Each part had backend and frontend builders in parallel.
2. Two checks: an adversarial probe of the money rules, and a frontend/backend alignment check.
3. Fixers for the confirmed findings, then each full suite once.

## What was built

- **Discounts.**
  - The billing executive selects **Propose discount** on an unpaid cash line of the OPD bill. The billing head approves it in **Approvals**, with a re-authentication. The cashier then collects the payable amount, which is the line's amount minus the approved discount.
  - A line with a discount awaiting approval can't be collected (`discount_pending`).
  - A consultation fee fully covered by a discount issues the token with no receipt.
  - **Discounts** lists them by date range with totals by reason. This is the monthly report.
- **Refunds.**
  - The billing executive selects **Propose refund** on a paid test or procedure, or on the paid fee of a visit closed as not seen. The amount is never typed: it is what was paid.
  - Approval cancels the item (or reverses the fee) and writes the charge's `REVERSAL`.
  - The cashier pays it from **Refunds to pay** in their own open session of today, in cash, or by card or UPI with a reference. Each payment gets a gap-free number (`RF-2627-000001`) and a printable voucher.
  - Cash refunds lower the session's expected cash.
- **Cancel fix.** Cancelling a visit now writes the `REVERSAL` of its unpaid fee.
- **Day close.**
  - The billing head opens **Day close** for an earlier business date. The preview shows each cashier session, receipts and refunds by mode, and expected and counted cash. It takes the card and UPI totals from the payment terminals.
  - Any difference needs a reason. **Close day** freezes the record, and the database then refuses any session, receipt or refund payment dated that day.
  - **Download for accounts** gives one CSV row per receipt and refund. It has no patient names, cells are escaped against formulas, and each download writes an access event.
- **Pricing charge exceptions.**
  - **Price now** on **Charge exceptions** posts the charge from the tariff of the service date, or today's if none existed then. It appears only where a price exists (`canPrice`).
  - A late-priced consultation fee appears on **Orders due** and is collected with the orders.
- **Database.** Migrations:
  - `20261216190000_billing_discounts_refunds`;
  - `20261216191000_billing_live_index_form`;
  - `20261216192000_billing_guards_no_charge_lock`;
  - `20261216200000_billing_day_close_exceptions`;
  - `20261216201000_billing_closed_day_trigger_names`;
  - `20261216202000_billing_discount_guard_locks_visit`.

  Guards are under `HIS12`; rules in [database.md](../database.md).
- **Approvals.** New kinds `billing.discount` and `billing.refund`, which re-check the line under lock in `apply`. The engine gained an optional `onDecided` hook (run on reject and withdraw) that keeps the discount and refund status in step.
- **Permissions.**
  - Billing executive: `billing.discount.propose`, `billing.refund.propose`, `billing.exception.price` and the matching read permissions.
  - Billing head: `billing.discount.approve`, `billing.refund.approve`, `billing.day_close`.
  - Cashier: `billing.refund.read`. Paying a refund uses `billing.payment.collect`.
- **User guide.** Billing executive, billing head, cashier, README.

## Decisions and departures from the spec

1. **Reason lookups.** They are seeded in the migration, because the guards depend on them. `GET /discount-reasons` and `GET /refund-reasons` serve them.
2. **Amounts.** For a consultation fee, `amountPaise` is the payable. For an order item it is the gross, with `payablePaise` beside it. The screens collect `payablePaise`.
3. **Fully discounted lines.** An order item fully covered by a discount reads FREE and needs no collection. Only a fee settles with no receipt, because it also issues the token.
4. **Late-priced fee on a waiting visit.** It can be collected only once the visit is with the doctor (the allocation guard's rule for payments with orders).
5. **Pricing refused for cancelled and not-seen visits.** Pricing is refused for a visit that is cancelled or closed as not seen.
6. **Expected cash can go negative.** A session or day that paid out more cash refunds than it took shows a negative expected cash.
7. **Day close needs no re-authentication.** It freezes figures but moves no money; approving discounts and refunds does need one.
8. **Stored per-mode counts.** A closed day keeps the totals but not the per-mode counts, so those show "–". The live preview has them.
9. **Demo closed day.** The demo seed's closed day has no takings. The database stamps receipts with its own clock, so the app role can't plant a day with receipts. Unit tests build such days.
10. **Withdraw.** Discount and refund rows carry `mine`, so **Withdraw** shows only to the person who proposed them; the server also allows only that person.

## What the checks found

The money rules in the backend held. Nine findings were confirmed and fixed:

- **Screens that did not match the API.** The frontend tests faked answers in the shape the screens expected:
  - **Day close** read fields the backend does not send, so it showed wrong totals;
  - the **Discounts** and **Refunds** pages sent `null` cursors, which are refused, so they never loaded;
  - **Show priced exceptions too** sent a parameter the backend rejects;
  - a late-priced fee could not be collected at the cashier;
  - **Price now** was offered where no price existed;
  - **Withdraw** was offered to anyone in billing.
- **Backend.**
  - The discount report still counted a discount after its line was reversed.
  - A payment in flight and a discount approval were not serialised in the database. Proposing or approving a discount now locks the visit first.

## Final checks

- **Backend:** 2418 of 2419 tests passed. The one failure, `approvals.test.js`, asserted an empty approvals inbox on the shared test database. I changed it to assert only its own request; it passes (23 tests).
- **Shared:** 575 tests.
- **Frontend:** 1220 of 1223 tests passed. Three fixtures used ids the stricter contract refuses; they were fixed and their files re-run (26 tests).
- Lint, build and `db:check` pass.

## Hospital decisions this slice defaults

1. The billing head approves discounts and refunds of any amount; limits by role wait for the approval matrix.
2. No discounts on panel charges or medicines; medicine refunds wait for pharmacy returns.
3. A refund cancels the test at approval; whether the lab already did it is checked outside the portal until Phase 3.
4. The billing head closes the day; an accounts role and the accounting package's import format are open.
5. An exception is priced at the tariff of its service date, or today's if none existed then.

## Still open

- Approval limits by role; an accounts role; the accounting package's import format.
- Medicine returns and refunds (Pharmacy 9); credit and debit notes; GST invoices.
- IPD deposits, interim and final bills, insurance (Phase 2).
