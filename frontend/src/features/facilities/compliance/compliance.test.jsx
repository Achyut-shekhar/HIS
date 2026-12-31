// @vitest-environment jsdom
// Licence, duty, calendar and alert screens (slice 33, licences builder). The fake API answers ONLY the contract header's exact paths (the test fails on any other
// call), and every answer is parsed with the shared answer schemas, so a fixture that drifts from the contract fails.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import {
  alertsAnswer,
  calendarAnswer,
  complianceLookupsAnswer,
  dutiesAnswer,
  dutyAnswer,
  expiredLicencesAnswer,
  licenceAnswer,
  licencesAnswer,
  mineAnswer,
  assetPickerAnswer,
} from "@his/shared/contracts/facilities-compliance";
import { me, mockApi, renderApp } from "../../../test/render.jsx";
import { ASSET, LOOKUPS, OWNER, dutyDetail, dutySummary, licenceDetail, licenceSummary, term, uuid } from "./compliance.fixtures.js";

const READ = ["facilities.licence.read"];
const MANAGE = ["facilities.licence.read", "facilities.licence.manage"];
const ok = (schema, body, status = 200) => ({ status, body: schema.parse(body) });
const lookups = ok(complianceLookupsAnswer, LOOKUPS);
const LOOKUPS_PATH = "GET /facilities/compliance/lookups";
/** Every call must be one of the contract header's paths (":id" stands for a uuid): anything else fails the test. */
const onlyContract = (api, allowed) => {
  for (const c of api.calls) {
    if (c.path === "/auth/csrf" || /^\/facilities\/[a-z]+\/counts$/.test(c.path)) continue; // the menu counts
    const key = `${c.method} ${c.path.split("?")[0]}`;
    const known = allowed.some((a) => a === key || (a.includes(":id") && new RegExp(`^${a.replace(":id", "[0-9a-z-]{36}")}$`).test(key)));
    expect(known, `unexpected call ${key}`).toBe(true);
  }
};
const rowsOf = (table) => within(table).getAllByRole("row").slice(1);

