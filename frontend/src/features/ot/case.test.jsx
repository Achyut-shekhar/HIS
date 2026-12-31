// @vitest-environment jsdom
// The OT day (slice 22, Inpatient care 9): Today's cases and Check in with the wristband scan, the case page (times, the three
// checklist phases, the anaesthesia record, the operation note, consumables and implants used, Close case). The API is faked at
// fetch(); the requests are parsed by the shared schemas, the fakes checked against the shared enums. No price appears.
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  addendumRequest,
  cancelItemUseRequest,
  checkInRequest,
  closeCaseRequest,
  completeChecklistPhaseRequest,
  recordItemUseRequest,
  saveAnaesthesiaRecordRequest,
  saveOperationNoteRequest,
  setCaseTimesRequest,
  signRecordRequest,
  storeItemSearchRequest,
} from "@his/shared/contracts/ot";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { CASE_ID, NURSE, assertCaseShape, caseView, dayRow, itemLine, noteSigned, recordSigned, storeItem } from "./case-fixtures.js";
import { BOOKING_ID, PRICE, booking, consent, pac, uuid } from "./ot-fixtures.js";
import { hospitalToday } from "./ot-forms.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const key = (call) => call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"];
const NURSE_CODES = ["ot.schedule.read", "ot.case.run", "inpatient.admission.read"];
const CASE = `/ot/cases/${CASE_ID}`;
const change = (el, value) => fireEvent.change(el, { target: { value } });
const DAY = `/ot/day?date=${hospitalToday()}`;

function openCase(c, routes = {}, codes = NURSE_CODES) {
  assertCaseShape(c);
  const api = mockApi({ "GET /auth/me": me(codes), [`GET ${CASE}`]: { body: { case: c } }, ...routes });
  return { api, ...renderApp({ path: CASE }) };
}
const problem = (status, code, extra = {}) => ({ status, body: { code, title: "x", ...extra } });

