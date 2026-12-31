// Scenario 4.17, the medication loop (demo script part 4.17; workflows Inpatient care 5): the doctor orders, the pharmacist verifies
// (and the second pharmacist checks a high-alert medicine), ward dispensing, the nurse scans the wristband and the label, the
// refusals (wrong patient, wrong medicine, a duplicate, a second checker who is the first one), hold, close missed, return and
// the pharmacist's check of the return. The cases are the seed's N7 (Dr Anil Joshi), N6 (Dr Priya Semwal) and N9 (Dr Rajesh Nautiyal); their names are random for
// each run, so they are found on screen by their IP numbers (casePatients).
/* global window, document -- the page.evaluate and addInitScript callbacks run in the browser */
import { expect, navigate, test, urlPath } from "../support/journey.js";
import { casePatients, confirmGive, labelCodeOf, openChartFromInpatients, openMedicinesFromMyWard, orderCard, uhidDigits } from "../support/p3.js";

let N6;
let N7;
let N9;

/** The patient's UHID as the wristband carries it, read from the row on the nurse's "Medicines due" list. */
async function uhidFromMyWard(nurse, name) {
  await navigate(nurse, "My ward");
  const row = nurse.getByRole("row", { name: new RegExp(name) }).first();
  await expect(row).toBeVisible();
  return uhidDigits(/\d{4} \d{4} \d{3}/.exec(await row.innerText())[0]);
}

test("the doctor orders a medicine: the checks, the refusal of a duplicate, and a stop before the pharmacy has seen it", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const doctor = await people.as("anil.joshi");
  await openChartFromInpatients(doctor, N7, "Medicines");
  await expect(orderCard(doctor, "Ceftriaxone")).toContainText("Waiting for the pharmacist");

  await doctor.getByRole("button", { name: "Order medicine" }).click();
  const form = doctor.getByRole("dialog", { name: "Order medicine" });
  await expect(form.getByText("Allergy review for this admission")).toBeVisible();

  // A medicine already ordered on this admission: refused at the check, nothing saved.
  await form.getByLabel("Search the formulary").fill("ceftriaxone");
  await form.getByRole("button", { name: /^Choose Ceftriaxone/ }).click();
  await form.getByRole("textbox", { name: "Dose" }).fill("1000");
  await form.getByLabel("Route").selectOption("IV");
  await form.getByLabel("How often").selectOption("OD");
  await form.getByLabel("Days").fill("5");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(form.getByText("Already ordered: stop the current order first, or use Change.")).toBeVisible();
  await expect(form.getByRole("button", { name: "Place order" })).toBeDisabled();

  // Another medicine: the Checks block, the provisional interaction badge, then the order.
  await form.getByRole("button", { name: "Choose another medicine" }).click();
  await form.getByLabel("Search the formulary").fill("calpol");
  await form.getByRole("button", { name: /^Choose Paracetamol 500 mg tablet/ }).click();
  await form.getByRole("textbox", { name: "Dose" }).fill("1");
  await form.getByLabel("Route").selectOption("ORAL");
  await form.getByLabel("How often").selectOption("BD");
  await form.getByLabel("Days").fill("2");
  await form.getByRole("button", { name: "Check" }).click();
  const checks = form.getByLabel("Checks");
  await expect(checks).toContainText("Allergy: no match");
  await expect(form.getByText("Provisional interaction list")).toBeVisible();
  await form.getByRole("button", { name: "Place order" }).click();
  await expect(form).toBeHidden();
  const calpol = orderCard(doctor, "(Calpol|Paracetamol)");
  await expect(calpol).toContainText("Waiting for the pharmacist");

  // Stopped while still pending: it never reaches the pharmacy.
  await calpol.getByRole("button", { name: /^Stop (Calpol|Paracetamol)/ }).click();
  const stop = doctor.getByRole("dialog", { name: "Stop this order?" });
  await stop.getByLabel("Why is it stopped?").fill("Ordered on the wrong day");
  await stop.getByRole("button", { name: "Stop order" }).click();
  await expect(calpol).toContainText("Stopped");
  await expect(calpol).toContainText("Ordered on the wrong day");

  const pharmacist = await people.as("neha.negi");
  await navigate(pharmacist, "Medicine orders");
  await expect(pharmacist.getByLabel(`Order of ${N7}`).filter({ hasText: /Calpol|Paracetamol/ })).toHaveCount(0);
});

