// The maintenance and biomedical cases of slice 32 (E8): fifteen assets with their contracts, preventive maintenance and calibrations, the maintenance requests MR-A to MR-F and the biomedical
// cases BM-A to BM-F. Only the demo seed (src/demo-seed.js) calls this, after the people exist (hr/seed/demo-facilities-staff.js), after the wards and the radiology machines, and after the platform
// seed made the roles, the limits and the numbering. Everything goes through the real services as the person the workflow names: the biomedical engineer registers, links and services the
// biomedical equipment, the facilities manager the facility assets and assigns requests, the nurses raise and sign off, the technician works. What no service allows is planted, as the database owner
// (env.MIGRATION_DATABASE_URL, the guard of that table off for those statements only):
//   - MR-A raised hours ago: the service raises a request now; its raised instant is moved back. The escalation is then written by the job's own handler (facilities.escalations), never directly.
//     Without the owner connection MR-A is skipped with a reason.
// A radiology machine is never put out of service here (the radiology scenarios book on all four): BM-C is a ventilator.
//
//   MR-A  CRITICAL, raised 5 hours ago, still NEW: both escalations written by the job (ICU wall sockets, raised by the ICU nurse)
//   MR-B  assigned to the technician and in progress (a call bell in the medical ward)
//   MR-C  work done, waiting for a ward nurse's sign-off (a tap in the orthopaedic ward)
//   MR-D  closed after the raiser signed it off Fixed (a light in the HDU)
//   MR-E  the third request in 30 days on one air conditioner: a repeat fault (the first two: one closed, one assigned)
//   MR-F  reopened once after Not fixed, back with the same technician (a door in the orthopaedic ward)
//   BM-A  PM overdue (a monitor never serviced since it was commissioned)
//   BM-B  calibration due within 14 days (a defibrillator commissioned a year ago less nine days)
//   BM-C  an open breakdown on a ventilator, from three hours ago
//   BM-D  a repaired breakdown with its downtime (a monitor: down 20 hours ago, back 8 hours ago)
//   BM-E  a service contract ending in 40 days (the laboratory analyser's)
//   BM-F  the radiology machines' assets, linked and with no open breakdown (to try out of service by hand)
//
// Every case finds its own rows (an asset by make and serial number, a request by its description, a contract, PM or calibration by its asset, a breakdown by its asset) and does only what is
// missing, so a second run adds nothing, a run on a later day (or the last day of a month) and a run on a database without any of it do the rest. A case that cannot be made says why and the
// others go on.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { addDays, addMonths, hospitalDate } from "@his/shared/dates";
import { assignRequest as assignBody, createAssetRequest, createContractRequest, logBreakdownRequest, backInServiceRequest, raiseRequest as raiseBody, recordCalibrationRequest, recordPmRequest, signOffRequest as signOffBody, workDoneRequest as doneBody } from "@his/shared/contracts/facilities";
import { loadGrantsInEffect } from "#platform/auth/auth.repo.js";
import { buildPermissions } from "#platform/authz/permissions.js";
import { SYSTEM_USER_ID, withTx } from "#platform/db/tx.js";
import { fingerprint } from "#platform/idempotency/index.js";
import { loadCaller } from "../internal/facilities-common.js";
import { ASSET_SCOPE, CONTRACT_SCOPE, createAsset, createContract, linkMachine } from "../features/assets/assets.service.js";
import { BREAKDOWN_SCOPE, backInService, logBreakdown } from "../features/breakdowns/breakdowns.service.js";
import { CALIBRATION_SCOPE, PM_SCOPE, recordCalibration, recordPm } from "../features/upkeep/upkeep.service.js";
import { REQUEST_SCOPE, assignRequest, raiseRequest, signOffRequest, startRequest, workDoneRequest } from "../features/requests/requests.service.js";
import { escalationsJob } from "../features/requests/escalations.job.js";

const PEOPLE = { manager: "harish.kandpal", technician: "yashpal.rana", engineer: "ruchi.dhyani", wardNurse: "pushpa.bisht", icuNurse: "lalita.rawat" };
const QUIET = { info() {}, warn() {}, error() {}, debug() {} };
const MS_HOUR = 3_600_000;

const idemOf = (scope, parts) => ({ key: randomUUID(), scope, requestHash: fingerprint(scope, parts) });
const ctxOf = (a) => ({ userId: a.userId, sessionId: null, requestId: null });

