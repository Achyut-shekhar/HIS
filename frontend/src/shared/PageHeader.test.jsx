// @vitest-environment jsdom
// The page header: breadcrumbs from Home that link only by fixed path words
// and ids (a link to anything else throws), the current page marked, and the
// main action beside the title.
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { Button } from "@mantine/core";
import { mockApi, renderApp } from "../test/render.jsx";
import { isCrumbPath, PageHeader } from "./PageHeader.jsx";

const ID = "5d0c7a43-3c3e-4f4b-9a51-4f0f2a1c9b77";

function show(element) {
  mockApi({});
  return renderApp({ routes: [{ path: "/", element }] });
}

describe("isCrumbPath", () => {
  it.each(["/", "/patients", "/patients/new", `/patients/${ID}`, `/patients/${ID}/edit`, "/billing/catalogue/changes/new", "/approvals/mine", "/change-password", "/workforce/training/due", "/workforce/exits"])(
    "allows %s",
    (to) => expect(isCrumbPath(to)).toBe(true),
  );

  it.each([
    "/patients?q=laxmi",
    "/patients#laxmi",
    "/patients/laxmi",
    "/patients/laxmi devi 40",
    "/patients/9876543210",
    "/billing/services/1250.50",
    "patients",
    "//evil.example",
    "",
    undefined,
  ])("refuses %s", (to) => expect(isCrumbPath(to)).toBe(false));
});

describe("PageHeader", () => {
  it("shows Home, the parents and the current page, the title and the action", async () => {
    show(<PageHeader title="Patient record" parents={[{ label: "Find a patient", to: "/patients" }]} action={<Button>Correct details (E)</Button>} />);
    const crumbs = within(await screen.findByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Home", "/"],
      ["Find a patient", "/patients"],
    ]);
    expect(crumbs.getByText("Patient record").getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { level: 2, name: "Patient record" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Correct details (E)" })).toBeTruthy();
  });

  it("current={null}: the title without breadcrumbs (Home itself, a forced password change)", async () => {
    show(<PageHeader title="Welcome" current={null} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Welcome" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
  });

  it("throws for a breadcrumb that would put anything typed in an address", async () => {
    expect(() => PageHeader({ title: "x", parents: [{ label: "x", to: "/patients/laxmi" }] })).toThrow(/fixed path words and ids/);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the error it catches
    show(<PageHeader title="Patient record" parents={[{ label: "Search", to: "/patients?q=laxmi devi" }]} />);
    // The router's error screen shows the thrown error instead of the page.
    expect((await screen.findAllByText(/a breadcrumb links only to fixed path words and ids/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
    spy.mockRestore();
  });
});