describe("Licences", () => {
  it("lists licences with owner, valid-until and flags; the filters go in the body; the Expired tab sends the Expired flag", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS_PATH]: lookups,
      "POST /facilities/licences/search": [
        ok(licencesAnswer, {
          licences: [
            licenceSummary(),
            licenceSummary({ id: uuid("l2"), name: "Zq Lift licence", kind: "LIFT", currentTerm: null, lastTerm: term({ validUntil: "2026-12-20", current: false }), standing: "EXPIRED", flags: ["EXPIRED"], daysToExpiry: null, daysExpired: 3, owner: null }),
          ],
          nextCursor: null,
        }),
        ok(licencesAnswer, { licences: [], nextCursor: null }),
      ],
    });
    const { user } = renderApp({ path: "/facilities/licences" });
    const table = await screen.findByRole("table", { name: "Licences" });
    const rows = rowsOf(table);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Zq Fire NOC");
    expect(rows[0].textContent).toContain("31 Jan 2027");
    expect(rows[0].textContent).toContain("Renewal due");
    expect(rows[1].textContent).toContain("No owner");
    expect(rows[1].textContent).toContain("3 days expired");
    expect(within(rows[0]).getByRole("link", { name: "Zq Fire NOC" }).getAttribute("href")).toBe(`/facilities/licences/${uuid("l1")}`);
    expect(api.to("POST", "/facilities/licences/search")[0].body).toEqual({ state: "ACTIVE" });
    expect(screen.queryByRole("button", { name: "Add licence" })).toBeNull(); // read only
    await user.click(screen.getByRole("tab", { name: "Expired" }));
    await screen.findByText("No licence is expired.");
    expect(api.to("POST", "/facilities/licences/search").at(-1).body).toEqual({ flag: "EXPIRED" });
    expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);
    onlyContract(api, ["GET /auth/me", LOOKUPS_PATH, "POST /facilities/licences/search"]);
  });

  it("adds a licence with its first term: one Idempotency-Key, then opens the licence", async () => {
    const created = licenceDetail({ id: uuid("l9"), name: "Zq New licence" });
    const api = mockApi({
      "GET /auth/me": me(MANAGE),
      [LOOKUPS_PATH]: lookups,
      "POST /facilities/licences/search": ok(licencesAnswer, { licences: [], nextCursor: null }),
      "POST /facilities/licences": ok(licenceAnswer, { licence: created }, 201),
      [`GET /facilities/licences/${uuid("l9")}`]: ok(licenceAnswer, { licence: created }),
    });
    const { user } = renderApp({ path: "/facilities/licences" });
    await user.click(await screen.findByRole("button", { name: "Add licence" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add licence" })); // empty form: refused by the shared schema, nothing sent
    expect(api.to("POST", "/facilities/licences")).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText("Kind of licence"), "FIRE_SAFETY");
    await user.type(within(dialog).getByLabelText("Name"), "Zq New licence");
    await user.type(within(dialog).getByLabelText("Issuing authority"), "Zq Fire Service");
    await user.selectOptions(within(dialog).getByLabelText("Owner"), OWNER.id);
    await user.type(within(dialog).getByLabelText("Licence number"), "Zq-LIC-9");
    expect(within(dialog).getByLabelText("Valid from").getAttribute("max")).toBe("2199-12-31"); // FH-M1: the server refuses years outside 1900-2199
    await user.type(within(dialog).getByLabelText("Valid from"), "2026-12-01");
    await user.type(within(dialog).getByLabelText("Valid until"), "2027-11-30");
    await user.type(within(dialog).getByLabelText("Where the original is filed"), "Admin office, cabinet 2");
    await user.click(within(dialog).getByRole("button", { name: "Add licence" }));
    await screen.findByRole("heading", { name: "Zq New licence" });
    const sent = api.to("POST", "/facilities/licences");
    expect(sent).toHaveLength(1);
    expect(sent[0].headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[0].body).toMatchObject({ kind: "FIRE_SAFETY", name: "Zq New licence", ownerId: OWNER.id, renewalLeadDays: 90, firstTerm: { licenceNumber: "Zq-LIC-9", validFrom: "2026-12-01", validUntil: "2027-11-30", noExpiryReason: null } });
    onlyContract(api, ["GET /auth/me", LOOKUPS_PATH, "POST /facilities/licences/search", "POST /facilities/licences", "GET /facilities/licences/:id"]);
  });

  it("is closed to a login without facilities.licence.read", async () => {
    const api = mockApi({ "GET /auth/me": me([]) });
    renderApp({ path: "/facilities/licences" });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/auth/me")).toBe(true));
    expect(screen.queryByRole("heading", { name: "Licences" })).toBeNull();
    expect(api.to("POST", "/facilities/licences/search")).toHaveLength(0);
  });
});

