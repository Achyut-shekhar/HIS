// Request schemas and answer shapes for the president's red flags, the frozen daily numbers and the 9:00 digest (Phase 2 slice 36, Quality and governance).
// Shared by the API and the web app. The pure rules are ../red-flag-rules.js (the twelve signals, thresholds, severities, owners, link table) and
// ../mis-rules.js (the fifteen measures, the derived figures, timing, audiences), both re-exported here. Every request object is strict: an unknown key is a 422.
// Answers are strict too, so a drifting server shape fails a test. Dates are YYYY-MM-DD hospital dates; instants are ISO strings (UTC, with an offset); ids are
// random UUIDs. Nothing here carries patient data (RF7): items hold a record number or name and a short label only. A search is a POST.
//
// ROUTES. All under /api/v1/mis (the mis module's router). (IK) = the creating POST takes an Idempotency-Key header. (RA) = recent re-login (requireRecentAuth).
//
//   GET  /mis/red-flags/rules                    rulesAnswer                                                         [mis.redflag.read]
//   POST /mis/red-flags/rules/:code/versions (IK)(RA) codeParams + newVersionRequest -> 201 ruleVersion              [mis.redflag.manage]
//                                                422 redflag_rule_unchanged; 422 redflag_threshold_out_of_range { min, max, unit }; 422 redflag_owner_not_found;
//                                                409 redflag_rule_stale (basedOnVersion is no longer the latest); 404 redflag_signal_unknown (a well-formed code not in the catalogue)
//   GET  /mis/red-flags/owner-options            ownerOptionsAnswer { roles: [{ code, name }], staff: [{ id, name, staffNumber, designation }] }   [mis.redflag.manage]
//   POST /mis/red-flags/now                      emptyRequest -> nowAnswer (evaluated at the moment of the request, nothing stored) [mis.redflag.read]
//   POST /mis/digests/search                     digestsSearchRequest -> digestsAnswer, newest first, paged         [mis.digest.read; the president is given LIVE digests only]
//   GET  /mis/digests/:id                        digestIdParams -> digestAnswer                                     [mis.digest.read; a SHADOW digest is 404 not_found for the president]
//   GET  /mis/digest-setting                     digestSettingAnswer                                                [mis.redflag.manage]
//   POST /mis/digest-setting (IK)(RA)            digestSettingRequest -> 201 digestSettingAnswer                    [mis.redflag.manage]
//                                                422 digest_audience_date_not_allowed { reason: LIVE_FROM_PROBLEMS }
//   POST /mis/numbers/search                     numbersSearchRequest -> numbersAnswer                              [mis.numbers.read]
// A range is at most 92 days counting both ends (from and to together), else 422 validation. An id the caller may not reach is 404 not_found (never 403).
//
// Shared shapes.
//   Person: { staffId, fullName }
//   Owner (answers, resolved when written): { kind: "ROLE", roleCode, roleName, holders: [Person] (up to 3 current holders) } | { kind: "STAFF", staffId, fullName }
//   OwnerInput (requests): { kind: "ROLE", roleCode } | { kind: "STAFF", staffId }
//   RuleVersion: { id, code, version (1, 2, ...), threshold (whole number in the signal's unit), severity, owner: Owner, enabled, validFrom: instant, reason: string|null (null for version 1),
//       createdBy: Person|null (null for version 1: the platform seed) }
//   RuleRow: { code, label, module, thresholdUnit: "DAYS"|"HOURS", min, max, defaultThreshold, linkKey, current: RuleVersion, history: [RuleVersion] (newest first, the current one included) }
//   FlagItem: { ref (<=60), label (<=120, no patient identity), ownerStaffId: uuid|null, ownerName: string|null (the item's own owner: an action owner, a licence owner),
//       since: date | instant, linkKey: a RED_FLAG_LINK_KEYS value, linkId: uuid|null (null for a list link) }
//   Flag: { code, label, severity, count (the full number, even when items are cut at 50), owner: Owner, rule: { id (the rule version id it fired under), version, validFrom: instant },
//       items: [FlagItem] (at most 50, worst first) }  Flags come sorted HIGH, MEDIUM, LOW, then by label.
//   Restatement: { date, code (a measure code), label, unit: "COUNT"|"PAISE", frozenValue: integer|null, newValue: integer|null, foundOn: date }
//   A measure value is a whole number: a count, or for unit PAISE (collections) integer paise (the field is `value` for every measure, so the unit says which).
//
//   ruleVersion (answer of a new version): RuleVersion
//   rulesAnswer: { rules: [RuleRow] (catalogue order), youCan: { manage: boolean } }
//   nowAnswer: { checkedAt: instant, today: date, flags: [Flag] }
//   digestsAnswer: { digests: [{ id, date, audience: "SHADOW"|"LIVE", builtAt: instant, late: boolean, flagCount, highCount }], nextCursor: string|null }
//   digestAnswer: { id, date, audience, builtAt: instant, late: boolean,
//       numbers: { date (yesterday), measures: [{ code, label, unit, value: integer|null, averageTenths: integer|null (average of the 7 days before it x 10), averageWhole: integer|null }],
//                  derived: [{ code, label, tenthsPercent: integer|null (125 = 12.5%), provisional: boolean, signed: boolean }] },
//                  (slice 37, MM17: signed when the KPI had a signed definition at build; a not-signed figure of a digest built from slice 37 on has no number;
//                  a digest built before it keeps its number, provisional and not signed)
//       restatements: [Restatement] (found since the previous digest), flags: [Flag] }
//   digestSettingAnswer: { current: DigestSetting|null, history: [DigestSetting] (newest first), audienceToday: "SHADOW"|"LIVE" }
//     DigestSetting: { id, liveFrom: date, reason, setAt: instant, setBy: Person|null }
//   numbersAnswer: { from, to, measures: [{ code, label, unit }], days: [{ date, frozen: boolean, values: [{ code, value: integer|null, restated: { newValue: integer|null, foundOn: date }|null }] (measure order),
//       derived: [{ code, label, tenthsPercent: integer|null }] }] (oldest first, one per date in the range), restatements: [Restatement] }
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import { rangeProblem } from "../alert-rules.js";
import {
  DERIVED_CODES,
  DIGEST_AUDIENCES,
  LIVE_FROM_PROBLEM_TEXT,
  MEASURE_CODES,
  MEASURE_UNITS,
  NUMBERS_RANGE_DAYS,
} from "../mis-rules.js";
import { RED_FLAG_ITEM_LIMITS, RED_FLAG_LINK_KEYS, SEVERITIES, THRESHOLD_UNITS, isRoleCode, thresholdInRange } from "../red-flag-rules.js";
import {
  KPI_CATEGORIES,
  KPI_CODE_PATTERN,
  KPI_DICTIONARY_STATUSES,
  KPI_DIRECTIONS,
  KPI_STATUSES,
  KPI_TEXT_LIMITS,
  KPI_UNITS,
  MONTHLY_AUDIENCE_PROBLEMS,
  PACK_AUDIENCES,
  QUERY_STATES,
  QUERY_TEXT_MAX,
  QUERY_TEXT_MIN,
  RELEASE_REASON_LIMITS,
  KPI_DEFINITION_KIND,
  isKpiCode,
  isMonth,
  targetInRange,
} from "../kpi-rules.js";
import { hold, optionalText, requiredText, uuid } from "./common.js";

