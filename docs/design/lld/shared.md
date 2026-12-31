# LLD: shared (the package both sides import)

Checked against commit `de10916` on 2026-12-24. File lists and counts were read from `shared/src`; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) section 5. Deep reference: [architecture.md](../../architecture.md).

## 1. Purpose

`@his/shared` (`shared/`) is the one package both the backend and the frontend import. It holds what must be identical on both sides: the request and answer contracts, the permission registry, the problem codes, hospital dates, money, the printed-number rules, and the **rules modules** (pure functions that the server decides with and the screens preview with). It has one dependency, `zod`. Nothing in it reads the clock, the database or the network; a rule that needs "today" or "now" takes it as an argument, so every rule is tested with fixed dates.

`shared/package.json` exports `.` (the `index.js` below) and `./*` (any file under `src/`, for example `@his/shared/problems` or `@his/shared/contracts/opd`).

`shared/src/index.js` re-exports `dates`, `permissions`, `problems`, `uhid` and `verhoeff`.

## 2. Contracts (`shared/src/contracts/`)

A contract is a set of strict zod schemas. "Strict" means an unknown key is an error: a request that carries a `price`, `status`, `uhid` or `createdBy` that the route does not accept is refused, not ignored. This is how the rule "clinical and front-office writes never accept a price" is enforced at the edge. Error messages never repeat the typed value, so a password, code or patient detail does not travel back into a log or screen. The same schema is used by the API (`validate` in `platform/http`) and by the screens (form checks), so a rule is written once.

`contracts/common.js` holds the shared building blocks: `collapse`, `blankAsNull`, `orNull`, `requiredText`, `textOrNull`, `optionalText`, `noteText` (at least 3 characters), a `HIDDEN` check that refuses control and text-direction characters, `OTHER_NEEDS_NOTE`, `uuid` (lower-cased), `emptyRequest`, `rowVersion`, `searchText`, `staffNameQuery` and `listCursor`.

