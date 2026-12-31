// @vitest-environment jsdom
// The monthly MIS screens (slice 37): the Governance menu entries, the pack page (every status badge, no number without a signed definition, Release now after
// re-login, Print), the KPI dictionary and Propose a definition, the approval Review component, My scorecard and Scorecards (department hidden or shown, Raise a query
// with its refusals), Scorecard queries (Answer) and Monthly audience (and its refusals). The API is faked at fetch with schema-validated answers; the clock is fixed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { PROBLEM } from "@his/shared/problems";
import { json, me, renderApp } from "../../test/render.jsx";
import { PLACES, visibleNav } from "../../app/navigation.js";
import { APPROVAL_KINDS } from "../../app/approval-kinds.js";
import { KpiDefinitionReview } from "./KpiDefinitionReview.jsx";
import { MIS_PROBLEM_WORDS, misRefusalText } from "./words.js";
import { ASHA, DOCTOR, answers, definition, kpiRow, monthlySetting, pack, packRow, problem, query, queryRow, scValue, scorecard, scorecardRow, strictApi, uuid } from "./mis.fixtures.js";

const MS = ["mis.kpi.read", "mis.kpi.sign", "mis.monthly.read", "mis.monthly.manage"];
const QUALITY = ["mis.kpi.read", "mis.kpi.propose", "mis.monthly.read"];
const HOD = ["mis.kpi.read", "mis.monthly.read", "mis.scorecard.department"];
const PRESIDENT = ["mis.kpi.read", "mis.monthly.read", "mis.scorecard.all"];
const DOCTOR_CODES = ["mis.scorecard.own"];
const REAUTH = json(403, { code: "reauth_required", title: "Confirm it is you" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T06:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const canFrom = (codes) => (code, { hospitalWide = false } = {}) => codes.includes(code) && (hospitalWide || true);
const govern = (codes) => visibleNav(canFrom(codes), APPROVAL_KINDS).flatMap((g) => (g.id === "governance" ? g.items.map((i) => i.label) : []));
const confirmWith = async (user) => {
  const confirm = await screen.findByRole("dialog", { name: "Confirm it is you" });
  await user.type(within(confirm).getByLabelText("Your password"), "a long pass phrase");
  await user.click(within(confirm).getByRole("button", { name: "Confirm" }));
};

describe("the monthly MIS menu", () => {
  it("shows each place only to the holders of its permission", () => {
    expect(govern(MS)).toEqual(["Monthly MIS", "KPI dictionary", "Scorecards", "Scorecard queries", "Monthly audience"]);
    expect(govern(QUALITY)).toEqual(["Monthly MIS", "KPI dictionary"]);
    expect(govern(HOD)).toEqual(["Monthly MIS", "KPI dictionary", "Scorecards"]);
    expect(govern(PRESIDENT)).toEqual(["Monthly MIS", "KPI dictionary", "Scorecards"]);
    expect(govern(DOCTOR_CODES)).toEqual([]);
    expect(govern([])).toEqual([]);
  });
  it("My scorecard is a user-menu place for the holder of mis.scorecard.own only", () => {
    expect(PLACES.myScorecard.mayOpen(canFrom(DOCTOR_CODES))).toBe(true);
    expect(PLACES.myScorecard.mayOpen(canFrom(MS))).toBe(false);
    expect(PLACES.myScorecard.to).toBe("/mis/my-scorecard");
  });
  it("a reader without the permission is told so on a direct visit", async () => {
    strictApi({ "GET /auth/me": me(DOCTOR_CODES) });
    renderApp({ path: "/mis/monthly-audience" });
    expect(await screen.findByText(/do not have access to this screen/)).toBeTruthy();
  });
});

describe("Monthly MIS", () => {
  it("lists the packs by month with audience, built late, release and the count without a number", async () => {
    strictApi({
      "GET /auth/me": me(MS),
      "POST /mis/monthly/packs/search": answers.packs([
        packRow(),
        packRow({ id: uuid("b02"), month: "2026-10", late: true, released: true, releasedAt: "2026-11-04T01:00:00.000Z", noNumberCount: 0 }),
        packRow({ id: uuid("b03"), month: "2026-09", audience: "SHADOW" }),
      ]),
    });
    renderApp({ path: "/mis/monthly" });
    const table = await screen.findByRole("table", { name: "Monthly packs" });
    const nov = within(table).getByRole("link", { name: "November 2026" }).closest("tr");
    expect(nov.textContent).toContain("Live");
    expect(nov.textContent).toContain("Shared on");
    expect(nov.textContent).toContain("5 of 32");
    const oct = within(table).getByRole("link", { name: "October 2026" }).closest("tr");
    expect(oct.textContent).toContain("Built late");
    expect(oct.textContent).toContain("Released on");
    expect(within(table).getByRole("link", { name: "September 2026" }).closest("tr").textContent).toContain("Not released (shadow)");
  });
});

describe("the pack page", () => {
  const open = (p = pack(), codes = MS) => {
    const api = strictApi({ "GET /auth/me": me(codes), [`GET /mis/monthly/packs/${p.id}`]: answers.pack(p) });
    return { api, ...renderApp({ path: `/mis/monthly/${p.id}` }) };
  };

  it("shows Activity, Finance and Quality indicators; every status badge; no number on a KPI without a signed definition", async () => {
    open();
    await screen.findByRole("heading", { level: 2, name: "Monthly MIS: November 2026" });
    expect(screen.getByText("5 of 32 KPIs have no number")).toBeTruthy();
    const activity = within(screen.getByRole("region", { name: "Activity" })).getByRole("table");
    const visits = within(activity).getByText("OPD visits").closest("tr");
    expect(visits.textContent).toContain("1,234");
    expect(visits.textContent).toContain("Signed v1");
    expect(visits.textContent).toContain("1,100");
    const arrivals = within(activity).getByText("Emergency arrivals").closest("tr");
    expect(within(arrivals).getByText("Not signed")).toBeTruthy();
    expect(arrivals.textContent).not.toMatch(/\d/);
    const adm = within(activity).getByText("Admissions").closest("tr");
    expect(within(adm).getByText("Needs re-signing")).toBeTruthy();
    expect(adm.textContent).not.toMatch(/\d/);
    const occupancy = within(activity).getByText("Bed occupancy").closest("tr");
    expect(occupancy.textContent).toContain("72.5%");
    expect(occupancy.textContent).toContain("80.0%");
    const finance = within(screen.getByRole("region", { name: "Finance" })).getByRole("table");
    expect(within(finance).getByText("Collections").closest("tr").textContent).toContain("9,87,654.00");
    const quality = within(screen.getByRole("region", { name: "Quality indicators" })).getByRole("table");
    expect(within(quality).getByText("Inpatient mortality rate").closest("tr").textContent).toContain("No data");
    expect(within(quality).getByText("Central line infections per 1000 device-days").closest("tr").textContent).toContain("No data source");
    expect(screen.queryByRole("button", { name: "Release now" })).toBeNull();
    expect(screen.getByText(/Shared with heads of department and the president on/)).toBeTruthy();
  });

  it("marks a pack built late and says when a released pack was released", async () => {
    open(pack({ late: true, release: { releasedAt: "2026-12-03T05:00:00.000Z", early: false, reason: null, releasedBy: null } }));
    await screen.findByText("Built late");
    expect(screen.getByText(/^Released on 3 Dec 2026/)).toBeTruthy();
  });

  it("a shadow pack says it is never released and offers no Release now", async () => {
    open(pack({ audience: "SHADOW" }));
    await screen.findByText(/Shadow pack: only the medical superintendent sees it/);
    expect(screen.queryByRole("button", { name: "Release now" })).toBeNull();
  });

  it("Release now asks for a reason and a fresh password, then sends the same key and body again", async () => {
    const p = pack({ youCan: { release: true } });
    const api = strictApi({
      "GET /auth/me": me(MS),
      [`GET /mis/monthly/packs/${p.id}`]: [answers.pack(p), answers.pack(pack({ release: { releasedAt: "2026-12-24T06:00:00.000Z", early: true, reason: "Doctors had their window", releasedBy: null } }))],
      [`POST /mis/monthly/packs/${p.id}/release`]: [REAUTH, answers.released()],
      "POST /auth/reauth": new Response(null, { status: 204 }),
    });
    const { user } = renderApp({ path: `/mis/monthly/${p.id}` });
    await user.click(await screen.findByRole("button", { name: "Release now" }));
    const dialog = await screen.findByRole("dialog", { name: "Release now" });
    await user.click(within(dialog).getByRole("button", { name: "Release the pack" }));
    expect(await within(dialog).findByText(/Write the reason/)).toBeTruthy();
    expect(api.to("POST", `/mis/monthly/packs/${p.id}/release`)).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reason/), "Doctors had their window");
    await user.click(within(dialog).getByRole("button", { name: "Release the pack" }));
    await confirmWith(user);
    await waitFor(() => expect(api.to("POST", `/mis/monthly/packs/${p.id}/release`)).toHaveLength(2));
    const sent = api.to("POST", `/mis/monthly/packs/${p.id}/release`);
    expect(sent[1].body).toEqual({ reason: "Doctors had their window" });
    expect(sent[1].headers["Idempotency-Key"]).toBe(sent[0].headers["Idempotency-Key"]);
    expect(await screen.findByText(/Released on 24 Dec 2026.*released early/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Release now" })).toBeNull();
  });

  it("says in words that a shadow or already released pack cannot be released", async () => {
    const p = pack({ youCan: { release: true } });
    strictApi({
      "GET /auth/me": me(MS),
      [`GET /mis/monthly/packs/${p.id}`]: answers.pack(p),
      [`POST /mis/monthly/packs/${p.id}/release`]: problem(409, "monthly_pack_released"),
    });
    const { user } = renderApp({ path: `/mis/monthly/${p.id}` });
    await user.click(await screen.findByRole("button", { name: "Release now" }));
    const dialog = await screen.findByRole("dialog", { name: "Release now" });
    await user.type(within(dialog).getByLabelText(/Reason/), "Doctors had their window");
    await user.click(within(dialog).getByRole("button", { name: "Release the pack" }));
    expect(await within(dialog).findByText("This pack was already released.")).toBeTruthy();
  });

  it("Print opens the browser's print dialog", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: /Print/ }));
    expect(print).toHaveBeenCalledTimes(1);
  });
});

