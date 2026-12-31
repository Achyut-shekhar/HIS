// @vitest-environment jsdom
// OT booking, schedule, pre-anaesthetic check and consent (slice 22, Inpatient care 8): Book OT from the chart, the chart's OT
// tab, the booking's page (ticks, Record consent, Void consent, Reschedule, Cancel booking), the OT schedule, and the
// anaesthetist's Pre-anaesthetic checks list and form. The API is faked at fetch(); the requests are parsed by the shared
// schemas, the fakes checked against the shared enums. No price appears on any screen.
import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { cancelBookingRequest, createBookingRequest, createPacRequest, procedureConsentRequest, rescheduleBookingRequest, voidProcedureConsentRequest } from "@his/shared/contracts/ot";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { chart } from "../inpatient/chart/chart-fixtures.js";
import {
  ADMISSION_ID,
  ANAESTHETIST,
  BOOKING_ID,
  END,
  IMPLANT,
  PRICE,
  PROCEDURE,
  START,
  SURGEON,
  THEATRE_1,
  THEATRE_2,
  assertBookingShape,
  booking,
  chartTab,
  consent,
  implantRows,
  options,
  pac,
  scheduleBooking,
  uuid,
} from "./ot-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ok = (schema, body) => schema.parse(body);
const DOCTOR = ["inpatient.chart.read", "inpatient.admission.read", "ot.schedule.read", "ot.booking.write", "ot.operation_note.write"];
const ANAESTHETIST_CODES = ["ot.schedule.read", "ot.pac.record", "inpatient.admission.read"];
const CHART_PATH = `/inpatient/admissions/${ADMISSION_ID}/chart`;
const AT = `/ot/admissions/${ADMISSION_ID}/ot`;
const BOOKING = `/ot/bookings/${BOOKING_ID}`;
const SLOTS = `/ot/free-slots?date=2026-12-24&theatreId=${THEATRE_1.id}&durationMin=60`;
const GAP = { startAt: "2026-12-24T03:30:00.000Z", endAt: "2026-12-24T08:30:00.000Z" }; // 09:00 to 14:00
const change = (el, value) => fireEvent.change(el, { target: { value } });

