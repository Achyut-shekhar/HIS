// The asset register and service contracts (spec E3). Reach: the facilities manager, the biomedical engineer and the medical superintendent read every asset; anyone else holding
// facilities.asset.read (the radiology desk) reads only the assets that are a radiology machine; an asset out of reach is 404. Writing is per KIND (the facilities manager FACILITY, the
// biomedical engineer BIOMEDICAL): another kind is 403. Lock order: Idempotency-Key, the asset row FOR UPDATE, a contract row, radiology's machine row FOR UPDATE, the counter last.
import {
  assetCategoryAllowed,
  assetFlags,
  ASSET_CODE_PREFIX,
  calibrationDueOn,
  contractIsCurrent,
  currentContract,
  nextPmDueOn,
} from "@his/shared/facilities-rules";
import { PROBLEM } from "@his/shared/problems";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { nextInSeries } from "#platform/numbering/series.js";
import { lockMachineForLinkIn, machineOfAssetIn, machineOptionsIn, setMachineAssetIn } from "#modules/radiology/index.js";
import { searchStoreVendors } from "#modules/pharmacy/index.js";
import { lockTimeout, mayActOnKind, todayOf } from "../../internal/facilities-common.js";
import { assetDetailExtras, upkeepDatesOf, upkeepFlagSql } from "./asset-hooks.js";
import * as repo from "./assets.repo.js";

// What the other features of this module (PM, calibration, breakdowns) read and lock of an asset, through this service (a feature never imports another's repository).
export { assetById, assetsByIds, isRadiologyMachine, lockAsset, openBreakdownId } from "./assets.repo.js";

export const ASSET_SCOPE = "facilities.asset";
export const CONTRACT_SCOPE = "facilities.contract";
export const ASSETS_PAGE = 30;
const MANAGE = "facilities.asset.manage";
const CONTRACT_FLAGS = new Set(["CONTRACT_ENDING", "NO_CONTRACT"]);

const validation = (field, message) => problems.validation([{ field, message }]);

// ---- Cursors (the last code of the page, as an opaque string)
const encodeCursor = (code) => Buffer.from(JSON.stringify({ c: code }), "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const { c } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof c === "string" && c.length > 0 && c.length <= 12) return c;
  } catch {
    // falls through to the refusal
  }
  throw validation("cursor", "Not a valid page");
}

// ---- Views
const unitRef = (r) => ({ id: r.unitId, name: r.unitName });
const contractView = (c, today) => ({
  id: c.id,
  kind: c.kind,
  vendor: { id: c.vendorId, name: c.vendorName },
  contractNumber: c.contractNumber,
  startsOn: c.startsOn,
  endsOn: c.endsOn,
  notes: c.notes,
  current: contractIsCurrent(c, today),
  version: c.version,
});

/** The due dates and flags of an asset from the rows (contracts) and the dates the PM and calibration parts supply. */
function upkeepOf(row, contracts, dates, today) {
  const pmDueOn = nextPmDueOn({ lastPmOn: dates?.lastPmOn ?? null, commissionedOn: row.commissionedOn, everyMonths: row.pmEveryMonths });
  const calDueOn = calibrationDueOn({ latestValidUntil: dates?.calibrationDueFrom ?? null, commissionedOn: row.commissionedOn, everyMonths: row.calibrationEveryMonths });
  const flags = assetFlags({ status: row.status, criticality: row.criticality, pmDueOn, calibrationDueOn: calDueOn, contracts }, today);
  return { pmDueOn, calibrationDueOn: calDueOn, flags };
}

const summaryOf = (row, upkeep) => ({
  id: row.id,
  code: row.code,
  kind: row.kind,
  name: row.name,
  category: row.category,
  make: row.make,
  model: row.model,
  serialNumber: row.serialNumber,
  unit: unitRef(row),
  place: row.place,
  criticality: row.criticality,
  status: row.status,
  pmDueOn: upkeep.pmDueOn,
  calibrationDueOn: upkeep.calibrationDueOn,
  flags: upkeep.flags,
});

/** The list rows of these asset rows on `today` (contracts and the PM and calibration dates read for them in two queries), in the order given. */
export async function assetSummariesOf(db, rows, today) {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const [contractRows, dates] = await Promise.all([repo.contractsOfAssets(db, ids), upkeepDatesOf(db, ids)]);
  return rows.map((r) => summaryOf(r, upkeepOf(r, contractRows.filter((c) => c.assetId === r.id), dates.get(r.id), today)));
}

