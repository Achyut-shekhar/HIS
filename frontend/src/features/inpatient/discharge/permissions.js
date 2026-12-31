// The discharge permissions the Discharge tab checks (the server checks the same on every request and says what this user may do on
// this admission in `youCan`). Advise, summary and nurse clearance are per unit or department; the pharmacy clearance is hospital-wide.
export const DISCHARGE_PERMISSIONS = Object.freeze({
  read: "inpatient.discharge.read",
  advise: "inpatient.discharge.advise",
  summaryWrite: "inpatient.discharge.summary.write",
  summarySign: "inpatient.discharge.summary.sign",
  clearanceNursing: "inpatient.discharge.clearance.nursing",
  clearancePharmacy: "inpatient.discharge.clearance.pharmacy",
  gatePassIssue: "inpatient.gate_pass.issue",
  departureRecord: "inpatient.departure.record",
});
