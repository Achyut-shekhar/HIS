// The inpatient bill (slice 24, D5 and D6, workflows Billing 4 and 6). The account is read live from the ledger; an interim or final bill is a numbered,
// frozen snapshot of it, written with its lines in one transaction. The final bill is refused, every reason at once, unless the readiness check passes
// (the facts come from the inpatient module through composition: billing never imports it). One live final bill per admission (a partial unique index),
// current while nothing was posted on the admission after it (ip_bill_is_current, read from the ledger), made again to supersede it.
//
// Lock order (every writer): the Idempotency-Key, the admission FOR UPDATE, its encounter FOR UPDATE, the readiness reads and the snapshot, the bill counter
// last. The census takes no encounter lock, so a charge it posts after the snapshot makes the bill not current (compared by row, never by time).
import { ageOn, financialYearLabel, hospitalDate } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import {
  DISCHARGE_NUMBER_SERIES,
  IP_BILL_LINE_CATEGORIES,
  dischargeNumber,
  gatePassReasons,
  inpatientBalancePaise,
  refundableCreditPaise,
  settlementPosition,
} from "@his/shared/discharge-rules";
import { CONCESSION_LINE_LABEL, interimDue, stayDayNumber } from "@his/shared/billing-control-rules";
import { PACKAGE_LINE_CATEGORY, PACKAGE_LINE_KIND, attachRefusal, packageNetChargesPaise, payerChangeRefusal } from "@his/shared/package-rules";
import { PROBLEM } from "@his/shared/problems";
import { recordAccess } from "#platform/audit/access-log.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/index.js";
import { insuranceBlockOf } from "../../internal/insurance-hooks.js";
import { fromDbSignedPaise } from "../../internal/signed-paise.js";
import * as attachRepo from "../package-attach/attach.service.js";
import { admissionPackageView, limitsOf, pendingProposalView } from "../package-attach/attach.service.js";
import * as accountRepo from "../../internal/admission-account.js";
import { pendingPayerChange } from "../payer-change/payer-change.service.js";
import { concessionsForAccount } from "../concessions/concessions.service.js";
import * as repo from "./ip-bill.repo.js";

export const BILL_SCOPE = "billing.ip_bill_make";
export const SEARCH_PAGE = 30;
/** The kind of a bill line that is an approved concession (slice 28). */
export const CONCESSION_LINE_KIND = "CONCESSION";

/** The totals as the API names them: discountsPaise is the line discounts plus the concessions applied (concessionsPaise says how much of it). */
export const apiTotals = (t) => ({ ...t, discountsPaise: t.discountsPaise + (t.concessionsPaise ?? 0) });
const LOCK_TIMEOUT = "3s";

/** The permission codes this feature reads in its answers. */
export const IP_PERMISSIONS = Object.freeze({
  read: "billing.ip_bill.read",
  make: "billing.ip_bill.make",
  settle: "billing.settlement.collect",
  refund: "billing.refund.propose",
  credit: "billing.discharge_credit.propose",
  gatePass: "inpatient.gate_pass.issue",
});
export const held = (caller, code) => caller?.permissions?.get(code)?.all === true;

// ---- Lines
const CATEGORY_OF_SOURCE = Object.freeze({
  IPD_BED_DAY: "BED",
  PHARMACY_IP_DISPENSE_LINE: "MEDICINE",
  OT_PROCEDURE: "OT",
  OT_ANAESTHESIA: "ANAESTHESIA",
  OT_TIME: "OT_TIME",
  OT_ITEM_USE: "OT_ITEM",
});
/** The bill category of a ledger row. An ordered test is lab or imaging by its service's department. */
export function categoryOf(row) {
  if (row.sourceType === "OPD_ORDER_ITEM") return row.departmentCode === "LABORATORY" ? "LAB" : row.departmentCode === "RADIOLOGY" ? "RADIOLOGY" : "OTHER";
  return CATEGORY_OF_SOURCE[row.sourceType] ?? "OTHER";
}
const clip = (s) => s.slice(0, 200);
const unitPrice = (amount, quantity) => (quantity === 1 ? amount : amount % quantity === 0 ? amount / quantity : null);

