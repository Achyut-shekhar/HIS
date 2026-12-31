// The monthly pack: who sees it, reading it, Release now, the job that announces a release, and the monthly audience setting (slice 37, M7, M9, M10, M11).
//
// Who sees a pack (M10): the medical superintendent (mis.monthly.manage) every pack from the day it is built, SHADOW ones too; a reader (mis.monthly.read) a LIVE pack once it is released (its release row exists, or its
// release time has come). Anything else is 404 not_found, the same as an unknown id: the existence of a shadow or an unreleased pack is not told.
import { ALERT_KINDS } from "@his/shared/alert-rules";
import { hospitalDate } from "@his/shared/dates";
import { KPI_BY_CODE, PACK_KPI_CODES, isMonth, monthLabel, monthlyAudienceProblem, noNumberCount, packAudience, previousMonth, PACK_PAGE_SIZE } from "@his/shared/kpi-rules";
import { PROBLEM } from "@his/shared/problems";
import { raiseAlert } from "#platform/alerts/index.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { ownStaffId } from "../red-flags/rules.service.js";
import * as repo from "./monthly.repo.js";

export const MANAGE = "mis.monthly.manage";
export const READ = "mis.monthly.read";
export const RELEASE_SCOPE = "mis.monthly_release";
export const SETTING_SCOPE = "mis.monthly_setting";
export const RELEASED_TITLE = (month) => `The monthly MIS for ${monthLabel(month)} is released`;

const iso = (d) => new Date(d).toISOString();
const person = (id, name) => (id ? { staffId: id, fullName: name ?? "Former staff member" } : null);
/** Hospital-wide: a grant held only for some units counts for nothing here (a pack has no unit). */
export const heldAll = (caller, code) => caller.perms?.get(code)?.all === true;

/** Whether a pack row (from monthly.repo) is released at `now`: its release row exists, or a LIVE pack's release time has come. */
export const isReleased = (pack, now) => pack.releasedAt !== null && pack.releasedAt !== undefined ? true : pack.audience === "LIVE" && new Date(pack.releaseAt).getTime() <= now.getTime();
/** When a released pack was released: the row's time, else its release time. */
export const releasedAtOf = (pack, now) => (!isReleased(pack, now) ? null : iso(pack.releasedAt ?? pack.releaseAt));

/** The visibility of a pack for a caller: "ALL" (the medical superintendent), "RELEASED_LIVE" (a reader), or null (none). */
export const packVisibility = (caller) => (heldAll(caller, MANAGE) ? "ALL" : heldAll(caller, READ) ? "RELEASED_LIVE" : null);
export function canSeePack(caller, pack, now) {
  const v = packVisibility(caller);
  return v === "ALL" || (v === "RELEASED_LIVE" && pack.audience === "LIVE" && isReleased(pack, now));
}

const releaseView = (pack, now) =>
  isReleased(pack, now)
    ? { releasedAt: iso(pack.releasedAt ?? pack.releaseAt), early: pack.releaseEarly === true, reason: pack.releaseReason ?? null, releasedBy: person(pack.releasedById, pack.releasedByName) }
    : null;

/** One KPI's figure as the answers show it (a pack value or a scorecard value). */
export function valueView(code, row, { target, previousValue }) {
  const k = KPI_BY_CODE[code];
  const out = {
    code,
    label: k.label,
    category: k.category,
    unit: k.unit,
    direction: k.direction,
    status: row?.status ?? "NO_DATA",
    value: row?.status === "SIGNED" ? row.value : null,
    numerator: row?.status === "SIGNED" ? row.numerator : null,
    denominator: row?.status === "SIGNED" ? row.denominator : null,
    definitionVersion: row?.definitionVersion ?? null,
    target: target ?? null,
  };
  if (previousValue !== undefined) out.previousValue = previousValue;
  return out;
}

const encodeCursor = (month) => Buffer.from(month, "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  const month = Buffer.from(cursor, "base64url").toString("utf8");
  if (!isMonth(month)) throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
  return month;
}

/** POST /mis/monthly/packs/search: the packs the caller may see, newest month first. */
export async function search({ prisma, caller, body, now }) {
  const visibility = packVisibility(caller);
  if (visibility === null) throw problems.forbidden();
  const rows = await repo.packPage(prisma, { visibility, audience: body.audience ?? null, after: decodeCursor(body.cursor), limit: PACK_PAGE_SIZE + 1, now: now() });
  const at = now();
  const page = rows.slice(0, PACK_PAGE_SIZE);
  return {
    packs: page.map((p) => ({ id: p.id, month: p.month, audience: p.audience, builtAt: iso(p.builtAt), late: p.late, releaseAt: iso(p.releaseAt), releasedAt: releasedAtOf(p, at), released: isReleased(p, at), kpiCount: p.kpiCount, noNumberCount: p.noNumberCount })),
    nextCursor: rows.length > PACK_PAGE_SIZE ? encodeCursor(page[page.length - 1].month) : null,
  };
}

