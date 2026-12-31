// Request schemas and answer shapes for the staff side of feedback (Phase 2 slice 35, Quality and governance): the slip, the paper form, the status of a
// visit or stay, and the scores, comments and complaint times reports. Shared by the API and the web app. The patient's own page is ./patient-feedback.js
// (a separate server); complaints are ./complaints.js. The pure rules (aspects per source, slip windows, link expiry, low score, doctor minimum, range limits)
// are ../feedback-rules.js, re-exported here; SQL that mirrors them (his_feedback_open, his_feedback_submit, reports) is proved to agree by a test.
// Every request object is strict: an unknown key (a patient, a score, a status, a token, a department on a slip) is a 422. Dates are YYYY-MM-DD hospital dates;
// instants are ISO strings (UTC, with an offset); ids are random UUIDs. No patient data is in a URL or a log, and a search or report is a POST.
//
// ROUTES. All under /api/v1/quality/feedback (the quality module's router). (IK) = the creating POST takes an Idempotency-Key header. An id the caller may not
// reach is 404 not_found (never 403). A source (a visit or stay) outside the caller's reach is 404 too. A route with a fixed word is matched before any :id.
//
//   POST /quality/feedback/links           (IK) make a slip: linkRequest -> 201 linkAnswer                                  [quality.feedback.slip; for a DISCHARGE source scoped to the unit of the stay's last bed]
//                                               Voids the source's OPEN link (REPRINTED) and makes a new one. The token is never stored in plain text anywhere, the idempotency store
//                                               included: a replay of the same key answers the same linkId with url: null (the screen says to print again).
//                                               404 not_found; 422 feedback_not_allowed { reason: SLIP_REFUSALS }; 409 feedback_already_received.
//   POST /quality/feedback/paper           (IK) enter a paper form: paperRequest -> 201 paperAnswer                         [quality.feedback.slip, as above]
//                                               Records a PAPER response, voids an OPEN link (PAPER_ENTERED) and opens a complaint by FC8/FC9. 404 not_found; 422 feedback_not_allowed
//                                               { reason }; 422 feedback_date_not_allowed { reason: PAPER_DATE_PROBLEMS }; 409 feedback_already_received.
//   POST /quality/feedback/sources/status  the state of a visit or stay for the visit page and stay page: sourceRequest -> sourceStatusAnswer   [quality.feedback.slip, as above]
//   GET  /quality/feedback/lookups         lookupsAnswer: the departments the caller may filter by, the aspects, the limits               [quality.feedback.read hospital-wide, or quality.complaint.handle (own department)]
//   POST /quality/feedback/scores          scoresRequest -> scoresAnswer                                                                  [quality.feedback.read hospital-wide: every department; quality.complaint.handle: own department only]
//   POST /quality/feedback/comments        commentsRequest -> commentsAnswer (no patient identity: FC18)                                  [same readers]
//   POST /quality/feedback/complaints-report  complaintsReportRequest -> complaintsReportAnswer                                           [same readers]
// A head of department asking for another department (departmentId) is 404 not_found; asking for none gets their own department. Range: from and to come together,
// at most 366 days counting both ends (FC15), else 422 validation.
//
// Shared shapes.
//   Source: { kind: "OPD_VISIT", encounterId } | { kind: "DISCHARGE", admissionId }
//   Answers (FEEDBACK ANSWERS, exactly what his_feedback_submit accepts as jsonb):
//     { overall: 1..5, aspects: { doctorCare?, waitingTime?, frontDesk?, cleanliness?, nursingCare?, food?, billingDischarge?: 1..5 }, comment: string|null (<= 1000),
//       wantsContact: boolean, complaint: boolean, complaintText: string|null (10..2000 when complaint is true; null when false) }
//     The aspects must be those of the source's kind (FEEDBACK_ASPECTS); an aspect of the other kind is refused.
//   linkAnswer: { linkId, url: string|null, expiresOn: date, departmentName, serviceDate: date, kind: "OPD_VISIT"|"DISCHARGE" }
//   paperAnswer: { responseId, complaintNumber: string|null }
//   sourceStatusAnswer: { kind, state: "ANSWERED"|"OPEN_LINK"|"ELIGIBLE"|"NOT_ELIGIBLE", canPrint: boolean (a slip may be made, or made again), canEnterPaper: boolean,
//       openLinkExpiresOn: date|null (state OPEN_LINK), response: { channel: "ONLINE"|"PAPER", receivedOn: date }|null (state ANSWERED),
//       refusal: SLIP_REFUSALS|null (state NOT_ELIGIBLE or ANSWERED: ALREADY_ANSWERED), lastSlipDay: date|null }
//     Order: ANSWERED, then NOT_ELIGIBLE, then OPEN_LINK, then ELIGIBLE. An OPEN_LINK whose source is past the slip window still shows its expiry but canPrint is false.
//   lookupsAnswer: { departments: [{ id, name }] (all for quality.feedback.read, the own one for a head), aspects: { OPD_VISIT: [{ key, label }], DISCHARGE: [..] }, minCount: 5, rangeDays: 366 }
//   scoresAnswer: { from, to, minCount: 5, departments: [DepartmentScore], totals: Stats & { slipsMade, slipsAnswered, responseRatePercent: number|null } }
//     Stats: { count, average: number|null (1 decimal), shareHigh: number|null (percent scoring 4 or 5), shareLow: number|null (percent scoring 1 or 2) }
//     DepartmentScore: { departmentId, departmentName, stats: Stats, online, paper, aspects: [{ aspect: ASPECT key, label, count, average: number|null }],
//       slipsMade, slipsAnswered, responseRatePercent: number|null, doctors: [DoctorScore] }
//     DoctorScore: { staffId, fullName, count, enough: boolean (count >= minCount), stats: Stats|null (null when not enough: the screen says "Fewer than 5 answers"),
//       aspects: [..]|null (null when not enough) }
//     Slips made = links made in the range (by the date made, hospital time); answered = those used. Online and paper responses are counted by received date.
//   commentsAnswer: { rows: [{ id, departmentId, departmentName, receivedOn: date, overall: 1..5, channel, kind: source kind, comment: string }], nextCursor }
//     Only responses with a comment, newest first. No patient, no doctor, no visit id.
//   complaintsReportAnswer: { from, to, departments: [{ departmentId, departmentName, received, open, overdue, repliedOnTime, medianDaysToReply: number|null }], totals: same without name }
//     Received is counted by the date received; open and overdue are as of today (IST) over the complaints received in the range; replied on time is the replied
//     complaints whose reply date is on or before the due date; the median is over complaints replied (whole IST days, 1 decimal).
import { z } from "zod";
import { isDateOnly } from "../dates.js";
import {
  answersProblem,
  DOCTOR_MIN_ANSWERS,
  FEEDBACK_ASPECT_KEYS,
  FEEDBACK_CHANNELS,
  FEEDBACK_LIMITS,
  FEEDBACK_SOURCE_KINDS,
  SLIP_REFUSALS,
  feedbackRangeProblem,
} from "../feedback-rules.js";
import { hold, textOrNull, uuid } from "./common.js";

