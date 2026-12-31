# LLD: lab (laboratory)

Checked against commit `de10916` on 2026-12-24. Route, table, kind, signal and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) section 7. Shared rules: `lab-rules.js`, `masters-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

The lab module takes a lab order from payment to a released report: sample collection, receipt, result entry, verification, release, critical values, and the lab's test setup.

| Workflows step | Feature |
|---|---|
| Laboratory 1 (order) | placed in OPD, inpatient or emergency orders ([opd.md](opd.md)); this module reads them |
| Laboratory 2 (payment or charge; control: no collection of an unpaid cash test) | rule in `collection` (billing supplies the paid state) |
| Laboratory 3 (sample collection, gap-free sample number, label) | `collection` |
| Laboratory 4 (receive in the lab; reject with reason) | `receiving` |
| Laboratory 5 (run: result entry, flags against the reference range, delta check) | `results` (results are keyed in; no analyser is connected) |
| Laboratory 6 (verify and release; amended report keeps the old version) | `results`, `reports` |
| Laboratory 7 (critical value) | `critical` |
| Test setup (masters) | `masters` |

Decision records: [0015 laboratory](../../decisions/0015-laboratory.md), [0017 masters](../../decisions/0017-masters.md). Mounted at `/api/v1/lab`.

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `collection` | Search the orders waiting for collection; **collect** a sample (refused for an unpaid cash test); the sample number `SM-...` from the gap-free series `lab.sample`; the Code 128 label | `searchCollection`, `collect`, `getLabel` |
| `receiving` | Receive samples in the lab (by number); **reject** with a reason (`CLOTTED`, `HAEMOLYSED`, `MISLABELLED`, `INSUFFICIENT`, `OTHER`) and a recommendation | `receive`, `reject` |
| `results` | The worklist tabs (`to_enter`, `to_verify`, `to_release`, `released`); enter values per parameter (numeric or text) flagged `NORMAL`, `LOW`, `HIGH`, `CRITICAL_LOW`, `CRITICAL_HIGH`, `NO_RANGE`, plus a `DELTA` flag against the patient's earlier result (read through the patient merge); **verify**, **release**, **amend** (each amendment is a new report version) | `saveResult`, `verify`, `release`, `amend`, `searchWorklist`, `getReport` |
| `reports` | What clinicians read for a visit: values (`lab.report.read`) or status words only (`lab.status.read`): the doctor sees `WAITING_FOR_PAYMENT`, `WAITING_FOR_COLLECTION`, `COLLECTED`, `IN_THE_LAB` and so on | `getVisitResults` |
| `critical` | A critical value opens an entry; the technician records who was told and how (`PHONE`, `IN_PERSON`) and the doctor acknowledges; an open entry is **overdue** after 30 minutes (`CRITICAL_ESCALATION_MINUTES`); the alert `lab.critical_value` is raised to the ordering doctor and escalated by the alert engine ([platform.md](platform.md), section 13) and settled when the entry closes | `communicate`, `acknowledge`, `searchCritical`, `raiseCriticalAlert` |
| `masters` | The lab test setup (parameters, containers, reference ranges by age and sex, delta rules), each change proposed by one person and approved by a pathologist or the medical superintendent (kind in section 6). Range sets are `PROVISIONAL` until approved | `searchTests`, `getTest`, setup service |

Design notes:

- **Prices never come from the lab.** A lab test is a billable service; billing prices it when it is ordered.
- **Released results are not edited.** A correction is an amendment: a new `lab_report_version`, the old one kept.
- **Dependencies.** Lab imports no other module's code at this commit (checked by searching for `#modules/` imports outside tests and seeds); it reads the order tables in its own SQL and raises alerts through the platform engine. Radiology imports lab (the shared critical-value oversight).

## 3. Routes

Mounted at `/api/v1/lab`. Generated from the `*.routes.js` files.


#### collection

