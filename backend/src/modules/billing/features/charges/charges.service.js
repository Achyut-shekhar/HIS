// Charges (spec slice 3, decisions S5 and S8): every charge comes from
// something that happened, priced from the tariff by the server, in the
// transaction that records the happening. A missing price never blocks care:
// it is a charge exception, which billing resolves later (slice 6).
//
// For opd (through billing's index.js), in the visit's own transaction:
//   const fee = await priceFee(tx, { priceListId, on, serviceId, doctorStaffId });
//   ... the visit is written ...
//   await postFee(tx, { fee, encounterId, patientId, sourceType: "OPD_CONSULTATION", sourceId: encounterId });
// and feesOfVisits for the visit view and the fees due.
import { PROBLEM } from "@his/shared/problems";
import { linePricePaise, priceOfPicks } from "@his/shared/pharmacy-rules";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockVisitOf } from "../../internal/charge-money.js";
import { MAX_PRICE_ITEMS, resolvePrice, resolvePrices } from "../pricing/pricing.service.js";
import { chargeDoctor, feeOf, statementTotals, toStatementLine } from "./charges.policy.js";
import * as repo from "./charges.repo.js";

/** Charge exceptions GET /billing/charge-exceptions lists (newest first). */
export const MAX_EXCEPTIONS_LISTED = 200;

/**
 * What the service costs for this visit, as resolvePrice decides it, priced
 * per doctor only when the service is: { priceListId, serviceDate, serviceId,
 * doctorStaffId (null unless priced per doctor), status: "PRICED", amountPaise,
 * tariffId, cash } or { ..., status: "NO_TARIFF", reason }. `cash`: the visit's
 * list is the CASH list (the fee is paid at the counter). Throws (a 500) on an
 * unknown service or list: the caller checked both.
 */
export async function priceFee(tx, { priceListId, on, serviceId, doctorStaffId }) {
  const service = await repo.serviceForCharge(tx, serviceId);
  if (!service) throw new Error("priceFee: no service has this id");
  const doctor = chargeDoctor(service, doctorStaffId);
  const price = await resolvePrice(tx, { priceListId, on, serviceId, doctorId: doctor });
  const base = { priceListId, serviceDate: on, serviceId, doctorStaffId: doctor };
  if (price.status === "NO_TARIFF") return { ...base, status: "NO_TARIFF", reason: price.reason };
  return { ...base, status: "PRICED", amountPaise: price.amountPaise, tariffId: price.tariffId };
}

/**
 * Writes the fee priceFee priced: a charge, or a charge exception. Returns
 * { chargeId } or { exceptionId }. The database checks the row against the
 * visit and the tariff (charge_guard, charge_exception_guard).
 */
export async function postFee(tx, { fee, encounterId, patientId, sourceType, sourceId, quantity = null }) {
  const row = {
    patientId,
    encounterId,
    sourceType,
    sourceId,
    serviceId: fee.serviceId,
    doctorStaffId: fee.doctorStaffId,
    priceListId: fee.priceListId,
    serviceDate: fee.serviceDate,
    quantity,
  };
  if (fee.status === "NO_TARIFF") return { exceptionId: await repo.insertException(tx, { ...row, reason: fee.reason }) };
  // A charge with a quantity (the OT time: started 30-minute blocks, slice 22) is the unit price times the quantity; the database checks it against the tariff.
  return { chargeId: await repo.insertCharge(tx, { ...row, tariffId: fee.tariffId, amountPaise: fee.amountPaise * (quantity ?? 1) }) };
}

/**
 * Each visit's fee: Map encounterId -> { status, amountPaise, receiptId }
 * (feeOf). A visit without rows is absent.
 */
export async function feesOfVisits(db, encounterIds) {
  const rows = await repo.chargesOfVisits(db, encounterIds);
  const byVisit = new Map();
  for (const r of rows) (byVisit.get(r.encounterId) ?? byVisit.set(r.encounterId, []).get(r.encounterId)).push(r);
  const out = new Map();
  for (const [id, list] of byVisit) out.set(id, feeOf(list));
  return out;
}

/** The visit's late-priced fee still to be collected ({ id, amountPaise, payablePaise, discount, serviceName }), or null (see repo.unpaidLateFee). */
export const lateFeeOfVisit = (db, encounterId) => repo.unpaidLateFee(db, encounterId);

