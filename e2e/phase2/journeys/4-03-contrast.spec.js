// Scenario 4.3: a contrast study blocked without creatinine. The radiographer sees the blocked and the cleared card,
// Start is off on the blocked one; the doctor ordering a contrast study sees the creatinine status and the order still goes
// through. Not covered: "Contrast: checked at Start" on To book (the new order waits for payment at the cashier, and the
// seed's contrast studies are already booked) and Record contrast consent on the cleared card (the seed already took it).
import { expect, navigate, test } from "../support/journey.js";

test("scenario 4.3: a contrast study is blocked without a creatinine and cleared with one; the doctor sees the status when ordering", async ({ people }) => {
  const radiographer = await people.as("hemant.pundir");
  await navigate(radiographer, "Today's studies");
  await expect(radiographer.getByRole("heading", { name: "Today's studies" })).toBeVisible();

  // Step 1: the blocked card.
  const blocked = radiographer.getByRole("listitem").filter({ hasText: "CT abdomen with contrast" }).filter({ hasText: "Contrast: No creatinine in the last 30 days" });
  await expect(blocked).toHaveCount(1);
  await expect(blocked).toContainText("Checked in");
  await expect(blocked).toContainText("Contrast: No creatinine in the last 30 days: order kidney function tests first");
  await expect(blocked.getByRole("status")).toHaveText("No creatinine in the last 30 days: order kidney function tests first.");
  await expect(blocked.getByRole("button", { name: "Start" })).toBeDisabled();
  // Nobody can override it: no override control exists on the card.
  await expect(blocked.getByRole("button", { name: /override/i })).toHaveCount(0);

  // Step 2: the cleared card shows the creatinine; its consent is recorded and the study is started.
  const cleared = radiographer.getByRole("listitem").filter({ hasText: "CT abdomen with contrast" }).filter({ hasText: "Contrast: Kidney function checked" });
  await expect(cleared).toHaveCount(1);
  await expect(cleared).toContainText("Contrast: Kidney function checked (creatinine 1 mg/dL)");
  await expect(cleared).toContainText("consent recorded");
  await expect(cleared.getByRole("button", { name: "Finish" })).toBeVisible();

  // Step 3: the doctor orders a contrast study for a patient without a creatinine; the order still goes through.
  const doctor = await people.as("anil.joshi");
  await navigate(doctor, "My queue");
  await doctor.getByRole("link", { name: "Consultation" }).first().click();
  await expect(doctor.getByRole("heading", { name: "Consultation", exact: true }).first()).toBeVisible();
  const orders = doctor.locator('[aria-label="Orders"]');
  await orders.getByLabel("Search tests and procedures").fill("CT abdomen");
  await orders.getByRole("button", { name: "Add CT abdomen with contrast" }).click();
  await expect(orders.getByText("Contrast study: No creatinine in the last 30 days: order kidney function tests first")).toBeVisible();
  await orders.getByLabel("Clinical question for CT abdomen with contrast").fill("Abdominal mass on examination, rule out a tumour");
  await orders.getByRole("button", { name: "Place orders" }).click();
  await expect(orders.getByRole("list", { name: "Orders to place" })).toHaveCount(0);
  await expect(orders.getByText("CT abdomen with contrast").first()).toBeVisible();
});
