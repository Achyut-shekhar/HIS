// Scenario 4.6: a lab test set up so doctors can order it. Ferritin (setup waiting for the pathologist) is greyed for the
// doctor until the pathologist approves; then Vitamin D, missing altogether, goes the whole chain: the billing head
// approves the catalogue request, the technician sets the test up, the pathologist approves, the doctor can order it
// (its charge shows Price pending). Not covered: the price proposal and approval that end Price pending (billing's own
// journeys) and "the proposer can never approve" (the technician has no approve button at all; the database refusal is
// proved by the unit tests).
import { expect, navigate, test } from "../support/journey.js";
import { approveOpenRequest, openInboxRequest } from "../support/p1.js";

async function searchTests(doctor, text) {
  const orders = doctor.locator('[aria-label="Orders"]');
  await orders.getByLabel("Search tests and procedures").fill(text);
  return orders;
}

test("scenario 4.6: Ferritin and Vitamin D become orderable after the setup is approved", async ({ people }) => {
  // Step 1: the doctor's search shows Ferritin greyed.
  const doctor = await people.as("anil.joshi");
  await navigate(doctor, "My queue");
  await doctor.getByRole("link", { name: "Consultation" }).first().click();
  let orders = await searchTests(doctor, "ferritin");
  await expect(orders.getByRole("listitem").filter({ hasText: "Ferritin" })).toContainText("Not set up in the laboratory yet");
  await expect(orders.getByRole("button", { name: "Add Ferritin" })).toBeDisabled();
  await expect(orders.getByRole("button", { name: "Add Ferritin" })).toHaveText("Not set up");

  // Step 2: the technician sees it waiting for approval.
  const technician = await people.as("kiran.mamgain");
  await navigate(technician, "Test setup");
  await technician.getByLabel("Test", { exact: true }).fill("ferritin");
  await technician.getByRole("button", { name: "Search" }).click();
  const ferritinRow = technician.getByRole("row").filter({ hasText: "LAB-FERRITIN" });
  await expect(ferritinRow).toContainText("Waiting for approval");

  // Step 3: the pathologist reads the setup and approves.
  const pathologist = await people.as("shalini.raturi");
  await openInboxRequest(pathologist, "LAB-FERRITIN");
  await expect(pathologist.getByRole("table", { name: "Ranges by parameter" })).toBeVisible();
  await expect(pathologist.getByText("Plain / serum (red)").first()).toBeVisible();
  await approveOpenRequest(pathologist);

  // Step 4: the doctor can add Ferritin and place the order; with no price on the list it shows Price pending.
  orders = await searchTests(doctor, "ferriti");
  await expect(orders.getByRole("button", { name: "Add Ferritin" })).toBeEnabled();
  await orders.getByRole("button", { name: "Add Ferritin" }).click();
  await orders.getByRole("button", { name: "Place orders" }).click();
  await expect(orders.getByRole("list", { name: "Orders to place" })).toHaveCount(0);
  await expect(orders.getByText("Ferritin").first()).toBeVisible();

  // The whole chain: Vitamin D is a catalogue request waiting for the billing head.
  const head = await people.as("sunita.pant");
  await openInboxRequest(head, "Catalogue change");
  await expect(head.getByText("Vitamin D").first()).toBeVisible();
  await approveOpenRequest(head);

  await navigate(technician, "Test setup");
  await technician.getByLabel("Test", { exact: true }).fill("vitamin");
  await technician.getByRole("button", { name: "Search" }).click();
  const vitaminRow = technician.getByRole("row").filter({ hasText: "Vitamin D (25-hydroxy)" });
  await expect(vitaminRow).toContainText("Not set up");
  await vitaminRow.getByRole("link", { name: "Set up Vitamin D (25-hydroxy)" }).click();
  await expect(technician.getByRole("heading", { name: "Set up Vitamin D (25-hydroxy)" })).toBeVisible();
  await technician.getByLabel("Container").selectOption({ label: "Plain / serum (red)" });
  await technician.getByLabel("A pathologist must release the result").check();
  await technician.getByLabel("Code of parameter 1").fill("VITD");
  await technician.getByLabel("Name of parameter 1").fill("Vitamin D (25-hydroxy)");
  await technician.getByLabel("Unit of parameter 1").fill("ng/mL");
  await technician.getByLabel("Result kind of parameter 1").selectOption({ label: "Number" });
  await technician.getByLabel("Decimal places of parameter 1").fill("1");
  await technician.getByRole("button", { name: "Add a range" }).click();
  await technician.getByLabel("Low of range 1").fill("30");
  await technician.getByLabel("High of range 1").fill("100");
  await technician.getByRole("button", { name: "Add limits" }).click();
  await technician.getByLabel("Critical low of limits 1").fill("10");
  await technician.getByLabel("Critical high of limits 1").fill("150");
  await technician.getByRole("button", { name: "Check", exact: true }).click();
  await expect(technician.getByText("Checked: nothing is wrong with this change.")).toBeVisible();
  await technician.getByRole("button", { name: "Send setup for approval" }).click();
  await expect(technician.getByRole("status").filter({ hasText: "Sent for approval" })).toBeVisible();

  // Until it is approved the doctor cannot order it; a different person (the pathologist) approves it.
  orders = await searchTests(doctor, "vitamin d");
  await expect(orders.getByRole("button", { name: "Add Vitamin D (25-hydroxy)" })).toBeDisabled();
  await openInboxRequest(pathologist, "VITD");
  await expect(pathologist.getByText("Vitamin D (25-hydroxy)").first()).toBeVisible();
  await approveOpenRequest(pathologist);

  orders = await searchTests(doctor, "vitamin d (25");
  await expect(orders.getByRole("button", { name: "Add Vitamin D (25-hydroxy)" })).toBeEnabled();
  await orders.getByRole("button", { name: "Add Vitamin D (25-hydroxy)" }).click();
  await orders.getByRole("button", { name: "Place orders" }).click();
  const placed = orders.getByRole("listitem").filter({ hasText: "Vitamin D (25-hydroxy)" });
  await expect(placed).toContainText(/price pending/i);
});
