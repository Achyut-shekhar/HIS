// Helpers of journey builder P4 (discharge 4.21, other stay ends 4.22, medical records 4.23, insurance 4.24, billing controls 4.25).
// Screens only (no API shortcuts), except where a journey says otherwise.
import { expect, mainNav, password } from "./journey.js";

/** Opens a main-menu link by label (the first one when a menu repeats a name, as Billing and Wards and beds do for Discharges). */
export async function go(page, label) {
  await mainNav(page).getByRole("link", { name: new RegExp(`^${label}`) }).first().click();
}

/** The first line of a patient cell: the patient's name, read from the screen (the seed's names are invented, the cases are found by bed). */
export const nameOfRow = async (row) => (await row.getByRole("cell").first().innerText()).split("\n")[0].trim();

/** Opens a waiting request in the Approvals inbox: the row has the kind's title and the description text. */
export async function openRequest(page, kind, text) {
  await go(page, "Inbox");
  const row = page.getByRole("row").filter({ hasText: kind }).filter({ hasText: text });
  await expect(row).toHaveCount(1);
  await row.getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: kind, exact: true }).first()).toBeVisible();
}

/** Approves the request that is open (Approve, Confirm approval; the password is asked again when the login is older than five minutes). */
export async function approveOpen(page) {
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  const done = page.getByRole("status").filter({ hasText: /^Approved\.$/ });
  const again = page.getByRole("dialog", { name: "Confirm it is you" });
  await Promise.race([done.waitFor(), again.waitFor()]);
  if (await again.isVisible()) {
    await again.getByLabel("Your password").fill(password());
    await again.getByRole("button", { name: "Confirm", exact: true }).click();
  }
  await expect(done).toBeVisible();
}

/** Tries to approve and expects the refusal (an alert, and no "Approved."). Returns the alert's text. */
export async function approveRefused(page) {
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  const alert = page.getByRole("alert").first();
  await expect(alert).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Approved\.$/ })).toHaveCount(0);
  return alert.innerText();
}

/** The rupee amount that follows a label in a block of text, as the screen shows it ("₹4,900.00"). */
export function amountAfter(text, label) {
  const m = new RegExp(`${label}\\s*(₹[\\d,]+\\.\\d{2})`).exec(text);
  expect(m, `an amount after "${label}" in: ${text.slice(0, 300)}`).toBeTruthy();
  return m[1];
}

/** "₹4,900.00" as the plain number the settlement box takes: "4900.00". */
export const plainRupees = (shown) => shown.replace(/[₹,]/g, "");

/** Opens a bill page from Inpatient bills by IP number or UHID (the search is a POST; nothing is typed in the address). */
export async function openIpBill(page, ipNoOrUhid, patientName) {
  await go(page, "Inpatient bills");
  await page.getByLabel("Show").getByText("All", { exact: true }).click(); // the default list is the stays in the ward
  await page.getByLabel("Find by IP number or UHID").fill(ipNoOrUhid);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: `Open the bill of ${patientName}` }).click();
  await expect(page.getByRole("heading", { name: /^Inpatient bill IP-/ })).toBeVisible();
}

/** The IP number in a row of text ("IP-2627-000012"). */
export const ipOfRow = async (row) => /IP-\d{4}-\d{6}/.exec(await row.innerText())[0];

/** The patient named in a chart page's heading. */
export async function chartPatient(page) {
  const heading = page.getByRole("heading", { name: /^Chart of / });
  await expect(heading).toBeVisible();
  return (await heading.innerText()).replace("Chart of ", "");
}

/** Opens a patient's chart from Inpatients by IP number (names repeat in the demo data), then the named tab. Returns the patient's name. */
export async function openChartByIp(page, ipNo, tab) {
  await go(page, "Inpatients");
  await page.getByLabel("Find by IP number, UHID or name").fill(ipNo);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("row").filter({ hasText: ipNo }).getByRole("link", { name: "Chart" }).click();
  const name = await chartPatient(page);
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
  return name;
}

/** A ward nurse's way to a chart (her menu has no Inpatients list): the Discharges board's "Open chart" of a patient advised for discharge, or Left today. */
export async function openChartFromBoard(page, ipNo, tab, segment) {
  await openDischarges(page, segment);
  await page.getByRole("table", { name: "Discharges" }).getByRole("row").filter({ hasText: ipNo }).getByRole("link", { name: /^Open the chart of / }).click();
  const name = await chartPatient(page);
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
  return name;
}

