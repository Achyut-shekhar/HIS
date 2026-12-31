// The administration feature's server state (staff records from /hr, logins,
// roles and sessions from /admin), all through TanStack Query. Screens use
// these hooks and never call api() themselves.
//
// - Reads are useQuery, or useInfiniteQuery for the lists (50 a page).
// - Every write is a useMutation, never retried on its own. Sensitive ones
//   (D6: creating a login, every login action, granting and revoking) are
//   wrapped in withReauth: on reauth_required the re-authentication dialog
//   asks for the password (and code), then the same request is sent once
//   more, with the same Idempotency-Key where it has one.
// - One-time passwords: creating a login and resetting a password answer
//   with one. It stays only in that mutation's result (gcTime 0): never in a
//   query (nothing here calls setQueryData with it), a key, a URL or storage.
//   The screen resets the mutation when its dialog closes, and it is gone.
//
// Response shapes, as this file reads them (spec section 4 leaves the exact
// field names open; the login shapes follow backend/src/platform/admin/
// admin.view.js; this is the one place to change them):
// - GET /hr/staff -> { data: StaffSummary[], nextCursor }, where StaffSummary is
//   { id, employeeNo, fullName, designation: { id, code, name },
//   department: null | { id, code, name }, status, joinedOn,
//   login: null | { id, username, status } }.
// - GET /hr/staff/:id, POST /hr/staff (201), PATCH /hr/staff/:id -> { staff: StaffSummary & { version } }.
// - GET /hr/designations -> { data: [{ id, code, name, active, suggestedRoles: [{ code, name }] }] }.
// - GET /hr/departments, GET /admin/units -> { data: [{ id, code, name }] }.
// - GET /admin/users -> { data: LoginSummary[], nextCursor }, where LoginSummary is
//   { id, username, displayName, status, lockedOut, staff: null | { id, employeeNo,
//   fullName, status, designation: { id, code, name }, department }, roles: [{ code, name }],
//   mfa: { enrolled, required }, lastLoginAt, activeSessions }.
// - GET /admin/users/:id -> { user: LoginSummary & { version, mustChangePassword,
//   grants: [{ id, role: { id, code, name, requiresTwoFactor, clinical, requiredProfession },
//   unit: null | { id, code, name }, expiresAt, expired, revokedAt, grantedAt,
//   grantedBy: null | { id, username, displayName }, notInEffect: null | "registration" }],
//   registrations: [{ profession, validUntil }] (current ones only: no council or number),
//   sessions: [{ id, startedAt, lastSeenAt, ip, userAgent }],
//   recentEvents: [{ kind, occurredAt }] } }.
// - POST /admin/users -> 201 { user: LoginSummary, oneTimePassword };
//   POST /admin/users/:id/reset-password -> { oneTimePassword }; the other
//   actions, grants and revokes: any body (not read).
// - GET /admin/roles -> { data: [{ id, code, name, description, permissions: [{ code, words }], requiresTwoFactor, clinical,
//   requiredProfession: null | "MEDICAL" | "NURSING" | "PHARMACY", grantNeedsApproval }] }.
//   A grant of a role with a requiredProfession is refused without a current
//   verified registration of it: 409 registration_required { profession }.
//
// Privileged changes need a second IT administrator (spec section 10):
// - LoginDetail also has privileged (it holds a live grant of a role whose
//   grantNeedsApproval is true) and pendingRequests: [{ id, action:
//   "GRANT_ROLE" | "RESET_PASSWORD" | "RESET_TWO_STEP", createdAt,
//   requestedBy: null | { id, username, displayName } }].
// - Granting such a role, and resetting the password or two-step login of a
//   privileged login, answer 202 { approval: { id, status: "PENDING" } }:
//   nothing has changed yet, and there is no one-time password. sentForApproval()
//   tells the two answers apart. A request already waiting for the same login
//   and action is a 409 conflict whose problem carries approvalId;
//   waitingRequestId() reads it.
//
// Professional registrations (spec phase-0-professional-registration.md, section 4):
// - GET /hr/staff/:id/registrations -> { data: Registration[] }, newest first, where
//   Registration is { id, staffId, profession, council, registrationNo, registeredOn,
//   validUntil, status, current, expiringSoon, enteredAt, enteredBy: { id, displayName },
//   verifiedAt, verifiedBy, revokedAt, revokedBy (each null | { id, displayName }),
//   revokeReason, revokeNote, approvalId }.
// - POST /hr/staff/:id/registrations (Idempotency-Key) -> 201 { registration,
//   approval: { id, status: "PENDING" } }: nothing counts until a second person
//   approves the request. One already waiting for the same profession is a 409
//   conflict whose problem carries approvalId (waitingRequestId).
// - POST /hr/staff/:id/registrations/:registrationId/revoke { reason, note } ->
//   { registration }; needs the password confirmed recently (D6).
// The council and number travel only in bodies, never in a URL or a key.
//
// Nothing here is persisted: the cache is in memory, and is cleared when the
// session ends.
import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PROBLEM } from "@his/shared/problems";
import { api } from "../../shared/api.js";
import { approvalKeys } from "../platform/approvals/index.js";
import { FORGET_AT_ONCE, useConfirmIdentity, withReauth } from "../platform/auth/index.js";
import { adminKeys, adminMutationKeys } from "./admin.keys.js";

