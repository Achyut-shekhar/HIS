// @vitest-environment jsdom
// The staff screens, typed into with user-event: the list (search, status,
// the login column only for those who may see logins), a staff record (HR
// sees Edit, IT sees Create login: separation of duties), the new and edit
// forms, and creating a login with its one-time password shown once and
// kept nowhere: not in the query cache, storage or the address, and gone
// from the mutation cache once the dialog closes.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, ME_ID, mockApi, renderApp } from "../../../test/render.jsx";
import { adminReads, DEPARTMENTS, DESIGNATIONS, login, meHrManager, meItAdmin, page, registration, staff, UUID_V4, uuid } from "../test-fixtures.js";

const OTP = "Zq7kP2mW9xR4tY6uB3nC";

/**
 * The one-time password is nowhere this app keeps data: the query cache, the
 * address and history, local and session storage (keys and values), and,
 * when `mutationsToo`, the mutation cache (results and variables). (Kept in
 * the test file: only *.test.* files may read browser storage.)
 */
function expectNoOtp(queryClient, router, { mutationsToo = true } = {}) {
  const places = [
    JSON.stringify(queryClient.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data])),
    JSON.stringify([router.state.location, window.location.href, window.history.state]),
  ];
  for (const store of [window.localStorage, window.sessionStorage]) for (let i = 0; i < store.length; i++) places.push(store.key(i), store.getItem(store.key(i)));
  if (mutationsToo) places.push(JSON.stringify(queryClient.getMutationCache().getAll().map((m) => [m.state.data, m.state.variables])));
  expect(places.join("\n")).not.toContain(OTP);
}

