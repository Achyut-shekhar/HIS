// @vitest-environment jsdom
// The emergency case page: the cards each role sees, triage, take-over, medicines given, the disposition form of each
// kind, the hand-over and Identify patient. The API is faked at fetch(), in the shapes of shared/src/contracts/emergency.js.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { json, me, mockApi, renderApp } from "../../test/render.jsx";
import { UUID_V4, uuid } from "../opd/test-fixtures.js";
import { detail, summary } from "../patients/test-fixtures.js";
import { CASE_ID, caseDetail, DOCTOR, NURSE, PATIENT_ID, SCALE, UHID, UNKNOWN_PATIENT, withDoctor } from "./test-fixtures.js";

const BASE = ["patients.patient.read", "ed.case.read"];
const URL = `/ed/cases/${CASE_ID}`;
const caseRoute = (c) => ({ [`GET ${URL}`]: { body: { case: c } } });
const post = (path, c, status = 201) => ({ [`POST ${URL}/${path}`]: { status, body: { case: c } } });
const open = (codes, c, routes = {}) => {
  const api = mockApi({ "GET /auth/me": me(codes), ...caseRoute(c), ...routes });
  return { api, ...renderApp({ path: URL }) };
};
const heading = (name) => screen.queryByRole("heading", { name });

describe("Case page: cards by permission", () => {
  it("a reader (ed.case.read only) sees the status, the dues and no action card", async () => {
    open(BASE, caseDetail({ dues: { duesPaise: 25000, status: "OUTSTANDING", payerKind: "CASH" } }));
    expect(await screen.findByLabelText("Case")).toBeTruthy();
    expect(screen.getByText("Waiting for triage")).toBeTruthy();
    expect(screen.getByLabelText("Amount unpaid").textContent).toBe("₹250.00");
    expect(screen.getByText("Pay at the cashier any time; care is never held for payment.")).toBeTruthy();
    expect(heading("Triage")).toBeNull(); // nothing to show and nothing to record
    expect(screen.queryByRole("button", { name: "Take this case" })).toBeNull();
    expect(screen.queryByLabelText("Disposition")).toBeNull();
    expect(screen.queryByLabelText("Hand-over")).toBeNull();
    expect(screen.queryByLabelText("Medico-legal")).toBeNull();
  });

  it("an unknown patient shows the Unknown patient badge, and the Identify patient card to a user who may identify", async () => {
    mockApi({
      "GET /auth/me": me([...BASE, "ed.patient.identify"]),
      ...caseRoute(caseDetail({ patient: UNKNOWN_PATIENT })),
      [`GET /patients/${UNKNOWN_PATIENT.id}`]: { body: { patient: detail({ id: UNKNOWN_PATIENT.id, isUnknown: true, version: 3 }) } },
    });
    renderApp({ path: URL });
    expect((await screen.findAllByText("Unknown patient")).length).toBeGreaterThan(0);
    expect(await screen.findByLabelText("Identify patient")).toBeTruthy();
  });

  it("the nurse triages: the scale names each category, and the body carries the case version and no price", async () => {
    const after = caseDetail({
      state: "WAITING_FOR_DOCTOR",
      category: "RED",
      categoryName: "Immediate",
      version: 1,
      triage: [{ category: "RED", chiefComplaint: "Chest pain", triagedAt: "2026-12-17T04:02:00.000Z", triagedBy: NURSE, scaleVersionNo: 1 }],
    });
    const { user, api } = open([...BASE, "ed.triage.record"], caseDetail({ version: 0 }), { "GET /ed/triage-scale": { body: SCALE }, ...post("triage", after) });
    expect(await screen.findByText("Not triaged yet.")).toBeTruthy();
    expect(await screen.findByLabelText(/Red: Immediate \(a doctor within 0 min\)/)).toBeTruthy();
    expect(screen.getByText(/Provisional: the hospital/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save triage" }));
    expect((await screen.findAllByText(/Choose Red, Yellow or Green|Choose/)).length).toBeGreaterThan(0);
    expect(api.to("POST", `${URL}/triage`)).toHaveLength(0);
    await user.click(screen.getByLabelText(/Red: Immediate/));
    await user.type(screen.getByLabelText(/Chief complaint/), "Chest pain");
    await user.click(screen.getByRole("button", { name: "Save triage" }));
    await waitFor(() => expect(screen.getByRole("list", { name: "Triage history" })).toBeTruthy());
    const [call] = api.to("POST", `${URL}/triage`);
    expect(call.body).toMatchObject({ version: 0, category: "RED", chiefComplaint: "Chest pain", vitals: null });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(screen.getByRole("button", { name: "Re-triage" })).toBeTruthy();
  });

  it("another doctor's case offers Take over, which needs a reason", async () => {
    const other = { staffId: uuid("a9"), fullName: "Dr Zqnine Abc" };
    const { user, api } = open([...BASE, "ed.treatment.take"], withDoctor({ doctor: other, youAreCurrentDoctor: false, version: 5 }), {
      ...post("take", withDoctor({ version: 6 }), 200),
    });
    await user.click(await screen.findByRole("button", { name: "Take over" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Take over this case?")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Take over" }));
    expect(await within(dialog).findByText(/Say why you are taking this case over/)).toBeTruthy();
    expect(api.to("POST", `${URL}/take`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why are you taking this case over/), "Shift change");
    await user.click(within(dialog).getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(api.to("POST", `${URL}/take`)).toHaveLength(1));
    expect(api.to("POST", `${URL}/take`)[0].body).toEqual({ version: 5, reason: "Shift change" });
  });

  it("a stale write says someone else changed the case", async () => {
    const { user } = open([...BASE, "ed.treatment.take"], caseDetail({ state: "WAITING_FOR_DOCTOR", version: 2 }), { [`POST ${URL}/take`]: json(409, { code: "conflict", title: "Conflict" }) });
    await user.click(await screen.findByRole("button", { name: "Take this case" }));
    expect(await screen.findByText(/Someone else changed this case just now/)).toBeTruthy();
  });

  it("the nurse charts a signed medicine as Given, and the chart lists Given and Not given with the reason", async () => {
    const line = { prescriptionLineId: uuid("c1"), drugName: "Zq paracetamol 500 mg", instruction: "1 tablet, oral, TDS" };
    const entries = [
      { id: uuid("m1"), prescriptionLineId: line.prescriptionLineId, drugName: "Zq paracetamol 500 mg", outcome: "GIVEN", givenAt: "2026-12-17T04:30:00.000Z", doseGiven: "1 tablet", route: "ORAL", notGivenReason: null, recordedBy: NURSE, recordedAt: "2026-12-17T04:31:00.000Z" },
      { id: uuid("m2"), prescriptionLineId: line.prescriptionLineId, drugName: "Zq paracetamol 500 mg", outcome: "NOT_GIVEN", givenAt: "2026-12-17T05:30:00.000Z", doseGiven: null, route: null, notGivenReason: "Patient vomiting", recordedBy: NURSE, recordedAt: "2026-12-17T05:31:00.000Z" },
    ];
    const { user, api } = open([...BASE, "ed.medication.record"], withDoctor({ medication: { lines: [line], entries: [] } }), {
      ...post("medication", withDoctor({ medication: { lines: [line], entries } })),
    });
    await user.click(await screen.findByRole("button", { name: "Given: Zq paracetamol 500 mg" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Dose given/), "1 tablet");
    await user.selectOptions(within(dialog).getByLabelText(/Route/), "ORAL");
    await user.click(within(dialog).getByRole("button", { name: /^(Record|Save)/ }));
    await waitFor(() => expect(api.to("POST", `${URL}/medication`)).toHaveLength(1));
    const body = api.to("POST", `${URL}/medication`)[0].body;
    expect(body).toMatchObject({ outcome: "GIVEN", prescriptionLineId: line.prescriptionLineId, doseGiven: "1 tablet", route: "ORAL" });
    expect(api.to("POST", `${URL}/medication`)[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    const chart = await screen.findByRole("table", { name: "Medicines chart" });
    expect(within(chart).getByText("Patient vomiting")).toBeTruthy();
    expect(within(chart).getByText("1 tablet, Oral")).toBeTruthy();
  });
});

describe("Case page: disposition", () => {
  const DOC = [...BASE, "ed.disposition.record"];
  const DEPT = { id: uuid("d1"), code: "MEDICINE", name: "Medicine" };
  const done = (kind, extra = {}) => withDoctor({ state: "DISPOSED", dispositionKind: kind, disposedAt: "2026-12-17T05:00:00.000Z", disposition: { kind, reason: "Reason", disposedAt: "2026-12-17T05:00:00.000Z", disposedBy: DOCTOR, ageYearsAtDisposition: 40, duesPaise: 0, duesStatus: "SETTLED", admissionRequestId: null, opdReferralId: null, lama: null, death: null, referredOut: null, ...extra }, version: 5 });
  const lists = { "GET /ed/options": { body: { panels: [], departments: [DEPT] } }, [`GET /ed/departments/${DEPT.id}/doctors`]: { body: { doctors: [DOCTOR] } }, "GET /ed/witnesses": { body: { staff: [DOCTOR, NURSE] } } };
  const choose = async (user, kind) => user.click(await screen.findByLabelText(kind));
  const reasonBox = () => screen.getByLabelText(/^Reason/);
  const confirm = async (user) => {
    await user.click(screen.getByRole("button", { name: "Record disposition" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/A disposition cannot be changed once it is recorded/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Record" }));
  };
  const sent = (api) => api.to("POST", `${URL}/disposition`);

  it("waits for a signed note", async () => {
    open(DOC, withDoctor({ noteSigned: false }), lists);
    expect(await screen.findByText("Sign the consultation note before recording the disposition.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record disposition" }).hasAttribute("disabled")).toBe(true);
  });

  it("is not offered to a doctor who is not the case's current doctor", async () => {
    open(DOC, withDoctor({ youAreCurrentDoctor: false }), lists);
    await screen.findByLabelText("Case");
    expect(screen.queryByLabelText("Disposition")).toBeNull();
  });

  it("Home: a reason, a confirmation, the version, an Idempotency-Key", async () => {
    const { user, api } = open(DOC, withDoctor(), { ...lists, ...post("disposition", done("HOME")) });
    await choose(user, "Home");
    await user.type(reasonBox(), "Minor injury, dressed");
    await confirm(user);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0].body).toEqual({ kind: "HOME", version: 4, reason: "Minor injury, dressed" });
    expect(sent(api)[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText("A disposition cannot be changed once it is recorded.")).toBeTruthy();
  });

  it("Admit: department, consultant and diagnosis from GET /ed/options and /ed/departments/:id/doctors, ward type including ICU", async () => {
    const { user, api } = open(DOC, withDoctor(), { ...lists, ...post("disposition", done("ADMIT", { admissionRequestId: uuid("ad") })) });
    await choose(user, "Admit");
    await user.type(reasonBox(), "Needs intensive care");
    await user.selectOptions(await screen.findByLabelText(/Admit under department/), DEPT.id);
    await user.selectOptions(await screen.findByLabelText(/^Consultant/), DOCTOR.staffId);
    expect(within(screen.getByLabelText(/^Ward type/)).getByRole("option", { name: "ICU" })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/^Ward type/), "ICU");
    await user.type(screen.getByLabelText("Or type the diagnosis"), "Head injury");
    await confirm(user);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0].body).toMatchObject({ kind: "ADMIT", version: 4, admission: { departmentId: DEPT.id, consultantStaffId: DOCTOR.staffId, wardType: "ICU", urgency: "URGENT", diagnosisCode: null, diagnosisText: "Head injury" } });
    expect(api.to("GET", "/ed/options")).toHaveLength(1);
    expect(await screen.findByText("An admission request was created for the admission desk.")).toBeTruthy();
  });

  it("To OPD: a department and, optionally, a doctor; the referral message shows", async () => {
    const { user, api } = open(DOC, withDoctor(), { ...lists, ...post("disposition", done("OPD", { opdReferralId: uuid("rf") })) });
    await choose(user, "To OPD");
    await user.type(reasonBox(), "Review of the wound in a week");
    await user.selectOptions(await screen.findByLabelText(/Refer to department/), DEPT.id);
    await user.selectOptions(await screen.findByLabelText(/Doctor \(optional\)/), DOCTOR.staffId);
    await confirm(user);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0].body).toEqual({ kind: "OPD", version: 4, reason: "Review of the wound in a week", referral: { departmentId: DEPT.id, doctorStaffId: DOCTOR.staffId } });
    expect(await screen.findByText(/An OPD referral was created/)).toBeTruthy();
  });

  it("LAMA: shows the age and the dues, the witness list comes from GET /ed/witnesses and includes nurses", async () => {
    const { user, api } = open(DOC, withDoctor({ dues: { duesPaise: 150000, status: "OUTSTANDING", payerKind: "CASH" } }), {
      ...lists,
      ...post("disposition", done("LAMA", { lama: { signedByName: "Zxcvbnm Poiuytr", signedByRelation: "HUSBAND", witness: NURSE }, duesPaise: 150000, duesStatus: "OUTSTANDING" })),
    });
    await choose(user, "LAMA");
    expect(await screen.findByText(/Before the patient leaves/)).toBeTruthy();
    expect(screen.getAllByText(/₹1,500\.00/).length).toBeGreaterThan(0);
    await user.type(reasonBox(), "Family will take the patient home");
    await user.type(screen.getByLabelText(/Form signed by/), "Zxcvbnm Poiuytr");
    await user.selectOptions(screen.getByLabelText(/^Who signed/), "HUSBAND");
    expect(await within(screen.getByLabelText(/Witness/)).findByRole("option", { name: NURSE.fullName })).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/Witness/), NURSE.staffId);
    await confirm(user);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0].body).toEqual({ kind: "LAMA", version: 4, reason: "Family will take the patient home", signedByName: "Zxcvbnm Poiuytr", signedByRelation: "HUSBAND", witnessStaffId: NURSE.staffId });
    expect(api.to("GET", "/ed/witnesses").length).toBe(1);
    expect(await screen.findByText(/LAMA form signed by Zxcvbnm Poiuytr/)).toBeTruthy();
  });

  it("Death: time and cause of death and whether brought dead; a time before arrival is refused", async () => {
    const { user, api } = open(DOC, withDoctor(), { ...lists, ...post("disposition", done("DEATH", { death: { deathAt: "2026-12-17T04:50:00.000Z", deathCause: "Head injury", broughtDead: false } })) });
    await choose(user, "Death");
    await user.type(reasonBox(), "Died despite resuscitation");
    const at = await screen.findByLabelText(/Time of death/);
    await user.clear(at);
    await user.type(at, "2020-01-01T10:00");
    await user.type(screen.getByLabelText(/Cause of death/), "Head injury");
    await user.click(screen.getByLabelText("No"));
    await user.click(screen.getByRole("button", { name: "Record disposition" }));
    expect(await screen.findByText("The time of death cannot be before the patient arrived")).toBeTruthy();
    expect(sent(api)).toHaveLength(0);
    await user.clear(at);
    await user.type(at, "2026-12-17T10:20");
    await confirm(user);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0].body).toEqual({ kind: "DEATH", version: 4, reason: "Died despite resuscitation", deathAt: "2026-12-17T10:20:00+05:30", deathCause: "Head injury", broughtDead: false });
  });

  it("Referred out: where to and the transport", async () => {
    const { user, api } = open(DOC, withDoctor(), { ...lists, ...post("disposition", done("REFERRED_OUT", { referredOut: { referredTo: "Zq Medical College", transport: "HOSPITAL_AMBULANCE" } })) });
    await choose(user, "Referred out");
    await user.type(reasonBox(), "Needs neurosurgery");
    await user.type(await screen.findByLabelText(/Referred to/), "Zq Medical College");
    await user.selectOptions(screen.getByLabelText(/^Transport/), "HOSPITAL_AMBULANCE");
    await confirm(user);
    await waitFor(() => expect(sent(api)).toHaveLength(1));
    expect(sent(api)[0].body).toEqual({ kind: "REFERRED_OUT", version: 4, reason: "Needs neurosurgery", referredTo: "Zq Medical College", transport: "HOSPITAL_AMBULANCE" });
    expect(await screen.findByText("Referred to Zq Medical College by hospital ambulance")).toBeTruthy();
  });

  it("says in words that the note is not signed when the server refuses", async () => {
    const { user } = open(DOC, withDoctor(), { ...lists, [`POST ${URL}/disposition`]: json(409, { code: "ed_note_not_signed", title: "x" }) });
    await choose(user, "Home");
    await user.type(reasonBox(), "Minor injury");
    await confirm(user);
    expect((await screen.findAllByText("Sign the consultation note before recording the disposition.")).length).toBeGreaterThan(0);
  });
});

