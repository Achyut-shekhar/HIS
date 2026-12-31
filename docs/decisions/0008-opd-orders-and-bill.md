# 0008 OPD orders that create their charge, order payment and the OPD bill

Date: 2026-12-16. Status: accepted.

Phase 1, slice 5. It covers the workflows document's **Front office and OPD step 7** ("Orders": each order creates its charge) and the order part of **step 10** (unpaid orders stay visible), **Billing step 2** (charge capture) and the order part of **Billing step 7** (payment). First slice built with simple testing (CLAUDE.md, "How slices are built"): unit tests only, no review, no mutation checks, no e2e.

## What was built

- **The journey.** During the consultation the visit's own doctor searches tests and procedures, adds them with a priority (Routine or Urgent) and an optional note, and places them; this is refused until the allergy list has been reviewed in the visit and is unchanged since. Each item's charge is priced from the visit's price list and posted in the same transaction; a missing price writes a charge exception and the order goes ahead. The doctor prints a requisition (no prices) and can cancel an unpaid item with a reason, which writes a reversal charge row. The cashier's **Orders due** lists every cash visit with unpaid items, any day; **Collect** takes payment for the ticked items in one receipt that lists them. Billing roles see the same list read-only as **Unpaid orders**. The **OPD bill** page shows every charge, reversal and receipt of a visit and what is due, and prints.
- **Backend.** New `opd` feature `orders` ([backend/src/modules/opd/features/orders/](../../backend/src/modules/opd/features/orders/)); billing gains order charges, reversals, `collectCharges` and the visit statement, exported from `billing/index.js`.
- **Database.** Migrations `20261216101729_opd_orders` (tables `clinical_order`, `clinical_order_item`, enum values `OPD_ORDER_ITEM` and `REVERSAL`, the one-active-item-per-service index) and `20261216140000_opd_orders_rules` (CHECKs, audit, grants, guards in HIS11 and HIS12; the charge, charge-exception, receipt and allocation guards replaced). The first migration's timestamp is older than slice 4's last one because it was applied to `his_dev` before it could be renamed; the replay order is still valid and `db:check` passes. Rules in [database.md](../database.md).
- **Shared.** [contracts/orders.js](../../shared/src/contracts/orders.js) (request schemas; the response shapes in its header comment), permissions `opd.order.place` (doctor) and `opd.order.read` (doctor, OPD nurse), problem codes `order_exists`, `order_paid`, `item_cancelled`, `not_orderable`.
- **Frontend.** The Orders panel on the consultation page, an Orders card on the visit page, Orders due and the Collect orders dialog on the cashier page, the receipt listing its items, the OPD bill page, Unpaid orders in the billing menu, and the requisition and bill print slips.
- **Seeds.** Orderable services (Pathology, Radiology, procedures) priced on the cash list and panels, one free and one unpriced; demo visits covering orders due, part paid, fully paid, panel, cancelled, free and unpriced items.
- **User guide.** Doctor, cashier, billing executive, billing head and OPD nurse guides, and the README.

## Decisions

O1–O11 as in the spec, with these differences:

- An unpaid item can also be cancelled after the visit is finished (the spec did not restrict it): a doctor can correct a mistake before the patient pays.
- An order's charge date is the hospital date the order was placed, not the visit's date.
- The visit's consultation-fee view ignores order charges, so the fee and orders never mix.
- Reading a visit's orders and its bill writes an access row; the dues list, a work list, does not.

## Final checks

Each run once on the final code: backend 2165 tests (two test files fixed after the run and re-run on their own: a receipt-lines expectation and the trigger list in `db-guarantees`), shared 477, frontend 999, lint, build, `db:check`.

## Hospital decisions this slice defaults

1. The OPD bill is a statement; receipts are the numbered money documents. Whether OPD needs a separate numbered bill or GST invoice is open.
2. Orders need the allergy list reviewed in the visit.
3. Only the visit's doctor orders, during the consultation.
4. An unpaid item is cancelled by the doctor with a reason; a paid one needs a refund (slice 6).
5. The patient may pay for some items and not others; unpaid items stay listed with no time limit.
6. Doctors do not see prices.
7. Priority does not change payment in OPD.
8. The same test twice in one visit is refused; duplicates across visits are not checked yet.

## Still open

- Unpaid orders from an earlier day cannot be seeded (the database stamps dates with its own clock); they appear in the demo after a day passes.
- Sample collection, results and closing requisitions at a scan desk (Phase 3 and later); paper requisitions entered on the doctor's behalf.
- Refunds of paid items, discounts and day close (slice 6).
