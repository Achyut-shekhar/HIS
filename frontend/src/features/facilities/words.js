// What the facilities screens say, in plain words: the API's refusals of slice 32 and the state words. A code without words here falls back to the generic
// message (describeError), never shown raw. Plain text only: no description, no place, no name.
import {
  ASSET_CATEGORY_LABELS,
  ASSET_FLAG_LABELS,
  ASSET_KIND_LABELS,
  ASSET_STATUS_LABELS,
  ASSIGNEE_REFUSAL_LABELS,
  BREAKDOWN_STATUS_LABELS,
  CALIBRATION_RESULT_LABELS,
  CONTRACT_KIND_LABELS,
  CRITICALITY_LABELS,
  DONE_BY_KIND_LABELS,
  OVERDUE_KIND_LABELS,
  PM_RESULT_LABELS,
  PRIORITY_LABELS,
  REQUEST_CATEGORY_LABELS,
  REQUEST_EVENT_LABELS,
  REQUEST_STATE_LABELS,
  REQUEST_TAB_LABELS,
  SIGN_OFF_OUTCOME_LABELS,
  TIME_PROBLEM_LABELS,
} from "@his/shared/facilities-rules";
import {
  ALERT_THRESHOLD_LABELS,
  CALENDAR_ITEM_LABELS,
  DUTY_FLAG_LABELS,
  DUTY_KIND_LABELS,
  DUTY_MODE_LABELS,
  EXTRA_URGENCY_LABELS,
  INSPECTION_RESULT_LABELS,
  LICENCE_FLAG_LABELS,
  LICENCE_KIND_LABELS,
  LICENCE_STATE_LABELS,
  REPORT_GROUP_LABELS,
  RISK_LEVEL_LABELS,
  ROUND_KIND_LABELS,
  ROUND_STATE_LABELS,
  SLOT_KIND_LABELS,
  WASTE_CATEGORY_LABELS,
  WASTE_ENTRY_FLAG_LABELS,
  WASTE_ENTRY_STATUS_LABELS,
  WEEKDAY_LABELS,
  WEEKDAYS,
  alertLabel,
} from "@his/shared/facilities-compliance-rules";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../shared/errors.js";

