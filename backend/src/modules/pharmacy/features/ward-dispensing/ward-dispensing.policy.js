// Ward dispensing rules and views that need no database (pure; unit tests beside).
import { ageOn } from "@his/shared/dates";
import { ageText } from "@his/shared/patient-rules";
import { frequencyLabelText, LABEL_CODE_LENGTH, makeLabelCode, countedDoseMilli, supplyCoversNext24h, unitsLeft } from "@his/shared/medication-rules";
import { linePricePaise, H1_SCHEDULES, NARCOTIC_SCHEDULES } from "@his/shared/pharmacy-rules";

/** Which register a ward line of this drug schedule is entered in at dispensing: "h1", "narcotic" or null (the same rule as OPD hand-over). */
export function registerOf(schedule) {
  if (H1_SCHEDULES.includes(schedule)) return "h1";
  if (NARCOTIC_SCHEDULES.includes(schedule)) return "narcotic";
  return null;
}

/** `n` distinct label codes none of which is in `taken` (a Set); `randomInt(max)` is the CSPRNG. No patient data goes into a code. */
export function newLabelCodes(n, randomInt, taken = new Set()) {
  const out = [];
  const seen = new Set(taken);
  while (out.length < n) {
    const code = makeLabelCode(randomInt);
    if (code.length !== LABEL_CODE_LENGTH || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

const iso = (d) => (d === null || d === undefined ? null : new Date(d).toISOString());
const person = (staffId, fullName) => (fullName === null || fullName === undefined ? null : { staffId: staffId ?? null, fullName });

/** Whether the order's dose is counted in dispensed units (tablet, capsule): the label's units are used up dose by dose. */
export const isCounted = (doseUnit, dose = 1) => countedDoseMilli(Number(dose), doseUnit) !== null;

/**
 * The batch for a line: the batch asked for, or the earliest expiry that has enough of what is still free (`remaining`: Map batch id -> units
 * left after the lines already planned). `batches` are unexpired, earliest expiry first. Returns { batch } or { problem: "no_batch" | "not_enough",
 * onHand }.
 */
export function chooseBatch(batches, remaining, { quantity, batchId }) {
  if (batchId) {
    const b = batches.find((x) => x.batchId === batchId);
    if (!b) return { problem: "no_batch", onHand: 0 };
    const left = remaining.get(b.batchId) ?? 0;
    return left >= quantity ? { batch: b } : { problem: "not_enough", onHand: left };
  }
  const b = batches.find((x) => (remaining.get(x.batchId) ?? 0) >= quantity);
  if (b) return { batch: b };
  return { problem: "not_enough", onHand: Math.max(0, ...batches.map((x) => remaining.get(x.batchId) ?? 0)) };
}

/**
 * A DispenseLine (shared/contracts/medication.js header) from a line row (ward-dispensing.repo.js) and its facts: `given` thousandths of a unit
 * charted given, `returned` units, `prints` label prints. unitsLeft is 0 for a cancelled line. linePricePaise is the pharmacy's to see.
 */
export function toDispenseLine(r, { givenMilli = 0, returned = 0, prints = 0 }) {
  const cancelled = r.cancelledAt !== null && r.cancelledAt !== undefined;
  const counted = isCounted(r.doseUnit, r.dose);
  return {
    id: r.id,
    orderId: r.orderId,
    itemName: r.brandName ?? r.genericName,
    genericName: r.genericName,
    quantity: r.quantity,
    batchId: r.batchId,
    batchNo: r.batchNo,
    expiry: r.expiry,
    labelCode: r.labelCode,
    linePricePaise: linePricePaise(r.quantity, r.mrpPackPaise, r.packSize),
    cancelled: cancelled ? { at: iso(r.cancelledAt), by: person(r.cancelledByStaffId, r.cancelledByName), reason: r.cancelReason } : null,
    given: counted ? givenMilli / 1000 : 0,
    returned,
    unitsLeft: cancelled ? 0 : unitsLeft({ supplied: r.quantity, givenMilli, returned, counted }),
    prints,
  };
}

/** The supply of an order from its lines (rows) and per-line facts: { supplied, given, returned, unitsLeft, coversNext24h, lines } (the MedicationOrder.supply shape). */
export function toSupply(order, lines, { givenByLine, returnedByLine, now, times, verified }) {
  const live = lines.filter((l) => l.cancelledAt === null || l.cancelledAt === undefined);
  const counted = isCounted(order.doseUnit, order.dose);
  const supplied = live.reduce((s, l) => s + l.quantity, 0);
  const givenMilli = counted ? live.reduce((s, l) => s + (givenByLine.get(l.id) ?? 0), 0) : 0;
  const returned = live.reduce((s, l) => s + (returnedByLine.get(l.id) ?? 0), 0);
  const left = unitsLeft({ supplied, givenMilli, returned, counted });
  const covers =
    verified && counted
      ? supplyCoversNext24h({
          supplied,
          givenMilli,
          returned,
          dose: Number(order.dose),
          doseUnit: order.doseUnit,
          frequency: order.frequency,
          startAt: iso(order.startAt),
          stopAt: order.frequency === "STAT" ? null : iso(order.stopAt),
          firstDoseNow: order.firstDoseNow,
          now,
          times,
        })
      : null;
  return {
    supplied,
    given: counted ? givenMilli / 1000 : 0,
    returned,
    unitsLeft: left,
    coversNext24h: covers,
    lines: lines.map((l) => ({
      lineId: l.id,
      labelCode: l.labelCode,
      quantity: l.quantity,
      batchNo: l.batchNo,
      expiry: l.expiry,
      dispensedAt: iso(l.dispensedAt),
      cancelled: l.cancelledAt !== null && l.cancelledAt !== undefined,
      unitsLeft: l.cancelledAt ? 0 : unitsLeft({ supplied: l.quantity, givenMilli: counted ? (givenByLine.get(l.id) ?? 0) : 0, returned: returnedByLine.get(l.id) ?? 0, counted }),
    })),
  };
}

/** The patient as the ward-dispensing screens show them. */
export const patientOf = (a, today) => ({
  id: a.patientId,
  uhid: a.uhid,
  fullName: a.fullName,
  sex: a.sex,
  ageText: ageText(a.birthDate, today, { estimated: a.birthDateEstimated === true }),
  ageYears: ageOn(a.birthDate, today).years,
});

/** A LabelPrint (shared/contracts/medication.js header) from the line row, the patient facts and the print. */
export function toLabel(r, f, { reprint, printedAt, dispensedOn }) {
  return {
    lineId: r.id,
    reprint,
    printedAt: iso(printedAt),
    patient: { fullName: f.fullName, uhid: f.uhid },
    ipNo: f.ipNo,
    ward: f.unitId ? { id: f.unitId, name: f.unitName } : null,
    bed: f.bedId ? { id: f.bedId, code: f.bedCode } : null,
    item: { genericName: r.genericName, brand: r.brandName, strength: r.strength, form: r.form },
    dose: Number(r.dose),
    doseUnit: r.doseUnit,
    route: r.route,
    frequencyText: frequencyLabelText({ frequency: r.frequency, indication: r.indication, minIntervalHours: r.minIntervalHours }),
    highAlert: r.highAlert === true,
    batchNo: r.batchNo,
    expiry: r.expiry,
    dispensedOn,
    quantity: r.quantity,
    labelCode: r.labelCode,
    barcode: { symbology: "CODE128", value: r.labelCode },
  };
}
