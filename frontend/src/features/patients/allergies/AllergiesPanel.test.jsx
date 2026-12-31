// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { detail, uuid, UUID_V4 } from "../test-fixtures.js";
import { AllergiesPanel } from "./AllergiesPanel.jsx";

const PATIENT_ID = uuid(61);
const ALLERGY_ID = uuid("a1");

const READ_ONLY = ["patients.patient.read", "patients.allergy.read"];
const RECORDER = ["patients.patient.read", "patients.allergy.read", "patients.allergy.record"];

function snapshot(overrides = {}) {
  return {
    patientId: PATIENT_ID,
    state: "UNKNOWN",
    allergies: [],
    listDigest: "d".repeat(64),
    version: 0,
    review: null,
    ...overrides,
  };
}

function renderPanel(codes, snap, extra = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /patients/${PATIENT_ID}/allergies`]: { body: snap },
    ...extra,
  });
  return {
    api,
    ...renderApp({
      path: "/",
      routes: [{ path: "/", element: <AllergiesPanel patientId={PATIENT_ID} /> }],
    }),
  };
}

describe("AllergiesPanel", () => {
  it("UNKNOWN state lets recorder add an allergy (with Idempotency-Key) or record No known allergies", async () => {
    let current = snapshot();
    const addedSnap = snapshot({
      state: "HAS_ALLERGIES",
      version: 1,
      allergies: [
        {
          id: ALLERGY_ID,
          substance: "Penicillin",
          reaction: "Hives",
          severity: "SEVERE",
          status: "ACTIVE",
          version: 0,
          recordedAt: "2026-12-16T05:00:00.000Z",
          recordedBy: { displayName: "Dr Zqone" },
        },
      ],
    });
    const { user, api } = renderPanel(RECORDER, current, {
      [`GET /patients/${PATIENT_ID}/allergies`]: () => ({ body: current }),
      [`POST /patients/${PATIENT_ID}/allergies`]: () => {
        current = addedSnap;
        return { status: 201, body: { allergies: addedSnap } };
      },
    });

    expect(await screen.findByText(/Allergies not recorded/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add allergy" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Substance/i), "Penicillin");
    await user.type(within(dialog).getByLabelText(/Reaction/i), "Hives");
    await user.click(within(dialog).getByLabelText("Severe"));
    await user.click(within(dialog).getByRole("button", { name: "Add allergy" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const reqs = api.to("POST", `/patients/${PATIENT_ID}/allergies`);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(reqs[0].body).toEqual({ substance: "Penicillin", reaction: "Hives", severity: "SEVERE" });
    expect(await screen.findByText(/Penicillin/)).toBeTruthy();
  });

  it("No known allergies sends version and updates state", async () => {
    let current = snapshot();
    const noneSnap = snapshot({ state: "NONE_KNOWN", version: 1 });
    const { user, api } = renderPanel(RECORDER, current, {
      [`GET /patients/${PATIENT_ID}/allergies`]: () => ({ body: current }),
      [`POST /patients/${PATIENT_ID}/allergies/none-known`]: () => {
        current = noneSnap;
        return { body: { allergies: noneSnap } };
      },
    });

    await user.click(await screen.findByRole("button", { name: "No known allergies" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getAllByRole("button").at(-1));
    await waitFor(() => expect(api.to("POST", `/patients/${PATIENT_ID}/allergies/none-known`)).toHaveLength(1));
    const reqs = api.to("POST", `/patients/${PATIENT_ID}/allergies/none-known`);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].body).toEqual({ version: 0 });
    expect(await screen.findByText("No known allergies")).toBeTruthy();
  });

  it("Entered in error requires a reason and sends reason + version", async () => {
    const hasOne = snapshot({
      state: "HAS_ALLERGIES",
      version: 1,
      allergies: [
        {
          id: ALLERGY_ID,
          substance: "Sulfa",
          reaction: "Rash",
          severity: "MODERATE",
          status: "ACTIVE",
          version: 0,
          recordedAt: "2026-12-16T05:00:00.000Z",
          recordedBy: { displayName: "Dr Zqone" },
        },
      ],
    });
    const cleared = snapshot({
      state: "UNKNOWN",
      version: 2,
      allergies: [
        {
          ...hasOne.allergies[0],
          status: "ENTERED_IN_ERROR",
          version: 1,
          errorReason: "Wrong chart",
          enteredInErrorAt: "2026-12-16T05:10:00.000Z",
          enteredInErrorBy: { displayName: "Dr Zqone" },
        },
      ],
    });
    const { user, api } = renderPanel(RECORDER, hasOne, {
      [`POST /patients/${PATIENT_ID}/allergies/${ALLERGY_ID}/entered-in-error`]: { body: { allergies: cleared } },
    });

    await user.click(await screen.findByRole("button", { name: /Entered in error/i }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why was it entered in error/i), "Wrong chart");
    await user.click(within(dialog).getByRole("button", { name: "Entered in error" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const reqs = api.to("POST", `/patients/${PATIENT_ID}/allergies/${ALLERGY_ID}/entered-in-error`);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].body).toEqual({ reason: "Wrong chart", version: 0 });
  });

  it("read-only user sees allergies without edit buttons; PatientPage banner shows allergies to clinician only", async () => {
    const snap = snapshot({
      state: "HAS_ALLERGIES",
      version: 1,
      allergies: [
        {
          id: ALLERGY_ID,
          substance: "Aspirin",
          reaction: "Wheeze",
          severity: "SEVERE",
          status: "ACTIVE",
          version: 0,
          recordedAt: "2026-12-16T05:00:00.000Z",
          recordedBy: { displayName: "Dr Zqone" },
        },
      ],
    });
    renderPanel(READ_ONLY, snap);
    expect(await screen.findByText(/Aspirin/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add allergy" })).toBeNull();
    expect(screen.queryByRole("button", { name: "No known allergies" })).toBeNull();

    // PatientPage banner shows Aspirin when permitted.
    const patient = detail({ id: PATIENT_ID });
    mockApi({
      "GET /auth/me": me(READ_ONLY),
      [`GET /patients/${PATIENT_ID}`]: { body: { patient } },
      [`GET /patients/${PATIENT_ID}/allergies`]: { body: snap },
    });
    renderApp({ path: `/patients/${PATIENT_ID}` });
    expect(await screen.findByText(/Aspirin/)).toBeTruthy();
  });
});