test("an allergy override: the same medicine the patient is intolerant to asks for a reason", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const surgeon = await people.as("rajesh.nautiyal");
  await openChartFromInpatients(surgeon, N9, "Medicines");
  await surgeon.getByRole("button", { name: "Order medicine" }).click();
  const form = surgeon.getByRole("dialog", { name: "Order medicine" });
  await form.getByLabel("Search the formulary").fill("diclofenac");
  await form.getByRole("button", { name: /^Choose Diclofenac/ }).click();
  await form.getByRole("textbox", { name: "Dose" }).fill("1");
  await form.getByLabel("Route").selectOption("ORAL");
  await form.getByLabel("How often").selectOption("BD");
  await form.getByLabel("Days").fill("3");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(form.getByLabel("Reason for the allergy match")).toBeVisible();
  await expect(form.getByRole("button", { name: "Place order" })).toBeDisabled();
  await form.getByRole("button", { name: "Cancel" }).click();
});

test("the pharmacist verifies and dispenses; the heparin with a major interaction is rejected and the doctor sees why", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const pharmacist = await people.as("neha.negi");
  await navigate(pharmacist, "Medicine orders");
  const ceftriaxone = pharmacist.getByLabel(`Order of ${N7}`).filter({ hasText: "Ceftriaxone" });
  await expect(ceftriaxone).toContainText("No dose rule for this medicine");
  await expect(ceftriaxone).toContainText("provisional interaction list");
  await ceftriaxone.getByRole("button", { name: `Verify order of ${N7}` }).click();
  await expect(ceftriaxone).toBeHidden();

  // Heparin: the major interaction and the doctor's reason are on the card; reject it with a reason.
  const heparin = pharmacist.getByLabel(`Order of ${N9}`).filter({ hasText: "Heparin" });
  await expect(heparin).toContainText(/major interaction/i);
  await expect(heparin).toContainText("Thromboprophylaxis after the fracture");
  await heparin.getByRole("button", { name: `Reject order of ${N9}` }).click();
  const reject = pharmacist.getByRole("dialog", { name: "Reject this order?" });
  await reject.getByLabel("Why is it rejected?").fill("Bleeding risk with ibuprofen: choose one");
  await reject.getByRole("button", { name: "Reject order" }).click();
  await expect(heparin).toBeHidden();
  await pharmacist.getByRole("tab", { name: "Rejected today" }).click();
  await expect(pharmacist.getByLabel(`Order of ${N9}`).filter({ hasText: "Heparin" })).toContainText("Bleeding risk with ibuprofen: choose one");

  // Ward dispensing: the injection's quantity is entered by the pharmacist; the label carries a code.
  await navigate(pharmacist, "Ward dispensing");
  await expect(pharmacist.getByRole("table", { name: "Patients to dispense to" })).toContainText(N7);
  await pharmacist.getByRole("link", { name: `Open ward dispensing of ${N7}` }).click();
  await pharmacist.getByLabel(/^Quantity of Ceftriaxone/).fill("1");
  await pharmacist.getByRole("button", { name: "Dispense", exact: true }).click();
  await expect(pharmacist.getByRole("status").filter({ hasText: /^Dispensed \(/ })).toBeVisible();
  await expect(pharmacist.getByLabel(/^Order Ceftriaxone/).getByLabel("Lines already dispensed")).toContainText(/label\s+[A-Z0-9]{6,}/);
  await pharmacist.evaluate(() => {
    window.print = () => {
      window.__printed = document.querySelector(".his-med-label")?.innerText ?? "";
    };
  });
  await pharmacist.getByRole("button", { name: "Print labels" }).click();
  await expect.poll(() => pharmacist.evaluate(() => window.__printed)).toContain(N7);

  // The doctor's Medicines tab says why the heparin was rejected, and the ceftriaxone is verified.
  const surgeon = await people.as("rajesh.nautiyal");
  await openChartFromInpatients(surgeon, N9, "Medicines");
  await expect(orderCard(surgeon, "Heparin")).toContainText("Rejected by pharmacy: Bleeding risk with ibuprofen: choose one");

  // The narcotic register lists the morphine that was dispensed for this patient.
  await navigate(pharmacist, "Narcotic register");
  await expect(pharmacist.getByRole("table", { name: "Narcotic register" })).toContainText(N9);
  await expect(pharmacist.getByRole("table", { name: "Narcotic register" })).toContainText("Morphine");
});