/** What the buttons of the asset page read (the PM, calibration and breakdown parts may override their keys through asset-hooks). */
export function assetYouCan(caller, row) {
  const manage = mayActOnKind(caller, MANAGE, row.kind);
  const record = mayActOnKind(caller, "facilities.maintenance.record", row.kind);
  const live = row.status !== "RETIRED";
  return {
    edit: manage && live,
    retire: manage && row.status === "IN_SERVICE",
    manageContracts: manage && live,
    linkMachine: manage && live && row.kind === "BIOMEDICAL",
    recordPm: record && live,
    recordCalibration: record && live,
    logBreakdown: record && row.status === "IN_SERVICE",
    backInService: record && row.status === "OUT_OF_SERVICE",
  };
}

/** The full asset page answer. */
export async function assetDetailOf(db, { caller, row, now }) {
  const today = todayOf(now);
  const [contractRows, machine, dates] = await Promise.all([repo.contractsOfAssets(db, [row.id]), machineOfAssetIn(db, row.id), upkeepDatesOf(db, [row.id])]);
  const parts = await assetDetailExtras(db, { row, today, now, caller });
  const own = dates.get(row.id) ?? {};
  let detail = {
    lastPmOn: own.lastPmOn ?? null,
    calibrationValidUntil: own.latestValidUntil ?? null,
    pmHistory: [],
    calibrations: [],
    openBreakdown: null,
    breakdowns: [],
    requests: [],
    requestsLast30Days: 0,
  };
  let youCan = assetYouCan(caller, row);
  for (const part of parts) {
    const { youCan: extraCan, ...rest } = part;
    detail = { ...detail, ...rest };
    if (extraCan) youCan = { ...youCan, ...extraCan };
  }
  const contracts = contractRows.map((c) => contractView(c, today));
  const upkeep = upkeepOf(row, contractRows, { lastPmOn: detail.lastPmOn, calibrationDueFrom: own.calibrationDueFrom }, today);
  const current = currentContract(contractRows, today);
  return {
    ...summaryOf(row, upkeep),
    version: row.version,
    commissionedOn: row.commissionedOn,
    pmEveryMonths: row.pmEveryMonths,
    calibrationEveryMonths: row.calibrationEveryMonths,
    ...detail,
    retired: row.status === "RETIRED" ? { on: row.retiredOn, reason: row.retiredReason } : null,
    currentContract: current ? contracts.find((c) => c.id === current.id) : null,
    contracts,
    radiologyMachine: machine ? { id: machine.id, code: machine.code, name: machine.name, modality: machine.modality } : null,
    youCan,
  };
}

/** The asset the caller may read, or 404. */
async function readableAsset(db, caller, id) {
  const row = await repo.assetById(db, id);
  if (!row) throw problems.notFound();
  if (!caller.readsAllAssets && !(await repo.isRadiologyMachine(db, id))) throw problems.notFound();
  return row;
}

/** The locked asset the caller may write: 404 out of reach, 403 for another kind. */
async function writableAsset(tx, caller, id) {
  const row = await repo.lockAsset(tx, id);
  if (!row) throw problems.notFound();
  if (!caller.readsAllAssets && !(await repo.isRadiologyMachine(tx, id))) throw problems.notFound();
  if (!mayActOnKind(caller, MANAGE, row.kind)) throw problems.forbidden();
  return row;
}
const refuseRetired = (row) => {
  if (row.status === "RETIRED") throw new HttpProblem(409, PROBLEM.ASSET_RETIRED, "This asset is retired");
};

// ---- Reads
/** GET /facilities/assets/:id */
export async function getAsset({ prisma, caller, id, now }) {
  const row = await readableAsset(prisma, caller, id);
  return { asset: await assetDetailOf(prisma, { caller, row, now }) };
}

/** POST /facilities/assets/search */
export async function searchAssets({ prisma, caller, body, now }) {
  const today = todayOf(now);
  const after = decodeCursor(body.cursor);
  const flagSql = body.flag ? (CONTRACT_FLAGS.has(body.flag) ? repo.contractFlagSql(body.flag, today) : upkeepFlagSql(body.flag, today)) : null;
  const rows = await repo.searchAssets(prisma, {
    q: body.q ?? null,
    kind: body.kind,
    unitId: body.unitId,
    category: body.category,
    status: body.status,
    criticality: body.criticality,
    flagSql,
    readsAll: caller.readsAllAssets,
    afterCode: after,
    limit: ASSETS_PAGE + 1,
  });
  const page = rows.slice(0, ASSETS_PAGE);
  const ids = page.map((r) => r.id);
  const [contractRows, dates] = await Promise.all([repo.contractsOfAssets(prisma, ids), upkeepDatesOf(prisma, ids)]);
  const assets = page.map((r) => summaryOf(r, upkeepOf(r, contractRows.filter((c) => c.assetId === r.id), dates.get(r.id), today)));
  return { assets, nextCursor: rows.length > ASSETS_PAGE ? encodeCursor(page.at(-1).code) : null };
}

