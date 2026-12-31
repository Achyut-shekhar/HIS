<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# census: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/census.prisma`. **4 tables**, 13 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    census_device_count {
        uuid id PK
        uuid run_id FK "unique with run_id+unit_id+kind"
        uuid unit_id FK "unique with run_id+unit_id+kind"
        varchar_20 kind "unique with run_id+unit_id+kind"
        int patients
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    census_line {
        uuid id PK
        uuid run_id FK "unique with run_id+admission_id"
        uuid admission_id FK "unique with run_id+admission_id"
        uuid bed_stay_id FK
        uuid bed_id FK
        uuid unit_id FK
        uuid bed_class_id FK
        uuid service_id FK
        uuid price_list_id FK
        uuid carried_from_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    census_run {
        uuid id PK
        date census_date "unique with census_date+version"
        int version "unique with census_date+version"
        census_run_status status "enum"
        timestamptz as_of
        timestamptz started_at
        timestamptz heartbeat_at
        timestamptz finished_at "nullable"
        census_trigger triggered_by "enum"
        varchar_300 reason "nullable"
        varchar_40 error_code "nullable"
        int superseded_by "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    census_unit_count {
        uuid id PK
        uuid run_id FK "unique with run_id+unit_id"
        uuid unit_id FK "unique with run_id+unit_id"
        int occupied
        int vacant_clean
        int reserved
        int to_clean
        int cleaning
        int blocked
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    bed
    bed_class
    bed_stay
    billable_service
    price_list
    unit
    admission ||--o{ census_line : "admission_id"
    bed ||--o{ census_line : "bed_id"
    bed_class ||--o{ census_line : "bed_class_id"
    bed_stay ||--o{ census_line : "bed_stay_id"
    billable_service ||--o{ census_line : "service_id"
    census_line |o--o{ census_line : "carried_from_id"
    census_run ||--o{ census_device_count : "run_id"
    census_run ||--o{ census_line : "run_id"
    census_run ||--o{ census_unit_count : "run_id"
    price_list ||--o{ census_line : "price_list_id"
    unit ||--o{ census_device_count : "unit_id"
    unit ||--o{ census_line : "unit_id"
    unit ||--o{ census_unit_count : "unit_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `bed` ([inpatient](inpatient.md)), `bed_class` ([inpatient](inpatient.md)), `bed_stay` ([inpatient](inpatient.md)), `billable_service` ([billing](billing.md)), `price_list` ([billing](billing.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `census_device_count` | `unit_id` | `unit` | [platform](platform.md) |
| `census_line` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `census_line` | `bed_id` | `bed` | [inpatient](inpatient.md) |
| `census_line` | `bed_class_id` | `bed_class` | [inpatient](inpatient.md) |
| `census_line` | `bed_stay_id` | `bed_stay` | [inpatient](inpatient.md) |
| `census_line` | `service_id` | `billable_service` | [billing](billing.md) |
| `census_line` | `price_list_id` | `price_list` | [billing](billing.md) |
| `census_line` | `unit_id` | `unit` | [platform](platform.md) |
| `census_unit_count` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `census_run_status`, `census_trigger`. Values are in the Prisma schema file.
