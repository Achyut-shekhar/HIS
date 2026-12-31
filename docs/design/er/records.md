<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# records: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/records.prisma`. **11 tables**, 27 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    mrd_chart {
        uuid id PK
        uuid admission_id FK, UK
        uuid patient_id FK
        varchar_8 status
        int version
        date file_received_on "nullable"
        uuid file_received_by_staff_id FK "nullable"
        bool paper_pages_filed
        int closure_no
        timestamptz closed_at "nullable"
        uuid closed_by_staff_id FK "nullable"
        varchar_7 retention_class "nullable"
        date retain_until "nullable"
        uuid retention_rule_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_chart_diagnosis {
        uuid id PK
        uuid chart_id FK "unique with chart_id+role+position; chart_id+icd10_code"
        varchar_16 role "unique with chart_id+role+position"
        varchar_16 icd10_code FK "unique with chart_id+icd10_code"
        smallint position "unique with chart_id+role+position"
        timestamptz superseded_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_chart_event {
        uuid id PK
        uuid chart_id FK "unique with chart_id+closure_no+kind"
        varchar_8 kind "unique with chart_id+closure_no+kind"
        int closure_no "unique with chart_id+closure_no+kind"
        timestamptz at
        uuid by_staff_id FK
        varchar_500 reason "nullable"
        uuid approval_request_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_chart_exception {
        uuid id PK
        uuid chart_id FK "unique with chart_id+item_id"
        varchar_30 item_id "unique with chart_id+item_id"
        varchar_500 reason
        uuid by_staff_id FK
        timestamptz at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_chart_procedure {
        uuid id PK
        uuid chart_id FK "unique with chart_id+position; chart_id+procedure_code+done_on"
        varchar_16 procedure_code FK "unique with chart_id+procedure_code+done_on"
        date done_on "unique with chart_id+procedure_code+done_on"
        uuid ot_case_id FK "nullable"
        smallint position "unique with chart_id+position"
        timestamptz superseded_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_chart_reopen_proposal {
        uuid id PK
        uuid chart_id FK
        int closure_no
        varchar_500 reason
        uuid proposed_by_staff_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_retention_proposal {
        uuid id PK
        varchar_7 class
        bool hold
        int years "nullable"
        int minor_until_age "nullable"
        date effective_from
        varchar_300 reason
        uuid proposed_by_staff_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    mrd_retention_rule {
        uuid id PK
        varchar_7 class "unique with class+effective_from"
        int years "nullable"
        int minor_until_age "nullable"
        bool hold
        date effective_from "unique with class+effective_from"
        uuid approval_request_id "nullable"
        timestamptz approved_at
        uuid approved_by_staff_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    procedure_code {
        varchar_16 code PK
        varchar_300 title
        varchar_30 system
        bool active
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    record_release {
        uuid id PK
        varchar_16 number UK
        varchar_9 status
        int version
        uuid patient_id FK
        varchar_20 requester_kind
        varchar_100 requester_name
        varchar_60 relation "nullable"
        varchar_20 id_proof_type "nullable"
        varchar_4 id_proof_last4 "nullable"
        varchar_300 purpose
        varchar_30 legal_basis
        varchar_120 evidence_reference "nullable"
        date evidence_date "nullable"
        varchar_120 evidence_authority "nullable"
        varchar_120 evidence_officer "nullable"
        bool needs_ms
        uuid requested_by_staff_id FK
        uuid approval_request_id "nullable"
        uuid decided_by_staff_id FK "nullable"
        timestamptz decided_at "nullable"
        varchar_500 decision_note "nullable"
        uuid cancelled_by_staff_id FK "nullable"
        timestamptz cancelled_at "nullable"
        varchar_500 cancel_reason "nullable"
        uuid released_by_staff_id FK "nullable"
        timestamptz released_at "nullable"
        varchar_9 release_mode "nullable"
        int release_copies "nullable"
        varchar_100 received_by "nullable"
        varchar_20 received_id_type "nullable"
        varchar_4 received_id_last4 "nullable"
        varchar_9 origin
        uuid ins_case_id FK "nullable"
        uuid medico_legal_release_id FK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    record_release_item {
        uuid id PK
        uuid release_id FK "unique with release_id+admission_id"
        uuid admission_id FK "unique with release_id+admission_id"
        text_array documents
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    icd10_code
    ins_case
    ins_case_event
    ot_case
    patient
    staff
    admission ||--o{ record_release_item : "admission_id"
    admission ||--o| mrd_chart : "admission_id"
    icd10_code ||--o{ mrd_chart_diagnosis : "icd10_code"
    ins_case |o--o{ record_release : "ins_case_id"
    mrd_chart ||--o{ mrd_chart_diagnosis : "chart_id"
    mrd_chart ||--o{ mrd_chart_event : "chart_id"
    mrd_chart ||--o{ mrd_chart_exception : "chart_id"
    mrd_chart ||--o{ mrd_chart_procedure : "chart_id"
    mrd_chart ||--o{ mrd_chart_reopen_proposal : "chart_id"
    mrd_retention_rule |o--o{ mrd_chart : "retention_rule_id"
    ot_case |o--o{ mrd_chart_procedure : "ot_case_id"
    patient ||--o{ mrd_chart : "patient_id"
    patient ||--o{ record_release : "patient_id"
    procedure_code ||--o{ mrd_chart_procedure : "procedure_code"
    record_release |o--o{ ins_case_event : "release_id"
    record_release |o--o{ record_release : "medico_legal_release_id"
    record_release ||--o{ record_release_item : "release_id"
    staff |o--o{ mrd_chart : "closed_by_staff_id"
    staff |o--o{ mrd_chart : "file_received_by_staff_id"
    staff |o--o{ mrd_retention_rule : "approved_by_staff_id"
    staff |o--o{ record_release : "cancelled_by_staff_id"
    staff |o--o{ record_release : "decided_by_staff_id"
    staff |o--o{ record_release : "released_by_staff_id"
    staff ||--o{ mrd_chart_event : "by_staff_id"
    staff ||--o{ mrd_chart_exception : "by_staff_id"
    staff ||--o{ mrd_chart_reopen_proposal : "proposed_by_staff_id"
    staff ||--o{ mrd_retention_proposal : "proposed_by_staff_id"
    staff ||--o{ record_release : "requested_by_staff_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `icd10_code` ([opd](opd.md)), `ins_case` ([insurance](insurance.md)), `ins_case_event` ([insurance](insurance.md)), `ot_case` ([ot-case](ot-case.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `mrd_chart_diagnosis` | `icd10_code` | `icd10_code` | [opd](opd.md) |
| `mrd_chart_event` | `by_staff_id` | `staff` | [hr](hr.md) |
| `mrd_chart_exception` | `by_staff_id` | `staff` | [hr](hr.md) |
| `mrd_chart_procedure` | `ot_case_id` | `ot_case` | [ot-case](ot-case.md) |
| `mrd_chart_reopen_proposal` | `proposed_by_staff_id` | `staff` | [hr](hr.md) |
| `mrd_chart` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `mrd_chart` | `patient_id` | `patient` | [patients](patients.md) |
| `mrd_chart` | `closed_by_staff_id` | `staff` | [hr](hr.md) |
| `mrd_retention_proposal` | `proposed_by_staff_id` | `staff` | [hr](hr.md) |
| `mrd_retention_rule` | `approved_by_staff_id` | `staff` | [hr](hr.md) |
| `record_release_item` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `record_release` | `ins_case_id` | `ins_case` | [insurance](insurance.md) |
| `record_release` | `patient_id` | `patient` | [patients](patients.md) |
| `record_release` | `released_by_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `record_release` | `ins_case_event` | `release_id` | [insurance](insurance.md) |
