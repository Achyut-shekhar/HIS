<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# facilities-assets: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/facilities-assets.prisma`. **5 tables**, 4 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    fac_asset {
        uuid id PK
        varchar_12 code UK
        fac_asset_kind kind "enum"
        varchar_120 name
        varchar_30 category
        varchar_80 make
        varchar_80 model "nullable"
        varchar_80 serial_number "nullable"
        uuid unit_id FK
        varchar_120 place
        fac_criticality criticality "enum"
        date commissioned_on
        int pm_every_months "nullable"
        int calibration_every_months "nullable"
        fac_asset_status status "enum"
        date retired_on "nullable"
        varchar_500 retired_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_asset_contract {
        uuid id PK
        uuid asset_id FK
        fac_contract_kind kind "enum"
        uuid vendor_id FK "nullable"
        varchar_120 vendor_name "nullable"
        varchar_60 contract_number "nullable"
        date starts_on
        date ends_on
        varchar_500 notes "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_asset_move {
        uuid id PK
        uuid asset_id FK
        uuid from_unit_id
        uuid to_unit_id
        varchar_120 from_place
        varchar_120 to_place
        varchar_500 reason
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_priority_limit {
        uuid id PK
        fac_priority priority UK "enum"
        int assign_within_minutes
        int done_within_minutes
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_priority_limit_history {
        uuid id PK
        fac_priority priority "enum"
        int assign_within_minutes
        int done_within_minutes
        timestamptz effective_from
        varchar_500 reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_breakdown
    fac_calibration
    fac_licence
    fac_pm_record
    fac_request
    fac_statutory_duty
    rad_machine
    unit
    vendor
    fac_asset |o--o{ fac_licence : "asset_id"
    fac_asset |o--o{ fac_request : "asset_id"
    fac_asset |o--o{ fac_statutory_duty : "asset_id"
    fac_asset |o--o| rad_machine : "asset_id"
    fac_asset ||--o{ fac_asset_contract : "asset_id"
    fac_asset ||--o{ fac_asset_move : "asset_id"
    fac_asset ||--o{ fac_calibration : "asset_id"
    fac_asset ||--o{ fac_pm_record : "asset_id"
    fac_asset ||--o| fac_breakdown : "asset_id"
    unit ||--o{ fac_asset : "unit_id"
    vendor |o--o{ fac_asset_contract : "vendor_id"
```

Stub tables in this diagram: `fac_breakdown` ([facilities-upkeep](facilities-upkeep.md)), `fac_calibration` ([facilities-upkeep](facilities-upkeep.md)), `fac_licence` ([facilities-compliance](facilities-compliance.md)), `fac_pm_record` ([facilities-upkeep](facilities-upkeep.md)), `fac_request` ([facilities-requests](facilities-requests.md)), `fac_statutory_duty` ([facilities-compliance](facilities-compliance.md)), `rad_machine` ([radiology](radiology.md)), `unit` ([platform](platform.md)), `vendor` ([pharmacy](pharmacy.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `fac_asset_contract` | `vendor_id` | `vendor` | [pharmacy](pharmacy.md) |
| `fac_asset` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `fac_asset` | `fac_breakdown` | `asset_id` | [facilities-upkeep](facilities-upkeep.md) |
| `fac_asset` | `fac_calibration` | `asset_id` | [facilities-upkeep](facilities-upkeep.md) |
| `fac_asset` | `fac_licence` | `asset_id` | [facilities-compliance](facilities-compliance.md) |
| `fac_asset` | `fac_pm_record` | `asset_id` | [facilities-upkeep](facilities-upkeep.md) |
| `fac_asset` | `fac_request` | `asset_id` | [facilities-requests](facilities-requests.md) |
| `fac_asset` | `fac_statutory_duty` | `asset_id` | [facilities-compliance](facilities-compliance.md) |
| `fac_asset` | `rad_machine` | `asset_id` | [radiology](radiology.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `fac_asset_kind`, `fac_asset_status`, `fac_contract_kind`, `fac_criticality`, `fac_priority`. Values are in the Prisma schema file.
