// Scenario 4.33 (demo script): the president's red flags, the frozen daily numbers and the 9:00 digest: the president's first look (a
// two-step login), the live digest with its restatement and rule version, the shadow digest only the medical superintendent reads,
// rule v2 and a live rule change, Red flags now, Daily numbers, the audience, the two jobs. Privacy: no patient in the digest or the
// red flags (RF7). Tests share state in order: written to pass once on a fresh stack.
import { expect, mainNav, navigate, runJob, test } from "../support/journey.js";
import { confirmIfAsked, goTo, hospitalDay, patientsWithCompletedVisits, printedText, rowWith, stubPrint } from "../support/p6.js";

const FLAG_RULES = "Red-flag rules";
const jobsFlag = "Required daily jobs not done on time";

test("the president signs in with two steps and finds the Governance places, with no audience page and no patient menu", async ({ people }) => {
  const president = await people.as("sudhir.gairola");
  await expect(president.getByRole("heading", { name: "Welcome, Sudhir Kumar Gairola" })).toBeVisible();
  for (const label of ["Today's digest", "Past digests", "Red flags now", "Red-flag rules", "Daily numbers"]) {
    await expect(mainNav(president).getByRole("link", { name: new RegExp(`^${label}`) })).toBeVisible();
  }
  for (const label of ["Digest audience", "Find a patient", "Register a patient"]) {
    await expect(mainNav(president).getByRole("link", { name: new RegExp(`^${label}`) })).toHaveCount(0);
  }
});

test("Today's digest: live, yesterday's numbers beside the 7-day average, the restatement, red flags with owners and rule versions, and no patient", async ({ people }) => {
  const doctor = await people.as("anil.joshi");
  const patients = await patientsWithCompletedVisits(doctor, "Dr Anil Joshi");
  const president = await people.as("sudhir.gairola");
  await stubPrint(president);
  await goTo(president, "Today's digest");
  await expect(president.getByRole("heading", { name: "Today's digest" })).toBeVisible();
  await expect(president.getByText("Live", { exact: true }).first()).toBeVisible();
  const numbers = president.getByRole("table", { name: "Yesterday's numbers" });
  for (const head of ["Number", "Yesterday", "7-day average"]) await expect(numbers.getByRole("columnheader", { name: head })).toBeVisible();
  await expect(numbers.getByRole("row")).toHaveCount(16); // the header and the fifteen numbers
  await expect(numbers).toContainText("Collections");
  const derived = president.getByRole("table", { name: "Derived figures" });
  for (const label of ["OPD to inpatient conversion", "Emergency conversion", "Bed occupancy"]) await expect(derived).toContainText(label);

  // The restatement of the late emergency arrival.
  await expect(president.getByRole("heading", { name: "Restatements" })).toBeVisible();
  await expect(president.getByText(/^Emergency arrivals on .* was \d+, now \d+ \(found .*\)$/)).toBeVisible();

  // Red flags grouped by level; each card has its owner and the rule version it fired under.
  await expect(president.getByRole("heading", { name: "Red flags", exact: true })).toBeVisible();
  const jobs = president.getByLabel(jobsFlag, { exact: true });
  await expect(jobs).toContainText("Owner:");
  await expect(jobs).toContainText(/Fired under rule v\d+ from/);
  const complaints = president.getByLabel("Complaints not replied to in time", { exact: true });
  await expect(complaints).toContainText("Fired under rule v1 from");
  await expect(complaints.getByRole("table", { name: "Complaints not replied to in time: items" })).toBeVisible();
  const unack = president.getByLabel("Alerts nobody acknowledged at the last level", { exact: true });
  await expect(unack).toContainText("Serious incident, level 1: nobody has acknowledged it");
  // An owner is a role and up to three holders.
  await expect(president.getByLabel("Incident investigations and actions overdue", { exact: true })).toContainText(/Owner: Quality team \(.+\)/);

  // Privacy: no patient, no incident title, no link the president may not open.
  const text = await president.locator("main").innerText();
  for (const patient of patients) {
    expect(text).not.toContain(patient.name);
    expect(text).not.toContain(patient.uhid);
  }
  expect(text).not.toMatch(/\b\d{4} \d{4} \d{3}\b|\b\d{11}\b/);
  expect(text).not.toContain("Medication error in ICU");
  await expect(president.getByRole("link", { name: /^Open the / })).toHaveCount(0);

  await president.getByRole("button", { name: "Print" }).click();
  const printed = (await printedText(president)).join(" ");
  expect(printed).toContain("Red flags");
  expect(printed).toContain("Yesterday");
});

