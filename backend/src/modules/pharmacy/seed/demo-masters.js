// The formulary masters cases for his_dev (slice 13, M9), through the real propose and approval flow as the people the workflow
// names: neha.negi (pharmacist) proposes, mahesh.dangwal (medical superintendent, chair of the drugs committee) approves.
//   Montelukast 10 mg tablet   a new generic with its allergy terms and its item, still waiting for the medical superintendent
//   Paracetamol syrup          an approved ITEM_UPDATE: a brand name
//   Dose rules                 an approved DOSE_RULES change: version 2, one changed rule (ibuprofen's daily maximum in mg)
//   Shivalik Surgicals         a VENDOR_CREATE still waiting
//   Himalaya Medico Traders    deactivated by an approved VENDOR_UPDATE (the demo stock came from the other vendor)
// A second run adds nothing: a case whose note is stored is kept. Run by the demo seed after the OPD seeds, so the prescriptions
// and dispenses already seeded keep the rule set they were checked against.
import { formularyChangeRequest } from "@his/shared/contracts/masters";
import { seedMasterCases } from "#platform/masters/demo-seed.js";
import { prepareFormularyChange, formularyChangeKind } from "../features/masters/formulary-change.kind.js";
import { FORMULARY_CHANGE_SCOPE } from "../features/masters/masters.routes.js";
import * as repo from "../features/masters/masters.repo.js";

const NOTES = Object.freeze({
  montelukast: "Montelukast for the allergy clinic, as asked by the drugs committee",
  brand: "Paracetamol syrup: the brand we stock now",
  doseRules: "Ibuprofen: the daily maximum is 2400 mg in the hospital's protocol",
  vendorNew: "A second supplier for surgicals and general medicines",
  vendorOff: "Himalaya Medico Traders is no longer our supplier",
});

/** Seeds the cases. Returns [{ key, outcome, status }]. */
export async function seedDemoFormularyMasters(prisma, { now = () => new Date() } = {}) {
  const request = (note, change) => formularyChangeRequest.parse({ note, change });
  const one = async (what, row) => {
    if (!row) throw new Error(`seedDemoFormularyMasters: ${what} must be seeded first`);
    return row;
  };
  const cases = [
    {
      key: "montelukast",
      note: NOTES.montelukast,
      decision: "wait",
      build: () =>
        request(NOTES.montelukast, {
          op: "ITEM_CREATE",
          code: "MONT-10",
          genericId: null,
          newGeneric: { name: "Montelukast", allergyTerms: ["montelukast", "leukotriene"] },
          form: "TABLET",
          strength: "10 mg",
          doseUnit: "TABLET",
          brandName: null,
          defaultRoute: "ORAL",
          schedule: "H",
          inFormulary: true,
        }),
    },
    {
      key: "brand",
      note: NOTES.brand,
      decision: "approve",
      build: async () => {
        const item = await one("the paracetamol syrup", (await repo.searchItems(prisma, { q: "PARA-SYR", includeInactive: true, offset: 0, limit: 5 })).find((i) => i.code === "PARA-SYR"));
        return request(NOTES.brand, { op: "ITEM_UPDATE", itemId: item.id, brandName: "Calpol syrup", defaultRoute: item.defaultRoute, schedule: item.schedule, inFormulary: item.inFormulary, active: item.active });
      },
    },
    {
      key: "doseRules",
      note: NOTES.doseRules,
      decision: "approve",
      build: async () => {
        const set = await one("the dose rules", await repo.newestRuleSet(prisma));
        const generic = await one("ibuprofen", await repo.genericByName(prisma, "Ibuprofen"));
        return request(NOTES.doseRules, {
          op: "DOSE_RULES",
          baseVersion: set.version,
          changes: [{ op: "SET", genericId: generic.id, route: "ORAL", doseUnit: "MG", minSingle: "200", maxSingle: "800", maxDaily: "2400" }],
        });
      },
    },
    { key: "vendorNew", note: NOTES.vendorNew, decision: "wait", build: () => request(NOTES.vendorNew, { op: "VENDOR_CREATE", name: "Shivalik Surgicals and Pharma", gstin: "05CCCCC2222C1Z7" }) },
    {
      key: "vendorOff",
      note: NOTES.vendorOff,
      decision: "approve",
      build: async () => {
        const vendor = await one("Himalaya Medico Traders", await repo.vendorByName(prisma, "Himalaya Medico Traders"));
        return request(NOTES.vendorOff, { op: "VENDOR_UPDATE", vendorId: vendor.id, active: false });
      },
    },
  ];
  return seedMasterCases({
    prisma,
    kindDef: formularyChangeKind,
    scope: FORMULARY_CHANGE_SCOPE,
    prepare: prepareFormularyChange,
    maker: { username: "neha.negi", codes: ["pharmacy.master.propose", "pharmacy.master.read"] },
    approver: { username: "mahesh.dangwal", codes: ["pharmacy.master.approve"] },
    cases,
    now,
  });
}
