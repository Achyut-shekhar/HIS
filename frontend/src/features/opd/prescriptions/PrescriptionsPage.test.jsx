// @vitest-environment jsdom
// The pharmacist's Prescriptions page: today's signed prescriptions, one opened
// to read its lines; the navigation entry follows the permissions.
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { PATIENT_ID, UHID, VISIT_ID, uuid } from "../test-fixtures.js";

const PHARMACIST = ["opd.prescription.read", "pharmacy.formulary.read"];
const ROW = { id: uuid("p1"), visitId: VISIT_ID, signedAt: "2026-12-16T05:10:00.000Z", patient: { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj", ageText: "40 y", sex: "FEMALE" }, doctor: { fullName: "Dr Zqone Kxw" }, lineCount: 1 };
const FULL = {
  id: ROW.id,
  version: 0,
  status: "SIGNED",
  signedAt: ROW.signedAt,
  doctor: ROW.doctor,
  cancelledAt: null,
  cancelReason: null,
  lines: [
    {
      item: { code: "ZQ-PCM", name: "Zq paracetamol", genericName: "Zq paracetamol", strength: "500 mg", form: "TABLET" },
      dose: "1",
      doseUnit: "TABLET",
      route: "ORAL",
      frequency: "TDS",
      durationDays: 3,
      instructions: "",
      allergyCheck: "NONE",
      allergyOverrideReason: null,
      doseCheck: "IN_RANGE",
      doseOverrideReason: null,
    },
  ],
};

describe("Prescriptions page", () => {
  it("lists today's prescriptions and opens one read-only", async () => {
    mockApi({
      "GET /auth/me": me(PHARMACIST),
      "GET /opd/prescriptions/today": { body: { prescriptions: [ROW] } },
      [`GET /opd/visits/${VISIT_ID}/prescriptions`]: { body: { visitId: VISIT_ID, prescriptions: [FULL] } },
    });
    const { user } = renderApp({ path: "/pharmacy/prescriptions" });
    const table = await screen.findByRole("table", { name: "Today's prescriptions" });
    expect(within(table).getByText("Qwertyu Asdfghj")).toBeTruthy();
    expect(within(table).getByText("Dr Zqone Kxw")).toBeTruthy();
    await user.click(within(table).getByRole("button", { name: "Open prescription of Qwertyu Asdfghj" }));
    const detail = await screen.findByLabelText("Prescription lines");
    expect(await within(detail).findByText("Zq paracetamol 500 mg tablet: 1 tablet by mouth three times a day for 3 days")).toBeTruthy();
    expect(within(detail).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("offers Dispense only with pharmacy.dispense, linking to the dispense form", async () => {
    mockApi({ "GET /auth/me": me([...PHARMACIST, "pharmacy.dispense"]), "GET /opd/prescriptions/today": { body: { prescriptions: [ROW] } } });
    renderApp({ path: "/pharmacy/prescriptions" });
    const link = await screen.findByRole("link", { name: "Dispense prescription of Qwertyu Asdfghj" });
    expect(link.getAttribute("href")).toBe(`/pharmacy/prescriptions/${ROW.id}/dispense`);
  });

  it("offers no Dispense without pharmacy.dispense", async () => {
    mockApi({ "GET /auth/me": me(PHARMACIST), "GET /opd/prescriptions/today": { body: { prescriptions: [ROW] } } });
    renderApp({ path: "/pharmacy/prescriptions" });
    await screen.findByRole("table", { name: "Today's prescriptions" });
    expect(screen.queryByRole("link", { name: /^Dispense prescription/ })).toBeNull();
  });

  it("says when nothing is signed today", async () => {
    mockApi({ "GET /auth/me": me(PHARMACIST), "GET /opd/prescriptions/today": { body: { prescriptions: [] } } });
    renderApp({ path: "/pharmacy/prescriptions" });
    expect(await screen.findByText("No prescription has been signed today yet.")).toBeTruthy();
  });

  it("is in the navigation for the pharmacist only", async () => {
    mockApi({ "GET /auth/me": me(PHARMACIST), "GET /opd/prescriptions/today": { body: { prescriptions: [] } } });
    renderApp({ path: "/" });
    expect((await screen.findAllByRole("link", { name: /Prescriptions/ })).length).toBeGreaterThan(0);
  });

  it("is not offered without the permission", async () => {
    mockApi({ "GET /auth/me": me(["opd.visit.read"]) });
    renderApp({ path: "/" });
    await screen.findAllByText("Home");
    expect(screen.queryByRole("link", { name: /Prescriptions/ })).toBeNull();
  });
});
