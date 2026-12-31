// The prescription's safety checks and the pharmacy's less usual paths (docs/workflows.md,
// Front office and OPD step 8, Pharmacy 4-6), each person at their own computer, through
// the real screens, on one cash patient (Tara Panwar, FLOW_PATIENTS.pharmacy):
//  - the pharmacist records a goods receipt of cefixime (Schedule H1);
//  - the doctor records a Penicillin allergy; an amoxicillin line (dose above the range) is
//    checked: the allergy match and the dose each need a typed reason before Sign and send is
//    allowed; a second amoxicillin line is refused as a duplicate; cefixime (no dose rule,
//    no allergy match) is added; the signed prescription shows both reasons;
//  - (a cash visit: the cashier takes the fee first)
//  - the pharmacist bounces amoxicillin (no stock) and prepares cefixime; handing it over
//    before payment is refused by the server (payment_due); the cashier collects; hand over;
//  - the H1 register has the hand-over, the Bounces page the bounced line.
// Nothing typed about the patient reaches an address.
import { addDays, hospitalDate } from "@his/shared/dates";
import { expect, test } from "@playwright/test";
import { FLOW_PATIENTS, OPD, USERS } from "../support/data.js";
import { logInElsewhere, navigate, sendFromPage, urlPath, watchAddresses } from "../support/journey.js";
import { DOCTOR, callInAndOpenConsultation, collectFee, openPatient, openSession, readReceipt, rs, signNoteWithDiagnosis, startVisit, toCashier } from "../support/opd-flow.js";

const BATCH = { no: "E2ECEFI01", packSize: "10", quantity: "50", mrp: "100.00", cost: "60.00" };
const ALLERGY_REASON = "Tolerated amoxicillin before, senior review done";
const DOSE_REASON = "Severe infection, specialist advice";
const BOUNCE_NOTE = "No amoxicillin capsules in the store";

