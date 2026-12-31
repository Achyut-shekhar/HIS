// @vitest-environment jsdom
// The Lab worklist and a test's page (enter, save, verify, release, amend),
// the report page with its versions and Print report, and Critical values
// (overdue first, Record who was told). The fakes answer in the API's shapes.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { CRITICAL_ID, ITEM_ID, PATHOLOGIST, PERSON_PATH, PERSON_TECH, SUPERINTENDENT, TECHNICIAN, UUID_V4, criticalEntry, labTest, parameter, reportView, uuid, worklistTest } from "./test-fixtures.js";

const TEST_PATH = `/lab/tests/${ITEM_ID}`;
const hb = (over) => parameter({ code: "HB", ...over });
const tlc = (over) => parameter({ code: "TLC", name: "Total leucocyte count", unit: "x10^3/uL", order: 2, range: { low: "4", high: "11", text: null }, critical: null, ...over });

describe("Lab worklist", () => {
  it("asks for a tab by name in the body (never the address), urgent tests marked, Open goes to the test", async () => {
    const api = mockApi({
      "GET /auth/me": me(TECHNICIAN),
      "POST /lab/worklist/search": (call) => ({
        body: { tests: call.body.tab === "to_enter" ? [worklistTest({ priority: "URGENT" })] : [], nextCursor: null },
      }),
    });
    const { user, router } = renderApp({ path: "/lab/worklist" });
    const table = await screen.findByRole("table", { name: "To enter" });
    expect(within(table).getByText("Urgent")).toBeTruthy();
    expect(within(table).getByText("SM-2627-000001")).toBeTruthy();
    expect(api.to("POST", "/lab/worklist/search")[0].body).toEqual({ tab: "to_enter" });
    await user.click(screen.getByRole("tab", { name: "Awaiting pathologist" }));
    expect(await screen.findByText("No verified result is waiting for a pathologist.")).toBeTruthy();
    expect(api.to("POST", "/lab/worklist/search").at(-1).body).toEqual({ tab: "to_release" });
    await user.click(screen.getByRole("tab", { name: "To enter" }));
    await user.click(await screen.findByRole("link", { name: /Open Zq complete blood count of Qwertyu Asdfghj/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe(TEST_PATH));
  });
});

describe("a test's page", () => {
  it("the technician types values as strings, Save sends the version, the flags the server computed show after it, and Verify needs them saved", async () => {
    const saved = labTest({
      version: 2,
      status: "RESULTED",
      enteredBy: PERSON_TECH,
      parameters: [hb({ value: "10.2", flag: "LOW", delta: true, previousValue: "12.1", previousAt: "2026-12-10" }), tlc({ value: "7.2", flag: "NORMAL" })],
    });
    const api = mockApi({
      "GET /auth/me": me(TECHNICIAN),
      [`GET ${TEST_PATH}`]: { body: { test: labTest() } },
      [`PUT ${TEST_PATH}/result`]: { body: { test: saved } },
      [`POST ${TEST_PATH}/verify`]: { body: { test: labTest({ version: 3, status: "VERIFIED", parameters: saved.parameters }), released: false, critical: null } },
    });
    const { user } = renderApp({ path: TEST_PATH });
    expect(await screen.findByText("Zq complete blood count")).toBeTruthy();
    expect(screen.getByText("Reference ranges are provisional, pending the pathologists' approval.")).toBeTruthy();
    expect(screen.getByText("12 to 15.5")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Verify" })).toBeNull(); // nothing to verify before results exist
    const save = screen.getByRole("button", { name: "Save results" });
    expect(save.hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("Result for Haemoglobin"), "abc");
    expect(await screen.findByText(/Enter a number, like 13.5/)).toBeTruthy();
    expect(save.hasAttribute("disabled")).toBe(true);
    await user.clear(screen.getByLabelText("Result for Haemoglobin"));
    await user.type(screen.getByLabelText("Result for Haemoglobin"), "10.2");
    await user.type(screen.getByLabelText("Result for Total leucocyte count"), "7.2");
    await user.click(save);
    await waitFor(() => expect(api.to("PUT", `${TEST_PATH}/result`)).toHaveLength(1));
    expect(api.to("PUT", `${TEST_PATH}/result`)[0].body).toEqual({
      version: 1,
      values: [
        { parameter: "HB", value: "10.2" },
        { parameter: "TLC", value: "7.2" },
      ],
    });
    // Flags, delta and the previous value come from the server's answer.
    expect(await screen.findByText("Low")).toBeTruthy();
    expect(screen.getByText("Normal")).toBeTruthy();
    expect(screen.getByText(/Delta: previous 12.1 on 10 Dec 2026/)).toBeTruthy();
    // Editing a value hides its flag ("Not saved") and blocks Verify.
    const verify = await screen.findByRole("button", { name: "Verify" });
    await user.type(screen.getByLabelText("Result for Haemoglobin"), "1");
    expect(await screen.findByText("Not saved")).toBeTruthy();
    expect(verify.hasAttribute("disabled")).toBe(true);
    await user.type(screen.getByLabelText("Result for Haemoglobin"), "{Backspace}");
    await waitFor(() => expect(verify.hasAttribute("disabled")).toBe(false));
    await user.click(verify);
    await waitFor(() => expect(api.to("POST", `${TEST_PATH}/verify`)).toHaveLength(1));
    expect(api.to("POST", `${TEST_PATH}/verify`)[0].body).toEqual({ version: 2 });
    expect(await screen.findByText("It now waits for a pathologist to release it.")).toBeTruthy();
  });

  it("a critical value found on Verify says so and points to Critical values", async () => {
    mockApi({
      "GET /auth/me": me(TECHNICIAN),
      [`GET ${TEST_PATH}`]: { body: { test: labTest({ version: 2, status: "RESULTED", enteredBy: PERSON_TECH, parameters: [hb({ value: "6.1", flag: "CRITICAL_LOW" }), tlc({ value: "7.2", flag: "NORMAL" })] }) } },
      [`POST ${TEST_PATH}/verify`]: { body: { test: labTest({ version: 3, status: "VERIFIED" }), released: false, critical: { id: CRITICAL_ID } } },
    });
    const { user } = renderApp({ path: TEST_PATH });
    expect(await screen.findByText("Critical low")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByText(/A critical value was found: tell the doctor and record who was told/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Critical values to record who was told" }).getAttribute("href")).toBe("/lab/critical");
  });

  it("the outcome of Verify stays on the page when the menu counts are read again slowly (the test page starts again from the answer)", async () => {
    // The menu keeps the overdue count: its read after the answer takes real time, long enough for the page to start the test again.
    const slow = async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { body: { entries: [], overdueCount: 0, nextCursor: null } };
    };
    mockApi({
      "GET /auth/me": me(TECHNICIAN),
      [`GET ${TEST_PATH}`]: { body: { test: labTest({ version: 2, status: "RESULTED", enteredBy: PERSON_TECH, parameters: [hb({ value: "6.1", flag: "CRITICAL_LOW" }), tlc({ value: "7.2", flag: "NORMAL" })] }) } },
      [`POST ${TEST_PATH}/verify`]: { body: { test: labTest({ version: 3, status: "VERIFIED" }), released: false, critical: { id: CRITICAL_ID } } },
      "POST /lab/critical/search": slow,
    });
    const { user } = renderApp({ path: TEST_PATH });
    await user.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByText(/A critical value was found: tell the doctor and record who was told/)).toBeTruthy();
  });

  it("a stale save (409) is said in words and the test is read again", async () => {
    const api = mockApi({
      "GET /auth/me": me(TECHNICIAN),
      [`GET ${TEST_PATH}`]: [{ body: { test: labTest() } }, { body: { test: labTest({ version: 2 }) } }],
      [`PUT ${TEST_PATH}/result`]: { status: 409, body: { code: "conflict", title: "Stale" } },
    });
    const { user } = renderApp({ path: TEST_PATH });
    await user.type(await screen.findByLabelText("Result for Haemoglobin"), "10.2");
    await user.click(screen.getByRole("button", { name: "Save results" }));
    expect(await screen.findByText(/Someone else changed this just now/)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", TEST_PATH).length).toBeGreaterThanOrEqual(2));
  });

  it("the pathologist releases with an Idempotency-Key, and the same person is refused in words", async () => {
    const verified = labTest({ version: 3, status: "VERIFIED", enteredBy: PERSON_TECH, verifiedBy: PERSON_TECH, parameters: [hb({ value: "10.2", flag: "LOW" }), tlc({ value: "7.2", flag: "NORMAL" })] });
    const api = mockApi({
      "GET /auth/me": me(PATHOLOGIST),
      [`GET ${TEST_PATH}`]: { body: { test: verified } },
      [`POST ${TEST_PATH}/release`]: [
        { status: 409, body: { code: "same_person", title: "Same person" } },
        { status: 201, body: { test: { ...verified, version: 4, status: "RELEASED", releasedBy: PERSON_PATH }, report: { versionNo: 1, releasedAt: "2026-12-17T05:10:00.000Z" } } },
      ],
    });
    const { user } = renderApp({ path: TEST_PATH });
    expect(screen.queryByRole("button", { name: "Verify" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Release" }));
    expect(await screen.findByText("Someone else must release this test: not the person who entered or verified it.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Release" }));
    expect(await screen.findByText("Report version 1 is released to the doctor.")).toBeTruthy();
    const calls = api.to("POST", `${TEST_PATH}/release`);
    expect(calls[0].body).toEqual({ version: 3 });
    expect(calls[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("Amend needs a reason and every value, and sends the reason with an Idempotency-Key", async () => {
    const released = labTest({
      version: 4,
      status: "RELEASED",
      enteredBy: PERSON_TECH,
      verifiedBy: PERSON_TECH,
      releasedBy: PERSON_PATH,
      parameters: [hb({ value: "10.2", flag: "LOW" }), tlc({ value: "7.2", flag: "NORMAL" })],
      versions: [{ versionNo: 1, releasedAt: "2026-12-17T05:10:00.000Z", amendReason: null }],
    });
    const api = mockApi({
      "GET /auth/me": me(PATHOLOGIST),
      [`GET ${TEST_PATH}`]: { body: { test: released } },
      [`POST ${TEST_PATH}/amend`]: { status: 201, body: { test: { ...released, version: 5 }, report: { versionNo: 2, releasedAt: "2026-12-17T06:00:00.000Z" } } },
    });
    const { user } = renderApp({ path: TEST_PATH });
    expect(await screen.findByRole("link", { name: "Version 1" })).toBeTruthy();
    expect(screen.getByLabelText("Report versions")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Amend" }));
    const save = screen.getByRole("button", { name: "Save amendment" });
    expect(save.hasAttribute("disabled")).toBe(true);
    await user.clear(screen.getByLabelText("Result for Haemoglobin"));
    await user.type(screen.getByLabelText("Result for Haemoglobin"), "10.4");
    await user.type(screen.getByLabelText("Reason for the amendment"), "typed wrongly");
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    await user.click(save);
    await waitFor(() => expect(api.to("POST", `${TEST_PATH}/amend`)).toHaveLength(1));
    const req = api.to("POST", `${TEST_PATH}/amend`)[0];
    expect(req.body).toEqual({
      version: 4,
      reason: "typed wrongly",
      values: [
        { parameter: "HB", value: "10.4" },
        { parameter: "TLC", value: "7.2" },
      ],
    });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText(/Report version 2 is released/)).toBeTruthy();
  });

  it("a technician has no Release or Amend", async () => {
    mockApi({ "GET /auth/me": me(TECHNICIAN), [`GET ${TEST_PATH}`]: { body: { test: labTest({ status: "VERIFIED", version: 3 }) } } });
    renderApp({ path: TEST_PATH });
    await screen.findByText("Zq complete blood count");
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Amend" })).toBeNull();
  });
});

describe("the report page", () => {
  it("shows values, flags, Delta, who released, the versions, and prints the patient's copy", async () => {
    const report = reportView({
      versionNo: 1,
      latestVersionNo: 2,
      versions: [
        { versionNo: 1, releasedAt: "2026-12-17T05:10:00.000Z", amendReason: null },
        { versionNo: 2, releasedAt: "2026-12-17T06:00:00.000Z", amendReason: "typed wrongly" },
      ],
    });
    const api = mockApi({ "GET /auth/me": me(PATHOLOGIST), [`GET ${TEST_PATH}/report?version=1`]: { body: { report } } });
    const printed = [];
    vi.stubGlobal("print", vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null)));
    const { user } = renderApp({ path: `${TEST_PATH}/report?version=1` });
    const card = await screen.findByLabelText("Report");
    expect(within(card).getByText("Low")).toBeTruthy();
    expect(within(card).getByText(/Delta: previous 12.1/)).toBeTruthy();
    expect(within(card).getByText("12 to 15.5")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Version 2" }).getAttribute("href")).toBe(`${TEST_PATH}/report?version=2`);
    expect(api.to("GET", `${TEST_PATH}/report?version=1`)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Print report" }));
    await waitFor(() => expect(printed).toHaveLength(1));
    expect(printed[0]).toContain("Reference ranges are provisional, pending the pathologists' approval");
    expect(printed[0]).toContain("Dr Zp Pathologist");
  });
});

describe("Critical values", () => {
  const lists = (open, overdue, closed = []) => ({
    "POST /lab/critical/search": (call) => ({
      body: { entries: { open, overdue, closed }[call.body.status], overdueCount: overdue.length, nextCursor: null },
    }),
    // The medical superintendent also reads radiology's list (none here).
    "POST /radiology/critical/search": { body: { entries: [], overdueCount: 0, nextCursor: null } },
  });

  it("lists overdue first, in words with the age, and the technician records who was told (name, role, how, read-back)", async () => {
    const late = criticalEntry({ id: uuid("c8"), status: "overdue", ageMinutes: 45, parameter: "K", value: "6.8", testName: "Zq kidney function", flag: "CRITICAL_HIGH" });
    const fresh = criticalEntry();
    const api = mockApi({
      "GET /auth/me": me(TECHNICIAN),
      ...lists([fresh, late], [late]),
      [`POST /lab/critical/${CRITICAL_ID}/communication`]: { status: 201, body: { entry: criticalEntry({ status: "closed" }) } },
    });
    const { user } = renderApp({ path: "/lab/critical" });
    const list = await screen.findByRole("list", { name: "Critical values needing action" });
    const cards = within(list).getAllByRole("listitem");
    expect(cards).toHaveLength(2); // the overdue one once, though both lists hold it
    expect(within(cards[0]).getByText("Overdue")).toBeTruthy();
    expect(within(cards[0]).getByText("Open for 45 minutes")).toBeTruthy();
    expect(within(cards[1]).getByText("Open for 10 minutes")).toBeTruthy();
    expect(screen.getByText("1 overdue")).toBeTruthy();
    await user.click(within(cards[1]).getByRole("button", { name: /Record who was told/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record" }));
    expect(await within(dialog).findByText(/Enter the name of the person told/)).toBeTruthy();
    expect(api.to("POST", `/lab/critical/${CRITICAL_ID}/communication`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Name of the person told"), "Dr Zqone Kxw");
    await user.type(within(dialog).getByLabelText("Their role"), "Ordering doctor");
    await user.click(within(dialog).getByRole("combobox", { name: "How they were told" }));
    await user.click(await screen.findByRole("option", { name: "By phone" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "They read the value back to me" }));
    await user.click(within(dialog).getByRole("button", { name: "Record" }));
    await waitFor(() => expect(api.to("POST", `/lab/critical/${CRITICAL_ID}/communication`)).toHaveLength(1));
    const req = api.to("POST", `/lab/critical/${CRITICAL_ID}/communication`)[0];
    expect(req.body).toEqual({ toName: "Dr Zqone Kxw", toRole: "Ordering doctor", how: "PHONE", readBack: true });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("the medical superintendent sees the list but has no Record button", async () => {
    mockApi({ "GET /auth/me": me(SUPERINTENDENT), ...lists([criticalEntry({ status: "overdue", ageMinutes: 31 })], [criticalEntry({ status: "overdue", ageMinutes: 31 })]) });
    renderApp({ path: "/lab/critical" });
    expect(await screen.findByText("Overdue")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Record who was told/ })).toBeNull();
  });

  it("the menu shows the overdue count", async () => {
    mockApi({ "GET /auth/me": me(SUPERINTENDENT), ...lists([], [criticalEntry({ status: "overdue", ageMinutes: 31 }), criticalEntry({ id: uuid("c9"), status: "overdue", ageMinutes: 40 })]) });
    renderApp({ path: "/" });
    expect(await screen.findByRole("link", { name: "Critical values, 2 overdue" })).toBeTruthy();
  });

  it("Closed shows who was told", async () => {
    const closed = criticalEntry({
      status: "closed",
      closedAt: "2026-12-17T05:20:00.000Z",
      closedHow: "COMMUNICATION",
      recipient: { name: "Dr Zqone Kxw", role: "Ordering doctor", how: "PHONE", toldAt: "2026-12-17T05:18:00.000Z", readBack: true },
    });
    const { user } = (mockApi({ "GET /auth/me": me(TECHNICIAN), ...lists([], [], [closed]) }), renderApp({ path: "/lab/critical" }));
    await user.click(await screen.findByText("Closed"));
    expect(await screen.findByText(/Told .*Dr Zqone Kxw \(Ordering doctor\), by phone/)).toBeTruthy();
  });
});
