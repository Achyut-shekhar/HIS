// OPD dispensing (spec slice 8, D5-D10). Prepare picks batches first-expiry-first-out
// on the server, takes the stock down through the ledger and posts one charge per
// line priced by billing from the batches' MRP, all in one transaction. The
// pharmacist then hands the medicines over once they are paid (or owe nothing),
// which writes the H1 and narcotic register rows in the same transaction; an
// unpaid dispense is cancelled (stock back, charges reversed).
//
// Lock order everywhere (so two requests never wait on each other in a cycle):
// the Idempotency-Key -> the visit FOR UPDATE -> (payment) the cashier's session
// FOR SHARE -> the receipt counter -> the dispense row (FOR SHARE by the
// allocation guard; FOR UPDATE to hand over or cancel) -> the batches' balances
// in ascending batch id. Preparing, paying, handing over and cancelling a
// visit's dispenses therefore never interleave, and parallel dispenses of the
// last units serialise on the batch row.
import { MAX_CASH_PAISE } from "@his/shared/billing-limits";
import { pickFefo, suggestedQuantity } from "@his/shared/contracts/pharmacy";
import { PROBLEM } from "@his/shared/problems";
import { priceOfPicks } from "@his/shared/pharmacy-rules";
import { collectCharges, MEDICINE_SOURCE, postMedicineCharge, receiptView, reverseCharge } from "#modules/billing/index.js";
import { recordAccess } from "#platform/audit/access-log.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockStock, postMovements } from "../../internal/stock-ledger.js";
import { opdStore } from "../stock/stock.service.js";
import { paymentOf, patientOf, registerOf, toDispenseView } from "./dispensing.policy.js";
import * as repo from "./dispensing.repo.js";

export const DISPENSE_SCOPE = "pharmacy.dispense";
export const MEDICINE_PAYMENT_SCOPE = "pharmacy.medicine_payment";
/** A work list is one page. */
export const DISPENSES_LISTED = 200;
export const DUES_LISTED = 1000;

// A dispense queues behind parallel dispenses of the same batches: give it room (and the transaction time to wait).
const LOCK_TIMEOUT = "8s";
const TX_OPTIONS = { timeoutMs: 15_000, maxWaitMs: 8000 };
const lockTimeout = (tx) => tx.$executeRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;

const invalidState = (status, title) => new HttpProblem(409, PROBLEM.INVALID_STATE, title, { status });

/** GET /pharmacy/prescriptions/:id/dispense-plan: what the dispense form shows. 404 no prescription; 409 invalid_state (cancelled). */
export async function getDispensePlan({ prisma, ctx, id, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const rx = await repo.prescriptionForDispense(tx, id);
    if (!rx) throw problems.notFound();
    if (rx.status !== "SIGNED") throw invalidState(rx.status, "This prescription is cancelled");
    const store = await opdStore(tx);
    const lines = await repo.prescriptionLines(tx, rx.id);
    const onHand = await repo.usableOnHand(tx, store.id, [...new Set(lines.map((l) => l.itemId))], today);
    const active = await repo.activeDispenseOf(tx, rx.id);
    await recordAccess(tx, "prescription", rx.id);
    return {
      prescription: {
        id: rx.id,
        visitId: rx.visitId,
        patient: patientOf(rx, today),
        doctor: { fullName: rx.doctorName },
        payer: { kind: rx.payerKind },
      },
      dispense: active,
      lines: lines.map((l) => ({
        prescriptionLineId: l.prescriptionLineId,
        item: { id: l.itemId, code: l.code, name: l.name, strength: l.strength, form: l.form, schedule: l.schedule },
        dose: Number(l.dose),
        doseUnit: l.doseUnit,
        route: l.route,
        frequency: l.frequency,
        durationDays: l.durationDays,
        instructions: l.instructions,
        suggestedQuantity: suggestedQuantity({ dose: Number(l.dose), doseUnit: l.doseUnit, frequency: l.frequency, durationDays: l.durationDays }),
        onHand: onHand.get(l.itemId) ?? 0,
      })),
    };
  });
}

/** The dispense as the screens show it, inside the caller's transaction. */
async function oneView(db, id, today) {
  const h = await repo.dispenseView(db, id);
  if (!h) throw new Error("dispensing: the dispense is gone");
  const [{ lines, batches }, bounces, charges] = await Promise.all([repo.linesOf(db, id), repo.bouncesOf(db, id), repo.chargesOfDispenses(db, [id])]);
  return toDispenseView(h, { lines, batches, bounces, charges }, today);
}

