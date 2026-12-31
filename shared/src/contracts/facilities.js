// Request schemas and answer shapes for maintenance requests and biomedical equipment (Phase 2 slice 32, Facilities 1 and 2), shared by the API and the web
// app. Every request object is strict: an unknown key (a staff id on a self-service route, a state, a price, a code, an asset status) is a 422. Dates are
// YYYY-MM-DD hospital dates; instants are ISO strings (UTC); ids are random UUIDs; no personal data in a URL or a log, and a search is a POST. There is no patient
// data in this slice (the exact place and description are free text: the screens say not to write patient names). The pure rules are ../facilities-rules.js (the
// request machine and its separation rules, limits, overdue, repeat faults, PM and calibration dates, flags, breakdown times, photo limits); SQL that needs them
// mirrors them exactly and a test proves both agree.
//
// ROUTES. All under /api/v1/facilities (the facilities module's router, mounted at /facilities). Permission in brackets; [login] = a logged-in user whose
// login is linked to a staff record in status ACTIVE or NOTICE (self-service: the staff id comes from the SESSION, never from the request; else 403
// no_staff_record); "any of" = one of them is enough. (IK) = the creating POST takes an Idempotency-Key header. Every id outside the caller's reach, or unknown,
// is 404 not_found. Searches are POSTs and answer { <rows>, nextCursor } (nextCursor opaque, null at the end). A state action answers the changed request:
// { request: RequestDetail } (so the screen needs no second call).
//
// Maintenance requests (E2)
//   POST /facilities/requests                       (IK)  raise a request: raiseRequest -> 201 { request }; 404 unknown unit or asset; 409 asset_retired                    [login]
//                                                         (an asset of kind BIOMEDICAL makes the category BIOMEDICAL, whatever was sent; the raiser is the session's staff)
//   POST /facilities/requests/search                      the queue: requestsSearchRequest -> { requests: [RequestSummary], nextCursor }                                [facilities.request.read]
//   POST /facilities/requests/mine/search                 my requests (raised by me): mineSearchRequest -> { requests, nextCursor }                                      [login]
//   POST /facilities/requests/work/search                 my work (assigned to me): workSearchRequest -> { requests, nextCursor }                                         [facilities.request.work]
//   POST /facilities/requests/sign-off/search             DONE requests in the units I may sign off for, and those I raised: signOffSearchRequest -> { requests, nextCursor }  [facilities.request.sign_off, or any raiser: the server narrows]
//   GET  /facilities/requests/counts                      the numbers the menu shows: countsAnswer (0 for what the caller may not see)                                  [login]
//   GET  /facilities/requests/:id                         one request with its events: { request: RequestDetail }   [the raiser, the assignee, facilities.request.read, or facilities.request.sign_off for its unit]
//   PUT  /facilities/requests/:id/photo                   the photo: the RAW BODY is the image (any Content-Type is ignored; the bytes are recognised by magic bytes), at most 2 MB, stripped of
//                                                         metadata before storing; answers photoAnswer; 413 photo_too_large; 415 photo_not_image; 409 photo_exists; 409 request_not_open (only while NEW);
//                                                         403 not_your_request (only the raiser)                                                                         [login]
//   GET  /facilities/requests/:id/photo                   the image bytes with the stored Content-Type, X-Content-Type-Options: nosniff, Content-Disposition: inline;
//                                                         filename="request-photo.<ext>", Cache-Control: no-store and Content-Security-Policy: default-src 'none'; img-src 'self'; sandbox; 404 when none
//                                                                                                                                                                         [who may read the request]
//   POST /facilities/requests/:id/assign                  NEW -> ASSIGNED: assignRequest -> { request }; 422 assignee_not_allowed { reason }; 409 request_not_open    [facilities.request.manage]
//   POST /facilities/requests/:id/reassign                ASSIGNED or IN_PROGRESS -> ASSIGNED to another person, with a reason: reassignRequest -> { request }           [facilities.request.manage]
//   POST /facilities/requests/:id/start                   ASSIGNED -> IN_PROGRESS: startRequest -> { request }; 403 not_your_request (only the assignee; a technician with no part in it cannot see the request: 404)   [facilities.request.work]
//   POST /facilities/requests/:id/waiting-parts           flag or clear "waiting for parts" on IN_PROGRESS (the clock keeps running, FA4): waitingPartsRequest -> { request }   [facilities.request.work]
//   POST /facilities/requests/:id/done                    IN_PROGRESS -> DONE: workDoneRequest -> { request }                                                              [facilities.request.work]
//   POST /facilities/requests/:id/sign-off                DONE -> CLOSED (FIXED) or back to ASSIGNED (NOT_FIXED, reopen count + 1): signOffRequest -> { request }; 403 sign_off_not_allowed (the person did or was assigned the work)
//                                                                                                                                  [the raiser, or facilities.request.sign_off for the request's unit]
//   POST /facilities/requests/:id/close                   DONE for more than 72 hours -> CLOSED without sign-off: closeWithoutSignOffRequest -> { request }; 409 close_too_early { opensAt }   [facilities.request.manage]
//   POST /facilities/requests/:id/cancel                  NEW (the raiser) or before DONE (a manager) -> CANCELLED, with a reason: cancelRequest -> { request }         [the raiser while NEW, or facilities.request.manage]
//   (every other refusal of a state action: 409 request_not_open, 403 not_your_request, 403 sign_off_not_allowed, 403 forbidden; see facilities-rules actionRefusal)
//   POST /facilities/escalations/search                   escalations of late requests (the Escalated tab; the medical superintendent's Critical maintenance list is priority CRITICAL): escalationsSearchRequest -> { escalations: [Escalation], nextCursor }   [facilities.request.read]
//   GET  /facilities/limits                               the four priority limits with their history: { limits: [Limit] }                                              [any of facilities.request.read, facilities.limits.manage]
//   PUT  /facilities/limits/:priority                     change one priority's limits with a reason: updateLimitRequest -> { limit }; 409 conflict (stale version)      [facilities.limits.manage]
//   GET  /facilities/lookups                              what the forms pick from: lookupsAnswer { units, technicians }; technicians is empty unless the caller may assign   [login]
//   POST /facilities/lookups/assets                       the assets of one unit for the raise form's picker: lookupAssetsRequest -> { assets: [AssetRef] } (active, not retired; at most 200)  [login]
//   POST /facilities/lookups/staff                        a staff picker for "done by" (internal): staffPickerRequest -> { staff: [StaffRef] } (at most 50)              [any of facilities.maintenance.record, facilities.request.manage]
//   POST /facilities/lookups/vendors                      the stores vendor master for a contract: vendorPickerRequest -> { vendors: [{ id, name }] } (at most 50; through the stores module's index.js)   [facilities.asset.manage]
//
// Assets, contracts, preventive maintenance and calibration (E3, E4)
//   POST /facilities/assets                         (IK)  add an asset: createAssetRequest -> 201 { asset: AssetDetail }; 409 serial_number_in_use; 404 unknown unit    [facilities.asset.manage, for the kind]
//   POST /facilities/assets/search                        assetsSearchRequest -> { assets: [AssetSummary], nextCursor }                                                 [facilities.asset.read]
//   GET  /facilities/assets/:id                           one asset with flags, contracts, PM and calibration history, its open breakdown, its requests and its machine: { asset: AssetDetail }   [facilities.asset.read]
//   PATCH /facilities/assets/:id                          edit (a move to another unit or place needs a reason): updateAssetRequest -> { asset }; 409 conflict (stale version); 409 asset_retired   [facilities.asset.manage, for the kind]
//   POST /facilities/assets/:id/retire                    retire (condemn) with a reason; refused with an open breakdown: retireAssetRequest -> { asset }; 409 breakdown_open; 409 asset_retired   [facilities.asset.manage, for the kind]
//   GET  /facilities/assets/:id/machine-options           radiology machines that can be linked: { machines: [{ id, code, name, modality, linkedAssetCode }] } (BIOMEDICAL assets only)   [facilities.asset.manage]
//   PUT  /facilities/assets/:id/radiology-machine         link the asset to an imaging machine, or unlink with null: linkMachineRequest -> { asset }; 409 machine_linked; 422 asset_not_biomedical   [facilities.asset.manage]
//   POST /facilities/assets/:id/contracts           (IK)  record a warranty, AMC or CMC: createContractRequest -> 201 { contract: Contract }; 409 asset_retired      [facilities.asset.manage, for the kind]
//   PATCH /facilities/contracts/:id                       correct a contract: updateContractRequest -> { contract }; 409 conflict (stale version)                       [facilities.asset.manage, for the kind]
//   POST /facilities/assets/:id/pm                  (IK)  record preventive maintenance: recordPmRequest -> 201 { pm: PmRecord, asset: AssetDetail }; 422 facility_time_not_allowed; 409 asset_retired   [facilities.maintenance.record, for the kind]
//   POST /facilities/assets/:id/calibrations        (IK)  record a calibration; a FAIL opens a breakdown in the same transaction (reason "Failed calibration"): recordCalibrationRequest -> 201 { calibration: Calibration, breakdown: Breakdown | null, asset: AssetDetail }   [facilities.maintenance.record, for the kind]
//   POST /facilities/upkeep/due/search                    PM and calibration due, flagged ones first (a row per asset and kind): upkeepDueSearchRequest -> { rows: [DueRow], nextCursor }   [facilities.asset.read]
//   POST /facilities/contracts/ending/search              contracts ending in the next 60 days or ended in the last 30: contractsEndingSearchRequest -> { rows: [ContractRow], nextCursor }   [facilities.asset.read]
//   GET  /facilities/upkeep/counts                        the menu counts: upkeepCountsAnswer { pmDue, calibrationDue, contractsEnding, openBreakdowns }                 [facilities.asset.read]
//
// Breakdowns and downtime (E5)
//   POST /facilities/assets/:id/breakdowns          (IK)  log a breakdown; the asset becomes OUT_OF_SERVICE in the same transaction (a radiology machine linked to it stops taking bookings):
//                                                         logBreakdownRequest -> 201 { breakdown: Breakdown, asset: AssetDetail }; 409 breakdown_open { breakdownId }; 409 asset_retired; 422 facility_time_not_allowed   [facilities.maintenance.record, for the kind]
//   POST /facilities/breakdowns/search                    breakdownsSearchRequest -> { breakdowns: [Breakdown], nextCursor }, open ones first, then newest                [facilities.asset.read]
//   GET  /facilities/breakdowns/:id                       one breakdown with the bookings still on the linked machine after its start: { breakdown: Breakdown, bookings: [BookingOnMachine] }   [facilities.asset.read]
//   PATCH /facilities/breakdowns/:id                      change expected back or the description of an OPEN breakdown: updateBreakdownRequest -> { breakdown }; 409 conflict (stale version); 409 no_open_breakdown   [facilities.maintenance.record, for the kind]
//   POST /facilities/breakdowns/:id/back-in-service       repaired: IN_SERVICE again: backInServiceRequest -> { breakdown, asset: AssetDetail }; 409 no_open_breakdown; 422 facility_time_not_allowed   [facilities.maintenance.record, for the kind]
//   GET  /facilities/downtime/report?month=YYYY-MM&kind=  per asset and per kind and category: downtimeReportQuery -> downtimeReportAnswer                                 [facilities.asset.read]
//
// CONTRACT NOTES. Mount fixed words before :id (GET /requests/counts before GET /requests/:id; /requests/mine, /requests/work and /requests/sign-off are POST searches). "for the kind": the server decides whether the caller may act on this asset's kind (a biomedical engineer on BIOMEDICAL assets, the facilities
// manager on FACILITY assets); the screens read AssetDetail.youCan and RequestDetail.youCan, never guess. The Idempotency-Key makes a repeated creating POST
// answer the first answer. Money never appears (FA16). A photo is never in JSON: RequestSummary.hasPhoto says whether GET .../photo has one. Overdue, repeat
// fault and the asset flags are computed on read from the shared rules, so a screen is right even when the escalation job is late. The escalation job
// facilities.escalations (every 15 minutes) writes the Escalation rows; nobody is messaged (FA11).
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  ACTION_TAKEN_MAX,
  ACTION_TAKEN_MIN,
  ALL_ASSET_CATEGORIES,
  ASSET_FLAGS,
  ASSET_KINDS,
  ASSET_NAME_MAX,
  ASSET_STATUSES,
  ASSET_TEXT_MAX,
  BREAKDOWN_STATUSES,
  CALIBRATION_RESULTS,
  CONTRACT_KINDS,
  CRITICALITIES,
  DEFAULT_PRIORITY,
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  DONE_BY_KINDS,
  DUE_FLAGS,
  INTERVAL_MAX_MONTHS,
  INTERVAL_MIN_MONTHS,
  LIMIT_MAX_MINUTES,
  LIMIT_MIN_MINUTES,
  NOTE_MAX,
  NOTE_MIN,
  OVERDUE_KINDS,
  PLACE_MAX,
  PLACE_MIN,
  PM_RESULTS,
  PRIORITIES,
  REASON_MAX,
  REASON_MIN,
  REQUEST_CATEGORIES,
  REQUEST_EVENT_KINDS,
  REQUEST_STATES,
  REQUEST_TABS,
  SIGN_OFF_OUTCOMES,
  assetCategoryAllowed,
} from "../facilities-rules.js";
import { hold, orNull, requiredText, rowVersion, searchText, textOrNull, uuid } from "./common.js";

