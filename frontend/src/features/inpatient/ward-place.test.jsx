// @vitest-environment jsdom
// Slice 19: lab and radiology lists show "Ward <name>, bed <code>" for an admitted patient's order (nothing otherwise).
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { inpatientPlaceText } from "../../shared/InpatientPlace.jsx";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { CRITICAL_ID, PHLEBOTOMIST, SUPERINTENDENT, collectionTest, collectionVisit, criticalEntry } from "../lab/test-fixtures.js";
import { DESK, toBookItem } from "../radiology/test-fixtures.js";

const WARD = { wardName: "Zq Ward", bedCode: "B7" };

describe("Ward and bed on lab and radiology lists", () => {
  it("words are null without an inpatient", () => {
    expect(inpatientPlaceText(null)).toBeNull();
    expect(inpatientPlaceText(WARD)).toBe("Ward Zq Ward, bed B7");
  });

  it("lab collection shows it on an inpatient's visit card", async () => {
    mockApi({ "GET /auth/me": me(PHLEBOTOMIST), "POST /lab/collection/search": { body: { visits: [collectionVisit({ inpatient: WARD, tests: [collectionTest()] })], nextCursor: null } } });
    renderApp({ path: "/lab/collection" });
    const card = await screen.findByLabelText("Visit of Qwertyu Asdfghj");
    expect(within(card).getByText("Ward Zq Ward, bed B7")).toBeTruthy();
  });

  it("critical values show it on an inpatient's entry", async () => {
    mockApi({
      "GET /auth/me": me(SUPERINTENDENT),
      "POST /lab/critical/search": { body: { entries: [criticalEntry({ id: CRITICAL_ID, inpatient: WARD })], overdueCount: 0, nextCursor: null } },
      "POST /radiology/critical/search": { body: { entries: [], overdueCount: 0, nextCursor: null } },
    });
    renderApp({ path: "/lab/critical" });
    expect(await screen.findByText("Ward Zq Ward, bed B7")).toBeTruthy();
  });

  it("radiology to-book shows it for an inpatient's study only", async () => {
    mockApi({ "GET /auth/me": me(DESK), "POST /radiology/to-book/search": { body: { items: [toBookItem({ inpatient: WARD })], nextCursor: null } } });
    renderApp({ path: "/radiology/to-book" });
    const table = await screen.findByRole("table", { name: "Studies to book" });
    expect(within(table).getByText("Ward Zq Ward, bed B7")).toBeTruthy();
  });
});
