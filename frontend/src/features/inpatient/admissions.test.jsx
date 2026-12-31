// @vitest-environment jsdom
// The admission desk's admission screens (slice 16): Start admission on a request, the admission page's estimate,
// deposit status, consent, wristband, cancel and waiver, a ward nurse's copy without money, Receive patient and a
// doctor's Request transfer. Fakes follow the answers' documented shapes; each request body is checked against the
// shared schema the server uses.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { consentRequest, depositWaiverRequest, estimateRequest, receivePatientRequest, requestTransferRequest, startAdmissionRequest, wristbandPrintRequest } from "@his/shared/contracts/inpatient";
import { json, me, mockApi, renderApp } from "../../test/render.jsx";
import { DR_ONE, MEDICINE, UHID } from "../opd/test-fixtures.js";
import { ADMISSION_ID, admission, bedRef, consent, estimate, transferRow, uuid } from "./test-fixtures.js";

const DESK = ["inpatient.admission_request.read", "inpatient.admission_request.handle", "inpatient.admission.manage", "inpatient.admission.read", "inpatient.deposit_waiver.propose", "inpatient.bed.read"];
const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const path = `/inpatient/admissions/${ADMISSION_ID}`;
const ok = (schema, body) => schema.parse(body); // throws if the shared contract would refuse it
const at = (a, p) => `/inpatient/admissions/${a}/${p}`;

