// @vitest-environment jsdom
// New arrival: the three modes (known, new, unknown patient), the body each sends, the Idempotency-Key, the visit number
// shown at once, and the refusal for a patient who already has an open case. The API is faked at fetch().
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { json, me, mockApi, renderApp } from "../../test/render.jsx";
import { UUID_V4 } from "../opd/test-fixtures.js";
import { summary, uuid } from "../patients/test-fixtures.js";
import { CASE_ID, EDPATIENT, PATIENT_ID, UHID, UNKNOWN_PATIENT } from "./test-fixtures.js";

const DESK = ["patients.patient.read", "ed.case.read", "ed.case.register"];
const REGISTERED = (patient = EDPATIENT) => ({ status: 201, body: { case: { encounterId: CASE_ID, visitNo: "1234567897", version: 0, patient, state: "WAITING_FOR_TRIAGE" } } });

function open(routes = {}) {
  const api = mockApi({ "GET /auth/me": me(DESK), "GET /ed/options": { body: { panels: [{ id: uuid("c2"), name: "Zqtpa panel" }], departments: [] } }, ...routes });
  return { api, ...renderApp({ path: "/ed/arrival" }) };
}

describe("New arrival", () => {
  it("is closed to a user without ed.case.register", async () => {
    mockApi({ "GET /auth/me": me(["patients.patient.read", "ed.case.read"]) });
    renderApp({ path: "/ed/arrival" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });

  it("an unknown patient: only the sex, the estimated age and the arrival mode are asked, and no name is sent", async () => {
    const { user, api } = open({ "POST /ed/cases": REGISTERED(UNKNOWN_PATIENT) });
    await user.click(await screen.findByText("Unknown patient"));
    const group = await screen.findByRole("group", { name: "Unknown patient" });
    expect(within(group).queryByLabelText(/Full name/)).toBeNull();
    await user.click(within(group).getByLabelText("Male"));
    await user.type(within(group).getByLabelText(/Estimated age/), "35");
    await user.selectOptions(screen.getByLabelText(/How did the patient arrive/), "AMBULANCE");
    await user.click(screen.getByRole("button", { name: "Register arrival" }));
    expect(await screen.findByText("Registered")).toBeTruthy();
    expect(screen.getByText("Unknown male, about 35", { exact: false })).toBeTruthy();
    expect(screen.getByText("1234567897")).toBeTruthy();
    const [call] = api.to("POST", "/ed/cases");
    expect(call.body).toEqual({ patient: { kind: "UNKNOWN", sex: "MALE", ageYears: 35 }, arrivalMode: "AMBULANCE", broughtBy: null, chiefComplaint: null, payer: { kind: "CASH" } });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(screen.getByRole("link", { name: "Open the case" }).getAttribute("href")).toBe(`/ed/cases/${CASE_ID}`);
  });

  it("a new patient: name, age, sex, an optional mobile and who brought them", async () => {
    const { user, api } = open({ "POST /ed/cases": REGISTERED() });
    await user.click(await screen.findByText("New patient"));
    await user.type(await screen.findByLabelText(/Full name/), "Qwertyu Asdfghj");
    await user.click(screen.getByLabelText("Female"));
    await user.type(screen.getByLabelText(/Age or date of birth/), "40");
    await user.selectOptions(screen.getByLabelText(/How did the patient arrive/), "WALK_IN");
    await user.type(screen.getByLabelText("Name"), "Zxcvbnm Poiuytr");
    await user.type(screen.getByLabelText("Relation"), "Husband");
    await user.click(screen.getByRole("button", { name: "Register arrival" }));
    expect(await screen.findByText("Registered")).toBeTruthy();
    const body = api.to("POST", "/ed/cases")[0].body;
    expect(body.patient).toMatchObject({ kind: "NEW", fullName: "Qwertyu Asdfghj", sex: "FEMALE", mobile: null });
    expect(body.broughtBy).toEqual({ name: "Zxcvbnm Poiuytr", phone: null, relation: "Husband" });
    expect(body.arrivalMode).toBe("WALK_IN");
    expect(JSON.stringify(body)).not.toMatch(/price|amount|paise/i);
  });

  it("a known patient: search, choose, register; the panel list comes from GET /ed/options", async () => {
    const found = summary({ id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj" });
    const { user, api } = open({ "POST /patients/search": { body: { data: [found], truncated: false } }, "POST /ed/cases": REGISTERED() });
    await user.type(await screen.findByLabelText("Search for the patient"), `${formatUhid(UHID)}{Enter}`);
    await user.click(await screen.findByText("Qwertyu Asdfghj"));
    await user.selectOptions(screen.getByLabelText(/How did the patient arrive/), "POLICE");
    await user.click(screen.getByLabelText("Panel"));
    expect(await screen.findByRole("option", { name: "Zqtpa panel" })).toBeTruthy();
    expect(api.to("GET", "/ed/options").length).toBe(1);
    await user.click(screen.getByLabelText("Cash"));
    await user.click(screen.getByRole("button", { name: "Register arrival" }));
    expect(await screen.findByText("Registered")).toBeTruthy();
    expect(api.to("POST", "/ed/cases")[0].body.patient).toEqual({ kind: "EXISTING", patientId: PATIENT_ID });
  });

  it("refuses a second open case for a patient, with a link to the open one", async () => {
    const found = summary({ id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj" });
    const { user } = open({
      "POST /patients/search": { body: { data: [found], truncated: false } },
      "POST /ed/cases": json(409, { code: "ed_case_open_exists", title: "Open case", encounterId: CASE_ID }),
    });
    await user.type(await screen.findByLabelText("Search for the patient"), `${formatUhid(UHID)}{Enter}`);
    await user.click(await screen.findByText("Qwertyu Asdfghj"));
    await user.selectOptions(screen.getByLabelText(/How did the patient arrive/), "WALK_IN");
    await user.click(screen.getByRole("button", { name: "Register arrival" }));
    expect(await screen.findByText(/already has an open emergency case/)).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("link", { name: "Open the case" }).getAttribute("href")).toBe(`/ed/cases/${CASE_ID}`));
  });

  it("asks for what is missing and sends nothing", async () => {
    const { user, api } = open();
    await user.click(await screen.findByText("Unknown patient"));
    await user.click(screen.getByRole("button", { name: "Register arrival" }));
    expect((await screen.findAllByText(/Choose|Enter the estimated age/)).length).toBeGreaterThan(0);
    expect(api.to("POST", "/ed/cases")).toHaveLength(0);
  });
});