/**
 * The ledger as bill lines, oldest first: a charge, its reversal (negative) and a medicine return credit (negative). `covered` (Map charge id -> paise the package covers, from
 * ip_package_coverage) and `pkg` ({ admissionPackageId, name, versionNo, pricePaise, date }) are for an admission with a package: a charge line carries coveredPaise, and one
 * PACKAGE line at the frozen price comes first.
 */
export function linesFromLedger({ charges, credits, covered = new Map(), pkg = null, concessions = [] }) {
  const out = [];
  for (const c of charges) {
    const quantity = c.quantity ?? 1;
    const name = clip(c.description ?? c.serviceName ?? "Charge");
    const reversal = c.entryType === "REVERSAL";
    const amountPaise = reversal ? -c.amountPaise : c.amountPaise;
    out.push({
      at: c.createdAt.getTime(),
      id: c.id,
      chargeId: c.id,
      creditId: null,
      concessionId: null,
      date: c.serviceDate,
      category: categoryOf(c),
      kind: reversal ? "REVERSAL" : "CHARGE",
      description: clip(reversal ? `Cancelled: ${name}` : name),
      quantity,
      unitPricePaise: unitPrice(c.amountPaise, quantity),
      amountPaise,
      coveredPaise: reversal ? 0 : (covered.get(c.id) ?? 0),
    });
  }
  for (const k of credits) {
    const name = clip(k.description ?? k.serviceName ?? "Medicine");
    out.push({
      at: k.createdAt.getTime(),
      id: k.id,
      chargeId: null,
      creditId: k.id,
      concessionId: null,
      date: k.serviceDate,
      category: categoryOf(k),
      kind: "CREDIT",
      description: clip(`Returned unused: ${name}`),
      quantity: k.units,
      unitPricePaise: unitPrice(k.amountPaise, k.units),
      amountPaise: -k.amountPaise,
      coveredPaise: 0,
    });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at || (a.id < b.id ? -1 : 1)));
  // Slice 28: an approved concession is a negative line of its own at the end of the bill (BL16: the reason is named, the approver is not).
  for (const q of concessions) {
    out.push({
      at: Number.MAX_SAFE_INTEGER,
      id: q.id,
      chargeId: null,
      creditId: null,
      concessionId: q.id,
      date: q.decidedOn,
      category: "OTHER",
      kind: CONCESSION_LINE_KIND,
      description: clip(`${CONCESSION_LINE_LABEL}: ${q.reasonName}`),
      quantity: 1,
      unitPricePaise: null,
      amountPaise: -q.amountPaise,
      coveredPaise: 0,
    });
  }
  if (pkg) {
    out.unshift({
      at: 0,
      id: pkg.admissionPackageId,
      chargeId: null,
      creditId: null,
      concessionId: null,
      date: pkg.date,
      category: PACKAGE_LINE_CATEGORY,
      kind: PACKAGE_LINE_KIND,
      description: clip(`Package: ${pkg.name} (version ${pkg.versionNo})`),
      quantity: 1,
      unitPricePaise: pkg.pricePaise,
      amountPaise: pkg.pricePaise,
      coveredPaise: 0,
    });
  }
  return out;
}

/** The totals of a list of lines. */
export function totalsOfLines(lines, discountsPaise) {
  let chargesPaise = 0;
  let reversalsPaise = 0;
  let creditsPaise = 0;
  let packagePricePaise = 0;
  let coveredByPackagePaise = 0;
  let concessionsPaise = 0;
  for (const l of lines) {
    if (l.kind === CONCESSION_LINE_KIND) concessionsPaise -= l.amountPaise;
    else if (l.kind === "CHARGE") chargesPaise += l.amountPaise;
    else if (l.kind === "REVERSAL") reversalsPaise -= l.amountPaise;
    else if (l.kind === PACKAGE_LINE_KIND) packagePricePaise += l.amountPaise;
    else creditsPaise -= l.amountPaise;
    coveredByPackagePaise += l.coveredPaise ?? 0;
  }
  const before = packageNetChargesPaise({ packagePricePaise, chargesPaise, reversalsPaise, creditsPaise: creditsPaise + discountsPaise, coveredPaise: coveredByPackagePaise });
  // discountsPaise is the line discounts only (the column discounts_paise); concessionsPaise is the concessions applied (the column concessions_paise); the account shows their sum (apiTotals).
  return { chargesPaise, reversalsPaise, creditsPaise, discountsPaise, concessionsPaise, packagePricePaise, coveredByPackagePaise, netChargesPaise: before - concessionsPaise };
}

