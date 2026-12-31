// Cashier (rohit.bisht): sees prices and patients, changes neither. The
// screens offer no way to propose, register, correct or start an OPD visit
// (front office's work), and the addresses of those forms say "no access".
// Collecting OPD fees, the cashier's own work since slice 3, is in
// opd-visit.spec.js.
import { expect, test } from "@playwright/test";
import { PATIENTS, SERVICES, USERS } from "../support/data.js";
import { headerSearch, logIn, mainNav, navigate, urlPath } from "../support/journey.js";

const NO_ACCESS = "You do not have access to this screen.";

test.describe("cashier", () => {
  test("billing is read-only: prices shown, nothing to propose", async ({ page }) => {
    await logIn(page, USERS.cashier);
    await expect(mainNav(page).getByRole("link", { name: /^Propose/ })).toHaveCount(0);

    await navigate(page, "Catalogue and prices");
    await expect(page.getByRole("heading", { name: "Catalogue and prices" })).toBeVisible();
    const services = page.getByRole("table", { name: "Services" });
    const row = services.getByRole("row").filter({ hasText: SERVICES.view.code });
    await expect(row).toContainText(SERVICES.view.cashText);
    await expect(page.getByRole("link", { name: /^(Propose price changes|New service|New panel)$/ })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Price lists" }).getByRole("link")).toHaveCount(0);

    await row.getByRole("link", { name: SERVICES.view.code, exact: true }).click();
    await expect(page).toHaveURL(urlPath("/billing/services/{id}"));
    await expect(page.getByRole("heading", { name: `${SERVICES.view.code} - ${SERVICES.view.name}` })).toBeVisible();
    await expect(page.getByRole("table", { name: "CASH: current" })).toContainText(SERVICES.view.cashText);
    await expect(page.getByRole("link", { name: /^(Propose|Edit service$|Deactivate$)/ })).toHaveCount(0);

    for (const path of ["/billing/changes/new", "/billing/catalogue/changes/new"]) {
      await page.goto(path);
      await expect(page.getByText(NO_ACCESS)).toBeVisible();
      await expect(page.getByRole("form")).toHaveCount(0);
    }
  });

  test("patients are read-only: found and opened, never registered, corrected or given a visit", async ({ page }) => {
    await logIn(page, USERS.cashier);
    await expect(mainNav(page).getByRole("link", { name: "Register a patient" })).toHaveCount(0);

    const p = PATIENTS.forCashier;
    await page.keyboard.press("Alt+KeyS");
    await expect(headerSearch(page)).toBeFocused();
    await headerSearch(page).fill(p.mobile);
    await headerSearch(page).press("Enter");
    await expect(page).toHaveURL(urlPath("/patients"));
    await page.getByRole("list", { name: "Patients found" }).getByRole("button", { name: `1. ${p.fullName}` }).click();
    await expect(page).toHaveURL(urlPath("/patients/{id}"));
    const recordUrl = page.url();
    await expect(page.getByLabel("Patient", { exact: true })).toContainText(p.fullName);
    await expect(page.getByRole("heading", { name: "Registration details" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Correct details/ })).toHaveCount(0);
    // The cashier reads the patient's visits (to collect their fees), but starts none.
    await expect(page.getByRole("heading", { name: "Visits", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "New OPD visit" })).toHaveCount(0);

    // The keys that open the forms for the front office do nothing here.
    await page.keyboard.press("e");
    await page.keyboard.press("Alt+KeyN");
    await expect(page.getByRole("heading", { name: "Registration details" })).toBeVisible();
    await expect(page).toHaveURL(recordUrl);

    for (const path of ["/patients/new", `${new URL(recordUrl).pathname}/edit`, `${new URL(recordUrl).pathname}/visits/new`]) {
      await page.goto(path);
      await expect(page.getByText(NO_ACCESS)).toBeVisible();
      await expect(page.getByRole("form")).toHaveCount(0);
    }
  });
});
