<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# platform: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/platform.prisma`. **21 tables**, 14 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    app_setting {
        uuid id PK
        varchar_64 key UK
        varchar_64 value
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    app_user {
        uuid id PK
        varchar_64 username UK
        varchar_200 display_name
        platform_user_kind kind "enum"
        platform_user_status status "enum"
        text password_hash "nullable"
        timestamptz password_changed_at "nullable"
        bool must_change_password
        int token_version
        timestamptz access_ends_at "nullable"
        uuid staff_id FK, UK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    approval_request {
        uuid id PK
        varchar_64 kind "unique with kind+subject_id"
        uuid subject_id "unique with kind+subject_id"
        varchar_200 summary
        char_64 payload_hash
        platform_approval_status status "enum"
        uuid decided_by_id "nullable"
        timestamptz decided_at "nullable"
        varchar_500 decision_note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    audit_event {
        uuid id PK
        timestamptz occurred_at PK
        varchar_63 table_name
        text row_id
        varchar_10 action
        uuid user_id "nullable"
        varchar_64 request_id "nullable"
        text_array changed_fields
        char_64 row_digest "nullable"
    }
    department {
        uuid id PK
        varchar_32 code UK
        varchar_200 name
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    idempotency_key {
        uuid id PK
        uuid key "unique with created_by_id+key"
        varchar_64 scope
        char_64 request_hash
        smallint response_status "nullable"
        uuid resource_id "nullable"
        timestamptz created_at
        uuid created_by_id "unique with created_by_id+key"
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    job_run {
        uuid id PK
        varchar_64 job "unique with job+run_key"
        varchar_32 run_key "unique with job+run_key"
        platform_job_run_status status "enum"
        varchar_80 claimed_by
        timestamptz lease_until
        timestamptz heartbeat_at
        timestamptz started_at
        timestamptz finished_at "nullable"
        int attempts
        varchar_16 triggered_by
        varchar_40 error_code "nullable"
        jsonb counts
        timestamptz created_at
    }
    login_challenge {
        uuid id PK
        char_64 token_hash UK
        uuid user_id FK
        varchar_64 ip "nullable"
        timestamptz expires_at
        int attempts
        timestamptz consumed_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    master_change {
        uuid id PK
        varchar_64 kind
        varchar_30 op
        uuid target_id "nullable"
        jsonb payload
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    number_series_counter {
        varchar_60 series PK
        varchar_20 period PK
        bigint last_value
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    privileged_access_request {
        uuid id PK
        platform_privileged_action action "enum"
        uuid target_user_id FK
        uuid role_id FK "nullable"
        uuid unit_id FK "nullable"
        timestamptz expires_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    rate_limit {
        varchar_255 key PK
        int points
        bigint expire "nullable"
    }
    refresh_token {
        uuid id PK
        uuid session_id FK
        char_64 token_hash UK
        timestamptz used_at "nullable"
        timestamptz revoked_at "nullable"
        varchar_40 revoked_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    role {
        uuid id PK
        varchar_64 code UK
        varchar_200 name
        text description "nullable"
        bool is_system
        bool requires_two_factor
        bool grant_needs_approval
        hr_profession required_profession "nullable; enum"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    role_permission {
        uuid role_id PK, FK
        varchar_100 permission PK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    security_event {
        uuid id PK
        timestamptz occurred_at
        varchar_40 kind
        uuid user_id "nullable"
        uuid session_id "nullable"
        varchar_64 ip "nullable"
        jsonb detail "nullable"
    }
    session {
        uuid id PK
        uuid user_id FK
        int token_version
        timestamptz last_seen_at
        int idle_timeout_sec
        timestamptz absolute_expires_at
        timestamptz revoked_at "nullable"
        varchar_40 revoked_reason "nullable"
        timestamptz compromised_at "nullable"
        varchar_64 ip "nullable"
        varchar_400 user_agent "nullable"
        timestamptz reauth_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    unit {
        uuid id PK
        varchar_32 code UK
        varchar_200 name
        platform_unit_kind kind "enum"
        uuid department_id FK "nullable"
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    user_mfa {
        uuid user_id PK, FK
        bytea secret_enc
        timestamptz enabled_at "nullable"
        bigint last_step "nullable"
        timestamptz pending_until "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    user_recovery_code {
        uuid id PK
        uuid user_id FK
        text code_hash
        timestamptz used_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    user_role {
        uuid id PK
        uuid user_id FK "unique with user_id+role_id+unit_id; user_id+role_id"
        uuid role_id FK "unique with user_id+role_id+unit_id; user_id+role_id"
        uuid unit_id FK "nullable; unique with user_id+role_id+unit_id"
        timestamptz expires_at "nullable"
        timestamptz revoked_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    cashier_session
    charge_exception
    designation_role
    encounter
    professional_registration
    staff
    app_user |o--o{ charge_exception : "resolved_by_id"
    app_user |o--o{ encounter : "not_seen_by_id"
    app_user |o--o{ professional_registration : "revoked_by_id"
    app_user |o--o{ professional_registration : "verified_by_id"
    app_user ||--o{ login_challenge : "user_id"
    app_user ||--o{ privileged_access_request : "target_user_id"
    app_user ||--o{ session : "user_id"
    app_user ||--o{ user_recovery_code : "user_id"
    app_user ||--o{ user_role : "user_id"
    app_user ||--o| cashier_session : "cashier_user_id"
    app_user ||--o| user_mfa : "user_id"
    department |o--o{ unit : "department_id"
    role |o--o{ privileged_access_request : "role_id"
    role ||--o{ designation_role : "role_id"
    role ||--o{ role_permission : "role_id"
    role ||--o{ user_role : "role_id"
    session ||--o| refresh_token : "session_id"
    staff |o--o| app_user : "staff_id"
    unit |o--o{ privileged_access_request : "unit_id"
    unit |o--o{ user_role : "unit_id"
```

Stub tables in this diagram: `cashier_session` ([billing](billing.md)), `charge_exception` ([billing](billing.md)), `designation_role` ([hr](hr.md)), `encounter` ([opd](opd.md)), `professional_registration` ([hr](hr.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `app_user` | `staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `app_user` | `cashier_session` | `cashier_user_id` | [billing](billing.md) |
| `app_user` | `charge_exception` | `resolved_by_id` | [billing](billing.md) |
| `app_user` | `encounter` | `not_seen_by_id` | [opd](opd.md) |
| `app_user` | `professional_registration` | `revoked_by_id` | [hr](hr.md) |
| `department` | `admission` | `department_id` | [inpatient](inpatient.md) |
| `department` | `admission_request` | `department_id` | [inpatient](inpatient.md) |
| `department` | `alert` | `department_id` | [alerts](alerts.md) |
| `department` | `billable_service` | `department_id` | [billing](billing.md) |
| `department` | `case_review` | `department_id` | [quality](quality.md) |
| `department` | `catalogue_change_line` | `department_id` | [billing](billing.md) |
| `department` | `encounter` | `department_id` | [opd](opd.md) |
| `department` | `hr_roster` | `department_id` | [workforce-roster](workforce-roster.md) |
| `department` | `hr_staffing_norm` | `department_id` | [workforce-roster](workforce-roster.md) |
| `department` | `opd_appointment` | `department_id` | [opd](opd.md) |
| `department` | `opd_referral` | `to_department_id` | [opd](opd.md) |
| `department` | `opd_schedule_session` | `department_id` | [opd](opd.md) |
| `department` | `qa_complaint` | `department_id` | [feedback](feedback.md) |
| `department` | `qa_feedback_link` | `department_id` | [feedback](feedback.md) |
| `department` | `qa_feedback_response` | `department_id` | [feedback](feedback.md) |
| `department` | `staff` | `department_id` | [hr](hr.md) |
| `role` | `designation_role` | `role_id` | [hr](hr.md) |
| `unit` | `alert` | `unit_id` | [alerts](alerts.md) |
| `unit` | `bed` | `unit_id` | [inpatient](inpatient.md) |
| `unit` | `census_device_count` | `unit_id` | [census](census.md) |
| `unit` | `census_line` | `unit_id` | [census](census.md) |
| `unit` | `census_unit_count` | `unit_id` | [census](census.md) |
| `unit` | `ed_case` | `unit_id` | [emergency](emergency.md) |
| `unit` | `fac_asset` | `unit_id` | [facilities-assets](facilities-assets.md) |
| `unit` | `fac_clean_area` | `unit_id` | [facilities-cleaning](facilities-cleaning.md) |
| `unit` | `fac_licence` | `unit_id` | [facilities-compliance](facilities-compliance.md) |
| `unit` | `fac_request` | `unit_id` | [facilities-requests](facilities-requests.md) |
| `unit` | `fac_statutory_duty` | `unit_id` | [facilities-compliance](facilities-compliance.md) |
| `unit` | `fac_waste_entry` | `unit_id` | [facilities-waste](facilities-waste.md) |
| `unit` | `hr_roster` | `unit_id` | [workforce-roster](workforce-roster.md) |
| `unit` | `hr_staffing_norm` | `unit_id` | [workforce-roster](workforce-roster.md) |
| `unit` | `ip_handover` | `unit_id` | [inpatient](inpatient.md) |
| `unit` | `ot_theatre` | `unit_id` | [ot](ot.md) |
| `unit` | `pharmacy_indent` | `unit_id` | [stores-stock](stores-stock.md) |
| `unit` | `pharmacy_issue` | `to_unit_id` | [stores-stock](stores-stock.md) |
| `unit` | `pharmacy_store` | `unit_id` | [pharmacy](pharmacy.md) |
| `unit` | `qa_incident` | `unit_id` | [incidents](incidents.md) |
| `unit` | `transfer` | `unit_id` | [inpatient](inpatient.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_profession`, `platform_approval_status`, `platform_job_run_status`, `platform_privileged_action`, `platform_unit_kind`, `platform_user_kind`, `platform_user_status`. Values are in the Prisma schema file.
