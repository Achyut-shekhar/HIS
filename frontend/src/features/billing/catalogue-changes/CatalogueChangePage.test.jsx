// @vitest-environment jsdom
// The catalogue form, typed into with user-event against a faked API: a new
// service, an edit opened from a service, a new panel with the cash fallback,
// a deactivation, the check's before and after, the line problems with their
// links, Ctrl+Enter submit with one Idempotency-Key per attempt, and focus.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { approvalKeys } from "../../platform/approvals/approvals.keys.js";
import { billingKeys } from "../billing.keys.js";
import { approvalSummary, CATALOGUE_PROPOSE, DEPARTMENTS, EXECUTIVE, meWith, PRICE_LISTS, READ, TPA, uuid, UUID_V4, XRAY } from "../test-fixtures.js";
import { json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";

const REQUEST = approvalSummary({ id: uuid("b7"), kind: "billing.catalogue_change", title: "Catalogue change" });
const CREATED = { status: 201, body: { approvalRequest: REQUEST, catalogueChangeId: uuid("cc") } };
const NEW_ECG = {
  line: 1,
  row: null,
  op: "SERVICE_CREATE",
  code: "ZQ-ECG",
  before: null,
  after: { name: "Zqecg resting", category: "INVESTIGATION", department: null, doctorPricing: true, active: true },
  changed: ["name", "category", "department", "doctorPricing", "active"],
  flags: ["doctor_pricing_on"],
};
const ok = (lines) => ({ status: 200, body: { ok: true, lines, errors: [], counts: { lines: lines.length, errors: 0 } } });

const BASE = {
  "GET /auth/me": me(EXECUTIVE),
  "GET /billing/price-lists": { body: { data: PRICE_LISTS } },
  "GET /billing/departments": { body: { data: DEPARTMENTS } },
  "GET /billing/services?q=zqx": { status: 200, body: { data: [{ ...XRAY, cashTodayPaise: null }], nextCursor: null } },
  [`GET /billing/services/${XRAY.id}`]: { body: { service: XRAY } },
};

async function openForm(path = "/billing/catalogue/changes/new?op=SERVICE_CREATE", routes = {}) {
  const api = mockApi({ ...BASE, ...routes });
  const app = renderApp({ path });
  await screen.findByRole("group", { name: "Line 1" });
  return { api, ...app };
}

const line = (n) => screen.getByRole("group", { name: `Line ${n}` });
const submitButton = () => screen.getByRole("button", { name: "Submit for approval (Ctrl+Enter)" });
const posts = (api) => api.to("POST", "/billing/catalogue-changes");
const checks = (api) => api.to("POST", "/billing/catalogue-changes/check");

async function typeNewService(user) {
  await user.type(within(line(1)).getByLabelText("Code"), "zq-ecg");
  await user.type(within(line(1)).getByLabelText("Name"), "Zqecg resting");
  await user.selectOptions(within(line(1)).getByLabelText("Category"), "INVESTIGATION");
  await user.click(within(line(1)).getByLabelText("Doctor-specific prices allowed"));
}

describe("CatalogueChangePage", () => {
  it("a new service, typed: Check shows it as new, Ctrl+Enter submits once with a key and opens the request", async () => {
    const { api, user, router, queryClient } = await openForm(undefined, { "POST /billing/catalogue-changes/check": ok([NEW_ECG]), "POST /billing/catalogue-changes": CREATED });
    queryClient.setQueryData(approvalKeys.mine("PENDING"), { pages: [], pageParams: [] });
    await typeNewService(user);
    // A new service has no service to choose and no panel fields.
    expect(within(line(1)).queryByLabelText("Service")).toBeNull();
    expect(within(line(1)).queryByLabelText("Payer type")).toBeNull();
    expect(submitButton().disabled).toBe(true);

    await user.keyboard("{Control>}{Enter}{/Control}"); // not checked yet: Ctrl+Enter checks
    const diff = await within(line(1)).findByRole("table", { name: "Line 1: before and after" });
    expect(within(diff).getByRole("columnheader", { name: "Before" })).toBeTruthy();
    expect(within(diff).getAllByText("(new)").length).toBeGreaterThan(0);
    expect(within(diff).getByText("Doctor-specific prices allowed")).toBeTruthy(); // the flag
    expect(checks(api)[0].body).toEqual({
      note: null,
      lines: [{ op: "SERVICE_CREATE", code: "ZQ-ECG", name: "Zqecg resting", category: "INVESTIGATION", departmentCode: null, doctorPricing: true }],
    });
    await waitFor(() => expect(submitButton().disabled).toBe(false));

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/approvals/${REQUEST.id}`));
    expect(posts(api)).toHaveLength(1);
    expect(posts(api)[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(posts(api)[0].body).toEqual(checks(api)[0].body);
    expect(queryClient.getQueryState(approvalKeys.mine("PENDING")).isInvalidated).toBe(true);
  });

  it("opened from Edit service: the service's values are filled in; the check highlights what changes", async () => {
    const preview = {
      line: 1,
      row: null,
      op: "SERVICE_UPDATE",
      code: "ZQ-XRAY",
      before: { name: "Zqxray chest", category: "INVESTIGATION", department: DEPARTMENTS[0], doctorPricing: false, active: true },
      after: { name: "Zqxray chest PA view", category: "INVESTIGATION", department: DEPARTMENTS[0], doctorPricing: false, active: true },
      changed: ["name"],
      flags: [],
    };
    const { api, user, queryClient } = await openForm(`/billing/catalogue/changes/new?serviceId=${XRAY.id}&op=SERVICE_UPDATE`, {
      "POST /billing/catalogue-changes/check": ok([preview]),
      "POST /billing/catalogue-changes": CREATED,
    });
    await waitFor(() => expect(within(line(1)).getByLabelText("Service").value).toBe("ZQ-XRAY - Zqxray chest"));
    expect(within(line(1)).getByLabelText("What this line does").value).toBe("SERVICE_UPDATE");
    expect(within(line(1)).getByLabelText("Name").value).toBe("Zqxray chest");
    expect(within(line(1)).getByLabelText("Department").value).toBe("RADIOLOGY");
    queryClient.setQueryData(billingKeys.serviceTariffs(XRAY.id), { lists: [] });

    await user.type(within(line(1)).getByLabelText("Name"), " PA view");
    await user.click(screen.getByRole("button", { name: "Check" }));
    const diff = await within(line(1)).findByRole("table", { name: "Line 1: before and after" });
    const changed = diff.querySelectorAll('[data-changed="true"]');
    expect([...changed].map((r) => r.dataset.field)).toEqual(["name"]);
    expect(checks(api)[0].body.lines[0]).toEqual({ op: "SERVICE_UPDATE", code: "ZQ-XRAY", name: "Zqxray chest PA view", category: "INVESTIGATION", departmentCode: "RADIOLOGY", doctorPricing: false });

    await waitFor(() => expect(submitButton().disabled).toBe(false));
    await user.click(submitButton());
    await waitFor(() => expect(posts(api)).toHaveLength(1));
    await waitFor(() => expect(queryClient.getQueryState(billingKeys.serviceTariffs(XRAY.id)).isInvalidated).toBe(true));
  });

  it("a new panel: panel payer types only, and the cash fallback with its help text", async () => {
    const { api, user } = await openForm("/billing/catalogue/changes/new?op=PRICE_LIST_CREATE", { "POST /billing/catalogue-changes/check": ok([]) });
    const payer = within(line(1)).getByLabelText("Payer type");
    const options = within(payer).getAllByRole("option").map((o) => o.value);
    expect(options).toEqual(["", "CORPORATE", "INSURER", "TPA", "GOVT_SCHEME"]);
    expect(within(line(1)).queryByLabelText("Doctor-specific prices allowed")).toBeNull();
    const fallback = within(line(1)).getByLabelText("Use cash prices when this panel has none");
    expect(within(line(1)).getByText("Patients on this panel are then charged cash prices for services the panel has no price for")).toBeTruthy();

    await user.type(within(line(1)).getByLabelText("Code"), "zq-new");
    await user.type(within(line(1)).getByLabelText("Name"), "Zqnew panel");
    await user.selectOptions(payer, "TPA");
    await user.click(fallback);
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(checks(api)).toHaveLength(1));
    expect(checks(api)[0].body.lines[0]).toEqual({ op: "PRICE_LIST_CREATE", code: "ZQ-NEW", name: "Zqnew panel", payerType: "TPA", fallbackToCash: true });
  });

  it("changing what a line does shows only that op's fields", async () => {
    const { user } = await openForm();
    await user.type(within(line(1)).getByLabelText("Name"), "Zqsomething");
    await user.selectOptions(within(line(1)).getByLabelText("What this line does"), "SERVICE_DEACTIVATE");
    expect(within(line(1)).queryByLabelText("Name")).toBeNull();
    expect(within(line(1)).queryByLabelText("Category")).toBeNull();
    expect(within(line(1)).getByLabelText("Service")).toBeTruthy();
    await user.selectOptions(within(line(1)).getByLabelText("What this line does"), "SERVICE_CREATE");
    expect(within(line(1)).getByLabelText("Name").value).toBe(""); // not carried through a deactivation
  });

  it("deactivating a panel opened from the price lists starts with that panel", async () => {
    await openForm(`/billing/catalogue/changes/new?priceListId=${TPA.id}&op=PRICE_LIST_DEACTIVATE`);
    await waitFor(() => expect(within(line(1)).getByLabelText("Panel").value).toBe("ZQ-TPA"));
    expect(within(within(line(1)).getByLabelText("Panel")).queryByRole("option", { name: /^CASH/ })).toBeNull();
  });

  it("a service with prices in force: the problem beside the line, 'End its prices first' to the price form, focus on the line", async () => {
    const refused = {
      status: 200,
      body: {
        ok: false,
        lines: [],
        errors: [{ line: 1, row: null, field: "op", code: "prices_in_force", message: "End its prices first (a tariff change with END lines), then deactivate", count: 3 }],
        counts: { lines: 1, errors: 1 },
      },
    };
    const { user } = await openForm(`/billing/catalogue/changes/new?serviceId=${XRAY.id}&op=SERVICE_DEACTIVATE`, { "POST /billing/catalogue-changes/check": refused });
    await waitFor(() => expect(within(line(1)).getByLabelText("Service").value).toBe("ZQ-XRAY - Zqxray chest"));
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await within(line(1)).findByText(/End its prices first \(a tariff change/)).toBeTruthy();
    expect(within(line(1)).getByRole("link", { name: "End its prices first" }).getAttribute("href")).toBe(`/billing/changes/new?serviceId=${XRAY.id}&action=END`);
    await waitFor(() => expect(document.activeElement).toBe(within(line(1)).getByLabelText("What this line does")));
    expect(screen.getByText("Checked: 1 of 1 lines need attention.")).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
  });

  it("without tariff propose, prices in force are explained, not linked", async () => {
    const refused = { status: 200, body: { ok: false, lines: [], errors: [{ line: 1, field: "op", code: "prices_in_force", message: "End its prices first", count: 1 }], counts: { lines: 1, errors: 1 } } };
    const { user } = await openForm(`/billing/catalogue/changes/new?serviceId=${XRAY.id}&op=SERVICE_DEACTIVATE`, {
      "GET /auth/me": meWith([
        [READ, "all"],
        [CATALOGUE_PROPOSE, "all"],
      ]),
      "POST /billing/catalogue-changes/check": refused,
    });
    await waitFor(() => expect(within(line(1)).getByLabelText("Service").value).toMatch(/^ZQ-XRAY/));
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(await within(line(1)).findByText(/someone who proposes price changes must end them/)).toBeTruthy();
    expect(within(line(1)).queryByRole("link", { name: "End its prices first" })).toBeNull();
  });

  it("422 on submit: the waiting request is linked beside the line; network trouble then Retry sends the same key", async () => {
    const waiting = uuid("b9");
    const refused = json(422, {
      code: "catalogue_lines_invalid",
      title: "Some lines need attention",
      errors: [{ line: 1, row: null, field: "code", code: "change_pending", message: "Another change to this service is waiting for approval", approvalRequestId: waiting }],
    });
    const { api, user, router } = await openForm(undefined, {
      "POST /billing/catalogue-changes/check": ok([NEW_ECG]),
      "POST /billing/catalogue-changes": [refused, NETWORK_DOWN, CREATED],
    });
    await typeNewService(user);
    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    await user.click(submitButton());
    expect(await within(line(1)).findByRole("link", { name: "Open the waiting request" })).toBeTruthy();
    expect(within(line(1)).getByRole("link", { name: "Open the waiting request" }).getAttribute("href")).toBe(`/approvals/${waiting}`);
    await waitFor(() => expect(document.activeElement).toBe(within(line(1)).getByLabelText("Code")));

    await user.click(screen.getByRole("button", { name: "Check" }));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    await user.click(submitButton());
    const retry = await screen.findByRole("button", { name: "Retry" });
    await waitFor(() => expect(document.activeElement).toBe(retry));
    await user.click(retry);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/approvals/${REQUEST.id}`));
    const keys = posts(api).map((p) => p.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1); // one attempt, one key
  });

  it("the form's own errors show on Check and focus the first: a code the API would refuse", async () => {
    const { api, user } = await openForm();
    await user.type(within(line(1)).getByLabelText("Code"), "-bad");
    await user.click(screen.getByRole("button", { name: "Check" }));
    expect(within(line(1)).getByText(/A service code has 2 to 24 letters/)).toBeTruthy();
    expect(document.activeElement).toBe(within(line(1)).getByLabelText("Code"));
    expect(checks(api)).toHaveLength(0);
  });
});
