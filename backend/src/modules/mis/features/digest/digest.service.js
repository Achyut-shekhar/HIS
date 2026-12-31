// Building the digest and reading it (slice 36, E6, E8). A digest is built once per hospital date: yesterday's frozen numbers with the average of the seven days before them, the restatements found since the
// previous digest, and the red flags of every enabled signal under the rule version in force, each with its owner as resolved then. Everything is frozen once written (HIS44). It is SHADOW (only the medical
// superintendent reads it) until the audience date is reached, then LIVE (the president reads it too).
import { PROBLEM } from "@his/shared/problems";
import { ALERT_KINDS, ROLE_MEDICAL_SUPERINTENDENT, ROLE_PRESIDENT } from "@his/shared/alert-rules";
import { addDays, daysBetween, hospitalDate, isDateOnly, startOfHospitalDay } from "@his/shared/dates";
import { DERIVED, DERIVED_CODES, DIGEST_AUDIENCES, DIGEST_DEADLINE_MINUTES, DIGEST_PAGE_SIZE, MEASURES, MEASURE_CODES, deriveAll, digestAudience, digestNumberDates, liveFromProblem, sevenDayAverage } from "@his/shared/mis-rules";
import { DIGEST_KPI_CODES, KPI_BY_CODE } from "@his/shared/kpi-rules";
import { RED_FLAG_SIGNALS, compareSeverity } from "@his/shared/red-flag-rules";
import { raiseAlert } from "#platform/alerts/index.js";
import { withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { evaluateSignals } from "../red-flags/evaluate.js";
import { ownStaffId } from "../red-flags/rules.service.js";
import { freezeDate, frozenBetween, restatementsFoundBetween } from "../snapshots/snapshots.service.js";
import { restatementView } from "../snapshots/numbers.service.js";
import { signedVersions } from "../monthly/monthly.service.js";
import * as repo from "./digest.repo.js";

export const SETTING_SCOPE = "mis.digest_setting";
export const MANAGE = "mis.redflag.manage";
export const ALERT_TITLE = "Yesterday's digest is ready";
/** A digest older than this many days when it is built (a long outage's catch-up) raises no alert: nobody needs "ready" for last week's. */
export const ALERT_MAX_AGE_DAYS = 1;

const iso = (d) => new Date(d).toISOString();

/** Who may read a SHADOW digest: the one who may change the rules (the medical superintendent). The president reads LIVE digests only. */
export const canSeeShadow = (caller) => caller.perms.has(MANAGE);

// ---- Building
/**
 * Builds the digest of `date` at `now`. `db` reads (the client); `runTx(fn)` writes in one system transaction (the digest, its flags and the alert together). `signals` and `measures` are the registries.
 * Returns { built: false, existed: true } when the date already has a digest, else { built: true, id, audience, late, flags, signalsSkipped }. An error a signal throws fails the build (nothing is written; the sweeper
 * tries again): a red flag missing from a frozen digest would be worse than a late one.
 */
export async function buildDigest({ db, runTx, signals, measures, date, now, logger }) {
  if (await repo.digestIdOfDate(db, date)) return { built: false, existed: true };
  const { yesterday, averageFrom } = digestNumberDates(date);
  // 1. Yesterday's numbers are frozen first if the snapshot has not run (the same code).
  await freezeDate({ db, runTx, registry: measures, date: yesterday, now, logger });
  // 2. The signals.
  const { flags, notRegistered, refused } = await evaluateSignals({ db, registry: signals, today: date, now, logger, onError: "throw" });
  // 3. The numbers, the average and the restatements.
  const frozen = await frozenBetween(db, averageFrom, yesterday);
  const on = (d) => new Map(frozen.filter((f) => f.date === d).map((f) => [f.code, f.value]));
  const yest = on(yesterday);
  const before = Array.from({ length: 7 }, (_, i) => on(addDays(averageFrom, i)));
  const numbers = MEASURE_CODES.map((code) => {
    const avg = sevenDayAverage(before.map((m) => (m.has(code) ? m.get(code) : null)));
    return { code, value: yest.has(code) ? yest.get(code) : null, averageTenths: avg.tenths, averageWhole: avg.whole };
  });
  const previous = await repo.previousDigestDate(db, date);
  const restatements = await restatementsFoundBetween(db, previous ?? addDays(date, -8), date);
  // 3b. Slice 37 (MM17): a derived figure is shown only while its KPI has a signed definition whose formula version is the catalogue's. What the digest needed is frozen with it: the signed version, or null (not signed).
  const signed = await signedVersions(db);
  const derived = DIGEST_KPI_CODES.map((code) => ({ code, signedVersion: signed.has(code) && signed.get(code).formulaVersion === KPI_BY_CODE[code].formulaVersion ? signed.get(code).version : null }));
  // 4. The audience and the lateness.
  const setting = await repo.settingInForce(db, now);
  const audience = digestAudience(setting?.liveFrom ?? null, date);
  const late = now.getTime() > startOfHospitalDay(date).getTime() + DIGEST_DEADLINE_MINUTES * 60_000;
  // 5. One transaction: the digest, its flags, the alert.
  const out = await runTx(async (tx) => {
    const id = await repo.insertDigest(tx, { date, builtAt: now, audience, late, numbers, restatements, derived });
    if (id === null) return { id: null };
    for (const flag of flags) await repo.insertFlag(tx, { digestId: id, flag });
    // Only the right role is told: the president for a LIVE digest, the medical superintendent for a SHADOW one. The alert kind lists both on its one level; the recipient roles narrow it.
    if (daysBetween(date, hospitalDate(now)) <= ALERT_MAX_AGE_DAYS) {
      await raiseAlert(tx, { kind: "mis.digest", sourceKind: ALERT_KINDS["mis.digest"].sourceKind, sourceId: id, title: ALERT_TITLE, recipientRoles: [audience === "LIVE" ? ROLE_PRESIDENT : ROLE_MEDICAL_SUPERINTENDENT], now });
    }
    return { id };
  });
  if (out.id === null) return { built: false, existed: true };
  return { built: true, id: out.id, audience, late, flags: flags.length, signalsSkipped: notRegistered.length + refused.length };
}

// ---- Reading
const flagView = (f) => ({
  code: f.code,
  label: RED_FLAG_SIGNALS[f.code]?.label ?? f.code,
  severity: f.severity,
  count: f.count,
  owner: f.owner,
  rule: { id: f.ruleId, version: f.ruleVersion, validFrom: iso(f.ruleValidFrom) },
  items: f.items,
});

export const sortFlags = (flags) => [...flags].sort((a, b) => compareSeverity(a.severity, b.severity) || a.label.localeCompare(b.label));

/** The numbers block of a digest: yesterday's values with the average and the derived figures (worked out again from the frozen numbers: pure and exact). */
function numbersView(row) {
  const stored = new Map(row.numbers.map((n) => [n.code, n]));
  const measures = MEASURE_CODES.map((code) => {
    const n = stored.get(code);
    return { code, label: MEASURES[code].label, unit: MEASURES[code].unit, value: n?.value ?? null, averageTenths: n?.averageTenths ?? null, averageWhole: n?.averageWhole ?? null };
  });
  const figures = deriveAll(Object.fromEntries(measures.map((m) => [m.code, m.value])));
  // A digest built before slice 37 has no `derived` column: its figures show as they always did (provisional). From slice 37 on, a figure shows only when its KPI was signed when the digest was built.
  const signedAtBuild = new Map((row.derived ?? []).map((d) => [d.code, d.signedVersion]));
  const derived = DERIVED_CODES.map((code) => {
    const legacy = row.derived === null || row.derived === undefined;
    const signed = !legacy && signedAtBuild.get(code) !== null && signedAtBuild.get(code) !== undefined;
    return { code, label: DERIVED[code].label, tenthsPercent: legacy || signed ? figures[code] : null, provisional: !signed, signed };
  });
  return { date: addDays(row.date, -1), measures, derived };
}

const encodeCursor = (date) => Buffer.from(date, "utf8").toString("base64url");
function decodeCursor(cursor) {
  if (cursor === undefined) return null;
  const date = Buffer.from(cursor, "base64url").toString("utf8");
  if (!isDateOnly(date)) throw new HttpProblem(422, PROBLEM.VALIDATION_FAILED, "Some fields need attention", { errors: [{ field: "cursor", message: "Not a valid page" }] });
  return date;
}

/** POST /mis/digests/search: newest first, paged. The president is given LIVE digests only whatever audience is asked. */
export async function search({ prisma, caller, body }) {
  const audience = canSeeShadow(caller) ? (body.audience ?? null) : "LIVE";
  if (audience !== null && !DIGEST_AUDIENCES.includes(audience)) throw problems.validation([{ field: "audience", message: "Choose Shadow or Live" }]);
  const rows = await repo.digestPage(prisma, { audience, after: decodeCursor(body.cursor), limit: DIGEST_PAGE_SIZE + 1 });
  const page = rows.slice(0, DIGEST_PAGE_SIZE);
  return {
    digests: page.map((r) => ({ id: r.id, date: r.date, audience: r.audience, builtAt: iso(r.builtAt), late: r.late, flagCount: r.flagCount, highCount: r.highCount })),
    nextCursor: rows.length > DIGEST_PAGE_SIZE ? encodeCursor(page[page.length - 1].date) : null,
  };
}

/** GET /mis/digests/:id: the digest as it was built. A SHADOW digest is 404 for a reader who may not see it (its existence is not told). */
export async function getDigest({ prisma, caller, id }) {
  const row = await repo.digestById(prisma, id);
  if (!row || (row.audience === "SHADOW" && !canSeeShadow(caller))) throw problems.notFound();
  const flags = sortFlags((await repo.flagsOf(prisma, id)).map(flagView));
  return {
    id: row.id,
    date: row.date,
    audience: row.audience,
    builtAt: iso(row.builtAt),
    late: row.late,
    numbers: numbersView(row),
    restatements: row.restatements.map(restatementView),
    flags,
  };
}

// ---- The audience setting
const personOf = (id, name) => (id ? { staffId: id, fullName: name ?? "Former staff member" } : null);
const settingView = (s) => ({ id: s.id, liveFrom: s.liveFrom, reason: s.reason, setAt: iso(s.setAt), setBy: personOf(s.setById, s.setByName) });

/** GET /mis/digest-setting: the setting in force, the history (newest first) and whether a digest built today would be LIVE or SHADOW. */
export async function getSetting({ prisma, now }) {
  const at = now();
  const history = (await repo.settings(prisma)).map(settingView);
  const current = await repo.settingInForce(prisma, at);
  return { current: current ? settingView(current) : null, history, audienceToday: digestAudience(current?.liveFrom ?? null, hospitalDate(at)) };
}

/** POST /mis/digest-setting: from which date the president receives the digest. 422 digest_audience_date_not_allowed { reason } for a date that is not a date or is in the past (today is allowed). */
export async function changeSetting({ prisma, ctx, caller, idem, body, now }) {
  const staffId = ownStaffId(caller);
  const at = now();
  const why = liveFromProblem(body.liveFrom, hospitalDate(at));
  if (why !== null) throw new HttpProblem(422, PROBLEM.DIGEST_AUDIENCE_DATE_NOT_ALLOWED, "The president can start receiving the digest from today or a later date", { reason: why });
  const out = await withTx(prisma, ctx, (tx) =>
    idempotent(tx, idem, async () => {
      const id = await repo.insertSetting(tx, { liveFrom: body.liveFrom, reason: body.reason, setAt: at, setById: staffId });
      return { status: 201, resourceId: id };
    }),
  );
  return { replayed: out.replayed, status: out.status, ...(await getSetting({ prisma, now })) };
}
