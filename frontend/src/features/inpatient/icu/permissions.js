// The permissions of the ICU stay (slice 23) that the chart's ICU and Devices tabs check; the server checks the same on every request and
// says what this user may do on this admission in each answer's `youCan`. All four are per unit (a nurse's or ICU doctor's units).
export const ICU_PERMISSIONS = Object.freeze({
  record: "inpatient.icu.chart.record",
  deviceRecord: "inpatient.device.record",
  boardRead: "inpatient.icu.board.read",
  deviceDaysRead: "inpatient.device_days.read",
});
