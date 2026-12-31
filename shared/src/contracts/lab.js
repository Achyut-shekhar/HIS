// Request schemas for the laboratory (Phase 1 slice 11,
// docs/decisions/0015-laboratory.md, API table), shared by the API and
// the web app. Every object is strict: an unknown key (a price, a status, a
// flag, a sampleNo on collect, a reference range, ...) is a 422. Flags, ranges
// and deltas are computed by the server; a result request carries values only.
// Numeric values travel as decimal STRINGS ("13.5"), never floats.
//
// The answers (the API builds them in one place each; times are UTC ISO strings,
// dates YYYY-MM-DD; no patient data is ever in a URL):
//
// Person: { staffId, fullName }.   PatientBrief: { id, uhid, fullName, sex, ageText, ageEstimated }.
//
// POST /lab/collection/search -> { visits: [{ encounterId, visitNo, serviceDate,
//     patient: PatientBrief, doctor: { fullName },
//     tests: [{ orderItemId, name, container: SAMPLE_CONTAINERS, priority: "ROUTINE"|"URGENT",
//               state: "WAITING_FOR_PAYMENT"|"READY"|"RECOLLECT"|"COLLECTED", recollectReason: REJECT_REASONS|null }] }], nextCursor }
//   Urgent visits first. WAITING_FOR_PAYMENT tests cannot be collected. RECOLLECT tests belong to a rejected sample.
//
// POST /lab/visits/:encounterId/collect (201) -> { samples: [{ id, sampleNo, container, status: "COLLECTED",
//     collectedAt, collectedBy: Person, idConfirmedBy: Person, idConfirmedAt, tests: [{ orderItemId, name }] }] }
//
// GET /lab/samples/:id/label -> { label: { sampleNo, barcodeValue, container, containerLabel,
//     patient: { fullName, uhid, ageText, sex }, tests: [name], collectedAt, urgent } }
//   barcodeValue is the sample number, drawn as Code 128 by the web app.
//
// POST /lab/samples/receive -> { sample: { id, version, sampleNo, status: "RECEIVED", receivedAt, receivedBy: Person, patient, tests: [name] } }
// POST /lab/samples/:id/reject -> { sample: { id, version, sampleNo, status: "REJECTED", rejectReason, rejectNote, rejectedAt },
//                                   recollection: { id, sampleNo|null, status: "AWAITING_COLLECTION", tests: [name] } }
//
// POST /lab/worklist/search -> { tests: [{ orderItemId, version, name, priority, sampleNo, container, patient: PatientBrief,
//     doctor: { fullName }, status: LAB_TEST_STATUSES, hasCritical, receivedAt, resultedAt, verifiedAt, releasedAt }], nextCursor }
//
// GET /lab/tests/:orderItemId -> { test: { orderItemId, version, name, status: LAB_TEST_STATUSES, needsPathologist, priority,
//     sample: { id, sampleNo, container, collectedAt, receivedAt }, patient: PatientBrief, rangeSetVersion, provisional: true,
//     parameters: [{ code, name, unit, kind: PARAMETER_KINDS, decimals, order,
//        range: { low, high, text } | null, critical: { low, high } | null,
//        value: string | null, flag: RESULT_FLAGS | null, delta: boolean, previousValue: string | null, previousAt: date | null, change: string | null }],
//     enteredBy: Person | null, verifiedBy: Person | null, releasedBy: Person | null,
//     versions: [{ versionNo, releasedAt, amendReason }] } }
//
// PUT /lab/tests/:orderItemId/result -> the same { test } after saving (flags, deltas filled in).
// POST /lab/tests/:orderItemId/verify -> { test, released: boolean, critical: { id } | null }
// POST /lab/tests/:orderItemId/release (201) -> { test, report: ReportSummary }
// POST /lab/tests/:orderItemId/amend (201) -> { test, report: ReportSummary }   ReportSummary: { versionNo, releasedAt }
//
// GET /lab/visits/:encounterId/results -> { visitId, tests: [{ orderItemId, name, status: LAB_STATUS_WORDS, statusText, sampleRejectedReason,
//     released: ReportView | null, criticalPending: { value, parameter, flag } | null (verified by the lab, not yet released),
//     critical: { id, status: "open"|"overdue"|"closed", acknowledgeable: boolean } | null }] }
//   The OPD nurse (lab.status.read only) gets the same list with released and criticalPending always null.
//
// GET /lab/tests/:orderItemId/report?version= -> { report: ReportView }
//   ReportView: { versionNo, latestVersionNo, amended: boolean, amendReason, releasedAt, hospitalName,
//     patient: PatientBrief, sampleNo, collectedAt, receivedAt, testName, rangeSetVersion, provisional, provisionalLine,
//     parameters: [{ name, unit, value, flag, range: { low, high, text } | null, delta, previousValue, previousAt }],
//     enteredBy: Person, verifiedBy: Person, releasedBy: Person, versions: [{ versionNo, releasedAt, amendReason }] }
//
// POST /lab/critical/search -> { entries: [{ id, status: CRITICAL_STATUSES (overdue is computed), openedAt, ageMinutes,
//     testName, parameter, value, flag, patient: PatientBrief, doctor: { staffId, fullName }, verifiedBy: Person,
//     closedAt, closedHow: "COMMUNICATION"|"ACKNOWLEDGED"|null, recipient: { name, role, how, toldAt, readBack } | null }],
//     overdueCount, nextCursor }
// POST /lab/critical/:id/communication (201) and /acknowledge -> { entry } (as above)
//
// GET /opd/visits/:id/orders/recent?serviceIds= -> { recent: [{ serviceId, orderedOn: date, daysAgo, fromUhid: string | null }] }
//   lab services ordered and not cancelled within DUPLICATE_TEST_DAYS on any visit of the patient; a warning only.
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  COMMUNICATION_HOWS,
  CRITICAL_STATUSES,
  MAX_COLLECT_CONTAINERS,
  MAX_ITEMS_PER_CONTAINER,
  MAX_RESULT_VALUES,
  MAX_TEXT_RESULT_LENGTH,
  REJECT_REASONS,
  SAMPLE_CONTAINERS,
  SAMPLE_NO_PATTERN,
  WORKLIST_TABS,
  isDecimalString,
} from "../lab-rules.js";
import { HIDDEN, HIDDEN_MESSAGE, OTHER_NEEDS_NOTE, collapse, hold, listCursor, noteText, requiredText, rowVersion, uuid } from "./common.js";

