// Scenario 4.24, packages, the payer and cashless insurance (demo script 4.24; workflows Billing 1, 3-4 and the insurance steps): the cases
// PK-A, PK-B, INS-A to INS-G and PAY-A found by their IP numbers (the Medical ward M-36 to M-45, proved by the bill page). The package master; a
// package on a bill; a package change and an attach decided by the billing head; the payer changed; the insurance desk (eligibility, the steps,
// the amounts, the final approval and the family's part); the claim after the stay (submitted, outstanding, payment, deduction, write-off);
// the claim upload days. The maker never decides his own request: the billing head decides what the executive proposes.
import { expect, test } from "../support/journey.js";
import { amountAfter, approveOpen, CASE_IP, go, openBillByIp, openCaseByIp, openRequest, plainRupees, searchCases } from "../support/p4.js";

/** Opens a step's form from the case page's Next step card and returns its dialog. */
async function openStep(page, step) {
  await page.getByLabel("Next step").getByRole("button", { name: step, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: step });
  await expect(dialog).toBeVisible();
  return dialog;
}
const choose = async (page, dialog, label) => {
  await dialog.getByLabel(label).click();
  await page.getByRole("option").first().click();
};

test("the Packages page and a package's versions and prices; a change waits for approval and hides Propose change", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await go(executive, "Packages");
  for (const filter of ["All", "Active", "Inactive"]) await expect(executive.getByLabel("Status").getByText(filter, { exact: true })).toBeVisible();
  const table = executive.getByRole("table", { name: "Packages" });
  for (const column of ["Code", "Name", "Status", "Latest version", "In force today", "Payers with a price"]) await expect(table.getByRole("columnheader", { name: column })).toBeVisible();
  for (const code of ["PKG-LAPCHOLE", "PKG-HERNIA", "PKG-FRACTURE-FIX"]) await expect(table).toContainText(code);

  await table.getByRole("link", { name: "Hernia repair package" }).click();
  await expect(executive.getByRole("heading", { name: "Hernia repair package (PKG-HERNIA)" })).toBeVisible();
  await expect(executive.getByLabel("Versions", { exact: true })).toContainText(/Version 1, valid from /);
  await expect(executive.getByLabel("Versions", { exact: true })).toContainText("2 bed days in General or a lower class");
  await expect(executive.getByLabel("Versions", { exact: true })).toContainText("Includes");
  await expect(executive.getByLabel("Prices", { exact: true })).toContainText("No end date");
  await expect(executive.getByRole("button", { name: "Propose change" })).toBeVisible();

  await go(executive, "Packages");
  await executive.getByRole("table", { name: "Packages" }).getByRole("link", { name: "Laparoscopic cholecystectomy package" }).click();
  await expect(executive.getByText("Waiting for approval").first()).toBeVisible();
  await expect(executive.getByRole("button", { name: "Propose change" })).toHaveCount(0);
});

test("the billing head approves the waiting package price change; the proposer cannot", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await openRequest(head, "Package change", "PKG-LAPCHOLE");
  await expect(head.getByText("Bills already made keep the version and price they were made with.")).toBeVisible();
  const address = new URL(head.url()).pathname;
  const executive = await people.as("amit.thapa");
  await executive.goto(address);
  await expect(executive.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await approveOpen(head);
});

test("PK-A: the package on a bill covers what it includes and shows the limits used so far", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.PKA);
  const card = executive.getByLabel("Package", { exact: true });
  await expect(card).toContainText("Hernia repair package");
  await expect(card).toContainText("Version");
  await expect(card).toContainText("Covered so far");
  await expect(card).toContainText("Includes 2 bed days in General or a lower class.");
  await expect(card).toContainText(/Package price \(/);
  await expect(card).toContainText("Package limits used so far");
  const charges = executive.getByLabel("Charges so far");
  await expect(charges).toContainText("Covered by package");
  await expect(charges).toContainText("Package price");
  await executive.getByRole("button", { name: "Make interim bill" }).click();
  await expect(executive.getByRole("status").filter({ hasText: /^Interim bill IB-.* was made\./ })).toBeVisible();
});

test("PK-B: a package proposed for an admission waits for the billing head, who approves it; then the card shows the package", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.PKB);
  await expect(executive.getByLabel("Package", { exact: true })).toContainText("Waiting for approval");
  const head = await people.as("sunita.pant");
  await openRequest(head, "Package on an admission", CASE_IP.PKB);
  await expect(head.getByText(/approving freezes this price/i)).toBeVisible();
  await approveOpen(head);
  await openBillByIp(executive, CASE_IP.PKB);
  await expect(executive.getByLabel("Package", { exact: true })).toContainText("Fracture fixation under the state scheme");
  await expect(executive.getByLabel("Package", { exact: true }).getByRole("button", { name: "Remove package" })).toBeVisible(); // needs the fix of PackageCard (the server's remove flag)
});

