// Doctor scorecards, queries and answers (slice 37, M6 to M8, M10, M11).
//
// Who sees a scorecard (M10; anything else is 404 not_found, the same as an unknown id): the medical superintendent (mis.monthly.manage) every scorecard from the build; a doctor (mis.scorecard.own) their own
// scorecard of a LIVE pack from the build; a reader of every scorecard (mis.scorecard.all) or of a department (mis.scorecard.department, narrowed to the department of the caller's staff record, the pattern of
// quality's review scope) a LIVE pack's scorecards once it is released. A scorecard never shows another doctor's number; the department figure exists only where the pack stored it (at least 3 doctors).
// Queries and answers are seen by the doctor and the medical superintendent only.
import { KPI_BY_CODE, QUERIES_PER_SCORECARD, QUERY_PAGE_SIZE, SCORECARD_KPI_CODES, SCORECARD_PAGE_SIZE, DEPARTMENT_MIN_DOCTORS, isMonth } from "@his/shared/kpi-rules";
import { PROBLEM } from "@his/shared/problems";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { ownStaffId } from "../red-flags/rules.service.js";
import { MANAGE, heldAll, isReleased, packById, releasedAtOf, valueView, versionTargets } from "../monthly/monthly.service.js";
import * as repo from "./scorecards.repo.js";

export const OWN = "mis.scorecard.own";
export const DEPARTMENT = "mis.scorecard.department";
export const ALL = "mis.scorecard.all";
export const QUERY_SCOPE = "mis.scorecard_query";
export const ANSWER_SCOPE = "mis.scorecard_answer";

const iso = (d) => new Date(d).toISOString();
const person = (id, name) => ({ staffId: id, fullName: name ?? "Former staff member" });

/** What the caller may see (read on the server from the role grants): { manage, own: staffId|null, all, department: uuid|null|"NONE" }. */
export async function scopeOf(db, caller) {
  const manage = heldAll(caller, MANAGE);
  let department = null;
  if (heldAll(caller, DEPARTMENT)) department = (await repo.departmentOfStaff(db, caller.staffId)) ?? "NONE"; // a head whose staff record has no department sees nothing of a department
  return { manage, own: heldAll(caller, OWN) && caller.staffId ? caller.staffId : null, all: heldAll(caller, ALL), department };
}

/** Whether the caller may see this scorecard row (from repo.scorecardById). */
export function canSee(sc, scope, now) {
  if (scope.manage) return true;
  if (sc.audience !== "LIVE") return false;
  if (scope.own !== null && sc.staffId === scope.own) return true;
  const released = isReleased({ audience: sc.audience, releasedAt: sc.releasedAt, releaseAt: sc.releaseAt }, now);
  return released && (scope.all || (scope.department !== null && scope.department !== "NONE" && sc.departmentId === scope.department));
}

const seesQueries = (sc, scope) => scope.manage || (scope.own !== null && sc.staffId === scope.own);

const rowView = (sc, scope, now) => {
  const pack = { audience: sc.audience, releasedAt: sc.releasedAt, releaseAt: sc.releaseAt };
  return {
    id: sc.id,
    packId: sc.packId,
    month: sc.month,
    doctor: person(sc.staffId, sc.staffName),
    departmentName: sc.departmentName ?? null,
    released: isReleased(pack, now),
    releaseAt: iso(sc.releaseAt),
    releasedAt: releasedAtOf(pack, now),
    queryCount: seesQueries(sc, scope) ? sc.queryCount : 0,
  };
};

const encodeCursor = (c) => Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (c && isMonth(c.month) && typeof c.name === "string" && typeof c.id === "string") return c;
  } catch {
    // falls through to the refusal
  }
  throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
}

async function page({ prisma, scope, now, packId, own, body }) {
  const at = now();
  const rows = await repo.scorecardPage(prisma, {
    packId,
    own,
    scope: scope.manage ? "ALL" : { all: scope.all, department: scope.department === "NONE" ? null : scope.department },
    now: at,
    after: decodeCursor(body.cursor),
    limit: SCORECARD_PAGE_SIZE + 1,
  });
  const list = rows.slice(0, SCORECARD_PAGE_SIZE);
  const last = list[list.length - 1];
  return { scorecards: list.map((r) => rowView(r, scope, at)), nextCursor: rows.length > SCORECARD_PAGE_SIZE ? encodeCursor({ month: last.month, name: last.staffName ?? "", id: last.id }) : null };
}

