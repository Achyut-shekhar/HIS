// @vitest-environment jsdom
// The medico-legal case: the MLC card of the case page for the doctor, for a reader and for everyone else; Mark as MLC and
// Update MLC details; and the MLC register. The API is faked at fetch(), in the shapes of shared/src/contracts/emergency.js.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { json, me, mockApi, renderApp } from "../../test/render.jsx";
import { UUID_V4, uuid } from "../opd/test-fixtures.js";
import { CASE_ID, caseDetail, MLC_DETAILS, MLC_ID, mlcDetail, PATIENT_ID, UHID, withDoctor } from "./test-fixtures.js";

const BASE = ["patients.patient.read", "ed.case.read"];
const URL = `/ed/cases/${CASE_ID}`;
const caseRoute = (c) => ({ [`GET ${URL}`]: { body: { case: c } } });
const mlcRoute = (m) => ({ [`GET /ed/mlc/${MLC_ID}`]: { body: { mlc: m } } });

describe("MLC card of the case page", () => {
  it("others see only that this is a medico-legal case, never a detail, and no MLC request is made", async () => {
    const api = mockApi({ "GET /auth/me": me(BASE), ...caseRoute(caseDetail({ isMlc: true, mlcId: null })) });
    renderApp({ path: URL });
    expect((await screen.findAllByText("MLC")).length).toBeGreaterThan(0);
    const card = screen.getByLabelText("Medico-legal");
    expect(within(card).getByText("This is a medico-legal case.")).toBeTruthy();
    expect(card.textContent).not.toMatch(/MLC-|police|Version/i);
    expect(screen.queryByRole("button", { name: /Mark as MLC|Update MLC/ })).toBeNull();
    expect(api.calls.filter((c) => c.path.startsWith("/ed/mlc"))).toHaveLength(0);
  });

  it("a doctor who is not the case's current doctor does not get Mark as MLC", async () => {
    mockApi({ "GET /auth/me": me([...BASE, "ed.mlc.write"]), ...caseRoute(withDoctor({ youAreCurrentDoctor: false })) });
    renderApp({ path: URL });
    await screen.findByLabelText("Case");
    expect(screen.queryByRole("button", { name: "Mark as MLC" })).toBeNull();
  });

  it("a reader sees the details, is told every open is logged, and cannot change them", async () => {
    const api = mockApi({ "GET /auth/me": me([...BASE, "ed.mlc.read"]), ...caseRoute(caseDetail({ isMlc: true, mlcId: MLC_ID })), ...mlcRoute(mlcDetail()) });
    renderApp({ path: URL });
    const card = await screen.findByLabelText("Medico-legal");
    expect(await within(card).findByText("MLC-2627-000001")).toBeTruthy();
    expect(within(card).getByText("Opening this record is logged: who, which record, when.")).toBeTruthy();
    expect(within(card).getByText("Road traffic accident")).toBeTruthy();
    expect(within(card).getByText("Zqpur police station")).toBeTruthy();
    expect(within(card).getByText("Fracture of the left leg")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Update MLC details" })).toBeNull();
    expect(api.to("GET", `/ed/mlc/${MLC_ID}`)).toHaveLength(1);
  });

  it("the doctor marks the case as MLC with the details, an Idempotency-Key and no MLC number", async () => {
    const after = withDoctor({ isMlc: true, mlcId: MLC_ID });
    const api = mockApi({
      "GET /auth/me": me([...BASE, "ed.mlc.write"]),
      [`GET ${URL}`]: [{ body: { case: withDoctor() } }, { body: { case: after } }],
      [`POST ${URL}/mlc`]: { status: 201, body: { mlc: mlcDetail({ canWrite: true }) } },
      ...mlcRoute(mlcDetail({ canWrite: true })),
    });
    const { user } = renderApp({ path: URL });
    await user.click(await screen.findByRole("button", { name: "Mark as MLC" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Mark as MLC" }));
    expect((await within(dialog).findAllByText(/Choose|Write/)).length).toBeGreaterThan(0);
    expect(api.to("POST", `${URL}/mlc`)).toHaveLength(0);
    await user.selectOptions(within(dialog).getByLabelText(/Nature of the case/), "ROAD_TRAFFIC");
    await user.type(within(dialog).getByLabelText(/History as told/), "Hit by a truck on the bypass");
    await user.type(within(dialog).getByLabelText(/Injuries noted/), "Fracture of the left leg");
    await user.type(within(dialog).getByLabelText(/Police station/), "Zqpur police station");
    await user.selectOptions(within(dialog).getByLabelText(/How were the police told/), "PHONE");
    await user.click(within(dialog).getByLabelText("Yes"));
    await user.click(within(dialog).getByRole("button", { name: "Mark as MLC" }));
    await waitFor(() => expect(api.to("POST", `${URL}/mlc`)).toHaveLength(1));
    const [call] = api.to("POST", `${URL}/mlc`);
    expect(call.body.details).toMatchObject({ nature: "ROAD_TRAFFIC", historyAsTold: "Hit by a truck on the bypass", policeStation: "Zqpur police station", intimationMode: "PHONE", broughtByPolice: true });
    expect(call.body.details.intimatedAt).toMatch(/\+05:30$/);
    expect(JSON.stringify(call.body)).not.toMatch(/mlcNo|mlc_no/);
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByText("MLC-2627-000001")).toBeTruthy();
  });

  it("the doctor of an open case updates the details as a new version, sending the version read", async () => {
    const v2 = { ...MLC_DETAILS, versionNo: 2, injuriesNoted: "Fracture of the left leg and a head wound" };
    const api = mockApi({
      "GET /auth/me": me([...BASE, "ed.mlc.write"]),
      ...caseRoute(withDoctor({ isMlc: true, mlcId: MLC_ID })),
      ...mlcRoute(mlcDetail({ canWrite: true })),
      [`POST /ed/mlc/${MLC_ID}/versions`]: { status: 201, body: { mlc: mlcDetail({ canWrite: true, latestVersionNo: 2, versions: [MLC_DETAILS, v2] }) } },
    });
    const { user } = renderApp({ path: URL });
    await user.click(await screen.findByRole("button", { name: "Update MLC details" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("This becomes version 2. Version 1 stays in the record.")).toBeTruthy();
    const injuries = within(dialog).getByLabelText(/Injuries noted/);
    await user.clear(injuries);
    await user.type(injuries, "Fracture of the left leg and a head wound");
    await user.click(within(dialog).getByRole("button", { name: "Save a new version" }));
    await waitFor(() => expect(api.to("POST", `/ed/mlc/${MLC_ID}/versions`)).toHaveLength(1));
    const [call] = api.to("POST", `/ed/mlc/${MLC_ID}/versions`);
    expect(call.body.basedOnVersionNo).toBe(1);
    expect(call.body.details.injuriesNoted).toBe("Fracture of the left leg and a head wound");
    expect(call.headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(await screen.findByLabelText("Version 2")).toBeTruthy();
    expect(screen.getByLabelText("Version 1")).toBeTruthy();
  });

  it("says in words that only the case's current doctor may write", async () => {
    mockApi({
      "GET /auth/me": me([...BASE, "ed.mlc.write"]),
      ...caseRoute(withDoctor()),
      [`POST ${URL}/mlc`]: json(403, { code: "mlc_not_open_for_you", title: "x" }),
    });
    const { user } = renderApp({ path: URL });
    await user.click(await screen.findByRole("button", { name: "Mark as MLC" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Nature of the case/), "ASSAULT");
    await user.type(within(dialog).getByLabelText(/History as told/), "Assaulted by a neighbour");
    await user.type(within(dialog).getByLabelText(/Injuries noted/), "Bruise on the arm");
    await user.type(within(dialog).getByLabelText(/Police station/), "Zqpur police station");
    await user.selectOptions(within(dialog).getByLabelText(/How were the police told/), "IN_PERSON");
    await user.click(within(dialog).getByLabelText("No"));
    await user.click(within(dialog).getByRole("button", { name: "Mark as MLC" }));
    expect(await within(dialog).findByText("Medico-legal details can be written only by the case's current doctor, while the case is open.")).toBeTruthy();
  });
});

describe("MLC register", () => {
  const ROW = (over = {}) => ({ id: MLC_ID, mlcNo: "MLC-2627-000001", encounterId: CASE_ID, registeredAt: "2026-12-17T04:25:00.000Z", patient: { id: PATIENT_ID, uhid: UHID, fullName: "Qwertyu Asdfghj" }, nature: "ROAD_TRAFFIC", policeStation: "Zqpur police station", caseState: "WITH_DOCTOR", unitName: "Emergency department", ...over });

  it("is closed to a user without ed.mlc.read", async () => {
    mockApi({ "GET /auth/me": me(BASE) });
    renderApp({ path: "/ed/mlc" });
    expect(await screen.findByText("You do not have access to this screen. Ask IT if you need it.")).toBeTruthy();
  });

  it("lists the entries and links each to its record; the filters are sent in the body, not the address", async () => {
    const api = mockApi({
      "GET /auth/me": me([...BASE, "ed.mlc.read"]),
      "POST /ed/mlc/search": { body: { entries: [ROW(), ROW({ id: uuid("e5"), mlcNo: "MLC-2627-000002", nature: "BURNS", caseState: "HANDED_OVER", policeStation: "Zqnagar police station" })], nextCursor: null } },
    });
    const { user, router } = renderApp({ path: "/ed/mlc" });
    const table = await screen.findByRole("table", { name: "Medico-legal cases" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Road traffic accident");
    expect(rows[0].textContent).toContain("Zqpur police station");
    expect(rows[0].textContent).toContain("With doctor");
    expect(rows[1].textContent).toContain("Burns");
    expect(rows[1].textContent).toContain("Handed over");
    expect(within(table).getByRole("link", { name: "Open MLC-2627-000001" }).getAttribute("href")).toBe(`/ed/mlc/${MLC_ID}`);
    expect(api.to("POST", "/ed/mlc/search")[0].body).toEqual({});
    await user.selectOptions(screen.getByLabelText("Nature"), "BURNS");
    await user.selectOptions(screen.getByLabelText("Case"), "closed");
    await waitFor(() => expect(api.to("POST", "/ed/mlc/search").some((c) => c.body.nature === "BURNS" && c.body.caseOpen === false)).toBe(true));
    expect(router.state.location.search).toBe("");
  });

  it("says when there is none, and opens one record (a logged read)", async () => {
    mockApi({ "GET /auth/me": me([...BASE, "ed.mlc.read"]), "POST /ed/mlc/search": { body: { entries: [], nextCursor: null } } });
    renderApp({ path: "/ed/mlc" });
    expect(await screen.findByText(/No medico-legal case/)).toBeTruthy();

    const api = mockApi({ "GET /auth/me": me([...BASE, "ed.mlc.read"]), ...mlcRoute(mlcDetail({ caseOpen: false, caseState: "HANDED_OVER" })) });
    renderApp({ path: `/ed/mlc/${MLC_ID}` });
    expect((await screen.findAllByText("MLC-2627-000001")).length).toBeGreaterThan(0);
    expect(screen.getByText(/Case closed: Handed over/)).toBeTruthy();
    expect(api.to("GET", `/ed/mlc/${MLC_ID}`)).toHaveLength(1);
  });
});
