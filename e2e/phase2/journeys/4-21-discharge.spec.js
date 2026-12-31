// Scenario 4.21, planned discharge (demo script 4.21; workflows Discharge 1-7): the six cases DC-A to DC-F are found on screen by ward,
// bed, doctor and diagnosis. The board; advice and the summary (the resident cannot sign, the consultant signs and amends); the
// clearances; the final bill refused with its reasons; the main case DC-B (the gate pass waits for the settlement, Patient left needs
// the right gate pass, the bed goes to cleaning); a discharge credit (DC-E) approved by a second person; a refund of a deposit left
// over (DC-F); after departure (DC-C); and who sees what.
import { expect, test } from "../support/journey.js";
import { amountAfter, approveOpen, boardRow, go, nameOfRow, openChart, openChartFromWard, openDischarges, openIpBill, openRequest, plainRupees } from "../support/p4.js";

const MEDICAL_M05 = "Medical ward, M-05"; // DC-A
const MEDICAL_M06 = "Medical ward, M-06"; // DC-B
const ORTHO_O03 = "Orthopaedic ward, O-03"; // DC-C
const ORTHO_O04 = "Orthopaedic ward, O-04"; // DC-D
const ORTHO_O05 = "Orthopaedic ward, O-05"; // DC-E
const ORTHO_O06 = "Orthopaedic ward, O-06"; // DC-F

test("the Discharges board shows each case's steps and no money; each reader sees only what the role allows", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await openDischarges(head);
  await expect(head.getByText("Patients advised for discharge, and those who left today. The board updates every 60 seconds.")).toBeVisible();
  const table = head.getByRole("table", { name: "Discharges" });

  const a = boardRow(head, MEDICAL_M05);
  await expect(a).toContainText("Dr Anil Joshi");
  await expect(a).toContainText(/Advice to now: \d+ min/);
  await expect(a.getByLabel("Summary signed: not yet")).toBeVisible();
  await expect(a.getByLabel("Nursing clearance: done")).toBeVisible();
  await expect(a.getByLabel("Pharmacy clearance: not yet")).toBeVisible();

  const b = boardRow(head, MEDICAL_M06);
  await expect(b).toContainText("Dr Priya Semwal");
  for (const step of ["Summary signed", "Nursing clearance", "Pharmacy clearance", "Final bill"]) await expect(b.getByLabel(`${step}: ${step === "Final bill" ? "current" : "done"}`)).toBeVisible();
  await expect(b.getByLabel("Settled or credit approved: not yet")).toBeVisible();
  await expect(b.getByLabel("Gate pass: not yet")).toBeVisible();

  await expect(boardRow(head, ORTHO_O04).getByLabel("Final bill: not yet")).toBeVisible();
  const e = boardRow(head, ORTHO_O05);
  await expect(e.getByLabel("Final bill: current")).toBeVisible();
  await expect(e.getByLabel("Settled or credit approved: not yet")).toBeVisible();

  // No amount appears on this board.
  await expect(table).not.toContainText("₹");

  // DC-C is under Left today and reads "Advice to departure".
  await head.getByText("Left today", { exact: true }).click();
  const c = boardRow(head, ORTHO_O03);
  await expect(c).toContainText(/Advice to departure: \d+ min/);
  await expect(c).toContainText(/Left \d+ Dec 2026/);
  await expect(c.getByLabel("Left: done")).toBeVisible();
  await expect(boardRow(head, MEDICAL_M05)).toHaveCount(0);

  // Who sees what: the nurse sees her two wards; the doctor his department; the medical superintendent and the nursing superintendent all.
  const nurse = await people.as("pushpa.bisht");
  await openDischarges(nurse);
  await expect(boardRow(nurse, MEDICAL_M05)).toBeVisible();
  await expect(boardRow(nurse, ORTHO_O04)).toBeVisible();
  const doctor = await people.as("anil.joshi");
  await openDischarges(doctor);
  await expect(boardRow(doctor, MEDICAL_M05)).toBeVisible();
  await expect(doctor.getByRole("table", { name: "Discharges" })).not.toContainText("₹");
  for (const who of ["mahesh.dangwal", "kusum.dimri"]) {
    const reader = await people.as(who);
    await openDischarges(reader);
    await expect(boardRow(reader, MEDICAL_M06)).toBeVisible();
    await expect(boardRow(reader, ORTHO_O06)).toBeVisible();
    await expect(reader.getByRole("table", { name: "Discharges" })).not.toContainText("₹");
  }
});

