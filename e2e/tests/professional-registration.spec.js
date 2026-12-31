// Professional registration verified by a second person
// (docs/decisions/0005-professional-registration.md, section 7), each person
// at their own computer (a browser context each), every one through the real
// login page. One story in four journeys, run in order (each needs the one
// before it):
// 1. The HR executive (pooja.bhatt) adds a medical officer and enters a
//    MEDICAL registration: it waits for verification. IT (it_officer) creates
//    the login, sees the doctor role marked as needing a verified
//    registration (Grant disabled), and a grant sent by hand to the API is
//    refused with registration_required.
// 2. The HR executive has no Approve on their own entry; the HR manager
//    (meenakshi.dobhal) verifies it from the inbox (re-authenticating if asked); the
//    staff page shows it verified.
// 3. IT grants the doctor role; the new doctor logs in with the one-time
//    password, sets their own, and sees the doctor's menu.
// 4. HR revokes the registration: the doctor's next page load has lost the
//    doctor's menu, and IT's login page shows the grant "not in effect".
// Each checks that no password, code, secret or registration number ever
// reached an address.
import { addYears, hospitalDate } from "@his/shared/dates";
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

const s = STAFF.newDoctor;
const HR_EXEC = USERS.hrExec;
const HR_MANAGER = USERS.hr;
const IT = USERS.itOfficer;
const DOCTOR = Object.freeze({ username: s.username, displayName: s.fullName });

// The last valid day typed: five years from today (hospital date), so the
// registration is current and not close to running out.
const VALID_UNTIL = addYears(hospitalDate(), 5);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A YYYY-MM-DD date as the screens show it: "1 Jun 2019". */
function dayWords(dateOnly) {
  const [y, m, d] = dateOnly.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

const NEEDS_REGISTRATION = `Needs a verified ${s.profession} registration`;
const VERIFIED_UNTIL = `Verified ${s.profession} registration, valid until ${dayWords(VALID_UNTIL)}`;
const NOT_IN_EFFECT = `Not in effect: no current ${s.profession} registration`;
const SUMMARY = `${s.profession} registration for ${s.employeeNo}`;

// What the journeys pass on to the next, in this worker's memory only.
const story = { staffId: null, loginId: null, approvalId: null, oneTimePassword: null };

/** A person at their own computer: a new browser context and page, with its addresses recorded. */
async function computer(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page, addresses: recordAddresses(context) };
}

/** IT's typed codes and secret, with the run's password: none may reach an address. */
const itSecrets = () => [password(), process.env.E2E_IT_OFFICER_TOTP_SECRET, ...authenticatorOf(IT).issued];

/** The id at the end of the page's address (/admin/staff/<id>, /admin/logins/<id>). */
function idOf(page) {
  const id = new URL(page.url()).pathname.split("/").at(-1);
  expect(id).toMatch(new RegExp(`^${UUID}$`));
  return id;
}

/** Staff list: searches the journey's employee number and opens that staff member's record. */
async function openStaff(page) {
  await navigate(page, "Staff");
  await expect(page).toHaveURL(urlPath("/admin/staff"));
  await page.getByLabel("Search staff").fill(s.employeeNo);
  const row = page.getByRole("table", { name: "Staff" }).getByRole("row").filter({ hasText: s.fullName });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(urlPath(`/admin/staff/${story.staffId}`));
  await expect(page.getByRole("heading", { name: s.fullName })).toBeVisible();
}

/** Logins list: searches the journey's username and opens that login's page. */
async function openLogin(page) {
  await navigate(page, "Logins");
  await expect(page).toHaveURL(urlPath("/admin/logins"));
  await page.getByLabel("Search logins").fill(s.username);
  await page.getByRole("table", { name: "Logins" }).getByRole("link", { name: s.username, exact: true }).click();
  await expect(page).toHaveURL(urlPath(`/admin/logins/${story.loginId}`));
  await expect(page.getByRole("heading", { name: s.username, exact: true })).toBeVisible();
}

/** The value of a labelled field on the login page (its label, then its value). */
const fieldValue = (page, label) => page.getByText(label, { exact: true }).locator("xpath=following-sibling::*[1]");

/** The staff page's registrations table, and its one row (the journey's registration). */
async function registrationRow(page) {
  const table = page.getByRole("table", { name: "Professional registrations" });
  await expect(table.getByRole("row")).toHaveCount(2); // the header and the one registration
  return table.getByRole("row").filter({ hasText: s.registrationNo });
}

