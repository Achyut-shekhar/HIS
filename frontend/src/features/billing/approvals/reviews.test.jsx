// @vitest-environment jsdom
// What an approver reads: the tariff change's lines (old -> new, change per
// cent from integer paise, flags, sort and filter, stale lines) and the
// catalogue change's before and after, labelled so that a decided request's
// "current" value is never read as the old one.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { RUPEE } from "../../../shared/rupees.js";
import { approvalSummary, CORP, DEPARTMENTS, HASH, HEAD, linePreview, uuid } from "../test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = uuid("a1");

async function openReview(request) {
  mockApi({ "GET /auth/me": me(HEAD), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
  return app;
}

const corp = { id: CORP.id, code: CORP.code, name: CORP.name };
const tariffDetail = (o = {}) => ({
  effectiveFrom: "2026-12-15",
  reason: "PANEL_AGREEMENT",
  note: "Zq panel agreement, clause 4",
  source: "FORM",
  fileName: null,
  fileSha256: null,
  lineCount: 3,
  blockedBy: null,
  lines: [
    linePreview({ line: 1, amountPaise: 110000, oldAmountPaise: 100000 }), // +10.0%
    linePreview({ line: 2, priceList: corp, amountPaise: 300000, oldAmountPaise: 100000, flags: ["large_increase"] }), // +200.0%
    linePreview({ line: 3, amountPaise: 50000, oldAmountPaise: null, flags: ["new_price"] }),
  ],
  staleLines: [],
  ...o,
});

const rowOrder = () =>
  within(screen.getByRole("table", { name: "Lines" }))
    .getAllByRole("row")
    .slice(1)
    .map((r) => Number(r.dataset.line));

describe("TariffChangeReview", () => {
  it("shows each line's old and new price, the change per cent and flags; sorts by size of change", async () => {
    const { user } = await openReview(approvalSummary({ detail: tariffDetail() }));
    await screen.findByRole("table", { name: "Lines" });
    expect(screen.getByText("Panel agreement")).toBeTruthy();
    expect(screen.getByText("Zq panel agreement, clause 4")).toBeTruthy();
    const second = screen.getByRole("table", { name: "Lines" }).querySelector('[data-line="2"]');
    expect(second.textContent).toContain(`${RUPEE}1,000.00`);
    expect(second.textContent).toContain(`${RUPEE}3,000.00`);
    expect(second.textContent).toContain("+200.0%");
    expect(within(second).getByText("Large increase (2x or more)")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Lines" }).querySelector('[data-line="3"]').textContent).toContain("No price");
    expect(rowOrder()).toEqual([1, 2, 3]);
    await user.click(screen.getByText("By size of change"));
    expect(rowOrder()).toEqual([2, 1, 3]); // the new price has no percentage: last
  });

  it("filters by price list", async () => {
    const { user } = await openReview(approvalSummary({ detail: tariffDetail() }));
    await user.selectOptions(await screen.findByLabelText("Price list"), "ZQ-CORP");
    expect(rowOrder()).toEqual([2]);
  });

  it("marks the lines approving would now refuse", async () => {
    await openReview(approvalSummary({ detail: tariffDetail({ staleLines: [{ line: 1, code: "changed_since_proposed" }] }) }));
    expect(await screen.findByText("Line 1: it has changed since this was proposed.")).toBeTruthy();
    const first = screen.getByRole("table", { name: "Lines" }).querySelector('[data-line="1"]');
    expect(first.dataset.stale).toBe("true");
    expect(within(first).getByText(/Would be refused/)).toBeTruthy();
  });
});

const radiology = DEPARTMENTS[0];
const catalogueDetail = {
  note: null,
  source: "FORM",
  fileName: null,
  fileSha256: null,
  lineCount: 2,
  lines: [
    {
      line: 1,
      row: null,
      op: "SERVICE_UPDATE",
      code: "ZQ-XRAY",
      before: { name: "Zqxray chest", category: "INVESTIGATION", department: radiology, doctorPricing: false, active: true },
      after: { name: "Zqxray chest PA view", category: "INVESTIGATION", department: radiology, doctorPricing: true, active: true },
      changed: ["name", "doctorPricing"],
      flags: ["doctor_pricing_on"],
    },
    {
      line: 2,
      row: null,
      op: "PRICE_LIST_CREATE",
      code: "ZQ-NEW",
      before: null,
      after: { name: "Zqnew panel", payerType: "TPA", fallbackToCash: true, active: true },
      changed: ["name", "payerType", "fallbackToCash", "active"],
      flags: ["fallback_to_cash"],
    },
  ],
  staleLines: [],
};
const catalogueRequest = (o = {}) => approvalSummary({ kind: "billing.catalogue_change", title: "Catalogue change", detail: catalogueDetail, ...o });
const changedFields = (table) => [...table.querySelectorAll('[data-changed="true"]')].map((r) => `${r.dataset.line}:${r.dataset.field}`);

describe("CatalogueChangeReview", () => {
  it("while waiting: services and panels apart, Before and After, the changed fields highlighted, the cash fallback prominent", async () => {
    await openReview(catalogueRequest());
    const services = await screen.findByRole("table", { name: "Services" });
    const panels = screen.getByRole("table", { name: "Panels" });
    expect(within(services).getByRole("columnheader", { name: "Before" })).toBeTruthy();
    expect(within(services).getByRole("columnheader", { name: "After" })).toBeTruthy();
    expect(changedFields(services)).toEqual(["1:name", "1:doctorPricing"]);
    expect(within(services).getByText("Zqxray chest PA view")).toBeTruthy();
    expect(within(panels).getByText("Uses cash prices: patients pay cash prices where this panel has none")).toBeTruthy();
    expect(within(panels).getAllByText("(new)").length).toBe(4);
  });

  it("once decided: 'Current (today)' and 'Requested', never 'Before', and nothing highlighted", async () => {
    await openReview(catalogueRequest({ status: "APPROVED", canDecide: false, decidedAt: "2026-12-14T06:00:00.000Z", decidedBy: { id: uuid("e2"), displayName: "Zqhead" } }));
    const services = await screen.findByRole("table", { name: "Services" });
    expect(within(services).queryByRole("columnheader", { name: "Before" })).toBeNull();
    expect(within(services).queryByRole("columnheader", { name: "After" })).toBeNull();
    expect(within(services).getByRole("columnheader", { name: "Current (today)" })).toBeTruthy();
    expect(within(services).getByRole("columnheader", { name: "Requested" })).toBeTruthy();
    expect(changedFields(services)).toEqual([]);
    expect(within(screen.getByRole("table", { name: "Panels" })).queryByText("(new)")).toBeNull();
    expect(screen.getByText(/is the catalogue as it is now, after the decision\. It is not the value before the change\./)).toBeTruthy();
  });

  it("filters by op and marks lines approving would now refuse", async () => {
    const { user } = await openReview(catalogueRequest({ detail: { ...catalogueDetail, staleLines: [{ line: 1, code: "changed_since_proposed" }] } }));
    expect(await screen.findByText("Line 1: it has changed since this was proposed.")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Services" })).getByText(/Would be refused/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Show"), "PRICE_LIST_CREATE");
    expect(screen.queryByRole("table", { name: "Services" })).toBeNull();
    expect(screen.getByRole("table", { name: "Panels" })).toBeTruthy();
  });
});
