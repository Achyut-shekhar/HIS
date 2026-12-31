// Scenario 4.31 (demo script): incidents (report, confidentiality, grading, investigating, actions, closing) and alerts (the bell, My alerts,
// the alert page, escalation, All alerts, the times). The people and cases are the demo script's IN-A to IN-F and AL-A to AL-D; the cases are
// found on screen by kind, unit, level and words, never by a name or a number the screen does not show (an alert's title names the test, not
// the value). Written to pass once on a fresh stack, in this order: the later tests read what the earlier ones did.
import { expect, apiAs, navigate, runJob, test, urlPath } from "../support/journey.js";
import { dialogTitled, hospitalDay, pickPerson, printedText, rowWith, stubPrint, userMenu } from "../support/p6.js";

/** Dr Anil Joshi's critical potassium alerts are "Kidney function tests": AL-A is at level 1, AL-B at level 2 (or 3 once the job has run). */
const kftAt = (table, level) => rowWith(table, "Kidney function tests").filter({ has: table.page().getByRole("cell", { name: String(level), exact: true }) });
const alertTitle = (table) => table.getByRole("link").first();

test("a nurse reports a serious incident; the reporter sees only a plain view, and the quality team and the medical superintendent get an alert", async ({ people }) => {
  const nurse = await people.as("pushpa.bisht");
  await userMenu(nurse, "Pushpa Bisht", "Report an incident");
  await expect(nurse.getByRole("heading", { name: "Report an incident" })).toBeVisible();
  await expect(nurse.getByText("Your name is kept confidential: only the quality team and the medical superintendent see it.")).toBeVisible();
  await expect(nurse.getByText("A complaint about a colleague's conduct goes to HR, not here.")).toBeVisible();

  // The form refuses an empty report.
  await nurse.getByRole("button", { name: "Report incident" }).click();
  await expect(nurse.getByRole("alert")).toBeVisible();

  await nurse.getByLabel("Where it happened").selectOption({ label: "Medical ward" });
  await nurse.getByLabel("Kind of incident").selectOption({ label: "Medication error" });
  await nurse.getByLabel("What happened").fill("E2E run: a tenfold dose of an anticoagulant was drawn up and caught at the bedside by a second nurse.");
  await nurse.getByLabel("How much harm was done").selectOption({ label: "Severe harm" });
  await nurse.getByLabel("Patient UHID").fill("UH0000000000");
  await nurse.getByRole("button", { name: "Report incident" }).click();

  await expect(nurse).toHaveURL(urlPath("/quality/incidents/{id}"));
  const heading = nurse.getByRole("heading", { name: /^Incident IR-/ });
  await expect(heading).toBeVisible();
  const number = (await heading.innerText()).replace("Incident ", "").trim();
  await expect(nurse.getByText("You see this as: Reporter")).toBeVisible();
  // The reporter's view: no grading, no investigator, no patient, no reporter name, no serious flag.
  await expect(nurse.getByText("Grading and investigation")).toHaveCount(0);
  await expect(nurse.getByText("Patient", { exact: true })).toHaveCount(0);
  await expect(nurse.getByText("Reported by", { exact: true })).toHaveCount(0);
  await expect(nurse.getByText("Serious", { exact: true })).toHaveCount(0);

  for (const [username, name] of [["garima.rana", "Garima Rana"], ["mahesh.dangwal", "Dr Mahesh Dangwal"]]) {
    const page = await people.as(username);
    await expect(page.getByRole("link", { name: /^Alerts: \d+ open$/ })).toBeVisible();
    await userMenu(page, name, "My alerts");
    await expect(page.getByRole("heading", { name: "My alerts" })).toBeVisible();
    await expect(page.getByRole("link", { name: `Serious incident ${number}: Medication error in Medical ward` })).toBeVisible();
  }
});

test("My incidents: the reporter reads the closure note of a closed incident and only the status of the others", async ({ people }) => {
  const nurse = await people.as("pushpa.bisht");
  await userMenu(nurse, "Pushpa Bisht", "My incidents");
  const table = nurse.getByRole("table", { name: "Reported by me" });
  for (const head of ["Number", "Reported", "Where", "Kind of incident", "Status", "From the quality team"]) {
    await expect(table.getByRole("columnheader", { name: head })).toBeVisible();
  }
  // IN-E (closed, with the note) and IN-A (to grade, nothing from the quality team).
  const closed = rowWith(table, "Closed", "Documentation");
  await expect(closed).toHaveCount(1);
  await expect(closed).toContainText("Thank you for reporting this before the sample was drawn");
  const toGrade = rowWith(table, "To grade", "Patient fall");
  await expect(toGrade).toHaveCount(1);
  await expect(toGrade).not.toContainText("Thank you");
  await toGrade.getByRole("link").first().click();
  await expect(nurse.getByText("You see this as: Reporter")).toBeVisible();
  await expect(nurse.getByText("Grading and investigation")).toHaveCount(0);
  await expect(nurse.getByRole("button", { name: "Grade", exact: true })).toHaveCount(0);
});