/**
 * POST /pharmacy/prescriptions/:id/dispenses: { replayed, status, dispense }. 404 no
 * prescription; 409 invalid_state { status } (cancelled), already_dispensed { dispenseId },
 * insufficient_stock { prescriptionLineId, onHand }; 422 validation (a line missing or not
 * of this prescription; the total above the receipt limit).
 */
export async function createDispense({ prisma, ctx, idem, id, body, today }) {
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const out = await idempotent(tx, idem, async () => {
        const found = await repo.prescriptionForDispense(tx, id);
        if (!found) throw problems.notFound();
        if (!(await repo.lockVisit(tx, found.visitId))) throw problems.notFound();
        const rx = await repo.prescriptionForDispense(tx, id); // again, under the visit's lock
        if (rx.status !== "SIGNED") throw invalidState(rx.status, "This prescription is cancelled");
        const active = await repo.activeDispenseOf(tx, rx.id);
        if (active) throw new HttpProblem(409, PROBLEM.ALREADY_DISPENSED, "This prescription already has a dispense: open it, or cancel it first", { dispenseId: active.id });
        const rxLines = await repo.prescriptionLines(tx, rx.id);
        const byLine = new Map(body.lines.map((l) => [l.prescriptionLineId, l]));
        const known = new Set(rxLines.map((l) => l.prescriptionLineId));
        if (rxLines.some((l) => !byLine.has(l.prescriptionLineId)) || body.lines.some((l) => !known.has(l.prescriptionLineId))) {
          throw problems.validation([{ field: "lines", message: "Give a quantity or a bounce reason for each drug of this prescription" }]);
        }
        const store = await opdStore(tx);
        // Lock the batches first (ascending batch id), then pick from what they hold.
        const wanted = rxLines.filter((l) => "quantity" in byLine.get(l.prescriptionLineId));
        const stock = await lockStock(tx, store.id, [...new Set(wanted.map((l) => l.itemId))]);
        const plan = [];
        for (const l of wanted) {
          const quantity = byLine.get(l.prescriptionLineId).quantity;
          const mine = stock.filter((b) => b.itemId === l.itemId);
          const picked = pickFefo(mine, quantity, today);
          if (!picked.ok) {
            throw new HttpProblem(409, PROBLEM.INSUFFICIENT_STOCK, "There is not enough unexpired stock of a drug: lower its quantity or bounce it", {
              prescriptionLineId: l.prescriptionLineId,
              onHand: picked.available,
            });
          }
          const picks = picked.picks.map((p) => ({ ...p, ...mine.find((b) => b.batchId === p.batchId) }));
          plan.push({ line: l, quantity, picks });
        }
        const total = plan.reduce((sum, p) => sum + priceOfPicks(p.picks.map((x) => ({ quantity: x.quantity, mrpPackPaise: x.mrpPackPaise, packSize: x.packSize }))), 0);
        if (total > MAX_CASH_PAISE) throw problems.validation([{ field: "lines", message: "The total is above what one payment can take: dispense fewer units" }]);
        const dispenseId = await repo.insertDispense(tx, { prescriptionId: rx.id, encounterId: rx.visitId, patientId: rx.patientId, storeId: store.id });
        for (const l of rxLines) {
          const b = byLine.get(l.prescriptionLineId);
          if ("bounce" in b) {
            await repo.insertBounce(tx, { dispenseId, prescriptionLineId: l.prescriptionLineId, itemId: l.itemId, reason: b.bounce.reason, note: b.bounce.note, prescriberStaffId: rx.doctorStaffId });
          }
        }
        const movements = [];
        const lineIds = [];
        for (const p of plan) {
          const lineId = await repo.insertLine(tx, { dispenseId, prescriptionLineId: p.line.prescriptionLineId, itemId: p.line.itemId, quantity: p.quantity });
          lineIds.push(lineId);
          for (const x of p.picks) {
            const dlbId = await repo.insertLineBatch(tx, { lineId, batchId: x.batchId, quantity: x.quantity });
            movements.push({ batchId: x.batchId, quantity: -x.quantity, reason: "DISPENSE", sourceId: dlbId });
          }
        }
        await postMovements(tx, store.id, movements);
        for (const [i, p] of plan.entries()) {
          await postMedicineCharge(tx, {
            encounterId: rx.visitId,
            sourceId: lineIds[i],
            description: `${p.line.name} ${p.line.strength}`,
            quantity: p.quantity,
            picks: p.picks.map((x) => ({ quantity: x.quantity, mrpPackPaise: x.mrpPackPaise, packSize: x.packSize })),
            today,
          });
        }
        return { status: 201, resourceId: dispenseId };
      });
      if (out.replayed) await recordAccess(tx, "dispense", out.resourceId);
      return { replayed: out.replayed, status: out.status, dispense: await oneView(tx, out.resourceId, today) };
    },
    TX_OPTIONS,
  );
}