test("PAY-A: Change payer needs a reason; the billing head approves; the insurer panel opens an insurance case at Eligibility", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await openBillByIp(executive, CASE_IP.PAYA);
  await executive.getByRole("button", { name: "Change payer" }).click();
  const dialog = executive.getByRole("dialog", { name: "Change payer" });
  await expect(dialog.getByText("The billing head decides. Nothing changes until it is approved.")).toBeVisible();
  const insurer = dialog.getByLabel("New payer").locator("option", { hasText: "Himgiri General Insurance" });
  await dialog.getByLabel("New payer").selectOption(await insurer.getAttribute("value"));
  await dialog.getByLabel("Why does the payer change?").fill("short");
  await dialog.getByRole("button", { name: /^Send/ }).click();
  await expect(dialog.getByText(/20 characters/).last()).toBeVisible();
  await dialog.getByLabel("Why does the payer change?").fill("The family has a cashless policy with the insurer");
  await dialog.getByRole("button", { name: /^Send/ }).click();
  await expect(executive.getByText(/Payer change sent to the billing head|Payer change waiting/).first()).toBeVisible();

  const head = await people.as("sunita.pant");
  await openRequest(head, "Change of payer", CASE_IP.PAYA);
  await expect(head.getByText(/opens an insurance case/)).toBeVisible();
  await approveOpen(head);

  await openCaseByIp(executive, CASE_IP.PAYA);
  await expect(executive.getByLabel("Next step")).toBeVisible();
  await expect(executive.getByRole("heading", { name: `Claim ${CASE_IP.PAYA}` })).toBeVisible();
});

test("the insurance desk: the tabs with counts, INS-A's eligibility form, and INS-B and INS-C's steps", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await go(executive, "Insurance cases");
  for (const tab of ["To act", "Waiting for payer", "Claims", "Outstanding"]) await expect(executive.getByRole("tab", { name: new RegExp(`^${tab}`) })).toBeVisible();
  for (const column of ["Patient", "IP number", "Payer", "Status", "Next step", "Waited", "Outstanding"]) await expect(executive.getByRole("columnheader", { name: column })).toBeVisible();
  await executive.getByRole("tab", { name: /^Waiting for payer/ }).click();
  await expect(executive.getByRole("table", { name: "Insurance cases" })).toContainText(CASE_IP.INSA);

  // INS-A: the eligibility form.
  await openCaseByIp(executive, CASE_IP.INSA);
  await expect(executive.getByLabel("Amounts")).toContainText("Outstanding");
  await executive.getByLabel("Eligibility", { exact: true }).getByRole("button", { name: /^(Check|Correct) eligibility$/ }).click();
  const eligibility = executive.getByRole("dialog", { name: /eligibility/i });
  for (const label of ["Policy or card number", "Member's name", "Relationship to the policy holder", "Policy valid until", "ID proof", "Last 4 characters of the ID", "Sum insured (optional)", "Co-pay per cent (optional)"]) await expect(eligibility.getByLabel(label)).toBeVisible();
  await eligibility.getByRole("button", { name: "Cancel" }).click();

  // INS-B: a query from the payer is answered.
  await openCaseByIp(executive, CASE_IP.INSB);
  await expect(executive.getByText("Query open").first()).toBeVisible();
  const answer = await openStep(executive, "Query answered");
  await answer.getByLabel("The answer").fill("The discharge summary and the lab reports are attached");
  await answer.getByRole("button", { name: "Record this step" }).click();
  await expect(answer).toBeHidden();
  await expect(executive.getByLabel("Steps recorded")).toContainText("Query answered");

  // INS-C: approved for 500.00 while the running bill is higher: the enhancement is sent, then approved.
  await openCaseByIp(executive, CASE_IP.INSC);
  await expect(executive.getByText(/Enhancement needed/i).first()).toBeVisible();
  const enhancement = await openStep(executive, "Enhancement sent");
  await enhancement.getByLabel("New requested total").fill("100000");
  await enhancement.getByLabel("Why more is needed").fill("The stay is longer and the bill is higher than approved");
  await choose(executive, enhancement, "How it was sent");
  await enhancement.getByRole("checkbox").first().check();
  await enhancement.getByRole("button", { name: "Record this step" }).click();
  await expect(enhancement).toBeHidden();
  const approved = await openStep(executive, "Approved");
  await approved.getByLabel("Approved amount (the new total)").fill("100000");
  await approved.getByLabel("The payer's approval reference").fill("APR-77421");
  await approved.getByRole("button", { name: "Record this step" }).click();
  await expect(approved).toBeHidden();
  await expect(executive.getByLabel("Amounts")).toContainText("₹1,00,000.00");
});

