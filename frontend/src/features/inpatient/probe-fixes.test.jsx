// @vitest-environment jsdom
// Regression tests for the slice 16 safety-probe fixes on the frontend: the deposit waiver Review's stale alert and the
// inbox badge words (F5), the ward nurse's wristband button (F8), an expired hold on the bed board and the operations
// board (F9), the "Open the admission" link per role (F10) and the transfer page reading on to later pages (F12).
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { approvalSummary, HASH } from "../billing/test-fixtures.js";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { ADMISSION_ID, PAT, admission, board, tile, transferRow, uuid } from "./test-fixtures.js";

const BOARD = "/inpatient/beds/board";
const occupant = { admissionId: ADMISSION_ID, admissionNo: "IP-2627-000002", dayOfStay: 2, patient: { fullName: "Qwertyu Asdfghj", uhid: PAT.uhid } };

describe("F5 deposit waiver Review and inbox words", () => {
  const id = uuid("a7");
  const payload = {
    admissionId: ADMISSION_ID,
    admissionNo: "IP-2627-000001",
    patient: { id: PAT.id, uhid: PAT.uhid, fullName: PAT.fullName },
    bedClass: "PRIVATE",
    className: "Private",
    minimumPaise: 2000000,
    depositedPaise: 500000,
    shortByPaise: 1500000,
    reason: "Family arrives tomorrow",
  };
  const open = async (stale, status = "PENDING") => {
    mockApi({
      "GET /auth/me": me(["inpatient.deposit_waiver.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${id}`]: { body: { request: { payloadHash: HASH, ...approvalSummary({ id, kind: "inpatient.deposit_waiver", title: "Deposit waiver", status, detail: { ...payload, stale } }) } } },
    });
    renderApp({ path: `/approvals/${id}` });
    await screen.findByRole("heading", { name: "Deposit waiver" });
    await screen.findByText("IP-2627-000001");
  };

  it("shows the red alert for admission_changed while pending", async () => {
    await open("admission_changed");
    expect((await screen.findByRole("alert")).textContent).toContain("The admission has changed since this was asked");
  });

  it("shows the red alert for deposit_met while pending", async () => {
    await open("deposit_met");
    expect((await screen.findByRole("alert")).textContent).toContain("The deposit has been met since this was asked");
  });

  it("shows no stale alert once decided", async () => {
    await open("deposit_met", "REJECTED");
    expect(screen.queryByText(/The deposit has been met since this was asked/)).toBeNull();
  });

  it("the inbox badge says why a waiver cannot be approved", async () => {
    const row = (tail, blockedBy) => ({ ...approvalSummary({ id: uuid(tail), kind: "inpatient.deposit_waiver", title: `Deposit waiver ${tail}` }), blockedBy });
    mockApi({
      "GET /auth/me": me(["inpatient.deposit_waiver.approve"]),
      "GET /approvals/inbox": { body: { data: [row("a1", "admission_changed"), row("a2", "deposit_met")], total: 2 } },
    });
    renderApp({ path: "/approvals" });
    expect(await screen.findByText("Cannot be approved: admission changed")).toBeTruthy();
    expect(screen.getByText("Cannot be approved: deposit already met")).toBeTruthy();
  });
});

describe("F8 wristband for a ward nurse", () => {
  const nurse = ["inpatient.admission.read", "inpatient.ward.care"];
  const open = async (over) => {
    mockApi({ "GET /auth/me": me(nurse), [`GET /inpatient/admissions/${ADMISSION_ID}`]: { body: { admission: admission({ status: "ALLOTTED", youCan: { manage: false, receive: true, requestTransfer: false }, ...over }) } } });
    renderApp({ path: `/inpatient/ward/admissions/${ADMISSION_ID}` });
    await screen.findByLabelText("Wristband");
  };
  it("sees Print wristband when none was printed", async () => {
    await open({});
    expect(screen.getByRole("button", { name: "Print wristband" })).toBeTruthy();
  });
  it("sees Reprint wristband when one was printed", async () => {
    await open({ wristband: { printedCount: 1, lastPrintedAt: "2026-12-18T04:30:00.000Z" } });
    expect(screen.getByRole("button", { name: "Reprint wristband" })).toBeTruthy();
  });
});

describe("F9 expired hold", () => {
  it("a bed tile with an EXPIRED reservation says Hold expired and has no Until line", async () => {
    mockApi({
      "GET /auth/me": me(["inpatient.bed.read"]),
      [`GET ${BOARD}`]: board([
        tile({ state: "RESERVED", available: false, reservation: { state: "EXPIRED", expiresAt: "2026-12-18T04:00:00.000Z" } }),
        tile({ id: uuid("b2"), code: "MW-02", state: "RESERVED", available: false, reservation: { state: "HELD", expiresAt: "2026-12-18T09:00:00.000Z" } }),
      ]),
    });
    renderApp({ path: "/inpatient/beds" });
    const expired = await screen.findByRole("button", { name: "Bed MW-01, Hold expired" });
    expect(expired.textContent).toContain("Hold expired");
    expect(expired.textContent).not.toContain("Until");
    expect(screen.getByRole("button", { name: "Bed MW-02, Reserved" }).textContent).toContain("Until");
  });

  it("the operations board says expired for expired true and for minutesLeft 0", async () => {
    const res = (n, over) => ({ reservationId: uuid(n), bed: { code: `MW-0${n.slice(-1)}`, unitName: "Medical ward" }, expiresAt: "2026-12-18T04:00:00.000Z", expired: false, minutesLeft: 12, ...over });
    mockApi({
      "GET /auth/me": me(["inpatient.operations.read"]),
      "GET /inpatient/operations/board": {
        body: {
          now: "2026-12-18T05:00:00.000Z",
          wards: [],
          turnaround: { count: 0, averageMinutes: null, longestMinutes: null },
          toClean: [],
          waitingForBed: [],
          transfersWaiting: [],
          expiringReservations: [res("e1", { expired: true, minutesLeft: 5 }), res("e2", { minutesLeft: 0 }), res("e3", {})],
        },
      },
    });
    renderApp({ path: "/inpatient/operations" });
    const table = await screen.findByRole("table", { name: "Reservations about to expire" });
    const rows = within(table).getAllByRole("row");
    expect(rows[0].textContent).toContain("expired");
    expect(rows[1].textContent).toContain("expired");
    expect(rows[2].textContent).toContain("12 min left");
    expect(rows[2].textContent).not.toContain("expired");
  });
});

describe("F10 Open the admission link", () => {
  const cases = [
    ["the desk", ["inpatient.bed.read", "inpatient.admission.read", "inpatient.admission.manage"], "/inpatient/admissions"],
    ["ward care", ["inpatient.bed.read", "inpatient.admission.read", "inpatient.ward.care"], "/inpatient/ward/admissions"],
    ["a doctor", ["inpatient.bed.read", "inpatient.admission.read"], "/inpatient/inpatients"],
  ];
  for (const [who, codes, base] of cases) {
    it(`goes to ${base} for ${who}`, async () => {
      mockApi({ "GET /auth/me": me(codes), [`GET ${BOARD}`]: board([tile({ state: "OCCUPIED", available: false, occupant })]) });
      const { user } = renderApp({ path: "/inpatient/beds" });
      await user.click(await screen.findByRole("button", { name: "Bed MW-01, Occupied" }));
      const link = await screen.findByRole("link", { name: "Open the admission" });
      expect(link.getAttribute("href")).toBe(`${base}/${ADMISSION_ID}`);
    });
  }
});

describe("F12 choose a bed for a transfer beyond the first page", () => {
  const wanted = transferRow({ id: uuid("d7") });
  const other = (n) => transferRow({ id: uuid(`d${n}`), patient: { ...PAT, id: uuid(`6${n}`) } });
  const DESK = ["inpatient.admission.manage", "inpatient.bed.read"];
  const choose = `${BOARD}?${new URLSearchParams({ chooseFor: `transfer:${wanted.id}` })}`;

  it("fetches the next page until it finds the transfer", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      "POST /inpatient/transfers/search": (call) =>
        call.body.cursor === "c2"
          ? { body: { entries: [wanted], nextCursor: null } }
          : call.body.cursor === "c1"
            ? { body: { entries: [other(1)], nextCursor: "c2" } }
            : { body: { entries: [other(2)], nextCursor: "c1" } },
      [`GET ${choose}`]: board([tile({ allottable: true, bedClass: "PRIVATE", className: "Private" })]),
    });
    renderApp({ path: `/inpatient/transfers/${wanted.id}/choose-bed` });
    expect(await screen.findByRole("button", { name: "Bed MW-01, Vacant" })).toBeTruthy();
    expect(api.to("POST", "/inpatient/transfers/search").map((c) => c.body.cursor)).toEqual([undefined, "c1", "c2"]);
    expect(screen.queryByText(/not waiting for a bed any more/)).toBeNull();
  });

  it("shows the no-longer-waiting message only after the list ends", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      "POST /inpatient/transfers/search": (call) => (call.body.cursor === "c1" ? { body: { entries: [other(1)], nextCursor: null } } : { body: { entries: [other(2)], nextCursor: "c1" } }),
    });
    renderApp({ path: `/inpatient/transfers/${wanted.id}/choose-bed` });
    expect(await screen.findByText(/not waiting for a bed any more/)).toBeTruthy();
    expect(api.to("POST", "/inpatient/transfers/search")).toHaveLength(2);
  });
});
