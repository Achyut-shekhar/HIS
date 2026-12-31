// Privileged access maker-checker (spec section 10):
// - IT admin 1 (it_officer) requests a privileged role grant (Billing head)
//   for a newly created login: sees "Sent for approval", Waiting for approval,
//   and cannot approve their own request.
// - IT admin 2 (vikas.chauhan) opens Inbox, reviews and approves it.
// - IT admin 1 then requests a password reset on that privileged login: sees
//   "Sent for approval" (no one-time password shown to requester).
// - IT admin 2 approves the reset and receives the one-time password once;
//   the target logs in with it and is sent to /change-password.
import { expect, test } from "@playwright/test";
import { STAFF, USERS } from "../support/data.js";
import { authenticatorOf, logIn, navigate, password, recordAddresses, submitLogin, urlPath } from "../support/journey.js";

const IT1 = USERS.itOfficer;
const IT2 = USERS.demoItAdmin;

async function computer(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page, addresses: recordAddresses(context) };
}

const secretsOf = (who, extra = []) => [password(), ...authenticatorOf(who).issued, ...extra];

test("privileged role grant and password reset require approval by a second IT admin", async ({ browser }) => {
  const s = STAFF.privilegedHire;

  // HR creates the staff record.
  const hr = await computer(browser);
  await logIn(hr.page, USERS.hr);
  await hr.page.getByRole("main").getByRole("link", { name: "New staff" }).click();
  const form = hr.page.getByRole("form", { name: "New staff" });
  await form.getByLabel("Employee number").fill(s.employeeNo);
  await form.getByLabel("Full name").fill(s.fullName);
  await form.getByLabel("Designation").selectOption({ label: s.designation });
  await form.getByLabel("Department").selectOption({ label: s.department });
  await form.getByRole("button", { name: "Save staff member" }).click();
  await expect(hr.page).toHaveURL(urlPath("/admin/staff/{id}"));
  hr.addresses.check([password()], "at HR");
  await hr.context.close();

  // IT 1 creates the login, then requests the Billing head role (privileged).
  const it1 = await computer(browser);
  await logIn(it1.page, IT1);
  await navigate(it1.page, "Staff");
  await expect(it1.page).toHaveURL(urlPath("/admin/staff"));
  await it1.page.getByLabel("Search staff").fill(s.employeeNo);
  const staffRow = it1.page.getByRole("table", { name: "Staff" }).getByRole("row").filter({ hasText: s.fullName });
  await expect(staffRow).toHaveCount(1);
  await staffRow.getByRole("link").first().click();
  await expect(it1.page).toHaveURL(urlPath("/admin/staff/{id}"));
  await expect(it1.page.getByRole("heading", { name: s.fullName })).toBeVisible();
  await it1.page.getByRole("button", { name: "Create login" }).click();
  const create = it1.page.getByRole("dialog", { name: "Create a login" });
  await expect(create.getByLabel("Username")).toHaveValue(s.username);
  await create.getByRole("button", { name: "Create login" }).click();
  const otp1Dialog = it1.page.getByRole("dialog", { name: "One-time password" });
  const initialOtp = (await otp1Dialog.locator('[aria-label="One-time password"]').textContent()).trim();
  await otp1Dialog.getByRole("button", { name: "Done" }).click();
  await expect(it1.page).toHaveURL(urlPath("/admin/logins/{id}"));
  const loginUrl = it1.page.url();

  // Grant Billing head -> Sent for approval (202).
  await it1.page.getByRole("button", { name: "Grant role" }).click();
  const grant = it1.page.getByRole("dialog", { name: `Grant a role to ${s.username}` });
  await grant.locator('select[name="roleId"]').selectOption({ label: s.roleOption });
  await expect(grant.getByText("Needs approval by another IT admin", { exact: true })).toBeVisible();
  await grant.getByRole("button", { name: "Send for approval" }).click();
  await expect(grant).toHaveCount(0);

  const sentGrant = it1.page.getByRole("status").filter({ hasText: "Sent for approval" });
  await expect(sentGrant).toBeVisible();
  await expect(it1.page.getByRole("table", { name: "Waiting for approval" })).toContainText("Give a role");
  await sentGrant.getByRole("link", { name: "Open the request" }).click();
  await expect(it1.page).toHaveURL(urlPath("/approvals/{id}"));
  await expect(it1.page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(it1.page.getByRole("button", { name: "Withdraw request" })).toBeVisible();

  // IT 2 opens Inbox, reviews, and approves the grant.
  const it2 = await computer(browser);
  await logIn(it2.page, IT2);
  await navigate(it2.page, "Inbox");
  await expect(it2.page).toHaveURL(urlPath("/approvals"));
  await it2.page
    .getByRole("row")
    .filter({ hasText: `Give ${s.roleName} to ${s.username}` })
    .getByRole("link", { name: "Privileged access" })
    .click();
  await expect(it2.page).toHaveURL(urlPath("/approvals/{id}"));
  await expect(it2.page.getByText(`${IT1.displayName} asks to give ${s.roleName} to ${s.fullName} (${s.username}).`)).toBeVisible();
  await it2.page.getByRole("button", { name: "Approve" }).click();
  await it2.page.getByRole("button", { name: "Confirm approval" }).click();
  await expect(it2.page.getByRole("status").filter({ hasText: "Approved." })).toBeVisible();

  // IT 1 sees the role granted and the login marked privileged; requests password reset -> Sent for approval.
  await it1.page.goto(loginUrl);
  await expect(it1.page.getByRole("table", { name: "Roles" })).toContainText(s.roleName);
  await expect(it1.page.getByText(/Privileged login: resetting its password/)).toBeVisible();
  await it1.page.getByRole("button", { name: "Reset password" }).click();
  const resetConfirm = it1.page.getByRole("dialog", { name: "Reset the password?" });
  await expect(resetConfirm).toContainText("holds a privileged role, so this reset needs approval by another IT administrator");
  await resetConfirm.getByRole("button", { name: "Send for approval" }).click();
  await expect(it1.page.getByRole("dialog", { name: "One-time password" })).toHaveCount(0);
  await expect(it1.page.getByRole("status").filter({ hasText: "Sent for approval" })).toBeVisible();

  // IT 2 approves the password reset and gets the one-time password once.
  await navigate(it2.page, "Inbox");
  await it2.page.reload();
  await it2.page
    .getByRole("row")
    .filter({ hasText: `Reset password of ${s.username}` })
    .getByRole("link", { name: "Privileged access" })
    .click();
  await expect(it2.page.getByText(`${IT1.displayName} asks to reset the password of ${s.fullName} (${s.username}).`)).toBeVisible();
  await it2.page.getByRole("button", { name: "Approve" }).click();
  await it2.page.getByRole("button", { name: "Confirm approval" }).click();
  const otp2Dialog = it2.page.getByRole("dialog", { name: "One-time password" });
  const resetOtp = (await otp2Dialog.locator('[aria-label="One-time password"]').textContent()).trim();
  expect(resetOtp).toMatch(/^[A-Za-z0-9_-]{20}$/);
  expect(resetOtp).not.toBe(initialOtp);
  await otp2Dialog.getByRole("button", { name: "Done" }).click();
  await expect(otp2Dialog).toHaveCount(0);
  await expect(it2.page.getByText(resetOtp)).toHaveCount(0);
  await it2.page.reload();
  await expect(it2.page.getByText(resetOtp)).toHaveCount(0);

  // Target logs in with the new one-time password and must change it.
  const person = await computer(browser);
  await person.page.goto("/login");
  await submitLogin(person.page, { username: s.username }, { with: resetOtp });
  await expect(person.page).toHaveURL(urlPath("/change-password"));

  it1.addresses.check(secretsOf(IT1, [initialOtp, resetOtp]), "at IT 1");
  it2.addresses.check(secretsOf(IT2, [initialOtp, resetOtp]), "at IT 2");
  person.addresses.check([resetOtp], "at the target's computer");
  await it1.context.close();
  await it2.context.close();
  await person.context.close();
});
