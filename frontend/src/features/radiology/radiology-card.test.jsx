// @vitest-environment jsdom
// The doctor's Imaging card on the visit page (status words, released report with
// the impression first, accession number, Open images or the PACS search words,
// Print report, the critical banner with Acknowledge), the OPD order form's
// clinical question and contrast status for imaging, and the combined Critical
// values page. The fakes answer in the API's shapes.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { PATIENT_ID, VISIT_ID, waitingVisit } from "../opd/test-fixtures.js";
import { CRITICAL_ID, DOCTOR_RADIOLOGY, NURSE_RADIOLOGY, RADIOLOGIST, SUPERINTENDENT, UUID_V4, cardStudy, criticalEntry, reportView, uuid } from "./test-fixtures.js";

const IMAGING = `GET /radiology/visits/${VISIT_ID}/imaging`;
const DOCTOR = ["opd.visit.read", "opd.order.read", ...DOCTOR_RADIOLOGY, ...NURSE_RADIOLOGY];
const visit = waitingVisit({ status: "IN_CONSULTATION", version: 2 });

function open(codes, studies, extra = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } },
    [`GET /opd/visits/${VISIT_ID}/orders`]: { body: { visitId: VISIT_ID, items: [] } },
    [IMAGING]: { body: { visitId: VISIT_ID, studies } },
    ...extra,
  });
  return { api, ...renderApp({ path: `/opd/visits/${VISIT_ID}` }) };
}

describe("Imaging card", () => {
  it("says each study's status in words, the accession number and the PACS search words; no report text before release", async () => {
    open(DOCTOR, [
      cardStudy({ status: "WAITING_FOR_PAYMENT", statusText: "Waiting for payment" }),
      cardStudy({ orderItemId: uuid("e2"), name: "Zq MRI brain", status: "BOOKED", statusText: "Booked", booking: { startsAt: "2026-12-18T04:50:00.000Z", machineName: "MRI 1.5 T", text: "Booked for 18 Dec, 10:20 (MRI 1.5 T)" }, accession: "RD-2627-000002", pacsSearchText: "Search the PACS for accession RD-2627-000002" }),
      cardStudy({ orderItemId: uuid("e3"), name: "Zq X-ray knee", status: "DONE_REPORT_PENDING", statusText: "Done, report pending", accession: "RD-2627-000003", pacsSearchText: "Search the PACS for accession RD-2627-000003" }),
    ]);
    const card = await screen.findByLabelText("Imaging");
    expect(await within(card).findByText("Waiting for payment")).toBeTruthy();
    expect(within(card).getByText("Booked for 18 Dec, 10:20 (MRI 1.5 T)")).toBeTruthy();
    expect(within(card).getByText("Done, report pending")).toBeTruthy();
    expect(within(card).getByText(/Search the PACS for accession RD-2627-000002/)).toBeTruthy();
    expect(within(card).queryByText("Impression")).toBeNull();
    expect(within(card).queryByRole("link", { name: "Open images" })).toBeNull();
  });

  it("a released report shows the impression first, the accession number, Open images, and prints", async () => {
    const printed = [];
    vi.stubGlobal("print", vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null)));
    const { user } = open(DOCTOR, [
      cardStudy({ status: "REPORT_READY", statusText: "Report ready", accession: "RD-2627-000001", released: reportView(), pacsUrl: "https://pacs.example.org/viewer?acc=RD-2627-000001" }),
    ]);
    const card = await screen.findByLabelText("Imaging");
    const text = (await within(card).findByText("Normal CT head.")).closest('[role="listitem"]').textContent;
    expect(text.indexOf("Impression")).toBeLessThan(text.indexOf("Findings"));
    expect(text.indexOf("Findings")).toBeLessThan(text.indexOf("Technique"));
    expect(within(card).getByText("RD-2627-000001")).toBeTruthy();
    const link = within(card).getByRole("link", { name: "Open images" });
    expect(link.getAttribute("href")).toBe("https://pacs.example.org/viewer?acc=RD-2627-000001");
    expect(link.getAttribute("rel")).toContain("noopener");
    await user.click(within(card).getByRole("button", { name: "Print report" }));
    await waitFor(() => expect(printed).toHaveLength(1));
    expect(printed[0]).toContain("Radiology report: Zq CT head, version 1");
  });

  it("an amended report says so; a contrast study shows the kidney status", async () => {
    open(DOCTOR, [
      cardStudy({
        status: "AMENDED",
        statusText: "Amended",
        usesContrast: true,
        contrast: { status: "OK", text: "Kidney function checked", creatinine: { value: "1.1", at: "2026-12-10T05:00:00.000Z" } },
        accession: "RD-2627-000001",
        released: reportView({ versionNo: 2, latestVersionNo: 2, amended: true, amendReason: "Missed old infarct" }),
      }),
    ]);
    const card = await screen.findByLabelText("Imaging");
    expect(await within(card).findByText(/Amended \(version 2\): Missed old infarct/)).toBeTruthy();
    expect(within(card).getByText(/Contrast: Kidney function checked \(creatinine 1.1 mg\/dL/)).toBeTruthy();
  });

  it("a critical finding not yet released is shown without any text; the ordering doctor can Acknowledge", async () => {
    const { user, api } = open(
      DOCTOR,
      [cardStudy({ status: "DONE_REPORT_PENDING", statusText: "Done, report pending", criticalPending: true, critical: { id: CRITICAL_ID, status: "open", acknowledgeable: true } })],
      { [`POST /radiology/critical/${CRITICAL_ID}/acknowledge`]: { status: 201, body: { entry: { id: CRITICAL_ID, status: "closed" } } } },
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The radiologist has recorded a critical finding. The report is not released yet.");
    await user.click(within(alert).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `/radiology/critical/${CRITICAL_ID}/acknowledge`)).toHaveLength(1));
  });

  it("the OPD nurse sees status words only", async () => {
    open(["opd.visit.read", "opd.order.read", ...NURSE_RADIOLOGY], [cardStudy({ status: "TO_BE_BOOKED", statusText: "To be booked" })]);
    const card = await screen.findByLabelText("Imaging");
    expect(await within(card).findByText("To be booked")).toBeTruthy();
    expect(within(card).queryByText("Impression")).toBeNull();
  });

  it("front office gets no card and no request", async () => {
    const { api } = open(["opd.visit.read", "opd.order.read"], []);
    await screen.findByText("Orders");
    expect(screen.queryByLabelText("Imaging")).toBeNull();
    expect(api.to("GET", `/radiology/visits/${VISIT_ID}/imaging`)).toHaveLength(0);
  });

  it("a visit with no imaging shows no card", async () => {
    open(DOCTOR, []);
    await waitFor(() => expect(screen.queryByLabelText("Imaging")).toBeNull());
  });
});

