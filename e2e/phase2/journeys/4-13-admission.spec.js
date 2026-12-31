// Scenario 4.13: an admission, from the request to a bed in the ward (workflows: Admission 1-6). The live walk-through
// uses a new emergency admission request, so the eleven seeded admissions stay as the seed made them; the deposit and
// the waiver are shown on the seeded cases N1 and N2 (an emergency admission needs no deposit).
import { expect, navigate, test, urlPath } from "../support/journey.js";
import { pickSelect, raiseAdmissionRequest } from "../support/p2.js";

const AGE = Number(process.env.P2_AGE ?? 61); // P2_AGE: another number for a repeat run on the same stack
// The new patient is admitted to the ICU (6 beds in the demo ward) and later moved to the HDU (a step-down transfer).
const WARD = "ICU";
const WARD_NAME = "Intensive care unit";
const BED = "I";

test("4.13 an admission: request, estimate, consent, bed, wristband, ward, transfer, deposit and waiver", async ({ people }) => {
  const name = await raiseAdmissionRequest(people, { age: AGE, wardType: WARD });

  // 1. Start (manoj.rautela).
  const desk = await people.as("manoj.rautela");
  await navigate(desk, "Admission requests");
  const row = desk.getByRole("table", { name: "Admission requests" }).getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Emergency");
  await desk.getByRole("link", { name: `Open the admission request of ${name}` }).click();
  await desk.getByRole("button", { name: "Start admission", exact: true }).click();
  await desk.getByRole("dialog", { name: "Start an admission for this patient?" }).getByRole("button", { name: "Start admission" }).click();
  const heading = desk.getByRole("heading", { name: /^Admission IP-/ });
  await expect(heading).toBeVisible();
  const admissionNo = (await heading.innerText()).replace(/^Admission /, "").trim();
  await expect(desk).toHaveURL(urlPath("/inpatient/admissions/{id}"));

  // 2. Estimate.
  const estimate = desk.getByLabel("Estimate", { exact: true });
  await estimate.getByRole("button", { name: "Make an estimate" }).click();
  await pickSelect(estimate, "Bed class", WARD);
  await estimate.getByLabel("Expected days").fill("3");
  await estimate.getByRole("button", { name: "Save estimate" }).click();
  await expect(estimate.getByRole("table", { name: "Estimate lines" })).toBeVisible();

  // 3. An emergency admission needs no deposit; consent is still needed before a bed.
  await expect(desk.getByLabel("Deposit", { exact: true })).toContainText("Not needed: emergency admission");
  await expect(desk.getByLabel("Bed", { exact: true })).toContainText("A general consent must be recorded.");
  const consent = desk.getByLabel("Consent", { exact: true });
  await consent.getByLabel("Form number (from the paper form)").fill(`GC-${AGE}`);
  await consent.getByText("The patient", { exact: true }).click();
  await consent.getByRole("button", { name: "Record consent" }).click();
  await expect(consent).toContainText(`GC-${AGE}`);
  await expect(desk.getByLabel("Before a bed can be allotted")).toHaveCount(0);

  // 5. The bed: Choose a bed, only allottable beds can be picked; allot one; the wristband (a second print asks why).
  await desk.getByRole("link", { name: "Choose a bed" }).click();
  await expect(desk.getByRole("heading", { name: "Choose a bed" })).toBeVisible();
  await desk.getByRole("button", { name: new RegExp(`^Bed ${BED}-\\d+, Vacant$`) }).first().click();
  await desk.getByRole("dialog", { name: new RegExp(`^Bed ${BED}-\\d+ for `) }).getByRole("button", { name: "Allot this bed" }).click();
  await expect(desk).toHaveURL(urlPath("/inpatient/admissions/{id}"));
  const bed = desk.getByLabel("Bed", { exact: true });
  await expect(bed).toContainText("Wristband: not printed yet.");
  await bed.getByRole("button", { name: "Print wristband" }).click();
  await expect(bed.getByRole("button", { name: "Reprint wristband" })).toBeVisible();
  await bed.getByRole("button", { name: "Reprint wristband" }).click();
  const reprint = desk.getByRole("dialog", { name: "Reprint the wristband?" });
  await reprint.getByLabel("Why is it printed again?").fill("The first band was torn");
  await reprint.getByRole("button", { name: "Reprint" }).click();
  await expect(bed).toContainText("printed 2 times");
  await navigate(desk, "Bed board");
  const occupied = desk.getByRole("button", { name: new RegExp(`^Bed ${BED}-\\d+, Occupied$`) }).filter({ hasText: name });
  await expect(occupied).toBeVisible();
  const oldBed = (await occupied.getAttribute("aria-label")).match(/^Bed (\S+),/)[1];

  // 6. The ward (lalita.rawat): under Arriving; Receive patient needs the wristband check.
  const nurse = await people.as("lalita.rawat");
  await navigate(nurse, "My ward");
  await pickSelect(nurse.getByRole("main"), "Ward", WARD_NAME);
  const arriving = nurse.getByLabel("Arriving", { exact: true });
  await arriving.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Receive patient" }).click();
  const receive = nurse.getByRole("dialog");
  await receive.getByRole("button", { name: "Save and receive" }).click();
  await expect(receive.getByText("Check the wristband against the patient and tick the box")).toBeVisible();
  await receive.getByLabel("Wristband checked against the patient").check();
  await receive.getByLabel("Pulse (per minute)").fill("96");
  await receive.getByLabel("SpO2 (%)").fill("94");
  await receive.getByLabel("Allergies reviewed").check();
  await receive.getByRole("button", { name: "Save and receive" }).click();
  await expect(receive).toHaveCount(0);
  await expect(nurse.getByRole("table", { name: "Beds of the ward" }).getByRole("row").filter({ hasText: name })).toContainText(oldBed);
  await expect(arriving.getByRole("row").filter({ hasText: name })).toHaveCount(0);

  // 7. Transfer: the consultant asks for the HDU; the desk holds a bed; the HDU nurse receives; the old bed is To clean.
  const doctor = await people.as("anil.joshi");
  await navigate(doctor, "Inpatients");
  await doctor.getByRole("link", { name: `Open the admission of ${name}` }).click();
  const transfer = doctor.getByLabel("Transfer", { exact: true });
  await transfer.getByRole("button", { name: "Request transfer" }).click();
  const ask = doctor.getByRole("dialog", { name: "Request a transfer" });
  await pickSelect(ask, "Ward type", "HDU");
  await ask.getByRole("button", { name: "Request transfer" }).click();
  await expect(ask.getByLabel("Why is the patient moved?")).toHaveAttribute("aria-invalid", "true");
  await ask.getByLabel("Why is the patient moved?").fill("Improved, no longer needs intensive care");
  await ask.getByRole("button", { name: "Request transfer" }).click();
  await expect(transfer).toContainText("Reason: Improved, no longer needs intensive care");
  await navigate(desk, "Transfers");
  const waiting = desk.getByRole("table", { name: "Transfers" }).getByRole("row").filter({ hasText: name });
  await waiting.getByRole("link", { name: "Hold a bed" }).click();
  await desk.getByRole("button", { name: /^Bed H-\d+, Vacant$/ }).first().click();
  await desk.getByRole("button", { name: "Hold this bed" }).click();
  await expect(desk).toHaveURL(urlPath("/inpatient/transfers"));
  await expect(desk.getByRole("table", { name: "Transfers" }).getByRole("row").filter({ hasText: name })).toContainText("Bed held");
  await navigate(nurse, "My ward");
  await pickSelect(nurse.getByRole("main"), "Ward", "High dependency unit");
  await nurse.getByLabel("Transfers in", { exact: true }).getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Receive transfer" }).click();
  const receiving = nurse.getByRole("dialog", { name: new RegExp(`^Receive ${name} from ${oldBed}`) });
  await receiving.getByLabel("Wristband checked against the patient").check();
  await receiving.getByRole("button", { name: "Receive transfer" }).click();
  await expect(nurse.getByRole("table", { name: "Beds of the ward" }).getByRole("row").filter({ hasText: name })).toBeVisible();

  // 8. Turnaround (dharmendra.negi): the old bed is To clean: start cleaning, then mark ready; the desk reads Bed operations.
  const cleaner = await people.as("dharmendra.negi");
  await navigate(cleaner, "Beds to clean");
  await cleaner.getByRole("button", { name: `Start cleaning bed ${oldBed}` }).click();
  await cleaner.getByRole("button", { name: `Mark bed ${oldBed} ready` }).click();
  await expect(cleaner.getByRole("button", { name: `Mark bed ${oldBed} ready` })).toHaveCount(0);
  await navigate(desk, "Bed operations");
  await expect(desk.getByRole("heading", { name: "Turnaround today" })).toBeVisible();
  await expect(desk.getByRole("heading", { name: "Occupancy" })).toBeVisible();

  // 9. The seeded cases, by IP number (the numbers follow the demo script's table: N1 is the first admission, N2 the second).
  const prefix = admissionNo.slice(0, admissionNo.lastIndexOf("-") + 1);
  const ip = (n) => `${prefix}${String(n).padStart(6, "0")}`;
  const findInAdmissions = async (page, number) => {
    await navigate(page, "Admissions");
    await page.getByLabel("Find by IP number, UHID or name").fill(number);
    const found = page.getByRole("table", { name: "Admissions" }).getByRole("row").filter({ hasText: number });
    await found.getByRole("link", { name: /^Open the admission of / }).click();
  };

  // N1: a part deposit of 2,000 against 5,000: Short by 3,000; the bed choice says why it is blocked; the cashier takes the rest.
  await findInAdmissions(desk, ip(1));
  await expect(desk.getByLabel("Deposit", { exact: true })).toContainText("Short by \u20B93,000.00");
  await expect(desk.getByLabel("Before a bed can be allotted")).toContainText("The deposit is short: the cashier takes it, or a waiver is approved.");
  const cashier = await people.as("rohit.bisht");
  await navigate(cashier, "Deposits");
  await cashier.getByLabel("Find by IP number or UHID").fill(ip(1));
  await cashier.getByRole("button", { name: "Search" }).click();
  await cashier.getByRole("button", { name: /^Take a deposit for / }).click();
  const rest = cashier.getByRole("dialog");
  await rest.getByLabel("Amount (rupees)").fill("3000");
  await rest.getByRole("radio", { name: "Cash", exact: true }).check();
  await rest.getByRole("button", { name: /^Take deposit of/ }).click();
  await expect(rest).toHaveCount(0);
  await desk.reload();
  await expect(desk.getByLabel("Deposit", { exact: true })).toContainText("Met");
  await expect(desk.getByLabel("Before a bed can be allotted")).not.toContainText("deposit is short");

  // N2: a waiver is waiting for the billing head, who approves it in the Inbox (she has just signed in, so her password is not asked again).
  await findInAdmissions(desk, ip(2));
  await expect(desk.getByLabel("Deposit", { exact: true })).toContainText("waiting for the billing head");
  const head = await people.as("sunita.pant");
  await navigate(head, "Inbox");
  await head.getByRole("table").getByRole("link", { name: "Deposit waiver", exact: true }).first().click();
  await expect(head).toHaveURL(urlPath("/approvals/{id}"));
  await head.getByRole("button", { name: "Approve", exact: true }).click();
  await head.getByRole("button", { name: "Confirm approval" }).click();
  await expect(head.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();
  await desk.reload();
  await expect(desk.getByLabel("Deposit", { exact: true })).toContainText("approved");

  // N10: a cancelled admission whose deposit refund waits for the billing head; she approves it, the cashier pays it.
  await navigate(head, "Inbox");
  await head.getByRole("table").getByRole("row").filter({ hasText: "Advance deposit" }).getByRole("link", { name: "Refund", exact: true }).click();
  await head.getByRole("button", { name: "Approve", exact: true }).click();
  await head.getByRole("button", { name: "Confirm approval" }).click();
  await expect(head.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();
  await navigate(cashier, "Cashier");
  const refunds = cashier.getByRole("table", { name: "Refunds to pay" });
  await expect(refunds.getByRole("row").filter({ hasText: ip(9) })).toBeVisible();
  await refunds.getByRole("row").filter({ hasText: ip(9) }).getByRole("button", { name: /^Pay refund to / }).click();
  const paying = cashier.getByRole("dialog");
  await paying.getByRole("radio", { name: "Cash", exact: true }).check();
  await paying.getByRole("button", { name: /^Pay / }).click();
  await expect(cashier.getByRole("status").filter({ hasText: "Refund paid" })).toBeVisible();
});
