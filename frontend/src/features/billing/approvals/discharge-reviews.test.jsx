// @vitest-environment jsdom
// What an approver reads for a discharge credit (slice 24), and the refund review's discharge case (a deposit left over after the final bill).
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { approvalSummary, HASH, uuid } from "../test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = uuid("a1");
const APPROVER = ["billing.discharge_credit.approve", "billing.refund.approve", "billing.refund.read"];
const PATIENT = { id: uuid("e5"), uhid: "2601000001", fullName: "Qwertyu Asdfghj" };

async function openReview(request) {
  mockApi({ "GET /auth/me": me(APPROVER), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: request.title });
  return app;
}

describe("DischargeCreditReview", () => {
  const credit = (over = {}) => ({ patient: PATIENT, ipNo: "IP-2627-000001", finalBill: { number: "FB-2627-000007" }, amountPaise: 45000, payer: { kind: "PANEL", priceList: { name: "Zq TPA" } }, reason: "PAYER_WILL_PAY", payerReference: "AUTH-7781", note: null, ...over });

  it("shows the bill number, the amount due, the payer, the reason and the payer's reference", async () => {
    await openReview(approvalSummary({ kind: "billing.discharge_credit", title: "Discharge credit", detail: { credit: credit() } }));
    expect(await screen.findByText("FB-2627-000007")).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("₹450.00");
    expect(body).toContain("Panel (Zq TPA)");
    expect(body).toContain("Payer will pay");
    expect(body).toContain("AUTH-7781");
    expect(body).toContain("IP-2627-000001");
    expect(body).toContain("No money is taken");
  });

  it("shows the note for dues accepted, and says approving would be refused once the bill was made again", async () => {
    await openReview(
      approvalSummary({ kind: "billing.discharge_credit", title: "Discharge credit", detail: { stale: true, credit: credit({ reason: "DUES_ACCEPTED", payerReference: null, note: "Family cannot pay, hospital accepts the dues", payer: { kind: "CASH" } }) } }),
    );
    expect(await screen.findByText("Dues accepted")).toBeTruthy();
    expect(screen.getByText(/Family cannot pay, hospital accepts the dues/)).toBeTruthy();
    expect(screen.getByText("Approving would now be refused")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Payer's approval reference");
  });

  it("shows no decision text on a decided request", async () => {
    await openReview(approvalSummary({ kind: "billing.discharge_credit", title: "Discharge credit", status: "APPROVED", detail: { credit: credit() } }));
    await screen.findByText("FB-2627-000007");
    expect(screen.queryByText(/No money is taken/)).toBeNull();
  });
});

describe("RefundReview for the deposit left over after a final bill", () => {
  it("names the final bill and explains the split, not the cancelled-admission text", async () => {
    const refund = { kind: "DEPOSIT", patient: PATIENT, depositReceipt: { number: "RC-2627-000010", admissionNo: "IP-2627-000001" }, finalBill: { number: "FB-2627-000007" }, amountPaise: 20000, reason: { code: "OTHER" }, note: null };
    await openReview(approvalSummary({ kind: "billing.refund", title: "Refund", detail: { refund } }));
    expect(await screen.findByText("FB-2627-000007")).toBeTruthy();
    expect(screen.getByText(/deposit left over after the final bill/)).toBeTruthy();
    expect(screen.queryByText(/whole deposit of an admission that was cancelled/)).toBeNull();
  });

  it("detects the discharge case from finalBillId when the answer carries no bill number", async () => {
    const refund = { kind: "DEPOSIT", patient: PATIENT, depositReceipt: { number: "RC-2627-000010", admissionNo: "IP-2627-000001" }, finalBillId: uuid("f1"), amountPaise: 20000, reason: { code: "DISCHARGE_EXCESS" }, note: null };
    await openReview(approvalSummary({ kind: "billing.refund", title: "Refund", detail: { refund } }));
    expect(await screen.findByText(/deposit left over after the final bill/)).toBeTruthy();
    expect(screen.queryByText(/whole deposit of an admission that was cancelled/)).toBeNull();
  });

  it("keeps the cancelled-admission text for a deposit refund with no final bill", async () => {
    const refund = { kind: "DEPOSIT", patient: PATIENT, depositReceipt: { number: "RC-2627-000010", admissionNo: "IP-2627-000001" }, amountPaise: 100000, reason: { code: "OTHER" }, note: null };
    await openReview(approvalSummary({ kind: "billing.refund", title: "Refund", detail: { refund } }));
    expect(await screen.findByText(/whole deposit of an admission that was cancelled/)).toBeTruthy();
  });
});
