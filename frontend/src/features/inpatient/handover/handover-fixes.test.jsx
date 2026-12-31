// @vitest-environment jsdom
// Review fixes for slice 21 (HD-6/F3 late hand-over, HD-7/F1 My ward handover block, HD-3/F2 closing a draft, F4 kitchen meal,
// F5 nil by mouth targets, F6 duplicate badge, F7 accept window text).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { closeHandoverRequest, saveHandoverNoteRequest, submitHandoverRequest } from "@his/shared/contracts/handover-diet";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { board, tile } from "../test-fixtures.js";
import { dietRequestOf } from "../diet/DietOrderDialog.jsx";
import { kitchenList, mealObj } from "../diet/diet-fixtures.js";
import { NURSE_CODES, chart } from "../chart/chart-fixtures.js";
import { ADMISSION_ID, KEY, PREV_KEY, UNIT_ID, assertPageShape, flag, frozenFacts, handover, note, oversightRow, shiftObj, toHand, uuid, waitingOf, wardPage, WRITER } from "./handover-fixtures.js";

const WARD = `/inpatient/wards/${UNIT_ID}/handover`;
const PAGE = `/inpatient/ward/${UNIT_ID}/handover`;
const NURSE = ["inpatient.handover.write", "inpatient.ward.care", "inpatient.bed.read", "inpatient.admission.read"];

describe("late hand-over of the previous shift (HD-6, F3)", () => {
  it("offers Hand over the previous shift and sends the previous shift's key and the draft's version", async () => {
    const previous = handover({ key: PREV_KEY, status: "DRAFT", version: 4, notes: [note()], counts: { written: 1, patientsInBeds: 1 } });
    const page = wardPage({ previous, patients: [toHand()], youCan: { ...wardPage().youCan, submit: false, writePrevious: true } });
    assertPageShape(page);
    const api = mockApi({
      "GET /auth/me": me(NURSE),
      [`GET ${WARD}`]: { body: page },
      [`POST ${WARD}/submit`]: { body: { handover: { ...previous, status: "SUBMITTED", version: 5 } } },
    });
    const { user } = renderApp({ path: PAGE });
    await user.click(await screen.findByRole("button", { name: "Hand over the previous shift" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Hand over" }));
    await waitFor(() => expect(api.to("POST", `${WARD}/submit`)).toHaveLength(1));
    expect(submitHandoverRequest.parse(api.to("POST", `${WARD}/submit`)[0].body)).toEqual({ shiftDate: PREV_KEY.date, shift: PREV_KEY.shift, version: 4 });
  });

  it("offers nothing when the previous shift may not be written late", async () => {
    const previous = handover({ key: PREV_KEY, status: "DRAFT", version: 4 });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: wardPage({ previous }) } });
    renderApp({ path: PAGE });
    await screen.findByLabelText("This shift");
    expect(screen.queryByRole("button", { name: "Hand over the previous shift" })).toBeNull();
  });
});

describe("My ward handover block (HD-7, F1)", () => {
  it("reads the block from inside unit in the census answer", async () => {
    const block = { status: null, statusText: "Not started", handoverId: null, shift: shiftObj(KEY), flags: [flag()], youCan: { write: true, accept: false } };
    const census = { now: "2026-12-18T05:00:00.000Z", unit: { id: UNIT_ID, name: "Medical ward", handover: block }, beds: [], arriving: [], transfersIn: [], transfersOut: [] };
    mockApi({ "GET /auth/me": me(NURSE), "GET /inpatient/beds/board": board([tile()]), [`GET /inpatient/wards/${UNIT_ID}/census`]: { body: census } });
    renderApp({ path: "/inpatient/ward" });
    const card = await screen.findByLabelText("Handover");
    expect(within(card).getByRole("link", { name: "Write handover" }).getAttribute("href")).toBe(PAGE);
  });
});

