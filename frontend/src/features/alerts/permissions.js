// The alert permissions the screens check (the server checks the same on every request). The bell, My alerts and acknowledging need no permission: every login
// linked to a staff record has them (the server answers 403 no_staff_record to one without).
// - readAll: All alerts, the alert page of anyone's alert, Acknowledgement times and the read-only Alert times. It does not give the right to acknowledge.
// - settingsManage: Change on Alert times.
export const ALERTS_PERMISSIONS = Object.freeze({
  readAll: "alerts.read_all",
  settingsManage: "alerts.settings.manage",
});

// Open on an alert goes to a screen with its own guard. The lab and radiology critical list is shown only to these permissions (the same set as its route),
// so a doctor or head of department who may only acknowledge is not sent to a "no access" panel. Any other path is open to every login.
const CRITICAL_LIST_PATH = "/lab/critical";
const CRITICAL_LIST_CODES = Object.freeze(["lab.critical.record", "lab.critical.oversee", "radiology.critical.record"]);
export const mayOpenAlertPath = (can, path) => Boolean(path) && (path !== CRITICAL_LIST_PATH || CRITICAL_LIST_CODES.some((c) => can(c)));
