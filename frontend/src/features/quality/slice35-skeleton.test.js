// The slice 35 skeleton (shared by the feedback and complaints builders): permission codes are in the registry, keys carry no typed text, every new problem code has words.
import { isPermission } from "@his/shared/permissions";
import { PROBLEM } from "@his/shared/problems";
import { describe, expect, it } from "vitest";
import { COMPLAINT_PATHS, FEEDBACK_PATHS, QUALITY_PERMISSIONS, complaintKeys, feedbackKeys } from "./index.js";
import { complaintRefusalText } from "./complaints/words.js";
import { COMPLAINT_PROBLEM_WORDS } from "./complaints/words.js";
import { FEEDBACK_PROBLEM_WORDS, feedbackRefusalText } from "./feedback/words.js";
import { complaintRoutes } from "./complaints/complaints-routes.jsx";
import { feedbackRoutes } from "./feedback/feedback-routes.jsx";

describe("slice 35 skeleton", () => {
  it("every permission code the screens check exists in the registry", () => {
    for (const c of Object.values(QUALITY_PERMISSIONS)) expect(isPermission(c), c).toBe(true);
    expect(QUALITY_PERMISSIONS.complaintHandle).toBe("quality.complaint.handle");
  });
  it("says every new problem code in words", () => {
    for (const code of ["COMPLAINT_NOT_OPEN", "COMPLAINT_WRONG_STATE", "COMPLAINT_REPLY_FIRST", "COMPLAINT_DUE_NOT_ALLOWED"]) expect(COMPLAINT_PROBLEM_WORDS[PROBLEM[code]], code).toMatch(/\w/);
    for (const code of ["FEEDBACK_NOT_ALLOWED", "FEEDBACK_ALREADY_RECEIVED", "FEEDBACK_DATE_NOT_ALLOWED"]) expect(FEEDBACK_PROBLEM_WORDS[PROBLEM[code]], code).toMatch(/\w/);
    expect(feedbackRefusalText({ code: PROBLEM.FEEDBACK_NOT_ALLOWED, reason: "WINDOW_PASSED" })).toMatch(/7 days/);
    expect(feedbackRefusalText({ code: PROBLEM.FEEDBACK_DATE_NOT_ALLOWED, reason: "TOO_OLD" })).toMatch(/30 days/);
    expect(complaintRefusalText({ code: PROBLEM.COMPLAINT_DUE_NOT_ALLOWED, reason: "TOO_LATE" })).toMatch(/30 days/);
    expect(complaintRefusalText({ code: PROBLEM.COMPLAINT_REPLY_FIRST })).toMatch(/reply/i);
    expect(complaintRefusalText(null)).toBeNull();
    expect(feedbackRefusalText(null)).toBeNull();
  });
  it("keys and paths hold fixed words and ids only, and are frozen", () => {
    expect(complaintKeys.one("x")).toEqual(["quality", "complaints", "one", "x"]);
    expect(feedbackKeys.source("OPD_VISIT", "x")).toEqual(["quality", "feedback", "source", "OPD_VISIT", "x"]);
    expect(Object.isFrozen(complaintKeys.list({ tab: "OPEN" }))).toBe(true);
    expect(COMPLAINT_PATHS.one("abc")).toBe("/quality/complaints/abc");
    expect(COMPLAINT_PATHS.record).toBe("/quality/complaints/new");
    expect(FEEDBACK_PATHS.scores).toBe("/quality/feedback/scores");
    expect(Array.isArray(complaintRoutes) && Array.isArray(feedbackRoutes)).toBe(true);
  });
});
