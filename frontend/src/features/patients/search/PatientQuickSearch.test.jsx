// @vitest-environment jsdom
// The header's patient search: what is typed reaches the search screen in
// memory only (never the URL, history.state or browser storage), is searched
// once (also under StrictMode, which runs effects twice), and Alt+S focuses
// the box from any screen.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { patientKeys } from "../patients.keys.js";
import { summary, uuid } from "../test-fixtures.js";
import { FRONT_OFFICE, me, mockApi, renderApp } from "../../../test/render.jsx";
import { QUICK_SEARCH_LABEL } from "./PatientQuickSearch.jsx";

const FOUND = { body: { data: [summary({ id: uuid(11), fullName: "Laxmiq Devizx" })], truncated: false } };
const box = () => screen.getByRole("textbox", { name: QUICK_SEARCH_LABEL });

async function start({ path = "/", codes = FRONT_OFFICE, strict = false, routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), "POST /patients/search": FOUND, ...routes });
  const app = renderApp({ path, strict });
  await screen.findByRole("button", { name: "Test Clerk" });
  return { api, ...app };
}

/** Nothing typed may reach the URL, history.state or browser storage. */
function expectOnlyInMemory(router, typed) {
  const { location } = router.state;
  expect([location.search, location.hash, location.state ?? null]).toEqual(["", "", null]);
  const where = JSON.stringify([location, window.location.href, window.history.state, { ...window.localStorage }, { ...window.sessionStorage }]);
  for (const t of typed) expect(where.toLowerCase()).not.toContain(t);
}

describe("PatientQuickSearch", () => {
  it.each([
    ["", false],
    [" under StrictMode", true],
  ])("Enter hands the text to the search screen in memory, which searches once%s", async (_, strict) => {
    const { api, user, router, queryClient } = await start({ strict });
    await user.type(box(), "laxmi devi 40 f{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients"));
    expect(await screen.findByText("Laxmiq Devizx")).toBeTruthy();
    expect(screen.getByLabelText("Search for a patient").value).toBe("laxmi devi 40 f");
    expect(api.to("POST", "/patients/search").map((c) => c.body)).toEqual([
      { by: "name", name: "laxmi devi", birth: { kind: "AGE", years: 40, months: 0, days: 0 }, sex: "FEMALE" },
    ]);
    expect(screen.queryByRole("textbox", { name: QUICK_SEARCH_LABEL })).toBeNull(); // one box on the search screen
    expect(queryClient.getQueryData(patientKeys.searchHandoff)).toBeUndefined(); // taken, then forgotten
    expectOnlyInMemory(router, ["laxmi", "devi"]);
  });

  it("a text the search refuses is refused on the search screen, and nothing is sent", async () => {
    const { api, user, router } = await start({ path: `/patients/new` });
    await user.type(box(), "laxmi devi{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients"));
    expect(await screen.findByText("Add the age, e.g. laxmi devi 40")).toBeTruthy();
    expect(api.to("POST", "/patients/search")).toHaveLength(0);
    expectOnlyInMemory(router, ["laxmi", "devi"]);
  });

  it("the handed text is searched on arrival only: coming back later does not search again", async () => {
    const { api, user, router } = await start();
    await user.type(box(), "9876543210{Enter}");
    await screen.findByText("Laxmiq Devizx");
    await router.navigate("/");
    await router.navigate("/patients");
    await screen.findByLabelText("Search for a patient");
    expect(api.to("POST", "/patients/search")).toHaveLength(1);
  });

  it("Enter on an empty box opens the search screen without a search; Esc clears the box", async () => {
    const { api, user, router } = await start();
    await user.type(box(), "laxmi{Escape}");
    expect(box().value).toBe("");
    await user.type(box(), "{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients"));
    expect((await screen.findByLabelText("Search for a patient")).value).toBe("");
    expect(api.to("POST", "/patients/search")).toHaveLength(0);
  });

  it("Alt+S focuses the box from any screen, even from a text field", async () => {
    const { user } = await start({ path: "/patients/new" });
    const fullName = await screen.findByLabelText(/^Full name/);
    await user.click(fullName);
    await user.keyboard("{Alt>}s{/Alt}");
    expect(document.activeElement).toBe(box());
  });

  it("is not there for a user who may find patients only in some units, and Alt+S does nothing", async () => {
    const reply = me([]);
    reply.body.permissions = [{ code: "patients.patient.read", units: [uuid(51)] }];
    const { user, router } = await start({ codes: [], routes: { "GET /auth/me": reply } });
    expect(screen.queryByRole("search", { name: "Patient search" })).toBeNull();
    await user.keyboard("{Alt>}s{/Alt}");
    expect(router.state.location.pathname).toBe("/");
  });
});
