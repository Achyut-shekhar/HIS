<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# facilities-waste: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/facilities-waste.prisma`. **5 tables**, 10 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    fac_waste_entry {
        uuid id PK
        uuid unit_id FK
        date entry_date
        fac_waste_category category "enum"
        int bags
        int grams
        timestamptz recorded_at
        uuid recorded_by_id FK
        timestamptz voided_at "nullable"
        uuid voided_by_id FK "nullable"
        varchar_300 void_reason "nullable"
        uuid replaces_id FK, UK "nullable"
        uuid handover_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_waste_handover {
        uuid id PK
        varchar_20 number UK
        uuid operator_id FK
        date handover_date
        timestamptz handed_over_at
        uuid handed_over_by_id FK
        varchar_20 vehicle_no
        varchar_80 collector_name
        varchar_60 manifest_no "nullable"
        int operator_grams "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_waste_handover_line {
        uuid id PK
        uuid handover_id FK "unique with handover_id+category"
        fac_waste_category category "enum; unique with handover_id+category"
        int bags
        int grams
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_waste_left_out {
        uuid id PK
        uuid handover_id FK "unique with handover_id+entry_id"
        uuid entry_id FK "unique with handover_id+entry_id"
        varchar_300 reason
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_waste_operator {
        uuid id PK
        varchar_120 name
        varchar_60 authorisation_no
        date authorised_until
        varchar_24 phone "nullable"
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    staff
    unit
    fac_waste_entry |o--o| fac_waste_entry : "replaces_id"
    fac_waste_entry ||--o{ fac_waste_left_out : "entry_id"
    fac_waste_handover |o--o{ fac_waste_entry : "handover_id"
    fac_waste_handover ||--o{ fac_waste_handover_line : "handover_id"
    fac_waste_handover ||--o{ fac_waste_left_out : "handover_id"
    fac_waste_operator ||--o{ fac_waste_handover : "operator_id"
    staff |o--o{ fac_waste_entry : "voided_by_id"
    staff ||--o{ fac_waste_entry : "recorded_by_id"
    staff ||--o{ fac_waste_handover : "handed_over_by_id"
    unit ||--o{ fac_waste_entry : "unit_id"
```

Stub tables in this diagram: `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `fac_waste_entry` | `voided_by_id` | `staff` | [hr](hr.md) |
| `fac_waste_entry` | `unit_id` | `unit` | [platform](platform.md) |
| `fac_waste_handover` | `handed_over_by_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `fac_waste_category`. Values are in the Prisma schema file.
