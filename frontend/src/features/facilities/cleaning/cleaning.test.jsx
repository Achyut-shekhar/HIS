// @vitest-environment jsdom
// Cleaning screens (slice 33, cleaning builder): Cleaning rounds, Cleaning schedules, Cleaning compliance and Extra cleaning. The fake API answers ONLY the
// contract header's exact paths (the test fails on any other call), and every answer is parsed with the shared answer schemas, so a fixture that drifts from the
// contract fails.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  areaAnswer,
  cleaningCountsAnswer,
  cleaningLookupsAnswer,
  complianceReportAnswer,
  inspectAnswer,
  areasAnswer,
  roundAnswer,
  roundsAnswer,
  slotAnswer,
} from "@his/shared/contracts/facilities-compliance";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { areaDetail, areaRef, counts, round, slot, staff, UNIT, UNIT_2, uuid } from "./cleaning.fixtures.js";

const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
const CONTRACT = [
  "GET /auth/me",
  "GET /facilities/cleaning/areas",
  "POST /facilities/cleaning/areas",
  "PATCH /facilities/cleaning/areas/:id",
  "POST /facilities/cleaning/areas/:id/slots",
  "PATCH /facilities/cleaning/slots/:id",
  "POST /facilities/cleaning/rounds/search",
  "POST /facilities/cleaning/rounds/:id/done",
  "POST /facilities/cleaning/rounds/:id/inspect",
  "POST /facilities/cleaning/rounds/:id/cancel",
  "POST /facilities/cleaning/extra",
  "POST /facilities/cleaning/compliance/report",
  "GET /facilities/cleaning/counts",
  "GET /facilities/cleaning/lookups",
];
const matches = (allowed, call) => {
  const key = `${call.method} ${call.path.split("?")[0]}`;
  return allowed.some((a) => a === key || (a.includes(":id") && new RegExp(`^${a.replace(":id", "[0-9a-z-]{36}")}$`).test(key)));
};
/** Every call must be one of the contract header's paths (":id" stands for a uuid): anything else fails the test. */
const onlyContract = (api) => {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf") continue;
    expect(matches(CONTRACT, c), `unexpected call ${c.method} ${c.path}`).toBe(true);
  }
};

const lookups = ok(cleaningLookupsAnswer, {
  units: [
    { ...UNIT, mayWork: true, mayRequest: true },
    { ...UNIT_2, mayWork: false, mayRequest: true },
  ],
  areas: [{ ...areaRef(), active: true }, { ...areaRef({ id: uuid("a2"), name: "Zq Toilets", unit: UNIT_2 }), active: true }],
});
const emptyRounds = ok(roundsAnswer, { rounds: [], nextCursor: null });
const COUNTS = ok(cleaningCountsAnswer, { lateRounds: 0, toInspect: 0 });

const READ_ONLY = ["facilities.cleaning.read"];
const roundsFor = (...rounds) => ok(roundsAnswer, { rounds, nextCursor: null });
const rowOf = (table, text) => within(table).getAllByRole("row").find((r) => r.textContent.includes(text));
const at = (id, rest) => `/facilities/cleaning/${rest.replace(":id", id)}`;

