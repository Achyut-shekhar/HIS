// What happens to each column that references patient(id) when a duplicate is
// merged into its survivor (the merge slice, Phase 2). Room is left now so that
// every new reference makes its choice when it is added, not at merge time:
// test/merge-rules.test.js fails on any foreign key to patient(id) that is
// missing here, or listed here but absent from the database.
//
//   set-by-merge  the merge itself writes it (the loser's pointer to the survivor)
//   repoint       moves to the survivor (it describes the person, not the record)
//   frozen        stays on the record it was written about (history, decisions)

export const MERGE_ACTIONS = Object.freeze(["set-by-merge", "repoint", "frozen"]);

/** "table.column" -> merge action, for every column that references patient(id). */
export const PATIENT_MERGE_RULES = Object.freeze({
  "patient.merged_into_id": "set-by-merge",
  "patient_identifier.patient_id": "repoint",
  "patient_duplicate_decision.patient_id": "frozen",
  "patient_duplicate_decision.candidate_id": "frozen",
  "patient_revision.patient_id": "frozen",
  // OPD (slice 3): a visit, its charges and its receipts stay on the record
  // they were written for (money and a token were issued against it); the
  // survivor's history reads them through merged_into_id.
  "encounter.patient_id": "frozen",
  "charge.patient_id": "frozen",
  "charge_exception.patient_id": "frozen",
  "receipt.patient_id": "frozen",
  // Orders (slice 5): they follow the visit (the encounter), so they stay on the record they were written for.
  "clinical_order.patient_id": "frozen",
  "clinical_order_item.patient_id": "frozen",
  // Prescriptions (slice 6): they follow the visit, so they stay on the record they were written for.
  "prescription.patient_id": "frozen",
  "prescription_line.patient_id": "frozen",
  // Visit outcomes, referrals and admission requests (slice 7): they follow the visit, so they stay on the record they were written for.
  "visit_outcome.patient_id": "frozen",
  "opd_referral.patient_id": "frozen",
  "admission_request.patient_id": "frozen",
  // Appointments (slice 18): an appointment keeps the record it was made for (a merged record's appointment is read through the merge; check-in
  // may link the survivor's visit, which the guard checks against the family); a caller not yet registered has no patient until check-in.
  "opd_appointment.patient_id": "frozen",
  // OPD dispensing (slice 8): a dispense follows the visit; the registers are legal records of what was handed to whom (names kept as written).
  "dispense.patient_id": "frozen",
  "h1_register.patient_id": "frozen",
  "narcotic_register.patient_id": "frozen",
  // Laboratory (slice 11): samples, results and critical values follow the visit; released report versions are frozen by design
  // (insert-only, no patient column), so they are read through merged_into_id like the rest.
  "lab_sample.patient_id": "frozen",
  "lab_result.patient_id": "frozen",
  "lab_critical_entry.patient_id": "frozen",
  // Radiology (slice 12): bookings (the study) and critical entries follow the visit; report versions are frozen (no patient column).
  "rad_booking.patient_id": "frozen",
  "rad_critical_entry.patient_id": "frozen",
  // Emergency (slice 14): a case and its disposition follow the encounter, so they stay on the record they were written for.
  "ed_case.patient_id": "frozen",
  "ed_disposition.patient_id": "frozen",
  // Portal admissions (slice 16): an admission, its bed stays and its encounter belong to the record they were made on (an open one continues after a merge).
  "admission.patient_id": "frozen",
  // Ward care (slice 19): a round note is a signed clinical record of the admission; it stays on the record it was written for and is read through the merged family.
  "ip_round_note.patient_id": "frozen",
  // Slice 19, nursing: signed clinical records of an admission, frozen like the round notes, read through the merged family.
  "ip_observation.patient_id": "frozen",
  "ip_fluid_entry.patient_id": "frozen",
  // Slice 23, the ICU stay: the ICU part of an hourly entry and a device episode are signed clinical records of an admission, frozen like the observations.
  "ip_icu_observation.patient_id": "frozen",
  "ip_device_episode.patient_id": "frozen",
  // Slice 24, planned discharge: the advice, the summary versions (signed and frozen) and the clearances are records of the admission they were written for.
  "ip_discharge_advice.patient_id": "frozen",
  "ip_discharge_summary_version.patient_id": "frozen",
  "ip_discharge_clearance.patient_id": "frozen",
  // Slice 24, the inpatient bill: a numbered bill snapshot and a discharge credit are financial records of the admission, frozen like receipts.
  "ip_bill.patient_id": "frozen",
  "ins_case.patient_id": "frozen", // slice 27: an insurance case stays with the stay it was opened for
  "ip_concession.patient_id": "frozen", // slice 28: an inpatient concession stays with the bill it lowered
  "ip_discharge_credit.patient_id": "frozen",
  // Slice 27: a payer change, a package on an admission and its proposals are financial records of the admission, frozen.
  "ip_payer_change.patient_id": "frozen",
  "ip_admission_package.patient_id": "frozen",
  "ip_package_change.patient_id": "frozen",
  // Slice 24, the gate pass and the end of the stay: records of the admission they were written for, frozen, read through the merged family.
  "ip_gate_pass.patient_id": "frozen",
  "admission_end.patient_id": "frozen",
  // Slice 25, the other ways a stay ends: an end record is a signed clinical record of the admission; a review is the hospital's record of a case.
  "ip_end_record.patient_id": "frozen",
  "case_review.patient_id": "frozen",
  "record_release.patient_id": "frozen", // slice 26: a release request stays with the record it was made for; the log reads the family
  "mrd_chart.patient_id": "frozen", // slice 26: a chart belongs to the stay, which is frozen; the records page reads the family
  "ip_risk_assessment.patient_id": "frozen",
  // Slice 20, medicine orders: a signed order stays on the record it was written for (read through the merged family).
  "ip_med_order.patient_id": "frozen",
  "ip_med_administration.patient_id": "frozen",
  "ot_booking.patient_id": "frozen", // slice 22: a booked operation is a frozen record of what was planned for the stay (its pre-anaesthetic checks and consent follow the booking)
  "ot_case.patient_id": "frozen", // slice 22: an operation case is a frozen record of what was done in the theatre (its checklist, records and charges follow the case)
  "ip_diet_order.patient_id": "frozen", // slice 21: a diet order is a frozen record of what was ordered for the stay
  "ip_handover_note.patient_id": "frozen", // slice 21: a handover note is a frozen record of the shift, like the other ward rows
  // Slice 20, ward dispensing and returns: signed records of what was dispensed, returned and credited stay on the record they were made for.
  "ip_dispense.patient_id": "frozen",
  "pharmacy_non_formulary_use.patient_id": "frozen", // follows the encounter it was approved for
  "ip_med_return.patient_id": "frozen",
  "charge_credit.patient_id": "frozen",
  // Allergies (slice 4, C11): the allergy rows describe the person, so they move to the survivor (a row of a MERGED record moves in the merge and back in a reversal).
  "patient_allergy.patient_id": "repoint",
  // The state row is keyed by the patient (one per record), so it cannot move: the merged record's row stays as written and the survivor's state is recomputed by the merge (slice 15, PM3).
  "patient_allergy_state.patient_id": "frozen",
  // Patient merge (slice 15): a merge, and the proposal that asked for it, say which two records they were about: they stay as written.
  "patient_merge.survivor_id": "frozen",
  "patient_merge.merged_id": "frozen",
  "patient_merge_proposal.survivor_id": "frozen",
  "patient_merge_proposal.merged_id": "frozen",
  // Alerts (slice 34): an alert is a record of what was raised about a patient (a critical value), written once and never changed (the alert guard), so it stays on the record it was raised for.
  // The spec said repoint; repoint is per-table merge code (allergies only), and a moved alert would break the guard, so it is frozen like the lab critical entry it came from.
  "alert.patient_id": "frozen",
  // Incidents (slice 34): an incident stays on the record the reporter's UHID led to at the time (the survivor of any merge then); it is read through the record it holds, and a moved row would change what the quality team was told.
  "qa_incident.patient_id": "frozen",
  // Feedback and complaints (slice 35): a feedback link, the response it brought and a complaint stay on the record they were made for (the response and link are never changed once written, and a
  // complaint's patient is read through the survivor of a merge, as incidents are); a moved row would change what the department was told.
  "qa_feedback_link.patient_id": "frozen",
  "qa_feedback_response.patient_id": "frozen",
  "qa_complaint.patient_id": "frozen",
});
