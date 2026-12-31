// @vitest-environment jsdom
// The Implant register: a POST search (nothing typed in an address), serial and dates sent as typed, patients and
// serial numbers listed, a cancelled line struck and marked, paged with Show more. Rows are shaped as the OT contract says.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { implantRegisterRequest } from "@his/shared/contracts/ot";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PATIENT, UHID, uuid } from "../test-fixtures.js";

const ROW = (n, over = {}) => ({
  itemUseId: uuid(`d${n}`),
  itemId: uuid("c1"),
  itemName: "Zq locking plate 8-hole",
  batchNo: `ZQB${n}`,
  serialNo: `ZQ-SER-${n}`,
  patient: { ...PATIENT, uhid: UHID },
  ipNo: "IP-0001",
  caseId: uuid("e1"),
  procedureText: "Fixation of the thigh bone",
  surgeon: { staffId: uuid("f1"), fullName: "Dr Zqone Kxw" },
  usedAt: "2026-12-18T09:00:00.000Z",
  status: "ACTIVE",
  ...over,
});

function open(codes = ["ot.schedule.read"], routes = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "POST /ot/implants/search": (call) => ({ body: call.body.cursor ? { rows: [ROW(3)], nextCursor: null } : { rows: [ROW(1), ROW(2, { status: "CANCELLED" })], nextCursor: "next-1" } }),
    ...routes,
  });
  return { api, ...renderApp({ path: "/pharmacy/implants" }) };
}

describe("Implant register", () => {
  it("lists implants with serial numbers, marks a cancelled line and pages with Show more", async () => {
    const { api, user } = open();
    const table = await screen.findByRole("table", { name: "Implants used" });
    expect(within(table).getByText("ZQ-SER-1")).toBeTruthy();
    expect(within(table).getAllByText("Zq locking plate 8-hole")).toHaveLength(2);
    expect(within(table).getByText("Cancelled")).toBeTruthy();
    expect(api.to("POST", "/ot/implants/search")[0].body).toEqual({});
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await within(await screen.findByRole("table", { name: "Implants used" })).findByText("ZQ-SER-3");
    expect(api.to("POST", "/ot/implants/search")[1].body).toEqual({ cursor: "next-1" });
  });

  it("searches by a serial number (upper-cased) and dates; the body is what the contract accepts", async () => {
    const { api, user } = open();
    await screen.findByRole("table", { name: "Implants used" });
    await user.type(screen.getByLabelText("Serial number"), "zq-ser-1");
    await user.type(screen.getByLabelText("From"), "2026-12-01");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(api.to("POST", "/ot/implants/search").some((c) => c.body.serialNo)).toBe(true));
    const body = api.to("POST", "/ot/implants/search").find((c) => c.body.serialNo).body;
    expect(body).toEqual({ serialNo: "ZQ-SER-1", from: "2026-12-01" });
    expect(implantRegisterRequest.safeParse(body).success).toBe(true);
  });

  it("will not send a serial number with spaces or dates the wrong way round", async () => {
    const { api, user } = open();
    await screen.findByRole("table", { name: "Implants used" });
    await user.type(screen.getByLabelText("Serial number"), "bad serial");
    await user.type(screen.getByLabelText("From"), "2026-12-10");
    await user.type(screen.getByLabelText("To"), "2026-12-01");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Use letters, digits and . / _ - only, without spaces")).toBeTruthy();
    expect(screen.getByText("Not before the From date")).toBeTruthy();
    expect(api.to("POST", "/ot/implants/search")).toHaveLength(1);
  });

  it("says so when nothing matches, and is closed to a user without the grant", async () => {
    open(["ot.schedule.read"], { "POST /ot/implants/search": { body: { rows: [], nextCursor: null } } });
    expect(await screen.findByText("No implant matches.")).toBeTruthy();
  });
  it("the pharmacist (pharmacy.register.read, no OT grant) gets the page", async () => {
    open(["pharmacy.register.read"]);
    expect(await screen.findByRole("table", { name: "Implants used" })).toBeTruthy();
  });
  it("a user with neither grant does not get the page", async () => {
    open(["pharmacy.dispense"]);
    await screen.findByText(/not allowed|do not have|permission|Not found|not available/i);
    expect(screen.queryByRole("table", { name: "Implants used" })).toBeNull();
  });
});
