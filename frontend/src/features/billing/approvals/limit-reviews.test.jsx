// @vitest-environment jsdom
// What an approver reads for an inpatient concession and an approval limit change (slice 28), the claim close with deductions, and what the approvals
// screens say above the decider's limit: the badge, and the refusal of a decision (403 above_approval_limit) in words. The Review components are fed the
// describe shapes as documented in their headers; the summary is parsed through the shared words only (the engine's own shape is the approvals contract).
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";
import { BlockedBadge } from "../../platform/approvals/RequestStatus.jsx";
import { approvalSummary, HASH, uuid } from "../test-fixtures.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = uuid("a1");
const PATIENT = { id: uuid("e5"), uhid: "2601000001", fullName: "Qwertyu Asdfghj" };
const MS = ["billing.concession.approve", "billing.concession.read", "billing.approval_limit.change.approve", "billing.claim.close.approve", "billing.insurance.read"];

async function openReview(request, { codes = MS, routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } }, ...routes });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
  return { api, ...app };
}

describe("ConcessionReview", () => {
  // The shape concession.kind.js describe sends: the concession, the admission, a top-level position and limitAmountPaise (this amount plus the ones already approved).
  const concession = (over = {}) => ({
    concession: { id: uuid("c1"), status: "PENDING", amountPaise: 150000, reasonCode: "FINANCIAL_HARDSHIP", reasonName: "Financial hardship", note: "Family of a farmer", ...over.concession },
    admission: { id: uuid("d1"), ipNo: "IP-2627-000001", patient: { fullName: PATIENT.fullName, uhid: PATIENT.uhid }, payerName: "Cash", ...over.admission },
    position: { known: true, duePaise: 400000, payerPaysPaise: 0, patientPaysPaise: 400000, maxConcessionPaise: 400000, ...over.position },
    limitAmountPaise: 250000,
    stale: null,
    ...over.top,
  });
  const summary = (over = {}) => approvalSummary({ kind: "billing.ip_concession", title: "Inpatient concession", ...over });

  it("shows the amount, what was already approved on the admission, what the patient owes, the reason and the note", async () => {
    await openReview(summary({ detail: concession() }));
    expect(await screen.findByText("IP-2627-000001")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Qwertyu Asdfghj");
    expect(body).toContain("Payer: Cash");
    expect(body).toContain("₹1,500.00");
    expect(body).toContain("Concessions already approved on this admission: ₹1,000.00");
    expect(body).toContain("The patient owes now: ₹4,000.00");
    expect(body).toContain("Financial hardship");
    expect(body).toContain("Family of a farmer");
    expect(body).toContain("It does not change what the package or the payer covers");
  });

  it("an insured stay shows the payer's part", async () => {
    await openReview(summary({ detail: concession({ admission: { payerName: "Zq TPA" }, position: { payerPaysPaise: 250000, patientPaysPaise: 150000 } }) }));
    expect(await screen.findByText("Zq TPA")).toBeTruthy();
    expect(document.body.textContent).toContain("The payer pays: ₹2,500.00");
  });

  it("says approving would be refused when the bill no longer allows it", async () => {
    await openReview(summary({ detail: concession({ top: { stale: "MORE_THAN_PATIENT_PART" } }) }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
    expect(screen.getByText(/The concession is more than the patient's part/)).toBeTruthy();
  });

  it("shows no decision text on a decided request", async () => {
    await openReview(summary({ status: "APPROVED", detail: concession() }));
    await screen.findByText("IP-2627-000001");
    expect(screen.queryByText(/It does not change what the package/)).toBeNull();
  });

  it("above the decider's limit: the badge says so, and a refused decision (approve or reject) says it in words with the amounts", async () => {
    const refusal = json(403, { code: "above_approval_limit", title: "x", limitPaise: 2500000, amountPaise: 3000000 });
    const { api, user } = await openReview(summary({ blockedBy: "above_your_limit", canDecide: true, detail: concession() }), { routes: { [`POST /approvals/${ID}/approve`]: refusal } });
    expect(screen.getAllByText(ABOVE_YOUR_LIMIT_TEXT).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/above your approval limit, so you can neither approve nor reject it/)).toBeTruthy();
    expect(alert.textContent).toContain("This request is for ₹30,000.00; your limit is ₹25,000.00.");
    expect(api.to("POST", `/approvals/${ID}/approve`)).toHaveLength(1);
  });
});

describe("ApprovalLimitChangeReview", () => {
  const change = (over = {}) => ({ role: { code: "billing_head", name: "Billing head" }, scope: "CONCESSION", currentExists: true, currentMaxPaise: 2500000, proposedMaxPaise: 5000000, reason: "More concessions are needed in the winter", ...over });
  const summary = (over = {}) => approvalSummary({ kind: "billing.approval_limit_change", title: "Approval limit change", ...over });

  it("shows the role, what it covers, the limit now and the limit proposed", async () => {
    await openReview(summary({ detail: { limitChange: change() } }));
    expect(await screen.findByText("Billing head")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("Inpatient concession");
    expect(body).toContain("Limit now: Up to ₹25,000.00");
    expect(body).toContain("Limit proposed: Up to ₹50,000.00");
    expect(body).toContain("More concessions are needed in the winter");
  });

  it("says No limit for a null limit, and 'none' for a role with no row yet", async () => {
    await openReview(summary({ detail: { limitChange: change({ currentExists: false, currentMaxPaise: null, proposedMaxPaise: null }) } }));
    expect(await screen.findByText(/None \(the role cannot approve this yet\)/)).toBeTruthy();
    expect(document.body.textContent).toContain("Limit proposed: No limit");
  });

  it("warns when another change was approved since", async () => {
    await openReview(summary({ detail: { stale: true, limitChange: change() } }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });
});

describe("ClaimCloseReview with deductions", () => {
  const claim = { patient: PATIENT, ipNo: "IP-2627-000001", payer: { name: "Zq TPA" }, creditPaise: 100000, paymentsPaise: 85000, deductionsPaise: 15000, writeOffPaise: 0, reason: "The payer deducted the non-payable items", deductions: [{ recordedAt: "2026-12-18T05:00:00.000Z", reason: "NON_PAYABLE_ITEM", amountPaise: 10000 }, { receivedOn: "2026-12-19", reason: "OTHER", amountPaise: 5000 }] };
  it("lists each deduction with its reason, and counts write-off plus deductions against the limit", async () => {
    await openReview(approvalSummary({ kind: "billing.claim_close", title: "Claim write-off", detail: { claimClose: claim } }));
    const table = await screen.findByRole("table", { name: "Deductions" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain("₹100.00");
    expect(table.textContent).toContain("₹50.00");
    expect(within(table).getAllByRole("row").slice(1).every((row) => !row.textContent.startsWith("-"))).toBe(true);
    expect(table.textContent).toContain("19 Dec 2026");
    expect(document.body.textContent).toContain("Amount to write off: ₹0.00");
    expect(document.body.textContent).toContain("Counted against the approval limit (write-off and every deduction): ₹150.00");
  });
});

describe("BlockedBadge for slice 28", () => {
  it.each([
    ["above_your_limit", ABOVE_YOUR_LIMIT_TEXT],
    ["limit_changed", "Cannot be approved: the limit changed since"],
    ["concession_stale", "Cannot be approved: the bill has changed"],
  ])("%s is in words", (code, words) => {
    render(
      <MantineProvider>
        <BlockedBadge blockedBy={code} />
      </MantineProvider>,
    );
    expect(screen.getByText(words)).toBeTruthy();
  });
});
