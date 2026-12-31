// @vitest-environment jsdom
// Interim bills made by the system (slice 28, E6): the Inpatient bills list's "Interim bills made today" filter (a POST with interimToday: true,
// the body checked against the shared schema) and "Made by the system on day N of the stay" on the frozen interim bill. The API is faked at
// fetch() and answers ONLY routes of the header of shared/src/contracts/billing-controls.js and discharge.js.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { ipAccountSearchRequest } from "@his/shared/contracts/discharge";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ADMISSION_ID, DESK, PATIENT, bill, uuid } from "./ip-bill-fixtures.js";

const INTERIM_ID = uuid("1b"); // a real hex id: the page refuses anything that is not a UUID

const SEARCH = "/billing/ip-accounts/search";
const entry = { admissionId: ADMISSION_ID, ipNo: "IP-2627-000001", status: "IN_WARD", patient: { id: PATIENT.id, uhid: PATIENT.uhid, fullName: PATIENT.fullName }, ward: { id: uuid("w1"), name: "Medical ward" }, bed: { id: uuid("b1"), code: "MW-01" }, department: { id: uuid("d1"), name: "Medicine" }, payerKind: "CASH", balancePaise: -45000, finalBill: null };

describe("the Interim bills made today filter", () => {
  it("sends interimToday only when ticked, and says so when none match", async () => {
    const api = mockApi({
      "GET /auth/me": me(DESK),
      [`POST ${SEARCH}`]: (call) => ({ body: { entries: call.body.interimToday ? [] : [entry], nextCursor: null } }),
    });
    const { user } = renderApp({ path: "/billing/inpatient-bills" });
    expect(await screen.findByRole("link", { name: `Open the bill of ${PATIENT.fullName}` })).toBeTruthy();
    expect(api.to("POST", SEARCH)[0].body).not.toHaveProperty("interimToday");
    await user.click(screen.getByRole("checkbox", { name: "Interim bills made today" }));
    expect(await screen.findByText("No admission has an interim bill made today.")).toBeTruthy();
    const sent = api.to("POST", SEARCH).find((c) => c.body.interimToday);
    expect(sent.body).toMatchObject({ status: "IN_WARD", interimToday: true });
    for (const c of api.to("POST", SEARCH)) expect(() => ipAccountSearchRequest.parse(c.body)).not.toThrow();
    await user.click(screen.getByRole("checkbox", { name: "Interim bills made today" }));
    await waitFor(() => expect(screen.queryByText("No admission has an interim bill made today.")).toBeNull());
  });
});

describe("the interim bill made by the system", () => {
  const path = `/billing/ip-bills/${INTERIM_ID}`;
  const interim = (over) => bill({ id: INTERIM_ID, kind: "INTERIM", number: "IB-2627-000003", ...over });

  it("says it was made by the system on day N of the stay", async () => {
    mockApi({ "GET /auth/me": me(DESK), [`GET ${path}`]: { body: { bill: interim({ madeBySystem: true, systemDayNumber: 7 }) } } });
    renderApp({ path: `/billing/inpatient-bills/${ADMISSION_ID}/bills/${INTERIM_ID}` });
    expect(await screen.findByText(/Made by the system on day 7 of the stay/)).toBeTruthy();
  });

  it("keeps the person's name on a bill a person made", async () => {
    mockApi({ "GET /auth/me": me(DESK), [`GET ${path}`]: { body: { bill: interim({ madeBySystem: false, systemDayNumber: null }) } } });
    renderApp({ path: `/billing/inpatient-bills/${ADMISSION_ID}/bills/${INTERIM_ID}` });
    expect(await screen.findByText(/ by Zqbill Desk/)).toBeTruthy();
    expect(screen.queryByText(/Made by the system/)).toBeNull();
  });
});
