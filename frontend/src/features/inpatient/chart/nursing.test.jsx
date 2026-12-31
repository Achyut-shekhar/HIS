// @vitest-environment jsdom
// The nursing tabs of the chart (slice 19, W4 to W8) and the ward-care flags of My ward: observations with the live score
// preview, late entries, entries in error and the doctor's review; intake and output; risk reassessments. The API is faked
// at fetch(); the requests the screens send are checked against the shared schemas.
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { enteredInErrorRequest, ewsReviewRequest, fluidEntryRequest, recordObservationRequest, riskAssessmentRequest } from "@his/shared/contracts/ward-care";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { board, tile, bedRef, PAT } from "../test-fixtures.js";
import { ADMISSION_ID, CONSULTANT, DOCTOR_CODES, NURSE, NURSE_CODES, UNIT_ID, chart, score, uuid } from "./chart-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const AT = `/inpatient/admissions/${ADMISSION_ID}`;
const CHART = `${AT}/chart`;
const NURSE_CAN = { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] };

const obs = (over = {}) => ({
  id: uuid("b1"),
  version: 0,
  observedAt: "2026-12-18T05:00:00.000Z",
  recordedAt: "2026-12-18T05:05:00.000Z",
  recordedBy: NURSE,
  late: false,
  status: "ACTIVE",
  enteredInError: null,
  respiratoryRate: 22,
  spo2: 94,
  onOxygen: false,
  systolicBp: 105,
  diastolicBp: 70,
  pulse: 95,
  temperatureTenths: 385,
  consciousness: "ALERT",
  painScore: 2,
  note: null,
  score: score(),
  review: null,
  canReview: false,
  flagged: false,
  ...over,
});
const observations = (list, over = {}) => ({ body: { from: "x", to: "y", observations: list, dueAt: null, overdue: false, needsReview: false, scale: { version: 1, status: "PROVISIONAL", provisional: true, name: "N" }, ...over } });
const FLUIDS = `${AT}/fluids`;
const RISKS = `${AT}/risks`;

function open({ codes = NURSE_CODES, can = NURSE_CAN, routes = {}, tab = null } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART}`]: { body: { chart: chart({ youCan: can, needsReview: false }) } },
    [`GET ${AT}/observations`]: observations([]),
    ...routes,
  });
  const rendered = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` });
  return { api, ...rendered, tab };
}