export * from "../red-flag-rules.js";
export * from "../mis-rules.js";
export * from "../kpi-rules.js";
export { emptyRequest } from "./common.js";

const L = RED_FLAG_ITEM_LIMITS;

//
// THE MONTHLY MIS (slice 37). Also under /api/v1/mis. Month = "YYYY-MM". Pure rules and the KPI catalogue: ../kpi-rules.js (re-exported here).
//
//   GET  /mis/kpis                                  kpisAnswer { kpis: [Kpi] (catalogue order), youCan: { propose, sign } }                  [mis.kpi.read]
//   GET  /mis/kpis/:code/versions                   kpiCodeParams -> kpiVersionsAnswer { kpi: Kpi, versions: [DefinitionVersion] (newest first) }   [mis.kpi.read]
//   POST /mis/kpis/:code/proposals (IK)             kpiCodeParams + proposeKpiRequest -> 201 proposalAnswer { approvalId, code, formulaVersion }   [mis.kpi.propose]
//                                                   404 kpi_unknown; 409 kpi_proposal_pending; 422 kpi_definition_unchanged; 422 kpi_target_out_of_range { min, max, unit }
//                                                   (proposeKpiRequestFor(code) checks the target against the KPI's range; formulaVersion is set by the server)
//   POST /mis/monthly/packs/search                  packsSearchRequest -> packsAnswer { packs: [PackRow] (newest month first), nextCursor }   [mis.monthly.read / mis.monthly.manage]
//   GET  /mis/monthly/packs/:id                     packIdParams -> packAnswer                                                                [same; a pack not visible to the caller is 404 not_found]
//   POST /mis/monthly/packs/:id/release (IK)(RA)    packIdParams + releaseRequest -> 201 releaseAnswer                                        [mis.monthly.manage]
//                                                   409 monthly_pack_shadow; 409 monthly_pack_released
//   GET  /mis/monthly/setting                       monthlySettingAnswer                                                                      [mis.monthly.manage]
//   POST /mis/monthly/setting (IK)(RA)              monthlySettingRequest -> 201 monthlySettingAnswer                                         [mis.monthly.manage]
//                                                   422 monthly_audience_month_not_allowed { reason: MONTHLY_AUDIENCE_PROBLEMS }
//   POST /mis/scorecards/mine/search                myScorecardsSearchRequest -> scorecardsAnswer (the caller's own, newest month first)   [mis.scorecard.own]
//   POST /mis/scorecards/search                     scorecardsSearchRequest -> scorecardsAnswer (one pack, in the caller's scope)         [mis.monthly.manage, mis.scorecard.all, mis.scorecard.department]
//   GET  /mis/scorecards/:id                        scorecardIdParams -> scorecardAnswer                                                      [any of the four scorecard scopes; else 404 not_found]
//   POST /mis/scorecards/:id/queries (IK)           scorecardIdParams + raiseQueryRequest -> 201 queryAnswer                                  [mis.scorecard.own; 409 scorecard_query_closed; 409 scorecard_query_limit]
//   POST /mis/scorecard-queries/search              queriesSearchRequest -> queriesAnswer { queries: [QueryRow], nextCursor }                [mis.monthly.manage]
//   POST /mis/scorecard-queries/:id/answer (IK)     queryIdParams + answerQueryRequest -> 201 queryAnswer                                    [mis.monthly.manage; 409 scorecard_query_answered]
//
// Shared shapes (all strict; no patient data anywhere).
//   Target: { min, max } | null   Kpi: { code, label, category, unit, direction, formulaVersion, formulaKind, source, targetRange: Target, status: KPI_DICTIONARY_STATUSES,
//       current: DefinitionVersion | null (the signed version in force), pending: { approvalId, proposedBy: Person|null, proposedAt: instant } | null }
//   DefinitionVersion: { id, code, version (1, 2, ...), meaning, numerator: string|null, denominator: string|null, exclusions: string|null, target: integer|null (in the KPI's unit),
//       formulaVersion, reason: string|null, proposedBy: Person|null, signedBy: Person|null, signedAt: instant, approvalId: uuid|null (null for a version written by the platform seed) }
//   PackRow: { id, month, audience: SHADOW|LIVE, builtAt, late, releaseAt, releasedAt: instant|null, released: boolean, kpiCount, noNumberCount }
//   PackValue: { code, label, category (never SCORECARD), unit, direction, status: KPI_STATUSES, value: integer|null (a number only when SIGNED), numerator, denominator (integers or null),
//       definitionVersion: integer|null, target: integer|null, previousValue: integer|null (the month before's value in the same unit; null if none or not signed then) }
//   Release: { releasedAt, early: boolean (pressed by the MS before releaseAt), reason: string|null, releasedBy: Person|null (null for the job) }
//   packAnswer: { id, month, audience, builtAt, late, releaseAt, release: Release|null, summary: { kpiCount, noNumberCount }, values: [PackValue] (catalogue order), youCan: { release } }
//   ScorecardRow: { id, packId, month, doctor: Person, departmentName: string|null, released: boolean, releaseAt, releasedAt: instant|null, queryCount }
//   ScorecardValue: PackValue shape with category always SCORECARD
//   DepartmentValue: { code, label, unit, value: integer|null, numerator: integer|null, denominator: integer|null, doctorCount }
//   Query: { id, text, raisedAt, raisedBy: Person, answer: { id, text, answeredAt, answeredBy: Person } | null }
//   scorecardAnswer: { id, packId, month, doctor: Person, departmentName, builtAt, releaseAt, releasedAt: instant|null, released, values: [ScorecardValue],
//       department: { shown: boolean (false: fewer than 3 doctors), doctorCount, values: [DepartmentValue] (empty when not shown) },
//       queries: [Query] | null (null unless the caller is the doctor or the medical superintendent), youCan: { raiseQuery } }
//   queriesAnswer rows (QueryRow): Query + { scorecardId, month, doctor: Person, state: OPEN|ANSWERED }
//   Approval kind mis.kpi_definition: misKpiDefinitionPayload (what the signer signs).

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();
const severity = z.enum(SEVERITIES, { error: "Choose High, Medium or Low" });
export const LIVE_FROM_PROBLEMS = Object.freeze(["INVALID", "IN_THE_PAST"]);
export { LIVE_FROM_PROBLEM_TEXT };

