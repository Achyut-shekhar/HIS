// One patient's whole walk-in visit, through the real screens and the real
// roles, in the order of the hospital's workflow (docs/workflows.md, Front
// office and OPD steps 2-11, and Billing 2, 5, 7), each person at their own
// computer (a browser context each):
//  - front office registers the patient (step 2) and starts a cash visit (3);
//  - the cashier opens a session and collects the fee: the receipt and the token (3, 4);
//  - the OPD nurse records vitals, one of them out of range (5);
//  - the doctor calls the patient in, reviews allergies, writes and signs the
//    note with an ICD-10 diagnosis (6), orders a test (7: it creates its
//    charge), writes and signs an e-prescription (8), records a follow-up
//    outcome (9) and finishes;
//  - front office finds the patient on Follow-ups for that date (9);
//  - the pharmacist has recorded a goods receipt first (Pharmacy 4); after the
//    doctor, the cashier collects the test from Orders due (10, Billing 7), the
//    pharmacist prepares the dispense (stock taken from the batch), the cashier
//    collects the medicines from Medicines due, the pharmacist hands them over (10);
//  - the OPD bill shows the charges and the receipts, and nothing is due (Billing 2).
// It makes its own patient, so it runs once per database (not with --repeat-each).
// Nothing typed about the patient reaches an address.
import { addDays, hospitalDate } from "@his/shared/dates";
import { expect, test } from "@playwright/test";
import { OPD, SERVICES, USERS, WALK_IN } from "../support/data.js";
import { logIn, logInElsewhere, navigate, urlPath, watchAddresses } from "../support/journey.js";
import {
  DOCTOR,
  banner,
  callInAndOpenConsultation,
  chooseOutcome,
  collectFee,
  escapeRegExp,
  openSession,
  placeOrder,
  readReceipt,
  recordOutOfRangeVitals,
  reviewAllergiesAsNone,
  rs,
  saveOutcome,
  signNoteWithDiagnosis,
  startVisit,
  toCashier,
} from "../support/opd-flow.js";

const FEE = OPD.services.newVisit;
const TEST = SERVICES.creatinine;
// Stock: one batch of 100 tablets in strips of 10 at Rs 30.00 a strip. 1 tablet three times a day for
// 3 days is 9 tablets: floor(9 x 3000 / 10) = 2700 paise.
const BATCH = { no: "E2EPARA01", packSize: "10", quantity: "100", mrp: "30.00", cost: "20.00" };
const MEDICINES_TEXT = "27.00";
const money = (text) => rs(text);

