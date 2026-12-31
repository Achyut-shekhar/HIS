// Billing after the visit (docs/workflows.md, Billing steps 2, 5, 7 and 8, and
// Front office and OPD step 11), each person at their own computer, through the
// real screens. Each journey has its own patient, so none depends on another's
// outcome (they run in this order, in one worker, and each leaves nothing
// pending for the next):
// 1. A discount: the billing executive proposes it on an unpaid test, the cashier
//    cannot collect that line while it waits, the billing head approves it (the
//    server may ask for the password again), the cashier collects the lower amount;
//    the Discounts report totals it by reason.
// 2. A refund: a paid test is refunded, proposed by the executive, approved by the
//    head, paid out by the cashier from their own session with a voucher number
//    (the session's expected cash goes down), and the bill shows it.
// 3. A charge exception: a visit whose consultation had no price waits for one;
//    the price is proposed and approved, and only then can billing price it ("Price now").
// 4. Day end: front office closes a visit from the hospital's yesterday as not seen;
//    the billing head closes the hospital's yesterday in Day close (card and UPI totals
//    from the terminals, a reason for the difference), downloads the accounts file (no
//    patient names), and the database then refuses a cashier session dated that day.
//    Yesterday's work is test setup (support/seed-yesterday.js).
import { addDays, hospitalDate } from "@his/shared/dates";
import pg from "pg";
import { expect, test } from "@playwright/test";
import { databaseUrls } from "../support/database.js";
import { FLOW_PATIENTS, OPD, SERVICES, USERS, YESTERDAY } from "../support/data.js";
import { makeReauthStale } from "../support/stale-reauth.js";
import { logInElsewhere, navigate, password, sendFromPage, urlPath, watchAddresses } from "../support/journey.js";
import {
  DOCTOR,
  approveRequest,
  callInAndOpenConsultation,
  collectFee,
  escapeRegExp,
  openPatient,
  openSession,
  placeOrder,
  reviewAllergiesAsNone,
  rs,
  startVisit,
  toCashier,
} from "../support/opd-flow.js";

/** The whole paise an amount on screen shows ("Rs 1,500.00" -> 150000). */
const paiseOf = (text) => (/[-\u2212]/.test(text) ? -1 : 1) * Number(text.replace(/\D/g, "")); // keeps the sign: a drawer can be short (decision 0013, point 6)

/**
 * Front office starts a cash visit, the cashier takes the fee, and the doctor
 * orders `service` (with the allergy list reviewed). Returns { cashier } (the
 * cashier's page, session open); the other people's contexts are closed.
 */
async function visitWithOrder(browser, p, service, typed) {
  const clerk = await logInElsewhere(browser, USERS.clerk);
  await openPatient(clerk, p);
  const visit = await startVisit(clerk);
  expect(visit.fee).toEqual({ status: "DUE" });
  await clerk.context().close();

  const cashier = await logInElsewhere(browser, USERS.cashier);
  watchAddresses(cashier, typed);
  await openSession(cashier);
  const fee = await collectFee(cashier, p, OPD.services.newVisit.cashText);

  const doctor = await logInElsewhere(browser, USERS.doctor);
  await callInAndOpenConsultation(doctor, p, fee.tokenNo);
  await reviewAllergiesAsNone(doctor);
  await placeOrder(doctor, service);
  await doctor.context().close();
  return { cashier, fee };
}

/** The Expected cash reading of the cashier's session card, in paise. */
async function expectedCash(cashier) {
  await toCashier(cashier);
  const card = cashier.getByLabel("Taken in this session");
  return paiseOf(await card.locator("div").filter({ hasText: "Expected cash in the drawer" }).last().innerText());
}

/** Billing head: Inbox, the one waiting request of this kind (Discount or Refund), opened. */
async function openWaitingRequest(head, title) {
  await navigate(head, "Inbox");
  await expect(head).toHaveURL(urlPath("/approvals"));
  await head.getByRole("table").getByRole("link", { name: title, exact: true }).first().click();
  await expect(head).toHaveURL(urlPath("/approvals/{id}"));
}

