// The OPD screens' steps that several whole-flow journeys share (opd-journey,
// billing-adjustments, opd-outcomes, pharmacy-checks), each through the real
// screens, in the visible labels. A step asserts what the user sees before it
// returns, so a journey reads as the work of the people at their screens.
import { expect } from "@playwright/test";
import { OPD, USERS } from "./data.js";
import { headerSearch, navigate, urlPath, password } from "./journey.js";
import { authenticatorOf } from "./journey.js";
import { makeReauthStale } from "./stale-reauth.js";

/** The rupee sign, written as an escape so the files stay ASCII. */
export const RS = "₹";
export const rs = (text) => `${RS}${text}`;
export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The doctor's name as the screens show it (the staff record carries the login's display name). */
export const DOCTOR = USERS.doctor.displayName;
export const banner = (page) => page.getByLabel("Patient", { exact: true });

/** Alt+S, the mobile, Enter: the search lists the patient; opens their record. */
export async function openPatient(page, p) {
  await page.keyboard.press("Alt+KeyS");
  await expect(headerSearch(page)).toBeFocused();
  await headerSearch(page).fill(p.mobile);
  await headerSearch(page).press("Enter");
  await expect(page).toHaveURL(urlPath("/patients"));
  await page.getByRole("list", { name: "Patients found" }).getByRole("button", { name: `1. ${p.fullName}` }).click();
  await expect(page).toHaveURL(urlPath("/patients/{id}"));
  await expect(banner(page)).toContainText(p.fullName);
}

/**
 * From the patient's record: New OPD visit, Medicine, Dr Anil Joshi, New, the
 * consultation (default: the general one), Cash (or the panel with `panelReference`);
 * Create visit. Returns the visit as the API answered it.
 */
export async function startVisit(page, { consultation = OPD.services.newVisit, panelReference = null, department = OPD.departmentName } = {}) {
  await page.getByRole("link", { name: "New OPD visit" }).click();
  await expect(page).toHaveURL(urlPath("/patients/{id}/visits/new"));
  await page.getByLabel("Department").selectOption({ label: department });
  await page.getByLabel("Doctor").selectOption({ label: DOCTOR });
  await page.getByRole("radio", { name: "New", exact: true }).check();
  await page.getByLabel("Consultation").selectOption({ label: consultation.name });
  if (panelReference === null) {
    await page.getByRole("radio", { name: "Cash", exact: true }).check();
  } else {
    await page.getByRole("radio", { name: "Panel", exact: true }).check();
    await page.getByLabel("Panel name").selectOption({ label: OPD.panel.name });
    await page.getByLabel("Panel reference").fill(panelReference);
  }
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && urlPath("/api/v1/opd/patients/{id}/visits").test(r.url()));
  await page.getByRole("button", { name: "Create visit (Ctrl+Enter)" }).click();
  const res = await answer;
  expect(res.status(), "the visit's creation").toBe(201);
  const { visit } = await res.json();
  await expect(page).toHaveURL(urlPath("/opd/visits/{id}"));
  await expect(page.getByRole("heading", { name: "OPD visit", exact: true })).toBeVisible();
  await expect(banner(page)).toContainText(visit.patient.fullName);
  return visit;
}

/** On the Cashier screen: opens the cashier's session of today unless it is open already. */
export async function openSession(cashier, { counter = "OPD counter E2E", float = "500" } = {}) {
  await navigate(cashier, "Cashier");
  await expect(cashier).toHaveURL(urlPath("/billing/cashier"));
  const openForm = cashier.getByRole("heading", { name: "Open your session", exact: true });
  const sessionOpen = cashier.getByRole("heading", { name: /^Session open: / });
  await expect(openForm.or(sessionOpen)).toBeVisible();
  if (await openForm.isVisible()) {
    await cashier.getByLabel("Counter name").fill(counter);
    await cashier.getByLabel("Opening cash (rupees)").fill(float);
    await cashier.getByRole("button", { name: "Open session", exact: true }).click();
  }
  await expect(sessionOpen).toBeVisible();
}

/** The Cashier screen with the session open, read again from the server. */
export async function toCashier(cashier) {
  // Read again from the server (the lists poll every 15 seconds; another person's step must show at once).
  await cashier.goto("/billing/cashier");
  await expect(cashier).toHaveURL(urlPath("/billing/cashier"));
  await expect(cashier.getByRole("heading", { name: /^Session open: / })).toBeVisible();
}

