import { describe, expect, it } from "vitest";
import { communicationBody, communicationProblems } from "./critical-form.js";

describe("critical communication form", () => {
  const OK = { toName: " Dr  Zq Kxw ", toRole: "Ordering doctor", how: "PHONE", readBack: true };

  it("is sendable with a name, a role, how and a confirmed read-back", () => {
    expect(communicationProblems(OK)).toEqual({});
    expect(communicationBody(OK)).toEqual({ toName: "Dr Zq Kxw", toRole: "Ordering doctor", how: "PHONE", readBack: true });
  });

  it("names each missing part", () => {
    expect(Object.keys(communicationProblems({ toName: "", toRole: "", how: null, readBack: false })).sort()).toEqual(["how", "readBack", "toName", "toRole"]);
    expect(communicationProblems({ ...OK, toName: "A" }).toName).toBeTruthy();
    expect(communicationProblems({ ...OK, toRole: "x".repeat(61) }).toRole).toBeTruthy();
    expect(communicationProblems({ ...OK, how: "EMAIL" }).how).toBeTruthy();
  });
});
