// Server-side CLI to set one of the settings the API and the worker share (table app_setting), using owner credentials
// (MIGRATION_DATABASE_URL). The database checks the key and the shape of the value.
//
//   npm run setting:set -w backend -- census_first_date 2026-12-19
//   npm run setting:set -w backend -- refresh_token_retention_days 90
//   npm run setting:set -w backend -- round_due_time 12:00      (ward rounds: Not seen today after this hospital time)
//   npm run setting:set -w backend -- handover_first_date 2026-12-20   (nursing handover: the "not done" flag starts from this shift date)
//
// census_first_date switches the midnight census on: it first runs for that date (never an earlier one) and no room charge is posted
// for earlier days. Choose it as the first date the hospital wants room charges from; it is written under the system user and audited.
import { parseArgs } from "node:util";
import { createPrisma } from "../src/platform/db/client.js";
import { SYSTEM_USER_ID, pgCode, withTx } from "../src/platform/db/tx.js";
import { SETTING_KEYS, setSetting } from "../src/platform/settings/index.js";

const USAGE = `Usage: npm run setting:set -w backend -- <${Object.values(SETTING_KEYS).join(" | ")}> <value>`;

let positionals;
try {
  ({ positionals } = parseArgs({ options: {}, strict: true, allowPositionals: true }));
} catch (err) {
  console.error(`${err.message}. ${USAGE}`);
  process.exit(2);
}
const [key, value] = positionals;
if (positionals.length !== 2 || !Object.values(SETTING_KEYS).includes(key)) {
  console.error(USAGE);
  process.exit(2);
}
const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error("MIGRATION_DATABASE_URL is not set: this command requires database owner credentials.");
  process.exit(1);
}

const prisma = createPrisma({ url, poolMax: 1 });
try {
  await withTx(prisma, { userId: SYSTEM_USER_ID, requestId: "cli:setting:set" }, (tx) => setSetting(tx, key, value));
  console.log(`Set ${key}.`);
} catch (err) {
  // The value is not echoed; a database refusal (a malformed value) is reported by its code only.
  console.error(`setting:set failed: ${pgCode(err) === "23514" ? "the value is not valid for this setting" : `unexpected error (${pgCode(err) ?? err?.code ?? "no code"})`}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
