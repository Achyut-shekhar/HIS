// @vitest-environment jsdom
// The pharmacy masters screens (slice 13): Formulary (medicines, generics, dose rules) and Vendors. A pharmacist
// proposes, a reader only reads; every proposal is a POST of { note, change } with an Idempotency-Key, checked first
// with the same body. The fakes answer exactly as the contracts say (shared/masters/test-fixtures.js).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { formularyChangeRequest } from "@his/shared/contracts/masters";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { doseRuleSet, generic, GENERIC_ID, item, pending, PHARMACIST_MASTERS, SUPERINTENDENT_MASTERS, UUID_V4, vendor, VENDOR_ID } from "../../../shared/masters/test-fixtures.js";

const ITEMS = { items: [item(), item({ id: "00000000-0000-4000-8000-000000000095", code: "ZQ-CTZ10", genericName: "Zq cetirizine", strength: "10 mg", brandName: null, pending: [pending()] })], generics: [], nextCursor: null };
const GENERICS = { items: [], generics: [generic(), generic({ id: "00000000-0000-4000-8000-000000000096", name: "Zq cefixime", allergyTerms: [] , itemCount: 1, activeItemCount: 0, active: false })], nextCursor: null };
const SENT = { status: 201, body: { requestId: "00000000-0000-4000-8000-0000000000e1", status: "PENDING" } };

function open(path, { codes = PHARMACIST_MASTERS, routes = {} } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    "POST /pharmacy/masters/formulary/search": (call) => ({ body: call.body.kind === "GENERICS" ? GENERICS : ITEMS }),
    "POST /pharmacy/masters/vendors/search": { body: { vendors: [vendor(), vendor({ id: "00000000-0000-4000-8000-000000000097", name: "Zq Old Supplier", gstin: null, active: false })], nextCursor: null } },
    "GET /pharmacy/masters/dose-rules": { body: { doseRules: doseRuleSet() } },
    "POST /pharmacy/masters/changes/check": { body: { ok: true } },
    "POST /pharmacy/masters/changes": SENT,
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}
const type = (user, label, text) => user.type(screen.getByLabelText(label), text);