/** A ward nurse's way to a chart of any patient in her wards: My ward (the ward named when it is not the first), the bed's row, Chart. */
export async function openChartFromBed(page, bed, tab, ward) {
  await go(page, "My ward");
  if (ward) {
    await page.getByRole("combobox", { name: "Ward" }).click();
    await page.getByRole("option", { name: ward }).click();
  }
  await page.getByRole("row").filter({ hasText: bed }).getByRole("link", { name: "Chart" }).click();
  const name = await chartPatient(page);
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
  return name;
}

/** The Discharges board (menu Billing or Wards and beds), on the segment named. */
export async function openDischarges(page, segment) {
  await go(page, "Discharges");
  await expect(page.getByRole("heading", { name: "Discharges", exact: true })).toBeVisible();
  if (segment) await page.getByText(segment, { exact: true }).click();
  await expect(page.getByRole("table", { name: "Discharges" })).toBeVisible();
}

/** A board row by its "Ward, bed" text. */
export const boardRow = (page, wardAndBed) => page.getByRole("table", { name: "Discharges" }).getByRole("row").filter({ hasText: wardAndBed });

/** A hospital-local "YYYY-MM-DDTHH:mm" (Asia/Kolkata) the given number of minutes ago, for the datetime-local boxes of the stay-end forms. */
export function istLocal(minutesAgo = 0) {
  const t = new Date(Date.now() - minutesAgo * 60_000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(t).map((x) => [x.type, x.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** A stay-end row by the bed text ("Medical ward, M-22"), and the patient name read from it. */
export const stayEndRow = (page, wardAndBed) => page.getByRole("table", { name: "Stay ends" }).getByRole("row").filter({ hasText: wardAndBed });

/** Medical records: the IP numbers the demo seed gives MR-A to MR-G (the Medical ward M-29 to M-35, in creation order); the record page's "Ward and bed" line proves each. */
export const MR = Object.freeze({ A: ["IP-2627-000026", "M-29"], B: ["IP-2627-000027", "M-30"], C: ["IP-2627-000028", "M-31"], D: ["IP-2627-000029", "M-32"], E: ["IP-2627-000030", "M-33"], F: ["IP-2627-000031", "M-34"], G: ["IP-2627-000032", "M-35"] });

/** Opens a medical record from Charts by the case's IP number (on the tab named), and checks it is the bed the scenario names. */
export async function openRecord(page, key, tab) {
  const [ipNo, bed] = MR[key];
  await go(page, "Charts");
  await expect(page.getByRole("heading", { name: "Charts", exact: true })).toBeVisible();
  const link = page.getByRole("link", { name: new RegExp(`, ${ipNo}$`) }).and(page.locator(":visible"));
  // The tab is tried first; a record that moved (a reopened one leaves Closed) is looked for on the others.
  const tabs = page.getByRole("tab", { name: /\(\d+\)$/ });
  await expect(tabs.first()).toBeVisible();
  const order = tab ? [tab] : [];
  for (const name of ["To do", "Ready to close", "Closed", "Changed after closure", "Due for review"]) if (!order.includes(name)) order.push(name);
  for (const name of order) {
    const chosen = page.getByRole("tab", { name: new RegExp(`^${name} \\(`) });
    await chosen.click();
    await expect(chosen).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("table", { name: "Charts" })).toBeVisible();
    // The list shows a page of rows: Show more reads the next one.
    for (let more = 0; more < 6 && (await link.count()) === 0 && (await page.getByRole("button", { name: "Show more" }).count()) > 0; more += 1) {
      await page.getByRole("button", { name: "Show more" }).click();
      await page.waitForLoadState("networkidle");
    }
    if ((await link.count()) > 0) break;
  }
  await link.click();
  await expect(page.getByRole("heading", { name: "Medical record", exact: true })).toBeVisible();
  await expect(page.getByLabel("Stay")).toContainText(`Medical ward, ${bed}`);
}

/** Types into a code search of the Coding card and chooses the result whose button name starts with the code. */
export async function chooseCode(card, searchLabel, code, text) {
  await card.getByLabel(searchLabel, { exact: true }).fill(text ?? code);
  await card.getByRole("button", { name: new RegExp(`^Choose ${code}`) }).first().click();
}

/** The IP numbers of the packages, insurance and billing-control cases of the demo seed (the Medical ward M-36 to M-51, in creation order). */
export const CASE_IP = Object.freeze({
  PKA: "IP-2627-000033", PKB: "IP-2627-000034", INSA: "IP-2627-000035", INSB: "IP-2627-000036", INSC: "IP-2627-000037", INSD: "IP-2627-000038",
  INSE: "IP-2627-000039", INSF: "IP-2627-000040", INSG: "IP-2627-000041", PAYA: "IP-2627-000042",
  CNA: "IP-2627-000043", CNB: "IP-2627-000044", CNC: "IP-2627-000045", CND: "IP-2627-000046", IBA: "IP-2627-000047", NBA: "IP-2627-000048",
});

/** Opens a bill page from Inpatient bills by IP number alone (the list shows every stay; the search matches one). */
export async function openBillByIp(page, ipNo) {
  await go(page, "Inpatient bills");
  await page.getByLabel("Show").getByText("All", { exact: true }).click();
  await page.getByLabel("Find by IP number or UHID").fill(ipNo);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("link", { name: /^Open the bill of / }).first().click();
  await expect(page.getByRole("heading", { name: `Inpatient bill ${ipNo}` })).toBeVisible();
}

/** Searches Insurance cases for an IP number and selects the tab that shows it; returns the case's row (the search keeps the four tabs). */
export async function searchCases(page, ipNo) {
  await go(page, "Insurance cases");
  await page.getByLabel("Find by patient name, UHID or IP number").fill(ipNo);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const tabs = page.getByRole("tab", { name: /\(\d+\)$/ });
  await expect(tabs.first()).toBeVisible();
  const withCount = page.getByRole("tab", { name: /\([1-9]\d*\)$/ });
  await expect(withCount.first()).toBeVisible();
  await withCount.first().click();
  const row = page.getByRole("table", { name: "Insurance cases" }).getByRole("row").filter({ hasText: ipNo });
  await expect(row).toHaveCount(1);
  return row;
}

/** Opens an insurance case by IP number from Insurance cases. */
export async function openCaseByIp(page, ipNo) {
  const row = await searchCases(page, ipNo);
  await row.getByRole("link", { name: /^Open the claim of / }).click();
  await expect(page.getByRole("heading", { name: `Claim ${ipNo}` })).toBeVisible();
}

/** Opens a chart from Inpatients by the patient's name, then the named tab. */
export async function openChart(page, name, tab) {
  await go(page, "Inpatients");
  await page.getByLabel("Find by IP number, UHID or name").fill(name);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("row").filter({ hasText: name }).first().getByRole("link", { name: "Chart" }).click();
  await chartPatient(page);
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
}

/** Nurse path by name: My ward (ward chosen when named), the patient's row, Chart. */
export async function openChartFromWard(page, name, tab, ward) {
  await go(page, "My ward");
  if (ward) {
    await page.getByRole("combobox", { name: "Ward" }).click();
    await page.getByRole("option", { name: ward }).click();
  }
  await page.getByRole("row").filter({ hasText: name }).first().getByRole("link", { name: "Chart" }).click();
  await chartPatient(page);
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
}

/** Chooses an option of a Mantine select (a combobox) inside a page, dialog or card; index picks the nth option when no text is given. */
export async function pick(scope, label, optionText, index = 0) {
  const page = typeof scope.page === "function" ? scope.page() : scope;
  await scope.getByRole("combobox", { name: label }).click();
  const options = page.getByRole("option");
  if (optionText) await page.getByRole("option", { name: optionText, exact: true }).click();
  else await options.nth(index).click();
}

/** The hospital's date yesterday (Asia/Kolkata) as YYYY-MM-DD, for the midnight census job. */
export function hospitalYesterday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - 86_400_000));
}

/** After a send that may ask for the password again ("Confirm it is you"): answers it when asked, then expects the success text. */
export async function expectSentOrReauth(page, successText) {
  const sent = page.getByText(successText);
  const again = page.getByRole("dialog", { name: "Confirm it is you" });
  await Promise.race([sent.waitFor(), again.waitFor()]);
  if (await again.isVisible()) {
    await again.getByLabel("Your password").fill(password());
    await again.getByRole("button", { name: "Confirm", exact: true }).click();
  }
  await expect(sent).toBeVisible();
}

/** The number of a request (RL-2627-000001) in the row of the Releases table that names an IP number. */
export async function releaseNumberOf(page, ipNo) {
  const row = page.getByRole("table", { name: "Release requests" }).getByRole("row").filter({ hasText: ipNo });
  return /RL-\d{4}-\d{6}/.exec(await row.innerText())[0];
}
