// @vitest-environment jsdom
// The propose-a-price-change form, typed into with user-event against a faked
// API: the rupee amount and its reading, the service search, the doctor field
// (only for doctor-priced services), Check, Ctrl+Enter submit with one
// Idempotency-Key per attempt, the outcomes, and focus on the first problem.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { addDays, hospitalDate } from "@his/shared/dates";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { billingKeys } from "../billing.keys.js";
import { RUPEE } from "../../../shared/rupees.js";
import { approvalSummary, CASH, CONS, EXECUTIVE, LAB, linePreview, PRICE_LISTS, servicesPage, uuid, UUID_V4 } from "../test-fixtures.js";
import { json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";

const REQUEST = approvalSummary({ id: uuid("a7") });
const CREATED = { status: 201, body: { approvalRequest: REQUEST, tariffChangeId: uuid("7c") } };
const CLEAN = { status: 200, body: { ok: true, effectiveFrom: "x", today: "x", lines: [linePreview({ flags: ["large_increase"] })], errors: [], counts: { lines: 1, errors: 0 } } };

const BASE = {
  "GET /auth/me": me(EXECUTIVE),
  "GET /billing/price-lists": { body: { data: PRICE_LISTS } },
  "GET /billing/services?q=zqlab": servicesPage([LAB]),
  "GET /billing/services?q=zq-cons": servicesPage([CONS]),
};

async function openForm(routes = {}, path = "/billing/changes/new") {
  const api = mockApi({ ...BASE, ...routes });
  const app = renderApp({ path });
  await screen.findByLabelText("Starts on");
  // The price lists have loaded once CASH can be chosen.
  await within(line(1)).findByRole("option", { name: "CASH" });
  return { api, ...app };
}

const line = (n) => screen.getByRole("group", { name: `Line ${n}` });
const posts = (api) => api.to("POST", "/billing/tariff-changes");
const checks = (api) => api.to("POST", "/billing/tariff-changes/check");

/** Chooses a service on line `n` by typing `text` and pressing Enter on the box. */
async function chooseService(user, n, text, shown) {
  const box = within(line(n)).getByLabelText("Service");
  await user.type(box, text);
  await within(line(n)).findByRole("option", { name: new RegExp(shown) });
  await user.keyboard("{Enter}");
  await waitFor(() => expect(within(line(n)).getByLabelText("Service").value).toMatch(new RegExp(`^${shown}`)));
}

/** Line 1: CASH, ZQ-LAB, SET, `amount` rupees; the reason Revision. */
async function fillOneLine(user, amount = "1250.50") {
  await user.selectOptions(screen.getByLabelText("Reason"), "REVISION");
  await user.selectOptions(within(line(1)).getByLabelText("Price list"), "CASH");
  await chooseService(user, 1, "zqlab", "ZQ-LAB");
  await user.type(within(line(1)).getByLabelText("New price (rupees)"), amount);
  await user.tab();
}

describe("ProposeChangePage", () => {
  it("is typed through: the rupee reading, Check shows old -> new and flags, Ctrl+Enter submits once with a key and opens the request", async () => {
    const { api, user, router, queryClient } = await openForm({ "POST /billing/tariff-changes/check": CLEAN, "POST /billing/tariff-changes": CREATED });
    const today = hospitalDate();
    expect(screen.getByLabelText("Starts on").value).toBe(addDays(today, 1)); // tomorrow by default
    queryClient.setQueryData(approvalKeys.mine("PENDING"), { pages: [], pageParams: [] });
    queryClient.setQueryData(billingKeys.serviceTariffs(LAB.id), { lists: [], pending: [] });

    await fillOneLine(user);
    expect(within(line(1)).getByText(`Reads as ${RUPEE}1,250.50`)).toBeTruthy();
    expect(within(line(1)).getByLabelText("Doctor's employee no.").disabled).toBe(true);
    const submit = screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" });
    expect(submit.disabled).toBe(true); // nothing checked yet

    await user.click(screen.getByRole("button", { name: "Check" }));
    const preview = await within(line(1)).findByTestId("preview-1");
    expect(preview.textContent).toContain(`${RUPEE}1,000.00`);
    expect(preview.textContent).toContain(`${RUPEE}1,250.50`);
    expect(preview.textContent).toContain("(+25.1%)");
    expect(within(preview).getByText("Large increase (2x or more)")).toBeTruthy();
    expect(checks(api)[0].body).toEqual({
      effectiveFrom: addDays(today, 1),
      reason: "REVISION",
      note: null,
      lines: [{ priceListCode: "CASH", serviceCode: "ZQ-LAB", doctorEmployeeNo: null, action: "SET", amountPaise: 125050 }],
    });
    expect(checks(api)[0].headers["Idempotency-Key"]).toBeUndefined(); // a check creates nothing
    await waitFor(() => expect(submit.disabled).toBe(false));

    within(line(1)).getByLabelText("New price (rupees)").focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/approvals/${REQUEST.id}`));
    expect(posts(api)).toHaveLength(1);
    expect(posts(api)[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(posts(api)[0].body).toEqual(checks(api)[0].body);
    // My requests and the service's prices are read again; nothing typed is in the URL.
    expect(queryClient.getQueryState(approvalKeys.mine("PENDING")).isInvalidated).toBe(true);
    expect(queryClient.getQueryState(billingKeys.serviceTariffs(LAB.id)).isInvalidated).toBe(true);
    expect(JSON.stringify(router.state.location)).not.toMatch(/1250|zqlab|ZQ-LAB/i);
  });

  it("reads rupees with string maths: 0.29 is 29 paise; 12.345 and 1,250 are refused and nothing is sent", async () => {
    const { api, user } = await openForm({ "POST /billing/tariff-changes/check": CLEAN });
    await fillOneLine(user, "12.345");
    expect(within(line(1)).getByText("At most 2 decimal places")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(checks(api)).toHaveLength(0);
    expect(document.activeElement).toBe(within(line(1)).getByLabelText("New price (rupees)"));

    const amount = within(line(1)).getByLabelText("New price (rupees)");
    await user.clear(amount);
    await user.type(amount, "1,250");
    await user.tab();
    expect(within(line(1)).getByText(/without commas/)).toBeTruthy();

    await user.clear(amount);
    await user.type(amount, "0.29");
    await user.tab();
    expect(within(line(1)).getByText(`Reads as ${RUPEE}0.29`)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(checks(api)).toHaveLength(1));
    expect(checks(api)[0].body.lines[0].amountPaise).toBe(29);
  });

  it("the price box's hint is always there, read as typed: leaving the box adds nothing above Check, so a click straight from the box is not lost", async () => {
    const { api, user } = await openForm({ "POST /billing/tariff-changes/check": CLEAN });
    await user.selectOptions(screen.getByLabelText("Reason"), "REVISION");
    await user.selectOptions(within(line(1)).getByLabelText("Price list"), "CASH");
    await chooseService(user, 1, "zqlab", "ZQ-LAB");
    const amount = within(line(1)).getByLabelText("New price (rupees)");
    expect(within(line(1)).getByText("Rupees, up to 2 decimals")).toBeTruthy(); // before anything is typed
    await user.type(amount, "1250.50");
    expect(within(line(1)).getByText(`Reads as ${RUPEE}1,250.50`)).toBeTruthy(); // while still in the box
    const form = screen.getByRole("form", { name: "Propose a price change" });
    const before = form.innerHTML.replace(/ data-focused="true"| data-focus-visible="true"/g, "");
    amount.blur();
    await waitFor(() => expect(document.activeElement).not.toBe(amount));
    expect(form.innerHTML.replace(/ data-focused="true"| data-focus-visible="true"/g, "")).toBe(before); // nothing appeared or went away
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(checks(api)).toHaveLength(1));
    // An END line says so in the same place.
    await user.selectOptions(within(line(1)).getByLabelText("Action"), "END");
    expect(within(line(1)).getByText("Ends the price")).toBeTruthy();
  });

  it("enables the doctor field only for a doctor-priced service, and clears it when the service changes", async () => {
    const { user } = await openForm();
    const doctor = () => within(line(1)).getByLabelText("Doctor's employee no.");
    expect(doctor().disabled).toBe(true);
    await chooseService(user, 1, "zq-cons", "ZQ-CONS");
    expect(doctor().disabled).toBe(false);
    await user.type(doctor(), "E-0077");
    expect(doctor().value).toBe("E-0077");

    await user.click(within(line(1)).getByRole("button", { name: "Change" }));
    await chooseService(user, 1, "zqlab", "ZQ-LAB");
    expect(doctor().disabled).toBe(true);
    expect(doctor().value).toBe("");
  });

  it("any edit clears the check: Submit is offered again only after a new clean check", async () => {
    const { api, user } = await openForm({ "POST /billing/tariff-changes/check": CLEAN });
    await fillOneLine(user);
    await user.click(screen.getByRole("button", { name: "Check" }));
    const submit = screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" });
    await waitFor(() => expect(submit.disabled).toBe(false));
    const amount = within(line(1)).getByLabelText("New price (rupees)");
    await user.clear(amount);
    await user.type(amount, "1300");
    expect(submit.disabled).toBe(true);
    expect(within(line(1)).queryByTestId("preview-1")).toBeNull();
    // Ctrl+Enter before a clean check runs the check, never the submit.
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(checks(api)).toHaveLength(2));
    expect(posts(api)).toHaveLength(0);
  });

  it("422 on submit: each line's problem beside it, a link to the waiting request, focus on the first problem; the key is kept", async () => {
    const waiting = uuid("a9");
    const refused = json(422, {
      code: "tariff_lines_invalid",
      title: "Some lines need attention",
      errors: [{ line: 1, row: null, field: "serviceCode", code: "change_pending", message: "Another change to this price is waiting for approval", approvalRequestId: waiting }],
    });
    const { api, user } = await openForm({ "POST /billing/tariff-changes/check": CLEAN, "POST /billing/tariff-changes": [refused, CREATED] });
    await fillOneLine(user);
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }));

    expect(await within(line(1)).findByText("Another change to this price is waiting for approval")).toBeTruthy();
    const link = within(line(1)).getByRole("link", { name: "Open the waiting request" });
    expect(link.getAttribute("href")).toBe(`/approvals/${waiting}`);
    await waitFor(() => expect(document.activeElement).toBe(within(line(1)).getByLabelText("Service")));
    expect(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }).disabled).toBe(true);

    // Corrected and sent again: the same attempt, so the same key.
    await user.clear(within(line(1)).getByLabelText("New price (rupees)"));
    await user.type(within(line(1)).getByLabelText("New price (rupees)"), "1300");
    await user.keyboard("{Control>}{Enter}{/Control}"); // check
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }).disabled).toBe(false));
    await user.keyboard("{Control>}{Enter}{/Control}"); // submit
    await waitFor(() => expect(posts(api)).toHaveLength(2));
    expect(posts(api)[1].headers["Idempotency-Key"]).toBe(posts(api)[0].headers["Idempotency-Key"]);
    expect(posts(api)[1].body.lines[0].amountPaise).toBe(130000);
  });

  it("network trouble: 'Not sure this was saved'; Retry sends the same key and body once more", async () => {
    const { api, user, router } = await openForm({ "POST /billing/tariff-changes/check": CLEAN, "POST /billing/tariff-changes": [NETWORK_DOWN, CREATED] });
    await fillOneLine(user);
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }));
    expect(await screen.findByText("Not sure this was saved")).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry" });
    await waitFor(() => expect(document.activeElement).toBe(retry));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/approvals/${REQUEST.id}`));
    const [first, second] = posts(api);
    expect(posts(api)).toHaveLength(2);
    expect(second.headers["Idempotency-Key"]).toBe(first.headers["Idempotency-Key"]);
    expect(second.body).toEqual(first.body);
  });

  it("a reused key: 'Your earlier attempt was already saved' opens the saved request", async () => {
    const saved = uuid("a8");
    const { user, router } = await openForm({
      "POST /billing/tariff-changes/check": CLEAN,
      "POST /billing/tariff-changes": json(422, { code: "idempotency_key_reused", title: "Already used", resourceId: saved }),
    });
    await fillOneLine(user);
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" }));
    await user.click(await screen.findByRole("button", { name: "Open it" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/approvals/${saved}`));
  });

  it("the server's field errors (the date rule) show on the field, which takes focus", async () => {
    const { user } = await openForm({
      "POST /billing/tariff-changes/check": json(422, { code: "validation_failed", title: "Check", errors: [{ field: "effectiveFrom", message: "The change must start within a year" }] }),
    });
    await fillOneLine(user);
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("The change must start within a year")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Starts on")));
  });

  it("opened from a service page, starts with that service and list", async () => {
    await openForm({ [`GET /billing/services/${LAB.id}`]: { body: { service: LAB } } }, `/billing/changes/new?serviceId=${LAB.id}&priceListId=${CASH.id}`);
    await waitFor(() => expect(within(line(1)).getByLabelText("Service").value).toBe("ZQ-LAB - Zqlab blood count"));
    expect(within(line(1)).getByLabelText("Price list").value).toBe("CASH");
  });

  it("opened to end a service's prices, starts with an END line for each current or scheduled price", async () => {
    const tariffs = {
      today: "2026-12-14",
      service: { id: CONS.id, code: CONS.code, name: CONS.name, doctorPricing: true },
      lists: [
        {
          priceList: CASH,
          current: [
            { id: uuid("t1"), doctor: null, amountPaise: 50000, validFrom: "2026-01-01", validTo: null, state: "CURRENT", approvalRequestId: uuid("a2") },
            { id: uuid("t2"), doctor: { id: uuid("s1"), employeeNo: "E-0077", fullName: "Zqdoc" }, amountPaise: 80000, validFrom: "2026-01-01", validTo: null, state: "CURRENT", approvalRequestId: uuid("a2") },
          ],
          future: [],
          past: [],
        },
        { priceList: PRICE_LISTS[1], current: [], future: [], past: [] },
      ],
      pending: [],
    };
    await openForm(
      { [`GET /billing/services/${CONS.id}`]: { body: { service: CONS } }, [`GET /billing/services/${CONS.id}/tariffs`]: { body: tariffs } },
      `/billing/changes/new?serviceId=${CONS.id}&action=END`,
    );
    await screen.findByRole("group", { name: "Line 2" });
    expect(screen.queryByRole("group", { name: "Line 3" })).toBeNull();
    for (const n of [1, 2]) {
      expect(within(line(n)).getByLabelText("Action").value).toBe("END");
      expect(within(line(n)).getByLabelText("New price (rupees)").disabled).toBe(true);
    }
    expect(within(line(2)).getByLabelText("Doctor's employee no.").value).toBe("E-0077");
  });
});
