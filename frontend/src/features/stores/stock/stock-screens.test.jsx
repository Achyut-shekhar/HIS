// @vitest-environment jsdom
// The stock screens of the Stores feature (slice 29): raise an indent (usual use shown BEFORE saving), cancel, acknowledge with a shortfall reason, issue
// (batches the server will take, closing a line), receive a transfer (shortfall needs a reason), a blind count (never the system quantity) with the
// reasons the server asks for, and the adjustments. The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/stores.js
// (any other call fails the test); every answer is parsed with the shared response schemas and every request body with the shared request schemas.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  acknowledgeIssueRequest,
  adjustmentsAnswer,
  cancelIndentRequest,
  countsAnswer,
  indentUnitsAnswer,
  issueRequest,
  noteUnrecordedBatchRequest,
  raiseIndentRequest,
  receiveTransferRequest,
  recordCountRequest,
  startCountRequest,
  storeItemsAnswer,
  storesAnswer,
  submitCountRequest,
  transfersAnswer,
  usualUseAnswer,
  usualUseRequest,
} from "@his/shared/contracts/stores";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import {
  adjustmentOf,
  adjustmentRow,
  AT,
  countOf,
  countRow,
  indentOf,
  indentRow,
  inHeader,
  issueOf,
  issueRow,
  ITEM_A,
  ITEM_B,
  key,
  noStrangeCalls,
  planOf,
  stores,
  transferOf,
  uuid,
  WARD,
} from "./stock-fixtures.js";

const RAISER = ["pharmacy.indent.create", "pharmacy.indent.read"];
const KEEPER = ["pharmacy.issue", "pharmacy.indent.read", "pharmacy.count.do", "pharmacy.stock.read"];
const MANAGER = ["pharmacy.adjustment.approve", "pharmacy.indent.read"];
const page = (name, rows, nextCursor = null) => ({ body: { [name]: rows, nextCursor } });
const directory = { "GET /pharmacy/store-directory": { body: storesAnswer.parse({ stores }) } };
const MY_UNITS = { "GET /pharmacy/indent-units": { body: indentUnitsAnswer.parse({ units: [{ id: WARD.id, code: WARD.code, name: WARD.name, kind: "WARD", holdsStock: false, storeKind: null }] }) } };
const AT_LATE = "2026-12-21T05:00:00.000Z";

function open(path, codes, routes) {
  const api = mockApi({ "GET /auth/me": me(codes), ...routes });
  const app = renderApp({ path });
  return { api, ...app };
}

