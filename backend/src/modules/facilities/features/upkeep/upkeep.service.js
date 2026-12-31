// Preventive maintenance and calibration, the due lists and the contracts ending (spec E4). Recording takes the asset row FOR UPDATE first (the same lock a retire and a breakdown take), so a PM
// or calibration never lands on an asset that is being retired. A calibration FAIL opens a breakdown in the same transaction through the breakdowns core (reason "Failed calibration").
// Done-on dates are hospital dates against the app clock (not in the future, up to 30 days back: shared maintenanceDoneOnProblem; the database guards say the same against hospital_today()).
import {
  calibrationValidUntilFor,
  contractIsCurrent,
  dueState,
  FAILED_CALIBRATION_REASON,
  maintenanceDoneOnProblem,
} from "@his/shared/facilities-rules";
import { daysBetween } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { lockTimeout, todayOf } from "../../internal/facilities-common.js";
import * as assets from "../assets/assets.service.js";
import * as breakdowns from "../breakdowns/breakdowns.service.js";
import { lockRecordableAsset } from "./upkeep-access.js";
import * as repo from "./upkeep.repo.js";

export const PM_SCOPE = "facilities.pm";
export const CALIBRATION_SCOPE = "facilities.calibration";
export const DUE_PAGE = 30;
export const HISTORY_LIMIT = 25;

const validation = (field, message) => problems.validation([{ field, message }]);
const timeProblem = (reason) => new HttpProblem(422, PROBLEM.FACILITY_TIME_NOT_ALLOWED, "That date is not allowed", { reason });
const refuseRetired = (row) => {
  if (row.status === "RETIRED") throw new HttpProblem(409, PROBLEM.ASSET_RETIRED, "This asset is retired");
};

const encode = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
function decode(cursor, keys) {
  if (cursor === undefined) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (keys.every((k) => typeof c[k] === "string" && c[k].length > 0 && c[k].length <= 64)) return c;
  } catch {
    // falls through to the refusal
  }
  throw validation("cursor", "Not a valid page");
}

const assetAnswer = async (tx, caller, id, now) => assets.assetDetailOf(tx, { caller, row: await assets.assetById(tx, id), now });

// ---- The pages of the asset (registered in the asset register's hooks by upkeep.hooks.js)
const pmView = (r) => ({ id: r.id, doneOn: r.doneOn, doneByKind: r.doneByKind, doneBy: r.doneBy, notes: r.notes, result: r.result, recordedAt: r.recordedAt.toISOString() });
const calibrationView = (r) => ({ id: r.id, doneOn: r.doneOn, agency: r.agency, certificateNo: r.certificateNo, result: r.result, validUntil: r.validUntil, recordedAt: r.recordedAt.toISOString() });
export { calibrationView, pmView };

/** The internal "done by" must be one of our staff who is at work. */
async function checkDoneBy(tx, body) {
  if (body.doneByKind === "INTERNAL" && !(await repo.activeStaff(tx, body.doneByStaffId))) throw validation("doneByStaffId", "Choose one of our staff who is at work");
}

// ---- Writes
/** POST /facilities/assets/:id/pm: { replayed, status, pm, asset }. 422 facility_time_not_allowed { reason }; 409 asset_retired. */
export async function recordPm({ prisma, ctx, caller, idem, assetId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const asset = await lockRecordableAsset(tx, caller, assetId);
      refuseRetired(asset);
      const problem = maintenanceDoneOnProblem(body.doneOn, todayOf(now));
      if (problem) throw timeProblem(problem);
      await checkDoneBy(tx, body);
      const id = await repo.insertPm(tx, { assetId, ...body });
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, pm: pmView(await repo.pmById(tx, out.resourceId)), asset: await assetAnswer(tx, caller, assetId, now) };
  });
}

/**
 * POST /facilities/assets/:id/calibrations: { replayed, status, calibration, breakdown, asset }. A PASS is valid until done on + the asset's interval; a FAIL has no valid-until date and opens a
 * breakdown "Failed calibration" in the same transaction (when the asset already has an open one, that one is answered and no second is opened: FA8).
 */
