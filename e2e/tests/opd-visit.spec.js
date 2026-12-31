// The OPD visit (docs/decisions/0006-opd-visit-fee-token-queue.md, section 7 "E2E"),
// each person at their own computer (a browser context each), through the
// real screens:
// 1. Front office (kavita.rawat) reads the OPD queues, finds a cash patient by
//    mobile and starts a new OPD visit with Dr Anil Joshi in Medicine, paid
//    in cash: the visit page says "Fee due", without a token and without an
//    amount (front office never sees a price: not on the screen, not in the
//    API's answer).
// 2. The cashier (rohit.bisht) opens a session if none is open, finds the
//    visit under Fees due and collects the amount shown, in cash: the receipt
//    carries this financial year's number (RC-2627-...) and the token, the
//    session counts one more cash receipt and that much more cash expected,
//    and the fee is no longer due. Front office sees the visit waiting with
//    that token, and the fee paid (still no amount).
// 3. The doctor (anil.joshi) sees the patient waiting in My queue with that
//    token, calls them in and finishes.
// 4. Front office's OPD queues show the doctor's counts: one more finished.
// 5. A panel patient's visit gets its token at once, the next one of the day
//    (tokens are gap-free per doctor and day); it never waits under Fees due
//    and joins the doctor's queue.
// Robust to repeats in one run (--repeat-each=3, one database): each repeat
// has its own cash and panel patient (OPD.patients, by repeatEachIndex), the
// cashier's session may be open already, and the doctor's queue keeps the
// earlier repeats' patients, so counts are read first and compared after.
// Nothing typed about a patient, and no panel reference, reaches an address.
import { financialYearLabel, hospitalDate } from "@his/shared/dates";
import { expect, test } from "@playwright/test";
import { OPD, USERS } from "../support/data.js";
import { headerSearch, logIn, logInElsewhere, navigate, urlPath, watchAddresses } from "../support/journey.js";

/** Dr Anil Joshi's staff record carries the login's display name. */
const DOCTOR = USERS.doctor.displayName;
const CONSULTATION = OPD.services.newVisit;
const COUNTER = "OPD counter E2E";
/** How the queue screens show a wait: "-", "4 min", "1 h 5 min". */
const WAIT = /^(-|\d+ min|\d+ h( \d+ min)?)$/;

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const banner = (page) => page.getByLabel("Patient", { exact: true });

