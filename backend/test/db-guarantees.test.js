// Each guarantee the database enforces has a test that tries to break it.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hospitalDate } from "@his/shared/dates";
import { makeUhid } from "@his/shared/uhid";
import { isVerhoeffValid, verhoeffCheckDigit } from "@his/shared/verhoeff";
import { assertUtcSessions, createPrisma } from "#platform/db/client.js";
import { pgCode, SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { ownerClient, testDb } from "./helpers.js";

let prisma;
let owner;

beforeAll(async () => {
  prisma = createPrisma({ url: testDb().appUrl, poolMax: 3 });
  owner = await ownerClient();
});

afterAll(async () => {
  await prisma.$disconnect();
  await owner.end();
});

const code = () => `T${randomUUID().slice(0, 8)}`;

// Triggers a table has besides the ones its audit mode promises. Each is a rule
// the migration that added it explains.
// stock_ledger_guard and the radiology block-sync triggers write rows whose own stamp trigger needs public on the path.
const PUBLIC_PATH = new Set(["hr_training_attendee_complete", "bed_guard", "bed_class_service_event_write", "bed_active_event_write", "stock_ledger_guard", "rad_booking_block_sync", "rad_downtime_block_sync", "ins_case_event_follow", "ins_case_open_on_admission", "ins_case_cancel_with_admission", "hr_roster_entry_bump_insert", "hr_roster_entry_bump_update"]);
// Slice 30: rosters and staffing norms (all fully audited, nothing deleted).
const ROSTER_TABLES = { hr_staffing_norm: "full", hr_roster: "full", hr_roster_entry: "full", hr_roster_ack: "full", hr_roster_amendment: "full" };
// Slice 30, part 2: attendance (the import is fully audited; a punch is stamped, append-only).
const ATTENDANCE_TABLES = { hr_attendance_import: "full", hr_attendance_punch: "stamp" };
// Slice 30, part 3: leave and shift swaps (fully audited, nothing deleted).
const LEAVE_TABLES = { hr_leave: "full", hr_leave_cover: "full", hr_shift_swap: "full" };
// Slice 31, part 1: training (fully audited, nothing deleted).
const TRAINING_TABLES = { hr_training_course: "full", hr_training_requirement: "full", hr_training_session: "full", hr_training_attendee: "full", hr_training_completion: "full" };
// Slice 31, part 2: renewal alerts (fully audited, nothing deleted).
const RENEWAL_TABLES = { hr_renewal_alert: "full" };
// Slice 31, part 3: staff exits and their clearance items (fully audited, nothing deleted).
const EXIT_TABLES = { hr_staff_exit: "full", hr_exit_clearance: "full" };
// Slice 32, part 1: the priority limits and their history, the asset register, its contracts and moves (fully audited, nothing deleted).
const FACILITIES_ASSET_TABLES = { fac_priority_limit: "full", fac_priority_limit_history: "full", fac_asset: "full", fac_asset_contract: "full", fac_asset_move: "full" };
// Slice 32, part 2: maintenance requests, their events, the one photo (stamp: its bytes never reach audit_event) and the escalations.
const FACILITIES_REQUEST_TABLES = { fac_request: "full", fac_request_event: "full", fac_request_photo: "stamp", fac_request_escalation: "full" };
// Slice 32, part 3: PM, calibration and breakdowns (fully audited, nothing deleted).
const FACILITIES_UPKEEP_TABLES = { fac_pm_record: "full", fac_calibration: "full", fac_breakdown: "full" };
// Slice 33, part 1: cleaning areas, their slots and the rounds (fully audited, nothing deleted).
const FACILITIES_CLEANING_TABLES = { fac_clean_area: "full", fac_clean_slot: "full", fac_clean_round: "full" };
// Slice 33, part 2: biomedical waste (fully audited, nothing deleted).
const FACILITIES_WASTE_TABLES = { fac_waste_operator: "full", fac_waste_handover: "full", fac_waste_handover_line: "full", fac_waste_entry: "full", fac_waste_left_out: "full" };
const FACILITIES_COMPLIANCE_TABLES = { fac_licence: "full", fac_licence_term: "full", fac_licence_renewal: "full", fac_statutory_duty: "full", fac_statutory_done: "full", fac_compliance_alert: "full" };
// Slice 34, part 1: the alert engine (fully audited, nothing deleted; the timeline and the acknowledgement times are insert-only).
// Slice 34, part 2: incident reporting (fully audited, nothing deleted; the timeline is insert-only).
const INCIDENT_TABLES = { qa_incident: "full", qa_incident_action: "full", qa_incident_event: "full" };
// Slice 35: feedback links (the token only as a SHA-256), responses, complaints and their insert-only timeline (fully audited, nothing deleted).
const FEEDBACK_TABLES = { qa_feedback_link: "full", qa_feedback_response: "full", qa_complaint: "full", qa_complaint_event: "full" };
const ALERT_TABLES = { alert: "full", alert_recipient: "full", alert_event: "full", alert_ack_setting: "full" };
const EXTRA_TRIGGERS = {
  // Slice 32 (HIS41): limits, assets and contracts; the machine link is the radiology guard below.
  fac_priority_limit: ["fac_priority_limit_guard"],
  fac_priority_limit_history: ["fac_priority_limit_history_guard"],
  fac_asset: ["fac_asset_guard", "fac_asset_downtime_check"],
  // Slice 32, part 3 (HIS41): PM, calibration and breakdowns; the downtime checks are DEFERRED constraint triggers (asset status, open breakdown and radiology machine agree at commit).
  fac_pm_record: ["fac_pm_record_guard"],
  fac_calibration: ["fac_calibration_guard"],
  fac_breakdown: ["fac_breakdown_guard", "fac_breakdown_downtime_check"],
  fac_asset_contract: ["fac_asset_contract_guard"],
  fac_asset_move: ["fac_asset_move_guard"],
  fac_request: ["fac_request_guard"], // slice 32, part 2 (HIS41): the request state machine and its separation rules
  fac_request_event: ["fac_request_event_guard"],
  fac_request_photo: ["fac_request_photo_guard"],
  fac_request_escalation: ["fac_request_escalation_guard"],
  // Slice 33, part 1 (HIS41): cleaning areas, slots and the round state machine.
  fac_clean_area: ["fac_clean_area_guard"],
  fac_clean_slot: ["fac_clean_slot_guard"],
  fac_clean_round: ["fac_clean_round_guard"],
  // Slice 33, part 2 (HIS41): biomedical waste; the three balanced checks are DEFERRED constraint triggers (a handover has entries and its lines equal their sums at commit).
  fac_waste_operator: ["fac_waste_operator_guard"],
  fac_waste_handover: ["fac_waste_handover_guard", "fac_waste_handover_balanced"],
  fac_waste_handover_line: ["fac_waste_handover_line_guard", "fac_waste_line_balanced"],
  fac_waste_entry: ["fac_waste_entry_guard", "fac_waste_entry_balanced"],
  fac_licence: ["fac_licence_guard"],
  fac_licence_term: ["fac_licence_term_guard"],
  fac_licence_renewal: ["fac_licence_renewal_guard"],
  fac_statutory_duty: ["fac_statutory_duty_guard"],
  fac_statutory_done: ["fac_statutory_done_guard"],
  fac_compliance_alert: ["fac_compliance_alert_guard"],
  // Slice 34 (HIS42): the alert guard, its recipients, its timeline and the acknowledgement times.
  alert: ["alert_guard"],
  alert_recipient: ["alert_recipient_guard"],
  alert_event: ["alert_event_guard"],
  alert_ack_setting: ["alert_ack_setting_guard"],
  // Slice 36 (HIS44): the red-flag rule versions, frozen daily numbers, restatements, audience settings, digests and digest flags.
  mis_red_flag_rule_version: ["mis_rule_version_guard"],
  mis_daily_value: ["mis_daily_value_guard"],
  mis_restatement: ["mis_restatement_guard"],
  mis_digest_setting: ["mis_digest_setting_guard"],
  mis_digest: ["mis_digest_guard"],
  mis_digest_flag: ["mis_digest_flag_guard"],
  mis_kpi_proposal: ["mis_kpi_proposal_frozen", "mis_kpi_proposal_guard"],
  mis_kpi_definition_version: ["mis_kpi_definition_version_frozen", "mis_kpi_version_guard"],
  mis_monthly_setting: ["mis_monthly_setting_frozen", "mis_monthly_setting_guard"],
  mis_monthly_pack: ["mis_monthly_pack_frozen", "mis_monthly_pack_guard"],
  mis_monthly_value: ["mis_monthly_value_frozen", "mis_monthly_value_guard"],
  mis_monthly_release: ["mis_monthly_release_frozen", "mis_monthly_release_guard"],
  mis_scorecard: ["mis_scorecard_frozen", "mis_scorecard_guard"],
  mis_scorecard_value: ["mis_scorecard_value_frozen", "mis_scorecard_value_guard"],
  mis_scorecard_department_value: ["mis_scorecard_department_value_frozen", "mis_scorecard_department_value_guard"],
  mis_scorecard_query: ["mis_scorecard_query_frozen", "mis_scorecard_query_guard"],
  mis_scorecard_query_answer: ["mis_scorecard_query_answer_frozen", "mis_scorecard_query_answer_guard"],
  // Slice 34, part 2 (HIS42): the incident state machine and separation rules, its actions and its insert-only timeline.
  qa_incident: ["qa_incident_guard"],
  qa_incident_action: ["qa_incident_action_guard"],
  qa_incident_event: ["qa_incident_event_guard"],
  // Slice 35 (HIS43): the feedback link, the insert-only response, the complaint state machine and its insert-only timeline.
  qa_feedback_link: ["qa_feedback_link_guard"],
  qa_feedback_response: ["qa_feedback_response_guard"],
  qa_complaint: ["qa_complaint_guard"],
  qa_complaint_event: ["qa_complaint_event_guard"],
  fac_waste_left_out: ["fac_waste_left_out_guard"],
  // Slice 30 (HIS39): staffing norms, rosters, their shifts, acknowledged shortfalls and amendments. The two bump triggers write the roster row (its stamp trigger needs public on the path).
  hr_staffing_norm: ["hr_staffing_norm_guard"],
  hr_roster: ["hr_roster_guard"],
  hr_roster_entry: ["hr_roster_entry_guard", "hr_roster_entry_bump_insert", "hr_roster_entry_bump_update"],
  hr_roster_ack: ["hr_roster_ack_guard"],
  hr_roster_amendment: ["hr_roster_amendment_guard"],
  // Slice 30, part 2 (HIS39): the punch-file import and attendance punches.
  hr_attendance_import: ["hr_attendance_import_guard"],
  hr_attendance_punch: ["hr_attendance_punch_guard"],
  // Slice 30, part 3 (HIS39): leave, covers and shift swaps.
  hr_leave: ["hr_leave_guard"],
  hr_leave_cover: ["hr_leave_cover_guard"],
  hr_shift_swap: ["hr_shift_swap_guard"],
  // Slice 31 (HIS40): training. The attendee trigger that makes the completion writes a stamped table, so it keeps public on its path.
  hr_training_course: ["hr_training_course_guard"],
  hr_training_requirement: ["hr_training_requirement_guard"],
  hr_training_session: ["hr_training_session_guard"],
  hr_training_attendee: ["hr_training_attendee_guard", "hr_training_attendee_complete"],
  hr_training_completion: ["hr_training_completion_guard"],
  hr_renewal_alert: ["hr_renewal_alert_guard"], // slice 31, part 2 (HIS40)
  // Slice 31, part 3 (HIS40): exits and clearance, and the guards on the two older tables the exit moves (the staff status and last working date, the login access end).
  hr_staff_exit: ["hr_staff_exit_guard"],
  hr_exit_clearance: ["hr_exit_clearance_guard"],
  staff: ["staff_exit_guard"],
  app_user: ["app_user_access_end_guard", "app_user_exit_access_on_insert"],
  // Slice 29 (HIS37, HIS38): the stores setup rules.
  pharmacy_reorder_level: ["pharmacy_reorder_level_guard"],
  pharmacy_rate_contract: ["pharmacy_rate_contract_guard"],
  pharmacy_rate_contract_change: ["pharmacy_rate_contract_change_guard"],
  pharmacy_approval_limit: ["pharmacy_approval_limit_guard"],
  pharmacy_limit_change: ["pharmacy_limit_change_guard"],
  pharmacy_limited_amount: ["pharmacy_limited_amount_guard"],
  pharmacy_non_formulary_use: ["pharmacy_non_formulary_use_guard"],
  // Slice 29, part 2 (HIS38): purchase orders and the goods receipt against an order.
  pharmacy_purchase_order: ["pharmacy_purchase_order_complete", "pharmacy_purchase_order_guard"],
  pharmacy_purchase_order_line: ["pharmacy_order_line_complete", "pharmacy_purchase_order_line_guard"],
  pharmacy_receipt_batch: ["pharmacy_receipt_batch_complete", "pharmacy_receipt_batch_guard"],
  // slice 29, part 3: indents, issues and transfers, stock counts, adjustments
  pharmacy_indent: ["pharmacy_indent_complete", "pharmacy_indent_guard"],
  pharmacy_indent_line: ["pharmacy_indent_line_complete", "pharmacy_indent_line_guard"],
  pharmacy_issue: ["pharmacy_issue_complete", "pharmacy_issue_guard"],
  pharmacy_issue_row: ["pharmacy_issue_row_complete", "pharmacy_issue_row_guard", "pharmacy_issue_row_line_complete"],
  pharmacy_stock_count: ["pharmacy_stock_count_guard"],
  pharmacy_count_line: ["pharmacy_count_line_guard"],
  pharmacy_count_unrecorded: ["pharmacy_count_unrecorded_guard"],
  pharmacy_stock_adjustment: ["pharmacy_stock_adjustment_complete", "pharmacy_stock_adjustment_guard", "pharmacy_stock_adjustment_moved"],
  pharmacy_adjustment_line: ["pharmacy_adjustment_line_guard"],
  mrd_chart: ["mrd_chart_guard", "mrd_chart_complete", "mrd_chart_reopen_guard"], // slice 26 (HIS34): started for an ended stay, closed once by the officer, frozen when closed, coded at commit
  mrd_chart_event: ["mrd_chart_event_guard"],
  mrd_chart_reopen_proposal: ["mrd_chart_reopen_proposal_guard"], // slice 26 (HIS34): a CLOSED record, the current closing, one waiting at a time
  mrd_retention_proposal: ["mrd_retention_proposal_guard"],
  mrd_retention_rule: ["mrd_retention_rule_guard"], // only the approved content of a proposal
  record_release: ["record_release_guard"], // the states, the requester-to-basis rules, the medical superintendent for medico-legal, police and court
  record_release_item: ["record_release_item_guard"],
  mrd_chart_diagnosis: ["aa_mrd_closed", "mrd_chart_diagnosis_guard"],
  mrd_chart_procedure: ["aa_mrd_closed", "mrd_chart_procedure_guard"],
  mrd_chart_exception: ["aa_mrd_closed", "mrd_chart_exception_guard"],
  approval_request: ["approval_request_guard", "pharmacy_limit_approval_guard"], // PENDING on insert; decided once; sets the decider and the time
  idempotency_key: ["idempotency_key_outcome_once"],
  ews_scale_version: ["ews_scale_version_guard"], // slice 19 (HIS27): new versions start PROVISIONAL
  ews_scale_band: ["ews_scale_band_guard"], // slice 19 (HIS27): bands only with their new version, never changed
  census_run: ["census_run_guard"], // slice 17 (HIS25): starts RUNNING; the date, instant and version chain; SUCCEEDED is frozen except superseded_by
  census_line: ["census_line_guard"], // slice 17 (HIS25): insert-only, while the run is RUNNING, for a stay open at the instant
  census_unit_count: ["census_unit_count_guard"],
  census_device_count: ["census_device_count_guard"], // slice 23 (HIS31): insert-only, while the run is RUNNING, the number the run's own lines give
  job_run: ["job_run_guard"], // slice 17 (HIS24): starts RUNNING; job and key never change; a SUCCEEDED run never changes
  patient: ["patient_before_write", "patient_identified_revision", "patient_merge_log_check", "patient_merge_pointer_guard", "patient_unknown_guard", "patient_deceased_guard"], // slice 15: status and merged_into_id change only in an approved merge or reversal (HIS22); // derives name_key; a new patient is ACTIVE, unmerged, version 0; an unknown patient is made so only at creation (slice 14)
  // Billing: every price, service and panel is backed by an approved change line; submitted lines are frozen.
  tariff: ["tariff_before_write"],
  tariff_change_line: ["tariff_change_line_frozen"],
  billable_service: ["billable_service_before_write"],
  price_list: ["price_list_before_write"],
  catalogue_change_line: ["catalogue_change_line_frozen"],
  // Visit outcome (visit_outcome): by the visit's own doctor only, in consultation; a request moves once.
  visit_outcome: ["visit_outcome_guard"],
  opd_referral: ["opd_referral_guard"],
  opd_schedule_session: ["opd_schedule_session_guard"], // slice 18 (HIS26): starts today or later and open; only ended, once; never edited
  opd_doctor_unavailable: ["opd_doctor_unavailable_guard"], // slice 18 (HIS26): today or later; only withdrawn, once
  opd_appointment: ["opd_appointment_guard", "deceased_patient_refuse"], // slice 18 (HIS26): BOOKED on a slot its session offers; moves once to CHECKED_IN or CANCELLED; frozen fields
  admission_request: ["admission_request_guard", "deceased_patient_refuse"],
  // Discounts and refunds (billing_discounts_refunds): approved by their request only; a refund paid once, in the payer's open session of today.
  billing_discount: ["billing_discount_guard", "billing_discount_limit_guard"],
  billing_refund: ["billing_closed_day_refund", "billing_refund_applied", "billing_refund_guard"],
  // Day close and charge exceptions (billing_day_close_exceptions): a day closed once, only when it has ended and its sessions are closed, and
  // then nothing is dated it; a charge for an excepted source resolves the exception in its own transaction.
  billing_day_close: ["billing_day_close_guard"],

  // OPD orders (opd_orders_rules): written by the visit's own doctor only; every item has its charge, every order an item.
  clinical_order: ["aa_ed_frozen", "clinical_order_guard", "clinical_order_has_items", "after_death_refuse"],
  ip_round_note: ["aa_mrd_closed", "ip_round_note_guard", "ip_round_note_has_version"], // slice 19 (HIS27): written by a doctor of the admission's department, while IN_WARD, after the allergy review; never changed; has its first version
  ip_round_note_version: ["aa_mrd_closed", "ip_round_note_version_guard"], // slice 19 (HIS27): the next number, signed by the author, while IN_WARD
  ip_observation: ["ip_observation_guard", "ip_observation_icu_pair", "after_death_refuse"], // slice 19 (HIS27): by a nurse of the ward, IN_WARD, inside the 2-hour window, scored as the latest scale gives; only entered in error
  ip_ews_review: ["ip_ews_review_guard", "after_death_refuse"], // slice 19 (HIS27): by a doctor of the department, of a MEDIUM or HIGH row; never changed
  ip_fluid_entry: ["ip_fluid_entry_guard", "after_death_refuse"], // slice 19 (HIS27)
  ip_icu_observation: ["ip_icu_observation_guard", "after_death_refuse"], // slice 23 (HIS31): the ICU part of an hourly entry, in an ICU bed, MAP and GCS total computed, a ventilator mode needs a ventilator; only entered in error
  // slice 24 (HIS32): the discharge advice (a doctor of the patient; one live; changed or withdrawn only), the summary version (a draft, signed once by the consultant or the head, then frozen) and the clearances (the unit's nurse, the pharmacy; undone only)
  ip_discharge_advice: ["ip_discharge_advice_guard"],
  ip_discharge_summary_version: ["aa_mrd_closed", "ip_discharge_summary_guard"],
  ip_discharge_clearance: ["ip_discharge_clearance_guard"],
  // slice 24 (HIS32), the inpatient bill: a numbered snapshot of the ledger (the lines are checked at commit; a final bill is superseded only by its successor) and the discharge credit
  ip_bill: ["ip_bill_balanced", "ip_bill_guard", "ip_bill_superseded_has_successor"],
  ip_bill_line: ["ip_bill_line_guard"],
  ip_gate_pass: ["ip_gate_pass_guard"], // slice 24
  admission_end: ["admission_consistent", "admission_end_guard", "ip_end_record_consistent"], // slice 25 adds the consistency check
  // Slice 25 (HIS33): the end record and its details, the quality module's reviews.
  ip_end_record: ["aa_mrd_closed", "ip_end_record_consistent", "ip_end_record_guard", "ip_death_complete"],
  // Slice 25 (HIS33), death: the death detail, certificate versions, body handover, registrar report and the void proposal.
  ip_death_detail: ["aa_mrd_closed", "ip_death_complete", "ip_death_detail_guard"],
  ip_death_certificate: ["aa_mrd_closed", "ip_death_certificate_guard"],
  ip_body_handover: ["aa_mrd_closed", "ip_body_handover_guard"],
  ip_death_registration: ["aa_mrd_closed", "ip_death_registration_guard"],
  ip_death_void_proposal: ["aa_mrd_closed", "ip_death_void_proposal_guard"],
  ip_lama_detail: ["ip_lama_detail_guard"],
  ip_referral_detail: ["ip_referral_detail_guard"],
  ip_abscond_detail: ["aa_mrd_closed", "ip_abscond_detail_guard"],
  case_review: ["case_review_guard", "case_review_close_after_end"],
  case_review_action: ["case_review_action_guard"],
  case_review_addendum: ["case_review_addendum_guard"],
  ip_discharge_credit: ["ip_discharge_credit_guard"],
  // slice 27 (HIS35): packages (a master row, its versions, inclusions and prices), the payer change and the package on an admission, each written only by its approved proposal
  billing_package: ["billing_package_guard"],
  billing_package_version: ["billing_package_version_guard"],
  billing_package_inclusion: ["billing_package_inclusion_guard"],
  billing_package_price: ["billing_package_price_guard"],
  billing_package_change: ["billing_package_change_guard"],
  ip_payer_change: ["ip_payer_change_guard"],
  ip_admission_package: ["ip_admission_package_guard"],
  ip_package_change: ["ip_package_change_guard"],
  // slice 27 (HIS35), the insurance desk: the case follows its events only; a step in its allowed order with its limits; eligibility, write-off proposals and payer rules by their staff; the reasons are a seeded list
  ins_case: ["ins_case_guard"],
  ins_case_event: ["ins_case_event_follow", "ins_case_event_guard"],
  ins_case_eligibility: ["ins_case_eligibility_guard"],
  ins_claim_close: ["ins_claim_close_guard", "ins_claim_close_limit_guard"],
  // Slice 28: approval limits and inpatient concessions
  billing_approval_limit: ["billing_approval_limit_guard"],
  billing_limit_change: ["billing_limit_change_guard"],
  ip_concession: ["ip_concession_guard"],
  billing_setting: ["billing_setting_guard", "billing_setting_no_delete"], // slice 28 (E6)
  ins_payer_rule: ["ins_payer_rule_guard"],
  ins_deduction_reason: ["ins_deduction_reason_guard"],
  ip_device_episode: ["ip_device_episode_guard", "after_death_refuse"], // slice 23 (HIS31): a nurse, the ICU doctor or a department doctor; time windows; removal once; frozen after
  ip_risk_assessment: ["ip_risk_assessment_guard", "after_death_refuse"], // slice 19 (HIS27)
  ip_med_order: ["ip_med_order_drug_only", "ip_med_order_guard", "after_death_refuse"], // slice 22 (HIS30): only a DRUG item is ordered
  // The operation theatre (slice 22, HIS30): a theatre of an OT unit; a booking by a doctor of the department with no overlap, confirmed only with a fit valid check and a consent
  // (checked at commit); checks append-only by an anaesthetist; the consent changes only by a void.
  ot_theatre: ["ot_theatre_guard"],
  ot_booking: ["ot_booking_confirmed_check", "ot_booking_guard", "after_death_refuse"],
  ot_booking_implant: ["ot_booking_implant_guard"],
  ot_pac: ["ot_pac_confirmed_check", "ot_pac_guard"],
  ot_case: ["aa_mrd_closed", "ot_case_booking_check", "ot_case_charges_complete", "ot_case_guard"], // slice 22 (HIS30)
  ot_checklist_phase: ["aa_mrd_closed", "ot_checklist_phase_complete", "ot_checklist_phase_guard"],
  ot_checklist_answer: ["aa_mrd_closed", "ot_checklist_answer_guard"],
  ot_anaesthesia_record: ["aa_mrd_closed", "ot_anaesthesia_record_guard"],
  ot_anaesthesia_addendum: ["aa_mrd_closed", "ot_anaesthesia_addendum_guard"],
  ot_operation_note: ["aa_mrd_closed", "ot_operation_note_guard"],
  ot_operation_note_addendum: ["aa_mrd_closed", "ot_operation_note_addendum_guard"],
  ot_item_use: ["ot_item_use_complete", "ot_item_use_guard"], // slice 22 (HIS30): by the OT nurse of the unit while the case is in progress; one OT_USE movement and one OT_ITEM_USE charge per line at commit; moves only by cancel
  ot_procedure_consent: ["ot_procedure_consent_confirmed_check", "ot_procedure_consent_guard"], // slice 20 (HIS28): by a doctor of the department, IN_WARD, after the allergy review; moves only by verify, second check, reject, stop
  ip_dispense: ["ip_dispense_guard", "after_death_refuse"], // slice 20 (HIS28): insert-only, by a pharmacist, for an admission IN_WARD
  ip_dispense_line: ["ip_dispense_line_complete", "ip_dispense_line_drug_only", "ip_dispense_line_guard"], // slice 20 (HIS28): VERIFIED order, one batch; stock, charge and register in the same transaction; cancel only before any dose was charted
  ip_med_label_print: ["ip_med_label_print_guard"], // slice 20 (HIS28): insert-only; the second print is a REPRINT
  ip_med_return: ["aa_mrd_closed", "ip_med_return_complete", "ip_med_return_guard"], // slice 20 (HIS28): by the ward nurse within the units left; checked once by a pharmacist
  charge_credit: ["charge_credit_guard"], // slice 20 (HIS28): insert-only; the returned units at the batch price, never above the charge
  ip_med_administration: ["ip_med_administration_guard", "after_death_refuse"], // slice 20 (HIS28): by the ward nurse; a real slot, the scans, the timing, the units; only entered in error after
  ip_handover: ["ip_handover_guard"], // slice 21 (HIS29): a DRAFT by a ward nurse of the unit or CLOSED by the superintendent; moves only DRAFT -> SUBMITTED -> ACCEPTED | CLOSED; the accepter neither submitted nor wrote a note
  ip_handover_note: ["ip_handover_note_guard"], // slice 21 (HIS29): in a DRAFT only, by a ward nurse of the unit, for a patient in its beds; frozen facts filled once
  ip_diet_order: ["ip_diet_order_guard", "after_death_refuse"], // slice 21 (HIS29): by a nurse of the ward or a dietician, IN_WARD in a bed; frozen except the move to SUPERSEDED
  ip_kitchen_ack: ["ip_kitchen_ack_guard"], // slice 21 (HIS29): insert-only, by the kitchen or a dietician
  ip_handover_addendum: ["aa_mrd_closed", "ip_handover_addendum_guard"], // slice 21 (HIS29): insert-only, after submission
  ip_med_order_interaction: ["ip_med_order_interaction_guard"], // slice 20 (HIS28): insert-only, a pair of the order's list
  drug_interaction_set: ["drug_interaction_set_frozen"], // slice 20 (HIS08): a set never changes
  drug_interaction: ["drug_interaction_frozen"], // slice 20 (HIS08)
  clinical_order_item: ["aa_ed_frozen", "clinical_order_item_guard", "clinical_order_item_charged", "clinical_order_item_imaging_question", "clinical_order_item_setup_ready", "clinical_order_item_one_per_visit", "after_death_refuse"],
  // Logins and two-step login (admin_logins_two_step, harden_two_step, privileged_access_approval):
  // never a grant to yourself; revoked and used once; a login challenge's attempts only count up;
  // two-step and approval flags stay on; duties stay apart; privileged requests never change.
  role: ["role_grant_approval_guard", "role_required_profession_guard", "role_two_factor_guard"],
  role_permission: ["role_permission_duties_guard"],
  user_role: ["user_role_duties_guard", "user_role_guard", "user_role_icu_doctor_unit", "user_role_registration_guard"],
  user_mfa: ["user_mfa_guard"],
  user_recovery_code: ["user_recovery_code_guard"],
  login_challenge: ["login_challenge_guard"],
  // The laboratory (lab_tables): masters insert-only; a sample moves along its states and is collected only once paid; values
  // freeze at verification; report versions insert-only; a release never by the enterer or verifier; a critical value closes with a recipient.
  lab_test_definition: ["lab_test_definition_guard"],
  lab_test_parameter: ["lab_test_parameter_guard"],
  lab_range_set: ["lab_range_set_guard", "master_set_approval_guard"],
  lab_parameter_rule: ["lab_parameter_rule_guard"],
  lab_range: ["lab_range_guard"],
  lab_sample: ["lab_sample_guard", "lab_sample_has_items"],
  lab_sample_item: ["lab_sample_item_guard"],
  lab_result: ["lab_result_guard", "lab_result_report_matches"],
  lab_result_value: ["lab_result_value_guard"],
  lab_report_version: ["lab_report_version_guard", "lab_report_complete"],
  lab_report_value: ["lab_report_value_guard"],
  lab_critical_entry: ["lab_critical_entry_guard"],
  // Radiology (radiology_tables, HIS19): masters insert-only; a machine's time sits in rad_machine_block, written only by the booking and
  // downtime triggers; a booking moves along its states, is booked only once paid, starts only with consent and a released creatinine
  // for a contrast study; report versions insert-only; a critical finding closes with a recipient.
  rad_machine: ["rad_machine_guard", "rad_machine_asset_guard", "rad_machine_downtime_check"],
  rad_study_definition: ["rad_study_definition_guard"],
  rad_definition_version: ["rad_definition_version_guard", "master_set_approval_guard"],
  rad_booking: ["rad_booking_block_sync", "rad_booking_guard", "rad_booking_has_block"],
  rad_machine_downtime: ["rad_downtime_block_sync", "rad_machine_downtime_guard"],
  rad_machine_block: ["rad_machine_block_guard"],
  rad_report_draft: ["rad_report_draft_guard"],
  rad_report_version: ["rad_report_version_guard"],
  rad_critical_entry: ["rad_critical_entry_guard"],
  privileged_access_request: ["privileged_access_request_frozen"],
  // Professional registrations (professional_registration): entered unverified, not by the registered
  // person; verified once by whoever approved its request; revoked once; what was entered never changes.
  // A clinical role is granted only with a current registration (user_role_registration_guard, HIS10),
  // and which roles are clinical is the owner's decision (role_required_profession_guard).
  professional_registration: ["professional_registration_guard"],
  // OPD visit, money and clinical work (opd_visit, opd_review_fixes, clinical_vitals_consultation).
  number_series_counter: ["number_series_counter_guard", "number_series_counter_used"],
  encounter: ["encounter_charged", "encounter_ed_case_exists", "encounter_guard", "encounter_not_seen_reversed", "deceased_patient_refuse", "admission_payer_agrees"],
  // Emergency (slice 14): the case moves one version at a time; a departed case is frozen (aa_ed_frozen runs first on the tables a case writes into).
  ed_case: ["ed_case_guard", "ed_case_mlc_record_exists"],
  // Admission, beds and deposits (slice 16, HIS23): the bed state machine and the commit-time agreement of bed, stay, hold, admission, encounter and request.
  bed_class: ["bed_class_guard", "bed_class_service_event_write"], // slice 17 fix: a change of the room service writes bed_class_service_event
  bed: ["bed_active_event_write", "bed_consistent", "bed_guard"], // slice 17 fix: a change of the active flag writes bed_active_event
  bed_state_event: ["inpatient_frozen_guard"],
  bed_class_service_event: ["bed_history_event_guard", "inpatient_frozen_guard"], // slice 17 fix: when a class's room service changed (the census reads it as of its instant)
  bed_active_event: ["bed_history_event_guard", "inpatient_frozen_guard"], // slice 17 fix: when a bed was switched on or off
  unit: ["unit_setup_guard"], // slice 17 (HIS23): a ward is deactivated only when every bed of it is inactive
  deposit_rule: ["deposit_rule_guard"], // slice 17 (HIS23): a rule changes only by its own approved request
  admission: ["admission_consistent", "admission_guard", "deceased_patient_refuse", "admission_payer_agrees", "ins_case_open_on_admission", "ins_case_cancel_with_admission"],
  admission_estimate: ["admission_estimate_guard", "admission_estimate_total", "inpatient_frozen_guard"],
  admission_estimate_line: ["admission_estimate_line_guard", "inpatient_frozen_guard"],
  admission_consent: ["aa_mrd_closed", "admission_consent_guard"],
  bed_reservation: ["bed_consistent", "bed_reservation_guard", "transfer_hold_consistent"],
  bed_stay: ["admission_consistent", "bed_consistent", "bed_stay_guard"],
  transfer: ["transfer_consistent", "transfer_guard"],
  nursing_assessment: ["aa_mrd_closed", "inpatient_frozen_guard", "nursing_assessment_guard", "after_death_refuse"],
  wristband_print: ["inpatient_frozen_guard", "wristband_print_guard"],
  deposit_waiver: ["deposit_waiver_guard"],
  mlc_record: ["mlc_record_guard", "mlc_record_has_version"], // slice 14: a record of an open marked case, the counter's number, its first version
  mlc_record_version: ["mlc_record_version_guard"],
  ed_triage: ["aa_ed_frozen_by_case", "ed_triage_guard"],
  ed_doctor_assignment: ["aa_ed_frozen_by_case", "ed_doctor_assignment_guard"],
  ed_medication_given: ["aa_ed_frozen_by_case", "ed_medication_given_guard"],
  ed_disposition: ["aa_ed_frozen_by_case", "ed_disposition_guard"],
  ed_handover: ["ed_handover_guard"],
  // Pharmacy and e-prescriptions (pharmacy_prescriptions): dose rule sets frozen; a prescription by the visit's doctor only, with lines.
  dose_rule_set: ["dose_rule_set_guard", "master_set_approval_guard"],
  dose_rule: ["dose_rule_guard"],
  prescription: ["aa_ed_frozen", "prescription_guard", "prescription_has_lines"],
  prescription_line: ["prescription_line_drug_only", "prescription_line_guard"], // slice 22 (HIS30): only a DRUG item is prescribed
  // OPD dispensing (opd_dispensing_rules): stock moves only by ledger rows; a dispense is of a signed prescription, paid before hand-over, with its register rows.
  drug_batch: ["drug_batch_guard"],
  goods_receipt: ["goods_receipt_complete", "goods_receipt_guard"],
  goods_receipt_line: ["goods_receipt_line_complete", "goods_receipt_line_guard"],
  stock_ledger: ["stock_ledger_guard"],
  stock_balance: ["stock_balance_guard"],
  dispense: ["dispense_complete", "dispense_guard"],
  dispense_line: ["dispense_line_drug_only", "dispense_line_guard"], // slice 22 (HIS30): only a DRUG item is dispensed
  dispense_line_batch: ["dispense_line_batch_guard"],
  dispense_bounce: ["dispense_bounce_guard"],
  h1_register: ["register_row_guard"],
  narcotic_register: ["register_row_guard"],
  vital_range_set: ["vital_range_set_guard"], // a new set starts PROVISIONAL
  vital_range: ["vital_range_guard"], // ranges only into a set made in the same transaction; never updated
  vitals: ["aa_ed_frozen", "vitals_guard"],
  allergy_review: ["aa_ed_frozen", "allergy_review_guard"],
  consultation_note: ["aa_ed_frozen", "consultation_note_guard", "consultation_note_signed_complete"],
  consultation_note_version: ["consultation_note_version_guard", "consultation_version_diagnoses_check"],
  consultation_diagnosis: ["consultation_diagnosis_guard", "consultation_diagnosis_principal_check"],
  patient_allergy: ["patient_allergy_guard", "patient_allergy_state_sync", "patient_merge_log_check"],
  // Patient merge (slice 15, HIS22): written only by the apply of an approved request; the log and the proposals are insert-only.
  patient_identifier: ["patient_identifier_merge_guard", "patient_merge_log_check"],
  patient_merge: ["patient_merge_guard"],
  patient_merge_moved_row: ["patient_merge_moved_row_guard"],
  patient_allergy_state: ["patient_allergy_state_consistency", "patient_allergy_state_guard"],
  charge: ["charge_exception_priced", "charge_guard"], // a charge for an excepted source prices it in the same transaction (billing_day_close_exceptions)
  charge_exception: ["charge_exception_guard"],
  cashier_session: ["billing_closed_day_session", "cashier_session_guard"],
  receipt: ["billing_closed_day_receipt", "receipt_balanced", "receipt_guard"],
  receipt_allocation: ["receipt_allocation_balanced", "receipt_allocation_guard"],
};

// Every table of the patients module, and the audit mode its migration declares.
const PATIENT_TABLES = {
  patient: "full",
  patient_identifier: "full",
  patient_duplicate_decision: "stamp",
  patient_revision: "stamp",
  patient_allergy: "full",
  patient_allergy_state: "full",
  patient_merge_proposal: "full",
  patient_merge: "full",
  patient_merge_moved_row: "full",
  patient_unmerge_proposal: "full",
};

// Every table of the billing module, and the audit mode its migration declares.
const BILLING_TABLES = {
  billable_service: "full",
  price_list: "full",
  tariff: "full",
  tariff_change: "full",
  tariff_change_line: "stamp",
  catalogue_change: "full",
  catalogue_change_line: "stamp",
  charge: "full",
  charge_credit: "full",
  charge_exception: "full",
  cashier_session: "full",
  receipt: "full",
  receipt_allocation: "full",
};

// The tables of the opd module and the platform counters (opd_visit, clinical_vitals_consultation), and their audit mode.
const OPD_TABLES = {
  encounter: "full",
  number_series_counter: "full", // a value is a receipt number or a token: who moved it is evidence (opd_review_fixes)
  vital_range_set: "full",
  vital_range: "full",
  vitals: "full",
  allergy_review: "full",
  icd10_code: "full",
  consultation_note: "full",
  consultation_note_version: "full",
  consultation_diagnosis: "full",
  prescription: "full",
  prescription_line: "full",
  opd_schedule_session: "full",
  opd_doctor_unavailable: "full",
  opd_appointment: "full",
};

// The tables of the lab module (lab_tables), and their audit mode.
const LAB_TABLES = {
  lab_test_definition: "full",
  lab_test_parameter: "full",
  lab_range_set: "full",
  lab_parameter_rule: "full",
  lab_range: "full",
  lab_sample: "full",
  lab_sample_item: "full",
  lab_result: "full",
  lab_result_value: "full",
  lab_report_version: "full",
  lab_report_value: "full",
  lab_critical_entry: "full",
};

// The tables of the pharmacy module (pharmacy_prescriptions), and their audit mode.
const PHARMACY_TABLES = {
  drug_generic: "full",
  drug_item: "full",
  dose_rule_set: "full",
  dose_rule: "full",
  drug_interaction_set: "full",
  drug_interaction: "full",
  ip_med_frequency_time: "full",
  ip_dispense: "full",
  ip_dispense_line: "full",
  ip_med_label_print: "full",
  ip_med_return: "full",
  pharmacy_reorder_level: "full", // slice 29
  pharmacy_rate_contract: "full",
  pharmacy_rate_contract_change: "full",
  pharmacy_approval_limit: "full",
  pharmacy_limit_change: "full",
  pharmacy_limited_amount: "full",
  pharmacy_non_formulary_use: "full",
  pharmacy_purchase_order: "full", // slice 29, part 2
  pharmacy_purchase_order_line: "full",
  pharmacy_receipt_batch: "full",
  pharmacy_indent: "full", // slice 29, part 3
  pharmacy_indent_line: "full",
  pharmacy_issue: "full",
  pharmacy_issue_row: "full",
  pharmacy_stock_count: "full",
  pharmacy_count_line: "full",
  pharmacy_count_unrecorded: "full",
  pharmacy_stock_adjustment: "full",
  pharmacy_adjustment_line: "full",
};

// The tables migrations admin_logins_two_step and privileged_access_approval added, and the audit mode they declare.
const ACCESS_TABLES = {
  designation_role: "full",
  user_mfa: "full",
  user_recovery_code: "full",
  login_challenge: "stamp",
  privileged_access_request: "full",
};

// The tables of the hr module, and the audit mode their migrations declare.
const INPATIENT_TABLES = {
  ot_checklist_item: "none", // slice 22: reference data seeded by the migration
  ...Object.fromEntries(
  ["bed_class", "deposit_rule", "bed", "bed_state_event", "admission", "admission_estimate", "admission_estimate_line", "admission_consent", "bed_reservation", "bed_stay", "transfer", "nursing_assessment", "wristband_print", "deposit_waiver", "bed_class_service_event", "bed_active_event", "ip_round_note", "ip_round_note_version", "ews_scale_version", "ews_scale_band", "ip_observation", "ip_icu_observation", "ip_device_episode", "ip_discharge_advice", "ip_discharge_summary_version", "ip_discharge_clearance", "ip_bill", "ip_bill_line", "ip_discharge_credit", "ip_gate_pass", "admission_end", "ip_ews_review", "ip_fluid_entry", "ip_risk_assessment", "ip_med_order", "ip_med_order_interaction", "ip_med_administration", "ip_handover", "ip_handover_note", "ip_handover_addendum", "ip_diet_order", "ip_kitchen_ack", "ot_theatre", "ot_booking", "ot_booking_implant", "ot_pac", "ot_procedure_consent", "ot_case", "ot_checklist_phase", "ot_checklist_answer", "ot_anaesthesia_record", "ot_anaesthesia_addendum", "ot_operation_note", "ot_operation_note_addendum", "ot_item_use"].map((t) => [t, "full"]),
  ),
};

// The tables of the background worker (slice 17): the run leases (no audit: operational state) and the settings API and worker share.
const INSURANCE_TABLES = { ins_case: "full", ins_case_eligibility: "full", ins_case_event: "full", ins_claim_close: "full", ins_payer_rule: "full", ins_deduction_reason: "full" };
const BILLING_CONTROL_TABLES = { billing_approval_limit: "full", billing_limit_change: "full", ip_concession: "full", billing_setting: "full" }; // slice 28
const MRD_TABLES = { mrd_chart: "full", mrd_chart_event: "stamp", mrd_chart_diagnosis: "full", mrd_chart_procedure: "full", mrd_chart_exception: "full", procedure_code: "full", mrd_retention_rule: "full", mrd_chart_reopen_proposal: "full", mrd_retention_proposal: "full", record_release: "full", record_release_item: "full" };
const STAY_END_TABLES = Object.fromEntries(["ip_death_detail", "ip_death_certificate", "ip_body_handover", "ip_death_registration", "ip_death_void_proposal", "ip_end_record", "ip_lama_detail", "ip_referral_detail", "ip_abscond_detail", "case_review", "case_review_action", "case_review_addendum"].map((t) => [t, "full"]));

const PLATFORM_JOB_TABLES = {
  job_run: "none",
  app_setting: "full",
};

const CENSUS_TABLES = { census_run: "full", census_line: "full", census_unit_count: "full", census_device_count: "full" };

const HR_TABLES = {
  designation: "full",
  designation_role: "full",
  staff: "full",
  professional_registration: "full",
};

// What the admin API and two-step login may change; nothing else of these tables.
const ACCESS_APP_UPDATE = {
  app_user: ["access_ends_at", "must_change_password", "password_changed_at", "password_hash", "status", "token_version", "version"],
  user_role: ["revoked_at"],
  user_mfa: ["enabled_at", "last_step", "pending_until", "secret_enc"],
  user_recovery_code: ["used_at"],
  login_challenge: ["attempts", "consumed_at"],
  designation_role: [],
  privileged_access_request: [],
};

describe("every write is attributed to a user", () => {
  it("a write without user context fails", async () => {
    const err = await prisma.department.create({ data: { code: code(), name: "No context" } }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(pgCode(err)).toBe("HIS01");
  });

  it("withTx refuses to start without a user id", async () => {
    await expect(withTx(prisma, {}, async () => {})).rejects.toThrow(/ctx.userId/);
  });

  it("the database stamps who and when; code cannot forge them", async () => {
    const someoneElse = randomUUID();
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Cardiology", createdById: someoneElse }, select: { id: true, createdById: true } }),
    );
    expect(dept.createdById).toBe(SYSTEM_USER_ID);

    const editor = randomUUID();
    const updated = await withTx(prisma, { userId: editor }, (tx) =>
      tx.department.update({ where: { id: dept.id }, data: { name: "Cardiology 2", createdById: editor }, select: { createdById: true, updatedById: true } }),
    );
    expect(updated).toEqual({ createdById: SYSTEM_USER_ID, updatedById: editor });
  });

  it("code cannot backdate or postdate a row's timestamps", async () => {
    const past = new Date("2001-01-01T00:00:00Z");
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Backdated", createdAt: past, updatedAt: past }, select: { id: true, createdAt: true } }),
    );
    expect(Math.abs(dept.createdAt.getTime() - Date.now())).toBeLessThan(60_000);

    const updated = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.update({ where: { id: dept.id }, data: { name: "Backdated 2", createdAt: past, updatedAt: past }, select: { createdAt: true, updatedAt: true } }),
    );
    expect(updated.createdAt).toEqual(dept.createdAt);
    expect(Math.abs(updated.updatedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

describe("nothing is deleted", () => {
  it("the app role has no DELETE", async () => {
    const err = await prisma.$executeRawUnsafe("DELETE FROM department WHERE false").catch((e) => e);
    expect(pgCode(err)).toBe("42501");
  });

  it("the app role has no TRUNCATE", async () => {
    const err = await prisma.$executeRawUnsafe("TRUNCATE department").catch((e) => e);
    expect(pgCode(err)).toBe("42501");
  });

  it("Prisma delete fails early with a clear message", async () => {
    await expect(prisma.department.delete({ where: { code: "IT" } })).rejects.toThrow(/never deleted/);
  });

  it("no table except the login counters grants DELETE to the app role", async () => {
    const { rows } = await owner.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND has_table_privilege('his_app', c.oid, 'DELETE')`);
    expect(rows.map((r) => r.relname)).toEqual(["rate_limit"]);
  });
});

describe("audit log", () => {
  it("records which fields changed, never their values", async () => {
    const editor = randomUUID();
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID, requestId: "req-1" }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Original name" }, select: { id: true } }),
    );
    await withTx(prisma, { userId: editor, requestId: "req-2" }, (tx) =>
      tx.department.update({ where: { id: dept.id }, data: { name: "Secret new name" } }),
    );
    const { rows } = await owner.query(
      "SELECT action, user_id, request_id, changed_fields, row_digest, row_to_json(a)::text AS raw FROM audit_event a WHERE row_id = $1 ORDER BY occurred_at, action",
      [dept.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["INSERT", "UPDATE"]);
    const update = rows[1];
    expect(update.user_id).toBe(editor);
    expect(update.request_id).toBe("req-2");
    expect(update.changed_fields).toEqual(["name"]);
    expect(update.row_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(update.raw).not.toContain("Secret new name");
  });

  it("a no-op update writes no audit row", async () => {
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Same" }, select: { id: true } }),
    );
    await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.department.update({ where: { id: dept.id }, data: { name: "Same" } }));
    const { rows } = await owner.query("SELECT action FROM audit_event WHERE row_id = $1", [dept.id]);
    expect(rows.map((r) => r.action)).toEqual(["INSERT"]);
  });

  it("the app role can neither read nor write the audit log", async () => {
    expect(pgCode(await prisma.$queryRawUnsafe("SELECT 1 FROM audit_event LIMIT 1").catch((e) => e))).toBe("42501");
    const forge = await prisma
      .$executeRawUnsafe("INSERT INTO audit_event (table_name, row_id, action) VALUES ('x', 'y', 'UPDATE')")
      .catch((e) => e);
    expect(pgCode(forge)).toBe("42501");
  });

  it("audit rows land in this month's partition", async () => {
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Partitioned" }, select: { id: true } }),
    );
    const { rows } = await owner.query("SELECT tableoid::regclass::text AS part FROM audit_event WHERE row_id = $1", [dept.id]);
    const month = new Date().toISOString().slice(0, 7).replace("-", "_");
    expect(rows[0].part).toBe(`his_partitions.audit_event_${month}`);
  });

  it("every table declares its audit mode", async () => {
    const { rows } = await owner.query(`
      SELECT c.relname, obj_description(c.oid, 'pg_class') AS note
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'`);
    const missing = rows.filter((r) => !/^audit: (full|stamp|none)/.test(r.note ?? "")).map((r) => r.relname);
    expect(missing).toEqual([]);
  });

  it.each([
    ["patient", PATIENT_TABLES],
    ["billing", BILLING_TABLES],
    ["access", ACCESS_TABLES],
    ["hr", HR_TABLES],
    ["opd", OPD_TABLES],
    ["pharmacy", PHARMACY_TABLES],
    ["lab", LAB_TABLES],
    ["inpatient", INPATIENT_TABLES],
    ["stay ends and reviews", STAY_END_TABLES],
    ["medical records", MRD_TABLES],
    ["insurance", INSURANCE_TABLES],
    ["billing controls", BILLING_CONTROL_TABLES],
    ["platform jobs", PLATFORM_JOB_TABLES],
    ["census", CENSUS_TABLES],
    ["rosters", ROSTER_TABLES],
    ["attendance", ATTENDANCE_TABLES],
    ["leave and swaps", LEAVE_TABLES],
    ["training", TRAINING_TABLES],
    ["renewal alerts", RENEWAL_TABLES],
    ["exits", EXIT_TABLES],
    ["facilities assets", FACILITIES_ASSET_TABLES],
    ["facilities requests", FACILITIES_REQUEST_TABLES],
    ["facilities upkeep", FACILITIES_UPKEEP_TABLES],
    ["facilities cleaning", FACILITIES_CLEANING_TABLES],
    ["facilities waste", FACILITIES_WASTE_TABLES],
    ["facilities compliance", FACILITIES_COMPLIANCE_TABLES],
    ["alerts", ALERT_TABLES],
    ["incidents", INCIDENT_TABLES],
    ["feedback and complaints", FEEDBACK_TABLES],
  ])("each %s table declares the audit mode its migration chose", async (_module, tables) => {
    const { rows } = await owner.query(
      `SELECT c.relname, substring(obj_description(c.oid, 'pg_class') from '^audit: (full|stamp|none)') AS mode
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname = ANY($1::text[])`,
      [Object.keys(tables)],
    );
    expect(Object.fromEntries(rows.map((r) => [r.relname, r.mode]))).toEqual(tables);
  });

  it("every rule trigger's function pins its search_path, is not SECURITY DEFINER, and no one but the owner may call it", async () => {
    const names = Object.values(EXTRA_TRIGGERS).flat();
    const { rows } = await owner.query(
      `SELECT t.tgname::text AS trigger, p.proname::text AS fn, p.proconfig, p.prosecdef,
              EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS public_execute,
              has_function_privilege('his_app', p.oid, 'EXECUTE') AS app_execute,
              has_function_privilege('his_report', p.oid, 'EXECUTE') AS report_execute
         FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE NOT t.tgisinternal AND t.tgname = ANY($1::name[]) ORDER BY 1`,
      [names],
    );
    expect(rows.map((r) => r.trigger)).toEqual([...names].sort());
    for (const r of rows) {
      expect(r, r.trigger).toEqual({
        trigger: r.trigger,
        fn: r.trigger === "goods_receipt_line_complete" ? "goods_receipt_complete" : /^ip_(lama|referral|abscond)_detail_guard$/.test(r.trigger) ? "ip_end_detail_guard" : /^mis_(daily_value|digest)_guard$/.test(r.trigger) || /^mis_.*_frozen$/.test(r.trigger) ? "mis_frozen_guard" : /^mis_(monthly_pack|monthly_value|scorecard|scorecard_value|scorecard_department_value)_guard$/.test(r.trigger) ? "mis_pack_part_guard" : r.trigger, // each rule's function is named after its trigger (one function serves both receipt constraint triggers)
        // stock_ledger_guard also needs public: the stamp trigger of the balance it writes has no search path of its own
        proconfig: [PUBLIC_PATH.has(r.trigger) ? "search_path=pg_catalog, public" : "search_path=pg_catalog"],
        prosecdef: false,
        public_execute: false,
        app_execute: false,
        report_execute: false,
      });
    }
  });

  it("each table has exactly the triggers its audit mode promises", async () => {
    const { rows } = await owner.query(`
      SELECT c.relname,
             substring(obj_description(c.oid, 'pg_class') from '^audit: (full|stamp|none)') AS mode,
             coalesce(array_agg(t.tgname::text ORDER BY t.tgname) FILTER (WHERE t.tgname IS NOT NULL), '{}') AS triggers
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND NOT t.tgisinternal AND t.tgenabled <> 'D'
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
       GROUP BY c.relname, c.oid`);
    const expected = { full: ["his_audit", "his_stamp"], stamp: ["his_stamp"], none: [] };
    const want = (r) => [...expected[r.mode], ...(EXTRA_TRIGGERS[r.relname] ?? [])].sort();
    const wrong = rows.filter((r) => JSON.stringify(r.triggers) !== JSON.stringify(want(r)));
    expect(wrong.map((r) => `${r.relname}: ${r.mode} but ${r.triggers}`)).toEqual([]);
  });

  it("the audit trigger cannot be redirected through the search path", async () => {
    const { rows } = await owner.query(`SELECT p.prosecdef, p.proconfig FROM pg_proc p WHERE p.proname = 'his_audit'`);
    expect(rows[0].prosecdef).toBe(true);
    expect(rows[0].proconfig).toEqual(["search_path=pg_catalog, public, pg_temp"]);
  });
});

describe("sessions", () => {
  it("a session holds at most one active refresh token", async () => {
    const err = await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      const s = await tx.session.create({
        data: { userId: SYSTEM_USER_ID, tokenVersion: 0, idleTimeoutSec: 60, absoluteExpiresAt: new Date(Date.now() + 60000) },
        select: { id: true },
      });
      await tx.refreshToken.create({ data: { sessionId: s.id, tokenHash: "a".repeat(64) } });
      await tx.refreshToken.create({ data: { sessionId: s.id, tokenHash: "b".repeat(64) } });
    }).catch((e) => e);
    expect(pgCode(err)).toBe("23505");
  });
});

describe("stored times are the real instant", () => {
  // Regression: Prisma's adapter assumes UTC sessions. On a server defaulting to
  // Asia/Kolkata, writes were stored 5h30m off and database times read 5h30m off.
  it("app connections run in UTC", async () => {
    await expect(assertUtcSessions(prisma)).resolves.toBeUndefined();
  });

  it("the database defaults every session to UTC, even outside the app", async () => {
    const { rows } = await owner.query("SHOW timezone");
    expect(rows[0].TimeZone).toBe("UTC");
  });

  it("a time written through Prisma is the same instant in SQL", async () => {
    const instant = new Date("2026-12-13T18:30:00.000Z");
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Clock" }, select: { id: true } }),
    );
    const user = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.user.create({ data: { username: `clock_${dept.id.slice(0, 8)}`, displayName: "Clock", accessEndsAt: instant }, select: { id: true } }),
    );
    const { rows } = await owner.query("SELECT extract(epoch FROM access_ends_at)::float8 AS epoch FROM app_user WHERE id = $1", [user.id]);
    expect(rows[0].epoch * 1000).toBe(instant.getTime());
  });

  it("a time the database makes reads back through Prisma as the same instant", async () => {
    const dept = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.department.create({ data: { code: code(), name: "Stamped" }, select: { id: true, createdAt: true } }),
    );
    const { rows } = await owner.query("SELECT extract(epoch FROM created_at)::float8 AS epoch FROM department WHERE id = $1", [dept.id]);
    expect(Math.abs(dept.createdAt.getTime() - rows[0].epoch * 1000)).toBeLessThan(1);
  });
});

