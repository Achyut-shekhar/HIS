// @vitest-environment jsdom
// The single search box, typed into with user-event, against a faked API.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { patientKeys } from "../patients.keys.js";
import { detail, summary, uuid } from "../test-fixtures.js";
import { FRONT_OFFICE, json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { NOT_FOUND_MESSAGE, TRUNCATED_MESSAGE } from "./SearchResults.jsx";
import { QUICK_SEARCH_LABEL } from "./PatientQuickSearch.jsx";

const P1 = summary({ id: uuid(11), fullName: "Laxmiq Devizx", mobileLast4: "4321" });
const P2 = summary({ id: uuid(12), fullName: "Lakshmiq Devizx", mobileLast4: "8765", relative: null, cityOrVillage: null });
const FOUND = { body: { data: [P1, P2], truncated: false } };

async function openSearch(routes = {}) {
  const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE), ...routes });
  const app = renderApp({ path: "/patients" });
  const box = await screen.findByLabelText("Search for a patient");
  return { api, box, ...app };
}

/** Nothing typed may reach the URL, history.state or browser storage. */
function expectNothingTypedOutsideMemory(router, typed) {
  const where = JSON.stringify([router.state.location, window.location.href, window.history.state, { ...window.localStorage }, { ...window.sessionStorage }]);
  for (const t of typed) expect(where.toLowerCase()).not.toContain(t.toLowerCase());
}

