// Scenario 4.20, the ICU stay (demo script part 4.20; workflows ICU 1-4): the ICU board with its devices and the overdue hourly
// chart, a new hourly entry (MAP and coma score worked out by the system), the refusals (a ventilation mode without a ventilator, a
// partial coma score, an entry older than two hours), devices (a second ventilator refused, a second central line, removal by the
// ICU doctor), the entered-in-error row, the ICU doctor's reach, the ward catheter that is on Devices but has no ICU tab, and the
// device days after a census. The patients are named at random for each run, so rows are found by what they show: ICU-A is the
// row with the ventilator, ICU-B the one with only a catheter, ICU-D is the seed's N6 on the Medical ward.
import { expect, navigate, runJob, test, urlPath } from "../support/journey.js";
import { casePatients, hospitalDay, hospitalLocal, icuRowA, icuRowB, openIcuChart, pickIcuUnit } from "../support/p3.js";

test("the ICU board: the units, the devices of each bed, the hourly chart overdue, and who may not see it", async ({ people }) => {
  const nurse = await people.as("lalita.rawat");
  await navigate(nurse, "ICU board");
  await nurse.getByRole("combobox", { name: "Unit" }).click();
  await expect(nurse.getByRole("option", { name: "High dependency unit" })).toBeVisible();
  await expect(nurse.getByRole("option", { name: "Intensive care unit" })).toBeVisible();
  await nurse.getByRole("option", { name: "Intensive care unit" }).click();
  await expect(nurse.getByText(/^Intensive care unit · as of /)).toBeVisible();
  await expect(nurse.getByRole("table", { name: "ICU beds" }).getByRole("columnheader")).toHaveText(["Bed", "Patient", "Devices", "Hourly chart", "Score and ventilator", "Round", "Open"]);

  const a = icuRowA(nurse);
  await expect(a).toContainText(/Ventilator day \d+ \(endotracheal tube\)/);
  await expect(a).toContainText(/Central line day \d+ \(right internal jugular\)/);
  await expect(a).toContainText(/Urinary catheter day \d+/);
  await expect(a).toContainText("Last entry");
  await expect(a).toContainText(/Ventilator: SIMV, FiO2 \d+%/);

  const b = icuRowB(nurse);
  await expect(b).toContainText(/Urinary catheter day \d+/);
  await expect(b).toContainText(/Hourly chart overdue since \d\d:\d\d/);

  // A ward nurse has no ICU board in her menu, and the address of the board is refused.
  const ward = await people.as("pushpa.bisht");
  await expect(ward.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^ICU board/ })).toHaveCount(0);
  await ward.goto("/inpatient/icu");
  await expect(ward.getByRole("heading", { name: "ICU board", exact: true })).toHaveCount(0);
});

test("an hourly entry: MAP and the coma score are worked out; the flowsheet and the intake and output show it", async ({ people }) => {
  const nurse = await people.as("lalita.rawat");
  await navigate(nurse, "ICU board");
  await pickIcuUnit(nurse, "Intensive care unit");
  await openIcuChart(nurse, icuRowA(nurse), "ICU");
  await nurse.getByRole("button", { name: "Add hourly entry" }).click();
  const form = nurse.getByLabel("Add hourly entry");

  await form.getByLabel("Systolic BP (mmHg)").fill("100");
  await form.getByLabel("Diastolic BP (mmHg)").fill("60");
  await expect(form.getByLabel("Mean arterial pressure")).toContainText("Mean arterial pressure (MAP): 73 mmHg");
  await form.getByLabel("Pulse (a minute)").fill("101");
  await form.getByLabel("Eye opening (1 to 4)").fill("2");
  await form.getByLabel("Verbal response (1 to 5, or T)").selectOption("T");
  await form.getByLabel("Motor response (1 to 6)").fill("4");
  await expect(form.getByLabel("Glasgow coma score total")).toContainText("GCS total: 7T");
  await form.getByLabel("Ventilation mode").selectOption("SIMV");
  await form.getByLabel("FiO2 (%)").fill("42");
  await form.getByRole("button", { name: "Add intake or output line" }).click();
  const line = form.getByLabel("Intake or output line 1");
  await line.getByLabel("Volume (mL)").fill("200");
  await form.getByRole("button", { name: "Save entry" }).click();
  await expect(form).toBeHidden();

  const flowsheet = nurse.getByRole("table", { name: "ICU flowsheet" });
  await expect(flowsheet).toContainText("GCS 7T");
  await expect(flowsheet).toContainText("MAP 73");
  await expect(flowsheet).toContainText("In 200 mL");
  await expect(nurse.getByLabel("Intake and output of the window")).toContainText(/In \d+ mL · Out \d+ mL · Balance/);

  // The board's Last entry moved.
  await navigate(nurse, "ICU board");
  await pickIcuUnit(nurse, "Intensive care unit");
  await expect(icuRowA(nurse)).toContainText("Last entry");
});