// ---- Writes
/** POST /facilities/assets: { replayed, status, asset }. 403 for another kind; 404 unknown unit; 409 serial_number_in_use. */
export async function createAsset({ prisma, ctx, caller, idem, body, now }) {
  if (!mayActOnKind(caller, MANAGE, body.kind)) throw problems.forbidden();
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      if (!(await repo.unitIsActive(tx, body.unitId))) throw problems.notFound();
      let id;
      try {
        // The code is part of the row, so the counter comes first; it is still the last lock taken. A failed insert rolls the counter back with the transaction (no gap).
        const n = await nextInSeries(tx, { series: `facilities.asset_${body.kind === "BIOMEDICAL" ? "bme" : "fac"}`, period: "all" });
        const code = `${ASSET_CODE_PREFIX[body.kind]}-${String(n).padStart(5, "0")}`;
        id = await repo.insertAsset(tx, { ...body, code });
      } catch (e) {
        if (pgCode(e) === "23505") throw new HttpProblem(409, PROBLEM.SERIAL_NUMBER_IN_USE, "This make already has an asset with this serial number");
        throw e;
      }
      return { status: 201, resourceId: id };
    });
    const row = await repo.assetById(tx, out.resourceId);
    return { replayed: out.replayed, status: out.status, asset: await assetDetailOf(tx, { caller, row, now }) };
  });
}

/** PATCH /facilities/assets/:id: { asset }. 404; 403; 409 conflict (stale version), asset_retired, serial_number_in_use; 404 unknown unit; 422 a category of the other kind. */
export async function updateAsset({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await writableAsset(tx, caller, id);
    refuseRetired(row);
    if (row.version !== body.version) throw problems.conflict();
    const next = {
      id,
      version: row.version,
      name: body.name ?? row.name,
      category: body.category ?? row.category,
      make: body.make ?? row.make,
      model: body.model !== undefined ? body.model : row.model,
      serialNumber: body.serialNumber !== undefined ? body.serialNumber : row.serialNumber,
      criticality: body.criticality ?? row.criticality,
      commissionedOn: body.commissionedOn ?? row.commissionedOn,
      pmEveryMonths: body.pmEveryMonths !== undefined ? body.pmEveryMonths : row.pmEveryMonths,
      calibrationEveryMonths: body.calibrationEveryMonths !== undefined ? body.calibrationEveryMonths : row.calibrationEveryMonths,
      unitId: body.unitId ?? row.unitId,
      place: body.place ?? row.place,
    };
    if (!assetCategoryAllowed(row.kind, next.category)) throw validation("category", "This category does not belong to this kind of asset");
    const moved = next.unitId !== row.unitId || next.place !== row.place;
    if (next.unitId !== row.unitId && !(await repo.unitIsActive(tx, next.unitId))) throw problems.notFound();
    try {
      if ((await repo.updateAsset(tx, next)) !== 1) throw problems.conflict();
    } catch (e) {
      if (pgCode(e) === "23505") throw new HttpProblem(409, PROBLEM.SERIAL_NUMBER_IN_USE, "This make already has an asset with this serial number");
      throw e;
    }
    if (moved) await repo.insertMove(tx, { assetId: id, fromUnitId: row.unitId, toUnitId: next.unitId, fromPlace: row.place, toPlace: next.place, reason: body.reason });
    return { asset: await assetDetailOf(tx, { caller, row: await repo.assetById(tx, id), now }) };
  });
}

/** POST /facilities/assets/:id/retire: { asset }. 409 asset_retired, breakdown_open { breakdownId }, conflict. A linked radiology machine is unlinked in the same transaction. */
export async function retireAsset({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await writableAsset(tx, caller, id);
    refuseRetired(row);
    if (row.status === "OUT_OF_SERVICE") {
      const breakdownId = await repo.openBreakdownId(tx, id);
      throw new HttpProblem(409, PROBLEM.BREAKDOWN_OPEN, "Bring the asset back into service before retiring it", { breakdownId });
    }
    if (row.version !== body.version) throw problems.conflict();
    const machine = await machineOfAssetIn(tx, id);
    if (machine && (await lockMachineForLinkIn(tx, machine.id))) {
      if (!(await setMachineAssetIn(tx, { machineId: machine.id, assetId: null }))) throw new Error("retireAsset: the machine did not unlink");
    }
    if ((await repo.retireAsset(tx, { id, version: row.version, reason: body.reason })) !== 1) throw problems.conflict();
    return { asset: await assetDetailOf(tx, { caller, row: await repo.assetById(tx, id), now }) };
  });
}

