<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# mlc: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/mlc.prisma`. **2 tables**, 1 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    mlc_record {
        uuid id PK
        varchar_20 mlc_no UK
        uuid ed_case_id UK
        uuid unit_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mlc_record_version {
        uuid id PK
        uuid mlc_record_id FK "unique with mlc_record_id+version_no"
        int version_no "unique with mlc_record_id+version_no"
        mlc_nature nature "enum"
        varchar_4000 history_as_told
        varchar_4000 injuries_noted
        varchar_100 police_station
        timestamptz intimated_at
        mlc_intimation_mode intimation_mode "enum"
        varchar_100 officer_name "nullable"
        varchar_40 gd_entry_no "nullable"
        bool brought_by_police
        uuid recorded_by_id
        timestamptz recorded_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mlc_record ||--o{ mlc_record_version : "mlc_record_id"
```

## Relations to other schema files

None: no table here references a table of another file.

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `mlc_intimation_mode`, `mlc_nature`. Values are in the Prisma schema file.
