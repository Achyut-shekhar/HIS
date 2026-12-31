// @vitest-environment jsdom
// The doctor's Lab results card on the visit page: status in words for each
// ordered test, a released result with Delta and flags, the critical banner
// with Acknowledge, Print report; the OPD nurse sees words only; front office
// gets no card and no request. Also: the patient page reads a patient's visits
// again every time it is opened (no stale status after the doctor finishes).
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { detail } from "../patients/test-fixtures.js";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { FRONT_OFFICE, PATIENT_ID, VISIT_ID, visitView, waitingVisit } from "../opd/test-fixtures.js";
import { CRITICAL_ID, DOCTOR_LAB, NURSE_LAB, cardTest, reportView, uuid } from "./test-fixtures.js";

const RESULTS = `GET /lab/visits/${VISIT_ID}/results`;
const DOCTOR = ["opd.visit.read", "opd.order.read", ...DOCTOR_LAB, ...NURSE_LAB];
const visit = waitingVisit({ status: "IN_CONSULTATION", version: 2 });

function open(codes, tests, extra = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } },
    [`GET /opd/visits/${VISIT_ID}/orders`]: { body: { visitId: VISIT_ID, items: [] } },
    [RESULTS]: { body: { visitId: VISIT_ID, tests } },
    ...extra,
  });
  return { api, ...renderApp({ path: `/opd/visits/${VISIT_ID}` }) };
}

describe("Lab results card", () => {
  it("says each test's status in words; nothing about an unreleased value", async () => {
    open(DOCTOR, [
      cardTest({ status: "WAITING_FOR_PAYMENT", statusText: "Waiting for payment" }),
      cardTest({ orderItemId: uuid("e2"), name: "Zq kidney function", status: "SAMPLE_REJECTED", statusText: "Sample rejected – recollection due", sampleRejectedReason: "HAEMOLYSED" }),
      cardTest({ orderItemId: uuid("e3"), name: "Zq blood sugar", status: "IN_THE_LAB", statusText: "In the lab" }),
    ]);
    const card = await screen.findByLabelText("Lab results");
    expect(await within(card).findByText("Waiting for payment")).toBeTruthy();
    expect(within(card).getByText("Sample rejected – recollection due")).toBeTruthy();
    expect(within(card).getByText("The sample was haemolysed. It will be collected again.")).toBeTruthy();
    expect(within(card).getByText("In the lab")).toBeTruthy();
    expect(within(card).queryByRole("table")).toBeNull();
  });

  it("a released result shows values, units, ranges, flags and Delta with the previous value; an amended one says why; Print report prints it", async () => {
    const released = reportView({ versionNo: 2, latestVersionNo: 2, amended: true, amendReason: "typed wrongly" });
    const printed = [];
    vi.stubGlobal("print", vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null)));
    const { user } = open(DOCTOR, [cardTest({ status: "AMENDED", statusText: "Amended", released })]);
    const card = await screen.findByLabelText("Lab results");
    const table = await within(card).findByRole("table", { name: "Results of Zq complete blood count" });
    expect(within(table).getByText("10.2")).toBeTruthy();
    expect(within(table).getAllByText("g/dL").length).toBeGreaterThan(0);
    expect(within(table).getByText("12 to 15.5")).toBeTruthy();
    expect(within(table).getByText("Low")).toBeTruthy();
    expect(within(table).getByText(/Delta: previous 12.1 on 10 Dec 2026/)).toBeTruthy();
    expect(within(card).getByText(/Amended \(version 2\): typed wrongly/)).toBeTruthy();
    await user.click(within(card).getByRole("button", { name: "Print report" }));
    await waitFor(() => expect(printed).toHaveLength(1));
    expect(printed[0]).toContain("Laboratory report: Zq complete blood count, version 2");
    expect(printed[0]).toContain("Reference ranges are provisional");
  });

  it("a critical value verified but not yet released is shown marked so, with Acknowledge for the ordering doctor", async () => {
    const { user, api } = open(
      DOCTOR,
      [
        cardTest({
          status: "IN_THE_LAB",
          statusText: "In the lab",
          criticalPending: { value: "6.1", parameter: "HB", flag: "CRITICAL_LOW" },
          critical: { id: CRITICAL_ID, status: "open", acknowledgeable: true },
        }),
      ],
      { [`POST /lab/critical/${CRITICAL_ID}/acknowledge`]: { status: 201, body: { entry: { id: CRITICAL_ID, status: "closed" } } } },
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("HB 6.1 (critical low)");
    expect(alert.textContent).toContain("Verified by the lab, not yet released");
    await user.click(within(alert).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(api.to("POST", `/lab/critical/${CRITICAL_ID}/acknowledge`)).toHaveLength(1));
  });

  it("another doctor's critical value has no Acknowledge", async () => {
    open(DOCTOR, [cardTest({ criticalPending: { value: "6.1", parameter: "HB", flag: "CRITICAL_LOW" }, critical: { id: CRITICAL_ID, status: "overdue", acknowledgeable: false } })]);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("overdue");
    expect(within(alert).queryByRole("button", { name: "Acknowledge" })).toBeNull();
  });

  it("the OPD nurse sees the status words only", async () => {
    open(["opd.visit.read", "opd.order.read", ...NURSE_LAB], [cardTest({ status: "RESULT_READY", statusText: "Result ready", released: null, criticalPending: null })]);
    const card = await screen.findByLabelText("Lab results");
    expect(await within(card).findByText("Result ready")).toBeTruthy();
    expect(within(card).queryByRole("table")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Print report" })).toBeNull();
  });

  it("front office has no card and the page makes no lab request", async () => {
    const { api } = open([...FRONT_OFFICE, "opd.order.read"], []);
    await screen.findByRole("heading", { level: 2, name: "OPD visit" });
    expect(screen.queryByLabelText("Lab results")).toBeNull();
    expect(api.calls.some((c) => c.path.startsWith("/lab/"))).toBe(false);
  });

  it("no card when the visit has no lab test", async () => {
    open(DOCTOR, []);
    await screen.findByRole("heading", { level: 2, name: "OPD visit" });
    await waitFor(() => expect(screen.queryByLabelText("Lab results")).toBeNull());
  });

  it("a doctor who has no lab permission makes no lab request", async () => {
    const { api } = open(["opd.visit.read", "opd.order.read"], []);
    await screen.findByRole("heading", { level: 2, name: "OPD visit" });
    expect(api.calls.some((c) => c.path.startsWith("/lab/"))).toBe(false);
  });
});