function openChart(routes = {}, codes = DOCTOR) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${CHART_PATH}`]: { body: { chart: chart({ youCan: { writeRound: false, placeOrders: false, recordObservations: false, review: false, amendableNoteIds: [] } }) } },
    [`GET /inpatient/admissions/${ADMISSION_ID}/observations`]: { body: { observations: [], dueAt: null, overdue: false, needsReview: false } },
    [`GET ${AT}`]: { body: chartTab() },
    "GET /ot/theatres": { body: { theatres: [THEATRE_1, THEATRE_2] } },
    [`GET /ot/admissions/${ADMISSION_ID}/ot-options`]: { body: options() },
    "POST /ot/implant-items/search": { body: implantRows() },
    [`GET ${SLOTS}`]: { body: { date: "2026-12-24", theatreId: THEATRE_1.id, slots: [GAP] } },
    ...routes,
  });
  return { api, ...renderApp({ path: CHART_PATH }) };
}

describe("the chart's OT tab and Book OT", () => {
  it("shows an empty tab with Book OT for a doctor who may book", async () => {
    const { user } = openChart();
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    expect(await screen.findByText("No operation is booked for this admission.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Book OT" })).toBeTruthy();
  });

  it("has no Book OT button without youCan.book", async () => {
    const { user } = openChart({ [`GET ${AT}`]: { body: chartTab({ youCan: { book: false } }) } });
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    await screen.findByText("No operation is booked for this admission.");
    expect(screen.queryByRole("button", { name: "Book OT" })).toBeNull();
  });

  it("lists bookings and cases with the signed note and the implants used", async () => {
    const b = booking({ status: "CLOSED", caseId: uuid("ca"), pac: pac(), consent: consent() });
    assertBookingShape(b);
    const note = { id: uuid("n1"), version: 2, procedure: PROCEDURE, procedureText: "ORIF femur", side: "LEFT", findings: "Fracture of the shaft", steps: "Reduced and plated", specimens: null, estimatedBloodLossMl: 200, complications: null, postOpInstructions: "Non weight bearing", implants: [], status: "SIGNED", savedBy: SURGEON, savedAt: START, signedBy: SURGEON, signedAt: START, addenda: [] };
    const { user } = openChart({
      [`GET ${AT}`]: {
        body: chartTab({
          bookings: [{ booking: b, case: { id: uuid("ca"), status: "CLOSED", inOtAt: START, outOtAt: END, operationNoteSigned: true, operationNote: note, implants: [{ itemUseId: uuid("u1"), itemId: IMPLANT.itemId, itemName: IMPLANT.name, batchNo: "B-77", serialNo: "SN-1001", usedAt: START }] } }],
        }),
      },
    });
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    const tab = await screen.findByLabelText("OT bookings and cases");
    expect(tab.textContent).toContain("Open reduction and internal fixation, femur");
    expect(tab.textContent).toContain("Case closed");
    expect(tab.textContent).toContain("Findings: Fracture of the shaft");
    expect(tab.textContent).toContain("serial SN-1001");
    expect(screen.getByRole("link", { name: "Open the booking" }).getAttribute("href")).toBe(`/ot/bookings/${BOOKING_ID}`);
    expect(tab.textContent).not.toMatch(PRICE);
  });

  it("shows the notes but no links to the booking and case pages to a reader without the OT schedule permission", async () => {
    const b = booking({ status: "CLOSED", caseId: uuid("ca"), pac: pac(), consent: consent() });
    const { user } = openChart({ [`GET ${AT}`]: { body: chartTab({ bookings: [{ booking: b, case: null }] }) } }, ["records.chart.read"]);
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    const tab = await screen.findByLabelText("OT bookings and cases");
    expect(tab.textContent).toContain("Open reduction and internal fixation, femur");
    expect(screen.queryByRole("link", { name: "Open the booking" })).toBeNull();
  });

  it("shows the booking link, read only, to the records officer once the stay has ended", async () => {
    const b = booking({ status: "CLOSED", caseId: uuid("ca"), pac: pac(), consent: consent() });
    const { user } = openChart(
      { [`GET ${AT}`]: { body: chartTab({ bookings: [{ booking: b, case: null }], youCan: { book: false } }) }, [`GET ${CHART_PATH}`]: { body: { chart: chart({ status: "ENDED", youCan: { writeRound: false, placeOrders: false, recordObservations: false, review: false, amendableNoteIds: [] } }) } } },
      ["records.chart.read"],
    );
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    await screen.findByLabelText("OT bookings and cases");
    expect(screen.getByRole("link", { name: "Open the booking" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Book OT" })).toBeNull();
  });

  it("books: free times, one request that passes the shared schema, and no price", async () => {
    const created = booking();
    const { api, user } = openChart({ [`POST /ot/admissions/${ADMISSION_ID}/ot-bookings`]: { status: 201, body: { booking: created } } });
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    await user.click(await screen.findByRole("button", { name: "Book OT" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: /Implant removal/ });
    await user.selectOptions(within(dialog).getByLabelText(/^Procedure/), PROCEDURE.serviceId);
    await user.type(within(dialog).getByLabelText(/^What exactly will be done/), "ORIF of the shaft of the femur");
    await user.selectOptions(within(dialog).getByLabelText(/^Side/), "LEFT");
    await user.selectOptions(within(dialog).getByLabelText(/^Surgeon/), SURGEON.staffId);
    await user.selectOptions(within(dialog).getByLabelText("Anaesthetist (optional)"), ANAESTHETIST.staffId);
    await user.selectOptions(within(dialog).getByLabelText("Planned anaesthesia (optional)"), "SPINAL");
    await user.selectOptions(within(dialog).getByLabelText(/^Theatre/), THEATRE_1.id);
    change(within(dialog).getByLabelText(/^Date/), "2026-12-24");
    await user.click(await within(dialog).findByRole("button", { name: "09:00 to 14:00" }));
    expect(within(dialog).getByLabelText(/^Start time/).value).toBe("09:00");
    await user.type(within(dialog).getByLabelText("Find an implant"), "plate");
    await user.click(within(dialog).getByRole("button", { name: "Search implants" }));
    await waitFor(() => expect(api.to("POST", "/ot/implant-items/search")).toHaveLength(1));
    await user.click(within(dialog).getByRole("button", { name: "Add implant" }));
    await user.selectOptions(within(dialog).getByLabelText("Implant 1"), IMPLANT.itemId);
    expect(dialog.textContent).not.toMatch(PRICE);
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    await waitFor(() => expect(api.to("POST", `/ot/admissions/${ADMISSION_ID}/ot-bookings`)).toHaveLength(1));
    const call = api.to("POST", `/ot/admissions/${ADMISSION_ID}/ot-bookings`)[0];
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(IK);
    expect(ok(createBookingRequest, call.body)).toMatchObject({
      procedureServiceId: PROCEDURE.serviceId,
      side: "LEFT",
      surgeonStaffId: SURGEON.staffId,
      theatreId: THEATRE_1.id,
      startAt: "2026-12-24T09:00:00+05:30",
      durationMin: 60,
      implantsNeeded: [{ itemId: IMPLANT.itemId, quantity: 1 }],
    });
  });

  it("does not send a start time outside the free times", async () => {
    const { api, user } = openChart();
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    await user.click(await screen.findByRole("button", { name: "Book OT" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: /Implant removal/ });
    await user.selectOptions(within(dialog).getByLabelText(/^Procedure/), PROCEDURE.serviceId);
    await user.type(within(dialog).getByLabelText(/^What exactly will be done/), "ORIF of the shaft of the femur");
    await user.selectOptions(within(dialog).getByLabelText(/^Side/), "LEFT");
    await user.selectOptions(within(dialog).getByLabelText(/^Surgeon/), SURGEON.staffId);
    await user.selectOptions(within(dialog).getByLabelText(/^Theatre/), THEATRE_1.id);
    change(within(dialog).getByLabelText(/^Date/), "2026-12-24");
    await within(dialog).findByRole("button", { name: "09:00 to 14:00" });
    change(within(dialog).getByLabelText(/^Start time/), "13:30");
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    expect(await within(dialog).findByText(/does not fit inside one of the free times/)).toBeTruthy();
    expect(api.to("POST", `/ot/admissions/${ADMISSION_ID}/ot-bookings`)).toHaveLength(0);
  });

  it("asks for what is missing and sends nothing", async () => {
    const { api, user } = openChart();
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    await user.click(await screen.findByRole("button", { name: "Book OT" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: /Implant removal/ });
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    expect((await within(dialog).findAllByText("Choose the procedure")).length).toBeGreaterThan(1);
    expect(api.to("POST", `/ot/admissions/${ADMISSION_ID}/ot-bookings`)).toHaveLength(0);
  });

  it("says the slot was taken when the server answers 409 theatre_slot_taken", async () => {
    const { user } = openChart({ [`POST /ot/admissions/${ADMISSION_ID}/ot-bookings`]: { status: 409, body: { code: "theatre_slot_taken", title: "x" } } });
    await user.click(await screen.findByRole("tab", { name: "OT" }));
    await user.click(await screen.findByRole("button", { name: "Book OT" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: /Implant removal/ });
    await user.selectOptions(within(dialog).getByLabelText(/^Procedure/), PROCEDURE.serviceId);
    await user.type(within(dialog).getByLabelText(/^What exactly will be done/), "ORIF of the shaft of the femur");
    await user.selectOptions(within(dialog).getByLabelText(/^Side/), "LEFT");
    await user.selectOptions(within(dialog).getByLabelText(/^Surgeon/), SURGEON.staffId);
    await user.selectOptions(within(dialog).getByLabelText(/^Theatre/), THEATRE_1.id);
    change(within(dialog).getByLabelText(/^Date/), "2026-12-24");
    await user.click(await within(dialog).findByRole("button", { name: "09:00 to 14:00" }));
    await user.click(within(dialog).getByRole("button", { name: "Book" }));
    expect(await within(dialog).findByText(/That theatre is already booked at that time/)).toBeTruthy();
  });
});

function openBooking(b, { codes = DOCTOR, routes = {} } = {}) {
  assertBookingShape(b);
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET ${BOOKING}`]: { body: { booking: b } },
    "GET /ot/theatres": { body: { theatres: [THEATRE_1, THEATRE_2] } },
    [`GET ${SLOTS}`]: { body: { date: "2026-12-24", theatreId: THEATRE_1.id, slots: [GAP] } },
    ...routes,
  });
  return { api, ...renderApp({ path: BOOKING }) };
}

