// Who may read and write the upkeep of an asset (PM, calibration, breakdowns): the same reach as the asset register (the facilities manager, the biomedical engineer and the medical
// superintendent read every asset; anyone else with facilities.asset.read, the radiology desk, reads only the assets that are a radiology machine; out of reach is 404) and the KIND
// rule for writing (facilities.maintenance.record, and the caller's live hospital-wide role decides the kind: another kind is 403).
import { problems } from "#platform/http/problem.js";
import { mayActOnKind } from "../../internal/facilities-common.js";
import * as assets from "../assets/assets.service.js";

export const RECORD = "facilities.maintenance.record";

/** Whether the caller reads this asset (its row has been read). */
export async function mayRead(db, caller, assetId) {
  return caller.readsAllAssets || (await assets.isRadiologyMachine(db, assetId));
}

/** The asset the caller may read, or 404. */
export async function readableAsset(db, caller, id) {
  const row = await assets.assetById(db, id);
  if (!row || !(await mayRead(db, caller, id))) throw problems.notFound();
  return row;
}

/** The asset locked FOR UPDATE (first lock of every upkeep writer) that the caller may record upkeep on: 404 out of reach, 403 for the other kind. */
export async function lockRecordableAsset(tx, caller, id) {
  const row = await assets.lockAsset(tx, id);
  if (!row || !(await mayRead(tx, caller, id))) throw problems.notFound();
  if (!mayActOnKind(caller, RECORD, row.kind)) throw problems.forbidden();
  return row;
}
