// Request schemas for /api/v1/hr (staff records and the designation and
// department lists), shared by the API (validation) and the web app (form
// checks), so a rule is written once. Every object is strict: an unknown key
// (status on create, login, userId, ...) is a 422, never silently dropped.
// Messages never repeat the typed value. Rules that need "today" (a joining
// date in the future) or the database (codes and ids that exist) are checked
// by the server after these.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { collapse, HIDDEN, HIDDEN_MESSAGE, hold, listCursor, noteText, orNull, OTHER_NEEDS_NOTE, rowVersion, searchText, uuid } from "./common.js";

/** Every staff status (the database enum hr_staff_status). */
export const STAFF_STATUSES = Object.freeze(["ACTIVE", "NOTICE", "SUSPENDED", "EXITED"]);
/** The statuses HR sets on an edit. EXITED belongs to the staff exit (a later slice). */
export const STAFF_EDIT_STATUSES = Object.freeze(["ACTIVE", "NOTICE", "SUSPENDED"]);

// ---- Employee number: checked as typed (ASCII only), then upper-cased, so
// Unicode case mapping can never turn another character into A-Z (the long s
// upper-cases to S). Stored as ^[A-Z0-9][A-Z0-9-]{1,31}$.
const EMPLOYEE_NO_MESSAGE = "An employee number has 2 to 32 letters, digits or hyphens, and starts with a letter or digit";
export const employeeNumber = z
  .string({ error: EMPLOYEE_NO_MESSAGE })
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,31}$/, hold(EMPLOYEE_NO_MESSAGE))
  .overwrite((s) => s.toUpperCase());

// ---- Full name: the clean-text rule (common.js; the database's
// his_is_clean_text refuses the same characters), 2 to 200 characters, and a
// letter of any script first, so no name looks like a spreadsheet formula
// (=, +, -, @) when staff lists are exported.
const NAME_MISSING = "Enter the full name";
export const staffFullName = z
  .string({ error: NAME_MISSING })
  .overwrite(collapse)
  .min(1, hold(NAME_MISSING))
  .min(2, hold("Use at least 2 characters"))
  .max(200, hold("Use at most 200 characters"))
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .regex(/^\p{L}/u, "Start the name with a letter");

const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const joinedOn = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, DATE_MESSAGE);

const designationId = uuid("Choose the designation");
const departmentId = orNull(uuid("Choose the department"));
const editStatus = z.enum(STAFF_EDIT_STATUSES, { error: "Choose ACTIVE, NOTICE or SUSPENDED" });

/** POST /hr/staff. A new staff member is ACTIVE; the department may be left empty. */
export const createStaffRequest = z
  .object({
    employeeNo: employeeNumber,
    fullName: staffFullName,
    designationId,
    departmentId: departmentId.default(null),
    joinedOn,
  })
  .strict();

/**
 * PATCH /hr/staff/:id: the version the screen showed, and only the fields
 * that change (an absent key means "unchanged"; departmentId: null clears it).
 * The employee number and joining date never change here.
 */
export const updateStaffRequest = z
  .object({
    version: rowVersion,
    fullName: staffFullName.optional(),
    designationId: designationId.optional(),
    departmentId: departmentId.optional(),
    status: editStatus.optional(),
  })
  .strict()
  // Only when everything else is valid, so it never hides the real message.
  .refine((u) => Object.entries(u).some(([k, v]) => k !== "version" && v !== undefined), {
    error: "Change at least one field",
    when: (payload) => payload.issues.length === 0,
  });

/** GET /hr/staff?q=&status=&cursor=: q is an employee number prefix or part of a name; blank means no search. */
export const staffListQuery = z
  .object({
    q: orNull(searchText).optional(),
    status: z.enum(STAFF_STATUSES, { error: "Choose a staff status" }).optional(),
    cursor: listCursor.optional(),
  })
  .strict();

/** GET /hr/staff/:id and PATCH /hr/staff/:id. */
export const staffIdParams = z.object({ id: uuid("Not a valid staff id") }).strict();

// ---- Professional registration (docs/decisions/0005-professional-registration.md).
// HR enters a registration; a second person verifies it through the approvals
// engine; clinical roles need a current verified one.

/** Professions a registration is for (the database enum hr_profession). */
export const PROFESSIONS = Object.freeze(["MEDICAL", "NURSING", "PHARMACY"]);
/** Each profession in words, for screens. */
export const PROFESSION_WORDS = Object.freeze({
  MEDICAL: "Medical (doctor)",
  NURSING: "Nursing",
  PHARMACY: "Pharmacy",
});
/**
 * A registration's status as the API reports it: PENDING (waiting for a second
 * person), VERIFIED (current: verified, not revoked, not past its last valid
 * day, and entered under the staff member's current name), EXPIRED (verified,
 * past its last valid day), NAME_CHANGED (verified, but the staff member's
 * name has changed since it was entered: it does not count until it is
 * entered again under the current name and verified), REVOKED, REJECTED and
 * WITHDRAWN (the verification request's outcome).
 */