describe("Formulary: medicines and generics", () => {
  it("lists medicines with schedule, state and a waiting change, and searches with a POST", async () => {
    const { api, user } = open("/pharmacy/formulary");
    const table = await screen.findByRole("table", { name: "Medicines" });
    expect(within(table).getByText("Zq paracetamol 500 mg")).toBeTruthy();
    expect(within(table).getByText("Zqcalpol")).toBeTruthy();
    expect(within(table).getAllByText("Waiting for approval").length).toBeGreaterThan(0);
    expect(within(table).getByText(/Zq cetirizine 10 mg tablet/)).toBeTruthy();
    expect(api.to("POST", "/pharmacy/masters/formulary/search")[0].body).toEqual({ kind: "ITEMS", includeInactive: false });
    await user.type(screen.getByLabelText("Medicine"), "para");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/masters/formulary/search").some((c) => c.body.q === "para")).toBe(true));
    await user.click(screen.getByLabelText("Show inactive"));
    await waitFor(() => expect(api.to("POST", "/pharmacy/masters/formulary/search").some((c) => c.body.includeInactive === true)).toBe(true));
  });

  it("the Generics tab shows allergy terms and how many medicines are active", async () => {
    const { user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    const table = await screen.findByRole("table", { name: "Generics" });
    expect(within(table).getByText("paracetamol, acetaminophen")).toBeTruthy();
    expect(within(table).getByText("2 active of 2")).toBeTruthy();
    expect(within(table).getByText("0 active of 1")).toBeTruthy();
  });

  it("a reader sees no propose buttons; a pharmacist does", async () => {
    const reader = open("/pharmacy/formulary", { codes: SUPERINTENDENT_MASTERS });
    await screen.findByRole("table", { name: "Medicines" });
    expect(screen.queryByRole("button", { name: "Propose a new medicine" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Propose a change/ })).toBeNull();
    reader.unmount();
    open("/pharmacy/formulary");
    expect(await screen.findByRole("button", { name: "Propose a new medicine" })).toBeTruthy();
  });

  it("proposes a new medicine with a new generic: Check, then Send with an Idempotency-Key; the body is what the contract accepts", async () => {
    const { api, user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("button", { name: "Propose a new medicine" }));
    const dialog = await screen.findByRole("dialog", { name: "Propose a new medicine" });
    await user.click(within(dialog).getByText("New generic"));
    await type(user, "New generic name", "Zq cetirizine");
    await type(user, "Allergy terms", "Cetirizine, hydroxyzine");
    await type(user, "Item code", "zq-ctz10");
    await type(user, "Strength", "10 mg");
    await type(user, "Note for the approver", "Seen in the OPD");
    await user.click(within(dialog).getByRole("button", { name: "Check" }));
    expect(await within(dialog).findByText("Checked: nothing is wrong with this change.")).toBeTruthy();
    const body = api.to("POST", "/pharmacy/masters/changes/check")[0].body;
    expect(body.change).toMatchObject({ op: "ITEM_CREATE", code: "zq-ctz10", genericId: null, newGeneric: { name: "Zq cetirizine", allergyTerms: ["cetirizine", "hydroxyzine"] }, strength: "10 mg", brandName: null });
    expect(body.note).toBe("Seen in the OPD");
    expect(formularyChangeRequest.safeParse(body).success).toBe(true);
    expect(api.to("POST", "/pharmacy/masters/changes")).toHaveLength(0); // Check saves nothing

    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Sent for approval")).toBeTruthy();
    const sent = api.to("POST", "/pharmacy/masters/changes");
    expect(sent).toHaveLength(1);
    expect(sent[0].headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(sent[0].body).toEqual(body);
    expect(JSON.stringify(sent[0].body)).not.toMatch(/price|status|version/i);
  });

  it("a refused Check shows the field at fault beside its field", async () => {
    const { user } = open("/pharmacy/formulary", {
      routes: { "POST /pharmacy/masters/changes/check": { status: 422, body: { code: "rule_violated", title: "Refused", errors: [{ path: "newGeneric.allergyTerms", code: "x", message: "A term has at least 4 letters" }] } } },
    });
    await user.click(await screen.findByRole("button", { name: "Propose a new medicine" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByText("New generic"));
    await type(user, "Allergy terms", "ab");
    await user.click(within(dialog).getByRole("button", { name: "Check" }));
    expect(await within(dialog).findByText("A term has at least 4 letters")).toBeTruthy();
    expect(within(dialog).getByText("Not sent: check the fields marked below.")).toBeTruthy();
  });

  it("Propose a change on a medicine starts from its values, shows the fixed ones as text and sends ITEM_UPDATE", async () => {
    const { api, user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("button", { name: "Propose a change to Zq paracetamol 500 mg" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/ZQ-PCM500, Zq paracetamol, 500 mg/)).toBeTruthy();
    expect(within(dialog).queryByLabelText("Strength")).toBeNull(); // fixed: not editable
    expect(within(dialog).getByLabelText("Brand name").value).toBe("Zqcalpol");
    await user.selectOptions(within(dialog).getByLabelText("Schedule"), "H1");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await within(dialog).findByText("Sent for approval");
    expect(api.to("POST", "/pharmacy/masters/changes")[0].body.change).toEqual({ op: "ITEM_UPDATE", itemId: item().id, brandName: "Zqcalpol", defaultRoute: "ORAL", schedule: "H1", inFormulary: true, active: true });
  });

  it("a generic with active medicines explains why it cannot be deactivated", async () => {
    const { user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    await user.click(await screen.findByRole("button", { name: "Propose a change to Zq paracetamol" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/cannot be deactivated: deactivate its medicines first/)).toBeTruthy();
  });

  it("not sure it was saved: says so and Send again reuses the same Idempotency-Key", async () => {
    const { api, user } = open("/pharmacy/formulary", {
      routes: { "POST /pharmacy/masters/changes": [{ status: 503, body: { code: "service_unavailable", title: "Busy" } }, SENT] },
    });
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    await user.click(await screen.findByRole("button", { name: "Propose a change to Zq paracetamol" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Not sure this was saved")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Send again" }));
    await within(dialog).findByText("Sent for approval");
    const keys = api.to("POST", "/pharmacy/masters/changes").map((c) => c.headers["Idempotency-Key"]);
    expect(new Set(keys).size).toBe(1);
  });
});

describe("Dose rules", () => {
  it("shows the version, the Provisional badge and the rules grouped by generic", async () => {
    const { user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("tab", { name: "Dose rules" }));
    expect(await screen.findByText("Dose rules, version 1")).toBeTruthy();
    expect(screen.getAllByText("Provisional").length).toBeGreaterThan(0);
    const table = screen.getByRole("table", { name: "Dose rules" });
    expect(within(table).getAllByText("Zq paracetamol")).toHaveLength(1); // the second rule of a generic leaves its cell empty
    expect(within(table).getByText("Zq cefixime")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Propose dose rule changes" })).toBeTruthy();
  });

  it("the form starts from the current rules; sent untouched it approves them as they are, with its base version", async () => {
    const { api, user } = open("/pharmacy/formulary/dose-rules/propose");
    expect(await screen.findByText("Nothing is changed: sending this asks for these rules to be approved as they are.")).toBeTruthy();
    expect(screen.getByLabelText("Largest daily dose for Zq paracetamol Oral mg").value).toBe("4000");
    expect(screen.getByLabelText("Note for the approver").value).toBe("Approve as they are");
    await user.click(screen.getByRole("button", { name: "Send for approval as they are" }));
    await screen.findByText("Sent for approval");
    const body = api.to("POST", "/pharmacy/masters/changes")[0].body;
    expect(body).toEqual({ note: "Approve as they are", change: { op: "DOSE_RULES", baseVersion: 1, changes: [] } });
    expect(formularyChangeRequest.safeParse(body).success).toBe(true);
  });

  it("sends SET for an edited dose and REMOVE for a removed rule, and nothing for the rest", async () => {
    const { api, user } = open("/pharmacy/formulary/dose-rules/propose");
    const daily = await screen.findByLabelText("Largest daily dose for Zq paracetamol Oral mg");
    await user.clear(daily);
    await user.type(daily, "3000");
    await user.click(screen.getByLabelText("Remove Zq cefixime Oral mg"));
    expect(await screen.findByText("2 changes to send.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send changes for approval" }));
    await screen.findByText("Sent for approval");
    expect(api.to("POST", "/pharmacy/masters/changes")[0].body.change.changes).toEqual([
      { op: "SET", genericId: GENERIC_ID, route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "1000", maxDaily: "3000" },
      { op: "REMOVE", genericId: "00000000-0000-4000-8000-000000000094", route: "ORAL", doseUnit: "MG" },
    ]);
  });

  it("refuses an impossible dose before sending, in the server's words, and keeps Send off", async () => {
    const { api, user } = open("/pharmacy/formulary/dose-rules/propose");
    const max = await screen.findByLabelText("Largest single dose for Zq paracetamol Oral mg");
    await user.clear(max);
    await user.type(max, "100");
    expect(await screen.findByText("Zq paracetamol Oral mg: The smallest single dose is above the largest")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send changes for approval" }).disabled).toBe(true);
    expect(api.to("POST", "/pharmacy/masters/changes")).toHaveLength(0);
  });

  it("a user without the propose grant cannot open the form", async () => {
    open("/pharmacy/formulary/dose-rules/propose", { codes: SUPERINTENDENT_MASTERS });
    expect(await screen.findByText(/You do not have access/)).toBeTruthy();
  });
});

describe("Vendors", () => {
  it("lists vendors with GSTIN and state; Propose a vendor sends VENDOR_CREATE; Propose a change sends VENDOR_UPDATE", async () => {
    const { api, user } = open("/pharmacy/vendors");
    const table = await screen.findByRole("table", { name: "Vendors" });
    expect(within(table).getByText("05ABCDE1234F1Z5")).toBeTruthy();
    expect(within(table).getByText("Inactive")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Propose a vendor" }));
    let dialog = await screen.findByRole("dialog", { name: "Propose a vendor" });
    await type(user, "Vendor name", "Zq New Supplier");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await within(dialog).findByText("Sent for approval");
    expect(api.to("POST", "/pharmacy/masters/changes")[0].body.change).toEqual({ op: "VENDOR_CREATE", name: "Zq New Supplier", gstin: null });
    await user.click(within(dialog).getByRole("button", { name: "Close" }));

    await user.click(screen.getByRole("button", { name: "Propose a change to Zq Medical Distributors" }));
    dialog = await screen.findByRole("dialog", { name: "Propose a change: Zq Medical Distributors" });
    await user.click(within(dialog).getByLabelText("Active"));
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await within(dialog).findByText("Sent for approval");
    expect(api.to("POST", "/pharmacy/masters/changes")[1].body.change).toEqual({ op: "VENDOR_UPDATE", vendorId: VENDOR_ID, active: false });
  });
});

describe("Formulary: the high-alert setting (slice 20)", () => {
  it("the Generics tab marks a high-alert generic", async () => {
    const list = { items: [], generics: [generic({ highAlert: true }), generic({ id: "00000000-0000-4000-8000-000000000098", name: "Zq plain", highAlert: false })], nextCursor: null };
    const { user } = open("/pharmacy/formulary", { routes: { "POST /pharmacy/masters/formulary/search": { body: list } } });
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    const table = await screen.findByRole("table", { name: "Generics" });
    expect(within(table).getAllByText("High alert").length).toBe(2); // the column heading and one badge
  });

  it("a change to a generic can turn High alert on, and sends it", async () => {
    const { api, user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    await user.click((await screen.findAllByRole("button", { name: "Propose a change to Zq paracetamol" }))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("High alert"));
    await user.type(screen.getByLabelText("Note for the approver"), "Needs two checks");
    await user.click(within(dialog).getByRole("button", { name: "Check" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/masters/changes/check")).toHaveLength(1));
    expect(api.to("POST", "/pharmacy/masters/changes/check")[0].body.change).toMatchObject({ op: "GENERIC_UPDATE", highAlert: true });
  });
});

describe("Formulary: the essential list (slice 29)", () => {
  it("the Generics tab marks an essential generic with an Essential badge", async () => {
    const list = { items: [], generics: [generic({ essential: true }), generic({ id: "00000000-0000-4000-8000-000000000097", name: "Zq plain two", essential: false })], nextCursor: null };
    const { user } = open("/pharmacy/formulary", { routes: { "POST /pharmacy/masters/formulary/search": { body: list } } });
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    const table = await screen.findByRole("table", { name: "Generics" });
    expect(within(table).getAllByText("Essential").length).toBe(2); // the column heading and one badge
  });

  it("a change to a generic can turn Essential on, and sends it", async () => {
    const { api, user } = open("/pharmacy/formulary");
    await user.click(await screen.findByRole("tab", { name: "Generics" }));
    await user.click((await screen.findAllByRole("button", { name: "Propose a change to Zq paracetamol" }))[0]);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("Essential"));
    await user.type(screen.getByLabelText("Note for the approver"), "On the national list");
    await user.click(within(dialog).getByRole("button", { name: "Check" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/masters/changes/check")).toHaveLength(1));
    expect(api.to("POST", "/pharmacy/masters/changes/check")[0].body.change).toMatchObject({ op: "GENERIC_UPDATE", essential: true });
  });
});