test("the high-alert insulin waits for a different pharmacist; the first checker cannot approve it", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const first = await people.as("neha.negi");
  await navigate(first, "Medicine orders");
  await first.getByRole("tab", { name: /^Second checks/ }).click();
  const card = first.getByLabel(`Order of ${N7}`).filter({ hasText: "Insulin" });
  await expect(card).toContainText("Waiting for a different pharmacist to do the second check.");
  await expect(card.getByRole("link", { name: /Open second check/ })).toHaveCount(0);

  const second = await people.as("rakesh.kimothi");
  await navigate(second, "Medicine orders");
  await second.getByRole("tab", { name: /^Second checks/ }).click();
  const link = second.getByLabel(`Order of ${N7}`).filter({ hasText: "Insulin" }).getByRole("link", { name: /Open second check/ });
  const approvalPath = await link.getAttribute("href");
  await link.click();
  await expect(second.getByText("High-alert medicine second check")).toBeVisible();
  await expect(second.getByText("First checked by")).toBeVisible();

  // The person who verified it first is refused.
  await first.goto(approvalPath);
  await expect(first).toHaveURL(urlPath("/approvals/{id}"));
  await expect(first.getByText("High-alert medicine second check")).toBeVisible();
  await expect(first.getByText("Requested by Neha Negi (you)")).toBeVisible();
  await expect(first.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(first.getByRole("button", { name: "Withdraw request" })).toBeVisible();

  await second.getByRole("button", { name: "Approve", exact: true }).click();
  await second.getByRole("button", { name: "Confirm approval" }).click();
  await expect(second.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();

  const nurse = await people.as("pushpa.bisht");
  await openMedicinesFromMyWard(nurse, N7);
  await expect(orderCard(nurse, "Insulin")).toContainText("Verified");
  await expect(orderCard(nurse, "Insulin")).toContainText("second check by Rakesh Kimothi");
});

test("at the bedside: a wrong wristband and a wrong label are refused and nothing is charted; the right scans chart the dose", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const pharmacist = await people.as("neha.negi");
  const ondansetronLabel = await labelCodeOf(pharmacist, N7, "Ondansetron");
  // The label of another order of the same patient (the ceftriaxone dispensed in the journey above): a label of another patient is "Wrong patient".
  const ceftriaxoneLabel = await labelCodeOf(pharmacist, N7, "Ceftriaxone");

  const nurse = await people.as("pushpa.bisht");
  const wristbandN7 = await uhidFromMyWard(nurse, N7);
  const wristbandN6 = await uhidFromMyWard(nurse, N6);
  await openMedicinesFromMyWard(nurse, N7);
  const card = orderCard(nurse, "Ondansetron");
  await expect(card).toContainText(/due/i);
  await card.getByRole("button", { name: /^Give Ondansetron/ }).click();
  const dialog = nurse.getByRole("dialog", { name: "Give this dose" });

  // Patient B's wristband against patient A's medicine.
  await dialog.getByLabel("Scan the wristband").fill(wristbandN6);
  await dialog.getByLabel("Scan the wristband").press("Enter");
  await dialog.getByLabel("Scan the medicine label").fill(ondansetronLabel);
  await dialog.getByLabel("Scan the medicine label").press("Enter");
  await expect(dialog.getByText("Wrong patient. This wristband or label belongs to someone else. Nothing was charted.")).toBeVisible();
  await expect(dialog.getByText("This cannot be overridden. Scan again, or ask the pharmacy.")).toBeVisible();

  // The right wristband with the label of another order.
  await dialog.getByLabel("Scan the wristband").fill(wristbandN7);
  await dialog.getByLabel("Scan the wristband").press("Enter");
  await dialog.getByLabel("Scan the medicine label").fill(ceftriaxoneLabel);
  await dialog.getByLabel("Scan the medicine label").press("Enter");
  await expect(dialog.getByText("This medicine is not for this order. Nothing was charted.")).toBeVisible();
  await expect(card.getByText(/· Given/)).toHaveCount(0);

  // Both right.
  await dialog.getByLabel("Scan the wristband").fill(wristbandN7);
  await dialog.getByLabel("Scan the wristband").press("Enter");
  await dialog.getByLabel("Scan the medicine label").fill(ondansetronLabel);
  await confirmGive(nurse);
  await expect(card.getByText(/· Given/)).toBeVisible();
  // Ondansetron is dosed in mg, so the pharmacy does not count its units against the doses: the supply line says so.
  await expect(card).toContainText(/Supplied \d+, given 0/);
});

