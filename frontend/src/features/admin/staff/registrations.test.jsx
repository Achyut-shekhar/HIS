// @vitest-environment jsdom
// Professional registrations on the staff page (spec
// phase-0-professional-registration.md, section 6): the card (every status in
// words, a waiting one linked to its request, the empty state), who sees Add
// registration and Revoke (HR, never on their own record; no Add for staff
// who have left), adding one (checked as typed, one Idempotency-Key per
// dialog opening, "Sent for verification" with a link, one already waiting
// linked, refusals in plain words), revoking one (a reason, a note for
// Other, the password check and one more send), and no council or number in
// a query key, a URL, history or storage.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { json, mockApi, renderApp } from "../../../test/render.jsx";
import { adminReads, meHrExecutive, meHrManager, meItAdmin, registration, staff, UUID_V4, uuid } from "../test-fixtures.js";

const STAFF_ID = uuid("5a1");
const LIST = `/hr/staff/${STAFF_ID}/registrations`;
const REQUEST_ID = uuid("a72");
const REAUTH = json(403, { code: "reauth_required", title: "Confirm it is you to continue" });
const OK = new Response(null, { status: 204 });

async function openStaff({ meReply = meHrManager(), record = staff(), registrations = [], routes = {} } = {}) {
  const api = mockApi({ ...adminReads({ staffRecord: record, registrations }), "GET /auth/me": meReply, ...routes });
  const app = renderApp({ path: `/admin/staff/${record.id}` });
  await screen.findByRole("heading", { level: 2, name: record.fullName });
  await screen.findByRole("heading", { level: 3, name: "Professional registration" });
  // The card has loaded: its table, its empty state, or its read error.
  await waitFor(() =>
    expect(
      screen.queryByText("No registration recorded") ?? screen.queryByRole("table", { name: "Professional registrations" }) ?? screen.queryByRole("button", { name: "Try again" }),
    ).toBeTruthy(),
  );
  return { api, ...app };
}

const cellsOf = (row) => within(row).getAllByRole("cell").map((c) => c.textContent);

/** Opens Add registration and fills the form with `values` (each typed as given). */
async function fillAdd(user, values = {}) {
  await user.click(screen.getByRole("button", { name: "Add registration" }));
  const dialog = await screen.findByRole("dialog", { name: "Add a professional registration" });
  const v = { profession: "Medical (doctor)", council: "Zqstate Medical Council", registrationNo: "zqmc 2019/04417", registeredOn: "2019-06-03", validUntil: "2099-06-02", ...values };
  if (v.profession) await user.selectOptions(within(dialog).getByLabelText(/^Profession/), v.profession);
  if (v.council) await user.type(within(dialog).getByLabelText(/^Issuing council/), v.council);
  if (v.registrationNo) await user.type(within(dialog).getByLabelText(/^Registration number/), v.registrationNo);
  if (v.registeredOn) await user.type(within(dialog).getByLabelText(/^Registration date/), v.registeredOn);
  if (v.validUntil) await user.type(within(dialog).getByLabelText(/^Last valid day/), v.validUntil);
  return dialog;
}

const created = (o = {}) => ({
  status: 201,
  body: {
    registration: registration({ id: uuid("7e9"), registrationNo: "ZQMC2019/04417", status: "PENDING", current: false, verifiedAt: null, verifiedBy: null, approvalId: REQUEST_ID, ...o }),
    approval: { id: REQUEST_ID, status: "PENDING" },
  },
});

/** Confirms the password in the re-authentication dialog (an HR manager has no two-step login). */
async function confirmPassword(user) {
  const dialog = await screen.findByRole("dialog", { name: "Confirm it is you" });
  await user.type(within(dialog).getByLabelText("Your password"), "a long pass phrase");
  await user.click(within(dialog).getByRole("button", { name: "Confirm" }));
}

