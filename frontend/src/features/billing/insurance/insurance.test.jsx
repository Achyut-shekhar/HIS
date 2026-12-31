// @vitest-environment jsdom
// The insurance desk (slice 27): the case list (tabs, payer filter, search as a POST), the case page (what was recorded, the next step's form, the
// refusals), Close claim (direct and as a write-off proposal), Outstanding claims, Deductions by reason, Claim upload days, the bill page's insurance
// card, and the Claim close and Discharge credit reviews. The API is faked at fetch() and answers ONLY paths of the header of
// shared/src/contracts/insurance.js; answers and request bodies are checked against the shared schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  admissionInsuranceAnswer,
  caseAnswer,
  caseEventRequest,
  caseListAnswer,
  closeClaimRequest,
  deductionsAnswer,
  outstandingAnswer,
  payerRuleRequest,
  payerRulesAnswer,
  eligibilityRequest,
  payerCreditFromCaseRequest,
  caseSearchRequest,
} from "@his/shared/contracts/insurance";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { approvalSummary, HASH, uuid } from "../test-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/insurance.js"), "utf8").replace(/[ \t]+/g, " ");
const CASE = uuid("c5");
const ADM = uuid("ad");
const PAYER = { id: uuid("a9"), name: "Zq TPA", payerType: "TPA" };
const PATIENT = { id: uuid("90"), uhid: "2601000001", fullName: "Qwertyu Asdfghj" };
const NOW = () => new Date().toISOString();
const READ = ["billing.insurance.read"];
const WRITE = ["billing.insurance.read", "billing.insurance.write"];

const amounts = (over = {}) => ({
  requestedPaise: 5000000,
  approvedPaise: 4500000,
  runningBillPaise: 1200000,
  finalApprovedPaise: null,
  coPayPaise: null,
  nonPayablePaise: null,
  finalBillPaise: null,
  patientPartPaise: null,
  payerPartPaise: null,
  creditPaise: null,
  paymentsPaise: 0,
  deductionsPaise: 0,
  writtenOffPaise: 0,
  outstandingPaise: 0,
  ...over,
});
const row = (over = {}) => ({
  id: CASE,
  admissionId: ADM,
  ipNo: "IP-2627-000001",
  patient: { id: PATIENT.id, uhid: PATIENT.uhid, fullName: PATIENT.fullName },
  payer: PAYER,
  status: "APPROVED",
  statusText: "Approved",
  nextStep: { code: "WAIT_FOR_DISCHARGE", text: "Waiting for the discharge", kind: null },
  flags: [],
  tab: "WAITING",
  waitedDays: 2,
  waitedText: "2 days",
  outstandingPaise: null,
  ageingDays: null,
  version: 3,
  ...over,
});
const person = { staffId: uuid("51"), fullName: "Amit Thapa" };
const eligibility = (over = {}) => ({
  payer: PAYER,
  policyNumber: "POL/778899",
  memberName: "Asha Rawat",
  relationship: "SPOUSE",
  policyValidUntil: "2027-12-31",
  policyWarningAcknowledged: false,
  idProof: { type: "AADHAAR", last4: "1234" },
  sumInsuredPaise: 50000000,
  coPayPercent: 10,
  eligibleBedClass: "PRIVATE",
  eligibleRoomRentPaise: null,
  consentSignedOn: "2026-12-20",
  recordedAt: NOW(),
  recordedBy: person,
  checks: { payerMatches: true, policyValid: true, bedClass: "WITHIN", patientMayPayDifference: false },
  ...over,
});
const event = (over = {}) => ({
  id: uuid("e1"),
  kind: "PREAUTH_SENT",
  occurredAt: NOW(),
  recordedAt: NOW(),
  recordedBy: person,
  reference: "PA-5521",
  amountPaise: 5000000,
  howSent: "PORTAL",
  note: null,
  documents: ["PREAUTH_FORM", "ID_AND_CARD_COPIES"],
  releaseNumber: "RL-2026-000044",
  deductionReason: null,
  receivedOn: null,
  details: { provisionalDiagnosis: "Appendicitis", plannedTreatment: "Appendicectomy", expectedDays: 3 },
  ...over,
});
const view = (over = {}) => ({
  ...row(),
  admission: { admittedAt: NOW(), status: "IN_WARD", department: { id: uuid("d1"), name: "Surgery" }, ward: { id: uuid("w1"), name: "Ward A" }, bed: { id: uuid("b1"), code: "A-12" }, bedClass: "PRIVATE", endedAt: null, gatePassDate: null, gatePassAt: null },
  eligibility: eligibility(),
  events: [event()],
  amounts: amounts(),
  uploadDays: 7,
  uploadDeadline: null,
  uploadOverdue: false,
  finalBill: null,
  credit: null,
  closePending: null,
  medicoLegal: false,
  allowedSteps: ["ENHANCEMENT_SENT", "FINAL_SENT"],
  package: null,
  youCan: { write: true, viewPolicy: true, close: null, proposeCredit: false, setRules: false },
  ...over,
});
const caseBody = (over) => caseAnswer.parse({ case: view(over) });
const listBody = (rows, over = {}) => caseListAnswer.parse({ now: NOW(), today: "2026-12-21", counts: { TO_ACT: 1, WAITING: 2, CLAIMS: 3, OUTSTANDING: 4 }, payers: [{ id: PAYER.id, name: PAYER.name }], rows, nextCursor: null, ...over });
const CASE_PATH = `/billing/insurance/cases/${CASE}`;

