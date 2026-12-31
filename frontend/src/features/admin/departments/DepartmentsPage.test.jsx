// @vitest-environment jsdom
// Departments (/admin/departments): lists active departments, validates client
// input, submits POST /hr/departments with a stable Idempotency-Key across
// retries, shows field errors on 409 duplicate, and updates the list.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { mockApi, renderApp } from "../../../test/render.jsx";
import { adminReads, DEPARTMENTS, meItAdmin, UUID_V4, uuid } from "../test-fixtures.js";

function openDepartments(routes = {}) {
  const api = mockApi({ ...adminReads(), "GET /auth/me": meItAdmin(), ...routes });
  const app = renderApp({ path: "/admin/departments" });
  return { api, ...app };
}

describe("DepartmentsPage", () => {
  it("lists active departments and lets IT add a new department", async () => {
    const added = { id: uuid("dd3"), code: "ORTHO", name: "General Orthopaedics" };
    let list = [...DEPARTMENTS];
    const { user, api } = openDepartments({
      "GET /hr/departments": () => ({ body: { data: list } }),
      "POST /hr/departments": () => {
        list = [...list, added];
        return { status: 201, body: { department: added } };
      },
    });

    const table = await screen.findByRole("table", { name: "Departments" });
    expect(within(table).getByText("MEDICINE")).toBeTruthy();
    expect(within(table).getByText("Medicine")).toBeTruthy();
    expect(within(table).getByText("Accounts")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Add department" }));
    const dialog = await screen.findByRole("dialog", { name: "Add department" });
    const form = within(dialog);

    // Invalid input stops client-side without calling the server.
    await user.type(form.getByLabelText(/Department code/), "-bad");
    await user.type(form.getByLabelText(/Department name/), "A");
    await user.click(form.getByRole("button", { name: "Add department" }));
    expect(await form.findByText(/A department code has up to 32/)).toBeTruthy();
    expect(await form.findByText(/Use at least 2 characters/)).toBeTruthy();
    expect(api.to("POST", "/hr/departments")).toHaveLength(0);

    // Fix inputs -> code upper-cased, spaces collapsed, Idempotency-Key sent, list refreshed.
    await user.clear(form.getByLabelText(/Department code/));
    await user.type(form.getByLabelText(/Department code/), "ortho");
    await user.clear(form.getByLabelText(/Department name/));
    await user.type(form.getByLabelText(/Department name/), "  General   Orthopaedics  ");
    await user.click(form.getByRole("button", { name: "Add department" }));

    const sent = api.to("POST", "/hr/departments");
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ code: "ORTHO", name: "General Orthopaedics" });
    expect(sent[0].headers["Idempotency-Key"]).toMatch(UUID_V4);

    expect(await screen.findByText("Department General Orthopaedics (ORTHO) added.")).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Departments" })).getByText("General Orthopaedics")).toBeTruthy());
  });

  it("reuses the same Idempotency-Key on retry and maps 409 duplicate fields inline", async () => {
    const created = { id: uuid("dd4"), code: "NEURO", name: "Neurology" };
    let call = 0;
    const { user, api } = openDepartments({
      "POST /hr/departments": () => {
        call += 1;
        if (call === 1) return { status: 409, body: { code: "duplicate", message: "Taken", fields: ["code"] } };
        if (call === 2) return { status: 409, body: { code: "duplicate", message: "Taken", fields: ["name"] } };
        return { status: 201, body: { department: created } };
      },
    });

    await screen.findByRole("table", { name: "Departments" });
    await user.click(screen.getByRole("button", { name: "Add department" }));
    const dialog = await screen.findByRole("dialog", { name: "Add department" });
    const form = within(dialog);

    await user.type(form.getByLabelText(/Department code/), "NEURO");
    await user.type(form.getByLabelText(/Department name/), "Neurology");
    await user.click(form.getByRole("button", { name: "Add department" }));
    expect(await form.findByText("A department with this code already exists")).toBeTruthy();

    await user.click(form.getByRole("button", { name: "Add department" }));
    expect(await form.findByText("A department with this name already exists")).toBeTruthy();

    await user.click(form.getByRole("button", { name: "Add department" }));
    expect(await screen.findByText("Department Neurology (NEURO) added.")).toBeTruthy();

    const keys = api.to("POST", "/hr/departments").map((r) => r.headers["Idempotency-Key"]);
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(UUID_V4);
    expect(new Set(keys).size).toBe(1);
  });

  it("shows empty and load-error states cleanly", async () => {
    const { unmount } = openDepartments({ "GET /hr/departments": { status: 500, body: { code: "server_error", message: "Failed" } } });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    unmount();

    openDepartments({ "GET /hr/departments": { body: { data: [] } } });
    expect(await screen.findByText("No active departments yet.")).toBeTruthy();
  });
});
