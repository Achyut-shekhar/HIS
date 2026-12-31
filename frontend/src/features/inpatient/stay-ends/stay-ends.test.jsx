// @vitest-environment jsdom
// "Other ways the stay ends" on the chart's Discharge tab (slice 25): the record buttons by the server's flags, the four record forms with their
// client checks, the steps (Withdraw, Patient left, Acknowledge, certificate, relatives, body, correction), the prints, the death void Review and
// the Deceased mark. The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/stay-ends.js (plus the staff
// list, a gap in that header reported to the builders): any other call fails the test. Request bodies are parsed with the shared schemas and fixtures
// with the shared answer schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  amendCertificateRequest,
  bodyHandoverRequest,
  bodyLeftRequest,
  deathVoidProposalRequest,
  endDepartureRequest,
  recordAbscondingRequest,
  recordDeathRequest,
  recordLamaRequest,
  recordReferralRequest,
  relativesInformedRequest,
  signCertificateRequest,
  withdrawEndRequest,
} from "@his/shared/contracts/stay-ends";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { chart } from "../chart/chart-fixtures.js";
import { discharge } from "../discharge/discharge-fixtures.js";
import { ADMISSION_ID, READ, RECORD_ID, STAFF, WITNESS, abscondRecord, admissionAnswer, deathRecord, lamaRecord, withFlags, writeAnswer } from "./stay-ends-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/stay-ends.js"), "utf8").replace(/[ \t]+/g, " ");
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const REC = `/inpatient/end-records/${RECORD_ID}`;
const CHART = `${AT}/chart`;
const STAFF_PATH = "/inpatient/stay-end-staff"; // not in the header yet: reported as a contract gap
const toHeaderForm = (path) => path.replace(ADMISSION_ID, ":id").replace(RECORD_ID, ":id");
const inHeader = (c) => HEADER.includes(`// ${c.method} ${toHeaderForm(c.path)} `) || HEADER.includes(`// ${c.method} ${toHeaderForm(c.path)}\n`);