/** [{ category, totalPaise }] in the fixed category order, for the categories with lines (a total is signed: reversals and credits take away). */
export function categoriesOf(lines) {
  const sums = new Map();
  // a concession line carries the category OTHER but is its own group and part of totals.discountsPaise: not counted here (BL-M5)
  for (const l of lines) if (l.kind !== "CONCESSION") sums.set(l.category, (sums.get(l.category) ?? 0) + l.amountPaise);
  return IP_BILL_LINE_CATEGORIES.filter((c) => sums.has(c)).map((category) => ({ category, totalPaise: sums.get(category) }));
}

/** What the ledger says now: the lines, the totals and the money of the account. Throws when the database's own net charges and the lines disagree (a bug). */
export async function snapshotOf(db, adm) {
  const [ledger, discountsPaise, money, active, coverage, concessions] = await Promise.all([
    repo.ledgerRows(db, adm.encounterId),
    repo.discountsPaise(db, adm.encounterId),
    repo.moneyRow(db, adm.id, adm.encounterId),
    attachRepo.activeOf(db, adm.id),
    attachRepo.coverageOf(db, adm.id),
    repo.concessionLines(db, adm.id),
  ]);
  const covered = new Map(coverage.map((c) => [c.chargeId, c.coversPaise]));
  const pkg = active ? { admissionPackageId: active.admissionPackageId, name: active.packageName, versionNo: active.versionNo, pricePaise: active.pricePaise, date: active.attachedOn } : null;
  const lines = linesFromLedger({ ...ledger, covered, pkg, concessions });
  const totals = totalsOfLines(lines, discountsPaise);
  if (totals.netChargesPaise !== money.netChargesPaise) throw new Error("inpatient bill: the ledger lines and the database's net charges disagree"); // a bug
  const balancePaise = inpatientBalancePaise({ depositsPaise: money.depositsPaise, settlementsPaise: money.settlementsPaise, depositRefundsPaidPaise: money.depositRefundsPaidPaise, netChargesPaise: money.netChargesPaise });
  if (balancePaise !== money.balancePaise) throw new Error("inpatient bill: the SQL balance and the shared rule disagree"); // a bug
  // The package as the bill keeps it (with the limits used when the bill was made): written with the bill, never recomputed.
  let packageSnapshot = null;
  if (active) {
    const { limits, coveredPaise } = await limitsOf(db, adm.id, active);
    packageSnapshot = {
      admissionPackageId: active.admissionPackageId,
      package: { id: active.packageId, code: active.packageCode, name: active.packageName },
      packageVersionId: active.packageVersionId,
      versionNo: active.versionNo,
      priceListId: active.priceListId,
      priceListName: active.priceListName,
      pricePaise: active.pricePaise,
      attachedAt: active.attachedAt,
      bedDays: active.bedDays,
      bedClass: active.bedClass,
      coveredPaise,
      limits,
    };
  }
  return { lines, totals, money: { ...money, balancePaise }, admissionPackageId: active?.admissionPackageId ?? null, packageSnapshot };
}

const toPatient = (r, today) => ({
  id: r.patientId,
  uhid: r.uhid,
  fullName: r.patientName,
  sex: r.sex,
  ageText: ageText(r.birthDate, today, { estimated: r.birthDateEstimated === true }),
  ageYears: ageOn(r.birthDate, today).years,
});
const wardOf = (r) => (r.unitId ? { id: r.unitId, name: r.unitName } : null);
const bedOf = (r) => (r.bedId ? { id: r.bedId, code: r.bedCode } : null);
const payerOf = (r) => ({ kind: r.payerType === "CASH" ? "CASH" : "PANEL", payerType: r.payerType, priceListId: r.priceListId, priceList: { id: r.priceListId, name: r.priceListName } });
const withoutAt = ({ at, ...line }) => line; // eslint-disable-line no-unused-vars
const held2 = (caller, code) => caller?.permissions?.get(code)?.all === true;

