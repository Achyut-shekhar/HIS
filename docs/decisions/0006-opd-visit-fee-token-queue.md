# 0006 OPD visit, consultation fee, receipt, token and the doctor's queue

Date: 2026-12-16. Status: accepted.

Phase 1, slice 3: the first slice of the OPD journey, and the first built with the lighter process (CLAUDE.md, "How slices are built"). It covers the workflows document's **Front office and OPD steps 3 and 4** ("Choose visit type and pay", "Token and queue") and the fee part of **Billing step 7**.

## What was built

- **The journey.** Front office starts an OPD visit for a registered patient (department, an eligible doctor of that department, New or Follow-up, one of the department's consultation services, Cash or a panel with its reference). The fee is priced from the tariff and posted as a charge in the same transaction. A cash visit with a fee waits for the cashier; the cashier, in their own open session, takes cash, card or UPI, and the receipt and the token are written together. Panel, zero-fee and unpriced visits get their token at once (care is never held for a price). The doctor works their own queue (call in, finish); front office sees every doctor's queue.
- **Backend.** A new `opd` module ([backend/src/modules/opd/](../../backend/src/modules/opd/)) owning `encounter`; billing features `charges`, `cashier-sessions` and `receipts` ([backend/src/modules/billing/features/](../../backend/src/modules/billing/features/)); the gap-free counter engine `nextInSeries` ([series.js](../../backend/src/platform/numbering/series.js)); doctor eligibility moved from billing to [hr/internal/doctors.js](../../backend/src/modules/hr/internal/doctors.js) and exported from `hr/index.js`. Dependencies run one way: `opd` → `billing`, `opd` → `hr`.
- **Database.** Migration [`20261216041500_opd_visit`](../../backend/prisma/migrations/20261216041500_opd_visit/migration.sql) plus the review's fix migration: tables `number_series_counter`, `encounter`, `charge`, `charge_exception`, `cashier_session`, `receipt`, `receipt_allocation`; guards `HIS11` (visit), `HIS12` (money tables), `HIS13` (counters). The rules are in [database.md](../database.md).
- **Shared.** [contracts/opd.js](../../shared/src/contracts/opd.js), billing contract additions, permissions `opd.visit.read`, `opd.visit.create`, `opd.visit.cancel`, `opd.queue.read`, `opd.consult.queue`, `billing.payment.collect`, `billing.charge.read`, and new problem codes.
- **Screens.** New OPD visit, the visit page, Cashier (open session, fees due, collect, close session), the receipt and token slips (printed from the screen, nothing in the address), My queue, OPD queues, Charge exceptions ([frontend/src/features/opd/](../../frontend/src/features/opd/), [frontend/src/features/billing/](../../frontend/src/features/billing/)).
- **Seeds.** Demo: a zero-priced "Free follow-up" and a never-priced "Evening clinic consultation" (to show a charge exception). e2e: a Medicine panel, four consultations, three cash and three panel patients.
- **End-to-end.** [opd-visit.spec.js](../../e2e/tests/opd-visit.spec.js): front office → cashier → doctor → OPD queues, plus a panel visit; passed 3 repeats. Menu journeys updated for the new entries.
- **User guide.** Front office, cashier, doctor, billing executive and billing head guides, and the README's "Who does what".

**Final checks (2026-12-16, once, on the fixed code):** backend 2089 tests, shared 409, frontend 933, all passing; lint, build and `db:check` clean; end-to-end 27 of 27.

## Decisions

The spec's S1–S13 stand as written; in short:

| # | Decision |
|---|---|
| S1 | `opd` owns `encounter` (type OPD for now); the payment endpoint lives in `opd` and calls billing, so there is no module cycle. |
| S2 | Visit type New or Follow-up; the consultation is one of the department's services; a free follow-up is a zero-priced service. |
| S3 | One definition of "may work as a doctor", now in the `hr` module. |
| S4 | Payer Cash or Panel (a non-CASH price list) with a typed reference; a panel table waits for insurance (Phase 2). |
| S5 | The fee is priced at creation and posted in the same transaction; no price writes a charge exception and the visit goes ahead. |
| S6 | The token is issued in the same transaction as the receipt, or as the visit when nothing is due at the counter. |
| S7 | A cashier collects only in their own open session; closing records counted cash and explains any difference. |
| S8 | The server computes the amount; the client's `expectedAmountPaise` is only compared; a charge is paid by one receipt; money rows are insert-only. |
| S9 | Receipt numbers gap-free per financial year (`RC-2627-000001`); visit numbers random. |
| S10 | Gap-free counters as a platform engine. |
| S11 | Visit states Registered → Waiting → In consultation → Completed, and Cancelled; a trigger allows only these moves. |
| S12 | OPD grants hospital-wide until OPD units exist. |
| S13 | The four OPD `patient_id` columns are frozen for merges (read through `merged_into_id`). |

Changed after the review (below): a cashier session takes payments only on the day it was opened; a visit with no receipt can be cancelled while Waiting too; call in and finish work only on today's visits; the doctor's queue no longer needs a hospital-wide grant.

## The independent review

The review found the core money rules sound on the app path (server-computed amount, one payment per charge, own session, gap-free numbering under concurrency, the 1 April changeover, lock order, idempotent retries, no patient data in URLs or logs). It proved eight defects with probe tests; all were fixed:

| # | Defect | Fix |
|---|---|---|
| 1 | A doctor with a unit-scoped doctor role could be booked but could not open their queue. | The queue routes gate on the doctor's own staff id, not a hospital-wide grant. |
| 2 | A cashier session never went stale: one opened days earlier, or in the last financial year, kept taking receipts. | Payments only in a session opened today: 409 `session_stale`, also in the database; the Cashier page warns and asks to close it. |
| 3 | In the database, a cash visit could get a token with no fee row. | A deferred check: every visit has its charge or charge exception at commit. |
| 4 | In the database, a cancelled visit could be receipted. | The receipt guard locks the visit and needs it Registered. |
| 5 | A cancelled visit still showed "Fee due". | Fee status `CANCELLED`. The charge stays until refunds (slice 6) write its reversal; reports must exclude cancelled visits until then. |
| 6 | In the database, the counters could skip a number, and receipt and token numbers were free values. | Numbers must equal their counter; a counter moves only with its receipt or visit; counter changes are fully audited. |
| 7 | In the database, a charge could cite a lower-priority price row. | The guard follows `resolvePrices`' order. |
| 8 | Panel, free and unpriced visits could never be cancelled; a doctor could call in an earlier day's visit by its id. | Cancel with a reason while Registered or Waiting, if no receipt exists; call in and finish only today's visits. |

A reprinted receipt is not marked as a copy (review item 9). That waits for slice 6, with refunds.

Beyond the findings, the fixers also:

- made `charge_guard` and `charge_exception_guard` require the visit's doctor on a charge exactly when the service is doctor-priced (and none otherwise), so the doctor's own price cannot be bypassed;
- made cancelling a paid visit answer 409 `already_paid` (the screen says a refund comes later), and keep a cancelled waiting visit's token (tokens stay gap-free);
- made the Cashier page take "today" from the server's answer before the computer's clock, so a ward PC with a wrong clock cannot keep a false "earlier day" warning.

The fix migration is [`20261216120000_opd_review_fixes`](../../backend/prisma/migrations/20261216120000_opd_review_fixes/migration.sql) (SQL only). Mutation checks: 17 mutants on the first build and 24 on the fixes, all killed (two merge-rule mutants needed a new test first).

## Hospital decisions this slice defaults

1. Follow-up and free follow-up rules: none automated; the hospital sets up services (a zero-priced one for free follow-ups).
2. Receipt numbers gap-free per financial year, `RC-2627-000001`.
3. Tokens per doctor per day, from 1.
4. Front office and cashier are separate roles; one person may hold both.
5. **A cashier session belongs to one day**: a cashier working past midnight closes and reopens. (Robust default from the review; the alternative is sessions that cross midnight but never 1 April.)
6. A visit can be cancelled, with a reason, until a receipt exists or the doctor calls it in. After payment it needs a refund (slice 6).
7. Panel reference: free text, required.
8. OPD grants hospital-wide until OPD units exist.
9. The printed slips carry the name "GEIMS", as the app's header does; confirm the exact name at handover.

## Still open

- Discounts, refunds, cancelling a paid visit, reversing a cancelled visit's charge, day close across cashiers, resolving charge exceptions, a "copy" mark on reprinted receipts: slice 6.
- The transition engine with StatusHistory (the trigger is the backstop for now); OPD units and unit-scoped OPD grants; appointments (Front office 1); SMS tokens (Phase 3).
- **Costs of the day rules.** At the instant the hospital date changes, the app's and the database's clocks can disagree for a moment, so a payment can fail as a 500; a retry gets `session_stale`. A consultation still open at midnight cannot be finished; slice 4 reworks finishing (it will need a signed note) and should decide whether finishing yesterday's open consultation is allowed.
- Until refunds write reversals, reports must exclude the charges of cancelled visits.