describe("a booking's page", () => {
  it("shows the booking, its status and what is still needed to confirm it", async () => {
    openBooking(booking());
    const card = await screen.findByLabelText("Booking");
    expect(card.textContent).toContain("Booked, waiting for the pre-anaesthetic check and consent");
    expect(card.textContent).toContain("Dr Zqone Kxw");
    expect(card.textContent).toContain("Locking compression plate 8-hole x 1");
    const conf = screen.getByLabelText("Confirmation");
    expect(within(conf).getByLabelText("Waiting for")).toBeTruthy();
    expect(conf.textContent).toContain("Pre-anaesthetic check: waiting");
    expect(conf.textContent).toContain("Procedure consent: waiting");
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("a confirmed booking shows both ticks and nothing missing", async () => {
    openBooking(booking({ status: "CONFIRMED", pac: pac(), consent: consent() }));
    const conf = await screen.findByLabelText("Confirmation");
    expect(conf.textContent).toContain("Pre-anaesthetic check: fit");
    expect(conf.textContent).toContain("Procedure consent: recorded");
    expect(within(conf).queryByLabelText("Waiting for")).toBeNull();
    expect(within(conf).getByLabelText("Latest pre-anaesthetic check").textContent).toContain("Nil by mouth from 22:00");
  });

  it("records the consent from the paper form: one request that passes the shared schema", async () => {
    const after = booking({ consent: consent() });
    const { api, user } = openBooking(booking(), { routes: { [`GET ${BOOKING}`]: [{ body: { booking: booking() } }, { body: { booking: after } }], [`POST ${BOOKING}/consents`]: { status: 201, body: { consent: consent(), booking: after } } } });
    const panel = await screen.findByLabelText("Record procedure consent");
    await user.type(within(panel).getByLabelText("Form number (from the paper form)"), "OTC-0007");
    await user.click(within(panel).getByRole("button", { name: "Record consent" }));
    await waitFor(() => expect(api.to("POST", `${BOOKING}/consents`)).toHaveLength(1));
    const call = api.to("POST", `${BOOKING}/consents`)[0];
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(IK);
    expect(ok(procedureConsentRequest, call.body)).toMatchObject({ formNo: "OTC-0007", signer: { kind: "PATIENT" }, language: "ENGLISH", anaesthesiaIncluded: true });
    expect(await screen.findByText(/Procedure consent: recorded/)).toBeTruthy();
  });

  it("a relative signing needs their name, relationship and phone", async () => {
    const { api, user } = openBooking(booking());
    const panel = await screen.findByLabelText("Record procedure consent");
    await user.type(within(panel).getByLabelText("Form number (from the paper form)"), "OTC-0008");
    await user.click(within(panel).getByRole("radio", { name: "A relative" }));
    await user.click(within(panel).getByRole("button", { name: "Record consent" }));
    expect((await within(panel).findAllByText(/./)).length).toBeGreaterThan(0);
    expect(api.to("POST", `${BOOKING}/consents`)).toHaveLength(0);
  });

  it("voids a recorded consent with a reason", async () => {
    const live = booking({ status: "CONFIRMED", pac: pac(), consent: consent() });
    const { api, user } = openBooking(live, { routes: { [`POST ${BOOKING}/consents/${consent().id}/void`]: { body: { consent: consent({ voidedAt: START }), booking: booking({ pac: pac() }) } } } });
    await user.click(await screen.findByRole("button", { name: "Void consent" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it voided/), "Wrong form attached");
    await user.click(within(dialog).getByRole("button", { name: "Void consent" }));
    await waitFor(() => expect(api.to("POST", `${BOOKING}/consents/${consent().id}/void`)).toHaveLength(1));
    expect(ok(voidProcedureConsentRequest, api.to("POST", `${BOOKING}/consents/${consent().id}/void`)[0].body)).toEqual({ reason: "Wrong form attached" });
  });

  it("cancels with a reason and the booking's version", async () => {
    const cancelled = booking({ status: "CANCELLED", cancelReason: "Patient unwell", cancelledBy: SURGEON, cancelledAt: START, youCan: { reschedule: false, cancel: false, recordConsent: false, voidConsent: false, recordPac: false, checkIn: false, writeNote: false } });
    const { api, user } = openBooking(booking(), { routes: { [`GET ${BOOKING}`]: [{ body: { booking: booking() } }, { body: { booking: cancelled } }], [`POST ${BOOKING}/cancel`]: { body: { booking: cancelled } } } });
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Patient unwell");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(api.to("POST", `${BOOKING}/cancel`)).toHaveLength(1));
    expect(ok(cancelBookingRequest, api.to("POST", `${BOOKING}/cancel`)[0].body)).toEqual({ version: 2, reason: "Patient unwell" });
    expect(await screen.findByText(/Cancelled by Dr Zqone Kxw/)).toBeTruthy();
  });

  it("reads the booking again after a stale-version 409 conflict", async () => {
    const { api, user } = openBooking(booking(), { routes: { [`POST ${BOOKING}/cancel`]: { status: 409, body: { code: "conflict", title: "x" } } } });
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "Patient unwell");
    const before = api.to("GET", BOOKING).length;
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(api.to("GET", BOOKING).length).toBeGreaterThan(before));
  });

  it("reschedules to a free time with a reason", async () => {
    const { api, user } = openBooking(booking(), { routes: { [`POST ${BOOKING}/reschedule`]: { body: { booking: booking() } } } });
    await user.click(await screen.findByRole("button", { name: "Reschedule" }));
    const dialog = await screen.findByRole("dialog");
    change(within(dialog).getByLabelText(/^Start time/), "10:30");
    await within(dialog).findByRole("button", { name: "09:00 to 14:00" });
    await user.type(within(dialog).getByLabelText(/Why is it rescheduled/), "Surgeon in clinic");
    await user.click(within(dialog).getByRole("button", { name: "Reschedule" }));
    await waitFor(() => expect(api.to("POST", `${BOOKING}/reschedule`)).toHaveLength(1));
    expect(ok(rescheduleBookingRequest, api.to("POST", `${BOOKING}/reschedule`)[0].body)).toMatchObject({ version: 2, theatreId: THEATRE_1.id, startAt: "2026-12-24T10:30:00+05:30", durationMin: 60, reason: "Surgeon in clinic" });
  });

  it("shows only the actions the booking's youCan allows", async () => {
    const none = { reschedule: false, cancel: false, recordConsent: false, voidConsent: false, recordPac: false, checkIn: false, writeNote: false };
    openBooking(booking({ status: "CONFIRMED", pac: pac(), consent: consent(), youCan: none }));
    await screen.findByLabelText("Booking");
    for (const name of ["Reschedule", "Cancel booking", "Void consent", "Record consent", "Record pre-anaesthetic check"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("an unknown booking says so", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR), [`GET ${BOOKING}`]: { status: 404, body: { code: "not_found", title: "x" } } });
    renderApp({ path: BOOKING });
    expect(await screen.findByText(/There is no booking at this address/)).toBeTruthy();
  });
});

describe("the OT schedule", () => {
  const schedule = (over = {}) => ({ date: "2026-12-24", asOf: START, theatres: [{ ...THEATRE_1, bookings: [scheduleBooking(), scheduleBooking({ id: uuid("b1"), status: "BOOKED", pacTick: false, consentTick: false, patient: { ...scheduleBooking().patient, fullName: "Mnbvcx Lkjhgf" } })] }, { ...THEATRE_2, bookings: [] }], ...over });

  it("shows a table per theatre with the ticks, and links to the booking", async () => {
    const api = mockApi({ "GET /auth/me": me(["ot.schedule.read"]), [`GET /ot/schedule?date=2026-12-24`]: { body: schedule() } });
    renderApp({ path: "/ot/schedule" });
    const input = await screen.findByLabelText("Date");
    change(input, "2026-12-24");
    const t1 = await screen.findByLabelText("Theatre Operation theatre 1");
    expect(within(t1).getAllByRole("row")).toHaveLength(3);
    expect(t1.textContent).toContain("Confirmed");
    expect(within(t1).getByLabelText("Pre-anaesthetic check: waiting")).toBeTruthy();
    expect(screen.getByLabelText("Theatre Operation theatre 2").textContent).toContain("Nothing is booked in this theatre on this day.");
    expect(screen.getByRole("link", { name: `Open the booking of ${scheduleBooking().patient.fullName}` }).getAttribute("href")).toBe(`/ot/bookings/${BOOKING_ID}`);
    expect(api.to("GET", "/ot/schedule?date=2026-12-24").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(PRICE);
  });

  it("Next day reads the next date", async () => {
    const api = mockApi({
      "GET /auth/me": me(["ot.schedule.read"]),
      "GET /ot/schedule?date=2026-12-24": { body: schedule() },
      "GET /ot/schedule?date=2026-12-25": { body: schedule({ date: "2026-12-25", theatres: [{ ...THEATRE_1, bookings: [] }] }) },
    });
    const { user } = renderApp({ path: "/ot/schedule" });
    change(await screen.findByLabelText("Date"), "2026-12-24");
    await screen.findByLabelText("Theatre Operation theatre 1");
    await user.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => expect(api.to("GET", "/ot/schedule?date=2026-12-25")).toHaveLength(1));
  });

  it("without any OT permission the page is not opened", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.chart.read"]) });
    renderApp({ path: "/ot/schedule" });
    expect(await screen.findByText(/not allowed|do not have|cannot open/i)).toBeTruthy();
  });
});

