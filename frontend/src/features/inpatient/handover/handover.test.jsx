// @vitest-environment jsdom
// Nursing handover (slice 21, Inpatient care 6): the ward's Handover page (write notes, Hand over with the missing beds,
// Accept handover and why it is missing, addenda, the previous shift), My ward's handover block, the chart's Handover tab
// and the nursing superintendent's Handovers page. The API is faked at fetch(); the requests are checked against the shared
// schemas and the fakes against the shared enums. No price may appear on any of these screens.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { acceptHandoverRequest, closeHandoverRequest, handoverAddendumRequest, saveHandoverNoteRequest, submitHandoverRequest } from "@his/shared/contracts/handover-diet";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { board, tile } from "../test-fixtures.js";
import { NURSE_CODES, chart } from "../chart/chart-fixtures.js";
import { ADMISSION_ID, KEY, NEXT_NURSE, PREV_KEY, SUPER, UNIT_ID, WRITER, assertPageShape, assertHandoverShape, flag, frozenFacts, handover, note, oversightRow, shiftObj, toHand, uuid, waitingOf, wardPage } from "./handover-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PRICE = /₹|\bRs\.?\s?\d|price|paise|\bMRP\b|rupee/i;
const WARD = `/inpatient/wards/${UNIT_ID}/handover`;
const PAGE = `/inpatient/ward/${UNIT_ID}/handover`;
const NURSE = ["inpatient.handover.write", "inpatient.ward.care", "inpatient.bed.read", "inpatient.admission.read"];
const ok = (schema, body) => schema.parse(body);

function openWard({ page, routes = {} }) {
  assertPageShape(page);
  const api = mockApi({ "GET /auth/me": me(NURSE), [`GET ${WARD}`]: { body: page }, ...routes });
  return { api, ...renderApp({ path: PAGE }) };
}