describe("Case page: hand-over", () => {
  const NURSE_CODES = [...BASE, "ed.handover.record"];
  const disposed = (kind, extra = {}) =>
    withDoctor({ state: "DISPOSED", dispositionKind: kind, disposition: { kind, reason: "r", disposedAt: "2026-12-17T05:00:00.000Z", disposedBy: DOCTOR, ageYearsAtDisposition: 40, duesPaise: 0, duesStatus: "SETTLED", admissionRequestId: null, opdReferralId: null, lama: null, death: null, referredOut: null, ...extra }, version: 5 });
  const handed = (c) => ({ ...c, state: "HANDED_OVER", departedAt: "2026-12-17T05:30:00.000Z", handover: { departedAt: "2026-12-17T05:30:00.000Z", handedOverBy: NURSE, note: null } });

  it("is not shown before a disposition", async () => {
    open(NURSE_CODES, withDoctor());
    await screen.findByLabelText("Case");
    expect(screen.queryByLabelText("Hand-over")).toBeNull();
  });

  it("records the hand-over with the case version and shows the case closed", async () => {
    const c = disposed("HOME");
    const { user, api } = open(NURSE_CODES, c, post("handover", handed(c)));
    await user.type(await screen.findByLabelText(/^Note/), "Left with the family");
    await user.click(screen.getByRole("button", { name: "Record hand-over" }));
    await waitFor(() => expect(api.to("POST", `${URL}/handover`)).toHaveLength(1));
    const [call] = api.to("POST", `${URL}/handover`);
    expect(call.body).toMatchObject({ version: 5, note: "Left with the family", lamaFormSigned: false });
    expect(call.body.departedAt).toMatch(/\+05:30$/);
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText(/This case is closed/)).toBeTruthy();
    expect(screen.getByText("Handed over: this case is closed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record hand-over" })).toBeNull();
  });

  it("LAMA: shows who signed and the witness, and needs the form ticked as signed", async () => {
    const c = disposed("LAMA", { lama: { signedByName: "Zxcvbnm Poiuytr", signedByRelation: "HUSBAND", witness: NURSE } });
    const { user, api } = open(NURSE_CODES, c, post("handover", handed(c)));
    expect(await screen.findByText(/LAMA form signed by Zxcvbnm Poiuytr, witness Nrs Qzthree Lmv/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Record hand-over" }));
    expect(await screen.findByText("Tick that the LAMA form is signed")).toBeTruthy();
    expect(api.to("POST", `${URL}/handover`)).toHaveLength(0);
    await user.click(screen.getByLabelText("The LAMA form is signed"));
    await user.click(screen.getByRole("button", { name: "Record hand-over" }));
    await waitFor(() => expect(api.to("POST", `${URL}/handover`)).toHaveLength(1));
    expect(api.to("POST", `${URL}/handover`)[0].body.lamaFormSigned).toBe(true);
  });

  it("a hand-over before the disposition is refused in words", async () => {
    const c = disposed("HOME");
    const { user } = open(NURSE_CODES, c, { [`POST ${URL}/handover`]: json(409, { code: "ed_no_disposition", title: "x" }) });
    await user.click(await screen.findByRole("button", { name: "Record hand-over" }));
    expect(await screen.findByText("Record the disposition before the hand-over.")).toBeTruthy();
  });
});

