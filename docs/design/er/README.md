<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# Entity-relationship diagrams of the HIS database

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

These diagrams show every table of the HIS PostgreSQL database and the foreign keys between them: **319 tables**, **711 foreign keys**, in **39 schema files** (one per module area, see `backend/prisma/schema/`). Each schema file has its own page below.

## How to read the diagrams

- Each box is a table, named with its real SQL name (snake_case). Each row is a column: type, name, then markers.
- **PK** primary key. **FK** foreign key (the relation line carries the column name). **UK** unique on that column alone; a unique over several columns is written in the column's note ("unique with a+b").
- Quoted notes after a column: `nullable` (the column accepts NULL), `enum` (a PostgreSQL enum type, shown as its type name).
- Types: `varchar_30` is varchar(30), `numeric_12_2` is numeric(12,2), `*_array` is an array, `timestamptz` is a UTC timestamp, `date` is a hospital-local date (Asia/Kolkata) and money columns are `bigint` integer paise.
- Relation lines use crow's-foot notation. The line is drawn from the referenced (parent) table to the referencing (child) table:
  - `||--o{` one parent, zero or many children, the foreign key is required (NOT NULL).
  - `|o--o{` the foreign key is optional (nullable): a child may have no parent.
  - `||--o|` and `|o--o|` one-to-one: the foreign key column is also unique (or the primary key).
  - The label on the line is the foreign key column (or columns, for a composite key).
- A **stub** is a box with a name and no columns. It is a table that belongs to another schema file, drawn only so a relation can be seen. Open the file named under the diagram to see its columns.
- Not drawn as relations: the audit columns `created_by_id` and `updated_by_id` (listed as plain columns: the database triggers stamp them from the session user and they are not declared as foreign keys). Not in the diagrams at all: indexes, CHECK constraints, triggers and grants. See [docs/database.md](../../database.md).
- Large files are split into blocks by feature under headings so each block renders; relations between blocks are listed in text.
- A table that has more than 12 references from other files (for example `patient`, `staff` and `app_user`) shows those inbound references in the "Referenced from other schema files" table, not as lines.

## Overview: core entities

A map of the main tables only, without columns. Only foreign keys between these tables are drawn; the others are in the per-file diagrams.

