// Front office (kavita.rawat): find, register, review a near-duplicate, correct
// details. Every step also checks that what was typed about a patient never
// reaches an address: page.url() after each step, and every navigation and
// API request of the page.
import { expect, test } from "@playwright/test";
import { NEAR_DUPLICATE, NEW_PATIENT, PATIENTS, USERS } from "../support/data.js";
import { headerSearch, logIn, navigate, urlPath, watchAddresses } from "../support/journey.js";

const TYPED = [
  ...Object.values(PATIENTS).flatMap((p) => [p.mobile, p.fullName, ...p.fullName.split(" "), p.birth.date]),
  NEW_PATIENT.fullName,
  NEW_PATIENT.mobile,
  "9876500109",
  "new.patient@example.com",
  NEW_PATIENT.birthText,
  NEAR_DUPLICATE.fullName,
  NEAR_DUPLICATE.birthText,
  "Rishikesh",
];

const banner = (page) => page.getByLabel("Patient", { exact: true });

/** Alt+S, the mobile, Enter: the search screen lists the patient; opens them. */
async function findByMobile(page, addresses, p) {
  await page.keyboard.press("Alt+KeyS");
  const box = headerSearch(page);
  await expect(box).toBeFocused();
  await box.fill(p.mobile);
  addresses.check("with a mobile typed in the header");
  await box.press("Enter");
  await expect(page).toHaveURL(urlPath("/patients"));
  await expect(page.getByRole("textbox", { name: "Search for a patient" })).toHaveValue(p.mobile);
  const row = page.getByRole("list", { name: "Patients found" }).getByRole("button", { name: `1. ${p.fullName}` });
  await expect(row).toBeVisible();
  addresses.check("on the search results");
  await row.click();
  await expect(page).toHaveURL(urlPath("/patients/{id}"));
  await expect(banner(page)).toContainText(p.fullName);
  addresses.check("on the patient's page");
}

