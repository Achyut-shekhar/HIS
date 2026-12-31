// @vitest-environment jsdom
// Training of one person (/workforce/training/people/:staffId): reached from Training due and a session's attendees by a login without hr.staff.read (the
// nursing superintendent). Same fake API as the other training tests (contract paths only, schema-validated answers).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ANITA, answers, attendeeOf, BLS, completionOf, courseOf, dueCourse, FIRE, sessionFull, strictApi, uuid } from "./training.fixtures.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const NURSING_SUP = ["hr.training.read", "hr.training.manage", "hr.renewal.read"];
const PATH = `GET /hr/staff/${ANITA.id}/training`;
const training = (youCan = true) =>
  answers.staffTraining({ staff: ANITA, due: [dueCourse(FIRE, "DUE")], completions: [completionOf()], sessions: [], youCan: { recordCertificate: youCan } });

describe("Training of one person", () => {
  it("opens from a name in Training due, records a certificate with one Idempotency-Key, and shows no staff-record link without hr.staff.read", async () => {
    const api = strictApi({
      "GET /auth/me": me(NURSING_SUP),
      "GET /hr/training/courses?includeInactive=false": answers.courses([courseOf(BLS), courseOf(FIRE)]),
      "GET /hr/training/lookups": { body: { designations: [], departments: [] } },
      "POST /hr/training/due/search": answers.due([{ ...dueCourse(FIRE, "DUE"), staff: ANITA }]),
      [PATH]: training(),
      "POST /hr/training/completions": answers.completion(completionOf({ id: uuid("d03"), source: "EXTERNAL" }), 201),
    });
    const { user } = renderApp({ path: "/workforce/training/due" });
    await user.click(await screen.findByRole("link", { name: "Zq Anita Rawat (EMP-9001)" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Training of Zq Anita Rawat" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).querySelector('a[href="/workforce/training/due"]')?.textContent).toBe("Training due");
    expect(screen.getByText(/EMP-9001, Staff Nurse, Nursing/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open the staff record" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Record a certificate" }));
    const dialog = await screen.findByRole("dialog", { name: "Record a certificate" });
    await within(dialog).findByRole("option", { name: "Fire safety" });
    await user.selectOptions(within(dialog).getByLabelText(/^Course/), uuid("c02"));
    await user.type(within(dialog).getByLabelText(/^Completed on/), "2026-12-01");
    await user.type(within(dialog).getByLabelText(/^Issued by/), "Zq Institute");
    await user.type(within(dialog).getByLabelText(/^Certificate number/), "C-99");
    await user.click(within(dialog).getByRole("button", { name: "Record certificate" }));
    await waitFor(() => expect(api.to("POST", "/hr/training/completions")).toHaveLength(1));
    const [post] = api.to("POST", "/hr/training/completions");
    expect(post.body).toEqual({ staffId: ANITA.id, courseId: uuid("c02"), completedOn: "2026-12-01", issuer: "Zq Institute", certificateNo: "C-99" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    api.check();
  });

  it("links the attendees of a session to their training", async () => {
    strictApi({
      "GET /auth/me": me(["hr.training.read"]),
      [`GET /hr/training/sessions/${uuid("5e1")}`]: answers.session(sessionFull({ id: uuid("5e1"), attendees: [attendeeOf(ANITA)] })),
    });
    renderApp({ path: `/workforce/training/sessions/${uuid("5e1")}` });
    const link = await screen.findByRole("link", { name: "Zq Anita Rawat (EMP-9001)" });
    expect(link.getAttribute("href")).toBe(`/workforce/training/people/${ANITA.id}`);
  });

  it("offers the staff record only to hr.staff.read, and no certificate to a reader", async () => {
    mockApi({ "GET /auth/me": me(["hr.training.read", "hr.staff.read"]), [PATH]: training(false) });
    renderApp({ path: `/workforce/training/people/${ANITA.id}` });
    expect((await screen.findByRole("link", { name: "Open the staff record" })).getAttribute("href")).toBe(`/admin/staff/${ANITA.id}`);
    expect(screen.queryByRole("button", { name: "Record a certificate" })).toBeNull();
  });

  it("says in plain words when the person is not found or outside the user's scope", async () => {
    mockApi({ "GET /auth/me": me(NURSING_SUP), [PATH]: { status: 404, body: { code: "not_found", title: "Not found" } } });
    renderApp({ path: `/workforce/training/people/${ANITA.id}` });
    expect(await screen.findByText("This person's training was not found, or is outside what you can see.")).toBeTruthy();
  });

  it("offers no Record a certificate on one's own record", async () => {
    mockApi({ "GET /auth/me": me(NURSING_SUP, { staffId: ANITA.id }), [PATH]: training(true) });
    renderApp({ path: `/workforce/training/people/${ANITA.id}` });
    expect(await screen.findByText(/This is your own record/)).toBeTruthy();
    await screen.findByRole("table", { name: "Mandatory courses" });
    expect(screen.queryByRole("button", { name: "Record a certificate" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Void/ })).toBeNull();
  });

  it("turns a login without hr.training.read away", async () => {
    const api = mockApi({ "GET /auth/me": me(["hr.staff.read"]) });
    renderApp({ path: `/workforce/training/people/${ANITA.id}` });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
    expect(api.calls.some((c) => c.path.endsWith("/training"))).toBe(false);
  });
});