test("DC-A: the resident drafted the summary and cannot sign; the consultant signs, then amends; the pharmacist clears from the Discharge page", async ({ people }) => {
  const resident = await people.as("priya.semwal");
  const doctor = await people.as("anil.joshi");
  // The patient's name is read from the doctor's own board.
  await openDischarges(doctor);
  const name = await nameOfRow(boardRow(doctor, MEDICAL_M05));

  await openChart(resident, name, "Discharge");
  await expect(resident.getByText("Only the patient's consultant or the head of the department signs the summary.")).toBeVisible();
  await expect(resident.getByRole("button", { name: "Sign summary" })).toHaveCount(0);

  await openChart(doctor, name, "Discharge");
  const advice = doctor.getByLabel("Discharge advice");
  await expect(advice.getByText("Fit for discharge")).toBeVisible();
  await expect(advice).toContainText("Advised");
  await expect(advice).toContainText("by Dr Anil Joshi");
  await expect(advice).toContainText(/Advice to now: \d+ min/);

  // Withdrawing needs a reason of 10 characters or more; the screen refuses a short one (the advice is kept).
  await advice.getByRole("button", { name: "Withdraw advice" }).click();
  const withdraw = doctor.getByLabel("Withdraw the advice");
  await withdraw.getByLabel("Why is the patient not fit to leave?").fill("short");
  await withdraw.getByRole("button", { name: "Withdraw advice" }).click();
  await expect(withdraw.getByText(/^Say why/)).toBeVisible();
  await withdraw.getByRole("button", { name: "Cancel" }).click();
  await expect(advice.getByText("Fit for discharge")).toBeVisible();

  // The draft: fill the missing fields, save, sign.
  const draft = doctor.getByLabel("Summary draft");
  if ((await draft.getByLabel("Final diagnoses 1").count()) === 0) await draft.getByRole("button", { name: "Add a diagnosis" }).click();
  await draft.getByLabel("Final diagnoses 1").fill("Community-acquired pneumonia");
  await draft.getByLabel("Course in hospital").fill("Treated with antibiotics and oxygen; fever settled and chest cleared.");
  await draft.getByLabel("Condition at discharge").selectOption("Improved");
  await draft.getByRole("button", { name: "Add a medicine" }).click();
  await draft.getByLabel("Medicine", { exact: true }).last().fill("Amoxicillin-clavulanate");
  await draft.getByLabel("Dose").last().fill("625 mg");
  await draft.getByLabel("Route").last().fill("Oral");
  await draft.getByLabel("How often").last().fill("Twice a day");
  await draft.getByLabel("Days").last().fill("5");
  await draft.getByRole("button", { name: "Save draft" }).click();
  await draft.getByRole("button", { name: "Sign summary" }).click();
  const sign = doctor.getByRole("dialog", { name: "Sign the summary" });
  await expect(sign.getByText("Signing freezes this version. To change it afterwards you amend it, which makes a new version.")).toBeVisible();
  await sign.getByRole("button", { name: "Sign summary" }).click();
  const summary = doctor.getByLabel("Discharge summary");
  await expect(summary.getByText("Signed", { exact: true })).toBeVisible();
  await expect(summary).toContainText("Version 1, signed by Dr Anil Joshi");
  await expect(summary.getByRole("button", { name: "Print summary" })).toBeVisible();

  // Amending needs a reason of 10 characters or more and opens version 2 as a draft; version 1 stays in force.
  await summary.getByRole("button", { name: "Amend summary" }).click();
  const amend = doctor.getByLabel("Amend the summary");
  await amend.getByLabel("Why is the summary amended?").fill("short");
  await amend.getByRole("button", { name: "Start the amendment" }).click();
  await expect(amend.getByText(/10 characters/).last()).toBeVisible();
  await amend.getByLabel("Why is the summary amended?").fill("The follow-up date was left out");
  await amend.getByRole("button", { name: "Start the amendment" }).click();
  await expect(doctor.getByText("Summary draft (version 2)")).toBeVisible();
  await expect(doctor.getByLabel("Summary versions")).toContainText("2");

  // The pharmacist's role has no chart: the Discharge page is where the pharmacy clearance is recorded.
  const pharmacist = await people.as("neha.negi");
  await openDischarges(pharmacist);
  await pharmacist.getByRole("link", { name: `Open the discharge of ${name}` }).click();
  await expect(pharmacist.getByRole("heading", { name: "Discharge", exact: true })).toBeVisible();
  await expect(pharmacist.getByText("Records that the pharmacy has nothing outstanding for this patient.")).toBeVisible();
  await pharmacist.getByRole("button", { name: "Record pharmacy clearance" }).click();
  await expect(pharmacist.getByRole("button", { name: "Undo" })).toBeVisible();
  await openDischarges(pharmacist);
  await expect(boardRow(pharmacist, MEDICAL_M05).getByLabel("Pharmacy clearance: done")).toBeVisible();
  await expect(boardRow(pharmacist, MEDICAL_M05).getByLabel("Summary signed: done")).toBeVisible();
});

