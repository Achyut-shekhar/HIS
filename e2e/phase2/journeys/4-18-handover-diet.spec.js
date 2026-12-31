// Scenario 4.18: nursing handover and diet (workflows: Inpatient care 5-6), on the Medical ward's seeded admissions N6 (Dr Priya Semwal,
// the diet "Soft, diabetic, low salt, vegetarian") and N7 (Dr Anil Joshi, two diet orders), N9 on the Orthopaedic ward ("Diet to confirm").
// The live hand over and accept are gated by the clock (hand over from 60 minutes before the shift ends, accept from 30): the journey
// computes what the screen must show at this minute from the shared rules, and does the rest on the seeded handovers HO1 and HO2.
import { canAcceptAt, canSubmitAt } from "@his/shared/handover-rules";
import { shiftKeyOf } from "@his/shared/shifts";
import { expect, navigate, test } from "../support/journey.js";
import { openChartByIp, pickSelect, seededIp } from "../support/p2.js";

const N6 = seededIp(6);
const N7 = seededIp(7);

test("4.18 handover and diet: the card, the notes, the gates, the flags, the superintendent, the diet, the kitchen", async ({ people }) => {
  const now = new Date();
  const key = shiftKeyOf(now);

  // 1. The ward nurse (pushpa.bisht): My ward shows the handover card with HO2's red banner and the Diet column.
  const nurse = await people.as("pushpa.bisht");
  await navigate(nurse, "My ward");
  await pickSelect(nurse.getByRole("main"), "Ward", "Medical ward");
  await expect(nurse.getByText("Handover not accepted by the next shift", { exact: true })).toBeVisible();
  const beds = nurse.getByRole("table", { name: "Beds of the ward" });
  await expect(beds.getByRole("row").filter({ hasText: N6 })).toContainText("Soft, diabetic, low salt, vegetarian");
  await expect(beds.getByRole("row").filter({ hasText: N7 })).toContainText("Normal, high protein, non-vegetarian");
  await expect(beds.getByText("No diet order").first()).toBeVisible();
  await nurse.getByRole("link", { name: "Write handover" }).click();

  // 2. Writing a note: the first card; the counter moves; a blank Situation is refused by the form.
  await expect(nurse.getByRole("heading", { name: "Handover of Medical ward" })).toBeVisible();
  await expect(nurse.getByText(/^Notes written: \d+ of \d+\. Patients left: \d+\.$/)).toBeVisible();
  const thisShift = nurse.getByLabel("This shift");
  const card = thisShift.getByLabel(/^Note for /).last();
  const name = (await card.getAttribute("aria-label")).replace(/^Note for /, "");
  await card.getByLabel("Situation").fill("Stable, sleeping, drip running");
  await card.getByLabel("Recommendation").fill("Check the drip at midnight");
  await thisShift.getByRole("button", { name: `Save note for ${name}` }).click();
  await expect(thisShift.getByLabel(`Note for ${name}`).getByText("Note written")).toBeVisible();
  await expect(nurse.getByText(/^Notes written: [1-9]\d* of \d+\. Patients left: \d+\.$/)).toBeVisible();

  // 3. The gate: before the last hour the button is disabled and says when; in the last hour the missing notes refuse it.
  const handOver = nurse.getByRole("button", { name: "Hand over", exact: true });
  if (canSubmitAt(key, now)) {
    await handOver.click();
    await expect(nurse.getByText(/^These beds have no note yet: /)).toBeVisible();
  } else {
    await expect(handOver).toBeDisabled();
    await expect(nurse.getByText(/^You can hand over from \d\d:\d\d\.$/)).toBeVisible();
  }

  // 4. Accepting: geeta.juyal's card has no Accept for the shift in progress unless the window is open; HO2 (waiting) is for an earlier shift.
  const next = await people.as("geeta.juyal");
  await navigate(next, "My ward");
  await expect(next.getByText("Handover not accepted by the next shift", { exact: true })).toBeVisible();
  if (!canAcceptAt(key, now)) await expect(next.getByRole("button", { name: "Accept handover" })).toHaveCount(0);

  // 5. The superintendent (kusum.dimri): the table, Flagged only, View HO1, close HO2 with a reason.
  const head = await people.as("kusum.dimri");
  await navigate(head, "Handovers");
  const table = head.getByRole("table", { name: "Handovers of the last 3 days" });
  const ho1 = table.getByRole("row").filter({ hasText: /Accepted/ }).filter({ hasText: "Medical ward" }).first();
  const ho2 = table.getByRole("row").filter({ hasText: "Handed over, waiting for acceptance" }).filter({ hasText: "Medical ward" });
  await expect(ho1).toContainText("Geeta Juyal");
  await expect(ho2).toContainText("Handover not accepted by the next shift");
  await head.getByLabel("Flagged only").check({ force: true });
  await expect(table.getByRole("row").filter({ hasText: /Accepted/ })).toHaveCount(0);
  await expect(ho2).toBeVisible();
  await head.getByLabel("Flagged only").uncheck({ force: true });
  await ho1.getByRole("button", { name: /^View the handover of / }).click();
  const viewer = head.getByRole("dialog");
  await expect(viewer.getByText(/^Written by /).first()).toBeVisible();
  await expect(viewer.getByText(/Addendum: /).first()).toBeVisible();
  await head.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await ho2.getByRole("button", { name: /^Close the handover of / }).click();
  const dialog = head.getByRole("dialog", { name: /^Close the handover of / });
  await dialog.getByRole("button", { name: "Close with a reason" }).click();
  await expect(dialog.getByText("Say why the handover is closed")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Same nurse continued on a double shift");
  await dialog.getByRole("button", { name: "Close with a reason" }).click();
  await expect(dialog).toBeHidden();
  await expect(table.getByRole("row").filter({ hasText: "Same nurse continued on a double shift" })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: "Handover not accepted by the next shift" })).toHaveCount(0);

  // 6. The flag clears on My ward (the card is read again).
  await next.reload();
  await expect(next.getByText("Handover not accepted by the next shift", { exact: true })).toHaveCount(0);

  // 7. The doctor reads the notes (priya.semwal): the chart's Handover tab and the Diet field in the banner.
  const doctor = await people.as("priya.semwal");
  await navigate(doctor, "Inpatients");
  await openChartByIp(doctor, N6);
  await expect(doctor.getByText("Soft, diabetic, low salt, vegetarian").first()).toBeVisible();
  await doctor.getByRole("tab", { name: "Handover" }).click();
  await expect(doctor.getByText(/Medical ward: /).first()).toBeVisible();

  // 8. The kitchen (jagdish.bijalwan): initials only, the marks, the totals, Mark changes seen.
  const kitchen = await people.as("jagdish.bijalwan");
  await expect(kitchen.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Kitchen list" })).toBeVisible();
  await navigate(kitchen, "Kitchen list");
  await expect(kitchen.getByText(/Changes after \d\d:\d\d are marked Late change\./)).toBeVisible();
  const trays = kitchen.getByRole("table", { name: "Trays of Medical ward" });
  const n6Tray = trays.getByRole("row").filter({ hasText: "Soft, diabetic, low salt, vegetarian" });
  await expect(n6Tray).toContainText("Small frequent portions");
  await expect(n6Tray.getByText("New", { exact: true })).toBeVisible();
  await expect(kitchen.getByText("Shabnam")).toHaveCount(0);
  await expect(kitchen.getByText(/No diet order: ask the ward/).first()).toBeVisible();
  await expect(kitchen.getByLabel("Totals of Medical ward").getByText(/: \d+$/).first()).toBeVisible();
  await expect(kitchen.getByText("₹")).toHaveCount(0);
  await kitchen.getByRole("button", { name: "Mark changes seen" }).click();
  await expect(kitchen.getByText(/Changes last marked seen at .* by Jagdish Bijalwan\./)).toBeVisible();
  await expect(kitchen.getByText("New", { exact: true })).toHaveCount(0);
  await expect(n6Tray).toBeVisible();

  // 9. The diet (pushpa.bisht): N6's Diet tab; change the instructions; the old order is Replaced, the new one Current.
  await navigate(nurse, "My ward");
  await nurse.getByRole("table", { name: "Beds of the ward" }).getByRole("row").filter({ hasText: N6 }).getByRole("link", { name: /^Open the chart of / }).click();
  await nurse.getByRole("tab", { name: "Diet" }).click();
  const current = nurse.getByLabel("Current diet");
  await expect(current).toContainText("Soft, diabetic, low salt, vegetarian");
  await expect(current).toContainText("Instructions: Small frequent portions");
  await expect(current).toContainText("Ordered by Pushpa Bisht");
  await current.getByRole("button", { name: "Change diet" }).click();
  const change = nurse.getByRole("dialog", { name: "Change diet" });
  await change.getByLabel("Instructions").fill("Small frequent portions, no sweets");
  await change.getByRole("button", { name: "Save diet" }).click();
  await expect(change).toBeHidden();
  await expect(current).toContainText("Instructions: Small frequent portions, no sweets");
  const history = nurse.getByRole("table", { name: "Diets ordered" });
  await expect(history.getByRole("row").filter({ hasText: "Replaced" }).first()).toBeVisible();
  await expect(history.getByRole("row").filter({ hasText: "Current" })).toHaveCount(1);
  // Nil by mouth needs a reason.
  await current.getByRole("button", { name: "Change diet" }).click();
  await change.getByLabel("Diet").selectOption({ label: "Nil by mouth" });
  await expect(change.getByLabel("Reason for nil by mouth")).toBeVisible();
  await expect(change.getByLabel("Modifiers")).toHaveCount(0);
  await change.getByRole("button", { name: "Save diet" }).click();
  await expect(change.getByLabel("Reason for nil by mouth")).toHaveAttribute("aria-invalid", "true");
  await change.getByRole("button", { name: "Cancel" }).click();

  // The kitchen sees the change at its next read, marked New.
  await kitchen.reload();
  await expect(kitchen.getByRole("table", { name: "Trays of Medical ward" }).getByRole("row").filter({ hasText: "Small frequent portions, no sweets" }).getByText("New", { exact: true })).toBeVisible();

  // 10. The dietician (meena.thapliyal): Diet orders, the flags, a patient's page with two rows for N7, no chart.
  const diet = await people.as("meena.thapliyal");
  await navigate(diet, "Diet orders");
  const orders = diet.getByRole("table", { name: "Diet orders" });
  await expect(orders.getByRole("row").filter({ hasText: "Diet to confirm" }).first()).toBeVisible();
  await expect(orders.getByRole("row").filter({ hasText: "No diet order" }).first()).toBeVisible();
  await diet.getByLabel("Flag").selectOption({ label: "Diet to confirm" });
  await expect(orders.getByRole("row").filter({ hasText: "No diet order" })).toHaveCount(0);
  await diet.getByLabel("Flag").selectOption({ label: "All patients" });
  await orders.getByRole("row").filter({ hasText: "Normal, high protein, non-vegetarian" }).first().getByRole("link", { name: /^Open the diet of / }).click();
  await expect(diet.getByRole("heading", { name: /^Diet of / })).toBeVisible();
  await expect(diet.getByLabel("Current diet")).toContainText("Normal, high protein, non-vegetarian");
  await expect(diet.getByRole("table", { name: "Diets ordered" }).getByRole("row")).toHaveCount(3); // header and two orders
  await expect(diet.getByRole("link", { name: /^Open the chart of / })).toHaveCount(0);

});
