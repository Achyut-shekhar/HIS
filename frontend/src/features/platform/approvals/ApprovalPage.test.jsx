// @vitest-environment jsdom
// One approval request: the decisions offered, the note typed (Reject needs
// one), Ctrl+Enter and Esc, the payload hash sent with Approve, each refusal
// in words with focus on it, and never a decision sent twice on its own.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { APPROVAL_KINDS } from "../../../app/approval-kinds.js";
import { approvalKeys } from "./approvals.keys.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";

const ID = "00000000-0000-4000-8000-0000000000a1";
const HASH = "ab".repeat(32);
const HEAD = ["billing.tariff.read", "billing.tariff.approve", "billing.catalogue.approve"];
const EXEC = ["billing.tariff.read", "billing.tariff.propose", "billing.catalogue.propose"];
const AFFECTED = APPROVAL_KINDS["billing.tariff_change"].affectedKeys[0];

const line = (n, o = {}) => ({
  line: n,
  row: null,
  priceList: { id: "00000000-0000-4000-8000-0000000000c1", code: "CASH", name: "Cash" },
  service: { id: "00000000-0000-4000-8000-0000000005e1", code: `ZQ-S${n}`, name: `Zqservice ${n}` },
  doctor: null,
  action: "SET",
  amountPaise: 125050,
  oldAmountPaise: 100000,
  flags: [],
  ...o,
});

function request(o = {}) {
  return {
    id: ID,
    kind: "billing.tariff_change",
    title: "Tariff change",
    summary: "From 2026-12-15: 2 lines (2 set) on CASH; form",
    status: "PENDING",
    requestedAt: "2026-12-14T04:30:00.000Z",
    requestedBy: { id: "00000000-0000-4000-8000-0000000000e1", displayName: "Zqexec Billing" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: HASH,
    detail: { effectiveFrom: "2026-12-15", reason: "REVISION", note: null, source: "FORM", fileName: null, fileSha256: null, lineCount: 2, blockedBy: null, lines: [line(1), line(2)], staleLines: [] },
    ...o,
  };
}

const GET = `GET /approvals/${ID}`;
const decided = (status, extra = {}) => request({ status, canDecide: false, decidedAt: "2026-12-14T06:00:00.000Z", decidedBy: { id: "x", displayName: "Zqhead Billing" }, ...extra });

async function open({ codes = HEAD, routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [GET]: { body: { request: request() } }, ...routes });
  const app = renderApp({ path: `/approvals/${ID}` });
  await screen.findByRole("heading", { name: "Tariff change" });
  await screen.findByRole("table", { name: "Lines" }); // the kind's Review has loaded
  return { api, ...app };
}

const decisions = (api, action) => api.to("POST", `/approvals/${ID}/${action}`);
const note = () => screen.getByRole("textbox", { name: /Note|Why are you rejecting/ });

