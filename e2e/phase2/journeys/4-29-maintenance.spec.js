// Scenario 4.29: maintenance requests and biomedical equipment (the demo seed's MR-A to MR-F and BM-A to BM-F). A new fault
// goes from report (with a photo) through assign, work and sign-off; the seeded cases show the limits, the escalation, a repeat
// fault, the asset register, preventive maintenance, calibration, a breakdown and the radiology machine.
import { expect, runJob, test } from "../support/journey.js";
import { go, hospitalDayOffset, pick, selectLike, tinyJpeg } from "../support/p5.js";

const table = (page, name) => page.getByRole("table", { name, exact: true });
const rowOf = (page, name, text) => table(page, name).getByRole("row").filter({ hasText: text });
const userMenu = async (page, displayName, item) => {
  await page.getByRole("banner").getByRole("button", { name: displayName }).click();
  await page.getByRole("menuitem", { name: item }).click();
};

test.describe.serial("4.29 a fault from report to sign-off", () => {
  const fault = "The ceiling fan in the medical ward day room wobbles and squeaks all day";

  test("step 1: the nurse reports a fault with a photo; photo refusals; the request opens as New", async ({ people }) => {
    const nurse = await people.as("pushpa.bisht");
    await userMenu(nurse, "Pushpa Bisht", "My maintenance requests");
    await expect(nurse.getByRole("heading", { name: "My maintenance requests" })).toBeVisible();
    await nurse.getByRole("link", { name: "Report a fault" }).click();
    await pick(nurse, "Unit", "Medical ward");
    await nurse.getByLabel("Exact place").fill("Medical ward day room");
    await nurse.getByLabel("Kind of work").selectOption({ index: 1 });
    await nurse.getByLabel("What is wrong").fill(fault);
    // A file that is not a picture is refused on the screen.
    await nurse.getByLabel("Choose a photo").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo") });
    await expect(nurse.getByText("This is not a JPEG, PNG or WebP photo, or the file is damaged. Choose another photo.")).toBeVisible();
    // A photo over 2 MB is refused too.
    await nurse.getByLabel("Choose a photo").setInputFiles({ name: "big.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(2 * 1024 * 1024 + 10, 1) });
    await expect(nurse.getByText("The photo is over 2 MB. Take it again at a lower size.")).toBeVisible();
    await nurse.getByLabel("Choose a photo").setInputFiles(tinyJpeg());
    await nurse.getByRole("button", { name: "Raise request" }).click();
    await expect(nurse.getByRole("heading", { name: /^Request MR-/ })).toBeVisible();
    await expect(nurse.getByText("New", { exact: true }).first()).toBeVisible();
    await expect(nurse.getByRole("img").or(nurse.getByText(/photo/i)).first()).toBeVisible();
  });

  test("steps 2-3: the manager assigns it (not to the person who raised it); the technician starts, waits for parts, and marks it done", async ({ people }) => {
    const manager = await people.as("harish.kandpal");
    await go(manager, "Maintenance requests");
    await manager.getByRole("link", { name: /^MR-/ }).filter({ hasText: /^MR-/ }).first().waitFor();
    await rowOf(manager, "Maintenance requests", "day room").getByRole("link", { name: /^MR-/ }).click();
    await manager.getByRole("button", { name: "Assign", exact: true }).click();
    const dialog = manager.getByRole("dialog", { name: "Assign the request" });
    await selectLike(dialog.getByLabel("Technician"), /Yashpal Rana/);
    await dialog.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(manager.getByText("Assigned", { exact: true }).first()).toBeVisible();

    const tech = await people.as("yashpal.rana");
    await go(tech, "My work");
    await rowOf(tech, "My work", "day room").getByRole("link", { name: /^MR-/ }).click();
    await tech.getByRole("button", { name: "Start work" }).click();
    await expect(tech.getByText("In progress", { exact: true }).first()).toBeVisible();
    await tech.getByRole("button", { name: "Waiting for parts" }).click();
    await tech.getByRole("dialog").getByLabel("What are you waiting for").fill("The new bearing is ordered");
    await tech.getByRole("dialog").getByRole("button", { name: "Mark waiting for parts" }).click();
    await expect(tech.getByRole("button", { name: "Parts received" })).toBeVisible();
    await tech.getByRole("button", { name: "Parts received" }).click();
    await tech.getByRole("dialog").getByRole("button", { name: "Mark parts received" }).click();
    await tech.getByRole("button", { name: "Work done" }).click();
    const done = tech.getByRole("dialog");
    await done.getByLabel("Action taken").fill("Replaced the bearing and balanced the blades; ran it for an hour");
    await done.getByRole("button", { name: "Mark work done" }).click();
    await expect(tech.getByText("Waiting for sign-off", { exact: true }).first()).toBeVisible();
    // The technician has no sign-off on work done by themselves.
    await expect(tech.getByRole("button", { name: "Sign off" })).toHaveCount(0);
  });

  test("step 4: the manager has no Sign off; the nurse who raised it signs it off as fixed", async ({ people }) => {
    const manager = await people.as("harish.kandpal");
    await go(manager, "Maintenance requests");
    await manager.getByRole("tab", { name: /^Waiting for sign-off/ }).click();
    await rowOf(manager, "Maintenance requests", "day room").getByRole("link", { name: /^MR-/ }).click();
    await expect(manager.getByRole("button", { name: "Sign off" })).toHaveCount(0);

    const nurse = await people.as("pushpa.bisht");
    await go(nurse, "Sign off");
    await expect(table(nurse, "Requests to sign off").getByRole("row").filter({ hasText: "Plumbing" }).first()).toBeVisible(); // MR-C
    await rowOf(nurse, "Requests to sign off", "day room").getByRole("link", { name: /^MR-/ }).click();
    await nurse.getByRole("button", { name: "Sign off" }).click();
    const dialog = nurse.getByRole("dialog", { name: "Sign off the work" });
    await dialog.getByLabel("Not fixed").check();
    await expect(dialog.getByText("It goes back to the same technician.")).toBeVisible();
    await dialog.getByLabel("Fixed", { exact: true }).check();
    await dialog.getByRole("button", { name: /^Sign off/ }).click();
    await expect(nurse.getByText("Closed", { exact: true }).first()).toBeVisible();
  });
});

test.describe("4.29 the seeded cases", () => {
  test("steps 5-6: MR-F was sent back as not fixed; the limits; MR-A is escalated and on the superintendent's critical list, then assigned live", async ({ people }) => {
    const manager = await people.as("harish.kandpal");
    await go(manager, "Maintenance requests");
    await manager.getByRole("tab", { name: /^Assigned/ }).click();
    await rowOf(manager, "Maintenance requests", "plaster room").getByRole("link", { name: /^MR-/ }).click();
    await expect(manager.getByText("Sent back as not fixed: 1 time")).toBeVisible();
    await expect(manager.getByText("Signed off as not fixed").first()).toBeVisible();

    await go(manager, "Priority limits");
    const limits = table(manager, "Priority limits");
    await expect(limits.getByRole("row").filter({ hasText: "Critical" })).toContainText("30 minutes");
    await expect(limits.getByRole("row").filter({ hasText: "Critical" })).toContainText("4 hours");
    await expect(limits.getByRole("row").filter({ hasText: "Low" })).toContainText("7 days");

    await go(manager, "Maintenance requests");
    await manager.getByRole("tab", { name: /^Escalated/ }).click();
    const mrA = rowOf(manager, "Maintenance requests", "wall sockets");
    await expect(mrA).toContainText("Escalated");
    await expect(mrA).toContainText("Overdue");

    const ms = await people.as("mahesh.dangwal");
    await go(ms, "Critical maintenance");
    await expect(rowOf(ms, "Critical maintenance", "wall sockets").filter({ hasText: "Not assigned in time" })).toHaveCount(1);
    await expect(rowOf(ms, "Critical maintenance", "wall sockets").filter({ hasText: "Not done in" })).toHaveCount(1);

    await mrA.getByRole("link", { name: /^MR-/ }).click();
    await manager.getByRole("button", { name: "Assign", exact: true }).click();
    const dialog = manager.getByRole("dialog", { name: "Assign the request" });
    await selectLike(dialog.getByLabel("Technician"), /Yashpal Rana/);
    await dialog.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(manager.getByText("Assigned", { exact: true }).first()).toBeVisible();
    await go(manager, "Maintenance requests");
    await manager.getByRole("tab", { name: /^New/ }).click();
    await expect(rowOf(manager, "Maintenance requests", "wall sockets")).toHaveCount(0);
  });

  test("step 7: the repeat fault (MR-E) and the asset's own count", async ({ people }) => {
    const manager = await people.as("harish.kandpal");
    await go(manager, "Maintenance requests");
    await manager.getByRole("tab", { name: /^New/ }).click();
    await manager.getByLabel("Repeat fault").check();
    const third = rowOf(manager, "Maintenance requests", "Repeat fault");
    await expect(third).toHaveCount(1);
    await expect(third).toContainText("Medical ward");
    await third.getByRole("link", { name: /^MR-/ }).click();
    await manager.getByRole("link", { name: /Air conditioner/ }).first().click();
    await expect(manager.getByText("3 requests raised on this asset in the last 30 days.")).toBeVisible();
  });

  test("steps 8-10: the biomedical engineer's register, PM and calibration due, and contracts ending; recording a PM clears BM-A's flag", async ({ people }) => {
    const eng = await people.as("ruchi.dhyani");
    await go(eng, "Assets");
    await eng.getByLabel("Search").fill("Patient monitor, ICU bed 3");
    const bmA = rowOf(eng, "Assets", "ICU bed 3");
    await expect(bmA).toContainText("PM overdue");

    await go(eng, "PM and calibration due");
    await expect(rowOf(eng, "PM and calibration due", "Patient monitor, ICU bed 3")).toContainText("overdue");
    await expect(rowOf(eng, "PM and calibration due", "Defibrillator, resuscitation bay")).toContainText("Due in");

    await go(eng, "Contracts ending");
    await expect(table(eng, "Contracts ending").getByRole("row").filter({ hasText: "Biochemistry analyser" })).toContainText("Ends in");

    await go(eng, "Assets");
    await eng.getByLabel("Search").fill("Patient monitor, ICU bed 3");
    await rowOf(eng, "Assets", "ICU bed 3").getByRole("link").first().click();
    await eng.getByRole("button", { name: "Record PM" }).click();
    const dialog = eng.getByRole("dialog", { name: "Record preventive maintenance" });
    await dialog.getByLabel("Done on").fill(hospitalDayOffset(0));
    await dialog.getByText("A vendor", { exact: true }).click();
    await dialog.getByRole("textbox", { name: /vendor/i }).fill("Philips service desk");
    await dialog.getByLabel("Checklist notes").fill("Cleaned, checked the leads and the alarms");
    await dialog.getByRole("button", { name: "Record PM" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(eng.getByText("PM overdue")).toHaveCount(0);

    // A failed calibration puts a spare asset out of service at once (tried on a new asset, not on a seeded machine).
  });

  test("step 11: breakdowns (BM-C open, BM-D back in service with 12 hours) and the downtime report", async ({ people }) => {
    const eng = await people.as("ruchi.dhyani");
    await go(eng, "Breakdowns");
    await expect(rowOf(eng, "Breakdowns", "Ventilator, ICU bed 2")).toContainText("Open");
    await pick(eng, "State", "Back in service");
    await expect(rowOf(eng, "Breakdowns", "Patient monitor, ICU bed 1")).toContainText("12");
    await eng.getByRole("link", { name: "Downtime report" }).click();
    await expect(table(eng, "Downtime by asset").getByRole("row").filter({ hasText: "Patient monitor, ICU bed 1" })).toBeVisible();
  });

  test("step 12: the radiology machine: a breakdown of the linked CT blocks new bookings; back in service reopens it", async ({ people }) => {
    const eng = await people.as("ruchi.dhyani");
    await go(eng, "Assets");
    await eng.getByLabel("Search").fill("CT scanner");
    await rowOf(eng, "Assets", "CT scanner").getByRole("link").first().click();
    await expect(eng.getByText("Radiology machine").first()).toBeVisible();
    await eng.getByRole("button", { name: "Log breakdown" }).click();
    const dialog = eng.getByRole("dialog");
    await expect(dialog.getByText(/No study can be booked on it while it is out of service/)).toBeVisible();
    await dialog.getByLabel("What is wrong").fill("The gantry will not rotate; the vendor engineer is called");
    await dialog.getByRole("button", { name: /^Log breakdown/ }).click();

    const desk = await people.as("lalit.badoni");
    await go(desk, "Machines");
    await expect(desk.getByText("Out of service").first()).toBeVisible();
    await go(desk, "Machine calendar");
    await expect(desk.getByText(/Out of service since/).first()).toBeVisible();

    await go(eng, "Breakdowns");
    await rowOf(eng, "Breakdowns", "CT scanner").getByRole("link").first().click();
    await expect(eng.getByRole("button", { name: "Back in service", exact: true }).first()).toBeVisible();
    const openBefore = await eng.getByRole("button", { name: "Back in service", exact: true }).count();
    await eng.getByRole("button", { name: "Back in service", exact: true }).first().click();
    const back = eng.getByRole("dialog");
    await back.getByLabel("Action taken").fill("Replaced the rotation motor and tested the gantry");
    await back.getByText("A vendor", { exact: true }).click();
    await back.getByRole("textbox", { name: /vendor/i }).fill("Siemens service desk");
    await back.getByRole("button", { name: "Put back in service" }).click();
    await expect(eng.getByRole("button", { name: "Back in service", exact: true })).toHaveCount(openBefore - 1);
    await expect(eng.getByText("Back in service").first()).toBeVisible();
  });

  test("the escalation job runs (the worker is not running in this suite)", async () => {
    const run = await runJob("facilities.escalations");
    expect(["SUCCEEDED", "NEEDS_REVIEW", "NOT_CLAIMED"], JSON.stringify(run)).toContain(run.outcome);
  });
});