/** The login as the facilities services take it: its session-like auth and the caller (permissions, live hospital-wide roles). */
async function actorOf(prisma, username, at) {
  const user = await prisma.user.findUnique({ where: { username }, select: { id: true, staffId: true } });
  if (!user || !user.staffId) return null;
  const permissions = buildPermissions(await loadGrantsInEffect(prisma, { userId: user.id, staffId: user.staffId }, at));
  const auth = { userId: user.id, staffId: user.staffId, permissions };
  return { userId: user.id, staffId: user.staffId, ctx: ctxOf(auth), caller: await loadCaller(prisma, { auth }) };
}

// ---- The assets. unit = the unit code; case = the case the asset is made for; pm / calibration: whether one is recorded (done on a day inside the 30-day window); contract: [kind, vendor, from, to] as days from today.
const BIO = "BIOMEDICAL";
const FAC = "FACILITY";
const ASSETS = Object.freeze([
  { kind: BIO, name: "Ventilator, ICU bed 1", category: "VENTILATOR", make: "Drager", model: "Evita V300", serial: "DV-300-1001", criticality: "LIFE_SUPPORT", unit: "ICU", place: "ICU, bed 1", commissioned: -900, pmEvery: 6, calEvery: 12, pm: true, calibration: true, contract: ["AMC", "Drager Medical India service centre", -165, 200] },
  { kind: BIO, name: "Ventilator, ICU bed 2", category: "VENTILATOR", make: "Drager", model: "Evita V300", serial: "DV-300-1002", criticality: "LIFE_SUPPORT", unit: "ICU", place: "ICU, bed 2", commissioned: -900, pmEvery: 6, calEvery: 12, pm: true, calibration: true, contract: ["AMC", "Drager Medical India service centre", -165, 200], breakdown: "BM-C" },
  { kind: BIO, name: "Patient monitor, ICU bed 1", category: "PATIENT_MONITOR", make: "Philips", model: "MX450", serial: "PH-MX450-2201", criticality: "HIGH", unit: "ICU", place: "ICU, bed 1", commissioned: -700, pmEvery: 6, pm: true, contract: ["AMC", "Philips Healthcare service desk", -100, 260], breakdown: "BM-D" },
  { kind: BIO, name: "Patient monitor, ICU bed 3", category: "PATIENT_MONITOR", make: "Philips", model: "MX450", serial: "PH-MX450-2203", criticality: "HIGH", unit: "ICU", place: "ICU, bed 3", commissioned: -700, pmEvery: 6, pm: false, contract: ["AMC", "Philips Healthcare service desk", -100, 260], case: "BM-A" },
  { kind: BIO, name: "Defibrillator, resuscitation bay", category: "DEFIBRILLATOR", make: "Zoll", model: "R Series", serial: "ZL-R-3301", criticality: "LIFE_SUPPORT", unit: "ED", place: "Emergency, resuscitation bay", commissionedMonthsAgo: 12, commissionedPlusDays: 9, pmEvery: 3, calEvery: 12, pm: true, calibration: false, contract: ["CMC", "Zoll Medical service desk", -150, 215], case: "BM-B" },
  { kind: BIO, name: "Infusion pump, medical ward bay 2, pump 1", category: "INFUSION_PUMP", make: "B Braun", model: "Infusomat Space", serial: "BB-IS-4401", criticality: "NORMAL", unit: "WARD-MED", place: "Medical ward, bay 2", commissioned: -500, pmEvery: 12, pm: true },
  { kind: BIO, name: "Infusion pump, medical ward bay 2, pump 2", category: "INFUSION_PUMP", make: "B Braun", model: "Infusomat Space", serial: "BB-IS-4402", criticality: "NORMAL", unit: "WARD-MED", place: "Medical ward, bay 2", commissioned: -500, pmEvery: 12, pm: true },
  { kind: BIO, name: "Biochemistry analyser", category: "LAB_ANALYSER", make: "Roche", model: "Cobas c311", serial: "RC-C311-5501", criticality: "HIGH", unit: "LAB", place: "Laboratory, biochemistry bench", commissioned: -1100, pmEvery: 3, calEvery: 6, pm: true, calibration: true, contract: ["CMC", "Roche Diagnostics service desk", -325, 40], case: "BM-E" },
  { kind: BIO, name: "X-ray machine, room 1", category: "X_RAY", make: "Siemens", model: "Multix Fusion", serial: "SM-MF-6601", criticality: "HIGH", unit: "RADIOLOGY", place: "Radiology, X-ray room 1", commissioned: -1200, pmEvery: 6, pm: true, contract: ["AMC", "Siemens Healthineers service desk", -165, 200], machine: "XR-1", case: "BM-F" },
  { kind: BIO, name: "Ultrasound scanner 1", category: "ULTRASOUND", make: "GE Healthcare", model: "Logiq P9", serial: "GE-LP9-6602", criticality: "HIGH", unit: "RADIOLOGY", place: "Radiology, ultrasound room", commissioned: -800, pmEvery: 6, pm: true, contract: ["AMC", "GE Healthcare service desk", -165, 200], machine: "USG-1", case: "BM-F" },
  { kind: BIO, name: "CT scanner", category: "CT", make: "Siemens", model: "Somatom go.Top", serial: "SM-SGT-6603", criticality: "HIGH", unit: "RADIOLOGY", place: "Radiology, CT room", commissioned: -1000, pmEvery: 6, pm: true, contract: ["CMC", "Siemens Healthineers service desk", -165, 200], machine: "CT-1", case: "BM-F" },
  { kind: BIO, name: "MRI scanner 1.5 T", category: "OTHER", make: "Philips", model: "Ingenia 1.5T", serial: "PH-IN15-6604", criticality: "HIGH", unit: "RADIOLOGY", place: "Radiology, MRI suite", commissioned: -1000, pmEvery: 6, pm: true, contract: ["CMC", "Philips Healthcare service desk", -165, 200], machine: "MRI-1", case: "BM-F" },
  { kind: FAC, name: "Air conditioner, medical ward bay 1", category: "AIR_CONDITIONER", make: "Daikin", model: "FTKM60", serial: "DK-FTKM-7701", criticality: "NORMAL", unit: "WARD-MED", place: "Medical ward, bay 1", commissioned: -600, pmEvery: 6, pm: true, contract: ["WARRANTY", "Daikin service desk", -600, 130] },
  { kind: FAC, name: "Generator, 250 kVA", category: "GENERATOR", make: "Kirloskar", model: "KG1-250", serial: "KL-250-7702", criticality: "HIGH", unit: "MAINT-OFFICE", place: "Generator room, rear of the building", commissioned: -1500, pmEvery: 3, pm: true, contract: ["AMC", "Kirloskar service desk", -165, 200] },
  { kind: FAC, name: "Passenger lift, main block", category: "LIFT", make: "Otis", model: "Gen2", serial: "OT-G2-7703", criticality: "HIGH", unit: "MAINT-OFFICE", place: "Main block, lift lobby", commissioned: -1800, pmEvery: 6, pm: true, contract: ["AMC", "Otis Elevator service desk", -165, 200] },
]);

