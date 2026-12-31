<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# workforce-attendance: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/workforce-attendance.prisma`. **2 tables**, 2 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    hr_attendance_import {
        uuid id PK
        varchar_120 file_name
        int added
        int already_there
        int refused
        jsonb refused_rows
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_attendance_punch {
        uuid id PK
        uuid staff_id FK "unique with staff_id+punched_at+device_code"
        timestamptz punched_at "unique with staff_id+punched_at+device_code"
        hr_punch_source source "enum"
        varchar_32 device_code "unique with staff_id+punched_at+device_code"
        uuid import_id FK "nullable"
        varchar_200 reason "nullable"
        uuid recorded_by_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    staff
    hr_attendance_import |o--o{ hr_attendance_punch : "import_id"
    staff ||--o{ hr_attendance_punch : "staff_id"
```

Stub tables in this diagram: `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `hr_attendance_punch` | `staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_punch_source`. Values are in the Prisma schema file.
