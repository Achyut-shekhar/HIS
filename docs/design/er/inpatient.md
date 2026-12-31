<!-- GENERATED FILE. Do not edit by hand: it is overwritten. Source: backend/prisma/schema/*.prisma. Regenerate with: npm run docs:er -w backend -->

# inpatient: tables and relations

> Generated from the Prisma schema by `backend/scripts/er-diagram.js`. To regenerate: `npm run docs:er -w backend` (from the repository root). Do not edit by hand.

Schema file: `backend/prisma/schema/inpatient.prisma`. **41 tables**, 132 foreign keys declared by these tables.

Entities with a name only (no columns) are **stubs**: tables of another schema file, drawn to show a relation. Their columns are in the file linked in the cross-file tables below. See [the reading guide](README.md#how-to-read-the-diagrams).

## admission tables

Tables: `admission`, `admission_consent`, `admission_end`, `admission_estimate`, `admission_estimate_line`, `admission_request`.

```mermaid
erDiagram
    admission {
        uuid id PK
        varchar_20 admission_no UK
        uuid admission_request_id FK
        uuid patient_id FK
        uuid encounter_id FK, UK
        uuid department_id FK
        uuid consultant_staff_id FK
        uuid price_list_id FK
        opd_payer_kind payer_kind "enum"
        varchar_40 panel_reference "nullable"
        bool is_emergency
        inpatient_ward_type requested_ward_type "enum"
        inpatient_urgency urgency "enum"
        admission_status status "enum"
        timestamptz started_at
        timestamptz allotted_at "nullable"
        timestamptz ward_arrived_at "nullable"
        timestamptz cancelled_at "nullable"
        varchar_300 cancel_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_consent {
        uuid id PK
        uuid admission_id FK "unique with admission_id+kind"
        varchar_12 kind "unique with admission_id+kind"
        varchar_30 form_no
        varchar_10 signer_kind
        varchar_100 signer_name "nullable"
        varchar_40 signer_relationship "nullable"
        char_10 signer_phone "nullable"
        varchar_10 language
        timestamptz signed_at
        timestamptz voided_at "nullable"
        uuid voided_by_id "nullable"
        varchar_300 void_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_end {
        uuid id PK
        uuid admission_id FK, UK
        uuid patient_id FK
        admission_end_kind kind "enum"
        timestamptz ended_at
        uuid gate_pass_id FK, UK "nullable"
        uuid end_record_id FK, UK "nullable"
        uuid recorded_by_staff_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_estimate {
        uuid id PK
        uuid admission_id FK "unique with admission_id+version_no"
        int version_no "unique with admission_id+version_no"
        inpatient_ward_type bed_class "enum"
        int expected_days
        uuid price_list_id FK
        bigint total_paise
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_estimate_line {
        uuid id PK
        uuid estimate_id FK "unique with estimate_id+line_no"
        int line_no "unique with estimate_id+line_no"
        uuid service_id FK
        varchar_5 kind
        int quantity
        bigint unit_price_paise "nullable"
        bigint line_total_paise "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    admission_request {
        uuid id PK
        uuid patient_id FK
        uuid source_encounter_id FK
        uuid department_id FK
        uuid consultant_staff_id FK
        inpatient_ward_type ward_type "enum"
        inpatient_urgency urgency "enum"
        varchar_16 diagnosis_code FK "nullable"
        varchar_200 diagnosis_text "nullable"
        varchar_500 note "nullable"
        inpatient_admission_status status "enum"
        timestamptz requested_at
        timestamptz handled_at "nullable"
        uuid handled_by_id "nullable"
        varchar_30 external_ip_number "nullable"
        varchar_200 cancel_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billable_service
    department
    ed_disposition
    encounter
    icd10_code
    ip_end_record
    patient
    price_list
    staff
    visit_outcome
    admission ||--o{ admission_consent : "admission_id"
    admission ||--o{ admission_estimate : "admission_id"
    admission ||--o| admission_end : "admission_id"
    admission_estimate ||--o{ admission_estimate_line : "estimate_id"
    admission_request |o--o| ed_disposition : "admission_request_id"
    admission_request |o--o| visit_outcome : "admission_request_id"
    admission_request ||--o| admission : "admission_request_id"
    billable_service ||--o{ admission_estimate_line : "service_id"
    department ||--o{ admission : "department_id"
    department ||--o{ admission_request : "department_id"
    encounter ||--o{ admission_request : "source_encounter_id"
    encounter ||--o| admission : "encounter_id"
    icd10_code |o--o{ admission_request : "diagnosis_code"
    ip_end_record |o--o| admission_end : "end_record_id"
    patient ||--o{ admission_end : "patient_id"
    patient ||--o{ admission_request : "patient_id"
    patient ||--o| admission : "patient_id"
    price_list ||--o{ admission : "price_list_id"
    price_list ||--o{ admission_estimate : "price_list_id"
    staff ||--o{ admission : "consultant_staff_id"
    staff ||--o{ admission_end : "recorded_by_staff_id"
    staff ||--o{ admission_request : "consultant_staff_id"
```

Stub tables in this diagram: `billable_service` ([billing](billing.md)), `department` ([platform](platform.md)), `ed_disposition` ([emergency](emergency.md)), `encounter` ([opd](opd.md)), `icd10_code` ([opd](opd.md)), `ip_end_record` ([stay-ends](stay-ends.md)), `patient` ([patients](patients.md)), `price_list` ([billing](billing.md)), `staff` ([hr](hr.md)), `visit_outcome` ([opd](opd.md)).

## bed tables

Tables: `bed`, `bed_active_event`, `bed_class`, `bed_class_service_event`, `bed_reservation`, `bed_state_event`, `bed_stay`.

```mermaid
erDiagram
    bed {
        uuid id PK
        varchar_20 code UK
        uuid unit_id FK
        uuid bed_class_id FK
        bed_state state "enum"
        timestamptz state_since
        varchar_200 blocked_reason "nullable"
        varchar_16 change_via "nullable"
        varchar_300 change_reason "nullable"
        uuid change_admission_id "nullable"
        uuid change_transfer_id "nullable"
        bool active
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    bed_active_event {
        uuid id PK
        uuid bed_id FK
        bool from_active
        bool to_active
        timestamptz at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    bed_class {
        uuid id PK
        inpatient_ward_type code UK "enum"
        varchar_60 name
        uuid service_id FK
        bool active
        int version
        uuid approval_request_id UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    bed_class_service_event {
        uuid id PK
        uuid bed_class_id FK
        uuid from_service_id FK
        uuid to_service_id FK
        timestamptz at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    bed_reservation {
        uuid id PK
        uuid bed_id FK
        uuid admission_id FK "nullable"
        uuid transfer_id FK "nullable"
        timestamptz reserved_at
        timestamptz expires_at "nullable"
        timestamptz released_at "nullable"
        varchar_12 release_reason "nullable"
        varchar_300 class_difference_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    bed_state_event {
        uuid id PK
        uuid bed_id FK
        bed_state from_state "nullable; enum"
        bed_state to_state "enum"
        varchar_16 via
        varchar_300 reason "nullable"
        uuid admission_id "nullable"
        uuid transfer_id "nullable"
        timestamptz at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    bed_stay {
        uuid id PK
        uuid admission_id FK
        uuid bed_id FK
        uuid bed_class_id
        timestamptz started_at
        timestamptz ended_at "nullable"
        timestamptz voided_at "nullable"
        varchar_300 void_reason "nullable"
        uuid transfer_id FK "nullable"
        varchar_300 class_difference_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    billable_service
    census_line
    unit
    bed ||--o{ bed_active_event : "bed_id"
    bed ||--o{ bed_state_event : "bed_id"
    bed ||--o{ bed_stay : "bed_id"
    bed ||--o{ census_line : "bed_id"
    bed ||--o| bed_reservation : "bed_id"
    bed_class ||--o{ bed : "bed_class_id"
    bed_class ||--o{ bed_class_service_event : "bed_class_id"
    bed_class ||--o{ census_line : "bed_class_id"
    bed_stay ||--o{ census_line : "bed_stay_id"
    billable_service ||--o{ bed_class : "service_id"
    billable_service ||--o{ bed_class_service_event : "from_service_id"
    billable_service ||--o{ bed_class_service_event : "to_service_id"
    unit ||--o{ bed : "unit_id"
```

Stub tables in this diagram: `billable_service` ([billing](billing.md)), `census_line` ([census](census.md)), `unit` ([platform](platform.md)).

## ip tables

Tables: `ip_device_episode`, `ip_diet_order`, `ip_discharge_advice`, `ip_discharge_clearance`, `ip_discharge_summary_version`, `ip_ews_review`, `ip_fluid_entry`, `ip_gate_pass`, `ip_handover`, `ip_handover_addendum`, `ip_handover_note`, `ip_icu_observation`, `ip_kitchen_ack`, `ip_med_administration`, `ip_med_frequency_time`, `ip_med_order`, `ip_med_order_interaction`, `ip_observation`, `ip_risk_assessment`, `ip_round_note`, `ip_round_note_version`.

```mermaid
erDiagram
    ip_device_episode {
        uuid id PK
        uuid admission_id FK "unique with admission_id+kind"
        uuid patient_id FK
        varchar_20 kind "unique with admission_id+kind"
        varchar_30 detail
        varchar_5 side "nullable"
        timestamptz inserted_at
        varchar_20 inserted_where
        uuid inserted_by_staff_id FK "nullable"
        timestamptz recorded_at
        uuid recorded_by_staff_id FK
        varchar_200 note "nullable"
        varchar_16 status
        timestamptz removed_at "nullable"
        varchar_20 removal_reason "nullable"
        varchar_200 removal_reason_note "nullable"
        uuid removed_by_staff_id FK "nullable"
        varchar_200 error_reason "nullable"
        timestamptz error_at "nullable"
        uuid error_by_staff_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_diet_order {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        varchar_16 diet_type
        text_array modifiers
        varchar_8 food_preference "nullable"
        varchar_200 food_allergies "nullable"
        int fluid_limit_ml "nullable"
        int energy_kcal "nullable"
        int protein_g "nullable"
        varchar_300 instructions "nullable"
        varchar_100 nbm_reason "nullable"
        timestamptz nbm_until "nullable"
        varchar_10 status
        timestamptz ordered_at
        uuid ordered_by_staff_id FK
        varchar_12 ordered_by_role
        uuid replaced_by_id FK, UK "nullable"
        timestamptz superseded_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_discharge_advice {
        uuid id PK
        uuid admission_id FK
        uuid patient_id FK
        varchar_10 status
        timestamptz advice_at
        timestamptz expected_departure_at
        varchar_300 note "nullable"
        uuid advised_by_staff_id FK
        jsonb changes
        timestamptz withdrawn_at "nullable"
        uuid withdrawn_by_staff_id FK "nullable"
        varchar_300 withdraw_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_discharge_clearance {
        uuid id PK
        uuid admission_id FK "unique with admission_id+kind"
        uuid patient_id FK
        varchar_10 kind "unique with admission_id+kind"
        jsonb ticks "nullable"
        uuid recorded_by_staff_id FK
        timestamptz recorded_at
        timestamptz undone_at "nullable"
        uuid undone_by_staff_id FK "nullable"
        varchar_300 undo_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_discharge_summary_version {
        uuid id PK
        uuid admission_id FK "unique with admission_id+version_no"
        uuid patient_id FK
        int version_no "unique with admission_id+version_no"
        varchar_8 status
        jsonb sections
        jsonb frozen "nullable"
        int based_on_version_no "nullable"
        varchar_300 amendment_reason "nullable"
        uuid drafted_by_staff_id FK
        timestamptz drafted_at
        uuid signed_by_staff_id FK "nullable"
        timestamptz signed_at "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_ews_review {
        uuid id PK
        uuid observation_id FK, UK
        uuid admission_id FK
        timestamptz reviewed_at
        uuid reviewed_by_staff_id FK
        varchar_500 note
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_fluid_entry {
        uuid id PK
        uuid admission_id FK
        uuid encounter_id FK
        uuid patient_id FK
        timestamptz observed_at
        timestamptz recorded_at
        uuid recorded_by_staff_id FK
        varchar_3 direction
        varchar_12 route
        int volume_ml
        varchar_200 note "nullable"
        varchar_16 status
        varchar_200 error_reason "nullable"
        timestamptz error_at "nullable"
        uuid error_by_staff_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_gate_pass {
        uuid id PK
        varchar_20 number UK
        uuid admission_id FK
        uuid patient_id FK
        uuid final_bill_id FK
        varchar_5 status
        uuid issued_by_staff_id FK
        timestamptz issued_at
        timestamptz used_at "nullable"
        uuid used_by_staff_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_handover {
        uuid id PK
        uuid unit_id FK "unique with unit_id+shift_date+shift"
        date shift_date "unique with unit_id+shift_date+shift"
        varchar_8 shift "unique with unit_id+shift_date+shift"
        varchar_10 status
        timestamptz submitted_at "nullable"
        uuid submitted_by_staff_id FK "nullable"
        timestamptz accepted_at "nullable"
        uuid accepted_by_staff_id FK "nullable"
        varchar_300 accept_comment "nullable"
        timestamptz closed_at "nullable"
        uuid closed_by_staff_id FK "nullable"
        varchar_300 close_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_handover_addendum {
        uuid id PK
        uuid note_id FK
        varchar_500 text
        uuid written_by_staff_id FK
        timestamptz written_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_handover_note {
        uuid id PK
        uuid handover_id FK "unique with handover_id+admission_id"
        uuid admission_id FK "unique with handover_id+admission_id"
        uuid patient_id FK
        varchar_500 situation
        varchar_500 background "nullable"
        varchar_500 assessment "nullable"
        varchar_500 recommendation "nullable"
        uuid written_by_staff_id FK
        timestamptz written_at
        uuid_array author_staff_ids
        int ews_score "nullable"
        varchar_12 ews_band "nullable"
        int missed_doses "nullable"
        varchar_200 diet_summary "nullable"
        bool in_ward_at_submit "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_icu_observation {
        uuid id PK, FK
        uuid admission_id FK
        uuid patient_id FK
        timestamptz observed_at
        int mean_arterial_pressure "nullable"
        int cvp_cmh2o "nullable"
        int gcs_eye "nullable"
        int gcs_verbal "nullable"
        bool gcs_verbal_t
        int gcs_motor "nullable"
        int gcs_total "nullable"
        int pupil_left_mm "nullable"
        varchar_8 pupil_left_reaction "nullable"
        int pupil_right_mm "nullable"
        varchar_8 pupil_right_reaction "nullable"
        int rass "nullable"
        varchar_8 vent_mode "nullable"
        int fio2 "nullable"
        int peep "nullable"
        int set_rate "nullable"
        int tidal_volume_ml "nullable"
        int peak_pressure "nullable"
        int glucose_mg_dl "nullable"
        jsonb infusions
        varchar_16 status
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_kitchen_ack {
        uuid id PK
        timestamptz acked_at
        timestamptz seen_up_to
        uuid acked_by_staff_id FK
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_med_administration {
        uuid id PK
        uuid order_id FK "unique with order_id+scheduled_for"
        uuid admission_id FK
        uuid encounter_id FK
        uuid patient_id FK
        timestamptz scheduled_for "nullable; unique with order_id+scheduled_for"
        ip_med_outcome outcome "enum"
        timestamptz administered_at
        timestamptz recorded_at
        uuid recorded_by_staff_id FK
        uuid line_id FK "nullable"
        int dose_milli "nullable"
        varchar_40 wristband_code "nullable"
        varchar_40 label_code "nullable"
        bool wristband_matched "nullable"
        bool label_matched "nullable"
        varchar_24 scan_override_reason "nullable"
        varchar_200 scan_override_note "nullable"
        varchar_12 timing_reason "nullable"
        varchar_200 timing_note "nullable"
        varchar_24 held_reason "nullable"
        varchar_200 note "nullable"
        varchar_16 status
        varchar_200 error_reason "nullable"
        timestamptz error_at "nullable"
        uuid error_by_staff_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_med_frequency_time {
        uuid id PK
        opd_frequency frequency "enum; unique with frequency+time_of_day"
        time time_of_day "unique with frequency+time_of_day"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_med_order {
        uuid id PK
        uuid admission_id FK "unique with admission_id+generic_id"
        uuid encounter_id FK
        uuid patient_id FK
        uuid ordered_by_staff_id FK
        timestamptz ordered_at
        uuid item_id FK
        uuid generic_id FK "unique with admission_id+generic_id"
        bool high_alert
        numeric_10_3 dose
        pharmacy_dose_unit dose_unit "enum"
        pharmacy_route route "enum"
        opd_frequency frequency "enum"
        timestamptz start_at
        int days "nullable"
        timestamptz stop_at "nullable"
        bool first_dose_now
        varchar_120 indication "nullable"
        int min_interval_hours "nullable"
        varchar_200 instructions "nullable"
        opd_allergy_check allergy_check "enum"
        varchar_200 allergy_override_reason "nullable"
        opd_dose_check dose_check "enum"
        uuid dose_rule_id FK "nullable"
        varchar_200 dose_override_reason "nullable"
        uuid interaction_set_id FK
        uuid replaces_order_id FK, UK "nullable"
        ip_med_order_status status "enum"
        uuid verified_by_staff_id FK "nullable"
        timestamptz verified_at "nullable"
        uuid second_checked_by_staff_id FK "nullable"
        timestamptz second_checked_at "nullable"
        uuid rejected_by_staff_id FK "nullable"
        timestamptz rejected_at "nullable"
        varchar_200 rejection_reason "nullable"
        uuid stopped_by_staff_id FK "nullable"
        timestamptz stopped_at "nullable"
        varchar_200 stop_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_med_order_interaction {
        uuid id PK
        uuid order_id FK "unique with order_id+other_order_id+interaction_id"
        uuid other_order_id FK "unique with order_id+other_order_id+interaction_id"
        uuid interaction_id FK "unique with order_id+other_order_id+interaction_id"
        drug_interaction_severity severity "enum"
        varchar_200 override_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_observation {
        uuid id PK
        uuid admission_id FK
        uuid encounter_id FK
        uuid patient_id FK
        timestamptz observed_at
        timestamptz recorded_at
        uuid recorded_by_staff_id FK
        int respiratory_rate "nullable"
        int spo2 "nullable"
        bool on_oxygen "nullable"
        int systolic_bp "nullable"
        int diastolic_bp "nullable"
        int pulse "nullable"
        int temperature_tenths "nullable"
        varchar_16 consciousness "nullable"
        int pain_score "nullable"
        varchar_500 note "nullable"
        uuid scale_version_id FK
        bool score_calculated
        jsonb points "nullable"
        int total_points "nullable"
        int highest_single_points "nullable"
        varchar_12 band "nullable"
        varchar_16 status
        varchar_200 error_reason "nullable"
        timestamptz error_at "nullable"
        uuid error_by_staff_id FK "nullable"
        bool icu_entry
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_risk_assessment {
        uuid id PK
        uuid admission_id FK
        uuid encounter_id FK
        uuid patient_id FK
        varchar_8 kind
        varchar_4 level
        int score "nullable"
        varchar_500 note "nullable"
        timestamptz assessed_at
        uuid assessed_by_staff_id FK
        varchar_16 status
        varchar_200 error_reason "nullable"
        timestamptz error_at "nullable"
        uuid error_by_staff_id FK "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_round_note {
        uuid id PK
        uuid admission_id FK
        uuid encounter_id FK
        uuid patient_id FK
        uuid author_staff_id FK
        timestamptz first_signed_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ip_round_note_version {
        uuid id PK
        uuid note_id FK "unique with note_id+version_no"
        int version_no "unique with note_id+version_no"
        varchar_4000 findings "nullable"
        varchar_2000 assessment
        varchar_2000 plan
        timestamptz signed_at
        uuid signed_by_staff_id FK
        varchar_200 amendment_reason "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    dose_rule
    drug_generic
    drug_interaction
    drug_interaction_set
    drug_item
    encounter
    ip_bill
    ip_dispense_line
    patient
    staff
    unit
    dose_rule |o--o{ ip_med_order : "dose_rule_id"
    drug_generic ||--o{ ip_med_order : "generic_id"
    drug_interaction ||--o{ ip_med_order_interaction : "interaction_id"
    drug_interaction_set ||--o{ ip_med_order : "interaction_set_id"
    drug_item ||--o{ ip_med_order : "item_id"
    encounter ||--o{ ip_fluid_entry : "encounter_id"
    encounter ||--o{ ip_med_administration : "encounter_id"
    encounter ||--o{ ip_med_order : "encounter_id"
    encounter ||--o{ ip_observation : "encounter_id"
    encounter ||--o{ ip_risk_assessment : "encounter_id"
    encounter ||--o{ ip_round_note : "encounter_id"
    ip_bill ||--o{ ip_gate_pass : "final_bill_id"
    ip_diet_order |o--o| ip_diet_order : "replaced_by_id"
    ip_dispense_line |o--o{ ip_med_administration : "line_id"
    ip_handover ||--o{ ip_handover_note : "handover_id"
    ip_handover_note ||--o{ ip_handover_addendum : "note_id"
    ip_med_order |o--o| ip_med_order : "replaces_order_id"
    ip_med_order ||--o{ ip_dispense_line : "order_id"
    ip_med_order ||--o{ ip_med_administration : "order_id"
    ip_med_order ||--o{ ip_med_order_interaction : "order_id"
    ip_med_order ||--o{ ip_med_order_interaction : "other_order_id"
    ip_observation ||--o| ip_ews_review : "observation_id"
    ip_observation ||--o| ip_icu_observation : "id"
    ip_round_note ||--o{ ip_round_note_version : "note_id"
    patient ||--o{ ip_device_episode : "patient_id"
    patient ||--o{ ip_diet_order : "patient_id"
    patient ||--o{ ip_discharge_advice : "patient_id"
    patient ||--o{ ip_discharge_clearance : "patient_id"
    patient ||--o{ ip_discharge_summary_version : "patient_id"
    patient ||--o{ ip_fluid_entry : "patient_id"
    patient ||--o{ ip_gate_pass : "patient_id"
    patient ||--o{ ip_handover_note : "patient_id"
    patient ||--o{ ip_icu_observation : "patient_id"
    patient ||--o{ ip_med_administration : "patient_id"
    patient ||--o{ ip_med_order : "patient_id"
    patient ||--o{ ip_observation : "patient_id"
    patient ||--o{ ip_risk_assessment : "patient_id"
    patient ||--o{ ip_round_note : "patient_id"
    staff |o--o{ ip_device_episode : "error_by_staff_id"
    staff |o--o{ ip_device_episode : "inserted_by_staff_id"
    staff |o--o{ ip_device_episode : "removed_by_staff_id"
    staff |o--o{ ip_discharge_advice : "withdrawn_by_staff_id"
    staff |o--o{ ip_discharge_clearance : "undone_by_staff_id"
    staff |o--o{ ip_discharge_summary_version : "signed_by_staff_id"
    staff |o--o{ ip_fluid_entry : "error_by_staff_id"
    staff |o--o{ ip_gate_pass : "used_by_staff_id"
    staff |o--o{ ip_handover : "accepted_by_staff_id"
    staff |o--o{ ip_handover : "closed_by_staff_id"
    staff |o--o{ ip_handover : "submitted_by_staff_id"
    staff |o--o{ ip_med_administration : "error_by_staff_id"
    staff |o--o{ ip_med_order : "rejected_by_staff_id"
    staff |o--o{ ip_med_order : "second_checked_by_staff_id"
    staff |o--o{ ip_med_order : "stopped_by_staff_id"
    staff |o--o{ ip_med_order : "verified_by_staff_id"
    staff |o--o{ ip_observation : "error_by_staff_id"
    staff |o--o{ ip_risk_assessment : "error_by_staff_id"
    staff ||--o{ ip_device_episode : "recorded_by_staff_id"
    staff ||--o{ ip_diet_order : "ordered_by_staff_id"
    staff ||--o{ ip_discharge_advice : "advised_by_staff_id"
    staff ||--o{ ip_discharge_clearance : "recorded_by_staff_id"
    staff ||--o{ ip_discharge_summary_version : "drafted_by_staff_id"
    staff ||--o{ ip_ews_review : "reviewed_by_staff_id"
    staff ||--o{ ip_fluid_entry : "recorded_by_staff_id"
    staff ||--o{ ip_gate_pass : "issued_by_staff_id"
    staff ||--o{ ip_handover_addendum : "written_by_staff_id"
    staff ||--o{ ip_handover_note : "written_by_staff_id"
    staff ||--o{ ip_kitchen_ack : "acked_by_staff_id"
    staff ||--o{ ip_med_administration : "recorded_by_staff_id"
    staff ||--o{ ip_med_order : "ordered_by_staff_id"
    staff ||--o{ ip_observation : "recorded_by_staff_id"
    staff ||--o{ ip_risk_assessment : "assessed_by_staff_id"
    staff ||--o{ ip_round_note : "author_staff_id"
    staff ||--o{ ip_round_note_version : "signed_by_staff_id"
    unit ||--o{ ip_handover : "unit_id"
```

Stub tables in this diagram: `dose_rule` ([pharmacy](pharmacy.md)), `drug_generic` ([pharmacy](pharmacy.md)), `drug_interaction` ([pharmacy](pharmacy.md)), `drug_interaction_set` ([pharmacy](pharmacy.md)), `drug_item` ([pharmacy](pharmacy.md)), `encounter` ([opd](opd.md)), `ip_bill` ([billing](billing.md)), `ip_dispense_line` ([pharmacy](pharmacy.md)), `patient` ([patients](patients.md)), `staff` ([hr](hr.md)), `unit` ([platform](platform.md)).

## Other tables

Tables: `deposit_rule`, `deposit_waiver`, `ews_scale_band`, `ews_scale_version`, `nursing_assessment`, `transfer`, `wristband_print`.

```mermaid
erDiagram
    deposit_rule {
        uuid id PK
        uuid bed_class_id FK, UK
        bigint minimum_paise
        bigint low_balance_paise
        varchar_12 status
        int version
        uuid approval_request_id UK "nullable"
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    deposit_waiver {
        uuid id PK
        uuid admission_id FK
        uuid bed_class_id FK
        bigint minimum_paise
        bigint amount_paise
        varchar_300 reason
        deposit_waiver_status status "enum"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ews_scale_band {
        uuid id PK
        uuid version_id FK
        varchar_20 parameter
        int low "nullable"
        int high "nullable"
        int points
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    ews_scale_version {
        uuid id PK
        int version UK
        varchar_12 status
        date effective_from
        varchar_80 name
        varchar_500 note "nullable"
        int medium_from
        int high_from
        int single_parameter_points
        int interval_zero_min
        int interval_low_min
        int interval_low_medium_min
        int interval_medium_min
        int interval_high_min
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    nursing_assessment {
        uuid id PK
        uuid admission_id FK "unique with admission_id+version_no"
        int version_no "unique with admission_id+version_no"
        varchar_300 correction_reason "nullable"
        int temperature_tenths "nullable"
        int pulse "nullable"
        int bp_systolic "nullable"
        int bp_diastolic "nullable"
        int respiratory_rate "nullable"
        int spo2 "nullable"
        int pain "nullable"
        jsonb flags
        varchar_12 consciousness
        varchar_12 mobility
        varchar_4 fall_risk
        varchar_4 pressure_risk
        varchar_12 diet
        varchar_200 diet_note "nullable"
        varchar_300 belongings "nullable"
        bool identity_checked
        bool allergies_reviewed
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    transfer {
        uuid id PK
        uuid admission_id FK
        inpatient_ward_type requested_ward_type "enum"
        uuid unit_id FK "nullable"
        varchar_300 reason
        inpatient_urgency urgency "enum"
        transfer_status status "enum"
        timestamptz requested_at
        uuid requested_by_id
        timestamptz bed_held_at "nullable"
        timestamptz done_at "nullable"
        uuid done_by_id "nullable"
        timestamptz cancelled_at "nullable"
        varchar_300 cancel_reason "nullable"
        int version
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    wristband_print {
        uuid id PK
        uuid admission_id FK
        varchar_8 kind
        varchar_200 reason "nullable"
        timestamptz printed_at
        timestamptz created_at
        uuid created_by_id
        timestamptz updated_at
        uuid updated_by_id "nullable"
    }
    unit
    ews_scale_version ||--o{ ews_scale_band : "version_id"
    unit |o--o{ transfer : "unit_id"
```

Stub tables in this diagram: `unit` ([platform](platform.md)).

## Relations between the blocks above

These relations join tables drawn in different blocks of this file.

- `admission_end`.gate_pass_id references `ip_gate_pass`
- `bed_reservation`.admission_id references `admission`
- `bed_reservation`.transfer_id references `transfer`
- `bed_stay`.admission_id references `admission`
- `bed_stay`.transfer_id references `transfer`
- `deposit_rule`.bed_class_id references `bed_class`
- `deposit_waiver`.admission_id references `admission`
- `deposit_waiver`.bed_class_id references `bed_class`
- `ip_device_episode`.admission_id references `admission`
- `ip_diet_order`.admission_id references `admission`
- `ip_discharge_advice`.admission_id references `admission`
- `ip_discharge_clearance`.admission_id references `admission`
- `ip_discharge_summary_version`.admission_id references `admission`
- `ip_ews_review`.admission_id references `admission`
- `ip_fluid_entry`.admission_id references `admission`
- `ip_gate_pass`.admission_id references `admission`
- `ip_handover_note`.admission_id references `admission`
- `ip_icu_observation`.admission_id references `admission`
- `ip_med_administration`.admission_id references `admission`
- `ip_med_order`.admission_id references `admission`
- `ip_observation`.admission_id references `admission`
- `ip_observation`.scale_version_id references `ews_scale_version`
- `ip_risk_assessment`.admission_id references `admission`
- `ip_round_note`.admission_id references `admission`
- `nursing_assessment`.admission_id references `admission`
- `transfer`.admission_id references `admission`
- `wristband_print`.admission_id references `admission`

## Relations to other schema files

This file's tables reference these tables of other files (the arrow runs from the referencing column to the referenced table).

| Table here | Column | References | In file |
|---|---|---|---|
| `admission_end` | `end_record_id` | `ip_end_record` | [stay-ends](stay-ends.md) |
| `admission_end` | `patient_id` | `patient` | [patients](patients.md) |
| `admission_end` | `recorded_by_staff_id` | `staff` | [hr](hr.md) |
| `admission_estimate_line` | `service_id` | `billable_service` | [billing](billing.md) |
| `admission_estimate` | `price_list_id` | `price_list` | [billing](billing.md) |
| `admission_request` | `department_id` | `department` | [platform](platform.md) |
| `admission_request` | `source_encounter_id` | `encounter` | [opd](opd.md) |
| `admission_request` | `diagnosis_code` | `icd10_code` | [opd](opd.md) |
| `admission_request` | `patient_id` | `patient` | [patients](patients.md) |
| `admission_request` | `consultant_staff_id` | `staff` | [hr](hr.md) |
| `admission` | `department_id` | `department` | [platform](platform.md) |
| `admission` | `encounter_id` | `encounter` | [opd](opd.md) |
| `admission` | `patient_id` | `patient` | [patients](patients.md) |
| `admission` | `price_list_id` | `price_list` | [billing](billing.md) |
| `admission` | `consultant_staff_id` | `staff` | [hr](hr.md) |
| `bed_class_service_event` | `to_service_id` | `billable_service` | [billing](billing.md) |
| `bed_class` | `service_id` | `billable_service` | [billing](billing.md) |
| `bed` | `unit_id` | `unit` | [platform](platform.md) |
| `ip_device_episode` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_device_episode` | `error_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_diet_order` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_diet_order` | `ordered_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_discharge_advice` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_discharge_advice` | `withdrawn_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_discharge_clearance` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_discharge_clearance` | `undone_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_discharge_summary_version` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_discharge_summary_version` | `signed_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_ews_review` | `reviewed_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_fluid_entry` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_fluid_entry` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_fluid_entry` | `error_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_gate_pass` | `final_bill_id` | `ip_bill` | [billing](billing.md) |
| `ip_gate_pass` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_gate_pass` | `used_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_handover_addendum` | `written_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_handover_note` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_handover_note` | `written_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_handover` | `closed_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_handover` | `unit_id` | `unit` | [platform](platform.md) |
| `ip_icu_observation` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_kitchen_ack` | `acked_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_med_administration` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_med_administration` | `line_id` | `ip_dispense_line` | [pharmacy](pharmacy.md) |
| `ip_med_administration` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_med_administration` | `error_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_med_order_interaction` | `interaction_id` | `drug_interaction` | [pharmacy](pharmacy.md) |
| `ip_med_order` | `dose_rule_id` | `dose_rule` | [pharmacy](pharmacy.md) |
| `ip_med_order` | `generic_id` | `drug_generic` | [pharmacy](pharmacy.md) |
| `ip_med_order` | `interaction_set_id` | `drug_interaction_set` | [pharmacy](pharmacy.md) |
| `ip_med_order` | `item_id` | `drug_item` | [pharmacy](pharmacy.md) |
| `ip_med_order` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_med_order` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_med_order` | `stopped_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_observation` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_observation` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_observation` | `error_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_risk_assessment` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_risk_assessment` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_risk_assessment` | `error_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_round_note_version` | `signed_by_staff_id` | `staff` | [hr](hr.md) |
| `ip_round_note` | `encounter_id` | `encounter` | [opd](opd.md) |
| `ip_round_note` | `patient_id` | `patient` | [patients](patients.md) |
| `ip_round_note` | `author_staff_id` | `staff` | [hr](hr.md) |
| `transfer` | `unit_id` | `unit` | [platform](platform.md) |

## Referenced from other schema files

Tables of other files that reference this file's tables. Where a table here has more than 12 such references they are listed only, not drawn.

| Table here | Referenced by | Column | In file |
|---|---|---|---|
| `admission_request` | `ed_disposition` | `admission_request_id` | [emergency](emergency.md) |
| `admission_request` | `visit_outcome` | `admission_request_id` | [opd](opd.md) |
| `admission` | `census_line` | `admission_id` | [census](census.md) |
| `admission` | `ins_case` | `admission_id` | [insurance](insurance.md) |
| `admission` | `ip_admission_package` | `admission_id` | [packages](packages.md) |
| `admission` | `ip_bill` | `admission_id` | [billing](billing.md) |
| `admission` | `ip_concession` | `admission_id` | [billing](billing.md) |
| `admission` | `ip_discharge_credit` | `admission_id` | [billing](billing.md) |
| `admission` | `ip_dispense` | `admission_id` | [pharmacy](pharmacy.md) |
| `admission` | `ip_end_record` | `admission_id` | [stay-ends](stay-ends.md) |
| `admission` | `ip_med_return` | `admission_id` | [pharmacy](pharmacy.md) |
| `admission` | `ip_package_change` | `admission_id` | [packages](packages.md) |
| `admission` | `ip_payer_change` | `admission_id` | [packages](packages.md) |
| `admission` | `mrd_chart` | `admission_id` | [records](records.md) |
| `admission` | `ot_booking` | `admission_id` | [ot](ot.md) |
| `admission` | `qa_complaint` | `admission_id` | [feedback](feedback.md) |
| `admission` | `qa_feedback_link` | `admission_id` | [feedback](feedback.md) |
| `admission` | `qa_feedback_response` | `admission_id` | [feedback](feedback.md) |
| `admission` | `record_release_item` | `admission_id` | [records](records.md) |
| `bed_class` | `census_line` | `bed_class_id` | [census](census.md) |
| `bed_stay` | `census_line` | `bed_stay_id` | [census](census.md) |
| `bed` | `census_line` | `bed_id` | [census](census.md) |
| `ip_med_order` | `ip_dispense_line` | `order_id` | [pharmacy](pharmacy.md) |

## Enumerations used

Columns marked `enum` have a PostgreSQL enum type shown as the type name: `admission_end_kind`, `admission_status`, `bed_state`, `deposit_waiver_status`, `drug_interaction_severity`, `inpatient_admission_status`, `inpatient_urgency`, `inpatient_ward_type`, `ip_med_order_status`, `ip_med_outcome`, `opd_allergy_check`, `opd_dose_check`, `opd_frequency`, `opd_payer_kind`, `pharmacy_dose_unit`, `pharmacy_route`, `transfer_status`. Values are in the Prisma schema file.
