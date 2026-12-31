// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { DR_ONE, FRONT_OFFICE, PATIENT_ID, UHID, UUID_V4, VISIT_ID, uuid, waitingVisit } from "../test-fixtures.js";

const NURSE = Object.freeze(["patients.patient.read", "patients.allergy.read", "opd.visit.read", "opd.vitals.read", "opd.vitals.record"]);
const VITALS_ID = uuid("v1");

const ADULT_RANGES = {
  BMI: { low: 18.5, high: 24.9 },
  SYSTOLIC: { low: 90, high: 120 },
  DIASTOLIC: { low: 60, high: 80 },
  PULSE: { low: 60, high: 100 },
  TEMPERATURE: { low: 36.1, high: 37.2 },
  SPO2: { low: 95, high: 100 },
};

function worklistReply(outOfRange = false) {
  return {
    serviceDate: "2026-12-16",
    rangeSet: { version: 1, status: "PROVISIONAL" },
    doctors: [
      {
        doctor: DR_ONE,
        department: { id: uuid("d1"), name: "Medicine" },
        visits: [
          {
            id: VISIT_ID,
            visitNo: "1234567897",
            status: "WAITING",
            token: { no: 7, issuedAt: "2026-12-16T04:35:00.000Z" },
            patient: { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", sex: "FEMALE", ageText: "40 y" },
            vitals: { count: outOfRange ? 1 : 0, lastRecordedAt: outOfRange ? "2026-12-16T05:00:00.000Z" : null, outOfRange },
          },
        ],
      },
    ],
  };
}

function vitalsReply({ sets = [], ageYears = 40, ranges = ADULT_RANGES } = {}) {
  const wv = waitingVisit();
  return {
    visit: {
      id: wv.id,
      status: wv.status,
      serviceDate: wv.serviceDate,
      token: wv.token,
      doctor: wv.doctor,
      patient: wv.patient,
    },
    ageYears,
    rangeSet: { version: 1, status: "PROVISIONAL" },
    ranges,
    sets,
  };
}

describe("OPD Vitals screens", () => {
  it("worklist shows waiting patients, out-of-range flag, and links to Record vitals; front office is refused", async () => {
    mockApi({
      "GET /auth/me": me(NURSE),
      "GET /opd/vitals/worklist": { body: worklistReply(true) },
    });
    renderApp({ path: "/opd/vitals" });
    expect(await screen.findByText("Qwertyu Asdfghj")).toBeTruthy();
    expect(screen.getByText(/Out of range/i)).toBeTruthy();
    const link = screen.getByRole("link", { name: /Record vitals/i });
    expect(link.getAttribute("href")).toBe(`/opd/visits/${VISIT_ID}/vitals`);

    mockApi({ "GET /auth/me": me(FRONT_OFFICE) });
    renderApp({ path: "/opd/vitals" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });

  it("RecordVitalsPage records °F vitals with BMI + Idempotency-Key and marks entered in error with reason", async () => {
    const recordedSet = {
      id: VITALS_ID,
      version: 0,
      status: "ACTIVE",
      heightCm: 170,
      weightKg: 70,
      bmi: 24.2,
      systolic: 120,
      diastolic: 80,
      pulse: 78,
      temperatureC: 38.3,
      spo2: 98,
      flags: {
        BMI: "NORMAL",
        SYSTOLIC: "NORMAL",
        DIASTOLIC: "NORMAL",
        PULSE: "NORMAL",
        TEMPERATURE: "HIGH",
        SPO2: "NORMAL",
      },
      rangeSet: { version: 1, status: "PROVISIONAL" },
      recordedAt: "2026-12-16T05:00:00.000Z",
      recordedBy: { displayName: "Nurse Priya" },
    };

    let sets = [];
    const api = mockApi({
      "GET /auth/me": me(NURSE),
      [`GET /opd/visits/${VISIT_ID}/vitals`]: () => ({ body: vitalsReply({ sets }) }),
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: {
        body: { patientId: PATIENT_ID, state: "UNKNOWN", allergies: [], listDigest: "d".repeat(64), version: 0, review: null },
      },
      [`POST /opd/visits/${VISIT_ID}/vitals`]: () => {
        sets = [recordedSet];
        return { status: 201, body: { vitals: recordedSet } };
      },
      [`POST /opd/vitals/${VITALS_ID}/entered-in-error`]: () => {
        const updated = { ...recordedSet, status: "ENTERED_IN_ERROR", version: 1, errorReason: "Wrong thermometer" };
        sets = [updated];
        return { body: { vitals: updated } };
      },
    });

    const { user } = renderApp({ path: `/opd/visits/${VISIT_ID}/vitals` });
    await user.type(await screen.findByRole("textbox", { name: /^Height/i }), "170");
    await user.type(screen.getByRole("textbox", { name: /^Weight/i }), "70");
    await user.click(screen.getByRole("button", { name: "°F" }));
    await user.type(screen.getByRole("textbox", { name: /^Temperature/i }), "101.0");
    await user.type(screen.getByRole("textbox", { name: /^Pulse/i }), "78");

    await user.click(screen.getByRole("button", { name: /Save vitals/i }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/vitals`)).toHaveLength(1));
    const post = api.to("POST", `/opd/visits/${VISIT_ID}/vitals`)[0];
    expect(post.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(post.body).toMatchObject({ heightCm: 170, weightKg: 70, pulse: 78, temperature: { value: 101, unit: "F" } });

    expect(await screen.findByText(/38\.3/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Entered in error/i }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Wrong thermometer");
    await user.click(within(dialog).getAllByRole("button").at(-1));
    await waitFor(() => expect(api.to("POST", `/opd/vitals/${VITALS_ID}/entered-in-error`)).toHaveLength(1));
    expect(api.to("POST", `/opd/vitals/${VITALS_ID}/entered-in-error`)[0].body).toEqual({ reason: "Wrong thermometer", version: 0 });
  });

  it("worklist shows a grey No range badge (with Out of range when both are true)", async () => {
    const reply = worklistReply(true);
    reply.doctors[0].visits[0].vitals.noRange = true;
    mockApi({ "GET /auth/me": me(NURSE), "GET /opd/vitals/worklist": { body: reply } });
    renderApp({ path: "/opd/vitals" });
    expect(await screen.findByText("No range")).toBeTruthy();
    expect(screen.getByText("Out of range")).toBeTruthy();

    const only = worklistReply(true);
    only.doctors[0].visits[0].vitals.outOfRange = false;
    only.doctors[0].visits[0].vitals.noRange = true;
    mockApi({ "GET /auth/me": me(NURSE), "GET /opd/vitals/worklist": { body: only } });
    renderApp({ path: "/opd/vitals" });
    await waitFor(() => expect(screen.getAllByText("No range").length).toBeGreaterThan(1));
    expect(screen.getByText("Recorded")).toBeTruthy();
  });

  it("a finished visit still offers Entered in error on its vitals, but not Record vitals", async () => {
    const set = {
      id: VITALS_ID,
      version: 0,
      status: "ACTIVE",
      pulse: 78,
      temperatureC: 38.3,
      flags: { PULSE: "NORMAL", TEMPERATURE: "HIGH" },
      rangeSet: { version: 1, status: "PROVISIONAL" },
      recordedAt: "2026-12-16T05:00:00.000Z",
      recordedBy: { displayName: "Nurse Priya" },
    };
    const reply = vitalsReply({ sets: [set] });
    reply.visit.status = "COMPLETED";
    mockApi({
      "GET /auth/me": me(NURSE),
      [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: reply },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: {
        body: { patientId: PATIENT_ID, state: "UNKNOWN", allergies: [], listDigest: "d".repeat(64), version: 0, review: null },
      },
    });
    renderApp({ path: `/opd/visits/${VISIT_ID}/vitals` });
    expect(await screen.findByRole("button", { name: /Entered in error/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save vitals/i })).toBeNull();
  });
});
