// Demo professional registrations for his_dev: a verified MEDICAL
// registration for anil.joshi and a PHARMACY one for neha.negi, so the
// demo seed can then give them their clinical roles (the database refuses a
// clinical grant without one, HIS10). Only the demo seed (src/demo-seed.js)
// calls this, after assertDemoDatabase, seedPlatform and the demo logins
// (seedDemoStaff), and before grantDemoClinicalRoles.
//
// Everything goes through the real maker-checker path, never a direct
// insert (professional_registration_guard refuses one anyway):
// - each registration is parsed with the API's contract and entered by the
//   service's inner function (enterRegistration), in the seed's own withTx
//   as pooja.bhatt, as the API does once the Idempotency-Key is claimed;
// - it is verified through the engine's decide() as meenakshi.dobhal, with the
//   payload hash stored when it was requested, on a private approvals
//   instance holding the kind; the seed's actor counts as freshly
//   re-authenticated (the kind requires it of a person at a screen);
// - before acting as either, the seed confirms what the routes and the
//   engine would: a working login, linked to its demo staff record, holding
//   the permissions hospital-wide (grants as authentication counts them).
// Re-runs add nothing: a staff member who already holds a current
// registration of the profession is kept. One the seed entered and an
// interrupted run left waiting is verified on the next run; a waiting one
// entered by someone else stops the seed with a message (it is HR's to decide).
import { createRegistrationRequest, PROFESSION_WORDS } from "@his/shared/contracts/hr";
import { addYears, hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { userAccessProblem } from "#platform/auth/auth.policy.js";
import { loadGrantsInEffect, verifiedRegistrationsOf } from "#platform/auth/auth.repo.js";
import { isCurrentRegistration } from "#platform/authz/registrations.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem } from "#platform/http/problem.js";
import { DEMO_STAFF } from "#platform/seed/demo-staff.js";
import { registrationKind } from "../features/registrations/registration.kind.js";
import { REGISTRATION_KIND } from "../features/registrations/registration.policy.js";
import { enterRegistration, setRegistrationLockTimeout } from "../features/registrations/registrations.service.js";

const demoLogin = (username) => {
  const s = DEMO_STAFF.find((x) => x.username === username);
  if (!s) throw new Error(`demo-staff.js has no demo login ${username}`); // a bug: the two lists are written together
  return Object.freeze({ username: s.username, employeeNo: s.employeeNo });
};
/** Who enters the demo registrations, and the second person who verifies them. */
export const DEMO_REGISTRATION_MAKER = demoLogin("pooja.bhatt");
export const DEMO_REGISTRATION_VERIFIER = demoLogin("meenakshi.dobhal");

/** What the routes require of the maker, and what the engine requires of the verifier: hospital-wide. */
const MAKER_PERMISSIONS = Object.freeze(["hr.staff.read", "hr.staff.manage"]);
const VERIFIER_PERMISSIONS = Object.freeze([registrationKind.approvePermission]);

/**
 * The demo registrations: synthetic councils and numbers (no real register
 * holds them), registered two years before the first run, valid for five
 * years after it.
 */
export const DEMO_REGISTRATIONS = Object.freeze(
  [
    { ...demoLogin("anil.joshi"), profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2016/04172", registeredOn: (today) => addYears(today, -10) },
    { ...demoLogin("neha.negi"), profession: "PHARMACY", council: "Uttarakhand State Pharmacy Council", registrationNo: "UKPC/2019/01835", registeredOn: (today) => addYears(today, -7) },
    { ...demoLogin("sarita.uniyal"), profession: "NURSING", council: "Uttarakhand Nurses Registration Council", registrationNo: "UKNC/2017/03310", registeredOn: (today) => addYears(today, -9) },
    { ...demoLogin("shalini.raturi"), profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2011/01957", registeredOn: (today) => addYears(today, -15) },
    { ...demoLogin("ritu.kothiyal"), profession: "MEDICAL", council: "Uttarakhand Medical Council", registrationNo: "UKMC/2013/03388", registeredOn: (today) => addYears(today, -13) },
  ].map((r) => Object.freeze(r)),
);

/** The id and staff id of the demo login `who`, which must be linked to its demo staff record. */
async function demoUser(db, who) {
  const user = await db.user.findUnique({
    where: { username: who.username },
    select: { id: true, staffId: true, staff: { select: { employeeNo: true } } },
  });
  if (!user || user.staff?.employeeNo !== who.employeeNo) {
    throw new Error(`The demo login ${who.username} of ${who.employeeNo} is missing: the demo logins are seeded first`);
  }
  return { userId: user.id, staffId: user.staffId };
}

/**
 * The engine's actor for the demo login `who`, once it is confirmed to be a
 * working login holding every code in `codes` hospital-wide at `at`. It
 * counts as having just re-authenticated.
 */
async function confirmedActor(db, who, { userId, staffId }, codes, at) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { kind: true, status: true, accessEndsAt: true, staff: { select: { status: true } } },
  });
  // The hash is tested for presence only, never read.
  const hasPassword = (await db.user.count({ where: { id: userId, passwordHash: { not: null } } })) === 1;
  if (userAccessProblem({ ...user, passwordHash: hasPassword ? "set" : null }, at) !== null) {
    throw new Error(`The demo login ${who.username} cannot log in, so the seed does not act as it`);
  }
  const permissions = buildPermissions(await loadGrantsInEffect(db, { userId, staffId }, at));
  const missing = codes.filter((code) => permissions.get(code)?.all !== true);
  if (missing.length > 0) throw new Error(`The demo login ${who.username} does not hold ${missing.join(", ")} hospital-wide`);
  return actorFromAuth({ userId, sessionId: null, permissions, reauthAt: at, authenticatedAt: at });
}

