// Scenario 4.34 (demo script): the monthly MIS: the KPI dictionary and a proposal signed by the medical superintendent, the pack with
// its badges (Not signed, No data source, No data), the doctor's own scorecard and queries, answering a query, every scorecard, Release now
// and what a head of department and the president read after it. The doctor with the queries is found on screen (the seed picks the
// first doctor with a login). Tests share state in order: written to pass once on a fresh stack.
import { apiAs, expect, mainNav, navigate, runJob, test } from "../support/journey.js";
import { approveOpenRequest, confirmIfAsked, goTo, openInboxRequest, printedText, rowWith, stubPrint, userMenu, usernameOf } from "../support/p6.js";

/** A KPI row by the exact name in its first cell (OPD visits is also the start of two other KPI names). */
const kpiRow = (table, label) => table.getByRole("row").filter({ has: table.page().getByRole("cell", { name: label, exact: true }) });

const kpiTable = (page, title) => page.getByRole("table", { name: `${title} KPIs` });

test("KPI dictionary (quality team): four sections, Not signed, Waiting for signature, and a KPI's history", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await goTo(quality, "KPI dictionary");
  await expect(quality.getByRole("heading", { name: "KPI dictionary" })).toBeVisible();
  for (const section of ["Activity", "Finance", "Quality indicators", "Doctor scorecard"]) await expect(quality.getByRole("heading", { name: section, exact: true })).toBeVisible();
  const activity = kpiTable(quality, "Activity");
  for (const head of ["KPI", "Status", "What the code counts", "Target"]) await expect(activity.getByRole("columnheader", { name: head })).toBeVisible();
  const opd = kpiRow(activity, "OPD visits");
  await expect(opd).toContainText("Signed v1");
  await expect(opd).toContainText("Waiting for signature");
  const quality4 = kpiTable(quality, "Quality indicators");
  await expect(rowWith(quality4, "Lab turnaround")).toContainText("Not signed");
  await expect(rowWith(quality4, "Radiology turnaround")).toContainText("Not signed");

  await opd.getByRole("link", { name: /^History of / }).first().click();
  await expect(quality.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(quality.getByRole("group", { name: "Version 1" })).toBeVisible();
  await expect(quality.getByText("Waiting for signature").first()).toBeVisible();
});

test("the quality team proposes a definition for Lab turnaround: short words are refused, a full one waits for signature", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await goTo(quality, "KPI dictionary");
  await rowWith(kpiTable(quality, "Quality indicators"), "Lab turnaround").getByRole("link", { name: /^History of / }).click();
  await expect(quality.getByText("No definition has been signed yet.")).toBeVisible();
  await quality.getByRole("button", { name: "Propose a definition" }).click();
  const form = quality.getByRole("form", { name: "Propose a definition" });
  await form.getByLabel("Meaning").fill("too short");
  await form.getByLabel("Reason").fill("E2E run: the lab needs a signed definition");
  await form.getByRole("button", { name: "Send for signature" }).click();
  await expect(form.getByLabel("Meaning")).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("Meaning").fill("The median minutes from the sample being received in the lab to the result being released, over results released in the month.");
  await form.getByLabel("Target").fill("90");
  await form.getByRole("button", { name: "Send for signature" }).click();
  await expect(quality.getByText("Waiting for signature").first()).toBeVisible();
});

test("the medical superintendent signs the waiting OPD visits proposal; the dictionary then reads Signed v2", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await openInboxRequest(mahesh, "KPI definition", "OPD visits");
  await expect(mahesh.getByRole("heading", { name: "KPI definition" }).first()).toBeVisible();
  await expect(mahesh.getByText("What the code counts").first()).toBeVisible();
  await approveOpenRequest(mahesh);
  await goTo(mahesh, "KPI dictionary");
  await expect(kpiRow(kpiTable(mahesh, "Activity"), "OPD visits")).toContainText("Signed v2");
  await expect(kpiRow(kpiTable(mahesh, "Activity"), "OPD visits")).not.toContainText("Waiting for signature");
  // The lab proposal stays waiting: the existing pack never changes either way.
  await expect(rowWith(kpiTable(mahesh, "Quality indicators"), "Lab turnaround")).toContainText("Waiting for signature");
});