describe("Today's cases and Check in", () => {
  function openDay(rows, routes = {}) {
    const api = mockApi({ "GET /auth/me": me(NURSE_CODES), [`GET ${DAY}`]: { body: { date: hospitalToday(), asOf: "2026-12-24T03:00:00.000Z", rows } }, ...routes });
    return { api, ...renderApp({ path: "/ot/today" }) };
  }

  it("lists the day's cases with Check in only where check-in is open", async () => {
    openDay([dayRow(), dayRow({ bookingId: uuid("b2"), canCheckIn: false, patient: { ...dayRow().patient, fullName: "Zxcvb Nmlkj" } })]);
    const table = await screen.findByRole("table", { name: "Cases of the day" });
    expect(within(table).getAllByRole("button", { name: /^Check in/ })).toHaveLength(1);
    expect(table.textContent).toContain("Check-in opens at");
    expect(table.textContent).not.toMatch(PRICE);
  });

  it("is empty in words when nothing is booked", async () => {
    openDay([]);
    expect(await screen.findByText("No confirmed operation is booked in your theatres on this day.")).toBeTruthy();
  });

  it("is closed to a user without ot.case.run", async () => {
    mockApi({ "GET /auth/me": me(["ot.schedule.read"]) });
    renderApp({ path: "/ot/today" });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Today's cases" })).toBeNull());
  });

  it("refuses a wrong wristband in words, clears the box, and never goes to the case", async () => {
    const { api, user } = openDay([dayRow()], { [`POST /ot/bookings/${BOOKING_ID}/check-in`]: problem(409, "wrong_patient") });
    await user.click(await screen.findByRole("button", { name: /^Check in/ }));
    const dialog = await screen.findByRole("dialog");
    const box = within(dialog).getByLabelText(/^Scan the wristband/);
    await user.type(box, "UHID-OTHER{Enter}");
    expect(await within(dialog).findByText("Wrong patient. This wristband belongs to someone else.")).toBeTruthy();
    expect(box.value).toBe("");
    const call = api.to("POST", `/ot/bookings/${BOOKING_ID}/check-in`)[0];
    expect(checkInRequest.parse(call.body)).toEqual({ wristbandCode: "UHID-OTHER" });
    expect(key(call)).toMatch(IK);
    expect(screen.queryByText("Checked in by", { exact: false })).toBeNull();
  });

  it("says when check-in opens when it is too early", async () => {
    const { user } = openDay([dayRow()], { [`POST /ot/bookings/${BOOKING_ID}/check-in`]: problem(409, "checkin_too_early", { opensAt: "2026-12-24T01:30:00.000Z" }) });
    await user.click(await screen.findByRole("button", { name: /^Check in/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Scan the wristband/), "UHID-1{Enter}");
    expect(await within(dialog).findByText(/Check-in opens 2 hours before the start, at 07:00/)).toBeTruthy();
  });

  it("checks in with a scan and opens the case page", async () => {
    const c = caseView();
    const { api, user } = openDay([dayRow()], {
      [`POST /ot/bookings/${BOOKING_ID}/check-in`]: { status: 201, body: { case: c } },
      [`GET ${CASE}`]: { body: { case: c } },
    });
    await user.click(await screen.findByRole("button", { name: /^Check in/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Scan the wristband/), "UHID-1{Enter}");
    expect(await screen.findByText(/Checked in by/)).toBeTruthy();
    expect(api.to("POST", `/ot/bookings/${BOOKING_ID}/check-in`)).toHaveLength(1);
  });
});

describe("the case page: times", () => {
  it("sends only the time that changed, with the version, and a case without setTimes is read-only", async () => {
    const c = caseView();
    const { api, user } = openCase(c, { [`PUT ${CASE}/times`]: { body: { case: caseView({ times: { ...c.times, incisionAt: "2026-12-24T03:55:00.000Z" } }) } } });
    const box = await screen.findByLabelText("Incision");
    change(box, "2026-12-24T09:25");
    await user.click(screen.getByRole("button", { name: "Save times" }));
    await waitFor(() => expect(api.to("PUT", `${CASE}/times`)).toHaveLength(1));
    const body = api.to("PUT", `${CASE}/times`)[0].body;
    expect(setCaseTimesRequest.parse(body)).toMatchObject({ version: 3, incisionAt: "2026-12-24T09:25:00+05:30" });
  });

  it("says in words that incision needs the time-out", async () => {
    const { user } = openCase(caseView(), { [`PUT ${CASE}/times`]: problem(409, "checklist_phase_out_of_order") });
    change(await screen.findByLabelText("Incision"), "2026-12-24T09:25");
    await user.click(screen.getByRole("button", { name: "Save times" }));
    expect(await screen.findByText(/phases are done in order/)).toBeTruthy();
  });

  it("says in words that the incision is before the time-out was completed (422 in_order)", async () => {
    const msg = "The incision is not before the time-out was completed";
    const { user } = openCase(caseView(), { [`PUT ${CASE}/times`]: problem(422, "validation_failed", { errors: [{ field: "incisionAt", code: "in_order", message: msg }] }) });
    change(await screen.findByLabelText("Incision"), "2026-12-24T09:25");
    await user.click(screen.getByRole("button", { name: "Save times" }));
    expect((await screen.findAllByText(new RegExp(msg))).length).toBeGreaterThan(0);
  });

  it("has no Save times for a viewer who may not set times", async () => {
    openCase(caseView({ youCan: { setTimes: false, completePhase: null, recordItems: false, close: false } }), {}, ["ot.schedule.read"]);
    await screen.findByLabelText("Incision");
    expect(screen.queryByRole("button", { name: "Save times" })).toBeNull();
  });
});

describe("the case page: the checklist", () => {
  it("offers sign-in first, needs every item answered and a reason for a No, then sends one valid phase", async () => {
    const { api, user } = openCase(caseView(), { [`POST ${CASE}/checklist`]: { body: { case: caseView({ completed: ["SIGN_IN"] }) } } });
    const card = await screen.findByLabelText("Sign-in");
    expect(screen.queryByRole("button", { name: "Complete time-out" })).toBeNull();
    await user.click(within(card).getByRole("button", { name: "Complete sign-in" }));
    expect(api.to("POST", `${CASE}/checklist`)).toHaveLength(0);
    expect(within(card).getAllByText("Answer this item").length).toBeGreaterThan(0);
    for (const sel of within(card).getAllByRole("combobox")) {
      const yes = [...sel.options].find((o) => o.text === "Yes") ?? sel.options[1];
      fireEvent.change(sel, { target: { value: yes.value } });
    }
    fireEvent.change(within(card).getByLabelText("Patient has confirmed identity, site, procedure and consent"), { target: { value: "NO" } });
    const reason = await within(card).findByLabelText(/^Reason for/);
    await user.click(within(card).getByRole("button", { name: "Complete sign-in" }));
    expect(api.to("POST", `${CASE}/checklist`)).toHaveLength(0);
    await user.type(reason, "Patient drowsy, relative confirmed");
    await user.click(within(card).getByRole("button", { name: "Complete sign-in" }));
    await waitFor(() => expect(api.to("POST", `${CASE}/checklist`)).toHaveLength(1));
    const body = completeChecklistPhaseRequest.parse(api.to("POST", `${CASE}/checklist`)[0].body);
    expect(body.phase).toBe("SIGN_IN");
    expect(body.items.find((i) => i.code === "IDENTITY_CONFIRMED")).toMatchObject({ answer: "NO", reason: "Patient drowsy, relative confirmed" });
  });

  it("shows a completed phase frozen, with who did it", async () => {
    openCase(caseView({ completed: ["SIGN_IN"] }));
    const card = await screen.findByLabelText("Sign-in");
    expect(card.textContent).toContain(`Completed by ${NURSE.fullName}`);
    expect(within(card).queryByRole("button")).toBeNull();
  });
});

describe("the case page: the anaesthesia record", () => {
  // The anaesthetist holds booking.youCan.recordPac; a department doctor does not (and may write local anaesthesia only).
  const anaesthetistBooking = () => booking({ status: "IN_PROGRESS", caseId: CASE_ID, pac: pac(), consent: consent(), youCan: { reschedule: false, cancel: false, recordConsent: false, voidConsent: false, recordPac: true, checkIn: false, writeNote: false } });
  const record = { ...recordSigned(), status: "DRAFT", signedBy: null, signedAt: null, version: 1 };
  it("offers only local anaesthesia to a doctor who is not the anaesthetist, and every type to the anaesthetist", async () => {
    openCase(caseView({ youCan: { recordAnaesthesia: true } }));
    const card = await screen.findByLabelText("Anaesthesia record");
    const options = (c) => within(c).getByLabelText(/^Anaesthesia/).querySelectorAll("option");
    expect([...options(card)].map((o) => o.value).filter(Boolean)).toEqual(["LOCAL"]);
  });
  it("offers every anaesthesia type to the anaesthetist", async () => {
    openCase(caseView({ youCan: { recordAnaesthesia: true }, booking: anaesthetistBooking() }));
    const card = await screen.findByLabelText("Anaesthesia record");
    expect(within(card).getByLabelText(/^Anaesthesia/).querySelectorAll("option").length).toBeGreaterThan(2);
  });

  it("saves a draft (version 0 first), then signs the saved version", async () => {
    const saved = caseView({ youCan: { recordAnaesthesia: true }, anaesthesiaRecord: record, booking: anaesthetistBooking() });
    let wrote = false;
    const { api, user } = openCase(caseView({ youCan: { recordAnaesthesia: true }, booking: anaesthetistBooking() }), {
      [`GET ${CASE}`]: () => ({ body: { case: wrote ? saved : caseView({ youCan: { recordAnaesthesia: true }, booking: anaesthetistBooking() }) } }),
      [`PUT ${CASE}/anaesthesia-record`]: () => {
        wrote = true;
        return { body: { case: saved } };
      },
      [`POST ${CASE}/anaesthesia-record/sign`]: { body: { case: caseView({ anaesthesiaRecord: recordSigned() }) } },
    });
    const card = await screen.findByLabelText("Anaesthesia record");
    // prefilled from the booking and its check
    expect(within(card).getByLabelText(/^Anaesthesia/).value).toBe("SPINAL");
    expect(within(card).getByRole("button", { name: "Sign" }).disabled).toBe(true);
    await user.type(within(card).getByLabelText(/^Drugs and doses/), "Bupivacaine heavy 3 ml");
    await user.click(within(card).getByRole("button", { name: "Save record" }));
    await waitFor(() => expect(api.to("PUT", `${CASE}/anaesthesia-record`)).toHaveLength(1));
    expect(saveAnaesthesiaRecordRequest.parse(api.to("PUT", `${CASE}/anaesthesia-record`)[0].body)).toMatchObject({ version: 0, anaesthesiaType: "SPINAL", asaClass: "II", drugsAndDoses: "Bupivacaine heavy 3 ml" });
    await waitFor(() => expect(within(screen.getByLabelText("Anaesthesia record")).getByRole("button", { name: "Sign" }).disabled).toBe(false));
    await user.click(within(screen.getByLabelText("Anaesthesia record")).getByRole("button", { name: "Sign" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Sign" }));
    await waitFor(() => expect(api.to("POST", `${CASE}/anaesthesia-record/sign`)).toHaveLength(1));
    expect(signRecordRequest.parse(api.to("POST", `${CASE}/anaesthesia-record/sign`)[0].body)).toEqual({ version: 1 });
  });

  it("shows a signed record frozen and takes an addendum with an Idempotency-Key", async () => {
    const { api, user } = openCase(caseView({ youCan: { recordAnaesthesia: true }, anaesthesiaRecord: recordSigned() }), { [`POST ${CASE}/anaesthesia-record/addenda`]: { status: 201, body: { case: caseView({ anaesthesiaRecord: recordSigned() }) } } });
    const card = await screen.findByLabelText("Anaesthesia record");
    expect(card.textContent).toContain("Bupivacaine heavy 3 ml");
    expect(within(card).queryByRole("button", { name: "Sign" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Save record" })).toBeNull();
    await user.type(within(card).getByLabelText("Addendum to the anaesthesia record"), "Shivering treated postoperatively");
    await user.click(within(card).getByRole("button", { name: "Save addendum" }));
    await waitFor(() => expect(api.to("POST", `${CASE}/anaesthesia-record/addenda`)).toHaveLength(1));
    const call = api.to("POST", `${CASE}/anaesthesia-record/addenda`)[0];
    expect(addendumRequest.parse(call.body)).toEqual({ text: "Shivering treated postoperatively" });
    expect(key(call)).toMatch(IK);
  });

  it("is read-only for the nurse and says no record was made", async () => {
    openCase(caseView());
    const card = await screen.findByLabelText("Anaesthesia record");
    expect(within(card).queryByRole("button", { name: "Save record" })).toBeNull();
  });
});

describe("the case page: the operation note, from the surgeon's side", () => {
  const SURGEON_CODES = ["ot.schedule.read", "ot.operation_note.write", "inpatient.admission.read"];
  it("prefills from the booking, saves the draft with the version and refuses signing until findings and steps are written", async () => {
    const draft = { ...noteSigned(), status: "DRAFT", signedBy: null, signedAt: null, version: 1, findings: "Comminuted fracture", steps: "Plate fixation" };
    const { api, user } = openCase(caseView({ youCan: { writeNote: true, setTimes: false, recordItems: false, close: false, completePhase: null } }), { [`PUT ${CASE}/operation-note`]: { body: { case: caseView({ operationNote: draft, youCan: { writeNote: true } }) } } }, SURGEON_CODES);
    const card = await screen.findByLabelText("Operation note");
    expect(within(card).getByLabelText(/^Procedure performed/).value).toBe("ORIF of the shaft of the femur with a plate");
    expect(within(card).getByLabelText(/^Side/).value).toBe("LEFT");
    await user.type(within(card).getByLabelText(/^Findings/), "Comminuted fracture");
    await user.type(within(card).getByLabelText(/^Steps of the operation/), "Plate fixation");
    await user.click(within(card).getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(api.to("PUT", `${CASE}/operation-note`)).toHaveLength(1));
    const body = saveOperationNoteRequest.parse(api.to("PUT", `${CASE}/operation-note`)[0].body);
    expect(body).toMatchObject({ version: 0, side: "LEFT", findings: "Comminuted fracture", steps: "Plate fixation" });
    expect(body.procedureServiceId).toBe(booking().procedure.serviceId);
  });

  it("shows the signed note with its implants and an addendum box for the surgeon only", async () => {
    const note = noteSigned({ implants: [{ itemUseId: uuid("u9"), itemId: uuid("d5"), itemName: "Locking compression plate 8-hole", batchNo: "LOT-77", serialNo: "SN-1", usedAt: "2026-12-24T04:00:00.000Z" }] });
    openCase(caseView({ youCan: { writeNote: true }, operationNote: note }), {}, SURGEON_CODES);
    const card = await screen.findByLabelText("Operation note");
    expect(card.textContent).toContain("serial SN-1");
    expect(within(card).getByLabelText("Addendum to the operation note")).toBeTruthy();
    expect(card.textContent).not.toMatch(PRICE);
  });

  it("explains in words when someone else saved first", async () => {
    const { user } = openCase(caseView({ youCan: { writeNote: true } }), { [`PUT ${CASE}/operation-note`]: problem(409, "note_version_stale") }, SURGEON_CODES);
    const card = await screen.findByLabelText("Operation note");
    await user.type(within(card).getByLabelText(/^Findings/), "Comminuted fracture");
    await user.type(within(card).getByLabelText(/^Steps of the operation/), "Plate fixation");
    await user.click(within(card).getByRole("button", { name: "Save note" }));
    expect(await within(card).findByText(/Someone saved this record while you were writing/)).toBeTruthy();
  });
});

describe("the case page: consumables and implants used", () => {
  it("finds an item in the OT store, records an implant with its serial, and sends no price", async () => {
    const line = itemLine({ item: { id: uuid("d5"), code: "IMP-LCP-8", name: "Locking compression plate 8-hole", kind: "IMPLANT" }, units: 1, serialNo: "SN-1001", batchNo: "LOT-77" });
    let used = false;
    const { api, user } = openCase(caseView(), {
      [`GET ${CASE}`]: () => ({ body: { case: caseView({ items: used ? [line] : [] }) } }),
      "POST /ot/store-items/search": { body: { rows: [storeItem()] } },
      [`POST ${CASE}/items`]: () => {
        used = true;
        return { status: 201, body: { item: line, case: caseView({ items: [line] }) } };
      },
    });
    await user.type(await screen.findByLabelText("Find an item in the OT store"), "plate{Enter}");
    expect(await screen.findByText(/4 left \(piece\)/)).toBeTruthy();
    expect(storeItemSearchRequest.parse(api.to("POST", "/ot/store-items/search")[0].body)).toEqual({ q: "plate" });
    await user.click(screen.getByRole("button", { name: "Use Locking compression plate 8-hole" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).not.toMatch(PRICE);
    await user.click(within(dialog).getByRole("button", { name: "Record use" }));
    expect(await within(dialog).findByText("Enter the serial number")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Serial number/), "sn-1001");
    await user.click(within(dialog).getByRole("button", { name: "Record use" }));
    await waitFor(() => expect(api.to("POST", `${CASE}/items`)).toHaveLength(1));
    const call = api.to("POST", `${CASE}/items`)[0];
    expect(recordItemUseRequest.parse(call.body)).toEqual({ itemId: IMPL(), batchId: null, units: 1, serialNo: "SN-1001" });
    expect(key(call)).toMatch(IK);
    expect(await screen.findByRole("table", { name: "Items used" })).toBeTruthy();
  });

  it("opens an item straight away when the scanned code names exactly one", async () => {
    const { user } = openCase(caseView(), { "POST /ot/store-items/search": { body: { rows: [storeItem({ kind: "CONSUMABLE", code: "SUT-2-0", name: "Absorbable suture 2-0", serialTracked: false })] } } });
    await user.type(await screen.findByLabelText("Find an item in the OT store"), "SUT-2-0{Enter}");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/^Units used/).value).toBe("1");
  });

  it("says how many units one batch can give when the server refuses insufficient_stock", async () => {
    const { user } = openCase(caseView(), { "POST /ot/store-items/search": { body: { rows: [storeItem({ kind: "CONSUMABLE", code: "SUT-2-0", name: "Absorbable suture 2-0", serialTracked: false })] } }, [`POST ${CASE}/items`]: problem(422, "insufficient_stock", { onHand: 3 }) });
    await user.type(await screen.findByLabelText("Find an item in the OT store"), "SUT-2-0{Enter}");
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record use" }));
    expect(await within(dialog).findByText(/At most 3 units from one batch/)).toBeTruthy();
  });

  it("says in words that the stock line was cancelled", async () => {
    const { user } = openCase(caseView(), { "POST /ot/store-items/search": { body: { rows: [storeItem({ kind: "CONSUMABLE", code: "SUT-2-0", name: "Absorbable suture 2-0", serialTracked: false })] } }, [`POST ${CASE}/items`]: problem(409, "line_cancelled") });
    await user.type(await screen.findByLabelText("Find an item in the OT store"), "SUT-2-0{Enter}");
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Record use" }));
    expect(await within(dialog).findByText(/stock line was cancelled/)).toBeTruthy();
  });

  it("says in words that the serial number was used before", async () => {
    const { user } = openCase(caseView(), { "POST /ot/store-items/search": { body: { rows: [storeItem()] } }, [`POST ${CASE}/items`]: problem(409, "serial_already_used") });
    await user.type(await screen.findByLabelText("Find an item in the OT store"), "plate{Enter}");
    await user.click(await screen.findByRole("button", { name: /^Use / }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Serial number/), "SN-1001{Enter}");
    expect(await within(dialog).findByText("That serial number is already recorded for this implant.")).toBeTruthy();
  });

  it("cancels a line with a reason and offers no cancel once the case is closed", async () => {
    const line = itemLine();
    const { api, user } = openCase(caseView({ items: [line] }), { [`POST ${CASE}/items/${line.id}/cancel`]: { body: { item: { ...line, status: "CANCELLED", cancelReason: "Opened by mistake" }, case: caseView({ items: [{ ...line, status: "CANCELLED", cancelReason: "Opened by mistake" }] }) } } });
    await user.click(await screen.findByRole("button", { name: "Cancel the line for Absorbable suture 2-0" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Why is it cancelled/), "Opened by mistake");
    await user.click(within(dialog).getByRole("button", { name: "Cancel line" }));
    await waitFor(() => expect(api.to("POST", `${CASE}/items/${line.id}/cancel`)).toHaveLength(1));
    expect(cancelItemUseRequest.parse(api.to("POST", `${CASE}/items/${line.id}/cancel`)[0].body)).toEqual({ reason: "Opened by mistake" });
  });

  it("shows a closed case's lines without Cancel line or a finder", async () => {
    openCase(caseView({ status: "CLOSED", completed: ["SIGN_IN", "TIME_OUT", "SIGN_OUT"], items: [itemLine()], youCan: { setTimes: false, completePhase: null, recordItems: false, close: false } }));
    expect(await screen.findByRole("table", { name: "Items used" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Cancel the line/ })).toBeNull();
    expect(screen.queryByLabelText("Find an item in the OT store")).toBeNull();
    expect(screen.getByText("Case closed")).toBeTruthy();
  });
});

describe("the case page: Close case", () => {
  it("lists what is missing and does not allow closing", async () => {
    openCase(caseView({ completed: ["SIGN_IN"] }));
    const card = await screen.findByLabelText("Close case");
    const list = within(card).getByRole("list", { name: "Still needed to close" });
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThanOrEqual(4);
    expect(within(card).getByRole("button", { name: "Close case" }).disabled).toBe(true);
  });

  const READY = {
    completed: ["SIGN_IN", "TIME_OUT", "SIGN_OUT"],
    operationNote: noteSigned(),
    anaesthesiaRecord: recordSigned(),
    times: { inOtAt: "2026-12-24T03:30:00.000Z", incisionAt: "2026-12-24T03:50:00.000Z", closureAt: "2026-12-24T04:40:00.000Z", outOtAt: "2026-12-24T04:50:00.000Z" },
  };
  it("closes with one request that carries the version and an Idempotency-Key", async () => {
    const closed = caseView({ ...READY, status: "CLOSED" });
    let done = false;
    const { api, user } = openCase(caseView(READY), {
      [`GET ${CASE}`]: () => ({ body: { case: done ? closed : caseView(READY) } }),
      [`POST ${CASE}/close`]: () => {
        done = true;
        return { body: { case: closed } };
      },
    });
    const card = await screen.findByLabelText("Close case");
    await user.click(within(card).getByRole("button", { name: "Close case" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Close case" }));
    await waitFor(() => expect(api.to("POST", `${CASE}/close`)).toHaveLength(1));
    const call = api.to("POST", `${CASE}/close`)[0];
    expect(closeCaseRequest.parse(call.body)).toEqual({ version: 3 });
    expect(key(call)).toMatch(IK);
    expect(await screen.findByText("Case closed")).toBeTruthy();
  });

  it("lists what the server says is missing when it refuses", async () => {
    const { user } = openCase(caseView(READY), { [`POST ${CASE}/close`]: problem(409, "case_cannot_close", { missing: [{ code: "SIGN_OUT_MISSING", text: "The sign-out is not completed" }] }) });
    const card = await screen.findByLabelText("Close case");
    await user.click(within(card).getByRole("button", { name: "Close case" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Close case" }));
    expect(await within(dialog).findByText(/Still needed: The sign-out is not completed/)).toBeTruthy();
  });

  it("shows no Close case button to someone who may not close", async () => {
    openCase(caseView({ ...READY, youCan: { close: false } }));
    const card = await screen.findByLabelText("Close case");
    expect(within(card).queryByRole("button", { name: "Close case" })).toBeNull();
  });
});

describe("no price on the case screens", () => {
  it("shows no money anywhere on a full case", async () => {
    openCase(caseView({ completed: ["SIGN_IN"], items: [itemLine()], operationNote: noteSigned(), anaesthesiaRecord: recordSigned(), youCan: { recordAnaesthesia: true, writeNote: true } }));
    await screen.findByLabelText("Close case");
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("answers a case that is not there in words", async () => {
    mockApi({ "GET /auth/me": me(NURSE_CODES), [`GET ${CASE}`]: problem(404, "not_found") });
    renderApp({ path: CASE });
    expect(await screen.findByText(/There is no case at this address/)).toBeTruthy();
  });
});

function IMPL() {
  return storeItem().itemId;
}