Source: `backend/src/modules/lab/features/collection/collection.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/lab/collection/search` | lab.sample.collect (hospital-wide) | - | - |
| POST | `/lab/visits/:encounterId/collect` | lab.sample.collect (hospital-wide) | - | `lab.collect` |
| GET | `/lab/samples/:id/label` | lab.sample.collect (hospital-wide) | - | - |

#### critical

Source: `backend/src/modules/lab/features/critical/critical.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/lab/critical/search` | any of: lab.critical.record \| lab.critical.oversee (hospital-wide) | - | - |
| POST | `/lab/critical/:id/communication` | lab.critical.record (hospital-wide) | - | `lab.critical_communication` |
| POST | `/lab/critical/:id/acknowledge` | lab.report.read | - | - |

#### masters

Source: `backend/src/modules/lab/features/masters/setup.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/lab/masters/tests/search` | lab.master.read (hospital-wide) | - | - |
| GET | `/lab/masters/tests/:serviceId` | lab.master.read (hospital-wide) | - | - |
| POST | `/lab/masters/changes/check` | lab.master.propose (hospital-wide); lab.master.read (hospital-wide) | - | - |
| POST | `/lab/masters/changes` | lab.master.propose (hospital-wide); lab.master.read (hospital-wide) | - | `lab.test_setup_change` |

#### receiving

Source: `backend/src/modules/lab/features/receiving/receiving.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/lab/samples/receive` | lab.sample.receive (hospital-wide) | - | - |
| POST | `/lab/samples/:id/reject` | lab.sample.receive (hospital-wide) | - | `lab.reject` |

#### reports