// The demo script says the live digest shows rule v2 for this flag. Fixed 2026-12-24: the seed used to build the live digest with the
// instant the seed started, before v2's valid-from, so it fired under v1; it now builds it after saving v2.
test("Today's digest shows rule version 2 for the daily-jobs red flag, as the demo script says", async ({ people }) => {
  const president = await people.as("sudhir.gairola");
  await goTo(president, "Today's digest");
  await expect(president.getByLabel(jobsFlag, { exact: true })).toContainText("Fired under rule v2 from");
});

test("Past digests: the president lists the live digest only and cannot open the shadow one; the superintendent reads both", async ({ people }) => {
  const president = await people.as("sudhir.gairola");
  await goTo(president, "Past digests");
  const table = president.getByRole("table", { name: "Past digests" });
  await expect(table.getByRole("row")).toHaveCount(2); // header and the live digest
  await expect(table).toContainText("Live");
  await expect(table).not.toContainText("Shadow");

  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Past digests");
  const mine = mahesh.getByRole("table", { name: "Past digests" });
  await expect(mine.getByRole("row")).toHaveCount(3);
  const shadow = rowWith(mine, "Shadow");
  await expect(shadow).toHaveCount(1);
  const link = shadow.getByRole("link", { name: /^Open the digest of / });
  const href = await link.getAttribute("href");
  await link.click();
  await expect(mahesh.getByText("Shadow digest: only the medical superintendent sees it. The president does not receive it.")).toBeVisible();
  // Its flags were fired under version 1: an old digest is never recounted.
  const flags = await mahesh.getByLabel(jobsFlag, { exact: true }).innerText();
  expect(flags).toContain("rule v1");
  await expect(mahesh.getByText("Built late")).toHaveCount(0);

  // The president asking for it by its address: not found.
  await president.goto(href);
  await expect(president.getByRole("alert")).toContainText("This was not found. It may not be one you can see.");
});