const headOf = (b) => ({
  id: b.id,
  kind: b.kind,
  number: b.number,
  status: b.status,
  madeAt: b.madeAt,
  madeBy: b.madeBy,
  billedThrough: b.billedThrough,
  totalPaise: b.netChargesPaise,
  depositsPaise: b.depositsPaise,
  settlementsPaise: b.settlementsPaise,
  balancePaise: b.balancePaise,
  current: b.kind === "FINAL" ? b.current : null,
  supersededBy: b.supersededBy,
  reason: b.reason,
  // Slice 28 (E6): an interim bill the worker made on the set day says so, with the day of the stay it was made for ("Made by the system on day N of the stay").
  madeBySystem: b.madeById === SYSTEM_USER_ID,
  systemDayNumber: b.madeById === SYSTEM_USER_ID && b.stayStartedOn ? stayDayNumber(b.stayStartedOn, hospitalDate(new Date(b.madeAt))) : null,
  madeOnDay: b.madeById === SYSTEM_USER_ID && b.stayStartedOn ? stayDayNumber(b.stayStartedOn, hospitalDate(new Date(b.madeAt))) : null,
});

/** The billing facts the gate pass check and the Discharge tab read: { currentFinalBill, balancePaise, creditApproved, refundRequested } for the admission. */
export async function billFactsOf(db, admissionId) {
  const adm = await repo.accountHead(db, admissionId);
  if (!adm) return { currentFinalBill: false, balancePaise: 0, creditApproved: false, refundRequested: false };
  const [live, money] = await Promise.all([repo.liveFinal(db, adm.id), repo.moneyRow(db, adm.id, adm.encounterId)]);
  const credit = live ? await repo.creditOfBill(db, live.id) : null;
  return {
    currentFinalBill: live !== null && live.current === true,
    balancePaise: money.balancePaise,
    creditApproved: live !== null && live.current === true && credit?.status === "APPROVED",
    refundRequested: live ? await repo.refundRequestedFor(db, live.id) : false,
  };
}

async function openSessionToday(db, userId, today) {
  const [r] = await db.$queryRaw`SELECT 1 AS yes FROM cashier_session WHERE cashier_user_id = ${userId}::uuid AND status = 'OPEN' AND business_date = ${today}::date`;
  return r !== undefined;
}

/** Reads the readiness of both checks for the account (the clinical facts come from the inpatient module through `facts`). */
async function readinessOf(db, adm, { facts, now, billFacts }) {
  const nothing = { finalBill: { ready: false, reasons: [] }, gatePass: { ready: false, reasons: [] } };
  if (!facts || !repo.isBillable(adm)) return nothing;
  const row = { id: adm.id, encounterId: adm.encounterId };
  if (adm.status === "ENDED" || adm.recordKind !== null) {
    // Slice 25: a LAMA, death, referral or absconding (recorded, or the stay ended): the final bill's items 3 to 6 apply; there is no gate pass.
    const finalReasons = await facts.finalBillReasons(db, row, now);
    return { finalBill: { ready: finalReasons.length === 0, reasons: finalReasons }, gatePass: { ready: false, reasons: [] } };
  }
  const [finalReasons, clinical] = await Promise.all([facts.finalBillReasons(db, row, now), facts.clinicalFacts(db, row)]);
  const gateReasons = gatePassReasons({ ...clinical, ...billFacts });
  return { finalBill: { ready: finalReasons.length === 0, reasons: finalReasons }, gatePass: { ready: gateReasons.length === 0, reasons: gateReasons } };
}

