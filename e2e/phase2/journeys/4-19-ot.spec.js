// Scenario 4.19, operation theatre (demo script part 4.19; workflows OT 1-6): the schedule, a booking that is not confirmed until
// the consent and the pre-anaesthetic check are in, the check-in with the wristband (and a wrong one), the case page (times in order,
// the checklist in order, consumables and an implant with its serial number), a case that cannot be closed until everything is
// done, the implant register and guessed addresses. The seed's cases: OT-A (N9, today, confirmed), OT-B (N6, tomorrow, booked),
// OT-C (N9, closed yesterday), OT-D (N7, in theatre), OT-E (N9, cancelled). Names are random for each run (casePatients).
import { expect, apiAs, navigate, test, urlPath } from "../support/journey.js";
import { casePatients, completePhase, hospitalDay, hospitalLocal, uhidDigits } from "../support/p3.js";

const START_TIME = process.env.P3_START_TIME ?? "11:00"; // a dev stack that already holds a booking at 11:00 can use another time
const wristbandOf = async (row) => /\b\d{11}\b/.exec(await row.innerText())[0];
let bookingOfA = null;

test("the OT schedule: one table for each theatre; a cancelled booking is not listed; the head of department sees only his own", async ({ people }) => {
  const { n6, n7, n9 } = await casePatients(people);
  const nurse = await people.as("rajni.maithani");
  await navigate(nurse, "OT schedule");
  await expect(nurse.getByRole("heading", { name: "Theatre 1 (OT-1)" })).toBeVisible();
  await expect(nurse.getByRole("heading", { name: "Theatre 2 (OT-2)" })).toBeVisible();
  await expect(nurse.getByRole("columnheader", { name: "Consent" }).first()).toBeVisible();
  // Today: OT-A in OT-1 (Confirmed, both ticks) and OT-D in OT-2 (In theatre).
  const a = nurse.getByRole("row").filter({ hasText: n9 });
  await expect(a).toContainText("Confirmed");
  await expect(a).toContainText("Open reduction and internal fixation, right femur, locking plate");
  await expect(a.getByRole("cell").nth(6)).toHaveText("Yes"); // check
  await expect(a.getByRole("cell").nth(7)).toHaveText("Yes"); // consent
  await expect(nurse.getByRole("row").filter({ hasText: n7 })).toContainText("In theatre");
  // Tomorrow: OT-B (Booked, consent yes, check no); OT-2 is empty.
  await nurse.getByRole("button", { name: "Next day" }).click();
  const b = nurse.getByRole("row").filter({ hasText: n6 });
  await expect(b).toContainText("Booked");
  await expect(b.getByRole("cell").nth(6)).toHaveText("No");
  await expect(b.getByRole("cell").nth(7)).toHaveText("Yes");
  await expect(nurse.getByText("Nothing is booked in this theatre on this day.")).toBeVisible();
  // The day after tomorrow the cancelled OT-E is not listed: both theatres are empty.
  await nurse.getByRole("button", { name: "Next day" }).click();
  await expect(nurse.getByText("Nothing is booked in this theatre on this day.")).toHaveCount(2);

  // The head of Medicine: his own department's cases only (OT-D today), not the orthopaedic OT-A.
  const head = await people.as("surendra.panwar");
  await navigate(head, "OT schedule");
  await expect(head.getByRole("row").filter({ hasText: n7 })).toBeVisible();
  await expect(head.getByRole("row").filter({ hasText: n9 })).toHaveCount(0);
  // The medical superintendent sees every theatre, read only.
  const superintendent = await people.as("mahesh.dangwal");
  await navigate(superintendent, "OT schedule");
  await expect(superintendent.getByRole("row").filter({ hasText: n9 })).toBeVisible();
  await expect(superintendent.getByRole("row").filter({ hasText: n7 })).toBeVisible();
});

