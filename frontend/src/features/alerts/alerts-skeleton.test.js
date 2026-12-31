// The slice 34 skeleton (shared by the incidents and alerts builders): permission codes are in the registry, keys carry no typed text, every new problem code has words.
import { isPermission } from "@his/shared/permissions";
import { PROBLEM } from "@his/shared/problems";
import { describe, expect, it } from "vitest";
import { QUALITY_PERMISSIONS } from "../quality/permissions.js";
import { INCIDENT_PATHS } from "../quality/incidents/incident-paths.js";
import { incidentKeys } from "../quality/incidents/incidents.keys.js";
import { INCIDENT_PROBLEM_WORDS, incidentRefusalText } from "../quality/incidents/words.js";
import { alertKeys, ALERT_PATHS, ALERTS_PERMISSIONS, alertsRoutes } from "./index.js";
import { ALERT_PROBLEM_WORDS, alertRefusalText } from "./words.js";

describe("slice 34 skeleton", () => {
  it("every permission code the screens check exists in the registry", () => {
    for (const c of [QUALITY_PERMISSIONS.incidentRead, QUALITY_PERMISSIONS.incidentManage, ...Object.values(ALERTS_PERMISSIONS)]) expect(isPermission(c), c).toBe(true);
  });
  it("says every new problem code in words", () => {
    for (const code of ["INCIDENT_NOT_OPEN", "INCIDENT_WRONG_STATE", "OWN_INCIDENT", "INVESTIGATOR_NOT_ALLOWED", "ACTION_OWNER_NOT_ALLOWED", "ACTIONS_OPEN", "ACTION_NOT_OPEN", "NOT_ACTION_OWNER", "INCIDENT_TIME_NOT_ALLOWED", "INCIDENT_DUE_NOT_ALLOWED"]) {
      expect(INCIDENT_PROBLEM_WORDS[PROBLEM[code]], code).toMatch(/\w/);
    }
    for (const code of ["ALERT_NOT_OPEN", "NOT_ALERT_RECIPIENT", "SETTING_INVALID"]) expect(ALERT_PROBLEM_WORDS[PROBLEM[code]], code).toMatch(/\w/);
    expect(incidentRefusalText({ code: PROBLEM.ACTIONS_OPEN })).toMatch(/action/i);
    expect(alertRefusalText({ code: PROBLEM.ALERT_NOT_OPEN })).toMatch(/alert/i);
    expect(alertRefusalText(null)).toBeNull();
  });
  it("keys and paths hold fixed words and ids only, and are frozen", () => {
    expect(incidentKeys.one("x")).toEqual(["quality", "incidents", "one", "x"]);
    expect(alertKeys.mine("OPEN")).toEqual(["alerts", "mine", "OPEN"]);
    expect(incidentKeys.people(3, 1)).toEqual(["quality", "incidents", "people", 3, 1]);
    expect(Object.isFrozen(alertKeys.mine())).toBe(true);
    expect(INCIDENT_PATHS.one("abc")).toBe("/quality/incidents/abc");
    expect(ALERT_PATHS.one("abc")).toBe("/alerts/abc");
    expect(alertsRoutes.length).toBeGreaterThan(0);
  });
});
