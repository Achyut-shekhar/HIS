// Synthetic administration data for frontend tests: made-up staff, logins,
// roles and units. Shapes are the ones admin.queries.js reads.
import { me } from "../../test/render.jsx";

/** A fixed-format v4 UUID ending in `tail` (hex digits). */
export const uuid = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The demo roles' permissions (backend/src/platform/seed/platform-seed.js).
export const IT_ADMIN = Object.freeze(["platform.users.read", "platform.users.manage", "platform.roles.manage", "platform.audit.read", "hr.staff.read", "hr.department.manage"]);
export const HR_MANAGER = Object.freeze(["hr.staff.read", "hr.staff.manage", "hr.registration.verify", "platform.users.read"]);
export const HR_EXECUTIVE = Object.freeze(["hr.staff.read", "hr.staff.manage"]);

export const IT_ROLE = Object.freeze({ code: "it_admin", name: "IT administrator", unit: null });
export const HR_ROLE = Object.freeze({ code: "hr_manager", name: "HR manager", unit: null });
export const HR_EXEC_ROLE = Object.freeze({ code: "hr_executive", name: "HR executive", unit: null });

/** GET /auth/me for an IT administrator with two-step login set up. */
export const meItAdmin = (opts = {}) => me(IT_ADMIN, { roles: [IT_ROLE], mfa: { enrolled: true, required: true }, ...opts });
/** GET /auth/me for an HR manager. */
export const meHrManager = (opts = {}) => me(HR_MANAGER, { roles: [HR_ROLE], ...opts });
/** GET /auth/me for an HR executive. */
export const meHrExecutive = (opts = {}) => me(HR_EXECUTIVE, { roles: [HR_EXEC_ROLE], ...opts });

export const DESIGNATIONS = Object.freeze([
  {
    id: uuid("de1"),
    code: "MEDICAL_OFFICER",
    name: "Medical officer",
    active: true,
    suggestedRoles: [{ code: "doctor", name: "Doctor" }],
  },
  { id: uuid("de2"), code: "CASHIER", name: "Cashier", active: true, suggestedRoles: [{ code: "cashier", name: "Cashier" }] },
  { id: uuid("de3"), code: "OLD_DESK", name: "Old desk", active: false, suggestedRoles: [] },
]);

export const DEPARTMENTS = Object.freeze([
  { id: uuid("dd1"), code: "MEDICINE", name: "Medicine" },
  { id: uuid("dd2"), code: "ACCOUNTS", name: "Accounts" },
]);

const role = (o) => ({ permissions: [], requiresTwoFactor: false, clinical: false, requiredProfession: null, grantNeedsApproval: false, ...o });
export const ROLES = Object.freeze([
  role({ id: uuid("c01"), code: "cashier", name: "Cashier", description: "Takes payments" }),
  role({ id: uuid("c02"), code: "doctor", name: "Doctor", description: "Sees patients", clinical: true, requiredProfession: "MEDICAL" }),
  role({ id: uuid("c03"), code: "it_admin", name: "IT administrator", description: "Runs logins", requiresTwoFactor: true, grantNeedsApproval: true }),
  role({ id: uuid("c04"), code: "billing_head", name: "Billing head", description: "Approves prices", grantNeedsApproval: true }),
  role({ id: uuid("c05"), code: "pharmacist", name: "Pharmacist", description: "Dispenses medicines", clinical: true, requiredProfession: "PHARMACY" }),
]);

export const UNITS = Object.freeze([
  { id: uuid("f01"), code: "WARD3", name: "Zqward three", kind: "WARD", department: null },
  { id: uuid("f02"), code: "OPD1", name: "Zqopd one", kind: "OPD", department: null },
]);

/** A StaffSummary & { version }. */
export function staff(overrides = {}) {
  return {
    id: uuid("5a1"),
    employeeNo: "ZQ-0101",
    fullName: "Zqmeena Zqpatel",
    designation: { id: DESIGNATIONS[0].id, code: "MEDICAL_OFFICER", name: "Medical officer" },
    department: { id: DEPARTMENTS[0].id, code: "MEDICINE", name: "Medicine" },
    status: "ACTIVE",
    joinedOn: "2026-11-02",
    login: null,
    version: 3,
    ...overrides,
  };
}

