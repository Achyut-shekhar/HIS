// A released blood count on an inpatient's order is amended by the pathologist, through the real service (slice 26, MR-E: a report changed after the record was
// closed). Only the demo seed calls this. Re-runs add nothing: a report that already has a version 2 is left alone.
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { fingerprint } from "#platform/idempotency/index.js";
import { AMEND_SCOPE, amend } from "../features/results/results.service.js";

/** Amends the report of the order item `itemId`. Returns { amended: true } or { amended: false, reason }. */
export async function seedDemoWardLabAmend(prisma, { now = () => new Date(), itemId } = {}) {
  const today = hospitalDate(now());
  const pathologist = await prisma.user.findUnique({ where: { username: "shalini.raturi" }, select: { id: true } });
  if (!pathologist) return { amended: false, reason: "NO_DEMO_USER" };
  const [result] = await prisma.$queryRaw`SELECT id::text AS id, version, status::text AS status, report_version AS "reportVersion" FROM lab_result WHERE order_item_id = ${itemId}::uuid`;
  if (!result || result.status !== "RELEASED") return { amended: false, reason: "NOT_RELEASED" };
  if (result.reportVersion > 1) return { amended: false, reason: "ALREADY_AMENDED" };
  const body = { version: result.version, reason: "The platelet count was transcribed wrongly from the analyser; corrected after a re-run", values: [{ parameter: "HB", value: "13.2" }, { parameter: "TLC", value: "8.4" }, { parameter: "PLT", value: "246" }] };
  await amend({ prisma, ctx: { userId: pathologist.id, sessionId: null, requestId: null }, idem: { key: randomUUID(), scope: AMEND_SCOPE, requestHash: fingerprint(AMEND_SCOPE, { orderItemId: itemId }) }, orderItemId: itemId, body, today });
  return { amended: true };
}
