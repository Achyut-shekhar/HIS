<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# packages: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/packages.prisma`. **8 tables**, 18 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    billing_package {
        uuid id PK
        varchar_24 code UK
        varchar_80 name
        varchar_500 description "nullable"
        varchar_8 status
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_package_change {
        uuid id PK
        varchar_18 op
        uuid package_id FK "nullable"
        varchar_24 code "nullable"
        int package_version "nullable"
        jsonb body
        varchar_300 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_package_inclusion {
        uuid id PK
        uuid version_id FK
        varchar_9 kind
        uuid service_id FK "nullable"
        varchar_14 category "nullable"
        bigint limit_value "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_package_price {
        uuid id PK
        uuid package_id FK
        uuid price_list_id FK
        bigint price_paise
        date valid_from
        date valid_to "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_package_version {
        uuid id PK
        uuid package_id FK "unique with package_id+version_no"
        int version_no "unique with package_id+version_no"
        date valid_from
        int bed_days
        varchar_12 bed_class
        varchar_500 exclusions_note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_admission_package {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        uuid package_id FK
        uuid package_version_id FK
        uuid price_list_id FK
        bigint price_paise
        varchar_8 status
        varchar_300 reason
        timestamptz activated_at "nullable"
        timestamptz ended_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_package_change {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        varchar_6 operation
        uuid admission_package_id FK
        varchar_300 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_payer_change {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        uuid from_price_list_id FK
        uuid to_price_list_id FK
        varchar_300 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    billable_service
    ip_bill
    patient
    price_list
    admission ||--o| ip_admission_package : "admission_id"
    admission ||--o| ip_package_change : "admission_id"
    admission ||--o| ip_payer_change : "admission_id"
    billable_service |o--o{ billing_package_inclusion : "service_id"
    billing_package |o--o| billing_package_change : "package_id"
    billing_package ||--o{ billing_package_price : "package_id"
    billing_package ||--o{ billing_package_version : "package_id"
    billing_package ||--o{ ip_admission_package : "package_id"
    billing_package_version ||--o{ billing_package_inclusion : "version_id"
    billing_package_version ||--o{ ip_admission_package : "package_version_id"
    ip_admission_package |o--o{ ip_bill : "admission_package_id"
    ip_admission_package ||--o{ ip_package_change : "admission_package_id"
    patient ||--o{ ip_admission_package : "patient_id"
    patient ||--o{ ip_package_change : "patient_id"
    patient ||--o{ ip_payer_change : "patient_id"
    price_list ||--o{ billing_package_price : "price_list_id"
    price_list ||--o{ ip_admission_package : "price_list_id"
    price_list ||--o{ ip_payer_change : "from_price_list_id"
    price_list ||--o{ ip_payer_change : "to_price_list_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `billable_service` ([billing](billing.md)), `ip_bill` ([billing](billing.md)), `patient` ([patients](patients.md)), `price_list` ([billing](billing.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `billing_package_inclusion` | `service_id` | `billable_service` | [billing](billing.md) |
| `billing_package_price` | `price_list_id` | `price_list` | [billing](billing.md) |
| `ip_admission_package` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_admission_package` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_admission_package` | `price_list_id` | `price_list` | [billing](billing.md) |
| `ip_package_change` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_package_change` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_payer_change` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_payer_change` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_payer_change` | `to_price_list_id` | `price_list` | [billing](billing.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `ip_admission_package` | `ip_bill` | `admission_package_id` | [billing](billing.md) |
