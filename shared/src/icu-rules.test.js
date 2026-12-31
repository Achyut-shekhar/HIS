import { describe, expect, it } from "vitest";
import {
  DEVICE_DETAILS,
  DEVICE_KINDS,
  DEVICE_PRE_ADMISSION_WHERE,
  ICU_MEASURES,
  ICU_RANGES,
  VENT_MODES,
  VENT_MODES_NEEDING_EPISODE,
  deviceActiveAt,
  deviceBoardText,
  deviceCountsAt,
  deviceDay,
  deviceInsertionProblem,
  deviceLabel,
  deviceRemovalProblem,
  deviceSideRequired,
  deviceUtilisationRatio,
  gcsAllOrNone,
  gcsTotal,
  icuHourlyDue,
  isLateDeviceRecord,
  isMonth,
  meanArterialPressure,
  monthDates,
  occupancyPercent,
  ventModeNeedsEpisode,
} from "./icu-rules.js";

const T0 = new Date("2026-12-19T06:00:00.000Z");
const plus = (t, min) => new Date(new Date(t).getTime() + min * 60_000);

describe("ICU field bounds", () => {
  it("are the spec's input bounds", () => {
    expect(ICU_RANGES.cvpCmH2o).toEqual({ min: -5, max: 40 });
    expect(ICU_RANGES.rass).toEqual({ min: -5, max: 4 });
    expect(ICU_RANGES.fio2).toEqual({ min: 21, max: 100 });
    expect(ICU_RANGES.tidalVolumeMl).toEqual({ min: 50, max: 1500 });
    expect(ICU_RANGES.glucoseMgDl).toEqual({ min: 20, max: 800 });
    expect(ICU_RANGES.pupilMm).toEqual({ min: 1, max: 9 });
  });
  it("every measure name is distinct", () => expect(new Set(ICU_MEASURES).size).toBe(ICU_MEASURES.length));
});

describe("MAP", () => {
  it("is (S + 2D) / 3 rounded", () => {
    expect(meanArterialPressure(120, 80)).toBe(93);
    expect(meanArterialPressure(90, 60)).toBe(70);
    expect(meanArterialPressure(100, 65)).toBe(77);
  });
  it("is null when either is missing or diastolic is not below systolic", () => {
    expect(meanArterialPressure(null, 80)).toBeNull();
    expect(meanArterialPressure(120, undefined)).toBeNull();
    expect(meanArterialPressure(80, 80)).toBeNull();
    expect(meanArterialPressure(1.5, 1)).toBeNull();
  });
});

describe("GCS", () => {
  it("adds the three parts", () => {
    expect(gcsTotal({ gcsEye: 4, gcsVerbal: 5, gcsMotor: 6 })).toEqual({ total: 15, intubated: false, text: "15" });
    expect(gcsTotal({ gcsEye: 1, gcsVerbal: 1, gcsMotor: 1 }).total).toBe(3);
  });
  it("counts the T verbal as 1 and shows a T", () => {
    expect(gcsTotal({ gcsEye: 3, gcsVerbal: "T", gcsMotor: 5 })).toEqual({ total: 9, intubated: true, text: "9T" });
  });
  it("is null with a missing or out-of-range part", () => {
    expect(gcsTotal({ gcsEye: null, gcsVerbal: 5, gcsMotor: 6 })).toBeNull();
    expect(gcsTotal({ gcsEye: 5, gcsVerbal: 5, gcsMotor: 6 })).toBeNull();
    expect(gcsTotal({ gcsEye: 4, gcsVerbal: "t", gcsMotor: 6 })).toBeNull();
    expect(gcsTotal({ gcsEye: 4, gcsVerbal: 6, gcsMotor: 6 })).toBeNull();
  });
  it("is all or none", () => {
    expect(gcsAllOrNone({ gcsEye: null, gcsVerbal: null, gcsMotor: null })).toBe(true);
    expect(gcsAllOrNone({ gcsEye: 1, gcsVerbal: "T", gcsMotor: 2 })).toBe(true);
    expect(gcsAllOrNone({ gcsEye: 1, gcsVerbal: null, gcsMotor: 2 })).toBe(false);
    expect(gcsAllOrNone({ gcsEye: 1 })).toBe(false);
  });
});

