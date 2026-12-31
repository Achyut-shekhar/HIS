// The demo logins on the login screen (decision 0043). A demo copy of the system, filled by `npm run db:seed:demo` with
// DEMO_PASSWORD set, can show that one password and every demo login a visitor can sign in as, so anyone shown the demo can
// try each role without being sent the seed's printed table.
//
// Two gates, both needed, so a hospital's own server never shows one:
//   - DEMO_PASSWORD is set in the API's environment: server.js mounts this module only then;
//   - the database is exactly his_dev, the only database the demo seed writes to (demo-guard.js), asked of the connection
//     itself, not read from a URL.
// Otherwise GET /api/v1/demo-logins is the same 404 as any unknown path.
//
// Which logins: the demo seed's own lists, so exactly the logins its printed table holds (the first ones, then every later
// list's logins without hidePassword; demo-seed.test.js checks the two agree). Of those, only the ones the database would let
// in now: userAccessProblem passes, no password change is due, at least one live role, and nothing that asks for a second step
// (no role needing two-step login and no two-step login set up). The first visitor to sign in as one of those would set up
// two-step login on their own phone and lock every later visitor out (the IT administrator and the president).
import express from "express";
import {
  DEMO_COMPLIANCE_STAFF,
  DEMO_EMERGENCY_STAFF,
  DEMO_EXTRA_STAFF,
  DEMO_FACILITIES_STAFF,
  DEMO_HANDOVER_STAFF,
  DEMO_ICU_STAFF,
  DEMO_INPATIENT_STAFF,
  DEMO_LIFECYCLE_STAFF,
  DEMO_OPD_COORDINATOR_STAFF,
  DEMO_OT_STAFF,
  DEMO_PHARMACY_STAFF,
  DEMO_RECORDS_STAFF,
  DEMO_STORES_STAFF,
  DEMO_WARD_CARE_STAFF,
  DEMO_WORKFORCE_STAFF,
} from "#modules/hr/index.js";
import { DEMO_MIS_STAFF } from "#modules/mis/index.js";
import { userAccessProblem } from "#platform/auth/auth.policy.js";
import { problems } from "#platform/http/problem.js";
import { DEMO_DATABASE } from "#platform/seed/demo-guard.js";
import { DEMO_STAFF } from "#platform/seed/demo-staff.js";

// In the order the seed prints them (demoSeedSummary): the first logins, then "More demo logins".
const LATER_LISTS = [
  DEMO_EXTRA_STAFF,
  DEMO_EMERGENCY_STAFF,
  DEMO_RECORDS_STAFF,
  DEMO_OPD_COORDINATOR_STAFF,
  DEMO_INPATIENT_STAFF,
  DEMO_WARD_CARE_STAFF,
  DEMO_PHARMACY_STAFF,
  DEMO_HANDOVER_STAFF,
  DEMO_OT_STAFF,
  DEMO_ICU_STAFF,
  DEMO_STORES_STAFF,
  DEMO_WORKFORCE_STAFF,
  DEMO_LIFECYCLE_STAFF,
  DEMO_FACILITIES_STAFF,
  DEMO_COMPLIANCE_STAFF,
  DEMO_MIS_STAFF,
];

/** Every username the demo seed gives a known password (its printed table), once each, in the seed's order. */
export const DEMO_LOGIN_CANDIDATES = Object.freeze([...new Set([...DEMO_STAFF, ...LATER_LISTS.flat().filter((s) => !s.hidePassword)].map((s) => s.username))]);

/** How long one answer is reused: the route needs no login, so it must not cost a query per request. */
export const DEMO_LOGINS_CACHE_MS = 30_000;

/**
 * The candidates a visitor can sign in as now, in the candidates' order:
 * [{ username, name, roles: [role names, sorted] }].
 */
export async function listDemoLogins(db, candidates, now) {
  const users = await db.user.findMany({
    where: { username: { in: [...candidates] }, passwordHash: { not: null }, mustChangePassword: false },
    select: {
      username: true,
      displayName: true,
      kind: true,
      status: true,
      accessEndsAt: true,
      staff: { select: { status: true } },
      mfa: { select: { enabledAt: true } },
      userRoles: {
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { role: { select: { name: true, requiresTwoFactor: true } } },
      },
    },
  });
  const order = new Map(candidates.map((username, i) => [username, i]));
  return users
    .filter((u) => userAccessProblem({ ...u, passwordHash: "set" }, now) === null) // the hash itself is never read
    .filter((u) => !u.mfa?.enabledAt && u.userRoles.length > 0 && !u.userRoles.some((g) => g.role.requiresTwoFactor))
    .sort((a, b) => order.get(a.username) - order.get(b.username))
    .map((u) => Object.freeze({ username: u.username, name: u.displayName, roles: Object.freeze([...new Set(u.userRoles.map((g) => g.role.name))].sort()) }));
}

/**
 * The module createApp mounts at /demo-logins: GET / answers { password, logins }.
 * `password` is config.DEMO_PASSWORD. Tests may pass `candidates` (their own
 * logins) and `isDemoDatabase` (the test database is never his_dev).
 */
export function createDemoLoginsModule({ password, candidates = DEMO_LOGIN_CANDIDATES, isDemoDatabase = null } = {}) {
  if (typeof password !== "string" || password === "") throw new TypeError("createDemoLoginsModule: password is the configured DEMO_PASSWORD");
  if (!Array.isArray(candidates) || !candidates.every((u) => typeof u === "string")) throw new TypeError("createDemoLoginsModule: candidates are usernames");
  return {
    path: "/demo-logins",
    router({ prisma, now }) {
      const askDatabase =
        isDemoDatabase ??
        (async () => {
          const rows = await prisma.$queryRaw`SELECT current_database() AS db`;
          return rows.length === 1 && rows[0].db === DEMO_DATABASE;
        });
      let demoDatabase = null; // asked once; a failed question is asked again on the next request
      let cached = null; // { at, logins }
      const router = express.Router();
      router.get("/", async (req, res) => {
        demoDatabase ??= await askDatabase();
        if (demoDatabase !== true) throw problems.notFound();
        const t = now();
        if (cached === null || t.getTime() - cached.at >= DEMO_LOGINS_CACHE_MS || t.getTime() < cached.at) {
          cached = { at: t.getTime(), logins: await listDemoLogins(prisma, candidates, t) };
        }
        res.json({ password, logins: cached.logins });
      });
      return router;
    },
  };
}
