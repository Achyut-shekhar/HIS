// Demo data for his_dev: the demo logins (clerk, cashier, doctor,
// pharmacist, billing executive, billing head, HR manager, second IT
// administrator, HR executive, each role hospital-wide), the verified
// professional registrations the doctor and pharmacist need before their
// clinical roles (entered by the HR executive, verified by the HR manager),
// 200 synthetic patients with planted near-duplicates and families sharing a
// phone, and the demo billing data (30 services, 2 panels, opening prices
// and two requests waiting for the billing head, all through maker-checker).
// Refuses any database but his_dev, any role but his_app, and
// NODE_ENV=production (demo-guard.js).
//
//   npm run db:seed:demo                         first run: creates and prints passwords once
//   npm run db:seed:demo -- --reset-passwords    new passwords for the demo logins (ends their sessions)
//
// DEMO_PASSWORD (environment only): when set, every demo login the run
// creates, or resets with --reset-passwords, gets that one password instead
// of a random one. It must pass the rule for a new password (12 to 256
// characters) or nothing runs, and it is never printed. Logins that are kept
// keep their passwords; no other login is touched. The demo logins include
// the staff later slices added (the extra doctors, emergency, medical
// records, the wards), printed in a second list; only the HR cases (a doctor
// with no role yet, someone on notice, a suspended cashier, an IT
// administrator role waiting) keep a password nobody sees.
//
// Re-running adds nothing that is already there (it writes docs/handover/demo-punches.csv again, dated yesterday).
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { demoSeedSummary, runDemoSeed } from "../src/demo-seed.js";
import { createPrisma } from "../src/platform/db/client.js";
import { demoPasswordFrom } from "../src/platform/seed/demo-staff.js";

const USAGE =
  "Usage: npm run db:seed:demo [-- --reset-passwords]. Set DEMO_PASSWORD to give every demo login this run creates or resets that password instead of a random one.";
const args = process.argv.slice(2);
// Arguments are not echoed back: only the one flag is expected.
if (args.some((a) => a !== "--reset-passwords")) {
  console.error(`Unknown argument. ${USAGE}`);
  process.exit(2);
}
// Checked before the script needs a database (runDemoSeed checks it again, first);
// the message names the rule, never the value.
try {
  demoPasswordFrom(process.env);
} catch (err) {
  console.error(`Demo seed stopped, nothing was written: ${err.message}`);
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set: run `npm run db:bootstrap` first.");
  process.exit(1);
}

const prisma = createPrisma({ url: process.env.DATABASE_URL, poolMax: 2 });
try {
  const result = await runDemoSeed({ prisma, env: process.env, resetPasswords: args.includes("--reset-passwords") });
  console.log(demoSeedSummary(result).join("\n"));
  // AT-B (slice 30): the punch file of the demo carries yesterday's date, so it is written again on every run (a file with fixed dates would be refused as older than 62 days, or as
  // a time in the future, on some day); import docs/handover/demo-punches.csv under Import punches during the demo.
  if (result.workforce?.punchFile) {
    await writeFile(fileURLToPath(new URL("../../docs/handover/demo-punches.csv", import.meta.url)), result.workforce.punchFile.csv, "utf8");
    console.log("Wrote docs/handover/demo-punches.csv: yesterday's punches for the demo to import (it adds 12, refuses 2 rows, and adds 0 the second time).");
  }
} catch (err) {
  console.error(`Demo seed stopped, nothing more was written: ${err.message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