test.describe.serial("billing adjustments", () => {
  test("a discount on an unpaid test: proposed, waiting, approved, and the cashier collects the lower amount", async ({ browser }) => {
    test.setTimeout(300_000);
    const p = FLOW_PATIENTS.discount;
    const service = SERVICES.lipid;
    const typed = [p.mobile, p.fullName, ...p.fullName.split(" ")];
    const { cashier } = await visitWithOrder(browser, p, service, typed);

    // The billing executive finds the unpaid order and opens the visit's OPD bill.
    const exec = await logInElsewhere(browser, USERS.billingExec);
    const execAddresses = watchAddresses(exec, typed);
    await navigate(exec, "Unpaid orders");
    await expect(exec).toHaveURL(urlPath("/billing/orders-due"));
    const unpaid = exec.getByRole("table", { name: "Unpaid orders" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(unpaid).toContainText(`${service.name} (${rs(service.cashText)})`);
    await expect(unpaid.getByRole("button", { name: /^Collect/ })).toHaveCount(0); // billing reads this list; the cashier collects
    await unpaid.getByRole("link", { name: `OPD bill of ${p.fullName}` }).click();
    await expect(exec).toHaveURL(urlPath("/opd/visits/{id}/bill"));
    await exec.getByRole("button", { name: `Propose discount on ${service.name}` }).click();
    const dialog = exec.getByRole("dialog", { name: "Propose discount" });
    await dialog.getByLabel("Discount (rupees)").fill("100");
    await expect(dialog.getByRole("status")).toContainText(`Discount ${rs("100.00")}, so the patient pays ${rs("700.00")}.`);
    await dialog.getByLabel(/^Reason/).selectOption({ label: "Senior citizen" });
    await dialog.getByRole("button", { name: "Send for approval" }).click();
    await expect(exec.getByRole("status").filter({ hasText: "The discount was sent to the billing head for approval." })).toBeVisible();
    const line = exec.getByRole("table", { name: "Charges" }).getByRole("row").filter({ hasText: service.name });
    await expect(line).toContainText("Discount awaiting approval");
    await expect(exec.getByRole("button", { name: `Propose discount on ${service.name}` })).toHaveCount(0); // one at a time
    execAddresses.check("after proposing");

    // The cashier cannot collect that line while the discount waits.
    await toCashier(cashier);
    await cashier.getByLabel("Filter orders by name or UHID").fill(p.fullName);
    const due = cashier.getByRole("table", { name: "Orders due" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(due).toContainText("Discount awaiting approval");
    await due.getByRole("button", { name: `Collect orders from ${p.fullName}` }).click();
    const waiting = cashier.getByRole("dialog", { name: "Collect for tests and procedures" });
    await expect(waiting.getByRole("checkbox", { name: new RegExp(service.name) })).toBeDisabled();
    await expect(waiting.getByRole("button", { name: /^Collect / })).toBeDisabled();
    await waiting.getByRole("button", { name: "Cancel" }).click();

    // The billing head approves it (re-authentication, if the server asks).
    const head = await logInElsewhere(browser, USERS.billingHead);
    await openWaitingRequest(head, "Discount");
    await expect(head.getByText(rs("800.00")).first()).toBeVisible();
    await expect(head.getByText(rs("700.00")).first()).toBeVisible(); // the patient would pay
    await expect(head.getByText("Senior citizen").first()).toBeVisible();
    await head.getByRole("button", { name: "Approve", exact: true }).click();
    await makeReauthStale(USERS.billingHead.username); // test setup: the head last proved who they are long ago
    await head.getByRole("button", { name: "Confirm approval" }).click();
    const reauth = head.getByRole("dialog", { name: "Confirm it is you" });
    await expect(reauth, "a stale login must be asked again").toBeVisible();
    await reauth.getByLabel("Your password").fill(password());
    await reauth.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(head.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();

    // The cashier collects the lower amount, on a receipt that names the item at its payable amount.
    await toCashier(cashier);
    await cashier.getByLabel("Filter orders by name or UHID").fill(p.fullName);
    await expect(due).toContainText(`discount ${rs("100.00")} off ${rs("800.00")}`);
    await due.getByRole("button", { name: `Collect orders from ${p.fullName}` }).click();
    const collect = cashier.getByRole("dialog", { name: "Collect for tests and procedures" });
    await expect(collect).toContainText(`after a discount of ${rs("100.00")} on ${rs("800.00")}`);
    await expect(collect.getByLabel("Total to collect")).toHaveText(rs("700.00"));
    await collect.getByRole("button", { name: `Collect ${rs("700.00")}` }).click();
    await expect(cashier).toHaveURL(urlPath("/billing/cashier/receipts/{id}"));
    const slip = cashier.getByLabel("Receipt slip");
    await expect(slip).toContainText(p.fullName);
    await expect(slip).toContainText(`${service.name} (${rs("700.00")})`);
    await expect(slip).toContainText("Rupees Seven Hundred Only");

    // The bill: the line keeps its gross amount, the discount and what was paid; nothing is due.
    await exec.reload();
    const paid = exec.getByRole("table", { name: "Charges" }).getByRole("row").filter({ hasText: service.name });
    await expect(paid).toContainText(rs("800.00"));
    await expect(paid).toContainText("Discount approved");
    await expect(paid).toContainText("Senior citizen");
    await expect(paid).toContainText(/RC-\d{4}-\d{6}/);
    const totals = exec.getByLabel("Totals");
    await expect(totals.locator("div").filter({ hasText: new RegExp(`^Still due\\s*${escapeRegExp(rs("0.00"))}$`) })).toHaveCount(1);

    // The Discounts report counts it, by reason.
    await navigate(exec, "Discounts");
    await expect(exec).toHaveURL(urlPath("/billing/discounts"));
    const reasons = exec.getByRole("table", { name: "Totals by reason" });
    await expect(reasons.getByRole("row").filter({ hasText: "Senior citizen" })).toContainText(rs("100.00"));
    const listed = exec.getByRole("table", { name: "Discounts" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(listed).toContainText(service.name);
    await expect(listed).toContainText(rs("100.00"));
    execAddresses.check("at the end");

    for (const page of [exec, head, cashier]) await page.context().close();
  });

  test("a refund of a paid test: proposed, approved, paid out by the cashier with a voucher number", async ({ browser }) => {
    test.setTimeout(300_000);
    const p = FLOW_PATIENTS.refund;
    const service = SERVICES.thyroid;
    const typed = [p.mobile, p.fullName, ...p.fullName.split(" ")];
    const { cashier } = await visitWithOrder(browser, p, service, typed);

    // The executive remembers the visit's bill while the test is unpaid (the unpaid list leads to it), then the patient pays.
    const exec = await logInElsewhere(browser, USERS.billingExec);
    const execAddresses = watchAddresses(exec, typed);
    await navigate(exec, "Unpaid orders");
    await exec.getByRole("table", { name: "Unpaid orders" }).getByRole("row").filter({ hasText: p.fullName }).getByRole("link", { name: `OPD bill of ${p.fullName}` }).click();
    await expect(exec).toHaveURL(urlPath("/opd/visits/{id}/bill"));
    const billUrl = exec.url();
    await expect(exec.getByRole("button", { name: `Propose refund of ${service.name}` })).toHaveCount(0); // only a paid line can be refunded

    await toCashier(cashier);
    await cashier.getByLabel("Filter orders by name or UHID").fill(p.fullName);
    await cashier.getByRole("table", { name: "Orders due" }).getByRole("row").filter({ hasText: p.fullName }).getByRole("button", { name: `Collect orders from ${p.fullName}` }).click();
    await cashier.getByRole("dialog", { name: "Collect for tests and procedures" }).getByRole("button", { name: `Collect ${rs(service.cashText)}` }).click();
    await expect(cashier).toHaveURL(urlPath("/billing/cashier/receipts/{id}"));
    const paidReceipt = (await cashier.getByLabel("Receipt slip").locator("dd.his-mono").first().innerText()).trim();
    const cashBefore = await expectedCash(cashier);

    // The executive proposes the refund of what was paid (the amount is not typed).
    await exec.goto(billUrl);
    // A paid line cannot be discounted: no button once the table has loaded, and the server refuses a hand-made request.
    await expect(exec.getByRole("button", { name: `Propose refund of ${service.name}` })).toBeVisible();
    await expect(exec.getByRole("button", { name: `Propose discount on ${service.name}` })).toHaveCount(0);
    const visitId = new URL(billUrl).pathname.split("/").at(-2);
    const chargeId = await exec.evaluate(async ([id, name]) => {
      const { lines } = await (await fetch(`/api/v1/opd/visits/${id}/bill`, { credentials: "same-origin" })).json();
      return lines.find((l) => l.entryType === "CHARGE" && l.name === name)?.chargeId;
    }, [visitId, service.name]);
    expect(chargeId, "the paid line's id").toBeTruthy();
    expect(await sendFromPage(exec, "POST", "/billing/discounts", { chargeId, amountPaise: 100, reasonCode: "SENIOR_CITIZEN", note: null }), "a discount on a paid line").toEqual({ status: 409, code: "already_paid" });
    await exec.getByRole("button", { name: `Propose refund of ${service.name}` }).click();
    const dialog = exec.getByRole("dialog", { name: "Propose refund" });
    await expect(dialog).toContainText(`Amount to refund (what the patient paid) ${rs(service.cashText)}`);
    await dialog.getByRole("button", { name: "Send for approval" }).click();
    await expect(dialog.locator("p").filter({ hasText: "Choose a reason" })).toBeVisible();
    await dialog.getByLabel(/^Reason/).selectOption({ label: "Test will not be done" });
    await dialog.getByRole("button", { name: "Send for approval" }).click();
    await expect(exec.getByRole("status").filter({ hasText: "The refund was sent to the billing head for approval." })).toBeVisible();
    await expect(exec.getByRole("table", { name: "Charges" }).getByRole("row").filter({ hasText: service.name })).toContainText("Refund awaiting approval");

    // The head approves it; the test is cancelled with the approval.
    const head = await logInElsewhere(browser, USERS.billingHead);
    await openWaitingRequest(head, "Refund");
    await expect(head.getByText(paidReceipt).first()).toBeVisible();
    await head.getByRole("button", { name: "Approve", exact: true }).click();
    await makeReauthStale(USERS.billingHead.username); // test setup: the head last proved who they are long ago
    await head.getByRole("button", { name: "Confirm approval" }).click();
    const reauth = head.getByRole("dialog", { name: "Confirm it is you" });
    await expect(reauth, "a stale login must be asked again").toBeVisible();
    await reauth.getByLabel("Your password").fill(password());
    await reauth.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(head.getByRole("status").filter({ hasText: /^Approved\.$/ })).toBeVisible();

    // The cashier pays it back from their own session; the voucher has its own gap-free number.
    await toCashier(cashier);
    const toPay = cashier.getByRole("table", { name: "Refunds to pay" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(toPay).toContainText(service.name);
    await expect(toPay).toContainText("Test will not be done");
    await expect(toPay).toContainText(rs(service.cashText));
    await toPay.getByRole("button", { name: `Pay refund to ${p.fullName}` }).click();
    const pay = cashier.getByRole("dialog", { name: "Pay refund" });
    await expect(pay.getByLabel("Refund to pay")).toHaveText(rs(service.cashText));
    await expect(pay.getByRole("radio", { name: "Cash", exact: true })).toBeChecked();
    await pay.getByRole("button", { name: `Pay ${rs(service.cashText)}` }).click();
    await expect(cashier).toHaveURL(urlPath("/billing/cashier/refunds/{id}"));
    await expect(cashier.getByRole("status").filter({ hasText: "Refund paid" })).toBeVisible();
    const voucher = cashier.getByLabel("Refund voucher");
    await expect(voucher).toContainText(p.fullName);
    await expect(voucher).toContainText(service.name);
    await expect(voucher).toContainText(rs(service.cashText));
    await expect(voucher).toContainText("Rupees Six Hundred Only");
    await expect(voucher).toContainText(paidReceipt); // against the receipt it refunds
    const voucherNo = (await voucher.locator("dd.his-mono").first().innerText()).trim();
    expect(voucherNo).toMatch(/^RF-\d{4}-\d{6}$/);

    // Cash went out of the drawer, and nothing is left to pay.
    expect(await expectedCash(cashier)).toBe(cashBefore - SERVICES.thyroid.cashPaise);
    await expect(cashier.getByText("No refund is waiting to be paid.", { exact: true })).toBeVisible();
    await expect(cashier.getByLabel("Taken in this session")).toContainText("Cash refunds paid out");

    // The bill shows the test cancelled and refunded; the executive's Refunds list has it as paid.
    await exec.reload();
    const refunded = exec.getByRole("table", { name: "Charges" }).getByRole("row").filter({ hasText: service.name });
    await expect(refunded.filter({ hasText: `Refunded (${voucherNo})` })).toHaveCount(1);
    await expect(refunded.filter({ hasText: "Cancelled (reversed)" })).toHaveCount(1);
    await navigate(exec, "Refunds");
    await expect(exec).toHaveURL(urlPath("/billing/refunds"));
    const listed = exec.getByRole("table").getByRole("row").filter({ hasText: voucherNo });
    await expect(listed).toContainText(p.fullName);
    execAddresses.check("at the end");

    for (const page of [exec, head, cashier]) await page.context().close();
  });

  test("a charge exception waits for a price; billing prices it only once the price exists", async ({ browser }) => {
    test.setTimeout(300_000);
    const p = FLOW_PATIENTS.exception;
    const unpriced = OPD.services.unpriced;
    const typed = [p.mobile, p.fullName, ...p.fullName.split(" ")];

    // Front office starts a visit on the consultation nobody has priced: it goes ahead, and the fee is an exception.
    const clerk = await logInElsewhere(browser, USERS.clerk);
    await openPatient(clerk, p);
    const visit = await startVisit(clerk, { consultation: unpriced });
    expect(visit.status, "no price: no fee to wait for").toBe("WAITING");
    await clerk.context().close();

    const exec = await logInElsewhere(browser, USERS.billingExec);
    const execAddresses = watchAddresses(exec, typed);
    await navigate(exec, "Charge exceptions");
    await expect(exec).toHaveURL(urlPath("/billing/charge-exceptions"));
    const row = exec.getByRole("table", { name: "Charge exceptions" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(row).toContainText(unpriced.name);
    await expect(row).toContainText("No price on the visit's price list");
    await expect(row).toContainText("Waiting for a price");
    await expect(row.getByRole("button", { name: /^Price now/ })).toHaveCount(0);

    // The price: proposed on the service's page (cash, from today), approved by the head.
    await navigate(exec, "Catalogue and prices");
    await exec.getByLabel("Search services").fill(unpriced.code);
    const services = exec.getByRole("table", { name: "Services" });
    await expect(services.getByRole("row")).toHaveCount(2);
    await services.getByRole("link", { name: unpriced.code, exact: true }).click();
    await exec.getByRole("link", { name: "Propose a change", exact: true }).click();
    const form = exec.getByRole("form", { name: "Propose a price change" });
    const priceLine = form.getByRole("group", { name: "Line 1" });
    await expect(priceLine.getByLabel("Service", { exact: true })).toHaveValue(`${unpriced.code} - ${unpriced.name}`);
    await form.getByLabel("Starts on").fill(hospitalDate());
    await form.getByLabel("Reason", { exact: true }).selectOption({ label: "New service" });
    await priceLine.getByLabel("Price list").selectOption("CASH");
    await priceLine.getByLabel("New price (rupees)").fill("350");
    await form.getByRole("button", { name: "Check", exact: true }).click();
    await expect(form.getByRole("status")).toHaveText("Checked: 1 line, nothing wrong. Submit it for approval.");
    await form.getByLabel("Note (optional)").focus();
    await exec.keyboard.press("Control+Enter");
    await expect(exec).toHaveURL(urlPath("/approvals/{id}"));
    const requestId = new URL(exec.url()).pathname.split("/").at(-1);

    // Approved but not yet visible to the exception list? It is in force from today, so it is read at once.
    const head = await logInElsewhere(browser, USERS.billingHead);
    await approveRequest(head, requestId);

    await exec.goto("/billing/charge-exceptions");
    const ready = exec.getByRole("table", { name: "Charge exceptions" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(ready).toContainText(`Would post ${rs("350.00")}`);
    await ready.getByRole("button", { name: `Price now: ${unpriced.name} for ${p.fullName}` }).click();
    await expect(ready.getByRole("button", { name: /^Price now/ })).toHaveCount(0);
    await expect(exec.getByRole("table", { name: "Charge exceptions" }).getByRole("row").filter({ hasText: p.fullName })).toHaveCount(0); // priced: no longer waiting
    await exec.getByLabel("Show priced exceptions too").check();
    const priced = exec.getByRole("table", { name: "Charge exceptions" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(priced).toContainText(unpriced.name);
    await expect(priced).not.toContainText("Waiting for a price");

    // The fee now exists, but it is collected only once the visit is with the doctor (decision 0013, point 4): not yet on the list.
    const cashier = await logInElsewhere(browser, USERS.cashier);
    await openSession(cashier);
    await cashier.getByLabel("Filter orders by name or UHID").fill(p.fullName);
    // Wait for the list to settle first (it shows a loader, and no table, while it loads): only then is "not listed" a finding.
    await expect(cashier.getByText("No order due matches the filter.").or(cashier.getByText("No order is due now."))).toBeVisible();
    await expect(cashier.getByRole("table", { name: "Orders due" }).getByRole("row").filter({ hasText: p.fullName })).toHaveCount(0);

    // The doctor calls the patient in; then the fee is due with the orders, and the cashier collects it.
    const doctor = await logInElsewhere(browser, USERS.doctor);
    await callInAndOpenConsultation(doctor, p, visit.token.no);
    await doctor.context().close();
    await toCashier(cashier);
    await cashier.getByLabel("Filter orders by name or UHID").fill(p.fullName);
    const due = cashier.getByRole("table", { name: "Orders due" }).getByRole("row").filter({ hasText: p.fullName });
    await expect(due).toContainText(`${unpriced.name} (${rs("350.00")})`);
    await due.getByRole("button", { name: `Collect orders from ${p.fullName}` }).click();
    const collect = cashier.getByRole("dialog", { name: "Collect for tests and procedures" });
    await expect(collect.getByLabel("Total to collect")).toHaveText(rs("350.00"));
    await collect.getByRole("button", { name: `Collect ${rs("350.00")}` }).click();
    await expect(cashier).toHaveURL(urlPath("/billing/cashier/receipts/{id}"));
    await expect(cashier.getByLabel("Receipt slip")).toContainText(`${unpriced.name} (${rs("350.00")})`);
    execAddresses.check("at the end");
    for (const page of [exec, head, cashier]) await page.context().close();
  });

  test("the hospital's yesterday: a visit left open is closed as not seen, the day is closed with the terminals' totals, and the accounts file has no names", async ({ browser }) => {
    test.setTimeout(300_000);
    const yesterday = addDays(hospitalDate(), -1);
    const left = YESTERDAY.leftOpen;
    const unpaid = YESTERDAY.unpaid;
    const FEE = OPD.services.newVisit;
    const FEE_PAISE = FEE.cashPaise;
    const typed = [left.mobile, left.fullName, ...left.fullName.split(" "), unpaid.mobile, unpaid.fullName, ...unpaid.fullName.split(" "), ...YESTERDAY.takers.flatMap((t) => [t.patient.fullName, t.patient.mobile])];

    // Front office: the two visits of yesterday that nobody finished are on Visits left open.
    const clerk = await logInElsewhere(browser, USERS.clerk);
    const clerkAddresses = watchAddresses(clerk, typed);
    await navigate(clerk, "Visits left open");
    await expect(clerk).toHaveURL(urlPath("/opd/left-open"));
    const table = clerk.getByRole("table", { name: "Visits left open" });
    const open = table.getByRole("row").filter({ hasText: left.fullName });
    const unpaidRow = table.getByRole("row").filter({ hasText: unpaid.fullName });
    await expect(open).toContainText(DOCTOR);
    await expect(open).toContainText("Waiting");
    await expect(unpaidRow).toContainText("Fee due");
    await expect(table.getByRole("row").filter({ hasText: YESTERDAY.takers[0].patient.fullName })).toHaveCount(0); // today's visits are not left open
    const visitIdOf = async (row) => (await row.getByRole("link", { name: /^Open the visit of / }).getAttribute("href")).split("/").at(-1);
    const leftId = await visitIdOf(open);
    const unpaidId = await visitIdOf(unpaidRow);

    // Decision 0012: a visit of an earlier day cannot be called in, nor its fee collected.
    const doctor = await logInElsewhere(browser, USERS.doctor);
    const doctorAddresses = watchAddresses(doctor, typed);
    await navigate(doctor, "My queue");
    const waiting = doctor.getByRole("table", { name: "Waiting", exact: true });
    await expect(waiting.getByRole("row").filter({ hasText: YESTERDAY.takers[0].patient.fullName })).toBeVisible(); // the queue has loaded: a visit of today is there
    await expect(waiting.getByRole("row").filter({ hasText: left.fullName })).toHaveCount(0); // yesterday's is not
    expect(await sendFromPage(doctor, "POST", `/opd/visits/${leftId}/call`, { version: 1 }), "calling in a visit of an earlier day").toEqual({ status: 409, code: "visit_day_ended" });
    const cashier = await logInElsewhere(browser, USERS.cashier);
    const cashierAddresses = watchAddresses(cashier, typed);
    await expect(cashier.getByRole("main")).toBeVisible();
    expect(
      await sendFromPage(cashier, "POST", `/opd/visits/${unpaidId}/payment`, { mode: "CASH", reference: null, expectedAmountPaise: FEE_PAISE }),
      "collecting the fee of a visit of an earlier day",
    ).toEqual({ status: 409, code: "visit_day_ended" });

    // Close both as not seen, with a reason.
    const closeAsNotSeen = async (row, person) => {
      await row.getByRole("button", { name: /^Close as not seen/ }).click();
      const dialog = clerk.getByRole("dialog", { name: "Close this visit as not seen?" });
      await expect(dialog).toContainText("The consultation fee was not paid; it is cancelled with the visit.");
      await dialog.getByRole("button", { name: "Close as not seen" }).click();
      await expect(dialog.getByText(/Say why/)).toBeVisible();
      await dialog.getByLabel("Why is it closed as not seen?").fill("Patient left before the doctor called");
      await dialog.getByRole("button", { name: "Close as not seen" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(table.getByRole("row").filter({ hasText: person.fullName })).toHaveCount(0);
    };
    await closeAsNotSeen(open, left);
    await closeAsNotSeen(unpaidRow, unpaid);
    await openPatient(clerk, left);
    await expect(clerk.getByRole("table", { name: "Visits" }).getByRole("row").filter({ hasText: DOCTOR })).toContainText("Not seen");
    clerkAddresses.check("after closing as not seen");

    // Billing: the not-seen visit's fee is reversed on its bill, and nothing is left due (decision 0012).
    const exec = await logInElsewhere(browser, USERS.billingExec);
    const execAddresses = watchAddresses(exec, typed);
    for (const [id, amountText] of [[unpaidId, FEE.cashText], [leftId, FEE.panelText]]) {
      await exec.goto(`/opd/visits/${id}/bill`);
      const charges = exec.getByRole("table", { name: "Charges" });
      await expect(charges.getByRole("row").filter({ hasText: FEE.name }).filter({ hasText: "Cancelled (reversed)" })).toHaveCount(1);
      const totals = exec.getByLabel("Totals");
      await expect(totals.locator("div").filter({ hasText: new RegExp(`^Cancelled \\(reversed\\)\\s*${escapeRegExp(rs(amountText))}$`) })).toHaveCount(1);
      await expect(totals.locator("div").filter({ hasText: new RegExp(`^Still due\\s*${escapeRegExp(rs("0.00"))}$`) })).toHaveCount(1);
    }
    execAddresses.check("on the reversed bills");

    // The billing head closes yesterday: the session, receipts by mode and counted cash are shown.
    const head = await logInElsewhere(browser, USERS.billingHead);
    const headAddresses = watchAddresses(head, typed);
    await navigate(head, "Day close");
    await expect(head).toHaveURL(urlPath("/billing/day-close"));
    await expect(head.getByLabel("Business date")).toHaveValue(yesterday);
    const sessions = head.getByRole("table", { name: "Cashier sessions of this day" });
    await expect(sessions).toContainText(YESTERDAY.counter);
    await expect(sessions).toContainText("Closed");
    const modes = head.getByRole("table", { name: "Receipts and refunds by mode" });
    const fee = OPD.services.newVisit.cashText;
    for (const [mode, label] of [["Cash", "Cash"], ["Card", "Card"], ["UPI", "UPI"]]) {
      await expect(modes.getByRole("row").filter({ hasText: new RegExp(`^${label}`) }), mode).toContainText(`1 / ${rs(fee)}`);
    }
    await expect(head.getByLabel("Expected cash")).toHaveText(rs("1,500.00")); // the float and one cash fee
    await expect(head.getByLabel("Counted cash")).toHaveText(rs("1,500.00"));

    // The terminals settled Rs 20 less on cards than the system has: a reason is needed.
    await head.getByLabel("Card settlement total (rupees)").fill("480");
    await head.getByLabel("UPI settlement total (rupees)").fill("500");
    await expect(head.getByRole("status").filter({ hasText: /^Card:/ })).toHaveText(`Card: ${rs("20.00")} less than the system's figure`);
    await expect(head.getByRole("status").filter({ hasText: /^UPI:/ })).toHaveText("UPI: matches the system's figure");
    await head.getByRole("button", { name: "Close day" }).click();
    await expect(head.getByText(/^Say why the figures differ/)).toBeVisible();
    await head.getByLabel("Why do the figures differ?").fill("One card slip is missing from the terminal settlement");
    await head.getByRole("button", { name: "Close day" }).click();
    await expect(head.getByRole("status").filter({ hasText: "This day is closed" })).toBeVisible();
    await expect(head.getByRole("button", { name: "Close day" })).toHaveCount(0);

    // Download for accounts: one row per receipt, with the references and no patient names.
    const download = head.waitForEvent("download");
    await head.getByRole("button", { name: "Download for accounts" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`day-close-${yesterday}.csv`);
    const chunks = [];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk);
    const csv = Buffer.concat(chunks).toString("utf8");
    const lines = csv.split(/\r?\n/).filter(Boolean);
    expect(lines[0]).toBe("type,number,business_date,time_ist,counter,mode,reference,amount_rs,receipt_no,reason,kind"); // slice 16 added the kind column
    const rows = lines.slice(1).map((l) => l.split(","));
    expect(rows.map((r) => r[0])).toEqual(["RECEIPT", "RECEIPT", "RECEIPT"]);
    expect(rows.every((r) => /^RC-\d{4}-\d{6}$/.test(r[1]) && r[2] === yesterday && r[4] === YESTERDAY.counter && r[7] === fee)).toBe(true);
    expect(rows.map((r) => `${r[5]}:${r[6]}`).sort()).toEqual(["CARD:E2E-SLIP-1", "CASH:", "UPI:E2E-UPI-4471"]);
    for (const name of [left.fullName, unpaid.fullName, ...YESTERDAY.takers.map((t) => t.patient.fullName)]) {
      for (const part of name.split(" ")) expect(csv, "a patient's name in the accounts file").not.toContain(part);
    }
    headAddresses.check("after the day close");

    // A closed day takes nothing more: the database refuses a cashier session dated to it.
    // (A session is dated by the server, to today; the guard is the database's, so it is tried there, as the app's role.)
    const client = new pg.Client({ connectionString: databaseUrls().app });
    await client.connect();
    try {
      const { rows: users } = await client.query(`SELECT id::text AS id FROM app_user WHERE username = $1`, [USERS.cashier.username]);
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [users[0].id]);
      const refused = await client
        .query("INSERT INTO cashier_session (cashier_user_id, counter_name, business_date, opening_float_paise) VALUES ($1, 'Counter 9', $2, 0)", [users[0].id, yesterday])
        .then(() => null, (err) => ({ code: err.code, message: err.message }));
      expect(refused).toMatchObject({ code: "HIS12", message: expect.stringMatching(/business day is closed/) });
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      await client.end();
    }

    // Today cannot be closed: the screen offers no Close day for it, and the server refuses a hand-made request (day_not_closable).
    await head.getByLabel("Business date").fill(hospitalDate());
    await expect(head.getByText("Choose a day before today")).toBeVisible();
    await expect(head.getByRole("button", { name: "Close day" })).toHaveCount(0);
    expect(await sendFromPage(head, "POST", "/billing/day-closes", { businessDate: hospitalDate(), cardSettledPaise: 0, upiSettledPaise: 0, reason: null }), "closing today").toEqual({ status: 409, code: "day_not_closable" });
    await head.getByLabel("Business date").fill(yesterday);

    // The head cannot close it again: the screen shows the frozen record, and the list of closed days has it.
    await head.reload();
    await expect(head.getByRole("status").filter({ hasText: "This day is closed" })).toBeVisible();
    await expect(head.getByRole("table", { name: "Closed days" })).toBeVisible();
    doctorAddresses.check("at the end");
    cashierAddresses.check("at the end");
    for (const page of [clerk, head, doctor, cashier, exec]) await page.context().close();
  });
});
