// Scenario 4.16: ward care: the round, the chart, the score and the orders (workflows: Inpatient care 1-4), on the seeded
// admissions N6 (Dr Priya Semwal), N7 (Dr Anil Joshi, a High score twenty minutes before the seed ran) and N9 (Dr Rajesh Nautiyal).
import { expect, navigate, test, urlPath } from "../support/journey.js";
import { openChartByIp, pickSelect, seededIp } from "../support/p2.js";

const N6 = seededIp(6);
const N7 = seededIp(7);
const N9 = seededIp(8);

test("4.16 ward care: rounds, the chart, observations, the doctor's review, a round note, the orders", async ({ people }) => {
  // 1. The head of department (surendra.panwar): Ward rounds, those not seen first; N7 needs a review.
  const head = await people.as("surendra.panwar");
  await navigate(head, "Ward rounds");
  await expect(head.getByText(/^Round due by 12:00\. Not seen: \d+\. Need a doctor's review: \d+\.$/)).toBeVisible();
  const rounds = head.getByRole("table", { name: "Ward rounds" });
  await expect(rounds.getByRole("row").filter({ hasText: "Needs review" }).first()).toBeVisible();
  await rounds.getByRole("row").filter({ hasText: "Needs review" }).first().getByRole("link", { name: /^Open the chart of / }).click();

  // 2. The chart: its title, the banner and the provisional-scale notice; the alert has Open observations.
  await expect(head.getByRole("heading", { name: /^Chart of / })).toBeVisible();
  const banner = head.getByLabel("Patient", { exact: true });
  for (const label of ["Latest early-warning score", "Observations due", "Last round", "Fluid balance today"]) await expect(banner).toContainText(label);
  await expect(head.getByText("Provisional scale: the early-warning scale has not been approved by the hospital's clinicians yet.")).toBeVisible();
  await expect(head.getByRole("alert").filter({ hasText: "A doctor's review is needed" }).getByRole("button", { name: "Open observations" })).toBeVisible();

  // 3. Observations (pushpa.bisht): N7's chart from My ward; the Observations tab; a full set with the estimate, then a temperature alone.
  const nurse = await people.as("pushpa.bisht");
  await navigate(nurse, "My ward");
  await pickSelect(nurse.getByRole("main"), "Ward", "Medical ward");
  await nurse.getByRole("table", { name: "Beds of the ward" }).getByRole("row").filter({ hasText: N7 }).getByRole("link", { name: /^Open the chart of / }).click();
  await expect(nurse.getByRole("heading", { name: /^Chart of / })).toBeVisible();
  await nurse.getByRole("tab", { name: "Observations" }).click();
  const observations = nurse.getByRole("table", { name: "Observations" });
  await expect(observations.getByRole("row").filter({ hasText: /\(\d\)/ }).first()).toBeVisible(); // each measure shows its points in brackets
  await nurse.getByRole("button", { name: "Record observations" }).click();
  const form = nurse.getByLabel("Record observations", { exact: true });
  await form.getByLabel("Respiratory rate (breaths a minute)").fill("22");
  await form.getByLabel("SpO2 (%)").fill("93");
  await form.getByLabel("Air or oxygen").selectOption({ label: "On oxygen" });
  await form.getByLabel("Systolic BP (mmHg)").fill("105");
  await form.getByLabel("Pulse (a minute)").fill("95");
  await form.getByLabel("Temperature (\u00B0C)").fill("37.5");
  await form.getByLabel("Consciousness").selectOption({ label: "Alert" });
  await expect(nurse.getByRole("status", { name: "Score (estimate)" })).toContainText("An estimate; the server stores the final score.");
  await form.getByRole("button", { name: "Save observation" }).click();
  await expect(form).toHaveCount(0);
  await nurse.getByRole("button", { name: "Record observations" }).click();
  await nurse.getByLabel("Record observations", { exact: true }).getByLabel("Temperature (\u00B0C)").fill("38.6");
  await nurse.getByLabel("Record observations", { exact: true }).getByRole("button", { name: "Save observation" }).click();
  await expect(observations.getByRole("row").filter({ hasText: "Score not calculated (1 of 7 recorded)" }).first()).toBeVisible();

  // 4. Intake and output: an entry changes the totals; a wrong one is marked as entered in error (reason of 3 characters or more).
  await nurse.getByRole("tab", { name: "Intake and output" }).click();
  await nurse.getByRole("button", { name: "Add entry" }).click();
  const entry = nurse.getByLabel("Add entry", { exact: true });
  await entry.getByLabel("Route").selectOption({ label: "IV" });
  await entry.getByLabel("Volume (mL)").fill("500");
  await entry.getByRole("button", { name: "Save entry" }).click();
  const entries = nurse.getByRole("table", { name: "Intake and output entries" });
  const mine = entries.getByRole("row").filter({ has: nurse.getByRole("button", { name: /^Mark the in entry of 500 mL / }) });
  await expect(mine).toHaveCount(1);
  await expect(nurse.getByLabel("Totals")).toContainText("Total in");
  await mine.getByRole("button", { name: /^Mark the in entry of 500 mL / }).click();
  const mark = nurse.getByRole("dialog", { name: "Mark as entered in error?" });
  await mark.getByLabel("Why was it entered in error?").fill("ab");
  await mark.getByRole("button", { name: "Mark as entered in error" }).click();
  await expect(mark.getByLabel("Why was it entered in error?")).toHaveAttribute("aria-invalid", "true");
  await mark.getByLabel("Why was it entered in error?").fill("Wrong bag");
  await mark.getByRole("button", { name: "Mark as entered in error" }).click();
  await expect(mark).toHaveCount(0);

  // 5. Risks: the fall and pressure-sore cards; Reassess.
  await nurse.getByRole("tab", { name: "Risks" }).click();
  await expect(nurse.getByLabel("Fall risk", { exact: true })).toBeVisible();
  await expect(nurse.getByLabel("Pressure-sore risk", { exact: true })).toBeVisible();
  await nurse.getByRole("button", { name: "Reassess fall risk" }).click();
  const reassess = nurse.getByLabel("Reassess Fall risk", { exact: true });
  await reassess.getByLabel("Level").selectOption({ label: "Low" });
  await reassess.getByRole("button", { name: "Save assessment" }).click();
  await expect(reassess).toHaveCount(0);

  // 6. The doctor's review (anil.joshi): N7 is first on Inpatients with Needs review; Record review on the High row clears the flag.
  const doctor = await people.as("anil.joshi");
  await navigate(doctor, "Inpatients");
  await expect(doctor.getByRole("table", { name: "Admissions" }).getByRole("row").filter({ hasText: N7 })).toContainText("Needs review");
  await openChartByIp(doctor, N7);
  await doctor.getByRole("tab", { name: "Observations" }).click();
  const highRow = doctor.getByRole("table", { name: "Observations" }).getByRole("row").filter({ has: doctor.getByRole("button", { name: /^Record review of / }) }).first();
  await highRow.getByRole("button", { name: /^Record review of / }).click();
  const review = doctor.getByRole("dialog", { name: "Record review" });
  await review.getByRole("button", { name: "Record review" }).click();
  await expect(review.getByLabel("What was done")).toHaveAttribute("aria-invalid", "true");
  await review.getByLabel("What was done").fill("Seen, fluids started, repeat in 1 hour");
  await review.getByRole("button", { name: "Record review" }).click();
  await expect(review).toHaveCount(0);
  await expect(doctor.getByRole("alert").filter({ hasText: "A doctor's review is needed" })).toHaveCount(0);

  // 7. A round note (priya.semwal): N6's chart; the Rounds tab; the note is signed with its three parts.
  const consultant = await people.as("priya.semwal");
  await navigate(consultant, "Inpatients");
  await openChartByIp(consultant, N6);
  await consultant.getByRole("button", { name: "Write round note" }).click();
  const note = consultant.getByLabel("Write round note", { exact: true });
  await note.getByRole("button", { name: "Sign round note" }).click();
  await expect(note.getByLabel("Assessment")).toHaveAttribute("aria-invalid", "true");
  await note.getByLabel("Findings").fill("Comfortable, chest clear");
  await note.getByLabel("Assessment").fill("Improving");
  await note.getByLabel("Plan").fill("Continue the same treatment, review tomorrow");
  await note.getByRole("button", { name: "Sign round note" }).click();
  await expect(note).toHaveCount(0);

  // 8. Orders: the Orders and results tab lists the items with their progress and shows no price.
  await consultant.getByRole("tab", { name: "Orders and results" }).click();
  const orders = consultant.getByRole("table", { name: "Orders and results" });
  await expect(orders.getByRole("row").filter({ hasText: /[Bb]lood [Cc]ount/ }).first()).toBeVisible();
  const placing = consultant.getByLabel("Place orders", { exact: true });
  await placing.getByLabel("Search tests and procedures").fill("urine");
  await placing.getByRole("list", { name: "Test and procedure search results" }).getByRole("button", { name: /^Add Urine/ }).first().click();
  await placing.getByRole("button", { name: "Place orders" }).click();
  const placed = orders.getByRole("row").filter({ has: consultant.getByRole("button", { name: /^Cancel Urine/ }) }).first();
  await expect(placed).toContainText("Ordered");
  await placed.getByRole("button", { name: /^Cancel Urine/ }).click();
  const cancel = consultant.getByRole("dialog", { name: "Cancel this order?" });
  await cancel.getByLabel("Why is it cancelled?").fill("Ordered for the wrong patient");
  await cancel.getByRole("button", { name: "Cancel order" }).click();
  await expect(cancel).toHaveCount(0);
  await expect(orders.getByRole("row").filter({ hasText: "Cancelled" }).filter({ hasText: /Urine/ }).first()).toBeVisible();
  await expect(consultant.getByRole("tabpanel")).not.toContainText("\u20B9");

  // 9. The medical superintendent reads any admission's chart and cannot write: no Write round note, no Record observations.
  const superintendent = await people.as("mahesh.dangwal");
  await superintendent.goto("/inpatient/rounds");
  await expect(superintendent.getByRole("heading", { name: "Ward rounds" })).toBeVisible();
  await superintendent.getByRole("table", { name: "Ward rounds" }).getByRole("row").filter({ hasText: N9 }).first().getByRole("link", { name: /^Open the chart of / }).click();
  await expect(superintendent.getByRole("heading", { name: /^Chart of / })).toBeVisible();
  await expect(superintendent.getByRole("button", { name: "Write round note" })).toHaveCount(0);
  await superintendent.getByRole("tab", { name: "Observations" }).click();
  await expect(superintendent.getByRole("button", { name: "Record observations" })).toHaveCount(0);
  void urlPath;
});
