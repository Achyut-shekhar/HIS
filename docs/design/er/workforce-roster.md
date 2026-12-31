<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# workforce-roster: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/workforce-roster.prisma`. **5 tables**, 9 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    hr_roster {
        uuid id PK
        uuid unit_id FK "nullable; unique with unit_id+week_start"
        uuid department_id FK "nullable; unique with department_id+week_start"
        date week_start "unique with unit_id+week_start; department_id+week_start"
        hr_roster_status status "enum"
        int version
        timestamptz published_at "nullable"
        uuid published_by_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_roster_ack {
        uuid id PK
        uuid roster_id FK
        date date
        hr_roster_shift shift "enum"
        smallint required
        smallint rostered
        varchar_200 note
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_roster_amendment {
        uuid id PK
        uuid roster_id FK
        varchar_200 reason
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_roster_entry {
        uuid id PK
        uuid roster_id FK "unique with roster_id+staff_id+date+shift"
        uuid staff_id FK "unique with roster_id+staff_id+date+shift"
        date date "unique with roster_id+staff_id+date+shift"
        hr_roster_shift shift "enum; unique with roster_id+staff_id+date+shift"
        timestamptz starts_at
        timestamptz ends_at
        hr_roster_entry_status status "enum"
        hr_roster_entry_source source "enum"
        varchar_200 note "nullable"
        uuid leave_id FK "nullable"
        timestamptz removed_at "nullable"
        uuid removed_by_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_staffing_norm {
        uuid id PK
        int seq UK
        uuid unit_id FK "nullable"
        uuid department_id FK "nullable"
        hr_roster_shift shift "enum"
        smallint patients_per_staff "nullable"
        smallint minimum_staff
        date valid_from
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    department
    hr_leave
    hr_leave_cover
    hr_shift_swap
    staff
    unit
    department |o--o{ hr_roster : "department_id"
    department |o--o{ hr_staffing_norm : "department_id"
    hr_leave |o--o{ hr_roster_entry : "leave_id"
    hr_roster ||--o{ hr_roster_ack : "roster_id"
    hr_roster ||--o{ hr_roster_amendment : "roster_id"
    hr_roster ||--o{ hr_roster_entry : "roster_id"
    hr_roster_entry |o--o| hr_shift_swap : "take_entry_id"
    hr_roster_entry ||--o{ hr_leave_cover : "entry_id"
    hr_roster_entry ||--o| hr_shift_swap : "give_entry_id"
    staff ||--o{ hr_roster_entry : "staff_id"
    unit |o--o{ hr_roster : "unit_id"
    unit |o--o{ hr_staffing_norm : "unit_id"
```

Stub tables in this diagram: `department` ([platform](platform.md)), `hr_leave` ([workforce-leave](workforce-leave.md)), `hr_leave_cover` ([workforce-leave](workforce-leave.md)), `hr_shift_swap` ([workforce-leave](workforce-leave.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `hr_roster_entry` | `leave_id` | `hr_leave` | [workforce-leave](workforce-leave.md) |
| `hr_roster_entry` | `staff_id` | `staff` | [hr](hr.md) |
| `hr_roster` | `department_id` | `department` | [platform](platform.md) |
| `hr_roster` | `unit_id` | `unit` | [platform](platform.md) |
| `hr_staffing_norm` | `department_id` | `department` | [platform](platform.md) |
| `hr_staffing_norm` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `hr_roster_entry` | `hr_leave_cover` | `entry_id` | [workforce-leave](workforce-leave.md) |
| `hr_roster_entry` | `hr_shift_swap` | `take_entry_id` | [workforce-leave](workforce-leave.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_roster_entry_source`, `hr_roster_entry_status`, `hr_roster_shift`, `hr_roster_status`. Values are in the Prisma schema file.
