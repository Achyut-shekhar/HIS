// @vitest-environment jsdom
// The inbox (oldest first, the blocked badge, nothing for users who may
// approve nothing) and the user's own requests (waiting or decided, page by page).
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { me, mockApi, renderApp } from "../../../test/render.jsx";

const HEAD = ["billing.tariff.read", "billing.tariff.approve", "billing.catalogue.approve"];
const EXEC = ["billing.tariff.read", "billing.tariff.propose", "billing.catalogue.propose"];
const id = (tail) => `00000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;

function summary(tail, o = {}) {
  return {
    id: id(tail),
    kind: "billing.tariff_change",
    title: "Tariff change",
    summary: `From 2026-12-15: request ${tail}`,
    status: "PENDING",
    requestedAt: "2026-12-12T04:30:00.000Z",
    requestedBy: { id: id("e1"), displayName: "Zqexec Billing" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    ...o,
  };
}

describe("setup kinds' blocked badges (M7)", () => {
  it("each setup blockedBy code has its own words", async () => {
    const codes = [["conflict", "already exists"], ["bed_not_vacant_for_setup", "bed in use"], ["WARD_HAS_ACTIVE_BEDS", "ward has active beds"], ["service_not_accommodation", "not a room service"], ["unit_code_taken", "already exists"], ["WARD_NOT_ACTIVE", "ward not active"]];
    mockApi({ "GET /auth/me": me(HEAD), "GET /approvals/inbox": { body: { data: codes.map(([c], n) => summary(`d${n}`, { blockedBy: c })), total: 6 } } });
    renderApp({ path: "/approvals" });
    for (const [, words] of codes) expect((await screen.findAllByText(`Cannot be approved: ${words}`)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Cannot be approved")).toBeNull();
  });
});

describe("InboxPage", () => {
  it("lists what waits, oldest first, each linked to its request, with the blocked badge", async () => {
    mockApi({
      "GET /auth/me": me(HEAD),
      "GET /approvals/inbox": { body: { data: [summary("a1", { blockedBy: "effective_date_passed" }), summary("a2", { kind: "billing.catalogue_change", title: "Catalogue change" })], total: 2 } },
    });
    renderApp({ path: "/approvals" });
    expect(await screen.findByText("2 waiting, oldest first.")).toBeTruthy();
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByRole("link", { name: "Tariff change" }).getAttribute("href")).toBe(`/approvals/${id("a1")}`);
    expect(within(rows[0]).getByText("Cannot be approved: date passed")).toBeTruthy();
    expect(within(rows[0]).getByText("Zqexec Billing")).toBeTruthy();
    expect(within(rows[1]).queryByText("Cannot be approved: date passed")).toBeNull();
  });

  it("an IT administrator's inbox lists privileged access requests, a known kind", async () => {
    const IT_ADMIN = ["platform.users.read", "platform.users.manage", "platform.roles.manage", "platform.audit.read", "hr.staff.read"];
    mockApi({
      "GET /auth/me": me(IT_ADMIN),
      "GET /approvals/inbox": {
        body: {
          data: [summary("c1", { kind: "platform.privileged_access", title: "Privileged access", summary: "Reset the password of zqmeena.zqpatel", requestedBy: { id: id("e3"), displayName: "Zqit One" }, blockedBy: "target_disabled" })],
          total: 1,
        },
      },
    });
    renderApp({ path: "/approvals" });
    expect(await screen.findByText("1 waiting, oldest first.")).toBeTruthy();
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(within(row).getByRole("link", { name: "Privileged access" }).getAttribute("href")).toBe(`/approvals/${id("c1")}`);
    expect(within(row).getByText("Reset the password of zqmeena.zqpatel")).toBeTruthy();
    expect(within(row).getByText("Cannot be approved: login disabled")).toBeTruthy();
    expect(within(row).queryByText("Unknown kind")).toBeNull();
  });

  it("says when nothing waits", async () => {
    mockApi({ "GET /auth/me": me(HEAD), "GET /approvals/inbox": { body: { data: [], total: 0 } } });
    renderApp({ path: "/approvals" });
    expect(await screen.findByText("Nothing is waiting for your decision.")).toBeTruthy();
  });

  it("a user who may approve nothing never asks for the inbox", async () => {
    const api = mockApi({ "GET /auth/me": me(EXEC), "GET /approvals/mine?status=PENDING": { body: { data: [], nextCursor: null } } });
    const { router } = renderApp({ path: "/approvals" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/approvals/mine"));
    expect(api.to("GET", "/approvals/inbox")).toHaveLength(0);
  });
});

describe("MyRequestsPage", () => {
  it("shows the waiting ones, then the decided ones, page by page", async () => {
    const api = mockApi({
      "GET /auth/me": me(EXEC),
      "GET /approvals/mine?status=PENDING": { body: { data: [summary("b1", { mine: true, canDecide: false })], nextCursor: null } },
      "GET /approvals/mine?status=DECIDED": {
        body: { data: [summary("b2", { mine: true, status: "REJECTED", decidedAt: "2026-12-13T05:00:00.000Z", decidedBy: { id: id("e2"), displayName: "Zqhead" } })], nextCursor: "n2" },
      },
      "GET /approvals/mine?status=DECIDED&cursor=n2": { body: { data: [summary("b3", { mine: true, status: "APPROVED" })], nextCursor: null } },
    });
    const { user } = renderApp({ path: "/approvals/mine" });
    expect(await screen.findByText("From 2026-12-15: request b1")).toBeTruthy();
    await user.click(screen.getByText("Decided"));
    expect(await screen.findByText("From 2026-12-15: request b2")).toBeTruthy();
    expect(screen.getByText(/by Zqhead/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("From 2026-12-15: request b3")).toBeTruthy();
    expect(api.to("GET", "/approvals/mine?status=DECIDED&cursor=n2")).toHaveLength(1);
  });
});
