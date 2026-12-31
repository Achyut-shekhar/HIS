<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# workforce-exit: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/workforce-exit.prisma`. **2 tables**, 2 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    hr_exit_clearance {
        uuid id PK
        uuid exit_id FK "unique with exit_id+item"
        hr_clearance_item item "enum; unique with exit_id+item"
        timestamptz cleared_at "nullable"
        uuid cleared_by_id "nullable"
        hr_clearance_outcome outcome "nullable; enum"
        varchar_300 note "nullable"
        varchar_300 reopen_reason "nullable"
        timestamptz reopened_at "nullable"
        uuid reopened_by_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_staff_exit {
        uuid id PK
        uuid staff_id FK
        hr_exit_kind kind "enum"
        date notice_given_on
        date last_working_date
        varchar_500 note "nullable"
        hr_exit_status status "enum"
        timestamptz access_ends_at
        timestamptz access_ended_at "nullable"
        varchar_300 ended_now_reason "nullable"
        varchar_300 change_reason "nullable"
        varchar_300 withdraw_reason "nullable"
        timestamptz withdrawn_at "nullable"
        uuid withdrawn_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    staff
    hr_staff_exit ||--o{ hr_exit_clearance : "exit_id"
    staff ||--o| hr_staff_exit : "staff_id"
```

Stub tables in this diagram: `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `hr_staff_exit` | `staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_clearance_item`, `hr_clearance_outcome`, `hr_exit_kind`, `hr_exit_status`. Values are in the Prisma schema file.