describe("ventilation modes", () => {
  it("only invasive modes need a ventilator episode", () => {
    expect(VENT_MODES_NEEDING_EPISODE).toEqual(["VC", "PC", "SIMV", "PSV", "CPAP"]);
    for (const m of ["NIV", "HFNC", "NONE"]) expect(ventModeNeedsEpisode(m)).toBe(false);
    for (const m of VENT_MODES_NEEDING_EPISODE) expect(ventModeNeedsEpisode(m)).toBe(true);
    expect(VENT_MODES).toHaveLength(8);
    expect(ventModeNeedsEpisode("nonsense")).toBe(false);
  });
});

describe("hourly due and overdue", () => {
  it("is due 60 minutes after the last entry", () => {
    const r = icuHourlyDue({ lastEntryAt: T0, now: plus(T0, 10) });
    expect(r.dueAt.toISOString()).toBe(plus(T0, 60).toISOString());
    expect(r.overdue).toBe(false);
  });
  it("is not overdue at 74 minutes and overdue at 75", () => {
    expect(icuHourlyDue({ lastEntryAt: T0, now: plus(T0, 74) }).overdue).toBe(false);
    const r = icuHourlyDue({ lastEntryAt: T0, now: plus(T0, 75) });
    expect(r.overdue).toBe(true);
    expect(r.overdueSince.toISOString()).toBe(plus(T0, 60).toISOString());
  });
  it("measures from the later of arrival and the last entry", () => {
    const r = icuHourlyDue({ lastEntryAt: T0, arrivedInUnitAt: plus(T0, 30), now: plus(T0, 100) });
    expect(r.dueAt.toISOString()).toBe(plus(T0, 90).toISOString());
    expect(r.overdue).toBe(false);
    expect(icuHourlyDue({ arrivedInUnitAt: T0, now: plus(T0, 75) }).overdue).toBe(true);
  });
  it("has nothing to measure from without an arrival or an entry", () => {
    expect(icuHourlyDue({ now: T0 })).toEqual({ dueAt: null, overdue: false, overdueSince: null });
  });
  it("takes ISO strings", () => {
    expect(icuHourlyDue({ lastEntryAt: T0.toISOString(), now: plus(T0, 75).toISOString() }).overdue).toBe(true);
  });
});