// ---- The requests: key, raiser, unit, place, category, priority, description, asset (by serial), the state to drive it to.
const REQUESTS = Object.freeze([
  { key: "MR-A", by: "icuNurse", unit: "ICU", place: "ICU, bed 4, wall sockets", category: "ELECTRICAL", priority: "CRITICAL", description: "No power at the bed 4 wall sockets in the ICU; the monitor is running on its battery", to: "NEW" },
  { key: "MR-B", by: "wardNurse", unit: "WARD-MED", place: "Medical ward, bed 5", category: "ELECTRICAL", priority: "NORMAL", description: "The call bell at bed 5 does not ring at the nurses' station", assignPriority: "HIGH", to: "IN_PROGRESS" },
  { key: "MR-C", by: "wardNurse", unit: "WARD-ORTHO", place: "Orthopaedic ward, dressing room", category: "PLUMBING", priority: "NORMAL", description: "The tap in the dressing room leaks all day and the floor stays wet", actionTaken: "Replaced the washer and the cartridge and tested the tap", to: "DONE" },
  { key: "MR-D", by: "icuNurse", unit: "HDU", place: "HDU, bed 2", category: "ELECTRICAL", priority: "NORMAL", description: "The light over bed 2 in the HDU flickers and goes off by itself", actionTaken: "Changed the choke and the tube light and ran it for an hour", to: "CLOSED" },
  { key: "MR-E1", by: "wardNurse", unit: "WARD-MED", place: "Medical ward, bay 1", category: "AIR_CONDITIONING", priority: "NORMAL", description: "The air conditioner in bay 1 is running but not cooling", asset: "DK-FTKM-7701", actionTaken: "Cleaned the filters and refilled the gas, cooling restored", to: "CLOSED" },
  { key: "MR-E2", by: "wardNurse", unit: "WARD-MED", place: "Medical ward, bay 1", category: "AIR_CONDITIONING", priority: "NORMAL", description: "The air conditioner in bay 1 drips water onto the floor near bed 2", asset: "DK-FTKM-7701", to: "ASSIGNED" },
  { key: "MR-E", by: "wardNurse", unit: "WARD-MED", place: "Medical ward, bay 1", category: "AIR_CONDITIONING", priority: "NORMAL", description: "The air conditioner in bay 1 makes a loud rattling noise again", asset: "DK-FTKM-7701", to: "NEW" },
  { key: "MR-F", by: "wardNurse", unit: "WARD-ORTHO", place: "Orthopaedic ward, plaster room", category: "CARPENTRY", priority: "NORMAL", description: "The door of the plaster room does not close properly", actionTaken: "Tightened the hinges and planed the edge of the door", notFixedReason: "The door still catches on the frame and stays open", to: "REOPENED" },
]);
const RANK = { NEW: 0, ASSIGNED: 1, IN_PROGRESS: 2, DONE: 3, CLOSED: 4 };
const CASE_OF = { "MR-E": "MR-E" }; // MR-E1 and MR-E2 are part of the same case

