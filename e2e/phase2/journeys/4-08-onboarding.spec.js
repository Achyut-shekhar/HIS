// Scenario 4.8: staff onboarding. HR enters the record and a registration, a second HR person verifies it, IT creates the
// login and grants the role (a clinical role only once the registration is verified); a privileged role waits for a
// second IT administrator. Also the live example (Dr Sameer Kandari) and the refusals the scenario names.
import { expect, navigate, test } from "../support/journey.js";
import { approveOpen, confirmIfAsked, hospitalDayOffset, idOf, openInboxRequest } from "../support/p5.js";

const NEW = { employeeNo: "EMP-0101", fullName: "Ankita Rawat", username: "ankita.rawat", council: "Uttarakhand Medical Council", regNo: "UK 2020 5521" };

async function openLogin(page, username) {
  await navigate(page, "Logins");
  await page.getByLabel("Search logins").fill(username);
  await page.getByRole("table", { name: "Logins" }).getByRole("link", { name: username, exact: true }).click();
  await expect(page.getByRole("heading", { name: username, exact: true })).toBeVisible();
}

test.describe.serial("4.8 staff onboarding", () => {
  test("steps 1-2: the HR executive enters the staff record and the registration; it waits and does not count", async ({ people }) => {
    const hr = await people.as("pooja.bhatt");
    await navigate(hr, "Staff");
    await hr.getByRole("main").getByRole("link", { name: "New staff" }).click();
    const form = hr.getByRole("form", { name: "New staff" });
    await form.getByLabel("Employee number").fill(NEW.employeeNo);
    await form.getByLabel("Full name").fill(NEW.fullName);
    await form.getByLabel("Designation").selectOption({ label: "Medical Officer" });
    await form.getByLabel("Department").selectOption({ label: "Medicine" });
    await form.getByRole("button", { name: "Save staff member" }).click();
    await expect(hr.getByRole("heading", { name: NEW.fullName })).toBeVisible();
    idOf(hr);

    await hr.getByRole("button", { name: "Add registration" }).click();
    const add = hr.getByRole("dialog", { name: "Add a professional registration" });
    await add.locator('select[name="profession"]').selectOption({ label: "Medical (doctor)" });
    await add.getByLabel("Issuing council").fill(NEW.council);
    await add.getByLabel("Registration number").fill(NEW.regNo);
    await add.getByLabel("Last valid day (optional)").fill(hospitalDayOffset(365 * 5));
    await add.getByRole("button", { name: "Send for verification" }).click();
    await expect(add).toHaveCount(0);
    await expect(hr.getByRole("status").filter({ hasText: "Sent for verification" })).toBeVisible();
    const row = hr.getByRole("table", { name: "Professional registrations" }).getByRole("row").filter({ hasText: "UK20205521" });
    await expect(row).toContainText("Waiting for verification");
    // The executive cannot verify her own entry: her request has Withdraw only.
    await navigate(hr, "My requests");
    await hr.getByRole("row").filter({ hasText: "registration for EMP-0101" }).getByRole("link", { name: "Professional registration" }).click();
    await expect(hr.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(hr.getByRole("button", { name: "Withdraw request" })).toBeVisible();
  });

  test("steps 4-5 before step 3: IT creates the login; the doctor role cannot be granted yet (needs a verified registration)", async ({ people }) => {
    const it = await people.as("vikas.chauhan");
    await navigate(it, "Staff");
    await it.getByLabel("Search staff").fill(NEW.employeeNo);
    const found = it.getByRole("table", { name: "Staff" }).getByRole("row").filter({ hasText: NEW.fullName });
    await expect(found).toHaveCount(1);
    await found.getByRole("link").first().click();
    await it.getByRole("button", { name: "Create login" }).click();
    const create = it.getByRole("dialog", { name: "Create a login" });
    await expect(create.getByLabel("Username")).toHaveValue(NEW.username);
    await create.getByRole("button", { name: "Create login" }).click();
    const shown = it.getByRole("dialog", { name: "One-time password" });
    await expect(shown).toContainText("Give this to the person in private. It is not shown again.");
    await expect(shown.locator('[aria-label="One-time password"]')).toHaveText(/^[A-Za-z0-9_-]{20}$/);
    await shown.getByRole("button", { name: "Done" }).click();
    await expect(it.getByText("Must set their own at the next login")).toBeVisible();

    await it.getByRole("button", { name: "Grant role" }).click();
    const grant = it.getByRole("dialog", { name: `Grant a role to ${NEW.username}` });
    await grant.locator('select[name="roleId"]').selectOption({ label: "Doctor (OPD) (needs a verified Medical (doctor) registration)" });
    await expect(grant.getByRole("note").filter({ hasText: "Needs a verified Medical (doctor) registration" })).toBeVisible();
    await expect(grant.getByRole("button", { name: "Grant role", exact: true })).toBeDisabled();
    await grant.getByRole("button", { name: "Cancel" }).click();
  });

  test("step 3: the HR manager verifies it; then IT grants the doctor role", async ({ people }) => {
    const manager = await people.as("meenakshi.dobhal");
    await openInboxRequest(manager, "EMP-0101", "Professional registration");
    await expect(manager.getByText("Before approving, check the number and dates against the council's register or the original certificate.")).toBeVisible();
    await approveOpen(manager, "meenakshi.dobhal");
    await manager.getByRole("main").getByRole("link", { name: NEW.fullName }).click();
    await expect(manager.getByRole("table", { name: "Professional registrations" }).getByRole("row").filter({ hasText: "UK20205521" })).toContainText("Verified");

    const it = await people.as("vikas.chauhan");
    await openLogin(it, NEW.username);
    await it.getByRole("button", { name: "Grant role" }).click();
    const grant = it.getByRole("dialog", { name: `Grant a role to ${NEW.username}` });
    await grant.locator('select[name="roleId"]').selectOption({ label: "Doctor (OPD)" });
    await expect(grant.getByText(/^Verified Medical \(doctor\) registration, valid until/)).toBeVisible();
    await grant.getByRole("button", { name: "Grant role", exact: true }).click();
    await confirmIfAsked(it, "vikas.chauhan", it.getByRole("status").filter({ hasText: "Doctor (OPD) granted." }));
    await expect(it.getByRole("table", { name: "Roles" })).toContainText("Whole hospital");
  });

  test("the live example: Dr Sameer Kandari's registration waits; the HR manager verifies it and the doctor role can then be given", async ({ people }) => {
    const it = await people.as("vikas.chauhan");
    await openLogin(it, "sameer.kandari");
    await it.getByRole("button", { name: "Grant role" }).click();
    const grant = it.getByRole("dialog", { name: /^Grant a role to sameer.kandari/ });
    await grant.locator('select[name="roleId"]').selectOption({ label: "Doctor (OPD) (needs a verified Medical (doctor) registration)" });
    await expect(grant.getByRole("button", { name: "Grant role", exact: true })).toBeDisabled();
    await grant.getByRole("button", { name: "Cancel" }).click();

    const manager = await people.as("meenakshi.dobhal");
    await openInboxRequest(manager, "registration for EMP-", "Professional registration");
    await approveOpen(manager, "meenakshi.dobhal");

    await it.reload();
    await it.getByRole("button", { name: "Grant role" }).click();
    const again = it.getByRole("dialog", { name: /^Grant a role to sameer.kandari/ });
    await again.locator('select[name="roleId"]').selectOption({ label: "Doctor (OPD)" });
    await expect(again.getByRole("button", { name: "Grant role", exact: true })).toBeEnabled();
    await again.getByRole("button", { name: "Cancel" }).click();
  });

  test("step 6: a privileged role needs a second IT administrator; the person who asked cannot approve it, the other can", async ({ people }) => {
    const asker = await people.as("vikas.chauhan");
    await navigate(asker, "My requests");
    const mine = asker.getByRole("row").filter({ hasText: "Dhoundiyal" }).first();
    await expect(mine).toBeVisible();
    await mine.getByRole("link").first().click();
    await expect(asker.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

    const other = await people.as("itadmin");
    await openInboxRequest(other, "Dhoundiyal", /Privileged access/);
    await expect(other.getByText("IT administrator").first()).toBeVisible();
    await approveOpen(other, "itadmin");
    await expect(other.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  });

  test("step 7: IT resets the password of one of the four HR cases; the one-time password shows once", async ({ people }) => {
    const it = await people.as("vikas.chauhan");
    await openLogin(it, "anita.bhandari");
    await it.getByRole("button", { name: "Reset password" }).click();
    const dialog = it.getByRole("dialog").last();
    await dialog.getByRole("button", { name: /Reset password/ }).click();
    const shown = it.getByRole("dialog", { name: "One-time password" });
    await confirmIfAsked(it, "vikas.chauhan", shown);
    await expect(shown.locator('[aria-label="One-time password"]')).toHaveText(/^[A-Za-z0-9_-]{20}$/);
    await shown.getByRole("button", { name: "Done" }).click();
  });
});
