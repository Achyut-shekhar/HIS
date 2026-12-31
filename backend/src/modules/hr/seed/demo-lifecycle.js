// The training, renewal and exit cases of slice 31 (E8): TR-A to TR-C, RN-A to RN-C and EX-A to EX-D. Only the demo seed (src/demo-seed.js) calls this, after the people exist
// (demo-lifecycle-staff.js) and after the platform seed made the starting courses and the mandatory list. Everything goes through the real services as the person the workflow names:
// HR (Meenakshi Dobhal, Pooja Bhatt) schedules sessions, books and marks them, records certificates and records and withdraws exits, the medical superintendent acknowledges an expired
// registration, the clearing people (the nursing superintendent or the head of Medicine, IT, the store keeper, the billing head, HR) clear the items. What no service allows is planted:
//   - a session held yesterday: written as the system user (the service refuses a session in the past, the database lets the system user plant one); its marks are then recorded through the service;
//   - a registration that has already run out (the service refuses one and its rows never change): entered and verified through the services with a date a few days ahead, then its end date
//     is moved into the past as the database owner (env.MIGRATION_DATABASE_URL, the guard off for that one statement). Without the owner connection the case is skipped with a reason;
//   - the renewal alerts: raised by the nightly job's own functions (raise, with the thresholds the shared rule names), as the system user, for these registrations only;
//   - EX-C, a person who left three days ago: the exit is recorded as the system user, with the service's clock set to the day the notice was given (it refuses a last working day in the past), then cleared through the services, then the
//     job's own handler runs for today and ends the access. EXITED is never written directly.
//
//   TR-A   the FIRE session of yesterday: two nurses attended and passed (their completions are made by the database), one was absent.
//   TR-B   the BLS session a week ahead: capacity 4, three booked (one seat left).
//   TR-C   BLS: Pratibha Rawat current, Hemlata Joshi expiring in 20 days, Kamla Pandey expired 30 days ago; Sushila Negi has BLS but never did FIRE.
//   RN-A   Savita Chauhan's nursing registration ends in 25 days: a D30 alert is raised.
//   RN-B   Dr Naveen Kukreti's registration ended yesterday: an EXPIRED report waits for the medical superintendent. He still holds the doctor role (a lapsed registration does not withdraw a grant), so the red flag
//          hr.registration_expired lists him.
//   RN-C   Dr Ritika Sati's registration ended 20 days ago, the report was acknowledged, then a renewed registration was verified and the report is resolved.
//   EX-A   Bhagwati Mehra, serving notice, last working day in 10 days: HR and IT cleared (2 of 5), a shift of an emergency unit roster after that day.
//   EX-B   Sarla Fartiyal, last working day today: access ends tonight, the 00:01 job completes the exit.
//   EX-C   Dr Yogesh Tiwari left 3 days ago: the job has run, the login is refused, all five items are cleared.
//   EX-D   Nirmala Adhikari: an exit recorded and withdrawn.
//
// Every case finds its own rows (a session by its course and place, a certificate by person and course, a registration by its number, an exit by person) and does only what is missing,
// so a second run adds nothing, a run on a later day and a run on an older database (which has none of these) do the rest. A case that cannot be made says why and the others go on.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { addDays, addMonths, hospitalDate } from "@his/shared/dates";
import { mondayOf } from "@his/shared/roster-rules";
import { thresholdsToRaise, validUntilFor } from "@his/shared/training-rules";
import { addEntriesRequest, createRosterRequest } from "@his/shared/contracts/workforce";
import { acknowledgeAlertRequest, bookAttendeesRequest, clearItemRequest, createSessionRequest, externalCompletionRequest, recordAttendanceRequest, recordExitRequest, withdrawExitRequest } from "@his/shared/contracts/hr-lifecycle";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { ADD_ENTRIES_SCOPE, CREATE_ROSTER_SCOPE, addEntries, createRoster } from "../features/workforce/roster.service.js";
import { BOOK_SCOPE, COMPLETION_SCOPE, SESSION_SCOPE, bookAttendees, createSession, recordAttendance, recordCertificate } from "../features/training/training.service.js";
import * as trainingRepo from "../features/training/training.repo.js";
import * as renewalsRepo from "../features/renewals/renewals.repo.js";
import { acknowledgeAlert } from "../features/renewals/renewals.service.js";
import { EXIT_RECORD_SCOPE, clearItem, recordExit, withdrawExit } from "../features/exits/exits.service.js";
import { staffExitJob } from "../features/exits/staff-exit.job.js";
import { seedDemoRegistrations } from "./demo-registrations.js";

