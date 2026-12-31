<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# workforce-training: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/workforce-training.prisma`. **5 tables**, 9 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    hr_training_attendee {
        uuid id PK
        uuid session_id FK "unique with session_id+staff_id"
        uuid staff_id FK "unique with session_id+staff_id"
        hr_training_attendance attendance "enum"
        hr_training_result result "nullable; enum"
        uuid marked_by_id "nullable"
        timestamptz marked_at "nullable"
        timestamptz removed_at "nullable"
        uuid removed_by_id "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_training_completion {
        uuid id PK
        uuid staff_id FK "unique with staff_id+course_id+completed_on"
        uuid course_id FK "unique with staff_id+course_id+completed_on"
        date completed_on "unique with staff_id+course_id+completed_on"
        date valid_until "nullable"
        hr_completion_source source "enum"
        uuid session_id FK "nullable"
        uuid attendee_id FK "nullable"
        varchar_120 issuer "nullable"
        varchar_60 certificate_no "nullable"
        timestamptz voided_at "nullable"
        uuid voided_by_id "nullable"
        varchar_300 void_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_training_course {
        uuid id PK
        varchar_20 code UK
        varchar_120 name
        int validity_months "nullable"
        bool active
        bool starting_value
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_training_requirement {
        uuid id PK
        uuid course_id FK "unique with course_id+designation_id"
        uuid designation_id FK "nullable; unique with course_id+designation_id"
        bool active
        bool starting_value
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    hr_training_session {
        uuid id PK
        uuid course_id FK
        timestamptz starts_at
        timestamptz ends_at
        varchar_120 place
        varchar_120 trainer
        int capacity
        hr_training_session_status status "enum"
        varchar_300 cancel_reason "nullable"
        uuid cancelled_by_id "nullable"
        timestamptz cancelled_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    designation
    staff
    designation |o--o{ hr_training_requirement : "designation_id"
    hr_training_attendee |o--o| hr_training_completion : "attendee_id"
    hr_training_course ||--o{ hr_training_completion : "course_id"
    hr_training_course ||--o{ hr_training_session : "course_id"
    hr_training_course ||--o| hr_training_requirement : "course_id"
    hr_training_session |o--o{ hr_training_completion : "session_id"
    hr_training_session ||--o{ hr_training_attendee : "session_id"
    staff ||--o{ hr_training_attendee : "staff_id"
    staff ||--o{ hr_training_completion : "staff_id"
```

Stub tables in this diagram: `designation` ([hr](hr.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `hr_training_attendee` | `staff_id` | `staff` | [hr](hr.md) |
| `hr_training_completion` | `staff_id` | `staff` | [hr](hr.md) |
| `hr_training_requirement` | `designation_id` | `designation` | [hr](hr.md) |

## Referenced from other schema files

None.

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `hr_completion_source`, `hr_training_attendance`, `hr_training_result`, `hr_training_session_status`. Values are in the Prisma schema file.
