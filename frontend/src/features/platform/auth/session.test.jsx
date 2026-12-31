// @vitest-environment jsdom
// When a session ends, nothing from it stays in memory: queryClient.clear()
// empties every query and mutation, patient data included. Patient data is
// never anywhere else: not in browser storage, not in the URL, not in
// history.state.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { patientKeys } from "../../patients/patients.keys.js";
import { authKeys } from "./auth.keys.js";
import { FRONT_OFFICE, json, me, mockApi, NETWORK_DOWN, renderApp } from "../../../test/render.jsx";

const PATIENT = {
  id: "5d0c7a43-3c3e-4f4b-9a51-4f0f2a1c9b77",
  uhid: "48219937010",
  status: "ACTIVE",
  mergedInto: null,
  fullName: "Qwertyu Asdfghj",
  sex: "FEMALE",
  birthDate: "1990-05-12",
  birthDateEstimated: false,
  relative: { relation: "HUSBAND", name: "Zxcvbnm Poiuytr" },
  mobileLast4: "4321",
  mobile: "9123454321",
  addressLine: "12 Lkjhgf Marg",
  cityOrVillage: "Mnbvcx",
  pinCode: "248001",
  identifiers: [],
  version: 0,
  registeredAt: "2026-12-13T05:00:00.000Z",
  registeredBy: { displayName: "Test Clerk" },
};
const SECRETS = [PATIENT.fullName, PATIENT.uhid, PATIENT.mobile, "Zxcvbnm", "Lkjhgf", "laxmi"];

/** Puts patient data in every place this app keeps it: queries and mutations. */
async function seedPatientData(queryClient) {
  queryClient.setQueryData(patientKeys.detail(PATIENT.id), PATIENT);
  queryClient.setQueryData(patientKeys.lastSearch, { text: "laxmi 40", request: { by: "name" }, result: { data: [PATIENT], truncated: false } });
  queryClient.setQueryData(patientKeys.draft, { fullName: "laxmi" });
  queryClient.setQueryData(patientKeys.searchHandoff, { text: "laxmi 40" }); // typed in the header, not yet searched
  await queryClient
    .getMutationCache()
    .build(queryClient, { mutationKey: patientKeys.all, mutationFn: async () => ({ patient: PATIENT }) })
    .execute({ body: { patient: { fullName: PATIENT.fullName } } });
}

function storageText() {
  const all = [];
  for (const store of [window.localStorage, window.sessionStorage]) {
    for (let i = 0; i < store.length; i++) all.push(store.key(i), store.getItem(store.key(i)));
  }
  return all.join("\n");
}

function expectNoPatientData(queryClient, router) {
  const queries = queryClient.getQueryCache().getAll();
  expect(queries.map((q) => q.queryKey[0])).not.toContain("patients");
  expect(JSON.stringify(queries.map((q) => q.state.data))).not.toMatch(/Qwertyu|48219937010|9123454321/);
  expect(queryClient.getMutationCache().getAll()).toEqual([]);
  const text = storageText();
  for (const s of SECRETS) expect(text).not.toContain(s);
  const where = JSON.stringify([router.state.location, window.location.href, window.history.state]);
  for (const s of SECRETS) expect(where).not.toContain(s);
}

describe("session end", () => {
  it("Log out (even with the server down) clears every query and mutation", async () => {
    mockApi({ "GET /auth/me": me(FRONT_OFFICE), "POST /auth/logout": NETWORK_DOWN, "POST /patients/search": { body: { data: [], truncated: false } } });
    const { user, router, queryClient } = renderApp({ path: "/patients" });
    await screen.findByLabelText("Search for a patient");
    await seedPatientData(queryClient);
    expect(queryClient.getQueryData(patientKeys.detail(PATIENT.id))).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    await user.click(await screen.findByText("Log out"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(queryClient.getQueryData(authKeys.me)).toBeNull();
    expectNoPatientData(queryClient, router);
  });

  it("a session ended by the server (401 on any call) clears the cache too, and says why", async () => {
    mockApi({
      "GET /auth/me": me(FRONT_OFFICE),
      [`GET /patients/${PATIENT.id}`]: json(401, { code: "session_ended", reason: "idle", title: "Session ended" }),
    });
    const { router, queryClient } = renderApp({ path: "/patients" });
    await screen.findByLabelText("Search for a patient");
    await seedPatientData(queryClient);
    queryClient.removeQueries({ queryKey: patientKeys.detail(PATIENT.id) }); // so opening it asks the server
    await router.navigate(`/patients/${PATIENT.id}`);

    expect(await screen.findByText(/logged out after a period without activity/)).toBeTruthy();
    expect(router.state.location.pathname).toBe("/login");
    expectNoPatientData(queryClient, router);
  });

  it("Log out on every computer uses logout-all and clears the cache", async () => {
    const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE), "POST /auth/logout-all": new Response(null, { status: 204 }) });
    const { user, router, queryClient } = renderApp({ path: "/patients" });
    await screen.findByLabelText("Search for a patient");
    await seedPatientData(queryClient);
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    await user.click(await screen.findByText("Log out on every computer"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(api.to("POST", "/auth/logout-all")).toHaveLength(1);
    expect(api.to("POST", "/auth/logout")).toHaveLength(0);
    expectNoPatientData(queryClient, router);
  });
});
