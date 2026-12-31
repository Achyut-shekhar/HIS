// @vitest-environment jsdom
// New OPD visit: the front office chooses department, doctor, visit type,
// consultation and payer; never a price. The attempt's Idempotency-Key is
// kept across a retry. Each refusal is said in plain words.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { RUPEE } from "../../../shared/rupees.js";
import { detail } from "../../patients/test-fixtures.js";
import { json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";
import { CONS_FU, CONS_NEW, DR_ONE, DR_TWO, FRONT_OFFICE, MEDICINE, OPTIONS, PANEL, PATIENT_ID, SURGERY, UUID_V4, uuid, visitView, waitingVisit } from "../test-fixtures.js";

const PATIENT = detail({ id: PATIENT_ID });
const PATH = `/patients/${PATIENT_ID}/visits/new`;
const POST = `/opd/patients/${PATIENT_ID}/visits`;

function routes(extra = {}) {
  return {
    "GET /auth/me": me(FRONT_OFFICE),
    [`GET /patients/${PATIENT_ID}`]: { body: { patient: PATIENT } },
    "GET /opd/departments": { body: { departments: [MEDICINE, SURGERY] } },
    [`GET /opd/departments/${MEDICINE.id}/options`]: { body: OPTIONS },
    [`GET /opd/departments/${SURGERY.id}/options`]: { body: { doctors: [], services: [CONS_NEW], panels: [] } },
    [`GET /opd/patients/${PATIENT_ID}/visits`]: { body: { visits: [], lastVisits: [{ department: { id: MEDICINE.id, name: "Medicine" }, serviceDate: "2026-11-02", visitId: uuid("f9") }] } },
    ...extra,
  };
}

async function open(extra, codes) {
  const api = mockApi({ ...routes(extra), ...(codes ? { "GET /auth/me": me(codes) } : {}) });
  const app = renderApp({ path: PATH });
  return { api, ...app };
}

/** Fills the form: Medicine, Dr Two, `type`, the follow-up consultation. */
async function chooseDepartment(user, name) {
  await screen.findByRole("option", { name });
  await user.selectOptions(screen.getByLabelText(/^Department/), name);
}

async function fill(user, { type = "Follow-up" } = {}) {
  await chooseDepartment(user, "Medicine");
  await waitFor(() => expect(screen.getByLabelText(/^Doctor/).disabled).toBe(false));
  await user.selectOptions(screen.getByLabelText(/^Doctor/), DR_TWO.fullName);
  await user.click(screen.getByRole("radio", { name: type }));
  await user.selectOptions(screen.getByLabelText(/^Consultation/), CONS_FU.name);
}

describe("NewVisitPage", () => {
  it("a cash visit: sends the choices (no price) with an Idempotency-Key, then opens the visit with the next step", async () => {
    const created = visitView({ doctor: DR_TWO, visitType: "FOLLOW_UP" });
    const { user, api, router } = await open({ [`POST ${POST}`]: { status: 201, body: { visit: created } } });
    expect(await screen.findByRole("heading", { level: 2, name: "New OPD visit" })).toBeTruthy();
    expect((await screen.findByLabelText("Patient")).textContent).toContain(PATIENT.fullName);
    await fill(user);
    expect(screen.getByText("Last visit to this department: 2 Nov 2026")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Cash" }).checked).toBe(true);
    expect(document.body.textContent).not.toContain(RUPEE); // front office never sees a price
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/opd/visits/${created.id}`));
    const [post] = api.to("POST", POST);
    expect(post.body).toEqual({ departmentId: MEDICINE.id, doctorStaffId: DR_TWO.staffId, serviceId: CONS_FU.id, visitType: "FOLLOW_UP", payer: { kind: "CASH" } });
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText("Send the patient to the cashier to pay the consultation fee. The token is given there.")).toBeTruthy();
    expect(api.to("GET", `/opd/visits/${created.id}`)).toHaveLength(0); // the saved visit is shown as the server sent it
  });

  it("a panel visit sends the panel and its reference; the token is given at once", async () => {
    const created = waitingVisit({ payer: { kind: "PANEL", priceListName: PANEL.name, reference: "POL 77" }, fee: { status: "PANEL" } });
    const { user, api } = await open({ [`POST ${POST}`]: { status: 201, body: { visit: created } } });
    await fill(user, { type: "New" });
    await user.click(screen.getByRole("radio", { name: "Panel" }));
    expect(screen.getByLabelText(/^Panel name/).value).toBe(PANEL.id); // the only panel is chosen
    await user.type(screen.getByLabelText(/^Panel reference/), "  POL  77 ");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText(`Token 7. Print the token and send the patient to ${DR_ONE.fullName}.`)).toBeTruthy();
    expect(api.to("POST", POST)[0].body.payer).toEqual({ kind: "PANEL", priceListId: PANEL.id, reference: "POL 77" });
  });

  it("asks for what is missing and sends nothing", async () => {
    const { user, api } = await open();
    await screen.findByLabelText(/^Department/);
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    expect(await screen.findByText("Choose the department")).toBeTruthy();
    expect(screen.getByText("Choose New or Follow-up")).toBeTruthy();
    await chooseDepartment(user, "Medicine");
    await user.click(await screen.findByRole("radio", { name: "Panel" }));
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    expect(await screen.findByText("Enter the panel's reference number")).toBeTruthy();
    expect(api.to("POST", POST)).toHaveLength(0);
  });

  it("a department with no doctor who can see patients says so", async () => {
    const { user } = await open();
    await chooseDepartment(user, "Surgery");
    expect(await screen.findByText(/No doctor in this department can see patients now/)).toBeTruthy();
    expect(screen.getByLabelText(/^Doctor/).disabled).toBe(true);
    expect(screen.queryByText(/Last visit to this department/)).toBeNull();
  });

  it("409 visit_exists: says so and opens the visit there is", async () => {
    const existing = uuid("f2");
    const { user } = await open({ [`POST ${POST}`]: json(409, { code: "visit_exists", title: "Exists", visitId: existing }) });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    expect(await screen.findByText("This patient already has a visit with this doctor today. Open it instead of making a second one.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the visit" }).getAttribute("href")).toBe(`/opd/visits/${existing}`);
  });

  it.each([
    ["NO_CURRENT_REGISTRATION", "This doctor cannot see patients now: the doctor has no current verified medical registration. Choose another doctor, or ask HR or IT."],
    ["NOT_IN_DEPARTMENT", "This doctor cannot see patients now: the doctor is not in this department. Choose another doctor, or ask HR or IT."],
    [undefined, "This doctor cannot see patients now. Choose another doctor, or ask HR or IT."],
  ])("409 doctor_not_eligible (%s): in words, and the doctors are read again", async (reason, words) => {
    const { user, api } = await open({ [`POST ${POST}`]: json(409, { code: "doctor_not_eligible", title: "No", reason }) });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    expect(await screen.findByText(words)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", `/opd/departments/${MEDICINE.id}/options`).length).toBeGreaterThan(1));
  });

  it("422: the server's field error shows on its field", async () => {
    const { user } = await open({
      [`POST ${POST}`]: json(422, { code: "validation_failed", title: "Invalid", errors: [{ field: "serviceId", message: "Not a consultation of this department" }] }),
    });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    expect(await screen.findByText("Not a consultation of this department")).toBeTruthy();
  });

  it("the network fails: Not sure this was saved, and Retry sends the same key and body", async () => {
    const created = visitView();
    const { user, api, router } = await open({ [`POST ${POST}`]: [NETWORK_DOWN, { status: 201, body: { visit: created } }] });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    const alert = await screen.findByText("Not sure this was saved");
    expect(alert).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/opd/visits/${created.id}`));
    const [first, second] = api.to("POST", POST);
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
    expect(second.body).toEqual(first.body);
  });

  it("422 idempotency_key_reused: the earlier attempt was saved; open it", async () => {
    const { user } = await open({ [`POST ${POST}`]: json(422, { code: "idempotency_key_reused", title: "Reused", resourceId: uuid("f3") }) });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create visit (Ctrl+Enter)" }));
    expect(await screen.findByText("Your earlier attempt was already saved.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the visit" }).getAttribute("href")).toBe(`/opd/visits/${uuid("f3")}`);
  });

  it("a merged record cannot take a visit", async () => {
    const survivor = uuid(62);
    mockApi({ ...routes(), [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID, status: "MERGED", mergedInto: { id: survivor, uhid: PATIENT.uhid } }) } } });
    renderApp({ path: PATH });
    expect(await screen.findByText(/cannot take a visit/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Department/)).toBeNull();
  });

  it("without opd.visit.create: no access, and nothing is asked", async () => {
    const { api } = await open({}, ["patients.patient.read", "opd.visit.read"]);
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
    expect(api.calls.filter((c) => c.path.startsWith("/opd") || c.path.startsWith("/patients"))).toEqual([]);
  });
});

