// The records permissions the Charts and Records to complete screens check (the server checks the same on every request).
// - chartRead: Charts and the record page, hospital-wide (the medical records officer; the medical superintendent).
// - deficiencyRead: Records to complete (a doctor, an ICU doctor, a head of department or the nursing superintendent: the server narrows to their own).
// Every button on the record page is gated by the answer's youCan flags, not by these codes.
export const RECORDS_CHART_PERMISSIONS = Object.freeze({
  chartRead: "records.chart.read",
  deficiencyRead: "records.deficiency.read",
});
