// Request schemas and answer shapes for the ICU stay (Phase 2 slice 23, workflows Inpatient care 10), shared by the API and
// the web app. Every object is strict: an unknown key (a price, a MAP, a GCS total, a score, a status, a recorder, a time of
// recording, a day number, ...) is a 422. MAP, the GCS total, the early-warning score, device days, ratios and states are
// computed by the server and never typed in. Instants (UTC, with an offset) are ISO strings; dates are YYYY-MM-DD hospital
// dates; a month is YYYY-MM. No patient data is ever in a URL: ids are random UUIDs, queries carry ids, dates and enums only.
// Free text collapses line breaks into single spaces. Creating POSTs (marked IK) take an Idempotency-Key. No money anywhere.
// Pure rules (ranges, MAP, GCS, ventilation modes, device words, device day, due and overdue, 48-hour windows, ratios) are in
// ../icu-rules.js, re-exported here.
//
// ROUTES (all under /api/v1/inpatient; ids in the path are uuids)
//   GET  /admissions/:id/icu?to=                   the ICU flowsheet (opening it writes an ACCESS row as the chart does)      inpatient.chart.read
//   POST /admissions/:id/icu-entries        (IK)   one hourly entry: observation + ICU row + fluid lines, one transaction     inpatient.icu.chart.record
//   POST /icu-entries/:id/entered-in-error         mark the entry (:id = the entry id = its observation id) in error          inpatient.icu.chart.record
//   GET  /admissions/:id/devices                   the devices panel                                                           inpatient.chart.read
//   POST /admissions/:id/devices            (IK)   record a device inserted                                                    inpatient.device.record
//   POST /devices/:id/remove                       record the removal (one time)                                               inpatient.device.record
//   POST /devices/:id/entered-in-error             mark a device episode in error                                              inpatient.device.record
//   GET  /icu/board?unitId=                        the ICU board of one ICU-kind unit                                          inpatient.icu.board.read
//   GET  /device-days?month=&scope=&unitId=        device days and ICU occupancy of a month                                    inpatient.device_days.read
//   GET  /device-days/csv?month=&scope=&unitId=    the same as CSV (text/csv attachment; no patient data)                      inpatient.device_days.read
// Scope: inpatient.icu.chart.record, inpatient.device.record (nurse and ICU doctor), inpatient.icu.board.read and
// inpatient.device_days.read (ICU doctor) are per unit; a doctor holds device.record for the admission's department. Anything outside
// the caller's scope is a 404. Writes need the admission IN_WARD (409 admission_not_in_ward); an ICU entry also needs the current
// bed in an ICU-kind unit (409 icu_chart_not_icu_bed). Every write answers 201 (IK) or 200 with the part it changed in the same shape the GET gives.
//
// Shared shapes. Person: { staffId, fullName }. Score and Band as in ward-care.js (the ICU uses the same early-warning score, ICU4).
//   IcuEntry: { id (the observation id), version (the observation's row version), observedAt, recordedAt, recordedBy: Person, late: boolean,
//     status: ENTRY_STATUSES, enteredInError: { at, by: Person, reason } | null,
//     respiratoryRate, spo2, onOxygen, systolicBp, diastolicBp, pulse, temperatureTenths, consciousness, painScore (null when not taken),
//     meanArterialPressure: number | null (computed), cvpCmH2o,
//     gcs: { eye, verbal: 1..5 | "T", motor, total, intubated: boolean, text: "9T" | "12" } | null,
//     pupils: { leftMm, leftReaction: PUPIL_REACTIONS | null, rightMm, rightReaction } | null (null when none of the four is set),
//     rass, vent: { mode: VENT_MODES | null, fio2, peep, setRate, tidalVolumeMl, peakPressure } | null (null when none is set),
//     glucoseMgDl, infusions: [string] (as typed), note: string | null,
//     fluids: [FluidEntry] (ward-care.js; same observedAt; in error with the entry),
//     score: Score }
//   Device: { id, version, admissionId, kind: DEVICE_KINDS, detail: DEVICE_DETAILS[kind], side: DEVICE_SIDES | null, label: deviceLabel(),
//     insertedAt, insertedWhere: DEVICE_INSERTED_WHERE, insertedBy: Person | null, recordedBy: Person, recordedAt, lateRecord: boolean,
//     note: string | null (the late-record note), status: DEVICE_STATUSES,
//     removedAt: instant | null, removalReason: DEVICE_REMOVAL_REASONS | null, removalReasonNote: string | null, removedBy: Person | null,
//     enteredInError: { at, by: Person, reason } | null, dayNow: number | null (day N at the time of the answer, in place only),
//     youCan: { remove: boolean, enteredInError: boolean } }
//
// GET /admissions/:id/icu?to= -> { admissionId, from: instant, to: instant (the window; default the last ICU_FLOWSHEET_HOURS hours ending now,
//     `to` moves the window end, so "Show the 24 hours before" sends the previous from), inIcuBed: boolean (the current bed is in an ICU-kind unit),
//     hasEntries: boolean (the admission has any ICU entry: the ICU tab shows when inIcuBed or hasEntries), unit: { id, name } | null,
//     entries: [IcuEntry] (oldest first, in-error included), hasEarlier: boolean (entries exist before `from` AND the earlier window is still within
//     ICU_FLOWSHEET_MAX_HOURS_BACK, so the button never leads to a 422),
//     hourly: { dueAt: instant | null, overdue: boolean, overdueSince: instant | null, lastEntryAt: instant | null },
//     scale: { version, status, provisional, name }, youCan: { record: boolean } }
// POST /admissions/:id/icu-entries (IK) body icuEntryRequest -> 201 { entry: IcuEntry }.
//   observedAt rules as an observation (observedAtProblem: 422 observation_in_future / observation_too_old / observation_before_arrival; at most
//   2 hours back). 409 icu_chart_not_icu_bed; 409 no_ventilator_episode (a mode that needs one, ventModeNeedsEpisode, without a ventilator episode in place AT observedAt: inserted_at <= observedAt < removed_at); 409 admission_not_in_ward. The ICU row stores MAP (computed), the GCS total (computed) and the score.
//   The server stores the observation row with the vitals sent (all null is allowed when other ICU measures or fluid lines are sent).
// POST /icu-entries/:id/entered-in-error body enteredInErrorRequest -> 200 { entry: IcuEntry } (the observation, its ICU row and its fluid lines
//   in one action; 409 entry_in_error when it already is).
//
// GET /admissions/:id/devices -> { admissionId, devices: [Device] (in place first, newest insertion first; then removed; then in error),
//     youCan: { record: boolean }, unit: { id, name } | null,
//     inserters: [Person] (who may be named as having put a device in: the live holders of inpatient.device.record for the admission's current unit, and
//     the doctors of the admission's department; by name, at most 200; [] when the caller may not record) }
// POST /admissions/:id/devices (IK) body deviceInsertRequest -> 201 { device: Device }. 409 device_already_active (a second ventilator or catheter, or one whose time overlaps another episode of the same kind that is not in error),
//   422 device_time_invalid { reason: DEVICE_TIME_REASONS } (deviceInsertionProblem), 422 device_late_note_required (recorded more than 48 hours after the
//   insertion without a note), 409 admission_not_in_ward. THIS_UNIT is the unit of the bed at insertedAt.
// POST /devices/:id/remove body deviceRemoveRequest -> 200 { device: Device }. 409 device_frozen (already removed or entered in error; the row is frozen),
//   422 device_time_invalid { reason } (deviceRemovalProblem), 409 admission_not_in_ward.
// POST /devices/:id/entered-in-error body enteredInErrorRequest -> 200 { device: Device }. 409 entry_in_error when it already is. Allowed also after removal.
//
// GET /icu/board?unitId= -> { units: [{ id, name }] (the ICU-kind units the caller may see; unitId defaults to the first), unit: { id, name } | null, asOf: instant,
//     refreshSeconds: ICU_BOARD_REFRESH_SECONDS,
//     beds: [BoardBed] (in bed order) }
//   BoardBed: { bedId, code, state: BED_STATES (inpatient-rules.js), patient: null | {
//       admissionId, patient: { id, uhid, fullName, sex, ageText, ageYears }, consultant: Person, department: { id, name }, daysInUnit: number | null,
//       devices: [{ id, kind, detail, side, day: number, text: deviceBoardText() }],
//       lastEntryAt: instant | null, hourly: { dueAt, overdue, overdueSince },  (overdueText: "Hourly chart overdue since HH:MM" is built by the screen from overdueSince)
//       band: Band | null (latest early-warning band), needsReview: boolean, lastVent: { mode, fio2 } | null (from the latest not-in-error entry that has one),
//       notSeenToday: boolean, youCan: { recordEntry: boolean, openChart: boolean } } }
//   Opening the board writes ACCESS rows for the patients shown (once per session, patient and 15 minutes).
//
// GET /device-days?month=&scope=&unitId= -> { month, scope: "ICU" | "ALL", dates: [date], infectionEventsRecorded: false,
//     units: [UnitDeviceDays] (by unit name) , generatedAt: instant }
//   UnitDeviceDays: { unit: { id, name, kind: UNIT_KINDS (inpatient-rules.js) },
//     days: [{ date, hasCensus: boolean (false: the screen says NO_CENSUS_TEXT), occupied: number | null, bedsInService: number | null,
//       occupancyPercent: number | null (occupancyPercent()), ventilatorPatients: number | null, centralLinePatients: number | null, urinaryCatheterPatients: number | null }],
//     totals: { daysWithCensus: number, patientDays: number, ventilatorDays: number, centralLineDays: number, urinaryCatheterDays: number,
//       ventilatorRatio: number | null, centralLineRatio: number | null, urinaryCatheterRatio: number | null (deviceUtilisationRatio(); null with no patient days) } }
//   From the frozen census rows (census_unit_count, census_device_count) of the latest successful version of each date. unitId narrows to one unit
//   (404 outside an ICU doctor's units); scope ICU (default) lists ICU-kind units only, ALL every unit. No patient names anywhere on this page.
// GET /device-days/csv: the same rows as text/csv with the header: unit,date,occupied,beds_in_service,occupancy_percent,ventilator_patients,
//   central_line_patients,urinary_catheter_patients, followed by a totals line per unit (date "TOTAL").
import { z } from "zod";
import {
  DEVICE_INSERTED_WHERE,
  DEVICE_KINDS,
  DEVICE_NOTE_MAX,
  DEVICE_PRE_ADMISSION_WHERE,
  DEVICE_REMOVAL_REASONS,
  DEVICE_SIDES,
  ICU_FLUID_LINES_MAX,
  ICU_INFUSIONS_MAX,
  ICU_INFUSION_TEXT_MAX,
  ICU_MEASURES,
  ICU_NOTE_MAX,
  ICU_RANGES,
  PUPIL_REACTIONS,
  VENT_MODES,
  VENT_SETTING_FIELDS,
  deviceDetailAllowed,
  deviceSideAllowed,
  deviceSideRequired,
  gcsAllOrNone,
  isMonth,
} from "../icu-rules.js";
import { FLUID_DIRECTIONS, FLUID_ROUTES, FLUID_VOLUME_RANGE, OBSERVATION_MEASURES, OBSERVATION_RANGES, OBS_CONSCIOUSNESS } from "../ews-rules.js";
import { hold, optionalText, requiredText, rowVersion, textOrNull, uuid } from "./common.js";
import { ENTRY_NOTE_MAX } from "./ward-care.js";

