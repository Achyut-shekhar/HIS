# LLD: inpatient (wards and beds, admission, census, ward care, handover and diet, medication, OT, ICU, discharge, stay ends)

Checked against commit `de10916` on 2026-12-24. Route, table, kind, job and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named. This is the largest module, so it is in sections (1 to 10) with one table list and one problem-code list at the end.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) section 7 (admission to discharge, the medication loop). Shared rules: `inpatient-rules.js`, `setup-rules.js`, `census-rules.js`, `ews-rules.js`, `medication-rules.js`, `shifts.js`, `handover-rules.js`, `diet-rules.js`, `ot-rules.js`, `icu-rules.js`, `discharge-rules.js`, `stay-end-rules.js` ([shared.md](shared.md)).

## 0. Purpose, steps, records, boundaries

The inpatient module owns the stay: the ward and bed set-up, the admission and its bed, the nightly census, the chart a ward works from, medicines given on the ward, the operating theatre, the ICU, and how a stay ends. It is mounted at `/api/v1/inpatient`; the OT features (`ot-booking`, `ot-case`, `ot-items`) are mounted at `/api/v1/ot` (`backend/src/modules/inpatient/index.js`).

| Workflows section | Steps | Area here |
|---|---|---|
| Admission, transfer and beds | 1 to 8 | sections 1, 2, 3 |
| Inpatient care | 1 to 10 | sections 4 to 8 |
| Discharge, death, LAMA and referral | Planned discharge 1 to 6 (7, feedback after departure, needs patient SMS: not built), Other ways a stay ends | sections 9, 10 |
| Billing | 3 (deposits), 4 and 6 (interim and final bill) | in [billing.md](billing.md); this module supplies the facts |

Decision records: [0010 visit outcome](../../decisions/0010-visit-outcome.md) (admission requests), [0020 admission, beds, deposits](../../decisions/0020-admission-beds.md), [0021 worker and census](../../decisions/0021-worker-census.md), [0023 ward care](../../decisions/0023-ward-care.md), [0024 medication loop](../../decisions/0024-medication-loop.md), [0025 handover and diet](../../decisions/0025-handover-diet.md), [0026 OT](../../decisions/0026-ot.md), [0027 ICU](../../decisions/0027-icu.md), [0028 discharge](../../decisions/0028-discharge.md), [0029 stay ends](../../decisions/0029-stay-ends.md).

Design notes common to the module:

- **Scope.** Ward permissions are unit-scoped grants (a nurse of ward A has no access to ward B); a unit outside the caller's scope is a 404, never a 403, so existence is not revealed. Doctors act on an admission through the database function `ipd_doctor_may` (department of the admission, plus a unit branch for an ICU doctor whose unit holds the patient's current bed).
- **The admission is one row** (`admission`) with a status (section 2) and a `version`; every write that changes it takes the row lock and checks the version.
- **Locks.** A write locks the admission, then the bed, then the reservation (`internal/write.js`); starting admissions for one patient is serialised by a named lock `inpatient.patient:<patient id>`; the admission-number counter (`inpatient.admission`) is taken last.
- **Dependencies.** Inpatient imports billing, patients, pharmacy, quality and radiology only through their `index.js`; the midnight census calls billing to post bed-day charges. Opd and emergency call inpatient's `index.js` to open admission requests.

## 1. Wards and beds (Admission, transfer and beds 7 and 8)

Features `setup`, `wards`, `beds`, `operations` and the job in `holds`.

- **Bed setup and room classes** (`setup`): the admission desk proposes wards, beds and room classes (`inpatient.bed_setup`) and the deposit and price rules (`inpatient.money_setup`); the Medical Superintendent approves. Nothing in the setup is edited in place by a runtime role (HIS23 on setup tables, `unit_setup_guard`).
- **Bed board** (`beds`): tiles per ward and bed class with the state; `chooseFor` narrows to beds that may take a given admission. Ward and housekeeping answers carry no money.
- **Bed turnaround**: a bed that is released goes to `VACANT_DIRTY`; housekeeping's cleaning round moves it on ([facilities.md](facilities.md)).
- **Operations board** (`operations`): the bed operations board for the desk and the Medical Superintendent (hospital-wide).
- **Release of lapsed holds** (`holds`): a hold of a bed for an admission expires after four hours; the job `inpatient.expire_holds` (every 5 minutes) records the expiry by the database clock, with the same helper the desk uses, so the board shows the truth without a desk action. Transfer holds have no expiry.

Bed states (`shared/src/inpatient-rules.js`, `BED_TRANSITIONS`, with the ways each move may happen):

```mermaid
stateDiagram-v2
  [*] --> VACANT_CLEAN
  VACANT_CLEAN --> RESERVED: RESERVE
  VACANT_CLEAN --> OCCUPIED: ALLOT
  VACANT_CLEAN --> BLOCKED: BLOCK
  RESERVED --> VACANT_CLEAN: RELEASE or EXPIRE
  RESERVED --> OCCUPIED: ALLOT
  OCCUPIED --> VACANT_DIRTY: STAY_ENDED
  OCCUPIED --> VACANT_CLEAN: STAY_VOIDED
  VACANT_DIRTY --> CLEANING: START_CLEANING
  VACANT_DIRTY --> BLOCKED: BLOCK
  CLEANING --> VACANT_CLEAN: MARK_READY
  CLEANING --> BLOCKED: BLOCK
  BLOCKED --> VACANT_DIRTY: UNBLOCK
```



#### beds

Source: `backend/src/modules/inpatient/features/beds/beds.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/beds/board` | inpatient.bed.read | - | - |
| GET | `/inpatient/beds/to-clean` | inpatient.bed.read | - | - |
| POST | `/inpatient/beds/:id/block` | inpatient.ward.care | - | - |
| POST | `/inpatient/beds/:id/unblock` | inpatient.ward.care | - | - |
| POST | `/inpatient/beds/:id/cleaning/start` | inpatient.housekeeping.work | - | - |
| POST | `/inpatient/beds/:id/cleaning/done` | inpatient.housekeeping.work | - | - |

#### operations

Source: `backend/src/modules/inpatient/features/operations/operations.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/operations/board` | inpatient.operations.read (hospital-wide) | - | - |

#### setup

Source: `backend/src/modules/inpatient/features/setup/setup.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/setup/wards` | any of: inpatient.bed_setup.propose \| inpatient.bed_setup.approve \| inpatient.bed.read | - | - |
| POST | `/inpatient/setup/bed-proposals` | inpatient.bed_setup.propose (hospital-wide) | - | `inpatient.bed_setup` |
| GET | `/inpatient/setup/money` | any of: inpatient.money_setup.propose \| inpatient.money_setup.approve | - | - |
| POST | `/inpatient/setup/money-proposals` | inpatient.money_setup.propose (hospital-wide) | - | `inpatient.money_setup` |

#### wards

Source: `backend/src/modules/inpatient/features/wards/wards.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/wards/:unitId/census` | inpatient.ward.care | - | - |


## 2. Admission, transfer and deposits (Admission, transfer and beds 1 to 6; Billing 3)

Features `admission-requests`, `admissions`, `transfers`, `deposit-waivers`.

- **Admission request** (from an OPD outcome or an emergency disposition `ADMIT`): the admission desk sees the requests and records the outcome on the current process (`REQUESTED`, `ADMITTED`, `ADMITTED_EXTERNALLY`, `CANCELLED`; the patient may be sent elsewhere).
- **Start admission** (`POST /admissions`): creates the `admission` (IP number from the series `inpatient.admission`) and an inpatient encounter (`encounter_type` `IPD`), with the **payer** (Cash or a panel with its reference, see [billing.md](billing.md)). Then the estimate (`recordEstimate`), the consent (`recordConsent`, voidable), a bed reservation, **allot a bed** (undoable before the patient arrives), the **wristband** print and **receive in the ward**.
- **Deposits** are taken in billing (receipt of kind DEPOSIT). The minimum-deposit rule is checked before the patient is received; a shortfall of a cash admission may be waived through `inpatient.deposit_waiver` (admission desk proposes, a higher approver decides).
- **Transfer**: a doctor of the admission's department requests a transfer, a bed is held, and the receiving ward receives; the old bed goes to be cleaned.

Admission status (`admission.status`, enumeration `admission_status`; transitions read from the database guard):

```mermaid
stateDiagram-v2
  [*] --> STARTED
  ALLOTTED --> CANCELLED
  ALLOTTED --> IN_WARD
  ALLOTTED --> STARTED
  IN_WARD --> ENDED
  STARTED --> ALLOTTED
  STARTED --> CANCELLED
  CANCELLED --> [*]
  ENDED --> [*]
```


The status continues `IN_WARD` to `ENDED` (by discharge, LAMA, death, referral or absconding, sections 9 and 10).

Admission request and transfer:

```mermaid
stateDiagram-v2
  [*] --> REQUESTED
  ADMITTED --> REQUESTED
  REQUESTED --> ADMITTED
  REQUESTED --> ADMITTED_EXTERNALLY
  REQUESTED --> CANCELLED
  ADMITTED_EXTERNALLY --> [*]
  CANCELLED --> [*]
```


```mermaid
stateDiagram-v2
  [*] --> REQUESTED
  BED_HELD --> CANCELLED
  BED_HELD --> DONE
  BED_HELD --> REQUESTED
  REQUESTED --> BED_HELD
  REQUESTED --> CANCELLED
  CANCELLED --> [*]
  DONE --> [*]
```



#### admission-requests

Source: `backend/src/modules/inpatient/features/admission-requests/admission-requests.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admission-requests` | inpatient.admission_request.read (hospital-wide) | - | - |
| GET | `/inpatient/admission-requests/:id` | inpatient.admission_request.read (hospital-wide) | - | - |
| POST | `/inpatient/admission-requests/:id/admitted` | inpatient.admission_request.handle (hospital-wide) | - | - |
| POST | `/inpatient/admission-requests/:id/cancel` | inpatient.admission_request.handle (hospital-wide) | - | - |