/** Alt+S, the mobile, Enter: the search lists the patient; opens their record. */
async function openPatient(page, p) {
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
 * From the patient's record: New OPD visit, Medicine, Dr Anil Joshi, New,
 * the general consultation, and the payer (Cash, or the panel with
 * `reference`); Create visit. Returns the visit as the API answered it, once
 * the visit's page shows.
 */
async function startVisit(page, { panelReference = null } = {}) {
  await page.getByRole("link", { name: "New OPD visit" }).click();
  await expect(page).toHaveURL(urlPath("/patients/{id}/visits/new"));
  await expect(page.getByRole("heading", { name: "New OPD visit", exact: true })).toBeVisible();
  await page.getByLabel("Department").selectOption({ label: OPD.departmentName });
  await page.getByLabel("Doctor").selectOption({ label: DOCTOR });
  await page.getByRole("radio", { name: "New", exact: true }).check();
  await page.getByLabel("Consultation").selectOption({ label: CONSULTATION.name });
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

/** Dr Anil Joshi's row on the OPD queues screen. */
const doctorRow = (page) => page.getByRole("table", { name: "OPD queues" }).getByRole("row").filter({ hasText: DOCTOR });

/** Opens OPD queues and reads Dr Anil Joshi's counts (all 0 before their first token of the day). */
async function readQueueCounts(page) {
  await navigate(page, "OPD queues");
  await expect(page).toHaveURL(urlPath("/opd/queues"));
  await expect(page.getByRole("heading", { name: "OPD queues", exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "OPD queues" }).or(page.getByText("No OPD visit with a token today yet.", { exact: true }))).toBeVisible();
  if ((await doctorRow(page).count()) === 0) return { waiting: 0, withDoctor: 0, finished: 0 };
  const cells = doctorRow(page).getByRole("cell");
  const at = async (i) => Number(await cells.nth(i).innerText());
  return { waiting: await at(2), withDoctor: await at(3), finished: await at(4) };
}

/** Opens OPD queues and waits for Dr Anil Joshi's row to show these counts. */
async function expectQueueCounts(page, { waiting, withDoctor, finished }) {
  await navigate(page, "OPD queues");
  await expect(page).toHaveURL(urlPath("/opd/queues"));
  await expect(doctorRow(page).getByRole("cell")).toHaveText([DOCTOR, OPD.departmentName, String(waiting), String(withDoctor), String(finished), WAIT, "0", "0"]);
}

/** The whole paise an amount on screen shows ("Rs 1,500.00" -> 150000). */
const paiseOf = (text) => Number(text.replace(/\D/g, ""));

test.describe("OPD visit", () => {
  test("a cash visit is paid at the cashier and seen by the doctor; a panel visit gets its token at once", async ({ page: clerk, browser }, testInfo) => {
    const index = testInfo.repeatEachIndex;
    const p = OPD.patients.cash[index];
    const q = OPD.patients.panel[index];
    if (!p || !q) throw new Error(`The e2e seed has ${OPD.patients.cash.length} cash and panel patients: run this journey with --repeat-each up to that`);
    const panelReference = `E2E-AUTH-${index + 1}`;
    const typed = [p.mobile, p.fullName, ...p.fullName.split(" "), q.mobile, q.fullName, ...q.fullName.split(" "), panelReference];
    const clerkAddresses = watchAddresses(clerk, typed);

    // 1. Front office: the queues as they are, then the cash patient's new visit.
    await logIn(clerk, USERS.clerk);
    const before = await readQueueCounts(clerk);
    await openPatient(clerk, p);
    const patientUrl = clerk.url();
    const cashVisit = await startVisit(clerk);
    const visitUrl = clerk.url();
    expect(cashVisit.status).toBe("REGISTERED");
    expect(cashVisit.token).toBeNull();
    expect(cashVisit.fee, "front office receives no amount").toEqual({ status: "DUE" });
    await expect(clerk.getByRole("status").filter({ hasText: "Visit created" })).toContainText("Send the patient to the cashier to pay the consultation fee.");
    await expect(clerk.getByText("Fee due", { exact: true })).toBeVisible();
    await expect(clerk.getByText("Due at the cashier", { exact: true })).toBeVisible();
    await expect(clerk.getByText("Not given yet", { exact: true })).toBeVisible();
    await expect(clerk.getByRole("button", { name: "Print token" })).toHaveCount(0);
    await expect(clerk.getByText(/^Amount/)).toHaveCount(0);
    await expect(clerk.getByRole("main")).not.toContainText(CONSULTATION.cashText);
    clerkAddresses.check("on the new cash visit");

    // 2. The cashier: a session (opened unless one is open), the fee due, collected in cash.
    const cashier = await logInElsewhere(browser, USERS.cashier);
    const cashierAddresses = watchAddresses(cashier, typed);
    await navigate(cashier, "Cashier");
    await expect(cashier).toHaveURL(urlPath("/billing/cashier"));
    await expect(cashier.getByRole("heading", { name: "Cashier", exact: true })).toBeVisible();
    const openForm = cashier.getByRole("heading", { name: "Open your session", exact: true });
    const sessionOpen = cashier.getByRole("heading", { name: /^Session open: / });
    await expect(openForm.or(sessionOpen)).toBeVisible();
    if (await openForm.isVisible()) {
      await cashier.getByLabel("Counter name").fill(COUNTER);
      await cashier.getByLabel("Opening cash (rupees)").fill("500");
      await cashier.getByRole("button", { name: "Open session", exact: true }).click();
    }
    await expect(sessionOpen).toBeVisible();
    const taken = cashier.getByLabel("Taken in this session");
    const cashCount = taken.getByText(/^Cash \(\d+\)$/);
    const expectedCash = taken.locator("div").filter({ hasText: "Expected cash in the drawer" });
    const cashBefore = { count: Number((await cashCount.innerText()).replace(/\D/g, "")), expectedPaise: paiseOf(await expectedCash.innerText()) };

    await cashier.getByLabel("Filter by name or UHID").fill(p.fullName);
    const due = cashier.getByRole("table", { name: "Fees due" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(due).toContainText(DOCTOR);
    await expect(due).toContainText(CONSULTATION.name);
    await expect(due.getByRole("cell").nth(4)).toHaveText(new RegExp(`${escapeRegExp(CONSULTATION.cashText)}$`));
    await due.getByRole("button", { name: `Collect from ${p.fullName}` }).click();
    const collect = cashier.getByRole("dialog", { name: "Collect the fee" });
    await expect(collect).toContainText(p.fullName);
    await expect(collect.getByLabel("Amount due")).toHaveText(new RegExp(`${escapeRegExp(CONSULTATION.cashText)}$`));
    await expect(collect.getByRole("radio", { name: "Cash", exact: true })).toBeChecked();
    await collect.getByRole("button", { name: new RegExp(`^Collect \\D*${escapeRegExp(CONSULTATION.cashText)}$`) }).click();

    // The receipt, with this financial year's number, and the token issued with it.
    await expect(cashier).toHaveURL(urlPath("/billing/cashier/receipts/{id}"));
    await expect(cashier.getByRole("navigation", { name: "Breadcrumb" }).getByText("Receipt", { exact: true })).toBeVisible();
    const receipt = cashier.getByLabel("Receipt slip");
    await expect(receipt.getByRole("heading", { name: "Receipt", exact: true })).toBeVisible();
    await expect(receipt).toContainText(new RegExp(`RC-${financialYearLabel(hospitalDate())}-\\d{6}`));
    await expect(receipt).toContainText(p.fullName);
    await expect(receipt).toContainText(`${CONSULTATION.name} (`);
    await expect(receipt).toContainText(CONSULTATION.cashText);
    await expect(receipt).toContainText("Rupees Five Hundred Only");
    await expect(receipt).toContainText(USERS.cashier.displayName);
    const tokenSlip = cashier.getByLabel("Token slip");
    await expect(tokenSlip).toContainText(p.fullName);
    await expect(tokenSlip).toContainText(DOCTOR);
    const tokenNo = Number(await tokenSlip.getByLabel("Token number").innerText());
    expect(Number.isSafeInteger(tokenNo) && tokenNo >= 1, "a token number from 1").toBe(true);
    await expect(cashier.getByRole("status").filter({ hasText: "Payment taken" })).toContainText(`(token ${tokenNo}), and send the patient to ${DOCTOR}.`);
    await expect(cashier.getByRole("button", { name: "Print receipt" })).toBeVisible();
    await expect(cashier.getByRole("button", { name: "Print token" })).toBeVisible();

    // Back at the counter: one more cash receipt, that much more cash expected, and the fee no longer due.
    await cashier.getByRole("link", { name: "Back to fees due" }).click();
    await expect(cashier).toHaveURL(urlPath("/billing/cashier"));
    await expect(taken.getByText(`Cash (${cashBefore.count + 1})`, { exact: true })).toBeVisible();
    await expect.poll(async () => paiseOf(await expectedCash.innerText())).toBe(cashBefore.expectedPaise + CONSULTATION.cashPaise);
    await expect(cashier.getByRole("table", { name: "Fees due" }).or(cashier.getByText("No fee is due now.", { exact: true }))).toBeVisible();
    await expect(cashier.getByRole("button", { name: `Collect from ${p.fullName}` })).toHaveCount(0);
    cashierAddresses.check("after collecting the fee");

    // Front office: the visit is waiting with that token, the fee paid, still no amount.
    await clerk.goto(patientUrl);
    const visitRow = clerk.getByRole("table", { name: "Visits" }).getByRole("row").filter({ hasText: DOCTOR });
    await expect(visitRow).toContainText("Waiting");
    await expect(visitRow.getByRole("cell").nth(4)).toHaveText(String(tokenNo));
    await visitRow.getByRole("link", { name: new RegExp(`^Open the visit of .+ to ${escapeRegExp(DOCTOR)}$`) }).click();
    await expect(clerk).toHaveURL(visitUrl);
    await expect(clerk.getByText("Waiting", { exact: true })).toBeVisible();
    await expect(clerk.getByText("Paid", { exact: true })).toBeVisible();
    await expect(clerk.getByLabel("Token slip").getByLabel("Token number")).toHaveText(String(tokenNo));
    await expect(clerk.getByRole("button", { name: "Print token" })).toBeVisible();
    await expect(clerk.getByText(/^Amount/)).toHaveCount(0);
    await expect(clerk.getByRole("main")).not.toContainText(CONSULTATION.cashText);

    // 3. The doctor: the patient waits with that token; call in, then finish.
    const doctor = await logInElsewhere(browser, USERS.doctor);
    await navigate(doctor, "My queue");
    await expect(doctor).toHaveURL(urlPath("/opd/queue"));
    await expect(doctor.getByRole("heading", { name: "My queue", exact: true })).toBeVisible();
    const waitingRow = doctor.getByRole("table", { name: "Waiting", exact: true }).getByRole("row").filter({ hasText: p.fullName });
    await expect(waitingRow.getByRole("cell").first()).toHaveText(String(tokenNo));
    await expect(waitingRow).toContainText(`${CONSULTATION.name} (New)`);
    await waitingRow.getByRole("button", { name: `Call in token ${tokenNo}`, exact: true }).click();
    const withYouRow = doctor.getByRole("table", { name: "With you", exact: true }).getByRole("row").filter({ hasText: p.fullName });
    await expect(withYouRow.getByRole("cell").first()).toHaveText(String(tokenNo));
    await expect(waitingRow).toHaveCount(0);
    await withYouRow.getByRole("link", { name: "Consultation" }).click();
    await expect(doctor).toHaveURL(urlPath("/opd/visits/{id}/consultation"));
    await doctor.getByRole("button", { name: "No known allergies" }).click();
    const nkDialog = doctor.getByRole("dialog");
    await nkDialog.getByRole("button").last().click();
    await expect(nkDialog).toHaveCount(0);
    await doctor.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(doctor.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
    await doctor.getByLabel("Search ICD-10 diagnoses").fill("J06");
    await doctor.getByRole("list", { name: "ICD-10 search results" }).getByRole("button", { name: "Add" }).first().click();
    await doctor.getByRole("button", { name: "Sign note" }).click();
    await expect(doctor.getByRole("button", { name: "Amend note" })).toBeVisible();
    // Slice 7 (decision 0010): a visit is finished only after its outcome is saved.
    const outcomePanel = doctor.getByLabel("Outcome", { exact: true });
    await outcomePanel.getByRole("radio", { name: "No follow-up needed" }).check();
    await outcomePanel.getByRole("button", { name: "Save outcome" }).click();
    await expect(outcomePanel.getByText("Outcome saved", { exact: true })).toBeVisible();
    await navigate(doctor, "My queue");
    await withYouRow.getByRole("button", { name: `Finish token ${tokenNo}`, exact: true }).click();
    const finishedRow = doctor.getByRole("table", { name: "Finished today", exact: true }).getByRole("row").filter({ hasText: p.fullName });
    await expect(finishedRow.getByRole("cell").first()).toHaveText(String(tokenNo));
    await expect(withYouRow).toHaveCount(0);

    // 4. Front office: the doctor's queue counts one more finished, the rest as before.
    await expectQueueCounts(clerk, { ...before, finished: before.finished + 1 });
    clerkAddresses.check("after the cash visit");

    // 5. A panel visit: the token at once, the next of the day; never under Fees due; in the doctor's queue.
    await openPatient(clerk, q);
    const panelVisit = await startVisit(clerk, { panelReference });
    expect(panelVisit.status).toBe("WAITING");
    expect(panelVisit.fee, "front office receives no amount").toEqual({ status: "PANEL" });
    expect(panelVisit.token?.no, "the doctor's next token of the day").toBe(tokenNo + 1);
    const panelToken = String(tokenNo + 1);
    await expect(clerk.getByRole("status").filter({ hasText: "Visit created" })).toContainText(`Token ${panelToken}. Print the token and send the patient to ${DOCTOR}.`);
    await expect(clerk.getByText("Waiting", { exact: true })).toBeVisible();
    await expect(clerk.getByText("Billed to the panel", { exact: true })).toBeVisible();
    await expect(clerk.getByText(`Panel: ${OPD.panel.name} (reference ${panelReference})`, { exact: true })).toBeVisible();
    await expect(clerk.getByLabel("Token slip").getByLabel("Token number")).toHaveText(panelToken);
    await expect(clerk.getByRole("button", { name: "Print token" })).toBeVisible();
    await expect(clerk.getByRole("main")).not.toContainText(CONSULTATION.panelText);
    clerkAddresses.check("on the panel visit");

    await cashier.reload();
    await expect(sessionOpen).toBeVisible();
    await cashier.getByLabel("Filter by name or UHID").fill(q.fullName);
    await expect(cashier.getByText("No fee due matches the filter.", { exact: true }).or(cashier.getByText("No fee is due now.", { exact: true }))).toBeVisible();
    await expect(cashier.getByRole("button", { name: `Collect from ${q.fullName}` })).toHaveCount(0);
    cashierAddresses.check("with the panel patient's name in the filter");

    await doctor.reload();
    const panelRow = doctor.getByRole("table", { name: "Waiting", exact: true }).getByRole("row").filter({ hasText: q.fullName });
    await expect(panelRow.getByRole("cell").first()).toHaveText(panelToken);
    await expect(panelRow.getByRole("button", { name: `Call in token ${panelToken}`, exact: true })).toBeVisible();

    await expectQueueCounts(clerk, { ...before, waiting: before.waiting + 1, finished: before.finished + 1 });
    clerkAddresses.check("at the end");
    expect(clerkAddresses.count).toBeGreaterThan(5);

    await cashier.context().close();
    await doctor.context().close();
  });
});
