<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# patients: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/patients.prisma`. **10 tables**, 13 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    patient {
        uuid id PK
        char_11 uhid UK
        patient_status status "enum"
        uuid merged_into_id FK "nullable"
        varchar_100 full_name
        text name_key
        patient_sex sex "enum"
        date birth_date
        bool birth_date_estimated
        bool is_unknown
        char_10 mobile "nullable"
        patient_relation relative_relation "nullable; enum"
        varchar_100 relative_name "nullable"
        char_10 relative_phone "nullable"
        varchar_254 email "nullable"
        varchar_200 address_line "nullable"
        varchar_100 city_or_village "nullable"
        char_6 pin_code "nullable"
        timestamptz deceased_at "nullable"
        varchar_15 deceased_source "nullable"
        uuid deceased_source_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_allergy {
        uuid id PK
        uuid patient_id FK
        varchar_100 substance
        varchar_200 reaction "nullable"
        patient_allergy_severity severity "enum"
        patient_allergy_status status "enum"
        varchar_200 error_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_allergy_state {
        uuid patient_id PK, FK
        patient_allergy_state_kind state "enum"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_duplicate_decision {
        uuid id PK
        uuid patient_id FK "unique with patient_id+candidate_id"
        uuid candidate_id FK "unique with patient_id+candidate_id"
        patient_duplicate_band band "enum"
        smallint score
        smallint scorer_version
        text_array reasons
        patient_not_duplicate_reason clerk_reason "enum"
        varchar_200 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_identifier {
        uuid id PK
        uuid patient_id FK
        patient_identifier_kind kind "enum; unique with kind+value"
        varchar_32 value "unique with kind+value"
        timestamptz revoked_at "nullable"
        varchar_200 revoked_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_merge {
        uuid id PK
        uuid survivor_id FK
        uuid merged_id FK
        varchar_500 reason
        uuid merge_request_id UK
        timestamptz merged_at
        uuid reversal_request_id UK "nullable"
        timestamptz reversed_at "nullable"
        varchar_500 reversal_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_merge_moved_row {
        uuid id PK
        bigint seq
        uuid merge_id FK
        varchar_40 table_name
        uuid row_id
        varchar_40 column_name
        varchar_40 from_value "nullable"
        varchar_40 to_value "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_merge_proposal {
        uuid id PK
        uuid survivor_id FK
        uuid merged_id FK
        int survivor_version
        int merged_version
        varchar_500 reason
        text_array acknowledged_warnings
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_revision {
        uuid id PK
        uuid patient_id FK "unique with patient_id+from_version"
        int from_version "unique with patient_id+from_version"
        text_array changed_fields
        jsonb previous
        patient_change_reason reason "enum"
        varchar_200 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient_unmerge_proposal {
        uuid id PK
        uuid merge_id FK
        varchar_500 reason
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    patient |o--o{ patient : "merged_into_id"
    patient ||--o{ patient_allergy : "patient_id"
    patient ||--o{ patient_duplicate_decision : "candidate_id"
    patient ||--o{ patient_duplicate_decision : "patient_id"
    patient ||--o{ patient_identifier : "patient_id"
    patient ||--o{ patient_merge : "survivor_id"
    patient ||--o{ patient_merge_proposal : "merged_id"
    patient ||--o{ patient_merge_proposal : "survivor_id"
    patient ||--o{ patient_revision : "patient_id"
    patient ||--o| patient_allergy_state : "patient_id"
    patient ||--o| patient_merge : "merged_id"
    patient_merge ||--o{ patient_merge_moved_row : "merge_id"
    patient_merge ||--o{ patient_unmerge_proposal : "merge_id"
```

## Relations to other schema files

None: no table here references a table of another file.

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `patient` | `admission` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `admission_end` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `admission_request` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `alert` | `patient_id` | [alerts](alerts.md) |
| `patient` | `case_review` | `patient_id` | [quality](quality.md) |
| `patient` | `charge` | `patient_id` | [billing](billing.md) |
| `patient` | `charge_credit` | `patient_id` | [billing](billing.md) |
| `patient` | `charge_exception` | `patient_id` | [billing](billing.md) |
| `patient` | `clinical_order` | `patient_id` | [opd](opd.md) |
| `patient` | `clinical_order_item` | `patient_id` | [opd](opd.md) |
| `patient` | `dispense` | `patient_id` | [pharmacy](pharmacy.md) |
| `patient` | `ed_case` | `patient_id` | [emergency](emergency.md) |
| `patient` | `ed_disposition` | `patient_id` | [emergency](emergency.md) |
| `patient` | `encounter` | `patient_id` | [opd](opd.md) |
| `patient` | `h1_register` | `patient_id` | [pharmacy](pharmacy.md) |
| `patient` | `ins_case` | `patient_id` | [insurance](insurance.md) |
| `patient` | `ip_admission_package` | `patient_id` | [packages](packages.md) |
| `patient` | `ip_bill` | `patient_id` | [billing](billing.md) |
| `patient` | `ip_concession` | `patient_id` | [billing](billing.md) |
| `patient` | `ip_device_episode` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_diet_order` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_discharge_advice` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_discharge_clearance` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_discharge_credit` | `patient_id` | [billing](billing.md) |
| `patient` | `ip_discharge_summary_version` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_dispense` | `patient_id` | [pharmacy](pharmacy.md) |
| `patient` | `ip_end_record` | `patient_id` | [stay-ends](stay-ends.md) |
| `patient` | `ip_fluid_entry` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_gate_pass` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_handover_note` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_icu_observation` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_med_administration` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_med_order` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_med_return` | `patient_id` | [pharmacy](pharmacy.md) |
| `patient` | `ip_observation` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_package_change` | `patient_id` | [packages](packages.md) |
| `patient` | `ip_payer_change` | `patient_id` | [packages](packages.md) |
| `patient` | `ip_risk_assessment` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `ip_round_note` | `patient_id` | [inpatient](inpatient.md) |
| `patient` | `lab_critical_entry` | `patient_id` | [lab](lab.md) |
| `patient` | `lab_result` | `patient_id` | [lab](lab.md) |
| `patient` | `lab_sample` | `patient_id` | [lab](lab.md) |
| `patient` | `mrd_chart` | `patient_id` | [records](records.md) |
| `patient` | `narcotic_register` | `patient_id` | [pharmacy](pharmacy.md) |
| `patient` | `opd_appointment` | `patient_id` | [opd](opd.md) |
| `patient` | `opd_referral` | `patient_id` | [opd](opd.md) |
| `patient` | `ot_booking` | `patient_id` | [ot](ot.md) |
| `patient` | `ot_case` | `patient_id` | [ot-case](ot-case.md) |
| `patient` | `pharmacy_non_formulary_use` | `patient_id` | [stores-masters](stores-masters.md) |
| `patient` | `prescription` | `patient_id` | [opd](opd.md) |
| `patient` | `prescription_line` | `patient_id` | [opd](opd.md) |
| `patient` | `qa_complaint` | `patient_id` | [feedback](feedback.md) |
| `patient` | `qa_feedback_link` | `patient_id` | [feedback](feedback.md) |
| `patient` | `qa_feedback_response` | `patient_id` | [feedback](feedback.md) |
| `patient` | `qa_incident` | `patient_id` | [incidents](incidents.md) |
| `patient` | `rad_booking` | `patient_id` | [radiology](radiology.md) |
| `patient` | `rad_critical_entry` | `patient_id` | [radiology](radiology.md) |
| `patient` | `receipt` | `patient_id` | [billing](billing.md) |
| `patient` | `record_release` | `patient_id` | [records](records.md) |
| `patient` | `visit_outcome` | `patient_id` | [opd](opd.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `patient_allergy_severity`, `patient_allergy_state_kind`, `patient_allergy_status`, `patient_change_reason`, `patient_duplicate_band`, `patient_identifier_kind`, `patient_not_duplicate_reason`, `patient_relation`, `patient_sex`, `patient_status`. Values are in the Prisma schema file.
