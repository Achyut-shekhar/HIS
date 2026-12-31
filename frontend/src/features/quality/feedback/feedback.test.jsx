// @vitest-environment jsdom
// The feedback actions of slice 35 on the visit page and the discharge tab: the status line, Feedback slip (link, QR print, replay without a link) and Paper feedback
// form. The API is faked at fetch() and answers ONLY the routes of the header of shared/src/contracts/feedback.js (any other /quality call fails the test); every
// request body is checked with the shared request schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { linkRequest, paperRequest, sourceRequest } from "@his/shared/contracts/feedback";
import { addDays } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { chart } from "../../inpatient/chart/chart-fixtures.js";
import { ADMISSION_ID, discharge } from "../../inpatient/discharge/discharge-fixtures.js";
import { FRONT_OFFICE, UHID, VISIT_ID, visitView } from "../../opd/test-fixtures.js";
import { SLIP_CODES, TODAY, TOKEN, URL_TEXT, link, paper, status } from "./feedback-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/feedback.js"), "utf8").replace(/[ \t]+/g, " ");
const inHeader = (c) => HEADER.includes(`// ${c.method} ${c.path} `);
function noStrangeCalls(api) {
  for (const c of api.calls.filter((x) => x.path.startsWith("/quality/"))) expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/feedback.js`).toBe(true);
}
const STATUS = "POST /quality/feedback/sources/status";
const OPD = { kind: "OPD_VISIT", encounterId: VISIT_ID };
const completed = () => visitView({ status: "COMPLETED", token: "7", fee: { status: "PAID" } });

function stubPrint() {
  const printed = [];
  const print = vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.innerHTML ?? null));
  vi.stubGlobal("print", print);
  return { print, printed };
}
function openVisit(statusBody, { codes = [...FRONT_OFFICE, ...SLIP_CODES], visit = completed(), routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } }, [STATUS]: { body: statusBody }, ...routes });
  return { api, ...renderApp({ path: `/opd/visits/${VISIT_ID}` }) };
}

describe("the Feedback card on a completed visit", () => {
  it("reads the status for the visit and shows the line and both buttons", async () => {
    const { api } = openVisit(status());
    const card = await screen.findByLabelText("Feedback");
    expect(await within(card).findByText(/No feedback yet. A slip can be printed until/)).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Feedback slip" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Paper feedback form" })).toBeTruthy();
    expect(() => sourceRequest.parse(api.to("POST", "/quality/feedback/sources/status")[0].body)).not.toThrow();
    expect(api.to("POST", "/quality/feedback/sources/status")[0].body).toEqual({ source: OPD });
    noStrangeCalls(api);
  });

  it("is not shown without quality.feedback.slip, and asks nothing", async () => {
    const { api } = openVisit(status(), { codes: FRONT_OFFICE });
    await screen.findByRole("heading", { level: 2, name: "OPD visit" });
    await screen.findByText("Fee");
    expect(screen.queryByLabelText("Feedback")).toBeNull();
    expect(api.calls.filter((c) => c.path.startsWith("/quality/"))).toHaveLength(0);
  });

  it("is not shown for a visit that is not completed", async () => {
    const { api } = openVisit(status(), { visit: visitView() });
    await screen.findByRole("heading", { level: 2, name: "OPD visit" });
    await screen.findByText("Fee");
    expect(screen.queryByLabelText("Feedback")).toBeNull();
    expect(api.calls.filter((c) => c.path.startsWith("/quality/"))).toHaveLength(0);
  });

  it("says Feedback received on a date, with no buttons", async () => {
    openVisit(status({ state: "ANSWERED", canPrint: false, canEnterPaper: false, response: { channel: "PAPER", receivedOn: TODAY }, refusal: "ALREADY_ANSWERED", lastSlipDay: null }));
    const card = await screen.findByLabelText("Feedback");
    expect(await within(card).findByText(/Feedback received on .*\(paper form\)\./)).toBeTruthy();
    expect(within(card).queryAllByRole("button")).toHaveLength(0);
  });

  it("says Slip printed, valid until, and offers both buttons again", async () => {
    openVisit(status({ state: "OPEN_LINK", openLinkExpiresOn: addDays(TODAY, 9) }));
    const card = await screen.findByLabelText("Feedback");
    expect(await within(card).findByText(/Slip printed, valid until/)).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Feedback slip" })).toBeTruthy();
  });

  it("gives the reason when no slip can be made, and no buttons", async () => {
    openVisit(status({ state: "NOT_ELIGIBLE", canPrint: false, canEnterPaper: false, refusal: "WINDOW_PASSED", lastSlipDay: null }));
    const card = await screen.findByLabelText("Feedback");
    expect(await within(card).findByText(/up to 7 days after/)).toBeTruthy();
    expect(within(card).queryAllByRole("button")).toHaveLength(0);
  });

  it("Feedback slip: sends a checked body with an Idempotency-Key, prints the slip with the QR and the link, and no patient data", async () => {
    const { print, printed } = stubPrint();
    const { api, user } = openVisit(status(), { routes: { "POST /quality/feedback/links": { status: 201, body: link() } } });
    await user.click(await screen.findByRole("button", { name: "Feedback slip" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const call = api.to("POST", "/quality/feedback/links")[0];
    expect(linkRequest.parse(call.body)).toEqual({ source: OPD });
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(call)).not.toContain(TOKEN);
    const html = printed[0];
    expect(html).toContain("How was your visit?");
    expect(html).toContain("Medicine");
    expect(html).toContain("<svg");
    expect(html).toContain(URL_TEXT);
    expect(html).toMatch(/This link works once, until .*\. You do not need to give your name\./);
    expect(html).toContain("If you cannot use the link, ask for a paper form at the front desk.");
    for (const forbidden of ["Qwertyu", "Asdfghj", UHID, "Zqone"]) expect(html).not.toContain(forbidden);
    // the link is dropped once printed: nothing is left in the page
    await waitFor(() => expect(document.querySelector("body > .his-print-root")).toBeNull());
    expect(document.body.textContent).not.toContain(TOKEN);
    noStrangeCalls(api);
  });

  it("a repeated request answers no link: it says to print again, prints nothing, and the next press makes a new slip with a new key", async () => {
    const { print } = stubPrint();
    const { api, user } = openVisit(status(), {
      routes: { "POST /quality/feedback/links": [{ status: 201, body: link({ url: null }) }, { status: 201, body: link() }] },
    });
    await user.click(await screen.findByRole("button", { name: "Feedback slip" }));
    expect(await screen.findByText(/Press Feedback slip to print a new one/)).toBeTruthy();
    expect(print).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Feedback slip" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const [a, b] = api.to("POST", "/quality/feedback/links");
    expect(a.headers["Idempotency-Key"]).not.toBe(b.headers["Idempotency-Key"]);
    expect(screen.queryByText(/Press Feedback slip to print a new one/)).toBeNull();
  });

  it("says in plain words when the slip is refused", async () => {
    const { user } = openVisit(status(), { routes: { "POST /quality/feedback/links": { status: 409, body: { code: "feedback_already_received", title: "x" } } } });
    await user.click(await screen.findByRole("button", { name: "Feedback slip" }));
    expect(await screen.findByText(/has been answered already, so it gets no slip and no paper form/)).toBeTruthy();
  });
});

describe("Paper feedback form", () => {
  const openForm = async (routes = {}) => {
    const out = openVisit(status(), { routes });
    await out.user.click(await screen.findByRole("button", { name: "Paper feedback form" }));
    return { ...out, dialog: await screen.findByRole("dialog") };
  };

  it("asks for the overall score first, then sends a checked body with an Idempotency-Key and shows the complaint number", async () => {
    const { api, user, dialog } = await openForm({ "POST /quality/feedback/paper": { status: 201, body: paper({ complaintNumber: "CP-2627-000001" }) } });
    expect(within(dialog).getByLabelText(/Date on the form/).value).toBe(TODAY);
    // the aspects of a visit only
    for (const name of ["Doctor's care", "Waiting time", "Front desk and billing", "Cleanliness"]) expect(within(dialog).getByLabelText(new RegExp(name))).toBeTruthy();
    expect(within(dialog).queryByLabelText(/Nursing care/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText(/Choose how it was overall/)).toBeTruthy();
    expect(api.to("POST", "/quality/feedback/paper")).toHaveLength(0);
    await user.click(within(dialog).getByLabelText("1 Very poor"));
    await user.selectOptions(within(dialog).getByLabelText(/Waiting time/), "2");
    await user.type(within(dialog).getByLabelText(/^Comment/), "Waited long");
    await user.click(within(dialog).getByLabelText("The patient wants to make a complaint"));
    await user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText(/Write what the complaint is about/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^The complaint/), "The doctor did not examine me properly");
    await user.click(within(dialog).getByLabelText("The patient may be contacted about this"));
    await user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText(/A complaint was opened: CP-2627-000001/)).toBeTruthy();
    const call = api.to("POST", "/quality/feedback/paper")[0];
    expect(paperRequest.parse(call.body)).toEqual({
      source: OPD,
      receivedOn: TODAY,
      answers: { overall: 1, aspects: { waitingTime: 2 }, comment: "Waited long", wantsContact: true, complaint: true, complaintText: "The doctor did not examine me properly" },
    });
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    noStrangeCalls(api);
  });

  it("says in plain words when the date is refused", async () => {
    const { user, dialog } = await openForm({ "POST /quality/feedback/paper": { status: 422, body: { code: "feedback_date_not_allowed", title: "x", reason: "TOO_OLD" } } });
    await user.click(within(dialog).getByLabelText("4 Good"));
    await user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText("The form is more than 30 days old, so it cannot be entered.")).toBeTruthy();
  });

  it("FC-M1: the earliest date is the visit's own day, and an earlier date is refused before anything is sent", async () => {
    const seen = addDays(TODAY, -3);
    const out = openVisit(status({ lastSlipDay: addDays(seen, 7) }));
    await out.user.click(await screen.findByRole("button", { name: "Paper feedback form" }));
    const dialog = await screen.findByRole("dialog");
    const date = within(dialog).getByLabelText(/Date on the form/);
    expect(date.min).toBe(seen);
    await out.user.clear(date);
    await out.user.type(date, addDays(seen, -2));
    await out.user.click(within(dialog).getByLabelText("4 Good"));
    await out.user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText("The date on the form cannot be before the visit or the end of the stay.")).toBeTruthy();
    expect(out.api.to("POST", "/quality/feedback/paper")).toHaveLength(0);
  });

  it("FC-M1: the server's BEFORE_SERVICE reason is said in plain words", async () => {
    const { user, dialog } = await openForm({ "POST /quality/feedback/paper": { status: 422, body: { code: "feedback_date_not_allowed", title: "x", reason: "BEFORE_SERVICE" } } });
    await user.click(within(dialog).getByLabelText("4 Good"));
    await user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText("The date on the form cannot be before the visit or the end of the stay.")).toBeTruthy();
  });

  it("refuses a date in the future before anything is sent", async () => {
    const { api, user, dialog } = await openForm();
    const date = within(dialog).getByLabelText(/Date on the form/);
    await user.clear(date);
    await user.type(date, addDays(TODAY, 1));
    await user.click(within(dialog).getByLabelText("4 Good"));
    await user.click(within(dialog).getByRole("button", { name: "Save paper form" }));
    expect(await within(dialog).findByText("The date on the form cannot be in the future.")).toBeTruthy();
    expect(api.to("POST", "/quality/feedback/paper")).toHaveLength(0);
  });
});

describe("the Feedback card on the discharge tab", () => {
  const AT = `/inpatient/admissions/${ADMISSION_ID}`;
  async function openTab(state, codes = ["inpatient.discharge.read", "inpatient.chart.read", "inpatient.admission.read", ...SLIP_CODES]) {
    const api = mockApi({
      "GET /auth/me": me(codes),
      [`GET ${AT}/chart`]: { body: { chart: chart() } },
      [`GET ${AT}/discharge`]: { body: discharge({ status: state }) },
      [STATUS]: { body: status({ kind: "DISCHARGE" }) },
    });
    const utils = renderApp({ path: `${AT}/chart` });
    await utils.user.click(await screen.findByRole("tab", { name: "Discharge" }));
    await screen.findByLabelText("Readiness");
    return { api, ...utils };
  }

  it("for an ended stay: asks about the stay and shows the card", async () => {
    const { api } = await openTab("ENDED");
    expect(await screen.findByLabelText("Feedback")).toBeTruthy();
    expect(api.to("POST", "/quality/feedback/sources/status")[0].body).toEqual({ source: { kind: "DISCHARGE", admissionId: ADMISSION_ID } });
    expect(screen.getByRole("button", { name: "Feedback slip" })).toBeTruthy();
    noStrangeCalls(api);
  });

  it("not for a stay still in the ward", async () => {
    const a = await openTab("IN_WARD");
    expect(screen.queryByLabelText("Feedback")).toBeNull();
    expect(a.api.calls.filter((c) => c.path.startsWith("/quality/"))).toHaveLength(0);
  });
});

describe("FC-A2: the Feedback card on the Discharge page of the admission desk", () => {
  async function openPage(state) {
    const api = mockApi({
      "GET /auth/me": me(["inpatient.discharge.read", ...SLIP_CODES]),
      [`GET /inpatient/admissions/${ADMISSION_ID}/discharge`]: { body: discharge({ status: state }) },
      [STATUS]: { body: status({ kind: "DISCHARGE" }) },
    });
    renderApp({ path: `/inpatient/discharges/${ADMISSION_ID}` });
    await screen.findByLabelText("Patient");
    return api;
  }
  it("shows the card for an ended stay, without the chart", async () => {
    const api = await openPage("ENDED");
    expect(await screen.findByLabelText("Feedback")).toBeTruthy();
    expect(api.to("POST", "/quality/feedback/sources/status")[0].body).toEqual({ source: { kind: "DISCHARGE", admissionId: ADMISSION_ID } });
  });
  it("not for a stay still in the ward", async () => {
    const api = await openPage("IN_WARD");
    expect(screen.queryByLabelText("Feedback")).toBeNull();
    expect(api.calls.filter((c) => c.path.startsWith("/quality/"))).toHaveLength(0);
  });
});
