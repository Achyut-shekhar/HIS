// Request schemas and answer shapes for housekeeping area schedules, biomedical waste, licences and the statutory calendar (Phase 2 slice 33, Facilities 3 to 5),
// shared by the API and the web app. Every request object is strict: an unknown key (a staff id on a self-service route, a state, a weight in grams, a number, a
// flag) is a 422. Dates are YYYY-MM-DD hospital dates; instants are ISO strings (UTC); ids are random UUIDs; weights travel as kilograms in TEXT with up to 3
// decimals (never a float) and come back as integer GRAMS (the screens print gramsToKg); no personal data in a URL or a log, and a search is a POST. There is no
// patient data in this slice. There is no money and no file upload (licence originals are recorded by where they are filed). The pure rules are
// ../facilities-compliance-rules.js (round states and windows, Late and Missed, the compliance counts, the waste weight conversion, the 48-hour flag, the 5%
// difference, the licence flags, the alert thresholds, both modes of a duty's next due date, the calendar builder); SQL that needs them mirrors them exactly and a
// test proves both agree. Slice 32's contract is ./facilities.js (its staffRef, unitRef and assetRef are reused here).
//
// ROUTES. All under /api/v1/facilities (the facilities module's router, mounted at /facilities). Permission in brackets; "any of" = one of them is enough;
// [login] = a logged-in user whose login is linked to a staff record (the staff id comes from the SESSION, never from the request; else 403 no_staff_record).
// "scope unit" = the server narrows by the caller's unit grants (a hospital-wide grant sees every unit); anything outside the caller's units, or unknown, is 404
// not_found and a list never shows another unit's rows. (IK) = the creating POST takes an Idempotency-Key header (requireIdempotencyKey(scope), scopes in
// FACILITIES_COMPLIANCE_IDEMPOTENCY_SCOPES). Searches and reports are POSTs and a list answers { <rows>, nextCursor } (nextCursor opaque, null at the end).
// A state action answers the changed record (so the screen needs no second call). Mount fixed words before :id (GET /licences/expired before GET /licences/:id,
// POST /licences/search before /licences/:id/..., POST /licences/renewals/:id/abandon before /licences/:id/...).
//
// Cleaning rounds and area schedules (E2)
//   GET   /facilities/cleaning/areas?unitId=&includeInactive=                  areas with their slots: areasQuery -> { areas: [AreaDetail] } (at most 500; active first)      [any of facilities.cleaning.read, facilities.cleaning.manage; scope unit]
//   POST  /facilities/cleaning/areas                                  (IK)  add an area: createAreaRequest -> 201 { area: AreaDetail }; 404 unknown unit; 409 duplicate (name in the unit)   [facilities.cleaning.manage]
//   GET   /facilities/cleaning/areas/:id                                      one area with its slots: { area: AreaDetail }                                                  [any of facilities.cleaning.read, facilities.cleaning.manage; scope unit]
//   PATCH /facilities/cleaning/areas/:id                                      rename, change the risk level, make inactive or active again: updateAreaRequest -> { area }; 409 conflict (stale version); 409 duplicate   [facilities.cleaning.manage]
//   POST  /facilities/cleaning/areas/:id/slots                        (IK)  add a slot: createSlotRequest -> 201 { slot: Slot, area: AreaDetail }; 409 area_inactive; 409 area_slot_limit { limit }   [facilities.cleaning.manage]
//   PATCH /facilities/cleaning/slots/:id                                      change a slot or make it inactive or active again: updateSlotRequest -> { slot, area }; 409 conflict (stale version); 409 area_slot_limit; 409 area_inactive   [facilities.cleaning.manage]
//   POST  /facilities/cleaning/rounds/search                                  today's (or yesterday's or the last week's) rounds in the caller's units: roundsSearchRequest -> { rounds: [Round], nextCursor }   [any of facilities.cleaning.read, facilities.cleaning.work, facilities.cleaning.request, facilities.cleaning.manage; scope unit]
//   GET   /facilities/cleaning/rounds/:id                                     one round: { round: Round }                                                                    [same; scope unit]
//   POST  /facilities/cleaning/rounds/:id/done                                DUE -> DONE with an optional note, server clock: doneRoundRequest -> { round }; 409 round_not_due; 409 round_window_not_open { opensAt }; 403 forbidden   [facilities.cleaning.work, scope unit]
//   POST  /facilities/cleaning/rounds/:id/inspect                             DONE -> PASSED or FAILED (a Fail makes a redo round): inspectRoundRequest -> { round, redo: Round | null }; 403 inspect_own_round; 409 round_not_due   [facilities.cleaning.manage]
//   POST  /facilities/cleaning/rounds/:id/cancel                              DUE -> CANCELLED with a reason: cancelRoundRequest -> { round }; 409 round_not_due                  [facilities.cleaning.manage]
//   POST  /facilities/cleaning/extra                                  (IK)  ask for an extra cleaning, due now: extraRequest -> 201 { round }; 404 unknown unit or area; 409 area_inactive   [any of facilities.cleaning.request (scope unit), facilities.cleaning.manage]
//   POST  /facilities/cleaning/compliance/report                              the compliance report: complianceReportRequest -> { report: ComplianceReport }                  [any of facilities.cleaning.read, facilities.cleaning.manage; scope unit]
//   GET   /facilities/cleaning/counts                                         the menu numbers: cleaningCountsAnswer { lateRounds, toInspect: done rounds of the last 7 days } (0 if not seen) [login]
//   GET   /facilities/cleaning/lookups                                        what the forms pick from: cleaningLookupsAnswer { units, areas } (active areas of the caller's units)   [any of facilities.cleaning.read, .work, .request, .manage]
//
// Biomedical waste (E3)
//   POST  /facilities/waste/entries                                   (IK)  record bags: createWasteEntryRequest -> 201 { entry: WasteEntry }; 404 unknown unit; 422 waste_date_not_allowed { reason }   [facilities.waste.record, scope unit (the in-charge: every unit)]
//   POST  /facilities/waste/entries/search                                    wasteEntriesSearchRequest -> { entries: [WasteEntry], nextCursor }                              [any of facilities.waste.read, facilities.waste.record; scope unit]
//   POST  /facilities/waste/entries/:id/correct                       (IK)  void with a reason and record the corrected entry, linked: correctWasteEntryRequest -> 201 { voided: WasteEntry, entry: WasteEntry };
//                                                                           409 waste_entry_handed_over; 403 waste_entry_not_yours; 409 conflict (already voided)              [facilities.waste.record, scope unit]
//   GET   /facilities/waste/waiting                                           waiting entries by unit and category, with age and the Over 48 hours flag: wasteWaitingAnswer { rows: [WaitingRow] }   [any of facilities.waste.read, facilities.waste.record; scope unit]
//   GET   /facilities/waste/operators?includeInactive=                        the authorised operators: operatorsQuery -> { operators: [WasteOperator] }                      [facilities.waste.handover]
//   POST  /facilities/waste/operators                                 (IK)  add an operator: createOperatorRequest -> 201 { operator }; 409 duplicate (authorisation number)   [facilities.waste.handover]
//   PATCH /facilities/waste/operators/:id                                     edit or make inactive: updateOperatorRequest -> { operator }; 409 conflict (stale version); 409 duplicate   [facilities.waste.handover]
//   POST  /facilities/waste/handovers                                 (IK)  hand over every waiting entry recorded before now (less those left out with a reason): createHandoverRequest -> 201 { handover: HandoverDetail };
//                                                                           409 operator_inactive; 409 operator_authorisation_ended { authorisedUntil }; 409 handover_empty                       [facilities.waste.handover]
//   POST  /facilities/waste/handovers/search                                  the handover log: handoverSearchRequest -> { handovers: [Handover], nextCursor }                   [facilities.waste.read, HOSPITAL-WIDE grant only: 403 otherwise]
//   GET   /facilities/waste/handovers/:id                                     one handover with its lines and entries, for printing: { handover: HandoverDetail }               [facilities.waste.read, HOSPITAL-WIDE grant only: 403 otherwise]
//   POST  /facilities/waste/handovers/:id/operator-weight                     add the weight the operator measured, once: operatorWeightRequest -> { handover }; 409 operator_weight_recorded   [facilities.waste.handover]
//   POST  /facilities/waste/report/daily                                      grams and bags by day, unit and category (up to 92 days): wasteDailyReportRequest -> wasteDailyReportAnswer   [facilities.waste.read; scope unit]
//   POST  /facilities/waste/report/monthly                                    totals by month and category for a calendar year: wasteMonthlyReportRequest -> wasteMonthlyReportAnswer   [facilities.waste.read; scope unit]
//   GET   /facilities/waste/counts                                            the menu numbers: wasteCountsAnswer { over48, waiting } (0 for what the caller may not see)       [login]
//   GET   /facilities/waste/lookups                                           wasteLookupsAnswer { units, operators } (operators only for facilities.waste.handover; active ones)   [any of facilities.waste.record, .read, .handover]
//
// Licences (E4)
//   POST  /facilities/licences                                        (IK)  add a licence, with its first term when given: createLicenceRequest -> 201 { licence: LicenceDetail }; 404 unknown unit, asset or owner; 422 owner_not_allowed   [facilities.licence.manage]
//   POST  /facilities/licences/search                                         licencesSearchRequest -> { licences: [LicenceSummary], nextCursor }                              [facilities.licence.read]
//   GET   /facilities/licences/expired                                        the licences that are expired today, longest expired first: expiredLicencesAnswer { licences: [ExpiredLicence] }   [facilities.licence.read]
//   GET   /facilities/licences/:id                                            one licence with its terms, renewals and alerts: { licence: LicenceDetail }                      [facilities.licence.read, or the owner with facilities.compliance.work]
//   PATCH /facilities/licences/:id                                            edit: updateLicenceRequest -> { licence }; 409 conflict (stale version); 409 licence_surrendered     [facilities.licence.manage]
//   POST  /facilities/licences/:id/owner                                      change the owner: changeOwnerRequest -> { licence }; 422 owner_not_allowed; 409 licence_surrendered   [facilities.licence.manage]
//   POST  /facilities/licences/:id/renewals                           (IK)  start a renewal: startRenewalRequest -> 201 { licence }; 409 renewal_open { renewalId }; 409 licence_surrendered; 403 not_owner   [owner with facilities.compliance.work, or facilities.licence.manage]
//   POST  /facilities/licences/:id/terms                              (IK)  record a new term (a renewal done, or a first term); closes the open renewal in the same transaction: recordTermRequest -> 201 { licence };
//                                                                           409 term_overlaps; 409 licence_surrendered; 403 not_owner                                          [owner with facilities.compliance.work, or facilities.licence.manage]
//   POST  /facilities/licences/renewals/:id/abandon                           abandon an open renewal with a reason: abandonRenewalRequest -> { licence }; 409 renewal_not_open; 403 not_owner   [owner with facilities.compliance.work, or facilities.licence.manage]
//   POST  /facilities/licences/:id/surrender                                  surrender with a reason; it leaves every alert list: surrenderLicenceRequest -> { licence }; 409 licence_surrendered   [facilities.licence.manage]
//
// Statutory duties (E5)
//   POST  /facilities/duties                                          (IK)  add a duty: createDutyRequest -> 201 { duty: DutyDetail }; 404 unknown unit, asset or owner; 422 owner_not_allowed   [facilities.licence.manage]
//   POST  /facilities/duties/search                                           dutiesSearchRequest -> { duties: [DutySummary], nextCursor }                                     [facilities.licence.read]
//   GET   /facilities/duties/:id                                              one duty with its history of done records and its alerts: { duty: DutyDetail }                    [facilities.licence.read, or the owner with facilities.compliance.work]
//   PATCH /facilities/duties/:id                                              edit: updateDutyRequest -> { duty }; 409 conflict (stale version); 409 duty_inactive                [facilities.licence.manage]
//   POST  /facilities/duties/:id/owner                                        change the owner: changeOwnerRequest -> { duty }; 422 owner_not_allowed; 409 duty_inactive        [facilities.licence.manage]
//   POST  /facilities/duties/:id/done                                 (IK)  record the duty done; the next due date moves in the same transaction (a Once duty becomes complete): recordDutyDoneRequest -> 201 { duty };
//                                                                           422 duty_done_not_allowed { reason }; 409 duty_inactive; 403 not_owner                              [owner with facilities.compliance.work, or facilities.licence.manage]
//   POST  /facilities/duties/:id/deactivate                                   make inactive with a reason: deactivateDutyRequest -> { duty }; 409 duty_inactive                  [facilities.licence.manage]
//
// The statutory calendar, alerts and my items (E5, E6)
//   POST  /facilities/compliance/calendar                                     calendarRequest -> calendarAnswer { from, to, items: [CalendarItem] } (the screen groups by month with groupByMonth)   [facilities.licence.read]
//   POST  /facilities/compliance/alerts/search                                alertsSearchRequest -> { alerts: [Alert], nextCursor }; a caller with only facilities.compliance.work sees only their own   [any of facilities.licence.read, facilities.compliance.work]
//   GET   /facilities/compliance/mine                                         the licences and duties the caller owns, with their flags: mineAnswer { items: [MyItem] }          [facilities.compliance.work]
//   GET   /facilities/compliance/counts                                       the menu numbers: complianceCountsAnswer { openAlerts, mine } (0 for what the caller may not see)   [login]
//   GET   /facilities/compliance/lookups                                      complianceLookupsAnswer { owners, units }: owners are active staff who hold facilities.compliance.work or facilities.licence.manage   [any of facilities.licence.manage, facilities.licence.read]
//   POST  /facilities/compliance/lookups/assets                               an asset picker for a licence or duty: assetPickerRequest -> { assets: [AssetRef] } (active, not retired; at most 50)   [facilities.licence.manage]
//
// CONTRACT NOTES. The screens read the youCan flags of a record, never guess from permissions. Late, the Over 48 hours flag, the difference flag, every licence and
// duty flag and the open alerts are computed on read from the shared rules, so a screen is right even when a job is late. The jobs are facilities.cleaning_rounds
// (00:05: makes the day's rounds, marks earlier DUE rounds MISSED) and facilities.compliance_alerts (00:20: writes the alert rows); nobody is messaged (FB21).
// Weights in requests are kilograms in text ("2.5", "0.125"); in answers they are integer grams. The Idempotency-Key makes a repeated creating POST answer the
// first answer. The digest (Quality and governance) reads expiredLicencesOn(tx, date) and overdueDutiesOn(tx, date) from the facilities module's index.js.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ALERT_SUBJECT_KINDS,
  ALERT_THRESHOLDS,
  APPLICATION_REF_MAX,
  APPLICATION_REF_MIN,
  AREA_NAME_MAX,
  AREA_NAME_MIN,
  AUTHORISATION_NO_MAX,
  AUTHORISATION_NO_MIN,
  AUTHORITY_MAX,
  AUTHORITY_MIN,
  CLEAN_REASON_MAX,
  CLEAN_REASON_MIN,
  COLLECTOR_NAME_MAX,
  COLLECTOR_NAME_MIN,
  COMPLIANCE_NOTE_MAX,
  COMPLIANCE_NOTE_MIN,
  COMPLIANCE_REASON_MAX,
  COMPLIANCE_REASON_MIN,
  DUTY_FLAGS,
  DUTY_KINDS,
  DUTY_LEAD_DEFAULT,
  DUTY_LEAD_MAX,
  DUTY_LEAD_MIN,
  DUTY_FREQUENCY_MAX_MONTHS,
  DUTY_FREQUENCY_MIN_MONTHS,
  DUTY_MODES,
  DUTY_NAME_MAX,
  DUTY_NAME_MIN,
  DUTY_REFERENCE_MAX,
  DUTY_REFERENCE_MIN,
  EXTRA_URGENCIES,
  EVERY_DAY_MASK,
  FILED_AT_MAX,
  FILED_AT_MIN,
  INSPECTION_RESULTS,
  LICENCE_FLAGS,
  LICENCE_KINDS,
  LICENCE_LEAD_DEFAULT,
  LICENCE_LEAD_MAX,
  LICENCE_LEAD_MIN,
  LICENCE_NAME_MAX,
  LICENCE_NAME_MIN,
  LICENCE_NUMBER_MAX,
  LICENCE_NUMBER_MIN,
  LICENCE_STATES,
  MANIFEST_NO_MAX,
  MANIFEST_NO_MIN,
  NOTE_MAX,
  NO_EXPIRY_REASON_MAX,
  NO_EXPIRY_REASON_MIN,
  OPERATOR_NAME_MAX,
  OPERATOR_NAME_MIN,
  PHONE_PATTERN,
  REPORT_GROUPS,
  REPORT_MAX_DAYS,
  RISK_LEVELS,
  ROUND_KINDS,
  ROUND_STATES,
  SLOT_KINDS,
  VEHICLE_NO_MAX,
  VEHICLE_NO_MIN,
  WASTE_CATEGORIES,
  WASTE_ENTRY_FLAGS,
  WASTE_ENTRY_STATUSES,
  WASTE_REASON_MAX,
  WASTE_REASON_MIN,
  WINDOW_MAX_MINUTES,
  WINDOW_MIN_MINUTES,
  calendarRangeProblem,
  dateRangeProblem,
  isTimeOfDay,
  isWasteBags,
  isWasteGrams,
  kgToGrams,
  termProblem,
} from "../facilities-compliance-rules.js";
import { hold, orNull, requiredText, rowVersion, searchText, textOrNull, uuid } from "./common.js";
import { assetRef, staffRef, unitRef } from "./facilities.js";

