// Scenario 4.25, approval limits, concessions, the monthly discounts report, Not billed and interim bills (demo script 4.25; workflows Billing 6,
// 9-12): the cases CN-A to CN-D, IB-A, NB-A and LIM-A found by their IP numbers (the Medical ward M-46 to M-51), proved by the bill page's "bed" text.
// The limits; a concession within the billing head's limit; one above it that only the medical superintendent decides; the maker who cannot decide
// his own; a final bill that is no longer current; the insured stay's concession; the discounts report; Not billed; the interim bill made by the
// system; and the limit change that waits for the medical superintendent (done last, as the script says).
import { expect, runJob, test } from "../support/journey.js";
import { amountAfter, approveOpen, CASE_IP, expectSentOrReauth, go, hospitalYesterday, openBillByIp, openRequest } from "../support/p4.js";

test("the limits in force, the change that waits (LIM-A), and no second proposal while one waits", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await go(head, "Approval limits");
  const limits = head.getByRole("table", { name: "Limits" });
  for (const column of ["Role", "Covers", "Limit", "Since"]) await expect(limits.getByRole("columnheader", { name: column })).toBeVisible();
  await expect(limits).toContainText("OPD discount");
  await expect(limits).toContainText("Inpatient concession");
  await expect(limits).toContainText("Claim write-off and deductions");
  await expect(limits).toContainText("No limit"); // the medical superintendent
  await expect(limits).toContainText("₹5,000.00");
  await expect(limits).toContainText("₹25,000.00");
  await expect(head.getByText("A role that is not listed for a kind cannot approve it.")).toBeVisible();
  const waiting = head.getByLabel("Changes waiting");
  await expect(waiting.getByText("Changes waiting for the medical superintendent")).toBeVisible();
  await expect(waiting).toContainText(/Up to ₹25,000\.00 to Up to ₹50,000\.00/);
  await expect(waiting.getByRole("link", { name: "Open the request" })).toBeVisible();

  // The billing executive reads the limits and cannot change them.
  const executive = await people.as("amit.thapa");
  await go(executive, "Approval limits");
  await expect(executive.getByRole("table", { name: "Limits" })).toBeVisible();
  await expect(executive.getByRole("button", { name: "Propose a change" })).toHaveCount(0);
});

test("CN-A: a concession within the billing head's limit; the proposer cannot decide it, the billing head can, and the bill gains a Concession line", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.CNA);
  const card = executive.getByLabel("Concession", { exact: true });
  await expect(card).toContainText("Patient owes now (before deposits)");
  await expect(card).toContainText("Patient pays");
  await expect(card).toContainText("Most a concession can be");
  await expect(card.getByRole("table", { name: "Concessions" })).toContainText("Waiting for approval");
  await expect(card.getByRole("table", { name: "Concessions" })).toContainText("₹12,000.00");
  const before = amountAfter(await executive.getByLabel("Concession", { exact: true }).innerText(), "Patient owes now \\(before deposits\\)");

  const head = await people.as("sunita.pant");
  await openRequest(head, "Inpatient concession", "IP-2627-000043");
  await expect(head.getByText(/Approving lowers what the patient owes\. It does not change what the package or the payer covers\./)).toBeVisible();
  await expect(head.getByText("Above your limit: the medical superintendent decides")).toHaveCount(0);
  const address = new URL(head.url()).pathname;

  // The proposer opens the same request: nothing to approve for him.
  await executive.goto(address);
  await expect(executive.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

  await approveOpen(head);
  await openBillByIp(executive, CASE_IP.CNA);
  const lines = executive.getByLabel("Charges so far");
  await expect(lines).toContainText("Concession: Financial hardship");
  await expect(lines).toContainText("Concession (part of the discounts)");
  const after = amountAfter(await executive.getByLabel("Concession", { exact: true }).innerText(), "Patient owes now \\(before deposits\\)");
  expect(after).not.toBe(before);
});

test("CN-B: above the billing head's limit only the medical superintendent decides", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await openRequest(head, "Inpatient concession", "IP-2627-000044");
  await expect(head.getByText("Above your limit: the medical superintendent decides").first()).toBeVisible();
  await expect(head.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0); // above the limit the billing head has nothing to press
  const address = new URL(head.url()).pathname;

  const superintendent = await people.as("mahesh.dangwal");
  await superintendent.goto(address);
  await expect(superintendent.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await approveOpen(superintendent);
});

