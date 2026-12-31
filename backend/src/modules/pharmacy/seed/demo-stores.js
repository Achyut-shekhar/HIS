// The stores cases of slice 29 (E13): reorder levels, rate contracts and the cases RL-A, PO-A to PO-D, RC-A, IND-A to IND-C, CNT-A, CNT-B, EXP-A, NF-A, NF-B and LIMP-A. Only the demo seed
// (src/demo-seed.js) calls this, after the OT store and the stores staff (the store keeper, the purchase officer and the materials manager). Everything goes through the real services
// as the person the workflow names, never a direct insert: the purchase officer raises, the materials manager (or, above the limit, the medical superintendent) decides, the store keeper
// receives, issues and counts, the nurses and the pharmacist raise indents, the doctor asks for a non-formulary medicine. What the live rules allow only "now" is planted as the database
// owner (env.MIGRATION_DATABASE_URL; without it those two parts are skipped with a reason): two more out-of-stock bounces of metformin in the last month (RL-A, "bounced often") and the
// expiry date of one received batch moved into the past (EXP-A: a receipt refuses an expired batch). Nothing of another scenario's stock, patients or cases is changed: every case is a
// new document of its own, and the cases that need stock take it from their own receipts. A second run adds nothing (each case is found by its note, reason or state); a run on a later day
// or on an older his_dev finds what is there and does only what is missing.
//
//   RL-A   reorder levels for the main store and the pharmacy; below them: paracetamol, amlodipine and the rehydration salts (essential; its stock is the expired batch), and in the
//          pharmacy the metformin that was out of stock three times (bounced often).
//   PO-A   an order within the materials manager's limit, waiting.        PO-B  above the limit, waiting for the medical superintendent.
//   PO-C   approved and partly received: a short line, two damaged packs, an inhaler batch rejected for its expiry date.        PO-D  approved and received.
//   RC-A   the purchase officer's proposal to end a contract, waiting for the materials manager.
//   IND-A  a ward indent for the medical ward, above its usual use, waiting.   IND-B  a pharmacy indent issued, in transit to receive.   IND-C  an OT indent issued and received.
//   CNT-A  a pharmacy count with two differences, waiting for approval.        CNT-B  a main store count, its one difference approved.
//   EXP-A  an expired batch in the main store, to write off.
//   NF-A   a non-formulary medicine approved for an admitted patient.         NF-B  one waiting.         LIMP-A  a change to the materials manager's order limit, waiting.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { formularyChangeRequest } from "@his/shared/contracts/masters";
import { issueRequest, proposePurchaseLimitChangeRequest, proposeRateContractRequest, endRateContractRequest, raiseIndentRequest, raisePurchaseOrderRequest, receiveAgainstOrderRequest, receiveTransferRequest, recordCountRequest, requestNonFormularyRequest, setReorderLevelRequest, startCountRequest, submitCountRequest } from "@his/shared/contracts/stores";
import { addDays, hospitalDate } from "@his/shared/dates";
import { actorFromAuth, createApprovals } from "#platform/approvals/index.js";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { seedMasterCases } from "#platform/masters/demo-seed.js";
import { adjustmentKind } from "../features/counts/adjustment.kind.js";
import { startCount, recordCount, submitCount, COUNT_START_SCOPE, COUNT_SUBMIT_SCOPE } from "../features/counts/counts.service.js";
import { INDENT_SCOPE, raiseIndent } from "../features/indents/indents.service.js";
import { ISSUE_SCOPE, TRANSFER_RECEIVE_SCOPE, makeIssue, receiveTransfer } from "../features/indents/issues.service.js";
import { formularyChangeKind, prepareFormularyChange } from "../features/masters/formulary-change.kind.js";
import { FORMULARY_CHANGE_SCOPE } from "../features/masters/masters.routes.js";
import * as masters from "../features/masters/masters.repo.js";
import { ORDER_RECEIPT_SCOPE, receiveAgainstOrder } from "../features/purchasing/receipts.service.js";
import { PURCHASE_ORDER_SCOPE, raiseOrder } from "../features/purchasing/orders.service.js";
import { limitChangeKind } from "../features/store-setup/limit-change.kind.js";
import { LIMIT_CHANGE_SCOPE, proposeLimitChange } from "../features/store-setup/limits.service.js";
import { nonFormularyKind } from "../features/store-setup/non-formulary.kind.js";
import { rateContractKind } from "../features/store-setup/rate-contract.kind.js";
import { purchaseOrderKind } from "../features/purchasing/order.kind.js";
import { NON_FORMULARY_SCOPE, requestNonFormulary } from "../features/store-setup/non-formulary.service.js";
import { RATE_CONTRACT_SCOPE, proposeContract, proposeEnd } from "../features/store-setup/rate-contracts.service.js";
import { setReorderLevel } from "../features/store-setup/reorder.service.js";

