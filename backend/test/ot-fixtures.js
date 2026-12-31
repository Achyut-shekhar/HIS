// OT fixtures (slice 22): the ward-care world plus an OT unit with two theatres of its own (so a test file never shares a slot with another file), an
// anaesthetist, an OT nurse of the unit (and one of another OT unit), a procedure service, an implant item and the booking bodies. Each test file builds
// its own world: the files of one worker share a database, so nothing here is shared between files.
import { randomUUID } from "node:crypto";
import { asSystem, createService, createUnit, loginAs, ownerExec } from "./helpers.js";
import { careWorld, key, IP } from "./ward-care-fixtures.js";

export { IP, key };
export const OTAPI = "/api/v1/ot";
const HOUR = 3_600_000;

/**
 * careWorld and: otUnit, otUnit2, theatres [{ id, code }] of the first unit, theatre2 (a theatre of the second unit), anaesthetist, otNurse (the first
 * unit), otNurse2 (the second), procedure (an OT-PROC- service), implant { id, code }, surgeon (= w.doctor), slot() (the next free start, ISO).
 */
export async function otWorld(ctx, { name = "ot" } = {}) {
  const w = await careWorld(ctx);
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const otUnit = await createUnit(ctx.prisma, { kind: "OT" });
  const otUnit2 = await createUnit(ctx.prisma, { kind: "OT" });
  const theatre = async (unit, code) => {
    const rows = await ownerExec("INSERT INTO ot_theatre (code, name, unit_id) VALUES ($1, $2, $3::uuid) RETURNING id::text AS id, code", [code, `Theatre ${code}`, unit.id]);
    return rows.rows[0];
  };
  const theatres = [await theatre(otUnit, `T${tag}A`), await theatre(otUnit, `T${tag}B`)];
  const theatre2 = await theatre(otUnit2, `T${tag}C`);
  const anaesthetist = await loginAs(ctx, { roles: ["anaesthetist"], fullName: `Dr Anaesthetist ${tag}` });
  const otNurse = await loginAs(ctx, { roles: ["ot_nurse"], unitId: otUnit.id });
  const otNurse2 = await loginAs(ctx, { roles: ["ot_nurse"], unitId: otUnit2.id });
  const staffOf = async (user) => (await ownerExec("SELECT staff_id::text AS id FROM app_user WHERE id = $1::uuid", [user.id])).rows[0].id;
  anaesthetist.staffId = await staffOf(anaesthetist.user);
  const procedure = await createService(ctx.prisma, { category: "PROCEDURE", code: `OT-PROC-${tag}`, name: `Operation ${name} ${tag}` });
  const implant = await createStockItem({ kind: "IMPLANT", code: `IMP-${tag}`, name: `Plate ${tag}` });
  let n = 0;
  return {
    ...w,
    tag,
    otUnit,
    otUnit2,
    theatres,
    theatre2,
    anaesthetist,
    otNurse,
    otNurse2,
    procedure,
    implant,
    surgeon: w.doctor,
    /** The next start (ISO) two hours after the last, from one hour ahead: no two calls overlap in a theatre for operations of up to 2 hours, and a check recorded now is valid for each. */
    slot: () => new Date(Math.ceil((Date.now() + HOUR) / 60_000) * 60_000 + n++ * 2 * HOUR).toISOString(),
  };
}

/** A consumable or implant item written as the system user (the formulary change is tested through its own approval). */
export async function createStockItem({ kind = "CONSUMABLE", code, name }) {
  const r = await ownerExec(
    "INSERT INTO drug_item (code, kind, brand_name, unit_word, serial_tracked) VALUES ($1, $2, $3, 'piece', $4) RETURNING id::text AS id, code",
    [code, kind, name, kind === "IMPLANT"],
  );
  return r.rows[0];
}

/** A booking body for a world's procedure, surgeon (w.doctor) and first theatre, starting at the next free slot, 60 minutes. */
export const bookingBody = (w, over = {}) => ({
  procedureServiceId: w.procedure.id,
  procedureText: "Open reduction and internal fixation, left femur",
  side: "LEFT",
  surgeonStaffId: w.surgeon.staffId,
  assistantText: null,
  anaesthetistStaffId: null,
  plannedAnaesthesia: null,
  theatreId: w.theatres[0].id,
  startAt: w.slot(),
  durationMin: 60,
  implantsNeeded: [],
  implantsNote: null,
  notes: null,
  ...over,
});

/** POST /ot/admissions/:id/ot-bookings as `who` (a doctor of the department by default). */
export const book = (w, admission, over = {}, who = w.doctor, headers = key()) => who.browser.post(`${OTAPI}/admissions/${admission.id}/ot-bookings`, bookingBody(w, over), headers);

/** The booking made (must be 201). */
export async function booked(w, admission, over = {}) {
  const res = await book(w, admission, over);
  if (res.status !== 201) throw new Error(`booked -> ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.booking;
}

export const pacBody = (over = {}) => ({
  asaClass: "II",
  emergency: false,
  mallampati: 2,
  airwayNotes: null,
  history: "Controlled hypertension; no previous anaesthetic problems",
  investigations: "Haemoglobin and ECG reviewed",
  fitness: "FIT",
  conditions: null,
  fastingAdvice: "Nil by mouth from 22:00",
  plannedAnaesthesia: "SPINAL",
  ...over,
});
export const recordPac = (w, bookingId, over = {}, who = w.anaesthetist, headers = key()) => who.browser.post(`${OTAPI}/bookings/${bookingId}/pac`, pacBody(over), headers);

export const consentBody = (over = {}) => ({
  formNo: "OT-C-0001",
  signer: { kind: "PATIENT" },
  language: "ENGLISH",
  signedAt: new Date(Date.now() - 60_000).toISOString(),
  anaesthesiaIncluded: true,
  ...over,
});
export const recordConsent = (w, bookingId, over = {}, who = w.doctor, headers = key()) => who.browser.post(`${OTAPI}/bookings/${bookingId}/consents`, consentBody(over), headers);

/** A booking made, its check (fit) and consent recorded: CONFIRMED. The start is soon, so the check is valid (within 7 days). */
export async function confirmedBooking(w, admission, over = {}) {
  const b = await booked(w, admission, over);
  const pac = await recordPac(w, b.id);
  if (pac.status !== 201) throw new Error(`confirmedBooking pac -> ${pac.status} ${JSON.stringify(pac.body)}`);
  const consent = await recordConsent(w, b.id);
  if (consent.status !== 201) throw new Error(`confirmedBooking consent -> ${consent.status} ${JSON.stringify(consent.body)}`);
  return consent.body.booking;
}

export const getBooking = (who, id) => who.browser.get(`${OTAPI}/bookings/${id}`);
export { asSystem };