export * from "../facilities-rules.js";

// ---- Permissions each kind of route needs (the router uses these; the screens read them)
export const FACILITIES_PERMISSIONS = Object.freeze({
  requestRead: "facilities.request.read",
  requestManage: "facilities.request.manage",
  requestWork: "facilities.request.work",
  requestSignOff: "facilities.request.sign_off",
  assetRead: "facilities.asset.read",
  assetManage: "facilities.asset.manage",
  maintenanceRecord: "facilities.maintenance.record",
  limitsManage: "facilities.limits.manage",
});

/** The Idempotency-Key scopes of the creating POSTs (requireIdempotencyKey(scope)). */
export const FACILITIES_IDEMPOTENCY_SCOPES = Object.freeze(["facilities.request", "facilities.asset", "facilities.contract", "facilities.pm", "facilities.calibration", "facilities.breakdown"]);

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
const date = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const INSTANT_MESSAGE = "Enter a date and time";
const instant = z.iso.datetime({ offset: true, error: INSTANT_MESSAGE }).transform((s) => new Date(s).toISOString());
const idParams = (what) => z.object({ id: uuid(`Not a valid ${what} id`) }).strict();
const unitId = uuid("Choose the unit");
const assetId = uuid("Choose the asset");
const staffId = uuid("Choose the person");
// A cursor carries a few sort keys and an id (base64 of a little JSON): longer than the shared 100-character list cursor.
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();
const priority = z.enum(PRIORITIES, { error: "Choose Critical, High, Normal or Low" });
const requestCategory = z.enum(REQUEST_CATEGORIES, { error: "Choose the kind of work" });
const assetCategory = z.enum(ALL_ASSET_CATEGORIES, { error: "Choose the category" });
const assetKind = z.enum(ASSET_KINDS, { error: "Choose biomedical equipment or facility" });
const place = requiredText(PLACE_MAX, PLACE_MIN, `Write the exact place (at least ${PLACE_MIN} characters), for example Room 4, bathroom. Do not write patient names.`);
const reason = (what = "the reason") => requiredText(REASON_MAX, REASON_MIN, `Write ${what} (at least ${REASON_MIN} characters)`);
const note = requiredText(NOTE_MAX, NOTE_MIN, `Write a note (at least ${NOTE_MIN} characters)`);
const intervalMonths = orNull(
  z
    .int({ error: `Enter whole months from ${INTERVAL_MIN_MONTHS} to ${INTERVAL_MAX_MONTHS}, or leave it empty` })
    .min(INTERVAL_MIN_MONTHS, hold(`Enter ${INTERVAL_MIN_MONTHS} to ${INTERVAL_MAX_MONTHS} months`))
    .max(INTERVAL_MAX_MONTHS, hold(`Enter ${INTERVAL_MIN_MONTHS} to ${INTERVAL_MAX_MONTHS} months`)),
);
const limitMinutes = z
  .int({ error: `Enter whole minutes from ${LIMIT_MIN_MINUTES} to ${LIMIT_MAX_MINUTES}` })
  .min(LIMIT_MIN_MINUTES, hold(`Enter ${LIMIT_MIN_MINUTES} to ${LIMIT_MAX_MINUTES} minutes`))
  .max(LIMIT_MAX_MINUTES, hold(`Enter ${LIMIT_MIN_MINUTES} to ${LIMIT_MAX_MINUTES} minutes`));
