// @vitest-environment jsdom
// The Reviews page and a review (slice 25, E9): the tabs and filters, the days left (overdue in red), the medico-legal flag only, the form with
// Save draft and Close, a closed review read only with Addendum, and Done on an action by its owner. The API is faked at fetch() and answers ONLY the
// routes of the header of shared/src/contracts/reviews.js; request bodies are checked against the shared schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { actionDoneRequest, addendumRequest, closeReviewRequest, reviewsQuery, saveReviewDraftRequest } from "@his/shared/contracts/reviews";
import { addDays } from "@his/shared/dates";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ACTION_ID, ME_STAFF, READ, REVIEW_ID, TODAY, WRITE, actionRow, actionsBody, counts, detail, listAnswer, noClass, reviewBody, reviewRow, uuid } from "./reviews-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/reviews.js"), "utf8").replace(/[ \t]+/g, " ");
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
function inHeader(call) {
  const [path, query] = call.path.replace(UUID, ":id").split("?");
  return HEADER.includes(`// ${call.method} ${path}${query === undefined ? " " : "?"}`);
}
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    expect(inHeader(c), `${c.method} ${c.path} is not in the header of shared/src/contracts/reviews.js`).toBe(true);
  }
}

const LIST = (tab, filter) => `GET /quality/reviews?tab=${tab}&filter=${filter}`;
const ACTIONS = (filter) => `GET /quality/review-actions?filter=${filter}`;
const REVIEW = `/quality/reviews/${REVIEW_ID}`;
const QUIET_ACTIONS = Object.fromEntries(["OPEN", "OVERDUE", "DONE"].map((f) => [ACTIONS(f), { body: actionsBody([]) }]));

async function openList({ codes = READ, rows = [reviewRow()], routes = {}, staffId = ME_STAFF }) {
  const api = mockApi({
    "GET /auth/me": me(codes, { staffId }),
    ...Object.fromEntries(["OPEN", "OVERDUE", "CLOSED"].map((f) => [LIST("DEATH_LAMA", f), { body: listAnswer(rows, { filter: f }) }])),
    ...Object.fromEntries(["OPEN", "OVERDUE", "CLOSED"].map((f) => [LIST("REFERRALS", f), { body: listAnswer([], { tab: "REFERRALS", filter: f }) }])),
    ...QUIET_ACTIONS,
    ...routes,
  });
  const utils = renderApp({ path: "/quality/reviews" });
  await screen.findByRole("heading", { name: "Reviews" });
  return { api, ...utils };
}
async function openReview({ codes = WRITE, review = detail(), routes = {}, staffId = ME_STAFF }) {
  const api = mockApi({ "GET /auth/me": me(codes, { staffId }), [`GET ${REVIEW}`]: { body: reviewBody(review) }, ...routes });
  const utils = renderApp({ path: REVIEW });
  await screen.findByText(/Event:/);
  return { api, ...utils };
}

