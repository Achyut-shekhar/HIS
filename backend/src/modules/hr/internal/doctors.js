// Who may work as a doctor: carry a doctor-specific price (billing slice 2,
// spec section 3.3) and take OPD visits (slice 3, decision S3). One definition,
// owned by hr and exported from its index.js. The codebase has no clinician
// record yet, so the marker is "a working login that holds the doctor role".
// At the app clock's `now`, a staff member is eligible when:
//   1. the staff status is ACTIVE or NOTICE           (else STAFF_NOT_ACTIVE);
//   2. their login would be let in by userAccessProblem (kind HUMAN, status
//      ACTIVE, a password set, access_ends_at null or after now)
//                                                     (else NO_ACTIVE_LOGIN);
//   3. that login holds a doctor role grant that is not revoked and not
//      expired, hospital-wide or for any unit, as loadGrants reads grants
//                                                     (else NOT_A_DOCTOR);
//   4. the grant counts: the staff member holds a current verified
//      registration of the profession the doctor role needs, as the
//      database's his_user_may_hold_role says (the rule HIS10 and the
//      permission loader apply; "current" on the database's hospital date)
//                                                     (else NO_CURRENT_REGISTRATION).
// The first failing condition is the reason. Condition 2 is userAccessProblem
// itself (platform/auth/auth.policy.js), called on the facts, so the two
// definitions cannot drift apart; doctors.test.js proves the parity on real rows.
//
// Billing checks it when a SET line with a doctor is proposed, and again when
// it is approved (a price already in force is never touched when its doctor
// later loses eligibility: ending it is an END line, which needs none). OPD
// checks it, plus the doctor's department, when a visit is created.
import { Prisma } from "@prisma/client";
import { userAccessProblem } from "#platform/auth/auth.policy.js";

/** The reasons, in the order they are tested (DOCTOR_INELIGIBLE_REASONS in shared/src/contracts/billing.js). */
export const DOCTOR_REASON = Object.freeze({
  STAFF_NOT_ACTIVE: "STAFF_NOT_ACTIVE",
  NO_ACTIVE_LOGIN: "NO_ACTIVE_LOGIN",
  NOT_A_DOCTOR: "NOT_A_DOCTOR",
  NO_CURRENT_REGISTRATION: "NO_CURRENT_REGISTRATION",
});

/** The role code that marks a doctor (it needs a current MEDICAL registration: role.required_profession). */
export const DOCTOR_ROLE = "doctor";

const STAFF_SERVING = new Set(["ACTIVE", "NOTICE"]);

const isoNow = (now) => {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError("loadDoctorFacts: now is the app clock's Date");
  return now.toISOString();
};

/**
 * The eligibility facts of staff members, by `employeeNos` (exact match), by
 * `staffIds`, or every staff member of `departmentId`, in one query:
 * [{ staffId, employeeNo, fullName, staffStatus, departmentId, login: { kind,
 * status, hasPassword, accessEndsAt } | null, doctorRole, registered }].
 * Staff that do not exist are simply absent. The password
 * hash is tested IS NOT NULL, never selected. `doctorRole` is evaluated at
 * `now`; `registered` (the login may hold the doctor role: a current
 * registration of its profession) on the database's hospital date.
 */
export async function loadDoctorFacts(db, { employeeNos = null, staffIds = null, departmentId = null, now }) {
  const at = isoNow(now);
  if ([employeeNos, staffIds, departmentId].filter((x) => x !== null).length !== 1) {
    throw new TypeError("loadDoctorFacts: give employeeNos, staffIds or departmentId");
  }
  if (departmentId !== null && typeof departmentId !== "string") throw new TypeError("loadDoctorFacts: a department id");
  const list = employeeNos ?? staffIds ?? [];
  if (!Array.isArray(list)) throw new TypeError("loadDoctorFacts: a list of employee numbers or staff ids");
  if (departmentId === null && list.length === 0) return [];
  const where =
    departmentId !== null
      ? Prisma.sql`s.department_id = ${departmentId}::uuid`
      : employeeNos
        ? Prisma.sql`s.employee_no = ANY(${list}::text[])`
        : Prisma.sql`s.id = ANY(${list}::uuid[])`;
  const rows = await db.$queryRaw`
    SELECT s.id::text AS "staffId", s.employee_no AS "employeeNo", s.full_name AS "fullName", s.status::text AS "staffStatus",
           s.department_id::text AS "departmentId",
           u.id::text AS "userId", u.kind::text AS "userKind", u.status::text AS "userStatus",
           (u.password_hash IS NOT NULL) AS "hasPassword", u.access_ends_at AS "accessEndsAt",
           EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
                    WHERE ur.user_id = u.id AND r.code = ${DOCTOR_ROLE} AND ur.revoked_at IS NULL
                      AND (ur.expires_at IS NULL OR ur.expires_at > ${at}::timestamptz)) AS "doctorRole",
           coalesce((SELECT public.his_user_may_hold_role(u.id, r.id) FROM role r WHERE r.code = ${DOCTOR_ROLE}), false) AS registered
      FROM staff s LEFT JOIN app_user u ON u.staff_id = s.id
     WHERE ${where}
     ORDER BY s.full_name, s.employee_no`;
  return rows.map((r) =>
    Object.freeze({
      staffId: r.staffId,
      employeeNo: r.employeeNo,
      fullName: r.fullName,
      staffStatus: r.staffStatus,
      departmentId: r.departmentId ?? null,
      login: r.userId === null ? null : Object.freeze({ kind: r.userKind, status: r.userStatus, hasPassword: r.hasPassword === true, accessEndsAt: r.accessEndsAt ?? null }),
      doctorRole: r.doctorRole === true,
      registered: r.registered === true,
    }),
  );
}

/**
 * Why the staff member `facts` (from loadDoctorFacts) may not work as a
 * doctor at `now` (carry a doctor-specific price, take OPD visits), or null
 * when they may. Pure. OPD adds its own last reason, NOT_IN_DEPARTMENT.
 */
export function doctorProblem(facts, now) {
  if (!facts) throw new TypeError("doctorProblem needs the facts loadDoctorFacts returned");
  if (!STAFF_SERVING.has(facts.staffStatus)) return DOCTOR_REASON.STAFF_NOT_ACTIVE;
  // The login as userAccessProblem reads a user: the hash is only "set or not" here.
  const user = facts.login
    ? {
        kind: facts.login.kind,
        status: facts.login.status,
        passwordHash: facts.login.hasPassword ? "set" : null,
        accessEndsAt: facts.login.accessEndsAt,
        staff: { status: facts.staffStatus },
      }
    : null;
  if (userAccessProblem(user, now) !== null) return DOCTOR_REASON.NO_ACTIVE_LOGIN;
  if (!facts.doctorRole) return DOCTOR_REASON.NOT_A_DOCTOR;
  if (!facts.registered) return DOCTOR_REASON.NO_CURRENT_REGISTRATION;
  return null;
}

/** A Doctor (API shape) from facts or any row with staffId/employeeNo/fullName. */
export function toDoctor(f) {
  return f ? { id: f.staffId, employeeNo: f.employeeNo, fullName: f.fullName } : null;
}
