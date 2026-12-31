// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { PATIENT_ID, UUID_V4, VISIT_ID, uuid, waitingVisit } from "../test-fixtures.js";

const DOC_CLINICAL = Object.freeze([
  "patients.patient.read",
  "patients.allergy.read",
  "patients.allergy.record",
  "opd.visit.read",
  "opd.consult.queue",
  "opd.consult.note",
  "opd.note.read",
  "opd.vitals.read",
  "opd.vitals.record",
]);

const REVIEW_ID = uuid("r1");
const VITALS_ID = uuid("v1");
const NOTE_ID = uuid("n1");

function activeVisit(overrides = {}) {
  return waitingVisit({
    status: "IN_CONSULTATION",
    version: 2,
    times: { createdAt: "2026-12-16T04:30:00.000Z", calledAt: "2026-12-16T05:00:00.000Z", completedAt: null, cancelledAt: null },
    ...overrides,
  });
}

function allergySnap(overrides = {}) {
  return {
    patientId: PATIENT_ID,
    state: "NONE_KNOWN",
    allergies: [],
    listDigest: "a".repeat(64),
    version: 1,
    review: null,
    ...overrides,
  };
}

function noteView(overrides = {}) {
  return {
    id: NOTE_ID,
    visitId: VISIT_ID,
    status: "DRAFT",
    version: 1,
    currentVersion: 0,
    draft: {
      complaints: "",
      history: "",
      examination: "",
      advice: "",
      diagnoses: [],
    },
    versions: [],
    ...overrides,
  };
}