test("a new booking: not confirmed until the consent and the check; a check-in is refused; then confirmed; then cancelled", async ({ people }) => {
  const { n6, n9 } = await casePatients(people);
  // OT-A's start today, read from the schedule: the same theatre at that time is the double booking.
  const scheduleReader = await people.as("rajni.maithani");
  await navigate(scheduleReader, "OT schedule");
  const otAStart = /(\d\d:\d\d) to \d\d:\d\d/.exec(await scheduleReader.getByRole("row").filter({ hasText: n9 }).innerText())[1];
  const surgeon = await people.as("priya.semwal");
  await navigate(surgeon, "Inpatients");
  const row = surgeon.getByRole("row").filter({ hasText: "Medical ward" }).filter({ hasNotText: n6 }).first();
  await expect(row).toBeVisible();
  const patient = (await row.innerText()).split("\n").map((l) => l.trim()).filter(Boolean)[0].split("\t")[1];
  await row.getByRole("link", { name: "Chart" }).click();
  await expect(surgeon.getByRole("heading", { name: `Chart of ${patient}` })).toBeVisible();
  await surgeon.getByRole("tab", { name: "OT", exact: true }).click();
  await surgeon.getByRole("button", { name: "Book OT" }).click();
  const form = surgeon.getByRole("dialog", { name: "Book OT" });
  await form.getByLabel("Procedure").selectOption({ index: 1 });
  await form.getByLabel("What exactly will be done").fill("Debridement of a small ulcer");
  await form.getByRole("combobox", { name: /^Side/ }).selectOption({ index: 1 });
  await form.getByLabel("Surgeon").selectOption({ label: "Dr Priya Semwal" });
  await form.getByLabel("Theatre").selectOption({ label: "Theatre 1 (OT-1)" });
  await form.getByLabel("Date").fill(hospitalDay(0));
  await form.getByLabel("Duration (minutes)").fill("60");
  // The double booking: OT-1 at the time of OT-A is not offered (the server and the database refuse it as well, even when two ask together).
  await form.getByLabel("Start time").fill(otAStart);
  await form.getByRole("button", { name: "Book", exact: true }).click();
  await expect(form.getByText("The operation does not fit inside one of the free times shown. Choose a start time inside a free time.")).toBeVisible();
  await form.getByLabel("Date").fill(hospitalDay(-3));
  await expect(form.getByText("Free times of this theatre (choose one to start at its beginning):")).toBeVisible();
  await form.getByLabel("Start time").fill(START_TIME);
  await form.getByLabel("Find an implant").fill("plate");
  await form.getByRole("button", { name: "Search implants" }).click();
  await form.getByRole("button", { name: "Add implant" }).click();
  await form.getByLabel("Implant 1", { exact: true }).selectOption({ index: 1 });
  await form.getByRole("button", { name: "Book", exact: true }).click();
  await expect(form).toBeHidden();

  // The new booking: Booked, with what is missing.
  await surgeon.getByLabel(new RegExp(`^Booking of .*${START_TIME}$`)).getByRole("link", { name: "Open the booking" }).click();
  await expect(surgeon.getByText("Pre-anaesthetic check: waiting")).toBeVisible();
  await expect(surgeon.getByText("Procedure consent: waiting")).toBeVisible();
  await expect(surgeon.getByText("The booking is confirmed when:")).toBeVisible();
  const bookingPath = new URL(surgeon.url()).pathname;
  const uhid = uhidDigits(/UHID\s+([\d ]+)/.exec(await surgeon.getByRole("main").innerText())[1]);

  // A check-in forced through the address is refused by the server.
  const nurseApi = await apiAs("rajni.maithani");
  const forced = await nurseApi.send("POST", `/api/v1${bookingPath.replace("/ot/bookings/", "/ot/bookings/")}/check-in`, { wristbandCode: uhid }, { "Idempotency-Key": crypto.randomUUID() });
  expect(forced.status).toBe(409);
  const nurse = await people.as("rajni.maithani");
  await nurse.goto(bookingPath);
  await expect(nurse.getByRole("button", { name: "Check in", exact: true })).toHaveCount(0);

  // The consent (the surgeon), then the check (the anaesthetist): the booking is confirmed in the same step.
  await surgeon.getByLabel("Form number (from the paper form)").fill("OT-PC-E2E-01");
  await surgeon.getByRole("checkbox", { name: "The consent includes anaesthesia" }).check();
  await surgeon.getByRole("button", { name: "Record consent" }).click();
  await expect(surgeon.getByText("Procedure consent: recorded")).toBeVisible();
  await expect(surgeon.getByText("Pre-anaesthetic check: waiting")).toBeVisible();

  const anaesthetist = await people.as("vivek.ghildiyal");
  await navigate(anaesthetist, "Pre-anaesthetic checks");
  const queued = anaesthetist.getByRole("row").filter({ hasText: patient }).filter({ hasText: new RegExp(`, ${START_TIME}`) });
  await expect(queued).toContainText("No check yet");
  const { n6: seededOtB } = await casePatients(people);
  await expect(anaesthetist.getByRole("row").filter({ hasText: seededOtB })).toContainText("No check yet");
  await queued.getByRole("link", { name: /^Record check for/ }).click();
  const check = anaesthetist.getByLabel("Pre-anaesthetic check");
  await check.getByLabel("ASA class").selectOption({ index: 2 });
  await check.getByLabel("Mallampati class").selectOption({ index: 2 });
  await check.getByLabel("Relevant history and findings").fill("No previous anaesthetic problems; blood pressure controlled");
  await check.getByLabel("Fitness").selectOption("FIT");
  await check.getByLabel("Planned anaesthesia").selectOption({ index: 1 });
  await check.getByRole("button", { name: "Save check" }).click();
  await expect(anaesthetist.getByRole("status").filter({ hasText: "Check recorded" })).toBeVisible();
  await expect(anaesthetist.getByText("The booking is now confirmed.")).toBeVisible();

  // Confirmed now: the OT schedule of that day lists it.
  await nurse.goto("/ot/schedule");
  await expect(nurse.getByRole("heading", { name: "OT schedule" })).toBeVisible();
  await nurse.getByLabel("Date").fill(hospitalDay(-3));
  await expect(nurse.getByRole("row").filter({ hasText: patient }).filter({ hasText: new RegExp(`${START_TIME} to`) })).toContainText("Confirmed");

  // Cancelled by the surgeon with a reason: the slot is free again and the booking is no longer listed.
  await surgeon.reload();
  await surgeon.getByRole("button", { name: "Cancel booking" }).click();
  const cancel = surgeon.getByRole("dialog", { name: "Cancel this booking?" });
  await cancel.getByLabel("Why is it cancelled?").fill("The patient chose to wait");
  await cancel.getByRole("button", { name: "Cancel booking" }).click();
  await expect(surgeon.getByText("Cancelled", { exact: false }).first()).toBeVisible();
  await nurse.reload();
  await nurse.getByLabel("Date").fill(hospitalDay(-3));
  await expect(nurse.getByRole("row").filter({ hasText: patient }).filter({ hasText: new RegExp(`${START_TIME} to`) })).toHaveCount(0);
});