const PEOPLE = {
  keeper: "narendra.bangari",
  officer: "kamla.tamta",
  manager: "ishwar.lohani",
  superintendent: "mahesh.dangwal",
  pharmacist: "neha.negi",
  pharmacist2: "rakesh.kimothi",
  wardNurse: "pushpa.bisht",
  otNurse: "rajni.maithani",
};
const DOCTORS = ["priya.semwal", "anil.joshi", "rajesh.nautiyal", "surendra.panwar", "girish.negi"];
const VENDOR_NAME = "Doon Pharma Distributors";
const CEFEPIME = { code: "CEFEP-1G", note: "Cefepime 1 g is wanted for resistant infections; it is not in the formulary yet" };
const ESSENTIAL_NOTE = "Oral rehydration salts are on the national essential medicines list";
const NOTES = Object.freeze({
  "PO-A": "Routine replenishment of the general medicines",
  "PO-B": "Quarterly injectables for the wards and the intensive care unit",
  "PO-C": "Tablets and inhalers for the pharmacy's next two months",
  "PO-D": "Monthly stock for the main store",
  "RC-A": "The supplier no longer makes this brand: the contract ends next month",
  "IND-A": "Medicines for the medical ward's weekly stock",
  "IND-B": "The pharmacy's weekly top-up from the main store",
  "IND-C": "Consumables for the operation theatre's list this week",
  "NF-A": "Resistant infection on culture; the formulary antibiotics were tried",
  "NF-B": "Second-line antibiotic wanted while the culture report is awaited",
  "LIMP-A": "Orders for the wards and the intensive care unit have grown; the limit of one order is too low for a quarter's injectables",
});
const LIMIT_PROPOSED_PAISE = 30_000_000;

/** The contracts with the vendor: code, units to a pack and the rate of a pack in paise (the landed cost, tax included). */
export const DEMO_CONTRACTS = Object.freeze(
  [
    { code: "PARA-500", packSize: 10, rate: 2200 },
    { code: "CET-10", packSize: 10, rate: 1800 },
    { code: "AMLO-5", packSize: 10, rate: 3200 },
    { code: "PANTO-40", packSize: 10, rate: 4800 },
    { code: "SALB-INH", packSize: 1, rate: 16_500 },
    { code: "PARA-SYR", packSize: 1, rate: 4800 },
    { code: "IBU-400", packSize: 10, rate: 1900 },
    { code: "ORS-SACH", packSize: 25, rate: 3000 },
    { code: "CEFTRI-1G", packSize: 10, rate: 120_000 },
    { code: "ONDAN-4INJ", packSize: 10, rate: 20_000 },
    { code: "GLV-SURG-7", packSize: 50, rate: 17_500 },
    { code: "GAUZE-10X10", packSize: 100, rate: 8400 },
  ].map((c) => Object.freeze(c)),
);

/** The levels (units): the store, the item code, the level and the most to hold, and who sets it. */
export const DEMO_LEVELS = Object.freeze(
  [
    { store: "MAIN", code: "PARA-500", level: 600, max: 2000, by: "keeper" },
    { store: "MAIN", code: "AMLO-5", level: 250, max: 800, by: "keeper" },
    { store: "MAIN", code: "ORS-SACH", level: 200, max: 600, by: "manager" },
    { store: "MAIN", code: "CET-10", level: 100, max: 400, by: "manager" },
    { store: "MAIN", code: "GLV-SURG-7", level: 200, max: 1000, by: "keeper" },
    { store: "OPD_PHARMACY", code: "MET-500", level: 100, max: 300, by: "pharmacist" },
    { store: "OPD_PHARMACY", code: "PARA-500", level: 200, max: 600, by: "pharmacist" },
    { store: "OPD_PHARMACY", code: "CET-10", level: 50, max: 200, by: "pharmacist" },
    { store: "OPD_PHARMACY", code: "SALB-INH", level: 20, max: 80, by: "pharmacist" },
  ].map((l) => Object.freeze(l)),
);

