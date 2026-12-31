// @vitest-environment jsdom
// The midnight census screens (slice 17): the list (overdue days in red, money only with a billing permission), a day's
// page (counts per ward, lines, "No tariff", versions), Run again (reason of 10 characters, Idempotency-Key, the changes
// shown) and the menu entry. Request bodies and fakes are checked against the shared schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { censusRerunRequest, rerunChanges } from "@his/shared/contracts/census";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, PAT, UNIT_ID, uuid } from "../test-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DAY = "2026-12-17";
const READ = ["inpatient.census.read"];
const BILLING = ["inpatient.census.read", "inpatient.census.rerun", "billing.deposit.read"];

const row = (over = {}) => ({ date: DAY, status: "SUCCEEDED", version: 1, supersededCount: 0, occupied: 2, bedDays: 2, exceptions: 1, asOf: "2026-12-17T18:30:00.000Z", finishedAt: "2026-12-17T18:35:00.000Z", overdue: false, ...over });
const list = (entries, over = {}) => ({ body: { firstDate: "2026-12-10", today: "2026-12-18", entries, ...over } });

const line = (over = {}) => ({
  id: uuid("f1"),
  admissionId: ADMISSION_ID,
  admissionNo: "IP-2627-000001",
  patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName },
  unit: { id: UNIT_ID, name: "Medical ward" },
  bed: { id: uuid("b1"), code: "MW-01" },
  bedClass: "GENERAL",
  className: "General",
  carriedFrom: null,
  charge: { state: "CHARGED" },
  ...over,
});
function detail({ money = true, ...over } = {}) {
  const lines = [line({ charge: money ? { state: "CHARGED", chargeId: uuid("c1"), amountPaise: 150000 } : { state: "CHARGED" } }), line({ id: uuid("f2"), admissionId: uuid("c2"), admissionNo: "IP-2627-000002", bed: { id: uuid("b2"), code: "MW-02" }, charge: money ? { state: "EXCEPTION", chargeId: null } : { state: "EXCEPTION" } })];
  return {
    date: DAY,
    version: 1,
    versions: [{ version: 1, status: "SUCCEEDED", startedAt: "2026-12-17T18:31:00.000Z", finishedAt: "2026-12-17T18:35:00.000Z", triggeredBy: "SCHEDULER", reason: null, supersededBy: null, bedDays: 2, ...(money ? { totalPaise: 150000 } : {}) }],
    status: "SUCCEEDED",
    asOf: "2026-12-17T18:30:00.000Z",
    startedAt: "2026-12-17T18:31:00.000Z",
    finishedAt: "2026-12-17T18:35:00.000Z",
    triggeredBy: "SCHEDULER",
    reason: null,
    supersededBy: null,
    units: [{ unitId: UNIT_ID, name: "Medical ward", occupied: 2, vacantClean: 3, reserved: 0, toClean: 1, cleaning: 0, blocked: 0 }],
    lines,
    totals: { occupied: 2, bedDays: 2, exceptions: 1, ...(money ? { chargedPaise: 150000 } : {}) },
    youCan: { rerun: false },
    canRerun: true,
    ...over,
  };
}