/** GET /billing/admissions/:id/bill -> { account: BillAccount }. 404 when there is no such admission. Read-only; with `ctx` (the GET route) it writes an ACCESS row: the account names the patient and every service of the stay. */
export async function getAccount({ prisma, caller, ctx = null, id, now, facts }) {
  const today = hospitalDate(now);
  const adm = await repo.accountHead(prisma, id);
  if (!adm) throw problems.notFound();
  if (ctx) await withTx(prisma, ctx, (tx) => recordAccess(tx, "admission", adm.id));
  const [snap, receipts, refunds, exceptions, bills, live] = await Promise.all([
    snapshotOf(prisma, adm),
    repo.receiptsOf(prisma, adm.encounterId),
    repo.refundsOf(prisma, adm.encounterId),
    repo.unresolvedExceptions(prisma, adm.encounterId),
    repo.billsOf(prisma, adm.id),
    repo.liveFinal(prisma, adm.id),
  ]);
  const [pkgView, pendingPkg, insurance, live2] = await Promise.all([
    admissionPackageView(prisma, adm.id),
    pendingProposalView(prisma, adm.id),
    insuranceBlockOf(prisma, { admissionId: adm.id, balancePaise: snap.money.balancePaise }),
    attachRepo.liveRowOf(prisma, adm.id),
  ]);
  const pendingChange = await pendingPayerChange(prisma, adm.id);
  const concessionList = await concessionsForAccount(prisma, adm.id, caller);
  const finalBills = bills.filter((b) => b.kind === "FINAL");
  const finalBill = finalBills.find((b) => b.status === "LIVE") ?? null;
  const credit = finalBill ? await repo.creditOfBill(prisma, finalBill.id) : null;
  const refundRequested = finalBill ? refunds.some((r) => r.finalBillId === finalBill.id && r.status !== "REJECTED" && r.status !== "WITHDRAWN") : false;
  const current = finalBill ? finalBill.current : null;
  const { duePaise, creditPaise } = settlementPosition(snap.money.balancePaise);
  const creditApproved = finalBill !== null && current === true && credit?.status === "APPROVED";
  const billFacts = { currentFinalBill: current === true, balancePaise: snap.money.balancePaise, creditApproved, refundRequested };
  const readiness = await readinessOf(prisma, adm, { facts, now, billFacts });
  const gatePass = facts?.gatePassOf ? await facts.gatePassOf(prisma, adm.id) : null;
  const gateIssued = gatePass !== null && (gatePass.status === "VALID" || gatePass.status === "USED");
  const inWard = repo.isBillable(adm); // in the ward, or ended by LAMA, death, referral or absconding (slice 25)
  const mayMake = held(caller, IP_PERMISSIONS.make) && inWard;
  const requested = snap.money.depositRefundsRequestedUnpaidPaise;
  const creditLive = credit !== null && (credit.status === "PENDING" || credit.status === "APPROVED");
  const account = {
    admissionId: adm.id,
    ipNo: adm.admissionNo,
    status: adm.status,
    patient: toPatient(adm, today),
    department: { id: adm.departmentId, name: adm.departmentName },
    ward: wardOf(adm),
    bed: bedOf(adm),
    payer: payerOf(adm),
    lines: snap.lines.map(withoutAt).map(({ creditId, concessionId, ...l }) => ({ ...l, id: l.chargeId ?? creditId ?? concessionId ?? l.id })),
    categories: categoriesOf(snap.lines),
    totals: apiTotals(snap.totals),
    // Slice 28: the approved and pending concessions, the payer change waiting for the billing head, and the payer's price list id and type (the payer dialog hides the current one).
    concessions: concessionList,
    concessionsApprovedPaise: snap.totals.concessionsPaise,
    pendingPayerChange: pendingChange === null ? null : { approvalRequestId: pendingChange.approvalRequestId, toPriceList: { id: pendingChange.toPriceListId, name: pendingChange.toPriceListName }, toPayerType: pendingChange.toPayerType, proposedBy: { staffId: pendingChange.proposedByStaffId, fullName: pendingChange.proposedByName }, proposedAt: pendingChange.proposedAt },
    package: pkgView,
    pendingPackage: pendingPkg,
    insurance,
    money: {
      depositsPaise: snap.money.depositsPaise,
      settlementsPaise: snap.money.settlementsPaise,
      depositRefundsPaidPaise: snap.money.depositRefundsPaidPaise,
      depositRefundsRequestedUnpaidPaise: requested,
      balancePaise: snap.money.balancePaise,
      duePaise,
      creditPaise,
    },
    receipts,
    refunds: refunds.map((r) => ({ id: r.id, status: r.status, amountPaise: r.amountPaise, number: r.number })),
    exceptions: { unresolved: exceptions },
    interimBills: bills.filter((b) => b.kind === "INTERIM").map(headOf),
    finalBill: finalBill ? headOf(finalBill) : null,
    finalBillHistory: finalBills.filter((b) => b.status === "SUPERSEDED").map(headOf),
    finalBillCurrent: current,
    readiness,
    dischargeCredit: credit
      ? {
          approvalRequestId: credit.approvalRequestId,
          status: credit.finalBill.status === "SUPERSEDED" && (credit.status === "PENDING" || credit.status === "APPROVED") ? "VOID" : credit.status,
          amountPaise: credit.amountPaise,
          reason: credit.reason,
          payerReference: credit.payerReference,
          note: credit.note,
          proposedBy: credit.proposedBy,
          decidedBy: credit.decidedBy,
        }
      : null,
    refundRequested,
    gatePass,
    end: adm.recordKind ? { kind: adm.recordKind } : null,
    youCan: {
      makeInterim: mayMake,
      makeFinal: mayMake && live === null,
      makeFinalAgain: mayMake && live !== null && current === false,
      collectSettlement:
        held(caller, IP_PERMISSIONS.settle) && inWard && current === true && duePaise > 0 && !gateIssued && caller?.userId ? await openSessionToday(prisma, caller.userId, today) : false,
      requestRefund: held(caller, IP_PERMISSIONS.refund) && inWard && current === true && !gateIssued && refundableCreditPaise(snap.money.balancePaise, requested) > 0,
      proposeCredit: held(caller, IP_PERMISSIONS.credit) && inWard && current === true && duePaise > 0 && !creditLive && !gateIssued,
      issueGatePass: held(caller, IP_PERMISSIONS.gatePass) && adm.status === "IN_WARD" && adm.recordKind === null && readiness.gatePass.ready && !gateIssued,
      print: held(caller, IP_PERMISSIONS.read) && bills.length > 0,
      // Slice 27: the package and payer buttons (the server checks again when it is proposed).
      attachPackage:
        held2(caller, "billing.package.attach.propose") &&
        pendingPkg === null &&
        attachRefusal({ operation: "ATTACH", stayEnded: adm.status === "ENDED", gatePassIssued: gateIssued, hasPendingOrActive: live2 !== null }) === null,
      removePackage:
        held2(caller, "billing.package.attach.propose") &&
        pendingPkg === null &&
        attachRefusal({ operation: "REMOVE", stayEnded: adm.status === "ENDED", gatePassIssued: gateIssued, hasPendingOrActive: live2 !== null && live2.status === "ACTIVE" }) === null,
      changePayer:
        held2(caller, "billing.payer.change.propose") &&
        payerChangeRefusal({
          status: ["STARTED", "ALLOTTED", "IN_WARD"].includes(adm.status) ? "IN_WARD" : adm.status,
          ...(await accountRepo.accountFacts(prisma, { encounterId: adm.encounterId, admissionId: adm.id })),
          samePayer: false,
          payerActive: true,
        }) === null &&
        (await pendingPayerChange(prisma, adm.id)) === null,
    },
  };
  return { account };
}