export * from "../facilities-compliance-rules.js";
export { assetRef, staffRef, unitRef };

// ---- Permissions each kind of route needs (the router uses these; the screens read them)
export const FACILITIES_COMPLIANCE_PERMISSIONS = Object.freeze({
  cleaningRead: "facilities.cleaning.read",
  cleaningManage: "facilities.cleaning.manage",
  cleaningWork: "facilities.cleaning.work",
  cleaningRequest: "facilities.cleaning.request",
  wasteRecord: "facilities.waste.record",
  wasteRead: "facilities.waste.read",
  wasteHandover: "facilities.waste.handover",
  licenceRead: "facilities.licence.read",
  licenceManage: "facilities.licence.manage",
  complianceWork: "facilities.compliance.work",
});

/** The Idempotency-Key scopes of the creating POSTs (requireIdempotencyKey(scope)). */
export const FACILITIES_COMPLIANCE_IDEMPOTENCY_SCOPES = Object.freeze([
  "facilities.clean_area",
  "facilities.clean_slot",
  "facilities.clean_extra",
  "facilities.waste_entry",
  "facilities.waste_correction",
  "facilities.waste_operator",
  "facilities.waste_handover",
  "facilities.licence",
  "facilities.licence_renewal",
  "facilities.licence_term",
  "facilities.duty",
  "facilities.duty_done",
]);

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
/** A date a licence or duty can really have: 1900 to 2199 (a year typed wrong, such as 9999, would break the nightly alerts and the fixed-date steps). */
const NEAR_MESSAGE = "Enter a date from 1900 to 2199";
const nearDate = date.refine((d) => d >= "1900-01-01" && d <= "2199-12-31", hold(NEAR_MESSAGE));
const idParams = (what) => z.object({ id: uuid(`Not a valid ${what} id`) }).strict();
const unitId = uuid("Choose the unit");
const areaId = uuid("Choose the area");
const staffId = uuid("Choose the person");
const assetId = uuid("Choose the asset");
// A cursor carries a few sort keys and an id (base64 of a little JSON): longer than the shared 100-character list cursor.
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();
const flagBool = z.boolean({ error: "Choose yes or no" });
const queryBool = z.enum(["true", "false"], { error: "Choose true or false" }).transform((v) => v === "true");
const reasonOf = (min, max, what = "the reason") => requiredText(max, min, `Write ${what} (at least ${min} characters)`);
const cleanReason = reasonOf(CLEAN_REASON_MIN, CLEAN_REASON_MAX);
const wasteReason = reasonOf(WASTE_REASON_MIN, WASTE_REASON_MAX);
const complianceReason = reasonOf(COMPLIANCE_REASON_MIN, COMPLIANCE_REASON_MAX);
const rangeRefine = (r) => dateRangeProblem(r.from, r.to) === null;
const RANGE_MESSAGE = `Choose dates up to ${REPORT_MAX_DAYS} days apart, the first not after the last`;

