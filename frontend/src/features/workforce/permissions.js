// The workforce permissions the screens check (the server checks the same on every request): rosters, staffing norms, attendance, leave and swaps
// (slice 30, Hospital HR 3 to 5). Roster, norm, attendance-read and swap permissions are checked against the roster's scope: the nursing superintendent
// keeps every unit roster, a head of department the rosters of their own department, a unit's nurses read the published roster of their own unit. Screens
// use can(code) for "any grant" and can(code, { hospitalWide: true }) where a route needs the hospital-wide one. "My shifts and leave" needs no permission:
// every login linked to an ACTIVE or NOTICE staff record has it (the server answers 403 no_staff_record to a login with none).
export const WORKFORCE_PERMISSIONS = Object.freeze({
  rosterRead: "hr.roster.read",
  rosterWrite: "hr.roster.write",
  staffingNormSet: "hr.staffing_norm.set",
  attendanceRead: "hr.attendance.read",
  attendanceImport: "hr.attendance.import",
  attendanceMark: "hr.attendance.mark",
  leaveRecord: "hr.leave.record",
  leaveApprove: "hr.leave.approve",
  swapApprove: "hr.swap.approve",
  // Training, renewals and exit (slice 31, Hospital HR 6 to 8). My training needs no permission. Scope is checked by the server (a head of department:
  // their department; the nursing superintendent: nursing staff). exitClear also needs a role of the item hospital-wide, which the server checks.
  trainingRead: "hr.training.read",
  trainingManage: "hr.training.manage",
  renewalRead: "hr.renewal.read",
  renewalAcknowledge: "hr.renewal.acknowledge",
  exitManage: "hr.exit.manage",
  exitRead: "hr.exit.read",
  exitClear: "hr.exit.clear",
});

/**
 * Who sees the Staffing norms screen: the keepers of norms (hr.staffing_norm.set, any grant), the roster keepers (hr.roster.write, any grant) and the
 * hospital-wide readers of attendance (HR, the superintendents). A nurse who only reads her unit's published roster does not: the spec gives norms to the keepers.
 * The server narrows what is listed.
 */
export function mayReadNorms(can) {
  return can(WORKFORCE_PERMISSIONS.staffingNormSet) || can(WORKFORCE_PERMISSIONS.rosterWrite) || can(WORKFORCE_PERMISSIONS.attendanceRead, { hospitalWide: true });
}