/** The orders: the note, the days to the expected date and the lines (code, packs). */
const ORDERS = Object.freeze({
  "PO-D": { days: 3, lines: [["PARA-500", 40], ["CET-10", 20], ["GLV-SURG-7", 10], ["GAUZE-10X10", 10], ["ORS-SACH", 4]], approve: "manager", invoice: "DPD/2026/0431" },
  "PO-C": { days: 5, lines: [["AMLO-5", 50], ["PANTO-40", 40], ["SALB-INH", 30]], approve: "manager", invoice: "DPD/2026/0432" },
  "PO-A": { days: 7, lines: [["PARA-SYR", 100], ["IBU-400", 60]], approve: null },
  "PO-B": { days: 10, lines: [["CEFTRI-1G", 150], ["ONDAN-4INJ", 150]], approve: null },
});
/** The batch of the rehydration salts that EXP-A moves into the past. */
export const EXPIRED_BATCH = "ORS-SACH-2611A";

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const mrpOf = (ratePackPaise) => Math.ceil((ratePackPaise * 135) / 100);

/** What the services take from a request: the codes the person truly holds (the grants in effect now) and a login that has just confirmed itself. */
async function authOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  return { userId: user.id, staffId: user.staffId, sessionId: null, requestId: null, permissions, reauthAt: at, authenticatedAt: at };
}
const ctxOf = (auth) => ({ userId: auth.userId, sessionId: null, requestId: null });

