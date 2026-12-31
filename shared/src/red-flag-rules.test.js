import { describe, expect, it } from "vitest";
import { JOB_CATALOGUE } from "./census-rules.js";
import { PERMISSIONS } from "./permissions.js";
import {
  OWNER_HOLDERS_SHOWN,
  RED_FLAG_CODES,
  RED_FLAG_LINKS,
  RED_FLAG_LINK_KEYS,
  RED_FLAG_SIGNALS,
  SEVERITIES,
  THRESHOLD_UNITS,
  compareSeverity,
  defaultOwner,
  defaultRuleVersions,
  isRedFlagCode,
  itemsProblem,
  ownerProblem,
  redFlagCodesOf,
  redFlagLinkPath,
  sameRule,
  thresholdInRange,
  thresholdText,
} from "./red-flag-rules.js";

const ID = "6f1c1f0e-8a52-4d2b-9d8e-3a1d7d0a1b11";

describe("the catalogue", () => {
  it("holds the twelve signals of spec E2 in order", () => {
    expect(RED_FLAG_CODES).toEqual([
      "quality.review_overdue", "quality.incident_overdue", "quality.complaint_overdue", "facilities.licence_expired", "facilities.duty_overdue", "facilities.waste_stored_long",
      "hr.registration_expired", "billing.day_close_pending", "billing.not_billed", "opd.visits_left_open", "platform.alert_unacknowledged", "platform.job_missed",
    ]);
    expect(Object.isFrozen(RED_FLAG_SIGNALS)).toBe(true);
    expect(Object.isFrozen(RED_FLAG_SIGNALS["billing.not_billed"])).toBe(true);
  });
  it("has the table's defaults, ranges, severities and owners", () => {
    const s = RED_FLAG_SIGNALS;
    expect([s["quality.review_overdue"].thresholdUnit, s["quality.review_overdue"].defaultThreshold, s["quality.review_overdue"].min, s["quality.review_overdue"].max]).toEqual(["DAYS", 7, 1, 30]);
    expect([s["facilities.waste_stored_long"].thresholdUnit, s["facilities.waste_stored_long"].defaultThreshold, s["facilities.waste_stored_long"].min, s["facilities.waste_stored_long"].max]).toEqual(["HOURS", 48, 24, 96]);
    expect([s["facilities.duty_overdue"].max, s["billing.day_close_pending"].max, s["opd.visits_left_open"].max, s["platform.alert_unacknowledged"].max, s["platform.job_missed"].max]).toEqual([60, 7, 7, 72, 24]);
    expect(s["opd.visits_left_open"].defaultSeverity).toBe("LOW");
    expect(s["quality.complaint_overdue"].defaultSeverity).toBe("MEDIUM");
    expect(s["platform.job_missed"].defaultOwnerRole).toBe("it_admin");
    expect(s["hr.registration_expired"].defaultOwnerRole).toBe("hr_manager");
    expect(redFlagCodesOf("mis")).toEqual(["platform.alert_unacknowledged", "platform.job_missed"]);
    expect(redFlagCodesOf("quality")).toHaveLength(3);
  });
  it("keeps every default inside its own range and every field valid", () => {
    for (const [code, s] of Object.entries(RED_FLAG_SIGNALS)) {
      expect(thresholdInRange(code, s.defaultThreshold), code).toBe(true);
      expect(THRESHOLD_UNITS).toContain(s.thresholdUnit);
      expect(SEVERITIES).toContain(s.defaultSeverity);
      expect(s.min).toBeLessThanOrEqual(s.max);
      expect(RED_FLAG_LINK_KEYS).toContain(s.linkKey);
      expect(s.label.length).toBeGreaterThan(5);
    }
  });
  it("links every key to a real permission and a staff path", () => {
    for (const [key, l] of Object.entries(RED_FLAG_LINKS)) {
      expect(Object.hasOwn(PERMISSIONS, l.permission), key).toBe(true);
      expect(l.path.startsWith("/")).toBe(true);
      expect(l.withId).toBe(l.path.includes(":id"));
    }
  });
  it("makes a link path only from a known key and a real id", () => {
    expect(redFlagLinkPath("licence", ID.toUpperCase())).toBe(`/facilities/licences/${ID}`);
    expect(redFlagLinkPath("licence", null)).toBeNull();
    expect(redFlagLinkPath("licence", "../../x")).toBeNull();
    expect(redFlagLinkPath("licence", `${ID}/../x`)).toBeNull();
    expect(redFlagLinkPath("background_jobs")).toBe("/admin/jobs");
    expect(redFlagLinkPath("background_jobs", ID)).toBe("/admin/jobs");
    expect(redFlagLinkPath("nope", ID)).toBeNull();
    expect(redFlagLinkPath("__proto__", ID)).toBeNull();
  });
});

