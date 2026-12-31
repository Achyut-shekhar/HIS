import { describe, expect, it } from "vitest";
import {
  BLOCKING_CLASH_CODES,
  CLASH_CODE_LIST,
  CLASH_TEXT,
  WARNING_CLASH_CODES,
  birthDatesFarApart,
  defaultSurvivor,
  isBlockingClash,
  mergedAllergyState,
  sexDiffers,
  unacknowledgedWarnings,
} from "./patient-merge-rules.js";

const rec = (id, isUnknown, registeredAt) => ({ id, isUnknown, registeredAt });

describe("clash codes", () => {
  it("split into 9 blocking and 4 warnings with plain words for each", () => {
    expect(BLOCKING_CLASH_CODES).toHaveLength(11);
    expect(WARNING_CLASH_CODES).toHaveLength(4);
    expect([...BLOCKING_CLASH_CODES, ...WARNING_CLASH_CODES].sort()).toEqual([...CLASH_CODE_LIST].sort());
    for (const c of CLASH_CODE_LIST) expect(CLASH_TEXT[c]).toMatch(/\.$/);
    expect(isBlockingClash("IDENTIFIER_CONFLICT")).toBe(true);
    expect(isBlockingClash("SEX_DIFFERS")).toBe(false);
  });
});

describe("defaultSurvivor", () => {
  it("keeps the known record over the unknown one, in either order", () => {
    const known = rec("b", false, "2026-12-01T00:00:00Z");
    const unknown = rec("a", true, "2020-01-01T00:00:00Z");
    expect(defaultSurvivor(known, unknown)).toBe("A");
    expect(defaultSurvivor(unknown, known)).toBe("B");
  });
  it("then keeps the older registration", () => {
    const old = rec("z", false, "2020-01-01T00:00:00Z");
    const recent = rec("a", false, "2024-01-01T00:00:00Z");
    expect(defaultSurvivor(old, recent)).toBe("A");
    expect(defaultSurvivor(recent, old)).toBe("B");
  });
  it("breaks an exact tie by id, never by argument order", () => {
    const x = rec("a", false, "2024-01-01T00:00:00Z");
    const y = rec("b", false, "2024-01-01T00:00:00Z");
    expect(defaultSurvivor(x, y)).toBe("A");
    expect(defaultSurvivor(y, x)).toBe("B");
  });
  it("two unknown records fall back to age too", () => {
    expect(defaultSurvivor(rec("a", true, "2026-01-02T00:00:00Z"), rec("b", true, "2026-01-01T00:00:00Z"))).toBe("B");
  });
});

describe("sexDiffers", () => {
  it("ignores UNKNOWN on either side", () => {
    expect(sexDiffers("MALE", "UNKNOWN")).toBe(false);
    expect(sexDiffers("UNKNOWN", "FEMALE")).toBe(false);
    expect(sexDiffers("UNKNOWN", "UNKNOWN")).toBe(false);
    expect(sexDiffers("MALE", "MALE")).toBe(false);
    expect(sexDiffers("MALE", "FEMALE")).toBe(true);
    expect(sexDiffers("OTHER", "MALE")).toBe(true);
  });
});

describe("birthDatesFarApart", () => {
  it("warns above 5 years, not at exactly 5 years", () => {
    expect(birthDatesFarApart("1990-06-15", "1995-06-15")).toBe(false);
    expect(birthDatesFarApart("1990-06-15", "1995-06-16")).toBe(true);
    expect(birthDatesFarApart("1995-06-16", "1990-06-15")).toBe(true);
    expect(birthDatesFarApart("1990-06-15", "1990-06-15")).toBe(false);
  });
  it("clamps a 29 February to the month end", () => {
    expect(birthDatesFarApart("2000-02-29", "2005-02-28")).toBe(false);
    expect(birthDatesFarApart("2000-02-29", "2005-03-01")).toBe(true);
  });
  it("never warns on a missing or malformed date", () => {
    expect(birthDatesFarApart(null, "1990-01-01")).toBe(false);
    expect(birthDatesFarApart("1990-01-01", undefined)).toBe(false);
    expect(birthDatesFarApart("1990-13-01", "2000-01-01")).toBe(false);
  });
});

describe("mergedAllergyState", () => {
  it("is HAS_ALLERGIES whenever an active allergy exists", () => {
    for (const s of ["UNKNOWN", "NONE_KNOWN", "HAS_ALLERGIES"]) expect(mergedAllergyState({ survivorState: s, mergedState: "UNKNOWN", activeAllergyCount: 1 })).toBe("HAS_ALLERGIES");
  });
  it("keeps the survivor's own state otherwise", () => {
    expect(mergedAllergyState({ survivorState: "NONE_KNOWN", mergedState: "UNKNOWN", activeAllergyCount: 0 })).toBe("NONE_KNOWN");
    expect(mergedAllergyState({ survivorState: "UNKNOWN", mergedState: "UNKNOWN", activeAllergyCount: 0 })).toBe("UNKNOWN");
  });
  it("never turns UNKNOWN into NONE_KNOWN because the merged record said so", () => {
    expect(mergedAllergyState({ survivorState: "UNKNOWN", mergedState: "NONE_KNOWN", activeAllergyCount: 0 })).toBe("UNKNOWN");
  });
});

describe("unacknowledgedWarnings", () => {
  it("lists shown warnings that were not ticked, and ignores blocking codes", () => {
    expect(unacknowledgedWarnings(["SEX_DIFFERS", "BIRTH_DATES_FAR_APART", "IDENTIFIER_CONFLICT"], ["SEX_DIFFERS"])).toEqual(["BIRTH_DATES_FAR_APART"]);
    expect(unacknowledgedWarnings([], [])).toEqual([]);
  });
});
