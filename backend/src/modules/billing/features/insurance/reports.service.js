// The insurance desk's reports and rules (slice 27, E5): outstanding claims with ageing buckets, deductions by reason for a month, the deduction reasons, and the claim
// upload days per payer (set by the billing head, a new row each time so the history stays). All reads; ageing is counted in hospital dates, so it turns over at midnight IST.
import { hospitalDate } from "@his/shared/dates";
import { AGEING_BUCKETS, CLAIM_UPLOAD_DAYS_DEFAULT, ageingBucket, ageingDaysAt } from "@his/shared/insurance-rules";
import { withTx } from "#platform/db/tx.js";
import { problems } from "#platform/http/problem.js";
import * as repo from "./insurance.repo.js";

const iso = (d) => new Date(d).toISOString();
const emptyCells = () => Object.fromEntries(AGEING_BUCKETS.map((b) => [b.code, { count: 0, amountPaise: 0 }]));
const add = (cells, bucket, paise) => {
  cells[bucket].count += 1;
  cells[bucket].amountPaise += paise;
};

/** GET /billing/insurance/outstanding -> OutstandingAnswer: claims still owed by a payer on an ended stay, by ageing bucket from the gate pass date. */
export async function outstanding({ prisma, now }) {
  const rows = await repo.outstandingClaimRows(prisma);
  const payers = new Map();
  const totals = { byBucket: emptyCells(), count: 0, amountPaise: 0 };
  const claims = rows.map((r) => {
    const outstandingPaise = Number(r.outstanding);
    const days = ageingDaysAt(r.gatePassAt, now);
    const bucket = ageingBucket(days);
    let p = payers.get(r.payerId);
    if (!p) payers.set(r.payerId, (p = { priceListId: r.payerId, payerName: r.payerName, byBucket: emptyCells(), count: 0, amountPaise: 0 }));
    add(p.byBucket, bucket, outstandingPaise);
    p.count += 1;
    p.amountPaise += outstandingPaise;
    add(totals.byBucket, bucket, outstandingPaise);
    totals.count += 1;
    totals.amountPaise += outstandingPaise;
    return { caseId: r.caseId, ipNo: r.ipNo, patientName: r.patientName, payerName: r.payerName, creditPaise: Number(r.credit), outstandingPaise, gatePassDate: hospitalDate(new Date(r.gatePassAt)), ageingDays: days, bucket };
  });
  claims.sort((a, b) => b.ageingDays - a.ageingDays || a.caseId.localeCompare(b.caseId));
  return {
    today: hospitalDate(now),
    buckets: AGEING_BUCKETS.map((b) => ({ code: b.code, label: b.label })),
    payers: [...payers.values()].sort((a, b) => a.payerName.localeCompare(b.payerName)),
    totals,
    claims,
  };
}

/** GET /billing/insurance/deductions?month=YYYY-MM -> DeductionsAnswer (the month in hospital dates). */
export async function deductions({ prisma, month }) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const rows = (await repo.deductionRows(prisma, { monthStart: `${month}-01`, monthEnd: `${month}-${String(last).padStart(2, "0")}` })).map((r) => ({
    reason: r.reason,
    label: r.label,
    priceListId: r.priceListId,
    payerName: r.payerName,
    count: r.count,
    amountPaise: Number(r.amount),
  }));
  const by = new Map();
  for (const r of rows) {
    const x = by.get(r.reason) ?? { reason: r.reason, label: r.label, count: 0, amountPaise: 0 };
    x.count += r.count;
    x.amountPaise += r.amountPaise;
    by.set(r.reason, x);
  }
  const byReason = [...by.values()].sort((a, b) => b.amountPaise - a.amountPaise || a.reason.localeCompare(b.reason));
  return { month, rows, byReason, totals: { count: byReason.reduce((s, x) => s + x.count, 0), amountPaise: byReason.reduce((s, x) => s + x.amountPaise, 0) } };
}

/** GET /billing/insurance/deduction-reasons -> { reasons }. */
export async function deductionReasons({ prisma }) {
  return { reasons: await repo.deductionReasons(prisma) };
}

const ruleOf = (list, latest) => ({
  priceListId: list.id,
  payerName: list.name,
  payerType: list.payerType,
  claimUploadDays: latest ? latest.days : CLAIM_UPLOAD_DAYS_DEFAULT,
  isDefault: !latest,
  effectiveFrom: latest ? iso(latest.setAt) : null,
  setBy: latest ? { staffId: latest.staffId ?? null, fullName: latest.staffName } : null,
});

/** GET /billing/insurance/payer-rules -> PayerRulesAnswer: every active insurer, TPA and scheme with its claim upload days and the history. */
export async function payerRules({ prisma, caller }) {
  const { lists, history } = await repo.payerRulesRows(prisma);
  return {
    defaultUploadDays: CLAIM_UPLOAD_DAYS_DEFAULT,
    rules: lists.map((l) => {
      const mine = history.filter((h) => h.priceListId === l.id);
      return {
        ...ruleOf(l, mine[0] ?? null),
        history: mine.map((h) => ({ claimUploadDays: h.days, setBy: { staffId: h.staffId ?? null, fullName: h.staffName }, setAt: iso(h.setAt), note: h.note })),
      };
    }),
    youCan: { set: caller?.permissions?.get("billing.insurance.rules")?.all === true },
  };
}

/** PUT /billing/insurance/payer-rules/:priceListId -> { rule }: a new row (the history stays). 404 for a list that is not an active insurer, TPA or scheme. */
export async function setPayerRule({ prisma, ctx, priceListId, body }) {
  const list = await repo.activeInsurerList(prisma, priceListId);
  if (!list) throw problems.notFound();
  await withTx(prisma, ctx, (tx) => repo.insertPayerRule(tx, { priceListId, days: body.claimUploadDays, note: body.note ?? null }));
  const { rules } = await payerRules({ prisma, caller: null });
  const { history: _history, ...rule } = rules.find((r) => r.priceListId === priceListId);
  return { rule };
}