#### admissions

Source: `backend/src/modules/inpatient/features/admissions/admissions.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/inpatient/admissions/search` | inpatient.admission.read | - | - |
| POST | `/inpatient/admissions` | inpatient.admission.manage (hospital-wide) | - | `inpatient.admission_start` |
| GET | `/inpatient/admissions/:id` | inpatient.admission.read | - | - |
| POST | `/inpatient/admissions/:id/estimates` | inpatient.admission.manage (hospital-wide) | - | `inpatient.admission_estimate` |
| POST | `/inpatient/admissions/:id/consents` | inpatient.admission.manage (hospital-wide) | - | `inpatient.admission_consent` |
| POST | `/inpatient/admissions/:id/consents/:consentId/void` | inpatient.admission.manage (hospital-wide) | - | - |
| POST | `/inpatient/admissions/:id/reservations` | inpatient.admission.manage (hospital-wide) | - | `inpatient.bed_reserve` |
| POST | `/inpatient/reservations/:id/release` | inpatient.admission.manage (hospital-wide) | - | - |
| POST | `/inpatient/admissions/:id/allotment` | inpatient.admission.manage (hospital-wide) | - | `inpatient.bed_allot` |
| POST | `/inpatient/admissions/:id/allotment/undo` | inpatient.admission.manage (hospital-wide) | - | - |
| POST | `/inpatient/admissions/:id/cancel` | inpatient.admission.manage (hospital-wide) | - | - |
| POST | `/inpatient/admissions/:id/wristband-prints` | any of: inpatient.admission.manage \| inpatient.ward.care | - | `inpatient.wristband_print` |
| POST | `/inpatient/admissions/:id/receive` | inpatient.ward.care | - | `inpatient.admission_receive` |

#### deposit-waivers

Source: `backend/src/modules/inpatient/features/deposit-waivers/deposit-waivers.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/inpatient/admissions/:id/deposit-waivers` | inpatient.deposit_waiver.propose (hospital-wide) | - | `inpatient.deposit_waiver_propose` |

#### transfers

Source: `backend/src/modules/inpatient/features/transfers/transfers.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/inpatient/transfers/search` | any of: inpatient.admission.manage \| inpatient.ward.care \| inpatient.transfer.request | - | - |
| POST | `/inpatient/admissions/:id/transfers` | inpatient.transfer.request (hospital-wide) | - | `inpatient.transfer_request` |
| POST | `/inpatient/transfers/:id/hold` | inpatient.admission.manage (hospital-wide) | - | - |
| POST | `/inpatient/transfers/:id/release` | inpatient.admission.manage (hospital-wide) | - | - |
| POST | `/inpatient/transfers/:id/receive` | inpatient.ward.care | - | - |
| POST | `/inpatient/transfers/:id/cancel` | any of: inpatient.transfer.request \| inpatient.admission.manage | - | - |


## 3. Midnight census (the daily cycle: Midnight)

Feature `census` (engine, job, measures, screens).

- The job `inpatient.midnight_census` (00:05) takes the bed census for yesterday: one `census_run` for the date (status `RUNNING`, `SUCCEEDED`, `FAILED`; trigger `SCHEDULER`, `SWEEPER` or `PERSON`), a `census_line` for every occupied bed with the bed-day charge posted through billing, unit and device counts, all in one transaction. A re-run for a date already counted is refused unless a person starts it on purpose (`rerunCensus`); a later census that replaces a bed-day is shown, and billing refuses to charge a replaced bed-day.
- The run takes an advisory lock for the date (`census:<date>`) so two processes cannot count at once; a `RUNNING` run whose heartbeat is old can be taken up again by a person (**Run again**, which needs recent authentication and a reason). Counts from the census feed the digest's numbers (`ipd.beds_occupied`, `ipd.beds_in_service`) ([mis.md](mis.md)).

```mermaid
stateDiagram-v2
  [*] --> RUNNING
  FAILED --> RUNNING
  RUNNING --> FAILED
  RUNNING --> RUNNING
  RUNNING --> SUCCEEDED
  SUCCEEDED --> [*]
```



#### census

Source: `backend/src/modules/inpatient/features/census/census.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/census` | inpatient.census.read (hospital-wide) | - | - |
| GET | `/inpatient/census/:date` | inpatient.census.read (hospital-wide) | - | - |
| POST | `/inpatient/census/:date/rerun` | inpatient.census.rerun (hospital-wide) | yes | `inpatient.census_rerun` |


## 4. Ward care (Inpatient care 1 and 2)

Features `rounds`, `ward-rounds`, `nursing`, `ip-orders`, and the chart summary in `ward-rounds`.

- **The chart** has five tabs for each admission. The first note and every order need the allergy list reviewed on the admission (`reviewAllergies`).
- **Round notes** are signed in one step and amended only by their author (every version kept: `ip_round_note`, `ip_round_note_version`). **Ward rounds** (`GET /rounds`) lists who has not been seen today, per department (HOD) or hospital (MS).
- **Nursing**: nursing assessment, observations with the early-warning score (`ews-rules.js`, a scale in dated versions), "needs review" and "not seen today", intake and output, risk reassessments (fall, pressure), all with entered-in-error corrections.
- **Inpatient orders** (`ip-orders`): lab and imaging orders for an admission; no prices in or out (billing prices them); progress per item.


#### ip-orders

Source: `backend/src/modules/inpatient/features/ip-orders/ip-orders.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/orders` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/orders` | inpatient.order.place | - | `inpatient.place_orders` |
| POST | `/inpatient/order-items/:id/cancel` | inpatient.order.place | - | - |

#### nursing

Source: `backend/src/modules/inpatient/features/nursing/nursing.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/observations` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/observations` | inpatient.observation.record | - | `inpatient.observation` |
| POST | `/inpatient/observations/:id/entered-in-error` | inpatient.observation.record | - | - |
| POST | `/inpatient/observations/:id/review` | inpatient.ews.review | - | - |
| GET | `/inpatient/admissions/:id/fluids` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/fluids` | inpatient.observation.record | - | `inpatient.fluid_entry` |
| POST | `/inpatient/fluid-entries/:id/entered-in-error` | inpatient.observation.record | - | - |
| GET | `/inpatient/admissions/:id/risks` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/risks` | inpatient.observation.record | - | `inpatient.risk_assessment` |
| POST | `/inpatient/risk-assessments/:id/entered-in-error` | inpatient.observation.record | - | - |

#### rounds

Source: `backend/src/modules/inpatient/features/rounds/rounds.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/rounds` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/rounds` | inpatient.round.write | - | `inpatient.round_note` |
| POST | `/inpatient/round-notes/:id/amend` | inpatient.round.write | - | - |
| POST | `/inpatient/admissions/:id/allergy-review` | any of: inpatient.round.write \| inpatient.order.place | - | `inpatient.allergy_review` |

#### ward-rounds

Source: `backend/src/modules/inpatient/features/ward-rounds/ward-rounds.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/rounds` | inpatient.rounds.oversee | - | - |
| GET | `/inpatient/admissions/:id/chart` | requireChartRead() | - | - |


## 5. Handover and diet (Inpatient care 6 and 7)

Features `handover`, `diet`.

- **Handover** per ward or ICU unit and shift (`MORNING` 08:00 to 14:00, `EVENING` 14:00 to 20:00, `NIGHT` 20:00 to 08:00, `shifts.js`; a night shift belongs to the date it starts): an SBAR note per patient in a bed (only Situation required) with facts frozen at hand-over (early-warning score, missed doses, diet); a handover moves `DRAFT`, `SUBMITTED`, `ACCEPTED`, `CLOSED`; the outgoing nurse **submits**, the incoming nurse **accepts**, addenda can follow, and oversight (the nursing superintendent) sees which units have not handed over.
- **Diet**: a diet order per admission with meals and cut-offs, the kitchen list, the kitchen's acknowledgement ("seen"), nil by mouth.

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> SUBMITTED
  DRAFT --> CLOSED
  SUBMITTED --> ACCEPTED
  SUBMITTED --> CLOSED
  CLOSED --> [*]
  ACCEPTED --> [*]
```



#### diet

Source: `backend/src/modules/inpatient/features/diet/diet.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/diet` | any of: inpatient.diet.order \| inpatient.chart.read \| records.chart.read | - | - |
| POST | `/inpatient/admissions/:id/diet-orders` | inpatient.diet.order | - | `inpatient.diet_order` |
| GET | `/inpatient/diet-orders` | inpatient.diet.order (hospital-wide) | - | - |
| GET | `/inpatient/kitchen-list` | inpatient.kitchen.list (hospital-wide) | - | - |
| POST | `/inpatient/kitchen-list/seen` | inpatient.kitchen.list (hospital-wide) | - | `inpatient.kitchen_seen` |

#### handover

Source: `backend/src/modules/inpatient/features/handover/handover.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/wards/:unitId/handover` | any of: inpatient.handover.write \| inpatient.handover.oversee | - | - |
| PUT | `/inpatient/wards/:unitId/handover/notes/:admissionId` | inpatient.handover.write | - | - |
| POST | `/inpatient/wards/:unitId/handover/submit` | inpatient.handover.write | - | `inpatient.handover_submit` |
| POST | `/inpatient/handovers/:id/accept` | inpatient.handover.write | - | - |
| POST | `/inpatient/handover-notes/:id/addenda` | any of: inpatient.handover.write \| inpatient.handover.oversee | - | `inpatient.handover_addendum` |
| POST | `/inpatient/wards/:unitId/handover/close` | inpatient.handover.oversee | - | `inpatient.handover_close` |
| GET | `/inpatient/handovers` | inpatient.handover.oversee | - | - |
| GET | `/inpatient/handovers/:id` | any of: inpatient.handover.write \| inpatient.handover.oversee | - | - |
| GET | `/inpatient/admissions/:id/handover-notes` | requireChartRead() | - | - |


