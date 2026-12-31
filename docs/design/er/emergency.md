<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# emergency: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/emergency.prisma`. **8 tables**, 19 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    ed_case {
        uuid id PK
        uuid encounter_id FK, UK
        uuid patient_id FK
        uuid unit_id FK
        timestamptz arrived_at
        ed_arrival_mode arrival_mode "enum"
        varchar_100 brought_by_name "nullable"
        char_10 brought_by_phone "nullable"
        varchar_40 brought_by_relation "nullable"
        varchar_500 chief_complaint "nullable"
        timestamptz first_triaged_at "nullable"
        timestamptz doctor_first_seen_at "nullable"
        timestamptz disposed_at "nullable"
        timestamptz departed_at "nullable"
        bool is_mlc
        char_11 noted_existing_uhid "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_disposition {
        uuid id PK
        uuid ed_case_id FK, UK
        uuid patient_id FK
        ed_disposition_kind kind "enum"
        varchar_500 reason
        timestamptz disposed_at
        uuid disposed_by_id
        uuid disposed_by_staff_id FK
        smallint age_years_at_disposition
        bigint dues_paise_at_disposition
        ed_dues_status dues_status "enum"
        uuid admission_request_id FK, UK "nullable"
        uuid opd_referral_id FK, UK "nullable"
        varchar_100 lama_signed_by_name "nullable"
        varchar_20 lama_signed_by_relation "nullable"
        uuid lama_witness_staff_id FK "nullable"
        timestamptz death_at "nullable"
        varchar_300 death_cause "nullable"
        bool brought_dead "nullable"
        varchar_200 referred_to "nullable"
        varchar_24 transport "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_doctor_assignment {
        uuid id PK
        uuid ed_case_id FK
        uuid doctor_staff_id FK
        uuid previous_staff_id FK "nullable"
        varchar_500 reason "nullable"
        timestamptz assigned_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_handover {
        uuid id PK
        uuid ed_case_id FK, UK
        timestamptz departed_at
        uuid handed_over_by_id
        uuid handed_over_by_staff_id FK
        varchar_500 note "nullable"
        bool lama_form_signed
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_medication_given {
        uuid id PK
        uuid ed_case_id FK
        uuid prescription_line_id FK
        ed_medication_outcome outcome "enum"
        timestamptz given_at
        varchar_60 dose_given "nullable"
        varchar_12 route "nullable"
        varchar_200 not_given_reason "nullable"
        uuid recorded_by_id
        timestamptz recorded_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_triage {
        uuid id PK
        uuid ed_case_id FK
        ed_triage_category category "enum"
        uuid scale_version_id FK
        varchar_500 chief_complaint
        timestamptz triaged_at
        uuid triaged_by_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_triage_scale_category {
        uuid id PK
        uuid scale_version_id FK "unique with scale_version_id+category"
        ed_triage_category category "enum; unique with scale_version_id+category"
        varchar_40 name
        int target_minutes
        smallint rank
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ed_triage_scale_version {
        uuid id PK
        int version_no UK
        ed_scale_status status "enum"
        varchar_300 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_request
    case_review
    encounter
    opd_referral
    patient
    prescription_line
    staff
    unit
    admission_request |o--o| ed_disposition : "admission_request_id"
    ed_case ||--o{ ed_doctor_assignment : "ed_case_id"
    ed_case ||--o{ ed_medication_given : "ed_case_id"
    ed_case ||--o{ ed_triage : "ed_case_id"
    ed_case ||--o| ed_disposition : "ed_case_id"
    ed_case ||--o| ed_handover : "ed_case_id"
    ed_disposition |o--o| case_review : "ed_disposition_id"
    ed_triage_scale_version ||--o{ ed_triage : "scale_version_id"
    ed_triage_scale_version ||--o{ ed_triage_scale_category : "scale_version_id"
    encounter ||--o| ed_case : "encounter_id"
    opd_referral |o--o| ed_disposition : "opd_referral_id"
    patient ||--o{ ed_disposition : "patient_id"
    patient ||--o| ed_case : "patient_id"
    prescription_line ||--o{ ed_medication_given : "prescription_line_id"
    staff |o--o{ ed_disposition : "lama_witness_staff_id"
    staff |o--o{ ed_doctor_assignment : "previous_staff_id"
    staff ||--o{ ed_disposition : "disposed_by_staff_id"
    staff ||--o{ ed_doctor_assignment : "doctor_staff_id"
    staff ||--o{ ed_handover : "handed_over_by_staff_id"
    unit ||--o{ ed_case : "unit_id"
```

Stub tables in this diagram: `admission_request` ([inpatient](inpatient.md)), `case_review` ([quality](quality.md)), `encounter` ([opd](opd.md)), `opd_referral` ([opd](opd.md)), `patient` ([patients](patients.md)), `prescription_line` ([opd](opd.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `ed_case` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ed_case` | `patient_id` | `patient` | [patients](patients.md) |
| `ed_case` | `unit_id` | `unit` | [platform](platform.md) |
| `ed_disposition` | `admission_request_id` | `admission_request` | [inpatient](inpatient.md) |
| `ed_disposition` | `opd_referral_id` | `opd_referral` | [opd](opd.md) |
| `ed_disposition` | `patient_id` | `patient` | [patients](patients.md) |
| `ed_disposition` | `lama_witness_staff_id` | `staff` | [hr](hr.md) |
| `ed_doctor_assignment` | `previous_staff_id` | `staff` | [hr](hr.md) |
| `ed_handover` | `handed_over_by_staff_id` | `staff` | [hr](hr.md) |
| `ed_medication_given` | `prescription_line_id` | `prescription_line` | [opd](opd.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `ed_disposition` | `case_review` | `ed_disposition_id` | [quality](quality.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `ed_arrival_mode`, `ed_disposition_kind`, `ed_dues_status`, `ed_medication_outcome`, `ed_scale_status`, `ed_triage_category`. Values are in the Prisma schema file.