describe("Indents", () => {
  it("lists indents with the highlight count and the issues waiting for the unit to acknowledge", async () => {
    const { api } = open("/stores/indents", RAISER, {
      "GET /pharmacy/indents": page("indents", [indentRow({ highlightedCount: 2, lineCount: 3 })]),
      "GET /pharmacy/issues?status=ISSUED": page("issues", [issueRow()]),
    });
    const table = await screen.findByRole("table", { name: "Indents" });
    expect(within(table).getByText("IND/2026-27/000001")).toBeTruthy();
    expect(within(table).getByText("2 highlighted")).toBeTruthy();
    expect(within(table).getByText("Zq ward")).toBeTruthy();
    const issues = await screen.findByRole("table", { name: "Issues waiting for the unit" });
    expect(within(issues).getByRole("link", { name: "ISS/2026-27/000001" }).getAttribute("href")).toBe(`/stores/issues/${uuid("1a")}`);
    expect(screen.getByRole("link", { name: "Raise an indent" })).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("offers no Raise an indent without the create grant, and no acknowledge list for a reader", async () => {
    const { api } = open("/stores/indents", ["pharmacy.indent.read"], { "GET /pharmacy/indents": page("indents", []) });
    await screen.findByText("No indent to show.");
    expect(screen.queryByRole("link", { name: "Raise an indent" })).toBeNull();
    expect(screen.queryByText("Issues to acknowledge")).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("raises an indent: the usual use and highlight come BEFORE saving, then one key and the shared body", async () => {
    const routes = {
      ...MY_UNITS,
      "GET /pharmacy/store-items?q=glove": { body: storeItemsAnswer.parse({ items: [{ ...ITEM_A, kind: "CONSUMABLE", inFormulary: false, unitWord: "pair" }] }) },
      "POST /pharmacy/indents/usual-use": { body: usualUseAnswer.parse({ lines: [{ itemId: ITEM_A.id, units90: 30, usualMonthlyUse: 10, highlight: "ABOVE_USUAL" }] }) },
      "POST /pharmacy/indents": { status: 201, body: { indent: indentOf() } },
      [`GET /pharmacy/indents/${uuid("d1")}`]: { body: { indent: indentOf() } },
    };
    const { api, user } = open("/stores/indents/new", RAISER, routes);
    await user.selectOptions(await screen.findByLabelText(/^Unit/), WARD.id);
    await user.type(screen.getByLabelText("Find an item to add"), "glove");
    await user.click(screen.getByRole("button", { name: "Search items" }));
    await user.click(await screen.findByRole("button", { name: "Add Zq gloves" }));
    await user.click(screen.getByRole("button", { name: "Check usual use" }));
    expect(await screen.findByText("Enter at least 1 unit")).toBeTruthy();
    expect(api.to("POST", "/pharmacy/indents/usual-use")).toHaveLength(0);
    await user.type(screen.getByLabelText("Units of Zq gloves"), "40");
    await user.click(screen.getByRole("button", { name: "Check usual use" }));
    expect(await screen.findByText("Usual use 10 a month")).toBeTruthy();
    expect(screen.getByText("Above 1.5 times the usual use")).toBeTruthy();
    expect(api.to("POST", "/pharmacy/indents")).toHaveLength(0); // nothing saved by the check
    const [check] = api.to("POST", "/pharmacy/indents/usual-use");
    expect(usualUseRequest.parse(check.body)).toEqual({ unitId: WARD.id, lines: [{ itemId: ITEM_A.id, units: 40 }] });
    await user.click(screen.getByRole("button", { name: "Raise the indent" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/indents")).toHaveLength(1));
    const [call] = api.to("POST", "/pharmacy/indents");
    expect(raiseIndentRequest.parse(call.body)).toEqual({ unitId: WARD.id, note: null, lines: [{ itemId: ITEM_A.id, units: 40 }] });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    await screen.findByRole("heading", { name: "Indent IND/2026-27/000001" });
    noStrangeCalls(api, expect);
  });

  it("changing a line after the check asks for the check again", async () => {
    const routes = {
      ...MY_UNITS,
      "GET /pharmacy/store-items?q=syr": { body: storeItemsAnswer.parse({ items: [{ ...ITEM_B, kind: "CONSUMABLE", inFormulary: false, unitWord: "piece" }] }) },
      "POST /pharmacy/indents/usual-use": { body: usualUseAnswer.parse({ lines: [{ itemId: ITEM_B.id, units90: 0, usualMonthlyUse: 0, highlight: "NO_USE" }] }) },
    };
    const { user } = open("/stores/indents/new", RAISER, routes);
    await user.selectOptions(await screen.findByLabelText(/^Unit/), WARD.id);
    await user.type(screen.getByLabelText("Find an item to add"), "syr");
    await user.click(screen.getByRole("button", { name: "Search items" }));
    await user.click(await screen.findByRole("button", { name: "Add Zq syringe" }));
    await user.type(screen.getByLabelText("Units of Zq syringe"), "5");
    await user.click(screen.getByRole("button", { name: "Check usual use" }));
    expect(await screen.findByText("No use in the last 90 days")).toBeTruthy();
    await user.type(screen.getByLabelText("Units of Zq syringe"), "0");
    expect(screen.getByRole("button", { name: "Check usual use" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Raise the indent" }).hasAttribute("disabled")).toBe(true);
  });

  it("cancels an indent the server says can be cancelled, with the version", async () => {
    const routes = {
      [`GET /pharmacy/indents/${uuid("d1")}`]: { body: { indent: indentOf({ version: 3, youCan: { cancel: true, issue: false } }) } },
      [`POST /pharmacy/indents/${uuid("d1")}/cancel`]: { body: { indent: indentOf({ status: "CANCELLED", version: 4 }) } },
    };
    const { api, user } = open(`/stores/indents/${uuid("d1")}`, RAISER, routes);
    await user.click(await screen.findByRole("button", { name: "Cancel indent" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why/), "Raised twice");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the indent" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/indents/${uuid("d1")}/cancel`)).toHaveLength(1));
    expect(cancelIndentRequest.parse(api.to("POST", `/pharmacy/indents/${uuid("d1")}/cancel`)[0].body)).toEqual({ version: 3, reason: "Raised twice" });
    noStrangeCalls(api, expect);
  });

  it("shows no Cancel without youCan.cancel", async () => {
    open(`/stores/indents/${uuid("d1")}`, RAISER, { [`GET /pharmacy/indents/${uuid("d1")}`]: { body: { indent: indentOf() } } });
    await screen.findByRole("heading", { name: "Indent IND/2026-27/000001" });
    expect(screen.queryByRole("button", { name: "Cancel indent" })).toBeNull();
  });
});

describe("Acknowledge an issue", () => {
  const path = `/pharmacy/issues/${uuid("1a")}`;
  it("receiving less needs a reason, and the body is the shared request", async () => {
    const routes = { [`GET ${path}`]: { body: { issue: issueOf({ version: 2 }) } }, [`POST ${path}/acknowledge`]: { body: { issue: issueOf({ status: "ACKNOWLEDGED" }) } } };
    const { api, user } = open(`/stores/issues/${uuid("1a")}`, RAISER, routes);
    const received = await screen.findByLabelText("Received of Zq gloves");
    await user.clear(received);
    await user.type(received, "25");
    await user.click(screen.getByRole("button", { name: "Acknowledge" }));
    expect(await screen.findByText("Say why less was received (at least 3 characters)")).toBeTruthy();
    expect(api.to("POST", `${path}/acknowledge`)).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why was less received/), "Box was short");
    await user.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `${path}/acknowledge`)).toHaveLength(1));
    expect(acknowledgeIssueRequest.parse(api.to("POST", `${path}/acknowledge`)[0].body)).toEqual({ version: 2, lines: [{ lineId: uuid("c1"), receivedUnits: 25 }], reason: "Box was short" });
    noStrangeCalls(api, expect);
  });

  it("more than was issued is refused on the screen", async () => {
    const { api, user } = open(`/stores/issues/${uuid("1a")}`, RAISER, { [`GET ${path}`]: { body: { issue: issueOf() } } });
    const received = await screen.findByLabelText("Received of Zq gloves");
    await user.clear(received);
    await user.type(received, "31");
    await user.click(screen.getByRole("button", { name: "Acknowledge" }));
    expect(await screen.findByText(/no more than the 30 issued/)).toBeTruthy();
    expect(api.to("POST", `${path}/acknowledge`)).toHaveLength(0);
  });

  it("an issue already acknowledged has no form", async () => {
    open(`/stores/issues/${uuid("1a")}`, RAISER, { [`GET ${path}`]: { body: { issue: issueOf({ status: "ACKNOWLEDGED", youCan: { acknowledge: false, receive: false } }) } } });
    await screen.findByRole("heading", { name: "Issue ISS/2026-27/000001" });
    expect(screen.queryByRole("button", { name: "Acknowledge" })).toBeNull();
    expect(screen.getByText(/State: Acknowledged/)).toBeTruthy();
  });
});

describe("Issue", () => {
  it("lists indents waiting from both states and the issues made, shortfalls only on request", async () => {
    const routes = {
      "GET /pharmacy/indents?status=SUBMITTED": page("indents", [indentRow()]),
      "GET /pharmacy/indents?status=PARTLY_ISSUED": page("indents", [indentRow({ id: uuid("d2"), number: "IND/2026-27/000002", status: "PARTLY_ISSUED" })]),
      "GET /pharmacy/issues": page("issues", [issueRow()]),
      "GET /pharmacy/issues?short=1": page("issues", [issueRow({ short: true, shortUnits: 5, status: "ACKNOWLEDGED" })]),
    };
    const { api, user } = open("/stores/issue", KEEPER, routes);
    const waiting = await screen.findByRole("table", { name: "Indents waiting" });
    expect(within(waiting).getByText("IND/2026-27/000002")).toBeTruthy();
    expect(within(waiting).getByText("Partly issued")).toBeTruthy();
    await screen.findByRole("table", { name: "Issues made" });
    await user.click(screen.getByLabelText("Shortfalls only"));
    expect(await screen.findByText("Short by 5")).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("the materials manager (indent.read only) opens the page, sees shortfalls, and cannot open an indent to issue", async () => {
    const routes = {
      "GET /pharmacy/indents?status=SUBMITTED": page("indents", [indentRow()]),
      "GET /pharmacy/indents?status=PARTLY_ISSUED": page("indents", []),
      "GET /pharmacy/issues": page("issues", [issueRow()]),
      "GET /pharmacy/issues?short=1": page("issues", [issueRow({ short: true, shortUnits: 5, status: "ACKNOWLEDGED" })]),
    };
    const { user } = open("/stores/issue", ["pharmacy.indent.read"], routes);
    const waiting = await screen.findByRole("table", { name: "Indents waiting" });
    expect(within(waiting).queryByRole("link")).toBeNull();
    await user.click(screen.getByLabelText("Shortfalls only"));
    expect(await screen.findByText("Short by 5")).toBeTruthy();
  });

  it("shows the batches the server will take, expired ones marked, and sends the units with one key", async () => {
    const id = uuid("d1");
    const routes = {
      [`GET /pharmacy/indents/${id}/issue-plan`]: { body: planOf() },
      [`POST /pharmacy/indents/${id}/issues`]: { status: 201, body: { issue: issueOf({ totalUnits: 80 }), indent: indentOf({ status: "PARTLY_ISSUED" }) } },
    };
    const { api, user } = open(`/stores/issue/${id}`, KEEPER, routes);
    expect(await screen.findByText(/OLD-1, expires 30 Jun 2026, 10 on hand \(expired, not taken\)/)).toBeTruthy();
    expect(screen.getByText("Takes 30 from B-SOON")).toBeTruthy();
    expect(screen.getByText("Takes 50 from B-LATE")).toBeTruthy();
    expect(screen.getByText("Above 1.5 times the usual use")).toBeTruthy();
    expect(screen.getByLabelText("Units to issue of Zq gloves").value).toBe("80");
    await user.selectOptions(screen.getByLabelText("Close the line of Zq syringe"), "OUT_OF_STOCK");
    await user.click(screen.getByRole("button", { name: "Issue" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/indents/${id}/issues`)).toHaveLength(1));
    const [call] = api.to("POST", `/pharmacy/indents/${id}/issues`);
    expect(issueRequest.parse(call.body)).toEqual({
      version: 1,
      lines: [
        { lineId: uuid("c1"), units: 80, close: null },
        { lineId: uuid("c2"), units: 0, close: { reason: "OUT_OF_STOCK", note: null } },
      ],
    });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText("Issued ISS/2026-27/000001")).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("closing lines without issuing anything says so (issue is null)", async () => {
    const id = uuid("d1");
    const routes = {
      [`GET /pharmacy/indents/${id}/issue-plan`]: { body: planOf() },
      [`POST /pharmacy/indents/${id}/issues`]: { status: 201, body: { issue: null, indent: indentOf({ status: "CLOSED" }) } },
    };
    const { user } = open(`/stores/issue/${id}`, KEEPER, routes);
    await screen.findByText("Takes 30 from B-SOON");
    await user.clear(screen.getByLabelText("Units to issue of Zq gloves"));
    await user.selectOptions(screen.getByLabelText("Close the line of Zq gloves"), "OUT_OF_STOCK");
    await user.click(screen.getByRole("button", { name: "Issue" }));
    expect(await screen.findByText("Lines closed")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Issue" })).toBeTruthy();
  });

  it("refuses more than the stock on the screen, and says a stock refusal in words", async () => {
    const id = uuid("d1");
    const routes = {
      [`GET /pharmacy/indents/${id}/issue-plan`]: { body: planOf() },
      [`POST /pharmacy/indents/${id}/issues`]: { status: 409, body: { code: "insufficient_stock", title: "x" } },
    };
    const { api, user } = open(`/stores/issue/${id}`, KEEPER, routes);
    const units = await screen.findByLabelText("Units to issue of Zq gloves");
    await user.clear(units);
    await user.type(units, "81");
    await user.click(screen.getByRole("button", { name: "Issue" }));
    expect(await screen.findByText("At most 80 units of Zq gloves can be issued now")).toBeTruthy();
    expect(api.to("POST", `/pharmacy/indents/${id}/issues`)).toHaveLength(0);
    await user.clear(units);
    await user.type(units, "80");
    await user.click(screen.getByRole("button", { name: "Issue" }));
    expect(await screen.findByText(/not enough unexpired stock/)).toBeTruthy();
  });

  it("a person without the issue grant gets no screen", async () => {
    open("/stores/issue", ["pharmacy.indent.create"], {});
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});

describe("Receive transfers", () => {
  const id = uuid("1b");
  it("lists transfers and filters by state and store", async () => {
    const routes = {
      ...directory,
      "GET /pharmacy/transfers": { body: transfersAnswer.parse({ transfers: [transferOf()] }) },
      "GET /pharmacy/transfers?status=RECEIVED": { body: transfersAnswer.parse({ transfers: [] }) },
    };
    const { api, user } = open("/stores/transfers", KEEPER, routes);
    const table = await screen.findByRole("table", { name: "Transfers" });
    expect(within(table).getByText("In transit")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("State"), "RECEIVED");
    expect(await screen.findByText("No transfer to show.")).toBeTruthy();
    // the in-transit store is never offered as a destination
    expect(within(screen.getByLabelText("Store")).queryByText(/\(In transit\)/)).toBeNull();
    noStrangeCalls(api, expect);
  });

  it("a shortfall needs a reason and raises a transit loss that points at the request", async () => {
    const routes = {
      [`GET /pharmacy/transfers/${id}`]: { body: { transfer: transferOf({ version: 4 }) } },
      [`POST /pharmacy/transfers/${id}/receive`]: { body: { transfer: transferOf({ status: "RECEIVED" }), adjustment: adjustmentRow({ source: "TRANSIT_LOSS", valuePaise: 50000 }), approvalRequest: { id: uuid("a9") } } },
    };
    const { api, user } = open(`/stores/transfers/${id}`, KEEPER, routes);
    const late = await screen.findByLabelText("Received of Zq gloves, batch B-LATE");
    expect(late.value).toBe("50");
    await user.clear(late);
    await user.type(late, "45");
    await user.click(screen.getByRole("button", { name: "Receive" }));
    expect(await screen.findByText("Say why less was received (at least 3 characters)")).toBeTruthy();
    expect(api.to("POST", `/pharmacy/transfers/${id}/receive`)).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why was less received/), "One carton missing");
    await user.click(screen.getByRole("button", { name: "Receive" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/transfers/${id}/receive`)).toHaveLength(1));
    const [call] = api.to("POST", `/pharmacy/transfers/${id}/receive`);
    expect(receiveTransferRequest.parse(call.body)).toEqual({ version: 4, rows: [{ rowId: uuid("a2"), receivedUnits: 30 }, { rowId: uuid("a3"), receivedUnits: 45 }], reason: "One carton missing" });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    const done = await screen.findByRole("status", { name: "Received" });
    expect(done.textContent).toContain("A transit loss of ₹500.00 was sent for approval.");
    expect(screen.getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a9")}`);
    noStrangeCalls(api, expect);
  });

  it("receiving everything sends no reason; more than issued is refused on the screen", async () => {
    const routes = {
      [`GET /pharmacy/transfers/${id}`]: { body: { transfer: transferOf() } },
      [`POST /pharmacy/transfers/${id}/receive`]: { body: { transfer: transferOf({ status: "RECEIVED" }), adjustment: null, approvalRequest: null } },
    };
    const { api, user } = open(`/stores/transfers/${id}`, KEEPER, routes);
    const soon = await screen.findByLabelText("Received of Zq gloves, batch B-SOON");
    await user.clear(soon);
    await user.type(soon, "31");
    await user.click(screen.getByRole("button", { name: "Receive" }));
    expect(await screen.findByText(/no more than the 30 issued/)).toBeTruthy();
    await user.clear(soon);
    await user.type(soon, "30");
    await user.click(screen.getByRole("button", { name: "Receive" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/transfers/${id}/receive`)).toHaveLength(1));
    expect(api.to("POST", `/pharmacy/transfers/${id}/receive`)[0].body.reason).toBeNull();
  });
});

describe("Stock counts", () => {
  const id = uuid("c9");
  it("starts a count of a countable store only, and links to the one already open", async () => {
    const routes = {
      ...directory,
      "GET /pharmacy/counts": { body: countsAnswer.parse({ counts: [countRow()], nextCursor: null }) },
      "POST /pharmacy/counts": [{ status: 409, body: { code: "count_open", title: "x", countId: id } }, { status: 201, body: { count: countOf() } }],
      [`GET /pharmacy/counts/${id}`]: { body: { count: countOf() } },
    };
    const { api, user } = open("/stores/counts", KEEPER, routes);
    await screen.findByRole("table", { name: "Counts" });
    const select = await screen.findByLabelText("Store");
    expect(within(select).queryByText(/In transit/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Start the count" }));
    expect(await screen.findByText("Choose the store to count")).toBeTruthy();
    await user.selectOptions(select, "MAIN");
    await user.click(screen.getByRole("button", { name: "Start the count" }));
    expect(await screen.findByText(/already has a count in progress/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the count in progress" }).getAttribute("href")).toBe(`/stores/counts/${id}`);
    await user.click(screen.getByRole("button", { name: "Start the count" }));
    await screen.findByRole("heading", { name: "Count CNT/2026-27/000001" });
    expect(startCountRequest.parse(api.to("POST", "/pharmacy/counts")[1].body)).toEqual({ storeCode: "MAIN", itemKind: null });
    noStrangeCalls(api, expect);
  });

  it("the open sheet is blind: no system quantity or difference anywhere, counts saved by line", async () => {
    const routes = {
      [`GET /pharmacy/counts/${id}`]: { body: { count: countOf() } },
      [`PUT /pharmacy/counts/${id}/lines`]: { body: { count: countOf() } },
    };
    const { api, user } = open(`/stores/counts/${id}`, KEEPER, routes);
    const sheet = await screen.findByRole("table", { name: "Count sheet" });
    expect(sheet.textContent).not.toMatch(/System|Difference/);
    expect(document.body.textContent).not.toMatch(/system quantity|System/);
    await user.type(within(sheet).getByLabelText("Units counted of Zq gloves, batch B-SOON"), "28");
    expect(screen.getByRole("button", { name: "Submit the count" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Save counts" }));
    await waitFor(() => expect(api.to("PUT", `/pharmacy/counts/${id}/lines`)).toHaveLength(1));
    expect(recordCountRequest.parse(api.to("PUT", `/pharmacy/counts/${id}/lines`)[0].body)).toEqual({ entries: [{ lineId: uuid("71"), countedUnits: 28 }] });
    noStrangeCalls(api, expect);
  });

  it("submit: the server names the lines needing a reason, then the reasons go with the same count", async () => {
    const line = (n, batchId, batchNo, countedUnits, expiryDate, at) => ({
      id: uuid(n),
      item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name, kind: "CONSUMABLE" },
      batchId,
      batchNo,
      expiryDate,
      countedUnits,
      countedAt: at,
    });
    const counted = countOf({
      countedCount: 2,
      lines: [line("71", uuid("f2"), "B-SOON", 28, "2027-03-31", "2026-12-20T05:10:00.000Z"), line("72", uuid("f3"), "B-LATE", 50, "2027-09-30", "2026-12-20T05:11:00.000Z")],
      version: 3,
    });
    const routes = {
      [`GET /pharmacy/counts/${id}`]: { body: { count: counted } },
      [`POST /pharmacy/counts/${id}/submit`]: [
        { status: 409, body: { code: "count_lines_missing", title: "x", lines: [uuid("71")] } },
        { body: { count: countOf({ status: "SUBMITTED" }), adjustment: adjustmentRow(), approvalRequest: { id: uuid("a9") } } },
      ],
    };
    const { api, user } = open(`/stores/counts/${id}`, KEEPER, routes);
    await user.click(await screen.findByRole("button", { name: "Submit the count" }));
    expect(await screen.findByText("Why do these differ?")).toBeTruthy();
    expect(screen.getByLabelText("Reason for Zq gloves, batch B-SOON")).toBeTruthy();
    expect(screen.queryByLabelText("Reason for Zq gloves, batch B-LATE")).toBeNull();
    // the line the server named is final: its figure is locked (count_line_frozen), the other stays open
    expect(screen.getByLabelText("Units counted of Zq gloves, batch B-SOON").disabled).toBe(true);
    expect(screen.getByLabelText("Units counted of Zq gloves, batch B-LATE").disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Submit the count" }));
    expect(await screen.findByText("Choose why the count differs for every line marked")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Reason for Zq gloves, batch B-SOON"), "OTHER");
    await user.click(screen.getByRole("button", { name: "Submit the count" }));
    expect(await screen.findByText("Add a note when the reason is Other")).toBeTruthy();
    await user.type(screen.getByLabelText("Note for Zq gloves, batch B-SOON"), "Found in the next bay");
    await user.click(screen.getByRole("button", { name: "Submit the count" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/counts/${id}/submit`)).toHaveLength(2));
    const [first, second] = api.to("POST", `/pharmacy/counts/${id}/submit`);
    expect(submitCountRequest.parse(first.body)).toEqual({ version: 3, reasons: [] });
    expect(submitCountRequest.parse(second.body)).toEqual({ version: 3, reasons: [{ lineId: uuid("71"), reason: "OTHER", note: "Found in the next bay" }] });
    expect(key(first)).not.toBe(key(second)); // a different body is a different attempt
    expect(await screen.findByText(/sent for approval as stock adjustment ADJ\/2026-27\/000001/)).toBeTruthy();
    noStrangeCalls(api, expect);
  });

  it("notes a batch with no record, which is shown and never added to stock", async () => {
    const routes = {
      [`GET /pharmacy/counts/${id}`]: { body: { count: countOf() } },
      "GET /pharmacy/store-items?q=glove": { body: storeItemsAnswer.parse({ items: [{ ...ITEM_A, kind: "CONSUMABLE", inFormulary: false, unitWord: "pair" }] }) },
      [`POST /pharmacy/counts/${id}/unrecorded-batches`]: { status: 201, body: { count: countOf() } },
    };
    const { api, user } = open(`/stores/counts/${id}`, KEEPER, routes);
    const card = await screen.findByLabelText("Batch with no record");
    await user.type(within(card).getByLabelText("Find the item"), "glove");
    await user.click(within(card).getByRole("button", { name: "Search items" }));
    await user.click(await within(card).findByRole("button", { name: "Choose Zq gloves" }));
    await user.type(within(card).getByLabelText("Batch number"), "X-77");
    await user.type(within(card).getByLabelText("Expiry date"), "2027-05-31");
    await user.type(within(card).getByLabelText("Units found"), "6");
    await user.click(within(card).getByRole("button", { name: "Note this batch" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/counts/${id}/unrecorded-batches`)).toHaveLength(1));
    const [call] = api.to("POST", `/pharmacy/counts/${id}/unrecorded-batches`);
    expect(noteUnrecordedBatchRequest.parse(call.body)).toEqual({ itemId: ITEM_A.id, batchNo: "X-77", expiryDate: "2027-05-31", units: 6, note: null });
    expect(key(call)).toMatch(/^[0-9a-f-]{36}$/);
    noStrangeCalls(api, expect);
  });

  it("a submitted count shows the system quantity at the time counted, the difference and the reason", async () => {
    const submitted = countOf({
      status: "SUBMITTED",
      adjustmentId: uuid("ad"),
      youCan: { record: false, submit: false, cancel: false },
      lines: [
        {
          id: uuid("71"),
          item: { id: ITEM_A.id, code: ITEM_A.code, name: ITEM_A.name, kind: "CONSUMABLE" },
          batchId: uuid("f2"),
          batchNo: "B-SOON",
          expiryDate: "2027-03-31",
          countedUnits: 28,
          countedAt: AT,
          systemUnits: 30,
          differenceUnits: -2,
          reason: "BREAKAGE",
          note: null,
        },
      ],
    });
    open(`/stores/counts/${id}`, KEEPER, { [`GET /pharmacy/counts/${id}`]: { body: { count: submitted } } });
    const table = await screen.findByRole("table", { name: "Count review" });
    expect(within(table).getByText("30")).toBeTruthy();
    expect(within(table).getByText("-2")).toBeTruthy();
    expect(within(table).getByText("Breakage")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the stock adjustment" }).getAttribute("href")).toBe(`/stores/adjustments/${uuid("ad")}`);
    expect(screen.queryByRole("button", { name: "Submit the count" })).toBeNull();
  });

  it("cancels an open count with a reason", async () => {
    const routes = { [`GET /pharmacy/counts/${id}`]: { body: { count: countOf({ version: 2 }) } }, [`POST /pharmacy/counts/${id}/cancel`]: { body: { count: countOf({ status: "CANCELLED" }) } } };
    const { api, user } = open(`/stores/counts/${id}`, KEEPER, routes);
    await user.click(await screen.findByRole("button", { name: "Cancel count" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the count" }));
    expect(await within(dialog).findByText(/Say why/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why/), "Started on the wrong store");
    await user.click(within(dialog).getByRole("button", { name: "Cancel the count" }));
    await waitFor(() => expect(api.to("POST", `/pharmacy/counts/${id}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/pharmacy/counts/${id}/cancel`)[0].body).toEqual({ version: 2, reason: "Started on the wrong store" });
  });
});

describe("Adjustments", () => {
  it("lists them with proposer, decider, value and the above-your-limit mark", async () => {
    const decider = { staffId: uuid("a8"), fullName: "Zqboss Manager" };
    const routes = {
      ...directory,
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      "GET /pharmacy/adjustments": {
        body: adjustmentsAnswer.parse({
          adjustments: [
            adjustmentRow({ blockedBy: "above_your_limit", valuePaise: 3000000 }),
            adjustmentRow({ id: uuid("ae"), number: "ADJ/2026-27/000002", status: "APPROVED", source: "EXPIRED_WRITE_OFF", decidedBy: decider, decidedAt: AT_LATE }),
          ],
          nextCursor: null,
        }),
      },
    };
    const { api } = open("/stores/adjustments", MANAGER, routes);
    const table = await screen.findByRole("table", { name: "Adjustments" });
    expect(within(table).getByText("₹30,000.00")).toBeTruthy();
    expect(within(table).getByText("Above your limit: the medical superintendent decides")).toBeTruthy();
    expect(within(table).getByText("Expired write-off")).toBeTruthy();
    expect(within(table).getByText("Zqboss Manager")).toBeTruthy();
    noStrangeCalls(api, expect, ["GET /approvals/inbox"]);
  });

  it("shows one adjustment with its lines", async () => {
    const id = uuid("ad");
    open(`/stores/adjustments/${id}`, MANAGER, { [`GET /pharmacy/adjustments/${id}`]: { body: { adjustment: adjustmentOf() } } });
    const table = await screen.findByRole("table", { name: "Adjustment lines" });
    expect(within(table).getByText("-4")).toBeTruthy();
    expect(within(table).getByText("Damaged")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${uuid("a9")}`);
    expect(screen.getByRole("link", { name: "Open the count" })).toBeTruthy();
  });

  it("a person with no count or approve grant gets no screen", async () => {
    open("/stores/adjustments", RAISER, {});
    expect(await screen.findByText(/do not have access/)).toBeTruthy();
  });
});

describe("the header guard of this test file", () => {
  it("knows the stock routes and refuses an invented one", () => {
    expect(inHeader({ method: "GET", path: `/pharmacy/counts/${uuid("c9")}` })).toBe(true);
    expect(inHeader({ method: "POST", path: `/pharmacy/indents/${uuid("d1")}/issues` })).toBe(true);
    expect(inHeader({ method: "POST", path: "/pharmacy/invented" })).toBe(false);
  });
});