describe("the census list", () => {
  it("shows each day, a missed day in red, and the charges column only when the server sent amounts", async () => {
    mockApi({
      "GET /auth/me": me(BILLING),
      "GET /inpatient/census": list([row({ totalPaise: 150000 }), row({ date: "2026-12-16", status: null, version: 0, occupied: 0, bedDays: 0, exceptions: 0, finishedAt: null, overdue: true })]),
    });
    renderApp({ path: "/inpatient/census" });
    const table = await screen.findByRole("table", { name: "Census by day" });
    expect(within(table).getByText("Charges")).toBeTruthy();
    expect(table.textContent).toContain("\u20B91,500.00");
    expect(within(table).getByText("Overdue: not run")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Open the census of 17 Dec 2026" }).getAttribute("href")).toBe("/inpatient/census/2026-12-17");
  });

  it("the admission desk sees counts without any amount", async () => {
    mockApi({ "GET /auth/me": me(READ), "GET /inpatient/census": list([row()]) });
    renderApp({ path: "/inpatient/census" });
    const table = await screen.findByRole("table", { name: "Census by day" });
    expect(within(table).queryByText("Charges")).toBeNull();
    expect(document.body.textContent).not.toContain("\u20B9");
    expect(within(table).getByText("Done")).toBeTruthy();
  });

  it("says so when the census is not switched on", async () => {
    mockApi({ "GET /auth/me": me(READ), "GET /inpatient/census": list([], { firstDate: null }) });
    renderApp({ path: "/inpatient/census" });
    expect(await screen.findByText(/census is not switched on yet/)).toBeTruthy();
  });

  it("a user without the permission is told they have no access", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.bed.read"]) });
    renderApp({ path: "/inpatient/census" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});

describe("a day's census", () => {
  it("shows the counts per ward, the lines and the no-tariff words", async () => {
    mockApi({ "GET /auth/me": me(BILLING), [`GET /inpatient/census/${DAY}`]: { body: { census: detail() } } });
    renderApp({ path: `/inpatient/census/${DAY}` });
    const lines = await screen.findByRole("table", { name: "Census lines" });
    expect(lines.textContent).toContain("IP-2627-000001");
    expect(lines.textContent).toContain(PAT.fullName);
    expect(lines.textContent).toContain(PAT.uhid);
    expect(lines.textContent).toContain("MW-01");
    expect(lines.textContent).toContain("\u20B91,500.00");
    expect(lines.textContent).toContain("No tariff: billing will price it");
    expect(screen.getByRole("table", { name: "Ward counts" }).textContent).toContain("Medical ward");
    expect(screen.getByRole("table", { name: "Version history" }).textContent).toContain("Midnight job");
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
  });

  it("hides every amount from a user without a billing permission", async () => {
    mockApi({ "GET /auth/me": me(READ), [`GET /inpatient/census/${DAY}`]: { body: { census: detail({ money: false }) } } });
    renderApp({ path: `/inpatient/census/${DAY}` });
    await screen.findByRole("table", { name: "Census lines" });
    expect(document.body.textContent).not.toContain("\u20B9");
    expect(document.body.textContent).not.toContain("No tariff");
    expect(screen.queryByText("Charge")).toBeNull();
  });

  it("Run again needs a reason of 10 characters, sends an Idempotency-Key and shows what changed", async () => {
    const changes = { carried: 1, added: 1, removed: 0, changed: 1, chargesPosted: 2, chargesReversed: 1 };
    const api = mockApi({
      "GET /auth/me": me(BILLING),
      [`GET /inpatient/census/${DAY}`]: { body: { census: detail({ youCan: { rerun: true } }) } },
      [`POST /inpatient/census/${DAY}/rerun`]: { status: 201, body: { census: detail({ version: 2 }), changes: rerunChanges.parse(changes) } },
    });
    const { user } = renderApp({ path: `/inpatient/census/${DAY}` });
    await user.click(await screen.findByRole("button", { name: "Run again" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it run again/), "short");
    await user.click(within(dialog).getByRole("button", { name: "Run again" }));
    expect(within(dialog).getByText("Say why in at least 10 characters")).toBeTruthy();
    expect(api.to("POST", `/inpatient/census/${DAY}/rerun`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why is it run again/), " bed corrected");
    await user.click(within(dialog).getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/census/${DAY}/rerun`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/census/${DAY}/rerun`)[0];
    expect(censusRerunRequest.parse(call.body)).toEqual({ reason: "short bed corrected" });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(await screen.findByText(/Charges posted: 2\. Charges reversed: 1\./)).toBeTruthy();
  });

  it("says in words when the day cannot be run again", async () => {
    mockApi({
      "GET /auth/me": me(BILLING),
      [`GET /inpatient/census/${DAY}`]: { body: { census: detail({ youCan: { rerun: true }, canRerun: true }) } },
      [`POST /inpatient/census/${DAY}/rerun`]: { status: 409, body: { code: "census_running", title: "running" } },
    });
    const { user } = renderApp({ path: `/inpatient/census/${DAY}` });
    await user.click(await screen.findByRole("button", { name: "Run again" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it run again/), "a good reason here");
    await user.click(within(dialog).getByRole("button", { name: "Run again" }));
    expect(await within(dialog).findByText(/is running now/)).toBeTruthy();
  });

  it("an older version is not offered Run again and the menu lists Census", async () => {
    mockApi({
      "GET /auth/me": me(BILLING),
      [`GET /inpatient/census/${DAY}`]: { body: { census: detail({ youCan: { rerun: true }, supersededBy: 2 }) } },
    });
    renderApp({ path: `/inpatient/census/${DAY}` });
    expect(await screen.findByText("Replaced by version 2")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Census" }).length).toBeGreaterThan(0);
  });
});

describe("review fixes M5, M6", () => {
  it("M5: a bad date range is explained as dates, not as a reason", async () => {
    mockApi({ "GET /auth/me": me(READ), "GET /inpatient/census": { status: 422, body: { code: "validation_failed", title: "x" } } });
    renderApp({ path: "/inpatient/census" });
    expect(await screen.findByText(/Check the dates: at most 366 days, and From before To/)).toBeTruthy();
    expect(screen.queryByText(/reason must be at least/)).toBeNull();
  });

  it("M6: a day that was not run is not a link", async () => {
    mockApi({ "GET /auth/me": me(READ), "GET /inpatient/census": list([row(), row({ date: "2026-12-16", status: null, version: 0, occupied: 0, bedDays: 0, exceptions: 0, finishedAt: null, overdue: true })]) });
    renderApp({ path: "/inpatient/census" });
    const table = await screen.findByRole("table", { name: "Census by day" });
    expect(within(table).getAllByRole("link")).toHaveLength(1);
    expect(within(table).queryByRole("link", { name: /16 Dec 2026/ })).toBeNull();
  });

  it("M6: a failed latest run says so instead of the generic hint, and a rerun with no finished census has its own words", async () => {
    mockApi({ "GET /auth/me": me(BILLING), [`GET /inpatient/census/${DAY}`]: { body: { census: detail({ status: "FAILED", youCan: { rerun: true }, canRerun: false }) } } });
    renderApp({ path: `/inpatient/census/${DAY}` });
    expect(await screen.findByText(/The last run of this day failed/)).toBeTruthy();
    const { censusRefusalText } = await import("../words.js");
    const { ApiError } = await import("../../../shared/api.js");
    expect(censusRefusalText(new ApiError({ code: "census_date_not_allowed", title: "t", reason: "INVALID" }, 409))).toBe("There is no finished census of this day to run again.");
  });
});
