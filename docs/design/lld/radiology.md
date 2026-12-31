# LLD: radiology

Checked against commit `de10916` on 2026-12-24. Route, table, kind, signal and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) section 7. Shared rules: `radiology-rules.js`, `masters-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

Radiology takes an imaging order to a released report: booking on a machine calendar, the radiographer's steps, the radiologist's report, critical findings, machines and their downtime, and the study setup.

| Workflows step | Feature |
|---|---|
| Radiology 1 (order; a clinical question is required; contrast check) | the order is placed in OPD ([opd.md](opd.md)); `booking` serves `GET /opd/visits/:id/contrast-check` |
| Radiology 2 (schedule) | `booking`, `machines` |
| Radiology 3 (perform) | `studies` |
| Radiology 4 (images) | **not built**: no PACS or image viewer is connected |
| Radiology 5 (report) | `reporting` |
| Study setup (masters) | `masters` |

Decision records: [0016 radiology](../../decisions/0016-radiology.md), [0017 masters](../../decisions/0017-masters.md). Mounted at `/api/v1/radiology` (one route, the contrast check, is composed under `/api/v1/opd`).

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `booking` | Paid studies waiting to be booked; the machine calendar; **book**, **reschedule**, **cancel**, **no-show**; the slip. The database keeps a machine free of double booking (exclusion constraint `rad_block_no_overlap`) | `searchToBook`, `getCalendar`, `book`, `reschedule`, `cancel`, `noShow`, `getSlip` |
| `machines` | Machines (`XRAY`, `ULTRASOUND`, `CT`, `MRI`) and downtime periods; a machine's calendar blocks are `BOOKING` or `DOWNTIME` | `getMachines`, `createMachine`, `createDowntime`, `endDowntime` |
| `studies` | The radiographer's day: check in, record consent, start, finish | `searchToday`, `checkIn`, `recordConsent`, `startStudy`, `finishStudy` |
| `reporting` | The radiologist's draft and release; amendment as a new version; what clinicians read (`getVisitImaging`); the doctor sees status words until a report is released | `searchReporting`, `getDraft`, `saveDraft`, `release`, `amend`, `getReport` |
| `critical` | A critical finding opens an entry the same way a lab critical value does (communicate, acknowledge, overdue after the same time); alert kind `radiology.critical_finding` | `communicate`, `acknowledge`, `raiseCriticalAlert` |
| `masters` | The imaging study setup with report templates; changes proposed and approved (kind in section 6); definitions are `PROVISIONAL` until approved | `searchStudies`, `defineStudy` |

Design notes: a study is ordered with a clinical question (required for imaging orders) and, for contrast, the creatinine status (`OK`, `NO_CREATININE`, `CREATININE_HIGH`) is shown to the ordering doctor; the order is paid before it can be booked (cash), then booked on the calendar. Report versions are append-only.

## 3. Routes

Mounted at `/api/v1/radiology`. Generated from the `*.routes.js` files.


#### booking

Source: `backend/src/modules/radiology/features/booking/booking.routes.js`, `backend/src/modules/radiology/features/booking/contrast-check.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/radiology/to-book/search` | radiology.booking.manage (hospital-wide) | - | - |
| POST | `/radiology/calendar` | radiology.calendar.read (hospital-wide) | - | - |
| POST | `/radiology/bookings` | radiology.booking.manage (hospital-wide) | - | `radiology.booking_create` |
| POST | `/radiology/bookings/:id/reschedule` | radiology.booking.manage (hospital-wide) | - | - |
| POST | `/radiology/bookings/:id/cancel` | radiology.booking.manage (hospital-wide) | - | - |
| POST | `/radiology/bookings/:id/no-show` | radiology.booking.manage (hospital-wide) | - | - |
| GET | `/radiology/bookings/:id/slip` | radiology.booking.manage (hospital-wide) | - | - |
| GET | `/opd/visits/:id/contrast-check` | opd.order.place | - | - |

#### critical

Source: `backend/src/modules/radiology/features/critical/critical.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/radiology/critical/search` | any of: radiology.critical.record \| lab.critical.oversee (hospital-wide) | - | - |
| POST | `/radiology/critical/:id/communication` | radiology.critical.record (hospital-wide) | - | `radiology.critical_communication` |
| POST | `/radiology/critical/:id/acknowledge` | radiology.report.read | - | - |

#### machines

Source: `backend/src/modules/radiology/features/machines/machines.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/radiology/machines` | any of: radiology.calendar.read \| radiology.machine.manage (hospital-wide) | - | - |
| POST | `/radiology/machines` | radiology.machine.manage (hospital-wide) | - | `radiology.machine_create` |
| PUT | `/radiology/machines/:id` | radiology.machine.manage (hospital-wide) | - | - |
| POST | `/radiology/machines/:id/downtime` | radiology.machine.manage (hospital-wide) | - | `radiology.downtime_create` |
| POST | `/radiology/machines/:id/downtime/:downtimeId/end` | radiology.machine.manage (hospital-wide) | - | - |

#### masters

Source: `backend/src/modules/radiology/features/masters/setup.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/radiology/masters/studies/search` | radiology.master.read (hospital-wide) | - | - |
| GET | `/radiology/masters/studies/:serviceId` | radiology.master.read (hospital-wide) | - | - |
| POST | `/radiology/masters/changes/check` | radiology.master.propose (hospital-wide); radiology.master.read (hospital-wide) | - | - |
| POST | `/radiology/masters/changes` | radiology.master.propose (hospital-wide); radiology.master.read (hospital-wide) | - | `radiology.study_setup_change` |

#### reporting

Source: `backend/src/modules/radiology/features/reporting/reporting.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/radiology/reporting/search` | radiology.report.write (hospital-wide) | - | - |
| GET | `/radiology/studies/:bookingId/report-draft` | radiology.report.write (hospital-wide) | - | - |
| PUT | `/radiology/studies/:bookingId/report-draft` | radiology.report.write (hospital-wide) | - | - |
| POST | `/radiology/studies/:bookingId/release` | radiology.report.write (hospital-wide) | - | `radiology.report_release` |
| POST | `/radiology/studies/:bookingId/amend` | radiology.report.write (hospital-wide) | - | `radiology.report_amend` |
| GET | `/radiology/studies/:bookingId/report` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/radiology/visits/:encounterId/imaging` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |

#### studies

Source: `backend/src/modules/radiology/features/studies/studies.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/radiology/today/search` | radiology.study.perform (hospital-wide) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/radiology.prisma`; ER diagram: [er/radiology.md](../er/radiology.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `rad_machine` | FK: asset_id→fac_asset; cols: code, name, active, out_of_service_since | full | triggers: `rad_machine_guard` (HIS19), `rad_machine_asset_guard` (HIS41), `rad_machine_downtime_check` (HIS41); 3 CHECKs (`rad_machine_code_shape`, `rad_machine_name_clean`, `rad_machine_version`) | SELECT, INSERT, UPDATE(5 columns); his_report SELECT |
| `rad_study_definition` | FK: service_id→billable_service | full | triggers: `rad_study_definition_guard` (HIS19/HIS20) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `rad_definition_version` | FK: definition_id→rad_study_definition; state: status (rad_definition_status); cols: effective_from, slot_minutes, uses_contrast, preparation | full | triggers: `rad_definition_version_guard` (HIS19), `master_set_approval_guard` (HIS20); 6 CHECKs (`rad_definition_version_no`, `rad_definition_slot`, `rad_definition_preparation`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `rad_booking` | FK: order_item_id→clinical_order_item, encounter_id→encounter, patient_id→patient, machine_id→rad_machine +1; state: status (rad_booking_status); cols: accession, slot_minutes, starts_at, ends_at | full | triggers: `rad_booking_block_sync`, `rad_booking_has_block` (HIS19), `rad_booking_guard` (HIS19); 7 CHECKs (`rad_booking_accession_shape`, `rad_booking_version`, `rad_booking_slot`, …) | SELECT, INSERT, UPDATE(22 columns) |
| `rad_machine_downtime` | FK: machine_id→rad_machine; cols: starts_at, ends_at, reason, ended_at | full | triggers: `rad_machine_downtime_guard` (HIS19), `rad_downtime_block_sync`; 4 CHECKs (`rad_downtime_version`, `rad_downtime_period`, `rad_downtime_reason`, …) | SELECT, INSERT, UPDATE(3 columns); his_report SELECT |
| `rad_machine_block` | FK: machine_id→rad_machine, booking_id→rad_booking, downtime_id→rad_machine_downtime; state: kind (rad_block_kind); cols: starts_at, ends_at, active | full | triggers: `rad_machine_block_guard` (HIS19); EXCLUDE: `rad_block_no_overlap`; 2 CHECKs (`rad_block_period`, `rad_block_kind_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `rad_report_draft` | FK: booking_id→rad_booking; cols: technique, findings, impression, critical | full | triggers: `rad_report_draft_guard` (HIS19); 2 CHECKs (`rad_draft_version`, `rad_draft_text`) | SELECT, INSERT, UPDATE(5 columns) |
| `rad_report_version` | FK: booking_id→rad_booking; cols: version_no, reason, technique, findings | full | triggers: `rad_report_version_guard` (HIS19); 4 CHECKs (`rad_report_version_no`, `rad_report_version_reason`, `rad_report_version_text`, …) | SELECT, INSERT, no UPDATE |
| `rad_critical_entry` | FK: booking_id→rad_booking, report_version_id→rad_report_version, patient_id→patient; cols: encounter_id, ordering_doctor_staff_id, released_by_id, opened_at | full | triggers: `rad_critical_entry_guard` (HIS19); 1 CHECK (`rad_critical_closure_shape`) | SELECT, INSERT, UPDATE(8 columns) |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `rad_modality` | `XRAY`, `ULTRASOUND`, `CT`, `MRI` |
| `rad_definition_status` | `PROVISIONAL`, `APPROVED` |
| `rad_booking_status` | `BOOKED`, `CHECKED_IN`, `STARTED`, `FINISHED`, `CANCELLED`, `NO_SHOW` |
| `rad_block_kind` | `BOOKING`, `DOWNTIME` |


