import { describe, expect, it } from "vitest";
import { PROBLEM, REFRESHABLE, RETRYABLE } from "./problems.js";

describe("problem codes", () => {
  it("are unique lower-case snake_case strings", () => {
    const values = Object.values(PROBLEM);
    for (const v of values) expect(v).toMatch(/^[a-z]+(_[a-z]+)*$/);
    expect(new Set(values).size).toBe(values.length);
  });

  it("include the patient-registration codes, none of them retryable or refreshable", () => {
    const added = {
      DUPLICATE_REVIEW_REQUIRED: "duplicate_review_required",
      IDENTIFIER_IN_USE: "identifier_in_use",
      IDEMPOTENCY_KEY_REQUIRED: "idempotency_key_required",
      IDEMPOTENCY_KEY_REUSED: "idempotency_key_reused",
      RATE_LIMITED: "rate_limited",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("include the professional-registration codes, none of them retryable or refreshable", () => {
    const added = { REGISTRATION_REQUIRED: "registration_required", REGISTRATION_EXPIRED: "registration_expired" };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("include the billing and approval codes, none of them retryable or refreshable", () => {
    const added = {
      TARIFF_LINES_INVALID: "tariff_lines_invalid",
      EFFECTIVE_DATE_PASSED: "effective_date_passed",
      TARIFF_CHANGE_STALE: "tariff_change_stale",
      TARIFF_OVERLAP: "tariff_overlap",
      APPROVAL_ALREADY_DECIDED: "approval_already_decided",
      APPROVAL_OWN_REQUEST: "approval_own_request",
      APPROVAL_PAYLOAD_CHANGED: "approval_payload_changed",
      CATALOGUE_LINES_INVALID: "catalogue_lines_invalid",
      CATALOGUE_CHANGE_STALE: "catalogue_change_stale",
      DOCTOR_NOT_ELIGIBLE: "doctor_not_eligible",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("include the login, role and two-step login codes, none of them retryable or refreshable", () => {
    const added = {
      REAUTH_REQUIRED: "reauth_required",
      MFA_ENROLMENT_REQUIRED: "mfa_enrolment_required",
      MFA_CODE_INVALID: "mfa_code_invalid",
      LOGIN_CHALLENGE_EXPIRED: "login_challenge_expired",
      SELF_CHANGE_FORBIDDEN: "self_change_forbidden",
      LAST_ADMIN: "last_admin",
      STAFF_HAS_LOGIN: "staff_has_login",
      STAFF_NOT_ACTIVE: "staff_not_active",
      GRANT_EXISTS: "grant_exists",
      SEPARATION_OF_DUTIES: "separation_of_duties",
      NOT_A_STAFF_LOGIN: "not_a_staff_login",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
    // Duplicates (a username or an employee number taken) use the existing code.
    expect(PROBLEM.DUPLICATE).toBe("duplicate");
  });

  it("include the OPD visit, payment and cashier session codes, none of them retryable or refreshable", () => {
    const added = {
      VISIT_EXISTS: "visit_exists",
      NO_OPEN_SESSION: "no_open_session",
      SESSION_OPEN: "session_open",
      SESSION_STALE: "session_stale",
      AMOUNT_CHANGED: "amount_changed",
      ALREADY_PAID: "already_paid",
      VISIT_DAY_ENDED: "visit_day_ended",
      INVALID_STATE: "invalid_state",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("include the department change codes, none of them retryable or refreshable", () => {
    const added = { DEPARTMENT_LINES_INVALID: "department_lines_invalid", DEPARTMENT_CHANGE_STALE: "department_change_stale" };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("holds the masters problem codes (slice 13), none retryable or refreshable", () => {
    const codes = { MASTER_CHANGED: "master_changed", SERVICE_NOT_SET_UP: "service_not_set_up", DEFINITION_EXISTS: "definition_exists", CODE_IN_USE: "code_in_use", GENERIC_HAS_ACTIVE_ITEMS: "generic_has_active_items", VENDOR_INACTIVE: "vendor_inactive", ITEM_INACTIVE: "item_inactive" };
    for (const [name, code] of Object.entries(codes)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("cannot be changed at run time", () => {
    expect(Object.isFrozen(PROBLEM)).toBe(true);
    expect(Object.isFrozen(RETRYABLE)).toBe(true);
  });

  it("holds the laboratory problem codes (slice 11)", () => {
    const codes = { NOT_PAID: "not_paid", ID_NOT_CHECKED: "id_not_checked", NOT_COLLECTABLE: "not_collectable", SAMPLE_NOT_FOUND: "sample_not_found", ALREADY_RECEIVED: "already_received", SAMPLE_NOT_RECEIVED: "sample_not_received", SAME_PERSON: "same_person", ALREADY_RELEASED: "already_released", NOT_VERIFIED: "not_verified", RESULT_INCOMPLETE: "result_incomplete", RESULT_INVALID: "result_invalid", RESULT_FROZEN: "result_frozen", CRITICAL_NEEDS_RECIPIENT: "critical_needs_recipient", CRITICAL_CLOSED: "critical_closed", NOT_ORDERING_DOCTOR: "not_ordering_doctor" };
    for (const [name, code] of Object.entries(codes)) expect(PROBLEM[name]).toBe(code);
  });
});

describe("emergency problem codes (slice 14)", () => {
  it("are held, none retryable or refreshable", () => {
    const codes = { ED_CASE_OPEN_EXISTS: "ed_case_open_exists", ED_CASE_CLOSED: "ed_case_closed", ED_NOT_TAKEN: "ed_not_taken", ED_NOTE_NOT_SIGNED: "ed_note_not_signed", ED_DISPOSITION_EXISTS: "ed_disposition_exists", ED_NO_DISPOSITION: "ed_no_disposition", ED_LINE_NOT_SIGNED: "ed_line_not_signed", MLC_NOT_OPEN_FOR_YOU: "mlc_not_open_for_you", PATIENT_NOT_UNKNOWN: "patient_not_unknown" };
    for (const [name, code] of Object.entries(codes)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("patient merge problem codes (slice 15)", () => {
  it("are held, none retryable or refreshable", () => {
    const codes = { PATIENT_MERGED: "patient_merged", MERGE_BLOCKED: "merge_blocked", MERGE_STALE: "merge_stale", MERGE_PENDING_EXISTS: "merge_pending_exists", MERGE_SAME_RECORD: "merge_same_record", MERGE_SURVIVOR_UNKNOWN: "merge_survivor_unknown", MERGE_ALREADY_REVERSED: "merge_already_reversed", MERGE_WARNINGS_NOT_ACKNOWLEDGED: "merge_warnings_not_acknowledged" };
    for (const [name, code] of Object.entries(codes)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("admission, bed and deposit problem codes (slice 16)", () => {
  it("are present, none retryable or refreshable", () => {
    const codes = {
      ADMISSION_NOT_STARTABLE: "admission_not_startable",
      ADMISSION_LIVE_EXISTS: "admission_live_exists",
      ADMISSION_STATE_CHANGED: "admission_state_changed",
      BED_NOT_AVAILABLE: "bed_not_available",
      BED_CLASS_REASON_REQUIRED: "bed_class_reason_required",
      CONSENT_REQUIRED: "consent_required",
      CONSENT_EXISTS: "consent_exists",
      DEPOSIT_SHORT: "deposit_short",
      DEPOSIT_NOT_ALLOWED: "deposit_not_allowed",
      WAIVER_NOT_ALLOWED: "waiver_not_allowed",
      RESERVATION_NOT_LIVE: "reservation_not_live",
      TRANSFER_LIVE_EXISTS: "transfer_live_exists",
      TRANSFER_STATE_CHANGED: "transfer_state_changed",
      BED_TRANSITION_REFUSED: "bed_transition_refused",
      WRISTBAND_CHECK_REQUIRED: "wristband_check_required",
      REPRINT_REASON_REQUIRED: "reprint_reason_required",
    };
    for (const [name, code] of Object.entries(codes)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("census and bed setup problem codes (slice 17)", () => {
  it("are present, none retryable or refreshable", () => {
    const codes = {
      CENSUS_RUNNING: "census_running",
      CENSUS_DATE_NOT_ALLOWED: "census_date_not_allowed",
      BED_NOT_VACANT_FOR_SETUP: "bed_not_vacant_for_setup",
      BED_CODE_TAKEN: "bed_code_taken",
      UNIT_CODE_TAKEN: "unit_code_taken",
      SETUP_PROPOSAL_PENDING: "setup_proposal_pending",
      LOW_BALANCE_NOT_BELOW_MINIMUM: "low_balance_not_below_minimum",
      SERVICE_NOT_ACCOMMODATION: "service_not_accommodation",
    };
    for (const [name, code] of Object.entries(codes)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });

  it("include the handover and diet codes (slice 21), none of them retryable or refreshable", () => {
    const added = {
      HANDOVER_INCOMPLETE: "handover_incomplete",
      HANDOVER_TOO_EARLY: "handover_too_early",
      HANDOVER_NOT_SUBMITTED: "handover_not_submitted",
      HANDOVER_ALREADY_CLOSED: "handover_already_closed",
      HANDOVER_NOT_EDITABLE: "handover_not_editable",
      ADDENDUM_WINDOW_PASSED: "addendum_window_passed",
      NOTE_VERSION_STALE: "note_version_stale",
      SAME_NURSE: "same_nurse",
      DIET_ORDER_CHANGED: "diet_order_changed",
      NOT_IN_WARD: "not_in_ward",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("OT problem codes (slice 22)", () => {
  it("are present, none retryable or refreshable", () => {
    const codes = {
      THEATRE_SLOT_TAKEN: "theatre_slot_taken",
      BOOKING_NOT_CONFIRMED: "booking_not_confirmed",
      BOOKING_STATE_CHANGED: "booking_state_changed",
      CHECKIN_TOO_EARLY: "checkin_too_early",
      PAC_NOT_VALID: "pac_not_valid",
      CHECKLIST_INCOMPLETE: "checklist_incomplete",
      CHECKLIST_PHASE_OUT_OF_ORDER: "checklist_phase_out_of_order",
      CHECKLIST_PHASE_DONE: "checklist_phase_done",
      CASE_CANNOT_CLOSE: "case_cannot_close",
      CASE_NOT_IN_PROGRESS: "case_not_in_progress",
      RECORD_SIGNED: "record_signed",
      ITEM_NOT_IN_OT_STORE: "item_not_in_ot_store",
      SERIAL_REQUIRED: "serial_required",
      SERIAL_ALREADY_USED: "serial_already_used",
      ITEM_NOT_A_DRUG: "item_not_a_drug",
    };
    for (const [name, code] of Object.entries(codes)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("planned discharge codes (slice 24)", () => {
  it("are present, not retryable and not refreshable", () => {
    const added = {
      FINAL_BILL_BLOCKED: "final_bill_blocked",
      GATE_PASS_BLOCKED: "gate_pass_blocked",
      BILL_NOT_CURRENT: "bill_not_current",
      DISCHARGE_NOT_ADVISED: "discharge_not_advised",
      ADVICE_ALREADY_LIVE: "advice_already_live",
      GATE_PASS_EXISTS: "gate_pass_exists",
      SUMMARY_NOT_SIGNABLE: "summary_not_signable",
      SUMMARY_SIGNER_ONLY: "summary_signer_only",
      SUMMARY_NOT_SIGNED: "summary_not_signed",
      SUMMARY_DRAFT_OPEN: "summary_draft_open",
      CLEARANCE_BLOCKED: "clearance_blocked",
      CLEARANCE_EXISTS: "clearance_exists",
      FINAL_BILL_EXISTS: "final_bill_exists",
      SETTLEMENT_NOT_ALLOWED: "settlement_not_allowed",
      SETTLEMENT_EXCEEDS_DUE: "settlement_exceeds_due",
      NO_CREDIT_TO_REFUND: "no_credit_to_refund",
      DISCHARGE_CREDIT_EXISTS: "discharge_credit_exists",
      NOTHING_DUE: "nothing_due",
      GATE_PASS_MISMATCH: "gate_pass_mismatch",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("the other ways a stay ends and their reviews (slice 25)", () => {
  it("are present, not retryable and not refreshable", () => {
    const added = {
      PATIENT_DECEASED: "patient_deceased",
      END_RECORD_EXISTS: "end_record_exists",
      END_RECORD_STATE_CHANGED: "end_record_state_changed",
      REFERRAL_SUMMARY_UNSIGNED: "referral_summary_unsigned",
      BODY_RELEASE_MLC: "body_release_mlc",
      CERTIFICATE_NOT_SIGNED: "certificate_not_signed",
      STAY_END_TIME_INVALID: "stay_end_time_invalid",
      WITNESS_SAME_AS_RECORDER: "witness_same_as_recorder",
      LAMA_RELATIVE_REQUIRED: "lama_relative_required",
      DEATH_VOID_TOO_LATE: "death_void_too_late",
      DEATH_VOID_PENDING: "death_void_pending",
      REGISTRAR_REPORT_EXISTS: "registrar_report_exists",
      REVIEW_NOT_CLOSABLE: "review_not_closable",
      REVIEW_CLOSED: "review_closed",
      REVIEW_ACTION_DONE: "review_action_done",
      REFUND_PAYEE_REQUIRED: "refund_payee_required",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
    expect(new Set(Object.values(PROBLEM)).size).toBe(Object.values(PROBLEM).length);
  });

  it("holds the medical records codes of slice 26", () => {
    const added = {
      RECORD_CLOSED: "record_closed",
      RECORD_INCOMPLETE: "record_incomplete",
      CODING_INVALID: "coding_invalid",
      RECORD_REOPEN_PENDING: "record_reopen_pending",
      RECORD_NOT_CLOSED: "record_not_closed",
      ACCEPT_NOT_NEEDED: "accept_not_needed",
      RELEASE_BASIS_MISSING: "release_basis_missing",
      RELEASE_NEEDS_MS: "release_needs_ms",
      RELEASE_STATE_CHANGED: "release_state_changed",
      RELEASE_NOT_RELEASED: "release_not_released",
      RELEASE_ID_MISMATCH: "release_id_mismatch",
      RETENTION_PROPOSAL_PENDING: "retention_proposal_pending",
      RETENTION_RULE_EXISTS: "retention_rule_exists",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
    expect(new Set(Object.values(PROBLEM)).size).toBe(Object.values(PROBLEM).length);
  });

  it("include the billing control codes (slice 28), none of them retryable or refreshable", () => {
    const added = {
      ABOVE_APPROVAL_LIMIT: "above_approval_limit",
      CONCESSION_NOT_ALLOWED: "concession_not_allowed",
      CONCESSION_PENDING: "concession_pending",
      APPROVAL_LIMIT_CHANGE_PENDING: "approval_limit_change_pending",
      APPROVAL_LIMIT_UNCHANGED: "approval_limit_unchanged",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});

describe("incident and alert codes (slice 34)", () => {
  it("are snake_case, unique, and none retryable or refreshable", () => {
    const codes = ["incident_not_open", "incident_wrong_state", "own_incident", "investigator_not_allowed", "action_owner_not_allowed", "actions_open", "action_not_open", "not_action_owner", "incident_time_not_allowed", "incident_due_not_allowed", "alert_not_open", "not_alert_recipient", "setting_invalid"];
    for (const c of codes) {
      expect(Object.values(PROBLEM)).toContain(c);
      expect(RETRYABLE).not.toContain(c);
      expect(REFRESHABLE).not.toContain(c);
    }
    expect(PROBLEM.OWN_INCIDENT).toBe("own_incident");
  });

  it("include the monthly MIS codes, none of them retryable or refreshable", () => {
    const added = {
      KPI_UNKNOWN: "kpi_unknown",
      KPI_PROPOSAL_PENDING: "kpi_proposal_pending",
      KPI_DEFINITION_UNCHANGED: "kpi_definition_unchanged",
      KPI_TARGET_OUT_OF_RANGE: "kpi_target_out_of_range",
      MONTHLY_AUDIENCE_MONTH_NOT_ALLOWED: "monthly_audience_month_not_allowed",
      MONTHLY_PACK_SHADOW: "monthly_pack_shadow",
      MONTHLY_PACK_RELEASED: "monthly_pack_released",
      SCORECARD_QUERY_CLOSED: "scorecard_query_closed",
      SCORECARD_QUERY_LIMIT: "scorecard_query_limit",
      SCORECARD_QUERY_ANSWERED: "scorecard_query_answered",
    };
    for (const [name, code] of Object.entries(added)) {
      expect(PROBLEM[name]).toBe(code);
      expect(RETRYABLE).not.toContain(code);
      expect(REFRESHABLE).not.toContain(code);
    }
  });
});