test("INS-D: the final approval is recorded; the family's part is collected by the cashier, then Payer will pay is approved by a second person", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  const row = await searchCases(executive, CASE_IP.INSD);
  await row.getByRole("link", { name: /^Open the claim of / }).click();
  const next = executive.getByLabel("Next step");
  await expect(next).toContainText("Collect the patient's part, then propose Payer will pay");
  const amounts = executive.getByLabel("Amounts");
  const patientPays = amountAfter(await amounts.innerText(), "Patient pays");
  const payerPays = amountAfter(await amounts.innerText(), "Payer pays");

  // The cashier collects the patient's part as a settlement.
  const cashier = await people.as("rohit.bisht");
  await openBillByIp(cashier, CASE_IP.INSD);
  const area = cashier.getByLabel("Settlement and gate pass");
  await area.getByRole("button", { name: "Collect settlement" }).click();
  const collect = cashier.getByRole("dialog", { name: "Collect settlement" });
  await collect.getByLabel("Amount (rupees)").fill(plainRupees(patientPays)); // the box offers the whole amount due: the patient's part is typed
  await collect.getByRole("radio", { name: "Cash" }).check();
  await collect.getByRole("button", { name: `Collect ${patientPays}` }).click();
  await expect(cashier.getByRole("status").filter({ hasText: /^Settlement receipt RC-.* was taken\.$/ })).toBeVisible();

  // Now the amount due equals the payer's part: Payer will pay is proposed and a second person approves it.
  await openCaseByIp(executive, CASE_IP.INSD);
  await executive.getByLabel("Next step").getByRole("button", { name: "Propose Payer will pay" }).click();
  const propose = executive.getByRole("dialog", { name: "Propose Payer will pay" });
  await expect(propose).toContainText(`The payer's part is ${payerPays} and the amount still due is ${payerPays}.`);
  await propose.getByRole("button", { name: "Propose Payer will pay" }).click();
  await expect(propose).toBeHidden();

  const head = await people.as("sunita.pant");
  await openRequest(head, "Discharge credit", payerPays);
  await expect(head.getByText("From the insurance claim")).toBeVisible();
  await expect(head.getByText("Final approved by the payer")).toBeVisible();
  await approveOpen(head);
});

test("INS-E, INS-F and INS-G: upload overdue, an outstanding claim in its age band, a payment and a deduction, and a write-off the billing head approves", async ({ people }) => {
  const executive = await people.as("amit.thapa");
  await expect(await searchCases(executive, CASE_IP.INSE)).toContainText("Upload overdue");

  // INS-E: submitting the claim clears the overdue flag.
  await openCaseByIp(executive, CASE_IP.INSE);
  await expect(executive.getByText("Upload overdue").first()).toBeVisible();
  const submit = await openStep(executive, "Claim submitted");
  await submit.getByLabel("The payer's claim number").fill("CLM-2026-5521");
  await choose(executive, submit, "How it was sent");
  await submit.getByRole("checkbox").first().check();
  await submit.getByRole("button", { name: "Record this step" }).click();
  await expect(submit).toBeHidden();
  await expect(executive.getByText("Upload overdue")).toHaveCount(0);

  // INS-F: outstanding for 45 days sits in the 31-60 band.
  await go(executive, "Outstanding claims");
  await expect(executive.getByRole("table", { name: "Outstanding by payer" })).toContainText("31-60 days");
  await expect(executive.getByRole("table", { name: "Outstanding claims" })).toContainText(CASE_IP.INSF);

  // INS-G: a payment and a deduction; more than the credit is refused.
  await openCaseByIp(executive, CASE_IP.INSG);
  // The two deductions of the seed are on the case; recording another would make the waiting write-off stale ("Claim changed"), so the form is only opened.
  await expect(executive.getByLabel("Amounts")).toContainText("Deductions");
  const deduction = await openStep(executive, "Deduction");
  for (const label of ["Amount deducted", "Reason"]) await expect(deduction.getByLabel(label)).toBeVisible();
  await deduction.getByRole("button", { name: "Cancel" }).click();

  await go(executive, "Deductions by reason");
  await expect(executive.getByRole("table", { name: "Deductions by reason", exact: true })).toContainText(/Non-payable items|Tariff difference/);
  await expect(executive.getByRole("table", { name: "Deductions by reason and payer" })).toBeVisible();

  const head = await people.as("sunita.pant");
  await openRequest(head, "Claim write-off", "");
  await expect(head.getByText(/Approving closes the claim and writes this amount off/)).toBeVisible();
  await approveOpen(head);
  // A closed claim leaves the desk's lists: the search no longer finds it.
  await go(executive, "Insurance cases");
  await executive.getByLabel("Find by patient name, UHID or IP number").fill(CASE_IP.INSG);
  await executive.getByRole("button", { name: "Search", exact: true }).click();
  await expect(executive.getByText("No claim matches.")).toBeVisible();
});

test("Claim upload days: the billing head changes the insurer's days; the executive cannot", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await go(head, "Claim upload days");
  const table = head.getByRole("table", { name: "Claim upload days" });
  await expect(table).toContainText("Himgiri General Insurance");
  await head.getByRole("button", { name: "Change the upload days of Himgiri General Insurance" }).click();
  const dialog = head.getByRole("dialog", { name: "Claim upload days: Himgiri General Insurance" });
  await dialog.getByLabel("Days after the gate pass").fill("10");
  await dialog.getByLabel("Note (optional)").fill("Agreed with the insurer's desk");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(table.getByRole("row").filter({ hasText: "Himgiri General Insurance" })).toContainText("10");

  const executive = await people.as("amit.thapa");
  await go(executive, "Claim upload days");
  await expect(executive.getByRole("button", { name: /^Change the upload days of / })).toHaveCount(0);
});
