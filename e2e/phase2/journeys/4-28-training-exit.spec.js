// Scenario 4.28: training, renewals and exit (the demo seed's TR-A to TR-C, RN-A to RN-C, EX-A to EX-D). HR keeps the
// courses and sessions and the exits; the medical superintendent acknowledges the expired-registration report; each function
// clears its own item. The seeded cases are dated from the seed day, so rows are found by person and course, not by date.
import { expect, test } from "../support/journey.js";
import { confirmIfAsked, go, hospitalDayOffset, idOf, pick } from "../support/p5.js";

const table = (page, name) => page.getByRole("table", { name, exact: true });
const rowOf = (page, name, text) => table(page, name).getByRole("row").filter({ hasText: text });

test.describe("4.28 training, renewals and exit", () => {
  test("step 1: the course list and the mandatory list; HR adds a course", async ({ people }) => {
    const hr = await people.as("pooja.bhatt");
    await go(hr, "Courses");
    const courses = table(hr, "Courses");
    for (const code of ["BLS", "ACLS", "FIRE", "IPC", "BMW", "PSAFETY", "RADSAFE", "POSH"]) await expect(rowOf(hr, "Courses", code).first()).toBeVisible();
    await expect(rowOf(hr, "Courses", "FIRE")).toContainText("12");
    for (const code of ["FIRE", "IPC", "BMW"]) await expect(rowOf(hr, "Mandatory courses", "Everyone").filter({ hasText: new RegExp(code === "FIRE" ? "Fire safety" : code === "IPC" ? "Infection" : "waste", "i") }).first()).toBeVisible();
    await hr.getByRole("button", { name: "Add a course" }).click();
    const dialog = hr.getByRole("dialog", { name: "Add a course" });
    await dialog.getByLabel("Course code").fill("E2E_DRILL");
    await dialog.getByLabel("Course name").fill("Mock drill for the wards");
    await dialog.getByLabel("Valid for (months)").fill("6");
    await dialog.getByRole("button", { name: /^(Add|Save)/ }).click();
    await expect(courses.getByRole("row").filter({ hasText: "E2E_DRILL" })).toBeVisible();
  });

  test("steps 2-3: TR-A is held (attendance marked); TR-B has one seat left and a booking fills it", async ({ people }) => {
    const hr = await people.as("meenakshi.dobhal");
    await go(hr, "Training calendar");
    const held = rowOf(hr, "Training sessions", "Fire safety").filter({ hasText: "Held" });
    await expect(held).toContainText("3 of 10 booked");
    await held.getByRole("link", { name: /^Open session/ }).click();
    await expect(hr.getByRole("heading", { name: "Fire safety" })).toBeVisible();
    await expect(rowOf(hr, "Booked people", "Gita Bisht")).toContainText("Attended");
    await expect(rowOf(hr, "Booked people", "Mamta Rana")).toContainText("Attended");
    await expect(rowOf(hr, "Booked people", "Poonam Kholiya")).toContainText("Absent");

    await go(hr, "Training calendar");
    const next = rowOf(hr, "Training sessions", "Basic life support").filter({ hasText: "Scheduled" });
    await expect(next).toContainText("3 of 4 booked");
    await next.getByRole("link", { name: /^Open session/ }).click();
    const book = hr.getByLabel("Book people");
    await book.getByLabel("Find the person").fill("Pratibha");
    await book.getByRole("button", { name: /^Choose / }).first().click();
    await book.getByRole("button", { name: /^Book 1 person/ }).click();
    await expect(hr.getByText("0 seats are left.").or(hr.getByText(/Full/)).first()).toBeVisible();
  });

  test("step 5: Training due by course: expiring soon, expired and not done", async ({ people }) => {
    const hr = await people.as("meenakshi.dobhal");
    await go(hr, "Training due");
    await pick(hr, "Course", "Basic life support");
    await expect(rowOf(hr, "Training due", "Hemlata Joshi")).toContainText("Expiring soon");
    await expect(rowOf(hr, "Training due", "Hemlata Joshi")).toContainText("Expires in 20 days");
    await expect(rowOf(hr, "Training due", "Kamla Pandey")).toContainText("Expired");
    await expect(rowOf(hr, "Training due", "Poonam Kholiya")).toContainText("Not done");
    await pick(hr, "Course", "Fire safety");
    await expect(rowOf(hr, "Training due", "Sushila Negi")).toContainText("Not done");

    // The nursing superintendent opens a nurse's training from the same list and records a certificate there.
    const sup = await people.as("kusum.dimri");
    await go(sup, "Training due");
    await pick(sup, "Course", "Basic life support");
    await rowOf(sup, "Training due", "Kamla Pandey").getByRole("link").first().click();
    await expect(sup.getByRole("heading", { name: "Training of Kamla Pandey" })).toBeVisible();
    await expect(sup.getByRole("link", { name: "Open the staff record" })).toHaveCount(0);
    await sup.getByRole("button", { name: "Record a certificate" }).click();
    const dialog = sup.getByRole("dialog", { name: "Record a certificate" });
    await dialog.getByLabel("Course").selectOption({ label: "Basic life support" });
    await dialog.getByLabel("Completed on").fill(hospitalDayOffset(-1));
    await dialog.getByLabel("Issued by").fill("Resuscitation training centre, Dehradun");
    await dialog.getByLabel("Certificate number").fill("E2E-BLS-7781");
    await dialog.getByRole("button", { name: "Record certificate" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rowOf(sup, "Completions", "E2E-BLS-7781")).toBeVisible();
  });

  test("step 6: My training is the nurse's own, read only", async ({ people }) => {
    const nurse = await people.as("pushpa.bisht");
    await nurse.getByRole("banner").getByRole("button", { name: "Pushpa Bisht" }).click();
    await nurse.getByRole("menuitem", { name: "My training" }).click();
    await expect(nurse.getByRole("heading", { name: "My training" })).toBeVisible();
    await expect(nurse.getByRole("button", { name: "Record a certificate" })).toHaveCount(0);
  });

  test("steps 7-8: Renewals (RN-A, RN-B; RN-C is not listed); the medical superintendent acknowledges the expired report, needing a note of 10 characters", async ({ people }) => {
    const hr = await people.as("meenakshi.dobhal");
    await go(hr, "Renewals");
    const list = table(hr, "Expiring and expired");
    await expect(list.getByRole("row").filter({ hasText: "Savita Chauhan" })).toContainText("Expires in 25 days");
    await expect(list.getByRole("row").filter({ hasText: "Savita Chauhan" })).toContainText("30 days left");
    await expect(list.getByRole("row").filter({ hasText: "Naveen Kukreti" })).toContainText("Expired");
    await expect(list.getByRole("row").filter({ hasText: "Ritika Sati" })).toHaveCount(0);

    const ms = await people.as("mahesh.dangwal");
    await go(ms, "Expired registrations");
    await expect(rowOf(ms, "Expired registrations", "Naveen Kukreti")).toContainText("Waiting for acknowledgement");
    await ms.getByRole("button", { name: "Acknowledge the expired registration of Dr Naveen Kukreti" }).click();
    const dialog = ms.getByRole("dialog", { name: "Acknowledge the expired registration of Dr Naveen Kukreti" });
    await dialog.getByLabel("Note").fill("short");
    await expect(dialog.getByText("Write at least 10 characters")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Acknowledge", exact: true })).toBeDisabled();
    await dialog.getByLabel("Note").fill("Checked with the council: no renewal has been filed");
    await dialog.getByRole("button", { name: "Acknowledge", exact: true }).click();
    await expect(ms.getByText("Acknowledged: the expired Medical registration of Dr Naveen Kukreti.")).toBeVisible();
    await pick(ms, "Show", "Acknowledged");
    await expect(rowOf(ms, "Expired registrations", "Ritika Sati")).toContainText("Dr Mahesh Dangwal");
  });

  test("step 9: the Exits list (EX-A and EX-B) and EX-A's exit page with its clearance", async ({ people }) => {
    const hr = await people.as("pooja.bhatt");
    await go(hr, "Exits");
    await expect(rowOf(hr, "Exits", "Bhagwati Mehra")).toContainText("10 days left");
    await expect(rowOf(hr, "Exits", "Bhagwati Mehra")).toContainText("2 of 5 cleared");
    await expect(rowOf(hr, "Exits", "Sarla Fartiyal")).toContainText("Last day today");
    await expect(rowOf(hr, "Exits", "Sarla Fartiyal")).toContainText("0 of 5 cleared");
    await rowOf(hr, "Exits", "Bhagwati Mehra").getByRole("link", { name: "Open staff record of Bhagwati Mehra" }).click();
    await expect(hr.getByRole("heading", { name: "Bhagwati Mehra" })).toBeVisible();
    await expect(hr.getByText("After the last working day", { exact: true })).toBeVisible();
    await expect(hr.getByText("2 of 5 cleared")).toBeVisible();
    for (const button of ["Change last working day", "Withdraw exit", "End access now"]) await expect(hr.getByRole("button", { name: button })).toBeVisible();

    // The medical superintendent reads the same exit but has no buttons and no staff record.
    const ms = await people.as("mahesh.dangwal");
    await go(ms, "Exits");
    await ms.getByRole("link", { name: "Open exit of Bhagwati Mehra" }).click();
    await expect(ms.getByRole("heading", { name: "Exit of Bhagwati Mehra" })).toBeVisible();
    await expect(ms.getByRole("button", { name: "Withdraw exit" })).toHaveCount(0);
    await expect(ms.getByRole("link", { name: /^Open staff record of/ })).toHaveCount(0);
  });

  test("step 10: HR records an exit for a new nurse, changes the last day, then withdraws it (a reason of 10 characters each)", async ({ people }) => {
    const hr = await people.as("pooja.bhatt");
    await go(hr, "Staff");
    await hr.getByRole("main").getByRole("link", { name: "New staff" }).click();
    const form = hr.getByRole("form", { name: "New staff" });
    await form.getByLabel("Employee number").fill("EMP-0102");
    await form.getByLabel("Full name").fill("Rakhi Negi");
    await form.getByLabel("Designation").selectOption({ label: "Ward Nurse" });
    await form.getByLabel("Department").selectOption({ index: 1 });
    await form.getByRole("button", { name: "Save staff member" }).click();
    await expect(hr.getByRole("heading", { name: "Rakhi Negi" })).toBeVisible();
    idOf(hr);

    await hr.getByRole("button", { name: "Record exit" }).click();
    const record = hr.getByRole("form", { name: "Record exit" });
    await record.getByLabel("Kind of exit").selectOption({ label: "Resignation" });
    await record.getByLabel("Notice given on").fill(hospitalDayOffset(0));
    await record.getByLabel("Last working day").fill(hospitalDayOffset(20));
    await record.getByRole("button", { name: "Record exit" }).click();
    await confirmIfAsked(hr, "pooja.bhatt", hr.getByText("On notice", { exact: true }).first());
    await expect(hr.getByText("0 of 5 cleared")).toBeVisible();

    await hr.getByRole("button", { name: "Change last working day" }).click();
    const change = hr.getByRole("dialog", { name: "Change the last working day" });
    await change.getByLabel("New last working day").fill(hospitalDayOffset(25));
    await change.getByLabel("Reason").fill("short");
    await change.getByRole("button", { name: /^(Change|Save)/ }).click();
    await expect(change.getByText(/at least 10/i).first()).toBeVisible();
    await change.getByLabel("Reason").fill("The notice period was agreed again with the ward");
    await change.getByRole("button", { name: /^(Change|Save)/ }).click();
    await confirmIfAsked(hr, "pooja.bhatt", hr.getByText("0 of 5 cleared"));
    await expect(change).toHaveCount(0);

    await hr.getByRole("button", { name: "Withdraw exit" }).click();
    const withdraw = hr.getByRole("dialog", { name: "Withdraw this exit?" });
    await withdraw.getByLabel("Reason").fill("The person stayed on after talking to the ward");
    await withdraw.getByRole("button", { name: /^Withdraw/ }).click();
    await confirmIfAsked(hr, "pooja.bhatt", hr.getByRole("button", { name: "Record exit" }));
  });

  test("step 11: each function clears its own item: IT the logins of EX-B's nurse; a nurse's handover by the nursing superintendent", async ({ people }) => {
    const it = await people.as("vikas.chauhan");
    await go(it, "Clearance");
    const row = rowOf(it, "Clearance items", "Sarla Fartiyal").filter({ hasText: "Logins, devices and tokens" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: /^Clear / }).click();
    const dialog = it.getByRole("dialog", { name: "Clear this item" });
    await dialog.getByLabel("Outcome").selectOption({ label: "Clear" });
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rowOf(it, "Clearance items", "Sarla Fartiyal").filter({ hasText: "Logins, devices and tokens" })).toHaveCount(0); // it leaves the Waiting list

    const sup = await people.as("kusum.dimri");
    await go(sup, "Clearance");
    await expect(rowOf(sup, "Clearance items", "Bhagwati Mehra").filter({ hasText: "Handover of duties" })).toBeVisible();
    await expect(rowOf(sup, "Clearance items", "Bhagwati Mehra").filter({ hasText: "Logins" })).toHaveCount(0); // not her function
  });

  test("step 13: a person who left (EX-C) and a withdrawn exit (EX-D)", async ({ people }) => {
    const hr = await people.as("meenakshi.dobhal");
    await go(hr, "Exits");
    await pick(hr, "Status", "Left");
    await expect(rowOf(hr, "Exits", "Yogesh Tiwari")).toContainText("5 of 5 cleared");
    await expect(rowOf(hr, "Exits", "Yogesh Tiwari")).toContainText("Ended");
    await pick(hr, "Status", "Withdrawn");
    await expect(rowOf(hr, "Exits", "Nirmala Adhikari")).toBeVisible();
    await rowOf(hr, "Exits", "Nirmala Adhikari").getByRole("link", { name: /^Open staff record of/ }).click();
    await expect(hr.getByText("Active", { exact: true }).first()).toBeVisible();
    await expect(hr.getByText("Withdrawn").first()).toBeVisible();
  });
});
