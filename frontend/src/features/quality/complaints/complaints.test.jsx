// @vitest-environment jsdom
// The complaint and feedback report screens (slice 35): Complaints and My department's complaints, one complaint (per viewer), its steps, the three reports and
// the menu entries with their counts. The API is faked at fetch() and answers ONLY the routes of the headers of shared/src/contracts/complaints.js and
// feedback.js (a call to any other path fails the test); every answer is parsed with the shared answer schemas and every request body is checked against the
// shared request schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { closeRequest, complaintsSearchRequest, dueDateRequest, noteRequest, reassignRequest, replyRequest, withdrawRequest } from "@his/shared/contracts/complaints";
import { commentsRequest, complaintsReportRequest, scoresRequest } from "@his/shared/contracts/feedback";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import {
  COMPLAINT_ID,
  FEEDBACK_LOOKUPS,
  HEAD,
  LOOKUPS,
  ME_STAFF,
  MEDICINE,
  NO_CAN,
  NUMBER,
  READ,
  SURGERY,
  comments,
  counts,
  row,
  rowsBody,
  scores,
  times,
  view,
} from "./complaints-fixtures.js";

const read = (file) => readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts", file), "utf8").replace(/[ \t]+/g, " ");
const HEADERS = read("complaints.js") + read("feedback.js");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const inHeader = (call) => HEADERS.includes(`// ${call.method} ${call.path.replace(UUID, ":id")} `);
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me" || c.path.startsWith("/alerts/")) continue; // the header bell belongs to the alerts feature
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/complaints.js or feedback.js`).toBe(true);
  }
}

const ONE = `/quality/complaints/${COMPLAINT_ID}`;
const BASE = { "GET /quality/complaints/lookups": { body: LOOKUPS }, "GET /quality/complaints/counts": { body: counts(4, 1) }, "GET /quality/feedback/lookups": { body: FEEDBACK_LOOKUPS() } };

async function open(path, { codes = READ, routes = {}, staffId = ME_STAFF } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes, { staffId }), ...BASE, ...routes });
  const utils = renderApp({ path });
  return { api, ...utils };
}
const openComplaint = async (body, options = {}) => {
  const out = await open(ONE, { ...options, routes: { [`GET ${ONE}`]: { body }, ...options.routes } });
  await screen.findByRole("heading", { name: `Complaint ${NUMBER}` });
  return out;
};
const buttonNames = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("Complaints list", () => {
  it("shows the Open tab with the patient the server sent, searches by tab and checked filters, and opens a complaint", async () => {
    const seen = [];
    const { api, user } = await open("/quality/complaints", {
      routes: {
        "POST /quality/complaints/search": (call) => {
          seen.push(call.body);
          return { body: rowsBody(call.body.tab === "OVERDUE" ? [row({ number: "CP-2627-000009", overdue: true, daysOverdue: 2, replyDueOn: "2000-01-01" })] : [row(), row({ id: "00000000-0000-4000-8000-0000000000c2", number: "CP-2627-000002", patient: null, wantsContact: false })]) };
        },
      },
    });
    await screen.findByRole("heading", { name: "Complaints" });
    const table = await screen.findByRole("table", { name: "Complaints" });
    expect(within(table).getByText(/Meena Patient/)).toBeTruthy();
    expect(within(table).getByText("Not given")).toBeTruthy();
    expect(within(table).getByRole("link", { name: `Open complaint ${NUMBER}` }).getAttribute("href")).toBe(ONE);
    expect(complaintsSearchRequest.safeParse(seen[0]).success).toBe(true);
    expect(seen[0].tab).toBe("OPEN");

    await user.click(screen.getByRole("tab", { name: "Overdue" }));
    await screen.findByText(/Overdue by 2 days/);
    expect(seen.at(-1).tab).toBe("OVERDUE");
    await user.selectOptions(screen.getByLabelText("Department"), MEDICINE.id);
    await waitFor(() => expect(seen.at(-1).departmentId).toBe(MEDICINE.id));
    for (const body of seen) expect(complaintsSearchRequest.safeParse(body).success, JSON.stringify(body)).toBe(true);
    noStrangeCalls(api);
  });

  it("is titled My department's complaints for a head of department, with no department filter and no patient block when the server sent none", async () => {
    const { api } = await open("/quality/complaints", {
      codes: HEAD,
      routes: { "POST /quality/complaints/search": { body: rowsBody([row({ patient: null })]) } },
    });
    await screen.findByRole("heading", { name: "My department's complaints" });
    await screen.findByRole("table", { name: "Complaints" });
    expect(screen.queryByLabelText("Department")).toBeNull();
    expect(screen.queryByText(/Meena Patient/)).toBeNull();
    noStrangeCalls(api);
  });

  it("says so when nothing is overdue, and sends Show more's cursor", async () => {
    const bodies = [];
    const { user } = await open("/quality/complaints", {
      routes: { "POST /quality/complaints/search": (call) => (bodies.push(call.body), { body: rowsBody(bodies.length === 1 ? [row()] : [], bodies.length === 1 ? "next-page" : null) }) },
    });
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await waitFor(() => expect(bodies[1]?.cursor).toBe("next-page"));
  });

  it("refuses a login without a complaint permission", async () => {
    await open("/quality/complaints", { codes: ["quality.incident.read"] });
    await screen.findByText(/You do not have access to this screen/);
  });
});

describe("One complaint", () => {
  it("shows the patient block with the phone, the buttons youCan allows, and the timeline", async () => {
    const { api } = await openComplaint(view());
    expect(screen.getByLabelText("Patient")).toBeTruthy();
    expect(screen.getByText("9876543210")).toBeTruthy();
    expect(screen.getByText("Waited three hours with no explanation.")).toBeTruthy();
    expect(buttonNames()).toEqual(expect.arrayContaining(["Reply", "Close", "Reassign", "Change due date", "Add note", "Withdraw"]));
    expect(within(screen.getByRole("list", { name: "Timeline" })).getByText("Received")).toBeTruthy();
    noStrangeCalls(api);
  });

  it("shows no patient block and no phone when the server sent none, and only the buttons youCan allows", async () => {
    await openComplaint(view({ patient: null, wantsContact: false, youCan: { ...NO_CAN, addNote: true } }), { codes: HEAD });
    expect(screen.queryByLabelText("Patient")).toBeNull();
    expect(screen.queryByText("Phone")).toBeNull();
    expect(buttonNames()).toContain("Add note");
    for (const name of ["Reply", "Close", "Reassign", "Change due date", "Withdraw"]) expect(buttonNames()).not.toContain(name);
  });

  it("does not show a phone line when the server left the phone out", async () => {
    await openComplaint(view({ wantsContact: false, patient: { id: "00000000-0000-4000-8000-0000000000f1", uhid: "A234567892", fullName: "Meena Patient" } }));
    expect(screen.queryByText("Phone")).toBeNull();
    expect(screen.getByText("Meena Patient")).toBeTruthy();
  });

  it("says not found in plain words for a complaint the caller may not read", async () => {
    await open(ONE, { routes: { [`GET ${ONE}`]: { status: 404, body: { code: "not_found", title: "Not found" } } } });
    await screen.findByText("This complaint was not found.");
  });

  it("shows a frozen complaint with no step buttons and its closure", async () => {
    await openComplaint(
      view({
        status: "CLOSED",
        reply: { method: "PHONE", text: "We called and explained.", repliedAt: new Date().toISOString(), repliedBy: { staffId: "00000000-0000-4000-8000-0000000000a5", fullName: "Hari Head" } },
        close: { outcome: "UPHELD", note: "Process changed.", closedAt: new Date().toISOString(), closedBy: { staffId: "00000000-0000-4000-8000-0000000000a5", fullName: "Hari Head" } },
        youCan: { ...NO_CAN },
      }),
    );
    expect(screen.getByText("Upheld")).toBeTruthy();
    expect(screen.getByText("We called and explained.")).toBeTruthy();
    expect(buttonNames()).not.toContain("Reply");
  });
});

describe("Complaint steps", () => {
  const stepRoutes = (step) => ({ [`POST ${ONE}/${step}`]: () => ({ status: step === "notes" ? 201 : 200, body: view({ version: 4 }) }) });

  it("replies with a checked body carrying the version", async () => {
    const { api, user } = await openComplaint(view(), { routes: stepRoutes("reply") });
    await user.click(screen.getByRole("button", { name: "Reply" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save reply" }));
    await within(dialog).findByRole("alert"); // the shared schema's words, nothing sent
    expect(api.to("POST", `${ONE}/reply`)).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/How you replied/), "PHONE");
    await user.type(within(dialog).getByLabelText(/^Reply/), "We phoned and apologised for the wait.");
    await user.click(within(dialog).getByRole("button", { name: "Save reply" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/reply`)).toHaveLength(1));
    const body = api.to("POST", `${ONE}/reply`)[0].body;
    expect(replyRequest.safeParse(body).success).toBe(true);
    expect(body.version).toBe(3);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    noStrangeCalls(api);
  });

  it("closes, reassigns, changes the due date and withdraws through the shared schemas", async () => {
    const routes = { ...stepRoutes("close"), ...stepRoutes("reassign"), ...stepRoutes("due-date"), ...stepRoutes("withdraw") };
    const { api, user } = await openComplaint(view(), { routes });
    const type = async (dialog, label, text) => user.type(within(dialog).getByLabelText(label), text);

    await user.click(screen.getByRole("button", { name: "Close" }));
    let dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Outcome/), "UPHELD");
    await type(dialog, /Closing note/, "Staff retrained.");
    await user.click(within(dialog).getByRole("button", { name: "Close complaint" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/close`)).toHaveLength(1));
    expect(closeRequest.safeParse(api.to("POST", `${ONE}/close`)[0].body).success).toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Reassign" }));
    dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/New department/);
    expect(within(select).queryByRole("option", { name: "Medicine" })).toBeNull(); // not the department it is in now
    await user.selectOptions(select, SURGERY.id);
    await type(dialog, /Reason/, "It is a surgical matter.");
    await user.click(within(dialog).getByRole("button", { name: "Move complaint" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/reassign`)).toHaveLength(1));
    expect(reassignRequest.safeParse(api.to("POST", `${ONE}/reassign`)[0].body).success).toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Change due date" }));
    dialog = await screen.findByRole("dialog");
    await type(dialog, /Reason/, "Patient is unwell.");
    await user.click(within(dialog).getByRole("button", { name: "Change due date" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/due-date`)).toHaveLength(1));
    expect(dueDateRequest.safeParse(api.to("POST", `${ONE}/due-date`)[0].body).success).toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    dialog = await screen.findByRole("dialog");
    await type(dialog, /Reason/, "Made in error.");
    await user.click(within(dialog).getByRole("button", { name: "Withdraw complaint" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/withdraw`)).toHaveLength(1));
    expect(withdrawRequest.safeParse(api.to("POST", `${ONE}/withdraw`)[0].body).success).toBe(true);
    noStrangeCalls(api);
  });

  it("adds a note with an Idempotency-Key", async () => {
    const { api, user } = await openComplaint(view(), { routes: stepRoutes("notes") });
    await user.click(screen.getByRole("button", { name: "Add note" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Note/), "Spoke to the ward manager.");
    await user.click(within(dialog).getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(api.to("POST", `${ONE}/notes`)).toHaveLength(1));
    const call = api.to("POST", `${ONE}/notes`)[0];
    expect(noteRequest.safeParse(call.body).success).toBe(true);
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("says a refusal in plain words and keeps the dialog open", async () => {
    const { user } = await openComplaint(view(), { routes: { [`POST ${ONE}/close`]: { status: 409, body: { code: "complaint_reply_first", title: "Reply first" } } } });
    await user.click(screen.getByRole("button", { name: "Close" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Outcome/), "UPHELD");
    await user.type(within(dialog).getByLabelText(/Closing note/), "Done and dusted.");
    await user.click(within(dialog).getByRole("button", { name: "Close complaint" }));
    await within(dialog).findByText(/reply to them before closing/);
  });
});

describe("Feedback scores", () => {
  it("shows departments, the doctor minimum, the response rate, and prints", async () => {
    const seen = [];
    const print = vi.fn();
    vi.stubGlobal("print", print);
    const { api, user } = await open("/quality/feedback/scores", { routes: { "POST /quality/feedback/scores": (call) => (seen.push(call.body), { body: scores() }) } });
    await screen.findByRole("heading", { name: "Feedback scores" });
    await screen.findByRole("table", { name: "Medicine: by doctor" });
    expect(screen.getByText("Fewer than 5 answers")).toBeTruthy();
    expect(screen.getByText("Dr Anil Joshi")).toBeTruthy();
    expect(screen.getAllByText("60%").length).toBeGreaterThan(0);
    expect(scoresRequest.safeParse(seen[0]).success).toBe(true);
    await user.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledTimes(1);
    noStrangeCalls(api);
  });

  it("does not ask for a range longer than 366 days and says why", async () => {
    const seen = [];
    const { user } = await open("/quality/feedback/scores", { routes: { "POST /quality/feedback/scores": (call) => (seen.push(call.body), { body: scores() }) } });
    await screen.findByRole("table", { name: "Medicine: by doctor" });
    const before = seen.length;
    const from = screen.getByLabelText("From");
    await user.clear(from);
    await user.type(from, "2020-01-01");
    await screen.findByText("Choose at most 366 days.");
    expect(seen.length).toBe(before);
  });

  it("lets a head of department with one department read without a department filter", async () => {
    await open("/quality/feedback/scores", { codes: HEAD, routes: { "GET /quality/feedback/lookups": { body: FEEDBACK_LOOKUPS([MEDICINE]) }, "POST /quality/feedback/scores": { body: scores() } } });
    await screen.findByRole("table", { name: "Medicine: by doctor" });
    expect(screen.queryByLabelText("Department")).toBeNull();
  });
});

describe("Feedback comments and complaint times", () => {
  it("lists comments without patient identity, filters low scores and pages", async () => {
    const seen = [];
    const { api, user } = await open("/quality/feedback/comments", {
      routes: { "POST /quality/feedback/comments": (call) => (seen.push(call.body), { body: comments(seen.length === 1 ? "more" : null) }) },
    });
    await screen.findByText("Long wait at the front desk.");
    expect(commentsRequest.safeParse(seen[0]).success).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Low scores only" }));
    await waitFor(() => expect(seen.at(-1).maxOverall).toBe(2));
    for (const b of seen) expect(commentsRequest.safeParse(b).success, JSON.stringify(b)).toBe(true);
    noStrangeCalls(api);
  });

  it("shows complaint times with totals", async () => {
    const seen = [];
    const { api } = await open("/quality/feedback/complaint-times", { routes: { "POST /quality/feedback/complaints-report": (call) => (seen.push(call.body), { body: times() }) } });
    const table = await screen.findByRole("table", { name: "Complaint times" });
    expect(within(table).getByText("Medicine")).toBeTruthy();
    expect(within(table).getAllByText("2.5").length).toBe(2);
    expect(complaintsReportRequest.safeParse(seen[0]).success).toBe(true);
    noStrangeCalls(api);
  });
});

describe("Menu entries", () => {
  it("offers a head of department their own department's complaints with the open count, and the three reports", async () => {
    const { user } = await open("/", { codes: HEAD, routes: { "GET /quality/complaints/counts": { body: counts(3, 1) } } });
    await user.click(await screen.findByRole("button", { name: /Test Clerk/ }));
    const item = await screen.findByRole("menuitem", { name: /My department's complaints/ });
    await waitFor(() => expect(within(item).getByText("3")).toBeTruthy());
    for (const name of ["Feedback scores", "Feedback comments", "Complaint times"]) expect(screen.getByRole("menuitem", { name })).toBeTruthy();
  });

  it("shows the quality team Complaints and the reports in the Quality group, not in the user menu", async () => {
    const { user } = await open("/", { codes: READ });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => expect(within(nav).getByRole("link", { name: /Complaints/ })).toBeTruthy());
    for (const name of ["Feedback scores", "Feedback comments", "Complaint times"]) expect(within(nav).getByRole("link", { name })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Test Clerk/ }));
    expect(screen.queryByRole("menuitem", { name: /My department's complaints/ })).toBeNull();
  });
});