/** Seeds the cases. Returns { skipped: true, reason } or { skipped: false, cases: { key: outcome } }. */
export async function seedDemoStores(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await authOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.toUpperCase()}` };
  }
  const [{ n: stores }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM pharmacy_store WHERE code IN ('MAIN', 'TRANSIT', 'OPD_PHARMACY', 'OT') AND active AND (kind::text = 'TRANSIT' OR unit_id IS NOT NULL)`;
  if (stores < 4) return { skipped: true, reason: "NO_STORES" };
  const [vendor] = await prisma.$queryRaw`SELECT id::text AS id FROM vendor WHERE name = ${VENDOR_NAME} AND active`;
  if (!vendor) return { skipped: true, reason: "NO_VENDOR" };
  const codes = [...new Set([...DEMO_CONTRACTS.map((c) => c.code), "MET-500", "ORS-SACH"])];
  const itemRows = await prisma.$queryRaw`SELECT id::text AS id, code FROM drug_item WHERE code = ANY(${codes}::text[]) AND active`;
  const item = new Map(itemRows.map((r) => [r.code, r.id]));
  if (codes.some((c) => !item.has(c))) return { skipped: true, reason: "NO_ITEMS" };

  const approvals = createApprovals();
  for (const kind of [rateContractKind, limitChangeKind, nonFormularyKind, purchaseOrderKind, adjustmentKind]) approvals.registerKind(kind);
  approvals.module(); // freezes the registry: this instance only requests and decides
  const decide = async (decider, requestId, action = "approve", note = null) => {
    const [row] = await prisma.$queryRaw`SELECT payload_hash AS "payloadHash" FROM approval_request WHERE id = ${requestId}::uuid`;
    return approvals.decide({ prisma, actor: actorFromAuth(decider), id: requestId, action, note, expectedPayloadHash: row.payloadHash, now: at });
  };
  const requestOf = async (kind, subjectId) => (await prisma.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = ${kind} AND subject_id = ${subjectId}::uuid`)[0]?.id ?? null;
  const cases = {};

  // ---- The formulary: the rehydration salts are essential; Cefepime is a medicine outside the formulary (for NF-A and NF-B).
  const generic = await masters.genericByName(prisma, "Oral rehydration salts");
  const full = generic ? await masters.genericById(prisma, generic.id) : null;
  const formulary = await seedMasterCases({
    prisma,
    kindDef: formularyChangeKind,
    scope: FORMULARY_CHANGE_SCOPE,
    prepare: prepareFormularyChange,
    maker: { username: PEOPLE.pharmacist, codes: ["pharmacy.master.propose", "pharmacy.master.read"] },
    approver: { username: PEOPLE.superintendent, codes: ["pharmacy.master.approve"] },
    now,
    cases: [
      {
        key: "essential",
        note: ESSENTIAL_NOTE,
        decision: "approve",
        build: () => formularyChangeRequest.parse({ note: ESSENTIAL_NOTE, change: { op: "GENERIC_UPDATE", genericId: full.id, allergyTerms: full.allergyTerms, active: full.active, essential: true } }),
      },
      {
        key: "cefepime",
        note: CEFEPIME.note,
        decision: "approve",
        build: () =>
          formularyChangeRequest.parse({
            note: CEFEPIME.note,
            change: { op: "ITEM_CREATE", code: CEFEPIME.code, genericId: null, newGeneric: { name: "Cefepime", allergyTerms: ["cefepime", "cephalosporin", "cephalosporins"] }, form: "INJECTION", strength: "1 g vial", doseUnit: "MG", brandName: null, defaultRoute: "IV", schedule: "H", inFormulary: false },
          }),
      },
    ],
  });
  cases.formulary = formulary.map((f) => f.outcome);

  // ---- Rate contracts: the purchase officer proposes, the materials manager approves. A contract (or a proposal) already there is kept.
  const contracts = [];
  for (const c of DEMO_CONTRACTS) {
    const [there] = await prisma.$queryRaw`
      SELECT (SELECT count(*)::int FROM pharmacy_rate_contract WHERE vendor_id = ${vendor.id}::uuid AND item_id = ${item.get(c.code)}::uuid)
           + (SELECT count(*)::int FROM pharmacy_rate_contract_change WHERE vendor_id = ${vendor.id}::uuid AND item_id = ${item.get(c.code)}::uuid AND op = 'CREATE' AND status = 'PENDING') AS n`;
    if (there.n > 0) {
      contracts.push("kept");
      continue;
    }
    const body = proposeRateContractRequest.parse({ vendorId: vendor.id, itemId: item.get(c.code), packSize: c.packSize, ratePackPaise: c.rate, validFrom: today, note: "Rate agreed with the distributor for the year" });
    const out = await proposeContract({ prisma, ctx: ctxOf(people.officer), idem: idemOf(RATE_CONTRACT_SCOPE, body), approvals, body });
    await decide(people.manager, out.approvalRequestId);
    contracts.push("created");
  }
  cases.contracts = contracts;

  // ---- RC-A: the officer proposes to end the ibuprofen contract (an item no order here uses); it waits for the materials manager.
  {
    const [there] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM pharmacy_rate_contract_change WHERE note = ${NOTES["RC-A"]}`;
    const [contract] = await prisma.$queryRaw`SELECT id::text AS id FROM pharmacy_rate_contract WHERE vendor_id = ${vendor.id}::uuid AND item_id = ${item.get("IBU-400")}::uuid AND valid_to IS NULL`;
    if (there.n > 0) cases["RC-A"] = "kept";
    else if (!contract) cases["RC-A"] = "skipped: NO_CONTRACT";
    else {
      const body = endRateContractRequest.parse({ validTo: addDays(today, 30), note: NOTES["RC-A"] });
      await proposeEnd({ prisma, ctx: ctxOf(people.officer), idem: idemOf(RATE_CONTRACT_SCOPE, { id: contract.id, ...body }), approvals, contractId: contract.id, body });
      cases["RC-A"] = "created";
    }
  }

  // ---- Reorder levels (set directly, no approval): a level already set is left as it is.
  const storeId = async (code) => (await prisma.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE code = ${code}`)[0].id;
  const levels = [];
  for (const l of DEMO_LEVELS) {
    const [there] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM pharmacy_reorder_level WHERE store_id = ${await storeId(l.store)}::uuid AND item_id = ${item.get(l.code)}::uuid`;
    if (there.n > 0) {
      levels.push("kept");
      continue;
    }
    await setReorderLevel({ prisma, ctx: ctxOf(people[l.by]), body: setReorderLevelRequest.parse({ storeCode: l.store, itemId: item.get(l.code), reorderLevel: l.level, maxLevel: l.max }) });
    levels.push("created");
  }
  cases["RL-A"] = levels;

  // ---- The orders (PO-D and PO-C first: they bring the stock the indents and the counts below use).
  const orderOf = async (note) => (await prisma.$queryRaw`SELECT id::text AS id, status FROM pharmacy_purchase_order WHERE note = ${note}`)[0] ?? null;
  for (const key of ["PO-D", "PO-C", "PO-A", "PO-B"]) {
    const spec = ORDERS[key];
    let order = await orderOf(NOTES[key]);
    let outcome = "kept";
    if (!order) {
      const body = raisePurchaseOrderRequest.parse({ vendorId: vendor.id, expectedDate: addDays(today, spec.days), note: NOTES[key], lines: spec.lines.map(([code, packs]) => ({ itemId: item.get(code), packs })) });
      await raiseOrder({ prisma, ctx: ctxOf(people.officer), idem: idemOf(PURCHASE_ORDER_SCOPE, body), approvals, body, today });
      order = await orderOf(NOTES[key]);
      outcome = "created";
    }
    if (spec.approve && order.status === "WAITING") {
      await decide(people[spec.approve], await requestOf("pharmacy.purchase_order", order.id));
      order = await orderOf(NOTES[key]);
      outcome = "approved";
    }
    if (spec.invoice && order.status === "APPROVED") {
      const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM goods_receipt WHERE order_id = ${order.id}::uuid`;
      if (n === 0) {
        const lines = await prisma.$queryRaw`SELECT l.id::text AS id, i.code, l.packs, l.pack_size AS "packSize", l.rate_pack_paise::int AS rate FROM pharmacy_purchase_order_line l JOIN drug_item i ON i.id = l.item_id WHERE l.order_id = ${order.id}::uuid`;
        const body = receiveAgainstOrderRequest.parse({ invoiceNo: spec.invoice, invoiceDate: today, lines: lines.map((l) => ({ lineId: l.id, batches: [batchOf(key, l, today)] })) });
        await receiveAgainstOrder({ prisma, ctx: ctxOf(people.keeper), idem: idemOf(ORDER_RECEIPT_SCOPE, { id: order.id, ...body }), orderId: order.id, body, today });
        outcome = "received";
      }
    }
    cases[key] = outcome;
  }

  // ---- EXP-A: the rehydration salts' batch from PO-D expires in the past (planted as the owner).
  cases["EXP-A"] = await plantExpiredBatch(env, { today, itemId: item.get("ORS-SACH") });
  // ---- RL-A, the bounces: metformin was out of stock three times this month (planted as the owner).
  cases.bounces = await plantBounces(env, { itemId: item.get("MET-500") });

  // ---- The indents.
  const unitId = async (code) => (await prisma.$queryRaw`SELECT id::text AS id FROM unit WHERE code = ${code}`)[0]?.id ?? null;
  const indentOf = async (note) => (await prisma.$queryRaw`SELECT id::text AS id, status, version FROM pharmacy_indent WHERE note = ${note}`)[0] ?? null;
  const indents = [
    { key: "IND-A", by: "wardNurse", unit: "WARD-MED", lines: [["PARA-500", 200], ["ORS-SACH", 100]], issue: false },
    { key: "IND-B", by: "pharmacist", unit: "PHARMACY", lines: [["PARA-500", 100], ["CET-10", 50]], issue: true, receive: false },
    { key: "IND-C", by: "otNurse", unit: "OT-MAIN", lines: [["GLV-SURG-7", 100], ["GAUZE-10X10", 200]], issue: true, receive: true },
  ];
  for (const ind of indents) {
    const unit = await unitId(ind.unit);
    let indent = await indentOf(NOTES[ind.key]);
    let outcome = "kept";
    if (!indent) {
      if (!unit) {
        cases[ind.key] = `skipped: NO_UNIT_${ind.unit}`;
        continue;
      }
      const body = raiseIndentRequest.parse({ unitId: unit, note: NOTES[ind.key], lines: ind.lines.map(([code, units]) => ({ itemId: item.get(code), units })) });
      await raiseIndent({ prisma, ctx: ctxOf(people[ind.by]), idem: idemOf(INDENT_SCOPE, body), caller: people[ind.by], body, today });
      indent = await indentOf(NOTES[ind.key]);
      outcome = "created";
    }
    if (ind.issue && indent.status === "SUBMITTED") {
      const lines = await prisma.$queryRaw`SELECT id::text AS id, requested FROM pharmacy_indent_line WHERE indent_id = ${indent.id}::uuid`;
      const body = issueRequest.parse({ version: indent.version, lines: lines.map((l) => ({ lineId: l.id, units: l.requested })) });
      await makeIssue({ prisma, ctx: ctxOf(people.keeper), idem: idemOf(ISSUE_SCOPE, { id: indent.id, ...body }), indentId: indent.id, body, today });
      outcome = "issued";
    }
    if (ind.receive) {
      const [issue] = await prisma.$queryRaw`SELECT id::text AS id, version FROM pharmacy_issue WHERE indent_id = ${indent.id}::uuid AND status = 'IN_TRANSIT'`;
      if (issue) {
        const rows = await prisma.$queryRaw`SELECT id::text AS id, units FROM pharmacy_issue_row WHERE issue_id = ${issue.id}::uuid`;
        const body = receiveTransferRequest.parse({ version: issue.version, rows: rows.map((r) => ({ rowId: r.id, receivedUnits: r.units })), reason: null });
        await receiveTransfer({ prisma, ctx: ctxOf(people[ind.by]), idem: idemOf(TRANSFER_RECEIVE_SCOPE, { id: issue.id, ...body }), approvals, caller: people[ind.by], id: issue.id, body, today });
        outcome = "received";
      }
    }
    cases[ind.key] = outcome;
  }

  // ---- The counts: CNT-A (the pharmacy, waiting) and CNT-B (the main store, approved).
  cases["CNT-A"] = await countCase(prisma, { approvals, decide, today, storeCode: "OPD_PHARMACY", by: people.pharmacist2, decider: null, deltas: [[3, "DAMAGED"], [2, "MISSING"]], prefer: ["PARA-500-2406", "CET-10-2403"] });
  cases["CNT-B"] = await countCase(prisma, { approvals, decide, today, storeCode: "MAIN", by: people.keeper, decider: people.manager, deltas: [[3, "BREAKAGE"]], prefer: ["GAUZE-10X10-2611A"] });

  // ---- Non-formulary medicines: NF-A approved, NF-B waiting (two admitted patients; the doctor who may order for each asks).
  Object.assign(cases, await nonFormularyCases(prisma, { approvals, decide, superintendent: people.superintendent, itemId: (await prisma.$queryRaw`SELECT id::text AS id FROM drug_item WHERE code = ${CEFEPIME.code} AND active AND NOT in_formulary`)[0]?.id ?? null, at }));

  // ---- LIMP-A: the materials manager asks for a higher limit for one order; it waits for the medical superintendent.
  {
    const [there] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM pharmacy_limit_change WHERE reason = ${NOTES["LIMP-A"]}`;
    const [pending] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM pharmacy_limit_change WHERE role_code = 'materials_manager' AND scope = 'PURCHASE_ORDER' AND status = 'PENDING'`;
    if (there.n > 0) cases["LIMP-A"] = "kept";
    else if (pending.n > 0) cases["LIMP-A"] = "skipped: ANOTHER_CHANGE_WAITS";
    else {
      const body = proposePurchaseLimitChangeRequest.parse({ roleCode: "materials_manager", scope: "PURCHASE_ORDER", maxPaise: LIMIT_PROPOSED_PAISE, validFrom: today, reason: NOTES["LIMP-A"] });
      await proposeLimitChange({ prisma, ctx: ctxOf(people.manager), idem: idemOf(LIMIT_CHANGE_SCOPE, body), approvals, body, today });
      cases["LIMP-A"] = "created";
    }
  }
  return { skipped: false, cases };
}

/** The one batch of an order line that PO-D and PO-C receive (the cases above): a good batch, or the cases of PO-C. */
function batchOf(key, line, today) {
  const base = { batchNo: `${line.code}-2611A`, expiryDate: addDays(today, 730), mrpPackPaise: mrpOf(line.rate), packs: line.packs, damagedPacks: 0, excessPacks: 0 };
  if (key === "PO-D") return line.code === "ORS-SACH" ? { ...base, expiryDate: addDays(today, 120) } : base; // the salts' batch is moved into the past by EXP-A
  if (line.code === "AMLO-5") return { ...base, packs: 20 }; // a short line: 30 packs are still due
  if (line.code === "PANTO-40") return { ...base, packs: 38, damagedPacks: 2 }; // two damaged packs: recorded, not stocked
  return { ...base, expiryDate: addDays(today, 45) }; // the inhaler batch: under 90 days of shelf life, rejected
}

/** A count of a store with `deltas` ([[fewer units, reason]]) on the first lines that can spare them; submitted, and approved when `decider` is given. Returns the outcome. */
async function countCase(prisma, { approvals, decide, today, storeCode, by, decider, deltas, prefer }) {
  const [store] = await prisma.$queryRaw`SELECT id::text AS id FROM pharmacy_store WHERE code = ${storeCode}`;
  const [there] = await prisma.$queryRaw`SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'OPEN')::int AS open FROM pharmacy_stock_count WHERE store_id = ${store.id}::uuid`;
  if (there.open > 0) return "skipped: A_COUNT_IS_OPEN";
  if (there.n > 0) return "kept";
  const caller = by;
  const started = await startCount({ prisma, ctx: ctxOf(by), idem: idemOf(COUNT_START_SCOPE, { storeCode, at: today }), caller, body: startCountRequest.parse({ storeCode, itemKind: null }), today });
  const lines = await prisma.$queryRaw`
    SELECT l.id::text AS id, b.batch_no AS "batchNo", coalesce(sb.on_hand, 0)::int AS "onHand"
      FROM pharmacy_count_line l JOIN drug_batch b ON b.id = l.batch_id LEFT JOIN stock_balance sb ON sb.batch_id = l.batch_id AND sb.store_id = ${store.id}::uuid
     WHERE l.count_id = ${started.countId}::uuid ORDER BY b.batch_no`;
  const spare = lines.filter((l) => l.onHand >= 10);
  const chosen = [];
  for (const [i, [fewer, reason]] of deltas.entries()) {
    const line = spare.find((l) => l.batchNo === prefer[i] && !chosen.some((c) => c.line.id === l.id)) ?? spare.find((l) => !chosen.some((c) => c.line.id === l.id));
    if (!line) return "skipped: NOT_ENOUGH_STOCK_TO_COUNT";
    chosen.push({ line, fewer, reason });
  }
  const counted = new Map(lines.map((l) => [l.id, l.onHand]));
  for (const c of chosen) counted.set(c.line.id, c.line.onHand - c.fewer);
  const entries = [...counted].map(([lineId, countedUnits]) => ({ lineId, countedUnits }));
  for (let i = 0; i < entries.length; i += 200) {
    await recordCount({ prisma, ctx: ctxOf(by), caller, id: started.countId, body: recordCountRequest.parse({ entries: entries.slice(i, i + 200) }) });
  }
  const [{ version }] = await prisma.$queryRaw`SELECT version FROM pharmacy_stock_count WHERE id = ${started.countId}::uuid`;
  const body = submitCountRequest.parse({ version, reasons: chosen.map((c) => ({ lineId: c.line.id, reason: c.reason, note: null })) });
  await submitCount({ prisma, ctx: ctxOf(by), idem: idemOf(COUNT_SUBMIT_SCOPE, { id: started.countId, ...body }), approvals, caller, id: started.countId, body, today });
  if (!decider) return "submitted";
  const [adjustment] = await prisma.$queryRaw`SELECT id::text AS id FROM pharmacy_stock_adjustment WHERE count_id = ${started.countId}::uuid`;
  const [request] = await prisma.$queryRaw`SELECT id::text AS id FROM approval_request WHERE kind = 'pharmacy.stock_adjustment' AND subject_id = ${adjustment.id}::uuid`;
  await decide(decider, request.id);
  return "approved";
}

/** NF-A and NF-B: Cefepime for two admitted patients, asked by a doctor who may order for each. Returns { "NF-A", "NF-B" }. */
async function nonFormularyCases(prisma, { approvals, decide, superintendent, itemId, at }) {
  const out = {};
  const state = async (reason) => (await prisma.$queryRaw`SELECT id::text AS id, status, encounter_id::text AS "encounterId" FROM pharmacy_non_formulary_use WHERE reason = ${reason}`)[0] ?? null;
  const a = await state(NOTES["NF-A"]);
  const b = await state(NOTES["NF-B"]);
  if (a && b) return { "NF-A": "kept", "NF-B": "kept" };
  if (!itemId) return { "NF-A": "skipped: NO_ITEM", "NF-B": "skipped: NO_ITEM" };
  const pairs = await prisma.$queryRaw`
    SELECT a.id::text AS "admissionId", a.encounter_id::text AS "encounterId", u.username
      FROM admission a CROSS JOIN app_user u
     WHERE a.status::text IN ('STARTED', 'ALLOTTED', 'IN_WARD') AND u.username = ANY(${DOCTORS}::text[]) AND public.ipd_doctor_may(a.encounter_id, u.id, 'inpatient.medication.order')
     ORDER BY a.created_at, a.id, u.username`;
  const ask = async (key, pair, reason) => {
    const doctor = await authOf(prisma, pair.username, at);
    const body = requestNonFormularyRequest.parse({ itemId, encounter: { kind: "ADMISSION", id: pair.admissionId }, reason });
    const made = await requestNonFormulary({ prisma, ctx: ctxOf(doctor), idem: idemOf(NON_FORMULARY_SCOPE, body), approvals, caller: doctor, body });
    out[key] = "created";
    return made;
  };
  let first = null;
  if (a) out["NF-A"] = "kept";
  else {
    first = pairs[0];
    if (!first) return { "NF-A": "skipped: NO_ADMITTED_PATIENT", "NF-B": "skipped: NO_ADMITTED_PATIENT" };
    const made = await ask("NF-A", first, NOTES["NF-A"]);
    await decide(superintendent, made.approvalRequestId);
    out["NF-A"] = "approved";
  }
  if (b) out["NF-B"] = "kept";
  else {
    const usedEncounter = a?.encounterId ?? first?.encounterId;
    const second = pairs.find((p) => p.encounterId !== usedEncounter);
    if (!second) out["NF-B"] = "skipped: NO_SECOND_ADMITTED_PATIENT";
    else await ask("NF-B", second, NOTES["NF-B"]);
  }
  return out;
}

/** Runs `fn(owner)` in one transaction as the owner acting as the system user. Returns null without the owner connection. */
async function asOwner(env, fn, { off = [] } = {}) {
  const url = env?.MIGRATION_DATABASE_URL;
  if (!url) return null;
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  try {
    for (const [table, trigger] of off) await owner.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    await owner.query("BEGIN");
    await owner.query("SELECT set_config('app.user_id', $1, true)", [SYSTEM_USER_ID]);
    const result = await fn(owner);
    await owner.query("COMMIT");
    return result;
  } catch (err) {
    await owner.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    for (const [table, trigger] of [...off].reverse()) await owner.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    await owner.end();
  }
}

/** EXP-A: the expiry date of the received batch of the rehydration salts moves into the past (a batch never changes, so the guard is off for this one update). */
async function plantExpiredBatch(env, { today, itemId }) {
  if (!env?.MIGRATION_DATABASE_URL) return "skipped: NO_OWNER_CONNECTION";
  const done = await asOwner(
    env,
    async (owner) => {
      const { rows } = await owner.query(
        `SELECT b.id::text AS id, b.expiry_date::text AS expiry FROM drug_batch b
          WHERE b.item_id = $1::uuid AND b.batch_no = $2 AND EXISTS (SELECT 1 FROM stock_balance s JOIN pharmacy_store st ON st.id = s.store_id WHERE s.batch_id = b.id AND st.code = 'MAIN')`,
        [itemId, EXPIRED_BATCH],
      );
      if (rows.length === 0) return "skipped: NO_BATCH";
      if (rows[0].expiry < today) return "kept";
      await owner.query("UPDATE drug_batch SET expiry_date = $2::date WHERE id = $1::uuid", [rows[0].id, addDays(today, -12)]);
      return "planted";
    },
    { off: [["drug_batch", "drug_batch_guard"]] },
  );
  return done;
}

/** RL-A: metformin is out of stock for three prescriptions in the last month (the seeded one and two more, planted as the owner, 2 and 5 days ago). */
async function plantBounces(env, { itemId }) {
  if (!env?.MIGRATION_DATABASE_URL) return "skipped: NO_OWNER_CONNECTION";
  return asOwner(
    env,
    async (owner) => {
      const { rows: have } = await owner.query(`SELECT count(*)::int AS n FROM dispense_bounce WHERE item_id = $1::uuid AND reason = 'OUT_OF_STOCK' AND created_at > now() - interval '30 days'`, [itemId]);
      if (have[0].n >= 3) return "kept";
      const { rows: from } = await owner.query(`SELECT dispense_id::text AS d, prescription_line_id::text AS l, prescriber_staff_id::text AS p FROM dispense_bounce WHERE item_id = $1::uuid AND reason = 'OUT_OF_STOCK' ORDER BY created_at LIMIT 1`, [itemId]);
      if (from.length === 0) return "skipped: NO_BOUNCE_TO_REPEAT";
      const { rows: lines } = await owner.query(
        `SELECT pl.id::text AS id FROM prescription_line pl WHERE pl.prescription_id = (SELECT prescription_id FROM dispense WHERE id = $1::uuid)
            AND pl.id <> $2::uuid AND NOT EXISTS (SELECT 1 FROM dispense_bounce x WHERE x.dispense_id = $1::uuid AND x.prescription_line_id = pl.id) ORDER BY pl.id LIMIT $3`,
        [from[0].d, from[0].l, 3 - have[0].n],
      );
      if (lines.length < 3 - have[0].n) return "skipped: NO_LINES_TO_REPEAT";
      for (const [i, l] of lines.entries()) {
        await owner.query(
          `INSERT INTO dispense_bounce (dispense_id, prescription_line_id, item_id, reason, note, prescriber_staff_id, created_at) VALUES ($1::uuid, $2::uuid, $3::uuid, 'OUT_OF_STOCK', 'Next delivery awaited', $4::uuid, now() - ($5 || ' days')::interval)`,
          [from[0].d, l.id, itemId, from[0].p, String(2 + 3 * i)],
        );
      }
      return "planted";
    },
    { off: [["dispense_bounce", "dispense_bounce_guard"]] },
  );
}