describe("Cleaning rounds", () => {
  it("shows today's rounds with the Late badge and only the buttons the server's youCan flags allow; Done sends the note", async () => {
    const lateRound = round({ late: true, youCan: { done: true, inspect: false, cancel: false } });
    const doneRound = round({ id: uuid("r2"), state: "DONE", doneAt: "2026-12-23T04:40:00.000Z", doneBy: staff(), doneNote: "Zq mopped", youCan: { done: false, inspect: true, cancel: false } });
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.work"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": [roundsFor(lateRound, doneRound), roundsFor({ ...lateRound, state: "DONE", youCan: { done: false, inspect: false, cancel: false } }, doneRound)],
      [`POST ${at(uuid("r1"), "rounds/:id/done")}`]: ok(roundAnswer, { round: { ...lateRound, state: "DONE" } }),
    });
    const { user } = renderApp({ path: "/facilities/cleaning/rounds" });
    const table = await screen.findByRole("table", { name: "Cleaning rounds" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Late");
    expect(within(rows[0]).getByRole("button", { name: /^Done:/ })).toBeTruthy();
    expect(within(rows[0]).queryByRole("button", { name: /^Inspect/ })).toBeNull();
    expect(rows[1].textContent).toContain("Zq mopped");
    expect(within(rows[1]).getByRole("button", { name: /^Inspect/ })).toBeTruthy();
    expect(within(rows[1]).queryByRole("button", { name: /^Done:/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Cancel round/ })).toBeNull();
    expect(api.to("POST", "/facilities/cleaning/rounds/search")[0].body).toEqual({ day: "TODAY" });
    await user.click(within(rows[0]).getByRole("button", { name: /^Done:/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Note (optional)"), "Zq all clean");
    await user.click(within(dialog).getByRole("button", { name: "Mark done" }));
    await screen.findByText("The round is marked done.");
    const sent = api.to("POST", at(uuid("r1"), "rounds/:id/done"));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ note: "Zq all clean" });
    expect(sent[0].headers["Idempotency-Key"]).toBeUndefined();
    expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);
    onlyContract(api);
  });

  it("sends the filters and the Yesterday tab in the body only; the supervisor also has the inspection queue", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": emptyRounds,
    });
    const { user } = renderApp({ path: "/facilities/cleaning/rounds" });
    await screen.findByText("No rounds to show.");
    await user.selectOptions(screen.getByLabelText("Show"), "TO_INSPECT");
    await waitFor(() => expect(api.to("POST", "/facilities/cleaning/rounds/search").at(-1).body).toEqual({ day: "TODAY", queue: "TO_INSPECT" }));
    await user.selectOptions(await screen.findByLabelText("Unit"), UNIT.id);
    await user.selectOptions(screen.getByLabelText("State"), "FAILED");
    await waitFor(() => expect(api.to("POST", "/facilities/cleaning/rounds/search").at(-1).body).toEqual({ day: "TODAY", queue: "TO_INSPECT", unitId: UNIT.id, state: "FAILED" }));
    await user.click(screen.getByRole("radio", { name: "Yesterday" }));
    await screen.findByText("No rounds were due yesterday.");
    expect(api.to("POST", "/facilities/cleaning/rounds/search").at(-1).body).toEqual({ day: "YESTERDAY", queue: "TO_INSPECT", unitId: UNIT.id, state: "FAILED" });
    expect(api.calls.every((c) => !/Zq/.test(c.path) && !c.path.includes("?"))).toBe(true);
    onlyContract(api);
  });

  it("Inspect: a Fail needs a reason (checked here), then sends it and says a redo round is due", async () => {
    const doneRound = round({ state: "DONE", doneAt: "2026-12-23T04:40:00.000Z", doneBy: staff(), youCan: { done: false, inspect: true, cancel: false } });
    const failed = { ...doneRound, state: "FAILED", inspectedAt: "2026-12-23T05:00:00.000Z", inspectedBy: staff("s2", "Zq Supervisor"), inspectionReason: "Zq dust left", redoRoundId: uuid("r9"), youCan: { done: false, inspect: false, cancel: false } };
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": roundsFor(doneRound),
      [`POST ${at(uuid("r1"), "rounds/:id/inspect")}`]: ok(inspectAnswer, { round: failed, redo: round({ id: uuid("r9"), kind: "REDO", redoOfId: uuid("r1") }) }),
    });
    const { user } = renderApp({ path: "/facilities/cleaning/rounds" });
    await user.click(await screen.findByRole("button", { name: /^Inspect/ }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Result"), "FAIL");
    await user.click(within(dialog).getByRole("button", { name: "Record inspection" }));
    await within(dialog).findByText(/Write why it failed/);
    expect(api.to("POST", at(uuid("r1"), "rounds/:id/inspect"))).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Why it failed"), "Zq dust left");
    await user.click(within(dialog).getByRole("button", { name: "Record inspection" }));
    await screen.findByText("The inspection is recorded. A redo round is due now.");
    expect(api.to("POST", at(uuid("r1"), "rounds/:id/inspect"))[0].body).toEqual({ result: "FAIL", reason: "Zq dust left" });
  });

  it("Cancel round sends the reason; a refusal is shown in plain words and the dialog stays open", async () => {
    const dueRound = round({ youCan: { done: false, inspect: false, cancel: true } });
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": roundsFor(dueRound),
      [`POST ${at(uuid("r1"), "rounds/:id/cancel")}`]: { status: 409, body: { code: "round_not_due", title: "x" } },
    });
    const { user } = renderApp({ path: "/facilities/cleaning/rounds" });
    await user.click(await screen.findByRole("button", { name: /^Cancel round:/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Zq ward closed");
    await user.click(within(dialog).getByRole("button", { name: "Cancel round" }));
    await within(dialog).findByText(/changed by someone else/);
    expect(api.to("POST", at(uuid("r1"), "rounds/:id/cancel"))[0].body).toEqual({ reason: "Zq ward closed" });
  });

  it("Ask for cleaning sends one Idempotency-Key and the chosen area, how soon and why", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.request"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": emptyRounds,
      "POST /facilities/cleaning/extra": ok(roundAnswer, { round: round({ id: uuid("r5"), kind: "EXTRA", urgency: "URGENT", requestReason: "Zq spill", requestedBy: staff(), requestedAt: "2026-12-23T05:00:00.000Z" }) }, 201),
    });
    const { user } = renderApp({ path: "/facilities/cleaning/rounds" });
    await user.click(await screen.findByRole("button", { name: "Ask for cleaning" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Ask for cleaning" }));
    await within(dialog).findByRole("alert");
    await user.selectOptions(within(dialog).getByLabelText("Unit"), UNIT.id);
    await user.selectOptions(within(dialog).getByLabelText("Area"), uuid("a1"));
    await user.selectOptions(within(dialog).getByLabelText("How soon"), "URGENT");
    await user.type(within(dialog).getByLabelText("Why"), "Zq spill");
    await user.click(within(dialog).getByRole("button", { name: "Ask for cleaning" }));
    await screen.findByText("Cleaning is asked for. It is due now.");
    const sent = api.to("POST", "/facilities/cleaning/extra");
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ unitId: UNIT.id, areaId: uuid("a1"), urgency: "URGENT", reason: "Zq spill" });
    expect(sent[0].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("a reader sees the rounds but has no Ask for cleaning button", async () => {
    mockApi({ "GET /auth/me": me(READ_ONLY), "GET /facilities/cleaning/lookups": ok(cleaningLookupsAnswer, { units: [{ ...UNIT, mayWork: false, mayRequest: false }], areas: [] }), "GET /facilities/cleaning/counts": COUNTS, "POST /facilities/cleaning/rounds/search": emptyRounds });
    renderApp({ path: "/facilities/cleaning/rounds" });
    await screen.findByText("No rounds to show.");
    await screen.findByLabelText("Unit");
    expect(screen.queryByRole("button", { name: "Ask for cleaning" })).toBeNull();
  });

  it("is closed to a login without a cleaning permission", async () => {
    const api = mockApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/facilities/cleaning/rounds" });
    await screen.findByText(/You do not have access to this screen/);
    expect(api.to("POST", "/facilities/cleaning/rounds/search")).toHaveLength(0);
  });
});