## 6. Medication loop (Inpatient care 3 to 5; Pharmacy 7 and 9)

Features `medication`, `medication-returns` here; the pharmacist's side is in [pharmacy.md](pharmacy.md) (feature `medication-orders` and `ward-dispensing`).

- A doctor's medicine order for an admitted patient runs the allergy, duplicate, dose and interaction checks with override reasons and is frozen on save; **Change** and **Stop** make a new order or end it.
- The pharmacist **verifies** or rejects. A **high-alert** medicine (for example potassium chloride, morphine) asks a **second pharmacist** to check it: the order waits as `AWAITING_SECOND_CHECK` and the second pharmacist approves through the approval kind `pharmacy.high_alert_check` (the database guard records the second checker and refuses the first verifier).
- The nurse **gives** and charts each dose (`GIVEN`, `HELD`, `REFUSED`, `MISSED`); missed doses are counted and show on the handover; the ward nurse **returns** unused medicines (`medication-returns`).

Order status (`ip_med_order.status`; transitions read from the guard `ip_med_order_guard`, HIS28):

```mermaid
stateDiagram-v2
    [*] --> PENDING_VERIFY
    PENDING_VERIFY --> VERIFIED : pharmacist verifies
    PENDING_VERIFY --> AWAITING_SECOND_CHECK : high alert medicine
    AWAITING_SECOND_CHECK --> VERIFIED : second pharmacist approves
    PENDING_VERIFY --> REJECTED : pharmacist rejects
    AWAITING_SECOND_CHECK --> REJECTED : second check refused
    PENDING_VERIFY --> STOPPED : doctor stops
    AWAITING_SECOND_CHECK --> STOPPED : doctor stops
    VERIFIED --> STOPPED : doctor stops
    REJECTED --> [*]
    STOPPED --> [*]
```


#### medication-returns

Source: `backend/src/modules/inpatient/features/medication-returns/medication-returns.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/inpatient/admissions/:id/medication-returns` | inpatient.medication.administer | - | `inpatient.medication_return` |

#### medication

Source: `backend/src/modules/inpatient/features/medication/medication.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/medications` | requireChartRead() | - | - |
| GET | `/inpatient/medication-times` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/medication-orders/check` | inpatient.medication.order | - | - |
| POST | `/inpatient/admissions/:id/medication-orders` | inpatient.medication.order | - | `inpatient.place_medication_order` |
| POST | `/inpatient/medication-orders/:id/stop` | inpatient.medication.order | - | - |
| POST | `/inpatient/medication-orders/:id/change` | inpatient.medication.order | - | `inpatient.change_medication_order` |
| POST | `/inpatient/medication-orders/:id/administrations` | inpatient.medication.administer | - | `inpatient.administer_medication` |
| POST | `/inpatient/medication-administrations/:id/entered-in-error` | inpatient.medication.administer | - | - |
| GET | `/inpatient/wards/:unitId/medicines-due` | inpatient.ward.care | - | - |
| GET | `/inpatient/wards/:unitId/missed-doses` | inpatient.ward.care | - | - |


## 7. Operating theatre (Inpatient care 8 and 9)

Features `ot-booking`, `ot-case`, `ot-items`, mounted at `/api/v1/ot`.

- **Booking** (`ot-booking`): a doctor of the admission's department books an operation in a theatre slot (theatres `OT-1`, `OT-2`); the database refuses overlapping bookings on one theatre (an exclusion constraint), so racing requests give one winner. The booking is **Confirmed** only when the pre-anaesthetic check (`ot_pac`) and the procedure consent are both on file, and goes back to **Booked** if either is voided.
- **The OT day** (`ot-case`): check-in with the wristband, the checklist by phase (`SIGN_IN`, `TIME_OUT`, `SIGN_OUT`), times, anaesthesia record (signed, addenda), operation note (signed, addenda), closing the case; a closed case is locked.
- **Items** (`ot-items`): OT store items and implants used, each a line of the case (cancelled by reversal), the implant register.

```mermaid
stateDiagram-v2
  [*] --> BOOKED
  BOOKED --> CONFIRMED
  BOOKED --> CANCELLED
  CONFIRMED --> BOOKED
  CONFIRMED --> IN_PROGRESS
  CONFIRMED --> CANCELLED
  IN_PROGRESS --> CLOSED
  CANCELLED --> [*]
  CLOSED --> [*]
```


A case is `IN_PROGRESS` or `CLOSED`. Guard code HIS30.


#### ot-booking

Source: `backend/src/modules/inpatient/features/ot-booking/ot-booking.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/ot/theatres` | any of: ot.schedule.read \| ot.booking.write \| ot.pac.record \| ot.case.run; ot.booking.write (hospital-wide) | - | - |
| GET | `/ot/schedule` | ot.schedule.read | - | - |
| GET | `/ot/free-slots` | ot.booking.write (hospital-wide) | - | - |
| GET | `/ot/pac-queue` | ot.pac.record (hospital-wide) | - | - |
| GET | `/ot/admissions/:id/ot` | requireChartRead() | - | - |
| GET | `/ot/admissions/:id/ot-options` | ot.booking.write (hospital-wide) | - | - |
| POST | `/ot/implant-items/search` | ot.booking.write (hospital-wide) | - | - |
| POST | `/ot/admissions/:id/ot-bookings` | ot.booking.write (hospital-wide) | - | `inpatient.ot_booking` |
| GET | `/ot/bookings/:id` | any of: ot.schedule.read \| records.chart.read | - | - |
| POST | `/ot/bookings/:id/reschedule` | ot.booking.write (hospital-wide) | - | - |
| POST | `/ot/bookings/:id/cancel` | any of: ot.booking.write \| ot.case.run; ot.booking.write (hospital-wide) | - | - |
| POST | `/ot/bookings/:id/pac` | ot.pac.record (hospital-wide) | - | `inpatient.ot_pac` |
| POST | `/ot/bookings/:id/consents` | ot.booking.write (hospital-wide) | - | `inpatient.ot_consent` |
| POST | `/ot/bookings/:id/consents/:consentId/void` | ot.booking.write (hospital-wide) | - | - |

#### ot-case

Source: `backend/src/modules/inpatient/features/ot-case/ot-case.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/ot/day` | ot.case.run | - | - |
| POST | `/ot/bookings/:id/check-in` | ot.case.run | - | `inpatient.ot_check_in` |
| GET | `/ot/cases/:id` | any of: ot.schedule.read \| records.chart.read | - | - |
| PUT | `/ot/cases/:id/times` | ot.case.run | - | - |
| POST | `/ot/cases/:id/checklist` | any of: ot.case.run \| ot.booking.write \| ot.pac.record | - | - |
| PUT | `/ot/cases/:id/anaesthesia-record` | any of: ot.pac.record \| ot.booking.write | - | - |
| POST | `/ot/cases/:id/anaesthesia-record/sign` | any of: ot.pac.record \| ot.booking.write | - | - |
| POST | `/ot/cases/:id/anaesthesia-record/addenda` | any of: ot.pac.record \| ot.booking.write | - | `inpatient.ot_anaesthesia_addendum` |
| PUT | `/ot/cases/:id/operation-note` | ot.operation_note.write (hospital-wide) | - | - |
| POST | `/ot/cases/:id/operation-note/sign` | ot.operation_note.write (hospital-wide) | - | - |
| POST | `/ot/cases/:id/operation-note/addenda` | ot.operation_note.write (hospital-wide) | - | `inpatient.ot_note_addendum` |
| POST | `/ot/cases/:id/close` | ot.case.run | - | `inpatient.ot_close` |

#### ot-items

Source: `backend/src/modules/inpatient/features/ot-items/ot-items.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ot/store-items/search` | ot.case.run | - | - |
| POST | `/ot/cases/:id/items` | ot.case.run | - | `inpatient.ot_item_use` |
| POST | `/ot/cases/:id/items/:itemUseId/cancel` | ot.case.run | - | - |
| POST | `/ot/implants/search` | any of: ot.schedule.read \| pharmacy.register.read | - | - |


## 8. ICU (Inpatient care 10)

Features `icu-chart`, `icu-board`, `devices`, `device-days`.

- The **ICU doctor** role is given per ICU unit (`user_role_icu_doctor_unit`, HIS31). The hourly **ICU chart** (flowsheet entries with MAP and GCS computed by `icu-rules.js`, entered-in-error corrections), **devices** (ventilator, central line, urinary catheter episodes), the **ICU board** (one ICU unit at a time) and the report **Device days and ICU occupancy** (numbers only, no patient data; the census stores device counts).


#### device-days

Source: `backend/src/modules/inpatient/features/device-days/device-days.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/device-days` | inpatient.device_days.read | - | - |
| GET | `/inpatient/device-days/csv` | inpatient.device_days.read | - | - |

#### devices

Source: `backend/src/modules/inpatient/features/devices/devices.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/devices` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/devices` | inpatient.device.record | - | `inpatient.device` |
| POST | `/inpatient/devices/:id/remove` | inpatient.device.record | - | - |
| POST | `/inpatient/devices/:id/entered-in-error` | inpatient.device.record | - | - |

#### icu-board

Source: `backend/src/modules/inpatient/features/icu-board/icu-board.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/icu/board` | inpatient.icu.board.read | - | - |

#### icu-chart

Source: `backend/src/modules/inpatient/features/icu-chart/icu-chart.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/inpatient/admissions/:id/icu` | requireChartRead() | - | - |
| POST | `/inpatient/admissions/:id/icu-entries` | inpatient.icu.chart.record | - | `inpatient.icu_entry` |
| POST | `/inpatient/icu-entries/:id/entered-in-error` | inpatient.icu.chart.record | - | - |


## 9. Planned discharge (Discharge 1 to 6)

Feature `discharge`.

