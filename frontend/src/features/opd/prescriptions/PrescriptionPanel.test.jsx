// @vitest-environment jsdom
// The Prescription panel on the consultation page: the allergy gate, search and
// add, Check in words, reasons that enable Sign and send, one Idempotency-Key,
// a refused duplicate, Cancel with a reason, Print, and the read-only card on
// the visit page. No price anywhere.
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { requestNonFormularyRequest } from "@his/shared/contracts/stores";
import { itemsAnswer, use } from "../../stores/masters-fixtures.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PATIENT_ID, UUID_V4, VISIT_ID, uuid, waitingVisit } from "../test-fixtures.js";

const DOCTOR = Object.freeze([
  "patients.patient.read",
  "patients.allergy.read",
  "patients.allergy.record",
  "opd.visit.read",
  "opd.consult.queue",
  "opd.consult.note",
  "opd.note.read",
  "opd.prescription.write",
  "opd.prescription.read",
  "pharmacy.formulary.read",
]);
const DIGEST = "a".repeat(64);
const REVIEWED = { id: uuid("r1"), visitId: VISIT_ID, reviewedAt: "2026-12-16T05:05:00.000Z", reviewedBy: { displayName: "Dr Zqone" }, listDigest: DIGEST };
const visit = waitingVisit({ status: "IN_CONSULTATION", version: 2 });
const AMOX = { id: uuid("d1"), code: "ZQ-AMOX", name: "Zq amoxicillin", genericName: "Zq amoxicillin", brandName: null, form: "CAPSULE", strength: "500 mg", doseUnit: "MG", defaultRoute: "ORAL", schedule: "H" };
const TITLE = "Zq amoxicillin 500 mg capsule";
const CHECK_PATH = `/opd/visits/${VISIT_ID}/prescriptions/check`;
const RX_PATH = `/opd/visits/${VISIT_ID}/prescriptions`;
const WARN = {
  ruleSet: { version: 1, status: "PROVISIONAL" },
  lines: [
    {
      index: 0,
      allergy: { match: true, substances: ["Penicillin"] },
      dose: { result: "OUT_OF_RANGE", rule: { minSingle: 250, maxSingle: 1000, maxDaily: 3000, unit: "MG" }, dailyDose: 4500 },
      duplicate: null,
    },
  ],
};
const CLEAN = { ruleSet: { version: 1, status: "PROVISIONAL" }, lines: [{ index: 0, allergy: { match: false, substances: [] }, dose: { result: "NO_RULE", rule: null, dailyDose: 1500 }, duplicate: null }] };
const signed = (over = {}) => ({
  id: uuid("p1"),
  version: 0,
  status: "SIGNED",
  signedAt: "2026-12-16T05:10:00.000Z",
  doctor: { fullName: "Dr Zqone Kxw" },
  cancelledAt: null,
  cancelReason: null,
  lines: [
    {
      item: { code: "ZQ-AMOX", name: "Zq amoxicillin", genericName: "Zq amoxicillin", strength: "500 mg", form: "CAPSULE" },
      dose: "500",
      doseUnit: "MG",
      route: "ORAL",
      frequency: "TDS",
      durationDays: 5,
      instructions: "after food",
      allergyCheck: "MATCH",
      allergyOverrideReason: "tolerated before",
      doseCheck: "NO_RULE",
      doseOverrideReason: null,
    },
  ],
  ...over,
});