describe("the Observations tab", () => {
  it("lists observations newest first with points, band, late and in-error marks, and the flagged row", async () => {
    open({
      routes: {
        [`GET ${AT}/observations`]: observations([
          obs({ id: uuid("b1"), flagged: true }),
          obs({ id: uuid("b2"), observedAt: "2026-12-18T06:00:00.000Z", late: true, score: score({ calculated: false, recorded: 3, total: null, band: null, points: null }), spo2: null }),
          obs({ id: uuid("b3"), observedAt: "2026-12-18T07:00:00.000Z", status: "ENTERED_IN_ERROR", enteredInError: { at: "2026-12-18T07:10:00.000Z", by: NURSE, reason: "Wrong patient" } }),
        ]),
      },
    });
    const table = await screen.findByRole("table", { name: "Observations" });
    expect(within(table).getByText("Late entry")).toBeTruthy();
    expect(within(table).getByText("Entered in error")).toBeTruthy();
    expect(within(table).getByText(/Wrong patient/)).toBeTruthy();
    expect(within(table).getByText("Score not calculated (3 of 7 recorded)")).toBeTruthy();
    expect(within(table).getByText("Needs review")).toBeTruthy();
    expect(within(table).getAllByText("Medium").length).toBeGreaterThan(0);
    expect(table.querySelector('[data-flagged="true"]')).toBeTruthy();
    // The first body row is the newest (07:00 UTC is 12:30 hospital time).
    expect(table.querySelectorAll("tbody tr")[0].textContent).toContain("12:30");
    expect(screen.getByText("Provisional scale")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Record review/ })).toBeNull();
  });

  it("a nurse records observations: the score is previewed live, then sent once with an Idempotency-Key", async () => {
    const { user, api } = open({ routes: { [`POST ${AT}/observations`]: { status: 201, body: { observation: obs() } } } });
    await user.click(await screen.findByRole("button", { name: "Record observations" }));
    const form = await screen.findByLabelText("Record observations");
    const preview = within(form).getByLabelText("Score preview");
    expect(preview.textContent).toContain("Score not calculated (0 of 7 recorded)");
    expect(preview.textContent).toContain("An estimate; the server stores the final score.");
    await user.type(within(form).getByLabelText(/Respiratory rate/), "22");
    expect(preview.textContent).toContain("Score not calculated (1 of 7 recorded)");
    await user.type(within(form).getByLabelText(/SpO2/), "94");
    await user.selectOptions(within(form).getByLabelText("Air or oxygen"), "AIR");
    await user.type(within(form).getByLabelText(/Systolic/), "105");
    await user.type(within(form).getByLabelText(/Diastolic/), "70");
    await user.type(within(form).getByLabelText(/Pulse/), "95");
    await user.type(within(form).getByLabelText(/Temperature/), "38.5");
    expect(preview.textContent).toContain("Score not calculated (6 of 7 recorded)");
    await user.selectOptions(within(form).getByLabelText("Consciousness"), "ALERT");
    expect(preview.textContent).toContain("Score 6, Medium");
    await user.click(within(form).getByRole("button", { name: "Save observation" }));
    await waitFor(() => expect(api.to("POST", `${AT}/observations`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/observations`)[0];
    const body = recordObservationRequest.parse(call.body);
    expect(body).toMatchObject({ respiratoryRate: 22, spo2: 94, onOxygen: false, systolicBp: 105, diastolicBp: 70, pulse: 95, temperatureTenths: 385, consciousness: "ALERT", painScore: null });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    // No score, band or price is ever sent.
    expect(Object.keys(call.body)).not.toContain("score");
  });

  it("refuses an empty form and an out-of-range value without sending", async () => {
    const { user, api } = open();
    await user.click(await screen.findByRole("button", { name: "Record observations" }));
    const form = await screen.findByLabelText("Record observations");
    await user.click(within(form).getByRole("button", { name: "Save observation" }));
    expect(await within(form).findByText("Record at least one measure")).toBeTruthy();
    await user.type(within(form).getByLabelText(/SpO2/), "20");
    await user.click(within(form).getByRole("button", { name: "Save observation" }));
    expect(await within(form).findByText("SpO2 is 50 to 100 percent")).toBeTruthy();
    expect(api.to("POST", `${AT}/observations`)).toHaveLength(0);
  });

  it("says in words when the time taken is too old", async () => {
    const { user } = open({ routes: { [`POST ${AT}/observations`]: { status: 422, body: { code: "observation_too_old", title: "Too old" } } } });
    await user.click(await screen.findByRole("button", { name: "Record observations" }));
    const form = await screen.findByLabelText("Record observations");
    await user.type(within(form).getByLabelText(/Pulse/), "80");
    await user.click(within(form).getByRole("button", { name: "Save observation" }));
    expect(await within(form).findByText(/up to 2 hours after they were taken/)).toBeTruthy();
  });

  it("marks an observation as entered in error with a reason and its version", async () => {
    const { user, api } = open({
      routes: {
        [`GET ${AT}/observations`]: observations([obs({ version: 3 })]),
        [`POST /inpatient/observations/${uuid("b1")}/entered-in-error`]: { body: { observation: obs() } },
      },
    });
    await user.click(await screen.findByRole("button", { name: /as entered in error/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark as entered in error" }));
    expect(await within(dialog).findByText(/Say why it was entered in error/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why was it entered in error/), "Wrong patient");
    await user.click(within(dialog).getByRole("button", { name: "Mark as entered in error" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/observations/${uuid("b1")}/entered-in-error`)).toHaveLength(1));
    expect(enteredInErrorRequest.parse(api.to("POST", `/inpatient/observations/${uuid("b1")}/entered-in-error`)[0].body)).toEqual({ version: 3, reason: "Wrong patient" });
  });

  it("an ICU entry's observation has no Mark as entered in error here (ICU-3): it is marked on the ICU tab", async () => {
    open({ routes: { [`GET ${AT}/observations`]: observations([obs({ id: uuid("b1"), icuEntry: true }), obs({ id: uuid("b2"), observedAt: "2026-12-18T04:00:00.000Z" })]) } });
    await screen.findAllByText(/Pulse|95/);
    expect(await screen.findAllByRole("button", { name: /as entered in error/ })).toHaveLength(1);
    expect(screen.getByText("Entered on the ICU tab; mark it as entered in error there.")).toBeTruthy();
  });

  it("a doctor records a review on a flagged row; a nurse is not offered it", async () => {
    const REVIEW = `/inpatient/observations/${uuid("b1")}/review`;
    const { user, api } = open({
      codes: DOCTOR_CODES,
      can: { writeRound: true, placeOrders: true, recordObservations: false, review: true, amendableNoteIds: [] },
      routes: {
        [`GET ${AT}/observations`]: observations([obs({ flagged: true, canReview: true })]),
        [`POST ${REVIEW}`]: { status: 201, body: { observation: obs() } },
        [`GET ${AT}/rounds`]: { body: { notes: [], nextCursor: null } },
        [`GET ${AT}/orders`]: { body: { admissionId: ADMISSION_ID, items: [] } },
      },
    });
    await user.click(await screen.findByRole("tab", { name: "Observations" }));
    expect(screen.queryByRole("button", { name: "Record observations" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: /Record review/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/What was done/), "Seen, fluids started");
    await user.click(within(dialog).getByRole("button", { name: "Record review" }));
    await waitFor(() => expect(api.to("POST", REVIEW)).toHaveLength(1));
    expect(ewsReviewRequest.parse(api.to("POST", REVIEW)[0].body)).toEqual({ note: "Seen, fluids started" });
  });
});

