// Scenario 4.15: appointments. The coordinator reads the schedules and sees the warning before an absence; the front
// office books (a registered patient, then a caller who is not registered), finds an appointment by number and phone,
// records a reminder call, reschedules and cancels, checks in (a visit with its token), reads To rebook and the "Did not
// come" day; the doctor reads My appointments; OPD queues count them; the patient's page lists them.
// Today's slots are past by the afternoon ("Slot has passed"), so the journey books for tomorrow; the "Full" label of
// Dr Nautiyal's 10:00 slot is asserted by its two bookings and the missing Book button, which hold at any hour.
// Not covered: the appointments made from a follow-up or a referral (they need the follow-up and referral screens'
// seeded rows by name), and the registration of a new patient during a caller's check-in (the existing-record path is used).
import { expect, navigate, test } from "../support/journey.js";
import { hospitalDay } from "../support/p1.js";

const slotsTable = (page) => page.getByRole("table", { name: "Slots" });

async function chooseDay(page, date, department, doctor) {
  await page.getByLabel("Date", { exact: true }).fill(date);
  await page.getByLabel("Department").selectOption({ label: department });
  if (doctor) await page.getByLabel("Doctor", { exact: true }).selectOption({ label: doctor });
}

test("scenario 4.15: schedules, booking, reminder calls, check-in, rebooking", async ({ people }) => {
  const today = hospitalDay(0);
  const tomorrow = hospitalDay(1);
  const dayAfter = hospitalDay(2);
  const yesterday = hospitalDay(-1);

  // Step 1: the coordinator reads the schedules; the front office sees the same page without buttons.
  const coordinator = await people.as("savita.rawal");
  await navigate(coordinator, "Doctor schedules");
  const sessions = coordinator.getByRole("table", { name: "Sessions" });
  await expect(sessions.getByRole("row").filter({ hasText: "Dr Anil Joshi" }).filter({ hasText: "Monday" })).toContainText("09:00 to 13:00");
  await expect(sessions.getByRole("row").filter({ hasText: "Dr Anil Joshi" }).filter({ hasText: "Monday" })).toContainText("16 of 15 minutes");
  await expect(sessions.getByRole("row").filter({ hasText: "Dr Rajesh Nautiyal" }).filter({ hasText: "Monday" })).toContainText("2 patients per slot");
  await expect(sessions.getByRole("row").filter({ hasText: "Dr Priya Semwal" }).filter({ hasText: "Monday" }).filter({ hasText: "16:00 to 19:00" })).toContainText("9 of 20 minutes");
  const away = coordinator.getByRole("table", { name: "Not available" });
  await expect(away.getByRole("row").filter({ hasText: "Dr Priya Semwal" })).toContainText("16:00 to 18:00");
  await expect(away.getByRole("row").filter({ hasText: "Dr Rajesh Nautiyal" })).toContainText("Whole day");
  const frontOffice = await people.as("kavita.rawat");
  await navigate(frontOffice, "Doctor schedules");
  await expect(frontOffice.getByRole("table", { name: "Sessions" })).toBeVisible();
  await expect(frontOffice.getByRole("button", { name: "Add a session" })).toHaveCount(0);
  await expect(frontOffice.getByRole("button", { name: "Add unavailability" })).toHaveCount(0);

  // Step 2: the warning before an absence; then an absence is withdrawn.
  await coordinator.getByRole("button", { name: "Add unavailability" }).click();
  const absence = coordinator.getByRole("dialog", { name: "Add unavailability" });
  // Tomorrow with Dr Joshi has booked appointments. (Dr Nautiyal's day three days on is already marked absent by the seed,
  // so the box there says no booked appointment is affected.)
  await absence.getByLabel("Department").selectOption({ label: "Medicine" });
  await absence.getByLabel("Doctor").selectOption({ label: "Dr Anil Joshi" });
  await absence.getByLabel("Date").fill(tomorrow);
  await absence.getByLabel("Reason").fill("Doctor at a seminar for the whole day");
  await absence.getByRole("button", { name: "Check and continue" }).click();
  await expect(absence.getByText("Before you go on")).toBeVisible();
  await expect(absence.getByText(/\d+ booked appointments? will need rebooking\./)).toBeVisible();
  await expect(absence.getByText(/They stay booked; the front office finds them under To rebook and phones each patient\./)).toBeVisible();
  await absence.getByRole("button", { name: "Back" }).click();
  await absence.getByRole("button", { name: "Close" }).click();
  await coordinator.getByRole("button", { name: /^Withdraw unavailability of Dr Priya Semwal/ }).click();
  const withdraw = coordinator.getByRole("dialog", { name: "Withdraw unavailability" });
  await expect(withdraw.getByText("The doctor offers these slots again.")).toBeVisible();
  await withdraw.getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(away.getByRole("row").filter({ hasText: "Dr Priya Semwal" })).toHaveCount(0);

  // Step 4 (read first): today's Orthopaedics 10:00 slot holds two bookings and has no Book button, whatever the hour.
  await navigate(frontOffice, "Appointments");
  await chooseDay(frontOffice, today, "Orthopaedics", null);
  const fullSlot = slotsTable(frontOffice).getByRole("row").filter({ hasText: "10:00 to 10:20" });
  await expect(fullSlot).toContainText(/booked/i);
  expect((await fullSlot.innerText()).match(/BOOKED/gi)?.length).toBe(2);
  await expect(fullSlot.getByRole("button", { name: /^Book / })).toHaveCount(0);
  const seatsOfOne = (await fullSlot.innerText()).match(/(\d{4} \d{4} \d{3})/);
  expect(seatsOfOne).toBeTruthy();
  const registeredUhid = seatsOfOne[1];

  // Step 3: book a registered patient for tomorrow, then a caller who is not registered.
  await chooseDay(frontOffice, tomorrow, "Medicine", "Dr Anil Joshi");
  await expect(slotsTable(frontOffice)).toBeVisible();
  const freeButtons = slotsTable(frontOffice).getByRole("button", { name: /^Book Dr Anil Joshi at/ });
  await expect(freeButtons.first()).toBeVisible();
  await freeButtons.last().click();
  const book = frontOffice.getByRole("dialog");
  await book.getByLabel("Registered patient").check();
  await book.getByLabel("Find the patient").fill(registeredUhid);
  await frontOffice.keyboard.press("Enter");
  await book.getByRole("button", { name: /^1\. / }).click();
  await book.getByLabel("Source").selectOption({ label: "Phone" });
  await book.getByRole("button", { name: "Book appointment" }).click();
  const booked = book.getByRole("status").filter({ hasText: "Appointment booked" });
  await expect(booked).toBeVisible();
  const registeredNo = (await booked.locator(".his-mono, [class*=mono]").first().innerText().catch(() => "")) || (await booked.innerText()).match(/\b(\d{9})\b/)?.[1];
  expect(registeredNo).toMatch(/^\d{9}$/);
  await expect(book.getByRole("button", { name: "Print slip" })).toBeVisible();
  await book.getByRole("button", { name: "Done" }).click();

  await freeButtons.last().click();
  const callerBook = frontOffice.getByRole("dialog");
  await callerBook.getByLabel("Not registered yet").check();
  await callerBook.getByLabel("Caller's name").fill("Mohan Lal Rawat");
  await callerBook.locator(`input[name="phone"]`).fill("9876501234");
  // Leaving the phone field checks the number against registered patients: let that answer come before booking.
  const numberChecked = frontOffice.waitForResponse((r) => r.url().includes("/patients/search"));
  await callerBook.locator(`input[name="phone"]`).blur();
  await numberChecked;
  await callerBook.getByLabel("Source").selectOption({ label: "Phone" });
  await callerBook.getByRole("button", { name: "Book appointment" }).click();
  const callerBooked = callerBook.getByRole("status").filter({ hasText: "Appointment booked" });
  await expect(callerBooked).toBeVisible();
  const callerNo = (await callerBooked.innerText()).match(/\b(\d{9})\b/)?.[1];
  expect(callerNo).toMatch(/^\d{9}$/);
  await callerBook.getByRole("button", { name: "Done" }).click();

  // Step 5: find the appointment by its number, and the caller by phone (the phone shows only in the search).
  await frontOffice.getByLabel("Find an appointment").fill(registeredNo);
  await frontOffice.getByRole("button", { name: "Search appointments" }).click();
  await expect(frontOffice.getByRole("table", { name: "Appointments found" }).getByText(registeredNo)).toBeVisible();
  await frontOffice.getByLabel("Find an appointment").fill("9876501234");
  await frontOffice.getByRole("button", { name: "Search appointments" }).click();
  const found = frontOffice.getByRole("table", { name: "Appointments found" });
  await expect(found.getByText(callerNo)).toBeVisible();
  await expect(found.getByText("Mohan Lal Rawat")).toBeVisible();
  await expect(found.getByText("9876501234")).toBeVisible();

  // Step 6: reminder calls for tomorrow: record Reached on one; the Last call column changes.
  await navigate(frontOffice, "Reminder calls");
  await expect(frontOffice.getByRole("heading", { name: "Reminder calls" }).first()).toBeVisible();
  const reminders = frontOffice.getByRole("table", { name: "Reminder calls" });
  await expect(reminders).toBeVisible();
  const callerRow = reminders.getByRole("row").filter({ hasText: "Mohan Lal Rawat" });
  await expect(callerRow).toContainText("9876501234");
  await callerRow.getByRole("button", { name: /^Reached for/ }).click();
  await expect(callerRow).toContainText("Reached");
  await expect(reminders.getByRole("row").filter({ hasText: "No answer" }).first()).toBeVisible();

  // Step 7: reschedule the registered patient's appointment to the day after; cancel the caller's.
  await navigate(frontOffice, "Appointments");
  await frontOffice.getByLabel("Find an appointment").fill(registeredNo);
  await frontOffice.getByRole("button", { name: "Search appointments" }).click();
  await frontOffice.getByRole("table", { name: "Appointments found" }).getByRole("link", { name: registeredNo }).click();
  await frontOffice.getByRole("button", { name: "Reschedule" }).click();
  const move = frontOffice.getByRole("dialog", { name: "Reschedule appointment" });
  await move.getByLabel("New date").fill(dayAfter);
  await move.getByLabel("New slot").selectOption({ index: 1 });
  await move.getByLabel("Reason").fill("The patient asked for another day");
  await move.getByRole("button", { name: "Reschedule", exact: true }).click();
  await expect(frontOffice.getByText("Moved from")).toBeVisible();
  await expect(frontOffice.getByRole("link", { name: registeredNo })).toBeVisible();

  await navigate(frontOffice, "Appointments");
  await frontOffice.getByLabel("Find an appointment").fill(callerNo);
  await frontOffice.getByRole("button", { name: "Search appointments" }).click();
  await frontOffice.getByRole("table", { name: "Appointments found" }).getByRole("link", { name: callerNo }).click();
  await frontOffice.getByRole("button", { name: "Cancel appointment" }).click();
  const cancel = frontOffice.getByRole("dialog", { name: "Cancel appointment" });
  await cancel.getByLabel("Why").selectOption({ label: "The patient asked" });
  await cancel.getByLabel("Reason").fill("The caller phoned to cancel");
  await cancel.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(frontOffice.getByText("Cancelled", { exact: true }).first()).toBeVisible();

  // Step 8: check in a booked appointment of today: the visit opens with its token.
  await navigate(frontOffice, "Appointments");
  await chooseDay(frontOffice, today, "Medicine", "Dr Anil Joshi");
  const bookedToday = slotsTable(frontOffice).getByRole("row").filter({ hasText: /\d{9}.*booked/is }).filter({ hasNotText: "(not registered)" }).first();
  const todayNo = (await bookedToday.innerText()).match(/\b(\d{9})\b/)?.[1];
  expect(todayNo).toMatch(/^\d{9}$/);
  await frontOffice.getByLabel("Find an appointment").fill(todayNo);
  await frontOffice.getByRole("button", { name: "Search appointments" }).click();
  await frontOffice.getByRole("table", { name: "Appointments found" }).getByRole("link", { name: todayNo }).click();
  await frontOffice.getByRole("link", { name: "Check in", exact: true }).click();
  // The doctor and department come from the appointment; the consultation is chosen once the list has loaded.
  const consultation = frontOffice.getByLabel(/^Consultation/);
  await expect(consultation).toBeEnabled();
  await consultation.selectOption({ index: 1 });
  await frontOffice.getByRole("button", { name: /^Check in \(Ctrl\+Enter\)/ }).click();
  await expect(frontOffice.getByRole("heading", { name: "OPD visit" }).first()).toBeVisible();
  // A cash patient with a fee waits for the cashier, who gives the token; otherwise the token shows at once.
  await expect(frontOffice.getByText(/^Token/).or(frontOffice.getByText(/payment/i)).first()).toBeVisible();

  // Step 9: To rebook: the two appointments of the doctor's absent day, with the reason.
  await navigate(frontOffice, "To rebook");
  await expect(frontOffice.getByText("The doctor no longer offers this slot (the session ended or the doctor is unavailable). Phone the patient, then reschedule or cancel.")).toBeVisible();
  const rebook = frontOffice.getByRole("table", { name: "Appointments to rebook" });
  await expect(rebook.getByRole("row").filter({ hasText: "Dr Rajesh Nautiyal" })).toHaveCount(2);
  await expect(rebook.getByRole("row").filter({ hasText: "TO REBOOK" })).toHaveCount(2);

  // Step 10: yesterday's booked appointment nobody came for.
  await navigate(frontOffice, "Appointments");
  await chooseDay(frontOffice, yesterday, "Medicine", null);
  const didNotCome = slotsTable(frontOffice).getByRole("row").filter({ hasText: "DID NOT COME" });
  await expect(didNotCome).toHaveCount(1);
  const missedNo = (await didNotCome.innerText()).match(/\b(\d{9})\b/)?.[1];
  await frontOffice.getByLabel("Find an appointment").fill(missedNo);
  await frontOffice.getByRole("button", { name: "Search appointments" }).click();
  await frontOffice.getByRole("table", { name: "Appointments found" }).getByRole("link", { name: missedNo }).click();
  await expect(frontOffice.getByText(/The patient did not come on .*\. It cannot be checked in now\. If the patient calls, reschedule it\./)).toBeVisible();
  await expect(frontOffice.getByRole("link", { name: "Check in", exact: true })).toHaveCount(0);

  // Step 11: the doctor's view (no phone), and OPD queues counts the appointments.
  const doctor = await people.as("anil.joshi");
  await navigate(doctor, "My appointments");
  const mine = doctor.getByRole("table", { name: "My appointments" });
  await expect(mine).toBeVisible();
  await expect(mine.getByRole("columnheader", { name: "Phone" })).toHaveCount(0);
  await navigate(frontOffice, "OPD queues");
  await expect(frontOffice.getByRole("columnheader", { name: "Appointments booked" })).toBeVisible();
  await expect(frontOffice.getByRole("columnheader", { name: "Appointments checked in" })).toBeVisible();

  // Step 12: the patient's page lists the appointments.
  await navigate(frontOffice, "Find a patient");
  await frontOffice.getByLabel("Search for a patient").fill(registeredUhid);
  await frontOffice.keyboard.press("Enter");
  await frontOffice.getByRole("button", { name: /^1\. / }).click();
  await expect(frontOffice.getByRole("table", { name: "Appointments" })).toBeVisible();
});