/** A signal code in a path: well formed only (a well-formed code not in the catalogue is the server's 404 redflag_signal_unknown). */
export const codeParams = z.object({ code: z.string({ error: "Not a valid signal" }).regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, "Not a valid signal").max(60) }).strict();
export const digestIdParams = z.object({ id: uuid("Not a valid digest id") }).strict();

const roleCode = z
  .string({ error: "Choose the role" })
  .max(L.roleCodeMax, "Choose the role")
  .refine(isRoleCode, hold("Choose the role"));
/** Who a rule's flags go to, as a request: a role or one named person. */
export const ownerInput = z.discriminatedUnion(
  "kind",
  [z.object({ kind: z.literal("ROLE"), roleCode }).strict(), z.object({ kind: z.literal("STAFF"), staffId: uuid("Choose the person") }).strict()],
  { error: "Choose a role or a person as the owner" },
);

// ---- Requests
const baseVersion = z
  .object({
    basedOnVersion: z.int({ error: "Reload the rules: the version is missing" }).min(1, "Reload the rules: the version is missing").max(1_000_000, "Reload the rules: the version is missing"),
    threshold: z.int({ error: "Enter a whole number" }).min(0, "Enter a whole number from 0").max(1000, "That number is too big"),
    severity,
    owner: ownerInput,
    enabled: z.boolean({ error: "Choose on or off" }),
    reason: requiredText(L.reasonMax, L.reasonMin, `Write the reason (at least ${L.reasonMin} characters)`),
  })
  .strict();