test("the quality team grades: the reporter cannot be the investigator; IN-A is graded with Dr Surendra Panwar", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await navigate(quality, "Incidents");
  await expect(quality.getByRole("heading", { name: "Incidents" })).toBeVisible();
  await expect(quality.getByText("The reporter's name is shown here only: it is confidential everywhere else.")).toBeVisible();
  for (const tab of ["To grade", "Investigating", "Overdue", "Findings recorded", "Closed", "Declined"]) {
    await expect(quality.getByRole("tab", { name: tab })).toBeVisible();
  }

  // The new serious incident of test 1: grading it with its own reporter as investigator is refused.
  const incidents = quality.getByRole("table", { name: "Incidents" });
  const mine = rowWith(incidents, "Medication error", "Medical ward", "Pushpa Bisht");
  await mine.first().getByRole("link").first().click();
  await expect(quality.getByText("You see this as: Quality team or medical superintendent")).toBeVisible();
  await expect(quality.getByText("Pushpa Bisht").first()).toBeVisible();
  await quality.getByRole("button", { name: "Grade", exact: true }).click();
  let dialog = dialogTitled(quality, "Grade the incident");
  await expect(dialog.getByText("Any date from today to 90 days ahead.")).toBeVisible();
  await pickPerson(dialog, "Investigator", "Pushpa Bisht");
  await dialog.getByLabel("Harm").selectOption({ label: "Severe harm" });
  await dialog.getByRole("button", { name: "Grade", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("cannot investigate this incident");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // IN-A: To grade, harm as reported "Mild harm", Medical ward.
  await navigate(quality, "Incidents");
  const inA = rowWith(quality.getByRole("table", { name: "Incidents" }), "Patient fall", "Medical ward", "Pushpa Bisht");
  await expect(inA).toHaveCount(1);
  await expect(inA).toContainText("To grade");
  await inA.getByRole("link").first().click();
  await expect(quality.getByText("Pushpa Bisht").first()).toBeVisible();
  await quality.getByRole("button", { name: "Grade", exact: true }).click();
  dialog = dialogTitled(quality, "Grade the incident");
  await pickPerson(dialog, "Investigator", "Surendra Panwar");
  await dialog.getByRole("button", { name: "Grade", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(quality.getByText("Investigating").first()).toBeVisible();
  await expect(quality.getByText("Dr Surendra Panwar").first()).toBeVisible();
  await expect(quality.getByText("Investigation due", { exact: true })).toBeVisible();
  await expect(quality.getByRole("list", { name: "Timeline" })).toContainText("Graded");
});

test("the investigator sees the reporter as Confidential, records findings and adds an action for a housekeeping supervisor", async ({ people }) => {
  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "My incidents");
  await head.getByRole("tab", { name: "To investigate" }).click();
  const table = head.getByRole("table", { name: "To investigate" });
  const inC = rowWith(table, "Pressure injury");
  await expect(inC).toContainText("Overdue");
  const inA = rowWith(table, "Patient fall");
  await expect(inA).toHaveCount(1);
  await inA.getByRole("link").first().click();
  await expect(head.getByText("You see this as: Investigator")).toBeVisible();
  await expect(head.getByText("Confidential", { exact: true })).toBeVisible();
  await expect(head.getByText("Pushpa Bisht")).toHaveCount(0);
  await expect(head.getByRole("button", { name: "Grade", exact: true })).toHaveCount(0);
  await expect(head.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);

  await head.getByRole("button", { name: "Record findings" }).click();
  const findings = dialogTitled(head, "Record findings");
  // At least one contributing factor is needed.
  await findings.getByLabel("Findings").fill("E2E run: the floor beside the bed was wet after the morning mopping and had no warning sign.");
  await findings.getByRole("button", { name: "Record findings" }).click();
  await expect(findings.getByRole("alert")).toBeVisible();
  await findings.getByLabel("Environment").check();
  await findings.getByRole("button", { name: "Record findings" }).click();
  await expect(findings).toHaveCount(0);
  await expect(head.getByText("Findings recorded").first()).toBeVisible();

  await head.getByRole("button", { name: "Add action" }).click();
  const action = dialogTitled(head, "Add an action");
  await action.getByLabel("Action").fill("E2E run: put a wet-floor sign on every ward corridor during mopping.");
  await pickPerson(action, "Owner", "Dharmendra Negi");
  await action.getByLabel("Due").fill(hospitalDay(14));
  await action.getByRole("button", { name: "Add action" }).click();
  await expect(action).toHaveCount(0);
  await expect(head.getByRole("table", { name: "Actions" })).toContainText("wet-floor sign");
  await expect(head.getByRole("table", { name: "Actions" })).toContainText("Dharmendra Negi");
});

test("IN-D cannot be closed with an action open; the owner marks it done; then it closes and the reporter reads the note; IN-F and IN-E", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await navigate(quality, "Overdue incident actions");
  await expect(quality.getByRole("heading", { name: "Overdue incident actions" })).toBeVisible();
  const lateRow = rowWith(quality.getByRole("table"), "Add the alarm test of each infusion pump");
  await expect(lateRow).toHaveCount(1);
  await expect(lateRow).toContainText("Dharmendra Negi");
  await expect(lateRow).toContainText("4 days overdue");

  await navigate(quality, "Incidents");
  await quality.getByRole("tab", { name: "Findings recorded" }).click();
  await rowWith(quality.getByRole("table", { name: "Incidents" }), "Equipment failure", "Lalita Rawat").getByRole("link").first().click();
  await expect(quality.getByText("Findings recorded").first()).toBeVisible();
  await quality.getByRole("button", { name: "Close", exact: true }).click();
  let dialog = dialogTitled(quality, "Close the incident");
  await expect(dialog.getByText("Every action must be done or dropped. After this the incident no longer changes.")).toBeVisible();
  await dialog.getByLabel("Note for the reporter").fill("Thank you. The pump batteries were replaced and the alarm test is now on the weekly round sheet.");
  await dialog.getByRole("button", { name: "Close incident" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Every action must be done or dropped before the incident is closed.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const inDUrl = quality.url();

  // The action's owner sees the incident's number, kind and unit and his own action, not the description or the findings.
  const owner = await people.as("dharmendra.negi");
  await userMenu(owner, "Dharmendra Negi", "My incidents");
  await owner.getByRole("tab", { name: "My actions" }).click();
  const mineRow = rowWith(owner.getByRole("table", { name: "My actions" }), "Add the alarm test of each infusion pump");
  await expect(mineRow).toHaveCount(1);
  await mineRow.getByRole("link").first().click();
  await expect(owner.getByText("You see this as: Action owner")).toBeVisible();
  await expect(owner.getByText("What happened", { exact: true })).toHaveCount(0);
  await expect(owner.getByText("Findings", { exact: true })).toHaveCount(0);
  await owner.goBack();
  await owner.getByRole("tab", { name: "My actions" }).click();
  await rowWith(owner.getByRole("table", { name: "My actions" }), "Add the alarm test of each infusion pump").getByRole("button", { name: /^Mark done/ }).click();
  const done = dialogTitled(owner, "Action done");
  await done.getByLabel("Note").fill("E2E run: added the alarm test to the weekly round sheet.");
  await done.getByRole("button", { name: "Mark done" }).click();
  await expect(done).toHaveCount(0);

  await quality.goto(inDUrl);
  await quality.getByRole("button", { name: "Close", exact: true }).click();
  dialog = dialogTitled(quality, "Close the incident");
  await dialog.getByLabel("Note for the reporter").fill("Thank you. The pump batteries were replaced and the alarm test is now on the weekly round sheet.");
  await dialog.getByRole("button", { name: "Close incident" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(quality.getByText("Closed").first()).toBeVisible();

  const reporter = await people.as("lalita.rawat");
  await userMenu(reporter, "Lalita Rawat", "My incidents");
  const row = rowWith(reporter.getByRole("table", { name: "Reported by me" }), "Equipment failure");
  await expect(row).toContainText("Closed");
  await expect(row).toContainText("the alarm test is now on the weekly round sheet");

  // IN-F is declined as a duplicate of IN-A.
  await navigate(quality, "Incidents");
  await quality.getByRole("tab", { name: "Declined" }).click();
  const declined = rowWith(quality.getByRole("table", { name: "Incidents" }), "Patient fall", "Lalita Rawat");
  await expect(declined).toHaveCount(1);
  await declined.getByRole("link").first().click();
  await expect(quality.getByText("The same fall was reported by the nurse of the ward; this is a duplicate.").first()).toBeVisible();
  await expect(quality.getByText("Duplicate of")).toBeVisible();
});

test("the medical superintendent reads every alert but cannot acknowledge one that did not reach him, on the screen or through the API", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await userMenu(mahesh, "Dr Mahesh Dangwal", "My alerts");
  await mahesh.getByRole("tab", { name: "Acknowledged by me" }).click();
  const radiology = rowWith(mahesh.getByRole("table", { name: "My alerts" }), "Radiology critical");
  await expect(radiology).toHaveCount(1);
  await radiology.getByRole("link").first().click();
  const timeline = mahesh.getByRole("table", { name: "Timeline" });
  await expect(timeline).toContainText("Raised");
  await expect(timeline).toContainText("Moved up a level");
  await expect(timeline).toContainText("Acknowledged");
  await expect(timeline).toContainText("Seen. I have asked the radiologist to speak to the ordering doctor now.");

  await navigate(mahesh, "All alerts");
  await expect(mahesh.getByText("seeing an alert here does not let you acknowledge it")).toBeVisible();
  const all = mahesh.getByRole("table", { name: "All alerts" });
  for (const head of ["Alert", "Raised", "Level", "Due", "Status", "Acknowledged by"]) {
    await expect(all.getByRole("columnheader", { name: head })).toBeVisible();
  }
  // AL-A, still open at level 1 for Dr Anil Joshi: no Acknowledge button for the superintendent, and the server refuses.
  const alA = kftAt(all, 1).filter({ hasText: "Open" });
  await expect(alA).toHaveCount(1);
  await expect(alA.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);
  await alertTitle(alA).click();
  await expect(mahesh.getByText("Who it has reached")).toBeVisible();
  await expect(mahesh.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);
  const alertId = mahesh.url().split("/").at(-1);
  const api = await apiAs("mahesh.dangwal");
  const refused = await api.send("POST", `/api/v1/alerts/${alertId}/acknowledge`, { note: null }, { "Idempotency-Key": crypto.randomUUID() });
  expect(refused.status).toBe(403);
  expect(refused.body.code).toBe("not_alert_recipient");
});

test("a critical value reaches the ordering doctor: the bell, My alerts, Acknowledge with a note", async ({ people }) => {
  const doctor = await people.as("anil.joshi");
  await expect(doctor.getByRole("link", { name: /^Alerts: \d+ open$/ })).toBeVisible();
  await userMenu(doctor, "Dr Anil Joshi", "My alerts");
  for (const tab of ["Open", "Acknowledged by me", "Last 7 days"]) await expect(doctor.getByRole("tab", { name: tab })).toBeVisible();
  const table = doctor.getByRole("table", { name: "My alerts" });
  const alA = kftAt(table, 1);
  await expect(alA).toHaveCount(1);
  await expect(alA).toContainText("Lab critical value");
  await expect(alA).toContainText("Critical");
  await alA.getByRole("button", { name: "Acknowledge" }).click();
  const dialog = doctor.getByRole("dialog", { name: "Acknowledge alert" });
  await expect(dialog.getByText("It does not close the lab, radiology or incident record.")).toBeVisible();
  await dialog.getByLabel("Note").fill("E2E run: seen, the patient is being called back for a repeat sample.");
  await dialog.getByRole("button", { name: "Acknowledge", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(kftAt(doctor.getByRole("table", { name: "My alerts" }), 1)).toHaveCount(0);

  // AL-A is now in "Acknowledged by me". AL-D is not: the doctor acknowledged the critical value in the lab entry, which settled the alert by
  // its source (nobody acknowledged the alert itself); it shows under "Last 7 days" as "Settled by its source".
  await doctor.getByRole("tab", { name: "Acknowledged by me" }).click();
  const acked = doctor.getByRole("table", { name: "My alerts" });
  await expect(kftAt(acked, 1)).toHaveCount(1);
  await expect(rowWith(acked, "Lab critical value")).not.toHaveCount(0);
  await expect(acked.getByText("Settled by its source")).toHaveCount(0);
  await doctor.getByRole("tab", { name: "Last 7 days" }).click();
  await expect(rowWith(doctor.getByRole("table", { name: "My alerts" }), "Lab critical value", "Settled by its source")).not.toHaveCount(0);
});

test("level 2: the head of Medicine was told when level 1 ran out; the alert page lists who it reached and its timeline", async ({ people }) => {
  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "My alerts");
  const alB = kftAt(head.getByRole("table", { name: "My alerts" }), 2);
  await expect(alB).toHaveCount(1);
  await alertTitle(alB).click();
  const recipients = head.getByRole("table", { name: "Recipients" });
  await expect(rowWith(recipients, "Dr Anil Joshi")).toContainText("1");
  await expect(rowWith(recipients, "Dr Surendra Panwar")).toContainText("2");
  const timeline = head.getByRole("table", { name: "Timeline" });
  await expect(rowWith(timeline, "Raised")).toBeVisible();
  await expect(rowWith(timeline, "Moved up a level").first()).toContainText("The system");
  const url = head.url();

  // Dr Anil Joshi can still acknowledge AL-B after it moved up.
  const doctor = await people.as("anil.joshi");
  await doctor.goto(url);
  await expect(doctor.getByRole("button", { name: "Acknowledge" })).toBeVisible();
});

test("the escalation job moves an alert nobody acknowledged only when its level is due, and the timeline stays consistent with the level", async ({ people }) => {
  const result = await runJob("platform.alert_escalations");
  expect(["SUCCEEDED", "NEEDS_REVIEW", "NOT_CLAIMED"]).toContain(result.outcome);
  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "My alerts");
  // AL-B is at level 2, or at level 3 once its 15 minutes ran out (depends on the time since the seed).
  const alB = rowWith(head.getByRole("table", { name: "My alerts" }), "Kidney function tests").filter({ has: head.getByRole("cell", { name: /^[23]$/ }) });
  await expect(alB).toHaveCount(1);
  const level = Number((await alB.getByRole("cell", { name: /^[23]$/ }).innerText()).trim());
  await alertTitle(alB).click();
  expect([2, 3]).toContain(level);
  await expect(head.getByRole("table", { name: "Timeline" }).getByRole("row").filter({ hasText: "Moved up a level" })).toHaveCount(level - 1);
  // Level 3 is the medical superintendent: when the alert has moved there, he is among those it reached.
  const recipients = head.getByRole("table", { name: "Recipients" });
  if (level === 3) await expect(recipients).toContainText("Dr Mahesh Dangwal");
  else await expect(recipients).not.toContainText("Dr Mahesh Dangwal");

  const admin = await people.as("itadmin");
  await navigate(admin, "Background jobs");
  const card = admin.getByLabel("Escalate alerts nobody acknowledged", { exact: true });
  await expect(card).toContainText("Every 5 minutes");
  await expect(card).not.toContainText("No runs yet.");
});

test("Acknowledgement times and Alert times: the report, its print, the changed time with its history, a change, and the quality team's read-only view", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await stubPrint(mahesh);
  await navigate(mahesh, "Acknowledgement times");
  await expect(mahesh.getByRole("heading", { name: "Acknowledgement times" })).toBeVisible();
  const times = mahesh.getByRole("table", { name: "Acknowledgement times" });
  for (const head of ["Kind", "Raised", "Acknowledged", "By level", "Median", "90th percentile", "Still open", "Settled by the source", "Cancelled"]) {
    await expect(times.getByRole("columnheader", { name: head })).toBeVisible();
  }
  await expect(rowWith(times, "Lab critical value")).toBeVisible();
  await mahesh.getByRole("button", { name: "Print" }).click();
  expect((await printedText(mahesh)).join(" ")).toContain("GEIMS acknowledgement times");

  await navigate(mahesh, "Alert times");
  const settings = mahesh.getByRole("table", { name: "Alert times" });
  for (const head of ["Kind", "Level", "Goes to", "Minutes", "Since"]) await expect(settings.getByRole("columnheader", { name: head })).toBeVisible();
  const level2 = rowWith(settings, "Lab critical value", "20 (default 15)");
  await expect(level2).toHaveCount(1);
  await level2.getByRole("button", { name: /^History of/ }).click();
  await expect(mahesh.getByLabel("History", { exact: true })).toContainText("The head of department needs longer to reach a ward from the laboratory");
  await level2.getByRole("button", { name: /^Change/ }).click();
  const change = mahesh.getByRole("dialog", { name: "Change alert time" });
  await change.getByLabel("Minutes to acknowledge").fill("25");
  await change.getByRole("button", { name: "Save change" }).click();
  await expect(change.getByLabel("Reason")).toHaveAttribute("aria-invalid", "true"); // a reason is needed
  await change.getByLabel("Reason").fill("E2E run: the head of department needs longer still");
  await change.getByRole("button", { name: "Save change" }).click();
  await expect(change).toHaveCount(0);
  await expect(rowWith(settings, "Lab critical value", "25 (default 15)")).toHaveCount(1);

  const quality = await people.as("garima.rana");
  await navigate(quality, "Alert times");
  await expect(quality.getByRole("table", { name: "Alert times" })).toBeVisible();
  await expect(quality.getByRole("button", { name: /^Change/ })).toHaveCount(0);
});
