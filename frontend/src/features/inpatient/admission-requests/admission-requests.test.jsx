// @vitest-environment jsdom
// The admission desk's screens: the list (urgent first as the server orders
// it, with waiting time), a request's details, and Admitted / Cancel that send
// the request's version.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { DR_ONE, MEDICINE, UHID, uuid } from "../../opd/test-fixtures.js";

const DESK = ["inpatient.admission_request.read", "inpatient.admission_request.handle"];
const ID = uuid("a9");
const request = (over = {}) => ({
  id: ID,
  version: 2,
  status: "REQUESTED",
  patient: { id: uuid(61), uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE" },
  department: { id: MEDICINE.id, name: "Medicine" },
  consultant: { staffId: DR_ONE.staffId, fullName: DR_ONE.fullName },
  wardType: "ICU",
  urgency: "URGENT",
  diagnosis: { code: "J06.9", text: "Acute upper respiratory infection" },
  requestedAt: "2026-12-16T04:00:00.000Z",
  waitingMinutes: 135,
  note: "Needs oxygen",
  ...over,
});

describe("Admission requests list", () => {
  it("shows each request with urgency, ward type, diagnosis and how long it has waited", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      "GET /inpatient/admission-requests?status=REQUESTED": { body: { requests: [request(), request({ id: uuid("b9"), urgency: "ROUTINE", waitingMinutes: 30, wardType: "GENERAL" })] } },
    });
    renderApp({ path: "/inpatient/admission-requests" });
    const table = await screen.findByRole("table", { name: "Admission requests" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Urgent");
    expect(rows[0].textContent).toContain("ICU");
    expect(rows[0].textContent).toContain("J06.9 Acute upper respiratory infection");
    expect(rows[0].textContent).toContain("2 h 15 min");
    expect(rows[0].textContent).toContain(formatUhid(UHID));
    expect(rows[1].textContent).toContain("Routine");
    expect(within(rows[0]).getByRole("link", { name: /Open the admission request/ }).getAttribute("href")).toBe(`/inpatient/admission-requests/${ID}`);
  });

  it("says when nobody is waiting, and is closed to a user without the permission", async () => {
    mockApi({ "GET /auth/me": me(DESK), "GET /inpatient/admission-requests?status=REQUESTED": { body: { requests: [] } } });
    renderApp({ path: "/inpatient/admission-requests" });
    expect(await screen.findByText("No patient is waiting for admission.")).toBeTruthy();
  });

  it("a user without the permission does not get the list", async () => {
    const api = mockApi({ "GET /auth/me": me(["patients.patient.read"]) });
    renderApp({ path: "/inpatient/admission-requests" });
    await waitFor(() => expect(screen.queryByRole("table", { name: "Admission requests" })).toBeNull());
    expect(api.to("GET", "/inpatient/admission-requests?status=REQUESTED")).toHaveLength(0);
  });
});

describe("one admission request", () => {
  const path = `/inpatient/admission-requests/${ID}`;

  it("Admitted sends the version and the optional IP number", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${ID}`]: { body: { request: request() } },
      [`POST /inpatient/admission-requests/${ID}/admitted`]: { body: { request: request({ status: "ADMITTED_EXTERNALLY" }) } },
    });
    const { user } = renderApp({ path });
    expect(await screen.findByText("Needs oxygen")).toBeTruthy();
    expect(screen.getByText("2 h 15 min")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Admitted" }));
    await user.type(await screen.findByLabelText(/IP number from the current system/), "IP-2026-77");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Admitted" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/admission-requests/${ID}/admitted`)).toHaveLength(1));
    expect(api.to("POST", `/inpatient/admission-requests/${ID}/admitted`)[0].body).toEqual({ version: 2, externalIpNumber: "IP-2026-77" });
  });

  it("Cancel needs a reason and sends it with the version", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${ID}`]: { body: { request: request() } },
      [`POST /inpatient/admission-requests/${ID}/cancel`]: { body: { request: request({ status: "CANCELLED" }) } },
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Cancel request" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    expect(await within(dialog).findByText("Say why the request is cancelled (at least 3 characters)")).toBeTruthy();
    expect(api.to("POST", `/inpatient/admission-requests/${ID}/cancel`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Patient declined");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/admission-requests/${ID}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/inpatient/admission-requests/${ID}/cancel`)[0].body).toEqual({ version: 2, reason: "Patient declined" });
  });

  it("a request already handled on another screen is said in words", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${ID}`]: { body: { request: request() } },
      [`POST /inpatient/admission-requests/${ID}/admitted`]: json(409, { code: "invalid_state", title: "No" }),
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Admitted" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Admitted" }));
    expect(await screen.findByText(/already handled/)).toBeTruthy();
  });

  it("a handled request shows what was recorded and offers no action", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${ID}`]: { body: { request: request({ status: "ADMITTED_EXTERNALLY", externalIpNumber: "IP-9", handledAt: "2026-12-16T07:00:00.000Z" }) } },
    });
    renderApp({ path });
    expect(await screen.findByText("IP number from the current system: IP-9")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Admitted" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel request" })).toBeNull();
  });

  it("an admitted request says Admitted and links to the admission when its id is known", async () => {
    const adm = uuid(77);
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admission-requests/${ID}`]: { body: { request: request({ status: "ADMITTED", liveAdmissionId: adm, handledAt: "2026-12-16T07:00:00.000Z" }) } },
    });
    renderApp({ path });
    expect((await screen.findAllByText("Admitted")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Unknown")).toBeNull();
    expect(screen.getByRole("link", { name: "Open the admission" }).getAttribute("href")).toBe(`/inpatient/admissions/${adm}`);
  });

  it("a waiting request with a started admission offers Open admission, not Start admission", async () => {
    const adm = uuid(78);
    mockApi({ "GET /auth/me": me([...DESK, "inpatient.admission.manage"]), [`GET /inpatient/admission-requests/${ID}`]: { body: { request: request({ liveAdmissionId: adm }) } } });
    renderApp({ path });
    expect((await screen.findByRole("link", { name: "Open admission" })).getAttribute("href")).toBe(`/inpatient/admissions/${adm}`);
    expect(screen.queryByRole("button", { name: "Start admission" })).toBeNull();
  });
});
