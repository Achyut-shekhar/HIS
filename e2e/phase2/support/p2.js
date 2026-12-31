// Helpers of builder P2 (emergency and inpatient journeys, scenarios 4.11, 4.13, 4.14, 4.16, 4.18). Only this builder's files use them.
import { expect } from "@playwright/test";
import { navigate, urlPath } from "./journey.js";

/** The number the journeys use for a new unknown arrival: the seed's case A is "Unknown male, about 35". */
export const unknownName = (age) => `Unknown male, about ${age}`;

/** The desk (himani.pokhriyal) registers an unknown arrival by ambulance and opens the case. Returns the case's address path. */
export async function registerUnknownArrival(desk, age) {
  await navigate(desk, "New arrival");
  await desk.getByText("Unknown patient", { exact: true }).click();
  await desk.getByRole("group", { name: "Unknown patient" }).getByLabel("Male", { exact: true }).check();
  await desk.getByLabel("Estimated age (years)").fill(String(age));
  await desk.getByLabel("How did the patient arrive?").selectOption({ label: "Ambulance" });
  await desk.getByRole("button", { name: "Register arrival" }).click();
  const done = desk.getByRole("status").filter({ hasText: "Registered" });
  await expect(done).toContainText(unknownName(age));
  await done.getByRole("link", { name: "Open the case" }).click();
  await expect(desk).toHaveURL(urlPath("/ed/cases/{id}"));
  return new URL(desk.url()).pathname;
}

/** Opens a case from the Emergency board by the patient's name. */
export async function openFromBoard(page, name) {
  await navigate(page, "Emergency board");
  await page.getByRole("link", { name: `Open the case of ${name}` }).click();
  await expect(page).toHaveURL(urlPath("/ed/cases/{id}"));
}

/** Triage: the category radio starts with its name ("Red"), a complaint, and Save triage. */
export async function triage(nurse, { category, complaint }) {
  const card = nurse.getByLabel("Triage", { exact: true });
  await card.getByRole("radio", { name: new RegExp(`^${category}`) }).check();
  await card.getByLabel("Chief complaint").fill(complaint);
  await card.getByRole("button", { name: "Save triage" }).click();
}

/** The doctor's allergy step on a consultation page: No known allergies, then Mark reviewed. */
export async function reviewAllergies(doctor) {
  await doctor.getByRole("button", { name: "No known allergies" }).click();
  const dialog = doctor.getByRole("dialog");
  await dialog.getByRole("button").last().click();
  await expect(dialog).toHaveCount(0);
  await doctor.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(doctor.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
}

/** Orders one test from the consultation's Orders card (the search box, Add, Place orders). */
export async function orderTest(doctor, search, nameRe) {
  const orders = doctor.getByLabel("Orders", { exact: true });
  await orders.getByLabel("Search tests and procedures").fill(search);
  await orders.getByRole("list", { name: "Test and procedure search results" }).getByRole("button", { name: nameRe }).first().click();
  await orders.getByRole("button", { name: "Place orders" }).click();
}

/** Diagnosis search, then Sign note (the emergency note, as in OPD). */
export async function signNote(doctor, icdSearch = "J06") {
  await doctor.getByLabel("Search ICD-10 diagnoses").fill(icdSearch);
  await doctor.getByRole("list", { name: "ICD-10 search results" }).getByRole("button", { name: "Add" }).first().click();
  await doctor.getByRole("button", { name: "Sign note" }).click();
  await expect(doctor.getByRole("button", { name: "Amend note" })).toBeVisible();
}

/** Selects the option of a select whose text contains `text` (option labels may carry titles such as "Dr"). */
export async function selectContaining(select, text) {
  const value = await select.locator("option", { hasText: text }).first().getAttribute("value");
  await select.selectOption(value);
}

/**
 * Setup for the admission journeys: an unknown patient comes to the emergency department and the doctor records the
 * disposition Admit (so an admission request is waiting for the admission desk). Drives the emergency screens as 4.11 does.
 * Returns the patient's name.
 */
export async function raiseAdmissionRequest(people, { age, wardType, consultant = "Anil Joshi" }) {
  const desk = await people.as("himani.pokhriyal");
  const casePath = await registerUnknownArrival(desk, age);
  const nurse = await people.as("bhawna.kandwal");
  await nurse.goto(casePath);
  await triage(nurse, { category: "Red", complaint: "Breathlessness, brought by relatives" });
  await expect(nurse.getByLabel("Triage", { exact: true })).toContainText("Red");
  const doctor = await people.as("nitin.bahuguna");
  await doctor.goto(casePath);
  await doctor.getByRole("button", { name: "Take this case" }).click();
  await expect(doctor.getByLabel("Doctor", { exact: true })).toContainText("You are treating this patient.");
  await reviewAllergies(doctor);
  await signNote(doctor);
  const disposition = doctor.getByLabel("Disposition", { exact: true });
  await disposition.getByRole("radio", { name: /^Admit/ }).check();
  await disposition.getByLabel("Admit under department").selectOption({ label: "Medicine" });
  await selectContaining(disposition.getByLabel("Consultant"), consultant);
  await disposition.getByLabel("Ward type").selectOption({ label: wardType });
  await disposition.getByRole("radio", { name: "Urgent", exact: true }).check();
  const diagnosis = disposition.getByRole("group", { name: "Provisional diagnosis" });
  await diagnosis.getByLabel("Search ICD-10 diagnoses").fill("J06");
  await diagnosis.getByRole("list", { name: "Diagnosis search results" }).getByRole("button", { name: "Use" }).first().click();
  await disposition.getByLabel("Reason").fill("Needs admission");
  await disposition.getByRole("button", { name: "Record disposition" }).click();
  await doctor.getByRole("dialog", { name: "Record this disposition?" }).getByRole("button", { name: "Record", exact: true }).click();
  await expect(doctor.getByText("An admission request was created for the admission desk.")).toBeVisible();
  return unknownName(age);
}

/** A Mantine Select (not a native one): open it by its label and choose the option by its text. */
export async function pickSelect(scope, label, optionName) {
  await scope.getByLabel(label, { exact: true }).click();
  await scope.page().getByRole("option", { name: optionName, exact: true }).click();
}

/** The IP number of the n-th seeded admission (the demo script's table order: N1 = 1, N2 = 2 ... N6 = 6, N7 = 7, N9 = 8, N10 = 9, R6 = 10, E = 11). */
export function seededIp(n, now = new Date()) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(now).split("-").map(Number);
  const start = month >= 4 ? year : year - 1;
  const yy = (v) => String(v % 100).padStart(2, "0");
  return `IP-${yy(start)}${yy(start + 1)}-${String(n).padStart(6, "0")}`;
}

/** Opens an admission's chart from a list that has a "Find by IP number, UHID or name" box and "Open the chart of ..." links (Inpatients). */
export async function openChartByIp(page, ip) {
  await page.getByLabel("Find by IP number, UHID or name").fill(ip);
  await page.getByRole("table", { name: "Admissions" }).getByRole("row").filter({ hasText: ip }).getByRole("link", { name: /^Open the chart of / }).click();
  await expect(page.getByRole("heading", { name: /^Chart of / })).toBeVisible();
}