export * from "../icu-rules.js";
export { admissionIdParams } from "./inpatient.js";
export { enteredInErrorRequest } from "./ward-care.js";

// ---- Ids in the path
export const icuEntryIdParams = z.object({ id: uuid("Not a valid entry id") }).strict();
export const deviceIdParams = z.object({ id: uuid("Not a valid device id") }).strict();

// ---- Shared pieces
const instant = (message) => z.iso.datetime({ offset: true, error: message });
const whole = (range, message) => z.int({ error: message }).min(range.min, message).max(range.max, message);
const measure = (range, message) => whole(range, message).nullable().default(null);

// ---- The hourly entry
const gcsVerbal = z
  .union([whole(ICU_RANGES.gcsVerbal, "Verbal response is 1 to 5, or T when intubated"), z.literal("T", { error: "Verbal response is 1 to 5, or T when intubated" })], { error: "Verbal response is 1 to 5, or T when intubated" })
  .nullable()
  .default(null);
const pupilReaction = z.enum(PUPIL_REACTIONS, { error: "Choose brisk, sluggish or fixed" }).nullable().default(null);

const fluidLine = z
  .object({
    direction: z.enum(FLUID_DIRECTIONS, { error: "Choose In or Out" }),
    route: z.enum([...new Set([...FLUID_ROUTES.IN, ...FLUID_ROUTES.OUT])], { error: "Choose the route" }),
    volumeMl: whole(FLUID_VOLUME_RANGE, `Enter 1 to ${FLUID_VOLUME_RANGE.max} mL`),
    note: optionalText(ENTRY_NOTE_MAX),
  })
  .strict()
  .refine((r) => FLUID_ROUTES[r.direction].includes(r.route), { error: "That route does not fit In or Out", path: ["route"] });