describe("the Intake and output tab", () => {
  const entry = (over = {}) => ({
    id: uuid("f1"),
    version: 1,
    observedAt: "2026-12-18T05:00:00.000Z",
    recordedAt: "2026-12-18T05:02:00.000Z",
    recordedBy: NURSE,
    late: false,
    direction: "IN",
    route: "IV",
    volumeMl: 500,
    note: null,
    status: "ACTIVE",
    enteredInError: null,
    ...over,
  });
  const day = (date, inMl, outMl) => ({ date, inMl, outMl, balanceMl: inMl - outMl });
  const fluids = (entries) => ({ body: { date: "2026-12-18", entries, totals: day("2026-12-18", 500, 150), previousDays: [day("2026-12-17", 1000, 1200), day("2026-12-16", 0, 0), day("2026-12-15", 900, 100)] } });

  it("shows the entries, the totals in and out and the balance, and the last three days", async () => {
    const { user } = open({ routes: { [`GET ${FLUIDS}`]: fluids([entry(), entry({ id: uuid("f2"), direction: "OUT", route: "URINE", volumeMl: 150, status: "ENTERED_IN_ERROR", enteredInError: { at: "2026-12-18T05:30:00.000Z", by: NURSE, reason: "Typo" } })]) } });
    await user.click(await screen.findByRole("tab", { name: "Intake and output" }));
    const totals = await screen.findByLabelText("Totals");
    expect(totals.textContent).toContain("500 mL");
    expect(totals.textContent).toContain("+350 mL");
    const table = screen.getByRole("table", { name: "Intake and output entries" });
    expect(within(table).getByText("IV")).toBeTruthy();
    expect(within(table).getByText("Entered in error")).toBeTruthy();
    const days = screen.getByLabelText("The last three days");
    expect(days.textContent).toContain("17 Dec 2026");
    expect(days.textContent).toContain("-200 mL");
  });

  it("Add entry offers routes that fit In or Out and sends the entry once with a key", async () => {
    const { user, api } = open({ routes: { [`GET ${FLUIDS}`]: fluids([]), [`POST ${FLUIDS}`]: { status: 201, body: { entry: entry() } } } });
    await user.click(await screen.findByRole("tab", { name: "Intake and output" }));
    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const form = await screen.findByLabelText("Add entry");
    const routes = () => [...within(form).getByLabelText("Route").querySelectorAll("option")].map((o) => o.textContent);
    expect(routes()).toContain("Oral");
    await user.click(within(form).getByText("Out"));
    expect(routes()).toContain("Urine");
    expect(routes()).not.toContain("Oral");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText(/Enter 1 to 5000 mL/)).toBeTruthy();
    expect(api.to("POST", FLUIDS)).toHaveLength(0);
    await user.type(within(form).getByLabelText(/Volume/), "250");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    await waitFor(() => expect(api.to("POST", FLUIDS)).toHaveLength(1));
    const call = api.to("POST", FLUIDS)[0];
    expect(fluidEntryRequest.parse(call.body)).toMatchObject({ direction: "OUT", route: "URINE", volumeMl: 250 });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
  });

  it("says so when a fluid entry is dated before the patient reached the ward", async () => {
    const { user } = open({ routes: { [`GET ${FLUIDS}`]: fluids([]), [`POST ${FLUIDS}`]: { status: 422, body: { code: "observation_before_arrival", title: "Before arrival" } } } });
    await user.click(await screen.findByRole("tab", { name: "Intake and output" }));
    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const form = await screen.findByLabelText("Add entry");
    await user.type(within(form).getByLabelText(/Volume/), "250");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText(/before the patient reached the ward/)).toBeTruthy();
  });

  it("asks for another day when the date is changed", async () => {
    const { user, api } = open({ routes: { [`GET ${FLUIDS}`]: fluids([]), [`GET ${FLUIDS}?date=2026-12-10`]: fluids([]) } });
    await user.click(await screen.findByRole("tab", { name: "Intake and output" }));
    fireEvent.change(await screen.findByLabelText("Day"), { target: { value: "2026-12-10" } });
    await waitFor(() => expect(api.to("GET", `${FLUIDS}?date=2026-12-10`).length).toBeGreaterThan(0));
  });
});