/** GET /mis/monthly/packs/:id: the pack with every KPI, the month before's value beside it (when that pack is visible too) and the target of the signed version it was built under. 404 when not visible. */
export async function getPack({ prisma, caller, id, now }) {
  const at = now();
  const pack = await repo.packById(prisma, id);
  if (!pack || !canSeePack(caller, pack, at)) throw problems.notFound();
  const [rows, targets, before] = await Promise.all([repo.valuesOfPack(prisma, id), repo.versionTargets(prisma), repo.packByMonth(prisma, previousMonth(pack.month))]);
  const previous = before && canSeePack(caller, before, at) ? await repo.valuesOfMonth(prisma, before.month) : new Map();
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const values = PACK_KPI_CODES.filter((code) => byCode.has(code)).map((code) => {
    const row = byCode.get(code);
    return valueView(code, row, { target: row.definitionVersion === null ? null : (targets.get(`${code}|${row.definitionVersion}`) ?? null), previousValue: previous.has(code) ? previous.get(code) : null });
  });
  return {
    id: pack.id,
    month: pack.month,
    audience: pack.audience,
    builtAt: iso(pack.builtAt),
    late: pack.late,
    releaseAt: iso(pack.releaseAt),
    release: releaseView(pack, at),
    summary: { kpiCount: values.length, noNumberCount: noNumberCount(values) },
    values,
    youCan: { release: heldAll(caller, MANAGE) && pack.audience === "LIVE" && pack.releasedAt === null },
  };
}

/** Tells the heads of department, the quality team and the president that a pack is released (inside the transaction that writes the release row). */
export function announceRelease(tx, { packId, month, now }) {
  return raiseAlert(tx, { kind: "mis.monthly_released", sourceKind: ALERT_KINDS["mis.monthly_released"].sourceKind, sourceId: packId, title: RELEASED_TITLE(month), now });
}

/**
 * POST /mis/monthly/packs/:id/release (IK)(RA): Release now, with a reason. 404 when the pack is not visible to the caller (the medical superintendent sees all); 409 monthly_pack_shadow; 409 monthly_pack_released.
 * Written before the window ends it is "early"; after it (the job has not run yet) it is the ordinary release. One release row per pack (the database says so too).
 */
export async function releaseNow({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  const at = now();
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      const pack = await repo.packById(tx, id);
      if (!pack) throw problems.notFound();
      if (pack.audience === "SHADOW") throw new HttpProblem(409, PROBLEM.MONTHLY_PACK_SHADOW, "A shadow pack is never released");
      if (pack.releasedAt !== null) throw new HttpProblem(409, PROBLEM.MONTHLY_PACK_RELEASED, "This pack is already released");
      const early = new Date(pack.releaseAt).getTime() > at.getTime();
      const rid = await repo.insertRelease(tx, { packId: id, releasedAt: at, early, reason: body.reason, releasedById: staffId });
      if (rid === null) throw new HttpProblem(409, PROBLEM.MONTHLY_PACK_RELEASED, "This pack is already released");
      await announceRelease(tx, { packId: id, month: pack.month, now: at });
      return { status: 201, resourceId: id };
    }),
  );
  const pack = await repo.packById(prisma, id);
  return { replayed: out.replayed, status: out.status, answer: { ...releaseView(pack, at), packId: id } };
}

/**
 * The release job's work (slice 37, M7): every LIVE pack past its release time with no release row gets one (by the system user, no person) and the readers are told. Returns how many were released.
 * `runTx(fn)` is the job's system transaction; the release row and its alert are written together, so a repeat finds the row and does nothing.
 */
export async function releaseDuePacks({ db, runTx, now }) {
  let released = 0;
  for (const p of await repo.duePacks(db, now)) {
    const done = await runTx(async (tx) => {
      const rid = await repo.insertRelease(tx, { packId: p.id, releasedAt: now, early: false, reason: null, releasedById: null });
      if (rid === null) return false;
      await announceRelease(tx, { packId: p.id, month: p.month, now });
      return true;
    });
    if (done) released += 1;
  }
  return released;
}

// ---- The monthly audience
const settingView = (s) => ({ id: s.id, liveFromMonth: s.liveFromMonth, reason: s.reason, setAt: iso(s.setAt), setBy: person(s.setById, s.setByName) });

/** GET /mis/monthly/setting: the setting in force, the history (newest first) and the audience of the next pack (the month in progress, built on the 1st). */
export async function getSetting({ prisma, now }) {
  const at = now();
  const history = (await repo.settings(prisma)).map(settingView);
  const current = await repo.settingInForce(prisma, at);
  const nextPackMonth = hospitalDate(at).slice(0, 7);
  return { current: current ? settingView(current) : null, history, nextPackMonth, nextPackAudience: packAudience(current?.liveFromMonth ?? null, nextPackMonth) };
}

/** POST /mis/monthly/setting (IK)(RA): the first month whose pack is LIVE; this month or later (422 monthly_audience_month_not_allowed { reason }). */
export async function changeSetting({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  const at = now();
  const why = monthlyAudienceProblem(body.liveFromMonth, hospitalDate(at).slice(0, 7));
  if (why !== null) throw new HttpProblem(422, PROBLEM.MONTHLY_AUDIENCE_MONTH_NOT_ALLOWED, "The audience can start from this month or a later one", { reason: why });
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      const id = await repo.insertSetting(tx, { liveFromMonth: body.liveFromMonth, reason: body.reason, setAt: at, setById: staffId });
      return { status: 201, resourceId: id };
    }),
  );
  return { replayed: out.replayed, status: out.status, ...(await getSetting({ prisma, now })) };
}

// What the other features of this module read through the service (a feature never imports another's repo).
export const signedVersions = (db) => repo.signedVersions(db);
export const versionTargets = (db) => repo.versionTargets(db);
export const packById = (db, id) => repo.packById(db, id);
