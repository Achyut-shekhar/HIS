// Scenario 4.2: a critical value and the medical superintendent's overdue view. The seeded open haemoglobin (and the
// radiology finding) are listed with their tags; the technician records who was told; a live haemoglobin of 6.1 raises a
// new entry that the doctor acknowledges on the visit page; the closed entries show how they were closed.
// The demo seed invents new patient names on every run, so the cases are found by what they show, and their names read
// from the screen.
// Not covered: an entry turning Overdue and the overdue count in the menu: that needs 30 minutes after the seed, and no
// journey may wait or move the clock. The page's "None overdue" badge (or the count) is asserted instead.
import { expect, navigate, test } from "../support/journey.js";
import { collectFor, findReadyVisit, openFirstVisit, receiveSample, showClosed } from "../support/p1.js";

const entries = (page) => page.locator('[aria-label^="Critical value of "]');
const nameOf = async (card) => (await card.getAttribute("aria-label")).replace(/^Critical value of /, "");
const entryCard = (page, patient) => page.locator(`[aria-label="Critical value of ${patient}"]`);

test("scenario 4.2: critical values are told and closed, a live 6.1 is acknowledged by the doctor", async ({ people }) => {
  // Step 1: the medical superintendent reads Needs action.
  const superintendent = await people.as("mahesh.dangwal");
  await navigate(superintendent, "Critical values");
  await expect(superintendent.getByRole("heading", { name: "Critical values", exact: true }).first()).toBeVisible();
  await expect(superintendent.getByText("Nobody is sent a message: look at this screen.")).toBeVisible();
  const openHb = entries(superintendent).filter({ hasText: "Complete blood count: Haemoglobin" }).first();
  await expect(openHb).toBeVisible();
  const hbPatient = await nameOf(openHb);
  await expect(openHb).toContainText("Critical low");
  await expect(openHb).toContainText("Open for");
  await expect(openHb.getByText("Lab", { exact: true })).toBeVisible();
  const finding = entries(superintendent).filter({ hasText: "CT head" }).first();
  const findingPatient = await nameOf(finding);
  await expect(finding.getByText("Radiology", { exact: true })).toBeVisible();
  await expect(finding).toContainText("Critical finding");
  // A fresh stack has nothing open for 30 minutes yet; the page says so in a badge, never by a message.
  await expect(superintendent.getByText(/^(None overdue|\d+ overdue)$/)).toBeVisible();

  // Step 2: the technician records who was told: the form refuses an empty record, then closes the entry.
  const technician = await people.as("kiran.mamgain");
  await navigate(technician, "Critical values");
  const hbEntry = entryCard(technician, hbPatient);
  await hbEntry.getByRole("button", { name: /^Record who was told/ }).click();
  const dialog = technician.getByRole("dialog", { name: "Record who was told" });
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog.getByText("Enter the name of the person told (2 to 80 characters)")).toBeVisible();
  await expect(dialog.getByText("Choose phone or in person")).toBeVisible();
  await expect(dialog.getByText("Confirm the person read the value back")).toBeVisible();
  await dialog.getByLabel("Name of the person told").fill("Dr Anil Joshi");
  await dialog.getByLabel("Their role").fill("Ordering doctor");
  await dialog.getByLabel("How they were told").click();
  await technician.getByRole("option", { name: "By phone" }).click();
  await dialog.getByLabel("They read the value back to me").check();
  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(hbEntry).toHaveCount(0);
  await showClosed(technician);
  const closedHb = entryCard(technician, hbPatient);
  await expect(closedHb).toContainText("Told");
  await expect(closedHb).toContainText("Dr Anil Joshi (Ordering doctor), by phone");
  await expect(closedHb).toContainText("read back");

  // Step 3: a live critical value. Collect a CBC, receive it, enter Haemoglobin 6.1 and verify.
  const phlebotomist = await people.as("suresh.kunwar");
  const live = await findReadyVisit(phlebotomist, { has: "Complete blood count" });
  const [sampleNo] = await collectFor(phlebotomist, live.name);
  await receiveSample(technician, sampleNo);
  await navigate(technician, "Lab worklist");
  await technician.getByRole("link", { name: `Open Complete blood count of ${live.name}` }).click();
  await technician.getByLabel("Result for Haemoglobin").fill("6.1");
  await technician.getByLabel("Result for Total leucocyte count").fill("7.2");
  await technician.getByLabel("Result for Platelet count").fill("250");
  await technician.getByRole("button", { name: "Save results" }).click();
  await expect(technician.getByText("Flags and delta checks are shown against each value.")).toBeVisible();
  await technician.getByRole("button", { name: "Verify" }).click();
  await expect(technician.getByText("A critical value was found: tell the doctor and record who was told.")).toBeVisible();
  await expect(technician.getByRole("link", { name: "Open Critical values to record who was told" })).toBeVisible();

  // The doctor's visit page shows the banner, and Acknowledge closes it.
  const doctor = await people.as("anil.joshi");
  await openFirstVisit(doctor, live.uhid, live.name);
  const banner = doctor.getByRole("alert").filter({ hasText: "Critical value: Complete blood count" });
  await expect(banner).toContainText("Haemoglobin 6.1 (critical low). Verified by the lab, not yet released.");
  await banner.getByRole("button", { name: "Acknowledge" }).click();
  // The entry is closed: the button goes. The alert itself stays until the report is released (the value is still unreleased).
  await expect(banner.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);

  // It is closed for everybody: the superintendent reads it under Closed, acknowledged by the doctor.
  await navigate(superintendent, "Critical values");
  await showClosed(superintendent);
  await superintendent.getByRole("button", { name: "Refresh" }).click();
  const acknowledged = entryCard(superintendent, live.name);
  await expect(acknowledged).toContainText("Haemoglobin 6.1");
  await expect(acknowledged).toContainText("Acknowledged by the doctor");

  // Step 4: a critical imaging finding is closed the same way; lab and radiology entries show together with their tag.
  const radiologist = await people.as("ritu.kothiyal");
  await navigate(radiologist, "Critical values");
  const rad = entryCard(radiologist, findingPatient);
  await expect(rad.getByText("Radiology", { exact: true })).toBeVisible();
  await rad.getByRole("button", { name: /^Record who was told/ }).click();
  const radDialog = radiologist.getByRole("dialog", { name: "Record who was told" });
  await radDialog.getByLabel("Name of the person told").fill("Dr Anil Joshi");
  await radDialog.getByLabel("Their role").fill("Ordering doctor");
  await radDialog.getByLabel("How they were told").click();
  await radiologist.getByRole("option", { name: "In person" }).click();
  await radDialog.getByLabel("They read the finding back to me").check();
  await radDialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(radDialog).toHaveCount(0);
  await expect(rad).toHaveCount(0);

  // The superintendent now sees the lab entries and the radiology entry under Closed, each tagged.
  await navigate(superintendent, "Critical values");
  await showClosed(superintendent);
  await superintendent.getByRole("button", { name: "Refresh" }).click(); // the lists are read every minute: Refresh reads them now
  await expect(entryCard(superintendent, findingPatient).getByText("Radiology", { exact: true })).toBeVisible();
  await expect(entryCard(superintendent, hbPatient).getByText("Lab", { exact: true })).toBeVisible();
});
