<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# lab: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/lab.prisma`. **12 tables**, 25 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    lab_critical_entry {
        uuid id PK
        uuid result_id FK
        uuid encounter_id
        uuid patient_id FK
        uuid ordering_doctor_staff_id
        uuid verified_by_id
        varchar_30 parameter_code
        lab_result_flag flag "enum"
        varchar_200 value_text
        timestamptz opened_at
        timestamptz closed_at "nullable"
        uuid closed_by_id "nullable"
        lab_closure_kind closed_how "nullable; enum"
        varchar_80 to_name "nullable"
        varchar_60 to_role "nullable"
        lab_communication_how how "nullable; enum"
        timestamptz told_at "nullable"
        bool read_back "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_parameter_rule {
        uuid id PK
        uuid set_id FK "unique with set_id+parameter_id"
        uuid parameter_id FK "unique with set_id+parameter_id"
        numeric_14_4 critical_low "nullable"
        numeric_14_4 critical_high "nullable"
        lab_delta_kind delta_kind "nullable; enum"
        numeric_14_4 delta_threshold "nullable"
        int delta_window_days "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_range {
        uuid id PK
        uuid set_id FK
        uuid parameter_id FK
        lab_range_sex sex "enum"
        int age_min_days
        int age_max_days "nullable"
        numeric_14_4 low "nullable"
        numeric_14_4 high "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_range_set {
        uuid id PK
        uuid definition_id FK "unique with definition_id+version"
        int version "unique with definition_id+version"
        lab_range_set_status status "enum"
        date effective_from
        varchar_300 note "nullable"
        uuid approval_request_id UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_report_value {
        uuid id PK
        uuid report_id FK "unique with report_id+parameter_id"
        uuid parameter_id FK "unique with report_id+parameter_id"
        varchar_200 value_text
        numeric_14_4 value_num "nullable"
        lab_result_flag flag "nullable; enum"
        bool delta
        varchar_200 previous_value "nullable"
        date previous_at "nullable"
        numeric_14_4 range_low "nullable"
        numeric_14_4 range_high "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_report_version {
        uuid id PK
        uuid result_id FK "unique with result_id+version_no"
        int version_no "unique with result_id+version_no"
        varchar_200 reason "nullable"
        uuid range_set_id FK
        uuid entered_by_id
        uuid verified_by_id
        uuid released_by_id
        timestamptz released_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_result {
        uuid id PK
        uuid order_item_id FK, UK
        uuid encounter_id FK
        uuid patient_id FK
        uuid sample_id FK
        uuid range_set_id FK
        lab_result_status status "enum"
        int version
        int report_version
        uuid entered_by_id
        timestamptz entered_at
        uuid verified_by_id "nullable"
        timestamptz verified_at "nullable"
        uuid released_by_id "nullable"
        timestamptz released_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_result_value {
        uuid id PK
        uuid result_id FK "unique with result_id+parameter_id"
        uuid parameter_id FK "unique with result_id+parameter_id"
        varchar_200 value_text
        numeric_14_4 value_num "nullable"
        lab_result_flag flag "nullable; enum"
        bool delta
        varchar_200 previous_value "nullable"
        date previous_at "nullable"
        numeric_14_4 range_low "nullable"
        numeric_14_4 range_high "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_sample {
        uuid id PK
        varchar_15 sample_no UK "nullable"
        uuid encounter_id FK
        uuid patient_id FK
        lab_container container "enum"
        lab_sample_status status "enum"
        int version
        uuid recollect_of_id FK "nullable"
        int patient_age_days "nullable"
        varchar_10 patient_sex "nullable"
        timestamptz collected_at "nullable"
        uuid collected_by_id "nullable"
        timestamptz id_checked_at "nullable"
        uuid id_checked_by_id "nullable"
        timestamptz received_at "nullable"
        uuid received_by_id "nullable"
        timestamptz rejected_at "nullable"
        uuid rejected_by_id "nullable"
        lab_reject_reason reject_reason "nullable; enum"
        varchar_200 reject_note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_sample_item {
        uuid id PK
        uuid sample_id FK "unique with sample_id+order_item_id"
        uuid order_item_id FK "unique with sample_id+order_item_id"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_test_definition {
        uuid id PK
        uuid service_id FK, UK
        lab_container container "enum"
        bool needs_pathologist
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    lab_test_parameter {
        uuid id PK
        uuid definition_id FK "unique with definition_id+code"
        varchar_30 code "unique with definition_id+code"
        varchar_80 name
        varchar_30 unit "nullable"
        lab_parameter_kind kind "enum"
        int decimals
        int position
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billable_service
    clinical_order_item
    encounter
    patient
    billable_service ||--o| lab_test_definition : "service_id"
    clinical_order_item ||--o{ lab_sample_item : "order_item_id"
    clinical_order_item ||--o| lab_result : "order_item_id"
    encounter ||--o{ lab_result : "encounter_id"
    encounter ||--o{ lab_sample : "encounter_id"
    lab_range_set ||--o{ lab_parameter_rule : "set_id"
    lab_range_set ||--o{ lab_range : "set_id"
    lab_range_set ||--o{ lab_report_version : "range_set_id"
    lab_range_set ||--o{ lab_result : "range_set_id"
    lab_report_version ||--o{ lab_report_value : "report_id"
    lab_result ||--o{ lab_report_version : "result_id"
    lab_result ||--o{ lab_result_value : "result_id"
    lab_result ||--o| lab_critical_entry : "result_id"
    lab_sample |o--o{ lab_sample : "recollect_of_id"
    lab_sample ||--o{ lab_result : "sample_id"
    lab_sample ||--o{ lab_sample_item : "sample_id"
    lab_test_definition ||--o{ lab_range_set : "definition_id"
    lab_test_definition ||--o{ lab_test_parameter : "definition_id"
    lab_test_parameter ||--o{ lab_parameter_rule : "parameter_id"
    lab_test_parameter ||--o{ lab_range : "parameter_id"
    lab_test_parameter ||--o{ lab_report_value : "parameter_id"
    lab_test_parameter ||--o{ lab_result_value : "parameter_id"
    patient ||--o{ lab_critical_entry : "patient_id"
    patient ||--o{ lab_result : "patient_id"
    patient ||--o{ lab_sample : "patient_id"
```

Stub tables in this diagram: `billable_service` ([billing](billing.md)), `clinical_order_item` ([opd](opd.md)), `encounter` ([opd](opd.md)), `patient` ([patients](patients.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `lab_critical_entry` | `patient_id` | `patient` | [patients](patients.md) |
| `lab_result` | `order_item_id` | `clinical_order_item` | [opd](opd.md) |
| `lab_result` | `encounter_id` | `encounter` | [opd](opd.md) |
| `lab_result` | `patient_id` | `patient` | [patients](patients.md) |
| `lab_sample_item` | `order_item_id` | `clinical_order_item` | [opd](opd.md) |
| `lab_sample` | `encounter_id` | `encounter` | [opd](opd.md) |
| `lab_sample` | `patient_id` | `patient` | [patients](patients.md) |
| `lab_test_definition` | `service_id` | `billable_service` | [billing](billing.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `lab_closure_kind`, `lab_communication_how`, `lab_container`, `lab_delta_kind`, `lab_parameter_kind`, `lab_range_set_status`, `lab_range_sex`, `lab_reject_reason`, `lab_result_flag`, `lab_result_status`, `lab_sample_status`. Values are in the Prisma schema file.