// ---- Making a bill
/**
 * POST .../bill/interim, .../bill/final and .../bill/final/again -> { status: 201, replayed, billId }. The interim bill and the final bill need the admission
 * IN_WARD (409 admission_not_in_ward). The final bill: 409 final_bill_exists { billId } while a live final bill stands (use again), 409 final_bill_blocked
 * { reasons } (every reason at once), and again: 409 conflict when `billId` is not the live final bill any more.
 */
export async function makeBill({ prisma, ctx, idem, admissionId, kind, again = null, now, facts }) {
  const out = await withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
    return idempotent(tx, idem, () => makeBillIn(tx, { admissionId, kind, again, now, facts }));
  });
  return { status: out.status, replayed: out.replayed, billId: out.resourceId };
}

/**
 * The bill itself, inside the caller's transaction (makeBill's, after its idempotency key; the worker's interim job, as the system user): { status: 201, resourceId }. Lock order: the admission
 * FOR UPDATE, its encounter, the snapshot, the counter last.
 */
export async function makeBillIn(tx, { admissionId, kind, again = null, now, facts }) {
  const today = hospitalDate(now);
  const adm = await repo.lockAdmission(tx, admissionId);
  if (!adm) throw problems.notFound();
  if (!adm.billable) throw new HttpProblem(409, PROBLEM.ADMISSION_NOT_IN_WARD, "A bill is made only while the patient is in the ward, or after a LAMA, death, referral or absconding", { status: adm.status });
  let supersedes = null;
  if (kind === "FINAL") {
    const live = await repo.lockLiveFinal(tx, adm.id);
    if (again === null && live) throw new HttpProblem(409, PROBLEM.FINAL_BILL_EXISTS, "A final bill is already made: make it again if charges were posted after it", { billId: live.id, current: live.current });
    if (again !== null && (!live || live.id !== again.billId)) throw problems.conflict();
    if (!facts) throw new Error("makeBill: the inpatient readiness facts were not composed in"); // composition bug
    const reasons = await facts.finalBillReasons(tx, { id: adm.id, encounterId: adm.encounterId }, now);
    if (reasons.length > 0) throw new HttpProblem(409, PROBLEM.FINAL_BILL_BLOCKED, "The final bill cannot be made yet", { reasons });
    supersedes = live;
  }
  const snap = await snapshotOf(tx, adm);
  if (supersedes && (await repo.supersede(tx, supersedes.id)) !== 1) throw new Error("makeBill: the locked final bill was not superseded"); // a bug
  const label = financialYearLabel(today);
  const series = kind === "FINAL" ? DISCHARGE_NUMBER_SERIES.FINAL_BILL : DISCHARGE_NUMBER_SERIES.INTERIM_BILL;
  const n = await nextInSeries(tx, { series, period: label }); // the counter last
  const billId = await repo.insertBill(tx, {
    number: dischargeNumber(kind === "FINAL" ? "FINAL_BILL" : "INTERIM_BILL", today, n),
    kind,
    admissionId: adm.id,
    patientId: adm.patientId,
    encounterId: adm.encounterId,
    priceListId: adm.priceListId,
    billedThrough: kind === "FINAL" ? today : null,
    ...snap.totals,
    coveredPaise: snap.totals.coveredByPackagePaise,
    admissionPackageId: snap.admissionPackageId,
    packageSnapshot: snap.packageSnapshot,
    depositsPaise: snap.money.depositsPaise,
    settlementsPaise: snap.money.settlementsPaise,
    depositRefundsPaidPaise: snap.money.depositRefundsPaidPaise,
    balancePaise: snap.money.balancePaise,
    supersedesId: supersedes ? supersedes.id : null,
    reason: again ? again.reason : null,
  });
  await repo.insertLines(tx, billId, snap.lines);
  return { status: 201, resourceId: billId };
}

