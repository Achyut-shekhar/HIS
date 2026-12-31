import { describe, expect, it } from "vitest";
import { PROBLEM } from "@his/shared/problems";
import { PERMISSIONS } from "@his/shared/permissions";
import { FACILITIES_PROBLEM_WORDS, assetFlagWords, facilitiesRefusalText, priorityWords, requestStateWords } from "./words.js";
import { facilitiesKeys } from "./facilities.keys.js";
import { facilitiesRoutes } from "./routes.jsx";
import { FACILITIES_PERMISSIONS } from "./permissions.js";

describe("facilities feature skeleton", () => {
  it("has words for every code of the slice, never a raw code", () => {
    for (const code of ["request_not_open", "not_your_request", "sign_off_not_allowed", "assignee_not_allowed", "close_too_early", "photo_too_large", "photo_not_image", "photo_exists", "asset_retired", "breakdown_open", "no_open_breakdown", "machine_out_of_service", "machine_linked", "asset_not_biomedical", "serial_number_in_use", "facility_time_not_allowed", "no_staff_record", "own_record"]) {
      expect(Object.values(PROBLEM)).toContain(code);
      expect(FACILITIES_PROBLEM_WORDS[code], code).toMatch(/\w/);
      expect(FACILITIES_PROBLEM_WORDS[code]).not.toContain(code);
    }
  });
  it("falls back to the generic message and says Unknown for an unknown state", () => {
    expect(facilitiesRefusalText({ name: "ApiError", code: "nope", message: "Plain", status: 409 })).toBe("Plain");
    expect(facilitiesRefusalText({ name: "ApiError", code: "photo_too_large", message: "x", status: 413 })).toContain("2 MB");
    expect(requestStateWords("DONE")).toBe("Waiting for sign-off");
    expect(priorityWords("CRITICAL")).toBe("Critical");
    expect(assetFlagWords("NO_CONTRACT")).toBe("No contract");
    expect(requestStateWords("x")).toBe("Unknown");
  });
  it("every permission the screens name exists in the registry", () => {
    for (const code of Object.values(FACILITIES_PERMISSIONS)) expect(PERMISSIONS[code], code).toBeTruthy();
  });
  it("keys are frozen arrays under facilities and carry ids and filters only", () => {
    expect(facilitiesKeys.request("abc")).toEqual(["facilities", "requests", "one", "abc"]);
    expect(facilitiesKeys.requests({ tab: "NEW" })[0]).toBe("facilities");
    expect(Object.isFrozen(facilitiesKeys.counts)).toBe(true);
    expect(facilitiesKeys.downtimeReport("2026-12", "BIOMEDICAL")).toEqual(["facilities", "downtime", "2026-12", "BIOMEDICAL"]);
  });
  it("the routes are an array the three builders fill", () => {
    expect(Array.isArray(facilitiesRoutes)).toBe(true);
  });
});

describe("breakdown start before the last repair", () => {
  it("says so in plain words", async () => {
    const { facilitiesRefusalText } = await import("./words.js");
    expect(facilitiesRefusalText({ code: "facility_time_not_allowed", reason: "BEFORE_LAST_REPAIR" })).toMatch(/before this asset's last repair/);
    expect(facilitiesRefusalText({ code: "facility_time_not_allowed" })).toMatch(/not allowed/);
  });
});
