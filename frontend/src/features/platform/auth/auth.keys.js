// TanStack Query keys of the auth feature. Every key the feature uses is
// here, so a key is never typed twice. No key ever holds a password, a code,
// a recovery code or a two-step secret: those live only in a mutation's
// variables or result (gcTime 0) and in the dialog showing them.
export const authKeys = Object.freeze({
  /** GET /auth/me: who is logged in, their permissions, roles and two-step login state. */
  me: Object.freeze(["auth", "me"]),
  /** GET /auth/mfa: { enrolled, required, recoveryCodesLeft }. */
  mfa: Object.freeze(["auth", "mfa"]),
  /**
   * GET /demo-logins on a demo copy only: { password, logins }. That password is the demo's, shown on the login screen on
   * purpose (decision 0043); it is still forgotten as soon as the login screen is gone (gcTime 0).
   */
  demoLogins: Object.freeze(["auth", "demo-logins"]),
});

export const authMutationKeys = Object.freeze({
  login: Object.freeze(["auth", "login"]),
  loginVerify: Object.freeze(["auth", "login-verify"]),
  changePassword: Object.freeze(["auth", "change-password"]),
  logout: Object.freeze(["auth", "logout"]),
  reauth: Object.freeze(["auth", "reauth"]),
  enrolStart: Object.freeze(["auth", "mfa", "enrol-start"]),
  enrolConfirm: Object.freeze(["auth", "mfa", "enrol-confirm"]),
  recoveryCodes: Object.freeze(["auth", "mfa", "recovery-codes"]),
});
