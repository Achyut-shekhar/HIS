// Prisma client over node-postgres (Prisma 7 needs a driver adapter).
// One client per process; size the pool against the connection budget.
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

// Prisma's Postgres adapter assumes every connection runs in UTC: it sends a
// Date as UTC wall-clock time without an offset and reads timestamptz the same
// way. On a server whose default zone is, say, Asia/Kolkata, every time it
// writes is stored 5h30m off and every time the database makes (now(), audit
// stamps) is read 5h30m off. So each connection is forced to UTC here, the
// database default is UTC too (migration), and start-up refuses anything else.
// Hospital-local dates come from hospital_date(), never from the session zone.
export const UTC_SESSION = "-c TimeZone=UTC";

export function createPrisma({ url, poolMax = 10 }) {
  const adapter = new PrismaPg({ connectionString: url, max: poolMax, options: UTC_SESSION });
  const prisma = new PrismaClient({ adapter });
  // Nothing is deleted, only amended. The database role has no DELETE grant;
  // this fails earlier with a clearer message.
  return prisma.$extends({
    query: {
      $allModels: {
        delete() {
          throw new Error("Rows are never deleted: amend, void or revoke instead.");
        },
        deleteMany() {
          throw new Error("Rows are never deleted: amend, void or revoke instead.");
        },
      },
    },
  });
}

/**
 * Throws unless this client's connections run in UTC and a time the database
 * makes reads back as the same instant. Run at start-up.
 */
export async function assertUtcSessions(prisma) {
  const [{ tz, epoch }] = await prisma.$queryRaw`
    SELECT current_setting('TimeZone') AS tz, extract(epoch FROM now())::float8 AS epoch`;
  const [{ dbNow }] = await prisma.$queryRaw`SELECT now() AS "dbNow"`;
  const skewMs = Math.abs(dbNow.getTime() - epoch * 1000);
  if (tz !== "UTC" || skewMs > 1000) {
    throw new Error(`Database sessions must run in UTC (got ${tz}, ${Math.round(skewMs / 60000)} min skew); times would be stored wrong.`);
  }
}