/** The problem codes of this slice in plain words. */
export const FACILITIES_PROBLEM_WORDS = Object.freeze({
  [PROBLEM.REQUEST_NOT_OPEN]: "This request was just changed by someone else, so this cannot be done now. Reload it and look again.",
  [PROBLEM.NOT_YOUR_REQUEST]: "Only the technician it is assigned to can do this. Only the person who raised a request can add its photo.",
  [PROBLEM.SIGN_OFF_NOT_ALLOWED]: "Nobody signs off work they did or were assigned. Ask the person who raised the request, or the ward in-charge.",
  [PROBLEM.ASSIGNEE_NOT_ALLOWED]: "This person cannot be given this request. The person who raised it cannot work it, and biomedical requests go to a biomedical engineer.",
  [PROBLEM.CLOSE_TOO_EARLY]: "A request waits 72 hours for sign-off before it can be closed without it.",
  [PROBLEM.PHOTO_TOO_LARGE]: "The photo is over 2 MB. Take it again at a lower size.",
  [PROBLEM.PHOTO_NOT_IMAGE]: "This is not a JPEG, PNG or WebP photo, or the file is damaged. Choose another photo.",
  [PROBLEM.PHOTO_EXISTS]: "This request already has its photo.",
  [PROBLEM.ASSET_RETIRED]: "This asset is retired, so nothing new can be recorded for it.",
  [PROBLEM.BREAKDOWN_OPEN]: "This asset already has an open breakdown. Put it back in service first.",
  [PROBLEM.NO_OPEN_BREAKDOWN]: "This asset has no open breakdown.",
  [PROBLEM.MACHINE_OUT_OF_SERVICE]: "This imaging machine is out of service for a breakdown, so no study can be booked on it.",
  [PROBLEM.MACHINE_LINKED]: "That imaging machine is already linked to another asset.",
  [PROBLEM.ASSET_NOT_BIOMEDICAL]: "Only biomedical equipment can be linked to an imaging machine.",
  [PROBLEM.SERIAL_NUMBER_IN_USE]: "An asset of this make already has this serial number.",
  [PROBLEM.FACILITY_TIME_NOT_ALLOWED]: "That time or date is not allowed: preventive maintenance and calibration within the last 30 days, a breakdown up to 24 hours back, never in the future.",
  // ---- slice 33: cleaning rounds, biomedical waste, licences and statutory duties
  [PROBLEM.ROUND_NOT_DUE]: "This round was just changed by someone else, so this cannot be done now. Reload the rounds and look again.",
  [PROBLEM.ROUND_WINDOW_NOT_OPEN]: "This round cannot be marked done yet. It opens 30 minutes before it is due.",
  [PROBLEM.INSPECT_OWN_ROUND]: "Nobody inspects a round they cleaned themselves. Ask another supervisor.",
  [PROBLEM.AREA_SLOT_LIMIT]: "An area can have at most 24 active slots. Make one inactive first.",
  [PROBLEM.AREA_INACTIVE]: "This area is inactive, so it takes no new slot and no extra cleaning. Make it active first.",
  [PROBLEM.WASTE_ENTRY_HANDED_OVER]: "These bags are already on a handover, so they cannot be changed.",
  [PROBLEM.WASTE_ENTRY_NOT_YOURS]: "Only the person who recorded these bags, or the biomedical waste in-charge, can correct them.",
  [PROBLEM.WASTE_DATE_NOT_ALLOWED]: "Bags can be recorded for today, or for yesterday until 10:00. Never for a later day.",
  [PROBLEM.OPERATOR_AUTHORISATION_ENDED]: "This operator's authorisation has ended, so nothing can be handed over to it. Update the date if it was renewed.",
  [PROBLEM.OPERATOR_INACTIVE]: "This operator is inactive. Choose another operator or make it active.",
  [PROBLEM.HANDOVER_EMPTY]: "There are no bags waiting to hand over.",
  [PROBLEM.OPERATOR_WEIGHT_RECORDED]: "The operator's weight is already recorded for this handover.",
  [PROBLEM.LICENCE_SURRENDERED]: "This licence is surrendered, so it takes no change, renewal or new period.",
  [PROBLEM.RENEWAL_OPEN]: "This licence already has a renewal open. Record it renewed or abandon it first.",
  [PROBLEM.RENEWAL_NOT_OPEN]: "This renewal was already closed or abandoned. Reload the licence.",
  [PROBLEM.TERM_OVERLAPS]: "These dates overlap another period of this licence. Check the dates.",
  [PROBLEM.NOT_OWNER]: "Only the person who owns this, or the administration head, can do this.",
  [PROBLEM.OWNER_NOT_ALLOWED]: "This person cannot own licences and duties. Choose someone from the list.",
  [PROBLEM.DUTY_INACTIVE]: "This duty is inactive or already complete, so nothing can be recorded for it.",
  [PROBLEM.DUTY_DONE_NOT_ALLOWED]: "The date done cannot be in the future or before the previous record.",
  [PROBLEM.DUPLICATE]: "A record with the same name or number already exists. Check the list.",
  [PROBLEM.NO_STAFF_RECORD]: "Your login is not linked to an active staff record, so you cannot raise or see requests here. Ask HR.",
  [PROBLEM.OWN_RECORD]: "Nobody does this about themselves. Ask a colleague.",
  [PROBLEM.FORBIDDEN]: "You do not have access to do this. Ask IT if you need it.",
  [PROBLEM.NOT_FOUND]: "This is not there any more, or it is not yours to see. Reload the page.",
  [PROBLEM.CONFLICT]: "This changed on another screen just now. Reload it, check it, then try again.",
});

/** The words of a refusal: this slice's own, else the generic message. */
export function facilitiesRefusalText(err) {
  if (err?.code === PROBLEM.WASTE_DATE_NOT_ALLOWED && err.reason === "IN_THE_FUTURE") return "Bags cannot be recorded for a later day.";
  if (err?.code === PROBLEM.WASTE_DATE_NOT_ALLOWED && err.reason === "TOO_OLD") return "That day has closed: bags are recorded for today, or for yesterday until 10:00.";
  if (err?.code === PROBLEM.DUTY_DONE_NOT_ALLOWED && err.reason === "IN_THE_FUTURE") return "The date done cannot be in the future.";
  if (err?.code === PROBLEM.DUTY_DONE_NOT_ALLOWED && err.reason === "BEFORE_LAST_DONE") return "The date done is before the previous record of this duty.";
  if (err?.code === PROBLEM.FACILITY_TIME_NOT_ALLOWED && err.reason === "BEFORE_LAST_REPAIR") return "That start is before this asset's last repair was recorded. Enter a later time.";
  return FACILITIES_PROBLEM_WORDS[err?.code] ?? describeError(err).message;
}