describe("ApprovalPage", () => {
  it("Approve sends the hash of the request as loaded, once; then shows it approved and reads the inbox and prices again", async () => {
    const { api, user, queryClient } = await open({
      routes: { [`POST /approvals/${ID}/approve`]: { body: { request: decided("APPROVED"), result: { created: 2, ended: 0, cancelled: 0 } } }, [GET]: [{ body: { request: request() } }, { body: { request: decided("APPROVED") } }] },
    });
    queryClient.setQueryData([...AFFECTED, "price-lists"], []);
    queryClient.setQueryData(approvalKeys.mine("PENDING"), { pages: [], pageParams: [] });
    expect(screen.queryByRole("button", { name: "Withdraw request" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(document.activeElement).toBe(note()));
    await user.type(note(), "Agreed in the meeting");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(decisions(api, "approve")).toHaveLength(1);
    expect(decisions(api, "approve")[0].body).toEqual({ expectedPayloadHash: HASH, note: "Agreed in the meeting" });
    expect(queryClient.getQueryState([...AFFECTED, "price-lists"]).isInvalidated).toBe(true);
    expect(queryClient.getQueryState(approvalKeys.mine("PENDING")).isInvalidated).toBe(true);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()); // decided now
  });

  it("Reject needs a note: refused when empty (no request sent), then typed and sent with Ctrl+Enter", async () => {
    const { api, user } = await open({ routes: { [`POST /approvals/${ID}/reject`]: { body: { request: decided("REJECTED") } } } });
    await user.click(screen.getByRole("button", { name: "Reject" }));
    const box = screen.getByRole("textbox", { name: "Why are you rejecting it? (the requester sees this)" });
    await user.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(await screen.findByText("Say why, so the requester can correct it")).toBeTruthy();
    expect(document.activeElement).toBe(box);
    expect(decisions(api, "reject")).toHaveLength(0);

    await user.type(box, "no");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(decisions(api, "reject")).toHaveLength(0); // 2 characters: still refused
    await user.type(box, "t this panel");
    expect(box.value).toBe("not this panel");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText("Rejected.")).toBeTruthy();
    expect(decisions(api, "reject").map((c) => c.body)).toEqual([{ note: "not this panel" }]);
  });

  it("Esc cancels a decision and nothing is sent", async () => {
    const { api, user } = await open();
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.type(note(), "half a thought");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: /Why are you rejecting/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(api.calls.filter((c) => c.method === "POST" && c.path.startsWith("/approvals/"))).toHaveLength(0);
  });

  it("the maker's own pending request offers only Withdraw", async () => {
    const { api, user } = await open({
      codes: EXEC,
      routes: { [GET]: { body: { request: request({ mine: true, canDecide: false }) } }, [`POST /approvals/${ID}/withdraw`]: { body: { request: decided("WITHDRAWN", { mine: true }) } } },
    });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    await user.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    expect(await screen.findByText("Withdrawn.")).toBeTruthy();
    expect(decisions(api, "withdraw")[0].body).toEqual({ note: null });
  });

  it("someone else's request the user may not decide, and decided requests, offer nothing", async () => {
    await open({ codes: EXEC, routes: { [GET]: { body: { request: request({ canDecide: false }) } } } });
    expect(screen.queryByRole("button", { name: /Approve|Reject|Withdraw/ })).toBeNull();
  });

  it("prices changed since: the stale lines in words, focus on the refusal, Reject with a note offered, nothing retried", async () => {
    const stale = json(409, { code: "tariff_change_stale", title: "Stale", lines: [{ line: 2, code: "changed_since_proposed" }] });
    const { api, user } = await open({ routes: { [`POST /approvals/${ID}/approve`]: stale } });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Prices changed since this was proposed (lines 2). Reject it; the requester proposes again.")).toBeTruthy();
    expect(within(alert).getByText("Line 2: it has changed since this was proposed")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    await user.click(within(alert).getByRole("button", { name: "Reject with a note" }));
    expect(screen.getByRole("textbox", { name: /Why are you rejecting/ })).toBeTruthy();
    expect(decisions(api, "approve")).toHaveLength(1);
  });

  it("a request that changed under the page: 'not the one on your screen', and Reload reads it again", async () => {
    const changed = json(409, { code: "approval_payload_changed", title: "Changed" });
    const { api, user } = await open({ routes: { [`POST /approvals/${ID}/approve`]: changed } });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("This request is not the one on your screen. Reload it.")).toBeTruthy();
    expect(within(alert).queryByRole("button", { name: "Reject with a note" })).toBeNull();
    const reads = api.to("GET", `/approvals/${ID}`).length;
    await user.click(within(alert).getByRole("button", { name: "Reload the request" }));
    await waitFor(() => expect(api.to("GET", `/approvals/${ID}`).length).toBe(reads + 1));
    expect(decisions(api, "approve")).toHaveLength(1);
  });

  it.each([
    [{ code: "approval_already_decided", status: "APPROVED", decidedByYou: false }, "Already approved (by someone else)."],
    [{ code: "effective_date_passed", effectiveFrom: "2026-12-10", today: "2026-12-14" }, "This change was meant to start on 10 Dec 2026. It can no longer be approved: reject it with a note so it is proposed again."],
    [{ code: "doctor_not_eligible", lines: [{ line: 1, employeeNo: "E-0077", reason: "STAFF_NOT_ACTIVE" }] }, "These doctors can no longer have their own price: E-0077: suspended or has left (lines 1). Reject it; the requester proposes again."],
    [{ code: "catalogue_change_stale", lines: [{ line: 2, code: "prices_in_force" }] }, "The catalogue changed since this was proposed (lines 2). Reject it; the requester proposes again."],
  ])("409 %o is shown in words", async (problem, message) => {
    const { user } = await open({ routes: { [`POST /approvals/${ID}/approve`]: json(409, { title: "Refused", ...problem }) } });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Confirm approval" }));
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("a blocked request carries the badge", async () => {
    await open({ routes: { [GET]: { body: { request: request({ blockedBy: "effective_date_passed" }) } } } });
    expect(screen.getAllByText("Cannot be approved: date passed").length).toBeGreaterThan(0);
  });

  it("an address that is not a request says so", async () => {
    mockApi({ "GET /auth/me": me(HEAD), "GET /approvals/inbox": { body: { data: [], total: 0 } } });
    renderApp({ path: "/approvals/not-an-id" });
    expect(await screen.findByText("There is no request at this address.")).toBeTruthy();
  });
});
