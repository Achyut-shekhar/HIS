<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# insurance: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/insurance.prisma`. **6 tables**, 11 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    ins_case {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        uuid price_list_id FK
        varchar_16 status
        timestamptz status_since
        varchar_16 query_from "nullable"
        bigint requested_paise "nullable"
        bigint approved_paise "nullable"
        bigint final_approved_paise "nullable"
        varchar_40 final_reference "nullable"
        bigint co_pay_paise "nullable"
        bigint non_payable_paise "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ins_case_eligibility {
        uuid id PK
        uuid case_id FK
        uuid price_list_id FK
        varchar_40 policy_number
        varchar_80 member_name
        varchar_8 relationship
        date policy_valid_until
        bool policy_warning_acknowledged
        varchar_20 id_proof_type
        varchar_4 id_proof_last4
        bigint sum_insured_paise "nullable"
        int co_pay_percent "nullable"
        varchar_12 eligible_bed_class "nullable"
        bigint eligible_room_rent_paise "nullable"
        date consent_signed_on "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ins_case_event {
        uuid id PK
        bigint seq UK
        uuid case_id FK
        varchar_16 kind
        timestamptz occurred_at
        date received_on "nullable"
        varchar_40 reference "nullable"
        bigint amount_paise "nullable"
        varchar_6 how_sent "nullable"
        varchar_1000 note "nullable"
        varchar_24 deduction_reason FK "nullable"
        text_array documents
        uuid release_id FK "nullable"
        uuid close_id FK "nullable"
        jsonb details
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ins_claim_close {
        uuid id PK
        uuid case_id FK
        bigint write_off_paise
        varchar_300 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ins_deduction_reason {
        varchar_24 code PK
        varchar_60 label
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ins_payer_rule {
        uuid id PK
        uuid price_list_id FK
        int claim_upload_days
        varchar_300 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    ip_discharge_credit
    patient
    price_list
    record_release
    admission ||--o| ins_case : "admission_id"
    ins_case |o--o{ ip_discharge_credit : "case_id"
    ins_case |o--o{ record_release : "ins_case_id"
    ins_case ||--o{ ins_case_eligibility : "case_id"
    ins_case ||--o{ ins_case_event : "case_id"
    ins_case ||--o| ins_claim_close : "case_id"
    ins_claim_close |o--o{ ins_case_event : "close_id"
    ins_deduction_reason |o--o{ ins_case_event : "deduction_reason"
    patient ||--o{ ins_case : "patient_id"
    price_list ||--o{ ins_case : "price_list_id"
    price_list ||--o{ ins_case_eligibility : "price_list_id"
    price_list ||--o{ ins_payer_rule : "price_list_id"
    record_release |o--o{ ins_case_event : "release_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `ip_discharge_credit` ([billing](billing.md)), `patient` ([patients](patients.md)), `price_list` ([billing](billing.md)), `record_release` ([records](records.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `ins_case_eligibility` | `price_list_id` | `price_list` | [billing](billing.md) |
| `ins_case_event` | `release_id` | `record_release` | [records](records.md) |
| `ins_case` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ins_case` | `patient_id` | `patient` | [patients](patients.md) |
| `ins_case` | `price_list_id` | `price_list` | [billing](billing.md) |
| `ins_payer_rule` | `price_list_id` | `price_list` | [billing](billing.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `ins_case` | `ip_discharge_credit` | `case_id` | [billing](billing.md) |
| `ins_case` | `record_release` | `ins_case_id` | [records](records.md) |