// ---- Params
export const areaIdParams = idParams("area");
export const slotIdParams = idParams("slot");
export const roundIdParams = idParams("round");
export const wasteEntryIdParams = idParams("waste entry");
export const operatorIdParams = idParams("operator");
export const handoverIdParams = idParams("handover");
export const licenceIdParams = idParams("licence");
export const renewalIdParams = idParams("renewal");
export const dutyIdParams = idParams("duty");

// ---- Cleaning: areas and slots
/** GET /facilities/cleaning/areas?unitId=&includeInactive=true|false (default false). */
export const areasQuery = z.object({ unitId: unitId.optional(), includeInactive: queryBool.optional() }).strict();
/** POST /facilities/cleaning/areas: a name unique within the unit (a repeat is 409 duplicate). New areas are active. */
export const createAreaRequest = z
  .object({
    unitId,
    name: requiredText(AREA_NAME_MAX, AREA_NAME_MIN, `Write the area's name (at least ${AREA_NAME_MIN} characters), for example Patient bays`),
    riskLevel: z.enum(RISK_LEVELS, { error: "Choose High, Moderate or Low" }),
  })
  .strict();
/** PATCH /facilities/cleaning/areas/:id: the version shown and at least one change. The unit never changes. */
export const updateAreaRequest = z
  .object({
    version: rowVersion,
    name: requiredText(AREA_NAME_MAX, AREA_NAME_MIN, `Write the area's name (at least ${AREA_NAME_MIN} characters)`).optional(),
    riskLevel: z.enum(RISK_LEVELS, { error: "Choose High, Moderate or Low" }).optional(),
    active: flagBool.optional(),
  })
  .strict()
  .refine((r) => r.name !== undefined || r.riskLevel !== undefined || r.active !== undefined, { error: "Change at least one thing", path: ["name"] });