/**
 * What the visit still owes at the cashier, for the emergency disposition's snapshot and the case page (never typed in):
 * { duesPaise, status: "SETTLED" | "OUTSTANDING" | "PANEL", payerKind }, or null when there is no such visit. A panel visit is PANEL
 * (billed to the panel; its cash charges, if any, still count in duesPaise).
 */
export async function duesOfVisit(db, encounterId) {
  const r = await repo.duesOfVisit(db, encounterId);
  if (!r) return null;
  const status = r.payerKind === "PANEL" ? "PANEL" : r.duesPaise === 0 ? "SETTLED" : "OUTSTANDING";
  return { duesPaise: r.duesPaise, status, payerKind: r.payerKind };
}

/** The visit's unpaid cash charges above zero (for a payment, inside its transaction). */
export const unpaidCashCharges = (tx, encounterId) => repo.unpaidCashCharges(tx, encounterId);

/**
 * GET /billing/charge-exceptions?status=: { exceptions }, newest first. Each unresolved one says what pricing it now would
 * post: price { amountPaise, on: "SERVICE_DATE" | "TODAY" } or null when no tariff is in force on its date or today, and
 * canPrice (a price exists, the visit is still open and an ordered test is not cancelled). A priced one names who priced it,
 * when and the charge.
 */
export async function listChargeExceptions(db, { status = "unresolved", today }) {
  const rows = await repo.listExceptions(db, MAX_EXCEPTIONS_LISTED, status);
  const open = rows.filter((r) => r.resolvedAt === null);
  // One price lookup per (list, date): the service date first, then today for those without a price then.
  const priced = new Map();
  const lookup = async (list, on, wanted) => {
    for (let i = 0; i < wanted.length; i += MAX_PRICE_ITEMS) {
      const chunk = wanted.slice(i, i + MAX_PRICE_ITEMS);
      const out = await resolvePrices(db, { priceListId: list, on, items: chunk.map((r) => ({ serviceId: r.service.id, doctorId: r.doctor?.staffId ?? null })) });
      chunk.forEach((r, k) => {
        if (out[k].status === "PRICED" && !priced.has(r.id)) priced.set(r.id, { amountPaise: out[k].amountPaise * (r.quantity ?? 1), on: on === r.serviceDate ? "SERVICE_DATE" : "TODAY" });
      });
    }
  };
  const groups = (list) => Map.groupBy(list, (r) => `${r.priceList.id}|${r.serviceDate}`);
  for (const wanted of groups(open).values()) await lookup(wanted[0].priceList.id, wanted[0].serviceDate, wanted);
  const later = open.filter((r) => !priced.has(r.id) && r.serviceDate !== today);
  for (const wanted of Map.groupBy(later, (r) => r.priceList.id).values()) await lookup(wanted[0].priceList.id, today, wanted);
  return {
    exceptions: rows.map(({ stale, ...r }) => {
      if (r.resolvedAt !== null) return { ...r, price: null, canPrice: false };
      const price = priced.get(r.id) ?? null;
      const stillOpen = r.visit.status !== "CANCELLED" && r.visit.status !== "NOT_SEEN" && (r.kind !== "ORDER" || r.itemStatus === "ORDERED") && !stale;
      return { ...r, price, canPrice: price !== null && stillOpen };
    }),
  };
}

export const PRICE_EXCEPTION_SCOPE = "billing.exception_price";

/**
 * POST /billing/charge-exceptions/:id/price: { replayed, status, charge: { id, amountPaise, payablePaise, serviceDate, pricedOn,
 * kind, serviceName, visit } }. The charge is posted from the tariff in force on the exception's service date or, where none
 * was, today's (M11); never a typed price. 404 no exception; 409 already_priced { chargeId }, no_tariff, item_cancelled,
 * invalid_state { status } (the visit was cancelled or closed as not seen). The database checks the charge and the exception.
 */