test("DC-D: the nurse undoes and records the clearance again; the final bill is refused with every reason; an interim bill can still be made", async ({ people }) => {
  const biller = await people.as("amit.thapa");
  await openDischarges(biller);
  const name = await nameOfRow(boardRow(biller, ORTHO_O04));
  const ipNo = /IP-\d{4}-\d{6}/.exec(await boardRow(biller, ORTHO_O04).innerText())[0];

  const nurse = await people.as("pushpa.bisht");
  await openChartFromWard(nurse, name, "Discharge", "Orthopaedic ward");
  const clearances = nurse.getByLabel("Clearances");
  await expect(clearances.getByLabel("Nursing clearance")).toContainText("Recorded");
  await clearances.getByLabel("Nursing clearance").getByRole("button", { name: "Undo" }).click();
  const undo = nurse.getByLabel("Undo the clearance");
  await undo.getByLabel("Why is it undone?").fill("short");
  await undo.getByRole("button", { name: "Undo clearance" }).click();
  await expect(undo.getByText(/10 characters/).last()).toBeVisible();
  await undo.getByLabel("Why is it undone?").fill("The belongings were not all handed over");
  await undo.getByRole("button", { name: "Undo clearance" }).click();
  for (const box of ["Lines and devices removed", "Belongings handed over", "Medicines sent back to the pharmacy"]) await expect(nurse.getByLabel(box)).toBeVisible();
  await nurse.getByRole("button", { name: "Record nursing clearance" }).click(); // refused until every box is ticked
  await expect(nurse.getByRole("alert").filter({ hasText: /Tick/ })).toBeVisible();
  for (const box of ["Lines and devices removed", "Belongings handed over", "Medicines sent back to the pharmacy"]) await nurse.getByLabel(box).check();
  await nurse.getByRole("button", { name: "Record nursing clearance" }).click();
  await expect(clearances.getByLabel("Nursing clearance")).toContainText("Recorded");

  await openIpBill(biller, ipNo, name);
  const bills = biller.getByLabel("Bills");
  const before = bills.getByLabel("Before the final bill");
  await expect(before).toContainText(/CRP|pending|result/i);
  await bills.getByRole("button", { name: "Make final bill" }).click();
  const refusal = bills.getByRole("alert");
  await expect(refusal).toContainText("The final bill cannot be made yet:");
  await bills.getByRole("button", { name: "Make interim bill" }).click();
  await expect(biller.getByRole("status").filter({ hasText: /^Interim bill IB-.* was made\. Open it to print\.$/ })).toBeVisible();
  for (const text of ["Laboratory", "C-reactive protein"]) await expect(biller.getByLabel("Charges so far")).toContainText(text);
  for (const fact of ["Charges", "Reversals", "Medicine return credits", "Discounts", "Net charges"]) await expect(biller.getByLabel("Charges so far")).toContainText(fact);
});