export const REGISTRATION_STATUSES = Object.freeze(["PENDING", "VERIFIED", "EXPIRED", "NAME_CHANGED", "REVOKED", "REJECTED", "WITHDRAWN"]);
/** Why HR revokes a verified registration. OTHER needs a note. */
export const REGISTRATION_REVOKE_REASONS = Object.freeze(["ENTERED_IN_ERROR", "SUSPENDED_BY_COUNCIL", "REMOVED_FROM_REGISTER", "OTHER"]);
/** A registration whose last valid day is this many days away or fewer is shown as expiring soon. */
export const REGISTRATION_EXPIRY_WARNING_DAYS = 30;

const COUNCIL_MISSING = "Enter the council that issued the registration";
/** The issuing council, as written on the certificate: clean text, 3 to 200 characters, a letter first. */
export const registrationCouncil = z
  .string({ error: COUNCIL_MISSING })
  .overwrite(collapse)
  .min(1, hold(COUNCIL_MISSING))
  .min(3, hold("Use at least 3 characters"))
  .max(200, hold("Use at most 200 characters"))
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .regex(/^\p{L}/u, "Start the council's name with a letter");

// ---- Registration number: checked as typed (ASCII only, spaces removed),
// then upper-cased, so two spellings of one number match. Stored as
// ^[A-Z0-9][A-Z0-9/.-]{0,39}$: a letter or digit first, so it never looks like
// a spreadsheet formula.
const REGISTRATION_NO_MESSAGE = "A registration number has up to 40 letters, digits, slashes, dots or hyphens, and starts with a letter or digit";
export const registrationNumber = z
  .string({ error: REGISTRATION_NO_MESSAGE })
  .overwrite((s) => s.replace(/\s+/g, ""))
  .regex(/^[A-Za-z0-9][A-Za-z0-9/.-]{0,39}$/, hold(REGISTRATION_NO_MESSAGE))
  .overwrite((s) => s.toUpperCase());

const profession = z.enum(PROFESSIONS, { error: "Choose the profession" });
const optionalDate = (message) => orNull(z.string({ error: message }).refine(isDateOnly, message)).default(null);

/**
 * POST /hr/staff/:id/registrations: a registration to be verified by someone
 * else. registeredOn and validUntil may be left empty (validUntil empty: no
 * last valid day is recorded). The server also refuses a registeredOn after
 * today and a validUntil before today.
 */
export const createRegistrationRequest = z
  .object({
    profession,
    council: registrationCouncil,
    registrationNo: registrationNumber,
    registeredOn: optionalDate(DATE_MESSAGE),
    validUntil: optionalDate(DATE_MESSAGE),
  })
  .strict()
  .refine((r) => r.registeredOn === null || r.validUntil === null || r.validUntil > r.registeredOn, {
    error: "The last valid day comes after the registration date",
    path: ["validUntil"],
    when: (payload) => payload.issues.length === 0,
  });

/** POST /hr/staff/:id/registrations/:registrationId/revoke: why, and a note (needed for OTHER). */
export const revokeRegistrationRequest = z
  .object({
    reason: z.enum(REGISTRATION_REVOKE_REASONS, { error: "Choose why the registration is revoked" }),
    note: noteText(500).default(null),
  })
  .strict()
  .refine((r) => r.reason !== "OTHER" || r.note !== null, { error: OTHER_NEEDS_NOTE, path: ["note"] });

/** GET /hr/staff/:id/registrations/:registrationId and its revoke. */
export const staffRegistrationParams = z
  .object({ id: uuid("Not a valid staff id"), registrationId: uuid("Not a valid registration id") })
  .strict();