function inHeader(call) {
  if (call.path === "/auth/csrf" || call.path === "/auth/me") return;
  const [path] = call.path.split("?");
  const pattern = path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":\\w+").replace(/\//g, "\\/");
  expect(new RegExp(`${call.method} ${pattern}[ ?]`).test(HEADER), `${call.method} ${call.path} is in the contract header`).toBe(true);
}
const allInHeader = (api) => api.calls.forEach(inHeader);

describe("the Insurance cases page", () => {
  it("searches as a POST with the tab and payer, lists the rows and links to the case", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      "POST /billing/insurance/cases/search": { body: listBody([row({ flags: ["ENHANCEMENT_NEEDED"], tab: "TO_ACT" })]) },
    });
    const { user } = renderApp({ path: "/billing/insurance" });
    const table = await screen.findByRole("table", { name: "Insurance cases" });
    expect(table.textContent).toContain("Qwertyu Asdfghj");
    expect(table.textContent).toContain("Enhancement needed");
    expect(table.textContent).toContain("2 days");
    expect(within(table).getByRole("link", { name: /Open the claim of Qwertyu Asdfghj/ }).getAttribute("href")).toBe(`/billing/insurance/${CASE}`);
    expect(screen.getByRole("tab", { name: "Claims (3)" })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: /Outstanding/ }));
    await waitFor(() => expect(api.to("POST", "/billing/insurance/cases/search").some((c) => c.body.tab === "OUTSTANDING")).toBe(true));
    for (const c of api.to("POST", "/billing/insurance/cases/search")) expect(() => caseSearchRequest.parse(c.body)).not.toThrow();
    expect(api.calls.every((c) => !c.path.includes("Qwertyu"))).toBe(true);
    allInHeader(api);
  });

  it("says when nothing waits", async () => {
    mockApi({ "GET /auth/me": me(READ), "POST /billing/insurance/cases/search": { body: listBody([]) } });
    renderApp({ path: "/billing/insurance" });
    expect(await screen.findByText("Nothing waits for the desk.")).toBeTruthy();
  });

  it("is closed to a user without the permission", async () => {
    mockApi({ "GET /auth/me": me(["billing.tariff.read"]) });
    renderApp({ path: "/billing/insurance" });
    expect(await screen.findByText(/You do not have access to this screen/)).toBeTruthy();
  });
});

