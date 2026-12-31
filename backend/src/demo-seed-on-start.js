// Seeding a demo copy when the API starts (decision 0043), for a hosted demo whose database is new or was reset, so nobody
// has to run the seeds by hand. It runs after the server is listening and never stops it: a failure is logged and the API
// carries on.
//
// Every one of these must hold, or nothing is written:
//   - DEMO_SEED_ON_START=true, with DEMO_PASSWORD set (config.js refuses the first without the second);
//   - the demo seed's own guard, unchanged and asked first: NODE_ENV unset, development or test (a demo server is not
//     production), the database exactly his_dev, the login his_app;
//   - the demo is not there yet (its first login is missing). A second run would add nothing (the seed does not refresh
//     today's queues) and costs minutes on a slow link, so a restart or a cold start costs one query;
//   - no other process is seeding: a session advisory lock on a connection of its own (Render starts the new instance
//     before it stops the old one).
// The migrations are not run here: they need the owner login, which the API never holds (npm run db:migrate does them).
// Without MIGRATION_DATABASE_URL the demo seed skips the cases whose past only the owner can write (it says which).
//
// Then the logins that need two-step login get a password that is not the public DEMO_PASSWORD: PRESENTER_PASSWORD when
// set, else a random one nobody sees. With the public one, the first visitor to try such a username (the IT administrators,
// the president) would set up two-step login on their own phone and own the login.
//
// The log says what happened in counts and outcomes only: never a password, a username or a patient.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { hashPassword } from "#platform/auth/passwords.js";
import { UTC_SESSION } from "#platform/db/client.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { assertDemoDatabase } from "#platform/seed/demo-guard.js";
import { DEMO_STAFF } from "#platform/seed/demo-staff.js";
import { seedFirstAdmin, seedPlatform } from "#platform/seed/platform-seed.js";
import { runDemoSeed } from "./demo-seed.js";

/** The advisory lock that keeps two starting processes from seeding at once. */
export const DEMO_SEED_LOCK = "his.demo_seed_on_start";

const unseen = () => randomBytes(24).toString("base64url");

/**
 * Gives every login that holds a live role needing two-step login, and has not set two-step login up, the password
 * `password` (with no change due), or a random one nobody sees when it is null. `usernames` narrows it (tests).
 * Resolves to how many logins it changed.
 */
export async function lockTwoStepLogins(prisma, { password = null, usernames = null, now = new Date() } = {}) {
  const users = await prisma.user.findMany({
    where: {
      ...(usernames ? { username: { in: [...usernames] } } : {}),
      OR: [{ mfa: { is: null } }, { mfa: { enabledAt: null } }],
      userRoles: { some: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], role: { requiresTwoFactor: true } } },
    },
    select: { id: true },
  });
  for (const u of users) {
    const passwordHash = await hashPassword(password ?? unseen());
    await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) =>
      tx.user.update({
        where: { id: u.id },
        data: { passwordHash, passwordChangedAt: now, tokenVersion: { increment: 1 }, ...(password ? { mustChangePassword: false } : {}) },
        select: { id: true },
      }),
    );
  }
  return users.length;
}

/** The base seed, as npm run db:seed makes it: the roles, then the first IT administrator (itadmin) on a database with no login. */
async function seedBase(prisma, { presenterPassword }) {
  await seedPlatform(prisma);
  const admin = await seedFirstAdmin(prisma, { username: "itadmin", passwordHash: await hashPassword(presenterPassword ?? unseen()) });
  if (admin && presenterPassword) {
    await withTx(prisma, { userId: SYSTEM_USER_ID }, (tx) => tx.user.update({ where: { id: admin.id }, data: { mustChangePassword: false }, select: { id: true } }));
  }
}

/**
 * Seeds the demo copy if every gate above holds: { outcome: "off" | "busy" | "present" | "seeded", twoStepLogins? }.
 * Throws when the guard refuses or a seed fails (server.js logs it). The other options are for tests.
 */
export async function seedDemoOnStart({
  prisma,
  config,
  logger,
  env = process.env,
  marker = DEMO_STAFF[0].username,
  guard = assertDemoDatabase,
  base = seedBase,
  runSeed = runDemoSeed,
  lockLogins = lockTwoStepLogins,
}) {
  if (!config.DEMO_SEED_ON_START) return { outcome: "off" };
  await guard(prisma, env); // before anything is written, on the client that writes
  const client = new pg.Client({ connectionString: config.DATABASE_URL, options: UTC_SESSION });
  await client.connect();
  try {
    const [{ ok }] = (await client.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok", [DEMO_SEED_LOCK])).rows;
    if (!ok) {
      logger.info("demo seed on start: another process is seeding; nothing to do here");
      return { outcome: "busy" };
    }
    if ((await prisma.user.count({ where: { username: marker } })) > 0) {
      logger.info("demo seed on start: the demo data is already there; nothing to do");
      return { outcome: "present" };
    }
    const started = Date.now();
    logger.info("demo seed on start: seeding an empty demo copy; this takes minutes, and the login screen lists the logins once it is done");
    await base(prisma, { presenterPassword: config.PRESENTER_PASSWORD ?? null });
    await runSeed({ prisma, env });
    const twoStepLogins = await lockLogins(prisma, { password: config.PRESENTER_PASSWORD ?? null });
    logger.info({ seconds: Math.round((Date.now() - started) / 1000), twoStepLogins, presenterPassword: config.PRESENTER_PASSWORD ? "set" : "unset" }, "demo seed on start: done");
    return { outcome: "seeded", twoStepLogins };
  } finally {
    await client.end(); // ends the session, and with it the lock
  }
}
