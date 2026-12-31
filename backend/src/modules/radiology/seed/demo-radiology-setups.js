// The imaging study setup cases for his_dev (slice 13, M9), through the real propose and approval flow as the people the workflow
// names: hemant.pundir (radiographer) proposes, ritu.kothiyal (radiologist) approves. Run by the demo seed BEFORE the OPD orders,
// because an imaging study with no definition cannot be ordered (the gate): the contrast CT service (billing's catalogue and price
// approvals) and the PROVISIONAL definitions of the demo studies are written first, then
//   X-ray chest         an approved VERSION: new preparation instructions (version 2; the slot stays, the seeded bookings share the machine)
//   Ultrasound abdomen  a VERSION still waiting for the radiologist: new preparation instructions
// A second run adds nothing: a case whose note is stored is kept.
import { radiologySetupChangeRequest } from "@his/shared/contracts/masters";
import { seedDemoContrastService } from "#modules/billing/index.js";
import { seedMasterCases } from "#platform/masters/demo-seed.js";
import { RADIOLOGY_SETUP_CHANGE_SCOPE } from "../features/masters/setup.routes.js";
import { prepareSetupChange, setupChangeKind } from "../features/masters/setup-change.kind.js";
import { getStudy } from "../features/masters/setup.service.js";
import { seedRadiologyMasters } from "./radiology-masters.js";

const NOTES = Object.freeze({
  chest: "Chest X-ray: ask the patient to remove metal and jewellery above the waist",
  usg: "Ultrasound abdomen: clearer instructions for the patient",
});

/** Seeds the setups. Returns { contrastService, masters: { added, kept, machinesAdded }, cases: [{ key, outcome, status }] }. */
export async function seedDemoRadiologySetups(prisma, { now = () => new Date() } = {}) {
  const contrastService = await seedDemoContrastService(prisma, { now });
  const masters = await seedRadiologyMasters(prisma, { now });
  const ids = new Map((await prisma.billableService.findMany({ where: { code: { in: ["RAD-XR-CHEST", "RAD-USG-ABD"] } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  if (ids.size !== 2) throw new Error("seedDemoRadiologySetups: the demo radiology services must be seeded first");
  const version = async (code, note, change) => {
    const { definition } = await getStudy(prisma, ids.get(code));
    if (!definition) throw new Error(`seedDemoRadiologySetups: ${code} has no definition`);
    const v = definition.currentVersion;
    const { version: baseVersion, slotMinutes, usesContrast, preparation, templateTechnique, templateFindings, templateImpression } = v;
    return radiologySetupChangeRequest.parse({
      note,
      change: { op: "VERSION", definitionId: definition.id, baseVersion, slotMinutes, usesContrast, preparation, templateTechnique, templateFindings, templateImpression, ...change(v) },
    });
  };
  const cases = [
    { key: "chest", note: NOTES.chest, decision: "approve", build: () => version("RAD-XR-CHEST", NOTES.chest, () => ({ preparation: "Remove metal objects and jewellery above the waist. Women should tell the radiographer if they might be pregnant." })) },
    {
      key: "ultrasound",
      note: NOTES.usg,
      decision: "wait",
      build: () => version("RAD-USG-ABD", NOTES.usg, () => ({ preparation: "Fast for 6 hours. Drink 1 litre of water an hour before and do not pass urine until the scan is done." })),
    },
  ];
  const results = await seedMasterCases({
    prisma,
    kindDef: setupChangeKind,
    scope: RADIOLOGY_SETUP_CHANGE_SCOPE,
    prepare: prepareSetupChange,
    maker: { username: "hemant.pundir", codes: ["radiology.master.propose", "radiology.master.read"] },
    approver: { username: "ritu.kothiyal", codes: ["radiology.master.approve"] },
    cases,
    now,
  });
  return { contrastService, masters, cases: results };
}