describe("Pre-anaesthetic checks (the anaesthetist)", () => {
  const row = (over = {}) => ({ bookingId: BOOKING_ID, startAt: START, durationMin: 60, theatre: THEATRE_1, patient: scheduleBooking().patient, ipNo: "IP-2627-000001", wardName: "Orthopaedic ward", procedureText: "ORIF of the femur", side: "LEFT", surgeon: SURGEON, plannedAnaesthesia: "SPINAL", latestFitness: null, why: "NO_CHECK", ...over });

  it("lists the bookings needing a check with why, and opens the form", async () => {
    mockApi({
      "GET /auth/me": me(ANAESTHETIST_CODES),
      "GET /ot/pac-queue": { body: { asOf: START, rows: [row(), row({ bookingId: uuid("b2"), why: "TOO_OLD", latestFitness: "FIT" })] } },
    });
    renderApp({ path: "/ot/pre-anaesthetic" });
    const table = await screen.findByRole("table", { name: "Bookings waiting for a check" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(table.textContent).toContain("No check yet");
    expect(table.textContent).toContain("Check is too old for the operation date");
    expect(screen.getAllByRole("link", { name: /Record check for/ })[0].getAttribute("href")).toBe(`/ot/pre-anaesthetic/${BOOKING_ID}`);
    expect(table.textContent).not.toMatch(PRICE);
  });

  it("says when nothing is waiting", async () => {
    mockApi({ "GET /auth/me": me(ANAESTHETIST_CODES), "GET /ot/pac-queue": { body: { asOf: START, rows: [] } } });
    renderApp({ path: "/ot/pre-anaesthetic" });
    expect(await screen.findByText("No booking is waiting for a pre-anaesthetic check.")).toBeTruthy();
  });

  it("a doctor cannot open the list (a hospital-wide ot.pac.record grant only)", async () => {
    mockApi({ "GET /auth/me": me(DOCTOR) });
    renderApp({ path: "/ot/pre-anaesthetic" });
    expect(await screen.findByText(/not allowed|do not have|cannot open/i)).toBeTruthy();
  });

  const youCan = { reschedule: false, cancel: false, recordConsent: false, voidConsent: false, recordPac: true, checkIn: false, writeNote: false };
  function openForm(routes = {}) {
    const b = booking({ consent: consent(), youCan });
    const api = mockApi({ "GET /auth/me": me(ANAESTHETIST_CODES), [`GET ${BOOKING}`]: { body: { booking: b } }, ...routes });
    return { api, ...renderApp({ path: `/ot/pre-anaesthetic/${BOOKING_ID}` }) };
  }
  async function fillFit(user) {
    const form = await screen.findByLabelText("Pre-anaesthetic check");
    await user.selectOptions(within(form).getByLabelText(/ASA class/), "II");
    await user.selectOptions(within(form).getByLabelText(/Mallampati class/), "2");
    await user.type(within(form).getByLabelText(/Relevant history and findings/), "Hypertension, on treatment");
    return form;
  }

  it("saves a fit check: the planned anaesthesia is filled in, the request passes the shared schema, the booking is confirmed", async () => {
    const confirmed = booking({ status: "CONFIRMED", pac: pac(), consent: consent(), youCan });
    const { api, user } = openForm({ [`POST ${BOOKING}/pac`]: { status: 201, body: { pac: pac(), booking: confirmed } } });
    const form = await fillFit(user);
    expect(within(form).getByLabelText(/Planned anaesthesia/).value).toBe("SPINAL");
    await user.selectOptions(within(form).getByLabelText(/^Fitness/), "FIT");
    await user.click(within(form).getByRole("button", { name: "Save check" }));
    await waitFor(() => expect(api.to("POST", `${BOOKING}/pac`)).toHaveLength(1));
    const call = api.to("POST", `${BOOKING}/pac`)[0];
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(IK);
    expect(ok(createPacRequest, call.body)).toMatchObject({ asaClass: "II", mallampati: 2, fitness: "FIT", plannedAnaesthesia: "SPINAL", emergency: false, conditions: null });
    expect(await screen.findByText("The booking is now confirmed.")).toBeTruthy();
  });

  it("Fit with conditions needs the conditions before anything is sent", async () => {
    const { api, user } = openForm();
    const form = await fillFit(user);
    await user.selectOptions(within(form).getByLabelText(/^Fitness/), "FIT_WITH_CONDITIONS");
    await user.click(within(form).getByRole("button", { name: "Save check" }));
    expect(await within(form).findByText("Write the conditions")).toBeTruthy();
    expect(api.to("POST", `${BOOKING}/pac`)).toHaveLength(0);
  });

  it("a Not fit check leaves the booking Booked and says what is still needed", async () => {
    const still = booking({ pac: pac({ fitness: "NOT_FIT" }), consent: consent(), youCan });
    const { user } = openForm({ [`POST ${BOOKING}/pac`]: { status: 201, body: { pac: pac({ fitness: "NOT_FIT" }), booking: still } } });
    const form = await fillFit(user);
    await user.selectOptions(within(form).getByLabelText(/^Fitness/), "NOT_FIT");
    await user.click(within(form).getByRole("button", { name: "Save check" }));
    expect(await screen.findByText(/Still needed:/)).toBeTruthy();
  });
});