/**
 * Cashier: filters Fees due by the patient's name, collects `amountText` in cash,
 * and reads the receipt. Returns { receiptNo, tokenNo } from the receipt page.
 */
export async function collectFee(cashier, p, amountText, doctor = DOCTOR) {
  await toCashier(cashier);
  await cashier.getByLabel("Filter by name or UHID").fill(p.fullName);
  const due = cashier.getByRole("table", { name: "Fees due" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(due).toContainText(doctor);
  await expect(due.getByRole("cell").nth(4)).toHaveText(new RegExp(`${escapeRegExp(amountText)}$`));
  await due.getByRole("button", { name: `Collect from ${p.fullName}` }).click();
  const dialog = cashier.getByRole("dialog", { name: "Collect the fee" });
  await expect(dialog.getByLabel("Amount due")).toHaveText(new RegExp(`${escapeRegExp(amountText)}$`));
  await dialog.getByRole("button", { name: new RegExp(`^Collect \\D*${escapeRegExp(amountText)}$`) }).click();
  return readReceipt(cashier, p, amountText, { token: true });
}

/** On a receipt page just opened: checks its slip and returns { receiptNo, tokenNo }. */
export async function readReceipt(page, p, amountText, { token = false } = {}) {
  await expect(page).toHaveURL(urlPath("/billing/cashier/receipts/{id}"));
  const slip = page.getByLabel("Receipt slip");
  await expect(slip.getByRole("heading", { name: "Receipt", exact: true })).toBeVisible();
  await expect(slip).toContainText(p.fullName);
  await expect(slip).toContainText(amountText);
  const receiptNo = (await slip.locator("dd.his-mono").first().innerText()).trim();
  expect(receiptNo).toMatch(/^RC-\d{4}-\d{6}$/);
  let tokenNo = null;
  if (token) {
    tokenNo = Number(await page.getByLabel("Token slip").getByLabel("Token number").innerText());
    expect(Number.isSafeInteger(tokenNo) && tokenNo >= 1, "a token number from 1").toBe(true);
  }
  return { receiptNo, tokenNo };
}

/** OPD nurse: Vitals worklist, Record vitals for the patient, an out-of-range pulse and 101 F; checks the flags. */
export async function recordOutOfRangeVitals(nurse, p) {
  await navigate(nurse, "Vitals");
  await expect(nurse).toHaveURL(urlPath("/opd/vitals"));
  const row = nurse.getByRole("row").filter({ hasText: p.fullName });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: "Record vitals" }).click();
  await expect(nurse).toHaveURL(urlPath("/opd/visits/{id}/vitals"));
  await nurse.getByRole("textbox", { name: /^Height/i }).fill("170");
  await nurse.getByRole("textbox", { name: /^Weight/i }).fill("70");
  await nurse.getByRole("textbox", { name: /^Systolic/i }).fill("120");
  await nurse.getByRole("textbox", { name: /^Diastolic/i }).fill("80");
  await nurse.getByRole("textbox", { name: /^Pulse/i }).fill("112");
  await nurse.getByRole("button", { name: "°F" }).click();
  await nurse.getByRole("textbox", { name: /^Temperature/i }).fill("101.0");
  await nurse.getByRole("textbox", { name: /^SpO2/i }).fill("98");
  await nurse.getByRole("button", { name: /Save vitals/i }).click();
  await expectOutOfRangeFlags(nurse);
}

/** The saved set's values, each with its own flag: pulse 112 and temperature 38.3 C are HIGH; blood pressure 120 and SpO2 98 carry no flag. */
export async function expectOutOfRangeFlags(page) {
  await expect(page.getByText("Provisional ranges").first()).toBeVisible();
  // The saved set only (the entry form has a group of the same name, with text boxes).
  const measure = (label) => page.getByRole("group", { name: label, exact: true }).filter({ hasNot: page.getByRole("textbox") });
  await expect(measure("Pulse")).toContainText("112");
  await expect(measure("Pulse")).toContainText("HIGH");
  await expect(measure("Temperature")).toContainText("38.3");
  await expect(measure("Temperature")).toContainText("HIGH");
  for (const [label, value] of [["Systolic BP", "120"], ["Diastolic BP", "80"], ["SpO2", "98"]]) {
    await expect(measure(label)).toContainText(value);
    await expect(measure(label)).not.toContainText(/HIGH|LOW/);
  }
}

