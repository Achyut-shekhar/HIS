<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# facilities-upkeep: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/facilities-upkeep.prisma`. **3 tables**, 7 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    fac_breakdown {
        uuid id PK
        uuid asset_id FK
        timestamptz started_at
        varchar_1000 description
        uuid request_id FK "nullable"
        uuid calibration_id FK "nullable"
        timestamptz expected_back_at "nullable"
        timestamptz repaired_at "nullable"
        varchar_1000 action_taken "nullable"
        fac_done_by_kind done_by_kind "nullable; enum"
        uuid done_by_staff_id FK "nullable"
        varchar_120 vendor_name "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_calibration {
        uuid id PK
        uuid asset_id FK
        date done_on
        varchar_120 agency
        varchar_60 certificate_no
        fac_calibration_result result "enum"
        date valid_until "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_pm_record {
        uuid id PK
        uuid asset_id FK
        date done_on
        fac_done_by_kind done_by_kind "enum"
        uuid done_by_staff_id FK "nullable"
        varchar_120 vendor_name "nullable"
        varchar_1000 notes
        fac_pm_result result "enum"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    fac_asset
    fac_request
    staff
    fac_asset ||--o{ fac_calibration : "asset_id"
    fac_asset ||--o{ fac_pm_record : "asset_id"
    fac_asset ||--o| fac_breakdown : "asset_id"
    fac_calibration |o--o{ fac_breakdown : "calibration_id"
    fac_request |o--o{ fac_breakdown : "request_id"
    staff |o--o{ fac_breakdown : "done_by_staff_id"
    staff |o--o{ fac_pm_record : "done_by_staff_id"
```

Stub tables in this diagram: `fac_asset` ([facilities-assets](facilities-assets.md)), `fac_request` ([facilities-requests](facilities-requests.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `fac_breakdown` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `fac_breakdown` | `request_id` | `fac_request` | [facilities-requests](facilities-requests.md) |
| `fac_breakdown` | `done_by_staff_id` | `staff` | [hr](hr.md) |
| `fac_calibration` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `fac_pm_record` | `asset_id` | `fac_asset` | [facilities-assets](facilities-assets.md) |
| `fac_pm_record` | `done_by_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `fac_calibration_result`, `fac_done_by_kind`, `fac_pm_result`. Values are in the Prisma schema file.
