// The two setup proposals of the demo (slice 17, W13), through the real propose flow as the people the workflow names, both left waiting:
//   bed setup     manoj.rautela (admission desk) asks to add two beds, O-07 and O-08, to the orthopaedic ward; mahesh.dangwal (medical
//                 superintendent) decides in Approvals
//   money setup   amit.thapa (billing executive) asks to raise the ICU minimum deposit to Rs 35,000; sunita.pant (billing head) decides
// A second run adds nothing: a case whose note is stored is kept. Run by the demo seed after the wards exist.
import { bedSetupRequest, moneySetupRequest } from "@his/shared/contracts/inpatient-setup";
import { seedMasterCases } from "#platform/masters/demo-seed.js";
import { BED_SETUP_SCOPE, MONEY_SETUP_SCOPE } from "../features/setup/setup.service.js";
import { bedSetupKind, prepareBedSetup } from "../features/setup/bed-setup.kind.js";
import { moneySetupKind, prepareMoneySetup } from "../features/setup/money-setup.kind.js";
import * as repo from "../features/setup/setup.repo.js";

const NOTES = Object.freeze({
  beds: "Two more beds for the orthopaedic ward before the joint-replacement camp",
  icu: "ICU: raise the minimum deposit to Rs 35,000; the cost of a ventilated day went up",
});

/** Seeds both proposals. Returns { beds: [...], money: [...] } of { key, outcome, status }. */
export async function seedDemoSetupProposals(prisma, { now = () => new Date() } = {}) {
  const beds = await seedMasterCases({
    prisma,
    kindDef: bedSetupKind,
    scope: BED_SETUP_SCOPE,
    prepare: prepareBedSetup,
    maker: { username: "manoj.rautela", codes: ["inpatient.bed_setup.propose"] },
    approver: { username: "mahesh.dangwal", codes: ["inpatient.bed_setup.approve"] },
    now,
    cases: [
      {
        key: "orthoBeds",
        note: NOTES.beds,
        decision: "wait",
        build: async () => {
          const [ward] = (await repo.wardRows(prisma)).filter((w) => w.code === "WARD-ORTHO");
          if (!ward) throw new Error("seedDemoSetupProposals: the orthopaedic ward must be seeded first");
          return bedSetupRequest.parse({ note: NOTES.beds, change: { op: "BEDS_ADD", unitId: ward.id, bedClass: "GENERAL", codes: ["O-07", "O-08"] } });
        },
      },
    ],
  });
  const money = await seedMasterCases({
    prisma,
    kindDef: moneySetupKind,
    scope: MONEY_SETUP_SCOPE,
    prepare: prepareMoneySetup,
    maker: { username: "amit.thapa", codes: ["inpatient.money_setup.propose"] },
    approver: { username: "sunita.pant", codes: ["inpatient.money_setup.approve"] },
    now,
    cases: [
      {
        key: "icuMinimum",
        note: NOTES.icu,
        decision: "wait",
        build: async () => {
          const icu = await repo.moneyClassByCode(prisma, "ICU");
          if (!icu?.rule) throw new Error("seedDemoSetupProposals: the ICU deposit rule must be seeded first");
          return moneySetupRequest.parse({ note: NOTES.icu, change: { op: "DEPOSIT_RULE", bedClass: "ICU", minimumPaise: 3_500_000, lowBalancePaise: icu.rule.lowBalancePaise, baseVersion: icu.rule.version } });
        },
      },
    ],
  });
  return { beds, money };
}