- **Advice** (`adviseDischarge`): a doctor of the admission advises discharge on an expected date; it can be changed or withdrawn (advice rows are `LIVE`, `WITHDRAWN` or `REPLACED`). The **discharge summary** is a versioned, signed document with suggestions pulled from the chart (`summarySuggestions`; amendments are new versions).
- **Clearances**: nursing and pharmacy clearances (`CLEARANCE_KINDS`), undoable until the gate pass. **Readiness** is worked out from facts (open orders, unreturned medicines, unpaid bill); each reason is a code with plain words (`readinessReasonText`).
- **Final bill or insurer approval** and **settlement** are billing's ([billing.md](billing.md)): the final bill reads the account facts (`discharge.billing-facts.js`); a discharge credit needs `billing.discharge_credit` approval; for an insured stay the final approval of the case.
- **Gate pass**: issued when the bill is settled and clearances are in; printed; **departure** is recorded (`recordDeparture`), which ends the stay (kind `DISCHARGED`), releases the bed to be cleaned (step 6) and makes the ended stay appear in medical records ([records.md](records.md)). The nurse of the unit of the open stay issues the departure only with a valid gate pass whose bill is current (`ip_departure_may`). The **Discharges board** lists those in progress. Guard HIS32 (discharge, bill and gate pass tables).


#### discharge

Source: `backend/src/modules/inpatient/features/discharge/departure.routes.js`, `backend/src/modules/inpatient/features/discharge/discharge.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/inpatient/admissions/:id/gate-pass` | inpatient.gate_pass.issue | - | `inpatient.gate_pass` |
| GET | `/inpatient/gate-passes/:id/print` | any of: inpatient.gate_pass.issue \| inpatient.discharge.read | - | - |
| POST | `/inpatient/admissions/:id/departure` | inpatient.departure.record | - | - |
| GET | `/inpatient/discharges` | inpatient.discharge.read | - | - |
| GET | `/inpatient/admissions/:id/discharge` | any of: inpatient.discharge.read \| records.chart.read | - | - |
| POST | `/inpatient/admissions/:id/discharge-advice` | inpatient.discharge.advise | - | `inpatient.discharge.advice` |
| POST | `/inpatient/discharge-advice/:id/change` | inpatient.discharge.advise | - | - |
| POST | `/inpatient/discharge-advice/:id/withdraw` | inpatient.discharge.advise | - | - |
| POST | `/inpatient/admissions/:id/discharge-summary` | inpatient.discharge.summary.write | - | `inpatient.discharge.summary` |
| GET | `/inpatient/admissions/:id/discharge-summary/suggestions` | inpatient.discharge.summary.write | - | - |
| POST | `/inpatient/admissions/:id/discharge-summary/amend` | inpatient.discharge.summary.write | - | `inpatient.discharge.summary.amend` |
| PUT | `/inpatient/discharge-summary-versions/:id` | inpatient.discharge.summary.write | - | - |
| POST | `/inpatient/discharge-summary-versions/:id/sign` | inpatient.discharge.summary.sign | - | - |
| GET | `/inpatient/discharge-summary-versions/:id` | any of: inpatient.discharge.read \| records.chart.read | - | - |
| GET | `/inpatient/discharge-summary-versions/:id/print` | any of: inpatient.discharge.read \| records.chart.read | - | - |
| POST | `/inpatient/admissions/:id/discharge-clearances/nursing` | inpatient.discharge.clearance.nursing | - | `inpatient.discharge.clearance.nursing` |
| POST | `/inpatient/admissions/:id/discharge-clearances/pharmacy` | inpatient.discharge.clearance.pharmacy | - | `inpatient.discharge.clearance.pharmacy` |
| POST | `/inpatient/discharge-clearances/:id/undo` | any of: inpatient.discharge.clearance.nursing \| inpatient.discharge.clearance.pharmacy | - | - |


## 10. Other ways a stay ends (Other ways a stay ends)

Feature `stay-ends`.

- **LAMA**, **referral out**, **absconding** (acknowledged later), **withdraw** an end that was recorded by mistake, **Patient left** (departure), and **death**: the death certificate (signed, amendable, printed), relatives informed, body handed over (`ip_body_handover`), registrar report (`ip_death_registration`). Voiding a recorded death is a two-person step (`inpatient.death_void`, with re-authentication).
- Each end opens a **review case** in quality (death, LAMA, referral reviews, [quality.md](quality.md)) within 7 days, and the stay's record goes to medical records. The stay-ends list is the **Other ways a stay ends** screen. Guard HIS33.


#### stay-ends

