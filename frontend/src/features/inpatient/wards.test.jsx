// @vitest-environment jsdom
// The bed and ward screens (slice 16): the bed board (summaries, filters, choose-a-bed with the class-difference
// reason, reserve, block), My ward (arriving, transfers in and out, receive a transfer), the desk's Transfers,
// housekeeping's Beds to clean, Bed operations and the wristband label. Request bodies are checked against the
// shared schemas; ward answers carry no money.
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { allotBedRequest, blockBedRequest, cleaningDoneRequest, holdTransferBedRequest, receiveTransferRequest, releaseTransferBedRequest, reserveBedRequest, startCleaningRequest, unblockBedRequest } from "@his/shared/contracts/inpatient";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { WristbandSlip } from "./print/WristbandSlip.jsx";
import { ADMISSION_ID, BED_ID, CONSULTANT, PAT, UHID, UNIT_ID, admission, bedRef, board, tile, transferRow, uuid } from "./test-fixtures.js";

const IK = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ok = (schema, body) => schema.parse(body);
const BOARD = "/inpatient/beds/board";
const occupant = { admissionId: ADMISSION_ID, admissionNo: "IP-2627-000002", dayOfStay: 2, patient: { fullName: "Qwertyu Asdfghj", uhid: UHID } };

describe("the bed board", () => {
  it("shows the ward summary, each bed's state in words and the occupant", async () => {
    mockApi({
      "GET /auth/me": me(["inpatient.bed.read"]),
      [`GET ${BOARD}`]: board([
        tile(),
        tile({ id: uuid("b2"), code: "MW-02", state: "OCCUPIED", available: false, occupant }),
        tile({ id: uuid("b3"), code: "MW-03", state: "BLOCKED", available: false, blockedReason: "Leaking tap" }),
      ]),
    });
    renderApp({ path: "/inpatient/beds" });
    expect(await screen.findByRole("button", { name: "Bed MW-01, Vacant" })).toBeTruthy();
    const occupied = screen.getByRole("button", { name: "Bed MW-02, Occupied" });
    expect(occupied.textContent).toContain("Qwertyu Asdfghj");
    expect(occupied.textContent).toContain("IP-2627-000002");
    expect(occupied.textContent).toContain("Day 2");
    expect(screen.getByRole("button", { name: "Bed MW-03, Blocked" }).textContent).toContain("Leaking tap");
    const summary = screen.getByLabelText("Ward summary");
    expect(summary.textContent).toContain("Total: 3");
    expect(summary.textContent).toContain("Occupied: 1");
    expect(summary.textContent).toContain("Available: 1");
    expect(document.body.textContent).not.toContain("₹");
  });

  it("the state filter narrows the tiles", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.bed.read"]), [`GET ${BOARD}`]: board([tile(), tile({ id: uuid("b2"), code: "MW-02", state: "VACANT_DIRTY", available: false })]) });
    const { user } = renderApp({ path: "/inpatient/beds" });
    await screen.findByRole("button", { name: "Bed MW-01, Vacant" });
    await user.click(screen.getByPlaceholderText("All states"));
    await user.click(await screen.findByRole("option", { name: "To clean" }));
    expect(screen.queryByRole("button", { name: "Bed MW-01, Vacant" })).toBeNull();
    expect(screen.getByRole("button", { name: "Bed MW-02, To clean" })).toBeTruthy();
  });

  it("a ward nurse blocks a bed with a reason, and unblocks a blocked one", async () => {
    const api = mockApi({
      "GET /auth/me": me(["inpatient.bed.read", "inpatient.ward.care"]),
      [`GET ${BOARD}`]: board([tile(), tile({ id: uuid("b3"), code: "MW-03", state: "BLOCKED", available: false, blockedReason: "Leak", version: 5 })]),
      [`POST /inpatient/beds/${BED_ID}/block`]: { body: { bed: {} } },
      [`POST /inpatient/beds/${uuid("b3")}/unblock`]: { body: { bed: {} } },
    });
    const { user } = renderApp({ path: "/inpatient/beds" });
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    await user.click(screen.getByRole("button", { name: "Block bed" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it blocked/), "Maintenance");
    await user.click(within(dialog).getByRole("button", { name: "Block bed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/beds/${BED_ID}/block`)).toHaveLength(1));
    expect(ok(blockBedRequest, api.to("POST", `/inpatient/beds/${BED_ID}/block`)[0].body)).toEqual({ version: 2, reason: "Maintenance" });
    await user.click(await screen.findByRole("button", { name: "Bed MW-03, Blocked" }));
    await user.click(screen.getByRole("button", { name: "Unblock bed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/beds/${uuid("b3")}/unblock`)).toHaveLength(1));
    expect(ok(unblockBedRequest, api.to("POST", `/inpatient/beds/${uuid("b3")}/unblock`)[0].body)).toEqual({ version: 5 });
  });

  it("a user without ward care cannot block", async () => {
    mockApi({ "GET /auth/me": me(["inpatient.bed.read"]), [`GET ${BOARD}`]: board([tile()]) });
    const { user } = renderApp({ path: "/inpatient/beds" });
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    expect(screen.queryByRole("button", { name: "Block bed" })).toBeNull();
  });
});

describe("choose a bed for an admission", () => {
  const DESK = ["inpatient.admission.manage", "inpatient.admission.read", "inpatient.bed.read"];
  const choose = `${BOARD}?${new URLSearchParams({ chooseFor: `admission:${ADMISSION_ID}` })}`;
  const started = (over = {}) => admission({ canAllot: true, blockers: [], ...over });
  const setup = (extra = {}) =>
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admissions/${ADMISSION_ID}`]: { body: { admission: started() } },
      [`GET ${choose}`]: board([
        tile({ allottable: true }),
        tile({ id: uuid("b2"), code: "PR-01", bedClass: "PRIVATE", className: "Private", allottable: true }),
        tile({ id: uuid("b3"), code: "MW-03", state: "OCCUPIED", available: false, allottable: false, occupant }),
      ]),
      ...extra,
    });

  it("only allottable beds can be picked", async () => {
    setup();
    renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    expect((await screen.findByRole("button", { name: "Bed MW-03, Occupied" })).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Bed MW-01, Vacant" }).hasAttribute("disabled")).toBe(false);
  });

  it("allots a bed of the requested class with no reason and opens the admission", async () => {
    const api = setup({ [`POST /inpatient/admissions/${ADMISSION_ID}/allotment`]: { body: { admission: started({ status: "ALLOTTED" }) } } });
    const { user } = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    await user.click(screen.getByRole("button", { name: "Allot this bed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allotment`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allotment`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(allotBedRequest, call.body)).toEqual({ bedId: BED_ID, version: 3, classDifferenceReason: null });
    expect(await screen.findByRole("heading", { name: "Admission IP-2627-000001" })).toBeTruthy();
  });

  it("an admission that has just been allotted opens its page instead of the bed choice (the allotment unmounts the board under the page)", async () => {
    setup({ [`GET /inpatient/admissions/${ADMISSION_ID}`]: { body: { admission: started({ status: "ALLOTTED" }) } } });
    renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    expect(await screen.findByRole("heading", { name: "Admission IP-2627-000001" })).toBeTruthy();
    expect(screen.queryByText("A bed is chosen only for a started admission.")).toBeNull();
  });

  it("a bed of another class needs a reason, which is sent", async () => {
    const api = setup({ [`POST /inpatient/admissions/${ADMISSION_ID}/allotment`]: { body: { admission: started({ status: "ALLOTTED" }) } } });
    const { user } = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    await user.click(await screen.findByRole("button", { name: "Bed PR-01, Vacant" }));
    await user.click(screen.getByRole("button", { name: "Allot this bed" }));
    expect(await screen.findByText(/Say why a bed of another class is used/)).toBeTruthy();
    expect(api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allotment`)).toHaveLength(0);
    await user.type(screen.getByLabelText(/another class than was asked for/), "General ward is full");
    await user.click(screen.getByRole("button", { name: "Allot this bed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allotment`)).toHaveLength(1));
    expect(ok(allotBedRequest, api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/allotment`)[0].body)).toMatchObject({ bedId: uuid("b2"), classDifferenceReason: "General ward is full" });
  });

  it("Reserve for 4 hours sends the bed", async () => {
    const api = setup({ [`POST /inpatient/admissions/${ADMISSION_ID}/reservations`]: { status: 201, body: { reservation: {} } } });
    const { user } = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    await user.click(screen.getByRole("button", { name: "Reserve for 4 hours" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/reservations`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/admissions/${ADMISSION_ID}/reservations`)[0];
    expect(call.headers["Idempotency-Key"]).toMatch(IK);
    expect(ok(reserveBedRequest, call.body)).toEqual({ bedId: BED_ID });
  });

  it("explains a refused allotment in plain words", async () => {
    setup({ [`POST /inpatient/admissions/${ADMISSION_ID}/allotment`]: { status: 409, body: { code: "bed_not_available", title: "x" } } });
    const { user } = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    await user.click(screen.getByRole("button", { name: "Allot this bed" }));
    expect(await screen.findByText(/no longer available/)).toBeTruthy();
  });

  it("with a blocker, Allot is disabled and says why; Reserve is still there", async () => {
    mockApi({
      "GET /auth/me": me(DESK),
      [`GET /inpatient/admissions/${ADMISSION_ID}`]: { body: { admission: admission() } },
      [`GET ${choose}`]: board([tile({ allottable: true })]),
    });
    const { user } = renderApp({ path: `/inpatient/admissions/${ADMISSION_ID}/choose-bed` });
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    expect(screen.getByRole("button", { name: "Allot this bed" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/no consent is recorded and the deposit is short/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reserve for 4 hours" })).toBeTruthy();
  });
});

describe("Transfers (the admission desk)", () => {
  const DESK = ["inpatient.admission.manage", "inpatient.bed.read"];
  it("lists requests with Hold a bed, and holds a bed from the board with the transfer's version", async () => {
    const t = transferRow();
    const choose = `${BOARD}?${new URLSearchParams({ chooseFor: `transfer:${t.id}` })}`;
    const api = mockApi({
      "GET /auth/me": me(DESK),
      "POST /inpatient/transfers/search": { body: { entries: [t], nextCursor: null } },
      [`GET ${choose}`]: board([tile({ allottable: true, bedClass: "PRIVATE", className: "Private" })]),
      [`POST /inpatient/transfers/${t.id}/hold`]: { body: { transfer: { ...t, status: "BED_HELD" } } },
    });
    const { user } = renderApp({ path: "/inpatient/transfers" });
    const table = await screen.findByRole("table", { name: "Transfers" });
    expect(table.textContent).toContain("Urgent");
    expect(table.textContent).toContain("45 min");
    expect(api.to("POST", "/inpatient/transfers/search")[0].body).toEqual({});
    await user.click(within(table).getByRole("link", { name: "Hold a bed" }));
    await user.click(await screen.findByRole("button", { name: "Bed MW-01, Vacant" }));
    await user.click(screen.getByRole("button", { name: "Hold this bed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/transfers/${t.id}/hold`)).toHaveLength(1));
    expect(ok(holdTransferBedRequest, api.to("POST", `/inpatient/transfers/${t.id}/hold`)[0].body)).toEqual({ bedId: BED_ID, version: 1, classDifferenceReason: null });
  });

  it("Release returns a held bed", async () => {
    const t = transferRow({ status: "BED_HELD", version: 4, heldBed: bedRef({ code: "PR-01" }) });
    const api = mockApi({
      "GET /auth/me": me(DESK),
      "POST /inpatient/transfers/search": { body: { entries: [t], nextCursor: null } },
      [`POST /inpatient/transfers/${t.id}/release`]: { body: { transfer: { ...t, status: "REQUESTED" } } },
    });
    const { user } = renderApp({ path: "/inpatient/transfers" });
    await user.click(await screen.findByRole("button", { name: "Release" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Release" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/transfers/${t.id}/release`)).toHaveLength(1));
    expect(ok(releaseTransferBedRequest, api.to("POST", `/inpatient/transfers/${t.id}/release`)[0].body)).toEqual({ version: 4 });
  });
});

describe("My ward", () => {
  const NURSE = ["inpatient.ward.care", "inpatient.bed.read", "inpatient.admission.read"];
  const person = (over = {}) => ({ admissionId: ADMISSION_ID, admissionNo: "IP-2627-000002", patient: PAT, consultant: CONSULTANT, admittedOn: "2026-12-16", dayOfStay: 3, hasAllergy: true, isMlc: false, ...over });
  const inbound = transferRow({ id: uuid("d8"), version: 6, status: "BED_HELD", heldBed: bedRef({ code: "MW-05" }), fromBed: bedRef({ id: uuid("b9"), code: "ICU-2", unitName: "ICU" }) });
  const census = {
    now: "2026-12-18T05:00:00.000Z",
    unit: { id: UNIT_ID, name: "Medical ward" },
    beds: [
      { bed: bedRef(), state: "OCCUPIED", stateSince: "2026-12-16T05:00:00.000Z", patient: person() },
      { bed: bedRef({ id: uuid("b5"), code: "MW-05" }), state: "RESERVED", stateSince: "2026-12-18T04:00:00.000Z", patient: null },
      { bed: bedRef({ id: uuid("b6"), code: "MW-06" }), state: "VACANT_CLEAN", stateSince: "2026-12-18T04:00:00.000Z", patient: null },
    ],
    arriving: [person({ admissionId: uuid("c2"), admissionNo: "IP-2627-000003", hasAllergy: false, dayOfStay: 1 })],
    transfersIn: [inbound],
    transfersOut: [transferRow({ id: uuid("d9"), status: "BED_HELD", heldBed: bedRef({ id: uuid("b8"), code: "PR-01", unitName: "Private rooms" }) })],
  };
  const setup = (extra = {}) =>
    mockApi({
      "GET /auth/me": me(NURSE),
      [`GET ${BOARD}`]: board([tile(), tile({ id: uuid("b6"), code: "MW-06", version: 9 })]),
      [`GET /inpatient/wards/${UNIT_ID}/census`]: { body: census },
      ...extra,
    });

  it("shows the census with ALLERGY markers, Arriving, Transfers in and out, and no money", async () => {
    setup();
    renderApp({ path: "/inpatient/ward" });
    const beds = await screen.findByRole("table", { name: "Beds of the ward" });
    expect(beds.textContent).toContain("Qwertyu Asdfghj");
    expect(beds.textContent).toContain("ALLERGY");
    expect(beds.textContent).toContain("Day 3");
    expect(within(screen.getByLabelText("Arriving")).getByRole("button", { name: "Receive patient" })).toBeTruthy();
    expect(within(screen.getByLabelText("Transfers in")).getByText(/From ICU, ICU-2 to bed MW-05/)).toBeTruthy();
    expect(within(screen.getByLabelText("Transfers out")).getByText("Bed held in Private rooms: PR-01")).toBeTruthy();
    expect(document.body.textContent).not.toContain("₹");
  });

  it("Receive transfer needs the wristband tick and sends the transfer's version", async () => {
    const api = setup({ [`POST /inpatient/transfers/${inbound.id}/receive`]: { body: { transfer: { ...inbound, status: "DONE" } } } });
    const { user } = renderApp({ path: "/inpatient/ward" });
    await user.click(await within(await screen.findByLabelText("Transfers in")).findByRole("button", { name: "Receive transfer" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Receive transfer" }));
    expect(await within(dialog).findByText(/Check the wristband against the patient/)).toBeTruthy();
    expect(api.to("POST", `/inpatient/transfers/${inbound.id}/receive`)).toHaveLength(0);
    await user.click(within(dialog).getByLabelText("Wristband checked against the patient"));
    await user.click(within(dialog).getByRole("button", { name: "Receive transfer" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/transfers/${inbound.id}/receive`)).toHaveLength(1));
    const call = api.to("POST", `/inpatient/transfers/${inbound.id}/receive`)[0];
    expect(call.headers["Idempotency-Key"]).toBeUndefined();
    expect(ok(receiveTransferRequest, call.body)).toEqual({ version: 6, wristbandChecked: true });
  });

  it("Receive patient reads the admission for its version before the form opens", async () => {
    const api = setup({
      [`GET /inpatient/admissions/${uuid("c2")}`]: { body: { admission: admission({ id: uuid("c2"), status: "ALLOTTED", version: 7, bed: { ...bedRef(), stayStartedAt: "2026-12-18T05:00:00.000Z" }, youCan: { manage: false, receive: true, requestTransfer: false } }) } },
    });
    const { user } = renderApp({ path: "/inpatient/ward" });
    await user.click(await within(await screen.findByLabelText("Arriving")).findByRole("button", { name: "Receive patient" }));
    expect(await screen.findByLabelText("Wristband checked against the patient")).toBeTruthy();
    expect(api.to("GET", `/inpatient/admissions/${uuid("c2")}`)).toHaveLength(1);
  });

  it("Block on a vacant bed uses the version the board read", async () => {
    const api = setup({ [`POST /inpatient/beds/${uuid("b6")}/block`]: { body: { bed: {} } } });
    const { user } = renderApp({ path: "/inpatient/ward" });
    const beds = await screen.findByRole("table", { name: "Beds of the ward" });
    const row = within(beds).getByText("MW-06").closest("tr");
    await waitFor(() => expect(within(row).getByRole("button", { name: "Block" })).toBeTruthy());
    await user.click(within(row).getByRole("button", { name: "Block" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Why is it blocked/), "Broken rail");
    await user.click(within(dialog).getByRole("button", { name: "Block bed" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/beds/${uuid("b6")}/block`)).toHaveLength(1));
    expect(ok(blockBedRequest, api.to("POST", `/inpatient/beds/${uuid("b6")}/block`)[0].body)).toEqual({ version: 9, reason: "Broken rail" });
  });

  it("is closed to a user without ward care", async () => {
    const api = mockApi({ "GET /auth/me": me(["inpatient.bed.read"]) });
    renderApp({ path: "/inpatient/ward" });
    await waitFor(() => expect(screen.queryByRole("heading", { name: "My ward" })).toBeNull());
    expect(api.to("GET", `/inpatient/wards/${UNIT_ID}/census`)).toHaveLength(0);
  });
});

describe("Beds to clean (housekeeping)", () => {
  it("Start cleaning and Mark ready send the bed's version", async () => {
    const api = mockApi({
      "GET /auth/me": me(["inpatient.housekeeping.work"]),
      "GET /inpatient/beds/to-clean": {
        body: {
          now: "2026-12-18T05:00:00.000Z",
          beds: [
            { bed: bedRef({ code: "MW-02" }), state: "VACANT_DIRTY", stateSince: "2026-12-18T04:00:00.000Z", waitingMinutes: 60, version: 4 },
            { bed: bedRef({ id: uuid("b2"), code: "MW-03" }), state: "CLEANING", stateSince: "2026-12-18T04:30:00.000Z", waitingMinutes: 30, version: 5 },
          ],
        },
      },
      [`POST /inpatient/beds/${BED_ID}/cleaning/start`]: { body: { bed: {} } },
      [`POST /inpatient/beds/${uuid("b2")}/cleaning/done`]: { body: { bed: {} } },
    });
    const { user } = renderApp({ path: "/inpatient/cleaning" });
    const table = await screen.findByRole("table", { name: "Beds to clean" });
    expect(table.textContent).toContain("1 h");
    await user.click(within(table).getByRole("button", { name: "Start cleaning bed MW-02" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/beds/${BED_ID}/cleaning/start`)).toHaveLength(1));
    expect(ok(startCleaningRequest, api.to("POST", `/inpatient/beds/${BED_ID}/cleaning/start`)[0].body)).toEqual({ version: 4 });
    await user.click(within(table).getByRole("button", { name: "Mark bed MW-03 ready" }));
    await waitFor(() => expect(api.to("POST", `/inpatient/beds/${uuid("b2")}/cleaning/done`)).toHaveLength(1));
    expect(ok(cleaningDoneRequest, api.to("POST", `/inpatient/beds/${uuid("b2")}/cleaning/done`)[0].body)).toEqual({ version: 5 });
  });
});

describe("Bed operations", () => {
  it("shows occupancy, turnaround, waiting patients, transfers and expiring reservations", async () => {
    mockApi({
      "GET /auth/me": me(["inpatient.operations.read"]),
      "GET /inpatient/operations/board": {
        body: {
          now: "2026-12-18T05:00:00.000Z",
          refreshSeconds: 30,
          wards: [{ unitId: UNIT_ID, name: "Medical ward", occupied: 6, available: 2, blocked: 1, occupancyPercent: 75 }],
          toClean: [{ ...bedRef({ code: "MW-02" }), state: "VACANT_DIRTY", stateSince: "2026-12-18T04:00:00.000Z", waitingMinutes: 60 }],
          turnaround: { date: "2026-12-18", count: 3, averageMinutes: 42, longestMinutes: 90 },
          waitingForBed: [{ admissionRequestId: uuid("a9"), patient: PAT, wardType: "ICU", urgency: "URGENT", waitingMinutes: 25 }],
          transfersWaiting: [transferRow()],
          expiringReservations: [{ reservationId: uuid("f5"), bed: bedRef({ code: "MW-04" }), admissionId: ADMISSION_ID, expiresAt: "2026-12-18T05:20:00.000Z", minutesLeft: 20 }],
        },
      },
    });
    renderApp({ path: "/inpatient/operations" });
    const occupancy = await screen.findByRole("table", { name: "Occupancy by ward" });
    expect(occupancy.textContent).toContain("75%");
    expect(screen.getByText("Average time from vacated to ready: 42 min")).toBeTruthy();
    expect(screen.getByText("Longest: 1 h 30 min")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Admission requests waiting for a bed" }).textContent).toContain("ICU");
    expect(screen.getByRole("table", { name: "Reservations about to expire" }).textContent).toContain("20 min left");
  });
});

describe("the wristband label", () => {
  const band = { patientName: "Qwertyu Asdfghj", uhid: UHID, admissionNo: "IP-2627-000001", ageText: "40 y", sex: "FEMALE", birthDate: "1986-03-04", admittedOn: "2026-12-18", hasAllergy: true, isUnknown: false };
  it("carries name, UHID, IP number, age and sex, birth date, admission date, an ALLERGY marker and a Code 128 barcode of the UHID", () => {
    render(<WristbandSlip band={band} />);
    const label = screen.getByLabelText("Wristband");
    expect(label.textContent).toContain("Qwertyu Asdfghj");
    expect(label.textContent).toContain("IP-2627-000001");
    expect(label.textContent).toContain("40 y, Female");
    expect(label.textContent).toContain("Born 4 Mar 1986");
    expect(label.textContent).toContain("Admitted 18 Dec 2026");
    expect(label.textContent).toContain("ALLERGY");
    expect(screen.getByRole("img", { name: `Barcode of the UHID ${UHID}` })).toBeTruthy();
  });
  it("a reprint is marked, and no allergy means no marker", () => {
    render(<WristbandSlip band={{ ...band, hasAllergy: false, birthDate: null }} reprint />);
    const label = screen.getByLabelText("Wristband");
    expect(label.textContent).toContain("REPRINT");
    expect(label.textContent).not.toContain("ALLERGY");
    expect(label.textContent).not.toContain("Born");
  });
});