describe("the patient's page", () => {
  const visits = [
    { ...waitingVisit(), department: { id: MEDICINE.id, name: "Medicine" } },
    { ...visitView({ id: uuid("f4"), status: "CANCELLED", serviceDate: "2026-12-01" }) },
  ];

  it("front office: New OPD visit opens the form; the Visits card lists the recent visits", async () => {
    mockApi({ ...routes(), [`GET /opd/patients/${PATIENT_ID}/visits`]: { body: { visits, lastVisits: [] } } });
    const { user, router } = renderApp({ path: `/patients/${PATIENT_ID}` });
    const table = await screen.findByRole("table", { name: "Visits" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      `16 Dec 2026Medicine${DR_ONE.fullName}New7Waiting`,
      `1 Dec 2026Medicine${DR_ONE.fullName}New-Cancelled`,
    ]);
    expect(within(rows[0]).getByRole("link").getAttribute("href")).toBe(`/opd/visits/${visits[0].id}`);
    await user.click(screen.getByRole("link", { name: "New OPD visit" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(PATH));
  });

  it("a doctor sees the visits but cannot start one; without OPD access neither shows", async () => {
    mockApi({ ...routes(), "GET /auth/me": me(["patients.patient.read", "opd.visit.read", "opd.consult.queue"]), [`GET /opd/patients/${PATIENT_ID}/visits`]: { body: { visits: [], lastVisits: [] } } });
    renderApp({ path: `/patients/${PATIENT_ID}` });
    expect(await screen.findByText("No OPD visit in the last 90 days.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "New OPD visit" })).toBeNull();
  });

  it("with patient access only: no OPD button or card, and no OPD request", async () => {
    const api = mockApi({ ...routes(), "GET /auth/me": me(["patients.patient.read"]) });
    renderApp({ path: `/patients/${PATIENT_ID}` });
    await screen.findByText("Registration details");
    expect(screen.queryByRole("link", { name: "New OPD visit" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Visits" })).toBeNull();
    expect(api.calls.filter((c) => c.path.startsWith("/opd"))).toEqual([]);
  });
});
