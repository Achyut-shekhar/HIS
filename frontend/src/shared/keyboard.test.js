import { describe, expect, it } from "vitest";
import { nextFocusIndex } from "./keyboard.js";

const input = (name, extra = {}) => ({ tag: "INPUT", type: "text", name, checked: false, disabled: false, skip: false, ...extra });
const radio = (name, checked = false) => input(name, { type: "radio", checked });
const button = { tag: "BUTTON", type: "submit", name: "", checked: false, disabled: false, skip: false };
const select = (name, extra = {}) => ({ tag: "SELECT", type: "select-one", name, checked: false, disabled: false, skip: false, ...extra });

describe("nextFocusIndex", () => {
  it("goes to the next field", () => {
    const fields = [input("a"), input("b"), select("c")];
    expect(nextFocusIndex(fields, 0)).toBe(1);
    expect(nextFocusIndex(fields, 1)).toBe(2);
    expect(nextFocusIndex(fields, 2)).toBe(-1);
  });

  it("skips buttons and disabled fields", () => {
    const fields = [input("a"), button, input("b", { disabled: true }), input("x", { type: "submit" }), input("c")];
    expect(nextFocusIndex(fields, 0)).toBe(4);
    expect(nextFocusIndex([input("a"), button], 0)).toBe(-1);
  });

  it("skips hidden inputs and fields marked data-enter-skip", () => {
    const fields = [input("a"), input("h", { type: "hidden" }), input("noMobile", { type: "checkbox", skip: true }), input("c")];
    expect(nextFocusIndex(fields, 0)).toBe(3);
  });

  it("treats a radio group as one stop: its checked radio, else its first", () => {
    const none = [input("name"), radio("sex"), radio("sex"), radio("sex"), input("age")];
    expect(nextFocusIndex(none, 0)).toBe(1);
    expect(nextFocusIndex(none, 1)).toBe(4);
    expect(nextFocusIndex(none, 2)).toBe(4);
    const checked = [input("name"), radio("sex"), radio("sex", true), radio("sex"), input("age")];
    expect(nextFocusIndex(checked, 0)).toBe(2);
    expect(nextFocusIndex(checked, 2)).toBe(4);
  });

  it("starts from the beginning for an unknown current field", () => {
    expect(nextFocusIndex([button, input("a")], -1)).toBe(1);
  });
});