export * from "../lab-rules.js";

const noRepeats = (list) => new Set(list).size === list.length;

// ---- Params and queries
export const labEncounterParams = z.object({ encounterId: uuid("Not a valid visit id") }).strict();
export const labOrderItemParams = z.object({ orderItemId: uuid("Not a valid order item id") }).strict();
export const labSampleIdParams = z.object({ id: uuid("Not a valid sample id") }).strict();
export const criticalIdParams = z.object({ id: uuid("Not a valid critical value id") }).strict();

/** GET /lab/tests/:orderItemId/report?version=: a report version number; absent is the latest. */
export const reportQuery = z
  .object({ version: z.coerce.number({ error: "Not a valid version" }).int({ error: "Not a valid version" }).min(1, "Not a valid version").max(1000, "Not a valid version").optional() })
  .strict();

/** GET /opd/visits/:id/orders/recent?serviceIds=a,b: comma-separated service ids (1 to 50). */
export const recentOrdersQuery = z
  .object({
    serviceIds: z
      .string({ error: "Choose the tests" })
      .max(2000, "Too many tests")
      .transform((s) => s.split(",").map((x) => x.trim().toLowerCase()))
      .pipe(
        z
          .array(z.uuid({ error: "Not a valid service id" }), { error: "Choose the tests" })
          .min(1, "Choose the tests")
          .max(50, "Choose at most 50 tests")
          .refine(noRepeats, hold("A test is listed twice")),
      ),
  })
  .strict();

// ---- Collection
/** POST /lab/collection/search */
export const collectionSearchRequest = z.object({ cursor: listCursor.optional() }).strict();

/** POST /lab/visits/:encounterId/collect (Idempotency-Key). The server requires idChecked to be literally true. */
export const collectRequest = z
  .object({
    idChecked: z.literal(true, { error: "Confirm the patient's name and UHID with the patient first" }),
    containers: z
      .array(
        z
          .object({
            container: z.enum(SAMPLE_CONTAINERS, { error: "Choose the container" }),
            orderItemIds: z
              .array(uuid("Not a valid order item id"), { error: "Choose the tests" })
              .min(1, "Choose at least one test")
              .max(MAX_ITEMS_PER_CONTAINER, `At most ${MAX_ITEMS_PER_CONTAINER} tests in one container`)
              .refine(noRepeats, hold("A test is listed twice")),
          })
          .strict(),
        { error: "Choose the containers" },
      )
      .min(1, "Choose at least one container")
      .max(MAX_COLLECT_CONTAINERS, `At most ${MAX_COLLECT_CONTAINERS} containers at once`),
  })
  .strict()
  .superRefine((v, ctx) => {
    const containers = v.containers.map((c) => c.container);
    if (!noRepeats(containers)) ctx.addIssue({ code: "custom", message: "A container is listed twice: one sample per container", path: ["containers"] });
    const ids = v.containers.flatMap((c) => c.orderItemIds);
    if (!noRepeats(ids)) ctx.addIssue({ code: "custom", message: "A test is in two containers", path: ["containers"] });
  });