export * from "../feedback-rules.js";
export { emptyRequest } from "./common.js";

// ---- Field pieces
const DATE_MESSAGE = "Enter a real date as YYYY-MM-DD";
export const feedbackDate = z.string({ error: DATE_MESSAGE }).refine(isDateOnly, hold(DATE_MESSAGE));
const score = (message) => z.int({ error: message }).min(1, hold(message)).max(5, hold(message));
const cursor = z.string({ error: "Not a valid page" }).max(400, "Not a valid page").optional();

/** The visit or stay a slip or paper form is for. */
export const feedbackSource = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("OPD_VISIT"), encounterId: uuid("Not a valid visit") }).strict(),
    z.object({ kind: z.literal("DISCHARGE"), admissionId: uuid("Not a valid stay") }).strict(),
  ],
  { error: "Choose a visit or a stay" },
);

const aspectShape = Object.fromEntries(FEEDBACK_ASPECT_KEYS.map((k) => [k, score("Choose a score from 1 to 5").optional()]));
/** The aspects object: only the known aspects, each 1 to 5. Whether they are those of a source's kind is answersProblem(kind, answers). */
export const feedbackAspects = z.object(aspectShape).strict();

/**
 * The answers (see the header). Kind-independent: the aspects may be any known aspect. The server (and his_feedback_submit) checks them against the link's
 * kind; use `answersFor(kind)` where the kind is known.
 */
export const feedbackAnswers = z
  .object({
    overall: score("Choose how it was overall, from Very poor to Very good"),
    aspects: feedbackAspects.default({}),
    comment: textOrNull(FEEDBACK_LIMITS.commentMax).default(null),
    wantsContact: z.boolean({ error: "Choose yes or no" }).default(false),
    complaint: z.boolean({ error: "Choose yes or no" }).default(false),
    complaintText: textOrNull(FEEDBACK_LIMITS.complaintTextMax, FEEDBACK_LIMITS.complaintTextMin).default(null),
  })
  .strict()
  .superRefine((v, ctx) => {
    const p = answersProblem("OPD_VISIT", { ...v, aspects: {} });
    if (p === "COMPLAINT_TEXT") {
      ctx.addIssue({
        code: "custom",
        path: ["complaintText"],
        message: v.complaint ? `Write what the complaint is about (at least ${FEEDBACK_LIMITS.complaintTextMin} characters)` : "Tick the complaint box to send a complaint",
      });
    }
  });

/** The answers checked against the aspects of one source kind. */
export const answersFor = (kind) =>
  feedbackAnswers.superRefine((v, ctx) => {
    if (answersProblem(kind, v) === "UNKNOWN_ASPECT") ctx.addIssue({ code: "custom", path: ["aspects"], message: "That question is not asked for this kind of visit" });
  });