const PEOPLE = { hr: "meenakshi.dobhal", hrExecutive: "pooja.bhatt", ms: "mahesh.dangwal", superintendent: "kusum.dimri", head: "surendra.panwar", it: "vikas.chauhan", store: "narendra.bangari", billing: "sunita.pant" };
const WITHOUT_CACHE = Object.freeze({ cache: { invalidateUser() {} } }); // the seed is not the API: nothing is cached
const NURSING = "Uttarakhand Nurses Registration Council";
const MEDICAL = "Uttarakhand Medical Council";
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };

const FIRE_SESSION = { place: "Seminar hall, ground floor", trainer: "Mr Dinesh Rawat, fire officer", capacity: 10 };
const BLS_SESSION = { place: "Skills lab, first floor", trainer: "Dr Neeraj Pundir, resuscitation trainer", capacity: 4 };
const ISSUER = "Resuscitation training centre, Dehradun";
const FIRE_ISSUER = "Fire safety training, Haldwani";
const ACK_NOTE = "Checked with the council office: the renewal is being processed; he works under supervision meanwhile";
const REG = {
  "RN-A": { employeeNo: "EMP-1072", username: "savita.chauhan", profession: "NURSING", council: NURSING, registrationNo: "UKNC/2016/03871" },
  "RN-B": { employeeNo: "EMP-1073", username: "naveen.kukreti", profession: "MEDICAL", council: MEDICAL, registrationNo: "UKMC/2009/01884" },
  "RN-C": { employeeNo: "EMP-1074", username: "ritika.sati", profession: "MEDICAL", council: MEDICAL, registrationNo: "UKMC/2011/02790", renewedNo: "UKMC/2026/08114" },
};
const TR_STAFF = { fireAttended: ["EMP-1069", "EMP-1070"], fireAbsent: "EMP-1071", bls: { current: "EMP-1065", expiring: "EMP-1066", expired: "EMP-1067", noFire: "EMP-1068" } };
const EX_STAFF = { A: "EMP-1075", B: "EMP-1076", C: "EMP-1077", D: "EMP-1078" };

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const ctxOf = (a) => ({ userId: a.userId, sessionId: null, requestId: null });
const callerOf = (a) => ({ userId: a.userId, staffId: a.staffId, perms: a.permissions });
/** 10:00 to 12:00 hospital time (04:30 and 06:30 UTC) on a hospital date. */
const morning = (date) => ({ startsAt: `${date}T04:30:00.000Z`, endsAt: `${date}T06:30:00.000Z` });

async function authOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  return { userId: user.id, staffId: user.staffId, sessionId: null, requestId: null, permissions, reauthAt: at, authenticatedAt: at };
}