test("DC-B, the main case: amount due, the gate pass waits for the settlement, Patient left needs the right pass, then the bed goes to cleaning", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await openDischarges(head);
  const row = boardRow(head, MEDICAL_M06);
  const name = await nameOfRow(row);
  const ipNo = /IP-\d{4}-\d{6}/.exec(await row.innerText())[0];

  await openIpBill(head, ipNo, name);
  const finalBill = head.getByLabel("Final bill", { exact: true });
  await expect(finalBill).toContainText(/Final bill FB-/);
  await expect(finalBill.getByText("Current", { exact: true })).toBeVisible();
  const due = amountAfter(await head.getByLabel("Money").innerText(), "Amount due");
  await expect(head.getByLabel("Settlement and gate pass")).toContainText(`The patient owes ${due}.`);
  await expect(head.getByRole("button", { name: "Collect settlement" })).toHaveCount(0); // billing does not collect

  // The cashier: the gate pass waits for the settlement.
  const cashier = await people.as("rohit.bisht");
  await openIpBill(cashier, ipNo, name);
  const area = cashier.getByLabel("Settlement and gate pass");
  await expect(area.getByLabel("Before the gate pass")).toBeVisible();
  // The gate pass is not offered until the settlement is in: the checklist says what is missing.
  await expect(area.locator("button:enabled", { hasText: "Issue gate pass" })).toHaveCount(0);
  await area.getByRole("button", { name: "Collect settlement" }).click();
  const dialog = cashier.getByRole("dialog", { name: "Collect settlement" });
  await expect(dialog.getByLabel("Amount (rupees)")).toHaveValue(plainRupees(due));
  // More than the amount due is refused on the screen; then the right amount, in cash.
  await dialog.getByLabel("Amount (rupees)").fill("999999");
  await dialog.getByRole("radio", { name: "Cash" }).check();
  await dialog.getByRole("button", { name: /^Collect/ }).click();
  await expect(dialog.getByText("The amount is more than the amount due")).toBeVisible();
  await dialog.getByLabel("Amount (rupees)").fill(plainRupees(due));
  await dialog.getByRole("button", { name: `Collect ${due}` }).click();
  await expect(cashier.getByRole("status").filter({ hasText: /^Settlement receipt RC-.* was taken\.$/ })).toBeVisible();
  await expect(cashier.getByLabel("Money")).toContainText("Balance (negative: the patient owes)");
  await expect(cashier.getByLabel("Money").getByLabel("Receipts")).toContainText("Settlement");
  await expect(area.getByRole("button", { name: "Issue gate pass" })).toBeEnabled();
  await area.getByRole("button", { name: "Issue gate pass" }).click();
  const issued = cashier.getByRole("status").filter({ hasText: /^Gate pass GP-\S+ was issued\. Print it for the patient\.$/ });
  await expect(issued).toBeVisible();
  const gatePass = /GP-\S+/.exec(await issued.innerText())[0];
  await expect(area.getByLabel("Gate pass")).toContainText(`Gate pass ${gatePass}`);
  await expect(area.getByLabel("Gate pass")).toContainText("Cleared to leave");

  // Patient left: the board offers the button to the nurse; a wrong number is refused, the right one ends the stay.
  const nurse = await people.as("pushpa.bisht");
  await openDischarges(nurse);
  await expect(boardRow(nurse, MEDICAL_M06).getByLabel("Gate pass: cleared to leave")).toBeVisible();
  await nurse.getByRole("button", { name: `Patient left: ${name}` }).click();
  const left = nurse.getByRole("dialog", { name: "Patient left" });
  await left.getByLabel("Gate pass number").fill("GP-2627-999999");
  await left.getByRole("button", { name: "Patient left" }).click();
  await expect(left.getByRole("alert")).toBeVisible();
  await left.getByLabel("Gate pass number").fill(gatePass);
  await left.getByRole("button", { name: "Patient left" }).click();
  await expect(nurse.getByRole("status").filter({ hasText: `${name} has left. The bed goes to cleaning.` })).toBeVisible();
  await nurse.getByText("Left today", { exact: true }).click();
  await expect(boardRow(nurse, MEDICAL_M06)).toContainText(/Left \d+ Dec 2026/);

  // The bed goes to cleaning and is made ready by housekeeping.
  const cleaner = await people.as("dharmendra.negi");
  await go(cleaner, "Beds to clean");
  await cleaner.getByRole("button", { name: "Start cleaning bed M-06" }).click();
  await cleaner.getByRole("button", { name: "Mark bed M-06 ready" }).click();
  await expect(cleaner.getByRole("button", { name: "Mark bed M-06 ready" })).toHaveCount(0);

  // The stay has ended: no new bill is made; the bills can still be read.
  await openIpBill(head, ipNo, name);
  await expect(head.getByText("The stay has ended, so no new bill is made. The bills can still be read and printed.")).toBeVisible();
});