describe("Write and hand over", () => {
  const two = [toHand(), toHand({ admissionId: uuid("c2"), bed: { id: uuid("b2"), code: "MW-02" }, patient: { ...toHand().patient, id: uuid("a1"), fullName: "Zxcvbn Mnbvcx" }, ipNo: "IP-2627-000002" })];

  it("shows the facts beside each note, counts the notes, and Save note sends the note's version with the shift", async () => {
    const saved = note({ version: 1 });
    const { api, user } = openWard({
      page: wardPage({ current: handover({ counts: { written: 0, patientsInBeds: 2 } }), patients: two }),
      routes: { [`PUT ${WARD}/notes/${ADMISSION_ID}`]: { body: { handover: handover(), note: saved } } },
    });
    const card = await screen.findByLabelText("Note for Qwertyu Asdfghj");
    expect(card.textContent).toContain("Missed doses this shift: 1");
    expect(card.textContent).toContain("Diet: Soft, vegetarian");
    expect(card.textContent).toContain("New orders since the shift began: 2");
    expect(screen.getByText("Notes written: 0 of 2. Patients left: 2.")).toBeTruthy();
    await user.type(within(card).getByLabelText(/Situation/), "Stable");
    await user.click(within(card).getByRole("button", { name: "Save note for Qwertyu Asdfghj" }));
    await waitFor(() => expect(api.to("PUT", `${WARD}/notes/${ADMISSION_ID}`)).toHaveLength(1));
    expect(ok(saveHandoverNoteRequest, api.to("PUT", `${WARD}/notes/${ADMISSION_ID}`)[0].body)).toMatchObject({ shiftDate: KEY.date, shift: KEY.shift, version: 0, situation: "Stable", background: null });
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("a note without a situation is not sent", async () => {
    const { api, user } = openWard({ page: wardPage({ patients: [toHand()] }) });
    await user.click(await screen.findByRole("button", { name: "Save note for Qwertyu Asdfghj" }));
    expect(await screen.findByText("Write the situation")).toBeTruthy();
    expect(api.to("PUT", `${WARD}/notes/${ADMISSION_ID}`)).toHaveLength(0);
  });

  it("Hand over is disabled until it opens, and says when", async () => {
    openWard({ page: wardPage({ patients: [toHand({ note: note() })] }) });
    const button = await screen.findByRole("button", { name: "Hand over" });
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/You can hand over from 13:00/)).toBeTruthy();
  });

  it("Hand over lists the beds with no note when the server refuses, then sends the draft's version with a key", async () => {
    const youCan = { ...wardPage().youCan, submit: true };
    const submitted = handover({ status: "SUBMITTED", version: 3, submittedBy: WRITER, submittedAt: "2026-12-18T07:40:00.000Z", notes: [note({ facts: frozenFacts() })] });
    const { api, user } = openWard({
      page: wardPage({ youCan, current: handover({ version: 2 }), patients: two }),
      routes: {
        [`POST ${WARD}/submit`]: [
          { status: 409, body: { code: "handover_incomplete", title: "x", beds: [{ admissionId: uuid("c2"), bedCode: "MW-02" }] } },
          { body: { handover: submitted } },
        ],
      },
    });
    await user.click(await screen.findByRole("button", { name: "Hand over" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    expect(await within(dialog).findByText(/These beds have no note yet: MW-02/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Hand over" }));
    await waitFor(() => expect(api.to("POST", `${WARD}/submit`)).toHaveLength(2));
    const calls = api.to("POST", `${WARD}/submit`);
    expect(calls[0].headers["Idempotency-Key"]).toMatch(IK);
    expect(calls[1].headers["Idempotency-Key"]).toBe(calls[0].headers["Idempotency-Key"]);
    expect(ok(submitHandoverRequest, calls[0].body)).toEqual({ shiftDate: KEY.date, shift: KEY.shift, version: 2 });
  });

  it("an empty unit hands over with version null", async () => {
    const youCan = { ...wardPage().youCan, submit: true };
    const { api, user } = openWard({ page: wardPage({ youCan }), routes: { [`POST ${WARD}/submit`]: { body: { handover: handover({ status: "SUBMITTED" }) } } } });
    await user.click(await screen.findByRole("button", { name: "Hand over" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Hand over" }));
    await waitFor(() => expect(api.to("POST", `${WARD}/submit`)).toHaveLength(1));
    expect(ok(submitHandoverRequest, api.to("POST", `${WARD}/submit`)[0].body).version).toBeNull();
  });

  it("says too early with the time when the server refuses", async () => {
    const youCan = { ...wardPage().youCan, submit: true };
    const { user } = openWard({ page: wardPage({ youCan }), routes: { [`POST ${WARD}/submit`]: { status: 409, body: { code: "handover_too_early", title: "x", opensAt: "2026-12-18T07:30:00.000Z" } } } });
    await user.click(await screen.findByRole("button", { name: "Hand over" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Hand over" }));
    expect(await screen.findByText("Too early: this opens at 13:00.")).toBeTruthy();
  });
});

describe("Accept and addendum", () => {
  const waiting = (over = {}) => handover({ key: PREV_KEY, id: uuid("e2"), status: "SUBMITTED", version: 4, submittedBy: WRITER, submittedAt: "2026-12-17T19:10:00.000Z", notes: [note({ facts: frozenFacts() })], flag: "NOT_ACCEPTED", ...over });

  it("Accept handover sends the version and the comment", async () => {
    const youCan = { ...wardPage().youCan, accept: true };
    const h = waiting();
    assertHandoverShape(h);
    const { api, user } = openWard({ page: wardPage({ previous: h, waiting: waitingOf(h), youCan }), routes: { [`POST /inpatient/handovers/${h.id}/accept`]: { body: { handover: { ...h, status: "ACCEPTED" } } } } });
    const section = await screen.findByLabelText("Handover to accept");
    expect(section.textContent).toContain("Score 4");
    expect(section.textContent).toContain("Missed doses: 1");
    await user.click(within(section).getByRole("button", { name: "Accept handover" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Comment/), "Read it all");
    await user.click(within(dialog).getByRole("button", { name: "Accept handover" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/handovers/${h.id}/accept`)).toHaveLength(1));
    expect(ok(acceptHandoverRequest, api.to("POST", `/inpatient/handovers/${h.id}/accept`)[0].body)).toEqual({ version: 4, comment: "Read it all" });
  });

  it("the writer sees why Accept handover is missing", async () => {
    openWard({ page: wardPage({ previous: waiting(), waiting: waitingOf(waiting()), youCan: { ...wardPage().youCan, accept: false, acceptRefusal: "SUBMITTER" } }) });
    const section = await screen.findByLabelText("Handover to accept");
    expect(within(section).getByText("You wrote this handover. A nurse of the next shift accepts it.")).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "Accept handover" })).toBeNull();
  });

  it("same_nurse from the server is shown in words", async () => {
    const youCan = { ...wardPage().youCan, accept: true };
    const h = waiting();
    const { user } = openWard({ page: wardPage({ previous: h, waiting: waitingOf(h), youCan }), routes: { [`POST /inpatient/handovers/${h.id}/accept`]: { status: 409, body: { code: "same_nurse", title: "x" } } } });
    await user.click(await within(await screen.findByLabelText("Handover to accept")).findByRole("button", { name: "Accept handover" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Accept handover" }));
    expect(await within(screen.getByRole("dialog")).findByText(/You wrote or handed over this handover/)).toBeTruthy();
  });

  it("Add addendum sends the text with a key; a refused window is said in words", async () => {
    const h = waiting();
    const n = h.notes[0];
    const { api, user } = openWard({
      page: wardPage({ previous: h, waiting: waitingOf(h) }),
      routes: { [`POST /inpatient/handover-notes/${n.id}/addenda`]: [{ status: 409, body: { code: "addendum_window_passed", title: "x" } }, { status: 201, body: { addendum: { id: uuid("f9"), noteId: n.id, text: "Fever at 21:00", writtenBy: NEXT_NURSE, writtenAt: "2026-12-17T21:00:00.000Z" }, note: n } }] },
    });
    await user.click(await screen.findByRole("button", { name: "Add addendum for Qwertyu Asdfghj" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Addendum"), "Fever at 21:00");
    await user.click(within(dialog).getByRole("button", { name: "Save addendum" }));
    expect(await within(dialog).findByText(/until 48 hours after the shift ended/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Save addendum" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/handover-notes/${n.id}/addenda`)).toHaveLength(2));
    const calls = api.to("POST", `/inpatient/handover-notes/${n.id}/addenda`);
    expect(calls[0].headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(handoverAddendumRequest, calls[1].body)).toEqual({ text: "Fever at 21:00" });
  });

  it("Add addendum is not offered once the addendum window has passed", async () => {
    const h = waiting({ addendaOpenUntil: new Date(Date.now() - 60 * 1000).toISOString() });
    openWard({ page: wardPage({ previous: h, waiting: waitingOf(h) }) });
    const section = await screen.findByLabelText("Handover to accept");
    expect(section.textContent).toContain("Score 4");
    expect(within(section).queryByRole("button", { name: "Add addendum for Qwertyu Asdfghj" })).toBeNull();
  });

  it("an accepted previous shift is shown read-only with its addenda, and the flag banner names the shift", async () => {
    const n = note({ facts: frozenFacts({ inWardAtSubmit: false }), addenda: [{ id: uuid("f8"), noteId: uuid("f1"), text: "Went to the ICU", writtenBy: NEXT_NURSE, writtenAt: "2026-12-17T21:00:00.000Z" }] });
    openWard({ page: wardPage({ previous: waiting({ status: "ACCEPTED", flag: null, acceptedBy: NEXT_NURSE, acceptedAt: "2026-12-17T20:00:00.000Z", notes: [n] }), flags: [flag({ flag: "NOT_HANDED_OVER", handoverId: null, status: null })] }) });
    const prev = await screen.findByLabelText("Previous shift");
    expect(prev.textContent).toContain("Accepted by Nurse Jklm Nop");
    expect(prev.textContent).toContain("Addendum: Went to the ICU");
    expect(prev.textContent).toContain("Left the unit before hand-over");
    expect(screen.getByText("Handover not done")).toBeTruthy();
    expect(within(prev).queryByRole("button", { name: "Save note for Qwertyu Asdfghj" })).toBeNull();
  });
});

describe("My ward and the chart", () => {
  it("My ward shows the status, the flag banner and Write handover / Accept handover by what the caller may do", async () => {
    const census = {
      now: "2026-12-18T05:00:00.000Z",
      unit: { id: UNIT_ID, name: "Medical ward", handover: { status: "SUBMITTED", statusText: "Handed over, waiting for acceptance", handoverId: uuid("e2"), shift: shiftObj(KEY), waiting: { handoverId: uuid("e2"), status: "SUBMITTED", date: PREV_KEY.date, shift: PREV_KEY.shift, statusText: "Handed over, waiting for acceptance" }, flags: [flag()], youCan: { write: true, accept: true } } },
      beds: [],
      arriving: [],
      transfersIn: [],
      transfersOut: [],
    };
    mockApi({ "GET /auth/me": me(NURSE), "GET /inpatient/beds/board": board([tile()]), [`GET /inpatient/wards/${UNIT_ID}/census`]: { body: census } });
    renderApp({ path: "/inpatient/ward" });
    const card = await screen.findByLabelText("Handover");
    expect(card.textContent).toContain("Handed over, waiting for acceptance");
    expect(within(card).getByText("Handover not accepted by the next shift")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Write handover" }).getAttribute("href")).toBe(PAGE);
    expect(within(card).getByRole("link", { name: "Accept handover" })).toBeTruthy();
  });

  it("My ward shows no handover block without the permission", async () => {
    const census = { now: "2026-12-18T05:00:00.000Z", unit: { id: UNIT_ID, name: "Medical ward", handover: null }, beds: [], arriving: [], transfersIn: [], transfersOut: [] };
    mockApi({ "GET /auth/me": me(["inpatient.ward.care", "inpatient.bed.read"]), "GET /inpatient/beds/board": board([tile()]), [`GET /inpatient/wards/${UNIT_ID}/census`]: { body: census } });
    renderApp({ path: "/inpatient/ward" });
    await screen.findByRole("table", { name: "Beds of the ward" });
    expect(screen.queryByLabelText("Handover")).toBeNull();
  });

  it("the chart's Handover tab lists the admission's notes of the last 3 days with addenda", async () => {
    const CHART = `/inpatient/admissions/${ADMISSION_ID}`;
    const n = note({ facts: frozenFacts(), addenda: [{ id: uuid("f8"), noteId: uuid("f1"), text: "Went to the ICU", writtenBy: NEXT_NURSE, writtenAt: "2026-12-17T21:00:00.000Z" }] });
    mockApi({
      "GET /auth/me": me(NURSE_CODES),
      [`GET ${CHART}/chart`]: { body: { chart: chart({ youCan: { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] } }) } },
      [`GET ${CHART}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
      [`GET ${CHART}/handover-notes`]: { body: { admissionId: ADMISSION_ID, from: "2026-12-15", notes: [{ handoverId: uuid("e2"), unitName: "Medical ward", ...shiftObj(PREV_KEY), status: "ACCEPTED", note: n }] } },
    });
    const { user } = renderApp({ path: `${CHART}/chart` });
    await user.click(await screen.findByRole("tab", { name: "Handover" }));
    const list = await screen.findByLabelText("Handover notes");
    expect(list.textContent).toContain("Medical ward");
    expect(list.textContent).toContain("Settled after the night");
    expect(list.textContent).toContain("Addendum: Went to the ICU");
    expect(within(list).queryByRole("button", { name: /Add addendum/ })).toBeNull();
  });
});

describe("Handovers page (nursing superintendent)", () => {
  const SUPER_CODES = ["inpatient.handover.oversee", "inpatient.admission.read", "inpatient.bed.read"];
  const LIST = "/inpatient/handovers";
  const asOf = "2026-12-18T05:00:00.000Z";

  it("lists every ward's handovers, filters to flagged only, and offers Close with a reason", async () => {
    const rows = [oversightRow(), oversightRow({ date: "2026-12-17", shift: "EVENING", handoverId: null, status: null, submittedAt: null, submittedBy: null, flag: "NOT_HANDED_OVER" })];
    const api = mockApi({
      "GET /auth/me": me(SUPER_CODES),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET ${LIST}`]: { body: { asOf, handoverFirstDate: "2026-12-10", rows } },
      [`GET ${LIST}?flagged=true`]: { body: { asOf, handoverFirstDate: "2026-12-10", rows: [rows[0]] } },
    });
    const { user } = renderApp({ path: LIST });
    const table = await screen.findByRole("table", { name: "Handovers of the last 3 days" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain("Handover not accepted by the next shift");
    expect(table.textContent).toContain("Handover not done");
    await user.click(screen.getByLabelText("Flagged only"));
    await waitFor(() => expect(api.to("GET", `${LIST}?flagged=true`).length).toBeGreaterThan(0));
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("Close with a reason on a shift nobody handed over sends version null and the reason, with a key", async () => {
    const row = oversightRow({ handoverId: null, status: null, submittedAt: null, submittedBy: null, flag: "NOT_HANDED_OVER" });
    const api = mockApi({
      "GET /auth/me": me(SUPER_CODES),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET ${LIST}`]: { body: { asOf, handoverFirstDate: "2026-12-10", rows: [row] } },
      [`POST /inpatient/wards/${UNIT_ID}/handover/close`]: { body: { handover: handover({ status: "CLOSED" }) } },
    });
    const { user } = renderApp({ path: LIST });
    await user.click(await screen.findByRole("button", { name: /^Close the handover of Medical ward/ }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Close with a reason" }));
    expect(await within(dialog).findByText("Say why the handover is closed")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Reason"), "Same nurse continued on a double shift");
    await user.click(within(dialog).getByRole("button", { name: "Close with a reason" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/wards/${UNIT_ID}/handover/close`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/wards/${UNIT_ID}/handover/close`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(closeHandoverRequest, call.body)).toEqual({ shiftDate: row.date, shift: row.shift, version: null, reason: "Same nurse continued on a double shift" });
  });

  it("closing a handed-over one reads its version first, and View shows its notes", async () => {
    const row = oversightRow();
    const full = handover({ key: PREV_KEY, id: row.handoverId, status: "SUBMITTED", version: 5, submittedBy: SUPER, notes: [note({ facts: frozenFacts() })] });
    const api = mockApi({
      "GET /auth/me": me(SUPER_CODES),
      "GET /inpatient/beds/board": board([tile()]),
      [`GET ${LIST}`]: { body: { asOf, handoverFirstDate: null, rows: [row] } },
      [`GET /inpatient/handovers/${row.handoverId}`]: { body: { handover: full } },
      [`POST /inpatient/wards/${UNIT_ID}/handover/close`]: { body: { handover: { ...full, status: "CLOSED" } } },
    });
    const { user } = renderApp({ path: LIST });
    await user.click(await screen.findByRole("button", { name: /^View the handover of Medical ward/ }));
    expect((await screen.findByRole("dialog")).textContent).toContain("Settled after the night");
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: /^Close the handover of Medical ward/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Night nurse stayed on");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Close with a reason" }).hasAttribute("data-loading")).toBe(false));
    await user.click(within(dialog).getByRole("button", { name: "Close with a reason" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/wards/${UNIT_ID}/handover/close`)).toHaveLength(1));
    expect(ok(closeHandoverRequest, api.to("POST", `/inpatient/wards/${UNIT_ID}/handover/close`)[0].body).version).toBe(5);
  });

  it("is closed to a ward nurse (the page needs the oversee permission hospital-wide)", async () => {
    mockApi({ "GET /auth/me": me(NURSE) });
    renderApp({ path: LIST });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Handovers" })).toBeNull());
  });
});
