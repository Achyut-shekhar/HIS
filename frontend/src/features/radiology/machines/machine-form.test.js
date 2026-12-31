import { describe, expect, it } from "vitest";
import { downtimeBody, downtimeProblems, machineBody, machineEditBody, machineProblems } from "./machine-form.js";

describe("machine form", () => {
  it("upper-cases and tidies a good machine", () => {
    expect(machineProblems({ code: "ct-2", name: "CT  scanner 2", modality: "CT" })).toEqual({});
    expect(machineBody({ code: " ct-2 ", name: "CT  scanner 2", modality: "CT" })).toEqual({ code: "CT-2", name: "CT scanner 2", modality: "CT" });
  });
  it("refuses a bad code, a short name and an unknown modality", () => {
    expect(Object.keys(machineProblems({ code: "2CT", name: "x", modality: "PET" })).sort()).toEqual(["code", "modality", "name"]);
    expect(machineProblems({ code: "A", name: "Name", modality: "CT" }).code).toBeTruthy();
  });
  it("an edit sends only version, name and active", () => {
    expect(machineEditBody({ version: 3, name: " CT scanner ", active: false, code: "CT-1" })).toEqual({ version: 3, name: "CT scanner", active: false });
  });
});

describe("downtime form", () => {
  const ok = { fromDate: "2026-12-17", fromTime: "14:00", toDate: "2026-12-17", toTime: "18:00", reason: "Tube replacement" };
  it("passes and builds instants", () => {
    expect(downtimeProblems(ok)).toEqual({});
    expect(downtimeBody(ok)).toEqual({ from: "2026-12-17T08:30:00.000Z", to: "2026-12-17T12:30:00.000Z", reason: "Tube replacement" });
  });
  it("needs the end after the start, within 30 days, and a reason", () => {
    expect(downtimeProblems({ ...ok, toTime: "14:00" }).to).toMatch(/after the start/);
    expect(downtimeProblems({ ...ok, toDate: "2027-02-01" }).to).toMatch(/30 days/);
    expect(downtimeProblems({ ...ok, reason: "x" }).reason).toBeTruthy();
    expect(downtimeProblems({ ...ok, fromTime: "" }).from).toBeTruthy();
  });
});
