// The laboratory's test setup cases for his_dev (slice 13, M9), through the real propose and approval flow as the people the
// workflow names: kiran.mamgain (lab technician) proposes, shalini.raturi (pathologist) approves. Run by the demo seed BEFORE the
// OPD orders, because a Laboratory test with no definition cannot be ordered (the gate): the PROVISIONAL definitions of the demo
// services are written first (as the system user, like the other demo reference data), then
//   Special stain (LAB-STAIN)      an approved DEFINITION_CREATE (a TEXT parameter, plain tube, a pathologist releases): it is ordered
//                                  in the charge-exception demo, so it must stay orderable
//   Ferritin (LAB-FERRITIN)        a DEFINITION_CREATE still waiting for the pathologist: "Waiting for approval", greyed in the order form
//   Fasting blood glucose          an approved RANGE_SET that carries the current values ("Approve as they are"): version 2, so its
//                                  results print no provisional line
//   Glycated haemoglobin           a RANGE_SET the pathologist rejected, with the reason
// (Vitamin D, LAB-VITD, is still a waiting billing catalogue request: its service does not exist, so the waiting definition is Ferritin's.)
// A second run adds nothing: a case whose note is stored is kept.
import { labSetupChangeRequest } from "@his/shared/contracts/masters";
import { DEMO_SETUP_SERVICE, seedDemoSetupService } from "#modules/billing/index.js";
import { seedMasterCases } from "#platform/masters/demo-seed.js";
import { LAB_SETUP_CHANGE_SCOPE } from "../features/masters/setup.routes.js";
import { prepareSetupChange, setupChangeKind } from "../features/masters/setup-change.kind.js";
import { getTest } from "../features/masters/setup.service.js";
import { seedLabMasters } from "./lab-masters.js";

const ADULT_DAYS = 6575;
const NOTES = Object.freeze({
  stain: "Special stain: set up for the laboratory",
  ferritin: "Ferritin: set up for the laboratory",
  fbs: "Approve as they are",
  hba1c: "Proposed upper limit of 5.7 for glycated haemoglobin",
});

/** Seeds the setups. Returns { service, masters: { added, kept }, cases: [{ key, outcome, status }] }. */
export async function seedDemoLabSetups(prisma, { now = () => new Date() } = {}) {
  const service = await seedDemoSetupService(prisma, { now });
  const masters = await seedLabMasters(prisma, { now });
  const ids = new Map((await prisma.billableService.findMany({ where: { code: { in: ["LAB-STAIN", DEMO_SETUP_SERVICE.code, "LAB-FBS", "LAB-HBA1C"] } }, select: { id: true, code: true } })).map((s) => [s.code, s.id]));
  if (ids.size !== 4) throw new Error("seedDemoLabSetups: the demo lab services must be seeded first");
  const request = (note, change) => labSetupChangeRequest.parse({ note, change });
  const definitionOf = async (code) => {
    const { definition } = await getTest(prisma, ids.get(code));
    if (!definition) throw new Error(`seedDemoLabSetups: ${code} has no definition`);
    return definition;
  };
  const cases = [
    {
      key: "stain",
      note: NOTES.stain,
      decision: "approve",
      build: () =>
        request(NOTES.stain, {
          op: "DEFINITION_CREATE",
          serviceId: ids.get("LAB-STAIN"),
          container: "PLAIN",
          needsPathologist: true,
          parameters: [{ code: "STAIN", name: "Special stain finding", unit: null, kind: "TEXT", decimals: 0 }],
          ranges: [],
          rules: [],
        }),
    },
    {
      key: "ferritin",
      note: NOTES.ferritin,
      decision: "wait",
      build: () =>
        request(NOTES.ferritin, {
          op: "DEFINITION_CREATE",
          serviceId: ids.get(DEMO_SETUP_SERVICE.code),
          container: "PLAIN",
          needsPathologist: false,
          parameters: [{ code: "FERR", name: "Ferritin", unit: "ng/mL", kind: "NUMERIC", decimals: 0 }],
          ranges: [
            { parameterCode: "FERR", sex: "MALE", ageMinDays: ADULT_DAYS, ageMaxDays: null, low: "30", high: "400" },
            { parameterCode: "FERR", sex: "FEMALE", ageMinDays: ADULT_DAYS, ageMaxDays: null, low: "13", high: "150" },
          ],
          rules: [],
        }),
    },
    {
      key: "glucose",
      note: NOTES.fbs,
      decision: "approve",
      build: async () => {
        const d = await definitionOf("LAB-FBS");
        return request(NOTES.fbs, { op: "RANGE_SET", definitionId: d.id, baseVersion: d.currentSet.version, ranges: d.currentSet.ranges, rules: d.currentSet.rules });
      },
    },
    {
      key: "hba1c",
      note: NOTES.hba1c,
      decision: "reject",
      rejectNote: "The laboratory keeps the analyser's reference interval until the method comparison is done",
      build: async () => {
        const d = await definitionOf("LAB-HBA1C");
        const ranges = d.currentSet.ranges.map((r) => (r.parameterCode === "HBA1C" ? { ...r, high: "5.7" } : r));
        return request(NOTES.hba1c, { op: "RANGE_SET", definitionId: d.id, baseVersion: d.currentSet.version, ranges, rules: d.currentSet.rules });
      },
    },
  ];
  const results = await seedMasterCases({
    prisma,
    kindDef: setupChangeKind,
    scope: LAB_SETUP_CHANGE_SCOPE,
    prepare: prepareSetupChange,
    maker: { username: "kiran.mamgain", codes: ["lab.master.propose", "lab.master.read"] },
    approver: { username: "shalini.raturi", codes: ["lab.master.approve"] },
    cases,
    now,
  });
  return { service, masters, cases: results };
}
