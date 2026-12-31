// Request schemas and answer shapes for the midnight census and the Background jobs screen (Phase 2 slice 17, spec W5, W6, W11,
// W14), shared by the API and the web app. Every object is strict. Dates are YYYY-MM-DD hospital dates, instants are ISO strings
// (UTC), money is integer paise (...Paise) and is omitted (the key is absent) for callers without a billing permission.
// No patient data is ever in a URL: the date, a job name and a version are the only path and query values.
// Paths are under /api/v1. Creating POSTs (marked IK) take an Idempotency-Key.
//
// Person: { staffId, fullName } (as in inpatient.js).
//
// GET /platform/jobs (platform.jobs.read) -> { now, refreshSeconds: JOBS_REFRESH_SECONDS, jobs: [Job] }
//   Job: { name: JOB_NAMES value, label, schedule: string (describeCron words), cron, keyKind: JOB_KEY_KINDS,
//     lastRun: JobRun | null, lastSuccessAt: instant | null, overdue: boolean, overdueKeys: [run key] (DATE and MONTH jobs; [] for TICK jobs),
//     deadlineText: string | null ("Due by 02:00 the next day"), link: "census" | null (the screen offers a link to the census page),
//     runs: [JobRun] (the last JOB_RUNS_SHOWN, newest first) }
//   JobRun: { id, runKey, status: JOB_RUN_STATUSES, startedAt, finishedAt | null, claimedBy (a worker label, never a person),
//     counts: { [name]: number } (e.g. { deleted: 120 } or { lines: 31, charges: 29, exceptions: 2 }), errorCode: string | null (SQLSTATE or problem code) }
// GET /platform/jobs/:name/runs?limit -> { runs: [JobRun] } (newest first; limit 1..100, default JOB_RUNS_SHOWN)
//
// GET /inpatient/census?from&to (inpatient.census.read) -> { firstDate: date | null (census_first_date), today, entries: [CensusRow] } (newest date first)
//   `from` and `to` are optional dates (default: the last 31 days up to yesterday); at most 366 days apart.
//   CensusRow: { date, status: CENSUS_RUN_STATUSES, version, supersededCount (earlier versions), occupied, bedDays, exceptions, asOf (instant),
//     totalPaise? (billing permission only), finishedAt | null, overdue: boolean }
//   A date in the window with no run and past its deadline is a row with status null, version 0, zero counts and overdue true.
// GET /inpatient/census/:date?version (inpatient.census.read) -> { census: CensusDetail } (the latest version, or the one asked for; 404 if none)
//   CensusDetail: { date, version, versions: [{ version, status, startedAt, finishedAt | null, triggeredBy: CENSUS_TRIGGERS, reason | null, supersededBy: number | null, bedDays, totalPaise? }],
//     status, asOf, startedAt, finishedAt | null, triggeredBy, reason | null, supersededBy: number | null (a number means this version is no longer the current one),
//     units: [UnitCount], lines: [CensusLine], totals: { occupied, bedDays, exceptions, chargedPaise? (the sum of priced lines) },
//     youCan: { rerun: boolean (the caller holds inpatient.census.rerun) }, canRerun: boolean (date allowed by censusDateAllowed and nothing RUNNING) }
//   UnitCount: { unitId, name, occupied, vacantClean, reserved, toClean, cleaning, blocked } (inactive beds excluded; "the day's counts frozen")
//   CensusLine: { id, admissionId, admissionNo, patient: { id, uhid, fullName }, unit: { id, name }, bed: { id, code }, bedClass: BED_CLASSES, className,
//     carriedFrom: line id | null, charge: { state: CENSUS_LINE_CHARGE_STATES, chargeId, amountPaise? } | null }
//     charge.state EXCEPTION means no tariff: the screen shows NO_TARIFF_TEXT (and amountPaise is absent). Without a billing permission the
//     line carries charge: { state } only (no ids of money, no amount).
// POST /inpatient/census/:date/rerun (IK; inpatient.census.rerun; recent authentication) body censusRerunRequest
//   -> 201 { census: CensusDetail (the new version), changes: RerunChanges }
//   RerunChanges: { carried, added, removed, changed, chargesPosted, chargesReversed } (supersedeSummary in census-rules.js)
//   Refused: 409 census_running (a run of that date is RUNNING), 409 census_date_not_allowed (today, a future date, before the first date, not switched on),
//   The rerun is always of the latest version of the date.
//
// Approval payloads of the setup kinds are in inpatient-setup.js.
import { z } from "zod";
import { CENSUS_REASON_MAX, CENSUS_REASON_MIN, JOB_NAMES, JOB_RUNS_SHOWN } from "../census-rules.js";
import { daysBetween, isDateOnly } from "../dates.js";
import { requiredText } from "./common.js";

export * from "../census-rules.js";

export const MAX_CENSUS_LIST_DAYS = 366;
const DATE_MESSAGE = "Enter the day as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, DATE_MESSAGE);
/** A query-string whole number (digits only, no sign), as the number. */
const queryInt = (message, min, max) =>
  z
    .string({ error: message })
    .regex(/^[0-9]{1,9}$/, message)
    .transform(Number)
    .refine((n) => n >= min && n <= max, message);

// ---- Params and queries
export const censusDateParams = z.object({ date }).strict();
export const censusListQuery = z
  .object({ from: date.optional(), to: date.optional() })
  .strict()
  .refine((q) => !q.from || !q.to || daysBetween(q.from, q.to) >= 0, { error: "The first day is after the last day", path: ["to"] })
  .refine((q) => !q.from || !q.to || daysBetween(q.from, q.to) < MAX_CENSUS_LIST_DAYS, { error: `Choose at most ${MAX_CENSUS_LIST_DAYS} days`, path: ["to"] });
export const censusDetailQuery = z.object({ version: queryInt("Not a valid version", 1, 100000).optional() }).strict();
export const jobNameParams = z.object({ name: z.enum(Object.values(JOB_NAMES), { error: "Not a known job" }) }).strict();
export const jobsQuery = z.object({}).strict();
export const jobRunsQuery = z.object({ limit: queryInt("Choose 1 to 100 runs", 1, 100).default(JOB_RUNS_SHOWN) }).strict();

// ---- Run again
/** POST /inpatient/census/:date/rerun: the reason is kept with the new version. Nothing else is accepted (the amount is never typed). */
export const censusRerunRequest = z
  .object({ reason: requiredText(CENSUS_REASON_MAX, CENSUS_REASON_MIN, `Say why in at least ${CENSUS_REASON_MIN} characters`) })
  .strict();

// ---- Answer shapes that are checked by clients (the rest are documented above)
export const jobRunCounts = z.record(z.string().regex(/^[a-z_]{1,40}$/), z.int().min(0));
export const rerunChanges = z
  .object({
    carried: z.int().min(0),
    added: z.int().min(0),
    removed: z.int().min(0),
    changed: z.int().min(0),
    chargesPosted: z.int().min(0),
    chargesReversed: z.int().min(0),
    skippedFinalBill: z.int().min(0).optional(), // slice 24: admissions billed through the date keep their earlier bed-day
  })
  .strict();
