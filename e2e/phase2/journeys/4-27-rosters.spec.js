// Scenario 4.27: rosters, staffing norms, attendance, leave and swaps (the demo seed's RO-A to RO-C, AT-A, AT-B, LV-A to LV-C,
// SW-A and SW-B). The nursing superintendent keeps the rosters; HR imports the punch file; the ward nurse sees her ward.
import { fileURLToPath } from "node:url";
import { expect, test } from "../support/journey.js";
import { approveOpen, go, nextMondayWords, pick } from "../support/p5.js";

const table = (page, name) => page.getByRole("table", { name });

test.describe.serial("4.27 rosters, attendance, leave and swaps", () => {
  test("steps 1-2: the Medical ward roster is published with its shortfall acknowledged; the ICU draft cannot be published without a note for each short shift", async ({ people }) => {
    const sup = await people.as("kusum.dimri");
    await go(sup, "Rosters");
    await pick(sup, "Unit or department", "Unit: Medical ward");
    const weeks = table(sup, "Weeks and their rosters");
    await expect(weeks.getByRole("row").filter({ hasText: "Published" }).filter({ hasText: "1 not acknowledged" })).toHaveCount(1); // next week
    const thisWeek = weeks.getByRole("row").filter({ hasText: "Published" }).filter({ hasText: "None" });
    await expect(thisWeek.first()).toBeVisible();
    await thisWeek.first().getByRole("link", { name: /^Open the roster/ }).click();
    await expect(sup.getByRole("heading", { name: "Roster: Medical ward" })).toBeVisible();
    for (const card of ["Shifts", "Staff against the target", "Acknowledged shortfalls"]) await expect(sup.getByText(card, { exact: true }).first()).toBeVisible();
    await expect(sup.getByText("One nurse short on this evening: the second nurse is on a training course")).toBeVisible();
    await expect(sup.getByText("M morning (08:00 to 14:00), E evening (14:00 to 20:00), N night (20:00 to 08:00), G general (09:00 to 17:00). A shift belongs to the day it starts.")).toBeVisible();
    await expect(sup.getByRole("button", { name: "Amend" })).toBeVisible();
    await expect(sup.getByRole("button", { name: /^Add shifts/ })).toHaveCount(0);
    await expect(sup.getByRole("heading", { name: "Warnings" })).toHaveCount(0);

    // The ICU draft (next week): every short shift needs a note.
    await go(sup, "Rosters");
    await pick(sup, "Unit or department", "Unit: Intensive care unit");
    await table(sup, "Weeks and their rosters").getByRole("row").filter({ hasText: "Draft" }).getByRole("link", { name: /^Open the roster/ }).first().click();
    await expect(sup.getByText("21 shifts have fewer staff than the target. Publishing asks you to write why each is acceptable.")).toBeVisible();
    await sup.getByRole("button", { name: "Publish", exact: true }).click();
    const dialog = sup.getByRole("dialog", { name: "Publish this roster" });
    await expect(dialog).toContainText("21 shifts have fewer staff than the target. Write why each is acceptable before you publish.");
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(dialog.getByText("Write why this is acceptable (at least 10 characters)").first()).toBeVisible();
    await dialog.getByLabel(/^Mon .*Morning: 2 of 6/).fill("short");
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(dialog.getByText("Write why this is acceptable (at least 10 characters)").first()).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test("step 4: the Medicine department roster is published; a head of department keeps only their own department's", async ({ people }) => {
    const head = await people.as("surendra.panwar");
    await go(head, "Rosters");
    await pick(head, "Unit or department", "Department: Medicine");
    await expect(table(head, "Weeks and their rosters").getByRole("row").filter({ hasText: "Published" }).first()).toContainText("None");
    // A unit's roster is not his to write: he reads it, with no Amend.
    await pick(head, "Unit or department", "Unit: Medical ward");
    await table(head, "Weeks and their rosters").getByRole("row").filter({ hasText: "Published" }).first().getByRole("link", { name: /^Open the roster/ }).click();
    await expect(head.getByRole("heading", { name: "Roster: Medical ward" })).toBeVisible();
    await expect(head.getByRole("button", { name: "Amend" })).toHaveCount(0);
  });

  test("step 5: the target of the Medical ward (norm in force: no ratio, at least 2, 2 and 1)", async ({ people }) => {
    const sup = await people.as("kusum.dimri");
    await go(sup, "Staffing norms");
    await pick(sup, "Unit or department", "Unit: Medical ward");
    const inForce = sup.getByLabel("Norms in force");
    await expect(inForce.getByText(/^Active beds: \d+/)).toBeVisible();
    const rows = table(sup, "Norms").getByRole("row");
    await expect(rows.filter({ hasText: "No ratio" })).toHaveCount(3);
    // Setting a norm adds a row (tried on the Orthopaedic ward, so the Medical ward's target stays as the script reads).
    await pick(sup, "Unit or department", "Unit: Orthopaedic ward");
    await sup.getByRole("button", { name: /^Set a norm/ }).click();
    const dialog = sup.getByRole("dialog", { name: "Set a norm for Orthopaedic ward" });
    await dialog.getByLabel("Shift").selectOption({ index: 0 });
    await dialog.getByLabel("Least staff").fill("3");
    await dialog.getByRole("button", { name: "Save the norm" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("steps 6-7: attendance (absent, present, late, by hand) for the Medical ward; the nursing screen shows the same shift", async ({ people }) => {
    const sup = await people.as("kusum.dimri");
    await go(sup, "Attendance");
    const attendance = table(sup, "Attendance");
    await expect(attendance).toBeVisible();
    await sup.getByLabel("Show").getByText("Absent", { exact: true }).click();
    await expect(attendance.getByRole("row").filter({ hasText: "Absent" }).first()).toBeVisible();
    await sup.getByLabel("Show").getByText("All", { exact: true }).click();
    await expect(attendance.getByRole("row").filter({ hasText: "(by hand)" }).first()).toBeVisible();

    const nurse = await people.as("pushpa.bisht");
    await go(nurse, "My ward");
    await expect(nurse.getByText("Staff this shift")).toBeVisible();
    await expect(nurse.getByText(/\d+ rostered, \d+ required, \d+ absent/)).toBeVisible();
  });

  test("step 8: HR imports the punch file (12 added, 2 refused), then again (0 added, 12 already there)", async ({ people }) => {
    const hr = await people.as("meenakshi.dobhal");
    await go(hr, "Import punches");
    const file = fileURLToPath(new URL("../../../docs/handover/demo-punches.csv", import.meta.url));
    const importIt = async () => {
      await hr.locator('input[type="file"]').setInputFiles(file);
      await hr.getByRole("button", { name: "Import punches" }).click();
    };
    await importIt();
    await expect(hr.getByText("demo-punches.csv: 12 added, 0 already there, 2 refused.")).toBeVisible();
    const refused = table(hr, "Refused rows");
    await expect(refused.getByRole("row").filter({ hasText: "No staff member has this employee number" })).toBeVisible();
    await expect(refused.getByRole("row").filter({ hasText: "The date and time is not YYYY-MM-DD HH:MM" })).toBeVisible();
    // Importing it again (the same text, sent as a new attempt: the screen starts one when the text is touched).
    const pasted = hr.getByLabel("Or paste the punches");
    await pasted.fill((await pasted.inputValue()) + "\n");
    await hr.getByRole("button", { name: "Import punches" }).click();
    await expect(hr.getByText("demo-punches.csv: 0 added, 12 already there, 2 refused.")).toBeVisible();
    await expect(table(hr, "Earlier imports").getByRole("row")).toHaveCount(4); // the header, the seed's ward file and the two imports
  });

  test("steps 9-10: leave is asked by the nurse and decided by the nursing superintendent in Approvals (LV-A with a cover for its first shift, LV-B with none)", async ({ people }) => {
    const nurse = await people.as("pushpa.bisht");
    await nurse.getByRole("banner").getByRole("button", { name: "Pushpa Bisht" }).click();
    await nurse.getByRole("menuitem", { name: "My shifts and leave" }).click();
    await expect(nurse.getByRole("heading", { name: "My shifts and leave" })).toBeVisible();
    await expect(table(nurse, "My shifts, next 4 weeks")).toBeVisible();
    await expect(table(nurse, "My leave").getByRole("row").filter({ hasText: "Waiting for approval" })).toBeVisible();

    const sup = await people.as("kusum.dimri");
    await go(sup, "Leave");
    const list = sup.getByRole("table").first();
    await expect(list.getByRole("row").filter({ hasText: "Pushpa Bisht" })).toContainText("Waiting for approval");
    await expect(list.getByRole("row").filter({ hasText: "Sarojini Rana" })).toBeVisible();

    // LV-B first: the review says the shift has no cover; then LV-A, which has one.
    await go(sup, "Inbox");
    await sup.getByRole("row").filter({ hasText: "Leave: Sarojini Rana" }).getByRole("link", { name: "Leave" }).click();
    await expect(sup.getByText(/^1 shift has no cover/)).toBeVisible();
    await approveOpen(sup, "kusum.dimri");

    await go(sup, "Inbox");
    await sup.getByRole("row").filter({ hasText: "Leave: Pushpa Bisht" }).getByRole("link", { name: "Leave" }).click();
    // The seed's LV-A names a cover for the first shift only (the demo script said every shift: corrected there).
    await expect(table(sup, "Shifts inside the leave").getByRole("row").filter({ hasText: "No cover" })).toHaveCount(1);
    await expect(sup.getByText(/^1 shift has no cover\./)).toBeVisible();
    await approveOpen(sup, "kusum.dimri");

    // Her shifts show On leave on next week's roster.
    await go(sup, "Rosters");
    await pick(sup, "Unit or department", "Unit: Medical ward");
    await table(sup, "Weeks and their rosters").getByRole("row").filter({ hasText: nextMondayWords() }).getByRole("link", { name: /^Open the roster/ }).click();
    await expect(sup.getByRole("table", { name: "Roster grid" }).getByRole("cell", { name: /^[MEN] leave$/ }).first()).toBeVisible();
  });

  test("step 12: the partner agrees SW-A (raising the swap request); the nursing superintendent approves SW-B and SW-A", async ({ people }) => {
    const geeta = await people.as("geeta.juyal");
    await geeta.getByRole("banner").getByRole("button", { name: "Geeta Juyal" }).click();
    await geeta.getByRole("menuitem", { name: "My shifts and leave" }).click();
    const waiting = table(geeta, "Swaps waiting for me");
    await expect(waiting.getByRole("row").filter({ hasText: "Manju Pokhriyal" })).toBeVisible();
    await waiting.getByRole("button", { name: "Agree" }).click();
    await expect(table(geeta, "Swaps I agreed to").getByRole("row").filter({ hasText: "Manju Pokhriyal" })).toBeVisible();

    const sup = await people.as("kusum.dimri");
    for (const [who, agreed] of [["Reena Chamoli", "Pushpa Bisht"], ["Manju Pokhriyal", "Geeta Juyal"]]) {
      await go(sup, "Inbox");
      await sup.getByRole("row").filter({ hasText: who }).filter({ hasText: /swap/i }).getByRole("link", { name: "Shift swap" }).click();
      await expect(sup.getByText(new RegExp(`${who} \\(EMP-\\d+\\) proposed this swap and ${agreed} \\(EMP-\\d+\\) agreed`))).toBeVisible();
      await approveOpen(sup, "kusum.dimri");
    }
  });
});
