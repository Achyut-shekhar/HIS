<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# quality: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/quality.prisma`. **3 tables**, 9 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    case_review {
        uuid id PK
        varchar_8 kind
        varchar_6 status
        int version
        uuid end_record_id FK, UK "nullable"
        uuid ed_disposition_id FK, UK "nullable"
        uuid patient_id FK
        uuid department_id FK
        timestamptz event_at
        date due_date
        bool medico_legal
        bool brought_dead "nullable"
        date meeting_date "nullable"
        varchar_500 attendees "nullable"
        varchar_4000 findings "nullable"
        varchar_26 death_classification "nullable"
        varchar_20 lama_main_reason "nullable"
        bool lama_preventable "nullable"
        bool referral_appropriate "nullable"
        varchar_10 referral_gap "nullable"
        timestamptz closed_at "nullable"
        uuid closed_by_staff_id FK "nullable"
        bool closed_late "nullable"
        timestamptz voided_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    case_review_action {
        uuid id PK
        uuid review_id FK
        varchar_500 text
        uuid owner_staff_id FK
        date due_date
        varchar_4 status
        timestamptz done_at "nullable"
        varchar_500 done_note "nullable"
        timestamptz removed_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    case_review_addendum {
        uuid id PK
        uuid review_id FK
        varchar_2000 text
        uuid added_by_staff_id FK
        timestamptz added_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    department
    ed_disposition
    ip_end_record
    patient
    staff
    case_review ||--o{ case_review_action : "review_id"
    case_review ||--o{ case_review_addendum : "review_id"
    department ||--o{ case_review : "department_id"
    ed_disposition |o--o| case_review : "ed_disposition_id"
    ip_end_record |o--o| case_review : "end_record_id"
    patient ||--o{ case_review : "patient_id"
    staff |o--o{ case_review : "closed_by_staff_id"
    staff ||--o{ case_review_action : "owner_staff_id"
    staff ||--o{ case_review_addendum : "added_by_staff_id"
```

Stub tables in this diagram: `department` ([platform](platform.md)), `ed_disposition` ([emergency](emergency.md)), `ip_end_record` ([stay-ends](stay-ends.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `case_review_action` | `owner_staff_id` | `staff` | [hr](hr.md) |
| `case_review_addendum` | `added_by_staff_id` | `staff` | [hr](hr.md) |
| `case_review` | `department_id` | `department` | [platform](platform.md) |
| `case_review` | `ed_disposition_id` | `ed_disposition` | [emergency](emergency.md) |
| `case_review` | `end_record_id` | `ip_end_record` | [stay-ends](stay-ends.md) |
| `case_review` | `patient_id` | `patient` | [patients](patients.md) |
| `case_review` | `closed_by_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.
