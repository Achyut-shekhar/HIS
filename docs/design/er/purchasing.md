<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# purchasing: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/purchasing.prisma`. **3 tables**, 8 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    pharmacy_purchase_order {
        uuid id PK
        varchar_30 number UK
        varchar_15 status
        uuid vendor_id FK
        uuid store_id FK
        date order_date
        date expected_date
        varchar_300 note "nullable"
        bigint total_paise
        varchar_200 closed_reason "nullable"
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_purchase_order_line {
        uuid id PK
        uuid order_id FK "unique with order_id+item_id"
        uuid item_id FK "unique with order_id+item_id"
        uuid contract_id FK
        int packs
        int pack_size
        bigint rate_pack_paise
        int accepted_packs
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_receipt_batch {
        uuid id PK
        uuid receipt_id FK "unique with receipt_id+order_line_id+batch_no"
        uuid order_line_id FK "unique with receipt_id+order_line_id+batch_no"
        varchar_30 batch_no "unique with receipt_id+order_line_id+batch_no"
        date expiry_date
        bigint mrp_pack_paise
        int accepted_packs
        int damaged_packs
        int excess_packs
        int rejected_packs
        uuid receipt_line_id FK, UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    drug_item
    goods_receipt
    goods_receipt_line
    pharmacy_rate_contract
    pharmacy_store
    vendor
    drug_item ||--o{ pharmacy_purchase_order_line : "item_id"
    goods_receipt ||--o{ pharmacy_receipt_batch : "receipt_id"
    goods_receipt_line |o--o| pharmacy_receipt_batch : "receipt_line_id"
    pharmacy_purchase_order |o--o{ goods_receipt : "order_id"
    pharmacy_purchase_order ||--o{ pharmacy_purchase_order_line : "order_id"
    pharmacy_purchase_order_line ||--o{ pharmacy_receipt_batch : "order_line_id"
    pharmacy_rate_contract ||--o{ pharmacy_purchase_order_line : "contract_id"
    pharmacy_store ||--o{ pharmacy_purchase_order : "store_id"
    vendor ||--o{ pharmacy_purchase_order : "vendor_id"
```

Stub tables in this diagram: `drug_item` ([pharmacy](pharmacy.md)), `goods_receipt` ([pharmacy](pharmacy.md)), `goods_receipt_line` ([pharmacy](pharmacy.md)), `pharmacy_rate_contract` ([stores-masters](stores-masters.md)), `pharmacy_store` ([pharmacy](pharmacy.md)), `vendor` ([pharmacy](pharmacy.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `pharmacy_purchase_order_line` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_purchase_order_line` | `contract_id` | `pharmacy_rate_contract` | [stores-masters](stores-masters.md) |
| `pharmacy_purchase_order` | `store_id` | `pharmacy_store` | [pharmacy](pharmacy.md) |
| `pharmacy_purchase_order` | `vendor_id` | `vendor` | [pharmacy](pharmacy.md) |
| `pharmacy_receipt_batch` | `receipt_id` | `goods_receipt` | [pharmacy](pharmacy.md) |
| `pharmacy_receipt_batch` | `receipt_line_id` | `goods_receipt_line` | [pharmacy](pharmacy.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `pharmacy_purchase_order` | `goods_receipt` | `order_id` | [pharmacy](pharmacy.md) |
