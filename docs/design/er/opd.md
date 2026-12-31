<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# opd: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/opd.prisma`. **18 tables**, 54 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    allergy_review {
        uuid id PK
        uuid encounter_id FK
        timestamptz reviewed_at
        char_64 list_digest
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    clinical_order {
        uuid id PK
        uuid encounter_id FK
        uuid patient_id FK
        uuid ordered_by_staff_id FK
        timestamptz ordered_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    clinical_order_item {
        uuid id PK
        uuid order_id FK
        uuid encounter_id FK "unique with encounter_id+service_id+ordered_on"
        uuid patient_id FK
        uuid service_id FK "unique with encounter_id+service_id+ordered_on"
        opd_order_priority priority "enum"
        varchar_500 note "nullable"
        opd_order_item_status status "enum"
        date ordered_on "unique with encounter_id+service_id+ordered_on"
        varchar_200 cancel_reason "nullable"
        timestamptz cancelled_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    consultation_diagnosis {
        uuid id PK
        uuid note_version_id FK "unique with note_version_id+icd10_code; note_version_id+line_no"
        varchar_16 icd10_code FK "unique with note_version_id+icd10_code"
        varchar_200 qualifier "nullable"
        bool is_principal
        int line_no "unique with note_version_id+line_no"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    consultation_note {
        uuid id PK
        uuid encounter_id FK, UK
        uuid doctor_staff_id FK
        opd_note_status status "enum"
        varchar_2000 draft_complaints "nullable"
        varchar_4000 draft_history "nullable"
        varchar_4000 draft_examination "nullable"
        varchar_2000 draft_advice "nullable"
        jsonb draft_diagnoses
        int current_version
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    consultation_note_version {
        uuid id PK
        uuid note_id FK "unique with note_id+version_no"
        int version_no "unique with note_id+version_no"
        varchar_2000 complaints "nullable"
        varchar_4000 history "nullable"
        varchar_4000 examination "nullable"
        varchar_2000 advice "nullable"
        timestamptz signed_at
        uuid signed_by_id
        varchar_500 amendment_reason "nullable"
        uuid allergy_review_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    encounter {
        uuid id PK
        char_10 visit_no UK
        opd_encounter_type type "enum"
        opd_visit_status status "enum"
        int version
        uuid patient_id FK "unique with patient_id+doctor_staff_id+service_date"
        uuid department_id FK
        uuid doctor_staff_id FK "nullable; unique with doctor_staff_id+service_date+token_no; patient_id+doctor_staff_id+service_date"
        uuid consultation_service_id FK
        opd_visit_type visit_type "enum"
        opd_payer_kind payer_kind "enum"
        uuid price_list_id FK
        varchar_40 panel_reference "nullable"
        date service_date "unique with doctor_staff_id+service_date+token_no; patient_id+doctor_staff_id+service_date"
        int token_no "nullable; unique with doctor_staff_id+service_date+token_no"
        uuid referral_id FK "nullable"
        timestamptz token_issued_at "nullable"
        timestamptz called_at "nullable"
        timestamptz completed_at "nullable"
        timestamptz cancelled_at "nullable"
        varchar_200 cancel_reason "nullable"
        timestamptz not_seen_at "nullable"
        varchar_200 not_seen_reason "nullable"
        uuid not_seen_by_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    icd10_code {
        varchar_16 code PK
        varchar_300 title
        bool active
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    opd_appointment {
        uuid id PK
        char_9 appointment_no UK
        uuid doctor_staff_id FK "unique with doctor_staff_id+date+slot_start+seat; patient_id+doctor_staff_id+date"
        uuid department_id FK
        uuid session_id FK
        date date "unique with doctor_staff_id+date+slot_start+seat; patient_id+doctor_staff_id+date"
        time slot_start "unique with doctor_staff_id+date+slot_start+seat"
        smallint slot_capacity
        smallint seat "unique with doctor_staff_id+date+slot_start+seat"
        uuid patient_id FK "nullable; unique with patient_id+doctor_staff_id+date"
        varchar_80 contact_name "nullable"
        varchar_10 contact_phone "nullable"
        opd_appointment_source source "enum"
        uuid source_encounter_id FK "nullable"
        uuid referral_id FK "nullable"
        opd_appointment_status status "enum"
        uuid encounter_id FK, UK "nullable"
        timestamptz cancelled_at "nullable"
        uuid cancelled_by_id "nullable"
        opd_appointment_cancel_kind cancel_kind "nullable; enum"
        varchar_200 cancel_reason "nullable"
        uuid rescheduled_from_id FK, UK "nullable"
        timestamptz reminded_at "nullable"
        uuid reminded_by_id "nullable"
        opd_appointment_reminder_outcome reminder_outcome "nullable; enum"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    opd_doctor_unavailable {
        uuid id PK
        uuid doctor_staff_id FK
        date date
        time from_time "nullable"
        time to_time "nullable"
        varchar_200 reason
        timestamptz withdrawn_at "nullable"
        uuid withdrawn_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    opd_referral {
        uuid id PK
        uuid patient_id FK
        uuid from_encounter_id FK
        uuid to_department_id FK
        uuid to_doctor_staff_id FK "nullable"
        varchar_500 reason
        opd_referral_status status "enum"
        uuid visited_encounter_id FK, UK "nullable"
        timestamptz cancelled_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    opd_schedule_session {
        uuid id PK
        uuid doctor_staff_id FK
        uuid department_id FK
        smallint weekday
        time start_time
        time end_time
        smallint slot_minutes
        smallint per_slot
        date valid_from
        date valid_to "nullable"
        timestamptz ended_at "nullable"
        uuid ended_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    prescription {
        uuid id PK
        uuid encounter_id FK
        uuid patient_id FK
        uuid doctor_staff_id FK
        opd_prescription_status status "enum"
        timestamptz signed_at
        timestamptz cancelled_at "nullable"
        varchar_200 cancel_reason "nullable"
        uuid dose_rule_set_id FK
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    prescription_line {
        uuid id PK
        uuid prescription_id FK "unique with prescription_id+position"
        uuid encounter_id FK
        uuid patient_id FK
        uuid item_id FK
        int position "unique with prescription_id+position"
        numeric_10_3 dose
        pharmacy_dose_unit dose_unit "enum"
        pharmacy_route route "enum"
        opd_frequency frequency "enum"
        int duration_days
        varchar_200 instructions "nullable"
        opd_allergy_check allergy_check "enum"
        varchar_200 allergy_override_reason "nullable"
        opd_dose_check dose_check "enum"
        uuid dose_rule_id FK "nullable"
        varchar_200 dose_override_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    visit_outcome {
        uuid id PK
        uuid encounter_id FK, UK
        uuid patient_id FK
        opd_outcome_kind kind "enum"
        date follow_up_date "nullable"
        uuid referral_id FK, UK "nullable"
        uuid admission_request_id FK, UK "nullable"
        varchar_500 note "nullable"
        uuid decided_by_staff_id FK
        timestamptz decided_at
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    vital_range {
        uuid id PK
        uuid range_set_id FK "unique with range_set_id+measure+age_min_years"
        opd_vital_measure measure "enum; unique with range_set_id+measure+age_min_years"
        int age_min_years "unique with range_set_id+measure+age_min_years"
        int age_max_years "nullable"
        int low_scaled
        int high_scaled
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    vital_range_set {
        uuid id PK
        int version UK
        opd_vital_range_set_status status "enum"
        date effective_from
        varchar_500 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    vitals {
        uuid id PK
        uuid encounter_id FK
        timestamptz recorded_at
        int height_mm "nullable"
        int weight_g "nullable"
        int bmi_tenths "nullable"
        int systolic "nullable"
        int diastolic "nullable"
        int pulse "nullable"
        int temperature_c_tenths "nullable"
        int spo2 "nullable"
        int age_years "nullable"
        uuid vital_range_set_id FK "nullable"
        jsonb flags
        opd_vital_status status "enum"
        varchar_200 error_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_request
    app_user
    billable_service
    department
    dispense
    dispense_bounce
    dispense_line
    dose_rule
    dose_rule_set
    drug_item
    ed_disposition
    ed_medication_given
    lab_result
    lab_sample_item
    mrd_chart_diagnosis
    patient
    price_list
    rad_booking
    staff
    admission_request |o--o| visit_outcome : "admission_request_id"
    allergy_review ||--o{ consultation_note_version : "allergy_review_id"
    app_user |o--o{ encounter : "not_seen_by_id"
    billable_service ||--o{ clinical_order_item : "service_id"
    billable_service ||--o{ encounter : "consultation_service_id"
    clinical_order ||--o{ clinical_order_item : "order_id"
    clinical_order_item ||--o{ lab_sample_item : "order_item_id"
    clinical_order_item ||--o| lab_result : "order_item_id"
    clinical_order_item ||--o| rad_booking : "order_item_id"
    consultation_note ||--o{ consultation_note_version : "note_id"
    consultation_note_version ||--o{ consultation_diagnosis : "note_version_id"
    department ||--o{ encounter : "department_id"
    department ||--o{ opd_appointment : "department_id"
    department ||--o{ opd_referral : "to_department_id"
    department ||--o{ opd_schedule_session : "department_id"
    dose_rule |o--o{ prescription_line : "dose_rule_id"
    dose_rule_set ||--o{ prescription : "dose_rule_set_id"
    drug_item ||--o{ prescription_line : "item_id"
    encounter |o--o{ opd_appointment : "source_encounter_id"
    encounter |o--o| opd_appointment : "encounter_id"
    encounter |o--o| opd_referral : "visited_encounter_id"
    encounter ||--o{ allergy_review : "encounter_id"
    encounter ||--o{ clinical_order : "encounter_id"
    encounter ||--o{ clinical_order_item : "encounter_id"
    encounter ||--o{ opd_referral : "from_encounter_id"
    encounter ||--o{ prescription : "encounter_id"
    encounter ||--o{ prescription_line : "encounter_id"
    encounter ||--o{ vitals : "encounter_id"
    encounter ||--o| consultation_note : "encounter_id"
    encounter ||--o| visit_outcome : "encounter_id"
    icd10_code |o--o{ admission_request : "diagnosis_code"
    icd10_code ||--o{ consultation_diagnosis : "icd10_code"
    icd10_code ||--o{ mrd_chart_diagnosis : "icd10_code"
    opd_appointment |o--o| opd_appointment : "rescheduled_from_id"
    opd_referral |o--o{ encounter : "referral_id"
    opd_referral |o--o{ opd_appointment : "referral_id"
    opd_referral |o--o| ed_disposition : "opd_referral_id"
    opd_referral |o--o| visit_outcome : "referral_id"
    opd_schedule_session ||--o{ opd_appointment : "session_id"
    patient |o--o{ opd_appointment : "patient_id"
    patient ||--o{ clinical_order : "patient_id"
    patient ||--o{ clinical_order_item : "patient_id"
    patient ||--o{ encounter : "patient_id"
    patient ||--o{ opd_referral : "patient_id"
    patient ||--o{ prescription : "patient_id"
    patient ||--o{ prescription_line : "patient_id"
    patient ||--o{ visit_outcome : "patient_id"
    prescription ||--o{ prescription_line : "prescription_id"
    prescription ||--o| dispense : "prescription_id"
    prescription_line ||--o{ dispense_bounce : "prescription_line_id"
    prescription_line ||--o{ dispense_line : "prescription_line_id"
    prescription_line ||--o{ ed_medication_given : "prescription_line_id"
    price_list ||--o{ encounter : "price_list_id"
    staff |o--o{ encounter : "doctor_staff_id"
    staff |o--o{ opd_referral : "to_doctor_staff_id"
    staff ||--o{ clinical_order : "ordered_by_staff_id"
    staff ||--o{ consultation_note : "doctor_staff_id"
    staff ||--o{ opd_appointment : "doctor_staff_id"
    staff ||--o{ opd_doctor_unavailable : "doctor_staff_id"
    staff ||--o{ opd_schedule_session : "doctor_staff_id"
    staff ||--o{ prescription : "doctor_staff_id"
    staff ||--o{ visit_outcome : "decided_by_staff_id"
    vital_range_set |o--o{ vitals : "vital_range_set_id"
    vital_range_set ||--o{ vital_range : "range_set_id"
```

Stub tables in this diagram: `admission_request` ([inpatient](inpatient.md)), `app_user` ([platform](platform.md)), `billable_service` ([billing](billing.md)), `department` ([platform](platform.md)), `dispense` ([pharmacy](pharmacy.md)), `dispense_bounce` ([pharmacy](pharmacy.md)), `dispense_line` ([pharmacy](pharmacy.md)), `dose_rule` ([pharmacy](pharmacy.md)), `dose_rule_set` ([pharmacy](pharmacy.md)), `drug_item` ([pharmacy](pharmacy.md)), `ed_disposition` ([emergency](emergency.md)), `ed_medication_given` ([emergency](emergency.md)), `lab_result` ([lab](lab.md)), `lab_sample_item` ([lab](lab.md)), `mrd_chart_diagnosis` ([records](records.md)), `patient` ([patients](patients.md)), `price_list` ([billing](billing.md)), `rad_booking` ([radiology](radiology.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `clinical_order_item` | `service_id` | `billable_service` | [billing](billing.md) |
| `clinical_order_item` | `patient_id` | `patient` | [patients](patients.md) |
| `clinical_order` | `patient_id` | `patient` | [patients](patients.md) |
| `clinical_order` | `ordered_by_staff_id` | `staff` | [hr](hr.md) |
| `consultation_note` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `encounter` | `not_seen_by_id` | `app_user` | [platform](platform.md) |
| `encounter` | `consultation_service_id` | `billable_service` | [billing](billing.md) |
| `encounter` | `department_id` | `department` | [platform](platform.md) |
| `encounter` | `patient_id` | `patient` | [patients](patients.md) |
| `encounter` | `price_list_id` | `price_list` | [billing](billing.md) |
| `encounter` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `opd_appointment` | `department_id` | `department` | [platform](platform.md) |
| `opd_appointment` | `patient_id` | `patient` | [patients](patients.md) |
| `opd_appointment` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `opd_doctor_unavailable` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `opd_referral` | `to_department_id` | `department` | [platform](platform.md) |
| `opd_referral` | `patient_id` | `patient` | [patients](patients.md) |
| `opd_referral` | `to_doctor_staff_id` | `staff` | [hr](hr.md) |
| `opd_schedule_session` | `department_id` | `department` | [platform](platform.md) |
| `opd_schedule_session` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `prescription_line` | `dose_rule_id` | `dose_rule` | [pharmacy](pharmacy.md) |
| `prescription_line` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `prescription_line` | `patient_id` | `patient` | [patients](patients.md) |
| `prescription` | `dose_rule_set_id` | `dose_rule_set` | [pharmacy](pharmacy.md) |
| `prescription` | `patient_id` | `patient` | [patients](patients.md) |
| `prescription` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `visit_outcome` | `admission_request_id` | `admission_request` | [inpatient](inpatient.md) |
| `visit_outcome` | `patient_id` | `patient` | [patients](patients.md) |
| `visit_outcome` | `decided_by_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `clinical_order_item` | `lab_result` | `order_item_id` | [lab](lab.md) |
| `clinical_order_item` | `lab_sample_item` | `order_item_id` | [lab](lab.md) |
| `clinical_order_item` | `rad_booking` | `order_item_id` | [radiology](radiology.md) |
| `encounter` | `admission` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `admission_request` | `source_encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `charge` | `encounter_id` | [billing](billing.md) |
| `encounter` | `charge_credit` | `encounter_id` | [billing](billing.md) |
| `encounter` | `charge_exception` | `encounter_id` | [billing](billing.md) |
| `encounter` | `dispense` | `encounter_id` | [pharmacy](pharmacy.md) |
| `encounter` | `ed_case` | `encounter_id` | [emergency](emergency.md) |
| `encounter` | `ip_bill` | `encounter_id` | [billing](billing.md) |
| `encounter` | `ip_concession` | `encounter_id` | [billing](billing.md) |
| `encounter` | `ip_dispense` | `encounter_id` | [pharmacy](pharmacy.md) |
| `encounter` | `ip_fluid_entry` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `ip_med_administration` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `ip_med_order` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `ip_med_return` | `encounter_id` | [pharmacy](pharmacy.md) |
| `encounter` | `ip_observation` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `ip_risk_assessment` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `ip_round_note` | `encounter_id` | [inpatient](inpatient.md) |
| `encounter` | `lab_result` | `encounter_id` | [lab](lab.md) |
| `encounter` | `lab_sample` | `encounter_id` | [lab](lab.md) |
| `encounter` | `pharmacy_non_formulary_use` | `encounter_id` | [stores-masters](stores-masters.md) |
| `encounter` | `qa_complaint` | `encounter_id` | [feedback](feedback.md) |
| `encounter` | `qa_feedback_link` | `encounter_id` | [feedback](feedback.md) |
| `encounter` | `qa_feedback_response` | `encounter_id` | [feedback](feedback.md) |
| `encounter` | `rad_booking` | `encounter_id` | [radiology](radiology.md) |
| `encounter` | `receipt` | `encounter_id` | [billing](billing.md) |
| `icd10_code` | `admission_request` | `diagnosis_code` | [inpatient](inpatient.md) |
| `icd10_code` | `mrd_chart_diagnosis` | `icd10_code` | [records](records.md) |
| `opd_referral` | `ed_disposition` | `opd_referral_id` | [emergency](emergency.md) |
| `prescription_line` | `dispense_bounce` | `prescription_line_id` | [pharmacy](pharmacy.md) |
| `prescription_line` | `dispense_line` | `prescription_line_id` | [pharmacy](pharmacy.md) |
| `prescription_line` | `ed_medication_given` | `prescription_line_id` | [emergency](emergency.md) |
| `prescription` | `dispense` | `prescription_id` | [pharmacy](pharmacy.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `opd_allergy_check`, `opd_appointment_cancel_kind`, `opd_appointment_reminder_outcome`, `opd_appointment_source`, `opd_appointment_status`, `opd_dose_check`, `opd_encounter_type`, `opd_frequency`, `opd_note_status`, `opd_order_item_status`, `opd_order_priority`, `opd_outcome_kind`, `opd_payer_kind`, `opd_prescription_status`, `opd_referral_status`, `opd_visit_status`, `opd_visit_type`, `opd_vital_measure`, `opd_vital_range_set_status`, `opd_vital_status`, `pharmacy_dose_unit`, `pharmacy_route`. Values are in the Prisma schema file.
