import { describe, expect, it } from "vitest";
import { isAttemptKey, needsAttemptKey, newAttemptKey } from "./attempt-key.js";

const V4 = "5d0c7a43-3c3e-4f4b-9a51-4f0f2a1c9b77";

describe("attempt keys", () => {
  it("makes a UUID v4 each time", () => {
    const a = newAttemptKey();
    const b = newAttemptKey();
    expect(isAttemptKey(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(newAttemptKey(() => V4)).toBe(V4);
  });

  it.each(["", "not-a-uuid", "5d0c7a43-3c3e-1f4b-9a51-4f0f2a1c9b77", null, 42])("refuses %s", (key) => {
    expect(isAttemptKey(key)).toBe(false);
    expect(() => newAttemptKey(() => key)).toThrow(TypeError);
    expect(() => needsAttemptKey(key)).toThrow(TypeError);
  });

  it("lets a request go with a key", () => {
    expect(() => needsAttemptKey(V4)).not.toThrow();
  });
});
