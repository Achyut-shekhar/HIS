<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# incidents: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/incidents.prisma`. **3 tables**, 13 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    qa_incident {
        uuid id PK
        varchar_24 number UK
        uuid reported_by_staff_id FK
        timestamptz reported_at
        timestamptz occurred_at
        uuid unit_id FK
        varchar_24 category
        varchar_4000 description
        varchar_2000 immediate_action "nullable"
        varchar_10 reporter_harm
        uuid patient_id FK "nullable"
        varchar_20 patient_uhid_entered "nullable"
        varchar_18 status
        varchar_10 graded_harm "nullable"
        varchar_24 graded_category "nullable"
        uuid graded_by_staff_id FK "nullable"
        timestamptz graded_at "nullable"
        bool serious
        uuid investigator_staff_id FK "nullable"
        date investigation_due_on "nullable"
        varchar_4000 findings "nullable"
        text_array contributing_factors
        uuid findings_by_staff_id FK "nullable"
        timestamptz findings_at "nullable"
        varchar_2000 closure_note "nullable"
        uuid closed_by_staff_id FK "nullable"
        timestamptz closed_at "nullable"
        varchar_500 declined_reason "nullable"
        uuid duplicate_of_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    qa_incident_action {
        uuid id PK
        uuid incident_id FK
        varchar_1000 description
        uuid owner_staff_id FK
        date due_on
        varchar_8 status
        varchar_500 done_note "nullable"
        timestamptz done_at "nullable"
        varchar_500 dropped_reason "nullable"
        uuid dropped_by_staff_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    qa_incident_event {
        uuid id PK
        uuid incident_id FK
        varchar_22 kind
        timestamptz at
        uuid by_staff_id FK
        varchar_1000 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient
    staff
    unit
    patient |o--o{ qa_incident : "patient_id"
    qa_incident |o--o{ qa_incident : "duplicate_of_id"
    qa_incident ||--o{ qa_incident_action : "incident_id"
    qa_incident ||--o{ qa_incident_event : "incident_id"
    staff |o--o{ qa_incident : "closed_by_staff_id"
    staff |o--o{ qa_incident : "findings_by_staff_id"
    staff |o--o{ qa_incident : "graded_by_staff_id"
    staff |o--o{ qa_incident : "investigator_staff_id"
    staff |o--o{ qa_incident_action : "dropped_by_staff_id"
    staff ||--o{ qa_incident : "reported_by_staff_id"
    staff ||--o{ qa_incident_action : "owner_staff_id"
    staff ||--o{ qa_incident_event : "by_staff_id"
    unit ||--o{ qa_incident : "unit_id"
```

Stub tables in this diagram: `patient` ([patients](patients.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `qa_incident_action` | `dropped_by_staff_id` | `staff` | [hr](hr.md) |
| `qa_incident_event` | `by_staff_id` | `staff` | [hr](hr.md) |
| `qa_incident` | `patient_id` | `patient` | [patients](patients.md) |
| `qa_incident` | `closed_by_staff_id` | `staff` | [hr](hr.md) |
| `qa_incident` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

None.