/** Doctor: My queue, the patient's row, Call in, then the Consultation page of the visit. */
export async function callInAndOpenConsultation(doctor, p, tokenNo) {
  await navigate(doctor, "My queue");
  await expect(doctor).toHaveURL(urlPath("/opd/queue"));
  const waiting = doctor.getByRole("table", { name: "Waiting", exact: true }).getByRole("row").filter({ hasText: p.fullName });
  await expect(waiting.getByRole("cell").first()).toHaveText(String(tokenNo));
  await waiting.getByRole("button", { name: `Call in token ${tokenNo}`, exact: true }).click();
  const withYou = doctor.getByRole("table", { name: "With you", exact: true }).getByRole("row").filter({ hasText: p.fullName });
  await expect(withYou.getByRole("cell").first()).toHaveText(String(tokenNo));
  await withYou.getByRole("link", { name: "Consultation" }).click();
  await expect(doctor).toHaveURL(urlPath("/opd/visits/{id}/consultation"));
}

/** Doctor, on the consultation page: No known allergies, then Mark reviewed. */
export async function reviewAllergiesAsNone(doctor) {
  await doctor.getByRole("button", { name: "No known allergies" }).click();
  const dialog = doctor.getByRole("dialog", { name: "Record No known allergies?" });
  await dialog.getByRole("button", { name: "Record No known allergies" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(doctor.getByText("No known allergies", { exact: true }).first()).toBeVisible();
  await doctor.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(doctor.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
}

/** Doctor: an ICD-10 diagnosis (J06 acute upper respiratory infection) and Sign note. */
export async function signNoteWithDiagnosis(doctor, { complaints = "Fever for 2 days" } = {}) {
  await doctor.getByLabel("Complaints").fill(complaints);
  await doctor.getByLabel("Search ICD-10 diagnoses").fill("J06");
  await doctor.getByRole("list", { name: "ICD-10 search results" }).getByRole("button", { name: "Add" }).first().click();
  await doctor.getByRole("button", { name: "Sign note" }).click();
  await expect(doctor.getByRole("button", { name: "Amend note" })).toBeVisible();
}

/** Doctor: searches a test, adds it, Place orders; waits for its status "Payment due". */
export async function placeOrder(doctor, service) {
  const panel = doctor.getByLabel("Orders", { exact: true });
  await panel.getByLabel("Search tests and procedures").fill(service.code);
  await panel.getByRole("button", { name: `Add ${service.name}` }).click();
  await panel.getByRole("button", { name: "Place orders" }).click();
  const placed = panel.getByRole("list", { name: "Placed orders" }).getByRole("listitem").filter({ hasText: service.name });
  await expect(placed).toContainText("Payment due");
  return placed;
}

/** Doctor: the Outcome panel, `label` (an Outcome of the visit choice) and Save outcome. Returns the panel. */
export async function chooseOutcome(doctor, label) {
  const panel = doctor.getByLabel("Outcome", { exact: true });
  await panel.getByRole("radio", { name: label }).check();
  return panel;
}
export async function saveOutcome(panel) {
  await panel.getByRole("button", { name: "Save outcome" }).click();
  await expect(panel.getByText("Outcome saved", { exact: true })).toBeVisible();
}

/**
 * After an action that needs a recent re-authentication (a login counts as one for
 * five minutes): waits for `done`, answering "Confirm it is you" first if the server asked.
 */
export async function confirmIfAsked(page, who, done) {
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

/**
 * The billing head approves approval request `id` in their own browser. With `staleReauth`
 * (test setup: support/stale-reauth.js) the head's last proof of identity is made older than five
 * minutes first, and the "Confirm it is you" dialog is then REQUIRED, not merely answered if it appears.
 */
export async function approveRequest(head, id, { done = head.getByRole("status").filter({ hasText: /^Approved\.$/ }), staleReauth = false } = {}) {
  await head.goto(`/approvals/${id}`);
  await head.getByRole("button", { name: "Approve", exact: true }).click();
  if (staleReauth) await makeReauthStale(USERS.billingHead.username);
  await head.getByRole("button", { name: "Confirm approval" }).click();
  if (!staleReauth) return confirmIfAsked(head, USERS.billingHead, done);
  const reauth = head.getByRole("dialog", { name: "Confirm it is you" });
  await expect(reauth, "a stale login must be asked again").toBeVisible();
  await expect(done).toHaveCount(0); // nothing was approved without the password
  await reauth.getByLabel("Your password").fill(password());
  await reauth.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(reauth).toHaveCount(0);
  await expect(done).toBeVisible();
}
