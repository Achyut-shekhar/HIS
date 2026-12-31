<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# workforce-leave: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/workforce-leave.prisma`. **3 tables**, 8 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    hr_leave {
        uuid id PK
        uuid staff_id FK
        hr_leave_type type "enum"
        date from_date
        date to_date
        varchar_500 reason "nullable"
        hr_leave_status status "enum"
        uuid decided_by_id "nullable"
        timestamptz decided_at "nullable"
        varchar_200 cancel_reason "nullable"
        uuid cancelled_by_id "nullable"
        timestamptz cancelled_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_leave_cover {
        uuid id PK
        uuid leave_id FK "unique with leave_id+entry_id"
        uuid entry_id FK "unique with leave_id+entry_id"
        uuid cover_staff_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_shift_swap {
        uuid id PK
        uuid give_entry_id FK
        uuid take_entry_id FK "nullable"
        uuid proposer_staff_id FK
        uuid partner_staff_id FK
        hr_swap_status status "enum"
        varchar_200 decline_note "nullable"
        timestamptz agreed_at "nullable"
        uuid agreed_by_id "nullable"
        uuid decided_by_id "nullable"
        timestamptz decided_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_roster_entry
    staff
    hr_leave |o--o{ hr_roster_entry : "leave_id"
    hr_leave ||--o{ hr_leave_cover : "leave_id"
    hr_roster_entry |o--o| hr_shift_swap : "take_entry_id"
    hr_roster_entry ||--o{ hr_leave_cover : "entry_id"
    hr_roster_entry ||--o| hr_shift_swap : "give_entry_id"
    staff ||--o{ hr_leave : "staff_id"
    staff ||--o{ hr_leave_cover : "cover_staff_id"
    staff ||--o{ hr_shift_swap : "partner_staff_id"
    staff ||--o{ hr_shift_swap : "proposer_staff_id"
```

Stub tables in this diagram: `hr_roster_entry` ([workforce-roster](workforce-roster.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `hr_leave_cover` | `entry_id` | `hr_roster_entry` | [workforce-roster](workforce-roster.md) |
| `hr_leave_cover` | `cover_staff_id` | `staff` | [hr](hr.md) |
| `hr_leave` | `staff_id` | `staff` | [hr](hr.md) |
| `hr_shift_swap` | `take_entry_id` | `hr_roster_entry` | [workforce-roster](workforce-roster.md) |
| `hr_shift_swap` | `partner_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `hr_leave` | `hr_roster_entry` | `leave_id` | [workforce-roster](workforce-roster.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_leave_status`, `hr_leave_type`, `hr_swap_status`. Values are in the Prisma schema file.
