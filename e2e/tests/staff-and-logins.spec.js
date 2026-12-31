// Staff records and logins, each person at their own computer (a browser
// context each), every one through the real login page:
// - HR (meenakshi.dobhal) adds a staff member; IT (it_officer, with its two-step code)
//   creates the login and sees the one-time password once, grants the role
//   the designation suggests; the new person logs in with that password, must
//   change it, and sees that role's menu.
// - Separation of duties (D1): HR cannot create logins or grant roles, IT
//   cannot add or edit staff, on the screens and at the API.
// - IT disables a login while it is in use elsewhere: that person's next
//   request ends their session; enabled again, they log in.
// Each also checks that no password, one-time password, two-step code or
// secret ever reached an address.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { STAFF, USERS } from "../support/data.js";
import {
  authenticatorOf,
  logIn,
  mainNav,
  navigate,
  NO_ACCESS,
  openUserMenu,
  password,
  recordAddresses,
  sendFromPage,
  submitLogin,
  urlPath,
  UUID,
} from "../support/journey.js";

const IT = USERS.itOfficer;
const FORBIDDEN = Object.freeze({ status: 403, code: "forbidden" });

/** A person at their own computer: a new browser context and page, with its addresses recorded. */
async function computer(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page, addresses: recordAddresses(context) };
}

/** The IT admin's typed codes and secret, with the run's password: none may reach an address. */
const itSecrets = () => [password(), process.env.E2E_IT_OFFICER_TOTP_SECRET, ...authenticatorOf(IT).issued];

/** The id at the end of the page's address (/admin/staff/<id>, /admin/logins/<id>). */
function idOf(page) {
  const id = new URL(page.url()).pathname.split("/").at(-1);
  expect(id).toMatch(new RegExp(`^${UUID}$`));
  return id;
}

/** The home page's task tiles, by name, in order. */
async function expectTasks(page, names) {
  const tiles = page.getByRole("list", { name: "Your tasks" }).getByRole("link");
  await expect(tiles).toHaveCount(names.length);
  for (const [i, name] of names.entries()) await expect(tiles.nth(i)).toHaveAccessibleName(name);
}

/** Staff list: searches `text` and opens the record of the one row naming `fullName`. */
async function openStaff(page, text, fullName) {
  await navigate(page, "Staff");
  await expect(page).toHaveURL(urlPath("/admin/staff"));
  await page.getByLabel("Search staff").fill(text);
  const row = page.getByRole("table", { name: "Staff" }).getByRole("row").filter({ hasText: fullName });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(urlPath("/admin/staff/{id}"));
  await expect(page.getByRole("heading", { name: fullName })).toBeVisible();
}

/** Logins list: searches `username` and opens that login's page. */
async function openLogin(page, username) {
  await navigate(page, "Logins");
  await expect(page).toHaveURL(urlPath("/admin/logins"));
  await page.getByLabel("Search logins").fill(username);
  await page.getByRole("table", { name: "Logins" }).getByRole("link", { name: username, exact: true }).click();
  await expect(page).toHaveURL(urlPath("/admin/logins/{id}"));
  await expect(page.getByRole("heading", { name: username, exact: true })).toBeVisible();
}