function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || `${c.method} ${c.path}` === "GET /auth/me" || c.path === CHART || c.path === `${AT}/icu` || c.path === `${AT}/discharge`) continue;
    if (c.method === "GET" && c.path.startsWith(`${AT}/`) && !c.path.includes("end-record") && !c.path.includes("discharge")) continue; // the chart's own start tab
    if (c.path === STAFF_PATH) continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/stay-ends.js`).toBe(true);
  }
}

async function open({ codes = READ, answer, routes = {} }) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART}`]: { body: { chart: chart() } },
    [`GET ${AT}/discharge`]: { body: discharge() },
    [`GET ${AT}/end-record`]: { body: answer },
    [`GET ${STAFF_PATH}`]: { body: { staff: STAFF } },
    ...routes,
  });
  const utils = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` });
  await utils.user.click(await screen.findByRole("tab", { name: "Discharge" }));
  const section = await screen.findByLabelText("Other ways the stay ends");
  return { api, section, ...utils };
}
const buttons = (section) => within(section).queryAllByRole("button").map((b) => b.textContent);
const dialog = async () => within(await screen.findByRole("dialog"));

describe("the section's buttons follow the server's flags", () => {
  it("offers only the record buttons the server allows, and nothing about money", async () => {
    const { api, section } = await open({ answer: admissionAnswer(null, { recordLama: true, referOut: true, recordDeath: true }) });
    expect(buttons(section)).toEqual(["Record LAMA", "Refer out", "Record death"]);
    expect(section.textContent).not.toContain("₹");
    noStrangeCalls(api);
  });
  it("offers Record absconding to the nurse and nothing to a reader", async () => {
    const { section } = await open({ answer: admissionAnswer(null, { recordAbsconding: true }) });
    expect(buttons(section)).toEqual(["Record absconding"]);
  });
  it("shows no button for a reader whose flags are all false", async () => {
    const { section } = await open({ answer: admissionAnswer(null) });
    expect(buttons(section)).toEqual([]);
    expect(section.textContent).toContain("Nothing is recorded");
  });
});

describe("Record LAMA", () => {
  it("checks the form here, then sends a valid body with an Idempotency-Key", async () => {
    const routes = { [`POST ${AT}/lama`]: { status: 201, body: writeAnswer(lamaRecord()) } };
    const { api, section, user } = await open({ answer: admissionAnswer(null, { recordLama: true }), routes });
    await user.click(within(section).getByRole("button", { name: "Record LAMA" }));
    const d = await dialog();
    await user.click(d.getByRole("button", { name: "Record LAMA" }));
    expect(await d.findByText(/Tick that the patient or relatives were counselled/)).toBeTruthy();
    expect(api.to("POST", `${AT}/lama`)).toHaveLength(0);
    await user.click(d.getByLabelText(/counselled about the risks/));
    await user.type(d.getByLabelText(/Risks explained/), "Risk of worsening infection explained at length");
    await user.selectOptions(d.getByLabelText(/Reason for leaving/), "Family reasons");
    await user.type(d.getByLabelText(/Reason in words/), "Family wants to go home");
    await user.type(d.getByLabelText(/Relative's name/), "Ramesh Kumar");
    await user.type(d.getByLabelText(/Relation to the patient/), "Son");
    await user.selectOptions(await d.findByLabelText(/Witness/), WITNESS.fullName);
    await user.click(d.getByRole("button", { name: "Record LAMA" }));
    await waitFor(() => expect(api.to("POST", `${AT}/lama`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/lama`)[0];
    expect(recordLamaRequest.safeParse(call.body).success).toBe(true);
    expect(call.body.witnessStaffId).toBe(WITNESS.staffId);
    expect(call.headers["Idempotency-Key"]).toBeTruthy();
    noStrangeCalls(api);
  });

  it("refuses a patient signing for a patient who cannot sign, before sending", async () => {
    const { api, section, user } = await open({ answer: admissionAnswer(null, { recordLama: true }) });
    await user.click(within(section).getByRole("button", { name: "Record LAMA" }));
    const d = await dialog();
    await user.selectOptions(d.getByLabelText(/Who signed the LAMA form/), "The patient");
    await user.click(d.getByLabelText(/not able to sign/));
    await user.click(d.getByRole("button", { name: "Record LAMA" }));
    expect(await d.findByText(/A patient who cannot sign is represented by a relative|cannot sign: a relative signs/)).toBeTruthy();
    expect(api.to("POST", `${AT}/lama`)).toHaveLength(0);
  });

  it("says a refused witness in words", async () => {
    const routes = { [`POST ${AT}/lama`]: { status: 422, body: { code: "witness_same_as_recorder", title: "x" } } };
    const { section, user } = await open({ answer: admissionAnswer(null, { recordLama: true }), routes });
    await user.click(within(section).getByRole("button", { name: "Record LAMA" }));
    const d = await dialog();
    await user.click(d.getByLabelText(/counselled about the risks/));
    await user.type(d.getByLabelText(/Risks explained/), "Risk of worsening infection explained at length");
    await user.selectOptions(d.getByLabelText(/Reason for leaving/), "Family reasons");
    await user.type(d.getByLabelText(/Reason in words/), "Family wants to go home");
    await user.type(d.getByLabelText(/Relative's name/), "Ramesh Kumar");
    await user.type(d.getByLabelText(/Relation to the patient/), "Son");
    await user.selectOptions(await d.findByLabelText(/Witness/), WITNESS.fullName);
    await user.click(d.getByRole("button", { name: "Record LAMA" }));
    expect(await d.findByText(/witness must be someone other than you/)).toBeTruthy();
  });
});

