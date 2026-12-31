// @vitest-environment jsdom
// The governance screens (slice 36): Today's digest (live, shadow, late, restated), Past digests, Red flags now, Red-flag rules with Change, Digest audience and
// Daily numbers. The API is faked with only the contract header's paths and schema-validated answers; the clock is fixed (24 Dec 2026, 11:30 hospital time).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { PROBLEM } from "@his/shared/problems";
import { json, me, renderApp } from "../../test/render.jsx";
import { PLACES, visibleNav } from "../../app/navigation.js";
import { APPROVAL_KINDS } from "../../app/approval-kinds.js";
import { MIS_PROBLEM_WORDS, misRefusalText } from "./words.js";
import { BHAVNA, RULES, answers, digest, digestRow, flag, item, numbers, person, problem, restatement, ruleRow, setting, staffOwner, strictApi, uuid, version } from "./mis.fixtures.js";

const PRESIDENT = ["mis.digest.read", "mis.redflag.read", "mis.numbers.read"];
const MS = ["mis.digest.read", "mis.redflag.read", "mis.redflag.manage", "mis.numbers.read"];
const QUALITY = ["mis.redflag.read"];
const REAUTH = json(403, { code: "reauth_required", title: "Confirm it is you" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const canFrom = (codes) => (code, { hospitalWide = false } = {}) => codes.includes(code) && (hospitalWide || true);
const labels = (codes) => visibleNav(canFrom(codes), APPROVAL_KINDS).flatMap((g) => (g.id === "governance" ? g.items.map((i) => i.label) : []));

describe("the Governance menu", () => {
  it("shows each place only to the holders of its permission", () => {
    expect(labels(PRESIDENT)).toEqual(["Today's digest", "Past digests", "Red flags now", "Red-flag rules", "Daily numbers"]);
    expect(labels(MS)).toEqual(["Today's digest", "Past digests", "Red flags now", "Red-flag rules", "Digest audience", "Daily numbers"]);
    expect(labels(QUALITY)).toEqual(["Red flags now", "Red-flag rules"]);
    expect(labels([])).toEqual([]);
    expect(PLACES.digest.to).toBe("/mis/digest");
  });
  it("a unit-only grant opens nothing (the screens are hospital-wide)", () => {
    const unitOnly = (code, { hospitalWide = false } = {}) => MS.includes(code) && !hospitalWide;
    expect(visibleNav(unitOnly, APPROVAL_KINDS).some((g) => g.id === "governance")).toBe(false);
  });
  it("the reader without a permission is told so on a direct visit", async () => {
    strictApi({ "GET /auth/me": me(QUALITY) });
    renderApp({ path: "/mis/numbers" });
    expect(await screen.findByText(/do not have access to this screen/)).toBeTruthy();
  });
});

describe("Today's digest", () => {
  it("shows a signed figure without the provisional mark, and a figure not signed at build as Not signed (slice 37, MM17)", async () => {
    const derived = [
      { code: "opd_to_inpatient", label: "OPD to inpatient conversion", tenthsPercent: 200, provisional: false, signed: true },
      { code: "emergency_conversion", label: "Emergency conversion", tenthsPercent: null, provisional: true, signed: false },
      { code: "bed_occupancy", label: "Bed occupancy", tenthsPercent: 812, provisional: true, signed: false },
    ];
    const d = digest({ numbers: numbers({ derived }) });
    strictApi({
      "GET /auth/me": me(PRESIDENT),
      "POST /mis/digests/search": answers.digests([digestRow()]),
      [`GET /mis/digests/${d.id}`]: answers.digest(d),
    });
    renderApp({ path: "/mis/digest" });
    const table = await screen.findByRole("table", { name: "Derived figures" });
    expect(within(table).getByText("OPD to inpatient conversion").closest("tr").textContent).toContain("20.0%");
    expect(within(table).getByText("Emergency conversion (provisional)").closest("tr").textContent).toContain("Not signed");
    expect(within(table).getByText("Bed occupancy (provisional)").closest("tr").textContent).toContain("81.2%");
  });
  it("shows a live digest: numbers, 7-day average, derived figures, restatements, red flags with owner, rule version and items", async () => {
    const d = digest({ restatements: [restatement()] });
    const api = strictApi({
      "GET /auth/me": me([...PRESIDENT, "quality.incident.read", "quality.complaint.read"]),
      "POST /mis/digests/search": answers.digests([digestRow()]),
      [`GET /mis/digests/${d.id}`]: answers.digest(d),
    });
    renderApp({ path: "/mis/digest" });
    await screen.findByRole("heading", { level: 2, name: "Today's digest" });
    await screen.findByText("Live");
    expect(screen.queryByText("Built late")).toBeNull();
    const nums = screen.getByRole("table", { name: "Yesterday's numbers" });
    const opd = within(nums).getByText("OPD visits").closest("tr");
    expect(within(opd).getByText("200")).toBeTruthy();
    expect(within(opd).getByText("14.5")).toBeTruthy();
    expect(within(nums).getByText("Collections").closest("tr").textContent).toContain("\u20B91,23,456.00");
    expect(within(nums).getByText("Beds occupied at midnight").closest("tr").textContent).toContain("-");
    const derived = screen.getByRole("table", { name: "Derived figures" });
    expect(within(derived).getByText("OPD to inpatient conversion (provisional)").closest("tr").textContent).toContain("12.5%");
    expect(screen.getByText("Admissions on 19 Dec 2026 was 14, now 15 (found 21 Dec 2026)")).toBeTruthy();
    const high = screen.getByRole("region", { name: "High red flags" });
    expect(within(high).getByText("Incident investigations and actions overdue")).toBeTruthy();
    expect(within(high).getByText("Owner: Quality team (Zq Asha Quality, Zq Bhavna Quality)")).toBeTruthy();
    expect(within(high).getByText("Fired under rule v2 from 20 Dec 2026")).toBeTruthy();
    const row = within(within(high).getByRole("table", { name: /items/ })).getByText("IR-2627-000004").closest("tr");
    expect(row.textContent).toContain("Zq Asha Quality");
    expect(row.textContent).toContain("20 Dec 2026");
    expect(within(row).getByRole("link", { name: "Open the incident" }).getAttribute("href")).toBe(`/quality/incidents/${uuid("c01")}`);
    expect(screen.getByRole("region", { name: "Medium red flags" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Print/ })).toBeTruthy();
    api.check();
  });

  it("shows an item's link only to a reader who holds the screen's permission", async () => {
    const d = digest();
    strictApi({ "GET /auth/me": me(PRESIDENT), "POST /mis/digests/search": answers.digests([digestRow()]), [`GET /mis/digests/${d.id}`]: answers.digest(d) });
    renderApp({ path: "/mis/digest" });
    await screen.findByText("IR-2627-000004");
    expect(screen.queryByRole("link", { name: "Open the incident" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open the complaint" })).toBeNull();
  });

  it("a list link (no id) opens for a reader who may; an id link without an id shows no link", async () => {
    const d = digest({
      flags: [
        flag("facilities.waste_stored_long", { items: [item({ ref: "Ward A", label: "3 bags stored 60 hours", linkKey: "waste_handover", linkId: null, ownerStaffId: null, ownerName: null })] }),
        flag("quality.incident_overdue", { items: [item({ linkKey: "incident", linkId: null })] }),
      ],
    });
    strictApi({ "GET /auth/me": me([...PRESIDENT, "facilities.waste.handover", "quality.incident.read"]), "POST /mis/digests/search": answers.digests([digestRow()]), [`GET /mis/digests/${d.id}`]: answers.digest(d) });
    renderApp({ path: "/mis/digest" });
    expect((await screen.findByRole("link", { name: "Open Waste handover" })).getAttribute("href")).toBe("/facilities/waste/handover");
    expect(screen.queryByRole("link", { name: "Open the incident" })).toBeNull();
  });

  it("says 'No red flags today.' when none fired", async () => {
    const d = digest({ flags: [] });
    strictApi({ "GET /auth/me": me(PRESIDENT), "POST /mis/digests/search": answers.digests([digestRow({ flagCount: 0, highCount: 0 })]), [`GET /mis/digests/${d.id}`]: answers.digest(d) });
    renderApp({ path: "/mis/digest" });
    expect(await screen.findByText("No red flags today.")).toBeTruthy();
    expect(screen.getByText("No numbers were restated.")).toBeTruthy();
  });

  it("marks a shadow digest, and a digest built late", async () => {
    const d = digest({ audience: "SHADOW", late: true });
    strictApi({ "GET /auth/me": me(MS), "POST /mis/digests/search": answers.digests([digestRow({ audience: "SHADOW", late: true })]), [`GET /mis/digests/${d.id}`]: answers.digest(d) });
    renderApp({ path: "/mis/digest" });
    await screen.findByText("Shadow");
    expect(screen.getByText("Built late")).toBeTruthy();
    expect(screen.getByText(/built after 09:15/)).toBeTruthy();
    expect(screen.getByText(/Shadow digest: only the medical superintendent sees it/)).toBeTruthy();
  });

  it("says when today's digest is not built yet and shows the latest", async () => {
    const d = digest({ date: "2026-12-23" });
    strictApi({ "GET /auth/me": me(PRESIDENT), "POST /mis/digests/search": answers.digests([digestRow({ date: "2026-12-23" })]), [`GET /mis/digests/${d.id}`]: answers.digest(d) });
    renderApp({ path: "/mis/digest" });
    expect(await screen.findByText("Today's digest has not been built yet. This is the latest one, from 23 Dec 2026.")).toBeTruthy();
  });

  it("says so when no digest exists for the reader", async () => {
    strictApi({ "GET /auth/me": me(PRESIDENT), "POST /mis/digests/search": answers.digests([]) });
    renderApp({ path: "/mis/digest" });
    expect(await screen.findByText("No digest has been built for you yet.")).toBeTruthy();
  });

  it("Print opens the browser's print with the digest on a full page", async () => {
    const d = digest();
    strictApi({ "GET /auth/me": me(PRESIDENT), "POST /mis/digests/search": answers.digests([digestRow()]), [`GET /mis/digests/${d.id}`]: answers.digest(d) });
    const printed = [];
    window.print = () => printed.push(document.querySelector(".his-print-root")?.textContent ?? "");
    const { user } = renderApp({ path: "/mis/digest" });
    await user.click(await screen.findByRole("button", { name: /Print/ }));
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain("daily digest, 24 Dec 2026");
    expect(printed[0]).toContain("Incident investigations and actions overdue");
  });
});

describe("Past digests", () => {
  it("lists the digests and opens one as it was written", async () => {
    const old = digest({ id: uuid("d02"), date: "2026-12-10", audience: "SHADOW", flags: [flag("quality.incident_overdue", { rule: { id: uuid("7f2"), version: 1, validFrom: "2026-12-01T00:00:00.000Z" } })] });
    const api = strictApi({
      "GET /auth/me": me(MS),
      "POST /mis/digests/search": answers.digests([digestRow(), digestRow({ id: uuid("d02"), date: "2026-12-10", audience: "SHADOW", flagCount: 0, highCount: 0, late: true })], "next-page"),
      [`GET /mis/digests/${uuid("d02")}`]: answers.digest(old),
    });
    const { user } = renderApp({ path: "/mis/digests" });
    const table = await screen.findByRole("table", { name: "Past digests" });
    const rows = within(table).getAllByRole("row");
    expect(rows[1].textContent).toContain("24 Dec 2026");
    expect(rows[1].textContent).toContain("2 (1 high)");
    expect(rows[2].textContent).toContain("10 Dec 2026 (built late)");
    expect(rows[2].textContent).toContain("None");
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
    await user.click(within(rows[2]).getByRole("link", { name: "Open the digest of 10 Dec 2026" }));
    await screen.findByRole("heading", { level: 2, name: "Digest of 10 Dec 2026" });
    expect(await screen.findByText("Fired under rule v1 from 1 Dec 2026")).toBeTruthy();
    api.check();
  });

  it("says there are none yet", async () => {
    strictApi({ "GET /auth/me": me(MS), "POST /mis/digests/search": answers.digests([]) });
    renderApp({ path: "/mis/digests" });
    expect(await screen.findByText("No digests yet.")).toBeTruthy();
  });

  it("a digest the reader may not see is 'not found' in words", async () => {
    strictApi({ "GET /auth/me": me(PRESIDENT), [`GET /mis/digests/${uuid("d09")}`]: problem(404, "not_found", "Not found") });
    renderApp({ path: `/mis/digests/${uuid("d09")}` });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/not found/i);
  });
});

describe("Red flags now", () => {
  it("shows the live evaluation with the time it was checked, and Check again evaluates again", async () => {
    const api = strictApi({ "GET /auth/me": me(QUALITY), "POST /mis/red-flags/now": [answers.now([flag()]), answers.now([], { checkedAt: "2026-12-24T05:20:00.000Z" })] });
    const { user } = renderApp({ path: "/mis/red-flags" });
    expect(await screen.findByText("Checked at 10:42")).toBeTruthy();
    expect(screen.getByText("Incident investigations and actions overdue")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(await screen.findByText("Checked at 10:50")).toBeTruthy();
    expect(screen.getByText("No red flags today.")).toBeTruthy();
    expect(api.to("POST", "/mis/red-flags/now")).toHaveLength(2);
  });
});

describe("Red-flag rules", () => {
  it("a reader sees every rule and its history but no Change", async () => {
    const v2 = version("quality.review_overdue", { id: uuid("7a2"), version: 2, threshold: 5, reason: "Shorter limit", validFrom: "2026-12-20T05:00:00.000Z", createdBy: person("3", "Zq Medical Superintendent") });
    const rules = [ruleRow("quality.review_overdue", { current: v2, history: [v2, version("quality.review_overdue")] }), ruleRow("facilities.licence_expired")];
    strictApi({ "GET /auth/me": me(QUALITY), "GET /mis/red-flags/rules": answers.rules(rules, false) });
    const { user } = renderApp({ path: "/mis/rules" });
    const table = await screen.findByRole("table", { name: "Red-flag rules" });
    const row = within(table).getByText("Death and LAMA reviews past their limit").closest("tr");
    expect(row.textContent).toContain("High");
    expect(row.textContent).toContain("5 days");
    expect(row.textContent).toContain("On");
    expect(row.textContent).toContain("2 since 20 Dec 2026");
    expect(screen.queryByRole("button", { name: /^Change/ })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "History of Death and LAMA reviews past their limit" }));
    expect(await screen.findByText(/Version 2 from 20 Dec 2026: 5 days.*Shorter limit \(by Zq Medical Superintendent\)/)).toBeTruthy();
    expect(screen.getByText(/Version 1 from 1 Dec 2026: 7 days.*Starting version/)).toBeTruthy();
  });

  it("the superintendent changes a rule after re-login: the same key and body are sent again", async () => {
    const created = version("quality.review_overdue", { id: uuid("7a2"), version: 2, threshold: 5, reason: "Shorter limit please", validFrom: "2026-12-24T06:00:00.000Z" });
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/red-flags/owner-options": answers.ownerOptions(), "GET /mis/red-flags/rules": answers.rules(RULES, true),
      "POST /mis/red-flags/rules/quality.review_overdue/versions": [REAUTH, answers.version(created)],
      "POST /auth/reauth": new Response(null, { status: 204 }),
    });
    const { user } = renderApp({ path: "/mis/rules" });
    await user.click(await screen.findByRole("button", { name: "Change Death and LAMA reviews past their limit" }));
    const dialog = await screen.findByRole("dialog", { name: "Change red flag" });
    const threshold = within(dialog).getByLabelText(/^Threshold/);
    await user.clear(threshold);
    await user.type(threshold, "5");
    await user.selectOptions(within(dialog).getByLabelText("Level"), "Medium");
    await user.type(within(dialog).getByLabelText(/Reason/), "Shorter limit please");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    const confirm = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(confirm).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(confirm).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Change red flag" })).toBeNull());
    const sent = api.to("POST", "/mis/red-flags/rules/quality.review_overdue/versions");
    expect(sent).toHaveLength(2);
    expect(sent[0].body).toEqual({ basedOnVersion: 1, threshold: 5, severity: "MEDIUM", owner: { kind: "ROLE", roleCode: "quality_team" }, enabled: true, reason: "Shorter limit please" });
    expect(sent[1].body).toEqual(sent[0].body);
    expect(sent[1].headers["Idempotency-Key"]).toBe(sent[0].headers["Idempotency-Key"]);
    expect(api.to("GET", "/mis/red-flags/rules").length).toBeGreaterThanOrEqual(2);
  });

  it("offers every role by its real name and any staff member, searchable, and sends the chosen person", async () => {
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/red-flags/owner-options": answers.ownerOptions(),
      "GET /mis/red-flags/rules": answers.rules(RULES, true),
      "POST /mis/red-flags/rules/quality.review_overdue/versions": answers.version(version("quality.review_overdue", { version: 2, owner: staffOwner(BHAVNA), reason: "Named owner" })),
    });
    const { user } = renderApp({ path: "/mis/rules" });
    await user.click(await screen.findByRole("button", { name: /^Change Death/ }));
    const dialog = await screen.findByRole("dialog", { name: "Change red flag" });
    // A role beyond the defaults (HR manager is not this rule's default owner), by its real name.
    await user.click((await within(dialog).findAllByLabelText("Owner role"))[0]);
    expect(await screen.findByRole("option", { name: "HR manager" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Billing head" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.click(within(dialog).getByText("A person"));
    const person = within(dialog).getAllByLabelText("Owner person")[0];
    await user.click(person);
    await user.type(person, "EMP-2002");
    expect(screen.queryByRole("option", { name: /Chetan/ })).toBeNull();
    await user.click(await screen.findByRole("option", { name: "Zq Bhavna Quality (EMP-2002), Quality officer" }));
    await user.type(within(dialog).getByLabelText(/Reason/), "Named owner");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    await waitFor(() => expect(api.to("POST", "/mis/red-flags/rules/quality.review_overdue/versions")).toHaveLength(1));
    expect(api.to("POST", "/mis/red-flags/rules/quality.review_overdue/versions")[0].body.owner).toEqual({ kind: "STAFF", staffId: BHAVNA.staffId });
  });

  it("reads the owner options only when the form opens, and never for a reader who cannot change", async () => {
    const api = strictApi({ "GET /auth/me": me(MS), "GET /mis/red-flags/owner-options": answers.ownerOptions(), "GET /mis/red-flags/rules": answers.rules(RULES, true) });
    const { user } = renderApp({ path: "/mis/rules" });
    await screen.findByRole("table", { name: "Red-flag rules" });
    expect(api.to("GET", "/mis/red-flags/owner-options")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: /^Change Death/ }));
    await screen.findByRole("dialog", { name: "Change red flag" });
    await waitFor(() => expect(api.to("GET", "/mis/red-flags/owner-options")).toHaveLength(1));
  });

  it("the quality team reading the rules never calls the owner options", async () => {
    const api = strictApi({ "GET /auth/me": me(QUALITY), "GET /mis/red-flags/rules": answers.rules(RULES, false) });
    renderApp({ path: "/mis/rules" });
    await screen.findByRole("table", { name: "Red-flag rules" });
    expect(api.to("GET", "/mis/red-flags/owner-options")).toHaveLength(0);
  });

  it("refuses an unchanged rule, a threshold outside the range and a missing reason before sending anything", async () => {
    const api = strictApi({ "GET /auth/me": me(MS), "GET /mis/red-flags/owner-options": answers.ownerOptions(), "GET /mis/red-flags/rules": answers.rules(RULES, true) });
    const { user } = renderApp({ path: "/mis/rules" });
    await user.click(await screen.findByRole("button", { name: /^Change Death/ }));
    const dialog = await screen.findByRole("dialog", { name: "Change red flag" });
    await user.type(within(dialog).getByLabelText(/Reason/), "Looks the same");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect(await within(dialog).findByText(/Nothing was changed/)).toBeTruthy();
    const threshold = within(dialog).getByLabelText(/^Threshold/);
    await user.clear(threshold);
    await user.type(threshold, "99");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect(await within(dialog).findByText("Choose a number from 1 to 30 days.")).toBeTruthy();
    await user.clear(threshold);
    await user.type(threshold, "6");
    await user.clear(within(dialog).getByLabelText(/Reason/));
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect(await within(dialog).findByText(/Write the reason/)).toBeTruthy();
    expect(api.to("POST", "/mis/red-flags/rules/quality.review_overdue/versions")).toHaveLength(0);
  });

  it("a stale change says someone changed it first and the page reloads the rules", async () => {
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/red-flags/owner-options": answers.ownerOptions(), "GET /mis/red-flags/rules": [answers.rules(RULES, true), answers.rules([ruleRow("quality.review_overdue", { current: version("quality.review_overdue", { version: 2, threshold: 3, reason: "Someone else" }) }), ruleRow("facilities.licence_expired")], true)],
      "POST /mis/red-flags/rules/quality.review_overdue/versions": problem(409, "redflag_rule_stale", "Stale"),
    });
    const { user } = renderApp({ path: "/mis/rules" });
    await user.click(await screen.findByRole("button", { name: /^Change Death/ }));
    const dialog = await screen.findByRole("dialog", { name: "Change red flag" });
    const threshold = within(dialog).getByLabelText(/^Threshold/);
    await user.clear(threshold);
    await user.type(threshold, "6");
    await user.type(within(dialog).getByLabelText(/Reason/), "My change");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Someone else changed this red flag first/);
    await waitFor(() => expect(api.to("GET", "/mis/red-flags/rules")).toHaveLength(2));
    // The dialog still carries the version it was opened on: it never silently re-bases.
    expect(api.to("POST", "/mis/red-flags/rules/quality.review_overdue/versions")[0].body.basedOnVersion).toBe(1);
  });

  it("says the owner was not found in words", async () => {
    strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/red-flags/owner-options": answers.ownerOptions(), "GET /mis/red-flags/rules": answers.rules(RULES, true),
      "POST /mis/red-flags/rules/quality.review_overdue/versions": problem(422, "redflag_owner_not_found", "No owner"),
    });
    const { user } = renderApp({ path: "/mis/rules" });
    await user.click(await screen.findByRole("button", { name: /^Change Death/ }));
    const dialog = await screen.findByRole("dialog", { name: "Change red flag" });
    await user.click(within(dialog).getByRole("switch"));
    await user.type(within(dialog).getByLabelText(/Reason/), "Switch it off");
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/owner could not be found/);
  });
});

