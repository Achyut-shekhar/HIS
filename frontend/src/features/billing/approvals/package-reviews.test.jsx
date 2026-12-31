// @vitest-environment jsdom
// What an approver reads for a payer change, a package change and a package attach or remove (slice 27): who and what, the numbers as the server
// sends them, what approving does, and the warning that approving would now be refused. Money is shown through the shared formatter.
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { approvalSummary, HASH, uuid } from "../test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = uuid("a1");
const APPROVER = ["billing.payer.change.approve", "billing.package.change.approve", "billing.package.attach.approve"];
const PATIENT = { id: uuid("e5"), uhid: "2601000001", fullName: "Qwertyu Asdfghj" };

async function openReview(request) {
  mockApi({ "GET /auth/me": me(APPROVER), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
  renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
}

describe("PayerChangeReview", () => {
  const change = (over = {}) => ({ reason: "The panel confirmed cover today", admission: { id: uuid("ad1"), ipNo: "IP-2627-000001", status: "IN_WARD", patient: PATIENT }, from: { name: "Cash", payerType: "CASH" }, to: { name: "Zqtpa panel", payerType: "TPA" }, ...over });

  it("shows the patient, the payer now and proposed, the reason and what approving does", async () => {
    await openReview(approvalSummary({ kind: "billing.payer_change", title: "Change of payer", detail: { payerChange: change(), stale: null } }));
    expect(await screen.findByText("IP-2627-000001")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Payer now: Cash");
    expect(body).toContain("Zqtpa panel (TPA)");
    expect(body).toContain("The panel confirmed cover today");
    expect(body).toContain("Charges already posted keep their prices");
  });

  it("says approving would now be refused, with the reason, while waiting", async () => {
    await openReview(approvalSummary({ kind: "billing.payer_change", title: "Change of payer", detail: { stale: "CHARGES_POSTED", payerChange: change() } }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
    expect(screen.getByText(/A charge is already posted for this stay/)).toBeTruthy();
  });

  it("shows no decision text on a decided request", async () => {
    await openReview(approvalSummary({ kind: "billing.payer_change", title: "Change of payer", status: "APPROVED", detail: { payerChange: change(), stale: null } }));
    await screen.findByText("IP-2627-000001");
    expect(screen.queryByText(/Charges already posted keep their prices/)).toBeNull();
  });
});

describe("PackageAttachReview", () => {
  const attach = (over = {}) => ({
    operation: "ATTACH",
    admission: { id: uuid("ad1"), ipNo: "IP-2627-000001", status: "IN_WARD", patient: PATIENT },
    package: { code: "ZQ-KNEE", name: "Zq knee package" },
    versionNo: 2,
    priceList: { id: uuid("p2"), name: "Zqtpa panel" },
    pricePaise: 8500000,
    bedDays: 5,
    bedClass: "PRIVATE",
    inclusions: [{ id: uuid("9c2"), kind: "SERVICE", serviceCode: "ZQ-LAB", serviceName: "Zqlab blood count", category: null, limit: 3 }],
    reason: "The family chose the package",
    ...over,
  });

  it("shows the package, version, price, bed days and inclusions of an attach", async () => {
    await openReview(approvalSummary({ kind: "billing.package_attach", title: "Package on an admission", detail: { packageProposal: attach(), stale: null } }));
    expect(await screen.findByText(/Zq knee package \(ZQ-KNEE\), version 2/)).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("What: Attach package");
    expect(body).toContain("₹85,000.00");
    expect(body).toContain("5 in Private or a lower class");
    expect(body).toContain("Zqlab blood count (ZQ-LAB), up to 3");
    expect(body).toContain("freezes this price");
  });

  it("reads the bed days, bed class and inclusions from the nested version the server sends", async () => {
    const { bedDays: _d, bedClass: _c, inclusions, ...flat } = attach();
    const withVersion = { ...flat, version: { bedDays: 4, bedClass: "GENERAL", exclusionsNote: null, inclusions } };
    await openReview(approvalSummary({ kind: "billing.package_attach", title: "Package on an admission", detail: { packageProposal: withVersion, stale: null } }));
    await screen.findByText(/Zq knee package \(ZQ-KNEE\)/);
    const body = document.body.textContent;
    expect(body).toContain("4 in General or a lower class");
    expect(body).toContain("Zqlab blood count (ZQ-LAB), up to 3");
  });

  it("says a removal returns every line to its own price", async () => {
    await openReview(approvalSummary({ kind: "billing.package_attach", title: "Package on an admission", detail: { packageProposal: attach({ operation: "REMOVE", pricePaise: null, inclusions: [] }), stale: null } }));
    await screen.findByText("IP-2627-000001");
    expect(document.body.textContent).toContain("What: Remove package");
    expect(screen.getByText(/every line goes back to its own price/)).toBeTruthy();
  });
});

describe("PackageChangeReview", () => {
  it("shows a price for a payer with its dates", async () => {
    const change = { op: "PRICE_SET", package: { code: "ZQ-KNEE", name: "Zq knee package" }, price: { priceListId: uuid("p2"), priceListName: "Zqtpa panel", pricePaise: 9100025, validFrom: "2027-01-01", validTo: null }, reason: "Panel agreement for the new year" };
    await openReview(approvalSummary({ kind: "billing.package_change", title: "Package change", detail: { packageChange: change, stale: null } }));
    expect(await screen.findByText("Package price for a payer")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("₹91,000.25");
    expect(body).toContain("Zqtpa panel");
    expect(body).toContain("no end date");
  });

  it("shows a new package with its first version and inclusions as the proposer listed them", async () => {
    const change = {
      op: "PACKAGE_CREATE",
      code: "ZQ-NEW",
      name: "Zq new package",
      description: null,
      version: { validFrom: "2027-01-01", bedDays: 3, bedClass: "GENERAL", exclusionsNote: null, inclusions: [{ kind: "MEDICINES", limitPaise: 1200050 }, { kind: "SERVICE", serviceCode: "ZQ-LAB", quantityLimit: null }] },
      reason: "A new package for day surgery",
    };
    await openReview(approvalSummary({ kind: "billing.package_change", title: "Package change", detail: { packageChange: change, stale: null } }));
    expect(await screen.findByText("New package")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Zq new package (ZQ-NEW)");
    expect(body).toContain("Medicines and OT items, up to ₹12,000.50");
    expect(body).toContain("ZQ-LAB, no limit");
  });

  it("shows the old price in force next to the new one on a price change", async () => {
    const change = { op: "PRICE_SET", package: { code: "ZQ-KNEE", name: "Zq knee package" }, price: { priceListId: uuid("p2"), priceListName: "Zqtpa panel", pricePaise: 9100025, oldPricePaise: 8500000, validFrom: "2027-01-01", validTo: null }, reason: "Panel agreement for the new year" };
    await openReview(approvalSummary({ kind: "billing.package_change", title: "Package change", detail: { packageChange: change, stale: null } }));
    await screen.findByText("Zqtpa panel");
    expect(document.body.textContent).toContain("₹85,000.00");
    expect(document.body.textContent).toContain("₹91,000.25");
  });

  it("warns that approving would now be refused when another change was approved first", async () => {
    await openReview(approvalSummary({ kind: "billing.package_change", title: "Package change", detail: { stale: "PACKAGE_CHANGED", packageChange: { op: "PACKAGE_DEACTIVATE", package: { code: "ZQ-KNEE", name: "Zq knee package" }, reason: "No longer offered by the hospital" } } }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });
});

describe("the Reviews read the detail the server sends (BI-P2, BI-A1 to BI-A4)", () => {
  const server = { reason: "The family brought the panel card today", admission: { id: uuid("ad1"), ipNo: "IP-2627-000004", status: "IN_WARD", patient: PATIENT }, from: { id: uuid("p1"), name: "Cash (self-pay)", payerType: "CASH" }, to: { id: uuid("p2"), name: "Zqtpa panel", payerType: "TPA" } };

  it("a stale payer change names the server's refusal code, not the default", async () => {
    await openReview(approvalSummary({ kind: "billing.payer_change", title: "Change of payer", detail: { payerChange: server, stale: "INSURANCE_CASE_STARTED" } }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
    expect(document.body.textContent).not.toContain("A charge is already posted for this stay");
    expect(document.body.textContent).toContain("Qwertyu Asdfghj");
    expect(document.body.textContent).toContain("The family brought the panel card today");
  });

  it("the package attach shows the patient and the price list from admission and priceList", async () => {
    const proposal = { operation: "ATTACH", reason: "Chosen", admission: server.admission, package: { code: "ZQ-KNEE", name: "Zq knee package" }, versionNo: 2, priceList: { id: uuid("p2"), name: "Zqtpa panel" }, pricePaise: 8500000 };
    await openReview(approvalSummary({ kind: "billing.package_attach", title: "Package on an admission", detail: { packageProposal: proposal, stale: null } }));
    await screen.findByText("IP-2627-000004");
    const body = document.body.textContent;
    expect(body).toContain("Qwertyu Asdfghj");
    expect(body).toContain("Package price (Zqtpa panel)");
    expect(body).toContain("₹85,000.00");
  });
});
