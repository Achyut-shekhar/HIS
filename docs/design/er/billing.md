<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# billing: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/billing.prisma`. **25 tables**, 63 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

```mermaid
erDiagram
    billable_service {
        uuid id PK
        varchar_24 code UK
        varchar_120 name
        billing_service_category category "enum"
        uuid department_id FK "nullable"
        bool doctor_pricing
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_approval_limit {
        uuid id PK
        varchar_40 role_code
        varchar_10 scope
        bigint max_paise "nullable"
        date valid_from
        date valid_to "nullable"
        uuid change_id FK, UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_day_close {
        uuid id PK
        date business_date UK
        int session_count
        int receipt_count
        int refund_count
        bigint receipt_cash_paise
        bigint receipt_card_paise
        bigint receipt_upi_paise
        bigint refund_cash_paise
        bigint refund_card_paise
        bigint refund_upi_paise
        bigint expected_cash_paise
        bigint counted_cash_paise
        bigint card_settled_paise
        bigint upi_settled_paise
        bigint cash_diff_paise
        bigint card_diff_paise
        bigint upi_diff_paise
        varchar_500 reason "nullable"
        timestamptz closed_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_discount {
        uuid id PK
        uuid charge_id FK
        bigint amount_paise
        varchar_24 reason_code FK
        varchar_300 note "nullable"
        billing_discount_status status "enum"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_discount_reason {
        varchar_24 code PK
        varchar_60 name
        bool note_required
        bool active
        int sort_order
    }
    billing_limit_change {
        uuid id PK
        varchar_40 role_code "unique with role_code+scope"
        varchar_10 scope "unique with role_code+scope"
        bigint max_paise "nullable"
        varchar_300 reason
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_refund {
        uuid id PK
        uuid charge_id FK "nullable"
        uuid receipt_id FK
        bigint amount_paise
        varchar_24 reason_code FK
        varchar_300 note "nullable"
        billing_refund_status status "enum"
        int version
        varchar_20 refund_no UK "nullable"
        uuid cashier_session_id FK "nullable"
        uuid final_bill_id FK "nullable"
        varchar_100 payee_name "nullable"
        varchar_40 payee_relation "nullable"
        billing_payment_mode mode "nullable; enum"
        varchar_40 reference "nullable"
        timestamptz paid_at "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billing_refund_reason {
        varchar_24 code PK
        varchar_60 name
        bool note_required
        bool active
        int sort_order
    }
    billing_setting {
        uuid id PK
        bool singleton UK
        int interim_every_days
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    cashier_session {
        uuid id PK
        uuid cashier_user_id FK
        varchar_40 counter_name
        date business_date
        bigint opening_float_paise
        timestamptz opened_at
        billing_cashier_session_status status "enum"
        timestamptz closed_at "nullable"
        bigint counted_cash_paise "nullable"
        bigint expected_cash_paise "nullable"
        varchar_200 difference_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    catalogue_change {
        uuid id PK
        varchar_500 note "nullable"
        billing_change_source source "enum"
        varchar_120 file_name "nullable"
        char_64 file_sha256 "nullable"
        int line_count
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    catalogue_change_line {
        uuid id PK
        uuid catalogue_change_id FK "unique with catalogue_change_id+line_no"
        int line_no "unique with catalogue_change_id+line_no"
        int source_row "nullable"
        billing_catalogue_op op "enum"
        varchar_24 code
        uuid service_id FK "nullable"
        uuid price_list_id FK "nullable"
        int basis_version "nullable"
        varchar_120 name "nullable"
        billing_service_category category "nullable; enum"
        uuid department_id FK "nullable"
        bool doctor_pricing "nullable"
        billing_payer_type payer_type "nullable; enum"
        bool fallback_to_cash "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    charge {
        uuid id PK
        uuid patient_id FK
        uuid encounter_id FK
        billing_charge_source source_type "enum; unique with source_type+source_id+entry_type"
        uuid source_id "unique with source_type+source_id+entry_type"
        billing_charge_entry entry_type "enum; unique with source_type+source_id+entry_type"
        uuid service_id FK "nullable"
        uuid doctor_staff_id FK "nullable"
        uuid price_list_id FK
        uuid tariff_id FK "nullable"
        bigint amount_paise
        varchar_200 description "nullable"
        int quantity "nullable"
        date service_date
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    charge_credit {
        uuid id PK
        uuid charge_id FK
        uuid patient_id FK
        uuid encounter_id FK
        uuid return_id FK, UK
        int units
        bigint amount_paise
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    charge_exception {
        uuid id PK
        uuid patient_id FK
        uuid encounter_id FK
        billing_charge_source source_type "enum; unique with source_type+source_id"
        uuid source_id "unique with source_type+source_id"
        uuid service_id FK
        uuid doctor_staff_id FK "nullable"
        uuid price_list_id FK
        date service_date
        billing_no_tariff_reason reason "enum"
        int quantity "nullable"
        timestamptz resolved_at "nullable"
        uuid resolved_by_id FK "nullable"
        uuid charge_id FK, UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_bill {
        uuid id PK
        varchar_20 number UK
        varchar_7 kind
        varchar_10 status
        uuid admission_id FK
        uuid patient_id FK
        uuid encounter_id FK
        uuid price_list_id FK
        timestamptz made_at
        date billed_through "nullable"
        bigint charges_paise
        bigint reversals_paise
        bigint credits_paise
        bigint discounts_paise
        bigint net_charges_paise
        bigint deposits_paise
        bigint settlements_paise
        bigint deposit_refunds_paid_paise
        bigint balance_paise
        bigint package_price_paise
        bigint covered_paise
        bigint concessions_paise
        uuid admission_package_id FK "nullable"
        jsonb package_snapshot "nullable"
        uuid supersedes_id FK, UK "nullable"
        varchar_300 reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_bill_line {
        uuid id PK
        uuid bill_id FK "unique with bill_id+line_no"
        int line_no "unique with bill_id+line_no"
        uuid charge_id FK "nullable"
        uuid credit_id FK "nullable"
        uuid concession_id FK "nullable"
        date service_date
        varchar_12 category
        varchar_10 kind
        varchar_200 description
        int quantity
        bigint unit_price_paise "nullable"
        bigint amount_paise
        bigint covered_paise
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_concession {
        uuid id PK
        uuid admission_id FK
        uuid encounter_id FK
        uuid patient_id FK
        bigint amount_paise
        varchar_24 reason_code FK
        varchar_300 note "nullable"
        varchar_9 status
        timestamptz decided_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_discharge_credit {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        uuid final_bill_id FK
        uuid case_id FK "nullable"
        varchar_40 final_approval_reference "nullable"
        bigint amount_paise
        varchar_16 reason
        varchar_40 payer_reference "nullable"
        varchar_500 note "nullable"
        varchar_10 status
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    price_list {
        uuid id PK
        varchar_16 code UK
        varchar_100 name
        billing_payer_type payer_type "enum"
        bool fallback_to_cash
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    receipt {
        uuid id PK
        varchar_20 receipt_no UK
        uuid cashier_session_id FK
        uuid patient_id FK
        uuid encounter_id FK
        billing_receipt_kind kind "enum"
        bigint amount_paise
        billing_payment_mode mode "enum"
        varchar_40 reference "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    receipt_allocation {
        uuid id PK
        uuid receipt_id FK
        uuid charge_id FK, UK
        bigint amount_paise
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    tariff {
        uuid id PK
        uuid price_list_id FK
        uuid service_id FK
        uuid doctor_id FK "nullable"
        bigint amount_paise
        date valid_from
        date valid_to "nullable"
        uuid change_line_id FK, UK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    tariff_change {
        uuid id PK
        date effective_from
        billing_tariff_change_reason reason "enum"
        varchar_500 note "nullable"
        billing_change_source source "enum"
        varchar_120 file_name "nullable"
        char_64 file_sha256 "nullable"
        int line_count
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    tariff_change_line {
        uuid id PK
        uuid tariff_change_id FK "unique with tariff_change_id+line_no"
        int line_no "unique with tariff_change_id+line_no"
        int source_row "nullable"
        uuid price_list_id FK
        uuid service_id FK
        uuid doctor_id FK "nullable"
        billing_tariff_action action "enum"
        bigint amount_paise "nullable"
        uuid basis_tariff_id FK "nullable"
        bigint basis_amount_paise "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission
    admission_estimate
    admission_estimate_line
    app_user
    bed_class
    bed_class_service_event
    billing_package_inclusion
    billing_package_price
    census_line
    clinical_order_item
    department
    encounter
    ins_case
    ins_case_eligibility
    ins_payer_rule
    ip_admission_package
    ip_gate_pass
    ip_med_return
    ip_payer_change
    lab_test_definition
    ot_booking
    ot_operation_note
    patient
    rad_study_definition
    staff
    admission ||--o{ ip_discharge_credit : "admission_id"
    admission ||--o| ip_bill : "admission_id"
    admission ||--o| ip_concession : "admission_id"
    app_user |o--o{ charge_exception : "resolved_by_id"
    app_user ||--o| cashier_session : "cashier_user_id"
    billable_service |o--o{ billing_package_inclusion : "service_id"
    billable_service |o--o{ catalogue_change_line : "service_id"
    billable_service |o--o{ charge : "service_id"
    billable_service |o--o{ ot_operation_note : "procedure_service_id"
    billable_service ||--o{ admission_estimate_line : "service_id"
    billable_service ||--o{ bed_class : "service_id"
    billable_service ||--o{ bed_class_service_event : "from_service_id"
    billable_service ||--o{ bed_class_service_event : "to_service_id"
    billable_service ||--o{ census_line : "service_id"
    billable_service ||--o{ charge_exception : "service_id"
    billable_service ||--o{ clinical_order_item : "service_id"
    billable_service ||--o{ encounter : "consultation_service_id"
    billable_service ||--o{ ot_booking : "procedure_service_id"
    billable_service ||--o{ tariff : "service_id"
    billable_service ||--o{ tariff_change_line : "service_id"
    billable_service ||--o| lab_test_definition : "service_id"
    billable_service ||--o| rad_study_definition : "service_id"
    billing_discount_reason ||--o{ billing_discount : "reason_code"
    billing_discount_reason ||--o{ ip_concession : "reason_code"
    billing_limit_change |o--o| billing_approval_limit : "change_id"
    billing_refund_reason ||--o{ billing_refund : "reason_code"
    cashier_session |o--o{ billing_refund : "cashier_session_id"
    cashier_session ||--o{ receipt : "cashier_session_id"
    catalogue_change ||--o{ catalogue_change_line : "catalogue_change_id"
    charge |o--o{ ip_bill_line : "charge_id"
    charge |o--o| billing_refund : "charge_id"
    charge |o--o| charge_exception : "charge_id"
    charge ||--o{ charge_credit : "charge_id"
    charge ||--o| billing_discount : "charge_id"
    charge ||--o| receipt_allocation : "charge_id"
    charge_credit |o--o{ ip_bill_line : "credit_id"
    department |o--o{ billable_service : "department_id"
    department |o--o{ catalogue_change_line : "department_id"
    encounter ||--o{ charge : "encounter_id"
    encounter ||--o{ charge_credit : "encounter_id"
    encounter ||--o{ charge_exception : "encounter_id"
    encounter ||--o{ ip_bill : "encounter_id"
    encounter ||--o{ ip_concession : "encounter_id"
    encounter ||--o{ receipt : "encounter_id"
    ins_case |o--o{ ip_discharge_credit : "case_id"
    ip_admission_package |o--o{ ip_bill : "admission_package_id"
    ip_bill |o--o{ billing_refund : "final_bill_id"
    ip_bill |o--o| ip_bill : "supersedes_id"
    ip_bill ||--o{ ip_bill_line : "bill_id"
    ip_bill ||--o{ ip_gate_pass : "final_bill_id"
    ip_bill ||--o| ip_discharge_credit : "final_bill_id"
    ip_concession |o--o{ ip_bill_line : "concession_id"
    ip_med_return ||--o| charge_credit : "return_id"
    patient ||--o{ charge : "patient_id"
    patient ||--o{ charge_credit : "patient_id"
    patient ||--o{ charge_exception : "patient_id"
    patient ||--o{ ip_bill : "patient_id"
    patient ||--o{ ip_concession : "patient_id"
    patient ||--o{ ip_discharge_credit : "patient_id"
    patient ||--o{ receipt : "patient_id"
    price_list |o--o{ catalogue_change_line : "price_list_id"
    price_list ||--o{ admission : "price_list_id"
    price_list ||--o{ admission_estimate : "price_list_id"
    price_list ||--o{ billing_package_price : "price_list_id"
    price_list ||--o{ census_line : "price_list_id"
    price_list ||--o{ charge : "price_list_id"
    price_list ||--o{ charge_exception : "price_list_id"
    price_list ||--o{ encounter : "price_list_id"
    price_list ||--o{ ins_case : "price_list_id"
    price_list ||--o{ ins_case_eligibility : "price_list_id"
    price_list ||--o{ ins_payer_rule : "price_list_id"
    price_list ||--o{ ip_admission_package : "price_list_id"
    price_list ||--o{ ip_bill : "price_list_id"
    price_list ||--o{ ip_payer_change : "from_price_list_id"
    price_list ||--o{ ip_payer_change : "to_price_list_id"
    price_list ||--o{ tariff : "price_list_id"
    price_list ||--o{ tariff_change_line : "price_list_id"
    receipt ||--o{ receipt_allocation : "receipt_id"
    receipt ||--o| billing_refund : "receipt_id"
    staff |o--o{ charge : "doctor_staff_id"
    staff |o--o{ charge_exception : "doctor_staff_id"
    staff |o--o{ tariff : "doctor_id"
    staff |o--o{ tariff_change_line : "doctor_id"
    tariff |o--o{ charge : "tariff_id"
    tariff |o--o{ tariff_change_line : "basis_tariff_id"
    tariff_change ||--o{ tariff_change_line : "tariff_change_id"
    tariff_change_line ||--o| tariff : "change_line_id"
```

