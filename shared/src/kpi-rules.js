// The KPI dictionary's catalogue and the monthly pack's arithmetic (Phase 2 slice 37, Quality and governance), pure. A KPI is defined here in code (its label,
// unit, direction and exactly what is counted); its words and target are signed by the medical superintendent as dated versions. A KPI shows no number without a
// signed definition whose formula version is the code's. Nothing here reads the clock, the database or patient data.
//
// MM numbers refer to docs/decisions/0041-monthly-mis.md and the handover's open decisions (section 11V). MM1: every KPI and definition is
// provisional until the KPI companion document is supplied.
//
// DECISIONS WHERE THE SPEC WAS SILENT:
//  - All figures are whole numbers rounded half up on the exact fraction, with integers only (BigInt inside): `ratioScaled(n, d, scale)` is n * scale / d. A
//    percentage in tenths is scale 1000 (deriveTenths), a rate per 1000 patient-days in tenths is scale 10000, a score in tenths from a sum of 1..5 answers is scale 10,
//    days in tenths from stay-days already in tenths is scale 1. Null when the numerator or denominator is missing, the denominator is 0 or less, the numerator is
//    negative, or a value is not a safe integer.
//  - Incidents per 1000 patient-days use the sum of the daily "beds occupied at midnight" as patient-days (MM8): the formula names it as `denominatorDaily`.
//  - The monthly measure for OT cases closed by surgeon is `ot.cases_closed` (not `ot.surgeries`, which is already the daily number's code), so no code is used twice.
//  - A status is decided in this order: UNSIGNED (no signed version), NO_SOURCE (signed, but the formula has no source), NEEDS_RESIGNING (the signed version's formula
//    version is not the catalogue's), NO_DATA (a measure is null, the denominator is 0, or fewer than `minDenominator` answers), else SIGNED. A value is returned
//    only for SIGNED; numerator and denominator are returned whenever they can be worked out, so the pack keeps what was counted.
//  - A KPI's dictionary status is the same list without NO_DATA (a month decides that).
import { addDays, daysBetween, isDateOnly } from "./dates.js";
import { DERIVED, MEASURES, deriveTenths } from "./mis-rules.js";
import { DOCTOR_MIN_ANSWERS } from "./feedback-rules.js";
import { formatPaise } from "./money.js";

// ---- Words and limits
export const KPI_CATEGORIES = Object.freeze(["ACTIVITY", "FINANCE", "QUALITY", "SCORECARD"]);
export const KPI_CATEGORY_LABELS = Object.freeze({ ACTIVITY: "Activity", FINANCE: "Finance", QUALITY: "Quality indicators", SCORECARD: "Doctor scorecard" });
export const KPI_UNITS = Object.freeze(["COUNT", "PAISE", "PERCENT_TENTHS", "PER_1000_TENTHS", "DAYS_TENTHS", "SCORE_TENTHS", "MINUTES"]);
export const KPI_UNIT_LABELS = Object.freeze({
  COUNT: "Count",
  PAISE: "Rupees",
  PERCENT_TENTHS: "Percent",
  PER_1000_TENTHS: "Per 1000 patient-days",
  DAYS_TENTHS: "Days",
  SCORE_TENTHS: "Score out of 5",
  MINUTES: "Minutes",
});
export const KPI_DIRECTIONS = Object.freeze(["HIGHER_BETTER", "LOWER_BETTER", "NEITHER"]);
export const KPI_DIRECTION_LABELS = Object.freeze({ HIGHER_BETTER: "Higher is better", LOWER_BETTER: "Lower is better", NEITHER: "Neither: it describes the work done" });
export const FORMULA_KINDS = Object.freeze(["DAILY_SUM", "DAILY_RATIO", "MONTHLY", "MONTHLY_RATIO", "NO_SOURCE", "DOCTOR", "DOCTOR_RATIO"]);
/** A KPI's status in a pack (and in the dictionary, which never says NO_DATA). */
export const KPI_STATUSES = Object.freeze(["SIGNED", "UNSIGNED", "NEEDS_RESIGNING", "NO_SOURCE", "NO_DATA"]);
export const KPI_STATUS_LABELS = Object.freeze({
  SIGNED: "Signed",
  UNSIGNED: "Not signed",
  NEEDS_RESIGNING: "Needs re-signing",
  NO_SOURCE: "No data source",
  NO_DATA: "No data",
});
/** The dictionary's statuses (a month's "No data" does not apply to a definition). */
export const KPI_DICTIONARY_STATUSES = Object.freeze(["SIGNED", "UNSIGNED", "NEEDS_RESIGNING", "NO_SOURCE"]);