// ---- Departments (docs/specs/phase-0-departments.md, removed after the build and kept in git history). HR proposes a
// department change (one or more lines); an HR manager approves it
// (hr.department_change). Codes never change and are never reused; a name is
// unique among active departments, ignoring case (checked by the server and the
// database).
//
// Shapes the API returns (not parsed here):
// - GET /hr/departments/overview -> { data: [{ id, code, name, active, version,
//     usage: { staff, services, units, openVisits } }] }, every department,
//     active first, then by name.
// - POST /hr/department-changes/check -> { ok, lines: DepartmentPreview[],
//     errors: LineError[], counts: { lines, errors } }; nothing is written.
// - POST /hr/department-changes (Idempotency-Key) -> 201 { approvalRequest,
//     departmentChangeId }, Location /api/v1/approvals/:id; 422
//     department_lines_invalid { errors: LineError[] }.
// - The kind's describe (the Inbox's detail) -> { note, lineCount,
//     lines: DepartmentPreview[], staleLines: [{ line, code }] } (staleLines only
//     while PENDING); approving a stale request -> 409 department_change_stale
//     { lines: [{ line, code }] } and nothing is applied.
// - DepartmentPreview: { line, op, code, before: { name, active } | null,
//     after: { name, active }, usage: { staff, services, units, openVisits } | null }
//     (before null for a new department; usage only on DEPARTMENT_DEACTIVATE).
// - LineError: { line, field, code, message, approvalRequestId?, usage? }, code
//     one of DEPARTMENT_LINE_CODE; usage on department_in_use.

/** At most this many lines in one department change (the hospital's whole list fits). */
export const MAX_DEPARTMENT_LINES = 200;
export const DEPARTMENT_CHANGE_OPS = Object.freeze(["DEPARTMENT_CREATE", "DEPARTMENT_RENAME", "DEPARTMENT_DEACTIVATE"]);

/** Line codes of department changes: LineError codes at Check and submit, department_change_stale codes at approval. */
export const DEPARTMENT_LINE_CODE = Object.freeze({
  CODE_TAKEN: "code_taken", // CREATE: a department has this code, active or not (codes are never reused)
  NAME_TAKEN: "name_taken", // CREATE, RENAME: an active department, or another line of this change, has the name (ignoring case)
  UNKNOWN_DEPARTMENT: "unknown_department", // RENAME, DEACTIVATE: no department has this code
  DEPARTMENT_INACTIVE: "department_inactive", // RENAME, DEACTIVATE: the department is already deactivated
  DEPARTMENT_IN_USE: "department_in_use", // DEACTIVATE: usage { staff, services, units, openVisits } has a count above 0
  NO_CHANGE: "no_change", // RENAME: the name is already exactly this
  DUPLICATE_LINE: "duplicate_line", // the same code on two lines of one change
  CHANGE_PENDING: "change_pending", // a pending department change already has a line for this code { approvalRequestId }
  CHANGED_SINCE_PROPOSED: "changed_since_proposed", // at approval: the department changed after the proposal
});

// ---- Department code: checked as typed (ASCII only), then upper-cased (the
// same reasoning as the employee number). Billing's catalogue imports it.
const DEPARTMENT_CODE_MESSAGE = "A department code has up to 32 letters, digits, _ or -, and starts with a letter or digit";
export const departmentCode = z
  .string({ error: DEPARTMENT_CODE_MESSAGE })
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, hold(DEPARTMENT_CODE_MESSAGE))
  .overwrite((s) => s.toUpperCase());

// ---- Department name: the clean-text rule, single spaces, 2 to 100
// characters, and an ASCII letter or digit first (so it never looks like a
// spreadsheet formula when lists are exported).
const DEPARTMENT_NAME_MISSING = "Enter the department's name";
export const departmentName = z
  .string({ error: DEPARTMENT_NAME_MISSING })
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE))
  .overwrite(collapse)
  .min(1, hold(DEPARTMENT_NAME_MISSING))
  .min(2, hold("Use at least 2 characters"))
  .max(100, hold("Use at most 100 characters"))
  .regex(/^[A-Za-z0-9]/, hold("Start the name with a letter or digit"));

export const departmentLineInput = z.discriminatedUnion(
  "op",
  [
    z.object({ op: z.literal("DEPARTMENT_CREATE"), code: departmentCode, name: departmentName }).strict(),
    z.object({ op: z.literal("DEPARTMENT_RENAME"), code: departmentCode, name: departmentName }).strict(),
    z.object({ op: z.literal("DEPARTMENT_DEACTIVATE"), code: departmentCode }).strict(),
  ],
  { error: "Choose what this line does" },
);

/** POST /hr/departments: add one active department directly. */
export const createDepartmentRequest = z.object({ code: departmentCode, name: departmentName }).strict();

/** POST /hr/department-changes and /hr/department-changes/check. */
export const departmentChangeRequest = z
  .object({
    note: noteText(500).default(null),
    lines: z
      .array(departmentLineInput, { error: "Add at least one line" })
      .min(1, "Add at least one line")
      .max(MAX_DEPARTMENT_LINES, `At most ${MAX_DEPARTMENT_LINES} lines in one change`),
  })
  .strict();

/** GET /hr/department-changes/:id. */
export const departmentChangeIdParams = z.object({ id: uuid("Not a valid department change id") }).strict();