/** POST /mis/red-flags/rules/:code/versions (IK)(RA). `basedOnVersion` is the version the form was opened on (a newer one is 409 redflag_rule_stale). Whether the threshold fits this signal's range is newVersionRequestFor(code). */
export const newVersionRequest = baseVersion;
/** The request checked against the signal's range (the server's 422 redflag_threshold_out_of_range). An unknown code refuses every threshold. */
export const newVersionRequestFor = (code) => baseVersion.refine((v) => thresholdInRange(code, v.threshold), { error: "That number is outside the allowed range for this red flag", path: ["threshold"] });

/** POST /mis/digests/search: the digests the caller may see, newest first. `audience` narrows to one (the president's answer is LIVE only whatever is asked). */
export const digestsSearchRequest = z.object({ audience: z.enum(DIGEST_AUDIENCES, { error: "Choose Shadow or Live" }).optional(), cursor }).strict();

/** POST /mis/digest-setting (IK)(RA): the date the president starts receiving the digest; today or later (422 digest_audience_date_not_allowed), with a reason. */
export const digestSettingRequest = z.object({ liveFrom: date, reason: requiredText(L.reasonMax, L.reasonMin, `Write the reason (at least ${L.reasonMin} characters)`) }).strict();

const RANGE_MESSAGE = `Choose the first date before the last, and at most ${NUMBERS_RANGE_DAYS} days`;
/** POST /mis/numbers/search: both dates required, at most 92 days counting both ends. */
export const numbersSearchRequest = z
  .object({ from: date, to: date })
  .strict()
  .refine((v) => rangeProblem(v.from, v.to, NUMBERS_RANGE_DAYS) === null, { error: RANGE_MESSAGE, path: ["to"] });

