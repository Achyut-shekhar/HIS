// TanStack Query keys of the administration feature (staff records from
// /hr, logins and roles from /admin). Every key the feature uses is here, so
// a key is never typed twice. Keys hold fixed words, ids (random UUIDs), a
// status and the list search text (a staff name or number): never a
// password, a code, anything from a one-time password dialog, or a
// professional registration's council or number (only the staff id).
//
// Everything under ["admin"] lives in memory only and is emptied by
// queryClient.clear() when the session ends.
const ALL = Object.freeze(["admin"]);

export const adminKeys = Object.freeze({
  all: ALL,
  /** Every staff list (the prefix of staffList). */
  staffLists: Object.freeze([...ALL, "staff-list"]),
  /** GET /hr/staff?q=&status=: one search, page by page. */
  staffList: ({ q = null, status = null } = {}) => Object.freeze([...ALL, "staff-list", Object.freeze({ q, status })]),
  /** GET /hr/staff/:id: one staff record. */
  staff: (id) => Object.freeze([...ALL, "staff", id]),
  /** GET /hr/designations: every designation, with the roles it suggests. */
  designations: Object.freeze([...ALL, "designations"]),
  /** GET /hr/staff/:id/registrations: one staff member's professional registrations, newest first. */
  registrations: (staffId) => Object.freeze([...ALL, "registrations", staffId]),
  /** GET /hr/departments: active departments. */
  departments: Object.freeze([...ALL, "departments"]),
  /** Every login list (the prefix of loginList). */
  loginLists: Object.freeze([...ALL, "login-list"]),
  /** GET /admin/users?q=&status=: one search, page by page. */
  loginList: ({ q = null, status = null } = {}) => Object.freeze([...ALL, "login-list", Object.freeze({ q, status })]),
  /** Every login's page (the prefix of login). */
  logins: Object.freeze([...ALL, "login"]),
  /** GET /admin/users/:id: one login with its grants, sessions and recent activity. */
  login: (id) => Object.freeze([...ALL, "login", id]),
  /** GET /admin/roles: every role a login can be given. */
  roles: Object.freeze([...ALL, "roles"]),
  /** GET /admin/units: active units, for a grant limited to one. */
  units: Object.freeze([...ALL, "units"]),
});

export const adminMutationKeys = Object.freeze({
  createDepartment: Object.freeze([...ALL, "create-department"]),
  createStaff: Object.freeze([...ALL, "create-staff"]),
  updateStaff: (id) => Object.freeze([...ALL, "update-staff", id]),
  createLogin: Object.freeze([...ALL, "create-login"]),
  loginAction: (id) => Object.freeze([...ALL, "login-action", id]),
  grantRole: (id) => Object.freeze([...ALL, "grant-role", id]),
  revokeGrant: (id) => Object.freeze([...ALL, "revoke-grant", id]),
  createRegistration: (staffId) => Object.freeze([...ALL, "create-registration", staffId]),
  revokeRegistration: (staffId) => Object.freeze([...ALL, "revoke-registration", staffId]),
});