const timeOfDay = z.string({ error: "Enter the time as HH:MM" }).refine(isTimeOfDay, hold("Enter the time as HH:MM, for example 06:30"));
const slotKind = z.enum(SLOT_KINDS, { error: "Choose Routine or Deep cleaning" });
const weekdayMask = z
  .int({ error: "Choose the days" })
  .min(1, hold("Choose at least one day"))
  .max(127, hold("Choose the days"));
const windowMinutes = z
  .int({ error: `Enter whole minutes from ${WINDOW_MIN_MINUTES} to ${WINDOW_MAX_MINUTES}` })
  .min(WINDOW_MIN_MINUTES, hold(`Enter ${WINDOW_MIN_MINUTES} to ${WINDOW_MAX_MINUTES} minutes`))
  .max(WINDOW_MAX_MINUTES, hold(`Enter ${WINDOW_MIN_MINUTES} to ${WINDOW_MAX_MINUTES} minutes`));
/** POST /facilities/cleaning/areas/:id/slots: weekdayMask bit 0 Monday to bit 6 Sunday (127 every day); windowMinutes defaults by kind (60 routine, 240 deep). A new slot makes its first rounds the next day. */
export const createSlotRequest = z
  .object({ timeOfDay, kind: slotKind, weekdayMask: weekdayMask.default(EVERY_DAY_MASK), windowMinutes: windowMinutes.optional() })
  .strict();
/** PATCH /facilities/cleaning/slots/:id: applies from the next day's rounds. */
export const updateSlotRequest = z
  .object({ version: rowVersion, timeOfDay: timeOfDay.optional(), kind: slotKind.optional(), weekdayMask: weekdayMask.optional(), windowMinutes: windowMinutes.optional(), active: flagBool.optional() })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== "version" && r[k] !== undefined), { error: "Change at least one thing", path: ["timeOfDay"] });

// ---- Cleaning: rounds
export const ROUND_DAYS = Object.freeze(["TODAY", "YESTERDAY", "LAST_7_DAYS"]);
export const ROUND_QUEUES = Object.freeze(["ALL", "LATE", "TO_INSPECT"]);
/** POST /facilities/cleaning/rounds/search: day (default TODAY; LAST_7_DAYS = today and the six days before), filters, and queue: LATE = Late now, TO_INSPECT = DONE and not inspected. */
export const roundsSearchRequest = z
  .object({
    day: z.enum(ROUND_DAYS, { error: "Choose Today, Yesterday or Last 7 days" }).default("TODAY"),
    unitId: unitId.optional(),
    areaId: areaId.optional(),
    state: z.enum(ROUND_STATES, { error: "Choose a state" }).optional(),
    kind: z.enum(ROUND_KINDS, { error: "Choose a kind" }).optional(),
    queue: z.enum(ROUND_QUEUES, { error: "Choose All, Late or Waiting for inspection" }).default("ALL"),
    cursor,
  })
  .strict();
/** POST /facilities/cleaning/rounds/:id/done: the done time is the server's clock. */
export const doneRoundRequest = z.object({ note: textOrNull(NOTE_MAX, 3).default(null) }).strict();
/** POST /facilities/cleaning/rounds/:id/inspect: a Fail needs a reason of 5 to 300 characters; a Pass carries none. */
export const inspectRoundRequest = z
  .object({ result: z.enum(INSPECTION_RESULTS, { error: "Choose Pass or Fail" }), reason: textOrNull(CLEAN_REASON_MAX).default(null) })
  .strict()
  .refine((r) => r.result === "PASS" || (r.reason !== null && r.reason.length >= CLEAN_REASON_MIN), { error: `Write why it failed (at least ${CLEAN_REASON_MIN} characters)`, path: ["reason"] })
  .refine((r) => r.result === "FAIL" || r.reason === null, { error: "A pass takes no reason", path: ["reason"] });
/** POST /facilities/cleaning/rounds/:id/cancel. */
export const cancelRoundRequest = z.object({ reason: cleanReason }).strict();
/** POST /facilities/cleaning/extra: urgent window 30 minutes, normal 120 (FB5). Do not write patient names in the reason. */
export const extraRequest = z
  .object({
    unitId,
    areaId,
    urgency: z.enum(EXTRA_URGENCIES, { error: "Choose Urgent or Normal" }),
    reason: requiredText(CLEAN_REASON_MAX, CLEAN_REASON_MIN, `Say why (at least ${CLEAN_REASON_MIN} characters), for example Blood spill near bed 4. Do not write patient names.`),
  })
  .strict();
/** POST /facilities/cleaning/compliance/report: up to 92 days; groupBy AREA | DAY | WEEK (rows start on a Monday) | RANGE. */
export const complianceReportRequest = z
  .object({ unitId: unitId.optional(), from: date, to: date, groupBy: z.enum(REPORT_GROUPS, { error: "Choose by area, day, week or the whole range" }).default("AREA") })
  .strict()
  .refine(rangeRefine, { error: RANGE_MESSAGE, path: ["to"] });

// ---- Waste
const weightKg = z
  .string({ error: "Write the weight in kilograms, for example 2.5" })
  .refine((s) => {
    const r = kgToGrams(s);
    return r.ok && isWasteGrams(r.grams);
  }, hold("Write the weight in kilograms with up to 3 decimals, from 0.001 to 200"));
const bags = z
  .int({ error: "Enter the number of bags, 1 to 999" })
  .refine(isWasteBags, hold("Enter the number of bags, 1 to 999"));
const wasteCategory = z.enum(WASTE_CATEGORIES, { error: "Choose Yellow, Red, White or Blue" });
/** POST /facilities/waste/entries: the date is today, or yesterday until 10:00 hospital time (the server checks the clock: 422 waste_date_not_allowed). */
export const createWasteEntryRequest = z.object({ unitId, date, category: wasteCategory, bags, weightKg }).strict();
/** POST /facilities/waste/entries/:id/correct: the entry is voided with the reason and a new one is recorded with these values (same unit and date). */
export const correctWasteEntryRequest = z.object({ reason: wasteReason, category: wasteCategory, bags, weightKg }).strict();
/** POST /facilities/waste/entries/search: from and to together (up to 92 days) or neither; status default WAITING. */
export const wasteEntriesSearchRequest = z
  .object({
    unitId: unitId.optional(),
    category: wasteCategory.optional(),
    status: z.enum(["ALL", ...WASTE_ENTRY_STATUSES], { error: "Choose a status" }).default("WAITING"),
    over48Only: flagBool.optional(),
    from: date.optional(),
    to: date.optional(),
    cursor,
  })
  .strict()
  .refine((r) => (r.from === undefined) === (r.to === undefined), { error: "Choose both dates or neither", path: ["to"] })
  .refine((r) => r.from === undefined || rangeRefine(r), { error: RANGE_MESSAGE, path: ["to"] });
