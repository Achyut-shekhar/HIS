// @vitest-environment jsdom
// The Dues page (slice 25, E8): the rows, the filters, money in rupees from whole paise, the link to the inpatient bill only for those who may open it, and
// the permission gate. The API is faked at fetch() and answers ONLY GET /billing/dues of the header of shared/src/contracts/stay-ends.js; answers are
// checked against the shared schema.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { duesAnswer, duesQuery } from "@his/shared/contracts/stay-ends";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { uuid } from "../../opd/test-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/stay-ends.js"), "utf8").replace(/[ \t]+/g, " ");
const ADM = uuid("c1");
const row = (over = {}) => ({
  admissionId: ADM,
  ipNo: "IP-2627-000009",
  patient: { id: uuid("90"), uhid: "H26270000001", fullName: "Qwertyu Asdfghj" },
  endKind: "LAMA",
  endedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  daysSinceEnd: 3,
  state: "AMOUNT_DUE",
  payerKind: "CASH",
  finalBill: { id: uuid("fb"), number: "FB-2627-000007", current: true },
  amountDuePaise: 1234500,
  credit: null,
  youCan: { openBill: true },
  ...over,
});
const answer = (rows) => duesAnswer.parse({ now: new Date().toISOString(), rows, nextCursor: null });
const PATH = (state) => `/billing/dues?state=${state}`;
const READ = ["billing.dues.read"];

async function open({ codes = READ, rows = [row()], routes = {} }) {
  const api = mockApi({ "GET /auth/me": me(codes), ...Object.fromEntries(["ALL", "AMOUNT_DUE", "FINAL_BILL_NOT_MADE"].map((s) => [`GET ${PATH(s)}`, { body: answer(rows) }])), ...routes });
  const utils = renderApp({ path: "/billing/dues" });
  return { api, ...utils };
}

describe("the Dues page", () => {
  it("lists the rows with the end, the state, the amount in rupees and a link to the bill", async () => {
    const { api } = await open({ rows: [row(), row({ admissionId: uuid("c2"), ipNo: "IP-2627-000010", endKind: "DEATH", state: "FINAL_BILL_NOT_MADE", finalBill: null, amountDuePaise: null, daysSinceEnd: 0 })] });
    const table = await screen.findByRole("table", { name: "Dues" });
    expect(table.textContent).toContain("Left against medical advice");
    expect(table.textContent).toContain("12,345.00");
    expect(table.textContent).toContain("Died");
    expect(table.textContent).toContain("Final bill not made");
    expect(table.textContent).toContain("Not known yet");
    expect(table.textContent).toContain("None yet");
    expect(within(table).getAllByRole("link", { name: /Open the bill of Qwertyu Asdfghj/ })[0].getAttribute("href")).toBe(`/billing/inpatient-bills/${ADM}`);
    for (const c of api.calls) {
      if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
      const [path, query] = c.path.split("?");
      expect(HEADER.includes(`// ${c.method} ${path}?`)).toBe(true);
      expect(() => duesQuery.parse(Object.fromEntries(new URLSearchParams(query)))).not.toThrow();
    }
  });

  it("asks for the other filters with fixed words only", async () => {
    const { api, user } = await open({});
    await screen.findByRole("table", { name: "Dues" });
    await user.click(screen.getByRole("radio", { name: "Amount due" }));
    await waitFor(() => expect(api.to("GET", PATH("AMOUNT_DUE")).length).toBeGreaterThan(0));
    await user.click(screen.getByRole("radio", { name: "Final bill not made" }));
    await waitFor(() => expect(api.to("GET", PATH("FINAL_BILL_NOT_MADE")).length).toBeGreaterThan(0));
  });

  it("gives no link to a reader who may not open the bill, and says when there are no dues", async () => {
    await open({ rows: [row({ youCan: { openBill: false } })] });
    await screen.findByRole("table", { name: "Dues" });
    expect(screen.queryByRole("link", { name: /Open the bill/ })).toBeNull();
  });

  it("says so when nothing is due", async () => {
    await open({ rows: [] });
    expect(await screen.findByText("No stay has ended with dues.")).toBeTruthy();
  });

  it("is closed to a user without billing.dues.read", async () => {
    const { api } = await open({ codes: ["billing.ip_bill.read"] });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
    expect(api.calls.filter((c) => c.path.startsWith("/billing/dues"))).toHaveLength(0);
  });
});