describe("One licence", () => {
  const path = `/facilities/licences/${uuid("l1")}`;
  const GET = `GET ${path}`;

  it("shows terms, renewals and alerts, and only the buttons the youCan flags allow", async () => {
    const detail = licenceDetail({
      flags: ["RENEWAL_STARTED"],
      hasOpenRenewal: true,
      renewals: [{ id: uuid("r1"), status: "OPEN", appliedOn: "2026-12-01", applicationRef: "Zq-APP-3", note: null, startedAt: "2026-12-01T05:00:00.000Z", startedBy: OWNER, closedAt: null, abandonReason: null, termId: null }],
      alerts: [{ id: uuid("al1"), subjectKind: "LICENCE", subjectId: uuid("l1"), subjectName: "Zq Fire NOC", subjectType: "FIRE_SAFETY", threshold: "LEAD", dueOn: "2027-01-31", raisedOn: "2026-11-01", open: true, owner: OWNER }],
      youCan: { edit: false, changeOwner: false, startRenewal: false, recordTerm: true, abandonRenewal: true, surrender: false },
    });
    const api = mockApi({ "GET /auth/me": me(["facilities.compliance.work"]), [GET]: ok(licenceAnswer, { licence: detail }) });
    renderApp({ path });
    await screen.findByRole("heading", { name: "Zq Fire NOC" });
    expect(within(screen.getByRole("table", { name: "Periods of validity" })).getByText("Zq-LIC-1")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Renewals" })).getByText("Zq-APP-3")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Alerts" })).getByText("Renewal due")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record renewed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abandon renewal" })).toBeTruthy();
    for (const name of ["Edit", "Start renewal", "Change owner", "Surrender"]) expect(screen.queryByRole("button", { name }), name).toBeNull();
    onlyContract(api, ["GET /auth/me", GET]);
  });

  it("starts a renewal with one Idempotency-Key and shows a refusal in plain words", async () => {
    const after = licenceDetail({ hasOpenRenewal: true, flags: ["RENEWAL_STARTED"] });
    const api = mockApi({
      "GET /auth/me": me(MANAGE),
      [LOOKUPS_PATH]: lookups,
      [GET]: ok(licenceAnswer, { licence: licenceDetail() }),
      [`POST ${path}/renewals`]: [{ status: 409, body: { code: "renewal_open", title: "Open" } }, ok(licenceAnswer, { licence: after }, 201)],
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Start renewal" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Application reference"), "Zq-APP-4");
    await user.click(within(dialog).getByRole("button", { name: "Start renewal" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("already has a renewal open");
    await user.click(within(dialog).getByRole("button", { name: "Start renewal" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = api.to("POST", `${path}/renewals`);
    expect(sent).toHaveLength(2);
    expect(sent[0].headers["Idempotency-Key"]).toBe(sent[1].headers["Idempotency-Key"]); // the retry of one attempt
    expect(sent[0].body).toMatchObject({ applicationRef: "Zq-APP-4", note: null });
  });

  it("records a renewed licence with no expiry (needs a reason) and surrenders with a reason", async () => {
    const api = mockApi({
      "GET /auth/me": me(MANAGE),
      [LOOKUPS_PATH]: lookups,
      [GET]: ok(licenceAnswer, { licence: licenceDetail() }),
      [`POST ${path}/terms`]: ok(licenceAnswer, { licence: licenceDetail() }, 201),
      [`POST ${path}/surrender`]: ok(licenceAnswer, { licence: licenceDetail({ state: "SURRENDERED", flags: [], surrenderReason: "Zq closed", surrenderedAt: "2026-12-23T05:00:00.000Z", surrenderedBy: OWNER, youCan: { edit: false, changeOwner: false, startRenewal: false, recordTerm: false, abandonRenewal: false, surrender: false } }) }),
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Record renewed" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Licence number"), "Zq-LIC-2");
    await user.type(within(dialog).getByLabelText("Valid from"), "2027-02-01");
    await user.type(within(dialog).getByLabelText("Where the original is filed"), "Admin office");
    await user.click(within(dialog).getByLabelText("This licence has no expiry"));
    await user.click(within(dialog).getByRole("button", { name: "Record renewed" }));
    expect(api.to("POST", `${path}/terms`)).toHaveLength(0); // no reason given: the shared schema refuses
    await user.type(within(dialog).getByLabelText("Why there is no expiry"), "Permanent registration");
    await user.click(within(dialog).getByRole("button", { name: "Record renewed" }));
    await waitFor(() => expect(api.to("POST", `${path}/terms`)).toHaveLength(1));
    expect(api.to("POST", `${path}/terms`)[0].body).toEqual({ licenceNumber: "Zq-LIC-2", validFrom: "2027-02-01", validUntil: null, noExpiryReason: "Permanent registration", filedAt: "Admin office" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Surrender" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Zq closed");
    await user.click(within(dialog).getByRole("button", { name: "Surrender" }));
    await waitFor(() => expect(api.to("POST", `${path}/surrender`)).toHaveLength(1));
    expect(api.to("POST", `${path}/surrender`)[0].body).toEqual({ reason: "Zq closed" });
  });

  it("changes the owner from the list of owners", async () => {
    const api = mockApi({ "GET /auth/me": me(MANAGE), [LOOKUPS_PATH]: lookups, [GET]: ok(licenceAnswer, { licence: licenceDetail() }), [`POST ${path}/owner`]: ok(licenceAnswer, { licence: licenceDetail({ owner: LOOKUPS.owners[1] }) }) });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Change owner" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: /Zq Other/ })).toBeTruthy());
    await user.selectOptions(within(dialog).getByLabelText("New owner"), LOOKUPS.owners[1].id);
    await user.click(within(dialog).getByRole("button", { name: "Change owner" }));
    await waitFor(() => expect(api.to("POST", `${path}/owner`)).toHaveLength(1));
    expect(api.to("POST", `${path}/owner`)[0].body).toEqual({ ownerId: LOOKUPS.owners[1].id });
  });

  it("edits only what changed and starts an asset search in the body", async () => {
    const api = mockApi({
      "GET /auth/me": me(MANAGE),
      [LOOKUPS_PATH]: lookups,
      [GET]: ok(licenceAnswer, { licence: licenceDetail() }),
      "POST /facilities/compliance/lookups/assets": ok(assetPickerAnswer, { assets: [ASSET] }),
      [`PATCH ${path}`]: ok(licenceAnswer, { licence: licenceDetail({ asset: ASSET, version: 2 }) }),
    });
    const { user } = renderApp({ path });
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Asset \(optional\)/), "Zq");
    await user.selectOptions(await within(dialog).findByLabelText("Assets found"), ASSET.id);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.to("PATCH", path)).toHaveLength(1));
    expect(api.to("PATCH", path)[0].body).toEqual({ version: 1, assetId: ASSET.id });
    expect(api.calls.every((c) => !/Zq/.test(c.path))).toBe(true);
  });
});

describe("Statutory duties", () => {
  it("lists duties and adds one with fixed dates; Once sends no mode choice", async () => {
    const created = dutyDetail({ id: uuid("d9"), name: "Zq Return" });
    const api = mockApi({
      "GET /auth/me": me(MANAGE),
      [LOOKUPS_PATH]: lookups,
      "POST /facilities/duties/search": ok(dutiesAnswer, { duties: [dutySummary(), dutySummary({ id: uuid("d2"), name: "Zq Audit", frequencyMonths: null, dueOn: null, complete: true, flags: [], daysOverdue: null })], nextCursor: null }),
      "POST /facilities/duties": ok(dutyAnswer, { duty: created }, 201),
      [`GET /facilities/duties/${uuid("d9")}`]: ok(dutyAnswer, { duty: created }),
    });
    const { user } = renderApp({ path: "/facilities/duties" });
    const rows = rowsOf(await screen.findByRole("table", { name: "Statutory duties" }));
    expect(rows[0].textContent).toContain("Every 6 months");
    expect(rows[0].textContent).toContain("3 days overdue");
    expect(rows[1].textContent).toContain("Once");
    expect(api.to("POST", "/facilities/duties/search")[0].body).toEqual({ active: "ACTIVE" });
    await user.click(screen.getByRole("button", { name: "Add duty" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("Fixed dates")).toBeNull(); // no frequency yet: Once
    await user.type(within(dialog).getByLabelText("Name"), "Zq Return");
    await user.selectOptions(within(dialog).getByLabelText("Kind of duty"), "RETURN");
    expect(within(dialog).getByLabelText("First due on").getAttribute("min")).toBe("1900-01-01");
    await user.type(within(dialog).getByLabelText("First due on"), "2027-01-31");
    await user.type(within(dialog).getByLabelText("Repeats every (months)"), "1");
    expect(within(dialog).getByText(/previous due date plus the months/)).toBeTruthy();
    await user.click(within(dialog).getByLabelText("Fixed dates"));
    await user.click(within(dialog).getByRole("button", { name: "Add duty" }));
    await screen.findByRole("heading", { name: "Zq Return" });
    const sent = api.to("POST", "/facilities/duties");
    expect(sent[0].headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[0].body).toEqual({ name: "Zq Return", kind: "RETURN", unitId: null, assetId: null, ownerId: null, leadDays: 30, frequencyMonths: 1, mode: "FIXED", firstDueOn: "2027-01-31" });
    onlyContract(api, ["GET /auth/me", LOOKUPS_PATH, "POST /facilities/duties/search", "POST /facilities/duties", "GET /facilities/duties/:id"]);
  });

  it("records a duty done, refuses in plain words, and makes it inactive with a reason", async () => {
    const path = `/facilities/duties/${uuid("d1")}`;
    const INACTIVE = dutyDetail({ active: false, flags: [], deactivatedReason: "Zq stopped", youCan: { edit: false, changeOwner: false, recordDone: false, deactivate: false } });
    const state = { inactive: false };
    const api = mockApi({
      "GET /auth/me": me(["facilities.compliance.work"]),
      [`GET ${path}`]: () => ok(dutyAnswer, { duty: state.inactive ? INACTIVE : dutyDetail() }),
      [`POST ${path}/done`]: [{ status: 422, body: { code: "duty_done_not_allowed", title: "No", reason: "BEFORE_LAST_DONE" } }, ok(dutyAnswer, { duty: dutyDetail({ dueOn: "2027-06-20", flags: [], daysOverdue: null }) }, 201)],
      [`POST ${path}/deactivate`]: () => { state.inactive = true; return ok(dutyAnswer, { duty: INACTIVE }); },
    });
    const { user } = renderApp({ path });
    await screen.findByRole("heading", { name: "Zq Fire drill" });
    expect(within(screen.getByRole("table", { name: "History" })).getByText(/Zq-CERT-7/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Record done" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Certificate or acknowledgement number"), "Zq-CERT-8");
    await user.click(within(dialog).getByRole("button", { name: "Record done" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("previous record");
    await user.click(within(dialog).getByRole("button", { name: "Record done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = api.to("POST", `${path}/done`);
    expect(sent[0].headers["Idempotency-Key"]).toBe(sent[1].headers["Idempotency-Key"]);
    expect(sent[0].body).toMatchObject({ reference: "Zq-CERT-8", note: null, filedAt: null });
    expect(sent[0].body.doneOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await user.click(screen.getByRole("button", { name: "Make inactive" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Zq stopped");
    await user.click(within(dialog).getByRole("button", { name: "Make inactive" }));
    await waitFor(() => expect(api.to("POST", `${path}/deactivate`)).toHaveLength(1));
    expect(api.to("POST", `${path}/deactivate`)[0].body).toEqual({ reason: "Zq stopped" });
    await screen.findByText(/Inactive. Reason: Zq stopped/);
  });
});

describe("Statutory calendar", () => {
  it("groups the range by month, links each item, and sends the filters in the body", async () => {
    const item = (kind, on, subjectKind, id, name, subjectType) => ({ kind, on, subjectKind, subjectId: id, name, subjectType, owner: OWNER });
    const api = mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS_PATH]: lookups,
      "POST /facilities/compliance/calendar": (call) =>
        ok(calendarAnswer, {
          from: call.body.from,
          to: call.body.to,
          items: [item("DUTY_DUE", "2027-01-15", "DUTY", uuid("d1"), "Zq Fire drill", "DRILL"), item("LICENCE_EXPIRY", "2027-01-31", "LICENCE", uuid("l1"), "Zq Fire NOC", "FIRE_SAFETY"), item("RENEWAL_REMINDER", "2027-03-02", "LICENCE", uuid("l1"), "Zq Fire NOC", "FIRE_SAFETY")],
        }),
    });
    const { user } = renderApp({ path: "/facilities/calendar" });
    const jan = await screen.findByRole("table", { name: "January 2027" });
    expect(within(jan).getAllByRole("row")).toHaveLength(2);
    expect(within(jan).getByRole("link", { name: "Zq Fire drill" }).getAttribute("href")).toBe(`/facilities/duties/${uuid("d1")}`);
    expect(within(jan).getByRole("link", { name: "Zq Fire NOC" }).getAttribute("href")).toBe(`/facilities/licences/${uuid("l1")}`);
    expect(screen.getByRole("table", { name: "March 2027" })).toBeTruthy();
    const first = api.to("POST", "/facilities/compliance/calendar")[0].body;
    expect(Object.keys(first).sort()).toEqual(["from", "to"]);
    expect(first.to > first.from).toBe(true);
    await user.selectOptions(screen.getByLabelText("Kind"), "DRILL");
    await waitFor(() => expect(api.to("POST", "/facilities/compliance/calendar").at(-1).body.kind).toBe("DRILL"));
    onlyContract(api, ["GET /auth/me", LOOKUPS_PATH, "POST /facilities/compliance/calendar"]);
  });

  it("refuses a range longer than 12 months without asking the server", async () => {
    const api = mockApi({ "GET /auth/me": me(READ), [LOOKUPS_PATH]: lookups, "POST /facilities/compliance/calendar": (call) => ok(calendarAnswer, { from: call.body.from, to: call.body.to, items: [] }) });
    const { user } = renderApp({ path: "/facilities/calendar" });
    await screen.findByText("Nothing expires or falls due in these dates.");
    const before = api.to("POST", "/facilities/compliance/calendar").length;
    const to = screen.getByLabelText("To");
    await user.clear(to);
    await user.type(to, "2031-01-01");
    expect((await screen.findByRole("alert")).textContent).toContain("up to 12 months");
    expect(api.to("POST", "/facilities/compliance/calendar").length).toBe(before);
  });
});

describe("Licence alerts, my items and expired licences", () => {
  const alertRow = { id: uuid("al1"), subjectKind: "DUTY", subjectId: uuid("d1"), subjectName: "Zq Fire drill", subjectType: "DRILL", threshold: "LEAD", dueOn: "2026-12-30", raisedOn: "2026-11-30", open: true, owner: OWNER };

  it("shows alerts with the duty's own words, sends openOnly in the body, and hides the owner filter from an owner with only the work permission", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.compliance.work"]),
      "POST /facilities/compliance/alerts/search": ok(alertsAnswer, { alerts: [alertRow], nextCursor: null }),
    });
    const { user } = renderApp({ path: "/facilities/licence-alerts" });
    const rows = rowsOf(await screen.findByRole("table", { name: "Licence alerts" }));
    expect(rows[0].textContent).toContain("Due soon");
    expect(screen.queryByLabelText("Owner")).toBeNull();
    expect(api.to("POST", "/facilities/compliance/alerts/search")[0].body).toEqual({ openOnly: true });
    await user.click(screen.getByLabelText("Show closed alerts too"));
    await waitFor(() => expect(api.to("POST", "/facilities/compliance/alerts/search").at(-1).body).toEqual({ openOnly: false }));
    onlyContract(api, ["GET /auth/me", "POST /facilities/compliance/alerts/search"]);
  });

  it("lists my licences and duties, and is closed without the work permission", async () => {
    const api = mockApi({
      "GET /auth/me": me(["facilities.compliance.work"]),
      "GET /facilities/compliance/mine": ok(mineAnswer, { items: [{ subjectKind: "DUTY", subjectId: uuid("d1"), name: "Zq Fire drill", subjectType: "DRILL", dueOn: "2026-12-20", flags: ["OVERDUE"] }, { subjectKind: "LICENCE", subjectId: uuid("l1"), name: "Zq Fire NOC", subjectType: "FIRE_SAFETY", dueOn: null, flags: ["NO_EXPIRY"] }] }),
    });
    renderApp({ path: "/facilities/my-compliance" });
    const rows = rowsOf(await screen.findByRole("table", { name: "My licences and duties" }));
    expect(rows[0].textContent).toContain("Overdue");
    expect(rows[1].textContent).toContain("No date");
    onlyContract(api, ["GET /auth/me", "GET /facilities/compliance/mine"]);
  });

  it("is closed to a login without the work permission", async () => {
    const api = mockApi({ "GET /auth/me": me(READ) });
    renderApp({ path: "/facilities/my-compliance" });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/auth/me")).toBe(true));
    expect(screen.queryByRole("heading", { name: "My licences and duties" })).toBeNull();
    expect(api.to("GET", "/facilities/compliance/mine")).toHaveLength(0);
  });

  it("lists expired licences with days since", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      "GET /facilities/licences/expired": ok(expiredLicencesAnswer, { licences: [{ id: uuid("l2"), name: "Zq Lift licence", kind: "LIFT", owner: null, expiredOn: "2026-12-20", daysSince: 3 }] }),
    });
    renderApp({ path: "/facilities/expired-licences" });
    const rows = rowsOf(await screen.findByRole("table", { name: "Expired licences" }));
    expect(rows[0].textContent).toContain("20 Dec 2026");
    expect(rows[0].textContent).toContain("No owner");
    expect(within(rows[0]).getByRole("link", { name: "Zq Lift licence" }).getAttribute("href")).toBe(`/facilities/licences/${uuid("l2")}`);
    onlyContract(api, ["GET /auth/me", "GET /facilities/licences/expired"]);
  });
});

describe("The menu", () => {
  it("shows the licence places for the holder and the number from GET /facilities/compliance/counts", async () => {
    mockApi({ "GET /auth/me": me(MANAGE), "GET /facilities/compliance/counts": { status: 200, body: { openAlerts: 4, mine: 0 } }, "GET /facilities/compliance/mine": { status: 200, body: { items: [] } } });
    renderApp({ path: "/facilities/my-compliance" });
    await screen.findByRole("link", { name: /Licence alerts, 4/ });
    expect(screen.getByRole("link", { name: /Statutory calendar/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /My licences and duties/ })).toBeNull(); // needs facilities.compliance.work
  });
});

describe("Review fixes (FH-A3, FH-A6)", () => {
  it("sends a Name filter only once it has 2 characters (a 1-character q would be refused with 422)", async () => {
    const api = mockApi({
      "GET /auth/me": me(READ),
      [LOOKUPS_PATH]: lookups,
      "POST /facilities/licences/search": ok(licencesAnswer, { licences: [], nextCursor: null }),
      "POST /facilities/duties/search": ok(dutiesAnswer, { duties: [], nextCursor: null }),
    });
    const { user } = renderApp({ path: "/facilities/licences" });
    await screen.findByLabelText("Name");
    await user.type(screen.getByLabelText("Name"), "z");
    await new Promise((r) => setTimeout(r, 50));
    expect(api.to("POST", "/facilities/licences/search").every((c) => c.body.q === undefined)).toBe(true);
    await user.type(screen.getByLabelText("Name"), "q");
    await waitFor(() => expect(api.to("POST", "/facilities/licences/search").at(-1).body.q).toBe("zq"));
  });

  it("a hospital-wide licence.manage grant without licence.read opens the screens and shows the places", async () => {
    mockApi({
      "GET /auth/me": me(["facilities.licence.manage"]),
      [LOOKUPS_PATH]: lookups,
      "POST /facilities/licences/search": ok(licencesAnswer, { licences: [], nextCursor: null }),
      "GET /facilities/compliance/counts": { status: 200, body: { openAlerts: 0, mine: 0 } },
    });
    renderApp({ path: "/facilities/licences" });
    await screen.findByRole("heading", { name: "Licences" });
    expect(screen.getByRole("link", { name: /Statutory calendar/ })).toBeTruthy();
  });
});