// Runs before the day of doses: the nurse reaches N6's medicines from the ward's "Medicines due" list, and the day of doses closes the missed dose that keeps N6 on it.
test("return medicines: more than the units left is refused; the return is checked by the pharmacist and credited", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const nurse = await people.as("pushpa.bisht");
  await openMedicinesFromMyWard(nurse, N6);
  await nurse.getByRole("button", { name: "Return medicines" }).click();
  const dialog = nurse.getByRole("dialog", { name: "Return medicines" });
  const calpolLabel = await dialog.getByRole("option", { name: /Calpol/ }).getAttribute("value");
  await dialog.getByLabel("Or choose the label").selectOption(calpolLabel);
  await dialog.getByLabel("Units to return").fill("999");
  await dialog.getByLabel("Why is it returned?").selectOption("NOT_NEEDED");
  await dialog.getByRole("button", { name: "Return to the pharmacy" }).click();
  await expect(dialog.getByText(/More units than are left on this label \(\d+ left\)\./)).toBeVisible();
  await dialog.getByLabel("Units to return").fill("2");
  await dialog.getByRole("button", { name: "Return to the pharmacy" }).click();
  await expect(dialog).toBeHidden();

  const pharmacist = await people.as("neha.negi");
  await navigate(pharmacist, "Returns");
  const waiting = pharmacist.getByLabel("Return of Calpol 500").filter({ hasText: N6 });
  await expect(waiting).toContainText("2 units returned");
  // The two must add up to the units returned.
  await waiting.getByLabel("Back on the shelf, Calpol 500", { exact: true }).fill("1");
  await waiting.getByLabel("Discarded, Calpol 500", { exact: true }).fill("2");
  await waiting.getByRole("button", { name: /^Check return/ }).click();
  await expect(waiting.getByRole("alert")).toBeVisible();
  await waiting.getByLabel("Discarded, Calpol 500", { exact: true }).fill("1");
  await waiting.getByLabel("Why discarded, Calpol 500", { exact: true }).selectOption("OPENED");
  await waiting.getByRole("button", { name: /^Check return/ }).click();
  await pharmacist.getByRole("tab", { name: "Checked" }).click();
  const checked = pharmacist.getByLabel("Return of Calpol 500").filter({ hasText: N6 });
  await expect(checked).toContainText("1 back on the shelf, 1 discarded (Opened)");
  await expect(checked).toContainText(/Credited ₹/);
  // The seeded checked return of the cetirizine is there too.
  await expect(pharmacist.getByLabel("Return of Cetirizine").filter({ hasText: N6 })).toContainText("2 back on the shelf, 1 discarded (Opened)");
});