describe("ConsultationPage", () => {
  it("supports allergy review, ICD-10 search, saving draft, signing v1, finishing, and amending v2", async () => {
    const snap = allergySnap();
    const reviewObj = { id: REVIEW_ID, visitId: VISIT_ID, reviewedAt: "2026-12-16T05:05:00.000Z", reviewedBy: { displayName: "Dr Zqone" }, listDigest: snap.listDigest };
    const draftSaved = noteView({
      version: 1,
      draft: {
        complaints: "High fever",
        history: "2 days",
        examination: "Throat red",
        advice: "Rest",
        diagnoses: [{ code: "J06.9", title: "Acute upper respiratory infection, unspecified", qualifier: "Viral", isPrincipal: true }],
      },
    });
    const signedV1 = noteView({
      status: "SIGNED",
      version: 2,
      currentVersion: 1,
      draft: null,
      versions: [
        {
          id: uuid("nv1"),
          versionNo: 1,
          signedAt: "2026-12-16T05:06:00.000Z",
          signedBy: { displayName: "Dr Zqone" },
          complaints: "High fever",
          history: "2 days",
          examination: "Throat red",
          advice: "Rest",
          amendmentReason: null,
          diagnoses: [{ code: "J06.9", title: "Acute upper respiratory infection, unspecified", qualifier: "Viral", isPrincipal: true }],
        },
      ],
    });
    const amendedDraft = noteView({
      status: "DRAFT",
      version: 3,
      currentVersion: 1,
      draft: signedV1.versions[0],
      versions: signedV1.versions,
    });
    const signedV2 = noteView({
      status: "SIGNED",
      version: 4,
      currentVersion: 2,
      draft: null,
      versions: [
        {
          ...signedV1.versions[0],
          id: uuid("nv2"),
          versionNo: 2,
          advice: "Rest and fluids",
          amendmentReason: "Added fluids advice",
        },
        signedV1.versions[0],
      ],
    });

    let currentVisit = activeVisit();
    let currentAllergies = snap;
    let currentNote = null;

    const api = mockApi({
      "GET /auth/me": me(DOC_CLINICAL),
      [`GET /opd/visits/${VISIT_ID}`]: () => ({ body: { visit: currentVisit } }),
      [`GET /opd/visits/${VISIT_ID}/vitals`]: {
        body: {
          visit: activeVisit(),
          ageYears: 40,
          rangeSet: { version: 1, status: "PROVISIONAL" },
          ranges: {},
          sets: [
            {
              id: VITALS_ID,
              version: 0,
              status: "ACTIVE",
              pulse: 112,
              temperatureC: 38.4,
              flags: { PULSE: "HIGH", TEMPERATURE: "HIGH" },
              rangeSet: { version: 1, status: "PROVISIONAL" },
              recordedAt: "2026-12-16T04:50:00.000Z",
              recordedBy: { displayName: "Nurse" },
            },
          ],
        },
      },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: () => ({ body: currentAllergies }),
      [`GET /opd/visits/${VISIT_ID}/note`]: () => ({ body: { visitId: VISIT_ID, mine: true, note: currentNote } }),
      [`POST /opd/visits/${VISIT_ID}/allergy-review`]: () => {
        currentAllergies = { ...currentAllergies, review: reviewObj };
        return { status: 201, body: { review: reviewObj } };
      },
      "GET /opd/diagnosis-codes?q=J06": { body: { codes: [{ code: "J06.9", title: "Acute upper respiratory infection, unspecified" }] } },
      [`PUT /opd/visits/${VISIT_ID}/note/draft`]: () => {
        currentNote = draftSaved;
        return { body: { note: draftSaved } };
      },
      [`POST /opd/visits/${VISIT_ID}/note/sign`]: (req) => {
        currentNote = req.body.amendmentReason ? signedV2 : signedV1;
        return { body: { note: currentNote } };
      },
      [`POST /opd/visits/${VISIT_ID}/finish`]: () => {
        currentVisit = activeVisit({ status: "COMPLETED", version: 3 });
        return { body: { visit: currentVisit } };
      },
      [`POST /opd/visits/${VISIT_ID}/note/amend`]: () => {
        currentNote = amendedDraft;
        return { body: { note: amendedDraft } };
      },
    });

    const { user } = renderApp({ path: `/opd/visits/${VISIT_ID}/consultation` });

    // Shows vitals + allergies + note editor.
    expect(await screen.findByText(/38\.4/)).toBeTruthy();

    // Mark allergies reviewed.
    await user.click(await screen.findByRole("button", { name: "Mark reviewed" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/allergy-review`)).toHaveLength(1));
    const revReq = api.to("POST", `/opd/visits/${VISIT_ID}/allergy-review`)[0];
    expect(revReq.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(revReq.body).toEqual({ listDigest: snap.listDigest });

    // Fill note sections + ICD-10 search.
    await user.type(screen.getByLabelText("Complaints"), "High fever");
    await user.type(screen.getByLabelText("History"), "2 days");
    await user.type(screen.getByLabelText("Examination"), "Throat red");
    await user.type(screen.getByLabelText("Advice"), "Rest");

    await user.type(screen.getByLabelText("Search ICD-10 diagnoses"), "J06");
    await user.click(await screen.findByRole("button", { name: "Add" }));
    await user.type(screen.getByLabelText("Qualifier for J06.9"), "Viral");

    // Sign v1 (saves draft first then signs).
    await user.click(screen.getByRole("button", { name: "Sign note" }));
    await waitFor(() => expect(api.to("PUT", `/opd/visits/${VISIT_ID}/note/draft`)).toHaveLength(1));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/note/sign`)).toHaveLength(1));
    expect(api.to("POST", `/opd/visits/${VISIT_ID}/note/sign`)[0].body).toEqual({ version: 1 });

    // Finish visit.
    await user.click(await screen.findByRole("button", { name: "Finish visit" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/finish`)).toHaveLength(1));

    // Amend & sign v2 with amendment reason.
    await user.click(await screen.findByRole("button", { name: "Amend note" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/note/amend`)).toHaveLength(1));
    const advice = await screen.findByLabelText("Advice");
    await user.type(advice, " and fluids");
    await user.click(screen.getByRole("button", { name: "Sign version 2" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is the note amended/i), "Added fluids advice");
    await user.click(within(dialog).getByRole("button", { name: "Sign version 2" }));
    await waitFor(() => expect(api.to("POST", `/opd/visits/${VISIT_ID}/note/sign`)).toHaveLength(2));
    expect(api.to("POST", `/opd/visits/${VISIT_ID}/note/sign`)[1].body.amendmentReason).toBe("Added fluids advice");
  });

  it("keeps the typed text after a 409 on Save draft, and the next save sends the new version", async () => {
    const serverNote = noteView({ version: 5, draft: { complaints: "Someone else", history: "", examination: "", advice: "", diagnoses: [] } });
    const saved = noteView({
      version: 6,
      draft: { complaints: "Fever", history: "", examination: "", advice: "", diagnoses: [{ code: "J06.9", title: "Acute URI", qualifier: null, isPrincipal: true }] },
    });
    let puts = 0;
    let currentNote = noteView({ version: 1 });
    const api = mockApi({
      "GET /auth/me": me(DOC_CLINICAL),
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: activeVisit() } },
      [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit: activeVisit(), ageYears: 40, rangeSet: { version: 1, status: "PROVISIONAL" }, ranges: {}, sets: [] } },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: allergySnap() },
      [`GET /opd/visits/${VISIT_ID}/note`]: () => ({ body: { visitId: VISIT_ID, mine: true, note: currentNote } }),
      "GET /opd/diagnosis-codes?q=J06": { body: { codes: [{ code: "J06.9", title: "Acute URI" }] } },
      [`PUT /opd/visits/${VISIT_ID}/note/draft`]: () => {
        puts += 1;
        if (puts === 1) {
          currentNote = serverNote;
          return json(409, { code: "conflict", title: "Changed" });
        }
        currentNote = saved;
        return { body: { note: saved } };
      },
    });
    const { user } = renderApp({ path: `/opd/visits/${VISIT_ID}/consultation` });
    await user.type(await screen.findByLabelText("Complaints"), "Fever");
    await user.type(screen.getByLabelText("Search ICD-10 diagnoses"), "J06");
    await user.click(await screen.findByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText(/Your text is still here/)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", `/opd/visits/${VISIT_ID}/note`).length).toBeGreaterThan(1));
    expect(screen.getByLabelText("Complaints").value).toBe("Fever");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.to("PUT", `/opd/visits/${VISIT_ID}/note/draft`)).toHaveLength(2));
    const second = api.to("PUT", `/opd/visits/${VISIT_ID}/note/draft`)[1].body;
    expect(second.version).toBe(5);
    expect(second.complaints).toBe("Fever");
  });

  it("a 409 on Sign reads the note again and does not claim the typed text was kept", async () => {
    const dx = [{ code: "J06.9", title: "Acute URI", qualifier: null, isPrincipal: true }];
    let currentNote = noteView({ version: 5, draft: { complaints: "Fever", history: "", examination: "", advice: "", diagnoses: dx } });
    const api = mockApi({
      "GET /auth/me": me(DOC_CLINICAL),
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: activeVisit() } },
      [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit: activeVisit(), ageYears: 40, rangeSet: { version: 1, status: "PROVISIONAL" }, ranges: {}, sets: [] } },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: allergySnap() },
      [`GET /opd/visits/${VISIT_ID}/note`]: () => ({ body: { visitId: VISIT_ID, mine: true, note: currentNote } }),
      [`POST /opd/visits/${VISIT_ID}/note/sign`]: () => {
        currentNote = noteView({ version: 6, draft: { complaints: "Changed in the other tab", history: "", examination: "", advice: "", diagnoses: dx } });
        return json(409, { code: "conflict", title: "Changed" });
      },
    });
    const { user } = renderApp({ path: `/opd/visits/${VISIT_ID}/consultation` });
    await waitFor(() => expect(screen.getByLabelText("Complaints").value).toBe("Fever"));
    await user.click(screen.getByRole("button", { name: "Sign note" }));
    expect(await screen.findByText(/It has been read again: check it, then try again/)).toBeTruthy();
    expect(screen.queryByText(/Your text is still here/)).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Complaints").value).toBe("Changed in the other tab"));
    expect(api.to("PUT", `/opd/visits/${VISIT_ID}/note/draft`)).toHaveLength(0);
  });

  it("other doctor sees read-only notice without draft editor; premature finish shows note_not_signed", async () => {
    const signedOnly = noteView({
      status: "SIGNED",
      version: 2,
      currentVersion: 1,
      draft: null,
      versions: [
        {
          id: uuid("nv1"),
          versionNo: 1,
          signedAt: "2026-12-16T05:06:00.000Z",
          signedBy: { displayName: "Dr Zqone" },
          complaints: "Fever",
          history: null,
          examination: null,
          advice: null,
          amendmentReason: null,
          diagnoses: [{ code: "J06.9", title: "Acute URI", qualifier: null, isPrincipal: true }],
        },
      ],
    });
    mockApi({
      "GET /auth/me": me(DOC_CLINICAL),
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: activeVisit() } },
      [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit: activeVisit(), ageYears: 40, rangeSet: { version: 1, status: "PROVISIONAL" }, ranges: {}, sets: [] } },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: allergySnap() },
      [`GET /opd/visits/${VISIT_ID}/note`]: { body: { visitId: VISIT_ID, mine: false, note: signedOnly } },
    });
    renderApp({ path: `/opd/visits/${VISIT_ID}/consultation` });
    expect(await screen.findByText(/can write or amend this visit/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finish visit" })).toBeNull();

    // Own doctor sees note_not_signed refusal in words.
    mockApi({
      "GET /auth/me": me(DOC_CLINICAL),
      [`GET /opd/visits/${VISIT_ID}`]: { body: { visit: activeVisit() } },
      [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit: activeVisit(), ageYears: 40, rangeSet: { version: 1, status: "PROVISIONAL" }, ranges: {}, sets: [] } },
      [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: allergySnap() },
      [`GET /opd/visits/${VISIT_ID}/note`]: { body: { visitId: VISIT_ID, mine: true, note: null } },
      [`POST /opd/visits/${VISIT_ID}/finish`]: json(409, { code: "note_not_signed", title: "Note required" }),
    });
    const { user } = renderApp({ path: `/opd/visits/${VISIT_ID}/consultation` });
    await user.click(await screen.findByRole("button", { name: "Finish visit" }));
    expect(await screen.findByText("Write and sign the consultation note before finishing the visit.")).toBeTruthy();
  });
});
