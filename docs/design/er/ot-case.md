<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# ot-case: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/ot-case.prisma`. **9 tables**, 13 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    ot_anaesthesia_addendum {
        uuid id PK
        uuid record_id FK
        varchar_1000 text
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_anaesthesia_record {
        uuid id PK
        uuid case_id FK, UK
        varchar_14 anaesthesia_type
        varchar_3 asa_class
        varchar_200 airway_device "nullable"
        varchar_1000 drugs_and_doses "nullable"
        varchar_1000 fluids_and_blood "nullable"
        int estimated_blood_loss_ml "nullable"
        varchar_1000 events "nullable"
        varchar_6 status
        timestamptz signed_at "nullable"
        uuid signed_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_case {
        uuid id PK
        uuid booking_id FK, UK
        uuid patient_id FK
        timestamptz in_ot_at
        timestamptz anaesthesia_start_at "nullable"
        timestamptz incision_at "nullable"
        timestamptz closure_at "nullable"
        timestamptz anaesthesia_end_at "nullable"
        timestamptz out_ot_at "nullable"
        varchar_5 out_to "nullable"
        varchar_100 out_to_text "nullable"
        varchar_11 status
        uuid closed_by_id "nullable"
        timestamptz closed_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_checklist_answer {
        uuid id PK
        uuid phase_id FK "unique with phase_id+item_code"
        varchar_40 item_code FK "unique with phase_id+item_code"
        varchar_14 answer
        varchar_200 reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_checklist_item {
        varchar_40 code PK
        varchar_8 phase
        smallint position
        text_array answers
        text_array reason_on
    }
    ot_checklist_phase {
        uuid id PK
        uuid case_id FK "unique with case_id+phase"
        varchar_8 phase "unique with case_id+phase"
        timestamptz completed_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_item_use {
        uuid id PK
        uuid case_id FK
        uuid item_id FK "unique with item_id+serial_no"
        uuid batch_id FK
        int units
        varchar_60 serial_no "nullable; unique with item_id+serial_no"
        varchar_9 status
        varchar_200 cancel_reason "nullable"
        timestamptz cancelled_at "nullable"
        uuid cancelled_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_operation_note {
        uuid id PK
        uuid case_id FK, UK
        uuid procedure_service_id FK "nullable"
        varchar_200 procedure_text "nullable"
        varchar_14 side "nullable"
        varchar_1000 findings "nullable"
        varchar_4000 steps "nullable"
        varchar_500 specimens "nullable"
        int estimated_blood_loss_ml "nullable"
        varchar_1000 complications "nullable"
        varchar_1000 post_op_instructions "nullable"
        varchar_6 status
        timestamptz signed_at "nullable"
        uuid signed_by_id "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_operation_note_addendum {
        uuid id PK
        uuid note_id FK
        varchar_1000 text
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billable_service
    drug_batch
    drug_item
    mrd_chart_procedure
    ot_booking
    patient
    billable_service |o--o{ ot_operation_note : "procedure_service_id"
    drug_batch ||--o{ ot_item_use : "batch_id"
    drug_item ||--o{ ot_item_use : "item_id"
    ot_anaesthesia_record ||--o{ ot_anaesthesia_addendum : "record_id"
    ot_booking ||--o| ot_case : "booking_id"
    ot_case |o--o{ mrd_chart_procedure : "ot_case_id"
    ot_case ||--o{ ot_checklist_phase : "case_id"
    ot_case ||--o{ ot_item_use : "case_id"
    ot_case ||--o| ot_anaesthesia_record : "case_id"
    ot_case ||--o| ot_operation_note : "case_id"
    ot_checklist_item ||--o{ ot_checklist_answer : "item_code"
    ot_checklist_phase ||--o{ ot_checklist_answer : "phase_id"
    ot_operation_note ||--o{ ot_operation_note_addendum : "note_id"
    patient ||--o{ ot_case : "patient_id"
```

Stub tables in this diagram: `billable_service` ([billing](billing.md)), `drug_batch` ([pharmacy](pharmacy.md)), `drug_item` ([pharmacy](pharmacy.md)), `mrd_chart_procedure` ([records](records.md)), `ot_booking` ([ot](ot.md)), `patient` ([patients](patients.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `ot_case` | `booking_id` | `ot_booking` | [ot](ot.md) |
| `ot_case` | `patient_id` | `patient` | [patients](patients.md) |
| `ot_item_use` | `batch_id` | `drug_batch` | [pharmacy](pharmacy.md) |
| `ot_item_use` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `ot_operation_note` | `procedure_service_id` | `billable_service` | [billing](billing.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `ot_case` | `mrd_chart_procedure` | `ot_case_id` | [records](records.md) |