describe("hospital time", () => {
  it("hospital_today() is the date in Asia/Kolkata", async () => {
    const [{ today }] = await prisma.$queryRaw`SELECT hospital_today()::text AS today`;
    expect(today).toBe(hospitalDate(new Date()));
  });

  it.each([
    ["2026-12-13T18:29:59Z", "2026-12-13"], // 23:59:59 IST
    ["2026-12-13T18:30:00Z", "2026-12-14"], // 00:00 IST, still the 13th in UTC
    ["2026-12-31T18:30:00Z", "2027-01-01"], // new year in India first
    ["2026-02-28T20:00:00Z", "2026-03-01"],
  ])("hospital_date(%s) is %s, in the database and the app alike", async (instant, date) => {
    const [{ d }] = await prisma.$queryRaw`SELECT hospital_date(${new Date(instant)}::timestamptz)::text AS d`;
    expect(d).toBe(date);
    expect(hospitalDate(new Date(instant))).toBe(date);
  });

  it("does not depend on the connection's time zone", async () => {
    const result = await owner.query("BEGIN; SET LOCAL timezone = 'America/Los_Angeles'; SELECT hospital_date('2026-12-13T18:30:00Z')::text AS d, hospital_today()::text AS today; COMMIT;");
    const row = result.find((r) => r.command === "SELECT").rows[0];
    expect(row.d).toBe("2026-12-14");
    expect(row.today).toBe(hospitalDate(new Date()));
  });
});

