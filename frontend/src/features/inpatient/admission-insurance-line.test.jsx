// @vitest-environment jsdom
// The admission page shows the insurance claim's status with a link to the case (slice 27, E7), only to a reader of billing.insurance.read.
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { ADMISSION_ID, admission, uuid } from "./test-fixtures.js";

const CASE_ID = uuid("c7");
const insurance = { caseId: CASE_ID, status: "PREAUTH_SENT", statusText: "Waiting for the payer's pre-authorisation", payer: { name: "Zqtpa panel" }, flags: [], nextStep: { text: "x" }, approvedPaise: null, finalApprovedPaise: null, payerPaysPaise: null, patientPaysPaise: null };

async function open(codes) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /inpatient/admissions/${ADMISSION_ID}`]: { body: { admission: admission() } },
    [`GET /billing/admissions/${ADMISSION_ID}/insurance`]: { body: { insurance } },
  });
  renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}` });
  await screen.findByText("Payer");
  return api;
}

describe("the insurance line of the admission page", () => {
  it("shows the status and links to the claim for a reader of insurance", async () => {
    await open(["inpatient.admission.read", "billing.insurance.read"]);
    const link = await screen.findByRole("link", { name: "Open the claim" });
    expect(link.getAttribute("href")).toBe(`/billing/insurance/${CASE_ID}`);
    expect(document.body.textContent).toContain("Waiting for the payer's pre-authorisation");
  });

  it("asks and shows nothing without billing.insurance.read", async () => {
    const api = await open(["inpatient.admission.read"]);
    expect(screen.queryByRole("link", { name: "Open the claim" })).toBeNull();
    expect(api.calls.some((c) => c.path.endsWith("/insurance"))).toBe(false);
  });
});
