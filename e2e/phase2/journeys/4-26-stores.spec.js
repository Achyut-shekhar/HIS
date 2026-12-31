// Scenario 4.26: stores. Reorder levels and the list, rate contracts, purchase orders within and above the limit, the goods
// receipt (and its refusal), indents and issue, a transfer, a count and its adjustment, expired stock, non-formulary
// requests, the formulary review and the purchase approval limits. The cases are the demo seed's (RL-A, PO-A to PO-D, RC-A,
// IND-A to IND-C, CNT-A, CNT-B, EXP-A, NF-A, NF-B, LIMP-A). Order matters: the limit change (LIMP-A) and the write-off
// (EXP-A) are last, as the script says.
import { expect, test } from "../support/journey.js";
import { addItem, approveOpen, go, hospitalDayOffset, openInboxRequest } from "../support/p5.js";

const table = (page, name) => page.getByRole("table", { name });

async function chooseStore(page, name) {
  await page.getByRole("combobox", { name: "Store" }).click();
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}

test.describe.serial("4.26 stores", () => {
  test("step 1: the reorder list (RL-A), the Essential mark, bounces, and the level form with its refusal", async ({ people }) => {
    const keeper = await people.as("narendra.bangari");
    await go(keeper, "Below reorder level");
    await expect(keeper.getByRole("heading", { name: "Below reorder level" })).toBeVisible();
    await chooseStore(keeper, "Main store");
    const below = table(keeper, "Below reorder level");
    await expect(below.getByRole("row").filter({ hasText: "PARA-500" })).toHaveText(/1700$/);
    await expect(below.getByRole("row").filter({ hasText: "AMLO-5" })).toHaveText(/300$/);
    const ors = below.getByRole("row").filter({ hasText: "ORS-SACH" });
    await expect(ors).toContainText("Essential");
    await expect(ors).toHaveText(/600$/);

    await chooseStore(keeper, "OPD Pharmacy");
    await expect(table(keeper, "Below reorder level").getByRole("row").filter({ hasText: "MET-500" })).toContainText("Bounced often (3 in 30 days)");

    await chooseStore(keeper, "Main store");
    await keeper.getByRole("tab", { name: "Reorder levels" }).click();
    await expect(keeper.getByRole("heading", { name: "Set levels for Main store" })).toBeVisible();
    await addItem(keeper.getByLabel("Set a level"), "GAUZE-10X10", "Find the item");
    await keeper.getByLabel("Reorder level (units)").fill("100");
    await keeper.getByLabel("Maximum level (units)").fill("50");
    await keeper.getByRole("button", { name: "Save levels" }).click();
    await expect(keeper.getByText("The maximum level is below the reorder level")).toBeVisible();
    await keeper.getByLabel("Maximum level (units)").fill("500");
    await keeper.getByRole("button", { name: "Save levels" }).click();
    await expect(keeper.getByRole("status").filter({ hasText: /^Levels saved for / })).toBeVisible();
  });

  test("steps 2 and 4: rate contracts (RC-A waiting); a purchase order has no price field and a vendor without a contract is refused", async ({ people }) => {
    const officer = await people.as("kamla.tamta");
    await go(officer, "Rate contracts");
    await expect(table(officer, "Rate contracts").getByRole("row").filter({ hasText: "IBU-400" })).toContainText("Change waiting");
    await expect(officer.getByRole("heading", { name: "Changes waiting for approval" })).toBeVisible();

    await go(officer, "Purchase orders");
    await officer.getByRole("link", { name: "Raise a purchase order" }).first().click();
    await expect(officer.getByRole("heading", { name: "Raise a purchase order" })).toBeVisible();
    await expect(officer.getByLabel(/price|rate/i)).toHaveCount(0);
    await officer.getByRole("combobox", { name: "Vendor" }).click();
    await officer.getByRole("option", { name: "Doon Pharma Distributors" }).click();
    // An item with no current contract for this vendor is refused and named.
    await addItem(officer, "MET-500");
    await officer.getByLabel("Expected delivery date").fill(hospitalDayOffset(7));
    await officer.getByLabel(/^Packs of /).fill("5");
    await officer.getByRole("button", { name: "Raise the order" }).click();
    await expect(officer.getByText("This vendor has no rate contract for an item on the order.").first()).toBeVisible();
  });

  test("step 5: PO-A within the materials manager's limit is approved (the Inbox text names the vendor)", async ({ people }) => {
    const manager = await people.as("ishwar.lohani");
    await go(manager, "Inbox");
    const a = manager.getByRole("row").filter({ hasText: "Purchase order PO/" }).filter({ hasText: "2 lines" }).filter({ hasText: "5,940" });
    await expect(a).toBeVisible();
    await expect(a).toContainText("Doon Pharma Distributors");
    await expect(a).not.toContainText("undefined");
    await a.getByRole("link", { name: "Purchase order" }).click();
    await expect(manager.getByRole("table", { name: "Lines of the order" })).toBeVisible();
    await approveOpen(manager, "ishwar.lohani");

  });

  test("step 6: PO-B is above the materials manager's limit; only the medical superintendent decides", async ({ people }) => {
    const manager = await people.as("ishwar.lohani");
    await go(manager, "Inbox");
    const b = manager.getByRole("row").filter({ hasText: "Purchase order PO/" }).filter({ hasText: "2,10,000" });
    await expect(b).toContainText("Doon Pharma Distributors");
    await b.getByRole("link", { name: "Purchase order" }).click();
    await expect(manager.getByText("Above your limit").first()).toBeVisible();
    await expect(manager.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

    const ms = await people.as("mahesh.dangwal");
    await openInboxRequest(ms, "2,10,000", "Purchase order");
    await approveOpen(ms, "mahesh.dangwal");
  });

  test("step 7: the goods receipt against PO-A; more accepted than still due is refused on screen, then the right receipt is saved", async ({ people }) => {
    const keeper = await people.as("narendra.bangari");
    await go(keeper, "Receive goods");
    // Two orders are approved (PO-A and PO-B): choose the one that holds the paracetamol syrup.
    const picker = keeper.getByRole("combobox", { name: "Purchase order" });
    await picker.click();
    await keeper.getByRole("option", { name: /Doon Pharma Distributors \(Approved\)/ }).first().click();
    if ((await keeper.getByText("CEFTRI-1G").count()) > 0) {
      await picker.click();
      await keeper.getByRole("option", { name: /Doon Pharma Distributors \(Approved\)/ }).last().click();
    }
    await expect(keeper.getByText("PARA-SYR")).toBeVisible();
    await keeper.getByLabel("Invoice number").fill("DPD/2026/0500");
    await keeper.getByLabel("Invoice date").fill(hospitalDayOffset(0));
    const cards = keeper.getByRole("listitem", { name: /^Order line: / });
    await expect(cards).toHaveCount(2);
    const fill = async (card, accepted) => {
      await card.getByRole("button", { name: /^Add a batch of / }).click();
      await card.getByLabel(/^Batch number for /).fill("E2E-" + Math.abs(accepted));
      await card.getByLabel(/^Expiry date for /).fill(hospitalDayOffset(500));
      await card.getByLabel(/^MRP per pack/).fill("60");
      await card.getByLabel(/^Packs accepted for /).fill(String(accepted));
    };
    // The syrup line is for 100 packs, the ibuprofen line for 60: one pack over what is due is refused.
    const syrup = cards.filter({ hasText: "PARA-SYR" });
    const ibuprofen = cards.filter({ hasText: "IBU-400" });
    await expect(syrup).toContainText("Due 100");
    await fill(syrup, 101);
    await fill(ibuprofen, 60);
    await keeper.getByRole("button", { name: "Save goods receipt" }).click();
    await expect(keeper.getByText("More packs were accepted than are still due (100). Enter the extra packs as excess.")).toBeVisible();
    await syrup.getByLabel(/^Packs accepted for /).fill("100");
    await syrup.getByLabel(/^Excess packs for /).fill("1");
    await keeper.getByRole("button", { name: "Save goods receipt" }).click();
    await expect(keeper.getByRole("status").filter({ hasText: "Goods receipt saved" })).toContainText("The order is now");
  });

  test("step 3: the materials manager approves RC-A (the end of the IBU-400 contract), after PO-A was received", async ({ people }) => {
    const manager = await people.as("ishwar.lohani");
    await go(manager, "Inbox");
    await manager.getByRole("main").getByRole("link", { name: "Rate contract", exact: true }).first().click();
    await expect(manager.getByText("IBU-400").first()).toBeVisible();
    await approveOpen(manager, "ishwar.lohani");
  });

  test("step 9: the ward raises an indent, checking the usual use first", async ({ people }) => {
    const nurse = await people.as("pushpa.bisht");
    await go(nurse, "Indents");
    await nurse.getByRole("link", { name: "Raise an indent" }).click();
    await nurse.getByLabel("Unit").selectOption({ label: "Medical ward" });
    await addItem(nurse, "PARA-500");
    await nurse.getByLabel(/^Units of /).fill("5");
    await nurse.getByRole("button", { name: "Check usual use" }).click();
    await expect(nurse.getByText(/^Usual use /).first()).toBeVisible();
    await nurse.getByRole("button", { name: "Raise the indent" }).click();
    await expect(nurse.getByRole("heading", { name: /^Indent IND\// })).toBeVisible();
    await expect(nurse.getByText("State: Submitted")).toBeVisible();

  });

  test("step 10: the store keeper issues IND-A, closing the line with no stock", async ({ people }) => {
    // IND-A: submitted, both lines highlighted (no use in 90 days); ORS-SACH has no usable stock.
    const keeper = await people.as("narendra.bangari");
    await go(keeper, "Issue");
    const waiting = table(keeper, "Indents waiting");
    await expect(waiting.getByRole("row").filter({ hasText: "2 highlighted" })).toBeVisible();
    await waiting.getByRole("row").filter({ hasText: "2 highlighted" }).getByRole("link").click();
    const lines = table(keeper, "Issue lines");
    await expect(lines.getByRole("row").filter({ hasText: "ORS-SACH" })).toBeVisible();
    await keeper.getByLabel(/^Close the line of Oral rehydration/).selectOption({ label: "Out of stock" });
    await keeper.getByLabel(/^Units to issue of Paracetamol/).fill("200");
    await keeper.getByRole("button", { name: "Issue", exact: true }).click();
    await expect(keeper.getByRole("status").filter({ hasText: /^Issued ISS\// })).toContainText("units issued to Medical ward");

  });

  test("step 11: the ward acknowledges what it received; less than issued needs a reason", async ({ people }) => {
    const nurse = await people.as("pushpa.bisht");
    const keeper = await people.as("narendra.bangari");
    await go(nurse, "Indents");
    await expect(nurse.getByRole("heading", { name: "Issues to acknowledge" })).toBeVisible();
    await table(nurse, "Issues waiting for the unit").getByRole("row").filter({ hasText: "Medical ward" }).first().getByRole("link").first().click();
    await nurse.getByLabel(/^Received of /).first().fill("190");
    await expect(nurse.getByLabel("Why was less received?")).toBeVisible();
    await nurse.getByRole("button", { name: "Acknowledge" }).click();
    await expect(nurse.getByText("Say why less was received (at least 3 characters)")).toBeVisible();
    await nurse.getByLabel("Why was less received?").fill("Ten units were damaged on the way up");
    await nurse.getByRole("button", { name: "Acknowledge" }).click();
    await expect(nurse.getByText(/^State: Acknowledged/)).toBeVisible();
    await go(keeper, "Issue");
    await keeper.getByLabel("Shortfalls only").check();
    await expect(table(keeper, "Issues made").getByRole("row").filter({ hasText: "Medical ward" }).first()).toBeVisible();
  });

  test("step 12: IND-B's transfer is received by the pharmacist with a shortfall; the store keeper who issued it is refused", async ({ people }) => {
    const keeper = await people.as("narendra.bangari");
    await go(keeper, "Receive transfers");
    const row = table(keeper, "Transfers").getByRole("row").filter({ hasText: "In transit" }).first();
    await expect(row).toContainText("Pharmacy");
    await row.getByRole("link").first().click();
    // The person who issued it is not offered the receipt (the server refuses it too).
    await expect(keeper.getByText("State: In transit")).toBeVisible();
    await expect(keeper.getByRole("button", { name: "Receive", exact: true })).toHaveCount(0);
    await expect(keeper.getByLabel(/^Received of /)).toHaveCount(0);

    const pharmacist = await people.as("neha.negi");
    await go(pharmacist, "Receive transfers");
    await table(pharmacist, "Transfers").getByRole("row").filter({ hasText: "In transit" }).first().getByRole("link").first().click();
    await pharmacist.getByLabel(/^Received of Paracetamol/).fill("90");
    await expect(pharmacist.getByText("Less arrived than was issued. The difference is written off as a transit loss once it is approved.")).toBeVisible();
    await pharmacist.getByLabel("Why was less received?").fill("Ten units were not in the carton");
    await pharmacist.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(pharmacist.getByText("The units that arrived are in the store now.")).toBeVisible();
    await expect(pharmacist.getByText(/^A transit loss of .* was sent for approval\./)).toBeVisible();
    await expect(pharmacist.getByRole("link", { name: "Open the request" })).toBeVisible();
  });

  test("steps 13-14: the counts list (CNT-A waiting, CNT-B closed); the materials manager approves CNT-A's stock adjustment; the proposer is not offered a decision", async ({ people }) => {
    const counter = await people.as("rakesh.kimothi");
    await go(counter, "Stock counts");
    await expect(counter.getByRole("heading", { name: "Start a count" })).toBeVisible();
    await expect(table(counter, "Counts").getByRole("row").filter({ hasText: "Waiting for approval" })).toBeVisible();
    await go(counter, "Inbox");
    await expect(counter.getByRole("row").filter({ hasText: "Stock adjustment" })).toHaveCount(0); // not his to decide

    const manager = await people.as("ishwar.lohani");
    await openInboxRequest(manager, "OPD Pharmacy", "Stock adjustment");
    await expect(manager.getByRole("table", { name: "Adjustment lines" })).toBeVisible();
    await expect(manager.getByText("Damaged").first()).toBeVisible();
    await approveOpen(manager, "ishwar.lohani");
    await go(manager, "Adjustments");
    await expect(manager.getByRole("row").filter({ hasText: "Stock count" }).first()).toBeVisible();
  });

  test("steps 16-17: the medical superintendent approves NF-B; the pharmacist reads the formulary review", async ({ people }) => {
    const ms = await people.as("mahesh.dangwal");
    await go(ms, "Inbox");
    await expect(ms.getByRole("row").filter({ hasText: /Cefepime/ })).toBeVisible();
    await ms.getByRole("row").filter({ hasText: /Cefepime/ }).getByRole("link", { name: "Non-formulary medicine" }).click();
    await expect(ms.getByText("Cefepime").first()).toBeVisible();
    await approveOpen(ms, "mahesh.dangwal");

    const pharmacist = await people.as("neha.negi");
    await go(pharmacist, "Formulary review");
    await expect(pharmacist.getByText("The last 90 days")).toBeVisible();
    for (const card of ["Asked for, not in the formulary", "Approved non-formulary uses", "Out of stock", "No use in 180 days"]) {
      await expect(pharmacist.getByText(card).first()).toBeVisible();
    }
    await expect(pharmacist.getByText(/Cefepime/).first()).toBeVisible();
  });

  test("step 15: EXP-A's expired batch is written off (sent for approval, a second one refused) and the materials manager approves it", async ({ people }) => {
    const keeper = await people.as("narendra.bangari");
    await go(keeper, "Expired");
    await expect(keeper.getByText("ORS-SACH-2611A")).toBeVisible();
    await keeper.getByRole("combobox", { name: "Store" }).selectOption("MAIN");
    await keeper.getByRole("button", { name: "Write off expired" }).click();
    await expect(keeper.getByText("Sent for approval").first()).toBeVisible();
    // While it waits, the screen says so and offers no second write-off (the server answers 409 approval_pending_for_store).
    await keeper.reload();
    await keeper.getByRole("combobox", { name: "Store" }).selectOption("MAIN");
    await expect(keeper.getByText("A write-off for this store waits for approval.")).toBeVisible();
    await expect(keeper.getByRole("button", { name: "Write off expired" })).toHaveCount(0);
    const manager = await people.as("ishwar.lohani");
    await openInboxRequest(manager, "Main store", "Stock adjustment");
    await approveOpen(manager, "ishwar.lohani");
    await keeper.reload();
    await keeper.getByRole("combobox", { name: "Store" }).selectOption("MAIN");
    await expect(keeper.getByText("ORS-SACH-2611A")).toHaveCount(0);
  });

  test("step 18: LIMP-A, the limit change, is approved by the medical superintendent (last: it changes PO-B)", async ({ people }) => {
    const manager = await people.as("ishwar.lohani");
    await go(manager, "Purchase approval limits");
    const inForce = table(manager, "Limits");
    await expect(inForce.getByRole("row").filter({ hasText: "Materials manager" }).filter({ hasText: "Purchase order" })).toContainText("₹2,00,000");
    await expect(manager.getByRole("heading", { name: "Changes waiting for the medical superintendent" })).toBeVisible();
    const ms = await people.as("mahesh.dangwal");
    await go(ms, "Inbox");
    await ms.getByRole("link", { name: "Purchase approval limit change" }).first().click();
    await approveOpen(ms, "mahesh.dangwal");
    await manager.reload();
    await expect(table(manager, "Limits").getByRole("row").filter({ hasText: "Materials manager" }).filter({ hasText: "Purchase order" })).toContainText("₹3,00,000");
  });
});
