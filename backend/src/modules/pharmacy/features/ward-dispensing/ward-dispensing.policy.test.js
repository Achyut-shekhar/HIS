// The pure rules of ward dispensing: which register, the label codes, the batch of a line, the supply of an order.
import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { LABEL_CODE_ALPHABET } from "@his/shared/medication-rules";
import { chooseBatch, newLabelCodes, registerOf, toSupply } from "./ward-dispensing.policy.js";

describe("registerOf", () => {
  it("names the register of a schedule: H1, then X and NDPS, nothing for the rest", () => {
    expect(registerOf("H1")).toBe("h1");
    expect(registerOf("X")).toBe("narcotic");
    expect(registerOf("NDPS")).toBe("narcotic");
    expect(registerOf("H")).toBeNull();
    expect(registerOf("NONE")).toBeNull();
  });
});

describe("newLabelCodes", () => {
  it("gives distinct codes of the unambiguous alphabet, never one already taken", () => {
    const taken = new Set(["AAAAAAAAAA"]);
    const codes = newLabelCodes(500, randomInt, taken);
    expect(new Set(codes).size).toBe(500);
    for (const c of codes) expect(c).toMatch(new RegExp(`^[${LABEL_CODE_ALPHABET}]{10}$`));
    expect(codes).not.toContain("AAAAAAAAAA");
  });
  it("never repeats even when the generator is stuck", () => {
    let n = 0;
    const stuck = () => (n++ < 20 ? 0 : n % 32); // the first draws repeat the same code
    const codes = newLabelCodes(3, stuck);
    expect(new Set(codes).size).toBe(3);
  });
});

describe("chooseBatch", () => {
  const batches = [
    { batchId: "a", onHand: 4 },
    { batchId: "b", onHand: 50 },
  ];
  const remaining = new Map([["a", 4], ["b", 50]]);
  it("takes the earliest expiry that has enough, in one batch, and says when none has", () => {
    expect(chooseBatch(batches, remaining, { quantity: 4, batchId: null }).batch.batchId).toBe("a");
    expect(chooseBatch(batches, remaining, { quantity: 5, batchId: null }).batch.batchId).toBe("b");
    expect(chooseBatch(batches, remaining, { quantity: 51, batchId: null })).toMatchObject({ problem: "not_enough", onHand: 50 });
  });
  it("honours a chosen batch, and counts what earlier lines of the same request already took", () => {
    expect(chooseBatch(batches, remaining, { quantity: 2, batchId: "b" }).batch.batchId).toBe("b");
    expect(chooseBatch(batches, remaining, { quantity: 5, batchId: "a" })).toMatchObject({ problem: "not_enough", onHand: 4 });
    expect(chooseBatch(batches, remaining, { quantity: 1, batchId: "zzz" })).toMatchObject({ problem: "no_batch" });
    expect(chooseBatch(batches, new Map([["a", 1], ["b", 0]]), { quantity: 2, batchId: null }).problem).toBe("not_enough");
  });
});

describe("toSupply", () => {
  const order = { dose: "1", doseUnit: "TABLET", frequency: "BD", startAt: new Date("2026-12-19T04:00:00Z"), stopAt: new Date("2026-12-22T04:00:00Z"), firstDoseNow: false };
  const line = (id, quantity, cancelledAt = null) => ({ id, quantity, labelCode: `L${id}`, batchNo: "B1", expiry: "2027-12-31", dispensedAt: new Date(), cancelledAt });
  it("counts what the lines that stand supplied, minus what was given and returned, and ignores a cancelled line", () => {
    const s = toSupply(order, [line("1", 10), line("2", 6, new Date())], { givenByLine: new Map([["1", 3000]]), returnedByLine: new Map([["1", 2]]), now: new Date("2026-12-19T05:00:00Z"), times: undefined, verified: false });
    expect(s).toMatchObject({ supplied: 10, given: 3, returned: 2, unitsLeft: 5, coversNext24h: null });
    expect(s.lines.map((l) => [l.lineId, l.cancelled, l.unitsLeft])).toEqual([["1", false, 5], ["2", true, 0]]);
  });
  it("counts a vial order's units without doses given", () => {
    const vial = { ...order, doseUnit: "MG", dose: "4" };
    const s = toSupply(vial, [line("1", 5)], { givenByLine: new Map([["1", 4000]]), returnedByLine: new Map(), now: new Date(), times: undefined, verified: false });
    expect(s).toMatchObject({ supplied: 5, given: 0, unitsLeft: 5 });
  });
});
