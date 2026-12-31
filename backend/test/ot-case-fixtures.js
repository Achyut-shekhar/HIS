// OT case fixtures (slice 22, part 2): the services the close charges (anaesthesia by type, OT time) priced on the world's panel, the check-in of a confirmed
// booking, the checklist answers, and a case brought step by step to where it can be closed. The app's clock is frozen when a context is made while the database's
// is not, so every helper that sends a time first syncs the app's clock (`sync`).
import { randomUUID } from "node:crypto";
import { ANAESTHESIA_SERVICE_CODES, CHECKLIST_ITEMS, CHECKLIST_PHASES, OT_TIME_SERVICE_CODE } from "@his/shared/ot-rules";
import { approvedTariffs, createPriceList, createService, ownerExec } from "./helpers.js";
import { OTAPI, key } from "./ot-fixtures.js";

export { OTAPI, key };
export const MIN = 60_000;
export const PRICES = Object.freeze({ procedure: 4_000_000, time: 150_000, anaesthesia: 600_000 });

/** Puts the app's clock at the database's: times are sent relative to now. */
export const sync = (ctx) => ctx.clock.set(new Date());

/** The id of a service by code, created (a PROCEDURE) when no file made it yet. */
async function serviceId(ctx, code) {
  const found = (await ownerExec("SELECT id::text AS id FROM billable_service WHERE code = $1", [code])).rows[0];
  return found ? found.id : (await createService(ctx.prisma, { category: "PROCEDURE", code, name: `OT service ${code}` })).id;
}

/**
 * The anaesthesia services and OT-TIME-30 (shared between files of one worker, created once), and every OT service priced on `panel`
 * (a price list of this file's own: no other file shares it) with PRICES; `extra` are more { code, amountPaise, doctorEmployeeNo? } lines.
 */
export async function priceOt(ctx, panel, procedureCodes = [], extra = []) {
  const codes = [...new Set([...Object.values(ANAESTHESIA_SERVICE_CODES), OT_TIME_SERVICE_CODE])];
  for (const c of codes) await serviceId(ctx, c);
  const lines = [
    ...codes.map((code) => ({ priceListCode: panel.code, serviceCode: code, amountPaise: code === OT_TIME_SERVICE_CODE ? PRICES.time : PRICES.anaesthesia })),
    ...procedureCodes.map((code) => ({ priceListCode: panel.code, serviceCode: code, amountPaise: PRICES.procedure })),
    ...extra.map(({ code, amountPaise, doctorEmployeeNo }) => ({ priceListCode: panel.code, serviceCode: code, amountPaise, ...(doctorEmployeeNo ? { doctorEmployeeNo } : {}) })),
  ];
  await approvedTariffs(ctx, lines);
}

/** A price list with no tariff at all and no fallback to cash: every OT charge on it becomes a charge exception. */
export const barePanel = (ctx) => createPriceList(ctx.prisma, { payerType: "TPA", fallbackToCash: false });

export const checkInBody = (uhid) => ({ wristbandCode: uhid });
export const checkIn = (who, bookingId, uhid, headers = key()) => who.browser.post(`${OTAPI}/bookings/${bookingId}/check-in`, checkInBody(uhid), headers);
export const getCase = (who, id) => who.browser.get(`${OTAPI}/cases/${id}`);

/** The first answer of an item that needs no reason (a safety item: YES; the equipment item: NO). */
export const okAnswer = (item) => ({ code: item.code, answer: item.answers.find((a) => !item.reasonOn.includes(a)), reason: null });
export const phaseBody = (phase, over = {}) => ({ phase, items: CHECKLIST_ITEMS.filter((i) => i.phase === phase).map(okAnswer), ...over });
export const completePhase = (who, caseId, phase, over = {}) => who.browser.post(`${OTAPI}/cases/${caseId}/checklist`, phaseBody(phase, over));
export const putTimes = (who, c, times) => who.browser.put(`${OTAPI}/cases/${c.id}/times`, { version: c.version, ...times });
export const close = (who, c, headers = key()) => who.browser.post(`${OTAPI}/cases/${c.id}/close`, { version: c.version }, headers);

