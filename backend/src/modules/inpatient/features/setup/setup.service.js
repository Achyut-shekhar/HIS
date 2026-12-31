// The lists of bed setup and room classes and deposits (slice 17, W12), with the proposals that wait beside the current values, and the
// proposing flow over the masters engine (idempotent, under the kind's lock). Never patient data; money only on the money list.
import { MONEY_SETUP_REVIEW_NOTE, canChangeBedClass, canDeactivateBed, canDeactivateWard, canReactivateBed } from "@his/shared/contracts/inpatient-setup";
import { proposeMasterChange } from "#platform/masters/master-change.js";
import { iso, person } from "../../internal/common.js";
import { BED_SETUP_KIND, BED_SETUP_LOCK, prepareBedSetup } from "./bed-setup.kind.js";
import { MONEY_SETUP_KIND, MONEY_SETUP_LOCK, prepareMoneySetup } from "./money-setup.kind.js";
import * as repo from "./setup.repo.js";

export const BED_SETUP_SCOPE = BED_SETUP_KIND;
export const MONEY_SETUP_SCOPE = MONEY_SETUP_KIND;

/** Pending[]: { approvalId, op, subject: { label, code }, objectId, requestedAt, requestedBy, note } for the rows of repo.pendingRows. */
async function pendingViews(db, rows) {
  const ids = (op) => [...new Set(rows.filter((r) => op.includes(r.op) && r.targetId).map((r) => r.targetId))];
  const [units, beds, classes] = await Promise.all([
    repo.unitsByIds(db, ids(["WARD_RENAME", "WARD_SET_ACTIVE", "BEDS_ADD"])),
    repo.bedsByIds(db, ids(["BED_CLASS_CHANGE", "BED_SET_ACTIVE"])),
    repo.classesByIds(db, ids(["CLASS_UPDATE", "DEPOSIT_RULE"])),
  ]);
  const by = (list) => new Map(list.map((x) => [x.id, x]));
  const u = by(units);
  const b = by(beds);
  const c = by(classes);
  return rows.map((r) => {
    const ch = r.payload.change;
    let subject = { label: "Change", code: null };
    if (r.op === "WARD_CREATE") subject = { label: ch.name, code: ch.code };
    else if (u.has(r.targetId)) subject = { label: u.get(r.targetId).name, code: u.get(r.targetId).code };
    else if (b.has(r.targetId)) subject = { label: b.get(r.targetId).code, code: b.get(r.targetId).code };
    else if (c.has(r.targetId)) subject = { label: c.get(r.targetId).name, code: c.get(r.targetId).code };
    return {
      approvalId: r.approvalId,
      op: r.op,
      subject,
      objectId: r.targetId ?? null,
      requestedAt: iso(r.requestedAt),
      requestedBy: person(r.staffId, r.fullName ?? "Unknown"),
      note: r.payload.note ?? null,
    };
  });
}

/** GET /inpatient/setup/wards. Inactive wards and beds are listed here and only here. */
export async function listWards(db) {
  const [departments, classes, wards, beds, pendingRows] = await Promise.all([
    repo.departments(db),
    repo.classes(db),
    repo.wardRows(db),
    repo.bedRows(db),
    repo.pendingRows(db, BED_SETUP_KIND),
  ]);
  const pending = await pendingViews(db, pendingRows);
  const bedsOf = new Map();
  for (const bed of beds) bedsOf.set(bed.unitId, [...(bedsOf.get(bed.unitId) ?? []), bed]);
  const unitOfBed = new Map(beds.map((x) => [x.id, x.unitId]));
  const waiting = new Map();
  for (const p of pending) {
    const unitId = unitOfBed.get(p.objectId) ?? p.objectId;
    if (unitId) waiting.set(unitId, (waiting.get(unitId) ?? 0) + 1);
  }
  return {
    departments,
    classes,
    wards: wards.map((w) => {
      const mine = bedsOf.get(w.id) ?? [];
      return {
        id: w.id,
        code: w.code,
        name: w.name,
        kind: w.kind,
        department: w.departmentId ? { id: w.departmentId, name: w.departmentName } : null,
        active: w.active,
        version: w.version,
        canDeactivate: w.active && canDeactivateWard(mine),
        beds: mine.map((x) => ({
          id: x.id,
          code: x.code,
          bedClass: x.bedClass,
          className: x.className,
          state: x.state,
          active: x.active,
          version: x.version,
          canChangeClass: x.active && canChangeBedClass(x.state),
          canDeactivate: x.active && canDeactivateBed(x.state),
          canReactivate: w.active && canReactivateBed(x),
        })),
        pendingCount: waiting.get(w.id) ?? 0,
      };
    }),
    pending,
  };
}

/** GET /inpatient/setup/money. */
export async function listMoney(db) {
  const [classes, services, pendingRows] = await Promise.all([repo.moneyClasses(db), repo.services(db), repo.pendingRows(db, MONEY_SETUP_KIND)]);
  return { classes, services, pending: await pendingViews(db, pendingRows), reviewNote: MONEY_SETUP_REVIEW_NOTE };
}

async function propose({ prisma, ctx, idem, approvals, today, body, kind, lockName, prepare }) {
  const out = await proposeMasterChange({ prisma, ctx, idem, approvals, kind, lockName, body, today, prepare });
  const [row] = await pendingViews(prisma, await repo.pendingRows(prisma, kind, out.requestId));
  return { status: out.status, approvalId: out.requestId, pending: row, replayed: out.replayed };
}

/** POST /inpatient/setup/bed-proposals. */
export const proposeBedSetup = (args) => propose({ ...args, kind: BED_SETUP_KIND, lockName: BED_SETUP_LOCK, prepare: prepareBedSetup });
/** POST /inpatient/setup/money-proposals. */
export const proposeMoneySetup = (args) => propose({ ...args, kind: MONEY_SETUP_KIND, lockName: MONEY_SETUP_LOCK, prepare: prepareMoneySetup });
