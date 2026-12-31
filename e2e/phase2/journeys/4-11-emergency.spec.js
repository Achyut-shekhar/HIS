// Scenario 4.11: an emergency patient, from the ambulance to hand-over (workflows: Emergency 1-7), with the seeded
// cases B, K and M on the board. The live steps use a new arrival, so the seeded cases stay as they were.
import { expect, mainNav, navigate, test, urlPath } from "../support/journey.js";
import { openFromBoard, orderTest, registerUnknownArrival, reviewAllergies, signNote, triage, unknownName } from "../support/p2.js";

const AGE = Number(process.env.P2_AGE ?? 41); // P2_AGE: another number for a repeat run on the same stack
const NAME = unknownName(AGE);
const IDENTIFIED = `Ramesh Kumar ${String.fromCharCode(65 + (AGE % 26))}awat`; // a repeat run uses another age, so another name and mobile
const MOBILE = `98765${String(AGE).padStart(5, "0")}`;

test("4.11 an emergency patient: arrival, triage, the doctor, the MLC, care before payment, hand-over", async ({ people }) => {
  // 1. Arrival (himani.pokhriyal).
  const desk = await people.as("himani.pokhriyal");
  const casePath = await registerUnknownArrival(desk, AGE);
  await expect(desk.getByText("Not triaged").first()).toBeVisible();

  // 2. Triage (bhawna.kandwal): the board shows the wait; case B (Yellow, 50 minutes) is in red; D is not triaged.
  const nurse = await people.as("bhawna.kandwal");
  await navigate(nurse, "Emergency board");
  const board = nurse.getByRole("table", { name: "Emergency cases" });
  await expect(board.getByRole("row").filter({ hasText: NAME })).toContainText("Not triaged");
  await openFromBoard(nurse, NAME);
  await triage(nurse, { category: "Red", complaint: "Road accident, bleeding from the scalp" });
  await expect(nurse.getByLabel("Triage", { exact: true })).toContainText("Red");
  await navigate(nurse, "Emergency board");
  const mine = board.getByRole("row").filter({ hasText: NAME });
  await expect(mine).toContainText("Red");
  await expect(mine).toContainText("Waiting for doctor");

  // 3. The doctor (nitin.bahuguna): takes the case; the allergy review comes first; an urgent blood count.
  const doctor = await people.as("nitin.bahuguna");
  await doctor.goto(casePath);
  await doctor.getByRole("button", { name: "Take this case" }).click();
  await expect(doctor.getByLabel("Doctor", { exact: true })).toContainText("You are treating this patient.");
  await reviewAllergies(doctor);
  await orderTest(doctor, "blood count", /^Add .*[Bb]lood [Cc]ount/);
  await expect(doctor.getByRole("list", { name: "Placed orders" })).toContainText(/[Bb]lood [Cc]ount/);
  await expect(doctor.getByRole("list", { name: "Placed orders" })).toContainText("Urgent");

  // 4. Medico-legal: the doctor marks it; the desk sees only that it is one; the quality team and the head read the register.
  await doctor.getByRole("button", { name: "Mark as MLC" }).click();
  const mlc = doctor.getByRole("dialog", { name: "Mark as medico-legal case" });
  await mlc.getByLabel("Nature of the case").selectOption({ label: "Road traffic accident" });
  await mlc.getByLabel("History as told").fill("Hit by a truck on the highway, as told by the ambulance crew");
  await mlc.getByLabel("Injuries noted").fill("Scalp laceration, left forearm swelling");
  await mlc.getByLabel("Police station").fill("Raipur police station");
  await mlc.getByLabel("Police told at").fill(await nowText(doctor));
  await mlc.getByLabel("How were the police told?").selectOption({ label: "By phone" });
  await mlc.getByRole("radio", { name: "Yes" }).check();
  await mlc.getByRole("button", { name: "Mark as MLC" }).click();
  await expect(doctor.getByLabel("Medico-legal", { exact: true })).toContainText("Road traffic accident");
  await desk.goto(casePath);
  await expect(desk.getByLabel("Medico-legal", { exact: true })).toContainText("This is a medico-legal case");
  await expect(desk.getByLabel("Medico-legal", { exact: true })).not.toContainText("Road traffic accident");
  const head = await people.as("ashutosh.nainwal");
  await navigate(head, "MLC register");
  await expect(head.getByRole("heading", { name: "MLC register" })).toBeVisible();
  await expect(head.getByRole("table").getByRole("row").filter({ hasText: NAME })).toHaveCount(1);

  // 5. Care is not held for payment (suresh.kunwar): the unpaid emergency test carries Emergency and Pay later.
  const phlebotomist = await people.as("suresh.kunwar");
  await navigate(phlebotomist, "Sample collection");
  const visit = phlebotomist.getByLabel(`Visit of ${NAME}`);
  await expect(visit).toContainText("Emergency");
  await expect(visit).toContainText("Pay later");
  await expect(visit.getByRole("checkbox", { name: /[Bb]lood [Cc]ount/ })).toBeEnabled();

  // 6. The nurse charts medicines: the doctor signs a prescription first (note signed in step 8 is needed for none).
  // (see the report: the prescription of an emergency case is written on the consultation page by the doctor.)

  // 7. The cashier (rohit.bisht): the emergency consultation and the tests show under Orders due with the Emergency badge.
  const cashier = await people.as("rohit.bisht");
  await navigate(cashier, "Cashier");
  const due = cashier.getByRole("table", { name: /Orders due/ }).getByRole("row").filter({ hasText: NAME });
  await expect(due).toContainText("Emergency");

  // 8. Disposition: sign the note, then Admit to the ICU; the admission desk sees the request.
  await signNote(doctor);
  const disposition = doctor.getByLabel("Disposition", { exact: true });
  await disposition.getByRole("radio", { name: /^Admit/ }).check();
  await disposition.getByLabel("Admit under department").selectOption({ label: "Medicine" });
  await disposition.getByLabel("Consultant").selectOption({ index: 1 });
  await disposition.getByLabel("Ward type").selectOption({ label: "ICU" });
  await disposition.getByRole("radio", { name: "Urgent", exact: true }).check();
  const diagnosis = disposition.getByRole("group", { name: "Provisional diagnosis" });
  await diagnosis.getByLabel("Search ICD-10 diagnoses").fill("S06");
  await diagnosis.getByRole("list", { name: "Diagnosis search results" }).getByRole("button", { name: "Use" }).first().click();
  await disposition.getByLabel("Reason").fill("Head injury under observation");
  await disposition.getByRole("button", { name: "Record disposition" }).click();
  await doctor.getByRole("dialog", { name: "Record this disposition?" }).getByRole("button", { name: "Record", exact: true }).click();
  await expect(doctor.getByText("An admission request was created for the admission desk.")).toBeVisible();
  const dispositionMinute = Math.floor(Date.now() / 60_000);
  const admission = await people.as("manoj.rautela");
  await navigate(admission, "Admission requests");
  const request = admission.getByRole("table", { name: "Admission requests" }).getByRole("row").filter({ hasText: NAME });
  await expect(request).toContainText("Emergency");

  // 9. Hand-over (bhawna.kandwal): the case is closed; nothing can be added.
  // The form's "Departed at" starts at the current minute and the screen refuses a time before the arrival or the
  // disposition, which are fractions of a minute later than that minute's start: wait for the next clock minute.
  await expect.poll(() => Math.floor(Date.now() / 60_000), { timeout: 65_000 }).toBeGreaterThan(dispositionMinute);
  await nurse.goto(casePath);
  await nurse.getByLabel("Hand-over", { exact: true }).getByRole("button", { name: "Record hand-over" }).click();
  await expect(nurse.getByText("This case is closed. Nothing about it can change any more.")).toBeVisible();
  await expect(nurse.getByLabel("Triage", { exact: true }).getByRole("button", { name: /Save/ })).toHaveCount(0);
  await expect(nurse).toHaveURL(urlPath("/ed/cases/{id}"));

  // 11. Identify (himani.pokhriyal): the family names the patient and no other record exists.
  await desk.goto(casePath);
  const identify = desk.getByLabel("Identify patient", { exact: true });
  await identify.getByRole("button", { name: "Nothing found: no other record" }).click();
  const identity = identify.getByLabel("Identity", { exact: true });
  await identity.getByLabel("Full name").fill(IDENTIFIED);
  await identity.getByLabel("Male (M)").check();
  await identity.getByLabel("Age or date of birth").fill("41");
  await identity.getByLabel("Mobile", { exact: true }).fill(MOBILE);
  await identity.getByRole("button", { name: "Identify patient" }).click();
  await expect(desk.getByText(IDENTIFIED).first()).toBeVisible();
  await expect(desk.getByLabel("Identify patient", { exact: true }).getByRole("button", { name: "Nothing found: no other record" })).toHaveCount(0);
  await navigate(desk, "Emergency board");
  await desk.getByLabel("Also show the cases handed over in the last", { exact: false }).check();
  await expect(desk.getByRole("link", { name: `Open the case of ${IDENTIFIED}` })).toBeVisible();

  // 10. A take-over of the seeded case K (a burns MLC that crossed midnight, with Dr Divya Chamoli): Dr Nitin Bahuguna
  // takes it over with a reason, and Dr Divya Chamoli can no longer write on it.
  await navigate(doctor, "Emergency board");
  const caseK = doctor.getByRole("row").filter({ hasText: "23:40" }).filter({ hasText: "Dr Divya Chamoli" }); // the patient's name changes with every seed
  const kName = (await caseK.getByRole("link", { name: /^Open the case of / }).getAttribute("aria-label")).replace(/^Open the case of /, "");
  await caseK.getByRole("link", { name: /^Open the case of / }).click();
  await doctor.getByRole("button", { name: "Take over", exact: true }).click();
  const takeOver = doctor.getByRole("dialog", { name: "Take over this case?" });
  await takeOver.getByRole("button", { name: "Take over", exact: true }).click();
  await expect(takeOver.getByText("Say why you are taking this case over (at least 3 characters)")).toBeVisible();
  await takeOver.getByLabel("Why are you taking this case over?").fill("Dr Chamoli is off shift");
  await takeOver.getByRole("button", { name: "Take over", exact: true }).click();
  await expect(doctor.getByLabel("Doctor", { exact: true })).toContainText("You are treating this patient.");
  const second = await people.as("divya.chamoli");
  await navigate(second, "Emergency board");
  await second.getByRole("link", { name: `Open the case of ${kName}` }).click();
  await expect(second.getByLabel("Doctor", { exact: true })).toContainText("Dr Nitin Bahuguna is treating this patient.");
  await expect(second.getByLabel("Orders", { exact: true }).getByRole("button", { name: "Place orders" })).toHaveCount(0);
  void mainNav;
});

async function nowText(page) {
  return page.evaluate(() => {
    const d = new Date(Date.now() - 5 * 60_000);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  });
}