const MONTH_MESSAGE = "Choose a month as YYYY-MM";
const month = z.string({ error: MONTH_MESSAGE }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, hold(MONTH_MESSAGE));
/** done by: our own staff (a staff id) or a vendor (a name), exactly one of the two. */
const doneByFields = { doneByKind: z.enum(DONE_BY_KINDS, { error: "Choose our staff or a vendor" }), doneByStaffId: orNull(staffId).default(null), vendorName: textOrNull(120, 2).default(null) };
const doneByOk = (r) => (r.doneByKind === "INTERNAL" ? r.doneByStaffId !== null && r.vendorName === null : r.vendorName !== null && r.doneByStaffId === null);
const DONE_BY_MESSAGE = "Choose one of our staff, or write the vendor's name";

// ---- Params
export const requestIdParams = idParams("request");
export const assetIdParams = idParams("asset");
export const contractIdParams = idParams("contract");
export const breakdownIdParams = idParams("breakdown");
export const limitPriorityParams = z.object({ priority: priority }).strict();

// ---- Requests
/** POST /facilities/requests: the location is a unit plus the exact place; the asset (optional) is one of that unit's; priority is the raiser's suggestion. */
export const raiseRequest = z
  .object({
    unitId,
    place,
    category: requestCategory,
    assetId: orNull(assetId).default(null),
    description: requiredText(DESCRIPTION_MAX, DESCRIPTION_MIN, `Describe the fault (at least ${DESCRIPTION_MIN} characters). Do not write patient names.`),
    priority: priority.default(DEFAULT_PRIORITY),
  })
  .strict();