Source: `backend/src/modules/lab/features/reports/reports.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/lab/visits/:encounterId/results` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/lab/tests/:orderItemId/report` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |

#### results

Source: `backend/src/modules/lab/features/results/results.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/lab/worklist/search` | lab.worklist.read (hospital-wide) | - | - |
| GET | `/lab/tests/:orderItemId` | lab.worklist.read (hospital-wide) | - | - |
| PUT | `/lab/tests/:orderItemId/result` | lab.result.enter (hospital-wide) | - | - |
| POST | `/lab/tests/:orderItemId/verify` | lab.result.verify (hospital-wide) | - | - |
| POST | `/lab/tests/:orderItemId/release` | lab.report.release (hospital-wide) | - | `lab.release` |
| POST | `/lab/tests/:orderItemId/amend` | lab.report.amend (hospital-wide) | - | `lab.amend` |


## 4. Tables


Schema file `backend/prisma/schema/lab.prisma`; ER diagram: [er/lab.md](../er/lab.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `lab_test_definition` | FK: service_id→billable_service; cols: needs_pathologist | full | triggers: `lab_test_definition_guard` (HIS18/HIS20) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `lab_test_parameter` | FK: definition_id→lab_test_definition; state: kind (lab_parameter_kind); cols: code, name, unit, decimals | full | triggers: `lab_test_parameter_guard` (HIS18); 5 CHECKs (`lab_parameter_code_shape`, `lab_parameter_name_clean`, `lab_parameter_unit_clean`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `lab_range_set` | FK: definition_id→lab_test_definition; state: status (lab_range_set_status); cols: effective_from, note, approval_request_id | full | triggers: `lab_range_set_guard` (HIS18), `master_set_approval_guard` (HIS20); 3 CHECKs (`lab_range_set_version`, `lab_range_set_note_clean`, `lab_range_set_approved_has_request`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `lab_parameter_rule` | FK: set_id→lab_range_set, parameter_id→lab_test_parameter; state: delta_kind (lab_delta_kind); cols: critical_low, critical_high, delta_threshold, delta_window_days | full | triggers: `lab_parameter_rule_guard` (HIS18); 2 CHECKs (`lab_rule_critical`, `lab_rule_delta`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `lab_range` | FK: set_id→lab_range_set, parameter_id→lab_test_parameter; cols: age_min_days, age_max_days, low, high | full | triggers: `lab_range_guard` (HIS18); 2 CHECKs (`lab_range_age`, `lab_range_limits`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `lab_sample` | FK: encounter_id→encounter, patient_id→patient, recollect_of_id→lab_sample; state: status (lab_sample_status); cols: sample_no, patient_age_days, patient_sex, collected_at | full | triggers: `lab_sample_guard` (HIS18), `lab_sample_has_items` (HIS18); 6 CHECKs (`lab_sample_note_clean`, `lab_sample_no_shape`, `lab_sample_version`, …) | SELECT, INSERT, UPDATE(15 columns) |
| `lab_sample_item` | FK: sample_id→lab_sample, order_item_id→clinical_order_item | full | triggers: `lab_sample_item_guard` (HIS18) | SELECT, INSERT, no UPDATE |
| `lab_result` | FK: order_item_id→clinical_order_item, encounter_id→encounter, patient_id→patient, sample_id→lab_sample +1; state: status (lab_result_status); cols: report_version, entered_by_id, entered_at, verified_by_id | full | triggers: `lab_result_guard` (HIS18), `lab_result_report_matches` (HIS18); 2 CHECKs (`lab_result_versions`, `lab_result_state_shape`) | SELECT, INSERT, UPDATE(9 columns) |
| `lab_result_value` | FK: result_id→lab_result, parameter_id→lab_test_parameter; cols: value_text, value_num, delta, previous_value | full | triggers: `lab_result_value_guard` (HIS18); 2 CHECKs (`lab_result_value_text`, `lab_result_value_previous`) | SELECT, INSERT, UPDATE(8 columns) |
| `lab_report_version` | FK: result_id→lab_result, range_set_id→lab_range_set; cols: version_no, reason, entered_by_id, verified_by_id | full | triggers: `lab_report_version_guard` (HIS18), `lab_report_complete` (HIS18); 2 CHECKs (`lab_report_version_reason`, `lab_report_version_no`) | SELECT, INSERT, no UPDATE |
| `lab_report_value` | FK: report_id→lab_report_version, parameter_id→lab_test_parameter; cols: value_text, value_num, delta, previous_value | full | triggers: `lab_report_value_guard` (HIS18); 2 CHECKs (`lab_report_value_text`, `lab_report_value_previous`) | SELECT, INSERT, no UPDATE |
| `lab_critical_entry` | FK: result_id→lab_result, patient_id→patient; cols: encounter_id, ordering_doctor_staff_id, verified_by_id, parameter_code | full | triggers: `lab_critical_entry_guard` (HIS18); 3 CHECKs (`lab_critical_flag`, `lab_critical_value_text`, `lab_critical_closure_shape`) | SELECT, INSERT, UPDATE(8 columns) |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `lab_container` | `EDTA`, `FLUORIDE`, `PLAIN`, `URINE` |
| `lab_parameter_kind` | `NUMERIC`, `TEXT` |
| `lab_range_set_status` | `PROVISIONAL`, `APPROVED` |
| `lab_range_sex` | `ANY`, `MALE`, `FEMALE` |
| `lab_delta_kind` | `ABSOLUTE`, `PERCENT` |
| `lab_sample_status` | `AWAITING_COLLECTION`, `COLLECTED`, `RECEIVED`, `REJECTED` |
| `lab_reject_reason` | `CLOTTED`, `HAEMOLYSED`, `MISLABELLED`, `INSUFFICIENT`, `OTHER` |
| `lab_result_status` | `RESULTED`, `VERIFIED`, `RELEASED` |
| `lab_result_flag` | `NORMAL`, `LOW`, `HIGH`, `CRITICAL_LOW`, `CRITICAL_HIGH`, `NO_RANGE` |
| `lab_closure_kind` | `COMMUNICATION`, `ACKNOWLEDGED` |
| `lab_communication_how` | `PHONE`, `IN_PERSON` |


Guard codes: HIS18 (all lab tables), HIS20 (test definitions and range sets: a definition is orderable only once approved).

## 5. State machines

Sample (`lab_sample.status`, transitions read from the database guard):

```mermaid
stateDiagram-v2
  [*] --> AWAITING_COLLECTION
  AWAITING_COLLECTION --> COLLECTED
  COLLECTED --> RECEIVED
  COLLECTED --> REJECTED
  RECEIVED --> REJECTED
  REJECTED --> [*]