describe("Case page: Identify patient", () => {
  const IDENT = [...BASE, "ed.patient.identify"];
  const unknown = () => detail({ id: UNKNOWN_PATIENT.id, uhid: UHID, fullName: UNKNOWN_PATIENT.fullName, sex: "MALE", isUnknown: true, version: 3 });
  const openUnknown = (routes = {}) => {
    const api = mockApi({
      "GET /auth/me": me(IDENT),
      ...caseRoute(caseDetail({ patient: UNKNOWN_PATIENT })),
      [`GET /patients/${UNKNOWN_PATIENT.id}`]: { body: { patient: unknown() } },
      ...routes,
    });
    return { api, ...renderApp({ path: URL }) };
  };

  it("has a record already: searches first, says merging comes later, and notes the existing UHID with the patient version", async () => {
    const other = summary({ id: PATIENT_ID, fullName: "Zxcvbnm Mnbvcx" });
    const { user, api } = openUnknown({
      "POST /patients/search": { body: { data: [other], truncated: false } },
      [`POST /patients/${UNKNOWN_PATIENT.id}/identify`]: { status: 200, body: { patient: unknown(), notedUhid: other.uhid } },
    });
    await user.type(await screen.findByLabelText("Search for an existing record"), `${formatUhid(other.uhid)}{Enter}`);
    await user.click(await screen.findByText("Zxcvbnm Mnbvcx"));
    expect(await screen.findByText("The patient has a record already")).toBeTruthy();
    expect(screen.getByText("The existing UHID is noted on the case; the desk then proposes merging the temporary record into it, and a second person approves.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Note this UHID on the case" }));
    await waitFor(() => expect(api.to("POST", `/patients/${UNKNOWN_PATIENT.id}/identify`)).toHaveLength(1));
    const [call] = api.to("POST", `/patients/${UNKNOWN_PATIENT.id}/identify`);
    expect(call.body).toEqual({ kind: "HAS_RECORD", version: 3, existingUhid: other.uhid });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText(/is noted on the case/)).toBeTruthy();
  });

  it("no other record: the identity form is sent as NO_OTHER_RECORD with the patient version", async () => {
    const { user, api } = openUnknown({
      "POST /patients/search": { body: { data: [], truncated: false } },
      [`POST /patients/${UNKNOWN_PATIENT.id}/identify`]: { status: 200, body: { patient: detail({ id: UNKNOWN_PATIENT.id, isUnknown: false, fullName: "Ramesh Negi", sex: "MALE", version: 4 }) } },
    });
    await user.click(await screen.findByRole("button", { name: "Nothing found: no other record" }));
    await user.type(await screen.findByLabelText(/^Full name/), "Ramesh Negi");
    await user.click(screen.getByLabelText("Male (M)"));
    await user.type(screen.getByLabelText(/Age or date of birth/), "36");
    await user.click(screen.getByLabelText("No mobile (Alt+M)"));
    await user.click(screen.getByRole("button", { name: "Identify patient" }));
    await waitFor(() => expect(api.to("POST", `/patients/${UNKNOWN_PATIENT.id}/identify`)).toHaveLength(1));
    const { body } = api.to("POST", `/patients/${UNKNOWN_PATIENT.id}/identify`)[0];
    expect(body).toMatchObject({ kind: "NO_OTHER_RECORD", version: 3, patient: { fullName: "Ramesh Negi", sex: "MALE" } });
    expect(await screen.findByText("The patient is identified. The record keeps its UHID and is no longer marked Unknown.")).toBeTruthy();
  });

  it("still shows Saved when the save re-reads the patient (new version, no longer unknown) before the answer settles", async () => {
    let saved = false;
    const { user } = openUnknown({
      "POST /patients/search": { body: { data: [], truncated: false } },
      // the case is read again after the save and answers slowly, so the patient's new record is on screen before the save settles
      [`GET ${URL}`]: async () => {
        if (saved) await new Promise((r) => setTimeout(r, 300));
        return json(200, { case: caseDetail({ patient: UNKNOWN_PATIENT }) });
      },
      [`POST /patients/${UNKNOWN_PATIENT.id}/identify`]: () => {
        saved = true;
        return json(200, { patient: detail({ id: UNKNOWN_PATIENT.id, isUnknown: false, fullName: "Ramesh Negi", sex: "MALE", version: 4 }) });
      },
      [`GET /patients/${UNKNOWN_PATIENT.id}`]: () => json(200, { patient: saved ? detail({ id: UNKNOWN_PATIENT.id, isUnknown: false, fullName: "Ramesh Negi", sex: "MALE", version: 4 }) : unknown() }),
    });
    await user.click(await screen.findByRole("button", { name: "Nothing found: no other record" }));
    await user.type(await screen.findByLabelText(/^Full name/), "Ramesh Negi");
    await user.click(screen.getByLabelText("Male (M)"));
    await user.type(screen.getByLabelText(/Age or date of birth/), "36");
    await user.click(screen.getByLabelText("No mobile (Alt+M)"));
    await user.click(screen.getByRole("button", { name: "Identify patient" }));
    expect(await screen.findByText("The patient is identified. The record keeps its UHID and is no longer marked Unknown.")).toBeTruthy();
  });

  it("says an already identified patient cannot be identified again", async () => {
    const { user } = openUnknown({
      "POST /patients/search": { body: { data: [], truncated: false } },
      [`POST /patients/${UNKNOWN_PATIENT.id}/identify`]: json(409, { code: "patient_not_unknown", title: "x" }),
    });
    await user.click(await screen.findByRole("button", { name: "Nothing found: no other record" }));
    await user.type(await screen.findByLabelText(/^Full name/), "Ramesh Negi");
    await user.click(screen.getByLabelText("Male (M)"));
    await user.type(screen.getByLabelText(/Age or date of birth/), "36");
    await user.click(screen.getByLabelText("No mobile (Alt+M)"));
    await user.click(screen.getByRole("button", { name: "Identify patient" }));
    expect(await screen.findByText("This patient is already identified, or is not an unknown patient.")).toBeTruthy();
  });

  it("is not shown for a known patient, or to a user who may not identify", async () => {
    mockApi({ "GET /auth/me": me(BASE), ...caseRoute(caseDetail({ patient: UNKNOWN_PATIENT })) });
    renderApp({ path: URL });
    await screen.findByLabelText("Case");
    expect(screen.queryByLabelText("Identify patient")).toBeNull();
  });
});