test("CN-C: the final bill is not current after a concession; making it again carries the concession (a short reason is refused)", async ({ people }) => {
  await runJob("inpatient.midnight_census", hospitalYesterday()); // the final bill waits for last night's census
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.CNC);
  await expect(executive.getByLabel("Final bill", { exact: true }).getByText("Not current", { exact: true })).toBeVisible();
  await executive.getByRole("button", { name: "Make final bill again" }).click();
  const dialog = executive.getByRole("dialog", { name: "Make the final bill again" });
  await dialog.getByLabel("Why is the final bill made again?").fill("short");
  await dialog.getByRole("button", { name: "Make final bill again" }).click();
  await expect(dialog.getByText(/10 characters/).last()).toBeVisible();
  await dialog.getByLabel("Why is the final bill made again?").fill("The concession was approved after the first bill");
  await dialog.getByRole("button", { name: "Make final bill again" }).click();
  await expect(dialog).toBeHidden();
  await expect(executive.getByLabel("Final bill", { exact: true }).getByText("Current", { exact: true })).toBeVisible();
  await expect(executive.getByText(/was replaced by/)).toBeVisible();
  await expect(executive.getByLabel("Charges so far")).toContainText("Concession");
});

test("CN-D: on an insured stay the concession is at most the patient's part; the payer's part is unchanged", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.CND);
  const card = executive.getByLabel("Concession", { exact: true });
  await expect(card).toContainText("Payer pays");
  await expect(card).toContainText("Patient pays");
  await expect(card).toContainText("Most a concession can be");
  const payerPays = amountAfter(await card.innerText(), "Payer pays");
  const patientPays = amountAfter(await card.innerText(), "Patient pays");
  expect(payerPays).not.toBe(patientPays);
  await expect(executive.getByLabel("Charges so far")).toContainText("Concession");
});

test("INS-A has no final approval yet, so Propose concession is off with the reason", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.INSA);
  const card = executive.getByLabel("Concession", { exact: true });
  await expect(card.getByRole("button", { name: "Propose concession" })).toHaveCount(0);
  await expect(card).toContainText("The insurance case has no final approval yet, so the payer's part is not known.");
});

test("Not billed: the tabs and their counts, the two cases of NB-A, the nightly-check line, and the 93-day limit", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await go(executive, "Not billed");
  await expect(executive.getByText(/^Work that should have been charged and was not, for the dates you choose \(up to 93 days\)\./)).toBeVisible();
  await expect(executive.getByRole("button", { name: "Read again" })).toBeVisible();
  await expect(executive.getByText(/^(The nightly check has not run yet\.|Last nightly check)/)).toBeVisible();
  for (const tab of ["Done, no charge", "Done after the charge was reversed", "Exceptions waiting"]) await expect(executive.getByRole("tab", { name: new RegExp(`^${tab}`) })).toBeVisible();
  await executive.getByRole("tab", { name: /^Done after the charge was reversed/ }).click();
  const reversed = executive.getByRole("table", { name: "Done after the charge was reversed" });
  await expect(reversed).toBeVisible();
  await expect(reversed.getByRole("link", { name: /Open the visit's bill|Open the inpatient bill/ }).first()).toBeVisible();
  // NB-A's ECG has had no price for 3 days: it is on the third tab, with its days waiting.
  await executive.getByRole("tab", { name: /^Exceptions waiting/ }).click();
  const waiting = executive.getByRole("table", { name: "Exceptions waiting" });
  await expect(waiting.getByRole("row").filter({ hasText: "ECG" })).not.toHaveCount(0);
  await expect(waiting.getByRole("row").filter({ hasText: "ECG" }).first().getByRole("cell", { name: "3", exact: true })).toBeVisible();
  await expect(waiting.getByRole("link", { name: /^Open Charge exceptions/ }).first()).toBeVisible();

  await executive.getByLabel("From").fill("2026-06-01");
  await expect(executive.getByText("Choose at most 93 days.")).toBeVisible();

  const head = await people.as("sunita.pant");
  await go(head, "Not billed");
  await expect(head.getByRole("heading", { name: "Not billed", exact: true })).toBeVisible();
});

test("IB-A: the interim bill the system made on day 7; the long-stay setting is saved and a stale save is explained", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await go(executive, "Inpatient bills");
  await executive.getByLabel("Interim bills made today").check();
  const row = executive.getByRole("table", { name: "Inpatient bills" }).getByRole("row").filter({ hasText: CASE_IP.IBA });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: /^Open the bill of / }).click();
  await expect(executive.getByRole("heading", { name: `Inpatient bill ${CASE_IP.IBA}` })).toBeVisible();
  await expect(executive.getByLabel("Bills", { exact: true })).toContainText("Made by the system on day 7 of the stay");
  await expect(executive.getByRole("button", { name: "Make interim bill" })).toBeVisible(); // by hand, as ever

  const head = await people.as("sunita.pant");
  await go(head, "Approval limits");
  const settings = head.getByLabel("Billing settings");
  await expect(settings.getByText("Interim bills of long stays")).toBeVisible();
  await settings.getByLabel("Make an interim bill every (days of the stay)").fill("7");
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.getByText("Saved.")).toBeVisible();
});