/** One intake or output line of an hourly entry; it takes the entry's time. */
export const icuFluidLine = fluidLine;

const infusionLine = requiredText(ICU_INFUSION_TEXT_MAX, 2, "Write the drug and rate");

const icuEntryShape = z
  .object({
    observedAt: instant("Enter when the observations were taken"),
    // The standard vitals (as an observation)
    respiratoryRate: measure(OBSERVATION_RANGES.respiratoryRate, "Respiratory rate is 0 to 80 breaths a minute"),
    spo2: measure(OBSERVATION_RANGES.spo2, "SpO2 is 50 to 100 percent"),
    onOxygen: z.boolean({ error: "Say whether the patient is on oxygen" }).nullable().default(null),
    systolicBp: measure(OBSERVATION_RANGES.systolicBp, "Systolic pressure is 40 to 300"),
    diastolicBp: measure(OBSERVATION_RANGES.diastolicBp, "Diastolic pressure is 20 to 200"),
    pulse: measure(OBSERVATION_RANGES.pulse, "Pulse is 20 to 300 a minute"),
    temperatureTenths: measure(OBSERVATION_RANGES.temperatureTenths, "Temperature is 25.0 to 45.0 degrees, sent in tenths (36.1 is 361)"),
    consciousness: z.enum(OBS_CONSCIOUSNESS, { error: "Choose how alert the patient is" }).nullable().default(null),
    painScore: measure(OBSERVATION_RANGES.painScore, "Pain score is 0 to 10"),
    // The ICU fields (MAP and the GCS total are computed, never sent)
    cvpCmH2o: measure(ICU_RANGES.cvpCmH2o, "Central venous pressure is -5 to 40 cmH2O"),
    gcsEye: measure(ICU_RANGES.gcsEye, "Eye opening is 1 to 4"),
    gcsVerbal,
    gcsMotor: measure(ICU_RANGES.gcsMotor, "Motor response is 1 to 6"),
    pupilLeftMm: measure(ICU_RANGES.pupilMm, "Pupil size is 1 to 9 mm"),
    pupilLeftReaction: pupilReaction,
    pupilRightMm: measure(ICU_RANGES.pupilMm, "Pupil size is 1 to 9 mm"),
    pupilRightReaction: pupilReaction,
    rass: measure(ICU_RANGES.rass, "RASS is -5 to +4"),
    ventMode: z.enum(VENT_MODES, { error: "Choose the ventilation mode" }).nullable().default(null),
    fio2: measure(ICU_RANGES.fio2, "FiO2 is 21 to 100 percent"),
    peep: measure(ICU_RANGES.peep, "PEEP is 0 to 30 cmH2O"),
    setRate: measure(ICU_RANGES.setRate, "Set rate is 0 to 60 a minute"),
    tidalVolumeMl: measure(ICU_RANGES.tidalVolumeMl, "Tidal volume is 50 to 1500 mL"),
    peakPressure: measure(ICU_RANGES.peakPressure, "Peak pressure is 0 to 80 cmH2O"),
    glucoseMgDl: measure(ICU_RANGES.glucoseMgDl, "Blood glucose is 20 to 800 mg/dL"),
    infusions: z.array(infusionLine, { error: "Send the infusions as a list" }).max(ICU_INFUSIONS_MAX, `At most ${ICU_INFUSIONS_MAX} infusions`).default([]),
    fluids: z.array(fluidLine, { error: "Send the intake and output as a list" }).max(ICU_FLUID_LINES_MAX, `At most ${ICU_FLUID_LINES_MAX} intake and output lines`).default([]),
    note: optionalText(ICU_NOTE_MAX),
  })
  .strict();