// ---- Answers
const id = z.string().uuid();
const instant = z.string().min(20).max(40);
const dateOut = z.string().refine(isDateOnly);
const int = z.int();
const person = z.object({ staffId: id, fullName: z.string().min(1).max(200) }).strict();
const unit = z.enum(MEASURE_UNITS);
const measureCode = z.enum(MEASURE_CODES);
const derivedCode = z.enum(DERIVED_CODES);

export const ownerAnswer = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ROLE"), roleCode: z.string().max(L.roleCodeMax), roleName: z.string().max(100), holders: z.array(person).max(3) }).strict(),
  z.object({ kind: z.literal("STAFF"), staffId: id, fullName: z.string().min(1).max(200) }).strict(),
]);

export const ruleVersion = z
  .object({
    id,
    code: z.string().max(60),
    version: z.int().min(1),
    threshold: z.int().min(0),
    severity: z.enum(SEVERITIES),
    owner: ownerAnswer,
    enabled: z.boolean(),
    validFrom: instant,
    reason: z.string().max(L.reasonMax).nullable(),
    createdBy: person.nullable(),
  })
  .strict();
export const ruleRow = z
  .object({
    code: z.string().max(60),
    label: z.string(),
    module: z.string(),
    thresholdUnit: z.enum(THRESHOLD_UNITS),
    min: z.int().min(0),
    max: z.int().min(0),
    defaultThreshold: z.int().min(0),
    linkKey: z.enum(RED_FLAG_LINK_KEYS),
    current: ruleVersion,
    history: z.array(ruleVersion).min(1),
  })
  .strict();
export const rulesAnswer = z.object({ rules: z.array(ruleRow), youCan: z.object({ manage: z.boolean() }).strict() }).strict();

export const flagItem = z
  .object({
    ref: z.string().min(1).max(L.refMax),
    label: z.string().min(1).max(L.labelMax),
    ownerStaffId: id.nullable(),
    ownerName: z.string().max(200).nullable(),
    since: z.union([dateOut, instant]),
    linkKey: z.enum(RED_FLAG_LINK_KEYS),
    linkId: id.nullable(),
  })
  .strict();
export const flag = z
  .object({
    code: z.string().max(60),
    label: z.string(),
    severity: z.enum(SEVERITIES),
    count: z.int().min(1),
    owner: ownerAnswer,
    rule: z.object({ id, version: z.int().min(1), validFrom: instant }).strict(),
    items: z.array(flagItem).max(L.itemsMax),
  })
  .strict();
export const nowAnswer = z.object({ checkedAt: instant, today: dateOut, flags: z.array(flag) }).strict();

export const restatement = z
  .object({ date: dateOut, code: measureCode, label: z.string(), unit, frozenValue: int.nullable(), newValue: int.nullable(), foundOn: dateOut })
  .strict();

export const digestRow = z.object({ id, date: dateOut, audience: z.enum(DIGEST_AUDIENCES), builtAt: instant, late: z.boolean(), flagCount: z.int().min(0), highCount: z.int().min(0) }).strict();
export const digestsAnswer = z.object({ digests: z.array(digestRow), nextCursor: z.string().nullable() }).strict();

export const digestNumbers = z
  .object({
    date: dateOut,
    measures: z.array(z.object({ code: measureCode, label: z.string(), unit, value: int.nullable(), averageTenths: int.nullable(), averageWhole: int.nullable() }).strict()),
    derived: z.array(z.object({ code: derivedCode, label: z.string(), tenthsPercent: int.nullable(), provisional: z.boolean(), signed: z.boolean() }).strict()),
  })
  .strict();
export const digestAnswer = z
  .object({ id, date: dateOut, audience: z.enum(DIGEST_AUDIENCES), builtAt: instant, late: z.boolean(), numbers: digestNumbers, restatements: z.array(restatement), flags: z.array(flag) })
  .strict();

export const digestSetting = z.object({ id, liveFrom: dateOut, reason: z.string().max(L.reasonMax), setAt: instant, setBy: person.nullable() }).strict();
export const digestSettingAnswer = z
  .object({ current: digestSetting.nullable(), history: z.array(digestSetting), audienceToday: z.enum(DIGEST_AUDIENCES) })
  .strict();