// The server accepts only UUID v4 keys (and approval request ids are v4 too).
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The approval request a write was turned into (202 { approval: { id, status } }),
 * or null when the write was done at once. Only a well-formed id counts: it
 * goes into a link.
 */
export function sentForApproval(result) {
  const approval = result?.approval;
  return approval && typeof approval.id === "string" && UUID_V4.test(approval.id) ? { id: approval.id, status: approval.status ?? "PENDING" } : null;
}

/**
 * For a 409 conflict on a grant, a reset or a new registration (a request for
 * the same login and action, or the same staff member and profession, is
 * already waiting): that request's id (the problem's approvalId), else null.
 * Only a UUID is returned: it goes into a link.
 */
export function waitingRequestId(err) {
  if (err?.code !== PROBLEM.CONFLICT) return null;
  const id = err.problem?.approvalId;
  return typeof id === "string" && UUID_V4.test(id) ? id : null;
}

function needsKey(idempotencyKey) {
  if (typeof idempotencyKey !== "string" || !UUID_V4.test(idempotencyKey)) throw new TypeError("a create needs the attempt's Idempotency-Key (a UUID v4)");
}

/** "?q=..&status=.." from the set values, in this order; "" when none is set. */
function queryString(params) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") search.set(k, v);
  const s = search.toString();
  return s ? `?${s}` : "";
}

const at = (id) => encodeURIComponent(id);

// ---- Staff records (/hr)

/** One staff search: pages of { data: StaffSummary[], nextCursor }. q null lists everyone. */
export function useStaffList({ q = null, status = null } = {}, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: adminKeys.staffList({ q, status }),
    queryFn: ({ pageParam, signal }) => api(`/hr/staff${queryString({ q, status, cursor: pageParam })}`, { signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 30_000,
  });
}

/** One staff record (StaffSummary & { version }). `id` must be a UUID; pass enabled: false for anything else. */
export function useStaff(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.staff(id),
    queryFn: enabled ? ({ signal }) => api(`/hr/staff/${at(id)}`, { signal }).then((r) => r.staff) : skipToken,
    staleTime: 30_000,
  });
}

/** Every designation, with suggestedRoles. */
export function useDesignations({ enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.designations,
    queryFn: enabled ? ({ signal }) => api("/hr/designations", { signal }).then((r) => r.data) : skipToken,
    staleTime: 5 * 60_000,
  });
}

/** Active departments. */
export function useDepartments({ enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.departments,
    queryFn: enabled ? ({ signal }) => api("/hr/departments", { signal }).then((r) => r.data) : skipToken,
    staleTime: 5 * 60_000,
  });
}

/** POST /hr/departments: mutate({ body, idempotencyKey }) -> the created { id, code, name }. */
export function useCreateDepartment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: adminMutationKeys.createDepartment,
    mutationFn: ({ body, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return api("/hr/departments", { method: "POST", body, idempotencyKey }).then((r) => r.department);
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: adminKeys.departments }),
        // Billing's catalogue form reads the same active departments under billingKeys.departments.
        queryClient.invalidateQueries({ queryKey: ["billing", "departments"] }),
      ]),
  });
}

/** POST /hr/staff: mutate({ body, idempotencyKey }) -> the new record. */
export function useCreateStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: adminMutationKeys.createStaff,
    mutationFn: ({ body, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return api("/hr/staff", { method: "POST", body, idempotencyKey }).then((r) => r.staff);
    },
    onSuccess: (staff) => {
      queryClient.setQueryData(adminKeys.staff(staff.id), staff);
      return queryClient.invalidateQueries({ queryKey: adminKeys.staffLists });
    },
  });
}

