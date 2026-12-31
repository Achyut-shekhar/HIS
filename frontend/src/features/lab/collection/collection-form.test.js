import { describe, expect, it } from "vitest";
import { byContainer, collectBlocker, collectContainers, initialTicked, isCollectable } from "./collection-form.js";

const t = (id, container, state) => ({ orderItemId: id, container, state });
const TESTS = [t("a", "EDTA", "READY"), t("b", "EDTA", "READY"), t("c", "PLAIN", "WAITING_FOR_PAYMENT"), t("d", "FLUORIDE", "RECOLLECT"), t("e", "URINE", "COLLECTED")];

describe("collection form", () => {
  it("only ready and recollect tests can be collected", () => {
    expect(TESTS.map(isCollectable)).toEqual([true, true, false, true, false]);
    expect([...initialTicked(TESTS)]).toEqual(["a", "b", "d"]);
  });

  it("groups the ticked tests by container, one sample per container, leaving unpaid ones out", () => {
    expect(collectContainers(TESTS, new Set(["a", "b", "c", "d"]))).toEqual([
      { container: "EDTA", orderItemIds: ["a", "b"] },
      { container: "FLUORIDE", orderItemIds: ["d"] },
    ]);
    expect(byContainer(TESTS).map((g) => g.container)).toEqual(["EDTA", "FLUORIDE", "PLAIN", "URINE"]);
  });

  it("blocks Collect until a test is ticked and the identity is confirmed", () => {
    expect(collectBlocker(TESTS, new Set(), true)).toMatch(/Tick at least one/);
    expect(collectBlocker(TESTS, new Set(["c"]), true)).toMatch(/Tick at least one/);
    expect(collectBlocker(TESTS, new Set(["a"]), false)).toMatch(/Confirm the patient's name and UHID/);
    expect(collectBlocker(TESTS, new Set(["a"]), true)).toBeNull();
  });
});