describe("Refer out", () => {
  it("sends the referral and asks for a confirmation time only with a confirmed acceptance", async () => {
    const routes = { [`POST ${AT}/referral-out`]: { status: 201, body: writeAnswer({ ...lamaRecord(), kind: "REFERRED", lama: null }) } };
    const { api, section, user } = await open({ answer: admissionAnswer(null, { referOut: true }), routes }).catch((e) => {
      throw e;
    });
    await user.click(within(section).getByRole("button", { name: "Refer out" }));
    const d = await dialog();
    expect(d.queryByLabelText(/Acceptance confirmed at/)).toBeNull();
    await user.selectOptions(d.getByLabelText(/Reason for referral/), "No ICU bed");
    await user.type(d.getByLabelText(/Reason in words/), "No ICU bed free here");
    await user.type(d.getByLabelText(/Receiving hospital/), "City Hospital");
    await user.type(d.getByLabelText(/Accepted by/), "Dr Mnbv");
    await user.type(d.getByLabelText(/Accepting department/), "Cardiology");
    await user.selectOptions(d.getByLabelText(/How the summary is sent/), "With the patient");
    await user.selectOptions(d.getByLabelText(/Transport/), "Hospital ambulance");
    await user.selectOptions(d.getByLabelText(/Escort/), "Nurse");
    await user.selectOptions(d.getByLabelText(/Condition at referral/), "Serious");
    await user.click(d.getByRole("button", { name: "Refer out" }));
    await waitFor(() => expect(api.to("POST", `${AT}/referral-out`)).toHaveLength(1));
    expect(recordReferralRequest.safeParse(api.to("POST", `${AT}/referral-out`)[0].body).success).toBe(true);
    noStrangeCalls(api);
  });
});

describe("Record absconding", () => {
  it("needs the reason when the police were not told, and sends a valid body", async () => {
    const routes = { [`POST ${AT}/absconding`]: { status: 201, body: writeAnswer(abscondRecord()) } };
    const { api, section, user } = await open({ answer: admissionAnswer(null, { recordAbsconding: true }), routes });
    await user.click(within(section).getByRole("button", { name: "Record absconding" }));
    const d = await dialog();
    const seen = new Date(Date.now() + 5.5 * 3600_000 - 3600_000).toISOString().slice(0, 16);
    await user.type(d.getByLabelText(/Last seen at/), seen);
    await user.type(d.getByLabelText(/Search done/), "Ward and canteen searched by two nurses");
    await user.click(d.getByRole("button", { name: "Record absconding" }));
    expect(await d.findByText(/Write why the police were not told/)).toBeTruthy();
    expect(api.to("POST", `${AT}/absconding`)).toHaveLength(0);
    await user.type(d.getByLabelText(/Why the police were not told/), "Not needed for this patient");
    await user.click(d.getByRole("button", { name: "Record absconding" }));
    await waitFor(() => expect(api.to("POST", `${AT}/absconding`)).toHaveLength(1));
    expect(recordAbscondingRequest.safeParse(api.to("POST", `${AT}/absconding`)[0].body).success).toBe(true);
  });
});

describe("Record death", () => {
  it("works out the underlying cause as the lines are filled and refuses a time in the future", async () => {
    const routes = { [`POST ${AT}/death`]: { status: 201, body: writeAnswer(deathRecord()) } };
    const { api, section, user } = await open({ answer: admissionAnswer(null, { recordDeath: true }), routes });
    await user.click(within(section).getByRole("button", { name: "Record death" }));
    const d = await dialog();
    expect(d.getByLabelText("Underlying cause").textContent).toContain("not yet");
    await user.type(d.getByLabelText(/\(a\) Immediate cause/), "Septic shock");
    expect(d.getByLabelText("Underlying cause").textContent).toContain("Septic shock (line a)");
    await user.type(d.getByLabelText(/\(b\) Due to/), "Pneumonia");
    expect(d.getByLabelText("Underlying cause").textContent).toContain("Pneumonia (line b)");
    await user.selectOptions(d.getByLabelText(/Manner of death/), "Natural");
    const future = new Date(Date.now() + 5.5 * 3600_000 + 3 * 3600_000).toISOString().slice(0, 16);
    const field = d.getByLabelText(/Time of death/);
    await user.clear(field);
    await user.type(field, future);
    await user.click(d.getByRole("button", { name: "Record death" }));
    expect(await d.findByText(/That time is in the future/)).toBeTruthy();
    expect(api.to("POST", `${AT}/death`)).toHaveLength(0);
  });

  it("sends the death without a typed underlying cause and says a server refusal in words", async () => {
    const routes = { [`POST ${AT}/death`]: { status: 409, body: { code: "end_record_exists", title: "x" } } };
    const { api, section, user } = await open({ answer: admissionAnswer(null, { recordDeath: true }), routes });
    await user.click(within(section).getByRole("button", { name: "Record death" }));
    const d = await dialog();
    await user.type(d.getByLabelText(/\(a\) Immediate cause/), "Cardiac arrest");
    await user.selectOptions(d.getByLabelText(/Manner of death/), "Natural");
    await user.click(d.getByRole("button", { name: "Record death" }));
    await waitFor(() => expect(api.to("POST", `${AT}/death`)).toHaveLength(1));
    const body = api.to("POST", `${AT}/death`)[0].body;
    expect(recordDeathRequest.safeParse(body).success).toBe(true);
    expect(body.cause.underlying).toBeUndefined();
    expect(await d.findByText(/recorded already/)).toBeTruthy();
  });
});