export const anaesthesiaBody = (c, over = {}) => ({
  version: c.anaesthesiaRecord?.version ?? 0,
  anaesthesiaType: "SPINAL",
  asaClass: "II",
  airwayDevice: null,
  drugsAndDoses: "Bupivacaine heavy 15 mg intrathecal",
  fluidsAndBlood: "Ringer lactate 1000 ml",
  estimatedBloodLossMl: 300,
  events: null,
  ...over,
});
export const noteBody = (c, w, over = {}) => ({
  version: c.operationNote?.version ?? 0,
  procedureServiceId: w.procedure.id,
  procedureText: "Open reduction and internal fixation, left femur",
  side: "LEFT",
  findings: "Comminuted fracture of the shaft of the left femur",
  steps: "Supine on the table. Lateral approach. Reduction and fixation with a locking plate. Closure in layers.",
  specimens: null,
  estimatedBloodLossMl: 300,
  complications: null,
  postOpInstructions: "Non weight bearing for six weeks",
  ...over,
});

/** A step that must answer 200 (or `status`): returns the answer's case. */
export async function ok(res, status = 200) {
  if (res.status !== status) throw new Error(`step answered ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.case;
}

/**
 * Brings a case that was just checked in to where it can be closed (every step through the API, as the people would): sign-in, time-out and sign-out,
 * then the times (the incision and the times out cannot precede the time-out and the sign-out, O6: they are entered after them), both records signed.
 * The patient was in the theatre `span` ms before out (default 90 minutes: 3 blocks); the incision, closure and end of anaesthesia are at the out time.
 * `times` overrides single times (absolute ISO instants). Returns the case view.
 */
export async function readyToClose(ctx, w, c, { times = {}, span = 90 * MIN, anaesthesiaType = "SPINAL", anaesthetist = w.anaesthetist } = {}) {
  sync(ctx);
  await ok(await completePhase(w.otNurse, c.id, "SIGN_IN"));
  await ok(await completePhase(w.otNurse, c.id, "TIME_OUT"));
  let cur = await ok(await completePhase(w.otNurse, c.id, "SIGN_OUT"));
  sync(ctx);
  const outAt = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const t = { inOtAt: iso(outAt - span), anaesthesiaStartAt: iso(outAt - span), incisionAt: iso(outAt), closureAt: iso(outAt), anaesthesiaEndAt: iso(outAt), outOtAt: iso(outAt), ...times };
  cur = await ok(await putTimes(w.otNurse, cur, { ...t, outTo: "WARD" }));
  const an = await ok(await anaesthetist.browser.put(`${OTAPI}/cases/${c.id}/anaesthesia-record`, anaesthesiaBody(cur, { anaesthesiaType })));
  cur = await ok(await anaesthetist.browser.post(`${OTAPI}/cases/${c.id}/anaesthesia-record/sign`, { version: an.anaesthesiaRecord.version }));
  const nt = await ok(await w.doctor.browser.put(`${OTAPI}/cases/${c.id}/operation-note`, noteBody(cur, w)));
  return ok(await w.doctor.browser.post(`${OTAPI}/cases/${c.id}/operation-note/sign`, { version: nt.operationNote.version }));
}

/** The charges and charge exceptions of a case, by source: Map source type -> { charge?, exception? }, read as the owner. */
export async function chargesOfCase(caseId) {
  const charges = (await ownerExec("SELECT source_type::text AS source, service_id::text AS service, doctor_staff_id::text AS doctor, quantity, amount_paise::text AS amount, entry_type::text AS entry, service_date::text AS date FROM charge WHERE source_id = $1::uuid ORDER BY source_type", [caseId])).rows;
  const exceptions = (await ownerExec("SELECT source_type::text AS source, service_id::text AS service, quantity, reason::text AS reason FROM charge_exception WHERE source_id = $1::uuid ORDER BY source_type", [caseId])).rows;
  return { charges, exceptions };
}

export const idemKey = () => ({ "Idempotency-Key": randomUUID() });
export { CHECKLIST_PHASES };