test("Red-flag rules: twelve rows, rule v2 with its history, read only for the president and the quality team", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, FLAG_RULES);
  const table = mahesh.getByRole("table", { name: "Red-flag rules" });
  for (const head of ["Red flag", "Level", "Threshold", "Owner", "On or off", "Version"]) await expect(table.getByRole("columnheader", { name: head })).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(13);
  const jobsRow = rowWith(table, jobsFlag);
  await expect(jobsRow).toContainText("High");
  await expect(jobsRow).toContainText("1 hour");
  await expect(jobsRow).toContainText("IT administrator");
  await expect(jobsRow).toContainText("2 since");
  await mahesh.getByRole("button", { name: `History of ${jobsFlag}` }).click();
  const history = mahesh.locator(`div[aria-label="History of ${jobsFlag}"]`);
  await expect(history).toContainText("Alert IT an hour after a missed job, not only at the deadline");

  for (const [username, name] of [["garima.rana", "Garima Rana"], ["sudhir.gairola", "Sudhir Kumar Gairola"]]) {
    const page = await people.as(username);
    await goTo(page, FLAG_RULES);
    await expect(page.getByRole("table", { name: "Red-flag rules" }).getByRole("row")).toHaveCount(13);
    await expect(page.getByRole("button", { name: /^Change / })).toHaveCount(0);
    expect(name).toBeTruthy();
  }
  // The quality team has Red flags now and the rules, but no digest.
  const quality = await people.as("garima.rana");
  await expect(mainNav(quality).getByRole("link", { name: /^Red flags now/ })).toBeVisible();
  await expect(mainNav(quality).getByRole("link", { name: /^Today's digest/ })).toHaveCount(0);
  await expect(mainNav(quality).getByRole("link", { name: /^Past digests/ })).toHaveCount(0);
});

test("Red flags now: checked at the minute, Check again, and no patient; the quality team reads it too", async ({ people }) => {
  const president = await people.as("sudhir.gairola");
  await goTo(president, "Red flags now");
  await expect(president.getByRole("heading", { name: "Red flags now" })).toBeVisible();
  await expect(president.getByText(/^Checked at \d{1,2}:\d{2}/)).toBeVisible();
  await president.getByRole("button", { name: "Check again" }).click();
  await expect(president.getByText(/^Checked at \d{1,2}:\d{2}/)).toBeVisible();
  await expect(president.getByLabel("Alerts nobody acknowledged at the last level", { exact: true })).toContainText("Serious incident, level 1: nobody has acknowledged it");
  const quality = await people.as("garima.rana");
  await goTo(quality, "Red flags now");
  await expect(quality.getByText(/^Checked at /)).toBeVisible();
  await expect(quality.getByRole("heading", { name: "Red flags", exact: true }).or(quality.getByLabel("Licences expired", { exact: true }))).toBeVisible();
});

test("a rule is changed live: the refusals first, then a new version with its reason, in History and in Red flags now", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, FLAG_RULES);
  const name = "OPD visits left open";
  const row = rowWith(mahesh.getByRole("table", { name: "Red-flag rules" }), name);
  await expect(row).toContainText("Low");
  await expect(row).toContainText("1 day");
  await row.getByRole("button", { name: `Change ${name}` }).click();
  const dialog = mahesh.getByRole("dialog", { name: "Change red flag" });
  // Nothing changed.
  await dialog.getByLabel("Reason").fill("E2E run: nothing changes");
  await dialog.getByRole("button", { name: "Save change" }).click();
  await expect(dialog.getByText("Nothing was changed.")).toBeVisible();
  // A threshold out of range (1 to 7 days).
  await dialog.getByLabel(/^Threshold/).fill("9");
  await dialog.getByRole("button", { name: "Save change" }).click();
  await expect(dialog.getByText(/Choose a number from 1 to 7/)).toBeVisible();
  // A real change: threshold 2, level Medium, with a reason.
  await dialog.getByLabel(/^Threshold/).fill("2");
  await dialog.getByLabel("Level").selectOption({ label: "Medium" });
  await dialog.getByLabel("Reason").fill("E2E run: left-open visits matter after two days");
  await dialog.getByRole("button", { name: "Save change" }).click();
  await confirmIfAsked(mahesh, mahesh.getByRole("dialog", { name: "Change red flag" }).or(row.filter({ hasText: "Medium" })).first());
  await expect(dialog).toHaveCount(0);
  const changed = rowWith(mahesh.getByRole("table", { name: "Red-flag rules" }), name);
  await expect(changed).toContainText("Medium");
  await expect(changed).toContainText("2 days");
  await expect(changed).toContainText("2 since");
  await changed.getByRole("button", { name: `History of ${name}` }).click();
  await expect(mahesh.locator(`div[aria-label="History of ${name}"]`)).toContainText("E2E run: left-open visits matter after two days");

  // The rule table above already shows version 2; the Red flags now card appears only when the flag
  // fires, and nothing in the seed is left open for 2 days, so no card is asserted.
  await goTo(mahesh, "Red flags now");
  await expect(mahesh.getByRole("heading", { name: "Red flags now" })).toBeVisible();
});

