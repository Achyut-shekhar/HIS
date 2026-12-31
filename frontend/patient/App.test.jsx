// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submitRequest } from "@his/shared/contracts/patient-feedback";
import { App } from "./App.jsx";

const TOKEN = "A".repeat(43);
const OPEN = { state: "OPEN", kind: "OPD_VISIT", departmentName: "Medicine", serviceDate: "2026-12-20", expiresOn: "2027-01-03", aspects: [
  { key: "doctorCare", label: "Doctor's care" }, { key: "waitingTime", label: "Waiting time" }, { key: "frontDesk", label: "Front desk and billing" }, { key: "cleanliness", label: "Cleanliness" },
] };

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
let calls;
let events;

/** A fake server that knows only the two /papi routes: any other path fails the test. */
function fakeServer({ open = () => json(200, OPEN), submit = () => json(201, { complaintNumber: null }) } = {}) {
  calls = [];
  vi.stubGlobal("fetch", async (url, init) => {
    events.push("fetch");
    const path = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ path, method: init?.method, body, init });
    if (path === "/papi/v1/feedback/open" && init.method === "POST") return open(body);
    if (path === "/papi/v1/feedback/submit" && init.method === "POST") return submit(body);
    throw new Error(`unexpected call to ${path}`);
  });
}

beforeEach(() => {
  events = [];
  window.history.replaceState(null, "", `/#t=${TOKEN}`);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("patient page: the token", () => {
  it("removes the fragment from the address bar before the first call and keeps it only in the request body", async () => {
    const spy = vi.spyOn(window.history, "replaceState").mockImplementation((...a) => {
      events.push("replaceState");
      window.history.constructor.prototype.replaceState.apply(window.history, a);
    });
    fakeServer();
    render(<App />);
    await screen.findByText("How was your visit?");
    expect(spy).toHaveBeenCalled();
    expect(events.indexOf("replaceState")).toBeLessThan(events.indexOf("fetch"));
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
    for (const c of calls) {
      expect(c.path).not.toContain(TOKEN);
      expect(JSON.stringify(c.init.headers)).not.toContain(TOKEN);
      expect(c.init.credentials).toBe("omit");
    }
    expect(calls[0].body).toEqual({ token: TOKEN });
  });

  it("writes no storage and no cookie", async () => {
    fakeServer();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("radio", { name: "5, Very good" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Thank you for your feedback.");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("is not valid without a token, with no call at all", async () => {
    window.history.replaceState(null, "", "/");
    fakeServer();
    render(<App />);
    await screen.findByText("This link is not valid.");
    expect(calls).toHaveLength(0);
  });

  it("is not valid for a token of the wrong shape, with no call", async () => {
    window.history.replaceState(null, "", "/#t=short");
    fakeServer();
    render(<App />);
    await screen.findByText("This link is not valid.");
    expect(calls).toHaveLength(0);
    expect(window.location.hash).toBe("");
  });
});

describe("patient page: states", () => {
  it.each([
    ["an unknown link (404)", () => json(404, { code: "feedback_link_not_found" }), "This link is not valid."],
    ["a used link", () => json(200, { ...OPEN, state: "ANSWERED" }), "This link has already been used. Thank you."],
    ["an expired link", () => json(200, { ...OPEN, state: "EXPIRED" }), "This link has expired."],
  ])("shows %s", async (_n, open, text) => {
    fakeServer({ open });
    render(<App />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("shows the form for an open link: the aspects, the heading, no patient data", async () => {
    fakeServer();
    render(<App />);
    await screen.findByText("How was your visit?");
    expect(screen.getByText(/Medicine/)).toBeTruthy();
    for (const l of ["Very poor", "Poor", "Fair", "Good", "Very good"]) expect(screen.getByRole("radio", { name: new RegExp(l) })).toBeTruthy();
    for (const a of OPEN.aspects) expect(screen.getByRole("radiogroup", { name: a.label })).toBeTruthy();
    expect(screen.getByText("May we contact you about this?")).toBeTruthy();
    expect(screen.getByLabelText("I want to make a complaint")).toBeTruthy();
  });

  it("uses the heading of a stay", async () => {
    fakeServer({ open: () => json(200, { ...OPEN, kind: "DISCHARGE", aspects: [{ key: "food", label: "Food" }] }) });
    render(<App />);
    expect(await screen.findByText("How was your stay?")).toBeTruthy();
  });

  it("says so when the hospital cannot be reached or the limit is hit", async () => {
    fakeServer({ open: () => json(429, { code: "rate_limited" }) });
    render(<App />);
    expect(await screen.findByText(/Too many tries/)).toBeTruthy();
  });
});

describe("patient page: sending", () => {
  it("needs the overall score", async () => {
    fakeServer();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Please choose how it was overall.");
    expect(calls).toHaveLength(1);
  });

  it("sends answers that match the shared contract and shows the thank-you page without a number", async () => {
    fakeServer();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("radio", { name: "4, Good" }));
    await user.click(screen.getByRole("radio", { name: "Doctor's care: 5 of 5" }));
    await user.type(screen.getByLabelText(/Anything else/), "  Kind staff ");
    await user.click(screen.getByRole("radio", { name: "Yes" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Thank you for your feedback.");
    const sent = calls.at(-1);
    expect(sent.path).toBe("/papi/v1/feedback/submit");
    expect(sent.body).toEqual({
      token: TOKEN,
      answers: { overall: 4, aspects: { doctorCare: 5 }, comment: "Kind staff", wantsContact: true, complaint: false, complaintText: null },
    });
    expect(submitRequest.safeParse(sent.body).success).toBe(true);
    expect(screen.queryByText(/complaint number/)).toBeNull();
  });

  it("sends the complaint and shows its number", async () => {
    fakeServer({ submit: () => json(201, { complaintNumber: "CP-2627-000012" }) });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("radio", { name: "1, Very poor" }));
    await user.click(screen.getByLabelText("I want to make a complaint"));
    await user.type(screen.getByLabelText("Please tell us what went wrong"), "We waited three hours.");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("CP-2627-000012")).toBeTruthy();
    const sent = calls.at(-1).body;
    expect(sent.answers).toMatchObject({ overall: 1, complaint: true, complaintText: "We waited three hours.", wantsContact: false, comment: null, aspects: {} });
    expect(submitRequest.safeParse(sent).success).toBe(true);
  });

  it("does not send a complaint text that is too short", async () => {
    fakeServer();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("radio", { name: "2, Poor" }));
    await user.click(screen.getByLabelText("I want to make a complaint"));
    await user.type(screen.getByLabelText("Please tell us what went wrong"), "bad");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Please write at least 10 characters about your complaint.");
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["feedback_already_answered", 409, "This link has already been used. Thank you."],
    ["feedback_link_expired", 409, "This link has expired."],
    ["feedback_link_not_found", 404, "This link is not valid."],
  ])("moves to the state for %s", async (code, status, text) => {
    fakeServer({ submit: () => json(status, { code }) });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("radio", { name: "3, Fair" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it("keeps the form and says to wait on a rate limit", async () => {
    fakeServer({ submit: () => json(429, { code: "rate_limited" }) });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("How was your visit?");
    await user.click(screen.getByRole("radio", { name: "3, Fair" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Too many tries/));
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("fails a fake that is asked for any other path", async () => {
    fakeServer();
    await expect(fetch("/api/v1/anything", { method: "POST", body: "{}" })).rejects.toThrow(/unexpected call/);
  });
});