/** A LoginDetail (GET /admin/users/:id user). */
export function login(overrides = {}) {
  const s = staff();
  return {
    id: uuid("1a1"),
    username: "zqmeena.zqpatel",
    displayName: s.fullName,
    status: "ACTIVE",
    lockedOut: false,
    staff: { id: s.id, employeeNo: s.employeeNo, fullName: s.fullName, status: "ACTIVE", designation: s.designation, department: s.department },
    roles: [{ code: "doctor", name: "Doctor", unit: null, notInEffect: null }],
    mfa: { enrolled: false, required: false },
    lastLoginAt: "2026-12-14T04:30:00.000Z",
    activeSessions: 1,
    version: 2,
    mustChangePassword: false,
    passwordChangedAt: null,
    privileged: false,
    pendingRequests: [],
    // Current registrations only: profession and last valid day (no council or number).
    registrations: [{ profession: "MEDICAL", validUntil: "2099-12-31" }],
    grants: [
      {
        id: uuid("9a1"),
        role: { id: ROLES[1].id, code: "doctor", name: "Doctor", requiresTwoFactor: false, clinical: true, requiredProfession: "MEDICAL" },
        unit: null,
        expiresAt: null,
        expired: false,
        revokedAt: null,
        grantedAt: "2026-12-01T04:30:00.000Z",
        grantedBy: { id: uuid("e1"), username: "zqit", displayName: "Zqit Admin" },
        notInEffect: null,
      },
    ],
    sessions: [{ id: uuid("5e5"), startedAt: "2026-12-14T04:30:00.000Z", lastSeenAt: "2026-12-14T05:00:00.000Z", ip: "10.0.0.7", userAgent: "Zqbrowser 1.0" }],
    recentEvents: [
      { kind: "login_success", occurredAt: "2026-12-14T04:30:00.000Z" },
      { kind: "some_future_kind", occurredAt: "2026-12-13T04:30:00.000Z" },
    ],
    ...overrides,
  };
}

/** A Registration (GET /hr/staff/:id/registrations): a verified MEDICAL one of staff(), entered under its name, unless overridden. */
export function registration(overrides = {}) {
  return {
    id: uuid("7e1"),
    staffId: uuid("5a1"),
    profession: "MEDICAL",
    registeredName: staff().fullName,
    council: "Zqstate Medical Council",
    registrationNo: "ZQMC/2019/04417",
    registeredOn: "2019-06-03",
    validUntil: "2099-06-02",
    status: "VERIFIED",
    current: true,
    expiringSoon: false,
    enteredAt: "2026-12-01T04:30:00.000Z",
    enteredBy: { id: uuid("e5"), displayName: "Zqhr Executive" },
    verifiedAt: "2026-12-02T04:30:00.000Z",
    verifiedBy: { id: uuid("e6"), displayName: "Zqhr Manager" },
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
    revokeNote: null,
    approvalId: uuid("a71"),
    ...overrides,
  };
}

/** A list page reply: { data, nextCursor }. */
export const page = (data, nextCursor = null) => ({ status: 200, body: { data, nextCursor } });

/** The replies the admin screens read, for a test to add to. */
export function adminReads({ staffRecord = staff(), loginDetail = login(), registrations = [] } = {}) {
  return {
    "GET /hr/designations": { body: { data: DESIGNATIONS } },
    [`GET /hr/staff/${staffRecord.id}/registrations`]: { body: { data: registrations } },
    "GET /hr/departments": { body: { data: DEPARTMENTS } },
    "GET /admin/roles": { body: { data: ROLES } },
    "GET /admin/units": { body: { data: UNITS } },
    "GET /hr/staff": page([staffRecord]),
    [`GET /hr/staff/${staffRecord.id}`]: { body: { staff: staffRecord } },
    "GET /admin/users": page([loginDetail]),
    "GET /admin/users?status=LOCKED": page([]),
    [`GET /admin/users/${loginDetail.id}`]: { body: { user: loginDetail } },
  };
}