/** GET /facilities/waste/operators?includeInactive=true|false (default false). */
export const operatorsQuery = z.object({ includeInactive: queryBool.optional() }).strict();
const phone = orNull(z.string({ error: "Enter a phone number" }).overwrite((s) => s.trim()).refine((s) => PHONE_PATTERN.test(s), hold("Enter a phone number, digits only (a + at the start is allowed)")));
const operatorFields = {
  name: requiredText(OPERATOR_NAME_MAX, OPERATOR_NAME_MIN, `Write the operator's name (at least ${OPERATOR_NAME_MIN} characters)`),
  authorisationNo: requiredText(AUTHORISATION_NO_MAX, AUTHORISATION_NO_MIN, `Write the authorisation number given by the pollution control board (at least ${AUTHORISATION_NO_MIN} characters)`),
  authorisedUntil: date,
};
/** POST /facilities/waste/operators: the authorisation number is unique (a repeat is 409 duplicate). */
export const createOperatorRequest = z.object({ ...operatorFields, phone: phone.default(null) }).strict();
/** PATCH /facilities/waste/operators/:id. */
export const updateOperatorRequest = z
  .object({ version: rowVersion, name: operatorFields.name.optional(), authorisationNo: operatorFields.authorisationNo.optional(), authorisedUntil: date.optional(), phone: phone.optional(), active: flagBool.optional() })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== "version" && r[k] !== undefined), { error: "Change at least one thing", path: ["name"] });
/** POST /facilities/waste/handovers: takes every entry waiting that was recorded before the handover starts, less the leftOut ones (each with a reason; they stay waiting). */
export const createHandoverRequest = z
  .object({
    operatorId: uuid("Choose the operator"),
    vehicleNo: requiredText(VEHICLE_NO_MAX, VEHICLE_NO_MIN, `Write the vehicle number (at least ${VEHICLE_NO_MIN} characters)`),
    collectorName: requiredText(COLLECTOR_NAME_MAX, COLLECTOR_NAME_MIN, "Write the collector's name"),
    manifestNo: textOrNull(MANIFEST_NO_MAX, MANIFEST_NO_MIN).default(null),
    leftOut: z.array(z.object({ entryId: uuid("Choose the entry"), reason: wasteReason }).strict()).max(500, "Too many entries left out").default([]),
  })
  .strict()
  .refine((r) => new Set(r.leftOut.map((l) => l.entryId)).size === r.leftOut.length, { error: "An entry is left out twice", path: ["leftOut"] });
/** POST /facilities/waste/handovers/search: from and to together (up to 92 days) or neither; differenceOnly = only those flagged over 5%. */
export const handoverSearchRequest = z
  .object({ from: date.optional(), to: date.optional(), operatorId: uuid("Choose the operator").optional(), differenceOnly: flagBool.optional(), cursor })
  .strict()
  .refine((r) => (r.from === undefined) === (r.to === undefined), { error: "Choose both dates or neither", path: ["to"] })
  .refine((r) => r.from === undefined || rangeRefine(r), { error: RANGE_MESSAGE, path: ["to"] });
/** POST /facilities/waste/handovers/:id/operator-weight: the weight the operator measured for the whole handover, once (a positive amount; the shape allows up to 999999.999 kg). */
export const operatorWeightRequest = z
  .object({ weightKg: z.string({ error: "Write the weight in kilograms, for example 125.5" }).refine((s) => {
    const r = kgToGrams(s);
    return r.ok && r.grams >= 1;
  }, hold("Write the weight in kilograms with up to 3 decimals, more than 0")) })
  .strict();
/** POST /facilities/waste/report/daily: up to 92 days; scoped to the caller's units. */
export const wasteDailyReportRequest = z
  .object({ from: date, to: date, unitId: unitId.optional() })
  .strict()
  .refine(rangeRefine, { error: RANGE_MESSAGE, path: ["to"] });
/** POST /facilities/waste/report/monthly: a calendar year (January to December of the hospital's dates). */
export const wasteMonthlyReportRequest = z
  .object({ year: z.int({ error: "Choose the year" }).min(2000, hold("Choose the year")).max(2100, hold("Choose the year")), unitId: unitId.optional() })
  .strict();

// ---- Licences
const licenceKind = z.enum(LICENCE_KINDS, { error: "Choose the kind of licence" });
const ownerId = staffId;
const leadDaysOf = (min, max) =>
  z
    .int({ error: `Enter whole days from ${min} to ${max}` })
    .min(min, hold(`Enter ${min} to ${max} days`))
    .max(max, hold(`Enter ${min} to ${max} days`));
const licenceLead = leadDaysOf(LICENCE_LEAD_MIN, LICENCE_LEAD_MAX);
const termFields = {
  licenceNumber: requiredText(LICENCE_NUMBER_MAX, LICENCE_NUMBER_MIN, "Write the licence number"),
  validFrom: nearDate,
  validUntil: orNull(nearDate).default(null),
  noExpiryReason: textOrNull(NO_EXPIRY_REASON_MAX, NO_EXPIRY_REASON_MIN).default(null),
  filedAt: requiredText(FILED_AT_MAX, FILED_AT_MIN, `Write where the original is filed (at least ${FILED_AT_MIN} characters), for example Admin office, cabinet 2, file L-14`),
};
const termOk = (t) => termProblem(t) === null;
const TERM_MESSAGE = `Choose a valid-until date on or after the valid-from date, or leave it empty and say why the licence has no expiry (at least ${NO_EXPIRY_REASON_MIN} characters)`;
/** One term of validity (also the optional firstTerm of a new licence). With no validUntil, noExpiryReason is required; with one, it is refused. */
export const termRequest = z.object(termFields).strict().refine(termOk, { error: TERM_MESSAGE, path: ["validUntil"] });
/** POST /facilities/licences. */
export const createLicenceRequest = z
  .object({
    kind: licenceKind,
    name: requiredText(LICENCE_NAME_MAX, LICENCE_NAME_MIN, `Write the licence's name (at least ${LICENCE_NAME_MIN} characters)`),
    authority: requiredText(AUTHORITY_MAX, AUTHORITY_MIN, `Write the issuing authority (at least ${AUTHORITY_MIN} characters)`),
    unitId: orNull(unitId).default(null),
    assetId: orNull(assetId).default(null),
    ownerId: orNull(ownerId).default(null),
    renewalLeadDays: licenceLead.default(LICENCE_LEAD_DEFAULT),
    firstTerm: termRequest.nullable().default(null),
  })
  .strict();
/** POST /facilities/licences/search: q searches the licence's name; flag EXPIRED gives the Expired tab. */
export const licencesSearchRequest = z
  .object({
    q: searchText.optional(),
    kind: licenceKind.optional(),
    ownerId: ownerId.optional(),
    flag: z.enum(LICENCE_FLAGS, { error: "Choose a flag" }).optional(),
    state: z.enum(LICENCE_STATES, { error: "Choose Active or Surrendered" }).optional(),
    cursor,
  })
  .strict();
