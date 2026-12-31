# LLD: records (medical records department)

Checked against commit `de10916` on 2026-12-24. Route, table, kind and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md). Shared rules: `records-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

The records module keeps the record (the "chart") of every ended inpatient stay: what is missing from it and who owns each gap, the coding of diagnoses and procedures, closing and the lock that closing puts on the stay, the retention class, and releases of copies to patients, relatives, insurers, police and courts.

| Workflows part | Feature |
|---|---|
| Medical records (under Discharge, death, LAMA and referral) | `charts`, `deficiencies`, `retention` |
| Release of copies (Medical records; the control on legal basis) | `releases` |
| Cashless insurance 4 (a pack of documents sent to a payer is logged as a release) | `releases` (`recordInsurerRelease`, called by billing through this module's `index.js`) |

Decision record: [0030 medical records](../../decisions/0030-medical-records.md); the insurer release arrived with [0031](../../decisions/0031-billing-insurance.md). Mounted at `/api/v1/records`.

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `charts` | The work list of ended stays; open one record; the officer records the file received and the paper filed, ticks manual items, may **Accept as missing** with a reason, codes in ICD-10 (principal and secondary diagnoses, external cause for an injury, underlying cause of death) and procedures (from the procedure master), and **closes** within 7 days of the end; a closed record can be reopened only by an approved request | `listCharts`, `getChart`, `receiveFile`, `tickManual`, `acceptMissing`, `saveCoding`, `closeChart`, `proposeReopen` |
| `deficiencies` | **Records to complete**: a work list of what is missing, by owner (a doctor sees the records they must finish) | `listDeficiencies` |
| `retention` | Retention rules by class (`MLC`, `DEATH`, `MINOR`, `GENERAL`), as dated versions proposed by the officer and approved by the medical superintendent; **Due for review**; nothing is ever deleted | `listRules`, `proposeChange` |
| `releases` | A request for copies of ended stays: requester kind, ID proof kind and last 4 characters only, purpose, legal basis (`PATIENT_REQUEST`, `PATIENT_CONSENT`, `LEGAL_HEIR`, `GUARDIAN_OR_REPRESENTATIVE`, `POLICE_REQUISITION`, `COURT_ORDER`, allowed per requester kind); approval; the release is recorded and a slip printed; release numbers from the gap-free series `records.release` | `createRelease`, `searchReleases`, `recordRelease`, `cancelRelease`, `releaseSlip` |

Design notes:

- **Closing locks the stay.** When a chart is closed, the database refuses the clinical writes of that stay (guard HIS34). Billing, reviews and corrected lab and radiology reports stay open and are shown as "Changed after closure". Only the medical superintendent reopens a closed record (approval kind `records.chart_reopen`); the chart then behaves as open until closed again (`closure_no` counts the closures).
- **A release of a medico-legal stay, a police requisition or a court order** is marked as needing the medical superintendent's decision (`needsMs`). Searching for a patient to release to is a POST (the search text is patient data).
- **No access row for work lists**, no patient data in a URL.
- **Dependencies.** Records imports patients (lookup limits) through its `index.js`; billing's insurance step calls records' `recordInsurerRelease`. The list of ended stays is read in SQL from the inpatient tables.

## 3. Routes

Mounted at `/api/v1/records`. Generated from the `*.routes.js` files.


#### charts

Source: `backend/src/modules/records/features/charts/charts.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/records/charts` | records.chart.read | - | - |
| GET | `/records/charts/:admissionId` | records.chart.read | - | - |
| POST | `/records/charts/:admissionId/receive` | records.chart.code | - | - |
| PUT | `/records/charts/:admissionId/manual-items` | records.chart.code | - | - |
| POST | `/records/charts/:admissionId/exceptions` | records.chart.code | - | `records.chart.exception` |
| PUT | `/records/charts/:admissionId/coding` | records.chart.code | - | - |
| POST | `/records/charts/:admissionId/close` | records.chart.close | - | - |
| POST | `/records/charts/:admissionId/reopen` | records.chart.reopen.propose | - | `records.chart.reopen` |
| GET | `/records/icd10-codes` | records.chart.code | - | - |
| GET | `/records/procedure-codes` | records.chart.code | - | - |

#### deficiencies

Source: `backend/src/modules/records/features/deficiencies/deficiencies.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/records/deficiencies` | records.deficiency.read | - | - |

#### releases

Source: `backend/src/modules/records/features/releases/releases.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/records/releases/patients/search` | records.release.request | - | - |
| POST | `/records/releases` | records.release.request | - | `records.release.request` |
| POST | `/records/releases/search` | records.release.read | - | - |
| GET | `/records/releases/:id` | records.release.read | - | - |
| POST | `/records/releases/:id/cancel` | records.release.request | - | - |
| POST | `/records/releases/:id/release` | records.release.record | - | - |
| GET | `/records/releases/:id/slip` | records.release.read | - | - |

#### retention

Source: `backend/src/modules/records/features/retention/retention.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/records/retention-rules` | records.retention.read | - | - |
| POST | `/records/retention-rules/proposals` | records.retention.propose | - | `records.retention.proposal` |


## 4. Tables


Schema file `backend/prisma/schema/records.prisma`; ER diagram: [er/records.md](../er/records.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `mrd_chart` | FK: admission_id→admission, patient_id→patient, file_received_by_staff_id→staff, closed_by_staff_id→staff +1; cols: status, file_received_on, paper_pages_filed, closure_no | full | triggers: `mrd_chart_complete` (HIS34), `mrd_chart_guard` (HIS34), `mrd_chart_reopen_guard` (HIS34); 1 CHECK (`mrd_chart_shape`) | SELECT, INSERT, UPDATE(11 columns) |
| `mrd_chart_event` | FK: chart_id→mrd_chart, by_staff_id→staff; cols: kind, closure_no, at, reason | stamp | triggers: `mrd_chart_event_guard` (HIS34); 1 CHECK (`mrd_chart_event_shape`) | SELECT, INSERT, no UPDATE |
| `mrd_chart_diagnosis` | FK: chart_id→mrd_chart, icd10_code→icd10_code; cols: role, position, superseded_at | full | triggers: `aa_mrd_closed` (HIS34), `mrd_chart_diagnosis_guard` (HIS34); 1 CHECK (`mrd_chart_diagnosis_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `procedure_code` | cols: code, title, system, active | full | 1 CHECK (`procedure_code_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `mrd_chart_procedure` | FK: chart_id→mrd_chart, procedure_code→procedure_code, ot_case_id→ot_case; cols: done_on, position, superseded_at | full | triggers: `aa_mrd_closed` (HIS34), `mrd_chart_procedure_guard` (HIS34); 1 CHECK (`mrd_chart_procedure_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `mrd_chart_exception` | FK: chart_id→mrd_chart, by_staff_id→staff; cols: item_id, reason, at | full | triggers: `aa_mrd_closed` (HIS34), `mrd_chart_exception_guard` (HIS34); 1 CHECK (`mrd_chart_exception_shape`) | SELECT, INSERT, no UPDATE |
| `mrd_retention_rule` | FK: approved_by_staff_id→staff; cols: class, years, minor_until_age, hold | full | triggers: `mrd_retention_rule_guard` (HIS34); 1 CHECK (`mrd_retention_rule_shape`) | SELECT, INSERT, no UPDATE |
| `mrd_chart_reopen_proposal` | FK: chart_id→mrd_chart, proposed_by_staff_id→staff; cols: closure_no, reason | full | triggers: `mrd_chart_reopen_proposal_guard` (HIS34); 1 CHECK (`mrd_chart_reopen_proposal_shape`) | SELECT, INSERT, no UPDATE |
| `mrd_retention_proposal` | FK: proposed_by_staff_id→staff; cols: class, hold, years, minor_until_age | full | triggers: `mrd_retention_proposal_guard` (HIS34); 1 CHECK (`mrd_retention_proposal_shape`) | SELECT, INSERT, no UPDATE |
| `record_release` | FK: patient_id→patient, requested_by_staff_id→staff, decided_by_staff_id→staff, cancelled_by_staff_id→staff +3; cols: number, status, requester_kind, requester_name | full | triggers: `record_release_guard` (HIS34/HIS35); 1 CHECK (`record_release_shape`) | SELECT, INSERT, UPDATE(16 columns) |
| `record_release_item` | FK: release_id→record_release, admission_id→admission; cols: documents | full | triggers: `record_release_item_guard` (HIS34/HIS35); 1 CHECK (`record_release_item_shape`) | SELECT, INSERT, no UPDATE |


Guard codes: HIS34 (record tables: the closure lock and the frozen releases), HIS35 on the release tables (an insurer release needs the case's recorded consent, and a medico-legal stay needs the superintendent's approved release).

## 5. State machines

**Chart** (`mrd_chart.status`, text with a CHECK; a stay with no row yet shows as `NOT_STARTED`):

```mermaid
stateDiagram-v2
    [*] --> OPEN : first work on the record
    OPEN --> CLOSED : officer closes
    CLOSED --> REOPENED : superintendent approves reopening
    REOPENED --> CLOSED : officer closes again
```

**Release** (`record_release.status`; `RELEASED`, `REFUSED` and `CANCELLED` are frozen by the database):

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> APPROVED : approval kind records.release
    APPROVED --> RELEASED : copies handed over
    REQUESTED --> REFUSED : approver refuses
    REQUESTED --> CANCELLED : maker withdraws
    RELEASED --> [*]
    REFUSED --> [*]
    CANCELLED --> [*]
```

An insurer release is written already `RELEASED` by the billing desk so medical records see every copy that left.

## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `records.chart_reopen` | Reopen a medical record | `records.chart.reopen.approve` | `records.chart.reopen.approve` | `records.chart_reopen` | yes | no | `backend/src/modules/records/features/charts/reopen.kind.js` |
| `records.release` | Release of copies | `records.release.approve` | `records.release.read` | `records.release` | yes | no | `backend/src/modules/records/features/releases/release.kind.js` |
| `records.retention_change` | Change a retention rule | `records.retention.approve` | `records.retention.approve` | `records.retention` | yes | no | `backend/src/modules/records/features/retention/retention.kind.js` |


`apply` in short: `records.chart_reopen` sets the chart to `REOPENED` (the closure lock is lifted); `records.release` sets a release to `APPROVED` so copies can be handed over; `records.retention_change` writes a new dated retention rule.

## 7. Jobs, signals and measures

No job, signal or measure of its own.

## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/records/charts` | `ChartsPage` | Charts | `records.chart.read` (hospital-wide) |
| `/records/charts/:admissionId` | `RecordPage` | (reached from another page) | `records.chart.read` (hospital-wide) |
| `/records/to-complete` | `DeficienciesPage` | Records to complete | `records.deficiency.read` |
| `/records/releases` | `ReleasesPage` | Releases | `records.release.read` |
| `/records/retention` | `RetentionPage` | Retention | `records.retention.read` |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `accept_not_needed` | 409: that item is complete or does not apply to this stay |
| `coding_invalid` | 409 { problems: [{ code, text }] } (CODING_PROBLEM_TEXT): the coding breaks a rule (principal, external cause, underlying cause) or a code is unknown  |
| `conflict` | - |
| `record_closed` | 409: the medical record is closed; a clinical write on this stay is refused until it is reopened (HIS34) |
| `record_incomplete` | 409 { blockers: [{ code, text }] }: the record cannot close; items are missing or not accepted |
| `record_not_closed` | 409: only a closed record is reopened |
| `record_reopen_pending` | 409 { approvalRequestId }: a reopening of this record already waits for the medical superintendent |
| `release_basis_missing` | 422 { problems: [{ code, text }] } (releaseBasisProblems): the requester, the legal basis or its evidence does not satisfy the rules |
| `release_id_mismatch` | 422: the ID shown at release does not match the ID proof of the request |
| `release_needs_ms` | 403: a medico-legal stay, a police requisition or a court order is decided by the medical superintendent only |
| `release_not_released` | 409: the release slip is printed once the copies are released |
| `release_state_changed` | 409: the request is not in the state this step needs (decided, cancelled, released) or its version moved; reload |
| `retention_proposal_pending` | 409 { approvalRequestId }: a change to this class already waits for approval |
| `retention_rule_exists` | 409: that class already has a rule with that effective date |