Source: `backend/src/modules/inpatient/features/stay-ends/death.routes.js`, `backend/src/modules/inpatient/features/stay-ends/stay-ends.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/inpatient/admissions/:id/death` | inpatient.death.record | - | `inpatient.end.death` |
| GET | `/inpatient/end-records/:id/certificate/print` | any of: inpatient.death.certify \| inpatient.stay_end.read | - | - |
| POST | `/inpatient/end-records/:id/death-void` | inpatient.death.void.propose | - | `inpatient.end.death_void` |
| GET | `/inpatient/stay-end-staff` | any of: inpatient.lama.record \| inpatient.body.release \| inpatient.abscond.record | - | - |
| GET | `/inpatient/stay-ends` | inpatient.stay_end.read | - | - |
| GET | `/inpatient/admissions/:id/end-record` | any of: inpatient.discharge.read \| inpatient.stay_end.read | - | - |
| GET | `/inpatient/end-records/:id` | any of: inpatient.discharge.read \| inpatient.stay_end.read | - | - |
| POST | `/inpatient/admissions/:id/lama` | inpatient.lama.record | - | `inpatient.end.lama` |
| POST | `/inpatient/admissions/:id/referral-out` | inpatient.referral_out.record | - | `inpatient.end.referral` |
| POST | `/inpatient/admissions/:id/absconding` | inpatient.abscond.record | - | `inpatient.end.abscond` |
| POST | `/inpatient/end-records/:id/withdraw` | any of: inpatient.lama.record \| inpatient.referral_out.record | - | - |
| POST | `/inpatient/end-records/:id/departure` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/inpatient/end-records/:id/ms-acknowledge` | inpatient.abscond.acknowledge | - | - |
| GET | `/inpatient/end-records/:id/lama-form/print` | any of: inpatient.lama.record \| inpatient.stay_end.read | - | - |
| GET | `/inpatient/end-records/:id/referral-letter/print` | any of: inpatient.referral_out.record \| inpatient.stay_end.read | - | - |


## 11. Tables


Schema file `backend/prisma/schema/inpatient.prisma`; ER diagram: [er/inpatient.md](../er/inpatient.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `admission_request` | FK: patient_id→patient, source_encounter_id→encounter, department_id→department, consultant_staff_id→staff +1; state: ward_type (inpatient_ward_type), status (inpatient_admission_status); cols: diagnosis_text, note, requested_at, handled_at | full | triggers: `admission_request_guard` (HIS16/HIS23), `deceased_patient_refuse` (HIS33); 6 CHECKs (`admission_request_version_nonneg`, `admission_request_diagnosis_given`, `admission_request_diagnosis_text_clean`, …) | SELECT, INSERT, UPDATE(4 columns) |
| `bed_class` | FK: service_id→billable_service; cols: name, active, approval_request_id | full | triggers: `bed_class_guard` (HIS23), `bed_class_service_event_write`; 1 CHECK (`bed_class_shape`) | SELECT, INSERT, UPDATE(4 columns); his_report SELECT |
| `deposit_rule` | FK: bed_class_id→bed_class; cols: minimum_paise, low_balance_paise, status, approval_request_id | full | triggers: `deposit_rule_guard` (HIS23); 3 CHECKs (`deposit_rule_shape`, `deposit_rule_approved_has_request`, `deposit_rule_low_below_minimum`) | SELECT, INSERT, UPDATE(5 columns); his_report SELECT |
| `bed` | FK: unit_id→unit, bed_class_id→bed_class; state: state (bed_state); cols: code, state_since, blocked_reason, change_via | full | triggers: `bed_guard` (HIS23), `bed_consistent` (HIS23), `bed_active_event_write`; 5 CHECKs (`bed_code_shape`, `bed_version_nonneg`, `bed_blocked_reason_shape`, …) | SELECT, INSERT, UPDATE(10 columns) |
| `bed_state_event` | FK: bed_id→bed; state: from_state (bed_state), to_state (bed_state); cols: via, reason, admission_id, transfer_id | full | triggers: `inpatient_frozen_guard` (HIS23); 1 CHECK (`bed_state_event_shape`) | SELECT, INSERT, no UPDATE |
| `admission` | FK: admission_request_id→admission_request, patient_id→patient, encounter_id→encounter, department_id→department +2; state: payer_kind (opd_payer_kind), requested_ward_type (inpatient_ward_type); cols: admission_no, panel_reference, is_emergency, started_at | full | triggers: `admission_consistent` (HIS23), `deceased_patient_refuse` (HIS33), `admission_payer_agrees` (HIS35), `ins_case_open_on_admission` +2; 5 CHECKs (`admission_no_shape`, `admission_version_nonneg`, `admission_panel_reference`, …) | SELECT, INSERT, UPDATE(6 columns) |
| `admission_estimate` | FK: admission_id→admission, price_list_id→price_list; cols: version_no, expected_days, total_paise | full | triggers: `inpatient_frozen_guard` (HIS23), `admission_estimate_guard` (HIS23), `admission_estimate_total` (HIS23); 1 CHECK (`admission_estimate_shape`) | SELECT, INSERT, no UPDATE |
| `admission_estimate_line` | FK: estimate_id→admission_estimate, service_id→billable_service; cols: line_no, kind, quantity, unit_price_paise | full | triggers: `inpatient_frozen_guard` (HIS23), `admission_estimate_line_guard` (HIS23); 1 CHECK (`admission_estimate_line_shape`) | SELECT, INSERT, no UPDATE |
| `admission_consent` | FK: admission_id→admission; cols: kind, form_no, signer_kind, signer_name | full | triggers: `admission_consent_guard` (HIS23), `aa_mrd_closed` (HIS34); 1 CHECK (`admission_consent_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `bed_reservation` | FK: bed_id→bed, admission_id→admission, transfer_id→transfer; cols: reserved_at, expires_at, released_at, release_reason | full | triggers: `bed_consistent` (HIS23), `bed_reservation_guard` (HIS23), `transfer_hold_consistent` (HIS23); 1 CHECK (`bed_reservation_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `bed_stay` | FK: admission_id→admission, bed_id→bed, transfer_id→transfer; cols: bed_class_id, started_at, ended_at, voided_at | full | triggers: `bed_consistent` (HIS23), `admission_consistent` (HIS23), `bed_stay_guard` (HIS23/HIS32); EXCLUDE: `bed_stay_no_overlap`; 1 CHECK (`bed_stay_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `transfer` | FK: admission_id→admission, unit_id→unit; state: requested_ward_type (inpatient_ward_type), status (transfer_status); cols: reason, requested_at, requested_by_id, bed_held_at | full | triggers: `transfer_guard` (HIS23), `transfer_consistent` (HIS23); 1 CHECK (`transfer_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `nursing_assessment` | FK: admission_id→admission; cols: version_no, correction_reason, temperature_tenths, pulse | full | triggers: `inpatient_frozen_guard` (HIS23), `nursing_assessment_guard` (HIS23), `after_death_refuse` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`nursing_assessment_shape`) | SELECT, INSERT, no UPDATE |
| `ip_round_note` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, author_staff_id→staff; cols: first_signed_at | full | triggers: `ip_round_note_has_version` (HIS27), `ip_round_note_guard` (HIS27), `aa_mrd_closed` (HIS34) | SELECT, INSERT, no UPDATE |
| `ip_round_note_version` | FK: note_id→ip_round_note, signed_by_staff_id→staff; cols: version_no, findings, assessment, plan | full | triggers: `ip_round_note_version_guard` (HIS27), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_round_note_version_shape`) | SELECT, INSERT, no UPDATE |
| `wristband_print` | FK: admission_id→admission; cols: kind, reason, printed_at | full | triggers: `inpatient_frozen_guard` (HIS23), `wristband_print_guard` (HIS23); 1 CHECK (`wristband_print_shape`) | SELECT, INSERT, no UPDATE |
| `deposit_waiver` | FK: admission_id→admission, bed_class_id→bed_class; state: status (deposit_waiver_status); cols: amount_paise, reason, minimum_paise | full | triggers: `deposit_waiver_guard` (HIS23); 2 CHECKs (`deposit_waiver_shape`, `deposit_waiver_snapshot`) | SELECT, INSERT, UPDATE(2 columns) |
| `bed_class_service_event` | FK: bed_class_id→bed_class, from_service_id→billable_service, to_service_id→billable_service; cols: at | full | triggers: `inpatient_frozen_guard` (HIS23), `bed_history_event_guard` (HIS23); 1 CHECK (`bed_class_service_event_changed`) | SELECT, INSERT, no UPDATE |
| `bed_active_event` | FK: bed_id→bed; cols: from_active, to_active, at | full | triggers: `inpatient_frozen_guard` (HIS23), `bed_history_event_guard` (HIS23); 1 CHECK (`bed_active_event_changed`) | SELECT, INSERT, no UPDATE |
| `ews_scale_version` | cols: status, effective_from, name, note | full | triggers: `ews_scale_version_guard` (HIS27); 1 CHECK (`ews_scale_version_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `ews_scale_band` | FK: version_id→ews_scale_version; cols: parameter, low, high, points | full | triggers: `ews_scale_band_guard` (HIS27); 1 CHECK (`ews_scale_band_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `ip_observation` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, recorded_by_staff_id→staff +2; cols: observed_at, recorded_at, respiratory_rate, spo2 | full | triggers: `ip_observation_icu_pair` (HIS31), `after_death_refuse` (HIS33), `ip_observation_guard` (HIS27); 4 CHECKs (`ip_observation_ranges`, `ip_observation_score_shape`, `ip_observation_state`, …) | SELECT, INSERT, UPDATE(5 columns) |
| `ip_ews_review` | FK: observation_id→ip_observation, admission_id→admission, reviewed_by_staff_id→staff; cols: reviewed_at, note | full | triggers: `after_death_refuse` (HIS33), `ip_ews_review_guard` (HIS27); 1 CHECK (`ip_ews_review_shape`) | SELECT, INSERT, no UPDATE |
| `ip_fluid_entry` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, recorded_by_staff_id→staff +1; cols: observed_at, recorded_at, direction, route | full | triggers: `after_death_refuse` (HIS33), `ip_fluid_entry_guard` (HIS27); 1 CHECK (`ip_fluid_entry_shape`) | SELECT, INSERT, UPDATE(5 columns) |
| `ip_risk_assessment` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, assessed_by_staff_id→staff +1; cols: kind, level, score, note | full | triggers: `after_death_refuse` (HIS33), `ip_risk_assessment_guard` (HIS27); 1 CHECK (`ip_risk_assessment_shape`) | SELECT, INSERT, UPDATE(5 columns) |
| `ip_med_frequency_time` | cols: time_of_day | full | 2 CHECKs (`ip_med_frequency_time_not_prn`, `ip_med_frequency_time_on_the_minute`) | SELECT, no UPDATE; his_report SELECT |
| `ip_med_order` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, ordered_by_staff_id→staff +9; state: status (ip_med_order_status); cols: ordered_at, high_alert, dose, start_at | full | triggers: `ip_med_order_guard` (HIS28), `ip_med_order_drug_only` (HIS30), `after_death_refuse` (HIS33); 7 CHECKs (`ip_med_order_shape`, `ip_med_order_allergy_reason`, `ip_med_order_dose_reason`, …) | SELECT, INSERT, UPDATE(12 columns) |
| `ip_med_order_interaction` | FK: order_id→ip_med_order, other_order_id→ip_med_order, interaction_id→drug_interaction; cols: override_reason | full | triggers: `ip_med_order_interaction_guard` (HIS28); 1 CHECK (`ip_med_order_interaction_shape`) | SELECT, INSERT, no UPDATE |
| `ip_med_administration` | FK: order_id→ip_med_order, admission_id→admission, encounter_id→encounter, patient_id→patient +3; state: outcome (ip_med_outcome); cols: scheduled_for, administered_at, recorded_at, dose_milli | full | triggers: `ip_med_administration_guard` (HIS28), `after_death_refuse` (HIS33); 2 CHECKs (`ip_med_administration_shape`, `ip_med_administration_outcome`) | SELECT, INSERT, UPDATE(5 columns) |
| `ip_handover` | FK: unit_id→unit, submitted_by_staff_id→staff, accepted_by_staff_id→staff, closed_by_staff_id→staff; cols: shift_date, shift, status, submitted_at | full | triggers: `ip_handover_guard` (HIS29); 1 CHECK (`ip_handover_shape`) | SELECT, INSERT, UPDATE(10 columns) |
| `ip_handover_note` | FK: handover_id→ip_handover, admission_id→admission, patient_id→patient, written_by_staff_id→staff; cols: situation, background, assessment, recommendation | full | triggers: `ip_handover_note_guard` (HIS29); 1 CHECK (`ip_handover_note_shape`) | SELECT, INSERT, UPDATE(13 columns) |
| `ip_handover_addendum` | FK: note_id→ip_handover_note, written_by_staff_id→staff; cols: text, written_at | full | triggers: `ip_handover_addendum_guard` (HIS29), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_handover_addendum_shape`) | SELECT, INSERT, no UPDATE |
| `ip_diet_order` | FK: admission_id→admission, patient_id→patient, ordered_by_staff_id→staff, replaced_by_id→ip_diet_order; cols: diet_type, modifiers, food_preference, food_allergies | full | triggers: `ip_diet_order_guard` (HIS29), `after_death_refuse` (HIS33); 1 CHECK (`ip_diet_order_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `ip_kitchen_ack` | FK: acked_by_staff_id→staff; cols: acked_at, seen_up_to | full | triggers: `ip_kitchen_ack_guard` (HIS29); 1 CHECK (`ip_kitchen_ack_shape`) | SELECT, INSERT, no UPDATE |
| `ip_icu_observation` | FK: id→ip_observation, admission_id→admission, patient_id→patient; cols: observed_at, mean_arterial_pressure, cvp_cmh2o, gcs_eye | full | triggers: `after_death_refuse` (HIS33), `ip_icu_observation_guard` (HIS31); 5 CHECKs (`ip_icu_observation_ranges`, `ip_icu_observation_gcs`, `ip_icu_observation_vent`, …) | SELECT, INSERT, UPDATE(2 columns) |
| `ip_device_episode` | FK: error_by_staff_id→staff, admission_id→admission, patient_id→patient, inserted_by_staff_id→staff +2; cols: kind, detail, side, inserted_at | full | triggers: `after_death_refuse` (HIS33), `ip_device_episode_guard` (HIS31); 2 CHECKs (`ip_device_episode_shape`, `ip_device_episode_state`) | SELECT, INSERT, UPDATE(9 columns) |
| `ip_discharge_advice` | FK: admission_id→admission, patient_id→patient, advised_by_staff_id→staff, withdrawn_by_staff_id→staff; cols: status, advice_at, expected_departure_at, note | full | triggers: `ip_discharge_advice_guard` (HIS32); 1 CHECK (`ip_discharge_advice_shape`) | SELECT, INSERT, UPDATE(7 columns) |
| `ip_discharge_summary_version` | FK: admission_id→admission, patient_id→patient, drafted_by_staff_id→staff, signed_by_staff_id→staff; cols: version_no, status, sections, frozen | full | triggers: `ip_discharge_summary_guard` (HIS32), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_discharge_summary_version_shape`) | SELECT, INSERT, UPDATE(6 columns) |
| `ip_discharge_clearance` | FK: admission_id→admission, patient_id→patient, recorded_by_staff_id→staff, undone_by_staff_id→staff; cols: kind, ticks, recorded_at, undone_at | full | triggers: `ip_discharge_clearance_guard` (HIS32); 1 CHECK (`ip_discharge_clearance_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `ip_gate_pass` | FK: used_by_staff_id→staff, admission_id→admission, patient_id→patient, final_bill_id→ip_bill +1; cols: number, status, issued_at, used_at | full | triggers: `ip_gate_pass_guard` (HIS32); 1 CHECK (`ip_gate_pass_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `admission_end` | FK: admission_id→admission, patient_id→patient, gate_pass_id→ip_gate_pass, recorded_by_staff_id→staff +1; state: kind (admission_end_kind); cols: ended_at | full | triggers: `admission_consistent` (HIS23), `ip_end_record_consistent` (HIS33), `admission_end_guard` (HIS32/HIS33); 1 CHECK (`admission_end_shape`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/census.prisma`; ER diagram: [er/census.md](../er/census.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `census_run` | state: status (census_run_status); cols: census_date, as_of, started_at, heartbeat_at | full | triggers: `census_run_guard` (HIS25); 1 CHECK (`census_run_shape`) | SELECT, INSERT, UPDATE(5 columns) |
| `census_line` | FK: run_id→census_run, admission_id→admission, bed_stay_id→bed_stay, bed_id→bed +5 | full | triggers: `census_line_guard` (HIS25) | SELECT, INSERT, no UPDATE |
| `census_unit_count` | FK: run_id→census_run, unit_id→unit; cols: occupied, vacant_clean, reserved, to_clean | full | triggers: `census_unit_count_guard` (HIS25); 1 CHECK (`census_unit_count_shape`) | SELECT, INSERT, no UPDATE |
| `census_device_count` | FK: run_id→census_run, unit_id→unit; cols: kind, patients | full | triggers: `census_device_count_guard` (HIS31); 1 CHECK (`census_device_count_shape`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/ot.prisma`; ER diagram: [er/ot.md](../er/ot.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `ot_theatre` | FK: unit_id→unit; cols: code, name, active | full | triggers: `ot_theatre_guard` (HIS30); 1 CHECK (`ot_theatre_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `ot_booking` | FK: admission_id→admission, patient_id→patient, procedure_service_id→billable_service, surgeon_staff_id→staff +2; cols: procedure_text, side, assistant_text, planned_anaesthesia | full | triggers: `ot_booking_confirmed_check` (HIS30), `after_death_refuse` (HIS33), `ot_booking_guard` (HIS30); EXCLUDE: `ot_booking_no_overlap`; 1 CHECK (`ot_booking_shape`) | SELECT, INSERT, UPDATE(10 columns) |
| `ot_booking_implant` | FK: booking_id→ot_booking, item_id→drug_item; cols: quantity | full | triggers: `ot_booking_implant_guard` (HIS30); 1 CHECK (`ot_booking_implant_shape`) | SELECT, INSERT, no UPDATE |
| `ot_pac` | FK: booking_id→ot_booking; cols: asa_class, emergency, mallampati, airway_notes | full | triggers: `ot_pac_confirmed_check` (HIS30), `ot_pac_guard` (HIS30); 1 CHECK (`ot_pac_shape`) | SELECT, INSERT, no UPDATE |
| `ot_procedure_consent` | FK: booking_id→ot_booking; cols: form_no, signer_kind, signer_name, signer_relationship | full | triggers: `ot_procedure_consent_confirmed_check` (HIS30), `ot_procedure_consent_guard` (HIS30); 1 CHECK (`ot_procedure_consent_shape`) | SELECT, INSERT, UPDATE(3 columns) |

Schema file `backend/prisma/schema/ot-case.prisma`; ER diagram: [er/ot-case.md](../er/ot-case.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `ot_case` | FK: booking_id→ot_booking, patient_id→patient; cols: in_ot_at, anaesthesia_start_at, incision_at, closure_at | full | triggers: `ot_case_booking_check` (HIS30), `ot_case_charges_complete` (HIS30), `ot_case_guard` (HIS30), `aa_mrd_closed` (HIS34); 2 CHECKs (`ot_case_shape`, `ot_case_times_in_order`) | SELECT, INSERT, UPDATE(12 columns) |
| `ot_checklist_item` | cols: code, phase, position, answers | none (reference data seeded by the migration; the OT committee confirms the wording) | 1 CHECK (`ot_checklist_item_shape`) | SELECT, no UPDATE |
| `ot_checklist_phase` | FK: case_id→ot_case; cols: phase, completed_at | full | triggers: `ot_checklist_phase_complete` (HIS30), `ot_checklist_phase_guard` (HIS30), `aa_mrd_closed` (HIS34); 1 CHECK (`ot_checklist_phase_shape`) | SELECT, INSERT, no UPDATE |
| `ot_checklist_answer` | FK: phase_id→ot_checklist_phase, item_code→ot_checklist_item; cols: answer, reason | full | triggers: `ot_checklist_answer_guard` (HIS30), `aa_mrd_closed` (HIS34); 1 CHECK (`ot_checklist_answer_shape`) | SELECT, INSERT, no UPDATE |
| `ot_anaesthesia_record` | FK: case_id→ot_case; cols: anaesthesia_type, asa_class, airway_device, drugs_and_doses | full | triggers: `ot_anaesthesia_record_guard` (HIS30), `aa_mrd_closed` (HIS34); 1 CHECK (`ot_anaesthesia_record_shape`) | SELECT, INSERT, UPDATE(11 columns) |
| `ot_anaesthesia_addendum` | FK: record_id→ot_anaesthesia_record; cols: text | full | triggers: `ot_anaesthesia_addendum_guard` (HIS30), `aa_mrd_closed` (HIS34); 1 CHECK (`ot_anaesthesia_addendum_shape`) | SELECT, INSERT, no UPDATE |
| `ot_operation_note` | FK: case_id→ot_case, procedure_service_id→billable_service; cols: procedure_text, side, findings, steps | full | triggers: `ot_operation_note_guard` (HIS30), `aa_mrd_closed` (HIS34); 1 CHECK (`ot_operation_note_shape`) | SELECT, INSERT, UPDATE(13 columns) |
| `ot_operation_note_addendum` | FK: note_id→ot_operation_note; cols: text | full | triggers: `ot_operation_note_addendum_guard` (HIS30), `aa_mrd_closed` (HIS34); 1 CHECK (`ot_operation_note_addendum_shape`) | SELECT, INSERT, no UPDATE |
| `ot_item_use` | FK: case_id→ot_case, item_id→drug_item, batch_id→drug_batch; cols: units, serial_no, status, cancel_reason | full | triggers: `ot_item_use_complete` (HIS30), `ot_item_use_guard` (HIS30); 1 CHECK (`ot_item_use_shape`) | SELECT, INSERT, UPDATE(5 columns) |

Schema file `backend/prisma/schema/stay-ends.prisma`; ER diagram: [er/stay-ends.md](../er/stay-ends.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `ip_end_record` | FK: admission_id→admission, patient_id→patient, recorded_by_staff_id→staff, withdrawn_by_staff_id→staff +1; cols: kind, status, event_at, recorded_at | full | triggers: `ip_end_record_consistent` (HIS33), `ip_death_complete` (HIS33), `aa_mrd_closed` (HIS34), `ip_end_record_guard` (HIS33); 1 CHECK (`ip_end_record_shape`) | SELECT, INSERT, UPDATE(10 columns) |
| `ip_lama_detail` | FK: end_record_id→ip_end_record, counselled_by_staff_id→staff, witness_staff_id→staff; cols: counselling_done, risks_explained, reason_category, reason_text | full | triggers: `ip_lama_detail_guard` (HIS33); 1 CHECK (`ip_lama_detail_shape`) | SELECT, INSERT, no UPDATE |
| `ip_referral_detail` | FK: end_record_id→ip_end_record; cols: reason_category, reason_text, receiving_hospital, accepted_by_name | full | triggers: `ip_referral_detail_guard` (HIS33); 1 CHECK (`ip_referral_detail_shape`) | SELECT, INSERT, no UPDATE |
| `ip_abscond_detail` | FK: end_record_id→ip_end_record, acknowledged_by_staff_id→staff; cols: noticed_at, last_seen_at, search_done, ms_informed_at | full | triggers: `ip_abscond_detail_guard` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_abscond_detail_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `ip_death_detail` | FK: end_record_id→ip_end_record, relatives_informed_by_staff_id→staff, body_left_by_staff_id→staff; cols: resuscitation_attempted, resuscitation_note, cause_immediate, cause_immediate_interval | full | triggers: `ip_death_detail_guard` (HIS33), `ip_death_complete` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_death_detail_shape`) | SELECT, INSERT, UPDATE(13 columns) |
| `ip_death_certificate` | FK: end_record_id→ip_end_record, signed_by_staff_id→staff; cols: version_no, cause_immediate, cause_immediate_interval, cause_b | full | triggers: `ip_death_certificate_guard` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_death_certificate_shape`) | SELECT, INSERT, no UPDATE |
| `ip_body_handover` | FK: end_record_id→ip_end_record, handed_by_staff_id→staff, witness_staff_id→staff; cols: handed_to, handed_at, relative_name, relative_relation | full | triggers: `ip_body_handover_guard` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_body_handover_shape`) | SELECT, INSERT, no UPDATE |
| `ip_death_registration` | FK: end_record_id→ip_end_record, recorded_by_staff_id→staff; cols: reported_on, registration_reference, certificate_copy_sent, recorded_at | full | triggers: `ip_death_registration_guard` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_death_registration_shape`) | SELECT, INSERT, no UPDATE |
| `ip_death_void_proposal` | FK: end_record_id→ip_end_record, proposed_by_staff_id→staff; cols: reason | full | triggers: `ip_death_void_proposal_guard` (HIS33), `aa_mrd_closed` (HIS34); 1 CHECK (`ip_death_void_proposal_shape`) | SELECT, INSERT, no UPDATE |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `inpatient_ward_type` | `GENERAL`, `SEMI_PRIVATE`, `PRIVATE`, `ICU`, `HDU` |
| `inpatient_urgency` | `ROUTINE`, `URGENT` |
| `inpatient_admission_status` | `REQUESTED`, `ADMITTED`, `ADMITTED_EXTERNALLY`, `CANCELLED` |
| `admission_status` | `STARTED`, `ALLOTTED`, `IN_WARD`, `CANCELLED`, `ENDED` |
| `bed_state` | `VACANT_CLEAN`, `RESERVED`, `OCCUPIED`, `VACANT_DIRTY`, `CLEANING`, `BLOCKED` |
| `transfer_status` | `REQUESTED`, `BED_HELD`, `DONE`, `CANCELLED` |
| `deposit_waiver_status` | `PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN` |
| `ip_med_order_status` | `PENDING_VERIFY`, `AWAITING_SECOND_CHECK`, `VERIFIED`, `REJECTED`, `STOPPED` |
| `ip_med_outcome` | `GIVEN`, `HELD`, `REFUSED`, `MISSED` |
| `admission_end_kind` | `DISCHARGED`, `LAMA`, `DEATH`, `REFERRED`, `ABSCONDED` |
| `census_run_status` | `RUNNING`, `SUCCEEDED`, `FAILED` |
| `census_trigger` | `SCHEDULER`, `SWEEPER`, `PERSON` |


Status columns that are text with a CHECK rather than an enumeration (for example `ot_booking.status`: `BOOKED`, `CONFIRMED`, `IN_PROGRESS`, `CLOSED`, `CANCELLED`) are named in the sections above.

Guard codes on these tables (read from the migrated database): HIS23 (admission, beds, transfers), HIS25 (census), HIS27 (ward care), HIS28 (medication loop), HIS29 (handover and diet), HIS30 (OT and OT-linked medicine orders), HIS31 (ICU, devices), HIS32 (discharge advice, summary, clearances, gate pass, the end record), HIS33 (the lock of an ended stay: clinical writes refused after the stay ends), HIS34 (the lock of a closed medical record), HIS35 (the admission and its package or payer).

## 12. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `inpatient.deposit_waiver` | Deposit waiver | `inpatient.deposit_waiver.approve` | `inpatient.deposit_waiver.propose` | `inpatient.deposit_waiver` | yes | no | `backend/src/modules/inpatient/features/deposit-waivers/deposit-waiver.kind.js` |
| `inpatient.bed_setup` | Bed setup change | `inpatient.bed_setup.approve` | `inpatient.bed_setup.propose` | `inpatient.bed_setup` | yes | no | `backend/src/modules/inpatient/features/setup/bed-setup.kind.js` |
| `inpatient.money_setup` | Room class and deposit change | `inpatient.money_setup.approve` | `inpatient.money_setup.propose` | `inpatient.money_setup` | yes | no | `backend/src/modules/inpatient/features/setup/money-setup.kind.js` |
| `inpatient.death_void` | Death recorded in error | `inpatient.death.void.approve` | `inpatient.death.void.approve` | `inpatient.death_void` | yes | no | `backend/src/modules/inpatient/features/stay-ends/death.kind.js` |


`apply` in short: `inpatient.bed_setup` and `inpatient.money_setup` write the approved wards, beds, room classes, deposit and price rules; `inpatient.deposit_waiver` waives the deposit shortfall of a cash admission; `inpatient.death_void` voids a recorded death. The pharmacy-registered kind `pharmacy.high_alert_check` acts on `ip_med_order` ([pharmacy.md](pharmacy.md)); billing's kinds act on the inpatient account ([billing.md](billing.md)).

## 13. Jobs, signals and measures

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `inpatient.midnight_census` | Midnight census | `5 0 * * *` (daily 00:05) | DATE (yesterday) | 02:00 on the day after the key | module `/inpatient` |
| `inpatient.expire_holds` | Release lapsed bed holds | `*/5 * * * *` (every 5 min) | TICK | overdue after 30 min without a success | module `/inpatient` |


| Kind | Code |
|---|---|
| daily measure | `ipd.admissions` |
| daily measure | `ipd.admissions_from_opd` |
| daily measure | `ipd.discharges` |
| daily measure | `ipd.deaths` |
| daily measure | `ipd.lama` |
| daily measure | `ipd.beds_occupied` |
| daily measure | `ipd.beds_in_service` |
| monthly measure | `ip.stays_ended` (hospital and per doctor) |
| monthly measure | `ip.stays_ended_death` (hospital and per doctor) |
| monthly measure | `ip.stays_ended_lama` (hospital and per doctor) |
| monthly measure | `ip.stay_days_tenths` (hospital and per doctor) |
| monthly measure | `ip.admissions` (hospital and per doctor) |
| monthly measure | `ip.readmissions_30d` (hospital) |


## 14. Frontend screens

Inpatient screens (the OT screens are under `features/ot`):

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/inpatient/admission-requests` | `AdmissionRequestsPage` | Admission requests | `inpatient.admission_request.read` (hospital-wide) |
| `/inpatient/admission-requests/:requestId` | `AdmissionRequestPage` | (reached from another page) | `inpatient.admission_request.read` (hospital-wide) |
| `/inpatient/admissions` | `AdmissionsPage` | Admissions | `inpatient.admission.manage` (hospital-wide) |
| `/inpatient/admissions/:admissionId/choose-bed` | `ChooseBedForAdmissionPage` | (reached from another page) | `inpatient.admission.manage` (hospital-wide) |
| `/inpatient/transfers` | `TransfersPage` | Transfers | `inpatient.admission.manage` (hospital-wide) |
| `/inpatient/transfers/:transferId/choose-bed` | `ChooseBedForTransferPage` | (reached from another page) | `inpatient.admission.manage` (hospital-wide) |
| `/inpatient/admissions/:admissionId` | `AdmissionPage` | (reached from another page) | `inpatient.admission.read` |
| `/inpatient/inpatients/:admissionId` | `AdmissionPage` | (reached from another page) | `inpatient.admission.read` |
| `/inpatient/ward/admissions/:admissionId` | `AdmissionPage` | (reached from another page) | `inpatient.admission.read` |
| `/inpatient/admissions/:admissionId/chart` | `ChartPage` | (reached from another page) | guard RequireAnyScope |
| `/inpatient/rounds` | `WardRoundsPage` | Ward rounds | `inpatient.rounds.oversee` |
| `/inpatient/inpatients` | `AdmissionsPage` | Inpatients | guard RequireAnyScope |
| `/inpatient/icu` | `IcuBoardPage` | ICU board | `inpatient.icu.board.read` |
| `/inpatient/discharges` | `DischargesPage` | Discharges | `inpatient.discharge.read` |
| `/inpatient/discharges/:admissionId` | `DischargePage` | (reached from another page) | `inpatient.discharge.read` |
| `/inpatient/stay-ends` | `StayEndsPage` | Stay ends | `inpatient.stay_end.read` |
| `/inpatient/device-days` | `DeviceDaysPage` | Device days | `inpatient.device_days.read` |
| `/inpatient/beds` | `BedBoardPage` | Bed board | `inpatient.bed.read` |
| `/inpatient/ward` | `MyWardPage` | My ward | `inpatient.ward.care` |
| `/inpatient/ward/:unitId/handover` | `WardHandoverPage` | (reached from another page) | `inpatient.handover.write` |
| `/inpatient/handovers` | `HandoversPage` | Handovers | `inpatient.handover.oversee` (hospital-wide) |
| `/inpatient/diet` | `DietOrdersPage` | Diet orders | `inpatient.diet.order` (hospital-wide) |
| `/inpatient/diet/:admissionId` | `DietPatientPage` | (reached from another page) | `inpatient.diet.order` (hospital-wide) |
| `/inpatient/kitchen` | `KitchenListPage` | Kitchen list | `inpatient.kitchen.list` (hospital-wide) |
| `/inpatient/cleaning` | `BedsToCleanPage` | Beds to clean | `inpatient.housekeeping.work` |
| `/inpatient/operations` | `OperationsPage` | Bed operations | `inpatient.operations.read` (hospital-wide) |
| `/inpatient/census` | `CensusListPage` | Census | `inpatient.census.read` (hospital-wide) |
| `/inpatient/census/:date` | `CensusDatePage` | (reached from another page) | `inpatient.census.read` (hospital-wide) |
| `/inpatient/bed-setup` | `BedSetupPage` | Bed setup | guard RequireAnyPermission |
| `/inpatient/room-classes` | `MoneySetupPage` | Room classes and deposits | guard RequireAnyPermission |
| `/ot/schedule` | `OtSchedulePage` | OT schedule | `ot.schedule.read` |
| `/ot/bookings/:bookingId` | `BookingPage` | (reached from another page) | `ot.schedule.read` |
| `/ot/cases/:caseId` | `CasePage` | (reached from another page) | `ot.schedule.read` |
| `/ot/today` | `TodaysCasesPage` | Today's cases | `ot.case.run` |
| `/ot/pre-anaesthetic` | `PacQueuePage` | Pre-anaesthetic checks | `ot.pac.record` (hospital-wide) |
| `/ot/pre-anaesthetic/:bookingId` | `PacFormPage` | (reached from another page) | `ot.pac.record` (hospital-wide) |


## 15. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `addendum_window_passed` | 409: addenda are added until 48 hours after the shift ended |
| `admission_live_exists` | 409 { admissionId }: this patient (or this request) already has a live admission |
| `admission_not_in_ward` | 409: the admission is not received in the ward (not yet, cancelled or ended), so it is read-only |
| `admission_not_startable` | 409: the request is not REQUESTED (already handled, cancelled or admitted) |
| `admission_state_changed` | 409: the admission is not in the status this step needs (or its version moved) |
| `advice_already_live` | 409 { adviceId }: the admission has a live discharge advice already |
| `already_ordered_today` | 409 { serviceIds }: this admission already has an uncancelled order of that test today; cancel it first |
| `already_reviewed` | 409: this observation already has a doctor's review |
| `approval_already_decided` | 409 { status, decidedAt, decidedByYou } |
| `bed_class_reason_required` | 422: the bed's class differs from the requested one; give a reason |
| `bed_code_taken` | 409 { codes: [string] }: a bed code is already used (codes are unique hospital-wide) |
| `bed_not_available` | 409: the bed is not vacant and clean, or is held for someone else |
| `bed_not_vacant_for_setup` | 409: a bed's class or active flag changes only while it is vacant or blocked |
| `bed_transition_refused` | 409 { from, to }: the bed cannot go from that state to that one |
| `bill_not_current` | 409: charges were posted after the final bill (or it was superseded): make it again |
| `body_release_mlc` | 409: a medico-legal death: the body goes only to the police |
| `booking_not_confirmed` | 409: only a confirmed booking is checked in (it needs a valid pre-anaesthetic check that says fit, and the procedure consent) |
| `booking_state_changed` | 409: the booking is no longer in the state this step needs (cancelled, started, closed, or its version moved); reload |
| `case_cannot_close` | 409 { missing: [{ code, text }] }: the checklist, both signed records or the times are missing |
| `case_not_in_progress` | 409: the case is closed, so nothing is added or changed |
| `census_date_not_allowed` | 409 { reason: "INVALID" \| "NOT_YET" \| "BEFORE_START" \| "NOT_SWITCHED_ON" } (censusDateAllowed): today, a future date, before the first date, or the |
| `census_running` | 409: a run of that date is in progress; wait for it to finish |
| `certificate_not_signed` | 409: the certificate is printed or amended only once signed |
| `checkin_too_early` | 409 { opensAt }: check-in opens 2 hours before the start |
| `checklist_phase_done` | 409: this phase is completed already and cannot change |
| `checklist_phase_out_of_order` | 409: phases are completed in order; incision needs the time-out and leaving the theatre the sign-out |
| `clearance_blocked` | 409 { reasons: [{ code, text }] }: a device is in place or a return waits for the pharmacy check (CLEARANCE_BLOCK_CODES) |
| `clearance_exists` | 409: this clearance is recorded already |
| `conflict` | - |
| `consent_exists` | 409: the admission already has a live general consent; void it first |
| `consent_missing` | 409: contrast consent is not recorded |
| `consent_required` | 409: a live general consent must be recorded before a bed is allotted |
| `death_void_pending` | 409 { approvalRequestId }: a proposal to void this death waits for the medical superintendent |
| `death_void_too_late` | 409: the body has left the ward; a death can no longer be voided here |
| `deposit_short` | 409 { shortByPaise }: deposits are below the minimum and no waiver is approved |
| `device_already_active` | 409: this admission already has this device in place (one ventilator, one urinary catheter) |
| `device_frozen` | 409: the device is removed or entered in error; only "entered in error" can still change it |
| `device_late_note_required` | 422: recorded more than 48 hours after the insertion; add a note |
| `device_time_invalid` | 422 { reason: "FUTURE" \| "BEFORE_ADMISSION" \| "BEFORE_INSERTION" \| "TOO_OLD" }: the insertion or removal time is not allowed |
| `diet_order_changed` | 409: the diet changed since you opened it; reload and order again |
| `discharge_not_advised` | 409: this step needs a live discharge advice |
| `end_record_exists` | 409 { endRecordId }: the admission already has a live LAMA, death, referral or absconding record (one wins, the other gets this) |
| `end_record_state_changed` | 409: the record is not in the state this step needs (withdrawn, ended, voided) or its version moved; reload |
| `entry_in_error` | 409: the entry is already marked as entered in error (or its version moved) |
| `gate_pass_blocked` | 409 { reasons: [{ code, text }] }: the gate pass cannot be issued yet (GATE_PASS_REASON_CODES) |
| `gate_pass_exists` | 409: a gate pass is issued, so the advice, clearances and settlement no longer change |
| `gate_pass_mismatch` | 409 { reason: GATE_PASS_REFUSALS }: the number is not this admission's valid gate pass |
| `handover_already_closed` | 409: the handover was accepted or closed already, or its version moved; reload |
| `handover_incomplete` | 409 { beds: [{ admissionId, bedCode }] }: every patient in a bed needs a note before the handover is submitted |
| `handover_not_editable` | 409: notes change only while the handover is a draft, and only for the shift in progress or the one before |
| `handover_not_submitted` | 409: only a submitted handover is accepted |
| `handover_too_early` | 409 { opensAt }: a handover is submitted from 60 minutes before the shift ends, accepted from 30 minutes before |
| `icu_chart_not_icu_bed` | 409: the patient's current bed is not in an ICU unit, so there is no hourly ICU chart |
| `insufficient_stock` | 409 { prescriptionLineId, onHand }: not enough unexpired stock; lower the quantity or bounce the line |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `item_cancelled` | 409: the item is cancelled, so nothing can be paid for it (or it is already cancelled) |
| `item_inactive` | 422: an inactive item cannot be prescribed or received |
| `item_not_in_ot_store` | 409: the OT store has no stock of this item |
| `lama_relative_required` | 422 { reason: "UNDER_18" \| "UNABLE_TO_SIGN" }: a relative signs the LAMA form |
| `line_cancelled` | 409: this dispense line was cancelled; nothing can be returned from it |
| `low_balance_not_below_minimum` | 422: the low-balance line must be below the minimum deposit |
| `master_changed` | 409: the change was written against a version that is no longer current; withdraw it and propose again from the new version |
| `medication_reasons_required` | 422 { problems: [{ field, code }] } (orderOverrideProblems): a check needs an override reason |
| `medicine_already_ordered` | 409 { orderId }: the admission already has an active order of this generic; stop it or use Change |
| `no_units_left` | 409: the label's line no longer holds this dose |
| `no_ventilator_episode` | 409: a ventilator mode needs a ventilator recorded as in place (Devices) |
| `non_formulary_not_approved` | 409 { lines: [index] }: the item is not in the formulary and has no approved non-formulary use for this patient (prescription, order) or in the last 3 |
| `not_a_dose_time` | 422: that time is not one of the order's dose slots |
| `not_in_formulary` | 422 { itemIds }: not an active formulary drug |
| `not_in_ward` | 409: the patient is not in a bed of a ward (a diet is ordered for a patient in a bed) |
| `not_your_note` | 403: only the doctor who wrote a round note amends it |
| `note_version_changed` | 409: the note was amended since you opened it; reload |
| `note_version_stale` | 409: another nurse saved this note since you opened it; reload |
| `observation_before_arrival` | 422: taken before the patient reached the ward |
| `observation_in_future` | 422: taken later than now (2 minutes' clock allowance) |
| `observation_too_old` | 422: taken more than 2 hours before it is recorded |
| `order_not_verified` | 409: only a verified, not stopped order is dispensed or charted |
| `order_state_changed` | 409: the order is no longer in the state this step needs (stopped, verified by someone else, or its version moved) |
| `order_too_late` | 409: the lab has collected the sample or radiology has checked the patient in; the item cannot be cancelled |
| `patient_deceased` | 409: the patient has died: no new visit, appointment, admission request, emergency registration or clinical entry |
| `record_signed` | 409: the record is signed and frozen; add an addendum |
| `referral_summary_unsigned` | 409: a referral leaves only with its latest referral summary signed |
| `registrar_report_exists` | 409: the registrar report is recorded already |
| `reprint_reason_required` | 422: a reprint needs a reason |
| `reservation_not_live` | 409: the reservation was released or has expired |
| `review_not_needed` | 409: only a scored observation at Medium or High, not entered in error, is reviewed |
| `same_nurse` | 409: the nurse who handed over or wrote a note of the handover cannot accept it |
| `scan_required` | 422: a given dose needs both scans or a scan override reason |
| `serial_already_used` | 409: this serial number is already recorded for this item |
| `serial_required` | 422: an implant needs its serial number |
| `service_not_accommodation` | 422: a class's room service must be an active ACCOMMODATION service |
| `setup_proposal_pending` | 409: a change to the same ward, bed, class or rule already waits for approval |
| `slot_already_charted` | 409 { administrationId }: this dose already has a record |
| `stay_end_time_invalid` | 422 { reason: "INVALID" \| "FUTURE" \| "BEFORE_ARRIVAL" } (clinicalTimeProblem): the clinical time is not allowed |
| `summary_draft_open` | 409: a draft is open already; save or sign it (an amendment starts from a signed version) |
| `summary_not_signable` | 409 { reasons: [{ code, text }] }: the draft lacks what signing needs (SUMMARY_BLOCK_CODES) |
| `summary_not_signed` | 409: a summary version is printed only once it is signed |
| `summary_signer_only` | 403: only the admission's consultant or the department's head signs |
| `theatre_slot_taken` | 409: the theatre is booked at an overlapping time (the exclusion constraint) |
| `transfer_live_exists` | 409: the admission already has a transfer waiting or with a bed held |
| `transfer_state_changed` | 409: the transfer is not in the status this step needs (or its version moved) |
| `unit_code_taken` | 409: a ward or unit with this code already exists (codes are unique hospital-wide) |
| `waiver_not_allowed` | 409: a waiver is asked for only on a short, cash, non-emergency admission with none pending |
| `witness_same_as_recorder` | 422: the witness is a staff member other than the recorder |
| `wristband_check_required` | 422: confirm the wristband was checked against the patient |
| `wrong_medicine` | 409: the scanned label is not a line of this order; never overridable |
| `wrong_patient` | 409: the scanned wristband or label belongs to another patient; never overridable |
| `wrong_time` | 409 { reason: "EARLY" \| "LATE" \| "TOO_SOON" }: outside the due window (or an SOS dose under its minimum interval); chart again with a timing reason |