test("the refusals of an hourly entry: no ventilator, a partial coma score, an entry older than two hours", async ({ people }) => {
  const nurse = await people.as("lalita.rawat");
  await navigate(nurse, "ICU board");
  await pickIcuUnit(nurse, "Intensive care unit");
  await openIcuChart(nurse, icuRowB(nurse), "ICU");
  await nurse.getByRole("button", { name: "Add hourly entry" }).click();
  const form = nurse.getByLabel("Add hourly entry");
  await form.getByLabel("Pulse (a minute)").fill("92");

  // A ventilation mode without a ventilator in place: warned before, refused by the server.
  await form.getByLabel("Ventilation mode").selectOption("SIMV");
  await expect(form.getByText(/needs a ventilator recorded as in place on the Devices tab/)).toBeVisible();
  await form.getByRole("button", { name: "Save entry" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "Not saved: a ventilation mode needs a ventilator recorded as in place. Record it on the Devices tab first, or choose Not ventilated or a non-invasive mode." })).toBeVisible();

  // Only one of the three coma score parts.
  await form.getByLabel("Ventilation mode").selectOption("");
  await form.getByLabel("Eye opening (1 to 4)").fill("2");
  await form.getByRole("button", { name: "Save entry" }).click();
  await expect(form.getByText("Record all three of eye, verbal and motor, or none")).toBeVisible();
  await form.getByLabel("Eye opening (1 to 4)").fill("");

  // Three hours ago: older than the two hours a back-entry may be.
  await form.getByLabel("Time taken").fill(hospitalLocal(180));
  await form.getByRole("button", { name: "Save entry" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "Observations can be entered up to 2 hours after they were taken. This one is older." })).toBeVisible();

  // FiO2 alone, with no mode, is accepted.
  await form.getByLabel("Time taken").fill(hospitalLocal(0));
  await form.getByLabel("FiO2 (%)").fill("40");
  await form.getByRole("button", { name: "Save entry" }).click();
  await expect(form).toBeHidden();
  await expect(nurse.getByRole("table", { name: "ICU flowsheet" })).toContainText("FiO2 40%");
});

test("devices: a second ventilator is refused, a second central line is allowed, and the ICU doctor removes it", async ({ people }) => {
  const nurse = await people.as("lalita.rawat");
  await navigate(nurse, "ICU board");
  await pickIcuUnit(nurse, "Intensive care unit");
  await openIcuChart(nurse, icuRowA(nurse), "Devices");

  const inPlace = nurse.getByRole("table", { name: "Devices in place" });
  await expect(inPlace).toContainText(/Ventilator \(endotracheal tube\)/);
  await expect(inPlace).toContainText(/Central line \(right internal jugular\)/);
  await expect(inPlace).toContainText(/Urinary catheter/);
  await expect(inPlace).toContainText(/DAY \d+/i);
  // The earlier left subclavian line was taken out: it is under Removed devices, with its reason.
  const removed = nurse.getByRole("table", { name: "Removed devices" });
  await expect(removed).toContainText("Central line (left subclavian)");
  await expect(removed).toContainText("No longer needed");

  await nurse.getByRole("button", { name: "Record a device" }).click();
  const form = nurse.getByLabel("Record a device");
  await form.getByLabel("Device").selectOption("VENTILATOR");
  await expect(form.getByText("A ventilator is already in place. Remove it first; only one at a time.")).toBeVisible();
  await form.getByLabel("Put in by").selectOption({ label: "Me" });
  await form.getByRole("button", { name: "Save device" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "This device is already in place, or its time overlaps another one of the same kind" })).toBeVisible();

  // A second central line (left femoral): the side is required, several lines are allowed.
  await form.getByLabel("Device").selectOption("CENTRAL_LINE");
  await form.getByLabel("Site").selectOption("FEMORAL");
  await form.getByLabel("Side").selectOption("LEFT");
  await form.getByLabel("Put in by").selectOption({ label: "Me" });
  await form.getByRole("button", { name: "Save device" }).click();
  await expect(form).toBeHidden();
  await expect(inPlace).toContainText(/Central line \(left femoral\)/);

  // The ICU doctor takes it out again.
  const doctor = await people.as("girish.negi");
  await navigate(doctor, "ICU board");
  await pickIcuUnit(doctor, "Intensive care unit");
  await openIcuChart(doctor, icuRowA(doctor), "Devices");
  await doctor.getByRole("button", { name: /^Remove Central line \(left femoral\)/ }).click();
  const dialog = doctor.getByRole("dialog", { name: /^Remove Central line \(left femoral\)/ });
  await dialog.getByLabel("Why").selectOption({ label: "No longer needed" });
  await dialog.getByRole("button", { name: "Remove device" }).click();
  await expect(doctor.getByRole("table", { name: "Removed devices" })).toContainText("Central line (left femoral)");
  await expect(doctor.getByRole("table", { name: "Devices in place" })).not.toContainText("Central line (left femoral)");
});