Guard codes: HIS19 (all radiology tables), HIS20 (study definitions and versions: orderable only once approved), HIS41 on `rad_machine` (the machine is also an asset of the facilities register, [facilities.md](facilities.md)).

## 5. State machines

Booking and study status (`shared/src/radiology-rules.js`, `BOOKING_TRANSITIONS`; also guarded in the database):

```mermaid
stateDiagram-v2
  [*] --> BOOKED
  BOOKED --> CHECKED_IN
  BOOKED --> CANCELLED
  BOOKED --> NO_SHOW
  CHECKED_IN --> STARTED
  CHECKED_IN --> CANCELLED
  CHECKED_IN --> NO_SHOW
  STARTED --> FINISHED
  CANCELLED --> [*]
  NO_SHOW --> [*]
  FINISHED --> [*]
```


A report moves from draft to released; an amendment is a new version (`rad_report_version`).

## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `radiology.study_setup_change` | Imaging study setup change | `radiology.master.approve` | `radiology.master.read` | `radiology.master` | yes | no | `backend/src/modules/radiology/features/masters/setup-change.kind.js` |


`apply` writes the approved study definition as a dated version. Approver: the radiologist or the medical superintendent (`radiology.master.approve`).

## 7. Jobs, signals and measures

No job. Alert kind `radiology.critical_finding`.

| Kind | Code |
|---|---|
| daily measure | `rad.studies_reported` |
| monthly measure | `rad.tat_median_minutes` (hospital) |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/radiology/study-setup` | `StudySetupPage` | Study setup | `radiology.master.read` (hospital-wide) |
| `/radiology/study-setup/:serviceId` | `StudyDetailPage` | (reached from another page) | `radiology.master.read` (hospital-wide) |
| `/radiology/study-setup/:serviceId/set-up` | `StudyCreatePage` | (reached from another page) | `radiology.master.read` (hospital-wide) + `radiology.master.propose` (hospital-wide) |
| `/radiology/study-setup/:serviceId/version` | `StudyVersionPage` | (reached from another page) | `radiology.master.read` (hospital-wide) + `radiology.master.propose` (hospital-wide) |
| `/radiology/to-book` | `ToBookPage` | To book | `radiology.booking.manage` (hospital-wide) |
| `/radiology/calendar` | `CalendarPage` | Machine calendar | `radiology.calendar.read` (hospital-wide) |
| `/radiology/machines` | `MachinesPage` | Machines | `radiology.machine.manage` (hospital-wide) |
| `/radiology/today` | `TodayPage` | Today's studies | `radiology.study.perform` (hospital-wide) |
| `/radiology/reporting` | `ReportingPage` | Reporting | `radiology.report.write` (hospital-wide) |
| `/radiology/studies/:bookingId` | `ReportEditorPage` | (reached from another page) | `radiology.report.write` (hospital-wide) |
| `/radiology/studies/:bookingId/report` | `ReportPage` | (reached from another page) | `radiology.report.read` (hospital-wide) |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `already_released` | 409: the test is already released; a pathologist amends it instead |
| `booking_closed` | 409 { status }: the booking is cancelled, did not come, or the study has started or finished |
| `consent_missing` | 409: contrast consent is not recorded |
| `contrast_check_failed` | 409 { status, creatinine }: no creatinine within 30 days, or above 1.5 mg/dL; no override |
| `critical_closed` | 409: this critical value is already closed |
| `definition_exists` | 409: the service already has a definition |
| `downtime_not_active` | 409: the downtime already ended |
| `downtime_over_booking` | 409 { bookingIds }: move the bookings in that period first |
| `id_not_checked` | 422: the patient's name and UHID must be confirmed with the patient before collecting |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `machine_code_in_use` | 409: another machine has this code |
| `machine_down` | 409: the machine is inactive or down at that time |
| `machine_out_of_service` | 409: the imaging machine's asset has an open breakdown, so no study can be booked on it |
| `master_changed` | 409: the change was written against a version that is no longer current; withdraw it and propose again from the new version |
| `not_bookable` | 409: not an uncancelled imaging item of an OPD visit with a study definition, or it is already booked |
| `not_ordering_doctor` | 403: only the doctor who ordered the test acknowledges its critical value |
| `not_paid` | 409 { orderItemIds }: an unpaid cash test cannot be collected; the patient pays first |
| `not_released` | 409: amend needs a released report |
| `not_yet_ended` | 409: "Did not come" is marked after the booking's end time |
| `order_cancelled` | 409: the order item was cancelled or refunded; the desk cancels the booking |
| `outside_hours` | 422 { reason }: bookings start from 08:00 until before 20:00, today to 30 days ahead, never across midnight |
| `report_frozen` | 409: the report is released; amend it instead |
| `report_incomplete` | 409 { sections }: impression, findings and technique are needed to release |
| `slot_taken` | 409: the machine is booked or down at that time (the exclusion constraint) |
| `study_not_finished` | 409: a report is written for a finished study |
| `wrong_modality` | 422: the machine does not do this study's modality |

