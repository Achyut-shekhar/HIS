// Not billed (slice 28, E5): the three lists (work done with no charge, work done after its charge was reversed, charge exceptions waiting too long), their counts, the last nightly
// check, and the nightly job's count. Hospital-wide (billing has no department scope); opening the page writes a security event with the range only.
import { NOT_BILLED_JOB_KEY, NOT_BILLED_TABS, notBilledRunStatus } from "@his/shared/billing-control-rules";
import { NOT_BILLED_ROWS_MAX } from "@his/shared/contracts/billing-controls";
import { addDays } from "@his/shared/dates";
import * as repo from "./not-billed.repo.js";

const rowOf = (r) => ({
  id: r.id,
  tab: r.tab,
  sourceType: r.sourceType,
  doneOn: r.doneOn,
  description: r.description,
  department: r.depCode ? { code: r.depCode, name: r.depName } : null,
  link: r.exceptionId ? { kind: "EXCEPTION", id: r.exceptionId } : r.admissionId ? { kind: "ADMISSION", id: r.admissionId } : { kind: "VISIT", id: r.encounterId },
  ageDays: r.ageDays ?? null,
});

const zeros = () => Object.fromEntries(NOT_BILLED_TABS.map((t) => [t, 0]));

/** GET /billing/not-billed -> NotBilledAnswer. */
export async function notBilled({ prisma, ctx, query }) {
  const range = { from: query.from, to: query.to };
  await prisma.securityEvent.create({
    data: { kind: "billing_report_opened", userId: ctx.userId, sessionId: ctx.sessionId ?? null, detail: { report: "not_billed", from: range.from, to: range.to, csv: false } },
    select: { id: true },
  });
  const [counts, last] = await Promise.all([repo.countsOf(prisma, range), repo.lastCheck(prisma, NOT_BILLED_JOB_KEY)]);
  const tabs = {};
  const truncated = {};
  for (const tab of NOT_BILLED_TABS) {
    const rows = await repo.rowsOf(prisma, tab, range, NOT_BILLED_ROWS_MAX + 1);
    truncated[tab] = rows.length > NOT_BILLED_ROWS_MAX;
    tabs[tab] = rows.slice(0, NOT_BILLED_ROWS_MAX).map(rowOf);
  }
  return {
    from: range.from,
    to: range.to,
    counts,
    tabs,
    truncated,
    lastCheck: last ? { runDate: last.runKey, status: last.status, ranAt: new Date(last.at).toISOString(), counts: { ...zeros(), ...last.counts } } : null,
  };
}

/**
 * The nightly check's body for the run of `date` (the hospital day it runs on): counts yesterday's two lists and every exception waiting too long, as the job's result.
 * Returns { counts, status } (NEEDS_REVIEW when any count is above 0, never FAILED).
 */
export async function nightlyCounts(db, date) {
  const yesterday = addDays(date, -1);
  const counts = await repo.countsOf(db, { from: yesterday, to: yesterday });
  return { counts, status: notBilledRunStatus(counts) };
}
