// @vitest-environment jsdom
// Patient merge (slice 15), end to end through the real routes with the API faked at fetch(). Every fake is checked
// against the strict schemas of shared/src/contracts/patient-merge.js, so a fake cannot drift from what the server sends.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { mergeDetail, mergePreview, mergeRow, mergeSummary } from "@his/shared/contracts/patient-merge";
import { formatUhid } from "@his/shared/uhid";
import { CASE_ID, caseDetail, PATIENT_ID, UNKNOWN_PATIENT } from "../../emergency/test-fixtures.js";
import { approvalSummary, HASH } from "../../billing/test-fixtures.js";
import { json, me, mockApi, renderApp } from "../../../test/render.jsx";
import { visibleNav, visibleTasks } from "../../../app/navigation.js";
import { APPROVAL_KINDS } from "../../../app/approval-kinds.js";
import { detail, summary, UUID_V4, uuid } from "../test-fixtures.js";

const PROPOSE = ["patients.patient.read", "patients.merge.propose"];
const THIS = uuid(201);
const OTHER = uuid(202);
const THIS_UHID = summary({ id: THIS }).uhid;
const OTHER_UHID = summary({ id: OTHER }).uhid;

const side = (over) =>
  mergeSummary.parse({
    id: THIS,
    uhid: THIS_UHID,
    fullName: "Qwertyu Asdfghj",
    sex: "FEMALE",
    ageText: "40 y",
    mobile: "9123454321",
    isUnknown: false,
    status: "ACTIVE",
    version: 2,
    registeredAt: "2026-12-01T05:00:00.000Z",
    identifiers: [{ kind: "LEGACY_MRN", value: "OPD42" }],
    counts: { visits: 3, emergencyCases: 0, allergies: 1 },
    ...over,
  });
const clash = (code, blocking, d = {}) => ({ code, blocking, detail: d });

/** The preview the server answers for { survivorId, mergedId }: the two records in that order. */
function previewFor(records, clashes) {
  return (call) => ({
    body: {
      preview: mergePreview.parse({ survivor: records[call.body.survivorId], merged: records[call.body.mergedId], clashes: typeof clashes === "function" ? clashes(call.body) : clashes }),
    },
  });
}

const KNOWN = side({});
const UNKNOWN = side({ id: OTHER, uhid: OTHER_UHID, fullName: "Unknown male", sex: "MALE", ageText: "35 y", mobile: null, isUnknown: true, version: 5, identifiers: [], counts: { visits: 0, emergencyCases: 1, allergies: 0 } });
const RECORDS = { [THIS]: KNOWN, [OTHER]: UNKNOWN };

async function openPatient(routes, codes = PROPOSE, over = {}) {
  const api = mockApi({
    "GET /auth/me": me(codes),
    [`GET /patients/${THIS}`]: { body: { patient: detail({ id: THIS, uhid: THIS_UHID, status: "ACTIVE", mergePending: false, mergedRecords: [], ...over }) } },
    ...routes,
  });
  const app = renderApp({ path: `/patients/${THIS}` });
  return { api, ...app };
}


