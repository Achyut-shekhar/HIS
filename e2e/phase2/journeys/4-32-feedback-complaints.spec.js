// Scenario 4.32 (demo script): feedback and complaints. The head of department's reply and close (CP-A to CP-G of the seed), the slip
// and the paper form at the front desk, the patient page on its own host, recording a complaint, the quality team's buttons, the three
// reports. The cases are found on screen by department, source, status and words; the patients of the visits are read from Dr Anil
// Joshi's critical-value alerts (the seed invents their names). Tests share state in order: written to pass once on a fresh stack.
import { apiAs, expect, openFeedbackLink, PATIENT_PAGE_URL, runJob, test } from "../support/journey.js";
import { feedbackCard, goTo, openVisitOf, patientsWithCompletedVisits, printedText, rowWith, stubPrint, userMenu } from "../support/p6.js";

const complaintsTable = (page) => page.getByRole("table", { name: "Complaints" });
// The slip text runs the link into the next line (no break in the text content), so the token is its 43 base64url characters.
const SLIP_LINK = /https?:\/\/\S+?#t=[A-Za-z0-9_-]{43}/;

test("the head of Medicine: his list holds Medicine only; CP-A cannot be closed before a reply; he replies, then closes; CP-B is overdue", async ({ people }) => {
  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "My department's complaints");
  await expect(head.getByRole("heading", { name: "My department's complaints" })).toBeVisible();
  for (const tab of ["Open", "Overdue", "Replied", "Closed", "Withdrawn"]) await expect(head.getByRole("tab", { name: tab, exact: true })).toBeVisible();
  for (const column of ["Number", "Received", "Department", "Kind of complaint", "Source", "Patient", "Reply due", "Status"]) {
    await expect(complaintsTable(head).getByRole("columnheader", { name: column })).toBeVisible();
  }
  // Only Medicine: no row of another department.
  await expect(complaintsTable(head).getByRole("row").filter({ hasText: "Orthopaedics" })).toHaveCount(0);

  // CP-B, overdue by 3 days, wants contact.
  await head.getByRole("tab", { name: "Overdue", exact: true }).click();
  const cpB = rowWith(complaintsTable(head), "Low score");
  await expect(cpB).toHaveCount(1);
  await expect(cpB).toContainText("Overdue by 3 days");
  await expect(cpB).toContainText("Wants to be contacted");

  // CP-A: Open, source "Patient's form", due in 7 days.
  await head.getByRole("tab", { name: "Open", exact: true }).click();
  const cpA = rowWith(complaintsTable(head), "Patient's form");
  await expect(cpA).toHaveCount(1);
  await expect(cpA).toContainText("Wants to be contacted");
  await expect(cpA).not.toContainText("Overdue");
  await cpA.getByRole("link").first().click();
  await expect(head.getByText("The nurse at the front desk spoke rudely when I asked about my turn and did not say how long the wait would be.")).toBeVisible();
  // The patient block: name, UHID and, because contact was wanted, the phone.
  const patient = head.getByLabel("Patient", { exact: true });
  await expect(patient).toContainText("UHID");
  await expect(patient).toContainText("Phone");
  await expect(head.getByRole("list", { name: "Timeline" })).toContainText("Received");
  // The head has no button of the quality team.
  for (const name of ["Reassign", "Change due date", "Withdraw"]) await expect(head.getByRole("button", { name, exact: true })).toHaveCount(0);

  // Close is not offered before the reply (the patient wanted contact), and the server refuses it when sent anyway.
  await expect(head.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
  await expect(head.getByRole("button", { name: "Reply", exact: true })).toBeVisible();
  const complaintId = head.url().split("/").at(-1);
  const api = await apiAs("surendra.panwar");
  const read = await api.send("GET", `/api/v1/quality/complaints/${complaintId}`);
  expect(read.status).toBe(200);
  const early = await api.send("POST", `/api/v1/quality/complaints/${complaintId}/close`, { version: read.body.complaint.version, outcome: "UPHELD", note: "E2E run: closed too early" });
  expect(early.status).toBe(409);
  expect(early.body.code).toBe("complaint_reply_first");
  let dialog;

  // Reply, then close.
  await head.getByRole("button", { name: "Reply", exact: true }).click();
  dialog = head.getByRole("dialog", { name: "Reply to the complaint" });
  await dialog.getByLabel("How you replied").selectOption({ label: "By phone" });
  await dialog.getByLabel("Reply").fill("E2E run: phoned the patient, apologised and explained how the token display shows the wait.");
  await dialog.getByRole("button", { name: "Save reply" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(head.getByLabel("Reply", { exact: true })).toContainText("By phone");
  await head.getByRole("button", { name: "Close", exact: true }).click();
  dialog = head.getByRole("dialog", { name: "Close the complaint" });
  await dialog.getByLabel("Outcome").selectOption({ label: "Upheld" });
  await dialog.getByLabel("Closing note").fill("E2E run: the front desk was reminded to tell patients the expected wait.");
  await dialog.getByRole("button", { name: "Close complaint" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(head.getByLabel("Closure", { exact: true })).toContainText("Upheld");
  await expect(head.getByRole("list", { name: "Timeline" })).toContainText("Closed");
});

test("front office prints the feedback slip of a completed visit: the print shows no patient, a second slip voids the first", async ({ people, browser }) => {
  const doctor = await people.as("anil.joshi");
  const patients = await patientsWithCompletedVisits(doctor, "Dr Anil Joshi");
  expect(patients.length).toBeGreaterThanOrEqual(1);
  const front = await people.as("kavita.rawat");
  await stubPrint(front);
  // Some seeded visits already carry feedback; take the first one still waiting for it.
  const card = feedbackCard(front);
  let found = false;
  for (const patient of patients) {
    await openVisitOf(front, patient);
    await expect(card).not.toContainText("Reading the feedback status");
    if ((await card.innerText()).includes("No feedback yet")) { found = true; break; }
  }
  expect(found, "a seeded visit without feedback").toBe(true);
  await expect(card).toContainText("No feedback yet. A slip can be printed until");
  await expect(card.getByRole("button", { name: "Feedback slip" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Paper feedback form" })).toBeVisible();

  await card.getByRole("button", { name: "Feedback slip" }).click();
  await expect(card).toContainText("Slip printed, valid until");
  const first = (await printedText(front)).at(-1);
  for (const text of ["GEIMS", "How was your visit?", "Medicine", "This link works once, until", "You do not need to give your name.", "If you cannot use the link, ask for a paper form at the front desk."]) {
    expect(first).toContain(text);
  }
  // No name, UHID or doctor on the slip.
  expect(first).not.toContain(patients[0].name);
  expect(first).not.toContain(patients[0].uhid);
  expect(first).not.toMatch(/Dr /);
  const firstLink = SLIP_LINK.exec(first)[0];

  // Printing again makes a new slip and the first stops working.
  await card.getByRole("button", { name: "Feedback slip" }).click();
  await expect.poll(async () => (await printedText(front)).length).toBe(2);
  const secondLink = SLIP_LINK.exec((await printedText(front)).at(-1))[0];
  expect(secondLink).not.toBe(firstLink);

  // The new slip works and the first one, voided by the reprint, does not.
  const second = await (await browser.newContext()).newPage();
  await second.goto(secondLink);
  await expect(second.getByRole("heading", { name: "How was your visit?" })).toBeVisible();
  await second.close();
  const patientPage = await (await browser.newContext()).newPage();
  await patientPage.goto(firstLink);
  await expect(patientPage.getByRole("status").filter({ hasText: /^This link (is not valid|has expired|has already been used)/ })).toBeVisible();
  await expect(patientPage.getByRole("heading", { name: "How was your visit?" })).toHaveCount(0);
  await patientPage.close();
});

test("the patient page: the seeded slip opens on its own host, hides its token, takes a score and a complaint, and works once", async ({ browser }) => {
  const link = openFeedbackLink();
  expect(link, "the demo seed made one open slip").toBeTruthy();
  expect(link.startsWith(PATIENT_PAGE_URL)).toBe(true);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "How was your visit?" })).toBeVisible();
  // The token left the address bar before anything else; nothing is kept in the browser.
  expect(page.url()).not.toContain("#t=");
  expect(page.url()).not.toContain("token");
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  // The page shows the department and the date, but nothing about the patient or any staff member.
  const text = await page.locator("body").innerText();
  expect(text).toContain("Medicine");
  expect(text).not.toMatch(/\bDr\b|UHID|Dr\./);
  expect(text).toContain("This link works once, until");
  for (const aspect of ["Doctor's care", "Waiting time", "Front desk and billing", "Cleanliness"]) expect(text).toContain(aspect);

  // A score is needed.
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("alert")).toContainText("Please choose how it was overall.");
  await page.getByRole("radio", { name: "2, Poor" }).click();
  await page.getByLabel("Anything else you would like to tell us? (optional)").fill("E2E run: the wait was long and nobody told us why.");
  await page.getByLabel("I want to make a complaint").check();
  await page.getByLabel("Please tell us what went wrong").fill("short");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("alert")).toContainText("Please write at least 10 characters about your complaint.");
  await page.getByLabel("Please tell us what went wrong").fill("E2E run: we waited two hours and the display never changed.");
  await page.getByLabel("Yes").check();
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Thank you for your feedback." })).toBeVisible();
  await expect(page.getByText(/Your complaint number is/)).toBeVisible();
  await expect(page.locator(".pf-number")).toHaveText(/^CP-\d{4}-P\d+$/);

  // The same address again: used. One letter changed: not valid.
  const again = await (await browser.newContext()).newPage();
  await again.goto(link);
  await expect(again.getByRole("status").filter({ hasText: "This link has already been used. Thank you." })).toBeVisible();
  await again.close();
  const last = link.at(-1);
  const wrong = await (await browser.newContext()).newPage();
  await wrong.goto(`${link.slice(0, -1)}${last === "A" ? "B" : "A"}`);
  await expect(wrong.getByRole("status").filter({ hasText: "This link is not valid." })).toBeVisible();
  await wrong.close();
  await context.close();
});

test("the complaint from the patient page reaches the head of Medicine: the intake job raises its alert", async ({ people }) => {
  const result = await runJob("quality.complaint_intake");
  expect(["SUCCEEDED", "NEEDS_REVIEW", "NOT_CLAIMED"]).toContain(result.outcome);
  expect(result.counts.raised).toBeGreaterThanOrEqual(1); // the complaint the patient page made has an alert now
  const head = await people.as("surendra.panwar");
  const doctor = await people.as("anil.joshi");
  const [, paperPatient] = await patientsWithCompletedVisits(doctor, "Dr Anil Joshi");
  await userMenu(head, "Dr Surendra Panwar", "My department's complaints");
  // CP-A was closed in the first test; the paper-form complaint of the second patient is not this one.
  const mine = rowWith(complaintsTable(head), "Patient's form").filter({ hasNotText: paperPatient.name });
  await expect(mine).toHaveCount(1);
  await mine.getByRole("link").first().click();
  await expect(head.getByText("E2E run: we waited two hours and the display never changed.")).toBeVisible();
  await expect(head.getByText("Patient page", { exact: true }).first()).toBeVisible();
  await userMenu(head, "Dr Surendra Panwar", "My alerts");
  await expect(head.getByRole("table", { name: "My alerts" }).getByRole("link", { name: /^Complaint CP-.* for Medicine$/ }).first()).toBeVisible();
});

test("the paper form: front office enters it for a second visit; a score of 1 opens a complaint", async ({ people }) => {
  const doctor = await people.as("anil.joshi");
  const patients = await patientsWithCompletedVisits(doctor, "Dr Anil Joshi");
  const front = await people.as("kavita.rawat");
  await openVisitOf(front, patients[1]);
  const card = feedbackCard(front);
  await card.getByRole("button", { name: "Paper feedback form" }).click();
  const form = front.getByRole("dialog", { name: "Paper feedback form" });
  await expect(form.getByText("Do not enter the patient's name.")).toBeVisible();
  // Overall is needed.
  await form.getByRole("button", { name: "Save paper form" }).click();
  await expect(form).toBeVisible();
  await form.getByLabel("1 Very poor").check();
  await form.getByLabel("Comment").fill("E2E run: left without being seen.");
  await form.getByLabel("The patient wants to make a complaint").check();
  await form.getByLabel("The complaint").fill("short");
  await form.getByRole("button", { name: "Save paper form" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await form.getByLabel("The complaint").fill("E2E run: the doctor was not available for the whole morning.");
  await form.getByRole("button", { name: "Save paper form" }).click();
  await expect(form.getByText("The paper form is saved.")).toBeVisible();
  await expect(form).toContainText(/A complaint was opened: CP-\d{4}-\d+\. It goes to the head of the department\./);
  expect(await form.innerText()).not.toMatch(/CP-\d{4}-P/);
  await form.getByRole("button", { name: "Close" }).click();
  await expect(card).toContainText("Feedback received on");
  await expect(card).toContainText("paper form");
  // The visit now has an answer: no second slip.
  await expect(card.getByRole("button", { name: "Feedback slip" })).toHaveCount(0);
});

test("recording a complaint: the OPD nurse records one that did not ask for contact; the head closes it from Open with a note", async ({ people }) => {
  const nurse = await people.as("sarita.uniyal");
  await userMenu(nurse, "Sarita Uniyal", "Record a complaint");
  await expect(nurse.getByRole("heading", { name: "Record a complaint" })).toBeVisible();
  await nurse.getByRole("button", { name: "Record complaint" }).click();
  await expect(nurse.getByRole("alert")).toBeVisible();
  await nurse.getByLabel("Department").selectOption({ label: "Medicine" });
  await nurse.getByLabel("Kind of complaint").selectOption({ label: "Waiting" });
  await nurse.getByRole("combobox", { name: "Received" }).selectOption({ label: "By phone" });
  await nurse.getByRole("textbox", { name: "The complaint", exact: true }).fill("E2E run: the queue board in the medicine OPD showed the wrong token for an hour.");
  await nurse.getByRole("button", { name: "Record complaint" }).click();
  const saved = nurse.getByRole("status").filter({ hasText: "Complaint CP-" });
  await expect(saved).toContainText("was recorded for Medicine. A reply is due by");
  // The form is cleared and the patient is never shown back to the person who recorded it.
  await expect(nurse.getByRole("textbox", { name: "The complaint", exact: true })).toHaveValue("");

  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "My department's complaints");
  const row = rowWith(complaintsTable(head), "Recorded by staff", "Waiting");
  await expect(row).toHaveCount(1);
  await expect(row).not.toContainText("Wants to be contacted");
  await row.getByRole("link").first().click();
  // No contact wanted: it can be closed from Open with a note, with no reply.
  await head.getByRole("button", { name: "Close", exact: true }).click();
  const dialog = head.getByRole("dialog", { name: "Close the complaint" });
  await dialog.getByLabel("Outcome").selectOption({ label: "Not upheld" });
  await dialog.getByLabel("Closing note").fill("E2E run: the board was checked and showed the right token.");
  await dialog.getByRole("button", { name: "Close complaint" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(head.getByLabel("Closure", { exact: true })).toContainText("Not upheld");
});

test("the quality team reads every department and alone moves, re-dates and withdraws a complaint; the superintendent only reads", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await goTo(quality, "Complaints");
  await expect(quality.getByRole("heading", { name: "Complaints" })).toBeVisible();
  await expect(quality.getByLabel("Department")).toBeVisible();
  // CP-G of Orthopaedics (by letter, doctor), CP-B of Medicine overdue.
  const cpG = rowWith(complaintsTable(quality), "Orthopaedics", "Doctor");
  await expect(cpG).toHaveCount(1);
  await quality.getByRole("tab", { name: "Withdrawn", exact: true }).click();
  await expect(rowWith(complaintsTable(quality), "Billing")).toHaveCount(1); // CP-F
  await quality.getByRole("tab", { name: "Replied", exact: true }).click();
  await expect(rowWith(complaintsTable(quality), "Emergency Medicine", "Waiting")).toHaveCount(1); // CP-C

  // The paper-form complaint is re-dated (refused before the day it was received) and moved to Cardiology.
  await quality.getByRole("tab", { name: "Open", exact: true }).click();
  // The paper form complaint of the second patient (a score of 1 with "wants to make a complaint": source "Patient's form").
  const doctor = await people.as("anil.joshi");
  const patients = await patientsWithCompletedVisits(doctor, "Dr Anil Joshi");
  const paper = rowWith(complaintsTable(quality), patients[1].name);
  await expect(paper).toHaveCount(1);
  await paper.getByRole("link").first().click();
  await expect(quality.getByText("Paper form").first()).toBeVisible();
  await quality.getByRole("button", { name: "Change due date" }).click();
  let dialog = quality.getByRole("dialog", { name: "Change the reply due date" });
  await dialog.getByLabel("Reply due").fill("2020-01-01");
  await dialog.getByLabel("Reason").fill("E2E run: too early");
  await dialog.getByRole("button", { name: "Change due date" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible(); // before the day it was received
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await quality.getByRole("button", { name: "Reassign" }).click();
  dialog = quality.getByRole("dialog", { name: "Move to another department" });
  // Emergency Medicine (the department of CP-C) is active, so it is offered like any other department.
  await expect(dialog.getByLabel("New department").locator("option", { hasText: "Emergency Medicine" })).toHaveCount(1);
  await dialog.getByLabel("New department").selectOption({ label: "Cardiology" });
  await dialog.getByLabel("Reason").fill("E2E run: the patient was seen by the cardiology clinic");
  await dialog.getByRole("button", { name: "Move complaint" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(quality.getByText("Cardiology").first()).toBeVisible();
  await expect(quality.getByRole("button", { name: "Withdraw" })).toBeVisible();
  await goTo(quality, "Complaints");
  await expect(rowWith(complaintsTable(quality), patients[1].name, "Cardiology")).toHaveCount(1);
  // The head of Medicine no longer has it.
  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "My department's complaints");
  await expect(complaintsTable(head).getByRole("row").filter({ hasText: patients[1].name })).toHaveCount(0);

  // The medical superintendent reads, with no Reply or Close; CP-G's alert skipped level 1 for want of a head.
  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Complaints");
  const g = rowWith(complaintsTable(mahesh), "Orthopaedics", "Doctor");
  await g.getByRole("link").first().click();
  for (const name of ["Reply", "Close", "Reassign", "Withdraw", "Change due date"]) await expect(mahesh.getByRole("button", { name, exact: true })).toHaveCount(0);
  await goTo(mahesh, "All alerts");
  await mahesh.getByLabel("Kind").selectOption({ label: "Complaint" });
  const alert = mahesh.getByRole("table", { name: "All alerts" }).getByRole("link", { name: /for Orthopaedics$/ });
  await expect(alert).toHaveCount(1);
  await alert.click();
  await expect(mahesh.getByRole("table", { name: "Timeline" })).toContainText("Level skipped");
});

test("the escalation job: the overdue complaint alert of CP-B reaches the medical superintendent and the quality team", async ({ people }) => {
  const result = await runJob("platform.alert_escalations");
  expect(["SUCCEEDED", "NEEDS_REVIEW", "NOT_CLAIMED"]).toContain(result.outcome);
  for (const [username, name] of [["mahesh.dangwal", "Dr Mahesh Dangwal"], ["garima.rana", "Garima Rana"]]) {
    const page = await people.as(username);
    await userMenu(page, name, "My alerts");
    await expect(page.getByRole("table", { name: "My alerts" }).getByRole("link", { name: /^Complaint CP-.* for Medicine$/ }).first()).toBeVisible();
  }
});

test("the three reports: scores with doctors and the 5-answer rule, comments, complaint times, print; a head sees only his department", async ({ people }) => {
  const quality = await people.as("garima.rana");
  await stubPrint(quality);
  await goTo(quality, "Feedback scores");
  await expect(quality.getByRole("heading", { name: "Feedback scores" })).toBeVisible();
  await expect(quality.getByText("A doctor's score is shown from 5 answers.").first()).toBeVisible();
  // The default range is 30 days; a longer one shows the older answers.
  const from = quality.getByRole("textbox", { name: "From" });
  const to = quality.getByRole("textbox", { name: "To", exact: true });
  await expect(quality.getByRole("heading", { name: "All answers" })).toBeVisible();
  for (const column of ["Answers", "Average (1 to 5)", "Scored 4 or 5", "Scored 1 or 2", "Slips printed", "Slips answered", "Response rate"]) {
    await expect(quality.getByRole("table", { name: "All answers" }).getByRole("columnheader", { name: column })).toBeVisible();
  }
  for (const heading of ["Medicine: by doctor", "Medicine: by question"]) await expect(quality.getByRole("heading", { name: heading })).toBeVisible();
  await expect(quality.getByRole("table", { name: "Orthopaedics: by doctor" })).toContainText("Fewer than 5 answers");
  await expect(quality.getByRole("table", { name: "Cardiology: by doctor" })).toContainText("Fewer than 5 answers");
  await quality.getByRole("button", { name: "Print" }).click();
  expect((await printedText(quality)).join(" ")).toContain("feedback scores");
  expect(await from.inputValue()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(await to.inputValue()).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await goTo(quality, "Feedback comments");
  await expect(quality.getByRole("heading", { name: "Feedback comments" })).toBeVisible();
  await expect(quality.getByText("The doctor listened carefully and explained the medicines in simple words.")).toBeVisible();
  for (const column of ["Received", "Department", "Score", "About", "How", "Comment"]) await expect(quality.getByRole("columnheader", { name: column }).first()).toBeVisible();
  await quality.getByLabel("Low scores only").check();
  await expect(quality.getByText("The doctor listened carefully and explained the medicines in simple words.")).toHaveCount(0);
  await expect(quality.getByText("Waited three hours and nobody told us why").first()).toBeVisible();

  await goTo(quality, "Complaint times");
  await expect(quality.getByRole("heading", { name: "Complaint times", level: 2 })).toBeVisible();
  for (const column of ["Department", "Received", "Open", "Overdue", "Replied on time", "Median days to reply"]) await expect(quality.getByRole("columnheader", { name: column }).first()).toBeVisible();

  // The head of Medicine sees only Medicine, through the user menu.
  const head = await people.as("surendra.panwar");
  await userMenu(head, "Dr Surendra Panwar", "Feedback scores");
  await expect(head.getByRole("heading", { name: "Medicine: by doctor" })).toBeVisible();
  await expect(head.getByRole("heading", { name: "Orthopaedics: by doctor" })).toHaveCount(0);
  await expect(head.getByRole("heading", { name: "Cardiology: by doctor" })).toHaveCount(0);

  const mahesh = await people.as("mahesh.dangwal");
  await goTo(mahesh, "Feedback scores");
  await expect(mahesh.getByRole("heading", { name: "Orthopaedics: by doctor" })).toBeVisible();
});
