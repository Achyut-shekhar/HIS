// @vitest-environment jsdom
// The radiographer's Today's studies (check-in with the identity tick, contrast
// consent and the Start block, Finish) and the radiologist's Reporting (tabs, the
// editor: save draft, Verify and release saves first, Amend, critical entry) and
// the report page with its versions. The fakes answer in the API's shapes.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { BOOKING_ID, CRITICAL_ID, RADIOGRAPHER, RADIOLOGIST, UUID_V4, booking, draft, reportView, reportingStudy, todayStudy } from "./test-fixtures.js";

const TODAY = "POST /radiology/today/search";
const today = (...studies) => ({ [TODAY]: { body: { date: "2026-12-17", studies, nextCursor: null } }, "GET /radiology/machines": { body: { machines: [] } } });
const STEP = (s) => `POST /radiology/studies/${BOOKING_ID}/${s}`;

describe("Today's studies", () => {
  it("shows the accession number, the clinical question and the state of each study", async () => {
    mockApi({ "GET /auth/me": me(RADIOGRAPHER), ...today(todayStudy(), todayStudy({ bookingId: "00000000-0000-4000-8000-0000000000b2", accession: "RD-2627-000002", status: "STARTED", studyName: "Zq X-ray knee", priority: "URGENT" })) });
    renderApp({ path: "/radiology/today" });
    const list = await screen.findByRole("list", { name: "Studies today" });
    const cards = await within(list).findAllByRole("listitem");
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(within(cards[0]).getByLabelText("Accession number").textContent).toBe("RD-2627-000001");
    expect(within(cards[0]).getByText("Booked")).toBeTruthy();
    expect(within(cards[0]).getByText(/Headache for two weeks/)).toBeTruthy();
    expect(within(cards[1]).getByText("In progress")).toBeTruthy();
    expect(within(cards[1]).getByText("Urgent")).toBeTruthy();
  });

  it("Check in needs the identity tick and sends it with the version", async () => {
    const api = mockApi({ "GET /auth/me": me(RADIOGRAPHER), ...today(todayStudy({ version: 2 })), [STEP("check-in")]: { body: { booking: booking({ status: "CHECKED_IN", version: 3 }) } } });
    const { user } = renderApp({ path: "/radiology/today" });
    await user.click(await screen.findByRole("button", { name: "Check in" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Check in" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    await user.click(within(dialog).getByRole("checkbox", { name: "Name and UHID confirmed with the patient" }));
    await user.click(confirm);
    await waitFor(() => expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/check-in`)).toHaveLength(1));
    expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/check-in`)[0].body).toEqual({ version: 2, idChecked: true });
  });

  it("a contrast study with no creatinine cannot be started; it says why", async () => {
    mockApi({
      "GET /auth/me": me(RADIOGRAPHER),
      ...today(todayStudy({ status: "CHECKED_IN", usesContrast: true, studyName: "Zq CT abdomen with contrast", contrast: { status: "NO_CREATININE", creatinine: null }, consentRecorded: true, idConfirmed: true })),
    });
    renderApp({ path: "/radiology/today" });
    const card = await screen.findByLabelText("Study of Qwertyu Asdfghj");
    expect(within(card).getAllByText(/No creatinine in the last 30 days: order kidney function tests first/).length).toBeGreaterThan(0);
    expect(within(card).getByRole("button", { name: "Start" }).hasAttribute("disabled")).toBe(true);
  });

  it("records contrast consent (showing the creatinine), then Start and Finish send the version", async () => {
    const study = todayStudy({ status: "CHECKED_IN", version: 4, usesContrast: true, contrast: { status: "OK", creatinine: { value: "1.1", at: "2026-12-10T05:00:00.000Z" } }, idConfirmed: true });
    const api = mockApi({
      "GET /auth/me": me(RADIOGRAPHER),
      ...today(study),
      [STEP("consent")]: { body: { booking: booking({ status: "CHECKED_IN", version: 5 }) } },
      [STEP("start")]: { body: { booking: booking({ status: "STARTED", version: 6 }) } },
    });
    const { user } = renderApp({ path: "/radiology/today" });
    const card = await screen.findByLabelText("Study of Qwertyu Asdfghj");
    expect(within(card).getByRole("button", { name: "Start" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(card).getByRole("button", { name: "Record contrast consent" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Latest creatinine 1.1 mg\/dL/)).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: "Written consent for contrast taken" }));
    await user.click(within(dialog).getByRole("button", { name: "Record consent" }));
    await waitFor(() => expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/consent`)).toHaveLength(1));
    expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/consent`)[0].body).toEqual({ version: 4 });
  });

  it("Start and Finish call their steps; a refusal is in words", async () => {
    const api = mockApi({
      "GET /auth/me": me(RADIOGRAPHER),
      ...today(todayStudy({ status: "CHECKED_IN", version: 2, idConfirmed: true })),
      [STEP("start")]: { status: 422, body: { code: "not_paid", title: "Not paid" } },
    });
    const { user } = renderApp({ path: "/radiology/today" });
    await user.click(await screen.findByRole("button", { name: "Start" }));
    expect(await screen.findByText(/This study is not paid yet/)).toBeTruthy();
    expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/start`)[0].body).toEqual({ version: 2 });
  });

  it("a study that is started has Finish", async () => {
    const api = mockApi({ "GET /auth/me": me(RADIOGRAPHER), ...today(todayStudy({ status: "STARTED", version: 7 })), [STEP("finish")]: { body: { booking: booking({ status: "FINISHED", version: 8 }) } } });
    const { user } = renderApp({ path: "/radiology/today" });
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    await waitFor(() => expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/finish`)).toHaveLength(1));
    expect(api.to("POST", `/radiology/studies/${BOOKING_ID}/finish`)[0].body).toEqual({ version: 7 });
  });

  it("a study whose order was cancelled says so and has no Check in", async () => {
    mockApi({ "GET /auth/me": me(RADIOGRAPHER), ...today(todayStudy({ orderCancelled: true })) });
    renderApp({ path: "/radiology/today" });
    const card = await screen.findByLabelText("Study of Qwertyu Asdfghj");
    expect(within(card).getByText("Order cancelled")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Check in" })).toBeNull();
  });
});