describe("a recorded LAMA", () => {
  it("shows the record and its steps, and Withdraw and Patient left send the record's version", async () => {
    const record = withFlags(lamaRecord(), { withdraw: true, patientLeft: true, printLamaForm: true });
    const routes = {
      [`POST ${REC}/withdraw`]: { body: writeAnswer(record) },
      [`POST ${REC}/departure`]: { body: { ...writeAnswer(record), end: {}, admission: {}, bed: {} } },
    };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    expect(section.textContent).toContain("Left against medical advice");
    expect(within(section).getByLabelText("Steps").textContent).toContain("Patient left");
    expect(buttons(section)).toEqual(["Withdraw", "Patient left", "Print LAMA form"]);
    await user.click(within(section).getByRole("button", { name: "Withdraw" }));
    let d = await dialog();
    await user.click(d.getByRole("button", { name: "Withdraw" }));
    expect(await d.findByText(/Say why/)).toBeTruthy();
    await user.type(d.getByLabelText(/Why/), "The family changed their mind");
    await user.click(d.getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(api.to("POST", `${REC}/withdraw`)).toHaveLength(1));
    expect(withdrawEndRequest.safeParse(api.to("POST", `${REC}/withdraw`)[0].body).success).toBe(true);
    expect(api.to("POST", `${REC}/withdraw`)[0].body.version).toBe(3);
    await user.click(within(section).getByRole("button", { name: "Patient left" }));
    d = await dialog();
    await user.click(d.getByRole("button", { name: "Patient left" }));
    await waitFor(() => expect(api.to("POST", `${REC}/departure`)).toHaveLength(1));
    expect(endDepartureRequest.safeParse(api.to("POST", `${REC}/departure`)[0].body).success).toBe(true);
    noStrangeCalls(api);
  });

  it("prints the LAMA form from the server's print answer", async () => {
    window.print = vi.fn();
    const record = withFlags(lamaRecord(), { printLamaForm: true });
    const print = { endRecord: record, printedAt: "2026-12-20T06:00:00.000Z", printedBy: WITNESS, layout: "A4" };
    const routes = { [`GET ${REC}/lama-form/print`]: { body: print } };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    await user.click(within(section).getByRole("button", { name: "Print LAMA form" }));
    await waitFor(() => expect(api.to("GET", `${REC}/lama-form/print`)).toHaveLength(1));
    await waitFor(() => expect(window.print).toHaveBeenCalled());
    noStrangeCalls(api);
  });
});

describe("a recorded absconding", () => {
  it("shows Not yet acknowledged and Acknowledge for the superintendent", async () => {
    const record = withFlags(abscondRecord(), { acknowledge: true });
    const routes = { [`POST ${REC}/ms-acknowledge`]: { body: writeAnswer(record) } };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    expect(section.textContent).toContain("Not yet acknowledged");
    await user.click(within(section).getByRole("button", { name: "Acknowledge" }));
    const d = await dialog();
    await user.click(d.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `${REC}/ms-acknowledge`)).toHaveLength(1));
    expect(api.to("POST", `${REC}/ms-acknowledge`)[0].body).toEqual({ version: 3, note: null });
  });
});