test("allergy, dose and duplicate checks need reasons; a bounced line, the unpaid hand-over refusal and the H1 register", async ({ browser }) => {
  test.setTimeout(420_000);
  const p = FLOW_PATIENTS.pharmacy;
  const today = hospitalDate();
  const typed = [p.mobile, p.fullName, ...p.fullName.split(" "), ALLERGY_REASON, DOSE_REASON, BOUNCE_NOTE];
  const addresses = [];
  const watch = (page) => {
    const w = watchAddresses(page, typed);
    addresses.push(w);
    return w;
  };

  // The pharmacist's goods receipt: 50 cefixime tablets.
  const pharmacist = await logInElsewhere(browser, USERS.pharmacist);
  watch(pharmacist);
  await navigate(pharmacist, "Goods receipt");
  await pharmacist.getByRole("combobox", { name: "Vendor" }).click();
  await pharmacist.getByRole("option", { name: "Doon Pharma Distributors" }).click();
  await pharmacist.getByLabel("Invoice number").fill("E2E-INV-0002");
  await pharmacist.getByLabel("Invoice date").fill(today);
  await pharmacist.getByLabel("Find a drug to add").fill("cefixime");
  await pharmacist.getByRole("button", { name: "Search drugs" }).click();
  await pharmacist.getByRole("list", { name: "Drugs found" }).getByRole("button", { name: /^Add Cefixime 200 mg/ }).click();
  const receiptLine = pharmacist.getByRole("listitem", { name: /^Receipt line: Cefixime 200 mg/ });
  await receiptLine.getByLabel("Batch number").fill(BATCH.no);
  await receiptLine.getByLabel("Expiry date").fill(addDays(today, 500));
  await receiptLine.getByLabel("Pack size (units)").fill(BATCH.packSize);
  await receiptLine.getByLabel("Quantity (units)").fill(BATCH.quantity);
  await receiptLine.getByLabel("MRP per pack (rupees)").fill(BATCH.mrp);
  await receiptLine.getByLabel("Cost per pack (rupees)").fill(BATCH.cost);
  await pharmacist.getByRole("button", { name: "Save goods receipt" }).click();
  await expect(pharmacist.getByRole("status").filter({ hasText: "Goods receipt saved" })).toBeVisible();

  // Front office: a cash visit (the medicines of a panel patient are billed to the panel, so they have no payment to wait for);
  // the cashier takes the fee and gives the token.
  const clerk = await logInElsewhere(browser, USERS.clerk);
  watch(clerk);
  await openPatient(clerk, p);
  const visit = await startVisit(clerk);
  expect(visit.status).toBe("REGISTERED");
  await clerk.context().close();
  const cashier = await logInElsewhere(browser, USERS.cashier);
  watch(cashier);
  await openSession(cashier);
  const fee = await collectFee(cashier, p, OPD.services.newVisit.cashText);

  // The doctor: a Penicillin allergy, reviewed; the note; the prescription.
  const doctor = await logInElsewhere(browser, USERS.doctor);
  watch(doctor);
  await callInAndOpenConsultation(doctor, p, fee.tokenNo);
  await doctor.getByRole("button", { name: "Add allergy" }).click();
  const addAllergy = doctor.getByRole("dialog", { name: "Add allergy" });
  await addAllergy.getByLabel("Substance").fill("Penicillin");
  await addAllergy.getByRole("radio", { name: "Severe", exact: true }).check();
  await addAllergy.getByRole("button", { name: "Add allergy" }).click();
  await expect(addAllergy).toHaveCount(0);
  await expect(doctor.getByRole("table", { name: "Allergy list" })).toContainText("Penicillin");
  await doctor.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(doctor.getByRole("button", { name: "Reviewed", exact: true })).toBeVisible();
  await signNoteWithDiagnosis(doctor, { complaints: "Sore throat for 4 days" });

  const rx = doctor.getByLabel("Prescription", { exact: true });
  const addDrug = async (query, nameRe) => {
    await rx.getByLabel("Search the formulary").fill(query);
    await rx.getByRole("list", { name: "Formulary search results" }).getByRole("button", { name: nameRe }).click();
  };
  const lineOf = (nameRe) => rx.getByRole("listitem", { name: nameRe });
  const fillLine = async (line, { dose, frequency, days }) => {
    await line.getByLabel(/^Dose for/).fill(dose);
    await line.getByLabel(/^Frequency for/).selectOption(frequency);
    await line.getByLabel(/^Days for/).fill(days);
  };

  await addDrug("amoxicillin 500", /^Add Amoxicillin 500 mg/);
  const amox = lineOf(/^Prescription line: Amoxicillin 500 mg/);
  await fillLine(amox, { dose: "3", frequency: "TDS", days: "3" }); // 3 capsules three times a day: above 2 a dose and 6 a day

  // The same generic again (the suspension) is refused as a duplicate.
  await addDrug("amoxicillin 250", /^Add Amoxicillin 250 mg/);
  const amoxSuspension = lineOf(/^Prescription line: Amoxicillin 250 mg/);
  await amoxSuspension.getByLabel(/^Dose for/).fill("5");
  await amoxSuspension.getByLabel(/^Frequency for/).selectOption("TDS");
  await amoxSuspension.getByLabel(/^Days for/).fill("3");
  await rx.getByRole("button", { name: "Check", exact: true }).click();
  await expect(rx.getByText(/Already prescribed: Amoxicillin/).first()).toBeVisible();
  await expect(rx.getByText("Remove the duplicate line: the same drug cannot be prescribed twice.")).toBeVisible();
  await expect(rx.getByRole("button", { name: "Sign and send" })).toBeDisabled();
  await amoxSuspension.getByRole("button", { name: "Remove" }).click();
  await expect(amoxSuspension).toHaveCount(0);

  // Cefixime: no dose rule and no allergy match.
  await addDrug("cefixime", /^Add Cefixime 200 mg/);
  const cefixime = lineOf(/^Prescription line: Cefixime 200 mg/);
  await fillLine(cefixime, { dose: "1", frequency: "BD", days: "5" });
  await rx.getByRole("button", { name: "Check", exact: true }).click();
  await expect(amox).toContainText(/Allergy: matches Penicillin/);
  await expect(amox).toContainText(/Dose above the range/);
  await expect(amox).toContainText("(needs a reason)");
  await expect(cefixime).toContainText("Allergy: no match");
  await expect(cefixime).toContainText("No dose rule");

  // Neither override is allowed without its reason, in words and in the button.
  const sign = rx.getByRole("button", { name: "Sign and send" });
  await expect(sign).toBeDisabled();
  await expect(rx.getByText(/Give the reason for prescribing Amoxicillin 500 mg.* despite the allergy\./)).toBeVisible();
  await expect(rx.getByText(/Give the reason for the dose of Amoxicillin 500 mg.* outside the range\./)).toBeVisible();
  await amox.getByLabel(/^Reason for the allergy match on/).fill(ALLERGY_REASON);
  await expect(sign).toBeDisabled(); // the dose still needs its reason
  await amox.getByLabel(/^Reason for the dose outside the range on/).fill(DOSE_REASON);
  await expect(sign).toBeEnabled();
  await sign.click();
  const signed = rx.getByRole("list", { name: "Prescriptions" });
  await expect(signed.getByText("Signed", { exact: true })).toBeVisible();
  await expect(signed).toContainText(`Allergy match overridden: ${ALLERGY_REASON}`);
  await expect(signed).toContainText(`Dose outside the range, overridden: ${DOSE_REASON}`);
  await expect(signed).toContainText("No dose rule");

  // The pharmacist bounces amoxicillin (no stock) and prepares the cefixime.
  await navigate(pharmacist, "Prescriptions");
  const rxRow = pharmacist.getByRole("table", { name: "Today's prescriptions" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(rxRow).toContainText(DOCTOR);
  await rxRow.getByRole("link", { name: `Dispense prescription of ${p.fullName}` }).click();
  await expect(pharmacist).toHaveURL(urlPath("/pharmacy/prescriptions/{id}/dispense"));
  const amoxDispense = pharmacist.getByRole("listitem", { name: /^Line: Amoxicillin 500 mg/ });
  await amoxDispense.getByLabel("Bounce this line").check();
  await pharmacist.getByRole("combobox", { name: /^Reason for bouncing Amoxicillin 500 mg/ }).click();
  await pharmacist.getByRole("option", { name: "Out of stock" }).click();
  await amoxDispense.getByLabel(/^Note for Amoxicillin 500 mg.* \(optional\)/).fill(BOUNCE_NOTE);
  const cefDispense = pharmacist.getByRole("listitem", { name: /^Line: Cefixime 200 mg/ });
  await expect(cefDispense).toContainText("Schedule H1");
  await expect(cefDispense.getByLabel(/^Quantity of/)).toHaveValue("10"); // 1 tablet twice a day for 5 days
  await pharmacist.getByRole("button", { name: "Prepare", exact: true }).click();
  await expect(pharmacist).toHaveURL(urlPath("/pharmacy/dispenses/{id}"));
  await expect(pharmacist.getByLabel("Total amount")).toHaveText(rs("100.00")); // 10 tablets of a pack of 10 at Rs 100.00
  await expect(pharmacist.getByLabel("Bounced lines")).toContainText("Out of stock");
  await expect(pharmacist.getByText("Payment due", { exact: true })).toBeVisible();
  const dispenseId = new URL(pharmacist.url()).pathname.split("/").at(-1);

  // Handing over before payment is refused by the server, not only by the disabled button.
  const version = await pharmacist.evaluate(async (id) => (await (await fetch(`/api/v1/pharmacy/dispenses/${id}`, { credentials: "same-origin" })).json()).dispense.version, dispenseId);
  expect(await sendFromPage(pharmacist, "POST", `/pharmacy/dispenses/${dispenseId}/hand-over`, { version })).toEqual({ status: 409, code: "payment_due" });

  // The cashier collects the medicines; the pharmacist hands over.
  await toCashier(cashier);
  await cashier.getByLabel("Filter medicines by name or UHID").fill(p.fullName);
  const medicinesRow = cashier.getByRole("table", { name: "Medicines due" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(medicinesRow).toContainText(rs("100.00"));
  await medicinesRow.getByRole("button", { name: `Collect medicines from ${p.fullName}` }).click();
  await cashier.getByRole("dialog").getByRole("button", { name: `Collect ${rs("100.00")}` }).click();
  await readReceipt(cashier, p, "100.00");

  await pharmacist.reload();
  await expect(pharmacist.getByText("Paid", { exact: true })).toBeVisible();
  await pharmacist.getByRole("button", { name: "Hand over" }).click();
  await expect(pharmacist.getByText("Handed over", { exact: true }).first()).toBeVisible();

  // The H1 register has the cefixime hand-over; the Bounces page has the bounced amoxicillin.
  await navigate(pharmacist, "H1 register");
  const h1 = pharmacist.getByRole("table", { name: "H1 register" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(h1).toContainText("Cefixime 200 mg");
  await expect(h1).toContainText(BATCH.no);
  await expect(h1.getByRole("cell").nth(5)).toHaveText("10");
  await expect(h1).toContainText(DOCTOR);
  await navigate(pharmacist, "Bounces");
  // The list names the drug, the reason and the prescriber (not the patient's name, only the UHID).
  const bounced = pharmacist.getByRole("table", { name: "Bounces" }).getByRole("row").filter({ hasText: "Amoxicillin 500 mg" });
  await expect(bounced).toHaveCount(1);
  await expect(bounced).toContainText("Out of stock");
  await expect(bounced).toContainText(DOCTOR);

  for (const w of addresses) w.check("at the end");
  for (const page of [pharmacist, doctor, cashier]) await page.context().close();
});