describe("the Reviews page", () => {
  it("lists the open death and LAMA reviews with days left, a medico-legal flag and no details", async () => {
    const rows = [
      reviewRow({ medicoLegal: true, actions: counts({ total: 2, open: 2, overdue: 1 }) }),
      reviewRow({ id: uuid("e2"), kind: "LAMA", patient: { id: uuid("91"), uhid: "H26270000002", fullName: "Zxcvbn Lkjhgf" }, overdue: true, daysLeft: -2, daysText: "2 days overdue", dueDate: addDays(TODAY, -2) }),
    ];
    const { api } = await openList({ rows });
    const table = await screen.findByRole("table", { name: "Reviews" });
    expect(table.textContent).toContain("Qwertyu Asdfghj");
    expect(within(table).getByText("Medico-legal case")).toBeTruthy();
    expect(within(table).getByText("4 days left").getAttribute("data-overdue")).toBeNull();
    expect(within(table).getByText("2 days overdue").getAttribute("data-overdue")).toBe("true");
    expect(within(table).getByText("1 overdue")).toBeTruthy();
    expect(within(table).getByRole("link", { name: /Open the Death review of Qwertyu Asdfghj/ }).getAttribute("href")).toBe(REVIEW);
    expect(() => reviewsQuery.parse({ tab: "DEATH_LAMA", filter: "OPEN" })).not.toThrow();
    noStrangeCalls(api);
  });

  it("switches to Referrals and to the Overdue and Closed filters, with fixed words in the address", async () => {
    const { api, user } = await openList({});
    await screen.findByRole("table", { name: "Reviews" });
    await user.click(screen.getByRole("tab", { name: "Referrals" }));
    await waitFor(() => expect(api.to("GET", "/quality/reviews?tab=REFERRALS&filter=OPEN").length).toBeGreaterThan(0));
    await user.click(screen.getAllByRole("radio", { name: "Overdue" })[0]);
    await waitFor(() => expect(api.to("GET", "/quality/reviews?tab=REFERRALS&filter=OVERDUE").length).toBeGreaterThan(0));
    for (const c of api.calls.filter((x) => x.path.startsWith("/quality/reviews?"))) {
      expect(() => reviewsQuery.parse(Object.fromEntries(new URL(c.path, "http://x").searchParams))).not.toThrow();
    }
    noStrangeCalls(api);
  });

  it("shows a closed review with when it closed and Closed late", async () => {
    const closed = reviewRow({ status: "CLOSED", closedAt: new Date().toISOString(), closedLate: true });
    const { user } = await openList({ rows: [closed] });
    await user.click(screen.getByRole("radio", { name: "Closed" }));
    const table = await screen.findByText("Closed late");
    expect(table).toBeTruthy();
  });

  it("lists the overdue actions, and only the owner gets Done, which sends a note", async () => {
    const mine = actionRow({ overdue: true, dueDate: addDays(TODAY, -1), patient: { id: uuid("90"), uhid: "H26270000001", fullName: "Qwertyu Asdfghj" } });
    const theirs = actionRow({ id: uuid("f2"), text: "Audit the handover", owner: { staffId: uuid("a9"), fullName: "Dr Other" }, overdue: true });
    const done = { status: 200, body: { action: actionRow({ status: "DONE", doneAt: new Date().toISOString(), doneNote: "Training held" }) } };
    const { api, user } = await openList({ routes: { [ACTIONS("OVERDUE")]: { body: actionsBody([mine, theirs]) }, [`POST /quality/review-actions/${ACTION_ID}/done`]: done } });
    const table = await screen.findByRole("table", { name: "Actions list" });
    expect(within(table).getAllByRole("button", { name: "Done" })).toHaveLength(1);
    await user.click(within(table).getByRole("button", { name: "Done" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark done" }));
    expect(within(dialog).getByText(/at least 3 characters/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Note/), "Training held");
    await user.click(within(dialog).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(api.to("POST", `/quality/review-actions/${ACTION_ID}/done`)).toHaveLength(1));
    expect(() => actionDoneRequest.parse(api.to("POST", `/quality/review-actions/${ACTION_ID}/done`)[0].body)).not.toThrow();
    noStrangeCalls(api);
  });
});

describe("a review", () => {
  it("fills the form, saves the draft and closes it with the kind's classification", async () => {
    const saved = { status: 200, body: reviewBody({ version: 4 }) };
    const { api, user } = await openReview({ review: detail({ kind: "LAMA" }), routes: { [`PUT ${REVIEW}/draft`]: saved, [`POST ${REVIEW}/close`]: { status: 200, body: reviewBody({ status: "CLOSED", version: 5, youCan: { saveDraft: false, close: false, addAddendum: true } }) } } });
    expect(screen.queryByText("Classification of the death")).toBeNull();
    await user.type(screen.getByLabelText("Attendees"), "Dr A, Nurse B");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.to("PUT", `${REVIEW}/draft`)).toHaveLength(1));
    const draft = api.to("PUT", `${REVIEW}/draft`)[0].body;
    expect(() => saveReviewDraftRequest.parse(draft)).not.toThrow();
    expect(draft).toMatchObject({ version: 3, attendees: "Dr A, Nurse B", deathClassification: null, referralGap: null });
    await user.click(await screen.findByRole("button", { name: "Close the review" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Enter the date of the meeting");
    expect(alert.textContent).toContain("Write the findings");
    expect(alert.textContent).toContain("Choose the classification");
    expect(api.to("POST", `${REVIEW}/close`)).toHaveLength(0);
    noStrangeCalls(api);
  });

  it("closes with every field and sends a body the shared schema accepts", async () => {
    const { api, user } = await openReview({
      review: detail({ kind: "REFERRAL", meetingDate: TODAY, findings: "The receiving hospital had a bed; transfer was timely and the summary complete.", classification: { ...noClass, referralAppropriate: true, referralGap: "NONE" } }),
      routes: { [`POST ${REVIEW}/close`]: { status: 200, body: reviewBody({ status: "CLOSED", version: 4, youCan: { saveDraft: false, close: false, addAddendum: true } }) } },
    });
    await user.click(screen.getByRole("button", { name: "Close the review" }));
    await waitFor(() => expect(api.to("POST", `${REVIEW}/close`)).toHaveLength(1));
    const body = api.to("POST", `${REVIEW}/close`)[0].body;
    expect(() => closeReviewRequest.parse(body)).not.toThrow();
    expect(body).toMatchObject({ referralAppropriate: true, referralGap: "NONE", deathClassification: null, lamaMainReason: null });
    noStrangeCalls(api);
  });

  it("says what is missing when the server refuses a close", async () => {
    const { user } = await openReview({
      review: detail({ meetingDate: TODAY, findings: "x".repeat(40), classification: { ...detail().classification, deathClassification: "EXPECTED" } }),
      routes: { [`POST ${REVIEW}/close`]: { status: 409, body: { code: "review_not_closable", title: "x", missing: [{ code: "NO_FINDINGS", text: "Write the findings (at least 30 characters)" }] } } },
    });
    await user.click(screen.getByRole("button", { name: "Close the review" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The review cannot be closed yet");
    expect(alert.textContent).toContain("Write the findings");
  });

  it("adds an action with an owner and a due date to the draft", async () => {
    const { api, user } = await openReview({ review: detail(), routes: { [`PUT ${REVIEW}/draft`]: { body: reviewBody({ version: 4 }) } } });
    await user.click(screen.getByRole("button", { name: "Add an action" }));
    const group = screen.getByRole("group", { name: "Action 1" });
    await user.type(within(group).getByLabelText("Action"), "Review the escalation policy");
    await user.type(within(group).getByLabelText("Due date"), addDays(TODAY, 14));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.to("PUT", `${REVIEW}/draft`)).toHaveLength(1));
    const body = api.to("PUT", `${REVIEW}/draft`)[0].body;
    expect(() => saveReviewDraftRequest.parse(body)).not.toThrow();
    expect(body.actions).toEqual([{ text: "Review the escalation policy", ownerId: ME_STAFF, dueDate: addDays(TODAY, 14) }]);
  });

  it("shows a closed review read only, with its addenda, and adds an addendum with an Idempotency-Key", async () => {
    const closed = detail({
      status: "CLOSED",
      closedAt: new Date().toISOString(),
      closedLate: true,
      closedBy: { staffId: uuid("a3"), fullName: "Dr Closer" },
      meetingDate: TODAY,
      findings: "Findings written at the meeting, long enough to count.",
      classification: { ...detail().classification, deathClassification: "POSSIBLY_PREVENTABLE" },
      actions: [actionRow({ status: "DONE", doneNote: "Done in the ward", doneAt: new Date().toISOString() })],
      addenda: [{ id: uuid("ad"), text: "Police report received", addedBy: { staffId: uuid("a3"), fullName: "Dr Closer" }, addedAt: new Date().toISOString() }],
      medicoLegal: true,
      youCan: { saveDraft: false, close: false, addAddendum: true },
    });
    const next = { status: 201, body: reviewBody({ ...closed, version: 4 }) };
    const { api, user } = await openReview({ review: closed, routes: { [`POST ${REVIEW}/addendum`]: next } });
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close the review" })).toBeNull();
    expect(screen.getByText("Possibly preventable")).toBeTruthy();
    expect(screen.getByText(/closed late/)).toBeTruthy();
    expect(screen.getByText("Medico-legal case")).toBeTruthy();
    expect(screen.getByText("Police report received")).toBeTruthy();
    await user.type(screen.getByLabelText("Addendum"), "Second note");
    await user.click(screen.getByRole("button", { name: "Add the addendum" }));
    await waitFor(() => expect(api.to("POST", `${REVIEW}/addendum`)).toHaveLength(1));
    const call = api.to("POST", `${REVIEW}/addendum`)[0];
    expect(() => addendumRequest.parse(call.body)).not.toThrow();
    expect(call.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    noStrangeCalls(api);
  });

  it("says in words that a closed review cannot change", async () => {
    const { user } = await openReview({
      review: detail(),
      routes: { [`PUT ${REVIEW}/draft`]: { status: 409, body: { code: "review_closed", title: "x" } } },
    });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect((await screen.findByRole("alert")).textContent).toContain("This review is closed");
  });

  it("gives a reader without the write permission no form (the server sends youCan)", async () => {
    await openReview({ codes: READ, review: detail({ youCan: { saveDraft: false, close: false, addAddendum: false } }) });
    expect(screen.queryByLabelText("Findings")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  });

  it("marks an action Done for its owner from the case view", async () => {
    const open = detail({ status: "CLOSED", closedAt: new Date().toISOString(), actions: [actionRow()], youCan: { saveDraft: false, close: false, addAddendum: true } });
    const { api, user } = await openReview({ review: open, routes: { [`POST /quality/review-actions/${ACTION_ID}/done`]: { body: { action: actionRow({ status: "DONE", doneNote: "ok ok" }) } } } });
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.type(await screen.findByLabelText(/Note/), "Training held");
    await user.click(screen.getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(api.to("POST", `/quality/review-actions/${ACTION_ID}/done`)).toHaveLength(1));
    expect(api.to("POST", `/quality/review-actions/${ACTION_ID}/done`)[0].body).toMatchObject({ version: 1 });
  });

  it("offers the staff from the review-owners route as action owners", async () => {
    const { api, user } = await openReview({ review: detail(), routes: { "GET /quality/review-owners": { body: { staff: [{ staffId: uuid("b7"), fullName: "Dr Otherperson" }] } } } });
    await user.click(await screen.findByRole("button", { name: /Add an action/i }));
    await user.click(screen.getAllByLabelText("Owner").at(-1));
    expect(await screen.findByText("Dr Otherperson")).toBeTruthy();
    expect(api.to("GET", "/quality/review-owners").length).toBeGreaterThan(0);
  });
});