const wordsOf = (labels) => (value) => labels[value] ?? "Unknown";
export const requestStateWords = wordsOf(REQUEST_STATE_LABELS);
export const priorityWords = wordsOf(PRIORITY_LABELS);
export const requestCategoryWords = wordsOf(REQUEST_CATEGORY_LABELS);
export const requestEventWords = wordsOf(REQUEST_EVENT_LABELS);
export const requestTabWords = wordsOf(REQUEST_TAB_LABELS);
export const overdueWords = wordsOf(OVERDUE_KIND_LABELS);
export const signOffOutcomeWords = wordsOf(SIGN_OFF_OUTCOME_LABELS);
export const assigneeRefusalWords = wordsOf(ASSIGNEE_REFUSAL_LABELS);
export const assetKindWords = wordsOf(ASSET_KIND_LABELS);
export const assetCategoryWords = wordsOf(ASSET_CATEGORY_LABELS);
export const criticalityWords = wordsOf(CRITICALITY_LABELS);
export const assetStatusWords = wordsOf(ASSET_STATUS_LABELS);
export const assetFlagWords = wordsOf(ASSET_FLAG_LABELS);
export const contractKindWords = wordsOf(CONTRACT_KIND_LABELS);
export const pmResultWords = wordsOf(PM_RESULT_LABELS);
export const calibrationResultWords = wordsOf(CALIBRATION_RESULT_LABELS);
export const doneByKindWords = wordsOf(DONE_BY_KIND_LABELS);
export const breakdownStatusWords = wordsOf(BREAKDOWN_STATUS_LABELS);
export const timeProblemWords = wordsOf(TIME_PROBLEM_LABELS);
// slice 33
export const riskLevelWords = wordsOf(RISK_LEVEL_LABELS);
export const slotKindWords = wordsOf(SLOT_KIND_LABELS);
export const roundKindWords = wordsOf(ROUND_KIND_LABELS);
export const roundStateWords = wordsOf(ROUND_STATE_LABELS);
export const inspectionResultWords = wordsOf(INSPECTION_RESULT_LABELS);
export const extraUrgencyWords = wordsOf(EXTRA_URGENCY_LABELS);
export const reportGroupWords = wordsOf(REPORT_GROUP_LABELS);
export const weekdayWords = (index) => WEEKDAY_LABELS[WEEKDAYS[index]] ?? "Unknown";
export const wasteCategoryWords = wordsOf(WASTE_CATEGORY_LABELS);
export const wasteEntryStatusWords = wordsOf(WASTE_ENTRY_STATUS_LABELS);
export const wasteEntryFlagWords = wordsOf(WASTE_ENTRY_FLAG_LABELS);
export const licenceKindWords = wordsOf(LICENCE_KIND_LABELS);
export const licenceStateWords = wordsOf(LICENCE_STATE_LABELS);
export const licenceFlagWords = wordsOf(LICENCE_FLAG_LABELS);
export const dutyKindWords = wordsOf(DUTY_KIND_LABELS);
export const dutyModeWords = wordsOf(DUTY_MODE_LABELS);
export const dutyFlagWords = wordsOf(DUTY_FLAG_LABELS);
export const calendarItemWords = wordsOf(CALENDAR_ITEM_LABELS);
export const alertThresholdWords = wordsOf(ALERT_THRESHOLD_LABELS);
/** The words of an alert: a duty's own for its lead-time alert ("Due soon"). */
export const alertWords = alertLabel;
/** The words of any flag of a licence or a duty (My licences and duties mixes them). */
export const complianceFlagWords = (flag) => LICENCE_FLAG_LABELS[flag] ?? DUTY_FLAG_LABELS[flag] ?? "Unknown";