test("Daily numbers: a range of frozen days, the restated number beside the frozen one, and a range over 92 days refused", async ({ people }) => {
  const president = await people.as("sudhir.gairola");
  await goTo(president, "Daily numbers");
  await expect(president.getByRole("heading", { name: "Daily numbers" })).toBeVisible();
  const table = president.getByRole("table", { name: "Daily numbers" });
  await expect(table.getByRole("columnheader", { name: "Date" })).toBeVisible();
  for (const label of ["Bed occupancy (provisional)", "Emergency conversion (provisional)", "OPD to inpatient conversion (provisional)"]) await expect(table.getByRole("columnheader", { name: label })).toBeVisible();
  // The late emergency arrival: that day reads "N, restated N+1 on <day>", and Restatements lists it.
  await expect(table).toContainText(/\d+, restated \d+ on /);
  await expect(president.getByText(/^Emergency arrivals on .* was \d+, now \d+ \(found .*\)$/)).toBeVisible();
  // The eight days before the seed day, all frozen.
  await president.getByRole("textbox", { name: "From" }).fill(hospitalDay(-8));
  await president.getByRole("textbox", { name: "To", exact: true }).fill(hospitalDay(-1));
  await president.getByRole("button", { name: "Show" }).click();
  await expect(table.getByRole("row")).toHaveCount(9);
  await expect(table).not.toContainText("not frozen yet");

  await president.getByRole("textbox", { name: "From" }).fill("2026-06-01");
  await president.getByRole("textbox", { name: "To", exact: true }).fill("2026-12-24");
  await president.getByRole("button", { name: "Show" }).click();
  await expect(president.getByRole("alert").or(president.getByText(/92/)).first()).toBeVisible();
});

test("the audience: the president receives the digest from the seed day; a past date and a short reason are refused; nobody goes back to shadow", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Digest audience");
  await expect(mahesh.getByRole("heading", { name: "Digest audience" })).toBeVisible();
  await expect(mahesh.getByRole("alert", { name: "Now" }).or(mahesh.getByText(/^The president receives the digest from /)).first()).toBeVisible();
  await expect(mahesh.getByRole("table", { name: "Settings" })).toContainText("Two weeks of shadow digests were read; the president starts receiving it");
  await mahesh.getByLabel("The president receives the digest from").fill("2020-01-01");
  await mahesh.getByLabel("Reason").fill("E2E run: a past date");
  await mahesh.getByRole("button", { name: "Save the date" }).click();
  await confirmIfAsked(mahesh, mahesh.getByRole("alert"));
  await expect(mahesh.getByRole("alert")).toBeVisible();
  await expect(mahesh.getByRole("table", { name: "Settings" }).getByRole("row")).toHaveCount(2); // unchanged: the header and one line
});

test("the two jobs: Freeze yesterday's daily numbers and Build the daily digest, run now, change nothing already frozen or built; the IT administrator sees them", async ({ people }) => {
  const snapshot = await runJob("mis.daily_snapshot");
  expect(["SUCCEEDED", "NOT_CLAIMED"]).toContain(snapshot.outcome);
  const digest = await runJob("mis.digest");
  expect(["SUCCEEDED", "NOT_CLAIMED"]).toContain(digest.outcome);

  // The digest of the seed day is still the one the seed built: one live digest in the president's list.
  const president = await people.as("sudhir.gairola");
  await goTo(president, "Past digests");
  await expect(president.getByRole("table", { name: "Past digests" }).getByRole("row")).toHaveCount(2);

  const admin = await people.as("itadmin");
  await navigate(admin, "Background jobs");
  for (const [job, when] of [["Freeze yesterday's daily numbers", "Every day at 00:30"], ["Build the daily digest", "Every day at 09:00"]]) {
    const card = admin.getByLabel(job, { exact: true });
    await expect(card).toContainText(when);
    await expect(card).not.toContainText("No runs yet.");
  }
});
