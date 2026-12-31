# LLD: opd (appointments, visits, queue, vitals, consultation, orders, prescriptions, outcome)

Checked against commit `de10916` on 2026-12-24. Route, table, kind, signal and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) section 7 (the OPD visit flow). Shared rules: `appointment-rules.js`, `vitals.js`, `prescription-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

The OPD module owns the walk-in visit (the `encounter` table, which emergency and inpatient also use for their own encounter types) and everything a visit hangs off: the doctor's queue, vitals, the consultation note, orders, the e-prescription, the outcome and appointments.

| Workflows step | Feature |
|---|---|
| Front office 1 (appointment) | `schedules`, `appointments` |
| Front office 3 and 4 (visit, fee, token and queue) | `visits`, `queue` |
| Front office 5 (vitals) | `vitals` |
| Front office 6 (consultation; allergy banner) | `consultation` |
| Front office 7 (orders, each creating its charge) | `orders` |
| Front office 8 (e-prescription) | `prescriptions` |
| Front office 9 (outcome, admission request) | `outcome`, `referrals`, `follow-ups` |
| Front office 10 (pay for orders; dispensing is in pharmacy) | `orders` (payment), [pharmacy.md](pharmacy.md) |
| Front office 11 (close the visit) | `visits` (left open, close as not seen) |

Decision records: [0006 visit, fee, token, queue](../../decisions/0006-opd-visit-fee-token-queue.md), [0007 vitals, allergies, consultation](../../decisions/0007-vitals-allergies-and-consultation.md), [0008 orders and bill](../../decisions/0008-opd-orders-and-bill.md), [0009 e-prescription](../../decisions/0009-e-prescription.md), [0010 visit outcome](../../decisions/0010-visit-outcome.md), [0012 close visit](../../decisions/0012-close-visit.md), [0014 OPD integration testing](../../decisions/0014-opd-integration-testing.md), [0022 appointments](../../decisions/0022-appointments.md). Mounted at `/api/v1/opd`. Radiology's contrast check route (`GET /opd/visits/:id/contrast-check`) is composed under the same prefix by `backend/src/modules/index.js`.

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `schedules` | Each doctor's weekly sessions and days off (sessions are ended, never edited; an absence warns how many booked appointments it leaves to rebook) | `addSession`, `endSessionOf`, `addUnavailable`, `offeredSlots`, `scheduleImpact` |
| `appointments` | Book, reschedule, cancel, record a reminder call, check in (which opens the visit); the day grid; a slot limit per doctor | `bookAppointment`, `rescheduleAppointment`, `cancelAppointmentOf`, `checkIn`, `dayGrid`, `toRebookList` |
| `visits` | New visit (type NEW or FOLLOW_UP; payer CASH or PANEL with a reference), the fee priced from billing, the receipt, a per-doctor per-day gap-free token (`opd.token.<doctor id>`), cancel while unpaid, **Visits left open** and **Close as not seen** | `createVisit`, `payVisit`, `cancelVisit`, `closeNotSeen`, `listLeftOpen`, `listDues` |
| `queue` | The doctor's own queue and every doctor's queue; step a visit forward (call in, complete) | `myQueue`, `allQueues`, `stepVisit` |
| `vitals` | Height, weight, BP, pulse, temperature, SpO2 with age-scoped provisional ranges and flags; entered-in-error corrections; the nurse's worklist | `recordVitals`, `vitalsEnteredInError`, `vitalsWorklist` |
| `consultation` | The allergy review of the visit, ICD-10 diagnoses, a versioned note (draft, signed, amended); the allergy review is required before the first note or order | `reviewAllergies`, `saveDraft`, `signNote`, `amendNote`, `assertAllergiesReviewed` |
| `orders` | Lab tests, imaging and procedures with priority; each item creates one charge through billing; cancel reverses the charge; **Orders due** with partial payment; the OPD bill statement | `placeOrders`, `cancelItem`, `listOrderDues`, `payOrders`, `getBill` |
| `prescriptions` | Drugs from the formulary with dose, route, frequency and days; the three checks (allergy, duplicate, dose range) with override reasons; signed prescriptions go to the pharmacist's list | `checkPrescription`, `signPrescription`, `cancelPrescription`, `listToday` |
| `outcome` | One outcome per visit (none, follow-up date, referral, admission request); finishing the visit needs it; an admission request starts the admission workflow | `putOutcome`, `getOutcome`, `hasOutcome` |
| `referrals`, `follow-ups` | Lists for front office (referrals open, visited, cancelled; follow-ups due) | `listReferrals`, `followUps` |

Design notes:

- **A visit is Closed by date, not by a job.** `visitDayState` (`shared/src/dates.js`) says a visit is `OPEN` on its service day, `CLOSED` afterwards if it is `COMPLETED`, `CANCELLED` or `NOT_SEEN`, and `LEFT_OPEN` otherwise. No midnight job is involved.
- **Orders never accept a price.** An order item names a service; billing prices it.
- **Allergy gate.** No note, order or prescription without the visit's allergy review (`assertAllergiesReviewed`).
- **Dependencies.** OPD imports billing, hr, inpatient, patients and pharmacy, only through their `index.js` (the lab and radiology order tables are read in SQL).

## 3. Routes

Mounted at `/api/v1/opd`. Generated from the `*.routes.js` files.


#### appointments

Source: `backend/src/modules/opd/features/appointments/appointments.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/opd/appointments` | opd.appointment.book | - | `opd.appointment_book` |
| POST | `/opd/appointments/search` | opd.appointment.read | - | - |
| GET | `/opd/appointments/day` | opd.appointment.read | - | - |
| GET | `/opd/appointments/reminders` | opd.appointment.book | - | - |
| GET | `/opd/appointments/to-rebook` | opd.appointment.read | - | - |
| GET | `/opd/appointments/mine` | opd.appointment.mine | - | - |
| GET | `/opd/appointments/:id` | opd.appointment.read | - | - |
| POST | `/opd/appointments/:id/reschedule` | opd.appointment.book | - | `opd.appointment_reschedule` |
| POST | `/opd/appointments/:id/cancel` | opd.appointment.cancel | - | - |
| POST | `/opd/appointments/:id/reminder` | opd.appointment.book | - | - |
| POST | `/opd/appointments/:id/check-in` | opd.appointment.checkin; opd.visit.create | - | `opd.appointment_checkin` |
| GET | `/opd/patients/:patientId/appointments` | opd.appointment.read | - | - |

#### consultation

Source: `backend/src/modules/opd/features/consultation/consultation.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/diagnosis-codes` | opd.consult.note | - | - |
| POST | `/opd/visits/:id/allergy-review` | opd.consult.note | - | `opd.allergy_review` |
| GET | `/opd/visits/:id/note` | opd.note.read (hospital-wide) | - | - |
| PUT | `/opd/visits/:id/note/draft` | opd.consult.note | - | - |
| POST | `/opd/visits/:id/note/sign` | opd.consult.note | - | - |
| POST | `/opd/visits/:id/note/amend` | opd.consult.note | - | - |

#### orders

Source: `backend/src/modules/opd/features/orders/orders.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/orderables` | opd.order.place | - | - |
| GET | `/opd/visits/:id/orders` | opd.order.read (hospital-wide) | - | - |
| GET | `/opd/visits/:id/orders/recent` | opd.order.place | - | - |
| POST | `/opd/visits/:id/orders` | opd.order.place | - | `opd.place_orders` |
| POST | `/opd/order-items/:id/cancel` | opd.order.place | - | - |
| GET | `/opd/order-dues` | any of: billing.payment.collect \| billing.charge.read (hospital-wide) | - | - |
| POST | `/opd/visits/:id/order-payment` | billing.payment.collect (hospital-wide) | - | `opd.order_payment` |
| GET | `/opd/visits/:id/bill` | any of: billing.payment.collect \| billing.charge.read (hospital-wide) | - | - |

#### outcome

Source: `backend/src/modules/opd/features/outcome/outcome.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/visits/:id/outcome` | opd.outcome.read (hospital-wide) | - | - |
| PUT | `/opd/visits/:id/outcome` | opd.outcome.write | - | - |
| GET | `/opd/follow-ups` | opd.followup.read (hospital-wide) | - | - |
| GET | `/opd/referrals` | opd.referral.read (hospital-wide) | - | - |

#### prescriptions

Source: `backend/src/modules/opd/features/prescriptions/prescriptions.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/prescriptions/today` | opd.prescription.read (hospital-wide) | - | - |
| POST | `/opd/visits/:id/prescriptions/check` | opd.prescription.write | - | - |
| GET | `/opd/visits/:id/prescriptions` | opd.prescription.read (hospital-wide) | - | - |
| POST | `/opd/visits/:id/prescriptions` | opd.prescription.write | - | `opd.sign_prescription` |
| POST | `/opd/prescriptions/:id/cancel` | opd.prescription.write | - | - |

#### queue

Source: `backend/src/modules/opd/features/queue/queue.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/queue/mine` | opd.consult.queue | - | - |
| GET | `/opd/queues` | opd.queue.read (hospital-wide) | - | - |
| POST | `/opd/visits/:id/call` | opd.consult.queue | - | - |
| POST | `/opd/visits/:id/finish` | opd.consult.queue | - | - |

#### schedules

Source: `backend/src/modules/opd/features/schedules/schedules.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/schedules` | opd.schedule.read | - | - |
| POST | `/opd/schedules/sessions` | opd.schedule.manage | - | `opd.schedule_session` |
| POST | `/opd/schedules/sessions/:id/end` | opd.schedule.manage | - | - |
| POST | `/opd/schedules/unavailable` | opd.schedule.manage | - | `opd.schedule_unavailable` |
| POST | `/opd/schedules/unavailable/:id/withdraw` | opd.schedule.manage | - | - |
| POST | `/opd/schedules/impact` | opd.schedule.manage | - | - |

#### visits

Source: `backend/src/modules/opd/features/visits/visits.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/departments` | opd.visit.create | - | - |
| GET | `/opd/departments/:id/options` | opd.visit.create | - | - |
| GET | `/opd/patients/:patientId/visits` | opd.visit.read | - | - |
| POST | `/opd/patients/:patientId/visits` | opd.visit.create | - | `opd.visit_create` |
| GET | `/opd/visits/left-open` | opd.queue.read | - | - |
| GET | `/opd/visits/:id` | opd.visit.read | - | - |
| POST | `/opd/visits/:id/cancel` | opd.visit.cancel | - | - |
| POST | `/opd/visits/:id/not-seen` | opd.visit.close | - | - |
| GET | `/opd/dues` | billing.payment.collect | - | - |
| POST | `/opd/visits/:id/payment` | billing.payment.collect | - | `opd.visit_payment` |

#### vitals

Source: `backend/src/modules/opd/features/vitals/vitals.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/opd/vitals/worklist` | opd.vitals.record (hospital-wide) | - | - |
| GET | `/opd/visits/:id/vitals` | opd.vitals.read (hospital-wide) | - | - |
| POST | `/opd/visits/:id/vitals` | opd.vitals.record (hospital-wide) | - | `opd.vitals_record` |
| POST | `/opd/vitals/:id/entered-in-error` | opd.vitals.record (hospital-wide) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/opd.prisma`; ER diagram: [er/opd.md](../er/opd.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `encounter` | FK: patient_id→patient, department_id→department, doctor_staff_id→staff, consultation_service_id→billable_service +3; state: type (opd_encounter_type), status (opd_visit_status); cols: visit_no, panel_reference, service_date, token_no | full | triggers: `encounter_guard` (HIS11/HIS21/HIS22/HIS23/HIS32/HIS35), `encounter_not_seen_reversed` (HIS11), `encounter_ed_case_exists` (HIS21), `encounter_charged` (HIS11) +2; 9 CHECKs (`encounter_visit_no_valid`, `encounter_version_nonneg`, `encounter_token_shape`, …) | SELECT, INSERT, UPDATE(11 columns) |
| `vital_range_set` | state: status (opd_vital_range_set_status); cols: effective_from, note | full | triggers: `vital_range_set_guard` (HIS14); 1 CHECK (`vital_range_set_version_pos`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `vital_range` | FK: range_set_id→vital_range_set; cols: age_min_years, age_max_years, low_scaled, high_scaled | full | triggers: `vital_range_guard` (HIS14); EXCLUDE: `vital_range_no_overlap`; 2 CHECKs (`vital_range_age_bounds`, `vital_range_bounds`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `vitals` | FK: encounter_id→encounter, vital_range_set_id→vital_range_set; state: status (opd_vital_status); cols: recorded_at, height_mm, weight_g, bmi_tenths | full | triggers: `vitals_guard` (HIS14), `aa_ed_frozen` (HIS21); 13 CHECKs (`vitals_height_bounds`, `vitals_weight_bounds`, `vitals_bp_pair`, …) | SELECT, INSERT, UPDATE(3 columns) |
| `allergy_review` | FK: encounter_id→encounter; cols: reviewed_at, list_digest | full | triggers: `allergy_review_guard` (HIS14), `aa_ed_frozen` (HIS21); 1 CHECK (`allergy_review_digest_hex`) | SELECT, INSERT, no UPDATE |
| `icd10_code` | cols: code, title, active | full | 2 CHECKs (`icd10_title_clean`, `icd10_code_format`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `consultation_note` | FK: encounter_id→encounter, doctor_staff_id→staff; state: status (opd_note_status); cols: draft_complaints, draft_history, draft_examination, draft_advice | full | triggers: `consultation_note_guard` (HIS14), `consultation_note_signed_complete` (HIS14), `aa_ed_frozen` (HIS21); 2 CHECKs (`consultation_note_versions_nonneg`, `consultation_note_first_sign`) | SELECT, INSERT, UPDATE(8 columns) |
| `consultation_note_version` | FK: note_id→consultation_note, allergy_review_id→allergy_review; cols: version_no, complaints, history, examination | full | triggers: `consultation_note_version_guard` (HIS14), `consultation_version_diagnoses_check` (HIS14); 2 CHECKs (`consultation_note_version_no_pos`, `consultation_note_version_amend_reason`) | SELECT, INSERT, no UPDATE |
| `consultation_diagnosis` | FK: note_version_id→consultation_note_version, icd10_code→icd10_code; cols: qualifier, is_principal, line_no | full | triggers: `consultation_diagnosis_guard` (HIS14), `consultation_diagnosis_principal_check` (HIS14); 2 CHECKs (`consultation_diagnosis_line_pos`, `consultation_diagnosis_qualifier_clean`) | SELECT, INSERT, no UPDATE |
| `clinical_order` | FK: encounter_id→encounter, patient_id→patient, ordered_by_staff_id→staff; cols: ordered_at | full | triggers: `clinical_order_guard` (HIS11), `clinical_order_has_items` (HIS11), `aa_ed_frozen` (HIS21), `after_death_refuse` (HIS33) | SELECT, INSERT, no UPDATE |
| `clinical_order_item` | FK: order_id→clinical_order, encounter_id→encounter, patient_id→patient, service_id→billable_service; state: status (opd_order_item_status); cols: note, cancel_reason, cancelled_at, ordered_on | full | triggers: `clinical_order_item_charged` (HIS11), `clinical_order_item_imaging_question` (HIS19), `clinical_order_item_setup_ready` (HIS20), `aa_ed_frozen` (HIS21) +3; 3 CHECKs (`clinical_order_item_version_nonneg`, `clinical_order_item_note_clean`, `clinical_order_item_cancel_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `prescription` | FK: encounter_id→encounter, patient_id→patient, doctor_staff_id→staff, dose_rule_set_id→dose_rule_set; state: status (opd_prescription_status); cols: signed_at, cancelled_at, cancel_reason | full | triggers: `prescription_guard` (HIS15), `prescription_has_lines` (HIS15), `aa_ed_frozen` (HIS21); 2 CHECKs (`prescription_version_nonneg`, `prescription_cancel_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `prescription_line` | FK: prescription_id→prescription, encounter_id→encounter, patient_id→patient, item_id→drug_item +1; cols: position, dose, duration_days, instructions | full | triggers: `prescription_line_guard` (HIS15), `prescription_line_drug_only` (HIS30); 7 CHECKs (`prescription_line_position_pos`, `prescription_line_dose_pos`, `prescription_line_days`, …) | SELECT, INSERT, no UPDATE |
| `visit_outcome` | FK: encounter_id→encounter, patient_id→patient, referral_id→opd_referral, admission_request_id→admission_request +1; state: kind (opd_outcome_kind); cols: follow_up_date, note, decided_at | full | triggers: `visit_outcome_guard` (HIS16); 3 CHECKs (`visit_outcome_version_nonneg`, `visit_outcome_note_clean`, `visit_outcome_kind_shape`) | SELECT, INSERT, UPDATE(6 columns) |
| `opd_referral` | FK: patient_id→patient, from_encounter_id→encounter, to_department_id→department, to_doctor_staff_id→staff +1; state: status (opd_referral_status); cols: reason, cancelled_at | full | triggers: `opd_referral_guard` (HIS16); 3 CHECKs (`opd_referral_version_nonneg`, `opd_referral_reason_clean`, `opd_referral_status_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `opd_schedule_session` | FK: doctor_staff_id→staff, department_id→department; cols: weekday, start_time, end_time, slot_minutes | full | triggers: `opd_schedule_session_guard` (HIS26); EXCLUDE: `opd_schedule_session_no_overlap`; 7 CHECKs (`opd_schedule_session_weekday`, `opd_schedule_session_times`, `opd_schedule_session_slot`, …) | SELECT, INSERT, UPDATE(4 columns) |
| `opd_doctor_unavailable` | FK: doctor_staff_id→staff; cols: date, from_time, to_time, reason | full | triggers: `opd_doctor_unavailable_guard` (HIS26); 4 CHECKs (`opd_doctor_unavailable_window`, `opd_doctor_unavailable_reason`, `opd_doctor_unavailable_withdrawn`, …) | SELECT, INSERT, UPDATE(3 columns) |
| `opd_appointment` | FK: doctor_staff_id→staff, department_id→department, session_id→opd_schedule_session, patient_id→patient +4; state: status (opd_appointment_status), cancel_kind (opd_appointment_cancel_kind); cols: appointment_no, date, slot_start, slot_capacity | full | triggers: `opd_appointment_guard` (HIS26), `deceased_patient_refuse` (HIS33); 13 CHECKs (`opd_appointment_contact_known`, `opd_appointment_no_shape`, `opd_appointment_capacity`, …) | SELECT, INSERT, UPDATE(11 columns) |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `opd_encounter_type` | `OPD`, `EMERGENCY`, `IPD` |
| `opd_visit_status` | `REGISTERED`, `WAITING`, `IN_CONSULTATION`, `COMPLETED`, `CANCELLED`, `NOT_SEEN` |
| `opd_visit_type` | `NEW`, `FOLLOW_UP` |
| `opd_payer_kind` | `CASH`, `PANEL` |
| `opd_vital_range_set_status` | `PROVISIONAL`, `APPROVED` |
| `opd_vital_measure` | `BMI`, `SYSTOLIC`, `DIASTOLIC`, `PULSE`, `TEMPERATURE`, `SPO2` |
| `opd_vital_status` | `ACTIVE`, `ENTERED_IN_ERROR` |
| `opd_note_status` | `DRAFT`, `SIGNED` |
| `opd_order_priority` | `ROUTINE`, `URGENT` |
| `opd_order_item_status` | `ORDERED`, `CANCELLED` |
| `opd_prescription_status` | `SIGNED`, `CANCELLED` |
| `opd_frequency` | `OD`, `BD`, `TDS`, `QID`, `HS`, `SOS`, `STAT` |
| `opd_allergy_check` | `NONE`, `MATCH` |
| `opd_dose_check` | `IN_RANGE`, `OUT_OF_RANGE`, `NO_RULE` |
| `opd_outcome_kind` | `NONE`, `FOLLOW_UP`, `REFERRAL`, `ADMISSION` |
| `opd_referral_status` | `OPEN`, `VISITED`, `CANCELLED` |
| `opd_appointment_status` | `BOOKED`, `CHECKED_IN`, `CANCELLED` |
| `opd_appointment_source` | `PHONE`, `COUNTER`, `FOLLOW_UP`, `REFERRAL` |
| `opd_appointment_cancel_kind` | `PATIENT_ASKED`, `DOCTOR_UNAVAILABLE`, `BOOKED_IN_ERROR`, `RESCHEDULED` |
| `opd_appointment_reminder_outcome` | `REACHED`, `NO_ANSWER`, `WRONG_NUMBER`, `WILL_NOT_COME` |


Guard codes on these tables (read from the migrated database): HIS11 (encounter, orders), HIS14 (vitals, allergy review, consultation), HIS15 (prescriptions), HIS16 (outcome, referral), HIS26 (appointments); HIS21, HIS22, HIS23, HIS32, HIS33 and HIS35 appear on OPD rows as the guards of emergency, patient merge, admissions, discharge, stay ends and billing, which reach these rows. The token and the visit version are set by the database.

## 5. State machines

**OPD visit** (`encounter.status`, enumeration `opd_visit_status`; transitions read from the database guard). `CLOSED` is not stored (see design notes):

```mermaid
stateDiagram-v2
  [*] --> REGISTERED
  IN_CONSULTATION --> COMPLETED
  IN_CONSULTATION --> IN_CONSULTATION
  REGISTERED --> CANCELLED
  REGISTERED --> NOT_SEEN
  REGISTERED --> WAITING
  WAITING --> CANCELLED
  WAITING --> IN_CONSULTATION
  WAITING --> NOT_SEEN
  COMPLETED --> [*]
  CANCELLED --> [*]
  NOT_SEEN --> [*]
```


`REGISTERED` means a cash fee is due; `WAITING` means the token is issued. `CANCELLED` is allowed from `REGISTERED` or `WAITING` while no receipt exists. `NOT_SEEN` is set by front office on an earlier day with a reason (a paid fee then waits for a refund decision, an unpaid or panel fee is reversed). Emergency and inpatient encounters (`encounter_type` `EMERGENCY`, `IPD`) have no token and are driven by their own modules.

**Appointment** (`opd_appointment_status`): `BOOKED`, then `CHECKED_IN` (the visit exists) or `CANCELLED` (with a kind: `PATIENT_ASKED`, `DOCTOR_UNAVAILABLE`, `BOOKED_IN_ERROR`, `RESCHEDULED`).

**Prescription** (`SIGNED`, `CANCELLED`); **order item** (`ORDERED`, `CANCELLED`); **consultation note** (`DRAFT`, `SIGNED`, each amendment a new version); **outcome** kinds `NONE`, `FOLLOW_UP`, `REFERRAL`, `ADMISSION`; **referral** `OPEN`, `VISITED`, `CANCELLED`.

## 6. Approval kinds

None registered by this module (consultation and orders need no second person). OPD discounts and refunds are billing's kinds ([billing.md](billing.md)).

## 7. Jobs, signals and measures

No job.

| Kind | Code |
|---|---|
| red-flag signal | `opd.visits_left_open` |
| daily measure | `opd.visits` |
| monthly measure | `opd.consultations` (hospital and per doctor) |
| monthly measure | `opd.consultations_new` (hospital and per doctor) |
| monthly measure | `opd.wait_median_minutes` (hospital) |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/patients/:patientId/visits/new` | `NewVisitPage` | (reached from another page) | `opd.visit.create` (hospital-wide) + `patients.patient.read` (hospital-wide) |
| `/opd/visits/:visitId` | `VisitPage` | (reached from another page) | `opd.visit.read` (hospital-wide) |
| `/opd/queue` | `MyQueuePage` | My queue | `opd.consult.queue` |
| `/opd/queues` | `OpdQueuesPage` | OPD queues | `opd.queue.read` (hospital-wide) |
| `/opd/left-open` | `LeftOpenPage` | Visits left open | `opd.queue.read` (hospital-wide) |
| `/opd/vitals` | `VitalsWorklistPage` | Vitals | `opd.vitals.record` (hospital-wide) |
| `/opd/visits/:visitId/vitals` | `RecordVitalsPage` | (reached from another page) | `opd.vitals.record` (hospital-wide) |
| `/opd/visits/:visitId/consultation` | `ConsultationPage` | (reached from another page) | `opd.consult.note` |
| `/opd/follow-ups` | `FollowUpsPage` | Follow-ups | `opd.followup.read` (hospital-wide) |
| `/opd/referrals` | `ReferralsPage` | Referrals | `opd.referral.read` (hospital-wide) |
| `/opd/appointments` | `AppointmentsPage` | Appointments | `opd.appointment.read` (hospital-wide) |
| `/opd/appointments/to-rebook` | `ToRebookPage` | To rebook | `opd.appointment.read` (hospital-wide) |
| `/opd/appointments/:appointmentId` | `AppointmentPage` | (reached from another page) | `opd.appointment.read` (hospital-wide) |
| `/opd/appointments/reminders` | `RemindersPage` | Reminder calls | `opd.appointment.book` (hospital-wide) |
| `/opd/appointments/:appointmentId/check-in` | `CheckInPage` | (reached from another page) | `opd.appointment.checkin` (hospital-wide) + `opd.visit.create` (hospital-wide) |
| `/opd/schedules` | `SchedulesPage` | Doctor schedules | `opd.schedule.read` (hospital-wide) |
| `/opd/appointments/mine` | `MyAppointmentsPage` | My appointments | `opd.appointment.mine` |
| `/pharmacy/prescriptions` | `PrescriptionsPage` | Prescriptions | `opd.prescription.read` (hospital-wide) |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `allergies_changed` | 409: the allergy list changed since it was read (review) or reviewed (sign); review it again |
| `allergies_not_recorded` | 409: nothing is recorded yet; add the allergies or record "No known allergies", then review |
| `allergies_not_reviewed` | 409: signing needs the allergy list reviewed in this visit |
| `already_dispensed` | 409 { dispenseId }: the prescription has an active dispense |
| `already_paid` | 409 { receiptId }: this visit's fee is already paid |
| `appointment_exists` | 409 { appointmentId }: this patient already has a live appointment with this doctor that date |
| `appointment_not_today` | 409: check-in is only on the appointment's own date |
| `appointment_state_changed` | 409: only a booked appointment can be changed; it is no longer booked or its version moved |
| `clinical_question_required` | 422: an imaging order needs its clinical question (5 to 500 characters) |
| `discount_pending` | 409 { discountId }: a discount on this line awaits approval; wait, or the billing executive withdraws it |
| `doctor_not_eligible` | 409 { lines: [{ line, employeeNo, reason }] } at approval; 409 { reason } on a new OPD visit |
| `ed_case_closed` | 409: the case is handed over; nothing about it changes any more (HIS21) |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `item_cancelled` | 409: the item is cancelled, so nothing can be paid for it (or it is already cancelled) |
| `no_principal_diagnosis` | 409: signing needs at least one diagnosis, exactly one of them principal |
| `non_formulary_not_approved` | 409 { lines: [index] }: the item is not in the formulary and has no approved non-formulary use for this patient (prescription, order) or in the last 3 |
| `not_in_formulary` | 422 { itemIds }: not an active formulary drug |
| `not_orderable` | 422 { serviceIds }: not an active test or procedure |
| `note_not_signed` | 409: finishing a visit needs a signed consultation note |
| `order_exists` | 409 { serviceIds }: this visit already has an uncancelled order for that test or procedure |
| `order_paid` | 409 { receiptId }: the item is paid; cancelling it needs a refund |
| `outcome_required` | 409: finishing a visit needs its outcome recorded (follow-up, referral, admission or none) |
| `outside_horizon` | 422: appointments are booked from today up to 30 days ahead |
| `prescription_checks` | 409 { lines: [{ index, problems }] }: a duplicate, or an allergy match or out-of-range dose without its reason |
| `reason_required` | 409: signing an amendment needs the reason for it |
| `schedule_stale` | 409: the session or unavailability changed or ended already; reload |
| `service_not_set_up` | 422 { serviceIds }: a Laboratory or Radiology service with no definition cannot be ordered yet |
| `session_overlap` | 409: the doctor already has a session on that weekday at overlapping times and dates |
| `slot_full` | 409: every place of that slot is taken |
| `slot_not_available` | 409: the doctor has no such slot that day (no session, unavailable, or the slot has ended) |
| `visit_day_ended` | 409 { status }: the visit's hospital day has ended: no call-in, no fee; front office closes it as not seen |
| `visit_exists` | 409 { visitId }: this patient already has a visit with this doctor today; open it |

