// IT administrator (itadmin): it_admin needs two-step login (D7), and the
// seeded itadmin has not set it up. Its first login after the password lands
// on the set-up screen (the enrol gate); then its home, navbar and user menu;
// later logins ask for the code on /login/verify. Also: a wrong code, a
// recovery code used once and refused the second time, the Security page,
// and its own login page with every action hidden.
//
// Serial, and the only file that logs in as itadmin: its secret and recovery
// codes exist only in this file's memory, read from the screens. If the
// set-up fails, the rest is skipped. Every test also checks that no password,
// secret, code or recovery code ever reached an address.
import { expect, test } from "@playwright/test";
import { PATIENTS, USERS } from "../support/data.js";
import {
  holdAuthenticator,
  logIn,
  logOut,
  mainNav,
  navigate,
  NO_ACCESS,
  openUserMenu,
  password,
  recordAddresses,
  submitLogin,
  submitSecondStep,
  urlPath,
} from "../support/journey.js";
import { Authenticator } from "../support/totp.js";

const ME = USERS.itAdmin;
const WRONG_CODE = "That code did not work. Enter the newest code from the app (or another recovery code).";
const OWN_LOGIN = "This is your own login. Nobody changes their own access: another IT administrator makes any change to it.";

/** Filled by the set-up test from the screens. */
const held = { secret: null, app: null, recoveryCodes: [] };
const secrets = () => [held.secret, ...held.recoveryCodes, ...(held.app?.issued ?? []), password()];

/** The home page's task tiles, by name, in order. */
async function expectTasks(page, names) {
  const tiles = page.getByRole("list", { name: "Your tasks" }).getByRole("link");
  await expect(tiles).toHaveCount(names.length);
  for (const [i, name] of names.entries()) await expect(tiles.nth(i)).toHaveAccessibleName(name);
}

/** Logged in: the header names the person (the next login returns to where the last session ended, so not always Home). */
const expectLoggedIn = (page) => expect(page.getByRole("banner").getByRole("button", { name: ME.displayName })).toBeVisible();