/** PATCH /facilities/licences/:id: the version shown and at least one change; unitId and assetId may be set to null. The owner changes only through POST .../owner. */
export const updateLicenceRequest = z
  .object({
    version: rowVersion,
    kind: licenceKind.optional(),
    name: requiredText(LICENCE_NAME_MAX, LICENCE_NAME_MIN, `Write the licence's name (at least ${LICENCE_NAME_MIN} characters)`).optional(),
    authority: requiredText(AUTHORITY_MAX, AUTHORITY_MIN, `Write the issuing authority (at least ${AUTHORITY_MIN} characters)`).optional(),
    unitId: orNull(unitId).optional(),
    assetId: orNull(assetId).optional(),
    renewalLeadDays: licenceLead.optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== "version" && r[k] !== undefined), { error: "Change at least one thing", path: ["name"] });
/** POST /facilities/licences/:id/owner and POST /facilities/duties/:id/owner: the person must hold facilities.compliance.work or facilities.licence.manage (else 422 owner_not_allowed). */
export const changeOwnerRequest = z.object({ ownerId }).strict();
/** POST /facilities/licences/:id/renewals: the date applied is not in the future (the server checks the date). */
export const startRenewalRequest = z
  .object({
    appliedOn: date,
    applicationRef: requiredText(APPLICATION_REF_MAX, APPLICATION_REF_MIN, `Write the application reference (at least ${APPLICATION_REF_MIN} characters)`),
    note: textOrNull(COMPLIANCE_NOTE_MAX, COMPLIANCE_NOTE_MIN).default(null),
  })
  .strict();
/** POST /facilities/licences/:id/terms: the same fields as termRequest. A term that overlaps another of the licence is 409 term_overlaps. */
export const recordTermRequest = termRequest;
/** POST /facilities/licences/renewals/:id/abandon. */
export const abandonRenewalRequest = z.object({ reason: complianceReason }).strict();
/** POST /facilities/licences/:id/surrender. */
export const surrenderLicenceRequest = z.object({ reason: complianceReason }).strict();

// ---- Duties
const dutyKind = z.enum(DUTY_KINDS, { error: "Choose the kind of duty" });
const frequencyMonths = orNull(
  z
    .int({ error: `Enter whole months from ${DUTY_FREQUENCY_MIN_MONTHS} to ${DUTY_FREQUENCY_MAX_MONTHS}, or leave it empty for Once` })
    .min(DUTY_FREQUENCY_MIN_MONTHS, hold(`Enter ${DUTY_FREQUENCY_MIN_MONTHS} to ${DUTY_FREQUENCY_MAX_MONTHS} months`))
    .max(DUTY_FREQUENCY_MAX_MONTHS, hold(`Enter ${DUTY_FREQUENCY_MIN_MONTHS} to ${DUTY_FREQUENCY_MAX_MONTHS} months`)),
);
const dutyMode = z.enum(DUTY_MODES, { error: "Choose From the date done or Fixed dates" });
const dutyName = requiredText(DUTY_NAME_MAX, DUTY_NAME_MIN, `Write the duty's name (at least ${DUTY_NAME_MIN} characters), for example Fire drill`);
const dutyLead = leadDaysOf(DUTY_LEAD_MIN, DUTY_LEAD_MAX);
/**
 * POST /facilities/duties: frequencyMonths null = Once (a Once duty takes mode FROM_DONE, the default). firstDueOn is the first due date (it may be in the past: the
 * duty is then overdue at once); in FIXED mode every later due date steps from it by whole frequencies, so a return due on the 31st stays on the month's end.
 */
export const createDutyRequest = z
  .object({
    name: dutyName,
    kind: dutyKind,
    unitId: orNull(unitId).default(null),
    assetId: orNull(assetId).default(null),
    ownerId: orNull(ownerId).default(null),
    leadDays: dutyLead.default(DUTY_LEAD_DEFAULT),
    frequencyMonths,
    mode: dutyMode.default("FROM_DONE"),
    firstDueOn: nearDate,
  })
  .strict()
  .refine((r) => r.frequencyMonths !== null || r.mode === "FROM_DONE", { error: "A duty done once has no fixed dates", path: ["mode"] });
/** POST /facilities/duties/search. */
export const dutiesSearchRequest = z
  .object({
    q: searchText.optional(),
    kind: dutyKind.optional(),
    ownerId: ownerId.optional(),
    unitId: unitId.optional(),
    flag: z.enum(DUTY_FLAGS, { error: "Choose Overdue or Due soon" }).optional(),
    active: z.enum(["ALL", "ACTIVE", "INACTIVE"], { error: "Choose All, Active or Inactive" }).default("ACTIVE"),
    cursor,
  })
  .strict();
/**
 * PATCH /facilities/duties/:id: the version shown and at least one change. dueOn corrects the NEXT due date (and becomes the start of the fixed-date steps).
 * The owner changes only through POST .../owner; making it inactive is POST .../deactivate.
 */
export const updateDutyRequest = z
  .object({
    version: rowVersion,
    name: dutyName.optional(),
    kind: dutyKind.optional(),
    unitId: orNull(unitId).optional(),
    assetId: orNull(assetId).optional(),
    leadDays: dutyLead.optional(),
    frequencyMonths: frequencyMonths.optional(),
    mode: dutyMode.optional(),
    dueOn: nearDate.optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== "version" && r[k] !== undefined), { error: "Change at least one thing", path: ["name"] });
/** POST /facilities/duties/:id/done: the date done is not in the future and not before the previous record (422 duty_done_not_allowed { reason }). */
export const recordDutyDoneRequest = z
  .object({
    doneOn: date,
    reference: requiredText(DUTY_REFERENCE_MAX, DUTY_REFERENCE_MIN, `Write the certificate or acknowledgement number (at least ${DUTY_REFERENCE_MIN} characters)`),
    note: textOrNull(COMPLIANCE_NOTE_MAX, COMPLIANCE_NOTE_MIN).default(null),
    filedAt: textOrNull(FILED_AT_MAX, FILED_AT_MIN).default(null),
  })
  .strict();
/** POST /facilities/duties/:id/deactivate (a reason is required: the most robust reading of "Make inactive"). */
export const deactivateDutyRequest = z.object({ reason: complianceReason }).strict();

// ---- The calendar, alerts, lookups
const calendarKind = z.enum([...new Set([...LICENCE_KINDS, ...DUTY_KINDS])], { error: "Choose a kind" });
/** POST /facilities/compliance/calendar: up to 12 months, both ends inclusive; kind is a licence kind or a duty kind. */
export const calendarRequest = z
  .object({ from: date, to: date, ownerId: ownerId.optional(), kind: calendarKind.optional(), unitId: unitId.optional() })
  .strict()
  .refine((r) => calendarRangeProblem(r.from, r.to) === null, { error: "Choose dates up to 12 months apart, the first not after the last", path: ["to"] });
/** POST /facilities/compliance/alerts/search: openOnly (default true) hides alerts whose term was renewed, whose duty was done, or whose subject is surrendered or inactive. */
export const alertsSearchRequest = z
  .object({
    subjectKind: z.enum(ALERT_SUBJECT_KINDS, { error: "Choose licences or duties" }).optional(),
    threshold: z.enum(ALERT_THRESHOLDS, { error: "Choose a threshold" }).optional(),
    ownerId: ownerId.optional(),
    openOnly: flagBool.default(true),
    cursor,
  })
  .strict();
