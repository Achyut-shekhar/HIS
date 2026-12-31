// Scenario 4.5: a medicine proposed and approved. The seeded proposal (Montelukast) is approved by the medical
// superintendent and appears in the pharmacist's Formulary; the pharmacist proposes a new medicine live and withdraws it;
// the dose rules tab shows version 2.
import { expect, test } from "../support/journey.js";
import { approveOpenRequest, goExact, openInboxRequest } from "../support/p1.js";

test("scenario 4.5: Montelukast is approved and appears in the formulary; a new medicine is proposed and withdrawn", async ({ people }) => {
  const superintendent = await people.as("mahesh.dangwal");
  const pharmacist = await people.as("neha.negi");

  // Before: the pharmacist's Formulary does not list the proposed medicine yet.
  await goExact(pharmacist, "Formulary");
  await expect(pharmacist.getByRole("heading", { name: "Formulary", exact: true })).toBeVisible();
  const medicines = pharmacist.getByRole("table", { name: "Medicines" });
  await expect(medicines).toBeVisible();
  await expect(medicines.getByText("Montelukast")).toHaveCount(0);

  // Step 1: the request in the Inbox, its badge, fields and the generic's allergy terms; then the approval.
  await openInboxRequest(superintendent, "Montelukast 10 mg tablet");
  await expect(superintendent.getByText("New medicine", { exact: true }).first()).toBeVisible();
  await expect(superintendent.getByText("MONT-10").first()).toBeVisible();
  await expect(superintendent.getByText(/Allergy terms/i).first()).toBeVisible();
  await approveOpenRequest(superintendent);

  // Step 2: Montelukast is now in the formulary.
  await pharmacist.reload();
  await expect(pharmacist.getByRole("table", { name: "Medicines" }).getByText("Montelukast", { exact: false }).first()).toBeVisible();

  // Step 3: propose a new medicine (new generic), check it, send it, and withdraw it from My requests.
  await pharmacist.getByRole("button", { name: "Propose a new medicine" }).click();
  const dialog = pharmacist.getByRole("dialog", { name: "Propose a new medicine" });
  await dialog.getByText("New generic", { exact: true }).click();
  await dialog.getByLabel("New generic name").fill("Levocetirizine");
  await dialog.getByLabel("Allergy terms").fill("levocetirizine, cetirizine");
  await dialog.getByLabel("Item code").fill("LEVO-5");
  await dialog.getByLabel("Form", { exact: true }).selectOption({ index: 1 });
  await dialog.getByLabel("Strength").fill("5 mg");
  await dialog.getByLabel("Dose unit").selectOption({ index: 1 });
  await dialog.getByLabel("Default route").selectOption({ index: 1 });
  await dialog.getByLabel("Schedule").selectOption({ index: 1 });
  await dialog.getByLabel("In formulary").setChecked(true);
  await dialog.getByRole("button", { name: "Check" }).click();
  await expect(dialog.getByText("Checked: nothing is wrong with this change.")).toBeVisible();
  await dialog.getByRole("button", { name: "Send for approval" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Sent for approval" })).toBeVisible();
  await dialog.getByRole("link", { name: "My requests" }).click();
  await expect(pharmacist.getByRole("heading", { name: "My requests" }).first()).toBeVisible();
  await pharmacist.getByRole("row").filter({ hasText: "Levocetirizine" }).getByRole("link").click();
  await pharmacist.getByRole("button", { name: "Withdraw request" }).click();
  await pharmacist.getByRole("button", { name: "Confirm withdrawal" }).click();
  await expect(pharmacist.getByRole("status").filter({ hasText: /^Withdrawn\.$/ })).toBeVisible();

  // Step 4: the Dose rules tab shows "Dose rules, version 2".
  await goExact(pharmacist, "Formulary");
  await pharmacist.getByRole("tab", { name: "Dose rules" }).click();
  await expect(pharmacist.getByRole("heading", { name: "Dose rules, version 2" })).toBeVisible();
  await expect(pharmacist.getByRole("button", { name: "Propose dose rule changes" }).or(pharmacist.getByRole("link", { name: "Propose dose rule changes" }))).toBeVisible();
});
