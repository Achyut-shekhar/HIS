<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# feedback: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/feedback.prisma`. **4 tables**, 23 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    qa_complaint {
        uuid id PK
        varchar_24 number UK
        varchar_12 source
        varchar_11 received_via
        uuid department_id FK
        uuid patient_id FK "nullable"
        uuid encounter_id FK "nullable"
        uuid admission_id FK "nullable"
        uuid response_id FK, UK "nullable"
        varchar_16 category
        varchar_2000 text
        bool wants_contact
        varchar_10 contact_number "nullable"
        uuid recorded_by_staff_id FK "nullable"
        date received_on
        date reply_due_on
        varchar_9 status
        int version
        timestamptz replied_at "nullable"
        uuid replied_by_staff_id FK "nullable"
        varchar_11 reply_method "nullable"
        varchar_2000 reply_text "nullable"
        timestamptz closed_at "nullable"
        uuid closed_by_staff_id FK "nullable"
        varchar_13 outcome "nullable"
        varchar_1000 close_note "nullable"
        timestamptz withdrawn_at "nullable"
        uuid withdrawn_by_staff_id FK "nullable"
        varchar_300 withdrawn_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    qa_complaint_event {
        uuid id PK
        uuid complaint_id FK
        varchar_14 kind
        timestamptz at
        uuid by_staff_id FK "nullable"
        varchar_1000 note "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    qa_feedback_link {
        uuid id PK
        bytea token_hash UK
        varchar_10 kind
        uuid encounter_id FK "nullable"
        uuid admission_id FK "nullable"
        uuid patient_id FK
        uuid department_id FK
        uuid doctor_staff_id FK "nullable"
        date service_date
        date expires_on
        varchar_4 status
        timestamptz used_at "nullable"
        timestamptz voided_at "nullable"
        varchar_14 void_reason "nullable"
        uuid made_by_staff_id FK
        timestamptz made_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    qa_feedback_response {
        uuid id PK
        uuid link_id FK, UK "nullable"
        varchar_10 kind
        uuid encounter_id FK "nullable"
        uuid admission_id FK "nullable"
        uuid patient_id FK
        uuid department_id FK
        uuid doctor_staff_id FK "nullable"
        date service_date
        varchar_6 channel
        smallint overall
        smallint doctor_care "nullable"
        smallint waiting_time "nullable"
        smallint front_desk "nullable"
        smallint cleanliness "nullable"
        smallint nursing_care "nullable"
        smallint food "nullable"
        smallint billing_discharge "nullable"
        varchar_1000 comment "nullable"
        bool wants_contact
        date received_on
        uuid entered_by_id
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    department
    encounter
    patient
    staff
    admission |o--o{ qa_complaint : "admission_id"
    admission |o--o| qa_feedback_link : "admission_id"
    admission |o--o| qa_feedback_response : "admission_id"
    department ||--o{ qa_complaint : "department_id"
    department ||--o{ qa_feedback_link : "department_id"
    department ||--o{ qa_feedback_response : "department_id"
    encounter |o--o{ qa_complaint : "encounter_id"
    encounter |o--o| qa_feedback_link : "encounter_id"
    encounter |o--o| qa_feedback_response : "encounter_id"
    patient |o--o{ qa_complaint : "patient_id"
    patient ||--o{ qa_feedback_link : "patient_id"
    patient ||--o{ qa_feedback_response : "patient_id"
    qa_complaint ||--o{ qa_complaint_event : "complaint_id"
    qa_feedback_link |o--o| qa_feedback_response : "link_id"
    qa_feedback_response |o--o| qa_complaint : "response_id"
    staff |o--o{ qa_complaint : "closed_by_staff_id"
    staff |o--o{ qa_complaint : "recorded_by_staff_id"
    staff |o--o{ qa_complaint : "replied_by_staff_id"
    staff |o--o{ qa_complaint : "withdrawn_by_staff_id"
    staff |o--o{ qa_complaint_event : "by_staff_id"
    staff |o--o{ qa_feedback_link : "doctor_staff_id"
    staff |o--o{ qa_feedback_response : "doctor_staff_id"
    staff ||--o{ qa_feedback_link : "made_by_staff_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `department` ([platform](platform.md)), `encounter` ([opd](opd.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `qa_complaint_event` | `by_staff_id` | `staff` | [hr](hr.md) |
| `qa_complaint` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `qa_complaint` | `department_id` | `department` | [platform](platform.md) |
| `qa_complaint` | `encounter_id` | `encounter` | [opd](opd.md) |
| `qa_complaint` | `patient_id` | `patient` | [patients](patients.md) |
| `qa_complaint` | `withdrawn_by_staff_id` | `staff` | [hr](hr.md) |
| `qa_feedback_link` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `qa_feedback_link` | `department_id` | `department` | [platform](platform.md) |
| `qa_feedback_link` | `encounter_id` | `encounter` | [opd](opd.md) |
| `qa_feedback_link` | `patient_id` | `patient` | [patients](patients.md) |
| `qa_feedback_link` | `made_by_staff_id` | `staff` | [hr](hr.md) |
| `qa_feedback_response` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `qa_feedback_response` | `department_id` | `department` | [platform](platform.md) |
| `qa_feedback_response` | `encounter_id` | `encounter` | [opd](opd.md) |
| `qa_feedback_response` | `patient_id` | `patient` | [patients](patients.md) |
| `qa_feedback_response` | `doctor_staff_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

None.