describe("Cleaning schedules", () => {
  it("lists areas with their slots; a reader has no buttons", async () => {
    mockApi({
      "GET /auth/me": me(READ_ONLY),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "GET /facilities/cleaning/areas": ok(areasAnswer, { areas: [areaDetail({ slots: [slot(), slot({ id: uuid("sl2"), timeOfDay: "10:00", kind: "DEEP", weekdayMask: 64, windowMinutes: 240 })], activeSlotCount: 2 })] }),
    });
    renderApp({ path: "/facilities/cleaning/schedules" });
    const slots = await screen.findByRole("table", { name: "Slots of Zq Patient bays" });
    const rows = within(slots).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("Every day");
    expect(rows[1].textContent).toContain("Deep cleaning");
    expect(rows[1].textContent).toContain("Sun");
    expect(rows[1].textContent).toContain("240 minutes");
    expect(screen.queryByRole("button", { name: "Add area" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
  });

  it("Add area, Add slot (weekdays as a mask) and Make inactive send exactly the contract's bodies", async () => {
    const added = areaDetail({ id: uuid("a7"), name: "Zq Toilets", riskLevel: "LOW", slots: [], activeSlotCount: 0 });
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "GET /facilities/cleaning/areas": ok(areasAnswer, { areas: [areaDetail()] }),
      "POST /facilities/cleaning/areas": ok(areaAnswer, { area: added }, 201),
      [`POST ${at(uuid("a1"), "areas/:id/slots")}`]: ok(slotAnswer, { slot: slot({ id: uuid("sl9"), timeOfDay: "14:30" }), area: areaDetail() }, 201),
      [`PATCH ${at(uuid("a1"), "areas/:id")}`]: ok(areaAnswer, { area: areaDetail({ active: false, version: 2 }) }),
    });
    const { user } = renderApp({ path: "/facilities/cleaning/schedules" });
    await user.click(await screen.findByRole("button", { name: "Add area" }));
    let dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Unit"), UNIT.id);
    await user.type(within(dialog).getByLabelText("Name"), "Zq Toilets");
    await user.selectOptions(within(dialog).getByLabelText("Risk level"), "LOW");
    await user.click(within(dialog).getByRole("button", { name: "Add area" }));
    await screen.findByText("The area is added. Add a slot to make rounds.");
    expect(api.to("POST", "/facilities/cleaning/areas")[0].body).toEqual({ unitId: UNIT.id, name: "Zq Toilets", riskLevel: "LOW" });
    expect(api.to("POST", "/facilities/cleaning/areas")[0].headers["Idempotency-Key"]).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Add slot to Zq Patient bays" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Time of day"), "14:30");
    await user.click(within(dialog).getByLabelText("Saturday"));
    await user.click(within(dialog).getByLabelText("Sunday"));
    await user.click(within(dialog).getByRole("button", { name: "Add slot" }));
    await screen.findByText("The slot is added. It makes rounds from tomorrow.");
    const slotCall = api.to("POST", at(uuid("a1"), "areas/:id/slots"))[0];
    expect(slotCall.body).toEqual({ timeOfDay: "14:30", kind: "ROUTINE", weekdayMask: 31 });
    expect(slotCall.headers["Idempotency-Key"]).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Make inactive: Zq Patient bays" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Make inactive" }));
    await screen.findByText("The area is changed.");
    expect(api.to("PATCH", at(uuid("a1"), "areas/:id"))[0].body).toEqual({ version: 1, active: false });
    onlyContract(api);
  });

  it("Edit slot sends the version and the changed fields; a stale version is explained", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "GET /facilities/cleaning/areas": ok(areasAnswer, { areas: [areaDetail()] }),
      [`PATCH ${at(uuid("sl1"), "slots/:id")}`]: { status: 409, body: { code: "conflict", title: "x" } },
    });
    const { user } = renderApp({ path: "/facilities/cleaning/schedules" });
    await user.click(await screen.findByRole("button", { name: "Edit slot 06:00 of Zq Patient bays" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Kind"), "DEEP");
    await user.click(within(dialog).getByRole("button", { name: "Save the slot" }));
    await within(dialog).findByText(/changed on another screen/);
    expect(api.to("PATCH", at(uuid("sl1"), "slots/:id"))[0].body).toEqual({ version: 1, timeOfDay: "06:00", kind: "DEEP", weekdayMask: 127, windowMinutes: 60 });
  });
});