test("a walk-in patient's whole OPD visit, from registration to the bill with nothing due", async ({ page: clerk, browser }) => {
  test.setTimeout(420_000);
  const p = WALK_IN;
  const today = hospitalDate();
  const followUpDate = addDays(today, 7);
  const addresses = [clerk];
  const typed = [p.mobile, p.fullName, ...p.fullName.split(" "), p.birthText];
  const watch = (page) => {
    const w = watchAddresses(page, typed);
    addresses.push(w);
    return w;
  };
  const clerkAddresses = watchAddresses(clerk, typed);

  // 0. Pharmacy: the pharmacist records the goods receipt that the dispense will take stock from.
  const pharmacist = await logInElsewhere(browser, USERS.pharmacist);
  const pharmacistAddresses = watch(pharmacist);
  await navigate(pharmacist, "Goods receipt");
  await expect(pharmacist).toHaveURL(urlPath("/pharmacy/goods-receipts"));
  await pharmacist.getByRole("combobox", { name: "Vendor" }).click();
  await pharmacist.getByRole("option", { name: "Doon Pharma Distributors" }).click();
  await pharmacist.getByLabel("Invoice number").fill("E2E-INV-0001");
  await pharmacist.getByLabel("Invoice date").fill(today);
  await pharmacist.getByLabel("Find a drug to add").fill("paracetamol 500");
  await pharmacist.getByRole("button", { name: "Search drugs" }).click();
  await pharmacist.getByRole("list", { name: "Drugs found" }).getByRole("button", { name: /^Add Paracetamol 500 mg/ }).click();
  const receiptLine = pharmacist.getByRole("listitem", { name: /^Receipt line: Paracetamol 500 mg/ });
  await receiptLine.getByLabel("Batch number").fill(BATCH.no);
  await receiptLine.getByLabel("Expiry date").fill(addDays(today, 500));
  await receiptLine.getByLabel("Pack size (units)").fill(BATCH.packSize);
  await receiptLine.getByLabel("Quantity (units)").fill(BATCH.quantity);
  await receiptLine.getByLabel("MRP per pack (rupees)").fill(BATCH.mrp);
  await receiptLine.getByLabel("Cost per pack (rupees)").fill(BATCH.cost);
  await pharmacist.getByRole("button", { name: "Save goods receipt" }).click();
  await expect(pharmacist.getByRole("status").filter({ hasText: "Goods receipt saved" })).toBeVisible();
  await expect(pharmacist.getByRole("table", { name: "Goods receipts" })).toContainText("E2E-INV-0001");
  await navigate(pharmacist, "Stock");
  await pharmacist.getByLabel("Search by drug name or code").fill("PARA-500");
  await pharmacist.getByRole("button", { name: "Search", exact: true }).click();
  const stockRow = pharmacist.getByRole("table", { name: "Stock" }).getByRole("row").filter({ hasText: BATCH.no });
  await expect(stockRow.getByRole("cell").nth(1), "On hand").toHaveText(BATCH.quantity); // exactly 100

  // 1. Front office registers the patient (step 2) and starts a cash visit (step 3).
  await logIn(clerk, USERS.clerk);
  await navigate(clerk, "Register a patient");
  await expect(clerk).toHaveURL(urlPath("/patients/new"));
  const form = clerk.getByRole("form", { name: "Register a patient" });
  await form.getByLabel("Full name").fill(p.fullName);
  await form.getByLabel(p.sexLabel).check();
  await form.getByLabel("Age or date of birth").fill(p.birthText);
  await form.getByLabel("Mobile", { exact: true }).fill(p.mobile);
  await form.getByLabel("City or village").fill(p.cityOrVillage);
  await form.getByLabel("PIN code").fill(p.pinCode);
  await form.getByLabel("PIN code").press("Control+Enter");
  await expect(clerk).toHaveURL(urlPath("/patients/{id}"));
  await expect(clerk.getByRole("status").filter({ hasText: "Read the UHID back to the patient." })).toBeVisible();
  await expect(banner(clerk)).toContainText(p.fullName);
  clerkAddresses.check("after registering");
  const visit = await startVisit(clerk);
  expect(visit.status).toBe("REGISTERED");
  expect(visit.fee, "front office receives no amount").toEqual({ status: "DUE" });
  await expect(clerk.getByText("Fee due", { exact: true })).toBeVisible();

  // 2. The cashier: a session, the fee, the receipt and the token.
  const cashier = await logInElsewhere(browser, USERS.cashier);
  const cashierAddresses = watch(cashier);
  await openSession(cashier);
  const fee = await collectFee(cashier, p, FEE.cashText);
  const tokenNo = fee.tokenNo;
  await expect(cashier.getByLabel("Receipt slip")).toContainText(`${FEE.name} (${money(FEE.cashText)})`);
  await expect(cashier.getByRole("status").filter({ hasText: "Payment taken" })).toContainText(`(token ${tokenNo}), and send the patient to ${DOCTOR}.`);
  cashierAddresses.check("after the fee");

  // 3. The OPD nurse records vitals, the pulse and the temperature out of range (step 5).
  const nurse = await logInElsewhere(browser, USERS.nurse);
  const nurseAddresses = watch(nurse);
  await recordOutOfRangeVitals(nurse, p);
  nurseAddresses.check("after vitals");

  // 4. The doctor: queue (the out-of-range flag), call in, allergies, note, order, prescription, outcome, finish (steps 6-9).
  const doctor = await logInElsewhere(browser, USERS.doctor);
  const doctorAddresses = watch(doctor);
  await navigate(doctor, "My queue");
  await expect(doctor.getByRole("table", { name: "Waiting", exact: true }).getByRole("row").filter({ hasText: p.fullName })).toContainText("Out of range");
  await callInAndOpenConsultation(doctor, p, tokenNo);
  await expect(doctor.getByText(/38\.3/)).toBeVisible();
  // FO6: orders are refused until the allergy list is reviewed.
  const ordersPanel = doctor.getByLabel("Orders", { exact: true });
  await expect(ordersPanel.getByText("Review the allergy list before ordering")).toBeVisible();
  await expect(ordersPanel.getByRole("button", { name: "Place orders" })).toBeDisabled();
  await reviewAllergiesAsNone(doctor);
  await signNoteWithDiagnosis(doctor);
  await expect(doctor.getByText("Version 1", { exact: true })).toBeVisible();

  // Step 7: the order, which creates its charge. The doctor sees no price.
  const placed = await placeOrder(doctor, TEST);
  await expect(placed).not.toContainText(TEST.cashText);

  // Step 8: the e-prescription, one drug from the formulary, checked and signed.
  const rx = doctor.getByLabel("Prescription", { exact: true });
  await rx.getByLabel("Search the formulary").fill("paracetamol 500");
  await rx.getByRole("list", { name: "Formulary search results" }).getByRole("button", { name: /^Add Paracetamol 500 mg/ }).click();
  const line = rx.getByRole("listitem", { name: /^Prescription line: Paracetamol 500 mg/ });
  await line.getByLabel(/^Frequency for/).selectOption("TDS");
  await line.getByLabel(/^Days for/).fill("3");
  await line.getByLabel(/^Instructions for/).fill("after food");
  await rx.getByRole("button", { name: "Check", exact: true }).click();
  await expect(line).toContainText("Allergy: no match");
  await expect(line).toContainText("Dose: in range");
  await rx.getByRole("button", { name: "Sign and send" }).click();
  await expect(rx.getByRole("list", { name: "Prescriptions" })).toContainText(/Paracetamol 500 mg.*1 tablet by mouth three times a day for 3 days/);
  await expect(rx.getByRole("list", { name: "Prescriptions" }).getByText("Signed", { exact: true })).toBeVisible();

  // Step 9: the outcome (a follow-up in seven days); finishing needs it.
  const outcome = await chooseOutcome(doctor, "Follow-up with a date");
  await outcome.getByLabel("Follow-up date").fill(followUpDate);
  await saveOutcome(outcome);
  await doctor.getByRole("button", { name: "Finish visit" }).click();
  await expect(doctor.getByText("Finished", { exact: true })).toBeVisible();
  doctorAddresses.check("after the consultation");

  // Front office: the patient is on Follow-ups for that date, the doctor's, with no reason or diagnosis.
  await navigate(clerk, "Follow-ups");
  await expect(clerk).toHaveURL(urlPath("/opd/follow-ups"));
  await clerk.getByLabel("Date").fill(followUpDate);
  const followUp = clerk.getByRole("table", { name: "Follow-ups" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(followUp).toContainText(DOCTOR);
  await expect(clerk.getByRole("main")).not.toContainText("J06");
  clerkAddresses.check("on Follow-ups");

  // 5. The cashier collects the test from Orders due (step 10; Billing 7).
  await toCashier(cashier);
  await cashier.getByLabel("Filter orders by name or UHID").fill(p.fullName);
  const orderRow = cashier.getByRole("table", { name: "Orders due" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(orderRow).toContainText(`${TEST.name} (${money(TEST.cashText)})`);
  await expect(orderRow).toContainText(money(TEST.cashText));
  await orderRow.getByRole("button", { name: `Collect orders from ${p.fullName}` }).click();
  const collectOrders = cashier.getByRole("dialog", { name: "Collect for tests and procedures" });
  await expect(collectOrders.getByLabel("Total to collect")).toHaveText(money(TEST.cashText));
  await collectOrders.getByRole("button", { name: `Collect ${money(TEST.cashText)}` }).click();
  await expect(cashier.getByRole("status").filter({ hasText: "Payment taken" })).toContainText("Print the receipt for the tests and procedures.");
  const orders = await readReceipt(cashier, p, TEST.cashText);
  await expect(cashier.getByLabel("Receipt slip")).toContainText(`${TEST.name} (${money(TEST.cashText)})`);
  expect(orders.receiptNo).not.toBe(fee.receiptNo);

  // 6. The pharmacist prepares the dispense: stock taken from the goods receipt's batch.
  await navigate(pharmacist, "Prescriptions");
  await expect(pharmacist).toHaveURL(urlPath("/pharmacy/prescriptions"));
  const rxRow = pharmacist.getByRole("table", { name: "Today's prescriptions" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(rxRow).toContainText(DOCTOR);
  await rxRow.getByRole("link", { name: `Dispense prescription of ${p.fullName}` }).click();
  await expect(pharmacist).toHaveURL(urlPath("/pharmacy/prescriptions/{id}/dispense"));
  const dispenseLine = pharmacist.getByRole("listitem", { name: /^Line: Paracetamol 500 mg/ });
  await expect(dispenseLine).toContainText(new RegExp(`On hand: ${BATCH.quantity}(?!\\d)`));
  await expect(dispenseLine.getByLabel(/^Quantity of/)).toHaveValue("9");
  await pharmacist.getByRole("button", { name: "Prepare", exact: true }).click();
  await expect(pharmacist).toHaveURL(urlPath("/pharmacy/dispenses/{id}"));
  const medicines = pharmacist.getByRole("table", { name: "Medicines" });
  await expect(medicines).toContainText(`${BATCH.no}, expires`);
  await expect(medicines).toContainText("(9)");
  await expect(pharmacist.getByLabel("Total amount")).toHaveText(money(MEDICINES_TEXT));
  await expect(pharmacist.getByText("Prepared", { exact: true })).toBeVisible();
  await expect(pharmacist.getByText("Payment due", { exact: true })).toBeVisible();
  await expect(pharmacist.getByRole("button", { name: "Hand over" })).toBeDisabled();
  const dispenseUrl = pharmacist.url();

  // 7. The cashier collects the medicines from Medicines due.
  await toCashier(cashier);
  await cashier.getByLabel("Filter medicines by name or UHID").fill(p.fullName);
  const medicinesRow = cashier.getByRole("table", { name: "Medicines due" }).getByRole("row").filter({ hasText: p.fullName });
  await expect(medicinesRow).toContainText(money(MEDICINES_TEXT));
  await medicinesRow.getByRole("button", { name: `Collect medicines from ${p.fullName}` }).click();
  const collectMedicines = cashier.getByRole("dialog");
  await expect(collectMedicines.getByLabel("Total to collect")).toHaveText(money(MEDICINES_TEXT));
  await collectMedicines.getByRole("button", { name: `Collect ${money(MEDICINES_TEXT)}` }).click();
  await expect(cashier.getByRole("status").filter({ hasText: "Payment taken" })).toContainText("Print the receipt for the medicines.");
  const medicinesReceipt = await readReceipt(cashier, p, MEDICINES_TEXT);
  expect(new Set([fee.receiptNo, orders.receiptNo, medicinesReceipt.receiptNo]).size, "three receipts, three numbers").toBe(3);
  const medicinesReceiptUrl = cashier.url();
  cashierAddresses.check("after the medicines");

  // 8. The pharmacist hands the paid medicines over.
  await pharmacist.goto(dispenseUrl);
  await expect(pharmacist.getByText("Paid", { exact: true })).toBeVisible();
  await pharmacist.getByRole("button", { name: "Hand over" }).click();
  await expect(pharmacist.getByText("Handed over", { exact: true }).first()).toBeVisible();
  await expect(pharmacist.getByRole("button", { name: "Hand over" })).toHaveCount(0);
  await navigate(pharmacist, "To hand over");
  const toHandOver = pharmacist.getByRole("table", { name: "Dispenses to hand over" });
  await expect(toHandOver.or(pharmacist.getByText("No dispense is waiting to be handed over."))).toBeVisible(); // settled, not loading
  await expect(toHandOver.getByRole("row").filter({ hasText: p.fullName })).toHaveCount(0);
  await navigate(pharmacist, "Stock");
  await pharmacist.getByLabel("Search by drug name or code").fill("PARA-500");
  await pharmacist.getByRole("button", { name: "Search", exact: true }).click();
  await expect(pharmacist.getByRole("table", { name: "Stock" }).getByRole("row").filter({ hasText: BATCH.no }).getByRole("cell").nth(1)).toHaveText("91");
  pharmacistAddresses.check("at the end");

  // 9. The OPD bill, opened from the receipt: both charges, both receipts, nothing due (the medicines are on their own dispense).
  await cashier.goto(medicinesReceiptUrl);
  await cashier.getByRole("link", { name: "OPD bill" }).or(cashier.getByRole("button", { name: "OPD bill" })).first().click();
  await expect(cashier).toHaveURL(urlPath("/opd/visits/{id}/bill"));
  const billPage = cashier;
  await expect(billPage.getByRole("heading", { name: "OPD bill", exact: true })).toBeVisible();
  const charges = billPage.getByRole("table", { name: "Charges" });
  const feeCharge = charges.getByRole("row").filter({ hasText: FEE.name });
  await expect(feeCharge).toContainText("Charge");
  await expect(feeCharge).toContainText(money(FEE.cashText));
  await expect(feeCharge).toContainText(fee.receiptNo);
  const testCharge = charges.getByRole("row").filter({ hasText: TEST.name });
  await expect(testCharge).toContainText(money(TEST.cashText));
  await expect(testCharge).toContainText(orders.receiptNo);
  const receipts = billPage.getByRole("table", { name: "Receipts" });
  await expect(receipts.getByRole("row")).toHaveCount(3); // the header and the two receipts of the bill
  await expect(receipts).toContainText(fee.receiptNo);
  await expect(receipts).toContainText(orders.receiptNo);
  const totals = billPage.getByLabel("Totals");
  const total = (label, text) => expect(totals.locator("div").filter({ hasText: new RegExp(`^${label}\\s*${escapeRegExp(money(text))}$`) })).toHaveCount(1);
  await total("Charged", "900.00");
  await total("Paid", "900.00");
  await total("Still due", "0.00");
  await expect(billPage.getByRole("main")).not.toContainText("Paracetamol");
  cashierAddresses.check("on the bill");

  expect(clerkAddresses.count).toBeGreaterThan(5);
  for (const w of addresses.slice(1)) w.check("at the end");
  await pharmacist.context().close();
  await cashier.context().close();
  await nurse.context().close();
  await doctor.context().close();
});