/** PATCH /hr/staff/:id: mutate({ body }) -> the saved record. The body's version makes a stale edit fail safely (409). */
export function useUpdateStaff(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: adminMutationKeys.updateStaff(id),
    mutationFn: ({ body }) => api(`/hr/staff/${at(id)}`, { method: "PATCH", body }).then((r) => r.staff),
    onSuccess: (staff) => {
      queryClient.setQueryData(adminKeys.staff(staff.id), staff);
      // Logins show the staff member's name and designation. A professional
      // registration counts only under the name it was entered with, so a
      // rename changes the registrations' statuses and which roles are in effect.
      return Promise.all(
        [adminKeys.staffLists, adminKeys.loginLists, adminKeys.logins, adminKeys.registrations(staff.id)].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    },
  });
}

// ---- Professional registrations (/hr/staff/:id/registrations)

/** One staff member's registrations (Registration[], newest first). `staffId` must be a UUID; pass enabled: false for anything else. */
export function useRegistrations(staffId, { enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.registrations(staffId),
    queryFn: enabled ? ({ signal }) => api(`/hr/staff/${at(staffId)}/registrations`, { signal }).then((r) => r.data ?? []) : skipToken,
    staleTime: 30_000,
  });
}

/** After a registration changes: the staff member's list, every login's page and the login lists (registrations and roles in effect). */
function afterRegistrationChange(queryClient, staffId, extra = []) {
  return Promise.all(
    [adminKeys.registrations(staffId), adminKeys.logins, adminKeys.loginLists, ...extra].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

/**
 * POST /hr/staff/:id/registrations: mutate({ body, idempotencyKey }) ->
 * { registration, approval }: sent for verification by a second person
 * (sentForApproval reads the request). Entering needs no fresh password; if
 * the server ever asks, the re-authentication dialog does and the same
 * request (same key) is sent once more.
 */
export function useCreateRegistration(staffId) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: adminMutationKeys.createRegistration(staffId),
    mutationFn: ({ body, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return withReauth(() => api(`/hr/staff/${at(staffId)}/registrations`, { method: "POST", body, idempotencyKey }), confirmIdentity).then((r) => r ?? {});
    },
    onSuccess: () => afterRegistrationChange(queryClient, staffId, [approvalKeys.inbox, approvalKeys.mine()]),
    // A conflict: one is already waiting (the list shows it), or the staff record changed.
    onError: (err) => (err?.code === PROBLEM.CONFLICT ? afterRegistrationChange(queryClient, staffId, [adminKeys.staff(staffId)]) : undefined),
  });
}

/**
 * POST /hr/staff/:id/registrations/:registrationId/revoke:
 * mutate({ registrationId, body: { reason, note } }) -> { registration }.
 * Needs the password confirmed recently (D6).
 */
export function useRevokeRegistration(staffId) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: adminMutationKeys.revokeRegistration(staffId),
    mutationFn: ({ registrationId, body }) =>
      withReauth(() => api(`/hr/staff/${at(staffId)}/registrations/${at(registrationId)}/revoke`, { method: "POST", body }), confirmIdentity).then((r) => r ?? {}),
    onSuccess: () => afterRegistrationChange(queryClient, staffId),
    onError: (err) => (err?.code === PROBLEM.CONFLICT || err?.code === PROBLEM.NOT_FOUND ? afterRegistrationChange(queryClient, staffId) : undefined),
  });
}

// ---- Logins, roles and sessions (/admin)

/** One login search: pages of { data: LoginSummary[], nextCursor }. q null lists every staff login. */
export function useLoginList({ q = null, status = null } = {}, { enabled = true } = {}) {
  return useInfiniteQuery({
    queryKey: adminKeys.loginList({ q, status }),
    queryFn: ({ pageParam, signal }) => api(`/admin/users${queryString({ q, status, cursor: pageParam })}`, { signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    staleTime: 30_000,
  });
}

/** The locked logins (first page), for the home page's count. */
export function useLockedLogins({ enabled = true } = {}) {
  return useLoginList({ status: "LOCKED" }, { enabled });
}

/** One login (LoginDetail) with roles, grants, registrations, sessions and recentEvents (each [] when absent). `id` must be a UUID. */
export function useLoginDetail(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.login(id),
    queryFn: enabled
      ? ({ signal }) =>
          api(`/admin/users/${at(id)}`, { signal }).then(({ user }) => ({
            ...user,
            roles: user.roles ?? [],
            grants: user.grants ?? [],
            registrations: user.registrations ?? [],
            sessions: user.sessions ?? [],
            recentEvents: user.recentEvents ?? [],
            privileged: user.privileged === true,
            pendingRequests: user.pendingRequests ?? [],
          }))
      : skipToken,
    staleTime: 15_000,
  });
}

