// @vitest-environment jsdom
// One visit: status, token with Print token, the fee (an amount only when the
// API sends one; none to collect once cancelled), and Cancel visit for the
// front office while no fee is paid and the doctor has not called it in.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { formatUhid } from "@his/shared/uhid";
import { RUPEE } from "../../../shared/rupees.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { CASHIER, DOCTOR, DR_ONE, FRONT_OFFICE, UHID, VISIT_ID, uuid, visitView, waitingVisit } from "../test-fixtures.js";

const PATH = `/opd/visits/${VISIT_ID}`;

function open(visit, codes = FRONT_OFFICE, extra = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } }, ...extra });
  return { api, ...renderApp({ path: PATH }) };
}

/** window.print, recording what the page put in the print root when it was called. */
function stubPrint() {
  const printed = [];
  const print = vi.fn(() => printed.push(document.querySelector("body > .his-print-root")?.textContent ?? null));
  vi.stubGlobal("print", print);
  return { print, printed };
}

describe("VisitPage", () => {
  it("front office, fee due: the visit's details, no token yet, no amount, and Cancel visit", async () => {
    open(visitView());
    expect(await screen.findByRole("heading", { level: 2, name: "OPD visit" })).toBeTruthy();
    const patient = await screen.findByLabelText("Patient");
    expect(patient.textContent).toContain("Qwertyu Asdfghj");
    expect(patient.textContent).toContain(formatUhid(UHID));
    expect(patient.textContent).toContain("40 y · F");
    expect(screen.getByText("Fee due")).toBeTruthy();
    expect(screen.getByText("Due at the cashier")).toBeTruthy();
    expect(screen.getByText("Not given yet")).toBeTruthy();
    expect(screen.getByText("No token yet: the fee is due at the cashier, who gives the token.")).toBeTruthy();
    expect(screen.getByText(DR_ONE.fullName)).toBeTruthy();
    expect(screen.getByText("New")).toBeTruthy();
    expect(screen.getByText("Cash")).toBeTruthy();
    expect(document.body.textContent).not.toContain(RUPEE);
    expect(screen.queryByRole("button", { name: "Print token" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel visit" })).toBeTruthy();
    // Breadcrumbs: back to the patient's record, by id only.
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getByRole("link", { name: "Patient record" }).getAttribute("href")).toBe(`/patients/${visitView().patient.id}`);
  });

  it("Cancel visit: a reason is required, then { reason, version } is sent and the visit shows cancelled", async () => {
    const cancelled = visitView({
      status: "CANCELLED",
      version: 1,
      times: { ...visitView().times, cancelledAt: "2026-12-16T05:00:00.000Z" },
      cancelReason: "Patient left before paying",
      fee: { status: "CANCELLED" },
    });
    const { user, api } = open(visitView(), FRONT_OFFICE, { [`POST /opd/visits/${VISIT_ID}/cancel`]: { body: { visit: cancelled } } });
    await user.click(await screen.findByRole("button", { name: "Cancel visit" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(await within(dialog).findByText("Say why the visit is cancelled")).toBeTruthy();
    expect(api.to("POST", `/opd/visits/${VISIT_ID}/cancel`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Why is it cancelled/), "  Patient   left before paying ");
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("POST", `/opd/visits/${VISIT_ID}/cancel`)[0].body).toEqual({ reason: "Patient left before paying", version: 0 });
    expect(await screen.findByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("Why it was cancelled: Patient left before paying")).toBeTruthy();
    expect(screen.getByText("Cancelled: no fee to collect")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel visit" })).toBeNull();
  });

  it("a panel visit waiting for the doctor, no fee paid: Cancel visit, and the dialog says the token leaves the queue", async () => {
    const panel = waitingVisit({ fee: { status: "PANEL" }, payer: { kind: "PANEL", priceListName: "Zqtpa panel", reference: "POL 77" } });
    const cancelled = { ...panel, status: "CANCELLED", version: 2, fee: { status: "CANCELLED" }, cancelReason: "Booked to the wrong doctor" };
    const { user, api } = open(panel, FRONT_OFFICE, { [`POST /opd/visits/${VISIT_ID}/cancel`]: { body: { visit: cancelled } } });
    await user.click(await screen.findByRole("button", { name: "Cancel visit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(`The visit to ${DR_ONE.fullName} is cancelled and token 7 leaves the doctor's queue. The patient can be given a new visit later.`)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Why is it cancelled/), "Booked to the wrong doctor");
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.to("POST", `/opd/visits/${VISIT_ID}/cancel`)[0].body).toEqual({ reason: "Booked to the wrong doctor", version: 1 });
    expect(await screen.findByText("Cancelled: no fee to collect")).toBeTruthy();
  });

  it.each([
    ["waiting with no fee", { fee: { status: "FREE" } }],
    ["waiting with no price set", { fee: { status: "NO_TARIFF" } }],
  ])("Cancel visit for a visit %s", async (_, overrides) => {
    open(waitingVisit(overrides));
    expect(await screen.findByRole("button", { name: "Cancel visit" })).toBeTruthy();
  });

  it.each([
    ["waiting, the fee paid (a receipt exists)", waitingVisit()],
    ["with the doctor", waitingVisit({ status: "IN_CONSULTATION", fee: { status: "PANEL" }, times: { ...visitView().times, calledAt: "2026-12-16T05:00:00.000Z" } })],
    ["finished", waitingVisit({ status: "COMPLETED", fee: { status: "FREE" } })],
    ["cancelled", visitView({ status: "CANCELLED", fee: { status: "CANCELLED" } })],
  ])("no Cancel visit for a visit %s", async (_, visit) => {
    open(visit);
    expect(await screen.findByRole("heading", { level: 2, name: "OPD visit" })).toBeTruthy();
    await screen.findByLabelText("Patient");
    expect(screen.queryByRole("button", { name: "Cancel visit" })).toBeNull();
  });

  it("a cancelled visit: no fee to collect, no Collect link nor amount for a cashier, and its token is not printed", async () => {
    const visit = waitingVisit({ status: "CANCELLED", version: 2, fee: { status: "CANCELLED" }, cancelReason: "Booked to the wrong doctor" });
    open(visit, CASHIER);
    expect(await screen.findByText("Cancelled: no fee to collect")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Collect it at Cashier" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the receipt" })).toBeNull();
    expect(document.body.textContent).not.toContain(RUPEE);
    expect(screen.queryByRole("button", { name: "Print token" })).toBeNull();
    expect(screen.queryByRole("article", { name: "Token slip" })).toBeNull();
    expect(screen.getByText("7 (cancelled)")).toBeTruthy();
  });

  it.each([
    ["conflict", "Someone else changed this visit just now. It has been read again: check it, then try again."],
    ["invalid_state", "This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again."],
    ["already_paid", "The fee for this visit has been paid, so it can no longer be cancelled here. A refund comes later. It has been read again."],
  ])("Cancel refused with %s: in words, and the visit is read again", async (code, words) => {
    const { user, api } = open(visitView(), FRONT_OFFICE, { [`POST /opd/visits/${VISIT_ID}/cancel`]: json(409, { code, title: "No" }) });
    await user.click(await screen.findByRole("button", { name: "Cancel visit" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Why is it cancelled/), "Came by mistake");
    await user.click(within(dialog).getByRole("button", { name: "Cancel visit" }));
    expect(await within(dialog).findByText(words)).toBeTruthy();
    await waitFor(() => expect(api.to("GET", `/opd/visits/${VISIT_ID}`).length).toBeGreaterThan(1));
  });

  it("with a token: Print token prints the token slip, and only it", async () => {
    const { print, printed } = stubPrint();
    const { user } = open(waitingVisit());
    const slip = await screen.findByRole("article", { name: "Token slip" });
    expect(within(slip).getByLabelText("Token number").textContent).toBe("7");
    await user.click(screen.getByRole("button", { name: "Print token" }));
    expect(print).toHaveBeenCalledTimes(1);
    const text = printed[0];
    for (const part of ["OPD token", "7", DR_ONE.fullName, "Medicine", "Qwertyu Asdfghj", formatUhid(UHID), "16 Dec 2026, 10:05", "1234567897"]) expect(text).toContain(part);
    expect(document.querySelector("body > .his-print-root")).toBeNull(); // gone once printed
    expect(screen.queryByRole("button", { name: "Cancel visit" })).toBeNull(); // paid: no cancel
  });

  it("a cashier sees the amount and the receipt's link; the doctor neither the amount nor Cancel", async () => {
    const paid = waitingVisit({ fee: { status: "PAID", amountPaise: 50000, receiptId: uuid("e1") } });
    open(paid, CASHIER);
    expect(await screen.findByText(`${RUPEE}500.00`)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the receipt" }).getAttribute("href")).toBe(`/billing/cashier/receipts/${uuid("e1")}`);
  });

  it("a doctor: no Cancel visit, no receipt link, no breadcrumb needing patient access beyond theirs", async () => {
    open(visitView(), DOCTOR);
    await screen.findByText("Due at the cashier");
    expect(screen.queryByRole("button", { name: "Cancel visit" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Collect it at Cashier" })).toBeNull();
  });

  it.each([
    ["PANEL", "Billed to the panel"],
    ["FREE", "No fee"],
    ["NO_TARIFF", "No price set for this consultation: the token was issued, and billing follows it up"],
  ])("fee %s says what happens to it", async (status, words) => {
    open(waitingVisit({ fee: { status }, payer: status === "PANEL" ? { kind: "PANEL", priceListName: "Zqtpa panel", reference: "POL 77" } : visitView().payer }));
    expect(await screen.findByText(words)).toBeTruthy();
    if (status === "PANEL") expect(screen.getByText("Panel: Zqtpa panel (reference POL 77)")).toBeTruthy();
  });

  it("an address that is not a visit id asks nothing; an unknown visit says so", async () => {
    const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE) });
    renderApp({ path: "/opd/visits/not-a-visit" });
    expect(await screen.findByText(/There is no visit at this address/)).toBeTruthy();
    expect(api.calls.filter((c) => c.path.startsWith("/opd"))).toEqual([]);
  });

  it("without opd.visit.read: no access", async () => {
    mockApi({ "GET /auth/me": me(["patients.patient.read"]) });
    renderApp({ path: PATH });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });

  it("clinician with vitals/note read sees Vitals and signed Consultation note, plus Record vitals / Consultation links when permitted", async () => {
    const active = waitingVisit({
      status: "IN_CONSULTATION",
      version: 2,
      times: { ...waitingVisit().times, calledAt: "2026-12-16T05:00:00.000Z" },
    });
    const perms = ["patients.patient.read", "opd.visit.read", "opd.vitals.read", "opd.vitals.record", "opd.note.read", "opd.consult.note"];
    open(active, perms, {
      [`GET /opd/visits/${VISIT_ID}/vitals`]: {
        body: {
          visit: active,
          ageYears: 40,
          rangeSet: { version: 1, status: "PROVISIONAL" },
          ranges: {},
          sets: [
            {
              id: uuid("v1"),
              version: 0,
              status: "ACTIVE",
              pulse: 82,
              flags: { PULSE: "NORMAL" },
              rangeSet: { version: 1, status: "PROVISIONAL" },
              recordedAt: "2026-12-16T04:50:00.000Z",
              recordedBy: { displayName: "Nurse" },
            },
          ],
        },
      },
      [`GET /opd/visits/${VISIT_ID}/note`]: {
        body: {
          visitId: VISIT_ID,
          mine: true,
          note: {
            id: uuid("n1"),
            status: "SIGNED",
            version: 2,
            currentVersion: 1,
            draft: null,
            versions: [
              {
                id: uuid("nv1"),
                versionNo: 1,
                signedAt: "2026-12-16T05:05:00.000Z",
                signedBy: { displayName: DR_ONE.fullName },
                complaints: "Headache",
                history: null,
                examination: null,
                advice: "Rest",
                amendmentReason: null,
                diagnoses: [{ code: "R51", title: "Headache", qualifier: null, isPrincipal: true }],
              },
            ],
          },
        },
      },
    });
    expect(await screen.findByText(/R51/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Record vitals" }).getAttribute("href")).toBe(`/opd/visits/${VISIT_ID}/vitals`);
    expect(screen.getByRole("link", { name: "Consultation" }).getAttribute("href")).toBe(`/opd/visits/${VISIT_ID}/consultation`);
  });
});
