// Demo radiology masters for his_dev (spec slice 12, Seed): one PROVISIONAL study definition per imaging service (illustrative slot
// lengths, preparation and report templates, not clinical advice; the radiologists approve real ones later, open item 1) and the four
// machines. Only the demo seed calls this. Definitions are written as the system user like the other demo reference data; machines go
// through the real service as the radiology desk (lalit.badoni). Re-runs add nothing: what exists is kept.
import { randomUUID } from "node:crypto";
import { DEFAULT_SLOT_MINUTES } from "@his/shared/contracts/radiology";
import { hospitalDate } from "@his/shared/dates";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { defineStudy } from "../features/masters/masters.service.js";
import { createMachine, getMachines, MACHINE_SCOPE } from "../features/machines/machines.service.js";

const tpl = (technique, findings, impression) => ({ technique, findings, impression });

/** The definitions by service code (frozen data; tests read it). */
export const RADIOLOGY_DEMO_DEFINITIONS = Object.freeze({
  "RAD-XR-CHEST": { modality: "XRAY", slotMinutes: DEFAULT_SLOT_MINUTES.XRAY, usesContrast: false, preparation: "Remove metal objects and jewellery from the chest.", template: tpl("PA view, erect.", "", "") },
  "RAD-XR-KNEE": { modality: "XRAY", slotMinutes: DEFAULT_SLOT_MINUTES.XRAY, usesContrast: false, preparation: null, template: tpl("AP and lateral views.", "", "") },
  "RAD-USG-ABD": { modality: "ULTRASOUND", slotMinutes: DEFAULT_SLOT_MINUTES.ULTRASOUND, usesContrast: false, preparation: "Fast for 6 hours; drink water and do not pass urine before the scan.", template: tpl("Real-time grey-scale ultrasound of the abdomen.", "", "") },
  "RAD-CT-HEAD": { modality: "CT", slotMinutes: DEFAULT_SLOT_MINUTES.CT, usesContrast: false, preparation: null, template: tpl("Axial plain CT of the head.", "", "") },
  "RAD-MRI-SPINE": { modality: "MRI", slotMinutes: DEFAULT_SLOT_MINUTES.MRI, usesContrast: false, preparation: "Remove all metal, cards and phones. Tell the staff about any implant or pacemaker.", template: tpl("T1 and T2 sagittal and axial sequences.", "", "") },
  "RAD-CT-ABD-C": { modality: "CT", slotMinutes: DEFAULT_SLOT_MINUTES.CT, usesContrast: true, preparation: "Fast for 4 hours. A kidney function test within the last 30 days is needed.", template: tpl("Plain and contrast-enhanced CT of the abdomen.", "", "") },
});

/** The four machines (code, name, modality). */
export const RADIOLOGY_DEMO_MACHINES = Object.freeze([
  { code: "XR-1", name: "X-ray room 1", modality: "XRAY" },
  { code: "USG-1", name: "Ultrasound 1", modality: "ULTRASOUND" },
  { code: "CT-1", name: "CT scanner", modality: "CT" },
  { code: "MRI-1", name: "MRI 1.5 T", modality: "MRI" },
]);

/** Writes the definitions and machines that are missing. Returns { added, kept, machinesAdded }. */
export async function seedRadiologyMasters(prisma, { now = () => new Date() } = {}) {
  const effectiveFrom = hospitalDate(now());
  const codes = Object.keys(RADIOLOGY_DEMO_DEFINITIONS);
  const services = await prisma.billableService.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
  if (services.length !== codes.length) throw new Error("seedRadiologyMasters: the demo RAD services must be seeded first");
  const have = new Set((await prisma.$queryRaw`SELECT service_id::text AS id FROM rad_study_definition`).map((r) => r.id));
  let added = 0;
  await withTx(prisma, { userId: SYSTEM_USER_ID }, async (tx) => {
    for (const s of services) {
      if (have.has(s.id)) continue;
      await defineStudy(tx, { serviceId: s.id, effectiveFrom, ...RADIOLOGY_DEMO_DEFINITIONS[s.code] });
      added += 1;
    }
  });

  const desk = await prisma.user.findUnique({ where: { username: "lalit.badoni" }, select: { id: true } });
  if (!desk) throw new Error("The demo user lalit.badoni is missing: run the demo seed from the start");
  const ctx = { userId: desk.id, sessionId: null, requestId: null };
  const existing = new Set((await getMachines(prisma)).machines.map((m) => m.code));
  let machinesAdded = 0;
  for (const m of RADIOLOGY_DEMO_MACHINES) {
    if (existing.has(m.code)) continue;
    await createMachine({ prisma, ctx, idem: { key: randomUUID(), scope: MACHINE_SCOPE, requestHash: fingerprint(MACHINE_SCOPE, m) }, body: m });
    machinesAdded += 1;
  }
  return { added, kept: codes.length - added, machinesAdded };
}