export const numbersAnswer = z
  .object({
    from: dateOut,
    to: dateOut,
    measures: z.array(z.object({ code: measureCode, label: z.string(), unit }).strict()),
    days: z.array(
      z
        .object({
          date: dateOut,
          frozen: z.boolean(),
          values: z.array(z.object({ code: measureCode, value: int.nullable(), restated: z.object({ newValue: int.nullable(), foundOn: dateOut }).strict().nullable() }).strict()),
          derived: z.array(z.object({ code: derivedCode, label: z.string(), tenthsPercent: int.nullable() }).strict()),
        })
        .strict(),
    ),
    restatements: z.array(restatement),
  })
  .strict();

/** GET /mis/red-flags/owner-options (mis.redflag.manage): who a rule can be given to. roles: every role, by name; staff: active staff and staff serving notice, by name (no patient data, no contact details). */
export const ownerOptionsAnswer = z
  .object({
    roles: z.array(z.object({ code: z.string().max(L.roleCodeMax), name: z.string().max(100) }).strict()),
    staff: z.array(z.object({ id, name: z.string().min(1).max(200), staffNumber: z.string().max(32), designation: z.string().max(100) }).strict()),
  })
  .strict();

// ======================================================================
// The monthly MIS (slice 37)
const KL = KPI_TEXT_LIMITS;
const month = z.string({ error: "Choose a month" }).refine(isMonth, hold("Choose a month"));
const monthOut = z.string().refine(isMonth);
const kpiCode = z.string().min(2).max(60);
const kpiStatus = z.enum(KPI_STATUSES);

export const kpiCodeParams = z.object({ code: z.string({ error: "Not a valid KPI" }).regex(KPI_CODE_PATTERN, "Not a valid KPI") }).strict();
export const packIdParams = z.object({ id: uuid("Not a valid pack id") }).strict();
export const scorecardIdParams = z.object({ id: uuid("Not a valid scorecard id") }).strict();
export const queryIdParams = z.object({ id: uuid("Not a valid query id") }).strict();

const meaning = requiredText(KL.meaningMax, KL.meaningMin, `Write what the KPI means (at least ${KL.meaningMin} characters)`);
const reasonText = requiredText(KL.reasonMax, KL.reasonMin, `Write the reason (at least ${KL.reasonMin} characters)`);
const targetValue = z.int({ error: "Enter a whole number" }).min(0, "Enter a whole number from 0").max(Number.MAX_SAFE_INTEGER, "That number is too big").nullable();
const baseProposal = z
  .object({
    meaning,
    numerator: optionalText(KL.numeratorMax),
    denominator: optionalText(KL.denominatorMax),
    exclusions: optionalText(KL.exclusionsMax),
    target: targetValue.default(null),
    reason: reasonText,
  })
  .strict();
/** POST /mis/kpis/:code/proposals (IK): the definition text, an optional target (a whole number in the KPI's unit), a reason. The server sets the formula version. */
export const proposeKpiRequest = baseProposal;
/** The request checked against the KPI's target range (the server's 422 kpi_target_out_of_range). An unknown code refuses every target. */
export const proposeKpiRequestFor = (code) => baseProposal.refine((v) => isKpiCode(code) && targetInRange(code, v.target), { error: "That target is outside the allowed range for this KPI", path: ["target"] });

/** The payload of the mis.kpi_definition approval: what the medical superintendent signs. Strict; the server builds it, the client never sends it. */
export const misKpiDefinitionPayload = z
  .object({
    code: kpiCode,
    label: z.string().min(1).max(200),
    meaning: z.string().min(KL.meaningMin).max(KL.meaningMax),
    numerator: z.string().max(KL.numeratorMax).nullable(),
    denominator: z.string().max(KL.denominatorMax).nullable(),
    exclusions: z.string().max(KL.exclusionsMax).nullable(),
    target: z.int().min(0).nullable(),
    formulaVersion: z.int().min(1),
    reason: z.string().min(KL.reasonMin).max(KL.reasonMax),
    unit: z.enum(KPI_UNITS),
    source: z.string().min(1).max(600),
  })
  .strict();
