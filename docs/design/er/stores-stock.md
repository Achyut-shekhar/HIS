<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# stores-stock: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/stores-stock.prisma`. **9 tables**, 22 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    pharmacy_adjustment_line {
        uuid id PK
        uuid adjustment_id FK "unique with adjustment_id+batch_id"
        uuid batch_id FK "unique with adjustment_id+batch_id"
        int difference_units
        varchar_15 reason
        varchar_200 note "nullable"
        bigint value_paise
        uuid count_line_id FK "nullable"
        uuid issue_row_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_count_line {
        uuid id PK
        uuid count_id FK "unique with count_id+batch_id"
        uuid batch_id FK "unique with count_id+batch_id"
        int counted_units "nullable"
        timestamptz counted_at "nullable"
        int system_units "nullable"
        varchar_15 reason "nullable"
        varchar_200 note "nullable"
        timestamptz revealed_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_count_unrecorded {
        uuid id PK
        uuid count_id FK "unique with count_id+item_id+batch_no"
        uuid item_id FK "unique with count_id+item_id+batch_no"
        varchar_30 batch_no "unique with count_id+item_id+batch_no"
        date expiry_date
        int units
        varchar_200 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_indent {
        uuid id PK
        varchar_30 number UK
        uuid unit_id FK
        varchar_13 status
        varchar_300 note "nullable"
        varchar_200 cancel_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_indent_line {
        uuid id PK
        uuid indent_id FK "unique with indent_id+item_id"
        uuid item_id FK "unique with indent_id+item_id"
        int requested
        int issued
        varchar_15 close_reason "nullable"
        varchar_200 close_note "nullable"
        int units90
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_issue {
        uuid id PK
        varchar_30 number UK
        uuid indent_id FK
        uuid to_unit_id FK
        uuid to_store_id FK "nullable"
        varchar_12 status
        varchar_200 short_reason "nullable"
        timestamptz received_at "nullable"
        uuid received_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_issue_row {
        uuid id PK
        uuid issue_id FK "unique with issue_id+line_id+batch_id"
        uuid line_id FK "unique with issue_id+line_id+batch_id"
        uuid item_id FK
        uuid batch_id FK "unique with issue_id+line_id+batch_id"
        int units
        int received_units "nullable"
        uuid leg2_id UK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_stock_adjustment {
        uuid id PK
        varchar_30 number UK
        varchar_17 source
        uuid store_id FK
        uuid count_id FK "nullable"
        uuid issue_id FK "nullable"
        varchar_9 status
        bigint value_paise
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    pharmacy_stock_count {
        uuid id PK
        varchar_30 number UK
        uuid store_id FK
        varchar_10 item_kind "nullable"
        varchar_9 status
        varchar_200 cancel_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    drug_batch
    drug_item
    pharmacy_store
    unit
    drug_batch ||--o{ pharmacy_adjustment_line : "batch_id"
    drug_batch ||--o{ pharmacy_count_line : "batch_id"
    drug_batch ||--o{ pharmacy_issue_row : "batch_id"
    drug_item ||--o{ pharmacy_count_unrecorded : "item_id"
    drug_item ||--o{ pharmacy_indent_line : "item_id"
    drug_item ||--o{ pharmacy_issue_row : "item_id"
    pharmacy_count_line |o--o{ pharmacy_adjustment_line : "count_line_id"
    pharmacy_indent ||--o{ pharmacy_indent_line : "indent_id"
    pharmacy_indent ||--o{ pharmacy_issue : "indent_id"
    pharmacy_indent_line ||--o{ pharmacy_issue_row : "line_id"
    pharmacy_issue |o--o{ pharmacy_stock_adjustment : "issue_id"
    pharmacy_issue ||--o{ pharmacy_issue_row : "issue_id"
    pharmacy_issue_row |o--o{ pharmacy_adjustment_line : "issue_row_id"
    pharmacy_stock_adjustment ||--o{ pharmacy_adjustment_line : "adjustment_id"
    pharmacy_stock_count |o--o{ pharmacy_stock_adjustment : "count_id"
    pharmacy_stock_count ||--o{ pharmacy_count_line : "count_id"
    pharmacy_stock_count ||--o{ pharmacy_count_unrecorded : "count_id"
    pharmacy_store |o--o{ pharmacy_issue : "to_store_id"
    pharmacy_store ||--o{ pharmacy_stock_adjustment : "store_id"
    pharmacy_store ||--o| pharmacy_stock_count : "store_id"
    unit ||--o{ pharmacy_indent : "unit_id"
    unit ||--o{ pharmacy_issue : "to_unit_id"
```

Stub tables in this diagram: `drug_batch` ([pharmacy](pharmacy.md)), `drug_item` ([pharmacy](pharmacy.md)), `pharmacy_store` ([pharmacy](pharmacy.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `pharmacy_adjustment_line` | `batch_id` | `drug_batch` | [pharmacy](pharmacy.md) |
| `pharmacy_count_line` | `batch_id` | `drug_batch` | [pharmacy](pharmacy.md) |
| `pharmacy_count_unrecorded` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_indent_line` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_indent` | `unit_id` | `unit` | [platform](platform.md) |
| `pharmacy_issue_row` | `batch_id` | `drug_batch` | [pharmacy](pharmacy.md) |
| `pharmacy_issue_row` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `pharmacy_issue` | `to_store_id` | `pharmacy_store` | [pharmacy](pharmacy.md) |
| `pharmacy_issue` | `to_unit_id` | `unit` | [platform](platform.md) |
| `pharmacy_stock_adjustment` | `store_id` | `pharmacy_store` | [pharmacy](pharmacy.md) |
| `pharmacy_stock_count` | `store_id` | `pharmacy_store` | [pharmacy](pharmacy.md) |

## Referenced from other schema files

None.
