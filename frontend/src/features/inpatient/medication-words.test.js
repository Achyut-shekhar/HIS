import { describe, expect, it } from "vitest";
import { medicationRefusalText } from "./words.js";

describe("medication words (ST-A9)", () => {
  it("non_formulary_not_approved points to the request button, not the server title", () => {
    expect(medicationRefusalText({ code: "non_formulary_not_approved", title: "SERVER TITLE" })).toMatch(/Request non-formulary medicine/);
  });
});