export const PACK_AUDIENCES = Object.freeze(["SHADOW", "LIVE"]);
export const PACK_AUDIENCE_LABELS = Object.freeze({ SHADOW: "Shadow: only the medical superintendent sees it", LIVE: "Live: doctors first, then the readers" });
export const MONTHLY_AUDIENCE_PROBLEMS = Object.freeze(["INVALID", "IN_THE_PAST"]);
export const MONTHLY_AUDIENCE_PROBLEM_TEXT = Object.freeze({ INVALID: "Choose a month", IN_THE_PAST: "Choose this month or a later one" });

/** Days from the build the doctors alone see their scorecard (MM3). */
export const DOCTOR_WINDOW_DAYS = 3;
/** A department's figure is stored and shown only with at least this many doctors with a scorecard (MM5). */
export const DEPARTMENT_MIN_DOCTORS = 3;
/** A doctor's feedback average is shown from this many answers (FC16, MM5). */
export const SCORECARD_MIN_ANSWERS = DOCTOR_MIN_ANSWERS;
export const QUERY_TEXT_MIN = 5;
export const QUERY_TEXT_MAX = 500;
export const QUERIES_PER_SCORECARD = 3;
export const QUERY_STATES = Object.freeze(["OPEN", "ANSWERED"]);
export const QUERY_STATE_LABELS = Object.freeze({ OPEN: "Open", ANSWERED: "Answered" });
export const KPI_TEXT_LIMITS = Object.freeze({ meaningMin: 20, meaningMax: 1000, numeratorMax: 300, denominatorMax: 300, exclusionsMax: 1000, reasonMin: 5, reasonMax: 300 });
export const RELEASE_REASON_LIMITS = Object.freeze({ min: 5, max: 300 });
export const PACK_PAGE_SIZE = 24;
export const SCORECARD_PAGE_SIZE = 50;
export const QUERY_PAGE_SIZE = 30;
/** The approval kind that signs a KPI definition. */
export const KPI_DEFINITION_KIND = "mis.kpi_definition";
/** The job that builds the pack builds the month before the key month; it is due by this many minutes after the start of the 1st. */
export const MONTHLY_PACK_DEADLINE_MINUTES = 720;