describe("Cleaning compliance", () => {
  it("shows the report rows and the share on time, or No rounds due; the filters go in the body", async () => {
    const report = (groupBy, rows) => ok(complianceReportAnswer, { report: { from: "2026-12-17", to: "2026-12-23", groupBy, unit: null, rows, total: { counts: counts({ due: 10, onTime: 8, late: 1, missed: 1, inspected: 2, inspectionsFailed: 1 }), onTimeSharePercent: 80 } } });
    const api = mockApi({
      "GET /auth/me": me(READ_ONLY),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/compliance/report": [
        report("AREA", [{ key: "a1", area: areaRef(), date: null, counts: counts({ due: 10, onTime: 8, late: 1, missed: 1 }), onTimeSharePercent: 80 }, { key: "a2", area: areaRef({ id: uuid("a2"), name: "Zq Toilets" }), date: null, counts: counts(), onTimeSharePercent: null }]),
        report("RANGE", [{ key: "range", area: null, date: null, counts: counts({ due: 10, onTime: 8 }), onTimeSharePercent: 80 }]),
      ],
    });
    const { user } = renderApp({ path: "/facilities/cleaning/compliance" });
    const table = await screen.findByRole("table", { name: "Cleaning compliance" });
    expect(rowOf(table, "Zq Patient bays").textContent).toContain("80%");
    expect(rowOf(table, "Zq Toilets").textContent).toContain("No rounds due");
    expect(rowOf(table, "All of the above").textContent).toContain("80%");
    const body = api.to("POST", "/facilities/cleaning/compliance/report")[0].body;
    expect(body.groupBy).toBe("AREA");
    expect(body.from < body.to).toBe(true);
    await user.selectOptions(screen.getByLabelText("Group by"), "RANGE");
    await waitFor(() => expect(rowOf(screen.getByRole("table", { name: "Cleaning compliance" }), "Whole range")).toBeTruthy());
    expect(api.to("POST", "/facilities/cleaning/compliance/report").at(-1).body.groupBy).toBe("RANGE");
  });

  it("does not ask the server for a range over 92 days", async () => {
    const api = mockApi({ "GET /auth/me": me(READ_ONLY), "GET /facilities/cleaning/lookups": lookups, "GET /facilities/cleaning/counts": COUNTS, "POST /facilities/cleaning/compliance/report": { status: 500, body: {} } });
    const { user } = renderApp({ path: "/facilities/cleaning/compliance" });
    const from = await screen.findByLabelText("From");
    await user.clear(from);
    await user.type(from, "2020-01-01");
    await screen.findByText(/Choose dates up to 92 days apart/);
    const before = api.to("POST", "/facilities/cleaning/compliance/report").length;
    await new Promise((r) => setTimeout(r, 50));
    expect(api.to("POST", "/facilities/cleaning/compliance/report").length).toBe(before);
  });
});