test("the OT day, OT-A: a wrong wristband is refused; the times and the checklist go in order; consumables and an implant with its serial number", async ({ people }) => {
  const { n7, n9 } = await casePatients(people);
  const nurse = await people.as("rajni.maithani");
  await navigate(nurse, "Today's cases");
  const rowA = nurse.getByRole("table", { name: "Cases of the day" }).getByRole("row").filter({ hasText: n9 });
  await expect(rowA).toContainText("Not started");
  const wrongWristband = await wristbandOf(nurse.getByRole("row").filter({ hasText: n7 }));
  const rightWristband = await wristbandOf(rowA);
  await rowA.getByRole("button", { name: `Check in ${n9}` }).click();
  const dialog = nurse.getByRole("dialog", { name: "Check in the patient" });
  await dialog.getByLabel("Scan the wristband").fill(wrongWristband);
  await dialog.getByLabel("Scan the wristband").press("Enter");
  await expect(dialog.getByText("Wrong patient. This wristband belongs to someone else.")).toBeVisible();
  await dialog.getByLabel("Scan the wristband").fill(rightWristband);
  await dialog.getByLabel("Scan the wristband").press("Enter");
  await expect(nurse).toHaveURL(urlPath("/ot/cases/{id}"));
  await expect(nurse.getByText("In theatre", { exact: true }).first()).toBeVisible();
  const checkedInMinute = hospitalLocal(0);
  bookingOfA = await nurse.getByRole("link", { name: "Open the booking" }).getAttribute("href");

  // The incision before the sign-in and the time-out is refused in words. The check-in stamps the time in the theatre to the second
  // and "Now" is a whole minute, so a "Now" pressed in the minute of the check-in is refused as "before an earlier time" (reported
  // as a finding); the journey waits for the next minute, as a nurse would, to reach the checklist rule.
  await expect.poll(() => hospitalLocal(0), { timeout: 75_000 }).not.toBe(checkedInMinute);
  await nurse.getByRole("button", { name: "Now for incision" }).click();
  await nurse.getByRole("button", { name: "Save times" }).click();
  await expect(nurse.getByText("The phases are done in order: sign-in, then time-out, then sign-out. Incision needs the time-out and leaving the theatre needs the sign-out.")).toBeVisible();

  // The checklist in order; a No on a safety item needs a reason.
  await expect(nurse.getByLabel("Time-out", { exact: true })).toContainText("Waiting for the phase before");
  const signIn = nurse.getByLabel("Sign-in", { exact: true });
  await signIn.getByLabel("Patient has confirmed identity, site, procedure and consent", { exact: true }).selectOption({ label: "No" });
  await expect(signIn.getByLabel("Reason for Patient has confirmed identity, site, procedure and consent")).toBeVisible();
  await signIn.getByLabel("Patient has confirmed identity, site, procedure and consent", { exact: true }).selectOption({ label: "Yes" });
  await completePhase(nurse, "Sign-in", "Complete sign-in");
  await completePhase(nurse, "Time-out", "Complete time-out");

  // Consumables: a suture, then more units than the store has; an implant needs its serial number, and one already recorded is refused.
  const items = nurse.getByLabel("Consumables and implants used");
  await items.getByLabel("Find an item in the OT store").fill("suture");
  await items.getByRole("button", { name: "Search items" }).click();
  await items.getByRole("button", { name: /^Use Absorbable suture/ }).click();
  const use = nurse.getByRole("dialog", { name: /^Use Absorbable suture/ });
  await use.getByLabel(/^Units used/).fill("9999");
  await use.getByRole("button", { name: "Record use" }).click();
  await expect(use.getByText("Enter the units, 1 to 999")).toBeVisible();
  // More than the store holds: the server refuses and the dialog says how many one batch can give.
  await use.getByLabel(/^Units used/).fill("999");
  await use.getByRole("button", { name: "Record use" }).click();
  await expect(use.getByText(/At most \d+ units? from one batch|does not have that many units/)).toBeVisible();
  await use.getByLabel(/^Units used/).fill("1");
  await use.getByRole("button", { name: "Record use" }).click();
  await expect(use).toBeHidden();
  await expect(items.getByRole("table", { name: "Items used" })).toContainText("Absorbable suture");

  await items.getByLabel("Find an item in the OT store").fill("plate");
  await items.getByRole("button", { name: "Search items" }).click();
  await items.getByRole("button", { name: /^Use .*plate/i }).first().click();
  const plate = nurse.getByRole("dialog", { name: /^Use / });
  await plate.getByRole("button", { name: "Record use" }).click();
  await expect(plate.getByText("Enter the serial number")).toBeVisible();
  await plate.getByLabel("Serial number").fill("LCP8-26-0417");
  await plate.getByRole("button", { name: "Record use" }).click();
  await expect(plate.getByRole("alert")).toContainText("That serial number is already recorded for this implant.");
  await plate.getByLabel("Serial number").fill("LCP8-26-9001");
  await plate.getByRole("button", { name: "Record use" }).click();
  await expect(plate).toBeHidden();
  await expect(items.getByRole("table", { name: "Items used" })).toContainText("LCP8-26-9001");

  // A line cancelled with a reason stays in the table.
  await items.getByRole("button", { name: /^Cancel the line for Absorbable suture/ }).first().click();
  const cancel = nurse.getByRole("dialog", { name: "Cancel this line?" });
  await cancel.getByLabel("Why is it cancelled?").fill("Opened but not used");
  await cancel.getByRole("button", { name: "Cancel line" }).click();
  await expect(items.getByText("Cancelled: Opened but not used")).toBeVisible();

  // The case cannot be closed: the card says what is missing.
  const closing = nurse.getByLabel("Close case", { exact: true });
  await expect(closing).toContainText("The case cannot be closed yet. Still needed:");
  await expect(closing.getByRole("button", { name: "Close case" })).toBeDisabled();
});