/** Every role a login can be given. */
export function useRoles({ enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.roles,
    queryFn: enabled ? ({ signal }) => api("/admin/roles", { signal }).then((r) => r.data) : skipToken,
    staleTime: 5 * 60_000,
  });
}

/** Active units. */
export function useUnits({ enabled = true } = {}) {
  return useQuery({
    queryKey: adminKeys.units,
    queryFn: enabled ? ({ signal }) => api("/admin/units", { signal }).then((r) => r.data) : skipToken,
    staleTime: 5 * 60_000,
  });
}

/** After a write on login `id`: its page and the lists read again; the approvals lists too when it was sent for approval. */
function afterLoginChange(queryClient, id, result) {
  const keys = [adminKeys.login(id), adminKeys.loginLists];
  if (sentForApproval(result)) keys.push(approvalKeys.inbox, approvalKeys.mine());
  return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/**
 * A conflict means a request is already waiting, and registration_required
 * that the staff member's registrations changed: the login's page reads its
 * waiting requests and registrations again.
 */
function afterConflict(queryClient, id, err) {
  if (err?.code === PROBLEM.CONFLICT || err?.code === PROBLEM.REGISTRATION_REQUIRED) return queryClient.invalidateQueries({ queryKey: adminKeys.login(id) });
  return undefined;
}

/**
 * POST /admin/users: mutate({ staffId, username, idempotencyKey }) ->
 * { user, oneTimePassword }. The result holds the one-time password: reset
 * the mutation when its dialog closes.
 */
export function useCreateLogin() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: adminMutationKeys.createLogin,
    gcTime: FORGET_AT_ONCE,
    mutationFn: ({ staffId, username, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return withReauth(() => api("/admin/users", { method: "POST", body: { staffId, username }, idempotencyKey }), confirmIdentity);
    },
    onSuccess: (_result, { staffId }) =>
      Promise.all([adminKeys.staff(staffId), adminKeys.staffLists, adminKeys.loginLists].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
}

/** The login actions and the path each posts to (under /admin/users/:id). */
export const LOGIN_ACTIONS = Object.freeze({
  resetPassword: "reset-password",
  disable: "disable",
  enable: "enable",
  unlock: "unlock",
  endSessions: "end-sessions",
  resetTwoStep: "reset-mfa",
  endSession: "end-session", // one session: sessions/:sessionId/end
});

function actionPath(id, action, sessionId) {
  if (!Object.hasOwn(LOGIN_ACTIONS, action)) throw new TypeError("unknown login action");
  if (action === "endSession") return `/admin/users/${at(id)}/sessions/${at(sessionId)}/end`;
  return `/admin/users/${at(id)}/${LOGIN_ACTIONS[action]}`;
}

/**
 * An action on login `id`: mutate({ action, body?, sessionId? }) -> the
 * server's answer: { oneTimePassword } for resetPassword (reset the mutation
 * when its dialog closes), or, for a reset of a privileged login,
 * { approval: { id, status } } (sentForApproval) and nothing done yet.
 */
export function useLoginAction(id) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: adminMutationKeys.loginAction(id),
    gcTime: FORGET_AT_ONCE,
    mutationFn: ({ action, body = {}, sessionId }) => {
      const path = actionPath(id, action, sessionId);
      return withReauth(() => api(path, { method: "POST", body }), confirmIdentity).then((r) => r ?? {});
    },
    onSuccess: (result) => afterLoginChange(queryClient, id, result),
    onError: (err) => afterConflict(queryClient, id, err),
  });
}

/**
 * POST /admin/users/:id/grants: mutate({ body: { roleId, unitId, expiresAt }, idempotencyKey })
 * -> 201 { grant }, or for a role that needs approval 202 { approval: { id, status } }
 * (sentForApproval) and no grant yet.
 */
export function useGrantRole(id) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: adminMutationKeys.grantRole(id),
    mutationFn: ({ body, idempotencyKey }) => {
      needsKey(idempotencyKey);
      return withReauth(() => api(`/admin/users/${at(id)}/grants`, { method: "POST", body, idempotencyKey }), confirmIdentity).then((r) => r ?? {});
    },
    onSuccess: (result) => afterLoginChange(queryClient, id, result),
    onError: (err) => afterConflict(queryClient, id, err),
  });
}

/** POST /admin/users/:id/grants/:grantId/revoke: mutate({ grantId }). */
export function useRevokeGrant(id) {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: adminMutationKeys.revokeGrant(id),
    mutationFn: ({ grantId }) => withReauth(() => api(`/admin/users/${at(id)}/grants/${at(grantId)}/revoke`, { method: "POST", body: {} }), confirmIdentity),
    onSuccess: () => afterLoginChange(queryClient, id),
  });
}
