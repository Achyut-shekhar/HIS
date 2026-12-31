<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# stores-masters: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/stores-masters.prisma`. **7 tables**, 12 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    pharmacy_approval_limit {
        uuid id PK
        varchar_40 role_code
        varchar_16 scope
        bigint max_paise "nullable"
        date valid_from
        date valid_to "nullable"
        uuid change_id FK, UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_limit_change {
        uuid id PK
        varchar_40 role_code "unique with role_code+scope"
        varchar_16 scope "unique with role_code+scope"
        bigint max_paise "nullable"
        date valid_from
        varchar_300 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_limited_amount {
        uuid id PK
        varchar_40 kind "unique with kind+subject_id"
        uuid subject_id "unique with kind+subject_id"
        bigint amount_paise
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_non_formulary_use {
        uuid id PK
        uuid patient_id FK
        uuid encounter_id FK "unique with encounter_id+item_id"
        varchar_9 encounter_kind
        uuid item_id FK "unique with encounter_id+item_id"
        varchar_500 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_rate_contract {
        uuid id PK
        uuid vendor_id FK
        uuid item_id FK
        int pack_size
        bigint rate_pack_paise
        date valid_from
        date valid_to "nullable"
        uuid change_id FK, UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_rate_contract_change {
        uuid id PK
        varchar_6 op
        uuid contract_id FK "nullable"
        uuid vendor_id FK
        uuid item_id FK
        int pack_size "nullable"
        bigint rate_pack_paise "nullable"
        date valid_from "nullable"
        date valid_to "nullable"
        varchar_300 note "nullable"
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_reorder_level {
        uuid id PK
        uuid store_id FK "unique with store_id+item_id"
        uuid item_id FK "unique with store_id+item_id"
        int reorder_level
        int max_level
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    drug_item
    encounter
    patient
    pharmacy_purchase_order_line
    pharmacy_store
    vendor
    drug_item ||--o{ pharmacy_non_formulary_use : "item_id"
    drug_item ||--o{ pharmacy_rate_contract : "item_id"
    drug_item ||--o{ pharmacy_rate_contract_change : "item_id"
    drug_item ||--o{ pharmacy_reorder_level : "item_id"
    encounter ||--o{ pharmacy_non_formulary_use : "encounter_id"
    patient ||--o{ pharmacy_non_formulary_use : "patient_id"
    pharmacy_limit_change |o--o| pharmacy_approval_limit : "change_id"
    pharmacy_rate_contract |o--o| pharmacy_rate_contract_change : "contract_id"
    pharmacy_rate_contract ||--o{ pharmacy_purchase_order_line : "contract_id"
    pharmacy_rate_contract_change |o--o| pharmacy_rate_contract : "change_id"
    pharmacy_store ||--o{ pharmacy_reorder_level : "store_id"
    vendor ||--o{ pharmacy_rate_contract : "vendor_id"
    vendor ||--o{ pharmacy_rate_contract_change : "vendor_id"
```

Stub tables in this diagram: `drug_item` ([pharmacy](pharmacy.md)), `encounter` ([opd](opd.md)), `patient` ([patients](patients.md)), `pharmacy_purchase_order_line` ([purchasing](purchasing.md)), `pharmacy_store` ([pharmacy](pharmacy.md)), `vendor` ([pharmacy](pharmacy.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `pharmacy_non_formulary_use` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_non_formulary_use` | `encounter_id` | `encounter` | [opd](opd.md) |
| `pharmacy_non_formulary_use` | `patient_id` | `patient` | [patients](patients.md) |
| `pharmacy_rate_contract_change` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_rate_contract_change` | `vendor_id` | `vendor` | [pharmacy](pharmacy.md) |
| `pharmacy_rate_contract` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_rate_contract` | `vendor_id` | `vendor` | [pharmacy](pharmacy.md) |
| `pharmacy_reorder_level` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_reorder_level` | `store_id` | `pharmacy_store` | [pharmacy](pharmacy.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `pharmacy_rate_contract` | `pharmacy_purchase_order_line` | `contract_id` | [purchasing](purchasing.md) |
