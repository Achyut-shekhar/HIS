// @vitest-environment jsdom
// What an approver reads before deciding a masters change (the three Review screens, mounted in the real
// approval page): every changed field old against new and highlighted, a per-parameter table of bands for
// lab ranges, the dose rule merge, the warnings that approving would now be refused, and the decided
// request's "current" wording. The detail is shaped as the contract says: { note, change } and the annotation
// { subject, stale, existsNow, before }.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { approvalSummary, HASH } from "../../features/billing/test-fixtures.js";
import { me, mockApi, renderApp } from "../../test/render.jsx";
import { doseRuleSet, GENERIC_ID, labDefinition, LAB_DEFINITION_ID, rule, studyDefinition, STUDY_DEFINITION_ID, uuid } from "./test-fixtures.js";

const ID = uuid("a1");
const annotation = (over = {}) => ({ subject: { label: "Zq", code: null }, stale: false, existsNow: false, before: null, ...over });

async function openReview(kind, title, detail, { status = "PENDING", code = "pharmacy.master.approve" } = {}) {
  mockApi({
    "GET /auth/me": me([code]),
    "GET /approvals/inbox": { body: { data: [], total: 0 } },
    [`GET /approvals/${ID}`]: { body: { request: { ...approvalSummary({ id: ID, kind, title, status }), payloadHash: HASH, detail } } },
  });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: title });
  return app;
}
const changed = (table) => within(table).getAllByRole("row").filter((r) => r.dataset.changed === "true");

