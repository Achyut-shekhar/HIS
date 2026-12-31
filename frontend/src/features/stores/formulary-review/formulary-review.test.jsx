// @vitest-environment jsdom
// Formulary review (slice 29, E9): four read-only tables of the last 90 days and a link to the Formulary page. The API is faked at fetch() and answers
// ONLY the routes of the header of shared/src/contracts/stores.js; the answer is parsed with the shared response schema.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { reviewAnswer } from "../masters-fixtures.js";
import { noStrangeCalls } from "../masters-header-paths.js";

describe("Formulary review", () => {
  it("shows what was asked for, approved uses, out of stock and unused medicines, and links to the Formulary", async () => {
    const api = mockApi({ "GET /auth/me": me(["pharmacy.formulary_review.read"]), "GET /pharmacy/formulary-review": { body: reviewAnswer() } });
    renderApp({ path: "/stores/formulary-review" });
    await screen.findByRole("heading", { name: "Formulary review" });
    const asked = await screen.findByLabelText("Asked for, not in the formulary");
    expect(asked.textContent).toContain("Zq Notinformulary");
    expect(asked.textContent).toContain("4");
    expect(screen.getByLabelText("Approved non-formulary uses").textContent).toContain("Allergic to every formulary alternative");
    const out = screen.getByLabelText("Out of stock");
    expect(out.textContent).toContain("Zq Outofstock");
    expect(within(out).getByText("Essential")).toBeTruthy();
    expect(screen.getByLabelText("No use in 180 days").textContent).toContain("Never");
    expect(screen.getByRole("link", { name: "Formulary page" }).getAttribute("href")).toBe("/pharmacy/formulary");
    expect(screen.getByText(/The last 90 days/).textContent).toContain("2026");
    expect(screen.queryByRole("button", { name: /Propose|Send|Save/ })).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("says so when a table is empty", async () => {
    mockApi({
      "GET /auth/me": me(["pharmacy.formulary_review.read"]),
      "GET /pharmacy/formulary-review": { body: reviewAnswer({ notInFormulary: [], outOfStock: [], nonFormularyUses: [], noUse180: [] }) },
    });
    renderApp({ path: "/stores/formulary-review" });
    expect(await screen.findByText("Nothing was asked for that is not in the formulary.")).toBeTruthy();
    expect(screen.getByText("Every formulary medicine was used in the last 180 days.")).toBeTruthy();
  });

  it("is closed to a user without the permission", async () => {
    mockApi({ "GET /auth/me": me(["pharmacy.stock.read"]) });
    renderApp({ path: "/stores/formulary-review" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});