/** Asserts the columns of the registration's row: what was entered, its status, and who entered and verified it. */
async function expectRow(row, { status, verifiedBy }) {
  const cells = row.getByRole("cell");
  await expect(cells.nth(0)).toHaveText(s.profession);
  await expect(cells.nth(1)).toHaveText(s.council);
  await expect(cells.nth(2)).toHaveText(s.registrationNo); // spaces left out, upper case
  await expect(cells.nth(3)).toHaveText(dayWords(s.registeredOn));
  await expect(cells.nth(4)).toHaveText(dayWords(VALID_UNTIL));
  await expect(cells.nth(5)).toContainText(status);
  await expect(cells.nth(6)).toHaveText(HR_EXEC.displayName);
  await expect(cells.nth(7)).toHaveText(verifiedBy);
}

/**
 * After an action that needs a recent re-authentication (D6: within 5
 * minutes of the last password check, a login counting as one): waits for
 * `done`, answering "Confirm it is you" first if the server asked (the
 * password, and the two-step code for someone who has it).
 */
async function confirmIfAsked(page, who, done) {
  const reauth = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(done.or(reauth).first()).toBeVisible();
  if (await reauth.isVisible()) {
    await reauth.getByLabel("Your password").fill(password());
    if (who.twoStep) await reauth.getByLabel("6-digit code").fill(await authenticatorOf(who).nextCode());
    await reauth.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(reauth).toHaveCount(0);
  }
  await expect(done).toBeVisible();
}

