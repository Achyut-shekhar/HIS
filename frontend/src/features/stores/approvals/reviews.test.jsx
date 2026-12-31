// @vitest-environment jsdom
// What an approver reads for a rate contract, a change to a purchase approval limit and a non-formulary medicine request (slice 29). The Review components
// are fed the describe shapes documented in their headers (the shapes the backend's kinds send); the approvals page is the real route, the API faked at fetch().
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { approvalSummary, HASH, uuid } from "../../billing/test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = uuid("a1");

async function openReview(request, codes) {
  mockApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
  renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
}

describe("RateContractReview", () => {
  const summary = (detail, over = {}) => approvalSummary({ kind: "pharmacy.rate_contract", title: "Rate contract", detail, ...over });
  const create = (over = {}) => ({
    contractChange: {
      op: "CREATE",
      vendor: { id: uuid("d1"), name: "Zq Vendor One" },
      item: { id: uuid("e1"), code: "ZQ-PARA", name: "Zq Paracetamol 500", essential: true },
      packSize: 10,
      ratePackPaise: 12550,
      validFrom: "2026-12-23",
      validTo: null,
      note: "Better than last year",
      otherContracts: [{ vendorName: "Zq Vendor Two", packSize: 10, ratePackPaise: 13000 }],
      ...over,
    },
    stale: null,
  });

  it("shows the vendor, item, pack, rate, dates, note and what other vendors charge", async () => {
    await openReview(summary(create()), ["pharmacy.rate_contract.approve"]);
    expect(await screen.findByText("Zq Vendor One")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("New contract");
    expect(body).toContain("Zq Paracetamol 500");
    expect(body).toContain("Essential");
    expect(body).toContain("₹125.50");
    expect(body).toContain("No end");
    expect(body).toContain("Better than last year");
    expect(screen.getByRole("table", { name: "Other vendors' current contracts for this item" }).textContent).toContain("₹130.00");
    expect(body).toContain("Orders already approved keep their price");
  });

  it("shows the contract as it is and the proposed last day for an end, with no comparison table", async () => {
    await openReview(summary(create({ op: "END", endsOn: "2026-12-31", validFrom: "2026-11-01", otherContracts: [] })), ["pharmacy.rate_contract.approve"]);
    expect(await screen.findByText("End a contract")).toBeTruthy();
    expect(document.body.textContent).toContain("Last valid day proposed");
    expect(screen.queryByRole("table", { name: /Other vendors/ })).toBeNull();
  });

  it("says approving would be refused when the request is stale, and shows no decision text once decided", async () => {
    await openReview(summary({ ...create(), stale: "contract_changed" }), ["pharmacy.rate_contract.approve"]);
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });

  it("shows no decision text on a decided request", async () => {
    await openReview(summary(create(), { status: "APPROVED" }), ["pharmacy.rate_contract.approve"]);
    await screen.findByText("Zq Vendor One");
    expect(screen.queryByText(/Orders already approved keep their price/)).toBeNull();
  });
});

describe("PurchaseLimitChangeReview", () => {
  const summary = (detail, over = {}) => approvalSummary({ kind: "pharmacy.approval_limit_change", title: "Purchase approval limit change", detail, ...over });
  const change = (over = {}) => ({
    limitChange: {
      role: { code: "materials_manager", name: "Materials manager" },
      roleCode: "materials_manager",
      roleName: "Materials manager",
      scope: "PURCHASE_ORDER",
      currentExists: true,
      currentMaxPaise: 20000000,
      proposedMaxPaise: 30000000,
      validFrom: "2026-12-23",
      reason: "Raise for the new financial year",
      ...over,
    },
    stale: null,
  });

  it("shows the role, what it covers, the limit now and proposed, the start day and the reason", async () => {
    await openReview(summary(change()), ["pharmacy.approval_limit.change.approve"]);
    expect(await screen.findByText("Materials manager")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Purchase order");
    expect(body).toContain("Up to ₹2,00,000.00");
    expect(body).toContain("Up to ₹3,00,000.00");
    expect(body).toContain("Raise for the new financial year");
    expect(body).toContain("Starts on");
  });

  it("shows no limit as words, and a role without a row as cannot approve yet", async () => {
    await openReview(summary(change({ currentExists: false, currentMaxPaise: null, proposedMaxPaise: null, scope: "STOCK_ADJUSTMENT" })), ["pharmacy.approval_limit.change.approve"]);
    expect(await screen.findByText(/None \(the role cannot approve this yet\)/)).toBeTruthy();
    expect(document.body.textContent).toContain("No limit");
    expect(document.body.textContent).toContain("Stock adjustment");
  });

  it("warns when another change was approved since", async () => {
    await openReview(summary({ ...change(), stale: "limit_changed" }), ["pharmacy.approval_limit.change.approve"]);
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });
});

describe("NonFormularyUseReview", () => {
  const summary = (detail, over = {}) => approvalSummary({ kind: "pharmacy.non_formulary_use", title: "Non-formulary medicine", detail, ...over });
  const useDetail = (over = {}) => ({
    use: {
      id: uuid("f1"),
      status: "PENDING",
      item: { id: uuid("e2"), code: "ZQ-NF1", name: "Zq Notinformulary" },
      reason: "Allergic to every formulary alternative",
      encounter: { kind: "ADMISSION" },
      patient: { uhid: "2601000001", fullName: "Qwertyu Asdfghj" },
      requestedBy: { fullName: "Dr Zqone" },
      requestedAt: "2026-12-20T05:00:00.000Z",
      validThrough: null,
      ...over,
    },
    stale: null,
  });

  it("shows the medicine, the patient, the encounter, the doctor and the clinical reason, and what approval lets happen", async () => {
    await openReview(summary(useDetail()), ["pharmacy.non_formulary.approve"]);
    expect(await screen.findByText(/Zq Notinformulary/)).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Qwertyu Asdfghj");
    expect(body).toContain("2601000001");
    expect(body).toContain("An admission");
    expect(body).toContain("Dr Zqone");
    expect(body).toContain("Allergic to every formulary alternative");
    expect(body).toContain("until the admission ends or 30 days pass");
    expect(body).toContain("still run");
  });

  it("shows how long a decided approval lasts, and no decision text", async () => {
    await openReview(summary(useDetail({ status: "APPROVED", validThrough: "2027-01-19" }), { status: "APPROVED" }), ["pharmacy.non_formulary.approve"]);
    await screen.findByText(/Zq Notinformulary/);
    expect(document.body.textContent).toContain("Valid through");
    expect(screen.queryByText(/Approving lets this medicine/)).toBeNull();
  });

  it("warns when the request cannot be approved any more", async () => {
    await openReview(summary({ ...useDetail(), stale: "encounter_ended" }), ["pharmacy.non_formulary.approve"]);
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });
});