describe("the patient page's visits", () => {
  it("are read again each time the page is opened, so a finished visit is not shown as still with the doctor", async () => {
    const finished = visitView({ id: VISIT_ID, status: "COMPLETED", version: 3, token: { no: 7, issuedAt: "2026-12-16T04:35:00.000Z" }, fee: { status: "PAID" } });
    const withDoctor = { ...finished, status: "IN_CONSULTATION" };
    const asRow = (v) => ({ ...v, serviceDate: "2026-12-17", department: { id: uuid("d1"), name: "Medicine" } });
    const api = mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      [`GET /patients/${PATIENT_ID}`]: { body: { patient: detail({ id: PATIENT_ID }) } },
      [`GET /opd/patients/${PATIENT_ID}/visits`]: [{ body: { visits: [asRow(withDoctor)], lastVisits: [] } }, { body: { visits: [asRow(finished)], lastVisits: [] } }],
    });
    const { router } = renderApp({ path: `/patients/${PATIENT_ID}` });
    const visits = await screen.findByRole("table", { name: "Visits" });
    expect(await within(visits).findByText("With the doctor")).toBeTruthy();
    await router.navigate("/");
    await screen.findByRole("heading", { name: /Welcome/ }); // the page is left: its cards unmount
    await router.navigate(`/patients/${PATIENT_ID}`);
    expect(await within(await screen.findByRole("table", { name: "Visits" })).findByText("Finished")).toBeTruthy();
    expect(api.to("GET", `/opd/patients/${PATIENT_ID}/visits`)).toHaveLength(2);
  });
});