const filterBits = { unitId: unitId.optional(), category: requestCategory.optional(), priority: priority.optional() };
/** POST /facilities/requests/search: a tab (default New) and filters. repeatFault and overdue = only those (false or absent = no filter). */
export const requestsSearchRequest = z
  .object({
    tab: z.enum(REQUEST_TABS, { error: "Choose a tab" }).default("NEW"),
    ...filterBits,
    assigneeId: staffId.optional(),
    repeatFault: z.boolean({ error: "Choose yes or no" }).optional(),
    overdue: z.boolean({ error: "Choose yes or no" }).optional(),
    cursor,
  })
  .strict();
/** POST /facilities/requests/mine/search: OPEN = NEW, ASSIGNED, IN_PROGRESS or DONE; CLOSED = CLOSED or CANCELLED. */
export const mineSearchRequest = z.object({ state: z.enum(["ALL", "OPEN", "CLOSED"], { error: "Choose All, Open or Closed" }).default("ALL"), cursor }).strict();
/** POST /facilities/requests/work/search: OPEN = ASSIGNED or IN_PROGRESS; WAITING_FOR_SIGN_OFF = DONE; ALL = both and closed ones. */
export const workSearchRequest = z.object({ state: z.enum(["OPEN", "WAITING_FOR_SIGN_OFF", "ALL"], { error: "Choose Open, Waiting for sign-off or All" }).default("OPEN"), cursor }).strict();
/** POST /facilities/requests/sign-off/search. */
export const signOffSearchRequest = z.object({ unitId: unitId.optional(), cursor }).strict();
/** POST /facilities/requests/:id/assign: the final priority is chosen here. */
export const assignRequest = z.object({ assigneeId: staffId, priority, note: textOrNull(NOTE_MAX, NOTE_MIN).default(null) }).strict();
/** POST /facilities/requests/:id/reassign: a reason is required; the priority may change. */
export const reassignRequest = z.object({ assigneeId: staffId, priority: priority.optional(), reason: reason() }).strict();
/** POST /facilities/requests/:id/start. */
export const startRequest = z.object({}).strict();
/** POST /facilities/requests/:id/waiting-parts: waiting true needs a note (what is awaited); false says the parts have come. */
export const waitingPartsRequest = z
  .object({ waiting: z.boolean({ error: "Choose waiting or not" }), note: textOrNull(NOTE_MAX, NOTE_MIN).default(null) })
  .strict()
  .refine((r) => !r.waiting || r.note !== null, { error: "Write what you are waiting for", path: ["note"] });
/** POST /facilities/requests/:id/done: no money field (FA16); parts are a note. */
export const workDoneRequest = z
  .object({ actionTaken: requiredText(ACTION_TAKEN_MAX, ACTION_TAKEN_MIN, `Write the action taken (at least ${ACTION_TAKEN_MIN} characters)`), partsNote: textOrNull(NOTE_MAX, NOTE_MIN).default(null) })
  .strict();
/** POST /facilities/requests/:id/sign-off: NOT_FIXED needs a reason of at least 10 characters. */
export const signOffRequest = z
  .object({ outcome: z.enum(SIGN_OFF_OUTCOMES, { error: "Choose Fixed or Not fixed" }), reason: textOrNull(REASON_MAX).default(null) })
  .strict()
  .refine((r) => r.outcome === "FIXED" || (r.reason !== null && r.reason.length >= REASON_MIN), { error: `Write why it is not fixed (at least ${REASON_MIN} characters)`, path: ["reason"] });
