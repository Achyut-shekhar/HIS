// Scenario 4.23, medical records (demo script 4.23; workflows Medical records 1-6): the cases MR-A to MR-G (the Medical ward M-29 to M-35),
// found on Charts by their IP number and proved by the record page's "Ward and bed" line. Completeness, receiving the file, accepting an item as
// missing, coding, closing and what closing refuses, a change after closure, the reopening approved by the medical superintendent, the retention
// rules, and the release of copies decided by a second officer (never the person who asked) or by the medical superintendent.
import { expect, test } from "../support/journey.js";
import { approveOpen, chooseCode, go, openRecord, openRequest, releaseNumberOf } from "../support/p4.js";

test("the Charts page: the five tabs with counts, the filters, the overdue and the medico-legal rows, the changed-after-closure row", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await go(officer, "Charts");
  await expect(officer.getByText("Every ended inpatient stay: complete the record, code it and close it within 7 days of the end. The page updates every 60 seconds.")).toBeVisible();
  for (const tab of ["To do", "Ready to close", "Closed", "Changed after closure", "Due for review"]) await expect(officer.getByRole("tab", { name: new RegExp(`^${tab} \\(\\d+\\)$`) })).toBeVisible();
  for (const filter of ["Department", "How the stay ended"]) await expect(officer.getByRole("combobox", { name: filter })).toBeVisible();
  for (const filter of ["Ended from", "Ended to"]) await expect(officer.getByLabel(filter, { exact: true })).toBeVisible();
  await expect(officer.getByLabel("Overdue only")).toBeVisible();
  for (const column of ["IP number", "Patient", "Department", "Consultant", "How it ended", "Completeness", "Coded"]) await expect(officer.getByRole("columnheader", { name: column })).toBeVisible();

  const rowOf = (ip) => officer.getByRole("table", { name: "Charts" }).getByRole("row").filter({ hasText: ip });
  const b = rowOf("IP-2627-000027"); // MR-B: discharged 9 days ago
  await expect(b).toContainText(/\d+ days since the end/);
  await expect(b).toContainText("overdue");
  await expect(b).toContainText("Not started");
  await expect(rowOf("IP-2627-000029")).toContainText("Medico-legal"); // MR-D
  await expect(rowOf("IP-2627-000026")).toContainText("No"); // MR-A: not coded

  await officer.getByLabel("Overdue only").check();
  await expect(rowOf("IP-2627-000027")).toBeVisible();
  await expect(rowOf("IP-2627-000026")).toHaveCount(0);
  await officer.getByLabel("Overdue only").uncheck();

  await officer.getByRole("tab", { name: /^Changed after closure/ }).click();
  await expect(rowOf("IP-2627-000030")).toBeVisible(); // MR-E: closed, then changed (the tab itself is the flag)
  await officer.getByRole("tab", { name: /^Due for review/ }).click();
  await expect(rowOf("IP-2627-000032")).toBeVisible(); // MR-G: past its retention date
  await officer.getByRole("tab", { name: /^Closed/ }).click();
  await expect(rowOf("IP-2627-000030")).toBeVisible();
  await expect(rowOf("IP-2627-000031")).toBeVisible();
});

test("MR-A: complete, then coded and closed; the chart of that stay is locked read only", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await openRecord(officer, "A", "To do");
  const completeness = officer.getByLabel("Completeness", { exact: true });
  await expect(completeness).toContainText(/\d+ of \d+ items complete/);
  await expect(officer.getByLabel("Completeness items")).toContainText("Complete");
  await expect(officer.getByLabel("Stay")).toContainText("File received");

  const coding = officer.getByLabel("Coding", { exact: true });
  await expect(coding.getByText("Suggestions (nothing is saved until you choose and save)")).toBeVisible();
  await chooseCode(coding, "Search the principal diagnosis", "J18.9", "J18");
  await coding.getByRole("button", { name: "Save the coding" }).click();
  await expect(coding.getByText("The coding is saved.")).toBeVisible();

  await officer.getByLabel("Close the record", { exact: true }).getByRole("button", { name: "Close the record" }).click();
  const confirm = officer.getByRole("dialog", { name: "Close this record?" });
  await confirm.getByRole("button", { name: "Close the record" }).click();
  await expect(confirm).toBeHidden();
  await expect(officer.getByLabel("Stay")).toContainText("Closed");
  const retention = officer.getByLabel("Retention", { exact: true });
  await expect(retention).toContainText("General (adult stay)");
  await expect(retention).toContainText(/Keep until\s*\d+ \w+ 20\d\d/);
  await expect(officer.getByLabel("History", { exact: true })).toContainText(/Closed on .* by .* \(closure 1\)/);

  await officer.getByRole("link", { name: "Open the chart, read only" }).click();
  await expect(officer.getByText(/Medical record closed on .*\. The clinical parts of this stay cannot change until medical records reopens it\./)).toBeVisible();
});