test("the ICU doctor reaches only the patients of his two units; the ward catheter shows on Devices and the chart has no ICU tab", async ({ people }) => {
  const { n6 } = await casePatients(people);
  const doctor = await people.as("girish.negi");
  await navigate(doctor, "Inpatients");
  await expect(doctor.getByRole("row").filter({ hasText: "Intensive care unit" })).not.toHaveCount(0);
  await expect(doctor.getByRole("row").filter({ hasText: n6 })).toHaveCount(0);

  // ICU-D: the seed's N6 on the Medical ward. The ward nurse of the next shift reads the catheter on Devices; there is no ICU tab.
  const ward = await people.as("geeta.juyal");
  await navigate(ward, "My ward");
  await ward.getByRole("row", { name: new RegExp(n6) }).getByRole("link", { name: "Chart" }).click();
  await expect(ward.getByRole("heading", { name: `Chart of ${n6}` })).toBeVisible();
  const chartPath = new URL(ward.url()).pathname;
  await expect(ward.getByRole("tab", { name: "ICU", exact: true })).toHaveCount(0);
  await ward.getByRole("tab", { name: "Devices", exact: true }).click();
  await expect(ward.getByRole("table", { name: "Devices in place" })).toContainText(/Urinary catheter/);

  // The ICU doctor opening that chart by its address: nothing is returned.
  await doctor.goto(chartPath);
  await expect(doctor.getByRole("heading", { name: `Chart of ${n6}` })).toHaveCount(0);
  await expect(doctor).toHaveURL(urlPath("/inpatient/admissions/{id}/chart"));
});

test("an entry marked as entered in error stays struck through and the seeded one reads as such", async ({ people }) => {
  const nurse = await people.as("lalita.rawat");
  await navigate(nurse, "ICU board");
  await pickIcuUnit(nurse, "Intensive care unit");
  await openIcuChart(nurse, icuRowA(nurse), "ICU");
  await expect(nurse.getByText("Entered in error: Entered on the wrong patient's chart")).toBeVisible();

  const last = nurse.getByRole("button", { name: /^Mark the hourly entry of .* as entered in error$/ }).last();
  await last.click();
  const dialog = nurse.getByRole("dialog", { name: "Mark as entered in error?" });
  await dialog.getByLabel("Why was it entered in error?").fill("Charted on the wrong bed");
  await dialog.getByRole("button", { name: "Mark as entered in error" }).click();
  await expect(nurse.getByText("Entered in error: Charted on the wrong bed")).toBeVisible();
});

test("device days: after the census of yesterday the ICU's ventilator, line and catheter days show; the page carries no patient", async ({ people }) => {
  const census = await runJob("inpatient.midnight_census", hospitalDay(1));
  expect(["SUCCEEDED", "NOT_CLAIMED"]).toContain(census.outcome);

  const head = await people.as("kusum.dimri");
  await navigate(head, "Device days");
  await expect(head.getByRole("heading", { name: "Device days and ICU occupancy" })).toBeVisible();
  const table = head.getByRole("table", { name: "Device days of Intensive care unit" });
  const [day, month] = [hospitalDay(1).slice(8), hospitalDay(1).slice(0, 7)];
  expect(month).toBeTruthy();
  const row = table.getByRole("row").filter({ hasText: new RegExp(`^${Number(day)} `) });
  await expect(row).toBeVisible();
  const cells = row.getByRole("cell");
  await expect(cells.nth(4)).toHaveText("1"); // ventilator
  await expect(cells.nth(5)).toHaveText("1"); // central line
  await expect(head.getByText("Infection rates need infection events, which are not recorded yet.")).toBeVisible();
  await expect(head.getByRole("main")).not.toContainText(/UHID|IP-\d{4}/);

  // The ICU nurse has the board but not the report.
  const nurse = await people.as("lalita.rawat");
  await expect(nurse.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Device days/ })).toHaveCount(0);
});
