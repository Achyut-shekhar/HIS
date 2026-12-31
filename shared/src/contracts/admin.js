// Request schemas for /api/v1/admin (staff logins, their sessions and role
// grants), shared by the API (validation) and the web app (form checks), so a
// rule is written once. Every object is strict: an unknown key (password,
// kind, userId, ...) is a 422, never silently dropped. Messages never repeat
// the typed value. Nobody chooses a password here: creating a login and
// resetting one return a one-time password made by the server (D4).
import { z } from "zod";
import { emptyRequest, hold, listCursor, orNull, searchText, uuid } from "./common.js";

/** Every login status (the database enum platform_user_status). */
export const USER_STATUSES = Object.freeze(["ACTIVE", "LOCKED", "DISABLED"]);
/** Usernames nobody may take: they look like the system's own or invite guessing. */
export const RESERVED_USERNAMES = Object.freeze(["admin", "root", "system", "support", "test"]);
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;
/**
 * Why a login is disabled: a code, never free text, so it can be kept in the
 * security event (whose detail holds ids and codes only) and shown in plain words.
 */
export const DISABLE_REASONS = Object.freeze(["LEFT_HOSPITAL", "LONG_LEAVE", "SECURITY_CONCERN", "OTHER"]);

// ---- Username: checked as typed (ASCII only), then lower-cased, so Unicode
// case mapping can never turn another character into a-z (the Kelvin sign
// lower-cases to k). Stored as ^[a-z][a-z0-9._-]*$, 3 to 32 characters.
const USERNAME_MESSAGE = `A username has ${USERNAME_MIN_LENGTH} to ${USERNAME_MAX_LENGTH} letters, digits, dots, hyphens or underscores, and starts with a letter`;
export const newUsername = z
  .string({ error: USERNAME_MESSAGE })
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9._-]{2,31}$/, hold(USERNAME_MESSAGE))
  .overwrite((s) => s.toLowerCase())
  .refine((s) => !RESERVED_USERNAMES.includes(s), "This username is reserved; choose another");

// ---- Grant expiry: an instant with its offset (what Date#toISOString gives).
// The server checks it is in the future.
const EXPIRY_MESSAGE = "Enter the end as a date and time, such as 2027-03-31T18:30:00Z";
const expiresAt = z.iso.datetime({ offset: true, error: EXPIRY_MESSAGE });

// ---- Lists and ids

/** GET /admin/users?q=&status=&cursor=: q is part of a username or a name; blank means no search. */
export const loginListQuery = z
  .object({
    q: orNull(searchText).optional(),
    status: z.enum(USER_STATUSES, { error: "Choose ACTIVE, LOCKED or DISABLED" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict();

/** /admin/users/:id and its actions. */
export const loginIdParams = z.object({ id: uuid("Not a valid login id") }).strict();
/** POST /admin/users/:id/sessions/:sessionId/end. */
export const loginSessionParams = z.object({ id: uuid("Not a valid login id"), sessionId: uuid("Not a valid session id") }).strict();
/** POST /admin/users/:id/grants/:grantId/revoke. */
export const loginGrantParams = z.object({ id: uuid("Not a valid login id"), grantId: uuid("Not a valid grant id") }).strict();

// ---- Bodies

/** POST /admin/users: a login for a staff member (ACTIVE or NOTICE, without one). Answers { user, oneTimePassword } once. */
export const createLoginRequest = z
  .object({
    staffId: uuid("Choose the staff member"),
    username: newUsername,
  })
  .strict();

/** POST /admin/users/:id/disable. */
export const disableLoginRequest = z
  .object({ reason: z.enum(DISABLE_REASONS, { error: "Choose why this login is disabled" }) })
  .strict();

/** POST /admin/users/:id/reset-password: no fields. Answers { oneTimePassword } once. */
export const resetPasswordRequest = emptyRequest;
/** POST /admin/users/:id/enable: no fields. */
export const enableLoginRequest = emptyRequest;
/** POST /admin/users/:id/unlock: no fields. */
export const unlockLoginRequest = emptyRequest;
/** POST /admin/users/:id/end-sessions: no fields. */
export const endSessionsRequest = emptyRequest;
/** POST /admin/users/:id/sessions/:sessionId/end: no fields. */
export const endSessionRequest = emptyRequest;
/** POST /admin/users/:id/reset-mfa: no fields. */
export const resetMfaRequest = emptyRequest;

/** POST /admin/users/:id/grants: a role hospital-wide (unitId null) or for one unit, optionally until expiresAt. */
export const grantRoleRequest = z
  .object({
    roleId: uuid("Choose the role"),
    unitId: orNull(uuid("Choose the unit")).default(null),
    expiresAt: orNull(expiresAt).default(null),
  })
  .strict();

/** POST /admin/users/:id/grants/:grantId/revoke: no fields. */
export const revokeGrantRequest = emptyRequest;