describe("the staff list", () => {
  it("searches as you type and filters by status; the login column for those who may see logins", async () => {
    const rows = [staff(), staff({ id: uuid("5a2"), employeeNo: "ZQ-0102", fullName: "Zqravi Zqrao", status: "NOTICE", login: { id: uuid("1a2"), username: "zqravi.zqrao", status: "LOCKED" } })];
    const api = mockApi({
      ...adminReads(),
      "GET /auth/me": meHrManager(),
      "GET /hr/staff": page(rows),
      "GET /hr/staff?q=zqra": page([rows[1]]),
      "GET /hr/staff?q=zqra&status=NOTICE": page([rows[1]], "n2"),
      "GET /hr/staff?q=zqra&status=NOTICE&cursor=n2": page([]),
    });
    const { user } = renderApp({ path: "/admin/staff" });
    const table = await screen.findByRole("table", { name: "Staff" });
    expect(within(table).getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Employee no.", "Name", "Designation", "Department", "Status", "Login"]);
    expect(within(table).getByRole("link", { name: "ZQ-0101" }).getAttribute("href")).toBe(`/admin/staff/${uuid("5a1")}`);
    expect(within(table).getByText("No login")).toBeTruthy();
    expect(within(table).getByRole("link", { name: "zqravi.zqrao (locked)" }).getAttribute("href")).toBe(`/admin/logins/${uuid("1a2")}`);
    expect(screen.getByRole("link", { name: "New staff" }).getAttribute("href")).toBe("/admin/staff/new");

    const box = screen.getByLabelText("Search staff");
    await user.type(box, "z");
    expect(await screen.findByText("Type at least 2 characters")).toBeTruthy();
    await user.type(box, "qra");
    expect(box).toHaveProperty("value", "zqra");
    await waitFor(() => expect(api.to("GET", "/hr/staff?q=zqra")).toHaveLength(1));
    await user.selectOptions(screen.getByLabelText("Status"), "On notice");
    await waitFor(() => expect(api.to("GET", "/hr/staff?q=zqra&status=NOTICE")).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await waitFor(() => expect(api.to("GET", "/hr/staff?q=zqra&status=NOTICE&cursor=n2")).toHaveLength(1));
  });

  it("an HR executive (no login access) sees no login column and no login details", async () => {
    mockApi({ ...adminReads(), "GET /auth/me": me(["hr.staff.read", "hr.staff.manage"]) });
    renderApp({ path: "/admin/staff" });
    const table = await screen.findByRole("table", { name: "Staff" });
    expect(within(table).queryByRole("columnheader", { name: "Login" })).toBeNull();
  });

  it("IT (read only) sees no New staff", async () => {
    mockApi({ ...adminReads(), "GET /auth/me": meItAdmin() });
    renderApp({ path: "/admin/staff" });
    await screen.findByRole("table", { name: "Staff" });
    expect(screen.queryByRole("link", { name: "New staff" })).toBeNull();
  });
});

describe("a staff record", () => {
  it("HR sees Edit and not Create login", async () => {
    mockApi({ ...adminReads(), "GET /auth/me": meHrManager() });
    renderApp({ path: `/admin/staff/${uuid("5a1")}` });
    expect(await screen.findByRole("heading", { level: 2, name: "Zqmeena Zqpatel" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Edit" }).getAttribute("href")).toBe(`/admin/staff/${uuid("5a1")}/edit`);
    expect(screen.queryByRole("button", { name: "Create login" })).toBeNull();
    expect(screen.getByText("2 Nov 2026")).toBeTruthy();
  });

  it("HR sees no Edit on their own record (D2: the server refuses it), by staff id or by login", async () => {
    mockApi({ ...adminReads(), "GET /auth/me": meHrManager({ staffId: uuid("5a1") }) });
    renderApp({ path: `/admin/staff/${uuid("5a1")}` });
    expect(await screen.findByRole("heading", { level: 2, name: "Zqmeena Zqpatel" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  });

  it("HR sees no Edit on the record whose login is theirs, even when /auth/me names no staff record", async () => {
    const record = staff({ login: { id: ME_ID, username: "clerk", status: "ACTIVE" } });
    mockApi({ ...adminReads({ staffRecord: record }), "GET /auth/me": meHrManager() });
    renderApp({ path: `/admin/staff/${record.id}` });
    expect(await screen.findByRole("heading", { level: 2, name: record.fullName })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  });

  it.each([
    ["has a login", { login: { id: uuid("1a1"), username: "zqmeena.zqpatel", status: "ACTIVE" } }],
    ["is suspended", { status: "SUSPENDED" }],
    ["has left", { status: "EXITED" }],
  ])("IT sees no Create login when the staff member %s", async (_, overrides) => {
    const record = staff(overrides);
    mockApi({ ...adminReads({ staffRecord: record }), "GET /auth/me": meItAdmin() });
    renderApp({ path: `/admin/staff/${record.id}` });
    await screen.findByRole("heading", { level: 2, name: record.fullName });
    expect(screen.queryByRole("button", { name: "Create login" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  });

  it("says so for an address that is not a staff record", async () => {
    mockApi({ "GET /auth/me": meItAdmin() });
    renderApp({ path: "/admin/staff/not-an-id" });
    expect(await screen.findByText(/There is no staff record at this address/)).toBeTruthy();
  });
});

describe("creating a login (IT)", () => {
  it("suggests the username, takes an edit, shows the one-time password once, then opens the login; the password is kept nowhere", async () => {
    const created = login({ id: uuid("1a9"), username: "zqmeena.p" });
    const api = mockApi({
      ...adminReads({ loginDetail: created }),
      "GET /auth/me": meItAdmin(),
      "POST /admin/users": { status: 201, body: { user: created, oneTimePassword: OTP } },
    });
    const { user, router, queryClient } = renderApp({ path: `/admin/staff/${uuid("5a1")}` });
    await user.click(await screen.findByRole("button", { name: "Create login" }));
    const form = await screen.findByRole("dialog", { name: "Create a login" });
    const username = within(form).getByLabelText("Username");
    expect(username).toHaveProperty("value", "zqmeena.zqpatel");
    await user.clear(username);
    await user.type(username, "admin");
    await user.click(within(form).getByRole("button", { name: "Create login" }));
    expect(await within(form).findByText("This username is reserved; choose another")).toBeTruthy();
    await user.clear(username);
    await user.type(username, "ZQmeena.P");
    await user.click(within(form).getByRole("button", { name: "Create login" }));

    const shown = await screen.findByRole("dialog", { name: "One-time password" });
    expect(within(shown).getByLabelText("One-time password").textContent).toBe(OTP);
    expect(within(shown).getByText("Give this to the person in private. It is not shown again.")).toBeTruthy();
    expect(within(shown).getByRole("button", { name: "Copy" })).toBeTruthy();
    const [call] = api.to("POST", "/admin/users");
    expect(call.body).toEqual({ staffId: uuid("5a1"), username: "zqmeena.p" });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expectNoOtp(queryClient, router, { mutationsToo: false }); // while it is shown: only in the mutation's result
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "One-time password" })).toBeTruthy(); // Esc does not lose it

    await user.click(within(shown).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/logins/${created.id}`));
    expect(await screen.findByRole("heading", { level: 2, name: "zqmeena.p" })).toBeTruthy();
    expect(screen.queryByText(OTP)).toBeNull();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expectNoOtp(queryClient, router);
  });

  it("a taken username is said on the field; the retry sends the same key", async () => {
    const api = mockApi({
      ...adminReads(),
      "GET /auth/me": meItAdmin(),
      "POST /admin/users": [json(409, { code: "duplicate", title: "Already exists" }), json(503, { code: "service_unavailable", title: "Not responding" })],
    });
    const { user } = renderApp({ path: `/admin/staff/${uuid("5a1")}` });
    await user.click(await screen.findByRole("button", { name: "Create login" }));
    const form = await screen.findByRole("dialog", { name: "Create a login" });
    await user.click(within(form).getByRole("button", { name: "Create login" }));
    expect(await within(form).findByText("This username is taken; choose another")).toBeTruthy();
    await user.click(within(form).getByRole("button", { name: "Create login" }));
    expect(await within(form).findByRole("alert")).toBeTruthy();
    const keys = api.to("POST", "/admin/users").map((c) => c.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("a refusal is said in plain words", async () => {
    mockApi({ ...adminReads(), "GET /auth/me": meItAdmin(), "POST /admin/users": json(409, { code: "staff_not_active", title: "x" }) });
    const { user } = renderApp({ path: `/admin/staff/${uuid("5a1")}` });
    await user.click(await screen.findByRole("button", { name: "Create login" }));
    const form = await screen.findByRole("dialog", { name: "Create a login" });
    await user.click(within(form).getByRole("button", { name: "Create login" }));
    expect((await within(form).findByRole("alert")).textContent).toBe("A login can be created only for staff who are active or on notice.");
  });

  it("a staff member who got a login meanwhile is said to have one (not a taken username)", async () => {
    mockApi({ ...adminReads(), "GET /auth/me": meItAdmin(), "POST /admin/users": json(409, { code: "staff_has_login", title: "x" }) });
    const { user } = renderApp({ path: `/admin/staff/${uuid("5a1")}` });
    await user.click(await screen.findByRole("button", { name: "Create login" }));
    const form = await screen.findByRole("dialog", { name: "Create a login" });
    await user.click(within(form).getByRole("button", { name: "Create login" }));
    expect((await within(form).findByRole("alert")).textContent).toBe("This staff member already has a login.");
    expect(within(form).queryByText(/taken/)).toBeNull();
  });
});

describe("new staff (HR)", () => {
  it("checks the typed form, then saves it once with one key and opens the record", async () => {
    const saved = staff({ id: uuid("5a7"), employeeNo: "ZQ-0777", fullName: "Zqanita Zqdas" });
    const api = mockApi({
      ...adminReads({ staffRecord: saved }),
      "GET /auth/me": meHrManager(),
      "POST /hr/staff": [json(409, { code: "duplicate", title: "Already exists" }), { status: 201, body: { staff: saved } }],
    });
    const { user, router } = renderApp({ path: "/admin/staff/new" });
    await screen.findByRole("heading", { level: 2, name: "New staff" });
    await waitFor(() => expect(screen.getAllByRole("option", { name: "Medical officer" }).length).toBe(1));
    expect(screen.queryByRole("option", { name: "Old desk" })).toBeNull(); // inactive designations are not offered

    await user.click(screen.getByRole("button", { name: "Save staff member" }));
    expect(await screen.findByText(/An employee number has 2 to 32/)).toBeTruthy();
    expect(screen.getByText("Enter the full name")).toBeTruthy();
    expect(screen.getByText("Choose the designation", { selector: ".mantine-InputWrapper-error" })).toBeTruthy();
    expect(api.to("POST", "/hr/staff")).toHaveLength(0);

    await user.type(screen.getByLabelText(/Employee number/), "zq-0777");
    await user.type(screen.getByLabelText(/Full name/), "  Zqanita   Zqdas ");
    await user.selectOptions(screen.getByLabelText(/Designation/), "Medical officer");
    await user.selectOptions(screen.getByLabelText(/Department/), "Accounts");
    const joined = screen.getByLabelText(/Joined on/);
    await user.clear(joined);
    await user.type(joined, "2026-12-01");
    await user.click(screen.getByRole("button", { name: "Save staff member" }));
    expect(await screen.findByText("This employee number is already in use")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save staff member" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/staff/${saved.id}`));
    const sent = api.to("POST", "/hr/staff");
    expect(sent.map((c) => c.body)).toEqual([
      { employeeNo: "ZQ-0777", fullName: "Zqanita Zqdas", designationId: DESIGNATIONS[0].id, departmentId: DEPARTMENTS[1].id, joinedOn: "2026-12-01" },
      { employeeNo: "ZQ-0777", fullName: "Zqanita Zqdas", designationId: DESIGNATIONS[0].id, departmentId: DEPARTMENTS[1].id, joinedOn: "2026-12-01" },
    ]);
    expect(sent[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(sent[1].headers["Idempotency-Key"]).toBe(sent[0].headers["Idempotency-Key"]);
  });
});

describe("editing a staff record (HR)", () => {
  it("sends only what changed, with the version; a stale version offers Reload", async () => {
    const record = staff();
    const fresh = staff({ fullName: "Zqmeena Zqshah", version: 4 });
    const api = mockApi({
      ...adminReads({ staffRecord: record }),
      [`GET /hr/staff/${record.id}`]: [{ body: { staff: record } }, { body: { staff: fresh } }],
      "GET /auth/me": meHrManager(),
      [`PATCH /hr/staff/${record.id}`]: [json(409, { code: "conflict", title: "Changed by someone else" }), { body: { staff: { ...fresh, status: "NOTICE", version: 5 } } }],
    });
    const { user, router } = renderApp({ path: `/admin/staff/${record.id}/edit` });
    const name = await screen.findByLabelText(/Full name/);
    expect(name).toHaveProperty("value", "Zqmeena Zqpatel");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Change at least one field")).toBeTruthy();
    expect(api.to("PATCH", `/hr/staff/${record.id}`)).toHaveLength(0);

    await user.selectOptions(screen.getByLabelText(/Status/), "On notice");
    await user.selectOptions(screen.getByLabelText(/Department/), "No department");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Someone else changed this record; your changes were not saved.")).toBeTruthy();
    expect(api.to("PATCH", `/hr/staff/${record.id}`)[0].body).toEqual({ version: 3, departmentId: null, status: "NOTICE" });

    await user.click(screen.getByRole("button", { name: "Reload the record" }));
    await waitFor(() => expect(screen.getByLabelText(/Full name/)).toHaveProperty("value", "Zqmeena Zqshah"));
    await user.selectOptions(screen.getByLabelText(/Status/), "On notice");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/staff/${record.id}`));
    expect(api.to("PATCH", `/hr/staff/${record.id}`)[1].body).toEqual({ version: 4, status: "NOTICE" });
  });
});

describe("renaming someone with a professional registration (HR)", () => {
  const WARNING = "Changing the name affects the professional registration";
  const WORDS =
    "Zqmeena Zqpatel has a professional registration that is verified or waiting for verification. A registration counts only under the name it was entered with: after this change it stops counting, and a role that needs it stops working, until HR enters it again under the new name and a second person verifies it.";

  async function openEdit(registrations, extra = {}) {
    const record = staff();
    const api = mockApi({
      ...adminReads({ staffRecord: record, registrations }),
      "GET /auth/me": meHrManager(),
      [`PATCH /hr/staff/${record.id}`]: { body: { staff: { ...record, fullName: "Zqmeena Zqshah", version: 4 } } },
      ...extra,
    });
    const app = renderApp({ path: `/admin/staff/${record.id}/edit` });
    await screen.findByLabelText(/Full name/);
    await waitFor(() => expect(api.to("GET", `/hr/staff/${record.id}/registrations`).length).toBeGreaterThan(0));
    return { api, record, ...app };
  }

  it.each([
    ["a verified one", registration()],
    ["one waiting for verification", registration({ status: "PENDING", current: false, verifiedAt: null, verifiedBy: null })],
  ])("with %s: warns once the name is changed, and still saves the new name", async (_, reg) => {
    const { user, api, record, router } = await openEdit([reg]);
    expect(screen.queryByText(WARNING)).toBeNull(); // nothing changed yet
    await user.selectOptions(screen.getByLabelText(/Status/), "On notice");
    expect(screen.queryByText(WARNING)).toBeNull(); // another field: no warning
    const name = screen.getByLabelText(/Full name/);
    await user.clear(name);
    await user.type(name, "Zqmeena Zqshah");
    const alert = (await screen.findByText(WARNING)).closest('[role="status"]');
    expect(alert.textContent).toContain(WORDS);
    const readsBefore = api.to("GET", `/hr/staff/${record.id}/registrations`).length;
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/staff/${record.id}`));
    expect(api.to("PATCH", `/hr/staff/${record.id}`)[0].body).toEqual({ version: 3, fullName: "Zqmeena Zqshah", status: "NOTICE" });
    // The rename changes the registrations' statuses: they are read again, not shown from the cache.
    await waitFor(() => expect(api.to("GET", `/hr/staff/${record.id}/registrations`).length).toBeGreaterThan(readsBefore));
  });

  it("typing the same name back, or only spaces around it, takes the warning away", async () => {
    const { user } = await openEdit([registration()]);
    const name = screen.getByLabelText(/Full name/);
    await user.type(name, "x");
    expect(await screen.findByText(WARNING)).toBeTruthy();
    await user.type(name, "{Backspace}  ");
    await waitFor(() => expect(screen.queryByText(WARNING)).toBeNull());
  });

  it.each([
    ["no registration", []],
    [
      "only expired, revoked, rejected, withdrawn or name-changed ones",
      ["EXPIRED", "REVOKED", "REJECTED", "WITHDRAWN", "NAME_CHANGED"].map((status, i) => registration({ id: uuid(`7f${i}`), status, current: false })),
    ],
  ])("with %s: no warning", async (_, regs) => {
    const { user } = await openEdit(regs);
    const name = screen.getByLabelText(/Full name/);
    await user.clear(name);
    await user.type(name, "Zqmeena Zqshah");
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("registrations that cannot be read never block the edit (no warning)", async () => {
    const record = staff();
    const { user, api, router } = await openEdit([], { [`GET /hr/staff/${record.id}/registrations`]: json(500, { code: "internal", title: "Server error" }) });
    const name = screen.getByLabelText(/Full name/);
    await user.clear(name);
    await user.type(name, "Zqmeena Zqshah");
    expect(screen.queryByText(WARNING)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/staff/${record.id}`));
    expect(api.to("PATCH", `/hr/staff/${record.id}`)).toHaveLength(1);
  });
});
