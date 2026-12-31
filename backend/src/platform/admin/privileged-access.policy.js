// Constants and summary builder for platform.privileged_access (spec section
// 10): granting a privileged role, or resetting the password or two-step login
// of a privileged login, requires a second IT administrator's approval.
export const PRIVILEGED_ACCESS_KIND = "platform.privileged_access";

export const PRIVILEGED_ACTION = Object.freeze({
  GRANT_ROLE: "GRANT_ROLE",
  RESET_PASSWORD: "RESET_PASSWORD",
  RESET_TWO_STEP: "RESET_TWO_STEP",
});

/**
 * Builds the short summary stored on approval_request (<= 200 chars, clean
 * text, no 10-digit run). Never includes passwords or secrets.
 */
export function createPrivilegedSummary({ action, targetUsername, roleName = null, unitCode = null }) {
  let raw;
  switch (action) {
    case PRIVILEGED_ACTION.GRANT_ROLE:
      raw = `Give ${roleName ?? "role"}${unitCode ? ` (${unitCode})` : ""} to ${targetUsername}`;
      break;
    case PRIVILEGED_ACTION.RESET_PASSWORD:
      raw = `Reset password of ${targetUsername}`;
      break;
    case PRIVILEGED_ACTION.RESET_TWO_STEP:
      raw = `Reset two-step login of ${targetUsername}`;
      break;
    default:
      throw new TypeError(`Unknown privileged action: ${action}`);
  }
  return raw.slice(0, 200).trim();
}
