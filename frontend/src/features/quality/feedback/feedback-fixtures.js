// Synthetic data for the feedback actions' tests: made-up names, shaped as the header of shared/src/contracts/feedback.js describes and checked against the shared
// answer schemas. Dates are relative to the hospital's today, never fixed.
import { linkAnswer, paperAnswer, sourceStatusAnswer } from "@his/shared/contracts/feedback";
import { addDays, hospitalDate } from "@his/shared/dates";
import { uuid } from "../../opd/test-fixtures.js";

export { uuid };
export const TODAY = hospitalDate();
export const SLIP_CODES = Object.freeze(["quality.feedback.slip"]);
/** A made-up link: the token is a random-looking string that must never appear in a request, a key or a log. */
export const TOKEN = "Zq9XaBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789Abc";
export const URL_TEXT = `https://feedback.example.test/#t=${TOKEN}`;

export const status = (over = {}) =>
  sourceStatusAnswer.parse({
    kind: "OPD_VISIT",
    state: "ELIGIBLE",
    canPrint: true,
    canEnterPaper: true,
    openLinkExpiresOn: null,
    response: null,
    refusal: null,
    lastSlipDay: addDays(TODAY, 5),
    ...over,
  });
export const link = (over = {}) =>
  linkAnswer.parse({ linkId: uuid("e1"), url: URL_TEXT, expiresOn: addDays(TODAY, 14), departmentName: "Medicine", serviceDate: addDays(TODAY, -1), kind: "OPD_VISIT", ...over });
export const paper = (over = {}) => paperAnswer.parse({ responseId: uuid("e2"), complaintNumber: null, ...over });