/** Seeds the cases. Returns { skipped: true, reason } or { cases: { "TR-A": "created" | "kept" | "skipped: why", ... } }. */
export async function seedDemoLifecycle(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await authOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.toUpperCase()}` };
  }
  const employeeNos = [...TR_STAFF.fireAttended, TR_STAFF.fireAbsent, ...Object.values(TR_STAFF.bls), ...Object.values(REG).map((r) => r.employeeNo), ...Object.values(EX_STAFF)];
  const staff = new Map((await prisma.$queryRaw`SELECT id::text AS id, employee_no AS "employeeNo" FROM staff WHERE employee_no = ANY(${employeeNos}::text[])`).map((s) => [s.employeeNo, s.id]));
  if (employeeNos.some((no) => !staff.has(no))) return { skipped: true, reason: "NO_STAFF" };
  const courses = new Map((await prisma.$queryRaw`SELECT id::text AS id, code, validity_months AS "validityMonths", active FROM hr_training_course WHERE code IN ('FIRE', 'BLS')`).map((c) => [c.code, c]));
  const owner = Boolean(env?.MIGRATION_DATABASE_URL);
  const cases = {};
  const ids = (nos) => nos.map((no) => staff.get(no));

  // ---- TR-A: the FIRE session of yesterday.
  if (!courses.get("FIRE")?.active) cases["TR-A"] = "skipped: NO_FIRE_COURSE";
  else {
    const fire = courses.get("FIRE");
    let [session] = await prisma.$queryRaw`SELECT id::text AS id, status::text AS status FROM hr_training_session WHERE course_id = ${fire.id}::uuid AND place = ${FIRE_SESSION.place} ORDER BY starts_at LIMIT 1`;
    let outcome = "kept";
    const everyone = [...TR_STAFF.fireAttended, TR_STAFF.fireAbsent];
    if (!session) {
      const times = morning(addDays(today, -1));
      session = { id: await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => trainingRepo.insertSession(tx, { courseId: fire.id, ...times, ...FIRE_SESSION }), { timeoutMs: 20_000 }), status: "SCHEDULED" };
      outcome = "created";
    }
    if (session.status === "SCHEDULED") {
      await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
        const booked = await trainingRepo.bookedAmong(tx, session.id, ids(everyone));
        for (const no of everyone) if (!booked.has(staff.get(no))) await trainingRepo.insertAttendee(tx, session.id, staff.get(no));
      }, { timeoutMs: 20_000 });
      const body = recordAttendanceRequest.parse({
        marks: [...TR_STAFF.fireAttended.map((no) => ({ staffId: staff.get(no), attendance: "ATTENDED", result: "PASSED" })), { staffId: staff.get(TR_STAFF.fireAbsent), attendance: "ABSENT" }],
      });
      await recordAttendance({ prisma, ctx: ctxOf(people.hr), caller: callerOf(people.hr), id: session.id, body, now });
      outcome = "created";
    }
    cases["TR-A"] = outcome;
  }

  // ---- TR-B: the BLS session a week ahead, three booked, one seat left.
  if (!courses.get("BLS")?.active) cases["TR-B"] = "skipped: NO_BLS_COURSE";
  else {
    const bls = courses.get("BLS");
    const [existing] = await prisma.$queryRaw`SELECT id::text AS id, status::text AS status, (SELECT count(*)::int FROM hr_training_attendee a WHERE a.session_id = s.id AND a.removed_at IS NULL) AS booked FROM hr_training_session s WHERE s.course_id = ${bls.id}::uuid AND s.place = ${BLS_SESSION.place} ORDER BY s.starts_at LIMIT 1`;
    let id = existing?.id;
    let outcome = "kept";
    if (!id) {
      const body = createSessionRequest.parse({ courseId: bls.id, ...morning(addDays(today, 7)), ...BLS_SESSION });
      id = (await createSession({ prisma, ctx: ctxOf(people.hr), caller: callerOf(people.hr), idem: idemOf(SESSION_SCOPE, body), body, now })).session.id;
      outcome = "created";
    }
    if ((existing?.booked ?? 0) === 0 && (existing?.status ?? "SCHEDULED") === "SCHEDULED") {
      const body = bookAttendeesRequest.parse({ staffIds: ids([TR_STAFF.bls.expiring, TR_STAFF.bls.expired, TR_STAFF.fireAbsent]) });
      await bookAttendees({ prisma, ctx: ctxOf(people.hr), caller: callerOf(people.hr), idem: idemOf(BOOK_SCOPE, { id, ...body }), id, body, now });
      outcome = "created";
    }
    cases["TR-B"] = outcome;
  }

  // ---- TR-C: BLS current, expiring in 20 days and expired 30 days ago; FIRE done by the first three, never by the fourth.
  if (!courses.get("BLS")?.active || !courses.get("FIRE")?.active || !courses.get("BLS").validityMonths || !courses.get("FIRE").validityMonths) cases["TR-C"] = "skipped: NO_COURSE";
  else {
    /** The completion date whose validity ends on `target`, by the shared rule (the month-end clamp can make two dates agree: the later one). */
    const completedFor = (course, target) => {
      let c = addMonths(addDays(target, 1), -course.validityMonths);
      for (let i = 0; i < 5 && validUntilFor(addDays(c, 1), course.validityMonths) === target; i++) c = addDays(c, 1);
      return c;
    };
    const certificate = async (employeeNo, course, completedOn, issuer, n) => {
      const have = await prisma.$queryRaw`SELECT 1 FROM hr_training_completion WHERE staff_id = ${staff.get(employeeNo)}::uuid AND course_id = ${course.id}::uuid AND voided_at IS NULL LIMIT 1`;
      if (have.length > 0) return false;
      const body = externalCompletionRequest.parse({ staffId: staff.get(employeeNo), courseId: course.id, completedOn, issuer, certificateNo: `CERT-${course.code}-${employeeNo.slice(-4)}-${n}` });
      await recordCertificate({ prisma, ctx: ctxOf(people.hr), caller: callerOf(people.hr), idem: idemOf(COMPLETION_SCOPE, body), body, now });
      return true;
    };
    const bls = courses.get("BLS");
    const fire = courses.get("FIRE");
    const made = [
      await certificate(TR_STAFF.bls.current, bls, addDays(today, -120), ISSUER, 1),
      await certificate(TR_STAFF.bls.expiring, bls, completedFor(bls, addDays(today, 20)), ISSUER, 1),
      await certificate(TR_STAFF.bls.expired, bls, completedFor(bls, addDays(today, -30)), ISSUER, 1),
      await certificate(TR_STAFF.bls.noFire, bls, addDays(today, -200), ISSUER, 1),
    ];
    for (const no of [TR_STAFF.bls.current, TR_STAFF.bls.expiring, TR_STAFF.bls.expired]) made.push(await certificate(no, fire, addDays(today, -90), FIRE_ISSUER, 1));
    cases["TR-C"] = made.some(Boolean) ? "created" : "kept";
  }

  // ---- RN-A to RN-C: registrations that end soon or have ended, and their alerts.
  const registrationOf = async (no, registrationNo) => (await prisma.$queryRaw`SELECT id::text AS id, valid_until::text AS "validUntil", (verified_at IS NOT NULL) AS verified FROM professional_registration WHERE staff_id = ${staff.get(no)}::uuid AND registration_no = ${registrationNo}`)[0] ?? null;
  /** Enters and verifies a registration (the services) unless the person already has one with this number; `validUntil` is a date from today or later. */
  const enter = async (r, registrationNo, validUntil) => {
    if ((await registrationOf(r.employeeNo, registrationNo))?.verified) return;
    await seedDemoRegistrations(prisma, { now, registrations: [{ username: r.username, employeeNo: r.employeeNo, profession: r.profession, council: r.council, registrationNo, registeredOn: () => addDays(today, -3000), validUntil: () => validUntil }] });
  };
  /** Moves a registration's end into the past as the owner (once: only while it still runs). */
  const plant = async (r, registrationNo, validUntil) => {
    const row = await registrationOf(r.employeeNo, registrationNo);
    if (!row || row.validUntil < today) return false;
    const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
      await client.query("ALTER TABLE professional_registration DISABLE TRIGGER professional_registration_guard");
      try {
        await client.query("UPDATE professional_registration SET valid_until = $2::date WHERE id = $1::uuid", [row.id, validUntil]);
      } finally {
        await client.query("ALTER TABLE professional_registration ENABLE TRIGGER professional_registration_guard");
      }
    } finally {
      await client.end();
    }
    return true;
  };
  /**
   * Gives the person's login a role (once: only while they do not hold it), as the owner with the clinical-role guard off for this one statement. RN-B's doctor held the doctor role while his registration
   * was current and it ended since: a grant is not withdrawn when a registration lapses (the sign-in refuses the role instead), so the red flag "clinical staff with an expired registration" has a real case.
   * The guard is off because an older database already has his registration ended (a grant needs a current one).
   */
  const holdRole = async (r, roleCode) => {
    const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
      const { rows } = await client.query(
        `SELECT u.id::text AS "userId", r.id::text AS "roleId" FROM app_user u, role r
          WHERE u.staff_id = $1::uuid AND r.code = $2 AND NOT EXISTS (SELECT 1 FROM user_role x WHERE x.user_id = u.id AND x.role_id = r.id AND x.unit_id IS NULL AND x.revoked_at IS NULL)`,
        [staff.get(r.employeeNo), roleCode],
      );
      if (rows.length === 0) return false;
      await client.query("ALTER TABLE user_role DISABLE TRIGGER user_role_registration_guard");
      try {
        await client.query("INSERT INTO user_role (user_id, role_id) VALUES ($1::uuid, $2::uuid)", [rows[0].userId, rows[0].roleId]);
      } finally {
        await client.query("ALTER TABLE user_role ENABLE TRIGGER user_role_registration_guard");
      }
      return true;
    } finally {
      await client.end();
    }
  };
  /** Raises the alerts the nightly job would have raised for this registration on `asOf` (its own raise and rule; nothing else is raised). */
  const alert = (r, registrationNo, asOf) =>
    withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
      const row = await registrationOf(r.employeeNo, registrationNo);
      const raised = await tx.$queryRaw`SELECT threshold::text AS threshold FROM hr_renewal_alert WHERE kind = 'REGISTRATION' AND subject_id = ${row.id}::uuid`;
      let n = 0;
      for (const threshold of thresholdsToRaise("REGISTRATION", row.validUntil, asOf, raised.map((x) => x.threshold), null)) {
        n += await renewalsRepo.raise(tx, { kind: "REGISTRATION", subjectId: row.id, staffId: staff.get(r.employeeNo), threshold, validUntil: row.validUntil, today: asOf });
      }
      return n;
    });

  {
    const r = REG["RN-A"];
    await enter(r, r.registrationNo, addDays(today, 25));
    const row = await registrationOf(r.employeeNo, r.registrationNo);
    const made = row && row.validUntil >= today ? await alert(r, r.registrationNo, today) : 0;
    cases["RN-A"] = made > 0 ? "created" : "kept";
  }
  if (!owner) {
    cases["RN-B"] = "skipped: NO_OWNER_CONNECTION";
    cases["RN-C"] = "skipped: NO_OWNER_CONNECTION";
  } else {
    {
      const r = REG["RN-B"];
      await enter(r, r.registrationNo, addDays(today, 3));
      const holds = await holdRole(r, "doctor");
      const planted = await plant(r, r.registrationNo, addDays(today, -1));
      const made = await alert(r, r.registrationNo, today);
      cases["RN-B"] = planted || made > 0 || holds ? "created" : "kept";
    }
    {
      const r = REG["RN-C"];
      let did = false;
      await enter(r, r.registrationNo, addDays(today, 3));
      did = (await plant(r, r.registrationNo, addDays(today, -20))) || did;
      const first = await registrationOf(r.employeeNo, r.registrationNo);
      // The report was raised the day after the end (that is when the night job would have raised it), then acknowledged by the medical superintendent, then the renewal came.
      did = (await alert(r, r.registrationNo, addDays(first.validUntil, 1))) > 0 || did;
      const [report] = await prisma.$queryRaw`SELECT id::text AS id, (acknowledged_at IS NOT NULL) AS acknowledged FROM hr_renewal_alert WHERE kind = 'REGISTRATION' AND subject_id = ${first.id}::uuid AND threshold = 'EXPIRED'`;
      if (report && !report.acknowledged) {
        const body = acknowledgeAlertRequest.parse({ note: ACK_NOTE });
        await acknowledgeAlert({ prisma, ctx: ctxOf(people.ms), caller: callerOf(people.ms), id: report.id, body });
        did = true;
      }
      if (!(await registrationOf(r.employeeNo, r.renewedNo))?.verified) {
        await enter(r, r.renewedNo, addDays(today, 2 * 365));
        did = true;
      }
      const resolved = await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => renewalsRepo.resolveRenewed(tx, today));
      cases["RN-C"] = did || resolved > 0 ? "created" : "kept";
    }
  }

  // ---- EX-A to EX-D.
  const exitOf = async (no) => (await prisma.$queryRaw`SELECT id::text AS id, status::text AS status, version FROM hr_staff_exit WHERE staff_id = ${staff.get(no)}::uuid ORDER BY created_at DESC, id LIMIT 1`)[0] ?? null;
  const record = async (actor, no, body, clock = now) => {
    const parsed = recordExitRequest.parse({ staffId: staff.get(no), note: null, ...body });
    const out = await recordExit({ prisma, auth: WITHOUT_CACHE, ctx: ctxOf(actor), idem: idemOf(EXIT_RECORD_SCOPE, parsed), caller: callerOf(actor), body: parsed, now: clock });
    return out.exit;
  };
  const itemsOf = async (exitId) => await prisma.$queryRaw`SELECT id::text AS id, item::text AS item, (cleared_at IS NOT NULL) AS cleared FROM hr_exit_clearance WHERE exit_id = ${exitId}::uuid`;
  const clear = async (exitId, who, items) => {
    for (const c of await itemsOf(exitId)) {
      if (c.cleared || !items.includes(c.item)) continue;
      await clearItem({ prisma, ctx: ctxOf(who), caller: callerOf(who), id: exitId, itemId: c.id, body: clearItemRequest.parse({ outcome: "CLEAR" }), now });
    }
  };

  // EX-A: rostered first (the roster refuses a shift after the last working day), then the notice is recorded, then HR and IT clear.
  {
    const no = EX_STAFF.A;
    let outcome = "kept";
    let rostered = "none";
    if (!(await exitOf(no))) {
      const [ed] = await prisma.$queryRaw`SELECT id::text AS id FROM unit WHERE code = 'ED' AND active`;
      const weekStart = mondayOf(addDays(today, 17));
      if (ed) {
        const keeper = people.superintendent;
        let [roster] = await prisma.$queryRaw`SELECT id::text AS id, status::text AS status, version FROM hr_roster WHERE unit_id = ${ed.id}::uuid AND week_start = ${weekStart}::date`;
        if (!roster) {
          const body = createRosterRequest.parse({ unitId: ed.id, weekStart });
          roster = (await createRoster({ prisma, ctx: ctxOf(keeper), caller: callerOf(keeper), idem: idemOf(CREATE_ROSTER_SCOPE, body), body, now })).roster;
        }
        if (roster.status === "DRAFT") {
          const body = addEntriesRequest.parse({ version: roster.version, entries: [{ staffId: staff.get(no), date: weekStart, shift: "MORNING" }] });
          await addEntries({ prisma, ctx: ctxOf(keeper), caller: callerOf(keeper), idem: idemOf(ADD_ENTRIES_SCOPE, body), id: roster.id, body });
          rostered = "one shift";
        }
      }
      await record(people.hrExecutive, no, { kind: "RESIGNATION", noticeGivenOn: addDays(today, -20), lastWorkingDate: addDays(today, 10) });
      outcome = "created";
    }
    const exit = await exitOf(no);
    if (exit.status === "OPEN") {
      await clear(exit.id, people.hr, ["HR"]);
      await clear(exit.id, people.it, ["IT"]);
    }
    cases["EX-A"] = outcome === "created" ? `created (${rostered === "none" ? "no rostered shift: no roster could be kept" : "a shift after the last working day"})` : outcome;
  }
  // EX-B: the last working day is today.
  {
    const no = EX_STAFF.B;
    if (await exitOf(no)) cases["EX-B"] = "kept";
    else {
      await record(people.hrExecutive, no, { kind: "RESIGNATION", noticeGivenOn: addDays(today, -30), lastWorkingDate: today });
      cases["EX-B"] = "created";
    }
  }
  // EX-C: recorded as the system user (the last working day is in the past), cleared by the five functions, then the job's own handler ends the access.
  {
    const no = EX_STAFF.C;
    let outcome = "kept";
    if (!(await exitOf(no))) {
      const system = { userId: SYSTEM_USER_ID, staffId: null, permissions: new Map() };
      // The service refuses a last working day in the past: it is asked on the day the notice was given (the database lets the system user record it).
      await record(system, no, { kind: "RETIREMENT", noticeGivenOn: addDays(today, -33), lastWorkingDate: addDays(today, -3) }, () => new Date(at.getTime() - 33 * 86_400_000));
      outcome = "created";
    }
    const exit = await exitOf(no);
    if (exit.status === "OPEN") {
      await clear(exit.id, people.head, ["DEPARTMENT"]);
      await clear(exit.id, people.it, ["IT"]);
      await clear(exit.id, people.store, ["STORES"]);
      await clear(exit.id, people.billing, ["ACCOUNTS"]);
      await clear(exit.id, people.hr, ["HR"]);
      const job = staffExitJob();
      await job.handler({ date: today, logger: QUIET, now: () => now(), checkpoint: async () => {}, withTx: (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn, { timeoutMs: 60_000 }) });
      outcome = "created";
    }
    cases["EX-C"] = outcome;
  }
  // EX-D: recorded, then withdrawn.
  {
    const no = EX_STAFF.D;
    const existing = await exitOf(no);
    if (existing && existing.status !== "OPEN") cases["EX-D"] = "kept";
    else {
      const exit = existing ?? (await record(people.hrExecutive, no, { kind: "RESIGNATION", noticeGivenOn: addDays(today, -5), lastWorkingDate: addDays(today, 30) }));
      const body = withdrawExitRequest.parse({ version: exit.version, reason: "The person stayed on: the resignation was taken back" });
      await withdrawExit({ prisma, auth: WITHOUT_CACHE, ctx: ctxOf(people.hrExecutive), caller: callerOf(people.hrExecutive), id: exit.id, body, now });
      cases["EX-D"] = "created";
    }
  }
  return { cases };
}
