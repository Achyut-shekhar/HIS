// @vitest-environment jsdom
// Slice 22: the masters formulary form takes an item kind (Drug, Consumable, Implant); a consumable or an implant has a
// name and a unit word, no generic and no dose fields; the Review shows the kind. A drug's change is still checked
// against the shared contract (the contract's kind fields are the backend's, so the stock-only bodies are checked by shape).
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { formularyChangeRequest } from "@his/shared/contracts/masters";
import { approvalSummary, HASH } from "../../billing/test-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { item, PHARMACIST_MASTERS, uuid } from "../../../shared/masters/test-fixtures.js";
import { itemCreate, itemUpdate, itemTitle } from "./formulary-form.js";

const PLATE = { id: uuid("a5"), kind: "IMPLANT", code: "ZQ-PLATE8", name: "Zq locking plate 8-hole", brandName: "Zq locking plate 8-hole", unitWord: "piece", serialTracked: true, genericId: null, genericName: null, strength: null, form: null, doseUnit: null, defaultRoute: null, schedule: null, inFormulary: true, active: true, pending: [] };
const SUTURE = { ...PLATE, id: uuid("a6"), kind: "CONSUMABLE", code: "ZQ-SUT20", name: "Zq absorbable suture", brandName: "Zq absorbable suture", unitWord: "pack", serialTracked: false };
const OK = { status: 201, body: { requestId: uuid("e1"), status: "PENDING" } };

function open(routes = {}) {
  const api = mockApi({
    "GET /auth/me": me(PHARMACIST_MASTERS),
    "POST /pharmacy/masters/formulary/search": { body: { items: [item(), PLATE, SUTURE], generics: [], nextCursor: null } },
    "POST /pharmacy/masters/changes/check": { body: { ok: true } },
    "POST /pharmacy/masters/changes": OK,
    ...routes,
  });
  return { api, ...renderApp({ path: "/pharmacy/formulary" }) };
}

describe("item bodies", () => {
  it("a drug body is unchanged (no kind), and still accepted by the contract", () => {
    const f = { kind: "DRUG", mode: "existing", generic: { id: uuid("01") }, newName: "", terms: "", code: "zq-new1", form: "TABLET", strength: "10 mg", doseUnit: "MG", brandName: "", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };
    const body = itemCreate(f);
    expect("kind" in body).toBe(false);
    expect(formularyChangeRequest.safeParse({ note: null, change: body }).success).toBe(true);
  });
  it("a consumable and an implant are STOCK_ITEM_CREATE / STOCK_ITEM_UPDATE bodies the shared contract accepts", () => {
    const base = { mode: "existing", generic: null, newName: "", terms: "", code: " zq-plate8 ", form: "TABLET", strength: "", doseUnit: "MG", brandName: " Zq plate ", unitWord: "piece", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };
    const accepted = (change) => {
      const r = formularyChangeRequest.safeParse({ note: null, change });
      expect(r.success, JSON.stringify(r.error?.issues ?? [])).toBe(true);
    };
    expect(itemCreate({ ...base, kind: "IMPLANT" })).toEqual({ op: "STOCK_ITEM_CREATE", kind: "IMPLANT", code: "zq-plate8", name: "Zq plate", unitWord: "piece" });
    expect(itemCreate({ ...base, kind: "CONSUMABLE" })).toMatchObject({ op: "STOCK_ITEM_CREATE", kind: "CONSUMABLE" });
    accepted(itemCreate({ ...base, kind: "IMPLANT" }));
    accepted(itemCreate({ ...base, kind: "CONSUMABLE" }));
    const upd = itemUpdate(PLATE, { brandName: "Zq plate", active: false, defaultRoute: "ORAL" });
    expect(upd).toEqual({ op: "STOCK_ITEM_UPDATE", itemId: PLATE.id, name: "Zq plate", active: false });
    accepted(upd);
    expect(itemTitle(PLATE)).toBe("Zq locking plate 8-hole");
  });
});