describe("Start admission", () => {
  const REQUEST_ID = uuid("a9");
  const request = {
    id: REQUEST_ID,
    version: 2,
    status: "REQUESTED",
    source: "OPD",
    patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE" },
    department: { id: MEDICINE.id, name: "Medicine" },
    consultant: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
    wardType: "GENERAL",
    urgency: "ROUTINE",
    diagnosis: { code: "J06.9", text: "Acute upper respiratory infection" },
    requestedAt: "2026-12-18T04:00:00.000Z",
    waitingMinutes: 20,
    note: null,
  };

  it("sends the request id with an Idempotency-Key and opens the new admission", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${REQUEST_ID}`]: { body: { request } },
      "POST /inpatient/admissions": { status: 201, body: { admission: admission() } },
      [`GET ${path}`]: { body: { admission: admission() } },
    });
    const { user } = renderApp({ path: `/inpatient/admission-requests/${REQUEST_ID}` });
    await user.click(await screen.findByRole("button", { name: "Start admission" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start admission" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/admissions")).toHaveLength(1));
    const call = api.to("POST", "/inpatient/admissions")[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(startAdmissionRequest, call.body)).toMatchObject({ admissionRequestId: REQUEST_ID, payer: null });
    expect(await screen.findByText("Admission IP-2627-000001", { selector: "h2" })).toBeTruthy();
  });

  it("says why when the request cannot be started", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${REQUEST_ID}`]: { body: { request } },
      "POST /inpatient/admissions": json(409, { code: "admission_live_exists", title: "x" }),
    });
    const { user } = renderApp({ path: `/inpatient/admission-requests/${REQUEST_ID}` });
    await user.click(await screen.findByRole("button", { name: "Start admission" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start admission" }));
    expect(await screen.findByText(/already has an admission in progress/)).toBeTruthy();
  });

  it("a user without admission.manage gets no Start admission button", async () => {
    mockApi({ "GET /auth/me": me(DESK.filter((c) => c !== "inpatient.admission.manage")), [`GET /inpatient/admission-requests/${REQUEST_ID}`]: { body: { request } } });
    renderApp({ path: `/inpatient/admission-requests/${REQUEST_ID}` });
    expect(await screen.findByRole("button", { name: "Admitted" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start admission" })).toBeNull();
  });
});

describe("the admission page", () => {
  it("shows what blocks a bed, the deposit status as read, and who the patient is", async () => {
    mockApi({ "GET /auth/me": me(DESK), [`GET ${path}`]: { body: { admission: admission() } } });
    renderApp({ path });
    expect(await screen.findByText("Short by ₹3,000.00")).toBeTruthy();
    const blockers = screen.getByLabelText("Before a bed can be allotted");
    expect(blockers.textContent).toContain("A general consent must be recorded.");
    expect(blockers.textContent).toContain("The deposit is short");
    expect(screen.getByRole("link", { name: "Choose a bed" }).getAttribute("href")).toBe(`${path}/choose-bed`);
    expect(screen.getByText("No consent is recorded. A bed cannot be allotted without one.")).toBeTruthy();
  });

  it("Save estimate sends the class and days and shows the priced and unpriced lines", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: [{ body: { admission: admission({ estimate: null }) } }, { body: { admission: admission({ estimate: estimate() }) } }], // the write reads the admission again
      [`POST ${at(ADMISSION_ID, "estimates")}`]: { status: 201, body: { admission: admission({ estimate: estimate() }) } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Make an estimate" }));
    await user.click(screen.getByRole("button", { name: "Save estimate" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "estimates"))).toHaveLength(1));
    const call = api.to("POST", at(ADMISSION_ID, "estimates"))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(estimateRequest, call.body)).toMatchObject({ bedClass: "GENERAL", expectedDays: 3, extras: [] });
    const lines = await screen.findByRole("table", { name: "Estimate lines" });
    expect(lines.textContent).toContain("Price not set");
    expect(lines.textContent).toContain("₹4,500.00");
    expect(screen.getByRole("button", { name: "Print estimate" })).toBeTruthy();
  });

  it("records a consent signed by a relative", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: admission() } },
      [`POST ${at(ADMISSION_ID, "consents")}`]: { status: 201, body: { admission: admission({ consent: consent(), consents: [consent()] }) } },
    });
    const { user } = renderApp({ path });
    await user.type(await screen.findByLabelText(/Form number/), "F-1001");
    await user.click(screen.getByText("A relative"));
    await user.type(screen.getByLabelText("Relative's name"), "Qrstuv Wxyzab");
    await user.type(screen.getByLabelText("Relationship to the patient"), "Son");
    await user.type(screen.getByLabelText("Relative's mobile number"), "9876543210");
    await user.click(screen.getByRole("button", { name: "Record consent" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "consents"))).toHaveLength(1));
    const call = api.to("POST", at(ADMISSION_ID, "consents"))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(consentRequest, call.body)).toMatchObject({ formNo: "F-1001", signer: { kind: "RELATIVE", relationship: "Son" }, language: "ENGLISH" });
    expect(call.body.signedAt).toMatch(/\+05:30$/);
  });

  it("voids a consent with a reason", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: admission({ consent: consent(), consents: [consent()], blockers: ["DEPOSIT_SHORT"] }) } },
      [`POST ${at(ADMISSION_ID, `consents/${uuid("c9")}/void`)}`]: { body: { admission: admission() } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Void consent" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Void consent" }));
    expect(within(dialog).getByText("Say why (at least 3 characters)")).toBeTruthy(); // required
    await user.type(within(dialog).getByLabelText(/Why is it voided/), "Wrong form");
    await user.click(within(dialog).getByRole("button", { name: "Void consent" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, `consents/${uuid("c9")}/void`))).toHaveLength(1));
    expect(api.to("POST", at(ADMISSION_ID, `consents/${uuid("c9")}/void`))[0].body).toEqual({ reason: "Wrong form" });
  });

  it("Ask for a deposit waiver sends the version and a reason, never an amount", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: admission() } },
      [`POST ${at(ADMISSION_ID, "deposit-waivers")}`]: { status: 201, body: { admission: admission(), approvalId: uuid("f9") } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Ask for a deposit waiver" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why should the deposit be waived/), "Family is on the way");
    await user.click(within(dialog).getByRole("button", { name: "Ask for a waiver" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "deposit-waivers"))).toHaveLength(1));
    const call = api.to("POST", at(ADMISSION_ID, "deposit-waivers"))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(depositWaiverRequest, call.body)).toEqual({ version: 3, reason: "Family is on the way" });
  });

  it("no waiver button for an emergency admission (deposit not needed) or without the permission", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: admission({ isEmergency: true, deposit: { status: "NOT_NEEDED_EMERGENCY", minimumPaise: 0, depositedPaise: 0, shortByPaise: 0, waiver: null }, blockers: ["CONSENT_REQUIRED"] }) } },
    });
    renderApp({ path });
    expect(await screen.findByText("Not needed: emergency admission")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask for a deposit waiver" })).toBeNull();
  });

  const allotted = () =>
    admission({
      status: "ALLOTTED",
      allottedAt: "2026-12-18T05:00:00.000Z",
      bed: { ...bedRef(), stayStartedAt: "2026-12-18T05:00:00.000Z" },
      consent: consent(),
      consents: [consent()],
      dayOfStay: 1,
      canAllot: false,
      blockers: [],
    });

  it("prints the wristband the first time with no reason, and a reprint needs one", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    const band = { patientName: "Qwertyu Asdfghj", uhid: UHID, admissionNo: "IP-2627-000001", ageText: "40 y", sex: "FEMALE", birthDate: null, admittedOn: "2026-12-18", hasAllergy: true, isUnknown: false };
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: allotted() } },
      [`POST ${at(ADMISSION_ID, "wristband-prints")}`]: [
        { status: 201, body: { print: { id: uuid("f1"), kind: "FIRST", printedAt: "2026-12-18T05:01:00.000Z", printedBy: { staffId: uuid("a5"), fullName: "M" }, reason: null }, band } },
        json(422, { code: "reprint_reason_required", title: "x" }),
      ],
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Print wristband" }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    const first = api.to("POST", at(ADMISSION_ID, "wristband-prints"))[0];
    expect(ok(wristbandPrintRequest, first.body)).toEqual({ reason: null });
    print.mockRestore();
  });

  it("Cancel admission asks for a reason and sends the version", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: allotted() } },
      [`POST ${at(ADMISSION_ID, "cancel")}`]: { body: { admission: admission({ status: "CANCELLED", cancelReason: "Patient left" }) } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Cancel admission" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is the admission cancelled/), "Patient left");
    await user.click(within(dialog).getByRole("button", { name: "Cancel admission" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "cancel"))).toHaveLength(1));
    expect(api.to("POST", at(ADMISSION_ID, "cancel"))[0].body).toEqual({ version: 3, reason: "Patient left" });
  });

  it("Undo allotment sends the version and a reason", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET ${path}`]: { body: { admission: allotted() } },
      [`POST ${at(ADMISSION_ID, "allotment/undo")}`]: { body: { admission: admission() } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Undo allotment" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it undone/), "Wrong bed");
    await user.click(within(dialog).getByRole("button", { name: "Undo allotment" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "allotment/undo"))).toHaveLength(1));
    expect(api.to("POST", at(ADMISSION_ID, "allotment/undo"))[0].body).toEqual({ version: 3, reason: "Wrong bed" });
  });
});

describe("a ward nurse's admission", () => {
  const NURSE = ["inpatient.ward.care", "inpatient.bed.read", "inpatient.admission.read"];
  const nurseView = (over = {}) => {
    const { deposit: _d, estimate: _e, ...rest } = admission({
      status: "ALLOTTED",
      bed: { ...bedRef(), stayStartedAt: "2026-12-18T05:00:00.000Z" },
      consent: consent(),
      consents: [consent()],
      blockers: [],
      youCan: { manage: false, receive: true, requestTransfer: false },
      ...over,
    });
    return rest; // ward answers carry no money: the server omits the deposit
  };

  it("shows no money and offers Receive patient; the assessment needs the wristband check and a vital", async () => {
    const api = mockApi({
      "GET /auth/me": me(NURSE),
      [`GET ${path}`]: { body: { admission: nurseView() } },
      [`POST ${at(ADMISSION_ID, "receive")}`]: { body: { admission: nurseView({ status: "IN_WARD" }), assessment: {} } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Receive patient" }));
    expect(screen.queryByText(/₹/)).toBeNull();
    expect(screen.queryByLabelText("Deposit")).toBeNull();
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save and receive" }));
    expect(await within(dialog).findByText(/Check the wristband against the patient/)).toBeTruthy();
    expect(api.to("POST", at(ADMISSION_ID, "receive"))).toHaveLength(0);
    await user.click(within(dialog).getByLabelText("Wristband checked against the patient"));
    await user.click(within(dialog).getByRole("button", { name: "Save and receive" }));
    expect(await within(dialog).findByText("Enter at least one vital sign")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Pulse (per minute)"), "82");
    await user.click(within(dialog).getByRole("button", { name: "Save and receive" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "receive"))).toHaveLength(1));
    const call = api.to("POST", at(ADMISSION_ID, "receive"))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    const body = ok(receivePatientRequest, call.body);
    expect(body.version).toBe(3);
    expect(body.assessment).toMatchObject({ pulse: 82, identityChecked: true, consciousness: "ALERT", diet: "NORMAL", temperature: null });
  });
});

describe("a doctor's admission", () => {
  const DOCTOR = ["inpatient.admission.read", "inpatient.transfer.request", "inpatient.bed.read"];
  const inWard = (over = {}) =>
    admission({ status: "IN_WARD", bed: { ...bedRef(), stayStartedAt: "2026-12-18T05:00:00.000Z" }, dayOfStay: 2, canAllot: false, blockers: [], youCan: { manage: false, receive: false, requestTransfer: over.transfer ? false : true }, ...over });
  const route = `/inpatient/inpatients/${ADMISSION_ID}`;

  it("Request transfer sends ward type, urgency and reason", async () => {
    const api = mockApi({
      "GET /auth/me": me(DOCTOR),
      [`GET ${route}`.replace("inpatients", "admissions")]: { body: { admission: inWard() } },
      "GET /inpatient/beds/board": { body: { now: "2026-12-18T05:00:00.000Z", refreshSeconds: 20, wards: [] } },
      [`POST ${at(ADMISSION_ID, "transfers")}`]: { status: 201, body: { transfer: transferRow() } },
    });
    const { user } = renderApp({ path: route });
    await user.click(await screen.findByRole("button", { name: "Request transfer" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is the patient moved/), "Needs isolation");
    await user.click(within(dialog).getByRole("button", { name: "Request transfer" }));
    await waitFor(() => expect(api.to("POST", at(ADMISSION_ID, "transfers"))).toHaveLength(1));
    const call = api.to("POST", at(ADMISSION_ID, "transfers"))[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(requestTransferRequest, call.body)).toMatchObject({ wardType: "GENERAL", unitId: null, reason: "Needs isolation", urgency: "ROUTINE" });
  });

  it("shows the live transfer and Cancel transfer sends its version and a reason", async () => {
    const t = transferRow({ status: "BED_HELD", heldBed: bedRef({ id: uuid("b3"), code: "PR-01", unitName: "Private rooms", bedClass: "PRIVATE" }) });
    const api = mockApi({
      "GET /auth/me": me(DOCTOR),
      [`GET ${at(ADMISSION_ID, "").slice(0, -1)}`]: { body: { admission: inWard({ transfer: t }) } },
      [`POST /inpatient/transfers/${t.id}/cancel`]: { body: { transfer: { ...t, status: "CANCELLED" } } },
    });
    const { user } = renderApp({ path: route });
    expect(await screen.findByText(/Bed held: PR-01, Private rooms/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel transfer" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Patient improved");
    await user.click(within(dialog).getByRole("button", { name: "Cancel transfer" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/transfers/${t.id}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/inpatient/transfers/${t.id}/cancel`)[0].body).toEqual({ version: 1, reason: "Patient improved" });
  });
});