/** For opd (a prescription with an active dispense is not cancelled by the doctor): { id, status } of its active dispense, or null. */
export const activeDispenseOf = (db, prescriptionId) => repo.activeDispenseOf(db, prescriptionId);

/** GET /pharmacy/dispenses/:id (logged as opened); 404 when there is none. */
export async function getDispense({ prisma, ctx, id, today }) {
  return withTx(prisma, ctx, async (tx) => {
    const h = await repo.dispenseHeader(tx, id);
    if (!h) throw problems.notFound();
    const dispense = await oneView(tx, h.id, today);
    await recordAccess(tx, "dispense", h.id);
    return { dispense };
  });
}

/** GET /pharmacy/dispenses?status=: the work list, with each one's payment. */
export async function listDispenses(prisma, { status }) {
  const rows = await repo.listDispenses(prisma, { status: status ?? "PREPARED", limit: DISPENSES_LISTED });
  const charges = await repo.chargesOfDispenses(prisma, rows.map((r) => r.id));
  return {
    dispenses: rows.map((r) => {
      const payment = paymentOf(
        charges.filter((c) => c.dispenseId === r.id),
        r.status,
      );
      return {
        id: r.id,
        version: r.version,
        status: r.status,
        preparedAt: r.preparedAt.toISOString(),
        patient: { uhid: r.uhid, fullName: r.patientName },
        emergency: r.emergency === true,
        payment: { status: payment.status, amountPaise: payment.amountPaise },
      };
    }),
  };
}

/** Locks the visit and then the dispense row, in the lock order above; 404 when there is none. */
async function lockForChange(tx, id) {
  const h = await repo.dispenseHeader(tx, id);
  if (!h) throw problems.notFound();
  await repo.lockVisit(tx, h.encounterId);
  const d = await repo.lockDispense(tx, id);
  if (!d) throw problems.notFound();
  return d;
}

/**
 * POST /pharmacy/dispenses/:id/hand-over: { dispense }. 404; 409 conflict (stale version),
 * invalid_state { status }, payment_due { amountPaise }. Writes each Schedule H1 line's row
 * in the H1 register and each Schedule X or NDPS line's row in the narcotic register, in the
 * same transaction.
 */
export async function handOver({ prisma, ctx, id, body, today }) {
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const d = await lockForChange(tx, id);
      if (d.status !== "PREPARED") throw invalidState(d.status, "This dispense is already handed over or cancelled");
      if (d.version !== body.version) throw problems.conflict();
      const payment = paymentOf(await repo.chargesOfDispenses(tx, [d.id]), d.status);
      // Care is never held for payment in the emergency (slice 14): the charges stay due at the cashier. The database agrees (dispense_guard).
      if (payment.status === "DUE" && d.emergency !== true) {
        throw new HttpProblem(409, PROBLEM.PAYMENT_DUE, "The medicines are not paid yet: the patient pays at the cashier first", { amountPaise: payment.amountPaise });
      }
      const changed = await repo.moveDispense(tx, { id: d.id, version: d.version, status: "HANDED_OVER" });
      if (changed !== 1) throw new Error("handOver: the locked dispense did not change");
      const { lines } = await repo.linesOf(tx, d.id);
      for (const l of lines) {
        const register = registerOf(l.schedule);
        if (register) await repo.insertRegisterRow(tx, register, l.id);
      }
      return { dispense: await oneView(tx, d.id, today) };
    },
    TX_OPTIONS,
  );
}

/**
 * POST /pharmacy/dispenses/:id/cancel: { dispense }. Stock goes back through the ledger and
 * the charges are reversed, in the same transaction. 404; 409 conflict, invalid_state
 * { status }, already_paid { receiptId } (a paid dispense needs a refund).
 */
