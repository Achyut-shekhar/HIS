<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# stay-ends: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/stay-ends.prisma`. **9 tables**, 23 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    ip_abscond_detail {
        uuid end_record_id PK, FK
        timestamptz noticed_at
        timestamptz last_seen_at
        varchar_1000 search_done
        timestamptz ms_informed_at
        bool relatives_informed
        varchar_100 relative_name "nullable"
        varchar_40 relative_relation "nullable"
        timestamptz relative_informed_at "nullable"
        bool security_informed
        bool police_informed
        varchar_100 police_station "nullable"
        varchar_60 police_reference "nullable"
        varchar_300 police_not_informed_reason "nullable"
        timestamptz acknowledged_at "nullable"
        uuid acknowledged_by_staff_id FK "nullable"
        varchar_300 acknowledge_note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_body_handover {
        uuid end_record_id PK, FK
        varchar_9 handed_to
        timestamptz handed_at
        uuid handed_by_staff_id FK
        uuid witness_staff_id FK
        varchar_100 relative_name "nullable"
        varchar_40 relative_relation "nullable"
        varchar_16 id_proof_type "nullable"
        varchar_4 id_proof_last4 "nullable"
        varchar_20 relative_phone "nullable"
        varchar_100 officer_name "nullable"
        varchar_40 officer_rank "nullable"
        varchar_40 badge_no "nullable"
        varchar_100 police_station "nullable"
        varchar_60 police_reference "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_death_certificate {
        uuid id PK
        uuid end_record_id FK "unique with end_record_id+version_no"
        int version_no "unique with end_record_id+version_no"
        varchar_300 cause_immediate
        varchar_60 cause_immediate_interval "nullable"
        varchar_300 cause_b "nullable"
        varchar_60 cause_b_interval "nullable"
        varchar_300 cause_c "nullable"
        varchar_60 cause_c_interval "nullable"
        varchar_1 underlying_line
        varchar_300 underlying_text
        varchar_500 other_conditions "nullable"
        varchar_21 manner_of_death
        varchar_300 amendment_reason "nullable"
        uuid signed_by_staff_id FK
        timestamptz signed_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_death_detail {
        uuid end_record_id PK, FK
        bool resuscitation_attempted
        varchar_300 resuscitation_note "nullable"
        varchar_300 cause_immediate
        varchar_60 cause_immediate_interval "nullable"
        varchar_300 cause_b "nullable"
        varchar_60 cause_b_interval "nullable"
        varchar_300 cause_c "nullable"
        varchar_60 cause_c_interval "nullable"
        varchar_1 underlying_line
        varchar_300 underlying_text
        varchar_500 other_conditions "nullable"
        varchar_21 manner_of_death
        bool medico_legal
        bool medico_legal_auto
        varchar_300 medico_legal_note "nullable"
        timestamptz relatives_recorded_at "nullable"
        uuid relatives_informed_by_staff_id FK "nullable"
        bool relatives_none_known "nullable"
        varchar_100 relatives_name "nullable"
        varchar_40 relatives_relation "nullable"
        varchar_20 relatives_phone "nullable"
        timestamptz relatives_informed_at "nullable"
        varchar_300 relatives_note "nullable"
        timestamptz body_left_at "nullable"
        varchar_11 body_destination "nullable"
        uuid body_left_by_staff_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_death_registration {
        uuid end_record_id PK, FK
        date reported_on
        varchar_60 registration_reference
        bool certificate_copy_sent
        uuid recorded_by_staff_id FK
        timestamptz recorded_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_death_void_proposal {
        uuid id PK
        uuid end_record_id FK
        varchar_500 reason
        uuid proposed_by_staff_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_end_record {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        varchar_9 kind
        varchar_9 status
        int version
        timestamptz event_at
        uuid recorded_by_staff_id FK
        timestamptz recorded_at
        timestamptz ended_at "nullable"
        bigint balance_paise
        varchar_11 dues_status
        timestamptz withdrawn_at "nullable"
        uuid withdrawn_by_staff_id FK "nullable"
        varchar_300 withdraw_reason "nullable"
        timestamptz voided_at "nullable"
        uuid voided_by_staff_id FK "nullable"
        varchar_500 void_reason "nullable"
        uuid void_approval_request_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_lama_detail {
        uuid end_record_id PK, FK
        bool counselling_done
        uuid counselled_by_staff_id FK
        varchar_1000 risks_explained
        varchar_20 reason_category
        varchar_500 reason_text
        varchar_8 form_signed_by
        bool patient_unable_to_sign
        varchar_100 signer_name "nullable"
        varchar_40 signer_relation "nullable"
        smallint patient_age_years
        uuid witness_staff_id FK
        timestamptz form_signed_at
        varchar_40 paper_form_no "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_referral_detail {
        uuid end_record_id PK, FK
        varchar_14 reason_category
        varchar_500 reason_text
        varchar_200 receiving_hospital
        varchar_100 accepted_by_name
        varchar_100 accepted_by_department
        varchar_20 accepted_by_phone "nullable"
        bool acceptance_confirmed
        timestamptz acceptance_confirmed_at "nullable"
        varchar_12 summary_sent_via
        varchar_18 transport
        varchar_6 escort
        varchar_8 condition
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    admission_end
    case_review
    patient
    staff
    admission ||--o| ip_end_record : "admission_id"
    ip_end_record |o--o| admission_end : "end_record_id"
    ip_end_record |o--o| case_review : "end_record_id"
    ip_end_record ||--o{ ip_death_certificate : "end_record_id"
    ip_end_record ||--o{ ip_death_void_proposal : "end_record_id"
    ip_end_record ||--o| ip_abscond_detail : "end_record_id"
    ip_end_record ||--o| ip_body_handover : "end_record_id"
    ip_end_record ||--o| ip_death_detail : "end_record_id"
    ip_end_record ||--o| ip_death_registration : "end_record_id"
    ip_end_record ||--o| ip_lama_detail : "end_record_id"
    ip_end_record ||--o| ip_referral_detail : "end_record_id"
    patient ||--o{ ip_end_record : "patient_id"
    staff |o--o{ ip_abscond_detail : "acknowledged_by_staff_id"
    staff |o--o{ ip_death_detail : "body_left_by_staff_id"
    staff |o--o{ ip_death_detail : "relatives_informed_by_staff_id"
    staff |o--o{ ip_end_record : "voided_by_staff_id"
    staff |o--o{ ip_end_record : "withdrawn_by_staff_id"
    staff ||--o{ ip_body_handover : "handed_by_staff_id"
    staff ||--o{ ip_body_handover : "witness_staff_id"
    staff ||--o{ ip_death_certificate : "signed_by_staff_id"
    staff ||--o{ ip_death_registration : "recorded_by_staff_id"
    staff ||--o{ ip_death_void_proposal : "proposed_by_staff_id"
    staff ||--o{ ip_end_record : "recorded_by_staff_id"
    staff ||--o{ ip_lama_detail : "counselled_by_staff_id"
    staff ||--o{ ip_lama_detail : "witness_staff_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `admission_end` ([inpatient](inpatient.md)), `case_review` ([quality](quality.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `ip_abscond_detail` | `acknowledged_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_body_handover` | `witness_staff_id` | `staff` | [hr](hr.md) |
| `ip_death_certificate` | `signed_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_death_detail` | `body_left_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_death_registration` | `recorded_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_death_void_proposal` | `proposed_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_end_record` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_end_record` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_end_record` | `voided_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_lama_detail` | `witness_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `ip_end_record` | `admission_end` | `end_record_id` | [inpatient](inpatient.md) |
| `ip_end_record` | `case_review` | `end_record_id` | [quality](quality.md) |
