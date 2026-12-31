import { describe, expect, it } from "vitest";
import { MEASURES, DERIVED } from "./mis-rules.js";
import {
  BY_DOCTOR_MEASURE_CODES,
  DEPARTMENT_MIN_DOCTORS,
  DOCTOR_WINDOW_DAYS,
  FORMULA_KINDS,
  KPIS,
  KPI_BY_CODE,
  KPI_CATEGORIES,
  KPI_CODE_PATTERN,
  KPI_DIRECTIONS,
  KPI_STATUS_LABELS,
  KPI_STATUSES,
  KPI_UNITS,
  MONTHLY_MEASURES,
  PACK_KPI_CODES,
  SCORECARD_KPI_CODES,
  DIGEST_KPI_CODES,
  dictionaryStatus,
  departmentFigure,
  derivePer1000Tenths,
  deriveScoreTenths,
  formatKpiValue,
  isMonth,
  kpiMeasures,
  kpiResult,
  monthDays,
  monthLabel,
  monthOf,
  monthRange,
  monthlyAudienceProblem,
  nextMonth,
  noNumberCount,
  packAudience,
  previousMonth,
  ratioScaled,
  releaseAtOf,
  targetInRange,
} from "./kpi-rules.js";

const signed = (formulaVersion = 1) => ({ formulaVersion });

describe("the catalogue", () => {
  it("has unique, well-formed entries", () => {
    expect(new Set(KPIS.map((k) => k.code)).size).toBe(KPIS.length);
    for (const k of KPIS) {
      expect(k.code, k.code).toMatch(KPI_CODE_PATTERN);
      expect(k.label.length, k.code).toBeGreaterThan(3);
      expect(KPI_CATEGORIES).toContain(k.category);
      expect(KPI_UNITS).toContain(k.unit);
      expect(KPI_DIRECTIONS).toContain(k.direction);
      expect(FORMULA_KINDS).toContain(k.formula.kind);
      expect(k.formulaVersion).toBe(1);
      expect(k.source.length, k.code).toBeGreaterThan(20);
      if (k.targetRange !== null) {
        expect(Number.isSafeInteger(k.targetRange.min) && Number.isSafeInteger(k.targetRange.max) && k.targetRange.min < k.targetRange.max, k.code).toBe(true);
      }
      expect(Object.isFrozen(k)).toBe(true);
    }
  });
  it("names only measures that exist, of the right registry", () => {
    for (const k of KPIS) {
      const { daily, monthly } = kpiMeasures(k);
      for (const c of daily) expect(MEASURES[c], `${k.code} ${c}`).toBeDefined();
      for (const c of monthly) expect(MONTHLY_MEASURES[c], `${k.code} ${c}`).toBeDefined();
      const f = k.formula;
      if (f.kind === "DAILY_SUM" || f.kind === "DAILY_RATIO") expect(monthly).toEqual([]);
      if (f.kind === "NO_SOURCE") expect([daily, monthly]).toEqual([[], []]);
      if (f.kind === "DOCTOR" || f.kind === "DOCTOR_RATIO") for (const c of monthly) expect(MONTHLY_MEASURES[c].byDoctor, `${k.code} ${c}`).toBe(true);
    }
  });
  it("keeps categories and units consistent", () => {
    expect(KPIS.filter((k) => k.category === "SCORECARD").every((k) => ["DOCTOR", "DOCTOR_RATIO"].includes(k.formula.kind))).toBe(true);
    expect(KPIS.filter((k) => k.category !== "SCORECARD").every((k) => !["DOCTOR", "DOCTOR_RATIO"].includes(k.formula.kind))).toBe(true);
    expect(PACK_KPI_CODES.length + SCORECARD_KPI_CODES.length).toBe(KPIS.length);
    expect(KPI_BY_CODE.collections).toMatchObject({ category: "FINANCE", unit: "PAISE" });
    expect(KPIS.filter((k) => k.formula.kind === "NO_SOURCE").map((k) => k.code)).toEqual(["clabsi_rate", "cauti_rate", "vap_rate"]);
    expect(KPIS.filter((k) => k.formula.kind === "NO_SOURCE").every((k) => k.category === "QUALITY" && k.unit === "PER_1000_TENTHS")).toBe(true);
    expect(DIGEST_KPI_CODES).toEqual(Object.keys(DERIVED));
    for (const c of DIGEST_KPI_CODES) expect(KPI_BY_CODE[c].formula).toMatchObject({ kind: "DAILY_RATIO", numerator: DERIVED[c].numerator, denominator: DERIVED[c].denominator });
    for (const k of KPIS.filter((x) => x.formula.scale !== undefined)) expect([1, 10, 1000, 10000]).toContain(k.formula.scale);
  });
  it("registers every monthly measure once with an owning module", () => {
    const modules = ["inpatient", "emergency", "ot", "opd", "quality", "lab", "radiology", "mis"];
    for (const [c, m] of Object.entries(MONTHLY_MEASURES)) {
      expect(c).toMatch(/^[a-z]+\.[a-z0-9_]+$/);
      expect(modules).toContain(m.module);
    }
    expect(BY_DOCTOR_MEASURE_CODES).toEqual(expect.arrayContaining(["ip.admissions", "opd.consultations", "ot.cases_closed", "qa.feedback_answers", "qa.complaints_linked"]));
    // every measure is used by some KPI, none is orphaned
    const used = new Set(KPIS.flatMap((k) => kpiMeasures(k).monthly));
    for (const c of Object.keys(MONTHLY_MEASURES)) expect(used.has(c), c).toBe(true);
  });
  it("has the limits of the spec", () => {
    expect([DOCTOR_WINDOW_DAYS, DEPARTMENT_MIN_DOCTORS]).toEqual([3, 3]);
    expect(KPI_STATUSES).toEqual(Object.keys(KPI_STATUS_LABELS));
  });
});

