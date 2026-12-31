// Stable error codes carried in every RFC 9457 problem+json response. Screens
// branch on these codes, never on the human-readable title.
export const PROBLEM = Object.freeze({
  AUTH_REQUIRED: "auth_required", // no access cookie: try a refresh, then log in
  TOKEN_EXPIRED: "token_expired", // access token expired: refresh once and retry
  INVALID_TOKEN: "invalid_token",
  SESSION_ENDED: "session_ended", // revoked, idle, expired or access ended: log in again
  SESSION_COMPROMISED: "session_compromised",
  INVALID_CREDENTIALS: "invalid_credentials",
  ACCOUNT_UNAVAILABLE: "account_unavailable",
  LOGIN_LOCKED: "login_locked",
  PASSWORD_CHANGE_REQUIRED: "password_change_required",
  CSRF_FAILED: "csrf_failed",
  ORIGIN_REJECTED: "origin_rejected",
  VALIDATION_FAILED: "validation_failed",
  BAD_REQUEST: "bad_request", // unreadable body, bad URL encoding, wrong content type
  PAYLOAD_TOO_LARGE: "payload_too_large",
  DUPLICATE: "duplicate", // a record with the same unique value exists
  RULE_VIOLATED: "rule_violated", // a database rule refused the change (CHECK, exclusion)
  TRY_AGAIN: "try_again", // a busy-database conflict that did not clear after retries
  SERVICE_UNAVAILABLE: "service_unavailable", // database unreachable or overloaded
  FORBIDDEN: "forbidden",
  NOT_FOUND: "not_found",
  CONFLICT: "conflict",
  INTERNAL: "internal",
  // Patients and creating requests (409/400/422/429; none is retryable as is).
  DUPLICATE_REVIEW_REQUIRED: "duplicate_review_required", // 409 { candidates }: review them, then resubmit with the same key
  IDENTIFIER_IN_USE: "identifier_in_use", // 409 { candidates }: an active old hospital number belongs to another patient
  IDEMPOTENCY_KEY_REQUIRED: "idempotency_key_required", // 400: send an Idempotency-Key header (a UUID)
  IDEMPOTENCY_KEY_REUSED: "idempotency_key_reused", // 422 { resourceId? }: that key was already used for a different request
  RATE_LIMITED: "rate_limited", // 429 { retryAfterSec } with Retry-After: too many lookups; wait, do not repeat
  // Billing and approvals (none is retryable as is).
  TARIFF_LINES_INVALID: "tariff_lines_invalid", // 422 { errors: LineError[] }: fix the lines, then submit again
  EFFECTIVE_DATE_PASSED: "effective_date_passed", // 409 { effectiveFrom, today }: reject or withdraw; the maker proposes again
  TARIFF_CHANGE_STALE: "tariff_change_stale", // 409 { lines: [{ line, code }] }: prices moved since the proposal
  TARIFF_OVERLAP: "tariff_overlap", // 409: two prices for one key and day (the exclusion constraint)
  APPROVAL_ALREADY_DECIDED: "approval_already_decided", // 409 { status, decidedAt, decidedByYou }
  APPROVAL_OWN_REQUEST: "approval_own_request", // 403: a second person must decide
  APPROVAL_PAYLOAD_CHANGED: "approval_payload_changed", // 409: not the request on the approver's screen; reload
  CATALOGUE_LINES_INVALID: "catalogue_lines_invalid", // 422 { errors: LineError[] }
  CATALOGUE_CHANGE_STALE: "catalogue_change_stale", // 409 { lines: [{ line, code }] }: the catalogue moved since the proposal
  DEPARTMENT_LINES_INVALID: "department_lines_invalid", // 422 { errors: LineError[] }: fix the lines, then submit again
  DEPARTMENT_CHANGE_STALE: "department_change_stale", // 409 { lines: [{ line, code }] }: departments moved since the proposal; nothing applied
  DOCTOR_NOT_ELIGIBLE: "doctor_not_eligible", // 409 { lines: [{ line, employeeNo, reason }] } at approval; 409 { reason } on a new OPD visit
  // (csv_unreadable and nothing_to_change come with the CSV import in slice 2b.)
  // Logins, roles and two-step login (none is retryable as is).
  REAUTH_REQUIRED: "reauth_required", // 403: confirm the password (and code) at POST /auth/reauth, then retry once
  MFA_ENROLMENT_REQUIRED: "mfa_enrolment_required", // 403: a role you hold needs two-step login; set it up first
  MFA_CODE_INVALID: "mfa_code_invalid", // 401: wrong or reused code (or recovery code); the attempt counts
  LOGIN_CHALLENGE_EXPIRED: "login_challenge_expired", // 401: the second step timed out, was used or failed 5 times; log in again
  SELF_CHANGE_FORBIDDEN: "self_change_forbidden", // 403: nobody changes their own login or roles through the admin screens
  LAST_ADMIN: "last_admin", // 409: this would leave no active hospital-wide IT administrator
  STAFF_HAS_LOGIN: "staff_has_login", // 409: this staff member already has a login
  STAFF_NOT_ACTIVE: "staff_not_active", // 409: a login is created only for ACTIVE or NOTICE staff
  GRANT_EXISTS: "grant_exists", // 409: the user already holds this role for that unit (or hospital-wide)
  SEPARATION_OF_DUTIES: "separation_of_duties", // 409: one login may not both make staff records and hand out access (D1)
  NOT_A_STAFF_LOGIN: "not_a_staff_login", // a SYSTEM, SERVICE or DEVICE user: the admin screens never manage it
  // Professional registration (none is retryable as is).
  REGISTRATION_REQUIRED: "registration_required", // 409 { profession }: this role needs a current verified registration of that profession; HR adds it on the staff record
  REGISTRATION_EXPIRED: "registration_expired", // 409 { validUntil, today }: its last valid day has passed; reject it, and HR enters the renewed one
  // OPD visits, payments and cashier sessions (none is retryable as is).
  VISIT_EXISTS: "visit_exists", // 409 { visitId }: this patient already has a visit with this doctor today; open it
  NO_OPEN_SESSION: "no_open_session", // 409: open your cashier session first
  SESSION_OPEN: "session_open", // 409 { sessionId }: you already have an open cashier session
  SESSION_STALE: "session_stale", // 409 { sessionId, businessDate }: your open session is of an earlier day; close it and open today's
  AMOUNT_CHANGED: "amount_changed", // 409 { amountPaise }: the amount due is not the one on your screen; check it and collect again
  ALREADY_PAID: "already_paid", // 409 { receiptId }: this visit's fee is already paid
  VISIT_DAY_ENDED: "visit_day_ended", // 409 { status }: the visit's hospital day has ended: no call-in, no fee; front office closes it as not seen
  INVALID_STATE: "invalid_state", // 409 { status }: the visit (or session) is not in a state that allows this; reload
  // Vitals, allergies and the consultation note (slice 4; none is retryable as is).
  ACTIVE_ALLERGY_EXISTS: "active_allergy_exists", // 409: "No known allergies" while an ACTIVE allergy is listed; mark it entered in error first
  ALLERGIES_NOT_RECORDED: "allergies_not_recorded", // 409: nothing is recorded yet; add the allergies or record "No known allergies", then review
  ALLERGIES_CHANGED: "allergies_changed", // 409: the allergy list changed since it was read (review) or reviewed (sign); review it again
  ALLERGIES_NOT_REVIEWED: "allergies_not_reviewed", // 409: signing needs the allergy list reviewed in this visit
  NO_PRINCIPAL_DIAGNOSIS: "no_principal_diagnosis", // 409: signing needs at least one diagnosis, exactly one of them principal
  REASON_REQUIRED: "reason_required", // 409: signing an amendment needs the reason for it
  NOTE_NOT_SIGNED: "note_not_signed", // 409: finishing a visit needs a signed consultation note
  // Orders (slice 5; none is retryable as is).
  ORDER_EXISTS: "order_exists", // 409 { serviceIds }: this visit already has an uncancelled order for that test or procedure
  ORDER_PAID: "order_paid", // 409 { receiptId }: the item is paid; cancelling it needs a refund
  ITEM_CANCELLED: "item_cancelled", // 409: the item is cancelled, so nothing can be paid for it (or it is already cancelled)
  NOT_ORDERABLE: "not_orderable", // 422 { serviceIds }: not an active test or procedure
  // E-prescriptions (slice 6; none is retryable as is).
  PRESCRIPTION_CHECKS: "prescription_checks", // 409 { lines: [{ index, problems }] }: a duplicate, or an allergy match or out-of-range dose without its reason
  NOT_IN_FORMULARY: "not_in_formulary", // 422 { itemIds }: not an active formulary drug
  // OPD dispensing (slice 8; none is retryable as is).
  TOO_CLOSE_TO_EXPIRY: "too_close_to_expiry", // 422 { lines: [index] }: a batch expires within 90 days of the receipt date
  BATCH_MISMATCH: "batch_mismatch", // 409 { lines: [index] }: this batch is already in stock with another expiry date, pack size or MRP
  INSUFFICIENT_STOCK: "insufficient_stock", // 409 { prescriptionLineId, onHand }: not enough unexpired stock; lower the quantity or bounce the line
  ALREADY_DISPENSED: "already_dispensed", // 409 { dispenseId }: the prescription has an active dispense
  PAYMENT_DUE: "payment_due", // 409: the dispense is not paid yet, so it cannot be handed over
  // Visit outcome (slice 7; not retryable as is).
  OUTCOME_REQUIRED: "outcome_required", // 409: finishing a visit needs its outcome recorded (follow-up, referral, admission or none)
  // Discounts and refunds (slice 10a; none is retryable as is).
  DISCOUNT_PENDING: "discount_pending", // 409 { discountId }: a discount on this line awaits approval; wait, or the billing executive withdraws it
  DISCOUNT_TOO_LARGE: "discount_too_large", // 422 { chargeAmountPaise }: a discount is at most the line's amount
  NOT_REFUNDABLE: "not_refundable", // 409: only a paid test, or the paid fee of a visit closed as not seen, is refunded
  ALREADY_REFUNDED: "already_refunded", // 409 { refundId, status }: this line already has a refund
  // Day close and charge exceptions (slice 10b; none is retryable as is).
  DAY_CLOSED: "day_closed", // 409 { businessDate }: that business day is already closed
  DAY_NOT_CLOSABLE: "day_not_closable", // 409 { businessDate, openSessions }: the day is not before today, or a cashier session of it is still open
  NO_TARIFF: "no_tariff", // 409: no price is in force for this service yet; add the price first (a billing head approves it)
  ALREADY_PRICED: "already_priced", // 409 { chargeId }: this exception is already priced
  // Laboratory (slice 11; none is retryable as is).
  NOT_PAID: "not_paid", // 409 { orderItemIds }: an unpaid cash test cannot be collected; the patient pays first
  ID_NOT_CHECKED: "id_not_checked", // 422: the patient's name and UHID must be confirmed with the patient before collecting
  NOT_COLLECTABLE: "not_collectable", // 409 { orderItemIds }: not an uncancelled lab test of this OPD visit that is waiting for collection
  SAMPLE_NOT_FOUND: "sample_not_found", // 404: no sample has this number
  ALREADY_RECEIVED: "already_received", // 409 { sampleId }: this sample is already received (or rejected)
  SAMPLE_NOT_RECEIVED: "sample_not_received", // 409: results are entered only on a received sample
  SAME_PERSON: "same_person", // 409: the person who entered or verified a result cannot release it
  ALREADY_RELEASED: "already_released", // 409: the test is already released; a pathologist amends it instead
  NOT_VERIFIED: "not_verified", // 409: release and amend need a verified result
  RESULT_INCOMPLETE: "result_incomplete", // 409 { parameters }: every parameter needs a value before verifying
  RESULT_INVALID: "result_invalid", // 422 { parameters }: a value does not fit its parameter (a number where a number is expected)
  RESULT_FROZEN: "result_frozen", // 409: the result is verified and can no longer be edited
  CRITICAL_NEEDS_RECIPIENT: "critical_needs_recipient", // 409: a critical value is closed only with a named recipient
  CRITICAL_CLOSED: "critical_closed", // 409: this critical value is already closed
  NOT_ORDERING_DOCTOR: "not_ordering_doctor", // 403: only the doctor who ordered the test acknowledges its critical value
  // Radiology (slice 12; none is retryable as is). not_paid and id_not_checked above are reused.
  SLOT_TAKEN: "slot_taken", // 409: the machine is booked or down at that time (the exclusion constraint)
  OUTSIDE_HOURS: "outside_hours", // 422 { reason }: bookings start from 08:00 until before 20:00, today to 30 days ahead, never across midnight
  MACHINE_DOWN: "machine_down", // 409: the machine is inactive or down at that time
  DOWNTIME_OVER_BOOKING: "downtime_over_booking", // 409 { bookingIds }: move the bookings in that period first
  WRONG_MODALITY: "wrong_modality", // 422: the machine does not do this study's modality
  NOT_BOOKABLE: "not_bookable", // 409: not an uncancelled imaging item of an OPD visit with a study definition, or it is already booked
  CLINICAL_QUESTION_REQUIRED: "clinical_question_required", // 422: an imaging order needs its clinical question (5 to 500 characters)
  CONTRAST_CHECK_FAILED: "contrast_check_failed", // 409 { status, creatinine }: no creatinine within 30 days, or above 1.5 mg/dL; no override
  CONSENT_MISSING: "consent_missing", // 409: contrast consent is not recorded
  ORDER_CANCELLED: "order_cancelled", // 409: the order item was cancelled or refunded; the desk cancels the booking
  BOOKING_CLOSED: "booking_closed", // 409 { status }: the booking is cancelled, did not come, or the study has started or finished
  NOT_YET_ENDED: "not_yet_ended", // 409: "Did not come" is marked after the booking's end time
  STUDY_NOT_FINISHED: "study_not_finished", // 409: a report is written for a finished study
  REPORT_INCOMPLETE: "report_incomplete", // 409 { sections }: impression, findings and technique are needed to release
  REPORT_FROZEN: "report_frozen", // 409: the report is released; amend it instead
  NOT_RELEASED: "not_released", // 409: amend needs a released report
  MACHINE_CODE_IN_USE: "machine_code_in_use", // 409: another machine has this code
  DOWNTIME_NOT_ACTIVE: "downtime_not_active", // 409: the downtime already ended
  // Masters (slice 13; none is retryable as is). Invalid ranges, rules or dose bands are 422 rule_violated { errors: [{ path, code, message }] }.
  MASTER_CHANGED: "master_changed", // 409: the change was written against a version that is no longer current; withdraw it and propose again from the new version
  SERVICE_NOT_SET_UP: "service_not_set_up", // 422 { serviceIds }: a Laboratory or Radiology service with no definition cannot be ordered yet
  DEFINITION_EXISTS: "definition_exists", // 409: the service already has a definition
  CODE_IN_USE: "code_in_use", // 409: this item code or name is already taken
  GENERIC_HAS_ACTIVE_ITEMS: "generic_has_active_items", // 409: deactivate its items first
  VENDOR_INACTIVE: "vendor_inactive", // 422: an inactive vendor cannot be chosen at goods receipt
  ITEM_INACTIVE: "item_inactive", // 422: an inactive item cannot be prescribed or received
  // Emergency (slice 14; none is retryable as is). A case or record outside the caller's scope is a 404.
  ED_CASE_OPEN_EXISTS: "ed_case_open_exists", // 409 { encounterId }: this patient already has an open emergency case
  ED_CASE_CLOSED: "ed_case_closed", // 409: the case is handed over; nothing about it changes any more (HIS21)
  ED_NOT_TAKEN: "ed_not_taken", // 409: no doctor has taken the case yet
  ED_NOTE_NOT_SIGNED: "ed_note_not_signed", // 409: the consultation note must be signed before a disposition
  ED_DISPOSITION_EXISTS: "ed_disposition_exists", // 409: the case already has its one disposition
  ED_NO_DISPOSITION: "ed_no_disposition", // 409: hand-over needs a disposition first
  ED_LINE_NOT_SIGNED: "ed_line_not_signed", // 409: medicines given are recorded only against a signed prescription line of this case
  MLC_NOT_OPEN_FOR_YOU: "mlc_not_open_for_you", // 403: medico-legal details are written only by the case's current doctor while the case is open
  PATIENT_NOT_UNKNOWN: "patient_not_unknown", // 409: only an unknown patient, not yet identified, can be identified
  // Patient merge (slice 15; none is retryable as is).
  PATIENT_MERGED: "patient_merged", // 409 { mergedInto: { id, uhid } }: the record was merged into another; it takes no new work, read the survivor
  MERGE_BLOCKED: "merge_blocked", // 409 { clashes: [{ code, blocking, detail }] }: blocking clashes must be resolved first
  MERGE_STALE: "merge_stale", // 409: a record changed after the proposal; preview and propose again
  MERGE_PENDING_EXISTS: "merge_pending_exists", // 409: a merge or reversal involving this record already waits for approval
  MERGE_SAME_RECORD: "merge_same_record", // 409: the two ids are the same record
  MERGE_SURVIVOR_UNKNOWN: "merge_survivor_unknown", // 409: the record that stays cannot be an unknown patient
  MERGE_ALREADY_REVERSED: "merge_already_reversed", // 409: this merge was already reversed (at most once), or is not an applied merge
  MERGE_WARNINGS_NOT_ACKNOWLEDGED: "merge_warnings_not_acknowledged", // 422 { warnings: [code] }: tick each warning to confirm it was checked
  // Admission, beds and deposits (slice 16; none is retryable as is). A record outside the caller's scope is a 404.
  ADMISSION_NOT_STARTABLE: "admission_not_startable", // 409: the request is not REQUESTED (already handled, cancelled or admitted)
  ADMISSION_LIVE_EXISTS: "admission_live_exists", // 409 { admissionId }: this patient (or this request) already has a live admission
  ADMISSION_STATE_CHANGED: "admission_state_changed", // 409: the admission is not in the status this step needs (or its version moved)
  BED_NOT_AVAILABLE: "bed_not_available", // 409: the bed is not vacant and clean, or is held for someone else
  BED_CLASS_REASON_REQUIRED: "bed_class_reason_required", // 422: the bed's class differs from the requested one; give a reason
  CONSENT_REQUIRED: "consent_required", // 409: a live general consent must be recorded before a bed is allotted
  CONSENT_EXISTS: "consent_exists", // 409: the admission already has a live general consent; void it first
  DEPOSIT_SHORT: "deposit_short", // 409 { shortByPaise }: deposits are below the minimum and no waiver is approved
  DEPOSIT_NOT_ALLOWED: "deposit_not_allowed", // 409: a deposit is taken only for a live admission, a refund only for a cancelled one
  WAIVER_NOT_ALLOWED: "waiver_not_allowed", // 409: a waiver is asked for only on a short, cash, non-emergency admission with none pending
  RESERVATION_NOT_LIVE: "reservation_not_live", // 409: the reservation was released or has expired
  TRANSFER_LIVE_EXISTS: "transfer_live_exists", // 409: the admission already has a transfer waiting or with a bed held
  TRANSFER_STATE_CHANGED: "transfer_state_changed", // 409: the transfer is not in the status this step needs (or its version moved)
  BED_TRANSITION_REFUSED: "bed_transition_refused", // 409 { from, to }: the bed cannot go from that state to that one
  WRISTBAND_CHECK_REQUIRED: "wristband_check_required", // 422: confirm the wristband was checked against the patient
  REPRINT_REASON_REQUIRED: "reprint_reason_required", // 422: a reprint needs a reason
  // Census and bed setup (slice 17; none is retryable as is).
  CENSUS_RUNNING: "census_running", // 409: a run of that date is in progress; wait for it to finish
  CENSUS_DATE_NOT_ALLOWED: "census_date_not_allowed", // 409 { reason: "INVALID" | "NOT_YET" | "BEFORE_START" | "NOT_SWITCHED_ON" } (censusDateAllowed): today, a future date, before the first date, or the census is not switched on
  BED_NOT_VACANT_FOR_SETUP: "bed_not_vacant_for_setup", // 409: a bed's class or active flag changes only while it is vacant or blocked
  BED_CODE_TAKEN: "bed_code_taken", // 409 { codes: [string] }: a bed code is already used (codes are unique hospital-wide)
  UNIT_CODE_TAKEN: "unit_code_taken", // 409: a ward or unit with this code already exists (codes are unique hospital-wide)
  SETUP_PROPOSAL_PENDING: "setup_proposal_pending", // 409: a change to the same ward, bed, class or rule already waits for approval
  LOW_BALANCE_NOT_BELOW_MINIMUM: "low_balance_not_below_minimum", // 422: the low-balance line must be below the minimum deposit
  SERVICE_NOT_ACCOMMODATION: "service_not_accommodation", // 422: a class's room service must be an active ACCOMMODATION service
  // Appointments (slice 18; none is retryable as is).
  SLOT_FULL: "slot_full", // 409: every place of that slot is taken
  SLOT_NOT_AVAILABLE: "slot_not_available", // 409: the doctor has no such slot that day (no session, unavailable, or the slot has ended)
  APPOINTMENT_EXISTS: "appointment_exists", // 409 { appointmentId }: this patient already has a live appointment with this doctor that date
  OUTSIDE_HORIZON: "outside_horizon", // 422: appointments are booked from today up to 30 days ahead
  APPOINTMENT_NOT_TODAY: "appointment_not_today", // 409: check-in is only on the appointment's own date
  APPOINTMENT_STATE_CHANGED: "appointment_state_changed", // 409: only a booked appointment can be changed; it is no longer booked or its version moved
  SESSION_OVERLAP: "session_overlap", // 409: the doctor already has a session on that weekday at overlapping times and dates
  SCHEDULE_STALE: "schedule_stale", // 409: the session or unavailability changed or ended already; reload
  // Ward care and inpatient orders (slice 19; none is retryable as is).
  ALREADY_ORDERED_TODAY: "already_ordered_today", // 409 { serviceIds }: this admission already has an uncancelled order of that test today; cancel it first
  ADMISSION_NOT_IN_WARD: "admission_not_in_ward", // 409: the admission is not received in the ward (not yet, cancelled or ended), so it is read-only
  OBSERVATION_TOO_OLD: "observation_too_old", // 422: taken more than 2 hours before it is recorded
  OBSERVATION_IN_FUTURE: "observation_in_future", // 422: taken later than now (2 minutes' clock allowance)
  OBSERVATION_BEFORE_ARRIVAL: "observation_before_arrival", // 422: taken before the patient reached the ward
  NOT_YOUR_NOTE: "not_your_note", // 403: only the doctor who wrote a round note amends it
  NOTE_VERSION_CHANGED: "note_version_changed", // 409: the note was amended since you opened it; reload
  ALREADY_REVIEWED: "already_reviewed", // 409: this observation already has a doctor's review
  REVIEW_NOT_NEEDED: "review_not_needed", // 409: only a scored observation at Medium or High, not entered in error, is reviewed
  ENTRY_IN_ERROR: "entry_in_error", // 409: the entry is already marked as entered in error (or its version moved)
  ORDER_TOO_LATE: "order_too_late", // 409: the lab has collected the sample or radiology has checked the patient in; the item cannot be cancelled
  // Medication loop (slice 20; none is retryable as is).
  WRONG_PATIENT: "wrong_patient", // 409: the scanned wristband or label belongs to another patient; never overridable
  WRONG_MEDICINE: "wrong_medicine", // 409: the scanned label is not a line of this order; never overridable
  WRONG_TIME: "wrong_time", // 409 { reason: "EARLY" | "LATE" | "TOO_SOON" }: outside the due window (or an SOS dose under its minimum interval); chart again with a timing reason
  MEDICINE_ALREADY_ORDERED: "medicine_already_ordered", // 409 { orderId }: the admission already has an active order of this generic; stop it or use Change
  MEDICATION_REASONS_REQUIRED: "medication_reasons_required", // 422 { problems: [{ field, code }] } (orderOverrideProblems): a check needs an override reason
  ORDER_NOT_VERIFIED: "order_not_verified", // 409: only a verified, not stopped order is dispensed or charted
  ORDER_STATE_CHANGED: "order_state_changed", // 409: the order is no longer in the state this step needs (stopped, verified by someone else, or its version moved)
  NOT_A_DOSE_TIME: "not_a_dose_time", // 422: that time is not one of the order's dose slots
  SLOT_ALREADY_CHARTED: "slot_already_charted", // 409 { administrationId }: this dose already has a record
  NO_UNITS_LEFT: "no_units_left", // 409: the label's line no longer holds this dose
  SCAN_REQUIRED: "scan_required", // 422: a given dose needs both scans or a scan override reason
  SAME_PHARMACIST: "same_pharmacist", // 409: the second check of a high-alert medicine is by a different pharmacist
  RETURN_EXCEEDS_UNITS: "return_exceeds_units", // 409 { unitsLeft }: more units than are left on the label
  LINE_ALREADY_CHARTED: "line_already_charted", // 409: a dose was charted from this dispense line, so it cannot be cancelled
  LINE_CANCELLED: "line_cancelled", // 409: this dispense line was cancelled; nothing can be returned from it
  RETURN_ALREADY_CHECKED: "return_already_checked", // 409: this return was already checked
  CREDIT_EXCEEDS_CHARGE: "credit_exceeds_charge", // 409: the credits of a line cannot exceed its charge
  // Handover and diet (slice 21; none is retryable as is).
  HANDOVER_INCOMPLETE: "handover_incomplete", // 409 { beds: [{ admissionId, bedCode }] }: every patient in a bed needs a note before the handover is submitted
  HANDOVER_TOO_EARLY: "handover_too_early", // 409 { opensAt }: a handover is submitted from 60 minutes before the shift ends, accepted from 30 minutes before
  HANDOVER_NOT_SUBMITTED: "handover_not_submitted", // 409: only a submitted handover is accepted
  HANDOVER_ALREADY_CLOSED: "handover_already_closed", // 409: the handover was accepted or closed already, or its version moved; reload
  HANDOVER_NOT_EDITABLE: "handover_not_editable", // 409: notes change only while the handover is a draft, and only for the shift in progress or the one before
  ADDENDUM_WINDOW_PASSED: "addendum_window_passed", // 409: addenda are added until 48 hours after the shift ended
  NOTE_VERSION_STALE: "note_version_stale", // 409: another nurse saved this note since you opened it; reload
  SAME_NURSE: "same_nurse", // 409: the nurse who handed over or wrote a note of the handover cannot accept it
  DIET_ORDER_CHANGED: "diet_order_changed", // 409: the diet changed since you opened it; reload and order again
  NOT_IN_WARD: "not_in_ward", // 409: the patient is not in a bed of a ward (a diet is ordered for a patient in a bed)
  // OT booking and the OT day (slice 22; none is retryable as is). Reused: wrong_patient (a wrong wristband at check-in), consent_missing (409: no procedure consent),
  // consent_exists, admission_not_in_ward, insufficient_stock, item_inactive, note_version_stale.
  THEATRE_SLOT_TAKEN: "theatre_slot_taken", // 409: the theatre is booked at an overlapping time (the exclusion constraint)
  BOOKING_NOT_CONFIRMED: "booking_not_confirmed", // 409: only a confirmed booking is checked in (it needs a valid pre-anaesthetic check that says fit, and the procedure consent)
  BOOKING_STATE_CHANGED: "booking_state_changed", // 409: the booking is no longer in the state this step needs (cancelled, started, closed, or its version moved); reload
  CHECKIN_TOO_EARLY: "checkin_too_early", // 409 { opensAt }: check-in opens 2 hours before the start
  PAC_NOT_VALID: "pac_not_valid", // 409: the pre-anaesthetic check is missing, not fit or older than 7 days before the operation
  CHECKLIST_INCOMPLETE: "checklist_incomplete", // 409 { phases: [CHECKLIST_PHASES] }: a checklist phase is not completed
  CHECKLIST_PHASE_OUT_OF_ORDER: "checklist_phase_out_of_order", // 409: phases are completed in order; incision needs the time-out and leaving the theatre the sign-out
  CHECKLIST_PHASE_DONE: "checklist_phase_done", // 409: this phase is completed already and cannot change
  CASE_CANNOT_CLOSE: "case_cannot_close", // 409 { missing: [{ code, text }] }: the checklist, both signed records or the times are missing
  CASE_NOT_IN_PROGRESS: "case_not_in_progress", // 409: the case is closed, so nothing is added or changed
  RECORD_SIGNED: "record_signed", // 409: the record is signed and frozen; add an addendum
  ITEM_NOT_IN_OT_STORE: "item_not_in_ot_store", // 409: the OT store has no stock of this item
  SERIAL_REQUIRED: "serial_required", // 422: an implant needs its serial number
  SERIAL_ALREADY_USED: "serial_already_used", // 409: this serial number is already recorded for this item
  ITEM_NOT_A_DRUG: "item_not_a_drug", // 422: only medicines are prescribed, ordered or dispensed; this item is a consumable or an implant
  // The ICU stay (slice 23; none is retryable as is). Reused: admission_not_in_ward, entry_in_error, observation_in_future, observation_too_old, observation_before_arrival.
  ICU_CHART_NOT_ICU_BED: "icu_chart_not_icu_bed", // 409: the patient's current bed is not in an ICU unit, so there is no hourly ICU chart
  NO_VENTILATOR_EPISODE: "no_ventilator_episode", // 409: a ventilator mode needs a ventilator recorded as in place (Devices)
  DEVICE_ALREADY_ACTIVE: "device_already_active", // 409: this admission already has this device in place (one ventilator, one urinary catheter)
  DEVICE_TIME_INVALID: "device_time_invalid", // 422 { reason: "FUTURE" | "BEFORE_ADMISSION" | "BEFORE_INSERTION" | "TOO_OLD" }: the insertion or removal time is not allowed
  DEVICE_LATE_NOTE_REQUIRED: "device_late_note_required", // 422: recorded more than 48 hours after the insertion; add a note
  DEVICE_FROZEN: "device_frozen", // 409: the device is removed or entered in error; only "entered in error" can still change it
  // Planned discharge and the inpatient bill (slice 24; none is retryable as is). Reused: admission_not_in_ward, record_signed, note_version_stale, wrong_patient, device_already_active.
  FINAL_BILL_BLOCKED: "final_bill_blocked", // 409 { reasons: [{ code, text, count?, dates? }] }: the final bill cannot be made yet (FINAL_BILL_REASON_CODES)
  GATE_PASS_BLOCKED: "gate_pass_blocked", // 409 { reasons: [{ code, text }] }: the gate pass cannot be issued yet (GATE_PASS_REASON_CODES)
  BILL_NOT_CURRENT: "bill_not_current", // 409: charges were posted after the final bill (or it was superseded): make it again
  DISCHARGE_NOT_ADVISED: "discharge_not_advised", // 409: this step needs a live discharge advice
  ADVICE_ALREADY_LIVE: "advice_already_live", // 409 { adviceId }: the admission has a live discharge advice already
  GATE_PASS_EXISTS: "gate_pass_exists", // 409: a gate pass is issued, so the advice, clearances and settlement no longer change
  SUMMARY_NOT_SIGNABLE: "summary_not_signable", // 409 { reasons: [{ code, text }] }: the draft lacks what signing needs (SUMMARY_BLOCK_CODES)
  SUMMARY_SIGNER_ONLY: "summary_signer_only", // 403: only the admission's consultant or the department's head signs
  SUMMARY_NOT_SIGNED: "summary_not_signed", // 409: a summary version is printed only once it is signed
  SUMMARY_DRAFT_OPEN: "summary_draft_open", // 409: a draft is open already; save or sign it (an amendment starts from a signed version)
  CLEARANCE_BLOCKED: "clearance_blocked", // 409 { reasons: [{ code, text }] }: a device is in place or a return waits for the pharmacy check (CLEARANCE_BLOCK_CODES)
  CLEARANCE_EXISTS: "clearance_exists", // 409: this clearance is recorded already
  FINAL_BILL_EXISTS: "final_bill_exists", // 409 { billId }: a current final bill exists; use "make it again" only when it is not current
  SETTLEMENT_NOT_ALLOWED: "settlement_not_allowed", // 409: no current final bill, nothing is due, or the gate pass is issued
  SETTLEMENT_EXCEEDS_DUE: "settlement_exceeds_due", // 409 { duePaise }: the amount is more than the amount due
  NO_CREDIT_TO_REFUND: "no_credit_to_refund", // 409: the current final bill leaves no deposit to refund (or it is requested already)
  DISCHARGE_CREDIT_EXISTS: "discharge_credit_exists", // 409 { approvalRequestId }: a credit is proposed or approved for this final bill
  NOTHING_DUE: "nothing_due", // 409: the current final bill leaves no amount due, so no credit is needed
  GATE_PASS_MISMATCH: "gate_pass_mismatch", // 409 { reason: GATE_PASS_REFUSALS }: the number is not this admission's valid gate pass
  // The other ways a stay ends and their reviews (slice 25; none is retryable as is). Reused: admission_not_in_ward, record_signed, note_version_stale, no_credit_to_refund.
  PATIENT_DECEASED: "patient_deceased", // 409: the patient has died: no new visit, appointment, admission request, emergency registration or clinical entry
  END_RECORD_EXISTS: "end_record_exists", // 409 { endRecordId }: the admission already has a live LAMA, death, referral or absconding record (one wins, the other gets this)
  END_RECORD_STATE_CHANGED: "end_record_state_changed", // 409: the record is not in the state this step needs (withdrawn, ended, voided) or its version moved; reload
  REFERRAL_SUMMARY_UNSIGNED: "referral_summary_unsigned", // 409: a referral leaves only with its latest referral summary signed
  BODY_RELEASE_MLC: "body_release_mlc", // 409: a medico-legal death: the body goes only to the police
  CERTIFICATE_NOT_SIGNED: "certificate_not_signed", // 409: the certificate is printed or amended only once signed
  STAY_END_TIME_INVALID: "stay_end_time_invalid", // 422 { reason: "INVALID" | "FUTURE" | "BEFORE_ARRIVAL" } (clinicalTimeProblem): the clinical time is not allowed
  WITNESS_SAME_AS_RECORDER: "witness_same_as_recorder", // 422: the witness is a staff member other than the recorder
  LAMA_RELATIVE_REQUIRED: "lama_relative_required", // 422 { reason: "UNDER_18" | "UNABLE_TO_SIGN" }: a relative signs the LAMA form
  DEATH_VOID_TOO_LATE: "death_void_too_late", // 409: the body has left the ward; a death can no longer be voided here
  DEATH_VOID_PENDING: "death_void_pending", // 409 { approvalRequestId }: a proposal to void this death waits for the medical superintendent
  REGISTRAR_REPORT_EXISTS: "registrar_report_exists", // 409: the registrar report is recorded already
  REVIEW_NOT_CLOSABLE: "review_not_closable", // 409 { missing: [{ code, text }] } (REVIEW_CLOSE_BLOCK_CODES): the meeting date, findings or classification is missing
  REVIEW_CLOSED: "review_closed", // 409: a closed or void review is frozen; only an addendum is added to a closed one
  REVIEW_ACTION_DONE: "review_action_done", // 409: the action is marked done already
  REFUND_PAYEE_REQUIRED: "refund_payee_required", // 422: after a death the refund goes to a named relative: enter the payee's name and relation
  // Medical records (slice 26; none is retryable as is). Reused: conflict (stale version), not_found (a stay that is not ended), approval_* codes.
  RECORD_CLOSED: "record_closed", // 409: the medical record is closed; a clinical write on this stay is refused until it is reopened (HIS34)
  RECORD_INCOMPLETE: "record_incomplete", // 409 { blockers: [{ code, text }] }: the record cannot close; items are missing or not accepted
  CODING_INVALID: "coding_invalid", // 409 { problems: [{ code, text }] } (CODING_PROBLEM_TEXT): the coding breaks a rule (principal, external cause, underlying cause) or a code is unknown or inactive
  RECORD_REOPEN_PENDING: "record_reopen_pending", // 409 { approvalRequestId }: a reopening of this record already waits for the medical superintendent
  RECORD_NOT_CLOSED: "record_not_closed", // 409: only a closed record is reopened
  ACCEPT_NOT_NEEDED: "accept_not_needed", // 409: that item is complete or does not apply to this stay
  RELEASE_BASIS_MISSING: "release_basis_missing", // 422 { problems: [{ code, text }] } (releaseBasisProblems): the requester, the legal basis or its evidence does not satisfy the rules
  RELEASE_NEEDS_MS: "release_needs_ms", // 403: a medico-legal stay, a police requisition or a court order is decided by the medical superintendent only
  RELEASE_STATE_CHANGED: "release_state_changed", // 409: the request is not in the state this step needs (decided, cancelled, released) or its version moved; reload
  RELEASE_NOT_RELEASED: "release_not_released", // 409: the release slip is printed once the copies are released
  RELEASE_ID_MISMATCH: "release_id_mismatch", // 422: the ID shown at release does not match the ID proof of the request
  RETENTION_PROPOSAL_PENDING: "retention_proposal_pending", // 409 { approvalRequestId }: a change to this class already waits for approval
  RETENTION_RULE_EXISTS: "retention_rule_exists", // 409: that class already has a rule with that effective date
  // Packages, the payer at admission and cashless insurance (slice 27; none is retryable as is). Reused: consent_missing (also: no patient consent to share records with the payer is recorded), release_needs_ms, conflict (stale version), not_found, approval_* codes, admission_not_in_ward.
  PAYER_CHANGE_NOT_ALLOWED: "payer_change_not_allowed", // 409 { reason: PAYER_CHANGE_REFUSALS }: a charge is posted, a bill exists, the stay is not in the ward, or the payer is not active / the same
  PAYER_CHANGE_PENDING: "payer_change_pending", // 409 { approvalRequestId }: a payer change for this admission already waits for the billing head
  PACKAGE_NOT_PRICED: "package_not_priced", // 409: the payer has no price for this package on the admission date (no cash fallback, BI6)
  PACKAGE_PENDING: "package_pending", // 409 { approvalRequestId }: a package change or an attach or remove for this admission or package already waits for approval
  PACKAGE_NOT_ALLOWED: "package_not_allowed", // 409 { reason: PACKAGE_ATTACH_REFUSALS }: the package cannot be attached or removed now (gate pass given, stay ended, already attached, none attached, inactive)
  PACKAGE_CODE_EXISTS: "package_code_exists", // 409: that package code is in use
  CASE_STEP_NOT_ALLOWED: "case_step_not_allowed", // 409 { status, allowed: [step kinds] }: the step does not follow the case's current status
  CASE_CLOSED: "case_closed", // 409: the case is closed or cancelled; nothing more is recorded
  CASE_STEP_TIME_INVALID: "case_step_time_invalid", // 422 { reason: STEP_TIME_PROBLEMS }: the time of the step is in the future, more than 7 days back or before admission
  CREDIT_NOT_MATCHING_CASE: "credit_not_matching_case", // 409 { payerPartPaise, duePaise }: a Payer will pay credit from a case must equal the payer's part and the amount still due
  PAYMENT_ABOVE_CREDIT: "payment_above_credit", // 409 { outstandingPaise }: payments plus deductions would go above the credit
  CLAIM_NOT_CLOSABLE: "claim_not_closable", // 409 { outstandingPaise }: close directly only at outstanding 0; otherwise propose a write-off
  CLAIM_CLOSE_PENDING: "claim_close_pending", // 409 { approvalRequestId }: a close with a write-off already waits for the billing head
  MEDICO_LEGAL_RELEASE_REQUIRED: "medico_legal_release_required", // 409: a medico-legal stay sends documents to a payer only with an approved release for requester Insurer
  // Billing controls (slice 28). Reused: approval_* codes, conflict, not_found, bill_not_current.
  ABOVE_APPROVAL_LIMIT: "above_approval_limit", // 403 { limitPaise, amountPaise }: the amount is above the limit of every role you hold for this kind (approve and reject both)
  CONCESSION_NOT_ALLOWED: "concession_not_allowed", // 409 { reason: CONCESSION_REFUSALS, maxPaise? }: the concession cannot be proposed or approved now
  CONCESSION_PENDING: "concession_pending", // 409 { approvalRequestId }: a concession for this admission already waits for approval
  APPROVAL_LIMIT_CHANGE_PENDING: "approval_limit_change_pending", // 409 { approvalRequestId }: a change for this role and scope already waits for the medical superintendent
  APPROVAL_LIMIT_UNCHANGED: "approval_limit_unchanged", // 409: the proposed limit is the current one
  // Pharmacy and stores (slice 29; none is retryable as is). Reused: above_approval_limit (purchase and adjustment limits too), approval_* codes, conflict (stale version), not_found, item_inactive, insufficient_stock, batch_mismatch, too_close_to_expiry, forbidden.
  NO_RATE_CONTRACT: "no_rate_contract", // 409 { lines: [index] }: the vendor has no current rate contract for this item on the order date
  RATE_CONTRACT_CHANGED: "rate_contract_changed", // 409 { lines: [index] }: a line's contract is no longer the same rate or no longer current; raise the order again
  STOCK_CHANGED: "stock_changed", // 409 { lines: [index] }: stock moved since the count so the adjustment would take a batch below zero; count that batch again
  NOT_RECEIVABLE: "not_receivable", // 409: the order is not approved or partly received (or is cancelled, short-closed, received), or a line is over what is still due
  RECEIPT_OVER_DUE: "receipt_over_due", // 409 { lines: [index], due: [packs] }: accepted packs are above what is still due on the line (another receipt took them)
  ORDER_NOT_CHANGEABLE: "order_not_changeable", // 409: cancel or short-close is not allowed in the order's state (cancel: before any receipt; short-close: after a part receipt)
  INDENT_NOT_OPEN: "indent_not_open", // 409: the indent is cancelled or closed, or (cancel) already has an issue
  ISSUE_STATE_CHANGED: "issue_state_changed", // 409: the issue or transfer was already received, acknowledged or changed; reload
  ISSUE_OVER_REQUEST: "issue_over_request", // 409 { lines: [index] }: more units than are still requested on the line
  COUNT_OPEN: "count_open", // 409 { countId }: this store already has an open count
  COUNT_NOT_OPEN: "count_not_open", // 409: the count is submitted, closed or cancelled
  COUNT_LINE_FROZEN: "count_line_frozen", // 409 { lines: [count line ids] }: a submit already named this line as different from the system quantity, so its counted figure is final (only its reason is added)
  COUNT_LINES_MISSING: "count_lines_missing", // 409 { lines: [count line id] }: a count line has no counted quantity yet, or a difference has no reason
  STORE_NOT_COUNTABLE: "store_not_countable", // 409: the in-transit store is never counted, received into, dispensed or issued from
  NON_FORMULARY_NOT_APPROVED: "non_formulary_not_approved", // 409 { lines: [index] }: the item is not in the formulary and has no approved non-formulary use for this patient (prescription, order) or in the last 30 days (purchase, indent)
  NON_FORMULARY_PENDING: "non_formulary_pending", // 409 { approvalRequestId }: a request for this item and patient already waits for the medical superintendent
  NON_FORMULARY_NOT_NEEDED: "non_formulary_not_needed", // 409: the item is in the formulary
  NO_ADJUSTMENT_NEEDED: "no_adjustment_needed", // 409: nothing to write off (no expired stock in the store)
  APPROVAL_PENDING_FOR_STORE: "approval_pending_for_store", // 409 { approvalRequestId }: an adjustment for this count or store already waits for approval
  // Roster, attendance, leave and swaps (slice 30; none is retryable as is; database guard HIS39). Reused: conflict (stale version), not_found, forbidden,
  // approval_* codes, payload_too_large,
  ROSTER_SHORTFALL: "roster_shortfall", // 409 { shortfalls: [{ date, shift, required, rostered }] }: publishing or amending needs each of these acknowledged with a note
  ROSTER_NOT_DRAFT: "roster_not_draft", // 409: the roster is published; change it by amending, leave or a swap
  ROSTER_EXISTS: "roster_exists", // 409 { rosterId }: this unit or department already has a roster for that week
  ROSTER_WEEK_NOT_ALLOWED: "roster_week_not_allowed", // 422: the week is not a Monday, or is before this week or more than 8 weeks ahead
  DOUBLE_BOOKED: "double_booked", // 409 { entries: [{ index, staffId, date, shift }] }: the person is already on duty on an overlapping shift (any roster)
  NOT_ROSTERABLE: "not_rosterable", // 409 { entries: [{ index, reason: NOT_ROSTERABLE_REASONS }] }: this person cannot be rostered on that date and shift
  COVER_UNAVAILABLE: "cover_unavailable", // 409 { shifts: [entryId] }: a named cover is no longer free, rosterable or has an overlapping duty; approval is refused
  SWAP_UNAVAILABLE: "swap_unavailable", // 409 { reason: SWAP_REFUSALS }: the swap can no longer be done (a shift changed, a person on leave or not active, overlapping duty)
  SWAP_NOT_OPEN: "swap_not_open", // 409: the swap is not in a state that allows this (already agreed, declined, withdrawn or decided)
  LEAVE_OVERLAPS: "leave_overlaps", // 409 { leaveId }: this person already has leave (waiting or approved) on some of these days
  LEAVE_NOT_CANCELLABLE: "leave_not_cancellable", // 409: only approved leave can be cancelled, and only before its first day
  LEAVE_DATES_NOT_ALLOWED: "leave_dates_not_allowed", // 422 { reason: "TO_BEFORE_FROM" | "TOO_LONG" | "TOO_EARLY" }: the dates break a leave rule (leaveDateProblem)
  PUNCH_FILE_TOO_LARGE: "punch_file_too_large", // 413 { reason: "TOO_LARGE" | "TOO_MANY_ROWS", limit }: the punch file is over 2 MB or 20,000 rows; nothing was read
  PUNCH_NOT_ALLOWED: "punch_not_allowed", // 422 { reason: "IN_THE_FUTURE" | "TOO_OLD" | "AFTER_LAST_WORKING_DAY" }: the manual punch's time is not allowed
  OWN_ATTENDANCE: "own_attendance", // 403: nobody marks their own attendance
  NO_STAFF_RECORD: "no_staff_record", // 403: this login is not linked to an active staff record, so there are no shifts or leave of its own
  // Training, renewals and exit (slice 31; none is retryable as is; database guard HIS40). Reused: conflict (stale version, a repeated code or request, an
  // alert already acknowledged, a clearance item already cleared), not_found (also an id outside the caller's scope), forbidden, last_admin (recording an exit,
  // changing its date or ending access of the last IT administrator). own_record is used here, not self_change_forbidden.
  EXIT_OPEN: "exit_open", // 409 { exitId }: this person already has an open exit
  EXIT_NOT_OPEN: "exit_not_open", // 409: the exit is completed or withdrawn, so it cannot be changed, withdrawn or have access ended
  EXIT_NOT_ALLOWED: "exit_not_allowed", // 409 { reason: "STAFF_EXITED" }: a person who has left is never given another exit (a new staff record is made, TE12)
  LAST_WORKING_DATE_NOT_ALLOWED: "last_working_date_not_allowed", // 422 { reason: "BEFORE_NOTICE" | "BEFORE_TODAY" }
  ACCESS_ALREADY_ENDED: "access_already_ended", // 409: the login's access has already ended, so the date cannot change and the exit cannot be withdrawn
  SESSION_FULL: "session_full", // 409 { seatsLeft }: the session has no seat for everyone asked for
  SESSION_NOT_OPEN: "session_not_open", // 409: the session is cancelled, already started (for booking and cancelling) or not scheduled
  TRAINING_NOT_BOOKABLE: "training_not_bookable", // 409 { staffIds }: those people are not active, leave before the session, or are already booked
  ATTENDANCE_WINDOW_CLOSED: "attendance_window_closed", // 409 { opensAt, closesAt }: attendance is recorded after the session starts and within 7 days after it ends
  OWN_RECORD: "own_record", // 403: nobody records training attendance or a certificate, an exit, a clearance or an acknowledgement about themselves
  CLEARANCE_NOT_YOURS: "clearance_not_yours", // 403: this clearance item is cleared by another function
  // Maintenance requests and biomedical equipment (slice 32; none is retryable as is; database guard HIS41). Reused: conflict (stale version, a code or request
  // repeated), not_found (also an id outside the caller's reach), forbidden, own_record, no_staff_record. machine_down is radiology's own and stays.
  REQUEST_NOT_OPEN: "request_not_open", // 409: the request is not in a state that allows this (another person moved it first); reload
  NOT_YOUR_REQUEST: "not_your_request", // 403: only the assigned technician starts, pauses or finishes a request
  SIGN_OFF_NOT_ALLOWED: "sign_off_not_allowed", // 403: nobody signs off, or closes without sign-off, work they were assigned or marked done
  ASSIGNEE_NOT_ALLOWED: "assignee_not_allowed", // 422 { reason: ASSIGNEE_REFUSALS }: this person cannot be assigned this request
  CLOSE_TOO_EARLY: "close_too_early", // 409 { opensAt }: a request waits 72 hours for sign-off before it can be closed without it
  PHOTO_TOO_LARGE: "photo_too_large", // 413 { limit }: the photo is over 2 MB
  PHOTO_NOT_IMAGE: "photo_not_image", // 415: the bytes are not a JPEG, PNG or WebP (the Content-Type header is not trusted), or the file does not parse cleanly
  PHOTO_EXISTS: "photo_exists", // 409: the request already has its one photo
  ASSET_RETIRED: "asset_retired", // 409: a retired asset takes no new request, PM, calibration, breakdown or contract
  BREAKDOWN_OPEN: "breakdown_open", // 409 { breakdownId }: the asset already has an open breakdown (also: an asset with one cannot be retired)
  NO_OPEN_BREAKDOWN: "no_open_breakdown", // 409: the asset has no open breakdown to put back in service
  MACHINE_OUT_OF_SERVICE: "machine_out_of_service", // 409: the imaging machine's asset has an open breakdown, so no study can be booked on it
  MACHINE_LINKED: "machine_linked", // 409: that machine is already linked to another asset
  ASSET_NOT_BIOMEDICAL: "asset_not_biomedical", // 422: only a biomedical asset can be linked to a radiology machine
  SERIAL_NUMBER_IN_USE: "serial_number_in_use", // 409: this make already has an asset with this serial number
  FACILITY_TIME_NOT_ALLOWED: "facility_time_not_allowed", // 422 { reason: TIME_PROBLEMS }: a PM, calibration or breakdown time is in the future, too long ago, or before the breakdown started
  // Housekeeping schedules, biomedical waste, licences and statutory duties (slice 33; none is retryable as is; database guard HIS41). Reused: conflict (stale
  // version, a state moved by someone else, a voided entry), not_found (also an id outside the caller's reach), forbidden, own_record, no_staff_record, duplicate.
  ROUND_NOT_DUE: "round_not_due", // 409: the round is not in a state that allows this (done, inspected, missed or cancelled already); reload
  ROUND_WINDOW_NOT_OPEN: "round_window_not_open", // 409 { opensAt }: a round can be marked done from 30 minutes before it is due
  INSPECT_OWN_ROUND: "inspect_own_round", // 403: nobody inspects a round they marked done
  AREA_SLOT_LIMIT: "area_slot_limit", // 409 { limit }: an area has at most 24 active slots
  AREA_INACTIVE: "area_inactive", // 409: an inactive area takes no new slot and no extra cleaning
  WASTE_ENTRY_HANDED_OVER: "waste_entry_handed_over", // 409: the entry is already on a handover, so it cannot be corrected
  WASTE_ENTRY_NOT_YOURS: "waste_entry_not_yours", // 403: only the person who recorded an entry or the waste in-charge corrects it
  WASTE_DATE_NOT_ALLOWED: "waste_date_not_allowed", // 422 { reason: WASTE_DATE_PROBLEMS }: today, or yesterday until 10:00; never in the future
  OPERATOR_AUTHORISATION_ENDED: "operator_authorisation_ended", // 409 { authorisedUntil }: the operator's authorisation had ended on the handover date
  OPERATOR_INACTIVE: "operator_inactive", // 409: the operator is not active
  HANDOVER_EMPTY: "handover_empty", // 409: no waiting entries to hand over
  OPERATOR_WEIGHT_RECORDED: "operator_weight_recorded", // 409: the operator's measured weight is already recorded for this handover
  LICENCE_SURRENDERED: "licence_surrendered", // 409: a surrendered licence takes no term, renewal or change
  RENEWAL_OPEN: "renewal_open", // 409 { renewalId }: the licence already has a renewal open
  RENEWAL_NOT_OPEN: "renewal_not_open", // 409: the renewal was closed or abandoned already
  TERM_OVERLAPS: "term_overlaps", // 409: this period overlaps another term of the same licence
  NOT_OWNER: "not_owner", // 403: only the owner or the administration head acts on this licence or duty
  OWNER_NOT_ALLOWED: "owner_not_allowed", // 422: the person named as owner does not hold the permission to own licences and duties, or is not on active duty
  DUTY_INACTIVE: "duty_inactive", // 409: an inactive or complete duty takes no record done
  DUTY_DONE_NOT_ALLOWED: "duty_done_not_allowed", // 422 { reason: DUTY_DONE_PROBLEMS }: the date done is in the future or before the previous record
  // Incidents and the alert engine (slice 34; none is retryable as is; database guard HIS42 -> 409). Reused: conflict (a stale version, a request repeated), not_found
  // (also an id outside the caller's reach), forbidden, no_staff_record, validation.
  INCIDENT_NOT_OPEN: "incident_not_open", // 409: the incident is CLOSED or DECLINED, so it no longer changes
  INCIDENT_WRONG_STATE: "incident_wrong_state", // 409: the incident is not in a state that allows this (another person moved it first); reload
  OWN_INCIDENT: "own_incident", // 403 { reason: OWN_INCIDENT_REASONS }: the reporter never grades, investigates, records findings, declines or closes their own report; the investigator never closes it
  INVESTIGATOR_NOT_ALLOWED: "investigator_not_allowed", // 422 { reason: PERSON_REFUSALS }: this person cannot be the investigator (the reporter, or not on active duty with a login)
  ACTION_OWNER_NOT_ALLOWED: "action_owner_not_allowed", // 422 { reason: PERSON_REFUSALS }: this person cannot own an action (not on active duty with a login)
  ACTIONS_OPEN: "actions_open", // 409 { count }: closing needs every action done or dropped
  ACTION_NOT_OPEN: "action_not_open", // 409: the action is done or dropped already
  NOT_ACTION_OWNER: "not_action_owner", // 403: only the action's owner marks it done
  INCIDENT_TIME_NOT_ALLOWED: "incident_time_not_allowed", // 422 { reason: INCIDENT_TIME_PROBLEMS }: the time of the event is in the future or more than 90 days before the report
  INCIDENT_DUE_NOT_ALLOWED: "incident_due_not_allowed", // 422 { reason: DUE_DATE_PROBLEMS }: the investigation due date is before today or more than 90 days ahead
  ALERT_NOT_OPEN: "alert_not_open", // 409: the alert is acknowledged, settled or cancelled already
  NOT_ALERT_RECIPIENT: "not_alert_recipient", // 403: only a person the alert has reached so far acknowledges it (reading every alert does not give that right)
  SETTING_INVALID: "setting_invalid", // 422 { reason: "MINUTES" | "NO_DEADLINE" | "UNKNOWN_KIND" }: the minutes are not 5 to 1440 in steps of 5, or the level has no deadline, or the kind or level does not exist
  // Feedback and complaints (slice 35; database guard HIS43 -> 409). Reused: conflict (a stale version, a request repeated), not_found (also an id outside the
  // caller's reach), forbidden, no_staff_record, validation, rate_limited (the patient server too).
  FEEDBACK_LINK_NOT_FOUND: "feedback_link_not_found", // 404 (patient server): the link is unknown or void; says nothing more
  FEEDBACK_ALREADY_ANSWERED: "feedback_already_answered", // 409 (patient server): the link was used already
  FEEDBACK_LINK_EXPIRED: "feedback_link_expired", // 409 (patient server): the link is past its date
  FEEDBACK_NOT_ALLOWED: "feedback_not_allowed", // 422 { reason: SLIP_REFUSALS }: this visit or stay gets no slip or paper form
  FEEDBACK_ALREADY_RECEIVED: "feedback_already_received", // 409: the visit or stay already has an answer, so it gets no slip and no paper form
  FEEDBACK_DATE_NOT_ALLOWED: "feedback_date_not_allowed", // 422 { reason: PAPER_DATE_PROBLEMS }: the date on the paper form is in the future, over 30 days old, or before the visit or the end of the stay
  COMPLAINT_NOT_OPEN: "complaint_not_open", // 409: the complaint is closed or withdrawn, so it no longer changes
  COMPLAINT_WRONG_STATE: "complaint_wrong_state", // 409: the complaint is not in a state that allows this (replied already, or another person moved it first); reload
  COMPLAINT_REPLY_FIRST: "complaint_reply_first", // 409: a complaint whose patient wanted contact is replied to before it is closed
  COMPLAINT_DUE_NOT_ALLOWED: "complaint_due_not_allowed", // 422 { reason: DUE_DATE_PROBLEMS }: before it was received, or over 30 days after
  // The president's red flags and the digest (slice 36; database guard HIS44 -> 409). Reused: conflict, not_found (a SHADOW digest is not found for the president), forbidden, validation.
  REDFLAG_RULE_UNCHANGED: "redflag_rule_unchanged", // 422: the new version has the same threshold, severity, owner and on or off as the current one
  REDFLAG_THRESHOLD_OUT_OF_RANGE: "redflag_threshold_out_of_range", // 422 { min, max, unit }: the threshold is outside the range this red flag allows
  REDFLAG_SIGNAL_UNKNOWN: "redflag_signal_unknown", // 404: a well-formed signal code that is not in the catalogue
  REDFLAG_RULE_STALE: "redflag_rule_stale", // 409: someone else changed this rule first; reload and decide again
  REDFLAG_OWNER_NOT_FOUND: "redflag_owner_not_found", // 422: the role does not exist, or the person is not active staff
  DIGEST_AUDIENCE_DATE_NOT_ALLOWED: "digest_audience_date_not_allowed", // 422 { reason: LIVE_FROM_PROBLEMS }: the date the president starts receiving the digest is not a date or is in the past
  // The monthly MIS (slice 37; database guard HIS44 -> 409). Reused: conflict, not_found (a shadow pack, an unreleased pack or another doctor's scorecard is not found), forbidden, validation.
  KPI_UNKNOWN: "kpi_unknown", // 404: a well-formed KPI code that is not in the catalogue
  KPI_PROPOSAL_PENDING: "kpi_proposal_pending", // 409: this KPI already has a proposal waiting for signature
  KPI_DEFINITION_UNCHANGED: "kpi_definition_unchanged", // 422: the text, target and formula version are the same as the signed version
  KPI_TARGET_OUT_OF_RANGE: "kpi_target_out_of_range", // 422 { min, max, unit }: the target is outside the range this KPI allows
  MONTHLY_AUDIENCE_MONTH_NOT_ALLOWED: "monthly_audience_month_not_allowed", // 422 { reason: MONTHLY_AUDIENCE_PROBLEMS }: not a month, or before the current month
  MONTHLY_PACK_SHADOW: "monthly_pack_shadow", // 409: a shadow pack is never released
  MONTHLY_PACK_RELEASED: "monthly_pack_released", // 409: the pack is already released
  SCORECARD_QUERY_CLOSED: "scorecard_query_closed", // 409: the pack is released, so queries on its scorecards are closed
  SCORECARD_QUERY_LIMIT: "scorecard_query_limit", // 409: the scorecard already has 3 queries
  SCORECARD_QUERY_ANSWERED: "scorecard_query_answered", // 409: the query already has an answer
  // Client-side only: produced by the web app, never sent by the API.
  NETWORK_ERROR: "network_error",
  BAD_RESPONSE: "bad_response",
});

/** Codes where repeating the same request later may succeed. */
export const RETRYABLE = Object.freeze([PROBLEM.TRY_AGAIN, PROBLEM.SERVICE_UNAVAILABLE, PROBLEM.NETWORK_ERROR]);

/** Codes after which the client should call POST /auth/refresh once and retry. */
export const REFRESHABLE = Object.freeze([PROBLEM.AUTH_REQUIRED, PROBLEM.TOKEN_EXPIRED]);
