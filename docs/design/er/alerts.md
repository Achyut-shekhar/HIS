<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# alerts: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/alerts.prisma`. **4 tables**, 11 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    alert {
        uuid id PK
        varchar_40 kind "unique with kind+source_id"
        varchar_8 severity
        varchar_40 source_kind
        uuid source_id "unique with kind+source_id"
        uuid patient_id FK "nullable"
        uuid unit_id FK "nullable"
        uuid department_id FK "nullable"
        uuid named_staff_id FK "nullable"
        varchar_200 title
        varchar_8 channel
        timestamptz raised_at
        int level
        timestamptz level_started_at
        timestamptz level_due_at "nullable"
        varchar_12 status
        uuid acknowledged_by_staff_id FK "nullable"
        timestamptz acknowledged_at "nullable"
        varchar_500 ack_note "nullable"
        timestamptz settled_at "nullable"
        varchar_20 settled_reason "nullable"
        uuid setting_version_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    alert_ack_setting {
        uuid id PK
        varchar_40 kind
        int level
        int minutes
        timestamptz effective_from
        varchar_300 reason
        uuid set_by_staff_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    alert_event {
        uuid id PK
        uuid alert_id FK
        varchar_14 kind
        int level "nullable"
        timestamptz at
        uuid by_staff_id FK "nullable"
        varchar_500 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    alert_recipient {
        uuid id PK
        uuid alert_id FK "unique with alert_id+staff_id"
        int level
        uuid staff_id FK "unique with alert_id+staff_id"
        timestamptz added_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    department
    patient
    staff
    unit
    alert ||--o{ alert_event : "alert_id"
    alert ||--o{ alert_recipient : "alert_id"
    alert_ack_setting |o--o{ alert : "setting_version_id"
    department |o--o{ alert : "department_id"
    patient |o--o{ alert : "patient_id"
    staff |o--o{ alert : "acknowledged_by_staff_id"
    staff |o--o{ alert : "named_staff_id"
    staff |o--o{ alert_ack_setting : "set_by_staff_id"
    staff |o--o{ alert_event : "by_staff_id"
    staff ||--o{ alert_recipient : "staff_id"
    unit |o--o{ alert : "unit_id"
```

Stub tables in this diagram: `department` ([platform](platform.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `alert_ack_setting` | `set_by_staff_id` | `staff` | [hr](hr.md) |
| `alert_event` | `by_staff_id` | `staff` | [hr](hr.md) |
| `alert_recipient` | `staff_id` | `staff` | [hr](hr.md) |
| `alert` | `department_id` | `department` | [platform](platform.md) |
| `alert` | `patient_id` | `patient` | [patients](patients.md) |
| `alert` | `acknowledged_by_staff_id` | `staff` | [hr](hr.md) |
| `alert` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

None.