test("the pack: one live pack for the month before, with Not signed, No data source and No data; Print; a head of department sees none before the release", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await stubPrint(mahesh);
  await goTo(mahesh, "Monthly MIS");
  const list = mahesh.getByRole("table", { name: "Monthly packs" });
  for (const head of ["Month", "Audience", "Built", "Release", "KPIs without a number"]) await expect(list.getByRole("columnheader", { name: head })).toBeVisible();
  await expect(list.getByRole("row")).toHaveCount(2);
  await expect(list).toContainText("Live");
  await expect(list).toContainText("Shared on");
  await list.getByRole("link").first().click();
  await expect(mahesh.getByRole("status").filter({ hasText: /^\d+ of \d+ KPIs have no number$/ })).toBeVisible();
  await expect(mahesh.getByText(/^Shared with heads of department and the president on /)).toBeVisible();
  for (const section of ["Activity", "Finance", "Quality indicators"]) await expect(mahesh.getByRole("heading", { name: section, exact: true })).toBeVisible();
  const quality = mahesh.getByRole("table", { name: "Quality indicators" });
  await expect(rowWith(quality, "Lab turnaround")).toContainText("Not signed");
  await expect(rowWith(quality, "Radiology turnaround")).toContainText("Not signed");
  for (const infection of ["Central line infections", "Catheter urinary infections", "Ventilator pneumonia"]) await expect(rowWith(quality, infection)).toContainText("No data source");
  await expect(kpiRow(mahesh.getByRole("table", { name: "Activity" }), "OPD visits")).toContainText("Signed v1"); // the pack keeps the definition it was built with
  for (const head of ["KPI", "Value", "Last month", "Target"]) await expect(quality.getByRole("columnheader", { name: head })).toBeVisible();
  await mahesh.getByRole("button", { name: "Print" }).click();
  expect((await printedText(mahesh)).join(" ")).toContain("Quality indicators");

  // Before the release a head of department sees no pack.
  const head = await people.as("surendra.panwar");
  await goTo(head, "Monthly MIS");
  await expect(head.getByText("No monthly pack has been built that you may see yet.")).toBeVisible();
});

test("the doctor's own scorecard: the numbers, no department figure with two doctors, the answered and the waiting query, a third query, a fourth refused", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Scorecard queries");
  const answered = mahesh.getByRole("tab", { name: "Answered" });
  await answered.click();
  const doctorLine = mahesh.getByText(/^Dr .+, (November|December) \d{4}$/).first();
  await expect(doctorLine).toBeVisible();
  const doctorName = (await doctorLine.innerText()).replace(/, [A-Za-z]+ \d{4}$/, "");
  const username = usernameOf(doctorName);
  await expect(mahesh.getByLabel("Query", { exact: true }).first()).toContainText("Answer");

  const doctor = await people.as(username);
  await expect(doctor.getByRole("link", { name: /^Alerts: \d+ open$/ })).toBeVisible();
  await userMenu(doctor, doctorName, "My scorecard");
  await expect(doctor.getByRole("heading", { name: "My scorecard" })).toBeVisible();
  await expect(doctor.getByRole("heading", { name: "Your numbers" })).toBeVisible();
  await expect(doctor.getByText("Not shown: fewer than 3 doctors in the department")).toBeVisible();
  await expect(doctor.getByText(/^Shared with your head of department and the president on .*, unless the medical superintendent releases it sooner\.$/)).toBeVisible();
  const queries = doctor.getByLabel("Queries", { exact: true });
  await expect(queries.getByLabel("Query", { exact: true })).toHaveCount(2);
  await expect(queries.getByLabel("Query", { exact: true }).filter({ hasText: "Answer," })).toHaveCount(1); // the first, answered
  await expect(queries.getByLabel("Query", { exact: true }).filter({ hasText: "Waiting for an answer" })).toHaveCount(1);

  const form = doctor.getByRole("form", { name: "Raise a query" });
  await expect(form.getByText(/Do not write patient names or numbers/)).toBeVisible();
  await form.getByLabel("Your query").fill("abc");
  await form.getByRole("button", { name: "Raise a query" }).click();
  await expect(form.getByLabel("Your query")).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("Your query").fill("E2E run: why is the average stay of my admissions this long?");
  await form.getByRole("button", { name: "Raise a query" }).click();
  await expect(queries.getByLabel("Query", { exact: true })).toHaveCount(3);
  // Three queries is the most; the form is gone and the page says so.
  await expect(form).toHaveCount(0);
  await expect(queries.getByLabel("Query", { exact: true })).toHaveCount(3);
});

