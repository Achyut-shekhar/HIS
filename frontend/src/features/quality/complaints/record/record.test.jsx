// @vitest-environment jsdom
// Record a complaint (slice 35): the user-menu place for quality.complaint.record, the form, the checked body with an Idempotency-Key, the plain-words refusals. The
// API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/complaints.js; every answer is parsed with the shared schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { lookupsAnswer, recordRequest, recordedAnswer } from "@his/shared/contracts/complaints";
import { addDays, hospitalDate } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../../test/render.jsx";
import { uuid } from "../../../opd/test-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../../shared/src/contracts/complaints.js"), "utf8").replace(/[ \t]+/g, " ");
const TODAY = hospitalDate();
const DEPT = { id: uuid("d1"), name: "Medicine" };
const pick = (items) => items.map(([value, label]) => ({ value, label }));
const LOOKUPS = lookupsAnswer.parse({
  categories: pick([["DOCTOR", "Doctor"], ["WAITING", "Waiting"], ["OTHER", "Other"]]),
  sources: pick([["RECORDED", "Recorded"]]),
  receivedVia: pick([["IN_PERSON", "In person"], ["PHONE", "By phone"]]),
  replyMethods: pick([["PHONE", "By phone"]]),
  outcomes: pick([["UPHELD", "Upheld"]]),
  departments: [DEPT, { id: uuid("d2"), name: "Surgery" }],
  limits: { textMin: 10, textMax: 2000, replyMin: 10, replyMax: 2000, noteMin: 3, noteMax: 1000, closeNoteMin: 5, closeNoteMax: 1000 },
  replyDueDays: 7,
  replyDueMaxDays: 30,
});
const RECORDED = recordedAnswer.parse({ complaint: { id: uuid("c1"), number: "CP-2627-000001", status: "OPEN", receivedOn: TODAY, replyDueOn: addDays(TODAY, 7), department: DEPT } });
const CODES = ["quality.complaint.record"];

function noStrangeCalls(api) {
  for (const c of api.calls.filter((x) => x.path.startsWith("/quality/"))) expect(HEADER.includes(`// ${c.method} ${c.path} `), `${c.method} ${c.path} is not in the header`).toBe(true);
}
async function open(routes = {}, codes = CODES) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /quality/complaints/lookups": { body: LOOKUPS }, ...routes });
  const utils = renderApp({ path: "/quality/complaints/new" });
  return { api, ...utils };
}
async function fill(user, { text = "The nurse was rude to my mother at night" } = {}) {
  await screen.findByRole("option", { name: "Medicine" });
  await user.selectOptions(screen.getByLabelText(/^Department/), DEPT.id);
  await user.selectOptions(screen.getByLabelText(/^Kind of complaint/), "DOCTOR");
  await user.selectOptions(screen.getByLabelText(/^Received/), "PHONE");
  await user.type(screen.getByLabelText(/^The complaint/), text);
}

describe("Record a complaint", () => {
  it("checks the form, sends a checked body with an Idempotency-Key, and shows the number and the due date, never the patient", async () => {
    const { api, user } = await open({ "POST /quality/complaints": { status: 201, body: RECORDED } });
    await screen.findByRole("heading", { name: "Record a complaint" });
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Choose the department/);
    expect(api.to("POST", "/quality/complaints")).toHaveLength(0);
    await fill(user);
    await user.type(screen.getByLabelText(/Patient UHID/), "H26270000001");
    await user.click(screen.getByLabelText("The complainant wants to be contacted"));
    await user.type(screen.getByLabelText(/Contact number/), "9876543210");
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    await waitFor(() => expect(api.to("POST", "/quality/complaints")).toHaveLength(1));
    const call = api.to("POST", "/quality/complaints")[0];
    expect(recordRequest.parse(call.body)).toMatchObject({
      departmentId: DEPT.id,
      uhid: "H26270000001",
      category: "DOCTOR",
      receivedVia: "PHONE",
      receivedOn: TODAY,
      wantsContact: true,
      contactNumber: "9876543210",
      source: null,
    });
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Complaint CP-2627-000001 was recorded for Medicine/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/A reply is due by/);
    // the form is empty again for the next one
    expect(screen.getByLabelText(/^The complaint/).value).toBe("");
    noStrangeCalls(api);
  });

  it("sends no contact number when contact is not wanted, and a blank UHID as none", async () => {
    const { api, user } = await open({ "POST /quality/complaints": { status: 201, body: RECORDED } });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    await waitFor(() => expect(api.to("POST", "/quality/complaints")).toHaveLength(1));
    expect(api.to("POST", "/quality/complaints")[0].body).toMatchObject({ uhid: null, wantsContact: false, contactNumber: null });
    expect(screen.queryByLabelText(/Contact number/)).toBeNull();
  });

  it("asks for at least 10 characters and a 10-digit number", async () => {
    const { api, user } = await open();
    await fill(user, { text: "Too short" });
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    expect(await screen.findByText(/at least 10 characters/)).toBeTruthy();
    await user.type(screen.getByLabelText(/^The complaint/), " now long enough");
    await user.click(screen.getByLabelText("The complainant wants to be contacted"));
    await user.type(screen.getByLabelText(/Contact number/), "12345");
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    expect(await screen.findByText(/Enter a 10-digit number/)).toBeTruthy();
    expect(api.to("POST", "/quality/complaints")).toHaveLength(0);
  });

  it("says in plain words when the server refuses (an unknown UHID is a plain validation error)", async () => {
    const { user } = await open({ "POST /quality/complaints": { status: 422, body: { code: "validation_failed", title: "Check the UHID and try again.", errors: [] } } });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("is offered in the user menu to a holder of quality.complaint.record only, and opens the form", async () => {
    mockApi({ "GET /auth/me": me(CODES), "GET /quality/complaints/lookups": { body: LOOKUPS } });
    const { user } = renderApp({ path: "/" });
    await user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Record a complaint" }));
    expect(await screen.findByRole("heading", { name: "Record a complaint" })).toBeTruthy();
  });

  it("FC-A1: a ward nurse with a unit grant gets the menu place and the page", async () => {
    const unitScoped = me(CODES);
    unitScoped.body.permissions = [{ code: "quality.complaint.record", units: [uuid("a1")] }];
    mockApi({ "GET /auth/me": unitScoped, "GET /quality/complaints/lookups": { body: LOOKUPS } });
    const { user } = renderApp({ path: "/" });
    await user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Record a complaint" }));
    expect(await screen.findByRole("heading", { name: "Record a complaint" })).toBeTruthy();
  });

  it("FC-A4: a refused date is said in plain words", async () => {
    const { user } = await open({ "POST /quality/complaints": { status: 422, body: { code: "feedback_date_not_allowed", title: "x", reason: "FUTURE" } } });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Record complaint" }));
    expect(await screen.findByText("The date on the form cannot be in the future.")).toBeTruthy();
  });

  it("is not offered to anyone else, and the page is closed to them", async () => {
    mockApi({ "GET /auth/me": me(["opd.visit.read"]) });
    const { user, router } = renderApp({ path: "/" });
    await user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    await screen.findByRole("menuitem", { name: "Security" });
    expect(screen.queryByRole("menuitem", { name: "Record a complaint" })).toBeNull();
    await router.navigate("/quality/complaints/new");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Record a complaint" })).toBeNull());
  });
});
