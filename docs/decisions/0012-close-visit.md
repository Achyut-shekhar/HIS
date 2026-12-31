# 0012 Closing the visit: day end, visits left open, close as not seen

Date: 2026-12-16. Status: accepted.

Phase 1, slice 9: the workflows document's **Front office and OPD step 11** ("Close the visit": the visit closes at day end; visits left open are listed the next morning). Reports by SMS link are Phase 3. Simple testing (CLAUDE.md).

## What was built

- **The journey.**
  - Once its hospital day has ended, a visit is **Closed** if it was finished, cancelled or closed as not seen, and **Left open** otherwise.
  - Front office opens **Visits left open**, which lists visits from earlier days still waiting for the fee, waiting to be seen or with the doctor. They select **Close as not seen**, with a reason, for patients who were never seen. A consultation still open shows "Doctor to finish".
  - **OPD queues** points to the list when it is not empty.
  - An earlier day's waiting patient can't be called in and their fee can't be collected (`visit_day_ended`).
- **Backend.** opd: the left-open list (`GET /opd/visits/left-open`), close as not seen (`POST /opd/visits/:id/not-seen`), and `dayState` on every visit the API returns, including the patient's visit list and the doctor's queue.
- **Database.** Migrations:
  - `20261216180000_close_visit_status`: the `NOT_SEEN` status and its columns;
  - `20261216181000_close_visit_rules`: guards (`HIS11`), a CHECK, the fee reversal rule, grants;
  - `20261216182000_close_visit_trigger_when`: limits the new deferred trigger to not-seen visits.

  Rules in [database.md](../database.md).
- **Shared.** `visitDayState` in [dates.js](../../shared/src/dates.js); `notSeenRequest`, `leftOpenQuery`, `VISIT_DAY_STATES` in [contracts/opd.js](../../shared/src/contracts/opd.js); permission `opd.visit.close` (front office); problem code `visit_day_ended`.
- **Frontend.** The **Visits left open** page with the **Close as not seen** dialog, the Closed, Left open and Not seen badges on the visit page and the patient's Visits card, the line on **OPD queues**, and the cashier's words for `visit_day_ended`.
- **User guide.** Front office, cashier, doctor, README.

## Decisions

C1–C6 as in the spec, with these differences:

- **Closure is computed, not stored.** Nothing runs at midnight, so the background worker still waits for a step that needs it.
- **Cancel doesn't reverse its fee charge.** The spec said cancelling reverses an unpaid fee; it doesn't, since slice 3. A cancelled visit keeps its fee `CHARGE` row, while the fee shows as cancelled. Close as not seen does reverse an unpaid fee: the database allows a consultation-fee `REVERSAL` only for a not-seen visit, and refuses to commit a not-seen visit whose unpaid fee isn't reversed. Fixing cancel is queued with slice 10, which needs charges and money to agree for day close.
- **Panel fees are reversed too.** A not-seen panel visit's fee is reversed, so the panel is not billed for it. A paid cash fee keeps its receipt and is refunded in slice 10.
- **The demo seed covers only some of the left-open cases.** The seed runs as the app role, and the database stamps fee and call-in times with its own clock. So it can't create, for yesterday, an unpaid `REGISTERED` visit, a paid visit, or one still with the doctor. It creates two `WAITING` visits from yesterday (cash and panel) and one closed as not seen. Backdating more would need the owner role in the demo seed, which breaks the app-role-only rule, so the gap stays.

## Final checks

- Backend 2307 tests, shared 564, frontend 1163.
- Lint, build and `db:check` pass.
- One `demo-seed.test.js` failure appeared once in a single-worker run ("the demo patients must be seeded first"). It passed on two reruns and in the final full run; the cause was not found.

## Hospital decisions this slice defaults

1. A visit closes at the end of its hospital day (midnight).
2. Front office closes an earlier day's unseen visit as "Not seen", with a reason. An unpaid or panel fee is reversed; a paid fee is refunded in the refund step.
3. An earlier day's waiting patient can't be called in and their fee can't be collected; the patient starts a new visit today.
4. A consultation still open at midnight stays with the doctor to finish.

## Still open

- Cancelling a visit should reverse its fee charge (slice 10).
- Refunds of paid fees for not-seen visits (slice 10, Billing 8).
- Reports by SMS link (Phase 3); the operations board.
