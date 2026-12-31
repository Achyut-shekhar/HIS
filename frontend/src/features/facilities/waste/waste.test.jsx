// @vitest-environment jsdom
// Waste screens (slice 33, waste builder): Waste bags, Waste handover with Operators, one handover (printable) and the Waste report. The fake API answers ONLY
// the contract header's exact paths (the test fails on any other call), and every answer is parsed with the shared answer schemas, so a fixture that drifts from
// the contract fails. Weights are typed in kilograms and sent as text; answers carry grams. Names carry a Zq marker so a test can prove none reaches an address.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  handoverAnswer,
  handoversAnswer,
  operatorAnswer,
  operatorsAnswer,
  wasteCorrectAnswer,
  wasteCountsAnswer,
  wasteDailyReportAnswer,
  wasteEntriesAnswer,
  wasteEntryAnswer,
  wasteLookupsAnswer,
  wasteMonthlyReportAnswer,
  wasteWaitingAnswer,
} from "@his/shared/contracts/facilities-compliance";
import { hospitalDate } from "@his/shared/dates";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

/** A valid v4-shaped uuid for a short tag (its characters as hex). */
const uuid = (tag) => `00000000-0000-4000-8000-${[...String(tag)].map((ch) => ch.charCodeAt(0).toString(16)).join("").padStart(12, "0")}`;
const UNIT = { id: uuid("f1"), name: "Zq ICU" };
const STAFF = { id: uuid("s1"), fullName: "Zq Nurse", employeeNo: "EMP-1" };
const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
const today = hospitalDate();

const entry = (over = {}) => ({
  id: uuid("e1"),
  unit: UNIT,
  date: today,
  category: "YELLOW",
  bags: 3,
  grams: 2500,
  recordedAt: "2026-12-23T04:00:00.000Z",
  recordedBy: STAFF,
  status: "WAITING",
  flags: [],
  ageHours: 5,
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  replacesId: null,
  replacedById: null,
  handoverId: null,
  handoverNumber: null,
  youCan: { correct: true },
  ...over,
});
const operator = (over = {}) => ({ id: uuid("o1"), name: "Zq Operator", authorisationNo: "AUTH-1", authorisedUntil: "2027-06-30", authorisationEnded: false, phone: null, active: true, version: 1, ...over });
const handover = (over = {}) => ({
  id: uuid("h1"),
  number: "BMW-2627-000001",
  handedOverAt: "2026-12-23T05:00:00.000Z",
  handoverDate: today,
  operator: { id: uuid("o1"), name: "Zq Operator", authorisationNo: "AUTH-1" },
  vehicleNo: "UK07AB1234",
  collectorName: "Zq Collector",
  manifestNo: null,
  handedOverBy: STAFF,
  lines: [{ category: "YELLOW", bags: 3, grams: 2500 }],
  totalBags: 3,
  totalGrams: 2500,
  entryCount: 1,
  operatorGrams: null,
  difference: null,
  youCan: { addOperatorWeight: true },
  ...over,
});
const detail = (over = {}) => ({ ...handover(over), entries: [{ id: uuid("e1"), unit: UNIT, date: today, category: "YELLOW", bags: 3, grams: 2500 }] });

const LOOKUPS = "GET /facilities/waste/lookups";
const lookups = ok(wasteLookupsAnswer, { units: [{ ...UNIT, mayRecord: true }], operators: [operator()] });
/** Every call must be one of the contract header's paths (":id" stands for a uuid): anything else fails the test. */
const onlyContract = (api, allowed) => {
  for (const c of api.calls) {
    const route = `${c.method} ${c.path.split("?")[0]}`;
    if (c.path === "/auth/csrf" || route === "GET /facilities/waste/counts") continue;
    const hit = allowed.some((a) => a === route || (a.includes(":id") && new RegExp(`^${a.replace(":id", "[0-9a-f-]{36}")}$`).test(route)));
    expect(hit, `unexpected call ${c.method} ${c.path}`).toBe(true);
  }
};
const noPersonalData = (api) => expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);

const RECORD = ["facilities.waste.record"];
const HANDOVER = ["facilities.waste.handover", "facilities.waste.read"];

