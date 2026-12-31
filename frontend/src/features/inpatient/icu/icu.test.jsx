// @vitest-environment jsdom
// The chart's ICU and Devices tabs (slice 23, ICU2 to ICU7): the 24-hour flowsheet with MAP and the GCS total as computed, the hourly
// entry form, the overdue line, Show the 24 hours before, Entered in error; the devices in place with day N, Record a device, Remove.
// The API is faked at fetch() and answers ONLY the paths of the header of shared/src/contracts/icu.js (a call to any other path fails
// the test); the requests the screens send are checked against the shared schemas.
import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { deviceInsertRequest, deviceRemoveRequest, enteredInErrorRequest, icuEntryRequest } from "@his/shared/contracts/icu";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { chart, ME_DOCTOR } from "../chart/chart-fixtures.js";
import { AT, CONTRACT_PATHS, DEVICES, ICU, ICU_NURSE_CODES, VIEWER_CODES, WINDOW, ADMISSION_ID, device, devicesAnswer, entry, flowsheet, uuid } from "./icu-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NURSE_CAN = { writeRound: false, placeOrders: false, recordObservations: true, review: false, amendableNoteIds: [] };
const STAFF_ID = uuid("a9");

let current = null;
afterEach(() => {
  // A call to a path that is not in the contract header is a bug in the screen, whatever the fake answered.
  const stray = (current?.calls ?? []).map((c) => c.path).filter((p) => !p.startsWith("/auth/") && !CONTRACT_PATHS.some((re) => re.test(p)));
  current = null;
  expect(stray).toEqual([]);
});