export async function recordCalibration({ prisma, ctx, caller, idem, assetId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      const asset = await lockRecordableAsset(tx, caller, assetId);
      refuseRetired(asset);
      const problem = maintenanceDoneOnProblem(body.doneOn, todayOf(now));
      if (problem) throw timeProblem(problem);
      const validUntil = calibrationValidUntilFor(body.doneOn, asset.calibrationEveryMonths, body.result);
      const id = await repo.insertCalibration(tx, { assetId, ...body, validUntil });
      if (body.result === "FAIL" && asset.status === "IN_SERVICE") {
        await breakdowns.openBreakdownIn(tx, { caller, asset, startedAt: undefined, description: FAILED_CALIBRATION_REASON, calibrationId: id, now });
      }
      return { status: 201, resourceId: id };
    });
    const calibration = await repo.calibrationById(tx, out.resourceId);
    // On a replay the breakdown is the one the failed calibration opened (or the asset's open one).
    const opened = calibration.result === "FAIL" ? await breakdowns.openBreakdownOfAsset(tx, assetId) : null;
    const breakdown = opened ? breakdowns.breakdownView(opened, caller, now) : null;
    return { replayed: out.replayed, status: out.status, calibration: calibrationView(calibration), breakdown, asset: await assetAnswer(tx, caller, assetId, now) };
  });
}

// ---- The due list and the contracts ending
/** POST /facilities/upkeep/due/search: { rows, nextCursor }. */
export async function searchDue({ prisma, caller, body, now }) {
  const today = todayOf(now);
  const cursor = decode(body.cursor, ["d", "c", "k"]);
  const rows = await repo.dueRows(prisma, { flag: body.flag, today, kind: body.kind, unitId: body.unitId, category: body.category, readsAll: caller.readsAllAssets, cursor, limit: DUE_PAGE + 1 });
  const page = rows.slice(0, DUE_PAGE);
  const summaries = await assets.assetSummariesOf(prisma, await assets.assetsByIds(prisma, [...new Set(page.map((r) => r.assetId))]), today);
  const byId = new Map(summaries.map((s) => [s.id, s]));
  const out = page.map((r) => {
    const state = dueState(r.dueOn, today);
    return {
      asset: byId.get(r.assetId),
      dueKind: r.dueKind,
      dueOn: r.dueOn,
      daysLeft: daysBetween(today, r.dueOn),
      flag: `${r.dueKind}_${state === "OVERDUE" ? "OVERDUE" : "DUE_SOON"}`,
      lastDoneOn: r.lastDoneOn,
      everyMonths: r.everyMonths,
    };
  });
  const last = page.at(-1);
  return { rows: out, nextCursor: rows.length > DUE_PAGE ? encode({ d: last.dueOn, c: last.code, k: last.dueKind }) : null };
}

/** POST /facilities/contracts/ending/search: { rows, nextCursor } (60 days ahead and, unless includeEnded is false, ended in the last 30). */
export async function searchEnding({ prisma, caller, body, now }) {
  const today = todayOf(now);
  const cursor = decode(body.cursor, ["d", "c", "i"]);
  const rows = await repo.endingRows(prisma, { today, includeEnded: body.includeEnded, kind: body.kind, unitId: body.unitId, readsAll: caller.readsAllAssets, cursor, limit: DUE_PAGE + 1 });
  const page = rows.slice(0, DUE_PAGE);
  const out = page.map((r) => ({
    contract: {
      id: r.id,
      kind: r.kind,
      vendor: { id: r.vendorId, name: r.vendorName },
      contractNumber: r.contractNumber,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      notes: r.notes,
      current: contractIsCurrent(r, today),
      version: r.version,
    },
    asset: { id: r.assetId, code: r.assetCode, name: r.assetName, kind: r.assetKind, category: r.assetCategory, status: r.assetStatus, unit: { id: r.unitId, name: r.unitName } },
    daysLeft: daysBetween(today, r.endsOn),
  }));
  const last = page.at(-1);
  return { rows: out, nextCursor: rows.length > DUE_PAGE ? encode({ d: last.endsOn, c: last.assetCode, i: last.id }) : null };
}

/** GET /facilities/upkeep/counts: { pmDue, calibrationDue, contractsEnding, openBreakdowns }. */
export async function counts({ prisma, caller, now }) {
  const today = todayOf(now);
  const [due, contractsEnding] = await Promise.all([repo.upkeepCounts(prisma, { today, readsAll: caller.readsAllAssets }), repo.endingCount(prisma, { today, readsAll: caller.readsAllAssets })]);
  return { ...due, contractsEnding };
}
