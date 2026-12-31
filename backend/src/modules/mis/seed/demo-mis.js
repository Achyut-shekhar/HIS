// The demo data of the president's red flags and the digest (slice 36, E11). Only the demo seed (src/demo-seed.js) calls this, after every other seed: the signals read what the earlier seeds made. Re-runs add
// what is missing, never fail, and a run on a later day adds that day's numbers and digest. Nothing is invented: every number is counted by the owning module's own measure, the restatement comes from a real
// back-dated entry made through the emergency desk's own service, the rule change is made by the medical superintendent through the real service, and the digests are built by the real code.
//
//   EMP-1085 Sudhir Kumar Gairola  Administration  president (two-step login: the authenticator is set up at the first sign-in, as for any role that requires it)
//   frozen numbers for the 8 days before today (each freezes as the snapshot job would, at 00:30 of the next day)
//   one restatement: the emergency desk enters, today, an arrival of the evening three days ago (a paper register filled in late); that date's number was frozen before, and the recount finds one more
//   digest 1: yesterday's, built at 09:00 then, SHADOW (only the medical superintendent reads it), every rule at version 1
//   the audience: the medical superintendent set it to start LIVE today (made yesterday evening, after digest 1)
//   a rule change: "Required daily jobs not done on time" is changed to 1 hour (version 2, with its reason), so digest 1 shows version 1 and today's shows version 2
//   digest 2: today's, LIVE (the president reads it), built now
import { randomUUID } from "node:crypto";
import { addDays, hospitalDate, startOfHospitalDay } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { HttpProblem } from "#platform/http/problem.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { enterLateArrival } from "#modules/emergency/index.js";
import { seedDemoExtraStaff } from "#modules/hr/index.js";
import { buildDigest } from "../features/digest/digest.service.js";
import * as digestRepo from "../features/digest/digest.repo.js";
import { RULE_SCOPE, newVersion } from "../features/red-flags/rules.service.js";
import { freezeDate, recountBefore } from "../features/snapshots/snapshots.service.js";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

export const DEMO_MIS_STAFF = freezeAll([
  { employeeNo: "EMP-1085", username: "sudhir.gairola", fullName: "Sudhir Kumar Gairola", designation: "PRESIDENT", department: "ADMIN", role: "president", joinedDaysAgo: 3000 },
]);

/** The president's staff record and login, through the real services (HR creates the record, IT the login and the role). The report is seedDemoExtraStaff's. */
export function seedDemoMisStaff(prisma, { now = () => new Date(), resetPasswords = false, password = null } = {}) {
  return seedDemoExtraStaff(prisma, { now, resetPasswords, password, staff: DEMO_MIS_STAFF, registrations: [], departments: [], designations: [] });
}

const MS_USERNAME = "mahesh.dangwal"; // EMP-1021, the demo medical superintendent
const DESK_USERNAME = "himani.pokhriyal"; // EMP-1025, the emergency desk
const RULE_CHANGED = "platform.job_missed";
const at = (date, h, m = 0) => new Date(startOfHospitalDay(date).getTime() + (h * 60 + m) * 60_000);

/**
 * Seeds the demo data. `registries` is { signals, measures }: the registries the mis module was built with (the demo seed takes them from createModules()).
 * Returns { frozen, restatement, digests, rule, setting, fired, notFired }; a part that cannot be made says why ({ skipped: true, reason }).
 */