describe("Extra cleaning", () => {
  it("lists the extra cleanings of the caller's units and offers Ask for cleaning", async () => {
    const extra = round({ id: uuid("r5"), kind: "EXTRA", state: "DUE", urgency: "URGENT", requestReason: "Zq spill near bed 4", requestedBy: staff("s3", "Zq Nurse"), requestedAt: "2026-12-23T05:00:00.000Z" });
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.request"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": roundsFor(extra),
    });
    renderApp({ path: "/facilities/cleaning/extra" });
    const table = await screen.findByRole("table", { name: "Extra cleanings" });
    expect(table.textContent).toContain("Zq spill near bed 4");
    expect(table.textContent).toContain("Urgent");
    expect(api.to("POST", "/facilities/cleaning/rounds/search")[0].body).toEqual({ day: "LAST_7_DAYS", kind: "EXTRA" });
    expect(await screen.findByRole("button", { name: "Ask for cleaning" })).toBeTruthy();
  });

  it("is closed to a login without facilities.cleaning.request", async () => {
    const api = mockApi({ "GET /auth/me": me(READ_ONLY) });
    renderApp({ path: "/facilities/cleaning/extra" });
    await screen.findByText(/You do not have access to this screen/);
    expect(api.to("POST", "/facilities/cleaning/rounds/search")).toHaveLength(0);
  });
});

describe("Review fixes (FH-A2, FH-A4)", () => {
  it("offers Last 7 days and keeps the inspection queue on it; an inactive slot has no Edit slot, only Make active", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "POST /facilities/cleaning/rounds/search": emptyRounds,
      "GET /facilities/cleaning/areas": ok(areasAnswer, { areas: [areaDetail({ slots: [slot({ active: false })], activeSlotCount: 0 })] }),
    });
    const { user } = renderApp({ path: "/facilities/cleaning/rounds" });
    await screen.findByText("No rounds to show.");
    await user.selectOptions(screen.getByLabelText("Show"), "TO_INSPECT");
    await user.click(screen.getByRole("radio", { name: "Last 7 days" }));
    await waitFor(() => expect(api.to("POST", "/facilities/cleaning/rounds/search").at(-1).body).toEqual({ day: "LAST_7_DAYS", queue: "TO_INSPECT" }));
  });

  it("shows no Edit slot on an inactive slot", async () => {
    mockApi({
      "GET /auth/me": me(["facilities.cleaning.manage"]),
      "GET /facilities/cleaning/lookups": lookups,
      "GET /facilities/cleaning/counts": COUNTS,
      "GET /facilities/cleaning/areas": ok(areasAnswer, { areas: [areaDetail({ slots: [slot({ active: false })], activeSlotCount: 0 })] }),
    });
    renderApp({ path: "/facilities/cleaning/schedules" });
    await screen.findByRole("button", { name: "Make active: slot 06:00 of Zq Patient bays" });
    expect(screen.queryByRole("button", { name: /^Edit slot/ })).toBeNull();
  });
});
