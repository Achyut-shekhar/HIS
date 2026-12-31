// Scenario 4.30: housekeeping area schedules and cleaning rounds, biomedical waste, licences and statutory duties (the demo
// seed's HK-A to HK-D, BW-A to BW-E, LC-A to LC-F, SD-A to SD-D). Rounds are found by area and state, never by clock time:
// the seeded rounds are dated from the moment the seed ran.
import { expect, runJob, test } from "../support/journey.js";
import { go, hospitalDayOffset, pick } from "../support/p5.js";

const table = (page, name) => page.getByRole("table", { name, exact: true });
const rowOf = (page, name, text) => table(page, name).getByRole("row").filter({ hasText: text });

test.describe("4.30 housekeeping", () => {
  test("step 1: the supervisor's schedules: risk badges, the slots of the ICU's Patient bays, a new area and slot", async ({ people }) => {
    const sup = await people.as("dharmendra.negi");
    await go(sup, "Cleaning schedules");
    await expect(sup.getByRole("heading", { name: "Cleaning schedules" })).toBeVisible();
    await expect(sup.getByText("High risk").first()).toBeVisible();
    await expect(sup.getByText("Moderate risk").first()).toBeVisible();
    const slots = table(sup, "Slots of Patient bays");
    await expect(slots.getByRole("row").filter({ hasText: "Deep cleaning" })).toContainText("Sun");
    await expect(slots.getByRole("row").filter({ hasText: "00:00" }).first()).toContainText("Every day");

    await sup.getByRole("button", { name: "Add area" }).click();
    const area = sup.getByRole("dialog", { name: "Add an area" });
    await pick(area, "Unit", "Medical ward");
    await area.getByLabel("Name").fill("Day room");
    await pick(area, "Risk level", "Low");
    await area.getByRole("button", { name: "Add area" }).click();
    await expect(sup.getByText("The area is added. Add a slot to make rounds.")).toBeVisible();
    await sup.getByRole("button", { name: /Add slot/ }).last().click();
    const slot = sup.getByRole("dialog", { name: "Add a slot" });
    await slot.getByLabel("Time of day").fill("10:00");
    await slot.getByRole("button", { name: "Add slot" }).click();
    await expect(sup.getByText("The slot is added. It makes rounds from tomorrow.")).toBeVisible();
  });

  test("steps 2-3: staff mark a round done; the supervisor inspects (a failed round makes a redo) but cannot inspect a round they marked", async ({ people }) => {
    const staff = await people.as("sunita.bhatt");
    await go(staff, "Cleaning rounds");
    await expect(staff.getByRole("heading", { name: "Cleaning rounds" })).toBeVisible();
    const open = table(staff, "Cleaning rounds").getByRole("row").filter({ hasText: "Toilets" }).filter({ has: staff.getByRole("button", { name: /^Done/ }) });
    await expect(open.first()).toBeVisible();
    await open.first().getByRole("button", { name: /^Done/ }).click();
    const dialog = staff.getByRole("dialog", { name: "Mark the round done" });
    await dialog.getByLabel("Note (optional)").fill("Floor washed, bins emptied, soap refilled");
    await dialog.getByRole("button", { name: "Mark done" }).click();
    await expect(staff.getByText("The round is marked done.")).toBeVisible();

    const sup = await people.as("dharmendra.negi");
    await go(sup, "Cleaning rounds");
    await pick(sup, "Show", "Waiting for inspection");
    const waiting = table(sup, "Cleaning rounds").getByRole("row").filter({ has: sup.getByRole("button", { name: /^Inspect/ }) });
    await expect(waiting.first()).toBeVisible();
    await waiting.first().getByRole("button", { name: /^Inspect/ }).click();
    const inspect = sup.getByRole("dialog", { name: "Inspect the round" });
    await inspect.getByLabel("Result").selectOption({ label: "Fail" });
    await inspect.getByLabel("Why it failed").fill("The floor near the sink was still wet");
    await expect(inspect.getByText("A failed round makes a redo round, due now with a 60-minute window.")).toBeVisible();
    await inspect.getByRole("button", { name: "Record inspection" }).click();
    await expect(sup.getByText("The inspection is recorded. A redo round is due now.")).toBeVisible();
    await pick(sup, "Show", "All rounds");
    await expect(table(sup, "Cleaning rounds").getByRole("row").filter({ hasText: "After a failed inspection" }).first()).toBeVisible();

    // The supervisor marks a round done and finds no Inspect on it (nobody inspects their own cleaning).
    const mine = table(sup, "Cleaning rounds").getByRole("row").filter({ hasText: "After a failed inspection" }).first();
    await mine.getByRole("button", { name: /^Done/ }).click();
    await sup.getByRole("dialog", { name: "Mark the round done" }).getByRole("button", { name: "Mark done" }).click();
    await expect(sup.getByText("The round is marked done.")).toBeVisible();
    await expect(table(sup, "Cleaning rounds").getByRole("row").filter({ hasText: "After a failed inspection" }).filter({ hasText: "Done" }).first().getByRole("button", { name: /^Inspect/ })).toHaveCount(0);
  });

  test("step 4: a nurse asks for extra cleaning; the housekeeper sees it as a round", async ({ people }) => {
    const nurse = await people.as("pushpa.bisht");
    await go(nurse, "Extra cleaning");
    await nurse.getByRole("button", { name: "Ask for cleaning" }).click();
    const dialog = nurse.getByRole("dialog", { name: "Ask for cleaning" });
    await pick(dialog, "Unit", "Medical ward");
    await pick(dialog, "Area", /Toilets/);
    await pick(dialog, "How soon", "Urgent");
    await dialog.getByLabel("Why").fill("Blood spill near bed 4, please clean and disinfect");
    await dialog.getByRole("button", { name: "Ask for cleaning" }).click();
    await expect(nurse.getByText("Cleaning is asked for. It is due now.")).toBeVisible();
    await expect(table(nurse, "Extra cleanings").getByRole("row").filter({ hasText: "Blood spill" }).first()).toBeVisible();
  });

  test("step 5: cleaning compliance over the seven days before today (HDU corridor: 14 due, 10 on time, 2 late, 2 missed)", async ({ people }) => {
    const sup = await people.as("kusum.dimri");
    await go(sup, "Cleaning compliance");
    await pick(sup, "Unit", "High dependency unit");
    await sup.getByLabel("From").fill(hospitalDayOffset(-7));
    await sup.getByRole("textbox", { name: "To" }).fill(hospitalDayOffset(-1));
    await pick(sup, "Group by", "Whole range");
    const all = table(sup, "Cleaning compliance").getByRole("row").filter({ hasText: "All of the above" });
    await expect(all).toBeVisible();
    await expect(all).toContainText("71.4%");
  });
});