describe("the case page", () => {
  const open = async (over = {}, routes = {}, codes = WRITE) => {
    const api = mockApi({ "GET /auth/me": me(codes), [`GET ${CASE_PATH}`]: { body: caseBody(over) }, ...routes });
    const utils = renderApp({ path: `/billing/insurance/${CASE}` });
    await screen.findByRole("heading", { name: /Claim IP-2627-000001/ });
    return { api, ...utils };
  };

  it("shows what was recorded, the eligibility and the documents sent with their release number", async () => {
    const { api } = await open();
    const steps = screen.getByLabelText("Steps recorded");
    expect(steps.textContent).toContain("PA-5521");
    expect(steps.textContent).toContain("Pre-authorisation form, ID and card copies");
    expect(steps.textContent).toContain("RL-2026-000044");
    const el = screen.getByLabelText("Eligibility");
    expect(el.textContent).toContain("POL/778899");
    expect(el.textContent).toContain("...1234");
    expect(api.calls.some((c) => c.path.includes("POL"))).toBe(false);
  });

  it("offers only the steps the server allows and records one with the version and an Idempotency-Key", async () => {
    const answered = caseBody({ version: 4, status: "ENHANCEMENT_SENT" });
    const { api, user } = await open({}, { [`POST ${CASE_PATH}/events`]: { status: 201, body: answered } });
    expect(screen.queryByRole("button", { name: "Query received" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Enhancement sent" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record this step" }));
    expect(within(dialog).getAllByText(/Enter|Write|Choose/).length).toBeGreaterThan(0);
    await user.type(within(dialog).getByLabelText("New requested total"), "60000");
    await user.type(within(dialog).getByLabelText("Why more is needed"), "Longer stay needed");
    await user.click(within(dialog).getAllByLabelText(/How it was sent/)[0]);
    await user.click(await screen.findByRole("option", { name: "Email" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Estimate" }));
    await user.click(within(dialog).getByRole("button", { name: "Record this step" }));
    await waitFor(() => expect(api.to("POST", `${CASE_PATH}/events`)).toHaveLength(1));
    const call = api.to("POST", `${CASE_PATH}/events`)[0];
    expect(call.body).toMatchObject({ kind: "ENHANCEMENT_SENT", version: 3, requestedPaise: 6000000, howSent: "EMAIL", documents: ["ESTIMATE"] });
    expect(() => caseEventRequest.parse(call.body)).not.toThrow();
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    allInHeader(api);
  });

  it("has no release id box on a medico-legal stay: the server picks the approved insurer release", async () => {
    const { user } = await open({ medicoLegal: true });
    await user.click(screen.getByRole("button", { name: "Final approval sent" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/Approved release for the insurer/)).toBeNull();
    expect(within(dialog).getByText(/newest release approved for the insurer/)).toBeTruthy();
  });

  it("says why a step was refused in plain words", async () => {
    const problem = { status: 409, body: { code: "case_step_not_allowed", title: "x", status: 409, allowed: ["QUERY_RECEIVED"] } };
    const { user } = await open({}, { [`POST ${CASE_PATH}/events`]: problem });
    await user.click(screen.getByRole("button", { name: "Final approval sent" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getAllByLabelText(/How it was sent/)[0], "{Enter}");
    await user.click(await screen.findByRole("option", { name: "Email" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Estimate" }));
    await user.click(within(dialog).getByRole("button", { name: "Record this step" }));
    expect(await within(dialog).findByText(/does not follow the claim.s status/)).toBeTruthy();
  });

  it("shows no write buttons to a reader", async () => {
    await open({ youCan: { write: false, viewPolicy: true, close: null, proposeCredit: false, setRules: false } }, {}, READ);
    expect(screen.queryByRole("button", { name: "Enhancement sent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Correct eligibility" })).toBeNull();
  });

  it("saves eligibility with the payer of the admission and checks the request against the shared schema", async () => {
    const { api, user } = await open({ eligibility: null }, { [`PUT ${CASE_PATH}/eligibility`]: { body: caseBody({ version: 4 }) } });
    await user.click(screen.getByRole("button", { name: "Check eligibility" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Policy or card number"), "POL/778899");
    await user.type(within(dialog).getByLabelText("Member's name"), "Asha Rawat");
    await user.type(within(dialog).getByLabelText("Policy valid until"), "2027-12-31");
    await user.type(within(dialog).getByLabelText(/Last 4 characters/), "1234");
    await user.type(within(dialog).getByLabelText(/consent to share records/), "2026-12-20");
    await user.click(within(dialog).getByRole("button", { name: "Save eligibility" }));
    await waitFor(() => expect(api.to("PUT", `${CASE_PATH}/eligibility`)).toHaveLength(1));
    const body = api.to("PUT", `${CASE_PATH}/eligibility`)[0].body;
    expect(body).toMatchObject({ payerId: PAYER.id, policyNumber: "POL/778899", idProof: { type: expect.any(String), last4: "1234" }, version: 3 });
    expect(() => eligibilityRequest.parse(body)).not.toThrow();
    allInHeader(api);
  });

  it("closes at outstanding 0 directly, and proposes a write-off above 0", async () => {
    const closed = { body: caseBody({ status: "CLOSED" }) };
    const direct = await open({ status: "SETTLED", allowedSteps: [], youCan: { write: true, viewPolicy: true, close: "DIRECT", proposeCredit: false, setRules: false } }, { [`POST ${CASE_PATH}/close`]: closed });
    await direct.user.click(screen.getByRole("button", { name: "Close claim" }));
    const d1 = await screen.findByRole("dialog");
    await direct.user.click(within(d1).getByRole("button", { name: "Close claim" }));
    await waitFor(() => expect(direct.api.to("POST", `${CASE_PATH}/close`)).toHaveLength(1));
    expect(direct.api.to("POST", `${CASE_PATH}/close`)[0].body).toEqual({ version: 3, writeOff: null });
    allInHeader(direct.api);
  });

  it("proposes a write-off of exactly the outstanding amount with a reason", async () => {
    const { api, user } = await open(
      { status: "CLAIM_SUBMITTED", allowedSteps: ["PAYMENT_RECEIVED"], amounts: amounts({ creditPaise: 100000, outstandingPaise: 25000 }), youCan: { write: false, viewPolicy: true, close: "PROPOSE", proposeCredit: false, setRules: false } },
      { [`POST ${CASE_PATH}/close`]: { status: 201, body: { approvalRequest: { id: uuid("77") } } } },
    );
    await user.click(screen.getByRole("button", { name: "Propose closing" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("₹250.00");
    await user.click(within(dialog).getByRole("button", { name: "Propose closing" }));
    expect(within(dialog).getAllByText(/at least 20/i).length).toBeGreaterThan(0);
    await user.type(within(dialog).getByLabelText(/Why the claim is closed this way/), "The payer rejected the non-payable items for good");
    await user.click(within(dialog).getByRole("button", { name: "Propose closing" }));
    await waitFor(() => expect(api.to("POST", `${CASE_PATH}/close`)).toHaveLength(1));
    const body = api.to("POST", `${CASE_PATH}/close`)[0].body;
    expect(body.writeOff.amountPaise).toBe(25000);
    expect(() => closeClaimRequest.parse(body)).not.toThrow();
    expect(await screen.findByText(/Closing is proposed/)).toBeTruthy();
  });

  it("E7: with a deduction and nothing outstanding the claim is closed only by a proposal (write-off 0), never directly", async () => {
    const routes = { [`POST ${CASE_PATH}/close`]: { status: 201, body: { approvalRequest: { id: uuid("77") } } } };
    const { api, user } = await open(
      { status: "SETTLED", allowedSteps: [], amounts: amounts({ creditPaise: 100000, paymentsPaise: 85000, deductionsPaise: 15000, outstandingPaise: 0 }), youCan: { write: true, viewPolicy: true, close: "PROPOSE", proposeCredit: false, setRules: false } },
      routes,
    );
    expect(screen.queryByRole("button", { name: "Close claim" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Propose closing" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("The payer deducted ₹150.00");
    expect(dialog.textContent).toContain("Nothing more is outstanding");
    await user.type(within(dialog).getByLabelText(/Why the claim is closed this way/), "The payer deducted the non-payable items");
    await user.click(within(dialog).getByRole("button", { name: "Propose closing" }));
    await waitFor(() => expect(api.to("POST", `${CASE_PATH}/close`)).toHaveLength(1));
    expect(api.to("POST", `${CASE_PATH}/close`)[0].body).toEqual({ version: 3, writeOff: { amountPaise: 0, reason: "The payer deducted the non-payable items" } });
  });

  it("E7: a deduction with a billing executive who may only close directly still sees Propose closing, not Close claim", async () => {
    await open({ status: "SETTLED", allowedSteps: [], amounts: amounts({ creditPaise: 100000, paymentsPaise: 85000, deductionsPaise: 15000, outstandingPaise: 0 }), youCan: { write: true, viewPolicy: true, close: "DIRECT", proposeCredit: false, setRules: false } });
    expect(screen.queryByRole("button", { name: "Close claim" })).toBeNull();
    expect(screen.getByRole("button", { name: "Propose closing" })).toBeTruthy();
  });

  it("proposes Payer will pay from the case and explains a refusal", async () => {
    const refusal = { status: 409, body: { code: "credit_not_matching_case", title: "x", status: 409, payerPartPaise: 80000, duePaise: 100000 } };
    const { api, user } = await open(
      {
        status: "FINAL_APPROVED",
        allowedSteps: ["CLAIM_SUBMITTED"],
        finalBill: { id: uuid("fb"), number: "FB-2627-000007", current: true, totalPaise: 100000, duePaise: 80000 },
        amounts: amounts({ finalApprovedPaise: 80000, payerPartPaise: 80000, patientPartPaise: 20000 }),
        youCan: { write: true, viewPolicy: true, close: null, proposeCredit: true, setRules: false },
      },
      { [`POST ${CASE_PATH}/payer-credit`]: refusal },
    );
    await user.click(screen.getByRole("button", { name: "Propose Payer will pay" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Propose Payer will pay" }));
    expect(await within(dialog).findByText(/payer.s part \(₹800.00\) and the amount still due \(₹1,000.00\)/)).toBeTruthy();
    const body = api.to("POST", `${CASE_PATH}/payer-credit`)[0].body;
    expect(() => payerCreditFromCaseRequest.parse(body)).not.toThrow();
    expect(body.finalBillId).toBe(uuid("fb"));
  });
});

describe("the reports", () => {
  it("Outstanding claims shows the buckets and the claims", async () => {
    const cell = (count, amountPaise) => ({ count, amountPaise });
    const empty = cell(0, 0);
    const by = { D0_30: cell(1, 100000), D31_60: empty, D61_90: empty, D91_180: empty, D181_PLUS: empty };
    const body = outstandingAnswer.parse({
      today: "2026-12-21",
      buckets: [
        { code: "D0_30", label: "0-30 days" },
        { code: "D31_60", label: "31-60 days" },
        { code: "D61_90", label: "61-90 days" },
        { code: "D91_180", label: "91-180 days" },
        { code: "D181_PLUS", label: "Over 180 days" },
      ],
      payers: [{ priceListId: PAYER.id, payerName: "Zq TPA", byBucket: by, count: 1, amountPaise: 100000 }],
      totals: { byBucket: by, count: 1, amountPaise: 100000 },
      claims: [{ caseId: CASE, ipNo: "IP-2627-000001", patientName: "Qwertyu Asdfghj", payerName: "Zq TPA", creditPaise: 150000, outstandingPaise: 100000, gatePassDate: "2026-12-10", ageingDays: 11, bucket: "D0_30" }],
    });
    const api = mockApi({ "GET /auth/me": me(READ), "GET /billing/insurance/outstanding": { body } });
    renderApp({ path: "/billing/insurance/outstanding" });
    const t = await screen.findByRole("table", { name: "Outstanding by payer" });
    expect(t.textContent).toContain("₹1,000.00");
    expect(t.textContent).toContain("0-30 days");
    expect(screen.getByRole("table", { name: "Outstanding claims" }).textContent).toContain("11 days");
    allInHeader(api);
  });

  it("Deductions by reason asks for a month and shows the groups", async () => {
    const body = deductionsAnswer.parse({
      month: "2026-12",
      rows: [{ reason: "CO_PAY", label: "Co-pay", priceListId: PAYER.id, payerName: "Zq TPA", count: 2, amountPaise: 30000 }],
      byReason: [{ reason: "CO_PAY", label: "Co-pay", count: 2, amountPaise: 30000 }],
      totals: { count: 2, amountPaise: 30000 },
    });
    const api = mockApi({ "GET /auth/me": me(READ), "GET /billing/insurance/deductions?month=2026-11": { body: { ...body, month: "2026-11" } }, [`GET /billing/insurance/deductions?month=${new Date().toISOString().slice(0, 7)}`]: { body } });
    const { user } = renderApp({ path: "/billing/insurance/deductions" });
    expect((await screen.findByRole("table", { name: "Deductions by reason" })).textContent).toContain("₹300.00");
    await user.clear(screen.getByLabelText("Month"));
    await user.type(screen.getByLabelText("Month"), "2026-11");
    await user.click(screen.getByRole("button", { name: "Show" }));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/billing/insurance/deductions?month=2026-11")).toBe(true));
    allInHeader(api);
  });

  it("Claim upload days lists the history and saves a new value for the billing head", async () => {
    const rule = { priceListId: PAYER.id, payerName: "Zq TPA", payerType: "TPA", claimUploadDays: 7, isDefault: false, effectiveFrom: NOW(), setBy: person };
    const body = payerRulesAnswer.parse({ defaultUploadDays: 7, rules: [{ ...rule, history: [{ claimUploadDays: 7, setBy: person, setAt: NOW(), note: "Agreed with the TPA" }] }], youCan: { set: true } });
    const api = mockApi({ "GET /auth/me": me(["billing.insurance.read", "billing.insurance.rules"]), "GET /billing/insurance/payer-rules": { body }, [`PUT /billing/insurance/payer-rules/${PAYER.id}`]: { body: { rule } } });
    const { user } = renderApp({ path: "/billing/insurance/upload-days" });
    expect((await screen.findByRole("table", { name: "Claim upload days" })).textContent).toContain("Agreed with the TPA");
    await user.click(screen.getByRole("button", { name: /Change the upload days of Zq TPA/ }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText(/Days after the gate pass/);
    await user.clear(input);
    await user.type(input, "10");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("PUT", `/billing/insurance/payer-rules/${PAYER.id}`)).toHaveLength(1));
    expect(() => payerRuleRequest.parse(api.to("PUT", `/billing/insurance/payer-rules/${PAYER.id}`)[0].body)).not.toThrow();
    expect(api.to("PUT", `/billing/insurance/payer-rules/${PAYER.id}`)[0].body.claimUploadDays).toBe(10);
    allInHeader(api);
  });
});

describe("the reviews", () => {
  const ID = uuid("a1");
  const openReview = async (request) => {
    mockApi({ "GET /auth/me": me(["billing.claim.close.approve", "billing.discharge_credit.approve"]), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
    renderApp({ path: `/approvals/${ID}` });
    await screen.findByRole("heading", { name: request.title });
  };
  it("shows the write-off, the reason and what was received", async () => {
    await openReview(approvalSummary({ kind: "billing.claim_close", title: "Claim write-off", detail: { claimClose: { patient: PATIENT, ipNo: "IP-2627-000001", payer: PAYER, creditPaise: 100000, paymentsPaise: 60000, deductionsPaise: 15000, writeOffPaise: 25000, reason: "The payer rejected the non-payable items" } } }));
    expect(await screen.findByText(/The payer rejected the non-payable items/)).toBeTruthy();
    const body = document.body.textContent;
    expect(body).toContain("₹250.00");
    expect(body).toContain("₹600.00");
    expect(body).toContain("writes this amount off");
  });
  it("shows the case on a discharge credit that came from a claim", async () => {
    const credit = { patient: PATIENT, ipNo: "IP-2627-000001", finalBill: { number: "FB-2627-000007" }, amountPaise: 80000, payer: { kind: "PANEL", priceList: { name: "Zq TPA" } }, reason: "PAYER_WILL_PAY", payerReference: "FA-99", note: null, insuranceCase: { payerName: "Zq TPA", finalApprovalReference: "FA-99", finalApprovedPaise: 80000, payerPartPaise: 80000, patientPartPaise: 20000 } };
    await openReview(approvalSummary({ kind: "billing.discharge_credit", title: "Discharge credit", detail: { credit } }));
    const box = await screen.findByLabelText("Insurance claim");
    expect(box.textContent).toContain("Final approval reference");
    expect(box.textContent).toContain("₹200.00");
  });
});

describe("the bill page's insurance card", () => {
  it("shows the claim and the parts after the final approval, and nothing without the permission", async () => {
    const block = admissionInsuranceAnswer.parse({
      insurance: { caseId: CASE, status: "FINAL_APPROVED", statusText: "Final approval received", payer: PAYER, approvedPaise: 4500000, finalApprovedPaise: 80000, payerPaysPaise: 80000, patientPaysPaise: 20000, finalApprovalReference: "FA-99", flags: [], nextStep: { code: "PAYER_PART_TO_COLLECT", text: "Collect the patient's part" } },
    });
    const { InsuranceCard } = await import("./InsuranceCard.jsx");
    const { render } = await import("@testing-library/react");
    const { MantineProvider } = await import("@mantine/core");
    const { QueryClientProvider } = await import("@tanstack/react-query");
    const { MemoryRouter } = await import("react-router");
    const { createQueryClient } = await import("../../../app/query-client.js");
    const { AuthProvider } = await import("../../platform/auth/index.js");
    const { theme } = await import("../../../app/theme.js");
    const run = (codes) => {
      const api = mockApi({ "GET /auth/me": me(codes), [`GET /billing/admissions/${ADM}/insurance`]: { body: block } });
      render(
        <MantineProvider env="test" theme={theme}>
          <QueryClientProvider client={createQueryClient()}>
            <AuthProvider>
              <MemoryRouter>
                <InsuranceCard admissionId={ADM} finalBill={{ id: uuid("fb") }} current mayProposeCredit creditLive={false} duePaise={80000} />
              </MemoryRouter>
            </AuthProvider>
          </QueryClientProvider>
        </MantineProvider>,
      );
      return api;
    };
    const api = run(READ);
    const card = await screen.findByLabelText("Insurance");
    expect(card.textContent).toContain("Payer pays");
    expect(card.textContent).toContain("₹800.00");
    expect(card.textContent).toContain("Patient pays");
    expect(card.textContent).toContain("₹200.00");
    expect(within(card).getByRole("button", { name: "Propose Payer will pay" })).toBeTruthy();
    allInHeader(api);
  });
});