describe("Digest audience", () => {
  it("says shadow when no date is set, and sets the date after re-login", async () => {
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/digest-setting": [answers.setting(), answers.setting({ current: setting({ liveFrom: "2027-01-02" }), history: [setting({ liveFrom: "2027-01-02" })] })],
      "POST /mis/digest-setting": [REAUTH, answers.settingSaved()],
      "POST /auth/reauth": new Response(null, { status: 204 }),
    });
    const { user } = renderApp({ path: "/mis/audience" });
    expect(await screen.findByText("Shadow: only you see the digest.")).toBeTruthy();
    await user.type(screen.getByLabelText(/The president receives the digest from/), "2027-01-02");
    await user.type(screen.getByLabelText(/Reason/), "Two weeks of shadow done");
    await user.click(screen.getByRole("button", { name: "Save the date" }));
    const confirm = await screen.findByRole("dialog", { name: "Confirm it is you" });
    await user.type(within(confirm).getByLabelText("Your password"), "a long pass phrase");
    await user.click(within(confirm).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.to("POST", "/mis/digest-setting")).toHaveLength(2));
    expect(api.to("POST", "/mis/digest-setting")[1].body).toEqual({ liveFrom: "2027-01-02", reason: "Two weeks of shadow done" });
    expect(api.to("POST", "/mis/digest-setting")[1].headers["Idempotency-Key"]).toBe(api.to("POST", "/mis/digest-setting")[0].headers["Idempotency-Key"]);
    expect(await screen.findByText("Shadow: only you see the digest. The president receives it from 2 Jan 2027.")).toBeTruthy();
  });

  it("says the president receives the digest when the date has come", async () => {
    strictApi({ "GET /auth/me": me(MS), "GET /mis/digest-setting": answers.setting({ current: setting(), history: [setting()], audienceToday: "LIVE" }) });
    renderApp({ path: "/mis/audience" });
    expect(await screen.findByText("The president receives the digest from 20 Dec 2026.")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Settings" }).textContent).toContain("Two weeks of shadow done");
  });

  it("refuses a date that is not a date before sending, and a date in the past in words", async () => {
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/digest-setting": answers.setting(),
      "POST /mis/digest-setting": problem(422, "digest_audience_date_not_allowed", "Not allowed", { reason: "IN_THE_PAST" }),
    });
    const { user } = renderApp({ path: "/mis/audience" });
    const date = await screen.findByLabelText(/The president receives the digest from/);
    await user.type(date, "tomorrow");
    await user.type(screen.getByLabelText(/Reason/), "Because I said so");
    await user.click(screen.getByRole("button", { name: "Save the date" }));
    expect(await screen.findByText("Enter a real date as YYYY-MM-DD")).toBeTruthy();
    expect(api.to("POST", "/mis/digest-setting")).toHaveLength(0);
    await user.clear(date);
    await user.type(date, "2026-12-01");
    await user.click(screen.getByRole("button", { name: "Save the date" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Choose today or a later date");
  });

  it("is not for a reader without the manage permission", async () => {
    strictApi({ "GET /auth/me": me(PRESIDENT) });
    renderApp({ path: "/mis/audience" });
    expect(await screen.findByText(/do not have access to this screen/)).toBeTruthy();
  });
});