/** The hourly ICU entry (IK). Needs at least one measure (a vital, an ICU field, or an intake or output line). */
export const icuEntryRequest = icuEntryShape
  .refine((r) => [...OBSERVATION_MEASURES, ...ICU_MEASURES].some((k) => r[k] !== null) || r.fluids.length > 0, { error: "Record at least one measure", path: ["respiratoryRate"] })
  .refine((r) => r.systolicBp === null || r.diastolicBp === null || r.diastolicBp < r.systolicBp, { error: "The diastolic pressure must be below the systolic", path: ["diastolicBp"] })
  .refine(gcsAllOrNone, { error: "Record all three of eye, verbal and motor, or none", path: ["gcsEye"] })
  .refine((r) => r.ventMode !== null || VENT_SETTING_FIELDS.every((k) => r[k] === null), { error: "Choose the ventilation mode before its settings", path: ["ventMode"] });

/** The query of the flowsheet: the window ends at `to` (default now) and is ICU_FLOWSHEET_HOURS long; not further back than 14 days is checked by the server. */
export const icuFlowsheetQuery = z.object({ to: instant("Enter the end of the window as a date and time with its offset").optional() }).strict();

// ---- Devices
const detailText = "Choose the type for this device";
export const deviceInsertRequest = z
  .object({
    kind: z.enum(DEVICE_KINDS, { error: "Choose the device" }),
    detail: z.string({ error: detailText }).max(30, detailText),
    side: z.enum(DEVICE_SIDES, { error: "Choose left or right" }).nullable().default(null),
    insertedAt: instant("Enter when the device was put in"),
    insertedWhere: z.enum(DEVICE_INSERTED_WHERE, { error: "Say where it was put in" }),
    insertedByStaffId: uuid("Choose who put it in").nullable().default(null),
    note: textOrNull(DEVICE_NOTE_MAX).default(null),
  })
  .strict()
  .refine((r) => deviceDetailAllowed(r.kind, r.detail), { error: detailText, path: ["detail"] })
  .refine((r) => !deviceSideRequired(r.kind, r.detail) || r.side !== null, { error: "Choose left or right", path: ["side"] })
  .refine((r) => deviceSideAllowed(r.kind) || r.side === null, { error: "Only a central line has a side", path: ["side"] })
  .refine((r) => r.insertedByStaffId !== null || DEVICE_PRE_ADMISSION_WHERE.includes(r.insertedWhere), { error: "Say who put it in", path: ["insertedByStaffId"] });

export const deviceRemoveRequest = z
  .object({
    version: rowVersion,
    removedAt: instant("Enter when the device was taken out"),
    reason: z.enum(DEVICE_REMOVAL_REASONS, { error: "Choose why it was taken out" }),
    reasonNote: textOrNull(DEVICE_NOTE_MAX, 3).default(null),
  })
  .strict()
  .refine((r) => r.reason !== "OTHER" || r.reasonNote !== null, { error: "Say why, when the reason is Other", path: ["reasonNote"] });

// ---- The board and the report
export const icuBoardQuery = z.object({ unitId: uuid("Choose the unit").optional() }).strict();
const MONTH_MESSAGE = "Choose the month as YYYY-MM";
const month = z.string({ error: MONTH_MESSAGE }).refine(isMonth, hold(MONTH_MESSAGE));
export const DEVICE_DAYS_SCOPES = Object.freeze(["ICU", "ALL"]);
export const deviceDaysQuery = z
  .object({
    month,
    scope: z.enum(DEVICE_DAYS_SCOPES, { error: "Choose ICU units or all units" }).default("ICU"),
    unitId: uuid("Choose the unit").optional(),
  })
  .strict();
