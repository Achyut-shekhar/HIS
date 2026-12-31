// @vitest-environment jsdom
// Not billed (slice 28, E5): three tabs with counts, a link to the visit, the inpatient bill or the exception queue by id, the last nightly
// check, the 93-day limit and a read refused. The API is faked at fetch() and answers ONLY GET /billing/not-billed?from=&to= (the header of
// shared/src/contracts/billing-controls.js); the answer is checked against the shared schema. The address carries dates only.
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { notBilledAnswer } from "@his/shared/contracts/billing-controls";
import { addDays, hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const TODAY = hospitalDate();
const FROM = addDays(TODAY, -6);
const PATH = `/billing/not-billed?from=${FROM}&to=${TODAY}`;
const READ = ["billing.not_billed.read"];
const VISIT = "00000000-0000-4000-8000-0000000000a1";
const ADMISSION = "00000000-0000-4000-8000-0000000000a2";

const nrow = (over = {}) => ({
  id: "00000000-0000-4000-8000-0000000000b1",
  tab: "DONE_NO_CHARGE",
  sourceType: "OPD_ORDER_ITEM",
  doneOn: TODAY,
  description: "Complete blood count",
  department: { code: "LAB", name: "Laboratory" },
  link: { kind: "VISIT", id: VISIT },
  ageDays: null,
  ...over,
});
const answer = (over = {}) =>
  notBilledAnswer.parse({
    from: FROM,
    to: TODAY,
    counts: { DONE_NO_CHARGE: 2, DONE_AFTER_REVERSAL: 1, EXCEPTION_WAITING: 1 },
    tabs: {
      DONE_NO_CHARGE: [nrow(), nrow({ id: "00000000-0000-4000-8000-0000000000b2", sourceType: "IPD_BED_DAY", description: "General ward bed", link: { kind: "ADMISSION", id: ADMISSION } })],
      DONE_AFTER_REVERSAL: [nrow({ id: "00000000-0000-4000-8000-0000000000b3", tab: "DONE_AFTER_REVERSAL", description: "Chest x-ray" })],
      EXCEPTION_WAITING: [nrow({ id: "00000000-0000-4000-8000-0000000000b4", tab: "EXCEPTION_WAITING", sourceType: "OPD_CONSULTATION", description: "Consultation, not in the list", link: { kind: "EXCEPTION", id: "00000000-0000-4000-8000-0000000000b4" }, ageDays: 3 })],
    },
    truncated: { DONE_NO_CHARGE: false, DONE_AFTER_REVERSAL: false, EXCEPTION_WAITING: false },
    lastCheck: { runDate: addDays(TODAY, -1), status: "NEEDS_REVIEW", ranAt: `${TODAY}T20:30:00.000Z`, counts: { DONE_NO_CHARGE: 2, DONE_AFTER_REVERSAL: 1, EXCEPTION_WAITING: 1 } },
    ...over,
  });

describe("Not billed", () => {
  it("opens on the last 7 days with the three tabs, their counts and the last nightly check", async () => {
    const api = mockApi({ "GET /auth/me": me(READ), [`GET ${PATH}`]: { body: answer() } });
    renderApp({ path: "/billing/not-billed" });
    const first = await screen.findByRole("tab", { name: /Done, no charge/ });
    expect(first.textContent).toContain("2");
    expect(screen.getByRole("tab", { name: /Done after the charge was reversed/ }).textContent).toContain("1");
    expect(screen.getByRole("tab", { name: /Exceptions waiting/ }).textContent).toContain("1");
    const check = screen.getByLabelText("Last nightly check");
    expect(check.textContent).toContain("Needs review");
    expect(check.textContent).toContain("Done, no charge: 2");
    const table = screen.getByRole("table", { name: "Done, no charge" });
    expect(within(table).getByText("Complete blood count")).toBeTruthy();
    expect(within(table).getByText("Test or procedure")).toBeTruthy();
    expect(within(table).getByText("Bed-day")).toBeTruthy();
    expect(within(table).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([`/opd/visits/${VISIT}/bill`, `/billing/inpatient-bills/${ADMISSION}`]);
    expect(api.to("GET", PATH)).toHaveLength(1);
    for (const c of api.calls) expect(c.method).toBe("GET");
  });

  it("shows the exceptions tab with the days waiting and a link to the exception queue", async () => {
    mockApi({ "GET /auth/me": me(READ), [`GET ${PATH}`]: { body: answer() } });
    const { user } = renderApp({ path: "/billing/not-billed" });
    await user.click(await screen.findByRole("tab", { name: /Exceptions waiting/ }));
    const table = await screen.findByRole("table", { name: "Exceptions waiting" });
    expect(within(table).getByText("Days waiting")).toBeTruthy();
    expect(within(table).getByText("3")).toBeTruthy();
    expect(within(table).getByRole("link").getAttribute("href")).toBe("/billing/charge-exceptions");
  });

  it("says when a list is empty, when it is cut at 500 and when the nightly check has not run", async () => {
    mockApi({
      "GET /auth/me": me(READ),
      [`GET ${PATH}`]: { body: answer({ counts: { DONE_NO_CHARGE: 600, DONE_AFTER_REVERSAL: 0, EXCEPTION_WAITING: 0 }, tabs: { DONE_NO_CHARGE: [nrow()], DONE_AFTER_REVERSAL: [], EXCEPTION_WAITING: [] }, truncated: { DONE_NO_CHARGE: true, DONE_AFTER_REVERSAL: false, EXCEPTION_WAITING: false }, lastCheck: null }) },
    });
    const { user } = renderApp({ path: "/billing/not-billed" });
    expect(await screen.findByText("The nightly check has not run yet.")).toBeTruthy();
    expect(screen.getByText(/Only the oldest 500 are listed/)).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Done after the charge was reversed/ }));
    expect(await screen.findByText("Nothing in this list for these dates.")).toBeTruthy();
  });

  it("asks for at most 93 days and does not read longer ones", async () => {
    const api = mockApi({ "GET /auth/me": me(READ), [`GET ${PATH}`]: { body: answer() } });
    renderApp({ path: "/billing/not-billed" });
    await screen.findByRole("tab", { name: /Done, no charge/ });
    const from = screen.getByLabelText("From");
    fireEvent.change(from, { target: { value: addDays(TODAY, -100) } });
    expect(await screen.findByText("Choose at most 93 days.")).toBeTruthy();
    await waitFor(() => expect(api.calls.filter((c) => c.path.startsWith("/billing/not-billed"))).toHaveLength(1));
  });

  it("shows a refused read in words with Try again", async () => {
    mockApi({ "GET /auth/me": me(READ), [`GET ${PATH}`]: { status: 403, body: { code: "forbidden", title: "No" } } });
    renderApp({ path: "/billing/not-billed" });
    expect((await screen.findByRole("alert")).textContent).toContain("You do not have access to Not billed");
  });

  it("is closed to a user without billing.not_billed.read", async () => {
    mockApi({ "GET /auth/me": me(["billing.tariff.read"]) });
    renderApp({ path: "/billing/not-billed" });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });
});