// ---- Month helpers ("YYYY-MM")
const MONTH_RE = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
/** True for a real month written as YYYY-MM (years 0001 to 9999; the dates helpers need a real date). */
export const isMonth = (value) => typeof value === "string" && MONTH_RE.test(value) && Number(value.slice(0, 4)) >= 1 && isDateOnly(`${value}-01`);
function assertMonth(month) {
  if (!isMonth(month)) throw new TypeError("expected a real YYYY-MM month");
}
/** The month a YYYY-MM-DD date is in. */
export function monthOf(date) {
  if (!isDateOnly(date)) throw new TypeError("expected a real YYYY-MM-DD date");
  return date.slice(0, 7);
}
export const monthFirstDay = (month) => (assertMonth(month), `${month}-01`);
export function previousMonth(month) {
  assertMonth(month);
  return addDays(`${month}-01`, -1).slice(0, 7);
}
export function nextMonth(month) {
  assertMonth(month);
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${String(y + 1).padStart(4, "0")}-01` : `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}`;
}
export const monthLastDay = (month) => addDays(`${nextMonth(month)}-01`, -1);
/** { from, to }: the first and last hospital date of the month. */
export const monthRange = (month) => ({ from: monthFirstDay(month), to: monthLastDay(month) });
/** Every date of the month, oldest first (28 to 31 of them). */
export function monthDays(month) {
  const { from, to } = monthRange(month);
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
}
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "November 2026". */
export function monthLabel(month) {
  assertMonth(month);
  return `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${Number(month.slice(0, 4))}`;
}
/** Why a monthly audience month is refused, or null: INVALID (not a month) or IN_THE_PAST (before `currentMonth`). The current month is allowed. */
export function monthlyAudienceProblem(month, currentMonth) {
  if (!isMonth(month) || !isMonth(currentMonth)) return "INVALID";
  return month < currentMonth ? "IN_THE_PAST" : null;
}
/** The audience of the pack of `month` when the first LIVE month is `liveFromMonth` (null: not set, so SHADOW). */
export const packAudience = (liveFromMonth, month) => (isMonth(liveFromMonth) && isMonth(month) && month >= liveFromMonth ? "LIVE" : "SHADOW");
/** When the doctors' window ends: the build instant (ms, Date or ISO string) plus DOCTOR_WINDOW_DAYS. Returns an ISO string. */
export function releaseAtOf(builtAt) {
  const ms = builtAt instanceof Date ? builtAt.getTime() : new Date(builtAt).getTime();
  if (!Number.isFinite(ms)) throw new TypeError("expected an instant");
  return new Date(ms + DOCTOR_WINDOW_DAYS * 86_400_000).toISOString();
}
/** Whether the doctors' window has ended: `now` is at or after `releaseAt` (an early release is a row, not this test). */
export const isReleaseDue = (releaseAt, now) => new Date(now).getTime() >= new Date(releaseAt).getTime();

// ---- Monthly measures (M3). A module registers each code once; the mis module never imports a module.
const mm = (label, unit, module, byDoctor = false) => Object.freeze({ label, unit, module, byDoctor });
/** code -> { label, unit, module (the module that counts it), byDoctor (it also has a per-doctor form) }. */
export const MONTHLY_MEASURES = Object.freeze({
  "ip.stays_ended": mm("Stays ended in the month", "COUNT", "inpatient", true),
  "ip.stays_ended_death": mm("Stays ended in death", "COUNT", "inpatient", true),
  "ip.stays_ended_lama": mm("Stays ended by leaving against medical advice", "COUNT", "inpatient", true),
  "ip.stay_days_tenths": mm("Days of the stays ended (tenths of a day)", "COUNT", "inpatient", true),
  "ip.admissions": mm("Admissions started in the month", "COUNT", "inpatient", true),
  "ip.readmissions_30d": mm("Admissions within 30 days of a previous stay's end", "COUNT", "inpatient"),
  "ed.arrivals_month": mm("Emergency arrivals", "COUNT", "emergency"),
  "ed.returns_72h": mm("Emergency arrivals within 72 hours of an earlier arrival", "COUNT", "emergency"),
  "ot.bookings_due": mm("OT bookings starting in the month", "COUNT", "ot"),
  "ot.bookings_cancelled": mm("OT bookings cancelled", "COUNT", "ot"),
  "ot.cases_closed": mm("OT cases closed in the month", "COUNT", "ot", true),
  "opd.wait_median_minutes": mm("Median OPD wait, token to call-in (minutes)", "MINUTES", "opd"),
  "opd.consultations": mm("OPD consultations completed", "COUNT", "opd", true),
  "opd.consultations_new": mm("OPD consultations of new patients", "COUNT", "opd", true),
  "qa.incidents": mm("Incidents reported", "COUNT", "quality"),
  "qa.incidents_serious": mm("Serious incidents reported", "COUNT", "quality"),
  "qa.falls": mm("Patient falls reported", "COUNT", "quality"),
  "qa.medication_errors": mm("Medication errors reported", "COUNT", "quality"),
  "qa.pressure_injuries": mm("Pressure injuries reported", "COUNT", "quality"),
  "qa.reviews_due": mm("Death and LAMA reviews due", "COUNT", "quality"),
  "qa.reviews_on_time": mm("Death and LAMA reviews closed by the due date", "COUNT", "quality"),
  "qa.complaints_due": mm("Complaint replies due", "COUNT", "quality"),
  "qa.complaints_replied_on_time": mm("Complaints replied to by the due date", "COUNT", "quality"),
  "qa.complaints_linked": mm("Complaints linked to a doctor's visits or stays", "COUNT", "quality", true),
  "qa.feedback_answers": mm("Feedback answers received", "COUNT", "quality", true),
  "qa.feedback_score_sum": mm("Sum of the feedback scores (1 to 5)", "COUNT", "quality", true),
  "lab.tat_median_minutes": mm("Median lab turnaround, received to released (minutes)", "MINUTES", "lab"),
  "rad.tat_median_minutes": mm("Median radiology turnaround, study to first released report (minutes)", "MINUTES", "radiology"),
  "alerts.critical_raised": mm("Critical-value alerts raised", "COUNT", "mis"),
  "alerts.critical_on_time": mm("Critical-value alerts acknowledged in time", "COUNT", "mis"),
});
export const MONTHLY_MEASURE_CODES = Object.freeze(Object.keys(MONTHLY_MEASURES));
export const isMonthlyMeasureCode = (code) => typeof code === "string" && Object.hasOwn(MONTHLY_MEASURES, code);
/** The monthly measure codes that must also have a per-doctor form. */
export const BY_DOCTOR_MEASURE_CODES = Object.freeze(MONTHLY_MEASURE_CODES.filter((c) => MONTHLY_MEASURES[c].byDoctor));

// ---- Integer arithmetic
const isCount = (n) => Number.isSafeInteger(n);
/** numerator * scale / denominator rounded half up with integers only; null on a missing or negative numerator, a denominator of 0 or less, or an unsafe integer. */
export function ratioScaled(numerator, denominator, scale) {
  if (!isCount(numerator) || !isCount(denominator) || !isCount(scale) || scale <= 0 || denominator <= 0 || numerator < 0) return null;
  const top = BigInt(numerator) * BigInt(scale) * 2n + BigInt(denominator);
  const out = top / (2n * BigInt(denominator));
  return out > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(out);
}
/** A rate per 1000 (patient-days) in tenths: 12.5 per 1000 is 125. */
export const derivePer1000Tenths = (numerator, denominator) => ratioScaled(numerator, denominator, 10_000);
/** A score in tenths from a sum of 1..5 answers and the number of answers: 4.2 is 42. */
export const deriveScoreTenths = (sum, answers) => ratioScaled(sum, answers, 10);
export { deriveTenths };

// ---- The catalogue (M2)
const target = (min, max) => Object.freeze({ min, max });
const T_PERCENT = target(0, 1000);
const T_PER_1000 = target(0, 100_000);
const T_MINUTES = target(0, 10_080);
const T_SCORE = target(10, 50);
const T_DAYS = target(0, 3650);
const F = {
  dailySum: (measure) => Object.freeze({ kind: "DAILY_SUM", measure }),
  dailyRatio: (numerator, denominator) => Object.freeze({ kind: "DAILY_RATIO", numerator, denominator, scale: 1000 }),
  monthly: (measure) => Object.freeze({ kind: "MONTHLY", measure }),
  ratio: (numerator, denominator, scale = 1000, more = {}) => Object.freeze({ kind: "MONTHLY_RATIO", numerator, denominator, scale, ...more }),
  per1000: (numerator) => Object.freeze({ kind: "MONTHLY_RATIO", numerator, denominator: null, denominatorDaily: "ipd.beds_occupied", scale: 10_000 }),
  none: () => Object.freeze({ kind: "NO_SOURCE" }),
  doctor: (measure) => Object.freeze({ kind: "DOCTOR", measure }),
  doctorRatio: (numerator, denominator, scale, more = {}) => Object.freeze({ kind: "DOCTOR_RATIO", numerator, denominator, scale, ...more }),
};
const kpi = (code, label, category, unit, direction, formula, source, targetRange = null) =>
  Object.freeze({ code, label, category, unit, direction, formula, formulaVersion: 1, source, targetRange });

const SUM = "The total of the daily number over the days of the month, as frozen each morning";
const dsum = (code, label, measure, unit = "COUNT") =>
  kpi(code, label, code === "collections" ? "FINANCE" : "ACTIVITY", unit, "NEITHER", F.dailySum(measure), `${SUM}: ${MEASURES[measure].label}.`);
const PATIENT_DAYS = "patient-days (the beds occupied at the midnight count, added up over the month)";
const incident = (code, label, measure, what) =>
  kpi(code, label, "QUALITY", "PER_1000_TENTHS", "LOWER_BETTER", F.per1000(measure), `${what} reported in the month, per 1000 ${PATIENT_DAYS}.`, T_PER_1000);

/** The KPI catalogue, in the order the dictionary and the pack show it. Codes are stable: the formula version goes up when the code changes what is counted. */
export const KPIS = Object.freeze([
  // Activity
  dsum("opd_visits", "OPD visits", "opd.visits"),
  dsum("new_patients", "New patients registered", "patients.registrations"),
  dsum("emergency_arrivals", "Emergency arrivals", "ed.arrivals"),
  dsum("admissions", "Admissions", "ipd.admissions"),
  dsum("surgeries_done", "Surgeries done", "ot.surgeries"),
  dsum("lab_tests_reported", "Lab tests reported", "lab.tests_reported"),
  dsum("radiology_studies_reported", "Radiology studies reported", "rad.studies_reported"),
  kpi(
    "opd_to_inpatient",
    DERIVED.opd_to_inpatient.label,
    "ACTIVITY",
    "PERCENT_TENTHS",
    "NEITHER",
    F.dailyRatio("ipd.admissions_from_opd", "opd.visits"),
    "Admissions from OPD divided by OPD visits, both added up over the month.",
    T_PERCENT,
  ),
  kpi(
    "emergency_conversion",
    DERIVED.emergency_conversion.label,
    "ACTIVITY",
    "PERCENT_TENTHS",
    "NEITHER",
    F.dailyRatio("ed.admitted", "ed.arrivals"),
    "Emergency patients admitted divided by emergency arrivals, both added up over the month.",
    T_PERCENT,
  ),
  kpi(
    "bed_occupancy",
    DERIVED.bed_occupancy.label,
    "ACTIVITY",
    "PERCENT_TENTHS",
    "NEITHER",
    F.dailyRatio("ipd.beds_occupied", "ipd.beds_in_service"),
    "Beds occupied at midnight divided by beds in service at midnight, both added up over the month.",
    T_PERCENT,
  ),
  kpi(
    "avg_length_of_stay",
    "Average length of stay (days)",
    "ACTIVITY",
    "DAYS_TENTHS",
    "NEITHER",
    F.ratio("ip.stay_days_tenths", "ip.stays_ended", 1),
    "The days of every stay that ended in the month (all kinds of ending) divided by the number of those stays.",
    T_DAYS,
  ),
  kpi("opd_wait_median", "OPD waiting time (median minutes)", "ACTIVITY", "MINUTES", "LOWER_BETTER", F.monthly("opd.wait_median_minutes"), "The median minutes from the token being issued to the patient being called in, over the month's completed OPD visits.", T_MINUTES),
  kpi("ot_cancellation_rate", "OT cancellation rate", "ACTIVITY", "PERCENT_TENTHS", "LOWER_BETTER", F.ratio("ot.bookings_cancelled", "ot.bookings_due"), "OT bookings cancelled divided by OT bookings that start in the month.", T_PERCENT),
  // Finance
  dsum("collections", "Collections", "billing.collections", "PAISE"),
  // Quality indicators
  kpi("mortality_rate", "Inpatient mortality rate", "QUALITY", "PERCENT_TENTHS", "LOWER_BETTER", F.ratio("ip.stays_ended_death", "ip.stays_ended"), "Stays that ended in death divided by all stays that ended in the month.", T_PERCENT),
  kpi("lama_rate", "LAMA rate", "QUALITY", "PERCENT_TENTHS", "LOWER_BETTER", F.ratio("ip.stays_ended_lama", "ip.stays_ended"), "Stays that ended by leaving against medical advice divided by all stays that ended in the month.", T_PERCENT),
  kpi("readmission_30d", "Readmission within 30 days", "QUALITY", "PERCENT_TENTHS", "LOWER_BETTER", F.ratio("ip.readmissions_30d", "ip.admissions"), "Admissions started in the month whose patient had another stay end in the 30 days before, divided by all admissions started in the month.", T_PERCENT),
  kpi("ed_return_72h", "Return to emergency within 72 hours", "QUALITY", "PERCENT_TENTHS", "LOWER_BETTER", F.ratio("ed.returns_72h", "ed.arrivals_month"), "Emergency arrivals of the month whose patient had an earlier emergency arrival in the 72 hours before, divided by all emergency arrivals of the month.", T_PERCENT),
  incident("incidents_per_1000", "Incidents per 1000 patient-days", "qa.incidents", "Incidents"),
  incident("falls_per_1000", "Patient falls per 1000 patient-days", "qa.falls", "Patient falls"),
  incident("medication_errors_per_1000", "Medication errors per 1000 patient-days", "qa.medication_errors", "Medication errors"),
  incident("pressure_injuries_per_1000", "Pressure injuries per 1000 patient-days", "qa.pressure_injuries", "Pressure injuries"),
  kpi("serious_incidents", "Serious incidents", "QUALITY", "COUNT", "LOWER_BETTER", F.monthly("qa.incidents_serious"), "Incidents reported in the month that were graded serious (or reported as serious when not yet graded)."),
  kpi("reviews_on_time", "Death and LAMA reviews closed within 7 days", "QUALITY", "PERCENT_TENTHS", "HIGHER_BETTER", F.ratio("qa.reviews_on_time", "qa.reviews_due"), "Death and LAMA reviews that fell due in the month and were closed on or before the due date, divided by all that fell due.", T_PERCENT),
  kpi("complaints_replied_on_time", "Complaints replied by the due date", "QUALITY", "PERCENT_TENTHS", "HIGHER_BETTER", F.ratio("qa.complaints_replied_on_time", "qa.complaints_due"), "Complaints whose reply fell due in the month and was sent on or before the due date, divided by all that fell due (withdrawn complaints left out).", T_PERCENT),
  kpi("feedback_score", "Patient feedback, average score", "QUALITY", "SCORE_TENTHS", "HIGHER_BETTER", F.ratio("qa.feedback_score_sum", "qa.feedback_answers", 10), "The average of the 1 to 5 scores of the feedback answers received in the month.", T_SCORE),
  kpi("critical_values_on_time", "Critical values acknowledged in time", "QUALITY", "PERCENT_TENTHS", "HIGHER_BETTER", F.ratio("alerts.critical_on_time", "alerts.critical_raised"), "Lab and radiology critical alerts raised in the month and acknowledged before their first level's due time, divided by all raised.", T_PERCENT),
  kpi("lab_tat_median", "Lab turnaround (median minutes)", "QUALITY", "MINUTES", "LOWER_BETTER", F.monthly("lab.tat_median_minutes"), "The median minutes from the sample being received in the lab to the result being released, over results released in the month.", T_MINUTES),
  kpi("rad_tat_median", "Radiology turnaround (median minutes)", "QUALITY", "MINUTES", "LOWER_BETTER", F.monthly("rad.tat_median_minutes"), "The median minutes from the study (its done time, or the booked start when there is none) to the first released report, over first reports released in the month.", T_MINUTES),
  kpi("clabsi_rate", "Central line infections per 1000 device-days", "QUALITY", "PER_1000_TENTHS", "LOWER_BETTER", F.none(), "Nobody records infections or device-days yet, so there is no data source and no number is shown."),
  kpi("cauti_rate", "Catheter urinary infections per 1000 device-days", "QUALITY", "PER_1000_TENTHS", "LOWER_BETTER", F.none(), "Nobody records infections or device-days yet, so there is no data source and no number is shown."),
  kpi("vap_rate", "Ventilator pneumonia per 1000 device-days", "QUALITY", "PER_1000_TENTHS", "LOWER_BETTER", F.none(), "Nobody records infections or device-days yet, so there is no data source and no number is shown."),
  // Doctor scorecard (one per doctor with activity in the month)
  kpi("doc_opd_consultations", "OPD consultations", "SCORECARD", "COUNT", "NEITHER", F.doctor("opd.consultations"), "OPD visits you completed in the month."),
  kpi("doc_new_consultations", "New-patient consultations", "SCORECARD", "COUNT", "NEITHER", F.doctor("opd.consultations_new"), "Of your completed OPD visits, those of a new patient."),
  kpi("doc_admissions", "Admissions as consultant", "SCORECARD", "COUNT", "NEITHER", F.doctor("ip.admissions"), "Admissions started in the month with you as the consultant."),
  kpi("doc_stays_ended", "Stays ended", "SCORECARD", "COUNT", "NEITHER", F.doctor("ip.stays_ended"), "Stays with you as the consultant that ended in the month, of every kind of ending."),
  kpi("doc_avg_length_of_stay", "Average length of stay (days)", "SCORECARD", "DAYS_TENTHS", "NEITHER", F.doctorRatio("ip.stay_days_tenths", "ip.stays_ended", 1), "The days of your stays that ended in the month divided by the number of those stays.", T_DAYS),
  kpi("doc_deaths", "Deaths", "SCORECARD", "COUNT", "NEITHER", F.doctor("ip.stays_ended_death"), "Your stays that ended in death in the month."),
  kpi("doc_lama", "Left against medical advice", "SCORECARD", "COUNT", "NEITHER", F.doctor("ip.stays_ended_lama"), "Your stays that ended by leaving against medical advice in the month."),
  kpi("doc_surgeries", "Surgeries as surgeon", "SCORECARD", "COUNT", "NEITHER", F.doctor("ot.cases_closed"), "OT cases closed in the month with you as the booked surgeon."),
  kpi(
    "doc_feedback_score",
    "Patient feedback, average score",
    "SCORECARD",
    "SCORE_TENTHS",
    "HIGHER_BETTER",
    F.doctorRatio("qa.feedback_score_sum", "qa.feedback_answers", 10, { minDenominator: SCORECARD_MIN_ANSWERS }),
    `The average of the 1 to 5 scores patients gave you in the month. Shown only from ${SCORECARD_MIN_ANSWERS} answers.`,
    T_SCORE,
  ),
  kpi("doc_complaints", "Complaints linked to your visits or stays", "SCORECARD", "COUNT", "LOWER_BETTER", F.doctor("qa.complaints_linked"), "Complaints received in the month about one of your visits or stays."),
]);
export const KPI_CODES = Object.freeze(KPIS.map((k) => k.code));
export const KPI_BY_CODE = Object.freeze(Object.fromEntries(KPIS.map((k) => [k.code, k])));
export const isKpiCode = (code) => typeof code === "string" && Object.hasOwn(KPI_BY_CODE, code);
/** A well-formed KPI code in a path (the catalogue decides whether it exists: 404 kpi_unknown). */
export const KPI_CODE_PATTERN = /^[a-z][a-z0-9_]{1,59}$/;
export const kpiLabel = (code) => KPI_BY_CODE[code]?.label ?? code;
/** The hospital KPIs of a pack (everything but the scorecard category), in order. */
export const PACK_KPI_CODES = Object.freeze(KPIS.filter((k) => k.category !== "SCORECARD").map((k) => k.code));
/** The scorecard KPIs, in order. */
export const SCORECARD_KPI_CODES = Object.freeze(KPIS.filter((k) => k.category === "SCORECARD").map((k) => k.code));
/** The digest's derived figures are these KPIs (same code): a digest shows one only when its KPI is signed (MM17). */
export const DIGEST_KPI_CODES = Object.freeze(Object.keys(DERIVED));

/** Every measure the KPI reads: { daily: [daily codes], monthly: [monthly codes] }. */
export function kpiMeasures(k) {
  const f = typeof k === "string" ? KPI_BY_CODE[k]?.formula : k.formula;
  const daily = [];
  const monthly = [];
  if (!f) return { daily, monthly };
  if (f.kind === "DAILY_SUM") daily.push(f.measure);
  else if (f.kind === "DAILY_RATIO") daily.push(f.numerator, f.denominator);
  else if (f.kind === "MONTHLY" || f.kind === "DOCTOR") monthly.push(f.measure);
  else if (f.kind === "MONTHLY_RATIO" || f.kind === "DOCTOR_RATIO") {
    monthly.push(f.numerator);
    if (f.denominator) monthly.push(f.denominator);
    if (f.denominatorDaily) daily.push(f.denominatorDaily);
  }
  return { daily, monthly };
}
/** Whether a target fits the KPI's range (a whole number inside it); a KPI with no range takes no target. Null (no target) always fits. */
export function targetInRange(code, value) {
  if (value === null || value === undefined) return true;
  const range = KPI_BY_CODE[code]?.targetRange;
  return range !== null && range !== undefined && Number.isSafeInteger(value) && value >= range.min && value <= range.max;
}

// ---- Value and status (M2)
/**
 * The figure of one KPI for a month (or one doctor), from the signed version in force and the measure values.
 *   signed: { formulaVersion } of the signed version in force, or null when none is signed.
 *   values: { code: integer|null }, daily sums keyed by daily code and monthly (or the doctor's) measures keyed by monthly code.
 * Returns { status, value, numerator, denominator }: value only when SIGNED; numerator and denominator whenever worked out (denominator null for a sum or a median).
 */
export function kpiResult(k, signed, values) {
  const kk = typeof k === "string" ? KPI_BY_CODE[k] : k;
  if (!kk) throw new TypeError("unknown KPI");
  const f = kk.formula;
  const get = (c) => (isCount(values?.[c]) ? values[c] : null);
  let numerator = null;
  let denominator = null;
  let figure = null;
  if (f.kind === "DAILY_SUM" || f.kind === "MONTHLY" || f.kind === "DOCTOR") {
    numerator = get(f.measure);
    figure = numerator !== null && numerator >= 0 ? numerator : null;
  } else if (f.kind === "DAILY_RATIO" || f.kind === "MONTHLY_RATIO" || f.kind === "DOCTOR_RATIO") {
    numerator = get(f.numerator);
    denominator = get(f.denominator ?? f.denominatorDaily);
    figure = f.minDenominator !== undefined && (denominator === null || denominator < f.minDenominator) ? null : f.scale === 1000 ? deriveTenths(numerator, denominator) : ratioScaled(numerator, denominator, f.scale);
  }
  let status;
  if (!signed) status = "UNSIGNED";
  else if (f.kind === "NO_SOURCE") status = "NO_SOURCE";
  else if (signed.formulaVersion !== kk.formulaVersion) status = "NEEDS_RESIGNING";
  else if (figure === null) status = "NO_DATA";
  else status = "SIGNED";
  return { status, value: status === "SIGNED" ? figure : null, numerator, denominator };
}
/** The dictionary status of a KPI from the signed version in force (or null): never NO_DATA. */
export function dictionaryStatus(k, signed) {
  const kk = typeof k === "string" ? KPI_BY_CODE[k] : k;
  if (!signed) return "UNSIGNED";
  if (kk.formula.kind === "NO_SOURCE") return "NO_SOURCE";
  return signed.formulaVersion === kk.formulaVersion ? "SIGNED" : "NEEDS_RESIGNING";
}
/** How many of the rows (each { status }) show no number: the line at the top of a pack. */
export const noNumberCount = (rows) => rows.filter((r) => r.status !== "SIGNED").length;
/** The department figure of one KPI from the doctors' numerators and denominators (each { numerator, denominator } or null): the same formula over the sums. Null for a sum KPI's missing parts. */
export function departmentFigure(k, doctors) {
  const kk = typeof k === "string" ? KPI_BY_CODE[k] : k;
  const f = kk.formula;
  const rows = doctors.filter((d) => d && isCount(d.numerator));
  const numerator = rows.reduce((a, d) => a + d.numerator, 0);
  if (f.kind === "DOCTOR") return { numerator: rows.length ? numerator : null, denominator: null, value: rows.length ? numerator : null };
  const denominator = rows.reduce((a, d) => a + (isCount(d.denominator) ? d.denominator : 0), 0);
  const value = f.minDenominator !== undefined && denominator < f.minDenominator ? null : ratioScaled(numerator, denominator, f.scale);
  return { numerator, denominator, value };
}

// ---- Text
const grouped = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const tenths = (n) => `${Math.floor(n / 10)}.${n % 10}`;
/** A KPI value as text: "-" for null. COUNT 1,234; PAISE as rupees; PERCENT_TENTHS "12.5%"; PER_1000_TENTHS "1.2"; DAYS_TENTHS "4.5"; SCORE_TENTHS "4.2"; MINUTES "45". */
export function formatKpiValue(unit, value) {
  if (!isCount(value)) return "-";
  switch (unit) {
    case "COUNT":
      return grouped(value);
    case "PAISE":
      return value < 0 ? `-${formatPaise(-value)}` : formatPaise(value);
    case "PERCENT_TENTHS":
      return `${tenths(value)}%`;
    case "PER_1000_TENTHS":
    case "DAYS_TENTHS":
    case "SCORE_TENTHS":
      return tenths(value);
    case "MINUTES":
      return grouped(value);
    default:
      return String(value);
  }
}
/** The unit as a short suffix for a table cell ("per 1000 patient-days", "days", "out of 5", "min"); empty when the value says it. */
export const KPI_UNIT_SUFFIX = Object.freeze({ COUNT: "", PAISE: "", PERCENT_TENTHS: "", PER_1000_TENTHS: "per 1000 patient-days", DAYS_TENTHS: "days", SCORE_TENTHS: "out of 5", MINUTES: "min" });
