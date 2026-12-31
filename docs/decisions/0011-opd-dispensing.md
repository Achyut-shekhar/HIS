# 0011 OPD dispensing: stock in, dispense, pay, hand over

Date: 2026-12-16. Status: accepted.

Phase 1, slice 8: the workflows document's **Front office and OPD step 10** ("Pharmacy dispensing"), with **Pharmacy 4** (goods receipt), **6** (OPD dispensing and its registers), **8** (bounces) and **10** (near expiry, read only). Simple testing (CLAUDE.md).

## What was built

- **The journey.**
  1. The pharmacist records a **goods receipt**: vendor, invoice, and per batch the expiry, pack size, quantity, MRP and cost.
  2. From a signed prescription, the pharmacist enters each line's quantity (pre-filled from dose × times a day × days) or **bounces** the line with a reason.
  3. **Prepare** picks the earliest-expiring batches, takes the stock down and posts one charge per line.
  4. The cashier collects the whole dispense on one receipt from **Medicines due**.
  5. The pharmacist selects **Hand over**, which writes the H1 and narcotic register rows. **Cancel**, possible only while unpaid, puts the stock back and reverses the charges.
  6. The pharmacist also has lists for stock, near expiry (180 days), bounces, the H1 register and the narcotic register.
- **Backend.** The pharmacy module has new features: `stock` (goods receipts, the ledger engine, near expiry), `dispensing` (prepare, hand over, cancel, bounces) and `registers`. Billing prices a dispense line from its batches; opd refuses cancelling a prescription that has an active dispense.
- **Database.** Migrations:
  - `20261216170000_opd_dispensing`: store, vendor, batch, ledger, balance, dispense, registers, bounces, the `PHARMACY_DISPENSE_LINE` charge source;
  - `20261216171000_opd_dispensing_rules`: guards under the new SQLSTATE `HIS17`;
  - `20261216172000_stock_balance_creator`, `20261216173000_stock_ledger_search_path` and `20261216174000_stock_ledger_balance_update`: fixes the builder's tests caught.

  Stock moves only through the append-only `stock_ledger`; `stock_balance` has `CHECK (on_hand >= 0)`. Rules in [database.md](../database.md).
- **Shared.** [pharmacy-rules.js](../../shared/src/pharmacy-rules.js) (earliest-expiry batch picking, MRP pricing), [contracts/pharmacy.js](../../shared/src/contracts/pharmacy.js).
  - Permissions: `pharmacy.receipt.create`, `pharmacy.stock.read`, `pharmacy.dispense`, `pharmacy.register.read`.
  - Problem codes: `too_close_to_expiry`, `batch_mismatch`, `insufficient_stock`, `already_dispensed`, `payment_due`.
- **Frontend.** A pharmacy area: goods receipt, stock, near expiry, the dispense page and its printable slip, bounces, and both registers. The slip shows the doctor's instructions and each batch's MRP per pack. The cashier page gains **Medicines due** and its **Collect** dialog.
- **Seeds.** The OPD Pharmacy store and demo vendors. One demo goods receipt:
  - metformin has no stock, so its line can be bounced;
  - paracetamol has two batches, so earliest-expiry picking shows;
  - cetirizine is near expiry;
  - cefixime is Schedule H1.

  Five demo dispenses, prepared, paid, handed over, cancelled and bounced.
- **User guide.** Pharmacist, cashier, doctor, README.

## Decisions

D1–D11 as in the spec, with these differences:

- Medicine charges are not on the OPD bill. They are paid and shown on the dispense, so the bill stays the visit's consultation and orders.
- The pharmacy slip has the doctor's instructions and the batch MRP, which the spec left out.

## Final checks

- Backend: 2263 tests. One full run took about 30 minutes because the machine paused for about 29 of them. Three files timed out in it and passed when run again, and the database-guarantee and demo-seed tests were fixed (122 and 17 tests).
- The concurrency test passes: 50 parallel one-unit dispenses of the last 10 units make exactly 10.
- Shared: 557 tests. Frontend: 1148 tests.
- Lint, build and `db:check` pass.

## Hospital decisions this slice defaults

1. Minimum shelf life at receipt 90 days; near-expiry window 180 days.
2. Medicines follow the visit's payer (a panel visit's medicines go to the panel).
3. Price per line is `floor(quantity × MRP per pack / pack size)`: never above MRP; no discount on medicines yet.
4. Cash patients pay before hand-over; the dispense is cancelled if the patient does not pay.
5. One OPD pharmacy store; goods receipts without purchase orders; vendors seeded.
6. The pharmacist does goods receipts (no store keeper role yet).

## Still open

- ~~Purchase orders, rate contracts, vendor management, indents, the main store and transfers (Pharmacy 2, 3, 5).~~ Built in slice 29 ([decision 0033](0033-pharmacy-stores.md)): rate contracts, purchase orders with approval limits, goods receipt against an order, the main store, indents, issue and transfers.
- ~~Returns (9); stock counts and adjustments with approval (10); reorder levels and formulary editing (1).~~ Returns were built in slice 20; stock counts, adjustments with approval, reorder levels and the essential flag in slice 29. Still open: formulary editing beyond the essential flag.
- ~~IPD dispensing (7)~~ (built in slice 20). Still open: medicine discounts; label printers.