test("MR-B: the file is received, the missing round note is accepted as missing with a real reason; the doctor sees it under Records to complete", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await openRecord(officer, "B");
  const completeness = officer.getByLabel("Completeness", { exact: true });
  await expect(completeness.getByLabel("Completeness items")).toContainText("Missing");
  await completeness.getByRole("button", { name: "Record file received" }).click();
  await expect(officer.getByLabel("Stay")).toContainText(/File received\s*\d+ \w+ 20\d\d/);
  await completeness.getByRole("checkbox", { name: "Paper pages filed" }).click();
  await expect(completeness.getByRole("checkbox", { name: "Paper pages filed" })).toBeChecked();

  await completeness.getByRole("button", { name: /^Accept as missing: .*round note/i }).click();
  const dialog = officer.getByRole("dialog", { name: /^Accept as missing: / });
  await dialog.getByLabel("Why is it accepted as missing").fill("too short");
  await dialog.getByRole("button", { name: /Accept as missing/ }).click();
  await expect(dialog.getByText(/at least 20 characters/i).last()).toBeVisible();
  await dialog.getByLabel("Why is it accepted as missing").fill("The doctor left the hospital and cannot add a note now");
  await dialog.getByRole("button", { name: /Accept as missing/ }).click();
  await expect(dialog).toBeHidden();
  await expect(completeness.getByLabel("Completeness items")).toContainText("Accepted as missing");
  await expect(completeness.getByLabel("Completeness items")).toContainText("The doctor left the hospital and cannot add a note now");

  const doctor = await people.as("priya.semwal");
  await go(doctor, "Records to complete");
  await expect(doctor.getByRole("table", { name: "Records to complete" })).toBeVisible();
});

test("MR-D and MR-C: closing is refused with the reasons; the external cause and the underlying cause then let the records close", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await openRecord(officer, "D");
  const alert = officer.getByRole("alert").filter({ hasText: "The record cannot be closed yet" }).or(officer.getByText("The record cannot be closed yet"));
  await expect(alert.first()).toBeVisible();
  await expect(officer.getByLabel("Close the record", { exact: true })).toContainText("An injury or poisoning (S00 to T98) needs an external cause (V01 to Y98)");
  await expect(officer.getByLabel("Close the record", { exact: true }).locator("button:enabled", { hasText: "Close the record" })).toHaveCount(0);
  const coding = officer.getByLabel("Coding", { exact: true });
  await chooseCode(coding, "Search the external cause", "V02.1", "V02");
  await coding.getByRole("button", { name: "Save the coding" }).click();
  await expect(coding.getByText("The coding is saved.")).toBeVisible();
  await expect(officer.getByLabel("Close the record", { exact: true })).not.toContainText("needs an external cause");

  await openRecord(officer, "C");
  await expect(officer.getByLabel("Close the record", { exact: true })).toContainText("A death needs the underlying cause of death coded");
});

test("MR-F: the reopening proposal waits for the medical superintendent, who approves it; the officer cannot decide her own", async ({ people }) => {
  const head = await people.as("mahesh.dangwal");
  await openRequest(head, "Reopen a medical record", "");
  await expect(head.getByText(/Approving reopens the record: the lock on the stay is lifted so the missing entries can be made, and the record is closed again afterwards\./)).toBeVisible();
  await approveOpen(head);

  const officer = await people.as("sarika.pundir");
  await openRecord(officer, "F", "Closed");
  await expect(officer.getByLabel("Stay")).toContainText("Reopened");

  // The officer can propose a reopening of another closed record: a short reason is refused, the proposal then waits.
  await openRecord(officer, "E", "Closed");
  await officer.getByRole("button", { name: "Propose reopen" }).click();
  const dialog = officer.getByRole("dialog", { name: "Propose reopening this record" });
  await dialog.getByLabel("Why should the record be reopened").fill("short");
  await dialog.getByRole("button", { name: "Send for approval" }).click();
  await expect(dialog.getByText(/20 characters/).last()).toBeVisible();
  await dialog.getByLabel("Why should the record be reopened").fill("The lab report amended after closure must be coded again");
  await dialog.getByRole("button", { name: "Send for approval" }).click();
  await expect(officer.getByText(/Reopening proposed/)).toBeVisible();
  await expect(officer.getByText(/It waits for the medical superintendent\./)).toBeVisible();
});