export async function seedDemoMis(prisma, { now = () => new Date(), registries, logger = undefined } = {}) {
  const sys = (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn);
  const instant = now();
  const today = hospitalDate(instant);
  const userOf = (username) => prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  const report = { frozen: 0, restatement: null, digests: [], rule: null, setting: null, fired: [], notFired: [] };

  // 1. Frozen numbers for the 8 days before today: each as the snapshot job would have made it, at 00:30 of the day after.
  for (let i = 8; i >= 1; i -= 1) {
    const date = addDays(today, -i);
    const when = new Date(Math.min(instant.getTime(), at(addDays(date, 1), 0, 30).getTime()));
    report.frozen += (await freezeDate({ db: prisma, runTx: sys, registry: registries.measures, date, now: when, logger })).frozen;
  }

  // 2. One genuine restatement, once: a late entry of an emergency arrival of the evening three days ago, then a recount. The date was frozen above (or earlier); a made-up frozen value is never written.
  // Three days ago at 21:40; from 21:30 that is too near the three days a late entry may go back (the database refuses it, HIS21),
  // so a seed run late in the evening uses two days ago, also a frozen date (decision 0042).
  const date = addDays(today, instant.getTime() < at(today, 21, 30).getTime() ? -3 : -2);
  const [{ n: restated }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM mis_restatement WHERE measure_code = 'ed.arrivals'`;
  const desk = await userOf(DESK_USERNAME);
  if (restated > 0) report.restatement = { skipped: true, reason: "ALREADY_THERE" };
  else if (!desk) report.restatement = { skipped: true, reason: "NO_EMERGENCY_DESK" };
  else if (!registries.measures.has("ed.arrivals")) report.restatement = { skipped: true, reason: "MEASURE_NOT_REGISTERED" };
  else {
    try {
      await enterLateArrival({ prisma, ctx: { userId: desk.id, sessionId: null, requestId: null }, patient: { kind: "UNKNOWN", sex: "MALE", ageYears: 38 }, chiefComplaint: "Fall from a two-wheeler, entered from the paper register", arrivedAt: at(date, 21, 40), now: instant, today });
      const out = await recountBefore({ db: prisma, runTx: sys, registry: registries.measures, key: today, now: instant, logger });
      report.restatement = { date, restated: out.restated };
    } catch (err) {
      if (!(err instanceof HttpProblem)) throw err;
      report.restatement = { skipped: true, reason: err.code }; // for example the emergency consultation has no price on that date: the code, nothing else
    }
  }

  // 3. Digest 1: yesterday's, SHADOW, at 09:00 of its day (the audience is set later that evening).
  const yesterday = addDays(today, -1);
  if (!(await digestRepo.digestIdOfDate(prisma, yesterday))) {
    report.digests.push({ date: yesterday, ...(await buildDigest({ db: prisma, runTx: sys, signals: registries.signals, measures: registries.measures, date: yesterday, now: at(yesterday, 9, 0), logger })) });
  }

  // 4. The audience: the medical superintendent set the president to start receiving it today (made yesterday evening).
  const ms = await userOf(MS_USERNAME);
  const [{ n: settings }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM mis_digest_setting`;
  if (settings === 0 && ms?.staffId) {
    await sys((tx) => digestRepo.insertSetting(tx, { liveFrom: today, reason: "Two weeks of shadow digests were read; the president starts receiving it", setAt: at(yesterday, 17, 30), setById: ms.staffId }));
    report.setting = { liveFrom: today };
  }

  // 5. A rule change by the medical superintendent: version 2 with its reason (digest 1 stays at version 1).
  const [{ latest }] = await prisma.$queryRaw`SELECT coalesce(max(version), 0)::int AS latest FROM mis_red_flag_rule_version WHERE code = ${RULE_CHANGED}`;
  if (latest === 1 && ms?.staffId) {
    const body = { basedOnVersion: 1, threshold: 1, severity: "HIGH", owner: { kind: "ROLE", roleCode: "it_admin" }, enabled: true, reason: "Alert IT an hour after a missed job, not only at the deadline" };
    const idem = { key: randomUUID(), scope: RULE_SCOPE, requestHash: fingerprint(RULE_SCOPE, { code: RULE_CHANGED, ...body }) };
    const out = await newVersion({ prisma, ctx: { userId: ms.id, sessionId: null, requestId: null }, caller: { userId: ms.id, staffId: ms.staffId, perms: new Map() }, idem, code: RULE_CHANGED, body, now });
    report.rule = { code: RULE_CHANGED, version: out.version.version };
  }

  // 6. Digest 2: today's, built now, LIVE. "Now" is read AFTER the rule change: version 2 is valid from the moment it was saved, so a digest
  // built at the seed's start instant (before that) would read the rule as version 1 (decision: the live digest must show version 2).
  if (!(await digestRepo.digestIdOfDate(prisma, today))) {
    report.digests.push({ date: today, ...(await buildDigest({ db: prisma, runTx: sys, signals: registries.signals, measures: registries.measures, date: today, now: now(), logger })) });
  }

  // Which signals fired in today's digest (and which did not), for the seed's own report.
  const fired = await prisma.$queryRaw`
    SELECT f.signal_code AS code FROM mis_digest_flag f JOIN mis_digest d ON d.id = f.digest_id WHERE d.date = ${today}::date ORDER BY f.signal_code`;
  report.fired = fired.map((r) => r.code);
  report.notFired = [...registries.signals.keys()].filter((c) => !report.fired.includes(c));
  return report;
}