test("close a case: refused with the list of what is missing; then the sign-out, the times and both signatures, and it closes", async ({ people }) => {
  const { n7 } = await casePatients(people);
  const nurse = await people.as("rajni.maithani");
  await navigate(nurse, "Today's cases");
  await nurse.getByRole("table", { name: "Cases of the day" }).getByRole("row").filter({ hasText: n7 }).getByRole("link", { name: /^Open the case of/ }).click();
  const closing = nurse.getByLabel("Close case", { exact: true });
  await expect(closing).toContainText("The case cannot be closed yet. Still needed:");
  const needed = closing.getByLabel("Still needed to close");
  await expect(needed).toContainText("The sign-out checklist is not completed");
  await expect(needed).toContainText("The operation note is not signed");
  await expect(needed).toContainText("The anaesthesia record is not signed");
  await expect(closing.getByRole("button", { name: "Close case" })).toBeDisabled();
  const caseUrl = nurse.url();

  // Leaving the theatre before the sign-out is refused in words.
  await nurse.getByRole("button", { name: "Now for out of the theatre" }).click();
  await nurse.getByRole("button", { name: "Save times" }).click();
  await expect(nurse.getByText("The phases are done in order: sign-in, then time-out, then sign-out. Incision needs the time-out and leaving the theatre needs the sign-out.")).toBeVisible();
  await completePhase(nurse, "Sign-out", "Complete sign-out");
  await nurse.getByRole("button", { name: "Now for closure" }).click();
  await nurse.getByRole("button", { name: "Now for out of the theatre" }).click();
  await nurse.getByLabel("Patient went to").selectOption({ label: "Ward" });
  await nurse.getByRole("button", { name: "Save times" }).click();
  await expect(needed).not.toContainText("sign-out");

  // The surgeon writes and signs the note; the anaesthetist writes and signs the record.
  const surgeon = await people.as("anil.joshi");
  await surgeon.goto(caseUrl);
  const note = surgeon.getByLabel("Operation note", { exact: true });
  await note.getByLabel("Side").selectOption({ index: 1 });
  await note.getByLabel("Findings").fill("Infected wound with slough, no collection");
  await note.getByLabel("Steps of the operation").fill("Cleaned, debrided to bleeding tissue, irrigated, dressed");
  await note.getByRole("button", { name: "Save note" }).click();
  await expect(note.getByText("Draft saved")).toBeVisible();
  await note.getByRole("button", { name: "Sign", exact: true }).click();
  await surgeon.getByRole("dialog", { name: "Sign the operation note?" }).getByRole("button", { name: "Sign" }).click();
  await expect(note.getByText(/^Signed by Dr Anil Joshi on /)).toBeVisible();

  const anaesthetist = await people.as("vivek.ghildiyal");
  await anaesthetist.goto(caseUrl);
  const record = anaesthetist.getByLabel("Anaesthesia record", { exact: true });
  await record.getByRole("combobox").nth(0).selectOption("LOCAL"); // Anaesthesia
  await record.getByRole("combobox").nth(1).selectOption({ index: 2 }); // ASA class
  await record.getByLabel("Drugs and doses").fill("Lignocaine 2% 10 mL local infiltration");
  await record.getByRole("button", { name: "Save record" }).click();
  await expect(record.getByText("Draft saved")).toBeVisible();
  await record.getByRole("button", { name: "Sign", exact: true }).click();
  await anaesthetist.getByRole("dialog", { name: "Sign the anaesthesia record?" }).getByRole("button", { name: "Sign" }).click();
  await expect(record.getByText(/^Signed by Dr Vivek Ghildiyal on /)).toBeVisible();

  // Everything is there: the case closes.
  await nurse.reload();
  await expect(nurse.getByLabel("Close case", { exact: true })).toContainText("Everything needed is done.");
  await nurse.getByRole("button", { name: "Close case" }).click();
  const confirm = nurse.getByRole("dialog", { name: "Close this case?" });
  await expect(confirm).toContainText("After closing, the times, the checklist and the items used cannot be changed.");
  await confirm.getByRole("button", { name: "Close case" }).click();
  await expect(nurse.getByText("Case closed", { exact: true })).toBeVisible();
});