/**
 * The worker's interim bill for one admission on the set day (slice 28, E6), inside a system-user transaction: under the admission lock it asks the shared rule again (in the ward, day N, 2N ...
 * of the stay, no interim bill of anyone dated within the last N days, today included) and makes the bill through the same code as the executive's. { made: true, dayNumber } or
 * { made: false, reason }. `runDate` is the hospital date the run is for: a run for a date that has just ended, made after midnight, still decides by that date.
 */
export async function makeSystemInterim(tx, { admissionId, runDate, everyDays, now }) {
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
  const adm = await repo.lockAdmission(tx, admissionId);
  if (!adm) return { made: false, reason: "NOT_FOUND" };
  const facts = await repo.interimFacts(tx, adm.id);
  const due = interimDue({ status: adm.status, stayStartedOn: facts.stayStartedOn, today: runDate, everyDays, lastInterimOn: facts.lastInterimOn });
  if (!due.due) return { made: false, reason: due.reason };
  await makeBillIn(tx, { admissionId: adm.id, kind: "INTERIM", now, facts: null });
  return { made: true, dayNumber: due.dayNumber };
}

// ---- Reading a bill
const receiptsAsOf = (receipts, madeAt) => receipts.filter((r) => r.receivedAt <= madeAt);

/** GET /billing/ip-bills/:id -> { bill }: the snapshot, never recomputed. every read writes an ACCESS row; `print` (the print route) adds printedAt and printedBy. */
export async function getBill({ prisma, ctx, caller = null, id, now, print = false }) {
  const today = hospitalDate(now);
  return withTx(prisma, ctx, async (tx) => {
    const head = await repo.billById(tx, id);
    if (!head) throw problems.notFound();
    const adm = await repo.accountHead(tx, head.admissionId);
    const [lines, allReceipts] = await Promise.all([repo.linesOf(tx, head.id), repo.receiptsOf(tx, adm.encounterId)]);
    const receipts = receiptsAsOf(allReceipts, head.madeAt);
    const { duePaise, creditPaise } = settlementPosition(head.balancePaise);
    const bill = {
      ...headOf(head),
      admissionId: head.admissionId,
      ipNo: adm.admissionNo,
      patient: toPatient(adm, today),
      payer: { kind: head.payerKind, priceList: head.priceList },
      package: head.packageSnapshot === null ? null : { ...head.packageSnapshot, limits: undefined },
      limits: head.packageSnapshot?.limits ?? [],
      lines,
      categories: categoriesOf(lines),
      totals: {
        chargesPaise: head.chargesPaise,
        reversalsPaise: head.reversalsPaise,
        creditsPaise: head.creditsPaise,
        discountsPaise: head.discountsPaise + head.concessionsPaise,
        concessionsPaise: head.concessionsPaise,
        packagePricePaise: head.packagePricePaise,
        coveredByPackagePaise: head.coveredPaise,
        netChargesPaise: head.netChargesPaise,
      },
      receipts,
      deposits: receipts.filter((r) => r.kind === "DEPOSIT").map((r) => ({ id: r.id, number: r.number, amountPaise: r.amountPaise, receivedAt: r.receivedAt })),
      amountDuePaise: duePaise,
      depositToRefundPaise: creditPaise,
    };
    await recordAccess(tx, "admission", head.admissionId);
    if (!print) return { bill };
    const [me] = await tx.$queryRaw`
      SELECT coalesce(his_user_staff_name(u.id), u.display_name) AS "fullName", his_user_staff_id(u.id)::text AS "staffId" FROM app_user u WHERE u.id = ${ctx.userId}::uuid`;
    return { bill, printedAt: now.toISOString(), printedBy: { staffId: me?.staffId ?? caller?.staffId ?? null, fullName: me?.fullName ?? "Unknown" } };
  });
}