// ---- Receiving
const sampleNo = z
  .string({ error: "Scan or type the sample number" })
  .overwrite((s) => s.trim().toUpperCase())
  .refine((s) => SAMPLE_NO_PATTERN.test(s), hold("Enter the sample number as printed, like SM-2627-000001"));
/** POST /lab/samples/receive: a scanner types the number and presses Enter. */
export const receiveRequest = z.object({ sampleNo }).strict();

/** POST /lab/samples/:id/reject (Idempotency-Key): OTHER needs a note. */
export const rejectRequest = z
  .object({
    version: rowVersion,
    reason: z.enum(REJECT_REASONS, { error: "Choose the reason" }),
    note: noteText(200).default(null),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.reason === "OTHER" && v.note === null) ctx.addIssue({ code: "custom", message: OTHER_NEEDS_NOTE, path: ["note"] });
  });

// ---- Worklist
/** POST /lab/worklist/search */
export const worklistSearchRequest = z.object({ tab: z.enum(WORKLIST_TABS, { error: "Choose a list" }), cursor: listCursor.optional() }).strict();

// ---- Results
const parameterCode = z
  .string({ error: "Name the parameter" })
  .overwrite((s) => s.trim().toUpperCase())
  .refine((s) => /^[A-Z][A-Z0-9_]{0,29}$/.test(s), hold("Not a valid parameter code"));
/**
 * A typed value: a decimal (up to 9 digits, 4 places) or text (up to 200 characters, no hidden characters).
 * Numbers sent as JSON numbers are refused: send a string, so nothing is rounded on the way.
 * Whether a parameter takes a number or text is checked by the server against the definition (result_invalid).
 */
const resultValue = z
  .string({ error: "Enter the value as text, like 13.5" })
  .overwrite(collapse)
  .refine((s) => s.length >= 1, hold("Enter a value"))
  .refine((s) => s.length <= MAX_TEXT_RESULT_LENGTH, hold(`Use at most ${MAX_TEXT_RESULT_LENGTH} characters`))
  .refine((s) => !HIDDEN.test(s), hold(HIDDEN_MESSAGE));
const values = z
  .array(z.object({ parameter: parameterCode, value: resultValue }).strict(), { error: "Enter the values" })
  .min(1, "Enter at least one value")
  .max(MAX_RESULT_VALUES, `At most ${MAX_RESULT_VALUES} values`)
  .refine((l) => noRepeats(l.map((v) => v.parameter)), hold("A parameter is listed twice"));

/** PUT /lab/tests/:orderItemId/result: saves and runs the checks; callable until verified. */
export const saveResultRequest = z.object({ version: rowVersion, values }).strict();
/** POST /lab/tests/:orderItemId/verify, /release */
export const testVersionRequest = z.object({ version: rowVersion }).strict();
export const verifyRequest = testVersionRequest;
export const releaseRequest = testVersionRequest;
/** POST /lab/tests/:orderItemId/amend (Idempotency-Key): a pathologist, with the reason and every value as amended. */
export const amendRequest = z
  .object({ version: rowVersion, reason: requiredText(200, 5, "Write the reason for the amendment (at least 5 characters)"), values })
  .strict();

/** Whether a typed value suits a parameter kind: NUMERIC needs a decimal, TEXT any text. */
export const valueFitsKind = (kind, value) => (kind === "NUMERIC" ? isDecimalString(value) : typeof value === "string" && value.length > 0);

// ---- Critical values
/** POST /lab/critical/search */
export const criticalSearchRequest = z.object({ status: z.enum(CRITICAL_STATUSES, { error: "Choose a list" }), cursor: listCursor.optional() }).strict();

const recipientText = (max, min, message) => requiredText(max, min, message);
const isoInstant = z
  .string({ error: "Enter the time as a date and time" })
  .refine((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && isDateOnly(s.slice(0, 10)) && !Number.isNaN(Date.parse(s)), hold("Enter the time as a date and time with its zone"));

/**
 * POST /lab/critical/:id/communication (Idempotency-Key): who was told, how and when, with a confirmed read-back.
 * toldAt is optional (the server's now); the server refuses a time in the future or before the entry opened.
 */
export const communicationRequest = z
  .object({
    toName: recipientText(80, 2, "Enter the name of the person told"),
    toRole: recipientText(60, 2, "Enter the role of the person told"),
    how: z.enum(COMMUNICATION_HOWS, { error: "Choose phone or in person" }),
    toldAt: isoInstant.optional(),
    readBack: z.literal(true, { error: "Confirm the person read the value back" }),
  })
  .strict();

/** POST /lab/critical/:id/acknowledge: the ordering doctor, no fields. */
export { emptyRequest as acknowledgeRequest } from "./common.js";