/** POST /facilities/compliance/lookups/assets: the start of an asset's name or code. */
export const assetPickerRequest = z.object({ q: searchText }).strict();

// ===================================================================================================================================================
// ANSWERS (the screens read these; extra fields from a newer server are ignored)
const idString = z.string();
const int = z.number().int();
const iso = z.string();
const nullableIso = z.string().nullable();
const nullableString = z.string().nullable();
const nullableDate = z.string().nullable();

// ---- Cleaning
export const areaRef = z.object({ id: idString, name: z.string(), riskLevel: z.enum(RISK_LEVELS), unit: unitRef });
export const slot = z.object({
  id: idString,
  areaId: idString,
  timeOfDay: z.string(),
  kind: z.enum(SLOT_KINDS),
  weekdayMask: int,
  windowMinutes: int,
  active: z.boolean(),
  version: int,
});
export const areaDetail = z.object({
  id: idString,
  unit: unitRef,
  name: z.string(),
  riskLevel: z.enum(RISK_LEVELS),
  active: z.boolean(),
  version: int,
  slots: z.array(slot), // active first, then by time of day
  activeSlotCount: int,
});
/** What the buttons of a round read: true when THIS caller may do it now (state, unit scope, role and separation rules already applied). */
export const roundYouCan = z.object({ done: z.boolean(), inspect: z.boolean(), cancel: z.boolean() });
export const round = z.object({
  id: idString,
  kind: z.enum(ROUND_KINDS),
  state: z.enum(ROUND_STATES),
  area: areaRef,
  roundOn: z.string(), // hospital date
  dueAt: iso,
  windowMinutes: int,
  opensAt: iso, // from when it may be marked done (30 minutes before it is due)
  windowEndsAt: iso,
  late: z.boolean(), // computed on read
  slotId: nullableString,
  doneAt: nullableIso,
  doneBy: staffRef.nullable(),
  doneNote: nullableString,
  inspectedAt: nullableIso,
  inspectedBy: staffRef.nullable(),
  inspectionReason: nullableString, // the reason of a Fail
  cancelledAt: nullableIso,
  cancelledBy: staffRef.nullable(),
  cancelReason: nullableString,
  requestedBy: staffRef.nullable(), // an extra cleaning
  requestedAt: nullableIso,
  urgency: z.enum(EXTRA_URGENCIES).nullable(),
  requestReason: nullableString,
  redoOfId: nullableString, // set on a redo round: the failed round it follows
  redoRoundId: nullableString, // set on a failed round: its redo round
  youCan: roundYouCan,
});
export const roundAnswer = z.object({ round });
export const roundsAnswer = z.object({ rounds: z.array(round), nextCursor: nullableString });
export const inspectAnswer = z.object({ round, redo: round.nullable() });
export const areasAnswer = z.object({ areas: z.array(areaDetail) });
export const areaAnswer = z.object({ area: areaDetail });
export const slotAnswer = z.object({ slot, area: areaDetail });
export const complianceCountsRow = z.object({ due: int, onTime: int, late: int, missed: int, open: int, cancelled: int, inspected: int, inspectionsFailed: int });
/** One report row: area set for AREA rows, date set for DAY (the day) and WEEK (its Monday) rows; both null for the RANGE row. onTimeSharePercent null when nothing is due. */
export const complianceReportRow = z.object({ key: z.string(), area: areaRef.nullable(), date: nullableDate, counts: complianceCountsRow, onTimeSharePercent: z.number().nullable() });
export const complianceReport = z.object({
  from: z.string(),
  to: z.string(),
  groupBy: z.enum(REPORT_GROUPS),
  unit: unitRef.nullable(),
  rows: z.array(complianceReportRow),
  total: z.object({ counts: complianceCountsRow, onTimeSharePercent: z.number().nullable() }),
});
export const complianceReportAnswer = z.object({ report: complianceReport });
export const cleaningCountsAnswer = z.object({ lateRounds: int, toInspect: int });
export const cleaningLookupsAnswer = z.object({
  units: z.array(unitRef.extend({ mayWork: z.boolean(), mayRequest: z.boolean() })),
  areas: z.array(areaRef.extend({ active: z.boolean() })),
});

// ---- Waste
export const wasteEntry = z.object({
  id: idString,
  unit: unitRef,
  date: z.string(),
  category: z.enum(WASTE_CATEGORIES),
  bags: int,
  grams: int,
  recordedAt: iso,
  recordedBy: staffRef,
  status: z.enum(WASTE_ENTRY_STATUSES),
  flags: z.array(z.enum(WASTE_ENTRY_FLAGS)), // OVER_48_HOURS, computed on read, only while waiting
  ageHours: int,
  voidedAt: nullableIso,
  voidedBy: staffRef.nullable(),
  voidReason: nullableString,
  replacesId: nullableString, // set on the corrected entry: the voided one it replaces
  replacedById: nullableString, // set on a voided entry: the corrected one
  handoverId: nullableString,
  handoverNumber: nullableString,
  youCan: z.object({ correct: z.boolean() }),
});
export const wasteEntriesAnswer = z.object({ entries: z.array(wasteEntry), nextCursor: nullableString });
export const wasteCorrectAnswer = z.object({ voided: wasteEntry, entry: wasteEntry });
export const wasteEntryAnswer = z.object({ entry: wasteEntry });
export const waitingRow = z.object({
  unit: unitRef,
  category: z.enum(WASTE_CATEGORIES),
  bags: int,
  grams: int,
  entries: int,
  oldestRecordedAt: iso,
  ageHours: int, // of the oldest waiting entry
  flags: z.array(z.enum(WASTE_ENTRY_FLAGS)),
});
export const wasteWaitingAnswer = z.object({ rows: z.array(waitingRow) });
export const wasteOperator = z.object({
  id: idString,
  name: z.string(),
  authorisationNo: z.string(),
  authorisedUntil: z.string(),
  authorisationEnded: z.boolean(), // authorisedUntil is before today
  phone: nullableString,
  active: z.boolean(),
  version: int,
});
export const operatorsAnswer = z.object({ operators: z.array(wasteOperator) });
export const operatorAnswer = z.object({ operator: wasteOperator });
export const handoverLine = z.object({ category: z.enum(WASTE_CATEGORIES), bags: int, grams: int });
export const handover = z.object({
  id: idString,
  number: z.string(), // BMW-<FY>-<6 digits>
  handedOverAt: iso,
  handoverDate: z.string(),
  operator: z.object({ id: idString, name: z.string(), authorisationNo: z.string() }),
  vehicleNo: z.string(),
  collectorName: z.string(),
  manifestNo: nullableString,
  handedOverBy: staffRef,
  lines: z.array(handoverLine), // one per category present, in category order
  totalBags: int,
  totalGrams: int,
  entryCount: int,
  operatorGrams: int.nullable(),
  difference: z.object({ differenceGrams: int, percent: z.number(), flagged: z.boolean() }).nullable(), // null until the operator's weight is recorded; flagged when over 5%
  youCan: z.object({ addOperatorWeight: z.boolean() }),
});
export const handoverDetail = handover.extend({
  entries: z.array(z.object({ id: idString, unit: unitRef, date: z.string(), category: z.enum(WASTE_CATEGORIES), bags: int, grams: int })),
});
export const handoverAnswer = z.object({ handover: handoverDetail });
export const handoversAnswer = z.object({ handovers: z.array(handover), nextCursor: nullableString });
export const wasteDailyReportAnswer = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(z.object({ date: z.string(), unit: unitRef, category: z.enum(WASTE_CATEGORIES), bags: int, grams: int })),
  totals: z.array(z.object({ category: z.enum(WASTE_CATEGORIES), bags: int, grams: int })),
});
export const wasteMonthlyReportAnswer = z.object({
  year: int,
  rows: z.array(z.object({ month: z.string(), category: z.enum(WASTE_CATEGORIES), bags: int, grams: int })),
  totals: z.array(z.object({ category: z.enum(WASTE_CATEGORIES), bags: int, grams: int })),
});
export const wasteCountsAnswer = z.object({ over48: int, waiting: int });
export const wasteLookupsAnswer = z.object({
  units: z.array(unitRef.extend({ mayRecord: z.boolean() })),
  operators: z.array(wasteOperator),
});