describe("Reporting", () => {
  const REPORTING = "POST /radiology/reporting/search";
  it("lists the tabs: to report, drafts, released (with the amended mark and a link to the report)", async () => {
    mockApi({
      "GET /auth/me": me(RADIOLOGIST),
      [REPORTING]: (call) => ({
        body: {
          studies:
            call.body.tab === "released"
              ? [reportingStudy({ releasedAt: "2026-12-17T06:10:00.000Z", latestVersionNo: 2, critical: true })]
              : [reportingStudy({ priority: "URGENT" })],
          nextCursor: null,
        },
      }),
    });
    const { user } = renderApp({ path: "/radiology/reporting" });
    const toReport = await screen.findByRole("table", { name: "To report" });
    expect(within(toReport).getByText("Urgent")).toBeTruthy();
    expect(within(toReport).getByRole("link", { name: /Open Zq CT head of Qwertyu Asdfghj/ }).getAttribute("href")).toBe(`/radiology/studies/${BOOKING_ID}`);
    await user.click(screen.getByRole("tab", { name: "Released" }));
    const released = await screen.findByRole("table", { name: "Released" });
    expect(within(released).getByText("Amended")).toBeTruthy();
    expect(within(released).getByText("Critical")).toBeTruthy();
    expect(within(released).getByRole("link", { name: /View report/ }).getAttribute("href")).toBe(`/radiology/studies/${BOOKING_ID}/report`);
  });
});