/** Opens Security from the user menu and checks two-step login is on with `left` recovery codes. */
async function expectSecurity(page, left) {
  const menu = await openUserMenu(page, ME);
  await menu.getByRole("menuitem", { name: "Security" }).click();
  await expect(page).toHaveURL(urlPath("/account/security"));
  await expect(page.getByRole("heading", { name: "Security", exact: true })).toBeVisible();
  await expect(page.getByText("On", { exact: true })).toBeVisible();
  await expect(page.getByText(`Recovery codes left: ${left}.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "New recovery codes" })).toBeVisible();
}

test.describe.serial("IT administrator (itadmin): two-step login", () => {
  test("first login: kept on the two-step set-up until it is done; then the IT home, navbar and user menu", async ({ page }) => {
    const addresses = recordAddresses(page.context());
    await page.goto("/login");
    await submitLogin(page, ME);

    // The enrol gate: nothing else opens, and the menu offers only logging out.
    await expect(page).toHaveURL(urlPath("/account/two-step"));
    await expect(page.getByRole("heading", { name: "Set up two-step login" })).toBeVisible();
    await expect(page.getByText("Your work needs two-step login")).toBeVisible();
    await expect(mainNav(page)).toHaveCount(0);
    await page.goto("/admin/logins");
    await expect(page).toHaveURL(urlPath("/account/two-step"));
    const gateMenu = await openUserMenu(page, ME);
    await expect(gateMenu.getByRole("menuitem", { name: "Log out", exact: true })).toBeVisible();
    await expect(gateMenu.getByRole("menuitem", { name: "Security" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // Step 2: the secret, as a person would type it into the app.
    await page.getByRole("button", { name: "Show the QR code" }).click();
    const key = page.locator('[aria-label="Setup key"]');
    await expect(key).toHaveText(/^[A-Z2-7]{4}( [A-Z2-7]{4}){7}$/); // 20 bytes: 32 base32 characters in groups of four
    held.secret = (await key.textContent()).replace(/\s+/g, "");
    held.app = new Authenticator(held.secret);

    // Step 3: the code from the app turns it on; the recovery codes are shown once.
    const turnOn = page.getByRole("form", { name: "Turn on two-step login" });
    await turnOn.getByLabel("6-digit code").fill(await held.app.nextCode());
    await turnOn.getByRole("button", { name: "Turn on two-step login" }).click();
    const dialog = page.getByRole("dialog", { name: "Save your recovery codes" });
    const codes = dialog.getByRole("list", { name: "Recovery codes" }).getByRole("listitem");
    await expect(codes).toHaveCount(10);
    held.recoveryCodes = (await codes.allTextContents()).map((c) => c.trim());
    for (const c of held.recoveryCodes) expect(c).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(new Set(held.recoveryCodes).size).toBe(10);
    const done = dialog.getByRole("button", { name: "Done" });
    await expect(done).toBeDisabled();
    await dialog.getByLabel("I have saved these codes").check();
    await done.click();
    holdAuthenticator(ME, held.app);

    // Home: the IT tiles (no "More screens are coming" note any more), the navbar and the user menu.
    await expect(page).toHaveURL(urlPath("/"));
    await expect(page.getByRole("heading", { name: `Welcome, ${ME.displayName}` })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expectTasks(page, ["Approvals waiting", "My requests", "Logins", "Staff", "Departments", "Background jobs", "Security"]);
    await expect(page.getByText("More screens are coming")).toHaveCount(0);
    await expect(mainNav(page).getByRole("link")).toHaveText(["Home", /^Inbox\s*\d*$/, "My requests", "Exits", "Clearance", "Staff", "Logins", "Departments", "Background jobs"]);
    await expect(page.getByRole("banner").getByRole("textbox")).toHaveCount(0); // no patient search in the header
    const menu = await openUserMenu(page, ME);
    await expect(menu.getByRole("list", { name: "Your roles" }).getByRole("listitem")).toHaveText(["IT administrator"]);
    await expect(menu.getByRole("menuitem", { name: "Security" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Still no patient or billing screens.
    for (const path of ["/patients", "/billing"]) {
      await page.goto(path);
      await expect(page).toHaveURL(urlPath(path));
      await expect(page.getByText(NO_ACCESS)).toBeVisible();
      await expect(page.getByRole("heading", { name: /Find a patient|Catalogue and prices/ })).toHaveCount(0);
      await expect(page.getByRole("textbox")).toHaveCount(0);
    }
    await expect(page.getByText(PATIENTS.forSession.fullName)).toHaveCount(0);
    addresses.check(secrets(), "during the set-up");
  });

  test("later logins ask for the code: a wrong code is refused on the same page; then its own login page hides every action", async ({ page }) => {
    const addresses = recordAddresses(page.context());
    await page.goto("/login");
    await submitLogin(page, ME);
    await submitSecondStep(page, held.app.wrongCode());
    await expect(page.getByRole("alert")).toHaveText(WRONG_CODE);
    await expect(page).toHaveURL(urlPath("/login/verify")); // not sent back to the password
    await expect(page.getByLabel("6-digit code")).toHaveValue("");
    await expect(page.getByRole("button", { name: "Log in again" })).toHaveCount(0);
    await submitSecondStep(page, await held.app.nextCode()); // the same challenge still takes the right code
    await expect(page.getByRole("heading", { name: `Welcome, ${ME.displayName}` })).toBeVisible();
    await expect(page).toHaveURL(urlPath("/"));

    // Its own login: told why, and no action at all (D2; the API refuses them too).
    await navigate(page, "Logins");
    await expect(page).toHaveURL(urlPath("/admin/logins"));
    await page.getByRole("table", { name: "Logins" }).getByRole("link", { name: ME.username, exact: true }).click();
    await expect(page).toHaveURL(urlPath("/admin/logins/{id}"));
    await expect(page.getByRole("heading", { name: ME.username, exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: OWN_LOGIN })).toBeVisible();
    await expect(page.getByRole("table", { name: "Roles" })).toContainText("IT administrator");
    await expect(page.getByRole("group", { name: "Login actions" })).toHaveCount(0);
    for (const name of ["Reset password", "Disable", "Enable", "Unlock", "End all sessions", "Reset two-step login", "Grant role", "End"]) {
      await expect(page.getByRole("button", { name, exact: true }), name).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);

    // Someone else's login: the same page offers them (so the check above is not empty by accident).
    await navigate(page, "Logins");
    await page.getByRole("table", { name: "Logins" }).getByRole("link", { name: USERS.clerk.username, exact: true }).click();
    await expect(page.getByRole("heading", { name: USERS.clerk.username, exact: true })).toBeVisible();
    const actions = page.getByRole("group", { name: "Login actions" });
    await expect(actions.getByRole("button", { name: "Reset password" })).toBeVisible();
    await expect(actions.getByRole("button", { name: "Disable", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Grant role" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: OWN_LOGIN })).toHaveCount(0);

    // Departments: list active ones and add a new department directly.
    await navigate(page, "Departments");
    await expect(page).toHaveURL(urlPath("/admin/departments"));
    await expect(page.getByRole("heading", { name: "Departments", exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "Departments" })).toContainText("Medicine");
    await page.getByRole("button", { name: "Add department" }).click();
    const deptDialog = page.getByRole("dialog", { name: "Add department" });
    const deptSuffix = Date.now().toString(36).toUpperCase();
    const deptCode = `E2E_${deptSuffix}`;
    const deptName = `E2E Dept ${deptSuffix}`;
    await deptDialog.getByLabel(/Department code/).fill(deptCode.toLowerCase());
    await deptDialog.getByLabel(/Department name/).fill(deptName);
    await deptDialog.getByRole("button", { name: "Add department" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Department ${deptName} (${deptCode}) added.` })).toBeVisible();
    await expect(page.getByRole("table", { name: "Departments" })).toContainText(deptName);

    addresses.check(secrets(), "after the code and the login pages");
  });

  test("Security shows two-step login on and the recovery codes left; a recovery code logs in once and is refused the second time", async ({ page }) => {
    const addresses = recordAddresses(page.context());
    await logIn(page, ME);
    await expectSecurity(page, 10);
    await logOut(page, ME);

    const [first, second] = held.recoveryCodes;
    await submitLogin(page, ME);
    await submitSecondStep(page, first, { recovery: true });
    await expectLoggedIn(page);
    await expect(page).toHaveURL(urlPath("/account/security")); // where the last session ended
    await expectSecurity(page, 9);
    await logOut(page, ME);

    await submitLogin(page, ME);
    await submitSecondStep(page, first, { recovery: true });
    await expect(page.getByRole("alert")).toHaveText(WRONG_CODE);
    await expect(page).toHaveURL(urlPath("/login/verify"));
    await expect(page.getByLabel("Recovery code")).toHaveValue("");
    await submitSecondStep(page, second, { recovery: true }); // another one still works on the same challenge
    await expectLoggedIn(page);
    await expectSecurity(page, 8);
    addresses.check(secrets(), "after the recovery codes");
  });
});