export async function priceException({ prisma, ctx, idem, id, today }) {
  return withTx(prisma, ctx, async (tx) => {
    await tx.$executeRaw`SELECT set_config('lock_timeout', '3s', true)`;
    const out = await idempotent(tx, idem, async () => {
      const seen = await repo.lockException(tx, id);
      if (!seen) throw problems.notFound();
      await lockVisitOf(tx, seen.encounterId);
      const x = await repo.lockException(tx, id); // again, under the visit's lock
      if (x.resolved) throw new HttpProblem(409, PROBLEM.ALREADY_PRICED, "This exception is already priced", { chargeId: x.chargeId });
      if (x.visitStatus === "CANCELLED" || x.visitStatus === "NOT_SEEN") {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "This visit is cancelled or closed as not seen: nothing is charged for it now", { status: x.visitStatus });
      }
      if (x.stale) {
        throw new HttpProblem(409, PROBLEM.INVALID_STATE, "A later census replaced this bed-day: nothing is charged for it", { status: "SUPERSEDED" });
      }
      if (x.sourceType === "OPD_ORDER_ITEM" && x.itemStatus !== "ORDERED") {
        throw new HttpProblem(409, PROBLEM.ITEM_CANCELLED, "This test is cancelled: nothing is charged for it");
      }
      let fee = await priceFee(tx, { priceListId: x.priceListId, on: x.serviceDate, serviceId: x.serviceId, doctorStaffId: x.doctorStaffId });
      if (fee.status !== "PRICED" && x.serviceDate !== today) {
        fee = await priceFee(tx, { priceListId: x.priceListId, on: today, serviceId: x.serviceId, doctorStaffId: x.doctorStaffId });
      }
      if (fee.status !== "PRICED") {
        throw new HttpProblem(409, PROBLEM.NO_TARIFF, "No price is in force for this service yet: ask the billing head to approve one first");
      }
      const { chargeId } = await postFee(tx, { fee, encounterId: x.encounterId, patientId: x.patientId, sourceType: x.sourceType, sourceId: x.sourceId, quantity: x.quantity });
      if ((await repo.resolveException(tx, { id: x.id, chargeId })) !== 1) throw new Error("priceException: the locked exception did not change");
      return { status: 201, resourceId: chargeId };
    });
    return { replayed: out.replayed, status: out.status, charge: await repo.pricedCharge(tx, out.resourceId) };
  });
}

// ---- Order items (slice 5): the same charge, priced and posted by priceFee and
// postFee with sourceType "OPD_ORDER_ITEM" and the item's id as sourceId.

/** What each source was charged (see repo.chargesOfSources), as a Map sourceId -> row. */
export async function chargesOfSources(db, sourceType, sourceIds) {
  return new Map((await repo.chargesOfSources(db, sourceType, sourceIds)).map((r) => [r.sourceId, r]));
}

// ---- Medicines (slice 8): a dispensed line is charged from its batches' MRP, not from a tariff. Pharmacy passes
// what it took ({ quantity, mrpPackPaise, packSize } per batch) and billing prices it (shared linePricePaise) and
// posts it in the dispense's own transaction, on the visit's list; the database recomputes the amount from the
// dispense line's batches (charge_guard) and refuses any other. A reversal is reverseCharge with the same source.

/** billing's charge source of a dispensed line. */
export const MEDICINE_SOURCE = "PHARMACY_DISPENSE_LINE";

/**
 * Prices and posts one dispensed line's charge: sourceId is the dispense_line, picks [{ quantity, mrpPackPaise,
 * packSize }] the batches it was taken from. Returns { chargeId, amountPaise, cash }: cash says the visit's payer
 * is the patient (a panel's medicines are not collected at the counter).
 */
export async function postMedicineCharge(tx, { encounterId, sourceId, description, quantity, picks, today, sourceType = MEDICINE_SOURCE }) {
  const visit = await repo.visitForMedicine(tx, encounterId);
  if (!visit) throw new Error("postMedicineCharge: no visit has this id");
  const amountPaise = priceOfPicks(picks);
  const chargeId = await repo.insertMedicineCharge(tx, {
    patientId: visit.patientId,
    encounterId,
    sourceId,
    sourceType,
    priceListId: visit.priceListId,
    amountPaise,
    description,
    quantity,
    serviceDate: today,
  });
  return { chargeId, amountPaise, cash: visit.cash === true };
}