/** POST /facilities/requests/:id/close: without sign-off, after 72 hours, with a note. */
export const closeWithoutSignOffRequest = z.object({ note }).strict();
/** POST /facilities/requests/:id/cancel. */
export const cancelRequest = z.object({ reason: reason() }).strict();
/** POST /facilities/escalations/search: open = the request is still not DONE, CLOSED or CANCELLED (default true). */
export const escalationsSearchRequest = z.object({ priority: priority.optional(), kind: z.enum(OVERDUE_KINDS, { error: "Choose the kind of delay" }).optional(), openOnly: z.boolean({ error: "Choose yes or no" }).default(true), cursor }).strict();
/** PUT /facilities/limits/:priority: assign within is not longer than done within. */
export const updateLimitRequest = z
  .object({ assignWithinMinutes: limitMinutes, doneWithinMinutes: limitMinutes, reason: reason(), version: rowVersion })
  .strict()
  .refine((r) => r.assignWithinMinutes <= r.doneWithinMinutes, { error: "The time to assign cannot be longer than the time to finish", path: ["assignWithinMinutes"] });
/** POST /facilities/lookups/assets. */
export const lookupAssetsRequest = z.object({ unitId }).strict();
/** POST /facilities/lookups/staff: the start of a name or employee number. */
export const staffPickerRequest = z.object({ q: searchText }).strict();
/** POST /facilities/lookups/vendors: the start of a vendor name. */
export const vendorPickerRequest = z.object({ q: searchText }).strict();

// ---- Assets
const assetFields = {
  name: requiredText(ASSET_NAME_MAX, 2, "Enter the asset's name (at least 2 characters)"),
  category: assetCategory,
  make: requiredText(ASSET_TEXT_MAX, 1, "Enter the make"),
  model: textOrNull(ASSET_TEXT_MAX),
  serialNumber: textOrNull(ASSET_TEXT_MAX),
  criticality: z.enum(CRITICALITIES, { error: "Choose Life support, High or Normal" }),
  commissionedOn: date,
  pmEveryMonths: intervalMonths,
  calibrationEveryMonths: intervalMonths,
};
/** POST /facilities/assets: the code is made by the server (BME-nnnnn or FAC-nnnnn). The category must belong to the kind. */
export const createAssetRequest = z
  .object({
    kind: assetKind,
    ...assetFields,
    model: assetFields.model.default(null),
    serialNumber: assetFields.serialNumber.default(null),
    criticality: assetFields.criticality.default("NORMAL"),
    pmEveryMonths: assetFields.pmEveryMonths.default(null),
    calibrationEveryMonths: assetFields.calibrationEveryMonths.default(null),
    unitId,
    place,
  })
  .strict()
  .refine((r) => assetCategoryAllowed(r.kind, r.category), { error: "This category does not belong to this kind of asset", path: ["category"] });
/** PATCH /facilities/assets/:id: the version shown, at least one change; a move (unit or place) needs a reason. The kind never changes; the server checks the category against it. */
export const updateAssetRequest = z
  .object({
    version: rowVersion,
    name: assetFields.name.optional(),
    category: assetCategory.optional(),
    make: assetFields.make.optional(),
    model: assetFields.model.optional(),
    serialNumber: assetFields.serialNumber.optional(),
    criticality: assetFields.criticality.optional(),
    commissionedOn: date.optional(),
    pmEveryMonths: assetFields.pmEveryMonths.optional(),
    calibrationEveryMonths: assetFields.calibrationEveryMonths.optional(),
    unitId: unitId.optional(),
    place: place.optional(),
    reason: textOrNull(REASON_MAX, REASON_MIN).default(null),
  })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== "version" && k !== "reason" && r[k] !== undefined), { error: "Change at least one thing", path: ["name"] })
  .refine((r) => (r.unitId === undefined && r.place === undefined) || r.reason !== null, { error: `Write why the asset moves (at least ${REASON_MIN} characters)`, path: ["reason"] });
/** POST /facilities/assets/:id/retire. */
export const retireAssetRequest = z.object({ version: rowVersion, reason: reason() }).strict();
/** PUT /facilities/assets/:id/radiology-machine: a machine id, or null to unlink. */
export const linkMachineRequest = z.object({ machineId: orNull(uuid("Choose the machine")) }).strict();
/** POST /facilities/assets/:id/contracts: a vendor from the master, or a vendor name; the end is not before the start. */
const contractBits = {
  kind: z.enum(CONTRACT_KINDS, { error: "Choose Warranty, AMC or CMC" }),
  vendorId: orNull(uuid("Choose the vendor")).default(null),
  vendorName: textOrNull(120, 2).default(null),
  contractNumber: textOrNull(60),
  startsOn: date,
  endsOn: date,
  notes: textOrNull(NOTE_MAX, NOTE_MIN).default(null),
};
export const createContractRequest = z
  .object({ ...contractBits, contractNumber: contractBits.contractNumber.default(null) })
  .strict()
  .refine((r) => r.vendorId !== null || r.vendorName !== null, { error: "Choose the vendor or write its name", path: ["vendorName"] })
  .refine((r) => r.endsOn >= r.startsOn, { error: "The contract cannot end before it starts", path: ["endsOn"] });