test("a day of doses: hold, entered in error, close a missed dose, refused, and the when-needed interval", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const nurse = await people.as("pushpa.bisht");
  await openMedicinesFromMyWard(nurse, N6);
  const card = orderCard(nurse, "Calpol");
  await expect(card).toContainText(/Supplied 28, given 2, returned \d+, left \d+/);

  // Hold and refuse need a Calpol dose still to come today (QID 06:00, 12:00, 18:00, 00:00). From about 19:00 until the
  // 00:00 dose's window opens at 23:00 there is none on today's tab, so a late run skips those two steps and says so
  // (decision 0042, the demo data and the clock); the backend tests cover both at any hour.
  const holdable = (await card.getByRole("button", { name: /^Hold Calpol/ }).count()) > 0;
  if (!holdable) test.info().annotations.push({ type: "skipped step", description: "hold and entered in error: no Calpol dose still to come today at this hour" });
  if (holdable) {
    // The dose of 12:00 is due; it is held (nil by mouth) and then charted in error: the dose goes back to waiting.
    // The slot that can be held: the one due now, or, once the day has moved on, the next one that is not yet due.
    const due = card.getByRole("listitem").filter({ has: nurse.getByRole("button", { name: /^Hold Calpol/ }) }).first();
    const dueLabel = await due.getAttribute("aria-label");
    await due.getByRole("button", { name: /^Hold Calpol/ }).click();
    const hold = nurse.getByRole("dialog", { name: "Hold this dose" });
    await hold.getByLabel("Why is it held?").selectOption("NIL_BY_MOUTH");
    await hold.getByRole("button", { name: "Chart as held" }).click();
    await expect(hold).toBeHidden();
    const held = card.getByRole("listitem", { name: /Held$/ });
    await expect(held).toBeVisible();
    await held.getByRole("button", { name: /^Entered in error Calpol/ }).click();
    const mistake = nurse.getByRole("dialog", { name: "Mark as entered in error?" });
    await mistake.getByLabel("Why was it entered in error?").fill("Charted on the wrong dose");
    await mistake.getByRole("button", { name: "Mark as entered in error" }).click();
    await expect(card.getByRole("listitem", { name: /Held$/ })).toHaveCount(0);
    await expect(card.getByRole("listitem", { name: dueLabel })).toBeVisible();
  }

  // The latest missed dose is still open: it is closed with a reason, and leaves Missed doses.
  const missed = card.getByRole("listitem", { name: /Missed$/ });
  const missedLabel = await missed.getAttribute("aria-label");
  await missed.getByRole("button", { name: /^Close missed dose Calpol/ }).click();
  const closing = nurse.getByRole("dialog", { name: "Close this missed dose" });
  await closing.getByLabel("Why was it not given?").fill("Patient was in the scan room");
  await closing.getByRole("button", { name: "Close missed dose", exact: true }).click();
  await expect(card.getByRole("listitem", { name: /Missed$/ })).toHaveCount(0);
  await expect(card.getByRole("listitem", { name: `${missedLabel}, closed` })).toBeVisible();

  // Refusing needs a dose not yet due (none from about 17:00, when the 18:00 dose's window opens, until midnight).
  const refusable = (await card.getByRole("listitem", { name: /Not due$/ }).count()) > 0;
  if (!refusable) test.info().annotations.push({ type: "skipped step", description: "refused: no Calpol dose not yet due today at this hour" });
  if (refusable) {
    // A dose that is not yet due can be refused by the patient, with what the patient said.
    const later = card.getByRole("listitem", { name: /Not due$/ }).first();
    await later.getByRole("button", { name: /^Refused Calpol/ }).click();
    const refused = nurse.getByRole("dialog", { name: "Patient refused this dose" });
    await refused.getByLabel("What did the patient say or do?").fill("Said the tablet upsets the stomach");
    await refused.getByRole("button", { name: "Chart as refused" }).click();
    await expect(card.getByRole("listitem", { name: /Refused$/ })).toBeVisible();
  }

  // The when-needed paracetamol of the orthopaedic patient (the surgeon's view): indication, last dose and the next allowed time.
  const surgeon = await people.as("rajesh.nautiyal");
  await openChartFromInpatients(surgeon, N9, "Medicines");
  const sos = orderCard(surgeon, "Calpol");
  await expect(sos).toContainText("When needed: Temperature above 38.5 or mild pain, at least 6 h apart.");
  await expect(sos).toContainText("Next allowed");
});

test("the head of department's Ward rounds list the missed doses and the pharmacy's rejections", async ({ people }) => {
  ({ n6: N6, n7: N7, n9: N9 } = await casePatients(people));
  const head = await people.as("surendra.panwar");
  await navigate(head, "Ward rounds");
  await expect(head.getByRole("columnheader", { name: "Missed doses (24 h)" })).toBeVisible();
  await expect(head.getByRole("columnheader", { name: "Rejected by pharmacy" })).toBeVisible();
  await expect(head.getByRole("row", { name: new RegExp(N7) })).toBeVisible();
});