export { KPI_DEFINITION_KIND };

/** POST /mis/monthly/packs/search: the packs the caller may see, newest month first. */
export const packsSearchRequest = z.object({ audience: z.enum(PACK_AUDIENCES, { error: "Choose Shadow or Live" }).optional(), cursor }).strict();
/** POST /mis/monthly/packs/:id/release (IK)(RA): Release now, with a reason. */
export const releaseRequest = z.object({ reason: requiredText(RELEASE_REASON_LIMITS.max, RELEASE_REASON_LIMITS.min, `Write the reason (at least ${RELEASE_REASON_LIMITS.min} characters)`) }).strict();
/** POST /mis/monthly/setting (IK)(RA): the first month whose pack is LIVE; this month or later (422 monthly_audience_month_not_allowed), with a reason. */
export const monthlySettingRequest = z.object({ liveFromMonth: month, reason: reasonText }).strict();
/** POST /mis/scorecards/mine/search. */
export const myScorecardsSearchRequest = z.object({ cursor }).strict();
/** POST /mis/scorecards/search: the scorecards of one pack in the caller's scope. */
export const scorecardsSearchRequest = z.object({ packId: uuid("Choose a month"), cursor }).strict();
const queryText = requiredText(QUERY_TEXT_MAX, QUERY_TEXT_MIN, `Write at least ${QUERY_TEXT_MIN} characters (no patient names or numbers)`);
/** POST /mis/scorecards/:id/queries (IK): at most 500 characters; the form says not to write patient names or numbers. */
export const raiseQueryRequest = z.object({ text: queryText }).strict();
/** POST /mis/scorecard-queries/:id/answer (IK). */
export const answerQueryRequest = z.object({ text: queryText }).strict();
/** POST /mis/scorecard-queries/search: all, or only OPEN or ANSWERED. */
export const queriesSearchRequest = z.object({ state: z.enum(QUERY_STATES, { error: "Choose Open or Answered" }).optional(), cursor }).strict();

// ---- Answers
const targetRangeOut = z.object({ min: z.int(), max: z.int() }).strict().nullable();
export const definitionVersion = z
  .object({
    id,
    code: kpiCode,
    version: z.int().min(1),
    meaning: z.string().max(KL.meaningMax),
    numerator: z.string().max(KL.numeratorMax).nullable(),
    denominator: z.string().max(KL.denominatorMax).nullable(),
    exclusions: z.string().max(KL.exclusionsMax).nullable(),
    target: int.nullable(),
    formulaVersion: z.int().min(1),
    reason: z.string().max(KL.reasonMax).nullable(),
    proposedBy: person.nullable(),
    signedBy: person.nullable(),
    signedAt: instant,
    approvalId: id.nullable(),
  })
  .strict();
export const kpi = z
  .object({
    code: kpiCode,
    label: z.string().min(1).max(200),
    category: z.enum(KPI_CATEGORIES),
    unit: z.enum(KPI_UNITS),
    direction: z.enum(KPI_DIRECTIONS),
    formulaVersion: z.int().min(1),
    formulaKind: z.string().max(30),
    source: z.string().max(600),
    targetRange: targetRangeOut,
    status: z.enum(KPI_DICTIONARY_STATUSES),
    current: definitionVersion.nullable(),
    pending: z.object({ approvalId: id, proposedBy: person.nullable(), proposedAt: instant }).strict().nullable(),
  })
  .strict();
export const kpisAnswer = z.object({ kpis: z.array(kpi), youCan: z.object({ propose: z.boolean(), sign: z.boolean() }).strict() }).strict();
export const kpiVersionsAnswer = z.object({ kpi, versions: z.array(definitionVersion) }).strict();
export const proposalAnswer = z.object({ approvalId: id, code: kpiCode, formulaVersion: z.int().min(1) }).strict();

export const packRow = z
  .object({ id, month: monthOut, audience: z.enum(PACK_AUDIENCES), builtAt: instant, late: z.boolean(), releaseAt: instant, releasedAt: instant.nullable(), released: z.boolean(), kpiCount: z.int().min(0), noNumberCount: z.int().min(0) })
  .strict();
export const packsAnswer = z.object({ packs: z.array(packRow), nextCursor: z.string().nullable() }).strict();