describe("FormularyChangeReview", () => {
  it("ITEM_UPDATE: old against new for the fields that can change, the changed ones highlighted; the fixed ones are not", async () => {
    await openReview("pharmacy.formulary_change", "Formulary change", {
      note: "Brand changed",
      change: { op: "ITEM_UPDATE", itemId: uuid("92"), brandName: "Zqnew", defaultRoute: "ORAL", schedule: "H", inFormulary: true, active: true },
      ...annotation({ subject: { label: "Zq paracetamol 500 mg", code: "ZQ-PCM500" }, before: { code: "ZQ-PCM500", genericName: "Zq paracetamol", brandName: "Zqcalpol", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true, active: true } }),
    });
    const table = await screen.findByRole("table", { name: "Changes" });
    expect(screen.getByText("Brand changed")).toBeTruthy();
    expect(changed(table).map((r) => r.cells[0].textContent)).toEqual(["Brand name", "Schedule"]);
    const schedule = changed(table)[1];
    expect(schedule.cells[1].textContent).toBe("None");
    expect(schedule.cells[2].textContent).toContain("Schedule H");
    expect(within(table).getAllByText("ZQ-PCM500 Zq paracetamol")).toHaveLength(2); // fixed: the same before and after, not highlighted
  });

  it("ITEM_CREATE with a new generic shows every field and the generic's allergy terms (no before column)", async () => {
    await openReview("pharmacy.formulary_change", "Formulary change", {
      note: null,
      change: { op: "ITEM_CREATE", code: "ZQ-CTZ10", genericId: null, newGeneric: { name: "Zq cetirizine", allergyTerms: ["cetirizine", "hydroxyzine"] }, form: "TABLET", strength: "10 mg", doseUnit: "MG", brandName: null, defaultRoute: "ORAL", schedule: "NONE", inFormulary: true },
      ...annotation({ subject: { label: "Zq cetirizine 10 mg tablet", code: "ZQ-CTZ10" } }),
    });
    const table = await screen.findByRole("table", { name: "Changes" });
    expect(within(table).queryByText("Before")).toBeNull();
    expect(within(table).getByText("Zq cetirizine (a new generic)")).toBeTruthy();
    expect(within(table).getByText("cetirizine, hydroxyzine")).toBeTruthy();
    expect(within(table).getByText("10 mg")).toBeTruthy();
  });

  it("DOSE_RULES: merges the changes into the base version's rules as the server does, rule by rule", async () => {
    const base = doseRuleSet();
    await openReview("pharmacy.formulary_change", "Formulary change", {
      note: null,
      change: {
        op: "DOSE_RULES",
        baseVersion: 1,
        changes: [
          { op: "SET", ...{ genericId: GENERIC_ID, route: "ORAL", doseUnit: "MG", minSingle: "250", maxSingle: "1000", maxDaily: "3000" } },
          { op: "REMOVE", genericId: uuid("94"), route: "ORAL", doseUnit: "MG" },
        ],
      },
      ...annotation({ subject: { label: "Dose rules", code: null }, before: { version: 1, status: "PROVISIONAL", rules: base.rules } }),
    });
    const table = await screen.findByRole("table", { name: "Dose rule changes" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Zq paracetamol, Oral, mg");
    expect(rows[0].cells[1].textContent).toBe("250 to 1000 per dose, 4000 per day");
    expect(rows[0].cells[2].textContent).toBe("250 to 1000 per dose, 3000 per day");
    expect(rows[1].cells[2].textContent).toBe("Removed");
    expect(screen.getByText("2 rules after the change, written as the next version.")).toBeTruthy();
  });

  it("DOSE_RULES with no change says it approves the base version as it is", async () => {
    await openReview("pharmacy.formulary_change", "Formulary change", {
      note: "Approve as they are",
      change: { op: "DOSE_RULES", baseVersion: 1, changes: [] },
      ...annotation({ before: { version: 1, status: "PROVISIONAL", rules: doseRuleSet().rules } }),
    });
    expect(await screen.findByText(/No rule is changed\. Approving makes version 1 \(3 rules\) the new approved version as it is/)).toBeTruthy();
  });

  it("DOSE_RULES that would break a rule shows what the server would refuse", async () => {
    await openReview("pharmacy.formulary_change", "Formulary change", {
      note: null,
      change: { op: "DOSE_RULES", baseVersion: 1, changes: [{ op: "REMOVE", genericId: uuid("99"), route: "ORAL", doseUnit: "MG" }] },
      ...annotation({ before: { version: 1, status: "APPROVED", rules: [rule()] } }),
    });
    expect(await screen.findByText("Approving would be refused")).toBeTruthy();
    expect(screen.getByText(/There is no such rule to remove/)).toBeTruthy();
  });

  it("warns that approving would be refused when the base version is no longer current, and when a decided request is read", async () => {
    const detail = { note: null, change: { op: "VENDOR_UPDATE", vendorId: uuid("93"), active: false }, ...annotation({ stale: true, before: { name: "Zq Vendor", active: true } }) };
    const pendingView = await openReview("pharmacy.formulary_change", "Formulary change", detail);
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
    pendingView.unmount();
    await openReview("pharmacy.formulary_change", "Formulary change", detail, { status: "APPROVED" });
    expect(await screen.findByText("This request is decided")).toBeTruthy();
    expect(screen.queryByText("Approving would now be refused")).toBeNull();
  });

  it("reads the annotation under `annotation` as well as beside the change", async () => {
    await openReview("pharmacy.formulary_change", "Formulary change", {
      note: null,
      change: { op: "VENDOR_UPDATE", vendorId: uuid("93"), active: false },
      annotation: annotation({ existsNow: true, subject: { label: "Zq Vendor", code: null }, before: { name: "Zq Vendor", active: true } }),
    });
    expect(await screen.findByText("Zq Vendor", { selector: "p" })).toBeTruthy();
    expect(screen.getByText("What this creates now exists", { exact: false })).toBeTruthy();
  });
});

describe("TestSetupChangeReview", () => {
  const before = (d = labDefinition()) => ({ version: 1, status: "PROVISIONAL", parameters: d.parameters, ranges: d.currentSet.ranges, rules: d.currentSet.rules });

  it("RANGE_SET: a table of each parameter's bands and limits, old and new, the changed parameter highlighted", async () => {
    const d = labDefinition({ parameters: [...labDefinition().parameters, { code: "HBA", name: "HbA1c", unit: "%", kind: "NUMERIC", decimals: 1, position: 2 }] });
    const b = before(d);
    b.ranges = [...b.ranges, { parameterCode: "HBA", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "4", high: "5.6" }];
    await openReview("lab.test_setup_change", "Lab test setup", {
      note: "Per the new method sheet",
      change: { op: "RANGE_SET", definitionId: LAB_DEFINITION_ID, baseVersion: 1, ranges: [{ ...b.ranges[0], high: "99" }, b.ranges[1]], rules: b.rules },
      ...annotation({ subject: { label: "Zq fasting glucose", code: "ZQ-FBG" }, before: b }),
    }, { code: "lab.master.approve" });
    const table = await screen.findByRole("table", { name: "Ranges by parameter" });
    const glu = table.querySelector('[data-parameter="GLU"]');
    const hba = table.querySelector('[data-parameter="HBA"]');
    expect(glu.dataset.changed).toBe("true");
    expect(hba.dataset.changed).toBe("false");
    expect(glu.cells[1].textContent).toContain("Any, All ages: 70 to 100");
    expect(glu.cells[2].textContent).toContain("Any, All ages: 70 to 99");
    expect(glu.cells[2].textContent).toContain("Critical low 40; critical high 500");
    expect(screen.getByText("Per the new method sheet")).toBeTruthy();
    expect(screen.getByText(/Written from version 1 \(provisional\)\./)).toBeTruthy();
  });

  it("RANGE_SET with the current values says it approves them as they are", async () => {
    const b = before();
    await openReview("lab.test_setup_change", "Lab test setup", {
      note: "Approve as they are",
      change: { op: "RANGE_SET", definitionId: LAB_DEFINITION_ID, baseVersion: 1, ranges: b.ranges, rules: b.rules },
      ...annotation({ before: b }),
    }, { code: "lab.master.approve" });
    expect(await screen.findByText(/Nothing is changed: approving makes these ranges the approved version as they are\./)).toBeTruthy();
  });

  it("DEFINITION_CREATE: container, who releases, the parameters, and the proposed bands (a text parameter says so)", async () => {
    await openReview("lab.test_setup_change", "Lab test setup", {
      note: null,
      change: {
        op: "DEFINITION_CREATE",
        serviceId: uuid("a3"),
        container: "PLAIN",
        needsPathologist: true,
        parameters: [{ code: "VITD", name: "Vitamin D", unit: "ng/mL", kind: "NUMERIC", decimals: 1 }, { code: "NOTE", name: "Comment", unit: null, kind: "TEXT", decimals: 0 }],
        ranges: [{ parameterCode: "VITD", sex: "ANY", ageMinDays: 0, ageMaxDays: null, low: "30", high: "100" }],
        rules: [{ parameterCode: "VITD", criticalLow: "10", criticalHigh: null, deltaKind: null, deltaThreshold: null, deltaWindowDays: null }],
      },
      ...annotation({ subject: { label: "Zq vitamin D", code: "ZQ-VITD" } }),
    }, { code: "lab.master.approve" });
    const table = await screen.findByRole("table", { name: "Ranges by parameter" });
    expect(within(table).getByText("Any, All ages: 30 to 100")).toBeTruthy();
    expect(within(table).getByText("Critical low 10")).toBeTruthy();
    expect(within(table).getByText("Text result")).toBeTruthy();
    expect(screen.getByText("Plain / serum (red)")).toBeTruthy();
  });

  it("DEFINITION_UPDATE: pathologist release before and after", async () => {
    await openReview("lab.test_setup_change", "Lab test setup", { note: null, change: { op: "DEFINITION_UPDATE", definitionId: LAB_DEFINITION_ID, needsPathologist: true }, ...annotation({ before: { needsPathologist: false } }) }, { code: "lab.master.approve" });
    const table = await screen.findByRole("table", { name: "Changes" });
    expect(changed(table)).toHaveLength(1);
    expect(changed(table)[0].cells[1].textContent).toBe("No");
  });
});

describe("StudySetupChangeReview", () => {
  const current = studyDefinition().currentVersion;
  it("VERSION: old against new, field by field, with the template text kept in full", async () => {
    await openReview("radiology.study_setup_change", "Imaging study setup", {
      note: "Slower machine",
      change: { op: "VERSION", definitionId: STUDY_DEFINITION_ID, baseVersion: 1, slotMinutes: 15, usesContrast: false, preparation: current.preparation, templateTechnique: current.templateTechnique, templateFindings: "Lungs are clear.\nNo effusion.", templateImpression: current.templateImpression },
      ...annotation({ subject: { label: "Zq X-ray chest", code: "ZQ-XCHEST" }, before: current }),
    }, { code: "radiology.master.approve" });
    const table = await screen.findByRole("table", { name: "Changes" });
    expect(changed(table).map((r) => r.cells[0].textContent)).toEqual(["Slot length", "Template: Findings"]);
    expect(changed(table)[0].cells[1].textContent).toBe("10 min");
    expect(changed(table)[0].cells[2].textContent).toContain("15 min");
    expect(changed(table)[1].cells[2].textContent).toContain("No effusion.");
    expect(screen.getByText(/The modality never changes/)).toBeTruthy();
  });

  it("DEFINITION_CREATE shows the modality and every field", async () => {
    await openReview("radiology.study_setup_change", "Imaging study setup", {
      note: null,
      change: { op: "DEFINITION_CREATE", serviceId: uuid("c3"), modality: "ULTRASOUND", slotMinutes: 20, usesContrast: false, preparation: null, templateTechnique: "", templateFindings: "", templateImpression: "Normal" },
      ...annotation({ subject: { label: "Zq ultrasound abdomen", code: "ZQ-USABD" } }),
    }, { code: "radiology.master.approve" });
    const table = await screen.findByRole("table", { name: "Changes" });
    expect(within(table).getByText("Ultrasound")).toBeTruthy();
    expect(within(table).getByText("20 min")).toBeTruthy();
    expect(within(table).getByText("Normal")).toBeTruthy();
  });
});

describe("Approving a masters request", () => {
  const detail = { note: null, change: { op: "VENDOR_UPDATE", vendorId: uuid("93"), active: false }, ...annotation({ before: { name: "Zq Vendor", active: true } }) };
  const OK = new Response(null, { status: 204 });
  const REAUTH = new Response(JSON.stringify({ code: "reauth_required", title: "Confirm it is you" }), { status: 403, headers: { "content-type": "application/problem+json" } });
  const request = (status = "PENDING") => ({ ...approvalSummary({ id: ID, kind: "pharmacy.formulary_change", title: "Formulary change", status }), payloadHash: HASH, detail });

  it("asks for the password again (recent re-authentication) and sends the same approval once more", async () => {
    const api = mockApi({
      "GET /auth/me": me(["pharmacy.master.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${ID}`]: [{ body: { request: request() } }, { body: { request: request("APPROVED") } }],
      [`POST /approvals/${ID}/approve`]: [REAUTH, { body: { request: request("APPROVED"), result: null } }],
      "POST /auth/reauth": OK,
    });
    const { user } = renderApp({ path: `/approvals/${ID}` });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const reauth = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(reauth).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(reauth).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(api.to("POST", `/approvals/${ID}/approve`)).toHaveLength(2);
  });

  it("master_changed on approval says to reject and propose again, and offers Reject with a note", async () => {
    mockApi({
      "GET /auth/me": me(["pharmacy.master.approve"]),
      "GET /approvals/inbox": { body: { data: [], total: 0 } },
      [`GET /approvals/${ID}`]: { body: { request: request() } },
      [`POST /approvals/${ID}/approve`]: { status: 409, body: { code: "master_changed", title: "Changed" } },
    });
    const { user } = renderApp({ path: `/approvals/${ID}` });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText(/Another version was approved after this was written/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject with a note" })).toBeTruthy();
  });
});
