// The alert of the open critical finding for slice 34's case AL-C (E7). Only the demo seed (through the quality module's seed) calls this. The open critical finding of the radiology demo seed (a
// released CT with a subdural collection) has its alert raised 100 minutes back by that seed; on a his_dev seeded before the slice the entry has none (QG15), so the alert is raised here, as the release
// service would, at the instant given. Returns { skipped: true, reason } | { entryId, alert: { id, status, level, dueAt } } (the newest alert of the finding of the case).
import { withTx } from "#platform/db/tx.js";
import { raiseCriticalAlert } from "../features/critical/critical.alerts.js";

const alertOf = async (prisma, entryId) =>
  (await prisma.$queryRaw`SELECT id::text AS id, status, level, level_due_at AS "dueAt" FROM alert WHERE kind = 'radiology.critical_finding' AND source_id = ${entryId}::uuid ORDER BY raised_at DESC LIMIT 1`)[0] ?? null;

export async function seedDemoRadiologyAlert(prisma, { raiseAt }) {
  // The finding of the case: the newest open one, or (once the medical superintendent acknowledged it, the finding stays open) the one with an acknowledged alert.
  const [open] = await prisma.$queryRaw`SELECT e.id::text AS id FROM rad_critical_entry e WHERE e.closed_at IS NULL ORDER BY e.opened_at DESC LIMIT 1`;
  const entryId = open?.id ?? null;
  if (entryId === null) return { skipped: true, reason: "NO_OPEN_CRITICAL_FINDING" };
  let alert = await alertOf(prisma, entryId);
  if (alert === null) {
    const user = await prisma.user.findUnique({ where: { username: "ritu.kothiyal" }, select: { id: true } });
    if (!user) return { skipped: true, reason: "NO_RADIOLOGIST" };
    await withTx(prisma, { userId: user.id, sessionId: null, requestId: null }, (tx) => raiseCriticalAlert(tx, entryId, raiseAt));
    alert = await alertOf(prisma, entryId);
  }
  return { entryId, alert };
}