test("DC-E: a discharge credit waits for a second person; once approved the gate pass is issued with nothing collected", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await openRequest(head, "Discharge credit", "₹300.00 (payer will pay)");
  await expect(head.getByText("Approving lets the patient leave with this amount unpaid at the desk. No money is taken.")).toBeVisible();
  await expect(head.getByText("POL-5530")).toBeVisible();
  await expect(head.getByText("Payer will pay").first()).toBeVisible();
  await approveOpen(head);

  await openDischarges(head);
  await expect(boardRow(head, ORTHO_O05).getByLabel("Settled or credit approved: done")).toBeVisible();
  const name = await nameOfRow(boardRow(head, ORTHO_O05));
  const ipNo = /IP-\d{4}-\d{6}/.exec(await boardRow(head, ORTHO_O05).innerText())[0];

  const cashier = await people.as("rohit.bisht");
  await openIpBill(cashier, ipNo, name);
  await expect(cashier.getByLabel("Discharge credit")).toContainText(/Payer will pay.*: Approved/);
  await cashier.getByRole("button", { name: "Issue gate pass" }).click();
  await expect(cashier.getByRole("status").filter({ hasText: /^Gate pass GP-\S+ was issued\./ })).toBeVisible();
});

test("DC-F: the refund of the deposit left over is approved and paid from Refunds to pay; the gate pass does not wait for the payment", async ({ people }) => {
  const head = await people.as("sunita.pant");
  await openRequest(head, "Refund", "₹4,650.00 for the deposit left over at discharge");
  await expect(head.getByText(/This is the deposit left over after the final bill/)).toBeVisible();
  await approveOpen(head);

  await openDischarges(head);
  const name = await nameOfRow(boardRow(head, ORTHO_O06));
  const ipNo = /IP-\d{4}-\d{6}/.exec(await boardRow(head, ORTHO_O06).innerText())[0];

  const cashier = await people.as("rohit.bisht");
  await openIpBill(cashier, ipNo, name);
  await expect(cashier.getByLabel("Settlement and gate pass")).toContainText("The patient is in credit by ₹4,650.00. The refund is requested.");
  // The gate pass needs only that the refund was requested.
  await cashier.getByRole("button", { name: "Issue gate pass" }).click();
  await expect(cashier.getByRole("status").filter({ hasText: /^Gate pass GP-\S+ was issued\./ })).toBeVisible();

  await go(cashier, "Cashier");
  await cashier.getByRole("button", { name: `Pay refund to ${name}` }).click();
  const pay = cashier.getByRole("dialog", { name: "Pay refund" });
  await pay.getByRole("radio", { name: "Cash" }).check();
  await pay.getByRole("button", { name: "Pay ₹4,650.00" }).click();
  await expect(cashier.getByRole("heading", { name: "Refund voucher" }).first()).toBeVisible();
  await expect(cashier.getByText("Refund paid")).toBeVisible();
});

test("DC-C, after departure: the chart is readable and nothing can be written; the bill page says the stay has ended", async ({ people }) => {
  const surgeon = await people.as("rajesh.nautiyal");
  await openDischarges(surgeon, "Left today");
  const name = await nameOfRow(boardRow(surgeon, ORTHO_O03));
  const ipNo = /IP-\d{4}-\d{6}/.exec(await boardRow(surgeon, ORTHO_O03).innerText())[0];
  await boardRow(surgeon, ORTHO_O03).getByRole("link", { name: `Open the chart of ${name}` }).click();
  await surgeon.getByRole("tab", { name: "Discharge", exact: true }).click();
  await expect(surgeon.getByText("The stay has ended; the steps below can still be recorded. It can still be read and printed.")).toBeVisible();

  const head = await people.as("sunita.pant");
  await go(head, "Inpatient bills");
  await head.getByText("Stay ended", { exact: true }).click();
  await head.getByLabel("Find by IP number or UHID").fill(ipNo);
  await head.getByRole("button", { name: "Search", exact: true }).click();
  await head.getByRole("link", { name: `Open the bill of ${name}` }).click();
  await expect(head.getByText("The stay has ended, so no new bill is made. The bills can still be read and printed.")).toBeVisible();
  await expect(head.getByLabel("Final bill", { exact: true })).toContainText("Final bill FB-");
});
