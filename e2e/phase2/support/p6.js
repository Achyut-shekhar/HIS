/* global window, document */
// Helpers of journey builder P6 (quality and governance: incidents and alerts 4.31, feedback and complaints 4.32, red flags and
// digest 4.33, the monthly MIS 4.34). Screens only; the API only to check a refusal's code.
import { expect, mainNav, password } from "./journey.js";

/** Opens the user menu (the header button named after the person) and picks an item by the start of its label. */
export async function userMenu(page, displayName, label) {
  await page.getByRole("banner").getByRole("button", { name: displayName }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${label}`) }).click();
}

/** Whether the user menu offers an item (the menu is closed again afterwards). */
export async function userMenuOffers(page, displayName, label) {
  await page.getByRole("banner").getByRole("button", { name: displayName }).click();
  const offered = (await page.getByRole("menuitem", { name: new RegExp(`^${label}`) }).count()) > 0;
  await page.keyboard.press("Escape");
  return offered;
}

/** The main-menu link by label, first match (menus repeat names). */
export const menuLink = (page, label) => mainNav(page).getByRole("link", { name: new RegExp(`^${label}`) }).first();

/** Opens a main-menu place. */
export async function goTo(page, label) {
  await menuLink(page, label).click();
}

/** Confirms the "Confirm it is you" window when it opens (the password is asked again when the login is older than five minutes). */
export async function confirmItIsYou(page) {
  const again = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(again).toBeVisible();
  await again.getByLabel("Your password").fill(password());
  await again.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(again).toHaveCount(0);
}

/**
 * Replaces window.print so a print preview can be read without a dialog: each call keeps the text of what the page had put
 * in its print root at that moment (read it with printedText(page)).
 */
export async function stubPrint(page) {
  const install = () => {
  window.__printed = [];
  window.print = () => {
    window.__printed.push(document.querySelector(".his-print-root")?.textContent ?? "");
  };
  };
  await page.addInitScript(install);
  await page.evaluate(install);
}

/** The texts the page sent to the (stubbed) printer, in order. */
export const printedText = (page) => page.evaluate(() => window.__printed ?? []);

/** The ConfirmDialog with this title. */
export const dialogTitled = (page, title) => page.getByRole("dialog", { name: title });

/** A table row that contains every one of `texts`, exactly one of them expected. */
export function rowWith(scope, ...texts) {
  let rows = scope.getByRole("row");
  for (const t of texts) rows = rows.filter({ hasText: t });
  return rows;
}

/** Hospital (Asia/Kolkata) date as YYYY-MM-DD, `daysAhead` days from today. */
export function hospitalDay(daysAhead = 0) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(Date.now() + daysAhead * 86_400_000))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Picks a person in a searchable PersonPicker (investigator, owner) by typing part of the name. */
export async function pickPerson(dialog, label, name) {
  const box = dialog.getByRole("combobox", { name: new RegExp(`^${label}`) });
  await box.click();
  await box.fill(name);
  await dialog.page().getByRole("option", { name: new RegExp(name) }).first().click();
}

/**
 * The patients of the critical-value alerts of Dr Anil Joshi (the lab demo cases of scenario 4.31): each has one completed OPD visit
 * today and, in the 4.32 demo data, no feedback answer. The seed invents the names anew each run, so they are read from the screen.
 * Returns [{ name, uhid }] (uhid as the alert shows it: digits).
 */
export async function patientsWithCompletedVisits(doctorPage, doctorName) {
  await userMenu(doctorPage, doctorName, "My alerts");
  await doctorPage.getByRole("tab", { name: "Last 7 days" }).click();
  const cells = doctorPage.getByRole("table", { name: "My alerts" }).getByRole("cell", { name: /\(\d{11}\)$/ });
  await expect(cells.first()).toBeVisible();
  const texts = await cells.allInnerTexts();
  const seen = new Map();
  for (const t of texts) {
    const m = /^(.+) \((\d{11})\)$/.exec(t.trim());
    if (m && !seen.has(m[2])) seen.set(m[2], { name: m[1], uhid: m[2] });
  }
  return [...seen.values()];
}

/** As front office: Find a patient by UHID, open the record and its first visit (the visit page shows the Feedback card). */
export async function openVisitOf(page, patient) {
  await goTo(page, "Find a patient");
  await page.getByLabel("Search for a patient").fill(patient.uhid);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: new RegExp(`^1\\. ${patient.name}`) }).click();
  await expect(page.getByRole("heading", { name: "Patient record" }).first()).toBeVisible();
  await page.getByRole("link", { name: /^Open the visit of / }).first().click();
  await expect(page.getByRole("heading", { name: "OPD visit" }).first()).toBeVisible();
}

/** The Feedback card of a visit or stay page. */
export const feedbackCard = (page) => page.getByLabel("Feedback", { exact: true });

/** Confirms the "Confirm it is you" window when it opens (the login may be recent enough that it does not). Call right after the click that may open it. */
export async function confirmIfAsked(page, settled) {
  const again = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(again.or(settled)).toBeVisible();
  if (await again.isVisible()) {
    await again.getByLabel("Your password").fill(password());
    await again.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(again).toHaveCount(0);
  }
}

/** The Approvals inbox, then the request whose row has all of `texts` (its link). */
export async function openInboxRequest(page, ...texts) {
  await page.reload();
  await goTo(page, "Inbox");
  await expect(page.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
  const row = rowWith(page, ...texts);
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
}

/** Approves the request that is open (Approve, Confirm approval; the password is asked again when the login is older than five minutes). */
export async function approveOpenRequest(page) {
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  const done = page.getByRole("status").filter({ hasText: /^Approved\.$/ });
  const again = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(done.or(again).first()).toBeVisible();
  if (await again.isVisible()) {
    await again.getByLabel("Your password").fill(password());
    await again.getByRole("button", { name: "Confirm", exact: true }).click();
  }
  await expect(done).toBeVisible();
}

/** "Dr Priya Semwal" -> "priya.semwal": the demo usernames follow the names. */
export const usernameOf = (fullName) => fullName.replace(/^Dr\.? /, "").toLowerCase().replace(/ /g, ".");
