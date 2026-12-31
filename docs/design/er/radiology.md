<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# radiology: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/radiology.prisma`. **9 tables**, 17 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    rad_booking {
        uuid id PK
        varchar_15 accession UK
        int version
        rad_booking_status status "enum"
        uuid order_item_id FK
        uuid encounter_id FK
        uuid patient_id FK
        uuid machine_id FK
        uuid definition_version_id FK
        int slot_minutes
        timestamptz starts_at
        timestamptz ends_at
        varchar_200 cancel_reason "nullable"
        timestamptz cancelled_at "nullable"
        uuid cancelled_by_id "nullable"
        timestamptz no_show_at "nullable"
        uuid no_show_by_id "nullable"
        timestamptz id_checked_at "nullable"
        uuid id_checked_by_id "nullable"
        timestamptz consent_at "nullable"
        uuid consent_by_id "nullable"
        timestamptz started_at "nullable"
        uuid started_by_id "nullable"
        timestamptz finished_at "nullable"
        uuid finished_by_id "nullable"
        numeric_14_4 contrast_creatinine "nullable"
        timestamptz contrast_creatinine_at "nullable"
        uuid contrast_lab_result_id "nullable"
        int contrast_report_version "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_critical_entry {
        uuid id PK
        uuid booking_id FK
        uuid report_version_id FK
        uuid encounter_id
        uuid patient_id FK
        uuid ordering_doctor_staff_id
        uuid released_by_id
        timestamptz opened_at
        timestamptz closed_at "nullable"
        uuid closed_by_id "nullable"
        lab_closure_kind closed_how "nullable; enum"
        varchar_80 to_name "nullable"
        varchar_60 to_role "nullable"
        lab_communication_how how "nullable; enum"
        timestamptz told_at "nullable"
        bool read_back "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_definition_version {
        uuid id PK
        uuid definition_id FK "unique with definition_id+version"
        int version "unique with definition_id+version"
        rad_definition_status status "enum"
        date effective_from
        int slot_minutes
        bool uses_contrast
        varchar_500 preparation "nullable"
        varchar_1000 template_technique
        varchar_8000 template_findings
        varchar_2000 template_impression
        varchar_300 note "nullable"
        uuid approval_request_id UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_machine {
        uuid id PK
        varchar_12 code UK
        varchar_60 name
        rad_modality modality "enum"
        bool active
        int version
        uuid asset_id FK, UK "nullable"
        timestamptz out_of_service_since "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_machine_block {
        uuid id PK
        uuid machine_id FK
        rad_block_kind kind "enum"
        uuid booking_id FK, UK "nullable"
        uuid downtime_id FK, UK "nullable"
        timestamptz starts_at
        timestamptz ends_at
        bool active
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_machine_downtime {
        uuid id PK
        uuid machine_id FK
        int version
        timestamptz starts_at
        timestamptz ends_at
        varchar_200 reason
        timestamptz ended_at "nullable"
        uuid ended_by_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_report_draft {
        uuid id PK
        uuid booking_id FK, UK
        int version
        varchar_1000 technique
        varchar_8000 findings
        varchar_2000 impression
        bool critical
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_report_version {
        uuid id PK
        uuid booking_id FK "unique with booking_id+version_no"
        int version_no "unique with booking_id+version_no"
        varchar_200 reason "nullable"
        varchar_1000 technique
        varchar_8000 findings
        varchar_2000 impression
        bool critical
        uuid released_by_id
        timestamptz released_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rad_study_definition {
        uuid id PK
        uuid service_id FK, UK
        rad_modality modality "enum"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billable_service
    clinical_order_item
    encounter
    fac_asset
    patient
    billable_service ||--o| rad_study_definition : "service_id"
    clinical_order_item ||--o| rad_booking : "order_item_id"
    encounter ||--o{ rad_booking : "encounter_id"
    fac_asset |o--o| rad_machine : "asset_id"
    patient ||--o{ rad_booking : "patient_id"
    patient ||--o{ rad_critical_entry : "patient_id"
    rad_booking |o--o| rad_machine_block : "booking_id"
    rad_booking ||--o{ rad_report_version : "booking_id"
    rad_booking ||--o| rad_critical_entry : "booking_id"
    rad_booking ||--o| rad_report_draft : "booking_id"
    rad_definition_version ||--o{ rad_booking : "definition_version_id"
    rad_machine ||--o{ rad_booking : "machine_id"
    rad_machine ||--o{ rad_machine_block : "machine_id"
    rad_machine ||--o{ rad_machine_downtime : "machine_id"
    rad_machine_downtime |o--o| rad_machine_block : "downtime_id"
    rad_report_version ||--o{ rad_critical_entry : "report_version_id"
    rad_study_definition ||--o{ rad_definition_version : "definition_id"
```

Stub tables in this diagram: `billable_service` ([billing](billing.md)), `clinical_order_item` ([opd](opd.md)), `encounter` ([opd](opd.md)), `fac_asset` ([facilities-assets](facilities-assets.md)), `patient` ([patients](patients.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `rad_booking` | `order_item_id` | `clinical_order_item` | [opd](opd.md) |
| `rad_booking` | `encounter_id` | `encounter` | [opd](opd.md) |
| `rad_booking` | `patient_id` | `patient` | [patients](patients.md) |
| `rad_critical_entry` | `patient_id` | `patient` | [patients](patients.md) |
| `rad_machine` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `rad_study_definition` | `service_id` | `billable_service` | [billing](billing.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `lab_closure_kind`, `lab_communication_how`, `rad_block_kind`, `rad_booking_status`, `rad_definition_status`, `rad_modality`. Values are in the Prisma schema file.
