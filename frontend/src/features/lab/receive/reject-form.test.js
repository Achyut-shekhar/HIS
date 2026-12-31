import { describe, expect, it } from "vitest";
import { rejectBody, rejectProblem } from "./reject-form.js";

describe("reject form", () => {
  it("needs a reason, and a note for other", () => {
    expect(rejectProblem(null, "")).toBe("Choose the reason");
    expect(rejectProblem("CLOTTED", "")).toBeNull();
    expect(rejectProblem("OTHER", "  ")).toMatch(/Say what is wrong/);
    expect(rejectProblem("OTHER", "leaking tube")).toBeNull();
  });

  it("sends the version and the reason, and a tidied note only when there is one", () => {
    expect(rejectBody(3, "HAEMOLYSED", "")).toEqual({ version: 3, reason: "HAEMOLYSED" });
    expect(rejectBody(3, "OTHER", "  leaking   tube ")).toEqual({ version: 3, reason: "OTHER", note: "leaking tube" });
  });
});
