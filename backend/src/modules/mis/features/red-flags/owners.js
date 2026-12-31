// Who a red flag goes to, as the digest and the rules screen show it (slice 36, E4): a STAFF owner by name; a ROLE owner by the role's name and up to three current holders' names, as resolved at the time.
import { OWNER_HOLDERS_SHOWN } from "@his/shared/red-flag-rules";
import * as repo from "./rules.repo.js";

/** The owner of a rule version row ({ ownerKind, ownerRoleCode, ownerStaffId }) as the answer shape. `cache` (a Map) saves asking twice for the same role or person within one request. */
export async function ownerOf(db, row, at, cache = new Map()) {
  if (row.ownerKind === "STAFF") {
    if (!cache.has(`s:${row.ownerStaffId}`)) cache.set(`s:${row.ownerStaffId}`, (await repo.staffNames(db, [row.ownerStaffId])).get(row.ownerStaffId)?.fullName ?? "Former staff member");
    return { kind: "STAFF", staffId: row.ownerStaffId, fullName: cache.get(`s:${row.ownerStaffId}`) };
  }
  if (!cache.has(`r:${row.ownerRoleCode}`)) {
    const name = (await repo.roleNames(db, [row.ownerRoleCode])).get(row.ownerRoleCode) ?? row.ownerRoleCode;
    const holders = await repo.roleHolders(db, row.ownerRoleCode, at, OWNER_HOLDERS_SHOWN);
    cache.set(`r:${row.ownerRoleCode}`, { name, holders });
  }
  const { name, holders } = cache.get(`r:${row.ownerRoleCode}`);
  return { kind: "ROLE", roleCode: row.ownerRoleCode, roleName: name, holders: holders.map((h) => ({ staffId: h.staffId, fullName: h.fullName })) };
}