/** PATCH /facilities/contracts/:id. */
export const updateContractRequest = z
  .object({
    version: rowVersion,
    kind: contractBits.kind.optional(),
    vendorId: orNull(uuid("Choose the vendor")).optional(),
    vendorName: textOrNull(120, 2).optional(),
    contractNumber: contractBits.contractNumber.optional(),
    startsOn: date.optional(),
    endsOn: date.optional(),
    notes: textOrNull(NOTE_MAX, NOTE_MIN).optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== "version" && r[k] !== undefined), { error: "Change at least one thing", path: ["kind"] })
  .refine((r) => r.startsOn === undefined || r.endsOn === undefined || r.endsOn >= r.startsOn, { error: "The contract cannot end before it starts", path: ["endsOn"] });
/** POST /facilities/assets/:id/pm: done on is checked by the rule (not in the future, not more than 30 days back); NEEDS_REPAIR offers Log breakdown. */
export const recordPmRequest = z
  .object({ doneOn: date, ...doneByFields, notes: requiredText(1000, 3, "Write the checklist notes (at least 3 characters)"), result: z.enum(PM_RESULTS, { error: "Choose OK or Needs repair" }) })
  .strict()
  .refine(doneByOk, { error: DONE_BY_MESSAGE, path: ["doneByKind"] });
/** POST /facilities/assets/:id/calibrations: valid until is worked out by the rule; a FAIL opens a breakdown. */
export const recordCalibrationRequest = z
  .object({ doneOn: date, agency: requiredText(120, 2, "Enter the agency"), certificateNo: requiredText(60, 1, "Enter the certificate number"), result: z.enum(CALIBRATION_RESULTS, { error: "Choose Pass or Fail" }) })
  .strict();
/** POST /facilities/assets/:id/upkeep... lists. */
const listBits = { kind: assetKind.optional(), unitId: unitId.optional(), category: assetCategory.optional() };
export const assetsSearchRequest = z
  .object({
    q: searchText.optional(),
    ...listBits,
    status: z.enum(ASSET_STATUSES, { error: "Choose a status" }).optional(),
    criticality: z.enum(CRITICALITIES, { error: "Choose a criticality" }).optional(),
    flag: z.enum(ASSET_FLAGS, { error: "Choose a flag" }).optional(),
    cursor,
  })
  .strict();
/** POST /facilities/upkeep/due/search: with no flag, every PM or calibration overdue or due within 14 days. */
export const upkeepDueSearchRequest = z.object({ ...listBits, flag: z.enum(DUE_FLAGS, { error: "Choose a flag" }).optional(), cursor }).strict();
/** POST /facilities/contracts/ending/search: includeEnded false hides those that ended in the last 30 days. */
export const contractsEndingSearchRequest = z.object({ kind: assetKind.optional(), unitId: unitId.optional(), includeEnded: z.boolean({ error: "Choose yes or no" }).default(true), cursor }).strict();

// ---- Breakdowns
/** POST /facilities/assets/:id/breakdowns: started at defaults to now and may be up to 24 hours back (checked by the rule and the server clock). */
export const logBreakdownRequest = z
  .object({
    startedAt: instant.optional(),
    description: requiredText(DESCRIPTION_MAX, DESCRIPTION_MIN, `Describe the breakdown (at least ${DESCRIPTION_MIN} characters)`),
    expectedBackAt: orNull(instant).default(null),
    requestId: orNull(uuid("Choose the request")).default(null),
  })
  .strict()
  .refine((r) => r.startedAt === undefined || r.expectedBackAt === null || r.expectedBackAt > r.startedAt, { error: "Expected back must be after the start", path: ["expectedBackAt"] });
/** PATCH /facilities/breakdowns/:id: of an OPEN breakdown. */
export const updateBreakdownRequest = z
  .object({ version: rowVersion, expectedBackAt: orNull(instant).optional(), description: requiredText(DESCRIPTION_MAX, DESCRIPTION_MIN, `Describe the breakdown (at least ${DESCRIPTION_MIN} characters)`).optional() })
  .strict()
  .refine((r) => r.expectedBackAt !== undefined || r.description !== undefined, { error: "Change at least one thing", path: ["expectedBackAt"] });
/** POST /facilities/breakdowns/:id/back-in-service: repaired at defaults to now (not before the start, not in the future: the rule and the server). */
export const backInServiceRequest = z
  .object({ repairedAt: instant.optional(), actionTaken: requiredText(ACTION_TAKEN_MAX, ACTION_TAKEN_MIN, `Write the action taken (at least ${ACTION_TAKEN_MIN} characters)`), ...doneByFields })
  .strict()
  .refine(doneByOk, { error: DONE_BY_MESSAGE, path: ["doneByKind"] });
/** POST /facilities/breakdowns/search. */
export const breakdownsSearchRequest = z
  .object({ status: z.enum(["ALL", ...BREAKDOWN_STATUSES], { error: "Choose All, Open or Back in service" }).default("ALL"), ...listBits, assetId: assetId.optional(), cursor })
  .strict();
/** GET /facilities/downtime/report?month=&kind=. */
export const downtimeReportQuery = z.object({ month, kind: assetKind.optional() }).strict();

// ===================================================================================================================================================
// ANSWERS (the screens read these; extra fields from a newer server are ignored)
const idString = z.string();
const int = z.number().int();
const iso = z.string();
const nullableIso = z.string().nullable();
const nullableString = z.string().nullable();

export const staffRef = z.object({ id: idString, fullName: z.string(), employeeNo: z.string() });
export const unitRef = z.object({ id: idString, name: z.string() });
export const assetRef = z.object({ id: idString, code: z.string(), name: z.string(), kind: z.enum(ASSET_KINDS), category: z.string(), status: z.enum(ASSET_STATUSES) });
const overdueKindList = z.array(z.enum(OVERDUE_KINDS));

