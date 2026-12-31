import { describe, expect, it } from "vitest";
import { collectionState, planCollection, sampleNumber } from "./collection.policy.js";

const item = (over = {}) => ({ id: "i1", name: "CBC", container: "EDTA", status: "ORDERED", isLab: true, ready: true, liveStatus: null, liveSampleId: null, ...over });

describe("collectionState", () => {
  it("says what the desk can do with an item", () => {
    expect(collectionState(item())).toBe("READY");
    expect(collectionState(item({ ready: false }))).toBe("WAITING_FOR_PAYMENT");
    expect(collectionState(item({ status: "CANCELLED" }))).toBe("CANCELLED");
    expect(collectionState(item({ isLab: false }))).toBe("NOT_LAB");
    expect(collectionState(item({ liveStatus: "COLLECTED" }))).toBe("COLLECTED");
    expect(collectionState(item({ liveStatus: "RECEIVED" }))).toBe("COLLECTED");
    expect(collectionState(item({ liveStatus: "AWAITING_COLLECTION" }))).toBe("RECOLLECT");
  });
});

describe("planCollection", () => {
  const map = (...rows) => new Map(rows.map((r) => [r.id, r]));
  it("plans one new sample per container", () => {
    const a = item({ id: "a" });
    const b = item({ id: "b", container: "URINE" });
    const plan = planCollection([{ container: "EDTA", orderItemIds: ["a"] }, { container: "URINE", orderItemIds: ["b"] }], map(a, b), new Map());
    expect(plan).toEqual({
      problem: null,
      groups: [
        { container: "EDTA", kind: "NEW", itemIds: ["a"], extraItemIds: [], awaitingSampleId: null },
        { container: "URINE", kind: "NEW", itemIds: ["b"], extraItemIds: [], awaitingSampleId: null },
      ],
    });
  });
  it("refuses an unpaid test, naming it", () => {
    const plan = planCollection([{ container: "EDTA", orderItemIds: ["a"] }], map(item({ id: "a", ready: false })), new Map());
    expect(plan.problem).toMatchObject({ status: 409, code: "not_paid", extra: { orderItemIds: ["a"] } });
  });
  it("refuses an unknown, cancelled or already collected test", () => {
    const rows = map(item({ id: "c", status: "CANCELLED" }), item({ id: "d", liveStatus: "COLLECTED" }));
    const plan = planCollection([{ container: "EDTA", orderItemIds: ["c", "d", "zz"] }], rows, new Map());
    expect(plan.problem).toMatchObject({ status: 409, code: "not_collectable", extra: { orderItemIds: ["c", "d", "zz"] } });
  });
  it("refuses a test in the wrong container", () => {
    const plan = planCollection([{ container: "PLAIN", orderItemIds: ["a"] }], map(item({ id: "a" })), new Map());
    expect(plan.problem).toMatchObject({ status: 422, code: "validation_failed" });
  });
  it("collects a recollection whole, and a new test of the same container may share its tube", () => {
    const r1 = item({ id: "r1", liveStatus: "AWAITING_COLLECTION", liveSampleId: "s1" });
    const r2 = item({ id: "r2", liveStatus: "AWAITING_COLLECTION", liveSampleId: "s1" });
    const awaiting = new Map([["s1", new Set(["r1", "r2"])]]);
    expect(planCollection([{ container: "EDTA", orderItemIds: ["r1", "r2"] }], map(r1, r2), awaiting).groups).toEqual([
      { container: "EDTA", kind: "RECOLLECT", itemIds: ["r1", "r2"], extraItemIds: [], awaitingSampleId: "s1" },
    ]);
    expect(planCollection([{ container: "EDTA", orderItemIds: ["r1"] }], map(r1, r2), awaiting).problem?.code).toBe("validation_failed");
    expect(planCollection([{ container: "EDTA", orderItemIds: ["r1", "r2", "n"] }], map(r1, r2, item({ id: "n" })), awaiting).groups).toEqual([
      { container: "EDTA", kind: "RECOLLECT", itemIds: ["r1", "r2"], extraItemIds: ["n"], awaitingSampleId: "s1" },
    ]);
    // the awaiting sample lists only its still-ordered tests (a cancelled one is left behind)
    expect(planCollection([{ container: "EDTA", orderItemIds: ["r1"] }], map(r1, r2), new Map([["s1", new Set(["r1"])]])).groups[0]).toMatchObject({ kind: "RECOLLECT", itemIds: ["r1"] });
  });
});

describe("sampleNumber", () => {
  it("pads to six digits", () => {
    expect(sampleNumber("2627", 1)).toBe("SM-2627-000001");
    expect(sampleNumber("2627", 123456)).toBe("SM-2627-123456");
  });
});