```mermaid
erDiagram
    admission
    admission_request
    alert
    app_user
    approval_request
    audit_event
    bed
    bed_stay
    billable_service
    cashier_session
    charge
    clinical_order
    clinical_order_item
    department
    dispense
    drug_batch
    drug_item
    encounter
    goods_receipt
    ins_case
    lab_report_version
    lab_result
    lab_sample
    lab_test_definition
    mrd_chart
    ot_case
    patient
    pharmacy_store
    prescription
    rad_booking
    rad_report_version
    rad_study_definition
    receipt
    role
    staff
    tariff
    unit
    admission ||--o| bed_stay : "admission_id"
    admission ||--o| ins_case : "admission_id"
    admission ||--o| mrd_chart : "admission_id"
    admission_request ||--o| admission : "admission_request_id"
    app_user |o--o{ encounter : "not_seen_by_id"
    app_user ||--o| cashier_session : "cashier_user_id"
    bed ||--o{ bed_stay : "bed_id"
    billable_service |o--o{ charge : "service_id"
    billable_service ||--o{ clinical_order_item : "service_id"
    billable_service ||--o{ encounter : "consultation_service_id"
    billable_service ||--o{ tariff : "service_id"
    billable_service ||--o| lab_test_definition : "service_id"
    billable_service ||--o| rad_study_definition : "service_id"
    cashier_session ||--o{ receipt : "cashier_session_id"
    clinical_order ||--o{ clinical_order_item : "order_id"
    clinical_order_item ||--o| lab_result : "order_item_id"
    clinical_order_item ||--o| rad_booking : "order_item_id"
    department |o--o{ alert : "department_id"
    department |o--o{ billable_service : "department_id"
    department |o--o{ staff : "department_id"
    department |o--o{ unit : "department_id"
    department ||--o{ admission : "department_id"
    department ||--o{ admission_request : "department_id"
    department ||--o{ encounter : "department_id"
    drug_item ||--o{ drug_batch : "item_id"
    encounter ||--o{ admission_request : "source_encounter_id"
    encounter ||--o{ charge : "encounter_id"
    encounter ||--o{ clinical_order : "encounter_id"
    encounter ||--o{ clinical_order_item : "encounter_id"
    encounter ||--o{ dispense : "encounter_id"
    encounter ||--o{ lab_result : "encounter_id"
    encounter ||--o{ lab_sample : "encounter_id"
    encounter ||--o{ prescription : "encounter_id"
    encounter ||--o{ rad_booking : "encounter_id"
    encounter ||--o{ receipt : "encounter_id"
    encounter ||--o| admission : "encounter_id"
    lab_result ||--o{ lab_report_version : "result_id"
    lab_sample |o--o{ lab_sample : "recollect_of_id"
    lab_sample ||--o{ lab_result : "sample_id"
    patient |o--o{ alert : "patient_id"
    patient |o--o{ patient : "merged_into_id"
    patient ||--o{ admission_request : "patient_id"
    patient ||--o{ charge : "patient_id"
    patient ||--o{ clinical_order : "patient_id"
    patient ||--o{ clinical_order_item : "patient_id"
    patient ||--o{ dispense : "patient_id"
    patient ||--o{ encounter : "patient_id"
    patient ||--o{ ins_case : "patient_id"
    patient ||--o{ lab_result : "patient_id"
    patient ||--o{ lab_sample : "patient_id"
    patient ||--o{ mrd_chart : "patient_id"
    patient ||--o{ ot_case : "patient_id"
    patient ||--o{ prescription : "patient_id"
    patient ||--o{ rad_booking : "patient_id"
    patient ||--o{ receipt : "patient_id"
    patient ||--o| admission : "patient_id"
    pharmacy_store ||--o{ dispense : "store_id"
    pharmacy_store ||--o{ goods_receipt : "store_id"
    prescription ||--o| dispense : "prescription_id"
    rad_booking ||--o{ rad_report_version : "booking_id"
    staff |o--o{ alert : "acknowledged_by_staff_id"
    staff |o--o{ alert : "named_staff_id"
    staff |o--o{ charge : "doctor_staff_id"
    staff |o--o{ encounter : "doctor_staff_id"
    staff |o--o{ mrd_chart : "closed_by_staff_id"
    staff |o--o{ mrd_chart : "file_received_by_staff_id"
    staff |o--o{ tariff : "doctor_id"
    staff |o--o| app_user : "staff_id"
    staff ||--o{ admission : "consultant_staff_id"
    staff ||--o{ admission_request : "consultant_staff_id"
    staff ||--o{ clinical_order : "ordered_by_staff_id"
    staff ||--o{ prescription : "doctor_staff_id"
    tariff |o--o{ charge : "tariff_id"
    unit |o--o{ alert : "unit_id"
    unit |o--o| pharmacy_store : "unit_id"
    unit ||--o{ bed : "unit_id"
```

## Diagram files