test.describe("front office", () => {
  test("Alt+S in the header finds a seeded patient by mobile and opens the record", async ({ page }) => {
    const addresses = watchAddresses(page, TYPED);
    await logIn(page, USERS.clerk);
    const p = PATIENTS.duplicateTarget;
    await findByMobile(page, addresses, p);
    await expect(page.getByText("98765 00101", { exact: true })).toBeVisible(); // the full mobile, on the record only
    await expect(banner(page)).toContainText("D/o Mohan Rawat");
    addresses.check("at the end");
    expect(addresses.count).toBeGreaterThan(3);
  });

  test("registers a new patient and shows the UHID to read back", async ({ page }) => {
    const addresses = watchAddresses(page, TYPED);
    await logIn(page, USERS.clerk);
    await page.keyboard.press("Alt+KeyN");
    await expect(page).toHaveURL(urlPath("/patients/new"));
    await expect(page.getByRole("heading", { name: "Register a patient" })).toBeVisible();

    const form = page.getByRole("form", { name: "Register a patient" });
    await form.getByLabel("Full name").fill(NEW_PATIENT.fullName);
    await form.getByLabel(NEW_PATIENT.sexLabel).check();
    await form.getByLabel("Age or date of birth").fill(NEW_PATIENT.birthText);
    await form.getByLabel("Mobile", { exact: true }).fill(NEW_PATIENT.mobile);
    await form.getByLabel(/^Relative's phone/).fill("9876500109");
    await form.getByLabel(/^Email/).fill("New.Patient@Example.com");
    await form.getByLabel("City or village").fill(NEW_PATIENT.cityOrVillage);
    await form.getByLabel("PIN code").fill(NEW_PATIENT.pinCode);
    addresses.check("with the form filled");
    await form.getByLabel("PIN code").press("Control+Enter");

    await expect(page).toHaveURL(urlPath("/patients/{id}"));
    const registered = page.getByRole("status").filter({ hasText: "Read the UHID back to the patient." });
    await expect(registered).toBeVisible();
    await expect(registered).toContainText(/\d{4}\s?\d{4}\s?\d{3}/);
    await expect(banner(page)).toContainText(NEW_PATIENT.fullName);
    await expect(page.getByText("98765 00105", { exact: true })).toBeVisible();
    await expect(page.getByText("98765 00109", { exact: true })).toBeVisible();
    await expect(page.getByText("new.patient@example.com", { exact: true })).toBeVisible();
    addresses.check("on the new record");
  });

  test("a near-duplicate opens the duplicate review, and Enter opens the existing patient", async ({ page }) => {
    const addresses = watchAddresses(page, TYPED);
    await logIn(page, USERS.clerk);
    await navigate(page, "Register a patient");
    await expect(page).toHaveURL(urlPath("/patients/new"));

    const form = page.getByRole("form", { name: "Register a patient" });
    await form.getByLabel("Full name").fill(NEAR_DUPLICATE.fullName);
    await form.getByLabel(NEAR_DUPLICATE.sexLabel).check();
    await form.getByLabel("Age or date of birth").fill(NEAR_DUPLICATE.birthText);
    await form.getByLabel("Mobile", { exact: true }).fill(NEAR_DUPLICATE.mobile);
    await form.getByRole("button", { name: "Register (Ctrl+Enter)" }).click();

    const review = page.getByRole("dialog", { name: "This patient may already be registered" });
    await expect(review).toBeVisible();
    const card = review.getByLabel(`Likely match: ${PATIENTS.duplicateTarget.fullName}`);
    await expect(card).toBeFocused();
    await expect(card).toContainText("Likely the same");
    addresses.check("in the duplicate review");
    await page.keyboard.press("Enter");

    await expect(review).toBeHidden();
    await expect(page).toHaveURL(urlPath("/patients/{id}"));
    await expect(banner(page)).toContainText(PATIENTS.duplicateTarget.fullName);
    await expect(banner(page)).not.toContainText(NEAR_DUPLICATE.fullName);
    // The existing record was opened: nothing was registered.
    await expect(page.getByRole("status").filter({ hasText: "Read the UHID back" })).toHaveCount(0);
    addresses.check("on the existing record");
  });

  test("correcting details needs a reason, and the change is kept", async ({ page }) => {
    const addresses = watchAddresses(page, TYPED);
    await logIn(page, USERS.clerk);
    const p = PATIENTS.toCorrect;
    await findByMobile(page, addresses, p);
    const recordUrl = page.url();

    await page.getByRole("link", { name: "Correct details (E)" }).click();
    await expect(page).toHaveURL(urlPath("/patients/{id}/edit"));
    const form = page.getByRole("form", { name: "Correct registration details" });
    const city = form.getByLabel("City or village");
    await expect(city).toHaveValue(p.cityOrVillage);
    await city.fill("Rishikesh");

    // No reason: refused on the form, nothing sent, still on the edit screen.
    await form.getByRole("button", { name: "Save (Ctrl+Enter)" }).click();
    await expect(form.getByText("Choose the reason for the change")).toBeVisible();
    await expect(page).toHaveURL(urlPath("/patients/{id}/edit"));
    addresses.check("after a save without a reason");

    await form.getByLabel("Reason for the change").selectOption({ label: "New contact details" });
    await form.getByRole("button", { name: "Save (Ctrl+Enter)" }).click();
    await expect(page).toHaveURL(recordUrl);
    await expect(page.getByText(`Rishikesh, ${p.pinCode}`)).toBeVisible();

    // Kept: read again from the server after a full reload.
    await page.reload();
    await expect(banner(page)).toContainText(p.fullName);
    await expect(page.getByText(`Rishikesh, ${p.pinCode}`)).toBeVisible();
    await expect(page.getByText(`${p.cityOrVillage}, ${p.pinCode}`)).toHaveCount(0);
    addresses.check("after the reload");
  });
});