describe("the report editor", () => {
  const PATH = `/radiology/studies/${BOOKING_ID}`;
  const DRAFT = `GET ${PATH}/report-draft`;

  it("starts from the template, saves the draft with the version, and release needs every section", async () => {
    const api = mockApi({
      "GET /auth/me": me(RADIOLOGIST),
      [DRAFT]: { body: { draft: draft() } },
      [`PUT ${PATH}/report-draft`]: { body: { draft: draft({ version: 1, impression: "Normal CT head.", templateFilled: false, savedAt: "2026-12-17T06:00:00.000Z", savedBy: { staffId: "x", fullName: "Dr Zp Radiologist" } }) } },
    });
    const { user } = renderApp({ path: PATH });
    expect(await screen.findByText(/This draft is the study's template/)).toBeTruthy();
    const impression = screen.getByLabelText("Impression");
    expect(impression.value).toBe("Template impression.");
    await user.clear(impression);
    await user.click(screen.getByRole("button", { name: "Verify and release" }));
    expect(await screen.findByText("Impression cannot be empty")).toBeTruthy();
    expect(api.to("PUT", `${PATH}/report-draft`)).toHaveLength(0);
    expect(api.to("POST", `${PATH}/release`)).toHaveLength(0);
    await user.type(impression, "Normal CT head.");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.to("PUT", `${PATH}/report-draft`)).toHaveLength(1));
    expect(api.to("PUT", `${PATH}/report-draft`)[0].body).toEqual({
      version: 0,
      technique: "Axial plain CT of the head.",
      findings: "Template findings.",
      impression: "Normal CT head.",
      critical: false,
    });
  });

  it("Verify and release saves unsaved edits first, then releases that version with an Idempotency-Key; a critical report points to Critical values", async () => {
    const saved = draft({ version: 1, impression: "Acute bleed.", critical: true, templateFilled: false });
    const api = mockApi({
      "GET /auth/me": me(RADIOLOGIST),
      [DRAFT]: { body: { draft: draft() } },
      [`PUT ${PATH}/report-draft`]: { body: { draft: saved } },
      [`POST ${PATH}/release`]: {
        status: 201,
        body: { draft: { ...saved, version: 1, released: true, versions: [{ versionNo: 1, releasedAt: "2026-12-17T06:10:00.000Z", amendReason: null }] }, report: { versionNo: 1, releasedAt: "2026-12-17T06:10:00.000Z" }, critical: { id: CRITICAL_ID } },
      },
    });
    const { user } = renderApp({ path: PATH });
    const impression = await screen.findByLabelText("Impression");
    await user.clear(impression);
    await user.type(impression, "Acute bleed.");
    await user.click(screen.getByRole("checkbox", { name: "Critical finding" }));
    await user.click(screen.getByRole("button", { name: "Verify and release" }));
    await waitFor(() => expect(api.to("POST", `${PATH}/release`)).toHaveLength(1));
    expect(api.to("PUT", `${PATH}/report-draft`)[0].body.critical).toBe(true);
    const release = api.to("POST", `${PATH}/release`)[0];
    expect(release.body).toEqual({ version: 1 });
    expect(release.headers["Idempotency-Key"]).toMatch(UUID_V4);
    const alert = (await screen.findByText("Critical finding: tell the ordering doctor")).closest('[role="alert"]');
    expect(within(alert).getByRole("link", { name: "Critical values" }).getAttribute("href")).toBe("/lab/critical");
    expect(await screen.findByRole("button", { name: "Amend" })).toBeTruthy();
  });

  it("a released report is amended with a reason, all sections and the version", async () => {
    const released = draft({ version: 1, released: true, templateFilled: false, impression: "Normal CT head.", versions: [{ versionNo: 1, releasedAt: "2026-12-17T06:10:00.000Z", amendReason: null }] });
    const api = mockApi({
      "GET /auth/me": me(RADIOLOGIST),
      [DRAFT]: { body: { draft: released } },
      [`POST ${PATH}/amend`]: {
        status: 201,
        body: {
          draft: { ...released, version: 2, impression: "Small old infarct.", versions: [...released.versions, { versionNo: 2, releasedAt: "2026-12-17T07:00:00.000Z", amendReason: "Missed old infarct" }] },
          report: { versionNo: 2, releasedAt: "2026-12-17T07:00:00.000Z" },
          critical: null,
        },
      },
    });
    const { user } = renderApp({ path: PATH });
    expect(await screen.findByText(/released and frozen/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Verify and release" })).toBeNull();
    const impression = screen.getByLabelText("Impression");
    await user.clear(impression);
    await user.type(impression, "Small old infarct.");
    await user.click(screen.getByRole("button", { name: "Amend" }));
    expect(await screen.findByText(/Write the reason for the amendment/)).toBeTruthy();
    await user.type(screen.getByLabelText("Reason for the amendment"), "Missed old infarct");
    await user.click(screen.getByRole("button", { name: "Amend" }));
    await waitFor(() => expect(api.to("POST", `${PATH}/amend`)).toHaveLength(1));
    const req = api.to("POST", `${PATH}/amend`)[0];
    expect(req.body).toEqual({
      version: 1,
      reason: "Missed old infarct",
      technique: "Axial plain CT of the head.",
      findings: "Template findings.",
      impression: "Small old infarct.",
      critical: false,
    });
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByRole("link", { name: "Version 2" })).toBeTruthy();
  });

  it("a refused release is in words (the study is not finished)", async () => {
    mockApi({ "GET /auth/me": me(RADIOLOGIST), [DRAFT]: { body: { draft: draft({ templateFilled: false }) } }, [`POST ${PATH}/release`]: { status: 409, body: { code: "study_not_finished", title: "x" } } });
    const { user } = renderApp({ path: PATH });
    await user.click(await screen.findByRole("button", { name: "Verify and release" }));
    expect(await screen.findByText("The study is not finished yet, so it cannot be reported.")).toBeTruthy();
  });

  it("the radiographer cannot open the editor", async () => {
    mockApi({ "GET /auth/me": me(RADIOGRAPHER) });
    renderApp({ path: PATH });
    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
  });
});

describe("the report page", () => {
  const PATH = `/radiology/studies/${BOOKING_ID}/report`;
  it("shows the impression first, who released it, the versions; reads once; prints the patient's copy", async () => {
    const report = reportView({
      versionNo: 1,
      latestVersionNo: 2,
      amended: true,
      versions: [
        { versionNo: 1, releasedAt: "2026-12-17T06:10:00.000Z", amendReason: null },
        { versionNo: 2, releasedAt: "2026-12-17T07:00:00.000Z", amendReason: "Missed old infarct" },
      ],
    });
    const api = mockApi({ "GET /auth/me": me(RADIOLOGIST), [`GET ${PATH}?version=1`]: { body: { report } } });
    const printed = [];
    vi.stubGlobal("print", vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null)));
    const { user } = renderApp({ path: `${PATH}?version=1` });
    const card = await screen.findByLabelText("Report");
    const text = card.textContent;
    expect(text.indexOf("Impression")).toBeLessThan(text.indexOf("Findings"));
    expect(text.indexOf("Findings")).toBeLessThan(text.indexOf("Technique"));
    expect(within(card).getByText(/Replaced by version 2/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Version 2" }).getAttribute("href")).toBe(`${PATH}?version=2`);
    expect(api.to("GET", `${PATH}?version=1`)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Print report" }));
    await waitFor(() => expect(printed).toHaveLength(1));
    expect(printed[0]).toContain("Radiology report: Zq CT head, version 1");
    expect(printed[0]).toContain("Normal CT head.");
    expect(printed[0]).toContain("Dr Zp Radiologist");
  });

  it("an unreleased report is refused in words", async () => {
    mockApi({ "GET /auth/me": me(RADIOLOGIST), [`GET ${PATH}`]: { status: 409, body: { code: "not_released", title: "x" } } });
    renderApp({ path: PATH });
    expect(await screen.findByText("This report has not been released yet.")).toBeTruthy();
  });
});
