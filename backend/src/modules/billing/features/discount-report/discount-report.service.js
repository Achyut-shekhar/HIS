// The monthly discounts report (slice 28, E4, BL13) and its CSV. By approval date in hospital time; no patient names; opening it (or downloading it) writes a security event with
// the range, never an amount or a name. The count above each approver's limit at the time must be 0 (aboveLimitCount).
import { CSV_COLUMNS, DISCOUNT_KINDS, aboveLimit, monthRange, reportRangeProblem } from "@his/shared/billing-control-rules";
import { formatPaisePlain } from "@his/shared/money";
import { problems } from "#platform/http/problem.js";
import { csvLine } from "../day-close/day-close.policy.js";
import * as repo from "./discount-report.repo.js";

/** The month or custom range of a validated query as { from, to, month }; 422 for a range that is too long. */
export function rangeOf(query) {
  if (query.month !== undefined) {
    const m = monthRange(query.month);
    return { from: m.from, to: m.to, month: m.month };
  }
  const problem = reportRangeProblem(query.from, query.to);
  if (problem) throw problems.validation([{ field: "to", message: problem === "TOO_LONG" ? "Choose at most 366 days" : "Choose the first and last day" }]);
  return { from: query.from, to: query.to, month: null };
}

async function logOpened(prisma, ctx, { range, csv }) {
  await prisma.securityEvent.create({
    data: { kind: "billing_report_opened", userId: ctx.userId, sessionId: ctx.sessionId ?? null, detail: { report: "discounts", from: range.from, to: range.to, csv } },
    select: { id: true },
  });
}

const group = (rows, keyOf, init) => {
  const m = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const g = m.get(k) ?? init(r);
    g.count += 1;
    g.amountPaise += r.amountPaise;
    if (r.aboveLimit && "aboveLimitCount" in g) g.aboveLimitCount += 1;
    m.set(k, g);
  }
  return [...m.values()];
};

/** GET /billing/discounts/report -> DiscountReportAnswer. */
export async function discountReport({ prisma, ctx, query, csv = false }) {
  const range = rangeOf(query);
  const found = await repo.reportRows(prisma, range);
  const rows = found.map((r) => ({
    id: r.id,
    date: r.date,
    kind: r.kind,
    number: r.number,
    department: r.department,
    amountPaise: r.amountPaise,
    reasonCode: r.reasonCode,
    reasonName: r.reasonName,
    proposedBy: { username: r.proposedBy },
    approvedBy: { username: r.approvedBy ?? r.proposedBy, roleCode: r.roleCode ?? "" },
    limitPaise: r.limitPaise,
    hasLimit: r.approvedBy !== null && r.approvedBy !== undefined && r.hasLimit === true,
    // a deduction nobody approved yet has no approver: nothing to check; a decision with no limit row at the time is above any limit
    aboveLimit: r.approvedBy === null || r.approvedBy === undefined ? false : aboveLimit(r.limitAmountPaise, r.hasLimit ? r.limitPaise : undefined),
  }));
  await logOpened(prisma, ctx, { range, csv });
  const answer = {
    from: range.from,
    to: range.to,
    month: range.month,
    rows,
    totals: {
      count: rows.length,
      amountPaise: rows.reduce((s, r) => s + r.amountPaise, 0),
      byReason: group(rows, (r) => r.reasonCode, (r) => ({ reasonCode: r.reasonCode, reasonName: r.reasonName, count: 0, amountPaise: 0 })),
      byKind: DISCOUNT_KINDS.map((kind) => ({ kind, ...group(rows.filter((r) => r.kind === kind), () => kind, () => ({ count: 0, amountPaise: 0 }))[0] }))
        .filter((k) => k.count),
      byApproverRole: group(
        rows.filter((r) => r.approvedBy.roleCode !== ""),
        (r) => r.approvedBy.roleCode,
        (r) => ({ roleCode: r.approvedBy.roleCode, roleName: found.find((f) => f.id === r.id)?.roleName ?? r.approvedBy.roleCode, count: 0, amountPaise: 0, aboveLimitCount: 0 }),
      ),
      byDepartment: group(rows, (r) => r.department?.code ?? "", (r) => ({ departmentCode: r.department?.code ?? null, departmentName: r.department?.name ?? null, count: 0, amountPaise: 0 })),
    },
    aboveLimitCount: rows.filter((r) => r.aboveLimit).length,
  };
  return { answer, range };
}

/** The CSV of the same rows: CSV_COLUMNS, formula-escaped, no patient names. */
export function reportCsv(answer) {
  const lines = [csvLine(CSV_COLUMNS)];
  for (const r of answer.rows) {
    lines.push(csvLine([r.date, r.kind, r.number, r.department?.code ?? "", formatPaisePlain(r.amountPaise), r.reasonName, r.proposedBy.username, r.approvedBy.username]));
  }
  return `${lines.join("\r\n")}\r\n`;
}
