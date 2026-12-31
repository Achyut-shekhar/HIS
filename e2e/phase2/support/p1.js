// Helpers of builder P1 (diagnostics and masters journeys). Own file: nothing here is shared with other builders.
import { expect, mainNav, password } from "./journey.js";

/** Opens the Approvals inbox and the request whose row mentions `text`. */
export async function openInboxRequest(page, text) {
  await page.reload();
  await mainNav(page).getByRole("link", { name: /^Inbox/ }).click();
  await expect(page.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
  await page.getByRole("row").filter({ hasText: text }).getByRole("link").click();
}

/** On an open request: Approve, Confirm approval, and the password if "Confirm it is you" is asked; waits for "Approved.". */
export async function approveOpenRequest(page) {
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  const done = page.getByRole("status").filter({ hasText: /^Approved\.$/ });
  const reauth = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(done.or(reauth).first()).toBeVisible();
  if (await reauth.isVisible()) {
    await reauth.getByLabel("Your password").fill(password());
    await reauth.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(reauth).toHaveCount(0);
  }
  await expect(done).toBeVisible();
}

/** Clicks the main-menu link whose whole name is `label` (for menus where one name starts another: Formulary / Formulary review). */
export async function goExact(page, label) {
  await mainNav(page).getByRole("link", { name: label, exact: true }).click();
}

/** A visit card on Sample collection, by the patient's name. */
const visitCard = (page, patient) => page.locator(`[aria-label="Visit of ${patient}"]`);

/** As the phlebotomist: on Sample collection, confirm the identity and collect everything ready for `patient`. Returns the sample numbers. */
export async function collectFor(page, patient) {
  await mainNav(page).getByRole("link", { name: /^Sample collection/ }).click();
  const card = visitCard(page, patient);
  await expect(card).toBeVisible();
  await card.getByLabel("Name and UHID confirmed with the patient").check();
  await card.getByRole("button", { name: "Collect", exact: true }).click();
  const just = page.locator('[aria-label="Just collected"]').filter({ hasText: patient });
  await expect(just).toBeVisible();
  const numbers = await just.locator("strong.his-mono").allTextContents();
  expect(numbers.length).toBeGreaterThan(0);
  return numbers;
}

/** As the lab technician: on Receive samples, type the sample number and receive it. */
export async function receiveSample(page, sampleNo) {
  await mainNav(page).getByRole("link", { name: /^Receive samples/ }).click();
  await page.getByLabel("Sample number").fill(sampleNo);
  await page.getByRole("button", { name: "Receive", exact: true }).click();
  await expect(page.getByRole("table", { name: "Samples received" }).getByText(sampleNo)).toBeVisible();
}

/** Find a patient by what the search takes (a UHID, or "name age"), open the record and its first visit. Returns when the visit page shows. */
export async function openFirstVisit(page, query, name) {
  await mainNav(page).getByRole("link", { name: /^Find a patient/ }).click();
  await page.getByLabel("Search for a patient").fill(query);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: new RegExp(`^1\\. ${name}`) }).click();
  await expect(page.getByRole("heading", { name: "Patient record" }).first()).toBeVisible();
  await page.getByRole("link", { name: /^Open the visit of / }).first().click();
  await expect(page.getByRole("heading", { name: "OPD visit" }).first()).toBeVisible();
}

/**
 * The demo seed invents different patient names on every run, so a journey finds its case by what it shows. On Sample
 * collection: the first visit card with a test ready to collect that has `has` and not `hasNot` in it.
 * Returns { name, uhid } read from the card.
 */
export async function findReadyVisit(page, { has, hasNot = [] }) {
  await mainNav(page).getByRole("link", { name: /^Sample collection/ }).click();
  await expect(page.getByRole("heading", { name: "Sample collection", exact: true }).first()).toBeVisible();
  let card = page.locator(`[aria-label^="Visit of "]`).filter({ hasText: "Ready to collect" }).filter({ hasText: has });
  for (const text of hasNot) card = card.filter({ hasNotText: text });
  card = card.first();
  await expect(card).toBeVisible();
  const name = (await card.getAttribute("aria-label")).replace(/^Visit of /, "");
  const uhid = (await card.locator(".his-mono").first().textContent()).trim();
  return { name, uhid };
}

/** On Critical values: switch to the Closed view. */
export async function showClosed(page) {
  await page.getByRole("radiogroup", { name: "Critical values" }).getByText("Closed", { exact: true }).click();
}

/** The hospital date (Asia/Kolkata) `days` from today, as YYYY-MM-DD. */
export function hospitalDay(days = 0) {
  const base = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(base);
}

/** The inbox request made by `requester` whose review page shows `reason` (the row text has no identifier). */
export async function openInboxRequestWithReason(page, requester, reason) {
  await page.reload();
  await mainNav(page).getByRole("link", { name: /^Inbox/ }).click();
  await expect(page.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
  const rows = page.getByRole("row").filter({ hasText: requester });
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    await rows.nth(i).getByRole("link").click();
    await expect(page.getByText(/^Reason:/)).toBeVisible();
    if (await page.getByText(reason).count()) return;
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
  }
  throw new Error("no request by " + requester + " with that reason");
}