Stub tables in this diagram: `admission` ([inpatient](inpatient.md)), `admission_estimate` ([inpatient](inpatient.md)), `admission_estimate_line` ([inpatient](inpatient.md)), `app_user` ([platform](platform.md)), `bed_class` ([inpatient](inpatient.md)), `bed_class_service_event` ([inpatient](inpatient.md)), `billing_package_inclusion` ([packages](packages.md)), `billing_package_price` ([packages](packages.md)), `census_line` ([census](census.md)), `clinical_order_item` ([opd](opd.md)), `department` ([platform](platform.md)), `encounter` ([opd](opd.md)), `ins_case` ([insurance](insurance.md)), `ins_case_eligibility` ([insurance](insurance.md)), `ins_payer_rule` ([insurance](insurance.md)), `ip_admission_package` ([packages](packages.md)), `ip_gate_pass` ([inpatient](inpatient.md)), `ip_med_return` ([pharmacy](pharmacy.md)), `ip_payer_change` ([packages](packages.md)), `lab_test_definition` ([lab](lab.md)), `ot_booking` ([ot](ot.md)), `ot_operation_note` ([ot-case](ot-case.md)), `patient` ([patients](patients.md)), `rad_study_definition` ([radiology](radiology.md)), `staff` ([hr](hr.md)).

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `billable_service` | `department_id` | `department` | [platform](platform.md) |
| `cashier_session` | `cashier_user_id` | `app_user` | [platform](platform.md) |
| `catalogue_change_line` | `department_id` | `department` | [platform](platform.md) |
| `charge_credit` | `encounter_id` | `encounter` | [opd](opd.md) |
| `charge_credit` | `return_id` | `ip_med_return` | [pharmacy](pharmacy.md) |
| `charge_credit` | `patient_id` | `patient` | [patients](patients.md) |
| `charge_exception` | `resolved_by_id` | `app_user` | [platform](platform.md) |
| `charge_exception` | `encounter_id` | `encounter` | [opd](opd.md) |
| `charge_exception` | `patient_id` | `patient` | [patients](patients.md) |
| `charge_exception` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `charge` | `encounter_id` | `encounter` | [opd](opd.md) |
| `charge` | `patient_id` | `patient` | [patients](patients.md) |
| `charge` | `doctor_staff_id` | `staff` | [hr](hr.md) |
| `ip_bill` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_bill` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_bill` | `admission_package_id` | `ip_admission_package` | [packages](packages.md) |
| `ip_bill` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_concession` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_concession` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_concession` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_discharge_credit` | `admission_id` | `admission` | [inpatient](inpatient.md) |
| `ip_discharge_credit` | `case_id` | `ins_case` | [insurance](insurance.md) |
| `ip_discharge_credit` | `patient_id` | `patient` | [patients](patients.md) |
| `receipt` | `encounter_id` | `encounter` | [opd](opd.md) |
| `receipt` | `patient_id` | `patient` | [patients](patients.md) |
| `tariff_change_line` | `doctor_id` | `staff` | [hr](hr.md) |
| `tariff` | `doctor_id` | `staff` | [hr](hr.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `billable_service` | `admission_estimate_line` | `service_id` | [inpatient](inpatient.md) |
| `billable_service` | `bed_class` | `service_id` | [inpatient](inpatient.md) |
| `billable_service` | `bed_class_service_event` | `to_service_id` | [inpatient](inpatient.md) |
| `billable_service` | `billing_package_inclusion` | `service_id` | [packages](packages.md) |
| `billable_service` | `census_line` | `service_id` | [census](census.md) |
| `billable_service` | `clinical_order_item` | `service_id` | [opd](opd.md) |
| `billable_service` | `encounter` | `consultation_service_id` | [opd](opd.md) |
| `billable_service` | `lab_test_definition` | `service_id` | [lab](lab.md) |
| `billable_service` | `ot_booking` | `procedure_service_id` | [ot](ot.md) |
| `billable_service` | `ot_operation_note` | `procedure_service_id` | [ot-case](ot-case.md) |
| `billable_service` | `rad_study_definition` | `service_id` | [radiology](radiology.md) |
| `ip_bill` | `ip_gate_pass` | `final_bill_id` | [inpatient](inpatient.md) |
| `price_list` | `admission` | `price_list_id` | [inpatient](inpatient.md) |
| `price_list` | `admission_estimate` | `price_list_id` | [inpatient](inpatient.md) |
| `price_list` | `billing_package_price` | `price_list_id` | [packages](packages.md) |
| `price_list` | `census_line` | `price_list_id` | [census](census.md) |
| `price_list` | `encounter` | `price_list_id` | [opd](opd.md) |
| `price_list` | `ins_case` | `price_list_id` | [insurance](insurance.md) |
| `price_list` | `ins_case_eligibility` | `price_list_id` | [insurance](insurance.md) |
| `price_list` | `ins_payer_rule` | `price_list_id` | [insurance](insurance.md) |
| `price_list` | `ip_admission_package` | `price_list_id` | [packages](packages.md) |
| `price_list` | `ip_payer_change` | `to_price_list_id` | [packages](packages.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `billing_cashier_session_status`, `billing_catalogue_op`, `billing_change_source`, `billing_charge_entry`, `billing_charge_source`, `billing_discount_status`, `billing_no_tariff_reason`, `billing_payer_type`, `billing_payment_mode`, `billing_receipt_kind`, `billing_refund_status`, `billing_service_category`, `billing_tariff_action`, `billing_tariff_change_reason`. Values are in the Prisma schema file.