describe("the order form for imaging", () => {
  const CT_C = { id: uuid("a9"), code: "RAD-CT-ABD-C", name: "CT abdomen with contrast", category: "INVESTIGATION", departmentName: "Radiology" };
  const ORDERER = ["patients.patient.read", "patients.allergy.read", "patients.allergy.record", "opd.visit.read", "opd.consult.queue", "opd.consult.note", "opd.note.read", "opd.order.place", "opd.order.read"];
  const DIGEST = "a".repeat(64);
  const REVIEWED = { id: uuid("r1"), visitId: VISIT_ID, reviewedAt: "2026-12-16T05:05:00.000Z", reviewedBy: { displayName: "Dr Zqone" }, listDigest: DIGEST };
  function form(check) {
    const api = mockApi({
      "GET /auth/me": me(ORDERER),
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } },
      [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit, sets: [] } },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: { patientId: PATIENT_ID, state: "NONE_KNOWN", allergies: [], listDigest: DIGEST, version: 1, review: REVIEWED } },
      [`GET /opd/visits/${VISIT_ID}/note`]: { body: { visitId: VISIT_ID, mine: true, note: null } },
      [`GET /opd/visits/${VISIT_ID}/orders`]: { body: { visitId: VISIT_ID, items: [] } },
      "GET /opd/orderables?q=contrast": { body: { orderables: [CT_C] } },
      [`GET /opd/visits/${VISIT_ID}/contrast-check`]: { body: { check } },
      [`POST /opd/visits/${VISIT_ID}/orders`]: { status: 201, body: { visitId: VISIT_ID, items: [] } },
    });
    return { api, ...renderApp({ path: `/opd/visits/${VISIT_ID}/consultation` }) };
  }

  it("requires a clinical question, shows the creatinine status, and sends the question as the note", async () => {
    const { user, api } = form({ status: "NO_CREATININE", text: "No creatinine in the last 30 days: order kidney function tests first", creatinine: null });
    const panel = await screen.findByLabelText("Orders");
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "contrast");
    await user.click(await within(panel).findByRole("button", { name: `Add ${CT_C.name}` }));
    expect(await within(panel).findByText(/Contrast study: No creatinine in the last 30 days: order kidney function tests first/)).toBeTruthy();
    await user.click(within(panel).getByRole("button", { name: "Place orders" }));
    expect(await within(panel).findByText(/Write the clinical question for CT abdomen with contrast/)).toBeTruthy();
    expect(api.to("POST", `/opd/visits/${VISIT_ID}/orders`)).toHaveLength(0);
    await user.type(within(panel).getByLabelText(/^Clinical question for CT abdomen with contrast/), "Abdominal pain, rule out abscess");
    await user.click(within(panel).getByRole("button", { name: "Place orders" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/orders`)).toHaveLength(1));
    const req = api.to("POST", `/opd/visits/${VISIT_ID}/orders`)[0];
    expect(req.body).toEqual({ items: [{ serviceId: CT_C.id, priority: "ROUTINE", note: "Abdominal pain, rule out abscess" }] });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("shows the latest creatinine when there is one", async () => {
    const { user } = form({ status: "OK", text: "Kidney function checked", creatinine: { value: "1.1", at: "2026-12-10T05:00:00.000Z" } });
    const panel = await screen.findByLabelText("Orders");
    await user.type(within(panel).getByLabelText("Search tests and procedures"), "contrast");
    await user.click(await within(panel).findByRole("button", { name: `Add ${CT_C.name}` }));
    expect(await within(panel).findByText(/creatinine 1.1 mg\/dL, 10 Dec 2026/)).toBeTruthy();
  });
});

describe("Critical values with radiology entries", () => {
  const labEntry = {
    id: uuid("c1"),
    status: "open",
    openedAt: "2026-12-17T05:00:00.000Z",
    ageMinutes: 12,
    testName: "Zq complete blood count",
    parameter: "Haemoglobin",
    value: "6.1",
    flag: "CRITICAL_LOW",
    patient: criticalEntry().patient,
    doctor: { staffId: uuid("a1"), fullName: "Dr Zqone Kxw" },
    verifiedBy: { staffId: uuid("b1"), fullName: "Kz Technician" },
    closedAt: null,
    closedHow: null,
    recipient: null,
  };
  const search = (path, entries, overdue) => ({ [`POST ${path}`]: (call) => ({ body: { entries: call.body.status === "closed" ? [] : entries, overdueCount: overdue, nextCursor: null } }) });

  it("lists lab and radiology together with a source tag; the overdue count adds both; Record calls the radiology module for a radiology entry", async () => {
    const late = criticalEntry({ status: "overdue", ageMinutes: 45 });
    const api = mockApi({
      "GET /auth/me": me([...RADIOLOGIST, "lab.critical.oversee", "lab.critical.record"]),
      ...search("/lab/critical/search", [labEntry], 0),
      ...search("/radiology/critical/search", [late], 1),
      [`POST /radiology/critical/${CRITICAL_ID}/communication`]: { status: 201, body: { entry: criticalEntry({ status: "closed" }) } },
    });
    const { user } = renderApp({ path: "/lab/critical" });
    const list = await screen.findByRole("list", { name: "Critical values needing action" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    const cards = within(list).getAllByRole("listitem");
    expect(within(cards[0]).getByText("Radiology")).toBeTruthy(); // overdue first
    expect(within(cards[0]).getByText("Overdue")).toBeTruthy();
    expect(within(cards[0]).getByText("Zq CT head")).toBeTruthy();
    expect(within(cards[0]).getByText("Critical finding")).toBeTruthy();
    expect(within(cards[1]).getByText("Lab")).toBeTruthy();
    expect(within(cards[1]).getByText("Zq complete blood count: Haemoglobin 6.1")).toBeTruthy();
    expect(screen.getByText("1 overdue")).toBeTruthy();
    await user.click(within(cards[0]).getByRole("button", { name: /Record who was told/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/critical finding for Qwertyu Asdfghj/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Name of the person told"), "Dr Zqone Kxw");
    await user.type(within(dialog).getByLabelText("Their role"), "Ordering doctor");
    await user.click(within(dialog).getByRole("combobox", { name: "How they were told" }));
    await user.click(await screen.findByRole("option", { name: "By phone" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "They read the finding back to me" }));
    await user.click(within(dialog).getByRole("button", { name: "Record" }));
    await waitFor(() => expect(api.to("POST", `/radiology/critical/${CRITICAL_ID}/communication`)).toHaveLength(1));
    const req = api.to("POST", `/radiology/critical/${CRITICAL_ID}/communication`)[0];
    expect(req.body).toEqual({ toName: "Dr Zqone Kxw", toRole: "Ordering doctor", how: "PHONE", readBack: true });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(api.to("POST", `/lab/critical/${CRITICAL_ID}/communication`)).toHaveLength(0);
  });

  it("the radiologist reads only radiology's list (the lab's is never asked)", async () => {
    const api = mockApi({ "GET /auth/me": me(RADIOLOGIST), ...search("/radiology/critical/search", [criticalEntry()], 0) });
    renderApp({ path: "/lab/critical" });
    expect(await screen.findByText("Radiology")).toBeTruthy();
    expect(api.to("POST", "/lab/critical/search")).toHaveLength(0);
  });

  it("the medical superintendent reads both lists but cannot record", async () => {
    mockApi({
      "GET /auth/me": me(SUPERINTENDENT),
      ...search("/lab/critical/search", [labEntry], 0),
      ...search("/radiology/critical/search", [criticalEntry()], 0),
    });
    renderApp({ path: "/lab/critical" });
    expect(await screen.findByText("Zq CT head")).toBeTruthy();
    expect(await screen.findByText("Zq complete blood count: Haemoglobin 6.1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Record who was told/ })).toBeNull();
  });

  it("the menu count adds lab and radiology overdue entries", async () => {
    mockApi({
      "GET /auth/me": me(SUPERINTENDENT),
      ...search("/lab/critical/search", [], 2),
      ...search("/radiology/critical/search", [], 1),
    });
    renderApp({ path: "/" });
    expect(await screen.findByRole("link", { name: "Critical values, 3 overdue" })).toBeTruthy();
  });
});
