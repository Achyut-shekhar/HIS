<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# facilities-cleaning: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/facilities-cleaning.prisma`. **3 tables**, 9 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    fac_clean_area {
        uuid id PK
        uuid unit_id FK
        varchar_80 name
        fac_risk_level risk_level "enum"
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_clean_round {
        uuid id PK
        uuid slot_id FK "nullable; unique with slot_id+round_on"
        uuid area_id FK
        fac_clean_round_kind kind "enum"
        fac_clean_round_state state "enum"
        date round_on "unique with slot_id+round_on"
        timestamptz due_at
        int window_minutes
        timestamptz done_at "nullable"
        uuid done_by_id FK "nullable"
        varchar_300 done_note "nullable"
        timestamptz inspected_at "nullable"
        uuid inspected_by_id FK "nullable"
        varchar_300 inspection_reason "nullable"
        timestamptz cancelled_at "nullable"
        uuid cancelled_by_id FK "nullable"
        varchar_300 cancel_reason "nullable"
        timestamptz missed_at "nullable"
        timestamptz requested_at "nullable"
        uuid requested_by_id FK "nullable"
        fac_clean_urgency urgency "nullable; enum"
        varchar_300 request_reason "nullable"
        uuid redo_of_id FK, UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_clean_slot {
        uuid id PK
        uuid area_id FK
        varchar_5 time_of_day
        fac_clean_slot_kind kind "enum"
        smallint weekday_mask
        int window_minutes
        bool active
        date starts_on
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    staff
    unit
    fac_clean_area ||--o{ fac_clean_round : "area_id"
    fac_clean_area ||--o{ fac_clean_slot : "area_id"
    fac_clean_round |o--o| fac_clean_round : "redo_of_id"
    fac_clean_slot |o--o{ fac_clean_round : "slot_id"
    staff |o--o{ fac_clean_round : "cancelled_by_id"
    staff |o--o{ fac_clean_round : "done_by_id"
    staff |o--o{ fac_clean_round : "inspected_by_id"
    staff |o--o{ fac_clean_round : "requested_by_id"
    unit ||--o{ fac_clean_area : "unit_id"
```

Stub tables in this diagram: `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `fac_clean_area` | `unit_id` | `unit` | [platform](platform.md) |
| `fac_clean_round` | `requested_by_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `fac_clean_round_kind`, `fac_clean_round_state`, `fac_clean_slot_kind`, `fac_clean_urgency`, `fac_risk_level`. Values are in the Prisma schema file.
