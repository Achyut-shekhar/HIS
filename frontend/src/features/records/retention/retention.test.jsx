// @vitest-environment jsdom
// The Retention page (slice 26, E8): the rules in force and their history in words, Propose change only for the permission, the form's checks (a
// hold has no years, the age only for a minor, a start date today or later), one Idempotency-Key, and a refusal in words. The API is faked at fetch()
// and answers ONLY the routes of the header of shared/src/contracts/records.js; bodies are checked against the shared schemas.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { retentionProposalRequest } from "@his/shared/contracts/records";
import { addDays, hospitalDate } from "@his/shared/dates";
import { isAttemptKey } from "../../../shared/attempt-key.js";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { rule, rulesBody, uuid } from "../releases/releases-fixtures.js";

const HEADER = readFileSync(resolve(import.meta.dirname, "../../../../../shared/src/contracts/records.js"), "utf8").replace(/[ \t]+/g, " ");
function noStrangeCalls(api) {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || c.path === "/auth/me") continue;
    expect(HEADER.includes(`// ${c.method} ${c.path} `), `${c.method} ${c.path} is not in the header`).toBe(true);
  }
}

const READ = ["records.retention.read"];
const PROPOSE = [...READ, "records.retention.propose"];
const GET = "GET /records/retention-rules";
const POST = "POST /records/retention-rules/proposals";

const general = rule();
const minor = rule({ id: uuid(22), class: "MINOR", years: 10, minorUntilAge: 21 });
const mlc = rule({ id: uuid(23), class: "MLC", years: null, hold: true });
const old = rule({ id: uuid(24), years: 5, effectiveFrom: "2025-01-01" });

async function open({ codes = PROPOSE, routes = {} } = {}) {
  const api = mockApi({ "GET /auth/me": me(codes), [GET]: { body: rulesBody([old, general, minor, mlc], [general, minor, mlc]) }, ...routes });
  const utils = renderApp({ path: "/records/retention" });
  await screen.findByRole("heading", { name: "Retention" });
  return { api, ...utils };
}

describe("the Retention page", () => {
  it("shows the rules in force and the history in words", async () => {
    const { api } = await open();
    const inForce = await screen.findByRole("table", { name: "Rules in force" });
    expect(within(inForce).getByText("10 years after the end")).toBeTruthy();
    expect(within(inForce).getByText("10 years after the end, or until age 21 if that is later")).toBeTruthy();
    expect(within(inForce).getByText("Held with no end date")).toBeTruthy();
    const history = screen.getByRole("table", { name: "Rule history" });
    expect(within(history).getByText("5 years after the end")).toBeTruthy();
    noStrangeCalls(api);
  });

  it("offers Propose change only with the permission", async () => {
    await open({ codes: READ });
    await screen.findByRole("table", { name: "Rules in force" });
    expect(screen.queryByRole("button", { name: "Propose change" })).toBeNull();
  });

  it("sends a proposal once with an Idempotency-Key and says it went to the medical superintendent", async () => {
    const { api, user } = await open({ routes: { [POST]: { status: 201, body: { approvalRequest: { id: uuid(31) } } } } });
    await user.click(await screen.findByRole("button", { name: "Propose a change to General (adult stay)" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Hospital policy review");
    await user.click(within(dialog).getByRole("button", { name: "Send proposal" }));
    expect(await within(dialog).findByText(/Years after the end: 1 to 100/)).toBeTruthy();
    expect(api.to("POST", "/records/retention-rules/proposals")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Years after the end/), "12");
    const tomorrow = addDays(hospitalDate(), 1);
    const start = within(dialog).getByLabelText(/Starts on/);
    await user.clear(start);
    await user.type(start, tomorrow);
    await user.click(within(dialog).getByRole("button", { name: "Send proposal" }));
    await waitFor(() => expect(api.to("POST", "/records/retention-rules/proposals")).toHaveLength(1));
    const call = api.to("POST", "/records/retention-rules/proposals")[0];
    expect(isAttemptKey(call.headers["Idempotency-Key"])).toBe(true);
    expect(() => retentionProposalRequest.parse(call.body)).not.toThrow();
    expect(call.body).toEqual({ class: "GENERAL", hold: false, years: 12, minorUntilAge: null, effectiveFrom: tomorrow, reason: "Hospital policy review" });
    expect(await screen.findByText(/The change was sent to the medical superintendent/)).toBeTruthy();
    noStrangeCalls(api);
  });

  it("asks for the age only for a minor, hides years for a hold, and refuses a past start date", async () => {
    const { api, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Propose change" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/Keep a minor's record/)).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(/^Class/), "MINOR");
    expect(within(dialog).getByLabelText(/Keep a minor's record/)).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: "Hold with no end date" }));
    expect(within(dialog).queryByLabelText(/Years after the end/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Keep a minor's record/)).toBeNull();
    const start = within(dialog).getByLabelText(/Starts on/);
    await user.clear(start);
    await user.type(start, addDays(hospitalDate(), -1));
    await user.type(within(dialog).getByLabelText(/Reason/), "Medico-legal policy");
    await user.click(within(dialog).getByRole("button", { name: "Send proposal" }));
    expect(await within(dialog).findByText(/starts today or later/i)).toBeTruthy();
    expect(api.to("POST", "/records/retention-rules/proposals")).toHaveLength(0);
  });

  it("says in words that a change to the class is already waiting", async () => {
    const { user } = await open({ routes: { [POST]: { status: 409, body: { code: "retention_proposal_pending", title: "x", approvalRequestId: uuid(32) } } } });
    await user.click(await screen.findByRole("button", { name: "Propose a change to Medico-legal" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: "Hold with no end date" }));
    await user.type(within(dialog).getByLabelText(/Reason/), "Reconfirm the hold");
    await user.click(within(dialog).getByRole("button", { name: "Send proposal" }));
    expect(await within(dialog).findByText(/already waiting for the medical superintendent/)).toBeTruthy();
  });
});