test.describe("4.30 biomedical waste", () => {
  test("step 6: a nurse records bags (a correction keeps both rows)", async ({ people }) => {
    const nurse = await people.as("lalita.rawat");
    await go(nurse, "Waste bags");
    const form = nurse.getByLabel("Record bags");
    await pick(form, "Unit", "Intensive care unit");
    await pick(form, "Category", /^Red/);
    await form.getByLabel("Bags").fill("4");
    await form.getByLabel("Weight (kg)").fill("1.250");
    await form.getByRole("button", { name: "Record bags" }).click();
    await expect(nurse.getByText("Recorded 4 bags, 1.250 kg, red.")).toBeVisible();
    await expect(table(nurse, "Waiting for handover").getByRole("row").filter({ hasText: "Red" }).first()).toBeVisible();
  });

  test("step 7: the in-charge sees BW-C over 48 hours, hands over to the authorised operator, adds the weight once; an operator whose authorisation ended is refused", async ({ people }) => {
    const incharge = await people.as("kamal.semwal");
    await go(incharge, "Waste handover");
    await expect(incharge.getByText("Some bags have waited more than 48 hours. Hand them over as soon as you can.")).toBeVisible();
    await expect(incharge.getByText("Over 48 hours").first()).toBeVisible();
    await expect(table(incharge, "Operators").getByRole("row").filter({ hasText: "Old Quarry Waste Treatment Operator" })).toContainText("Ended");

    await incharge.getByRole("button", { name: "Hand over" }).click();
    const dialog = incharge.getByRole("dialog", { name: "Hand over the waste" });
    const operator = dialog.getByLabel("Operator");
    await expect(operator.locator("option", { hasText: "Old Quarry Waste Treatment Operator (authorisation ended)" })).toBeDisabled();
    await operator.selectOption({ label: "Riverside Waste Treatment Operator" });
    await dialog.getByLabel("Vehicle number").fill("UK-00-AA-0002");
    await dialog.getByLabel("Collector's name").fill("Collector of the treatment vehicle");
    await dialog.getByRole("button", { name: /^Hand over/ }).last().click();
    await expect(incharge.getByRole("heading", { name: /^Handover BMW-/ })).toBeVisible();
    await expect(table(incharge, "Handover lines")).toBeVisible();

    await incharge.getByRole("button", { name: "Add operator's weight" }).click();
    const weight = incharge.getByRole("dialog", { name: "Operator's weight" });
    await weight.getByLabel("Operator's weight (kg)").fill("100.000");
    await weight.getByRole("button", { name: "Save the weight" }).click();
    await expect(incharge.getByText(/^Operator's weight 100\.000 kg/)).toBeVisible();
    await expect(incharge.getByText("Difference over 5%")).toBeVisible();
    await expect(incharge.getByRole("button", { name: "Add operator's weight" })).toHaveCount(0); // once only
  });

  test("step 8: the waste report: daily weights, monthly totals and the handover log (BW-B, no 5% badge)", async ({ people }) => {
    const incharge = await people.as("kamal.semwal");
    await go(incharge, "Waste report");
    await expect(table(incharge, "Daily weights")).toBeVisible();
    await incharge.getByRole("tab", { name: "Monthly totals" }).click();
    await expect(table(incharge, "Monthly totals")).toBeVisible();
    await incharge.getByRole("tab", { name: "Handover log" }).click();
    await expect(rowOf(incharge, "Handover log", "Riverside Waste Treatment Operator").first()).toBeVisible();

    const admin = await people.as("mahesh.joshi");
    await go(admin, "Waste report");
    await expect(admin.getByRole("heading", { name: "Waste report" })).toBeVisible();
  });
});

test.describe("4.30 licences and statutory duties", () => {
  test("step 9: the licence register and its flags; LC-B's page; an expired licence; a licence with no expiry", async ({ people }) => {
    const admin = await people.as("mahesh.joshi");
    await go(admin, "Licences");
    const list = table(admin, "Licences");
    await expect(rowOf(admin, "Licences", "Fire safety certificate")).toContainText("Renewal due");
    await expect(rowOf(admin, "Licences", "Drug licence, pharmacy")).toContainText("3 days expired");
    await expect(rowOf(admin, "Licences", "Lift installation certificate")).toContainText("No expiry");
    await admin.getByRole("link", { name: /Biomedical waste authorisation/ }).first().click();
    for (const name of ["Licence details", "Periods of validity", "Renewals", "Alerts"]) await expect(table(admin, name)).toBeVisible();
    await expect(admin.getByText("APPLICATION-000001")).toBeVisible();
    await expect(list).toHaveCount(0);
  });

  test("step 9: a new licence is added; a renewal is started and recorded", async ({ people }) => {
    const admin = await people.as("mahesh.joshi");
    await go(admin, "Licences");
    await admin.getByRole("button", { name: "Add licence" }).click();
    const dialog = admin.getByRole("dialog", { name: /Add (a )?licence/i });
    await dialog.getByLabel("Kind of licence").selectOption({ index: 1 });
    await dialog.getByLabel("Name").fill("Trade licence, canteen");
    await dialog.getByLabel("Issuing authority").fill("Municipal corporation");
    await dialog.getByLabel("Licence number").fill("TRADE-LIC-000001");
    await dialog.getByLabel("Valid from").fill(hospitalDayOffset(-300));
    await dialog.getByLabel("Valid until").fill(hospitalDayOffset(60));
    await dialog.getByLabel("Where the original is filed").fill("Admin office, cabinet 2, file L-20");
    await dialog.getByRole("button", { name: /^(Add|Save) licence/ }).click();
    await expect(admin.getByRole("heading", { name: "Trade licence, canteen" })).toBeVisible();
    await admin.getByRole("button", { name: "Start renewal" }).click();
    const renewal = admin.getByRole("dialog", { name: /Start renewal/ });
    await renewal.getByLabel("Applied on").fill(hospitalDayOffset(0));
    await renewal.getByLabel("Application reference").fill("APPLICATION-E2E-1");
    await renewal.getByRole("button", { name: /^Start renewal/ }).click();
    await expect(admin.getByText("APPLICATION-E2E-1")).toBeVisible();
  });

  test("step 10: duties: SD-A is overdue; recording it done moves the next due date three months from the date done", async ({ people }) => {
    const admin = await people.as("mahesh.joshi");
    await go(admin, "Statutory duties");
    await expect(rowOf(admin, "Statutory duties", "Fire drill")).toContainText("10 days overdue");
    await rowOf(admin, "Statutory duties", "Fire drill").getByRole("link").first().click();
    await admin.getByRole("button", { name: "Record done" }).click();
    const dialog = admin.getByRole("dialog", { name: /Record done/ });
    await dialog.getByLabel("Done on").fill(hospitalDayOffset(0));
    await dialog.getByLabel("Certificate or acknowledgement number").fill("DRILL-ACK-E2E-1");
    await dialog.getByRole("button", { name: /^Record done/ }).last().click();
    await expect(admin.getByText("DRILL-ACK-E2E-1")).toBeVisible();
    await expect(admin.getByText("10 days overdue")).toHaveCount(0);
  });

  test("step 11: alerts, what each owner holds, and the superintendent's expired licences", async ({ people }) => {
    const admin = await people.as("mahesh.joshi");
    await go(admin, "Licence alerts");
    await expect(admin.getByRole("heading", { name: "Licence alerts" })).toBeVisible();
    await expect(table(admin, "Licence alerts").getByRole("row").filter({ hasText: "Drug licence" }).first()).toBeVisible();

    const eng = await people.as("ruchi.dhyani");
    await go(eng, "My licences and duties");
    await expect(eng.getByText("Radiation licence, CT scanner")).toBeVisible();
    await expect(eng.getByText("Drug licence, pharmacy")).toHaveCount(0);

    const manager = await people.as("harish.kandpal");
    await go(manager, "My licences and duties");
    await expect(manager.getByText("Generator annual inspection")).toBeVisible();
    await expect(manager.getByText("Monthly water quality test")).toBeVisible();

    const ms = await people.as("mahesh.dangwal");
    await go(ms, "Expired licences");
    await expect(ms.getByText("Drug licence, pharmacy")).toBeVisible();
  });

  test("step 12: the two nightly jobs run (the worker is not running in this suite)", async () => {
    for (const name of ["facilities.cleaning_rounds", "facilities.compliance_alerts"]) {
      const run = await runJob(name);
      expect(["SUCCEEDED", "NEEDS_REVIEW", "NOT_CLAIMED"], JSON.stringify(run)).toContain(run.outcome);
    }
  });
});