// ---- Licences and duties
export const term = z.object({
  id: idString,
  licenceNumber: z.string(),
  validFrom: z.string(),
  validUntil: nullableDate,
  noExpiryReason: nullableString,
  filedAt: z.string(),
  recordedAt: iso,
  recordedBy: staffRef,
  current: z.boolean(), // in force today
});
export const renewal = z.object({
  id: idString,
  status: z.enum(["OPEN", "RENEWED", "ABANDONED"]),
  appliedOn: z.string(),
  applicationRef: z.string(),
  note: nullableString,
  startedAt: iso,
  startedBy: staffRef,
  closedAt: nullableIso,
  abandonReason: nullableString,
  termId: nullableString, // the term recorded when it was renewed
});
export const alert = z.object({
  id: idString,
  subjectKind: z.enum(ALERT_SUBJECT_KINDS),
  subjectId: idString,
  subjectName: z.string(),
  subjectType: z.string(), // a licence kind or a duty kind code
  threshold: z.enum(ALERT_THRESHOLDS),
  dueOn: z.string(), // the term's valid-until or the duty's due date the alert is about
  raisedOn: z.string(),
  open: z.boolean(), // computed on read
  owner: staffRef.nullable(),
});
export const licenceSummary = z.object({
  id: idString,
  kind: z.enum(LICENCE_KINDS),
  name: z.string(),
  authority: z.string(),
  unit: unitRef.nullable(),
  asset: assetRef.nullable(),
  owner: staffRef.nullable(),
  state: z.enum(LICENCE_STATES),
  leadDays: int,
  currentTerm: term.nullable(), // the term in force today; null for an expired licence (see lastTerm)
  lastTerm: term.nullable(), // the term that ended last, for an expired licence
  standing: z.enum(["NO_TERM", "NOT_STARTED", "CURRENT", "EXPIRED"]),
  flags: z.array(z.enum(LICENCE_FLAGS)), // most urgent first; none for a surrendered licence
  daysToExpiry: int.nullable(), // of the current term; null with no expiry
  daysExpired: int.nullable(), // 1 the day after valid-until; null when not expired
  hasOpenRenewal: z.boolean(),
  surrenderedAt: nullableIso,
  version: int,
});
export const licenceDetail = licenceSummary.extend({
  terms: z.array(term), // newest first
  renewals: z.array(renewal), // newest first
  alerts: z.array(alert), // this licence's alerts, newest first
  surrenderReason: nullableString,
  surrenderedBy: staffRef.nullable(),
  youCan: z.object({ edit: z.boolean(), changeOwner: z.boolean(), startRenewal: z.boolean(), recordTerm: z.boolean(), abandonRenewal: z.boolean(), surrender: z.boolean() }),
});
export const licenceAnswer = z.object({ licence: licenceDetail });
export const licencesAnswer = z.object({ licences: z.array(licenceSummary), nextCursor: nullableString });
export const expiredLicence = z.object({ id: idString, name: z.string(), kind: z.enum(LICENCE_KINDS), owner: staffRef.nullable(), expiredOn: z.string(), daysSince: int });
export const expiredLicencesAnswer = z.object({ licences: z.array(expiredLicence) });
export const doneRecord = z.object({
  id: idString,
  doneOn: z.string(),
  reference: z.string(),
  note: nullableString,
  filedAt: nullableString,
  recordedAt: iso,
  recordedBy: staffRef,
  dueOnBefore: z.string(),
  dueOnAfter: nullableDate, // null for a Once duty
});
export const dutySummary = z.object({
  id: idString,
  name: z.string(),
  kind: z.enum(DUTY_KINDS),
  unit: unitRef.nullable(),
  asset: assetRef.nullable(),
  owner: staffRef.nullable(),
  leadDays: int,
  frequencyMonths: int.nullable(), // null = Once
  mode: z.enum(DUTY_MODES),
  firstDueOn: z.string(),
  dueOn: nullableDate, // the next due date; null once a Once duty is complete
  complete: z.boolean(),
  active: z.boolean(),
  flags: z.array(z.enum(DUTY_FLAGS)),
  daysOverdue: int.nullable(),
  lastDoneOn: nullableDate,
  version: int,
});
export const dutyDetail = dutySummary.extend({
  history: z.array(doneRecord), // newest first
  alerts: z.array(alert),
  deactivatedReason: nullableString,
  youCan: z.object({ edit: z.boolean(), changeOwner: z.boolean(), recordDone: z.boolean(), deactivate: z.boolean() }),
});
export const dutyAnswer = z.object({ duty: dutyDetail });
export const dutiesAnswer = z.object({ duties: z.array(dutySummary), nextCursor: nullableString });
export const calendarItem = z.object({
  kind: z.enum(["LICENCE_EXPIRY", "RENEWAL_REMINDER", "DUTY_DUE"]),
  on: z.string(),
  subjectKind: z.enum(ALERT_SUBJECT_KINDS),
  subjectId: idString,
  name: z.string(),
  subjectType: z.string(),
  owner: staffRef.nullable(),
});
export const calendarAnswer = z.object({ from: z.string(), to: z.string(), items: z.array(calendarItem) });
export const alertsAnswer = z.object({ alerts: z.array(alert), nextCursor: nullableString });
export const myItem = z.object({
  subjectKind: z.enum(ALERT_SUBJECT_KINDS),
  subjectId: idString,
  name: z.string(),
  subjectType: z.string(),
  dueOn: nullableDate, // a licence's current valid-until, or a duty's next due date
  flags: z.array(z.enum([...LICENCE_FLAGS, ...DUTY_FLAGS])),
});
export const mineAnswer = z.object({ items: z.array(myItem) }); // flagged ones first, then by due date
export const complianceCountsAnswer = z.object({ openAlerts: int, mine: int }); // mine = the caller's own items with a flag
export const complianceLookupsAnswer = z.object({ owners: z.array(staffRef), units: z.array(unitRef) });
export const assetPickerAnswer = z.object({ assets: z.array(assetRef) });