/** What every maintenance list row shows. overdue = the kinds overdue now (computed on read); escalated = the kinds already escalated. */
export const requestSummary = z.object({
  id: idString,
  number: z.string(),
  state: z.enum(REQUEST_STATES),
  priority: z.enum(PRIORITIES), // the final priority once assigned
  suggestedPriority: z.enum(PRIORITIES),
  category: z.enum(REQUEST_CATEGORIES),
  unit: unitRef,
  place: z.string(),
  description: z.string(),
  asset: assetRef.nullable(),
  raisedAt: iso,
  raisedBy: staffRef,
  assignee: staffRef.nullable(),
  assignedAt: nullableIso,
  doneAt: nullableIso,
  closedAt: nullableIso,
  overdue: overdueKindList,
  escalated: overdueKindList,
  repeatFault: z.boolean(),
  waitingForParts: z.boolean(),
  reopenCount: int,
  closedWithoutSignOff: z.boolean(),
  hasPhoto: z.boolean(),
});
export const requestEvent = z.object({
  id: idString,
  kind: z.enum(REQUEST_EVENT_KINDS),
  at: iso,
  by: staffRef.nullable(), // null for the escalation job
  fromState: z.enum(REQUEST_STATES).nullable(),
  toState: z.enum(REQUEST_STATES).nullable(),
  note: nullableString,
});
/** What the buttons of a request read: each is true when THIS caller may do it now (state, role and separation rules already applied). */
export const requestYouCan = z.object({
  assign: z.boolean(),
  reassign: z.boolean(),
  start: z.boolean(),
  waitingParts: z.boolean(),
  workDone: z.boolean(),
  signOff: z.boolean(),
  closeWithoutSignOff: z.boolean(),
  cancel: z.boolean(),
  addPhoto: z.boolean(),
  logBreakdown: z.boolean(),
});
export const requestDetail = requestSummary.extend({
  events: z.array(requestEvent), // oldest first
  escalations: z.array(z.object({ kind: z.enum(OVERDUE_KINDS), escalatedAt: iso })),
  limits: z.object({ assignWithinMinutes: int, doneWithinMinutes: int, assignDueAt: iso, doneDueAt: iso }), // the limits in force when it was raised, for its priority now
  repeatFaultCount: int, // other requests on the asset in the 30 days before this one
  actionTaken: nullableString,
  partsNote: nullableString,
  waitingForPartsSince: nullableIso,
  closeWithoutSignOffOpensAt: nullableIso, // set while DONE: from this instant a manager may close without sign-off
  photo: z.object({ mediaType: z.string(), byteSize: int }).nullable(),
  openBreakdownId: nullableString, // the open breakdown of the request's asset, if any
  youCan: requestYouCan,
});
export const requestAnswer = z.object({ request: requestDetail });
export const requestsAnswer = z.object({ requests: z.array(requestSummary), nextCursor: z.string().nullable() });
export const photoAnswer = z.object({ mediaType: z.string(), byteSize: int });
export const countsAnswer = z.object({
  new: int,
  assigned: int,
  inProgress: int,
  waitingForSignOff: int,
  escalated: int, // open requests with an escalation (facilities manager)
  criticalEscalated: int, // the same, CRITICAL only (medical superintendent)
  myWork: int, // assigned to me, ASSIGNED or IN_PROGRESS
  toSignOff: int, // DONE requests I may sign off
});
export const escalation = z.object({ id: idString, kind: z.enum(OVERDUE_KINDS), escalatedAt: iso, request: requestSummary });
export const escalationsAnswer = z.object({ escalations: z.array(escalation), nextCursor: z.string().nullable() });
export const limitHistoryRow = z.object({ assignWithinMinutes: int, doneWithinMinutes: int, effectiveFrom: iso, changedBy: staffRef.nullable(), reason: nullableString });
export const limit = z.object({ priority: z.enum(PRIORITIES), assignWithinMinutes: int, doneWithinMinutes: int, version: int, history: z.array(limitHistoryRow) }); // history newest first
export const limitsAnswer = z.object({ limits: z.array(limit) });
export const limitAnswer = z.object({ limit });
export const lookupsAnswer = z.object({
  units: z.array(z.object({ id: idString, code: z.string(), name: z.string(), kind: z.string() })),
  technicians: z.array(z.object({ id: idString, fullName: z.string(), employeeNo: z.string(), designation: nullableString, biomedical: z.boolean() })), // biomedical: may be given BIOMEDICAL requests
});
export const lookupAssetsAnswer = z.object({ assets: z.array(assetRef) });
export const staffPickerAnswer = z.object({ staff: z.array(staffRef) });
export const vendorPickerAnswer = z.object({ vendors: z.array(z.object({ id: idString, name: z.string() })) });