/** A refusal from the hr code as a seed message: the problem code only, never a value. Other errors pass unchanged. */
function refused(what, err) {
  if (!(err instanceof HttpProblem)) return err;
  return new Error(`The demo ${what} was refused: ${err.code}`, { cause: err });
}

/**
 * The waiting verification request of the staff member's registrations of
 * `profession`, or null: { id, payloadHash, createdById }.
 */
async function waitingRequest(tx, staffId, profession) {
  const regs = await tx.professionalRegistration.findMany({ where: { staffId, profession, verifiedAt: null }, select: { id: true } });
  if (regs.length === 0) return null;
  return tx.approvalRequest.findFirst({
    where: { kind: REGISTRATION_KIND, subjectId: { in: regs.map((r) => r.id) }, status: "PENDING" },
    select: { id: true, payloadHash: true, createdById: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

/**
 * Enters and verifies the registrations that are missing (the base three, or `registrations`: each may carry
 * `registeredOn` and `validUntil` as functions of the hospital date, and `leaveWaiting: true` to enter it and leave it for
 * the verifier's inbox). Returns [{ username, profession, outcome: "verified" | "waiting" | "kept" }].
 */
export async function seedDemoRegistrations(prisma, { now = () => new Date(), registrations = DEMO_REGISTRATIONS } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const approvals = createApprovals();
  approvals.registerKind(registrationKind);
  approvals.module(); // freezes the registry: this instance only decides

  const maker = await demoUser(prisma, DEMO_REGISTRATION_MAKER);
  const verifier = await demoUser(prisma, DEMO_REGISTRATION_VERIFIER);
  const report = [];
  for (const r of registrations) {
    const what = `${PROFESSION_WORDS[r.profession]} registration of ${r.username}`;
    const { staffId } = await demoUser(prisma, r);
    const held = (await verifiedRegistrationsOf(prisma, staffId)).some((x) => x.profession === r.profession && isCurrentRegistration(x, today));
    const alreadyWaiting = r.leaveWaiting === true && (await prisma.professionalRegistration.count({ where: { staffId, profession: r.profession, verifiedAt: null } })) > 0;
    if (held || alreadyWaiting) {
      report.push(Object.freeze({ username: r.username, profession: r.profession, outcome: alreadyWaiting && !held ? "waiting" : "kept" }));
      continue;
    }

    const makerActor = await confirmedActor(prisma, DEMO_REGISTRATION_MAKER, maker, MAKER_PERMISSIONS, at);
    const body = createRegistrationRequest.parse({
      profession: r.profession,
      council: r.council,
      registrationNo: r.registrationNo,
      registeredOn: r.registeredOn ? r.registeredOn(today) : addYears(today, -2),
      validUntil: r.validUntil ? r.validUntil(today) : addYears(today, 5),
    });
    // Entered as pooja.bhatt, unless a run that stopped before verifying left the seed's own request waiting.
    const request = await withTx(prisma, { userId: makerActor.userId }, async (tx) => {
      await setRegistrationLockTimeout(tx);
      const waiting = await waitingRequest(tx, staffId, r.profession);
      if (waiting && waiting.createdById !== makerActor.userId) {
        throw new Error(`A ${what} entered by someone else is waiting for verification; decide it in the app, then run the seed again`);
      }
      if (waiting) return { id: waiting.id, payloadHash: waiting.payloadHash };
      try {
        const entered = await enterRegistration(tx, { approvals, makerId: makerActor.userId, staffId, body });
        return { id: entered.approvalId, payloadHash: entered.payloadHash };
      } catch (err) {
        throw refused(what, err);
      }
    });

    if (r.leaveWaiting === true) {
      report.push(Object.freeze({ username: r.username, profession: r.profession, outcome: "waiting" }));
      continue;
    }
    const verifierActor = await confirmedActor(prisma, DEMO_REGISTRATION_VERIFIER, verifier, VERIFIER_PERMISSIONS, at);
    try {
      await approvals.decide({ prisma, actor: verifierActor, id: request.id, action: "approve", expectedPayloadHash: request.payloadHash, now: at });
    } catch (err) {
      throw refused(`verification of the ${what}`, err);
    }
    report.push(Object.freeze({ username: r.username, profession: r.profession, outcome: "verified" }));
  }
  return Object.freeze(report);
}