| Diagram | Tables | Foreign keys | Relations to other files | Diagram blocks |
|---|---|---|---|---|
| [alerts](alerts.md) | 4 | 11 | 7 | 1 |
| [base](base.md) | 0 | 0 | 0 | 1 |
| [billing](billing.md) | 25 | 63 | 27 | 1 |
| [census](census.md) | 4 | 13 | 9 | 1 |
| [emergency](emergency.md) | 8 | 19 | 10 | 1 |
| [facilities-assets](facilities-assets.md) | 5 | 4 | 2 | 1 |
| [facilities-cleaning](facilities-cleaning.md) | 3 | 9 | 2 | 1 |
| [facilities-compliance](facilities-compliance.md) | 6 | 18 | 9 | 1 |
| [facilities-requests](facilities-requests.md) | 4 | 10 | 4 | 1 |
| [facilities-upkeep](facilities-upkeep.md) | 3 | 7 | 6 | 1 |
| [facilities-waste](facilities-waste.md) | 5 | 10 | 3 | 1 |
| [feedback](feedback.md) | 4 | 23 | 16 | 1 |
| [hr](hr.md) | 4 | 7 | 3 | 1 |
| [incidents](incidents.md) | 3 | 13 | 5 | 1 |
| [inpatient](inpatient.md) | 41 | 132 | 65 | 4 |
| [insurance](insurance.md) | 6 | 11 | 6 | 1 |
| [lab](lab.md) | 12 | 25 | 8 | 1 |
| [mis](mis.md) | 17 | 9 | 0 | 1 |
| [mlc](mlc.md) | 2 | 1 | 0 | 1 |
| [opd](opd.md) | 18 | 54 | 29 | 1 |
| [ot-case](ot-case.md) | 9 | 13 | 5 | 1 |
| [ot](ot.md) | 5 | 11 | 6 | 1 |
| [packages](packages.md) | 8 | 18 | 10 | 1 |
| [patients](patients.md) | 10 | 13 | 0 | 1 |
| [pharmacy](pharmacy.md) | 23 | 54 | 19 | 1 |
| [platform](platform.md) | 21 | 14 | 1 | 1 |
| [purchasing](purchasing.md) | 3 | 8 | 6 | 1 |
| [quality](quality.md) | 3 | 9 | 7 | 1 |
| [radiology](radiology.md) | 9 | 17 | 6 | 1 |
| [records](records.md) | 11 | 27 | 14 | 1 |
| [stay-ends](stay-ends.md) | 9 | 23 | 10 | 1 |
| [stores-masters](stores-masters.md) | 7 | 12 | 9 | 1 |
| [stores-stock](stores-stock.md) | 9 | 22 | 11 | 1 |
| [workforce-attendance](workforce-attendance.md) | 2 | 2 | 1 | 1 |
| [workforce-exit](workforce-exit.md) | 2 | 2 | 1 | 1 |
| [workforce-leave](workforce-leave.md) | 3 | 8 | 5 | 1 |
| [workforce-renewals](workforce-renewals.md) | 1 | 1 | 1 | 1 |
| [workforce-roster](workforce-roster.md) | 5 | 9 | 6 | 1 |
| [workforce-training](workforce-training.md) | 5 | 9 | 3 | 1 |
| **Total** | **319** | **711** | **332** | |

## Tables with no foreign key

21 tables neither reference nor are referenced by any table through a foreign key: settings and register tables, and tables that point at other records by kind and id (for example `approval_request` and `audit_event`) rather than by a foreign key. They appear in their file's diagram with no relation line.

- `app_setting` ([platform](platform.md))
- `approval_request` ([platform](platform.md))
- `audit_event` ([platform](platform.md))
- `billing_day_close` ([billing](billing.md))
- `billing_setting` ([billing](billing.md))
- `fac_priority_limit` ([facilities-assets](facilities-assets.md))
- `fac_priority_limit_history` ([facilities-assets](facilities-assets.md))
- `idempotency_key` ([platform](platform.md))
- `ip_med_frequency_time` ([inpatient](inpatient.md))
- `job_run` ([platform](platform.md))
- `master_change` ([platform](platform.md))
- `mis_daily_value` ([mis](mis.md))
- `mis_digest_setting` ([mis](mis.md))
- `mis_kpi_definition_version` ([mis](mis.md))
- `mis_kpi_proposal` ([mis](mis.md))
- `mis_monthly_setting` ([mis](mis.md))
- `mis_restatement` ([mis](mis.md))
- `number_series_counter` ([platform](platform.md))
- `pharmacy_limited_amount` ([stores-masters](stores-masters.md))
- `rate_limit` ([platform](platform.md))
- `security_event` ([platform](platform.md))

## PNG images

Every diagram is also an image in [png/](png/), for slides, documents and printing: `overview.png` is the map above, `<file>.png` each page's diagram, and `<file>-<n>.png` each block of a split page (for example `inpatient-1.png` to `inpatient-4.png`). Regenerate them after `npm run docs:er -w backend` with `npm run docs:er:png -w backend` (it uses Playwright's Chromium and loads Mermaid from the internet).

## How this is made

Generated by `backend/scripts/er-diagram.js` from `backend/prisma/schema/*.prisma` (the table name is each model's `@@map`; a relation is drawn only where the schema declares it with `@relation(fields: ...)`). The Prisma schema is complete: the foreign keys of a database built by replaying every migration (`pg_constraint`) equal the relations declared in the schema, so none exist only in hand-written SQL (`npm run db:check` keeps migrations and schema identical).

Regenerate after any schema change: `npm run docs:er -w backend`. The output is sorted, so a run with no schema change produces no diff. `npm run docs:er -w backend -- --check` fails when the files are out of date.
