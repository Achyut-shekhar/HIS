// Server-side CLI to grant a role (typically it_admin) hospital-wide using
// owner credentials (MIGRATION_DATABASE_URL).
//
//   npm run admin:grant -w backend -- --username <u> --role it_admin
import { parseArgs } from "node:util";
import { AdminGrantRefused, grantRoleByCommand } from "../src/platform/admin/admin-grant.js";
import { createPrisma } from "../src/platform/db/client.js";
import { pgCode } from "../src/platform/db/tx.js";

const USAGE = "Usage: npm run admin:grant -w backend -- --username <u> --role <role_code>";

let values;
try {
  ({ values } = parseArgs({
    options: {
      username: { type: "string" },
      role: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  }));
} catch (err) {
  console.error(`${err.message}. ${USAGE}`);
  process.exit(2);
}

if (!values.username || !values.role) {
  console.error(`Missing --username or --role. ${USAGE}`);
  process.exit(2);
}

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error("MIGRATION_DATABASE_URL is not set: this command requires database owner credentials.");
  process.exit(1);
}

const prisma = createPrisma({ url, poolMax: 2 });
try {
  const result = await grantRoleByCommand(prisma, { username: values.username, roleCode: values.role });
  if (result.outcome === "already_held") {
    console.log(`${result.username} already holds ${result.roleCode} hospital-wide.`);
  } else {
    console.log(`Granted ${result.roleCode} hospital-wide to ${result.username}.`);
  }
} catch (err) {
  // Our refusals say why; anything else (a database or connection error,
  // whose text may name the server) is printed by its code only.
  const why = err instanceof AdminGrantRefused ? err.message : `unexpected error (${pgCode(err) ?? err?.code ?? "no code"})`;
  console.error(`admin:grant failed: ${why}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