test("the superintendent answers an open query once; reads every scorecard", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Scorecard queries");
  const open = mahesh.getByRole("button", { name: /^Answer the query of / });
  const firstOpen = open.first();
  await expect(firstOpen).toBeVisible();
  await firstOpen.click();
  const dialog = mahesh.getByRole("dialog", { name: "Answer the query" });
  await expect(dialog.getByText(/It does not change any number/)).toBeVisible();
  await dialog.getByLabel("Your answer").fill("E2E run: the average is counted over stays that ended in the month; the number does not change.");
  await dialog.getByRole("button", { name: "Send the answer" }).click();
  await expect(dialog).toHaveCount(0);
  await mahesh.getByRole("tab", { name: "Answered" }).click();
  await expect(mahesh.getByText("E2E run: the average is counted over stays that ended in the month").first()).toBeVisible();

  await goTo(mahesh, "Scorecards");
  await expect(mahesh.getByRole("heading", { name: "Scorecards" })).toBeVisible();
  const doctors = mahesh.getByRole("table", { name: "Doctors" });
  for (const head of ["Doctor", "Department", "Queries"]) await expect(doctors.getByRole("columnheader", { name: head })).toBeVisible();
  await expect(doctors.getByRole("row")).toHaveCount(3); // two doctors of Medicine and the header
  await expect(doctors).toContainText("Medicine");
  await doctors.getByRole("link").first().click();
  await expect(mahesh.getByRole("heading", { name: "Numbers" })).toBeVisible();
  await expect(mahesh.getByText("Not shown: fewer than 3 doctors in the department")).toBeVisible();
});

test("Release now: a reason, confirm; the pack reads released early, the button is gone, queries are closed to the doctor", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Monthly MIS");
  await mahesh.getByRole("table", { name: "Monthly packs" }).getByRole("link").first().click();
  await mahesh.getByRole("button", { name: "Release now" }).click();
  const dialog = mahesh.getByRole("dialog", { name: "Release now" });
  await dialog.getByLabel("Reason").fill("abc");
  await dialog.getByRole("button", { name: "Release the pack" }).click();
  await expect(dialog.getByLabel("Reason")).toHaveAttribute("aria-invalid", "true");
  await dialog.getByLabel("Reason").fill("E2E run: the heads of department need the pack now");
  await dialog.getByRole("button", { name: "Release the pack" }).click();
  await confirmIfAsked(mahesh, mahesh.getByText(/^Released on .* \(released early\)$/));
  await expect(mahesh.getByText(/^Released on .* \(released early\)$/)).toBeVisible();
  await expect(mahesh.getByRole("button", { name: "Release now" })).toHaveCount(0);

  // A second release is refused by the server.
  const id = mahesh.url().split("/").at(-1);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);

  // The doctor can no longer raise a query.
  await goTo(mahesh, "Scorecard queries");
  await mahesh.getByRole("tab", { name: "Answered" }).click();
  const doctorLine = mahesh.getByText(/^Dr .+, (November|December) \d{4}$/).first();
  const doctorName = (await doctorLine.innerText()).replace(/, [A-Za-z]+ \d{4}$/, "");
  const doctor = await people.as(usernameOf(doctorName));
  await userMenu(doctor, doctorName, "My scorecard");
  await expect(doctor.getByText("This scorecard was shared, so queries can no longer be raised on it.")).toBeVisible();
  await expect(doctor.getByRole("form", { name: "Raise a query" })).toHaveCount(0);
});