| Contract file | Module it serves |
|---|---|
| `auth.js`, `admin.js`, `approvals.js`, `alerts.js`, `census.js` | platform (login, admin API, approvals inbox, alerts, jobs screen) |
| `patients.js`, `patient-merge.js` | patients |
| `billing.js`, `billing-deposits.js`, `billing-controls.js`, `packages.js`, `insurance.js`, `discharge.js` (inpatient bill) | billing |
| `opd.js`, `clinical.js`, `orders.js`, `prescriptions.js`, `outcome.js`, `appointments.js` | opd |
| `emergency.js` | emergency |
| `inpatient.js`, `inpatient-setup.js`, `ward-care.js`, `medication.js`, `handover-diet.js`, `ot.js`, `icu.js`, `discharge.js`, `stay-ends.js`, `reviews.js` | inpatient |
| `lab.js`, `radiology.js`, `masters.js` (shared by lab, radiology and pharmacy master changes) | lab, radiology |
| `pharmacy.js`, `stores.js` | pharmacy |
| `records.js` | records |
| `hr.js`, `workforce.js`, `hr-lifecycle.js` | hr |
| `facilities.js`, `facilities-compliance.js` | facilities |
| `incidents.js`, `feedback.js`, `complaints.js`, `patient-feedback.js` | quality (the last is the patient page's) |
| `mis.js` | mis |

Every contract file has a test beside it that throws hostile values (unknown keys, over-long text, hidden characters, negative or fractional money) at the schemas.

## 3. Permission registry (`shared/src/permissions.js`)

`PERMISSIONS` is a frozen object of `code -> plain-words description`; there are 279 codes, named `<module>.<area>.<action>` (for example `opd.visit.create`, `pharmacy.dispense`). `PERMISSION_CODES` and `isPermission(code)` read from it. A route may declare only a code in this list (`requirePermission` refuses an unknown code when the route is defined), and a code removed from the registry grants nothing when permissions are loaded. Two more exports restrict codes by unit kind: `UNIT_KIND_RESTRICTED_PERMISSIONS` and `unitKindAllows(code, unitKind)` (for example a ward-care grant only for ward units, an ICU permission only for ICU units).

Hospital-wide versus unit grants are not in the registry: a grant is `{ all, units }` in the role grant, and the route says `hospitalWide: true` where the data is not scoped to a unit (see [platform.md](platform.md), section 3).

## 4. Problem codes (`shared/src/problems.js`)

`PROBLEM` is a frozen object of stable codes (425 at this commit), each with a one-line comment giving its HTTP status and meaning. Every API error is RFC 9457 `application/problem+json` carrying one of these codes; screens branch on the code, never on the title. Two sets help the client: `RETRYABLE` (`try_again`, `service_unavailable`, `network_error`: a read may be repeated) and `REFRESHABLE` (`auth_required`, `token_expired`: refresh once and retry). Each module file lists the codes its code raises. The words for a code are in each frontend feature's `words.js`.

## 5. Dates and money

**`dates.js`.** "Today", "midnight" and "day end" always mean the hospital's time zone (`HOSPITAL_TIME_ZONE`, Asia/Kolkata), never the server's or UTC. Date-only values travel as `YYYY-MM-DD` strings, never as JavaScript `Date`. Exports: `hospitalDate`, `startOfHospitalDay`, `isDateOnly`, `addDays`, `addMonths`, `addYears`, `daysBetween`, `ageOn`, `birthDateFromAge`, `financialYearLabel` (April to March; the four digits receipt numbers carry, for example `2627`), `visitDayState`. In SQL the matching function is `hospital_today()`. Timestamps are stored in UTC (the backend `assertUtcSessions` refuses any other session time zone).

**`money.js`.** Money is integer paise everywhere: `BIGINT` in SQL, a safe-integer number named `...Paise` in JSON, never a float. Rupees exist only as typed text and formatted text. Exports: `MAX_TARIFF_PAISE` (1,000,000,000), `isPaise`, `rupeesToPaise`, `formatPaise`, `formatPaisePlain`.

**`uhid.js` and `verhoeff.js`.** A UHID is 10 random digits plus one Verhoeff check digit, shown as `4821 9937 010`. Random so a number reveals nothing about patient volumes; digits only so it can be read out; the check digit catches any single-digit typo and any swap of two neighbouring digits. Exports `makeUhid(randomInt)`, `isValidUhid`, `parseUhid`, `normaliseUhid`, `formatUhid`.

## 6. Rules modules

Each file is pure and tested beside itself (`*.test.js`). Both the API (which decides) and the screens (which preview with the same words) import them.

| File | What it holds | Built in |
|---|---|---|
| `patient-rules.js`, `patient-merge-rules.js` | registration rules needing "today" or more than one field; merge rules (what moves, what clashes) | [0002](../../decisions/0002-patient-registration.md), [0019](../../decisions/0019-patient-merge.md) |
| `vitals.js`, `prescription-rules.js`, `appointment-rules.js` | age-scoped vitals ranges and BMI; the prescription lists and the three safety checks; appointment slots and refusals | [0007](../../decisions/0007-vitals-allergies-and-consultation.md), [0009](../../decisions/0009-e-prescription.md), [0022](../../decisions/0022-appointments.md) |
| `lab-rules.js`, `radiology-rules.js`, `masters-rules.js` | lab states and critical values; radiology states, booking transitions (`BOOKING_TRANSITIONS`); the masters merge and change rules | [0015](../../decisions/0015-laboratory.md), [0016](../../decisions/0016-radiology.md), [0017](../../decisions/0017-masters.md) |
| `pharmacy-rules.js`, `stores-rules.js`, `approval-limit-rules.js` | stock and dispensing; units and packs, reorder, usual use, earliest-expiry picking, order, indent, issue, count and adjustment state machines; generic approval-limit checks | [0011](../../decisions/0011-opd-dispensing.md), [0033](../../decisions/0033-pharmacy-stores.md), [0032](../../decisions/0032-billing-controls.md) |
| `billing-limits.js`, `billing-control-rules.js`, `package-rules.js`, `insurance-rules.js`, `discharge-rules.js` | billing limits, approval limits by role, concessions, not-billed lists, packages, insurance case states, planned discharge and the inpatient bill | [0031](../../decisions/0031-billing-insurance.md), [0032](../../decisions/0032-billing-controls.md), [0028](../../decisions/0028-discharge.md) |
| `emergency-rules.js` | triage scale (provisional), unknown-patient name, board state and wait | [0018](../../decisions/0018-emergency.md) |
| `inpatient-rules.js`, `setup-rules.js`, `census-rules.js` | bed state machine (`BED_TRANSITIONS`), deposits, day of stay; bed setup and room classes; the midnight census and the **job catalogue** (`JOB_CATALOGUE`) | [0020](../../decisions/0020-admission-beds.md), [0021](../../decisions/0021-worker-census.md) |
| `ews-rules.js`, `medication-rules.js`, `shifts.js`, `handover-rules.js`, `diet-rules.js`, `ot-rules.js`, `icu-rules.js` | early-warning score; medication checks; the three nursing shifts; handover state; diet and meal cut-offs; OT booking transitions; ICU scores | [0023](../../decisions/0023-ward-care.md) to [0027](../../decisions/0027-icu.md) |
| `stay-end-rules.js`, `records-rules.js` | LAMA, referral out, absconded, death and their reviews; chart statuses, completeness, ICD-10 coding ranges | [0029](../../decisions/0029-stay-ends.md), [0030](../../decisions/0030-medical-records.md) |
| `roster-rules.js`, `attendance-rules.js`, `training-rules.js`, `exit-rules.js` | roster, leave and swap transitions; punch matching; training sessions; staff exit and access-end instant | [0034](../../decisions/0034-roster-attendance-leave.md), [0035](../../decisions/0035-training-renewals-exit.md) |
| `facilities-rules.js`, `facilities-compliance-rules.js` | maintenance request states (`REQUEST_TRANSITIONS`), priority limits; cleaning round states, waste, licences | [0036](../../decisions/0036-maintenance-biomedical.md), [0037](../../decisions/0037-housekeeping-waste-licences.md) |
| `incident-rules.js`, `alert-rules.js`, `feedback-rules.js` | incident grading and states; alert levels and timing; feedback and complaint states | [0038](../../decisions/0038-incidents-alerts.md), [0039](../../decisions/0039-feedback-complaints.md) |
| `mis-rules.js`, `red-flag-rules.js`, `kpi-rules.js` | the daily-number catalogue and digest timing; the red-flag catalogue; the 42-KPI catalogue and the monthly pack's arithmetic | [0040](../../decisions/0040-red-flags-digest.md), [0041](../../decisions/0041-monthly-mis.md) |

## 7. Design notes

- **One definition, two users.** A rule such as "an unpaid cash lab test may not be collected" is written once in shared and used by the API to refuse and by the screen to warn. The database then has the final say (a trigger), so the three agree by test, not by hope.
- **Catalogues are code.** The job catalogue, the KPI catalogue, the red-flag catalogue and the daily-number catalogue are defined in shared, and the modules that own the data register the matching function (signal, measure, job) at start. The platform refuses to start when a registration has no catalogue entry or the reverse (see [mis.md](mis.md) and [platform.md](platform.md)).
- **Provisional values** (triage scale, vitals ranges, dose rules, KPI definitions) are marked provisional in code and in the open-decisions list until the hospital's clinical staff sign them; see [open-decisions.md](../../handover/open-decisions.md).
