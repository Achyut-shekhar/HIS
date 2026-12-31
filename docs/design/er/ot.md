<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# ot: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/ot.prisma`. **5 tables**, 11 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    ot_booking {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        uuid procedure_service_id FK
        varchar_200 procedure_text
        varchar_14 side
        uuid surgeon_staff_id FK
        varchar_200 assistant_text "nullable"
        uuid anaesthetist_staff_id FK "nullable"
        varchar_16 planned_anaesthesia "nullable"
        uuid theatre_id FK
        timestamptz start_at
        int duration_min
        timestamptz end_at
        varchar_300 implants_note "nullable"
        varchar_300 notes "nullable"
        varchar_12 status
        varchar_200 cancel_reason "nullable"
        timestamptz cancelled_at "nullable"
        uuid cancelled_by_id "nullable"
        varchar_200 reschedule_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_booking_implant {
        uuid id PK
        uuid booking_id FK "unique with booking_id+item_id"
        uuid item_id FK "unique with booking_id+item_id"
        int quantity
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_pac {
        uuid id PK
        uuid booking_id FK "unique with booking_id+version"
        int version "unique with booking_id+version"
        varchar_3 asa_class
        bool emergency
        smallint mallampati
        varchar_300 airway_notes "nullable"
        varchar_1000 history
        varchar_500 investigations "nullable"
        varchar_20 fitness
        varchar_500 conditions "nullable"
        varchar_200 fasting_advice "nullable"
        varchar_16 planned_anaesthesia
        timestamptz signed_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_procedure_consent {
        uuid id PK
        uuid booking_id FK
        varchar_30 form_no
        varchar_10 signer_kind
        varchar_100 signer_name "nullable"
        varchar_40 signer_relationship "nullable"
        char_10 signer_phone "nullable"
        varchar_10 language
        timestamptz signed_at
        bool anaesthesia_included
        timestamptz voided_at "nullable"
        uuid voided_by_id "nullable"
        varchar_200 void_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ot_theatre {
        uuid id PK
        varchar_20 code UK
        varchar_60 name
        uuid unit_id FK
        bool active
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    billable_service
    drug_item
    ot_case
    patient
    staff
    unit
    admission ||--o{ ot_booking : "admission_id"
    billable_service ||--o{ ot_booking : "procedure_service_id"
    drug_item ||--o{ ot_booking_implant : "item_id"
    ot_booking ||--o{ ot_booking_implant : "booking_id"
    ot_booking ||--o{ ot_pac : "booking_id"
    ot_booking ||--o| ot_case : "booking_id"
    ot_booking ||--o| ot_procedure_consent : "booking_id"
    ot_theatre ||--o{ ot_booking : "theatre_id"
    patient ||--o{ ot_booking : "patient_id"
    staff |o--o{ ot_booking : "anaesthetist_staff_id"
    staff ||--o{ ot_booking : "surgeon_staff_id"
    unit ||--o{ ot_theatre : "unit_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `billable_service` ([billing](billing.md)), `drug_item` ([pharmacy](pharmacy.md)), `ot_case` ([ot-case](ot-case.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `ot_booking_implant` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `ot_booking` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ot_booking` | `procedure_service_id` | `billable_service` | [billing](billing.md) |
| `ot_booking` | `patient_id` | `patient` | [patients](patients.md) |
| `ot_booking` | `anaesthetist_staff_id` | `staff` | [hr](hr.md) |
| `ot_theatre` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `ot_booking` | `ot_case` | `booking_id` | [ot-case](ot-case.md) |
