<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# facilities-compliance: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/facilities-compliance.prisma`. **6 tables**, 18 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    fac_compliance_alert {
        uuid id PK
        fac_alert_subject subject_kind "enum"
        uuid licence_id FK "nullable; unique with licence_id+due_on+threshold"
        uuid duty_id FK "nullable; unique with duty_id+due_on+threshold"
        date due_on "unique with licence_id+due_on+threshold; duty_id+due_on+threshold"
        fac_alert_threshold threshold "enum; unique with licence_id+due_on+threshold; duty_id+due_on+threshold"
        date raised_on
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_licence {
        uuid id PK
        fac_licence_kind kind "enum"
        varchar_120 name
        varchar_120 authority
        uuid unit_id FK "nullable"
        uuid asset_id FK "nullable"
        uuid owner_id FK "nullable"
        int lead_days
        fac_licence_state state "enum"
        timestamptz surrendered_at "nullable"
        uuid surrendered_by_id FK "nullable"
        varchar_300 surrender_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_licence_renewal {
        uuid id PK
        uuid licence_id FK
        fac_renewal_status status "enum"
        date applied_on
        varchar_80 application_ref
        varchar_500 note "nullable"
        timestamptz started_at
        uuid started_by_id FK
        timestamptz closed_at "nullable"
        uuid closed_by_id FK "nullable"
        varchar_300 abandon_reason "nullable"
        uuid term_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_licence_term {
        uuid id PK
        uuid licence_id FK
        varchar_80 licence_number
        date valid_from
        date valid_until "nullable"
        varchar_200 no_expiry_reason "nullable"
        varchar_200 filed_at
        timestamptz recorded_at
        uuid recorded_by_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_statutory_done {
        uuid id PK
        uuid duty_id FK
        date done_on
        varchar_120 reference
        varchar_500 note "nullable"
        varchar_200 filed_at "nullable"
        timestamptz recorded_at
        uuid recorded_by_id FK
        date due_on_before
        date due_on_after "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_statutory_duty {
        uuid id PK
        varchar_120 name
        fac_duty_kind kind "enum"
        uuid unit_id FK "nullable"
        uuid asset_id FK "nullable"
        uuid owner_id FK "nullable"
        int lead_days
        int frequency_months "nullable"
        fac_duty_mode mode "enum"
        date first_due_on
        date due_on "nullable"
        timestamptz due_set_at
        bool active
        timestamptz deactivated_at "nullable"
        uuid deactivated_by_id FK "nullable"
        varchar_300 deactivated_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_asset
    staff
    unit
    fac_asset |o--o{ fac_licence : "asset_id"
    fac_asset |o--o{ fac_statutory_duty : "asset_id"
    fac_licence |o--o{ fac_compliance_alert : "licence_id"
    fac_licence ||--o{ fac_licence_term : "licence_id"
    fac_licence ||--o| fac_licence_renewal : "licence_id"
    fac_licence_term |o--o{ fac_licence_renewal : "term_id"
    fac_statutory_duty |o--o{ fac_compliance_alert : "duty_id"
    fac_statutory_duty ||--o{ fac_statutory_done : "duty_id"
    staff |o--o{ fac_licence : "owner_id"
    staff |o--o{ fac_licence : "surrendered_by_id"
    staff |o--o{ fac_licence_renewal : "closed_by_id"
    staff |o--o{ fac_statutory_duty : "deactivated_by_id"
    staff |o--o{ fac_statutory_duty : "owner_id"
    staff ||--o{ fac_licence_renewal : "started_by_id"
    staff ||--o{ fac_licence_term : "recorded_by_id"
    staff ||--o{ fac_statutory_done : "recorded_by_id"
    unit |o--o{ fac_licence : "unit_id"
    unit |o--o{ fac_statutory_duty : "unit_id"
```

Stub tables in this diagram: `fac_asset` ([facilities-assets](facilities-assets.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `fac_licence_renewal` | `closed_by_id` | `staff` | [hr](hr.md) |
| `fac_licence_term` | `recorded_by_id` | `staff` | [hr](hr.md) |
| `fac_licence` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `fac_licence` | `surrendered_by_id` | `staff` | [hr](hr.md) |
| `fac_licence` | `unit_id` | `unit` | [platform](platform.md) |
| `fac_statutory_done` | `recorded_by_id` | `staff` | [hr](hr.md) |
| `fac_statutory_duty` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `fac_statutory_duty` | `deactivated_by_id` | `staff` | [hr](hr.md) |
| `fac_statutory_duty` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `fac_alert_subject`, `fac_alert_threshold`, `fac_duty_kind`, `fac_duty_mode`, `fac_licence_kind`, `fac_licence_state`, `fac_renewal_status`. Values are in the Prisma schema file.
