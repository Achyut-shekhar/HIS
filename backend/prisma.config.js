// Prisma CLI config. Migrations run as his_owner (MIGRATION_DATABASE_URL);
// the running app connects as his_app (DATABASE_URL) and cannot DELETE.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { defineConfig, env } from "prisma/config";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.join(here, ".env"), quiet: true });

export default defineConfig({
  schema: path.join(here, "prisma/schema"),
  migrations: {
    path: path.join(here, "prisma/migrations"),
    seed: "node --env-file=.env scripts/seed.js",
  },
  datasource: {
    url: env("MIGRATION_DATABASE_URL"),
    // Only scripts/check-drift.js sets this, to a throwaway database.
    ...(process.env.SHADOW_DATABASE_URL ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } : {}),
  },
});