export async function cancelDispense({ prisma, ctx, id, body, today }) {
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const d = await lockForChange(tx, id);
      if (d.status !== "PREPARED") throw invalidState(d.status, "This dispense is already handed over or cancelled");
      if (d.version !== body.version) throw problems.conflict();
      const charges = await repo.chargesOfDispenses(tx, [d.id]);
      const paid = charges.find((c) => c.receiptId !== null);
      if (paid) throw new HttpProblem(409, PROBLEM.ALREADY_PAID, "The medicines are paid: cancelling them needs a refund", { receiptId: paid.receiptId });
      const changed = await repo.moveDispense(tx, { id: d.id, version: d.version, status: "CANCELLED", cancelReason: body.reason });
      if (changed !== 1) throw new Error("cancelDispense: the locked dispense did not change");
      const { lines, batches } = await repo.linesOf(tx, d.id);
      await postMovements(
        tx,
        d.storeId,
        batches.map((b) => ({ batchId: b.batchId, quantity: b.quantity, reason: "DISPENSE_CANCEL", sourceId: b.id })),
      );
      for (const l of lines) {
        const reversed = await reverseCharge(tx, { sourceType: MEDICINE_SOURCE, sourceId: l.id });
        if (!reversed) throw new Error("cancelDispense: a dispensed line has no charge to reverse");
      }
      return { dispense: await oneView(tx, d.id, today) };
    },
    TX_OPTIONS,
  );
}

/** GET /pharmacy/medicine-dues: PREPARED dispenses with medicines still to pay, oldest first. */
export async function listDues(prisma) {
  const rows = await repo.dueRows(prisma, DUES_LISTED);
  const dues = [];
  for (const r of rows) {
    let d = dues.at(-1);
    if (!d || d.dispenseId !== r.dispenseId) {
      d = {
        dispenseId: r.dispenseId,
        visitNo: r.visitNo,
        emergency: r.emergency === true, // slice 14: the cashier's list shows the Emergency badge
        preparedAt: r.preparedAt,
        patient: { id: r.patientId, uhid: r.uhid, fullName: r.patientName },
        items: [],
        totalDuePaise: 0,
      };
      dues.push(d);
    }
    d.items.push({ name: r.name, quantity: r.quantity, amountPaise: r.amountPaise });
    d.totalDuePaise += r.amountPaise;
  }
  return { dues };
}

/**
 * POST /pharmacy/dispenses/:id/payment: { replayed, status, receipt }. The whole dispense is
 * paid in one receipt: the amount is the server's (the unpaid cash charges of its lines); the
 * screen states the one it showed. 404; 409 invalid_state { status } (cancelled or handed
 * over), already_paid { receiptId }, amount_changed { amountPaise }, no_open_session,
 * session_stale; 422 nothing to collect (a panel's or a free dispense).
 */
export async function payDispense({ prisma, ctx, idem, id, body, today }) {
  return withTx(
    prisma,
    ctx,
    async (tx) => {
      await lockTimeout(tx);
      const out = await idempotent(tx, idem, async () => {
        const h = await repo.dispenseHeader(tx, id);
        if (!h) throw problems.notFound();
        const visit = await repo.lockVisit(tx, h.encounterId);
        const d = await repo.dispenseHeader(tx, id); // again, under the visit's lock
        if (d.status !== "PREPARED") throw invalidState(d.status, "Only a prepared dispense is paid: it is already handed over or cancelled");
        const charges = await repo.chargesOfDispenses(tx, [d.id]);
        const payable = charges.filter((c) => c.cash && c.amountPaise > 0 && c.receiptId === null && !c.reversed);
        if (payable.length === 0) {
          const paid = charges.find((c) => c.receiptId !== null);
          if (paid) throw new HttpProblem(409, PROBLEM.ALREADY_PAID, "These medicines are already paid", { receiptId: charges.filter((c) => c.receiptId !== null).at(-1).receiptId });
          throw problems.validation([{ field: "expectedAmountPaise", message: "There is nothing to collect for this dispense (a panel's or a free one)" }]);
        }
        const { receiptId } = await collectCharges(tx, {
          userId: ctx.userId,
          visit: { id: visit.id, patientId: visit.patientId },
          sourceType: MEDICINE_SOURCE,
          sourceIds: payable.map((c) => c.lineId),
          payment: { mode: body.mode, reference: body.reference, expectedAmountPaise: body.expectedAmountPaise },
          today,
        });
        return { status: 201, resourceId: receiptId };
      });
      const receipt = await receiptView(tx, out.resourceId);
      if (out.replayed) await recordAccess(tx, "receipt", receipt.id);
      return { replayed: out.replayed, status: out.status, receipt };
    },
    TX_OPTIONS,
  );
}