// ---- Assets
export const contract = z.object({
  id: idString,
  kind: z.enum(CONTRACT_KINDS),
  vendor: z.object({ id: idString.nullable(), name: z.string() }), // id is null when only a name was written
  contractNumber: nullableString,
  startsOn: z.string(),
  endsOn: z.string(),
  notes: nullableString,
  current: z.boolean(), // covers today
  version: int,
});
export const pmRecord = z.object({
  id: idString,
  doneOn: z.string(),
  doneByKind: z.enum(DONE_BY_KINDS),
  doneBy: z.string(), // the staff member's name or the vendor's name
  notes: z.string(),
  result: z.enum(PM_RESULTS),
  recordedAt: iso,
});
export const calibration = z.object({
  id: idString,
  doneOn: z.string(),
  agency: z.string(),
  certificateNo: z.string(),
  result: z.enum(CALIBRATION_RESULTS),
  validUntil: z.string().nullable(), // null for a FAIL
  recordedAt: iso,
});
/** A breakdown as the lists and the asset page show it. downtimeMinutes counts an open breakdown to now. */
export const breakdown = z.object({
  id: idString,
  asset: assetRef.extend({ unit: unitRef }),
  status: z.enum(BREAKDOWN_STATUSES),
  startedAt: iso,
  expectedBackAt: nullableIso,
  repairedAt: nullableIso,
  description: z.string(),
  actionTaken: nullableString,
  doneByKind: z.enum(DONE_BY_KINDS).nullable(),
  doneBy: nullableString,
  request: z.object({ id: idString, number: z.string() }).nullable(),
  downtimeMinutes: int,
  version: int,
  youCan: z.object({ edit: z.boolean(), backInService: z.boolean() }),
});
export const assetYouCan = z.object({
  edit: z.boolean(),
  retire: z.boolean(),
  manageContracts: z.boolean(),
  linkMachine: z.boolean(),
  recordPm: z.boolean(),
  recordCalibration: z.boolean(),
  logBreakdown: z.boolean(),
  backInService: z.boolean(),
});
export const assetSummary = z.object({
  id: idString,
  code: z.string(),
  kind: z.enum(ASSET_KINDS),
  name: z.string(),
  category: z.string(),
  make: z.string(),
  model: nullableString,
  serialNumber: nullableString,
  unit: unitRef,
  place: z.string(),
  criticality: z.enum(CRITICALITIES),
  status: z.enum(ASSET_STATUSES),
  pmDueOn: z.string().nullable(),
  calibrationDueOn: z.string().nullable(),
  flags: z.array(z.enum(ASSET_FLAGS)),
});
export const assetDetail = assetSummary.extend({
  version: int,
  commissionedOn: z.string(),
  pmEveryMonths: int.nullable(),
  calibrationEveryMonths: int.nullable(),
  lastPmOn: z.string().nullable(),
  calibrationValidUntil: z.string().nullable(), // of the latest PASS
  retired: z.object({ on: z.string(), reason: z.string() }).nullable(),
  currentContract: contract.nullable(),
  contracts: z.array(contract), // newest end first
  pmHistory: z.array(pmRecord), // newest first, the latest 25
  calibrations: z.array(calibration), // newest first, the latest 25
  openBreakdown: breakdown.nullable(),
  breakdowns: z.array(breakdown), // newest first, the latest 25 (the open one included)
  requests: z.array(requestSummary), // newest first, the latest 25
  requestsLast30Days: int, // requests raised on it in the last 30 days (cancelled ones not counted)
  radiologyMachine: z.object({ id: idString, code: z.string(), name: z.string(), modality: z.string() }).nullable(),
  youCan: assetYouCan,
});
export const assetAnswer = z.object({ asset: assetDetail });
export const assetsAnswer = z.object({ assets: z.array(assetSummary), nextCursor: z.string().nullable() });
export const contractAnswer = z.object({ contract });
export const pmAnswer = z.object({ pm: pmRecord, asset: assetDetail });
export const calibrationAnswer = z.object({ calibration, breakdown: breakdown.nullable(), asset: assetDetail });
export const machineOptionsAnswer = z.object({ machines: z.array(z.object({ id: idString, code: z.string(), name: z.string(), modality: z.string(), linkedAssetCode: nullableString })) });
/** A PM or calibration due: one row per asset and kind. daysLeft is negative once overdue. */
export const dueRow = z.object({
  asset: assetSummary,
  dueKind: z.enum(["PM", "CALIBRATION"]),
  dueOn: z.string(),
  daysLeft: int,
  flag: z.enum(DUE_FLAGS),
  lastDoneOn: z.string().nullable(),
  everyMonths: int,
});
export const upkeepDueAnswer = z.object({ rows: z.array(dueRow), nextCursor: z.string().nullable() });
export const contractRow = z.object({ contract, asset: assetRef.extend({ unit: unitRef }), daysLeft: int }); // negative = ended
export const contractsEndingAnswer = z.object({ rows: z.array(contractRow), nextCursor: z.string().nullable() });
export const upkeepCountsAnswer = z.object({ pmDue: int, calibrationDue: int, contractsEnding: int, openBreakdowns: int });
export const breakdownAnswer = z.object({ breakdown, asset: assetDetail });
export const breakdownsAnswer = z.object({ breakdowns: z.array(breakdown), nextCursor: z.string().nullable() });
/** A radiology booking still on the machine after the breakdown started (no patient data: the biomedical engineer needs only the times). */
export const bookingOnMachine = z.object({ bookingId: idString, startsAt: iso, endsAt: iso, studyName: z.string() });
export const breakdownDetailAnswer = z.object({ breakdown, bookings: z.array(bookingOnMachine) });
export const breakdownUpdateAnswer = z.object({ breakdown });
export const downtimeReportAnswer = z.object({
  month: z.string(),
  from: iso,
  to: iso, // the end of the month, or now for the running month
  assets: z.array(z.object({ asset: assetRef.extend({ unit: unitRef }), breakdowns: int, downtimeMinutes: int, uptimePercent: z.number() })),
  groups: z.array(z.object({ kind: z.enum(ASSET_KINDS), category: z.string(), assetCount: int, breakdowns: int, downtimeMinutes: int, uptimePercent: z.number() })),
});