/** GET /facilities/assets/:id/machine-options: { machines }. 422 asset_not_biomedical. */
export async function machineOptions({ prisma, caller, id }) {
  const row = await readableAsset(prisma, caller, id);
  if (!mayActOnKind(caller, MANAGE, row.kind)) throw problems.forbidden();
  if (row.kind !== "BIOMEDICAL") throw new HttpProblem(422, PROBLEM.ASSET_NOT_BIOMEDICAL, "Only biomedical equipment can be an imaging machine");
  const machines = await machineOptionsIn(prisma, { assetId: id });
  return { machines: machines.map((m) => ({ id: m.id, code: m.code, name: m.name, modality: m.modality, linkedAssetCode: m.linkedAssetCode })) };
}

/** PUT /facilities/assets/:id/radiology-machine: { asset }. 422 asset_not_biomedical; 404 unknown machine; 409 machine_linked (the machine is another asset's, or this asset already has one: unlink first). */
export async function linkMachine({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const row = await writableAsset(tx, caller, id);
    refuseRetired(row);
    if (row.kind !== "BIOMEDICAL") throw new HttpProblem(422, PROBLEM.ASSET_NOT_BIOMEDICAL, "Only biomedical equipment can be an imaging machine");
    const current = await machineOfAssetIn(tx, id);
    if (body.machineId === null) {
      if (current && (await lockMachineForLinkIn(tx, current.id))) await setMachineAssetIn(tx, { machineId: current.id, assetId: null });
    } else if (current?.id !== body.machineId) {
      if (current) throw new HttpProblem(409, PROBLEM.MACHINE_LINKED, "This asset is already linked to a machine: unlink it first");
      const machine = await lockMachineForLinkIn(tx, body.machineId);
      if (!machine) throw problems.notFound();
      if (machine.assetId !== null) throw new HttpProblem(409, PROBLEM.MACHINE_LINKED, "This machine is already linked to another asset");
      // An asset that is out of service when it is linked makes its machine out of service from the breakdown's start (the deferred check in the database says they agree).
      const outOfServiceSince = row.status === "OUT_OF_SERVICE" ? await repo.openBreakdownStart(tx, id) : null;
      if (!(await setMachineAssetIn(tx, { machineId: machine.id, assetId: id, outOfServiceSince }))) throw new HttpProblem(409, PROBLEM.MACHINE_LINKED, "This machine is already linked to another asset");
    }
    return { asset: await assetDetailOf(tx, { caller, row: await repo.assetById(tx, id), now }) };
  });
}

// ---- Contracts
/** POST /facilities/assets/:id/contracts: { replayed, status, contract }. */
export async function createContract({ prisma, ctx, caller, idem, assetId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const row = await writableAsset(tx, caller, assetId);
      refuseRetired(row);
      if (body.vendorId !== null && !(await repo.vendorExists(tx, body.vendorId))) throw problems.notFound();
      const id = await repo.insertContract(tx, { assetId, ...body });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, contract: contractView(await repo.contractById(tx, out.resourceId), todayOf(now)) };
  });
}

/** PATCH /facilities/contracts/:id: { contract }. */
export async function updateContract({ prisma, ctx, caller, id, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const first = await repo.contractById(tx, id);
    if (!first) throw problems.notFound();
    const asset = await writableAsset(tx, caller, first.assetId); // the asset first, then the contract
    refuseRetired(asset);
    const row = await repo.lockContract(tx, id);
    if (row.version !== body.version) throw problems.conflict();
    const next = {
      id,
      version: row.version,
      kind: body.kind ?? row.kind,
      vendorId: body.vendorId !== undefined ? body.vendorId : row.vendorId,
      vendorName: body.vendorName !== undefined ? body.vendorName : row.vendorNameRaw,
      contractNumber: body.contractNumber !== undefined ? body.contractNumber : row.contractNumber,
      startsOn: body.startsOn ?? row.startsOn,
      endsOn: body.endsOn ?? row.endsOn,
      notes: body.notes !== undefined ? body.notes : row.notes,
    };
    if (next.vendorId === null && next.vendorName === null) throw validation("vendorName", "Choose the vendor or write its name");
    if (next.endsOn < next.startsOn) throw validation("endsOn", "The contract cannot end before it starts");
    if (next.vendorId !== null && next.vendorId !== row.vendorId && !(await repo.vendorExists(tx, next.vendorId))) throw problems.notFound();
    if ((await repo.updateContract(tx, next)) !== 1) throw problems.conflict();
    return { contract: contractView(await repo.contractById(tx, id), todayOf(now)) };
  });
}

/** POST /facilities/lookups/vendors: { vendors } through the stores module. */
export function vendorPicker({ prisma, body }) {
  return searchStoreVendors(prisma, { q: body.q });
}
