<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# hr: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/hr.prisma`. **4 tables**, 7 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    designation {
        uuid id PK
        varchar_32 code UK
        varchar_200 name
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    designation_role {
        uuid designation_id PK, FK
        uuid role_id PK, FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    professional_registration {
        uuid id PK
        uuid staff_id FK
        hr_profession profession "enum"
        varchar_200 council
        varchar_40 registration_no
        date registered_on "nullable"
        date valid_until "nullable"
        varchar_200 registered_name
        timestamptz verified_at "nullable"
        uuid verified_by_id FK "nullable"
        timestamptz revoked_at "nullable"
        uuid revoked_by_id FK "nullable"
        hr_registration_revoke_reason revoke_reason "nullable; enum"
        varchar_500 revoke_note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    staff {
        uuid id PK
        varchar_32 employee_no UK
        varchar_200 full_name
        uuid designation_id FK
        uuid department_id FK "nullable"
        hr_staff_status status "enum"
        date joined_on
        date last_working_date "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    app_user
    department
    hr_training_requirement
    role
    app_user |o--o{ professional_registration : "revoked_by_id"
    app_user |o--o{ professional_registration : "verified_by_id"
    department |o--o{ staff : "department_id"
    designation |o--o{ hr_training_requirement : "designation_id"
    designation ||--o{ designation_role : "designation_id"
    designation ||--o{ staff : "designation_id"
    role ||--o{ designation_role : "role_id"
    staff ||--o{ professional_registration : "staff_id"
```

Stub tables in this diagram: `app_user` ([platform](platform.md)), `department` ([platform](platform.md)), `hr_training_requirement` ([workforce-training](workforce-training.md)), `role` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `designation_role` | `role_id` | `role` | [platform](platform.md) |
| `professional_registration` | `revoked_by_id` | `app_user` | [platform](platform.md) |
| `staff` | `department_id` | `department` | [platform](platform.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `designation` | `hr_training_requirement` | `designation_id` | [workforce-training](workforce-training.md) |
| `staff` | `admission` | `consultant_staff_id` | [inpatient](inpatient.md) |
| `staff` | `admission_end` | `recorded_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `admission_request` | `consultant_staff_id` | [inpatient](inpatient.md) |
| `staff` | `alert` | `acknowledged_by_staff_id` | [alerts](alerts.md) |
| `staff` | `alert_ack_setting` | `set_by_staff_id` | [alerts](alerts.md) |
| `staff` | `alert_event` | `by_staff_id` | [alerts](alerts.md) |
| `staff` | `alert_recipient` | `staff_id` | [alerts](alerts.md) |
| `staff` | `app_user` | `staff_id` | [platform](platform.md) |
| `staff` | `case_review` | `closed_by_staff_id` | [quality](quality.md) |
| `staff` | `case_review_action` | `owner_staff_id` | [quality](quality.md) |
| `staff` | `case_review_addendum` | `added_by_staff_id` | [quality](quality.md) |
| `staff` | `charge` | `doctor_staff_id` | [billing](billing.md) |
| `staff` | `charge_exception` | `doctor_staff_id` | [billing](billing.md) |
| `staff` | `clinical_order` | `ordered_by_staff_id` | [opd](opd.md) |
| `staff` | `consultation_note` | `doctor_staff_id` | [opd](opd.md) |
| `staff` | `dispense_bounce` | `prescriber_staff_id` | [pharmacy](pharmacy.md) |
| `staff` | `ed_disposition` | `lama_witness_staff_id` | [emergency](emergency.md) |
| `staff` | `ed_doctor_assignment` | `previous_staff_id` | [emergency](emergency.md) |
| `staff` | `ed_handover` | `handed_over_by_staff_id` | [emergency](emergency.md) |
| `staff` | `encounter` | `doctor_staff_id` | [opd](opd.md) |
| `staff` | `fac_breakdown` | `done_by_staff_id` | [facilities-upkeep](facilities-upkeep.md) |
| `staff` | `fac_clean_round` | `requested_by_id` | [facilities-cleaning](facilities-cleaning.md) |
| `staff` | `fac_licence` | `surrendered_by_id` | [facilities-compliance](facilities-compliance.md) |
| `staff` | `fac_licence_renewal` | `closed_by_id` | [facilities-compliance](facilities-compliance.md) |
| `staff` | `fac_licence_term` | `recorded_by_id` | [facilities-compliance](facilities-compliance.md) |
| `staff` | `fac_pm_record` | `done_by_staff_id` | [facilities-upkeep](facilities-upkeep.md) |
| `staff` | `fac_request` | `closed_by_id` | [facilities-requests](facilities-requests.md) |
| `staff` | `fac_request_event` | `by_id` | [facilities-requests](facilities-requests.md) |
| `staff` | `fac_statutory_done` | `recorded_by_id` | [facilities-compliance](facilities-compliance.md) |
| `staff` | `fac_statutory_duty` | `deactivated_by_id` | [facilities-compliance](facilities-compliance.md) |
| `staff` | `fac_waste_entry` | `voided_by_id` | [facilities-waste](facilities-waste.md) |
| `staff` | `fac_waste_handover` | `handed_over_by_id` | [facilities-waste](facilities-waste.md) |
| `staff` | `h1_register` | `prescriber_staff_id` | [pharmacy](pharmacy.md) |
| `staff` | `hr_attendance_punch` | `staff_id` | [workforce-attendance](workforce-attendance.md) |
| `staff` | `hr_leave` | `staff_id` | [workforce-leave](workforce-leave.md) |
| `staff` | `hr_leave_cover` | `cover_staff_id` | [workforce-leave](workforce-leave.md) |
| `staff` | `hr_renewal_alert` | `staff_id` | [workforce-renewals](workforce-renewals.md) |
| `staff` | `hr_roster_entry` | `staff_id` | [workforce-roster](workforce-roster.md) |
| `staff` | `hr_shift_swap` | `partner_staff_id` | [workforce-leave](workforce-leave.md) |
| `staff` | `hr_staff_exit` | `staff_id` | [workforce-exit](workforce-exit.md) |
| `staff` | `hr_training_attendee` | `staff_id` | [workforce-training](workforce-training.md) |
| `staff` | `hr_training_completion` | `staff_id` | [workforce-training](workforce-training.md) |
| `staff` | `ip_abscond_detail` | `acknowledged_by_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_body_handover` | `witness_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_death_certificate` | `signed_by_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_death_detail` | `body_left_by_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_death_registration` | `recorded_by_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_death_void_proposal` | `proposed_by_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_device_episode` | `error_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_diet_order` | `ordered_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_discharge_advice` | `withdrawn_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_discharge_clearance` | `undone_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_discharge_summary_version` | `signed_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_end_record` | `voided_by_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_ews_review` | `reviewed_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_fluid_entry` | `error_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_gate_pass` | `used_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_handover` | `closed_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_handover_addendum` | `written_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_handover_note` | `written_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_kitchen_ack` | `acked_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_lama_detail` | `witness_staff_id` | [stay-ends](stay-ends.md) |
| `staff` | `ip_med_administration` | `error_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_med_order` | `stopped_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_observation` | `error_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_risk_assessment` | `error_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_round_note` | `author_staff_id` | [inpatient](inpatient.md) |
| `staff` | `ip_round_note_version` | `signed_by_staff_id` | [inpatient](inpatient.md) |
| `staff` | `mrd_chart` | `closed_by_staff_id` | [records](records.md) |
| `staff` | `mrd_chart_event` | `by_staff_id` | [records](records.md) |
| `staff` | `mrd_chart_exception` | `by_staff_id` | [records](records.md) |
| `staff` | `mrd_chart_reopen_proposal` | `proposed_by_staff_id` | [records](records.md) |
| `staff` | `mrd_retention_proposal` | `proposed_by_staff_id` | [records](records.md) |
| `staff` | `mrd_retention_rule` | `approved_by_staff_id` | [records](records.md) |
| `staff` | `narcotic_register` | `prescriber_staff_id` | [pharmacy](pharmacy.md) |
| `staff` | `opd_appointment` | `doctor_staff_id` | [opd](opd.md) |
| `staff` | `opd_doctor_unavailable` | `doctor_staff_id` | [opd](opd.md) |
| `staff` | `opd_referral` | `to_doctor_staff_id` | [opd](opd.md) |
| `staff` | `opd_schedule_session` | `doctor_staff_id` | [opd](opd.md) |
| `staff` | `ot_booking` | `anaesthetist_staff_id` | [ot](ot.md) |
| `staff` | `prescription` | `doctor_staff_id` | [opd](opd.md) |
| `staff` | `qa_complaint` | `withdrawn_by_staff_id` | [feedback](feedback.md) |
| `staff` | `qa_complaint_event` | `by_staff_id` | [feedback](feedback.md) |
| `staff` | `qa_feedback_link` | `made_by_staff_id` | [feedback](feedback.md) |
| `staff` | `qa_feedback_response` | `doctor_staff_id` | [feedback](feedback.md) |
| `staff` | `qa_incident` | `closed_by_staff_id` | [incidents](incidents.md) |
| `staff` | `qa_incident_action` | `dropped_by_staff_id` | [incidents](incidents.md) |
| `staff` | `qa_incident_event` | `by_staff_id` | [incidents](incidents.md) |
| `staff` | `record_release` | `released_by_staff_id` | [records](records.md) |
| `staff` | `tariff` | `doctor_id` | [billing](billing.md) |
| `staff` | `tariff_change_line` | `doctor_id` | [billing](billing.md) |
| `staff` | `visit_outcome` | `decided_by_staff_id` | [opd](opd.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_profession`, `hr_registration_revoke_reason`, `hr_staff_status`. Values are in the Prisma schema file.