describe("KPI dictionary", () => {
  const KPIS = [
    kpiRow("opd_visits"),
    kpiRow("emergency_arrivals", { status: "UNSIGNED", current: null }),
    kpiRow("admissions", { status: "NEEDS_RESIGNING", pending: { approvalId: uuid("a05"), proposedBy: ASHA, proposedAt: "2026-12-22T05:00:00.000Z" } }),
    kpiRow("clabsi_rate", { status: "NO_SOURCE" }),
  ];
  it("lists each KPI with its status, signed version, what the code counts, target and History; a pending proposal says it waits", async () => {
    strictApi({ "GET /auth/me": me(QUALITY), "GET /mis/kpis": answers.kpis(KPIS) });
    renderApp({ path: "/mis/kpis" });
    const activity = within(await screen.findByRole("region", { name: "Activity" })).getByRole("table");
    const visits = within(activity).getByText("OPD visits").closest("tr");
    expect(visits.textContent).toContain("Signed");
    expect(visits.textContent).toContain("Signed v1");
    expect(visits.textContent).toContain("The total of the daily number over the days of the month");
    expect(within(visits).getByRole("link", { name: "History of OPD visits" }).getAttribute("href")).toBe("/mis/kpis/opd_visits");
    expect(within(within(activity).getByText("Emergency arrivals").closest("tr")).getByText("Not signed")).toBeTruthy();
    const adm = within(activity).getByText("Admissions").closest("tr");
    expect(within(adm).getByText("Needs re-signing")).toBeTruthy();
    expect(within(adm).getByText("Waiting for signature")).toBeTruthy();
    const quality = within(screen.getByRole("region", { name: "Quality indicators" })).getByRole("table");
    expect(within(quality).getByText("Central line infections per 1000 device-days").closest("tr").textContent).toContain("No data source");
  });

  it("a KPI page shows its history, and Propose a definition only to the quality team", async () => {
    const k = kpiRow("opd_visits");
    strictApi({ "GET /auth/me": me(MS), "GET /mis/kpis": answers.kpis([k], { propose: false, sign: true }), "GET /mis/kpis/opd_visits/versions": answers.kpiVersions(k, [definition("opd_visits", { version: 2, meaning: "Second wording of the visit count.", reason: "Clearer words" }), definition("opd_visits")]) });
    renderApp({ path: "/mis/kpis/opd_visits" });
    expect(await screen.findByRole("heading", { level: 2, name: "OPD visits" })).toBeTruthy();
    const v2 = screen.getByRole("group", { name: "Version 2" }, { hidden: true }).textContent;
    expect(v2).toContain("Second wording");
    expect(screen.getByText(/Version 1, signed/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Propose a definition" })).toBeNull();
  });

  it("proposes a definition without a target range: no target field, the request carries target null", async () => {
    const k = kpiRow("opd_visits");
    expect(k.targetRange).toBeNull();
    const api = strictApi({
      "GET /auth/me": me(QUALITY),
      "GET /mis/kpis": answers.kpis([k], { propose: true, sign: false }),
      "GET /mis/kpis/opd_visits/versions": answers.kpiVersions(k),
      "POST /mis/kpis/opd_visits/proposals": answers.proposed("opd_visits"),
    });
    const { user } = renderApp({ path: "/mis/kpis/opd_visits" });
    await user.click(await screen.findByRole("button", { name: "Propose a definition" }));
    const form = await screen.findByRole("form", { name: "Propose a definition" });
    expect(within(form).queryByLabelText(/^Target/)).toBeNull();
    await user.clear(within(form).getByLabelText(/Meaning/));
    await user.type(within(form).getByLabelText(/Meaning/), "Short");
    await user.type(within(form).getByLabelText(/Reason/), "Clearer words");
    await user.click(within(form).getByRole("button", { name: "Send for signature" }));
    expect((await within(form).findAllByText(/Write what the KPI means/)).length).toBeGreaterThan(0);
    expect(api.to("POST", "/mis/kpis/opd_visits/proposals")).toHaveLength(0);
    await user.clear(within(form).getByLabelText(/Meaning/));
    await user.type(within(form).getByLabelText(/Meaning/), "Outpatient visits completed in the month.");
    await user.click(within(form).getByRole("button", { name: "Send for signature" }));
    await screen.findByText(/waits for the medical superintendent's signature/);
    const sent = api.to("POST", "/mis/kpis/opd_visits/proposals");
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ meaning: "Outpatient visits completed in the month.", numerator: null, denominator: null, exclusions: null, target: null, reason: "Clearer words" });
    expect(sent[0].headers["Idempotency-Key"]).toBeTruthy();
  });

  it("proposes with a target inside the range, refuses one outside it before sending, and says a pending proposal blocks another", async () => {
    const k = kpiRow("bed_occupancy");
    expect(k.targetRange).not.toBeNull();
    const api = strictApi({
      "GET /auth/me": me(QUALITY),
      "GET /mis/kpis": answers.kpis([k], { propose: true, sign: false }),
      "GET /mis/kpis/bed_occupancy/versions": answers.kpiVersions(k, [definition("bed_occupancy")]),
      "POST /mis/kpis/bed_occupancy/proposals": [problem(409, "kpi_proposal_pending"), answers.proposed("bed_occupancy")],
    });
    const { user } = renderApp({ path: "/mis/kpis/bed_occupancy" });
    await user.click(await screen.findByRole("button", { name: "Propose a definition" }));
    const form = await screen.findByRole("form", { name: "Propose a definition" });
    const target = within(form).getByLabelText(/^Target/);
    await user.type(target, "99999999");
    await user.type(within(form).getByLabelText(/Reason/), "Set a target");
    await user.click(within(form).getByRole("button", { name: "Send for signature" }));
    expect(await within(form).findByText(/outside the allowed range/)).toBeTruthy();
    expect(api.to("POST", "/mis/kpis/bed_occupancy/proposals")).toHaveLength(0);
    await user.clear(target);
    await user.type(target, "800");
    await user.click(within(form).getByRole("button", { name: "Send for signature" }));
    expect(await within(form).findByText(/already waiting for the medical superintendent's signature/)).toBeTruthy();
    expect(api.to("POST", "/mis/kpis/bed_occupancy/proposals")[0].body.target).toBe(800);
  });

  it("words the target refusal of the server with the range", () => {
    expect(misRefusalText({ code: PROBLEM.KPI_TARGET_OUT_OF_RANGE, problem: { min: 0, max: 1000, unit: "PERCENT_TENTHS" } })).toContain("0.0% to 100.0%");
    expect(MIS_PROBLEM_WORDS[PROBLEM.KPI_DEFINITION_UNCHANGED]).toMatch(/Nothing is different/);
  });
});

describe("the KPI definition review", () => {
  // The detail as the kind's describe() returns it.
  const detail = (over = {}) => ({
    kpi: { code: "opd_visits", label: "OPD visits", category: "ACTIVITY", unit: "COUNT", source: "The total of the daily number over the days of the month.", formulaVersion: 2, formulaKind: "DAILY_SUM", targetRange: null },
    proposed: { meaning: "Outpatient visits completed in the month.", numerator: null, denominator: null, exclusions: "Cancelled visits", target: null, formulaVersion: 2, reason: "Clearer words" },
    current: { version: 1, meaning: "The number of outpatient visits completed in the month.", numerator: null, denominator: null, exclusions: null, target: 5, formulaVersion: 1, signedAt: "2026-11-02T04:30:00.000Z" },
    formulaVersionIsCurrent: true,
    proposedBy: { staffId: "00000000-0000-4000-8000-000000000001", fullName: "Zq Asha Quality" },
    ...over,
  });
  const show = (d) => {
    strictApi({ "GET /auth/me": me(MS) });
    renderApp({ routes: [{ path: "/", element: <KpiDefinitionReview request={{ status: "PENDING", requestedBy: { displayName: "Zq Asha Quality" } }} detail={d} /> }], path: "/" });
  };
  it("shows the proposed text beside the signed version, what the code counts, the formula version and the target", async () => {
    show(detail());
    expect(await screen.findByText("Zq Asha Quality proposes a definition for OPD visits. It counts only once you sign it.")).toBeTruthy();
    const signed = screen.getByRole("group", { name: /Signed version 1/ });
    expect(signed.textContent).toContain("The number of outpatient visits completed in the month.");
    expect(signed.textContent).toContain("5");
    const proposed = screen.getByRole("group", { name: "Proposed" });
    expect(proposed.textContent).toContain("Cancelled visits");
    expect(proposed.textContent).toContain("No target");
    const counts = screen.getByRole("group", { name: "What the code counts" });
    expect(counts.textContent).toContain("The total of the daily number over the days of the month.");
    expect(counts.textContent).toContain("Formula version2");
    expect(counts.textContent).toContain("signed version was written for formula version 1");
  });
  it("says a proposal whose formula version has moved on cannot be signed", async () => {
    show(detail({ formulaVersionIsCurrent: false, kpi: { ...detail().kpi, formulaVersion: 3 } }));
    expect(await screen.findByText(/It cannot be signed: reject it, and propose the definition again/)).toBeTruthy();
    expect(screen.getByText(/formula version 3 now/)).toBeTruthy();
  });
  it("says so when the detail cannot be read", async () => {
    show({});
    expect(await screen.findByText("The proposed definition could not be read. Reload the page.")).toBeTruthy();
  });
  it("is wired as the Review of the kind mis.kpi_definition", () => {
    expect(APPROVAL_KINDS["mis.kpi_definition"]).toMatchObject({ approvePermission: "mis.kpi.sign", proposePermission: "mis.kpi.propose" });
  });
});

describe("My scorecard", () => {
  const mine = (sc) =>
    strictApi({
      "GET /auth/me": me(DOCTOR_CODES, { staffId: DOCTOR.staffId }),
      "POST /mis/scorecards/mine/search": answers.scorecards([scorecardRow(), scorecardRow({ id: uuid("c12"), month: "2026-10", released: true, releasedAt: "2026-11-04T01:00:00.000Z" })]),
      [`GET /mis/scorecards/${uuid("c11")}`]: sc,
    });

  it("shows my numbers with badges, hides the department with fewer than 3 doctors and says when it is shared", async () => {
    mine(answers.scorecard());
    renderApp({ path: "/mis/my-scorecard" });
    await screen.findByRole("heading", { level: 3, name: "November 2026" });
    const numbers = within(screen.getByRole("region", { name: "Numbers" })).getByRole("table");
    const consult = within(numbers).getByText("OPD consultations").closest("tr");
    expect(consult.textContent).toContain("210");
    expect(consult.textContent).toContain("Signed v1");
    expect(within(within(numbers).getByText("Patient feedback, average score").closest("tr")).getByText("No data")).toBeTruthy();
    const deaths = within(numbers).getByText("Deaths").closest("tr");
    expect(within(deaths).getByText("Not signed")).toBeTruthy();
    expect(deaths.textContent).not.toMatch(/\d/);
    expect(screen.getByText("Not shown: fewer than 3 doctors in the department")).toBeTruthy();
    expect(screen.getByText(/Shared with your head of department and the president on 4 Dec 2026/)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Month" })).toBeTruthy();
  });

  it("shows the department figure when it is shown", async () => {
    mine(answers.scorecard(scorecard({ department: { shown: true, doctorCount: 4, values: [{ code: "doc_opd_consultations", label: "OPD consultations", unit: "COUNT", value: 800, numerator: 800, denominator: null, doctorCount: 4 }] } })));
    renderApp({ path: "/mis/my-scorecard" });
    const table = await screen.findByRole("table", { name: "Department figures" });
    expect(within(table).getByText("OPD consultations").closest("tr").textContent).toContain("800");
    expect(screen.queryByText(/Not shown: fewer than 3/)).toBeNull();
  });

  it("raises a query: the form says not to write patient names, refuses short text, sends with a key and shows the query", async () => {
    const q = query();
    const api = strictApi({
      "GET /auth/me": me(DOCTOR_CODES, { staffId: DOCTOR.staffId }),
      "POST /mis/scorecards/mine/search": answers.scorecards(),
      [`GET /mis/scorecards/${uuid("c11")}`]: [answers.scorecard(), answers.scorecard(scorecard({ queries: [q, query({ id: uuid("d12"), text: "Answered one, thank you.", answer: { id: uuid("d13"), text: "Counted again, the number stands.", answeredAt: "2026-12-03T05:00:00.000Z", answeredBy: { staffId: uuid("5b3"), fullName: "Zq Medical Superintendent" } } })] }))],
      [`POST /mis/scorecards/${uuid("c11")}/queries`]: answers.queryRaised(q),
    });
    const { user } = renderApp({ path: "/mis/my-scorecard" });
    const form = await screen.findByRole("form", { name: "Raise a query" });
    expect(within(form).getByText(/Do not write patient names or numbers/)).toBeTruthy();
    await user.type(within(form).getByLabelText(/Your query/), "Hi");
    await user.click(within(form).getByRole("button", { name: "Raise a query" }));
    expect(await within(form).findByText(/Write the reason|at least 5 characters/)).toBeTruthy();
    expect(api.to("POST", `/mis/scorecards/${uuid("c11")}/queries`)).toHaveLength(0);
    await user.clear(within(form).getByLabelText(/Your query/));
    await user.type(within(form).getByLabelText(/Your query/), "The OPD count looks low for my clinic days.");
    await user.click(within(form).getByRole("button", { name: "Raise a query" }));
    const sent = await waitFor(() => {
      const s = api.to("POST", `/mis/scorecards/${uuid("c11")}/queries`);
      expect(s).toHaveLength(1);
      return s[0];
    });
    expect(sent.body).toEqual({ text: "The OPD count looks low for my clinic days." });
    expect(sent.headers["Idempotency-Key"]).toBeTruthy();
    expect(await screen.findByText("The OPD count looks low for my clinic days.")).toBeTruthy();
    expect(screen.getByText("Counted again, the number stands.")).toBeTruthy();
  });

  it("says in words that the scorecard was released, or that three queries are the most", async () => {
    const run = async (code, words) => {
      strictApi({
        "GET /auth/me": me(DOCTOR_CODES, { staffId: DOCTOR.staffId }),
        "POST /mis/scorecards/mine/search": answers.scorecards(),
        [`GET /mis/scorecards/${uuid("c11")}`]: answers.scorecard(),
        [`POST /mis/scorecards/${uuid("c11")}/queries`]: problem(409, code),
      });
      const { user, unmount } = renderApp({ path: "/mis/my-scorecard" });
      const form = await screen.findByRole("form", { name: "Raise a query" });
      await user.type(within(form).getByLabelText(/Your query/), "The OPD count looks low.");
      await user.click(within(form).getByRole("button", { name: "Raise a query" }));
      expect(await within(form).findByText(words)).toBeTruthy();
      unmount();
    };
    await run("scorecard_query_closed", "This scorecard was released, so queries can no longer be raised on it.");
    await run("scorecard_query_limit", "You have already raised 3 queries on this scorecard. That is the most.");
  });

  it("a released scorecard has no form, and says so", async () => {
    strictApi({
      "GET /auth/me": me(DOCTOR_CODES, { staffId: DOCTOR.staffId }),
      "POST /mis/scorecards/mine/search": answers.scorecards(),
      [`GET /mis/scorecards/${uuid("c11")}`]: answers.scorecard(scorecard({ released: true, releasedAt: "2026-12-04T01:00:00.000Z", youCan: { raiseQuery: false }, queries: [query()] })),
    });
    renderApp({ path: "/mis/my-scorecard" });
    await screen.findByText("This scorecard was shared, so queries can no longer be raised on it.");
    expect(screen.queryByRole("form", { name: "Raise a query" })).toBeNull();
  });

  it("says when the doctor has no scorecard yet", async () => {
    strictApi({ "GET /auth/me": me(DOCTOR_CODES, { staffId: DOCTOR.staffId }), "POST /mis/scorecards/mine/search": answers.scorecards([]) });
    renderApp({ path: "/mis/my-scorecard" });
    expect(await screen.findByText(/You have no scorecard yet/)).toBeTruthy();
  });
});

describe("Scorecards", () => {
  it("picks a month, lists the doctors in scope and opens one scorecard without the doctor's query form", async () => {
    const api = strictApi({
      "GET /auth/me": me(HOD),
      "POST /mis/monthly/packs/search": answers.packs([packRow({ released: true, releasedAt: "2026-12-04T01:00:00.000Z" })]),
      "POST /mis/scorecards/search": answers.scorecards([scorecardRow({ released: true, queryCount: 2 })]),
      [`GET /mis/scorecards/${uuid("c11")}`]: answers.scorecard(scorecard({ released: true, releasedAt: "2026-12-04T01:00:00.000Z", queries: null, youCan: { raiseQuery: false }, department: { shown: true, doctorCount: 3, values: [] } })),
    });
    const { user } = renderApp({ path: "/mis/scorecards" });
    const table = await screen.findByRole("table", { name: "Doctors" });
    expect(api.to("POST", "/mis/scorecards/search")[0].body).toEqual({ packId: uuid("b01") });
    const row = within(table).getByRole("link", { name: "Zq Dr Doctor" }).closest("tr");
    expect(row.textContent).toContain("Zq Medicine");
    await user.click(within(row).getByRole("link", { name: "Zq Dr Doctor" }));
    await screen.findByRole("heading", { level: 3, name: "November 2026: Zq Dr Doctor" });
    expect(screen.getByText(/Shared with the doctor's head of department and the president on/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Queries" })).toBeNull();
  });
});

describe("Scorecard queries", () => {
  it("lists Open and Answered queries and answers an open one once", async () => {
    const answered = queryRow({ id: uuid("d14"), state: "ANSWERED", text: "A question that was answered.", answer: { id: uuid("d15"), text: "This is the answer given.", answeredAt: "2026-12-03T05:00:00.000Z", answeredBy: { staffId: uuid("5b3"), fullName: "Zq Medical Superintendent" } } });
    const api = strictApi({
      "GET /auth/me": me(MS),
      "POST /mis/scorecard-queries/search": (call) => answers.queries(call.body.state === "OPEN" ? [queryRow()] : [answered]),
      [`POST /mis/scorecard-queries/${uuid("d11")}/answer`]: answers.queryRaised(query({ answer: { id: uuid("d16"), text: "Counted again, the number stands.", answeredAt: "2026-12-24T06:00:00.000Z", answeredBy: { staffId: uuid("5b3"), fullName: "Zq Medical Superintendent" } } })),
    });
    const { user } = renderApp({ path: "/mis/scorecard-queries" });
    expect(await screen.findByText("The OPD count looks low for my clinic days.")).toBeTruthy();
    expect(api.to("POST", "/mis/scorecard-queries/search")[0].body).toEqual({ state: "OPEN" });
    await user.click(screen.getByRole("button", { name: "Answer the query of Zq Dr Doctor" }));
    const form = await screen.findByRole("form", { name: "Answer the query" });
    await user.type(within(form).getByLabelText(/Your answer/), "Counted again, the number stands.");
    await user.click(within(form).getByRole("button", { name: "Send the answer" }));
    await waitFor(() => expect(api.to("POST", `/mis/scorecard-queries/${uuid("d11")}/answer`)).toHaveLength(1));
    const sent = api.to("POST", `/mis/scorecard-queries/${uuid("d11")}/answer`)[0];
    expect(sent.body).toEqual({ text: "Counted again, the number stands." });
    expect(sent.headers["Idempotency-Key"]).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Answered" }));
    expect(await screen.findByText("This is the answer given.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Answer the query of/ })).toBeNull();
  });

  it("says in words that a query was already answered", async () => {
    strictApi({
      "GET /auth/me": me(MS),
      "POST /mis/scorecard-queries/search": answers.queries([queryRow()]),
      [`POST /mis/scorecard-queries/${uuid("d11")}/answer`]: problem(409, "scorecard_query_answered"),
    });
    const { user } = renderApp({ path: "/mis/scorecard-queries" });
    await user.click(await screen.findByRole("button", { name: "Answer the query of Zq Dr Doctor" }));
    const form = await screen.findByRole("form", { name: "Answer the query" });
    await user.type(within(form).getByLabelText(/Your answer/), "Counted again, the number stands.");
    await user.click(within(form).getByRole("button", { name: "Send the answer" }));
    expect(await within(form).findByText("This query was already answered. Reload the page.")).toBeTruthy();
  });
});

describe("Monthly audience", () => {
  it("says what the next pack will be built for, sets the first live month after re-login and keeps the history", async () => {
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/monthly/setting": [answers.monthlySetting(), answers.monthlySetting({ current: monthlySetting(), history: [monthlySetting()], nextPackAudience: "LIVE" })],
      "POST /mis/monthly/setting": [REAUTH, answers.monthlySettingSaved()],
      "POST /auth/reauth": new Response(null, { status: 204 }),
    });
    const { user } = renderApp({ path: "/mis/monthly-audience" });
    expect(await screen.findByText(/The pack for December 2026 will be built for shadow: only you see it/)).toBeTruthy();
    await user.type(screen.getByLabelText("First live month"), "2027-01");
    await user.type(screen.getByLabelText(/Reason/), "Shadow month checked");
    await user.click(screen.getByRole("button", { name: "Set the first live month" }));
    await confirmWith(user);
    await waitFor(() => expect(api.to("POST", "/mis/monthly/setting")).toHaveLength(2));
    const sent = api.to("POST", "/mis/monthly/setting");
    expect(sent[1].body).toEqual({ liveFromMonth: "2027-01", reason: "Shadow month checked" });
    expect(sent[1].headers["Idempotency-Key"]).toBe(sent[0].headers["Idempotency-Key"]);
    expect(await screen.findByText(/will be built for live: each doctor sees their scorecard first/)).toBeTruthy();
    expect(screen.getByRole("table", { name: "Settings" }).textContent).toContain("Shadow month checked");
  });

  it("refuses a month that is not a month before sending, and a month in the past in words", async () => {
    const api = strictApi({
      "GET /auth/me": me(MS),
      "GET /mis/monthly/setting": answers.monthlySetting(),
      "POST /mis/monthly/setting": json(422, { code: "monthly_audience_month_not_allowed", title: "Not allowed", reason: "IN_THE_PAST" }),
    });
    const { user } = renderApp({ path: "/mis/monthly-audience" });
    await screen.findByText(/The pack for December 2026/);
    await user.type(screen.getByLabelText("First live month"), "next month");
    await user.type(screen.getByLabelText(/Reason/), "Shadow month checked");
    await user.click(screen.getByRole("button", { name: "Set the first live month" }));
    expect(await screen.findByText("Choose a month")).toBeTruthy();
    expect(api.to("POST", "/mis/monthly/setting")).toHaveLength(0);
    await user.clear(screen.getByLabelText("First live month"));
    await user.type(screen.getByLabelText("First live month"), "2026-01");
    await user.click(screen.getByRole("button", { name: "Set the first live month" }));
    expect(await screen.findByText("Choose this month or a later one")).toBeTruthy();
  });

  it("words the INVALID reason too", () => {
    expect(misRefusalText({ code: PROBLEM.MONTHLY_AUDIENCE_MONTH_NOT_ALLOWED, problem: { reason: "INVALID" } })).toBe("Choose a month");
  });
});

describe("every problem code of the slice has plain words", () => {
  it("has words for each refusal", () => {
    for (const code of [PROBLEM.KPI_UNKNOWN, PROBLEM.KPI_PROPOSAL_PENDING, PROBLEM.KPI_DEFINITION_UNCHANGED, PROBLEM.MONTHLY_PACK_SHADOW, PROBLEM.MONTHLY_PACK_RELEASED, PROBLEM.SCORECARD_QUERY_CLOSED, PROBLEM.SCORECARD_QUERY_LIMIT, PROBLEM.SCORECARD_QUERY_ANSWERED]) {
      expect(MIS_PROBLEM_WORDS[code], code).toBeTruthy();
    }
    expect(scValue().category).toBe("SCORECARD");
  });
});