const valueShape = {
  code: kpiCode,
  label: z.string().max(200),
  unit: z.enum(KPI_UNITS),
  direction: z.enum(KPI_DIRECTIONS),
  status: kpiStatus,
  value: int.nullable(),
  numerator: int.nullable(),
  denominator: int.nullable(),
  definitionVersion: z.int().min(1).nullable(),
  target: int.nullable(),
};
const noNumberWithoutValue = (v) => v.status === "SIGNED" || v.value === null;
export const packValue = z
  .object({ ...valueShape, category: z.enum(["ACTIVITY", "FINANCE", "QUALITY"]), previousValue: int.nullable() })
  .strict()
  .refine(noNumberWithoutValue, { error: "A number needs a signed definition" });
export const scorecardValue = z
  .object({ ...valueShape, category: z.literal("SCORECARD") })
  .strict()
  .refine(noNumberWithoutValue, { error: "A number needs a signed definition" });
export const release = z.object({ releasedAt: instant, early: z.boolean(), reason: z.string().max(RELEASE_REASON_LIMITS.max).nullable(), releasedBy: person.nullable() }).strict();
export const packAnswer = z
  .object({
    id,
    month: monthOut,
    audience: z.enum(PACK_AUDIENCES),
    builtAt: instant,
    late: z.boolean(),
    releaseAt: instant,
    release: release.nullable(),
    summary: z.object({ kpiCount: z.int().min(0), noNumberCount: z.int().min(0) }).strict(),
    values: z.array(packValue),
    youCan: z.object({ release: z.boolean() }).strict(),
  })
  .strict();
export const releaseAnswer = release.extend({ packId: id }).strict();

export const monthlySetting = z.object({ id, liveFromMonth: monthOut, reason: z.string().max(KL.reasonMax), setAt: instant, setBy: person.nullable() }).strict();
export const monthlySettingAnswer = z
  .object({ current: monthlySetting.nullable(), history: z.array(monthlySetting), nextPackMonth: monthOut, nextPackAudience: z.enum(PACK_AUDIENCES) })
  .strict();

export const scorecardRow = z
  .object({
    id,
    packId: id,
    month: monthOut,
    doctor: person,
    departmentName: z.string().max(200).nullable(),
    released: z.boolean(),
    releaseAt: instant,
    releasedAt: instant.nullable(),
    queryCount: z.int().min(0),
  })
  .strict();
export const scorecardsAnswer = z.object({ scorecards: z.array(scorecardRow), nextCursor: z.string().nullable() }).strict();

export const departmentValue = z
  .object({ code: kpiCode, label: z.string().max(200), unit: z.enum(KPI_UNITS), value: int.nullable(), numerator: int.nullable(), denominator: int.nullable(), doctorCount: z.int().min(0) })
  .strict();
export const scorecardQuery = z
  .object({
    id,
    text: z.string().min(QUERY_TEXT_MIN).max(QUERY_TEXT_MAX),
    raisedAt: instant,
    raisedBy: person,
    answer: z.object({ id, text: z.string().min(QUERY_TEXT_MIN).max(QUERY_TEXT_MAX), answeredAt: instant, answeredBy: person }).strict().nullable(),
  })
  .strict();
export const queryAnswer = scorecardQuery;
export const scorecardAnswer = z
  .object({
    id,
    packId: id,
    month: monthOut,
    doctor: person,
    departmentName: z.string().max(200).nullable(),
    builtAt: instant,
    releaseAt: instant,
    releasedAt: instant.nullable(),
    released: z.boolean(),
    values: z.array(scorecardValue),
    department: z.object({ shown: z.boolean(), doctorCount: z.int().min(0), values: z.array(departmentValue) }).strict(),
    queries: z.array(scorecardQuery).nullable(),
    youCan: z.object({ raiseQuery: z.boolean() }).strict(),
  })
  .strict();
export const queryRow = scorecardQuery.extend({ scorecardId: id, month: monthOut, doctor: person, state: z.enum(QUERY_STATES) }).strict();
export const queriesAnswer = z.object({ queries: z.array(queryRow), nextCursor: z.string().nullable() }).strict();
export { MONTHLY_AUDIENCE_PROBLEMS };
