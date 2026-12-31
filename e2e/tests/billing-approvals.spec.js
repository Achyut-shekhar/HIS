// Billing and approvals: a billing executive (amit.thapa) proposes, a
// billing head (sunita.pant) decides, each in their own browser context
// as two people at two computers. Each journey works on its own service
// (support/data.js), so none depends on another's outcome.
import { expect, test } from "@playwright/test";
import { SERVICES, USERS } from "../support/data.js";
import { logIn, logInElsewhere, mainNav, navigate, urlPath } from "../support/journey.js";

const NO_ACCESS = "You do not have access to this screen.";
const approvalId = (page) => new URL(page.url()).pathname.split("/").at(-1);

/** From anywhere: Catalogue and prices, search the code, open the service. */
async function openService(page, service) {
  await navigate(page, "Catalogue and prices");
  await expect(page.getByRole("heading", { name: "Catalogue and prices" })).toBeVisible();
  await page.getByLabel("Search services").fill(service.code);
  const services = page.getByRole("table", { name: "Services" });
  await expect(services.getByRole("row")).toHaveCount(2); // the header and the one match
  await services.getByRole("link", { name: service.code, exact: true }).click();
  await expect(page).toHaveURL(urlPath("/billing/services/{id}"));
  await expect(page.getByRole("heading", { name: `${service.code} - ${service.name}` })).toBeVisible();
}

/**
 * On the service's page: Propose a change, CASH, a new amount, Check, then
 * Ctrl+Enter. Returns the approval request's id (from the page it lands on).
 */