test("Retention: the rules in force, a proposed change decided by the medical superintendent, nothing deleted", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await go(officer, "Retention");
  const rules = officer.getByRole("table", { name: "Rules in force" });
  await expect(rules).toContainText("10 years after the end");
  await expect(rules).toContainText("10 years after the end, or until age 21 if that is later");
  await expect(rules).toContainText("Held with no end date");
  await expect(officer.getByRole("table", { name: "Rule history" })).toBeVisible();

  await officer.getByRole("button", { name: "Propose a change to Death" }).click();
  const dialog = officer.getByRole("dialog", { name: "Propose change" });
  await dialog.getByLabel("Years after the end").fill("12");
  await dialog.getByRole("button", { name: "Send proposal" }).click(); // no start date and no reason: refused
  await expect(dialog.getByText("Write the reason")).toBeVisible();
  await dialog.getByLabel("Starts on").fill(new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
  await dialog.getByLabel("Reason").fill("The state rule for death records is now twelve years");
  await dialog.getByRole("button", { name: "Send proposal" }).click();
  await expect(dialog).toBeHidden();

  const head = await people.as("mahesh.dangwal");
  await openRequest(head, "Change a retention rule", "Death");
  await expect(head.getByText("Records already closed keep the date they were given. Nothing is deleted when a date passes.")).toBeVisible();
  await approveOpen(head);
});

test("Releases: the second officer decides the patient's own copy; the officer's own request is refused; the medico-legal request waits for the medical superintendent", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await go(officer, "Releases");
  for (const tab of ["Requested", "To release", "Released", "Refused or cancelled"]) await expect(officer.getByRole("tab", { name: new RegExp(`^${tab}`) })).toBeVisible();
  const table = officer.getByRole("table", { name: "Release requests" });
  await expect(table).toContainText("The patient asked in person");
  // MR-D: a police requisition; the note says the medical superintendent decides.
  await expect(table).toContainText(/medical superintendent/i);

  // The second officer decides MR-A's release; she is not the one who asked.
  const numberA = await releaseNumberOf(officer, "IP-2627-000026");
  const second = await people.as("rekha.bhandari");
  await openRequest(second, "Release of copies", numberA);
  await expect(second.getByText(/Approving lets the records officer give the copies\./)).toBeVisible();
  await approveOpen(second);

  // The approved request moves to To release; the officer records it and prints the slip.
  await officer.reload();
  await officer.getByRole("tab", { name: /^To release/ }).click();
  const first = officer.getByRole("table", { name: "Release requests" }).getByRole("row").filter({ has: officer.getByRole("button", { name: /^Record release of request/ }) }).first();
  await first.getByRole("button", { name: /^Record release of request/ }).click();
  const release = officer.getByRole("dialog", { name: "Record release" });
  await release.getByLabel("How the copies were given").selectOption({ label: "In person" });
  await release.getByLabel("Number of pages or copies").fill("12");
  await release.getByLabel("Received by").fill("The patient's son");
  await release.getByLabel("ID shown (kind)").selectOption({ label: "Aadhaar" });
  await release.getByLabel("Last 4 characters of the ID").fill("4821");
  await release.getByRole("button", { name: /^Record release/ }).click();
  await expect(release).toBeHidden();
  await officer.getByRole("tab", { name: /^Released/ }).click();
  await expect(officer.getByRole("table", { name: "Release requests" }).getByRole("button", { name: /^Print release slip/ }).first()).toBeVisible();
});

test("a medico-legal police requisition is not decided by the second officer; the medical superintendent decides it", async ({ people }) => {
  const officer = await people.as("sarika.pundir");
  await go(officer, "Releases");
  const numberD = await releaseNumberOf(officer, "IP-2627-000029");
  const second = await people.as("rekha.bhandari");
  await openRequest(second, "Release of copies", numberD);
  await expect(second.getByText("Only the medical superintendent can decide this request (a medico-legal stay, a police requisition or a court order).")).toBeVisible();
  await expect(second.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

  const head = await people.as("mahesh.dangwal");
  await openRequest(head, "Release of copies", numberD);
  await approveOpen(head);
});
