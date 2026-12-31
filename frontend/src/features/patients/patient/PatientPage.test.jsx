// @vitest-environment jsdom
// One patient's page: the banner, the details, E for Edit, and the not-found
// and merged states.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { hospitalDate } from "@his/shared/dates";
import { formatUhid } from "@his/shared/uhid";
import { formatAge } from "../format.js";
import { detail, summary, uuid } from "../test-fixtures.js";
import { json, me, mockApi, renderApp, FRONT_OFFICE } from "../../../test/render.jsx";

const ID = uuid(61);
const PATIENT = detail({ id: ID, identifiers: [{ id: uuid(62), kind: "LEGACY_MRN", value: "OPD42" }] });

async function openPage(patient = PATIENT, { codes = FRONT_OFFICE, path = `/patients/${patient.id}` } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [`GET /patients/${patient.id}`]: { body: { patient } } });
  const app = renderApp({ path });
  return { api, ...app };
}

describe("PatientPage", () => {
  it("shows the banner and the details; E opens Edit", async () => {
    const { user, router, api } = await openPage();
    expect(await screen.findByText("Registration details")).toBeTruthy();
    const banner = screen.getByLabelText("Patient");
    expect(banner.textContent).toContain(PATIENT.fullName);
    expect(banner.textContent).toContain(formatUhid(PATIENT.uhid));
    expect(banner.textContent).toContain(formatAge(PATIENT.birthDate, hospitalDate(), { estimated: true })); // "~N y"
    expect(banner.textContent).toContain("W/o Zxcvbnm Poiuytr");
    expect(screen.queryByText(/allerg/i)).toBeNull(); // front office never sees allergies (C9)
    expect(screen.getByText("OPD42")).toBeTruthy();
    expect(screen.getByText(/^Registered on 13 Dec 2026 by Test Clerk$/)).toBeTruthy();
    expect(screen.queryByText("Read the UHID back to the patient.")).toBeNull(); // only just after registering
    // The page header: where this is, and Edit as its main action (the record's id in the link, nothing else).
    expect(screen.getByRole("heading", { level: 2, name: "Patient record" })).toBeTruthy();
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getByRole("link", { name: "Find a patient" }).getAttribute("href")).toBe("/patients");
    expect(screen.getByRole("link", { name: "Correct details (E)" }).getAttribute("href")).toBe(`/patients/${ID}/edit`);

    await user.keyboard("e");
    await waitFor(() => expect(router.state.location.pathname).toBe(`/patients/${ID}/edit`));
    expect(await screen.findByRole("heading", { level: 2, name: "Correct registration details" })).toBeTruthy();
    expect(api.to("GET", `/patients/${ID}`)).toHaveLength(1); // Edit reuses the cached record
  });

  it("without update permission: no Correct details button, and E does nothing", async () => {
    const { user, router } = await openPage(PATIENT, { codes: ["patients.patient.read"] });
    await screen.findByText("Registration details");
    expect(screen.queryByRole("link", { name: "Correct details (E)" })).toBeNull();
    await user.keyboard("e");
    expect(router.state.location.pathname).toBe(`/patients/${ID}`);
  });

  it("a merged record shows the red bar with a link to the surviving one, and cannot be edited", async () => {
    const survivor = summary({ id: uuid(63) });
    const merged = detail({ id: uuid(64), status: "MERGED", mergedInto: { id: survivor.id, uhid: survivor.uhid } });
    await openPage(merged);
    const bar = await screen.findByText(/was merged into UHID/);
    const link = screen.getByRole("link", { name: formatUhid(survivor.uhid) });
    expect(bar.contains(link)).toBe(true);
    expect(link.getAttribute("href")).toBe(`/patients/${survivor.id}`);
    expect(screen.queryByRole("link", { name: "Correct details (E)" })).toBeNull();
  });

  it("an address that is not a patient id asks nothing of the server", async () => {
    const { api } = await openPage(PATIENT, { path: "/patients/not-a-uuid" });
    expect(await screen.findByText(/There is no patient at this address/)).toBeTruthy();
    expect(api.calls.filter((c) => c.path.startsWith("/patients"))).toEqual([]);
  });

  it("an unknown patient: not found", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), [`GET /patients/${uuid(65)}`]: json(404, { code: "not_found", title: "Not found" }) });
    renderApp({ path: `/patients/${uuid(65)}` });
    expect(await screen.findByText(/There is no patient at this address/)).toBeTruthy();
  });
});