describe("the Professional registration card", () => {
  it("lists every registration with its status in words; a waiting one links to its request; Revoke only on verified ones", async () => {
    const today = hospitalDate();
    const rows = [
      registration({ id: uuid("7e1"), status: "PENDING", current: false, verifiedAt: null, verifiedBy: null, registrationNo: "ZQMC/2026/1", approvalId: REQUEST_ID }),
      registration({ id: uuid("7e2"), registrationNo: "ZQMC/2019/2", validUntil: addDays(today, 12), expiringSoon: true }),
      registration({ id: uuid("7e3"), profession: "PHARMACY", council: "Zqstate Pharmacy Council", registrationNo: "ZQPC/3", status: "EXPIRED", current: false, validUntil: "2026-01-31" }),
      registration({
        id: uuid("7e4"),
        registrationNo: "ZQMC/4",
        status: "REVOKED",
        current: false,
        revokedAt: "2026-12-10T04:30:00.000Z",
        revokedBy: { id: uuid("e6"), displayName: "Zqhr Manager" },
        revokeReason: "SUSPENDED_BY_COUNCIL",
        revokeNote: "Council letter of 9 Dec",
      }),
      registration({ id: uuid("7e5"), profession: "NURSING", council: "Zqnursing Council", registrationNo: "ZQNC/5", status: "REJECTED", current: false, verifiedAt: null, verifiedBy: null, registeredOn: null, validUntil: null }),
      registration({ id: uuid("7e6"), registrationNo: "ZQMC/6", status: "WITHDRAWN", current: false, verifiedAt: null, verifiedBy: null }),
    ];
    await openStaff({ registrations: rows });
    const table = screen.getByRole("table", { name: "Professional registrations" });
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Profession",
      "Council",
      "Number",
      "Registered on",
      "Last valid day",
      "Status",
      "Entered by",
      "Verified by",
      "",
    ]);
    const body = within(table).getAllByRole("row").slice(1);
    expect(cellsOf(body[0]).slice(0, 5)).toEqual(["Medical (doctor)", "Zqstate Medical Council", "ZQMC/2026/1", "3 Jun 2019", "2 Jun 2099"]);
    expect(within(body[0]).getByText("Waiting for verification")).toBeTruthy();
    expect(within(body[0]).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${REQUEST_ID}`);
    expect(cellsOf(body[0]).slice(6)).toEqual(["Zqhr Executive", "-", ""]);

    expect(within(body[1]).getByText("Verified")).toBeTruthy();
    expect(within(body[1]).getByText("Expires in 12 days")).toBeTruthy();
    expect(cellsOf(body[1])[7]).toBe("Zqhr Manager");
    expect(within(body[2]).getByText("Expired")).toBeTruthy();
    expect(within(body[2]).getByText("Pharmacy")).toBeTruthy();
    expect(within(body[3]).getByText("Revoked")).toBeTruthy();
    expect(within(body[3]).getByText(/Suspended by the council: Council letter of 9 Dec\. By Zqhr Manager, 10 Dec 2026, 10:00/)).toBeTruthy();
    expect(cellsOf(body[4]).slice(0, 6)).toEqual(["Nursing", "Zqnursing Council", "ZQNC/5", "Not recorded", "None recorded", "Rejected"]);
    expect(within(body[5]).getByText("Withdrawn")).toBeTruthy();
    for (const row of [body[0], body[3], body[4], body[5]]) expect(within(row).queryByRole("link", { name: "Open the request" }) === null).toBe(row !== body[0]);

    // Revoke on the verified and the expired one only, each named by its number.
    expect(screen.getAllByRole("button", { name: /^Revoke registration/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Revoke registration ZQMC/2019/2",
      "Revoke registration ZQPC/3",
    ]);
    expect(screen.getByRole("button", { name: "Add registration" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\b(?:MEDICAL|PHARMACY|NURSING|PENDING|VERIFIED|SUSPENDED_BY_COUNCIL)\b/);
  });

  it("a verified registration entered under another name shows Name changed, the name it was entered under, and may be revoked", async () => {
    await openStaff({
      registrations: [registration({ status: "NAME_CHANGED", current: false, registeredName: "Zqmeena Zqshah" }), registration({ id: uuid("7e2"), registrationNo: "ZQMC/2", status: "REJECTED", current: false, verifiedAt: null, verifiedBy: null })],
    });
    const [row, rejected] = within(screen.getByRole("table", { name: "Professional registrations" })).getAllByRole("row").slice(1);
    expect(within(row).getByText("Name changed")).toBeTruthy();
    expect(
      within(row).getByText("Entered under the name Zqmeena Zqshah. It counts again if the name is changed back, or once it is entered under the current name and verified by a second person."),
    ).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Revoke registration ZQMC/2019/04417" })).toBeTruthy();
    expect(within(rejected).queryByRole("button", { name: /^Revoke/ })).toBeNull();
    expect(within(rejected).queryByText(/Entered under the name/)).toBeNull();
    expect(document.body.textContent).not.toContain("NAME_CHANGED");
  });

  it("says No registration recorded when there is none", async () => {
    await openStaff();
    expect(screen.getByText("No registration recorded")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Professional registrations" })).toBeNull();
  });

  it("IT (read only) sees every registration but no Add registration and no Revoke", async () => {
    await openStaff({ meReply: meItAdmin(), registrations: [registration()] });
    expect(screen.getByRole("table", { name: "Professional registrations" })).toBeTruthy();
    expect(screen.getByText("ZQMC/2019/04417")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add registration" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Revoke/ })).toBeNull();
  });

  it("HR sees no Add registration and no Revoke on their own staff record", async () => {
    await openStaff({ meReply: meHrManager({ staffId: STAFF_ID }), registrations: [registration()] });
    expect(screen.getByText("ZQMC/2019/04417")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add registration" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Revoke/ })).toBeNull();
  });

  it("no Add registration for staff who have left; a verified registration of theirs may still be revoked", async () => {
    await openStaff({ meReply: meHrExecutive(), record: staff({ status: "EXITED" }), registrations: [registration()] });
    expect(screen.queryByRole("button", { name: "Add registration" })).toBeNull();
    expect(screen.getByRole("button", { name: "Revoke registration ZQMC/2019/04417" })).toBeTruthy();
  });

  it("a failed read says so and offers Try again", async () => {
    // A server fault (not retried on its own, unlike a busy server): its reference for IT, and Try again.
    const { user, api } = await openStaff({ routes: { [`GET ${LIST}`]: [json(500, { code: "internal", title: "Something failed", requestId: "req-zq-1" }), { body: { data: [] } }] } });
    expect(screen.getByText("Reference for IT: req-zq-1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No registration recorded")).toBeTruthy();
    expect(api.to("GET", LIST).length).toBeGreaterThanOrEqual(2);
  });
});

describe("adding a registration (HR)", () => {
  it("checks the form as typed, sends it once with one key, then says Sent for verification with a link; no council or number in a key, URL or storage", async () => {
    const { user, api, queryClient, router } = await openStaff({ routes: { [`POST ${LIST}`]: created() } });
    await user.click(screen.getByRole("button", { name: "Add registration" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a professional registration" });
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    expect(await within(dialog).findByText("Choose the profession", { selector: ".mantine-InputWrapper-error" })).toBeTruthy();
    expect(within(dialog).getByText("Enter the council that issued the registration")).toBeTruthy();
    expect(within(dialog).getByText(/A registration number has up to 40 letters/)).toBeTruthy();

    await user.selectOptions(within(dialog).getByLabelText(/^Profession/), "Medical (doctor)");
    await user.type(within(dialog).getByLabelText(/^Issuing council/), "Zqstate Medical Council");
    await user.type(within(dialog).getByLabelText(/^Registration number/), "zqmc 2019/04417");
    await user.type(within(dialog).getByLabelText(/^Registration date/), "2099-01-01");
    await user.type(within(dialog).getByLabelText(/^Last valid day/), "2099-06-02");
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    expect(await within(dialog).findByText("The registration date cannot be in the future")).toBeTruthy();

    await user.clear(within(dialog).getByLabelText(/^Registration date/));
    await user.type(within(dialog).getByLabelText(/^Registration date/), "2019-06-03");
    await user.clear(within(dialog).getByLabelText(/^Last valid day/));
    await user.type(within(dialog).getByLabelText(/^Last valid day/), "2020-01-01");
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    expect(await within(dialog).findByText("The last valid day cannot be in the past")).toBeTruthy();
    expect(within(dialog).queryByText("The registration date cannot be in the future")).toBeNull();
    expect(api.to("POST", LIST)).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText(/^Last valid day/));
    await user.type(within(dialog).getByLabelText(/^Last valid day/), "2099-06-02");
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a professional registration" })).toBeNull());
    const sent = api.to("POST", LIST);
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ profession: "MEDICAL", council: "Zqstate Medical Council", registrationNo: "ZQMC2019/04417", registeredOn: "2019-06-03", validUntil: "2099-06-02" });
    expect(sent[0].headers["Idempotency-Key"]).toMatch(UUID_V4);

    const status = screen.getByRole("status");
    expect(within(status).getByText("Sent for verification")).toBeTruthy();
    expect(status.textContent).toContain("The Medical (doctor) registration of Zqmeena Zqpatel waits for an HR manager to verify it (never the person who entered it). It does not count until then.");
    expect(within(status).getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe(`/approvals/${REQUEST_ID}`);
    expect(screen.queryByText(/registration (added|verified)\./)).toBeNull(); // pending, never "done"
    await waitFor(() => expect(api.to("GET", LIST)).toHaveLength(2)); // the list is read again

    // Only ids in every key, URL and request path; nothing in browser storage.
    const keys = JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.queryKey));
    const urls = JSON.stringify([router.state.location, window.location.href, window.history.state, api.calls.map((c) => c.path)]);
    const stored = [window.localStorage, window.sessionStorage].flatMap((store) => Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i))}`));
    for (const secret of ["ZQMC2019/04417", "ZQMC2019", "04417", "Zqstate", "Medical Council"]) {
      expect(keys).not.toContain(secret);
      expect(urls).not.toContain(secret);
      expect(stored.join("\n")).not.toContain(secret);
    }
    expect(queryClient.getQueryCache().find({ queryKey: ["admin", "registrations", STAFF_ID] })).toBeTruthy();
  });

  it("a repeat of one dialog carries the same key; a new dialog is a new attempt with a new key", async () => {
    const { user, api } = await openStaff({ routes: { [`POST ${LIST}`]: [json(503, { code: "service_unavailable", title: "The system is not responding" }), created()] } });
    const dialog = await fillAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("The system is not responding");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a professional registration" })).toBeNull());

    const again = await fillAdd(user);
    await user.click(within(again).getByRole("button", { name: "Send for verification" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a professional registration" })).toBeNull());
    const keys = api.to("POST", LIST).map((c) => c.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("the same attempt sent again keeps its key", async () => {
    const { user, api } = await openStaff({ routes: { [`POST ${LIST}`]: [json(503, { code: "service_unavailable", title: "The system is not responding" }), created()] } });
    const dialog = await fillAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add a professional registration" })).toBeNull());
    const keys = api.to("POST", LIST).map((c) => c.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("one already waiting for that profession: said in words, with a link to it", async () => {
    const waitingId = uuid("a73");
    const { user } = await openStaff({ routes: { [`POST ${LIST}`]: json(409, { code: "conflict", title: "Conflict", approvalId: waitingId }) } });
    const dialog = await fillAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("Not sent: a Medical (doctor) registration for this staff member is already waiting for verification.");
    expect(within(alert).getByRole("link", { name: "Open the waiting request" }).getAttribute("href")).toBe(`/approvals/${waitingId}`);
  });

  it.each([
    ["your own staff record", json(403, { code: "self_change_forbidden", title: "Forbidden" }), "Nobody adds or revokes a registration on their own staff record. Ask someone else in HR."],
    ["a staff member who has left", json(409, { code: "conflict", title: "Conflict" }), "Not sent: this staff member has left the hospital, so no new registration can be entered."],
    ["no access", json(403, { code: "forbidden", title: "Forbidden" }), "You do not have access to do this. Ask IT if you need it."],
  ])("a refusal (%s) is said in plain words", async (_, reply, words) => {
    const { user } = await openStaff({ routes: { [`POST ${LIST}`]: reply } });
    const dialog = await fillAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(words);
    expect(within(dialog).queryByRole("link")).toBeNull();
  });

  it("a field the server refuses (422) is said on that field", async () => {
    const { user } = await openStaff({
      routes: { [`POST ${LIST}`]: json(422, { code: "validation_failed", title: "Check the form", errors: [{ field: "validUntil", message: "The last valid day cannot be in the past" }] }) },
    });
    const dialog = await fillAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    expect(await within(dialog).findByText("The last valid day cannot be in the past")).toBeTruthy();
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("registration date and last valid day may be left empty (none recorded)", async () => {
    const { user, api } = await openStaff({ routes: { [`POST ${LIST}`]: created({ registeredOn: null, validUntil: null }) } });
    const dialog = await fillAdd(user, { registeredOn: "", validUntil: "" });
    await user.click(within(dialog).getByRole("button", { name: "Send for verification" }));
    await waitFor(() => expect(api.to("POST", LIST)).toHaveLength(1));
    expect(api.to("POST", LIST)[0].body).toMatchObject({ registeredOn: null, validUntil: null });
  });
});

describe("revoking a registration (HR)", () => {
  const REVOKE = `/hr/staff/${STAFF_ID}/registrations/${uuid("7e1")}/revoke`;

  it("needs a reason, and a note for Other; the password check is asked, then it is sent once more; done at once", async () => {
    const revoked = registration({ status: "REVOKED", current: false, revokedAt: "2026-12-15T04:30:00.000Z", revokeReason: "OTHER", revokeNote: "Duplicate of an older entry" });
    const { user, api } = await openStaff({
      registrations: [registration()],
      routes: { [`POST ${REVOKE}`]: [REAUTH, { body: { registration: revoked, revoked: [revoked.id], stillCurrent: false } }], "POST /auth/reauth": OK },
    });
    await user.click(screen.getByRole("button", { name: "Revoke registration ZQMC/2019/04417" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this registration?" });
    expect(within(dialog).getByText("The Medical (doctor) registration ZQMC/2019/04417 of Zqmeena Zqpatel stops counting now.")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Suspended by the council or Removed from the register revokes every verified Medical (doctor) registration of Zqmeena Zqpatel, not only this one. Entered in error or Other revokes only this one.",
      ),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    expect(await within(dialog).findByText("Choose why the registration is revoked")).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText(/^Why/), "Other reason");
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    expect(await within(dialog).findByText("Add a note when the reason is Other")).toBeTruthy();
    expect(api.to("POST", REVOKE)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/^Note/), "Duplicate of an older entry");
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    await confirmPassword(user);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Revoke this registration?" })).toBeNull());
    expect(screen.getByText("Medical (doctor) registration ZQMC/2019/04417 revoked. A role that needs it stops working now.")).toBeTruthy();
    const sent = api.to("POST", REVOKE);
    expect(sent).toHaveLength(2);
    expect(sent.map((c) => c.body)).toEqual([0, 1].map(() => ({ reason: "OTHER", note: "Duplicate of an older entry" })));
    expect(api.to("POST", "/auth/reauth").map((c) => c.body)).toEqual([{ password: "a long pass phrase" }]);
    await waitFor(() => expect(api.to("GET", LIST)).toHaveLength(2)); // the list is read again
  });

  it.each([
    [
      "a council reason that revoked two others with it",
      { revoked: [uuid("7e1"), uuid("7e2"), uuid("7e3")], stillCurrent: false },
      "Medical (doctor) registration ZQMC/2019/04417 revoked. 2 other Medical (doctor) registrations of Zqmeena Zqpatel were revoked with it. A role that needs it stops working now.",
      "green",
    ],
    [
      "a council reason that revoked one other with it",
      { revoked: [uuid("7e1"), uuid("7e2")], stillCurrent: false },
      "Medical (doctor) registration ZQMC/2019/04417 revoked. 1 other Medical (doctor) registration of Zqmeena Zqpatel was revoked with it. A role that needs it stops working now.",
      "green",
    ],
    [
      "another current registration of the profession remains",
      { revoked: [uuid("7e1")], stillCurrent: true },
      "Medical (doctor) registration ZQMC/2019/04417 revoked. Zqmeena Zqpatel still has another current Medical (doctor) registration, so a role that needs it keeps working until that one is revoked too.",
      "yellow",
    ],
    [
      "a repeat that changed nothing",
      { revoked: [], stillCurrent: false },
      "Medical (doctor) registration ZQMC/2019/04417 revoked. A role that needs it stops working now.",
      "green",
    ],
  ])("the confirmation says the truth: %s", async (_, outcome, words, color) => {
    const reply = { body: { registration: registration({ status: "REVOKED", current: false, revokeReason: "SUSPENDED_BY_COUNCIL" }), ...outcome } };
    const { user } = await openStaff({ registrations: [registration()], routes: { [`POST ${REVOKE}`]: reply } });
    await user.click(screen.getByRole("button", { name: "Revoke registration ZQMC/2019/04417" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this registration?" });
    await user.selectOptions(within(dialog).getByLabelText(/^Why/), "Suspended by the council");
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    const notice = (await screen.findByText(words)).closest('[role="status"]');
    expect(notice).toBeTruthy();
    expect(notice.getAttribute("style") ?? "").toContain(`var(--mantine-color-${color}`);
    expect(notice.getAttribute("style")).not.toContain(`var(--mantine-color-${color === "green" ? "yellow" : "green"}`);
    if (color === "yellow") expect(screen.queryByText(/stops working now/)).toBeNull();
  });

  it("a reason other than Other needs no note", async () => {
    const { user, api } = await openStaff({ registrations: [registration()], routes: { [`POST ${REVOKE}`]: { body: { registration: registration({ status: "REVOKED" }) } } } });
    await user.click(screen.getByRole("button", { name: "Revoke registration ZQMC/2019/04417" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this registration?" });
    await user.selectOptions(within(dialog).getByLabelText(/^Why/), "Suspended by the council");
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    await waitFor(() => expect(api.to("POST", REVOKE)).toHaveLength(1));
    expect(api.to("POST", REVOKE)[0].body).toEqual({ reason: "SUSPENDED_BY_COUNCIL", note: null });
  });

  it("cancelling the password check leaves it not done, sent once", async () => {
    const { user, api } = await openStaff({ registrations: [registration()], routes: { [`POST ${REVOKE}`]: REAUTH } });
    await user.click(screen.getByRole("button", { name: "Revoke registration ZQMC/2019/04417" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this registration?" });
    await user.selectOptions(within(dialog).getByLabelText(/^Why/), "Entered in error");
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.click(within(reauth).getByRole("button", { name: "Cancel" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Not done: your password was not confirmed.");
    expect(api.to("POST", REVOKE)).toHaveLength(1);
    expect(api.to("POST", "/auth/reauth")).toHaveLength(0);
  });

  it.each([
    ["a registration that was never verified", json(409, { code: "conflict", title: "Conflict" }), "Not done: this registration was never verified. Withdraw or reject its request instead."],
    ["your own staff record", json(403, { code: "self_change_forbidden", title: "Forbidden" }), "Nobody adds or revokes a registration on their own staff record. Ask someone else in HR."],
  ])("a refusal (%s) is said in plain words", async (_, reply, words) => {
    const { user } = await openStaff({ registrations: [registration()], routes: { [`POST ${REVOKE}`]: reply } });
    await user.click(screen.getByRole("button", { name: "Revoke registration ZQMC/2019/04417" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke this registration?" });
    await user.selectOptions(within(dialog).getByLabelText(/^Why/), "Entered in error");
    await user.click(within(dialog).getByRole("button", { name: "Revoke registration" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(words);
  });
});