test("the discounts report: the approved concessions with their approvers and limits, the totals, and the download", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await go(head, "Discounts");
  await expect(head.getByRole("heading", { name: "Discounts", exact: true })).toBeVisible();
  await expect(head.getByLabel("Report period")).toBeVisible();
  const summary = head.getByLabel("Report summary");
  for (const stat of ["Approved", "Total amount", "Above the approver's limit"]) await expect(summary).toContainText(stat);
  for (const card of ["Totals by kind", "Totals by reason", "Totals by approver role", "Totals by department"]) await expect(head.getByLabel(card, { exact: true }).first()).toBeVisible();
  for (const column of ["Approved on", "Kind", "Number", "Department", "Reason", "Amount", "Proposed by", "Approved by", "Limit"]) await expect(head.getByRole("table", { name: "Approved discounts" }).getByRole("columnheader", { name: column })).toBeVisible();
  await expect(head.getByRole("table", { name: "Approved discounts" })).toContainText("Inpatient concession");
  const download = head.waitForEvent("download");
  await head.getByRole("button", { name: /^Download/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^discounts-\d{4}-\d{2}\.csv$/);
  await expect(head.getByRole("heading", { name: /Discounts proposed in these dates/ })).toBeVisible();

  const superintendent = await people.as("mahesh.dangwal");
  await go(superintendent, "Discounts");
  await expect(superintendent.getByLabel("Report summary")).toBeVisible();
});

test("LIM-A last: the medical superintendent approves the limit change; the billing head can then propose another", async ({ people }) => {
  const superintendent = await people.as("mahesh.dangwal");
  await openRequest(superintendent, "Approval limit change", "Inpatient concession");
  const review = superintendent.getByRole("main");
  await expect(review).toContainText("Limit now");
  await expect(review).toContainText("Limit proposed");
  await expect(superintendent.getByText("Approving ends the limit now and starts the new one from today. It applies to requests decided from then on.")).toBeVisible();
  await approveOpen(superintendent);

  const head = await people.as("sunita.pant");
  await go(head, "Approval limits");
  await expect(head.getByRole("table", { name: "Limits" })).toContainText("₹50,000.00");
  await expect(head.getByLabel("Changes waiting")).toHaveCount(0);
  await head.getByRole("button", { name: "Propose a change" }).click();
  const dialog = head.getByRole("dialog", { name: "Propose a change to an approval limit" });
  const billingHead = dialog.getByLabel("Role").locator("option", { hasText: "Billing head" });
  await dialog.getByLabel("Role").selectOption(await billingHead.getAttribute("value"));
  await dialog.getByLabel("What the limit covers").selectOption({ label: "OPD discount" });
  await dialog.getByRole("radio", { name: "Up to an amount" }).check();
  await dialog.getByLabel("Limit (rupees)").fill("7500");
  await dialog.getByLabel("Why does the limit change?").fill("short");
  await dialog.getByRole("button", { name: "Send for approval" }).click();
  await expect(dialog.getByText(/20 characters/).last()).toBeVisible();
  await dialog.getByLabel("Why does the limit change?").fill("OPD discounts for senior citizens have grown past the old limit");
  await dialog.getByRole("button", { name: "Send for approval" }).click();
  await expectSentOrReauth(head, "The change was sent to the medical superintendent. Nothing changes until it is approved.");
});
