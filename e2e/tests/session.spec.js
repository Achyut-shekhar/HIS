// The end of a session on a shared PC: logging out returns to the login page,
// the browser's Back button shows no patient, and nothing typed before the
// logout is still there after the next login.
import { expect, test } from "@playwright/test";
import { PATIENTS, USERS } from "../support/data.js";
import { headerSearch, logIn, logOut, navigate, submitLogin, urlPath } from "../support/journey.js";

test("logout: Back shows no patient data, and the search text is gone after logging in again", async ({ page }) => {
  const p = PATIENTS.forSession;
  await logIn(page, USERS.clerk);
  await page.keyboard.press("Alt+KeyS");
  await headerSearch(page).fill(p.mobile);
  await headerSearch(page).press("Enter");
  await page.getByRole("list", { name: "Patients found" }).getByRole("button", { name: `1. ${p.fullName}` }).click();
  await expect(page).toHaveURL(urlPath("/patients/{id}"));
  await expect(page.getByText(p.fullName).first()).toBeVisible();

  // Typed in the header but never sent.
  await headerSearch(page).fill("Anita 33");
  await logOut(page, USERS.clerk);
  await expect(page.getByText(p.fullName)).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(urlPath("/login"));
  await expect(page.getByRole("heading", { name: "Hospital Information System" })).toBeVisible();
  await expect(page.getByText(p.fullName)).toHaveCount(0);
  await expect(page.getByText("98765 00103")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Patients found" })).toHaveCount(0);

  // The next login (here the same clerk) starts clean: no last search, nothing in the header box.
  await submitLogin(page, USERS.clerk);
  await expect(page.getByRole("button", { name: USERS.clerk.displayName })).toBeVisible();
  await expect(page).toHaveURL(urlPath("/patients"));
  await expect(page.getByRole("textbox", { name: "Search for a patient" })).toHaveValue("");
  await expect(page.getByRole("list", { name: "Patients found" })).toHaveCount(0);
  await expect(page.getByText(p.fullName)).toHaveCount(0);
  await navigate(page, "Home");
  await expect(page.getByRole("heading", { name: `Welcome, ${USERS.clerk.displayName}` })).toBeVisible();
  await expect(headerSearch(page)).toHaveValue("");
});