describe("arithmetic", () => {
  it("rounds half up with integers", () => {
    expect(ratioScaled(1, 3, 1000)).toBe(333);
    expect(ratioScaled(2, 3, 1000)).toBe(667);
    expect(ratioScaled(1, 8, 1000)).toBe(125);
    expect(ratioScaled(1, 16, 1000)).toBe(63); // 62.5 -> 63
    expect(ratioScaled(1, 2, 1)).toBe(1); // 0.5 -> 1
    expect(ratioScaled(0, 5, 1000)).toBe(0);
    expect(derivePer1000Tenths(3, 1000)).toBe(30);
    expect(derivePer1000Tenths(1, 3000)).toBe(3);
    expect(deriveScoreTenths(21, 5)).toBe(42);
    expect(deriveScoreTenths(22, 5)).toBe(44);
  });
  it("is null on a missing number, a zero or negative denominator, a negative numerator or an unsafe integer", () => {
    for (const [n, d] of [[null, 5], [5, null], [5, 0], [5, -1], [-1, 5], [1.5, 5], [5, 1.5], [NaN, 5], [Number.MAX_SAFE_INTEGER + 1, 5], [undefined, 1]]) expect(ratioScaled(n, d, 1000), `${n}/${d}`).toBeNull();
    expect(ratioScaled(1, 2, 0)).toBeNull();
    expect(ratioScaled(1, 2, 1.5)).toBeNull();
  });
  it("stays exact at the safe-integer limit", () => {
    expect(ratioScaled(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 1000)).toBe(1000);
    expect(ratioScaled(Number.MAX_SAFE_INTEGER, 1, 10_000)).toBeNull(); // result would not be a safe integer
    expect(ratioScaled(Number.MAX_SAFE_INTEGER, 1, 1)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("kpiResult", () => {
  it("is UNSIGNED with no signed version, and shows no value but keeps what was counted", () => {
    expect(kpiResult("opd_visits", null, { "opd.visits": 120 })).toEqual({ status: "UNSIGNED", value: null, numerator: 120, denominator: null });
    expect(kpiResult("mortality_rate", null, { "ip.stays_ended_death": 2, "ip.stays_ended": 40 })).toEqual({ status: "UNSIGNED", value: null, numerator: 2, denominator: 40 });
  });
  it("is SIGNED with a number", () => {
    expect(kpiResult("opd_visits", signed(), { "opd.visits": 120 })).toEqual({ status: "SIGNED", value: 120, numerator: 120, denominator: null });
    expect(kpiResult("opd_visits", signed(), { "opd.visits": 0 })).toMatchObject({ status: "SIGNED", value: 0 });
    expect(kpiResult("mortality_rate", signed(), { "ip.stays_ended_death": 1, "ip.stays_ended": 8 })).toMatchObject({ status: "SIGNED", value: 125 });
    expect(kpiResult("opd_to_inpatient", signed(), { "ipd.admissions_from_opd": 5, "opd.visits": 40 })).toMatchObject({ status: "SIGNED", value: 125 });
    expect(kpiResult("falls_per_1000", signed(), { "qa.falls": 3, "ipd.beds_occupied": 1500 })).toMatchObject({ status: "SIGNED", value: 20, numerator: 3, denominator: 1500 });
    expect(kpiResult("feedback_score", signed(), { "qa.feedback_score_sum": 21, "qa.feedback_answers": 5 })).toMatchObject({ status: "SIGNED", value: 42 });
    expect(kpiResult("avg_length_of_stay", signed(), { "ip.stay_days_tenths": 95, "ip.stays_ended": 2 })).toMatchObject({ status: "SIGNED", value: 48 });
    expect(kpiResult("lab_tat_median", signed(), { "lab.tat_median_minutes": 45 })).toMatchObject({ status: "SIGNED", value: 45 });
    expect(kpiResult("collections", signed(), { "billing.collections": 12_345_600 })).toMatchObject({ status: "SIGNED", value: 12_345_600 });
  });
  it("is NO_DATA on a null measure or a zero denominator", () => {
    expect(kpiResult("lab_tat_median", signed(), { "lab.tat_median_minutes": null })).toMatchObject({ status: "NO_DATA", value: null });
    expect(kpiResult("opd_visits", signed(), {})).toMatchObject({ status: "NO_DATA" });
    expect(kpiResult("mortality_rate", signed(), { "ip.stays_ended_death": 0, "ip.stays_ended": 0 })).toMatchObject({ status: "NO_DATA", value: null, denominator: 0 });
    expect(kpiResult("falls_per_1000", signed(), { "qa.falls": 0, "ipd.beds_occupied": null })).toMatchObject({ status: "NO_DATA" });
  });
  it("is NO_SOURCE for a signed NO_SOURCE KPI and NEEDS_RESIGNING for another formula version", () => {
    expect(kpiResult("clabsi_rate", signed(), { anything: 5 })).toMatchObject({ status: "NO_SOURCE", value: null });
    expect(kpiResult("clabsi_rate", null, {})).toMatchObject({ status: "UNSIGNED" });
    expect(kpiResult("opd_visits", signed(0), { "opd.visits": 3 })).toMatchObject({ status: "NEEDS_RESIGNING", value: null });
    expect(kpiResult("opd_visits", signed(2), { "opd.visits": 3 })).toMatchObject({ status: "NEEDS_RESIGNING", value: null });
  });
  it("shows a doctor's feedback average only from 5 answers", () => {
    expect(kpiResult("doc_feedback_score", signed(), { "qa.feedback_score_sum": 16, "qa.feedback_answers": 4 })).toMatchObject({ status: "NO_DATA", value: null });
    expect(kpiResult("doc_feedback_score", signed(), { "qa.feedback_score_sum": 20, "qa.feedback_answers": 5 })).toMatchObject({ status: "SIGNED", value: 40 });
    expect(kpiResult("doc_feedback_score", signed(), { "qa.feedback_score_sum": 0, "qa.feedback_answers": 0 })).toMatchObject({ status: "NO_DATA" });
  });
  it("refuses an unknown KPI and a hostile value", () => {
    expect(() => kpiResult("nope", null, {})).toThrow(TypeError);
    expect(kpiResult("opd_visits", signed(), { "opd.visits": -3 })).toMatchObject({ status: "NO_DATA", value: null });
    expect(kpiResult("opd_visits", signed(), { "opd.visits": 1.5 })).toMatchObject({ status: "NO_DATA" });
    expect(kpiResult("opd_visits", signed(), { "opd.visits": "7" })).toMatchObject({ status: "NO_DATA" });
  });
  it("has dictionary statuses and a no-number count", () => {
    expect(dictionaryStatus("opd_visits", null)).toBe("UNSIGNED");
    expect(dictionaryStatus("opd_visits", signed())).toBe("SIGNED");
    expect(dictionaryStatus("opd_visits", signed(5))).toBe("NEEDS_RESIGNING");
    expect(dictionaryStatus("vap_rate", signed())).toBe("NO_SOURCE");
    expect(noNumberCount([{ status: "SIGNED" }, { status: "NO_DATA" }, { status: "UNSIGNED" }])).toBe(2);
  });
  it("makes the department figure from the doctors' sums", () => {
    expect(departmentFigure("doc_opd_consultations", [{ numerator: 10 }, { numerator: 5 }, { numerator: 0 }])).toEqual({ numerator: 15, denominator: null, value: 15 });
    expect(departmentFigure("doc_avg_length_of_stay", [{ numerator: 30, denominator: 2 }, { numerator: 25, denominator: 2 }, { numerator: 0, denominator: 0 }])).toEqual({ numerator: 55, denominator: 4, value: 14 });
    expect(departmentFigure("doc_feedback_score", [{ numerator: 16, denominator: 4 }, { numerator: 3, denominator: 1 }])).toMatchObject({ value: 38 });
    expect(departmentFigure("doc_feedback_score", [{ numerator: 8, denominator: 2 }, { numerator: 8, denominator: 2 }]).value).toBeNull();
    expect(departmentFigure("doc_opd_consultations", [])).toEqual({ numerator: null, denominator: null, value: null });
  });
  it("checks a target against the range", () => {
    expect(targetInRange("mortality_rate", 50)).toBe(true);
    expect(targetInRange("mortality_rate", 1001)).toBe(false);
    expect(targetInRange("mortality_rate", -1)).toBe(false);
    expect(targetInRange("mortality_rate", 1.5)).toBe(false);
    expect(targetInRange("mortality_rate", null)).toBe(true);
    expect(targetInRange("opd_visits", 5)).toBe(false); // no range: no target
    expect(targetInRange("nope", 5)).toBe(false);
  });
});

describe("month helpers", () => {
  it("recognises a real month", () => {
    for (const m of ["2026-11", "2026-01", "2026-12", "2024-02"]) expect(isMonth(m), m).toBe(true);
    for (const m of ["2026-13", "2026-00", "2026-1", "26-11", "2026-11-01", "", null, undefined, 202611, "2026-11\n", "0000-01", " 2026-11"]) expect(isMonth(m), String(m)).toBe(false);
  });
  it("steps across year ends", () => {
    expect(previousMonth("2027-01")).toBe("2026-12");
    expect(previousMonth("2026-03")).toBe("2026-02");
    expect(nextMonth("2026-12")).toBe("2027-01");
    expect(nextMonth("2026-01")).toBe("2026-02");
    expect(() => previousMonth("2026-13")).toThrow(TypeError);
    expect(monthOf("2026-12-31")).toBe("2026-12");
    expect(() => monthOf("2026-02-30")).toThrow(TypeError);
  });
  it("lists the days, February included", () => {
    expect(monthDays("2026-02")).toHaveLength(28);
    expect(monthDays("2024-02")).toHaveLength(29);
    expect(monthDays("2100-02")).toHaveLength(28);
    expect(monthDays("2000-02")).toHaveLength(29);
    expect(monthDays("2026-11")).toHaveLength(30);
    expect(monthDays("2026-12")).toHaveLength(31);
    expect(monthDays("2026-12")[0]).toBe("2026-12-01");
    expect(monthDays("2026-12").at(-1)).toBe("2026-12-31");
    expect(monthRange("2024-02")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("labels, picks audiences and the release time", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(packAudience(null, "2026-11")).toBe("SHADOW");
    expect(packAudience("2026-11", "2026-10")).toBe("SHADOW");
    expect(packAudience("2026-11", "2026-11")).toBe("LIVE");
    expect(packAudience("2026-11", "2027-01")).toBe("LIVE");
    expect(monthlyAudienceProblem("2026-12", "2026-12")).toBeNull();
    expect(monthlyAudienceProblem("2027-01", "2026-12")).toBeNull();
    expect(monthlyAudienceProblem("2026-11", "2026-12")).toBe("IN_THE_PAST");
    expect(monthlyAudienceProblem("2026-13", "2026-12")).toBe("INVALID");
    expect(releaseAtOf("2027-01-01T00:30:00.000Z")).toBe("2027-01-04T00:30:00.000Z");
    expect(() => releaseAtOf("nope")).toThrow(TypeError);
  });
});

describe("formatKpiValue", () => {
  it("writes each unit", () => {
    expect(formatKpiValue("COUNT", 1234567)).toBe("1,234,567");
    expect(formatKpiValue("PAISE", 12_345_600)).toBe("1,23,456.00");
    expect(formatKpiValue("PERCENT_TENTHS", 125)).toBe("12.5%");
    expect(formatKpiValue("PERCENT_TENTHS", 5)).toBe("0.5%");
    expect(formatKpiValue("PER_1000_TENTHS", 20)).toBe("2.0");
    expect(formatKpiValue("DAYS_TENTHS", 48)).toBe("4.8");
    expect(formatKpiValue("SCORE_TENTHS", 42)).toBe("4.2");
    expect(formatKpiValue("MINUTES", 45)).toBe("45");
    expect(formatKpiValue("COUNT", null)).toBe("-");
    expect(formatKpiValue("COUNT", 1.5)).toBe("-");
  });
});