describe("extensions", () => {
  it("btree_gist (for tariff_no_overlap) and pg_trgm are installed in public", async () => {
    const { rows } = await owner.query(
      `SELECT e.extname::text AS name, n.nspname::text AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname IN ('btree_gist', 'pg_trgm') ORDER BY 1`,
    );
    expect(rows).toEqual([
      { name: "btree_gist", schema: "public" },
      { name: "pg_trgm", schema: "public" },
    ]);
  });
});

describe("database privileges", () => {
  const tables = async () =>
    (
      await owner.query(`
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY 1`)
    ).rows.map((r) => r.relname);

  async function can(role, table, privilege) {
    const { rows } = await owner.query("SELECT has_table_privilege($1, $2, $3) AS ok", [role, `public.${table}`, privilege]);
    return rows[0].ok;
  }

  it("no runtime role can TRUNCATE, or create triggers or references, on any table", async () => {
    const found = [];
    for (const t of await tables()) {
      for (const role of ["his_app", "his_report"]) {
        for (const p of ["TRUNCATE", "TRIGGER", "REFERENCES"]) if (await can(role, t, p)) found.push(`${role} ${p} ${t}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("the security log is append-only for the app", async () => {
    expect(await can("his_app", "security_event", "INSERT")).toBe(true);
    expect(await can("his_app", "security_event", "UPDATE")).toBe(false);
    expect(await can("his_app", "security_event", "DELETE")).toBe(false);
  });

  it("reports can read records but never secrets", async () => {
    const col = async (table, column) =>
      (await owner.query("SELECT has_column_privilege('his_report', $1, $2, 'SELECT') AS ok", [`public.${table}`, column])).rows[0].ok;
    expect(await col("app_user", "username")).toBe(true);
    expect(await col("app_user", "password_hash")).toBe(false);
    expect(await col("app_user", "token_version")).toBe(false);
    for (const t of ["refresh_token", "session", "rate_limit", "_prisma_migrations"]) {
      expect(await can("his_report", t, "SELECT"), t).toBe(false);
    }
    // Two-step login secrets and login state: not one column.
    for (const t of ["user_mfa", "user_recovery_code", "login_challenge", "session"]) {
      const { rows } = await owner.query("SELECT has_any_column_privilege('his_report', $1, 'SELECT') AS ok", [`public.${t}`]);
      expect(rows[0].ok, t).toBe(false);
    }
    for (const t of ["staff", "department", "security_event", "designation_role", "professional_registration"]) {
      expect(await can("his_report", t, "SELECT"), t).toBe(true);
    }
    // The audit log and the number counters reach reports only through views without medico-legal cases (slice 14).
    for (const t of ["audit_event", "number_series_counter"]) expect(await can("his_report", t, "SELECT"), t).toBe(false);
    for (const v of ["report_audit_event", "report_number_series_counter"]) expect(await can("his_report", v, "SELECT"), v).toBe(true);
    for (const t of await tables()) {
      for (const p of ["INSERT", "UPDATE", "DELETE"]) expect(await can("his_report", t, p), `${p} ${t}`).toBe(false);
    }
  });

  it("no runtime role can create temporary objects or tables in public", async () => {
    for (const role of ["his_app", "his_report"]) {
      const { rows } = await owner.query(
        "SELECT has_database_privilege($1, current_database(), 'TEMP') AS temp, has_schema_privilege($1, 'public', 'CREATE') AS create",
        [role],
      );
      expect(rows[0], role).toEqual({ temp: false, create: false });
    }
  });
});

describe("idempotency keys", () => {
  const HASH = "a".repeat(64);
  const insertKey = (userId, { key = randomUUID(), scope = "test.scope", requestHash = HASH, status = null, resourceId = null, createdById } = {}) =>
    withTx(prisma, { userId }, (tx) =>
      createdById
        ? tx.$queryRaw`INSERT INTO idempotency_key (key, scope, request_hash, created_by_id) VALUES (${key}::uuid, ${scope}, ${requestHash}, ${createdById}::uuid) RETURNING id::text AS id, created_by_id::text AS created_by_id`
        : tx.$queryRaw`INSERT INTO idempotency_key (key, scope, request_hash, response_status, resource_id)
                       VALUES (${key}::uuid, ${scope}, ${requestHash}, ${status}::smallint, ${resourceId}::uuid) RETURNING id::text AS id`,
    );
  const setOutcome = (userId, id, status, resourceId) =>
    withTx(prisma, { userId }, (tx) =>
      tx.$executeRaw`UPDATE idempotency_key SET response_status = ${status}::smallint, resource_id = ${resourceId}::uuid WHERE id = ${id}::uuid`,
    );
  const failure = (promise) => promise.then(() => null, (e) => pgCode(e));

  it.each([
    ["an upper-case hash", { requestHash: "A".repeat(64) }],
    ["a short hash", { requestHash: "a".repeat(63) }],
    ["a hash that is not hex", { requestHash: "g".repeat(64) }],
    ["an upper-case scope", { scope: "Probe.department" }],
    ["a scope without a dot", { scope: "probe" }],
    ["a scope with a space", { scope: "probe department" }],
    ["a scope ending in a dot", { scope: "probe." }],
    ["a status without a resource", { status: 201 }],
    ["a resource without a status", { resourceId: randomUUID() }],
    ["a redirect status", { status: 302, resourceId: randomUUID() }],
    ["an error status", { status: 500, resourceId: randomUUID() }],
    ["a status below 200", { status: 199, resourceId: randomUUID() }],
  ])("CHECK refuses %s (23514)", async (_label, fields) => {
    expect(await failure(insertKey(randomUUID(), fields))).toBe("23514");
  });

  it("accepts a claim, and a claim with a success outcome", async () => {
    expect(await failure(insertKey(randomUUID()))).toBeNull();
    expect(await failure(insertKey(randomUUID(), { status: 201, resourceId: randomUUID() }))).toBeNull();
    expect(await failure(insertKey(randomUUID(), { status: 299, resourceId: randomUUID() }))).toBeNull();
  });

  it("the owner is stamped by the database; code cannot claim a key for someone else", async () => {
    const userId = randomUUID();
    const [row] = await insertKey(userId, { createdById: randomUUID() });
    expect(row.created_by_id).toBe(userId);
  });

  it("one key per user: the same key twice is 23505, another user's same key is fine", async () => {
    const key = randomUUID();
    const userId = randomUUID();
    await insertKey(userId, { key });
    expect(await failure(insertKey(userId, { key }))).toBe("23505");
    expect(await failure(insertKey(randomUUID(), { key }))).toBeNull();
  });

  it("the outcome is written once, by the user who claimed the key (HIS03)", async () => {
    const userId = randomUUID();
    const resourceId = randomUUID();
    const [{ id }] = await insertKey(userId);
    expect(await failure(setOutcome(randomUUID(), id, 201, resourceId))).toBe("HIS03"); // another user
    expect(await failure(setOutcome(userId, id, 201, resourceId))).toBeNull();
    expect(await failure(setOutcome(userId, id, 201, resourceId))).toBeNull(); // the same values again
    expect(await failure(setOutcome(userId, id, 201, randomUUID()))).toBe("HIS03");
    expect(await failure(setOutcome(userId, id, 200, resourceId))).toBe("HIS03");
    expect(await failure(setOutcome(userId, id, null, null))).toBe("HIS03");
    const { rows } = await owner.query("SELECT response_status, resource_id FROM idempotency_key WHERE id = $1", [id]);
    expect(rows).toEqual([{ response_status: 201, resource_id: resourceId }]);
  });

  it("the app may update only the outcome columns, and never delete", async () => {
    const userId = randomUUID();
    const [{ id }] = await insertKey(userId);
    for (const [column, value] of [
      ["key", randomUUID()],
      ["scope", "other.scope"],
      ["request_hash", "b".repeat(64)],
      ["created_by_id", randomUUID()],
      ["created_at", "2001-01-01T00:00:00Z"],
    ]) {
      const err = await withTx(prisma, { userId }, (tx) =>
        tx.$executeRawUnsafe(`UPDATE idempotency_key SET ${column} = $1 WHERE id = $2::uuid`, value, id),
      ).catch((e) => e);
      expect(pgCode(err), column).toBe("42501");
    }
    const col = async (column) =>
      (await owner.query("SELECT has_column_privilege('his_app', 'public.idempotency_key', $1, 'UPDATE') AS ok", [column])).rows[0].ok;
    expect(await col("response_status")).toBe(true);
    expect(await col("resource_id")).toBe(true);
    for (const c of ["id", "key", "scope", "request_hash", "created_at", "created_by_id", "updated_at", "updated_by_id"]) expect(await col(c), c).toBe(false);
    expect(pgCode(await prisma.$executeRawUnsafe("DELETE FROM idempotency_key WHERE false").catch((e) => e))).toBe("42501");
  });

  it("reports cannot read idempotency keys", async () => {
    const { rows } = await owner.query(
      "SELECT has_table_privilege('his_report', 'public.idempotency_key', 'SELECT') AS t, has_any_column_privilege('his_report', 'public.idempotency_key', 'SELECT') AS c",
    );
    expect(rows[0]).toEqual({ t: false, c: false });
  });
});

describe("his_verhoeff_valid (SQL) agrees with isVerhoeffValid (shared)", () => {
  // The SQL function carries hand-typed tables; the JS computes its tables from
  // their definitions. Every input below must get the same answer from both.
  function sample() {
    const inputs = [];
    for (let n = 0; n < 1000; n++) {
      const uhid = makeUhid(randomInt);
      inputs.push(uhid);
      for (let i = 0; i < uhid.length; i++) {
        for (let d = 0; d <= 9; d++) if (String(d) !== uhid[i]) inputs.push(uhid.slice(0, i) + d + uhid.slice(i + 1)); // every single-digit error
      }
      for (let i = 0; i < uhid.length - 1; i++) {
        if (uhid[i] !== uhid[i + 1]) inputs.push(uhid.slice(0, i) + uhid[i + 1] + uhid[i] + uhid.slice(i + 2)); // every adjacent swap
      }
    }
    for (let n = 0; n < 4000; n++) {
      // other lengths (1 to 30 digits, so the 8-step permutation cycle wraps), half with a correct check digit
      let body = "";
      const len = 1 + randomInt(29);
      while (body.length < len) body += String(randomInt(10));
      inputs.push(n % 2 ? body + verhoeffCheckDigit(body) : body);
    }
    const asDigits = (s, zero) => s.replace(/[0-9]/g, (d) => String.fromCodePoint(zero + Number(d)));
    inputs.push(
      "", "0", "5", "00", "05", "50", "236", "2363", "12345", "123451", "1428570", "48219937010", "48219937016",
      " 48219937010", "48219937010 ", "4821 9937 010", "4821-9937-010", "48219937010\n", "+48219937010", "1e10", "abc",
      asDigits("48219937010", 0x0660), // Arabic-Indic digits
      asDigits("48219937010", 0x0966), // Devanagari digits
      asDigits("48219937010", 0xff10), // full-width digits
    );
    return inputs;
  }

  it("on 1,000 random UHIDs, every single-digit error, every adjacent swap, other lengths and odd inputs", async () => {
    const inputs = sample();
    const { rows } = await owner.query(
      "SELECT array_agg(his_verhoeff_valid(x) ORDER BY i) AS answers FROM unnest($1::text[]) WITH ORDINALITY AS t(x, i)",
      [inputs],
    );
    const sql = rows[0].answers;
    expect(sql).toHaveLength(inputs.length);
    const disagree = inputs.filter((x, i) => sql[i] !== isVerhoeffValid(x));
    expect(disagree).toEqual([]);
    // The sample holds plenty of both answers, so agreement means something.
    expect(sql.filter((v) => v === true).length).toBeGreaterThan(2_500);
    expect(sql.filter((v) => v === false).length).toBeGreaterThan(100_000);
  });

  it("is false for fewer than two digits, like the JS, and NULL for NULL", async () => {
    const { rows } = await owner.query("SELECT his_verhoeff_valid('0') AS one, his_verhoeff_valid('') AS empty, his_verhoeff_valid(NULL) AS nul");
    expect(rows[0]).toEqual({ one: false, empty: false, nul: null });
    expect(isVerhoeffValid("0")).toBe(false);
  });

  it("the app can call it (CHECK constraints will), and it is immutable, strict, parallel safe and pinned to pg_catalog", async () => {
    const [{ ok }] = await prisma.$queryRaw`SELECT his_verhoeff_valid('48219937010') AS ok`;
    expect(ok).toBe(true);
    const { rows } = await owner.query("SELECT provolatile, proisstrict, proparallel, proconfig FROM pg_proc WHERE proname = 'his_verhoeff_valid'");
    expect(rows).toEqual([{ provolatile: "i", proisstrict: true, proparallel: "s", proconfig: ["search_path=pg_catalog"] }]);
  });
});

describe("his_record_access", () => {
  const newDepartment = () =>
    withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.department.create({ data: { code: code(), name: "Opened" }, select: { id: true } }));
  const access = (userId, table, rowId, requestId) =>
    withTx(prisma, { userId, requestId }, async (tx) => (await tx.$queryRaw`SELECT his_record_access(${table}, ${rowId}) AS written`)[0].written);
  const rowsFor = async (rowId) =>
    (await owner.query("SELECT id, user_id, request_id FROM audit_event WHERE row_id = $1 AND action = 'ACCESS' ORDER BY occurred_at", [rowId])).rows;

  it("writes one ACCESS row, then none for the same user within 15 minutes", async () => {
    const { id } = await newDepartment();
    const userId = randomUUID();
    expect(await access(userId, "department", id, "req-access-1")).toBe(true);
    expect(await access(userId, "department", id, "req-access-2")).toBe(false);
    const rows = await rowsFor(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: userId, request_id: "req-access-1" });
  });

  it("writes a new row once the last one is more than 15 minutes old", async () => {
    const { id } = await newDepartment();
    const userId = randomUUID();
    await access(userId, "department", id);
    await owner.query("UPDATE audit_event SET occurred_at = occurred_at - interval '16 minutes' WHERE row_id = $1 AND action = 'ACCESS'", [id]);
    expect(await access(userId, "department", id)).toBe(true);
    expect(await rowsFor(id)).toHaveLength(2);
  });

  it("another user gets their own row", async () => {
    const { id } = await newDepartment();
    const [a, b] = [randomUUID(), randomUUID()];
    expect(await access(a, "department", id)).toBe(true);
    expect(await access(b, "department", id)).toBe(true);
    expect((await rowsFor(id)).map((r) => r.user_id).sort()).toEqual([a, b].sort());
  });

  it("fails with HIS01 outside withTx", async () => {
    const { id } = await newDepartment();
    expect(pgCode(await prisma.$queryRaw`SELECT his_record_access('department', ${id})`.catch((e) => e))).toBe("HIS01");
    expect(await rowsFor(id)).toEqual([]);
  });

  it("fails with HIS02 for anything but an existing row of an audited table with a uuid id, and never echoes the arguments", async () => {
    const { id } = await newDepartment();
    const userId = randomUUID();
    // Real rows of tables that are not audited, so only the table rule can refuse them.
    const session = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.session.create({
        data: { userId: SYSTEM_USER_ID, tokenVersion: 0, idleTimeoutSec: 60, absoluteExpiresAt: new Date(Date.now() + 60000) },
        select: { id: true },
      }),
    );
    const securityEvent = await prisma.securityEvent.create({ data: { kind: "test_access_target" }, select: { id: true } });
    const { rows: audit } = await owner.query("SELECT id::text FROM audit_event WHERE row_id = $1 AND action = 'INSERT'", [id]);
    const cases = [
      ["nope", id],
      ["Department", id],
      ['"department"', id],
      ["department; DROP TABLE department", id],
      ["public.department", id],
      ["session", session.id], // stamped, not audited
      ["security_event", securityEvent.id], // a log, no triggers
      ["audit_event", audit[0].id], // the audit log itself
      ["role_permission", id], // audited, but keyed by two columns
      [null, id],
      ["department", id.toUpperCase()],
      ["department", `{${id}}`],
      ["department", "Ramesh-9876543210"],
      ["department", null],
      ["department", randomUUID()], // no such row
    ];
    for (const [table, rowId] of cases) {
      const err = await access(userId, table, rowId).then(() => null, (e) => e);
      expect(pgCode(err), `${table} ${rowId}`).toBe("HIS02");
      expect(err.message).not.toMatch(/Ramesh|9876543210|DROP/);
    }
    expect(await rowsFor(id)).toEqual([]);
  });

  it("is SECURITY DEFINER with search_path pg_catalog, public, pg_temp; only the app may call it", async () => {
    const { rows } = await owner.query("SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'his_record_access'");
    expect(rows).toEqual([{ prosecdef: true, proconfig: ["search_path=pg_catalog, public, pg_temp"] }]);
    const can = async (role) =>
      (await owner.query("SELECT has_function_privilege($1, 'his_record_access(text, text)', 'EXECUTE') AS ok", [role])).rows[0].ok;
    expect(await can("his_app")).toBe(true);
    expect(await can("his_report")).toBe(false);
    const { rows: pub } = await owner.query(
      "SELECT count(*)::int AS n FROM pg_proc p, aclexplode(p.proacl) a WHERE p.proname = 'his_record_access' AND a.grantee = 0",
    );
    expect(pub[0].n).toBe(0);
  });

  it("the app still cannot read or write audit_event itself", async () => {
    const { rows } = await owner.query(
      "SELECT has_table_privilege('his_app', 'public.audit_event', 'SELECT') AS s, has_table_privilege('his_app', 'public.audit_event', 'INSERT') AS i",
    );
    expect(rows[0]).toEqual({ s: false, i: false });
    expect(pgCode(await prisma.$queryRawUnsafe("SELECT 1 FROM audit_event WHERE action = 'ACCESS' LIMIT 1").catch((e) => e))).toBe("42501");
  });
});

describe("logins, grants and two-step login: privileges", () => {
  const colPriv = async (role, table, column, privilege) =>
    (await owner.query("SELECT has_column_privilege($1, $2, $3, $4) AS ok", [role, `public.${table}`, column, privilege])).rows[0].ok;
  const tablePriv = async (role, table, privilege) =>
    (await owner.query("SELECT has_table_privilege($1, $2, $3) AS ok", [role, `public.${table}`, privilege])).rows[0].ok;
  /** The columns `role` holds `privilege` on, table grant or column grant alike. */
  const granted = async (role, table, privilege) => {
    const { rows } = await owner.query(
      "SELECT a.attname FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attname",
      [`public.${table}`],
    );
    const out = [];
    for (const { attname } of rows) if (await colPriv(role, table, attname, privilege)) out.push(attname);
    return out;
  };
  const attempt = (sql) => prisma.$executeRawUnsafe(sql).then(() => null, (e) => pgCode(e));

  it.each(Object.entries(ACCESS_APP_UPDATE))("the app may UPDATE exactly these columns of %s", async (table, columns) => {
    expect(await granted("his_app", table, "UPDATE")).toEqual(columns);
  });

  it.each([
    ["app_user", ["username", "display_name", "staff_id", "kind", "id", "created_at", "updated_by_id"]],
    ["user_role", ["user_id", "role_id", "unit_id", "expires_at", "id", "created_at"]],
    ["user_mfa", ["user_id", "created_at"]],
    ["user_recovery_code", ["user_id", "code_hash", "id"]],
    ["login_challenge", ["token_hash", "user_id", "ip", "expires_at", "id"]],
    ["designation_role", ["designation_id", "role_id"]],
  ])("as his_app, UPDATE %s of any other column is 42501", async (table, columns) => {
    for (const c of columns) expect(await attempt(`UPDATE ${table} SET ${c} = ${c} WHERE false`), `${table}.${c}`).toBe("42501");
  });

  it("as his_app, UPDATE of the granted columns is allowed (the control for the 42501s above)", async () => {
    expect(await attempt("UPDATE app_user SET status = status, password_hash = password_hash, token_version = token_version WHERE false")).toBeNull();
    expect(await attempt("UPDATE user_role SET revoked_at = revoked_at WHERE false")).toBeNull();
    expect(await attempt("UPDATE user_mfa SET secret_enc = secret_enc, last_step = last_step WHERE false")).toBeNull();
    expect(await attempt("UPDATE user_recovery_code SET used_at = used_at WHERE false")).toBeNull();
    expect(await attempt("UPDATE login_challenge SET attempts = attempts, consumed_at = consumed_at WHERE false")).toBeNull();
  });

  it.each(Object.keys(ACCESS_APP_UPDATE))("the app can read and insert %s, and lock its rows, but never delete", async (table) => {
    expect(await tablePriv("his_app", table, "SELECT"), table).toBe(true);
    expect(await tablePriv("his_app", table, "INSERT"), table).toBe(true);
    expect(await tablePriv("his_app", table, "DELETE"), table).toBe(false);
    expect(await attempt(`DELETE FROM ${table} WHERE false`)).toBe("42501");
    if (ACCESS_APP_UPDATE[table].length > 0) {
      expect(await prisma.$queryRawUnsafe(`SELECT 1 FROM ${table} WHERE false FOR UPDATE`).then(() => null, (e) => pgCode(e)), table).toBeNull();
    }
  });

  it("reports read the suggestion map, and write none of these tables", async () => {
    expect(await tablePriv("his_report", "designation_role", "SELECT")).toBe(true);
    for (const table of Object.keys(ACCESS_APP_UPDATE)) {
      for (const p of ["INSERT", "UPDATE"]) expect(await granted("his_report", table, p), `${p} ${table}`).toEqual([]);
      expect(await tablePriv("his_report", table, "DELETE"), `DELETE ${table}`).toBe(false);
    }
  });

  it("reports never read when a session last proved who it is", async () => {
    expect(await colPriv("his_report", "session", "reauth_at", "SELECT")).toBe(false);
  });
});

describe("patient tables: privileges", () => {
  const colPriv = async (role, table, column, privilege) =>
    (await owner.query("SELECT has_column_privilege($1, $2, $3, $4) AS ok", [role, `public.${table}`, column, privilege])).rows[0].ok;
  const columnsOf = async (table) =>
    (
      await owner.query(
        `SELECT a.attname FROM pg_attribute a
          WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attname`,
        [`public.${table}`],
      )
    ).rows.map((r) => r.attname);
  /** The columns `role` holds `privilege` on, table grant or column grant alike. */
  const granted = async (role, table, privilege) => {
    const out = [];
    for (const c of await columnsOf(table)) if (await colPriv(role, table, c, privilege)) out.push(c);
    return out;
  };
  const attempt = (sql) => prisma.$executeRawUnsafe(sql).then(() => null, (e) => pgCode(e));

  // Only the demographic fields and the version can be changed by the app; status and merged_into_id only inside an approved merge or reversal (slice 15: HIS22).
  const PATIENT_APP_UPDATE = [
    "address_line", "birth_date", "birth_date_estimated", "city_or_village", "deceased_at", "deceased_source", "deceased_source_id", "email", "full_name", "is_unknown", "merged_into_id",
    "mobile", "pin_code", "relative_name", "relative_phone", "relative_relation", "sex", "status", "version", // slice 25: the deceased columns are set only by a death (patient_deceased_guard)
  ];
  // Reports count and time registrations; they never see who the patient is.
  const PATIENT_REPORT_SELECT = ["birth_date_estimated", "created_at", "created_by_id", "id", "merged_into_id", "sex", "status"];
  const DECISION_REPORT_SELECT = [
    "band", "candidate_id", "clerk_reason", "created_at", "created_by_id", "id", "patient_id", "reasons", "score", "scorer_version",
  ];

  it("the app may UPDATE exactly the demographic columns of patient", async () => {
    expect(await granted("his_app", "patient", "UPDATE")).toEqual(PATIENT_APP_UPDATE);
  });

  it.each(["uhid", "name_key", "created_by_id", "created_at", "updated_at", "updated_by_id", "id"])(
    "as his_app, UPDATE patient SET %s is 42501",
    async (column) => {
      expect(await attempt(`UPDATE patient SET ${column} = ${column} WHERE false`)).toBe("42501");
    },
  );

  it("as his_app, UPDATE patient SET full_name, mobile, version is allowed (the control for the 42501s above)", async () => {
    expect(await attempt("UPDATE patient SET full_name = full_name, mobile = mobile, version = version WHERE false")).toBeNull();
  });

  it("patient_identifier may be updated by the app only in patient_id (an approved merge or reversal moves it: HIS22)", async () => {
    expect(await granted("his_app", "patient_identifier", "UPDATE")).toEqual(["patient_id"]);
    expect(await attempt("UPDATE patient_identifier SET created_at = created_at WHERE false")).toBe("42501");
  });

  it.each(["patient_duplicate_decision", "patient_revision"])("%s is insert-only for the app", async (table) => {
    expect(await granted("his_app", table, "UPDATE")).toEqual([]);
    expect(await attempt(`UPDATE ${table} SET id = id WHERE false`)).toBe("42501");
    expect(await attempt(`UPDATE ${table} SET created_at = created_at WHERE false`)).toBe("42501");
    expect((await granted("his_app", table, "INSERT")).length).toBeGreaterThan(0);
  });

  it.each(Object.keys(PATIENT_TABLES))("the app can read and insert %s but never delete from it", async (table) => {
    const { rows } = await owner.query(
      `SELECT has_table_privilege('his_app', $1, 'SELECT') AS s, has_table_privilege('his_app', $1, 'INSERT') AS i,
              has_table_privilege('his_app', $1, 'DELETE') AS d, has_table_privilege('his_app', $1, 'TRUNCATE') AS t`,
      [`public.${table}`],
    );
    expect(rows[0]).toEqual({ s: true, i: true, d: false, t: false });
    expect(await attempt(`DELETE FROM ${table} WHERE false`)).toBe("42501");
  });

  it("reports read patient.sex and the counting columns, never identity", async () => {
    expect(await granted("his_report", "patient", "SELECT")).toEqual(PATIENT_REPORT_SELECT);
    expect(await colPriv("his_report", "patient", "sex", "SELECT")).toBe(true);
    for (const c of ["full_name", "mobile", "birth_date", "uhid", "name_key", "relative_name", "address_line", "pin_code"]) {
      expect(await colPriv("his_report", "patient", c, "SELECT"), c).toBe(false);
    }
  });

  it("reports read duplicate decisions without the clerk's note", async () => {
    expect(await granted("his_report", "patient_duplicate_decision", "SELECT")).toEqual(DECISION_REPORT_SELECT);
    expect(await colPriv("his_report", "patient_duplicate_decision", "note", "SELECT")).toBe(false);
  });

  it.each(["patient_identifier", "patient_revision", "idempotency_key"])("reports cannot read any column of %s", async (table) => {
    const { rows } = await owner.query(
      "SELECT has_table_privilege('his_report', $1, 'SELECT') AS t, has_any_column_privilege('his_report', $1, 'SELECT') AS c",
      [`public.${table}`],
    );
    expect(rows[0]).toEqual({ t: false, c: false });
  });

  it("reports cannot write any patient table", async () => {
    for (const table of Object.keys(PATIENT_TABLES)) {
      for (const p of ["INSERT", "UPDATE"]) expect(await granted("his_report", table, p), `${p} ${table}`).toEqual([]);
      const { rows } = await owner.query("SELECT has_table_privilege('his_report', $1, 'DELETE') AS d", [`public.${table}`]);
      expect(rows[0].d, `DELETE ${table}`).toBe(false);
    }
  });
});

describe("approval_request: privileges", () => {
  const colPriv = async (role, column, privilege) =>
    (await owner.query("SELECT has_column_privilege($1, 'public.approval_request', $2, $3) AS ok", [role, column, privilege])).rows[0].ok;
  /** The columns `role` holds `privilege` on, table grant or column grant alike. */
  const granted = async (role, privilege) => {
    const { rows } = await owner.query(
      "SELECT a.attname FROM pg_attribute a WHERE a.attrelid = 'public.approval_request'::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attname",
    );
    const out = [];
    for (const { attname } of rows) if (await colPriv(role, attname, privilege)) out.push(attname);
    return out;
  };
  const table = async (role, privilege) =>
    (await owner.query("SELECT has_table_privilege($1, 'public.approval_request', $2) AS ok", [role, privilege])).rows[0].ok;

  it("the app reads and inserts requests, decides through status and the note only, and never deletes", async () => {
    expect(await table("his_app", "SELECT")).toBe(true);
    expect(await table("his_app", "INSERT")).toBe(true);
    expect(await granted("his_app", "UPDATE")).toEqual(["decision_note", "status"]);
    expect(await table("his_app", "DELETE")).toBe(false);
  });

  it("reports read turnaround and volumes: never the summary, the hash or the note, and write nothing", async () => {
    expect(await granted("his_report", "SELECT")).toEqual([
      "created_at", "created_by_id", "decided_at", "decided_by_id", "id", "kind", "status", "subject_id",
    ]);
    for (const p of ["INSERT", "UPDATE"]) expect(await granted("his_report", p), p).toEqual([]);
    expect(await table("his_report", "DELETE")).toBe(false);
  });

  it("is audited in full", async () => {
    const { rows } = await owner.query("SELECT obj_description('public.approval_request'::regclass, 'pg_class') AS note");
    expect(rows[0].note).toBe("audit: full");
  });
});

describe("professional_registration and role.required_profession: privileges", () => {
  const colPriv = async (role, table, column, privilege) =>
    (await owner.query("SELECT has_column_privilege($1, $2, $3, $4) AS ok", [role, `public.${table}`, column, privilege])).rows[0].ok;
  const tablePriv = async (role, table, privilege) =>
    (await owner.query("SELECT has_table_privilege($1, $2, $3) AS ok", [role, `public.${table}`, privilege])).rows[0].ok;
  /** The columns `role` holds `privilege` on, table grant or column grant alike. */
  const granted = async (role, table, privilege) => {
    const { rows } = await owner.query(
      "SELECT a.attname FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attname",
      [`public.${table}`],
    );
    const out = [];
    for (const { attname } of rows) if (await colPriv(role, table, attname, privilege)) out.push(attname);
    return out;
  };
  const attempt = (sql) => prisma.$executeRawUnsafe(sql).then(() => null, (e) => pgCode(e));

  it("the app reads and inserts registrations, and updates only the verification and revocation columns", async () => {
    expect(await tablePriv("his_app", "professional_registration", "SELECT")).toBe(true);
    expect(await tablePriv("his_app", "professional_registration", "INSERT")).toBe(true);
    expect(await granted("his_app", "professional_registration", "UPDATE")).toEqual([
      "revoke_note", "revoke_reason", "revoked_at", "revoked_by_id", "verified_at", "verified_by_id",
    ]);
    for (const c of ["staff_id", "profession", "council", "registration_no", "registered_on", "valid_until", "id", "created_by_id", "created_at"]) {
      expect(await attempt(`UPDATE professional_registration SET ${c} = ${c} WHERE false`), c).toBe("42501");
    }
    expect(await attempt("UPDATE professional_registration SET verified_at = verified_at, revoked_at = revoked_at WHERE false")).toBeNull();
    expect(await prisma.$queryRawUnsafe("SELECT 1 FROM professional_registration WHERE false FOR UPDATE").then(() => null, (e) => pgCode(e))).toBeNull();
  });

  it("nothing is deleted: the app has no DELETE or TRUNCATE", async () => {
    expect(await tablePriv("his_app", "professional_registration", "DELETE")).toBe(false);
    expect(await attempt("DELETE FROM professional_registration WHERE false")).toBe("42501");
    expect(await attempt("TRUNCATE professional_registration")).toBe("42501");
  });

  it("reports read every column (no patient data) and write nothing", async () => {
    expect(await tablePriv("his_report", "professional_registration", "SELECT")).toBe(true);
    for (const p of ["INSERT", "UPDATE"]) expect(await granted("his_report", "professional_registration", p), p).toEqual([]);
    expect(await tablePriv("his_report", "professional_registration", "DELETE")).toBe(false);
    expect(await colPriv("his_report", "role", "required_profession", "SELECT")).toBe(true);
  });

  it("the two rule functions are stable, pinned to pg_catalog, and callable by the app only", async () => {
    const { rows } = await owner.query(
      `SELECT p.proname::text AS fn, p.provolatile, p.proconfig, p.prosecdef,
              EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS public_execute,
              has_function_privilege('his_app', p.oid, 'EXECUTE') AS app_execute,
              has_function_privilege('his_report', p.oid, 'EXECUTE') AS report_execute
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('his_staff_has_current_registration', 'his_user_may_hold_role') ORDER BY 1`,
    );
    expect(rows).toEqual(
      ["his_staff_has_current_registration", "his_user_may_hold_role"].map((fn) => ({
        fn,
        provolatile: "s",
        proconfig: ["search_path=pg_catalog"],
        prosecdef: false,
        public_execute: false,
        app_execute: true,
        report_execute: false,
      })),
    );
  });
});