// ---- Search
const encodeOffset = (n) => Buffer.from(`o:${n}`).toString("base64url");
function decodeOffset(cursor) {
  if (cursor === undefined) return 0;
  const m = /^o:([0-9]{1,6})$/.exec(typeof cursor === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(cursor) ? Buffer.from(cursor, "base64url").toString("utf8") : "");
  if (!m) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return Number(m[1]);
}

/** POST /billing/ip-accounts/search -> { entries, nextCursor }. */
export async function searchAccounts({ prisma, body }) {
  const offset = decodeOffset(body.cursor);
  const rows = await repo.searchRows(prisma, { text: body.text, status: body.status, limit: SEARCH_PAGE + 1, offset, interimToday: body.interimToday === true });
  const page = rows.slice(0, SEARCH_PAGE);
  return {
    entries: page.map((r) => ({
      admissionId: r.admissionId,
      ipNo: r.ipNo,
      status: r.status,
      patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
      ward: r.unitId ? { id: r.unitId, name: r.unitName } : null,
      bed: r.bedId ? { id: r.bedId, code: r.bedCode } : null,
      department: { id: r.departmentId, name: r.departmentName },
      payerKind: r.payerType === "CASH" ? "CASH" : "PANEL",
      balancePaise: fromDbSignedPaise(String(r.balance)),
      finalBill: r.finalBillId ? { id: r.finalBillId, number: r.finalBillNumber, current: r.finalBillCurrent === true } : null,
    })),
    nextCursor: rows.length > SEARCH_PAGE ? encodeOffset(offset + SEARCH_PAGE) : null,
  };
}