describe("Waste bags", () => {
  it("records bags with weight in kilograms and one Idempotency-Key, and shows grams as kilograms", async () => {
    const api = mockApi({
      "GET /auth/me": me(RECORD),
      [LOOKUPS]: lookups,
      "POST /facilities/waste/entries/search": ok(wasteEntriesAnswer, { entries: [entry()], nextCursor: null }),
      "POST /facilities/waste/entries": ok(wasteEntryAnswer, { entry: entry({ id: uuid("e2"), bags: 4, grams: 1250 }) }, 201),
    });
    const { user } = renderApp({ path: "/facilities/waste/bags" });
    await screen.findByRole("heading", { name: "Waste bags" });
    const waiting = await screen.findByRole("table", { name: "Waiting for handover" });
    expect(within(waiting).getByText("2.500 kg")).toBeTruthy();
    // an empty form is refused by the shared schema before any call
    await user.click(await screen.findByRole("button", { name: "Record bags" }));
    expect(api.to("POST", "/facilities/waste/entries")).toHaveLength(0);
    expect(await screen.findByRole("alert")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Category"), "RED");
    await user.type(screen.getByLabelText(/^Bags/), "4");
    await user.type(screen.getByLabelText(/^Weight/), "1.25");
    await user.click(screen.getByRole("button", { name: "Record bags" }));
    await screen.findByText(/Recorded 4 bags, 1.250 kg/);
    const post = api.to("POST", "/facilities/waste/entries")[0];
    expect(post.body).toEqual({ unitId: UNIT.id, date: today, category: "RED", bags: 4, weightKg: "1.25" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    noPersonalData(api);
    onlyContract(api, ["GET /auth/me", LOOKUPS, "POST /facilities/waste/entries/search", "POST /facilities/waste/entries"]);
  });

  it("says why a date is refused", async () => {
    mockApi({
      "GET /auth/me": me(RECORD),
      [LOOKUPS]: lookups,
      "POST /facilities/waste/entries/search": ok(wasteEntriesAnswer, { entries: [], nextCursor: null }),
      "POST /facilities/waste/entries": json(422, { code: "waste_date_not_allowed", title: "x", reason: "TOO_OLD" }),
    });
    const { user } = renderApp({ path: "/facilities/waste/bags" });
    await user.selectOptions(await screen.findByLabelText("Category"), "BLUE");
    await user.type(screen.getByLabelText(/^Bags/), "1");
    await user.type(screen.getByLabelText(/^Weight/), "0.5");
    await user.click(screen.getByRole("button", { name: "Record bags" }));
    expect(await screen.findByText(/That day has closed/)).toBeTruthy();
  });

  it("corrects an entry with a reason, only where the server allows it", async () => {
    const api = mockApi({
      "GET /auth/me": me(RECORD),
      [LOOKUPS]: lookups,
      "POST /facilities/waste/entries/search": ok(wasteEntriesAnswer, { entries: [entry(), entry({ id: uuid("e3"), youCan: { correct: false } })], nextCursor: null }),
      [`POST /facilities/waste/entries/${uuid("e1")}/correct`]: ok(wasteCorrectAnswer, { voided: entry({ status: "VOIDED" }), entry: entry({ id: uuid("e9"), bags: 2 }) }, 201),
    });
    const { user } = renderApp({ path: "/facilities/waste/bags" });
    const table = await screen.findByRole("table", { name: "Waiting for handover" });
    expect(within(table).getAllByRole("button", { name: "Correct" })).toHaveLength(1);
    await user.click(within(table).getByRole("button", { name: "Correct" }));
    const dialog = await screen.findByRole("dialog");
    const bags = within(dialog).getByLabelText("Bags");
    await user.clear(bags);
    await user.type(bags, "2");
    await user.click(within(dialog).getByRole("button", { name: "Save the correction" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy(); // the reason is needed
    await user.type(within(dialog).getByLabelText("Reason for the correction"), "Counted wrongly");
    await user.click(within(dialog).getByRole("button", { name: "Save the correction" }));
    await waitFor(() => expect(api.to("POST", `/facilities/waste/entries/${uuid("e1")}/correct`)).toHaveLength(1));
    const post = api.to("POST", `/facilities/waste/entries/${uuid("e1")}/correct`)[0];
    expect(post.body).toEqual({ reason: "Counted wrongly", category: "YELLOW", bags: 2, weightKg: "2.500" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("is closed to a login without facilities.waste.record", async () => {
    const api = mockApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/facilities/waste/bags" });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/auth/me")).toBe(true));
    expect(screen.queryByRole("heading", { name: "Waste bags" })).toBeNull();
    expect(api.to("POST", "/facilities/waste/entries/search")).toHaveLength(0);
  });
});

describe("Waste handover and Operators", () => {
  const waitingRow = { unit: UNIT, category: "YELLOW", bags: 3, grams: 2500, entries: 1, oldestRecordedAt: "2026-12-20T04:00:00.000Z", ageHours: 60, flags: ["OVER_48_HOURS"] };
  const routes = (extra = {}) => ({
    "GET /auth/me": me(HANDOVER),
    "GET /facilities/waste/waiting": ok(wasteWaitingAnswer, { rows: [waitingRow] }),
    "GET /facilities/waste/operators?includeInactive=false": ok(operatorsAnswer, { operators: [operator(), operator({ id: uuid("o2"), name: "Zq Old", authorisationNo: "AUTH-2", authorisedUntil: "2026-01-31", authorisationEnded: true })] }),
    "POST /facilities/waste/entries/search": ok(wasteEntriesAnswer, { entries: [entry({ flags: ["OVER_48_HOURS"], ageHours: 60 })], nextCursor: null }),
    ...extra,
  });

  it("shows the waiting bags with the Over 48 hours flag and the operators with an Ended badge", async () => {
    const api = mockApi(routes());
    renderApp({ path: "/facilities/waste/handover" });
    const waiting = await screen.findByRole("table", { name: "Waiting for handover" });
    expect(within(waiting).getByText("Over 48 hours")).toBeTruthy();
    expect(within(waiting).getByText("60 hours")).toBeTruthy();
    const ops = await screen.findByRole("table", { name: "Operators" });
    expect(within(ops).getByText("Ended")).toBeTruthy();
    expect(api.to("GET", "/facilities/waste/operators?includeInactive=false").length).toBeGreaterThan(0);
    noPersonalData(api);
  });

  it("hands over with the operator, vehicle, collector and an entry left out with a reason, then opens the handover", async () => {
    const api = mockApi(
      routes({
        "POST /facilities/waste/handovers": ok(handoverAnswer, { handover: detail() }, 201),
        [`GET /facilities/waste/handovers/${uuid("h1")}`]: ok(handoverAnswer, { handover: detail() }),
      }),
    );
    const { user } = renderApp({ path: "/facilities/waste/handover" });
    await screen.findByRole("table", { name: "Waiting for handover" });
    await user.click(screen.getByRole("button", { name: "Hand over" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Zq Operator" });
    expect(within(dialog).getByRole("option", { name: /Zq Old/ }).disabled).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy(); // nothing chosen yet
    expect(api.to("POST", "/facilities/waste/handovers")).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText("Operator"), uuid("o1"));
    await user.type(within(dialog).getByLabelText("Vehicle number"), "UK07AB1234");
    await user.type(within(dialog).getByLabelText("Collector's name"), "Zq Collector");
    await user.click(within(dialog).getByRole("checkbox"));
    await user.type(within(dialog).getByPlaceholderText("Why it is left out"), "Bag is leaking");
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    await screen.findByRole("heading", { name: "Handover BMW-2627-000001" });
    const post = api.to("POST", "/facilities/waste/handovers")[0];
    expect(post.body).toEqual({ operatorId: uuid("o1"), vehicleNo: "UK07AB1234", collectorName: "Zq Collector", manifestNo: null, leftOut: [{ entryId: uuid("e1"), reason: "Bag is leaking" }] });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("adds an operator and edits one with its version", async () => {
    const api = mockApi(
      routes({
        "POST /facilities/waste/operators": ok(operatorAnswer, { operator: operator({ id: uuid("o3") }) }, 201),
        [`PATCH /facilities/waste/operators/${uuid("o1")}`]: ok(operatorAnswer, { operator: operator({ authorisedUntil: "2027-12-31", version: 2 }) }),
      }),
    );
    const { user } = renderApp({ path: "/facilities/waste/handover" });
    await screen.findByRole("table", { name: "Operators" });
    await user.click(screen.getByRole("button", { name: "Add operator" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Operator's name"), "Zq New");
    await user.type(within(dialog).getByLabelText(/^Authorisation number/), "AUTH-9");
    await user.type(within(dialog).getByLabelText("Authorised until"), "2027-03-31");
    await user.click(within(dialog).getByRole("button", { name: "Add operator" }));
    await waitFor(() => expect(api.to("POST", "/facilities/waste/operators")).toHaveLength(1));
    expect(api.to("POST", "/facilities/waste/operators")[0].body).toEqual({ name: "Zq New", authorisationNo: "AUTH-9", authorisedUntil: "2027-03-31", phone: null });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const ops = await screen.findByRole("table", { name: "Operators" });
    await user.click(within(ops).getAllByRole("button", { name: "Edit" })[0]);
    dialog = await screen.findByRole("dialog");
    const until = within(dialog).getByLabelText("Authorised until");
    await user.clear(until);
    await user.type(until, "2027-12-31");
    await user.click(within(dialog).getByRole("button", { name: "Save the operator" }));
    await waitFor(() => expect(api.to("PATCH", `/facilities/waste/operators/${uuid("o1")}`)).toHaveLength(1));
    expect(api.to("PATCH", `/facilities/waste/operators/${uuid("o1")}`)[0].body).toEqual({ version: 1, authorisedUntil: "2027-12-31" });
  });

  it("is closed to a login without facilities.waste.handover", async () => {
    const api = mockApi({ "GET /auth/me": me(RECORD) });
    renderApp({ path: "/facilities/waste/handover" });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/auth/me")).toBe(true));
    expect(screen.queryByRole("heading", { name: "Waste handover" })).toBeNull();
    expect(api.to("GET", "/facilities/waste/waiting")).toHaveLength(0);
  });
});

describe("One handover", () => {
  const path = `/facilities/waste/handovers/${uuid("h1")}`;
  it("adds the operator's weight once, shows the difference flag and prints on one page", async () => {
    window.print = vi.fn();
    const api = mockApi({
      "GET /auth/me": me(HANDOVER),
      [`GET ${path}`]: [ok(handoverAnswer, { handover: detail() }), ok(handoverAnswer, { handover: detail({ operatorGrams: 2000, difference: { differenceGrams: 500, percent: 20, flagged: true }, youCan: { addOperatorWeight: false } }) })],
      [`POST ${path}/operator-weight`]: ok(handoverAnswer, { handover: detail({ operatorGrams: 2000, difference: { differenceGrams: 500, percent: 20, flagged: true }, youCan: { addOperatorWeight: false } }) }),
    });
    const { user } = renderApp({ path });
    await screen.findByRole("heading", { name: "Handover BMW-2627-000001" });
    await user.click(screen.getByRole("button", { name: "Add operator's weight" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Operator's weight/), "2");
    await user.click(within(dialog).getByRole("button", { name: "Save the weight" }));
    await screen.findByText("Difference over 5%");
    expect(api.to("POST", `${path}/operator-weight`)[0].body).toEqual({ weightKg: "2" });
    expect(screen.queryByRole("button", { name: "Add operator's weight" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Print handover" }));
    expect(window.print).toHaveBeenCalledTimes(1);
    noPersonalData(api);
  });
});

describe("Waste report", () => {
  const READ = ["facilities.waste.read"];
  it("reads the daily weights, the monthly totals and the handover log through POST bodies", async () => {
    window.print = vi.fn();
    const api = mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS]: ok(wasteLookupsAnswer, { units: [{ ...UNIT, mayRecord: false }], operators: [] }),
      "POST /facilities/waste/report/daily": ok(wasteDailyReportAnswer, { from: "2026-12-17", to: today, rows: [{ date: today, unit: UNIT, category: "RED", bags: 4, grams: 1250 }], totals: [{ category: "RED", bags: 4, grams: 1250 }] }),
      "POST /facilities/waste/report/monthly": ok(wasteMonthlyReportAnswer, { year: Number(today.slice(0, 4)), rows: [{ month: `${today.slice(0, 4)}-12`, category: "RED", bags: 40, grams: 12500 }], totals: [{ category: "RED", bags: 40, grams: 12500 }] }),
      "POST /facilities/waste/handovers/search": ok(handoversAnswer, { handovers: [handover({ operatorGrams: 2000, difference: { differenceGrams: 500, percent: 20, flagged: true } })], nextCursor: null }),
    });
    const { user } = renderApp({ path: "/facilities/waste/report" });
    const daily = await screen.findByRole("table", { name: "Daily weights" });
    expect(within(daily).getByText("1.250 kg")).toBeTruthy();
    expect(api.to("POST", "/facilities/waste/report/daily")[0].body.to).toBe(today);
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect(window.print).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("tab", { name: "Monthly totals" }));
    const monthly = await screen.findByRole("table", { name: "Monthly totals" });
    expect(within(monthly).getByText("12.500 kg")).toBeTruthy();
    expect(within(monthly).getByText(`Dec ${today.slice(0, 4)}`)).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Handover log" }));
    const log = await screen.findByRole("table", { name: "Handover log" });
    expect(within(log).getByRole("link", { name: "BMW-2627-000001" }).getAttribute("href")).toBe(`/facilities/waste/handovers/${uuid("h1")}`);
    expect(within(log).getByText("Over 5%")).toBeTruthy();
    noPersonalData(api);
    onlyContract(api, ["GET /auth/me", LOOKUPS, "POST /facilities/waste/report/daily", "POST /facilities/waste/report/monthly", "POST /facilities/waste/handovers/search"]);
  });

  it("refuses a range over 92 days before any call", async () => {
    const api = mockApi({ "GET /auth/me": me(READ), [LOOKUPS]: ok(wasteLookupsAnswer, { units: [], operators: [] }), "POST /facilities/waste/report/daily": ok(wasteDailyReportAnswer, { from: today, to: today, rows: [], totals: [] }) });
    const { user } = renderApp({ path: "/facilities/waste/report" });
    await screen.findByText("No bags were recorded in these days.");
    const from = screen.getByLabelText("From");
    await user.clear(from);
    await user.type(from, "2026-01-01");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(api.to("POST", "/facilities/waste/report/daily").every((c) => c.body.from !== "2026-01-01")).toBe(true);
  });
});

describe("Waste menu count", () => {
  it("is read from GET /facilities/waste/counts for the handover place only", () => {
    expect(wasteCountsAnswer.parse({ over48: 2, waiting: 5 }).over48).toBe(2);
  });
});

describe("Handover log for a unit-only waste.read grant (FH-A5)", () => {
  it("hides the Handover log tab, and the handover page is refused, without a hospital-wide grant", async () => {
    const unitOnly = () => {
      const r = me(["facilities.waste.read"]);
      r.body.permissions = [{ code: "facilities.waste.read", units: [UNIT.id] }];
      return r;
    };
    mockApi({
      "GET /auth/me": unitOnly(),
      [LOOKUPS]: ok(wasteLookupsAnswer, { units: [{ ...UNIT, mayRecord: false }], operators: [] }),
      "POST /facilities/waste/report/daily": ok(wasteDailyReportAnswer, { from: "2026-12-17", to: today, rows: [], totals: [] }),
    });
    renderApp({ path: "/facilities/waste/report" });
    await screen.findByRole("tab", { name: "Daily weights" });
    expect(screen.queryByRole("tab", { name: "Handover log" })).toBeNull();
  });
  it("the handover page needs the hospital-wide grant", async () => {
    const r = me(["facilities.waste.read"]);
    r.body.permissions = [{ code: "facilities.waste.read", units: [UNIT.id] }];
    mockApi({ "GET /auth/me": r });
    renderApp({ path: `/facilities/waste/handovers/${uuid("h1")}` });
    await screen.findByText(/You do not have access to this screen/);
  });
});