test.describe.serial("professional registration verified by a second person", () => {
  test("HR enters a medical officer's registration, which waits for verification; IT sees the doctor role needs it, and the API refuses the grant", async ({ browser }) => {
    // The HR executive, at the HR office: the staff record, then the registration.
    const hr = await computer(browser);
    await logIn(hr.page, HR_EXEC);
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
    story.staffId = idOf(hr.page);

    await expect(hr.page.getByRole("heading", { name: "Professional registration", level: 3 })).toBeVisible();
    await expect(hr.page.getByText("No registration recorded", { exact: true })).toBeVisible();
    await hr.page.getByRole("button", { name: "Add registration" }).click();
    const add = hr.page.getByRole("dialog", { name: "Add a professional registration" });
    const profession = add.locator('select[name="profession"]'); // getByLabel("Profession") also finds the form, "Add a professional registration"
    await expect(profession.locator("option")).toHaveText(["Choose the profession", "Medical (doctor)", "Nursing", "Pharmacy"]);
    await profession.selectOption({ label: s.profession });
    await add.getByLabel("Issuing council").fill(s.council);
    await add.getByLabel("Registration number").fill(s.typedNo);
    await add.getByLabel("Registration date (optional)").fill(s.registeredOn);
    await add.getByLabel("Last valid day (optional)").fill(VALID_UNTIL);
    await add.getByRole("button", { name: "Send for verification" }).click();
    await expect(add).toHaveCount(0);

    const sent = hr.page.getByRole("status").filter({ hasText: "Sent for verification" });
    await expect(sent).toContainText(`The ${s.profession} registration of ${s.fullName} waits for an HR manager to verify it (never the person who entered it). It does not count until then.`);
    const sentLink = sent.getByRole("link", { name: "Open the request" });
    await expect(sentLink).toHaveAttribute("href", new RegExp(`^/approvals/${UUID}$`));
    story.approvalId = (await sentLink.getAttribute("href")).split("/").at(-1);

    // Waiting, with a link to its request; nobody has verified it.
    const row = await registrationRow(hr.page);
    await expectRow(row, { status: "Waiting for verification", verifiedBy: "-" });
    await expect(row.getByRole("link", { name: "Open the request" })).toHaveAttribute("href", `/approvals/${story.approvalId}`);
    await expect(row.getByRole("button", { name: /^Revoke registration/ })).toHaveCount(0);
    hr.addresses.check([password(), s.registrationNo], "at HR");
    await hr.context.close();

    // IT sees the registration's status on the staff page (and cannot add or revoke one), then creates the login.
    const it = await computer(browser);
    await logIn(it.page, IT);
    await openStaff(it.page);
    await expectRow(await registrationRow(it.page), { status: "Waiting for verification", verifiedBy: "-" });
    await expect(it.page.getByRole("button", { name: "Add registration" })).toHaveCount(0);
    await it.page.getByRole("button", { name: "Create login" }).click();
    const create = it.page.getByRole("dialog", { name: "Create a login" });
    await expect(create.getByLabel("Username")).toHaveValue(s.username);
    await create.getByRole("button", { name: "Create login" }).click();
    const shown = it.page.getByRole("dialog", { name: "One-time password" });
    const value = shown.locator('[aria-label="One-time password"]');
    await expect(value).toHaveText(/^[A-Za-z0-9_-]{20}$/);
    story.oneTimePassword = (await value.textContent()).trim();
    await shown.getByRole("button", { name: "Done" }).click();
    await expect(shown).toHaveCount(0);
    await expect(it.page).toHaveURL(urlPath("/admin/logins/{id}"));
    story.loginId = idOf(it.page);
    await expect(it.page.getByRole("heading", { name: s.username, exact: true })).toBeVisible();
    await expect(fieldValue(it.page, "Professional registration")).toHaveText("None current");

    // The doctor role, suggested for a medical officer, is marked as needing a verified registration; Grant stays disabled.
    await it.page.getByRole("button", { name: "Grant role" }).click();
    const grant = it.page.getByRole("dialog", { name: `Grant a role to ${s.username}` });
    const role = grant.locator('select[name="roleId"]');
    const marked = `${s.roleName} (needs a verified ${s.profession} registration)`;
    await expect(role.locator(`optgroup[label="Suggested for ${s.designation}"] option`)).toHaveText([marked, "Emergency doctor (needs a verified Medical (doctor) registration)"]); // the emergency slice added a second doctor role
    await role.selectOption({ label: marked });
    const needs = grant.getByRole("note").filter({ hasText: NEEDS_REGISTRATION });
    await expect(needs).toContainText(`${s.username} cannot be given ${s.roleName} yet. HR enters the registration on the staff record and a second person verifies it.`);
    await expect(grant.getByText(/^Verified /)).toHaveCount(0);
    await expect(grant.getByRole("button", { name: "Grant role", exact: true })).toBeDisabled();
    await grant.getByRole("button", { name: "Cancel" }).click();
    await expect(grant).toHaveCount(0);

    // Sent by hand from IT's browser, the API refuses it: no current registration.
    const roles = await it.page.evaluate(() => fetch("/api/v1/admin/roles").then((r) => r.json()));
    const doctor = roles.data.find((r) => r.code === "doctor");
    expect(doctor.requiredProfession).toBe("MEDICAL");
    const refused = await sendFromPage(it.page, "POST", `/admin/users/${story.loginId}/grants`, { roleId: doctor.id, unitId: null, expiresAt: null });
    expect(refused, "grant the doctor role without a registration").toEqual({ status: 409, code: "registration_required" });
    await it.page.reload();
    await expect(it.page.getByRole("heading", { name: s.username, exact: true })).toBeVisible();
    await expect(it.page.getByText("No roles: this login can do nothing yet.")).toBeVisible();
    it.addresses.check([story.oneTimePassword, s.registrationNo, ...itSecrets()], "at IT");
    await it.context.close();
  });

  test("the HR executive cannot approve their own entry; the HR manager verifies it, and the staff page shows it verified", async ({ browser }) => {
    // The HR executive finds the request among their own: they may only withdraw it.
    const exec = await computer(browser);
    await logIn(exec.page, HR_EXEC);
    await navigate(exec.page, "My requests");
    await expect(exec.page).toHaveURL(urlPath("/approvals/mine"));
    const mine = exec.page.getByRole("row").filter({ has: exec.page.locator(`a[href="/approvals/${story.approvalId}"]`) });
    await expect(mine).toContainText(SUMMARY);
    await mine.getByRole("link", { name: "Professional registration" }).click();
    await expect(exec.page).toHaveURL(urlPath(`/approvals/${story.approvalId}`));
    await expect(exec.page.getByRole("heading", { name: "Professional registration" })).toBeVisible();
    await expect(exec.page.getByText(`Requested by ${HR_EXEC.displayName} (you)`, { exact: false })).toBeVisible();
    await expect(exec.page.getByRole("button", { name: "Withdraw request" })).toBeVisible();
    await expect(exec.page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(exec.page.getByRole("button", { name: "Reject", exact: true })).toHaveCount(0);

    // The HR manager, at another computer: the inbox, the review, then Approve.
    const manager = await computer(browser);
    await logIn(manager.page, HR_MANAGER);
    await expect(mainNav(manager.page).getByRole("link", { name: /^Inbox, [1-9]\d* waiting$/ })).toBeVisible();
    await navigate(manager.page, "Inbox");
    await expect(manager.page).toHaveURL(urlPath("/approvals"));
    await expect(manager.page.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
    const waiting = manager.page.getByRole("row").filter({ has: manager.page.locator(`a[href="/approvals/${story.approvalId}"]`) });
    await expect(waiting).toContainText(SUMMARY);
    await expect(waiting).toContainText(HR_EXEC.displayName);
    await waiting.getByRole("link", { name: "Professional registration" }).click();
    await expect(manager.page).toHaveURL(urlPath(`/approvals/${story.approvalId}`));
    await expect(manager.page.getByRole("heading", { name: "Professional registration" })).toBeVisible();
    await expect(manager.page.getByText(`${HR_EXEC.displayName} entered a ${s.profession} registration for ${s.fullName}. It counts only once someone else verifies it.`)).toBeVisible();
    await expect(manager.page.getByText("Before approving, check the number and dates against the council's register or the original certificate.")).toBeVisible();
    await expect(manager.page.getByText(s.registrationNo, { exact: true })).toBeVisible();
    await expect(manager.page.getByText(s.council, { exact: true })).toBeVisible();
    await expect(manager.page.getByText(s.employeeNo, { exact: true })).toBeVisible();
    await expect(manager.page.getByText("The same number is recorded for other staff")).toHaveCount(0);
    await manager.page.getByRole("button", { name: "Approve", exact: true }).click();
    await manager.page.getByRole("button", { name: "Confirm approval" }).click();
    await confirmIfAsked(manager.page, HR_MANAGER, manager.page.getByRole("status").filter({ hasText: /^Approved\.$/ }));
    await expect(manager.page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

    // The staff page (from the review's link to the staff member): verified, by the HR manager.
    await manager.page.getByRole("main").getByRole("link", { name: s.fullName }).click();
    await expect(manager.page).toHaveURL(urlPath(`/admin/staff/${story.staffId}`));
    const row = await registrationRow(manager.page);
    await expectRow(row, { status: "Verified", verifiedBy: HR_MANAGER.displayName });
    await expect(row.getByRole("link", { name: "Open the request" })).toHaveCount(0);

    // The executive's request is decided: nothing left to withdraw.
    await exec.page.reload();
    await expect(exec.page.getByText(`Decided by ${HR_MANAGER.displayName}`, { exact: false })).toBeVisible();
    await expect(exec.page.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);
    exec.addresses.check([password(), s.registrationNo], "at the HR executive's computer");
    manager.addresses.check([password(), s.registrationNo], "at the HR manager's computer");
    await exec.context.close();
    await manager.context.close();
  });

  test("IT grants the doctor role once the registration is verified; the new doctor sets a password and sees the doctor's menu", async ({ browser }) => {
    const it = await computer(browser);
    await logIn(it.page, IT);
    await openLogin(it.page);
    await expect(fieldValue(it.page, "Professional registration")).toHaveText(`${s.profession}, valid until ${dayWords(VALID_UNTIL)}`);

    await it.page.getByRole("button", { name: "Grant role" }).click();
    const grant = it.page.getByRole("dialog", { name: `Grant a role to ${s.username}` });
    const role = grant.locator('select[name="roleId"]');
    await expect(role.locator(`optgroup[label="Suggested for ${s.designation}"] option`)).toHaveText([s.roleName, "Emergency doctor"]); // no longer marked
    await role.selectOption({ label: s.roleName });
    await expect(grant.getByRole("note").filter({ hasText: VERIFIED_UNTIL })).toHaveText(VERIFIED_UNTIL);
    await expect(grant.getByText(NEEDS_REGISTRATION)).toHaveCount(0);
    await expect(grant.getByLabel("The whole hospital")).toBeChecked();
    await grant.getByRole("button", { name: "Grant role", exact: true }).click();
    await confirmIfAsked(it.page, IT, it.page.getByRole("status").filter({ hasText: `${s.roleName} granted.` }));
    await expect(grant).toHaveCount(0);
    const granted = it.page.getByRole("table", { name: "Roles" }).getByRole("row").filter({ hasText: s.roleName });
    await expect(granted).toContainText("Whole hospital");
    await expect(granted).not.toContainText("Not in effect");
    it.addresses.check([story.oneTimePassword, s.registrationNo, ...itSecrets()], "at IT");
    await it.context.close();

    // The new doctor, at the OPD: the one-time password, then their own (the run's password).
    const doctor = await computer(browser);
    await doctor.page.goto("/login");
    await submitLogin(doctor.page, DOCTOR, { with: story.oneTimePassword });
    await expect(doctor.page).toHaveURL(urlPath("/change-password"));
    await doctor.page.getByLabel("Current password").fill(story.oneTimePassword);
    await doctor.page.getByLabel("New password", { exact: true }).fill(password());
    await doctor.page.getByLabel("Repeat new password").fill(password());
    await doctor.page.getByRole("button", { name: "Change password" }).click();
    await expect(doctor.page).toHaveURL(urlPath("/"));
    await expect(doctor.page.getByRole("heading", { name: `Welcome, ${s.fullName}` })).toBeVisible();
    await expect(mainNav(doctor.page).getByRole("link")).toHaveText(s.nav);
    const menu = await openUserMenu(doctor.page, DOCTOR);
    await expect(menu.getByRole("list", { name: "Your roles" }).getByRole("listitem")).toHaveText([s.roleName]);
    await doctor.page.keyboard.press("Escape");
    await navigate(doctor.page, "Find a patient");
    await expect(doctor.page).toHaveURL(urlPath("/patients"));
    await expect(doctor.page.getByRole("heading", { name: "Find a patient" })).toBeVisible();
    doctor.addresses.check([story.oneTimePassword, password()], "at the doctor's computer");
    await doctor.context.close();
  });

  test("HR revokes the registration: the doctor's next page load has lost the doctor's menu, and IT sees the grant not in effect", async ({ browser }) => {
    // The doctor at work on the Find a patient screen.
    const doctor = await computer(browser);
    await logIn(doctor.page, DOCTOR);
    await expect(mainNav(doctor.page).getByRole("link")).toHaveText(s.nav);
    await navigate(doctor.page, "Find a patient");
    await expect(doctor.page.getByRole("heading", { name: "Find a patient" })).toBeVisible();

    // HR revokes it: suspended by the council.
    const hr = await computer(browser);
    await logIn(hr.page, HR_EXEC);
    await openStaff(hr.page);
    const row = await registrationRow(hr.page);
    await expectRow(row, { status: "Verified", verifiedBy: HR_MANAGER.displayName });
    await row.getByRole("button", { name: `Revoke registration ${s.registrationNo}`, exact: true }).click();
    const revoke = hr.page.getByRole("dialog", { name: "Revoke this registration?" });
    // Which registration and whose; the dialog's wording (whether the role still works) is not asserted.
    await expect(revoke).toContainText(s.registrationNo);
    await expect(revoke).toContainText(s.fullName);
    const why = revoke.getByLabel("Why?");
    await expect(why.locator("option")).toHaveText(["Choose the reason", "Entered in error", "Suspended by the council", "Removed from the register", "Other reason"]);
    await why.selectOption({ label: "Suspended by the council" });
    const note = "Suspension letter received from the council";
    await revoke.getByLabel("Note (optional)").fill(note);
    await revoke.getByRole("button", { name: "Revoke registration", exact: true }).click();
    // Done when the row says Revoked (the notice's wording is not asserted).
    const revokedBadge = hr.page.getByRole("table", { name: "Professional registrations" }).getByText("Revoked", { exact: true });
    await confirmIfAsked(hr.page, HR_EXEC, revokedBadge);
    await expect(revoke).toHaveCount(0);
    const revoked = await registrationRow(hr.page);
    await expectRow(revoked, { status: "Revoked", verifiedBy: HR_MANAGER.displayName });
    await expect(revoked.getByRole("cell").nth(5)).toContainText(`Suspended by the council: ${note}. By ${HR_EXEC.displayName}`);
    await expect(hr.page.getByRole("button", { name: /^Revoke registration/ })).toHaveCount(0);
    hr.addresses.check([password(), s.registrationNo], "at HR");
    await hr.context.close();

    // The doctor's next page load: the doctor's menu and screen are gone.
    await doctor.page.reload();
    await expect(doctor.page).toHaveURL(urlPath("/patients"));
    await expect(doctor.page.getByText(NO_ACCESS)).toBeVisible();
    await expect(mainNav(doctor.page).getByRole("link")).toHaveText(["Home"]);
    await navigate(doctor.page, "Home");
    await expect(doctor.page.getByRole("heading", { name: `Welcome, ${s.fullName}` })).toBeVisible();
    await expect(doctor.page.getByText("Your login has no screens to work in yet.", { exact: false })).toBeVisible();
    doctor.addresses.check([password()], "at the doctor's computer");
    await doctor.context.close();

    // IT: the grant is still there, marked not in effect; no current registration.
    const it = await computer(browser);
    await logIn(it.page, IT);
    await openLogin(it.page);
    const grant = it.page.getByRole("table", { name: "Roles" }).getByRole("row").filter({ hasText: s.roleName });
    await expect(grant).toContainText(NOT_IN_EFFECT);
    await expect(fieldValue(it.page, "Professional registration")).toHaveText("None current");
    it.addresses.check([s.registrationNo, ...itSecrets()], "at IT");
    await it.context.close();
  });
});