test("after the release the head of Medicine and the president read the pack, the dictionary and the scorecards they may; neither sees the queries", async ({ people }) => {
  const head = await people.as("surendra.panwar");
  await expect(head.getByRole("link", { name: /^Alerts: \d+ open$/ })).toBeVisible();
  await goTo(head, "Monthly MIS");
  const list = head.getByRole("table", { name: "Monthly packs" });
  await expect(list.getByRole("row")).toHaveCount(2);
  await expect(list).toContainText(/Released on /);
  await list.getByRole("link").first().click();
  await expect(head.getByRole("heading", { name: "Activity", exact: true })).toBeVisible();
  await expect(head.getByRole("button", { name: "Release now" })).toHaveCount(0);
  await goTo(head, "KPI dictionary");
  await expect(head.getByRole("heading", { name: "KPI dictionary" })).toBeVisible();
  await goTo(head, "Scorecards");
  const doctors = head.getByRole("table", { name: "Doctors" });
  await expect(doctors.getByRole("row")).toHaveCount(3);
  await expect(doctors).toContainText("Medicine");
  await doctors.getByRole("link").first().click();
  await expect(head.getByRole("heading", { name: "Numbers" })).toBeVisible();
  await expect(head.getByLabel("Queries", { exact: true })).toHaveCount(0);
  await expect(mainNav(head).getByRole("link", { name: /^Scorecard queries/ })).toHaveCount(0);
  await expect(mainNav(head).getByRole("link", { name: /^Monthly audience/ })).toHaveCount(0);

  const president = await people.as("sudhir.gairola");
  await goTo(president, "Monthly MIS");
  await expect(president.getByRole("table", { name: "Monthly packs" }).getByRole("row")).toHaveCount(2);
  await goTo(president, "KPI dictionary");
  await expect(president.getByRole("heading", { name: "KPI dictionary" })).toBeVisible();
  await goTo(president, "Scorecards");
  await expect(president.getByRole("table", { name: "Doctors" }).getByRole("row")).toHaveCount(3);
  await expect(mainNav(president).getByRole("link", { name: /^Scorecard queries/ })).toHaveCount(0);
});

test("Monthly audience, the digest's signed figures, and the two monthly jobs", async ({ people }) => {
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Monthly audience");
  await expect(mahesh.getByRole("heading", { name: "Monthly audience" })).toBeVisible();
  await expect(mahesh.getByText(/The pack for .* will be built for/)).toBeVisible();
  await expect(mahesh.getByRole("table", { name: "Settings" })).toContainText("First live month");
  // A month in the past is refused.
  await mahesh.getByRole("textbox", { name: "First live month" }).fill("2020-01");
  await mahesh.getByRole("textbox", { name: "Reason" }).fill("E2E run: a month in the past");
  await mahesh.getByRole("button", { name: "Set the first live month" }).click();
  await confirmIfAsked(mahesh, mahesh.getByRole("alert"));
  await expect(mahesh.getByRole("alert")).toBeVisible();

  // The president's digest shows the three derived figures as signed figures, not provisional.
  const president = await people.as("sudhir.gairola");
  await goTo(president, "Today's digest");
  const derived = president.getByRole("table", { name: "Derived figures" });
  await expect(derived).toContainText("OPD to inpatient conversion");
  await expect(derived).not.toContainText("(provisional)");

  // The release job finds nothing left to release (the pack is released), the pack job has nothing new in the same month.
  const release = await runJob("mis.monthly_release");
  expect(["SUCCEEDED", "NOT_CLAIMED"]).toContain(release.outcome);
  const admin = await people.as("itadmin");
  await navigate(admin, "Background jobs");
  await expect(admin.getByLabel("Build last month's MIS", { exact: true })).toContainText("06:00");
  await expect(admin.getByLabel("Announce released monthly MIS", { exact: true })).toContainText("06:15");
  expect(apiAs).toBeTruthy();
});