```


Result (`lab_result.status`):

```mermaid
stateDiagram-v2
  [*] --> RESULTED
  RELEASED --> RELEASED
  RESULTED --> RESULTED
  RESULTED --> VERIFIED
  VERIFIED --> RELEASED
  RELEASED --> [*]
```


A sample can be rejected after collection or after receipt, with a reason; the workflows document says a rejected sample goes back to collection. A released report that is amended keeps the earlier version.

## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `lab.test_setup_change` | Lab test setup change | `lab.master.approve` | `lab.master.read` | `lab.master` | yes | no | `backend/src/modules/lab/features/masters/setup-change.kind.js` |


`apply` writes the approved test definition as a dated version (a range set is written as `APPROVED` only together with its approval). Approver: the pathologist or the medical superintendent (permission `lab.master.approve`).

## 7. Jobs, signals and measures

No job. Alert kind `lab.critical_value` (see above).

| Kind | Code |
|---|---|
| daily measure | `lab.tests_reported` |
| monthly measure | `lab.tat_median_minutes` (hospital) |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/lab/test-setup` | `TestSetupPage` | Test setup | `lab.master.read` (hospital-wide) |
| `/lab/test-setup/:serviceId` | `TestSetupDetailPage` | (reached from another page) | `lab.master.read` (hospital-wide) |
| `/lab/test-setup/:serviceId/set-up` | `SetupFormPage` | (reached from another page) | `lab.master.read` (hospital-wide) + `lab.master.propose` (hospital-wide) |
| `/lab/test-setup/:serviceId/ranges` | `RangesPage` | (reached from another page) | `lab.master.read` (hospital-wide) + `lab.master.propose` (hospital-wide) |
| `/lab/collection` | `CollectionPage` | Sample collection | `lab.sample.collect` (hospital-wide) |
| `/lab/receive` | `ReceivePage` | Receive samples | `lab.sample.receive` (hospital-wide) |
| `/lab/worklist` | `WorklistPage` | Lab worklist | `lab.worklist.read` (hospital-wide) |
| `/lab/tests/:orderItemId` | `TestPage` | (reached from another page) | `lab.worklist.read` (hospital-wide) |
| `/lab/tests/:orderItemId/report` | `ReportPage` | (reached from another page) | `lab.report.read` (hospital-wide) |
| `/lab/critical` | `CriticalPage` | Critical values | guard RequireAnyPermission |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `already_received` | 409 { sampleId }: this sample is already received (or rejected) |
| `already_released` | 409: the test is already released; a pathologist amends it instead |
| `critical_closed` | 409: this critical value is already closed |
| `definition_exists` | 409: the service already has a definition |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `item_cancelled` | 409: the item is cancelled, so nothing can be paid for it (or it is already cancelled) |
| `master_changed` | 409: the change was written against a version that is no longer current; withdraw it and propose again from the new version |
| `not_collectable` | 409 { orderItemIds }: not an uncancelled lab test of this OPD visit that is waiting for collection |
| `not_ordering_doctor` | 403: only the doctor who ordered the test acknowledges its critical value |
| `not_paid` | 409 { orderItemIds }: an unpaid cash test cannot be collected; the patient pays first |
| `not_verified` | 409: release and amend need a verified result |
| `result_frozen` | 409: the result is verified and can no longer be edited |
| `result_incomplete` | 409 { parameters }: every parameter needs a value before verifying |
| `result_invalid` | 422 { parameters }: a value does not fit its parameter (a number where a number is expected) |
| `same_person` | 409: the person who entered or verified a result cannot release it |
| `sample_not_found` | 404: no sample has this number |
| `sample_not_received` | 409: results are entered only on a received sample |
| `validation_failed` | - |