/** POST /mis/scorecards/mine/search: the caller's own scorecards, newest month first (a LIVE pack's from the day it is built). */
export async function searchMine({ prisma, caller, body, now }) {
  const scope = await scopeOf(prisma, caller);
  if (scope.own === null) throw problems.forbidden();
  return page({ prisma, scope: { manage: false, own: scope.own, all: false, department: null }, now, packId: null, own: scope.own, body });
}

/** POST /mis/scorecards/search: the scorecards of one pack in the caller's scope. 404 when the pack is not one the caller may see scorecards of. */
export async function search({ prisma, caller, body, now }) {
  const scope = await scopeOf(prisma, caller);
  if (!scope.manage && !scope.all && scope.department === null) throw problems.forbidden();
  const at = now();
  const pack = await packById(prisma, body.packId);
  if (!pack) throw problems.notFound();
  if (!scope.manage && !(pack.audience === "LIVE" && isReleased(pack, at))) throw problems.notFound();
  return page({ prisma, scope, now, packId: body.packId, own: null, body });
}

const queryView = (q) => ({
  id: q.id,
  text: q.text,
  raisedAt: iso(q.raisedAt),
  raisedBy: person(q.raisedById, q.raisedByName),
  answer: q.answerId ? { id: q.answerId, text: q.answerText, answeredAt: iso(q.answeredAt), answeredBy: person(q.answeredById, q.answeredByName) } : null,
});

/** GET /mis/scorecards/:id: the scorecard with its department figures and (for the doctor and the medical superintendent) its queries. 404 when not visible. */
export async function getScorecard({ prisma, caller, id, now }) {
  const at = now();
  const sc = await repo.scorecardById(prisma, id);
  const scope = await scopeOf(prisma, caller);
  if (!sc || !canSee(sc, scope, at)) throw problems.notFound();
  const [rows, targets, deptRows, doctors, queries] = await Promise.all([
    repo.valuesOfScorecard(prisma, id),
    versionTargets(prisma),
    repo.departmentValues(prisma, sc.packId, sc.departmentId),
    repo.doctorsInDepartment(prisma, sc.packId, sc.departmentId),
    seesQueries(sc, scope) ? repo.queriesOfScorecard(prisma, id) : Promise.resolve(null),
  ]);
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const values = SCORECARD_KPI_CODES.filter((code) => byCode.has(code)).map((code) => {
    const row = byCode.get(code);
    return valueView(code, row, { target: row.definitionVersion === null ? null : (targets.get(`${code}|${row.definitionVersion}`) ?? null) });
  });
  const shown = deptRows.length > 0 && doctors >= DEPARTMENT_MIN_DOCTORS;
  const pack = { audience: sc.audience, releasedAt: sc.releasedAt, releaseAt: sc.releaseAt };
  const released = isReleased(pack, at);
  return {
    id: sc.id,
    packId: sc.packId,
    month: sc.month,
    doctor: person(sc.staffId, sc.staffName),
    departmentName: sc.departmentName ?? null,
    builtAt: iso(sc.builtAt),
    releaseAt: iso(sc.releaseAt),
    releasedAt: releasedAtOf(pack, at),
    released,
    values,
    department: {
      shown,
      doctorCount: doctors,
      values: shown ? deptRows.map((d) => ({ code: d.code, label: KPI_BY_CODE[d.code]?.label ?? d.code, unit: KPI_BY_CODE[d.code]?.unit ?? "COUNT", value: d.value, numerator: d.numerator, denominator: d.denominator, doctorCount: d.doctorCount })) : [],
    },
    queries: queries === null ? null : queries.map(queryView),
    youCan: { raiseQuery: scope.own !== null && sc.staffId === scope.own && sc.audience === "LIVE" && !released && sc.queryCount < QUERIES_PER_SCORECARD },
  };
}

