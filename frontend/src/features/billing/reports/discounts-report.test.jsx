// @vitest-environment jsdom
// The monthly Discounts report (slice 28, E4): a month picker with a Custom dates option, kinds, totals by reason, approver role and
// department, the above-limit count (must be 0) and Download. The API is faked at fetch() and answers ONLY the paths of the header of
// shared/src/contracts/billing-controls.js (plus the proposals list the page keeps); every answer is checked against the shared schema.
// Addresses carry a month or dates, never a name.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { discountReportAnswer } from "@his/shared/contracts/billing-controls";
import { hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const MONTH = hospitalDate().slice(0, 7);
const REPORT = `/billing/discounts/report?month=${MONTH}`;
const CSV = `/billing/discounts/report.csv?month=${MONTH}`;
const READ = ["billing.discount.read"];

const row = (over = {}) => ({
  id: "00000000-0000-4000-8000-0000000000d1",
  date: `${MONTH}-02`,
  kind: "OPD_DISCOUNT",
  number: "OPD-2627-000011",
  department: { code: "MED", name: "Medicine" },
  amountPaise: 400_000,
  reasonCode: "STAFF",
  reasonName: "Staff",
  proposedBy: { username: "amit.thapa" },
  approvedBy: { username: "sunita.pant", roleCode: "billing_head" },
  limitPaise: 500_000,
  aboveLimit: false,
  ...over,
});

function report(over = {}) {
  return discountReportAnswer.parse({
    from: `${MONTH}-01`,
    to: `${MONTH}-30`,
    month: MONTH,
    rows: [row(), row({ id: "00000000-0000-4000-8000-0000000000d2", kind: "IP_CONCESSION", number: "IP-2627-000004", department: null, amountPaise: 1_500_000, reasonCode: "FINANCIAL_HARDSHIP", reasonName: "Financial hardship", limitPaise: 2_500_000 })],
    totals: {
      count: 2,
      amountPaise: 1_900_000,
      byReason: [
        { reasonCode: "STAFF", reasonName: "Staff", count: 1, amountPaise: 400_000 },
        { reasonCode: "FINANCIAL_HARDSHIP", reasonName: "Financial hardship", count: 1, amountPaise: 1_500_000 },
      ],
      byKind: [
        { kind: "OPD_DISCOUNT", count: 1, amountPaise: 400_000 },
        { kind: "IP_CONCESSION", count: 1, amountPaise: 1_500_000 },
      ],
      byApproverRole: [{ roleCode: "billing_head", roleName: "Billing head", count: 2, amountPaise: 1_900_000, aboveLimitCount: 0 }],
      byDepartment: [
        { departmentCode: "MED", departmentName: "Medicine", count: 1, amountPaise: 400_000 },
        { departmentCode: null, departmentName: null, count: 1, amountPaise: 1_500_000 },
      ],
    },
    aboveLimitCount: 0,
    ...over,
  });
}
const SEARCH = { "POST /billing/discounts/search": { body: { discounts: [], totals: { byReason: [], count: 0, amountPaise: 0 }, nextCursor: null } } };

describe("the monthly Discounts report", () => {
  it("opens on this month with kinds, totals and no address that names anyone", async () => {
    const api = mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { body: report() }, ...SEARCH });
    renderApp({ path: "/billing/discounts" });
    const table = await screen.findByRole("table", { name: "Approved discounts" });
    expect(within(table).getByText("OPD discount")).toBeTruthy();
    expect(within(table).getByText("Inpatient concession")).toBeTruthy();
    expect(within(table).getByText("IP-2627-000004")).toBeTruthy();
    expect(within(table).getByText("₹15,000.00")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Totals by kind" })).getByText("Inpatient concession")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Totals by reason" })).getByText("Financial hardship")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Totals by approver role" })).getByText("Billing head")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Totals by department" })).getByText("No department")).toBeTruthy();
    expect(screen.getByText("None approved above the approver's limit.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    for (const c of api.calls) expect(c.path).not.toMatch(/amit|sunita|IP-2627/);
    expect(api.to("GET", REPORT)).toHaveLength(1);
  });

  it("shows the above-limit count in red with a badge on the row when it is not 0", async () => {
    const bad = row({ aboveLimit: true, amountPaise: 900_000 });
    mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { body: report({ rows: [bad], aboveLimitCount: 1 }) }, ...SEARCH });
    renderApp({ path: "/billing/discounts" });
    expect((await screen.findByRole("alert")).textContent).toContain("1 approval is above the approver's limit");
    expect(within(screen.getByRole("table", { name: "Approved discounts" })).getByText("Above limit")).toBeTruthy();
  });

  it("says No limit row for an approver with no limit row, and a dash where nobody approved (BL-A7)", async () => {
    const noRow = row({ aboveLimit: true, limitPaise: null });
    const deduction = row({ id: "zz-deduction", limitPaise: null, approvedBy: { username: "recorder.x", roleCode: "" } });
    mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { body: report({ rows: [noRow, deduction], aboveLimitCount: 1 }) }, ...SEARCH });
    renderApp({ path: "/billing/discounts" });
    const table = await screen.findByRole("table", { name: "Approved discounts" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("No limit row");
    expect(rows[1].textContent).not.toContain("No limit");
  });

  it("reads hasLimit: false as No limit row and a role without a limit as No limit (BL-A7)", async () => {
    const noRow = row({ id: "zz-norow", hasLimit: false, limitPaise: null });
    const unlimited = row({ id: "zz-unlimited", hasLimit: true, limitPaise: null });
    mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { body: report({ rows: [noRow, unlimited] }) }, ...SEARCH });
    renderApp({ path: "/billing/discounts" });
    const table = await screen.findByRole("table", { name: "Approved discounts" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("No limit row");
    expect(rows[1].textContent).toContain("No limit");
    expect(rows[1].textContent).not.toContain("No limit row");
  });

  it("says so when nothing was approved", async () => {
    mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { body: report({ rows: [], aboveLimitCount: 0, totals: { count: 0, amountPaise: 0, byReason: [], byKind: [], byApproverRole: [], byDepartment: [] } }) }, ...SEARCH });
    renderApp({ path: "/billing/discounts" });
    expect(await screen.findByText("Nothing was approved in this period.")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Approved discounts" })).toBeNull();
  });

  it("downloads the CSV for the month and saves it", async () => {
    const saved = [];
    const createObjectURL = vi.fn((blob) => {
      saved.push(blob);
      return "blob:x";
    });
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = () => {};
    const api = mockApi({
      "GET /auth/me": me(READ),
      [`GET ${REPORT}`]: { body: report() },
      [`GET ${CSV}`]: new Response("date,kind\r\n", { status: 200, headers: { "content-type": "text/csv" } }),
      ...SEARCH,
    });
    const { user } = renderApp({ path: "/billing/discounts" });
    await screen.findByRole("table", { name: "Approved discounts" });
    await user.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(api.to("GET", CSV)).toHaveLength(1));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(await saved[0].text()).toBe("date,kind\r\n");
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it("asks for custom dates in the address as from and to", async () => {
    const FROM = `${MONTH}-01`;
    const TO = hospitalDate();
    const api = mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { body: report() }, [`GET /billing/discounts/report?from=${FROM}&to=${TO}`]: { body: report({ month: null, from: FROM, to: TO }) }, ...SEARCH });
    const { user } = renderApp({ path: "/billing/discounts" });
    await screen.findByRole("table", { name: "Approved discounts" });
    await user.click(screen.getByText("Custom dates"));
    await waitFor(() => expect(api.to("GET", `/billing/discounts/report?from=${FROM}&to=${TO}`)).toHaveLength(1));
  });

  it("shows a refused read in words with Try again", async () => {
    mockApi({ "GET /auth/me": me(READ), [`GET ${REPORT}`]: { status: 500, body: { code: "internal_error", title: "Something went wrong" } }, ...SEARCH });
    renderApp({ path: "/billing/discounts" });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