test.describe.serial("staff and logins", () => {
  test("HR adds a staff member; IT creates the login (one-time password shown once) and grants the suggested role; the new person changes the password and sees that role's menu", async ({ browser }) => {
    const s = STAFF.newHire;

    // HR, at the HR office.
    const hr = await computer(browser);
    await logIn(hr.page, USERS.hr);
    await hr.page.getByRole("main").getByRole("link", { name: "New staff" }).click();
    await expect(hr.page).toHaveURL(urlPath("/admin/staff/new"));
    const form = hr.page.getByRole("form", { name: "New staff" });
    await form.getByLabel("Employee number").fill(s.employeeNo);
    await form.getByLabel("Full name").fill(s.fullName);
    await form.getByLabel("Designation").selectOption({ label: s.designation });
    await form.getByLabel("Department").selectOption({ label: s.department });
    await form.getByRole("button", { name: "Save staff member" }).click();
    await expect(hr.page).toHaveURL(urlPath("/admin/staff/{id}"));
    await expect(hr.page.getByRole("heading", { name: s.fullName })).toBeVisible();
    await expect(hr.page.getByText(s.employeeNo, { exact: true })).toBeVisible();
    await expect(hr.page.getByText(s.designation, { exact: true })).toBeVisible();
    await expect(hr.page.getByText("No login", { exact: true })).toBeVisible();
    hr.addresses.check([password()], "at HR");
    await hr.context.close();

    // IT finds them and creates the login.
    const it = await computer(browser);
    await logIn(it.page, IT);
    await openStaff(it.page, "Semwal", s.fullName);
    const create = it.page.getByRole("dialog", { name: "Create a login" });
    await it.page.getByRole("button", { name: "Create login" }).click();
    await expect(create.getByLabel("Username")).toHaveValue(s.suggestedUsername); // suggested from the name
    await create.getByRole("button", { name: "Create login" }).click();

    const shown = it.page.getByRole("dialog", { name: "One-time password" });
    await expect(shown).toContainText(`The one-time password for ${s.suggestedUsername}`);
    await expect(shown).toContainText("Give this to the person in private. It is not shown again.");
    const value = shown.locator('[aria-label="One-time password"]');
    await expect(value).toHaveText(/^[A-Za-z0-9_-]{20}$/);
    const oneTimePassword = (await value.textContent()).trim();
    await it.page.keyboard.press("Escape"); // only Done closes it
    await expect(shown).toBeVisible();
    await shown.getByRole("button", { name: "Done" }).click();

    // The login's page; the password is gone, and is not shown again.
    await expect(shown).toHaveCount(0);
    await expect(it.page).toHaveURL(urlPath("/admin/logins/{id}"));
    await expect(it.page.getByRole("heading", { name: s.suggestedUsername, exact: true })).toBeVisible();
    await expect(it.page.getByText("Must set their own at the next login")).toBeVisible();
    await expect(it.page.getByText(oneTimePassword)).toHaveCount(0);
    await it.page.reload();
    await expect(it.page.getByRole("heading", { name: s.suggestedUsername, exact: true })).toBeVisible();
    await expect(it.page.getByRole("dialog")).toHaveCount(0);
    await expect(it.page.getByText(oneTimePassword)).toHaveCount(0);
    await expect(it.page.getByText("No roles: this login can do nothing yet.")).toBeVisible();

    // Grant the role the designation suggests (listed first, under its own heading).
    await it.page.getByRole("button", { name: "Grant role" }).click();
    const grant = it.page.getByRole("dialog", { name: `Grant a role to ${s.suggestedUsername}` });
    const role = grant.locator('select[name="roleId"]');
    await expect(role.locator(`optgroup[label="Suggested for ${s.designation}"] option`)).toHaveText(["Emergency desk", s.suggestedRole]); // the emergency slice added a second role for this designation
    await expect(role.locator("optgroup").first()).toHaveAttribute("label", `Suggested for ${s.designation}`);
    await role.selectOption({ label: s.suggestedRole });
    await expect(grant.getByLabel("The whole hospital")).toBeChecked();
    await grant.getByRole("button", { name: "Grant role" }).click();
    await expect(grant).toHaveCount(0);
    await expect(it.page.getByRole("status").filter({ hasText: `${s.suggestedRole} granted.` })).toBeVisible();
    const roles = it.page.getByRole("table", { name: "Roles" });
    await expect(roles).toContainText(s.suggestedRole);
    await expect(roles).toContainText("Whole hospital");
    it.addresses.check([oneTimePassword, ...itSecrets()], "at IT");

    // The new person, at the front desk: the one-time password, then their own.
    const person = await computer(browser);
    await person.page.goto("/login");
    await submitLogin(person.page, { username: s.suggestedUsername }, { with: oneTimePassword });
    await expect(person.page).toHaveURL(urlPath("/change-password"));
    await expect(person.page.getByRole("heading", { name: "Change your password" })).toBeVisible();
    await expect(person.page.getByText("You must set your own password before you continue.")).toBeVisible();
    await expect(mainNav(person.page)).toHaveCount(0);
    await person.page.getByLabel("Current password").fill(oneTimePassword);
    await person.page.getByLabel("New password", { exact: true }).fill(password());
    await person.page.getByLabel("Repeat new password").fill(password());
    await person.page.getByRole("button", { name: "Change password" }).click();
    await expect(person.page).toHaveURL(urlPath("/"));
    await expect(person.page.getByRole("heading", { name: `Welcome, ${s.fullName}` })).toBeVisible();
    await expect(mainNav(person.page).getByRole("link")).toHaveText(s.nav);
    const menu = await openUserMenu(person.page, { displayName: s.fullName });
    await expect(menu.getByRole("list", { name: "Your roles" }).getByRole("listitem")).toHaveText([s.suggestedRole]);
    await expect(menu.getByRole("menuitem", { name: "Security" })).toBeVisible();
    person.addresses.check([oneTimePassword, password()], "at the new person's computer");

    // IT sees that the one-time password has been replaced.
    await it.page.reload();
    await expect(it.page.getByRole("heading", { name: s.suggestedUsername, exact: true })).toBeVisible();
    await expect(it.page.getByText("Must set their own at the next login")).toHaveCount(0);
    await it.context.close();
    await person.context.close();
  });

  test("separation of duties: HR has no Create login or Grant role, IT no New staff or Edit; direct addresses and API calls are refused", async ({ browser }) => {
    const s = STAFF.noLogin;

    // HR: staff records yes (New staff, Edit), logins read-only. The HR
    // manager also verifies professional registrations (Approvals waiting)
    // and enters them (My requests); none of IT's tiles.
    const hr = await computer(browser);
    await logIn(hr.page, USERS.hr);
    await expectTasks(hr.page, ["Approvals waiting", "My requests", "Staff", "New staff"]);
    await openStaff(hr.page, "Bhatt", s.fullName);
    const staffId = idOf(hr.page);
    await expect(hr.page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
    await expect(hr.page.getByText("No login", { exact: true })).toBeVisible();
    await expect(hr.page.getByRole("button", { name: "Create login" })).toHaveCount(0);

    await openLogin(hr.page, USERS.clerk.username);
    const clerkId = idOf(hr.page);
    await expect(hr.page.getByRole("table", { name: "Roles" })).toContainText("Front office (registration)");
    await expect(hr.page.getByRole("group", { name: "Login actions" })).toHaveCount(0);
    for (const name of ["Reset password", "Disable", "End all sessions", "Grant role", "End"]) {
      await expect(hr.page.getByRole("button", { name, exact: true }), name).toHaveCount(0);
    }
    await expect(hr.page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
    // Sent by hand from HR's browser, the API refuses them too.
    expect(await sendFromPage(hr.page, "POST", "/admin/users", { staffId, username: "manoj.bhatt" }), "create a login").toEqual(FORBIDDEN);
    expect(await sendFromPage(hr.page, "POST", `/admin/users/${clerkId}/grants`, { roleId: randomUUID(), unitId: null, expiresAt: null }), "grant a role").toEqual(FORBIDDEN);
    expect(await sendFromPage(hr.page, "POST", `/admin/users/${clerkId}/disable`, { reason: "OTHER" }), "disable a login").toEqual(FORBIDDEN);
    hr.addresses.check([password()], "at HR");
    await hr.context.close();

    // IT: logins yes (Create login), staff records read-only.
    const it = await computer(browser);
    await logIn(it.page, IT);
    await navigate(it.page, "Staff");
    await expect(it.page.getByRole("heading", { name: "Staff", exact: true })).toBeVisible();
    await expect(it.page.getByRole("main").getByRole("link", { name: "New staff" })).toHaveCount(0);
    await it.page.goto(`/admin/staff/${staffId}`);
    await expect(it.page.getByRole("heading", { name: s.fullName })).toBeVisible();
    await expect(it.page.getByRole("button", { name: "Create login" })).toBeVisible();
    await expect(it.page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
    for (const path of ["/admin/staff/new", `/admin/staff/${staffId}/edit`]) {
      await it.page.goto(path);
      await expect(it.page).toHaveURL(urlPath(path.replace(staffId, "{id}")));
      await expect(it.page.getByText(NO_ACCESS)).toBeVisible();
      await expect(it.page.getByRole("form")).toHaveCount(0);
      await expect(it.page.getByRole("textbox")).toHaveCount(0);
    }
    const designations = await it.page.evaluate(() => fetch("/api/v1/hr/designations").then((r) => r.json()));
    const designationId = designations.data.find((d) => d.code === s.designationCode).id;
    const newStaff = { employeeNo: "E2E-0299", fullName: "Invented By IT", designationId, departmentId: null, joinedOn: "2026-01-01" };
    expect(await sendFromPage(it.page, "POST", "/hr/staff", newStaff), "add a staff record").toEqual(FORBIDDEN);
    expect(await sendFromPage(it.page, "PATCH", `/hr/staff/${staffId}`, { version: 1, fullName: "Renamed By IT" }), "edit a staff record").toEqual(FORBIDDEN);
    await it.page.goto(`/admin/staff/${staffId}`);
    await expect(it.page.getByRole("heading", { name: s.fullName })).toBeVisible(); // unchanged
    it.addresses.check(itSecrets(), "at IT");
    await it.context.close();
  });

  test("IT disables a login in use elsewhere: that person's next request ends the session; enabled again, they log in", async ({ browser }) => {
    const who = USERS.pharmacist;
    const desk = await computer(browser);
    await logIn(desk.page, who);

    const it = await computer(browser);
    await logIn(it.page, IT);
    await openLogin(it.page, who.username);
    // In use now (at least the desk's session: other journeys may have left one open).
    await expect(it.page.getByRole("table", { name: "Sessions" }).locator("tbody tr").first()).toBeVisible();
    const actions = it.page.getByRole("group", { name: "Login actions" });
    await actions.getByRole("button", { name: "Disable", exact: true }).click();
    const disable = it.page.getByRole("dialog", { name: "Disable this login?" });
    const reason = disable.locator('select[name="reason"]');
    await expect(reason.locator("option")).toHaveText(["Choose the reason", "Left the hospital", "On long leave", "Security concern", "Other reason"]);
    await reason.selectOption({ label: "On long leave" });
    await disable.getByRole("button", { name: "Disable login" }).click();
    await expect(disable).toHaveCount(0);
    await expect(it.page.getByRole("status").filter({ hasText: "Login disabled." })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Enable", exact: true })).toBeVisible();
    await expect(it.page.getByText("Not logged in anywhere now.")).toBeVisible();

    // The pharmacist's next click that asks the server: the session is over.
    const menu = await openUserMenu(desk.page, who);
    await menu.getByRole("menuitem", { name: "Security" }).click();
    await expect(desk.page).toHaveURL(urlPath("/login"));
    await expect(desk.page.getByRole("heading", { name: "Hospital Information System" })).toBeVisible();
    await expect(desk.page.getByRole("status")).toHaveText("Your login has been switched off. Contact IT if this is wrong.");
    // And the password alone no longer opens it.
    await submitLogin(desk.page, who);
    await expect(desk.page.getByRole("alert")).toContainText("This login is not active");
    await expect(desk.page).toHaveURL(urlPath("/login"));

    // Enabled again: they log in.
    await actions.getByRole("button", { name: "Enable", exact: true }).click();
    const enable = it.page.getByRole("dialog", { name: "Enable this login?" });
    await enable.getByRole("button", { name: "Enable login" }).click();
    await expect(enable).toHaveCount(0);
    await expect(it.page.getByRole("status").filter({ hasText: "Login enabled." })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Disable", exact: true })).toBeVisible();
    const activity = it.page.getByRole("table", { name: "Recent activity" });
    await expect(activity).toContainText("Login disabled");
    await expect(activity).toContainText("Login enabled again");

    // Logged in again, back on the screen the ended session was opening.
    await submitLogin(desk.page, who);
    await expect(desk.page.getByRole("banner").getByRole("button", { name: who.displayName })).toBeVisible();
    await expect(desk.page).toHaveURL(urlPath("/account/security"));
    await expect(desk.page.getByRole("heading", { name: "Security", exact: true })).toBeVisible();
    desk.addresses.check([password()], "at the pharmacist's computer");
    it.addresses.check(itSecrets(), "at IT");
    await desk.context.close();
    await it.context.close();
  });
});