async function proposeCashPrice(page, service, amount, newText) {
  await page.getByRole("link", { name: "Propose a change", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Propose a price change" })).toBeVisible();
  const form = page.getByRole("form", { name: "Propose a price change" });
  const line = form.getByRole("group", { name: "Line 1" });
  await expect(line.getByLabel("Service", { exact: true })).toHaveValue(`${service.code} - ${service.name}`);
  await line.getByLabel("Price list").selectOption("CASH");
  await form.getByLabel("Reason", { exact: true }).selectOption({ label: "Revision" });
  await line.getByLabel("New price (rupees)").fill(amount);
  // Check straight from the box, as a mouse user does: the box's hint line is always there, so
  // leaving the box moves nothing under the pointer.
  await form.getByRole("button", { name: "Check", exact: true }).click();
  await expect(form.getByRole("status")).toHaveText("Checked: 1 line, nothing wrong. Submit it for approval.");
  await expect(line.getByTestId("preview-1")).toContainText(new RegExp(`${service.cashText.replace(".", "\\.")}.*${newText.replace(".", "\\.")}`));
  await expect(form.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" })).toBeEnabled();

  // The keyboard path the form offers: Ctrl+Enter from inside it submits a clean check.
  await form.getByLabel("Note (optional)").focus();
  await page.keyboard.press("Control+Enter");
  await expect(page).toHaveURL(urlPath("/approvals/{id}"));
  await expect(page.getByRole("heading", { name: "Tariff change" })).toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw request" })).toBeVisible();
  return approvalId(page);
}

const decisionStatus = (page, text) => page.getByRole("status").filter({ hasText: new RegExp(`^${text}$`) });

test.describe("billing and approvals", () => {
  test("a price change: proposed, waiting in the head's inbox, approved, then decided for the executive and on the service page", async ({ page, browser }) => {
    const service = SERVICES.approve;
    await logIn(page, USERS.billingExec);
    await openService(page, service);
    const id = await proposeCashPrice(page, service, "650", "650.00");

    const head = await logInElsewhere(browser, USERS.billingHead);
    await expect(mainNav(head).getByRole("link", { name: /^Inbox, [1-9]\d* waiting$/ })).toBeVisible();
    await navigate(head, "Inbox");
    await expect(head).toHaveURL(urlPath("/approvals"));
    await expect(head.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
    const row = head.getByRole("row").filter({ has: head.locator(`a[href="/approvals/${id}"]`) });
    await expect(row).toContainText(USERS.billingExec.displayName);
    await row.getByRole("link", { name: "Tariff change" }).click();
    await expect(head).toHaveURL(urlPath(`/approvals/${id}`));
    await head.getByRole("button", { name: "Approve", exact: true }).click();
    await head.getByRole("button", { name: "Confirm approval" }).click();
    await expect(decisionStatus(head, "Approved.")).toBeVisible();

    await navigate(page, "My requests");
    await expect(page.getByRole("heading", { name: "My requests" })).toBeVisible();
    await page.getByText("Decided", { exact: true }).click();
    const mine = page.getByRole("row").filter({ has: page.locator(`a[href="/approvals/${id}"]`) });
    await expect(mine).toContainText("Approved");
    await expect(mine).toContainText(USERS.billingHead.displayName);

    // The new price is in force from its date: Current (today) or Scheduled (tomorrow, the form's default).
    await openService(page, service);
    await expect(page.getByRole("table", { name: /^CASH: (current|scheduled)$/ }).filter({ hasText: "650.00" })).toHaveCount(1);
    await expect(page.getByRole("table", { name: "Waiting for approval" })).toHaveCount(0);
  });

  test("rejecting needs a note, which the executive then sees", async ({ page, browser }) => {
    const service = SERVICES.reject;
    await logIn(page, USERS.billingExec);
    await openService(page, service);
    const id = await proposeCashPrice(page, service, "345.50", "345.50");

    const head = await logInElsewhere(browser, USERS.billingHead);
    await head.goto(`/approvals/${id}`);
    await head.getByRole("button", { name: "Reject", exact: true }).click();
    const decision = head.getByRole("form", { name: "Reject" });
    await decision.getByRole("button", { name: "Confirm rejection" }).click();
    await expect(decision.getByText("Say why, so the requester can correct it")).toBeVisible();
    await expect(decisionStatus(head, "Rejected.")).toHaveCount(0);

    const note = "Not agreed with the department yet";
    await decision.getByLabel(/Why are you rejecting it/).fill(note);
    await decision.getByLabel(/Why are you rejecting it/).press("Control+Enter");
    await expect(decisionStatus(head, "Rejected.")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Rejected", { exact: true })).toBeVisible();
    await expect(page.getByText(`: ${note}`, { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);
  });

  test("a request the executive withdraws can no longer be approved from the head's open page", async ({ page, browser }) => {
    const service = SERVICES.withdraw;
    await logIn(page, USERS.billingExec);
    await openService(page, service);
    const id = await proposeCashPrice(page, service, "1300", "1,300.00");

    // The head opens the request while it is still waiting.
    const head = await logInElsewhere(browser, USERS.billingHead);
    await head.goto(`/approvals/${id}`);
    await expect(head.getByRole("button", { name: "Approve", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Withdraw request" }).click();
    await page.getByRole("button", { name: "Confirm withdrawal" }).click();
    await expect(decisionStatus(page, "Withdrawn.")).toBeVisible();

    // The head's page still shows Approve (it is not read again on its own); the server refuses it.
    await head.getByRole("button", { name: "Approve", exact: true }).click();
    await head.getByRole("button", { name: "Confirm approval" }).click();
    const refused = head.getByRole("alert").filter({ hasText: "Not done" });
    await expect(refused).toContainText("Already withdrawn (by someone else).");
    await expect(decisionStatus(head, "Approved.")).toHaveCount(0);

    // Nothing changed on the service: the old cash price is the only one.
    await openService(page, service);
    await expect(page.getByRole("table", { name: /^CASH: / }).filter({ hasText: "1,300.00" })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "CASH: current" })).toContainText(service.cashText);
  });

  test("who may do what: the executive has no inbox, the head proposes nothing", async ({ page, browser }) => {
    await logIn(page, USERS.billingExec);
    await expect(mainNav(page).getByRole("link", { name: /^Inbox/ })).toHaveCount(0);
    await page.goto("/approvals");
    await expect(page).toHaveURL(urlPath("/approvals/mine"));
    await expect(page.getByRole("heading", { name: "My requests" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Approvals inbox" })).toHaveCount(0);

    const head = await logInElsewhere(browser, USERS.billingHead);
    await expect(mainNav(head).getByRole("link", { name: /^Propose/ })).toHaveCount(0);
    await openService(head, SERVICES.view);
    await expect(head.getByRole("link", { name: /^(Propose|Edit service$|Deactivate$)/ })).toHaveCount(0);
    await navigate(head, "Catalogue and prices");
    await expect(head.getByRole("table", { name: "Services" })).toBeVisible();
    await expect(head.getByRole("link", { name: /^(Propose price changes|New service|New panel)$/ })).toHaveCount(0);
    await expect(head.getByRole("table", { name: "Price lists" }).getByRole("link", { name: /^Deactivate/ })).toHaveCount(0);
    for (const path of ["/billing/changes/new", "/billing/catalogue/changes/new"]) {
      await head.goto(path);
      await expect(head.getByText(NO_ACCESS)).toBeVisible();
      await expect(head.getByRole("form")).toHaveCount(0);
    }
  });

  test("deactivating a service with prices in force is refused, with the way to end its prices first", async ({ page }) => {
    const service = SERVICES.deactivate;
    await logIn(page, USERS.billingExec);
    await openService(page, service);
    const serviceUrl = page.url();
    const serviceId = new URL(serviceUrl).pathname.split("/").at(-1);

    await page.getByRole("link", { name: "Deactivate", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Propose a catalogue change" })).toBeVisible();
    const form = page.getByRole("form", { name: "Propose a catalogue change" });
    const line = form.getByRole("group", { name: "Line 1" });
    await expect(line.getByLabel("What this line does")).toHaveValue("SERVICE_DEACTIVATE");
    await expect(line.getByLabel("Service", { exact: true })).toHaveValue(`${service.code} - ${service.name}`);

    await form.getByRole("button", { name: "Check", exact: true }).click();
    await expect(form.getByRole("status")).toHaveText("Checked: 1 of 1 lines need attention.");
    await expect(form.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" })).toBeDisabled();
    const endFirst = line.getByRole("alert").getByRole("link", { name: "End its prices first" });
    await expect(endFirst).toBeVisible();

    await endFirst.click();
    await expect(page).toHaveURL(new RegExp(`/billing/changes/new\\?serviceId=${serviceId}&action=END$`));
    await expect(page.getByRole("heading", { name: "Propose a price change" })).toBeVisible();
    const endLine = page.getByRole("form", { name: "Propose a price change" }).getByRole("group", { name: "Line 1" });
    await expect(endLine.getByLabel("Action")).toHaveValue("END");
    await expect(endLine.getByLabel("Price list")).toHaveValue("CASH");
    await expect(endLine.getByLabel("Service", { exact: true })).toHaveValue(`${service.code} - ${service.name}`);

    // Nothing was proposed: the service is still active with its price.
    await page.goto(serviceUrl);
    await expect(page.getByRole("heading", { name: `${service.code} - ${service.name}` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Deactivate", exact: true })).toBeVisible();
    await expect(page.getByRole("table", { name: "CASH: current" })).toContainText(service.cashText);
  });
});