describe("closing a draft (HD-3, F2)", () => {
  it("sends the draft's own version", async () => {
    const LIST = "/inpatient/handovers";
    const row = oversightRow({ status: "DRAFT", flag: "NOT_HANDED_OVER" });
    const api = mockApi({
      "GET /auth/me": me(["inpatient.handover.oversee", "inpatient.admission.read", "inpatient.bed.read"]),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET ${LIST}`]: { body: { asOf: "2026-12-18T05:00:00.000Z", handoverFirstDate: "2026-12-10", rows: [row] } },
      [`GET /inpatient/handovers/${row.handoverId}`]: { body: { handover: handover({ status: "DRAFT", version: 7 }) } },
      [`POST ${WARD}/close`]: { body: { handover: handover({ status: "CLOSED" }) } },
    });
    const { user } = renderApp({ path: LIST });
    await user.click(await screen.findByRole("button", { name: /^Close the handover of Medical ward/ }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Given on paper");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Close with a reason" }).disabled).toBe(false));
    await user.click(within(dialog).getByRole("button", { name: "Close with a reason" }));
    await waitFor(() => expect(api.to("POST", `${WARD}/close`)).toHaveLength(1));
    expect(closeHandoverRequest.parse(api.to("POST", `${WARD}/close`)[0].body).version).toBe(7);
  });
});

describe("small fixes", () => {
  it("F5: nil by mouth sends no energy or protein target", () => {
    const body = dietRequestOf({ dietType: "NIL_BY_MOUTH", modifiers: [], foodPreference: "", foodAllergies: "", fluidLimit: "", energy: "1800", protein: "60", instructions: "", nbmReason: "", nbmUntilText: "" }, null);
    expect([body.energyKcal, body.proteinG]).toEqual([null, null]);
  });

  it("F4: the kitchen meal picker includes tomorrow's breakfast when that is the meal shown", async () => {
    const meal = mealObj("BREAKFAST", "2026-12-19");
    const data = { ...kitchenList(), meal, meals: kitchenList().meals };
    mockApi({ "GET /auth/me": me(["inpatient.kitchen.list"]), "GET /inpatient/kitchen-list": { body: data } });
    renderApp({ path: "/inpatient/kitchen" });
    const select = await screen.findByLabelText("Meal");
    expect(select.value).toBe("2026-12-19|BREAKFAST");
  });

  it("F6: the chart tab shows 'Left the unit' once", async () => {
    const CHART = `/inpatient/admissions/${ADMISSION_ID}`;
    const n = note({ facts: frozenFacts({ inWardAtSubmit: false }) });
    mockApi({
      "GET /auth/me": me(NURSE_CODES),
      [`GET ${CHART}/chart`]: { body: { chart: chart({ youCan: { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] } }) } },
      [`GET ${CHART}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
      [`GET ${CHART}/handover-notes`]: { body: { admissionId: ADMISSION_ID, from: "2026-12-15", notes: [{ handoverId: uuid("e2"), unitName: "Medical ward", ...shiftObj(PREV_KEY), status: "ACCEPTED", note: n }] } },
    });
    const { user } = renderApp({ path: `${CHART}/chart` });
    await user.click(await screen.findByRole("tab", { name: "Handover" }));
    const list = await screen.findByLabelText("Handover notes");
    expect(list.textContent.match(/Left the unit/g)).toHaveLength(1);
  });

  it("F7: a submitted handover before the accept window says when it opens", async () => {
    const future = { date: "2099-01-01", shift: "MORNING" };
    const previous = handover({ key: future, status: "SUBMITTED", version: 2, notes: [] });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: wardPage({ previous, waiting: waitingOf(previous), youCan: { ...wardPage().youCan, accept: false, acceptRefusal: null } }) } });
    renderApp({ path: PAGE });
    expect(await screen.findByText(/You can accept from/)).toBeTruthy();
  });
});

describe("Accept only on the waiting handover", () => {
  it("two submitted handovers: exactly one Accept handover, on the one the server names", async () => {
    const waitingH = handover({ key: PREV_KEY, id: uuid("e2"), status: "SUBMITTED", version: 4, submittedBy: WRITER, notes: [] });
    const other = handover({ key: KEY, id: uuid("e3"), status: "SUBMITTED", version: 3, submittedBy: WRITER, notes: [] });
    const page = wardPage({ previous: waitingH, current: other, waiting: waitingOf(waitingH), youCan: { ...wardPage().youCan, accept: true } });
    assertPageShape(page);
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: page } });
    renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Handover to accept");
    expect(within(card).getAllByRole("button", { name: "Accept handover" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Accept handover" })).toHaveLength(1);
    expect(within(screen.getByLabelText("This shift")).queryByRole("button", { name: "Accept handover" })).toBeNull();
  });

  it("the refusal text stays on the waiting handover only", async () => {
    const waitingH = handover({ key: PREV_KEY, id: uuid("e2"), status: "SUBMITTED", version: 4, submittedBy: WRITER, notes: [] });
    const other = handover({ key: KEY, id: uuid("e3"), status: "SUBMITTED", version: 3, submittedBy: WRITER, notes: [] });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: wardPage({ previous: waitingH, current: other, waiting: waitingOf(waitingH), youCan: { ...wardPage().youCan, accept: false, acceptRefusal: "SUBMITTER" } }) } });
    renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Handover to accept");
    expect(within(card).getByText(/You wrote this handover/)).toBeTruthy();
    expect(within(screen.getByLabelText("This shift")).queryByText(/You wrote this handover/)).toBeNull();
  });
});

describe("editing the previous shift's notes", () => {
  const previous = () => handover({ key: PREV_KEY, status: "DRAFT", version: 4, notes: [], counts: { written: 1, patientsInBeds: 1 } });
  const prevNote = () => note({ version: 3, situation: "Night: settled", background: null, recommendation: null });

  it("fills the editor from previousNote and saves with the previous shift's key and the note's version", async () => {
    const page = wardPage({ previous: previous(), patients: [toHand({ previousNote: prevNote() })], youCan: { ...wardPage().youCan, writePrevious: true } });
    assertPageShape(page);
    const api = mockApi({
      "GET /auth/me": me(NURSE),
      [`GET ${WARD}`]: { body: page },
      [`PUT ${WARD}/notes/${ADMISSION_ID}`]: { body: { handover: previous(), note: prevNote() } },
    });
    const { user } = renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Previous shift");
    const situation = within(card).getByLabelText(/Situation/);
    expect(situation.value).toBe("Night: settled");
    await user.type(situation, " and calm");
    await user.click(within(card).getByRole("button", { name: /^Save note for/ }));
    await waitFor(() => expect(api.to("PUT", `${WARD}/notes/${ADMISSION_ID}`)).toHaveLength(1));
    expect(saveHandoverNoteRequest.parse(api.to("PUT", `${WARD}/notes/${ADMISSION_ID}`)[0].body)).toMatchObject({ shiftDate: PREV_KEY.date, shift: PREV_KEY.shift, version: 3, situation: "Night: settled and calm" });
    expect(within(card).getByRole("button", { name: "Hand over the previous shift" })).toBeTruthy();
  });

  it("offers no editor when writePrevious is false", async () => {
    const page = wardPage({ previous: previous(), patients: [toHand({ previousNote: prevNote() })] });
    mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: page } });
    renderApp({ path: PAGE });
    const card = await screen.findByLabelText("Previous shift");
    expect(within(card).queryByRole("button", { name: /^Save note for/ })).toBeNull();
    expect(within(card).queryByRole("textbox")).toBeNull();
  });
});
