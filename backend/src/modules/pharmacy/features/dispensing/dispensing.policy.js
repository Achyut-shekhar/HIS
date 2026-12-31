// Dispensing rules and views that need no database (pure; unit tests beside).
import { ageText } from "@his/shared/patient-rules";
import { H1_SCHEDULES, NARCOTIC_SCHEDULES } from "@his/shared/pharmacy-rules";

/**
 * A dispense's payment, in words, from its lines' charges ([{ amountPaise, cash, receiptId, reversed }], one per
 * dispensed line) and its status:
 *   PANEL  charged to a panel (not collected at the counter)       amount: all lines
 *   FREE   nothing to pay: priced at zero, no lines, or cancelled   amount: 0
 *   DUE    cash charges above zero that no receipt has paid         amount: the unpaid ones
 *   PAID   every cash charge above zero is paid                     amount: all lines; receiptId: the latest receipt
 * A reversed charge (a cancelled dispense) is never due.
 */
export function paymentOf(charges, status) {
  const live = charges.filter((c) => !c.reversed);
  if (status === "CANCELLED" || live.length === 0) return { status: "FREE", amountPaise: 0, receiptId: null };
  const total = live.reduce((sum, c) => sum + c.amountPaise, 0);
  if (live.some((c) => !c.cash)) return { status: "PANEL", amountPaise: total, receiptId: null };
  if (total === 0) return { status: "FREE", amountPaise: 0, receiptId: null };
  const unpaid = live.filter((c) => c.amountPaise > 0 && c.receiptId === null);
  if (unpaid.length > 0) return { status: "DUE", amountPaise: unpaid.reduce((sum, c) => sum + c.amountPaise, 0), receiptId: null };
  const receipts = live.filter((c) => c.receiptId !== null).map((c) => c.receiptId);
  return { status: "PAID", amountPaise: total, receiptId: receipts.at(-1) };
}

/** Which register a line of this drug schedule is entered in at hand-over: "h1", "narcotic" or null. */
export function registerOf(schedule) {
  if (H1_SCHEDULES.includes(schedule)) return "h1";
  if (NARCOTIC_SCHEDULES.includes(schedule)) return "narcotic";
  return null;
}

/** The patient as the pharmacy screens show them. */
export const patientOf = (r, today) => ({
  id: r.patientId,
  uhid: r.uhid,
  fullName: r.patientName,
  ageText: ageText(r.birthDate, today, { estimated: r.birthDateEstimated === true }),
  sex: r.sex,
});

const iso = (d) => (d ? d.toISOString() : null);

/**
 * The dispense as the screens show it (spec section 4). `lines`/`batches`/`bounces` come from the repo, `charges`
 * from chargesOfDispenses for this dispense. Amounts are the pharmacy's and the cashier's to see: the doctor has
 * no permission to read a dispense.
 */
export function toDispenseView(h, { lines, batches, bounces, charges }, today) {
  const amountOf = new Map(charges.map((c) => [c.lineId, c.amountPaise]));
  return {
    id: h.id,
    version: h.version,
    status: h.status,
    prescriptionId: h.prescriptionId,
    visitId: h.visitId,
    visitNo: h.visitNo,
    payer: { kind: h.payerKind },
    emergency: h.emergency === true, // slice 14: handed over unpaid, Pay later
    patient: patientOf(h, today),
    doctor: { fullName: h.doctorName },
    lines: lines.map((l) => ({
      prescriptionLineId: l.prescriptionLineId,
      item: { id: l.itemId, code: l.code, name: l.name, strength: l.strength, form: l.form, schedule: l.schedule },
      dose: Number(l.dose),
      doseUnit: l.doseUnit,
      route: l.route,
      frequency: l.frequency,
      durationDays: l.durationDays,
      instructions: l.instructions,
      quantity: l.quantity,
      batches: batches
        .filter((b) => b.lineId === l.id)
        .map((b) => ({ batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: b.quantity, packSize: b.packSize, mrpPackPaise: b.mrpPackPaise })),
      amountPaise: amountOf.get(l.id) ?? 0,
    })),
    bounces: bounces.map((b) => ({ item: { code: b.code, name: b.name, strength: b.strength, form: b.form }, reason: b.reason, note: b.note })),
    payment: paymentOf(charges, h.status),
    preparedAt: iso(h.preparedAt),
    preparedBy: { fullName: h.preparedBy ?? null },
    handedOverAt: iso(h.handedOverAt),
    handedOverBy: h.handedOverBy ? { fullName: h.handedOverBy } : null,
    cancelledAt: iso(h.cancelledAt),
    cancelReason: h.cancelReason,
  };
}