describe("Daily numbers", () => {
  it("shows the frozen values for the last week, a restated value with both numbers, a dash for a missing one, derived figures and rupees", async () => {
    const base = answers.numbers().body;
    const body = {
      ...base,
      days: base.days.map((d, i) => (i === 0 ? { ...d, values: d.values.map((v) => (v.code === "opd.visits" ? { ...v, value: 14, restated: { newValue: 15, foundOn: "2026-12-21" } } : v)) } : { ...d, frozen: false })),
      restatements: [restatement({ date: "2026-12-22", code: "opd.visits", label: "OPD visits", frozenValue: 14, newValue: 15, foundOn: "2026-12-21" })],
    };
    const api = strictApi({ "GET /auth/me": me(PRESIDENT), "POST /mis/numbers/search": answers.numbers(body) });
    renderApp({ path: "/mis/numbers" });
    const table = await screen.findByRole("table", { name: "Daily numbers" });
    expect(api.to("POST", "/mis/numbers/search")[0].body).toEqual({ from: "2026-12-17", to: "2026-12-23" });
    const rows = within(table).getAllByRole("row");
    expect(rows[1].textContent).toContain("22 Dec 2026");
    expect(rows[1].textContent).toContain("14, restated 15 on 21 Dec 2026");
    expect(rows[1].textContent).toContain("\u20B91,23,456.00");
    expect(rows[1].textContent).toContain("12.5%");
    expect(rows[2].textContent).toContain("23 Dec 2026 (not frozen yet)");
    expect(screen.getByText("OPD visits on 22 Dec 2026 was 14, now 15 (found 21 Dec 2026)")).toBeTruthy();
    expect(screen.getAllByText(/\(provisional\)/).length).toBeGreaterThan(0);
  });

  it("asks for another range, and refuses one over 92 days before sending", async () => {
    const api = strictApi({ "GET /auth/me": me(MS), "POST /mis/numbers/search": answers.numbers() });
    const { user } = renderApp({ path: "/mis/numbers" });
    await screen.findByRole("table", { name: "Daily numbers" });
    const from = screen.getByLabelText("From");
    await user.clear(from);
    await user.type(from, "2026-01-01");
    await user.click(screen.getByRole("button", { name: "Show" }));
    expect(await screen.findByText("Choose the first date before the last, and at most 92 days")).toBeTruthy();
    expect(api.to("POST", "/mis/numbers/search")).toHaveLength(1);
    await user.clear(from);
    await user.type(from, "2026-12-20");
    await user.click(screen.getByRole("button", { name: "Show" }));
    await waitFor(() => expect(api.to("POST", "/mis/numbers/search")).toHaveLength(2));
    expect(api.to("POST", "/mis/numbers/search")[1].body).toEqual({ from: "2026-12-20", to: "2026-12-23" });
  });
});