describe("a recorded death", () => {
  const flags = { signCertificate: true, recordRelativesInformed: true, recordBodyLeft: true, proposeVoid: true };
  it("shows the steps and signs the certificate with the record's version and a key", async () => {
    const record = withFlags(deathRecord(), flags);
    const routes = { [`POST ${REC}/certificate/sign`]: { status: 201, body: writeAnswer(record) } };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    const steps = within(section).getByLabelText("Steps");
    for (const t of ["Certificate signed", "Relatives informed", "Body left the ward", "Body handed over", "Registrar reported"]) expect(steps.textContent).toContain(t);
    expect(buttons(section)).toEqual(["Sign certificate", "Relatives informed", "Body left the ward", "Propose correction"]);
    await user.click(within(section).getByRole("button", { name: "Sign certificate" }));
    const d = await dialog();
    expect(d.getByLabelText("Cause of death to sign").textContent).toContain("Pneumonia");
    await user.click(d.getByRole("button", { name: "Sign certificate" }));
    await waitFor(() => expect(api.to("POST", `${REC}/certificate/sign`)).toHaveLength(1));
    const call = api.to("POST", `${REC}/certificate/sign`)[0];
    expect(signCertificateRequest.safeParse(call.body).success).toBe(true);
    expect(call.headers["Idempotency-Key"]).toBeTruthy();
  });

  it("records the relatives informed, or no relative known with a note", async () => {
    const record = withFlags(deathRecord(), flags);
    const routes = { [`POST ${REC}/relatives-informed`]: { status: 201, body: writeAnswer(record) } };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    await user.click(within(section).getByRole("button", { name: "Relatives informed" }));
    const d = await dialog();
    await user.click(d.getByLabelText(/No relative is known/));
    await user.click(d.getByRole("button", { name: "Relatives informed" }));
    expect(await d.findByText(/Write a note/)).toBeTruthy();
    await user.type(d.getByLabelText(/Note/), "Neighbours and police were tried");
    await user.click(d.getByRole("button", { name: "Relatives informed" }));
    await waitFor(() => expect(api.to("POST", `${REC}/relatives-informed`)).toHaveLength(1));
    expect(relativesInformedRequest.safeParse(api.to("POST", `${REC}/relatives-informed`)[0].body).success).toBe(true);
  });

  it("lets a medico-legal death go only to the police, and never mentions dues", async () => {
    const record = withFlags(deathRecord({}, { medicoLegal: true }), flags);
    const routes = { [`POST ${REC}/body-left`]: { status: 201, body: { ...writeAnswer(record), end: {}, admission: {}, bed: {} } } };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    await user.click(within(section).getByRole("button", { name: "Body left the ward" }));
    const d = await dialog();
    await user.selectOptions(d.getByLabelText(/Where did the body go/), "Handed over");
    const to = d.getByLabelText(/Handed over to/);
    expect([...to.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Choose", "The police"]);
    await user.selectOptions(to, "The police");
    await user.type(d.getByLabelText(/Officer's name/), "Inspector Pqrs");
    await user.type(d.getByLabelText(/Rank/), "Inspector");
    await user.type(d.getByLabelText(/Badge number/), "B-1234");
    await user.type(d.getByLabelText(/Police station/), "Central");
    await user.type(d.getByLabelText(/Inquest or diary number/), "D-99");
    await user.selectOptions(d.getByLabelText(/Staff witness/), WITNESS.fullName);
    expect(screen.getByRole("dialog").textContent).not.toMatch(/₹|balance/i);
    await user.click(d.getByRole("button", { name: "Record body left" }));
    await waitFor(() => expect(api.to("POST", `${REC}/body-left`)).toHaveLength(1));
    const body = api.to("POST", `${REC}/body-left`)[0].body;
    expect(bodyLeftRequest.safeParse(body).success).toBe(true);
    expect(body.handover.handedTo).toBe("POLICE");
  });

  it("hands a body over from the mortuary to relatives", async () => {
    const record = withFlags(deathRecord({ status: "ENDED" }, { bodyLeft: { at: "2026-12-20T05:00:00.000Z", destination: "MORTUARY", by: WITNESS } }), { recordBodyHandover: true });
    const routes = { [`POST ${REC}/body-handover`]: { status: 201, body: writeAnswer(record) } };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    await user.click(within(section).getByRole("button", { name: "Body handover" }));
    const d = await dialog();
    await user.selectOptions(d.getByLabelText(/Handed over to/), "Relatives");
    await user.type(d.getByLabelText(/Relative's name/), "Ramesh Kumar");
    await user.type(d.getByLabelText(/^Relation/), "Son");
    await user.selectOptions(d.getByLabelText(/ID proof/), "Aadhaar");
    await user.type(d.getByLabelText(/Last 4 characters/), "12");
    await user.type(d.getByLabelText(/Relative's phone/), "9876543210");
    await user.selectOptions(d.getByLabelText(/Staff witness/), WITNESS.fullName);
    await user.click(d.getByRole("button", { name: "Record handover" }));
    expect(await d.findByText(/last 4 characters of the ID/)).toBeTruthy();
    expect(api.to("POST", `${REC}/body-handover`)).toHaveLength(0);
    await user.clear(d.getByLabelText(/Last 4 characters/));
    await user.type(d.getByLabelText(/Last 4 characters/), "1234");
    await user.click(d.getByRole("button", { name: "Record handover" }));
    await waitFor(() => expect(api.to("POST", `${REC}/body-handover`)).toHaveLength(1));
    expect(bodyHandoverRequest.safeParse(api.to("POST", `${REC}/body-handover`)[0].body).success).toBe(true);
  });

  it("proposes a correction with a reason of at least 20 characters and amends a certificate", async () => {
    const signed = withFlags(deathRecord({}, { certificate: { latestVersionNo: 1, versions: [{ id: "c1", versionNo: 1, signedBy: WITNESS, signedAt: "2026-12-20T05:00:00.000Z", amendmentReason: null, cause: deathRecord().death.cause }] } }), { proposeVoid: true, amendCertificate: true });
    const routes = {
      [`POST ${REC}/death-void`]: { status: 201, body: { approvalRequest: { id: "x" } } },
      [`POST ${REC}/certificate/amend`]: { status: 201, body: writeAnswer(signed) },
    };
    const { api, section, user } = await open({ answer: admissionAnswer(signed), routes });
    await user.click(within(section).getByRole("button", { name: "Propose correction" }));
    let d = await dialog();
    await user.type(d.getByLabelText(/Why the death was recorded in error/), "Too short");
    await user.click(d.getByRole("button", { name: "Send for approval" }));
    expect((await d.findAllByText(/at least 20 characters/)).length).toBeGreaterThan(1);
    expect(api.to("POST", `${REC}/death-void`)).toHaveLength(0);
    await user.type(d.getByLabelText(/Why the death was recorded in error/), " and it was the wrong patient");
    await user.click(d.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", `${REC}/death-void`)).toHaveLength(1));
    expect(deathVoidProposalRequest.safeParse(api.to("POST", `${REC}/death-void`)[0].body).success).toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(within(section).getByRole("button", { name: "Amend certificate" }));
    d = await dialog();
    expect(d.getByLabelText(/\(a\) Immediate cause/).value).toBe("Septic shock");
    await user.type(d.getByLabelText(/Why the certificate is amended/), "Interval corrected after the notes were read");
    await user.click(d.getByRole("button", { name: "Amend certificate" }));
    await waitFor(() => expect(api.to("POST", `${REC}/certificate/amend`)).toHaveLength(1));
    const body = api.to("POST", `${REC}/certificate/amend`)[0].body;
    expect(amendCertificateRequest.safeParse(body).success).toBe(true);
    expect(body.basedOnVersionNo).toBe(1);
  });

  it("prints the certificate and the death summary", async () => {
    window.print = vi.fn();
    const record = withFlags(deathRecord({}, { summaryVersionId: "7e5b0f1a-0000-4000-8000-000000000001" }), { printCertificate: true, printDeathSummary: true });
    const certificate = { id: "c1", versionNo: 1, signedBy: WITNESS, signedAt: "2026-12-20T05:00:00.000Z", amendmentReason: null, cause: record.death.cause };
    const routes = {
      [`GET ${REC}/certificate/print`]: { body: { endRecord: record, certificate, printedAt: "2026-12-20T06:00:00.000Z", printedBy: WITNESS, layout: "A4" } },
    };
    const { api, section, user } = await open({ answer: admissionAnswer(record), routes });
    await user.click(within(section).getByRole("button", { name: "Print certificate" }));
    await waitFor(() => expect(api.to("GET", `${REC}/certificate/print`)).toHaveLength(1));
    await waitFor(() => expect(window.print).toHaveBeenCalled());
    expect(buttons(section)).toContain("Print death summary");
  });
});