describe("thresholds", () => {
  it("accepts both ends and refuses outside, fractions and non-numbers", () => {
    expect(thresholdInRange("quality.review_overdue", 1)).toBe(true);
    expect(thresholdInRange("quality.review_overdue", 30)).toBe(true);
    expect(thresholdInRange("quality.review_overdue", 0)).toBe(false);
    expect(thresholdInRange("quality.review_overdue", 31)).toBe(false);
    expect(thresholdInRange("facilities.waste_stored_long", 23)).toBe(false);
    expect(thresholdInRange("facilities.waste_stored_long", 96)).toBe(true);
    expect(thresholdInRange("facilities.waste_stored_long", 97)).toBe(false);
    for (const h of [1.5, NaN, Infinity, -1, "7", null, undefined, [], {}, 2 ** 60]) expect(thresholdInRange("quality.review_overdue", h)).toBe(false);
    expect(thresholdInRange("nope", 1)).toBe(false);
    expect(thresholdInRange("__proto__", 1)).toBe(false);
    expect(isRedFlagCode("constructor")).toBe(false);
  });
  it("writes the threshold in words", () => {
    expect(thresholdText("quality.review_overdue", 7)).toBe("7 days");
    expect(thresholdText("opd.visits_left_open", 1)).toBe("1 day");
    expect(thresholdText("platform.job_missed", 0)).toBe("0 hours");
    expect(thresholdText("platform.alert_unacknowledged", 1)).toBe("1 hour");
  });
});

describe("severity and owners", () => {
  it("orders HIGH, MEDIUM, LOW", () => {
    expect(SEVERITIES).toEqual(["HIGH", "MEDIUM", "LOW"]);
    expect(["LOW", "HIGH", "MEDIUM", "HIGH"].sort(compareSeverity)).toEqual(["HIGH", "HIGH", "MEDIUM", "LOW"]);
    expect(compareSeverity("HIGH", "HIGH")).toBe(0);
    expect(compareSeverity("x", "LOW")).toBeGreaterThan(0);
  });
  it("checks the owner shape", () => {
    expect(ownerProblem({ kind: "ROLE", roleCode: "quality_team" })).toBeNull();
    expect(ownerProblem({ kind: "STAFF", staffId: ID })).toBeNull();
    expect(ownerProblem({ kind: "ROLE", roleCode: "Quality Team" })).toBe("ROLE_CODE");
    expect(ownerProblem({ kind: "ROLE" })).toBe("ROLE_CODE");
    expect(ownerProblem({ kind: "STAFF", staffId: "nope" })).toBe("STAFF_ID");
    expect(ownerProblem({ kind: "STAFF", roleCode: "x" })).toBe("STAFF_ID");
    expect(ownerProblem({ kind: "ROLE", roleCode: "it_admin", staffId: ID })).toBe("EXTRA");
    expect(ownerProblem({ kind: "TEAM" })).toBe("UNKNOWN_KIND");
    for (const h of [null, undefined, "x", 1, [], true]) expect(ownerProblem(h)).toBe("NOT_AN_OWNER");
  });
  it("builds version 1 of every signal from the defaults", () => {
    const v = defaultRuleVersions();
    expect(v).toHaveLength(12);
    expect(v.every((x) => x.version === 1 && x.enabled && ownerProblem(x.owner) === null)).toBe(true);
    expect(defaultOwner("platform.job_missed")).toEqual({ kind: "ROLE", roleCode: "it_admin" });
    expect(defaultOwner("nope")).toBeNull();
    expect(OWNER_HOLDERS_SHOWN).toBe(3);
  });
  it("tells an unchanged rule from a changed one", () => {
    const a = { threshold: 7, severity: "HIGH", enabled: true, owner: { kind: "ROLE", roleCode: "quality_team" } };
    expect(sameRule(a, { ...a })).toBe(true);
    expect(sameRule(a, { ...a, threshold: 8 })).toBe(false);
    expect(sameRule(a, { ...a, severity: "LOW" })).toBe(false);
    expect(sameRule(a, { ...a, enabled: false })).toBe(false);
    expect(sameRule(a, { ...a, owner: { kind: "STAFF", staffId: ID } })).toBe(false);
    expect(sameRule({ ...a, owner: { kind: "STAFF", staffId: ID } }, { ...a, owner: { kind: "STAFF", staffId: ID.toUpperCase() } })).toBe(true);
  });
});

describe("items", () => {
  const item = (n) => ({ ref: `INC-${n}`, label: "Fall in ward 3" });
  it("allows 50 and refuses 51, a long label and a missing ref", () => {
    expect(itemsProblem(Array.from({ length: 50 }, (_, i) => item(i)))).toBeNull();
    expect(itemsProblem(Array.from({ length: 51 }, (_, i) => item(i)))).toBe("TOO_MANY");
    expect(itemsProblem([{ ref: "A", label: "x".repeat(120) }])).toBeNull();
    expect(itemsProblem([{ ref: "A", label: "x".repeat(121) }])).toBe("BAD_LABEL");
    expect(itemsProblem([{ ref: "", label: "x" }])).toBe("BAD_REF");
    expect(itemsProblem([null])).toBe("BAD_ITEM");
    expect(itemsProblem("x")).toBe("NOT_A_LIST");
  });
});

describe("the signals that read the job catalogue", () => {
  it("platform.job_missed has jobs with deadlines to read", () => {
    expect(Object.values(JOB_CATALOGUE).filter((j) => j.deadline).length).toBeGreaterThan(5);
  });
});