// ---- Requests
/** POST /quality/feedback/links (Idempotency-Key). */
export const linkRequest = z.object({ source: feedbackSource }).strict();
/** POST /quality/feedback/sources/status */
export const sourceRequest = z.object({ source: feedbackSource }).strict();
/** POST /quality/feedback/paper (Idempotency-Key): `receivedOn` is the date on the form (not in the future, at most 30 days back: the server's 422 feedback_date_not_allowed). */
export const paperRequest = z
  .object({ source: feedbackSource, answers: feedbackAnswers, receivedOn: feedbackDate })
  .strict()
  .superRefine((v, ctx) => {
    if (answersProblem(v.source.kind, v.answers) === "UNKNOWN_ASPECT") ctx.addIssue({ code: "custom", path: ["answers", "aspects"], message: "That question is not asked for this kind of visit" });
  });

const rangeFields = { from: feedbackDate, to: feedbackDate };
const rangeOk = (v) => feedbackRangeProblem(v.from, v.to) === null;
const rangeMessage = "Choose the first date before the last, and at most 366 days";
/** POST /quality/feedback/scores */
export const scoresRequest = z
  .object({ ...rangeFields, departmentId: uuid("Choose the department").optional() })
  .strict()
  .refine(rangeOk, { error: rangeMessage, path: ["to"] });
/** POST /quality/feedback/comments: `maxOverall` keeps the comments of answers scoring at most it (for example 2 for the low scores). */
export const commentsRequest = z
  .object({ ...rangeFields, departmentId: uuid("Choose the department").optional(), maxOverall: score("Choose a score from 1 to 5").optional(), cursor })
  .strict()
  .refine(rangeOk, { error: rangeMessage, path: ["to"] });
/** POST /quality/feedback/complaints-report */
export const complaintsReportRequest = z
  .object(rangeFields)
  .strict()
  .refine(rangeOk, { error: rangeMessage, path: ["to"] });

// ---- Answers (what the screens read)
const dateOut = z.string();
const sourceKind = z.enum(FEEDBACK_SOURCE_KINDS);
const channel = z.enum(FEEDBACK_CHANNELS);
const nullableNumber = z.number().nullable();
const nextCursor = z.string().nullable();

export const linkAnswer = z.object({ linkId: z.string(), url: z.string().nullable(), expiresOn: dateOut, departmentName: z.string(), serviceDate: dateOut, kind: sourceKind });
export const paperAnswer = z.object({ responseId: z.string(), complaintNumber: z.string().nullable() });

export const SOURCE_STATES = Object.freeze(["ANSWERED", "OPEN_LINK", "ELIGIBLE", "NOT_ELIGIBLE"]);
export const sourceStatusAnswer = z.object({
  kind: sourceKind,
  state: z.enum(SOURCE_STATES),
  canPrint: z.boolean(),
  canEnterPaper: z.boolean(),
  openLinkExpiresOn: dateOut.nullable(),
  response: z.object({ channel, receivedOn: dateOut }).nullable(),
  refusal: z.enum(SLIP_REFUSALS).nullable(),
  lastSlipDay: dateOut.nullable(),
});

export const stats = z.object({ count: z.number(), average: nullableNumber, shareHigh: nullableNumber, shareLow: nullableNumber });
const aspectRow = z.object({ aspect: z.enum(FEEDBACK_ASPECT_KEYS), label: z.string(), count: z.number(), average: nullableNumber });
export const doctorScore = z.object({
  staffId: z.string(),
  fullName: z.string(),
  count: z.number(),
  enough: z.boolean(),
  stats: stats.nullable(),
  aspects: z.array(aspectRow).nullable(),
});
const rate = { slipsMade: z.number(), slipsAnswered: z.number(), responseRatePercent: nullableNumber };
export const departmentScore = z.object({
  departmentId: z.string(),
  departmentName: z.string(),
  stats: stats,
  online: z.number(),
  paper: z.number(),
  aspects: z.array(aspectRow),
  ...rate,
  doctors: z.array(doctorScore),
});
export const scoresAnswer = z.object({ from: dateOut, to: dateOut, minCount: z.literal(DOCTOR_MIN_ANSWERS), departments: z.array(departmentScore), totals: stats.extend(rate) });

export const commentRow = z.object({
  id: z.string(),
  departmentId: z.string(),
  departmentName: z.string(),
  receivedOn: dateOut,
  overall: z.number(),
  channel,
  kind: sourceKind,
  comment: z.string(),
});
export const commentsAnswer = z.object({ rows: z.array(commentRow), nextCursor });

const complaintsTimes = {
  received: z.number(),
  open: z.number(),
  overdue: z.number(),
  repliedOnTime: z.number(),
  medianDaysToReply: nullableNumber,
};
export const complaintsReportAnswer = z.object({
  from: dateOut,
  to: dateOut,
  departments: z.array(z.object({ departmentId: z.string(), departmentName: z.string(), ...complaintsTimes })),
  totals: z.object(complaintsTimes),
});

export const lookupsAnswer = z.object({
  departments: z.array(z.object({ id: z.string(), name: z.string() })),
  aspects: z.object({ OPD_VISIT: z.array(z.object({ key: z.enum(FEEDBACK_ASPECT_KEYS), label: z.string() })), DISCHARGE: z.array(z.object({ key: z.enum(FEEDBACK_ASPECT_KEYS), label: z.string() })) }),
  minCount: z.literal(DOCTOR_MIN_ANSWERS),
  rangeDays: z.number(),
});
