// @vitest-environment jsdom
// Correcting a patient's details (PATCH /patients/:id), typed into with
// user-event against a faked API.
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { patientKeys } from "../patients.keys.js";
import { detail, uuid } from "../test-fixtures.js";
import { FRONT_OFFICE, json, me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = uuid(41);
const LOADED = detail({ id: ID, version: 3 });
const PATH = `/patients/${ID}`;

async function openEdit(routes = {}) {
  const api = mockApi({ "GET /auth/me": me(FRONT_OFFICE), [`GET ${PATH}`]: { body: { patient: LOADED } }, ...routes });
  const app = renderApp({ path: `${PATH}/edit` });
  await screen.findByRole("form", { name: "Correct registration details" }); // the record is loaded
  expect(screen.getByRole("heading", { level: 2, name: "Correct registration details" })).toBeTruthy();
  return { api, ...app };
}

const field = (label) => screen.getByLabelText(label);

async function changeMobile(user, to = "9876500000") {
  const mobile = field("Mobile");
  await user.clear(mobile);
  await user.type(mobile, to);
  await user.selectOptions(field(/^Reason for the change/), "CONTACT_UPDATE");
}

describe("EditPatientPage", () => {
  it("sends only the changed field with the version and reason; the saved record replaces the cached one", async () => {
    const saved = { ...LOADED, mobile: "9876500000", mobileLast4: "0000", version: 4 };
    const { api, user, router, queryClient } = await openEdit({ [`PATCH ${PATH}`]: { body: { patient: saved } } });
    queryClient.setQueryData(patientKeys.lastSearch, { text: "x", request: {}, result: { data: [], truncated: false } });
    await changeMobile(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe(PATH));

    const [sent] = api.to("PATCH", PATH);
    expect(sent.body).toEqual({ version: 3, reason: "CONTACT_UPDATE", note: null, changes: { mobile: "9876500000" } });
    expect(sent.headers["Idempotency-Key"]).toBeUndefined(); // the version makes a repeat fail safely
    expect(queryClient.getQueryData(patientKeys.detail(ID))).toEqual(saved);
    expect(queryClient.getQueryState(patientKeys.lastSearch).isInvalidated).toBe(true); // shown results may be out of date
    expect(api.to("GET", PATH)).toHaveLength(1);
  });

  it("nothing changed: says so and sends nothing", async () => {
    const { api, user } = await openEdit();
    await user.selectOptions(field(/^Reason for the change/), "ENTRY_ERROR");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Nothing was changed.")).toBeTruthy();
    expect(api.to("PATCH", PATH)).toHaveLength(0);
  });

  it("a server 422 on changes.* shows on its field and focuses it once the form is enabled again", async () => {
    const { user } = await openEdit({
      [`PATCH ${PATH}`]: json(422, {
        code: "validation_failed",
        title: "Some fields need attention",
        errors: [{ field: "changes.relative", message: "A child needs a parent or guardian" }],
      }),
    });
    await changeMobile(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("A child needs a parent or guardian")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field("Relation")));
  });

  it("409: someone else changed it; Reload keeps the typing and compares", async () => {
    const fresh = { ...LOADED, mobile: "9123400000", mobileLast4: "0000", version: 4 };
    const { api, user } = await openEdit({
      [`GET ${PATH}`]: [{ body: { patient: LOADED } }, { body: { patient: fresh } }],
      [`PATCH ${PATH}`]: json(409, { code: "conflict", title: "Someone else changed this patient: reload it and try again" }),
    });
    await changeMobile(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Someone else changed this patient; your changes were not saved.")).toBeTruthy();
    const reload = screen.getByRole("button", { name: "Reload (your typing is kept)" });
    await waitFor(() => expect(document.activeElement).toBe(reload));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Compare, then save again")).toBeTruthy();
    expect(field("Mobile").value).toBe("9876500000");
    // Both changed the mobile: theirs beside yours.
    const both = screen.getByRole("table", { name: "Changed by both of you" });
    expect(both.textContent).toContain("91234 00000");
    expect(both.textContent).toContain("98765 00000");

    await user.click(field("Mobile"));
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(api.to("PATCH", PATH)).toHaveLength(2));
    expect(api.to("PATCH", PATH)[1].body.version).toBe(4); // saved on the record as it is now
  });

  it("409, then Reload: another user's change to a field this user left alone is kept, and the save sends only this user's field", async () => {
    // v0 is loaded; meanwhile another user changes the address (v1).
    const v1 = { ...LOADED, addressLine: "7 Poiuyt Lane", version: 4 };
    const saved = { ...v1, mobile: "9876500000", mobileLast4: "0000", version: 5 };
    const { api, user, router } = await openEdit({
      [`GET ${PATH}`]: [{ body: { patient: LOADED } }, { body: { patient: v1 } }],
      [`PATCH ${PATH}`]: [json(409, { code: "conflict", title: "Someone else changed this patient: reload it and try again" }), { body: { patient: saved } }],
    });
    expect(field("Address line").value).toBe(LOADED.addressLine);
    await changeMobile(user);
    await user.keyboard("{Control>}{Enter}{/Control}");
    await user.click(await screen.findByRole("button", { name: "Reload (your typing is kept)" }));

    expect(await screen.findByText("Compare, then save again")).toBeTruthy();
    expect(field("Address line").value).toBe("7 Poiuyt Lane"); // theirs, not the stale value
    expect(field("Mobile").value).toBe("9876500000"); // mine
    expect(screen.getByText("None of the fields you changed was changed by them.")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Changed by both of you" })).toBeNull();

    await user.click(field("Mobile"));
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe(PATH));
    const patches = api.to("PATCH", PATH);
    expect(patches).toHaveLength(2);
    expect(patches[0].body).toEqual({ version: 3, reason: "CONTACT_UPDATE", note: null, changes: { mobile: "9876500000" } });
    expect(patches[1].body).toEqual({ version: 4, reason: "CONTACT_UPDATE", note: null, changes: { mobile: "9876500000" } });
  });

  it("can update relativePhone and email cleanly", async () => {
    const saved = { ...LOADED, relativePhone: "9876500002", email: "updated@example.com", version: 4 };
    const { api, user, router } = await openEdit({ [`PATCH ${PATH}`]: { body: { patient: saved } } });
    await user.type(field(/^Relative's phone/), "+91 98765 00002");
    await user.type(field(/^Email/), "Updated@Example.com");
    await user.selectOptions(field(/^Reason for the change/), "CONTACT_UPDATE");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(router.state.location.pathname).toBe(PATH));
    const [sent] = api.to("PATCH", PATH);
    expect(sent.body).toEqual({
      version: 3,
      reason: "CONTACT_UPDATE",
      note: null,
      changes: { relativePhone: "9876500002", email: "updated@example.com" },
    });
  });
});
