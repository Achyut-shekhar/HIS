<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# mis: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/mis.prisma`. **17 tables**, 9 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    mis_daily_value {
        uuid id PK
        date date "unique with date+measure_code"
        varchar_40 measure_code "unique with date+measure_code"
        bigint value "nullable"
        timestamptz frozen_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_digest {
        uuid id PK
        date date UK
        timestamptz built_at
        varchar_6 audience
        bool late
        jsonb numbers
        jsonb restatements
        jsonb derived "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_digest_flag {
        uuid id PK
        uuid digest_id FK "unique with digest_id+signal_code"
        varchar_60 signal_code "unique with digest_id+signal_code"
        uuid rule_version_id FK
        varchar_8 severity
        jsonb owner
        int count
        jsonb items
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_digest_setting {
        uuid id PK
        date live_from
        varchar_300 reason
        timestamptz set_at
        uuid set_by_staff_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_kpi_definition_version {
        uuid id PK
        varchar_60 code "unique with code+version"
        int version "unique with code+version"
        varchar_1000 meaning
        varchar_300 numerator "nullable"
        varchar_300 denominator "nullable"
        varchar_1000 exclusions "nullable"
        int target "nullable"
        int formula_version
        varchar_300 reason
        uuid proposal_id UK
        uuid proposed_by_staff_id
        uuid signed_by_staff_id
        timestamptz signed_at
        uuid approval_request_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_kpi_proposal {
        uuid id PK
        varchar_60 code
        varchar_1000 meaning
        varchar_300 numerator "nullable"
        varchar_300 denominator "nullable"
        varchar_1000 exclusions "nullable"
        int target "nullable"
        int formula_version
        varchar_300 reason
        uuid proposed_by_staff_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_monthly_pack {
        uuid id PK
        varchar_7 month UK
        timestamptz built_at
        varchar_6 audience
        bool late
        timestamptz release_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_monthly_release {
        uuid id PK
        uuid pack_id FK, UK
        timestamptz released_at
        bool early
        varchar_300 reason "nullable"
        uuid released_by_staff_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_monthly_setting {
        uuid id PK
        varchar_7 live_from_month
        varchar_300 reason
        timestamptz set_at
        uuid set_by_staff_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_monthly_value {
        uuid id PK
        uuid pack_id FK "unique with pack_id+kpi_code"
        varchar_60 kpi_code "unique with pack_id+kpi_code"
        int definition_version "nullable"
        varchar_15 status
        bigint value "nullable"
        bigint numerator "nullable"
        bigint denominator "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_red_flag_rule_version {
        uuid id PK
        varchar_60 code "unique with code+version"
        int version "unique with code+version"
        int threshold
        varchar_8 severity
        varchar_5 owner_kind
        varchar_60 owner_role_code "nullable"
        uuid owner_staff_id "nullable"
        bool enabled
        timestamptz valid_from
        varchar_300 reason "nullable"
        uuid set_by_staff_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_restatement {
        uuid id PK
        date date "unique with date+measure_code+found_on"
        varchar_40 measure_code "unique with date+measure_code+found_on"
        bigint frozen_value "nullable"
        bigint new_value "nullable"
        date found_on "unique with date+measure_code+found_on"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_scorecard {
        uuid id PK
        uuid pack_id FK "unique with pack_id+staff_id"
        uuid staff_id "unique with pack_id+staff_id"
        uuid department_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_scorecard_department_value {
        uuid id PK
        uuid pack_id FK "unique with pack_id+department_id+kpi_code"
        uuid department_id "unique with pack_id+department_id+kpi_code"
        varchar_60 kpi_code "unique with pack_id+department_id+kpi_code"
        bigint value "nullable"
        bigint numerator "nullable"
        bigint denominator "nullable"
        int doctor_count
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_scorecard_query {
        uuid id PK
        uuid scorecard_id FK
        varchar_500 text
        timestamptz raised_at
        uuid raised_by_staff_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_scorecard_query_answer {
        uuid id PK
        uuid query_id FK, UK
        varchar_500 text
        timestamptz answered_at
        uuid answered_by_staff_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_scorecard_value {
        uuid id PK
        uuid scorecard_id FK "unique with scorecard_id+kpi_code"
        varchar_60 kpi_code "unique with scorecard_id+kpi_code"
        int definition_version "nullable"
        varchar_15 status
        bigint value "nullable"
        bigint numerator "nullable"
        bigint denominator "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mis_digest ||--o{ mis_digest_flag : "digest_id"
    mis_monthly_pack ||--o{ mis_monthly_value : "pack_id"
    mis_monthly_pack ||--o{ mis_scorecard : "pack_id"
    mis_monthly_pack ||--o{ mis_scorecard_department_value : "pack_id"
    mis_monthly_pack ||--o| mis_monthly_release : "pack_id"
    mis_red_flag_rule_version ||--o{ mis_digest_flag : "rule_version_id"
    mis_scorecard ||--o{ mis_scorecard_query : "scorecard_id"
    mis_scorecard ||--o{ mis_scorecard_value : "scorecard_id"
    mis_scorecard_query ||--o| mis_scorecard_query_answer : "query_id"
```

## Relations to other schema files

None: no table here references a table of another file.

## Referenced from other schema files

None.
