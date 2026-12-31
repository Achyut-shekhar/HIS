import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@his/shared/permissions";
import { PROBLEM } from "@his/shared/problems";
import { FACILITIES_COMPLIANCE_PERMISSIONS } from "@his/shared/contracts/facilities-compliance";
import { facilitiesKeys } from "./facilities.keys.js";
import { facilitiesRoutes } from "./routes.jsx";
import { facilitiesCleaningRoutes } from "./cleaning-routes.jsx";
import { facilitiesComplianceRoutes } from "./compliance-routes.jsx";
import { facilitiesWasteRoutes } from "./waste-routes.jsx";
import { FACILITIES_PERMISSIONS } from "./permissions.js";
import {
  FACILITIES_PROBLEM_WORDS,
  alertWords,
  complianceFlagWords,
  dutyFlagWords,
  facilitiesRefusalText,
  licenceFlagWords,
  roundStateWords,
  wasteCategoryWords,
  weekdayWords,
} from "./words.js";

describe("slice 33 skeleton: housekeeping, waste, licences", () => {
  it("has words for every new problem code, never a raw code", () => {
    for (const code of [
      "round_not_due", "round_window_not_open", "inspect_own_round", "area_slot_limit", "area_inactive", "waste_entry_handed_over", "waste_entry_not_yours",
      "waste_date_not_allowed", "operator_authorisation_ended", "operator_inactive", "handover_empty", "operator_weight_recorded", "licence_surrendered",
      "renewal_open", "renewal_not_open", "term_overlaps", "not_owner", "owner_not_allowed", "duty_inactive", "duty_done_not_allowed", "duplicate",
    ]) {
      expect(Object.values(PROBLEM)).toContain(code);
      expect(FACILITIES_PROBLEM_WORDS[code], code).toMatch(/\w/);
      expect(FACILITIES_PROBLEM_WORDS[code]).not.toContain(code);
    }
  });
  it("says why a date is refused", () => {
    const err = (code, reason) => ({ name: "ApiError", code, reason, message: "Plain", status: 422 });
    expect(facilitiesRefusalText(err("waste_date_not_allowed", "TOO_OLD"))).toContain("10:00");
    expect(facilitiesRefusalText(err("waste_date_not_allowed", "IN_THE_FUTURE"))).toContain("later day");
    expect(facilitiesRefusalText(err("duty_done_not_allowed", "BEFORE_LAST_DONE"))).toContain("previous record");
    expect(facilitiesRefusalText(err("duty_done_not_allowed", "IN_THE_FUTURE"))).toContain("future");
    expect(facilitiesRefusalText(err("round_window_not_open"))).toContain("30 minutes");
    expect(facilitiesRefusalText({ name: "ApiError", code: "nope", message: "Plain", status: 409 })).toBe("Plain");
  });
  it("labels states, flags, categories and weekdays, and says Unknown for what it does not know", () => {
    expect(roundStateWords("MISSED")).toBe("Missed");
    expect(wasteCategoryWords("WHITE")).toBe("White (translucent)");
    expect(licenceFlagWords("EXPIRING_30")).toBe("Expiring in 30 days");
    expect(dutyFlagWords("OVERDUE")).toBe("Overdue");
    expect(complianceFlagWords("RENEWAL_DUE")).toBe("Renewal due");
    expect(complianceFlagWords("DUE_SOON")).toBe("Due soon");
    expect(complianceFlagWords("x")).toBe("Unknown");
    expect(alertWords("DUTY", "LEAD")).toBe("Due soon");
    expect(weekdayWords(0)).toBe("Monday");
    expect(weekdayWords(6)).toBe("Sunday");
    expect(weekdayWords(7)).toBe("Unknown");
    expect(roundStateWords("x")).toBe("Unknown");
  });
  it("every new permission is in the registry and in the screens' list", () => {
    for (const code of Object.values(FACILITIES_COMPLIANCE_PERMISSIONS)) {
      expect(PERMISSIONS[code], code).toBeTruthy();
      expect(Object.values(FACILITIES_PERMISSIONS)).toContain(code);
    }
  });
  it("keys are frozen arrays under facilities and carry ids and filters only", () => {
    expect(facilitiesKeys.cleaningRound("abc")).toEqual(["facilities", "cleaning", "rounds", "one", "abc"]);
    expect(facilitiesKeys.wasteOperators(true)).toEqual(["facilities", "waste", "operators", true]);
    expect(facilitiesKeys.licence("abc")).toEqual(["facilities", "compliance", "licences", "one", "abc"]);
    expect(facilitiesKeys.wasteMonthlyReport(2026, "u")).toEqual(["facilities", "waste", "report", "monthly", 2026, "u"]);
    for (const k of [facilitiesKeys.cleaningCounts, facilitiesKeys.wasteCounts, facilitiesKeys.complianceCounts, facilitiesKeys.myCompliance, facilitiesKeys.expiredLicences]) {
      expect(Object.isFrozen(k)).toBe(true);
      expect(k[0]).toBe("facilities");
    }
    const all = [
      facilitiesKeys.cleaningLookups, facilitiesKeys.cleaningAreas({}), facilitiesKeys.cleaningReport({}), facilitiesKeys.wasteLookups, facilitiesKeys.wasteEntries({}),
      facilitiesKeys.wasteWaiting, facilitiesKeys.wasteHandovers({}), facilitiesKeys.wasteHandover("h"), facilitiesKeys.wasteDailyReport({}), facilitiesKeys.complianceLookups,
      facilitiesKeys.complianceAssetPicker(), facilitiesKeys.licences({}), facilitiesKeys.duties({}), facilitiesKeys.duty("d"), facilitiesKeys.calendar({}), facilitiesKeys.alerts({}),
    ];
    expect(new Set(all.map((k) => JSON.stringify(k))).size).toBe(all.length);
  });
  it("the three new route arrays are combined into the facilities routes", () => {
    for (const r of [facilitiesCleaningRoutes, facilitiesWasteRoutes, facilitiesComplianceRoutes]) expect(Array.isArray(r)).toBe(true);
    expect(Array.isArray(facilitiesRoutes)).toBe(true);
    expect(facilitiesRoutes.length).toBeGreaterThanOrEqual(facilitiesCleaningRoutes.length + facilitiesWasteRoutes.length + facilitiesComplianceRoutes.length);
  });
});