/** Seeds the cases. Returns { skipped: true, reason } or { cases: { "MR-A": "created" | "kept" | "skipped: why", ... }, assets: { created, kept } }. */
export async function seedDemoFacilities(prisma, { now = () => new Date(), env = {} } = {}) {
  const at = now();
  const today = hospitalDate(at);
  const people = {};
  for (const [role, username] of Object.entries(PEOPLE)) {
    people[role] = await actorOf(prisma, username, at);
    if (people[role] === null) return { skipped: true, reason: `NO_LOGIN_${role.toUpperCase()}` };
  }
  const owner = Boolean(env?.MIGRATION_DATABASE_URL);
  const units = new Map((await prisma.$queryRaw`SELECT code, id::text AS id FROM unit`).map((u) => [u.code, u.id]));
  const made = new Set();
  const skipped = new Map();
  const skip = (key, reason) => {
    if (!skipped.has(key)) skipped.set(key, reason);
  };
  const owners = { BIOMEDICAL: people.engineer, FACILITY: people.manager };
  const workers = { BIOMEDICAL: people.engineer, FACILITY: people.technician };
  const assetIds = new Map(); // serial -> id
  let assetsCreated = 0;
  let assetsKept = 0;

  // ---- The assets, their contracts, PM, calibrations and the radiology links.
  for (const spec of ASSETS) {
    const who = owners[spec.kind];
    const row = async () => (await prisma.$queryRaw`SELECT id::text AS id, status::text AS status FROM fac_asset WHERE make = ${spec.make} AND serial_number = ${spec.serial}`)[0] ?? null;
    let asset = await row();
    if (!units.has(spec.unit)) {
      if (spec.case ?? spec.breakdown) skip(spec.case ?? spec.breakdown, `NO_UNIT_${spec.unit}`);
      continue;
    }
    if (!asset) {
      const commissionedOn = spec.commissioned !== undefined ? addDays(today, spec.commissioned) : addDays(addMonths(today, -spec.commissionedMonthsAgo), spec.commissionedPlusDays);
      const body = createAssetRequest.parse({
        kind: spec.kind, name: spec.name, category: spec.category, make: spec.make, model: spec.model, serialNumber: spec.serial, criticality: spec.criticality, commissionedOn,
        pmEveryMonths: spec.pmEvery ?? null, calibrationEveryMonths: spec.calEvery ?? null, unitId: units.get(spec.unit), place: spec.place,
      });
      const out = await createAsset({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(ASSET_SCOPE, body), body, now });
      asset = { id: out.asset.id, status: out.asset.status };
      assetsCreated += 1;
      if (spec.case && !spec.machine) made.add(spec.case);
    } else {
      assetsKept += 1;
    }
    assetIds.set(spec.serial, asset.id);
    const count = async (table) => (await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${table} WHERE asset_id = $1::uuid`, asset.id))[0].n;
    if (asset.status === "RETIRED") continue; // somebody condemned it: nothing more is recorded on it

    if (spec.contract && (await count("fac_asset_contract")) === 0) {
      const [kind, vendorName, from, to] = spec.contract;
      const body = createContractRequest.parse({ kind, vendorName, startsOn: addDays(today, from), endsOn: addDays(today, to) });
      await createContract({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(CONTRACT_SCOPE, { assetId: asset.id, ...body }), assetId: asset.id, body, now });
      if (spec.case === "BM-E") made.add("BM-E");
    }
    const doer = workers[spec.kind];
    if (spec.pm && (await count("fac_pm_record")) === 0) {
      const body = recordPmRequest.parse({ doneOn: addDays(today, -5), doneByKind: "INTERNAL", doneByStaffId: doer.staffId, notes: "Checklist done: cleaned, checked the alarms and the safety tests, all within limits", result: "OK" });
      await recordPm({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(PM_SCOPE, { assetId: asset.id, ...body }), assetId: asset.id, body, now });
    }
    if (spec.calibration && (await count("fac_calibration")) === 0) {
      const body = recordCalibrationRequest.parse({ doneOn: addDays(today, -12), agency: "Accredited calibration laboratory, Dehradun", certificateNo: `CAL-${spec.serial}`, result: "PASS" });
      await recordCalibration({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(CALIBRATION_SCOPE, { assetId: asset.id, ...body }), assetId: asset.id, body, now });
    }

    // BM-F: the radiology machine's asset, linked (never put out of service here).
    if (spec.machine) {
      const [machine] = await prisma.$queryRaw`SELECT id::text AS id, asset_id::text AS "assetId" FROM rad_machine WHERE code = ${spec.machine}`;
      const [linked] = await prisma.$queryRaw`SELECT id::text AS id FROM rad_machine WHERE asset_id = ${asset.id}::uuid`;
      if (linked) continue;
      if (!machine) skip("BM-F", `NO_MACHINE_${spec.machine}`);
      else if (machine.assetId !== null) skip("BM-F", `MACHINE_${spec.machine}_LINKED_TO_ANOTHER_ASSET`);
      else {
        await linkMachine({ prisma, ctx: who.ctx, caller: who.caller, id: asset.id, body: { machineId: machine.id }, now });
        made.add("BM-F");
      }
    }

    // BM-C and BM-D: breakdowns, through the service (the asset's status and the machine's flag move with it).
    if (spec.breakdown && (await count("fac_breakdown")) === 0) {
      if (spec.breakdown === "BM-C") {
        const body = logBreakdownRequest.parse({ startedAt: new Date(at.getTime() - 3 * MS_HOUR).toISOString(), description: "The ventilator alarms low inspiratory pressure and will not hold the set PEEP; moved to the spare" });
        await logBreakdown({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(BREAKDOWN_SCOPE, { assetId: asset.id, ...body }), assetId: asset.id, body, now });
      } else {
        const started = logBreakdownRequest.parse({ startedAt: new Date(at.getTime() - 20 * MS_HOUR).toISOString(), description: "The monitor screen goes blank every few minutes and the alarm tones stop" });
        const out = await logBreakdown({ prisma, ctx: who.ctx, caller: who.caller, idem: idemOf(BREAKDOWN_SCOPE, { assetId: asset.id, ...started }), assetId: asset.id, body: started, now });
        const back = backInServiceRequest.parse({ repairedAt: new Date(at.getTime() - 8 * MS_HOUR).toISOString(), actionTaken: "Replaced the display cable and the power board, tested for two hours", doneByKind: "INTERNAL", doneByStaffId: doer.staffId });
        await backInService({ prisma, ctx: who.ctx, caller: who.caller, id: out.breakdown.id, body: back, now });
      }
      made.add(spec.breakdown);
    }
  }
  // The cases that are an asset's whole making are "created" only the run that made the asset; a case whose asset cannot be made says why.
  for (const spec of ASSETS) if (spec.case && !spec.machine && !assetIds.has(spec.serial) && !skipped.has(spec.case)) skip(spec.case, "NO_ASSET");

  // ---- The requests.
  const requestOf = async (description) => (await prisma.$queryRaw`SELECT id::text AS id, state::text AS state, reopen_count AS "reopenCount", raised_at AS "raisedAt" FROM fac_request WHERE description = ${description}`)[0] ?? null;
  const ownerClient = async (fn) => {
    const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
    await client.connect();
    try {
      await client.query("SELECT set_config('app.user_id', $1, false)", [SYSTEM_USER_ID]);
      await fn(client);
    } finally {
      await client.end();
    }
  };
  const plantRaisedAt = (id, instant) =>
    ownerClient(async (client) => {
      await client.query("ALTER TABLE fac_request DISABLE TRIGGER fac_request_guard");
      await client.query("ALTER TABLE fac_request_event DISABLE TRIGGER fac_request_event_guard");
      try {
        await client.query("UPDATE fac_request SET raised_at = $2::timestamptz WHERE id = $1::uuid", [id, instant]);
        await client.query("UPDATE fac_request_event SET at = $2::timestamptz WHERE request_id = $1::uuid AND kind = 'RAISED'", [id, instant]);
      } finally {
        await client.query("ALTER TABLE fac_request_event ENABLE TRIGGER fac_request_event_guard");
        await client.query("ALTER TABLE fac_request ENABLE TRIGGER fac_request_guard");
      }
    });

  for (const spec of REQUESTS) {
    const key = CASE_OF[spec.key] ?? spec.key;
    const raiser = people[spec.by];
    const act = (who, fn, extra) => fn({ prisma, ctx: who.ctx, caller: who.caller, now, ...extra });
    const assetId = spec.asset ? assetIds.get(spec.asset) : null;
    if (!units.has(spec.unit)) {
      skip(key, `NO_UNIT_${spec.unit}`);
      continue;
    }
    if (spec.asset && !assetId) {
      skip(key, "NO_ASSET");
      continue;
    }
    let request = await requestOf(spec.description);
    if (spec.key === "MR-A" && !request && !owner) {
      skip("MR-A", "NO_OWNER_CONNECTION"); // raised hours ago: only the owner can plant the past
      continue;
    }
    if (!request) {
      const body = raiseBody.parse({ unitId: units.get(spec.unit), place: spec.place, category: spec.category, assetId, description: spec.description, priority: spec.priority });
      const out = await act(raiser, raiseRequest, { idem: idemOf(REQUEST_SCOPE, body), body });
      request = { id: out.request.id, state: "NEW", reopenCount: 0, raisedAt: new Date(out.request.raisedAt) };
      made.add(key);
    }
    const id = request.id;
    if (spec.key === "MR-A") {
      // Raised five hours ago (planted once, while it is still recent), then judged by the job's own handler: it writes whatever escalations are due and nothing else.
      if (owner && request.raisedAt.getTime() > at.getTime() - 2 * MS_HOUR) {
        await plantRaisedAt(id, new Date(at.getTime() - 5 * MS_HOUR).toISOString());
        made.add("MR-A");
      }
      const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM fac_request_escalation WHERE request_id = ${id}::uuid`;
      if (n === 0 && request.state === "NEW") {
        await escalationsJob().handler({ date: today, logger: QUIET, prisma, now: () => now(), checkpoint: async () => {}, withTx: (fn) => withTx(prisma, { userId: SYSTEM_USER_ID }, fn, { timeoutMs: 60_000 }) });
        made.add("MR-A");
      }
      continue;
    }
    // Drive the request along its life, one real step at a time, stopping when it is already at or past where this case ends (or was cancelled).
    // A case that ends reopened is done once it has been reopened: it is not driven to Done again.
    const wantRank = spec.to === "REOPENED" ? (request.reopenCount >= 1 ? RANK.NEW : RANK.DONE) : RANK[spec.to];
    let state = request.state;
    const step = async (from, to, fn) => {
      if (state !== from || RANK[state] >= wantRank) return;
      await fn();
      state = to;
      made.add(key);
    };
    await step("NEW", "ASSIGNED", () => {
      const body = assignBody.parse({ assigneeId: people.technician.staffId, priority: spec.assignPriority ?? spec.priority, note: null });
      return act(people.manager, assignRequest, { id, body });
    });
    await step("ASSIGNED", "IN_PROGRESS", () => act(people.technician, startRequest, { id }));
    await step("IN_PROGRESS", "DONE", () => act(people.technician, workDoneRequest, { id, body: doneBody.parse({ actionTaken: spec.actionTaken, partsNote: null }) }));
    if (spec.to === "CLOSED" && state === "DONE") {
      await act(raiser, signOffRequest, { id, body: signOffBody.parse({ outcome: "FIXED", reason: null }) });
      made.add(key);
    }
    if (spec.to === "REOPENED" && state === "DONE" && request.reopenCount === 0) {
      await act(people.wardNurse, signOffRequest, { id, body: signOffBody.parse({ outcome: "NOT_FIXED", reason: spec.notFixedReason }) });
      made.add(key);
    }
  }

  const cases = {};
  for (const key of ["MR-A", "MR-B", "MR-C", "MR-D", "MR-E", "MR-F", "BM-A", "BM-B", "BM-C", "BM-D", "BM-E", "BM-F"]) {
    cases[key] = skipped.has(key) ? `skipped: ${skipped.get(key)}` : made.has(key) ? "created" : "kept";
  }
  return { skipped: false, cases, assets: { created: assetsCreated, kept: assetsKept } };
}
