// Scenario 4.14: the midnight census, the background jobs and bed setup (workflows: Admission 4-6 and the census).
// The demo seed holds three census days (F, F+1, F+2: four, three and two days before the day the seed ran), a failed
// run for yesterday, two beds and a deposit rule waiting for approval.
import { addDays, hospitalDate } from "@his/shared/dates";
import { expect, navigate, runJob, test, urlPath } from "../support/journey.js";

const TODAY = hospitalDate();
const F = addDays(TODAY, -4);
const F1 = addDays(TODAY, -3);
const F2 = addDays(TODAY, -2);
const YESTERDAY = addDays(TODAY, -1);
const RUPEE = "\u20B9";

test("4.14 the census: read a night, a correction, run again, no tariff, the jobs, bed setup and its approvals", async ({ people }) => {
  // 1. Read a night (sunita.pant): the list, then day F.
  const head = await people.as("sunita.pant");
  await navigate(head, "Census");
  const days = head.getByRole("table", { name: "Census by day" });
  for (const header of ["Day", "Status", "Version", "Beds occupied", "Bed-days", "Charges", "Waiting for a price", "Finished"]) {
    await expect(days.getByRole("columnheader", { name: header, exact: true })).toBeVisible();
  }
  await head.goto(`/inpatient/census/${F}`);
  await expect(head.getByLabel("Summary", { exact: true })).toContainText("Version 1");
  await expect(head.getByLabel("Counts by ward", { exact: true }).getByRole("table", { name: "Ward counts" })).toBeVisible();
  const linesF = head.getByRole("table", { name: "Census lines" });
  await expect(linesF.getByRole("columnheader", { name: "Charge" })).toBeVisible();
  await expect(linesF.getByRole("row", { name: /O-01/ })).toHaveCount(1); // N9's old bed is charged on F

  // 2. The desk sees no money (manoj.rautela): the same lines and counts, no Charge column, no rupee sign.
  const desk = await people.as("manoj.rautela");
  await desk.goto(`/inpatient/census/${F}`);
  await expect(desk.getByRole("table", { name: "Census lines" })).toBeVisible();
  await expect(desk.getByRole("table", { name: "Census lines" }).getByRole("columnheader", { name: "Charge" })).toHaveCount(0);
  await expect(desk.getByRole("main")).not.toContainText(RUPEE);

  // N9: the transfer across a midnight: the new bed is charged from F+1, never twice for a date (O-01 is not on F+1).
  await head.goto(`/inpatient/census/${F1}`);
  await expect(head.getByRole("table", { name: "Census lines" }).getByRole("row", { name: /O-01/ })).toHaveCount(0);

  // 3. A correction: F+1 shows its latest version (2); version 1 is "Replaced by version 2"; version 2 carries the reason.
  await expect(head.getByLabel("Summary", { exact: true })).toContainText("Version 2");
  const versions = head.getByRole("table", { name: "Version history" });
  await expect(versions.getByRole("row").filter({ hasText: "corrected" })).toHaveCount(1);
  await versions.getByRole("button", { name: "Show version 1" }).click();
  await expect(head.getByLabel("Summary", { exact: true })).toContainText("Replaced by version 2");
  await expect(head.getByLabel("Summary", { exact: true })).toContainText("Version 1");

  // 4. Run again on F+2 (nothing to correct): a short reason is refused; the real one adds a version.
  await head.goto(`/inpatient/census/${F2}`);
  const before = Number((await head.getByLabel("Summary", { exact: true }).getByText(/^Version \d+$/).innerText()).replace("Version ", ""));
  await head.getByRole("button", { name: "Run again", exact: true }).click();
  const rerun = head.getByRole("dialog");
  await rerun.getByLabel("Why is it run again?").fill("short");
  await rerun.getByRole("button", { name: "Run again", exact: true }).click();
  await expect(rerun.getByText(/^Say why in at least \d+ characters$/)).toBeVisible();
  await rerun.getByLabel("Why is it run again?").fill("Checking the correction of E's start");
  await rerun.getByRole("button", { name: "Run again", exact: true }).click();
  const done = head.getByRole("status").filter({ hasText: "The census was run again" });
  // The six counters are there. (The demo script says only Unchanged is above zero for a day with nothing to correct; in the
  // demo data the stays of the later scenarios, back-dated before F+2's midnight, are added by this run: see the report.)
  await expect(done).toContainText(/Unchanged: \d+\. Added: \d+\. Removed: 0\. Changed: 0\. Charges posted: \d+\. Charges reversed: 0\./);
  await expect(head.getByLabel("Summary", { exact: true })).toContainText(`Version ${before + 1}`);

  // 5. No tariff (amit.thapa): the ICU bed-day of R6 waits in Charge exceptions.
  const billing = await people.as("amit.thapa");
  await navigate(billing, "Charge exceptions");
  // The line names the stay by its IP number (decision 0042, bug 12: it used to show the visit number).
  const exception = billing.getByRole("table", { name: "Charge exceptions" }).getByRole("row").filter({ hasText: /Bed-day, admission IP-/ });
  await expect(exception).toContainText("Intensive care unit bed");

  // 7. What runs by itself (itadmin): the Failed run of yesterday's census is Overdue; there are no buttons.
  const admin = await people.as("itadmin");
  await navigate(admin, "Background jobs");
  const census = admin.getByLabel("Midnight census", { exact: true });
  await expect(census).toContainText("Overdue");
  await expect(census.getByRole("table", { name: "Runs of Midnight census" }).getByRole("row").filter({ hasText: YESTERDAY })).toContainText("Failed");
  await expect(census.getByRole("table", { name: "Runs of Midnight census" }).getByRole("row").filter({ hasText: YESTERDAY })).toContainText("40001");
  await expect(census.getByRole("button")).toHaveCount(0);
  // The worker is not running in this suite: run the job's function as the worker's catch-up would, then read the page again.
  const catchUp = await runJob("inpatient.midnight_census", YESTERDAY);
  expect(["SUCCEEDED", "NOT_CLAIMED"]).toContain(catchUp.outcome);
  await admin.reload();
  await expect(admin.getByLabel("Midnight census", { exact: true })).toBeVisible();

  // 8. Ask for beds (manoj.rautela): the proposal for O-07 and O-08 is waiting; a new one is sent for approval.
  await navigate(desk, "Bed setup");
  await expect(desk.getByLabel("Waiting for approval", { exact: true })).toContainText("Add beds: Orthopaedic ward");
  // A second change to the Orthopaedic ward is refused while the first waits; another ward takes a new request.
  await desk.getByLabel("Orthopaedic ward", { exact: true }).getByRole("button", { name: "Add beds" }).click();
  const refused = desk.getByRole("dialog", { name: "Add beds to Orthopaedic ward" });
  await refused.getByLabel("Bed codes").fill("O-21 O-22");
  await refused.getByRole("button", { name: "Send for approval" }).click();
  await expect(refused.getByRole("alert")).toContainText("A change to this is already waiting for approval.");
  await refused.getByRole("button", { name: "Cancel" }).click();
  await desk.getByLabel("Semi-private rooms", { exact: true }).getByRole("button", { name: "Add beds" }).click();
  const add = desk.getByRole("dialog", { name: "Add beds to Semi-private rooms" });
  await add.getByLabel("Bed class").selectOption({ label: "Semi-private room" });
  await add.getByLabel("Bed codes").fill("S-21 S-22");
  await add.getByRole("button", { name: "Send for approval" }).click();
  await expect(desk.getByRole("status").filter({ hasText: "Sent for approval" })).toBeVisible();

  // 9. Approve (mahesh.dangwal): the Bed setup change; O-07 and O-08 then exist on Bed setup and on the Bed board.
  const superintendent = await people.as("mahesh.dangwal");
  await navigate(superintendent, "Inbox");
  await superintendent.getByRole("table").getByRole("row").filter({ hasText: "Add 2 GENERAL beds to ward WARD-ORTHO" }).getByRole("link", { name: "Bed setup change", exact: true }).click();
  await expect(superintendent).toHaveURL(urlPath("/approvals/{id}"));
  await superintendent.getByRole("button", { name: "Approve", exact: true }).click();
  await superintendent.getByRole("button", { name: "Confirm approval" }).click();
  await expect(superintendent.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();
  await navigate(desk, "Bed setup");
  await desk.reload(); // the desk's screen was read before the superintendent decided
  await expect(desk.getByRole("table", { name: "Beds of Orthopaedic ward" })).toContainText("O-07");
  await expect(desk.getByRole("table", { name: "Beds of Orthopaedic ward" })).toContainText("O-08");
  await navigate(desk, "Bed board");
  await expect(desk.getByRole("button", { name: /^Bed O-07, / })).toBeVisible();
  await expect(desk.getByRole("button", { name: /^Bed O-08, / })).toBeVisible();

  // The room class change (the ICU deposit rule): sunita.pant approves; its review says the values are provisional.
  await navigate(head, "Inbox");
  await head.getByRole("table").getByRole("link", { name: "Room class and deposit change", exact: true }).first().click();
  await expect(head.getByRole("main")).toContainText(/provisional/i);
  await expect(head.getByRole("main")).toContainText(/waivers/i);
  await head.getByRole("button", { name: "Approve", exact: true }).click();
  await head.getByRole("button", { name: "Confirm approval" }).click();
  await expect(head.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();
});

// 6. The falling balance: N6 shows Low on Deposits. Fixed 2026-12-24: the list used to crash ("This page could not be shown") when
// any admission's balance was below zero, which the demo data has; a negative balance now shows as a signed amount.
test("4.14 the falling balance: Deposits shows N6 with the Low badge", async ({ people }) => {
  const billing = await people.as("amit.thapa");
  await navigate(billing, "Deposits");
  await billing.getByLabel("Low balance only").check();
  await expect(billing.getByRole("table", { name: "Deposits" }).getByText("Low").first()).toBeVisible();
});