describe("Formulary with consumables and implants", () => {
  it("lists the kind and the unit word, with serial tracking for an implant", async () => {
    open();
    const table = await screen.findByRole("table", { name: "Medicines" });
    expect(within(table).getByText("Zq locking plate 8-hole")).toBeTruthy();
    expect(within(table).getByText("piece, serial tracked")).toBeTruthy();
    expect(within(table).getByText("Consumable")).toBeTruthy();
    expect(within(table).getByText("Implant")).toBeTruthy();
    expect(within(table).getByText("Zq paracetamol 500 mg")).toBeTruthy();
  });

  it("proposes an implant: no generic, form, strength or dose unit fields; sends the kind and the unit word", async () => {
    const { api, user } = open();
    await user.click(await screen.findByRole("button", { name: "Propose a new medicine" }));
    let dialog = await screen.findByRole("dialog", { name: "Propose a new medicine" });
    await user.selectOptions(within(dialog).getByLabelText("Item kind"), "IMPLANT");
    dialog = await screen.findByRole("dialog", { name: "Propose a new implant" });
    for (const label of ["Strength", "Form", "Dose unit", "Schedule", "Default route"]) expect(within(dialog).queryByLabelText(label)).toBeNull();
    expect(within(dialog).queryByText("Existing generic")).toBeNull();
    expect(within(dialog).getByLabelText(/Serial number tracked/).checked).toBe(true);
    await user.type(within(dialog).getByLabelText("Item code"), "zq-plate8");
    await user.type(within(dialog).getByLabelText("Item name"), "Zq locking plate 8-hole");
    await user.type(within(dialog).getByLabelText("Unit word"), "piece");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await within(dialog).findByText("Sent for approval");
    expect(api.to("POST", "/pharmacy/masters/changes")[0].body.change).toEqual({ op: "STOCK_ITEM_CREATE", kind: "IMPLANT", code: "zq-plate8", name: "Zq locking plate 8-hole", unitWord: "piece" });
  });

  it("changing a consumable shows its fixed values and offers the name and Active only", async () => {
    const { api, user } = open();
    await user.click(await screen.findByRole("button", { name: "Propose a change to Zq absorbable suture" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Consumable, ZQ-SUT20, pack/)).toBeTruthy();
    expect(within(dialog).queryByLabelText("Schedule")).toBeNull();
    await user.click(within(dialog).getByLabelText("Active"));
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await within(dialog).findByText("Sent for approval");
    expect(api.to("POST", "/pharmacy/masters/changes")[0].body.change).toEqual({ op: "STOCK_ITEM_UPDATE", itemId: SUTURE.id, name: "Zq absorbable suture", active: false });
  });
});

describe("the Review shows the kind", () => {
  async function review(detail) {
    const ID = uuid("a1");
    mockApi({
      "GET /auth/me": me(["pharmacy.master.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${ID}`]: { body: { request: { ...approvalSummary({ id: ID, kind: "pharmacy.formulary_change", title: "Formulary change", status: "PENDING" }), payloadHash: HASH, detail } } },
    });
    renderApp({ path: `/approvals/${ID}` });
    return screen.findByRole("table", { name: "Changes" });
  }
  it("a new implant: kind, code, name, unit word and serial tracking; no generic or form rows", async () => {
    const table = await review({
      note: null,
      change: { op: "STOCK_ITEM_CREATE", kind: "IMPLANT", code: "ZQ-PLATE8", name: "Zq locking plate 8-hole", unitWord: "piece" },
      subject: { label: "Zq locking plate 8-hole", code: "ZQ-PLATE8" },
      stale: false,
      existsNow: false,
      before: null,
    });
    const labels = within(table).getAllByRole("row").map((r) => r.cells[0]?.textContent);
    expect(labels).toEqual(expect.arrayContaining(["Kind", "Code", "Item name", "Unit word"]));
    expect(labels).not.toContain("Generic");
    expect(labels).not.toContain("Form");
    expect(within(table).getByText("Implant")).toBeTruthy();
  });
  it("a change to a consumable: old against new name and Active", async () => {
    const table = await review({
      note: null,
      change: { op: "STOCK_ITEM_UPDATE", itemId: SUTURE.id, name: "Zq suture 2-0", active: true },
      subject: { label: "Zq absorbable suture", code: "ZQ-SUT20" },
      stale: false,
      existsNow: true,
      before: { code: "ZQ-SUT20", kind: "CONSUMABLE", name: "Zq absorbable suture", unitWord: "pack", active: true },
    });
    const changed = within(table).getAllByRole("row").filter((r) => r.dataset.changed === "true");
    expect(changed.map((r) => r.cells[0].textContent)).toEqual(["Item name"]);
    expect(within(table).getAllByText("Consumable").length).toBeGreaterThan(0);
  });
});

describe("the Review shows the essential setting (slice 29)", () => {
  async function review(detail) {
    const ID = uuid("a1");
    mockApi({
      "GET /auth/me": me(["pharmacy.master.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${ID}`]: { body: { request: { ...approvalSummary({ id: ID, kind: "pharmacy.formulary_change", title: "Formulary change", status: "PENDING" }), payloadHash: HASH, detail } } },
    });
    renderApp({ path: `/approvals/${ID}` });
    return screen.findByRole("table", { name: "Changes" });
  }
  const rowOf = (table, label) => within(table).getAllByRole("row").find((r) => r.cells[0]?.textContent === label);
  it("a new generic shows Essential; a request waiting from before (no value) leaves a change as it is", async () => {
    const created = await review({ note: null, change: { op: "GENERIC_CREATE", name: "Zq newgen", allergyTerms: [], highAlert: false, essential: true }, subject: { label: "Zq newgen" }, stale: false, existsNow: false, before: null });
    expect(rowOf(created, "Essential").cells[1].textContent).toBe("Yes");
  });
  it("a generic change from before slice 29 (essential absent) shows the setting unchanged", async () => {
    const before = { name: "Zq gen", allergyTerms: [], highAlert: false, essential: true, active: true };
    const old = await review({ note: null, change: { op: "GENERIC_UPDATE", genericId: uuid("b1"), allergyTerms: [], active: true }, subject: { label: "Zq gen" }, stale: false, existsNow: true, before });
    const same = rowOf(old, "Essential");
    expect(same.dataset.changed).not.toBe("true");
    expect(same.textContent).toContain("Yes");
  });
});