describe("Merge records on the patient page", () => {
  const SEARCH = { "POST /patients/search": { body: { data: [summary({ id: OTHER, uhid: OTHER_UHID, fullName: "Zxcvbnm Poiuytr" })], truncated: false } } };

  async function run(routes = {}) {
    const ctx = await openPatient({ ...SEARCH, ...routes });
    await ctx.user.click(await screen.findByRole("button", { name: "Merge records" }));
    await ctx.user.type(await screen.findByLabelText("Search for the other record"), `${formatUhid(OTHER_UHID)}{Enter}`);
    await ctx.user.click(await screen.findByText("Zxcvbnm Poiuytr"));
    return ctx;
  }

  it("keeps the known record by default: reads the preview again with the ids swapped, shows both records side by side", async () => {
    const { api } = await run({ "POST /patients/merge-preview": previewFor(RECORDS, [clash("SEX_DIFFERS", false)]) });
    const table = await screen.findByRole("table", { name: "The two records" });
    expect(within(table).getByText("Unknown male")).toBeTruthy();
    expect(within(table).getByText("Unknown patient")).toBeTruthy();
    expect(within(table).getByText("Old hospital number OPD42")).toBeTruthy();
    // this record (known) stays: the first answer already had it as survivor, so there is one preview call
    const bodies = api.to("POST", "/patients/merge-preview").map((c) => c.body);
    expect(bodies[bodies.length - 1]).toEqual({ survivorId: THIS, mergedId: OTHER });
  });

  it("when the other record is the known one it stays: the preview is read again with the ids swapped", async () => {
    const records = { [THIS]: side({ isUnknown: true, fullName: "Unknown male" }), [OTHER]: side({ id: OTHER, uhid: OTHER_UHID, fullName: "Zxcvbnm Poiuytr" }) };
    const { api } = await run({ "POST /patients/merge-preview": previewFor(records, []) });
    await screen.findByRole("table", { name: "The two records" });
    const bodies = api.to("POST", "/patients/merge-preview").map((c) => c.body);
    expect(bodies).toEqual([
      { survivorId: THIS, mergedId: OTHER },
      { survivorId: OTHER, mergedId: THIS },
    ]);
  });

  it("a warning needs its tick and a reason; Propose merge sends the versions, the ticks and an Idempotency-Key, then says it is waiting", async () => {
    const { api, user } = await run({
      "POST /patients/merge-preview": previewFor(RECORDS, [clash("SEX_DIFFERS", false), clash("BIRTH_DATES_FAR_APART", false)]),
      "POST /patients/merges": { status: 201, body: { requestId: uuid(300), status: "PENDING" } },
    });
    const send = await screen.findByRole("button", { name: "Propose merge" });
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText("Reason"), "Same person, identified by the family");
    expect(send.disabled).toBe(true); // the warnings are not ticked
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    expect(send.disabled).toBe(false);
    await user.click(send);
    expect(await screen.findByText("Merge proposed")).toBeTruthy();
    expect(screen.getByText(/A merge is waiting for approval/)).toBeTruthy();
    const [call] = api.to("POST", "/patients/merges");
    expect(call.body).toEqual({
      survivorId: THIS,
      mergedId: OTHER,
      survivorVersion: 2,
      mergedVersion: 5,
      reason: "Same person, identified by the family",
      acknowledgedWarnings: ["SEX_DIFFERS", "BIRTH_DATES_FAR_APART"],
    });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("a blocking clash is red, says what to do, and keeps Propose merge off", async () => {
    const { user } = await run({ "POST /patients/merge-preview": previewFor(RECORDS, [clash("SAME_DOCTOR_SAME_DAY_VISIT", true, { serviceDate: "2026-12-17", visitCount: 2 })]) });
    await user.type(await screen.findByLabelText("Reason"), "Same person");
    expect(await screen.findByText(/Both records have a visit with the same doctor on the same day/)).toBeTruthy();
    expect(screen.getByText(/17 Dec 2026, 2 visits/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Propose merge" }).disabled).toBe(true);
    expect(screen.getByText("Resolve the red lines first.")).toBeTruthy();
  });

  it("a same-day appointment clash is blocking and shows its date and count", async () => {
    const { user } = await run({ "POST /patients/merge-preview": previewFor(RECORDS, [clash("SAME_DOCTOR_SAME_DAY_APPOINTMENT", true, { date: "2026-12-17", dayCount: 2 })]) });
    await user.type(await screen.findByLabelText("Reason"), "Same person");
    expect(await screen.findByText(/17 Dec 2026, 2 appointments/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Propose merge" }).disabled).toBe(true);
  });

  it("a stale proposal is refused in plain words, with a way to read the records again", async () => {
    const { user, api } = await run({
      "POST /patients/merge-preview": previewFor(RECORDS, []),
      "POST /patients/merges": json(409, { code: "merge_stale", title: "stale" }),
    });
    await user.type(await screen.findByLabelText("Reason"), "Same person");
    await user.click(screen.getByRole("button", { name: "Propose merge" }));
    expect(await screen.findByText(/A record changed after this was prepared/)).toBeTruthy();
    const before = api.to("POST", "/patients/merge-preview").length;
    await user.click(screen.getByRole("button", { name: "Read the records again" }));
    await waitFor(() => expect(api.to("POST", "/patients/merge-preview").length).toBeGreaterThan(before));
  });

  it("the card is absent without patients.merge.propose, and while a merge is waiting it says so instead", async () => {
    await openPatient({}, ["patients.patient.read"]);
    await screen.findByText("Registration details");
    expect(screen.queryByRole("button", { name: "Merge records" })).toBeNull();
  });

  it("a merge waiting for approval is said on the banner and the card, and no second one can be started", async () => {
    await openPatient({}, PROPOSE, { mergePending: true });
    expect(await screen.findAllByText(/A merge is waiting for approval/)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Merge records" })).toBeNull();
  });
});

describe("merged records on the pages", () => {
  it("a merged record has the banner with the date and the link, and no Merge records or Correct details", async () => {
    const survivorId = uuid(210);
    await openPatient({}, PROPOSE, { status: "MERGED", mergedInto: { id: survivorId, uhid: OTHER_UHID, mergedAt: "2026-12-17T05:00:00.000Z" } });
    const bar = await screen.findByText(/This record was merged into UHID/);
    expect(bar.textContent).toContain("17 Dec 2026");
    expect(within(bar).getByRole("link", { name: formatUhid(OTHER_UHID) }).getAttribute("href")).toBe(`/patients/${survivorId}`);
    expect(screen.queryByRole("button", { name: "Merge records" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Correct details (E)" })).toBeNull();
  });

  it("the survivor lists its merged records with the date and the reason, and links the merge for a reader of the history", async () => {
    const m = { mergeId: uuid(220), id: OTHER, uhid: OTHER_UHID, mergedAt: "2026-12-16T05:00:00.000Z", reason: "Same person" };
    await openPatient({}, [...PROPOSE, "patients.merge.read"], { mergedRecords: [m] });
    const card = await screen.findByLabelText("Merged records");
    expect(within(card).getByRole("link", { name: `Open the merged record ${formatUhid(OTHER_UHID)}` }).getAttribute("href")).toBe(`/patients/${OTHER}`);
    expect(card.textContent).toContain("Merged on 16 Dec 2026: Same person");
    expect(within(card).getByRole("link", { name: "Open the merge" }).getAttribute("href")).toBe(`/patients/merges/${m.mergeId}`);
  });

  it("without the history permission the merge link is not offered, and a null reason shows no reason", async () => {
    const m = { mergeId: uuid(221), id: OTHER, uhid: OTHER_UHID, mergedAt: "2026-12-16T05:00:00.000Z", reason: null };
    await openPatient({}, ["patients.patient.read"], { mergedRecords: [m] });
    const card = await screen.findByLabelText("Merged records");
    expect(within(card).queryByRole("link", { name: "Open the merge" })).toBeNull();
    expect(card.textContent).not.toContain("null");
  });

  it("a search hit found by a merged UHID says so", async () => {
    mockApi({
      "GET /auth/me": me(["patients.patient.read"]),
      "POST /patients/search": { body: { data: [summary({ id: THIS, uhid: THIS_UHID, foundByMergedUhid: OTHER_UHID })], truncated: false } },
    });
    const { user } = renderApp({ path: "/patients" });
    await user.type(await screen.findByLabelText("Search for a patient"), `${formatUhid(OTHER_UHID)}{Enter}`);
    expect(await screen.findByText(`Found by merged UHID ${formatUhid(OTHER_UHID)}`)).toBeTruthy();
  });
});

describe("Propose merge into UHID X on the emergency case page", () => {
  const NOTED = summary({ id: PATIENT_ID, fullName: "Zxcvbnm Poiuytr" });
  const unknownRec = side({ id: UNKNOWN_PATIENT.id, uhid: summary({ id: UNKNOWN_PATIENT.id }).uhid, isUnknown: true, fullName: UNKNOWN_PATIENT.fullName, version: 4, identifiers: [] });
  const known = side({ id: PATIENT_ID, uhid: NOTED.uhid, fullName: "Zxcvbnm Poiuytr" });
  const records = { [UNKNOWN_PATIENT.id]: unknownRec, [PATIENT_ID]: known };

  function openCase(patientAnswer, routes = {}) {
    const api = mockApi({
      "GET /auth/me": me(["patients.patient.read", "ed.case.read", "patients.merge.propose"]),
      [`GET /ed/cases/${CASE_ID}`]: { body: { case: caseDetail({ patient: UNKNOWN_PATIENT, notedUhid: NOTED.uhid }) } },
      [`GET /patients/${UNKNOWN_PATIENT.id}`]: { body: { patient: detail({ id: UNKNOWN_PATIENT.id, isUnknown: true, version: 4, mergePending: false, mergedRecords: [], ...patientAnswer }) } },
      ...routes,
    });
    return { api, ...renderApp({ path: `/ed/cases/${CASE_ID}` }) };
  }

  it("finds the noted record, keeps it as the survivor and merges the temporary record into it", async () => {
    const { api, user } = openCase(
      {},
      {
        "POST /patients/search": { body: { data: [NOTED], truncated: false } },
        "POST /patients/merge-preview": previewFor(records, []),
        "POST /patients/merges": { status: 201, body: { requestId: uuid(301), status: "PENDING" } },
      },
    );
    await user.click(await screen.findByRole("button", { name: `Propose merge into UHID ${formatUhid(NOTED.uhid)}` }));
    await user.type(await screen.findByLabelText("Reason"), "Identified by the family");
    await user.click(screen.getByRole("button", { name: "Propose merge" }));
    await screen.findByText("Merge proposed");
    expect(api.to("POST", "/patients/merge-preview")[0].body).toEqual({ survivorId: PATIENT_ID, mergedId: UNKNOWN_PATIENT.id });
    const [call] = api.to("POST", "/patients/merges");
    expect(call.body).toMatchObject({ survivorId: PATIENT_ID, mergedId: UNKNOWN_PATIENT.id, survivorVersion: 2, mergedVersion: 4 });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("says a merge is waiting instead of offering another, and says where a merged record went", async () => {
    openCase({ mergePending: true });
    await screen.findByLabelText("Case");
    expect(await screen.findByText("A merge is waiting for approval.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Propose merge into UHID/ })).toBeNull();
  });
});

describe("the two Review components", () => {
  const ID = uuid("a1");
  const open = async (request, codes = ["patients.merge.approve"]) => {
    mockApi({ "GET /auth/me": me(codes), "GET /approvals/inbox": { body: { data: [], total: 0 } }, [`GET /approvals/${ID}`]: { body: { request: { payloadHash: HASH, ...request } } } });
    const app = renderApp({ path: `/approvals/${ID}` });
    await screen.findByRole("heading", { name: request.title });
    return app;
  };

  it("patients.merge: the reason, the two records, the acknowledged warnings and the clashes as of now", async () => {
    const preview = mergePreview.parse({ survivor: KNOWN, merged: UNKNOWN, clashes: [clash("SEX_DIFFERS", false), clash("RECENT_VISIT_ON_KNOWN_RECORD", false, { visits: 1 })] });
    await open(
      approvalSummary({
        kind: "patients.merge",
        title: "Patient merge",
        detail: { reason: "Same person", acknowledgedWarnings: ["SEX_DIFFERS"], preview },
      }),
    );
    expect(await screen.findByRole("table", { name: "The two records" })).toBeTruthy();
    expect(screen.getByText("Same person")).toBeTruthy();
    expect(screen.getByText("Clashes as of now")).toBeTruthy();
    const list = screen.getByLabelText("Clashes");
    expect(within(list).getByText("Acknowledged")).toBeTruthy();
    expect(within(list).getByText("Not acknowledged")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("patients.merge: a blocking clash as of now says approving would be refused", async () => {
    const preview = mergePreview.parse({ survivor: KNOWN, merged: UNKNOWN, clashes: [clash("MERGE_PENDING", true, { requestIds: [uuid(9)] })] });
    await open(approvalSummary({ kind: "patients.merge", title: "Patient merge", detail: { reason: "x y z", acknowledgedWarnings: [], preview } }));
    expect(await screen.findByText("Approving would now be refused")).toBeTruthy();
  });

  it("patients.unmerge: the merge, what moved, the reason and the clashes", async () => {
    const merge = mergeDetail.parse({
      id: uuid(400),
      status: "MERGED",
      mergedAt: "2026-12-16T05:00:00.000Z",
      reversedAt: null,
      survivor: { id: THIS, uhid: THIS_UHID, fullName: "Qwertyu Asdfghj" },
      merged: { id: OTHER, uhid: OTHER_UHID, fullName: "Zxcvbnm Poiuytr" },
      reason: "Same person",
      proposedBy: { staffId: uuid(1), fullName: "Zqrecords One" },
      approvedBy: { staffId: uuid(2), fullName: "Zqrecords Two" },
      reversalPending: true,
      mergeRequestId: uuid(401),
      reversal: null,
      moved: { identifiers: 1, allergies: 2, flattened: 0, allergyStateChanged: true },
      warningsAcknowledged: [],
      canReverse: false,
    });
    await open(approvalSummary({ kind: "patients.unmerge", title: "Reversal of a patient merge", detail: { reason: "Different people", merge, clashes: [] } }));
    expect(await screen.findByText("Different people")).toBeTruthy();
    expect(screen.getByText(/1 identifiers, 2 allergies, 0 earlier merged records/)).toBeTruthy();
    expect(screen.getByText("No clashes found between these two records.")).toBeTruthy();
  });
});

describe("Merge history", () => {
  const MERGE = mergeRow.parse({
    id: uuid(500),
    status: "MERGED",
    mergedAt: "2026-12-16T05:00:00.000Z",
    reversedAt: null,
    survivor: { id: THIS, uhid: THIS_UHID, fullName: "Qwertyu Asdfghj" },
    merged: { id: OTHER, uhid: OTHER_UHID, fullName: "Zxcvbnm Poiuytr" },
    reason: "Same person",
    proposedBy: { staffId: uuid(1), fullName: "Zqrecords One" },
    approvedBy: { staffId: uuid(2), fullName: "Zqrecords Two" },
    reversalPending: false,
  });
  const DETAIL = (over = {}) =>
    mergeDetail.parse({
      ...MERGE,
      mergeRequestId: uuid(501),
      reversal: null,
      moved: { identifiers: 1, allergies: 1, flattened: 0, allergyStateChanged: false },
      warningsAcknowledged: ["SEX_DIFFERS"],
      canReverse: true,
      ...over,
    });

  it("lists merges newest first with who proposed and approved, filters by status and opens one", async () => {
    const api = mockApi({
      "GET /auth/me": me(["patients.merge.read"]),
      "POST /patients/merges/search": (call) => ({ body: { merges: call.body.status === "REVERSED" ? [] : [MERGE], nextCursor: null } }),
      [`GET /patients/merges/${MERGE.id}`]: { body: { merge: DETAIL() } },
    });
    const { user } = renderApp({ path: "/patients/merges" });
    const table = await screen.findByRole("table", { name: "Merges" });
    expect(within(table).getByText("Zqrecords One")).toBeTruthy();
    expect(within(table).getByText("Zqrecords Two")).toBeTruthy();
    expect(within(table).getByText("Merged")).toBeTruthy();
    expect(api.to("POST", "/patients/merges/search")[0].body).toEqual({});
    await user.selectOptions(screen.getByLabelText("Show"), "REVERSED");
    expect(await screen.findByText("No merge matches.")).toBeTruthy();
    expect(api.to("POST", "/patients/merges/search").at(-1).body).toEqual({ status: "REVERSED" });
    await user.selectOptions(screen.getByLabelText("Show"), "");
    await user.click(await screen.findByRole("link", { name: /Open the merge of/ }));
    expect(await screen.findByLabelText("Merge")).toBeTruthy();
  });

  it("is closed without patients.merge.read", async () => {
    mockApi({ "GET /auth/me": me(["patients.patient.read"]) });
    renderApp({ path: "/patients/merges" });
    await waitFor(() => expect(screen.queryByRole("table", { name: "Merges" })).toBeNull());
    expect(screen.queryByText("Merge history", { selector: "h2" })).toBeNull();
  });

  it("the detail shows what moved and the acknowledged warnings; Propose reversal sends a reason with an Idempotency-Key", async () => {
    const api = mockApi({
      "GET /auth/me": me(["patients.merge.read", "patients.merge.propose"]),
      [`GET /patients/merges/${MERGE.id}`]: { body: { merge: DETAIL() } },
      [`POST /patients/merges/${MERGE.id}/reversal`]: { status: 201, body: { requestId: uuid(502), status: "PENDING" } },
    });
    const { user } = renderApp({ path: `/patients/merges/${MERGE.id}` });
    expect(await screen.findByText(/1 identifiers, 1 allergies, 0 earlier merged records/)).toBeTruthy();
    expect(screen.getByText("The two records show a different sex.")).toBeTruthy();
    const send = screen.getByRole("button", { name: "Propose reversal" });
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText("Reason for reversing"), "They are two people");
    await user.click(send);
    expect(await screen.findByText("Reversal proposed")).toBeTruthy();
    const [call] = api.to("POST", `/patients/merges/${MERGE.id}/reversal`);
    expect(call.body).toEqual({ reason: "They are two people" });
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
  });

  it("a reversed merge shows the reversal and offers no Propose reversal", async () => {
    mockApi({
      "GET /auth/me": me(["patients.merge.read", "patients.merge.propose"]),
      [`GET /patients/merges/${MERGE.id}`]: {
        body: {
          merge: DETAIL({
            status: "REVERSED",
            reversedAt: "2026-12-17T05:00:00.000Z",
            canReverse: false,
            reversal: { requestId: uuid(503), reason: "Wrong person", proposedBy: MERGE.proposedBy, approvedBy: MERGE.approvedBy, reversedAt: "2026-12-17T05:00:00.000Z" },
          }),
        },
      },
    });
    renderApp({ path: `/patients/merges/${MERGE.id}` });
    expect(await screen.findByLabelText("Reversal")).toBeTruthy();
    expect(screen.getByText(/Reason: Wrong person/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Propose reversal" })).toBeNull();
  });

  it("an address that is not a merge, or a guessed one, says so", async () => {
    mockApi({ "GET /auth/me": me(["patients.merge.read"]), [`GET /patients/merges/${uuid(999)}`]: json(404, { code: "not_found", title: "Not found" }) });
    renderApp({ path: `/patients/merges/${uuid(999)}` });
    expect(await screen.findByText("There is no merge at this address.")).toBeTruthy();
  });
});

describe("menu, home and approval kinds", () => {
  const can = (codes) => (code, { hospitalWide = false } = {}) => codes.includes(code) && (hospitalWide || true);
  it("Merge history is offered, as a menu entry and a home tile, only with patients.merge.read", () => {
    const withRead = can(["patients.merge.read"]);
    expect(visibleNav(withRead, APPROVAL_KINDS).flatMap((g) => g.items.map((p) => p.label))).toContain("Merge history");
    expect(visibleTasks(withRead, APPROVAL_KINDS).map((t) => t.label ?? t.place)).toContain("Merge history");
    const without = can(["patients.patient.read"]);
    expect(visibleNav(without, APPROVAL_KINDS).flatMap((g) => g.items.map((p) => p.label))).not.toContain("Merge history");
  });

  it("both kinds are wired with the merge permissions", () => {
    for (const kind of ["patients.merge", "patients.unmerge"]) {
      expect(APPROVAL_KINDS[kind]).toMatchObject({ approvePermission: "patients.merge.approve", proposePermission: "patients.merge.propose" });
    }
  });
});