function open({ review = REVIEWED, list = { visitId: VISIT_ID, prescriptions: [] }, routes = {}, codes = DOCTOR, path = `/opd/visits/${VISIT_ID}/consultation` } = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /opd/visits/${VISIT_ID}`]: { body: { visit } },
    [`GET /opd/visits/${VISIT_ID}/vitals`]: { body: { visit, sets: [] } },
    [`GET /patients/${PATIENT_ID}/allergies?visitId=${VISIT_ID}`]: { body: { patientId: PATIENT_ID, state: "NONE_KNOWN", allergies: [], listDigest: DIGEST, version: 1, review } },
    [`GET /opd/visits/${VISIT_ID}/note`]: { body: { visitId: VISIT_ID, mine: true, note: null } },
    [`GET ${RX_PATH}`]: { body: list },
    [`GET /pharmacy/items?q=amox&visitId=${VISIT_ID}`]: { body: { items: [AMOX] } },
    ...routes,
  });
  return { api, ...renderApp({ path }) };
}

async function addAmox(user, panel) {
  await user.type(within(panel).getByLabelText("Search the formulary"), "amox");
  await user.click(await within(panel).findByRole("button", { name: `Add ${TITLE}` }));
}

describe("PrescriptionPanel", () => {
  it("keeps Sign and send off until the allergy list is reviewed", async () => {
    const { user } = open({ review: null });
    const panel = await screen.findByLabelText("Prescription");
    await addAmox(user, panel);
    expect(within(panel).getByText(/Review the allergy list before prescribing/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Sign and send" }).hasAttribute("disabled")).toBe(true);
  });

  it("checks, asks for the reasons in words, then signs once with an Idempotency-Key and no price", async () => {
    const { user, api } = open({
      routes: {
        [`POST ${CHECK_PATH}`]: { body: WARN },
        [`POST ${RX_PATH}`]: { status: 201, body: signed() },
      },
    });
    const panel = await screen.findByLabelText("Prescription");
    expect(await within(panel).findByText("Nothing prescribed in this visit yet.")).toBeTruthy();
    await addAmox(user, panel);
    expect((within(panel).getByLabelText(`Unit for ${TITLE}`)).value).toBe("MG"); // from the item
    expect((within(panel).getByLabelText(`Route for ${TITLE}`)).value).toBe("ORAL");
    await user.type(within(panel).getByLabelText(`Dose for ${TITLE}`), "1500");
    await user.selectOptions(within(panel).getByLabelText(`Frequency for ${TITLE}`), "TDS");
    const sign = within(panel).getByRole("button", { name: "Sign and send" });
    await user.click(within(panel).getByRole("button", { name: "Check" }));
    expect(await within(panel).findByText("Enter 1 to 90 days")).toBeTruthy(); // days missing: nothing sent
    expect(api.to("POST", CHECK_PATH)).toHaveLength(0);
    await user.type(within(panel).getByLabelText(`Days for ${TITLE}`), "5");
    await user.click(within(panel).getByRole("button", { name: "Check" }));
    expect(await within(panel).findByText(/Allergy: matches Penicillin/)).toBeTruthy();
    expect(within(panel).getByText(/Dose above the range \(max 1000 mg\)/)).toBeTruthy();
    expect(within(panel).getByText("Provisional dose rules")).toBeTruthy();
    expect(api.to("POST", CHECK_PATH)[0].body).toEqual({
      lines: [{ itemId: AMOX.id, dose: 1500, doseUnit: "MG", route: "ORAL", frequency: "TDS", durationDays: 5 }],
    });
    expect(sign.hasAttribute("disabled")).toBe(true); // both reasons are missing
    await user.type(within(panel).getByLabelText(new RegExp(`Reason for the allergy match on ${TITLE}`)), "tolerated before");
    expect(sign.hasAttribute("disabled")).toBe(true);
    await user.type(within(panel).getByLabelText(new RegExp(`Reason for the dose outside the range on ${TITLE}`)), "severe infection");
    await waitFor(() => expect(sign.hasAttribute("disabled")).toBe(false));
    await user.click(sign);
    await waitFor(() => expect(api.to("POST", RX_PATH)).toHaveLength(1));
    const req = api.to("POST", RX_PATH)[0];
    expect(req.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(req.body.lines[0]).toMatchObject({ allergyOverrideReason: "tolerated before", doseOverrideReason: "severe infection" });
    expect(JSON.stringify(req.body)).not.toMatch(/paise|price|amount/i);
    expect(within(panel).queryByRole("list", { name: "Prescription lines to sign" })).toBeNull();
    expect(panel.textContent).not.toMatch(/₹/);
  });

  it("says no dose rule in words and signs without a reason; changing a line asks for Check again", async () => {
    const { user, api } = open({ routes: { [`POST ${CHECK_PATH}`]: { body: CLEAN }, [`POST ${RX_PATH}`]: { status: 201, body: signed() } } });
    const panel = await screen.findByLabelText("Prescription");
    await addAmox(user, panel);
    await user.type(within(panel).getByLabelText(`Dose for ${TITLE}`), "500");
    await user.type(within(panel).getByLabelText(`Days for ${TITLE}`), "5");
    await user.click(within(panel).getByRole("button", { name: "Check" }));
    expect(await within(panel).findByText("No dose rule")).toBeTruthy();
    expect(within(panel).getByText("Allergy: no match")).toBeTruthy();
    const sign = within(panel).getByRole("button", { name: "Sign and send" });
    await waitFor(() => expect(sign.hasAttribute("disabled")).toBe(false));
    await user.type(within(panel).getByLabelText(`Days for ${TITLE}`), "0");
    await waitFor(() => expect(sign.hasAttribute("disabled")).toBe(true)); // 50 days is valid: check is stale
    expect(within(panel).queryByText("No dose rule")).toBeNull();
    expect(api.to("POST", RX_PATH)).toHaveLength(0);
  });

  it("refuses a duplicate until the line is removed", async () => {
    const dup = { ...CLEAN, lines: [{ ...CLEAN.lines[0], duplicate: { generic: "Zq amoxicillin", where: "EARLIER_PRESCRIPTION" } }] };
    const { user } = open({ routes: { [`POST ${CHECK_PATH}`]: { body: dup } } });
    const panel = await screen.findByLabelText("Prescription");
    await addAmox(user, panel);
    await user.type(within(panel).getByLabelText(`Dose for ${TITLE}`), "500");
    await user.type(within(panel).getByLabelText(`Days for ${TITLE}`), "5");
    await user.click(within(panel).getByRole("button", { name: "Check" }));
    expect(await within(panel).findByText(/Already prescribed: Zq amoxicillin \(in an earlier prescription of this visit\)/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Sign and send" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(panel).getByRole("button", { name: "Remove" }));
    expect(within(panel).queryByRole("list", { name: "Prescription lines to sign" })).toBeNull();
  });

  it("says a refused sign in words (checks changed) and asks for Check again", async () => {
    const { user } = open({
      routes: { [`POST ${CHECK_PATH}`]: { body: CLEAN }, [`POST ${RX_PATH}`]: { status: 409, body: { code: "prescription_checks", title: "Checks" } } },
    });
    const panel = await screen.findByLabelText("Prescription");
    await addAmox(user, panel);
    await user.type(within(panel).getByLabelText(`Dose for ${TITLE}`), "500");
    await user.type(within(panel).getByLabelText(`Days for ${TITLE}`), "5");
    await user.click(within(panel).getByRole("button", { name: "Check" }));
    const sign = within(panel).getByRole("button", { name: "Sign and send" });
    await waitFor(() => expect(sign.hasAttribute("disabled")).toBe(false));
    await user.click(sign);
    expect(await within(panel).findByText(/the checks found a problem/)).toBeTruthy();
    expect(within(panel).getByText(/Select Check to run/)).toBeTruthy();
  });

  it("lists signed prescriptions with the lines in words, cancels one with a reason, and prints", async () => {
    const printSpy = vi.fn();
    window.print = printSpy;
    const rx = signed();
    let current = { visitId: VISIT_ID, prescriptions: [rx] };
    const { user, api } = open({
      list: current,
      routes: {
        [`GET ${RX_PATH}`]: () => ({ body: current }),
        [`POST /opd/prescriptions/${rx.id}/cancel`]: () => {
          current = { visitId: VISIT_ID, prescriptions: [{ ...rx, status: "CANCELLED", version: 1, cancelReason: "wrong drug" }] };
          return { body: {} };
        },
      },
    });
    const panel = await screen.findByLabelText("Prescription");
    expect(await within(panel).findByText(/Zq amoxicillin 500 mg capsule: 500 mg by mouth three times a day for 5 days/)).toBeTruthy();
    expect(within(panel).getByText(/Allergy match overridden: tolerated before/)).toBeTruthy();
    await user.click(within(panel).getByRole("button", { name: "Print" }));
    expect(printSpy).toHaveBeenCalled();
    await user.click(within(panel).getByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel prescription" }));
    expect(within(dialog).getByText("Say why the prescription is cancelled")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why is it cancelled/), "wrong drug");
    await user.click(within(dialog).getByRole("button", { name: "Cancel prescription" }));
    await waitFor(() => expect(api.to("POST", `/opd/prescriptions/${rx.id}/cancel`)).toHaveLength(1));
    expect(api.to("POST", `/opd/prescriptions/${rx.id}/cancel`)[0].body).toEqual({ reason: "wrong drug", version: 0 });
    expect(await within(panel).findByText(/Cancelled.*wrong drug/)).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Print" })).toBeNull();
  });

  it("is a read-only card on the visit page for the OPD nurse", async () => {
    open({
      path: `/opd/visits/${VISIT_ID}`,
      codes: ["patients.patient.read", "opd.visit.read", "opd.prescription.read"],
      list: { visitId: VISIT_ID, prescriptions: [signed()] },
    });
    const card = await screen.findByLabelText("Prescriptions");
    expect(await within(card).findByText(/500 mg by mouth three times a day for 5 days/)).toBeTruthy();
    expect(within(card).queryByLabelText("Search the formulary")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Print" })).toBeNull();
  });
});

describe("PrescriptionPanel, medicines outside the formulary (slice 29)", () => {
  const NF = { ...AMOX, id: uuid("d9"), code: "ZQ-NF", name: "Zq nonformulary", genericName: "Zq nonformulary", strength: "10 mg", form: "TABLET", nonFormularyApproved: true };

  it("marks this patient's approved non-formulary medicine in the search, sending only the visit's id", async () => {
    const { user, api } = open({ routes: { [`GET /pharmacy/items?q=amox&visitId=${VISIT_ID}`]: { body: { items: [AMOX, NF] } } } });
    const panel = await screen.findByLabelText("Prescription");
    await user.type(within(panel).getByLabelText("Search the formulary"), "amox");
    const rows = await within(panel).findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).queryByText("Non-formulary, approved")).toBeNull();
    expect(within(rows[1]).getByText("Non-formulary, approved")).toBeTruthy();
    expect(api.calls.some((c) => c.path.includes("pharmacy/items") && c.path.includes(`visitId=${VISIT_ID}`))).toBe(true);
  });

  it("offers Request non-formulary medicine only with the permission, and sends the request with the visit's id and one key", async () => {
    const answerUse = use({ encounter: { kind: "VISIT", id: VISIT_ID } });
    const { user, api } = open({
      codes: [...DOCTOR, "pharmacy.non_formulary.request"],
      routes: {
        "GET /pharmacy/non-formulary/items?q=zq": { body: itemsAnswer([{ id: uuid("e9"), code: "ZQ-NF1", name: "Zq Notinformulary", kind: "DRUG", essential: false, inFormulary: false, unitWord: "tablet" }]) },
        "POST /pharmacy/non-formulary": { status: 201, body: { use: answerUse, approvalRequest: { id: uuid("a9") } } },
      },
    });
    const panel = await screen.findByLabelText("Prescription");
    await user.click(await within(panel).findByRole("button", { name: "Request non-formulary medicine" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Choose the medicine")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/^Medicine/), "zq");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Zq Notinformulary (ZQ-NF1)" }));
    await user.type(within(dialog).getByLabelText(/Why this medicine is needed/), "short");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText("Say why this medicine is needed (at least 10 characters)")).toBeTruthy();
    expect(api.to("POST", "/pharmacy/non-formulary")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why this medicine is needed/), " the formulary ones cause a rash");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(api.to("POST", "/pharmacy/non-formulary")).toHaveLength(1));
    const [call] = api.to("POST", "/pharmacy/non-formulary");
    expect(requestNonFormularyRequest.parse(call.body)).toEqual({ itemId: uuid("e9"), encounter: { kind: "VISIT", id: VISIT_ID }, reason: "short the formulary ones cause a rash" });
    expect(call.headers["Idempotency-Key"] ?? call.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(await within(panel).findByText(/sent to the medical superintendent/)).toBeTruthy();
  });

  it("says in words when the medicine is already in the formulary", async () => {
    const { user } = open({
      codes: [...DOCTOR, "pharmacy.non_formulary.request"],
      routes: {
        "GET /pharmacy/non-formulary/items?q=zq": { body: itemsAnswer([{ id: uuid("e9"), code: "ZQ-NF1", name: "Zq Notinformulary", kind: "DRUG", essential: false, inFormulary: false, unitWord: "tablet" }]) },
        "POST /pharmacy/non-formulary": { status: 409, body: { code: "non_formulary_not_needed", title: "Not needed" } },
      },
    });
    const panel = await screen.findByLabelText("Prescription");
    await user.click(await within(panel).findByRole("button", { name: "Request non-formulary medicine" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Medicine/), "zq");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Zq Notinformulary (ZQ-NF1)" }));
    await user.type(within(dialog).getByLabelText(/Why this medicine is needed/), "needed because of a rash");
    await user.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await within(dialog).findByText(/in the formulary: no request is needed/)).toBeTruthy();
  });

  it("shows no request button without the permission", async () => {
    open();
    const panel = await screen.findByLabelText("Prescription");
    await within(panel).findByLabelText("Search the formulary");
    expect(within(panel).queryByRole("button", { name: "Request non-formulary medicine" })).toBeNull();
  });
});