/**
 * POST /mis/scorecards/:id/queries (IK): the doctor's query on their OWN scorecard before the release. 404 for anyone else's (and for a shadow pack); 409 scorecard_query_closed once the pack is released;
 * 409 scorecard_query_limit at 3. The count and the release are checked under the pack's lock, the one the database's guards take.
 */
export async function raiseQuery({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  const at = now();
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      const sc = await repo.scorecardById(tx, id);
      if (!sc || sc.audience !== "LIVE" || sc.staffId !== staffId) throw problems.notFound();
      await repo.lockPack(tx, sc.packId);
      const fresh = await repo.scorecardById(tx, id);
      if (isReleased({ audience: fresh.audience, releasedAt: fresh.releasedAt, releaseAt: fresh.releaseAt }, at)) throw new HttpProblem(409, PROBLEM.SCORECARD_QUERY_CLOSED, "This scorecard has been released, so queries are closed");
      if (fresh.queryCount >= QUERIES_PER_SCORECARD) throw new HttpProblem(409, PROBLEM.SCORECARD_QUERY_LIMIT, `A scorecard has at most ${QUERIES_PER_SCORECARD} queries`);
      const qid = await repo.insertQuery(tx, { scorecardId: id, text: body.text, raisedAt: at, raisedById: staffId });
      return { status: 201, resourceId: qid };
    }),
  );
  return { replayed: out.replayed, status: out.status, answer: queryView(await repo.queryById(prisma, out.resourceId)) };
}

const stateOf = (q) => (q.answerId ? "ANSWERED" : "OPEN");
const queryRow = (q) => ({ ...queryView(q), scorecardId: q.scorecardId, month: q.month, doctor: person(q.doctorId, q.doctorName), state: stateOf(q) });
const encodeQueryCursor = (q) => Buffer.from(JSON.stringify({ raisedAt: iso(q.raisedAt), id: q.id }), "utf8").toString("base64url");
function decodeQueryCursor(cursor) {
  if (cursor === undefined) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (c && typeof c.id === "string" && typeof c.raisedAt === "string" && !Number.isNaN(Date.parse(c.raisedAt))) return c;
  } catch {
    // falls through to the refusal
  }
  throw problems.validation([{ field: "cursor", message: "Not a valid page" }]);
}

/** POST /mis/scorecard-queries/search (the medical superintendent): every query, newest first, open or answered. */
export async function searchQueries({ prisma, body }) {
  const rows = await repo.queryPage(prisma, { state: body.state ?? null, after: decodeQueryCursor(body.cursor), limit: QUERY_PAGE_SIZE + 1 });
  const list = rows.slice(0, QUERY_PAGE_SIZE);
  return { queries: list.map(queryRow), nextCursor: rows.length > QUERY_PAGE_SIZE ? encodeQueryCursor(list[list.length - 1]) : null };
}

/** POST /mis/scorecard-queries/:id/answer (IK): one answer per query, never by the person who asked. 404; 409 scorecard_query_answered. The answer never changes a number. */
export async function answerQuery({ prisma, ctx, caller, idem, id, body, now }) {
  const staffId = ownStaffId(caller);
  const at = now();
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      const q = await repo.queryById(tx, id);
      if (!q) throw problems.notFound();
      if (q.raisedById === staffId) throw problems.forbidden(PROBLEM.SELF_CHANGE_FORBIDDEN, "A query is answered by someone else");
      if (q.answerId) throw new HttpProblem(409, PROBLEM.SCORECARD_QUERY_ANSWERED, "This query has been answered already");
      const aid = await repo.insertAnswer(tx, { queryId: id, text: body.text, answeredAt: at, answeredById: staffId });
      if (aid === null) throw new HttpProblem(409, PROBLEM.SCORECARD_QUERY_ANSWERED, "This query has been answered already");
      return { status: 201, resourceId: id };
    }),
  );
  return { replayed: out.replayed, status: out.status, answer: queryView(await repo.queryById(prisma, id)) };
}