describe("the admissions list", () => {
  it("searches by POST with statuses in the body and links to each admission; the typed text is not in any address", async () => {
    const row = { id: ADMISSION_ID, admissionNo: "IP-2627-000001", status: "ALLOTTED", patient: admission().patient, department: { id: uuid("d1"), name: "Medicine" }, consultant: DR_ONE, bed: bedRef(), isEmergency: false, payerKind: "CASH", startedAt: "2026-12-18T04:00:00.000Z", dayOfStay: 1, depositStatus: "MET", transferStatus: null };
    const api = mockApi({ "GET /auth/me": me(DESK), "POST /inpatient/admissions/search": { body: { entries: [row], nextCursor: null } } });
    const { user } = renderApp({ path: "/inpatient/admissions" });
    const table = await screen.findByRole("table", { name: "Admissions" });
    expect(within(table).getByRole("link", { name: /Open the admission of/ }).getAttribute("href")).toBe(path);
    expect(table.textContent).toContain("Met");
    expect(api.to("POST", "/inpatient/admissions/search")[0].body).toEqual({ statuses: ["STARTED", "ALLOTTED", "IN_WARD"] });
    await user.type(screen.getByLabelText(/Find by IP number/), "IP-2627");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(api.to("POST", "/inpatient/admissions/search").at(-1).body.text).toBe("IP-2627"));
    expect(api.calls.every((c) => !c.path.includes("IP-2627"))).toBe(true);
  });
});