describe("PatientSearchPage", () => {
  it("refuses a UHID with a wrong check digit and sends nothing", async () => {
    const { api, box, user } = await openSearch();
    expect(document.activeElement).toBe(box); // autofocused
    await user.type(box, "4821 9937 016");
    expect(box.value).toBe("4821 9937 016");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("One digit is wrong; check the card")).toBeTruthy();
    expect(api.to("POST", "/patients/search")).toHaveLength(0);
  });

  it("refuses 12-digit Aadhaar numbers and a name without an age, without a request", async () => {
    const { api, box, user } = await openSearch();
    await user.type(box, "2345 6789 0123{Enter}");
    expect(await screen.findByText("Aadhaar is not used to find patients")).toBeTruthy();
    await user.clear(box);
    await user.type(box, "laxmi devi{Enter}");
    expect(await screen.findByText("Add the age, e.g. laxmi devi 40")).toBeTruthy();
    expect(api.to("POST", "/patients/search")).toHaveLength(0);
  });

  it("one Enter is one search; results show only the mobile's last 4; Down and Enter open a patient; the search survives the visit", async () => {
    const { api, box, user, router, queryClient } = await openSearch({
      "POST /patients/search": FOUND,
      [`GET /patients/${P2.id}`]: { body: { patient: detail({ ...P2 }) } },
    });
    await user.type(box, "laxmi devi 40 f");
    expect(screen.getByTestId("search-reading").textContent).toMatch(/^Name "laxmi devi" .* 40 years .* Female$/);
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Laxmiq Devizx")).toBeTruthy();
    expect(api.to("POST", "/patients/search")).toHaveLength(1);
    expect(api.to("POST", "/patients/search")[0].body).toEqual({ by: "name", name: "laxmi devi", birth: { kind: "AGE", years: 40, months: 0, days: 0 }, sex: "FEMALE" });
    expect(screen.getByText(formatUhid(P1.uhid))).toBeTruthy();
    expect(document.body.textContent).toContain("4321");
    expect(document.body.textContent).not.toContain("9123454321");
    expect(queryClient.getQueryData(patientKeys.lastSearch).result.data).toHaveLength(2);

    await user.keyboard("{ArrowDown}");
    expect(document.activeElement.getAttribute("data-result-row")).toBe("0");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement.getAttribute("data-result-row")).toBe("1");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(document.activeElement).toBe(screen.getByLabelText("Search for a patient")); // Up from the first row
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${P2.id}`));
    expect(await screen.findByText("Registration details")).toBeTruthy();
    expectNothingTypedOutsideMemory(router, ["laxmi", "devi"]);

    // Alt+S focuses the header's patient search; Enter on it, empty, comes back
    // to the same search, from the cache: no second lookup.
    await user.keyboard("{Alt>}s{/Alt}");
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: QUICK_SEARCH_LABEL }));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients"));
    const again = await screen.findByLabelText("Search for a patient");
    expect(again.value).toBe("laxmi devi 40 f");
    expect(screen.getByText("Laxmiq Devizx")).toBeTruthy();
    expect(api.to("POST", "/patients/search")).toHaveLength(1);
  });

  it("Alt+S on the search screen (no header box there) starts it over, focused, with the last search", async () => {
    const { box, user, router, api } = await openSearch({ "POST /patients/search": FOUND });
    expect(screen.queryByRole("textbox", { name: QUICK_SEARCH_LABEL })).toBeNull(); // one search box on this screen
    await user.type(box, "laxmi devi 40{Enter}");
    await screen.findByText("Laxmiq Devizx");
    const before = router.state.location.key;
    await user.keyboard("{Alt>}s{/Alt}");
    await waitFor(() => expect(router.state.location.key).not.toBe(before));
    const again = await screen.findByLabelText("Search for a patient");
    await waitFor(() => expect(document.activeElement).toBe(again));
    expect(again.value).toBe("laxmi devi 40");
    expect(api.to("POST", "/patients/search")).toHaveLength(1);
  });

  it("1-9 in the results open the nth patient", async () => {
    const { box, user, router } = await openSearch({
      "POST /patients/search": FOUND,
      [`GET /patients/${P2.id}`]: { body: { patient: detail({ ...P2 }) } },
    });
    await user.type(box, "laxmi devi 40{Enter}");
    await screen.findByText("Laxmiq Devizx");
    await user.keyboard("{ArrowDown}2");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${P2.id}`));
  });

  it("a mobile and a UHID go as number searches", async () => {
    const { api, box, user } = await openSearch({ "POST /patients/search": FOUND });
    await user.type(box, "+91 98765 43210{Enter}");
    await screen.findByText("Laxmiq Devizx");
    await user.clear(box);
    await user.type(box, "4821-9937-010{Enter}");
    await waitFor(() => expect(api.to("POST", "/patients/search")).toHaveLength(2));
    expect(api.to("POST", "/patients/search").map((c) => c.body)).toEqual([
      { by: "mobile", mobile: "9876543210" },
      { by: "uhid", uhid: "48219937010" },
    ]);
  });

  it("no match says how to go on; Alt+N carries the name, age and sex to a new registration", async () => {
    const { box, user, router } = await openSearch({ "POST /patients/search": { body: { data: [], truncated: false } } });
    await user.type(box, "kavita m 34 f{Enter}");
    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeTruthy();
    await user.keyboard("{Alt>}n{/Alt}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients/new"));
    expect((await screen.findByLabelText(/^Full name/)).value).toBe("kavita m");
    expect(screen.getByLabelText(/^Age or date of birth/).value).toBe("34");
    expect(screen.getByLabelText("Female (F)").checked).toBe(true);
    expectNothingTypedOutsideMemory(router, ["kavita"]);
  });

  it("says when more than 20 were found", async () => {
    const { box, user } = await openSearch({ "POST /patients/search": { body: { data: [P1], truncated: true } } });
    await user.type(box, "laxmi 40{Enter}");
    expect(await screen.findByText(TRUNCATED_MESSAGE)).toBeTruthy();
  });

  it("too many lookups: says how long to wait", async () => {
    const { box, user } = await openSearch({
      "POST /patients/search": json(429, { code: "rate_limited", title: "Too many requests", retryAfterSec: 801 }),
    });
    await user.type(box, "9876543210{Enter}");
    expect(await screen.findByText("Too many lookups in a short time. Wait 14 minutes, or ask your supervisor.")).toBeTruthy();
  });

  it("a server refusal shows its message", async () => {
    const { box, user } = await openSearch({
      "POST /patients/search": json(422, { code: "validation_failed", title: "Some fields need attention", errors: [{ field: "name", message: "Enter a name, not only titles such as Mr or Smt" }] }),
    });
    await user.type(box, "mr dr 40{Enter}");
    expect(await screen.findByText("Enter a name, not only titles such as Mr or Smt")).toBeTruthy();
  });

  it("Esc clears the box and the results, and forgets the search", async () => {
    const { box, user, queryClient } = await openSearch({ "POST /patients/search": FOUND });
    await user.type(box, "laxmi devi 40{Enter}");
    await screen.findByText("Laxmiq Devizx");
    await user.keyboard("{Escape}");
    expect(box.value).toBe("");
    expect(screen.queryByText("Laxmiq Devizx")).toBeNull();
    expect(queryClient.getQueryData(patientKeys.lastSearch)).toBeNull();
    expect(document.activeElement).toBe(box);
  });
});
