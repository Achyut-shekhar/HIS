// @vitest-environment jsdom
// Who reaches which patient screen: each needs a hospital-wide grant of its
// permission (a grant for some units only is not enough), and front office
// finds both of its tasks on the home page.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { uuid } from "./test-fixtures.js";
import { FRONT_OFFICE, me, mockApi, renderApp } from "../../test/render.jsx";

const NO_ACCESS = "You do not have access to this screen. Ask IT if you need it.";
const READ = "patients.patient.read";
const REGISTER = "patients.patient.register";

/** /auth/me for a user holding `grants`: [code, "all" | [unit ids]]. */
function meWith(grants) {
  const reply = me([]);
  reply.body.permissions = grants.map(([code, units]) => ({ code, units }));
  return reply;
}

async function landOn(path, meReply) {
  const api = mockApi({ "GET /auth/me": meReply });
  const app = renderApp({ path });
  await waitFor(() => expect(api.to("GET", "/auth/me").length).toBeGreaterThan(0));
  return { api, ...app };
}

describe("patient routes", () => {
  it("front office (register and read, hospital-wide) starts at home with Find and Register; the Find tile opens the search", async () => {
    const { router, user } = await landOn("/", me(FRONT_OFFICE));
    const tiles = within(await screen.findByRole("list", { name: "Your tasks" }));
    expect(tiles.getByRole("link", { name: "Register a patient" }).getAttribute("href")).toBe("/patients/new");
    await user.click(tiles.getByRole("link", { name: "Find a patient" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients"));
    expect(await screen.findByLabelText("Search for a patient")).toBeTruthy();
  });

  it("read for some units only is not enough for the search", async () => {
    await landOn("/patients", meWith([[READ, [uuid(51)]]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(screen.queryByLabelText("Search for a patient")).toBeNull();
  });

  it("no patient permission: no search, no patient links and no header search box", async () => {
    await landOn("/patients", me([]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /patient/i })).toBeNull();
    expect(screen.queryByRole("search", { name: "Patient search" })).toBeNull();
  });

  it("read without register: the search, but not the registration form", async () => {
    await landOn("/patients/new", meWith([[READ, "all"]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
    expect(screen.queryByLabelText(/^Full name/)).toBeNull();
  });

  it("register needs read as well (the API does)", async () => {
    await landOn("/patients/new", meWith([[REGISTER, "all"]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("register for some units only is not enough", async () => {
    await landOn("/patients/new", meWith([[READ, "all"], [REGISTER, [uuid(51)]]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("edit needs update hospital-wide", async () => {
    await landOn(`/patients/${uuid(52)}/edit`, meWith([[READ, "all"]]));
    expect(await screen.findByText(NO_ACCESS)).toBeTruthy();
  });

  it("register and read hospital-wide: the registration form", async () => {
    await landOn("/patients/new", me(FRONT_OFFICE));
    expect(await screen.findByLabelText(/^Full name/)).toBeTruthy();
  });
});
