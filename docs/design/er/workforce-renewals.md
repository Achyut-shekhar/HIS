<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# workforce-renewals: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/workforce-renewals.prisma`. **1 tables**, 1 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    hr_renewal_alert {
        uuid id PK
        hr_renewal_kind kind "enum; unique with kind+subject_id+threshold"
        uuid subject_id "unique with kind+subject_id+threshold"
        uuid staff_id FK
        hr_renewal_threshold threshold "enum; unique with kind+subject_id+threshold"
        date valid_until
        date raised_on
        date resolved_on "nullable"
        uuid acknowledged_by_id "nullable"
        timestamptz acknowledged_at "nullable"
        varchar_300 ack_note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    staff
    staff ||--o{ hr_renewal_alert : "staff_id"
```

Stub tables in this diagram: `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `hr_renewal_alert` | `staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_renewal_kind`, `hr_renewal_threshold`. Values are in the Prisma schema file.