// ---- Medicines dispensed to the ward (slice 20): one charge per ward line, from its ONE batch's MRP, on the admission's encounter. The patient
// is charged at once (never held for payment, never collected at the counter: it nets against the deposit). A cancelled line is reverseCharge with
// IP_MEDICINE_SOURCE. A returned unit is credited, never reversed: creditMedicineReturn.

/** billing's charge source of a medicine dispensed to the ward (source_id = the ip_dispense_line). */
export const IP_MEDICINE_SOURCE = "PHARMACY_IP_DISPENSE_LINE";

/** Prices and posts a ward line's charge (see postMedicineCharge; pick is the one batch: { quantity, mrpPackPaise, packSize }). */
export const postIpMedicineCharge = (tx, { encounterId, sourceId, description, quantity, pick, today }) =>
  postMedicineCharge(tx, { encounterId, sourceId, description, quantity, picks: [pick], today, sourceType: IP_MEDICINE_SOURCE });

/**
 * Credits the units of a checked return to the admission's account, at the line's batch price (linePricePaise of the units): one credit for
 * each return (a second is refused), never more than the line's charge in all (charge_credit_guard, HIS28, refuses it). The admission's net
 * charges and so its deposit balance net the credit. { creditId, amountPaise }. A refusal is the database's (HIS28), so the pharmacy checks first.
 */
export async function creditMedicineReturn(tx, { lineId, returnId, units, mrpPackPaise, packSize }) {
  const charge = await repo.chargeOfSource(tx, IP_MEDICINE_SOURCE, lineId);
  if (!charge) throw new Error("creditMedicineReturn: the line has no charge to credit");
  const amountPaise = linePricePaise(units, mrpPackPaise, packSize);
  const creditId = await repo.insertCredit(tx, { chargeId: charge.id, patientId: charge.patientId, encounterId: charge.encounterId, returnId, units, amountPaise });
  return { creditId, amountPaise };
}

/** The credits of an admission's account: [{ returnId, units, amountPaise, at }]. */
export const creditsOfAdmission = (db, admissionId) => repo.creditsOfAdmission(db, admissionId);

/** The unpaid, unreversed cash charges above zero of these sources of one visit (for a payment, inside its transaction). */
export const unpaidCashChargesOfSources = (tx, encounterId, sourceType, sourceIds) =>
  repo.unpaidCashChargesOfSources(tx, encounterId, sourceType, sourceIds);

/**
 * Reverses the source's charge (a cancelled, unpaid order item): writes the
 * REVERSAL row, the same amount. Returns true when there was a charge to
 * reverse, false when the source had none (a charge exception). The database
 * refuses it for a paid charge or an item that is not cancelled (HIS12).
 */
export async function reverseCharge(tx, { sourceType, sourceId }) {
  return (await repo.insertReversal(tx, sourceType, sourceId)) === 1;
}

/**
 * The visit's statement (the OPD bill's money): the lines (every charge and
 * reversal), the receipts, and the totals, all in paise.
 *   chargedPaise  the CHARGE rows            reversedPaise  the REVERSAL rows
 *   paidPaise     the receipts' allocations  panelPaise     charged to a panel, net of reversals
 *   duePaise      cash charges not paid and not reversed
 * chargedPaise - reversedPaise = paidPaise + duePaise + panelPaise, always.
 */
export async function visitStatement(db, encounterId) {
  const [rows, receipts] = await Promise.all([repo.statementLines(db, encounterId), repo.receiptsOfVisit(db, encounterId)]);
  return { lines: rows.map(toStatementLine), receipts, totals: statementTotals(rows) };
}

// ---- Items used in an OT case (slice 22): one charge per line from its ONE batch's MRP, on the admission's encounter, never held for payment. A
// cancelled line (before the case closes) is reverseCharge with OT_ITEM_SOURCE.

/** billing's charge source of a consumable, implant or drug used in an OT case (source_id = the ot_item_use). */
export const OT_ITEM_SOURCE = "OT_ITEM_USE";

/** Prices and posts an OT item line's charge (see postMedicineCharge; pick is the one batch: { quantity, mrpPackPaise, packSize }). */
export const postOtItemCharge = (tx, { encounterId, sourceId, description, quantity, pick, today }) =>
  postMedicineCharge(tx, { encounterId, sourceId, description, quantity, picks: [pick], today, sourceType: OT_ITEM_SOURCE });