describe("the Risks tab", () => {
  const assessment = (over = {}) => ({ id: uuid("k1"), version: 0, kind: "FALL", level: "HIGH", score: 45, note: null, assessedAt: "2026-12-17T05:00:00.000Z", assessedBy: NURSE, source: "WARD", status: "ACTIVE", enteredInError: null, ...over });
  const risks = {
    body: {
      risks: [
        { kind: "FALL", latest: assessment(), dueAt: "2026-12-18T05:00:00.000Z", due: true, history: [assessment(), assessment({ id: uuid("k0"), source: "ADMISSION", level: "LOW", score: null, assessedAt: "2026-12-16T05:00:00.000Z" })] },
        { kind: "PRESSURE", latest: null, dueAt: null, due: true, history: [] },
      ],
    },
  };

  it("shows each kind with its level, what is due, and the history with the admission entry read only", async () => {
    const { user } = open({ routes: { [`GET ${RISKS}`]: risks } });
    await user.click(await screen.findByRole("tab", { name: "Risks" }));
    const fall = await screen.findByLabelText("Fall risk");
    expect(within(fall).getByText(/Reassessment due since/)).toBeTruthy();
    expect(within(fall).getByText(/Admission assessment/)).toBeTruthy();
    // Only the ward entry can be marked as entered in error.
    expect(within(fall).getAllByRole("button", { name: /as entered in error/ })).toHaveLength(1);
    expect(within(screen.getByLabelText("Pressure-sore risk")).getByText("Not assessed yet")).toBeTruthy();
  });

  it("Reassess sends the kind and level once with a key", async () => {
    const { user, api } = open({ routes: { [`GET ${RISKS}`]: risks, [`POST ${RISKS}`]: { status: 201, body: { risk: assessment() } } } });
    await user.click(await screen.findByRole("tab", { name: "Risks" }));
    await user.click(await screen.findByRole("button", { name: "Reassess pressure-sore risk" }));
    const form = await screen.findByLabelText("Reassess Pressure-sore risk");
    await user.click(within(form).getByRole("button", { name: "Save assessment" }));
    expect(await within(form).findByText("Choose Low or High")).toBeTruthy();
    await user.selectOptions(within(form).getByLabelText(/Level/), "HIGH");
    await user.click(within(form).getByRole("button", { name: "Save assessment" }));
    await waitFor(() => expect(api.to("POST", RISKS)).toHaveLength(1));
    const call = api.to("POST", RISKS)[0];
    expect(riskAssessmentRequest.parse(call.body)).toMatchObject({ kind: "PRESSURE", level: "HIGH", score: null });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
  });

  it("without the nursing permission there is no Reassess button", async () => {
    const { user } = open({ can: { ...NURSE_CAN, recordObservations: false }, routes: { [`GET ${RISKS}`]: risks } });
    await user.click(await screen.findByRole("tab", { name: "Risks" }));
    await screen.findByLabelText("Fall risk");
    expect(screen.queryByRole("button", { name: /Reassess/ })).toBeNull();
  });
});

describe("My ward flags", () => {
  const person = (over = {}) => ({ admissionId: ADMISSION_ID, admissionNo: "IP-2627-000002", patient: PAT, consultant: CONSULTANT, admittedOn: "2026-12-16", dayOfStay: 3, hasAllergy: false, isMlc: false, ...over });
  it("shows the latest score and band, needs review, observations overdue and risks due, and a link to the chart", async () => {
    mockApi({
      "GET /auth/me": me([...NURSE_CODES, "inpatient.bed.read"]),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET /inpatient/wards/${UNIT_ID}/census`]: {
        body: {
          now: "2026-12-18T05:00:00.000Z",
          unit: { id: UNIT_ID, name: "Medical ward" },
          beds: [
            {
              bed: bedRef(),
              state: "OCCUPIED",
              stateSince: "2026-12-16T05:00:00.000Z",
              patient: person({ latestScore: 8, band: "HIGH", scoredAt: "2026-12-18T04:00:00.000Z", needsReview: true, observationsDueAt: "2026-12-18T04:30:00.000Z", observationsOverdue: true, notSeenToday: false, lastRoundAt: null, risksDue: ["PRESSURE"] }),
            },
          ],
          arriving: [],
          transfersIn: [],
          transfersOut: [],
        },
      },
    });
    renderApp({ path: "/inpatient/ward" });
    const care = await screen.findByLabelText("Ward care");
    expect(care.textContent).toContain("Needs review");
    expect(care.textContent).toContain("Score 8");
    expect(care.textContent).toContain("High");
    expect(care.textContent).toContain("Observations overdue since");
    expect(care.textContent).toContain("To reassess: Pressure-sore risk");
    expect(screen.getByRole("link", { name: "Open the chart of Qwertyu Asdfghj" }).getAttribute("href")).toBe(CHART);
  });
});