test("the implant register: the closed case's plate and screws, a search by serial number, and who may read it", async ({ people }) => {
  const { n9 } = await casePatients(people);
  const pharmacist = await people.as("neha.negi");
  await navigate(pharmacist, "Implant register");
  const table = pharmacist.getByRole("table", { name: "Implants used" });
  await expect(table).toContainText("LCP8-26-0417");
  await expect(table).toContainText("CS4536-26-1101");
  await pharmacist.getByLabel("Serial number").fill("CS4536-26-1102");
  await pharmacist.getByRole("button", { name: "Search", exact: true }).click();
  await expect(table.getByRole("row").filter({ hasText: "CS4536-26-1102" })).toContainText(n9);
  await expect(table.getByRole("row").filter({ hasText: "CS4536-26-1103" })).toHaveCount(0);

  // The surgeon reads it for his own department; the OT nurse has no register in her menu.
  const surgeon = await people.as("rajesh.nautiyal");
  await navigate(surgeon, "Implant register");
  await expect(surgeon.getByRole("table", { name: "Implants used" })).toContainText("LCP8-26-0417");
  const nurse = await people.as("rajni.maithani");
  await expect(nurse.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Implant register/ })).toHaveCount(0);
});

test("guessed addresses: another department's booking and case return nothing; a ward nurse has no OT menu", async ({ people }) => {
  const { n9 } = await casePatients(people);
  const nurse = await people.as("rajni.maithani");
  await navigate(nurse, "OT schedule");
  await nurse.getByRole("link", { name: `Open the booking of ${n9}` }).first().click();
  const bookingPath = new URL(nurse.url()).pathname;

  const medicine = await people.as("priya.semwal");
  await medicine.goto(bookingPath);
  await expect(medicine.getByRole("heading", { name: new RegExp(`for ${n9}`) })).toHaveCount(0);

  const ward = await people.as("pushpa.bisht");
  for (const label of ["OT schedule", "Today's cases", "Pre-anaesthetic checks"]) {
    await expect(ward.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${label}`) })).toHaveCount(0);
  }
  expect(bookingOfA === null || bookingOfA.startsWith("/ot/bookings/")).toBe(true);
});