describe("words", () => {
  it("says every problem code of the slice in plain words", () => {
    for (const code of ["REDFLAG_RULE_UNCHANGED", "REDFLAG_SIGNAL_UNKNOWN", "REDFLAG_RULE_STALE", "REDFLAG_OWNER_NOT_FOUND"]) expect(MIS_PROBLEM_WORDS[PROBLEM[code]], code).toMatch(/\w/);
    expect(misRefusalText({ code: PROBLEM.REDFLAG_THRESHOLD_OUT_OF_RANGE, problem: { min: 1, max: 30, unit: "DAYS" } })).toBe("Choose a number from 1 to 30 days.");
    expect(misRefusalText({ code: PROBLEM.REDFLAG_THRESHOLD_OUT_OF_RANGE, problem: { min: 24, max: 96, unit: "HOURS" } })).toBe("Choose a number from 24 to 96 hours.");
    expect(misRefusalText({ code: PROBLEM.DIGEST_AUDIENCE_DATE_NOT_ALLOWED, reason: "INVALID" })).toBe("Enter the date as YYYY-MM-DD");
    expect(misRefusalText({ code: PROBLEM.DIGEST_AUDIENCE_DATE_NOT_ALLOWED, problem: { reason: "IN_THE_PAST" } })).toBe("Choose today or a later date");
    expect(misRefusalText(null)).toBeNull();
  });
});