function open({ codes = ICU_NURSE_CODES, routes = {}, sheet = flowsheet(), devices = devicesAnswer([device()]) } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes, { staffId: STAFF_ID }),
    [`GET ${AT}/chart`]: { body: { chart: chart({ youCan: NURSE_CAN, needsReview: false }) } },
    [`GET ${ICU}`]: { body: sheet },
    [`GET ${DEVICES}`]: { body: devices },
    ...routes,
  });
  current = api;
  return { api, ...renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/chart` }) };
}

const openTab = async (user, name) => user.click(await screen.findByRole("tab", { name }));

describe("the ICU tab", () => {
  it("shows for a patient in an ICU bed and opens first for the ICU nurse, with MAP, the GCS total, ventilation and the infusions", async () => {
    open({ sheet: flowsheet({ entries: [entry({ fluids: [{ id: uuid("f1"), direction: "IN", route: "IV", volumeMl: 500, status: "ACTIVE" }, { id: uuid("f2"), direction: "OUT", route: "URINE", volumeMl: 200, status: "ACTIVE" }] })] }) });
    const table = await screen.findByRole("table", { name: "ICU flowsheet" });
    expect(screen.getByRole("tab", { name: "ICU", selected: true })).toBeTruthy();
    expect(within(table).getByText("MAP 73")).toBeTruthy(); // (100 + 2 * 60) / 3 = 73.3
    expect(within(table).getByText("GCS 9T")).toBeTruthy();
    expect(within(table).getByText("CVP 8")).toBeTruthy();
    expect(within(table).getByText(/Volume control \(VC\), FiO2 40%, PEEP 5, rate 14, tidal 450 mL, peak 24/)).toBeTruthy();
    expect(within(table).getByText("Noradrenaline 6 mL/h")).toBeTruthy();
    expect(within(table).getByText("L 3 mm brisk, R 3 mm brisk")).toBeTruthy();
    expect(screen.getByText("In 500 mL · Out 200 mL · Balance +300 mL")).toBeTruthy();
    expect(screen.getByText(/Next hourly entry due at 10:30/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add hourly entry" })).toBeTruthy();
  });

  it("is not a tab when the patient is not in an ICU bed and has no ICU entries", async () => {
    open({ sheet: flowsheet({ inIcuBed: false, hasEntries: false, unit: null, entries: [], hourly: { dueAt: null, overdue: false, overdueSince: null, lastEntryAt: null } }) });
    await screen.findByRole("tab", { name: "Devices" });
    expect(screen.queryByRole("tab", { name: "ICU" })).toBeNull();
  });

  it("after a transfer out it keeps the entries but offers no new one, and says why", async () => {
    const { user } = open({ sheet: flowsheet({ inIcuBed: false, hasEntries: true }) });
    await openTab(user, "ICU");
    expect(await screen.findByText(/not in an ICU bed now/)).toBeTruthy();
    expect(screen.getByRole("table", { name: "ICU flowsheet" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add hourly entry" })).toBeNull();
  });

  it("says Hourly chart overdue since the due time", async () => {
    open({ sheet: flowsheet({ hourly: { dueAt: "2026-12-19T03:00:00.000Z", overdue: true, overdueSince: "2026-12-19T03:00:00.000Z", lastEntryAt: "2026-12-19T02:00:00.000Z" } }) });
    expect(await screen.findByText("Hourly chart overdue since 08:30")).toBeTruthy();
  });

  it("offers no writing to someone without the permission or without the server's flag", async () => {
    const { user } = open({ codes: VIEWER_CODES, sheet: flowsheet({ youCan: { record: false } }) });
    await openTab(user, "ICU");
    await screen.findByRole("table", { name: "ICU flowsheet" });
    expect(screen.queryByRole("button", { name: "Add hourly entry" })).toBeNull();
    expect(screen.queryByRole("button", { name: /entered in error/ })).toBeNull();
  });

  it("records an hourly entry: MAP and the GCS total are worked out live, never sent; sent once with an Idempotency-Key", async () => {
    const { user, api } = open({ routes: { [`POST ${AT}/icu-entries`]: { status: 201, body: { entry: entry() } } } });
    await user.click(await screen.findByRole("button", { name: "Add hourly entry" }));
    const form = await screen.findByLabelText("Add hourly entry");
    expect(within(form).getByLabelText("Mean arterial pressure").textContent).toContain("not worked out yet");
    await user.type(within(form).getByLabelText(/Systolic/), "100");
    await user.type(within(form).getByLabelText(/Diastolic/), "60");
    expect(within(form).getByLabelText("Mean arterial pressure").textContent).toContain("73 mmHg");
    await user.type(within(form).getByLabelText(/Pulse/), "88");
    await user.type(within(form).getByLabelText(/Central venous/), "8");
    await user.type(within(form).getByLabelText(/Eye opening/), "3");
    await user.selectOptions(within(form).getByLabelText(/Verbal response/), "T");
    await user.type(within(form).getByLabelText(/Motor response/), "5");
    expect(within(form).getByLabelText("Glasgow coma score total").textContent).toContain("9T");
    await user.type(within(form).getByLabelText(/RASS/), "-2");
    await user.selectOptions(within(form).getByLabelText("Ventilation mode"), "VC");
    await user.type(within(form).getByLabelText(/FiO2/), "40");
    await user.type(within(form).getByLabelText(/PEEP/), "5");
    await user.click(within(form).getByRole("button", { name: "Add infusion" }));
    await user.type(within(form).getByLabelText("Infusion 1"), "Noradrenaline 6 mL/h");
    await user.click(within(form).getByRole("button", { name: "Add intake or output line" }));
    await user.type(within(form).getByLabelText(/Volume \(mL\)/), "500");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    await waitFor(() => expect(api.to("POST", `${AT}/icu-entries`)).toHaveLength(1));
    const call = api.to("POST", `${AT}/icu-entries`)[0];
    const body = icuEntryRequest.parse(call.body);
    expect(body).toMatchObject({ systolicBp: 100, diastolicBp: 60, pulse: 88, cvpCmH2o: 8, gcsEye: 3, gcsVerbal: "T", gcsMotor: 5, rass: -2, ventMode: "VC", fio2: 40, peep: 5, infusions: ["Noradrenaline 6 mL/h"] });
    expect(body.fluids).toEqual([{ direction: "IN", route: "ORAL", volumeMl: 500, note: null }]);
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    for (const computed of ["meanArterialPressure", "map", "gcs", "gcsTotal", "score", "price", "priceInPaise"]) expect(Object.keys(call.body)).not.toContain(computed);
  });

  it("refuses an empty form, settings without a mode, and a partial GCS, without sending", async () => {
    const { user, api } = open();
    await user.click(await screen.findByRole("button", { name: "Add hourly entry" }));
    const form = await screen.findByLabelText("Add hourly entry");
    expect(within(form).getByText(/needs a ventilator recorded as in place on the Devices tab/)).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText("Record at least one measure")).toBeTruthy();
    await user.type(within(form).getByLabelText(/PEEP/), "5");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText("Choose the ventilation mode before its settings")).toBeTruthy();
    await user.type(within(form).getByLabelText(/Eye opening/), "3");
    await user.selectOptions(within(form).getByLabelText("Ventilation mode"), "NONE");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText("Record all three of eye, verbal and motor, or none")).toBeTruthy();
    expect(api.to("POST", `${AT}/icu-entries`)).toHaveLength(0);
  });

  it("says why a mode was refused when no ventilator is in place", async () => {
    const { user } = open({ routes: { [`POST ${AT}/icu-entries`]: { status: 409, body: { code: "no_ventilator_episode", title: "x" } } } });
    await user.click(await screen.findByRole("button", { name: "Add hourly entry" }));
    const form = await screen.findByLabelText("Add hourly entry");
    await user.selectOptions(within(form).getByLabelText("Ventilation mode"), "VC");
    await user.type(within(form).getByLabelText(/FiO2/), "40");
    await user.click(within(form).getByRole("button", { name: "Save entry" }));
    expect(await within(form).findByText(/needs a ventilator recorded as in place\. Record it on the Devices tab first/)).toBeTruthy();
  });

  it("Show the 24 hours before reads the window ending at the previous start, and shows it above", async () => {
    const earlierFrom = "2026-12-17T05:00:00.000Z";
    const earlier = flowsheet({ from: earlierFrom, to: WINDOW.from, entries: [entry({ id: uuid("e0"), observedAt: "2026-12-18T04:00:00.000Z", note: "Earlier entry note" })], hasEarlier: false, hourly: { dueAt: null, overdue: false, overdueSince: null, lastEntryAt: null } });
    const { user, api } = open({
      sheet: flowsheet({ hasEarlier: true }),
      routes: { [`GET ${ICU}?to=${encodeURIComponent(WINDOW.from)}`]: { body: earlier } },
    });
    await user.click(await screen.findByRole("button", { name: "Show the 24 hours before" }));
    expect(await screen.findByText("Earlier entry note")).toBeTruthy();
    expect(api.to("GET", `${ICU}?to=${encodeURIComponent(WINDOW.from)}`)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Show the 24 hours before" })).toBeNull();
  });

  it("the window before keeps ending at the live window's CURRENT start as that moves on (F1): no hours are lost between them", async () => {
    const MIN = 60_000;
    const F0 = WINDOW.from;
    const F1 = new Date(Date.parse(F0) + MIN).toISOString();
    let moved = false;
    const live = () => {
      return { body: !moved ? flowsheet({ hasEarlier: true }) : flowsheet({ hasEarlier: true, from: F1, to: new Date(Date.parse(WINDOW.to) + MIN).toISOString() }) };
    };
    const earlierAt = (to) => ({ body: flowsheet({ from: new Date(Date.parse(to) - 24 * 3_600_000).toISOString(), to, entries: [], hasEarlier: false }) });
    const { user, api, queryClient } = open({
      routes: {
        [`GET ${ICU}`]: live,
        [`GET ${ICU}?to=${encodeURIComponent(F0)}`]: earlierAt(F0),
        [`GET ${ICU}?to=${encodeURIComponent(F1)}`]: earlierAt(F1),
      },
    });
    await user.click(await screen.findByRole("button", { name: "Show the 24 hours before" }));
    await waitFor(() => expect(api.to("GET", `${ICU}?to=${encodeURIComponent(F0)}`)).toHaveLength(1));
    moved = true;
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ["inpatient", "icu"], predicate: (q) => q.queryKey.includes("now") && q.queryKey.includes("flowsheet") }); // the live window's next poll
    });
    await waitFor(() => expect(api.to("GET", `${ICU}?to=${encodeURIComponent(F1)}`).length).toBeGreaterThan(0));
  });

  it("does not offer Show the 24 hours before past the 14 days the server allows (F2), and says so", async () => {
    const old = new Date(Date.now() - 15 * 24 * 3_600_000).toISOString();
    open({ sheet: flowsheet({ from: old, to: new Date(Date.parse(old) + 24 * 3_600_000).toISOString(), hasEarlier: true }) });
    expect(await screen.findByText(/Earlier entries are not shown here/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show the 24 hours before" })).toBeNull();
  });

  it("opens on Observations for a nurse out of the ICU, without flipping to ICU later (F6)", async () => {
    const { user } = open({ sheet: flowsheet({ inIcuBed: false, hasEntries: true }) });
    await screen.findByRole("tab", { name: "Observations", selected: true });
    expect(screen.getByRole("tab", { name: "ICU" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "ICU", selected: true })).toBeNull();
    expect(user).toBeTruthy();
  });

  it("marks an entry as entered in error with a reason, struck through afterwards", async () => {
    const { user, api } = open({ routes: { [`POST /inpatient/icu-entries/${uuid("e1")}/entered-in-error`]: { body: { entry: entry({ status: "ENTERED_IN_ERROR", version: 1 }) } } } });
    await user.click(await screen.findByRole("button", { name: /Mark the hourly entry of .* as entered in error/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark as entered in error" }));
    expect(await within(dialog).findByText("Say why it was entered in error (at least 3 characters)")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why was it entered in error/), "Wrong patient");
    await user.click(within(dialog).getByRole("button", { name: "Mark as entered in error" }));
    const path = `/inpatient/icu-entries/${uuid("e1")}/entered-in-error`;
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(1));
    expect(enteredInErrorRequest.parse(api.to("POST", path)[0].body)).toEqual({ version: 0, reason: "Wrong patient" });
  });

  it("shows an entry in error struck through with its reason and no button", async () => {
    open({ sheet: flowsheet({ entries: [entry({ status: "ENTERED_IN_ERROR", enteredInError: { at: "2026-12-19T04:30:00.000Z", by: ME_DOCTOR, reason: "Wrong patient" } })] }) });
    const table = await screen.findByRole("table", { name: "ICU flowsheet" });
    expect(within(table).getByText("Entered in error")).toBeTruthy();
    expect(within(table).getByText(/Wrong patient/)).toBeTruthy();
    expect(within(table).queryByRole("button")).toBeNull();
  });
});

describe("the Devices tab", () => {
  const removed = device({ id: uuid("d2"), kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT", status: "REMOVED", removedAt: "2026-12-18T05:00:00.000Z", removalReason: "NO_LONGER_NEEDED", removedBy: NURSE_PERSON(), dayNow: null, youCan: { remove: false, enteredInError: true } });
  function NURSE_PERSON() {
    return { staffId: uuid("a3"), fullName: "Nurse Rtyu Bnm" };
  }

  it("lists devices in place with the day number, then the removed ones", async () => {
    const { user } = open({ devices: devicesAnswer([device(), removed]) });
    await openTab(user, "Devices");
    const inPlace = await screen.findByRole("table", { name: "Devices in place" });
    expect(within(inPlace).getByText("Ventilator (endotracheal tube)")).toBeTruthy();
    expect(within(inPlace).getByText("Day 3")).toBeTruthy();
    const gone = screen.getByRole("table", { name: "Removed devices" });
    expect(within(gone).getByText("Central line (right internal jugular)")).toBeTruthy();
    expect(within(gone).getByText(/No longer needed/)).toBeTruthy();
    expect(within(gone).queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("offers the people the devices answer lists, besides Me and the consultant (F3)", async () => {
    const DOC = { staffId: uuid("b7"), fullName: "Dr Qxz Vlp" };
    open({ devices: devicesAnswer([], { inserters: [DOC, { staffId: STAFF_ID, fullName: "Me again" }] }) });
    const user = (await import("@testing-library/user-event")).default.setup();
    await user.click(await screen.findByRole("tab", { name: "Devices" }));
    await user.click(await screen.findByRole("button", { name: "Record a device" }));
    const form = await screen.findByLabelText("Record a device");
    const options = within(form).getByLabelText("Put in by").querySelectorAll("option");
    expect([...options].map((o) => o.textContent)).toContain("Dr Qxz Vlp");
    expect([...options].filter((o) => o.value === STAFF_ID)).toHaveLength(1);
  });

  it("records a central line: the side is needed, the body is valid and sent once with an Idempotency-Key", async () => {
    const { user, api } = open({ devices: devicesAnswer([]), routes: { [`POST ${DEVICES}`]: { status: 201, body: { device: device() } } } });
    await openTab(user, "Devices");
    await user.click(await screen.findByRole("button", { name: "Record a device" }));
    const form = await screen.findByLabelText("Record a device");
    await user.selectOptions(within(form).getByLabelText("Device"), "CENTRAL_LINE");
    await user.selectOptions(within(form).getByLabelText("Site"), "INTERNAL_JUGULAR");
    await user.selectOptions(within(form).getByLabelText("Put in by"), STAFF_ID);
    await user.click(within(form).getByRole("button", { name: "Save device" }));
    expect(await within(form).findByText("Choose left or right")).toBeTruthy();
    expect(api.to("POST", DEVICES)).toHaveLength(0);
    await user.selectOptions(within(form).getByLabelText(/Side/), "RIGHT");
    await user.click(within(form).getByRole("button", { name: "Save device" }));
    await waitFor(() => expect(api.to("POST", DEVICES)).toHaveLength(1));
    const call = api.to("POST", DEVICES)[0];
    expect(deviceInsertRequest.parse(call.body)).toMatchObject({ kind: "CENTRAL_LINE", detail: "INTERNAL_JUGULAR", side: "RIGHT", insertedWhere: "THIS_UNIT", insertedByStaffId: STAFF_ID, note: null });
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
  });

  it("asks for a late-record note when the device was put in more than 48 hours ago", async () => {
    const { user, api } = open({ devices: devicesAnswer([]) });
    await openTab(user, "Devices");
    await user.click(await screen.findByRole("button", { name: "Record a device" }));
    const form = await screen.findByLabelText("Record a device");
    expect(within(form).queryByLabelText(/Why is it recorded late/)).toBeNull();
    fireEvent.change(within(form).getByLabelText(/Put in at/), { target: { value: "2026-01-01T10:00" } });
    expect(await within(form).findByLabelText(/Why is it recorded late/)).toBeTruthy();
    await user.selectOptions(within(form).getByLabelText("Put in by"), STAFF_ID);
    await user.type(within(form).getByLabelText(/Why is it recorded late/), "Chart found later");
    await user.click(within(form).getByRole("button", { name: "Save device" }));
    await waitFor(() => expect(api.to("POST", DEVICES)).toHaveLength(1));
    expect(deviceInsertRequest.parse(api.to("POST", DEVICES)[0].body).note).toBe("Chart found later");
  });

  it("explains a second ventilator is refused and says which rule broke", async () => {
    const { user } = open({ devices: devicesAnswer([device()]), routes: { [`POST ${DEVICES}`]: { status: 409, body: { code: "device_already_active", title: "x" } } } });
    await openTab(user, "Devices");
    await user.click(await screen.findByRole("button", { name: "Record a device" }));
    const form = await screen.findByLabelText("Record a device");
    expect(within(form).getByText(/A ventilator is already in place/)).toBeTruthy();
    await user.selectOptions(within(form).getByLabelText("Put in by"), STAFF_ID);
    await user.click(within(form).getByRole("button", { name: "Save device" }));
    expect(await within(form).findByText(/overlaps another one of the same kind \(one ventilator and one urinary catheter at a time\)/)).toBeTruthy();
  });

  it("removes a device once, with a reason; Other needs words; a refused time says why", async () => {
    const path = `/inpatient/devices/${uuid("d1")}/remove`;
    const { user, api } = open({ routes: { [`POST ${path}`]: [{ status: 422, body: { code: "device_time_invalid", title: "x", reason: "BEFORE_INSERTION" } }, { body: { device: device({ status: "REMOVED" }) } }] } });
    await openTab(user, "Devices");
    await user.click(await screen.findByRole("button", { name: "Remove Ventilator (endotracheal tube)" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^Why/), "OTHER");
    await user.click(within(dialog).getByRole("button", { name: "Remove device" }));
    expect(await within(dialog).findByText("Say why, when the reason is Other")).toBeTruthy();
    expect(api.to("POST", path)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Say why/), "Tube changed over");
    await user.click(within(dialog).getByRole("button", { name: "Remove device" }));
    expect(await within(dialog).findByText("The device cannot be removed before it was put in")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Remove device" }));
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(2));
    expect(deviceRemoveRequest.parse(api.to("POST", path)[1].body)).toMatchObject({ version: 0, reason: "OTHER", reasonNote: "Tube changed over" });
  });

  it("marks a device as entered in error", async () => {
    const path = `/inpatient/devices/${uuid("d1")}/entered-in-error`;
    const { user, api } = open({ routes: { [`POST ${path}`]: { body: { device: device({ status: "ENTERED_IN_ERROR" }) } } } });
    await openTab(user, "Devices");
    await user.click(await screen.findByRole("button", { name: "Mark Ventilator (endotracheal tube) as entered in error" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why was it entered in error/), "Wrong bed");
    await user.click(within(dialog).getByRole("button", { name: "Mark as entered in error" }));
    await waitFor(() => expect(api.to("POST", path)).toHaveLength(1));
    expect(enteredInErrorRequest.parse(api.to("POST", path)[0].body)).toEqual({ version: 0, reason: "Wrong bed" });
  });

  it("offers no buttons without the server's flags", async () => {
    const { user } = open({ codes: VIEWER_CODES, devices: devicesAnswer([device({ youCan: { remove: false, enteredInError: false } })], { youCan: { record: false } }) });
    await openTab(user, "Devices");
    await screen.findByRole("table", { name: "Devices in place" });
    expect(screen.queryByRole("button", { name: "Record a device" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });
});
