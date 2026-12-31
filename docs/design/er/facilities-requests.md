<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# facilities-requests: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/facilities-requests.prisma`. **4 tables**, 10 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    fac_request {
        uuid id PK
        varchar_20 number UK
        fac_request_state state "enum"
        fac_priority priority "enum"
        fac_priority suggested_priority "enum"
        fac_request_category category "enum"
        uuid unit_id FK
        varchar_120 place
        varchar_1000 description
        uuid asset_id FK "nullable"
        timestamptz raised_at
        uuid raised_by_id FK
        uuid assignee_id FK "nullable"
        timestamptz assigned_at "nullable"
        timestamptz started_at "nullable"
        timestamptz waiting_for_parts_since "nullable"
        timestamptz done_at "nullable"
        uuid done_by_id FK "nullable"
        varchar_1000 action_taken "nullable"
        varchar_500 parts_note "nullable"
        timestamptz closed_at "nullable"
        uuid closed_by_id FK "nullable"
        bool closed_without_sign_off
        int reopen_count
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_request_escalation {
        uuid id PK
        uuid request_id FK "unique with request_id+kind"
        fac_overdue_kind kind "enum; unique with request_id+kind"
        timestamptz escalated_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_request_event {
        uuid id PK
        uuid request_id FK
        fac_request_event_kind kind "enum"
        timestamptz at
        uuid by_id FK "nullable"
        fac_request_state from_state "nullable; enum"
        fac_request_state to_state "nullable; enum"
        varchar_1000 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_request_photo {
        uuid id PK
        uuid request_id FK, UK
        varchar_20 media_type
        bytea bytes
        int byte_size
        char_64 sha256
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_asset
    fac_breakdown
    staff
    unit
    fac_asset |o--o{ fac_request : "asset_id"
    fac_request |o--o{ fac_breakdown : "request_id"
    fac_request ||--o{ fac_request_escalation : "request_id"
    fac_request ||--o{ fac_request_event : "request_id"
    fac_request ||--o| fac_request_photo : "request_id"
    staff |o--o{ fac_request : "assignee_id"
    staff |o--o{ fac_request : "closed_by_id"
    staff |o--o{ fac_request : "done_by_id"
    staff |o--o{ fac_request_event : "by_id"
    staff ||--o{ fac_request : "raised_by_id"
    unit ||--o{ fac_request : "unit_id"
```

Stub tables in this diagram: `fac_asset` ([facilities-assets](facilities-assets.md)), `fac_breakdown` ([facilities-upkeep](facilities-upkeep.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `fac_request_event` | `by_id` | `staff` | [hr](hr.md) |
| `fac_request` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `fac_request` | `closed_by_id` | `staff` | [hr](hr.md) |
| `fac_request` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `fac_request` | `fac_breakdown` | `request_id` | [facilities-upkeep](facilities-upkeep.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `fac_overdue_kind`, `fac_priority`, `fac_request_category`, `fac_request_event_kind`, `fac_request_state`. Values are in the Prisma schema file.