describe("device words and details", () => {
  it("lists the details of each kind", () => {
    expect(DEVICE_DETAILS.VENTILATOR).toEqual(["ENDOTRACHEAL_TUBE", "TRACHEOSTOMY"]);
    expect(DEVICE_DETAILS.URINARY_CATHETER).toEqual(["URETHRAL", "SUPRAPUBIC"]);
    expect(DEVICE_DETAILS.CENTRAL_LINE).toContain("PICC");
    expect(DEVICE_KINDS).toHaveLength(3);
  });
  it("needs a side for a central line site except Other", () => {
    expect(deviceSideRequired("CENTRAL_LINE", "FEMORAL")).toBe(true);
    expect(deviceSideRequired("CENTRAL_LINE", "OTHER")).toBe(false);
    expect(deviceSideRequired("VENTILATOR", "TRACHEOSTOMY")).toBe(false);
  });
  it("words a device for the panel and the board", () => {
    expect(deviceLabel({ kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT" })).toBe("Central line (right internal jugular)");
    expect(deviceLabel({ kind: "URINARY_CATHETER", detail: "URETHRAL" })).toBe("Urinary catheter (urethral)");
    expect(deviceBoardText({ kind: "VENTILATOR", detail: "ENDOTRACHEAL_TUBE" }, 3)).toBe("Ventilator day 3 (endotracheal tube)");
    expect(deviceBoardText({ kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT" }, 5)).toBe("Central line day 5 (right internal jugular)");
    expect(deviceBoardText({ kind: "URINARY_CATHETER", detail: "URETHRAL" }, 2)).toBe("Urinary catheter day 2");
  });
});

describe("device day", () => {
  it("is day 1 on the insertion day and counts hospital dates across midnight", () => {
    // 2026-12-19 23:50 IST = 18:20Z
    const ins = "2026-12-19T18:20:00.000Z";
    expect(deviceDay(ins, ins)).toBe(1);
    expect(deviceDay(ins, "2026-12-19T18:29:59.000Z")).toBe(1);
    expect(deviceDay(ins, "2026-12-19T18:30:00.000Z")).toBe(2); // 00:00 IST
    expect(deviceDay(ins, "2026-12-20T18:29:59.000Z")).toBe(2);
    expect(deviceDay(ins, "2026-12-20T18:30:00.000Z")).toBe(3);
  });
  it("is null before the insertion", () => {
    expect(deviceDay("2026-12-19T10:00:00.000Z", "2026-12-19T09:59:59.000Z")).toBeNull();
  });
  it("crosses a month and a year end", () => {
    expect(deviceDay("2026-12-30T05:00:00.000Z", "2027-01-02T05:00:00.000Z")).toBe(4);
  });
});

describe("48-hour windows", () => {
  const admittedAt = "2026-12-19T10:00:00.000Z";
  const now = "2026-12-19T12:00:00.000Z";
  it("accepts an insertion exactly 48 hours before the admission and refuses a minute earlier", () => {
    expect(deviceInsertionProblem({ insertedAt: "2026-12-17T10:00:00.000Z", recordedAt: now, admittedAt, insertedWhere: "THIS_UNIT" })).toBeNull();
    expect(deviceInsertionProblem({ insertedAt: "2026-12-17T09:59:00.000Z", recordedAt: now, admittedAt, insertedWhere: "WARD" })).toBe("BEFORE_ADMISSION");
  });
  it("lets an outside or emergency insertion be earlier", () => {
    for (const insertedWhere of DEVICE_PRE_ADMISSION_WHERE) {
      expect(deviceInsertionProblem({ insertedAt: "2026-12-01T00:00:00.000Z", recordedAt: now, admittedAt, insertedWhere })).toBeNull();
    }
  });
  it("allows one minute of clock slack into the future and no more", () => {
    expect(deviceInsertionProblem({ insertedAt: plus(now, 1), recordedAt: now, admittedAt, insertedWhere: "OT" })).toBeNull();
    expect(deviceInsertionProblem({ insertedAt: new Date(new Date(now).getTime() + 61_000), recordedAt: now, admittedAt, insertedWhere: "OT" })).toBe("FUTURE");
  });
  it("calls a record after 48 hours late, exactly 48 on time", () => {
    const ins = "2026-12-17T12:00:00.000Z";
    expect(isLateDeviceRecord(ins, "2026-12-19T12:00:00.000Z")).toBe(false);
    expect(isLateDeviceRecord(ins, "2026-12-19T12:00:00.001Z")).toBe(true);
  });
  it("checks a removal against the insertion, the future and the back-entry limit", () => {
    const ins = "2026-12-19T00:00:00.000Z";
    const rec = "2026-12-19T12:00:00.000Z";
    expect(deviceRemovalProblem({ removedAt: ins, insertedAt: ins, recordedAt: rec })).toBeNull();
    expect(deviceRemovalProblem({ removedAt: "2026-12-18T23:59:59.000Z", insertedAt: ins, recordedAt: rec })).toBe("BEFORE_INSERTION");
    expect(deviceRemovalProblem({ removedAt: plus(rec, 1), insertedAt: ins, recordedAt: rec })).toBeNull();
    expect(deviceRemovalProblem({ removedAt: plus(rec, 2), insertedAt: ins, recordedAt: rec })).toBe("FUTURE");
    const oldIns = "2026-12-10T00:00:00.000Z";
    const rec2 = "2026-12-19T12:00:00.000Z";
    expect(deviceRemovalProblem({ removedAt: "2026-12-17T12:00:00.000Z", insertedAt: oldIns, recordedAt: rec2 })).toBeNull();
    expect(deviceRemovalProblem({ removedAt: "2026-12-17T11:59:59.000Z", insertedAt: oldIns, recordedAt: rec2 })).toBe("TOO_OLD");
  });
  it("treats an unparsable time as refused", () => {
    expect(deviceInsertionProblem({ insertedAt: "nope", recordedAt: now, admittedAt, insertedWhere: "OT" })).toBe("FUTURE");
    expect(deviceRemovalProblem({ removedAt: "nope", insertedAt: now, recordedAt: now })).toBe("FUTURE");
  });
});

describe("device counts at the midnight census", () => {
  // The census of 2026-12-19 is taken as of 2026-12-19T18:30:00Z.
  const asOf = "2026-12-19T18:30:00.000Z";
  const ep = (o) => ({ patientId: "p1", kind: "VENTILATOR", insertedAt: "2026-12-19T10:00:00.000Z", removedAt: null, enteredInError: false, ...o });
  it("counts a device in place, inserted at or before asOf and removed after it", () => {
    expect(deviceActiveAt(ep({}), asOf)).toBe(true);
    expect(deviceActiveAt(ep({ insertedAt: asOf }), asOf)).toBe(true);
    expect(deviceActiveAt(ep({ insertedAt: "2026-12-19T18:30:00.001Z" }), asOf)).toBe(false);
    expect(deviceActiveAt(ep({ removedAt: asOf }), asOf)).toBe(false);
    expect(deviceActiveAt(ep({ removedAt: "2026-12-19T18:30:00.001Z" }), asOf)).toBe(true);
    expect(deviceActiveAt(ep({ removedAt: "2026-12-19T18:29:59.000Z" }), asOf)).toBe(false);
    expect(deviceActiveAt(ep({ enteredInError: true }), asOf)).toBe(false);
  });
  it("counts patients once per kind", () => {
    const counts = deviceCountsAt(
      [
        ep({ kind: "CENTRAL_LINE" }),
        ep({ kind: "CENTRAL_LINE", insertedAt: "2026-12-19T11:00:00.000Z" }),
        ep({ patientId: "p2", kind: "CENTRAL_LINE" }),
        ep({ patientId: "p2", kind: "URINARY_CATHETER", removedAt: "2026-12-19T12:00:00.000Z" }),
        ep({ patientId: "p3", kind: "VENTILATOR", enteredInError: true }),
      ],
      asOf,
    );
    expect(counts).toEqual({ VENTILATOR: 0, CENTRAL_LINE: 2, URINARY_CATHETER: 0 });
  });
});

describe("ratios", () => {
  it("is device days over patient days to two decimals, half up", () => {
    expect(deviceUtilisationRatio(10, 20)).toBe(0.5);
    expect(deviceUtilisationRatio(1, 3)).toBe(0.33);
    expect(deviceUtilisationRatio(2, 3)).toBe(0.67);
    expect(deviceUtilisationRatio(1, 8)).toBe(0.13);
    expect(deviceUtilisationRatio(3, 2)).toBe(1.5);
    expect(deviceUtilisationRatio(0, 5)).toBe(0);
  });
  it("is null with no patient days or bad input", () => {
    expect(deviceUtilisationRatio(0, 0)).toBeNull();
    expect(deviceUtilisationRatio(3, 0)).toBeNull();
    expect(deviceUtilisationRatio(-1, 5)).toBeNull();
    expect(deviceUtilisationRatio(1.5, 5)).toBeNull();
  });
  it("gives occupancy percent to one decimal", () => {
    expect(occupancyPercent(3, 4)).toBe(75);
    expect(occupancyPercent(1, 3)).toBe(33.3);
    expect(occupancyPercent(2, 3)).toBe(66.7);
    expect(occupancyPercent(0, 6)).toBe(0);
    expect(occupancyPercent(1, 0)).toBeNull();
  });
});

describe("months", () => {
  it("accepts YYYY-MM only", () => {
    expect(isMonth("2026-12")).toBe(true);
    for (const v of ["2026-13", "2026-00", "2026-1", "2026-12-01", "", null, 202612, "0000-01"]) expect(isMonth(v), String(v)).toBe(false);
  });
  it("lists every date, leap years included", () => {
    expect(monthDates("2026-12")).toHaveLength(31);
    expect(monthDates("2026-02")).toHaveLength(28);
    expect(monthDates("2028-02")).toHaveLength(29);
    expect(monthDates("2026-12")[0]).toBe("2026-12-01");
    expect(monthDates("2026-12").at(-1)).toBe("2026-12-31");
    expect(() => monthDates("2026-13")).toThrow(TypeError);
  });
});
