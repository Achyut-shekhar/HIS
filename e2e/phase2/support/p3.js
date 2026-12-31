// Helpers of journey builder P3 (medication loop 4.17, operation theatre 4.19, ICU 4.20). Screens only: no API shortcuts.
import { expect, navigate } from "./journey.js";

/** The digits of a UHID as the wristband carries them: "8504 8585 227" becomes "85048585227". */
export const uhidDigits = (text) => text.replace(/\D/g, "");

/** The nurse's or doctor's main-menu link by label, for menus that repeat a name. */
export const menuLink = (page, label) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${label}`) }).first();

/** Opens a patient's chart from a list page whose rows carry a "Chart" link (Inpatients), then the named tab. */
export async function openChartFromInpatients(page, patientName, tab) {
  await navigate(page, "Inpatients");
  await page.getByRole("row", { name: new RegExp(patientName) }).getByRole("link", { name: "Chart" }).click();
  await expect(page.getByRole("heading", { name: `Chart of ${patientName}` })).toBeVisible();
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
}

/** Opens the chart of a patient on My ward through the Medicines-due or Missed-doses list, then the Medicines tab. */
export async function openMedicinesFromMyWard(page, patientName) {
  await navigate(page, "My ward");
  await page.getByRole("link", { name: `Open the medicines of ${patientName}` }).first().click();
  await expect(page.getByRole("heading", { name: `Chart of ${patientName}` })).toBeVisible();
  await page.getByRole("tab", { name: "Medicines", exact: true }).click();
  await expect(page.getByText("The list updates every 60 seconds.")).toBeVisible();
}

/** The card of one medicine on the Medicines tab. */
export const orderCard = (page, drug) => page.getByLabel(new RegExp(`^Medicine order: ${drug}`));

/** On Ward dispensing (a pharmacist), the label code printed on the first dispensed line of a drug of a patient. */
export async function labelCodeOf(pharmacist, patientName, drug) {
  await navigate(pharmacist, "Ward dispensing");
  await pharmacist.getByRole("link", { name: `Open ward dispensing of ${patientName}` }).click();
  await expect(pharmacist.getByRole("heading", { name: `Ward dispensing: ${patientName}` })).toBeVisible();
  const lines = pharmacist.getByLabel(new RegExp(`^Order .*${drug}`)).getByLabel("Lines already dispensed");
  await expect(lines).toBeVisible();
  const text = await lines.first().innerText();
  const code = /label\s+([A-Z0-9]{6,})/.exec(text)?.[1];
  expect(code, `a label code on the dispensed line of ${drug}`).toBeTruthy();
  return code;
}

/**
 * Confirms the Give dialog; when the server says the dose is outside its time window (it depends on how long ago the demo
 * seed ran), answers the timing question the screen then asks, as the nurse would.
 */
export async function confirmGive(page) {
  const dialog = page.getByRole("dialog", { name: "Give this dose" });
  await dialog.getByRole("button", { name: "Chart as given" }).click();
  const timing = dialog.getByLabel("Timing note");
  await Promise.race([dialog.waitFor({ state: "hidden" }), timing.waitFor({ state: "visible" })]);
  if (await timing.isVisible()) {
    await timing.fill("Given when the nurse reached the bed");
    await dialog.getByRole("button", { name: "Chart as given" }).click();
  }
  await expect(dialog).toBeHidden();
}

let cached = null;
/**
 * The seed's patients are named at random for each run, so the journeys find them as the script says: on screen. The
 * pharmacist's Ward dispensing list shows each stay's IP number (the seed numbers them in order: N6 is IP-2627-000006, N7
 * -000007 and N9 -000008) with the patient's name. Returns { n6, n7, n9 } (full names). Read once per file.
 */
export async function casePatients(people) {
  if (cached) return cached;
  const pharmacist = await people.as("neha.negi");
  await navigate(pharmacist, "Ward dispensing");
  const byIp = async (ip) => {
    const row = pharmacist.getByRole("row").filter({ hasText: `IP no. ${ip}` }).first();
    await expect(row, `a row for ${ip} on Ward dispensing`).toBeVisible();
    return (await row.innerText()).split("\n").map((l) => l.trim()).filter(Boolean)[0];
  };
  cached = { n6: await byIp("IP-2627-000006"), n7: await byIp("IP-2627-000007"), n9: await byIp("IP-2627-000008") };
  return cached;
}

/** Hospital (Asia/Kolkata) local time as the datetime-local boxes take it, "YYYY-MM-DDTHH:mm", `minutesAgo` minutes before now. */
export function hospitalLocal(minutesAgo = 0) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(Date.now() - minutesAgo * 60_000))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** The hospital date (YYYY-MM-DD) `daysAgo` days before today in Asia/Kolkata. */
export const hospitalDay = (daysAgo = 0) => hospitalLocal(daysAgo * 1440).slice(0, 10);

/** On the ICU board, picks a unit by its name when the unit picker is there (it shows only with more than one unit). */
export async function pickIcuUnit(page, unitName) {
  await expect(page.getByRole("heading", { name: "ICU board", exact: true })).toBeVisible();
  const picker = page.getByRole("combobox", { name: "Unit" });
  await picker.click();
  await page.getByRole("option", { name: unitName }).click();
  await expect(page.getByText(new RegExp(`^${unitName} · as of`))).toBeVisible();
}

/** The row of the ICU board that shows a ventilator (ICU-A: the emergency patient) or the one with only a catheter (ICU-B). */
export const icuRowA = (page) => page.getByRole("table", { name: "ICU beds" }).getByRole("row").filter({ hasText: "Ventilator day" });
export const icuRowB = (page) => page.getByRole("table", { name: "ICU beds" }).getByRole("row").filter({ hasText: "Urinary catheter" }).filter({ hasNotText: "Ventilator day" });

/** From the ICU board, opens a row's chart and then a tab of it. */
export async function openIcuChart(page, row, tab) {
  await row.getByRole("link", { name: /^Open the chart of bed/ }).click();
  await expect(page.getByRole("heading", { name: /^Chart of / })).toBeVisible();
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
}

/** Completes the next phase of the surgical safety checklist: every item "Yes", except the risk questions (allergy, airway, blood loss) and the equipment problems, which are "No". */
export async function completePhase(page, phaseName, buttonName) {
  const card = page.getByLabel(phaseName, { exact: true });
  const selects = card.getByRole("combobox");
  const n = await selects.count();
  for (let i = 0; i < n; i++) {
    const select = selects.nth(i);
    const question = (await select.getAttribute("id").then((id) => card.locator(`label[for="${id}"]`).innerText())).trim();
    const no = /known allergy|Difficult airway|Risk of more than 500|Equipment problems/.test(question);
    await select.selectOption({ label: no ? "No" : "Yes" });
  }
  await card.getByRole("button", { name: buttonName }).click();
  await expect(card.getByText(/^Completed by /)).toBeVisible();
}
