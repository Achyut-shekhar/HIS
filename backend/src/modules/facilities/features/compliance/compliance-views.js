// What the licence, duty, alert and calendar answers share: the people, units and assets as the contract shows them, the cursors, the owner check. No SQL here beyond the repo's.
import { PROBLEM } from "@his/shared/problems";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { iso } from "../../internal/facilities-common.js";
import * as repo from "./compliance.repo.js";

export const PAGE = 50;
export const staffRef = (id, fullName, employeeNo) => (id ? { id, fullName, employeeNo } : null);
export const ownerOf = (row) => staffRef(row.ownerId, row.ownerName, row.ownerNo);
export const unitOf = (row) => (row.unitId ? { id: row.unitId, name: row.unitName } : null);
export const assetOf = (row) =>
  row.assetId ? { id: row.assetId, code: row.assetCode, name: row.assetName, kind: row.assetKind, category: row.assetCategory, status: row.assetStatus } : null;
export const alertView = (a) => ({
  id: a.id,
  subjectKind: a.subjectKind,
  subjectId: a.subjectId,
  subjectName: a.subjectName,
  subjectType: a.subjectType,
  threshold: a.threshold,
  dueOn: a.dueOn,
  raisedOn: a.raisedOn,
  open: a.open === true,
  owner: staffRef(a.ownerId, a.ownerName, a.ownerNo),
});

// ---- Cursors: base64url of { k, id } (the sort key and the row id)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const encodeCursor = (k, id) => Buffer.from(JSON.stringify({ k, id }), "utf8").toString("base64url");
export function decodeCursor(cursor, keyOk = (k) => typeof k === "string" && k.length <= 300) {
  if (cursor === undefined) return null;
  try {
    const { k, id } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (keyOk(k) && typeof id === "string" && UUID.test(id)) return { k, id };
  } catch {
    // falls through to the refusal
  }
  throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
}
/** One page of an already sorted list ([{ key, id }] order by key then id): { rows, nextCursor }. */
export function pageOf(rows, cursor, keyOf = (r) => r.sortKey) {
  const after = cursor ? rows.filter((r) => keyOf(r) > cursor.k || (keyOf(r) === cursor.k && r.id > cursor.id)) : rows;
  const shown = after.slice(0, PAGE);
  return { rows: shown, nextCursor: after.length > PAGE ? encodeCursor(keyOf(shown.at(-1)), shown.at(-1).id) : null };
}
export function withoutSortKey(row) {
  const out = { ...row };
  delete out.sortKey;
  return out;
}
export const sortKeyOf = (name) => name.toLowerCase();

/** 404 unknown unit, asset or owner; 422 owner_not_allowed. Only the parts given are checked. */
export async function checkLinks(db, { unitId, assetId, ownerId }) {
  if (unitId && !(await repo.unitIsActive(db, unitId))) throw problems.notFound();
  if (assetId && !(await repo.assetIsLinkable(db, assetId))) throw problems.notFound();
  if (ownerId) {
    const facts = await repo.ownerFacts(db, ownerId);
    if (!facts) throw problems.notFound();
    if (!facts.active || !facts.mayOwn) {
      throw new HttpProblem(422, PROBLEM.OWNER_NOT_ALLOWED, "That person cannot own licences and duties: they must be on duty and hold the permission to act on them");
    }
  }
}
export { iso };
